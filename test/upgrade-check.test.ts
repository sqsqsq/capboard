// 升级核对单：在库文件上真的升一遍。预演不动正式库，升级不动旧记录和旧冻结。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import type { Entry } from '../src/data/store.ts';
import { createClock } from '../src/server/clock.ts';
import { checkUpgrade, sheet } from '../src/server/ops/upgrade.ts';
import { makeBase } from '../src/server/start.ts';
import { createWorld } from '../src/server/world.ts';
import { upgradeState } from '../src/plan/upgrade.ts';
import saved from './fixtures/upgrade-120.json' with { type: 'json' };
import { config as calendar, oldD1 } from './support/d1.ts';
import { tempDir } from './support/server.ts';

const { common, sample, wide } = saved as unknown as Record<'common' | 'sample' | 'wide', Entry[]>;
const oldFrozen = { persons: { '姓名:开发 1': { poolId: 'P-001', cap: 100, occ: [{ src: 'SW-0001-1', pct: 100, poolId: 'P-001' }] } }, pools: { 'P-001': { cap: 500, occ: 300, rem: 200, overdue: 0 } } };

/** 1.2.0 的库：库结构 3，带一天旧冻结。 */
async function oldDb(t: TestContext, entries = [...common, ...sample]) {
  const dataDir = await tempDir(t), db = join(dataDir, 'capboard.db');
  const store = await SQLiteStore.open(db, createClock('2027-04-26'));
  try { await store.commit({ entries }); } finally { store.close(); }
  const raw = new DatabaseSync(db);
  try {
    raw.prepare('INSERT INTO frozen (date, data_version, frozen_at, data) VALUES (?, ?, ?, ?)').run('2027-04-13', 70, '2027-04-14T00:05:00+08:00', JSON.stringify(oldFrozen));
    raw.exec("ALTER TABLE notifications DROP COLUMN data; UPDATE schema_version SET version = 3, app_version = '1.2.0'");
  } finally { raw.close(); }
  return { db, dataDir, calendar, roleLevels: {} as never, fixedToday: '2027-04-26' };
}
const rows = (db: string) => {
  const raw = new DatabaseSync(db, { readOnly: true });
  try { return { entries: raw.prepare('SELECT * FROM entries ORDER BY seq').all(), frozen: raw.prepare('SELECT * FROM frozen ORDER BY date').all() }; } finally { raw.close(); }
};
const files = (dir: string) => readdirSync(dir).map((name) => [name, readFileSync(join(dir, name)).toString('base64')]);

test('A15 O-13 预演：正式库一个字节都不动，也不留下别的文件；单子上写得出对照和需人工确认的', async (t) => {
  const config = await oldDb(t), before = files(config.dataDir);
  const check = (await checkUpgrade(config))!;
  assert.deepEqual(files(config.dataDir), before);
  assert.deepEqual([check.done, check.old, check.frozen, check.result.unexplained], [false, common.length + sample.length, 1, 0]);
  const text = sheet(check);
  for (const part of ['预演，未改动正式库', '结论：一致', 'SW-0010', '【无处存放】', '【需人工确认】']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /undefined|NaN|\[object/);
});

test('A15 O-13 真的升级：旧记录、旧冻结一条不动，起点接在后面；升级以后还能复核', async (t) => {
  const config = await oldDb(t), before = rows(config.db), clock = createClock(config.fixedToday);
  const store = await SQLiteStore.open(config.db, clock, { base: makeBase(config, clock) });
  try {
    // 服务开着也能跑复核
    const check = (await checkUpgrade(config))!;
    assert.deepEqual([check.done, check.old, check.result.unexplained], [true, before.entries.length, 0]);
    assert.ok(sheet(check).includes('已升级，按升级当日 2027-04-26 复核'));
  } finally { store.close(); }
  const after = rows(config.db);
  assert.deepEqual(after.entries.slice(0, -1), before.entries);
  assert.equal(after.entries.at(-1)!.kind, 'base');
  assert.deepEqual(after.frozen, before.frozen);
});

test('A15 A-13 落库、重启、重放出来的，和升级当时算出的逐字段相同；升级以前的日子也看得到', async (t) => {
  const all = [...common, ...wide], config = await oldDb(t, all), clock = createClock(config.fixedToday), expected = (day: string) => upgradeState(all.filter(({ at }) => at.slice(0, 10) <= day), calendar, day);
  const read = async () => {
    const store = await SQLiteStore.open(config.db, clock, { base: makeBase(config, clock) });
    try {
      const world = createWorld(store, calendar, clock), now = await world.now(), then = await world.at('2027-04-13');
      return { now: now.state, logs: now.logs, past: now.past['2027-04-13'], then: then.state };
    } finally { store.close(); }
  };
  const first = await read(), again = await read(), { state, logs } = expected('2027-04-26');
  // deepStrictEqual 分得清“值是 null”和“没有这个字段”
  assert.deepStrictEqual(first.now, state);
  assert.deepStrictEqual(again, first);
  assert.deepStrictEqual(first.logs, logs);
  assert.deepStrictEqual(first.then, expected('2027-04-13').state);
  assert.deepEqual(first.past.people['姓名:开发 1'], { used: 100, cap: 100, leave: '', items: [['SW-0001-1', 100]] }, '以前的占用照冻结的数，不重算');
});

test('O-13 1.0.0 的库（库结构 2）一次升到位，对照也对得上', async (t) => {
  const dataDir = await tempDir(t), db = join(dataDir, 'capboard.db');
  await oldD1(db, 2);
  const { result, old } = (await checkUpgrade({ db, dataDir, calendar, roleLevels: {} as never, fixedToday: '2027-03-04' }))!;
  assert.deepEqual([old > 30, result.unexplained, result.people.same === result.people.n], [true, 0, true]);
});

test('没有 1.x 记录的库不用升级；库还没有就直说', async (t) => {
  const dataDir = await tempDir(t), config = { db: join(dataDir, 'capboard.db'), dataDir, calendar, roleLevels: {} as never, fixedToday: '2027-04-26' };
  await assert.rejects(checkUpgrade(config), /尚无正式库/);
  const clock = createClock(config.fixedToday);
  (await SQLiteStore.open(config.db, clock, { base: makeBase(config, clock) })).close();
  assert.equal(await checkUpgrade(config), undefined);
});
