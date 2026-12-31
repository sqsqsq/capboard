// 升级和回退的演练，全部用真的程序和真的命令：旧版从 git 里取当时的源码现构建，新版用当前源码构建。
// 1.2.0 → 2.0.0 是平常的升级；第一版 → 1.2.0 的 migrate-v1 → 2.0.0 是两步路。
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

const root = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);
const node = process.execPath;
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const FIRST = '5647862', V120 = '6611017';
const today = '2027-03-04', manager = '开发经理乙';

let workspace, first, v120, next;
/** 1.2.0 建的库，各条测试拷一份用。 */
let original;
const processes = new Set();
// 超时以后 after 先收了进程，测试体还会往下走；收尾以后再要起实例的直接报错，免得起了没人停
let ended = false;

const server = (location) => join(location, 'capboard-server.cjs');
const cli = (location) => join(location, 'capboard.cjs');
const run = (args, cwd = root) => exec(node, args, { cwd, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
const command = (location, operation, config, ...extra) => run([server(location), operation, '--config', config, ...extra], workspace);

async function configure(name, directory, { formal = false, demo = false, day = today } = {}) {
  const config = join(workspace, `${name}.json`);
  await writeFile(config, JSON.stringify({ instance: formal ? '正式' : '体验', server: { host: '127.0.0.1', port: 0 },
    data: { dir: directory }, ...formal ? {} : { clock: { fixedToday: day }, demo } }));
  return config;
}

/** 从那个提交的源码构建。 */
async function build(commit, name) {
  const source = join(workspace, `${name}-source`);
  const target = join(workspace, name);
  const parts = ['src', 'scripts', 'assets', 'test', 'package.json', 'local-prod.json', 'local-trial.json', 'plugins'];
  const archive = await exec('git', ['archive', '--format=zip', commit, ...parts],
    { cwd: root, encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 });
  for (const entry of Object.values((await JSZip.loadAsync(archive.stdout)).files)) {
    const file = resolve(source, entry.name);
    assert.ok(!relative(source, file).startsWith('..'));
    await mkdir(entry.dir ? file : dirname(file), { recursive: true });
    if (!entry.dir) await writeFile(file, await entry.async('nodebuffer'));
  }
  await symlink(resolve(root, 'node_modules'), join(source, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  await run([join(source, 'scripts/build.mjs'), target], source);
  return target;
}

/** 停实例。给了库的：Windows 上 kill 是硬停，WAL 没并回去；再开一次并回去、关掉，同正常停下。 */
async function stop(child, database) {
  if (child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, 'exit');
    child.kill();
    await stopped;
  }
  processes.delete(child);
  if (!database) return;
  const db = new DatabaseSync(database);
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } finally { db.close(); }
}

/** 起 serve，读到“已启动”那一行为止；起不来的返回退出码和 stderr。 */
async function serve(location, config) {
  if (ended) throw new Error('测试已经收尾（多半是超时了），不再起实例');
  const child = spawn(node, [server(location), 'serve', '--config', config], { cwd: workspace, stdio: ['ignore', 'pipe', 'pipe'] });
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
  const call = async (path, method = 'GET', data, person = manager) => {
    const response = await fetch(`${origin}/api/${path}`, { method, body: data && JSON.stringify(data),
      headers: { 'X-Capboard-User': encodeURIComponent(person), ...data ? { 'Content-Type': 'application/json' } : {} } });
    const body = await response.json();
    assert.equal(response.status, 200, `${method} ${path}：${JSON.stringify(body.error)}`);
    return body;
  };
  return { child, origin, lines, call };
}

/** 直接看库。 */
function inspect(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  const all = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
  try {
    return {
      versions: db.prepare('SELECT version FROM schema_version ORDER BY version').all().map((row) => row.version),
      ...db.prepare('SELECT COUNT(*) AS count, MAX(seq) AS seq FROM entries').get(),
      entries: all(`SELECT seq, at, by_id, kind, target_id, payload, reason FROM entries
        WHERE kind NOT IN ('base', 'act') ORDER BY seq`),
      notifications: all('SELECT id, to_id, kind, title, read_at FROM notifications ORDER BY id'),
      frozen: all('SELECT * FROM frozen ORDER BY date'),
      kept: db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'frozen_kept'").get() ? all('SELECT * FROM frozen_kept ORDER BY date') : [],
    };
  } finally { db.close(); }
}
/** 目录里的 .db（只读打开备份看库结构会留下 -wal、-shm，不算）。 */
const databases = async (directory) => (await readdir(directory)).filter((name) => name.endsWith('.db')).sort();
const pathOf = (...parts) => join(workspace, ...parts);

before(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'capboard-upgrade-'));
  next = pathOf('v200');
  [first, v120] = await Promise.all([
    build(FIRST, 'v010'), build(V120, 'v120'), run(['scripts/build.mjs', next, '--tests=runtime,sqlite-store'])
  ]);

  // 1.2.0 建库：演示数据，加一个自己加入还没分组的人、一个存着“排期员”的人（1.2.0 的接口不收，直接写进库），
  // 再用 1.2.0 的接口改两班的日历，引出通知，读掉一条
  const data = pathOf('v120-data');
  const config = await configure('v120', data, { demo: true });
  await command(v120, 'reset-demo', config);
  const database = join(data, 'capboard.db');
  const db = new DatabaseSync(database);
  try {
    const insert = db.prepare(`INSERT INTO entries
      (at, by_id, by_name, roles, level, client, kind, target_type, target_id, base_version, payload, reason)
      VALUES (?, ?, ?, ?, ?, 'web', ?, ?, ?, (SELECT MAX(seq) FROM entries), ?, ?)`);
    const joined = ['2027-03-04T09:12:00+08:00', '账号:V601', '新同事丙', '[]', 0];
    insert.run(...joined, 'join.request', 'join', 'J-0001', JSON.stringify({ empNo: [null, 'V601'], name: [null, '新同事丙'],
      roles: [null, ['开发']], granted: [null, ['开发']], pending: [null, []] }), null);
    insert.run(...joined, 'person.upsert', 'person', 'V601', JSON.stringify({
      id: [null, 'V601'], name: [null, '新同事丙'], empNo: [null, 'V601'], pct: [null, 100], roles: [null, ['开发']]
    }), '加入申请 J-0001 马上生效');
    insert.run('2027-03-04T09:20:00+08:00', '姓名:开发经理乙', manager, '["开发经理","管理员"]', 5, 'person.upsert', 'person', '姓名:开发 6',
      JSON.stringify({ roles: [['开发'], ['开发', '排期员']] }), '第一版留下的角色');
  } finally { db.close(); }
  const old = await serve(v120, config);
  assert.ok(old.call, old.stderr);
  for (const [train, values] of [['27.04', { releaseDate: '2027-04-22', fullTestPersonDays: 50 }], ['27.03', { fullTestPersonDays: 60 }]]) {
    const { dataVersion } = await old.call('v1/overview');
    await old.call(`v1/calendar/trains/${train}`, 'PUT', { baseVersion: dataVersion, ...values, reason: '演练：1.2.0 改日历' });
  }
  const [note] = inspect(database).notifications;
  assert.ok(note, '1.2.0 改日历要引出通知');
  await old.call(`v1/notifications/${note.id}/read`, 'POST', undefined, note.to_id.replace(/^姓名:/, ''));
  await stop(old.child, database);
  original = pathOf('v120.db');
  await copyFile(database, original);
  const made = inspect(original);
  assert.deepEqual(made.versions, [3], '1.2.0 建的是库结构 3');
  assert.ok(made.notifications.some((row) => row.read_at) && made.notifications.some((row) => !row.read_at), '有已读和未读的通知');
}, { timeout: 300_000 });

after(async () => {
  ended = true;
  for (const child of processes) await stop(child);
  if (!workspace) return;
  assert.equal(dirname(resolve(workspace)), resolve(tmpdir()));
  await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** 拷一份 1.2.0 的库，用 2.0.0 启动。 */
async function upgraded(name) {
  const data = pathOf(name);
  await mkdir(data);
  await copyFile(original, join(data, 'capboard.db'));
  const config = await configure(name, data);
  const started = await serve(next, config);
  assert.ok(started.call, started.stderr);
  return { ...started, data, config };
}

test('F-62 / O-16 / H-51 ③ 存量数据升级以后：旧记录看得到，通知不重发，没定的还是没定', { timeout: 60_000 }, async () => {
  const was = inspect(original);
  const now = await upgraded('o16');
  assert.ok(now.lines.some((line) => line.startsWith('已升级库结构 3 → 5，升级前的备份：')), now.lines.join('\n'));
  const audit = await now.call('v2/audit?limit=500');
  assert.equal(audit.upgradedOn, today, '改动记录写得出哪天升级的');
  assert.ok(audit.rows.length > 0 && audit.rows.every((row) => row.old), '升级这件事本身不算一次改动');
  const release = audit.rows.find((row) => row.seq === was.seq - 1).changes.find(({ label }) => label === '发布日');
  assert.deepEqual([release.before, release.after], ['未设置（默认 4 月 23 日）', '4 月 22 日'], '1.2.0 最后改日历的两条照样能看');
  const { state } = await now.call('v2/state');
  assert.ok(!state.people.V601.groupId && !state.people.V601.apart, '自己加入还没分组的，还是没分组');
  assert.deepEqual(state.people['姓名:开发 6'].roles, ['开发'], '取消了的角色本来就没有权限，不带过来');
  assert.ok(Object.values(state.trains).every((train) => !train.confirms?.['2027']), '没确认过的年度还是没确认');
  const shift = (no) => Object.values(state.shifts).find((one) => one.no === no);
  assert.equal(shift('27.04').over.release, '2027-04-22', '改过的发布日照旧');
  await stop(now.child, join(now.data, 'capboard.db'));
  const after = inspect(join(now.data, 'capboard.db'));
  assert.deepEqual(after.notifications, was.notifications, '不补发、不重发，已读未读不变');
  assert.deepEqual([after.count, after.entries], [was.count + 3, was.entries], '旧记录一条不动，只多一条起点，和 2.2.0 两件只做一次的事的记号');
  // 2.2.0 给以前的每一天补上“算哪个组”：最初的那份另存，占用和产能一个数不改
  assert.deepEqual(after.kept, was.frozen.map(({ corrected_by, ...row }) => row));
  assert.ok(was.frozen.length && after.frozen.length === was.frozen.length);
  was.frozen.forEach((row, i) => {
    const { people } = JSON.parse(after.frozen[i].data);
    assert.deepEqual(Object.entries(people).map(([id, p]) => [id, p.cap, p.used]).sort(),
      Object.entries(JSON.parse(row.data).persons).map(([id, p]) => [id, p.cap, p.occ.reduce((n, o) => n + o.pct, 0)]).sort(), row.date);
  });
});

test('F-62 / C-16 升级前后数一样：升级以前预演、升级以后复核，都没有说不出原因的差异', { timeout: 60_000 }, async () => {
  const data = pathOf('c16');
  await mkdir(data);
  const database = join(data, 'capboard.db');
  await copyFile(original, database);
  const config = await configure('c16', data);
  const bytes = await readFile(database);
  const rehearsal = (await command(next, 'upgrade-check', config)).stdout;
  assert.match(rehearsal, /升级核对单（预演，未改动正式库/);
  assert.match(rehearsal, /结论：一致/);
  assert.deepEqual(await readFile(database), bytes, '预演不动正式库');
  assert.deepEqual(await readdir(data), ['capboard.db'], '预演的东西收干净');
  const now = await serve(next, config);
  assert.match((await command(next, 'upgrade-check', config)).stdout, /升级核对单（已升级[\s\S]*结论：一致/);
  await stop(now.child);
});

test('F-62 / O-15 照 10.8 节演练升级和回退', { timeout: 120_000 }, async () => {
  // 1 演练目录：1.2.0 的库，独立端口，不配插件
  const data = pathOf('o15');
  await mkdir(data);
  const database = join(data, 'capboard.db');
  await copyFile(original, database);
  const was = inspect(database);
  const config = await configure('o15', data);
  const trial = await configure('o15-trial', pathOf('o15-trial'), { demo: true });
  // 2 新版 verify：只检查，库结构还是 3
  const verified = (await command(next, 'verify', config, '--trial-config', trial)).stdout;
  assert.match(verified, /库结构版本 3，启动时会升到 5，升级前自动备份/);
  assert.match(verified, /可以更新正式实例/);
  assert.deepEqual(inspect(database).versions, [3]);
  const backups = join(data, 'backups');
  const plain = await databases(backups);
  // 3 新版 serve：多一份升级前的备份
  const once = await serve(next, config);
  const added = (await databases(backups)).filter((name) => !plain.includes(name));
  assert.equal(added.length, 1);
  assert.match(added[0], /^capboard-20270304-\d{6}-升级前-库结构3\.db$/);
  const kept = join(backups, added[0]);
  const printed = once.lines.indexOf(`已升级库结构 3 → 5，升级前的备份：${kept}`);
  assert.ok(printed >= 0 && printed < once.lines.length - 1, once.lines.join('\n'));
  assert.deepEqual(inspect(kept).versions, [3]);
  assert.deepEqual(inspect(database).versions, [3, 4, 5]);
  await stop(once.child, database);
  // 4 再启动一次：不备份、不升级
  const twice = await serve(next, config);
  assert.ok(!twice.lines.some((line) => line.startsWith('已升级')), twice.lines.join('\n'));
  assert.deepEqual(await databases(backups), [...plain, ...added].sort());
  // 5 新写一条
  const { state, version: base } = await twice.call('v2/state');
  const [demand] = Object.values(state.demands);
  await twice.call('v2/act/demand.edit', 'POST', {
    baseVersion: base, payload: { demandId: demand.id, name: demand.name, desc: '升级以后写的' }
  });
  await stop(twice.child, database);
  assert.equal(inspect(database).count, was.count + 4);
  // 6 用 1.2.0 打开：拒绝启动，库不动
  const refused = await serve(v120, config);
  assert.ok(!refused.call, '1.2.0 不能打开库结构 5');
  assert.match(refused.stderr, /数据库是新版本建的，请用新版本，或用升级前的备份恢复/);
  // 7 回退：新库改名保全，用升级前的备份换回来
  for (const suffix of ['-wal', '-shm']) await assert.rejects(readFile(`${database}${suffix}`), { code: 'ENOENT' });
  const preserved = join(data, 'capboard-回退前-库结构5.db');
  await rename(database, preserved);
  await copyFile(kept, database);
  const back = inspect(database);
  assert.deepEqual([back.versions, back.entries, back.notifications], [was.versions, was.entries, was.notifications], '和升级以前一样，第 5 步的写入不在');
  assert.equal(inspect(preserved).count, was.count + 4, '保全的新库里有第 5 步的写入，补录时看');
  const rollback = await serve(v120, await configure('o15-formal', data, { formal: true }));
  assert.ok(rollback.call, rollback.stderr);
  assert.match((await run([cli(v120), 'smoke', '--server', rollback.origin], workspace)).stdout, /只读冒烟通过 4\/4/);
  assert.equal((await rollback.call('v1/overview')).dataVersion, was.seq);
  await stop(rollback.child);
});

test('H-14 / L6 / O-17 从在用的第一版备份：2.0.0 不收，先用 1.2.0 迁移再升级，能看能写；回退到第一版', { timeout: 120_000 }, async () => {
  const source = await configure('first', pathOf('first-data'), { demo: true });
  await command(first, 'reset-demo', source);
  const running = await serve(first, source);
  assert.equal((await running.call('v1/version')).schemaVersion, 1);
  const backup = (await command(first, 'backup', source)).stdout.trim().split(/\r?\n/).at(-1);
  const data = pathOf('two-steps');
  await mkdir(data);
  const database = join(data, 'capboard.db');
  await copyFile(backup, database);
  const bytes = await readFile(database);
  const config = await configure('two-steps', data);
  const trial = await configure('two-steps-trial', pathOf('two-steps-trial'), { demo: true });
  for (const operation of ['selfcheck', 'serve', 'migrate-v1']) {
    await assert.rejects(command(next, operation, config), { stderr: /请先用 1\.2\.0 的程序运行 migrate-v1/ }, operation);
  }
  assert.deepEqual(await readFile(database), bytes, '停下的时候库一个字节不动');
  // 第一步：1.2.0 迁移
  const migrated = (await command(v120, 'migrate-v1', config)).stdout;
  assert.deepEqual(JSON.parse(migrated.slice(migrated.indexOf('\n{') + 1)).differences, []);
  const retained = join(data, (await readdir(data)).find((file) => /^capboard-v1-.*\.db$/.test(file)));
  assert.deepEqual(await readFile(retained), bytes, '第一版的库留着档');
  // 第二步：2.0.0 预演、验证、升级、冒烟
  assert.match((await command(next, 'upgrade-check', config)).stdout, /结论：一致/);
  assert.match((await command(next, 'verify', config, '--trial-config', trial)).stdout, /可以更新正式实例/);
  const now = await serve(next, config);
  assert.ok(now.call, now.stderr);
  assert.match((await run([cli(next), 'smoke', '--server', now.origin, '--as', '版本经理甲'], workspace)).stdout, /冒烟通过/);
  const whole = await now.call('v2/state');
  assert.equal(whole.state.demands['SW-0006'].id, 'SW-0006', '旧编号照旧');
  assert.equal((await now.call('v2/version')).version, version);
  await stop(now.child);
  // 看旧账、回退：留档的那份第一版还能打开
  await mkdir(pathOf('history'));
  await copyFile(retained, pathOf('history', 'capboard.db'));
  const history = await serve(first, await configure('history', pathOf('history')));
  assert.equal((await history.call('v1/items/SW-0003?asOf=2027-03-03')).committedTrain, '27.03');
  await stop(history.child);
  await stop(running.child);
  assert.deepEqual(await readFile(retained), bytes);
});
