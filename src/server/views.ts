import { calculateCalendar, type CalendarConfig } from '../core/calendar.ts';
import { calculateCapacity, pools } from '../core/capacity.ts';
import { poolCapacity } from '../core/pool-capacity.ts';
import { replay, type Snapshot } from '../data/replay.ts';
import type { StoreProvider } from '../data/store.ts';
import type { Clock } from './clock.ts';
import { createFreezer } from './frozen.ts';

export function buildView(state: Snapshot, config: CalendarConfig, today: string) {
  const calendar = calculateCalendar(config, state.trainParams, state.pooled ? 100 : 1);
  const pooled = state.pooled
    ? poolCapacity(state, calendar, today) : undefined;
  return { state, calendar, capacity: calculateCapacity(state, calendar, today), pooled, today };
}

export type View = ReturnType<typeof buildView>;

export function createViewReader(store: StoreProvider, config: CalendarConfig, clock: Clock,
  log?: (event: string, details: Record<string, unknown>) => void,
) {
  let latest: View | undefined;
  const past = new Map<string, View>();
  const freezer = createFreezer(store, config, clock, log);
  let visibleVersion = -1;

  function includeFrozen(view: View, days: Awaited<ReturnType<typeof freezer>>): View {
    const currentMonth = view.today.slice(0, 7);
    const history = new Map([...days].flatMap(([date, row]) => date < view.today && !('persons' in row) ? [[date, row] as const] : []));
    const pooledHistory = new Map([...days].flatMap(([date, row]) => date < view.today && 'persons' in row ? [[date, row] as const] : []));
    const months = new Map(view.capacity.months);
    for (const [date, row] of history) {
      const month = date.slice(0, 7);
      if (month >= currentMonth) continue;
      const old = months.get(month) ?? { 开发: { total: 0, used: 0, free: 0 }, 测试: { total: 0, used: 0, free: 0 } };
      for (const pool of pools) {
        old[pool].total += row[pool].inPool.length;
        old[pool].free += row[pool].free;
        old[pool].used += row[pool].inPool.length - row[pool].free;
      }
      months.set(month, old);
    }
    const pooled = view.pooled && { ...view.pooled, daily: new Map([...pooledHistory, ...view.pooled.daily]) };
    return { ...view, capacity: { ...view.capacity, months, daily: new Map([...history, ...view.capacity.daily]) }, pooled };
  }

  async function read(asOf?: string): Promise<View> {
    const today = clock.today();
    const version = await store.currentVersion();
    if (visibleVersion !== version) {
      visibleVersion = version;
      past.clear();
    }
    const frozen = await freezer(today, version);
    if (asOf && asOf !== today) {
      const cached = past.get(asOf);
      if (cached) return cached;
      const entries = await store.listEntries({ untilTime: `${asOf}T23:59:59+08:00` });
      const view = includeFrozen(buildView(replay(entries), config, asOf), frozen);
      if (past.size >= 5) past.delete(past.keys().next().value!);
      past.set(asOf, view);
      return view;
    }
    if (latest?.state.version === version && latest.today === today) return includeFrozen(latest, frozen);
    const state = latest?.state.version === version ? latest.state : replay(await store.listEntries());
    if (latest?.state.version !== state.version || latest.today !== today) latest = buildView(state, config, today);
    return includeFrozen(latest, frozen);
  }
  return { read, remember: (view: View) => { latest = view; } };
}

export type ViewReader = ReturnType<typeof createViewReader>;
