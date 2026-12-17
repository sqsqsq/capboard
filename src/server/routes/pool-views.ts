import { remainingPrefill } from '../../core/assignment-forecast.ts';
import { departingTrains, previousCivilDay } from '../../core/calendar.ts';
import { fullTestMark } from '../../core/calendar-confirm.ts';
import type { Assignment, Item } from '../../core/model.ts';
import { overloads, poolShortages } from '../../core/pool-impact.ts';
import { poolCapacity, zeroState } from '../../core/pool-capacity.ts';
import { toHundredths } from '../../core/quantities.ts';
import { requireIdentity } from '../auth.ts';
import { badRequest, missing } from '../errors.ts';
import { dateValue, type RequestContext } from '../http.ts';
import type { View } from '../views.ts';
import { ownerOf } from './assignments.ts';
import { releasedOn } from './delivery-review.ts';

const fraction = (amount: number) => amount / 100;
/** 未确认的全量测试人天的标记（7.20 节，D-174）：有就带 `unconfirmedFullTest: true`，没有就不带这个字段。 */
const flag = (marked: boolean) => marked ? { unconfirmedFullTest: true as const } : {};
/** 空和零（7.18 节，D-175）：窗口里产能、占用都是 0 的池带 `noCapacity: true`，没有就不带。 */
const idle = (zero: { noCapacity: string[] }, id: string) => zero.noCapacity.includes(id) ? { noCapacity: true as const } : {};

function savedOverlay(view: View) {
  const items = new Map(view.state.items);
  const trials = [];
  for (const entry of view.state.savedTrials.values()) {
    const { trialId, input, result, name } = entry.payload as { trialId: string; input?: { assignments?: Record<string, unknown>[] }; result?: { assignments?: { key: string; from: string; to: string }[] }; name?: string };
    if (!input?.assignments || !result?.assignments?.length) continue;
    const source = new Map(input.assignments.map((row) => [row.key ?? row.id, row]));
    const keys = new Map(result.assignments.map((row, idx) => [row.key, `${trialId}-${idx + 1}`]));
    const rows = result.assignments.flatMap((placement): Assignment[] => {
      const row = source.get(placement.key);
      if (!row || typeof (row.pool ?? row.poolId) !== 'string') return [];
      return [{ id: keys.get(placement.key)!, itemId: trialId, phase: row.phase as Assignment['phase'],
        poolId: (row.pool ?? row.poolId) as string, people: Number(row.people), pct: Number(row.pct ?? 100),
        personDays: row.personDays == null ? undefined : toHundredths(Number(row.personDays)), confirmed: true,
        named: row.named as string[] | undefined, side: '不限', manualStart: placement.from,
        follows: (row.follows as string[] | undefined)?.flatMap((key) => keys.has(key) ? [keys.get(key)!] : []),
        span: row.span as Assignment['span'], planned: { from: placement.from, to: placement.to } }];
    });
    if (!rows.length) continue;
    const title = name ?? '未命名试算';
    items.set(trialId, { value: { id: trialId, name: title, status: '已接纳', decision: '已接纳', proposer: entry.byName,
      withTrain: false, type: '需求', assignments: rows }, sourceRef: { seq: entry.seq }, fieldSources: {} });
    trials.push({ id: trialId, name: title, assignments: rows });
  }
  return { trials, capacity: poolCapacity({ ...view.state, items }, view.calendar, view.today) };
}

export function assignmentView(view: View, row: Assignment) {
  const forecast = view.pooled?.forecasts.get(row.itemId)?.get(row.id);
  const owner = ownerOf(view, row);
  return { ...row,
    personDays: row.personDays == null ? undefined : fraction(row.personDays),
    actualPersonDays: row.actualPersonDays == null ? undefined : fraction(row.actualPersonDays),
    owner, ownerName: owner ? view.state.people.get(owner)?.value.name : undefined,
    poolName: row.poolId ? view.state.pools.get(row.poolId)?.value.name : undefined,
    names: row.named?.map((id) => view.state.people.get(id)?.value.name ?? id),
    forecast,
  };
}

export function boardItem(view: View, item: Item) {
  const summary = view.pooled?.items.get(item.id);
  const firstCommit = view.state.firstCommits.get(item.id);
  const { status, assignmentSeq, ...body } = item;
  const rows = (item.assignments ?? []).filter((row) => row.confirmed || row.phase !== '配合测试'
    || row.follows?.some((id) => !view.pooled?.forecasts.get(item.id)?.get(id)?.finished));
  const overloaded = rows.some((row) => row.poolId && view.pooled?.forecasts.get(item.id)?.get(row.id)?.days.some((date) => {
    const entry = view.pooled?.daily.get(date);
    return (entry?.pools[row.poolId!]?.rem ?? 0) < 0 || row.named?.some((id) => {
      const member = entry?.persons[id];
      return !!member && member.occ.filter((use) => use.poolId === row.poolId).reduce((sum, use) => sum + use.pct, 0) > (member.poolId === row.poolId ? member.cap : 0);
    });
  }));
  return { ...body, ...summary, totalPersonDays: fraction(item.totalPersonDays ?? 0),
    assignments: rows.map((row) => assignmentView(view, row)), firstCommit, overloaded,
    fromImport: firstCommit?.importId != null };
}

export async function poolViewsRoute(ctx: RequestContext, longTerm = { windowDays: 60, minDays: 12 }) {
  const [resource, id, operation] = ctx.path;
  if (ctx.request.method !== 'GET') return undefined;
  const { view, url } = ctx;
  if (resource === 'me' && id === 'assignments' && !operation) {
    const actor = requireIdentity(ctx);
    // 进行中、没记过剩余天数的，按计划推算还剩几天（含今天，即昨天下班时的预填，7.19 节）：右边第二行“还剩 {N} 天”（5.18 节，2026-12-17 架构师补定）
    const planLeft = (row: ReturnType<typeof assignmentView>) => row.actualStart && row.remainingAsOf == null && row.forecast?.planEnd && !row.forecast.finished
      ? { planRemaining: remainingPrefill(row.forecast.planEnd, previousCivilDay(view.today), view.calendar.workdays) } : {};
    const rows = [...view.state.items.values()].flatMap(({ value }) =>
      (value.assignments ?? []).filter((row) => row.confirmed && !row.cancelledOn && !value.cancelledOn && ownerOf(view, row) === actor.id)
        .map((row) => assignmentView(view, row)).map((row) => ({ ...row, ...planLeft(row), itemName: value.name, committedTrain: value.committedTrain })));
    const priority = (row: typeof rows[number]) => row.forecast?.finished ? 3 : row.forecast?.overdue ? 0 : row.actualStart ? 1 : 2;
    rows.sort((a, b) => priority(a) - priority(b) || (a.forecast?.from ?? '').localeCompare(b.forecast?.from ?? '') || a.id.localeCompare(b.id));
    return { assignments: rows };
  }
  if (resource === 'board' && !id) {
    const pool = url.searchParams.get('pool');
    const owner = url.searchParams.get('owner');
    const train = url.searchParams.get('train');
    const marked = url.searchParams.get('marked');
    const types = (url.searchParams.get('types') ?? '需求').split(',');
    const items = [...view.state.items.values()].filter(({ value }) => types.includes(value.type)).map(({ value }) => boardItem(view, value))
      .filter((item) => (!pool || item.assignments.some((row) => row.poolId === pool))
        && (!owner || item.assignments.some((row) => row.owner === owner))
        && (!train || item.committedTrain === train || item.train === train)
        && (!marked || (marked === '预计延期' ? item.delayed : marked === '超期' ? item.assignments.some((row) => row.forecast?.overdue)
          : item.marks?.some((mark) => mark.includes(marked)))));
    const columns = ['待接纳', '待分配', '设计', '开发', '测试', '待上车', '待发布', '已发布'];
    const column = (status?: string) => status === '退回' ? '待接纳' : status?.match(/设计|开发|测试/)?.[0] ?? status;
    return { columns: columns.map((name) => ({ name, items: items.filter((item) => column(item.status) === name) })),
      tracking: items.filter(({ status }) => status === '跟踪中'),
      ended: items.filter(({ status }) => status === '已完成' || status === '已取消'), items };
  }
  if (view.pooled && resource === 'items' && id && (!operation || operation === 'history')) {
    const record = view.state.items.get(id)?.value;
    if (!record) return missing(`没有需求 ${id}`);
    const all = await ctx.store.listEntries({ untilTime: `${view.today}T23:59:59+08:00` });
    const history = all.filter(({ target, payload, kind }) => (target.type === 'item' && target.id === id)
      || target.type === 'assignment' && target.id.startsWith(`${id}-`)
      || kind === 'queue.reorder' && Array.isArray(payload.ids) && payload.ids.includes(id));
    return { item: boardItem(view, record), history };
  }
  if ((view.pooled || !view.state.people.size && !view.state.version) && resource === 'people-view') return missing('接口不存在');
  if (view.pooled && resource === 'overview' && !id) {
    const overlay = url.searchParams.get('overlay') === 'true' ? savedOverlay(view) : undefined;
    const byTrain = new Map(view.pooled.windows.map((row) => [row.train, row]));
    const alternatives = new Map(overlay?.capacity.windows.map((row) => [row.train, row]));
    const measure = (row: { capacity: number; people: number | null; remaining: number }) => ({
      remaining: fraction(row.remaining), capacity: fraction(row.capacity), occupied: fraction(row.capacity - row.remaining),
      people: row.people == null ? null : fraction(row.people),
    });
    const testPools = [...view.state.pools.values()].filter(({ value }) => value.category === '测试').map(({ value }) => value.id);
    const summary = (window: typeof view.pooled.windows[number] | undefined, capacity: { daily: typeof view.pooled.daily }) => {
      const marked = fullTestMark(capacity.daily, view.state.confirmations);
      const hit = (id: string) => !!window?.days.some((date) => marked(date, id));
      const zero = window && zeroState([...view.state.pools.values()].map(({ value }) => value), capacity.daily, window.days);
      return window && zero && ({ zero,
        se: measure(window.categories.SE), dev: measure(window.categories.开发), test: { ...measure(window.categories.测试), ...flag(testPools.some(hit)) },
        pools: Object.entries(window.pools).map(([id, row]) => ({ id, name: view.state.pools.get(id)?.value.name, ...measure(row),
          alwaysFree: row.alwaysFree, shortageDays: row.shortageDays, ...flag(hit(id)), ...idle(zero, id) })),
      });
    };
    return { trains: view.calendar.trains.map((train) => ({ ...train, capacity: summary(byTrain.get(train.train), view.pooled!),
      hypothetical: overlay && summary(alternatives.get(train.train), overlay.capacity),
      workdays: byTrain.get(train.train)?.days,
      bottlenecks: poolShortages(overlay?.capacity ?? view.pooled!, view.state, byTrain.get(train.train)?.days ?? []),
      releasedOn: releasedOn(view, train.train), awaitingRelease: train.depart && !('problem' in train) && view.today > train.release && !releasedOn(view, train.train),
      expectedBoarding: [...view.state.items.values()].filter(({ value }) => value.withTrain && !value.boardedTrain
        && view.pooled?.items.get(value.id)?.train === train.train).map(({ value }) => ({ id: value.id, name: value.name,
        incomplete: view.pooled?.items.get(value.id)?.incomplete || undefined })),
      riskCount: [...view.state.items.values()].filter(({ value }) => value.committedTrain === train.train && view.pooled?.items.get(value.id)?.delayed).length,
    })), freeSoon: view.pooled.freeSoon, trialOccupations: overlay?.trials };
  }
  if (resource !== 'capacity') return undefined;
  const current = view.pooled ?? poolCapacity(view.state, view.calendar, view.today);
  const overlay = url.searchParams.get('overlay') === 'true' ? savedOverlay(view) : undefined;
  const capacity = overlay?.capacity ?? current;
  const wd = view.calendar.workdays;
  const people = [...view.state.people.values()].map(({ value }) => value);
  const pools = [...view.state.pools.values()].map(({ value }) => value);
  const marked = fullTestMark(capacity.daily, view.state.confirmations);
  const markOverload = <T extends { date: string; pool: string; person?: string }>(row: T) => ({ ...row, ...flag(!row.person && marked(row.date, row.pool)) });
  if (id === 'load' && !operation) {
    const requested = Number(url.searchParams.get('days') ?? 10);
    if (!Number.isSafeInteger(requested) || requested < 1) return badRequest('days 须为正整数');
    const from = dateValue(url.searchParams.get('from'), '起始日') ?? view.today;
    const last = dateValue(url.searchParams.get('to'), '结束日') ?? wd.between(from, wd.range.to).slice(0, requested).at(-1);
    if (last && last < from) return badRequest('起始日不能晚于结束日');
    const nextTen = wd.between(view.today, wd.range.to).slice(0, 10).at(-1);
    const rows = [...capacity.daily].filter(([date]) => date >= from && last && date <= last);
    const incidents = last ? overloads(capacity, view.state, from, last) : [];
    const upcoming = nextTen ? overloads(current, view.state, view.today, nextTen) : [];
    const historical = wd.days.filter((day) => day < view.today).slice(-longTerm.windowDays);
    const observedDates = historical.filter((day) => current.daily.has(day));
    const historicalIncidents = observedDates.length ? overloads(current, view.state, observedDates[0], observedDates.at(-1)) : [];
    const byPerson = new Map<string, Set<string>>();
    const byPool = new Map<string, Set<string>>();
    for (const entry of historicalIncidents) {
      const group = entry.person ? byPerson : byPool;
      const key = entry.person ?? entry.pool;
      const days = group.get(key) ?? new Set<string>();
      days.add(entry.date);
      group.set(key, days);
    }
    const qualifying = (group: Map<string, Set<string>>, label: (id: string) => string | undefined) => [...group].flatMap(([id, dates]) =>
      dates.size >= longTerm.minDays ? [{ id, name: label(id) ?? id, days: dates.size }] : []);
    const personLoads = people.filter((person) => pools.some((pool) => pool.id === person.poolId && pool.source === '按成员')).map((person) => {
      const totals = rows.reduce((sum, [, day]) => ({ capacity: sum.capacity + (day.persons[person.id]?.cap ?? 0),
        occupied: sum.occupied + (day.persons[person.id]?.occ.reduce((total, entry) => total + entry.pct, 0) ?? 0) }), { capacity: 0, occupied: 0 });
      const affected = incidents.filter((row) => row.person === person.id);
      return { id: person.id, name: person.name, pool: person.poolId, ...totals, load: totals.capacity ? totals.occupied / totals.capacity : null,
        overloadDays: [...new Set(affected.map(({ date }) => date))], soon: upcoming.some(({ person: id }) => id === person.id) };
    });
    return { people: personLoads, pools: pools.map((pool) => {
      const totals = rows.reduce((sum, [, day]) => ({ capacity: sum.capacity + (day.pools[pool.id]?.cap ?? 0),
        occupied: sum.occupied + (day.pools[pool.id]?.occ ?? 0) }), { capacity: 0, occupied: 0 });
      const affected = incidents.filter((row) => row.pool === pool.id);
      return { id: pool.id, name: pool.name, ...totals, load: totals.capacity ? totals.occupied / totals.capacity : null,
        overloadDays: [...new Set(affected.map(({ date }) => date))], soon: upcoming.some(({ pool: id }) => id === pool.id),
        ...flag(rows.some(([date]) => marked(date, pool.id))) };
    }), days: rows.map(([day]) => day), overloads: incidents.map(markOverload), longTerm: { ...longTerm, observedDays: observedDates.length,
      people: qualifying(byPerson, (id) => view.state.people.get(id)?.value.name), pools: qualifying(byPool, (id) => view.state.pools.get(id)?.value.name) } };
  }
  if (id) return undefined;
  const train = url.searchParams.get('train');
  const window = train ? capacity.windows.find((row) => row.train === train) : capacity.windows[0];
  const history = url.searchParams.get('window') === 'history' ? wd.days.filter((day) => day < view.today).slice(-60) : [];
  const from = dateValue(url.searchParams.get('from'), '起始日') ?? history[0] ?? window?.days[0] ?? view.today;
  const to = dateValue(url.searchParams.get('to'), '结束日') ?? history.at(-1) ?? window?.days.at(-1) ?? wd.between(from, wd.range.to).slice(0, 20).at(-1) ?? from;
  if (from > to) return badRequest('起始日不能晚于结束日');
  const level = url.searchParams.get('level') ?? 'team';
  if (!['team', 'pool', 'person'].includes(level)) return badRequest('level 须为 team、pool 或 person');
  const incidents = overloads(capacity, view.state, from, to);
  const days = [...capacity.daily].filter(([date]) => date >= from && date <= to).map(([date, values]) => {
    const totals = Object.values(values.pools).reduce((total, row) => ({ capacity: total.capacity + row.cap,
      occupied: total.occupied + row.occ, remaining: total.remaining + row.rem }), { capacity: 0, occupied: 0, remaining: 0 });
    return { date, capacity: fraction(totals.capacity), occupied: fraction(totals.occupied), remaining: fraction(totals.remaining), sources: values.sources,
      pools: Object.fromEntries(Object.entries(values.pools).map(([pool, row]) => [pool,
        { capacity: fraction(row.cap), occupied: fraction(row.occ), remaining: fraction(row.rem), overdue: row.overdue, ...flag(marked(date, pool)) }])),
      persons: level !== 'person' ? undefined : Object.fromEntries(Object.entries(values.persons).map(([id, row]) => [id,
        { cap: row.cap, poolId: row.poolId, unavailable: row.unavailable, occupied: row.occ.reduce((sum, source) => sum + source.pct, 0), occ: row.occ }])),
    };
  });
  const testPools = pools.filter((pool) => pool.category === '测试').map((pool) => pool.id);
  const capacityWindows = capacity.windows.map((window) => {
    const hit = (pool: string) => window.days.some((date) => marked(date, pool));
    const zero = zeroState(pools, capacity.daily, window.days);
    return { ...window, zero,
      categories: Object.fromEntries(Object.entries(window.categories).map(([category, row]) => [category,
        { remaining: fraction(row.remaining), capacity: fraction(row.capacity), people: row.people == null ? null : fraction(row.people),
          ...flag(category === '测试' && testPools.some(hit)) }])),
      pools: Object.fromEntries(Object.entries(window.pools).map(([pool, row]) => [pool,
        { ...row, remaining: fraction(row.remaining), capacity: fraction(row.capacity), people: row.people == null ? null : fraction(row.people), ...flag(hit(pool)), ...idle(zero, pool) }])),
    };
  });
  const aggregate = (ids: string[]) => {
    const parts = days.map((day) => {
      const rows = ids.flatMap((id) => day.pools[id] ? [day.pools[id]] : []);
      return rows.reduce((sum, row) => ({ capacity: sum.capacity + Math.round(row.capacity * 100), occupied: sum.occupied + Math.round(row.occupied * 100) }),
        { capacity: 0, occupied: 0 });
    });
    const capacity = parts.reduce((sum, row) => sum + row.capacity, 0);
    const occupied = parts.reduce((sum, row) => sum + row.occupied, 0);
    return { capacity: fraction(capacity), occupied: fraction(occupied), remaining: fraction(capacity - occupied),
      minimum: parts.length ? fraction(Math.min(...parts.map((row) => row.capacity - row.occupied))) : null,
      ...flag(days.some((day) => ids.some((id) => marked(day.date, id)))) };
  };
  const categories = Object.fromEntries(['SE', '开发', '测试'].map((category) => [category, aggregate(pools.filter((pool) => pool.category === category).map((pool) => pool.id))]));
  const zero = zeroState(pools, capacity.daily, days.map(({ date }) => date));
  const poolTotals = Object.fromEntries(pools.map(({ id }) => [id, { ...aggregate([id]), ...idle(zero, id) }]));
  return { from, to, level, days, pools, people, overloads: incidents.map(markOverload), windows: capacityWindows, freeSoon: current.freeSoon, categories, poolTotals, zero,
    trains: departingTrains(view.calendar), shared: capacity.shared, trialOccupations: overlay?.trials };
}
