import type { Item, Person } from '../../core/model.ts';
import { requestFields } from '../../core/request-fields.ts';
import { forecast, itemTiming, phaseForRemaining, planItem } from '../../core/occupancy.ts';
import { requireIdentity } from '../auth.ts';
import { ApiError, badRequest, invalid, missing } from '../errors.ts';
import { dateValue, formatTrial, numeric, readJson, textValue, type RequestContext } from '../http.ts';
import { inTestNames, isProposer, requirePermission, type Action } from '../permissions.ts';
import { fieldChanges, reasonText, writeBase, type Body, type Draft } from '../write.ts';
import type { View } from '../views.ts';

const devFields = ['devPeople', 'devDaysEach', 'earliestStart', 'cloudDoneDate'] as const;
const testFields = ['testPeople', 'testDaysEach'] as const;
const teamFields = ['group', 'startDate', 'committedTrain', 'note', 'plannedTestStart'] as const;
const statuses = ['排队', '退回', '已接纳', '进行中', '已完成', '已取消'] as const;
const dateFields = ['proposedOn', 'expectedRelease', 'dependencyReady', 'earliestStart', 'startDate', 'plannedTestStart', 'cloudDoneDate', 'remainingAsOf'];
const amountFields = ['devPeople', 'devDaysEach', 'testPeople', 'testDaysEach', 'queueOrder'];
const nameFields = ['devNames', 'testNames'];
const asBody = (value: object) => value as Body;

export function lastItemId(items: Iterable<string>): number {
  let latest = 0;
  for (const id of items) {
    const match = /^SW-(\d+)$/.exec(id);
    if (match) latest = Math.max(latest, Number(match[1]));
  }
  return latest;
}

export function nextQueueOrder(items: Iterable<Item>): number {
  let last = 0;
  for (const item of items) if (item.status === '排队') last = Math.max(last, item.queueOrder ?? 0);
  return last + 1;
}

export function itemFields(body: Body, permitted: readonly string[]): Body {
  const values: Body = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === 'baseVersion' || key === 'reason') continue;
    if (!permitted.includes(key)) badRequest(`不能在这个接口设置 ${key}`);
    if (dateFields.includes(key)) values[key] = dateValue(value, key) ?? null;
    else if (amountFields.includes(key)) {
      if (value == null) values[key] = null;
      else {
        const amount = numeric(value, key);
        const min = key === 'devPeople' || key === 'queueOrder' ? 1 : 0;
        if (!Number.isSafeInteger(amount) || amount < min) invalid(`${key} 必须是大于或等于 ${min} 的整数`);
        values[key] = amount;
      }
    } else if (nameFields.includes(key)) {
      if (value != null && (!Array.isArray(value) || value.some((name) => typeof name !== 'string' || !name.trim()))) {
        badRequest(`${key} 必须是姓名列表`);
      }
      values[key] = value ?? [];
    } else if (key === 'cloud' && typeof value === 'boolean') values[key] = value ? '是' : '否';
    else values[key] = textValue(value, key) ?? null;
  }
  return values;
}

export function estimated(item: Item): boolean {
  return typeof item.devPeople === 'number' && typeof item.devDaysEach === 'number'
    && typeof item.testDaysEach === 'number' && (item.testDaysEach === 0 || (item.testPeople ?? 0) > 0);
}

export function validateItem(item: Item, view: View, priorId?: string): void {
  if (!item.name) invalid('事务名称必填');
  if (item.type !== '需求' && item.type !== '专项' && item.type !== '穿刺') invalid('类型请填需求、专项或穿刺');
  if (!item.proposer) invalid('提出人必填');
  if (!statuses.includes(item.status)) invalid('事务状态无效');
  if ([...view.state.items.values()].some(({ value }) => value.name === item.name && value.id !== priorId)) {
    invalid('事务名称不能重名');
  }
  if (item.type === '需求') {
    if (!item.proposedOn) invalid('需求的提出日期必填');
    if (!['紧急', '固定日期', '普通', '技术改进'].includes(item.urgency ?? '')) invalid('需求的紧急程度无效');
    if (item.cloud !== '是' && item.cloud !== '否') invalid('请填写是否涉及云侧');
  }
  if (item.urgency === '固定日期' && !item.expectedRelease) invalid('固定日期的需求必须填期望上线日期');
  if ((item.urgency === '紧急' || item.urgency === '固定日期') && !item.urgencyReason) invalid('请填写紧急或固定日期的理由');
  if (item.committedTrain === '双月版本') {
    if (item.type !== '需求' || !['已接纳', '进行中', '已完成', '已取消'].includes(item.status)) {
      invalid('承诺班次“双月版本”只给已接纳、进行中、已完成、已取消的需求用');
    }
  } else if (item.committedTrain) {
    const train = view.calendar.trains.find((entry) => entry.train === item.committedTrain);
    if (!train || !train.depart || 'problem' in train) invalid(`${item.committedTrain} 不是可承诺的发车班次`);
  }
  if (item.status === '已接纳' || item.status === '进行中') {
    if (!estimated(item)) invalid('已接纳或进行中的事务必须完整填写开发、测试估算');
    if (!item.startDate) invalid('已接纳或进行中的事务必须填写开工日期');
    if (item.type === '需求' && !item.committedTrain) invalid('已接纳或进行中的需求必须填写承诺班次');
  }
  if ((item.testDaysEach ?? 0) > 0 && (item.testPeople ?? 0) < 1) invalid('每人测试天数大于 0 时，测试人数至少为 1');
  for (const [pool, names, count] of [
    ['开发', item.devNames ?? [], item.devPeople ?? 0], ['测试', item.testNames ?? [], item.testPeople ?? 0],
  ] as const) {
    if (names.length > count) invalid(`${pool}人数是 ${count}，已定的人不能多于人数`);
    if (new Set(names).size !== names.length) invalid(`${pool}人员不能重复`);
    for (const name of names) {
      if (!view.capacity.people.some((person) => person.name === name && person.pool === pool)) {
        invalid(`${pool}池没有人员“${name}”，多个人请用“、”隔开`);
      }
    }
  }
}

function checkFields(actor: Person, item: Item, changed: Body): void {
  const byRole: [readonly string[], Action, string][] = [
    [requestFields, 'request', '改需求卡'], [devFields, 'devEstimate', '填开发估算'],
    [testFields, 'testEstimate', '填测试估算'], [teamFields, 'manageItem', '修改事务安排'],
    [['devNames'], 'devNames', '改开发人员'], [['testNames'], 'testNames', '改测试人员'],
  ];
  for (const [fields, permission, label] of byRole) {
    if (fields.some((key) => Object.hasOwn(changed, key))) requirePermission(actor, permission, label, { own: isProposer(actor, item) });
  }
}

function startLocked(item: Item, changed: Body): void {
  if (Object.hasOwn(changed, 'startDate') && changed.startDate !== item.startDate
    && ['进行中', '已完成', '已取消'].includes(item.status) && item.startDate) {
    invalid(`${item.name}已是${item.status}，开工日期 ${item.startDate} 不能再改。要反映进度变化请改剩余天数，录错了请管理员更正`);
  }
}

function checkTestStart(old: Item, updated: Item, view: View): void {
  if (updated.plannedTestStart === old.plannedTestStart) return;
  if (old.status !== '已接纳' && old.status !== '进行中') invalid('仅可调整已接纳或进行中事务的计划测试开始日');
  const end = planItem(updated, view.calendar.workdays).dev.at(-1);
  const earliest = end ? view.calendar.workdays.next(end) : undefined;
  if (earliest && updated.plannedTestStart && updated.plannedTestStart < earliest) {
    invalid(`计划测试开始日不能早于开发完成日的次日（${earliest}）`);
  }
}

type Prepared = { drafts: Draft[]; result: Body };

export async function itemMutation(ctx: RequestContext): Promise<Body | undefined> {
  const { request, path, writer } = ctx;
  const [resource, id, action] = path;
  if (resource !== 'items') return undefined;
  const create = request.method === 'POST' && !id;
  const patch = request.method === 'PATCH' && id && !action;
  const post = request.method === 'POST' && id && ['remaining', 'status', 'acceptance'].includes(action);
  if (!create && !patch && !post) return undefined;
  const actor = requireIdentity(ctx.who);
  const body = await readJson(request);
  const baseVersion = writeBase(body);
  const target = { type: 'item', id: id ?? '' };
  const write = await writer({
    actor, baseVersion, targets: id ? [target] : undefined, client: ctx.client, preview: ctx.preview,
    prepare(view): Prepared {
      if (create) return createItem(view, actor, body);
      const existing = view.state.items.get(target.id)?.value;
      if (!existing) return missing(`事务 ${target.id} 不存在`);
      if (patch) return patchItem(view, actor, existing, body);
      if (action === 'remaining') return updateRemaining(view, actor, existing, body);
      if (action === 'status') return setStatus(view, actor, existing, body);
      return passAcceptance(view, actor, existing, body);
    },
  });
  return { ...write.result, dataVersion: write.version, impact: write.impact };
}

function createItem(view: View, actor: Person, body: Body): Prepared {
  const legacy = body.committedTrain === '双月版本';
  requirePermission(actor, legacy ? 'legacy' : 'create', legacy ? '录老工作' : '提事务');
  const permitted = legacy
    ? [...requestFields, ...devFields, ...testFields, ...teamFields, ...nameFields, 'status', 'remainingAsOf']
    : requestFields;
  const fields = itemFields(body, permitted);
  const id = `SW-${String(lastItemId(view.state.items.keys()) + 1).padStart(4, '0')}`;
  const item = {
    proposer: actor.name, proposedOn: view.today, status: '排队',
    ...fields, id,
    ...(legacy ? {} : { status: '排队', queueOrder: nextQueueOrder([...view.state.items.values()].map(({ value }) => value)) }),
  } as Item;
  validateItem(item, view);
  if (item.remainingAsOf && item.remainingAsOf > view.today) invalid('剩余天数更新日期不能晚于今天');
  if (item.status === '进行中' && item.startDate && item.startDate > view.today) invalid('实际开工日不能晚于今天');
  const payload = fieldChanges({}, asBody(item));
  if (item.remainingAsOf === view.today) {
    payload.todayPhase = [null, phaseForRemaining(undefined, item, view.calendar.workdays, view.today)];
  }
  return { result: { item }, drafts: [{ kind: 'item.create', target: { type: 'item', id }, payload, reason: reasonText(body) }] };
}

function patchItem(view: View, actor: Person, old: Item, body: Body): Prepared {
  const values = itemFields(body, [...requestFields, ...devFields, ...testFields, ...teamFields, ...nameFields]);
  startLocked(old, values);
  const payload = fieldChanges(asBody(old), values);
  checkFields(actor, old, payload);
  const item = { ...old, ...values } as Item;
  validateItem(item, view, old.id);
  checkTestStart(old, item, view);
  const existingEstimateChanged = [...devFields, ...testFields].filter((key) => key !== 'cloudDoneDate')
    .some((key) => Object.hasOwn(payload, key) && old[key] != null);
  const reason = reasonText(body, existingEstimateChanged || Object.hasOwn(payload, 'expectedRelease'));
  const trial = !estimated(old) && estimated(item) && item.status === '排队'
    ? formatTrial({
      itemId: item.id, dev: { people: item.devPeople, daysEach: item.devDaysEach },
      test: { people: item.testPeople ?? 0, daysEach: item.testDaysEach },
      earliestStart: item.earliestStart, variants: false,
    }, view) : undefined;
  return {
    result: { item, trial },
    drafts: Object.keys(payload).length ? [{ kind: 'item.update', target: { type: 'item', id: item.id }, payload, reason }] : [],
  };
}

function updateRemaining(view: View, actor: Person, old: Item, body: Body): Prepared {
  if (old.status !== '进行中' && old.status !== '已接纳') invalid('只能修改已接纳或进行中事务的剩余天数');
  const { workdays } = view.calendar;
  const previous = itemTiming(old, workdays, view.today);
  const remainingDev = previous.occupiedDev.length;
  const action = remainingDev > 0 ? 'remainingDevelopment' : 'remainingTesting';
  const role = remainingDev > 0 ? '开发组长' : '测试经理';
  try {
    requirePermission(actor, action, '改剩余天数');
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    throw new ApiError(403, 'FORBIDDEN',
      `改剩余天数需要开发组长（剩余开发天数大于 0 时）或测试经理（等于 0 时）角色。${old.name}剩余开发天数${remainingDev > 0 ? '大于' : '等于'} 0，进度有偏差请告诉${role}`,
      { required: [role], have: actor.roles });
  }
  const { remainingAsOf, devDaysEach, testDaysEach } = itemFields(body, ['remainingAsOf', 'devDaysEach', 'testDaysEach']);
  if (typeof remainingAsOf !== 'string' || typeof devDaysEach !== 'number' || typeof testDaysEach !== 'number') {
    return invalid('剩余天数更新日期、剩余开发天数和剩余测试天数必须一起填写');
  }
  if (remainingAsOf > view.today) return invalid(`剩余天数更新日期不能晚于今天（${view.today}）`);
  const item: Item = { ...old, remainingAsOf, devDaysEach, testDaysEach };
  if (remainingAsOf === view.today) {
    item.todayPhase = phaseForRemaining(old, item, workdays, view.today);
    item.todayPhaseDate = view.today;
  }
  const { train: newTrain } = forecast(item, view.calendar, view.today, view.state.boarding.get(item.id));
  const oldTrain = view.capacity.forecasts.get(old.id)?.train;
  const reason = reasonText(body);
  if (newTrain !== oldTrain && !reason) {
    return invalid(`${old.name} 的预计班次会从 ${oldTrain ?? '空'} 变成 ${newTrain ?? '空'}，请填原因`);
  }
  const payload = fieldChanges(asBody(old), { remainingAsOf, devDaysEach, testDaysEach });
  if (remainingAsOf === view.today) payload.todayPhase = [old.todayPhase ?? null, item.todayPhase];
  return { result: { item }, drafts: [{ kind: 'remaining.update', target: { type: 'item', id: old.id }, payload, reason }] };
}

function setStatus(view: View, actor: Person, old: Item, body: Body): Prepared {
  requirePermission(actor, 'manageItem', '改状态');
  const status = textValue(body.status, '状态') as Item['status'];
  if (!statuses.includes(status) || status === '已接纳') return invalid('请填写状态，接纳请走接纳操作');
  const requestedStart = dateValue(body.startDate, '实际开工日');
  startLocked(old, requestedStart ? { startDate: requestedStart } : {});
  const item = { ...old, status };
  if (status === '进行中') {
    item.startDate = requestedStart ?? old.startDate;
    if (!item.startDate) invalid('改成进行中时请确认实际开工日');
    if (item.startDate > view.today) invalid(`实际开工日不能晚于今天（${view.today}）`);
  }
  if (status === '排队' && old.status !== '排队') {
    item.queueOrder = nextQueueOrder([...view.state.items.values()].map(({ value }) => value));
  }
  validateItem(item, view, old.id);
  const reason = reasonText(body, status === '退回' || status === '已取消' || (status === '进行中' && item.startDate !== old.startDate));
  const payload = fieldChanges(asBody(old), { status, startDate: item.startDate, queueOrder: item.queueOrder });
  if (status !== old.status && (status === '已取消' || status === '已完成')) {
    payload.todayPhase = [old.todayPhase ?? null, itemTiming(old, view.calendar.workdays, view.today).phaseToday];
  }
  return { result: { item }, drafts: Object.keys(payload).length ? [{ kind: 'item.status', target: { type: 'item', id: old.id }, payload, reason }] : [] };
}

function passAcceptance(view: View, actor: Person, old: Item, body: Body): Prepared {
  requirePermission(actor, 'acceptance', '登记验收通过', { own: inTestNames(actor, old) });
  const date = dateValue(body.date ?? body.acceptanceDate, '验收通过日期');
  if (!date || date > view.today) return invalid(`请填写验收通过日期，不能晚于今天（${view.today}）`);
  if (old.type !== '需求') return invalid('只有需求需要登记验收通过');
  const reportNo = textValue(body.reportNo, '验收报告编号');
  return {
    result: { id: old.id, acceptance: { date, reportNo } },
    drafts: [{ kind: 'acceptance.pass', target: { type: 'item', id: old.id }, payload: { date, reportNo }, reason: reasonText(body) }],
  };
}
