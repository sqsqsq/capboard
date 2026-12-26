import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { readAsset } from '../src/assets.ts';
import { createClock } from '../src/server/clock.ts';
import { readConfig } from '../src/server/config.ts';
import { claimInstance, verify } from '../src/server/ops/commands.ts';
import { createLogger, errorTrace } from '../src/server/ops/log.ts';
import { loadPlugin } from '../src/server/providers.ts';
import { VERSION } from '../src/version.ts';
import { startServer, tempDir } from './support/server.ts';

async function pluginConfig(dir: string, plugin: { file: string; options?: unknown }, instance = '正式', admins?: string[]) {
  const file = join(dir, 'capboard.config.json');
  await writeFile(
    file,
    JSON.stringify({
      instance,
      server: { port: 0 },
      plugin, admins,
      identity: { provider: '旧配置' },
      store: { provider: '旧配置' },
      notify: { provider: '旧配置' }
    })
  );
  return file;
}

test('O-09 示例服务端插件按网关工号认人，查询和写权限按契约处理', async (t) => {
  const s = await startServer(t, {
    accounts: { admins: ['V001'] },
    prepare: (state) => { state.people.dmb.empNo = 'V001'; },
    gateway: { header: 'x-emp-no', loginUrl: 'https://login.example/' }
  });
  const { status, body } = await s.call('/session', 'V001');
  assert.deepEqual([status, body.account, body.me, body.level, body.admin, body.loginMode], [
    200,
    { empNo: 'V001' },
    'dmb', 5, true,
    { kind: 'redirect', url: 'https://login.example/' }
  ]);
  const version = await s.store.currentVersion();
  const edit = (headers: Record<string, string>) => s.call(
    '/act/demand.edit', undefined,
    { baseVersion: version, payload: { demandId: 'D11', name: '改名' } },
    { headers }
  );
  assert.equal((await edit({})).status, 401);
  assert.equal((await edit({ 'X-Capboard-User': 'V001' })).status, 401, '公司账号模式不认选人的请求头');
  assert.equal((await s.call('/api/v1/auth/callback')).status, 404, '示例插件没写回跳');
  assert.equal((await s.call('/login', undefined, { id: 'dmb' })).status, 403);
  assert.equal(await s.store.currentVersion(), version);
  const { body: health } = await s.call('/health');
  assert.deepEqual(health.plugin, { file: 'gateway-header.cjs', apiVersion: 2, identity: true, notify: true }, '不登录也能看，不写放在哪个目录');
  assert.equal(health.admins, 1);
  assert.doesNotMatch(JSON.stringify(health), /V001/);
});

test('F-17 H-28 网关示例带姓名请求头：解得开的给姓名，解不开的不给；日志只写是哪个请求头', async (t) => {
  const s = await startServer(t, {
    accounts: { admins: ['V001'] },
    gateway: { header: 'x-emp-no', nameHeader: 'x-emp-name', loginUrl: 'https://login.example/' }
  });
  const account = async (empNo: string, name?: string) =>
    (await s.call('/session', empNo, undefined, { headers: name ? { 'x-emp-name': name } : {} })).body.account;
  assert.deepEqual(await account('V500', '%E5%BC%80%E5%8F%91%E4%B8%81'), { empNo: 'V500', name: '开发丁' });
  assert.deepEqual(await account('V501'), { empNo: 'V501' });
  assert.deepEqual(await account('V502', '%E5%BC'), { empNo: 'V502' });
  assert.deepEqual(s.records.filter(({ event }) => event === 'gateway-name-error').map(({ details }) => details), [{ header: 'x-emp-name' }]);
});

test('O-10 只读来源加载不了：不登录的只看到“加载失败”，原因不给', async (t) => {
  const error = 'connect https://user:pass@source.example/ failed';
  const plugin = { file: join(await tempDir(t), 'plugin.cjs'), apiVersion: 2 as const, identity: false, notify: false, source: { name: '来源', able: [], error } };
  const s = await startServer(t, { options: { plugin } });
  const { body } = await s.call('/health');
  assert.deepEqual(body.plugin.source, { name: '来源', able: [], error: '加载失败，原因见服务端日志' });
  assert.doesNotMatch(JSON.stringify([body, await s.state('adm')]), /source\.example/);
});

test('O-10 插件不能用时 serve 和 selfcheck 都拒绝', { timeout: 45_000 }, async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, 'wrong-version.cjs'), 'module.exports = { apiVersion: 1 };');
  await writeFile(join(dir, 'gateway-header.cjs'), readAsset('gatewayPlugin'));
  const example = { file: 'gateway-header.cjs', options: { loginUrl: 'https://login.example/' } };
  const entry = process.argv[2] === 'test' ? [process.argv[1]] : ['--experimental-strip-types', resolve('src/server/index.ts')];
  const run = promisify(execFile);
  const scenarios = [
    { plugin: { file: 'missing.cjs' }, instance: '正式', message: /服务端插件 .*missing\.cjs 不能用：找不到文件/ },
    { plugin: { file: 'wrong-version.cjs' }, instance: '正式', message: /服务端插件 .*wrong-version\.cjs 不能用：apiVersion 是 1，这一版要求 2/ },
    { plugin: example, instance: '正式', message: /服务端插件 .*gateway-header\.cjs 不能用：options\.header 没填/ },
    { plugin: example, instance: '体验', message: /体验实例不能配置 plugin/ },
  ];
  for (const { plugin, instance, message } of scenarios) {
    const file = await pluginConfig(dir, plugin, instance, ['V900']);
    await Promise.all(
      ['serve', 'selfcheck'].map(async (command) => {
        await assert.rejects(
          run(process.execPath, [...entry, command, '--config', file], { timeout: 10_000 }),
          (error: { code: number; stdout: string; stderr: string }) => {
            assert.equal(error.code, 2);
            // 自检第一行是程序版本（O-06 ②）；源码跑没有构建时间
            if (command === 'selfcheck' && instance === '正式') {
              assert.match(error.stdout.split('\n')[0], new RegExp(`^capboard ${VERSION.replaceAll('.', '\\.')}(，构建于 \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2})?$`));
            }
            assert.doesNotMatch(error.stdout, /已启动|自检通过/);
            assert.match(error.stderr, message);
            return true;
          }
        );
      })
    );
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

test('O-11 外部通知和站内通知一起发：插件当场抛错、发送失败，保存照常，日志里有原因和出处', async (t) => {
  const names = ['第一次', '第二次', '第三次'];
  let ids: string[] = [];
  const s = await startServer(t, {
    prepare: (state) => {
      ids = Object.keys(state.demands).filter((id) => state.demands[id].by !== 'pm2').slice(0, 3);
      ids.forEach((id, index) => { state.demands[id].name = names[index]; });
    },
    notify: `(options, ctx) => ({ send(notice) {
    if (notice.title.includes('第一次')) return Promise.reject(new Error('模拟异步发送失败'));
    if (notice.title.includes('第二次')) throw new Error('模拟同步发送失败');
    ctx.log('test-send', notice);
    return Promise.resolve();
  } })`
  });
  for (const [index, demandId] of ids.entries()) {
    await s.done('demand.owner', { items: [{ demandId, byId: 'pm2' }] }, 'dma');
    const inbox = (await s.store.listNotifications('pm2')).filter(({ kind }) => kind === 'card-changed');
    assert.equal(inbox.length, index + 1, '站内的照样有');
  }
  const failed = (message: string) => s.records.some(
    ({ event, details }) => event === 'notification-error' && details.message === message && /custom-notify\.cjs:\d+/.test(details.stack)
  );
  // 原来的负责人也收到一条，这里只看新的
  const sent = () => s.records.find(({ event, details }) => event === 'test-send' && details.to[0].id === 'pm2');
  await s.waitFor(() => failed('模拟异步发送失败') && failed('模拟同步发送失败') && !!sent());
  assert.equal(sent()!.details.kind, 'card-changed');
});

test('O-05 自动化测试失败后，发布验证停在第一步', async (t) => {
  const dir = await tempDir(t);
  const child = join(dir, 'failing-test.cjs');
  await writeFile(child, 'if (process.argv[2] === "test") process.exit(1);');
  await assert.rejects(verify(child, join(dir, 'missing-config.json')), /自动化测试未通过/);
});

test('O-05 自动化测试超过上限没结束，发布验证报错停止（2026-12-18 查 verify 偶发卡住）', async (t) => {
  const dir = await tempDir(t);
  const child = join(dir, 'hanging-test.cjs');
  await writeFile(child, 'if (process.argv[2] === "test") setInterval(() => {}, 1000);');
  const started = Date.now();
  await assert.rejects(verify(child, join(dir, 'missing-config.json'), undefined, undefined, 1500), /^Error: 自动化测试超过 [\d.]+ 分钟没结束，发布验证停止$/);
  assert.ok(Date.now() - started < 15_000);
});

// 源码里才有 commands.ts；发布包里跑的就是被测的这一套，跳过
const source = { skip: !existsSync(resolve('src/server/ops/commands.ts')) && '没有源码' };

test('O-05 test 子命令跑完测试后主动退出：有测试漏关句柄也不会让 verify 一直等，退出码照结果', { ...source, timeout: 60_000 }, async (t) => {
  const dir = await tempDir(t);
  const commands = pathToFileURL(resolve('src/server/ops/commands.ts')).href;
  const driver = join(dir, 'driver.mjs');
  // 一条测试漏一个定时器；FAIL 时另一条失败
  const script = `const { test } = require('node:test');
test('漏一个定时器', () => { setInterval(() => {}, 1000); });
test('第二条', () => { if (process.env.FAIL) throw new Error('故意失败'); });`;
  await writeFile(
    driver,
    `import { runEmbeddedTests } from ${JSON.stringify(commands)};\nrunEmbeddedTests(${JSON.stringify(script)}, 300);\n`
  );
  for (const [fail, code, result] of [['', 0, '全部通过'], ['1', 1, '1 条没通过']] as const) {
    const started = Date.now();
    const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', driver], {
      cwd: process.cwd(),
      env: { ...process.env, FAIL: fail },
      stdio: ['ignore', 'pipe', 'pipe']
    });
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

test('16.18 残留的已退出进程和当前进程锁都可重新取得', async (t) => {
  const dir = await tempDir(t);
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
  const s = await startServer(t);
  const dir = await tempDir(t);
  const write = createLogger(dir, createClock('2027-03-04'), 90);
  await s.restart({ log: write, logError: (requestId, error) => write('error', { requestId, error: errorTrace(error) }) });
  t.mock.method(s.store, 'health', async () => { throw new Error('模拟数据库例外'); });
  const { status, body, headers } = await s.call('/health');
  assert.deepEqual([status, body.error.details.requestId], [500, headers.get('x-request-id')]);
  const lines = (await readFile(join(dir, 'logs/capboard-20270304.log'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  const mine = lines.filter(({ requestId }) => requestId === body.error.details.requestId);
  assert.match(mine.find(({ event }) => event === 'error').error, /模拟数据库例外/);
  assert.equal(mine.find(({ event }) => event === 'request').status, 500);
});
