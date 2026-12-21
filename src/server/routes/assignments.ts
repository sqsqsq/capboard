import { boardingRows, forecastsFor, itemSummary, itemToSeal, maxDate, missedCandidate, predecessors, remainingPrefill } from '../../core/assignment-forecast.ts';
import { trialAssignments } from '../../core/assignment-trial.ts';
import { departingTrains, OUTSIDE_CALENDAR } from '../../core/calendar.ts';
import type { Assignment, AssignmentPhase, Item, Person } from '../../core/model.ts';
import { poolCapacity } from '../../core/pool-capacity.ts';
import { comparePools, poolShortages } from '../../core/pool-impact.ts';
import { requireIdentity } from '../auth.ts';
import { badRequest, invalid, missing } from '../errors.ts';
import { dateValue, numeric, object, percentValue, personDaysValue, readJson, textValue, type RequestContext } from '../http.ts';
import { isProposer, legacyItemRoutes, requirePermission } from '../permissions.ts';
import type { View } from '../views.ts';
import { assignmentChanges, fieldChanges, reasonText, writeBase, type Body, type Draft } from '../write.ts';
import { lastItemId } from './items.ts';
import { queueSummary } from './queue-summary.ts';
import { spaced } from '../../core/wording.ts';

const phases: AssignmentPhase[] = ['设计', '开发', '测试', '配合测试'];
const itemAt = (view: View, id: string) => view.state.items.get(id)?.value ?? missing(`没有需求 ${id}`);
const itemTarget = (id: string) => ({ type: 'item', id });

function externalAssignment(row: Assignment) {
  return { ...row, personDays: row.personDays == null ? undefined : row.personDays / 100,
    actualPersonDays: row.actualPersonDays == null ? undefined : row.actualPersonDays / 100 };
}

function list(value: unknown, label: string): string[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || !entry)) return badRequest(`${label}须为编号列表`);
  if (new Set(value).size !== value.length) return invalid(`${label}不能重复`);
  return value;
}

function positiveInteger(value: unknown, label: string): number | undefined {
  if (value == null) return undefined;
  const number = numeric(value, label);
  return Number.isSafeInteger(number) && number >= 1 && number <= Math.floor(Number.MAX_SAFE_INTEGER / 100)
    ? number : badRequest(`${label}须为正整数`);
}

export function ownerOf(view: View, row: Assignment) {
  return row.owner ?? (row.poolId ? view.state.pools.get(row.poolId)?.value.leader : undefined);
}

function hasPoolCapacity(view: View, poolId: string): boolean {
  if (view.state.pools.get(poolId)?.value.pending) return false;
  return !!view.pooled && [...view.pooled.daily].some(([date, day]) => date >= view.today && (day.pools[poolId]?.cap ?? 0) > 0);
}

function parseRows(view: View, item: Item, body: Body, asTrial = false) {
  if (!Array.isArray(body.assignments)) return badRequest('assignments 必须是任务列表');
  const original = new Map(item.assignments?.map((row) => [row.id, row]));
  let next = item.assignmentSeq ?? 0;
  const keys = new Map<string, string>();
  const waitingPool: { key: string; poolId: string; name: string }[] = [];
  const parsed = body.assignments.map((raw) => {
    const source = object(raw, '任务');
    const requested = textValue(source.id, '任务编号');
    const key = textValue(source.key, 'key');
    const old = requested ? original.get(requested) : undefined;
    if (requested && !old) return invalid(`没有任务 ${requested}`);
    const id = requested ?? `${item.id}-${++next}`;
    if (keys.has(key ?? id) || [...keys.values()].includes(id)) return invalid('任务编号或 key 重复');
    keys.set(key ?? id, id);
    if (old?.actualFinish || old?.finished || old?.cancelledOn || old && view.pooled?.forecasts.get(item.id)?.get(old.id)?.finished) return invalid(`${spaced(item.name, '的')}${old.phase}已结束，不能改分配`);
    const phase = (source.phase ?? old?.phase) as AssignmentPhase;
    if (!phases.includes(phase)) return invalid('任务阶段请填设计、开发、测试或配合测试');
    const poolId = Object.hasOwn(source, 'pool') || Object.hasOwn(source, 'poolId')
      ? textValue(source.pool ?? source.poolId, '所在组') : old?.poolId;
    const pool = poolId ? view.state.pools.get(poolId)?.value : undefined;
    if (poolId && !pool) return invalid(`没有组 ${poolId}`);
    const category = phase === '设计' ? 'SE' : phase === '测试' ? '测试' : '开发';
    if (pool && pool.category !== category) return invalid(`${phase}任务请选择${category}类的组`);
    const namedInput = Object.hasOwn(source, 'named') ? list(source.named, '指定的人') : old?.named;
    const named = namedInput?.length ? namedInput : undefined;
    const owner = Object.hasOwn(source, 'owner') ? textValue(source.owner, '负责人') : old?.owner;
    if (owner && !view.state.people.has(owner)) return invalid('负责人须从人员表选择');
    const side = source.side ?? (old?.poolId === poolId ? old?.side : undefined) ?? pool?.side ?? '端侧';
    if (side !== '端侧' && side !== '云侧' && side !== '不限') return invalid('赶哪个封版须为端侧、云侧或不赶封版');
    const people = Object.hasOwn(source, 'people') ? positiveInteger(source.people, '人数') : old?.people;
    const personDays = Object.hasOwn(source, 'personDays') ? source.personDays == null ? undefined : personDaysValue(source.personDays) : old?.personDays;
    if (personDays != null && personDays <= 0) return invalid('人天必须大于 0');
    const pct = source.pct == null ? old?.pct ?? 100 : percentValue(source.pct);
    if (source.confirmed != null && typeof source.confirmed !== 'boolean') return badRequest('confirmed 必须是布尔值');
    const zeroCapacity = pool && !hasPoolCapacity(view, pool.id);
    if (asTrial && zeroCapacity) waitingPool.push({ key: key ?? id, poolId: pool.id, name: pool.name });
    const wantsConfirmation = (source.confirmed as boolean | undefined) ?? (asTrial || old?.confirmed || false);
    if (wantsConfirmation && zeroCapacity && !asTrial) return invalid(`${pool.name}还没有人手，请选组`);
    const confirmed = wantsConfirmation && !(asTrial && zeroCapacity);
    if (confirmed && (!pool || !people || (!personDays && phase !== '配合测试'))) {
      return invalid(`${spaced(item.name, '的')}${phase}要分配，请填组、人数${phase === '配合测试' ? '' : '和人天'}`);
    }
    if (named?.length) {
      if (pool?.source === '按人数') return invalid(`${pool.name}按人数算，不能指定人`);
      for (const personId of named) {
        const person = view.state.people.get(personId)?.value;
        if (!person?.poolId || person.poolId !== poolId) {
          const group = person?.poolId && view.state.pools.get(person.poolId)?.value.name;
          const name = person?.name ?? personId;
          return invalid(`${group ? `${spaced(name, '在')}${group}` : spaced(name, '还没分到组')}，不能直接接${pool?.name ?? '还没定组'}的任务`);
        }
      }
      if (named.length > (people ?? 0)) return invalid(`指定了 ${named.length} 个人，这个任务只要 ${people ?? 0} 人`);
      if (owner && !named.includes(owner)) return invalid(`${spaced(item.name, '的')}${phase}的负责人要在指定的人里`);
    }
    const before = Object.hasOwn(source, 'predecessors') ? list(source.predecessors, '要先做完的任务') : old?.predecessors;
    const follows = Object.hasOwn(source, 'follows') ? list(source.follows, '跟的测试') : old?.follows;
    const span = source.span ?? old?.span ?? '全程';
    if (phase === '配合测试' && span !== '全程') positiveInteger(span, '配合工作日数');
    if (phase === '配合测试' && confirmed && !follows?.length) return invalid('配合测试须指定跟哪条测试任务');
    const manualStart = Object.hasOwn(source, 'manualStart') ? dateValue(source.manualStart, '手工计划开始日') : old?.manualStart;
    if (manualStart && view.calendar.workdays.idx(manualStart) < 0) return invalid('手工计划开始日须为日历内的工作日');
    const remaining = source.remaining == null ? old?.remaining : numeric(source.remaining, '剩余天数');
    if (remaining != null && (!Number.isSafeInteger(remaining) || remaining < 0)) return badRequest('剩余天数须为非负整数');
    const row: Assignment = { id, itemId: item.id, phase, poolId, side: phase === '配合测试' ? '不限' : side,
      named, owner: owner ?? named?.[0], people, personDays, pct, confirmed, manualStart,
      planned: old?.planned, trialStart: old?.trialStart, predecessors: before, actualStart: old?.actualStart,
      remaining, remainingAsOf: source.remaining == null ? old?.remainingAsOf : view.today,
      ...(phase === '配合测试' ? { follows, span: span as Assignment['span'], supportFor: old?.supportFor } : {}),
    };
    if (old?.actualStart && (!confirmed || ['phase', 'poolId', 'side', 'personDays', 'manualStart', 'predecessors', 'follows', 'span']
      .some((key) => JSON.stringify(row[key as keyof Assignment] ?? null) !== JSON.stringify(old[key as keyof Assignment] ?? null)))) {
      invalid(`${spaced(item.name, '的')}${phase}已开始，只能换人，改人数、比例、剩余天数和负责人`);
    }
    return row;
  });
  const removal = list(body.remove, '删除的任务') ?? [];
  for (const id of removal) {
    const old = original.get(id);
    if (!old) return missing(`没有任务 ${id}`);
    if (old.actualStart || old.actualFinish || old.finished) return invalid(`${item.name}的${old.phase}已开始或结束，不能删除`);
    if (parsed.some((row) => row.id === id)) return invalid(`${item.name}的${old.phase}不能同时修改和删除`);
  }
  const pinned = [...original.values()].filter((row) => !removal.includes(row.id) && !parsed.some((next) => next.id === row.id));
  const existing = new Map([...pinned, ...parsed].map((row) => [row.id, row]));
  const translate = (references?: string[]) => references?.map((id) => {
    const reference = keys.get(id) ?? id;
    if (!existing.has(reference)) return invalid(`没有任务 ${id}`);
    return reference;
  });
  for (const row of parsed) {
    row.predecessors = translate(row.predecessors);
    row.follows = translate(row.follows);
    if (row.predecessors?.some((id) => existing.get(id)?.phase === '配合测试')) invalid('要先做完的任务不能选配合测试');
    if (row.follows?.some((id) => existing.get(id)?.phase !== '测试')) invalid('配合测试只能跟测试任务');
  }
  if (asTrial && waitingPool.length) for (const row of parsed) {
    if (row.phase === '配合测试' && row.confirmed && row.follows?.every((id) => !existing.get(id)?.confirmed)) row.confirmed = false;
  }
  for (const row of pinned) if (row.predecessors?.some((id) => removal.includes(id)) || row.follows?.some((id) => removal.includes(id))) {
    invalid(`${item.name}的${row.phase}仍引用要删除的任务，请先修改它的关联`);
  }
  return { parsed, pinned, removal, keys, waitingPool };
}

function autoSupport(rows: Assignment[], prior: Assignment[], item: Item): Assignment[] {
  const tests = rows.filter((row) => row.phase === '测试' && !row.cancelledOn);
  if (!tests.length) return [];
  let serial = rows.reduce((n, row) => Math.max(n, Number(row.id.slice(row.id.lastIndexOf('-') + 1))), item.assignmentSeq ?? 0);
  const existing = rows.filter((row) => row.phase === '配合测试');
  // 按段数带（7.3 节“什么时候带出来”，2026-12-17 架构师补定）：配合测试段数（不论池、选没选池）不少于要带的开发段数的不再带。
  // 差几段，先给这一次才确认的开发承接带，用它的池
  const devs = rows.filter((row) => row.phase === '开发' && row.confirmed && !row.cancelledOn)
    .map((row) => ({ row, follows: tests.filter((test) => predecessors(test, rows).includes(row.id)).map(({ id }) => id) }))
    .filter(({ follows }) => follows.length)
    .sort((a, b) => Number(!!prior.find((entry) => entry.id === a.row.id)?.confirmed) - Number(!!prior.find((entry) => entry.id === b.row.id)?.confirmed));
  let short = devs.length - existing.filter((row) => !row.cancelledOn).length;
  return devs.flatMap(({ row, follows }): Assignment[] => {
    const oldDev = prior.find((entry) => entry.id === row.id);
    const oldSupport = existing.find((other) => !other.confirmed && (other.supportFor === row.id || !other.supportFor && !!oldDev
      && other.poolId === oldDev.poolId && JSON.stringify(other.named) === JSON.stringify(oldDev.named)
      && other.follows?.some((id) => follows.includes(id))));
    if (oldSupport && oldDev && row.poolId === oldDev.poolId && row.owner === oldDev.owner && row.people === oldDev.people
      && JSON.stringify(row.named) === JSON.stringify(oldDev.named) && JSON.stringify(follows) === JSON.stringify(oldSupport.follows)) return [];
    if (!oldSupport && short-- <= 0) return [];
    return [{ id: oldSupport?.id ?? `${item.id}-${++serial}`, itemId: item.id, phase: '配合测试', poolId: row.poolId,
      named: row.named, owner: row.owner, people: row.people, pct: 100, side: '不限', confirmed: false, follows, span: '全程', supportFor: row.id }];
  });
}

function commitment(view: View, item: Item, body: Body, legacy = false) {
  const committedTrain = textValue(body.committedTrain, '承诺班次');
  if (!item.withTrain) {
    if (committedTrain) invalid('不随火车的需求不填承诺班次');
    return undefined;
  }
  if (!boardingRows(item).length) return invalid('随火车发布至少需要一条赶封版的任务');
  if (!committedTrain || (committedTrain === '双月版本' ? !legacy
    : !departingTrains(view.calendar).some((train) => train.train === committedTrain))) return invalid('请选择可承诺的发车班次');
  return committedTrain;
}

function evaluate(view: View, item: Item, rows: ReturnType<typeof parseRows>, body: Body, forced = false) {
  const { parsed, pinned, removal } = rows;
  const old = item.assignments ?? [];
  // 分配时以实际提交的行判断主动安排。直接跟着提交的测试走的配合测试也是被动跟随行。
  const exclude = new Set([...parsed.map(({ id }) => id), ...removal]);
  const all = [...parsed, ...pinned];
  const carried: Assignment[] = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const row of pinned) {
      if (exclude.has(row.id) || !row.confirmed || row.cancelledOn || row.actualStart || row.manualStart || row.finished || row.actualFinish
        || view.pooled?.forecasts.get(item.id)?.get(row.id)?.finished) continue;
      const dependencies = row.phase === '配合测试' ? row.follows ?? [] : [...predecessors(row, old), ...predecessors(row, all)];
      if (!dependencies.some((id) => exclude.has(id))) continue;
      exclude.add(row.id);
      carried.push(row);
      grew = true;
    }
  }
  const base = poolCapacity(view.state, view.calendar, view.today, view.calendar.workdays.range.to, exclude);
  const effectivePinned = pinned.filter(({ id }) => !exclude.has(id));
  const scheduleFields: (keyof Assignment)[] = ['phase', 'poolId', 'people', 'pct', 'personDays', 'manualStart', 'side', 'predecessors', 'follows', 'span'];
  const findOld = (id: string) => old.find((row) => row.id === id);
  const workdays = view.calendar.workdays;
  const floor = (date?: string) => maxDate([date, view.today, view.calendar.scheduleFrom, item.earliestStart, item.dependencyReady])!;
  const fixed = new Set<string>();
  const trialRows = parsed.map((row) => {
    const prior = findOld(row.id);
    const priorForecast = view.pooled?.forecasts.get(item.id)?.get(row.id);
    if (!prior?.confirmed || !priorForecast) return row;
    if (prior.actualStart && row.phase !== '配合测试') {
      const duration = row.remainingAsOf === view.today && row.remaining != null ? row.remaining + (workdays.idx(view.today) >= 0 ? 1 : 0)
        : view.calendar.workdays.between(view.today, priorForecast.to ?? view.today).length;
      return { ...row, manualStart: view.calendar.workdays.atOrAfter(view.today),
        personDays: Math.max(1, duration) * (row.people ?? 1) * row.pct, predecessors: [] };
    }
    if (body.replan !== true && row.phase !== '配合测试' && priorForecast.from && scheduleFields.every((field) =>
      JSON.stringify(row[field] ?? null) === JSON.stringify(prior[field] ?? null))) {
      if (row.manualStart) return { ...row, manualStart: workdays.atOrAfter(floor(row.manualStart)) };
      fixed.add(row.id);
      return { ...row, trialStart: row.trialStart ?? priorForecast.from };
    }
    return row;
  });
  const input = { item, rows: [...trialRows, ...carried], pinned: effectivePinned, base, state: view.state, calendar: view.calendar, today: view.today,
    force: forced, useBuffer: body.useBuffer === true, fixed, carried: new Set(carried.map(({ id }) => id)) };
  const result = trialAssignments(input);
  if (result.cycle) {
    const byId = new Map([...rows.keys].map(([key, id]) => [id, key]));
    const cycle = result.cycle.map((id) => byId.get(id) ?? id);
    return invalid(`任务互相等待：${cycle.join('、')}`, { assignments: cycle });
  }
  const scheduled = new Map(result.assignments.map((row) => [row.id, row]));
  const adjustments = parsed.map((row): Assignment => {
    const planned = scheduled.get(row.id);
    if (!planned) return row;
    const previous = old.find(({ id }) => id === row.id);
    if (previous?.actualStart) return { ...row, remainingAsOf: view.today, remaining: planned.dates.filter((date) => date > view.today).length,
      forced: forced || row.forced, forceReason: forced ? reasonText(body, true)! : row.forceReason };
    return { ...row, manualStart: row.manualStart && row.manualStart < planned.from ? planned.from : row.manualStart,
      trialStart: fixed.has(row.id) ? floor(row.trialStart ?? view.pooled?.forecasts.get(item.id)?.get(row.id)?.from) : planned.from,
      planned: previous?.planned ?? { from: planned.from, to: planned.to },
      forced: forced || undefined, forceReason: forced ? reasonText(body, true)! : undefined };
  });
  const allRows = [...pinned, ...adjustments];
  const automatic = autoSupport(allRows, old, item).filter((row) => !old.some((previous) => removal.includes(previous.id)
    && previous.phase === '配合测试' && previous.supportFor === row.supportFor && previous.supportFor));
  const assignments = [...allRows.filter((row) => !automatic.some((other) => other.id === row.id)), ...automatic];
  return { input, result, assignments, updates: [...adjustments, ...automatic] };
}

function bodyWithTrain(value: unknown, fallback: boolean): boolean {
  return value == null ? fallback : typeof value === 'boolean' ? value : badRequest('withTrain 必须是布尔值');
}

function draftDate(body: Body, key: string, today: string, label: string) {
  const date = dateValue(body[key] ?? body.date, label) ?? today;
  if (date > today) invalid(`${label}不能晚于今天（${today}）`);
  return date;
}

const cardFields = ['name', 'type', 'proposer', 'proposedOn', 'urgency', 'expectedRelease', 'urgencyReason',
  'dependency', 'dependencyReady', 'earliestStart', 'totalPersonDays', 'note'] as const;

function card(view: View, body: Body, item: Item): Item {
  const values: Body = {};
  for (const field of cardFields) if (Object.hasOwn(body, field)) {
    values[field] = field === 'totalPersonDays' ? personDaysValue(body[field], '总工作量')
      : ['proposedOn', 'expectedRelease', 'dependencyReady', 'earliestStart'].includes(field)
        ? dateValue(body[field], field) ?? null : textValue(body[field], field) ?? null;
  }
  const result = { ...item, ...values } as Item;
  if (!result.name || !result.proposer || !['需求', '专项', '穿刺'].includes(result.type)) invalid('名称、类型和提出人必填');
  if (!result.totalPersonDays || result.totalPersonDays < 0) invalid('总工作量必须大于 0');
  if (result.urgency && !['紧急', '固定日期', '普通', '技术改进'].includes(result.urgency)) invalid('紧急程度无效');
  if (result.urgency === '固定日期' && !result.expectedRelease) invalid('固定日期的需求须填期望上线日期');
  if (['紧急', '固定日期'].includes(result.urgency ?? '') && !result.urgencyReason) invalid('请填写紧急或固定日期的理由');
  if ([...view.state.items.values()].some(({ value }) => value.id !== result.id && value.name === result.name)) invalid('需求名称不能重名');
  return result;
}

function nextItem(view: View, actor: Person, body: Body): Item {
  const id = `SW-${String(lastItemId(view.state.items.keys()) + 1).padStart(4, '0')}`;
  const queueOrder = Math.max(0, ...[...view.state.items.values()].filter(({ value }) => value.decision === '待接纳')
    .map(({ value }) => value.queueOrder ?? 0)) + 1;
  return card(view, body, { id, name: '', type: '需求', urgency: '普通', proposer: actor.name, proposedOn: view.today,
    status: '排队', decision: '待接纳', queueOrder, assignments: [] });
}

function previewTrial(view: View, body: Body) {
  const itemId = textValue(body.itemId, '需求编号');
  const original = itemId ? itemAt(view, itemId) : { id: 'SW-0000', name: '这条需求', status: '排队', type: '需求', proposer: '', withTrain: true } as Item;
  const input = { ...original, withTrain: bodyWithTrain(body.withTrain, original.withTrain ?? true),
    earliestStart: dateValue(body.earliestStart, '最早开工日') ?? original.earliestStart,
    dependencyReady: Object.hasOwn(body, 'dependencyReady') ? dateValue(body.dependencyReady, '依赖就绪日') : original.dependencyReady };
  const lines = parseRows(view, input, body, true);
  const computed = evaluate(view, input, lines, { ...body, replan: true });
  const reverse = new Map([...lines.keys].map(([key, id]) => [id, key]));
  const response = (row: typeof computed.result) => ({ ...row,
    assignments: row.assignments.map(({ id, dates, ...result }) => ({ ...result, key: reverse.get(id) ?? id, days: dates.length })),
    problems: row.problems.map((problem) => ({ ...problem, key: problem.id && (reverse.get(problem.id) ?? problem.id) })),
  });
  const focus = lines.parsed.find((row) => row.id === lines.keys.get(String(body.variantKey)))
    ?? lines.parsed.find((row) => row.confirmed && row.phase !== '配合测试');
  const variantInfo = focus && computed.result.assignments.find((result) => result.id === focus.id);
  let latestStart = variantInfo?.from;
  const wd = view.calendar.workdays;
  if (focus && latestStart && computed.result.train && computed.result.train !== OUTSIDE_CALENDAR && !focus.manualStart) {
    for (let date = wd.next(latestStart); date && date <= (computed.result.seal ?? date); date = wd.next(date)) {
      const next = trialAssignments({ ...computed.input, earliestByRow: new Map([[focus.id, date]]) });
      if (!next.feasible || next.train !== computed.result.train) break;
      latestStart = next.assignments.find(({ id }) => id === focus.id)?.from ?? latestStart;
    }
  }
  const variants = focus && variantInfo && body.variants === true ? ([['晚一天开工', focus.people!],
    ['少一个人', focus.people! - 1], ['多一个人', focus.people! + 1], ['只能 1 个人做', 1]] as const)
    .filter(([label]) => focus.people! > 1 || label === '晚一天开工' || label === '多一个人').map(([label, count]) => {
      const earliest = label === '晚一天开工' ? wd.next(variantInfo.from) : undefined;
      const rows = computed.input.rows.map((row) => row.id === focus.id ? { ...row, people: count, named: row.named?.slice(0, count) } : row);
      const trial = trialAssignments({ ...computed.input, rows, earliestByRow: earliest ? new Map([[focus.id, earliest]]) : undefined });
      const row = trial.assignments.find(({ id }) => id === focus.id);
      return { label, key: reverse.get(focus.id), people: count, days: row?.dates.length, from: row?.from,
        finish: trial.finish, train: trial.train, reasons: trial.reasons };
    }) : [];
  let ifAccepted;
  if (computed.result.feasible && computed.assignments.length) {
    const items = new Map(view.state.items);
    const result = { ...input, decision: '已接纳' as const, assignments: computed.assignments,
      committedTrain: input.committedTrain ?? computed.result.train };
    const state = { ...view.state, items };
    items.set(input.id, { value: result, sourceRef: { seq: view.state.version }, fieldSources: {} });
    ifAccepted = comparePools(view.pooled, poolCapacity(state, view.calendar, view.today), state, view.today);
  }
  const dependency = input.dependency && (input.dependencyReady ? `依赖${input.dependency} ${input.dependencyReady} 就绪`
    : `依赖${input.dependency}的就绪日期未定`);
  return { result: { ...response(computed.result), latestStart, reasons: dependency ? [...computed.result.reasons, dependency] : computed.result.reasons,
    waitingPool: lines.waitingPool,
    incomplete: boardingRows({ ...input, assignments: computed.assignments }).filter((row) => !row.confirmed).length }, variants, ifAccepted };
}

function simulation(view: View, ...items: Item[]): View {
  const map = new Map(view.state.items);
  for (const item of items) map.set(item.id, { value: item, sourceRef: { seq: view.state.version }, fieldSources: {} });
  const state = { ...view.state, items: map };
  return { ...view, state, pooled: poolCapacity(state, view.calendar, view.today) };
}

const readyQueue = (view: View) => [...view.state.items.values()].map(({ value }) => value).filter((item) => item.decision === '待接纳')
  .sort((a, b) => (a.queueOrder ?? Number.MAX_SAFE_INTEGER) - (b.queueOrder ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));

function schedulable(item: Item, predicate: (row: Assignment) => boolean): Assignment[] {
  return (item.assignments ?? []).filter((row) => !row.cancelledOn && predicate(row));
}

function yieldable(item: Item): Assignment[] {
  return schedulable(item, (row) => row.confirmed && !row.actualStart && !row.finished && !row.actualFinish
    && (row.phase !== '配合测试' || !row.follows?.some((id) => item.assignments?.some((entry) => entry.id === id && !!entry.actualStart))));
}

function planQueued(view: View, item: Item, rows: Assignment[]) {
  const choices = new Set(rows.map(({ id }) => id));
  const pinned = (item.assignments ?? []).filter((row) => !choices.has(row.id));
  const trial = evaluate(view, item, { parsed: rows.map((row) => ({ ...row, confirmed: true })), pinned, removal: [], keys: new Map(), waitingPool: [] }, { replan: true });
  return { ...trial, item: { ...item, decision: '已接纳' as const, assignments: trial.assignments, committedTrain: item.withTrain ? trial.result.train : undefined } };
}

async function pooledWorkflow(ctx: RequestContext): Promise<Body | undefined> {
  const [resource, id, action] = ctx.path;
  const method = ctx.request.method;
  const isQueue = resource === 'queue';
  const savedTrials = resource === 'trials' && id === 'saved';
  const bufferUse = resource === 'buffer' && id === 'use';
  if (!isQueue && !savedTrials && !bufferUse) return undefined;
  if (isQueue && !id && method === 'GET') {
    let running = ctx.view;
    const waiting = readyQueue(ctx.view).map((item) => {
      const waitingPool = schedulable(item, (row) => !!row.poolId && !hasPoolCapacity(ctx.view, row.poolId));
      const rows = schedulable(item, (row) => !!row.poolId && hasPoolCapacity(ctx.view, row.poolId)
        && !!row.people && (!!row.personDays || row.phase === '配合测试' && !!row.follows?.length));
      const ids = new Set(rows.map(({ id }) => id));
      const usable = rows.filter((row) => row.phase !== '配合测试' || row.follows?.some((id) => ids.has(id)));
      let trial;
      if (usable.length) {
        const planned = planQueued(running, item, usable);
        trial = planned.result;
        if (trial.feasible) running = simulation(running, planned.item);
      }
      return { id: item.id, name: item.name, order: item.queueOrder, committedTrain: item.committedTrain, trial,
        waitingPool: waitingPool.map((row) => ({ id: row.id, name: ctx.view.state.pools.get(row.poolId!)?.value.name })) };
    });
    return { ...await queueSummary(ctx.view, ctx.store), waiting, unassigned: [...ctx.view.pooled!.items].filter(([, row]) => row.status === '待分配')
      .map(([id, summary]) => ({ id, name: itemAt(ctx.view, id).name, committedTrain: itemAt(ctx.view, id).committedTrain, ...summary })),
    capacity: ctx.view.pooled!.windows[0],
    seal: departingTrains(ctx.view.calendar).find((train) => train.train === ctx.view.pooled?.windows[0]?.train)?.seal,
    bottlenecks: poolShortages(ctx.view.pooled!, ctx.view.state, ctx.view.pooled!.windows[0]?.days ?? []),
    candidates: [...ctx.view.state.items.values()].map(({ value }) => value)
      .filter((item) => item.decision === '已接纳' && !item.closed && !item.boardedTrain && item.committedTrain !== '双月版本')
      .map((item) => ({ id: item.id, name: item.name, committedTrain: item.committedTrain,
        canYield: yieldable(item).length > 0 })),
    };
  }
  if (savedTrials && !action && method === 'GET') return { trials: [...ctx.view.state.savedTrials.values()].map((entry) => ({
    ...entry.payload, owner: entry.by, name: entry.target.type === 'item' ? itemAt(ctx.view, entry.target.id).name : entry.payload.name,
  })) };
  if (!((isQueue && (id === 'order' || id === 'yield') && method === 'POST')
    || (bufferUse && method === 'POST') || (savedTrials && (method === 'POST' || method === 'DELETE')))) return undefined;

  const actor = requireIdentity(ctx);
  const body = await readJson(ctx.request);
  const insert = id === 'yield' ? textValue(body.insertItemId, '插队需求') : undefined;
  const yielding = id === 'yield' ? textValue(body.yieldItemId, '让路需求') : undefined;
  const revoke = savedTrials ? textValue(body.trialId ?? action, '保存的结果编号') : undefined;
  const targets = id === 'order' ? [{ type: 'queue', id: 'order' }] : insert && yielding ? [itemTarget(insert), itemTarget(yielding)]
    : revoke ? [{ type: 'trial', id: revoke }] : undefined;
  const saved = await ctx.writer<Body>({
    actor, baseVersion: writeBase(body), client: ctx.client, preview: ctx.preview, targets,
    prepare(view) {
      if (id === 'order') {
        requirePermission(actor, 'queue', '调排队顺序');
        const ids = list(body.ids, '等确认排期的需求') ?? [];
        const queue = readyQueue(view);
        if (ids.length !== queue.length || queue.some((item) => !ids.includes(item.id))) invalid('排队顺序必须包含当前所有等确认排期的需求');
        return { result: { ids }, drafts: [{ kind: 'queue.reorder', target: { type: 'queue', id: 'order' }, payload: { ids }, reason: reasonText(body) }] };
      }
      if (id === 'yield') {
        requirePermission(actor, 'queue', '让路');
        if (!insert || !yielding || insert === yielding) return badRequest('须选择不同的插队和让路需求');
        const first = itemAt(view, insert);
        const second = itemAt(view, yielding);
        if (first.decision !== '待接纳' || second.decision !== '已接纳' || second.closed || second.boardedTrain) invalid('插队需求须等确认排期，让路需求须已确认排期且未上车');
        const moving = yieldable(second);
        if (!moving.length) invalid('任务都已开始，不能让路');
        const omitted = new Set(moving.map(({ id }) => id));
        const firstRows = schedulable(first, (row) => !!row.poolId && hasPoolCapacity(view, row.poolId) && !!row.people && (!!row.personDays || row.phase === '配合测试'));
        if (!firstRows.length) invalid('插队的需求还没填任务');
        const before = simulation(view, { ...second, assignments: second.assignments?.filter((row) => !omitted.has(row.id)) });
        const a = planQueued(before, first, firstRows);
        if (!a.result.feasible || first.withTrain && (!a.result.train || a.result.train === OUTSIDE_CALENDAR)) invalid('插队需求排不进可用班次', { trial: a.result });
        const after = simulation(view, a.item);
        const b = planQueued(after, second, moving);
        if (!b.result.feasible || second.withTrain && (!b.result.train || b.result.train === OUTSIDE_CALENDAR)) invalid('让路需求排不进可用班次', { trial: b.result });
        const reason = reasonText(body, !ctx.preview);
        const draft = (old: Item, planned: typeof a, inserted?: string): Draft => ({ kind: 'item.accept', target: itemTarget(old.id), reason,
          payload: { ...fieldChanges({ ...old }, { committedTrain: planned.item.committedTrain }),
            ...(inserted ? { insertItemId: inserted } : {}), assignments: assignmentChanges(old.assignments ?? [], planned.updates) } });
        return { result: { trials: [a.result, b.result] }, drafts: [draft(first, a), draft(second, b, first.id)] };
      }
      if (bufferUse) {
        requirePermission(actor, 'buffer', '动用预留人手');
        const poolId = textValue(body.poolId ?? body.pool, '组');
        const from = dateValue(body.from, '开始日');
        const to = dateValue(body.to, '结束日');
        const people = personDaysValue(body.people, '动用人数') / 100;
        if (!poolId || !view.state.pools.has(poolId) || !from || !to || from < view.today || !view.calendar.workdays.between(from, to).length || people <= 0) {
          return invalid('请填写组、今天及以后的工作日范围和动用人数');
        }
        const value = { poolId, from, to, people };
        return { result: value, drafts: [{ kind: 'buffer.use', target: { type: 'buffer', id: `BU-${view.state.version + 1}` },
          payload: value, reason: reasonText(body, true) }] };
      }
      if (method === 'DELETE' || revoke) {
        const previous = revoke ? view.state.savedTrials.get(revoke) : undefined;
        if (!previous) return missing('保存的结果不存在');
        const own = previous.by === actor.id;
        requirePermission(actor, 'revokeTrial', own ? '撤销自己保存的结果' : '撤销别人保存的结果', { own });
        return { result: { trialId: revoke }, drafts: [{ kind: 'entry.revoke', target: { type: 'trial', id: revoke! },
          payload: { seq: previous.seq }, reason: reasonText(body, true) }] };
      }
      requirePermission(actor, 'saveTrial', '保存这次结果');
      const result = previewTrial(view, body).result;
      const itemId = textValue(body.itemId, '需求编号');
      const trialId = `TR-${String(view.state.version + 1).padStart(4, '0')}`;
      const name = itemId ? itemAt(view, itemId).name : textValue(body.name, '保存结果的名称');
      return { result: { trialId, trial: result, name }, drafts: [{ kind: 'trial.save',
        target: { type: itemId ? 'item' : 'trial', id: itemId ?? trialId }, payload: { trialId, name, result, input: body }, reason: reasonText(body) }] };
    },
  });
  return { ...saved.result, impact: saved.impact, dataVersion: saved.version, notices: saved.notices };
}

export async function assignmentsRoute(ctx: RequestContext): Promise<Body | undefined> {
  const [resource, id, operation, force] = ctx.path;
  const method = ctx.request.method;
  if (ctx.view.pooled) {
    const workflow = await pooledWorkflow(ctx);
    if (workflow) return workflow;
  }
  if (resource === 'trials' && method === 'POST' && !id && ctx.view.pooled) return previewTrial(ctx.view, await readJson(ctx.request));
  if (resource === 'assignments' && method === 'GET' && id && operation === 'prefill' && !force) return prefill(ctx, id);
  if (resource === 'assignments' && method === 'POST' && id && operation && ['start', 'finish', 'remaining', 'actual'].includes(operation) && !force) {
    return execute(ctx, id, operation);
  }
  if (resource !== 'items') return undefined;
  if (legacyItemRoutes(ctx.view)) return undefined;
  if (method === 'GET' && !id || method === 'POST' && ['status', 'remaining', 'acceptance'].includes(operation)) return missing('接口不存在');
  const mutation = method === 'POST' && (!id || ['accept', 'assignments', 'reject', 'track', 'cancel', 'close', 'resubmit', 'recommit'].includes(operation))
    || method === 'PATCH' && id && !operation;
  if (!mutation) return undefined;
  if (force && (operation !== 'assignments' || force !== 'force' || ctx.path.length !== 4)) return missing('接口不存在');
  const actor = requireIdentity(ctx);
  const body = await readJson(ctx.request);
  const saved = await ctx.writer<{ item: Item; trial?: ReturnType<typeof evaluate>['result'] }>({
    actor, baseVersion: writeBase(body), client: ctx.client, preview: ctx.preview, targets: id ? [itemTarget(id)] : undefined,
    prepare(view) {
      if (!id) {
        const legacy = body.legacy === true || body.committedTrain === '双月版本';
        requirePermission(actor, legacy ? 'legacy' : 'create', legacy ? '录老工作' : '提需求');
        if (!legacy && (body.assignments || body.committedTrain)) invalid('提需求时只填需求卡和总工作量');
        const item = nextItem(view, actor, body);
        item.withTrain = item.type === '需求';
        if (legacy) {
          if (item.type !== '需求' || body.committedTrain !== '双月版本') invalid('录老工作的类型须为需求，承诺班次须为双月版本');
          const status = body.status ?? '已接纳';
          if (!['已接纳', '进行中', '已完成', '已取消'].includes(String(status))) invalid('双月版本只给已确认排期、进行中、已完成、已取消的需求用');
          const start = dateValue(body.startDate, '开工日期');
          if (!start) return invalid('录老工作须填开工日期');
          if (status === '进行中' && start > view.today) invalid('实际开始日不能晚于今天');
          const { parsed } = parseRows(view, item, body);
          if (!parsed.length || parsed.some((row) => !row.poolId || !row.people
            || (row.phase === '配合测试' ? !row.follows?.length : !row.personDays))) invalid('录老工作须填完整的任务');
          const rows = parsed.map((row) => ({ ...row, confirmed: status !== '已取消', trialStart: start,
            actualStart: status === '进行中' && ['设计', '开发'].includes(row.phase) ? start : undefined,
            finished: status === '已完成' || undefined }));
          item.assignments = [...rows, ...autoSupport(rows, [], item)];
          item.decision = status === '已取消' ? '已取消' : '已接纳';
          item.closed = status === '已完成' || undefined;
          item.committedTrain = '双月版本';
          const forecasts = forecastsFor(item, view.calendar, view.calendar.workdays.range.from);
          for (const row of item.assignments) {
            const forecast = forecasts.get(row.id);
            if (forecast?.from && forecast.planEnd) row.planned = { from: forecast.from, to: forecast.planEnd };
          }
        }
        const { status, id, ...fields } = item;
        return itemChange(item, [{ kind: 'item.create', target: itemTarget(id), payload: fieldChanges({}, fields), reason: reasonText(body) }]);
      }
      const item = itemAt(view, id);
      const target = itemTarget(id);
      const reason = (required = false) => reasonText(body, required);
      if (method === 'PATCH') {
        requirePermission(actor, 'request', '改需求卡', { own: isProposer(actor, item) });
        for (const key of Object.keys(body)) if (key !== 'baseVersion' && key !== 'reason' && !cardFields.some((field) => field === key)) {
          return badRequest(`需求卡不能设置 ${key}`);
        }
        const updated = card(view, body, item);
        const payload = fieldChanges({ ...item }, { ...updated });
        return itemChange(updated, Object.keys(payload).length ? [{ kind: 'item.update', target, payload, reason: reason() }] : []);
      }
      if (operation === 'accept' || operation === 'assignments') {
        const accept = operation === 'accept';
        const swap = !accept && Array.isArray(body.assignments) && body.assignments.length > 0 && !(Array.isArray(body.remove) && body.remove.length) && body.assignments.every((raw) => {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
          const row = raw as Body;
          return !!row.id && (Object.hasOwn(row, 'named') || Object.hasOwn(row, 'owner')) && Object.keys(row).every((key) => ['id', 'named', 'owner'].includes(key));
        });
        requirePermission(actor, 'accept', accept ? '确认排期' : swap ? '换人' : '分配');
        if (item.closed || item.decision === '已取消' || item.decision === '退回' || item.decision === '跟踪中') invalid('当前状态不能确认排期或分配');
        if (force && item.decision !== '已接纳') invalid('先确认排期，再超额安排任务');
        if (!accept && item.decision === '待接纳' && Array.isArray(body.assignments) && body.assignments.some((raw) => object(raw, '任务').confirmed === true)) {
          invalid('等确认排期的需求只能填写还没分配的任务');
        }
        const next = { ...item, decision: accept ? '已接纳' as const : item.decision,
          withTrain: accept ? bodyWithTrain(body.withTrain, item.withTrain ?? item.type === '需求') : item.withTrain };
        if (body.useBuffer === true) requirePermission(actor, 'buffer', '动用预留人手');
        const computed = evaluate(view, next, parseRows(view, next, body), { ...body, replan: accept }, !!force);
        if (!computed.result.feasible) return invalid(computed.result.problems[0]?.message ?? '任务排不下', { trial: computed.result });
        next.assignments = computed.assignments;
        if (accept && !next.assignments.length) invalid('确认排期至少要有一条任务，一条都不要请选择只跟踪');
        if (accept) next.committedTrain = commitment(view, next, body);
        if (next.withTrain && next.decision === '已接纳' && !boardingRows(next).length) invalid('随火车发布至少需要一条赶封版的任务');
        const changed = itemSummary(next, forecastsFor(next, view.calendar, view.today), undefined, missedCandidate(view.calendar, view.state.boarding.get(id)));
        const oldTrain = view.pooled?.items.get(id)?.train;
        // 预览不校验原因，保存时才要（同改剩余天数，2026-12-17 架构师补定）：确认承接抽屉要先看通知
        const note = reason(!ctx.preview && (accept || !!force || !!oldTrain && oldTrain !== changed.train));
        const kind = accept ? 'item.accept' : force ? 'assign.force' : 'assign.save';
        const payload = { ...fieldChanges({ ...item }, { withTrain: next.withTrain, committedTrain: next.committedTrain,
          preconditions: body.preconditions === undefined ? item.preconditions : textValue(body.preconditions, '前提条件') }),
          assignments: assignmentChanges(item.assignments ?? [], computed.updates), remove: list(body.remove, '删除的任务') ?? [] };
        if (!accept && !payload.assignments.length && !payload.remove.length) return itemChange(next, []);
        const drafts: Draft[] = [{ kind, target, payload, reason: note }];
        if (force) {
          const fake = { ...view.state, items: new Map(view.state.items).set(id, { ...view.state.items.get(id)!, value: next }) };
          drafts[0].payload.overloads = comparePools(view.pooled, poolCapacity(fake, view.calendar, view.today), fake, view.today).newOverloads;
        }
        for (const value of computed.result.bufferUsed) drafts.push({ kind: 'buffer.use',
          target: { type: 'buffer', id: `BU-${view.state.version + drafts.length + 1}` }, payload: value, reason: note });
        return { result: { item: next, trial: computed.result }, drafts };
      }
      if (operation === 'recommit') {
        requirePermission(actor, 'accept', '改承诺');
        if (item.decision !== '已接纳' || item.closed || item.boardedTrain) invalid('只有已确认排期且未上车的需求能改承诺');
        const next = { ...item, withTrain: bodyWithTrain(body.withTrain, item.withTrain ?? true) };
        next.committedTrain = commitment(view, next, body);
        const payload = fieldChanges({ ...item }, { withTrain: next.withTrain, committedTrain: next.committedTrain });
        return itemChange(next, Object.keys(payload).length ? [{ kind: 'item.recommit', target, payload,
          reason: reason(next.withTrain !== item.withTrain || !!item.committedTrain && !!next.committedTrain && next.committedTrain > item.committedTrain) }] : []);
      }
      const labels: Record<string, string> = { reject: '退回产品补充', resubmit: '重新提', track: '只跟踪', close: '不再跟踪', cancel: '取消' };
      requirePermission(actor, operation === 'resubmit' ? 'request' : 'accept', labels[operation], { own: isProposer(actor, item) });
      if (operation === 'resubmit' && item.decision !== '退回' || ['reject', 'track'].includes(operation) && item.decision !== '待接纳'
        || operation === 'close' && item.decision !== '跟踪中' || item.closed || item.decision === '已取消' || item.boardedTrain) invalid('当前状态不能做这项操作');
      const kind = `item.${operation}` as Draft['kind'];
      return itemChange(item, [{ kind, target, payload: {}, reason: reason(operation === 'reject' || operation === 'cancel') }]);
    },
  });
  const item = saved.result.item;
  return { ...saved.result, item: { ...item, totalPersonDays: item.totalPersonDays == null ? undefined : item.totalPersonDays / 100,
    assignments: item.assignments?.map(externalAssignment) }, impact: saved.impact, dataVersion: saved.version, notices: saved.notices };
}

function itemChange(item: Item, drafts: Draft[]) { return { result: { item, trial: undefined }, drafts }; }

async function execute(ctx: RequestContext, id: string, operation: string) {
  const actor = requireIdentity(ctx);
  const body = await readJson(ctx.request);
  const target = { type: 'assignment', id };
  const saved = await ctx.writer({
    actor, baseVersion: writeBase(body), client: ctx.client, preview: ctx.preview, targets: [target],
    prepare(view) {
      const item = itemAt(view, id.slice(0, id.lastIndexOf('-')));
      const row = item.assignments?.find((entry) => entry.id === id);
      if (!row) return missing(`没有任务 ${id}`);
      const own = ownerOf(view, row) === actor.id;
      requirePermission(actor, 'execute', own ? '操作自己负责的任务' : '点别人负责的任务', { own });
      if (!row.confirmed || row.cancelledOn || item.cancelledOn) invalid('只能操作已分配且未取消的任务');
      const forecast = view.pooled?.forecasts.get(item.id)?.get(id);
      const fields: Partial<Assignment> = {};
      if (operation === 'start') {
        if (row.actualStart || row.finished) invalid('实际开始日点过以后不能再改；录错了请管理员更正');
        if (row.phase === '配合测试') invalid('配合测试随测试开始');
        fields.actualStart = draftDate(body, 'actualStart', view.today, '开始日期');
      } else if (operation === 'finish') {
        if (row.actualFinish || forecast?.finished) invalid('实际完成日点过以后不能再改；录错了请管理员更正');
        const end = draftDate(body, 'actualFinish', view.today, '完成日期');
        const suppliedStart = dateValue(body.actualStart, '开始日期');
        if (row.actualStart && suppliedStart && suppliedStart !== row.actualStart) invalid('实际开始日点过以后不能再改；录错了请管理员更正');
        const start = row.actualStart ?? draftDate(body, 'actualStart', view.today, '开始日期');
        if (end < start) invalid('完成日期不能早于开始日期');
        fields.actualStart = start;
        fields.actualFinish = end;
        fields.finished = true;
        fields.actualPersonDays = body.actualPersonDays === undefined ? (row.people ?? 0) * row.pct * view.calendar.workdays.between(start, end).length
          : personDaysValue(body.actualPersonDays, '实际人天');
        if (fields.actualPersonDays < 0) invalid('实际人天不能小于 0');
        if (row.phase === '测试') {
          fields.reportNo = textValue(body.reportNo, '验收报告编号');
          if (!fields.reportNo) invalid('测试任务须填验收报告编号');
        }
      } else if (operation === 'remaining') {
        if (!row.actualStart) invalid(notStarted);
        if (forecast?.finished) invalid('只能给已开始且未完成的任务更新剩余天数');
        const remaining = numeric(body.remaining ?? body.remainingDays, '剩余天数');
        if (!Number.isSafeInteger(remaining) || remaining < 0) return badRequest('剩余天数须为非负整数');
        const date = draftDate(body, 'remainingAsOf', view.today, '剩余天数更新日期');
        if (date < row.actualStart) invalid('更新日期不能早于实际开始日');
        fields.remaining = remaining;
        fields.remainingAsOf = date;
      } else {
        if (row.phase !== '配合测试' || !forecast?.finished || row.actualPersonDays != null) invalid('只有等确认实际人天的配合测试可以补确认');
        fields.actualPersonDays = personDaysValue(body.actualPersonDays, '实际人天');
        if (fields.actualPersonDays < 0) invalid('实际人天不能小于 0');
      }
      const updated = { ...row, ...fields };
      const next = { ...item, assignments: item.assignments!.map((entry) => entry.id === id ? updated : entry) };
      const train = itemSummary(next, forecastsFor(next, view.calendar, view.today), undefined, missedCandidate(view.calendar, view.state.boarding.get(item.id))).train;
      const previousTrain = view.pooled?.items.get(item.id)?.train;
      // 预览不校验原因，保存时才要（2026-12-17 架构师补定）
      if (operation === 'remaining' && !ctx.preview && train !== previousTrain && !reasonText(body)) {
        invalid(`${item.name} 的预计班次会从 ${previousTrain ?? '未定'} 变成 ${train ?? '未定'}，请填原因`);
      }
      const reason = reasonText(body);
      const payload = fieldChanges({ ...row }, fields);
      const drafts: Draft[] = Object.keys(payload).length ? [{ kind: `assign.${operation}` as Draft['kind'], target, payload, reason }] : [];
      return { drafts, result: { assignment: updated } };
    },
  });
  const extra = operation === 'remaining' && ctx.preview ? remainingPreview(saved.before, saved.after, id) : {};
  return { assignment: externalAssignment(saved.result.assignment), ...extra, impact: saved.impact, dataVersion: saved.version, notices: saved.notices };
}

const notStarted = '还没开工：开工以后才更新剩余天数';

/** `GET /assignments/{id}/prefill?date=`（7.19、8.2 节，W-52）：0 级；没开工的 422。 */
function prefill(ctx: RequestContext, id: string): Body {
  const view = ctx.view;
  const item = itemAt(view, id.slice(0, id.lastIndexOf('-')));
  const row = item.assignments?.find((entry) => entry.id === id) ?? missing(`没有任务 ${id}`);
  if (!row.actualStart) return invalid(notStarted);
  const forecast = view.pooled?.forecasts.get(item.id)?.get(id);
  if (!forecast?.planEnd || forecast.finished) return invalid('只能给已开始且未完成的任务更新剩余天数');
  const date = dateValue(ctx.url.searchParams.get('date') ?? undefined, '更新日期') ?? view.today;
  if (date > view.today) invalid(`更新日期不能晚于今天（${view.today}）`);
  if (date < row.actualStart) invalid('更新日期不能早于实际开始日');
  return { date, prefill: remainingPrefill(forecast.planEnd, date, view.calendar.workdays), plannedEnd: forecast.planEnd,
    last: row.remainingAsOf && row.remaining != null ? { date: row.remainingAsOf, remaining: row.remaining } : null };
}

/**
 * 改剩余天数的预览（5.32 节）：这一段的做完日、离封版（整条需求到承诺那一班的封版，截止侧同 7.6 节）、需求的预计，各写现在和改后；
 * 后面几段承接（前置链上排在它后面的，配合测试跟测试）的日子。
 */
function remainingPreview(before: View, after: View, id: string): Body {
  const itemId = id.slice(0, id.lastIndexOf('-'));
  const item = after.state.items.get(itemId)?.value;
  const row = item?.assignments?.find((entry) => entry.id === id);
  if (!item || !row || !before.pooled || !after.pooled) return {};
  const at = (view: View, key: string) => view.pooled?.forecasts.get(itemId)?.get(key);
  const pair = <T>(read: (view: View) => T) => ({ now: read(before), after: read(after) });
  // 离封版按整条需求算（7.19 节，2026-12-17 检视后架构师定）：同需求详情、调整班次的预览，不按这一段的做完日
  const toFreeze = (view: View) => {
    const changed = view.state.items.get(itemId)?.value;
    return changed ? itemToSeal(changed, view.pooled?.forecasts.get(itemId), view.calendar.trains.find((value) => value.train === item.committedTrain), view.calendar.workdays) : null;
  };
  const rows = item.assignments ?? [];
  const later = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const other of rows) if (!later.has(other.id) && (other.phase === '配合测试' ? other.follows ?? [] : predecessors(other, rows)).some((key) => later.has(key))) {
      later.add(other.id);
      grew = true;
    }
  }
  return {
    finish: pair((view) => at(view, id)?.planEnd ?? null),
    toFreeze: pair(toFreeze),
    forecast: pair((view) => view.pooled?.items.get(itemId)?.train ?? null),
    downstream: rows.filter((other) => other.id !== id && later.has(other.id) && other.confirmed && !other.cancelledOn).map((other) => ({
      id: other.id, phase: other.phase, poolId: other.poolId, poolName: other.poolId ? after.state.pools.get(other.poolId)?.value.name : undefined,
      from: pair((view) => at(view, other.id)?.from ?? null), to: pair((view) => at(view, other.id)?.to ?? null),
    })),
  };
}
