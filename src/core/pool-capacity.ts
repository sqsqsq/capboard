import { boardingRows, forecastsFor, itemSummary, missedCandidate } from './assignment-forecast.ts';
import { departingTrains, previousCivilDay, trainWindows, type CalendarResult } from './calendar.ts';
import { categories, memberCap, poolCap } from './pools.ts';
import { largestRemainder, splitDays, toHundredths } from './quantities.ts';
import type { DateString, PoolCategory, WorkPool } from './model.ts';
import type { Snapshot } from '../data/replay.ts';

export interface FrozenCapacity {
  persons: Record<string, { cap: number; poolId?: string; unavailable?: boolean; occ: { src: string; pct: number; poolId: string }[] }>;
  pools: Record<string, { cap: number; occ: number; rem: number; overdue: number }>;
  sources?: Record<string, { id: string; name: string; amount: number; unassigned?: number; itemId?: string }[]>;
}

export function poolCapacity(state: Snapshot, calendar: CalendarResult, today: DateString,
  through = calendar.workdays.range.to, omit: ReadonlySet<string> = new Set(),
) {
  const wd = calendar.workdays;
  const pools = [...state.pools.values()].map(({ value }) => value);
  const people = [...state.people.values()].map(({ value }) => value);
  const leaves = [...state.leaves.values()].map(({ value }) => value);
  const daily = new Map<DateString, FrozenCapacity>();
  const forecasts = new Map([...state.items.values()].map(({ value }) => [value.id, forecastsFor(value, calendar, today)]));
  const items = new Map([...state.items.values()].map(({ value }) => [value.id,
    itemSummary(value, forecasts.get(value.id)!, value.boardedTrain
      ? state.reports.get(value.boardedTrain)?.payload.releasedOn as string | undefined : undefined, missedCandidate(calendar, state.boarding.get(value.id)))]));
  const attendance = new Map<string, Map<DateString, number>>();
  for (const pool of pools) attendance.set(pool.id, new Map(wd.days.map((date) => [date, poolCap(pool, date, people, leaves)])));
  const capacityAt = (poolId: string, date: DateString) => attendance.get(poolId)?.get(date) ?? 0;
  for (const date of wd.between(today, through)) {
    const row: FrozenCapacity = { persons: Object.create(null), pools: Object.create(null), sources: Object.create(null) };
    for (const person of people) {
      row.persons[person.id] = { cap: memberCap(person, date, leaves), poolId: person.poolId, occ: [] };
      if (leaves.some((leave) => (leave.person === person.id || leave.person === person.name) && leave.from <= date && date <= leave.to)) row.persons[person.id].unavailable = true;
    }
    for (const pool of pools) {
      const cap = capacityAt(pool.id, date);
      row.pools[pool.id] = { cap, occ: 0, rem: cap, overdue: 0 };
    }
    daily.set(date, row);
  }
  function occupy(date: DateString, poolId: string, source: NonNullable<FrozenCapacity['sources']>[string][number], overdue = false) {
    const day = daily.get(date);
    const pool = day?.pools[poolId];
    if (!pool) return;
    pool.occ += source.amount;
    pool.rem -= source.amount;
    if (overdue) pool.overdue += 1;
    if (source.amount) (day!.sources![poolId] ??= []).push(source);
  }
  for (const [itemId, { value: item }] of state.items) {
    const itemForecasts = forecasts.get(itemId)!;
    for (const row of item.assignments ?? []) {
      if (omit.has(row.id)) continue;
      const forecast = itemForecasts.get(row.id);
      if (!forecast || !row.poolId) continue;
      for (const date of forecast.days) {
        occupy(date, row.poolId, { id: row.id, name: `${item.name} · ${row.phase}`, itemId,
          amount: (row.people ?? 0) * row.pct, unassigned: ((row.people ?? 0) - (row.named?.length ?? 0)) * row.pct }, forecast.overdue);
        for (const person of row.named ?? []) daily.get(date)?.persons[person]?.occ.push({ src: row.id, pct: row.pct, poolId: row.poolId });
      }
    }
  }

  const buffer = new Map<string, number>();
  for (const { value } of state.bufferUses) {
    if (!value.poolId) continue;
    for (const date of wd.between(value.from, value.to)) {
      const key = `${value.poolId}:${date}`;
      buffer.set(key, (buffer.get(key) ?? 0) + (toHundredths(value.people) ?? 0));
    }
  }
  for (const { value } of state.parallel.values()) {
    const dates = wd.between(value.from, value.to);
    if (value.personId) {
      const person = state.people.get(value.personId)?.value;
      const pct = value.pct ?? 0;
      if (!person?.poolId) continue;
      for (const date of dates) {
        occupy(date, person.poolId, { id: value.id, name: value.name ?? value.type, amount: pct, unassigned: 0 });
        daily.get(date)?.persons[person.id]?.occ.push({ src: value.id, pct, poolId: person.poolId });
      }
    } else if (value.poolId) {
      const portions = splitDays(value.personDays, dates.length);
      dates.forEach((date, index) => {
        const key = `${value.poolId}:${date}`;
        const used = value.type === '缓冲' ? Math.min(portions[index], buffer.get(key) ?? 0) : 0;
        if (used) buffer.set(key, buffer.get(key)! - used);
        occupy(date, value.poolId!, { id: value.id, name: value.name ?? value.type, amount: portions[index] - used });
      });
    }
  }

  const shared: { train: string; category: PoolCategory; budget: number; totals: Record<string, number>; unallocated: number; charged: number }[] = [];
  for (const train of departingTrains(calendar)) {
    const params = state.trainParams.get(train.train)?.value;
    const allocation = (category: PoolCategory, budget: number, days: DateString[], manual: Record<string, number> = {}) => {
      if (!days.length) return;
      const candidates = pools.filter((pool) => pool.category === category)
        .map((pool) => ({ id: pool.id, weight: days.reduce((sum, date) => sum + capacityAt(pool.id, date), 0) }))
        .filter(({ weight }) => weight > 0);
      const weights = new Map<string, number>();
      for (const { value: item } of state.items.values()) {
        if (!item.withTrain || item.decision !== '已接纳' || item.committedTrain !== train.train) continue;
        for (const row of boardingRows(item)) {
          if (row.confirmed && row.phase === category && row.poolId) {
            weights.set(row.poolId, (weights.get(row.poolId) ?? 0) + (row.personDays ?? 0));
          }
        }
      }
      const totals: Record<string, number> = {};
      const automatic = candidates.filter(({ id }) => {
        if (!budget || !Object.hasOwn(manual, id)) return true;
        totals[id] = manual[id];
        return false;
      });
      const explicit = Object.values(totals).reduce((a, b) => a + b, 0);
      const parts = automatic.map(({ id }) => weights.get(id) ?? 0);
      const apportioned = largestRemainder(Math.max(0, budget - explicit), parts.some(Boolean) ? parts : automatic.map(({ weight }) => weight));
      automatic.forEach(({ id }, i) => { totals[id] = apportioned[i]; });
      for (const [id, amount] of Object.entries(totals)) {
        const portions = splitDays(amount, days.length);
        const label = category === '测试' ? '全量测试' : '开发修问题';
        days.forEach((date, i) => occupy(date, id, { id: `${train.train}-${label}`, name: `${train.train} ${label}`, amount: portions[i] }));
      }
      shared.push({ train: train.train, category, budget, totals, unallocated: candidates.length ? 0 : budget,
        charged: Object.values(totals).reduce((a, b) => a + b, 0) });
    };
    allocation('测试', params?.fullTestPersonDays ?? toHundredths(train.params.fullTestPersonDays) ?? 0, train.fullTestDays, params?.fullTestShares);
    if (train.fullTestDays.length) allocation('开发', params?.devFixPersonDays ?? 0,
      wd.between(train.fullTestDays[0], previousCivilDay(train.release)), params?.devFixShares);
  }

  const windows = through < wd.range.to ? [] : trainWindows(calendar, today).map(({ train, days }) => {
    const testSkip = new Set(departingTrains(calendar).findLast((previous) => previous.seal < train.seal)?.fullTestDays ?? []);
    function totals(poolIds: string[], skip: ReadonlySet<string>) {
      const remaining = (day: string) => poolIds.reduce((sum, id) => sum + (daily.get(day)?.pools[id]?.rem ?? 0), 0);
      const total = days.reduce((sum, day) => sum + poolIds.reduce((cap, id) => cap + capacityAt(id, day), 0), 0);
      const some = days.filter((day) => !skip.has(day));
      return { capacity: total, remaining: days.reduce((sum, day) => sum + remaining(day), 0),
        people: some.length ? Math.min(...some.map(remaining)) : null };
    }
    const summary = Object.fromEntries(categories.map((category) => [category,
      totals(pools.filter((pool) => pool.category === category).map(({ id }) => id), category === '测试' ? testSkip : new Set())]));
    return { train: train.train, days, categories: summary, pools: Object.fromEntries(pools.map((pool) => {
      const skip = pool.category === '测试' ? testSkip : new Set<string>();
      const availability = days.filter((day) => !skip.has(day));
      const alwaysFree = pool.source === '按成员' && availability.length ? people.filter((person) => person.poolId === pool.id
        && availability.every((date) => {
          const record = daily.get(date)?.persons[person.id];
          return record && record.cap - record.occ.reduce((sum, source) => sum + source.pct, 0) >= 100;
        })).map((person) => person.name) : [];
      return [pool.id, { ...totals([pool.id], skip), alwaysFree,
        shortageDays: days.filter((date) => (daily.get(date)?.pools[pool.id]?.rem ?? 0) < 0).length }];
    })) };
  });
  const freeSoon = people.flatMap((person) => {
    if (!person.poolId || state.pools.get(person.poolId)?.value.source !== '按成员') return [];
    const recent = [...forecasts].flatMap(([itemId, rows]) => (state.items.get(itemId)?.value.assignments ?? [])
      .filter((assignment) => assignment.named?.includes(person.id)).map((assignment) => ({ itemId, day: rows.get(assignment.id)?.days.at(-1) })))
      .filter((row) => row.day).sort((a, b) => b.day!.localeCompare(a.day!))[0];
    const from = recent?.day && wd.next(recent.day);
    const limit = wd.between(today, wd.range.to).slice(0, 10).at(-1);
    if (!from || !limit || from > limit || memberCap(person, from, leaves) < (person.pct ?? 100)) return [];
    const record = daily.get(from)?.persons[person.id];
    return record && record.occ.length === 0 ? [{ id: person.id, name: person.name, from, item: state.items.get(recent.itemId)?.value.name }] : [];
  });
  return { daily, forecasts, items, windows, shared, freeSoon };
}

export type PoolCapacity = ReturnType<typeof poolCapacity>;

/**
 * 空和零（7.18 节，D-175）：只加判断，上面的算法不改。days 是窗口里的工作日（7.4 节）。
 * kind：no-pools 一个池都没有（含待确认池）；pending-only 只有待确认池；missing 缺开发或测试一类（待确认池不算，SE 不要求）；
 * no-capacity 有“没有产能”的池（窗口里产能、占用都是 0）；null 照常。超载、排满照旧由已有的数判断。
 * noCapacity 是“没有产能”的池；zeroCapacity 是产能都是 0 但已有占用的池（照算超载，不写“没有产能”）。
 * enoughAllowed：空和零这边允许写“人手够”（每一类至少有一个有产能的池，也没有“没有产能”的池）；还要没有池超载、没有排满的日子才写。
 */
export function zeroState(pools: readonly WorkPool[], daily: PoolCapacity['daily'], days: readonly DateString[]) {
  const counted = pools.filter((pool) => !pool.pending);
  const missing = (['开发', '测试'] as const).filter((category) => !counted.some((pool) => pool.category === category));
  const none = (pool: WorkPool, key: 'cap' | 'occ') => days.every((date) => !daily.get(date)?.pools[pool.id]?.[key]);
  const zero = days.length ? counted.filter((pool) => none(pool, 'cap')) : [];
  const noCapacity = zero.filter((pool) => none(pool, 'occ')).map(({ id }) => id);
  const zeroCapacity = zero.filter(({ id }) => !noCapacity.includes(id)).map(({ id }) => id);
  const staffed = (category: PoolCategory) => counted.some((pool) => pool.category === category && !zero.includes(pool));
  const kind = !pools.length ? 'no-pools' as const : !counted.length ? 'pending-only' as const : missing.length ? 'missing' as const
    : noCapacity.length ? 'no-capacity' as const : null;
  return { kind, missing, noCapacity, zeroCapacity, enoughAllowed: !missing.length && !noCapacity.length && staffed('开发') && staffed('测试') };
}
