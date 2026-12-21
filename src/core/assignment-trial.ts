import { daysNeeded, maxDate, predecessors, stages } from './assignment-forecast.ts';
import { departingTrains, OUTSIDE_CALENDAR, type CalendarResult } from './calendar.ts';
import type { Assignment, Item } from './model.ts';
import type { PoolCapacity } from './pool-capacity.ts';
import { splitDays, toHundredths } from './quantities.ts';
import type { Snapshot } from '../data/replay.ts';
import { onDays } from './wording.ts';
import { dayText } from './audit.ts';

type Dates = { from: string; to: string; dates: string[] };
type Placement = Dates & { id: string; candidates: string[]; train?: string; margin?: number };
type Problems = { id: string; message: string }[];

export function trialAssignments(input: {
  item: Item; rows: Assignment[]; pinned: Assignment[]; state: Snapshot; calendar: CalendarResult; today: string;
  base: PoolCapacity; force?: boolean; useBuffer?: boolean; earliestByRow?: ReadonlyMap<string, string>;
  fixed?: ReadonlySet<string>; carried?: ReadonlySet<string>;
}) {
  const { item, rows, pinned, state, calendar, today, base, force, useBuffer } = input;
  const wd = calendar.workdays;
  const trains = departingTrains(calendar);
  const local: Placement[] = [];
  const placed = new Map<string, Dates>();
  const problems: Problems = [];
  const reasons = new Set<string>();
  const all = [...rows, ...pinned];
  const selected = rows.filter((row) => row.confirmed);
  const pinnedIds = new Set(pinned.map(({ id }) => id));
  const support = selected.filter((row) => row.phase === '配合测试');
  const remaining = selected.filter((row) => row.phase !== '配合测试');
  const buffer = new Map<string, number>();
  const used = new Map<string, number>();
  if (useBuffer) {
    for (const { value } of state.parallel.values()) {
      if (value.type !== '缓冲' || !value.poolId) continue;
      const dates = wd.between(value.from, value.to);
      const pieces = splitDays(value.personDays, dates.length);
      dates.forEach((day, index) => {
        const key = `${value.poolId}:${day}`;
        buffer.set(key, (buffer.get(key) ?? 0) + pieces[index]);
      });
    }
    for (const { value } of state.bufferUses) {
      for (const day of wd.between(value.from, value.to)) {
        const key = `${value.poolId}:${day}`;
        buffer.set(key, Math.max(0, (buffer.get(key) ?? 0) - (toHundredths(value.people) ?? 0)));
      }
    }
  }

  function span(from: string, to: string, dates = wd.between(from, to)): Dates {
    return { from, to, dates };
  }
  function pinnedDates(id: string): Dates | undefined {
    if (!pinnedIds.has(id)) return undefined;
    const prior = base.forecasts.get(item.id)?.get(id);
    const end = prior?.finished ? prior.finishedOn : prior?.to;
    return prior?.from && end ? span(prior.from, end, prior.days) : undefined;
  }
  function supportDates(row: Assignment, placements: ReadonlyMap<string, Dates>): Dates | undefined {
    const dates = (row.follows ?? []).flatMap((key) => {
      const follow = placements.get(key) ?? pinnedDates(key);
      return follow ? follow.dates : [];
    });
    const sorted = [...new Set(dates)].sort();
    if (!sorted.length) return undefined;
    const from = sorted[0];
    const last = typeof row.span === 'number' ? wd.nth(from, row.span) : undefined;
    const limited = last ? sorted.filter((day) => day <= last) : sorted;
    return span(from, limited.at(-1)!, limited);
  }
  function withSupport(placements: ReadonlyMap<string, Dates>) {
    const result = new Map(placements);
    for (const row of support) {
      const dates = supportDates(row, placements);
      if (dates) result.set(row.id, dates);
    }
    return result;
  }
  function personRemaining(day: string, id: string) {
    const person = base.daily.get(day)?.persons[id];
    return person ? person.cap - person.occ.reduce((sum, occ) => sum + occ.pct, 0) : 0;
  }
  function check(placements: ReadonlyMap<string, Dates>, excludedForCandidates?: string) {
    const byDay = new Map<string, Map<string, Assignment[]>>();
    for (const row of selected) {
      if (!row.poolId || row.id === excludedForCandidates) continue;
      for (const day of placements.get(row.id)?.dates ?? []) {
        if (day < today) continue;
        const byPool = byDay.get(day) ?? new Map<string, Assignment[]>();
        const evaluated = byPool.get(row.poolId) ?? [];
        evaluated.push(row);
        byPool.set(row.poolId, evaluated);
        byDay.set(day, byPool);
      }
    }
    const bufferConsumed = new Map<string, number>();
    for (const [day, byPool] of [...byDay].sort(([first], [second]) => first.localeCompare(second))) {
      for (const [poolId, entries] of byPool) {
        const submitted = entries.filter((row) => !input.carried?.has(row.id));
        if (!submitted.length) continue;
        const pool = state.pools.get(poolId)?.value;
        const left = base.daily.get(day)?.pools[poolId]?.rem ?? 0;
        const need = entries.reduce((sum, row) => sum + (row.people ?? 0) * row.pct, 0);
        const key = `${poolId}:${day}`;
        const available = left + (buffer.get(key) ?? 0);
        if (available < need) return { message: `${dayText(day)}${pool?.name ?? poolId}还可安排 ${available / 100} 人，要 ${need / 100} 人`, bufferConsumed };
        if (need > left) bufferConsumed.set(key, need - left);
        if (pool?.source !== '按成员') continue;
        const named = new Map<string, number>();
        const seats: number[] = [];
        for (const row of entries) {
          for (const id of row.named ?? []) named.set(id, (named.get(id) ?? 0) + row.pct);
          for (let seat = row.named?.length ?? 0; seat < (row.people ?? 0); seat++) seats.push(row.pct);
        }
        for (const [id, pct] of named) {
          if (!submitted.some((row) => row.named?.includes(id))) continue;
          const cap = personRemaining(day, id);
          if (cap < pct) return { message: `${dayText(day)}${state.people.get(id)?.value.name ?? id} 还有 ${cap}%，要 ${pct}%`, bufferConsumed };
        }
        seats.sort((a, b) => b - a);
        const candidates = [...state.people.values()].filter(({ value }) => value.poolId === poolId && !named.has(value.id))
          .map(({ value }) => personRemaining(day, value.id)).sort((a, b) => b - a);
        if (seats.some((seat, index) => (candidates[index] ?? 0) < seat)) {
          return { message: `${onDays(pool.name, dayText(day))}符合比例要求的人数不够`, bufferConsumed };
        }
      }
    }
    return { message: undefined, bufferConsumed };
  }

  while (remaining.length) {
    const waiting = new Set(remaining.map(({ id }) => id));
    const ready = remaining.filter((row) => predecessors(row, all).every((id) => !waiting.has(id)))
      .sort((a, b) => stages.indexOf(a.phase as typeof stages[number]) - stages.indexOf(b.phase as typeof stages[number]));
    if (!ready.length) {
      const edges = new Map(remaining.map((row) => [row.id, predecessors(row, all).filter((id) => waiting.has(id))]));
      const cycle = [...waiting].filter((start) => {
        const seen = new Set<string>();
        function returns(id: string): boolean {
          if (id === start) return true;
          if (seen.has(id)) return false;
          seen.add(id);
          return (edges.get(id) ?? []).some(returns);
        }
        return edges.get(start)!.some(returns);
      });
      return { cycle, feasible: false as const, assignments: [], problems, reasons: [], bufferUsed: [] };
    }
    const row = ready[0];
    remaining.splice(remaining.indexOf(row), 1);
    const dependencies = predecessors(row, all);
    const followDates = input.fixed?.has(row.id) || input.carried?.has(row.id);
    const intent = dependencies.filter((id) => all.some((entry) => entry.id === id && !entry.confirmed));
    if (intent.length) reasons.add(`${item.name}的${row.phase}要先做完的任务还没分配，不占人`);
    if (dependencies.some((id) => problems.some((issue) => issue.id === id))) {
      problems.push({ id: row.id, message: '要先做完的任务还没排好' });
      continue;
    }
    const prev = maxDate(dependencies.map((id) => (placed.get(id) ?? pinnedDates(id))?.to));
    const earliest = maxDate([today, calendar.scheduleFrom, item.earliestStart, item.dependencyReady,
      prev && wd.next(prev), input.earliestByRow?.get(row.id), followDates ? row.trialStart : undefined])!;
    if (row.manualStart && prev && row.manualStart <= prev) reasons.add(`${item.name}的${row.phase}手工计划开始日早于要求先做完的任务`);
    let start = row.manualStart ?? wd.atOrAfter(earliest);
    if (row.manualStart && row.manualStart < maxDate([today, calendar.scheduleFrom, item.earliestStart, item.dependencyReady])!) {
      problems.push({ id: row.id, message: '手工计划开始日不能早于起算日' });
      continue;
    }
    const length = daysNeeded(row);
    let firstIssue: string | undefined;
    if (!row.manualStart && prev && !wd.next(prev)) start = undefined;
    while (start) {
      const dates = wd.span(start, length);
      if (!dates?.length) break;
      const candidate = span(start, dates.at(-1)!, dates);
      const next = new Map(placed).set(row.id, candidate);
      const final = withSupport(next);
      const validation = check(final);
      if (force || !validation.message) {
        placed.set(row.id, candidate);
        if (firstIssue) reasons.add(firstIssue);
        break;
      }
      firstIssue ??= validation.message;
      if (row.manualStart || followDates) break;
      start = wd.next(start);
    }
    if (!placed.has(row.id)) problems.push({ id: row.id, message: firstIssue && (row.manualStart || followDates) ? `人手不够：${firstIssue}` : `到 ${dayText(wd.range.to)} 还排不下` });
  }
  const complete = withSupport(placed);
  const checked = check(complete);
  if (checked.message && !force) problems.push({ id: support[0]?.id ?? selected[0]?.id, message: `人手不够：${checked.message}` });
  for (const row of support) if (!complete.has(row.id) && !input.carried?.has(row.id)) problems.push({ id: row.id, message: '配合测试需要有已排好日子的测试任务' });
  for (const [key, amount] of checked.bufferConsumed) used.set(key, amount);
  for (const row of selected) {
    const range = complete.get(row.id);
    if (!range) continue;
    const pool = row.poolId ? state.pools.get(row.poolId)?.value : undefined;
    const candidates = pool?.source !== '按成员' ? [] : [...state.people.values()].filter(({ value }) => value.poolId === pool.id
      && range.dates.every((day) => personRemaining(day, value.id) >= row.pct
        + selected.filter((other) => other.id !== row.id && other.named?.includes(value.id) && complete.get(other.id)?.dates.includes(day))
          .reduce((required, other) => required + other.pct, 0))).map(({ value }) => value.name);
    const seal = (train: typeof trains[number]) => row.side === '云侧' ? train.cloudSeal : train.seal;
    const train = row.side !== '不限' && row.phase !== '配合测试' && item.withTrain ? trains.find((train) => seal(train) >= range.to) : undefined;
    local.push({ id: row.id, ...range, candidates, train: train?.train
      ?? (row.phase !== '配合测试' && row.side !== '不限' && item.withTrain ? OUTSIDE_CALENDAR : undefined),
      margin: train && wd.idx(seal(train)) - wd.idx(range.to) });
  }
  const unchanged = pinned.flatMap((row) => {
    if (!row.confirmed || row.cancelledOn || row.phase === '配合测试' || (item.withTrain && row.side === '不限')) return [];
    const forecast = base.forecasts.get(item.id)?.get(row.id);
    if (!forecast?.to) return [];
    const freeze = (train: typeof trains[number]) => row.side === '云侧' ? train.cloudSeal : train.seal;
    const train = item.withTrain ? trains.find((train) => freeze(train) >= forecast.to!)?.train ?? OUTSIDE_CALENDAR : undefined;
    return [{ id: row.id, to: forecast.to, train }];
  });
  const relevant = [...local.filter((entry) => !item.withTrain || entry.train), ...unchanged];
  const train = relevant.some((row) => row.train === OUTSIDE_CALENDAR) ? OUTSIDE_CALENDAR
    : maxDate(relevant.map((entry) => entry.train));
  const dated = trains.find((entry) => entry.train === train);
  const margin = dated ? Math.min(...relevant.map((entry) => {
    const row = all.find(({ id }) => id === entry.id)!;
    return wd.idx(row.side === '云侧' ? dated.cloudSeal : dated.seal) - wd.idx(entry.to);
  })) : undefined;
  const bufferUsed = [...used].map(([key, amount]) => {
    const [poolId, day] = key.split(':');
    return { poolId, from: day, to: day, people: amount / 100 };
  });
  return { cycle: undefined, feasible: problems.length === 0, assignments: local, problems, reasons: [...reasons],
    finish: maxDate(relevant.map(({ to }) => to)), train, seal: dated?.seal, release: dated?.release, margin, bufferUsed };
}
