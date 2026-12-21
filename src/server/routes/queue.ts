import { departingTrains } from '../../core/calendar.ts';
import { calculateCapacity } from '../../core/capacity.ts';
import type { BufferUse, Item, Sourced } from '../../core/model.ts';
import { createTrialEngine, type FeasibleTrial, type TrialInput, type TrialResult } from '../../core/trial.ts';
import { requireIdentity } from '../auth.ts';
import { badRequest, invalid, missing } from '../errors.ts';
import { dateValue, formatTrial, numeric, object, readJson, textValue, type RequestContext } from '../http.ts';
import { requirePermission } from '../permissions.ts';
import type { View } from '../views.ts';
import { reasonText, writeBase, type Body, type Draft } from '../write.ts';
import { estimated } from './items.ts';
import { savedTrialName } from '../saved-trials.ts';
import { queueSummary } from './queue-summary.ts';

function forItem(item: Item, extra: Partial<TrialInput> = {}): TrialInput {
  return {
    itemId: item.id, name: item.name,
    dev: { people: item.devPeople ?? 0, daysEach: item.devDaysEach ?? 0 },
    test: { people: item.testPeople ?? 0, daysEach: item.testDaysEach ?? 0 },
    earliestStart: item.earliestStart, dependency: item.dependency, dependencyReady: item.dependencyReady,
    cloud: item.cloud === '是', cloudDoneDate: item.cloudDoneDate, ...extra,
  };
}

function simulate(view: View, item: Item, result: FeasibleTrial, input: TrialInput): View {
  const items = new Map(view.state.items);
  const sourceRef = { seq: view.state.version + 1 };
  const value: Item = {
    ...item, status: '已接纳', startDate: result.start, remainingAsOf: undefined,
    committedTrain: result.train, devNames: [], testNames: [],
    devPeople: input.dev.people, devDaysEach: input.dev.daysEach,
    testPeople: input.test.people, testDaysEach: input.test.daysEach,
    plannedTestStart: result.testWait ? result.test.from ?? undefined : undefined,
  };
  items.set(item.id, { value, sourceRef, fieldSources: {} });
  const bufferUses = [...view.state.bufferUses, ...result.bufferUses.map((use): Sourced<BufferUse> =>
    ({ value: use, sourceRef, fieldSources: {} }))];
  const state = { ...view.state, items, bufferUses };
  return { ...view, state, capacity: calculateCapacity(state, view.calendar, view.today) };
}

function itemAt(view: View, id: string): Item {
  const item = view.state.items.get(id)?.value;
  if (!item) return missing(`需求 ${id} 不存在`);
  return item;
}

function requireReplanning(item: Item): void {
  if (item.status === '进行中' || (item.status === '已接纳' && item.remainingAsOf)) {
    invalid('已开工的需求不能让路或重新确认排期');
  }
  if (item.status !== '排队' && item.status !== '已接纳') invalid('只能给排队中或已确认排期且尚未开工的需求确认排期');
  if (item.committedTrain === '双月版本') invalid('双月版本需求不能通过排序会确认排期');
}

function chooseNames(requested: unknown, fallback: string[], candidates: string[], count: number, label: string): string[] {
  if (requested == null) return fallback.filter((name) => candidates.includes(name)).slice(0, count);
  if (!Array.isArray(requested) || requested.some((name) => typeof name !== 'string')) return badRequest(`${label}姓名必须是列表`);
  const names = requested as string[];
  if (names.length > count || new Set(names).size !== names.length) invalid(`${label}已定的人不能重复或多于人数`);
  if (names.some((name) => !candidates.includes(name))) invalid(`${label}姓名必须从本次算出的候选人中选择`);
  return names;
}

function acceptedDraft(
  item: Item, trial: FeasibleTrial, input: TrialInput, committedTrain: string, reason: string | null,
  names: { dev: string[]; test: string[] }, preconditions?: string, insertItemId?: string,
): Draft {
  return {
    target: { type: 'item', id: item.id }, kind: 'item.accept', reason,
    payload: {
      startDate: trial.start, committedTrain,
      dev: { ...input.dev, from: trial.dev.from, to: trial.dev.to, names: names.dev },
      test: { ...input.test, from: trial.test.from, to: trial.test.to, names: names.test },
      plannedTestStart: trial.testWait ? trial.test.from : null,
      preconditions: preconditions ?? null,
      ...(insertItemId ? { insertItemId } : {}),
    },
  };
}

function bufferDrafts(view: View, result: FeasibleTrial, reason: string | null): Draft[] {
  return result.bufferUses.map((usage, index) => ({
    kind: 'buffer.use', target: { type: 'buffer', id: `BU-${view.state.version + 1}-${index + 1}` },
    payload: { ...usage }, reason,
  }));
}

function ordered(view: View): Item[] {
  return [...view.state.items.values()].map(({ value }) => value)
    .filter((item) => item.status === '排队' && item.committedTrain !== '双月版本')
    .sort((a, b) => (a.queueOrder ?? Number.MAX_SAFE_INTEGER) - (b.queueOrder ?? Number.MAX_SAFE_INTEGER)
      || a.id.localeCompare(b.id));
}

function sequence(view: View, items: Item[]): { item: Item; result: TrialResult }[] {
  return items.map((item) => {
    const input = forItem(item);
    const result = createTrialEngine(view.capacity, view.calendar, input).run(false);
    if (result.feasible) view = simulate(view, item, result, input);
    return { item, result };
  });
}

export async function queueRoute(ctx: RequestContext): Promise<Body | undefined> {
  const [page, id, action] = ctx.path;
  const method = ctx.request.method;
  if (page === 'queue' && method === 'GET' && !id) {
    const items = ordered(ctx.view);
    const ready = items.filter(estimated);
    return { queue: ready, unestimated: items.filter((item) => !estimated(item)), results: sequence(ctx.view, ready), ...await queueSummary(ctx.view, ctx.store) };
  }
  if (page === 'trials' && id === 'saved' && method === 'GET' && !action) {
    return { trials: [...ctx.view.state.savedTrials.values()].map((entry) => ({ ...entry, name: savedTrialName(ctx.view, entry) })) };
  }
  const accept = page === 'items' && action === 'accept' && method === 'POST';
  const reorder = page === 'queue' && id === 'order' && method === 'PUT';
  const yieldItem = page === 'queue' && id === 'yield' && method === 'POST';
  const save = page === 'trials' && id === 'saved' && method === 'POST';
  const revoke = page === 'trials' && id === 'saved' && method === 'DELETE';
  const buffer = page === 'buffer' && id === 'use' && method === 'POST';
  if (!accept && !reorder && !yieldItem && !save && !revoke && !buffer) return undefined;

  const actor = requireIdentity(ctx);
  const body = await readJson(ctx.request);
  const baseVersion = writeBase(body);
  const insertId = yieldItem ? textValue(body.insertItemId ?? body.insertId, '插队需求') : undefined;
  const yieldId = yieldItem ? textValue(body.yieldItemId ?? body.yieldId, '让路需求') : undefined;
  const trialId = revoke ? textValue(body.trialId ?? action, '保存的结果编号') : undefined;
  const targets = accept ? [{ type: 'item', id }]
    : reorder ? [{ type: 'queue', id: 'order' }]
      : yieldItem && insertId && yieldId ? [{ type: 'item', id: insertId }, { type: 'item', id: yieldId }]
        : revoke && trialId ? [{ type: 'trial', id: trialId }] : undefined;
  type Prepared = { drafts: Draft[]; result: Body };
  const out = await ctx.writer({
    actor, client: ctx.client, baseVersion, targets, preview: ctx.preview,
    async prepare(view): Promise<Prepared> {
      if (accept) {
        requirePermission(actor, 'accept', '确认排期');
        const item = itemAt(view, id);
        requireReplanning(item);
        if (!estimated(item)) return invalid('请先填写完整估算');
        const start = dateValue(body.startDate, '开工日期');
        const dev = body.dev == null ? {} : object(body.dev, '开发');
        const test = body.test == null ? {} : object(body.test, '测试');
        const k = dev.people == null ? item.devPeople! : numeric(dev.people, '开发人数');
        const m = test.people == null ? item.testPeople ?? 0 : numeric(test.people, '测试人数');
        const input = forItem(item, {
          earliestStart: start ?? item.earliestStart,
          dev: { people: k, daysEach: dev.daysEach != null ? numeric(dev.daysEach, '每人开发天数')
            : Math.ceil(item.devPeople! * item.devDaysEach! / Math.max(1, k)) },
          test: { people: m, daysEach: test.daysEach != null ? numeric(test.daysEach, '每人测试天数') : item.testDaysEach! },
          useBuffer: body.useBuffer === true,
        });
        const result = createTrialEngine(view.capacity, view.calendar, input).run();
        if (!result.feasible || (start && start !== result.start)) return invalid('该开工日期已不可行，请重新算一下', { result });
        const trains = departingTrains(view.calendar);
        const index = trains.findIndex((train) => train.train === result.train);
        const current = item.status === '已接纳' ? trains.findIndex((train) => train.train === item.committedTrain) : -1;
        const committedTrain = textValue(body.committedTrain, '承诺班次') ?? trains[Math.max(current, index)]?.train;
        const chosen = trains.findIndex((train) => train.train === committedTrain);
        if (index < 0 || chosen < index) return invalid('承诺班次只能选算出的班次或更晚的发车班次');
        const reason = reasonText(body, true);
        const names = {
          dev: chooseNames(dev.names, item.status === '已接纳' ? item.devNames ?? [] : [], result.dev.candidates, k, '开发'),
          test: chooseNames(test.names, item.status === '已接纳' ? item.testNames ?? [] : [], result.test.candidates, m, '测试'),
        };
        return {
          result: { id, committedTrain, trial: result, names },
          drafts: [acceptedDraft(item, result, input, committedTrain!, reason, names, textValue(body.preconditions, '前提条件')),
            ...bufferDrafts(view, result, reason)],
        };
      }
      if (reorder) {
        requirePermission(actor, 'queue', '调排队顺序');
        const ids = body.ids;
        if (!Array.isArray(ids) || ids.some((key) => typeof key !== 'string')) return badRequest('ids 必须是编号列表');
        const current = ordered(view);
        const distinct = new Set(ids);
        if (ids.length !== current.length || distinct.size !== current.length || current.some((record) => !distinct.has(record.id))) {
          return invalid('排队顺序必须包含当前所有排队需求');
        }
        return { result: { ids }, drafts: [{ kind: 'queue.reorder', target: { type: 'queue', id: 'order' }, payload: { ids }, reason: reasonText(body) }] };
      }
      if (yieldItem) {
        requirePermission(actor, 'queue', '让路');
        if (!insertId || !yieldId || insertId === yieldId) return badRequest('请填写两个不同的需求编号');
        const inserted = itemAt(view, insertId);
        const yielding = itemAt(view, yieldId);
        requireReplanning(yielding);
        if (inserted.status !== '排队' || yielding.status !== '已接纳') return invalid('插队需求应为排队中，让路需求应为已确认排期');
        const without = new Map(view.state.items);
        without.delete(yieldId);
        const state = { ...view.state, items: without };
        const firstView = { ...view, state, capacity: calculateCapacity(state, view.calendar, view.today) };
        const firstInput = forItem(inserted);
        const first = createTrialEngine(firstView.capacity, view.calendar, firstInput).run(false);
        if (!first.feasible || first.train === '超出日历范围') return invalid('插队需求排不进可用班次', { trial: first });
        const shifted = simulate(firstView, inserted, first, firstInput);
        const laterInput = forItem(yielding);
        const later = createTrialEngine(shifted.capacity, view.calendar, laterInput).run(false);
        if (!later.feasible || later.train === '超出日历范围') return invalid('让路需求排不进可用班次', { trial: later });
        const reason = reasonText(body, !ctx.preview);
        const drafts = [
          acceptedDraft(inserted, first, firstInput, first.train, reason, { dev: [], test: [] }),
          acceptedDraft(yielding, later, laterInput, later.train, reason, {
            dev: (yielding.devNames ?? []).filter((name) => later.dev.candidates.includes(name)),
            test: (yielding.testNames ?? []).filter((name) => later.test.candidates.includes(name)),
          }, undefined, insertId),
        ];
        return { result: { trials: [first, later] }, drafts };
      }
      if (save) {
        requirePermission(actor, 'saveTrial', '保存这次结果');
        const trial = formatTrial(body, view).result;
        const itemId = textValue(body.itemId, '需求编号');
        const name = itemId ? view.state.items.get(itemId)?.value.name ?? null : textValue(body.name, '名称') ?? null;
        const all = (await ctx.store.listEntries()).filter((entry) => entry.kind === 'trial.save');
        const nextId = `TR-${String(all.length + 1).padStart(4, '0')}`;
        return { result: { trialId: nextId, trial, name }, drafts: [{
          kind: 'trial.save', target: { type: itemId ? 'item' : 'trial', id: itemId ?? nextId },
          payload: { trialId: nextId, ...trial, name }, reason: reasonText(body),
        }] };
      }
      if (revoke) {
        const saved = trialId ? view.state.savedTrials.get(trialId) : undefined;
        if (!saved) return missing('保存的结果不存在');
        const own = actor.id === saved.by;
        requirePermission(actor, 'revokeTrial', own ? '撤销自己保存的结果' : '撤销别人保存的结果', { own });
        return { result: { trialId, name: savedTrialName(view, saved) }, drafts: [{
          kind: 'entry.revoke', target: { type: 'trial', id: trialId! }, payload: { seq: saved.seq }, reason: reasonText(body, true),
        }] };
      }
      requirePermission(actor, 'buffer', '动用预留人手');
      const from = dateValue(body.from, '开始日期');
      const to = dateValue(body.to, '结束日期');
      const people = numeric(body.people, '动用人数');
      const pool = body.pool ?? '开发';
      if (!from || !to || from < view.today || !view.calendar.workdays.between(from, to).length
        || !Number.isSafeInteger(people) || people < 1 || (pool !== '开发' && pool !== '测试')) {
        return invalid('请填写今天及以后的工作日范围、所在组和正整数人数');
      }
      return { result: { from, to, people, pool }, drafts: [{
        kind: 'buffer.use', target: { type: 'buffer', id: `BU-${view.state.version + 1}` },
        payload: { from, to, people, pool }, reason: reasonText(body, true),
      }] };
    },
  });
  return { ...out.result, dataVersion: out.version, notices: out.notices, impact: out.impact };
}
