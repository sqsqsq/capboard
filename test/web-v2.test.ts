import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { config } from './support/d1.ts';
import { boardOrder, day, daySpan, slash, slashSpan, stamp, people, statusTone, boardCard, identityGroups, itemDates, queueRow, peopleView, trialBlock, trialCell, itemDetail, mineRows, overloadTip, productRow, roleLevelRows, todoRows, trainCard, trainDetail, trainRows } from '../src/web/v2-view.ts';
import { writeMetric } from '../src/web/receipt-metric.ts';

// 发布包里也跑这些测试，那里没有源码，源码检查跳过。
const web = join(process.cwd(), 'src', 'web');
const source = { skip: !existsSync(web) && '没有源码' };

/** 从 `<tag` 起，按花括号深度找到开始标签的结尾。 */
function openingTags(source: string, tag: string): string[] {
  const tags: string[] = [];
  for (let start = source.indexOf(`<${tag}`); start >= 0; start = source.indexOf(`<${tag}`, start + 1)) {
    let depth = 0;
    let end = start;
    for (; end < source.length; end++) {
      if (source[end] === '{') depth++;
      else if (source[end] === '}') depth--;
      else if (source[end] === '>' && depth === 0) break;
    }
    tags.push(source.slice(start, end + 1));
  }
  return tags;
}

test('F-02 角色和等级页每行显示接口给的等级', () => {
  const levels = { 产品: 1, 开发: 2, SE: 2, 测试: 2, 'SE 组长': 3, 测试经理: 3, 测试组长: 3, 开发经理: 4, 开发组长: 4, 管理员: 5 };
  assert.deepEqual(roleLevelRows(levels).map(({ role, text }) => `${role} ${text}`), [
    '产品 1 级', '开发 2 级', 'SE 2 级', '测试 2 级', 'SE 组长 3 级', '测试经理 3 级', '测试组长 3 级', '开发经理 4 级', '开发组长 4 级', '管理员 5 级',
  ]);
});

test('F-02 网页源码：下拉不用 defaultValue', source, () => {
  for (const file of readdirSync(web).filter((name) => name.endsWith('.tsx'))) {
    const text = readFileSync(join(web, file), 'utf8');
    const bad = openingTags(text, 'select').filter((tag) => tag.includes('defaultValue'));
    assert.deepEqual(bad, [], `${file} 的 <select> 用了 defaultValue`);
  }
});

test('F-13 第二版的影响不进第一版回执的取数，不抛错', () => {
  const impact = { trains: [{ train: '27.03', se: {}, dev: {}, test: {}, pools: [] }], itemTrains: [], newDelays: [], newOverloads: [] };
  assert.doesNotThrow(() => writeMetric(impact));
});

/** K-02：开发甲组 3 人 15 人天，测试 1 人 3 人天，开发甲组 3 人配合测试，承诺 27.03。 */
const acceptK02 = { baseVersion: 73, withTrain: true, committedTrain: '27.03', reason: '排序会接纳', assignments: [
  { id: 'SW-0006-1', phase: '开发', pool: 'P-001', people: 3, pct: 100, personDays: 15, confirmed: true },
  { id: 'SW-0006-2', phase: '测试', pool: 'P-002', people: 1, pct: 100, personDays: 3, predecessors: ['SW-0006-1'], confirmed: true },
  { id: 'SW-0006-3', phase: '配合测试', pool: 'P-001', people: 3, pct: 100, follows: ['SW-0006-2'], span: '全程', confirmed: true }] };

/** D1 体验数据，今天 2027-03-04；返回按身份取接口的函数。 */
async function d1(t: TestContext) {
  const clock = createClock(undefined, () => new Date('2027-03-04T02:00:00Z'));
  const store = await SQLiteStore.open(':memory:', clock);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar: config, instance: '体验', logError: (_, error) => t.diagnostic(String(error)) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  return async (path: string, name?: string, data?: object) => (await fetch(`http://127.0.0.1:${address.port}/api/v1${path}`, {
    method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
    headers: { ...name ? { 'X-Capboard-User': encodeURIComponent('姓名:' + name) } : {}, ...data ? { 'Content-Type': 'application/json' } : {} } })).json();
}

test('F-08 / K-02 首页班次卡：三栏还剩，接入组超载写在开发栏下面，接纳以后开发 4.4', async (t) => {
  const get = await d1(t);
  const capacity = await get('/capacity');
  const window = capacity.windows[0];
  const card = trainCard(window, capacity.pools, capacity.overloads, capacity.trains.find((row: { train: string }) => row.train === window.train)?.seal);
  assert.equal(card.kicker, '27.03 班 · 3 月 15 日（周一）封版 · 还有 8 个工作日');
  assert.deepEqual(card.columns.map(({ label, value, note }) => `${label} ${value} ${note}`), [
    'SE 还剩 1.5 到封版前每天都有', '开发还剩 7.4 接入组 3 月 4～9 日超载 0.1 人', '测试还剩 4 到封版前每天都有']);
  assert.equal(card.columns[1].tip, '7.4 是三个开发池加起来的。接入组自己不够，别的池的人不能顶。');
  assert.equal(card.link, '看 27.03 每个池哪天空 →');
  await get('/items/SW-0006/accept', '开发经理乙', acceptK02);
  const after = await get('/capacity');
  assert.equal(trainCard(after.windows[0], after.pools, after.overloads).columns[1].value, 4.4);
});

test('F-43 / K-02 首页要你处理的：开发经理两行，接入组长一行，产品没有', async (t) => {
  const get = await d1(t);
  const capacity = await get('/capacity');
  const { people } = await get('/people');
  const rows = async (name: string) => {
    const actor = people.find((person: { id: string }) => person.id === '姓名:' + name);
    const [board, queue, load] = await Promise.all([get('/board?types=需求,专项,穿刺', name), get('/queue', name), get('/capacity/load?days=10', name)]);
    return todoRows({ roles: actor.roles, actor, pools: capacity.pools, items: board.items, queue, load });
  };
  const overload = '接入组未来 10 个工作日会超载｜3 月 4～9 日每天超载 0.1 人：配置 E 60%、需求 F 50% 叠在一起，需求 F 是接入组长甲硬派的';
  assert.deepEqual((await rows('开发经理乙'))!.rows.map((row) => `${row.title}｜${row.sub}`), [
    '15 人天的新事务等你接纳｜产品甲提 · 还没定哪个组接，接纳时选池', overload]);
  assert.deepEqual((await rows('接入组长甲'))!.rows.map((row) => `${row.title}｜${row.sub}`), [overload]);
  const product = (await rows('产品甲'))!;
  assert.deepEqual(product.rows, []);
  assert.equal(product.empty, '没有。你提的需求要延期、超期或被退回时，会出现在这里。');
});

test('F-08 首页我提的：下一行谁在做、上车写法', async (t) => {
  const get = await d1(t);
  const board = await get('/board?types=需求,专项,穿刺', '产品甲');
  const view = (name: string) => productRow(board.items.find((item: { name: string }) => item.name === name));
  assert.deepEqual(view('大需求 A'), { who: '开发 1、2、3 · 测试 1', now: '开发中', tone: 'run', board: { text: '✓ 能上 27.04', tone: 'ok', sub: '和承诺一致' } });
  assert.equal(view('需求 C').who, 'SE 1 在做设计 · 开发、测试还没排');
  assert.deepEqual(view('需求 C').board, { text: '预计至少 27.03', tone: '', sub: '承诺 27.04 · ', warn: true });
  assert.deepEqual(view('15 人天的新事务'), { who: '开发 3 人 × 5 天，测试 1 人 × 3 天', now: '排第 1，等接纳', tone: '', board: { text: '接纳时定', tone: '', sub: '还没定哪个组接' } });
  assert.deepEqual(view('年度专项').board, { text: '不随火车', tone: 'faint', sub: '12 月 31 日做完' });
});

test('F-40 我的承接：一行两行字，配合测试不出按钮', async (t) => {
  const get = await d1(t);
  const [{ assignments }, board] = await Promise.all([get('/me/assignments', '开发 5'), get('/board?types=需求,专项,穿刺', '开发 5')]);
  assert.deepEqual(mineRows(assignments, board.items).map(({ view }) => [view.title, view.sub, view.status, view.action]), [
    ['需求 B · 开发', '开发甲组 · 1 人 × 100% · 2 月 22 日开始 · 计划 3 月 5 日做完 · 还剩 2 人天', '进行中', 'finish'],
    ['需求 B · 配合测试', '跟测试 2 测需求 B · 3 月 8～10 日 · 测试结束它就结束，不用单独点', '3 月 8 日开始', undefined]]);
  const [se, tester] = await Promise.all([get('/me/assignments', 'SE 1'), get('/me/assignments', '测试 1')]);
  const seRow = mineRows(se.assignments, board.items)[0].view;
  assert.match(seRow.sub, /还剩 3 人天$/);
  assert.equal(seRow.action, 'finish');
  const testRow = mineRows(tester.assignments, board.items)[0].view;
  assert.match(testRow.sub, /计划 3 月 19 日开始、4 月 9 日做完/);
  assert.deepEqual([testRow.status, testRow.action], ['未开始', 'start']);
});

test('F-08 / K-01 / K-07 班次详情：结论、三块、池的顺序、按人数的池一条一行、待确认池、上车', async (t) => {
  const get = await d1(t);
  const [capacity, overview, board] = await Promise.all([get('/capacity?train=27.03&level=person'), get('/overview'), get('/board?types=需求,专项,穿刺', '开发经理乙')]);
  const view = trainDetail(capacity, overview.trains.find((row: { train: string }) => row.train === '27.03'), board.items);
  assert.equal(view.conclusion, '还剩 SE 1.5 人、开发 7.4 人、测试 4 人。最紧的是接入组：3 月 4～9 日每天超载 0.1 人。');
  assert.deepEqual(view.blocks.map((block) => `${block.category} ${block.head} ${block.pools.map((pool) => pool.name).join('、')}`),
    ['SE 1 个池 · 还剩 1.5 人 SE 组', '开发 3 个池 · 还剩 7.4 人 接入组、开发甲组、云组', '测试 2 个池 · 还剩 4 人 测试、测试二组']);
  const [se, dev, test] = view.blocks;
  assert.equal(se.pools[0].change, '3 月 9 日起 2.5 人：SE 1 设计做完');
  assert.deepEqual(se.pools[0].rows.map((row) => row.tail), ['需求 C 设计，到 3/8', '', '只投入 50%']);
  const [access, devA, cloud] = dev.pools;
  assert.deepEqual([access.source, access.value, access.change, access.bar.tip], ['按人数 2 人 × 50%', -0.1, '3 月 10 日 0.4 人，3 月 11 日起 1 人', '已占 5 / 共 8 · 空 3 人天']);
  assert.deepEqual(access.rows.map((row) => [row.name, row.tail, row.cells.map((cell) => cell.fill).join(' ')]),
    [['配置 E', '60%，到 3/10', '60 60 60 60 60 0 0 0'], ['需求 F', '50%，到 3/9 · 硬派', '50 50 50 50 0 0 0 0']]);
  assert.deepEqual(access.counts, [-0.1, -0.1, -0.1, -0.1, 0.4, 1, 1, 1]);
  assert.equal(access.note, '按人数的池不分到人：一条承接一行，格子按比例填。需求 F 是接入组长甲硬派的，原因“赶 27.03 封版”。');
  assert.deepEqual([devA.value, devA.change, devA.bar.tip, devA.mini], [3, '3 月 11 日起 4 人：开发 5 忙完需求 B', '已占 37 / 共 64 · 空 27 人天', false]);
  assert.equal(devA.bar.parts.find((part) => part.name === '需求 B')?.tip, '需求 B：5 人天（开发 2，配合测试 3）');
  assert.equal(devA.rows[4].tail, '需求 B 开发到 3/5，配合测试 3/8～3/10');
  assert.deepEqual(devA.intents, [{ tag: '需求 C 意向', text: '2 人、10 人天，开发组长甲还没分配，不占人。', href: '#items/SW-0007' }]);
  assert.deepEqual([cloud.mini, cloud.source, cloud.value, cloud.intents.map((row) => row.tag)], [true, '按成员 5 人', 4.5, ['需求 C 意向']]);
  assert.equal(dev.pending, '开发（待确认池）有 2 条意向等认领：15 人天的新事务的开发、配合测试');
  assert.deepEqual([test.pools[0].value, test.pools[0].change, test.pools[0].bar.tip, test.pools[0].counts.join(' '), test.pools[1].mini],
    [2, '3 月 11 日起 3 人：测试 2 测完需求 B', '已占 3 / 共 24 · 空 21 人天', '3 3 2 2 2 3 3 3', true]);
  assert.equal(test.pools[0].rows[1].tail, '需求 B，3/8～3/10');
  assert.equal(test.pending, '测试（待确认池）有 1 条意向等认领：15 人天的新事务的测试');
  assert.equal(view.fullTest, '封版以后 3 月 16～18 日是 27.03 的全量测试，测试全员在测。');
  assert.deepEqual(view.boarding.names.map((row) => row.name + (row.warn ? '!' : '')), ['需求 B', '需求 F', '需求 C!']);
  assert.equal(view.boarding.sub, '最晚 3 月 10 日做完，离封版还有 3 个工作日 · 需求 C 还有组没排定，承诺的是 27.04');
  await get('/items/SW-0006/accept', '开发经理乙', acceptK02);
  const [after, overviewAfter] = await Promise.all([get('/capacity?train=27.03&level=person'), get('/overview')]);
  const accepted = trainDetail(after, overviewAfter.trains.find((row: { train: string }) => row.train === '27.03'), board.items);
  const pool = (name: string) => accepted.blocks.flatMap((block) => block.pools).find((row) => row.name === name)!;
  assert.deepEqual([pool('开发甲组').value, pool('开发甲组').bar.tip, pool('测试').bar.tip], [0, '已占 61 / 共 64 · 空 3 人天', '已占 6 / 共 24 · 空 18 人天']);
});

test('F-08 班次页：接下来四班各还剩几人，瓶颈池写在那一类下面', async (t) => {
  const get = await d1(t);
  const [overview, capacity] = await Promise.all([get('/overview'), get('/capacity')]);
  const view = trainRows(overview.trains, capacity.pools, '2027-03-04');
  assert.deepEqual(view.rows.map((row) => [row.train, row.sub, row.columns.map((column) => column.value).join(' '), row.boarding.map((item) => item.name + (item.incomplete ? '!' : '')).join('、')]), [
    ['27.03', '3 月 15 日封版 · 还有 8 个工作日', '1.5 7.4 4', '需求 B、需求 F、需求 C!'],
    ['27.04', '4 月 13 日封版', '2.5 9.5 4', '大需求 A'],
    ['27.05', '5 月 13 日封版', '2.5 12.5 5', ''],
    ['27.06', '6 月 15 日封版', '2.5 12.5 5', '']]);
  assert.deepEqual(view.rows[0].columns.map((column) => column.bottleneck), ['', '接入组 3 月 4～9 日超载 0.1 人', '']);
  assert.equal(view.rows[0].columns[1].tip, '7.4 是各开发池加起来的；接入组自己不够，别的池的人不能顶');
  assert.equal(view.note, '测试人数不算前一班全量测试的日子。27.05 起还没有需求排进去，人数只是上限。');
});

test('F-35 / V-01 需求看板的卡片：四层的字', async (t) => {
  const get = await d1(t);
  const [board, { pools }, capacity] = await Promise.all([get('/board'), get('/pools'), get('/capacity')]);
  const card = (name: string) => {
    const item = board.items.find((row: { name: string }) => row.name === name);
    return boardCard(item, pools, overloadTip(item, capacity.overloads, capacity.windows[0].days));
  };
  const fresh = card('15 人天的新事务');
  assert.deepEqual([fresh.status, fresh.intents, fresh.train.text, fresh.accept, fresh.groups],
    ['排第 1 · 产品甲 3 月 3 日提', ['开发 3 人 · 池未定', '测试 1 人 · 池未定', '配合测试 · 池未定'], '接纳时定班次', true, '']);
  const c = card('需求 C');
  assert.deepEqual([c.status, c.marks, c.lines, c.intents, c.train.text, c.groups, c.accept], ['设计中', [{ text: '依据不完整', tone: 'warn', tip: '还有 3 条承接没分配' }],
    ['设计 · SE 组 · SE 1 · 3/4～3/8'], ['开发甲组 意向', '云组 意向', '测试 · 池未定'], '承诺 27.04 · 预计至少 27.03', '1/4 组', false]);
  const a = card('大需求 A');
  assert.deepEqual([a.lines, a.train, a.groups], [['开发 · 开发甲组 · 开发 1 等 3 人 · 到 3/18', '测试 · 测试 · 测试 1 · 3/19～4/9', '配合测试 · 开发甲组 · 3/19～4/9'],
    { text: '✓ 27.04', tone: 'ok' }, '2/2 组']);
  const f = card('需求 F');
  assert.deepEqual([f.marks, f.lines, f.train.text, f.groups], [[{ text: '超载', tone: 'bad', tip: '接入组 3 月 4～9 日每天超载 0.1 人' }],
    ['开发 · 接入组 · 50% · 3/4～3/9 · 硬派'], '✓ 27.03', '1/1 组']);
  assert.deepEqual([card('配置 E').lines, card('配置 E').train.text, card('配置 E').marks[0].tip], [['开发 · 接入组 · 60% · 3/4～3/10'], '不随火车', '接入组 3 月 4～9 日每天超载 0.1 人']);
});

test('F-35 / F-40 / V-01 需求 C 的需求详情：结论、琥珀行、格子、承接、这条需求、变更记录', async (t) => {
  const get = await d1(t);
  const [{ item, history }, overview] = await Promise.all([get('/items/SW-0007', '开发经理乙'), get('/overview')]);
  const dates = itemDates(item, overview.trains, '2027-03-04');
  assert.deepEqual([dates[0], dates.at(-1), dates.length], ['2027-03-04', '2027-03-15', 8]);
  const view = itemDetail(item, history, dates);
  assert.equal(view.head, 'SW-0007 · 需求 · 产品甲 3 月 4 日提');
  assert.equal(view.verdict, '预计至少 27.03，承诺 27.04');
  assert.equal(view.reason, '现在只排了设计：SE 1 3 月 8 日做完。开发、测试排定以后，预计才算得准。');
  assert.equal(view.gap, '还有 3 条承接没分配——开发甲组、云组、测试');
  assert.deepEqual(view.grid.map((row) => [row.name, row.tail, row.cells.map((cell) => cell.fill > 0 ? 't' : cell.fill < 0 ? 'i' : 'f').join('')]), [
    ['设计', 'SE 1，到 3/8', 'tttfffff'], ['开发甲组', '意向 2 人，还没排', 'iiiiiiii'], ['云组', '意向，还没排', 'iiiiiiii'], ['测试', '意向，池未定', 'iiiiiiii']]);
  assert.deepEqual(view.lines.map((line) => [line.title, line.sub, line.status, line.action]), [
    ['设计 · SE 组 · SE 1', '1 人 × 100% · 3 人天 · 3 月 4～8 日 · 3 月 4 日开始', '进行中', 'finish'],
    ['开发 · 开发甲组', '2 人 · 10 人天 · 还没排日子', '等开发组长甲分配', ''],
    ['开发 · 云组', '人数和人天没写 · 还没排日子', '等组长乙分配', ''],
    ['测试 · 池未定', '人数和人天没写', '分配时选池', '']]);
  assert.equal(view.card, '普通 · 3 月 4 日起可开工 · 随火车发布 · 估 20 人天');
  assert.equal(view.commitment, '27.04 · 开发经理乙 3 月 4 日 09:22 接纳时定');
  assert.deepEqual([view.history.length, view.history[0].text], [3, '3 月 4 日 09:23 SE 1 点了开始设计']);
});

test('F-36 / K-02 接纳框的试算：每行结果、结果块、做完那一句', async (t) => {
  const get = await d1(t);
  const rows = acceptK02.assignments.map((row) => ({ ...row, key: row.id }));
  const [response, capacity] = await Promise.all([get('/trials', '开发经理乙', { itemId: 'SW-0006', baseVersion: 73, withTrain: true, variants: true,
    assignments: rows }), get('/capacity?train=27.03&level=pool')]);
  assert.deepEqual(rows.map((row) => trialCell(row, response).text), ['3/4～3/10', '3/11～3/15', '3/11～3/15 · 跟测试']);
  const block = trialBlock(response, rows.map((row) => ({ ...row, pool: row.pool })), capacity, { verb: '接纳以后', committed: '27.03' })!;
  assert.deepEqual(block.cells.map(({ label, before, after, tone, note }) => [label, before, after, tone, note]), [
    ['接纳以后 27.03 开发甲组还剩', 3, 0, 'warn', '3 月 11 日起 1 人'], ['测试还剩', 2, 2, '', '3 月 11～15 日占 1 人']]);
  assert.deepEqual(block.done, { text: '3 月 15 日做完 · 预计 27.03 · 离封版 0 个工作日', warn: '晚一天就赶不上' });
  assert.deepEqual([block.incomplete, block.delay], ['', '']);
});

test('F-37 / V-08 分配以后马上提示预计延期，仍标依据不完整', async (t) => {
  const get = await d1(t);
  const intents = acceptK02.assignments.map(({ pool, ...row }) => ({ ...row, pool: row.phase === '测试' ? 'P-004' : 'P-003', confirmed: false }));
  await get('/items/SW-0006/accept', '开发经理乙', { ...acceptK02, assignments: intents });
  const rows = intents.map((row) => row.phase === '开发' ? { ...row, key: row.id, pool: 'P-006', side: '云侧', confirmed: true } : { ...row, key: row.id });
  const [response, capacity] = await Promise.all([get('/trials', '开发经理乙', { itemId: 'SW-0006', baseVersion: 74, withTrain: true, assignments: [rows[0]] }),
    get('/capacity?train=27.04&level=pool')]);
  assert.equal(trialCell(rows[0], response).text, '3/4～3/10');
  const block = trialBlock(response, rows, capacity, { verb: '分配以后', committed: '27.03' })!;
  assert.deepEqual([block.delay, block.incomplete], ['预计延期：承诺 27.03，预计 27.04', '依据不完整：还有 1 条承接没分配']);
});

test('F-12 / K-12 排序会排队一行：待确认池不试算，填了池的写上哪一班', async (t) => {
  const get = await d1(t);
  const [queue, board] = await Promise.all([get('/queue', '开发经理乙'), get('/board', '开发经理乙')]);
  const item = (id: string) => board.items.find((row: { id: string }) => row.id === id);
  assert.deepEqual(queueRow(queue.waiting[0], item('SW-0006'), ['27.03', '27.04']),
    { sub: '产品甲 · 开发 3 人 × 5 天，测试 1 人 × 3 天', trial: { text: '还没定哪个组接', tone: 'warn', sub: '接纳时选池' } });
  const placed = { id: 'SW-0006', trial: { feasible: true, finish: '2027-03-15', train: '27.03', margin: 0 } };
  assert.deepEqual(queueRow(placed, item('SW-0006'), ['27.03', '27.04']).trial, { text: '上 27.03 · 3 月 15 日完成', tone: '', sub: '没有余量：晚一天开工就到 27.04' });
  assert.equal(queueRow({ id: 'X' }, { assignments: [] }).trial.text, '没填承接');
});

test('F-42 人力页：结论、每天还剩几人、池表、负载、展开开发甲组', async (t) => {
  const get = await d1(t);
  const [capacity, board] = await Promise.all([get('/capacity?level=person', '开发经理乙'), get('/board?types=需求,专项,穿刺', '开发经理乙')]);
  const load = await get(`/capacity/load?from=${capacity.from}&to=${capacity.to}`, '开发经理乙');
  const view = peopleView(capacity, load, board.items, '27.03 窗口', '2027-03-04', '2027-03-15');
  assert.equal(view.lead + view.bad, '接入组最紧：3 月 4～9 日每天超载 0.1 人');
  assert.equal(view.summary, '27.03 窗口每天至少还剩 SE 1.5、开发 7.4、测试 4 人。');
  assert.deepEqual(view.head.slice(0, 2), ['3/4 今天', '3/5']);
  assert.equal(view.head.at(-1), '3/15 封版');
  assert.deepEqual(view.chart.map((row) => [row.name, row.values, row.tail]), [
    ['SE', [1.5, 1.5, 1.5, 2.5, 2.5, 2.5, 2.5, 2.5], '满额 2.5 人'],
    ['开发', [7.4, 7.4, 7.4, 7.4, 7.9, 9.5, 9.5, 9.5], '满额 13.5 人'],
    ['其中接入组', [-0.1, -0.1, -0.1, -0.1, 0.4, 1, 1, 1], '满额 1 人'],
    ['测试', [5, 5, 4, 4, 4, 5, 5, 5], '满额 5 人']]);
  assert.deepEqual(view.table.flatMap((group) => group.pools.map((row) => [row.name, row.value, row.tight, row.over])), [
    ['SE 组', 1.5, '3/4～3/8', ''], ['接入组', -0.1, '3/4～3/9', '4 天'], ['开发甲组', 3, '3/4～3/10', ''], ['云组', 4.5, '都空着', ''],
    ['测试', 2, '3/8～3/10', ''], ['测试二组', 2, '都空着', '']]);
  assert.equal(view.table[1].pools.find((row) => row.name === '接入组')!.sub, '按人数 2 人 × 50% · 组长 接入组长甲');
  assert.equal(view.table[0].pools[0].sub, '按成员 3 人 · 组长 SE 组长甲');
  assert.equal(view.table[1].tip, '产能 108 · 已占 42 · 剩余 66 人天 · 每天至少还剩 7.4 人');
  assert.equal(view.table[1].pools[1].tip, '每天产能 8 人 · 产能 64 · 已占 37 · 剩余 27 人天');
  assert.deepEqual(view.loads.rows.map((row) => [row.name, row.load, row.amount]), [
    ['接入组', '62.5%', '5 / 8 人天'], ['开发甲组', '57.8%', '37 / 64 人天'], ['SE 组', '15%', '3 / 20 人天'], ['测试', '12.5%', '3 / 24 人天'], ['云组、测试二组', '0%', '']]);
  assert.deepEqual(view.loads.people, []);
  assert.deepEqual(view.bars('P-001').map((row) => [row.name, row.segments.map((bar) => `${bar.from}+${bar.span} ${bar.text}`), row.tail]), [
    ['开发 1～3', ['0+8 大需求 A · 100%'], '到 3/18'], ['开发 4', ['0+8 年度专项 · 100%'], '到 12/31'],
    ['开发 5', ['0+2 需求 B 开发', '2+3 需求 B 配合测试'], '3/11 起空'], ['开发 6～8', [], '']]);
});

test('F-35 第二版的样式不用 rem、Canvas、半透明灰，页面上不出通用的空状态', source, () => {
  const css = readFileSync(join(web, 'style.css'), 'utf8');
  assert.doesNotMatch(css, /\d(\.\d+)?rem\b|Canvas|rgba\(127/);
  const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
  const v2 = tsx.split(/\n(?=function )/).filter((part) => /^function V2/.test(part));
  for (const part of v2) assert.doesNotMatch(part, /<Table (?![^>]*empty=)/, part.slice(0, part.indexOf('(')));
});

test('F-42 悬停一律用深色浮层：网页上的元素不用 title 提示，第二版不再用 .v2-* 样式', source, () => {
  for (const file of readdirSync(web).filter((name) => name.endsWith('.tsx'))) {
    assert.doesNotMatch(readFileSync(join(web, file), 'utf8'), /<[a-z][a-z0-9]*\b[^<>{}]*\stitle=/, file);
  }
  assert.doesNotMatch(readFileSync(join(web, 'style.css'), 'utf8'), /\.v2-/);
});

const spec = join(process.cwd(), 'docs', '输出', '工具详细设计说明书.md');
test('第二版新词的悬停原文和说明书 5.12 节的表一致', { skip: !existsSync(spec) && '没有说明书' }, async () => {
  const { terms } = await import('../src/web/terms.ts');
  const text = readFileSync(spec, 'utf8');
  const table = text.slice(text.indexOf('第二版新词（2026-12-10'), text.indexOf('**视觉规范**'));
  const rows = [...table.matchAll(/^\| (\S+) \| (.+) \|$/gm)].filter(([, name]) => name !== '名词' && !name.startsWith('-'));
  assert.equal(rows.length, 11);
  for (const [, name, tip] of rows) assert.equal((terms as Record<string, string>)[name], tip, name);
  assert.doesNotMatch(Object.values(terms).join(''), /版本经理/);
});

test('F-01 / H-08 选身份框：按姓名或工号就地筛，按池分组，不占池放最后', async (t) => {
  const get = await d1(t);
  const { people } = await get('/people');
  assert.deepEqual(identityGroups(people, '开发 5').map((group) => [group.name, group.rows.map((row) => row.name)]), [['开发甲组', ['开发 5']]]);
  const all = identityGroups(people, '');
  assert.equal(all.at(-1)!.name, '不占池');
  assert.equal(all.reduce((sum, group) => sum + group.rows.length, 0), people.length);
  const empNo = people.find((row: { empNo?: string }) => row.empNo)?.empNo;
  if (empNo) assert.ok(identityGroups(people, empNo).some((group) => group.rows.some((row) => row.empNo === empNo)));
});

test('F-35 / F-40 / F-42 日期、负号、状态圆点全站一个写法', () => {
  assert.equal(day('2027-03-04'), '3 月 4 日');
  assert.equal(daySpan('2027-03-04', '2027-03-08'), '3 月 4～8 日');
  assert.equal(daySpan('2027-03-30', '2027-04-02'), '3 月 30 日～4 月 2 日');
  assert.equal(daySpan('2027-03-04', '2027-03-04'), '3 月 4 日');
  assert.equal(slash('2027-03-04'), '3/4');
  assert.equal(slashSpan('2027-03-04', '2027-03-08'), '3/4～3/8');
  assert.equal(slashSpan('2027-03-30', '2027-04-02'), '3/30～4/2');
  assert.equal(stamp('2027-03-04T09:23:00+08:00'), '3 月 4 日 09:23');
  assert.equal(people(-0.1), '−0.1');
  assert.equal(people(-0.04), '0');
  assert.equal(people(null), '');
  assert.deepEqual(['设计中', '开发中', '测试中', '进行中', '晚开工', '超期', '已完成'].map(statusTone), ['run', 'run', 'run', 'run', 'warn', 'bad', '']);
});

test('F-35 / V-01 需求看板列内的顺序：按承诺班次再按预计做完，不随火车的排最后', async (t) => {
  const get = await d1(t);
  const board = await get('/board', '开发经理乙');
  const dev = board.columns.find((col: { name: string }) => col.name === '开发').items;
  assert.deepEqual([...dev].sort(boardOrder).map((item: { name: string }) => item.name), ['需求 F', '需求 B', '大需求 A', '配置 E']);
  assert.ok(boardOrder({ committedTrain: '' }, { committedTrain: '27.04' }) > 0);
  assert.ok(boardOrder({ committedTrain: null }, { committedTrain: '27.03' }) > 0);
});
