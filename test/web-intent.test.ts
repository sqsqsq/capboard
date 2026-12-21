import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { focusHint, focusPreview, focusReceipt, focusTitle, intentCells, intentHead, intentHint, intentNote, intentReceipt, intentStatus, ownerHint, ownerIn, rowFields, seatHint,
  startHint } from '../src/web/intent-view.ts';
import { assignFinder } from '../src/web/home-view.ts';
import { gateLine, noticeBlock, type Permissions } from '../src/web/roster-view.ts';
import { itemDates, itemDetail, todoRows, trialBlock, trialHead } from '../src/web/v2-view.ts';
import { config } from './support/d1.ts';

/** 发布包里没有源码，源码检查跳过。 */
const source = { skip: !existsSync(join(process.cwd(), 'src', 'web')) && '没有源码' };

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
  assert.equal(intentHint(intents, pools, '确认排期', people), '3 个任务都等分配。还没分配，不占人：现在确认排期，开发甲组、测试的可安排人手不变，预计还没排完。'
    + '要现在就占人，把那一段切到“分配”；不切也行，开发组长甲、测试组长甲以后在首页分配。');
  const cells = intentCells(intents, pools, capacity, { verb: '接纳以后' });
  assert.deepEqual(cells.map(({ label, before, after, note }) => `${label}｜${before} → ${after}｜${note}`), ['接纳以后 27.03 开发甲组还可安排｜3 → 3｜不变：还没分配，不占人', '测试还可安排｜2 → 2｜不变']);
  // 接纳回执（W-72）
  assert.equal(intentReceipt(intents, pools, capacity, people), '3 个任务等分配，不占人：开发甲组、测试的可安排人手不变（3 人、2 人），预计还没排完。'
    + '开发组长甲、测试组长甲分配以后才占人，他们首页“今天要做”里有这几条。');
  await get('/items/SW-0006/accept', '开发经理乙', { withTrain: true, committedTrain: '27.04', reason: '排序会接纳', assignments: intents });
  // 两位组长首页各有“……意向，等你确认”，按钮“确认”；块下一句
  const home = async (name: string) => {
    const actor = people.find((person: { id: string }) => person.id === '姓名:' + name);
    const board = await get('/board?types=需求,专项,穿刺', name);
    return todoRows({ roles: actor.roles, actor, pools, items: board.items })!.rows.filter((row) => row.confirm);
  };
  assert.deepEqual((await home('开发组长甲')).map((row) => `${row.title}｜${row.sub}｜${row.label}`), [
    '15 人天的新事务的开发：意向，等你确认｜开发甲组 · 3 人 · 15 人天。还没分配，不占人。｜确认',
    '15 人天的新事务的配合测试：意向，等你确认｜开发甲组 · 3 人 · 跟测试的日子走。还没分配，不占人。｜确认',
    '需求 C 的开发：意向，等你确认｜开发甲组 · 2 人 · 10 人天。还没分配，不占人。｜确认']);
  assert.deepEqual((await home('测试组长甲')).map((row) => row.title), ['15 人天的新事务的测试：意向，等你确认']);
  assert.equal(intentNote(people.find((person: { id: string }) => person.id === '姓名:开发组长甲'), pools), '只列你名下的：负责人是你，或者一个人都没指定、池是你当组长的开发甲组。');
  // 2 级的人看这条需求：承接行写“等{组长}确认”，块头写确认要 3 级
  const [{ item, history }, overview, permissions] = await Promise.all([get('/items/SW-0006', '开发 5'), get('/overview'), get('/permissions')]);
  const view = itemDetail(item, history, itemDates(item, overview.trains, '2027-03-04'), { me: '姓名:开发 5' });
  assert.deepEqual(view.lines.map((line) => line.status), ['等开发组长甲分配', '等测试组长甲分配', '等开发组长甲分配']);
  assert.equal(itemDetail(item, history, [], { me: '姓名:开发组长甲' }).lines[0].status, '等你分配');
  assert.match(intentHead(gateLine(permissions as Permissions, [{ what: '确认承接', level: 3 }], 2, false), item.assignments),
    /^确认承接要 3 级：.+（名单里有 .+）。下面 3 个任务还没定人，由各组组长分配。你现在 2 级。$/);
  // 确认配合测试那一段：抽屉不出“指定的人”“负责人”；提示、预览、回执
  assert.deepEqual([rowFields('配合测试', true), rowFields('配合测试', false), rowFields('开发', true)],
    [{ named: false, owner: false, side: false, manualStart: false }, { named: false, owner: true, side: false, manualStart: false }, { named: true, owner: true, side: true, manualStart: true }]);
  assert.equal(focusHint(item, '开发甲组'), '还没分配，不占人：现在它不占开发甲组的人，也不算进 15 人天的新事务的预计。');
  // 配合测试跟着测试走，测试先确认（服务端照旧要求有已排定的测试）
  await get('/items/SW-0006/assignments', '测试组长甲', { assignments: [{ ...intents[1], confirmed: true }] });
  const fresh = (await get('/items/SW-0006', '开发组长甲')).item;
  const co = fresh.assignments.find((row: { phase: string }) => row.phase === '配合测试');
  const names = (id: string) => people.find((person: { id: string }) => person.id === id)?.name ?? id;
  const confirmed = { ...co, pool: co.poolId, confirmed: true };
  assert.equal(focusTitle(fresh, co), '分配 · 15 人天的新事务的配合测试');
  assert.deepEqual(focusPreview({ item: fresh, row: confirmed, cells: [], names, leader: '开发组长甲' }), ['开发组长甲的“我的任务”多一条。', '15 人天的新事务还有 1 个任务等分配。']);
  assert.equal(focusPreview({ item: fresh, row: confirmed, cells: [{ label: '确认以后 27.03 开发甲组还剩', before: 3, after: 1 }], names })[0], '27.03 开发甲组还剩 3 → 1 人。');
  await get('/items/SW-0006/assignments', '开发组长甲', { assignments: [{ ...intents[2], confirmed: true }] });
  const after = (await get('/items/SW-0006', '开发组长甲')).item;
  assert.equal(after.assignments.find((row: { phase: string }) => row.phase === '配合测试').confirmed, true);
  assert.equal(focusReceipt({ item: fresh, row: confirmed, pool: '开发甲组', cells: [], names, leader: '开发组长甲' }),
    '已分配 15 人天的新事务在开发甲组的配合测试：3 人 × 100%，开始占人。开发组长甲的“我的任务”多一条。15 人天的新事务还有 1 个任务等分配。');
  // 页面对照（12.5）：确认承接抽屉只针对这一段，字照原型——预览先写“这一段算数了”，指定的人少于人数的写待定席位；
  // “指定的人”“负责人”“最早开始”下面的小字；名字后面带数字的“等开发 7 确认”要空格
  const dev = { id: 'X-1', phase: '开发', people: 2, pct: 100, personDays: 10, named: ['姓名:开发 6', '姓名:开发 7'], confirmed: true };
  const placed = { from: '2027-03-09', to: '2027-03-15' };
  assert.equal(focusPreview({ item: fresh, row: dev, cells: [], names, pool: '开发甲组', placed })[0], '这一段算数了：开发甲组 3 月 9～15 日每天占 2 人（开发 6、开发 7 各一人，开发 6 负责），10 人天。');
  assert.equal(focusPreview({ item: fresh, row: { ...dev, people: 3 }, cells: [], names, pool: '开发甲组', placed })[0],
    '这一段算数了：开发甲组 3 月 9～15 日每天占 3 人（开发 6、开发 7 和 1 个待定席位，开发 6 负责），10 人天。');
  assert.equal(seatHint(2), '只列这几天空着的。不选也行：先占 2 个待定席位，以后再派人。');
  assert.equal(ownerHint, '负责人要在指定的人里；不填就是指定的第一个人；一个人都没指定的，由组长负责。');
  assert.equal(startHint(dev, [{ id: 'D-1', phase: '设计', confirmed: true, forecast: { to: '2027-03-08' } }], ['D-1'], '2027-03-09'), '设计 3 月 8 日做完，开发从 3 月 9 日起。');
  assert.equal(intentStatus({ poolId: 'P-001', poolName: '开发甲组', owner: '姓名:开发 7', ownerName: '开发 7' }), '等开发 7 分配');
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

test('R-14 / R-20 接纳的意向提示和回执：组长不到 3 级换成能确认的人，还剩取承诺那一班', async (t) => {
  const get = await d1(t);
  const [{ pools }, { people }, capacity] = await Promise.all([get('/pools'), get('/people'), get('/capacity?level=pool')]);
  // 只有一个第 2 档的人（开发经理乙）；开发组长甲不在 3 级里：开发甲组的意向写开发经理乙，测试组长甲够级照写
  const permissions = { levels: [{ level: 3, holders: { people: [{ id: '姓名:开发经理乙', name: '开发经理乙' }, { id: '姓名:测试组长甲', name: '测试组长甲' }] } }] };
  const finder = assignFinder(permissions, people);
  assert.equal(intentHint(intents, pools, '确认排期', people, finder), '3 个任务都等分配。还没分配，不占人：现在确认排期，开发甲组、测试的可安排人手不变，预计还没排完。'
    + '要现在就占人，把那一段切到“分配”；不切也行，开发经理乙、测试组长甲以后在首页分配。');
  // R-20：承诺 27.04，括号里写 27.04 的还剩（原来写 27.03 的 3 人、2 人）
  const left = (train: string, id: string) => capacity.windows.find((window: any) => window.train === train).pools[id].people;
  const receipt = intentReceipt(intents, pools, capacity, people, { train: '27.04', finder });
  assert.equal(receipt, `3 个任务等分配，不占人：开发甲组、测试的可安排人手不变（${left('27.04', 'P-001')} 人、${left('27.04', 'P-002')} 人），预计还没排完。`
    + '开发经理乙、测试组长甲分配以后才占人，他们首页“今天要做”里有这几条。');
  assert.notEqual(left('27.04', 'P-001'), left('27.03', 'P-001'), 'D1 里两班的数不一样，才看得出取的是哪一班');
});

test('F-57 / H-45 开发组长甲自己接纳：要确认的人里有他自己，写“你”排第一（5.31 节）', async (t) => {
  const get = await d1(t);
  const [{ pools }, { people }, capacity] = await Promise.all([get('/pools'), get('/people'), get('/capacity?level=pool')]);
  const me = people.find((person: any) => person.name === '开发组长甲').id;
  const tail = (text: string) => text.slice(text.indexOf('。') + 1);
  // 有别人：你和测试组长甲
  assert.equal(tail(intentReceipt(intents, pools, capacity, people, { train: '27.04', me })), '你和测试组长甲分配以后才占人，你们首页“今天要做”里有这几条。');
  // 只有他自己：只留开发甲组的两段
  const own = intents.filter((row) => row.pool === 'P-001');
  assert.equal(tail(intentReceipt(own, pools, capacity, people, { train: '27.04', me })), '你分配以后才占人，你首页“今天要做”里有这几条。');
  // 组长不到 3 级换成能确认的人，同样处理：开发组长甲是第 2 档里的人
  const permissions = { levels: [{ level: 3, holders: { people: [{ id: me, name: '开发组长甲' }, { id: '姓名:开发经理乙', name: '开发经理乙' }] } }] };
  const finder = assignFinder(permissions, people);
  assert.match(tail(intentReceipt(intents, pools, capacity, people, { train: '27.04', finder, me })), /^你和.+分配以后才占人，你们首页/);
  // 看的人不在要确认的人里，照旧第三人称
  assert.equal(tail(intentReceipt(intents, pools, capacity, people, { train: '27.04', me: '姓名:开发经理乙' })), '开发组长甲、测试组长甲分配以后才占人，他们首页“今天要做”里有这几条。');
});

test('F-57 / H-45 接纳框的意向提示块：组长里有看的人自己，写“你”排第一，同接纳回执（5.31 节补定）', async (t) => {
  const get = await d1(t);
  const [{ pools }, { people }] = await Promise.all([get('/pools'), get('/people')]);
  const me = people.find((person: any) => person.name === '开发组长甲').id;
  const tail = (text: string) => text.slice(text.indexOf('不切也行，'));
  assert.equal(tail(intentHint(intents, pools, '确认排期', people, undefined, me)), '不切也行，你和测试组长甲以后在首页分配。');
  assert.equal(tail(intentHint(intents.filter((row) => row.pool === 'P-001'), pools, '确认排期', people, undefined, me)), '不切也行，你以后在首页分配。');
  assert.equal(tail(intentHint(intents, pools, '确认排期', people)), '不切也行，开发组长甲、测试组长甲以后在首页分配。');
});

test('F-57 / H-45 没身份时接纳、在选身份框里选了组长：回执按选完的身份写“你”（N-03）', source, () => {
  // 选身份框选完以后 execute 拿到的是 active（选完身份的 env），回执的 me 要取它，不取打开抽屉时的 env
  const drawer = readFileSync(join(process.cwd(), 'src', 'web', 'index.tsx'), 'utf8').split('// 接纳时留成意向的，回执接一句（W-72）')[1].split('\n')[1];
  assert.match(drawer, /intentReceipt\(.*me: active\.actor\?\.id \}\)/);
  assert.doesNotMatch(drawer, /env\.actor/);
});

test('F-57 / H-45 补截图：确认承接抽屉负责人选中“不填”、看的人是负责人写“你的”；接纳框全是意向不挂“依据不完整”', async (t) => {
  const get = await d1(t);
  const [{ item }, { people }, { pools }] = await Promise.all([get('/items/SW-0007', '开发组长甲'), get('/people'), get('/pools')]);
  // 需求 C 的开发意向：一个人都没指定，接口给的 owner 是池的组长（算出来的）。下拉只有“不填（开发组长甲，池的组长）”一项，初值要是“不填”
  const dev = item.assignments.find((row: any) => row.phase === '开发' && row.poolId === 'P-001');
  assert.deepEqual([dev.named ?? [], dev.owner], [[], '姓名:开发组长甲']);
  assert.equal(ownerIn(dev), null);
  assert.equal(ownerIn({ named: ['姓名:开发 6', '姓名:开发 7'], owner: '姓名:开发 7' }), '姓名:开发 7');
  // 看预览的人就是负责人：写“你的‘我的承接’多一条”，不写他的名字；别人看照旧写名字
  const names = (id: string) => people.find((person: { id: string }) => person.id === id)?.name ?? id;
  const row = { ...dev, pool: dev.poolId, owner: ownerIn(dev), confirmed: true };
  const mine = focusPreview({ item, row, cells: [], names, leader: '开发组长甲', viewer: '姓名:开发组长甲', waitingOn: '姓名:开发组长甲' });
  assert.ok(mine.includes('你的“我的任务”多一条。') && !mine.includes('开发组长甲的“我的任务”多一条。'), JSON.stringify(mine));
  assert.ok(focusPreview({ item, row, cells: [], names, leader: '开发组长甲', viewer: '姓名:开发经理乙', waitingOn: '姓名:开发组长甲' }).includes('开发组长甲的“我的任务”多一条。'));
  // 接纳框三段都是意向（原型 v11-intent.html 的 only）：顶上琥珀“还没排定　还没有已确认的上车承接”，不挂“依据不完整：还有 2 条承接没分配”
  const rows = intents.map((one) => ({ ...one, key: one.id }));
  const trial = await get('/trials', '开发经理乙', { itemId: 'SW-0006', withTrain: true, variants: true, assignments: rows });
  const block = trialBlock(trial, rows, undefined, { verb: '接纳以后', committed: '27.04', pools })!;
  assert.deepEqual([trialHead(block, false).text, trialHead(block, false).tone, block.incomplete], ['算出来　还没排完　还没有已分配的任务', 'warn', '']);
  // 开发确认了、测试还是意向的照旧挂（7.6 节“能算出下限”）
  const part = rows.map((one) => one.phase === '开发' ? { ...one, confirmed: true } : one);
  const partBlock = trialBlock(await get('/trials', '开发经理乙', { itemId: 'SW-0006', withTrain: true, variants: true, assignments: part }), part, undefined,
    { verb: '接纳以后', committed: '27.04', pools })!;
  assert.equal(partBlock.incomplete, '还有 1 个任务没分配');
  // 意向的池的还剩取承诺的那一班（同回执，R-20）：选了 27.04 写 27.04 的数
  const capacity = await get('/capacity?level=pool');
  const cells = intentCells(intents, pools, capacity, { verb: '接纳以后', train: '27.04' });
  const left = capacity.windows.find((window: any) => window.train === '27.04').pools['P-001'].people;
  assert.deepEqual([cells[0].label, cells[0].before], ['接纳以后 27.04 开发甲组还可安排', left]);
});

test('R-06 / R-28 确认承接的预览：下一班不变、类别合计、首页那条没了、通知', async (t) => {
  const get = await d1(t);
  await get('/items/SW-0006/accept', '开发经理乙', { withTrain: true, committedTrain: '27.04', reason: '排序会接纳', assignments: intents });
  const [{ item }, { people }, capacity] = await Promise.all([get('/items/SW-0006', '开发组长甲'), get('/people'), get('/capacity?level=pool')]);
  const row = { ...item.assignments.find((one: any) => one.phase === '开发'), confirmed: true };
  row.pool = row.poolId;
  // 写入的预览不要求原因（同改剩余天数，预览不校验原因），带回影响和通知
  const preview = await get('/items/SW-0006/assignments?preview=true', '开发组长甲', { assignments: [{ ...row, pool: row.poolId }] });
  assert.ok(Array.isArray(preview.notices));
  const names = (id: string) => people.find((person: { id: string }) => person.id === id)?.name ?? id;
  const moved = preview.impact.trains.find((train: any) => train.pools.some((pool: any) => pool.pool === 'P-001' && pool.people[0] !== pool.people[1]));
  const pool = moved.pools.find((one: any) => one.pool === 'P-001');
  const cells = [{ label: `确认以后 ${moved.train} 开发甲组还剩`, before: pool.people[0], after: pool.people[1] }];
  const lines = focusPreview({ item, row, cells, names, leader: '开发组长甲', impact: preview.impact, capacity, viewer: '姓名:开发组长甲', waitingOn: '姓名:开发组长甲' });
  const windows = capacity.windows.map((window: any) => window.train);
  const next = windows[windows.indexOf(moved.train) + 1];
  const fmt = (n: number) => String(Math.round(n * 10) / 10);
  const nextChanged = preview.impact.trains.some((train: any) => train.train === next && train.pools.some((one: any) => one.pool === 'P-001' && one.people[0] !== one.people[1]));
  // 原型：“27.03 开发甲组还剩 3 → 1 人；27.04 不变（4 人）。开发合计 7.4 → 5.4 人。”
  assert.equal(lines[0], `${moved.train} 开发甲组还剩 ${fmt(pool.people[0])} → ${fmt(pool.people[1])} 人`
    + `${nextChanged ? '' : `；${next} 不变（${fmt(capacity.windows.find((window: any) => window.train === next).pools['P-001'].people)} 人）`}`
    + `。开发合计 ${fmt(moved.dev.people[0])} → ${fmt(moved.dev.people[1])} 人。`);
  assert.ok(lines.includes('你首页“今天要做”里这一条没了。'));
  // 看的人不是等着确认的人：写那个人的名字
  assert.ok(focusPreview({ item, row, cells, names, impact: preview.impact, capacity, viewer: '姓名:开发经理乙', waitingOn: '姓名:开发组长甲' })
    .includes('开发组长甲首页“今天要做”里这一条没了。'));
  // 回执不写这一句（没给看的人）
  assert.ok(!focusReceipt({ item, row, pool: '开发甲组', cells, names, leader: '开发组长甲' }).includes('要你处理的'));
  // 通知块：有人收的写“通知 · N 人，每人一条”，没人收的写“不发通知”
  assert.equal(noticeBlock(preview.notices).head, preview.notices.length ? `通知 · ${preview.notices.length} 人，每人一条` : '不发通知');
  assert.equal(noticeBlock([]).head, '不发通知');
});
