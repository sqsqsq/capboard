import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readAsset } from '../assets.ts';
import { validDate, type CalendarConfig } from '../core/calendar.ts';
import { calendarDetails } from '../core/calendar-confirm.ts';
import { calculateCapacity, freeSoon, usedSources } from '../core/capacity.ts';
import { compareCapacity, type Impact } from '../core/impact.ts';
import type { Identity, Item, Person, Sourced } from '../core/model.ts';
import { identify, newPersonId, type AccountRules } from '../core/role-levels.ts';
import { toHundredths } from '../core/quantities.ts';
import { createTrialEngine, trialErrors, trialReply, trialVariants, type TrialInput } from '../core/trial.ts';
import type { StoreProvider } from '../data/store.ts';
import { accountKey, findByEmpNoOrName, identityCookieName, inboxKey, requireIdentity, selfDeclared, type Account, type IdentityProvider } from './auth.ts';
import { buildInfo, cliDownload } from './build-info.ts';
import type { Clock } from './clock.ts';
import { ApiError, badRequest, invalid, missing } from './errors.ts';
import { planNotices, readMarks, sendNotices } from './notifications.ts';
import { createNotifier, type Notifier, type PluginInfo } from './providers.ts';
import { calendarMutation } from './routes/calendar.ts';
import { boardingRoute, checklist } from './routes/boarding.ts';
import { correctionRoute } from './routes/corrections.ts';
import { estimated, itemMutation } from './routes/items.ts';
import { importsRoute } from './routes/imports.ts';
import { isJoinEntry, joinRoute, ownRequest } from './routes/join.ts';
import { intakeRoute, ownIntake } from './routes/intake.ts';
import { readinessRoute } from './routes/readiness.ts';
import { readinessNeeded } from '../core/readiness.ts';
import { poolRoute } from './routes/pool.ts';
import { queueRoute } from './routes/queue.ts';
import { roleLevelsRoute } from './routes/role-levels.ts';
import { workPoolsRoute } from './routes/work-pools.ts';
import { assignmentsRoute } from './routes/assignments.ts';
import { poolViewsRoute } from './routes/pool-views.ts';
import { deliveryReviewRoute } from './routes/delivery-review.ts';
import { auditRoute } from './routes/audit.ts';
import { checkNodeVersion } from './runtime.ts';
import { errorTrace } from './ops/log.ts';
import { isProposer, permissionTable, recordVisibility, visibleEntry, withHolders } from './permissions.ts';
import { describePeopleOccupations } from './people-occupations.ts';
import { withSavedTrials } from './saved-trials.ts';
import { createViewReader, type View, type ViewReader } from './views.ts';
import { createWriter, previewing, type Body, type Writer } from './write.ts';

interface AppOptions {
  store: StoreProvider;
  clock: Clock;
  calendar: CalendarConfig;
  overload?: { windowDays: number; minDays: number };
  instance: '正式' | '体验';
  identity?: IdentityProvider;
  /** 统一账号模式的规则；插件提供身份时必须有（D-166）。 */
  accounts?: AccountRules;
  plugin?: PluginInfo;
  notifier?: Notifier;
  reader?: ViewReader;
  freeSoonWorkdays?: number;
  logError?: (requestId: string, error: unknown) => void;
  log?: (event: string, details: Record<string, unknown>) => void;
}

export interface RequestContext {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  path: string[];
  view: View;
  who?: Identity;
  /** 统一账号模式下认出的公司账号（不在名单里的也有）。 */
  account?: Account;
  accounts?: AccountRules;
  store: StoreProvider;
  writer: Writer;
  preview: boolean;
  client: 'web' | 'cli';
}

export interface Download {
  data: Buffer;
  type: string;
  fileName: string;
}

export async function readBody(request: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      request.resume();
      return badRequest('上传内容太大');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJson(request: IncomingMessage): Promise<Body> {
  const raw = await readBody(request, 1024 * 1024);
  let parsed: unknown;
  try { parsed = JSON.parse(raw.toString('utf8')); }
  catch { return badRequest('请求体不是有效的 JSON'); }
  return object(parsed, '请求体');
}

export function object(value: unknown, name: string): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return badRequest(`${name}必须是对象`);
  return value as Body;
}

export function textValue(value: unknown, name: string): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string') return badRequest(`${name}必须是文字`);
  return value.trim() || undefined;
}

export function dateValue(value: unknown, name: string): string | undefined {
  const date = textValue(value, name);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return badRequest(`${name}请写成 YYYY-MM-DD`);
  if (date && !validDate(date)) return invalid(`${name}不是有效日期`);
  return date;
}

export function numeric(value: unknown, label: string): number {
  if (typeof value !== 'number') return badRequest(`${label}必须是数字`);
  return value;
}

export function personDaysValue(value: unknown, label = '人天'): number {
  const result = toHundredths(numeric(value, label));
  if (result === undefined) return badRequest(`${label}最多两位小数`);
  return result;
}

export function percentValue(value: unknown, label = '比例'): number {
  const percent = numeric(value, label);
  if (percent < 10 || percent > 100 || percent % 10 !== 0) return badRequest(`${label}须为 10～100 的整数，10 一档`);
  return percent;
}

export function formatTrial(body: Body, view: View) {
  const dev = object(body.dev, '开发估算');
  const qa = body.test == null ? { people: 0, daysEach: 0 } : object(body.test, '测试估算');
  const itemId = textValue(body.itemId, '需求编号');
  const current = itemId ? view.state.items.get(itemId)?.value : undefined;
  if (itemId && !current) return missing(`需求 ${itemId} 不存在`);
  for (const key of ['cloud', 'useBuffer', 'variants'] as const) {
    if (body[key] != null && typeof body[key] !== 'boolean') return badRequest(`${key} 必须是布尔值`);
  }
  const devEstimate = { people: numeric(dev.people, '开发人数'), daysEach: numeric(dev.daysEach, '每人开发天数') };
  const testEstimate = { people: numeric(qa.people, '测试人数'), daysEach: numeric(qa.daysEach, '每人测试天数') };
  const input: TrialInput = {
    name: textValue(body.name, '名称') ?? current?.name, itemId,
    dev: devEstimate, test: testEstimate,
    earliestStart: dateValue(body.earliestStart, '最早可开工日期') ?? current?.earliestStart,
    dependency: textValue(body.dependency, '外部依赖') ?? current?.dependency,
    dependencyReady: dateValue(body.dependencyReady, '依赖就绪日期') ?? current?.dependencyReady,
    cloud: (body.cloud as boolean | undefined) ?? current?.cloud === '是',
    cloudDoneDate: dateValue(body.cloudDoneDate, '云侧完成日') ?? current?.cloudDoneDate,
    useBuffer: body.useBuffer === true,
    targetTrain: textValue(body.targetTrain, '目标班次'),
  };
  const errors = trialErrors(input);
  if (errors.length) return invalid(errors.join('，'), { issues: errors });
  const result = createTrialEngine(view.capacity, view.calendar, input).run();
  const variants = result.feasible && body.variants !== false ? trialVariants(input, result, view.capacity, view.calendar) : [];
  let ifAccepted = null;
  if (result.feasible) {
    const id = itemId ?? '试算';
    const sourceRef = { seq: view.state.version + 1 };
    const draft: Item = {
      id, name: input.name ?? '未命名结果', type: '需求', proposer: '',
      ...current, status: '已接纳', startDate: result.start, remainingAsOf: undefined,
      devPeople: input.dev.people, devDaysEach: input.dev.daysEach, devNames: [],
      testPeople: input.test.people, testDaysEach: input.test.daysEach, testNames: [],
      plannedTestStart: result.testWait ? result.test.from ?? undefined : undefined,
      committedTrain: result.train, dependencyReady: input.dependencyReady ?? undefined,
    };
    const items = new Map(view.state.items);
    items.set(id, { value: draft, sourceRef, fieldSources: {} });
    const bufferUses = [...view.state.bufferUses, ...result.bufferUses.map((value): Sourced<typeof value> =>
      ({ value, sourceRef, fieldSources: {} }))];
    const after = calculateCapacity({ ...view.state, items, bufferUses }, view.calendar, view.today);
    ifAccepted = compareCapacity(view.capacity, after, view.calendar.trains);
  }
  return { result, variants, ifAccepted, reply: trialReply(input, result, variants) };
}

function csvSince(value: string | null): number {
  if (value == null) return 0;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) badRequest('since 必须是非负整数');
  return Number(value);
}

function expectedBoarding(item: Item): boolean {
  return item.type === '需求' && (item.status === '已接纳' || item.status === '进行中')
    && !item.boardedTrain && item.committedTrain !== '双月版本';
}

/**
 * 写接口登记表：支不支持 `?preview=true`（8.1 节）。没登记的、登记为不支持的，收到 preview=true 一律 400，
 * 不写库、不发通知（2026-12-17 Codex 验收后架构师定）。新加写接口必须在这里登记；不登记的收到 preview=true 一律 400。
 * 路径按段比：`*` 是任意一段，`a|b` 是几选一；方法也可以写 `a|b`。第一版、第二版的写接口都在里面。
 */
export const writeRoutes: readonly { method: string; path: string; preview: boolean; hint?: string }[] = [
  { method: 'POST', path: 'items', preview: true },
  { method: 'PATCH', path: 'items/*', preview: true },
  { method: 'POST', path: 'items/*/accept|assignments|reject|track|cancel|close|resubmit|recommit|remaining|status|acceptance', preview: true },
  { method: 'POST', path: 'items/*/assignments/force', preview: true },
  { method: 'POST', path: 'assignments/*/start|finish|remaining|actual', preview: true },
  { method: 'POST|PUT', path: 'queue/order', preview: true },
  { method: 'POST', path: 'queue/yield', preview: true },
  { method: 'POST', path: 'buffer/use', preview: true },
  { method: 'POST|DELETE', path: 'trials/saved', preview: true },
  { method: 'POST|DELETE', path: 'trials/saved/*', preview: true },
  { method: 'POST', path: 'trains/*/boarding', preview: true },
  { method: 'PUT', path: 'trains/*/report', preview: true },
  { method: 'PUT', path: 'role-levels', preview: true },
  { method: 'POST', path: 'pools', preview: true },
  { method: 'PATCH', path: 'pools/*', preview: true },
  { method: 'POST|PATCH|DELETE', path: 'pool/people|leaves|parallel', preview: true },
  { method: 'POST|PATCH|DELETE', path: 'pool/people|leaves|parallel/*', preview: true },
  { method: 'PUT', path: 'calendar/trains/*', preview: true },
  { method: 'POST', path: 'calendar/confirm', preview: true },
  { method: 'POST', path: 'corrections', preview: true },
  { method: 'POST', path: 'intake/*/keep', preview: true },
  { method: 'POST', path: 'join', preview: true },
  { method: 'POST', path: 'join/*/approve|reject|withdraw', preview: true },
  { method: 'POST', path: 'imports', preview: false, hint: '导入的只校验请改用 dryRun=true。' },
  { method: 'POST', path: 'notifications/*/read', preview: false },
];

/** 带 preview=true 的写请求，这个接口不支持预览的 400（查询接口不管）。 */
function refuseUnsupportedPreview(method: string | undefined, path: readonly string[], preview: boolean): void {
  if (!preview || !method || method === 'GET') return;
  const fits = (pattern: string, value: string) => pattern === '*' ? !!value : pattern.split('|').includes(value);
  const route = writeRoutes.find((one) => fits(one.method, method) && one.path.split('/').length === path.length
    && one.path.split('/').every((part, index) => fits(part, path[index])));
  if (!route?.preview) badRequest(`这个接口不支持预览，没有写入。${route?.hint ?? ''}`);
}

async function dispatch(ctx: RequestContext, options: AppOptions): Promise<Body | Download> {
  const { request, response, url, path, view, store } = ctx;
  const method = request.method;
  const [resource, id, action] = path;
  if (method === 'GET' && resource === 'version' && !id) return { ...buildInfo, instance: options.instance };
  if (method === 'GET' && resource === 'health' && !id) {
    const nodeVersion = process.versions.node;
    const runtime = checkNodeVersion(nodeVersion, buildInfo.nodeMajor);
    return { ...(await store.health()), timezone: 'Asia/Shanghai', nodeVersion, nodeWarning: runtime.ok ? runtime.warning : undefined,
      plugin: options.plugin, ...(options.accounts ? { admins: options.accounts.admins.length } : {}) };
  }
  if (method === 'GET' && resource === 'people' && !id) {
    return { people: [...view.state.people.values()].map(({ value }) => ({ ...identify(value, view.state.roleLevels, options.accounts),
      poolName: value.poolId ? view.state.pools.get(value.poolId)?.value.name : undefined })) };
  }
  if (method === 'POST' && resource === 'session' && !id) {
    if (options.identity?.loginMode().kind === 'redirect') {
      throw new ApiError(403, 'FORBIDDEN', '请通过统一账号登录');
    }
    const body = await readJson(request);
    const people = [...view.state.people.values()].map(({ value }) => value);
    // 网页选中的人按人员 id 认；user（旧写法）按当前工号或姓名认，不按 id（D-166）
    const id = textValue(body.id, '人员 id');
    const identity = id ? people.find((person) => person.id === id) : findByEmpNoOrName(people, textValue(body.user ?? body.name, '身份'));
    if (!identity) return missing('人员表中没有这个人');
    response.setHeader('Set-Cookie', `${identityCookieName(request)}=${encodeURIComponent(identity.id)}; Path=/; HttpOnly; SameSite=Lax`);
    return { user: identify(identity, view.state.roleLevels) };
  }
  if (method === 'GET' && resource === 'session' && !id) {
    const rules = options.accounts;
    return {
      account: ctx.account ?? null, person: ctx.who ?? null, level: ctx.who?.level ?? 0, roles: ctx.who?.roles ?? [],
      admin: !!rules && !!ctx.account && rules.admins.includes(ctx.account.empNo),
      request: rules ? ownRequest(view, ctx.account?.empNo) : null, approveFromLevel: rules?.approveFromLevel ?? null,
      loginMode: (options.identity ?? selfDeclared).loginMode(),
      intake: await ownIntake(ctx),
      readinessNeeded: readinessNeeded(view),
    };
  }
  if (method === 'GET' && resource === 'permissions' && !id) return permissionTable(view, options.accounts);
  if (method === 'GET' && resource === 'changes' && !id) {
    const entries = await store.listEntries({
      afterSeq: csvSince(url.searchParams.get('since')), untilTime: `${view.today}T23:59:59+08:00`,
    });
    // 加入申请的四种记录只给 5 级看（2.5 节，D-166）
    const { joins } = recordVisibility(ctx.who, options.accounts);
    return { entries: entries.filter((entry) => joins || !isJoinEntry(entry.kind)).map((entry) => visibleEntry(entry, ctx.who)) };
  }
  const audit = await auditRoute(ctx);
  if (audit) return audit;
  if (method === 'GET' && resource === 'downloads' && id === 'cli' && !action && cliDownload) {
    return { data: cliDownload, fileName: 'capboard.cjs', type: 'application/octet-stream' };
  }
  if (method === 'GET' && resource === 'downloads' && id === 'template' && !action) {
    return { data: readAsset('template'), fileName: 'template.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }
  const joined = await joinRoute(ctx);
  if (joined) return joined;
  const intake = await intakeRoute(ctx);
  if (intake) return intake;
  const ready = await readinessRoute(ctx, options.calendar);
  if (ready) return ready;
  const assigned = await assignmentsRoute(ctx);
  if (assigned) return assigned;
  const review = await deliveryReviewRoute(ctx);
  if (review) return review;
  const poolView = await poolViewsRoute(ctx, options.overload);
  if (poolView) return poolView;
  if (method === 'POST' && resource === 'estimate' && !id) {
    const body = await readJson(request);
    const total = personDaysValue(body.totalPersonDays, '总工作量');
    if (total <= 0) return invalid('总工作量必须大于 0');
    const from = [view.today, view.calendar.scheduleFrom, dateValue(body.earliestStart, '最早可开工日') ?? ''].sort().at(-1)!;
    const ids = [...view.state.pools.values()].filter(({ value }) => value.category === '开发').map(({ value }) => value.id);
    let remaining = total;
    let finish;
    for (const day of view.calendar.workdays.between(from, view.calendar.workdays.range.to)) {
      const pools = view.pooled?.daily.get(day)?.pools;
      remaining -= ids.reduce((sum, id) => sum + Math.max(0, pools?.[id]?.rem ?? 0), 0);
      if (remaining <= 0) { finish = day; break; }
    }
    const train = finish && view.calendar.trains.find((train) => train.depart && !('problem' in train) && train.seal >= finish)?.train;
    return { finish, train, advice: '没算云侧、SE、测试，没算哪个组接', outside: !train };
  }
  if (method === 'POST' && resource === 'trials' && !id) return formatTrial(await readJson(request), view);
  if (method === 'GET' && resource === 'calendar' && !id) return {
    config: options.calendar, problems: view.calendar.problems,
    // trains 每一班加 source；顶层加 calendarSource、defaults、confirmations、lastImport、endsInDays（7.20 节，8.2 节）
    ...calendarDetails(options.calendar, view.calendar, view.state.trainParams,
      await store.listEntries({ untilTime: `${view.today}T23:59:59+08:00` }), await store.listImports({ untilTime: `${view.today}T23:59:59+08:00` }),
      view.today, view.pooled ? 100 : 1),
    ...(view.pooled ? { shared: view.pooled.shared, shares: Object.fromEntries([...view.state.trainParams].map(([train, { value }]) => [train, {
      fullTestShares: value.fullTestShares, devFixShares: value.devFixShares,
    }])) } : {}),
  };
  if (method === 'GET' && resource === 'overview' && !id) {
    const overlay = url.searchParams.get('overlay') === 'true' ? withSavedTrials(view) : undefined;
    const items = [...view.state.items.values()].map(({ value }) => value);
    const queue = items.filter((item) => item.status === '排队');
    const ready = queue.filter(estimated);
    const current = view.capacity.windows[0];
    // On reload, use the recorded write effect rather than keeping the previous total in the browser.
    const latest = current ? (await store.listEntries({ untilTime: `${view.today}T23:59:59+08:00` })).findLast((entry) =>
      entry.at.startsWith(view.today) && (entry.effect?.trains as Impact['trains'] | undefined)?.some(({ train }) => train === current.train.train))
      : undefined;
    const lastChange = latest?.kind === 'item.accept'
      ? (latest.effect!.trains as Impact['trains']).find(({ train }) => train === current?.train.train)
      : undefined;
    const previous = (pair: [number, number] | undefined, free: number | undefined) =>
      pair && pair[1] === free && pair[0] !== pair[1] ? pair[0] : undefined;
    const fullTestBlockedDays = current?.train.fullTestDays.filter((date) => {
      const day = view.capacity.daily.get(date)?.测试;
      return day && day.free <= 0 && day.occupations.some((row) => row.phase === '全量测试'
        && row.sourceId === current.train.train && (row.seats ?? 0) + day.free > 0);
    }) ?? [];
    return {
      trains: view.calendar.trains.map((train) => ({
        ...train, capacity: view.capacity.windows.find((line) => line.train.train === train.train),
        hypothetical: overlay?.windows.find((line) => line.train.train === train.train),
        expectedBoarding: items.filter((item) => expectedBoarding(item)
          && view.capacity.forecasts.get(item.id)?.train === train.train).map(({ id, name }) => ({ id, name })),
        riskCount: items.filter((item) => item.committedTrain === train.train && view.capacity.forecasts.get(item.id)?.risk).length,
      })),
      current: current?.train.train ?? null,
      previousFree: {
        开发: previous(lastChange?.devFree, current?.开发.free),
        测试: previous(lastChange?.testFree, current?.测试.free),
      },
      fullTestBlockedDays,
      freeSoon: freeSoon(view.capacity.occupations, view.calendar.workdays, view.today, options.freeSoonWorkdays),
      queue: { total: queue.length, estimated: ready.length, unestimated: queue.length - ready.length,
        devPersonDays: ready.reduce((sum, item) => sum + (item.devPeople ?? 0) * ((item.devDaysEach ?? 0) + (item.testDaysEach ?? 0)), 0),
        testPersonDays: ready.reduce((sum, item) => sum + (item.testPeople ?? 0) * (item.testDaysEach ?? 0), 0) },
    };
  }
  if (method === 'GET' && resource === 'trains') {
    if (!id) return { trains: view.calendar.trains, windows: view.capacity.windows };
    const train = view.calendar.trains.find((entry) => entry.train === id);
    if (!train) return missing(`班次 ${id} 不存在`);
    const window = view.capacity.windows.find((entry) => entry.train.train === id);
    if (!action) return { train, window, ...(train.depart && !('problem' in train) ? checklist(view, train) : {}) };
    if (action === 'sources') {
      const pool = url.searchParams.get('pool');
      if (pool !== '开发' && pool !== '测试') return badRequest('pool 请填开发或测试');
      const days = window?.[pool].days ?? [];
      return { total: window?.[pool].total ?? 0, used: window?.[pool].used ?? 0,
        free: window?.[pool].free ?? 0, days, sources: usedSources(days) };
    }
  }
  if (method === 'GET' && resource === 'items') {
    if (!id) {
      const query = url.searchParams;
      const matches = [...view.state.items.values()].map(({ value }) => ({
        ...value, forecast: view.capacity.forecasts.get(value.id), estimated: estimated(value),
        returnedCardChanged: value.status === '退回' && view.state.returnedCardChanges.has(value.id),
      })).filter((item) => (!query.get('type') || query.get('type') === item.type)
        && (!query.get('status') || query.get('status') === item.status)
        && (!query.get('group') || query.get('group') === item.group)
        && (!query.get('train') || query.get('train') === item.forecast?.train)
        && (query.get('boarding') !== 'true' || expectedBoarding(item))
        && (query.get('risk') !== 'true' || item.forecast?.risk)
        && (query.get('overdue') !== 'true' || item.forecast?.overdue)
        && (query.get('wait') !== 'true' || !!item.forecast?.wait.length)
        && (query.get('mine') !== 'true' || (!!ctx.who && (isProposer(ctx.who, item)
          || item.devNames?.includes(ctx.who.name) || item.testNames?.includes(ctx.who.name)))));
      return { items: matches, today: view.today, parallel: [...view.state.parallel.values()].map(({ value }) =>
        ({ ...value, perDay: Math.ceil(value.personDays / Math.max(1, view.calendar.workdays.between(value.from, value.to).length)) })) };
    }
    const item = view.state.items.get(id)?.value;
    if (!item) return missing(`需求 ${id} 不存在`);
    if (!action) return { ...item, forecast: view.capacity.forecasts.get(id) };
    if (action === 'history') return {
      entries: await store.listEntries({ target: { type: 'item', id }, untilTime: `${view.today}T23:59:59+08:00` }),
    };
  }
  if (method === 'GET' && resource === 'people-view' && !id) {
    const from = dateValue(url.searchParams.get('from'), '开始日期') ?? view.today;
    const to = dateValue(url.searchParams.get('to'), '结束日期') ?? view.calendar.workdays.range.to;
    const pool = url.searchParams.get('pool');
    const group = url.searchParams.get('group');
    const overlay = url.searchParams.get('overlay') === 'true' ? withSavedTrials(view) : undefined;
    const describe = describePeopleOccupations(view, overlay?.occupations ?? view.capacity.occupations, ctx.who, overlay);
    const waiting = new Map<string, { name: string; people: string[]; seats: number }[]>();
    for (const [id, forecast] of view.capacity.forecasts) {
      const item = view.state.items.get(id)?.value;
      if (!item || (item.status !== '已接纳' && item.status !== '进行中')) continue;
      const people = item.devNames ?? [];
      const seats = Math.max(0, (item.devPeople ?? 0) - people.length);
      for (const day of forecast.wait) {
        const list = waiting.get(day) ?? [];
        list.push({ name: item.name, people, seats });
        waiting.set(day, list);
      }
    }
    return {
      people: view.capacity.people.filter((person) => (!pool || person.pool === pool) && (!group || person.group === group)),
      days: [...view.capacity.daily].filter(([date]) => from <= date && date <= to)
        .flatMap(([, row]) => Object.values(row).filter((slice) => !pool || pool === slice.pool)).map((slice) =>
          {
            const hypothetical = overlay?.daily.get(slice.date)?.[slice.pool];
            return { ...slice, hypotheticalFree: hypothetical?.free,
              trialOccupations: hypothetical?.occupations.filter((occupation) => view.state.savedTrials.has(occupation.sourceId))
                .map((occupation) => describe(occupation, slice.date)),
              waiting: slice.pool === '开发' ? waiting.get(slice.date) ?? [] : [],
              occupations: slice.occupations.map((occupation) => describe(occupation, slice.date)),
            };
          }),
      groups: [...new Set(view.capacity.people.map((person) => person.group).filter(Boolean))],
      sealDates: view.calendar.trains.flatMap((train) => train.depart && 'seal' in train && train.seal ? [train.seal] : []),
      conflicts: view.capacity.conflicts.filter((entry) => entry.from <= to && entry.to >= from && (!pool || pool === entry.pool)),
    };
  }
  const boardingResult = await boardingRoute(ctx);
  if (boardingResult) return boardingResult;
  const itemResult = await itemMutation(ctx);
  if (itemResult) return itemResult;
  const levelsResult = await roleLevelsRoute(ctx);
  if (levelsResult) return levelsResult;
  const workPools = await workPoolsRoute(ctx);
  if (workPools) return workPools;
  const poolResult = await poolRoute(ctx, options.freeSoonWorkdays);
  if (poolResult) return poolResult;
  const calendarResult = await calendarMutation(ctx, options.calendar);
  if (calendarResult) return calendarResult;
  const queueResult = await queueRoute(ctx);
  if (queueResult) return queueResult;
  const importResult = await importsRoute(ctx, options.calendar);
  if (importResult) return importResult;
  const correction = await correctionRoute(ctx);
  if (correction) return correction;
  return missing('接口不存在');
}

function isDownload(value: Body | Download): value is Download {
  return Buffer.isBuffer(value.data) && typeof value.type === 'string' && typeof value.fileName === 'string';
}

export function createApplication(options: AppOptions) {
  const { clock, store, calendar } = options;
  const reader = options.reader ?? createViewReader(store, calendar, clock, options.log);
  const notifier = options.notifier ?? createNotifier(store, clock);
  const streams = new Set<ServerResponse>();
  const broadcast = (data: Body) => {
    const frame = `data: ${JSON.stringify(data)}\n\n`;
    for (const stream of streams) stream.write(frame);
  };
  const writer = createWriter(store, calendar, clock, reader, options.log, async (before, after, entries, impact, actor, batch, notices, prior) => {
    try {
      await sendNotices(notifier, notices);
      for (const { kind, seqs } of readMarks(before, after, prior, entries, options.accounts)) await store.markReadBySeq(kind, seqs);
    } catch (error) { options.log?.('notification-error', { message: String(error), version: after.state.version }); }
    const first = entries[0];
    const item = first && after.state.items.get(first.target.id)?.value;
    const verbs: Partial<Record<NonNullable<typeof first>['kind'], string>> = {
      'item.accept': '确认了排期', 'item.create': '提出了', 'item.update': '修改了', 'remaining.update': '更新了剩余天数',
      'acceptance.pass': '登记了验收通过', 'item.status': '改了状态', 'train.boarding': '记录了上车结论',
    };
    const text = batch ? `${actor.name}导入了 Excel` : first && item && verbs[first.kind]
      ? `${actor.name}${verbs[first.kind]} ${item.name}` : `${actor.name}更新了数据`;
    // 加入申请的写入只推版本号，不带写入人和姓名（D-166）
    broadcast(entries.some((entry) => isJoinEntry(entry.kind)) ? { dataVersion: after.state.version } : { dataVersion: after.state.version, text, by: actor.id });
  }, options.accounts, (before, after, entries, impact, actor, batch, prior) =>
    planNotices(before, after, entries, impact, actor, batch, options.freeSoonWorkdays, options.accounts, prior));
  const rules = options.accounts;
  if (options.identity && !rules) throw new Error('接了统一账号必须配 admins（管理员的工号）');

  /** `admins` 里的人名单里还没有的，先自动加一行（2.2 节，D-166）；同时到的两个请求只加一行。 */
  async function addAdmin(account: Account, request: IncomingMessage): Promise<void> {
    const current = await reader.read();
    const people = [...current.state.people.values()].map(({ value }) => value);
    if (people.some((person) => person.empNo === account.empNo)) return;
    const base = account.name ?? account.empNo;
    const name = people.some((person) => person.name === base) ? `${base}（${account.empNo}）` : base;
    const id = newPersonId((key) => current.state.people.has(key), account.empNo, name);
    const actor: Person = { id, name, pool: '不占池', roles: ['管理员'] };
    await writer({
      actor, level: 5, baseVersion: current.state.version, preview: false,
      client: request.headers['x-capboard-client'] === 'cli' ? 'cli' : 'web',
      prepare(view) {
        if ([...view.state.people.values()].some(({ value }) => value.empNo === account.empNo)) return { drafts: [], result: undefined };
        if (view.state.people.has(id)) throw new ApiError(409, 'VERSION_CONFLICT', '名单刚被改过，请刷新后再试');
        const payload = { id: [null, id], name: [null, name], empNo: [null, account.empNo], pct: [null, 100], roles: [null, []] };
        return { drafts: [{ kind: 'person.upsert', target: { type: 'person', id }, payload, reason: '按配置 admins 自动加入名单' }], result: undefined };
      },
    });
  }

  const server = createServer((request, response) => {
    void handle(request, response);
  });
  server.on('capboard:daily', broadcast);
  const close = server.close.bind(server);
  server.close = (callback) => {
    for (const stream of streams) stream.end();
    return close(callback);
  };
  return server;

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const requestId = randomUUID();
    const started = performance.now();
    let actor: string | undefined;
    let pathname = '';
    response.once('finish', () => options.log?.('request', {
      requestId, method: request.method, path: pathname, actor, status: response.statusCode,
      durationMs: Math.round(performance.now() - started),
    }));
    response.setHeader('X-Request-Id', requestId);
    response.setHeader('Cache-Control', 'no-store');
    let meta = { dataVersion: 0, asOf: { today: clock.today(), lastWriteAt: null as string | null, lastImportAt: null as string | null } };
    /** 今天的数据；403 按它补有这一级的人。 */
    let current: View | undefined;
    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      pathname = url.pathname;
      if (request.method === 'GET' && ['/', '/capboard-web.js', '/capboard-web.css'].includes(url.pathname)) {
        if (url.pathname === '/') {
          response.setHeader('Content-Type', 'text/html; charset=utf-8');
          response.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>产能看板</title><link rel="stylesheet" href="capboard-web.css"><div id="app"></div><script defer src="capboard-web.js"></script></html>');
        } else {
          const javascript = url.pathname.endsWith('.js');
          response.setHeader('Content-Type', javascript ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8');
          response.end(readAsset(javascript ? 'webJs' : 'webCss'));
        }
        return;
      }
      const match = /^\/api\/v1\/(.+)$/.exec(url.pathname);
      if (!match) return missing('接口不存在');
      let path: string[];
      try { path = match[1].split('/').map(decodeURIComponent); }
      catch { return badRequest('请求路径编码无效'); }
      if (path.length === 1 && path[0] === 'events' && request.method === 'GET') {
        const dataVersion = await store.currentVersion();
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
        response.write(`data: ${JSON.stringify({ dataVersion, today: clock.today() })}\n\n`);
        streams.add(response);
        const heartbeat = setInterval(() => response.write(': keepalive\n\n'), 25_000);
        response.once('close', () => { clearInterval(heartbeat); streams.delete(response); });
        return;
      }
      const asOf = dateValue(url.searchParams.get('asOf'), '查看日期');
      if (asOf && asOf > clock.today()) return invalid('查看日期不能晚于今天');
      if (asOf && asOf < clock.today() && request.method !== 'GET'
        && !(path.length === 1 && ['trials', 'estimate'].includes(path[0]))) return invalid('回看时只能查询');
      const preview = url.searchParams.get('preview') === 'true';
      refuseUnsupportedPreview(request.method, path, preview);
      if (request.method === 'GET' && path.length === 2 && path[0] === 'auth' && path[1] === 'callback') {
        if (!options.identity?.callback) return missing('接口不存在');
        try { await options.identity.callback(request, response); }
        catch (error) { throw new Error('服务端插件身份回调失败', { cause: error }); }
        return;
      }
      let account: Account | undefined;
      if (options.identity) {
        try {
          const resolved: unknown = await options.identity.resolve(request);
          if (resolved !== undefined) {
            account = accountOf(resolved);
            if (!account) options.log?.('identity-error', { requestId, message: '服务端插件返回的不是 { empNo: 非空字符串 }' });
          }
        } catch (error) {
          options.log?.('identity-error', { requestId, message: error instanceof Error ? error.message : String(error), stack: errorTrace(error) });
        }
        if (account && rules?.admins.includes(account.empNo)) await addAdmin(account, request);
      }
      const view = await reader.read(asOf);
      const imports = await store.listImports({ untilTime: `${view.today}T23:59:59+08:00` });
      meta = {
        dataVersion: view.state.version,
        asOf: { today: view.today, lastWriteAt: view.state.lastWriteAt, lastImportAt: imports.at(-1)?.at ?? null },
      };
      current = asOf && asOf !== clock.today() ? await reader.read() : view;
      const identityState = current.state;
      const people = [...identityState.people.values()].map(({ value }) => value);
      // 统一账号模式只按当前工号认人（D-166）；选人模式按请求头的工号或姓名、Cookie 的人员 id
      const person = options.identity ? account && people.find((one) => one.empNo === account!.empNo) : selfDeclared.resolve(request, people);
      const who: Identity | undefined = person ? identify(person, identityState.roleLevels, rules) : undefined;
      actor = who?.id ?? (account ? accountKey(account.empNo) : undefined);
      let payload: Body | Download;
      if (path[0] === 'notifications' && path.length === 1 && request.method === 'GET') {
        const rows = await store.listNotifications(inboxKey({ who, account, accounts: rules }));
        payload = { notifications: rows, unread: rows.filter((row) => !row.readAt).length };
      } else if (path[0] === 'notifications' && path.length === 3 && path[2] === 'read' && request.method === 'POST') {
        const key = inboxKey({ who, account, accounts: rules });
        const id = Number(path[1]);
        if (!Number.isSafeInteger(id) || id < 1) return badRequest('通知编号无效');
        await store.markRead(key, id);
        payload = { read: true };
      } else {
        payload = await previewing.run(preview, () => dispatch({
          request, response, url, path, view, who, account, accounts: rules, store, writer, preview,
          client: request.headers['x-capboard-client'] === 'cli' ? 'cli' : 'web',
        }, options));
      }
      if (isDownload(payload)) {
        response.setHeader('Content-Type', payload.type);
        response.setHeader('Content-Disposition', `attachment; filename="${payload.fileName}"`);
        response.setHeader('X-Capboard-Data-Version', String(meta.dataVersion));
        response.setHeader('X-Capboard-As-Of', JSON.stringify(meta.asOf));
        response.end(payload.data);
      } else {
        if ((typeof payload.dataVersion === 'number' && payload.dataVersion !== meta.dataVersion) || 'importId' in payload) {
          const latest = await reader.read(asOf);
          const batch = (await store.listImports()).at(-1);
          meta = { dataVersion: latest.state.version,
            asOf: { today: latest.today, lastWriteAt: latest.state.lastWriteAt, lastImportAt: batch?.at ?? null } };
        }
        sendJson(response, 200, { ...meta, ...payload });
      }
    } catch (thrown) {
      // 所有 requirePermission 的 403 在这一处补 holders，各路由不用传名单（D-171、D-183）
      const error = current ? withHolders(thrown, current, rules) : thrown;
      if (response.headersSent) {
        options.logError?.(requestId, error);
        response.destroy();
        return;
      }
      if (error instanceof ApiError) sendJson(response, error.status, {
        ...meta, error: { code: error.code, message: error.message, details: error.details },
      });
      else {
        if (options.logError) options.logError(requestId, error);
        else console.error(requestId, errorTrace(error));
        sendJson(response, 500, {
          ...meta, error: { code: 'INTERNAL_ERROR', message: `服务端错误，请提供请求编号 ${requestId}`, details: { requestId } },
        });
      }
    }
  }
}

/** 插件 `resolve` 的返回要是 `{ empNo: 非空字符串, name? }`；姓名空的当没给（11.2 节）。 */
function accountOf(value: unknown): Account | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { empNo, name } = value as Record<string, unknown>;
  if (typeof empNo !== 'string' || !empNo.trim()) return undefined;
  return typeof name === 'string' && name.trim() ? { empNo, name: name.trim() } : { empNo };
}

function sendJson(response: ServerResponse, status: number, body: Body): void {
  const json = JSON.stringify(body);
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(json);
}
