import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const node = process.execPath;
const run = promisify(execFile);
const build = fileURLToPath(new URL('./build.mjs', import.meta.url));
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const major = Number(version.split('.')[0]);

test('F-16 / O-01 ①② CLI 和服务端版本号第一段不同退出 3，第一段相同兼容', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-version-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await run(node, [build, dir]);
  let served = '';
  const endpoint = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ version: served, instance: '正式' }));
  });
  endpoint.listen(0, '127.0.0.1');
  await once(endpoint, 'listening');
  try {
    const address = `http://127.0.0.1:${endpoint.address().port}`;
    served = `${major + 1}.0.0`;
    await assert.rejects(run(node, [join(dir, 'capboard.cjs'), 'version', '--server', address]), (error) =>
      error.code === 3 && /第一段不同，不兼容。请从 .*\/api\/v1\/downloads\/cli 更新/.test(error.stderr));
    served = `${major}.99.0`;
    const same = await run(node, [join(dir, 'capboard.cjs'), 'version', '--server', address]);
    assert.equal(same.stdout.trim(), `CLI ${version}，服务端 ${major}.99.0（${address}，正式），兼容`);
  } finally { endpoint.close(); endpoint.closeAllConnections(); }
});

// 包里只内嵌两份小测试：这里看的是 verify 的四步和它拦不拦得住，整套测试由出包前那一遍跑（release.mjs）。
// 超时以后 t.after 先收了进程，测试体却还在往下走，又起的实例没人停，整个测试文件的进程就退不出（2026-12-18 查 verify 偶发卡住）。
// 所以收尾以后再要起实例的直接报错。
test('O-02 / O-03 / O-04 / O-06 ② / O-07 干净目录运行发布验证、两种冒烟、重置和回退；三处的版本号一样', { timeout: 300000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-release-'));
  const processes = new Set();
  let ended = false;
  const server = join(dir, 'capboard-server.cjs');
  const cli = join(dir, 'capboard.cjs');
  const formalConfig = join(dir, 'local-prod.json');
  const demoConfig = join(dir, 'local-trial.json');
  async function stop(child) {
    if (child?.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit');
      child.kill();
      await ended;
    }
    processes.delete(child);
  }
  t.after(async () => {
    ended = true;
    for (const child of processes) await stop(child);
    await rm(dir, { recursive: true, force: true });
  });
  await run(node, [build, dir, '--tests=runtime,sqlite-store']);
  assert.deepEqual((await readdir(dir)).sort(), ['capboard-server.cjs', 'capboard.cjs', 'local-prod.json', 'local-scenes.json', 'local-trial.json', 'plugins']);
  assert.deepEqual((await readdir(join(dir, 'plugins'))).sort(),
    ['example-combined.cjs', 'example-config.json', 'example-source.cjs', 'example-source.json', 'gateway-header.cjs']);
  const scenesConfig = join(dir, 'local-scenes.json'), shipped = async (file) => JSON.parse(await readFile(file, 'utf8'));
  const [prodShipped, trialShipped, scenes] = await Promise.all([formalConfig, demoConfig, scenesConfig].map(shipped));
  assert.deepEqual([prodShipped.scenes, trialShipped.scenes, scenes.scenes], [undefined, undefined, true], '只有这一份开着切换演示场景');
  for (const pick of [({ data }) => data.dir, ({ server }) => server.port])
    assert.equal(new Set([prodShipped, trialShipped, scenes].map(pick)).size, 3, '三份配置各用各的数据和端口');
  const plugin = 'plugins/gateway-header.cjs';
  assert.deepEqual(await readFile(join(dir, plugin)), await readFile(new URL(`../${plugin}`, import.meta.url)));
  const instance = (type) => ({ instance: type === 'prod' ? '正式' : '体验',
    server: { port: 0 }, data: { dir: `./data/${type}` },
    ...(type === 'trial' ? { clock: { fixedToday: '2027-03-04' }, demo: true } : {}),
  });
  await writeFile(formalConfig, JSON.stringify(instance('prod')));
  await writeFile(demoConfig, JSON.stringify(instance('trial')));
  const verify = await run(node, [server, 'verify', '--config', formalConfig, '--trial-config', demoConfig], { cwd: dir });
  assert.match(
    verify.stdout,
    /1\/4 [\s\S]*共 2 份，另有 \d+ 份[\s\S]*自动化测试全部通过，共 2 个文件[\s\S]*2\/4 [\s\S]*自检通过[\s\S]*3\/4 [\s\S]*4\/4 [\s\S]*可以更新正式实例/
  );
  // 有测试没过就停在第一步。临时目录指到没有的地方，sqlite-store 那份建不了库
  const nowhere = join(dir, 'nowhere');
  await assert.rejects(
    run(node, [server, 'verify', '--config', formalConfig, '--trial-config', demoConfig], {
      cwd: dir, env: { ...process.env, TEMP: nowhere, TMP: nowhere, TMPDIR: nowhere }
    }),
    ({ code, stdout, stderr }) => code === 2 && /没通过：sqlite-store\.test\.ts/.test(stdout) && !/2\/4|可以更新/.test(stdout)
      && /自动化测试未通过，发布验证停止/.test(stderr)
  );
  // 1.1.0 起 verify 只检查、不建正式库，正式库还没有的不备份（O-14 ①，D-182）；原为第一次 verify 建库并备份。
  // 所以先由 serve 建库，再跑一次 verify 看备份
  assert.match(verify.stdout, /尚无正式库，首次启动时创建/);
  await assert.rejects(readdir(join(dir, 'data/prod')), { code: 'ENOENT' });
  async function start(config) {
    if (ended) throw new Error('测试已经收尾（多半是超时了），不再起实例');
    const child = spawn(node, [server, 'serve', '--config', config], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] });
    processes.add(child);
    const lines = createInterface({ input: child.stdout });
    const [line] = await Promise.race([
      once(lines, 'line'),
      once(child, 'exit').then(([code]) => { throw new Error(`服务退出 ${code}`); }),
    ]);
    lines.close();
    const address = line.match(/http:\/\/127\.0\.0\.1:\d+$/)?.[0];
    assert.ok(address, line);
    return { child, address };
  }
  await stop((await start(formalConfig)).child);
  const verified = await run(node, [server, 'verify', '--config', formalConfig, '--trial-config', demoConfig], { cwd: dir });
  assert.match(verified.stdout, /可以更新正式实例。已备份/);
  assert.ok((await readdir(join(dir, 'data/prod/backups'))).some((file) => file.endsWith('.db')));
  const db = join(dir, 'data/prod/capboard.db');
  await chmod(db, 0o444);
  try {
    if (process.platform === 'win32' || process.getuid?.() !== 0) {
      await assert.rejects(run(node, [server, 'selfcheck', '--config', formalConfig]), (error) =>
        error.code === 2 && /数据库不能写.*只读/.test(error.stderr));
    }
  } finally { await chmod(db, 0o644); }
  let prod = await start(formalConfig);
  // O-06 ②：/version 没有 cliVersion；selfcheck 第一行、verify、capboard version 的版本号都一样
  const info = await (await fetch(`${prod.address}/api/v1/version`)).json();
  assert.equal(info.version, version);
  assert.equal(typeof info.builtAt, 'string');
  assert.equal(Object.hasOwn(info, 'cliVersion'), false);
  const beijing = new Date(Date.parse(info.builtAt) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
  const firstLine = `capboard ${version}，构建于 ${beijing}`;
  assert.ok(verify.stdout.split(/\r?\n/).includes(firstLine), verify.stdout);
  assert.ok((await run(node, [cli, 'version', '--server', prod.address])).stdout.includes(`服务端 ${version}`));
  let trial = await start(demoConfig);
  // 切换演示场景：旧的体验配置没有，专用的那份有；命令行照样能存
  await writeFile(scenesConfig, JSON.stringify({ ...scenes, server: { port: 0 } }));
  const stage = await start(scenesConfig);
  const list = async (address) => (await (await fetch(`${address}/api/v2/session`)).json()).scenes?.length;
  assert.deepEqual([await list(prod.address), await list(trial.address), (await list(stage.address)) > 6], [undefined, undefined, true]);
  for (const { address } of [prod, trial]) {
    const { status } = await fetch(`${address}/api/v2/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"id":"h1"}' });
    assert.equal(status, 404);
  }
  assert.match((await run(node, [cli, 'smoke', '--server', stage.address, '--as', '开发经理乙'])).stdout, /冒烟通过 8\/8/);
  await stop(stage.child);
  const cliEnv = { ...process.env, CAPBOARD_SERVER: trial.address };
  assert.match((await run(node, [cli, 'version'], { env: cliEnv })).stdout, /体验/);
  assert.match((await run(node, [cli, 'version', '--server', prod.address], { env: cliEnv })).stdout, /正式/);
  const book = join(dir, 'export.xlsx');
  await writeFile(book, Buffer.from(await (await fetch(`${trial.address}/api/v2/export`)).arrayBuffer()));
  const importCheck = await run(node, [cli, 'import', '--file', book, '--dry-run', '--json', '--server', trial.address]);
  assert.equal(JSON.parse(importCheck.stdout).errors, 0);
  assert.match((await run(node, [cli, 'smoke', '--server', prod.address])).stdout, /只读冒烟通过 4\/4/);
  for (const [config, instanceName] of [[formalConfig, '正式'], [demoConfig, '体验']]) {
    await assert.rejects(run(node, [server, 'serve', '--config', config]), (error) =>
      error.code === 2 && error.stderr.includes(`请先停止${instanceName}实例的服务`));
  }
  await assert.rejects(run(node, [server, 'reset-demo', '--config', demoConfig]), (error) =>
    error.code === 2 && /请先停止体验实例的服务/.test(error.stderr));
  await assert.rejects(run(node, [server, 'reset-demo', '--config', formalConfig]), (error) =>
    error.code === 2 && /只能用于配置了 demo/.test(error.stderr));
  await stop(trial.child);
  assert.match((await run(node, [server, 'reset-demo', '--config', demoConfig])).stdout, /已恢复演示数据/);
  trial = await start(demoConfig);
  assert.match((await run(node, [cli, 'smoke', '--server', trial.address, '--as', '开发经理乙'])).stdout, /冒烟通过 8\/8/);
  await stop(prod.child);
  assert.equal((await run(node, [server, 'selfcheck', '--config', formalConfig], { cwd: dir })).stdout.split(/\r?\n/)[0], firstLine);
  const old = join(dir, 'capboard-server.prev.cjs');
  await copyFile(server, old);
  const previous = (await run(node, [old, 'selfcheck', '--config', formalConfig], { cwd: dir })).stdout.split(/\r?\n/)[0];
  assert.equal(previous.match(/^capboard (\d+)\./)?.[1], String(major), previous);
  prod = await start(formalConfig);
  assert.match((await run(node, [cli, 'smoke', '--server', prod.address])).stdout, /只读冒烟通过 4\/4/);
  await stop(prod.child);
  await copyFile(old, server);
  prod = await start(formalConfig);
  assert.match((await run(node, [cli, 'smoke', '--server', prod.address])).stdout, /只读冒烟通过 4\/4/);
});
