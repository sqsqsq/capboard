// 核心 q 的返回 → 组件要的形状。页面写 h(C.Matrix, U.as.matrix(q.matrix({})))，不自己转，也不自己算。
// 不带 JSX、不碰页面，测试直接引它。
import { by, daysBetween, uniq } from '../../plan/base.ts';
import { q } from '../../plan/query.ts';
import { say, sp } from '../../plan/say.ts';
import type { Day, Id } from '../../plan/types.ts';
import type { LoadDay, LoadProps, LoadRow, LoadTask, RoundRow } from './charts.tsx';
import type { Where } from './kit.tsx';
import type { MatrixProps, MxBrief, MxRow, MxTarget } from './matrix.tsx';
import type { DayPoint, LogRow, PersonOption, ShiftOption, ShiftPickProps } from './parts.tsx';
import { store } from './store.ts';
import type { Gap, LineShift, NeedProps, TimelineProps } from './timeline.tsx';

/** 格子里只放前半句，全句在提示里 */
const head = (t?: string | null) => (t || '').split('，')[0];
/** 结论在前，原因放下面一行 */
const tail = (t?: string | null) => (t || '').split('，').slice(1).join('，');

/* ───── 时间轴：q.timeline() ───── */

interface RawGap { from: Day; to: Day; text: string; name?: string; late?: number; kind?: string }
interface RawTake { text: string; tone?: string; note?: string; tip?: string; gaps?: RawGap[] }
interface RawShift {
  id: Id;
  no: string;
  patch?: boolean;
  start: Day;
  seal: Day;
  release: Day;
  releasedOn?: Day | null;
  actual?: { from: Day | null; to: Day | null; n: number } | null;
  testFrom?: Day | null;
  testTo?: Day | null;
  crowdFrom?: Day | null;
  crowdTo?: Day | null;
  fixFrom?: Day | null;
  fixTo?: Day | null;
  line?: string;
  fitTone?: string;
  count: { total: number };
  /** 各组接单接得怎样 */
  take?: RawTake | null;
}
export interface RawTimeline {
  today: Day;
  from: Day;
  to: Day;
  offDays: TimelineProps['holidays'];
  trains: { id: Id; name: string; color: number; cycleText?: string; shifts: RawShift[] }[];
}
/** 晚的那几段：晚几天、是哪件事 */
const gapOf = (g: RawGap): Gap => {
  const [, name, late] = /^(.*?)晚 (\d+) 天$/.exec(g.text) ?? [];
  return { ...g, name: g.name || name || g.text, late: g.late ?? +(late || 0) };
};
/** 有晚的，第二行说是哪件事，几个目标、几条等接单放悬停 */
const takeOf = ({ text, tone, note, tip, gaps: list = [] }: RawTake) => {
  const gaps = list.map(gapOf), top = [...gaps].sort(by('late', true))[0];
  return {
    text, tone, gaps,
    note: top ? sp(top.name + (gaps.length > 1 ? '等' : '')) : note || '',
    tip: [tip, top && note].filter(Boolean).join('\n')
  };
};
const span = (a?: Day | null, b?: Day | null): [Day, Day] | null => (a && b ? [a, b] : null);
const shift = (s: RawShift): LineShift => ({
  id: s.id,
  name: s.no,
  patch: s.patch,
  start: s.start,
  real: s.actual?.from ? { ...s.actual, from: s.actual.from } : null,
  freeze: s.seal,
  release: s.release,
  done: !!s.releasedOn,
  test: span(s.testFrom, s.testTo),
  crowd: span(s.crowdFrom, s.crowdTo),
  fix: span(s.fixFrom, s.fixTo),
  ...(
    s.take && !s.releasedOn
      ? takeOf(s.take)
      : { text: s.line, tone: s.releasedOn ? 'done' : s.fitTone, note: s.count.total && !s.releasedOn ? `共 ${s.count.total} 项` : '' }
  ),
});
const timeline = (d: RawTimeline, { from = d.from, to = d.to }: { from?: Day; to?: Day } = {}): TimelineProps => ({
  today: d.today,
  from, to,
  holidays: d.offDays,
  trains: d.trains.map((t) => ({
    id: t.id,
    name: t.name,
    color: t.color,
    note: head(t.cycleText),
    shifts: t.shifts.filter((s) => s.release >= from && daysBetween(s.start, to) > (s.count.total ? 0 : 10)).map(shift)
  })),
});

/* ───── 交付矩阵：q.matrix() ───── */

interface At { shiftId: Id | null; date: Day; short?: string }
interface RawFit { text?: string; word: string; tone?: string; code?: string }
export interface RawTarget {
  id: Id;
  trainId: Id;
  /** 格子的状态和它的说法 */
  cell: string;
  cellText?: string;
  expect?: At | null;
  first?: At | null;
  plan?: At | null;
  forecast?: At | null;
  actual?: At | null;
  /** 最早能排到哪天 */
  earliest?: At | null;
  fit?: RawFit | null;
  step?: { word: string } | null;
  gap?: { text: string } | null;
  withdrawn?: { reason: string } | null;
  /** 派给了哪几个组 */
  groups?: unknown[];
  groupsText?: string;
  groupsShort?: string;
}
interface RawVerdict { text: string; why?: string; tone?: string }
interface RawContent {
  id: Id;
  name: string;
  expectText?: string;
  cells: Record<Id, RawTarget | null>;
  line: string;
  tone?: string;
  verdict?: RawVerdict | null
}
interface RawRow {
  demandId: Id;
  name: string;
  rrText?: string;
  fit: RawFit;
  allOn?: string;
  verdict?: RawVerdict | null;
  contents: RawContent[]
}
export interface RawMatrix { rows: RawRow[]; trains: { id: Id; name: string; short?: string; color: number; shifts: RawCol[] }[] }
interface RawCol { id: Id; no: string; release: Day; releasedOn?: Day | null }

/** 目标 → 一个格子。为什么写在最右一列，格子里只在悬停时出 */
export const cell = (t: RawTarget): MxTarget & { target: RawTarget } => {
  const on = t.actual || t.plan, step = t.step?.word;
  const x = {
    id: t.id,
    train: t.trainId,
    state: t.cell,
    shift: on?.shiftId ?? null,
    why: t.fit?.text,
    target: t,
    note: step?.replace(/^已完成，(?=合入待确认$)/, ''),
    full: step
  };
  if (t.cell === '已发布') {
    const day: string = say.date(on!.date);
    return { ...x, tone: 'done', note: t.gap ? head(t.gap.text) : day, off: `${day}发布` };
  }
  if (t.cell === '已上车') return { ...x, note: '待发布' };
  if (t.cell === '已撤出') {
    const why = t.withdrawn?.reason;
    return { ...x, tone: 'idle', why, note: head(why), off: head(why) };
  }
  if (/没排期|未排期/.test(t.cell))
    return {
      ...x,
      state: '没排期',
      tone: 'idle',
      note: t.groupsShort || (/没排期|未排期/.test(t.cellText ?? '') ? x.note : t.cellText),
      full: t.groupsText,
      want: t.expect?.shiftId ?? null,
      wantNote: !t.expect ? '' : !t.earliest ? (t.groups?.length ? '待评估' : '暂无法估算') : t.earliest.date > t.expect.date ? '晚于期望' : '可按期'
    };
  const fit = t.fit!;
  if (t.cell === '预计改期') return { ...x, to: t.forecast?.shiftId ?? null, text: fit.word, tone: fit.tone };
  // 上下两行一样时只写一次。格子窄，全句在悬停里和最右一列
  const text = fit.code === '没有 RR' ? '未关联 RR' : fit.word;
  return { ...x, text, note: x.note === text ? '' : x.note, tone: fit.tone };
};
const cellsOf = (c: RawContent) => Object.values(c.cells).filter((t): t is RawTarget => !!t);
const content = (c: RawContent) => ({
  id: c.id,
  name: c.name,
  sub: c.expectText,
  targets: cellsOf(c).map(cell),
  verdict: c.verdict || { text: head(c.line), why: tail(c.line), tone: c.tone }
});
const RANK = ['bad', 'warn', 'idle', 'ok', 'done'];
/** 没展开时一班写一句：最要紧的那一项；一班有几项就写几个 */
const brief = (list: MxTarget[]): MxBrief[] => {
  const groups: Record<string, MxTarget[]> = {};
  for (const x of list) (groups[`${x.train}|${x.shift || ''}|${x.state === '已发布'}`] ??= []).push(x);
  return Object.values(groups).map((l) => {
    const w = [...l].sort(by((x) => RANK.indexOf(x.tone || 'done')))[0];
    return {
      train: w.train,
      shift: w.shift,
      state: w.state,
      n: l.length,
      text: w.text || w.state,
      tone: w.tone,
      note: l.length > 1 ? `${l.length} 个` : w.note
    };
  });
};
const demandRow = (r: RawRow): MxRow => {
  const kids = r.contents.map(content);
  const worst = ['bad', 'warn'].includes(r.fit.tone ?? '') ? r.contents.find((c) => c.tone === r.fit.tone) : undefined;
  const one = kids.length === 1 && kids[0].verdict, why = worst ? worst.line.split('；')[0] : head(r.allOn);
  const row: MxRow = {
    id: r.demandId,
    name: r.name,
    to: ['demand', r.demandId],
    sub: r.rrText,
    verdict: r.verdict || one || { text: r.fit.word, tone: r.fit.tone, why }
  };
  return kids.length > 1
    ? { ...row, children: kids, brief: brief(kids.flatMap((k) => k.targets)) }
    : { ...row, targets: kids[0]?.targets ?? [] };
};
/** 给 demandId 就只画这一条需求，列里带上它发布过的班次；shifts 是每列火车先放最近几班 */
const matrix = (d: RawMatrix, { demandId, shifts = demandId ? 3 : 2 }: { demandId?: Id; shifts?: number } = {}): MatrixProps => {
  const rows = demandId ? d.rows.filter((r) => r.demandId === demandId) : d.rows, contents = rows.flatMap((r) => r.contents);
  const cells = contents.flatMap(cellsOf);
  // 排得更远的、发布过的，有用到才加进来（看全部需求时，发布过的不占列）
  const usedBy = (c: RawTarget) => [
    (demandId || !c.actual) && (c.actual || c.plan)?.shiftId,
    c.cell === '预计改期' && c.forecast?.shiftId,
    demandId && !c.plan && !c.actual && c.expect?.shiftId,
  ];
  const cols = (id: Id, list: RawCol[]): RawCol[] => {
    const used = uniq(cells.filter((c) => c.trainId === id).flatMap(usedBy)).filter((i): i is Id => !!i);
    const far: RawCol[] = used.filter((i) => !list.some((s) => s.id === i)).flatMap((i) => q.shift(i) ?? []),
      near = list.filter((s) => used.includes(s.id));
    const rest = list.filter((s) => !used.includes(s.id)).slice(0, Math.max(0, shifts - far.length - near.length));
    return [...far, ...near, ...rest].sort(by('release'));
  };
  const trains = d.trains.filter((t) => !demandId || cells.some((c) => c.trainId === t.id)).map((t) => ({
    id: t.id,
    name: t.name,
    short: t.short || store.state.trains[t.id]?.short,
    color: t.color,
    shifts: cols(t.id, t.shifts).map((s) => ({ id: s.id, name: s.no, date: s.release, done: !!s.releasedOn }))
  }));
  return demandId ? { trains, rows: contents.map(content) } : { trains, none: '需求', rows: rows.map(demandRow) };
};
/** 一个目标的几个日子 → C.DayLine。同一天的合成一个点；首次计划和现在一样时不写 */
const days = (t: Pick<RawTarget, 'expect' | 'first' | 'plan' | 'forecast' | 'actual' | 'earliest' | 'fit'>): DayPoint[] => {
  const moved = t.first && !(t.plan && t.first.date === t.plan.date && t.first.shiftId === t.plan.shiftId), out: DayPoint[] = [];
  const add = (name: string, v: At | null | undefined | false, tone: string) => {
    if (!v) return;
    const had = out.find((y) => y.date === v.date);
    if (had) {
      had.names.push(name);
      if (tone !== 'old') had.tone = tone;
    } else out.push({ date: v.date, short: v.shiftId ? v.short : '', names: [name], tone });
  };
  add('期望', t.expect, 'old');
  add('首次计划', moved && t.first, 'old');
  add('计划', t.plan, '');
  add(t.actual ? '发布' : '预计', t.actual || t.forecast, t.fit?.tone === 'bad' ? 'bad' : '');
  add('最早可排', !t.plan && t.earliest, '');
  return out.sort(by('date'));
};

/* ───── 负载：q.group()、q.person()、q.teams() ───── */

interface RawItem {
  id: Id;
  name: string;
  kind?: string;
  color: number;
  ratio: number;
  demand?: string;
  shift?: string;
  shiftId?: Id | null;
  /** 接了单还没定人，按预估算的 */
  est?: boolean;
  expected?: boolean;
  shared?: boolean;
}
interface RawBar { date: Day; used: number; cap: number; leave?: unknown; /** 那天没有留下记录 */ none?: boolean; items: RawItem[] }
interface RawLoad {
  id: Id;
  name: string;
  kind?: string;
  roles?: string[];
  text?: string;
  line?: string;
  tone?: string;
  max?: number;
  bars: RawBar[]
}
interface RawTask { id: Id; start?: Day | null; end?: Day | null }
type Work = RawItem & { from: Day; to: Day };
interface LoadOpts<T> { /** 给每一笔右边放按钮 */ action?: (work: Work, task: T | Work) => LoadTask['action']; tasks?: T[] }
/** 一个人按自己的百分比画；一个组按组里人手折成 100% 画 */
const bar = (b: RawBar, whole: boolean): LoadDay => {
  const k = !whole ? 1 : b.cap ? 100 / b.cap : 0;
  return {
    pct: Math.round(b.used * k),
    limit: whole ? 100 : b.cap,
    leave: !!b.leave,
    none: b.none,
    parts: b.items.map((i) => ({ color: i.color, pct: i.ratio * k, name: i.name + (i.shift ? `（${i.shift}）` : ''), est: !!i.est }))
  };
};
/** 负载图里按方向键往一边挪一天：跳过没安排的，没有了就留在原处 */
export const stepDay = (days: readonly LoadDay[], at: number, step: number): number => {
  for (let i = at + step; days[i]; i += step) if (days[i].parts.length || days[i].leave) return i;
  return at;
};
/** 刚到这一行先停在哪天：今天起第一个有安排的；一天都没有就停在今天 */
export const firstDay = (days: readonly LoadDay[], today: number): number => {
  const at = Math.max(0, today), i = stepDay(days, at - 1, 1);
  return i < at ? at : i;
};
const works = <T extends RawTask>(bars: RawBar[], { tasks, action }: LoadOpts<T>): LoadTask[] => {
  const byId = new Map<Id, Work>(), first = new Map<string | undefined, Day>();
  for (const b of bars)
    for (const i of b.items) {
      const had = byId.get(i.id);
      if (had) had.to = b.date;
      else byId.set(i.id, { ...i, from: b.date, to: b.date });
      if (!first.has(i.shift)) first.set(i.shift, b.date);
    }
  // 图里就开始、就做完的照图上的日子：中途换给别人、转给别的组的，这一行只画他自己那段
  const seen = bars.filter((b) => !b.leave), head = seen[0]?.date ?? '', tail = seen.at(-1)?.date ?? '';
  // 同一班次的挨着：按这一班最早出现的那一笔排，不随班次的在最后
  const order = [by<Work>((i) => !i.shift), by<Work>((i) => first.get(i.shift)), by<Work>((i) => i.shift || ''), by<Work>('from')];
  const sorted = [...byId.values()].sort((a, b) => order.reduce((n, f) => n || f(a, b), 0));
  return sorted.map((i) => {
    const t = tasks?.find((x) => x.id === i.id) ?? i;
    const go: Where | null = i.kind === '任务' ? ['task', i.id] : i.shiftId ? ['shift', i.shiftId] : null;
    return {
      id: i.id,
      name: (i.demand && !i.name.startsWith(sp(i.demand)) ? i.demand + ' · ' : '') + i.name,
      ver: i.shift,
      color: i.color,
      pct: i.ratio,
      from: (i.from <= head && 'start' in t && t.start) || i.from,
      to: (i.to >= tail && 'end' in t && t.end) || i.to,
      soft: i.expected,
      shared: i.shared,
      go,
      action: action?.(i, t)
    };
  });
};
/** d 是一个组（画组里每个人）、一个人、或 teams 的返回（一组一行） */
export interface RawLoads<T> { groups?: RawLoad[]; people?: RawLoad[]; tasks?: T[] }
const load = <T extends RawTask>(d: RawLoads<T> | (RawLoad & RawLoads<T>), { action, tasks = d.tasks }: LoadOpts<T> = {}): LoadProps => {
  const whole = !!d.groups, list = d.groups || d.people || ('bars' in d ? [d] : []);
  const row = (x: RawLoad): LoadRow => ({
    id: x.id,
    name: x.name,
    sub: whole ? x.kind : (x.roles ?? []).filter((r) => !x.name.startsWith(r)).join('、'),
    text: x.text || x.line,
    tone: x.tone,
    max: whole ? 100 : x.max,
    days: x.bars.map((b) => bar(b, whole)),
    tasks: works(x.bars, { tasks, action })
  });
  // 图例：这张图里真出现的几列火车
  const seen = new Set(list.flatMap((x) => x.bars.flatMap((y) => y.items.map((i) => i.color))));
  return {
    label: whole ? '负责组' : '人员',
    legend: Object.values(store.state.trains).filter((t) => seen.has(t.color)).map((t) => ({ color: t.color, name: t.name })),
    today: store.today(),
    days: list[0]?.bars.map((x) => x.date) ?? [],
    people: list.map(row)
  };
};

/* ───── 抽屉里的选人、选班次 ───── */

export interface RawCandidate { id: Id; name: string; text?: string; tone?: string; note?: string; off?: string | null; bars: RawBar[] }
interface Adding { taskId?: Id; ratio?: number; from?: Day | null; to?: Day | null }
/** q.candidates() → f('toId', {kind: 'person', people: U.as.people(…)})。ratio、from、to 是这次要加的 */
const people = (list: RawCandidate[], { taskId, ratio = 0, from, to }: Adding = {}): PersonOption[] => list.map((p) => ({
  id: p.id,
  name: p.name,
  text: p.text,
  tone: p.tone,
  off: p.off,
  note: p.note,
  days: p.bars.map((b) => {
    const own = b.items.filter((i) => i.id === taskId).reduce((n, i) => n + i.ratio, 0);
    return { pct: b.used - own, cap: b.cap, leave: !!b.leave, add: (!from || b.date >= from) && (!to || b.date <= to) ? ratio : 0 };
  }),
}));
export type RawChoice = { id: Id; short: string; seal: Day; release: Day; hint?: string; tone?: string };
/** form().opts.shifts（{火车id: [班次]}）→ f('shiftId', {kind: 'shift', groups: U.as.shifts(…)})。note(班次) 可以再给 {off} 或 {text} */
const shifts = <S extends RawChoice>(byTrain: Record<Id, S[]>, note?: (s: S) => Partial<ShiftOption>): ShiftPickProps['groups'] => (Object.entries(
  byTrain
).map(([k, list]) => {
  const t = store.state.trains[k];
  return {
    train: { name: t.name, color: t.color },
    shifts: list.map((s) => ({ id: s.id, name: s.short, freeze: s.seal, release: s.release, text: s.hint, tone: s.tone, ...note?.(s) }))
  };
}));

/* ───── 依赖、关系树、测试轮次、改动记录 ───── */

interface RawDown {
  targetId: Id;
  demand: string;
  shiftId?: Id | null;
  by?: Day | null;
  stateWord: string;
  tone?: string;
  /** 按计划、按进度晚不晚 */
  planBad?: boolean;
  runBad?: boolean;
}
export interface RawNeed {
  id: Id;
  name: string;
  plan?: Day | null;
  forecast?: Day | null;
  downs: RawDown[];
  task: { phase: string; peopleText?: string; group?: string };
}
const need = (s: RawNeed): NeedProps => ({
  up: {
    name: s.name,
    to: ['task', s.id],
    cond: s.task.phase === '测试' ? '测试通过' : s.task.phase + '完成',
    who: [s.task.peopleText, s.task.group].filter(Boolean).join('，')
  },
  plan: s.plan,
  forecast: s.forecast,
  today: store.today(),
  rows: s.downs.map((d) => {
    const k = store.state.shifts[d.shiftId ?? ''],
      late = s.forecast && d.by && s.forecast > d.by ? ` ${daysBetween(d.by, s.forecast)} 天` : '于截止日';
    const row = {
      id: d.targetId,
      name: d.demand,
      to: ['target', d.targetId] as const,
      color: k ? store.state.trains[k.trainId].color : 0,
      shift: k ? say.shift(k.id) : '未排期',
      need: d.by
    };
    if (!d.planBad && !d.runBad) return { ...row, done: d.tone === 'done', plan: d.stateWord };
    return {
      ...row,
      plan: !d.planBad ? '计划可按期就绪' : d.stateWord.startsWith('计划晚') ? d.stateWord : '计划晚于截止日',
      fore: d.runBad ? `按当前进度晚${late}` : '按当前进度可按期就绪'
    };
  }),
});

interface RawDoc { no: string; name: string; versionText?: string; basis?: string; managed?: boolean }
/** 关系树的一行，比 TreeNode 多出原来那几样 */
export type DocNode<T> = Omit<T, 'ars'> & {
  id: Id;
  kind: 'RR' | 'SR' | 'AR';
  ver?: string;
  hit?: string;
  dim?: boolean;
  children?: DocNode<T>[]
};
/** RR 那一行只有单号和名字，下面挂的 SR 该有的都有 */
export type RrNode<T> = Omit<DocNode<RawDoc>, 'children'> & { children?: DocNode<T>[] };
const HIT: Record<string, string> = { 直接命中: 'direct', 补出来的父项: 'parent' };
const doc = <T extends RawDoc>(kind: 'SR' | 'AR', d: T, children?: DocNode<T>[]): DocNode<T> => ({
  ...d,
  id: d.no,
  kind,
  ver: d.versionText,
  hit: HIT[d.basis ?? ''] || d.basis || (kind === 'SR' ? 'other' : undefined),
  dim: !d.managed,
  children
});
const tree = <T extends RawDoc>(t: { rr?: { no: string; name: string } | null; srs: (T & { ars?: T[] })[] }): (DocNode<T>
  | RrNode<T>)[] => {
  const srs = t.srs.map((s) => doc<T>('SR', s, (s.ars ?? []).map((a) => doc<T>('AR', a))));
  return t.rr ? [{ id: t.rr.no, no: t.rr.no, kind: 'RR', name: t.rr.name, children: srs }] : srs;
};
export interface RawRound { id: Id; no: number; result: string; by?: string; on: Day; reason?: string; report?: string | null }
const rounds = (list: RawRound[]): RoundRow[] => list.map((r) => ({
  id: r.id,
  title: `第 ${r.no} 轮`,
  text: r.result,
  who: r.by,
  at: say.date(r.on),
  note: [r.reason, r.report && `报告编号 ${r.report}`].filter(Boolean).join('　')
}));
export interface RawLog { when: string; by: string; text: string; reason?: string; from?: string }
const log = (list: RawLog[]): LogRow[] => list.map((r) => ({
  at: r.when,
  who: r.by,
  text: r.text,
  why: r.reason,
  src: !!r.from?.startsWith('DevOps'),
  way: !r.from || r.from === '看板' ? undefined
    : r.from.startsWith('DevOps') ? '来自 DevOps 刷新'
    : /^\d/.test(r.from) ? `${r.from} 的记录`
    : `来自${r.from}`
}));

export const as = { timeline, matrix, cell, days, load, people, shifts, need, tree, rounds, log };
