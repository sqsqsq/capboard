import { calculateCalendar, previousCivilDay, trainParamDefaults } from '../../core/calendar.ts';
import { boardingRows, itemToSeal } from '../../core/assignment-forecast.ts';
import type { CalendarConfig, Train } from '../../core/calendar.ts';
import { confirmKey, confirmValues, fieldNames, groupFields, groupOf, trainYear, type ConfirmGroup } from '../../core/calendar-confirm.ts';
import type { Item, TrainParam } from '../../core/model.ts';
import { requireIdentity } from '../auth.ts';
import { ApiError, badRequest, invalid } from '../errors.ts';
import { dateValue, numeric, object, personDaysValue, readJson, textValue, type RequestContext } from '../http.ts';
import { requirePermission } from '../permissions.ts';
import { buildView, type View } from '../views.ts';
import { conflictRows, fieldChanges, reasonText, writeBase, type Body } from '../write.ts';

export async function calendarMutation(ctx: RequestContext, config: CalendarConfig): Promise<Body | undefined> {
  const [resource, group, train] = ctx.path;
  if (ctx.request.method === 'POST' && resource === 'calendar' && group === 'confirm' && !train) return confirmCalendar(ctx, config);
  if (ctx.request.method !== 'PUT' || resource !== 'calendar' || group !== 'trains' || !train) return undefined;
  const actor = requireIdentity(ctx);
  const body = await readJson(ctx.request);
  const target = { type: 'train', id: train };
  const values: Body = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === 'baseVersion' || key === 'reason') continue;
    if (key === 'fullTestDays' || key === 'fullTestPersonDays' || key === 'fullTestShares') requirePermission(actor, 'trainTesting', '改全量测试参数');
    else if (key === 'devFixPersonDays' || key === 'devFixShares') requirePermission(actor, 'trainDevelopment', '改开发修问题总人天和分摊');
    else if (['releaseDate', 'cloudAheadDays', 'crowdDays', 'depart', 'note'].includes(key)) requirePermission(actor, 'train', '调班次参数');
    else badRequest(`未知班次参数 ${key}`);
    if (key === 'releaseDate') values[key] = dateValue(value, '发布日') ?? null;
    else if (key === 'note') values[key] = textValue(value, '备注') ?? null;
    else if (key === 'depart') {
      if (value != null && value !== '是' && value !== '否') invalid('是否发车请填是或否');
      values[key] = value ?? null;
    } else if (key === 'fullTestShares' || key === 'devFixShares') {
      values[key] = value == null ? null : Object.fromEntries(Object.entries(object(value, key)).map(([pool, number]) => {
        const share = personDaysValue(number);
        if (share < 0) invalid('分摊人天不能小于 0');
        return [pool, share];
      }));
    } else if (key === 'fullTestPersonDays' || key === 'devFixPersonDays') values[key] = value == null ? null : personDaysValue(value) / (ctx.view.pooled ? 1 : 100);
    else values[key] = value == null ? null : numeric(value, key);
  }
  const out = await ctx.writer({
    actor, targets: [target], client: ctx.client, baseVersion: writeBase(body), preview: ctx.preview,
    prepare(view) {
      const existing = view.state.trainParams.get(train);
      const payload = fieldChanges((existing?.value ?? {}) as Body, values);
      const reason = reasonText(body, true);
      for (const [key, category] of [['fullTestShares', '测试'], ['devFixShares', '开发']] as const) {
        if (values[key] == null) continue;
        for (const poolId of Object.keys(values[key] as object)) {
          const pool = view.state.pools.get(poolId)?.value;
          if (pool?.category !== category || pool.pending) invalid('请选有可投入人手的同类组填写分摊');
        }
      }
      const params = new Map(view.state.trainParams);
      // 清空的字段同重放一样去掉（改后的整套数要算分摊，null 进不了分摊）
      params.set(train, { value: Object.fromEntries(Object.entries({ ...existing?.value, ...values, train }).filter(([, value]) => value != null)) as unknown as TrainParam,
        sourceRef: { seq: view.state.version + 1 }, fieldSources: {} });
      const result = calculateCalendar(config, params, view.pooled ? 100 : 1);
      const oldProblems = new Set(view.calendar.problems.map((entry) => entry.message));
      const problems = result.problems.filter((entry) => !oldProblems.has(entry.message));
      if (problems.length) invalid(problems[0].message, { problems });
      const next = result.trains.find((value) => value.train === train);
      const blockers = next?.depart === false ? [...view.state.items.values()]
        .filter(({ value }) => value.committedTrain === train && (value.decision ? value.withTrain && value.decision === '已接纳' && !value.closed
          : value.status === '已接纳' || value.status === '进行中'))
        .map(({ value }) => ({ id: value.id, name: value.name })) : [];
      if (blockers.length && !ctx.preview) invalid(`${blockers.map((item) => item.name).join('、')}承诺的是 ${train}，请先改承诺`, { blockers });
      const oldTrain = view.calendar.trains.find((value) => value.train === train);
      const after = buildView({ ...view.state, trainParams: params }, config, view.today);
      return {
        drafts: Object.keys(payload).length ? [{ kind: 'train.param', target, reason,
          payload: { ...payload, defaults: trainParamDefaults(config, train, Object.keys(payload), view.pooled ? 100 : 1) } }] : [],
        result: { oldTrain, train: next, blockers, ...trainDates(oldTrain, next), items: committedItems(view, after, train),
          confirmation: confirmationOf(view, train, Object.keys(payload)), shared: { now: sharedOf(view, train), after: sharedOf(after, train) } },
      };
    },
  });
  return { ...out.result, dataVersion: out.version, impact: out.impact, notices: out.notices };
}

/** 预览“会变的日子”（W-48）：封版、云侧封版、全量测试、众测、发布日，以及云侧众测、云侧发布；变了的进 dates，没变的进 unchanged。 */
const dateNames = [['cloudSeal', '云侧封版'], ['seal', '封版'], ['fullTestDays', '全量测试'], ['crowd', '众测'], ['release', '发布日'],
  ['cloudCrowd', '云侧众测'], ['cloudRelease', '云侧发布']] as const;
function trainDates(before: Train | undefined, after: Train | undefined) {
  const read = (train: Train | undefined, field: typeof dateNames[number][0]) => train && !('problem' in train) ? train[field] : undefined;
  const rows = dateNames.map(([field, name]) => ({ field, name, now: read(before, field), after: read(after, field) }));
  const same = (row: typeof rows[number]) => JSON.stringify(row.now) === JSON.stringify(row.after);
  return { dates: rows.filter((row) => !same(row)), unchanged: rows.filter(same).map(({ field, name, now }) => ({ field, name, value: now })) };
}

/** 承诺这一班的需求（W-49）：做完、离封版、预计，各写现在和改后。离封版同网页的离封版写法（itemToSeal）。
 *  依据不完整的（D-165，7.6 节）另带 incomplete 和还没分配的阶段 missing，网页照“依据不完整的写法”写“算不出”“至少 ……”。
 *  last 是改后最晚做完的那段已确认上车承接（阶段、指定的人、池），网页写“测试 1 测完”。 */
function committedItems(before: View, after: View, train: string) {
  const committed = [...before.state.items.values()].map(({ value }) => value).filter((item) => item.committedTrain === train
    && (item.decision ? item.decision === '已接纳' && !item.closed && !item.cancelledOn : item.status === '已接纳' || item.status === '进行中'));
  const measure = (view: View, item: Item) => {
    if (!view.pooled) {
      const forecast = view.capacity.forecasts.get(item.id);
      return { finish: forecast?.test.at(-1) ?? forecast?.dev.at(-1), toSeal: forecast?.margin ?? null, forecast: forecast?.train, incomplete: false };
    }
    const dated = view.calendar.trains.find((value) => value.train === train);
    const summary = view.pooled.items.get(item.id);
    return { finish: summary?.finish, toSeal: itemToSeal(item, view.pooled.forecasts.get(item.id), dated, view.calendar.workdays),
      forecast: summary?.train, incomplete: !!summary?.incomplete };
  };
  const lastOf = (item: Item) => {
    const forecasts = after.pooled?.forecasts.get(item.id);
    const rows = boardingRows(item).filter((row) => row.confirmed && forecasts?.get(row.id)?.to);
    const row = rows.reduce<typeof rows[number] | undefined>((best, one) => !best || forecasts!.get(one.id)!.to! > forecasts!.get(best.id)!.to! ? one : best, undefined);
    return row && { phase: row.phase, names: (row.named ?? []).map((id) => after.state.people.get(id)?.value.name ?? id),
      poolName: row.poolId ? after.state.pools.get(row.poolId)?.value.name : undefined };
  };
  return committed.map((item) => {
    const [now, next] = [measure(before, item), measure(after, item)];
    const missing = ['设计', '开发', '测试'].filter((phase) => boardingRows(item).some((row) => !row.confirmed && row.phase === phase));
    return { id: item.id, name: item.name, finish: { now: now.finish, after: next.finish },
      toSeal: { now: now.toSeal, after: next.toSeal }, forecast: { now: now.forecast, after: next.forecast },
      incomplete: { now: now.incomplete, after: next.incomplete }, missing, last: lastOf(item) };
  });
}

/** 这一班的全量测试、开发修问题怎么分到各池（人力块“全量测试 9 人天摊到 4 天：测试每天 3 → 2.25 人”）：
 *  总人天、摊到几个工作日、各池分到的人天（单位人天）。日子同 pool-capacity 的分摊。 */
function sharedOf(view: View, train: string) {
  const dated = view.calendar.trains.find((value) => value.train === train);
  if (!view.pooled || !dated || 'problem' in dated) return [];
  const scale = 100;
  const days = (category: string) => category === '测试' ? dated.fullTestDays.length
    : dated.fullTestDays.length ? view.calendar.workdays.between(dated.fullTestDays[0], previousCivilDay(dated.release)).length : 0;
  return view.pooled.shared.filter((row) => row.train === train).map((row) => ({ category: row.category, budget: row.budget / scale, days: days(row.category),
    pools: Object.entries(row.totals).map(([pool, amount]) => ({ pool, name: view.state.pools.get(pool)?.value.name ?? pool, personDays: amount / scale })) }));
}

/** 这次改到的组的确认状态（“确认和记录”块）：已确认的保存以后不撤销，未确认的照样未确认。 */
function confirmationOf(view: View, train: string, fields: readonly string[]) {
  const year = trainYear(train);
  const groups = [...new Set(fields.flatMap((field) => groupOf(field) ?? []))];
  return year ? groups.map((group) => {
    const confirm = view.state.confirmations.get(confirmKey(year, group));
    return confirm ? { year, group, status: '已确认', seq: confirm.seq, by: confirm.by, byName: confirm.byName, at: confirm.at }
      : { year, group, status: '未确认' };
  }) : [];
}

/** POST /calendar/confirm（7.20 节，8.2 节）：确认某一年度的一组，写一条 train.confirm，只是标记，不改数，不发通知。
 *  baseVersion 以后这一年度这一组的格子被改过（网页、CLI、导入）的 409，带 conflicts；另一组改了不冲突。 */
async function confirmCalendar(ctx: RequestContext, config: CalendarConfig): Promise<Body> {
  const actor = requireIdentity(ctx);
  const body = await readJson(ctx.request);
  const group = body.group as ConfirmGroup;
  if (group !== 'plan' && group !== 'test') return badRequest('group 请填 plan 或 test');
  requirePermission(actor, group === 'plan' ? 'train' : 'trainTesting', group === 'plan' ? '确认发布计划' : '确认测试和修问题的人天');
  const year = Number(body.year);
  if (!Number.isSafeInteger(year)) return badRequest('year 请填年度，如 2027');
  const baseVersion = writeBase(body);
  const out = await ctx.writer({
    actor, client: ctx.client, baseVersion, preview: ctx.preview,
    async prepare(view) {
      const trains = view.calendar.trains.map((value) => value.train).filter((value) => trainYear(value) === year);
      if (!trains.length) invalid(`日历里没有 ${year} 年度的班次`);
      // 改前改后同别的 409，取改动记录的重放（conflictRows）；每条另带班次
      const all = await ctx.store.listEntries();
      const collisions = all.filter((entry) => entry.seq > baseVersion && entry.kind === 'train.param' && trains.includes(entry.target.id)
        && Object.keys(entry.payload).some((field) => groupFields[group].includes(field)));
      const trainOf = new Map(collisions.map((entry) => [entry.seq, entry.target.id]));
      const conflicts = conflictRows(all, collisions, [], actor, ctx.accounts).filter((row) => row.field && groupFields[group].includes(row.field))
        .map((row) => ({ ...row, field: row.field!, train: trainOf.get(row.seq)! }));
      if (conflicts.length) {
        const first = conflicts[0];
        throw new ApiError(409, 'VERSION_CONFLICT', `没确认上：你打开以后，${first.byName} 改过 ${first.train} 的${fieldNames[first.field] ?? first.field}。`
          + '确认要记下你看过的值，请看一遍再确认。', { conflicts });
      }
      const values = confirmValues(config, view.state.trainParams, trains, group, view.pooled ? 100 : 1);
      return { drafts: [{ kind: 'train.confirm', target: { type: 'calendar-year', id: String(year) }, payload: { group, values }, reason: reasonText(body) }],
        result: { year, group, trains, values } };
    },
  });
  return { ...out.result, dataVersion: out.version, notices: out.notices };
}
