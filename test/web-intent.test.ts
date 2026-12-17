import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { focusHint, focusPreview, focusReceipt, focusTitle, intentCells, intentHead, intentHint, intentNote, intentReceipt, intentStatus, ownerHint, rowFields, seatHint,
  startHint } from '../src/web/intent-view.ts';
import { gateLine, type Permissions } from '../src/web/roster-view.ts';
import { itemDates, itemDetail, todoRows } from '../src/web/v2-view.ts';
import { config } from './support/d1.ts';

/** D1 体验数据，今天 2027-03-04；返回按身份调接口的函数（带 data 是 POST）。 */
async function d1(t: TestContext) {
  const clock = createClock(undefined, () => new Date('2027-03-04T02:00:00Z'));
  const store = await SQLiteStore.open(':memory:', clock);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar: config, instance: '体验' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  return async (path: string, name?: string, data?: object) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1${path}`, {
      method: data ? 'POST' : 'GET', body: data && JSON.stringify({ baseVersion: await store.currentVersion(), ...data }),
      headers: { ...name ? { 'X-Capboard-User': encodeURIComponent(name) } : {}, ...data ? { 'Content-Type': 'application/json' } : {} } });
    const body = await response.json();
    assert.ok(response.ok, `${path}：${JSON.stringify(body)}`);
    return body;
  };
}

/** 15 人天的新事务三段都留成意向：开发甲组 3 人 15 人天，测试 1 人 3 人天，开发甲组 3 人配合测试，承诺 27.04。 */
const intents = [
  { id: 'SW-0006-1', phase: '开发', pool: 'P-001', people: 3, pct: 100, personDays: 15, confirmed: false },
  { id: 'SW-0006-2', phase: '测试', pool: 'P-002', people: 1, pct: 100, personDays: 3, predecessors: ['SW-0006-1'], confirmed: false },
  { id: 'SW-0006-3', phase: '配合测试', pool: 'P-001', people: 3, pct: 100, follows: ['SW-0006-2'], span: '全程', confirmed: false }];

test('F-57 / H-45 三段都是意向', async (t) => {
  const get = await d1(t);
  const [{ pools }, { people }, capacity] = await Promise.all([get('/pools'), get('/people'), get('/capacity?level=pool')]);
  // 接纳框：提示块、变化块“不变：意向不占人”（W-66）
  assert.equal(intentHint(intents, pools, '接纳', people), '3 段都是意向。意向不算数，确认以后才占人力：现在接纳，开发甲组、测试的还剩不变，预计还没排定。'
    + '要现在就占人，把那一段切到“确认”；不切也行，开发组长甲、测试组长甲以后在首页确认。');
  const cells = intentCells(intents, pools, capacity, { verb: '接纳以后' });
  assert.deepEqual(cells.map(({ label, before, after, note }) => `${label}｜${before} → ${after}｜${note}`), ['接纳以后 27.03 开发甲组还剩｜3 → 3｜不变：意向不占人', '测试还剩｜2 → 2｜不变']);
  // 接纳回执（W-72）
  assert.equal(intentReceipt(intents, pools, capacity, people), '3 段承接已记为意向，不占人力：开发甲组、测试的还剩不变（3 人、2 人），预计还没排定。'
    + '开发组长甲、测试组长甲确认以后才占人，他们首页“要你处理的”里有这几条。');
  await get('/items/SW-0006/accept', '开发经理乙', { withTrain: true, committedTrain: '27.04', reason: '排序会接纳', assignments: intents });
  // 两位组长首页各有“……意向，等你确认”，按钮“确认”；块下一句
  const home = async (name: string) => {
    const actor = people.find((person: { id: string }) => person.id === '姓名:' + name);
    const board = await get('/board?types=需求,专项,穿刺', name);
    return todoRows({ roles: actor.roles, actor, pools, items: board.items })!.rows.filter((row) => row.confirm);
  };
  assert.deepEqual((await home('开发组长甲')).map((row) => `${row.title}｜${row.sub}｜${row.label}`), [
    '15 人天的新事务的开发：意向，等你确认｜开发甲组 · 3 人 · 15 人天。意向不算数，确认以后才占人力。｜确认',
    '15 人天的新事务的配合测试：意向，等你确认｜开发甲组 · 3 人 · 跟测试的日子走。意向不算数，确认以后才占人力。｜确认',
    '需求 C 的开发：意向，等你确认｜开发甲组 · 2 人 · 10 人天。意向不算数，确认以后才占人力。｜确认']);
  assert.deepEqual((await home('测试组长甲')).map((row) => row.title), ['15 人天的新事务的测试：意向，等你确认']);
  assert.equal(intentNote(people.find((person: { id: string }) => person.id === '姓名:开发组长甲'), pools), '只列你名下的：负责人是你，或者一个人都没指定、池是你当组长的开发甲组。');
  // 2 级的人看这条需求：承接行写“等{组长}确认”，块头写确认要 3 级
  const [{ item, history }, overview, permissions] = await Promise.all([get('/items/SW-0006', '开发 5'), get('/overview'), get('/permissions')]);
  const view = itemDetail(item, history, itemDates(item, overview.trains, '2027-03-04'), { me: '姓名:开发 5' });
  assert.deepEqual(view.lines.map((line) => line.status), ['等开发组长甲确认', '等测试组长甲确认', '等开发组长甲确认']);
  assert.equal(itemDetail(item, history, [], { me: '姓名:开发组长甲' }).lines[0].status, '等你确认');
  assert.match(intentHead(gateLine(permissions as Permissions, [{ what: '确认承接', level: 3 }], 2, false), item.assignments),
    /^确认承接要 3 级：.+（名单里有 .+）。下面 3 段意向一个人都没指定，算池的组长的。你现在 2 级。$/);
  // 确认配合测试那一段：抽屉不出“指定的人”“负责人”；提示、预览、回执
  assert.deepEqual([rowFields('配合测试', true), rowFields('配合测试', false), rowFields('开发', true)],
    [{ named: false, owner: false }, { named: false, owner: true }, { named: true, owner: true }]);
  assert.equal(focusHint(item, '开发甲组'), '这一段现在是意向。意向不算数，确认以后才占人力：现在它不占开发甲组的人，也不算进 15 人天的新事务的预计。');
  // 配合测试跟着测试走，测试先确认（服务端照旧要求有已排定的测试）
  await get('/items/SW-0006/assignments', '测试组长甲', { assignments: [{ ...intents[1], confirmed: true }] });
  const fresh = (await get('/items/SW-0006', '开发组长甲')).item;
  const co = fresh.assignments.find((row: { phase: string }) => row.phase === '配合测试');
  const names = (id: string) => people.find((person: { id: string }) => person.id === id)?.name ?? id;
  const confirmed = { ...co, pool: co.poolId, confirmed: true };
  assert.equal(focusTitle(fresh, co), '确认承接 · 15 人天的新事务的配合测试');
  assert.deepEqual(focusPreview({ item: fresh, row: confirmed, cells: [], names, leader: '开发组长甲' }), ['开发组长甲的“我的承接”多一条。', '15 人天的新事务还有 1 段意向。']);
  assert.equal(focusPreview({ item: fresh, row: confirmed, cells: [{ label: '确认以后 27.03 开发甲组还剩', before: 3, after: 1 }], names })[0], '27.03 开发甲组还剩 3 → 1 人。');
  await get('/items/SW-0006/assignments', '开发组长甲', { assignments: [{ ...intents[2], confirmed: true }] });
  const after = (await get('/items/SW-0006', '开发组长甲')).item;
  assert.equal(after.assignments.find((row: { phase: string }) => row.phase === '配合测试').confirmed, true);
  assert.equal(focusReceipt({ item: fresh, row: confirmed, pool: '开发甲组', cells: [], names, leader: '开发组长甲' }),
    '已确认 15 人天的新事务在开发甲组的配合测试：3 人 × 100%，开始占人。开发组长甲的“我的承接”多一条。15 人天的新事务还有 1 段意向。');
  // 页面对照（12.5）：确认承接抽屉只针对这一段，字照原型——预览先写“这一段算数了”，指定的人少于人数的写待定席位；
  // “指定的人”“负责人”“最早开始”下面的小字；名字后面带数字的“等开发 7 确认”要空格
  const dev = { id: 'X-1', phase: '开发', people: 2, pct: 100, personDays: 10, named: ['姓名:开发 6', '姓名:开发 7'], confirmed: true };
  const placed = { from: '2027-03-09', to: '2027-03-15' };
  assert.equal(focusPreview({ item: fresh, row: dev, cells: [], names, pool: '开发甲组', placed })[0], '这一段算数了：开发甲组 3 月 9～15 日每天占 2 人（开发 6、开发 7 各一人，开发 6 负责），10 人天。');
  assert.equal(focusPreview({ item: fresh, row: { ...dev, people: 3 }, cells: [], names, pool: '开发甲组', placed })[0],
    '这一段算数了：开发甲组 3 月 9～15 日每天占 3 人（开发 6、开发 7 和 1 个待定席位，开发 6 负责），10 人天。');
  assert.equal(seatHint(2), '只列这几天空着的。不选也行：先占 2 个待定席位，以后再派人。');
  assert.equal(ownerHint, '负责人要在指定的人里；不填就是指定的第一个人；一个人都没指定的，算池的组长。');
  assert.equal(startHint(dev, [{ id: 'D-1', phase: '设计', confirmed: true, forecast: { to: '2027-03-08' } }], ['D-1'], '2027-03-09'), '设计 3 月 8 日做完，开发从 3 月 9 日起。');
  assert.equal(intentStatus({ poolId: 'P-001', poolName: '开发甲组', owner: '姓名:开发 7', ownerName: '开发 7' }), '等开发 7 确认');
});

test('F-57 / H-45 确认开发承接不再带第二段配合测试', async (t) => {
  // 接纳框里“选了测试，配合测试跟着自动带上”的那一段（池可以还没选）已经在了，确认开发时不能再按 D-128 带一段
  const coop = async (pool: string | null, confirmDevAtAccept: boolean) => {
    const get = await d1(t);
    const rows = [{ ...intents[0], confirmed: confirmDevAtAccept }, intents[1], { ...intents[2], pool, people: pool ? 3 : null, named: [] }];
    await get('/items/SW-0006/accept', '开发经理乙', { withTrain: true, committedTrain: '27.04', reason: '排序会接纳', assignments: rows });
    if (!confirmDevAtAccept) await get('/items/SW-0006/assignments', '开发组长甲', { assignments: [{ ...intents[0], confirmed: true }] });
    const { item } = await get('/items/SW-0006', '开发组长甲');
    return item.assignments.filter((row: { phase: string }) => row.phase === '配合测试').length;
  };
  // 一段开发配一段：池不同（云组）也不再带（7.3 节，按段数，2026-12-17 架构师补定）
  for (const pool of ['P-001', 'P-006', null]) for (const now of [false, true]) assert.equal(await coop(pool, now), 1, `配合测试池 ${pool}，${now ? '接纳时' : '以后'}确认开发`);
});
test('F-57 / H-45 两段开发、一段没选池的配合测试，确认第二段开发时补带一段', async (t) => {
  // 7.3 节“什么时候带出来”（2026-12-17 架构师补定）：配合测试段数少于开发段数的才带，带的那段用这条开发承接的池
  const get = await d1(t);
  const rows = [intents[0], { ...intents[1], predecessors: ['SW-0006-1', 'd2'] }, { ...intents[2], pool: null, people: null, named: [] },
    { key: 'd2', phase: '开发', pool: 'P-006', people: 1, pct: 100, personDays: 5, confirmed: false }];
  await get('/items/SW-0006/accept', '开发经理乙', { withTrain: true, committedTrain: '27.04', reason: '排序会接纳', assignments: rows });
  const coops = async () => (await get('/items/SW-0006', '开发组长甲')).item.assignments.filter((row: { phase: string }) => row.phase === '配合测试');
  await get('/items/SW-0006/assignments', '开发组长甲', { assignments: [{ ...intents[0], confirmed: true }] });
  assert.equal((await coops()).length, 1, '第一段开发：已有一段，不带');
  const second = (await get('/items/SW-0006', '组长乙')).item.assignments.find((row: { poolId: string }) => row.poolId === 'P-006');
  await get('/items/SW-0006/assignments', '组长乙', { reason: '验收 H-45', assignments: [{ ...rows[3], key: undefined, id: second.id, confirmed: true }] });
  const after = await coops();
  assert.equal(after.length, 2, '第二段开发：补带一段');
  assert.deepEqual(after.filter((row: { supportFor?: string }) => row.supportFor).map(({ poolId, supportFor, confirmed }: any) => [poolId, supportFor, confirmed]),
    [['P-006', second.id, false]], '用第二段开发的池，是意向');
});