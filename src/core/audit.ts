import { changes, replay, type Snapshot } from '../data/replay.ts';
import type { Entry, ImportRecord, Target, TrainConfirmPayload } from '../data/store.ts';
import type { Assignment, Level } from './model.ts';
import { onDays, overloadSpans, poolLeftLines, shown, spaced } from './wording.ts';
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
}

export interface AuditEffect {
  items: { id: string; name: string; from: string | null; to: string | null }[];
  delays: { id: string; name: string }[];
  overloads: { name: string; date: string; shortage: number; items: string[] }[];
  /** 各班按类别的还剩（人天）、每天至少还剩几人，改前改后（7.8 节）；只列变了的。 */
  trains: { train: string; category: string; remaining: [number, number]; people: [number | null, number | null] }[];
  text: string;
}

export type AuditCategory = 'train' | 'item' | 'person' | 'pool' | 'trial' | 'join' | 'other';

export interface AuditRow {
  seq: number;
  at: string;
  by: string;
  byName: string;
  level: Level | null;
  client: string;
  kind: string;
  target: { type: string; id: string; name: string };
  category: AuditCategory;
  /** 这条写入涉及的对象，`类型:id`；历史页签和 409 按它取。 */
  refs: string[];
  created?: true;
  deleted?: true;
  changes: AuditChange[];
  /** 不按字段写的几种：删除、确认、保持不占池、试算、加入申请。 */
  summary?: string;
  /** train.confirm 记下的每一班：`{ '27.04': '发布日 4 月 21 日；…' }`。 */
  recorded?: Record<string, string>;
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
  /** 只算 seq 大于它的（409 用）；重放照样从头。 */
  fromSeq?: number;
  /** 不到 3 级的传 false：请假说明、请假写入的原因一律写“不在”（2.5、5.29 节）。 */
  leaveNotes?: boolean;
}

type Collection = 'items' | 'people' | 'pools' | 'leaves' | 'parallel' | 'trainParams';
const refType: Record<Collection, string> = { items: 'item', people: 'person', pools: 'pool', leaves: 'leave', parallel: 'parallel', trainParams: 'train' };

const labels: Record<string, string> = {
  name: '名称', empNo: '工号', pool: '所在组', group: '所在组', joinDate: '进组日期', leaveDate: '离组日期', roles: '工具角色',
  poolId: '组', pct: '比例', category: '类别', side: '赶哪个封版', leader: '组长', source: '人手来源', tiers: '人数档', pending: '还没定组',
  person: '人', from: '开始', to: '结束', note: '说明', type: '类型', personId: '人', personDays: '人天',
  releaseDate: '发布日', crowdDays: '众测天数', fullTestDays: '全量测试天数', cloudAheadDays: '云侧提前天数',
  fullTestPersonDays: '全量测试人天', devFixPersonDays: '开发修问题人天', depart: '是否发车', fullTestShares: '各测试组分担的全量测试',
  devFixShares: '开发修问题人天的分摊', proposer: '提出人', proposedOn: '提出日', urgency: '紧急程度', expectedRelease: '期望上线日期',
  urgencyReason: '紧急原因', cloud: '涉及云侧', dependency: '外部依赖', dependencyReady: '依赖就绪日', devPeople: '开发人数',
  devDaysEach: '每人开发天数', earliestStart: '最早可开工', devNames: '开发人员', testPeople: '测试人数', testDaysEach: '每人测试天数',
  testNames: '测试人员', remainingAsOf: '剩余天数更新日期', status: '状态', queueOrder: '排队', startDate: '开工日期',
  committedTrain: '承诺班次', plannedTestStart: '计划测试开始日', preconditions: '前提条件', cloudDoneDate: '云侧完成日',
  acceptance: '验收', boardedTrain: '上车班次', decision: '排期结论', withTrain: '随火车发布', totalPersonDays: '总工作量',
  closed: '关闭跟踪', cancelledOn: '取消日期', phase: '阶段', people: '人数', named: '指定的人', owner: '负责人',
  confirmed: '分配', predecessors: '要先做完的', follows: '跟着', supportFor: '配合', span: '配合多久', manualStart: '指定开始日',
  planned: '计划', forced: '超额安排', forceReason: '超额安排原因', forcedBy: '安排的人', actualStart: '实际开始日', finished: '做完',
  actualFinish: '实际完成日', actualPersonDays: '实际人天', reportNo: '报告编号', remaining: '剩余天数',
};
const days = new Set(['crowdDays', 'fullTestDays', 'cloudAheadDays', 'remaining', 'devDaysEach', 'testDaysEach']);
const personDays = new Set(['personDays', 'actualPersonDays', 'totalPersonDays', 'fullTestPersonDays', 'devFixPersonDays']);
const peopleCount = new Set(['people', 'devPeople', 'testPeople']);
const personRefs = new Set(['owner', 'leader', 'personId', 'forcedBy']);
/** 只是算出来的、或内部用的，不列。 */
const hidden = new Set(['id', 'itemId', 'train', 'todayPhase', 'todayPhaseDate', 'assignmentSeq', 'trialStart']);
const groupNames = { plan: '发布计划', test: '测试和修问题的人天' } as const;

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

function categoryOf(entry: Entry): AuditCategory {
  if (entry.kind === 'trial.save' || entry.kind === 'entry.revoke') return 'trial';
  if (entry.kind.startsWith('join.')) return 'join';
  const type = entry.target.type;
  if (type === 'train' || type === 'calendar-year') return 'train';
  if (type === 'item' || type === 'assignment' || type === 'queue') return 'item';
  if (type === 'person' || type === 'leave' || type === 'parallel') return 'person';
  if (type === 'pool') return 'pool';
  return 'other';
}

type Values = Record<string, unknown> | undefined;

function fieldChanges(namer: Namer, collection: Collection, before: Values, after: Values, entry: Entry, maskNote: boolean): AuditChange[] {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    .filter((key) => !hidden.has(key) && key !== 'assignments' && different(before?.[key], after?.[key]));
  const defaults = collection === 'trainParams' ? entry.payload.defaults as Record<string, { value: unknown; from: string } | null> | undefined : undefined;
  return keys.map((field) => {
    const mask = (value: unknown) => maskNote && field === 'note' && value != null ? '不在' : value;
    const old = mask(before?.[field]);
    const next = mask(after?.[field]);
    const fallback = defaults && Object.hasOwn(defaults, field) ? defaults[field] : undefined;
    const show = (value: unknown) => {
      if (value != null) return namer.show(field, value);
      if (collection !== 'trainParams') return '空';
      return fallback ? `没指定（按默认 ${namer.show(field, fallback.value)}）` : '没指定';
    };
    const label = labels[field] ?? field;
    // 日历的格子新建也写“没指定 → 9 人天”（7.22 节）
    const text = collection === 'trainParams' || before && after ? `${label}：${arrow(show(old), show(next))}` : `${label}：${show(before ? old : next)}`;
    return {
      field, label, before: namer.external(field, old) ?? null, after: namer.external(field, next) ?? null,
      ...(unitOf(field) ? { unit: unitOf(field) } : {}),
      ...(fallback === undefined ? {} : { default: fallback && { ...fallback, value: namer.external(field, fallback.value) } }),
      text,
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
    const pool = row.poolId ? namer.pool(row.poolId) : '还没定组';
    const head = pool === row.phase || pool.startsWith(`${row.phase}（`) ? pool : pool.includes('（') ? `${row.phase} · ${pool}` : `${row.phase}（${pool}）`;
    if (!old || !next) {
      const what = [row.people && `${row.people} 人`, `${row.pct}%`, row.personDays != null && namer.show('personDays', row.personDays),
        !row.confirmed && '等分配'].filter(Boolean).join(' · ');
      return [{ field: 'assignment', label: head, before: old ? id : null, after: next ? id : null, item: itemId, assignment: id,
        text: `${head}：${next ? `新加 ${what}` : '删除'}` }];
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

function overloadLines(overloads: AuditEffect['overloads']): string[] {
  return overloadSpans(overloads.filter(({ date }) => date).map(({ name, date, shortage }) => ({ pool: name, poolName: name, date, shortage })));
}


/** 影响里列了哪些需求（需求的“别处的改动”按它找）。 */
export function effectItems(effect: AuditEffect | null): string[] {
  if (!effect) return [];
  return [...new Set([...effect.items.map(({ id }) => id), ...effect.delays.map(({ id }) => id), ...effect.overloads.flatMap(({ items }) => items)])];
}

function confirmValues(payload: TrainConfirmPayload, namer: Namer): Record<string, string> {
  return Object.fromEntries(Object.entries(payload.values ?? {}).map(([train, cells]) => [train,
    Object.entries(cells ?? {}).map(([field, cell]) => `${labels[field] ?? field} ${cell == null || cell.value == null ? '没指定' : namer.show(field, cell.value)}`).join('；')]));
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
  if (type === 'queue') return '排队';
  if (type === 'join') return state.joins.get(id)?.name ?? id;
  // 对应表只有一张，记录里的 id 是内部的 default（role-levels.ts）
  if (entry.kind === 'rolelevel.set') return '角色和等级的对应表';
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
  const fromSeq = options.fromSeq ?? 0;
  const maskNote = options.leaveNotes === false;
  const bySeq = new Map(entries.map((entry) => [entry.seq, entry]));
  const rows: AuditRow[] = [];
  const final = replay(entries, (entry, state, run) => {
    if (entry.seq <= fromSeq) return run();
    const touched = objects(entry);
    const read = () => touched.map(([collection, id]) => state[collection].get(id)?.value as Values);
    const before = read();
    const levelsBefore = state.roleLevels;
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
          text: `${role}的等级：${levelsBefore[role]} 级 → ${state.roleLevels[role]} 级` });
      }
    }
    const row: AuditRow = {
      seq: entry.seq, at: entry.at, by: entry.by, byName: entry.byName, level: entry.level ?? null, client: entry.client, kind: entry.kind,
      target: { type: entry.target.type, id: entry.target.id, name: targetName(entry, state, namer, bySeq) }, category: categoryOf(entry), refs: [],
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
    if (entry.kind === 'train.confirm') {
      const payload = entry.payload as unknown as TrainConfirmPayload;
      row.recorded = confirmValues(payload, namer);
      for (const train of Object.keys(row.recorded)) refs.add(`train:${train}`);
    }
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
    case 'trial.save': return `保存这次结果：预计 ${trainOf(entry)}`;
    case 'entry.revoke': {
      const saved = bySeq.get(Number(payload.seq));
      return saved ? `撤销保存的结果：${saved.byName} ${clock(saved.at)} 保存的那次（当时预计 ${trainOf(saved)}）` : '撤销保存的结果';
    }
    case 'train.confirm': {
      const group = (payload as unknown as TrainConfirmPayload).group;
      const count = Object.keys((payload as unknown as TrainConfirmPayload).values ?? {}).length;
      return `确认 ${spaced(entry.target.id, `年度的${groupNames[group] ?? group}`)}。记下 ${count} 班当时的值`;
    }
    case 'intake.keep': return `不分组：${spaced(namer.person(entry.target.id), '的申请已办理')}`;
    case 'join.request':
    case 'join.approve': {
      const roles = changes(payload).roles;
      const list = Array.isArray(roles) ? roles.join('、') : '';
      return entry.kind === 'join.approve' ? `批了：${list}` : `申请${state.joins.get(entry.target.id)?.listed ? '角色' : '加入'}：${list}`;
    }
    case 'join.reject': return '驳回';
    case 'join.withdraw': return '撤回';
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

export interface AuditQuery {
  /** train、item、person、pool、trial、import、join */
  type?: string;
  /** 人员 id；`系统` 是建库、初始导入、迁移这类。 */
  by?: string;
  from?: string;
  to?: string;
  /** `item:SW-0001`、`train:27.04`、`person:{id}`、`pool:{id}` */
  target?: string;
  cursor?: number;
  limit?: number;
  /** 从 1.0.0 升级来的升级时间（6.12 节）；新库 null。 */
  upgradedAt?: string | null;
}

export type AuditListRow = AuditRow | (AuditBatch & { entries: AuditRow[]; seq: number | null })
  | { kind: 'upgrade'; at: string; text: string };

/** 升级分隔行的原文（5.29 节）。 */
export function upgradeText(at: string): string {
  return `${dayText(at.slice(0, 10))} 升级到 1.1.0。再往前是 1.0.0 的记录：1.0.0 没记下当时日历的默认值，原来没指定的格子下面写“没指定”，不拿今天的默认值去推当时是多少。1.0.0 也没有确认。`;
}

/** 按筛选、对象取一页；新的在上（按 seq 倒序）。导入按批归成一行（看对象的历史时逐条列）。 */
export function auditPage(audit: { rows: AuditRow[]; batches: AuditBatch[] }, query: AuditQuery = {}) {
  const day = (at: string) => at.slice(0, 10);
  const matches = (row: { at: string; by: string }, category: () => boolean) => (!query.type || category())
    && (!query.by || (query.by === '系统' ? row.by.startsWith('系统:') : row.by === query.by))
    && (!query.from || day(row.at) >= query.from) && (!query.to || day(row.at) <= query.to);
  type Sortable = { at: string; seq: number | null; importId?: number | null };
  // 按 seq 倒序，不按时间（5.29 节：体验实例的钟只固定日子，时分取本机时间）；
  // 没有改动的那批没有 seq：和别的批次比批次号，和单条比时间
  const newest = (a: Sortable, b: Sortable) => a.seq != null && b.seq != null ? b.seq - a.seq
    : a.importId && b.importId && a.importId !== b.importId ? b.importId - a.importId
    : a.at !== b.at ? (a.at < b.at ? 1 : -1) : 0;
  let list: AuditListRow[];
  let elsewhere: (AuditRow | AuditBatch)[] | undefined;
  if (query.target) {
    const target = query.target;
    list = audit.rows.filter((row) => row.refs.includes(target) && matches(row, () => row.category === query.type)).sort(newest);
    if (target.startsWith('item:')) {
      const item = target.slice(5);
      const mentions = (effect: AuditEffect | null) => effectItems(effect).includes(item);
      elsewhere = [
        ...audit.rows.filter((row) => !row.refs.includes(target) && mentions(row.effect)),
        ...audit.batches.filter((batch) => mentions(batch.effect)
          && !audit.rows.some((row) => row.importId === batch.importId && row.refs.includes(target))),
      ].sort((a, b) => newest({ ...a, seq: 'seq' in a ? a.seq : null }, { ...b, seq: 'seq' in b ? b.seq : null }));
    }
  } else {
    const loose = audit.rows.filter((row) => row.importId === null && matches(row, () => row.category === query.type));
    const grouped = audit.batches.flatMap((batch) => {
      const entries = audit.rows.filter((row) => row.importId === batch.importId);
      const category = () => query.type === 'import' || entries.some((row) => row.category === query.type);
      return matches(batch, category) ? [{ ...batch, entries, seq: entries.at(-1)?.seq ?? null }] : [];
    });
    list = [...loose.filter(() => query.type !== 'import'), ...grouped].sort(newest);
  }
  const total = list.length;
  const upgraded = query.upgradedAt;
  if (upgraded && (!query.from || day(upgraded) >= query.from) && (!query.to || day(upgraded) <= query.to)) {
    const index = list.findIndex((row) => row.at < upgraded);
    list.splice(index < 0 ? list.length : index, 0, { kind: 'upgrade', at: upgraded, text: upgradeText(upgraded) });
  }
  const offset = query.cursor ?? 0;
  const limit = query.limit ?? 100;
  return {
    total, rows: list.slice(offset, offset + limit), nextCursor: offset + limit < list.length ? offset + limit : null,
    ...(elsewhere ? { elsewhere: elsewhere.map((row) => ({ ...row, for: `给${effectFor(row.effect!, query.target!.slice(5), itemName(audit.rows, query.target!.slice(5)))}` })) } : {}),
  };
}

/** 需求名：只在超载里提到这条需求时，带来的里没有名字，取这条需求自己的记录上的名字，不写编号（R-21）。 */
const itemName = (rows: readonly AuditRow[], item: string) => rows.findLast((row) => row.target.type === 'item' && row.target.id === item)?.target.name;

/** “给{需求}带来的：……”只写这条需求的那几项。 */
function effectFor(effect: AuditEffect, item: string, fallback?: string): string {
  const name = [...effect.items, ...effect.delays].find(({ id }) => id === item)?.name ?? fallback ?? item;
  const parts = [
    ...effect.items.filter(({ id }) => id === item).map(({ from, to }) => `预计 ${from ?? '未定'} → ${to ?? '未定'}`),
    ...effect.delays.filter(({ id }) => id === item).map(() => '预计赶不上'),
    ...overloadLines(effect.overloads.filter(({ items }) => items.includes(item))),
  ];
  return spaced(name, `带来的：${parts.join('；')}`);
}

/** 409 的 conflicts（8.2 节，tasks 6.2）：baseVersion 以后改过这些对象的写入，每个变了的字段一条。 */
export interface Conflict { seq: number; at: string; by: string; byName: string; field: string | null; label: string | null; before: unknown; after: unknown; text: string }

export function conflictsSince(entries: readonly Entry[], targets: readonly Target[], baseVersion: number, options: Pick<AuditOptions, 'leaveNotes'> = {}): Conflict[] {
  const { rows } = buildAudit(entries, [], { ...options, fromSeq: baseVersion });
  return rows.flatMap((row): Conflict[] => {
    const hit = targets.filter((target) => row.refs.includes(`${target.type}:${target.id}`));
    if (!hit.length) return [];
    const only = hit.filter(({ type }) => type === 'assignment').map(({ id }) => id);
    const changes = only.length && row.changes.some(({ assignment }) => assignment && only.includes(assignment))
      ? row.changes.filter(({ assignment }) => assignment && only.includes(assignment)) : row.changes;
    const base = { seq: row.seq, at: row.at, by: row.by, byName: row.byName };
    return changes.length ? changes.map((change) => ({ ...base, field: change.field, label: change.label, before: change.before, after: change.after, text: change.text }))
      : [{ ...base, field: null, label: null, before: null, after: null, text: row.summary ?? row.kind }];
  });
}
