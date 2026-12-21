// 1.0.0 → 1.1.0 的存量升级（tasks 12.2）和 10.8 节的升级回退演练（tasks 12.4）。
// 1.0.0 用 v1.0.0 那个提交（b1738ce）的源码现构建，同 rehearsal.test.mjs 的做法；1.1.0 用当前源码构建。
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import { cardFoot } from '../src/web/home-view.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);
const node = process.execPath;
// verify 要把内嵌的自动化测试全跑一遍，和别的测试并行时一两分钟，留足余量（2026-12-18 查 verify 偶发卡住）
const run = (args, cwd = root) => exec(node, args, { cwd, encoding: 'utf8', timeout: 240_000 });
const today = '2027-03-04';
const manager = '开发经理乙';

let workspace;
let old;
let next;
/** 1.0.0 建的库（升级前的原件，测试各拷一份用）和 1.0.0 当时算出的东西。 */
let original;
let before100;
const processes = new Set();

const server = (location) => join(location, 'capboard-server.cjs');
const cli = (location) => join(location, 'capboard.cjs');

async function configure(name, directory, { formal = false, demo = false } = {}) {
  const config = join(workspace, `${name}.json`);
  await writeFile(config, JSON.stringify({ instance: formal ? '正式' : '体验', server: { host: '127.0.0.1', port: 0 },
    data: { dir: directory }, ...(formal ? {} : { clock: { fixedToday: today }, demo }) }));
  return config;
}
const command = (packageDir, operation, config, ...extra) => run([server(packageDir), operation, '--config', config, ...extra], workspace);

/** 停实例。给了库的：Windows 上 kill 是硬停，WAL 没并回去；再开一次库并回去、关掉，同正常停下（10.5 节：正常停下没有 -wal、-shm）。 */
async function stop(child, database) {
  if (child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, 'exit');
    child.kill();
    await stopped;
  }
  processes.delete(child);
  if (database) {
    const db = new DatabaseSync(database);
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } finally { db.close(); }
  }
}

/** 起 serve，读到“已启动”那一行为止（升级时“已升级……”在它前面，不能只取第一行）；起不来的返回退出码和 stderr。 */
async function serve(packageDir, config) {
  const child = spawn(node, [server(packageDir), 'serve', '--config', config], { cwd: workspace, stdio: ['ignore', 'pipe', 'pipe'] });
  processes.add(child);
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const lines = [];
  const reader = createInterface({ input: child.stdout });
  const started = await new Promise((done) => {
    reader.on('line', (line) => { lines.push(line); if (line.startsWith('已启动')) done(true); });
    child.once('exit', () => done(false));
  });
  reader.close();
  if (!started) {
    processes.delete(child);
    return { lines, stderr, code: child.exitCode };
  }
  const origin = /http:\/\/127\.0\.0\.1:\d+$/.exec(lines.at(-1))?.[0];
  assert.ok(origin, lines.join('\n'));
  const call = async (pathname, method = 'GET', data, person = manager) => {
    const response = await fetch(`${origin}/api/v1${pathname}`, { method, body: data && JSON.stringify(data),
      headers: { 'X-Capboard-User': encodeURIComponent(person), ...(data ? { 'Content-Type': 'application/json' } : {}) } });
    const body = await response.json();
    assert.equal(response.status, 200, `${method} ${pathname}：${JSON.stringify(body.error)}`);
    return body;
  };
  return { child, origin, lines, call };
}

/** 目录里的 .db（只读打开备份看库结构会留下 -wal、-shm，不算）。 */
const databases = async (directory) => (await readdir(directory)).filter((name) => name.endsWith('.db')).sort();

/** 直接看库：schema_version、录入记录条数和最大 seq、rolelevel.set 条数、通知表。 */
function inspect(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return {
      versions: db.prepare('SELECT version FROM schema_version ORDER BY version').all().map(({ version }) => version),
      ...db.prepare('SELECT COUNT(*) AS count, MAX(seq) AS maxSeq FROM entries').get(),
      roleLevelSets: db.prepare("SELECT COUNT(*) AS n FROM entries WHERE kind = 'rolelevel.set'").get().n,
      notifications: db.prepare('SELECT id, to_id, kind, title, read_at FROM notifications ORDER BY id').all().map((row) => ({ ...row })),
    };
  } finally { db.close(); }
}

/** 比较升级前后的同一个接口：1.0.0 返回的每个字段 1.1.0 都有、值一样（/api/v1 只加不改）；数据版本号、最后写入时间不比。 */
function same(before, now, path) {
  if (before !== null && typeof before === 'object') {
    assert.ok(now !== null && typeof now === 'object', `${path}：升级以后没有了`);
    if (Array.isArray(before)) assert.equal(now.length, before.length, `${path} 的条数`);
    for (const [key, value] of Object.entries(before)) if (!['dataVersion', 'lastWriteAt'].includes(key)) same(value, now[key], `${path}.${key}`);
  } else assert.deepEqual(now, before, path);
}

const compared = ['/capacity', '/overview', '/board?types=需求,专项,穿刺', '/calendar', '/pool', '/role-levels'];

before(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'capboard-upgrade-'));
  const source = join(workspace, 'v100-source');
  old = join(workspace, 'v100');
  next = join(workspace, 'v110');
  const archive = await exec('git', ['archive', '--format=zip', 'b1738ce', 'src', 'scripts', 'assets', 'test', 'package.json',
    'local-prod.json', 'local-trial.json', 'plugins'], { cwd: root, encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 });
  const zip = await JSZip.loadAsync(archive.stdout);
  for (const entry of Object.values(zip.files)) {
    const file = resolve(source, entry.name);
    assert.ok(!relative(source, file).startsWith('..'));
    if (entry.dir) await mkdir(file, { recursive: true });
    else {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, await entry.async('nodebuffer'));
    }
  }
  await symlink(resolve(root, 'node_modules'), join(source, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  await Promise.all([run([join(source, 'scripts/build.mjs'), old], source), run(['scripts/build.mjs', next])]);

  // 1.0.0 建库：D1，加一个自己加入还不占池的人、一个存着“排期员”的人（1.0.0 选人模式没有加入，接口也不收“排期员”，直接写进库，
  // 写法同 1.0.0 的 POST /join 和 person.upsert），再用 1.0.0 改两班的日历（覆盖值，引出通知），读掉一条通知
  const data = join(workspace, 'v100-data');
  const config = await configure('v100', data, { demo: true });
  await command(old, 'reset-demo', config);
  const db = new DatabaseSync(join(data, 'capboard.db'));
  try {
    const insert = db.prepare(`INSERT INTO entries (at, by_id, by_name, roles, level, client, kind, target_type, target_id, base_version, payload, reason)
      VALUES (?, ?, ?, ?, ?, 'web', ?, ?, ?, (SELECT MAX(seq) FROM entries), ?, ?)`);
    const joined = ['2027-03-04T09:12:00+08:00', '账号:V601', '新同事丙', '[]', 0];
    insert.run(...joined, 'join.request', 'join', 'J-0001', JSON.stringify({ empNo: [null, 'V601'], name: [null, '新同事丙'],
      roles: [null, ['开发']], granted: [null, ['开发']], pending: [null, []] }), null);
    insert.run(...joined, 'person.upsert', 'person', 'V601', JSON.stringify({ id: [null, 'V601'], name: [null, '新同事丙'], empNo: [null, 'V601'],
      pct: [null, 100], roles: [null, ['开发']] }), '加入申请 J-0001 马上生效');
    insert.run('2027-03-04T09:20:00+08:00', '姓名:开发经理乙', manager, '["开发经理","管理员"]', 5, 'person.upsert', 'person', '姓名:开发 6',
      JSON.stringify({ roles: [['开发'], ['开发', '排期员']] }), '第一版留下的角色');
  } finally { db.close(); }
  const v100 = await serve(old, config);
  for (const [train, values] of [['27.04', { releaseDate: '2027-04-22', fullTestPersonDays: 50 }], ['27.03', { fullTestPersonDays: 60 }]]) {
    const { dataVersion } = await v100.call('/overview');
    await v100.call(`/calendar/trains/${train}`, 'PUT', { baseVersion: dataVersion, ...values, reason: '演练：1.0.0 改日历' });
  }
  const [first] = inspect(join(data, 'capboard.db')).notifications;
  assert.ok(first, '1.0.0 改日历要引出通知');
  await v100.call(`/notifications/${first.id}/read`, 'POST', undefined, first.to_id.replace(/^姓名:/, ''));
  before100 = Object.fromEntries(await Promise.all(compared.map(async (path) => [path, await v100.call(path)])));
  await stop(v100.child, join(data, 'capboard.db'));
  original = join(workspace, 'v100.db');
  await copyFile(join(data, 'capboard.db'), original);
  const made = inspect(original);
  assert.deepEqual(made.versions, [2], '1.0.0 建的是库结构 2');
  assert.ok(made.notifications.length >= 2 && made.notifications.some((row) => row.read_at) && made.notifications.some((row) => !row.read_at),
    `有已读和未读的通知：${JSON.stringify(made.notifications)}`);
}, { timeout: 180_000 });

after(async () => {
  for (const child of processes) await stop(child);
  if (!workspace) return;
  assert.equal(dirname(resolve(workspace)), resolve(tmpdir()));
  await rm(workspace, { recursive: true, force: true });
});

/** 拷一份 1.0.0 的库到新目录，用 1.1.0 启动（体验实例，今天同建库时）。 */
async function upgraded(name) {
  const data = join(workspace, name);
  await mkdir(data);
  await copyFile(original, join(data, 'capboard.db'));
  const config = await configure(name, data);
  const started = await serve(next, config);
  assert.ok(started.call, started.stderr);
  return { ...started, data, config };
}

test('F-62 / O-16 / H-51 ③ 存量数据升级以后', { timeout: 60_000 }, async () => {
  const was = inspect(original);
  const v110 = await upgraded('o16');
  assert.ok(v110.lines.some((line) => line.startsWith('已升级库结构 2 → 3，升级前的备份：')), v110.lines.join('\n'));
  // 日历两组都“未确认”
  const calendar = await v110.call('/calendar');
  assert.deepEqual(calendar.confirmations.filter(({ year }) => year === 2027).map(({ group, status }) => [group, status]),
    [['plan', '未确认'], ['test', '未确认']]);
  // 改动记录：有一行“{日子} 升级到 1.1.0”；1.0.0 的老记录照样能看
  const audit = await v110.call('/audit');
  const index = audit.rows.findIndex((row) => row.kind === 'upgrade');
  assert.ok(index >= 0, '有升级分隔行');
  assert.match(audit.rows[index].text, /^3 月 4 日 升级到 1\.1\.0。再往前是 1\.0\.0 的记录/);
  // 分隔行按时间插：体验实例的钟只固定日子、时分取本机时间，D1 的演示记录写在 9:00～9:30，分隔行落在哪一行随跑测试的时刻变，这里不断言位置
  assert.ok(audit.rows.some((row) => row.kind === 'train.param' && row.seq === was.maxSeq), '1.0.0 最后那条改日历的记录照样能看');
  // H-51 ③：1.0.0 改发布日的那条写“没指定 → ……”，不倒推当时的默认值
  const release = audit.rows.find(({ seq }) => seq === was.maxSeq - 1).changes.find(({ field }) => field === 'releaseDate');
  assert.match(release.text, /^发布日：没指定 → /);
  assert.equal(release.default, undefined);
  // 补出一条待纳入，不发通知；通知表条数不变、已读的照旧已读
  const { intakes } = await v110.call('/intake');
  assert.deepEqual(intakes.map(({ person, pool }) => [person.id, pool]), [['V601', null]]);
  // “排期员”只读标出，不删
  const { people } = await v110.call('/pool');
  assert.deepEqual(people.find(({ id }) => id === '姓名:开发 6').unknownRoles, ['排期员']);
  assert.deepEqual(people.find(({ id }) => id === '姓名:开发 6').roles, ['开发', '排期员']);
  // 首页卡脚：网页拿 GET /calendar、GET /capacity 的当前班次、GET /readiness 的 upgradedAt 调 cardFoot（index.tsx 的 V2TrainCard）
  const readiness = await v110.call('/readiness');
  assert.ok(readiness.upgradedAt);
  const { windows } = await v110.call('/capacity');
  assert.equal(cardFoot(calendar, today, windows[0].train, readiness.upgradedAt), '从 1.0.0 升级来的：日历的数没变，只是都标成未确认，升级前后算出的可安排人手一样。');
  await stop(v110.child, join(v110.data, 'capboard.db'));
  const now = inspect(join(v110.data, 'capboard.db'));
  assert.deepEqual(now.notifications, was.notifications, '不补发、不重发通知，已读未读不变');
  assert.deepEqual([now.count, now.maxSeq], [was.count, was.maxSeq], '升级不写录入记录');
});

test('F-62 / C-16 升级前后数一样', { timeout: 60_000 }, async () => {
  const v110 = await upgraded('c16');
  for (const path of compared) same(before100[path], await v110.call(path), path);
  // 1.0.0 改的覆盖值、导入的全量测试人天照旧生效
  const calendar = await v110.call('/calendar');
  const train = (id) => calendar.trains.find(({ train }) => train === id);
  assert.equal(train('27.04').release, '2027-04-22');
  assert.equal(train('27.03').params.fullTestPersonDays, 60);
  assert.match(train('27.05').sources.fullTestPersonDays.importRow, /^班次参数!/);
  await stop(v110.child);
});

test('F-62 / O-15 照 10.8 节演练升级和回退', { timeout: 400_000 }, async () => {
  // 1 演练目录：1.0.0 的库，独立端口，不配插件
  const data = join(workspace, 'o15');
  await mkdir(data);
  const database = join(data, 'capboard.db');
  await copyFile(original, database);
  const was = inspect(database);
  assert.deepEqual(was.versions, [2]);
  const config = await configure('o15', data);
  const trial = await configure('o15-trial', join(workspace, 'o15-trial'), { demo: true });
  // 2 新版 verify：只检查，库结构还是 2
  const verified = (await command(next, 'verify', config, '--trial-config', trial)).stdout;
  assert.match(verified, /库结构版本 2，启动时会升到 3，升级前自动备份/);
  assert.match(verified, /可以更新正式实例/);
  assert.deepEqual(inspect(database).versions, [2]);
  const backups = join(data, 'backups');
  const plain = await databases(backups);
  // 3 新版 serve：多一份升级前的备份；2、3 两行；条数、最大 seq、对应表、各人等级不变，没有“系统:建库”
  const first = await serve(next, config);
  const upgrade = (await databases(backups)).filter((name) => !plain.includes(name));
  assert.equal(upgrade.length, 1);
  assert.match(upgrade[0], /^capboard-20270304-\d{6}-升级前-库结构2\.db$/);
  const kept = join(backups, upgrade[0]);
  const printed = first.lines.indexOf(`已升级库结构 2 → 3，升级前的备份：${kept}`);
  assert.ok(printed >= 0 && printed < first.lines.length - 1, first.lines.join('\n'));
  assert.deepEqual(inspect(kept).versions, [2]);
  const upgraded = inspect(database);
  assert.deepEqual(upgraded.versions, [2, 3]);
  assert.deepEqual([upgraded.count, upgraded.maxSeq, upgraded.roleLevelSets], [was.count, was.maxSeq, was.roleLevelSets]);
  // 各人的等级由角色和对应表定：两样都和 1.0.0 一样（1.0.0 的 /pool 没有 level 字段）
  same(before100['/role-levels'], await first.call('/role-levels'), '/role-levels');
  const pool = await first.call('/pool');
  same(before100['/pool'], pool, '/pool');
  const levels = (people) => people.map(({ id, level }) => [id, level]);
  await stop(first.child, database);
  // 4 再启动一次：不备份、不升级，条数不变
  const second = await serve(next, config);
  assert.ok(!second.lines.some((line) => line.startsWith('已升级')), second.lines.join('\n'));
  assert.deepEqual(await databases(backups), [...plain, ...upgrade].sort());
  assert.equal(inspect(database).count, was.count);
  assert.deepEqual(levels((await second.call('/pool')).people), levels(pool.people));
  // 5 新写一条：确认 2027 年度的发布计划
  const confirmed = await second.call('/calendar/confirm', 'POST', { year: 2027, group: 'plan', baseVersion: (await second.call('/overview')).dataVersion });
  assert.equal(confirmed.dataVersion, was.maxSeq + 1);
  await stop(second.child, database);
  // 库结构比程序新的拒绝（同 1.0.0 打开库结构 3：再插一行更高的版本，1.1.0 也拒绝）
  const newer = join(workspace, 'o15-newer');
  await mkdir(newer);
  await copyFile(database, join(newer, 'capboard.db'));
  const db = new DatabaseSync(join(newer, 'capboard.db'));
  try { db.exec("INSERT INTO schema_version VALUES (4, '2027-03-04T08:00:00+08:00', '9.0.0')"); } finally { db.close(); }
  const refusedNewer = await serve(next, await configure('o15-newer', newer));
  assert.ok(!refusedNewer.call);
  assert.match(refusedNewer.stderr, /数据库是新版本建的，请用新版本，或用升级前的备份恢复/);
  // 6 用 1.0.0 打开演练库：拒绝启动
  const refused = await serve(old, config);
  assert.ok(!refused.call, '1.0.0 不能打开库结构 3');
  assert.match(refused.stderr, /数据库是新版本建的，请用新版本，或用升级前的备份恢复/);
  // 7 回退第 2～3 步：新库改名保全，用升级前的备份换回来
  for (const suffix of ['-wal', '-shm']) await assert.rejects(readFile(`${database}${suffix}`), { code: 'ENOENT' });
  const preserved = join(data, `capboard-20270304-${Date.now()}-回退前-库结构3.db`);
  await assert.rejects(readFile(preserved), { code: 'ENOENT' });
  await rename(database, preserved);
  await assert.rejects(readFile(database), { code: 'ENOENT' });
  await copyFile(kept, database);
  const restored = inspect(database);
  assert.deepEqual(restored.versions, [2]);
  assert.deepEqual([restored.count, restored.maxSeq], [was.count, was.maxSeq], '第 5 步的写入不在');
  assert.equal(inspect(preserved).maxSeq, was.maxSeq + 1, '保全的新库里有第 5 步的写入，补录时看');
  // 回退第 4～5 步：1.0.0 启动，只读冒烟；原来的记录、等级都在
  const rollback = await serve(old, await configure('o15-formal', data, { formal: true }));
  assert.ok(rollback.call, rollback.stderr);
  assert.match((await run([cli(old), 'smoke', '--server', rollback.origin], workspace)).stdout, /只读冒烟通过 4\/4/);
  assert.equal((await rollback.call('/overview')).dataVersion, was.maxSeq);
  // 正式实例的今天是本机日子，asOf 不比
  const { asOf, ...roleLevels } = before100['/role-levels'];
  same(roleLevels, await rollback.call('/role-levels'), '/role-levels');
  await stop(rollback.child);
});
