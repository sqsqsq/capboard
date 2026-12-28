// 小工具和工作日历。不碰 DOM、不读时钟。
import type { Calendar, Day, Role } from './types.ts';

/** 角色和它们的次序。放在这里是因为各操作文件一载入就要用（字段表里），那时 act.ts 还没执行完 */
export const ROLES: Role[] = ['产品', '开发', 'SE', '测试', 'SE 组长', '测试组长', '开发组长', '测试经理', '开发经理', '管理员'];

export const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
export const list = <T>(o: Record<string, T> | null | undefined): T[] => Object.values(o || {});
export const uniq = <T>(a: readonly T[]): T[] => [...new Set(a)];
/** 能比大小的东西：日子、名字、个数、真假 */
type Rank = string | number | boolean | null | undefined;
/** 部件和版本号连起来写。平台的版本名里常常已经带着部件名，就不再写一遍；只管显示，存的、查的都是版本原文 */
export const verName = (component: string, no: string): string => (
  component && no.toLowerCase().startsWith(component.toLowerCase()) && !/^[\p{L}\p{N}_]/u.test(no.slice(component.length)) ? no : `${component} ${no}`
);
/** 版本号从新到旧：比第一段带点的数字，一段一段按数比，缺的一段算更旧。没有这样一段的排在后面，保持原来的次序。只排次序，不拆不改 */
export const verDesc = (a: string, b: string): number => {
  const [x, y] = [a, b].map(no => /\d+(?:\.\d+)+/.exec(no)?.[0].split('.').map(n => n.replace(/^0+(?=\d)/, '')));
  if (!x || !y) return x ? -1 : y ? 1 : 0;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const [p, q] = [x[i], y[i]];
    if (p === q) continue;
    if (p === undefined || q === undefined) return p === undefined ? 1 : -1;
    return p.length === q.length ? (p < q ? 1 : -1) : q.length - p.length;   // 位数再多也不丢精度
  }
  return 0;
};
/** k 是字段名，或者怎么算 */
export const by = <T>(k: keyof T | ((x: T) => Rank), desc?: boolean) => (a: T, b: T): number => {
  const f = typeof k === 'function' ? k : (x: T) => x[k];
  const x = f(a) as string, y = f(b) as string;                    // 比大小照 JS 的规矩来，只是要给编译器一个能比的类型
  return (x < y ? -1 : x > y ? 1 : 0) * (desc ? -1 : 1);
};
/** 按键取表里的值；没有的是 undefined。键是外面来的也不会取到 constructor 这类 */
export const pick = <T>(m: Record<string, T>, k: string | null | undefined): T | undefined => (
  k !== null && k !== undefined && Object.hasOwn(m, k) ? m[k] : undefined
);
/** 每个 k 只算一次，存着；k 没人用了，算好的跟着丢掉 */
export const memo = <K extends object, V>(make: (k: K) => V) => {
  const m = new WeakMap<K, { v: V }>();
  return (k: K): V => {
    let hit = m.get(k);
    if (!hit) m.set(k, hit = { v: make(k) });
    return hit.v;
  };
};
/** 表里没有就先放一个进去 */
export const ensure = <K, V>(m: Map<K, V>, k: K, make: () => V): V => {
  const v = m.get(k) ?? make();
  m.set(k, v);
  return v;
};
export const sum = <T>(a: readonly T[], f?: (x: T) => number): number => a.reduce((n, x) => n + (f ? f(x) : x as number), 0);
/** 是不是 min 到 max 之间的数，两头都算 */
export const isNum = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && v >= min && v <= max;
export const num = (n: number): string => String(Math.round(n * 10) / 10);

const DAY = 86400000;
const ms = (d: Day) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const iso = (t: number): Day => new Date(t).toISOString().slice(0, 10);
export const addDays = (d: Day, n: number): Day => iso(ms(d) + n * DAY);
export const daysBetween = (a: Day, b: Day): number => Math.round((ms(b) - ms(a)) / DAY);
export const weekday = (d: Day): number => new Date(ms(d)).getUTCDay();
export const ymd = (y: number, m: number, d: number): Day => iso(Date.UTC(y, m - 1, d));
export const monthEnd = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const isDate = (d: unknown): d is Day => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(ms(d)) && iso(ms(d)) === d;
type Maybe = Day | null | undefined | false | '';
type Maybes = (Maybe | readonly Maybe[])[];
const days = (a: Maybes) => a.flat().filter(Boolean) as Day[];
/** 最晚的一天。空的不算，全空是 null；第一个一定有的话，结果也一定有 */
export function max(first: Day, ...a: Maybes): Day;
export function max(...a: Maybes): Day | null;
export function max(...a: Maybes): Day | null {
  const x = days(a);
  return x.length ? x.reduce((p, q) => (q > p ? q : p)) : null;
}
/** 最早的一天，规矩同上 */
export function min(first: Day, ...a: Maybes): Day;
export function min(...a: Maybes): Day | null;
export function min(...a: Maybes): Day | null {
  const x = days(a);
  return x.length ? x.reduce((p, q) => (q < p ? q : p)) : null;
}

export interface Cal {
  isWork(d: Day): boolean;
  /** 节假日名，或者单独改过的那天的名字 */
  name(d: Day): string;
  /** 当天或之前最近的工作日 */
  upto(d: Day): Day;
  /** 当天或之后最近的工作日 */
  from(d: Day): Day;
  /** 之后的第一个工作日 */
  next(d: Day): Day;
  /** 之前的最后一个工作日 */
  prev(d: Day): Day;
  add(d: Day, n: number): Day;
  range(a: Maybe, b: Maybe): Day[];
  /** 两头都算 */
  count(a: Day, b: Day): number;
  /** b 比 a 晚几个工作日 */
  gap(a: Day, b: Day): number;
}

/** 日历文件只管 range 那一段。前后各多算一年（按周末算）：往回看历史、发布日排到来年时还有日子可用 */
const MORE = 365;
const cache = new Map<string, Cal>();
/** 工作日历：一次算好，查和加减都是下标运算 */
export function cal(calendar: Calendar): Cal {
  const { holidays, workWeekends, edits, range } = calendar, key = JSON.stringify([range, holidays, workWeekends, edits]);
  const had = cache.get(key);
  if (had) return had;
  const FROM = addDays(range.from, -MORE), TO = addDays(range.to, MORE), off: Record<Day, string> = {}, on = new Set(workWeekends);
  for (const h of holidays) for (let d = h.from; d <= h.to; d = addDays(d, 1)) off[d] = h.name;
  const isWork = (d: Day) => {
    const e = edits[d];
    if (e) return e.work;
    if (on.has(d)) return true;
    const w = weekday(d);
    return !off[d] && w !== 0 && w !== 6;
  };
  const days: Day[] = [], index: Record<Day, number> = {};
  for (let d = FROM; d <= TO; d = addDays(d, 1)) {
    if (isWork(d)) days.push(d);
    index[d] = days.length - 1;
  }
  const at = (d: Day) => index[d] ?? (d < FROM ? -1 : days.length - 1);   // 不晚于这天的最后一个工作日的下标
  const clamp = (i: number) => days[Math.max(0, Math.min(days.length - 1, i))];
  const work = (d: Day) => days[at(d)] === d;
  const made: Cal = {
    isWork: work,
    name: (d) => (edits[d] || {}).name || (on.has(d) ? '调休上班' : off[d] || ''),
    upto: (d) => clamp(at(d)),
    from: (d) => (work(d) ? d : clamp(at(d) + 1)),
    next: (d) => clamp(at(d) + 1),
    prev: (d) => clamp(work(d) ? at(d) - 1 : at(d)),
    add: (d, n) => clamp((n >= 0 ? at(made.from(d)) : at(made.upto(d))) + n),
    range: (a, b) => (a && b && a <= b ? days.slice(work(a) ? at(a) : at(a) + 1, at(b) + 1) : []),
    count: (a, b) => (a <= b ? made.range(a, b).length : 0),
    gap: (a, b) => (a <= b ? at(b) - at(a) : -(at(a) - at(b))),
  };
  cache.set(key, made);
  return made;
}
