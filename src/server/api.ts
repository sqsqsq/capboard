import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename } from 'node:path';
import type { Client } from '../data/store.ts';
import type { Change } from '../plan/changes.ts';
import { calc } from '../plan/calc.ts';
import { within } from '../plan/ctx.ts';
import type { Day, Level, LogLine, Person } from '../plan/types.ts';
import { auditOf, changed } from './audit.ts';
import type { Account } from './auth.ts';
import { countValue, dateValue, object, readFile, readJson, textValue } from './body.ts';
import { buildInfo, cliDownload } from './build-info.ts';
import { ApiError, badRequest, invalid, missing, swapped } from './errors.ts';
import { Reply, type AppOptions } from './http.ts';
import { importsOf } from './imports.ts';
import { checkNodeVersion } from './runtime.ts';
import { actorOf, join, login, scene, session } from './session.ts';
import { blankFile } from './source/file.ts';
import { reports } from './report.ts';
import type { Visible } from './visible.ts';
import { gaps } from './daily.ts';
import { addDays, CARRIED, DAILY, FILLED, PAST_DAYS, type World, type Worlds } from './world.ts';
import type { Conflicts, Writer } from './write.ts';

/** 一次请求：谁、看哪天的数据、能看到什么。 */
export interface Call {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  method: string;
  path: string[];
  account?: Account;
  /** 登录插件坏了，认不出是谁；和没登录是两回事。 */
  loginError: boolean;
  person: Person | null;
  level: Level;
  world: World;
  /** 在看过去某一天。 */
  back: boolean;
  visible: Visible;
  client: Client;
}

/** 只能从 `/join` 来：里面的工号由服务端填。 */
const serverOnly = new Set(['apply.submit', 'apply.withdraw', 'apply.enroll', DAILY, FILLED, CARRIED]);
/** 请求头：网页、命令行手上是哪一份数据。回答里也带。 */
const MARK = 'x-capboard-data';
/** 手上是旧的那份也能要：不看数据，或者本来就是来取新的。 */
const anyData = new Set(['version', 'health', 'downloads/cli', 'template', 'source/blank', 'session', 'login']);
/** 收件箱给最近多少条。 */
const INBOX = 200;

/** 不登录也能看：插件只写文件名。来源加载不了的原因里可能有内部地址，只写在日志里。 */
function pluginSeen(plugin: AppOptions['plugin']) {
  if (!plugin) return undefined;
  const { file, source, ...rest } = plugin;
  return {
    file: basename(file),
    ...rest,
    ...source ? { source: { ...source, ...source.error === undefined ? {} : { error: '加载失败，原因见服务端日志' } } } : {}
  };
}

export function createApi(given: AppOptions & { worlds: Worlds; writer: Writer }) {
  const options = given.instance === '体验' ? given : { ...given, trial: undefined };
  const { store, worlds, writer, source } = options;
  const platform = source?.platform ?? null;
  // 全量有几兆：同一版数据、看得到的一样的人，用同一份字符串
  const wholes = new Map<string, string>();

  /** 停用过的那几天还在补：网页写“正在整理”，补完了会给一次全量。 */
  const filling = (world: World) => {
    const days = gaps(world);
    return days.length ? { filling: { from: days[0], to: days.at(-1)! } } : {};
  };

  function whole({ world, visible, person }: Call): Reply {
    const key = `${world.base.mark}|${world.version}|${world.state.today}|${visible.key(world.state)}`;
    const body = wholes.get(key) ?? JSON.stringify({ state: visible.state(world.state), past: world.past }).slice(1);
    wholes.delete(key);
    wholes.set(key, body);
    if (wholes.size > 6) wholes.delete(wholes.keys().next().value!);
    const head = JSON.stringify({
      version: world.version,
      mark: world.base.mark,
      today: world.state.today,
      me: person?.id ?? null,
      platform,
      limits: options.limits,
      first: world.first,
      ...world.old ? { old: true } : {},
      ...filling(world)
    });
    return new Reply(`${head.slice(0, -1)},${body}`, 'application/json; charset=utf-8');
  }

  /** 这几次操作只给改动不够：隔了一天、改了过去的冻结、本人能看到的范围变了，要重新取全量。 */
  const reload = ({ world, person, visible }: Call, acts: readonly { type: string; changes: readonly Change[]; days?: readonly Day[] }[]) => acts.some(
    ({ type, changes, days }) =>
      type === DAILY
      || type === FILLED
      || type === CARRIED
      // 只动了更早的那些天，手上本来就没有，不用重取
      || type.startsWith('past.') && (days ?? ['9']).some((day) => day >= addDays(world.state.today, -PAST_DAYS))
      || visible.whole(changes, world.state)
      || changes.some(({ key, field }) =>
        key === 'roleLevels'
        || !!person && key === `people/${person.id}` && (field === undefined || field === 'roles' || field === 'active')
      )

  );

  /** 全量，或者从某一版以来的改动。 */
  function state(call: Call): unknown {
    const { world, person, visible, back } = call;
    const since = countValue(call.url.searchParams.get('since'), 'since');
    const other = call.request.headers[MARK] !== undefined && call.request.headers[MARK] !== world.base.mark;
    if (since === undefined || back || other || since > world.version || since < world.base.seq) return whole(call);
    const acts = world.acts.filter((act) => act.seq > since);
    if (reload(call, acts)) return whole(call);
    return {
      version: world.version,
      today: world.state.today,
      me: person?.id ?? null,
      platform,
      ...filling(world),
      changes: visible.changes(acts.flatMap((act) => act.changes)),
      // 网页提示“谁做了什么”
      acts: acts.flatMap((one) => visible.act(one) ?? []).map(({ seq, at, by, byName, title }) => ({ seq, at, by, byName, title }))
    };
  }

  /** 查自己的操作，等正在存的存完再答：网页断了连接，靠它认那一次存上没有，答早了人会照着提示再存一份。 */
  async function audit(call: Call): Promise<unknown> {
    if (call.back || !call.person || call.url.searchParams.get('by') !== call.person.id) return auditOf(call, store);
    await writer.saved();
    return auditOf({ ...call, world: await worlds.now() }, store);
  }

  /** 409 里写着别人改了什么，也要按看的人过滤。 */
  const seen = <T>({ visible, world }: Call, work: Promise<T>): Promise<T> => work.catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 409) {
      const { conflicts = [] } = error.details as Partial<Conflicts>;
      throw new ApiError(409, error.code, error.message, {
        conflicts: conflicts.flatMap((one) => visible.act(one) ?? []).map((one) => {
          const { seq, at, by, byName, title, lines } = one;
          // 只列撞上的那几处；写不成一项一项的，给当时回执上的几句
          return { seq, at, by, byName, title, lines: changed(one, world.state) ?? lines };
        })
      });
    }
    throw error;
  });

  async function act(call: Call): Promise<unknown> {
    const type = call.path[1];
    if (serverOnly.has(type)) return missing('不支持此操作');
    const actor = actorOf(call, options.accounts);
    const body = await readJson(call.request);
    const baseVersion = countValue(body.baseVersion, 'baseVersion') ?? badRequest('缺少 baseVersion');
    const saveId = textValue(body.saveId, 'saveId');
    if (saveId && saveId.length > 40) return badRequest('saveId 最长 40 个字');
    const result = await seen(
      call,
      writer.act({
        type,
        payload: body.payload == null ? {} : object(body.payload, 'payload'),
        baseVersion, actor, saveId,
        mark: call.world.base.mark,
        client: call.client,
        preview: call.url.searchParams.get('preview') === 'true',
        source: source && { platform: source.platform, pulls: source.pullsOf(actor.key) },
      })
    );
    // reload：这些改动套上去还不够，网页要再取一次全量
    return {
      ...result,
      changes: call.visible.changes(result.changes),
      ...reload(call, [{ type, changes: result.changes, days: Object.keys(result.past ?? {}) }]) ? { reload: true } : {}
    };
  }

  async function notices(call: Call): Promise<unknown> {
    const actor = actorOf(call, options.accounts);
    if (call.method === 'POST') {
      const { ids } = await readJson(call.request);
      // 通知的编号换过以后会重排
      if ((await worlds.now()).base.mark !== call.world.base.mark) throw swapped();
      if (ids != null && !Array.isArray(ids)) return badRequest('ids 必须是通知编号的列表');
      const list = ids?.slice(0, 1000).map((id) => countValue(id, '通知编号')!);
      if (!list || list.length) await store.markRead(actor.key, list);
      return { read: true };
    }
    const rows = await store.listNotifications(actor.key);
    return {
      unread: rows.filter((row) => !row.readAt).length,
      notices: rows.slice(0, INBOX).map(({ id, at, data, title, body, link, readAt }) => ({
        // 1.x 的通知没有 data，按当时发出去的字显示
        ...data ?? { to: actor.key, on: at.slice(0, 10), by: null, text: title, lines: body ? [body] : [title], link: null },
        id: String(id),
        at,
        href: link,
        read: !!readAt,
      })),
    };
  }

  /** 本人的列表设置：列、页长、常用筛选。只有本人读写，不进操作记录和同步 */
  async function prefs(call: Call): Promise<unknown> {
    const { person } = call;
    if (!person) {
      if (call.method === 'POST') throw new ApiError(403, 'FORBIDDEN', '请先选择身份或登录');
      return { prefs: {} };
    }
    const had = await store.listPrefs(person.id);
    if (call.method === 'GET') return { prefs: had };
    const { key, value } = await readJson(call.request);
    if (typeof key !== 'string' || !/^[\w:./-]{1,80}$/.test(key)) return badRequest('key 无效');
    if (value === undefined || JSON.stringify(value).length > 40_000) return badRequest('保存的设置过多，请删除部分常用筛选后重试');
    if (value !== null && !Object.hasOwn(had, key) && Object.keys(had).length >= 200) return badRequest('保存的设置过多');
    await store.savePref(person.id, key, value);
    return { saved: true };
  }

  /** 更正历史时要的更早几天：全量只带近一段，不为几个人的更正把历年的都发一遍。只给选中的那几个人。 */
  async function past({ url, world, level }: Call): Promise<unknown> {
    if (level < 4) throw new ApiError(403, 'FORBIDDEN', '更正历史记录需 4 级权限');
    const query = url.searchParams, ids = new Set(textValue(query.get('people'), 'people')?.split(','));
    const from = dateValue(query.get('from'), '开始日期') ?? badRequest('缺少开始日期'), to = dateValue(query.get('to'), '结束日期') ?? badRequest('缺少结束日期');
    if (addDays(from, 500) < to) return invalid('日期范围过长，请分段办理');
    const days = Object.entries(await worlds.frozen(world, from, to));
    return { past: Object.fromEntries(days.map(([day, one]) => [day, { ...one, people: Object.fromEntries(Object.entries(one.people).filter(([id]) => ids.has(id))) }])) };
  }

  function logs({ url, world, visible }: Call): unknown {
    const kind = textValue(url.searchParams.get('kind'), 'kind') ?? badRequest('缺少 kind');
    const id = textValue(url.searchParams.get('id'), 'id') ?? badRequest('缺少 id');
    // 需求、班次、火车连着下面的一起给，和各自页面上列的一样
    const under: Record<string, () => (line: LogLine) => boolean> = {
      demand: () => ({ demandId }) => demandId === id,
      shift: () => {
        const { state } = world, { live, target } = within({ state, me: null }, () => calc(state));
        // 排在这一班的，和预计会落到这一班的
        const here = Object.values(state.targets).filter((one) =>
          !one.withdrawn && (one.released?.shiftId ?? one.board?.shiftId ?? one.plan) === id || live(one) && target[one.id].forecast === id
        );
        return ({ objId }) => here.some((one) => one.id === objId);
      },
      train: () => ({ objId }) => world.state.shifts[objId]?.trainId === id,
    };
    const below = Object.hasOwn(under, kind) ? under[kind]() : () => false;
    return { logs: visible.logs(world.logs.filter((line) => line.kind === kind && line.objId === id || below(line))) };
  }

  async function pull(call: Call): Promise<unknown> {
    if (!source) return missing('没有接入只读来源');
    const actor = actorOf(call, options.accounts);
    const { person, world, request, url } = call;
    const how = {
      ctx: { state: world.state, me: person, platform: source.platform, pulls: source.pullsOf(actor.key) },
      asker: { id: actor.key, name: actor.name, empNo: person?.empNo, request },
    };
    if (call.path[1] === 'file') {
      const name = textValue(url.searchParams.get('name'), '文件名') ?? badRequest('缺少文件名');
      return source.file(name, await readFile(request, 10), url.searchParams.get('use') === 'refresh' ? 'refresh' : 'import', how);
    }
    return source.query(call.path[1], await readJson(request), how);
  }

  async function health() {
    const nodeVersion = process.versions.node;
    const runtime = checkNodeVersion(nodeVersion, buildInfo.nodeMajor);
    return {
      ...await store.health(),
      timezone: 'Asia/Shanghai',
      nodeVersion,
      nodeWarning: runtime.ok ? runtime.warning : undefined,
      plugin: pluginSeen(options.plugin),
      ...options.accounts ? { admins: options.accounts.admins.length } : {}
    };
  }

  const people = reports(worlds);
  const imports = importsOf(writer, options.accounts);
  const routes: Record<string, (call: Call) => unknown> = {
    'GET version': () => ({ ...buildInfo, instance: options.instance }),
    'GET health': health,
    'GET downloads/cli': () => cliDownload ? new Reply(cliDownload, 'application/octet-stream', 'capboard.cjs') : missing('这不是发布包，没有命令行工具'),
    'GET session': (call) => session(call, options),
    'POST login': (call) => login(call, options),
    'POST scene': (call) => scene(call, options),
    'POST join': (call) => join(call, options),
    'POST join/withdraw': (call) => join(call, options),
    'GET state': state,
    'POST act/*': act,
    'GET notices': notices,
    'POST notices/read': notices,
    'GET prefs': prefs,
    'POST prefs': prefs,
    'GET logs': logs,
    'GET past': past,
    'GET audit': audit,
    'GET report': people.report,
    'GET report/export': people.export,
    'POST import/check': imports.check,
    'POST import/apply': (call) => seen(call, imports.apply(call)),
    'GET export': imports.export,
    'GET template': imports.template,
    // 空白的单据清单。文件名由网页的 download 写，响应头里放不了中文
    'GET source/blank': async () => new Reply(await blankFile(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    'POST source/*': pull,
  };

  return async (call: Call): Promise<unknown> => {
    const [first, second] = call.path;
    const route = routes[`${call.method} ${call.path.join('/')}`] ?? (
      call.path.length === 2 && second ? routes[`${call.method} ${first}/*`] : undefined
    );
    if (!route) throw new ApiError(404, 'NOT_FOUND', '接口不存在');
    const { mark } = call.world.base, sent = call.request.headers[MARK], what = call.path.join('/');
    call.response.setHeader(MARK, mark);
    // 能换场景的实例，要改东西的都得说清看的是哪一份；没换之前打开的旧网页也就拦住了
    const must = options.trial && call.method === 'POST';
    if (!anyData.has(what) && !(what === 'state' && !call.back) && (sent === undefined ? must : sent !== mark)) throw swapped();
    return route(call);
  };
}
