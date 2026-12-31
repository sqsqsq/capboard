// 换到 2.0.0：升级、自检、备份各自该动什么、不该动什么。都用真的命令、真的库文件。
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { readAsset } from '../src/assets.ts';
import { updateRoleLevels } from '../src/core/role-levels.ts';
import { replay } from '../src/data/replay.ts';
import type { Entry } from '../src/data/store.ts';
import { readConfig } from '../src/server/config.ts';
import { manualBackup, selfcheck, verify } from '../src/server/ops/commands.ts';
import { VERSION } from '../src/version.ts';
import { calculate, d1Entries, oldD1, schema2D1 } from './support/d1.ts';
import { tempDir } from './support/server.ts';

const entry = process.argv[2] === 'test' ? [process.argv[1]] : ['--experimental-strip-types', resolve('src/server/index.ts')];

async function configFile(dir: string, name: string, settings: Record<string, unknown>) {
  const file = join(dir, `${name}.json`);
  await writeFile(file, JSON.stringify({ server: { host: '127.0.0.1', port: 0 }, ...settings }));
  return file;
}
/** 发布验证第 1 步换成一个直接通过的脚本。 */
async function passing(dir: string) {
  const file = join(dir, 'passing-test.cjs');
  await writeFile(file, 'process.exit(0);');
  return file;
}
const trialFile = (dir: string) => configFile(dir, 'trial', {
  instance: '体验',
  data: { dir: join(dir, 'trial') },
  clock: { fixedToday: '2027-03-04' },
  demo: true
});

function look(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return {
      versions: db.prepare('SELECT version FROM schema_version ORDER BY version').all().map((row) => row.version),
      ...db.prepare('SELECT COUNT(*) AS count, MAX(seq) AS seq FROM entries').get() as { count: number; seq: number }
    };
  } finally {
    db.close();
  }
}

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
    reader.on('line', (line) => {
      lines.push(line);
      if (line.startsWith('已启动')) done();
    });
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
  try {
    await run();
    return out.join('\n');
  } catch (error) {
    (error as Error).message += `\n${out.join('\n')}`;
    throw error;
  } finally {
    log.mock.restore();
    warn.mock.restore();
  }
}

test('Y19 F-62 / F-67 / O-13 / O-18 / C-16 serve 把 1.x 的库升到 5 并打印备份；再启动不再升级、不再备份', { timeout: 60_000 }, async (t) => {
  for (const version of [2, 3] as const) {
    const dir = await tempDir(t);
    const data = join(dir, 'data');
    const path = join(data, 'capboard.db');
    await oldD1(path, version, updateRoleLevels({ 测试: 3 }));
    const before = look(path);
    const file = await configFile(dir, 'upgrade', {
      instance: '体验',
      data: { dir: data },
      clock: { fixedToday: '2027-03-04' },
      roleLevels: { 开发: 3 },
      alerts: { freeSoonWorkdays: 7 },
      overload: { windowDays: 30 }
    });
    const first = await serve(t, file);
    const backups = await readdir(join(data, 'backups'));
    assert.equal(backups.length, 1);
    assert.match(backups[0], new RegExp(`^capboard-20270304-\\d{6}-升级前-库结构${version}\\.db$`));
    const line = `已升级库结构 ${version} → 5，升级前的备份：${join(data, 'backups', backups[0])}`;
    assert.ok(first.lines.includes(line), first.lines.join('\n'));
    assert.ok(first.lines.some((one) => one.startsWith('核对单：运行 node ') && one.endsWith(` upgrade-check --config ${file}`)), first.lines.join('\n'));
    const logs = await readdir(join(data, 'logs'));
    assert.ok(logs.some((name) => readFileSync(join(data, 'logs', name), 'utf8').includes(JSON.stringify(line).slice(1, -1))));
    const read = async (origin: string, path_: string) => (await fetch(`${origin}/api/v2${path_}`)).json();
    const info = await read(first.origin, '/version');
    assert.deepEqual([info.version, info.schemaVersion], [VERSION, 5]);
    const whole = await read(first.origin, '/state');
    assert.equal(whole.state.roleLevels.测试, 3, '库里改过的等级照旧，不拿配置里的默认值盖掉');
    assert.equal(whole.state.roleLevels.开发, 2);
    assert.deepEqual(whole.limits, { freeSoonWorkdays: 7, overload: { windowDays: 30, minDays: 12 } }, '配置里改过的给网页，没写的用默认');
    await first.stop();
    const after = look(path);
    assert.equal(after.seq, before.seq + 2, '只多一条起点、一条升级核对');
    const second = await serve(t, file);
    assert.ok(!second.lines.some((text) => text.startsWith('已升级')), second.lines.join('\n'));
    assert.deepEqual((await read(second.origin, '/state')).state, whole.state);
    await second.stop();
    assert.deepEqual(await readdir(join(data, 'backups')), backups);
    assert.deepEqual(look(path), after);
    assert.deepEqual(after.versions, version === 2 ? [2, 3, 4, 5] : [3, 4, 5]);
    assert.match(await captured(t, () => selfcheck(readConfig(file, file))), /自检通过.*库结构版本 5/);
  }
});

test('Y20 F-62 / O-14 verify 和 selfcheck 不建库、不升级', { timeout: 90_000 }, async (t) => {
  const dir = await tempDir(t);
  const [tested, trial] = [await passing(dir), await trialFile(dir)];
  const empty = join(dir, 'empty');
  await mkdir(empty);
  const emptyFile = await configFile(dir, 'empty', { instance: '正式', data: { dir: empty } });
  for (const run of [() => selfcheck(readConfig(emptyFile, emptyFile)), () => verify(tested, emptyFile, trial)]) {
    const out = await captured(t, run);
    assert.match(out, /尚无正式库，首次启动时创建/);
    assert.match(out, /自检通过/);
    assert.deepEqual(await readdir(empty), []);
  }
  for (const version of [2, 3] as const) {
    const old = join(dir, `old${version}`);
    await oldD1(join(old, 'capboard.db'), version);
    const oldFile = await configFile(dir, `old${version}`, { instance: '正式', data: { dir: old } });
    const out = await captured(t, () => verify(tested, oldFile, trial));
    assert.match(out, new RegExp(`库结构版本 ${version}，启动时会升到 5，升级前自动备份`));
    assert.match(out, /可以更新正式实例/);
    assert.deepEqual(look(join(old, 'capboard.db')).versions, [version]);
    const copies = await readdir(join(old, 'backups'));
    assert.equal(copies.length, 1);
    assert.match(copies[0], /^capboard-\d{8}-\d{6}\.db$/);
  }
  const newer = join(dir, 'newer');
  await oldD1(join(newer, 'capboard.db'), 3);
  const db = new DatabaseSync(join(newer, 'capboard.db'));
  db.exec("INSERT INTO schema_version VALUES (6, '2027-03-04T08:00:00+08:00', '9.0.0')");
  db.close();
  const newerFile = await configFile(dir, 'newer', { instance: '正式', data: { dir: newer } });
  await assert.rejects(captured(t, () => verify(tested, newerFile, trial)), /数据库是新版本建的，请用新版本，或用升级前的备份恢复/);
});

test('F-62 / O-14 R-31 数据目录还没有、配了插件：verify 和 selfcheck 不建 logs 目录', { timeout: 90_000 }, async (t) => {
  const dir = await tempDir(t);
  const [tested, trial] = [await passing(dir), await trialFile(dir)];
  const plugin = join(dir, 'mock-account.cjs');
  await writeFile(plugin, readAsset('mockPlugin'));
  const missing = join(dir, 'missing');
  const file = await configFile(dir, 'plugin', { instance: '正式', data: { dir: missing }, admins: ['V900'], plugin: { file: plugin } });
  for (const run of [() => selfcheck(readConfig(file, file)), () => verify(tested, file, trial)]) {
    const out = await captured(t, run);
    assert.match(out, /服务端插件：.*mock-account\.cjs/);
    assert.match(out, /自检通过/);
    assert.equal(existsSync(missing), false, '数据目录、logs/ 都不建');
  }
});

test('F-62 / O-14 ④ backup 不建库、不升级', async (t) => {
  const dir = await tempDir(t);
  const empty = join(dir, 'empty');
  await mkdir(empty);
  const emptyFile = await configFile(dir, 'empty', { instance: '正式', data: { dir: empty } });
  await assert.rejects(captured(t, () => manualBackup(readConfig(emptyFile, emptyFile))), /尚无正式库/);
  assert.deepEqual(await readdir(empty), []);
  const old = join(dir, 'old');
  await schema2D1(join(old, 'capboard.db'));
  const oldFile = await configFile(dir, 'old', { instance: '正式', data: { dir: old } });
  await captured(t, () => manualBackup(readConfig(oldFile, oldFile)));
  assert.deepEqual(look(join(old, 'capboard.db')).versions, [2]);
  const copies = await readdir(join(old, 'backups'));
  assert.equal(copies.length, 1);
  assert.deepEqual(look(join(old, 'backups', copies[0])).versions, [2]);
});

test('F-62 / O-17 第一版的库：每个命令都停下，写明先用 1.2.0 迁移，库一个字节不动', { timeout: 60_000 }, async (t) => {
  const dir = await tempDir(t);
  const data = join(dir, 'data');
  await mkdir(data);
  const path = join(data, 'capboard.db');
  const old = new DatabaseSync(path);
  try {
    old.exec(readAsset('schema').toString('utf8').replace(/^  level[ \t]+INTEGER,.*\r?\n/m, ''));
    old.prepare('INSERT INTO schema_version VALUES (1, ?, ?)').run('2027-03-03T18:30:00+08:00', '0.1.0');
  } finally {
    old.close();
  }
  const was = await readFile(path);
  const file = await configFile(dir, 'first', { instance: '正式', data: { dir: data } });
  const run = promisify(execFile);
  await Promise.all(
    ['serve', 'selfcheck', 'backup', 'migrate-v1'].map((command) => assert.rejects(
      run(process.execPath, [...entry, command, '--config', file], { timeout: 20_000 }),
      (error: { code: number; stderr: string }) => {
        assert.equal(error.code, 2);
        assert.match(error.stderr, /请先用 1\.2\.0 的程序运行 migrate-v1/, command);
        return true;
      }
    ))
  );
  assert.deepEqual(await readFile(path), was);
  assert.ok(!existsSync(join(data, 'backups')));
});

test('F-56 / C-16 1.1.0 起新加的记录种类只留痕，不改 1.x 算出的数；班次参数带着的默认值不当参数', async () => {
  const before = await d1Entries();
  const seq = before.length;
  const add = (index: number, kind: Entry['kind'], target: Entry['target'], payload: Entry['payload']): Entry => ({
    seq: seq + index,
    at: '2027-03-04T10:30:00+08:00',
    by: '姓名:开发经理乙',
    byName: '开发经理乙',
    roles: ['开发经理'],
    level: 5,
    client: 'web',
    reason: null,
    importId: null,
    baseVersion: seq + index - 1,
    kind, target, payload
  });
  const numbers = (entries: Entry[]) => {
    const { calendar, capacity } = calculate(entries);
    return JSON.stringify([calendar.trains, capacity]);
  };
  const fullTest = {
    fullTestDays: { value: 3, from: 'builtin' },
    fullTestPersonDays: { value: 12000, from: 'builtin' },
    fullTestShares: null,
    devFixPersonDays: null,
    devFixShares: null
  };
  assert.equal(
    numbers([
      ...before,
      add(1, 'train.confirm', { type: 'calendar-year', id: '2027' }, { group: 'test', values: { '27.03': fullTest } }),
      add(2, 'intake.keep', { type: 'person', id: '姓名:开发 5' }, { pool: null }),
    ]),
    numbers(before)
  );
  const defaults = { fullTestDays: { value: 3, from: 'builtin' }, note: null };
  const params = replay([...before, add(1, 'train.param', { type: 'shift', id: '27.04' }, { fullTestDays: 4, defaults })]).trainParams.get(
    '27.04'
  )!;
  assert.equal(params.value.fullTestDays, 4);
  assert.ok(!Object.hasOwn(params.value, 'defaults') && !Object.hasOwn(params.fieldSources, 'defaults'));
});

test('F-54 join.request 的 pool 能读，1.0.0 的记录照旧（6.12 节）', () => {
  const request = (seq: number, id: string, extra: Record<string, unknown>): Entry => ({
    seq,
    at: '2027-03-04T10:00:00+08:00',
    by: '账号:V9',
    byName: '新同事',
    roles: [],
    level: 0,
    client: 'web',
    kind: 'join.request',
    target: { type: 'join', id },
    baseVersion: seq - 1,
    importId: null,
    payload: {
      empNo: [null, `V${seq}`],
      name: [null, `新同事${seq}`],
      roles: [null, ['开发']],
      granted: [null, ['开发']],
      pending: [null, []],
      ...extra
    }
  });
  const state = replay([request(1, 'J-0001', {}), request(2, 'J-0002', { pool: [null, 'P-001'] })]);
  assert.equal(state.joins.get('J-0001')!.pool, undefined);
  assert.equal(state.joins.get('J-0002')!.pool, 'P-001');
});
