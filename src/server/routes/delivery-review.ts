import { departingTrains, nextCivilDay } from '../../core/calendar.ts';
import type { Item } from '../../core/model.ts';
import { changes } from '../../data/replay.ts';
import type { Entry } from '../../data/store.ts';
import { missing, invalid } from '../errors.ts';
import type { RequestContext } from '../http.ts';
import type { View } from '../views.ts';
import { assignmentView } from './pool-views.ts';

export function deliveryEntries(ctx: RequestContext) {
  return ctx.store.listEntries({ untilTime: `${ctx.view.today}T23:59:59+08:00` });
}

export function releasedOn(view: View, train: string) {
  return view.state.reports.get(train)?.payload.releasedOn as string | undefined;
}

function businessDays(view: View, from?: string, to?: string): number | undefined {
  if (!from || !to) return undefined;
  if (from > to) return -businessDays(view, to, from)!;
  return view.calendar.workdays.between(nextCivilDay(from), to).length;
}

function firstPlannedEffort(item: Item, id: string, entries: Entry[]): number | undefined {
  let effort: number | undefined;
  for (const entry of entries) {
    if (entry.kind === 'item.create') {
      const row = (changes(entry.payload).assignments as Item['assignments'])?.find((line) => line.id === id);
      if (!row) continue;
      effort = row.personDays;
      if (row.confirmed && row.planned) return effort;
    } else if (Array.isArray(entry.payload.assignments)) {
      const row = entry.payload.assignments.find(({ id: key }) => key === id);
      if (!row) continue;
      if (Object.hasOwn(row, 'personDays')) effort = changes(row).personDays as number | undefined;
      if (row.planned) return effort;
    }
  }
  return item.assignments?.find((row) => row.id === id)?.personDays;
}

function commitmentLog(entries: Entry[], itemId: string) {
  return entries.filter((entry) => entry.target.type === 'item' && entry.target.id === itemId
    && ['item.create', 'item.accept', 'item.recommit', 'item.update'].includes(entry.kind)).flatMap((entry) => {
    if (!Object.hasOwn(entry.payload, 'committedTrain')) return [];
    const value = changes(entry.payload).committedTrain;
    return [{ seq: entry.seq, train: typeof value === 'string' && value ? value : null, at: entry.at, by: entry.byName, reason: entry.reason }];
  });
}

function disposition(view: View, item: Item, train: string) {
  if (!item.withTrain || item.decision === '已取消' || item.closed && !item.boardedTrain) return 'withdrawn';
  if (item.boardedTrain === train) return 'onTime';
  const order = departingTrains(view.calendar).map(({ train }) => train);
  if (item.boardedTrain && order.indexOf(item.boardedTrain) >= 0 && order.indexOf(item.boardedTrain) < order.indexOf(train)) return 'early';
  return 'deferred';
}

export function trainCommitments(view: View, train: string, entries: Entry[]) {
  const results: Record<'onTime' | 'early' | 'deferred' | 'withdrawn', { id: string; name: string; boardedTrain?: string; reason?: string | null; stage?: string }[]> = {
    onTime: [], early: [], deferred: [], withdrawn: [],
  };
  for (const { value: item } of view.state.items.values()) {
    const history = commitmentLog(entries, item.id);
    if (view.state.firstCommits.get(item.id)?.train !== train && item.committedTrain !== train && !history.some((entry) => entry.train === train)) continue;
    const category = disposition(view, item, train);
    const missed = entries.findLast((entry) => entry.kind === 'train.boarding' && entry.target.id === item.id
      && entry.payload.train === train && !entry.payload.boardedTrain);
    const last = entries.findLast((entry) => entry.target.id === item.id && entry.target.type === 'item'
      && ['item.recommit', 'item.cancel'].includes(entry.kind));
    results[category].push({ id: item.id, name: item.name, boardedTrain: item.boardedTrain, stage: view.pooled?.items.get(item.id)?.status,
      reason: category === 'deferred' || category === 'withdrawn' ? missed?.reason ?? last?.reason : undefined });
  }
  return results;
}

function itemReview(view: View, item: Item, entries: Entry[]) {
  const firstCommit = view.state.firstCommits.get(item.id);
  const subset = entries.filter((entry) => entry.target.type === 'item' && entry.target.id === item.id);
  const accept = subset.find((entry) => entry.kind === 'item.accept' || entry.kind === 'item.create' && changes(entry.payload).decision === '已接纳');
  const release = item.boardedTrain ? releasedOn(view, item.boardedTrain) : undefined;
  const assignments = (item.assignments ?? []).filter((row) => row.confirmed || !row.cancelledOn).map((row) => {
    const publicRow = assignmentView(view, row);
    const finish = row.actualFinish ?? publicRow.forecast?.finishedOn;
    const start = row.actualStart ?? (row.phase === '配合测试' && publicRow.forecast?.finished ? publicRow.forecast.from : undefined);
    const planPersonDays = firstPlannedEffort(item, row.id, subset);
    return { ...publicRow, actualStart: start, actualFinish: finish, planPersonDays: planPersonDays == null ? undefined : planPersonDays / 100,
      startVariance: businessDays(view, row.planned?.from, start), finishVariance: businessDays(view, row.planned?.to, finish),
      actualPending: row.phase === '配合测试' && !!publicRow.forecast?.finished && row.actualPersonDays == null };
  });
  const starts = assignments.flatMap((row) => row.actualStart ? [row.actualStart] : []).sort();
  const finishes = assignments.flatMap((row) => row.actualFinish ? [row.actualFinish] : []).sort();
  const acceptedOn = accept?.at.slice(0, 10);
  const firstActual = (phase: string) => assignments.filter((row) => row.phase === phase && row.actualStart)
    .map((row) => row.actualStart!).sort()[0];
  const lastActual = (phase: string) => assignments.filter((row) => row.phase === phase && row.actualFinish)
    .map((row) => row.actualFinish!).sort().at(-1);
  const firstScheduled = (item.assignments ?? []).flatMap((row) => row.planned ? [row.planned.from] : []).sort()[0];
  return { id: item.id, name: item.name, proposedOn: item.proposedOn, expectedRelease: item.expectedRelease, firstCommit,
    fromImport: firstCommit?.importId != null, committedTrain: item.committedTrain, expectedTrain: view.pooled?.items.get(item.id)?.train,
    boardedTrain: item.boardedTrain, releasedOn: release, commitmentHistory: commitmentLog(entries, item.id), assignments,
    force: subset.filter((entry) => entry.kind === 'assign.force').map(({ seq, at, byName, reason }) => ({ seq, at, byName, reason })),
    actualPersonDays: assignments.reduce((sum, row) => sum + Math.round((row.actualPersonDays ?? 0) * 100), 0) / 100,
    actualPending: assignments.filter((row) => row.actualPending).length,
    waits: { allocation: businessDays(view, acceptedOn, firstScheduled), development: businessDays(view, lastActual('设计') ?? acceptedOn, firstActual('开发')),
      test: businessDays(view, lastActual('开发'), firstActual('测试')), release: businessDays(view, finishes.at(-1), release) },
    cycle: { proposedToRelease: businessDays(view, item.proposedOn, release), acceptedToRelease: businessDays(view, acceptedOn, release),
      actual: starts[0] && finishes.length ? view.calendar.workdays.between(starts[0], finishes.at(-1)!).length : undefined },
  };
}

export async function deliveryReviewRoute(ctx: RequestContext) {
  const [resource, id, action] = ctx.path;
  if (!ctx.view.pooled || ctx.request.method !== 'GET' || ctx.path.length !== 3 || !id || action !== 'review'
    || (resource !== 'items' && resource !== 'trains')) return undefined;
  const { view } = ctx;
  const entries = await deliveryEntries(ctx);
  if (resource === 'items') {
    const item = view.state.items.get(id)?.value;
    return item ? { review: itemReview(view, item, entries) } : missing(`没有需求 ${id}`);
  }
  const trains = departingTrains(view.calendar).map(({ train }) => train);
  if (!trains.includes(id)) return missing(`发车班次 ${id} 不存在`);
  const from = ctx.url.searchParams.get('from') ?? id;
  const to = ctx.url.searchParams.get('to') ?? id;
  if (!trains.includes(from) || !trains.includes(to) || trains.indexOf(from) > trains.indexOf(to)) invalid('请选择有效的起止发车班次');
  const selected = trains.slice(trains.indexOf(from), trains.indexOf(to) + 1);
  const items = [...view.state.items.values()].flatMap(({ value: item }) => {
    const first = view.state.firstCommits.get(item.id)?.train;
    return first && selected.includes(first) && releasedOn(view, first) && disposition(view, item, first) !== 'withdrawn'
      ? [{ first, status: disposition(view, item, first), ...itemReview(view, item, entries) }] : [];
  });
  const onTime = items.filter(({ status }) => status === 'onTime' || status === 'early').length;
  const count = items.length;
  return { train: id, from, to, outcomes: trainCommitments(view, id, entries),
    trends: selected.map((train) => ({ train, releasedOn: releasedOn(view, train), outcomes: trainCommitments(view, train, entries) })),
    items, count, onTime, deferred: count - onTime, onTimeRate: count ? onTime / count : null, deferredRate: count ? (count - onTime) / count : null };
}
