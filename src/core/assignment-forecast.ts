import { departingTrains, nextCivilDay, OUTSIDE_CALENDAR, type CalendarResult } from './calendar.ts';
import type { Assignment, AssignmentPhase, DateString, Item } from './model.ts';

export const stages = ['设计', '开发', '测试'] as const;

export function predecessors(row: Assignment, rows: readonly Assignment[]): string[] {
  if (row.predecessors) return row.predecessors;
  const counts = (phase: AssignmentPhase) => rows.filter((previous) =>
    previous.phase === phase && previous.side !== '不限' && !previous.cancelledOn).map(({ id }) => id);
  if (row.phase === '开发') return counts('设计');
  if (row.phase === '测试') {
    const development = counts('开发');
    return development.length ? development : counts('设计');
  }
  return [];
}

export function daysNeeded(row: Assignment): number {
  const perDay = (row.people ?? 0) * row.pct;
  return perDay > 0 ? Math.ceil((row.personDays ?? 0) / perDay) : 0;
}

export function maxDate(dates: readonly (DateString | undefined)[]): DateString | undefined {
  return dates.reduce<DateString | undefined>((last, date) => date && (!last || date > last) ? date : last, undefined);
}

export interface AssignmentForecast {
  from?: DateString;
  to?: DateString;
  days: DateString[];
  planEnd?: DateString;
  train?: string;
  late: boolean;
  overdue: boolean;
  outside: boolean;
  finished: boolean;
  finishedOn?: DateString;
  pendingPredecessors: string[];
  delayedByPredecessor?: boolean;
}

export function forecastsFor(item: Item, calendar: CalendarResult, today: DateString): Map<string, AssignmentForecast> {
  const rows = item.assignments ?? [];
  const workdays = calendar.workdays;
  const trains = departingTrains(calendar);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const result = new Map<string, AssignmentForecast>();
  const active = new Set<string>();
  const empty: AssignmentForecast = { days: [], late: false, overdue: false, finished: false, outside: false, pendingPredecessors: [] };

  function forecast(id: string): AssignmentForecast {
    const saved = result.get(id);
    if (saved) return saved;
    const row = byId.get(id);
    if (!row?.confirmed || active.has(id)) return empty;
    active.add(id);
    const linked = (row.phase === '配合测试' ? row.follows ?? [] : predecessors(row, rows));
    const dependencies = linked.flatMap((key) => byId.get(key)?.confirmed && !byId.get(key)?.cancelledOn ? [forecast(key)] : []);
    const pendingPredecessors = linked.filter((key) => byId.get(key)?.confirmed === false);
    let from: DateString | undefined;
    let planEnd: DateString | undefined;
    let finished = !!row.finished || !!row.actualFinish;
    let finishedOn = row.actualFinish;
    let outside = false;
    let delayedByPredecessor = false;
    if (row.phase === '配合测试') {
      from = dependencies.flatMap((entry) => entry.from ? [entry.from] : []).sort()[0];
      planEnd = maxDate(dependencies.map((entry) => entry.finished ? entry.finishedOn : entry.to));
      const cap = from && typeof row.span === 'number' ? workdays.nth(from, row.span) : undefined;
      if (cap && planEnd && planEnd > cap) planEnd = cap;
      if (!finished && dependencies.length && pendingPredecessors.length === 0 && dependencies.every((entry) => entry.finished)) {
        finished = true;
        finishedOn = planEnd;
      }
    } else {
      const previous = maxDate(dependencies.map((entry) => entry.finished ? entry.finishedOn : entry.to));
      const next = previous && workdays.next(previous);
      const own = maxDate([row.trialStart, item.dependencyReady, item.earliestStart]);
      const earliest = row.actualStart ?? row.manualStart ?? maxDate([own, next]);
      const outsidePredecessor = !row.actualStart && !row.manualStart && (dependencies.some((entry) => entry.outside) || !!previous && !next);
      if (!outsidePredecessor) from = earliest && (earliest < workdays.range.from ? workdays.days[0] : workdays.atOrAfter(earliest));
      delayedByPredecessor = !row.manualStart && !row.actualStart && !!row.planned && !!next && next > row.planned.from && next > (own ?? '');
      if (row.remainingAsOf && row.remaining != null) {
        const next = from && row.remainingAsOf < from ? from : workdays.next(row.remainingAsOf);
        planEnd = row.remaining === 0 ? row.remainingAsOf : next && workdays.nth(next, row.remaining);
      } else if (from) planEnd = workdays.nth(from, daysNeeded(row));
      outside = !finished && (outsidePredecessor || !!earliest && !planEnd);
    }
    const cancelled = row.cancelledOn ?? item.cancelledOn;
    const overdue = row.phase !== '配合测试' && !finished && !cancelled && !!planEnd && planEnd < today;
    const late = row.phase !== '配合测试' && !row.actualStart && !finished && !cancelled && !!from && from < today;
    let to = finished ? finishedOn : overdue || (cancelled && planEnd && planEnd < cancelled) ? cancelled ?? today
      : planEnd ?? (outside ? workdays.range.to : undefined);
    if (cancelled && to && cancelled < to) to = cancelled;
    const completedBeforeMigration = (item.closed || item.boardedTrain) && row.finished && !row.actualStart;
    const span = from && to && !completedBeforeMigration ? workdays.between(from < today ? today : from, to) : [];
    const dates = row.phase === '配合测试' ? span.filter((day) => dependencies.some((dep) => dep.days.includes(day))) : span;
    const train = row.side === '不限' || row.phase === '配合测试' || !item.withTrain || cancelled ? undefined
      : item.committedTrain === '双月版本' ? undefined
        : outside ? OUTSIDE_CALENDAR : to ? trains.find((train) => (row.side === '云侧' ? train.cloudSeal : train.seal) >= to)?.train ?? OUTSIDE_CALENDAR : undefined;
    const record = { from, to, planEnd, days: dates, train, outside, late, overdue, finished, finishedOn, pendingPredecessors, delayedByPredecessor };
    active.delete(id);
    result.set(id, record);
    return record;
  }
  for (const row of rows) forecast(row.id);
  return result;
}

/**
 * 改剩余天数的预填（7.19 节，W-52）：按计划到更新日期那天下班还剩几个工作日，即更新日期之后、到计划结束日为止（含）的工作日数。
 * 计划结束日是这次改以前的“计划结束(a)”（`AssignmentForecast.planEnd`）。
 */
export function remainingPrefill(planEnd: DateString, date: DateString, workdays: CalendarResult['workdays']): number {
  return date >= planEnd ? 0 : workdays.between(nextCivilDay(date), planEnd).length;
}

/** 做完日到封版还有几个工作日（不含做完那天）；过了封版的是负数（离封版，7.19 节，同调整班次的预览）。 */
export function workdaysToSeal(workdays: CalendarResult['workdays'], finish: DateString, seal: DateString): number {
  return finish <= seal ? workdays.between(nextCivilDay(finish), seal).length : -workdays.between(nextCivilDay(seal), finish).length;
}

/** 离封版按整条需求算（7.6 节“离封版的写法”，7.19 节）：已确认的上车承接里最晚做完的那条，各比自己截止侧的封版（云侧比云侧封版），
 *  算到封版的工作日数，过了的是负数；没有已确认的上车承接、班次没有封版的返回 null。需求详情、调整班次、改剩余天数的预览共用。 */
export function itemToSeal(item: Item, forecasts: ReadonlyMap<string, AssignmentForecast> | undefined, dated: CalendarResult['trains'][number] | undefined,
  workdays: CalendarResult['workdays']): number | null {
  if (!dated || 'problem' in dated) return null;
  const train = dated;
  let gap: number | null = null;
  for (const row of item.assignments ?? []) {
    const to = forecasts?.get(row.id)?.to;
    if (!to || !row.confirmed || row.phase === '配合测试' || row.side === '不限' || row.cancelledOn) continue;
    const n = workdaysToSeal(workdays, to, row.side === '云侧' ? train.cloudSeal ?? train.seal : train.seal);
    gap = gap === null ? n : Math.min(gap, n);
  }
  return gap;
}

export function boardingRows(item: Item): Assignment[] {
  return (item.assignments ?? []).filter((row) => !row.cancelledOn && row.phase !== '配合测试' && (!item.withTrain || row.side !== '不限'));
}

export function missedCandidate(calendar: CalendarResult, boarding?: { payload: Record<string, unknown> }): string | undefined {
  if (!boarding || boarding.payload.boardedTrain) return undefined;
  const trains = departingTrains(calendar);
  const explicit = trains.find(({ train }) => train === boarding.payload.nextTrain);
  const missed = calendar.trains.findIndex(({ train }) => train === boarding.payload.train);
  const next = missed === -1 ? undefined : calendar.trains.slice(missed + 1).find((train) => train.depart && !('problem' in train));
  return explicit?.train ?? next?.train ?? OUTSIDE_CALENDAR;
}

export function itemSummary(item: Item, forecasts: ReadonlyMap<string, AssignmentForecast>, releasedOn?: string, nextTrain?: string) {
  const rows = boardingRows(item);
  const marks: string[] = [];
  const unfinished = rows.filter((row) => !forecasts.get(row.id)?.finished);
  const unconfirmed = rows.filter((row) => !row.confirmed);
  const stage = stages.find((value) => unfinished.some((row) => row.phase === value));
  const stageRows = rows.filter((row) => row.phase === stage);
  const completed = stageRows.filter((row) => forecasts.get(row.id)?.finished).length;
  if (completed) marks.push(`${completed}/${stageRows.length} 组完成`);
  if (stage) for (const phase of stages.slice(stages.indexOf(stage) + 1)) {
    const group = rows.filter((row) => row.phase === phase);
    if (group.length && group.every((row) => forecasts.get(row.id)?.finished)) marks.push(`${phase}已完成`);
    else if (group.some((row) => row.actualStart || row.finished)) marks.push(`${phase}已开始`);
  }
  for (const phase of stages) {
    const count = unconfirmed.filter((row) => row.phase === phase).length;
    if (count > 0) marks.push(`${phase}待分配${count > 1 ? ` ${count} 组` : ''}`);
  }
  if (item.withTrain && item.assignments?.some((row) => row.side === '不限' && row.phase !== '配合测试' && !row.cancelledOn && !row.finished)) {
    marks.push('配置未完成');
  }
  const decision = item.decision ?? '待接纳';
  const status = decision === '跟踪中' ? item.closed ? '已完成' : '跟踪中' : decision !== '已接纳' ? decision
    : item.closed ? '已完成' : item.boardedTrain ? releasedOn ? '已发布' : '待发布'
      : !unfinished.length ? item.withTrain ? '待上车' : '已完成'
        : unconfirmed.length && !rows.some((row) => row.actualStart) ? '待分配'
          : stageRows.some((row) => row.actualStart) ? `${stage}中` : `待${stage}`;
  const trains = rows.map((row) => forecasts.get(row.id)?.train);
  const last = trains.includes(OUTSIDE_CALENDAR) ? OUTSIDE_CALENDAR : maxDate(trains);
  const estimate = last && (last === OUTSIDE_CALENDAR || nextTrain === OUTSIDE_CALENDAR ? OUTSIDE_CALENDAR : maxDate([last, nextTrain]));
  const train = item.boardedTrain ?? estimate;
  const delayed = !!train && !!item.committedTrain && item.committedTrain !== '双月版本' && !item.boardedTrain
    && !item.closed && decision === '已接纳' && (train === OUTSIDE_CALENDAR || train > item.committedTrain);
  return { status, marks, finish: maxDate(rows.map((row) => forecasts.get(row.id)?.to)), train, delayed,
    incomplete: !!item.withTrain && unconfirmed.length > 0, assigned: [rows.length - unconfirmed.length, rows.length] };
}
