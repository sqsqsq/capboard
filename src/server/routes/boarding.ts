import { departingTrains, nextCivilDay, OUTSIDE_CALENDAR, type DatedTrain } from '../../core/calendar.ts';
import type { Item } from '../../core/model.ts';
import { itemTiming } from '../../core/occupancy.ts';
import { replay } from '../../data/replay.ts';
import { requireIdentity } from '../auth.ts';
import { badRequest, invalid, missing } from '../errors.ts';
import { dateValue, numeric, personDaysValue, readJson, textValue, type RequestContext } from '../http.ts';
import { requirePermission } from '../permissions.ts';
import type { View } from '../views.ts';
import { reasonText, writeBase, type Body } from '../write.ts';
import { boardingRows } from '../../core/assignment-forecast.ts';
import { assignmentView } from './pool-views.ts';
import { deliveryEntries, releasedOn, trainCommitments } from './delivery-review.ts';

function nextTrains(view: View, train: string) {
  const trains = departingTrains(view.calendar);
  return trains.slice(trains.findIndex((entry) => entry.train === train) + 1);
}

function onChecklist(item: Item, train: string, view: View): boolean {
  if (view.pooled) return !!item.withTrain && item.decision === '已接纳' && !item.closed && item.committedTrain !== '双月版本' && !item.boardedTrain
    && (item.committedTrain === train || view.pooled.items.get(item.id)?.train === train);
  return item.type === '需求' && item.committedTrain !== '双月版本' && item.status !== '已取消'
    && (item.boardedTrain ? item.boardedTrain === train
      : item.committedTrain === train || view.capacity.forecasts.get(item.id)?.train === train);
}

export function checklist(view: View, train: DatedTrain) {
  const all = [...view.state.items.values()].map(({ value }) => value);
  const items = all.filter((item) => onChecklist(item, train.train, view));
  const actual = releasedOn(view, train.train);
  const boarded = all.filter((item) => item.boardedTrain === train.train).map(({ id, name }) => ({ id, name,
    marks: view.pooled?.items.get(id)?.marks ?? [] }));
  return {
    boarding: items.map((item) => {
      const boarding = view.state.boarding.get(item.id);
      const summary = view.pooled?.items.get(item.id);
      return {
        id: item.id, name: item.name, committedTrain: item.committedTrain, boardedTrain: item.boardedTrain,
        expectedTrain: view.pooled ? summary?.train : view.capacity.forecasts.get(item.id)?.train, seal: train.seal,
        status: summary?.status, ready: summary?.status === '待上车', marks: summary?.marks,
        assignments: view.pooled && boardingRows(item).map((row) => ({ ...assignmentView(view, row), seal: row.side === '云侧' ? train.cloudSeal : train.seal })),
        ...(item.cloud === '是' ? { cloudSeal: train.cloudSeal, cloudDoneDate: item.cloudDoneDate } : {}),
        acceptance: item.acceptance,
        ...(boarding?.payload.train === train.train && !item.boardedTrain ? {
          missed: { reason: boarding.reason, nextTrain: boarding.payload.nextTrain ?? OUTSIDE_CALENDAR },
        } : {}),
      };
    }),
    boarded: view.pooled ? boarded : boarded.map(({ id, name }) => ({ id, name })),
    nextTrains: nextTrains(view, train.train).map((entry) => entry.train),
    ...(view.pooled ? { releasedOn: actual, awaitingRelease: view.today > train.release && !actual } : {}),
  };
}

async function report(ctx: RequestContext, train: DatedTrain) {
  const { view } = ctx;
  const { workdays, scheduleFrom } = view.calendar;
  const entries = await deliveryEntries(ctx);
  const release = view.pooled ? releasedOn(view, train.train) : train.release;
  const leadTimes = [...view.state.items.values()].flatMap(({ value: item }) => item.boardedTrain !== train.train
    || !item.proposedOn || !release || item.committedTrain === '双月版本' ? [] : [{
      id: item.id, name: item.name, proposedOn: item.proposedOn, release,
      workdays: workdays.between(nextCivilDay(item.proposedOn), release).length,
    }]);
  const misses = new Map<string, { id: string; name: string; reason: string | null | undefined }>();
  for (const entry of entries) {
    if (entry.kind !== 'train.boarding' || entry.payload.train !== train.train) continue;
    if (entry.payload.boardedTrain) { misses.delete(entry.target.id); continue; }
    if (entry.payload.committedTrain !== train.train) continue;
    const item = view.state.items.get(entry.target.id)?.value;
    if (item) misses.set(item.id, { id: item.id, name: item.name, reason: entry.reason });
  }
  const trains = departingTrains(view.calendar);
  const prior = trains[trains.findIndex((entry) => entry.train === train.train) - 1];
  const from = prior ? nextCivilDay(prior.seal) : scheduleFrom;
  let maximumConcurrent = 0;
  for (const day of workdays.between(from, train.seal)) {
    if (day >= view.today) break;
    const occupied = view.capacity.daily.get(day);
    const frozen = view.pooled?.daily.get(day);
    if (!occupied && !frozen) continue;
    const historical = replay(entries.filter((entry) => entry.at.slice(0, 10) <= day)).items;
    const sources = frozen ? new Set(Object.values(frozen.sources ?? {}).flat().flatMap((source) => source.itemId ? [source.itemId] : []))
      : new Set(occupied ? [...occupied.开发.occupations, ...occupied.测试.occupations].map((entry) => entry.sourceId) : []);
    const count = [...sources].filter((id) => {
      const item = historical.get(id)?.value;
      return item?.type === '需求' && item.committedTrain !== '双月版本';
    }).length;
    maximumConcurrent = Math.max(maximumConcurrent, count);
  }
  const fill = { ...view.state.reports.get(train.train)?.payload };
  if (view.pooled && typeof fill.fullTestPersonDays === 'number') fill.fullTestPersonDays /= 100;
  return { train: train.train, from, through: train.seal, leadTimes, misses: [...misses.values()], maximumConcurrent, fill,
    ...(view.pooled ? { releasedOn: release, awaitingRelease: checklist(view, train).awaitingRelease,
      ...trainCommitments(view, train.train, entries) } : {}) };
}

export async function boardingRoute(ctx: RequestContext): Promise<Body | undefined> {
  const [resource, id, action] = ctx.path;
  if (resource !== 'trains' || !id || (action !== 'boarding' && action !== 'report')) return undefined;
  const train = departingTrains(ctx.view.calendar).find((entry) => entry.train === id);
  if (!train) return missing(`发车班次 ${id} 不存在`);
  if (action === 'report' && ctx.request.method === 'GET') return report(ctx, train);
  if (ctx.request.method !== (action === 'report' ? 'PUT' : 'POST')) return undefined;
  const actor = requireIdentity(ctx);
  requirePermission(actor, 'boarding', action === 'report' ? '补填发车报告' : '封版检查');
  const body = await readJson(ctx.request);
  const itemId = action === 'boarding' ? textValue(body.itemId, '事务编号') : undefined;
  if (action === 'boarding' && !itemId) return badRequest('请填写事务编号');
  const target = itemId ? { type: 'item', id: itemId } : { type: 'report', id };
  const result = await ctx.writer<Body>({
    actor, client: ctx.client, baseVersion: writeBase(body), targets: [target], preview: ctx.preview,
    prepare(view) {
      if (action === 'report') {
        const fill = { ...view.state.reports.get(id)?.payload };
        if (view.pooled && Object.hasOwn(body, 'releasedOn')) {
          const day = dateValue(body.releasedOn, '实际发布日');
          if (!day || day < train.seal || day > view.today) invalid(`实际发布日不能早于端侧封版日（${train.seal}），也不能晚于今天（${view.today}）`);
          fill.releasedOn = day;
        }
        if (body.onTime != null) {
          if (typeof body.onTime !== 'boolean') return badRequest('是否按时发车请填是或否');
          fill.onTime = body.onTime;
        }
        for (const [key, label] of [['fullTestPersonDays', '全量测试实际人天'], ['defects', '发布后缺陷']] as const) {
          if (body[key] == null) continue;
          const value = view.pooled && key === 'fullTestPersonDays' ? personDaysValue(body[key], label) : numeric(body[key], label);
          if (value < 0 || (key === 'defects' && !Number.isSafeInteger(value))) return invalid(`${label}不能为负，缺陷条数填整数`);
          fill[key] = value;
        }
        return { drafts: [{ kind: 'report.fill', target, payload: fill, reason: reasonText(body) }], result: { fill: view.pooled && typeof fill.fullTestPersonDays === 'number'
          ? { ...fill, fullTestPersonDays: fill.fullTestPersonDays / 100 } : fill } };
      }
      const item = view.state.items.get(target.id)?.value;
      const upcoming = nextTrains(view, id);
      const payload: Body = { train: id, committedTrain: item?.committedTrain ?? null };
      let reason: string | null;
      if (body.boarded === true) {
        if (view.pooled) {
          if (!item || view.pooled.items.get(item.id)?.status !== '待上车') return invalid('需求还不是待上车，不能记上车');
        } else if (!item?.acceptance) return invalid('还没登记验收通过，不能记上车');
        if (body.merged !== true) return invalid('没有勾选已按各侧截止合入主干');
        payload.boardedTrain = id;
        payload.merged = true;
        if (!view.pooled && item) payload.todayPhase = itemTiming(item, view.calendar.workdays, view.today).phaseToday;
        reason = reasonText(body);
      } else if (body.boarded === false) {
        const next = textValue(body.nextTrain, '下一候选班次');
        if (upcoming.length ? !upcoming.some((candidate) => candidate.train === next) : !!next) {
          return invalid(upcoming.length ? '下一候选班次必填，必须是本班之后的发车班次' : '本班之后超出日历范围，下一候选班次留空');
        }
        payload.nextTrain = next ?? null;
        reason = reasonText(body, true);
      } else return badRequest('请选择上车或本班未上车');
      if (!item || !onChecklist(item, id, view) || item.boardedTrain) return invalid('这条需求不能在本班记录上车结论');
      return { drafts: [{ kind: 'train.boarding', target, payload, reason }], result: { id: target.id, ...payload } };
    },
  });
  return { ...result.result, dataVersion: result.version, notices: result.notices, impact: result.impact };
}
