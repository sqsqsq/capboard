import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { readAsset } from '../src/assets.ts';
import { updateRoleLevels } from '../src/core/role-levels.ts';
import { replay } from '../src/data/replay.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import type { Entry } from '../src/data/store.ts';
import { createClock } from '../src/server/clock.ts';
import { readConfig } from '../src/server/config.ts';
import { createApplication } from '../src/server/http.ts';
import { manualBackup, selfcheck, verify } from '../src/server/ops/commands.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { migrateV1 } from '../src/server/ops/migrate-v1.ts';
import { poolMode } from '../src/web/v2-view.ts';
import { config, d1Entries, schema2D1 } from './support/d1.ts';

const entry = process.argv[2] === 'test' ? [process.argv[1]] : ['--experimental-strip-types', resolve('src/server/index.ts')];

async function workspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-upgrade-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function configFile(dir: string, name: string, settings: Record<string, unknown>) {
  const file = join(dir, `${name}.json`);
  await writeFile(file, JSON.stringify({ server: { host: '127.0.0.1', port: 0 }, ...settings }));
  return file;
}

const versions = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return db.prepare('SELECT version FROM schema_version ORDER BY version').all().map((row) => row.version); }
  finally { db.close(); }
};

test('F-67 / O-18 换到 1.2.0 不动库', { timeout: 60_000 }, async (t) => {
  const dir = await workspace(t);
  const data = join(dir, 'data');
  const path = join(data, 'capboard.db');
  const clock = createClock('2027-03-04');
  const store = await SQLiteStore.open(path, clock);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  store.close();
  // 1.1.0 与 1.2.0 的库结构都为 3；模拟已在用的 1.1.0 库的版本记录。
  const db = new DatabaseSync(path);
  db.exec("UPDATE schema_version SET app_version = '1.1.0'");
  db.close();
  const statistics = () => {
    const read = new DatabaseSync(path, { readOnly: true });
    try { return read.prepare('SELECT COUNT(*) AS count, MAX(seq) AS seq FROM entries').get(); }
    finally { read.close(); }
  };
  const before = statistics();
  const file = await configFile(dir, 'same-schema', { instance: '体验', data: { dir: data }, clock: { fixedToday: '2027-03-04' } });
  const first = await serve(t, file);
  assert.ok(!first.lines.some((line) => line.startsWith('已升级')));
  assert.deepEqual(statistics(), before);
  assert.deepEqual(versions(path), [3]);
  const version = await (await fetch(`${first.origin}/api/v1/version`)).json();
  assert.deepEqual([version.version, version.schemaVersion], ['1.2.0', 3]);
  const response = await fetch(`${first.origin}/api/v1/items/SW-0001/assignments`, { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent('开发组长甲'),
  }, body: JSON.stringify({ baseVersion: before?.seq, assignments: [{ id: 'SW-0001-1', named: ['姓名:开发 1', '姓名:开发 3', '姓名:开发 7'] }] }) });
  assert.equal(response.status, 200, await response.text());
  const readItem = async (origin: string) => (await (await fetch(`${origin}/api/v1/items/SW-0001`)).json()).item;
  const changed = await readItem(first.origin);
  const after = statistics();
  assert.equal(after?.seq, Number(before?.seq) + 1);
  await first.stop();
  const second = await serve(t, file);
  assert.ok(!second.lines.some((line) => line.startsWith('已升级')));
  assert.deepEqual(await readItem(second.origin), changed);
  await second.stop();
  assert.deepEqual(statistics(), after);
  assert.deepEqual(versions(path), [3]);
  const backups = join(data, 'backups');
  assert.ok(!existsSync(backups) || !(await readdir(backups)).length);
  assert.match(await captured(t, () => selfcheck(readConfig(file, file))), /自检通过.*库结构版本 3/);
});

/** 起 serve，读到“已启动”那一行为止；返回之前打的每一行和地址。 */
async function serve(t: TestContext, file: string) {
  const child = spawn(process.execPath, [...entry, 'serve', '--config', file], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  };
  t.after(stop);
  const lines: string[] = [];
  const reader = createInterface({ input: child.stdout });
  await new Promise<void>((done, fail) => {
    reader.on('line', (line) => { lines.push(line); if (line.startsWith('已启动')) done(); });
    child.once('exit', (code) => fail(new Error(`实例退出 ${code}：${stderr}`)));
  });
  reader.close();
  const origin = /http:\/\/127\.0\.0\.1:\d+$/.exec(lines.at(-1)!)?.[0];
  assert.ok(origin, lines.join('\n'));
  return { lines, origin, stop };
}

/** 在进程里跑 selfcheck、verify，收下打印的话；verify 第 1 步换成一个直接通过的脚本。 */
async function captured(t: TestContext, run: () => Promise<unknown>) {
  const out: string[] = [];
  const log = t.mock.method(console, 'log', (...args: unknown[]) => { out.push(args.join(' ')); });
  const warn = t.mock.method(console, 'warn', (...args: unknown[]) => { out.push(args.join(' ')); });
  try { await run(); return out.join('\n'); }
  catch (error) { (error as Error).message += `\n${out.join('\n')}`; throw error; }
  finally { log.mock.restore(); warn.mock.restore(); }
}

test('F-62 / O-13 / C-16 serve 升级库结构 2 并打印备份，升级以后照样是第二版的页面', { timeout: 60_000 }, async (t) => {
  const dir = await workspace(t);
  const data = join(dir, 'data');
  await schema2D1(join(data, 'capboard.db'), updateRoleLevels({ 测试: 3 }));
  const file = await configFile(dir, 'upgrade', { instance: '体验', data: { dir: data }, clock: { fixedToday: '2027-03-04' },
    roleLevels: { 开发: 3 } });
  const first = await serve(t, file);
  const backups = await readdir(join(data, 'backups'));
  assert.equal(backups.length, 1);
  assert.match(backups[0], /^capboard-20270304-\d{6}-升级前-库结构2\.db$/);
  const line = `已升级库结构 2 → 3，升级前的备份：${join(data, 'backups', backups[0])}`;
  assert.ok(first.lines.includes(line), first.lines.join('\n'));
  const logs = await readdir(join(data, 'logs'));
  assert.ok(logs.some((name) => readFileSync(join(data, 'logs', name), 'utf8').includes(JSON.stringify(line).slice(1, -1))));
  // 网页按库结构版本判断画哪一版：升到 3 以后照样是第二版的页面
  const version = await (await fetch(`${first.origin}/api/v1/version`)).json();
  assert.equal(version.schemaVersion, 3);
  assert.equal(poolMode(version.schemaVersion), true);
  assert.equal(poolMode(1), false);
  const home = await fetch(`${first.origin}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type') ?? '', /text\/html/);
  assert.ok((await (await fetch(`${first.origin}/api/v1/capacity`)).json()).pools.length > 0);
  const web = join(process.cwd(), 'src', 'web', 'index.tsx');
  if (existsSync(web)) assert.match(readFileSync(web, 'utf8'), /const pooled = poolMode\(current\.value\?\.schemaVersion\);/);
  await first.stop();
  const second = await serve(t, file);
  assert.ok(!second.lines.some((text) => text.startsWith('已升级')), second.lines.join('\n'));
  assert.deepEqual(await readdir(join(data, 'backups')), backups);
  await second.stop();
  assert.deepEqual(versions(join(data, 'capboard.db')), [2, 3]);
});

test('F-62 / O-14 verify 和 selfcheck 不建库、不升级', { timeout: 90_000 }, async (t) => {
  const dir = await workspace(t);
  const passing = join(dir, 'passing-test.cjs');
  await writeFile(passing, 'process.exit(0);');
  const trial = await configFile(dir, 'trial', { instance: '体验', data: { dir: join(dir, 'trial') }, clock: { fixedToday: '2027-03-04' }, demo: true });
  // ① 空数据目录
  const empty = join(dir, 'empty');
  await mkdir(empty);
  const emptyFile = await configFile(dir, 'empty', { instance: '正式', data: { dir: empty } });
  for (const run of [() => selfcheck(readConfig(emptyFile, emptyFile)), () => verify(passing, emptyFile, trial)]) {
    const out = await captured(t, run);
    assert.match(out, /正式库还没有，第一次启动时建/);
    assert.match(out, /自检通过/);
    assert.deepEqual(await readdir(empty), []);
  }
  // ② 库结构 2
  const old = join(dir, 'old');
  await schema2D1(join(old, 'capboard.db'));
  const oldFile = await configFile(dir, 'old', { instance: '正式', data: { dir: old } });
  const out = await captured(t, () => verify(passing, oldFile, trial));
  assert.match(out, /库结构版本 2，启动时会升到 3，升级前自动备份/);
  assert.match(out, /可以更新正式实例/);
  assert.deepEqual(versions(join(old, 'capboard.db')), [2]);
  const copies = await readdir(join(old, 'backups'));
  assert.equal(copies.length, 1);
  assert.match(copies[0], /^capboard-\d{8}-\d{6}\.db$/);
  // ③ 伪造库结构 4
  const newer = join(dir, 'newer');
  (await SQLiteStore.open(join(newer, 'capboard.db'))).close();
  const db = new DatabaseSync(join(newer, 'capboard.db'));
  db.exec("INSERT INTO schema_version VALUES (4, '2027-03-04T08:00:00+08:00', '9.0.0')");
  db.close();
  const newerFile = await configFile(dir, 'newer', { instance: '正式', data: { dir: newer } });
  await assert.rejects(captured(t, () => verify(passing, newerFile, trial)), /数据库是新版本建的，请用新版本，或用升级前的备份恢复/);
});

test('F-62 / O-14 R-31 数据目录还没有、配了插件：verify 和 selfcheck 不建 logs 目录', { timeout: 90_000 }, async (t) => {
  const dir = await workspace(t);
  const passing = join(dir, 'passing-test.cjs');
  await writeFile(passing, 'process.exit(0);');
  const trial = await configFile(dir, 'trial', { instance: '体验', data: { dir: join(dir, 'trial') }, clock: { fixedToday: '2027-03-04' }, demo: true });
  const plugin = join(dir, 'mock-account.cjs');
  await writeFile(plugin, readAsset('mockPlugin'));
  const missing = join(dir, 'missing');
  const file = await configFile(dir, 'plugin', { instance: '正式', data: { dir: missing }, admins: ['V900'], plugin: { file: plugin } });
  for (const run of [() => selfcheck(readConfig(file, file)), () => verify(passing, file, trial)]) {
    const out = await captured(t, run);
    assert.match(out, /服务端插件：.*mock-account\.cjs/);
    assert.match(out, /自检通过/);
    assert.equal(existsSync(missing), false, '数据目录、logs/ 都不建');
  }
});

test('F-62 / O-14 ④ backup 不建库、不升级', async (t) => {
  const dir = await workspace(t);
  // 空数据目录：报错，不建库、不建 backups/
  const empty = join(dir, 'empty');
  await mkdir(empty);
  const emptyFile = await configFile(dir, 'empty', { instance: '正式', data: { dir: empty } });
  await assert.rejects(captured(t, () => manualBackup(readConfig(emptyFile, emptyFile))), /正式库还没有/);
  assert.deepEqual(await readdir(empty), []);
  // 库结构 2：照原样备份，原库和备份都还是 2（升级前手动备份出来的仍是库结构 2）
  const old = join(dir, 'old');
  await schema2D1(join(old, 'capboard.db'));
  const oldFile = await configFile(dir, 'old', { instance: '正式', data: { dir: old } });
  await captured(t, () => manualBackup(readConfig(oldFile, oldFile)));
  assert.deepEqual(versions(join(old, 'capboard.db')), [2]);
  const copies = await readdir(join(old, 'backups'));
  assert.equal(copies.length, 1);
  assert.deepEqual(versions(join(old, 'backups', copies[0])), [2]);
});

test('F-62 / O-17 migrate-v1 出库结构 3',{ timeout: 90_000 }, async (t) => {
  const dir = await workspace(t);
  const data = join(dir, 'data');
  await mkdir(data);
  const old = new DatabaseSync(join(data, 'capboard.db'));
  try {
    old.exec(readAsset('schema').toString('utf8').replace(/^  level[ \t]+INTEGER,.*\r?\n/m, ''));
    old.prepare('INSERT INTO schema_version VALUES (1, ?, ?)').run('2027-03-03T18:30:00+08:00', '0.1.0');
    const insert = old.prepare(`INSERT INTO entries (at, by_id, by_name, roles, client, kind, target_type, target_id,
      base_version, payload, reason, import_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const [index, row] of (await d1Entries()).entries()) {
      insert.run(row.at, row.by, row.byName, JSON.stringify(row.roles), row.client, row.kind, row.target.type,
        row.target.id, index, JSON.stringify(row.payload), row.reason ?? null, 1);
    }
  } finally { old.close(); }
  const file = await configFile(dir, 'formal', { instance: '体验', data: { dir: data }, clock: { fixedToday: '2027-03-05' } });
  const out = await captured(t, () => migrateV1(readConfig(file, file)));
  assert.match(out, /^已迁移到库结构版本 3。第一版留档：/m);
  assert.deepEqual(versions(join(data, 'capboard.db')), [3]);
  const passing = join(dir, 'passing-test.cjs');
  await writeFile(passing, 'process.exit(0);');
  const trial = await configFile(dir, 'trial', { instance: '体验', data: { dir: join(dir, 'trial') }, clock: { fixedToday: '2027-03-04' }, demo: true });
  assert.match(await captured(t, () => verify(passing, file, trial)), /自检通过：数据库可读写（库结构版本 3）[\s\S]*可以更新正式实例/);
});

/** D1 的内存库加一个服务；返回取数和改数的函数。 */
async function d1(t: TestContext, calendar = config) {
  const clock = createClock(undefined, () => new Date('2027-03-04T02:00:00Z'));
  const store = await SQLiteStore.open(':memory:', clock);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar, instance: '体验', logError: (_, error) => t.diagnostic(String(error)) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  const call = async (path: string, method = 'GET', data?: object) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1${path}`, { method, body: data && JSON.stringify(data),
      headers: { 'X-Capboard-User': encodeURIComponent('开发经理乙'), ...data ? { 'Content-Type': 'application/json' } : {} } });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body.error));
    return body;
  };
  return { store, call };
}

test('F-56 / C-16 新记录种类不改数', async (t) => {
  const { store, call } = await d1(t);
  // 第 3 组起确认测试那组会去掉 unconfirmedFullTest 标记（7.20 节，D-174）；这条只比数，不比这个标记
  const numbers = async () => JSON.stringify([await call('/capacity'), await call('/overview'), await call('/board?types=需求,专项,穿刺')],
    (key, value) => ['dataVersion', 'version', 'lastWriteAt', 'unconfirmedFullTest'].includes(key) ? undefined : value);
  const before = await numbers();
  const base = await store.currentVersion();
  const writer = { at: '2027-03-04T10:30:00+08:00', by: '姓名:开发经理乙', byName: '开发经理乙', roles: ['开发经理', '管理员'], level: 5 as const,
    client: 'web' as const, reason: null };
  await store.appendEntries([
    { ...writer, kind: 'train.confirm', target: { type: 'calendar-year', id: '2027' }, baseVersion: base, payload: { group: 'test', values: {
      '27.03': { fullTestDays: { value: 3, from: 'builtin' }, fullTestPersonDays: { value: 12000, from: 'builtin' }, fullTestShares: null,
        devFixPersonDays: null, devFixShares: null } } } },
    { ...writer, kind: 'intake.keep', target: { type: 'person', id: '姓名:开发 5' }, baseVersion: base + 1, payload: { pool: null } },
  ]);
  assert.equal(await store.currentVersion(), base + 2);
  assert.equal(await numbers(), before);
});

test('F-56 train.param 写入时记下默认值和来源（6.12 节）', async (t) => {
  for (const [calendar, from] of [[config, 'builtin'], [{ ...config, from: 'file' as const }, 'file']] as const) {
    const { store, call } = await d1(t, calendar);
    await call('/calendar/trains/27.04', 'PUT', { baseVersion: await store.currentVersion(), releaseDate: '2027-04-22', fullTestDays: 4,
      fullTestPersonDays: 50, devFixPersonDays: 5, note: '演练', reason: '演练' });
    const written = (await store.listEntries()).at(-1)!;
    assert.equal(written.kind, 'train.param');
    assert.deepEqual(written.payload.defaults, {
      releaseDate: { value: '2027-04-23', from }, fullTestDays: { value: 3, from }, fullTestPersonDays: { value: 12000, from },
      devFixPersonDays: null, note: null,
    });
    // 重放不把 defaults 当成班次参数
    const params = replay(await store.listEntries()).trainParams.get('27.04')!;
    assert.ok(!Object.hasOwn(params.value, 'defaults') && !Object.hasOwn(params.fieldSources, 'defaults'));
    assert.equal(params.value.fullTestDays, 4);
  }
});

test('F-54 join.request 的 pool 能读，1.0.0 的记录照旧（6.12 节）', () => {
  const request = (seq: number, id: string, extra: Record<string, unknown>): Entry => ({ seq, at: '2027-03-04T10:00:00+08:00', by: '账号:V9',
    byName: '新同事', roles: [], level: 0, client: 'web', kind: 'join.request', target: { type: 'join', id }, baseVersion: seq - 1, importId: null,
    payload: { empNo: [null, `V${seq}`], name: [null, `新同事${seq}`], roles: [null, ['开发']], granted: [null, ['开发']], pending: [null, []], ...extra } });
  const state = replay([request(1, 'J-0001', {}), request(2, 'J-0002', { pool: [null, 'P-001'] })]);
  assert.equal(state.joins.get('J-0001')!.pool, undefined);
  assert.equal(state.joins.get('J-0002')!.pool, 'P-001');
});
