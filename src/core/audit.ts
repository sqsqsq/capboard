import { changes, replay, type Snapshot } from '../data/replay.ts';
import type { Entry, EntryKind, ImportRecord, TrainConfirmPayload } from '../data/store.ts';
import type { Assignment, Level } from './model.ts';
import { overloadSpans, poolLeftLines, shown, spaced } from './wording.ts';
import { memberCap } from './pools.ts';

/** 改动记录（5.29、7.22 节，D-178）：从写入记录按 seq 重放算改前改后，不存库。 */

export interface AuditChange {
  field: string;
  /** 中文名；承接的写“{阶段}（{池}）：{字段}”，排队的写“{需求}：排队”。 */
  label: string;
  /** 对外的数：人天已从存储单位换回来（8.1 节）。 */
  before: unknown;
  after: unknown;
  unit?: string;
  /** train.param 1.1.0 起记的写入时的默认值（6.12 节）；老记录没有这一项，不倒推。 */
  default?: { value: unknown; from: string } | null;
  /** 改的是哪条需求（承接、排队的改动都归回需求）。 */
  item?: string;
  assignment?: string;
  text: string;
  /** text 里“→”两边的字。只写了一个值的（新建、删掉）没有。名称里也会有“→”，不能拿 text 去拆 */
  said?: [string, string];
}

export interface AuditEffect {
  items: { id: string; name: string; from: string | null; to: string | null }[];
  delays: { id: string; name: string }[];
  overloads: { name: string; date: string; shortage: number; items: string[] }[];
  /** 各班按类别的还剩（人天）、每天至少还剩几人，改前改后（7.8 节）；只列变了的。 */
  trains: { train: string; category: string; remaining: [number, number]; people: [number | null, number | null] }[];
  text: string;
}

export interface AuditRow {
  seq: number;
  /** 2.0.0 的改动记录里归哪一类 */
  type: OldType;
  /** 对谁做了什么：“开发 5：设置离组日” */
  title: string;
  at: string;
  by: string;
  byName: string;
  level: Level | null;
  client: string;
  kind: string;
  target: { type: string; id: string; name: string };
  /** 这条写入涉及的对象，`类型:id`；历史页签和 409 按它取。 */
  refs: string[];
  created?: true;
  deleted?: true;
  changes: AuditChange[];
  /** 不按字段写的几种：删除、确认、保持不占池、试算、加入申请。 */
  summary?: string;
  reason: string | null;
  importId: number | null;
  importRow: string | null;
  /** 带来的：这条写入记下的影响；导入的在批次上（7.22 节）。 */
  effect: AuditEffect | null;
}

export interface AuditBatch {
  kind: 'import';
  importId: number;
  at: string;
  by: string;
  byName: string;
  fileName: string;
  reason: string;
  /** `imports.first_seq` 为空：没有改动也记下这一批。 */
  noChange: boolean;
  effect: AuditEffect | null;
}

export interface AuditOptions {
  /** 不到 3 级的传 false：请假说明、请假写入的原因一律写“不在”（2.5、5.29 节）。 */
  leaveNotes?: boolean;
}

type Collection = 'items' | 'people' | 'pools' | 'leaves' | 'parallel' | 'trainParams';
const refType: Record<Collection, string> = { items: 'item', people: 'person', pools: 'pool', leaves: 'leave', parallel: 'parallel', trainParams: 'train' };

const labels: Record<string, string> = {
  name: '名称', empNo: '工号', pool: '所属组', group: '所属组', joinDate: '进组日', leaveDate: '离组日', roles: '角色',
  poolId: '所属组', pct: '每天投入', category: '类别', side: '适用封版', leader: '组长', source: '管理方式', tiers: '人数', pending: '负责组待定',
  person: '人员', from: '开始', to: '结束', note: '说明', type: '类别', personId: '人员', personDays: '工作量',
  releaseDate: '发布日', crowdDays: '众测天数', fullTestDays: '全量测试天数', cloudAheadDays: '云侧封版提前天数',
  fullTestPersonDays: '全量测试工作量', devFixPersonDays: '问题修复工作量', depart: '是否发车', fullTestShares: '各测试组的全量测试分配',
  devFixShares: '各开发组的问题修复分配', proposer: '提出人', proposedOn: '提出日', urgency: '紧急程度', expectedRelease: '期望上线日期',
  urgencyReason: '紧急理由', cloud: '涉及云侧', dependency: '外部依赖', dependencyReady: '依赖就绪日', devPeople: '开发人数',
  devDaysEach: '每人开发天数', earliestStart: '最早开始日期', devNames: '开发人员', testPeople: '测试人数', testDaysEach: '每人测试天数',
  testNames: '测试人员', remainingAsOf: '剩余天数更新日期', status: '状态', queueOrder: '优先顺序', startDate: '开始日期',
  committedTrain: '计划班次', plannedTestStart: '计划测试开始日', preconditions: '前提条件', cloudDoneDate: '云侧完成日',
  acceptance: '验收', boardedTrain: '上车班次', decision: '排期结论', withTrain: '随火车发布', totalPersonDays: '总工作量',
  closed: '关闭跟踪', cancelledOn: '取消日期', phase: '阶段', people: '人数', named: '人员', owner: '负责人',
  confirmed: '已分配', predecessors: '前序任务', follows: '跟随任务', supportFor: '配合的任务', span: '配合天数', manualStart: '开始日期',
  planned: '计划日期', forced: '超出上限仍安排', forceReason: '超出原因', forcedBy: '操作人', actualStart: '实际开始日', finished: '已完成',
  actualFinish: '实际完成日', actualPersonDays: '实际工作量', reportNo: '报告编号', remaining: '剩余天数',
};
const days = new Set(['crowdDays', 'fullTestDays', 'cloudAheadDays', 'remaining', 'devDaysEach', 'testDaysEach']);
const personDays = new Set(['personDays', 'actualPersonDays', 'totalPersonDays', 'fullTestPersonDays', 'devFixPersonDays']);
const peopleCount = new Set(['people', 'devPeople', 'testPeople']);
const personRefs = new Set(['owner', 'leader', 'personId', 'forcedBy']);
/** 只是算出来的、或内部用的，不列。 */
const hidden = new Set(['id', 'itemId', 'train', 'todayPhase', 'todayPhaseDate', 'assignmentSeq', 'trialStart']);
const groupNames = { plan: '发布计划', test: '全量测试和修复安排' } as const;

export type OldType = '需求' | '任务' | '班次' | '人员和组' | '权限和加入';
type Deed = (row: Pick<AuditRow, 'changes' | 'created' | 'summary'>, payload: Entry['payload'], again: boolean) => string;
/** 设置、调整了哪几项；多了只写前三项 */
const edited: Deed = ({ changes }) => {
  const fields = [...new Set(changes.map(({ label }) => label))], more = fields.length > 3 ? `等 ${fields.length} 项` : '';
  return `${changes.some(({ before }) => before != null) ? '调整' : '设置'}${fields.slice(0, 3).join('、')}${more}` || '保存，内容未变';
};
const added = (what: string): Deed => (row, ...rest) => row.created ? what : edited(row, ...rest);
/** 1.x 的每种操作归哪一类、做了什么，用 2.0.0 的说法 */
export const deeds: Record<Exclude<EntryKind, 'act' | 'base'>, [OldType, string | Deed]> = {
  'item.create': ['需求', '提需求'],
  'item.update': ['需求', edited],
  'item.status': ['需求', '调整状态'],
  'item.accept': ['需求', '确认排期'],
  'item.recommit': ['需求', (_, { withTrain }) => Array.isArray(withTrain) && withTrain[1] === false ? '改为不随火车发布' : '调整计划班次'],
  'item.reject': ['需求', '退回补充'],
  'item.resubmit': ['需求', '重新提交'],
  'item.track': ['需求', '改为只跟踪'],
  'item.close': ['需求', '关闭跟踪'],
  'item.cancel': ['需求', '取消需求'],
  'queue.reorder': ['需求', '调整优先顺序'],
  'trial.save': ['需求', '保存试算结果'],
  'entry.revoke': ['需求', '撤销试算结果'],
  'acceptance.pass': ['需求', '登记验收通过'],
  'train.boarding': ['需求', (_, { train, boardedTrain }) => `${boardedTrain ? '确认上车' : '登记未上车'} ${train}`],
  'remaining.update': ['任务', '更新剩余工作量'],
  'assign.save': ['任务', ({ changes }) => changes.every(({ before }) => before == null) ? '分工' : '调整任务安排'],
  'assign.force': ['任务', '人力超出上限，仍确认分配'],
  'assign.start': ['任务', '开始任务'],
  'assign.finish': ['任务', '完成任务'],
  'assign.remaining': ['任务', '更新剩余工作量'],
  'assign.actual': ['任务', '填写实际工作量'],
  correction: ['任务', ({ changes }) => `更正${[...new Set(changes.map(({ label }) => label.replace(/^.*：/, '')))].join('、') || '记录'}`],
  'train.param': ['班次', edited],
  'train.confirm': ['班次', (_, { group }) => `确认${groupNames[group as keyof typeof groupNames] ?? '年度计划'}`],
  'report.fill': ['班次', (_, { releasedOn }, again) => releasedOn && !again ? '确认发布' : '补填发布结果'],
  'person.upsert': ['人员和组', added('添加人员')],
  'pool.upsert': ['人员和组', added('新建组')],
  'leave.upsert': ['人员和组', ({ created }) => created ? '登记请假' : '调整请假'],
  'leave.delete': ['人员和组', '撤销请假'],
  'parallel.upsert': ['人员和组', ({ created }) => created ? '添加需求外工作' : '调整需求外工作'],
  'parallel.delete': ['人员和组', '删除需求外工作'],
  'buffer.use': ['人员和组', '动用预留人力'],
  'rolelevel.set': ['权限和加入', '调整角色等级'],
  'join.request': ['权限和加入', ({ summary }) => summary?.split('：')[0] ?? '申请加入'],
  'join.approve': ['权限和加入', '批准申请'],
  'join.reject': ['权限和加入', '驳回申请'],
  'join.withdraw': ['权限和加入', '撤回申请'],
  'intake.keep': ['权限和加入', '不分组'],
};

const scaledFields = (field: string) => personDays.has(field);

export function dayText(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month} 月 ${day} 日`;
}

function clock(at: string): string {
  return at.slice(11, 16);
}

function unitOf(field: string): string | undefined {
  if (days.has(field)) return '天';
  if (personDays.has(field)) return '人天';
  if (peopleCount.has(field)) return '人';
  if (field === 'pct') return '%';
  return undefined;
}

class Namer {
  private state: Snapshot;
  private scale: number;
  constructor(state: Snapshot, scale: number) {
    this.state = state;
    this.scale = scale;
  }
  person(id: string): string {
    return this.state.people.get(id)?.value.name ?? id.replace(/^姓名:/, '');
  }
  personCapacity(id: string, pool: string, date: string): number | undefined {
    const person = this.state.people.get(id)?.value;
    return person ? person.poolId === pool ? memberCap(person, date, [...this.state.leaves.values()].map(({ value }) => value)) : 0 : undefined;
  }
  pool(id: string): string {
    return this.state.pools.get(id)?.value.name ?? id;
  }
  item(id: string): string {
    return this.state.items.get(id)?.value.name ?? id;
  }
  external(field: string, value: unknown): unknown {
    return scaledFields(field) && typeof value === 'number' ? value / this.scale : value;
  }
  /** 一个值写成给人看的样子，单位照写。 */
  show(field: string, value: unknown): string {
    if (value == null || value === '') return '空';
    if (typeof value === 'boolean') return value ? '是' : '否';
    if (typeof value === 'number') {
      const number = this.external(field, value) as number;
      if (field === 'queueOrder') return `第 ${number}`;
      const unit = unitOf(field);
      return unit === '%' ? `${number}%` : unit ? `${number} ${unit}` : String(number);
    }
    if (typeof value === 'string') {
      // 所在池（pool）原是类别；存了池编号的也写池名，不露编号（P2 对照）
      if (field === 'poolId' || field === 'pool' && this.state.pools.has(value)) return this.pool(value);
      if (personRefs.has(field)) return this.person(value);
      if (['status', 'decision', 'source', 'side'].includes(field)) return shown(value);
      return /^\d{4}-\d{2}-\d{2}$/.test(value) ? dayText(value) : value;
    }
    if (Array.isArray(value)) {
      if (field === 'tiers') return value.map((tier) => `${tier.people} 人 × ${tier.pct}%`).join('、') || '空';
      return value.map((one) => typeof one === 'string' && (field === 'named' || one.startsWith('姓名:')) ? this.person(one) : this.show('', one)).join('、') || '空';
    }
    if (field === 'planned' || field === 'acceptance') {
      const range = value as { from?: string; to?: string; date?: string };
      return range.date ? dayText(range.date) : `${dayText(range.from!)}～${dayText(range.to!)}`;
    }
    if (field.endsWith('Shares')) {
      return Object.entries(value).map(([pool, share]) => `${this.pool(pool)} ${share}`).join('、') || '空';
    }
    return JSON.stringify(value);
  }
}

/** “3 → 2”；全角括号后面不空格：“没指定（按默认 3 天）→ 4 天”（5.29 节）。 */
function arrow(before: string, after: string): string {
  return `${before}${before.endsWith('）') ? '' : ' '}→ ${after}`;
}

function different(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
}

function itemOf(assignmentId: string): string {
  return assignmentId.slice(0, assignmentId.lastIndexOf('-'));
}

/** 这条写入改的是哪些对象。 */
function objects(entry: Entry): [Collection, string][] {
  const { type, id } = entry.target;
  if (entry.kind === 'trial.save' || entry.kind === 'entry.revoke' || entry.kind === 'train.confirm' || entry.kind === 'intake.keep'
    || entry.kind === 'report.fill' || entry.kind.startsWith('join.')) return [];
  const list: [Collection, string][] = [];
  if (type === 'item') list.push(['items', id]);
  if (type === 'assignment') list.push(['items', itemOf(id)]);
  if (type === 'queue' && Array.isArray(entry.payload.ids)) list.push(...entry.payload.ids.map((one): [Collection, string] => ['items', String(one)]));
  if (type === 'person') list.push(['people', id]);
  if (type === 'pool') list.push(['pools', id]);
  if (type === 'leave') list.push(['leaves', id]);
  if (type === 'parallel') list.push(['parallel', id]);
  if (type === 'train') list.push(['trainParams', id]);
  // 让路一次写两条需求（插队那条的接纳带 insertItemId）
  if (entry.kind === 'item.accept' && typeof entry.payload.insertItemId === 'string') list.push(['items', entry.payload.insertItemId]);
  return list;
}

type Values = Record<string, unknown> | undefined;

function fieldChanges(namer: Namer, collection: Collection, before: Values, after: Values, entry: Entry, maskNote: boolean): AuditChange[] {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    // 写了哪个组的，第一版留下的类别（pool）不再列一遍
    .filter((key) => !hidden.has(key) && key !== 'assignments' && !(key === 'pool' && (after ?? before)?.poolId) && different(before?.[key], after?.[key]));
  const defaults = collection === 'trainParams' ? entry.payload.defaults as Record<string, { value: unknown; from: string } | null> | undefined : undefined;
  return keys.map((field) => {
    const mask = (value: unknown) => maskNote && field === 'note' && value != null ? '不在' : value;
    const old = mask(before?.[field]);
    const next = mask(after?.[field]);
    const fallback = defaults && Object.hasOwn(defaults, field) ? defaults[field] : undefined;
    const show = (value: unknown) => {
      if (value != null) return namer.show(field, value);
      if (collection !== 'trainParams') return '空';
      return fallback ? `未设置（默认 ${namer.show(field, fallback.value)}）` : '未设置';
    };
    const label = labels[field] ?? field;
    // 日历的格子新建也写“没指定 → 9 人天”（7.22 节）
    const said: [string, string] | null = collection === 'trainParams' || before && after ? [show(old), show(next)] : null;
    const text = `${label}：${said ? arrow(...said) : show(before ? old : next)}`;
    return {
      field, label, before: namer.external(field, old) ?? null, after: namer.external(field, next) ?? null,
      ...(unitOf(field) ? { unit: unitOf(field) } : {}),
      ...(fallback === undefined ? {} : { default: fallback && { ...fallback, value: namer.external(field, fallback.value) } }),
      text, ...(said ? { said } : {}),
    };
  });
}

function assignmentChanges(namer: Namer, itemId: string, before: Assignment[] = [], after: Assignment[] = []): AuditChange[] {
  const ids = [...new Set([...before.map(({ id }) => id), ...after.map(({ id }) => id)])];
  return ids.flatMap((id) => {
    const old = before.find((row) => row.id === id);
    const next = after.find((row) => row.id === id);
    const row = (next ?? old)!;
    // 不重字（W-75）：池名就是阶段名的写一次（“测试”）；池名已经带括号的（“开发（待确认）”）不再套一层括号
    const pool = row.poolId ? namer.pool(row.poolId) : '负责组待定';
    const head = pool === row.phase || pool.startsWith(`${row.phase}（`) ? pool : pool.includes('（') ? `${row.phase} · ${pool}` : `${row.phase}（${pool}）`;
    if (!old || !next) {
      const what = [row.people && `${row.people} 人`, `${row.pct}%`, row.personDays != null && namer.show('personDays', row.personDays),
        !row.confirmed && '待分配'].filter(Boolean).join(' · ');
      return [{ field: 'assignment', label: head, before: old ? id : null, after: next ? id : null, item: itemId, assignment: id,
        text: `${head}：${next ? `新增 ${what}` : '删除'}` }];
    }
    return fieldChanges(namer, 'items', old as unknown as Values, next as unknown as Values, {} as Entry, false)
      .map((change) => ({ ...change, label: `${head}：${change.label}`, item: itemId, assignment: id, text: `${head}：${change.text}` }));
  });
}

function summarizeEffect(effect: Record<string, unknown> | null | undefined, namer: Namer): AuditEffect | null {
  if (!effect) return null;
  const items = ((effect.itemTrains ?? []) as { item: string; from: string | null; to: string | null }[])
    .map(({ item, from, to }) => ({ id: item, name: namer.item(item), from: from ?? null, to: to ?? null }));
  const delays = ((effect.newDelays ?? effect.newRisks ?? []) as string[]).map((id) => ({ id, name: namer.item(id) }));
  const rawOverloads = (effect.newOverloads ?? []) as Record<string, unknown>[];
  const overloads = rawOverloads.map((row) => ({
    name: String(row.person ? row.personName ?? namer.person(String(row.person)) : row.poolName ?? namer.pool(String(row.pool ?? ''))),
    date: String(row.date ?? row.from ?? ''), shortage: Number(row.shortage ?? 0),
    items: [...new Set(((row.assignments ?? []) as string[]).map(itemOf).concat(((row.sources ?? []) as { sourceId?: string }[])
      .flatMap(({ sourceId }) => sourceId ? [sourceId] : [])))],
  }));
  // 各班的还剩（第二版按类别 se、dev、test；第一版的影响没有这几项，不列）：只改了日历、没挪需求的写入，带来的就是这一项
  type Pair = [number | null, number | null];
  const trains = ((effect.trains ?? []) as Record<string, unknown>[]).flatMap((row) => (['SE', '开发', '测试'] as const).flatMap((category) => {
    const value = row[{ SE: 'se', 开发: 'dev', 测试: 'test' }[category]] as { remaining?: Pair; people?: Pair } | undefined;
    const remaining = value?.remaining;
    const people = value?.people ?? [null, null];
    if (!remaining || remaining[0] == null || remaining[1] == null) return [];
    return remaining[0] !== remaining[1] || people[0] !== people[1]
      ? [{ train: String(row.train), category, remaining: [remaining[0], remaining[1]] as [number, number], people }] : [];
  }));
  // 班次的日子怎么变（write.ts 落库时记的 trainDates）：“27.04 封版 4 月 9 日 → 4 月 8 日，云侧封版 4 月 2 日 → 4 月 1 日”（5.29 节，原型 v11-changes.html）
  const dateNames: Record<string, string> = { seal: '封版', cloudSeal: '云侧封版', crowd: '众测', release: '发布日' };
  const byTrain = new Map<string, string[]>();
  for (const row of (effect.trainDates ?? []) as { train: string; field: string; from: unknown; to: unknown }[]) {
    const show = (value: unknown) => typeof value === 'string' ? dayText(value) : '没有';
    byTrain.set(row.train, [...byTrain.get(row.train) ?? [], row.field === 'depart' ? row.to ? '恢复发车' : '停发'
      : `${dateNames[row.field] ?? row.field} ${show(row.from)} → ${show(row.to)}`]);
  }
  const dateLines = [...byTrain].map(([train, parts]) => `${train} ${parts.join('，')}`);
  // 人力按池写每天至少还剩几人（W-31，同预览和回执）；日子变了的那几条，带来的写日子就够了（原型），不再列还剩
  const pools = dateLines.length ? [] : poolLeftLines(((effect.trains ?? []) as { train: string; pools?: { pool: string; name?: string; people: [number | null, number | null] }[] }[])
    .map((row) => ({ train: String(row.train), pools: (row.pools ?? []).map((pool) => ({ ...pool, name: pool.name ?? namer.pool(pool.pool) })) })));
  if (!items.length && !delays.length && !overloads.length && !pools.length && !dateLines.length) return null;
  const lines = overloadSpans(overloads.flatMap<Parameters<typeof overloadSpans>[0][number]>(({ name, date, shortage }, index) => {
    if (!date) return [];
    const source = rawOverloads[index];
    if (!source.person) return [{ pool: name, poolName: name, date, shortage }];
    const cap = namer.personCapacity(String(source.person), String(source.pool), date);
    return [{ person: String(source.person), personName: name, date, shortage, occupied: cap == null ? undefined : cap + shortage * 100 }];
  }));
  const parts = [
    ...dateLines.slice(0, 2), ...(dateLines.length > 2 ? [`另有 ${dateLines.length - 2} 班的日子变了`] : []),
    ...items.map(({ name, from, to }) => `${name} 预计 ${from ?? '未定'} → ${to ?? '未定'}`),
    ...delays.map(({ name }) => spaced(name, '预计赶不上')),
    ...lines.slice(0, 3), ...(lines.length > 3 ? [`另有 ${lines.length - 3} 处超出`] : []),
    ...pools.slice(0, 2), ...(pools.length > 2 ? [`另有 ${pools.length - 2} 班可安排的人手变了`] : []),
  ];
  return { items, delays, overloads, trains, text: parts.join('；') };
}

function targetName(entry: Entry, state: Snapshot, namer: Namer, bySeq: Map<number, Entry>): string {
  const { type, id } = entry.target;
  if (entry.kind === 'trial.save') return String(entry.payload.name ?? id);
  if (entry.kind === 'entry.revoke') {
    const saved = bySeq.get(Number(entry.payload.seq));
    return String(saved?.payload.name ?? id);
  }
  if (type === 'item') return namer.item(id);
  if (type === 'assignment') {
    const row = state.items.get(itemOf(id))?.value.assignments?.find((one) => one.id === id);
    return `${namer.item(itemOf(id))}${row ? ` · ${row.phase}` : ''}`;
  }
  if (type === 'person') return namer.person(id);
  if (type === 'pool') return namer.pool(id);
  if (type === 'leave') return String(state.leaves.get(id)?.value.person ?? entry.payload.person ?? id);
  if (type === 'parallel') return String(state.parallel.get(id)?.value.name ?? id);
  if (type === 'calendar-year') return spaced(id, '年度');
  if (type === 'queue') return '需求';
  if (entry.kind === 'buffer.use') return namer.pool(String(entry.payload.poolId ?? entry.payload.pool ?? id));
  if (type === 'join') return state.joins.get(id)?.name ?? id;
  // 对应表只有一张，记录里的 id 是内部的 default（role-levels.ts）
  if (entry.kind === 'rolelevel.set') return '角色等级';
  return id;
}

function personIdByName(state: Snapshot, name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  if (state.people.has(name)) return name;
  return [...state.people.values()].find(({ value }) => value.name === name)?.value.id;
}

/**
 * 每条写入的改前改后（7.22 节）。`imports` 给批次那一行（导入按批归，带来的取 `imports.effect`）。
 * 算出的东西不存库，调用方按数据版本号留在内存里。
 */
export function buildAudit(entries: readonly Entry[], imports: readonly ImportRecord[] = [], options: AuditOptions = {}): { rows: AuditRow[]; batches: AuditBatch[] } {
  const maskNote = options.leaveNotes === false;
  const bySeq = new Map(entries.map((entry) => [entry.seq, entry]));
  const rows: AuditRow[] = [];
  const final = replay(entries, (entry, state, run) => {
    const touched = objects(entry);
    const read = () => touched.map(([collection, id]) => state[collection].get(id)?.value as Values);
    const before = read();
    const levelsBefore = state.roleLevels;
    const released = entry.kind === 'report.fill' && !!state.reports.get(entry.target.id)?.payload.releasedOn;
    // 删除以后 state 里没有了，对象的名称在删以前取
    const nameBefore = targetName(entry, state, new Namer(state, state.pooled ? 100 : 1), bySeq);
    run();
    const after = read();
    const namer = new Namer(state, state.pooled ? 100 : 1);
    const changes: AuditChange[] = [];
    const refs = new Set([`${entry.target.type}:${entry.target.id}`]);
    touched.forEach(([collection, id], index) => {
      const old = before[index];
      const next = after[index];
      refs.add(`${refType[collection]}:${id}`);
      const masked = maskNote && collection === 'leaves';
      let list = fieldChanges(namer, collection, old, next, entry, masked);
      if (collection === 'items') {
        list = [...list, ...assignmentChanges(namer, id, old?.assignments as Assignment[] | undefined, next?.assignments as Assignment[] | undefined)];
        // 排队一次改几条需求：前面写需求名
        if (touched.length > 1) list = list.map((change) => change.assignment ? change : { ...change, label: `${namer.item(id)}：${change.label}`, text: `${namer.item(id)}：${change.text}` });
        list = list.map((change) => ({ ...change, item: id }));
        for (const change of list) if (change.assignment) refs.add(`assignment:${change.assignment}`);
      }
      if (collection === 'leaves') {
        const person = personIdByName(state, (next ?? old)?.person);
        if (person) refs.add(`person:${person}`);
      }
      if (collection === 'parallel' && typeof (next ?? old)?.personId === 'string') refs.add(`person:${(next ?? old)!.personId}`);
      if (collection === 'people') for (const pool of [old?.poolId, next?.poolId]) if (typeof pool === 'string') refs.add(`pool:${pool}`);
      changes.push(...list);
    });
    if (entry.kind === 'rolelevel.set') {
      for (const role of Object.keys(state.roleLevels) as (keyof typeof levelsBefore)[]) {
        if (levelsBefore[role] !== state.roleLevels[role]) changes.push({ field: role, label: `${role}的等级`, before: levelsBefore[role], after: state.roleLevels[role],
          text: `${role}的等级：${levelsBefore[role]} 级 → ${state.roleLevels[role]} 级`, said: [`${levelsBefore[role]} 级`, `${state.roleLevels[role]} 级`] });
      }
    }
    const [type, deed] = deeds[entry.kind as keyof typeof deeds];
    const row: AuditRow = {
      seq: entry.seq, type, title: '', at: entry.at, by: entry.by, byName: entry.byName, level: entry.level ?? null, client: entry.client, kind: entry.kind,
      target: { type: entry.target.type, id: entry.target.id, name: targetName(entry, state, namer, bySeq) }, refs: [],
      // 请假写入的原因也会写私事，和说明一起遮（5.29 节）
      changes, reason: entry.reason == null ? null : maskNote && entry.target.type === 'leave' ? '不在' : entry.reason, importId: entry.importId, importRow: entry.importRow ?? null,
      effect: entry.importId === null ? summarizeEffect(entry.effect, namer) : null,
    };
    if (touched.length === 1 && !before[0] && after[0]) row.created = true;
    if (touched.length === 1 && before[0] && !after[0]) {
      row.deleted = true;
      row.target.name = nameBefore;
    }
    const summary = describe(entry, state, namer, bySeq, row, maskNote);
    if (summary) row.summary = summary;
    row.title = `${row.target.name}：${typeof deed === 'string' ? deed : deed(row, entry.payload, released)}`;
    if (entry.kind === 'train.confirm') for (const train of Object.keys((entry.payload as unknown as TrainConfirmPayload).values ?? {})) refs.add(`train:${train}`);
    if (entry.kind === 'trial.save') refs.add(`trial:${entry.payload.trialId}`);
    if (entry.kind === 'entry.revoke') refs.add(`trial:${entry.target.id}`);
    row.refs = [...refs];
    rows.push(row);
  });
  const namer = new Namer(final, final.pooled ? 100 : 1);
  const batches = imports.map((batch): AuditBatch => ({
    kind: 'import', importId: batch.id, at: batch.at, by: batch.by, byName: batch.byName, fileName: batch.fileName, reason: batch.reason,
    noChange: batch.firstSeq === null, effect: summarizeEffect(batch.effect, namer),
  }));
  return { rows, batches };
}

function describe(entry: Entry, state: Snapshot, namer: Namer, bySeq: Map<number, Entry>, row: AuditRow, maskNote: boolean): string | undefined {
  const payload = entry.payload;
  const trainOf = (saved: Entry | undefined) => {
    const result = (saved?.payload.result ?? saved?.payload) as { train?: string } | undefined;
    return result?.train ?? '未定';
  };
  switch (entry.kind) {
    case 'trial.save': return `试算结果：预计 ${trainOf(entry)}`;
    case 'entry.revoke': {
      const saved = bySeq.get(Number(payload.seq));
      return saved ? `撤销 ${saved.byName} ${clock(saved.at)} 保存的试算结果（当时预计 ${trainOf(saved)}）` : '撤销试算结果';
    }
    case 'train.confirm': {
      const group = (payload as unknown as TrainConfirmPayload).group;
      const count = Object.keys((payload as unknown as TrainConfirmPayload).values ?? {}).length;
      return `确认 ${spaced(entry.target.id, `年度的${groupNames[group] ?? group}`)}，共 ${count} 个班次`;
    }
    case 'intake.keep': return `不分组：${spaced(namer.person(entry.target.id), '的申请已办理')}`;
    case 'join.request':
    case 'join.approve': {
      const roles = changes(payload).roles;
      const list = Array.isArray(roles) ? roles.join('、') : '';
      return entry.kind === 'join.approve' ? `已批准：${list}` : `申请${state.joins.get(entry.target.id)?.listed ? '角色' : '加入'}：${list}`;
    }
    case 'join.reject': return '驳回';
    case 'join.withdraw': return '撤回';
    case 'train.boarding': return payload.boardedTrain ? undefined
      : spaced(`未随 ${payload.train}`, `上车，${payload.nextTrain ? `下一候选班次 ${payload.nextTrain}` : '后续班次待定'}`);
    case 'report.fill': {
      const { releasedOn, onTime, fullTestPersonDays: spent, defects } = payload;
      return [typeof releasedOn === 'string' && `实际发布日 ${dayText(releasedOn)}`, typeof onTime === 'boolean' && (onTime ? '按时发布' : '未按时发布'),
        spent != null && `全量测试实际 ${namer.external('fullTestPersonDays', spent)} 人天`, defects != null && `发布后缺陷 ${defects} 条`].filter(Boolean).join('，') || '未填写';
    }
    case 'buffer.use': return `${dayText(String(payload.from))}～${dayText(String(payload.to))}，每天 ${payload.people} 人`;
    case 'leave.delete':
    case 'parallel.delete': {
      const old = row.changes;
      const from = old.find(({ field }) => field === 'from')?.before as string | undefined;
      const to = old.find(({ field }) => field === 'to')?.before as string | undefined;
      const note = old.find(({ field }) => field === 'note')?.before;
      const range = from && to ? from === to ? dayText(from) : `${dayText(from)}～${dayText(to)}` : '';
      return `删除：${range}${note == null ? '' : `；说明：${maskNote ? '不在' : note}`}`;
    }
  }
  return undefined;
}

export type AuditListRow = AuditRow | (AuditBatch & { entries: AuditRow[]; seq: number | null });

/** 新的在上（按 seq 倒序，不按时间：体验实例的钟只固定日子）。导入按批归成一行；没有改动的那批没有 seq：和别的批次比批次号，和单条比时间。 */
export function auditPage(audit: { rows: AuditRow[]; batches: AuditBatch[] }, { limit }: { limit?: number } = {}) {
  type Sortable = { at: string; seq: number | null; importId?: number | null };
  const newest = (a: Sortable, b: Sortable) => a.seq != null && b.seq != null ? b.seq - a.seq
    : a.importId && b.importId && a.importId !== b.importId ? b.importId - a.importId
    : a.at !== b.at ? (a.at < b.at ? 1 : -1) : 0;
  const rows: AuditListRow[] = [...audit.rows.filter(({ importId }) => importId === null), ...audit.batches.map((batch) => {
    const entries = audit.rows.filter(({ importId }) => importId === batch.importId);
    return { ...batch, entries, seq: entries.at(-1)?.seq ?? null };
  })];
  return { rows: rows.sort(newest).slice(0, limit) };
}
