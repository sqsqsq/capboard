import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { updateRoleLevels } from '../src/core/role-levels.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import type { MakeBase, NewEntry, NewImport, Start } from '../src/data/store.ts';
import { createClock } from '../src/server/clock.ts';
import { SCHEMA_VERSION, VERSION } from '../src/version.ts';
import { schema2D1 } from './support/d1.ts';

async function temporaryDb(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'capboard-db-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'capboard.db');
}

async function memoryStore(t: TestContext): Promise<SQLiteStore> {
  const store = await SQLiteStore.open(':memory:');
  t.after(() => store.close());
  return store;
}

const entry = (at: string, index = 1): NewEntry => ({
  at,
  by: '姓名:开发经理乙',
  byName: '开发经理乙',
  roles: ['开发经理', '管理员'],
  level: 5,
  client: 'web',
  kind: 'act',
  target: { type: 'demand', id: `D${index}` },
  baseVersion: 0,
  payload: { type: 'demand.create', changes: [] },
  reason: '测试录入',
  effect: null,
});

const batch: NewImport = {
  at: '2027-03-03T18:30:00+08:00',
  by: '系统:初始导入',
  byName: '初始导入',
  client: 'web',
  baseVersion: 0,
  reason: '导入演示数据 D1',
  fileName: 'd1.xlsx',
  fileSize: 100,
  fileSha256: 'test',
  summary: {},
  issues: [],
};

const base = (payload: Record<string, unknown> = { state: {} }): NewEntry => ({
  at: '2027-03-04T10:00:00+08:00',
  by: '系统:建库',
  byName: '系统:建库',
  roles: [],
  level: null,
  client: 'cli',
  kind: 'base',
  target: { type: 'base', id: '2027-03-04' },
  baseVersion: 0,
  payload,
  reason: '建库',
});

// 2.0.0 起建库写库结构 4，原为 3
test('H-07 第一次启动建库，版本为 5，文件库使用 WAL', async (t) => {
  const path = await temporaryDb(t);
  const clock = createClock('2027-03-04', () => new Date('2026-12-03T10:00:00Z'));
  const store = await SQLiteStore.open(path, clock);
  try {
    assert.deepEqual(await store.health(), {
      readable: true,
      writable: true,
      schemaVersion: 5,
      detail: '数据库可读写',
    });
    const probe = new DatabaseSync(path);
    try {
      const names = probe.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all();
      assert.deepEqual(names.map((row) => row.name), ['entries', 'frozen', 'frozen_kept', 'imports', 'notifications', 'prefs', 'schema_version']);
      assert.equal(probe.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal');
      const initial = probe.prepare('SELECT version, applied_at FROM schema_version').all();
      assert.deepEqual(initial.map((row) => [row.version, row.applied_at]), [[5, '2027-03-04T18:00:00+08:00']]);
      assert.ok(probe.prepare('PRAGMA table_info(entries)').all().some((column) => column.name === 'level'));
      assert.ok(probe.prepare('PRAGMA table_info(notifications)').all().some((column) => column.name === 'data'));
    } finally {
      probe.close();
    }
  } finally {
    store.close();
  }
});

test('Y20 2.1 库比程序新时拒绝启动', async (t) => {
  const path = await temporaryDb(t);
  (await SQLiteStore.open(path)).close();
  const probe = new DatabaseSync(path);
  probe.exec("INSERT INTO schema_version VALUES (6, '2027-03-04T08:00:00+08:00', '9.0.0')");
  probe.close();
  await assert.rejects(SQLiteStore.open(path), /数据库是新版本建的/);
});

test('H-07 第二版拒绝打开第一版库，库文件保持原样', async (t) => {
  const path = await temporaryDb(t);
  const probe = new DatabaseSync(path);
  probe.exec('CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)');
  probe.exec("INSERT INTO schema_version VALUES (1, '2027-03-04T08:00:00+08:00', '0.1.0')");
  probe.close();
  const before = await readFile(path);
  await assert.rejects(SQLiteStore.open(path), /这是第一版的库：请先用 1\.2\.0 的程序运行 migrate-v1，再升级到 2\.0\.0/);
  assert.deepEqual(await readFile(path), before);
});

test('2.1 库文件损坏时拒绝启动并提示从备份恢复', async (t) => {
  const path = await temporaryDb(t);
  await writeFile(path, 'corrupted'.repeat(100));
  await assert.rejects(SQLiteStore.open(path), /数据库完整性检查失败，请从备份恢复/);
});

// 1.1.0 起：版本 0 的库拒绝启动（D-182 补定 ⑥），改用 1.0.0 建的库结构 2 的库；升级前的备份单独命名
test('2.1 库结构升级前备份原版本', async (t) => {
  const path = await temporaryDb(t);
  await schema2D1(path);
  const clock = createClock('2027-03-04', () => new Date('2026-12-03T10:00:00Z'));
  const store = await SQLiteStore.open(path, clock);
  try {
    assert.equal((await store.health()).schemaVersion, 5);
    const copy = new DatabaseSync(join(dirname(path), 'backups/capboard-20270304-180000-升级前-库结构2.db'), { readOnly: true });
    try {
      assert.equal(copy.prepare('SELECT max(version) AS version FROM schema_version').get()?.version, 2);
    } finally {
      copy.close();
    }
  } finally {
    store.close();
  }
});

test('F-62 版本 0 的库拒绝启动（D-182 补定 ⑥）', async (t) => {
  const path = await temporaryDb(t);
  const probe = new DatabaseSync(path);
  probe.exec('CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)');
  probe.exec("INSERT INTO schema_version VALUES (0, '2027-03-04T08:00:00+08:00', '0.0.0')");
  probe.close();
  const before = await readFile(path);
  await assert.rejects(SQLiteStore.open(path), /^Error: 数据库缺少库结构版本，请从备份恢复$/);
  assert.deepEqual(await readFile(path), before);
  assert.deepEqual(await readdir(dirname(path)), ['capboard.db']);
});

const dump = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return {
      versions: db.prepare('SELECT version, app_version FROM schema_version ORDER BY version').all().map(
        (row) => [row.version, row.app_version]
      ),
      entries: db.prepare('SELECT * FROM entries ORDER BY seq').all(),
    };
  } finally {
    db.close();
  }
};

test('F-62 / O-12 建库时在同一个事务里写好起点；再打开不再算', async (t) => {
  const path = await temporaryDb(t);
  const clock = createClock('2027-03-04', () => new Date('2026-12-17T02:00:00Z'));
  let called = 0;
  const make: MakeBase = ({ entries }) => {
    called++;
    assert.deepEqual(entries, []);
    return { base: base({ state: { seq: 7 } }) };
  };
  const store = await SQLiteStore.open(path, clock, { base: make });
  assert.deepEqual((await store.listEntries()).map(({ seq, kind, payload }) => [seq, kind, payload]), [[1, 'base', { state: { seq: 7 } }]]);
  assert.equal(store.upgrade, undefined);
  store.close();
  (await SQLiteStore.open(path, clock, { base: make })).close();
  assert.equal(called, 1);
  assert.deepEqual(dump(path).versions, [[5, VERSION]]);
  assert.equal(SCHEMA_VERSION, 5);
});

test('Y19 F-62 / O-13 库结构 2 一次升到 5：先备份，旧记录一条不动，起点接在后面', async (t) => {
  const path = await temporaryDb(t);
  await schema2D1(path, updateRoleLevels({ 测试: 3 }));
  const before = dump(path);
  assert.deepEqual(before.versions, [[2, '1.0.0']]);
  const clock = createClock('2027-03-04', () => new Date('2026-12-17T02:00:00Z'));
  const backups = join(dirname(path), 'backups');
  const copy = join(backups, 'capboard-20270304-100000-升级前-库结构2.db');
  let given = 0;
  const first = await SQLiteStore.open(path, clock, {
    base: ({ entries }) => {
      given = entries.length;
      return { base: base() };
    }
  });
  try {
    assert.deepEqual(first.upgrade, { from: 2, backup: copy });
    assert.equal(given, before.entries.length, '算起点时拿到全部旧记录');
    assert.deepEqual((await first.schemaHistory()).map(({ version }) => version), [2, 3, 4, 5]);
  } finally {
    first.close();
  }
  const after = dump(path);
  assert.deepEqual(after.entries.slice(0, -1), before.entries);
  assert.equal(after.entries.at(-1)!.kind, 'base');
  assert.deepEqual(dump(copy), before);
  const second = await SQLiteStore.open(path, createClock('2027-03-05'), { base: () => { throw new Error('不该再算'); } });
  try {
    assert.equal(second.upgrade, undefined);
  } finally {
    second.close();
  }
  assert.deepEqual((await readdir(backups)).filter((name) => name.endsWith('.db')), ['capboard-20270304-100000-升级前-库结构2.db']);
  assert.deepEqual(dump(path), after);
});

test('F-62 / O-13 起点算不出来：整个退回，库还是原来的样子，旧程序照样能打开', async (t) => {
  const path = await temporaryDb(t);
  await schema2D1(path);
  const before = dump(path);
  await assert.rejects(SQLiteStore.open(path, createClock('2027-03-04'), { base: () => { throw new Error('这条需求没有地方放'); } }), /这条需求没有地方放/);
  assert.deepEqual(dump(path), before);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.ok(!db.prepare('PRAGMA table_info(notifications)').all().some((column) => column.name === 'data'));
  } finally {
    db.close();
  }
});

test('2.2 各内存库相互独立', async (t) => {
  const first = await memoryStore(t);
  const second = await memoryStore(t);
  await first.commit({ entries: [entry('2027-03-04T10:00:00+08:00')] });
  assert.equal(await first.currentVersion(), 1);
  assert.equal(await second.currentVersion(), 0);
});

test('1.3 / A-07 改变时钟后，录入记录日期变更，手工录入没有批次号和行号', async (t) => {
  const store = await memoryStore(t);
  let instant = new Date('2027-03-04T02:00:00Z');
  const clock = createClock(undefined, () => instant);
  const first = entry(clock.now());
  await store.commit({ entries: [first] });
  instant = new Date('2027-03-05T02:00:00Z');
  await store.commit({ entries: [entry(clock.now(), 2)] });
  assert.deepEqual(await store.listEntries({ untilTime: '2027-03-04T23:59:59+08:00' }), [
    { ...first, seq: 1, importId: null, importRow: null },
  ]);
  const [second] = await store.listEntries({ afterSeq: 1 });
  assert.equal(second.at, '2027-03-05T10:00:00+08:00');
  assert.equal(second.seq, 2);
});

test('2.3 导入中途第 20 条出错，整批回滚', async (t) => {
  const store = await memoryStore(t);
  const entries = Array.from({ length: 34 }, (_, i) => ({
    ...entry(batch.at, i + 1),
    importRow: `事务!${i + 2}`,
  }));
  entries[19].target.id = null as unknown as string;
  await assert.rejects(store.commit({ entries, batch }), /NOT NULL constraint failed/);
  assert.equal(await store.currentVersion(), 0);
  assert.deepEqual(await store.listEntries(), []);
  assert.deepEqual(await store.listImports(), []);
});

test('2.5 录入 34 条时按条分配 seq，零变更批次保留但版本不增长', async (t) => {
  const store = await memoryStore(t);
  const entries = Array.from({ length: 34 }, (_, i) => ({
    ...entry(batch.at, i + 1),
    importRow: `事务!${i + 2}`,
  }));
  const first = await store.commit({ entries, batch });
  assert.deepEqual(first.entries.map((e) => e.seq), Array.from({ length: 34 }, (_, i) => i + 1));
  assert.ok(first.entries.every((e) => e.importId === 1 && e.effect === null));
  const second = await store.commit({ batch: { ...batch, baseVersion: 34 } });
  assert.equal(second.importId, 2);
  assert.equal(await store.currentVersion(), 34);
  assert.deepEqual((await store.listImports()).map((b) => [b.id, b.firstSeq, b.lastSeq]), [[1, 1, 34], [2, null, null]]);
});

test('A-19 记录、通知、冻结在一个事务里：有一样写不进去，就都没有', async (t) => {
  const store = await memoryStore(t);
  const notice = { at: '2027-03-04T10:00:00+08:00', toId: 'p1', kind: 'task.assign', title: '新任务', body: '新任务', link: '/#/mine' };
  const day = { data: { v: 2, people: {}, groups: {} }, dataVersion: 1, frozenAt: '2027-03-04T10:00:00+08:00' };
  await assert.rejects(
    store.commit({
      entries: [entry('2027-03-04T10:00:00+08:00')],
      frozen: [['2027-03-03', day]],
      notices: [notice, { ...notice, toId: null as unknown as string }]
    }),
    /NOT NULL constraint failed/
  );
  assert.deepEqual([await store.listEntries(), await store.listNotifications('p1'), await store.listFrozen('')], [[], [], []]);
  await store.commit({ entries: [entry('2027-03-04T10:00:00+08:00')], frozen: [['2027-03-03', day]], notices: [notice] });
  assert.equal((await store.listNotifications('p1'))[0].seq, 1, '通知记着是哪条记录引起的');
  assert.equal((await store.listFrozen('')).length, 1);
});

test('A-04 过了的日子只冻结一次；更正才换那一天的，并记下是哪条改的', async (t) => {
  const path = await temporaryDb(t);
  const store = await SQLiteStore.open(path);
  const day = (used: number) => ({ data: { used }, dataVersion: 1, frozenAt: '2027-03-04T00:00:00+08:00' });
  await store.commit({ frozen: [['2027-03-02', day(1)], ['2027-03-03', day(2)]] });
  await store.commit({ frozen: [['2027-03-02', day(9)]] });
  assert.deepEqual((await store.listFrozen('2027-03-02')).map(({ data }) => data), [{ used: 1 }, { used: 2 }]);
  await store.commit({ entries: [entry('2027-03-04T10:00:00+08:00')], frozen: [['2027-03-02', { ...day(5), corrected: true }]] });
  assert.deepEqual((await store.listFrozen('2027-03-02')).map(({ data }) => data), [{ used: 5 }, { used: 2 }]);
  store.close();
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.deepEqual(db.prepare('SELECT corrected_by FROM frozen ORDER BY date').all().map((row) => row.corrected_by), [1, null]);
  } finally {
    db.close();
  }
});

test('通知：原样存取，标已读只动自己的', async (t) => {
  const store = await memoryStore(t);
  const data = { id: 'M1', to: 'p1', on: '2027-03-04', by: null, text: '新任务', link: null, read: false };
  const notice = { at: '2027-03-04T10:00:00+08:00', kind: 'task.assign', title: '新任务', body: '新任务', link: '/#/mine' };
  await store.commit({ notices: [{ ...notice, toId: 'p1', data }, { ...notice, toId: 'p1' }, { ...notice, toId: 'p2' }] });
  assert.deepEqual((await store.listNotifications('p1')).map(({ id, data: one }) => [id, one]), [[2, null], [1, data]]);
  await store.markRead('p1', [1, 3]);
  assert.deepEqual((await store.listNotifications('p1')).map(({ readAt }) => !!readAt), [false, true]);
  assert.equal((await store.listNotifications('p2'))[0].readAt, null);
  await store.markRead('p1');
  assert.ok((await store.listNotifications('p1')).every(({ readAt }) => readAt));
  assert.deepEqual(
    [await store.hasNotification('task.assign', '/#/mine'), await store.hasNotification('task.assign', '/#/home')],
    [true, false]
  );
});

test('O-04 体验实例重来：清空以后只剩新的起点', async (t) => {
  const store = await memoryStore(t);
  await store.commit({ entries: [entry('2027-03-04T10:00:00+08:00')] });
  const start: Start = {
    base: base(),
    notices: [
      { at: '2027-03-04T10:00:00+08:00', toId: 'p1', kind: 'demo', title: '一', body: '一', link: '', readAt: '2027-03-04T10:00:00+08:00' }
    ]
  };
  await store.reset(start);
  assert.deepEqual((await store.listEntries()).map(({ kind }) => kind), ['base']);
  assert.ok((await store.listNotifications('p1'))[0].readAt);
});
