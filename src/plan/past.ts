// 更正过去每天的人力记录。只换记录里的几行，换之前的留在 was 里；改回原样的，和没更正过一模一样。
// 都是纯函数：以当天的记录为底，不看今天的名单、分工和任务。
import * as B from './base.ts';
import type { Day, FrozenDay, FrozenItem, FrozenPool, FrozenRow, Id, Past } from './types.ts';

/** 一天更正以后的样子，和被换掉的几行 */
export interface DayFix { data: FrozenDay; replaced: FrozenDay }
export type Edits = Record<Day, DayFix>;
type Row = FrozenRow | FrozenPool;

/** 那天没有他的记录 */
export const NOBODY: FrozenRow = { used: 0, cap: 0, leave: '', items: [] };
const NO_POOL: FrozenPool = { used: 0, cap: 0 };
const byKey = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]) => (a < b ? -1 : 1);
const bare = <T extends Row>({ was: _, ...row }: T) => row as Omit<T, 'was'>;
/** 先后不同、写着 0 的都不算变了 */
const flat = (row: Row): string => {
  const { used, cap, items = [], leave = '', share = {}, home = {}, own = null } = row as FrozenRow & FrozenPool, some = (m: Record<Id, number>) => Object.entries(m).filter(([, n]) => n).sort(byKey);
  return JSON.stringify([used, cap, leave, own, [...items].sort(byKey as never), some(share), some(home)]);
};

/** 换上这几行。没变的不动，都没变就是 null：同一次更正办两遍，第二遍什么都不会发生 */
export function amend(day: FrozenDay, people: FrozenDay['people'], groups: FrozenDay['groups']): DayFix | null {
  const swap = <T extends Row>(all: Record<Id, T>, to: Record<Id, T>, none: T): Record<Id, T> => Object.fromEntries(Object.entries(to).flatMap(([id, row]) => {
    const had = all[id] ?? none, was = (had.was ?? bare(had)) as T;
    return flat(had) === flat(row) ? [] : [[id, flat(was) === flat(row) ? was : { ...bare(row), was } as T]];
  }));
  const p = swap(day.people, people, NOBODY), g = swap(day.groups, groups, NO_POOL);
  if (!Object.keys(p).length && !Object.keys(g).length) return null;
  const old = <T>(all: Record<Id, T>, ids: object) => Object.fromEntries(Object.keys(ids).flatMap((id) => (all[id] ? [[id, all[id]]] : [])));
  return {
    data: { ...day, people: { ...day.people, ...p }, groups: { ...day.groups, ...g } },
    replaced: { v: 2, people: old(day.people, p), groups: old(day.groups, g) }
  };
}

const counted = (day: FrozenDay, g: Id) => day.groups[g]?.own !== undefined;
/** 名单组的可用里，这个人占多少：分给这个组的，减去被别处用掉的，加上超出约定、本人还有空的（和 calc 的 gday 一样） */
const partsOf = (row: FrozenRow, share: Record<Id, number>): Map<Id, number> => new Map(
  B.uniq([...Object.keys(share), ...row.items.flatMap(([, , g]) => g ?? [])]).map((g) => {
    const mine = Math.min(row.cap, share[g] || 0), own = B.sum(row.items, ([, n, at]) => (at === g ? n : 0)), more = own - mine;
    return [g, mine + (more > 0 ? Math.max(0, more - Math.max(0, row.used - row.cap)) : -Math.max(0, -more - Math.max(0, row.cap - row.used)))];
  })
);
/** 这几个人的记录换了以后，各组的可用加减多少。`share` 给那天没记分配的旧记录用 */
export function capMoves(day: FrozenDay, people: FrozenDay['people'], share: (id: Id) => Record<Id, number> = () => ({})): Map<Id, number> {
  const out = new Map<Id, number>();
  for (const [id, next] of Object.entries(people)) {
    const had = day.people[id] ?? NOBODY, a = partsOf(had, had.share ?? share(id)), b = partsOf(next, next.share ?? share(id));
    for (const g of new Set([...a.keys(), ...b.keys()])) {
      const n = (b.get(g) || 0) - (a.get(g) || 0);
      if (n && day.groups[g] && !counted(day, g)) out.set(g, (out.get(g) || 0) + n);
    }
  }
  return out;
}

/** 换了几个人的，组里的合计跟着变。按人数的组，各项工作也记在组上 */
function withPools(day: FrozenDay, people: FrozenDay['people']): DayFix | null {
  const groups: FrozenDay['groups'] = {}, at = (g: Id) => (groups[g] ??= structuredClone(day.groups[g] ?? NO_POOL));
  const move = ([key, n, g, real]: FrozenItem, sign: 1 | -1) => {
    if (!g) return;
    const pool = at(g);
    pool.used += sign * n;
    if (!counted(day, g)) return;
    const items = pool.items ??= [], i = items.findIndex(([k]) => k === key), sum = (items[i]?.[1] ?? 0) + sign * n;
    if (sum <= 0) items.splice(i, i < 0 ? 0 : 1);
    else if (i < 0) items.push([key, sum, g, real]);
    else items[i] = [key, sum, g, sign > 0 ? real : items[i][3]];
  };
  for (const [id, next] of Object.entries(people)) {
    const had = day.people[id] ?? NOBODY, was = new Map(had.items.map((i) => [i[0], i])), now = new Map(next.items.map((i) => [i[0], i]));
    for (const key of new Set([...was.keys(), ...now.keys()])) {
      const a = was.get(key), b = now.get(key);
      if (JSON.stringify(a) === JSON.stringify(b)) continue;
      if (a) move(a, -1);
      if (b) move(b, 1);
    }
  }
  for (const [g, n] of capMoves(day, people)) at(g).cap += n;
  return amend(day, people, groups);
}

/* ---------- 更正历史安排 ---------- */

/** 投入：各组分多少；请假：补登记；在岗：撤销请假、补登记在岗；离岗：那时已经不在职 */
export type PlanWhat = '投入' | '请假' | '在岗' | '离岗';
export interface PlanAsk { what: PlanWhat; /** 各组每天的投入，写全 */ shares?: Record<Id, number> | null; /** 在岗时每天的上限，没给就照邻近的记录 */ max?: number | null }

/** 离这天最近、有上限的那天是多少 */
export const capNear = (past: Past, id: Id, day: Day): number => {
  const on = Object.keys(past).sort().filter((d) => past[d].people[id]?.cap), at = on.findLast((d) => d <= day) ?? on[0];
  return at ? past[at].people[id].cap : 0;
};
const planned = ({ was, ...row }: FrozenRow, { what, shares }: PlanAsk, max: number): FrozenRow => {
  const { share: had, ...rest } = row, to = shares ? Object.fromEntries(Object.entries(shares).filter(([, n]) => n > 0)) : had ?? was?.share;
  if (what === '离岗') return { ...rest, cap: 0, leave: '' };
  return { ...rest, ...to ? { share: to } : {}, cap: what === '请假' ? 0 : what === '在岗' ? max : row.cap, leave: what === '请假' ? '请假' : what === '在岗' ? '' : row.leave };
};
/** 逐日换掉这几个人的约定和请假。记着的投入不动 */
export function editPlan(past: Past, days: readonly Day[], ids: readonly Id[], ask: PlanAsk): Edits {
  const near = new Map(ask.what === '在岗' ? ids.map((id) => [id, ask.max || capNear(past, id, days[0])]) : []);
  return each(past, days, (day) => withPools(day, Object.fromEntries(ids.map((id) => [id, planned(day.people[id] ?? NOBODY, ask, near.get(id) ?? 0)]))));
}
/** 按人数的组，那几天实际是几个人 */
export const editPool = (past: Past, days: readonly Day[], groupId: Id, count: number): Edits => each(past, days, (day) => {
  const row = day.groups[groupId];
  return row?.own === undefined ? null : amend(day, {}, { [groupId]: { ...row, own: count * 100, cap: row.cap + count * 100 - row.own } });
});

/* ---------- 更正实际投入 ---------- */

/** 一项工作改成什么。没给的不变；投入是 0 就是没做过。all：这几天每天都记，不只是原来记着的那几天 */
export interface RealAsk { key: string; groupId?: Id | null; ratio?: number | null; all?: boolean | null }
export const editReal = (past: Past, days: readonly Day[], ids: readonly Id[], rows: (id: Id) => readonly RealAsk[]): Edits => each(past, days, (day) => withPools(day, Object.fromEntries(ids.map((id) => {
  const { was: _, ...had } = day.people[id] ?? NOBODY, items = [...had.items];
  for (const { key, groupId, ratio, all } of rows(id)) {
    const i = items.findIndex(([k]) => k === key), old = items[i], n = ratio ?? old?.[1] ?? 0;
    if (!old && !all) continue;
    if (n <= 0) items.splice(i, i < 0 ? 0 : 1);
    // 写了数就是核实过、确实做了的；只改归属的，做没做照原来
    else items.splice(i < 0 ? items.length : i, 1, [key, n, groupId ?? old?.[2] ?? null, ratio == null ? old?.[3] ?? 1 : 1]);
  }
  return [id, { ...had, used: had.used + B.sum(items, ([, n]) => n) - B.sum(had.items, ([, n]) => n), items }];
}))));

const each = (past: Past, days: readonly Day[], f: (day: FrozenDay) => DayFix | null): Edits => Object.fromEntries(days.flatMap((d) => {
  const fix = past[d] && f(past[d]);
  return fix ? [[d, fix]] : [];
}));

/** 这次更正动到了哪几个组：分配、可用、工作归属有变化的 */
export function groupsHit(edits: Edits, past: Past): Id[] {
  const out = new Set<Id>();
  for (const [d, { data, replaced }] of Object.entries(edits)) {
    for (const [id, had] of Object.entries(replaced.groups)) if (had.own !== data.groups[id].own) out.add(id);
    for (const id of Object.keys(data.people)) {
      const a = past[d].people[id] ?? NOBODY, b = data.people[id];
      if (a === b) continue;
      const all = a.cap !== b.cap || a.leave !== b.leave;
      for (const g of [...Object.keys(a.share ?? {}), ...Object.keys(b.share ?? {})]) if (all || (a.share?.[g] || 0) !== (b.share?.[g] || 0)) out.add(g);
      const text = (i: FrozenItem) => JSON.stringify(i), was = new Set(a.items.map(text)), now = new Set(b.items.map(text));
      for (const i of [...a.items.filter((x) => !now.has(text(x))), ...b.items.filter((x) => !was.has(text(x)))]) if (i[2]) out.add(i[2]);
    }
  }
  return [...out];
}
