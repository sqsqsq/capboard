import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SCHEMA_VERSION } from '../src/version.ts';

const run = promisify(execFile);
const build = fileURLToPath(new URL('./build.mjs', import.meta.url));

test('1.2 两个单文件可独立启动，下载 CLI 与同次构建完全一致', { timeout: 60_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'capboard-build-'));
  let server;
  try {
    await run(process.execPath, [build, directory]);
    const bundle = await readFile(join(directory, 'capboard-server.cjs'), 'utf8');
    for (const path of ['../assets/template.xlsx', '../assets/calendar.json', '../test/fixtures/d1.xlsx']) {
      const asset = await readFile(new URL(path, import.meta.url), 'base64');
      assert.ok(bundle.includes(asset), `构建件缺少内嵌资产 ${path}`);
    }
    await writeFile(join(directory, 'capboard.config.json'), '{"server":{"port":0}}');
    server = spawn(process.execPath, ['capboard-server.cjs', 'serve'], {
      cwd: directory,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const lines = createInterface({ input: server.stdout });
    const [startup] = await Promise.race([
      once(lines, 'line'),
      once(server, 'exit').then(([code]) => { throw new Error(`服务启动失败，退出码 ${code}`); }),
    ]);
    lines.close();
    const address = startup.match(/http:\/\/127\.0\.0\.1:\d+$/)?.[0];
    assert.ok(address, startup);
    const response = await fetch(`${address}/api/v1/downloads/cli`);
    assert.equal(response.status, 200);
    const download = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(download, await readFile(join(directory, 'capboard.cjs')));
    await writeFile(join(directory, 'downloaded-cli.cjs'), download);
    const { stdout } = await run(process.execPath, ['downloaded-cli.cjs', 'version', '--server', address], {
      cwd: directory,
    });
    assert.match(stdout, /兼容/);
    const info = await (await fetch(`${address}/api/v1/version`)).json();
    assert.ok(Number.isFinite(Date.parse(info.builtAt)));
    assert.equal(info.nodeMajor, Number(process.versions.node.split('.')[0]));
    assert.equal(info.schemaVersion, SCHEMA_VERSION);
  } finally {
    if (server?.exitCode === null && server.signalCode === null) {
      server.kill();
      await once(server, 'exit');
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test('F-17 / H-27 发布目录里没有模拟账号插件，内嵌的测试能跑统一账号的用例', { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'capboard-build-'));
  try {
    await run(process.execPath, [build, directory]);
    const files = await readdir(directory, { recursive: true });
    assert.ok(!files.some((file) => file.includes('mock-account')), files.join(', '));
    assert.ok(!files.some((file) => file === 'test' || file.startsWith('test/') || file.startsWith('test\\')), files.join(', '));
    const { stdout } = await run(process.execPath, ['--test-name-pattern=H-(1[89]|2[0-7])', 'capboard-server.cjs', 'test'],
      { cwd: directory, timeout: 100_000, env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
    for (const id of ['H-18', 'H-20', 'H-26', 'H-27']) assert.match(stdout, new RegExp(`✔ [^\\n]*${id}`), stdout);
    assert.doesNotMatch(stdout, /✖/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
