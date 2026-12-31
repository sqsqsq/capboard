import { auditPage, buildAudit, type AuditRow } from '../core/audit.ts';
import type { StoreProvider } from '../data/store.ts';
import { same, type Change } from '../plan/changes.ts';
import { within } from '../plan/ctx.ts';
import { say, sayer, taskWord } from '../plan/say.ts';
import { cal } from '../plan/base.ts';
import { calc } from '../plan/calc.ts';
import type { HandItem, Join, Reply, State, Task, TaskState, Temp, TrainRule } from '../plan/types.ts';
import type { Call } from './api.ts';
import { countValue, dateValue, textValue } from './body.ts';
import { badRequest } from './errors.ts';
import { IMPORTED } from './notice-kind.ts';
import { CARRIED, DAILY, FILLED, type Act, type World } from './world.ts';
import { ELSEWHERE } from './write.ts';

/** 全站改动记录：2.0.0 的每次操作和 1.x 的旧记录，写成同一种行，新的在上。只在这里拼，页面直接显示。 */
export type AuditType = '需求' | '任务' | '班次' | '人员和组' | '权限和加入' | '日历' | '来源' | '导入' | '其他';
export interface AuditLine { /** 哪个对象 */ name: string; /** 哪一项 */ label: string; before: string; after: string }
export interface AuditEntry {
  seq: number;
  at: string;
  by: string;
  byName: string;
  level: number | null;
  client: string;
  type: AuditType;
  title: string;
  target: { type: string; id: string; name: string };
  /** 做了什么。 */
  lines: string[];
  /** 带来的变化。 */
  effect: string[];
  /** 改前改后。 */
  changes: AuditLine[];
  reason: string | null;
  importId: number | null;
  /** 本人这一次保存的编号，见 `ActRequest`；别人的不带。 */
  saveId?: string;
  /** 1.x 的记录。 */
  old: boolean;
}

const types: AuditType[] = ['需求', '任务', '班次', '人员和组', '权限和加入', '日历', '来源', '导入', '其他'];
const typeOfTarget: Record<string, AuditType> = {
  demand: '需求',
  content: '需求',
  target: '需求',
  need: '需求',
  plan: '需求',
  sr: '需求',
  task: '任务',
  train: '班次',
  shift: '班次',
  comp: '班次',
  person: '人员和组',
  group: '人员和组',
  other: '人员和组',
  loan: '人员和组',
  calendar: '日历',
  source: '来源',
  diff: '来源',
  apply: '权限和加入',
  level: '权限和加入',
  import: '导入',
};
const typeOf = (act: Act): AuditType =>
  act.importId !== null ? '导入' : act.type === CARRIED ? '任务' : act.type.startsWith('apply.') ? '权限和加入' : typeOfTarget[act.target.type] ?? '其他';

/* ---------- 2.0.0：把改动清单写成人看得懂的几行 ---------- */

/** 字段叫什么。没写在这里的是内部用的（编号、标记、算法要的），不列。 */
const labels: Record<string, string> = {
  name: '名称',
  desc: '说明',
  kind: '类别',
  rr: 'RR',
  noTrain: '不随火车',
  dueOn: '要求完成日期',
  scopeTBD: '范围待确认',
  needTest: '需要测试',
  expect: '期望',
  plan: '计划',
  agreedOn: '协商日期',
  merged: '代码合入',
  board: '确认上车',
  released: '发布',
  withdrawn: '撤出',
  groupId: '所属组',
  people: '人员',
  count: '人数',
  ratio: '每天投入',
  ownerId: '负责人',
  pd: '工作量',
  left: '剩余工作量',
  startOn: '开始日期',
  startedOn: '实际开始日',
  doneOn: '实际完成日',
  state: '状态',
  after: '前序任务',
  scope: '范围',
  needBy: '希望就绪日',
  reply: '组长回复',
  empNo: '工号',
  roles: '角色',
  max: '每天最多投入',
  active: '在名单中',
  joinOn: '到岗日',
  leaveOn: '最后在职日',
  offOn: '停用日',
  joins: '各组投入',
  temps: '临时投入',
  deputyIds: '副组长',
  heads: '分时段人数',
  headTo: '组长职务截止日',
  ratios: '各人每天投入',
  doubt: '待核实的剩余工作量',
  mode: '管理方式',
  headcount: '总人数',
  leadId: '组长',
  leaves: '请假',
  managers: '管理人',
  seId: '负责分工的 SE',
  components: '常用部件',
  status: '状态',
  no: '名称',
  base: '发布日',
  patchFor: '补丁类型',
  arDone: 'AR 完成日期',
  maps: '部件版本',
  full: '全量测试和修复',
  devGroups: '开发负责组',
  testGroups: '测试负责组',
  project: '项目',
  cond: '条件',
  from: '开始',
  to: '结束',
  work: '工作日',
  personId: '人员',
  by: '提出人',
  apart: '不分组',
  off: '不发车',
  note: '备注',
  urgent: '紧急程度',
  urgentWhy: '紧急理由',
  track: '只跟踪',
  end: '结束',
  back: '退回补充',
  actualPd: '实际工作量',
  span: '配合天数',
  result: '结果',
  report: '测试报告',
  reason: '原因',
  release: '发布日',
  seal: '封版日',
  cycle: '发布周期',
  crowd: '众测',
  crowdDays: '众测天数',
  fixDays: '问题修复天数',
  testDays: '全量测试天数',
  testPd: '全量测试工作量',
  lead: '封版前就绪天数',
};
/** 同一个字段在这几张表里另有说法 */
const own: Record<string, Record<string, string>> = {
  people: { scope: '管理的组' },
  loans: { fromId: '调出组', groupId: '调入组', steps: '分段约定', wish: '提名人员', by: '登记人' },
  hands: { fromId: '原负责组', toId: '接收组', day: '生效日期', replyBy: '希望答复日', direct: '直接划转', items: '转交的工作', by: '发起人' },
  versions: { off: '移出备选', by: '来源', srcId: 'DevOps 标识', seen: 'DevOps 核实', miss: '最近一次核实', was: '更正记录', into: '合并到', cut: '解除过的 DevOps 标识', cutNos: '解除过的 DevOps 版本' }
};
/** 一格里装着几项的，逐项比，只写变了的。空着的是什么意思。 */
const packs: Record<string, string> = { over: '照火车规则', rule: '空' };
const tables: Record<string, string> = {
  people: '人员',
  groups: '组',
  components: '部件',
  versions: '部件版本',
  trains: '火车',
  shifts: '班次',
  demands: '需求',
  contents: '交付内容',
  targets: '交付目标',
  srs: 'SR',
  ars: 'AR',
  tasks: '任务',
  needs: '依赖',
  rounds: '测试轮次',
  others: '需求外工作',
  loans: '借调',
  hands: '转交和交接',
  calendar: '工作日历',
  roleLevels: '角色等级',
};

interface Named { name?: string; no?: string; contentId?: string; trainId?: string; fromId?: string; toId?: string; groupId?: string | null }
/** 编号换成名称；取操作以后的样子，删掉了的从改动里取。 */
function namer(state: State, act: Act) {
  const gone = new Map(
    act.changes.filter((change) => change.field === undefined && Object.hasOwn(change, 'before')).map(
      (change) => [change.key, change.before as Named]
    )
  );
  const record = (table: string, id: string) =>
    (state[table as 'versions' | 'targets' | 'people'] as Record<string, Named> | undefined)?.[id] ?? gone.get(`${table}/${id}`);
  const name = (table: string, id: string): string => {
    const row = record(table, id);
    if (table === 'targets' && row)
      return [row.contentId && name('contents', row.contentId), row.trainId && name('trains', row.trainId)].filter(Boolean).join(' · ')
        || id;
    if (table === 'shifts' && row?.trainId && row.no) return say.shiftAt({ name: name('trains', row.trainId) }, row.no);
    // 同一项内容的开发、测试、配合测试同名，要带上阶段；和页面上的写法一样
    if (table === 'tasks' && row) return within({ state, me: null }, () => sayer(calc(state)).nameOf(row as Task));
    if (table === 'loans' && row?.fromId && row.groupId) return `${name('groups', row.fromId)}借给${name('groups', row.groupId)}`;
    if (table === 'hands' && row && 'personId' in row) return `${name('people', String(row.personId))}的工作交接`;
    if (table === 'hands' && row?.fromId && row.toId) return `${name('groups', row.fromId)}转交${name('groups', row.toId)}`;
    return row?.name ?? row?.no ?? id;
  };
  return name;
}

const refs: Record<string, string> = {
  fromId: 'groups',
  toId: 'groups',
  fixGroupId: 'groups',
  wish: 'people',
  groupId: 'groups',
  ownerId: 'people',
  leadId: 'people',
  deputyIds: 'people',
  into: 'versions',
  scope: 'groups',
  personId: 'people',
  by: 'people',
  people: 'people',
  managers: 'people',
  seId: 'people',
  components: 'components',
  after: 'tasks',
  devGroups: 'groups',
  testGroups: 'groups'
};
const units: Record<string, string> = {
  ratio: '%',
  max: '%',
  pd: ' 人天',
  left: ' 人天',
  actualPd: ' 人天',
  testPd: ' 人天',
  count: ' 人',
  headcount: ' 人',
  crowdDays: ' 天',
  fixDays: ' 天',
  testDays: ' 天',
  span: ' 个工作日',
  lead: ' 个工作日',
};

/** 把一格写成人看得懂的字。`day` 是改的那天，别的年份的日期写上年份。 */
function shower(state: State, day: string, name: (table: string, id: string) => string) {
  const date = (value: string) => `${value.slice(0, 4) === day.slice(0, 4) ? '' : `${value.slice(0, 4)} 年 `}${say.date(value)}`;
  const text = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? date(value) : value;
  const range = (from?: string | null, to?: string | null, none = '待定') =>
    from && to && from.slice(0, 4) === to.slice(0, 4) ? date(from).replace(say.date(from), say.range(from, to))
      : `${from ? date(from) : none}～${to ? date(to) : none}`;
  const since = (from?: string | null, to?: string | null) => (from && to ? range(from, to) : from ? `${date(from)}起` : to ? `到 ${date(to)}` : '');
  const part = (l: readonly { groupId: string; ratio: number }[]) => l.map((x) => `${name('groups', x.groupId)} ${x.ratio}%`).join('、');
  // 一格里是一组东西的，各写各的
  const packed: Record<string, (value: never) => string> = {
    joins: (x: Join) => `${part([x])}${since(x.from, x.to) && `（${since(x.from, x.to)}）`}`,
    temps: (x: Temp) => `${range(x.from, x.to)}投入${part([x])}${x.outs.length ? `，从${part(x.outs)}调出` : ''}`,
    steps: (x: { from: string; count: number; ratio: number }) => `${date(x.from)}起 ${x.count} 人，每天 ${x.ratio}%`,
    heads: (x: { from: string; count: number }) => `${date(x.from)}起 ${x.count} 人`,
    ratios: (x: Record<string, number>) => Object.entries(x).map(([id, n]) => `${name('people', id)} ${n}%`).join('、') || '空',
    headTo: (x: Record<string, string>) => Object.entries(x).map(([id, day]) => `${name('people', id)} ${date(day)}`).join('、') || '空',
    doubt: (x: { old: number; now: number }) => `升级前 ${x.old} 人天，重新核算 ${x.now} 人天`,
    items: (x: HandItem) => `${name('tasks', x.taskId)}${x.repair ? '（后续返修）' : ''}：${[
      x.state, x.done && `${date(x.done.on)}起${x.repair ? '' : `，剩余 ${x.done.left} 人天`}`, x.toId && `接手 ${name('people', x.toId)}`, x.seat && `接手 ${x.seat.people.map((id) => name('people', id)).join('、') || `${x.seat.count} 人`}`, x.why
    ].filter(Boolean).join('，')}`,
    seen: (x: { no: string; on: string }) => `${x.no}（${date(x.on)}核实）`,
    miss: (x: { why: string; on: string }) => `${x.why}（${date(x.on)}）`,
    was: (x: { no: string; on: string; reason?: string }) => `${x.no}（${date(x.on)}更正${x.reason ? `，${x.reason}` : ''}）`
  };
  return function show(field: string, value: unknown): string {
    if (value == null || value === '') return '空';
    if (typeof value === 'boolean') return value ? '是' : '否';
    if (typeof value === 'number') return `${value}${units[field] ?? ''}`;
    if (typeof value === 'string' && field === 'state') return taskWord[value as TaskState] ?? value;
    if (field === 'scope' && value === '全部') return '全部组';
    if (typeof value === 'string') return field === 'plan' ? name('shifts', value) : refs[field] ? name(refs[field], value) : text(value);
    if (Array.isArray(value)) return value.length ? value.map((one) => show(field === 'leaves' ? 'leave' : field, one)).join('、') : '空';
    if (Object.hasOwn(packed, field)) return packed[field](value as never);
    if (field === 'cycle') return within({ state, me: null }, () => say.cycle({ cycle: value as TrainRule['cycle'] }));
    if (field === 'full') {
      const { groupId, kind, pd, people } = value as State['shifts'][string]['full'][number];
      const who = people.map(({ id }) => name('people', id)).join('、');
      return `${name('groups', groupId)}${kind} ${pd} 人天${who && `（${who}）`}`;
    }
    if (field === 'reply') {
      const { how, readyOn, reason } = value as Reply, when = readyOn ? `${date(readyOn)}就绪` : '就绪日待定';
      return how === '退回' ? `已退回：${reason}` : [`已接单，${when}`, reason].filter(Boolean).join('，');
    }
    const { shiftId, date: on, on: done, start, end, from, to, why, reason, how, kind, readyOn, componentId, versionId } = value as Record<
      string,
      string | null | undefined
    >;
    if (componentId) return `${name('components', componentId)}${versionId ? ` ${name('versions', versionId)}` : '（版本未定）'}`;
    if (start || end) return range(start, end);
    if (from || to) return `${range(from, to)}${why ? `（${why}）` : ''}`;
    const when = readyOn ?? on ?? done;
    return [how ?? kind, shiftId && name('shifts', shiftId), when && date(when), reason].filter(Boolean).join('，') || '已填写';
  };
}

/** 重排一次最多逐条列这么多，多的只写还有几条。 */
const MOVED = 20;
/** 重排需求：每条需求从第几到第几。新提的只是接在后面，不算。 */
function moves({ before, after }: Change, name: (table: string, id: string) => string): AuditLine[] {
  if (!Array.isArray(before) || !Array.isArray(after)) return [];
  const was = new Map(before.map((id, index) => [id, index + 1]));
  const rows = after.flatMap((id, index): AuditLine[] =>
    typeof id === 'string' && was.has(id) && was.get(id) !== index + 1
      ? [{ name: `需求：${name('demands', id)}`, label: '优先顺序', before: `第 ${was.get(id)}`, after: `第 ${index + 1}` }]
      : []
  );
  if (rows.length <= MOVED) return rows;
  return [...rows.slice(0, MOVED), { name: `另有 ${rows.length - MOVED} 条需求`, label: '优先顺序', before: '', after: '顺次移动' }];
}

function changeLines(
  { changes }: Act, state: State, name: (table: string, id: string) => string, show: (field: string, value: unknown) => string
): AuditLine[] {
  const file = cal({ ...state.calendar, edits: {} });
  return changes.flatMap((change): AuditLine[] => {
    if (change.key === 'order') return moves(change, name);
    if (change.key.startsWith('calendar/')) {
      const on = change.key.slice(9);
      // 只存调整过的日子，没调整的照日历文件
      const day = (value: unknown) => {
        const { work, name: why } = (value ?? { work: file.isWork(on), name: '' }) as { work: boolean; name: string };
        return `${work ? '工作日' : '休息日'}${why ? `（${why}）` : ''}`;
      };
      return [{ name: `工作日历：${say.dateW(on)}`, label: '日期类型', before: day(change.before), after: day(change.after) }];
    }
    const cut = change.key.indexOf('/');
    const table = cut < 0 ? change.key : change.key.slice(0, cut);
    const id = cut < 0 ? '' : change.key.slice(cut + 1);
    if (!Object.hasOwn(tables, table)) return [];
    const head = `${tables[table]}${id ? `：${name(table, id)}` : ''}`;
    const line = (key: string, before: unknown, after: unknown): AuditLine[] => {
      if (Object.hasOwn(packs, key)) {
        const [was, now] = [before ?? {}, after ?? {}] as Record<string, unknown>[], none = packs[key];
        return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((one) => !same(was[one], now[one])).map((one) => ({
          name: head,
          label: labels[one] ?? one,
          before: was[one] == null ? none : show(one, was[one]),
          after: now[one] == null ? none : show(one, now[one])
        }));
      }
      const label = table === 'roleLevels' ? key : own[table]?.[key] ?? (Object.hasOwn(labels, key) ? labels[key] : undefined);
      if (!label) return [];
      return [{ name: head, label, before: show(key, before), after: show(key, after) }];
    };
    if (change.field !== undefined) return line(change.field, change.before, change.after);
    if (Object.hasOwn(change, 'after')) return [{ name: head, label: '新增', before: '', after: '' }];
    // 删掉的写原来是什么，空着的不写
    return [
      { name: head, label: '删除', before: '', after: '' },
      ...Object.entries(change.before ?? {}).flatMap(([key, value]) => line(key, value, null)).filter(({ before }) => before !== '空')
    ];
  });
}

/** 一次操作改了哪几处，写成人看得懂的字；没有写得出来的是 null。 */
export function changed(act: Act, state: State): AuditLine[] | null {
  const name = namer(state, act), rows = changeLines(act, state, name, shower(state, act.at, name));
  return rows.length ? rows : null;
}

function entryOf(act: Act, state: State): AuditEntry {
  const { seq, at, by, byName, level, client, target, title, logs, lines, reason, importId } = act;
  const name = namer(state, act);
  const table = {
    demand: 'demands',
    target: 'targets',
    task: 'tasks',
    shift: 'shifts',
    train: 'trains',
    person: 'people',
    group: 'groups',
    content: 'contents',
    comp: 'components',
    other: 'others'
  }[target.type];
  return {
    seq, at, by, byName, level, client,
    type: typeOf(act),
    title,
    target: { ...target, name: table ? name(table, target.id) : '' },
    lines: logs.flatMap(({ text }) => text.includes(ELSEWHERE) ? [] : [text]),
    effect: lines,
    changes: changeLines(act, state, name, shower(state, at, name)),
    reason, importId,
    old: false
  };
}

/** 这次操作动了哪些对象，“看某一个对象的改动”按它找。 */
const touches = (act: Act, target: string) =>
  `${act.target.type}:${act.target.id}` === target || act.logs.some(
    (line) => `${line.kind}:${line.objId}` === target || `demand:${line.demandId}` === target
  );

/* ---------- 1.x ---------- */

/** 升级时编号没变，只是换了叫法：看一条需求的改动，连它在 1.x 时候的一起找。 */
const oldKind: Record<string, string> = { demand: 'item', task: 'assignment', shift: 'train', group: 'pool' };
const oldTarget = (target: string) => target.replace(/^\w+/, (kind) => Object.hasOwn(oldKind, kind) ? oldKind[kind] : kind);

interface OldRow { entry: AuditEntry; refs: readonly string[] }
const oldEntry = (row: AuditRow): AuditEntry => ({
  seq: row.seq,
  at: row.at,
  by: row.by,
  byName: row.byName,
  level: row.level,
  client: row.client,
  type: row.importId === null ? row.type : '导入',
  title: row.title,
  target: row.target,
  lines: row.summary ? [row.summary] : [],
  effect: row.effect ? [row.effect.text] : [],
  changes: row.changes.map(({ label, text, said }) => {
    // 只写了一个值的是新建或删掉时的
    const only = text.slice(label ? label.length + 1 : 0), [before, after] = said ?? (row.deleted ? [only, '空'] : ['空', only]);
    return { name: row.target.name, label, before, after };
  }),
  reason: row.reason,
  importId: row.importId,
  old: true,
});

/** 起点以前的记录不会再变，算一次就行。看不看得到请假说明，各算一份。 */
const oldRows = new WeakMap<StoreProvider, Map<string, OldRow[]>>();
async function oldOf(store: StoreProvider, { seq: baseSeq, at }: World['base'], notes: boolean): Promise<OldRow[]> {
  const kept = oldRows.get(store) ?? new Map<string, OldRow[]>();
  oldRows.set(store, kept);
  const key = `${baseSeq}:${notes}`;
  let rows = kept.get(key);
  if (!rows) {
    const entries = baseSeq > 1
      ? (await store.listEntries()).filter((entry) => entry.seq < baseSeq && entry.kind !== 'act' && entry.kind !== 'base')
      : [];
    const audit = entries.length
      ? buildAudit(entries, await store.listImports({ untilTime: at }), { leaveNotes: notes })
      : { rows: [], batches: [] };
    rows = auditPage(audit, { limit: Number.MAX_SAFE_INTEGER }).rows.flatMap((row): OldRow[] => {
      if (!('byName' in row)) return [];
      if (!('entries' in row)) return [{ entry: oldEntry(row), refs: row.refs }];
      // 一次导入合成一条，里面每一行写一句
      const inner = row.entries.map(oldEntry);
      return [
        {
          refs: row.entries.flatMap(({ refs }) => refs),
          entry: {
            seq: row.seq ?? 0,
            at: row.at,
            by: row.by,
            byName: row.byName,
            level: null,
            client: 'web',
            type: '导入',
            title: `导入 ${row.fileName}`,
            target: { type: 'import', id: String(row.importId), name: row.fileName },
            lines: row.noChange ? ['文件内容和当时的数据一样，没有改动'] : [],
            effect: row.effect ? [row.effect.text] : [],
            changes: inner.flatMap(
              (one) => one.changes.length ? one.changes : [{ name: one.title, label: one.lines.join('；') || '改动', before: '', after: '' }]
            ),
            reason: row.reason,
            importId: row.importId,
            old: true
          }
        }
      ];
    });
    kept.set(key, rows);
  }
  return rows;
}

/** 导入的文件和当时的数据一样：没有写入，只有批次。也写一条，让人知道导入过。 */
async function sameFiles(store: StoreProvider, { base, state }: World): Promise<Act[]> {
  const batches = await store.listImports({ sinceTime: base.at, untilTime: `${state.today}T23:59:59+08:00` });
  return batches.filter(({ firstSeq }) => firstSeq === null).map(({ id, at, by, byName, client, reason, fileName }) => ({
    // 没有写入就没有序号，用批次号的负数，一条一个
    seq: -id,
    at, by, byName,
    level: null,
    client,
    target: { type: 'import', id: String(id) },
    reason,
    importId: id,
    type: IMPORTED,
    title: `导入 ${fileName}`,
    changes: [],
    logs: [],
    lines: ['文件内容和当时的数据一样，没有改动'],
  }));
}

export async function auditOf(call: Call, store: StoreProvider): Promise<Record<string, unknown>> {
  const query = call.url.searchParams;
  const type = textValue(query.get('type'), 'type') as AuditType | undefined;
  if (type && !types.includes(type)) return badRequest(`type 只能是 ${types.join('、')}`);
  const by = textValue(query.get('by'), 'by'), target = textValue(query.get('target'), 'target');
  const from = dateValue(query.get('from'), '开始日期'), to = dateValue(query.get('to'), '结束日期');
  const offset = countValue(query.get('cursor'), 'cursor') ?? 0, limit = Math.min(countValue(query.get('limit'), 'limit') || 100, 500);
  const { world, visible, level, person } = call;
  const wanted = (row: { at: string; by: string }, kind: AuditType) =>
    (!type || kind === type)
    && (!by || (by === '系统' ? row.by.startsWith('系统:') : row.by === by))
    && (!from || row.at.slice(0, 10) >= from)
    && (!to || row.at.slice(0, 10) <= to);
  // 先挑再写：每一页只把要显示的几条写成文字
  const again = await sameFiles(store, world);
  const all = again.length ? [...world.acts, ...again].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) : world.acts;
  const acts = all.filter(
    // 升级核对没有要说的，只是做过的记号，不列
    (act) => act.type !== DAILY && act.type !== FILLED && (act.type !== CARRIED || act.logs.length > 0) && wanted(act, typeOf(act)) && (!target || touches(act, target))
  )
    .flatMap((act) => visible.act(act) ?? [])
    .reverse();
  const old = (await oldOf(store, world.base, level >= 3)).flatMap(({ entry: row, refs }) =>
    row.at.slice(0, 10) <= world.state.today
      && (level >= 5 || row.target.type !== 'join')
      && wanted(row, row.type)
      && (!target || refs.includes(oldTarget(target)))
      ? [row]
      : []
  );
  const total = acts.length + old.length;
  const rows = [
    ...acts.slice(offset, offset + limit).map((act) => ({
      ...entryOf(act, world.state),
      ...act.saveId && act.by === person?.id ? { saveId: act.saveId } : {}
    })),
    ...old.slice(Math.max(0, offset - acts.length), Math.max(0, offset + limit - acts.length)),
  ];
  return {
    types, total, rows,
    nextCursor: offset + limit < total ? offset + limit : null,
    upgradedOn: world.base.seq > 1 && !world.base.scene ? world.base.day : null
  };
}
