import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { readAsset } from '../../src/assets.ts';
import type { CalendarConfig } from '../../src/core/calendar.ts';
import { defaultRoleLevels, type AccountRules } from '../../src/core/role-levels.ts';
import { SQLiteStore } from '../../src/data/sqlite-store.ts';
import type { MakeBase } from '../../src/data/store.ts';
import { sceneData } from '../../src/demo/store.ts';
import type { LogLine, Notice, State } from '../../src/plan/types.ts';
import { createClock } from '../../src/server/clock.ts';
import { createApplication, type AppOptions, type Application } from '../../src/server/http.ts';
import { errorTrace } from '../../src/server/ops/log.ts';
import { loadPlugin } from '../../src/server/providers.ts';
import { makeBase } from '../../src/server/start.ts';
import { startWith } from '../../src/server/world.ts';

export const calendar = JSON.parse(readAsset('calendar').toString('utf8')) as CalendarConfig;
/** 演示数据的今天，周四。 */
export const TODAY = '2027-03-04';
type Json = Record<string, any>;

export interface Setup {
  /** 起点：演示数据，或者空库。 */
  data?: 'demo' | 'empty';
  /** 演示数据的哪个场景。 */
  scene?: string;
  /** 起服务以前把库放好，如 1.x 的库；起点照正式的算法来。 */
  file?: (path: string) => Promise<void>;
  /** 写进起点以前再改几样，如配工号。 */
  prepare?: (state: State) => void;
  today?: string;
  /** 统一账号模式；没给就是选人模式。 */
  accounts?: Partial<AccountRules>;
  /** 换掉模拟插件的 notify：工厂函数的 JS 源码。 */
  notify?: string;
  /** 用发布包里的示例插件（网关在请求头里带工号），给的是它的 options。 */
  gateway?: { header: string; nameHeader?: string; loginUrl: string };
  options?: Partial<AppOptions>;
}
/** 谁在发请求：选人模式是人员编号；统一账号模式是工号，或 [工号, 姓名]。 */
export type As = string | [empNo: string, name: string];

/**
 * before 先做完再删：Windows 上库还开着删不掉。
 * 删不掉也不抛错：收尾按登记的先后跑，这里一抛，后面的（停子进程）就不跑了，整份测试不退出。
 */
export async function tempDir(t: TestContext, before?: () => Promise<unknown>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-server-'));
  t.after(async () => {
    await before?.();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
  });
  return dir;
}

/** 真的库文件、真的 HTTP。restart 是停掉再从库里重新读，和重启服务一样。 */
export async function startServer(t: TestContext, setup: Setup = {}) {
  const dir = await tempDir(t, () => stop());
  const path = join(dir, 'capboard.db');
  let day = setup.today ?? TODAY;
  await setup.file?.(path);
  const clock = { today: () => day, now: () => createClock(day).now() };
  const records: { event: string; details: Json }[] = [];
  const log = (event: string, details: Json) => { records.push({ event, details }); };
  const config = { calendar, roleLevels: defaultRoleLevels };
  const base: MakeBase = (old) => {
    if (setup.file || setup.data === 'empty' && !setup.prepare) return makeBase(config, clock)(old);
    const demo: { state: State; logs?: LogLine[]; notices?: Notice[] } = setup.data === 'empty'
      ? { state: (makeBase(config, clock)(old).base.payload as unknown as { state: State }).state }
      : structuredClone(sceneData(setup.scene ?? 's0'));
    setup.prepare?.(demo.state);
    return startWith(demo.state, clock.now(), '测试数据', demo);
  };

  let options: Partial<AppOptions> = setup.options ?? {};
  let sent: Json[] = [];
  if (setup.accounts || setup.notify) {
    await writeFile(join(dir, 'mock-account.cjs'), readAsset('mockPlugin'));
    let file = join(dir, 'mock-account.cjs');
    if (setup.notify) {
      file = join(dir, 'custom-notify.cjs');
      await writeFile(file, `module.exports = { ...require('./mock-account.cjs'), notify: ${setup.notify} };\n`);
    }
    if (setup.gateway) {
      file = join(dir, 'gateway-header.cjs');
      await writeFile(file, readAsset('gatewayPlugin'));
    }
    const plugin = loadPlugin({ file, options: setup.gateway }, log)!;
    sent = (plugin.notify as unknown as { sent?: Json[] }).sent ?? [];
    options = {
      ...options,
      plugin: plugin.info,
      notify: plugin.notify,
      ...setup.accounts ? { identity: plugin.identity, accounts: { admins: ['V900'], approveFromLevel: 3, ...setup.accounts } } : {}
    };
  }

  let store!: SQLiteStore, app: Application | undefined, origin = '';
  async function start(more: Partial<AppOptions> = {}) {
    options = { ...options, ...more };
    store = await SQLiteStore.open(path, clock, { base });
    app = createApplication({
      store, clock, calendar,
      instance: '正式',
      log,
      logError: (requestId, error) => log('error', { requestId, error: errorTrace(error) }),
      ...options
    });
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
    const address = app.address();
    assert.ok(address && typeof address === 'object');
    origin = `http://127.0.0.1:${address.port}`;
  }
  async function stop() {
    if (!app) return;
    const closed = once(app, 'close');
    app.close();
    app.closeAllConnections();
    await closed;
    app = undefined;
    store.close();
  }
  await start();

  const headers = (as?: As): Record<string, string> => {
    if (!as) return {};
    const [who, name] = typeof as === 'string' ? [as] : as;
    if (setup.gateway) return { [setup.gateway.header]: who };
    if (!setup.accounts) return { Cookie: `capboard_user_${new URL(origin).port}=${encodeURIComponent(who)}` };
    return { 'x-mock-emp-no': who, ...name ? { 'x-mock-name': encodeURIComponent(name) } : {} };
  };
  /** 调接口，返回状态码和 JSON。没有请求体就是 GET。 */
  async function call(path_: string, as?: As, body?: unknown, extra: RequestInit = {}) {
    const response = await fetch(`${origin}${path_.startsWith('/api/') ? path_ : `/api/v2${path_}`}`, {
      ...body === undefined ? {} : { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) },
      ...extra,
      headers: {
        ...body === undefined ? {} : { 'Content-Type': 'application/json' },
        ...headers(as),
        ...extra.headers as Record<string, string>
      },
    });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: (text.startsWith('{') ? JSON.parse(text) : text) as any };
  }
  return {
    dir, path, records, call, start, stop, headers,
    get store() { return store; },
    get app() { return app!; },
    get origin() { return origin; },
    sent,
    setDay(next: string) { day = next; },
    async restart(more?: Partial<AppOptions>) {
      await stop();
      await start(more);
    },
    /** 办一件事。不给版本就用当前的。 */
    async act(type: string, payload: Json, as?: As, baseVersion?: number, preview = false) {
      return call(`/act/${type}${preview ? '?preview=true' : ''}`, as, {
        baseVersion: baseVersion ?? await store.currentVersion(),
        payload
      });
    },
    /** 办成了的：不是 200 就报错并写明原因。 */
    async done(type: string, payload: Json, as?: As, baseVersion?: number) {
      const { status, body } = await call(`/act/${type}`, as, { baseVersion: baseVersion ?? await store.currentVersion(), payload });
      assert.equal(status, 200, `${type}：${JSON.stringify(body)}`);
      return body;
    },
    async state(as?: As): Promise<Json> { return (await call('/state', as)).body; },
    async waitFor(check: () => boolean) {
      const signal = AbortSignal.timeout(2000);
      while (!check()) await delay(10, undefined, { signal });
    },
  };
}
export type TestServer = Awaited<ReturnType<typeof startServer>>;
