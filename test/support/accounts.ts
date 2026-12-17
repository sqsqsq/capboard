import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import ExcelJS from 'exceljs';
import { readAsset } from '../../src/assets.ts';
import { headers as sheetHeaders, readWorkbook } from '../../src/io/read-xlsx.ts';
import { SQLiteStore } from '../../src/data/sqlite-store.ts';
import { createClock } from '../../src/server/clock.ts';
import { readConfig } from '../../src/server/config.ts';
import { createApplication } from '../../src/server/http.ts';
import { demoData } from '../../src/server/ops/demo.ts';
import { errorTrace } from '../../src/server/ops/log.ts';
import { accountRules, createNotifier, loadPlugin } from '../../src/server/providers.ts';
import { createViewReader } from '../../src/server/views.ts';
import { config as calendar } from './d1.ts';

/** 只填了人员表的文件：每行按 姓名、工号、所在池、所在组、入池日期、离池日期、工具角色。 */
export async function peopleWorkbook(rows: (string | undefined)[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('人员');
  sheet.addRow([...sheetHeaders.人员]);
  for (const row of rows) sheet.addRow(row.map((value) => value ?? null));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** 13.2 节的 d1.xlsx，只把“版本经理甲”改名“开发经理乙”（H-18）。 */
export async function renamedD1(): Promise<Buffer> {
  const workbook = await readWorkbook(readAsset('demo'));
  workbook.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => {
    if (typeof cell.value === 'string' && cell.value.includes('版本经理甲')) cell.value = cell.value.replaceAll('版本经理甲', '开发经理乙');
  })));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** 统一账号模式的临时实例（13.9 节 H-18～H-28 的设定）：正式配置、`:memory:` 库，插件写到临时目录再加载。 */
export interface AccountSetup {
  /** 空库，或第二版完整 D1（seq 1～73，人员都没有工号）。 */
  data?: 'empty' | 'd1';
  admins?: string[];
  approveFromLevel?: number;
  /** 测试准备直接写进库的工号，如 `{ 开发经理乙: 'V001' }`（O-09、H-28）。 */
  empNos?: Record<string, string>;
  /** 默认模拟公司账号的插件；`gateway` 用示例服务端插件。 */
  plugin?: 'mock' | { gateway: Record<string, unknown> };
  /** 今天（默认 D1 的 2027-03-04）和钟的时刻（ISO，定住时分，回执和 422 写的“{时:分}”用）。 */
  today?: string;
  now?: string;
  /** 换掉模拟插件的 notify（H-48）：工厂函数的 JS 源码，`(options, ctx) => ({ send(notice) { … } })`。 */
  notify?: string;
}

/** D1 里管理员以外 3 级以上的人的工号。统一账号模式下没工号的登不上，不算办理人（检视 R-13，7.21 节），
 *  测办理人怎么找的用例给他们配上；开发组长甲、开发经理乙由各用例自己给。 */
export const leaderEmpNos: Record<string, string> = { 测试经理甲: 'V701', 'SE 组长甲': 'V702', 开发经理甲: 'V703', 组长乙: 'V704', 接入组长甲: 'V705', 测试组长甲: 'V706' };

/** 账号：工号，或 [工号, 姓名]。 */
export type As = string | [string, string];

export interface Notice { to: { id: string; empNo?: string }[]; kind: string; title: string; body: string; link: string }

export async function startAccounts(t: TestContext, setup: AccountSetup = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-accounts-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const gateway = typeof setup.plugin === 'object' ? setup.plugin.gateway : undefined;
  let pluginFile = join(dir, gateway ? 'gateway-header.cjs' : 'mock-account.cjs');
  await writeFile(pluginFile, readAsset(gateway ? 'gatewayPlugin' : 'mockPlugin'));
  if (setup.notify) {
    pluginFile = join(dir, 'custom-notify.cjs');
    await writeFile(pluginFile, `const base = require('./mock-account.cjs');\nmodule.exports = { ...base, notify: ${setup.notify} };\n`);
  }
  const clock = createClock(setup.today ?? '2027-03-04', setup.now ? () => new Date(setup.now!) : undefined);
  const store = await SQLiteStore.open(':memory:', clock);
  if (setup.data !== 'empty') {
    const { entries, batch, supplement } = await demoData(calendar);
    for (const [name, empNo] of Object.entries(setup.empNos ?? {})) {
      // 测试组长甲、SE 组长甲、组长乙、接入组长甲这些人是补充数据里加的
      const entry = [...entries, ...supplement].find(({ kind, payload }) => kind === 'person.upsert' && Array.isArray(payload.name) && payload.name[1] === name);
      assert.ok(entry, `D1 里没有 ${name}`);
      entry.payload.empNo = [null, empNo];
    }
    await store.resetDemo(entries, batch, supplement);
  }
  const records: Array<{ event: string; details: Record<string, unknown> }> = [];
  const log = (event: string, details: Record<string, unknown>) => records.push({ event, details });
  let current: { server: ReturnType<typeof createApplication>; api: string; sent: Notice[]; notifier: ReturnType<typeof createNotifier> } | undefined;

  /** 按配置起服务；H-26 改 `admins` 以后在同一个库上重建。 */
  async function start(admins = setup.admins ?? ['V900']) {
    if (current) await stop();
    const file = join(dir, 'capboard.config.json');
    await writeFile(file, JSON.stringify({ instance: '正式', server: { port: 0 }, admins,
      ...(setup.approveFromLevel === undefined ? {} : { join: { approveFromLevel: setup.approveFromLevel } }),
      plugin: { file: pluginFile, options: gateway } }));
    const settings = readConfig(file, file);
    const plugin = loadPlugin(settings.plugin, log)!;
    const rules = accountRules(settings, plugin);
    const notifier = createNotifier(store, clock, plugin.notify, log);
    const reader = createViewReader(store, settings.calendar, clock);
    const server = createApplication({ store, clock, calendar: settings.calendar, instance: '正式',
      identity: plugin.identity, plugin: plugin.info, accounts: rules, notifier, reader, log,
      logError: (requestId, error) => log('error', { requestId, error: errorTrace(error) }),
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    current = { server, api: `http://127.0.0.1:${address.port}/api/v1`, sent: (plugin.notify as unknown as { sent?: Notice[] })?.sent ?? [], notifier };
  }
  async function stop() {
    if (!current) return;
    const closed = once(current.server, 'close');
    current.server.close();
    current.server.closeAllConnections();
    await closed;
    current = undefined;
  }
  t.after(async () => { await stop(); store.close(); });
  await start();

  function headers(as?: As, extra: Record<string, string> = {}): Record<string, string> {
    if (!as) return extra;
    const [empNo, name] = typeof as === 'string' ? [as] : as;
    const header = gateway ? { [String(gateway.header).toLowerCase()]: empNo, ...(name && gateway.nameHeader ? { [String(gateway.nameHeader).toLowerCase()]: encodeURIComponent(name) } : {}) }
      : { 'x-mock-emp-no': empNo, ...(name ? { 'x-mock-name': encodeURIComponent(name) } : {}) };
    return { ...header, ...extra };
  }
  /** 调接口，返回状态码和 JSON。 */
  async function call(path: string, as?: As, method = 'GET', body?: unknown) {
    const response = await fetch(`${current!.api}${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: headers(as, body === undefined ? {} : { 'Content-Type': 'application/json' }),
    });
    return { status: response.status, body: await response.json() as any };
  }
  /** 上传 Excel：只校验，或带原因正式导入。 */
  async function upload(bytes: Buffer, as?: As, reason?: string) {
    const form = new FormData();
    form.set('file', new File([new Uint8Array(bytes)], 'people.xlsx'));
    if (reason) {
      form.set('baseVersion', String(await store.currentVersion()));
      form.set('reason', reason);
    }
    const response = await fetch(`${current!.api}/imports${reason ? '' : '?dryRun=true'}`, { method: 'POST', body: form, headers: headers(as) });
    return { status: response.status, body: await response.json() as any };
  }
  async function waitFor(check: () => boolean) {
    const signal = AbortSignal.timeout(1000);
    while (!check()) await delay(10, undefined, { signal });
  }
  return {
    store, records, call, upload, start, waitFor, headers,
    get api() { return current!.api; },
    get sent() { return current!.sent; },
    /** 服务用的那个 notifier（站内通知加插件），定时任务的测试用（H-48）。 */
    get notifier() { return current!.notifier; },
    version: () => store.currentVersion(),
  };
}
