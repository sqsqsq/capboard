import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { readAsset } from '../src/assets.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { dailyTasks } from '../src/server/daily-tasks.ts';
import { createApplication } from '../src/server/http.ts';
import { claimInstance, verify } from '../src/server/ops/commands.ts';
import { createLogger, errorTrace } from '../src/server/ops/log.ts';
import { readConfig } from '../src/server/config.ts';
import { accountRules, createNotifier, loadPlugin } from '../src/server/providers.ts';
import { createViewReader } from '../src/server/views.ts';
import { VERSION } from '../src/version.ts';
import { accepted, config, d1Entries } from './support/d1.ts';
import { startAccounts } from './support/accounts.ts';

async function tempDirectory(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-plugin-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function pluginConfig(dir: string, plugin: { file: string; options?: unknown }, instance = '正式', admins?: string[]) {
  const file = join(dir, 'capboard.config.json');
  await writeFile(file, JSON.stringify({ instance, server: { port: 0 }, plugin, admins,
    identity: { provider: '旧配置' }, store: { provider: '旧配置' }, notify: { provider: '旧配置' } }));
  return file;
}

async function startPlugin(t: TestContext, file: string, date = '2027-03-04') {
  const settings = readConfig(file, file);
  const clock = createClock(date);
  const store = await SQLiteStore.open(':memory:', clock);
  const entries = await d1Entries();
  entries.find(({ target }) => target.id === '姓名:版本经理甲')!.payload.empNo = [null, 'V001'];
  await store.appendEntries(entries, {
    at: entries[0].at, client: 'web', by: entries[0].by, byName: entries[0].byName, reason: '导入演示数据 D1',
    fileName: 'd1.xlsx', fileSize: 0, fileSha256: 'test', baseVersion: 0, issues: [], summary: {},
  });
  const records: Array<{ event: string; details: Record<string, unknown> }> = [];
  const log = (event: string, details: Record<string, unknown>) => records.push({ event, details });
  const plugin = loadPlugin(settings.plugin, log)!;
  const notifier = createNotifier(store, clock, plugin.notify, log);
  const reader = createViewReader(store, settings.calendar, clock);
  const server = createApplication({ store, clock, calendar: settings.calendar, instance: settings.instance,
    identity: plugin.identity, plugin: plugin.info, accounts: accountRules(settings, plugin), notifier, reader, log,
    logError: (requestId, error) => log('error', { requestId, error: errorTrace(error) }),
  });
  server.listen(settings.port, settings.host);
  await once(server, 'listening');
  t.after(async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
    store.close();
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  async function waitForLog(event: string, match: (details: Record<string, unknown>) => boolean = () => true) {
    const signal = AbortSignal.timeout(1000);
    while (!records.some((record) => record.event === event && match(record.details))) {
      await delay(10, undefined, { signal });
    }
  }
  return { api: `http://127.0.0.1:${address.port}/api/v1`, store, clock, notifier, reader, log, records, waitForLog };
}

function submitItem(api: string, baseVersion: number, headers: Record<string, string> = {}, signal?: AbortSignal) {
  return fetch(`${api}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ baseVersion, name: `插件验收事务 ${baseVersion}`, type: '需求', urgency: '普通', cloud: '否' }),
    signal,
  });
}

test('O-09 示例服务端插件按网关工号认人，查询和写权限按契约处理', async (t) => {
  // 2026-12-14（D-166）：配 admins，用完整的第二版 D1，开发经理乙的工号 V001 在启动以前写进库
  const { api, store } = await startAccounts(t, { admins: ['V001'], empNos: { 开发经理乙: 'V001' },
    plugin: { gateway: { header: 'X-Emp-No', loginUrl: 'https://login.example/' } } });
  const session = await fetch(`${api}/session`, { headers: { 'x-emp-no': 'V001' } });
  assert.equal(session.status, 200);
  const { account, person, level, admin, loginMode } = await session.json();
  assert.deepEqual(account, { empNo: 'V001' });
  assert.equal(person.name, '开发经理乙');
  assert.equal(level, 5);
  assert.equal(admin, true);
  assert.deepEqual(loginMode, { kind: 'redirect', url: 'https://login.example/' });
  assert.equal((await submitItem(api, 73)).status, 401);
  assert.equal((await submitItem(api, 73, { 'X-Capboard-User': encodeURIComponent('开发经理乙') })).status, 401);
  assert.equal((await fetch(`${api}/auth/callback`)).status, 404);
  assert.equal((await fetch(`${api}/session`, { method: 'POST' })).status, 403);
  assert.equal(await store.currentVersion(), 73);
  const health = await (await fetch(`${api}/health`)).json();
  assert.match(health.plugin.file, /gateway-header\.cjs$/);
  assert.deepEqual({ ...health.plugin, file: 'gateway-header.cjs' }, { file: 'gateway-header.cjs', apiVersion: 2, identity: true, notify: true });
  assert.equal(health.admins, 1);
  assert.doesNotMatch(JSON.stringify(health), /V001/);
});

test('O-10 插件不能用时 serve 和 selfcheck 都拒绝', { timeout: 45_000 }, async (t) => {
  const dir = await tempDirectory(t);
  await writeFile(join(dir, 'wrong-version.cjs'), 'module.exports = { apiVersion: 1 };');
  await writeFile(join(dir, 'gateway-header.cjs'), readAsset('gatewayPlugin'));
  const example = { file: 'gateway-header.cjs', options: { loginUrl: 'https://login.example/' } };
  const entry = process.argv[2] === 'test'
    ? [process.argv[1]] : ['--experimental-strip-types', resolve('src/server/index.ts')];
  const run = promisify(execFile);
  const scenarios = [
    { plugin: { file: 'missing.cjs' }, instance: '正式', message: /服务端插件 .*missing\.cjs 不能用：找不到文件/ },
    { plugin: { file: 'wrong-version.cjs' }, instance: '正式', message: /服务端插件 .*wrong-version\.cjs 不能用：apiVersion 是 1，这一版要求 2/ },
    { plugin: example, instance: '正式', message: /服务端插件 .*gateway-header\.cjs 不能用：options\.header 没填/ },
    { plugin: example, instance: '体验', message: /体验实例不能配置 plugin/ },
  ];
  for (const { plugin, instance, message } of scenarios) {
    const file = await pluginConfig(dir, plugin, instance, ['V900']);
    await Promise.all(['serve', 'selfcheck'].map(async (command) => {
      await assert.rejects(run(process.execPath, [...entry, command, '--config', file], { timeout: 10_000 }),
        (error: { code: number; stdout: string; stderr: string }) => {
          assert.equal(error.code, 2);
          // 自检第一行是程序版本（O-06 ②）；源码跑没有构建时间
          if (command === 'selfcheck' && instance === '正式') {
            assert.match(error.stdout.split('\n')[0], new RegExp(`^capboard ${VERSION.replaceAll('.', '\\.')}(，构建于 \\S+)?$`));
          }
          assert.doesNotMatch(error.stdout, /已启动|自检通过/);
          assert.match(error.stderr, message);
          return true;
        });
    }));
  }
  const invalidExports = [
    ['throw new Error("装载异常")', /加载报错：装载异常/],
    ['module.exports = { apiVersion: 2, identity: false }', /identity 不是函数/],
    ['module.exports = { apiVersion: 2, notify: null }', /notify 不是函数/],
    ['module.exports = { apiVersion: 2, identity: () => ({ loginMode() {} }) }', /身份缺 resolve/],
    ['module.exports = { apiVersion: 2, identity: () => ({ resolve() {} }) }', /身份缺 loginMode/],
    ['module.exports = { apiVersion: 2, notify: () => ({}) }', /通知缺 send/],
    ['module.exports = { apiVersion: 2, notify() { throw new Error("通知配置不完整"); } }', /通知配置不完整/],
  ] as const;
  for (const [index, [source, message]] of invalidExports.entries()) {
    const file = join(dir, `invalid-${index}.cjs`);
    await writeFile(file, source);
    assert.throws(() => loadPlugin({ file }, () => {}), message);
  }
});

test('O-11 外部通知和站内通知一起发，外部失败后写入照常', async (t) => {
  const dir = await tempDirectory(t);
  await writeFile(join(dir, 'notify.cjs'), `module.exports = {
    apiVersion: 2,
    notify(options, ctx) {
      if (!Array.isArray(options)) throw new Error('应收到原样的 JSON 数组');
      return { send(notice) {
        if (notice.title.includes(options[0])) return Promise.reject(new Error('模拟异步发送失败'));
        if (notice.title.includes(options[1])) throw new Error('模拟同步发送失败');
        ctx.log('test-send', notice);
        return Promise.resolve();
      } };
    },
  };`);
  const file = await pluginConfig(dir, { file: 'notify.cjs', options: ['事务 35', '事务 36'] });
  const { api, store, records, clock, reader, notifier, log, waitForLog } = await startPlugin(t, file, '2027-03-11');
  assert.deepEqual((await (await fetch(`${api}/session`)).json()).loginMode, { kind: 'pick-person' });
  const headers = { 'X-Capboard-User': encodeURIComponent('产品甲') };
  const first = await submitItem(api, 34, headers);
  assert.equal(first.status, 200);
  const id = '姓名:版本经理甲';
  const inbox = () => store.listNotifications(id);
  assert.equal((await inbox()).filter((note) => note.kind === 'item-new').length, 1);
  await waitForLog('test-send');
  const sent = records.filter(({ event }) => event === 'test-send');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].details.kind, 'item-new');
  const { person: user } = await (await fetch(`${api}/session`, { headers: { 'X-Capboard-User': 'V001' } })).json();
  assert.deepEqual((sent[0].details.to as Array<{ id: string }>).map(({ id }) => id), [user.id]);
  assert.equal((sent[0].details.to as Array<{ empNo: string }>)[0].empNo, 'V001');
  assert.match(String(sent[0].details.link), /^\/#items\/SW-0007$/);
  const second = await submitItem(api, 35, headers);
  assert.equal(second.status, 200);
  assert.ok((await second.json()).impact);
  assert.equal(await store.currentVersion(), 36);
  assert.equal((await inbox()).filter((note) => note.kind === 'item-new').length, 2);
  await waitForLog('notification-error', ({ message, stack }) => message === '模拟异步发送失败' && /notify\.cjs:\d+/.test(String(stack)));
  assert.equal((await submitItem(api, 36, headers)).status, 200);
  assert.equal((await inbox()).filter((note) => note.kind === 'item-new').length, 3);
  await waitForLog('notification-error', ({ message, stack }) => message === '模拟同步发送失败' && /notify\.cjs:\d+/.test(String(stack)));
  await store.appendEntries([accepted]);
  await dailyTasks(clock, reader, notifier, log, () => '', () => {})(true);
  assert.ok((await inbox()).some((note) => note.kind === 'overdue'));
  await waitForLog('test-send', ({ kind, to }) => kind === 'overdue'
    && (to as Array<{ empNo?: string }>).some(({ empNo }) => empNo === 'V001'));
});

test('O-11 外部发送一直未完成，连续两次写入仍在一秒内返回并保存站内通知', async (t) => {
  const dir = await tempDirectory(t);
  await writeFile(join(dir, 'pending.cjs'), `module.exports = {
    apiVersion: 2,
    notify(_options, ctx) {
      return { send(notice) {
        ctx.log('test-pending', { title: notice.title });
        return new Promise(() => {});
      } };
    },
  };`);
  const file = await pluginConfig(dir, { file: 'pending.cjs' });
  const { api, store, waitForLog } = await startPlugin(t, file);
  const headers = { 'X-Capboard-User': encodeURIComponent('产品甲') };
  for (const version of [34, 35]) {
    const started = performance.now();
    const response = await submitItem(api, version, headers, AbortSignal.timeout(1000));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).dataVersion, version + 1);
    assert.ok(performance.now() - started < 1000);
    const inbox = await store.listNotifications('姓名:版本经理甲');
    assert.ok(inbox.some(({ kind, title }) => kind === 'item-new' && title.includes(`事务 ${version}`)));
    await waitForLog('test-pending', ({ title }) => String(title).includes(`事务 ${version}`));
  }
});

test('O-05 自动化测试失败后，发布验证停在第一步', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-stop-on-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = join(dir, 'failing-test.cjs');
  await writeFile(child, 'if (process.argv[2] === "test") process.exit(1);');
  await assert.rejects(verify(child, join(dir, 'missing-config.json')), /自动化测试未通过/);
});

test('O-05 自动化测试超过上限没结束，发布验证报错停止（2026-12-18 查 verify 偶发卡住）', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-stop-on-hang-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = join(dir, 'hanging-test.cjs');
  await writeFile(child, 'if (process.argv[2] === "test") setInterval(() => {}, 1000);');
  const started = Date.now();
  await assert.rejects(verify(child, join(dir, 'missing-config.json'), undefined, undefined, 1500),
    /^Error: 自动化测试超过 [\d.]+ 分钟没结束，发布验证停止$/);
  assert.ok(Date.now() - started < 15_000);
});

// 源码里才有 commands.ts；发布包里跑的就是被测的这一套，跳过
const source = { skip: !existsSync(resolve('src/server/ops/commands.ts')) && '没有源码' };

test('O-05 test 子命令跑完测试后主动退出：有测试漏关句柄也不会让 verify 一直等，退出码照结果', { ...source, timeout: 60_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-test-exit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const commands = pathToFileURL(resolve('src/server/ops/commands.ts')).href;
  const driver = join(dir, 'driver.mjs');
  // 一条测试漏一个定时器；FAIL 时另一条失败
  const script = `const { test } = require('node:test');
test('漏一个定时器', () => { setInterval(() => {}, 1000); });
test('第二条', () => { if (process.env.FAIL) throw new Error('故意失败'); });`;
  await writeFile(driver, `import { runEmbeddedTests } from ${JSON.stringify(commands)};\nrunEmbeddedTests(${JSON.stringify(script)}, 300);\n`);
  for (const [fail, code, result] of [['', 0, '全部通过'], ['1', 1, '1 条没通过']] as const) {
    const started = Date.now();
    const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', driver],
      { cwd: process.cwd(), env: { ...process.env, FAIL: fail }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const kill = setTimeout(() => child.kill(), 30_000);
    const [exit] = await once(child, 'exit');
    clearTimeout(kill);
    assert.equal(exit, code, stderr);
    assert.match(stderr, new RegExp(`自动化测试跑完了，${result}；进程里还有没关的句柄（.*Timeout.*），主动退出`));
    assert.ok(Date.now() - started < 25_000);
  }
});

test('16.17 插件身份错误的日志保留原文和调用栈', async (t) => {
  const dir = await tempDirectory(t);
  await writeFile(join(dir, 'identity.cjs'), `module.exports = {
    apiVersion: 2,
    identity: () => ({
      loginMode: () => ({ kind: 'pick-person' }),
      resolve() { throw new Error('身份解析失败'); },
      callback() { throw new Error('回调没有带 ticket'); },
    }),
  };`);
  const { api, records } = await startPlugin(t, await pluginConfig(dir, { file: 'identity.cjs' }, '正式', ['V900']));
  const response = await fetch(`${api}/auth/callback`);
  assert.equal(response.status, 500);
  const requestId = response.headers.get('x-request-id');
  assert.ok(requestId);
  assert.equal((await response.json()).error.details.requestId, requestId);
  const callback = records.find(({ event, details }) => event === 'error' && details.requestId === requestId)?.details;
  assert.match(String(callback?.error), /服务端插件身份回调失败[\s\S]*回调没有带 ticket[\s\S]*identity\.cjs:\d+/);
  const session = await fetch(`${api}/session`);
  assert.equal(session.status, 200);
  const resolveError = records.find(({ event }) => event === 'identity-error')?.details;
  assert.equal(resolveError?.message, '身份解析失败');
  assert.match(String(resolveError?.stack), /identity\.cjs:\d+/);
});

test('16.18 残留的已退出进程和当前进程锁都可重新取得', async (t) => {
  const dir = await tempDirectory(t);
  const file = await pluginConfig(dir, { file: 'unused.cjs' });
  const settings = readConfig(file, file);
  const child = execFile(process.execPath, ['-e', '']);
  await once(child, 'exit');
  const initial = claimInstance(settings);
  initial();
  const lock = join(settings.dataDir, 'capboard.pid');
  for (const pid of [child.pid, process.pid]) {
    assert.ok(pid);
    await writeFile(lock, String(pid));
    const release = claimInstance(settings);
    assert.equal(await readFile(lock, 'utf8'), String(process.pid));
    release();
    await assert.rejects(readFile(lock), { code: 'ENOENT' });
  }
});

test('16.5 服务端错误可用请求编号在当天的 JSON Lines 日志中查到', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-logs-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const clock = createClock('2027-03-04', () => new Date('2026-12-03T10:00:00Z'));
  const store = await SQLiteStore.open(':memory:', clock);
  store.health = async () => { throw new Error('模拟数据库例外'); };
  const log = createLogger(dir, clock, 90);
  const server = createApplication({
    store, clock, instance: '体验', calendar: config, log,
    logError: (requestId, error) => log('error', { requestId, error: (error as Error).stack }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/health`);
    const requestId = response.headers.get('x-request-id');
    assert.ok(requestId);
    assert.equal(response.status, 500);
    assert.equal((await response.json()).error.details.requestId, requestId);
    const records = (await readFile(join(dir, 'logs/capboard-20270304.log'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.ok(records.some((record) => record.event === 'error' && record.requestId === requestId && /模拟数据库例外/.test(record.error)));
    assert.ok(records.some((record) => record.event === 'request' && record.requestId === requestId && record.status === 500));
  } finally {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
    store.close();
  }
});
