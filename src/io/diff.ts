import { calculateCalendar } from '../core/calendar.ts';
import { convertV1 } from '../core/v1-conversion.ts';
import { largestRemainder, toHundredths } from '../core/quantities.ts';
import { itemTiming, phaseForRemaining } from '../core/occupancy.ts';
import type { Item, Leave, Parallel, Person, Role, Sourced, TrainParam } from '../core/model.ts';
import type { Snapshot } from '../data/replay.ts';
import type { EntryKind } from '../data/store.ts';
import { invalid } from '../server/errors.ts';
import { defaultRoleLevels, effectiveRoleLevels, missingRequiredLevels, newPersonId, toolRole, type AccountRules } from '../core/role-levels.ts';
import type { Level } from '../core/model.ts';
import { lastItemId, nextQueueOrder, validateItem } from '../server/routes/items.ts';
import { roleList } from '../server/routes/pool.ts';
import type { View } from '../server/views.ts';
import { fieldChanges, type Body, type Draft } from '../server/write.ts';
import { lookup, similarName } from './dedupe.ts';
import type { ExcelRow, ReadSheet, Sheet } from './read-xlsx.ts';
import { headerErrors, issueFromError, label, normalizeRow, type Issue } from './validate.ts';
import { legacyItem, legacyParallel, legacyParallelGroups, legacyParallelKey, legacyPerson, legacyTrainParam } from './legacy-projection.ts';

const order: Sheet[] = ['人员', '班次参数', '请假和借调', '并行占用', '事务'];
const targetTypes = { 人员: 'person', 班次参数: 'train', 请假和借调: 'leave', 并行占用: 'parallel', 事务: 'item' } as const;

type Counts = { added: number; updated: number; unchanged: number; skipped: number };
interface Change { sheet: Sheet; row: number; id: string; action: '新增' | '更新'; fields: { field: string; from: unknown; to: unknown }[] }

export interface Preview {
  counts: Record<Sheet, Counts>;
  changes: Change[];
  issues: Issue[];
  drafts: Draft[];
  missingLevels: Level[];
  hasPeopleSheet: boolean;
  converted?: { pools: number; assignments: number };
  unclaimed?: ReturnType<typeof convertV1>['unclaimed'];
  overdue?: ReturnType<typeof convertV1>['overdue'];
  /** 人员表里列了的人，现在和导入以后各在哪个池（6.6 节、E-29）；没列出的人不在这里，档案不动。 */
  placements?: Placement[];
}

type PoolRef = { id: string; name: string; new?: boolean; pending?: boolean } | null;
export interface Placement { person: { id: string; name: string; added?: boolean }; now: PoolRef; after: PoolRef }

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

export function previewImport(sheets: Partial<Record<Sheet, ReadSheet>>, original: View,
  config: Parameters<typeof calculateCalendar>[0], level: Level = 0, convert = false, rules?: AccountRules,
): Preview {
  const view: View = { ...original, state: shadow(original.state), capacity: { ...original.capacity } };
  const parallelGroups = convert ? legacyParallelGroups(original.state) : new Map<string, never>();
  if (convert) for (const [id, sourced] of view.state.people) {
    view.state.people.set(id, { ...sourced, value: legacyPerson(sourced.value, original.state) });
  }
  if (convert) {
    for (const [id, sourced] of view.state.trainParams) view.state.trainParams.set(id, { ...sourced, value: legacyTrainParam(sourced.value, original.state) });
    for (const [id, sourced] of view.state.parallel) view.state.parallel.set(id, { ...sourced, value: legacyParallel(sourced.value) });
  }
  const counts = Object.fromEntries(order.map((sheet) => [sheet, { added: 0, updated: 0, unchanged: 0, skipped: 0 }])) as Preview['counts'];
  const changes: Change[] = [];
  const issues: Issue[] = [];
  const drafts: Draft[] = [];
  const listed = new Set<string>();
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
    // 导入以后一个非空工号只属于一个人：按这一批最终会采用的工号查，和名单里不在这批的人一起比，和行序无关（6.6 节，D-168 ①）
    const finalEmpNo = ({ values, match }: typeof prepared[number]) => !match.current ? values.empNo
      : values.empNo && values.empNo !== match.current.empNo && (!rules || level >= 5) ? values.empNo : match.current.empNo;
    const owners = new Map<unknown, Set<string>>();
    if (sheet === '人员') {
      const own = (empNo: unknown, key: string) => { if (empNo) owners.set(empNo, (owners.get(empNo) ?? new Set()).add(key)); };
      for (const entry of prepared) own(finalEmpNo(entry), entry.match.key);
      for (const { value } of view.state.people.values()) if (!frequencies.has(`人员:${value.id}`)) own(value.empNo, `人员:${value.id}`);
    }
    for (const entry of prepared) {
      const { row, values, match } = entry;
      const warn = (message: string, field?: string) => issues.push({ sheet, row: row.line, field, level: '提醒', message });
      if (frequencies.get(match.key)! > 1) {
        issues.push({ sheet, row: row.line, level: '错误', message: '同一批里有重复的行，这几行都不采用' });
        counts[sheet].skipped++;
        continue;
      }
      const empNo = sheet === '人员' ? finalEmpNo(entry) : undefined;
      if (empNo && owners.get(empNo)!.size > 1) {
        issues.push({ sheet, row: row.line, field: '工号', level: '错误', message: `导入以后会有两个人的工号都是 ${empNo}，涉及的行都不采用` });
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
            // 新加的人所在池空着，按不占池导入，所在组不看（6.6 节，D-166）；已有的人空着照旧不改
            const noPool = !current && next.pool == null;
            if (noPool) {
              next.pool = '不占池';
              delete next.group;
            }
            if (next.pool !== '开发' && next.pool !== '测试' && next.pool !== 'SE' && next.pool !== '不占池') invalid('所在池请填开发、测试、SE 或不占池');
            const defaultRoles = next.pool === '不占池' ? [] : [next.pool];
            const previous = roleList(current?.roles ?? defaultRoles, true);
            let supplied = values.roles as string[] | undefined;
            // 统一账号模式下“管理员”谁导都不采用，同一格其余角色照常（2.3 节）
            const adminCell = !!rules && !!supplied?.includes('管理员');
            if (adminCell) supplied = supplied!.filter((role) => role !== '管理员');
            if (!current && next.pool === '不占池' && !supplied?.length) invalid('不占池的人须填写工具角色', { field: 'roles' });
            if (noPool) warn('所在池空着，按不占池导入。要占池，在表里填所在池，或导入以后在“人力 · 名单”里调进池', '所在池');
            if (adminCell) warn('管理员只由配置 admins 给', '工具角色');
            const known = supplied?.filter((role) => role === '版本经理' || Object.hasOwn(defaultRoleLevels, role));
            if (supplied && known && supplied.length !== known.length) {
              warn(`不认识的工具角色不采用：${supplied.filter((role) => !known.includes(role)).join('、')}`, '工具角色');
            }
            const roles = roleList(known?.length ? known : previous, true);
            // 统一账号模式两边都不看“管理员”：只差它的不算变化；照常写入的，把库里存着的“管理员”加回去（6.6 节）
            const strip = (list: Role[]) => rules ? list.filter((role) => role !== '管理员') : list;
            const [was, now] = [strip(previous), strip(roles)];
            const rolesChanged = now.length !== was.length || now.some((role) => !was.includes(role));
            if (original.state.people.size && level < 5 && rolesChanged) {
              next.roles = previous;
              warn('改工具角色要 5 级', '工具角色');
            } else next.roles = !rolesChanged ? previous : rules && previous.includes('管理员') ? [...now, '管理员'] : roles;
            if (rules && level < 5) {
              // 统一账号模式改已有人员的工号要 5 级，含按姓名补工号；这一格不采用（D-166 ⑩）
              if (current && values.empNo !== undefined && values.empNo !== current.empNo) {
                if (current.empNo === undefined) delete next.empNo;
                else next.empNo = current.empNo;
                warn('改工号要 5 级', '工号');
              }
              // 池的默认角色绕不过门槛：达到 join.approveFromLevel 的不给（2.3 节）
              if (!current) {
                const levels = effectiveRoleLevels(view.state.roleLevels, rules);
                const withheld = (next.roles as Role[]).filter((role) => levels[toolRole(role)] >= rules.approveFromLevel);
                next.roles = (next.roles as Role[]).filter((role) => !withheld.includes(role));
                for (const role of withheld) {
                  warn(`${toolRole(role)}是 ${levels[toolRole(role)]} 级，要管理员批，没有给：请本人登录以后申请，或由管理员给`, '工具角色');
                }
              }
            }
            if (typeof next.joinDate === 'string' && typeof next.leaveDate === 'string' && next.joinDate > next.leaveDate) {
              invalid('离池日期不能早于入池日期');
            }
            id ??= newPersonId((taken) => view.state.people.has(taken), next.empNo ? String(next.empNo) : undefined, String(next.name));
            if ([...view.state.people.values()].some(({ value }) => value.id !== id && value.name === next.name)) invalid('人员姓名不能重名');
            // 按工号认成名单里的人、姓名不同：照常改名，提醒一句（6.6 节，D-168 ⑤）
            if (current && values.empNo && values.name && current.empNo === values.empNo && String(current.name).trim() !== String(values.name).trim()) {
              warn(`工号 ${values.empNo} 是名单里的${current.name}，这一行会把姓名改为${values.name}。不是同一个人的，改正工号再导入`, '姓名');
            }
            break;
          }
          case '班次参数': {
            mode = 'train.param';
            next = { ...current, ...values };
            if (!id) invalid('班次版本号必填');
            if (next.depart !== undefined && next.depart !== '是' && next.depart !== '否') invalid('是否发车请填是或否');
            for (const field of ['fullTestPersonDays', 'devFixPersonDays']) {
              if (next[field] != null && toHundredths(Number(next[field])) === undefined) invalid('总人天最多两位小数');
            }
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
              const group = parallelGroups.get(legacyParallelKey(values));
              if (group && !group.projected) invalid('旧表无法区分这几条并行任务，请在人力页按池修改');
              if (!['问题处理', '公共事务', '缓冲', '专项', '穿刺'].includes(String(next.type))) invalid('并行占用类型无效');
              if ((next.type === '专项' || next.type === '穿刺') && !next.name) invalid('专项、穿刺要填名称');
              if (next.pool !== '开发' && next.pool !== '测试') invalid('并行占用的所在池请填开发或测试');
              if (typeof next.personDays !== 'number' || next.personDays <= 0) invalid('总人天必须大于 0');
              if (toHundredths(Number(next.personDays)) === undefined) invalid('总人天最多两位小数');
              if (!view.calendar.workdays.between(next.from, next.to).length) invalid('开始和结束日期之间没有工作日');
              if (group?.projected && group.rows.length > 1) {
                const delta = fieldChanges({ ...group.projected }, values);
                if (Object.keys(delta).length) {
                  const budget = toHundredths(Number(next.personDays))!;
                  const amounts = largestRemainder(budget, group.rows.map((part) => part.poolId ? part.personDays : toHundredths(part.personDays)!));
                  for (const [i, part] of group.rows.entries()) {
                    const updated = { ...delta };
                    if (updated.personDays) {
                      if (amounts[i] === part.personDays) delete updated.personDays;
                      else updated.personDays = [part.personDays / 100, amounts[i] / 100];
                    }
                    if (Object.keys(updated).length) drafts.push({ kind: 'parallel.upsert', target: { type: 'parallel', id: part.id },
                      payload: updated, importRow: `${sheet}!${row.line}` });
                  }
                  counts[sheet].updated++;
                  changes.push({ sheet, row: row.line, id: group.projected.id, action: '更新', fields: Object.entries(delta)
                    .map(([key, pair]) => ({ field: label(sheet, key), from: (pair as unknown[])[0], to: (pair as unknown[])[1] })) });
                } else counts[sheet].unchanged++;
                continue;
              }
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
            if (convert && current?.decision) {
              const item = legacyItem(current as unknown as Item, view.state);
              if (values.committedTrain === '双月版本' && item.committedTrain !== '双月版本') {
                delete values.committedTrain;
                warn('改成“双月版本”不采用：改承诺不能选它，它只给录老工作用', '承诺班次');
              }
              const cardFields = ['name', 'type', 'proposer', 'proposedOn', 'urgency', 'expectedRelease', 'urgencyReason', 'dependency', 'dependencyReady'];
              if (item.decision === '待接纳') cardFields.push('queueOrder');
              if (item.decision === '已接纳' && item.withTrain) cardFields.push('committedTrain');
              const card = Object.fromEntries(Object.entries(values).filter(([key]) => cardFields.includes(key)));
              const ignored = fieldChanges({ ...item }, Object.fromEntries(Object.entries(values)
                .filter(([key]) => key !== 'note' && !cardFields.includes(key))));
              for (const key of Object.keys(ignored)) warn('已转成承接的列不采用。第二版里请在需求的分配抽屉里改承接', label(sheet, key));
              if (values.cloud === '是') warn('请给云侧的工作加一条云侧池的承接');
              const revised = { ...item, ...card };
              if (!revised.name || !revised.proposer || !['需求', '专项', '穿刺'].includes(revised.type)) invalid('请填写名称、类型和提出人');
              if ([...view.state.items.values()].some(({ value }) => value.id !== id && value.name === revised.name)) invalid('需求名称不能重名');
              if (revised.urgency === '固定日期' && !revised.expectedRelease) invalid('固定日期的需求须填期望上线日期');
              if (revised.urgency && ['紧急', '固定日期'].includes(revised.urgency) && !revised.urgencyReason) invalid('请填写紧急或固定日期的理由');
              if (card.committedTrain && card.committedTrain !== '双月版本' && !view.calendar.trains.some((train) =>
                train.train === card.committedTrain && train.depart && !('problem' in train))) invalid(`${card.committedTrain} 不是可承诺的发车班次`);
              const payload = fieldChanges(current, card);
              const committed = String(revised.committedTrain ?? '');
              if (committed && Object.hasOwn(payload, 'committedTrain') && item.committedTrain && committed > item.committedTrain) {
                drafts.push({ kind: 'item.recommit', target: { type: 'item', id: id! },
                  payload: { committedTrain: payload.committedTrain }, importRow: `事务!${row.line}` });
                delete payload.committedTrain;
              }
              if (Object.keys(payload).length) drafts.push({ kind: 'item.update', target: { type: 'item', id: id! }, payload, importRow: `事务!${row.line}` });
              const change = fieldChanges(current, card);
              counts[sheet][Object.keys(change).length ? 'updated' : 'unchanged']++;
              if (Object.keys(change).length) changes.push({ sheet, row: row.line, id: id!, action: '更新', fields: Object.entries(change)
                .map(([key, pair]) => ({ field: label(sheet, key), from: (pair as unknown[])[0], to: (pair as unknown[])[1] })) });
              if (Object.keys(change).length) view.state.items.set(id!, { ...view.state.items.get(id!)!, value: { ...current, ...card } as unknown as Item });
              continue;
            }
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
              if (close) warn(`和已有事务“${close.value.name}”相近，请确认是不是同一条`, '名称');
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
        if (sheet === '人员' && id) listed.add(id);
        const payload = fieldChanges(current ?? {}, next);
        if (sheet === '人员' && convert && current?.poolId && typeof next.group === 'string') {
          const own = view.state.pools.get(String(current.poolId))?.value;
          if (own && (next.group === own.name || String(next.pool) + next.group === own.name) && next.pool === own.category) {
            delete payload.group;
          }
        }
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
  const missingLevels = rules ? [] : missingRequiredLevels(view.capacity.people, view.state.roleLevels);
  for (const level of missingLevels) issues.push({
    sheet: '人员', field: '工具角色', level: '错误', message: level === 5
      ? '导入以后没有 5 级的人（管理员），没人能改工具角色和等级对应表。改好前不能确认导入'
      : '导入以后没有 4 级的人（开发经理、开发组长），没人能排序和正式导入。至少要有一个 5 级、一个 4 级的人，可以是同一个人。改好前不能确认导入',
  });
  const preview: Preview = { counts, changes, issues, drafts, missingLevels, hasPeopleSheet: !!sheets.人员 };
  if (!convert) return preview;
  const result = convertV1(view.state, config, view.today, original.state);
  for (const issue of result.issues) issues.push({ sheet: '事务', level: '提醒', message: `${issue.item} ${issue.message}` });
  const existingDrafts = drafts.filter(({ target }) => target.type === 'item' ? original.state.items.has(target.id)
    : target.type === 'train' ? original.state.trainParams.has(target.id)
      : target.type === 'leave' ? original.state.leaves.has(target.id)
        : target.type === 'parallel' && original.state.parallel.has(target.id)).map((entry) => {
    const fields = entry.target.type === 'train' ? ['fullTestPersonDays', 'devFixPersonDays'] : entry.target.type === 'parallel' ? ['personDays'] : [];
    const payload = { ...entry.payload };
    for (const field of fields) if (Array.isArray(payload[field])) {
      payload[field] = (payload[field] as (number | null)[]).map((value) => value == null ? null : toHundredths(value));
    }
    return { ...entry, payload };
  });
  return { ...preview, drafts: [...result.drafts, ...existingDrafts],
    converted: { pools: result.pools.size - original.state.pools.size,
      assignments: result.items.reduce((count, item) => count + (item.assignments?.length ?? 0), 0) }, unclaimed: result.unclaimed, overdue: result.overdue,
    placements: [...listed].flatMap((id) => {
      const person = result.people.get(id);
      if (!person) return [];
      const ref = (poolId: string | undefined, pools: Snapshot['pools']): PoolRef => {
        const pool = poolId ? pools.get(poolId)?.value : undefined;
        return pool ? { id: pool.id, name: pool.name, ...pool.pending ? { pending: true } : {} } : null;
      };
      const after = ref(person.poolId, result.pools);
      return [{ person: { id, name: person.name, ...original.state.people.has(id) ? {} : { added: true } }, now: ref(original.state.people.get(id)?.value.poolId, original.state.pools),
        after: after && !original.state.pools.has(after.id) ? { ...after, new: true } : after }];
    }) };
}
