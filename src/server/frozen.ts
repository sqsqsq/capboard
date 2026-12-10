import { calculateCalendar, nextCivilDay, previousCivilDay, type CalendarConfig } from '../core/calendar.ts';
import { dailyCapacity, type PoolDay } from '../core/capacity.ts';
import type { Pool } from '../core/model.ts';
import { generateOccupations } from '../core/occupancy.ts';
import { poolCapacity, type FrozenCapacity } from '../core/pool-capacity.ts';
import { replay } from '../data/replay.ts';
import type { Entry, StoreProvider } from '../data/store.ts';
import type { Clock } from './clock.ts';

type FrozenData = Record<Pool, PoolDay> | FrozenCapacity;

export function createFreezer(store: StoreProvider, config: CalendarConfig, clock: Clock,
  log?: (event: string, details: Record<string, unknown>) => void,
) {
  let days = new Map<string, FrozenData>();
  let version = -1;
  let lastDate = '';
  let active: Promise<void> | undefined;

  async function freeze(entries: Entry[], today: string) {
    const corrections = entries.filter((entry) => entry.kind === 'correction' && typeof entry.payload.date === 'string');
    const pooled = !entries.length || entries.some(({ kind }) => kind === 'pool.upsert');
    const yesterday = previousCivilDay(today);
    if (yesterday < config.range.from) return;
    const oldest = entries.reduce((minimum, entry) => entry.at.slice(0, 10) < minimum ? entry.at.slice(0, 10) : minimum, yesterday);
    const first = oldest < config.range.from ? config.range.from : oldest;
    const mostRecent = yesterday < config.range.to ? yesterday : config.range.to;
    const merged = new Map<string, FrozenData>();
    for (let date = first; date <= mostRecent; date = nextCivilDay(date)) {
      let frozen = await store.readFrozen(date);
      const updated = corrections.filter((entry) => entry.payload.date === date);
      const latestCorrection = updated.at(-1)?.seq ?? null;
      if (!frozen || (latestCorrection !== null && frozen.correctedBy !== latestCorrection)) {
        const input = entries.filter((entry) => entry.at.slice(0, 10) <= date);
        for (const correction of updated) if (!input.includes(correction)) input.push(correction);
        const replayed = replay(input);
        const calendar = calculateCalendar(config, replayed.trainParams, replayed.pooled ? 100 : 1);
        const daily = pooled ? poolCapacity(replayed, calendar, date, date).daily.get(date) ?? { persons: {}, pools: {} }
          : dailyCapacity([...replayed.people.values()].map(({ value }) => value), [date], generateOccupations(replayed, calendar, date).occupations).get(date)!;
        frozen = { data: daily, dataVersion: replayed.version, frozenAt: clock.now(), correctedBy: latestCorrection };
        await store.writeFrozen(date, frozen);
        log?.('freeze', { date, version: replayed.version, correctedBy: latestCorrection, backfill: date < yesterday });
      }
      merged.set(date, frozen.data as FrozenData);
    }
    days = merged;
  }

  return async (today: string, currentVersion: number): Promise<ReadonlyMap<string, FrozenData>> => {
    if (active) await active;
    if (version === currentVersion && lastDate === today) return days;
    if (lastDate === today && currentVersion > version) {
      const recent = await store.listEntries({ afterSeq: version });
      if (!recent.some((entry) => entry.kind === 'correction')) {
        version = currentVersion;
        return days;
      }
    }
    active = store.listEntries().then(async (entries) => {
      await freeze(entries, today);
      version = entries.at(-1)?.seq ?? 0;
      lastDate = today;
    });
    try { await active; }
    finally { active = undefined; }
    return days;
  };
}
