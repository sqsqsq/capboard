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
import { boardOrder, day, daySpan, slash, slashSpan, stamp, people, statusTone, boardCard, identityGroups, itemDates, queueRow, peopleView, trialBlock, trialCell, itemDetail, mineRows, overloadTip, productRow, roleLevelRows, todoRows, trainCard, wheel, WHEEL, barMoves, rideBar, peopleBar, overloadedTrains, currentTrain, partsText, barDot, ridePage, rideSummary, foldGroups, releaseReport, awaitingLine, upcomingWorkdays, teamLine, windowLine, laterNote, pickTrain, fallbackNote, pageNote, endFallbacks, wrapFocus, isTabStop, setsField, pastWindow, longTermBlock, pastPeopleLine, poolSources, segmentSources, sourceWrite, sourceWrites, barCell, forecastWords, forecastInput, boardRange, peopleCells, poolTip, categoryLeft, tightest, summaryCard, homeLayout, itemRedBar, foldLines, queueWork, trialHead, cardForm, cardBody, cardErrorField, cardMoreField, boardFilters, boardQuery, boardMatch, defaultCell, tabCell, moveCell, mineRow, mineMenu, productOverload, sealGap, sealText, sealRows, itemOverload, trialIdle, promiseHint, drawerFacts, promiseLine, delayLine, OUTSIDE, type BarBlock, unassignedSub } from '../src/web/v2-view.ts';
import { Workdays, type CalendarConfig } from '../src/core/calendar.ts';
import { readinessView, todoHead } from '../src/web/home-view.ts';

const round2 = (n: number) => Math.round(n * 100) / 100;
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
    headers: { ...name ? { 'X-Capboard-User': encodeURIComponent(name) } : {}, ...data ? { 'Content-Type': 'application/json' } : {} } })).json();
}

test('F-08 / K-02 首页班次卡：三栏还剩，接入组超载写在开发栏下面，接纳以后开发 4.4', async (t) => {
  const get = await d1(t);
  const capacity = await get('/capacity');
  const window = capacity.windows[0];
  const card = trainCard(window, capacity.pools, capacity.overloads, capacity.trains.find((row: { train: string }) => row.train === window.train)?.seal);
  assert.equal(card.kicker, '27.03 班 · 3 月 15 日（周一）封版 · 还有 8 个工作日');
  assert.deepEqual(card.columns.map(({ label, value, note }) => `${label} ${value} ${note}`), [
    'SE 还可安排 1.5 到封版前每天都有', '开发还可安排 7.4 接入组 3 月 4～9 日超出 0.1 人的工作量', '测试还可安排 4 到封版前每天都有']);
  assert.equal(card.columns[1].tip, '7.4 人是三个开发组的合计，别的组不能替接入组接活。');
  assert.equal(card.link, '看各组人手（27.03） →');
  assert.equal(card.columns[1].pool, 'P-007');
  const detail = await get('/trains/27.03');
  const { items } = await get('/board?types=需求,专项,穿刺', '开发经理乙');
  assert.equal(`${partsText(rideSummary(detail, items))} →`, '27.03 预计赶得上 1 条，有风险 1 条 →');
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
  const overload = '接入组未来 10 个工作日有超出｜3 月 4～9 日每天超出 0.1 人的工作量：配置 E 60%、需求 F 50% 叠在一起，需求 F 是接入组长甲超额安排的';
  assert.deepEqual((await rows('开发经理乙'))!.rows.map((row) => `${row.title}｜${row.sub}`), [
    '15 人天的新事务等确认排期｜产品甲提 · 还没定哪个组做，确认排期时选组', overload]);
  assert.deepEqual((await rows('接入组长甲'))!.rows.map((row) => `${row.title}｜${row.sub}`), [overload]);
  const product = (await rows('产品甲'))!;
  assert.deepEqual(product.rows, []);
  assert.equal(product.empty, '没有。你提的需求预计赶不上、超期或退回产品补充时，会出现在这里。');
  // 1.1.0（5.11 节“D1 下各角色的首页”表下，5.24 节）：D1 没有确认记录，3 级以上的人都有准备清单，放在原有的待办行后面，N 不数清单
  const ready = async (name: string) => readinessView(await get('/readiness', name), { primary: !(await rows(name))?.rows.length, pools: capacity.pools })!;
  const keys = (view: Awaited<ReturnType<typeof ready>>) => view.groups.flatMap((group) => group.items).map((item) => item.key);
  const five = await ready('开发经理乙');
  assert.ok(!five.collapsed);
  assert.deepEqual([keys(five), five.count, five.perm], [['capacity', 'plan', 'test', 'leaders', 'intake', 'handover'], '必要 3 项还差 2 项', []]);
  for (const name of ['开发经理甲', '开发组长甲', '组长乙', '接入组长甲']) {
    const four = await ready(name);
    assert.ok(!four.collapsed);
    assert.deepEqual([keys(four), four.count], [['capacity', 'plan', 'test', 'leaders', 'intake'], '必要 3 项还差 2 项'], name);
  }
  for (const name of ['测试经理甲', '测试组长甲', 'SE 组长甲']) {
    const three = await ready(name);
    assert.ok(!three.collapsed);
    assert.deepEqual([keys(three), three.count], [['capacity', 'test', 'leaders', 'intake'], '你能做的必要项还差 1 项'], name);
    assert.match(three.perm[0], /^发布计划要 4 级确认：开发经理、开发组长（名单里有 .+）。你现在 3 级。$/);
  }
  // 有原有待办行的（开发经理乙）主按钮不挪，清单里没有主按钮
  assert.ok(five.groups.every((group) => group.items.every((item) => item.actions.every((action) => !action.primary))));
  assert.equal(todoHead(2, true, '').title, '要你处理的 · 2');
  // SE 组长甲、测试组长甲原有的待办一行都没有：1.0.0 写“没有要你处理的。”；1.1.0 块里只有清单，最后一行改写“其余没有要处理的。”
  // （tasks“怎么干活”写的那一处：随清单必然要改），主按钮给清单里测试那组的“确认”
  for (const name of ['SE 组长甲', '测试组长甲']) {
    const todo = (await rows(name))!;
    assert.deepEqual([todo.rows, todo.empty], [[], '没有要你处理的。'], name);
    assert.deepEqual(todoHead(todo.rows.length, true, todo.empty), { title: '要你处理的', note: '其余没有要处理的。', empty: '' });
    const view = await ready(name);
    assert.ok(!view.collapsed);
    assert.deepEqual(view.groups.flatMap((group) => group.items).flatMap((item) => item.actions.filter((action) => action.primary).map((action) => `${item.key}:${action.label}`)), ['test:确认'], name);
  }
});

test('F-08 首页我提的：下一行谁在做、上车写法', async (t) => {
  const get = await d1(t);
  const board = await get('/board?types=需求,专项,穿刺', '产品甲');
  const view = (name: string) => productRow(board.items.find((item: { name: string }) => item.name === name));
  assert.deepEqual(view('大需求 A'), { who: '开发 1、2、3 · 测试 1', now: '开发中', tone: 'run', board: { text: '预计赶得上 27.04', tone: 'ok', sub: '' }, tags: [], href: '#items/SW-0001' });
  assert.equal(view('需求 C').who, 'SE 1 在做设计 · 开发、测试还没排');
  // F-43 / V-19：依据不完整不写在上车下一行，是“现在”一列的琥珀标签（D-165）。
  assert.deepEqual(view('需求 C').board, { text: '最早 27.03，开发还没定人、测试还没定组，可能更晚', tone: 'warn', sub: '' });
  assert.deepEqual(view('需求 C').tags, []);
  assert.deepEqual(view('15 人天的新事务'), { who: '开发 3 人 × 5 天，测试 1 人 × 3 天', now: '排第 1，等确认排期', tone: '', board: { text: '确认排期时定', tone: '', sub: '还没定哪个组接' }, tags: [], href: '#queue' });
  assert.deepEqual(view('年度专项').board, { text: '不随火车', tone: 'faint', sub: '12 月 31 日做完' });
});

test('F-40 我的承接：一行两行字，配合测试不出按钮', async (t) => {
  const get = await d1(t);
  const [{ assignments }, board] = await Promise.all([get('/me/assignments', '开发 5'), get('/board?types=需求,专项,穿刺', '开发 5')]);
  assert.deepEqual(mineRows(assignments, board.items).map(({ view }) => [view.title, view.sub, view.status, view.action]), [
    ['需求 B · 开发', '开发甲组 · 1 人 × 100% · 2 月 22 日开始', '进行中', 'finish'],
    ['需求 B · 配合测试', '测试 2 测的时候，你跟着改问题；测试做完自动结束，不用点。', '还没开始', undefined]]);
  const [se, tester] = await Promise.all([get('/me/assignments', 'SE 1'), get('/me/assignments', '测试 1')]);
  const seRow = mineRows(se.assignments, board.items)[0].view;
  assert.equal(seRow.key.sub, '还要 3 天', '1.1.0 起写天，按计划推算（2026-12-17 架构师补定，原为“还剩 3 人天”）');
  assert.equal(seRow.action, 'finish');
  const testRow = mineRows(tester.assignments, board.items)[0].view;
  assert.deepEqual(testRow.key, { main: '计划 4 月 9 日做完', sub: '3 月 19 日开始' });
  assert.deepEqual([testRow.status, testRow.action], ['未开始', 'start']);
});

test('F-08 / F-42 班次条：按离中线几块插值缩放和透明度，点不了的再淡', () => {
  const look = (d: number, off = false) => { const value = wheel(d, off); return [round2(value.scale), round2(value.alpha), round2(value.kd), round2(value.kn)]; };
  assert.deepEqual(look(0), [1, 1, 1, 1]);
  assert.deepEqual(look(0.5), [0.93, 0.95, 1, 1]);
  assert.deepEqual(look(1), [0.86, 0.9, 1, 1]);
  assert.deepEqual(look(2), [0.74, 0.7, 0, 0]);
  assert.deepEqual(look(5), [0.66, 0.5, 0, 0]);
  assert.deepEqual(look(-1, true), [0.86, 0.5, 1, 1]);
  assert.equal(wheel(0).c, 1);
  assert.equal(wheel(1).c, 0);
});

test('F-61 / H-55 班次条停在 27.05', () => {
  // W-47 复现（2026-12-17，D1，无头 Chrome，CPU 降速 20 倍、取数随机慢 0.2～1.5 秒）：进 27.04 再点条上的 27.05（旧步骤），
  // 地址先变 27.05，随后跳回 27.04。原因：按下鼠标把条记成“在滑”，点完平滑滚向 27.05 的途中页面忙着重画，
  // 滚动事件隔了 160 毫秒以上，条当成滑停，按半路的位置（还靠 27.04）把班选了回去。点一班之后不再按滑停选。
  const blocks = ['27.03', '27.04', '27.05', '27.06'].map((train) => ({ train, date: '', status: [], off: false, current: train === '27.03' }));
  const picked: string[] = [];
  // H-55 的步骤（2026-12-17 架构师补定）：从首页当前班次卡的“上车 N 条 … →”进班次页（27.03），点条上的 27.04，再点 27.05。
  const state = { blocks, sel: '27.03', armed: false, down: false, onSelect: (train: string) => picked.push(train) };
  const sc = { scrollLeft: 0, scrollTo: () => {} };   // 平滑滚动由浏览器做，这里停在半路不动
  const moves = barMoves(state, () => sc, () => 'smooth', () => {});
  state.armed = true;   // 按下鼠标（onPointerDown）
  moves.go(1);          // 松开，点的是 27.04
  sc.scrollLeft = WHEEL.step * 0.3;
  moves.settle();       // 滚动途中隔了 160 毫秒的那一下
  assert.deepEqual(picked, ['27.04']);
  assert.equal(state.sel, '27.04');
  state.armed = true;
  moves.go(2);          // 再点 27.05
  sc.scrollLeft = WHEEL.step * 1.3;
  moves.settle();
  assert.deepEqual(picked, ['27.04', '27.05']);
  assert.equal(state.sel, '27.05');
  // 自己滑（滚轮、拖动）停下的照旧按中线选班
  state.armed = true;
  sc.scrollLeft = WHEEL.step * 2.8;
  moves.settle();
  assert.deepEqual(picked, ['27.04', '27.05', '27.06']);
  // 先点一下条（聚焦，按下鼠标）再按键换班，一样途中停顿不选回去
  state.armed = true;
  moves.step(-1);
  sc.scrollLeft = WHEEL.step * 2.9;
  moves.settle();
  assert.deepEqual(picked, ['27.04', '27.05', '27.06', '27.05']);
});

test('F-61 / H-55 快速切页：晚回来的旧请求不写进新页面', source, () => {
  // W-40 复现不了时固化的回归测试（2026-12-17，D1，无头 Chrome，取数随机慢 0.2～1.5 秒，CPU 降速 1、6、20 倍）：
  // 首页、班次、需求、人力、排序会、设置之间连切 10 次，每次新页一画出来就点第一个按钮，10 次都第一次点击就生效；
  // 换地址后第一帧起就是新页（标题加“正在读取数据…”），没有上一页的内容。靠的是下面这几处，改了要重新按 H-55 试。
  const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
  const body = (name: string) => { const start = tsx.indexOf(`function ${name}(`); return tsx.slice(start, tsx.indexOf('\n}\n', start)); };
  for (const name of ['useResource', 'useResources']) {
    const hook = body(name);
    // 每次取数各有一个 active，换页（卸载）、换地址参数时置 false，晚回来的结果和错误都丢掉
    assert.match(hook, /let active = true;/, name);
    assert.match(hook, /\.then\(\(result\) => \{ if \(active\) setValue\(result\); \}/, name);
    assert.match(hook, /if \(active\) \{? ?(setValue\(undefined\); )?setError\(/, name);
    assert.match(hook, /return \(\) => \{ active = false; \};/, name);
  }
  // 换了地址（含查看日期）先清掉上一份数，不拿上一份顶着
  assert.match(body('useResource'), /if \(!keepOnRefresh \|\| resourceKey\.current !== next\) setValue\(undefined\);/);
  // 切页：hashchange 里同步换 page、收起上一页的抽屉
  assert.match(tsx, /const update = \(\) => \{ setPage\(currentPage\(\)\); setDrawer\(null\);/);
});

test('F-34 设置页副标题、表格“池”一列不折行（1.1.0 页面复查）', source, () => {
  const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
  // 副标题照原型 v11 设置页
  assert.ok(!tsx.includes('导入和导出、日历参数、池管理、角色和等级、改动记录都在这里。'), '1.2.0 各页标题下使用自己的结论');
  // 人力页月度数字表在 390 宽时池名一字一行：“池”这一列和数一样不折行，窄了表格容器横向滚
  assert.match(tsx, /\|\^池\$\/\.test\(heading\)/);
});

test('F-61 / H-55 换班次时不挂上一组的数', source, () => {
  // useResources（人力页取几班的 GET /capacity?train=）：换了取哪几班、回看日期，班数一样时上一组的数不能挂到新班次上
  const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
  const start = tsx.indexOf('function useResources(');
  const hook = tsx.slice(start, tsx.indexOf('\n}\n', start));
  // 参数（班次、回看日期）变了先清掉；数据更新（stamp）不算换参数，不清
  assert.match(hook, /const current = `\$\{env\.asOf\}\/\$\{key\}`;/);
  assert.match(hook, /if \(resourceKey\.current !== current\) setValue\(undefined\);\s+resourceKey\.current = current;/);
  // 换参数后、effect 清掉以前的那一帧：取数时的参数和现在的不一样就不给
  assert.match(hook, /value: paths && resourceKey\.current === current && value\?\.length === paths\.length \? value : undefined/);
});

/** D1 的班次页要的几样：/overview、/board、每班的 /trains/{班次}、已发车的 report。 */
async function rideData(get: Awaited<ReturnType<typeof d1>>) {
  const [overview, board] = await Promise.all([get('/overview'), get('/board?types=需求,专项,穿刺', '开发经理乙')]);
  const trains = overview.trains as { train: string; depart: boolean }[];
  const details: Record<string, any> = {};
  for (const train of trains.filter((row) => row.depart)) details[train.train] = await get(`/trains/${train.train}`);
  const train = (id: string) => overview.trains.find((row: { train: string }) => row.train === id);
  return { trains: overview.trains, items: board.items, details, train, workdays: upcomingWorkdays(overview.trains) };
}
const blockText = (block: BarBlock) => `${block.train} ${block.date} ${partsText(block.status)}${barDot(block) ? ` ${barDot(block)}` : ''}${block.off ? ' 点不了' : ''}${block.current ? ' 当前' : ''}`;

test('F-08 / F-42 班次条块上的状态：班次页数上车，人力页看超载', async (t) => {
  const get = await d1(t);
  const { trains, items, details } = await rideData(get);
  assert.equal(currentTrain(trains, '2027-03-04'), '27.03');
  assert.deepEqual(rideBar(trains, details, {}, items, '2027-03-04').slice(0, 6).map(blockText), [
    '27.01 1 月 13 日封版 不发车 点不了', '27.02 2 月 15 日封版 等确认发布 warn', '27.03 3 月 15 日封版 2 条 · 有风险 1 warn 当前',
    '27.04 4 月 13 日封版 2 条 · 1 条还没排完 warn', '27.05 5 月 13 日封版 没有需求', '27.06 6 月 15 日封版 没有需求']);
  assert.equal(rideBar(trains, details, {}, items, '2027-03-04').at(-1)!.train, '27.12');
  const capacity = await get('/capacity');
  assert.deepEqual(overloadedTrains(capacity), []);
  const people = peopleBar(trains, capacity, {}, '2027-03-04');
  assert.deepEqual(people.slice(0, 4).map(blockText), [
    '27.01 1 月 13 日封版 不发车 点不了', '27.02 2 月 15 日封版 已过去', '27.03 3 月 15 日封版 超出 4 天 bad 当前', '27.04 4 月 13 日封版 人手够']);
  // D-160：以前的班（含待确认发车的 27.02）人力页也能选，灰字“已过去”；不发车的读屏读原因（D-162）。
  assert.deepEqual([people[1].off, people[1].status[0].tone, people[0].why], [false, 'faint', '27.01 不发车']);
  assert.ok(people.slice(3).every((block) => partsText(block.status) === '人手够'));
});

const overview = (view: { overview?: { label: string; value: string; unit?: string; sub: string; bold?: string; after?: string; tone?: string }[] }) => view.overview?.map((cell) => `${cell.label}｜${cell.value}${cell.unit ? ' ' + cell.unit : ''}${cell.tone ? `(${cell.tone})` : ''}｜${cell.sub}${cell.bold ?? ''}${cell.after ?? ''}`);

test('F-08 / K-07 / V-21 班次概况、上车一块按上车分组，27.03、27.04、27.05（没封版的班不出日子一行和结论一行）', async (t) => {
  const get = await d1(t);
  const { items, details, train, workdays } = await rideData(get);
  const page = async (id: string) => {
    const capacity = await get(`/capacity?train=${id}`);
    return ridePage({ train: train(id), detail: details[id], items, pools: capacity.pools, today: '2027-03-04', workdays, overloads: capacity.overloads });
  };
  const rows = (view: Awaited<ReturnType<typeof page>>) => view.groups.map((group) => [`${group.title} · ${group.rows.length}`,
    ...group.rows.map((row) => `${row.name}｜${row.status}${row.over ? ' 超载' : ''}｜${row.now}｜${row.done.text} ${row.done.sub ?? ''}｜${row.board.text} ${row.board.sub ?? ''}`)]);
  const march = await page('27.03');
  assert.deepEqual(march.date, []);
  assert.equal(partsText(march.conclusion), '27.03 预计赶得上 1 条，有风险 1 条');
  assert.deepEqual(overview(march), ['封版｜3 月 15 日 周一｜还有 8 个工作日', '发布｜3 月 25 日 周四｜封版后 3 月 16～18 日全量测试', '需求 2 条｜1 条有风险(warn)｜预计赶得上 1 条']);
  assert.equal(partsText(rideSummary(details['27.03'], items)), '27.03 预计赶得上 1 条，有风险 1 条');
  assert.equal(march.title, '上车 · 3 条');
  const marchRows = march.groups.flatMap((group) => group.rows);
  assert.deepEqual(marchRows.map((row) => row.name).sort(), ['需求 B', '需求 C', '需求 F']);
  assert.deepEqual(marchRows.find((row) => row.name === '需求 B')?.done, { text: '3 月 10 日', sub: '离封版 3 个工作日', subTone: undefined });
  assert.equal(marchRows.find((row) => row.name === '需求 F')?.done.text, '3 月 9 日');
  assert.equal(marchRows.find((row) => row.name === '需求 F')?.done.sub, '离封版 4 个工作日');
  const f = marchRows.find((row) => row.name === '需求 F')!;
  assert.equal(f.over, undefined, '原因已经写在结论中');
  assert.match(f.board.text, /接入组 3 月 4～9 日每天超出 0\.1 人的工作量/);
  const april = await page('27.04');
  assert.equal(overview(april)![2], '需求 2 条｜1 条还没排完(warn)｜预计赶得上 1 条');
  assert.deepEqual(rows(april).map((group) => group[0]), ['还没排完 · 1', '预计赶得上 · 1']);
  assert.equal(april.groups[1].rows[0].name, '大需求 A');
  const capacity = await get('/capacity');
  assert.deepEqual(trainCard(capacity.windows[1], capacity.pools, []).columns.map((column) => column.value), [2.5, 9.5, 4]);
  const may = await page('27.05');
  assert.deepEqual([overview(may)![2], may.count, may.empty], ['需求 0 条｜没有需求(faint)｜', 0, '没有。承诺或预计这一班的需求，会出现在这里。']);
});

test('F-08 班次页需求多的时候：有问题的组在前，没问题的组收起，一组只露 10 条', async (t) => {
  const get = await d1(t);
  const { train } = await rideData(get);
  const boarding = Array.from({ length: 40 }, (_, i) => ({ id: `SW-1${String(i).padStart(3, '0')}`, name: `需求 ${i + 1}` }));
  const items = boarding.map((row, i) => ({ ...row, status: '开发中', committedTrain: '27.03', train: i < 2 ? '27.04' : '27.03', finish: '2027-03-10', delayed: i < 2, incomplete: i >= 2 && i < 5 }));
  const view = ridePage({ train: train('27.03'), detail: { boarding }, items, today: '2027-03-04' });
  assert.equal(overview(view)![2], '需求 40 条｜2 条预计赶不上(bad)｜预计赶得上 35 条 · 还没排完 3 条');
  assert.deepEqual(view.groups.map((group) => [group.title, group.rows.length, group.folded, group.more]), [['预计赶不上', 2, false, 0], ['还没排完', 3, false, 0], ['预计赶得上', 35, true, 25]]);
  assert.deepEqual(view.groups[0].rows[0].board, { text: '预计赶不上：承诺 27.03，预计 27.04', tone: 'bad', sub: '' });
  assert.deepEqual(foldGroups([{ title: '预计赶得上', rows: view.groups[2].rows.slice(0, 10) }, { title: '预计赶不上', rows: [] }]).map((group) => [group.title, group.folded]), [['预计赶得上', false]]);
});

test('F-14 / F-47 封版检查在上车一块里做：3 月 15 日需求 F 已记上车', async (t) => {
  const get = await d1(t);
  const { items, details, train } = await rideData(get);
  const before = details['27.03'];
  const detail = { ...before, boarding: before.boarding.filter((row: { id: string }) => row.id !== 'SW-0009').map((row: { id: string }) => row.id === 'SW-0003' ? { ...row, ready: true } : row),
    boarded: [{ id: 'SW-0009', name: '需求 F', marks: [] }] };
  const changes = [{ kind: 'train.boarding', target: { type: 'item', id: 'SW-0009' }, payload: { train: '27.03', boardedTrain: '27.03' }, byName: '开发经理乙', at: '2027-03-15T10:05:00+08:00' }];
  const page = (check: boolean) => ridePage({ train: train('27.03'), detail, items, today: '2027-03-15', workdays: [], changes, check });
  const view = page(true);
  assert.equal(view.stage, 'sealed');
  // 封版日当天：班次概况，不出日子一行和结论一行（D-164）。
  assert.deepEqual(view.date, []);
  assert.equal(partsText(view.conclusion), '已记上车 1 条，还有 1 条没定。');
  assert.deepEqual(overview(view), ['封版｜3 月 15 日 周一｜今天封版', '发布｜3 月 25 日 周四｜封版后 3 月 16～18 日全量测试', '上车 3 条｜1 条还没定(warn)｜已上车 1 条 · 没承诺本班 1 条']);
  // 次日回到日子一行和结论一行。
  const next = ridePage({ train: train('27.03'), detail, items, today: '2027-03-16', workdays: [], changes });
  assert.deepEqual([next.overview, partsText(next.date), partsText(next.conclusion)], [undefined, '3 月 15 日（周一）封版 · 3 月 25 日发布 · 已封版', '已记上车 1 条，还有 1 条没定。']);
  assert.equal(view.title, '封版检查 · 还有 1 条没定');
  assert.deepEqual(view.groups.map((group) => [`${group.title} · ${group.rows.length}`, ...group.rows.map((row) => `${row.name}｜${row.now}｜${row.done.sub}｜${row.board.text} ${row.board.sub ?? ''}${row.decide ? '｜要定' : ''}`)]), [
    ['还没定 · 1', '需求 B｜端侧 · 3 月 15 日封版｜测试 2 3/8～3/10｜等封版 ｜要定'],
    ['已上车 · 1', '需求 F｜端侧 · 3 月 15 日封版｜不测试｜✓ 已上车 开发经理乙 3 月 15 日 10:05 记'],
    ['没承诺本班 · 1', '需求 C｜端侧 3 月 15 日、云侧 3 月 9 日封版｜还有 3 个任务没分配｜没承诺本班，不用定 承诺 27.04']]);
  assert.equal(page(false).title, '上车 · 3 条');
  assert.deepEqual(page(false).groups.map((group) => group.title), ['还没定', '已上车', '没承诺本班']);
  const open = ridePage({ train: train('27.03'), detail: before, items, today: '2027-03-04', check: true });
  assert.deepEqual([open.title, overview(open)![2], open.groups.map((group) => group.title).join('、')], ['封版检查 · 还有 2 条没定', '需求 2 条｜1 条有风险(warn)｜预计赶得上 1 条', '还没定、没承诺本班']);
});

test('F-47 / H-12 / H-13 已发车的班：分组、结论、发车报告；D1 的 27.02 待确认发车', async (t) => {
  const get = await d1(t);
  const { items, details, train } = await rideData(get);
  const awaiting = ridePage({ train: train('27.02'), detail: details['27.02'], items, today: '2027-03-04' });
  assert.deepEqual([awaiting.stage, partsText(awaiting.date), partsText(awaiting.conclusion)], ['awaiting', '2 月 15 日（周一）封版 · 2 月 25 日计划发布 · 等确认发布', '没有需求。']);
  assert.equal(awaitingLine(train('27.02')), '过了计划发布日 2 月 25 日，还没人填实际发布日。4 级的人点“补填”填上以后，这一班记了上车的需求一起进“已发布”。');
  const detail = { releasedOn: '2027-02-26', boarding: [], boarded: [{ id: 'SW-2001', name: '需求甲' }, { id: 'SW-2003', name: '需求丙' }] };
  const report = { train: '27.02', releasedOn: '2027-02-26', maximumConcurrent: 4, fill: { onTime: true },
    onTime: [{ id: 'SW-2001', name: '需求甲' }], early: [{ id: 'SW-2002', name: '需求乙', boardedTrain: '27.01' }],
    deferred: [{ id: 'SW-2004', name: '需求丁', reason: '联调没完' }], withdrawn: [{ id: 'SW-2005', name: '需求戊', reason: '产品撤回' }],
    leadTimes: [{ id: 'SW-2001', name: '需求甲', workdays: 30 }, { id: 'SW-2003', name: '需求丙', workdays: 21 }] };
  const board = [...items, { id: 'SW-2003', name: '需求丙', committedTrain: '27.03', status: '已发布' }];
  const view = ridePage({ train: train('27.02'), detail, report, items: board, today: '2027-03-04' });
  assert.equal(view.stage, 'departed');
  assert.equal(partsText(view.date), '2 月 15 日（周一）封版 · 2 月 26 日发布 · 已发车');
  assert.equal(partsText(view.conclusion), '2 月 26 日发车：上了 2 条，按时 1、提前 1；顺延 1（承诺未兑现）；撤出 1。另有 1 条承诺以后的班，提前上了本班。');
  assert.deepEqual(view.groups.map((group) => `${group.title} · ${group.rows.length}：${group.rows.map((row) => `${row.name} ${row.board.text}`).join('、')}`), [
    '顺延 · 1：需求丁 本班未上车', '撤出 · 1：需求戊 撤出', '按时 · 1：需求甲 ✓ 按时', '提前 · 1：需求乙 ✓ 提前', '承诺以后的班 · 1：需求丙 提前上车 · 承诺 27.03']);
  const changes = [{ kind: 'report.fill', target: { type: 'train', id: '27.02' }, byName: '开发经理乙', at: '2027-02-26T18:00:00+08:00' }];
  assert.deepEqual(releaseReport(report, changes).map((row) => `${row.label}｜${row.lines?.join('；') ?? partsText(row.parts)}${row.sub ? `｜${row.sub}` : ''}`), [
    '四类｜按时 1 · 提前 1 · 顺延 1 · 撤出 1', '顺延的原因｜需求丁：“联调没完”', '提出到上线｜平均 25.5 个工作日 · 最长 30 个工作日（需求甲）',
    '同时进行｜最多 4 条需求', '实际发布日｜2 月 26 日｜开发经理乙 2 月 26 日填', '补填的｜是否按时发车：是 · 全量测试实际人天：没填 · 发布后缺陷：没填']);
  assert.deepEqual(rideBar([train('27.02')], { '27.02': detail }, { '27.02': report }, items, '2027-03-04').map(blockText), ['27.02 2 月 15 日封版 上了 2 · 顺延 1 bad']);
});

test('F-42 / K-01 / K-07 / K-08 人力页的池展开：变化点、容量条、时间条、每天还剩、按人数的池一条一行、待确认池', async (t) => {
  const get = await d1(t);
  const board = await get('/board?types=需求,专项,穿刺', '开发经理乙');
  const view = async (train: string) => {
    const capacity = await get(`/capacity?train=${train}&level=person`);
    const load = await get(`/capacity/load?from=${capacity.from}&to=${capacity.to}`);
    return peopleView(capacity, load, board.items, `${train} 窗口`, '2027-03-04', capacity.trains.find((row: { train: string }) => row.train === train)?.seal);
  };
  const march = await view('27.03');
  const devA = march.detail('P-001');
  assert.deepEqual([devA.change, devA.bar.tip, devA.counts.join(' ')], ['3 月 11 日起 4 人：开发 5 忙完需求 B', '已占 37 / 共 64 · 空 27 人天', '3 3 3 3 3 4 4 4']);
  assert.equal(devA.bar.parts.find((part) => part.name === '需求 B')?.tip, '需求 B：5 人天（开发 2，配合测试 3）');
  assert.deepEqual(devA.intents, [{ tag: '需求 C 等分配', text: '2 人、10 人天，开发组长甲还没分配，不占人。', href: '#items/SW-0007' }]);
  const access = march.detail('P-007');
  assert.deepEqual([access.change, access.counts.join(' ')], ['3 月 10 日 0.4 人，3 月 11 日起 1 人', '-0.1 -0.1 -0.1 -0.1 0.4 1 1 1']);
  assert.equal(access.bar.tip, '已占 5 / 共 8 · 空 3 人天');
  assert.deepEqual(access.lines.map((line) => [line.name, line.segments.map((bar) => bar.text).filter(Boolean).join(' '), line.tail]), [['配置 E', '60%', '到 3/10'], ['需求 F', '50% · 超额安排', '到 3/9']]);
  assert.equal(access.note, '按人数算的组没有指定的人：一个任务一行。需求 F 是接入组长甲超额安排的，原因“赶 27.03 封版”。');
  const se = march.detail('P-005');
  assert.equal(se.change, '3 月 9 日起 2.5 人：SE 1 设计做完');
  assert.ok(se.lines.some((line) => line.tail === '只投入 50%'));
  const tester = march.detail('P-002');
  assert.deepEqual([tester.change, tester.bar.tip, tester.counts.join(' ')], ['3 月 11 日起 3 人：测试 2 测完需求 B', '已占 3 / 共 24 · 空 21 人天', '3 3 2 2 2 3 3 3']);
  assert.deepEqual(march.pending, ['开发还没定组的任务 2 条：15 人天的新事务的开发、配合测试。', '测试还没定组的任务 1 条：15 人天的新事务的测试。']);
  const spare = async () => Promise.all(['27.04', '27.05'].map(async (train) => { const later = await view(train); return [later.detail('P-001').bar.remaining, later.detail('P-002').bar.remaining]; }));
  assert.deepEqual(await spare(), [[86, 36], [140, 51]]);
  await get('/items/SW-0006/accept', '开发经理乙', acceptK02);
  const after = await view('27.03');
  const accepted = after.detail('P-001');
  assert.deepEqual([after.table[1].pools.find((row) => row.id === 'P-001')!.value, accepted.bar.tip, accepted.counts.join(' ')], [0, '已占 61 / 共 64 · 空 3 人天', '0 0 0 0 0 1 1 1']);
  assert.deepEqual(accepted.lines.slice(-2).map((line) => [line.name, line.segments.map((bar) => bar.text).join(' '), line.tail]), [['15 人天的新事务 开发', '3 人 × 100%', '到 3/10'], ['15 人天的新事务 配合测试', '3 人 × 100%', '到 3/15']]);
  assert.deepEqual([after.detail('P-002').bar.tip, after.detail('P-002').counts.join(' ')], ['已占 6 / 共 24 · 空 18 人天', '3 3 2 2 2 2 2 2']);
  assert.deepEqual(await spare(), [[86, 36], [140, 51]]);
});

test('F-35 / V-01 需求看板的卡片：四层的字', async (t) => {
  const get = await d1(t);
  const [board, { pools }, capacity] = await Promise.all([get('/board'), get('/pools'), get('/capacity')]);
  const card = (name: string) => {
    const item = board.items.find((row: { name: string }) => row.name === name);
    return boardCard(item, pools, overloadTip(item, capacity.overloads, capacity.windows));
  };
  const fresh = card('15 人天的新事务');
  assert.deepEqual([fresh.status, fresh.intents, fresh.train.text, fresh.accept, fresh.groups],
    ['排第 1 · 产品甲 3 月 3 日提', ['开发 3 人 · 还没定组', '测试 1 人 · 还没定组', '配合测试 · 还没定组'], '确认排期时定', true, '']);
  const c = card('需求 C');
  assert.deepEqual([c.status, c.marks, c.lines, c.intents, c.train.text, c.groups, c.accept], ['设计中', [],
    ['设计 · SE 组 · SE 1 · 3/4～3/8'], ['开发甲组 等分配', '云组 等分配', '测试 · 还没定组'], '还没排完：最早 27.03，开发还没定人、测试还没定组，可能更晚', '已分配 1/4 个任务', false]);
  const a = card('大需求 A');
  assert.deepEqual([a.lines, a.train, a.groups], [['开发 · 开发甲组 · 开发 1 等 3 人 · 到 3/18', '测试 · 测试 · 测试 1 · 3/19～4/9', '配合测试 · 开发甲组 · 3/19～4/9'],
    { text: '预计赶得上 27.04', tone: 'ok' }, '已分配 2/2 个任务']);
  const f = card('需求 F');
  assert.deepEqual([f.marks, f.lines, f.train.text, f.groups], [[],
    ['开发 · 接入组 · 50% · 3/4～3/9 · 超额安排'], '有风险：预计赶得上 27.03，接入组 3 月 4～9 日每天超出 0.1 人的工作量', '已分配 1/1 个任务']);
  assert.deepEqual([card('配置 E').lines, card('配置 E').train.text, card('配置 E').marks[0].tip], [['开发 · 接入组 · 60% · 3/4～3/10'], '不随火车，预计 3 月 10 日做完', '接入组 3 月 4～9 日每天超出 0.1 人的工作量']);
});

const cellsText = (cells: { label: string; value: string; unit?: string; tone?: string; sub: string; subTone?: string }[]) => cells.map((cell) => `${cell.label}｜${cell.value}${cell.unit ? ' ' + cell.unit : ''}${cell.tone ? `(${cell.tone})` : ''}｜${cell.sub}${cell.subTone ? `(${cell.subTone})` : ''}`);

test('F-35 / V-21 结论卡、红条：需求 B、需求 F、配置 E（D-164 ③）', async (t) => {
  const get = await d1(t);
  const [board, calendar] = await Promise.all([get('/board?types=需求,专项,穿刺'), get('/calendar')]);
  const options = { trains: calendar.trains, workdays: new Workdays(calendar.config).days };
  const wide = await get(`/capacity?${new URLSearchParams(boardRange(board.items, '2027-03-04'))}`);
  const look = async (id: string) => {
    const { item, history } = await get(`/items/${id}`);
    const view = itemDetail(item, history, [], options);
    const red = board.items.find((row: any) => row.id === id).overloaded ? itemRedBar(item, wide.overloads, wide.windows, board.items) : undefined;
    return [view.verdict, view.tone, view.tag, ...cellsText(view.cells), ...cellsText([view.assigned]), view.gap, red?.text ?? '', red?.href ?? ''];
  };
  // 1.1.0 页面对照（12.5）：“已分配 N / M 条”改“已确认 N / M 段”
  assert.deepEqual(await look('SW-0003'), ['预计赶得上 27.03，3 月 25 日发布', 'ok', '', '承诺｜27.03｜确认排期时定的', '预计｜27.03｜3 月 25 日发布',
    '做完｜3 月 10 日｜离 27.03 封版 3 个工作日', '期望日期｜没填(faint)｜不比早晚', '已分配｜2 / 2 个｜开发 5、测试 2', '', '', '']);
  const f = '接入组 3 月 4～9 日每天超出 0.1 人的工作量：配置 E 60%、需求 F 50% 叠在一起（需求 F 是超额安排的）';
  const fView = await look('SW-0009');
  const fv = fView[0], href = fView.at(-1);
  assert.deepEqual(fView, ['有风险：预计赶得上 27.03，有几天人手排多了，3 月 25 日发布', 'warn', '', '承诺｜27.03｜接入组长甲 3 月 4 日确认排期时定的', '预计｜27.03｜3 月 25 日发布',
    '做完｜3 月 9 日｜离 27.03 封版 4 个工作日', '期望日期｜没填(faint)｜不比早晚', '已分配｜1 / 1 个｜接入组 50%，接入组长甲超额安排', '', f, href]);
  assert.equal(href, '#people?train=27.03&pool=P-007');
  const e = board.items.find((row: any) => row.name === '配置 E').id;
  assert.deepEqual(await look(e), ['不随火车，预计 3 月 10 日做完', '', '', '承诺｜没有(faint)｜不随火车', '做完｜3 月 10 日｜不赶封版', '期望日期｜没填(faint)｜不比早晚', '已分配｜1 / 1 个｜接入组 60%', '', f, href]);
  clean([fv, f]);
});

test('F-35 / H-13 延期原因：需求 F 27.03 记了本班未上车，预计一格写原因和下一候选', async (t) => {
  const { call, get, onDate } = await live(t);
  let baseVersion = 73;
  const write = async (path: string, fields: object, user = '开发经理乙') => {
    const res = await call(path, 'POST', { ...fields, baseVersion }, user);
    const body = await res.json();
    assert.equal(res.status, 200, `${path} ${JSON.stringify(body.error)}`);
    baseVersion = body.dataVersion;
  };
  onDate('2027-03-09');
  await write('/assignments/SW-0009-1/finish', { actualFinish: '2027-03-09' }, '接入组长甲');
  onDate('2027-03-15');
  await write('/trains/27.03/boarding', { itemId: 'SW-0009', boarded: false, nextTrain: '27.04', reason: '接入组配置没合入' });
  const [board, { item, history }, seal] = await Promise.all([get('/board?types=需求,专项,穿刺'), get('/items/SW-0009'), sealData(get)]);
  const f = board.items.find((row: any) => row.id === 'SW-0009');
  assert.deepEqual([f.status, f.committedTrain, f.train, f.delayed, f.incomplete], ['待上车', '27.03', '27.04', true, false]);
  const missed = history.filter((entry: any) => entry.kind === 'train.boarding').at(-1);
  assert.deepEqual([missed.payload.train, missed.payload.committedTrain, missed.payload.nextTrain], ['27.03', '27.03', '27.04']);
  const view = itemDetail(item, history, [], { trains: seal.trains, workdays: seal.workdays });
  assert.deepEqual([view.verdict, view.tone], ['预计赶不上：承诺 27.03，预计 27.04', 'bad']);
  assert.equal(cellsText(view.cells)[1], '预计｜27.04(bad)｜4 月 23 日发布');
  // 变更记录里记上车结论的写法（同延期原因）。
  assert.match(view.history[0].text, / 开发经理乙 记了 27\.03 本班未上车：接入组配置没合入；下一候选 27\.04$/);
});

test('F-66 / H-75 同一个原因在需求详情和班次页各写一次', async (t) => {
  const get = await d1(t);
  const { items, details, train, trains, workdays } = await rideData(get);
  const capacity = await get('/capacity?level=person');
  for (const [id, reason] of [['SW-0007', '开发还没定人'], ['SW-0009', '接入组 3 月 4～9 日']]) {
    const { item, history } = await get(`/items/${id}`);
    const red = itemRedBar(item, capacity.overloads, capacity.windows, items);
    const view = itemDetail(item, history, itemDates(item, trains, '2027-03-04'), { trains, today: '2027-03-04', workdays, overload: red?.text });
    const visible = [view.verdict, view.gap, ...cellsText(view.cells), ...view.lines.flatMap((line) => [line.title, line.sub, line.status]), red && !view.verdict.includes(red.text) ? red.text : ''].join('\n');
    assert.equal(visible.split(reason).length - 1, 1, visible);
  }
  const view = ridePage({ train: train('27.03'), detail: details['27.03'], items, pools: capacity.pools, today: '2027-03-04', workdays, overloads: capacity.overloads, windows: capacity.windows, trains });
  const visible = [partsText(view.conclusion), ...view.groups.flatMap((group) => group.rows.flatMap((row) => [row.board.text, row.board.sub, row.over]))].join('\n');
  assert.equal(visible.split('接入组 3 月 4～9 日').length - 1, 1, visible);
});

test('F-35 / F-40 / V-01 / V-21 需求 C 的需求详情：结论卡、琥珀条、格子、承接、这条需求、变更记录', async (t) => {
  const get = await d1(t);
  const [{ item, history }, overview] = await Promise.all([get('/items/SW-0007', '开发经理乙'), get('/overview')]);
  const dates = itemDates(item, overview.trains, '2027-03-04');
  assert.deepEqual([dates[0], dates.at(-1), dates.length], ['2027-03-04', '2027-03-15', 8]);
  const view = itemDetail(item, history, dates);
  assert.equal(view.head, 'SW-0007 · 需求 · 产品甲 3 月 4 日提');
  // 1.1.0 页面对照（12.5，5.31 节原型）：需求详情写“还有 N 段承接是意向”“已确认 N / M 段”“只按已确认的……算”
  assert.equal(view.verdict, '还没排完：最早 27.03，开发还没定人、测试还没定组，可能更晚');
  // F-35 / V-21 结论卡：标签、小号卡三格、琥珀条（D-164 ③）。
  assert.equal(view.tag, '');
  assert.deepEqual(cellsText(view.cells), ['承诺｜27.04｜开发经理乙 3 月 4 日确认排期时定的', '预计｜27.03(warn)｜最早', '已排到｜3 月 8 日｜', '期望日期｜没填(faint)｜不比早晚']);
  assert.deepEqual(cellsText([view.assigned]), ['已分配｜1 / 4 个｜SE 1 设计，3 月 8 日做完']);
  // 1.1.0 改（5.31 节，W-66）：琥珀条写“意向：{池}的{阶段}……意向不算数……”，承接行写“等{组长}确认”“确认时选池”
  assert.equal(view.gap, '还没分配，不占人。');
  assert.deepEqual(view.grid.map((row) => [row.name, row.tail, row.cells.map((cell) => cell.fill > 0 ? 't' : cell.fill < 0 ? 'i' : 'f').join('')]), [
    ['设计', 'SE 1，到 3/8', 'tttfffff'], ['开发甲组', '等分配 2 人', 'iiiiiiii'], ['云组', '等分配', 'iiiiiiii'], ['测试', '还没定组', 'iiiiiiii']]);
  // 页面对照（12.5，原型 v11-intent 的 rc）：开发甲组那段确认以后行名照旧是“开发甲组”，名字缩写“开发 6、7”；配合测试的意向写“配合测试”，不写它的池名
  const confirmedC = { ...item, assignments: [...item.assignments.map((row: any) => row.phase === '开发' && row.poolName === '开发甲组'
    ? { ...row, confirmed: true, names: ['开发 6', '开发 7'], forecast: { from: '2027-03-09', to: '2027-03-15', days: ['2027-03-09', '2027-03-10'] } } : row),
  { id: 'X-co', phase: '配合测试', poolId: 'P-001', poolName: '开发甲组', people: 2, pct: 100, confirmed: false }] };
  assert.deepEqual(itemDetail(confirmedC, history, dates).grid.map((row) => `${row.name}｜${row.tail}`).slice(1),
    ['开发甲组｜开发 6、7，3/9～3/15', '云组｜等分配', '测试｜还没定组', '配合测试｜等分配 2 人']);
  assert.deepEqual(view.lines.map((line) => [line.title, line.sub, line.status, line.action]), [
    ['设计 · SE 组 · SE 1', '1 人 × 100% · 3 人天 · 3 月 4～8 日 · 3 月 4 日开始', '进行中', 'finish'],
    ['开发 · 开发甲组', '2 人 · 10 人天。还没分配，不占人。', '等开发组长甲分配', ''],
    ['开发 · 云组', '人数和人天没写。还没分配，不占人。', '等组长乙分配', ''],
    ['测试 · 还没定组', '人数和人天没写。还没分配，不占人。', '还没定组', '']]);
  assert.equal(view.card, '普通 · 3 月 4 日起可开工 · 随火车发布 · 估 20 人天');
  assert.equal(view.commitment, '27.04 · 开发经理乙 3 月 4 日 09:22 确认排期时定');
  assert.deepEqual([view.history.length, view.history[0].text], [3, '3 月 4 日 09:23 SE 1 点了开始设计']);
});

test('F-36 / K-02 / V-22 接纳框的试算：每行结果、结果块、做完那一句、顶上的试算结论', async (t) => {
  const get = await d1(t);
  const rows = acceptK02.assignments.map((row) => ({ ...row, key: row.id }));
  const [response, capacity] = await Promise.all([get('/trials', '开发经理乙', { itemId: 'SW-0006', baseVersion: 73, withTrain: true, variants: true,
    assignments: rows }), get('/capacity?train=27.03&level=pool')]);
  assert.deepEqual(rows.map((row) => trialCell(row, response).text), ['3/4～3/10', '3/11～3/15', '3/11～3/15 · 跟测试']);
  const block = trialBlock(response, rows.map((row) => ({ ...row, pool: row.pool })), capacity, { verb: '接纳以后', committed: '27.03' })!;
  assert.deepEqual(block.cells.map(({ label, before, after, tone, note }) => [label, before, after, tone, note]), [
    ['接纳以后 27.03 开发甲组还可安排', 3, 0, 'warn', '3 月 11 日起 1 人'], ['测试还可安排', 2, 2, '', '3 月 11～15 日占 1 人']]);
  assert.deepEqual(block.done, { text: '3 月 15 日做完 · 预计 27.03 · 离封版 0 个工作日', warn: '晚一天就赶不上' });
  assert.deepEqual([block.incomplete, block.delay], ['', '']);
  // F-36 / V-22 试算结论：固定在抽屉顶上的那条；改了一格、新的试算没回来时写“正在重算……”。
  assert.equal(trialHead(block, false).text, '算出来　预计 27.03　3 月 15 日做完 · 离封版 0 个工作日：晚一天就赶不上');
  assert.deepEqual([trialHead(block, true).text, trialHead(undefined, false).pending], ['正在重算……', true]);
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
  assert.deepEqual([block.delay, block.incomplete], ['预计赶不上：承诺 27.03，最早 27.04，测试还没定人，可能更晚', '还有 1 个任务没分配']);
});

test('F-12 / K-12 排序会排队一行：待确认池不试算，填了池的写上哪一班', async (t) => {
  const get = await d1(t);
  const [queue, board] = await Promise.all([get('/queue', '开发经理乙'), get('/board', '开发经理乙')]);
  const item = (id: string) => board.items.find((row: { id: string }) => row.id === id);
  assert.deepEqual(queueRow(queue.waiting[0], item('SW-0006'), ['27.03', '27.04']),
    { sub: '产品甲 · 开发 3 人 × 5 天，测试 1 人 × 3 天', trial: { text: '还没定哪个组接', tone: 'warn', sub: '确认排期时选组' } });
  const placed = { id: 'SW-0006', trial: { feasible: true, finish: '2027-03-15', train: '27.03', margin: 0 } };
  assert.deepEqual(queueRow(placed, item('SW-0006'), ['27.03', '27.04']).trial, { text: '上 27.03 · 3 月 15 日完成', tone: '', sub: '没有余量：晚一天开工就到 27.04' });
  assert.equal(queueRow({ id: 'X' }, { assignments: [] }).trial.text, '没填任务');
});

test('F-42 人力页：结论、每天还剩几人、池表、负载、展开开发甲组', async (t) => {
  const get = await d1(t);
  const [capacity, board] = await Promise.all([get('/capacity?level=person', '开发经理乙'), get('/board?types=需求,专项,穿刺', '开发经理乙')]);
  const load = await get(`/capacity/load?from=${capacity.from}&to=${capacity.to}`, '开发经理乙');
  const view = peopleView(capacity, load, board.items, '27.03 窗口', '2027-03-04', '2027-03-15');
  assert.equal(view.lead + view.bad, '接入组 3 月 4～9 日每天超出 0.1 人的工作量');
  assert.equal(view.summary, '27.03 窗口每天还可安排 SE 1.5、开发 7.4、测试 4 人。');
  assert.deepEqual(view.head.slice(0, 2), ['3/4 今天', '3/5']);
  assert.equal(view.head.at(-1), '3/15 封版');
  assert.deepEqual(view.chart.map((row) => [row.name, row.values, row.tail]), [
    ['SE', [1.5, 1.5, 1.5, 2.5, 2.5, 2.5, 2.5, 2.5], '每天可投入 2.5 人'],
    ['开发', [7.4, 7.4, 7.4, 7.4, 7.9, 9.5, 9.5, 9.5], '每天可投入 13.5 人'],
    ['其中接入组', [-0.1, -0.1, -0.1, -0.1, 0.4, 1, 1, 1], '每天可投入 1 人'],
    ['测试', [5, 5, 4, 4, 4, 5, 5, 5], '每天可投入 5 人']]);
  assert.deepEqual(view.table.flatMap((group) => group.pools.map((row) => [row.name, row.value, row.tight, row.over])), [
    ['SE 组', 1.5, '3/4～3/8', ''], ['接入组', -0.1, '3/4～3/9', '4 天'], ['开发甲组', 3, '3/4～3/10', ''], ['云组', 4.5, '都空着', ''],
    ['测试', 2, '3/8～3/10', ''], ['测试二组', 2, '都空着', '']]);
  assert.equal(view.table[1].pools.find((row) => row.name === '接入组')!.sub, '按人数算 2 人 × 50% · 组长 接入组长甲');
  assert.equal(view.table[0].pools[0].sub, '按名单算 3 人 · 组长 SE 组长甲');
  assert.equal(view.table[1].tip, '可投入 108 · 已占 42 · 剩余 66 人天 · 每天还可安排 7.4 人');
  assert.equal(view.table[1].pools[1].tip, '每天可投入 8 人 · 可投入 64 · 已占 37 · 剩余 27 人天');
  assert.deepEqual(view.loads.rows.map((row) => [row.name, row.load, row.amount]), [
    ['接入组', '62.5%', '5 / 8 人天'], ['开发甲组', '57.8%', '37 / 64 人天'], ['SE 组', '15%', '3 / 20 人天'], ['测试', '12.5%', '3 / 24 人天'], ['云组、测试二组', '0%', '']]);
  assert.deepEqual(view.loads.people, []);
  assert.deepEqual(view.bars('P-001').map((row) => [row.name, row.segments.map((bar) => `${bar.from}+${bar.span} ${bar.text}`), row.tail]), [
    ['开发 1～3', ['0+8 大需求 A · 100%'], '到 3/18'], ['开发 4', ['0+8 年度专项 · 100%'], '到 12/31'],
    ['开发 5', ['0+2 需求 B 开发', '2+3 需求 B 配合测试'], '3/11 起空'], ['开发 6～8', [], '']]);
  assert.equal(partsText(view.verdict), '接入组 3 月 4～9 日每天超出 0.1 人的工作量');
  assert.equal(view.open, 'P-007');
  const [{ people: roster }, all] = await Promise.all([get('/people'), get('/capacity')]);
  const team = teamLine(roster, all.pools);
  // 2026-12-17 架构师补定（5.17 节）：名单数全部人，不占池的加括号（原为只数在池的 22 人）
  assert.equal(team.full + team.rest, '全团队每天可投入 SE 2.5、开发 13.5、测试 5 人 · 6 个组 · 名单上 28 人（6 人还没分组）');
  assert.equal(teamLine(roster.filter((person: any) => all.pools.some((pool: any) => !pool.pending && pool.id === person.poolId)), all.pools).rest,
    ' · 6 个组 · 名单上 22 人', '没有不分组的不加括号');
  assert.equal(windowLine(all.windows, '27.03'), '3 月 4～15 日（从今天算到封版）');
  assert.equal(windowLine(all.windows, '27.04'), '3 月 16 日～4 月 13 日（27.03 封版第二天到 27.04 封版）');
  assert.equal(laterNote('27.03', '27.03'), '');
  assert.equal(laterNote('27.04', '27.03'), '以后的班还会排进新的事，可安排的人手只是上限。');
  const april = await get('/capacity?train=27.04&level=person', '开发经理乙');
  const enough = peopleView(april, undefined, board.items, '27.04 窗口', '2027-03-04', '2027-04-13');
  assert.deepEqual([partsText(enough.verdict), enough.summary, enough.chartNote, enough.open], ['人手够：没有组排多，也没有排满的日子',
    '27.04 窗口每天还可安排 SE 2.5、开发 9.5、测试 4 人。', '3 月 16～18 日是 27.03 的全量测试，测试全员在测。', undefined]);
  assert.equal(enough.table[2].pools[0].skip, '不算 3 月 16～18 日的全量测试');
  await get('/items/SW-0006/accept', '开发经理乙', acceptK02);
  const full = await get('/capacity?train=27.03&level=person', '开发经理乙');
  const zero = peopleView({ ...full, overloads: [] }, undefined, board.items, '27.03 窗口', '2027-03-04', '2027-03-15');
  assert.deepEqual(zero.verdict, [{ text: '开发甲组最紧：' }, { text: '3 月 4～10 日一个人都空不出来', tone: 'warn' }]);
});

test('F-35 第二版的样式不用 rem、Canvas、半透明灰，页面上不出通用的空状态', source, () => {
  const css = readFileSync(join(web, 'style.css'), 'utf8');
  assert.doesNotMatch(css, /\d(\.\d+)?rem\b|Canvas|rgba\(127/);
  const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
  const v2 = tsx.split(/\n(?=function )/).filter((part) => /^function V2/.test(part));
  for (const part of v2) assert.doesNotMatch(part, /<Table (?![^>]*empty=)/, part.slice(0, part.indexOf('(')));
});

/** 人力页查因（D-164 ⑤）：D1 的 27.03、27.04 窗口，按池名找编号。 */
async function why(get: (path: string) => Promise<any>) {
  const march = await peopleAt(get, '2027-03-04', '2027-03-15', '27.03 窗口', '2027-03-04', '2027-03-15');
  const april = await peopleAt(get, '2027-03-16', '2027-04-13', '27.04 窗口', '2027-03-04', '2027-04-13');
  const id = (name: string) => march.capacity.pools.find((pool: any) => pool.name === name).id as string;
  const at = (view: typeof march.view, key: string, date: string) => view.formula(key, view.dates.indexOf(date))!;
  return { march, april, id, at };
}

test('F-42 / V-20 池展开 / K-01：同一时间展开一个池，图里没有的插在这一类最后', async (t) => {
  const { get } = await live(t);
  const { march, id } = await why(get);
  const { view } = march;
  assert.equal(view.open, id('接入组'));
  assert.deepEqual(view.chartFor(view.open).map((row) => row.name), ['SE', '开发', '其中接入组', '测试']);
  const dev = view.chartFor(id('开发甲组'));
  assert.deepEqual(dev.map((row) => `${row.key === id('开发甲组') ? '*' : ''}${row.name}`), ['SE', '开发', '其中接入组', '*其中开发甲组', '测试']);
  assert.deepEqual(dev[3].values, [3, 3, 3, 3, 3, 4, 4, 4]);
  // 换池：插的行去掉。
  assert.deepEqual(view.chartFor(id('测试')).map((row) => row.name), ['SE', '开发', '其中接入组', '测试', '其中测试']);
  assert.deepEqual(view.chartFor(id('测试'))[4].values, [3, 3, 2, 2, 2, 3, 3, 3]);
});

test('F-42 / V-20 算式 / 下一天：池按来源顺序减，类别列各池；下一天按 itemId 比做完、开始', async (t) => {
  const { get } = await live(t);
  const { march, april, id, at } = await why(get);
  const v = march.view;
  const text = (row: { text: string; next: string } | undefined) => [row?.text, row?.next];
  assert.deepEqual(text(at(v, id('接入组'), '2027-03-04')), ['3 月 4 日 · 接入组　每天可投入 1 − 配置 E 0.6 − 需求 F 0.5 ＝ 超出 0.1 人的工作量', '']);
  assert.equal(at(v, id('接入组'), '2027-03-04').result.tone, 'bad');
  assert.deepEqual(text(at(v, id('接入组'), '2027-03-05')), ['3 月 5 日 · 接入组　每天可投入 1 − 配置 E 0.6 − 需求 F 0.5 ＝ 超出 0.1 人的工作量', '']);
  assert.equal(at(v, id('接入组'), '2027-03-09').next, '需求 F 在 3 月 9 日做完，3 月 10 日起还可安排 0.4 人。');
  const dev = at(v, 'cat:开发', '2027-03-04');
  assert.equal(dev.text, '3 月 4 日 · 开发　每天可投入 13.5 − 已占 6.1 ＝ 还可安排 7.4 人');
  assert.deepEqual(dev.pools!.map((row) => `${row.name} ${people(row.value)}`), ['开发甲组 3', '云组 4.5', '接入组 −0.1']);
  assert.equal(at(v, id('开发甲组'), '2027-03-04').text, '3 月 4 日 · 开发甲组　每天可投入 8 − 大需求 A 3 − 年度专项 1 − 需求 B 1 ＝ 还可安排 3 人');
  assert.deepEqual(text(at(v, id('开发甲组'), '2027-03-10')), ['3 月 10 日 · 开发甲组　每天可投入 8 − 大需求 A 3 − 年度专项 1 − 需求 B 1 ＝ 还可安排 3 人', '需求 B 在 3 月 10 日做完，3 月 11 日起还可安排 4 人。']);
  // 需求 B 从开发换成配合测试：同一条需求换段，不写。
  assert.equal(at(v, id('开发甲组'), '2027-03-05').next, '');
  assert.deepEqual(text(at(v, id('测试'), '2027-03-05')), ['3 月 5 日 · 测试　每天可投入 3，这天没人占 ＝ 还可安排 3 人', '需求 B 在 3 月 8 日开始，3 月 8 日起还可安排 2 人。']);
  assert.equal(at(v, id('测试'), '2027-03-10').next, '需求 B 在 3 月 10 日做完，3 月 11 日起还可安排 3 人。');
  // 窗口最后一天不写下一天。
  assert.equal(at(v, id('接入组'), '2027-03-15').next, '');
  // 27.04 测试 3 月 16 日：全量测试没有 itemId，按来源单列；3 月 17 日还是 0，不写。
  assert.deepEqual(text(at(april.view, id('测试'), '2027-03-16')), ['3 月 16 日 · 测试　每天可投入 3 − 27.03 全量测试 3 ＝ 还可安排 0 人', '']);
  // 手造：同一天一条做完、一条开始。
  const day1 = { date: '2027-03-04', pools: { X: { capacity: 2, remaining: 1 } }, sources: { X: [{ id: 'a', itemId: 'I1', name: '需求 A · 开发', amount: 100 }] } };
  const day2 = { date: '2027-03-05', pools: { X: { capacity: 2, remaining: 0.5 } }, sources: { X: [{ id: 'b', itemId: 'I2', name: '需求 B · 开发', amount: 150 }] } };
  const made = peopleView({ days: [day1, day2], pools: [{ id: 'X', name: '甲池', category: '开发' }], people: [], poolTotals: {}, categories: {}, trains: [], overloads: [] },
    undefined, [], '自定义', '2027-03-04', undefined, ['2027-03-04', '2027-03-05']);
  assert.equal(made.formula('X', 0)!.next, '需求 A 在 3 月 4 日做完，需求 B 在 3 月 5 日开始，3 月 5 日起还可安排 0.5 人。');
  clean([dev.text]);
});

test('F-42 / V-20 当天来源：池的行查这个池，类别的行逐池查同一天', async (t) => {
  const { get } = await live(t);
  const { march, id } = await why(get);
  const day = (pool: string, date: string) => poolSources(march.capacity, id(pool), { date }).map((row) => `${row.name} ${row.personDays}`);
  assert.deepEqual(day('开发甲组', '2027-03-10'), ['大需求 A · 开发 3', '年度专项 · 开发 1', '需求 B · 配合测试 1']);
  assert.deepEqual(['开发甲组', '云组', '接入组'].map((pool) => day(pool, '2027-03-04')), [
    ['大需求 A · 开发 3', '年度专项 · 开发 1', '需求 B · 开发 1'], [], ['配置 E · 开发 0.6', '需求 F · 开发 0.5']]);
});

test('F-42 / V-20 默认选中：超载的池选第一个超载日，带人不选，没超载不选，带日子选那天', async (t) => {
  const { get } = await live(t);
  const { march, id } = await why(get);
  const v = march.view;
  assert.deepEqual(defaultCell(v.chartFor(v.open), v.open), { key: id('接入组'), i: 0 });
  assert.equal(defaultCell(v.chartFor(id('云组')), id('云组'), { person: '姓名:小王' }), undefined);
  assert.equal(defaultCell(v.chartFor(id('开发甲组')), id('开发甲组')), undefined);
  assert.deepEqual(defaultCell(v.chartFor(id('开发甲组')), id('开发甲组'), { date: '2027-03-10', dates: v.dates }), { key: id('开发甲组'), i: 4 });
  // 点类别下一行的池名：展开那个池、选中同一天。
  const dev = v.formula('cat:开发', 0)!.pools!.find((row) => row.name === '开发甲组')!;
  assert.deepEqual(defaultCell(v.chartFor(dev.id), dev.id, { date: v.dates[0], dates: v.dates }), { key: id('开发甲组'), i: 0 });
});

test('F-42 / V-20 大池：先露超载的和前 8 行，其余收进“还有 N 人”，N 按人数算', () => {
  const lines = Array.from({ length: 10 }, (_, i) => ({ name: `开发 ${i + 1}`, over: false, count: 1 }));
  lines[8] = { name: '开发 9～11', over: false, count: 3 };
  const fold = foldLines(lines);
  assert.deepEqual([fold.shown.map((line) => line.name), fold.hidden, fold.more], [lines.slice(0, 8).map((line) => line.name), 4, '还有 4 人 ▾']);
  // 超载的人排在后面也露出来。
  lines[9] = { ...lines[9], over: true };
  assert.deepEqual([foldLines(lines).shown.at(-1)!.name, foldLines(lines).more], ['开发 10', '还有 3 人 ▾']);
  assert.deepEqual([foldLines(lines, true).shown.length, foldLines(lines, true).more], [10, '']);
});

test('F-42 / V-20 键盘：Tab 落在选中的格或第一格有柱子的格，方向键跳过空格、到边不动', () => {
  const rows = [{ key: 'cat:SE', cells: [null, null, 1, 2] }, { key: 'cat:开发', cells: [null, 3, null, 4] }, { key: 'P-1', cells: [null, null, 5, 6] }];
  assert.deepEqual(tabCell(rows), { key: 'cat:SE', i: 2 });
  assert.deepEqual(tabCell(rows, { key: 'P-1', i: 3 }), { key: 'P-1', i: 3 });
  assert.deepEqual(tabCell(rows, { key: 'P-1', i: 0 }), { key: 'cat:SE', i: 2 });
  assert.deepEqual(moveCell(rows, { key: 'cat:SE', i: 2 }, 'ArrowLeft'), { key: 'cat:SE', i: 2 });
  assert.deepEqual(moveCell(rows, { key: 'cat:开发', i: 3 }, 'ArrowLeft'), { key: 'cat:开发', i: 1 });
  assert.deepEqual(moveCell(rows, { key: 'cat:SE', i: 3 }, 'ArrowRight'), { key: 'cat:SE', i: 3 });
  assert.deepEqual(moveCell(rows, { key: 'cat:SE', i: 2 }, 'ArrowDown'), { key: 'P-1', i: 2 });
  assert.deepEqual(moveCell(rows, { key: 'cat:SE', i: 2 }, 'ArrowUp'), { key: 'cat:SE', i: 2 });
  assert.deepEqual(moveCell(rows, { key: 'P-1', i: 3 }, 'ArrowUp'), { key: 'cat:开发', i: 3 });
});

test('F-12 / V-22 排序会顶部、本周要处理：当前班次卡开发 7.4；超载一个池一行；待分配按状态取', async (t) => {
  const { get } = await live(t);
  const [capacity, detail, board, queue] = await Promise.all([get('/capacity'), get('/trains/27.03'), get('/board?types=需求,专项,穿刺'), get('/queue')]);
  const card = summaryCard(capacity, detail, board.items, '2027-03-04');
  assert.deepEqual(card.cells.map((cell) => `${cell.label} ${cell.value}`), ['班次 27.03', 'SE 1.5', '开发 7.4', '测试 4']);
  assert.deepEqual(queueWork({ changes: queue.changes, items: board.items, capacity }).map((row) => [row.kind, row.text, row.href]), [
    ['超出', '接入组 3 月 4～9 日每天超出 0.1 人的工作量，涉及配置 E、需求 F', '#people?train=27.03&pool=P-007']]);
  assert.deepEqual(queue.unassigned, []);
  // 手造：一个池两段合一行，只有一天的不写“每天”；并行任务（不是承接）不列。
  const made = { windows: [{ train: '27.03', days: ['2027-03-04', '2027-03-05', '2027-03-08', '2027-03-09', '2027-03-10'] }], overloads: [
    { date: '2027-03-04', pool: 'P', poolName: '甲池', shortage: 0.1, assignments: ['a', 'par-1'] }, { date: '2027-03-05', pool: 'P', poolName: '甲池', shortage: 0.1, assignments: ['a'] },
    { date: '2027-03-10', pool: 'P', poolName: '甲池', shortage: 0.2, assignments: ['b'] }, { date: '2027-03-16', pool: 'P', poolName: '甲池', shortage: 1, assignments: ['c'] }] };
  const items = [{ name: '需求 X', assignments: [{ id: 'a' }] }, { name: '需求 Y', assignments: [{ id: 'b' }] }, { name: '需求 Z', assignments: [{ id: 'c' }] }];
  assert.deepEqual(queueWork({ items, capacity: made }).map((row) => row.text), ['甲池 3 月 4～5 日每天超出 0.1 人的工作量、3 月 10 日超出 0.2 人的工作量，涉及需求 X、需求 Y']);
});

test('F-57 / H-45 接纳时只选了池的意向算待分配，排序会那一行写“承诺 27.04 · 开发待分配 · 测试待分配”（原型 v11-intent.html onlyrc）', async (t) => {
  const { call, get } = await live(t);
  const intents = acceptK02.assignments.map(({ confirmed, ...row }) => row);
  const accepted = await call('/items/SW-0006/accept', 'POST', { ...acceptK02, committedTrain: '27.04', assignments: intents });
  assert.equal(accepted.status, 200, JSON.stringify(await accepted.json()));
  const row = (await get('/queue')).unassigned.find(({ id }: { id: string }) => id === 'SW-0006');
  assert.ok(row);
  assert.equal(unassignedSub(row), '承诺 27.04 · 开发还有 1 个等分配 · 测试还有 1 个等分配');
  assert.equal(unassignedSub({ marks: ['开发待分配'] }), '开发还有 1 个等分配');
});

test('F-12 / H-09 本周要处理：个人超载一个人一行，涉及的只列需求，去云组带上人', async (t) => {
  const { call, get } = await live(t);
  assert.equal((await call('/pool/parallel', 'POST', { baseVersion: 73, type: '公共事务', personId: '姓名:小王', pct: 60, from: '2027-03-04', to: '2027-05-31' })).status, 200);
  const id = (await (await call('/items', 'POST', { baseVersion: 74, name: '长期超载算例', totalPersonDays: 30 }, '产品甲')).json()).item.id;
  const plan = { phase: '开发', pool: 'P-006', people: 1, pct: 50, personDays: 30, named: ['姓名:小王'], manualStart: '2027-03-04' };
  assert.equal((await call(`/items/${id}/accept`, 'POST', { baseVersion: 75, committedTrain: '27.03', reason: '观察负载', assignments: [plan] })).status, 200);
  assert.equal((await call(`/items/${id}/assignments/force`, 'POST', { baseVersion: 76, assignments: [{ ...plan, id: `${id}-1`, confirmed: true }], reason: '观察硬派' })).status, 200);
  const [capacity, board] = await Promise.all([get('/capacity'), get('/board?types=需求,专项,穿刺')]);
  const rows = queueWork({ items: board.items, capacity }).filter((row) => row.key.startsWith('person:'));
  assert.deepEqual(rows.map((row) => row.text), ['小王 3 月 4～15 日每天超出 10%，涉及长期超载算例']);
  assert.match(rows[0].href!, /^#people\?train=27\.03&pool=P-006&person=/);
});

test('F-35 / V-22 提需求：按紧急程度出字段；理由藏着不带，期望上线日一个值照常带', () => {
  assert.deepEqual([cardForm('普通').reason, cardForm('普通').fixed, cardForm('普通').more], [false, false, '最早可开工、依赖和就绪日期、备注、期望上线日']);
  assert.deepEqual([cardForm('紧急').reason, cardForm('紧急').reasonHint, cardForm('紧急').fixed], [true, '为什么急', false]);
  assert.deepEqual([cardForm('固定日期').reason, cardForm('固定日期').reasonHint, cardForm('固定日期').more], [true, '为什么必须在这天上线', '最早可开工、依赖和就绪日期、备注']);
  // 理由、期望上线日都填了，再在固定日期、紧急、普通之间切几次：值留在框里，提交按最后选的带。
  const values = { name: '切换算例', type: '需求', totalPersonDays: 10, urgencyReason: '客户要', expectedRelease: '2027-04-30', earliestStart: '', dependencyReady: '', dependency: '', note: '' };
  const last = ['固定日期', '紧急', '普通', '固定日期', '普通'].map((urgency) => cardBody(values, urgency));
  assert.deepEqual(last.map((body) => [body.urgency, body.urgencyReason, body.expectedRelease]), [
    ['固定日期', '客户要', '2027-04-30'], ['紧急', '客户要', '2027-04-30'], ['普通', undefined, '2027-04-30'], ['固定日期', '客户要', '2027-04-30'], ['普通', undefined, '2027-04-30']]);
  assert.equal('urgencyReason' in last.at(-1)!, false);
  // 接口的校验错误落在哪一项。
  assert.deepEqual(['固定日期的需求须填期望上线日期', '请填写紧急或固定日期的理由', 'earliestStart 日期格式不对', '需求名称不能重名', '总工作量必须大于 0'].map(cardErrorField),
    ['expectedRelease', 'urgencyReason', 'earliestStart', 'name', 'totalPersonDays']);
  assert.deepEqual(['expectedRelease', 'earliestStart', 'urgencyReason'].map(cardMoreField), [true, true, false]);
});

test('F-35 / V-22 改需求卡：“更多”里有旧值就展开；改成普通不带理由，原来的理由和期望上线日照旧', async (t) => {
  const { call, get } = await live(t);
  const board = await get('/board?types=需求,专项,穿刺');
  const c = [...board.columns.flatMap((col: any) => col.items), ...board.tracking].find((item: any) => item.name === '需求 C');
  assert.ok(c.earliestStart);
  assert.equal(cardForm(c.urgency, c).open, true);
  assert.equal(cardForm('普通', { name: '手造', urgency: '普通' }).open, false);
  // 固定日期时期望上线日在上面，不算“更多”里的旧值。
  assert.equal(cardForm('固定日期', { urgency: '固定日期', expectedRelease: '2027-04-30' }).open, false);
  const posted = cardBody({ name: '固定日期算例', type: '需求', totalPersonDays: 10, urgencyReason: '发布会定在这天', expectedRelease: '2027-04-30',
    earliestStart: '', dependencyReady: '', dependency: '', note: '' }, '固定日期');
  const created = await call('/items', 'POST', { ...posted, baseVersion: 73 }, '产品甲');
  assert.equal(created.status, 200);
  const item = (await created.json()).item;
  const body = cardBody({ name: item.name, type: item.type, totalPersonDays: item.totalPersonDays, urgencyReason: item.urgencyReason, expectedRelease: item.expectedRelease,
    earliestStart: '', dependencyReady: '', dependency: '', note: '' }, '普通');
  assert.equal('urgencyReason' in body, false);
  assert.equal((await call(`/items/${item.id}`, 'PATCH', { ...body, baseVersion: 74 }, '产品甲')).status, 200);
  const after = (await get(`/items/${item.id}`)).item;
  assert.deepEqual([after.urgency, after.urgencyReason, after.expectedRelease], ['普通', '发布会定在这天', '2027-04-30']);
});

test('F-35 / V-22 回看板：筛选和地址来回转一致；承诺班次只留承诺是这一班的', async (t) => {
  const all = { pool: 'P-001', owner: 'U-1', train: '27.03', marked: '预计延期', flagged: true, extras: true, ended: true, q: '需求' };
  assert.deepEqual(boardFilters(boardQuery(all)), all);
  assert.equal(boardQuery(boardFilters('')), '');
  // marked 和“只看有标记的”各自来回，不混。
  assert.deepEqual([boardFilters('marked=预计延期').marked, boardFilters('marked=预计延期').flagged], ['预计延期', false]);
  assert.deepEqual([boardFilters('flagged=1').marked, boardFilters('flagged=1').flagged], ['', true]);
  assert.equal(boardQuery({ ...boardFilters(''), flagged: true }), 'flagged=1');
  const { get } = await live(t);
  const board = await get('/board?types=需求&train=27.03');
  const items = [...board.columns.flatMap((col: any) => col.items), ...board.tracking];
  assert.deepEqual(items.map((item: any) => item.name).sort(), ['需求 B', '需求 C', '需求 F']);
  assert.deepEqual(items.filter((item: any) => boardMatch(item, boardFilters('train=27.03'), false)).map((item: any) => item.name).sort(), ['需求 B', '需求 F']);
  assert.deepEqual(items.filter((item: any) => boardMatch(item, boardFilters('q=C'), false)).map((item: any) => item.name), ['需求 C']);
});

test('F-13 / V-19 / V-20 / V-22 页面上写死的几句：照 13.8 节的字', source, () => {
  const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
  for (const text of ['我的任务', '需要关注', '点任一格，看那一天怎么算出来的；Esc 清掉。', '还没定组的任务',
    '没有等分配的任务。', '填预计总人天。哪个组做、投入几个人，确认排期时或之后再定。', '一句话说清楚要什么', '依赖哪个团队、哪件事', '不填就是今天', '数字是还可安排几人'])
    assert.ok(tsx.includes(text), text);
});

test('F-42 / V-20 键盘：焦点在算式那行（看当天来源、池名）时 Esc 也清掉选中，焦点回到柱格区', source, () => {
  const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
  const handler = tsx.slice(tsx.indexOf('<div class="chart-scroll" onKeyDown='), tsx.indexOf('<div ref={chartRef}'));
  assert.match(handler, /event\.key !== 'Escape'/);
  assert.match(handler, /clear\(\)/);
  assert.match(handler, /\.focus\(\)/);
});

test('F-42 悬停一律用深色浮层：网页上的元素不用 title 提示，第二版不再用 .v2-* 样式', source, () => {
  for (const file of readdirSync(web).filter((name) => name.endsWith('.tsx'))) {
    assert.doesNotMatch(readFileSync(join(web, file), 'utf8'), /<[a-z][a-z0-9]*\b[^<>{}]*\stitle=/, file);
  }
  assert.doesNotMatch(readFileSync(join(web, 'style.css'), 'utf8'), /\.v2-/);
});

const spec = join(process.cwd(), 'docs', '输出', '工具详细设计说明书.md');
test('F-63 1.2.0 的名词解释原文和说明书 5.12 节的表一致', { skip: !existsSync(spec) && '没有说明书' }, async () => {
  const { terms } = await import('../src/web/terms.ts');
  const text = readFileSync(spec, 'utf8');
  const table = text.slice(text.indexOf('**1.2.0 的名词解释**'), text.indexOf('**视觉规范**'));
  const rows = [...table.matchAll(/^\| (\S+) \| (.+) \|$/gm)].filter(([, name]) => name !== '名词' && !name.startsWith('-'));
  assert.equal(rows.length, 13);
  assert.equal(Object.keys(terms).length, 13);
  for (const [, name, tip] of rows) assert.equal((terms as Record<string, string>)[name], tip, name);
  assert.doesNotMatch(Object.values(terms).join(''), /版本经理/);
  const source = readFileSync(join(process.cwd(), 'src/web/index.tsx'), 'utf8');
  for (const [, name] of source.matchAll(/<Term name="([^"]+)"/g)) assert.ok(name in terms, name);
});

test('F-01 / H-08 选身份框：按姓名或工号就地筛，按池分组，不占池放最后', async (t) => {
  const get = await d1(t);
  const { people } = await get('/people');
  assert.deepEqual(identityGroups(people, '开发 5').map((group) => [group.name, group.rows.map((row) => row.name)]), [['开发甲组', ['开发 5']]]);
  const all = identityGroups(people, '');
  assert.equal(all.at(-1)!.name, '还没分组');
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

test('H-12 班次条上每块第二行一律写封版日，两页一样', async (t) => {
  const get = await d1(t);
  const { trains, items, details, train } = await rideData(get);
  const capacity = await get('/capacity');
  const block = (list: BarBlock[], id: string) => list.find((row) => row.train === id)!;
  for (const list of [rideBar(trains, details, {}, items, '2027-03-04'), peopleBar(trains, capacity, {}, '2027-03-04')]) assert.equal(block(list, '27.02').date, '2 月 15 日封版');
  assert.equal(partsText(block(rideBar(trains, details, {}, items, '2027-03-04'), '27.02').status), '等确认发布');
  // H-12 ⑤⑥：27.03 实际 3 月 26 日或 3 月 25 日发布，条上照旧写封版日，日子一行写实际发布日。
  for (const releasedOn of ['2027-03-26', '2027-03-25']) {
    const detail = { ...details['27.03'], boarding: [], releasedOn };
    const bar = rideBar([train('27.03')], { '27.03': detail }, { '27.03': { deferred: [] } }, items, '2027-03-30');
    assert.equal(bar[0].date, '3 月 15 日封版');
    assert.match(partsText(ridePage({ train: train('27.03'), detail, report: { deferred: [], withdrawn: [], onTime: [], early: [] }, items, today: '2027-03-30' }).date), new RegExp(`${day(releasedOn)}发布`));
  }
});

// ---- 第 6 批（D-160～D-162）----

/** 能改日子的 D1 实例：先按 3 月 4 日取一次（冻结 3 月 3 日），onDate 以后读接口时补算到前一天的快照（同 H-15 的重启，D-93）。 */
async function live(t: TestContext, calendar: CalendarConfig = config) {
  let today = '2027-03-04';
  const clock = createClock(undefined, () => new Date(`${today}T02:00:00Z`));
  const store = await SQLiteStore.open(':memory:', clock);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar, instance: '体验', logError: (_, error) => t.diagnostic(String(error)) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  const call = (path: string, method = 'GET', data?: object, user = '开发经理乙') => fetch(`http://127.0.0.1:${address.port}/api/v1${path}`, { method, body: data && JSON.stringify(data),
    headers: { 'X-Capboard-User': encodeURIComponent(user), ...data ? { 'Content-Type': 'application/json' } : {} } });
  const get = async (path: string) => (await call(path)).json();
  await get('/capacity');
  return { call, get, onDate: (date: string) => { today = date; } };
}

/** 人力页的一次取数：按 GET /calendar 算窗口的工作日，GET /capacity?level=person 和 /capacity/load 同一段日子。 */
async function peopleAt(get: (path: string) => Promise<any>, from: string, to: string, label: string, today: string, seal?: string) {
  const [capacity, load, board, calendar] = await Promise.all([get(`/capacity?from=${from}&to=${to}&level=person`), get(`/capacity/load?from=${from}&to=${to}`),
    get('/board?types=需求,专项,穿刺'), get('/calendar')]);
  const days = new Workdays(calendar.config).between(from, to);
  return { capacity, load, items: board.items, view: peopleView(capacity, load, board.items, label, today, seal, days) };
}
const poolRow = (view: ReturnType<typeof peopleView>, name: string) => view.table.flatMap((group) => group.pools).find((row) => row.name === name)!;

test('F-08 / F-42 日历没配全的班（D-162）：两页灰着点不了，悬停写原因；日历配全以后能选', async (t) => {
  const short = { ...config, trainYears: [2027, 2028] } as CalendarConfig;
  const { get } = await live(t, short);
  const [overview, capacity, board] = await Promise.all([get('/overview'), get('/capacity'), get('/board?types=需求,专项,穿刺')]);
  const details: Record<string, any> = {};
  for (const train of overview.trains.filter((row: any) => row.depart && !row.problem)) details[train.train] = await get(`/trains/${train.train}`);
  for (const list of [rideBar(overview.trains, details, {}, board.items, '2027-03-04'), peopleBar(overview.trains, capacity, {}, '2027-03-04')]) {
    const gap = list.find((block) => block.train === '28.01')!;
    assert.deepEqual([gap.date, partsText(gap.status), gap.off, gap.tip, gap.why], ['日历没配全', '', true, '日历范围不够（到 2027-12-31）', '28.01 日历没配全']);
    assert.equal(list.find((block) => block.train === '27.12')!.off, false);
  }
  // 配全到 2028 年底：28.01 能选，27.12 的下一块就是它。
  const { get: full } = await live(t, { ...short, range: { ...config.range, to: '2028-12-31' } } as CalendarConfig);
  const [all, base] = await Promise.all([full('/overview'), full('/capacity')]);
  const blocks = peopleBar(all.trains, base, {}, '2027-03-04');
  const at = blocks.findIndex((block) => block.train === '27.12');
  assert.deepEqual([blocks[at + 1].train, blocks[at + 1].off, blocks[at + 1].date], ['28.01', false, '1 月 13 日封版']);
});

test('F-08 / F-42 地址里的班不能选（D-162）：没有这一班、日历没配全、不发车都选当前班并写原因；以前的班照选', async (t) => {
  const { get } = await live(t, { ...config, trainYears: [2027, 2028] } as CalendarConfig);
  const [overview, capacity] = await Promise.all([get('/overview'), get('/capacity')]);
  const blocks = peopleBar(overview.trains, capacity, {}, '2027-03-04');
  const current = currentTrain(overview.trains, '2027-03-04');
  assert.deepEqual(['99.99', '28.01', '27.01', '27.02', undefined].map((wanted) => pickTrain(blocks, wanted, current)), [
    { selected: '27.03', note: '没有 99.99 这一班，显示当前班 27.03。' }, { selected: '27.03', note: '28.01 的日历没配全，显示当前班 27.03。' },
    { selected: '27.03', note: '27.01 不发车，显示当前班 27.03。' }, { selected: '27.02' }, { selected: '27.03' }]);
});

test('H-13 / H-17 已发车的班按承诺班次分组：27.03 承诺以后的班，27.04 承诺以前的班（D-162）', async (t) => {
  const { call, get, onDate } = await live(t);
  let baseVersion = 73;
  const write = async (path: string, fields: object, method = 'POST', user = '开发经理乙') => {
    const res = await call(path, method, { ...fields, baseVersion }, user);
    const body = await res.json();
    assert.equal(res.status, 200, `${path} ${JSON.stringify(body.error)}`);
    baseVersion = body.dataVersion;
    return body;
  };
  // H-13 的写入顺序（test/v2.test.ts 的 L3 / H-12 / H-13）：小需求 H 承诺 27.04、上了 27.03；需求 F 27.03 记本班未上车、上了 27.04。
  const { item } = await write('/items', { name: '小需求 H', totalPersonDays: 2 }, 'POST', '产品甲');
  await write(`/items/${item.id}/accept`, { committedTrain: '27.04', reason: '先承诺次班', assignments: [
    { phase: '开发', pool: 'P-001', people: 1, personDays: 2, named: ['姓名:开发 6'], confirmed: true }] });
  onDate('2027-03-05');
  await write(`/assignments/${item.id}-1/finish`, { actualStart: '2027-03-04', actualFinish: '2027-03-05' }, 'POST', '开发 6');
  await write('/assignments/SW-0003-1/finish', { actualFinish: '2027-03-05' }, 'POST', '开发 5');
  onDate('2027-03-09');
  await write('/assignments/SW-0009-1/finish', { actualFinish: '2027-03-09' }, 'POST', '接入组长甲');
  onDate('2027-03-10');
  await write('/assignments/SW-0003-2/finish', { actualStart: '2027-03-08', actualFinish: '2027-03-10', reportNo: 'R-B' }, 'POST', '测试 2');
  onDate('2027-03-15');
  await write('/items/SW-0007/recommit', { withTrain: false, reason: '改成配置下发' });
  await write('/trains/27.03/boarding', { itemId: 'SW-0003', boarded: true, merged: true });
  await write('/trains/27.03/boarding', { itemId: item.id, boarded: true, merged: true });
  await write('/trains/27.03/boarding', { itemId: 'SW-0009', boarded: false, nextTrain: '27.04', reason: '主干待合入' });
  onDate('2027-03-18');
  await write('/assignments/SW-0001-1/finish', { actualFinish: '2027-03-18' });
  onDate('2027-03-26');
  await write('/trains/27.03/report', { releasedOn: '2027-03-25', fullTestPersonDays: 9.5 }, 'PUT');
  onDate('2027-04-09');
  await write('/assignments/SW-0001-2/finish', { actualStart: '2027-03-19', actualFinish: '2027-04-09', reportNo: 'R-A' }, 'POST', '测试 1');
  onDate('2027-04-13');
  await write('/trains/27.04/boarding', { itemId: 'SW-0001', boarded: true, merged: true });
  await write('/trains/27.04/boarding', { itemId: 'SW-0009', boarded: true, merged: true });
  onDate('2027-04-26');
  await write('/trains/27.04/report', { releasedOn: '2027-04-23' }, 'PUT');
  const [overview, board] = await Promise.all([get('/overview'), get('/board?types=需求,专项,穿刺')]);
  assert.equal(board.items.find((row: any) => row.id === 'SW-0009').committedTrain, '27.03');
  const page = async (id: string) => {
    const [detail, report] = await Promise.all([get(`/trains/${id}`), get(`/trains/${id}/report`)]);
    const view = ridePage({ train: overview.trains.find((row: any) => row.train === id), detail, report, items: board.items, today: '2027-04-26' });
    return [partsText(view.conclusion), ...view.groups.map((group) => `${group.title} · ${group.rows.length}：${group.rows.map((row) => `${row.name} ${row.board.text}`).join('、')}`),
      partsText(releaseReport(report)[0].parts)];
  };
  assert.deepEqual(await page('27.03'), ['3 月 25 日发车：上了 2 条，按时 1；顺延 1（承诺未兑现）。另有 1 条承诺以后的班，提前上了本班。',
    '顺延 · 1：需求 F 本班未上车', '按时 · 1：需求 B ✓ 按时', '承诺以后的班 · 1：小需求 H 提前上车 · 承诺 27.04', '按时 1 · 提前 0 · 顺延 1 · 撤出 0']);
  assert.deepEqual(await page('27.04'), ['4 月 23 日发车：上了 2 条，按时 1、提前 1；撤出 1。另有 1 条承诺以前的班，顺延上了本班。',
    '撤出 · 1：需求 C 撤出', '按时 · 1：大需求 A ✓ 按时', '提前 · 1：小需求 H ✓ 提前', '承诺以前的班 · 1：需求 F 顺延上车 · 承诺 27.03', '按时 1 · 提前 1 · 顺延 0 · 撤出 1']);
});

test('H-16 全量测试日的窗口（D-161）：自定义 3 月 16～18 日不出错，测试不写人数、池表留空，超载照算', async (t) => {
  const { get, onDate } = await live(t);
  const { view } = await peopleAt(get, '2027-03-16', '2027-03-18', '3 月 16～18 日', '2027-03-04');
  assert.equal(partsText(view.verdict), '人手够：没有组排多，也没有排满的日子');
  assert.equal(view.summary, '3 月 16～18 日每天还可安排 SE 2.5、开发 9.5 人；测试这几天都是 27.03 的全量测试，不算。');
  assert.doesNotMatch(view.summary, /测试 0|—/);
  assert.deepEqual(view.chart.find((row) => row.name === '测试')!.values, [2, 2, 2]);
  assert.equal(view.chartNote, '3 月 16～18 日是 27.03 的全量测试，测试全员在测。');
  const tester = poolRow(view, '测试');
  assert.deepEqual([tester.value, tester.tight, tester.skip], [null, '', '这几天都是 27.03 的全量测试，不算']);
  assert.equal(view.loads.rows.map((row) => `${row.name} ${row.load} ${row.amount}`).find((row) => row.startsWith('测试 ')), '测试 100% 9 / 9 人天');
  assert.deepEqual(view.use, { dev: '29.6%', test: '60%' });   // 开发一类 12 / 40.5 人天
  // 今天 3 月 26 日：27.05 的窗口里有 27.04 的全量测试（4 月 14～16 日），测试池超载照算，条上“超载 3 天”。
  onDate('2027-03-26');
  const [overview, capacity] = await Promise.all([get('/overview'), get('/capacity')]);
  const bar = peopleBar(overview.trains, capacity, {}, '2027-03-26');
  assert.deepEqual(['27.03', '27.04', '27.05'].map((id) => partsText(bar.find((block) => block.train === id)!.status)), ['已过去', '超出 1 天', '超出 3 天']);
});

test('H-15 以前的班看快照：今天 3 月 26 日选 27.03；D1 选 27.02 整段没有记录（D-160）', async (t) => {
  const { get, onDate } = await live(t);
  const calendar = await get('/calendar');
  const workdays = new Workdays(calendar.config).days;
  const overview = await get('/overview');
  // D1（3 月 4 日）的 27.02：整段没有记录，不出 0。
  const none = pastWindow(overview.trains, '27.02', workdays, calendar.config.scheduleFrom)!;
  assert.equal(none.head, '1 月 4 日～2 月 15 日 · 已过去，数取每天的快照');
  const empty = (await peopleAt(get, none.from, none.to, '27.02 窗口', '2027-03-04', '2027-02-15')).view;
  assert.deepEqual([empty.none, partsText(empty.verdict), empty.summary], [true, '这一班的日子里没有记录，那时工具里还没有数据。', '']);
  assert.deepEqual(pastPeopleLine(empty, '27.02'), { parts: [{ text: '这一班的日子里没有记录，那时工具里还没有数据。' }], link: '' });
  assert.deepEqual(longTermBlock((await get('/capacity/load')).longTerm), { range: '最近 60 个工作日 · 已有记录 1 天', rows: [], empty: '没有经常排多的人和组（超出不少于 12 天才算）。' });
  // 今天 3 月 26 日：27.03 成了以前的班，3 月 3 日起有快照。
  onDate('2027-03-26');
  const window = pastWindow(overview.trains, '27.03', workdays, calendar.config.scheduleFrom)!;
  assert.equal(window.head, '2 月 16 日～3 月 15 日 · 已过去，数取每天的快照');
  const { view, capacity } = await peopleAt(get, window.from, window.to, '27.03 窗口', '2027-03-26', '2027-03-15');
  assert.deepEqual([view.past, partsText(view.verdict), view.summary, view.earlier], [true, '接入组超出 8 天，最多 0.1 人的工作量', '这段时间开发用了 49%，测试 0%。', undefined]);
  assert.equal(view.dates.length, 20);
  assert.deepEqual(view.chart.find((row) => row.name === '开发')!.values.slice(0, 12), [...Array(11).fill(null), 0]);   // 3 月 3 日以前的 11 天空着，3 月 3 日照实画
  assert.equal(view.chartNote, '3 月 3 日以前没有记录。');
  assert.ok(view.gone.every(Boolean));
  assert.deepEqual(view.loads.rows.slice(0, 3).map((row) => `${row.name} ${row.load} ${row.amount}`), ['接入组 110% 8.8 / 8 人天', '开发甲组 66.7% 48 / 72 人天', 'SE 组 40% 8 / 20 人天']);
  assert.equal(view.open, 'P-007');
  assert.deepEqual([view.pending, view.table.flatMap((group) => group.pools).flatMap((row) => row.intents), view.loads.soon], [[], [], '']);
  const access = view.detail('P-007');
  assert.deepEqual(access.lines.map((line) => `${line.name} ${line.segments.map((bar) => `${view.dates[bar.from]}+${bar.span} ${bar.text}`).join(' ')} ${line.tail}`.trim()),
    ['配置 E 2027-03-04+8 60%', '需求 F 2027-03-04+8 50% · 超额安排']);
  assert.deepEqual(access.intents, []);
  assert.deepEqual(poolSources(capacity, 'P-007').map((row) => row.name), ['配置 E · 开发', '需求 F · 开发']);
  assert.deepEqual(pastPeopleLine(view, '27.03'), { parts: [{ text: '这一班的日子里：' }, { text: '接入组' }, { text: '超出 8 天', tone: 'bad' }, { text: ' · 开发用了 49%、测试 0%' }], link: '看 27.03 的各组人手 →' });
  assert.deepEqual(longTermBlock((await get('/capacity/load')).longTerm), { range: '最近 60 个工作日 · 已有记录 17 天', rows: [{ name: '接入组', kind: '组', days: '超出 16 天' }], empty: '' });
});

test('F-42 / H-15 按日子看（D-160）：本月从 1 号算，今天以前和今天起两段；最近 60 天只有已过去一段', async (t) => {
  const { get, onDate } = await live(t);
  const month = (await peopleAt(get, '2027-03-01', '2027-03-31', '本月', '2027-03-04')).view;
  assert.equal(partsText(month.earlier!), '已过去（有记录的 1 个工作日）：有 1 天排满。');
  assert.equal(partsText(month.verdict), '今天起，接入组 3 月 4～9 日每天超出 0.1 人的工作量');
  assert.equal(month.summary, '今天起每天还可安排 SE 1.5、开发 7.4、测试 4 人。');
  assert.equal(month.chartNote, '3 月 3 日以前没有记录。3 月 16～18 日是 27.03 的全量测试，测试全员在测。');
  assert.deepEqual([month.head[month.dates.indexOf('2027-03-04')], month.gone[month.dates.indexOf('2027-03-03')], month.gone[month.dates.indexOf('2027-03-04')]], ['3/4 今天', true, false]);
  assert.equal(poolRow(month, '测试').value, 2);
  const recent = (await peopleAt(get, '2027-03-03', '2027-03-03', '最近 60 天', '2027-03-04')).view;
  assert.deepEqual([recent.past, partsText(recent.verdict), recent.summary], [true, '有 1 天排满', '这段时间开发用了 100%，测试 0%。']);
  onDate('2027-03-26');
  const later = await peopleAt(get, '2027-03-01', '2027-03-31', '本月', '2027-03-26');
  assert.equal(partsText(later.view.earlier!), '已过去（有记录的 17 个工作日）：接入组超出 16 天，最多 0.1 人的工作量。');
  assert.equal(partsText(later.view.verdict), '今天起，接入组 3 月 26 日超出 0.1 人的工作量');
  assert.equal(later.view.summary, '今天起每天还可安排 SE 1.5、开发 7.4、测试 3 人。');
  // H-15 ⑥ 的负载 SE 34%、开发 45.6%、测试 14.6% 是按类别相加的（SE 只有 SE 组一个池）。
  assert.deepEqual([later.view.loads.rows.find((row) => row.name === 'SE 组')!.load, later.view.use], ['34%', { dev: '45.6%', test: '14.6%' }]);
});

test('F-08 人力页的数接回来源（D-162）：整根容量条、一段、一天，来源写来自哪一条写入', async (t) => {
  const { get } = await live(t);
  const [capacity, changes] = await Promise.all([get('/capacity?train=27.03&level=person'), get('/changes')]);
  const whole = poolSources(capacity, 'P-001');
  assert.deepEqual(whole.map((row) => `${row.name} ${row.personDays}`), ['大需求 A · 开发 24', '年度专项 · 开发 8', '需求 B（开发 2、配合测试 3） 5']);
  assert.deepEqual(poolSources(capacity, 'P-001', { only: ['SW-0001-1'] }).map((row) => row.name), ['大需求 A · 开发']);
  assert.deepEqual(poolSources(capacity, 'P-001', { date: '2027-03-04' }).map((row) => `${row.name} ${row.personDays}`), ['大需求 A · 开发 3', '年度专项 · 开发 1', '需求 B · 开发 1']);
  // 来自哪一条写入按承接对（D-162）：年度专项的承接 3 月 4 日开工记过一笔，取它；大需求 A、需求 B 的两条承接都只有导入那一笔。
  assert.deepEqual(whole.map((row) => `${row.name.split(/ · |（/)[0]} ${sourceWrites(row, changes.entries, '2027-03-04')}`),
    ['大需求 A 第 33 条写入（第 1 次导入 · 事务!2）', '年度专项 第 61 条写入', '需求 B 第 35 条写入（第 1 次导入 · 事务!4）']);
  // 不带承接编号的写入（需求 C 的 item.create 没有承接）不顶替；对不上的承接不写。
  assert.deepEqual([sourceWrite({ id: 'SW-0007-1', itemId: 'SW-0007' }, changes.entries), sourceWrite({ id: 'SW-9999-1', itemId: 'SW-9999' }, changes.entries)], ['第 66 条写入', '']);
  const view = peopleView(capacity, undefined, (await get('/board?types=需求,专项,穿刺')).items, '27.03 窗口', '2027-03-04', '2027-03-15');
  assert.deepEqual(view.detail('P-001').bar.parts.map((part) => `${part.name} ${part.ids.join('、')}`), ['大需求 A SW-0001-1', '年度专项 SW-0002-1', '需求 B SW-0003-1、SW-0003-3']);
});

test('H-09 长期超载一块：写入到 3 月 22 日以后小王一行（F-49，D-162）', async (t) => {
  const { call, get, onDate } = await live(t);
  const post = async (path: string, data: object, user = '开发经理乙') => assert.equal((await call(path, 'POST', data, user)).status, 200, path);
  await post('/pool/parallel', { baseVersion: 73, type: '公共事务', personId: '姓名:小王', pct: 60, from: '2027-03-04', to: '2027-05-31' });
  const id = (await (await call('/items', 'POST', { baseVersion: 74, name: '长期超载算例', totalPersonDays: 30 }, '产品甲')).json()).item.id;
  const plan = { phase: '开发', pool: 'P-006', people: 1, pct: 50, personDays: 30, named: ['姓名:小王'], manualStart: '2027-03-04' };
  await post(`/items/${id}/accept`, { baseVersion: 75, committedTrain: '27.03', reason: '观察负载', assignments: [plan] });
  await post(`/items/${id}/assignments/force`, { baseVersion: 76, assignments: [{ ...plan, id: `${id}-1`, confirmed: true }], reason: '观察硬派' });
  onDate('2027-03-09');
  await post('/assignments/SW-0009-1/finish', { baseVersion: 77 }, '接入组长甲');
  onDate('2027-03-10');
  await post('/assignments/SW-0008-1/finish', { baseVersion: 78 }, '接入组长甲');
  onDate('2027-03-22');
  assert.deepEqual(longTermBlock((await get('/capacity/load')).longTerm)!.rows, [{ name: '小王', kind: '人', days: '超出 12 天' }]);
});

test('F-08 来源按那一天取写入（D-162）：今天以前的日子取那天结束以前最后一条，今天起取最新的', async (t) => {
  const { call, get, onDate } = await live(t);
  onDate('2027-03-18');
  const res = await call('/assignments/SW-0001-1/finish', 'POST', { baseVersion: 73, actualFinish: '2027-03-18' });
  assert.equal(res.status, 200);
  onDate('2027-03-26');
  const [capacity, changes] = await Promise.all([get('/capacity?from=2027-02-16&to=2027-03-15&level=person'), get('/changes')]);
  const finish = changes.entries.at(-1);
  assert.deepEqual([finish.kind, finish.target.id], ['assign.finish', 'SW-0001-1']);
  const row = poolSources(capacity, 'P-001').find((source) => source.itemId === 'SW-0001')!;
  // 27.03 的窗口到 3 月 15 日，那时大需求 A 的承接还只有导入那一笔；3 月 18 日的做完不算。
  assert.equal(sourceWrites(row, changes.entries, '2027-03-26'), '第 33 条写入（第 1 次导入 · 事务!2）');
  assert.equal(sourceWrite({ id: 'SW-0001-1', itemId: 'SW-0001' }, changes.entries), `第 ${finish.seq} 条写入`);
});

test('F-08 / H-16 来源对所有占用写来自哪一条写入（D-162）：全量测试对班次参数，并行占用对 parallel.upsert，内置日历的写“内置日历配置”', async (t) => {
  const { call, get } = await live(t);
  const [full, changes] = await Promise.all([get('/capacity?from=2027-03-16&to=2027-03-18&level=person'), get('/changes')]);
  const test = poolSources(full, 'P-002');
  assert.deepEqual(test.map((row) => `${row.name} ${row.personDays} ${sourceWrites(row, changes.entries, '2027-03-04')}`), ['27.03 全量测试 9 第 23 条写入（第 1 次导入 · 班次参数!4）']);
  // 那时还没设过班次参数（导入在 3 月 3 日）、日历以外的班：用的是内置日历的默认值。
  assert.deepEqual([sourceWrite({ id: '27.03-全量测试' }, changes.entries, '2027-03-02'), sourceWrite({ id: '28.02-全量测试' }, changes.entries),
    sourceWrite({ id: '27.03-开发修问题' }, changes.entries)], ['内置日历配置', '内置日历配置', '内置日历配置']);
  // H-09 第一步：小王 60% 公共事务，来源是这一条 parallel.upsert。
  const res = await call('/pool/parallel', 'POST', { baseVersion: 73, type: '公共事务', personId: '姓名:小王', pct: 60, from: '2027-03-04', to: '2027-05-31' });
  assert.equal(res.status, 200);
  const [capacity, after] = await Promise.all([get('/capacity?train=27.03&level=person'), get('/changes')]);
  const write = after.entries.at(-1);
  assert.equal(write.kind, 'parallel.upsert');
  const row = poolSources(capacity, 'P-006').find((source) => source.name === '公共事务')!;
  assert.deepEqual([row.personDays, sourceWrites(row, after.entries, '2027-03-04')], [4.8, `第 ${write.seq} 条写入`]);
});

test('F-08 / K-02 勾了“显示试算”，来源跟着叠加后的数，试算那几段标“试算”（D-162）', async (t) => {
  const { call, get } = await live(t);
  const res = await call('/trials/saved', 'POST', { baseVersion: 73, itemId: 'SW-0006', assignments: acceptK02.assignments }, '产品甲');
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const [base, overlay, changes, board] = await Promise.all([get('/capacity?train=27.03&level=person'), get('/capacity?train=27.03&level=person&overlay=true'),
    get('/changes'), get('/board?types=需求,专项,穿刺')]);
  const save = changes.entries.at(-1);
  assert.equal(save.kind, 'trial.save');
  const bar = peopleView(overlay, undefined, board.items, '27.03 窗口', '2027-03-04', '2027-03-15').detail('P-001').bar;
  const trialPart = bar.parts.find((part) => part.trial)!;
  assert.match(trialPart.tip, /^15 人天的新事务（保存的结果）：/);
  const whole = poolSources(overlay, 'P-001');
  assert.ok(whole.reduce((n, row) => n + row.personDays, 0) > poolSources(base, 'P-001').reduce((n, row) => n + row.personDays, 0));
  const part = poolSources(overlay, 'P-001', { only: trialPart.ids });
  assert.deepEqual(part.map((row) => [row.trial, row.personDays, sourceWrites(row, changes.entries, '2027-03-04')]),
    [[true, trialPart.personDays, `第 ${save.seq} 条写入（保存这次结果）`]]);
  assert.ok(whole.filter((row) => !row.trial).every((row) => !row.name.startsWith('15 人天')));
});

test('F-08 / F-42 日历用完、没有当前班（D-162）：两页默认和地址兜底都落在最后一班 27.12，写明原因', async (t) => {
  const { get, onDate } = await live(t);
  onDate('2027-12-16');
  const [overview, capacity, board] = await Promise.all([get('/overview'), get('/capacity'), get('/board?types=需求,专项,穿刺')]);
  const current = currentTrain(overview.trains, '2027-12-16');
  assert.equal(current, undefined);
  const details: Record<string, any> = {};
  for (const train of overview.trains.filter((row: any) => row.depart && !row.problem)) details[train.train] = await get(`/trains/${train.train}`);
  for (const blocks of [peopleBar(overview.trains, capacity, {}, '2027-12-16'), rideBar(overview.trains, details, {}, board.items, '2027-12-16')] as BarBlock[][]) {
    assert.deepEqual([undefined, '99.99', '27.01', '27.05'].map((wanted): { selected?: string; note?: string } => pickTrain(blocks, wanted, current)), [
      { selected: '27.12', note: '日历里已经没有当前班，显示最后一班 27.12。' },
      { selected: '27.12', note: '没有 99.99 这一班；日历里已经没有当前班，显示最后一班 27.12。' },
      { selected: '27.12', note: '27.01 不发车；日历里已经没有当前班，显示最后一班 27.12。' }, { selected: '27.05' }]);
  }
  const gap = peopleBar(overview.trains, capacity, {}, '2027-12-16').map((block) => block.train === '27.12' ? { ...block, off: true, gap: true } : block);
  assert.deepEqual(pickTrain(gap, '27.12', undefined), { selected: '27.11', note: '27.12 的日历没配全；日历里已经没有当前班，显示最后一班 27.11。' });
});

test('F-08 / H-16 班次参数的来源按字段对（D-162）：只清空分摊不算默认，改天数的写入算进去；今天以前按 payload、今天起按日历，两边一样', async (t) => {
  const { call, get } = await live(t);
  const put = async (baseVersion: number, data: object) => assert.equal((await call('/calendar/trains/27.03', 'PUT', { baseVersion, reason: '复检', ...data })).status, 200);
  const look = async () => {
    const [capacity, changes, calendar] = await Promise.all([get('/capacity?train=27.04&level=person'), get('/changes'), get('/calendar')]);
    const row = poolSources(capacity, 'P-002').find((source) => source.name === '27.03 全量测试')!;
    const viaPayload = sourceWrites(row, changes.entries, '2027-03-04');
    assert.equal(sourceWrites(row, changes.entries, '2027-03-04', calendar.trains), viaPayload);
    return `${row.personDays} ${daySpan(row.days[0], row.days.at(-1))} ${viaPayload}`;
  };
  await put(73, { fullTestPersonDays: 12, fullTestShares: { 'P-002': 12 } });
  assert.equal(await look(), '12 3 月 16～18 日 第 74 条写入');
  await put(74, { fullTestShares: null });
  assert.equal(await look(), '12 3 月 16～18 日 第 74 条写入');
  await put(75, { fullTestDays: 4 });
  assert.equal(await look(), '12 3 月 15～18 日 第 76 条写入');
  // 再清空总人天和天数（第 77、78 条）：最后一次写入把字段清空的算默认，日历 params 里代入的默认值也不算，两条路都写“内置日历配置”（复检 3 第 1 条）。
  await put(76, { fullTestPersonDays: null });
  await put(77, { fullTestDays: null });
  assert.equal(await look(), '120 3 月 16～18 日 内置日历配置');
  const { entries } = await get('/changes');
  const calendar = await get('/calendar');
  for (const until of [undefined, '2027-03-17']) assert.equal(sourceWrite({ id: '27.03-全量测试' }, entries, until, until ? undefined : calendar.trains), '内置日历配置');
  assert.equal(sourceWrite({ id: '27.03-全量测试' }, entries, '2027-03-02'), '内置日历配置');
});

test('F-08 / K-02 并进“其他”的段里有试算，写“其他（含试算）”（D-162）', async (t) => {
  const { call, get } = await live(t);
  let version = 73;
  for (const number of [6, 7, 8]) {
    const res = await call('/pool/parallel', 'POST', { baseVersion: version++, type: '公共事务', name: `公共事务 ${number}`, personId: `姓名:开发 ${number}`, pct: 50, from: '2027-03-04', to: '2027-03-15' });
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  }
  const saved = await call('/trials/saved', 'POST', { baseVersion: version, itemId: 'SW-0006', assignments: [
    { id: 'SW-0006-1', phase: '开发', pool: 'P-001', people: 1, pct: 100, personDays: 1, confirmed: true }] }, '产品甲');
  assert.equal(saved.status, 200);
  const [overlay, board] = await Promise.all([get('/capacity?train=27.03&level=person&overlay=true'), get('/board?types=需求,专项,穿刺')]);
  const other = peopleView(overlay, undefined, board.items, '27.03 窗口', '2027-03-04', '2027-03-15').detail('P-001').bar.parts.at(-1)!;
  assert.deepEqual([other.name, other.personDays, other.tip], ['其他（含保存的结果）', 13, '其他（含保存的结果）：13 人天']);
  assert.deepEqual(poolSources(overlay, 'P-001', { only: other.ids }).filter((row) => row.trial).map((row) => row.personDays), [1]);
  // 没指定人员的试算单独一行，条上直接写“（试算）”，用试算样式（复检 3 第 5 条）。
  const loose = peopleView(overlay, undefined, board.items, '27.03 窗口', '2027-03-04', '2027-03-15').detail('P-001').lines.at(-1)!;
  assert.deepEqual(loose.segments.map((bar) => [bar.text, bar.trial]), [['（保存的结果）1 人', true]]);
});

test('F-08 / F-42 地址兜底的提示只在兜底那一下出（D-162）：自己换班以后不再出，切回最后一班也不出', () => {
  const blocks = [{ train: '27.05' }, { train: '27.12' }].map((row) => ({ ...row, date: '', status: [], off: false })) as unknown as BarBlock[];
  let held: { train: string; text: string } | undefined;
  const step = (wanted: string | undefined) => { const next = fallbackNote(held, wanted, pickTrain(blocks, wanted, undefined)); held = next.held; return next.note; };
  assert.deepEqual([step('99.99'), step('27.12'), step('27.12'), step('27.05'), step('27.12')], [
    '没有 99.99 这一班；日历里已经没有当前班，显示最后一班 27.12。', '没有 99.99 这一班；日历里已经没有当前班，显示最后一班 27.12。',
    '没有 99.99 这一班；日历里已经没有当前班，显示最后一班 27.12。', undefined, undefined]);
  held = undefined;
  assert.deepEqual([step(undefined), step('27.12'), step('27.05'), step('27.12')], ['日历里已经没有当前班，显示最后一班 27.12。', '日历里已经没有当前班，显示最后一班 27.12。', undefined, undefined]);
});

test('F-08 人力页的时间条能点开看来源（D-162）：一段只列这个人、这条占用在窗口里的部分，写入同容量条', async (t) => {
  const { get } = await live(t);
  const [capacity, changes, calendar, board] = await Promise.all([get('/capacity?train=27.03&level=person'), get('/changes'), get('/calendar'), get('/board?types=需求,专项,穿刺')]);
  const view = peopleView(capacity, undefined, board.items, '27.03 窗口', '2027-03-04', '2027-03-15');
  const lines = view.detail('P-001').lines;
  assert.deepEqual(lines.map((line) => `${line.name}：${line.segments.map((bar) => bar.tip).join('；')}`),
    ['开发 1～3：开发 1～3 · 大需求 A · 100%', '开发 4：开发 4 · 年度专项 · 100%', '开发 5：开发 5 · 需求 B 开发；开发 5 · 需求 B 配合测试', '开发 6～8：']);
  const look = (pick: any) => segmentSources(capacity, 'P-001', pick).map((row) => `${row.name} ${row.personDays} ${daySpan(row.days[0], row.days.at(-1))} ${sourceWrites(row, changes.entries, '2027-03-04', calendar.trains)}`);
  // 合成一行的 3 个人，一人一行；开发 1 的大需求 A 在 27.03 窗口里 8 人天。
  assert.deepEqual(look(lines[0].segments[0].pick), ['开发 1 · 大需求 A · 开发 8 3 月 4～15 日 第 33 条写入（第 1 次导入 · 事务!2）',
    '开发 2 · 大需求 A · 开发 8 3 月 4～15 日 第 33 条写入（第 1 次导入 · 事务!2）', '开发 3 · 大需求 A · 开发 8 3 月 4～15 日 第 33 条写入（第 1 次导入 · 事务!2）']);
  // 一个人的一段只列这条占用：开发 5 的配合测试段不带开发段。
  assert.deepEqual(look(lines[2].segments[1].pick), ['需求 B · 配合测试 3 3 月 8～10 日 第 35 条写入（第 1 次导入 · 事务!4）']);
  // 按人数的池（接入组）一条承接一行，列整池的人天。
  const access = view.detail('P-007').lines;
  assert.deepEqual(access.map((line) => look2(line.segments[0].pick)), [['配置 E · 开发 3 3 月 4～10 日'], ['需求 F · 开发 2 3 月 4～9 日']]);
  function look2(pick: any) { return segmentSources(capacity, 'P-007', pick).map((row) => `${row.name} ${row.personDays} ${daySpan(row.days[0], row.days.at(-1))}`); }
});

test('F-08 时间条一段只算它覆盖的日子（D-162，复检 3 第 2 条）：被并行事项切出来的两天段，点开 2.4 人天', async (t) => {
  const { call, get } = await live(t);
  const res = await call('/pool/parallel', 'POST', { baseVersion: 73, type: '公共事务', name: '公共事务', personId: '姓名:开发 1', pct: 20, from: '2027-03-08', to: '2027-03-09' });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const [capacity, changes, board] = await Promise.all([get('/capacity?train=27.03&level=person'), get('/changes'), get('/board?types=需求,专项,穿刺')]);
  const line = peopleView(capacity, undefined, board.items, '27.03 窗口', '2027-03-04', '2027-03-15').detail('P-001').lines.find((row) => row.name === '开发 1')!;
  const bar = line.segments.find((segment) => segment.pick?.srcs.length === 2)!;
  assert.deepEqual(bar.pick!.dates, ['2027-03-08', '2027-03-09']);
  const rows = segmentSources(capacity, 'P-001', bar.pick!);
  assert.deepEqual(rows.map((row) => `${row.name} ${row.personDays} ${daySpan(row.days[0], row.days.at(-1))} ${sourceWrites(row, changes.entries, '2027-03-04')}`),
    ['大需求 A · 开发 2 3 月 8～9 日 第 33 条写入（第 1 次导入 · 事务!2）', '公共事务 0.4 3 月 8～9 日 第 74 条写入']);
  // 同一条占用的另外两段各算各的：前一段 3 月 4～5 日 2 人天。
  assert.deepEqual(segmentSources(capacity, 'P-001', line.segments[0].pick!).map((row) => row.personDays), [2]);
});

test('F-08 / F-42 自己换班，两页的兜底提示一起结束（D-162，复检 3 第 4 条）', () => {
  const blocks = [{ train: '27.05' }, { train: '27.12' }].map((row) => ({ ...row, date: '', status: [], off: false })) as unknown as BarBlock[];
  const at = (page: string, wanted: string) => pageNote(page, wanted, pickTrain(blocks, wanted, undefined)).note;
  assert.equal(at('people', '99.99'), '没有 99.99 这一班；日历里已经没有当前班，显示最后一班 27.12。');
  assert.equal(at('people', '27.12'), '没有 99.99 这一班；日历里已经没有当前班，显示最后一班 27.12。');
  // 到班次页点 27.05 再点 27.12（各是一次自己换班），切回人力页的 27.12 不再写旧提示。
  endFallbacks(); assert.equal(at('ride', '27.05'), undefined);
  endFallbacks(); assert.equal(at('ride', '27.12'), undefined);
  assert.equal(at('people', '27.12'), undefined);
});

test('F-08 / H-16 设置页清空分摊写成空对象也算清空（D-162，复检 4 第 1 条）：两条路都写“内置日历配置”，只清空分摊的仍回到设总人天那条', async (t) => {
  const { call, get } = await live(t);
  const put = async (baseVersion: number, data: object) => assert.equal((await call('/calendar/trains/27.03', 'PUT', { baseVersion, reason: '复检', ...data })).status, 200);
  const both = async () => {
    const [changes, calendar] = await Promise.all([get('/changes'), get('/calendar')]);
    return [sourceWrite({ id: '27.03-全量测试' }, changes.entries, undefined, calendar.trains), sourceWrite({ id: '27.03-全量测试' }, changes.entries, '2027-03-16')];
  };
  // 设置页的做法：先设 4 天、12 人天、测试分摊 12（第 74 条）；只清空分摊写成 {}（第 75 条）——总人天还在，回到第 74 条。
  await put(73, { fullTestDays: 4, fullTestPersonDays: 12, fullTestShares: { 'P-002': 12 } });
  await put(74, { fullTestShares: {} });
  assert.deepEqual(await both(), ['第 74 条写入', '第 74 条写入']);
  // 三格都清空（第 76 条，分摊又是 {}）：两天都是内置日历配置。
  await put(75, { fullTestDays: null, fullTestPersonDays: null, fullTestShares: {} });
  assert.deepEqual(await both(), ['内置日历配置', '内置日历配置']);
});

test('F-08 侧栏开着时 Tab、Shift+Tab 绕圈留在侧栏里（D-162，复检 4 第 3 条）', () => {
  // 3 个可聚焦元素：焦点在侧栏本身（刚打开）时 Shift+Tab 到最后一个、Tab 到第一个；两头绕圈；中间不拦；侧栏里没有可聚焦的就留在侧栏。
  assert.deepEqual([wrapFocus(-1, 3, true), wrapFocus(-1, 3, false), wrapFocus(0, 3, true), wrapFocus(2, 3, false), wrapFocus(1, 3, false), wrapFocus(1, 3, true), wrapFocus(-1, 0, true)],
    [2, 0, 2, 0, undefined, undefined, -1]);
});

test('F-08 / K-02 窄的试算段只写“试”，再窄只靠样式（D-162，复检 4 第 2 条）：样式表按 12px 字宽换写法', source, () => {
  const css = readFileSync(join(web, 'style.css'), 'utf8');
  // “（试算）”4 个字 48px 放不下就只写“试”，“试”12px 也放不下就不写字；按钮名、悬停、来源照旧写全（在页面上核）。
  assert.match(css, /\.pd \.tlx \.b\.trial \{ container-type: inline-size; \}/);
  assert.match(css, /@container \(max-width: 47\.9px\) \{ \.pd \.tlx \.b\.trial \.tf \{ display: none; \} \.pd \.tlx \.b\.trial \.ts \{ display: inline; \} \}/);
  assert.match(css, /@container \(max-width: 11\.9px\) \{ \.pd \.tlx \.b\.trial \.ts \{ display: none; \} \}/);
  // “（试算）”单独一块不缩，省略号只截前后的名称和人数（复检 5 第 2 条）；这几条要在容器查询前面，窄的时候才能被盖掉。
  const block = css.indexOf('.pd .tlx .b.trial .tm { flex: none; }');
  assert.ok(block > 0 && block < css.indexOf('@container (max-width: 47.9px)'));
  assert.match(css, /\.pd \.tlx \.b\.trial \.tf \{ display: flex; min-width: 0; \}/);
  assert.match(css, /\.pd \.tlx \.b\.trial \.tx \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; \}/);
});

test('F-08 侧栏 Tab 的边界按浏览器能停的元素算（D-162，复检 5 第 1 条）：含 summary，不含收起的 details 里的内容', () => {
  const stop = (tabIndex: number, extra: Partial<Parameters<typeof isTabStop>[0]> = {}) => isTabStop({ tabIndex, rendered: true, folded: false, ...extra });
  assert.deepEqual([
    stop(0),                              // summary（“＋ 再加一个池”）、button、a[href]
    stop(0, { folded: true }),            // 收起的 details 里的菜单项
    stop(0, { disabled: true }),          // 禁用的按钮
    stop(0, { type: 'hidden' }),          // 隐藏输入
    stop(0, { rendered: false }),         // 没画出来的
    stop(-1),                             // 普通 div、侧栏本身
  ], [true, false, false, false, false, false]);
});

test('F-08 / H-16 字段“有值”的判断：null、空串、空对象都算清空，0 和有内容的对象算有值（D-162，复检 4 第 1 条）', () => {
  const write = (value: unknown) => ({ payload: { fullTestShares: [{ 'P-002': 12 }, value] } });
  assert.deepEqual([null, undefined, '', {}, 0, 12, { 'P-002': 12 }].map((value) => setsField(write(value), 'fullTestShares')),
    [false, false, false, false, true, true, true]);
});

test('F-08 / K-02 试算标记按数据单独一块，需求名里带的“（试算）”照原文（D-162，复检 6 第 2 条）', async (t) => {
  const { call, get } = await live(t);
  const created = await call('/items', 'POST', { baseVersion: 73, name: '支付灰度（试算）第二阶段', type: '需求', urgency: '普通', cloud: '否', totalPersonDays: 200, withTrain: true }, '产品甲');
  assert.equal(created.status, 200, JSON.stringify(await created.clone().json()));
  const id = (await created.json()).item.id;
  const saved = await call('/trials/saved', 'POST', { baseVersion: 74, itemId: id, assignments: [
    { key: 'dev', phase: '开发', pool: 'P-001', people: 1, pct: 100, personDays: 1, confirmed: true, named: ['姓名:开发 6'] }] }, '产品甲');
  assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  const [overlay, board] = await Promise.all([get('/capacity?train=27.03&level=person&overlay=true'), get('/board?types=需求,专项,穿刺')]);
  const line = peopleView(overlay, undefined, board.items, '27.03 窗口', '2027-03-04', '2027-03-05').detail('P-001').lines.find((row) => row.name === '开发 6')!;
  const bar = line.segments[0];
  assert.equal(bar.trial, true);
  assert.deepEqual(bar.parts, [{ text: '支付灰度（试算）第二阶段' }, { text: '（保存的结果）', mark: true }, { text: ' · 100%' }]);
  assert.equal(bar.text, '支付灰度（试算）第二阶段（保存的结果） · 100%');
});

test('F-08 / K-02 选完“＋ 再加一个池”，焦点落到新行的“池”下拉（D-162，复检 6 第 1 条）', source, () => {
  // 网页源码：菜单项选完记下新行，渲染以后把焦点放到这一行的“池”下拉（键盘走法在页面上核）。
  const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
  assert.match(tsx, /onClick=\{\(event\) => \{ setFocusRow\(add\(phase\)\); event\.currentTarget\.closest\('details'\)\?\.removeAttribute\('open'\); \}\}/);
  assert.match(tsx, /\.drawer \[data-row="\$\{focusRow\}"\] select\[aria-label="组"\]`\)\?\.focus\(\)/);
  assert.match(tsx, /<div key=\{key\} data-row=\{key\}/);
});

test('F-08 / K-02 一段时间条只放一个试算标记（D-162，复检 7）：同一天两条试算，标记放最前，名称用“、”连起来；悬停逐条列全', async (t) => {
  const { call, get } = await live(t);
  let version = 73;
  for (const name of ['结算核对', '消息核对']) {
    const created = await call('/items', 'POST', { baseVersion: version++, name, type: '需求', urgency: '普通', cloud: '否', totalPersonDays: 10, withTrain: true }, '产品甲');
    assert.equal(created.status, 200);
    const saved = await call('/trials/saved', 'POST', { baseVersion: version++, itemId: (await created.json()).item.id, assignments: [
      { key: 'dev', phase: '开发', pool: 'P-001', people: 1, pct: 50, personDays: 0.5, confirmed: true, named: ['姓名:开发 7'] }] }, '产品甲');
    assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  }
  const [overlay, board] = await Promise.all([get('/capacity?train=27.03&level=person&overlay=true'), get('/board?types=需求,专项,穿刺')]);
  const bar = peopleView(overlay, undefined, board.items, '27.03 窗口', '2027-03-04', '2027-03-15').detail('P-001').lines.find((row) => row.name === '开发 7')!.segments[0];
  assert.equal(bar.trial, true);
  assert.equal(bar.parts!.filter((part) => part.mark).length, 1);
  assert.deepEqual(bar.parts, [{ text: '（保存的结果）', mark: true }, { text: '结算核对' }, { text: ' · 50%' }, { text: '、' }, { text: '消息核对' }, { text: ' · 50%' }]);
  assert.equal(bar.tip, '开发 7 · 结算核对（保存的结果） · 50%、消息核对（保存的结果） · 50%');
  assert.deepEqual(segmentSources(overlay, 'P-001', bar.pick!).map((row) => `${row.name} ${row.personDays}${row.trial ? ' 试算' : ''}`), ['结算核对 · 开发 0.5 试算', '消息核对 · 开发 0.5 试算']);
});

test('F-08 / K-02 试算段相邻的字并成一块，只出一个省略号（D-162，复检 7）', source, () => {
  const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
  assert.match(tsx, /if \(last && !last\.mark && !part\.mark\) last\.text \+= part\.text; else list\.push\(\{ \.\.\.part \}\);/);
});

test('F-08 / K-02 正式占用和试算混在一段：正式的在前，“｜”隔开，再写“（试算）”和试算名称（D-162，复检 8）', async (t) => {
  const { call, get } = await live(t);
  const duty = await call('/pool/parallel', 'POST', { baseVersion: 73, type: '公共事务', name: '正式值班', personId: '姓名:开发 7', pct: 50, from: '2027-03-04', to: '2027-03-04' });
  assert.equal(duty.status, 200, JSON.stringify(await duty.clone().json()));
  let version = 74;
  for (const name of ['结算核对', '消息核对']) {
    const created = await call('/items', 'POST', { baseVersion: version++, name, type: '需求', urgency: '普通', cloud: '否', totalPersonDays: 10, withTrain: true }, '产品甲');
    assert.equal(created.status, 200);
    const saved = await call('/trials/saved', 'POST', { baseVersion: version++, itemId: (await created.json()).item.id, assignments: [
      { key: 'dev', phase: '开发', pool: 'P-001', people: 1, pct: 20, personDays: 0.2, confirmed: true, named: ['姓名:开发 7'] }] }, '产品甲');
    assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  }
  const [overlay, board] = await Promise.all([get('/capacity?from=2027-03-04&to=2027-03-05&level=person&overlay=true'), get('/board?types=需求,专项,穿刺')]);
  const bar = peopleView(overlay, undefined, board.items, '3 月 4～5 日', '2027-03-04', '2027-03-05').detail('P-001').lines.find((row) => row.name === '开发 7')!.segments[0];
  // 混合段不是试算样式，整句从尾部截断；只有一个标记。
  assert.equal(bar.trial, undefined);
  assert.equal(bar.text, '正式值班 · 50%｜（保存的结果）结算核对 · 20%、消息核对 · 20%');
  assert.equal(bar.parts!.filter((part) => part.mark).length, 1);
  // 悬停逐条列全，每条试算各带标记。
  assert.equal(bar.tip, '开发 7 · 正式值班 · 50%、结算核对（保存的结果） · 20%、消息核对（保存的结果） · 20%');
  assert.deepEqual(segmentSources(overlay, 'P-001', bar.pick!).map((row) => `${row.name} ${row.personDays}${row.trial ? ' 试算' : ''}`),
    ['正式值班 0.5', '结算核对 · 开发 0.2 试算', '消息核对 · 开发 0.2 试算']);
});

test('F-08 人力页柱子画已占，按状态上色（D-163）：四种状态的判定，悬停一个句式', async (t) => {
  // 有人还剩 > 0 填绿，高度是已占的比例；排满；超载；那天没有人（满额 0）不算排满。
  assert.deepEqual(barCell(1.5, 2, '3 月 4 日 开发'), { n: 1.5, state: 'ok', h: 25, help: '3 月 4 日 开发每天可投入 2 人，已占 0.5 人，还可安排 1.5 人' });
  assert.deepEqual(barCell(2, 2, '3 月 4 日 开发'), { n: 2, state: 'ok', h: 0, help: '3 月 4 日 开发每天可投入 2 人，已占 0 人，还可安排 2 人' });
  assert.deepEqual(barCell(0, 3, '3 月 4 日 SE'), { n: 0, state: 'full', h: 0, help: '3 月 4 日 SE每天可投入 3 人，已占 3 人，还可安排 0 人' });
  assert.deepEqual(barCell(-0.1, 8, '3 月 4 日 接入组'), { n: -0.1, state: 'over', h: 0, help: '3 月 4 日 接入组每天可投入 8 人，已占 8.1 人，超出 0.1 人的工作量' });
  assert.deepEqual(barCell(0, 0, '3 月 3 日 测试'), { n: 0, state: 'none', h: 0, help: '3 月 3 日 测试每天可投入 0 人，已占 0 人，还可安排 0 人' });
  // 高度按那天的满额算，不按窗口里最大的满额：那天满额 3、还剩 3 只有浅底；那天满额 4、还剩 3 是 25%。
  assert.equal(barCell(3, 3, '3 月 3 日 测试').h, 0);
  assert.equal(barCell(3, 4, '3 月 4 日 测试').h, 25);
  // D1 今天 3 月 4 日，按日子 · 本月：3 月 3 日的快照里还没建的池不算人，不当排满。
  const { get } = await live(t);
  const calendar = await get('/calendar');
  const days = new Workdays(calendar.config).between('2027-03-01', '2027-03-31');
  const { view, capacity } = await peopleAt(get, days[0], days.at(-1)!, '本月', '2027-03-04');
  const at = view.dates.indexOf('2027-03-03');
  const snap = capacity.days.find((row: any) => row.date === '2027-03-03');
  for (const row of view.chart) {
    const cell = row.cells[at];
    if (!cell) continue;   // 池那天还没建：柱子空着
    const ids = capacity.pools.filter((pool: any) => (row.name.startsWith('其中') ? `其中${pool.name}` : pool.category) === row.name).map((pool: any) => pool.id);
    const cap = ids.reduce((n: number, id: string) => n + (snap.pools[id]?.capacity ?? 0), 0);
    assert.equal(cell.state, cell.n < 0 ? 'over' : cap <= 0 ? 'none' : cell.n === 0 ? 'full' : 'ok', row.name);
  }
  // SE 那天还没建池：满额 0，只画浅底；开发甲组那天 8 人全占：真排满。
  assert.deepEqual(view.chart.filter((row) => !row.name.startsWith('其中')).map((row) => `${row.name} ${row.cells[at]!.state}`), ['SE none', '开发 full', '测试 ok']);
  assert.equal(view.chart.find((row) => row.name === '测试')!.cells[at]!.h, 0);   // 那天满额 3、已占 0：只有浅底
});

test('F-08 柱子的状态类带 bar- 前缀，不撞全局的 .ok、.none（D-163）', source, () => {
  assert.match(readFileSync(join(web, 'index.tsx'), 'utf8'), /class=\{`col bar-\$\{cell\.state\}/);
  const css = readFileSync(join(web, 'style.css'), 'utf8');
  assert.doesNotMatch(css, /\.col\.(ok|full|over|none)\b/);
  for (const state of ['full', 'over', 'none']) assert.match(css, new RegExp(`\\.col\\.bar-${state} `));
});

// ---- v2-ux-refine 第 1 批：依据不完整的写法（D-165）、离封版按截止侧、需求的超载怎么写 ----

const clean = (value: unknown) => assert.doesNotMatch(JSON.stringify(value), /undefined|null|预计至少 [^0-9超]|预计至少"/);

test('F-41 / V-18 依据不完整的写法：四种情况的字（D-165）', () => {
  const c = forecastWords({ committed: '27.04', train: '27.03', delayed: false, incomplete: true, unassigned: 3, phases: ['开发', '测试'] });
  assert.deepEqual([c.kind, c.floor, c.unassigned, c.phases, c.estimate, c.detail, c.card.tone, c.done], ['floor', '27.03', 3, ['开发', '测试'], '最早 27.03', '还没排完：最早 27.03，开发还没定人、测试还没定人，可能更晚', 'warn', { text: '算不出', sub: '还有 3 个任务没分配', subTone: 'warn' }]);
  // V-18 ① 需求 R：上车承接全是意向。
  const r1 = forecastWords({ committed: '27.03', train: undefined, delayed: false, incomplete: true, unassigned: 2, phases: ['开发', '测试'] });
  assert.deepEqual([r1.kind, r1.floor, r1.unassigned, r1.estimate, r1.detail, r1.done], ['intents', '', 2, '', '还没排完：开发还没定人、测试还没定人', { text: '算不出', sub: '还有 2 个任务没分配', subTone: 'warn' }]);
  // V-18 ② 需求 R：下限已晚于承诺。
  const r2 = forecastWords({ committed: '27.03', train: '27.04', delayed: true, incomplete: true, unassigned: 1, phases: ['测试'] });
  assert.deepEqual([r2.kind, r2.floor, r2.unassigned, r2.estimate, r2.detail, r2.card.tone, r2.done], ['lateFloor', '27.04', 1, '最早 27.04', '预计赶不上：承诺 27.03，最早 27.04，测试还没定人，可能更晚', 'bad', { text: '算不出', sub: '测试还没定人', subTone: 'warn' }]);
  // 都排定了、预计 27.04 承诺 27.03。
  const late = forecastWords({ committed: '27.03', train: '27.04', delayed: true, incomplete: false, unassigned: 0, phases: [] });
  assert.deepEqual([late.kind, late.floor, late.unassigned, late.estimate, late.detail, late.card.tone, late.done], ['delayed', '27.04', 0, '预计 27.04', '预计赶不上：承诺 27.03，预计 27.04', 'bad', undefined]);
  for (const words of [c, r1, r2, late]) clean(words);
});

test('F-41 / S-09 超出日历范围：写“超出日历范围”，不写至少、不写离封版', async (t) => {
  const { call } = await live(t);
  const intents = acceptK02.assignments.map(({ pool, ...row }) => ({ ...row, pool: row.phase === '测试' ? 'P-004' : 'P-003', confirmed: false }));
  assert.equal((await call('/items/SW-0006/accept', 'POST', { ...acceptK02, assignments: intents })).status, 200);
  const dev = { id: 'SW-0006-1', key: 'SW-0006-1', phase: '开发', pool: 'P-006', people: 1, pct: 100, personDays: 1, side: '云侧', confirmed: true, manualStart: '2027-12-31' };
  const response = await (await call('/trials', 'POST', { itemId: 'SW-0006', baseVersion: 74, withTrain: true, assignments: [dev] })).json();
  const trial = response.result ?? response.trial;
  assert.deepEqual([trial.train, trial.finish, trial.margin], [OUTSIDE, '2027-12-31', undefined]);
  const rows = intents.map((row) => row.phase === '开发' ? dev : { ...row, key: row.id });
  const block = trialBlock(response, rows, undefined, { verb: '分配以后', committed: '27.03' })!;
  assert.deepEqual([block.done.text, block.incomplete, block.delay], ['12 月 31 日做完 · 超出日历范围', '还有 1 个任务没分配', '预计赶不上：承诺 27.03，预计超出日历范围']);
  assert.doesNotMatch(JSON.stringify(block), /至少|离.*封版|undefined/);
  const words = forecastWords({ committed: '27.03', train: OUTSIDE, delayed: true, incomplete: true, unassigned: 1, phases: ['测试'] });
  assert.deepEqual([words.kind, words.detail, words.card.text, words.ride.sub, words.done], ['outside', '预计赶不上：承诺 27.03，预计超出日历范围', '预计赶不上：承诺 27.03，预计超出日历范围', '', undefined]);
  assert.doesNotMatch(JSON.stringify(words), /至少|undefined/);
});

/** V-18 ①：用接口造需求 R（三条意向），返回编号和数据版本。 */
async function needR(call: Awaited<ReturnType<typeof live>>['call']) {
  const created = await (await call('/items', 'POST', { baseVersion: 73, name: '需求 R', type: '需求', totalPersonDays: 10, urgency: '普通', earliestStart: '2027-03-04' }, '产品甲')).json();
  assert.equal(created.item.id, 'SW-0010');
  const accepted = await call('/items/SW-0010/accept', 'POST', { baseVersion: created.dataVersion, withTrain: true, committedTrain: '27.03', reason: '3 月 4 日排序会接纳', assignments: [
    { key: 'dev', phase: '开发', pool: 'P-001', people: 2, pct: 100, personDays: 8, side: '端侧', confirmed: false },
    { key: 'test', phase: '测试', pool: 'P-002', people: 1, pct: 100, personDays: 2, side: '端侧', confirmed: false },
    { key: 'co', phase: '配合测试', pool: 'P-001', pct: 100, follows: ['test'], span: '全程', confirmed: false }] });
  assert.equal(accepted.status, 200, JSON.stringify(await accepted.clone().json()));
  return (await accepted.json()).dataVersion as number;
}

test('F-41 / V-18 需求 R 两步：看板卡片、产品首页、班次页、需求详情、首页要你处理的（F-35 / F-43 / F-08 / F-12）', async (t) => {
  const { call, get } = await live(t);
  let version = await needR(call);
  const seal = await sealData(get);
  const views = async () => {
    const [board, overview, detail, pools, item, capacity] = await Promise.all([get('/board?types=需求,专项,穿刺'), get('/overview'), get('/trains/27.03'), get('/pools'), get('/items/SW-0010'), get('/capacity')]);
    const r = board.items.find((row: any) => row.id === 'SW-0010');
    const train = overview.trains.find((row: any) => row.train === '27.03');
    const ride = ridePage({ train, detail, items: board.items, today: '2027-03-04', workdays: upcomingWorkdays(overview.trains) });
    const line = (title: string) => ride.groups.find((group) => group.title === title)?.rows.find((row) => row.id === 'SW-0010');
    return { r, board, overview, pools: pools.pools, ride, line, detail: itemDetail(item.item, item.history, itemDates(item.item, overview.trains, '2027-03-04'), { trains: seal.trains, workdays: seal.workdays }),
      bar: rideBar(overview.trains, { '27.03': detail }, {}, board.items, '2027-03-04').find((block) => block.train === '27.03')!,
      card: summaryCard(capacity, detail, board.items, '2027-03-04') };
  };
  // ① 三条意向。
  let v = await views();
  let card = boardCard(v.r, v.pools);
  assert.deepEqual([card.status, card.dot, card.marks, card.train, card.groups], ['等分配', '', [], { text: '还没排完：开发还没定人、测试还没定人', tone: 'warn' }, '已分配 0/2 个任务']);
  assert.deepEqual(productRow(v.r).board, { text: '开发还没定人、测试还没定人', tone: 'warn', sub: '' });
  assert.equal(v.ride.groups.find((group) => group.title === '还没排完')?.rows.length, 2);
  // F-08 / V-18 班次概况的上车一格。
  assert.equal(overview(v.ride)![2], '需求 3 条｜1 条还没排完(warn)｜预计赶得上 1 条 · 有风险 1 条');
  // 班次条、当前班次卡卡脚；不占人，开发还剩 7.4。
  assert.equal(partsText(v.bar.status), '3 条 · 1 条还没排完');
  assert.deepEqual([v.card.foot.text, v.card.foot.chips.map((chip) => chip.text), v.card.cells[2].value], ['需求 3 条', ['预计赶得上 1', '有风险 1', '还没排完 1'], '7.4']);
  assert.deepEqual([v.line('还没排完')!.done, v.line('还没排完')!.board], [{ text: '算不出', sub: '还有 2 个任务没分配', subTone: 'warn' }, { text: '开发还没定人、测试还没定人', tone: 'warn', sub: '' }]);
  // 1.1.0 改（5.31 节，W-66）：琥珀条写“意向：……意向不算数，确认以后才占人力，也才算进预计。”
  // 1.1.0 页面对照（12.5）：需求详情写“还有 N 段承接是意向”“已确认 N / M 段”
  assert.deepEqual([v.detail.verdict, v.detail.gap], ['还没排完：开发还没定人、测试还没定人', '还没分配，不占人。']);
  // F-35 / V-18 结论卡 ①。
  assert.deepEqual(cellsText(v.detail.cells), ['承诺｜27.03｜开发经理乙 3 月 4 日确认排期时定的', '预计｜—(warn)｜还没有已分配的任务', '期望日期｜没填(faint)｜不比早晚']);
  assert.deepEqual(cellsText([v.detail.assigned]), ['已分配｜0 / 2 个｜配合测试不算，它跟着测试走']);
  clean([card, productRow(v.r), v.line('还没排完'), v.detail.verdict]);
  // ② 开发改成云组 1 × 100% · 5 人天 · 云侧，确认。
  const dev = v.r.assignments.find((row: any) => row.phase === '开发');
  const saved = await call('/items/SW-0010/assignments', 'POST', { baseVersion: version, assignments: [{ id: dev.id, phase: '开发', pool: 'P-006', people: 1, pct: 100, personDays: 5, side: '云侧', confirmed: true }] });
  assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  version = (await saved.json()).dataVersion;
  v = await views();
  const placed = v.r.assignments.find((row: any) => row.phase === '开发').forecast;
  assert.deepEqual([v.r.incomplete, v.r.delayed, v.r.train, placed.from, placed.to], [true, true, '27.04', '2027-03-04', '2027-03-10']);
  card = boardCard(v.r, v.pools);
  assert.deepEqual([card.marks.map((mark) => `${mark.text} ${mark.tone}`), card.train, card.groups], [[], { text: '预计赶不上：承诺 27.03，最早 27.04，测试还没定人，可能更晚', tone: 'bad' }, '已分配 1/2 个任务']);
  assert.deepEqual(productRow(v.r).board, { text: '预计赶不上：承诺 27.03，最早 27.04，测试还没定人，可能更晚', tone: 'bad', sub: '' });
  // 班次页：只在延期组；做完“算不出 / 测试还没分配”；班次条“4 条 · 延期 1”。
  assert.equal(v.line('还没排完'), undefined);
  assert.deepEqual([v.line('预计赶不上')!.done, v.line('预计赶不上')!.board], [{ text: '算不出', sub: '测试还没定人', subTone: 'warn' }, { text: '预计赶不上：承诺 27.03，最早 27.04，测试还没定人，可能更晚', tone: 'bad', sub: '' }]);
  assert.equal(partsText(v.bar.status), '3 条 · 预计赶不上 1');
  assert.deepEqual([v.card.foot.text, v.card.foot.chips.map((chip) => chip.text), v.card.cells[2].value], ['需求 3 条', ['预计赶得上 1', '有风险 1', '预计赶不上 1'], '6.4']);
  assert.equal(overview(v.ride)![2], '需求 3 条｜1 条预计赶不上(bad)｜预计赶得上 1 条 · 有风险 1 条');
  assert.deepEqual([v.detail.verdict, v.detail.tone, v.detail.tag], ['预计赶不上：承诺 27.03，最早 27.04，测试还没定人，可能更晚', 'bad', '']);
  // F-35 / V-18 结论卡 ②、F-35 / V-18 延期原因：云组开发过了 27.03 云侧封版。
  assert.deepEqual(cellsText(v.detail.cells), ['承诺｜27.03｜开发经理乙 3 月 4 日确认排期时定的', '预计｜27.04(bad)｜最早', '已排到｜3 月 10 日｜离 27.04 云侧封版 19 个工作日', '期望日期｜没填(faint)｜不比早晚']);
  assert.deepEqual(cellsText([v.detail.assigned]), ['已分配｜1 / 2 个｜']);
  assert.equal(v.detail.gap, '还没分配，不占人。');
  assert.deepEqual(promiseLine(v.r), { heading: '预计赶不上：承诺 27.03，最早 27.04，测试还没定人，可能更晚', bad: true, gap: '' });
  // 首页要你处理的：开发经理乙、产品甲；排序会“本周要处理”的预计延期一行（delayLine）。
  const { people: list } = await get('/people');
  const todo = async (name: string) => {
    const actor = list.find((person: any) => person.id === '姓名:' + name);
    const board = await (await call('/board?types=需求,专项,穿刺', 'GET', undefined, name)).json();
    return todoRows({ roles: actor.roles, actor, pools: v.pools, items: board.items })!.rows;
  };
  const manager = (await todo('开发经理乙')).find((row) => row.key === 'delayed')!;
  assert.deepEqual([manager.title, manager.sub], ['1 条预计赶不上', '需求 R 承诺 27.03，最早 27.04，测试还没定人，可能更晚']);
  const product = (await todo('产品甲')).find((row) => row.key === 'late:SW-0010')!;
  assert.ok(product.title.includes('最早 27.04'));
  assert.equal(delayLine(v.r), '需求 R 承诺 27.03，最早 27.04，测试还没定人，可能更晚');
  clean([card, productRow(v.r), v.line('预计赶不上'), v.detail.verdict, manager, product]);
});

test('F-08 / V-21 班次页选 27.04：需求 C 下限比本班早，写班次号', async (t) => {
  const get = await d1(t);
  const { items, details, train, workdays } = await rideData(get);
  const view = ridePage({ train: train('27.04'), detail: details['27.04'], items, today: '2027-03-04', workdays });
  const group = view.groups.find((row) => row.title === '还没排完')!;
  assert.deepEqual([group.rows.length, group.rows[0].name, group.rows[0].board], [1, '需求 C', { text: '最早 27.03，开发还没定人、测试还没定组，可能更晚', tone: 'warn', sub: '' }]);
});

/** 离封版、试算定侧要的几样：/calendar 的班次、完整的工作日、/pools。 */
async function sealData(get: (path: string) => Promise<any>) {
  const [calendar, pools] = await Promise.all([get('/calendar'), get('/pools')]);
  return { trains: calendar.trains, workdays: new Workdays(calendar.config).days, pools: pools.pools,
    options: calendar.trains.filter((row: any) => row.depart && !row.problem && row.seal >= '2027-03-04').map((row: any) => row.train) as string[] };
}

test('F-36 / K-02 承诺预填：云开发确认、测试留意向不预填；全确认再加不限的意向照样预填（F-37 / V-08 离封版）', async (t) => {
  const { call, get } = await live(t);
  const seal = await sealData(get);
  const trial = async (assignments: any[]) => (await call('/trials', 'POST', { itemId: 'SW-0006', baseVersion: 73, withTrain: true, variants: true, assignments })).json();
  // 接纳框：云开发已确认（云组 3 × 100%、15 人天、云侧），测试留意向，选 27.03。
  const rows = acceptK02.assignments.map((row) => row.phase === '开发' ? { ...row, key: row.id, pool: 'P-006', side: '云侧' } : { ...row, key: row.id, confirmed: false });
  let response = await trial(rows);
  let idle = trialIdle(rows, seal.pools);
  assert.deepEqual(promiseHint(response.result ?? response.trial, idle.count, seal.options, true), { suggested: '', hint: '最早 27.04；还有任务没分配，要自己选承诺班次' });
  let block = trialBlock(response, rows, undefined, { verb: '接纳以后', committed: '27.03', pools: seal.pools, seal: { request: rows, ...seal } })!;
  assert.deepEqual([block.done.text, block.incomplete, block.delay], ['3 月 10 日做完 · 最早 27.04 · 离云侧封版 19 个工作日', '还有 1 个任务没分配', '预计赶不上：承诺 27.03，最早 27.04，测试还没定人，可能更晚']);
  // 按 K-02 填好，再加一条接入组 1 × 50%、1 人天、截止侧不限的意向：预填 27.03，不写依据不完整。
  const full = [...acceptK02.assignments.map((row) => ({ ...row, key: row.id })), { key: 'cfg', phase: '开发', pool: 'P-007', people: 1, pct: 50, personDays: 1, side: '不限', confirmed: false }];
  response = await trial(full);
  idle = trialIdle(full, seal.pools);
  assert.deepEqual(promiseHint(response.result ?? response.trial, idle.count, seal.options, true), { suggested: '27.03', hint: '预计赶得上 27.03；想多留几天就承诺 27.04' });
  block = trialBlock(response, full, undefined, { verb: '接纳以后', committed: '27.03', pools: seal.pools, seal: { request: full, ...seal } })!;
  assert.deepEqual([block.done.text, block.done.warn, block.incomplete, block.delay], ['3 月 15 日做完 · 预计 27.03 · 离封版 0 个工作日', '晚一天就赶不上', '', '']);
});

test('F-37 / V-08 分配抽屉：预计至少、离云侧封版、如果……沿用这次试算；标题下一行沿用已保存的需求（F-41 / V-08）', async (t) => {
  const { call, get } = await live(t);
  const seal = await sealData(get);
  const intents = acceptK02.assignments.map(({ pool, ...row }) => ({ ...row, pool: row.phase === '测试' ? 'P-004' : 'P-003', confirmed: false }));
  assert.equal((await call('/items/SW-0006/accept', 'POST', { ...acceptK02, assignments: intents })).status, 200);
  const board = await get('/board?types=需求,专项,穿刺');
  const item = board.items.find((row: any) => row.id === 'SW-0006');
  // ① 承接都留意向：卡片琥珀“依据不完整”，改承诺框一句，标题下一行；SW-0006 的字里没有“预计至少”。
  const card = boardCard(item, seal.pools);
  assert.deepEqual(card.marks, []);
  assert.deepEqual(promiseLine(item), { heading: '还没排完：开发还没定组、测试还没定组', bad: false, gap: '' });
  assert.equal(drawerFacts(item), '等分配 · 还没排完：开发还没定组、测试还没定组');
  assert.doesNotMatch(JSON.stringify([card, promiseLine(item), drawerFacts(item), productRow(item)]), /预计至少/);
  assert.match(JSON.stringify(boardCard(board.items.find((row: any) => row.id === 'SW-0007'), seal.pools)), /最早 27\.03/);
  // 分配：开发改成云组 3 × 100%、15 人天、云侧、确认；网页只发这一条，带 variants。
  const rows = intents.map((row) => row.phase === '开发' ? { ...row, key: row.id, pool: 'P-006', side: '云侧', confirmed: true } : { ...row, key: row.id });
  const response = await (await call('/trials', 'POST', { itemId: 'SW-0006', baseVersion: 74, withTrain: true, variants: true, assignments: [rows[0]] })).json();
  const trial = response.result ?? response.trial;
  assert.deepEqual([trial.finish, trial.train, trial.margin, response.variants.length], ['2027-03-10', '27.04', 19, 4]);
  assert.deepEqual(response.variants.filter((row: any) => row.label === '少一个人').map((row: any) => [row.finish, row.train]), [['2027-03-15', '27.04']]);
  const block = trialBlock(response, rows, undefined, { verb: '分配以后', committed: '27.03', pools: seal.pools, seal: { request: [rows[0]], saved: item.assignments, ...seal } })!;
  assert.deepEqual([block.done.text, block.delay, block.incomplete], ['3 月 10 日做完 · 最早 27.04 · 离云侧封版 19 个工作日', '预计赶不上：承诺 27.03，最早 27.04，测试还没定人，可能更晚', '还有 1 个任务没分配']);
  // F-37 / V-08 顶上的试算结论。
  assert.equal(trialHead(block, false).text, '算出来　最早 27.04　3 月 10 日做完 · 离云侧封版 19 个工作日');
  assert.ok(block.variants.includes('少一个人：3 月 15 日做完，最早 27.04'), block.variants.join('；'));
  // 标题下一行不跟试算变。
  assert.equal(drawerFacts(item), '等分配 · 还没排完：开发还没定组、测试还没定组');
});

const needJ = [
  { key: '云开发', phase: '开发', pool: 'P-006', people: 2, pct: 100, personDays: 4, side: '云侧', confirmed: true },
  { key: '云测', phase: '测试', pool: 'P-008', people: 1, pct: 100, personDays: 1, side: '云侧', predecessors: ['云开发'], confirmed: true },
  { key: '端开发', phase: '开发', pool: 'P-001', people: 2, pct: 100, personDays: 6, confirmed: true },
  { key: '联调', phase: '开发', pool: 'P-001', people: 1, pct: 100, personDays: 1, predecessors: ['端开发', '云开发'], confirmed: true },
  { key: '端测', phase: '测试', pool: 'P-002', people: 1, pct: 100, personDays: 2, confirmed: true },
  { key: '配置', phase: '开发', pool: 'P-007', people: 1, pct: 50, personDays: 2, side: '不限', manualStart: '2027-04-12', confirmed: true }];

test('F-08 / V-12 离封版：需求 J 云测最紧，班次页、需求详情写云侧封版；试算结论按截止侧（F-35 / F-37 / V-12 离封版）', async (t) => {
  const { call, get } = await live(t);
  const seal = await sealData(get);
  // V-12 ① 六条在接纳框里一起试算。
  const first = await (await call('/trials', 'POST', { assignments: needJ })).json();
  assert.equal(trialBlock(first, needJ, undefined, { verb: '接纳以后', committed: '27.03', pools: seal.pools, seal: { request: needJ, ...seal } })!.done.text,
    '3 月 11 日做完 · 预计 27.03 · 离云侧封版 1 个工作日');
  const created = await (await call('/items', 'POST', { baseVersion: 73, name: '需求 J', type: '需求', totalPersonDays: 16, urgency: '普通', earliestStart: '2027-03-04' }, '产品甲')).json();
  assert.equal(created.item.id, 'SW-0010');
  const accepted = await call('/items/SW-0010/accept', 'POST', { baseVersion: created.dataVersion, withTrain: true, committedTrain: '27.03', reason: '3 月 4 日排序会接纳', assignments: needJ });
  assert.equal(accepted.status, 200, JSON.stringify(await accepted.clone().json()));
  const version = (await accepted.json()).dataVersion;
  const [board, overview, detail, item] = await Promise.all([get('/board?types=需求,专项,穿刺'), get('/overview'), get('/trains/27.03'), get('/items/SW-0010')]);
  const j = board.items.find((row: any) => row.id === 'SW-0010');
  const to = (phase: string, pool: string) => j.assignments.find((row: any) => row.phase === phase && row.poolId === pool).forecast.to;
  assert.deepEqual([to('测试', 'P-008'), to('测试', 'P-002'), j.finish, j.train], ['2027-03-08', '2027-03-11', '2027-03-11', '27.03']);
  const train = seal.trains.find((row: any) => row.train === '27.03');
  assert.deepEqual(sealGap(sealRows(j.assignments), train, seal.workdays), { n: 1, cloud: true });
  const ride = ridePage({ train: overview.trains.find((row: any) => row.train === '27.03'), detail, items: board.items, today: '2027-03-04',
    workdays: upcomingWorkdays(overview.trains), calendarDays: seal.workdays });
  const row = ride.groups.flatMap((group) => group.rows).find((entry) => entry.id === 'SW-0010')!;
  assert.deepEqual([row.done.text, row.done.sub], ['3 月 11 日', '离云侧封版 1 个工作日']);
  const view = itemDetail(item.item, item.history, itemDates(item.item, overview.trains, '2027-03-04'), { trains: seal.trains, workdays: seal.workdays });
  assert.deepEqual(view.seal, { text: '离 27.03 云侧封版 1 个工作日', bad: false });
  // F-35 / V-12 做完一格按截止侧写离封版。
  assert.deepEqual([view.verdict, view.tone, cellsText(view.cells)[2]], ['预计赶得上 27.03，3 月 25 日发布', 'ok', '做完｜3 月 11 日｜离 27.03 云侧封版 1 个工作日']);
  // 接纳以后，分配抽屉只把端测改成 2 人：最紧的是没在请求里的云测。
  const end = item.item.assignments.find((entry: any) => entry.phase === '测试' && entry.poolId === 'P-002');
  const request = [{ id: end.id, key: end.id, phase: '测试', pool: 'P-002', people: 2, pct: 100, personDays: 2, confirmed: true }];
  const response = await (await call('/trials', 'POST', { itemId: 'SW-0010', baseVersion: version, withTrain: true, variants: true, assignments: request })).json();
  const trial = response.result ?? response.trial;
  const mine = trial.assignments.find((entry: any) => entry.key === end.id);
  assert.deepEqual([mine.key, mine.margin, trial.margin], [end.id, 3, 1]);
  assert.equal(trialBlock(response, item.item.assignments.map((entry: any) => ({ ...entry, pool: entry.poolId })), undefined,
    { verb: '分配以后', committed: '27.03', pools: seal.pools, seal: { request, saved: j.assignments, ...seal } })!.done.text, '3 月 10 日做完 · 预计 27.03 · 离云侧封版 1 个工作日');
  // 试算返回的 margin 和算出来的对不上：写“离封版”，不写侧。
  assert.equal(trialBlock({ ...response, result: { ...trial, margin: 2 } }, [], undefined, { verb: '分配以后', pools: seal.pools, seal: { request, saved: j.assignments, ...seal } })!.done.text,
    '3 月 10 日做完 · 预计 27.03 · 离封版 2 个工作日');
});

test('F-08 / V-12 离封版手造的两条：过云侧封版；云侧、端侧一样紧按端侧', async (t) => {
  const get = await d1(t);
  const seal = await sealData(get);
  const train = seal.trains.find((row: any) => row.train === '27.03');
  const rows = (cloud: string, end: string) => [{ side: '云侧', to: cloud, confirmed: true, phase: '测试' }, { side: '端侧', to: end, confirmed: true, phase: '测试' }];
  assert.deepEqual(sealText(sealGap(rows('2027-03-10', '2027-03-12'), train, seal.workdays)), { text: '过云侧封版 1 个工作日', bad: true });
  assert.deepEqual(sealText(sealGap(rows('2027-03-08', '2027-03-12'), train, seal.workdays)), { text: '离封版 1 个工作日', bad: false });
  assert.equal(sealGap([{ side: '云侧', to: '2027-03-08', confirmed: false, phase: '测试' }], train, seal.workdays), undefined);
});

test('F-35 / V-21 超载写法：D1 的配置 E、需求 F 写池超载，去 27.03、接入组', async (t) => {
  const get = await d1(t);
  const [board, capacity] = await Promise.all([get('/board?types=需求,专项,穿刺', '开发经理乙'), get('/capacity')]);
  for (const name of ['配置 E', '需求 F']) {
    const item = board.items.find((row: any) => row.name === name);
    const over = itemOverload(item.assignments.map((row: any) => row.id), capacity.overloads, capacity.windows);
    assert.deepEqual([over?.text, over?.train, over?.href], ['接入组 3 月 4～9 日每天超出 0.1 人的工作量', '27.03', '#people?train=27.03&pool=P-007'], name);
  }
});

test('F-42 / H-09 个人超载：只写人，只取 27.03 窗口，去云组带上人', async (t) => {
  const { call, get } = await live(t);
  assert.equal((await call('/pool/parallel', 'POST', { baseVersion: 73, type: '公共事务', personId: '姓名:小王', pct: 60, from: '2027-03-04', to: '2027-05-31' })).status, 200);
  const id = (await (await call('/items', 'POST', { baseVersion: 74, name: '长期超载算例', totalPersonDays: 30 }, '产品甲')).json()).item.id;
  assert.equal(id, 'SW-0010');
  const plan = { phase: '开发', pool: 'P-006', people: 1, pct: 50, personDays: 30, named: ['姓名:小王'], manualStart: '2027-03-04' };
  assert.equal((await call(`/items/${id}/accept`, 'POST', { baseVersion: 75, committedTrain: '27.03', reason: '观察负载', assignments: [plan] })).status, 200);
  assert.equal((await call(`/items/${id}/assignments/force`, 'POST', { baseVersion: 76, assignments: [{ ...plan, id: `${id}-1`, confirmed: true }], reason: '观察硬派' })).status, 200);
  const [board, capacity] = await Promise.all([get('/board?types=需求,专项,穿刺'), get('/capacity?from=2027-03-04&to=2027-05-31')]);
  const item = board.items.find((row: any) => row.id === id);
  assert.equal(item.overloaded, true);
  const mine = capacity.overloads.filter((row: any) => row.assignments.includes(`${id}-1`));
  assert.deepEqual([mine.length, mine.every((row: any) => row.person)], [60, true]);
  const over = itemOverload([`${id}-1`], capacity.overloads, capacity.windows)!;
  assert.deepEqual([over.text, over.train, over.spans.length], ['小王 3 月 4～15 日每天超出 10%', '27.03', 1]);
  assert.match(over.href!, /^#people\?train=27\.03&pool=P-006&person=/);
  assert.equal(overloadTip(item, capacity.overloads, capacity.windows), '小王 3 月 4～15 日每天超出 10%');
  // F-35 / H-09 红条：需求详情的红条同一句，去 27.03、云组带上人。
  const wide = await get(`/capacity?${new URLSearchParams(boardRange([item], '2027-03-04'))}`);
  const red = itemRedBar(item, wide.overloads, wide.windows, board.items)!;
  assert.equal(red.text, '小王 3 月 4～15 日每天超出 10%');
  assert.match(red.href!, /^#people\?train=27\.03&pool=P-006&person=/);
  const detail = await get(`/items/${id}`);
  const seal = await sealData(get);
  const view = itemDetail(detail.item, detail.history, [], { trains: seal.trains, workdays: seal.workdays });
  assert.deepEqual([view.verdict, view.tone], ['预计赶不上：承诺 27.03，预计 27.06', 'bad']);
});

test('F-43 / V-19 产品首页“我提的”上车一格：D1 六条需求用预计写法，依据不完整是“现在”一列的标签（D-165）', async (t) => {
  const get = await d1(t);
  const board = await get('/board?types=需求,专项,穿刺', '产品甲');
  const rows = board.items.filter((item: any) => item.proposer === '产品甲' && item.type === '需求').map((item: any) => {
    const view = productRow(item);
    return `${item.name}｜${view.board.text}｜${view.board.sub}｜${view.tags.filter((tag) => tag.tone === 'warn').map((tag) => `${tag.text}:${tag.tip}`).join('、')}`;
  });
  assert.deepEqual(rows.sort(), ['15 人天的新事务｜确认排期时定｜还没定哪个组接｜', '大需求 A｜预计赶得上 27.04｜｜', '需求 B｜预计赶得上 27.03｜｜',
    '需求 C｜最早 27.03，开发还没定人、测试还没定组，可能更晚｜｜', '需求 F｜有风险：预计赶得上 27.03，有几天人手排多了｜｜', '配置 E｜不随火车｜3 月 10 日做完｜'].sort());
  clean(rows);
});

test('F-35 / V-21 看板的超载悬停取到以后的班：只在 27.04 窗口超载的需求写 27.04 那段', async (t) => {
  const { call, get } = await live(t);
  const id = (await (await call('/items', 'POST', { baseVersion: 73, name: '以后超载算例', totalPersonDays: 4 }, '产品甲')).json()).item.id;
  const plan = { phase: '开发', pool: 'P-007', people: 2, pct: 100, personDays: 4, manualStart: '2027-03-22' };
  assert.equal((await call(`/items/${id}/accept`, 'POST', { baseVersion: 74, committedTrain: '27.04', reason: '观察负载', assignments: [plan] })).status, 200);
  assert.equal((await call(`/items/${id}/assignments/force`, 'POST', { baseVersion: 75, assignments: [{ ...plan, id: `${id}-1`, confirmed: true }], reason: '观察硬派' })).status, 200);
  const board = await get('/board?types=需求,专项,穿刺');
  const item = board.items.find((row: any) => row.id === id);
  assert.equal(item.overloaded, true);
  // 默认的 /capacity 只有当前班的窗口，悬停是空的；看板按 boardRange 取。
  assert.equal(overloadTip(item, (await get('/capacity')).overloads, (await get('/capacity')).windows), '');
  const range = boardRange(board.items, '2027-03-04');
  const capacity = await get(`/capacity?${new URLSearchParams(range)}`);
  const over = itemOverload([`${id}-1`], capacity.overloads, capacity.windows)!;
  assert.deepEqual([range.from, over.train, over.href], ['2027-03-04', '27.04', '#people?train=27.04&pool=P-007']);
  assert.equal(over.text, '接入组 3 月 22～23 日每天超出 1 人的工作量');
  assert.ok(boardCard(item, (await get('/pools')).pools, overloadTip(item, capacity.overloads, capacity.windows)).train.text.includes(over.text));
});

// ---- v2-ux-refine 第 2 批：概况卡和首页按角色（D-164 ①②⑥⑦）----

test('F-43 / V-19 概况卡的颜色：style.css 新加的一组只用色表里的值（D-164）', { ...source, skip: source.skip || !existsSync(spec) && '没有说明书' }, () => {
  const css = readFileSync(join(web, 'style.css'), 'utf8');
  const block = css.slice(css.indexOf('/* 概况卡（体验改版'));
  const doc = readFileSync(spec, 'utf8').toUpperCase();
  const colors = [...new Set(block.match(/#[0-9a-fA-F]{6}\b/g))];
  assert.deepEqual(colors.filter((color) => !doc.includes(color.toUpperCase())), []);
  assert.ok(colors.includes('#eaf4ed') && colors.includes('#fdf0ee'));
});

test('F-43 / V-19 最紧的日子：D1 的 27.03、27.04，每天一样，全量测试日的窗口', async (t) => {
  const get = await d1(t);
  const left = (capacity: any, category: string, window = capacity.windows.find((row: any) => row.days.includes(capacity.days[0]?.date)) ?? capacity.windows[0]) =>
    tightest(categoryLeft(capacity, category, window.days), window.days);
  const current = await get('/capacity');
  assert.deepEqual(['SE', '开发', '测试'].map((category) => left(current, category, current.windows[0])), ['3 月 4～8 日最紧', '3 月 4～9 日最紧', '3 月 8～10 日最紧']);
  assert.deepEqual(categoryLeft(current, 'SE', current.windows[0].days).slice(0, 4), [1.5, 1.5, 1.5, 2.5]);
  const next = await get('/capacity?train=27.04');
  const window = next.windows.find((row: any) => row.train === '27.04');
  for (const category of ['SE', '开发', '测试']) assert.match(tightest(categoryLeft(next, category, window.days), window.days), /^(.+最紧|到封版前每天一样)$/);
  const full = await get('/capacity?from=2027-03-16&to=2027-03-18');
  const days = ['2027-03-16', '2027-03-17', '2027-03-18'];
  assert.deepEqual(categoryLeft(full, '测试', days), [null, null, null]);
  assert.equal(tightest(categoryLeft(full, '测试', days), days), '');
  assert.equal(tightest([2, 2, null, 2], ['2027-03-04', '2027-03-05', '2027-03-08', '2027-03-09']), '到封版前每天一样');
  assert.equal(tightest([3, 2, 3, 2], ['2027-03-04', '2027-03-05', '2027-03-08', '2027-03-09']), '3 月 5 日最紧');
});

test('F-43 / V-19 当前班次卡：D1 四格和卡脚（F-08）', async (t) => {
  const get = await d1(t);
  const [capacity, detail, board] = await Promise.all([get('/capacity'), get('/trains/27.03'), get('/board?types=需求,专项,穿刺', '开发 5')]);
  const card = summaryCard(capacity, detail, board.items, '2027-03-04');
  assert.equal(card.title, '当前班次 · 到封版前每天至少还可安排');
  assert.deepEqual(card.cells.map((cell) => `${cell.label}｜${cell.value}${cell.unit ?? ''}｜${cell.sub}${cell.bold ?? ''}${cell.after ?? ''}｜${cell.href ?? ''}`), [
    '班次｜27.03｜3 月 15 日（周一）封版 · 还有 8 个工作日｜', 'SE｜1.5人｜3 月 4～8 日最紧｜',
    '开发｜7.4人｜接入组 3 月 4～9 日超出 0.1 人的工作量 →｜#people?train=27.03&pool=P-007', '测试｜4人｜3 月 8～10 日最紧｜']);
  assert.deepEqual([card.cells[2].subTone, card.cells[2].tip], ['bad', '7.4 人是三个开发组的合计，别的组不能替接入组接活。']);
  assert.deepEqual(card.foot, { text: '需求 2 条', chips: [{ text: '预计赶得上 1', tone: 'ok' }, { text: '有风险 1', tone: 'warn' }], href: '#overview/27.03' });
  assert.deepEqual(card.link, { text: '看各组人手（27.03） →', href: '#people?train=27.03' });
  assert.equal(summaryCard(capacity, detail, board.items, '2027-03-15').cells[0].sub, '3 月 15 日（周一）封版 · 今天封版');
});

test('F-43 / V-19 首页按角色：块的顺序和主按钮给谁（5.11 节）', async (t) => {
  const get = await d1(t);
  const { people: list } = await get('/people');
  const roles = (name: string) => list.find((person: any) => person.id === '姓名:' + name).roles as string[];
  const all = { todo: true, mine: true, product: true };
  assert.deepEqual(homeLayout(roles('开发 5'), { todo: false, mine: true, product: true }), { blocks: ['mine', 'card'], primary: 'mine' });
  assert.deepEqual(homeLayout(roles('产品甲'), { todo: false, mine: false, product: true }), { blocks: ['product', 'card'], primary: 'product' });
  assert.deepEqual(homeLayout(roles('产品甲'), all), { blocks: ['todo', 'product', 'card'], primary: 'todo' });
  assert.deepEqual(homeLayout(roles('开发经理乙'), { todo: true, mine: false, product: true }), { blocks: ['train', 'todo', 'mine'], primary: 'todo' });
  assert.deepEqual(homeLayout(roles('SE 组长甲'), { todo: false, mine: true, product: true }), { blocks: ['train', 'todo', 'mine'], primary: 'mine' });
  assert.deepEqual(homeLayout(['管理员'], all), { blocks: ['train', 'todo'], primary: 'todo' });
  assert.deepEqual(homeLayout([], { todo: false, mine: false, product: false }), { blocks: ['train', 'todo'], primary: undefined });
  // 兼开发和产品：没待办时“完成”主、“提需求”普通；有一条预计延期时产品那一行的“看详情”主。
  assert.deepEqual(homeLayout(['开发', '产品'], { todo: false, mine: true, product: true }), { blocks: ['mine', 'product', 'card'], primary: 'mine' });
  assert.deepEqual(homeLayout(['开发', '产品'], all), { blocks: ['todo', 'mine', 'product', 'card'], primary: 'todo' });
  // 兼开发和开发组长：按组长那一行排。
  assert.deepEqual(homeLayout(['开发', '开发组长'], { todo: false, mine: true, product: true }), { blocks: ['train', 'todo', 'mine'], primary: 'mine' });
  // 1.1.0：“交给你维护的”跟在“要你处理的”下面（5.24 节），和它是同一个位置，块的顺序和主按钮不变
  if (existsSync(web)) assert.match(readFileSync(join(web, 'index.tsx'), 'utf8'), /homeCards\(\{/);
});

test('F-40 / V-19 我的承接：右边单列做完日，配合测试的写法，“更多 ▾”按等级（5.18 节）', async (t) => {
  const get = await d1(t);
  const board = await get('/board?types=需求,专项,穿刺', '开发 5');
  const rows = async (name: string) => mineRows((await get('/me/assignments', name)).assignments, board.items, '2027-03-04').map(({ view }) =>
    `${view.title}｜${view.sub}｜${view.key.main}｜${view.key.sub}｜${view.status}`);
  // 页面对照（12.5，原型 v11-remaining）：记过剩余天数的写“还剩 2 天（3 月 3 日记）”，不折成人天；没记过的（SE 1）按计划推算写天（2026-12-17 架构师补定，原为“还剩 3 人天”）。
  // 没开工的行写跟在谁后面（不带日历时右列照旧写几号开始，带日历的写法见 F-57 / H-44）
  assert.deepEqual(await rows('开发 5'), ['需求 B · 开发｜开发甲组 · 1 人 × 100% · 2 月 22 日开始｜计划 3 月 5 日做完｜还要 2 天（3 月 3 日记）｜进行中',
    '需求 B · 配合测试｜测试 2 测的时候，你跟着改问题；测试做完自动结束，不用点。｜3 月 8～10 日｜｜还没开始']);
  assert.deepEqual(await rows('SE 1'), ['需求 C · 设计｜SE 组 · 1 人 × 100% · 3 月 4 日开始｜计划 3 月 8 日做完｜还要 3 天｜进行中']);
  assert.deepEqual(await rows('测试 1'), ['大需求 A · 测试｜测试 · 1 人 × 100% · 跟在开发后面：开发 1 等 3 人计划 3 月 18 日做完｜计划 4 月 9 日做完｜3 月 19 日开始｜未开始']);
  // 配合测试的日子到了：进行中。
  const co = (await get('/me/assignments', '开发 5')).assignments.find((row: any) => row.phase === '配合测试');
  assert.equal(mineRow(co, board.items, '2027-03-09').status, '进行中');
  // “更多 ▾”：2 级只有改剩余天数，5 级多一个更正；没开始的行一项都没有。
  const dev = (await get('/me/assignments', '开发 5')).assignments.find((row: any) => row.phase === '开发');
  // 1.1.0 改（5.32 节，D-170）：“改剩余天数”放到行上（view.remaining），不在“更多 ▾”里
  assert.deepEqual(mineMenu(dev, 2, (level) => level <= 2).map((entry) => entry.label), []);
  assert.deepEqual(mineMenu(dev, 2, (level) => level <= 5).map((entry) => entry.label), ['更正']);
  assert.equal(mineRow(dev, board.items).remaining, true);
  // 已做完的行：右列写实际做完的日子，没有第二行；取不到实际日子写“已做完”。
  assert.deepEqual(mineRow({ ...dev, actualFinish: '2027-03-04', forecast: { ...dev.forecast, finished: true } }, board.items).key, { main: '3 月 4 日做完', sub: '' });
  assert.deepEqual(mineRow({ ...dev, actualFinish: undefined, forecast: { ...dev.forecast, finished: true } }, board.items).key, { main: '已做完', sub: '' });
  const idle = (await get('/me/assignments', '测试 1')).assignments[0];
  assert.deepEqual(mineMenu(idle, 2, () => true), []);
});

test('F-43 / V-19 产品首页：依据不完整、超载两种标签，悬停和行的去处（5.11 节，D-164 ⑥）', async (t) => {
  const get = await d1(t);
  const board = await get('/board?types=需求,专项,穿刺', '产品甲');
  const capacity = await get(`/capacity?${new URLSearchParams(boardRange(board.items, '2027-03-04'))}`);
  const rows = board.items.filter((item: any) => item.proposer === '产品甲' && item.type === '需求').map((item: any) => {
    const view = productRow(item, undefined, item.overloaded ? productOverload(item, capacity.overloads, capacity.windows, board.items) : '');
    return `${item.name}｜${view.href}｜${view.tags.map((tag) => `${tag.text}(${tag.tone}):${tag.tip}`).join('、')}`;
  });
  const over = '超出(bad):接入组 3 月 4～9 日每天超出 0.1 人的工作量：配置 E 60%、需求 F 50% 叠在一起（需求 F 是超额安排的）';
  assert.deepEqual(rows.sort(), ['15 人天的新事务｜#queue｜', '大需求 A｜#items/SW-0001｜', '需求 B｜#items/SW-0003｜',
    '需求 C｜#items/SW-0007｜', '需求 F｜#items/SW-0009｜', `配置 E｜#items/SW-0008｜${over}`].sort());
});

test('F-43 / V-19 产品首页：H-09 的长期超载算例标红“超载”，悬停只写人', async (t) => {
  const { call, get } = await live(t);
  assert.equal((await call('/pool/parallel', 'POST', { baseVersion: 73, type: '公共事务', personId: '姓名:小王', pct: 60, from: '2027-03-04', to: '2027-05-31' })).status, 200);
  const id = (await (await call('/items', 'POST', { baseVersion: 74, name: '长期超载算例', totalPersonDays: 30 }, '产品甲')).json()).item.id;
  const plan = { phase: '开发', pool: 'P-006', people: 1, pct: 50, personDays: 30, named: ['姓名:小王'], manualStart: '2027-03-04' };
  assert.equal((await call(`/items/${id}/accept`, 'POST', { baseVersion: 75, committedTrain: '27.03', reason: '观察负载', assignments: [plan] })).status, 200);
  assert.equal((await call(`/items/${id}/assignments/force`, 'POST', { baseVersion: 76, assignments: [{ ...plan, id: `${id}-1`, confirmed: true }], reason: '观察硬派' })).status, 200);
  const board = await (await call('/board?types=需求,专项,穿刺', 'GET', undefined, '产品甲')).json();
  const capacity = await get(`/capacity?${new URLSearchParams(boardRange(board.items, '2027-03-04'))}`);
  const item = board.items.find((row: any) => row.id === id);
  assert.equal(productOverload(item, capacity.overloads, capacity.windows, board.items), '小王 3 月 4～15 日每天超出 10%');
  assert.equal(productRow(item, undefined, productOverload(item, capacity.overloads, capacity.windows, board.items)).board.tone, 'bad');
});

test('F-43 / V-19 超载红字的悬停：三栏版和概况卡版同一句（D-164 ⑦）', async (t) => {
  const get = await d1(t);
  const capacity = await get('/capacity');
  assert.equal(poolTip(7.4, 3, '开发', '接入组'), '7.4 人是三个开发组的合计，别的组不能替接入组接活。');
  const three = trainCard(capacity.windows[0], capacity.pools, capacity.overloads).columns[1];
  const summary = summaryCard(capacity, undefined, [], '2027-03-04').cells[2];
  assert.deepEqual([three.tip, summary.tip, summary.href], [poolTip(7.4, 3, '开发', '接入组'), three.tip, '#people?train=27.03&pool=P-007']);
});

// ---- v2-ux-refine 第 3 批：班次页（D-164 ②⑪）----

test('F-08 班次条变矮：选中的块高 76、班次号 20 号，日子和状态 12 号（D-164 ⑪）', source, () => {
  const css = readFileSync(join(web, 'style.css'), 'utf8');
  assert.match(css, /\.tbar \.tb \{[^}]*width: 200px; height: 76px;/);
  assert.match(css, /\.tbar \.tb \.n \{[^}]*font-size: 20px;[^}]*\* 18px\)\)/);
  assert.match(css, /\.tbar \.tb \.d, \.tbar \.tb \.s \{ font-size: 12px;/);
});

test('F-65 / H-73 已完成任务只展开最近 20 条，完成日从新到旧', () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ id: `done-${i + 1}`, itemId: `item-${i + 1}`, itemName: `需求 ${i + 1}`, phase: '开发',
    actualStart: `2027-03-${String(i + 1).padStart(2, '0')}`, actualFinish: `2027-03-${String(i + 1).padStart(2, '0')}`,
    forecast: { finished: true, to: `2027-03-${String(i + 1).padStart(2, '0')}` } }));
  const recent = mineRows(rows, [], '2027-03-26', { recent: true });
  assert.equal(recent.length, 20);
  assert.deepEqual(recent.map(({ row }) => row.id), Array.from({ length: 20 }, (_, i) => `done-${25 - i}`));
  assert.equal(rows.length, 25);
});

test('F-08 / V-21 人力卡：D1 的 27.03、27.04 三格，最紧的日子或超载红字', async (t) => {
  const get = await d1(t);
  const cells = async (id: string) => {
    const capacity = await get(`/capacity?train=${id}`);
    return peopleCells(capacity, capacity.windows.find((row: any) => row.train === id)).map((cell) => `${cell.label}｜${cell.value}${cell.unit ?? ''}｜${cell.sub}｜${cell.href ?? ''}`);
  };
  assert.deepEqual(await cells('27.03'), ['SE｜1.5人｜3 月 4～8 日最紧｜', '开发｜7.4人｜接入组 3 月 4～9 日超出 0.1 人的工作量 →｜#people?train=27.03&pool=P-007', '测试｜4人｜3 月 8～10 日最紧｜']);
  const april = await cells('27.04');
  assert.deepEqual(april.map((cell) => cell.split('｜').slice(0, 2).join('｜')), ['SE｜2.5人', '开发｜9.5人', '测试｜4人']);
  for (const cell of april) assert.match(cell.split('｜')[2], /^(.+最紧|到封版前每天一样|.+超载 .+ 人 →)$/);
});
