import { calculateCalendar } from '../../core/calendar.ts';
import type { CalendarConfig } from '../../core/calendar.ts';
import type { TrainParam } from '../../core/model.ts';
import { requireIdentity } from '../auth.ts';
import { badRequest, invalid } from '../errors.ts';
import { dateValue, numeric, readJson, textValue, type RequestContext } from '../http.ts';
import { requirePermission } from '../permissions.ts';
import { fieldChanges, reasonText, writeBase, type Body } from '../write.ts';

export async function calendarMutation(ctx: RequestContext, config: CalendarConfig): Promise<Body | undefined> {
  const [resource, group, train] = ctx.path;
  if (ctx.request.method !== 'PUT' || resource !== 'calendar' || group !== 'trains' || !train) return undefined;
  const actor = requireIdentity(ctx.who);
  const body = await readJson(ctx.request);
  const target = { type: 'train', id: train };
  const values: Body = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === 'baseVersion' || key === 'reason') continue;
    if (key === 'fullTestDays' || key === 'fullTestPersonDays') requirePermission(actor, 'trainTesting', '改全量测试参数');
    else if (key === 'devFixPersonDays') requirePermission(actor, 'trainDevelopment', '改开发修问题总人天');
    else if (['releaseDate', 'cloudAheadDays', 'crowdDays', 'depart', 'note'].includes(key)) requirePermission(actor, 'train', '调班次参数');
    else badRequest(`未知班次参数 ${key}`);
    if (key === 'releaseDate') values[key] = dateValue(value, '发布日') ?? null;
    else if (key === 'note') values[key] = textValue(value, '备注') ?? null;
    else if (key === 'depart') {
      if (value != null && value !== '是' && value !== '否') invalid('是否发车请填是或否');
      values[key] = value ?? null;
    } else values[key] = value == null ? null : numeric(value, key);
  }
  const out = await ctx.writer({
    actor, targets: [target], client: ctx.client, baseVersion: writeBase(body), preview: ctx.preview,
    prepare(view) {
      const existing = view.state.trainParams.get(train);
      const payload = fieldChanges((existing?.value ?? {}) as Body, values);
      const reason = reasonText(body, true);
      const params = new Map(view.state.trainParams);
      params.set(train, { value: { ...existing?.value, ...values, train } as TrainParam,
        sourceRef: { seq: view.state.version + 1 }, fieldSources: {} });
      const result = calculateCalendar(config, params);
      const oldProblems = new Set(view.calendar.problems.map((entry) => entry.message));
      const problems = result.problems.filter((entry) => !oldProblems.has(entry.message));
      if (problems.length) invalid(problems[0].message, { problems });
      const next = result.trains.find((value) => value.train === train);
      const blockers = next?.depart === false ? [...view.state.items.values()]
        .filter(({ value }) => value.committedTrain === train && (value.status === '已接纳' || value.status === '进行中'))
        .map(({ value }) => ({ id: value.id, name: value.name })) : [];
      if (blockers.length && !ctx.preview) invalid(`${blockers.map((item) => item.name).join('、')}承诺的是 ${train}，请先改承诺`, { blockers });
      return {
        drafts: Object.keys(payload).length ? [{ kind: 'train.param', target, payload, reason }] : [],
        result: { oldTrain: view.calendar.trains.find((value) => value.train === train), train: next, blockers },
      };
    },
  });
  return { ...out.result, dataVersion: out.version, impact: out.impact };
}
