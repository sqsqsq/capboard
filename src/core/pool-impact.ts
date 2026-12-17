import type { PoolCapacity } from './pool-capacity.ts';
import type { Snapshot } from '../data/replay.ts';

const change = (previous: number | null, next: number | null): [number | null, number | null] => [
  previous === null ? null : previous / 100, next === null ? null : next / 100,
];

export function poolShortages(capacity: PoolCapacity, state: Snapshot, days: readonly string[]) {
  return days.flatMap((date) => Object.entries(capacity.daily.get(date)?.pools ?? {})
    .filter(([, row]) => row.rem < 0)
    .map(([poolId, row]) => ({ date, poolId, name: state.pools.get(poolId)?.value.name, shortage: -row.rem / 100 })));
}

type Shortage = { date: string; shortage: number; pool?: string; poolId?: string; poolName?: string; name?: string; person?: string };
export function mergePoolShortages(rows: readonly Shortage[], workdays: readonly string[]) {
  const byDay = new Map<string, Shortage[]>();
  for (const row of rows) {
    if (row.person) continue;
    const entries = byDay.get(row.date) ?? [];
    entries.push(row);
    byDay.set(row.date, entries);
  }
  const spans: { pool: string; name: string; from: string; to: string; shortage: number }[] = [];
  let previous = new Map<string, typeof spans[number]>();
  for (const date of workdays) {
    const today = new Map<string, typeof spans[number]>();
    for (const row of byDay.get(date) ?? []) {
      const pool = row.pool ?? row.poolId;
      if (!pool) continue;
      const last = previous.get(pool);
      if (last?.shortage === row.shortage) {
        last.to = date;
        today.set(pool, last);
      } else {
        const span = { pool, name: row.poolName ?? row.name ?? pool, from: date, to: date, shortage: row.shortage };
        spans.push(span);
        today.set(pool, span);
      }
    }
    previous = today;
  }
  return spans;
}

export function comparePools(before: PoolCapacity | undefined, after: PoolCapacity, state: Snapshot, today: string) {
  const zero = { remaining: 0, people: 0 };
  const categoryKeys = ['SE', '开发', '测试'] as const;
  const trains = after.windows.flatMap((row) => {
    const prior = before?.windows.find((line) => line.train === row.train);
    const values = (old = zero as typeof row.categories[string], next = zero as typeof old) => ({
      remaining: change(old.remaining, next.remaining), people: change(old.people, next.people),
    });
    const [se, dev, test] = categoryKeys.map((name) => values(prior?.categories[name], row.categories[name]));
    const pools = Object.entries(row.pools).map(([pool, summary]) => ({ pool, name: state.pools.get(pool)?.value.name, ...values(prior?.pools[pool], summary) }));
    return [se, dev, test, ...pools].some(({ remaining, people }) => remaining[0] !== remaining[1] || people[0] !== people[1])
      ? [{ train: row.train, se, dev, test, pools }] : [];
  });
  const itemTrains = [...after.items].flatMap(([item, next]) => {
    const previous = before?.items.get(item);
    return previous?.train && previous.train !== next.train ? [{ item, from: previous.train, to: next.train ?? null }] : [];
  });
  const newDelays = [...after.items].filter(([id, summary]) => summary.delayed && !before?.items.get(id)?.delayed).map(([id]) => id);
  const prior = new Map(overloads(before, state, today).map((row) => [JSON.stringify([row.date, row.pool, row.person]), row.shortage]));
  // 原来就超载、这次更多的带上原来超几人（was），预览写“超载 1 → 2 人”（W-31）
  const newOverloads = overloads(after, state, today).flatMap((row) => {
    const was = prior.get(JSON.stringify([row.date, row.pool, row.person])) ?? 0;
    return row.shortage > was ? [was ? { ...row, was } : row] : [];
  });
  return { trains, itemTrains, newDelays, newOverloads };
}

export function overloads(capacity: PoolCapacity | undefined, state: Snapshot, from: string, to?: string) {
  const result: { date: string; pool: string; poolName?: string; person?: string; personName?: string; shortage: number; cause: string; assignments: string[]; reasons: string[]; forcedBy: string[] }[] = [];
  const assignments = new Map([...state.items.values()].flatMap(({ value }) => value.assignments ?? []).map((row) => [row.id, row]));
  const forcedBy = (ids: string[]) => [...new Set(ids.flatMap((id) => {
    const row = assignments.get(id);
    return row?.forced && row.forcedBy ? [row.forcedBy] : [];
  }))];
  for (const [date, day] of capacity?.daily ?? []) {
    if (date < from || (to && date > to)) continue;
    const forecast = (id: string) => {
      const row = assignments.get(id);
      return row && capacity?.forecasts.get(row.itemId)?.get(id);
    };
    const reason = (ids: string[]) => ids.some((id) => assignments.get(id)?.forced) ? '硬派'
      : ids.some((id) => forecast(id)?.overdue) ? '超期还占着'
        : ids.some((id) => forecast(id)?.delayedByPredecessor) ? '前一段延期推进来的' : '已有安排';
    for (const [pool, row] of Object.entries(day.pools)) {
      if (row.rem >= 0) continue;
      const ids = [...assignments.values()].filter((row) => row.poolId === pool && forecast(row.id)?.days.includes(date)).map((row) => row.id);
      result.push({ date, pool, poolName: state.pools.get(pool)?.value.name, shortage: -row.rem / 100, cause: reason(ids), assignments: ids,
        reasons: ids.flatMap((id) => assignments.get(id)?.forceReason ? [assignments.get(id)!.forceReason!] : []), forcedBy: forcedBy(ids) });
    }
    for (const [person, row] of Object.entries(day.persons)) {
      const member = state.people.get(person)?.value;
      const currentPool = row.poolId ?? member?.poolId;
      if (!row.occ.length) continue;
      const groups = new Map<string, typeof row.occ>();
      for (const entry of row.occ) {
        const entries = groups.get(entry.poolId) ?? [];
        entries.push(entry);
        groups.set(entry.poolId, entries);
      }
      for (const [pool, entries] of groups) {
        const shortage = entries.reduce((sum, entry) => sum + entry.pct, 0) - (pool === currentPool ? row.cap : 0);
        if (shortage <= 0) continue;
        const ids = entries.map((entry) => entry.src);
        const onLeave = [...state.leaves.values()].some(({ value }) => (value.person === person || value.person === member?.name)
          && value.from <= date && value.to >= date);
        result.push({ date, pool, poolName: state.pools.get(pool)?.value.name, person, personName: member?.name, shortage: shortage / 100,
          cause: onLeave ? '请假和已有安排冲突' : reason(ids), assignments: ids,
          reasons: ids.flatMap((id) => assignments.get(id)?.forceReason ? [assignments.get(id)!.forceReason!] : []), forcedBy: forcedBy(ids) });
      }
    }
  }
  return result;
}

export type PoolImpact = ReturnType<typeof comparePools>;
