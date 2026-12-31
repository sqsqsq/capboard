import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { oldD1 } from './support/d1.ts';
import { calcFresh } from '../src/plan/calc.ts';
import { sayer } from '../src/plan/say.ts';
import type { State } from '../src/plan/types.ts';
import { startServer, type TestServer } from './support/server.ts';

type Json = Record<string, any>;

/** 1.2.0 的演示库，当时已经冻结过一天；中间停了三天，3 月 8 日升级。 */
const upgraded = async (path: string) => {
  await oldD1(path, 3);
  const db = new DatabaseSync(path);
  try {
    db.prepare('INSERT INTO frozen (date, data, data_version, frozen_at) VALUES (?, ?, ?, ?)').run(
      '2027-03-04',
      JSON.stringify({
        persons: { P1: { cap: 100, unavailable: true, occ: [{ src: 'SW-0001-1', pct: 60, poolId: 'x' }] } },
        pools: { x: { cap: 3, occ: 2.5, rem: 0.5, overdue: 0 } },
      }),
      1, '2027-03-05T00:00:00+08:00'
    );
  } finally {
    db.close();
  }
};
const admin = async (s: TestServer) =>
  Object.values<any>((await s.state()).state.people).find((one) => one.roles.includes('管理员')).id as string;

test('O-13 F-62 A15 1.x 的库打开就升级：先备份，旧记录一条不动，起点只算一次，升级以后照常办事', async (t) => {
  const s = await startServer(t, { file: upgraded, today: '2027-03-08' });
  await s.app.today();
  await s.app.filled();
  const entries = await s.store.listEntries();
  assert.deepEqual(
    [entries.filter(({ kind }) => kind === 'base').length, entries.at(-4)!.kind, ...entries.slice(-3).map(({ payload }) => payload.type)],
    [1, 'base', 'upgrade.5', 'day.fill', 'day.fill']
  );
  assert.ok(entries.length > 60);
  assert.equal((await s.store.schemaHistory()).at(-1)!.version, 5);
  const who = await admin(s), { version, state } = await s.state(who);
  assert.equal(version, entries.at(-1)!.seq);
  const [demand] = Object.values<any>(state.demands);
  await s.done('demand.edit', { demandId: demand.id, name: demand.name, desc: '升级以后写的' }, who);
  await s.restart();
  const after = await s.store.listEntries();
  assert.equal(after.filter(({ kind }) => kind === 'base').length, 1, '重启不再算起点');
  assert.deepEqual(after.slice(0, entries.length), entries);
  assert.equal((await s.state(who)).state.demands[demand.id].desc, '升级以后写的');
});

test('H-51 H-53 O-16 改动记录：1.x 的旧记录接在后面，按对象、按人、按类型、按日子筛，一页一页翻不重不漏', async (t) => {
  const s = await startServer(t, { file: upgraded, today: '2027-03-08' });
  const who = await admin(s), audit = async (query = '', as: string | undefined = who) => (await s.call(`/audit${query}`, as)).body;
  const old = await audit('?limit=500');
  assert.ok(old.total > 0 && old.rows.every((one: any) => one.old));
  assert.equal(old.upgradedOn, '2027-03-08');
  const batch = old.rows.find((one: any) => one.importId !== null);
  assert.ok(batch.changes.length > 5, '一次导入合成一条');
  const [demand] = Object.values<any>((await s.state(who)).state.demands);
  await s.done('demand.edit', { demandId: demand.id, name: demand.name, desc: '新写的' }, who);
  const all = await audit('?limit=500');
  assert.equal(all.total, old.total + 1);
  assert.deepEqual([all.rows[0].old, all.rows[0].type, all.rows[0].changes.at(-1)], [
    false, '需求',
    { name: `需求：${demand.name}`, label: '说明', before: demand.desc || '空', after: '新写的' }
  ]);
  let cursor = 0;
  const seen: number[] = [];
  for (let page = 0; page < 200; page++) {
    const body = await audit(`?limit=3&cursor=${cursor}`);
    seen.push(...body.rows.map((one: any) => one.seq));
    if (body.nextCursor === null) break;
    cursor = body.nextCursor;
  }
  assert.deepEqual(seen, all.rows.map((one: any) => one.seq));
  const one = await audit(`?target=demand:${demand.id}`);
  assert.deepEqual([one.rows[0].old, one.rows.at(-1).old], [false, true], '同一条需求，新的旧的一起找到');
  assert.ok((await audit('?type=班次')).rows.every((row: any) => row.type === '班次'));
  const byAdmin = await audit(`?by=${who}&limit=500`);
  assert.equal(byAdmin.total, old.rows.filter((row: any) => row.by === who).length + 1);
  assert.equal((await audit('?from=2027-03-08')).total, 1);
  assert.equal((await audit('?to=2027-03-07')).total, old.total);
  assert.equal((await s.call('/audit?type=别的', who)).status, 400);
});

test('H-51 R-29 1.x 的旧记录：名称里带“→”的，改前改后照样写对', async (t) => {
  const names = ['登录 → 注册改版', '登录页'];
  const s = await startServer(t, {
    today: '2027-03-08',
    file: async (path) => {
      await upgraded(path);
      const db = new DatabaseSync(path);
      try {
        const { id } = db.prepare("SELECT target_id id FROM entries WHERE target_type = 'item' LIMIT 1").get() as { id: string };
        const add = db.prepare(`INSERT INTO entries (at, by_id, by_name, roles, client, base_version, kind, target_type, target_id, payload)
          SELECT at, by_id, by_name, roles, client, base_version, 'item.update', 'item', ?, ? FROM entries ORDER BY seq DESC LIMIT 1`);
        names.forEach((name, index) => add.run(id, JSON.stringify({ name: [names[index - 1] ?? '原来的', name] })));
      } finally {
        db.close();
      }
    },
  });
  const { rows } = (await s.call('/audit?limit=2', await admin(s))).body;
  assert.deepEqual(rows[0].changes, [{ name: '登录页', label: '名称', before: names[0], after: names[1] }]);
  assert.equal(rows[1].changes[0].after, names[0]);
});

test('A-04 A-13 H-15 看升级以前的某一天：按 2.0.0 的样子显示，写明是换过来的；那天冻结的数照旧', async (t) => {
  const s = await startServer(t, { file: upgraded, today: '2027-03-08' });
  const who = await admin(s);
  const back = await s.call('/state?asOf=2027-03-05', who);
  assert.equal(back.status, 200, JSON.stringify(back.body).slice(0, 300));
  assert.deepEqual([back.body.old, back.body.today, back.body.state.today], [true, '2027-03-05', '2027-03-05']);
  assert.ok(Object.keys(back.body.state.demands).length);
  // 归属是后台另外补的：数照旧，认不出是哪项的不猜
  const same = (past: Json) => {
    const { people: { P1 }, groups: { x } } = past['2027-03-04'];
    assert.deepEqual([Object.keys(past)[0], P1.used, P1.cap, P1.leave, P1.items.map((i: unknown[]) => i.slice(0, 2)), x.used, x.cap], ['2027-03-04', 60, 100, '请假', [['SW-0001-1', 60]], 2.5, 3]);
  };
  same(back.body.past);
  const live = (await s.call('/state', who)).body;
  assert.equal(live.old, undefined);
  same(live.past);
  assert.equal((await s.call('/state?asOf=2027-03-01', who)).body.error.message, '这一天看板还没有数据，最早可查看 3 月 3 日');
  assert.ok((await s.call('/audit?asOf=2027-03-05', who)).body.total > 0);
});

test('X-06 H-07 升级前后的冻结接得上：1.x 停着的那几天补上，旧的那份不动', async (t) => {
  const s = await startServer(t, { file: upgraded, today: '2027-03-08' });
  s.setDay('2027-03-09');
  await s.app.today();
  await s.app.filled();
  const rows = await s.store.listFrozen('2027-01-01');
  assert.deepEqual(rows.map(({ date }) => date), ['2027-03-04', '2027-03-05', '2027-03-06', '2027-03-07', '2027-03-08']);
  assert.deepEqual(rows.map(({ data }) => (data as { full?: 1 }).full), [1, 1, 1, 1, 1]);
  await s.stop();
  const db = new DatabaseSync(s.path);
  const kept = db.prepare('SELECT date, data FROM frozen_kept').all() as { date: string; data: string }[];
  db.close();
  assert.deepEqual(kept.map(({ date, data }) => [date, 'persons' in JSON.parse(data)]), [['2027-03-04', true]], '最初的那份原样留着');
});

test('N-13 升级过来的“版本火车”改名以后，不再写“版本”', async (t) => {
  const s = await startServer(t, { file: upgraded, today: '2027-03-08' }), who = await admin(s), name = '车机多端消息火车';
  const look = async () => {
    const { state } = await s.state(who) as { state: State }, [train] = Object.values(state.trains);
    const shift = Object.values(state.shifts).find((one) => one.trainId === train.id)!;
    return { train, no: shift.no, text: sayer(calcFresh(state)).shift(shift.id, 'short') };
  };
  const was = await look();
  assert.deepEqual([was.train.name, was.text], ['版本火车', `版本 · ${was.no}`]);
  await s.done('train.edit', { ...was.train.rule, trainId: was.train.id, name }, who);
  const now = await look();
  assert.deepEqual([now.train.short, now.text], [name, `${name} · ${was.no}`]);
  assert.deepEqual([was.train.rule.testPd, now.train.rule], [120, was.train.rule], '全量测试 120 人天等规则原样（N-15）');
});
