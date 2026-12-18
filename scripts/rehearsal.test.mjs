import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import JSZip from 'jszip';

const root = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);
const node = process.execPath;
// verify 要把内嵌的自动化测试全跑一遍（单独跑 40 秒左右，和别的测试并行时更慢），原来 45 秒的上限会超时（2026-12-18 查 verify 偶发卡住）
const run = (args, cwd = root) => exec(node, args, { cwd, encoding: 'utf8', timeout: 240_000 });

test('H-14 / L6 从在用的第一版 D1 备份，迁移、验证、只读冒烟、历史回看和回退', { timeout: 400_000 }, async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'capboard-h14-'));
  const processes = new Set();
  // 超时以后 t.after 先收了进程，测试体还会往下走；收尾以后再要起实例的直接报错，免得起了没人停
  let ended = false;
  const oldProject = join(workspace, 'v1-source');
  const old = join(workspace, 'v1-package');
  const next = join(workspace, 'v2-package');
  const server = (location) => join(location, 'capboard-server.cjs');
  const cli = (location) => join(location, 'capboard.cjs');
  const path = (key, ...parts) => join(workspace, key, ...parts);
  const stop = async (child) => {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }
    processes.delete(child);
  };
  t.after(async () => {
    ended = true;
    for (const child of processes) await stop(child);
    assert.equal(dirname(resolve(workspace)), resolve(tmpdir()));
    await rm(workspace, { recursive: true, force: true });
  });
  const archive = await exec('git', ['archive', '--format=zip', '5647862', 'src', 'scripts', 'assets', 'test', 'package.json',
    'local-prod.json', 'local-trial.json', 'plugins'], { cwd: root, encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 });
  const zip = await JSZip.loadAsync(archive.stdout);
  for (const entry of Object.values(zip.files)) {
    const file = resolve(oldProject, entry.name);
    assert.ok(!relative(oldProject, file).startsWith('..'));
    if (entry.dir) await mkdir(file, { recursive: true });
    else {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, await entry.async('nodebuffer'));
    }
  }
  await symlink(resolve(root, 'node_modules'), join(oldProject, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  await Promise.all([run([join(oldProject, 'scripts/build.mjs'), old], oldProject), run(['scripts/build.mjs', next])]);

  const configure = async (name, directory, { formal = false, demo = false } = {}) => {
    const config = join(workspace, `${name}.json`);
    await writeFile(config, JSON.stringify({ instance: formal ? '正式' : '体验', server: { host: '127.0.0.1', port: 0 },
      data: { dir: directory }, ...(formal ? {} : { clock: { fixedToday: '2027-03-04' }, demo }) }));
    return config;
  };
  const command = (packageDir, operation, config, ...extra) => run([server(packageDir), operation, '--config', config, ...extra], workspace);
  const serve = async (packageDir, config) => {
    if (ended) throw new Error('测试已经收尾（多半是超时了），不再起实例');
    const child = spawn(node, [server(packageDir), 'serve', '--config', config], { cwd: workspace, stdio: ['ignore', 'pipe', 'inherit'] });
    processes.add(child);
    const lines = createInterface({ input: child.stdout });
    const [line] = await Promise.race([once(lines, 'line'), once(child, 'exit').then(([code]) => { throw new Error(`实例退出 ${code}`); })]);
    lines.close();
    const origin = /http:\/\/127\.0\.0\.1:\d+$/.exec(line)?.[0];
    assert.ok(origin, line);
    return { child, origin };
  };
  const get = async (origin, pathname) => {
    const response = await fetch(`${origin}/api/v1${pathname}`);
    assert.equal(response.status, 200);
    return response.json();
  };
  const v1Config = await configure('old', path('v1-data'), { demo: true });
  const rehearsal = await configure('rehearsal', path('rehearsal-data'));
  const formal = await configure('readonly', path('rehearsal-data'), { formal: true });
  const trial = await configure('trial', path('verify-data'), { demo: true });
  await command(old, 'reset-demo', v1Config);
  const running = await serve(old, v1Config);
  assert.equal((await get(running.origin, '/version')).schemaVersion, 1);
  assert.equal((await get(running.origin, '/overview')).dataVersion, 34);
  const backup = (await command(old, 'backup', v1Config)).stdout.trim().split(/\r?\n/).at(-1);
  await mkdir(path('rehearsal-data'));
  const database = path('rehearsal-data', 'capboard.db');
  await copyFile(backup, database);
  const backupBytes = await readFile(database);
  await assert.rejects(command(next, 'verify', rehearsal, '--trial-config', trial), { stderr: /这是第一版的库，请先跑 migrate-v1/ });
  const migrated = (await command(next, 'migrate-v1', rehearsal)).stdout;
  const comparison = JSON.parse(migrated.slice(migrated.indexOf('\n{') + 1));
  assert.ok(comparison.checks > 0);
  assert.deepEqual(comparison.differences, []);
  const name = (await readdir(path('rehearsal-data'))).find((file) => /^capboard-v1-.*\.db$/.test(file));
  assert.ok(name);
  const retained = path('rehearsal-data', name);
  assert.deepEqual(await readFile(retained), backupBytes);
  assert.match((await command(next, 'verify', rehearsal, '--trial-config', trial)).stdout, /可以更新正式实例/);
  const v2 = await serve(next, formal);
  assert.match((await run([cli(next), 'smoke', '--server', v2.origin], workspace)).stdout, /只读冒烟通过 4\/4/);
  assert.equal((await get(v2.origin, '/overview')).dataVersion, 38);
  await stop(v2.child);
  const practice = await serve(next, rehearsal);
  const submit = async (pathname, data, person = '版本经理甲') => {
    const response = await fetch(`${practice.origin}/api/v1${pathname}`, { method: 'POST', body: JSON.stringify(data),
      headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent(person) } });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body.error));
    return body;
  };
  const queue = await get(practice.origin, '/queue');
  assert.ok(queue.waiting.some((item) => item.id === 'SW-0006' && item.waitingPool.length === 3));
  const assignments = [1, 2, 3].map((i) => ({ id: `SW-0006-${i}`, pool: i === 2 ? 'P-002' : 'P-001', confirmed: true }));
  const calculation = await submit('/trials', { itemId: 'SW-0006', assignments });
  const accepted = await submit('/items/SW-0006/accept', { baseVersion: 38, withTrain: true, committedTrain: calculation.result.train,
    assignments, reason: 'D1 迁移后排序会彩排' });
  assert.equal(accepted.dataVersion, 39);
  const allocated = await submit('/items/SW-0006/assignments', { baseVersion: 39, assignments: [{ id: 'SW-0006-2', named: ['姓名:测试 3'] }] });
  assert.equal(allocated.dataVersion, 40);
  assert.deepEqual((await get(practice.origin, '/items/SW-0006')).item.assignments[1].names, ['测试 3']);
  await stop(practice.child);
  await command(next, 'selfcheck', rehearsal);

  await mkdir(path('history-data'));
  await copyFile(retained, path('history-data', 'capboard.db'));
  const history = await serve(old, await configure('history', path('history-data')));
  assert.equal((await get(history.origin, '/items/SW-0003?asOf=2027-03-03')).committedTrain, '27.03');
  await stop(history.child);
  assert.deepEqual(await readFile(retained), backupBytes);

  const preserved = path('rehearsal-data', 'capboard-v2-preserved.db');
  for (const suffix of ['-wal', '-shm']) await assert.rejects(readFile(`${database}${suffix}`), { code: 'ENOENT' });
  await assert.rejects(readFile(preserved), { code: 'ENOENT' });
  await rename(database, preserved);
  await assert.rejects(readFile(database), { code: 'ENOENT' });
  await rename(retained, database);
  const rollback = await serve(old, rehearsal);
  assert.equal((await get(rollback.origin, '/version')).schemaVersion, 1);
  assert.match((await run([cli(old), 'selfcheck', '--server', rollback.origin], workspace)).stdout, /库结构版本 1/);
  assert.equal((await get(rollback.origin, '/overview')).dataVersion, 34);
  await stop(rollback.child);
  await stop(running.child);
});
