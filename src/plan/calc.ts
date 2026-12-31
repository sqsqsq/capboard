// 计算：从 state 推出班次日子、任务日子、每人每天占用、依赖要求、预计班次。纯函数，不改 state。
// calc(state) 按 state 对象缓存；calcFresh(state) 不缓存（写操作改到一半时用）；calcWith(c, 任务) 在 c 上改几条试算。
import * as B from './base.ts';
import { END, groupsFrom, headcountOn, joinsOf, linksIn, loanOn, namedFor, fixed, onJob, plain, relaySeat, sharesOn, unnamedOn, within } from './crew.ts';
import { stateNow } from './ctx.ts';
import { byTrain } from './say.ts';
import { cover } from './share.ts';
import type { Span } from './crew.ts';
import type { Cover, Hand } from './share.ts';
import type { Content, Day, Demand, Id, Leave, NeedCond, Need, Person, Seg, Shift, ShiftRule, State, Target, Task } from './types.ts';

/** 一个目标算在哪一班：发布了、上了车的照事实，没上车的照当前计划，撤出的不算。预计会不会改期另说，见 c.target[id].forecast */
export const dutyShift = (t: Target | undefined): Id | null => (!t ? null : t.released?.shiftId ?? t.board?.shiftId ?? (t.withdrawn ? null : t.plan));

/** 一班的几个日子，都从发布日往回推 */
export interface ShiftDates {
  release: Day;
  seal: Day;
  /** 没有全量测试的是 null */
  testFrom: Day | null;
  testTo: Day | null;
  testDays: number;
  /** 全量测试一共几人天 */
  testPd: number;
  crowd: boolean;
  crowdDays: number;
  fixDays: number;
  crowdFrom: Day | null;
  crowdTo: Day | null;
  fixFrom: Day | null;
  fixTo: Day | null;
  /** 部件默认提前几个工作日就绪 */
  lead: number;
}

/** 一条任务排出来的日子。end 是 null：还说不出哪天好 */
export interface Tail { on: Day; n: number }
export interface TaskDates {
  start: Day | null;
  end: Day | null;
  /** 只是估的：自己或前面还没分配 */
  guess: boolean;
  /** 该做完了还没完 */
  overdue: boolean;
  /** 占哪几天 */
  days: Day[];
  /** 剩余用完的那天，只差 n（1 人天 = 100），不用整天；正好整天的没有这一项 */
  tail?: Tail;
  /** 排到日历最后一天还做不完 */
  tooLong?: boolean;
  /** 按组里答的日子，不是排出来的 */
  said?: boolean;
  /** 答的日子被前面的拖住了 */
  held?: boolean;
  /** 还没估工作量 */
  noPd?: boolean;
  /** 已经开始、现在和以后都没有人做：等待接手 */
  stalled?: boolean;
  /** 等哪条先有日子 */
  waitOn?: Id;
}

/** 一个交付目标预计哪一班，都是班次编号 */
export interface TargetDates {
  forecast: Id | null;
  /** 没排期的：最早能上哪一班 */
  earliest: Id | null;
  /** 有的还没估，先按说得准的看 */
  known: Id | null;
  /** 连估的也算上 */
  guess: Id | null;
  /** 比计划更早的一班也来得及 */
  early: Id | null;
}

/** 某一天占着的一件事。key 同一天只有一条 */
export interface BusyItem {
  key: string;
  kind: '任务' | '全量测试' | '开发修复' | '需求外工作' | '借调';
  taskId?: Id;
  shiftId?: Id;
  otherId?: Id;
  /** 组上的：答应借出、还没点名的。人身上的：分给了按人数管理的组，那边没有姓名，整份算占着 */
  loanId?: Id | null;
  /** 算哪个组的；个人占用上才有 */
  groupId?: Id | null;
  ratio: number;
  /** 预计：前面的还没定 */
  expected: boolean;
  /** 组的占用里，还没点名的那一份 */
  gap?: number;
  /** 预约转来的，到了日子才归这个组 */
  moved?: true;
}

/** 一个人或一个组的一天 */
export interface DayLoad {
  date: Day;
  /** 组：按约定的，扣掉被别处用掉的、加上协商多用的；cap - used 就是还能排的 */
  cap: number;
  /** 组按约定一共有多少 */
  agreed?: number;
  /** cap 里面，别的组答应借来、还没点名的 */
  due?: number;
  used: number;
  over: number;
  /** 请假原因；没请假是空串，看不到原因的写“请假” */
  leave: string;
  items: BusyItem[];
}

/** 连着的、数一样的几天。last 是最后那天 */
export interface Stretch<T = DayLoad> { from: Day; to: Day; last: T; n: number }

/** 这份工作哪天要：一个交付目标一条 */
export interface Want {
  /** 不随火车的没有目标 */
  targetId: Id | null;
  shiftId: Id | null;
  /** 按什么要的：计划的班、产品期望、任务上写的版本、SE 写的日子、不随火车的完成日；空串是都没有 */
  basis: '计划' | '期望' | '版本' | '写的' | '完成日' | '';
  by: Day | null;
  end: Day | null;
  /** null：说不准 */
  ok: boolean | null;
  late: number;
  /** 期望的那天之前没有能上的班了 */
  gone?: boolean;
  /** 哪一步把日子推早了 */
  push?: Id | null;
  /** 后一步还没估，可能还要更早 */
  unsure?: Id | null;
}

export type DepState = '已满足' | '还没说清是哪块' | '对方没安排' | '就绪日期待定' | '这里没排期' | '计划和进度都晚' | '对方计划晚' | '按进度晚' | '对得上';

/** 共用的工作、依赖：下游要的日子、对方计划、对方预计，三个分开比 */
export interface DepLink {
  id: string;
  kind: '依赖' | '共用';
  targetId: Id;
  needId: Id | null;
  taskIds: Id[];
  by: Day | null;
  planEnd: Day | null;
  ready: Day | null;
  done: boolean;
  planBad: boolean;
  runBad: boolean;
  /** 只写了 RR，没说清是哪块 */
  coarse: boolean;
  lateDays: number;
  state: DepState;
}

export interface Progress {
  total: number;
  released: number;
  unplanned: number;
  withdrawn: number;
  full: boolean;
  fullOn: Day | null;
  /** 全部交付预计哪天；有一个说不出就是 null */
  allOn: Day | null;
}

/** 选人时看的四个数，按同一天算 */
export interface Room {
  /** 本人还没安排的 */
  free: number;
  /** 其中在本组约定以内的 */
  own: number;
  /** 几个组已经答应、非他不可的 */
  need: number;
  /** 用了也不挤占别的承诺的 */
  clear: number;
  /** 用了他，哪几个组兑现不全 */
  hit: Id[];
}
/** 几个组争同一批人的几天。lack：每天一共缺多少，只记一次 */
export interface Tight { from: Day; to: Day; n: number; lack: number; groups: Id[] }

/** 怎么占人：几个人、谁、每天多少 */
interface Seat { people: Id[]; count: number; ratio: number; ratios?: Record<Id, number>; groupId: Id | null }
/** 说好了要转走、还没到日子的：从哪天起换成接收组的安排 */
interface Leg { from: Day; seat: Seat }
/** 这个人在这份安排里每天投多少 */
export const rateOf = (a: { ratio: number; ratios?: Record<Id, number> }, id: Id): number => a.ratios?.[id] ?? a.ratio;

/** 这天几个人合起来只要投 n：按各自的比例分，取整后合计还是 n */
export const portion = (l: readonly { id: Id; ratio: number }[], n: number): Map<Id, number> => {
  const all = B.sum(l, x => x.ratio);
  if (n >= all) return new Map(l.map(x => [x.id, x.ratio]));
  const out = l.map(x => ({ id: x.id, n: Math.floor(n * x.ratio / all), rest: n * x.ratio % all }));
  let more = n - B.sum(out, x => x.n);
  for (const x of out.slice().sort((a, b) => b.rest - a.rest)) if (more-- > 0) x.n++;
  return new Map(out.map(x => [x.id, x.n]));
};

/** 一条任务某天由谁做 */
export interface Crew {
  /** 能动手的几个人，各投多少 */
  doing: { id: Id; ratio: number }[];
  /** 请假的：还算他的，当天不推进也不占 */
  away: Id[];
  /** 点过名、当天已经不在职或不在组里的 */
  gone: Id[];
  /** 还差几个人：没点名的，加上走了的 */
  gap: number;
}
/** 剩余的人天分三份：点了名的人做的、原计划窗口里空着的、窗口过了还没人做的。加起来就是剩余 */
export interface Spread { doing: number; gap: number; later: number }

/** 试算时多带的：答了日子还没定人的，先替它留出人手。只在 act-work 的试算里有，不落库 */
export type Trial = Task & { seat?: Seat & { days: Day[]; tail?: Tail } };

export interface Calc {
  s: State;
  cal: B.Cal;
  today: Day;
  shift: Record<Id, ShiftDates>;
  task: Record<Id, TaskDates>;
  target: Record<Id, TargetDates>;
  links: DepLink[];
  /** 往后看到哪天 */
  horizon: Day;

  dates(sh: Shift): ShiftDates;
  lead(shiftId: Id, compId: Id | null | undefined): number;
  /** 这个部件哪天要合入 */
  codeBy(shiftId: Id, compId: Id | null | undefined): Day;
  shiftsOf(trainId: Id): Shift[];
  actual(sh: Shift): Day | null;

  leave(pid: Id, d: Day): Leave | null | undefined;
  cap(pid: Id, d: Day): number;
  /** 这天长期在组里的人；不写日子的是今天 */
  members(gid: Id, d?: Day): Person[];
  /** 今天起能给这个组安排工作的人：在组的、临时支援的，连以后才来的 */
  pool(gid: Id): Person[];
  /** 这个人在这个组的最后一段：长期在组或临时支援，还没过去的 */
  spanOf(pid: Id, gid: Id): Span | null;
  /** 这个人这天分给这个组多少 */
  share(pid: Id, gid: Id, d: Day): number;
  /** 组里这天按约定一共有多少 */
  gcap(gid: Id, d: Day): number;
  pday(pid: Id, d: Day): DayLoad;
  gday(gid: Id, d: Day): DayLoad;
  spans<T extends { date: Day }>(days: readonly T[], same: (a: T, b: T) => boolean): Stretch<T>[];
  overs(who: 'person' | 'group', id: Id): Stretch[];
  /** 别的组答应借来、还没点名的 */
  due(gid: Id, d: Day): number;
  /** 共用人员的几个组，已经答应的能不能一起兑现。skip：先拿掉这几条任务 */
  fit(d: Day, skip?: readonly Id[]): Cover;
  room(pid: Id, gid: Id, d: Day, skip?: readonly Id[]): Room;
  /** 单看哪个组都够、放在一起才不够的：这天缺多少、哪几个组 */
  tightOn(d: Day): { lack: number; groups: Id[] };
  /** 连着几天一样的合成一段，从今天起 */
  tight(): Tight[];

  size(t: Task): number;
  /** 一段投入里这天用了多少（1 人天 = 100）：点了名的照当天在做的几个人，没点名的照人数 */
  segUse(t: Task, g: Seg, d: Day): number;
  /** 这天谁在做、差几个人。不写日子的是今天 */
  crew(t: Task, d?: Day): Crew;
  /** 剩余工作量分成哪几份 */
  spread(t: Task): Spread;
  /** 补齐了人能到哪天；不缺人的是 null */
  fillEnd(t: Task): Day | null;
  /** 已经开始、没有人接着做 */
  stalled(t: Task): boolean;
  want(t: Task): number;
  /** 从 from 起把 units（1 人天 = 100）做完要哪几天。over：排到日历最后一天还没做完 */
  run(t: Task, from: Day, units: number, whole?: boolean): Day[] & { over: boolean; stuck: boolean; tail?: Tail };
  leftNow(t: Task, from?: Day): number;
  /** 组里答的、还没过的就绪日 */
  said(t: Task): Day | null;
  /** 答的日子已经过了，人还没定 */
  stale(t: Task): Day | null;
  /** 现在没人做 */
  loose(t: Task): boolean;
  guessy(t: Task): boolean;
  endOf(t: Task): Day | null;
  /** 一条任务的日子，和 task[id] 一样。试算时只看一两条的用它 */
  when(id: Id): TaskDates | undefined;
  /** 一条任务，和 s.tasks[id] 一样。试算时用它，不必拼出整张任务表 */
  one(id: Id): Task;
  /** 没做完的，照任务表的次序 */
  open(): Task[];
  /**
   * 试算以后只问 ids 这几条排到哪天的，牵涉哪些组。need：会影响到答案的；hit：和原来那份可能不一样的。
   * 别的组不用管，不在 hit 里的照原来那份。估的先后跟着变、说不准的是 null
   */
  reach(ids: readonly Id[]): { need: ReadonlySet<Id | null>; hit: ReadonlySet<Id | null> } | null;
  /** 这条只换人、投入、剩余，它自己排到哪几天：和 calcWith 以后的 when 一样，不用真的试算。前面有只能估的给不出，是 undefined */
  whenIf(t: Trial): TaskDates | undefined;
  /** 这条换成 t 以后，它占的那几天里（今天起）这个人有没有超：和 calcWith 以后再看 pday 一样。这个人还有别的任务跟着变的给不出，是 undefined */
  hotIf(t: Trial, pid: Id): boolean | undefined;
  /** 等哪条先有日子，和 when(id).waitOn 一样，能不估就不估 */
  waitOn(id: Id): Id | undefined;
  canStart(t: Task): Day;

  /** 这个目标的工作，不算配合测试 */
  work(tid: Id): Task[];
  /** 分过工没有。需求至少要有一项不是设计的：只有设计的，还不知道要开发什么，估不出哪一班。专项、临时事务有任务就算 */
  split(tid: Id): boolean;
  depsOf(tid: Id): Need[];
  latest(tid: Id, shiftId: Id, t: Task, seen?: Id[]): Day;
  latestStart(tid: Id, shiftId: Id, t: Task): Day;
  leadFor(tid: Id, shiftId: Id, t: Task, end: Day): number | null;
  wantShift(tid: Id): { shiftId: Id | null; basis: Want['basis']; gone?: boolean };
  needsOf(t: Task): Want[];
  wantBy(t: Task): Day | null;
  needBy(n: Need, tid: Id, shiftId: Id): Day;
  upTasks(n: Need): Task[];
  upTargets(n: Need): Target[];
  /** 登记合入以后又有的返修，没做完和没随合入登记的都算。没登记过合入、已上车的是空 */
  unfixed(t: Target): Task[];
  /** 共用的代码在别的班次退回返修，这个目标还没选带不带修复的那几条返修 */
  toPick(tid: Id): Task[];
  /** 代码连同返修都已登记合入 */
  codeIn(t: Target): boolean;
  /** 还没上车、没撤出的 */
  live(t: Target): boolean;
  okIn(t: Target, shiftId: Id, all?: boolean): boolean;
  linksOfTask(id: Id): DepLink[];
  linksOfTarget(id: Id): DepLink[];
  /** 按编号取一条 */
  link(id: string | null | undefined): DepLink | undefined;
  must(id: Id): Day | null;

  contentsOf(did: Id): Content[];
  targetsOf(cid: Id): Target[];
  demandOf(tid: Id): Demand;
  targetsOfDemand(did: Id): Target[];
  progress(ts: Target[]): Progress;
  demandProgress(did: Id): Progress & { contents: number; contentsFull: number };
}

const cache = new WeakMap<State, Calc>();
/** 平常都用它：s 定下来就不再改，用到才算，算过的留着 */
export const calc = (s: State): Calc => {
  let c = cache.get(s);
  if (!c) {
    cache.set(s, c = build(s, true));
    fixed(s);
  }
  return c;
};
/** 写操作改到一半时用。后面还可能接着改 s，所以当场全算好 */
export const calcFresh = (s: State): Calc => build(s, false);
/**
 * 在 c 上改几条任务、几个交付目标，试算。只重算这几条、它们后面的、占用跟着变的人和组，别的沿用 c 的；结果和整份重算一样。
 * c 的数据不能再改。只问一两条任务的用 when、waitOn，用到 task 会把所有任务都算出来
 */
export const calcWith = (c: Calc, ts: readonly Trial[], gs: readonly Target[] = []): Calc => {
  const up = inner.get(c), root = up && (up.root || up);
  if (
    up && root && !root.loop
    && ts.every(t => sameTies(root.s.tasks[t.id], t))
    && gs.every(g => root.s.targets[g.id]?.contentId === g.contentId)
  )
    return build(root.s, true, { up, root, ts, gs });
  return build({ ...c.s, tasks: { ...c.s.tasks, ...tableOf(ts) }, targets: { ...c.s.targets, ...tableOf(gs) } }, true);
};
/** 换掉其中几条的一张表：读、列、展开都和复制一份再改一样，只是不真的复制。试算一次要用一次，表有上万条 */
const overlay = <T>(base: Record<Id, T>, own: ReadonlyMap<Id, T>): Record<Id, T> => {
  const at = (k: string | symbol): T => own.get(k as Id) ?? base[k as Id];
  return new Proxy<Record<Id, T>>({}, {
    get: (_, k) => at(k),
    has: (_, k) => k in base,
    ownKeys: () => Reflect.ownKeys(base),
    getOwnPropertyDescriptor: (_, k) => (
      Object.hasOwn(base, k) ? { value: at(k), enumerable: true, configurable: true, writable: true } : undefined
    ),
    set: () => false
  });
};
const tableOf = <T extends { id: Id }>(l: Iterable<T>): Record<Id, T> => Object.fromEntries([...l].map(x => [x.id, x]));

const OPEN = (t: Task): boolean => t.state !== '已完成' && t.state !== '已取消';

const DEV: readonly Task['phase'][] = ['开发', '返修'];

export const tooLong = (): string => `超出 ${stateNow().calendar.range.to.slice(0, 4)} 年日历范围，暂无法排期`;

type Get = (t: Task) => TaskDates | null;

/* ---------- 索引：只看谁归谁，不看日子。取出来的次序和从头找一遍的一样 ---------- */
type Who = 'person' | 'group';
type Item = Omit<BusyItem, 'ratio'>;
/** 一个人或一个组哪天占了多少 */
type Book = Map<Day, { used: number; items: BusyItem[] }>;
type Books = Record<Who, Map<Id, Book>>;
const WHO: readonly Who[] = ['person', 'group'];

const once = <T>(f: () => T): (() => T) => {
  let had: { v: T } | null = null;
  return () => (had ||= { v: f() }).v;
};
const sortBy = <T, K, V = T>(l: readonly T[], keys: (x: T) => Iterable<K>, as: (x: T) => V): Map<K, V[]> => {
  const m = new Map<K, V[]>();
  for (const x of l) {
    const ks = keys(x);
    for (const k of Array.isArray(ks) && ks.length < 2 ? ks as K[] : new Set(ks)) {
      const had = m.get(k);
      if (had) had.push(as(x));
      else m.set(k, [as(x)]);
    }
  }
  return m;
};
const self = <T>(x: T): T => x, idOf = (x: { id: Id }): Id => x.id;
const newBooks = (): Books => ({ person: new Map(), group: new Map() });
const put = (m: Book, d: Day, item: BusyItem): void => {
  let x = m.get(d);
  if (!x) m.set(d, x = { used: 0, items: [] });
  const old = x.items.find(i => i.key === item.key);         // 同一人同一任务同一天只记一次
  if (old) {
    if (item.ratio > old.ratio) {
      x.used += item.ratio - old.ratio;
      Object.assign(old, item);
    }
    return;
  }
  x.items.push(item);
  x.used += item.ratio;
};
/** 一条任务可能占着谁：做过的、排给的、试算里先留的、预约转过去的 */
const touch = (t: Trial, who: Who, leg?: Leg): readonly (Id | null)[] => (
  leg ? [...touch(t, who), ...who === 'person' ? leg.seat.people : [leg.seat.groupId]]
    : !t.segs.length && !t.seat ? who === 'person' ? t.people : [t.groupId]
    : who === 'person' ? [...t.segs.flatMap(g => g.people), ...t.people, ...(t.seat ? t.seat.people : [])]
    : [...t.segs.map(g => g.groupId), t.groupId, ...(t.seat ? [t.seat.groupId] : [])]
);

/** 一条任务用到哪几个组的人 */
const teams = (s: State, t: Trial, leg?: Leg): (Id | null)[] => [
  ...new Set([...touch(t, 'group', leg), ...touch(t, 'person', leg).flatMap(i => {
    const p = i && s.people[i];
    return !p ? null : plain(p) ? p.groupId : groupsFrom(p, s.today);
  })])
];

type Index = ReturnType<typeof makeIndex>;
const makeIndex = (s: State) => {
  const tasks: Trial[] = B.list(s.tasks), needs = B.list(s.needs), T = (id: Id): Trial | undefined => s.tasks[id];
  // 拆开过的，算拆出来的几条
  const kids = (id: Id): Id[] => {
    const t = T(id);
    return !t ? [] : t.splitTo ? t.splitTo.flatMap(kids) : [t.id];
  };
  const legs = new Map<Id, Leg>();
  for (const h of B.list(s.hands ?? {}))
    for (const { state, repair, taskId, seat, toId } of h.items) {
      const t = T(taskId);
      if (state !== '待生效' || repair || !h.day || !t || !OPEN(t)) continue;
      if (h.personId) {
        if (t.groupId === h.fromId && t.people.includes(h.personId)) legs.set(taskId, { from: h.day, seat: relaySeat(t, h.personId, toId) });
      } else legs.set(taskId, { from: h.day, seat: { groupId: h.toId, people: seat?.people ?? [], count: seat?.count ?? (Math.max(t.count || 0, t.people.length) || 1), ratio: seat?.ratio ?? t.ratio } });
    }
  const bySr = once(() => sortBy(tasks, t => B.uniq([t.srNo, ...t.arNos.map(no => s.ars[no]?.srNo)]), idOf)), byAr = once(() => sortBy(tasks, t => t.arNos, idOf));
  // 只写到 RR 的说不清是哪几条，看板以外的没有任务
  const upIds = (n: Need): Id[] => (
    n.upKind === 'task' ? kids(n.upId) : (n.upKind === 'sr' ? bySr().get(n.upId) : n.upKind === 'ar' ? byAr().get(n.upId) : null) || []
  );
  const open = once(() => tasks.filter(OPEN)), chains = new Map<Id, readonly Id[]>();
  // 谁的日子跟着它走
  const follow = once(() => {
    const m = sortBy(tasks, t => t.after, idOf);
    for (const n of needs) for (const id of upIds(n)) m.set(id, [...(m.get(id) || []), ...n.blockTaskIds]);
    return m;
  });
  return {
    tasks, needs, upIds, byAr, open, legs,
    at: once(() => new Map(tasks.map((t, i) => [t.id, i]))),
    /** 按需求的次序 */
    ranked: once(() => {
      const rank = new Map(s.order.map((id, i) => [id, i])), n = (t: Task) => rank.get(t.demandId) ?? 999;
      return { n, l: open().slice().sort((a, b) => n(a) - n(b)) };
    }),
    /** 前面有排在它后面的：估它的时候会先去估后面的，次序跟着变 */
    messy: once(() => {
      const at = new Map(open().map(t => t.id).map((id, i) => [id, i]));
      const rank = new Map(s.order.map((id, i) => [id, i])), of = (t: Task) => rank.get(t.demandId) ?? 999;
      const later = (a: Task, b: Task) => (of(a) - of(b) || at.get(a.id)! - at.get(b.id)!) > 0;
      return new Set(open().filter(t => t.after.some(i => at.has(i) && later(s.tasks[i], t))).map(idOf));
    }),
    /** 组和组：前面的在哪个组、后面的在哪个组。一条任务用了几个组的人，这几个组也算连着 */
    chain: once(() => {
      const next = new Map<Id | null, Set<Id | null>>(), prev = new Map<Id | null, Set<Id | null>>();
      const tie = (a: Id | null, b: Id | null): void => {
        B.ensure(next, a, () => new Set()).add(b);
        B.ensure(prev, b, () => new Set()).add(a);
      };
      for (const t of open()) {
        const gs = teams(s, t, legs.get(t.id));
        for (const a of gs) for (const b of gs) if (a !== b) tie(a, b);
        for (const i of t.after) if (s.tasks[i] && OPEN(s.tasks[i])) for (const a of teams(s, s.tasks[i], legs.get(i))) for (const b of gs) tie(a, b);
      }
      return { next, prev };
    }),
    along: once(() => open().filter(t => t.phase === '配合测试').map(idOf)),
    serving: once(() => sortBy(tasks, t => t.serves, idOf)),
    /** 哪几条返修，修的是这个目标用着的代码 */
    fixes: once(() => sortBy(tasks.filter(t => t.phase === '返修'), t => B.pick(s.tasks, t.fixOf)?.serves || [], idOf)),
    person: once(() => sortBy(tasks, t => touch(t, 'person', legs.get(t.id)), idOf)),
    group: once(() => sortBy(tasks, t => touch(t, 'group', legs.get(t.id)), idOf)),
    follow,
    /** 一条动了，后面一串会跟着变的 */
    after: (id: Id): readonly Id[] => B.ensure(chains, id, () => {
      const out = new Set<Id>([id]);
      for (const i of out) for (const n of follow().get(i) || []) if (T(n)) out.add(n);
      out.delete(id);
      return [...out];
    }),
    /** 依赖等着哪几条 */
    feeds: once(() => sortBy(needs, upIds, self)),
    blocks: once(() => sortBy(needs, n => n.blockTaskIds, self)),
    deps: once(() => sortBy(needs, n => n.downTargetIds, self)),
    shifts: once(() => sortBy(B.list(s.shifts), k => [k.trainId], self)),
    /** 每个组有关系的人，过去、以后的都在内 */
    people: once(() => sortBy(B.list(s.people), p => [...joinsOf(p), ...(p.temps || [])].map(j => j.groupId), self)),
    /** 每个组里，时间还分给别处的人：同时在几个组、临时支援、被别的组拉去测试或做需求外工作的。没有这种人的组不用细算 */
    mixed: once(() => {
      const m = new Map<Id, Set<Id>>(), add = (g: Id | null | undefined, p: Id) => { if (g) B.ensure(m, g, () => new Set()).add(p); };
      const out = (g: Id | null, id: Id) => {
        const p = s.people[id];
        if (!p || !g || (plain(p) && p.groupId === g)) return;
        for (const x of [g, ...[...joinsOf(p), ...(p.temps || [])].map(j => j.groupId)]) add(x, id);
      };
      for (const p of B.list(s.people)) if (!plain(p)) for (const j of [...joinsOf(p), ...(p.temps || [])]) add(j.groupId, p.id);
      for (const k of B.list(s.shifts)) for (const f of k.full) for (const p of f.people) out(f.groupId, p.id);
      for (const o of B.list(s.others)) if (o.personId) out(o.groupId, o.personId);
      return m;
    }),
    /** 每条借调点了谁；每个组借出、借入哪几条 */
    loans: once(() => {
      const l = B.list(s.loans).map(loan => ({ loan, named: namedFor(s, loan.id) }));
      return { out: sortBy(l, k => [k.loan.fromId], self), in: sortBy(l, k => [k.loan.groupId], self) };
    }),
    /** 哪几段日子能替哪个组干活 */
    links: new Map<Id, Map<Id, Span[]>>(),
    contents: once(() => sortBy(B.list(s.contents), k => [k.demandId], self)),
    targets: once(() => sortBy(B.list(s.targets), t => [t.contentId], idOf)),
    gcap: new Map<Id, Map<Day, number>>(),
    /** 班次的全量测试、需求外工作占的：第一次算的时候填 */
    extra: null as null | (() => Record<Who, Map<Id, { d: Day; item: BusyItem }[]>>),
  };
};

/** 估一遍的结果。order：估的先后；took：各从组里用掉哪几天多少 */
interface Guessed { dates: Map<Id, TaskDates>; order: readonly Id[]; took: Map<Id, [Day, number][]> }
const sameDates = (a: TaskDates | undefined, b: TaskDates | undefined): boolean => a === b || (
  !!a && !!b
  && a.start === b.start && a.end === b.end
  && a.tail?.on === b.tail?.on && a.tail?.n === b.tail?.n
  && a.tooLong === b.tooLong && a.stalled === b.stalled && a.waitOn === b.waitOn && a.noPd === b.noPd
  && alike(a.days, b.days)
);

/** 一份 Calc 里面留着的，试算时沿用 */
interface Core {
  s: State;
  root: Core | null;
  ix: Index;
  /** 几条任务互相等，算的次序会影响结果；或者本来就是带着试算的位子整份算的。在它上面再试算，也整份重算 */
  loop: boolean;
  /** 改了的任务，和日子可能跟着变的 */
  over: Map<Id, Trial>;
  moved: Set<Id>;
  /** 改了的交付目标：任务的日子、占用都不看它 */
  aims: Map<Id, Target>;
  /** 占用可能跟着变的人和组 */
  stirred: Record<Who, Set<Id | null>>;
  shift: Record<Id, ShiftDates>;
  /** 说得准的日子；估的不留，改一条就可能全变 */
  dates: Map<Id, TaskDates>;
  /** 是不是只能估 */
  hazy: Map<Id, boolean>;
  /** 占用，不含还在估的 */
  books: Books;
  book(who: Who, id: Id): Book;
  place(m: Book, who: Who, id: Id, t: Trial): void;
  near(kind: 'all' | 'held' | 'soft', who: Who, id: Id): readonly Trial[];
  early(): Map<Id, TaskDates>;
  /** 占用，连还在估的一起 */
  load(who: Who, id: Id): Book;
  guesses(): Guessed;
  /** 估过了的，没估过是 null */
  guessed: Guessed | null;
  up: Core | null;
  T(id: Id): Trial | undefined;
  guessy(t: Trial): boolean;
  sure(t: Trial): TaskDates;
  task(): Calc['task'];
  target(): Calc['target'];
}
const inner = new WeakMap<Calc, Core>();
const alike = (a: readonly Id[], b: readonly Id[]): boolean => a === b || (a.length === b.length && a.every((x, i) => x === b[i]));
/** 归属没变，原来的索引还能用 */
const sameTies = (a: Trial | undefined, b: Trial): boolean => !!a
  && a.phase === b.phase && a.demandId === b.demandId && a.srNo === b.srNo && OPEN(a) === OPEN(b) && a.splitTo === b.splitTo
  && alike(a.serves, b.serves) && alike(a.arNos, b.arNos) && b.after.every(i => a.after.includes(i));

/** fixed：s 不会再改，算过的可以留着。from：在哪份上改了哪几条 */
function build(s0: State, fixed: boolean, from?: { up: Core; root: Core; ts: readonly Trial[]; gs: readonly Target[] }): Calc {
  const root = from ? from.root : null, ix = root ? root.ix : makeIndex(s0);
  const over = new Map(from ? from.up.over : []), moved = new Set<Id>(), aims = new Map(from ? from.up.aims : []);
  /** 原来的样子，给外面看的用它 */
  const raw = (id: Id): Trial | undefined => over.get(id) || s0.tasks[id];
  /* 预约转走的，算日子、算占用时：做着的、排了人的，生效日前后各照各组的（seatsOf 起的那几处）；
     还没分人的，没有谁会在生效前去做，整条按接收组从生效日起估，对方先定了人的就按定了人排 */
  const { legs } = ix, seen = new WeakMap<Trial, Trial>();
  const view = (t: Trial): Trial => {
    const leg = legs.size && t.state === '等分配' ? legs.get(t.id) : undefined;
    let v = leg ? seen.get(t) : t;
    if (!v) seen.set(t, v = { ...t, groupId: leg!.seat.groupId, startOn: B.max(t.startOn, leg!.from), ...leg!.seat.people.length && t.pd ? { ...leg!.seat, state: '等开始' as const } : {} });
    return v;
  };
  const T = (id: Id): Trial | undefined => {
    const t = raw(id);
    return t && view(t);
  };
  /** 生效日前后要分开算的 */
  const legOf = (t: Trial): Leg | undefined => (legs.size && t.state !== '等分配' && raw(t.id)?.state !== '等分配' ? legs.get(t.id) : undefined);
  const dates = new Map<Id, TaskDates>(), hazy = new Map<Id, boolean>(), books = newBooks();
  const stirred: Core['stirred'] = { person: new Set(), group: new Set() };
  if (from) {
    const { up, ts } = from, now = ts.map(idOf), fresh = new Set(now);
    for (const t of ts) over.set(t.id, t);
    for (const g of from.gs) aims.set(g.id, g);
    for (const id of now) for (const next of ix.follow().get(id) || []) if (!fresh.has(next)) { fresh.add(next); now.push(next); }
    for (const who of WHO)
      for (const id of now)
        for (const t of [s0.tasks[id], up.over.get(id), over.get(id)]) if (t) for (const i of touch(t, who, legs.get(id))) stirred[who].add(i);
    // 上一步算过、这一步没动到的接着用
    if (up !== root) {
      for (const [id, x] of up.dates) if (!fresh.has(id) && !up.hazy.get(id)) dates.set(id, x);
      for (const [id, x] of up.hazy) if (!fresh.has(id)) hazy.set(id, x);
      for (const who of WHO) for (const [id, x] of up.books[who]) if (!stirred[who].has(id)) books[who].set(id, x);
    }
    for (const id of [...up.moved, ...fresh]) moved.add(id);
    for (const who of WHO) for (const id of up.stirred[who]) stirred[who].add(id);
  }
  const s: State = !from ? s0 : {
    ...s0,
    tasks: over.size ? overlay<Task>(s0.tasks, over) : s0.tasks,
    targets: aims.size ? overlay(s0.targets, aims) : s0.targets
  };
  const cal = B.cal(s.calendar), today = s.today, LAST = s.calendar.range.to;
  const c = { s, cal, today, shift: root ? root.shift : {} } as Calc;   // 别的在下面一个个补齐，返回时是全的
  const lazy = <K extends 'task' | 'target' | 'links'>(k: K, f: () => Calc[K]): void => {
    Object.defineProperty(c, k, { enumerable: true, configurable: true, get: once(f) });
  };
  const core: Core = {
    s: s0, root, ix,
    loop: !root && ix.tasks.some(t => t.seat),
    over, moved, aims, stirred, dates, hazy, books,
    shift: c.shift,
    book: (who, id) => firm(who, id),
    load: (who, id) => all(who, id),
    place: (m, who, id, t) => place(m, who, id, t),
    near: (kind, who, id) => near(kind, who, id),
    T, guessy: t => guessy(t), sure: t => sure(t),
    up: from ? from.up : null,
    guessed: null,
    early: () => early(),
    guesses: () => guesses(),
    task: () => c.task,
    target: () => c.target
  };
  inner.set(c, core);

  /* ---------- 班次的日子：都从发布日往回推，单班可以单独改 ---------- */
  c.dates = sh => {
    const r = s.trains[sh.trainId].rule, v = <K extends keyof ShiftRule>(k: K): ShiftRule[K] => (sh.over as Partial<ShiftRule>)[k] ?? r[k];
    const release = sh.over.release || sh.base,
      crowdDays = v('crowd') ? v('crowdDays') || 0 : 0,
      fixDays = v('fixDays') || 0,
      testDays = v('testDays') || 0;
    const back = crowdDays + fixDays, crowdFrom = back ? cal.add(release, -back) : release;
    const testTo = testDays ? cal.prev(crowdFrom) : null, testFrom = testTo && cal.add(testTo, 1 - testDays);
    const seal = sh.over.seal || cal.prev(testFrom || crowdFrom);
    return {
      release, seal, testFrom, testTo, testDays,
      testPd: v('testPd') || 0,
      crowd: crowdDays > 0,
      crowdDays, fixDays,
      crowdFrom: crowdDays ? crowdFrom : null,
      crowdTo: crowdDays ? cal.add(crowdFrom, crowdDays - 1) : null,
      fixFrom: fixDays ? cal.add(crowdFrom, crowdDays) : null,
      fixTo: fixDays ? cal.prev(release) : null,
      lead: v('lead') || 0
    };
  };
  if (!root) for (const sh of B.list(s.shifts)) c.shift[sh.id] = c.dates(sh);
  // 提前几个工作日就绪：该班部件例外 → 班次例外 → 火车默认
  c.lead = (shiftId, compId) => {
    const m = compId ? s.shifts[shiftId].maps.find(x => x.lead !== null && x.componentId === compId) : null;
    return m?.lead ?? c.shift[shiftId].lead;
  };
  c.codeBy = (shiftId, compId) => cal.add(c.shift[shiftId].seal, -c.lead(shiftId, compId));
  c.shiftsOf = trainId => (ix.shifts().get(trainId) || []).slice().sort(B.by(x => c.shift[x.id].release));
  c.actual = sh => (sh.released ? sh.released.on : null);

  /* ---------- 人：请假、上限、分给哪个组多少 ---------- */
  c.leave = (pid, d) => (s.people[pid] ? s.people[pid].leaves.find(l => l.from <= d && d <= l.to) : null);
  c.cap = (pid, d) => {
    const p = s.people[pid];
    return !onJob(p, d) || !cal.isWork(d) || c.leave(pid, d) ? 0 : p.max;
  };
  const links = (pid: Id, gid: Id): Span[] => B.ensure(B.ensure(ix.links, pid, () => new Map()), gid, () => linksIn(s.people[pid], gid));
  c.members = (gid, d = today) => (ix.people().get(gid) || []).filter(
    p => onJob(p, d) && joinsOf(p).some(j => j.groupId === gid && (!j.from || j.from <= d) && (!j.to || d <= j.to))
  );
  c.spanOf = (pid, gid) => links(pid, gid).findLast(([, to]) => to >= today) ?? null;
  c.pool = gid => (ix.people().get(gid) || []).filter(p => links(p.id, gid).some(([, to]) => to >= today));
  c.share = (pid, gid, d) => {
    const p = s.people[pid], cap = c.cap(pid, d);
    return !cap ? 0 : plain(p) ? p.groupId === gid ? cap : 0 : Math.min(cap, Math.max(0, sharesOn(p, d).get(gid) || 0));
  };
  c.gcap = (gid, d) => {
    const g = s.groups[gid];
    if (!g || !cal.isWork(d)) return 0;
    // 借来的不在手填的总量里，另外加；点没点名都是这么多
    if (g.mode === '人数') return headcountOn(g, d) * 100 + B.sum(ix.loans().in.get(gid) || [], ({ loan }) => (({ count, ratio }) => count * ratio)(loanOn(loan, d)));
    let m = ix.gcap.get(gid);
    if (!m) ix.gcap.set(gid, m = new Map());
    let n = m.get(d);
    if (n === undefined) m.set(d, n = B.sum(ix.people().get(gid) || [], p => c.share(p.id, gid, d)));
    return n;
  };

  c.due = (gid, d) => (d < today || !cal.isWork(d) ? 0 : B.sum(ix.loans().in.get(gid) || [], k => unnamedOn(k.loan, k.named, d)));

  /* ---------- 任务排到每一天 ---------- */
  const size = c.size = t => Math.max(t.count || 0, t.people.length) || 1;
  const want = c.want = t => (t.state === '等分配' && t.suggest ? t.suggest.ratio : t.ratio) || 100;
  /* 一份安排里的每个人哪几段日子能做。点了名的只在在职、和负责组还有关系的日子算；按人数的组、没定组的不看关系。
     old：已经收口的旧段，2.2.0 以前换过组的没留日子，找不到关系的照当时记的算 */
  const ALWAYS: Span[] = [['', END]];
  const seats = (a: Seat, old = false) => {
    const g = a.groupId ? s.groups[a.groupId] : null, byName = !!g && g.mode !== '人数';
    return a.people.map(id => {
      const l = !byName ? ALWAYS : links(id, a.groupId!);
      return { id, ratio: rateOf(a, id), on: old && !l.length ? ALWAYS : l };
    });
  };
  type Seated = ReturnType<typeof seats>;
  /** 点名的几个人这天一共投多少。fixed：日子挪不动的（配合测试跟着测试走），请假那天照占，好看出缺人 */
  const effort = (l: Seated, d: Day, fixed = false): number => {
    let n = 0;
    for (const x of l) if (within(x.on, d) && (fixed || !c.leave(x.id, d))) n += x.ratio;
    return n;
  };
  /** 这天空着几个位子：没点名的，加上走了的。请假的还是他的 */
  const lack = (l: Seated, n: number, d: Day): number => {
    let on = 0;
    for (const x of l) if (within(x.on, d)) on++;
    return Math.max(0, n - on);
  };
  /** 这天做掉多少：点名的在做的，加上空着的位子（blank 是每个空位投多少，不算空位的写 0）。逐日推的都用它，一遍数完 */
  const output = (l: Seated, n: number, d: Day, blank: number): number => {
    let sum = 0, on = 0;
    for (const x of l) if (within(x.on, d)) {
      on++;
      if (!c.leave(x.id, d)) sum += x.ratio;
    }
    return sum + Math.max(0, n - on) * blank;
  };
  /** 已经开工、要点名才能做的：只按在做的人推进 */
  const named = (t: Task): boolean => (t.state === '进行中' && !!t.groupId && s.groups[t.groupId]?.mode !== '人数') || (t.state === '进行中' && t.people.length > 0);
  /** 这一段的这天只差多少就够了；按整天算的没有 */
  const partOf = (g: Seg, d: Day, tail?: Tail): number | undefined => g.part?.[d] ?? (!g.to && tail?.on === d ? tail.n : undefined);
  c.segUse = (t, g, d) => Math.min(g.people.length ? effort(seats(g, !!g.to), d) : g.count * g.ratio, partOf(g, d, when(t.id)?.tail) ?? Infinity);
  /** 生效日起照接收组的安排 */
  const after = (t: Trial, leg: Leg): Trial => ({ ...t, ratios: undefined, ...leg.seat });
  c.crew = (t, d = today) => {
    const leg = legOf(t);
    if (leg && d >= leg.from) t = after(t, leg);
    const l = seats(t), on = l.filter(x => within(x.on, d));
    return {
      doing: on.filter(x => !c.leave(x.id, d)).map(x => ({ id: x.id, ratio: x.ratio })),
      away: on.filter(x => c.leave(x.id, d)).map(x => x.id),
      gone: l.filter(x => !within(x.on, d)).map(x => x.id),
      gap: t.groupId && s.groups[t.groupId]?.mode === '人数' ? 0 : Math.max(0, size(t) - on.length)
    };
  };
  // 从 from 起，把 units（1 人天 = 100）做完要哪几天；全员请假的日子跳过，部分请假的那天少算。
  // 没开工的按定的人数排；开了工的只算点了名、还在的人，都不在了就停下（stuck）。whole：开了工的也按补齐算
  const run = c.run = (t, from, units, whole = false) => {
    const leg = legOf(t);
    if (!leg) return walk(t, from, units, whole);
    // 预约转走的：生效前一天为止照原组的，剩下的由接收组接着做
    const a = walk(t, from, units, whole, B.addDays(leg.from, -1)), b = a.rem > 0 ? walk(after(t, leg), B.max(from, leg.from)!, a.rem, whole) : a;
    return b === a ? a : Object.assign([...a, ...b], { over: b.over, stuck: b.stuck, tail: b.tail });
  };
  const walk = (t: Task, from: Day, units: number, whole: boolean, stop: Day = LAST) => {
    const days: Day[] = [], l = seats(t), n = size(t), fill = whole || !named(t);
    const till = fill ? END : l.reduce((m, x) => x.on.reduce((k, [, to]) => (to > k ? to : k), m), '');
    let d = cal.from(from), rem = Math.round(units), stuck = false, tail: Tail | undefined;
    for (let i = 0; i < 700 && rem > 0 && (d <= stop || stop === LAST); i++, d = cal.next(d)) {
      if (d > till) {
        stuck = true;
        break;
      }
      const use = output(l, n, d, fill ? t.ratio : 0);
      if (rem < use) tail = { on: d, n: rem };
      rem -= use;
      days.push(d);
      if (d >= LAST) break;
    }
    return Object.assign(days, { over: rem > 0, stuck, tail, rem });     // 排到日历最后一天还没做完：不给一个错的日子
  };
  // 从今天算起（含今天）还要几人天：更新以后默认每天照排的在做，没人做的那几天不减
  c.leftNow = (t, from = today) => {
    if (t.state !== '进行中') return t.state === '等修复' || t.retest ? t.left : t.pd; // 复测只要重测的那部分
    const l = seats(t), n = size(t), fill = !named(t);
    let rem = Math.round(t.left * 100);
    for (const d of cal.range(t.leftFrom, B.addDays(from!, -1))) rem -= output(l, n, d, fill ? t.ratio : 0);
    return Math.max(0, rem) / 100;
  };
  const preds = (t: Task) => t.after.map(T).filter((x): x is Trial => !!x && x.state !== '已取消');
  const answer = (t: Task) => (t.state === '等分配' && t.reply && t.reply.how !== '退回' && t.reply.readyOn) || null;
  const said = c.said = t => {
    const on = answer(t);
    return on && on >= today ? on : null;
  };
  c.stale = t => (said(t) ? null : answer(t));                 // 答的日子已经过了，人还没定：不再算数，回到只估
  c.loose = t => t.state === '等分配' && (!t.groupId || (!!t.reply && t.reply.how === '退回'));   // 现在没人做：没分给哪个组，或者组里退回来了
  const asking = new Set<Id>();
  const guessy = c.guessy = (t0: Task): boolean => {         // 自己没分配，或前面有没分配的：日子只能估
    const { id } = t0, had = hazy.get(id) ?? (moved.has(id) ? undefined : root?.hazy.get(id));
    if (had !== undefined) return had;
    if (asking.has(id)) {
      core.loop = true;
      return false;
    }
    asking.add(id);
    const t = T(id) || t0, st = t.state;
    const r = said(t) ? preds(t).filter(OPEN).some(guessy)     // 没定人，但组里说了哪天能好：就按那天。前面还有没答的，照旧只估
      : st === '等分配' || st === '等确认返修' || ((st === '等开始' || st === '等修复') && preds(t).some(guessy));
    asking.delete(id);
    hazy.set(id, r);
    return r;
  };
  // 依赖的上游：要达到的条件落在哪些任务上
  const PHASE: Record<NeedCond, readonly Task['phase'][]> = { 设计完成: ['设计'], 接口可联调: DEV, 测试通过: ['测试'], 正式发布: [] };
  c.upTasks = n => (n.cond === '正式发布' ? [] : ix.upIds(n).map(raw).filter(
    (t): t is Trial => !!t && t.state !== '已取消' && (n.upKind === 'task' || PHASE[n.cond].includes(t.phase))
  ));
  const { needs } = ix, busy = new Set<Id>();
  const NONE: TaskDates = { start: null, end: null, guess: false, overdue: false, days: [] };
  const full = (x: Partial<TaskDates>): TaskDates => ({ ...NONE, days: [], ...x });
  const readyOf = (n: Need): Day | null => {                 // 上游什么时候好；没分配、没说清、没填日期的返回 null，不拿来推
    if (n.upKind === 'out') return n.readyOn ?? null;
    const up = c.upTasks(n);
    if (!up.length || up.some(guessy)) return null;
    return B.max(up.map(t => sure(t).end));
  };
  const met = (n: Need): boolean => {                        // 等的已经好了；看板以外的，到了那天就算
    const up = c.upTasks(n);
    return n.upKind === 'out' ? !!n.readyOn && n.readyOn <= today : up.length > 0 && up.every(t => t.state === '已完成');
  };
  const startAfter = (t: Task, get: Get, floor = cal.from(today)): Day => B.max(
    floor,
    t.startOn && cal.from(t.startOn),
    // 前面的今天点完成，后面的从下一个工作日起；组长就定在那天开始的照定的
    preds(t).map(p => {
      const i = get(p);
      return i && i.end ? (p.state === '已完成' && t.startOn && t.startOn === p.doneOn ? cal.from(t.startOn) : cal.next(i.end)) : null;
    }),
    (ix.blocks().get(t.id) || []).map(n => {
      const r = readyOf(n);
      return r && (n.upKind === 'out' ? cal.from(r) : cal.next(r));   // 看板以外的，就绪那天当天就能用（X-09）
    })
  );
  // 配合测试跟着测试走：从最早一条开始到最晚一条结束，只占真有测试在做的那几天；写了 span 就只配合前几个工作日（V-14）
  const along = (t: Task, get: (t: Task) => TaskDates): Partial<TaskDates> => {
    const on = preds(t), is = on.map(get), start = B.min(is.map(i => i.start));
    const last = is.length && is.every(i => i.end) ? B.max(is.map(i => i.end)) : null;
    const end = last && start && t.span ? B.min(last, cal.add(start, t.span - 1)) : last;
    const late = is.findIndex(i => !i.end && !i.tooLong);
    return {
      start, end,
      days: cal.range(start, end).filter(d => is.some(i => i.start && i.end && i.start <= d && d <= i.end)),
      waitOn: late < 0 ? undefined : is[late].waitOn || on[late].id
    };
  };
  const sure = (t: Task): TaskDates => {
    const { id } = t, had = dates.get(id) || (moved.has(id) ? undefined : root?.dates.get(id));
    if (had) return had;
    if (busy.has(id)) {                                      // 互相依赖时不再往下追
      core.loop = true;
      return NONE;
    }
    busy.add(id);
    const r = dated(view(t));
    dates.set(id, r);
    busy.delete(id);
    return r;
  };
  const dated = (t: Task): TaskDates => {
    if (!OPEN(t)) return full({ start: t.startedOn, end: t.doneOn });
    if (t.phase === '配合测试') {
      const { start, end, days } = along(t, sure);
      return full({ start, end, days });
    }
    const on = said(t);
    if (on) {                                                  // 只有日子，不占人。前面的拖住了，照它自己的人天往后排
      const at = startAfter({ ...t, startOn: null }, p => (guessy(p) ? null : sure(p))),
        own = at <= cal.from(today) ? null : t.pd ? run({ ...t, ratio: want(t) }, at, t.pd * 100).pop() : at;
      return full({ start: null, end: B.max(on, own), said: true, held: !!own && own > on });
    }
    if (t.state === '进行中') {
      const days = run(t, t.leftFrom || today, t.left * 100), now = cal.upto(today);
      if (days.stuck) return full({ start: t.startedOn, end: null, stalled: true, days: cal.range(t.startedOn, B.max(now, days[days.length - 1])) });
      let end = days.over ? null : days.length ? days[days.length - 1] : now, overdue = false;
      if (end && end < today) {
        overdue = t.left > 0;
        end = now;
      }
      return days.over
        ? full({ start: t.startedOn, end: null, tooLong: true, days: cal.range(t.startedOn, LAST) })
        : full({ start: t.startedOn, end, overdue, tail: days.tail, days: cal.range(t.startedOn, end) });
    }
    const stop = preds(t).find(p => sure(p).tooLong || sure(p).stalled || sure(p).waitOn);   // 前面的在日历里排不完、没人接着做，后面的也没有日子，不占人
    if (stop) return full(sure(stop).tooLong ? { tooLong: true } : { waitOn: sure(stop).waitOn || stop.id });
    const days = run(t, startAfter(t, sure), c.leftNow(t) * 100);
    return full({ start: days[0] || null, end: days.over ? null : days[days.length - 1] || null, tooLong: !!days.over, tail: days.tail, days });
  };
  /* 缺人的任务怎么占：原计划窗口内，在做的人和空位一起占；窗口过了空位不再占，在做的接着做。
     在做的、空着的、窗口过了还没人做的（later），三份加起来就是剩余 */
  const thin = (t: Trial, l = seats(t)): boolean => {
    const leg = legOf(t);
    return t.phase !== '配合测试' && ((s.groups[t.groupId || '']?.mode === '名单'
      && (size(t) > l.length || l.some(x => !x.on.some(([a, b]) => a <= today && b === END)))) || (!!leg && thin({ ...after(t, leg), id: '' })));
  };
  /** 空位占到哪天：原计划做完那天。没开工的，前面拖住了就跟着往后 */
  const holdTo = (t: Trial): Day => {
    const end = run(t, t.state === '进行中' ? B.max(today, t.leftFrom) : startAfter(t, sure), c.leftNow(t) * 100, true).pop() || today;
    if (!t.plan?.end) return end;
    return t.state !== '进行中' && startAfter(t, sure, '') > (t.plan.start || '') ? B.max(end, t.plan.end) : t.plan.end;
  };
  const spreads = new Map<Trial, { gaps: Map<Day, { gap: number; /** 在做的人合起来用多少 */ men?: number }>; sum: Spread }>();
  const spreadOf = (t: Trial) => B.ensure(spreads, t, () => {
    const side = (k: Trial) => (l => ({ l, n: size(k), ratio: k.ratio, byName: s.groups[k.groupId || '']?.mode !== '人数', till: l.reduce((m, x) => x.on.reduce((j, [, b]) => (b > j ? b : j), m), '') }))(seats(k));
    const leg = legOf(t), mine = side(t), next = leg ? side(after(t, leg)) : mine, to = holdTo(t), gaps = new Map<Day, { gap: number; men?: number }>(), on = t.state === '进行中',
      till = leg ? B.max(next.till, B.min(mine.till, B.addDays(leg.from, -1)))! : mine.till;
    let rem = Math.round(c.leftNow(t) * 100), doing = 0, gap = 0;
    // 今天更新过剩余的：今天已经算过，剩下的从明天起。照剩余该做完了、还没点完成的，今天照样占着
    if (on && cal.isWork(today) && (rem <= 0 || (t.leftFrom && t.leftFrom > today))) gaps.set(today, { gap: 0 });
    let d = on ? cal.from(B.max(today, t.leftFrom)) : startAfter(t, sure);
    for (let i = 0; i < 700 && rem > 0 && d <= LAST && (d <= to || d <= till); i++, d = cal.next(d)) {
      const { l, n, ratio, byName } = leg && d >= leg.from ? next : mine;
      const a = Math.min(rem, effort(l, d) + (byName ? 0 : lack(l, n, d) * ratio)), b = byName && d <= to ? Math.min(rem - a, lack(l, n, d) * ratio) : 0;
      rem -= a + b;
      doing += a;
      gap += b;
      if (a || b) gaps.set(d, { gap: b, men: a });
      if (d >= LAST) break;
    }
    return { gaps, sum: { doing: doing / 100, gap: gap / 100, later: Math.max(0, rem) / 100 } };
  });
  c.spread = t => (OPEN(t) && !guessy(t) && t.phase !== '配合测试' ? spreadOf(view(t)).sum : { doing: 0, gap: 0, later: 0 });
  c.fillEnd = t => {
    if (!OPEN(t) || guessy(t) || !thin(t) || t.state !== '进行中') return null;
    const l = run(t, B.max(today, t.leftFrom), c.leftNow(t) * 100, true);
    return l.over ? null : l.pop() || null;
  };
  c.stalled = t => {
    if (t.state !== '进行中' || t.phase === '配合测试' || !named(t)) return false;
    const k = c.crew(t);
    return !k.doing.length && !k.away.length;
  };
  if (!root) for (const t of ix.tasks) if (!guessy(t)) sure(t);
  // 正在做的配合测试跟着的几条，就算只能估，也已经照说得准的排过了：后面都用那个日子
  const early = once(() => {
    const m = new Map<Id, TaskDates>();
    const mark = (t: Task): void => {
      if (!guessy(t) || m.has(t.id)) return;
      m.set(t.id, sure(t));
      if (!said(t)) preds(t).forEach(mark);
    };
    for (const id of ix.along()) {
      const t = T(id)!;
      if (!guessy(t)) preds(t).forEach(mark);
    }
    return m;
  });

  /* ---------- 占用登记：一个人、一个组用到才算 ---------- */
  // 班次的全量测试和开发修复、需求外工作：不跟着任务变
  const extra = root ? root.ix.extra! : ix.extra = once(() => {
    const m: Record<Who, Map<Id, { d: Day; item: BusyItem }[]>> = { person: new Map(), group: new Map() };
    const add = (who: Who, id: Id, d: Day, item: BusyItem): void => {
      const l = m[who].get(id);
      if (l) l.push({ d, item });
      else m[who].set(id, [{ d, item }]);
    };
    // 各班各算各的
    for (const sh of B.list(s.shifts).filter(k => !k.off))
      for (const f of sh.full) {
        const x = c.shift[sh.id];
        if (!x.testFrom) continue;
        const last = f.kind === '全量测试' ? x.testTo : cal.prev(x.release),
          days = cal.range(x.testFrom, last),
          day = days.length ? (f.pd * 100) / days.length : 0;
        for (const d of days) {
          const item: Item = { key: `${sh.id}:${f.kind}:${f.groupId}`, kind: f.kind, shiftId: sh.id, expected: false };
          for (const p of f.people) add('person', p.id, d, { ...item, groupId: f.groupId, ratio: p.ratio });
          // 先占组，定了人不再多扣。从别的组请来的也算在安排它的这个组，原来的组少掉他这几天的可用量（gday）
          const men = B.sum(f.people, p => p.ratio), used = Math.max(day, men);
          add('group', f.groupId, d, { ...item, ratio: used, ...used > men ? { gap: used - men } : {} });
        }
      }
    for (const o of B.list(s.others))
      for (const d of cal.range(o.from, o.to)) {
        const item: Item = { key: o.id, kind: '需求外工作', otherId: o.id, expected: false };
        if (o.personId) add('person', o.personId, d, { ...item, groupId: o.groupId, ratio: o.ratio });
        if (o.groupId) {
          const ratio = Math.max(o.count || 0, o.personId ? 1 : 0) * o.ratio;
          add('group', o.groupId, d, { ...item, ratio, ...o.personId || s.groups[o.groupId]?.mode === '人数' ? {} : { gap: ratio } });
        }
      }
    // 答应借出、还没点名的，先替调出的组留着。过了的那天没点名就算没兑现，不往后挪。按人数的组没有姓名可点，整份留着
    for (const [gid, l] of ix.loans().out)
      for (const { loan, named } of l) {
        const byName = !!gid && s.groups[gid]?.mode === '名单';
        for (const d of cal.range(B.max(loan.from, today), loan.to)) {
          const { count, ratio } = loanOn(loan, d), n = byName ? unnamedOn(loan, named, d) : count * ratio;
          if (n > 0) add('group', gid!, d, { key: loan.id, kind: '借调', loanId: loan.id, ratio: n, expected: false, ...byName ? { gap: n } : {} });
        }
      }
    // 分给了按人数管理的组：那边排工作不写姓名，这份时间在他身上整份占着，不然别的组看着还空
    for (const p of B.list(s.people)) {
      if (plain(p)) continue;
      const counted = (g: Id) => s.groups[g]?.mode === '人数', ends = [...joinsOf(p), ...(p.temps || [])].filter(j => counted(j.groupId) && j.ratio > 0);
      if (!ends.length) continue;
      for (const d of cal.range(B.max(today, B.min(ends.map(j => j.from))), B.min(LAST, ends.some(j => !j.to) ? LAST : B.max(ends.map(j => j.to))))) {
        const l = [...sharesOn(p, d)].filter(([, n]) => n > 0);
        if (!onJob(p, d) || c.leave(p.id, d) || l.every(([g]) => counted(g)) && !(p.temps || []).some(t => t.from <= d && d <= t.to)) continue;
        for (const [g, n] of l) if (counted(g)) add('person', p.id, d, { key: `${p.id}>${g}`, kind: '借调', groupId: g, ratio: n, expected: false });
      }
    }
    return m;
  });
  const held = (t: Trial): boolean => !!said(t) && !t.seat && !!t.pd;                                  // 答了日子，还没给它留人手
  const soft = (t: Trial): boolean => t.state === '等开始' && !t.segs.length && guessy(t);             // 定了人，前面还在估
  const KIND = { all: () => true, held, soft };
  const byAt = (l: Trial[]): Trial[] => l.sort((a, b) => ix.at().get(a.id)! - ix.at().get(b.id)!);
  const movedBy = once(() => {
    const l = [...moved].map(i => T(i)!), by = (who: Who) => sortBy(l, t => touch(t, who, legs.get(t.id)), self);
    return { person: by('person'), group: by('group') };
  });
  const lists = new Map<string, readonly Trial[]>();
  // 沾着这个人、这个组的任务，照任务表的次序
  const near: Core['near'] = (kind, who, id) => B.ensure(lists, `${kind} ${who} ${id}`, () => {
    if (!root) return (ix[who]().get(id) || []).map(i => T(i)!).filter(KIND[kind]);
    const l = root.near(kind, who, id), more = (movedBy()[who].get(id) || []).filter(KIND[kind]);
    return more.length || l.some(t => moved.has(t.id)) ? byAt([...l.filter(t => !moved.has(t.id)), ...more]) : l;
  });
  /** 点了名的照当天在做的算，走了的不占，请假的往后顺延、当天也不占；gap：组上还要算几个空位的；
      part：剩余用完的那天只差多少，人和组照同一个数分 */
  const occupyOne = (m: Book, who: Who, id: Id, days: readonly Day[], a: Seat, item: Item, gap?: (d: Day) => number, old = false, part?: (d: Day) => number | undefined): void => {
    if (who === 'group' ? a.groupId !== id : !a.people.includes(id)) return;
    const l = seats(a, old), fixed = !!item.taskId && T(item.taskId)?.phase === '配合测试';
    if (who === 'person') {
      const x = l.find(k => k.id === id)!;
      for (const d of days) {
        if (!within(x.on, d) || (!fixed && c.leave(id, d))) continue;
        const n = part?.(d), ratio = n === undefined ? x.ratio : portion(l.filter(k => within(k.on, d) && (fixed || !c.leave(k.id, d))), n).get(id)!;
        if (ratio) put(m, d, { ...item, groupId: a.groupId, ratio });
      }
      return;
    }
    const n = Math.max(a.count || 0, a.people.length), free = !!a.groupId && s.groups[a.groupId]?.mode === '人数';
    for (const d of days) {
      const top = part?.(d) ?? Infinity, men = Math.min(top, effort(l, d, fixed)), more = gap && !free ? gap(d) : Math.min(top - men, lack(l, n, d) * a.ratio);
      if (men + more > 0) put(m, d, { ...item, ratio: men + more, ...more && !free ? { gap: more } : {} });
    }
  };
  // 一条任务占的
  const place = (m: Book, who: Who, id: Id, t: Trial, on?: TaskDates): void => {
    // 做过的照实，今后按排出来的日子。还在估的、退回待分配的，只有做过的那几段
    if (!t.segs.length && (t.state === '等分配' || guessy(t))) return;
    // 预约转走的：生效日起记在接收组和它定的人身上
    const leg = legOf(t);
    const occupy: typeof occupyOne = !leg ? occupyOne : (m1, who1, id1, days, a, item, gap, old, part) => {
      occupyOne(m1, who1, id1, days.filter(d => d < leg.from), a, item, gap, old, part);
      occupyOne(m1, who1, id1, days.filter(d => d >= leg.from), leg.seat, a.groupId === leg.seat.groupId ? item : { ...item, moved: true }, gap, false, part);
    };
    const i = on || (guessy(t) ? early().get(t.id) : sure(t)), base = { key: t.id, kind: '任务', taskId: t.id } as const;
    const holes = !guessy(t) && ['进行中', '等开始', '等修复'].includes(t.state) && thin(t) ? spreadOf(t).gaps : null, none = () => 0;
    for (const g of t.segs) {
      if (holes && !g.to) {
        const days = [...cal.range(g.from, B.addDays(today, -1)), ...[...holes.keys()].filter(d => d >= g.from)];
        occupy(m, who, id, days, g, { ...base, expected: false }, d => holes.get(d)?.gap || 0, false, d => (d < today ? partOf(g, d, i?.tail) : g.part?.[d] ?? holes.get(d)?.men));
        continue;
      }
      const to = g.to || (i && i.tooLong ? LAST : i && i.end ? B.max(i.end, g.from) : today);
      // 配合测试只占真有测试在做的那几天，几条测试中间空着的不占
      const days = !g.to && t.phase === '配合测试' && i ? i.days.filter(d => d >= g.from) : cal.range(g.from, to);
      // 收口的旧段一个名字都没记的，照当时的人数算
      occupy(m, who, id, days, g, { ...base, expected: false }, (t.phase === '配合测试' && !g.to) || (g.to && !g.people.length) ? undefined : none, !!g.to, d => partOf(g, d, i?.tail));
    }
    // 配合测试停下来等下一条测试时，前面配合过的几天已经照实记了
    const done = t.segs.at(-1)?.to || '';
    if (i && (t.state === '等开始' || t.state === '等修复'))
      occupy(
        m, who, id, (holes ? [...holes.keys()] : i.days).filter(d => d > done), t, { ...base, expected: t.state === '等修复' || i.guess },
        holes ? d => holes.get(d)?.gap || 0 : undefined, false, d => (holes ? holes.get(d)?.men : i.tail?.on === d ? i.tail.n : undefined)
      );
  };
  // 只有试算才有：答了日子还没定人的，先替它留出人手
  const keep = (m: Book, who: Who, id: Id, t: Trial): void => {
    if (t.seat) occupyOne(m, who, id, t.seat.days, t.seat, { key: t.id, kind: '任务', taskId: t.id, expected: true }, undefined, false, d => (t.seat!.tail?.on === d ? t.seat!.tail.n : undefined));
  };
  // 试算时要重新登记的几条：动到的，和“照说得准的排过”跟原来不一样的
  const redo = once(() => {
    const out = new Set(moved), was = root!.early(), now = early();
    for (const id of [...was.keys(), ...now.keys()])
      if (was.has(id) !== now.has(id) && !out.has(id)) {
        out.add(id);
        for (const who of WHO) for (const i of touch(T(id)!, who, legs.get(id))) stirred[who].add(i);
      }
    return out;
  });
  const firm = (who: Who, id: Id): Book => {
    const had = books[who].get(id);
    if (had) return had;
    if (root) redo();
    if (root && !stirred[who].has(id)) return root.book(who, id);
    const m = root ? patched(who, id) : new Map() as Book;
    if (!root) {
      const l = near('all', who, id);
      for (const t of l) place(m, who, id, t);
      for (const t of l) keep(m, who, id, t);
      for (const { d, item } of extra()[who].get(id) || []) put(m, d, { ...item });
    }
    books[who].set(id, m);
    return m;
  };
  // 试算：照原来的，只重排动到的几条占着的那几天。一天里的次序不变：任务、先留的人手、班次和需求外工作
  const patched = (who: Who, id: Id): Book => {
    const base = root!.book(who, id), m: Book = new Map(base), out = redo(), at = ix.at();
    const more = [...out].filter(i => !moved.has(i)).map(i => T(i)!).filter(t => touch(t, who, legs.get(t.id)).includes(id));
    const now = byAt([...(movedBy()[who].get(id) || []), ...more]), put1: Book = new Map(), seats: Book = new Map(), was: Book = new Map();
    for (const i of ix[who]().get(id) || []) if (out.has(i)) root!.place(was, who, id, s0.tasks[i]);
    for (const t of now) place(put1, who, id, t);
    for (const t of now) keep(seats, who, id, t);
    for (const d of new Set([...was.keys(), ...put1.keys(), ...seats.keys()])) {
      const old = base.get(d)?.items || [], tasks = [...old.filter(i => i.taskId && !out.has(i.taskId)), ...(put1.get(d)?.items || [])];
      m.delete(d);
      for (const i of tasks.sort((a, b) => at.get(a.taskId!)! - at.get(b.taskId!)!)) put(m, d, i);
      for (const i of seats.get(d)?.items || []) put(m, d, i);
      for (const i of old) if (!i.taskId) put(m, d, i);
    }
    return m;
  };

  /* ---------- 还没分配的：按需求排序，一条一条用组里剩下的人手估，不占人 ---------- */
  const uses = (t: Trial): boolean => t.state === '等分配' && t.phase !== '配合测试' && !!t.pd && !!t.groupId && !said(t);   // 估的时候要从组里拿人手
  // 说了哪天能好、还没定人的，要的人手先留出来：只在估的时候留，不进占用
  const reserve = (g: Id): Map<Day, number> => {
    const u = new Map<Day, number>();
    for (const t of near('held', 'group', g))
      if (t.groupId === g) {
        const l = run({ ...t, ratio: want(t) }, startAfter(t, p => (guessy(p) ? null : sure(p))), t.pd * 100);
        for (const d of l) u.set(d, (u.get(d) || 0) + (l.tail?.on === d ? l.tail.n : size(t) * want(t)));
      }
    return u;
  };
  // 一条一条估，结果记进 dates、took；used：组里已经用掉的
  const guesser = ({ dates: out, took }: Guessed, used: Map<Id, Map<Day, number>>, done: (id: Id) => void) => {
    const get = (p: Task): TaskDates => (guessy(p) ? guess(p) : sure(p));
    const guess = (t: Task): TaskDates => {
      const had = out.get(t.id);
      if (had) return had;
      if (busy.has(t.id)) return NONE;
      busy.add(t.id);
      const r = full({ guess: true, ...rough(t) });
      out.set(t.id, r);
      done(t.id);
      busy.delete(t.id);
      return r;
    };
    const rough = (t: Task): Partial<TaskDates> => {
      const stuck = t.phase === '配合测试' ? null : preds(t).filter(OPEN).find(p => !busy.has(p.id) && !get(p).end), on = said(t);
      if (on) return { start: null, end: B.max(on, startAfter({ ...t, startOn: null }, get)), said: true };
      // 前面的还算不出哪天好，这条也先不算
      if (stuck && get(stuck).tooLong) return { tooLong: true };
      if (stuck) return { start: null, end: null, noPd: t.state === '等分配' && !t.pd, waitOn: get(stuck).waitOn || stuck.id };
      if (t.phase === '配合测试') return along(t, get);
      if (t.state !== '等分配') {
        const days = run(t, startAfter(t, get), (t.state === '等开始' ? t.pd : t.left) * 100);
        return { start: days[0], end: days[days.length - 1], tail: days.tail, days };
      }
      if (!t.pd) return { start: null, end: null, noPd: true };   // 还没估工作量：算不出来，不拿 1 人天凑
      const days: Day[] = [], took1: [Day, number][] = [],
        ask = Math.max(1, t.count || 1) * want(t), g = t.groupId, b = g && firm('group', g);
      let rem = Math.round(t.pd * 100), d = startAfter(t, get);
      const u = g && B.ensure(used, g, () => reserve(g));
      for (let i = 0; i < 260 && rem > 0; i++, d = cal.next(d)) {
        let take = ask;
        if (g && u && b) {
          const free = usable(g, d, id => firm('person', id)) - (b.get(d)?.used || 0) - (u.get(d) || 0);
          take = Math.min(ask, free);
          if (take < 20) continue;
          take = Math.min(take, rem);                          // 最后一天只用还差的
          u.set(d, (u.get(d) || 0) + take);
          took1.push([d, take]);
        }
        rem -= take;
        days.push(d);
      }
      took.set(t.id, took1);
      return { start: days[0] || null, end: rem > 0 ? null : days[days.length - 1], days };
    };
    return guess;
  };
  const guessAll = (): Guessed => {
    const order: Id[] = [], g: Guessed = { dates: new Map(early()), order, took: new Map() },
      guess = guesser(g, new Map(), id => order.push(id));
    for (const { id } of ix.ranked().l) if (guessy(T(id)!)) guess(T(id)!);
    return g;
  };
  /* 试算：照上一次估过的，只重估跟着变的。一条的结果只看前面几条哪天好、组里那时候还剩多少人手，
     所以组里的占用、前面几条的日子都没变的，不用再估。估的先后可能跟着变的，返回 null，整遍重估 */
  const guessSome = (): Guessed | null => {
    let a = from!.up;
    while (a.root && !a.guessed) a = a.up!;
    const was = a.guesses(), follow = ix.follow(), messy = ix.messy();
    const own = new Set([...over.keys(), ...a.over.keys()].filter(i => T(i) !== a.T(i))), all = new Set(own);
    for (const i of all) for (const n of follow.get(i) || []) all.add(n);
    const e0 = a.early(), e1 = early();
    if (e0.size !== e1.size || [...e1.keys()].some(i => !e0.has(i) || all.has(i))) return null;
    const out: Guessed = { dates: new Map(was.dates), order: was.order, took: new Map(was.took) },
      again = new Set<Id>(), used = new Map<Id, Map<Day, number>>();
    const dirty = new Set<Id>(), taint = (t: Trial) => { for (const g of teams(s0, t, legs.get(t.id))) if (g) dirty.add(g); };
    const next = (id: Id) => { for (const n of follow.get(id) || []) again.add(n); };
    let mixed = false;                                       // 只能估的换了几条
    for (const i of all) {
      const t = T(i)!, t0 = a.T(i)!;
      const g1 = OPEN(t) && guessy(t), g0 = OPEN(t0) && a.guessy(t0);
      if (g0 !== g1) mixed = true;
      if (own.has(i)) {
        again.add(i);
        taint(t);
        taint(t0);
      }
      const moved1 = g0 !== g1 || (!g1 && !sameDates(sure(t), a.sure(t0)));
      if (moved1 || held(t)) taint(t);
      if (moved1) next(i);
      if (g0 !== g1) again.add(i);
      if (!g1) {
        out.dates.delete(i);
        out.took.delete(i);
      }
    }
    if (mixed) {
      if (messy.size) return null;
      out.order = ix.ranked().l.map(idOf).filter(i => guessy(T(i)!) && !e1.has(i));
    }
    const guess = guesser(out, used, () => {});
    for (const [n, id] of out.order.entries()) {
      const t = T(id)!, g = uses(t) ? t.groupId : null;
      if (!again.has(id) && !(g && dirty.has(g))) continue;
      if (messy.has(id)) return null;
      // 这个组从这一条起才变：前面几条用掉的先补上
      if (g && !used.has(g)) {
        const u = reserve(g);
        for (const i of out.order.slice(0, n))
          if (T(i)!.groupId === g) for (const [d, x] of out.took.get(i) || []) u.set(d, (u.get(d) || 0) + x);
        used.set(g, u);
        dirty.add(g);
      }
      const old = was.dates.get(id);
      out.dates.delete(id);
      out.took.delete(id);
      if (!sameDates(guess(t), old)) next(id);
    }
    return out;
  };
  const guesses = from && !over.size ? from.root.guesses : once(() => core.guessed = (root && guessSome()) || guessAll());
  c.whenIf = t => (core.loop || root?.loop || guessy(T(t.id)!) ? undefined : dated(view(t)));
  const when = c.when = id => {
    const t = T(id);
    return t && (guessy(t) ? guesses().dates.get(id) : sure(t));
  };
  c.reach = ids => {
    const e0 = root?.early(), e1 = early();
    if (!root || ix.messy().size || e0!.size !== e1.size || [...e1.keys()].some(i => !e0!.has(i))) return null;
    const spread = (from: Iterable<Id | null>, by: Map<Id | null, Set<Id | null>>): Set<Id | null> => {
      const out = new Set(from);
      for (const g of out) for (const n of by.get(g) || []) out.add(n);
      return out;
    };
    const { next, prev } = ix.chain(), at = (i: Id) => [...teams(s0, T(i)!, legs.get(i)), ...teams(s0, s0.tasks[i], legs.get(i))];
    return { need: spread(ids.flatMap(at), prev), hit: spread([...moved].flatMap(at), next) };
  };
  c.one = id => raw(id)!;
  c.open = () => (over.size ? ix.open().map(t => over.get(t.id) || t) : ix.open().slice());
  c.waitOn = id => {
    const t = T(id);
    if (!t || !guessy(t) || said(t)) return undefined;
    // 前面的都有准日子，就没有要等的，不用去估
    if (t.phase !== '配合测试' && preds(t).filter(OPEN).every(p => !guessy(p) && sure(p).end)) return undefined;
    return when(id)?.waitOn;
  };
  lazy('task', () => {
    if (from && !over.size) return from.root.task();
    const out: Record<Id, TaskDates> = {};
    for (const { id } of ix.tasks) out[id] = when(id) || full({ start: null, end: null });
    return out;
  });
  c.endOf = t => (guessy(t) ? said(t) : when(t.id)!.end);          // 说得准的“哪天好”：排出来的，或者组里答的
  c.canStart = t => startAfter(t, p => when(p.id)!);                // 前面的、依赖的都好了，最早能从哪天做

  /* ---------- 查占用 ---------- */
  // 已分配、前面还在估的：占用标“预计”，记在最后
  const load = newBooks();
  const all: Core['load'] = from && !over.size ? from.root.load : (who, id) => {
    const had = load[who].get(id);
    if (had) return had;
    const base = firm(who, id), l = near('soft', who, id).slice();
    let m = base;
    if (l.length) {
      const { n } = ix.ranked(), more: Book = new Map();
      for (const t of l.sort((a, b) => n(a) - n(b))) {
        const i = when(t.id)!;
        occupyOne(more, who, id, i.days, t, { key: t.id, kind: '任务', taskId: t.id, expected: i.guess }, undefined, false, d => (i.tail?.on === d ? i.tail.n : undefined));
      }
      m = new Map(base);
      for (const [d, x] of more) {
        const y = base.get(d);
        m.set(d, y ? { used: x.items.reduce((sum, i) => sum + i.ratio, y.used), items: [...y.items, ...x.items] } : x);
      }
    }
    load[who].set(id, m);
    return m;
  };
  c.pday = (pid, d) => {
    const x = all('person', pid).get(d), cap = c.cap(pid, d), lv = c.leave(pid, d), used = x ? x.used : 0;
    return { date: d, cap, used, over: Math.max(0, used - cap), leave: lv ? lv.why || '请假' : '', items: x ? x.items : [] };
  };
  c.hotIf = (t, pid) => {
    const on = c.whenIf(t);
    if (!on || t.seat || T(t.id)!.seat || thin(t) || near('soft', 'person', pid).length) return undefined;
    if (legs.has(t.id) || ix.after(t.id).some(i => touch(T(i)!, 'person', legs.get(i)).includes(pid))) return undefined;
    const book = all('person', pid), mine: Book = new Map();
    place(mine, 'person', pid, t, on);
    return on.days.some(d => {
      const x = book.get(d), was = x?.items.find(i => i.taskId === t.id)?.ratio || 0;
      return d >= today && (x?.used || 0) - was + (mine.get(d)?.used || 0) > c.cap(pid, d);
    });
  };
  /* 组里能用的 = 按约定分给这个组的，减去被别处用掉的，加上超出约定、但本人还有空的。
     所以 cap - used 就是组里还能排多少，一个人的时间不会在几个组各算一遍 */
  const usable = (gid: Id, d: Day, load: (id: Id) => Book): number => {
    let cap = c.gcap(gid, d);
    if (s.groups[gid]?.mode === '名单' && cal.isWork(d))
      for (const pid of ix.mixed().get(gid) || []) {
        const x = load(pid).get(d), total = x?.used || 0, top = c.cap(pid, d),
          own = x ? B.sum(x.items, i => (i.groupId === gid ? i.ratio : 0)) : 0, more = own - c.share(pid, gid, d);
        cap += more > 0 ? Math.max(0, more - Math.max(0, total - top)) : -Math.max(0, -more - Math.max(0, top - total));
      }
    return cap + (s.groups[gid]?.mode === '名单' ? c.due(gid, d) : 0);
  };
  c.gday = (gid, d) => {
    const x = all('group', gid).get(d), cap = Math.round(usable(gid, d, id => all('person', id))), used = x ? Math.round(x.used) : 0;
    const due = c.due(gid, d);
    return { date: d, cap, agreed: c.gcap(gid, d), ...due ? { due } : {}, used, over: Math.max(0, used - cap), leave: '', items: x ? x.items : [] };
  };
  /* 几个组共用的人，一起核对。承诺：任务、全量测试、借出、机动人力里还没点名的；借来还没点名的先抵掉。
     没有共用人员的组不用看，gday 已经说清了 */
  const spent = (pid: Id, d: Day, skip: readonly Id[], gid?: Id): number => B.sum(
    all('person', pid).get(d)?.items || [], i => ((i.taskId && skip.includes(i.taskId)) || (gid && i.groupId !== gid) ? 0 : i.ratio)
  );
  const handOf = (pid: Id, d: Day, skip: readonly Id[]): Hand => {
    const free = Math.max(0, c.cap(pid, d) - spent(pid, d, skip));
    return { id: pid, free, at: new Map(free ? [...sharesOn(s.people[pid], d)].map(([g, n]) => [g, Math.max(0, Math.min(n - spent(pid, d, skip, g), free))]) : []) };
  };
  const table = (d: Day, skip: readonly Id[]) => {
    const want = new Map<Id, number>();
    for (const [g, ids] of ix.mixed()) {
      if (s.groups[g]?.mode !== '名单' || !ids.size) continue;
      const n = B.sum(all('group', g).get(d)?.items || [], i => (i.taskId && skip.includes(i.taskId) ? 0 : i.gap || 0)) - c.due(g, d);
      if (n > 0) want.set(g, n);
    }
    return { want, hands: want.size && cal.isWork(d) ? B.uniq([...want.keys()].flatMap(g => c.pool(g).map(p => p.id))).map(i => handOf(i, d, skip)) : [] };
  };
  const EVEN: Cover = { lack: 0, hit: [], solo: new Map() }, fits = new Map<string, { hands: Hand[]; want: Map<Id, number>; all: Cover }>();
  const fitted = (d: Day, skip: readonly Id[] = []) => B.ensure(fits, [d, ...skip].join(' '), () => {
    const t = table(d, skip);
    return { ...t, all: t.want.size ? cover(t.hands, t.want) : EVEN };
  });
  c.fit = (d, skip) => fitted(d, skip).all;
  c.room = (pid, gid, d, skip = []) => {
    const h = handOf(pid, d, skip), { free } = h, own = h.at.get(gid) || 0;
    if (!free || plain(s.people[pid])) return { free, own, need: 0, clear: free, hit: [] };
    const t = fitted(d, skip), without = t.want.size ? cover(t.hands.filter(k => k.id !== pid), t.want) : EVEN, need = without.lack - t.all.lack;
    return { free, own, need, clear: Math.max(0, free - need), hit: need ? without.hit : [] };
  };
  const CALM = { lack: 0, groups: [] };
  c.tightOn = d => {
    if (!ix.mixed().size) return CALM;
    const { lack, hit, solo } = c.fit(d), n = lack - B.sum([...solo.values()]);
    return n > 0 ? { lack: n, groups: hit } : CALM;
  };
  c.tight = once(() => {
    const out: Tight[] = [];
    if (!ix.mixed().size) return out;
    for (const d of cal.range(today, horizon)) {
      const { lack: n, groups: hit } = c.tightOn(d), was = out.at(-1);
      if (n <= 0) continue;
      if (was && was.lack === n && cal.next(was.to) === d && alike(was.groups, hit)) {
        was.to = d;
        was.n++;
      } else out.push({ from: d, to: d, n: 1, lack: n, groups: hit });
    }
    return out;
  });
  // 连着的、数一样的日子合成一段
  c.spans = <T extends { date: Day }>(days: readonly T[], same: (a: T, b: T) => boolean) => {
    const out: Stretch<T>[] = [];
    for (const d of days) {
      const p = out[out.length - 1];
      if (p && cal.next(p.to) === d.date && same(p.last, d)) {
        p.to = d.date;
        p.last = d;
        p.n++;
      } else out.push({ from: d.date, to: d.date, last: d, n: 1 });
    }
    return out;
  };
  // 几班的全量测试叠在一起的，换了哪几班就分开写；掺着任务的不算
  const clash = (l: readonly BusyItem[]) => (l.some(i => i.taskId) ? '' : B.uniq(l.map(i => i.shiftId || '')).sort().join(' '));
  const horizon = c.horizon = cal.add(today, 60);
  // 同一段请假里每天排的多少不一样，也是一件事：合成一段，压着的几项工作并在一起数
  c.overs = (who, id) => {
    const days = cal.range(today, horizon).map(d => (who === 'person' ? c.pday : c.gday)(id, d)).filter(d => d.over > 0);
    return c.spans(days, (a, b) => (a.leave && b.leave ? true : a.used === b.used && a.cap === b.cap && clash(a.items) === clash(b.items))).map(o => {
      if (!o.last.leave || o.n < 2) return o;
      const seen = new Map(days.filter(d => o.from <= d.date && d.date <= o.to).flatMap(d => d.items).map(i => [i.key, i]));
      return { ...o, last: { ...o.last, items: [...seen.values()] } };
    });
  };

  /* ---------- 交付目标：需要哪天就绪、预计哪一班 ---------- */
  const work = c.work = tid => (ix.serving().get(tid) || []).map(i => raw(i)!).filter(t => t.state !== '已取消' && t.phase !== '配合测试');
  const split = c.split = tid => work(tid).some(t => t.phase !== '设计' || c.demandOf(tid).kind !== '需求');
  c.depsOf = tid => (ix.deps().get(tid) || []).slice();
  const bySeal = (t: Task) => t.phase === '测试' && !B.pick(s.components, t.componentId)?.testToo;   // 测试赶在封版前就行；部件写明测试也要按它的就绪日的除外（V-13）
  const dead = (shiftId: Id, t: Task) => (bySeal(t) ? c.shift[shiftId].seal : c.codeBy(shiftId, t.componentId));
  const dur = (t: Task) => Math.max(1, Math.ceil(((t.state === '等修复' || t.retest ? t.left : t.pd) * 100) / (size(t) * want(t))));
  // 在这个目标里，这份工作最晚哪天做完：自己的就绪日，和后面每一步倒推回来的日子，取最早。后一步没估的不往前推
  const next = (tid: Id, t: Task) => work(tid).filter(
    y => (y.after.includes(t.id) || (y.soon || []).includes(t.id)) && ['等分配', '等开始', '等修复'].includes(y.state)
  );
  const sized = (y: Task) => (y.state === '等修复' || y.retest ? y.left : y.pd) > 0;
  // 后面每一步只推一次：几段互相等、任务又多的，不记就把同一步推很多遍。绕了圈的和从哪一步进来有关，不记
  const tails = new Map<string, Day>();
  let looped = false;
  const tail = (tid: Id, shiftId: Id, y: Task, seen: Id[]): Day => {
    const key = `${tid} ${shiftId} ${y.id}`, had = tails.get(key), was = looped;
    if (had) return had;
    looped = false;
    const by = c.latest(tid, shiftId, y, seen);
    if (!looped) tails.set(key, by);
    looped ||= was;
    return by;
  };
  const push = (tid: Id, shiftId: Id, t: Task, seen: Id[]) => next(tid, t).filter(y => {
    const back = seen.includes(y.id);
    if (back) looped = true;
    return sized(y) && !back;
  }).map(y => ({ id: y.id, by: cal.prev(cal.add(tail(tid, shiftId, y, seen.concat(t.id)), 1 - dur(y))) }));
  c.latest = (tid, shiftId, t, seen = []) => B.min(dead(shiftId, t), push(tid, shiftId, t, seen).map(k => k.by));
  // 把这个部件的提前量改小到几天，这份工作 end 那天做完就来得及；改了也没用是 null
  c.leadFor = (tid, shiftId, t, end) => {
    if (bySeal(t) || !t.componentId || push(tid, shiftId, t, []).some(k => k.by < end)) return null;
    for (let n = c.lead(shiftId, t.componentId) - 1; n >= 0; n--) if (cal.add(c.shift[shiftId].seal, -n) >= end) return n;
    return null;
  };
  c.latestStart = (tid, shiftId, t) => cal.add(c.latest(tid, shiftId, t), 1 - dur(t));
  /* 每个交付目标各自哪天要：排了计划按计划的那一班；没排的按产品期望的那一班；都没有就看 SE 写的日子。全站只从 needsOf 取 */
  const canOn = (k: Shift) => !k.released && !k.off && c.shift[k.id].seal >= today;
  // 没排、产品也没写期望的：任务上写的部件版本都对上这一列同一班，先按那一班算
  const byVer = (t: Target) => {
    const l = c.shiftsOf(t.trainId).filter(canOn),
      vs = B.uniq(work(t.id).map(k => k.versionId).filter(Boolean)),
      at = B.uniq(vs.map(v => l.filter(k => k.maps.some(m => m.versionId === v)).map(k => k.id).join('|')));
    return at.length === 1 && s.shifts[at[0]] ? at[0] : null;
  };
  c.wantShift = tid => {
    const t = s.targets[tid], e = t.expect, on = !e && !t.plan && !t.board && byVer(t);
    if (on) return { shiftId: on, basis: '版本' };
    if (t.board) return { shiftId: t.board.shiftId, basis: '计划' };
    if (t.plan) return { shiftId: t.plan, basis: '计划' };
    if (!e) return { shiftId: null, basis: '' };
    // 期望的那天之前没有能上的班了
    const k = e.shiftId
      ? s.shifts[e.shiftId]
      : c.shiftsOf(t.trainId).filter(k => canOn(k) && e.date && c.shift[k.id].release <= e.date).pop();
    return k && canOn(k) ? { shiftId: k.id, basis: '期望' } : { shiftId: null, basis: '期望', gone: true };
  };
  const nmemo: Record<Id, Want[]> = {};
  c.needsOf = t => {
    if (nmemo[t.id] && raw(t.id) === t) return nmemo[t.id];
    const d = s.demands[t.demandId],
      end = T(t.id) ? c.endOf(t) : null,
      row = (targetId: Id | null, basis: Want['basis'], by: Day | null, o?: Partial<Want>): Want => ({
        targetId,
        shiftId: null,
        basis, by, end,
        ok: !by || !end ? null : end <= by,
        late: by && end && end > by ? B.daysBetween(by, end) : 0,
        ...o
      });
    const out = t.serves.map(id => s.targets[id]).filter(g => g && !g.withdrawn && !g.released).map(g => {
      const w = c.wantShift(g.id);
      if (w.basis === '版本' && t.needBy) return row(g.id, '写的', t.needBy);
      if (!w.shiftId) return w.gone ? row(g.id, '期望', null, { gone: true }) : row(g.id, t.needBy ? '写的' : '', t.needBy || null);
      // push 哪一步把日子推早了；unsure 后一步还没估，可能还要更早
      const by = c.latest(g.id, w.shiftId, t), p = push(g.id, w.shiftId, t, []).find(k => k.by === by);
      return row(g.id, w.basis, by, {
        shiftId: w.shiftId,
        push: p && by < dead(w.shiftId, t) ? p.id : null,
        unsure: next(g.id, t).find(y => !sized(y))?.id || null
      });
    });
    const r = out.length ? out : d && d.noTrain && d.dueOn ? [row(null, '完成日', d.dueOn)] : t.needBy ? [row(null, '写的', t.needBy)] : [];
    if (raw(t.id) === t) nmemo[t.id] = r;
    return r;
  };
  c.wantBy = t => B.min(c.needsOf(t).map(w => w.by));
  const upComp = (n: Need) => (
    n.upKind === 'sr' ? s.srs[n.upId]?.componentId
      : n.upKind === 'ar' ? s.ars[n.upId]?.componentId
      : n.upKind === 'task' ? T(n.upId)?.componentId
      : null
  );
  // 随这一班，依赖最晚哪天：看板里的按它那个部件的就绪日，看板以外的不进我们的版本，封版前就行
  const depBy = (n: Need, shiftId: Id): Day => (n.upKind === 'out' ? c.shift[shiftId].seal : c.codeBy(shiftId, upComp(n)));
  c.needBy = (n, tid, shiftId) => (
    n.cond === '正式发布'
      ? c.shift[shiftId].release
      : B.min(
        depBy(n, shiftId),
        work(tid)
          .filter(t => n.blockTaskIds.includes(t.id) && OPEN(t) && t.state !== '进行中')
          .map(t => c.latestStart(tid, shiftId, t))
          .map(d => (n.upKind === 'out' ? d : cal.prev(d)))
      )
  );
  c.upTargets = n => {
    const byAr = n.upKind === 'ar' ? new Set((ix.byAr().get(n.upId) || []).flatMap(i => T(i)!.serves)) : null;
    return B.list(s.targets).filter(t =>
      !t.withdrawn && (
        n.upKind === 'rr' ? s.demands[s.contents[t.contentId].demandId]?.rr === n.upId
          : n.upKind === 'sr' ? !!s.srs[n.upId]?.serve.includes(t.id)
          : byAr ? byAr.has(t.id)
          : !!T(n.upId)?.serves.includes(t.id)
      )
    );
  };

  // 旧数据没记 fixIds：合入那天以前做完的当作已含；后来才让这个目标带上修复的不算
  c.unfixed = t => {
    const m = t.merged;
    return !m || t.board || t.released ? [] : work(t.id).filter(k =>
      k.phase === '返修'
      && !(m.fixIds ? m.fixIds.includes(k.id) : k.state === '已完成' && !!k.doneOn && k.doneOn <= m.on && !k.choices?.[t.id])
    );
  };
  c.toPick = tid => (live(s.targets[tid]) ? (ix.fixes().get(tid) || []).map(i => raw(i)!) : [])
    .filter(f => f.state !== '已取消' && (f.choices || OPEN(f)) && !f.serves.includes(tid) && !f.choices?.[tid]);
  c.codeIn = t => !!t.merged && !c.unfixed(t).length;
  const live = c.live = t => !t.withdrawn && !t.released && !t.board;
  const okIn = c.okIn = (t, shiftId, all) => {                 // 按现在的情况，能不能随这一班
    const sh = s.shifts[shiftId], x = c.shift[shiftId];
    if (sh.released || sh.off || t.misses.some(m => m.shiftId === shiftId)) return false;
    if (c.codeIn(t)) return true;                              // 代码已合入：能不能上车只看这个
    if (x.seal < today) return false;
    const late = (k: Task) => {
      const { end } = when(k.id)!;
      return !end || end > dead(shiftId, k);
    };
    if (work(t.id).some(k => OPEN(k) && (all || !guessy(k)) && late(k))) return false;
    return !c.depsOf(t.id).some(n => {
      const r = n.cond === '正式发布' ? relReady(n) : readyOf(n);
      return !!r
        && r > (n.cond === '正式发布' ? x.release : depBy(n, shiftId))
        && (n.cond === '正式发布' || !met(n));
    });
  };
  const relReady = (n: Need) => {
    const on = c.upTargets(n).map(t => {
      const at = t.board ? t.board.shiftId : t.plan;
      return t.released ? t.released.on : at && c.shift[at].release;
    });
    return on.every(Boolean) ? B.max(on) : null;
  };
  const forecast = (t: Target): TargetDates => {
    const list = c.shiftsOf(t.trainId), x: TargetDates = { forecast: null, earliest: null, known: null, guess: null, early: null };
    const at = (id: Id | null) => list.findIndex(k => k.id === id);
    if (t.released) {
      x.forecast = t.released.shiftId;
      return x;
    }
    if (t.board) {
      x.forecast = t.board.shiftId;
      return x;
    }
    if (t.withdrawn) return x;
    const miss = t.misses[t.misses.length - 1], from = Math.max(at(t.plan), miss && miss.nextId ? at(miss.nextId) : -1);
    const pick = (i: number, all: boolean) => {
      const k = list
        .slice(Math.max(0, i))
        .find(k =>
          (k.kind === '常规' || k.id === t.plan || (miss && k.id === miss.nextId))
          && (k.id === t.plan || c.shift[k.id].seal >= today)
          && okIn(t, k.id, all)
        );
      return k ? k.id : null;
    };
    if (t.plan) {
      x.forecast = pick(from, false);
      x.guess = work(t.id).some(c.loose) ? null : pick(from, true);
      const missing = work(t.id).some(guessy) || (!split(t.id) && !t.merged);
      if (!missing && x.forecast === t.plan) {
        const plan = c.shift[t.plan].release;
        const e = list.find(k => c.shift[k.id].release < plan && c.shift[k.id].seal >= today && okIn(t, k.id, true));
        x.early = e ? e.id : null;
      }
    } else if (!work(t.id).some(c.loose)) {
      /* 还有任务没人做的，排不出最早哪一班 */ x.earliest = split(t.id) ? pick(0, true) : null;
      x.known = x.earliest || (split(t.id) && work(t.id).some(k => !guessy(k)) ? pick(0, false) : null);
    }   // known：有的还没估，先按说得准的看
    return x;
  };
  lazy('target', () => {
    if (!root || over.size) return Object.fromEntries(B.list(s.targets).map(t => [t.id, forecast(t)]));
    // 只改了目标：重算这几个，和要等别的需求发布的；别的照原来的，按编号取一样取得到
    const out: Calc['target'] = Object.create(root.target());
    for (const id of new Set([...aims.keys(), ...needs.filter(n => n.cond === '正式发布').flatMap(n => n.downTargetIds)]))
      if (s.targets[id]) out[id] = forecast(s.targets[id]);
    return out;
  });

  /* ---------- 共用工作和依赖：下游要的日子、计划、预计，三个分开比 ---------- */
  const made = new Map<string, DepLink>();
  const link = (from: { need: Need } | { task: Task }, targetId: Id): DepLink => {
    const id = `${'need' in from ? from.need.id : from.task.id}>${targetId}`, had = made.get(id), l = had || newLink(id, targetId, from);
    if (!had) made.set(id, l);
    return l;
  };
  const newLink = (id: string, targetId: Id, from: { need: Need } | { task: Task }): DepLink => {
    const shiftId = s.targets[targetId].plan;
    const L: DepLink = {
      id, targetId,
      kind: 'need' in from ? '依赖' : '共用',
      needId: null,
      taskIds: [],
      by: null, planEnd: null, ready: null,
      done: false, planBad: false, runBad: false, coarse: false,
      lateDays: 0,
      state: '对得上'
    };
    if ('need' in from) {
      const n = from.need, up = c.upTasks(n);
      L.needId = n.id;
      L.taskIds = up.map(k => k.id);
      L.coarse = n.upKind === 'rr';
      if (n.cond === '正式发布') {
        const ts = c.upTargets(n), plans = ts.map(k => k.plan && c.shift[k.plan].release);
        L.done = ts.length > 0 && ts.every(k => k.released);
        L.planEnd = plans.every(Boolean) ? B.max(plans) : null;
        L.ready = relReady(n);
        L.coarse = false;
      } else {
        L.done = met(n);
        L.planEnd = n.upKind === 'out' ? readyOf(n) : up.every(k => k.plan) ? B.max(up.map(k => k.plan && k.plan.end)) : null;
        L.ready = L.done && up.length ? B.max(up.map(k => k.doneOn)) : readyOf(n);
      }
      L.by = shiftId ? c.needBy(n, targetId, shiftId) : null;
    } else {
      const t = from.task;
      L.taskIds = [t.id];
      L.done = t.state === '已完成';
      L.planEnd = t.plan ? t.plan.end : null;
      L.ready = guessy(t) ? null : when(t.id)!.end;
      L.by = (shiftId && c.needsOf(t).find(w => w.targetId === targetId)?.by) || null;
    }
    if (!L.done && L.by) {
      L.planBad = !!L.planEnd && L.planEnd > L.by;
      L.runBad = !!L.ready && L.ready > L.by;
    }
    L.lateDays = L.runBad && L.by && L.ready ? B.daysBetween(L.by, L.ready) : 0;
    L.state = L.done ? '已满足'
      : L.coarse ? '还没说清是哪块'
      : !L.planEnd && !L.ready ? 'need' in from && from.need.upKind === 'out' ? '就绪日期待定' : '对方没安排'
      : !shiftId ? '这里没排期'
      : L.planBad && L.runBad ? '计划和进度都晚'
      : L.planBad ? '对方计划晚'
      : L.runBad ? '按进度晚'
      : '对得上';
    return L;
  };
  // 从哪几条依赖、哪几条任务来的，只要其中几个目标的
  const linksOf = (ns: readonly Need[], ts: readonly Id[], only?: Id): DepLink[] => [
    ...ns.flatMap(n =>
      n.downTargetIds
        .filter(id => (!only || id === only) && s.targets[id] && live(s.targets[id]))
        .map(id => link({ need: n }, id))
    ),
    ...ts.flatMap(i => {
      const t = raw(i)!;
      return t.state !== '已取消' && ['设计', ...DEV].includes(t.phase) && t.serves.length > 1
        ? t.serves.filter(id => (!only || id === only) && live(s.targets[id])).map(id => link({ task: t }, id))
        : [];
    })
  ];
  lazy('links', () => linksOf(needs, ix.tasks.map(idOf)));
  if (fixed) {
    c.linksOfTask = id => linksOf(ix.feeds().get(id) || [], T(id) ? [id] : []).filter(l => l.taskIds.includes(id));
    c.linksOfTarget = id => linksOf(ix.deps().get(id) || [], ix.serving().get(id) || [], id);
  } else {
    c.linksOfTask = id => c.links.filter(l => l.taskIds.includes(id));
    c.linksOfTarget = id => c.links.filter(l => l.targetId === id);
  }
  c.link = id => (id ? c.linksOfTarget(id.slice(id.indexOf('>') + 1)).find(l => l.id === id) : undefined);
  c.must = id => B.min(c.linksOfTask(id).map(l => l.by));       // 所有有效下游里最早的

  /* ---------- 交付进度 ---------- */
  c.contentsOf = did => (ix.contents().get(did) || []).slice();
  c.targetsOf = cid => byTrain(s, ix.targets().get(cid) || []).map(i => s.targets[i]);
  c.demandOf = tid => s.demands[s.contents[s.targets[tid].contentId].demandId];
  c.targetsOfDemand = did => c.contentsOf(did).flatMap(x => c.targetsOf(x.id));
  c.progress = ts => {
    const eff = ts.filter(t => !t.withdrawn), rel = eff.filter(t => t.released);
    const full = eff.length > 0 && rel.length === eff.length;
    const dates = eff.map(t => {
      const at = c.target[t.id].forecast;
      return t.released ? t.released.on : at && c.shift[at].release;
    });
    return {
      total: eff.length,
      released: rel.length,
      unplanned: eff.filter(t => !t.plan && !t.board && !t.released).length,
      withdrawn: ts.length - eff.length,
      full,
      fullOn: full ? B.max(rel.map(t => t.released && t.released.on)) : null,
      allOn: eff.length && dates.every(Boolean) ? B.max(dates) : null
    };
  };
  c.demandProgress = did => {
    const cs = c.contentsOf(did), p = c.progress(c.targetsOfDemand(did)), eff = cs.filter(x => c.targetsOf(x.id).some(t => !t.withdrawn));
    return Object.assign(p, { contents: eff.length, contentsFull: eff.filter(x => c.progress(c.targetsOf(x.id)).full).length });
  };
  // 后面还可能接着改 s 的，当场全算好
  if (!fixed) {
    for (const { id } of B.list(s.people)) all('person', id);
    for (const { id } of B.list(s.groups)) all('group', id);
    void [c.task, c.target, c.links];
  }
  return c;
}

/** 登记过的合入在这一班还算不算数。没排期时登记的，跟着第一次排的那班走 */
export const keepsMerge = (s: State, t: Target, shiftId: Id): boolean => {
  const at = mergeOf(s, t);
  return !!t.merged && (!at || at === shiftId);
};
/** 合入登记的是哪一班；空的是登记时还没定去哪班。旧数据没写，看登记那天以前排在哪班；同一天又登记又换班的分不清先后，按换以前的算 */
export const mergeOf = (s: State, t: Target): Id | null => {
  const m = t.merged;
  if (!m || m.shiftId !== undefined) return m?.shiftId || null;
  const l = t.plans.filter(p => p.shiftId && s.shifts[p.shiftId]?.trainId === t.trainId), at = (l.findLast(p => p.on < m.on) || l[0])?.shiftId || t.plan;
  return t.misses.some(i => i.shiftId === at && i.on <= m.on) ? null : at;
};
/** 换到这一班以后，合入登记和测试还算不算数。先取消排期、再排到别的班次也算换；还是原来那班的都留着。试算和保存用同一份。试算一次开很多班，work 传这个目标自己的任务，不把全部任务扫一遍 */
export const carry = (s: State, t: Target, shiftId: Id, work = B.list(s.tasks)): Pick<Target, 'merged' | 'recheck'> => {
  const same = (id: Id | null | undefined) => (id && s.shifts[id]?.trainId === t.trainId ? id : null),
    from = same(t.plan) || same(t.plans.findLast(p => same(p.shiftId))?.shiftId),
    keep = keepsMerge(s, t, shiftId),
    tests = work.filter(k => k.phase === '测试' && k.startedOn && k.state !== '已取消' && k.serves.includes(t.id)),
    // 还没核实就又换一班的，测试是在更早那班做的
    old = t.recheck && !t.merged && !tests.some(k => k.startedOn! > t.recheck!.on) ? t.recheck.from : null,
    tested = !!from && from !== shiftId && !keep && (!!t.merged || tests.length > 0);
  return { merged: keep ? { ...t.merged!, shiftId } : null, recheck: tested ? { from: old || from!, on: s.today, by: null } : t.recheck };
};
export { OPEN as isOpen };
