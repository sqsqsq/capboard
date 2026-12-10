import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import type { NewEntry, NewImport } from '../src/data/store.ts';
import { createClock } from '../src/server/clock.ts';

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
  at, by: '姓名:开发经理乙', byName: '开发经理乙', roles: ['开发经理', '管理员'], level: 5,
  client: 'web', kind: 'item.create', target: { type: 'item', id: `SW-${String(index).padStart(4, '0')}` },
  baseVersion: 0, payload: { name: [null, '需求 B'] }, reason: '测试录入', effect: { trains: [] },
});

const batch: NewImport = {
  at: '2027-03-03T18:30:00+08:00',
  by: '系统:初始导入', byName: '初始导入', client: 'web', baseVersion: 0, reason: '导入演示数据 D1',
  fileName: 'd1.xlsx', fileSize: 100, fileSha256: 'test', summary: {}, issues: [],
};

test('H-07 第一次启动建库，版本为 2，文件库使用 WAL', async (t) => {
  const path = await temporaryDb(t);
  const clock = createClock('2027-03-04', () => new Date('2026-12-03T10:00:00Z'));
  const store = await SQLiteStore.open(path, clock);
  try {
    assert.deepEqual(await store.health(), {
      readable: true, writable: true, schemaVersion: 2, detail: '数据库可读写',
    });
    const probe = new DatabaseSync(path);
    try {
      const names = probe.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all();
      assert.deepEqual(names.map((row) => row.name), ['entries', 'frozen', 'imports', 'notifications', 'schema_version']);
      assert.equal(probe.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal');
      const initial = probe.prepare('SELECT version, applied_at FROM schema_version').all();
      assert.deepEqual(initial.map((row) => [row.version, row.applied_at]), [[2, '2027-03-04T18:00:00+08:00']]);
      assert.ok(probe.prepare('PRAGMA table_info(entries)').all().some((column) => column.name === 'level'));
    } finally {
      probe.close();
    }
  } finally {
    store.close();
  }
});

test('2.1 库比程序新时拒绝启动', async (t) => {
  const path = await temporaryDb(t);
  (await SQLiteStore.open(path)).close();
  const probe = new DatabaseSync(path);
  probe.exec("INSERT INTO schema_version VALUES (3, '2027-03-04T08:00:00+08:00', '3.0.0')");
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
  await assert.rejects(SQLiteStore.open(path), /这是第一版的库，请先跑 migrate-v1/);
  assert.deepEqual(await readFile(path), before);
});

test('2.1 库文件损坏时拒绝启动并提示从备份恢复', async (t) => {
  const path = await temporaryDb(t);
  await writeFile(path, 'corrupted'.repeat(100));
  await assert.rejects(SQLiteStore.open(path), /数据库完整性检查失败，请从备份恢复/);
});

test('2.1 库结构升级前备份原版本', async (t) => {
  const path = await temporaryDb(t);
  const probe = new DatabaseSync(path);
  probe.exec('CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)');
  probe.exec("INSERT INTO schema_version VALUES (0, '2027-03-04T08:00:00+08:00', '0.0.0')");
  probe.close();
  const clock = createClock('2027-03-04', () => new Date('2026-12-03T10:00:00Z'));
  const store = await SQLiteStore.open(path, clock);
  try {
    assert.equal((await store.health()).schemaVersion, 2);
    const copy = new DatabaseSync(join(dirname(path), 'backups/capboard-20270304-180000.db'), { readOnly: true });
    try {
      assert.equal(copy.prepare('SELECT max(version) AS version FROM schema_version').get()?.version, 0);
    } finally {
      copy.close();
    }
  } finally {
    store.close();
  }
});

test('2.2 各内存库相互独立', async (t) => {
  const first = await memoryStore(t);
  const second = await memoryStore(t);
  await first.appendEntries([entry('2027-03-04T10:00:00+08:00')]);
  assert.equal(await first.currentVersion(), 1);
  assert.equal(await second.currentVersion(), 0);
});

test('1.3 / A-07 改变时钟后，录入记录日期变更，手工录入没有批次号和行号', async (t) => {
  const store = await memoryStore(t);
  let instant = new Date('2027-03-04T02:00:00Z');
  const clock = createClock(undefined, () => instant);
  const first = entry(clock.now());
  await store.appendEntries([first]);
  instant = new Date('2027-03-05T02:00:00Z');
  await store.appendEntries([entry(clock.now(), 2)]);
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
    ...entry(batch.at, i + 1), importRow: `事务!${i + 2}`,
  }));
  entries[19].target.id = null as unknown as string;
  await assert.rejects(store.appendEntries(entries, batch), /NOT NULL constraint failed/);
  assert.equal(await store.currentVersion(), 0);
  assert.deepEqual(await store.listEntries(), []);
  assert.deepEqual(await store.listImports(), []);
});

test('2.5 录入 34 条时按条分配 seq，零变更批次保留但版本不增长', async (t) => {
  const store = await memoryStore(t);
  const entries = Array.from({ length: 34 }, (_, i) => ({
    ...entry(batch.at, i + 1), importRow: `事务!${i + 2}`,
  }));
  const first = await store.appendEntries(entries, batch);
  assert.deepEqual(first.entries.map((e) => e.seq), Array.from({ length: 34 }, (_, i) => i + 1));
  assert.ok(first.entries.every((e) => e.importId === 1 && e.effect === null));
  const second = await store.appendEntries([], { ...batch, baseVersion: 34 });
  assert.equal(second.importId, 2);
  assert.equal(await store.currentVersion(), 34);
  assert.deepEqual((await store.listImports()).map((b) => [b.id, b.firstSeq, b.lastSeq]), [[1, 1, 34], [2, null, null]]);
});
