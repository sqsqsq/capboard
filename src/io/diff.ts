import { calculateCalendar } from '../core/calendar.ts';
import { itemTiming, phaseForRemaining } from '../core/occupancy.ts';
import type { Item, Leave, Parallel, Person, Sourced, TrainParam } from '../core/model.ts';
import type { Snapshot } from '../data/replay.ts';
import type { EntryKind } from '../data/store.ts';
import { invalid } from '../server/errors.ts';
import { missingRequiredRoles } from '../server/permissions.ts';
import { lastItemId, nextQueueOrder, validateItem } from '../server/routes/items.ts';
import { roleList } from '../server/routes/pool.ts';
import type { View } from '../server/views.ts';
import { fieldChanges, type Body, type Draft } from '../server/write.ts';
import { lookup, similarName } from './dedupe.ts';
import type { ExcelRow, ReadSheet, Sheet } from './read-xlsx.ts';
import { headerErrors, issueFromError, label, normalizeRow, type Issue } from './validate.ts';

const order: Sheet[] = ['人员', '班次参数', '请假和借调', '并行占用', '事务'];
const targetTypes = { 人员: 'person', 班次参数: 'train', 请假和借调: 'leave', 并行占用: 'parallel', 事务: 'item' } as const;

type Counts = { added: number; updated: number; unchanged: number; skipped: number };
interface Change { sheet: Sheet; row: number; id: string; action: '新增' | '更新'; fields: { field: string; from: unknown; to: unknown }[] }

export interface Preview {
  counts: Record<Sheet, Counts>;
  changes: Change[];
  issues: Issue[];
  drafts: Draft[];
  missingRoles: string[];
  hasPeopleSheet: boolean;
}

function example(row: ExcelRow): boolean {
  return ['name', 'person'].some((key) => typeof row.values[key] === 'string' && row.values[key].startsWith('【示例】'));
}

function sourced<T>(value: T, draft: Draft, seq: number): Sourced<T> {
  const sourceRef = { seq, importRow: draft.importRow };
  const fieldSources = Object.fromEntries(Object.keys(draft.payload).map((key) => [key, sourceRef]));
  return { value, sourceRef, fieldSources };
}

function shadow(original: Snapshot): Snapshot {
  return { ...original, people: new Map(original.people), trainParams: new Map(original.trainParams), leaves: new Map(original.leaves),
    parallel: new Map(original.parallel), items: new Map(original.items) };
}

function normalizeRemaining(values: Body, old: Body, view: View, warn: (message: string) => void): boolean {
  const fields = ['devDaysEach', 'testDaysEach', 'remainingAsOf'];
  const drop = () => fields.forEach((key) => delete values[key]);
  const incomingDate = values.remainingAsOf;
  const previousDate = old.remainingAsOf;
  const daysDiffer = fields.slice(0, 2).some((key) => values[key] != null && values[key] !== old[key]);
  if (typeof incomingDate === 'string' && incomingDate > view.today) {
    drop();
    warn(`剩余天数更新日期晚于今天（${view.today}），这一组不采用`);
    return false;
  }
  if (incomingDate == null && previousDate && daysDiffer) {
    drop();
    warn(`${old.name}的剩余天数工具里是 ${previousDate} 更新的，表里更新日期空着而天数不同，分不清是改估算还是改剩余天数，这一组不采用。改剩余天数请同时填更新日期`);
    return false;
  }
  if (incomingDate != null && incomingDate !== previousDate && (values.devDaysEach == null || values.testDaysEach == null)) {
    drop();
    warn('改剩余天数要三格一起填，这一组不采用');
    return false;
  }
  if (daysDiffer && ((incomingDate != null && incomingDate === previousDate)
    || (incomingDate == null && !previousDate && old.status === '进行中'))) {
    warn('天数改了、更新日期没变，可能改了剩余天数却没填更新日期');
  }
  return incomingDate === view.today && (incomingDate !== previousDate || daysDiffer);
}

export function previewImport(sheets: Partial<Record<Sheet, ReadSheet>>, original: View, config: Parameters<typeof calculateCalendar>[0]): Preview {
  const view: View = { ...original, state: shadow(original.state), capacity: { ...original.capacity } };
  const counts = Object.fromEntries(order.map((sheet) => [sheet, { added: 0, updated: 0, unchanged: 0, skipped: 0 }])) as Preview['counts'];
  const changes: Change[] = [];
  const issues: Issue[] = [];
  const drafts: Draft[] = [];
  let lastItem = lastItemId(view.state.items.keys());
  let queueOrder = nextQueueOrder([...view.state.items.values()].map(({ value }) => value));
  for (const sheet of order) {
    const input = sheets[sheet];
    if (!input) continue;
    const rows = input.rows.filter((row) => !example(row));
    const missing = headerErrors(sheet, input.header);
    if (missing.length) {
      issues.push({ sheet, level: '错误', message: `缺列或列位置不符：${missing.join('、')}，这张表不导入` });
      counts[sheet].skipped += rows.length;
      continue;
    }
    const prepared = rows.flatMap((row) => {
      try {
        const values = normalizeRow(sheet, row);
        return [{ row, values, match: lookup(sheet, values, view.state) }];
      } catch (error) {
        issues.push(issueFromError(sheet, error, row.line));
        counts[sheet].skipped++;
        return [];
      }
    });
    const frequencies = new Map<string, number>();
    for (const { match } of prepared) frequencies.set(match.key, (frequencies.get(match.key) ?? 0) + 1);
    for (const { row, values, match } of prepared) {
      const warn = (message: string) => issues.push({ sheet, row: row.line, level: '提醒', message });
      if (frequencies.get(match.key)! > 1) {
        issues.push({ sheet, row: row.line, level: '错误', message: '同一批里有重复的行，这几行都不采用' });
        counts[sheet].skipped++;
        continue;
      }
      const seq = view.state.version + drafts.length + 1;
      const current = match.current;
      let id = match.id;
      let mode: EntryKind;
      let next: Body;
      let storePhase = false;
      try {
        switch (sheet) {
          case '人员': {
            mode = 'person.upsert';
            next = { ...current, ...values };
            if (!next.name) invalid('姓名必填');
            if (next.pool !== '开发' && next.pool !== '测试' && next.pool !== '不占池') invalid('所在池请填开发、测试或不占池');
            if (!next.roles) next.roles = next.pool === '不占池' ? [] : [next.pool];
            next.roles = roleList(next.roles);
            if (next.pool === '不占池' && !(next.roles as string[]).length) invalid('不占池的人员必须填写工具角色');
            if (typeof next.joinDate === 'string' && typeof next.leaveDate === 'string' && next.joinDate > next.leaveDate) {
              invalid('离池日期不能早于入池日期');
            }
            id ??= String(next.empNo || `姓名:${next.name}`);
            if ([...view.state.people.values()].some(({ value }) => value.id !== id && value.name === next.name)) invalid('人员姓名不能重名');
            break;
          }
          case '班次参数': {
            mode = 'train.param';
            next = { ...current, ...values };
            if (!id) invalid('班次版本号必填');
            if (next.depart !== undefined && next.depart !== '是' && next.depart !== '否') invalid('是否发车请填是或否');
            const trialParams = new Map(view.state.trainParams);
            trialParams.set(id, { value: next as unknown as TrainParam, sourceRef: { seq }, fieldSources: {} });
            const trial = calculateCalendar(config, trialParams).trains.find((train) => train.train === id);
            if (trial && 'problem' in trial) invalid(trial.problem);
            if (trial?.depart && next.devFixPersonDays === undefined && (!current || Object.keys(fieldChanges(current, next)).length)) {
              warn('开发修问题总人天空着，本班不扣开发修问题占用');
            }
            break;
          }
          case '请假和借调':
          case '并行占用': {
            mode = sheet === '请假和借调' ? 'leave.upsert' : 'parallel.upsert';
            if (sheet === '请假和借调' && values.note === '不在') delete values.note;
            next = { ...current, ...values };
            if (typeof next.from !== 'string' || typeof next.to !== 'string' || next.from > next.to) invalid('开始、结束日期必填，结束日期不能早于开始日期');
            if (sheet === '请假和借调') {
              if (!view.capacity.people.some((person) => person.name === next.person && person.pool !== '不占池')) invalid('请假和借调的姓名必须在人员表里');
            } else {
              if (!['问题处理', '公共事务', '缓冲', '专项', '穿刺'].includes(String(next.type))) invalid('并行占用类型无效');
              if ((next.type === '专项' || next.type === '穿刺') && !next.name) invalid('专项、穿刺要填名称');
              if (next.pool !== '开发' && next.pool !== '测试') invalid('并行占用的所在池请填开发或测试');
              if (typeof next.personDays !== 'number' || next.personDays <= 0) invalid('总人天必须大于 0');
              if (!view.calendar.workdays.between(next.from, next.to).length) invalid('开始和结束日期之间没有工作日');
            }
            if (!current) {
              const overlap = sheet === '请假和借调' ? [...view.state.leaves.values()].map(({ value }) => value)
                .find((value) => value.person === next.person && value.from <= (next.to as string) && value.to >= (next.from as string))
                : [...view.state.parallel.values()].map(({ value }) => value)
                  .find((value) => value.type === next.type && value.name === next.name && value.pool === next.pool
                    && value.from <= (next.to as string) && value.to >= (next.from as string));
              if (overlap) warn(`与工具里已有的一条（${overlap.from}～${overlap.to}）日期重叠。可能是改了开始日期，导入会多出一条；改开始日期请到网页上改原来那条`);
            }
            if (Object.keys(fieldChanges(current ?? {}, next)).length && next.from < view.today) warn('开始日期早于今天，只影响今天及以后');
            id ??= `${sheet === '请假和借调' ? 'LE' : 'PA'}-${seq}`;
            break;
          }
          case '事务': {
            mode = current ? 'item.update' : 'item.create';
            if (values.id && !current) invalid('事务编号不存在，请从工具导出当前数据核对编号');
            delete values.id;
            if (current && current.status === '进行中' && values.startDate && values.startDate !== current.startDate) {
              delete values.startDate;
              warn(`${current.name}已是进行中，开工日期不采用新值。要反映进度变化请改剩余天数，录错了找管理员更正`);
            }
            if (values.status === '进行中' && current?.status !== '进行中'
              && typeof values.startDate === 'string' && values.startDate > view.today) {
              delete values.status;
              delete values.startDate;
              warn(`实际开工日不能晚于今天（${view.today}），状态和开工日期不采用`);
            }
            const todayRemaining = normalizeRemaining(values, current ?? {}, view, warn);
            next = { status: '排队', ...current, ...values };
            if (typeof next.remainingAsOf === 'string' && next.startDate == null && next.status === '进行中') invalid('进行中的事务要填开工日期');
            if (next.status === '排队' && !next.queueOrder) next.queueOrder = queueOrder;
            const plannedId = id ?? `SW-${String(lastItem + 1).padStart(4, '0')}`;
            const item = { ...next, id: plannedId } as unknown as Item;
            validateItem(item, view, id);
            if (!current) {
              const close = [...original.state.items.values()].find(({ value }) => similarName(value.name, item.name));
              if (close) warn(`名称与“${close.value.name}”相近，请人工确认`);
              lastItem++;
              if (next.status === '排队') queueOrder = Math.max(queueOrder, Number(next.queueOrder) + 1);
            }
            id = plannedId;
            const previous = current as unknown as Item | undefined;
            if (todayRemaining) {
              storePhase = true;
              next.todayPhase = phaseForRemaining(previous, item, view.calendar.workdays, view.today);
            }
            if (previous && previous.status !== item.status && (item.status === '已完成' || item.status === '已取消')) {
              storePhase = true;
              next.todayPhase = itemTiming(previous, view.calendar.workdays, view.today).phaseToday;
            }
            break;
          }
        }
        const payload = fieldChanges(current ?? {}, next);
        if (storePhase) payload.todayPhase = [current?.todayPhase ?? null, next.todayPhase];
        if (!Object.keys(payload).length) {
          counts[sheet].unchanged++;
          continue;
        }
        const target = { type: targetTypes[sheet], id: id! };
        const draft = { kind: mode, target, payload, importRow: `${sheet}!${row.line}` };
        drafts.push(draft);
        counts[sheet][current ? 'updated' : 'added']++;
        changes.push({ sheet, row: row.line, id: id!, action: current ? '更新' : '新增', fields: Object.entries(payload)
          .map(([key, pair]) => ({ field: label(sheet, key), from: (pair as unknown[])[0], to: (pair as unknown[])[1] })) });
        const withId = { ...next, id };
        if (sheet === '人员') view.state.people.set(id!, sourced(withId as unknown as Person, draft, seq));
        if (sheet === '班次参数') view.state.trainParams.set(id!, sourced(next as unknown as TrainParam, draft, seq));
        if (sheet === '请假和借调') view.state.leaves.set(id!, sourced(withId as unknown as Leave, draft, seq));
        if (sheet === '并行占用') view.state.parallel.set(id!, sourced(withId as unknown as Parallel, draft, seq));
        if (sheet === '事务') view.state.items.set(id!, sourced(withId as unknown as Item, draft, seq));
      } catch (error) {
        issues.push(issueFromError(sheet, error, row.line));
        counts[sheet].skipped++;
      }
    }
    if (sheet === '人员') view.capacity.people = [...view.state.people.values()].map(({ value }) => value);
    if (sheet === '班次参数') view.calendar = calculateCalendar(config, view.state.trainParams);
  }
  const missingRoles = missingRequiredRoles(view.capacity.people);
  for (const role of missingRoles) issues.push({
    sheet: '人员', level: '错误', message: `导入以后没有${role}${role === '管理员' ? '，没人能分配工具角色' : '，没人能组织排序和接纳'}`,
  });
  return { counts, changes, issues, drafts, missingRoles, hasPeopleSheet: !!sheets.人员 };
}
