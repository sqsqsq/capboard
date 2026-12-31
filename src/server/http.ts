import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { readAsset } from '../assets.ts';
import type { CalendarConfig } from '../core/calendar.ts';
import type { AccountRules } from '../core/role-levels.ts';
import type { StoreProvider } from '../data/store.ts';
import type { Level, Person } from '../plan/types.ts';
import { createApi, type Call } from './api.ts';
import { accountKey, accountOf, selfDeclared, type Account, type IdentityProvider } from './auth.ts';
import { dateValue } from './body.ts';
import { buildInfo } from './build-info.ts';
import type { Clock } from './clock.ts';
import { ApiError, badRequest, invalid, missing } from './errors.ts';
import { errorTrace } from './ops/log.ts';
import { isAdmin, levelIn } from './people.ts';
import { noticeSender, type Notifier, type PluginInfo } from './providers.ts';
import { enrollAdmin } from './session.ts';
import type { SourceService } from './source/service.ts';
import type { Trial } from './start.ts';
import { visibleTo } from './visible.ts';
import { createWorld } from './world.ts';
import { createWriter } from './write.ts';

export interface AppOptions {
  store: StoreProvider;
  clock: Clock;
  calendar: CalendarConfig;
  instance: '正式' | '体验';
  identity?: IdentityProvider;
  /** 统一账号模式的规则；插件提供身份时必须有（D-166）。 */
  accounts?: AccountRules;
  plugin?: PluginInfo;
  notify?: Notifier;
  source?: SourceService;
  /** 体验实例能在页面上换起点；正式实例给了也不用。 */
  trial?: Trial;
  /** 登录插件最多等多少毫秒，不给是 10 秒。 */
  identityMs?: number;
  /** 配置里的 alerts 和 overload：看几天以内空出来的人，多少天里排多几天算经常。网页算这两块时用。 */
  limits?: { freeSoonWorkdays: number; overload: { windowDays: number; minDays: number } };
  logError?: (requestId: string, error: unknown) => void;
  log?: (event: string, details: Record<string, unknown>) => void;
}

/** 文件一类不是 JSON 的回答。 */
export class Reply {
  readonly data: Buffer | string;
  readonly type: string;
  readonly fileName?: string;
  constructor(data: Buffer | string, type: string, fileName?: string) {
    this.data = data;
    this.type = type;
    this.fileName = fileName;
  }
}

const zip = promisify(gzip);
/** 标签页的图标，就是左上角那个标志。写在页面里，浏览器不再另外去要 favicon.ico。 */
const icon = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='-3 -3 28 28' `
  + `fill='none' stroke='#fff' stroke-width='2.4' stroke-linecap='round'>`
  + `<rect x='-3' y='-3' width='28' height='28' rx='6' fill='#14284b' stroke='none'/><path d='M2 7h5M11.5 7H20M2 15h9M15.5 15H20'/>`
  + `<circle cx='9.2' cy='7' r='2.2'/><circle cx='13.2' cy='15' r='2.2' fill='#fff'/></svg>`;
const page = '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>产能看板</title>'
  + `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon)}">`
  + '<link rel="stylesheet" href="capboard-web.css"><div id="app"></div><script defer src="capboard-web.js"></script></html>';
const files: Record<string, () => Reply> = {
  '/': () => new Reply(page, 'text/html; charset=utf-8'),
  '/capboard-web.js': () => new Reply(readAsset('webJs'), 'text/javascript; charset=utf-8'),
  '/capboard-web.css': () => new Reply(readAsset('webCss'), 'text/css; charset=utf-8'),
};
const UPGRADED = '看板已升级，请刷新网页；命令行工具请重新下载';
/** 1.x 还留着的几个：旧命令行先问版本；登录插件回跳的地址在公司账号那边登记过，不能变。 */
const kept = /^\/api\/v1\/(version|health|downloads\/cli|auth\/callback)$/;

export function createApplication(options: AppOptions) {
  const { clock, store, accounts: rules, identity, log } = options;
  if (identity && !rules) throw new Error('接了统一账号必须配 admins（管理员的工号）');
  const worlds = createWorld(store, options.calendar, clock, rules);
  const writer = createWriter({ worlds, store, clock, rules, send: noticeSender(options.notify, log), log });
  const api = createApi({ ...options, worlds, writer });

  /** 问插件是谁，等不到就算出错：插件卡住时请求不能一直挂着。 */
  async function ask(request: IncomingMessage): Promise<unknown> {
    const done = new AbortController();
    const wait = options.identityMs ?? 10_000;
    try {
      return await Promise.race([
        identity!.resolve(request),
        delay(wait, undefined, { signal: done.signal }).then(() => { throw new Error(`服务端插件 ${wait / 1000} 秒没有给出身份`); }),
      ]);
    } finally { done.abort(); }
  }

  /** 这个请求是公司账号里的哪个人。认不出、返回得不对都当没登录；插件抛错、不回答也不放人，另外告诉网页是登录坏了（null）。 */
  async function accountIn(request: IncomingMessage, requestId: string): Promise<Account | undefined | null> {
    try {
      const resolved = await ask(request);
      if (resolved === undefined) return undefined;
      const account = accountOf(resolved);
      if (!account) log?.('identity-error', { requestId, message: '服务端插件返回的不是 { empNo: 非空字符串 }' });
      return account;
    } catch (error) {
      log?.('identity-error', { requestId, message: error instanceof Error ? error.message : String(error), stack: errorTrace(error) });
      return null;
    }
  }

  async function answer(request: IncomingMessage, response: ServerResponse, url: URL, note: { id: string; actor?: string }): Promise<
    unknown
  > {
    const method = request.method ?? 'GET';
    const file = method === 'GET' && Object.hasOwn(files, url.pathname) && files[url.pathname];
    if (file) return file();
    const old = url.pathname.startsWith('/api/v1/');
    if (old && !kept.test(url.pathname)) throw new ApiError(410, 'UPGRADED', UPGRADED);
    const match = /^\/api\/v[12]\/(.+)$/.exec(url.pathname);
    if (!match) return missing('接口不存在');
    let path: string[];
    try {
      path = match[1].split('/').map(decodeURIComponent);
    } catch {
      return badRequest('请求路径编码无效');
    }
    if (method === 'GET' && path.join('/') === 'auth/callback') {
      if (!identity?.callback) return missing('接口不存在');
      try {
        await identity.callback(request, response);
      } catch (cause) {
        const error = new Error('服务端插件身份回调失败', { cause });
        // 人在浏览器里等着登录：回到看板再提示，不停在一段 JSON 上。放在网关子路径下也要对，所以用相对地址
        if (response.headersSent || !request.headers.accept?.includes('text/html')) throw error;
        fault(note.id, error);
        response.writeHead(302, { Location: '../../../?login=failed' }).end();
      }
      return undefined;
    }

    const asked = identity ? await accountIn(request, note.id) : undefined;
    const account = asked ?? undefined;
    let world = await writer.today();
    if (isAdmin(account, rules) && !Object.values(world.state.people).some((person) => person.empNo === account!.empNo)) {
      await enrollAdmin(writer, world, account!);
      world = await worlds.now();
    }
    const people = Object.values(world.state.people);
    // 统一账号模式只按当前工号认人（D-166）；选人模式按请求头的工号或姓名、Cookie 的人员编号
    const person: Person | null = (
      identity ? account && people.find((one) => one.empNo === account.empNo) : selfDeclared.resolve(request, people)
    )
      ?? null;
    const level: Level = levelIn(world.state, person);
    note.actor = person?.id ?? (account ? accountKey(account.empNo) : undefined);

    const asOf = dateValue(url.searchParams.get('asOf'), '查看日期');
    if (asOf && asOf > clock.today()) return invalid('查看日期不能晚于今天');
    const back = !!asOf && asOf < clock.today();
    if (back && method !== 'GET') return invalid('正在查看过去的数据，只能查看，不能修改');
    const shown = back ? await worlds.at(asOf) : world;
    const call: Call = {
      request, response, url, method, path, account, person, level,
      loginError: asked === null,
      world: shown,
      back,
      visible: visibleTo({ id: person?.id ?? null, level }, shown.state),
      client: request.headers['x-capboard-client'] === 'cli' ? 'cli' : 'web',
    };
    return api(call);
  }

  const fault = (requestId: string, error: unknown) =>
    options.logError ? options.logError(requestId, error) : console.error(requestId, errorTrace(error));

  async function send(request: IncomingMessage, response: ServerResponse, status: number, body: unknown): Promise<void> {
    const reply = body instanceof Reply ? body : new Reply(JSON.stringify(body), 'application/json; charset=utf-8');
    let data = typeof reply.data === 'string' ? Buffer.from(reply.data) : reply.data;
    response.statusCode = status;
    response.setHeader('Content-Type', reply.type);
    if (reply.fileName) {
      // 头里只能写 ASCII，中文名要按 RFC 6266 编码；不会读这种写法的工具另取自己的名字
      const plain = /^[\w.-]+$/.test(reply.fileName);
      response.setHeader(
        'Content-Disposition',
        plain ? `attachment; filename="${reply.fileName}"` : `attachment; filename*=UTF-8''${encodeURIComponent(reply.fileName)}`
      );
    }
    response.setHeader('Vary', 'Accept-Encoding');
    if (data.length > 1024 && !reply.fileName && /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''))) {
      data = await zip(data);
      response.setHeader('Content-Encoding', 'gzip');
    }
    response.setHeader('Content-Length', data.length);
    response.end(data);
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const note: { id: string; actor?: string } = { id: randomUUID() };
    const started = performance.now();
    let pathname = '';
    response.once('finish', () => log?.('request', {
      requestId: note.id,
      method: request.method,
      path: pathname,
      actor: note.actor,
      status: response.statusCode,
      durationMs: Math.round(performance.now() - started),
    }));
    response.setHeader('X-Request-Id', note.id);
    // 开着的旧网页发现它变了，就提示刷新
    response.setHeader('X-Capboard-Build', [buildInfo.version, buildInfo.builtAt].filter(Boolean).join(' '));
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      let url: URL;
      try {
        url = new URL(request.url ?? '/', 'http://localhost');
      } catch {
        return badRequest('请求地址无效');
      }
      pathname = url.pathname;
      const body = await answer(request, response, url, note);
      if (!response.headersSent) await send(request, response, 200, body);
    } catch (error) {
      const known = error instanceof ApiError ? error : null;
      if (known && known.status < 500 && !response.headersSent) {
        await send(request, response, known.status, { error: { code: known.code, message: known.message, details: known.details } });
        return;
      }
      fault(note.id, error);
      if (response.headersSent) return void response.destroy();
      const message = `${known?.message ?? '服务端出现异常'}，请提供请求编号 ${note.id}`;
      await send(request, response, 500, { error: { code: 'INTERNAL_ERROR', message, details: { requestId: note.id } } });
    }
  }

  // 导入时“用文件里的”几格写在地址里，几百格就超过 Node 默认的 16 KB
  const server = createServer({ maxHeaderSize: 256 * 1024 }, (request, response) => void handle(request, response));
  // 定时器到点、测试里都从这里叫醒换日
  return Object.assign(server, { today: writer.today, filled: writer.filled, worlds });
}
export type Application = ReturnType<typeof createApplication>;
