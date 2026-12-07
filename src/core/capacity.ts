import { trainWindows, type CalendarResult, type Workdays } from './calendar.ts';
import type { DateString, Person, Pool } from './model.ts';
import { generateOccupations, inPool, type Occupation, type OccupancyInput } from './occupancy.ts';

export const pools = ['开发', '测试'] as const;

export interface PoolDay {
  pool: Pool;
  date: DateString;
  inPool: string[];
  freePersons: string[];
  seats: number;
  parallel: number;
  free: number;
  occupations: Occupation[];
}

export interface CapacityTotal {
  total: number;
  used: number;
  free: number;
}

interface DailySegment {
  from: DateString;
  to: DateString;
  free: number;
}

export interface CapacityWindow extends CapacityTotal {
  minimum: number | null;
  alwaysFree: string[];
  segments: DailySegment[];
  shortageDays: number;
  days: PoolDay[];
}

export interface Conflict {
  type: '人超载' | '池缺口';
  pool: Pool;
  person?: string;
  from: DateString;
  to: DateString;
  shortage?: number;
  sources: Occupation[];
}

type DayMap = Map<DateString, Record<Pool, PoolDay>>;

export function dailyCapacity(people: readonly Person[], days: readonly DateString[], occupations: readonly Occupation[]): DayMap {
  const byDate = new Map<DateString, Record<Pool, Occupation[]>>();
  for (const occupation of occupations) {
    for (const date of occupation.days) {
      const sections = byDate.get(date) ?? { 开发: [], 测试: [] };
      sections[occupation.pool].push(occupation);
      byDate.set(date, sections);
    }
  }
  function poolDay(date: DateString, pool: Pool): PoolDay {
    const roster = people.filter((person) => inPool(person, pool, date)).map((person) => person.name);
    const taken = byDate.get(date)?.[pool] ?? [];
    const occupied = new Set(taken.map((entry) => entry.person).filter(Boolean));
    const freePersons = roster.filter((name) => !occupied.has(name));
    const seats = taken.reduce((sum, entry) => sum + (entry.seats ?? 0), 0);
    const parallel = taken.reduce((sum, entry) => sum + (entry.perDay ?? 0), 0);
    return { pool, date, inPool: roster, freePersons, seats, parallel, free: freePersons.length - seats - parallel, occupations: taken };
  }
  return new Map(days.map((date) => [date, { 开发: poolDay(date, '开发'), 测试: poolDay(date, '测试') }]));
}

export function sumCapacity(days: readonly PoolDay[]): CapacityTotal {
  const total = days.reduce((sum, day) => sum + day.inPool.length, 0);
  const free = days.reduce((sum, day) => sum + day.free, 0);
  return { total, free, used: total - free };
}

export function summarizeWindow(days: PoolDay[]): CapacityWindow {
  const segments: DailySegment[] = [];
  for (const day of days) {
    const last = segments.at(-1);
    if (last?.free === day.free) last.to = day.date;
    else segments.push({ from: day.date, to: day.date, free: day.free });
  }
  const candidates = new Set(days[0]?.freePersons ?? []);
  let minimum: number | null = null;
  let shortageDays = 0;
  for (const day of days) {
    minimum = minimum === null ? day.free : Math.min(minimum, day.free);
    if (day.free < 0) shortageDays += 1;
    const freeToday = new Set(day.freePersons);
    for (const name of candidates) if (!freeToday.has(name)) candidates.delete(name);
  }
  return { ...sumCapacity(days), minimum, shortageDays, alwaysFree: [...candidates], segments: segments.slice(0, 3), days };
}

export function collisions(days: DayMap, workdays: Workdays): Conflict[] {
  const results: Conflict[] = [];
  const mostRecent = new Map<string, Conflict>();
  function add(conflict: Conflict): void {
    const key = JSON.stringify([
      conflict.type, conflict.pool, conflict.person, conflict.shortage,
      [...new Set(conflict.sources.map((source) => source.sourceId))].sort(),
    ]);
    const previous = mostRecent.get(key);
    if (previous && workdays.next(previous.to) === conflict.from) {
      previous.to = conflict.to;
      return;
    }
    mostRecent.set(key, conflict);
    results.push(conflict);
  }
  for (const [date, poolsToday] of days) {
    for (const pool of pools) {
      const day = poolsToday[pool];
      if (day.free < 0) add({
        type: '池缺口', pool, from: date, to: date, shortage: -day.free, sources: day.occupations,
      });
      const occupied = new Map<string, Occupation[]>();
      for (const source of day.occupations) {
        if (!source.person) continue;
        const sources = occupied.get(source.person) ?? [];
        sources.push(source);
        occupied.set(source.person, sources);
      }
      for (const [person, sources] of occupied) if (sources.length > 1) {
        add({ type: '人超载', pool, person, from: date, to: date, sources });
      }
    }
  }
  return results;
}

export function freeSoon(occupations: readonly Occupation[], workdays: Workdays, today: DateString, limit = 10) {
  const start = workdays.atOrAfter(today);
  if (!start) return [];
  const endIndex = workdays.idx(start) + limit - 1;
  const latest = new Map<string, { person: string; lastDay: DateString; freeFrom: DateString; name: string }>();
  for (const op of occupations) {
    const lastDay = op.days.at(-1);
    if (!op.person || !lastDay) continue;
    const earlier = latest.get(op.person);
    if (earlier && earlier.lastDay >= lastDay) continue;
    latest.set(op.person, { person: op.person, lastDay, freeFrom: workdays.next(lastDay) ?? '', name: op.name });
  }
  return [...latest.values()]
    .filter((item) => item.freeFrom && workdays.idx(item.lastDay) <= endIndex)
    .sort((a, b) => a.freeFrom.localeCompare(b.freeFrom) || a.person.localeCompare(b.person, 'zh'));
}

export function usedSources(days: readonly PoolDay[]): { occupation: Occupation; personDays: number }[] {
  const totals = new Map<Occupation, number>();
  for (const day of days) {
    const assigned = new Set<string>();
    const roster = new Set(day.inPool);
    for (const occupation of day.occupations) {
      let contribution = occupation.seats ?? occupation.perDay ?? 0;
      if (occupation.person && roster.has(occupation.person) && !assigned.has(occupation.person)) {
        assigned.add(occupation.person);
        contribution = 1;
      }
      totals.set(occupation, (totals.get(occupation) ?? 0) + contribution);
    }
  }
  return [...totals].map(([occupation, personDays]) => ({ occupation, personDays }));
}

export function calculateCapacity(state: OccupancyInput, calendar: CalendarResult, today: DateString) {
  const { forecasts, occupations } = generateOccupations(state, calendar, today);
  const people = [...state.people.values()].map(({ value }) => value);
  const daily = dailyCapacity(people, calendar.workdays.between(today, calendar.workdays.range.to), occupations);
  const forPool = (dates: DateString[], pool: Pool) => dates.flatMap((date) => {
    const day = daily.get(date)?.[pool];
    return day ? [day] : [];
  });
  const windows = trainWindows(calendar, today).map(({ train, days }) => ({
    train, 开发: summarizeWindow(forPool(days, '开发')), 测试: summarizeWindow(forPool(days, '测试')),
  }));
  const months = new Map<string, Record<Pool, CapacityTotal>>();
  for (const [date, row] of daily) {
    const month = date.slice(0, 7);
    const summary = months.get(month) ?? { 开发: { total: 0, free: 0, used: 0 }, 测试: { total: 0, free: 0, used: 0 } };
    for (const pool of pools) {
      const day = row[pool];
      summary[pool].total += day.inPool.length;
      summary[pool].free += day.free;
      summary[pool].used += day.inPool.length - day.free;
    }
    months.set(month, summary);
  }
  return { today, forecasts, occupations, people, daily, windows, months, conflicts: collisions(daily, calendar.workdays) };
}

export type Capacity = ReturnType<typeof calculateCapacity>;
