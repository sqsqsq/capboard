import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { sceneData } from '../src/demo/store.ts';
import { calcFresh } from '../src/plan/calc.ts';
import type { Change } from '../src/plan/changes.ts';
import type { Day, State } from '../src/plan/types.ts';
import { previewFive } from '../src/server/ops/upgrade.ts';
import { startWith } from '../src/server/world.ts';
import { config as calendar } from './support/d1.ts';
import { startServer, tempDir } from './support/server.ts';

type Step = [day: Day, title: string, changes: Change[]];
/** 2.1.0 留下的库：起点是演示数据，后面几条是当时的改动。库结构 4，没有偏好表。 */
const old210 = (steps: Step[], prepare?: (s: State) => void) => async (path: string) => {
  const demo = structuredClone(sceneData('s0'));
  prepare?.(demo.state);
  const clock = { today: () => demo.state.today, now: () => `${demo.state.today}T09:00:00+08:00` };
  const store = await SQLiteStore.open(path, clock, { base: () => startWith(demo.state, clock.now(), '测试数据', demo) });
  for (const [day, title, changes] of steps) await store.commit({
    entries: [{
      at: `${day}T10:00:00+08:00`, by: 'adm', byName: '管理员甲', roles: ['管理员'], level: 5, client: 'web', kind: 'act', target: { type: 'person', id: 'dev1' }, baseVersion: 1,
      payload: { type: 'person.edit', title, changes, logs: [], lines: [] }
    }]
  });
  store.close();
  const db = new DatabaseSync(path);
  db.exec("DROP TABLE prefs; UPDATE schema_version SET version = 4, app_version = '2.1.0'");
  db.close();
};
const five = (s: State) => Object.assign(s.tasks.K102, { left: 5, leftFrom: '2027-03-04', people: ['dev1'], count: 1, ratio: 100 });
const look = async (t: TestContext, today: Day, file: (path: string) => Promise<void>) => {
  const s = await startServer(t, { file, today }), { state } = await s.state('adm'), c = calcFresh(state);
  const entry = (await s.store.listEntries()).find(({ payload }) => payload.type === 'upgrade.5')!;
  return { s, state, c, entry, task: state.tasks.K102 as State['tasks'][string], text: (entry.payload.lines as string[]).find((one) => one.includes('Android 多端同步')) ?? '' };
};

test('Y16 升级到 2.2.0：人员最后在职日以后没有人继续做，哪天升级都剩一样多，标等待接手', async (t) => {
  const file = old210([['2027-03-04', '最后在职日', [{ key: 'people/dev1', field: 'leaveOn', after: '2027-03-05' }]]], five);
  for (const today of ['2027-03-08', '2027-03-10', '2027-03-19']) {
    const { c, task, state, text, entry, s } = await look(t, today, file);
    assert.deepEqual([c.leftNow(task), c.stalled(task)], [3, true], today);
    assert.deepEqual([task.left, task.leftFrom, task.doubt], [5, '2027-03-04', undefined], '有明确离开日的，原来记的不动');
    if (today !== '2027-03-08') assert.match(text, /升级前记为剩余 \d+ 人天，按在组日期重新核算为 3 人天。开发 1 已不在负责组，等待接手/);
    assert.equal(state.today, today);
    // 只做一次，重启不再做
    await s.restart();
    await s.state('adm');
    assert.equal((await s.store.listEntries()).filter(({ payload }) => payload.type === 'upgrade.5').length, 1);
    assert.equal(entry.payload.title, today === '2027-03-08' ? '升级到 2.2.0' : '升级到 2.2.0：重新核算了 1 项任务的剩余工作量');
  }
});

test('Y17 升级到 2.2.0：换组、停用只在改动记录里有日子的，按记录逐天核对，原来的值留在记录里', async (t) => {
  const moved = old210([['2027-03-08', '换组', [{ key: 'people/dev1', field: 'groupId', before: 'gcl', after: 'gsv' }]]], five);
  const a = await look(t, '2027-03-10', moved);
  // 3 月 4、5 日在原组，8 日起在新组
  assert.deepEqual([a.c.leftNow(a.task), a.task.left, a.task.leftFrom, a.c.stalled(a.task), a.task.doubt], [3, 3, '2027-03-10', true, undefined]);
  const change = (a.entry.payload.changes as unknown as Change[]).find(({ key, field }) => key === 'tasks/K102' && field === 'left');
  assert.deepEqual([change?.before, change?.after], [5, 3], '原来记的剩余在这条记录里查得到');
  const off = old210([['2027-03-08', '停用', [{ key: 'people/dev1', field: 'active', before: true, after: false }]]], five);
  const b = await look(t, '2027-03-10', off);
  assert.deepEqual([b.c.leftNow(b.task), b.state.people.dev1.offOn, b.c.stalled(b.task)], [3, '2027-03-08', true]);
});

test('Y17 升级到 2.2.0：起点以前就离开、没有记日子的，标待核实，两个数都留下；填一次剩余就清掉', async (t) => {
  const file = old210([], (s) => {
    five(s);
    s.tasks.K102.leftFrom = '2027-03-01';
    s.people.dev1.active = false;
  });
  const { c, task, text, s } = await look(t, '2027-03-05', file);
  // 3 月 1～3 日没有记录，4 日已停用
  assert.deepEqual([task.doubt, c.leftNow(task)], [{ old: 1, now: 5 }, 5]);
  assert.match(text, /更早的在组日期没有记录，待核实/);
  await s.done('task.left', { taskId: 'K102', left: 2 }, 'dla');
  assert.equal((await s.state('adm')).state.tasks.K102.doubt, undefined);
});

test('Y18 升级到 2.2.0：2.1.0 时挂过又换下的部件版本留着，不能删；升级后新登记、没用过的照样能删', async (t) => {
  const map = (versionId: string) => [{ componentId: 'c-cle', versionId, lead: null }], one = (id: string, no: string) => ({ id, componentId: 'c-cle', no, srcId: null, by: '手填' });
  const file = old210([
    ['2027-03-04', '登记', [{ key: 'versions/VA', after: one('VA', '1.0.720.1') }, { key: 'versions/VB', after: one('VB', '1.0.720.2') }] as unknown as Change[]],
    ['2027-03-04', '挂上', [{ key: 'shifts/tb-6', field: 'maps', before: [], after: map('VA') }] as unknown as Change[]],
    ['2027-03-05', '换下', [{ key: 'shifts/tb-6', field: 'maps', before: map('VA'), after: [] }] as unknown as Change[]],
  ]);
  const { s, state } = await look(t, '2027-03-08', file);
  assert.deepEqual([state.versions.VA.used, state.versions.VB.used], ['2027-03-08', undefined]);
  const refused = await s.act('ver.remove', { versionId: 'VA' }, 'adm');
  assert.equal(refused.status, 422);
  assert.match(JSON.stringify(refused.body), /不能删除，可移出备选/);
  await s.done('ver.remove', { versionId: 'VB' }, 'adm');
  await s.restart();
  const { state: next } = await s.state('adm');
  assert.deepEqual([!!next.versions.VA, !!next.versions.VB], [true, false]);
});

test('Y28 升级检查预演 2.1.0 的库：重新核算的结果和启动后一样，正式库不动；升过的不再预演', async (t) => {
  const dataDir = await tempDir(t), db = join(dataDir, 'capboard.db'), today = '2027-03-10';
  const file = old210([['2027-03-04', '最后在职日', [{ key: 'people/dev1', field: 'leaveOn', after: '2027-03-05' }]]], (s) => { five(s); delete s.people.dmb.scope; });
  await file(db);
  const before = readFileSync(db), config = { db, dataDir, calendar, roleLevels: {} as never, fixedToday: today };
  const text = (await previewFive(config))!, real = await look(t, today, file);
  assert.deepEqual(readFileSync(db), before, '正式库一个字节都不动');
  assert.match(text, /库结构由 4 升到 5/);
  for (const line of real.entry.payload.lines as string[]) assert.ok(text.includes(line), line);
  assert.match(text, /需人工确认】\n- .*开发经理乙.*尚未指定管理的组/);
  (await SQLiteStore.open(db, { today: () => today, now: () => `${today}T09:00:00+08:00` })).close();
  assert.ok(await previewFive(config), '库结构升了、还没启动过，仍要预演');
});
