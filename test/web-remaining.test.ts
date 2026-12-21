import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Workdays } from '../src/core/calendar.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { noticeBlock, previewCapacity, previewDates, previewItems } from '../src/web/calendar-view.ts';
import { spaced as spacedName } from '../src/core/wording.ts';
import { downstreamLines, downstreamShifts, finishLine, movedSpans, notStartedNote, prefillHint, reasonLabel, remainingBy, remainingCapacity, remainingNow, remainingReceipt,
  remainingTable } from '../src/web/remaining-view.ts';
import { assignFinder } from '../src/web/home-view.ts';
import { personPreview } from '../src/web/roster-view.ts';
import { afterLine, followLine, mineMenu, mineRow, mineRows, mineSeal } from '../src/web/v2-view.ts';
import { config } from './support/d1.ts';

/** D1 体验数据，今天可以换；call 返回状态和内容。 */
async function d1(t: TestContext) {
  let today = '2027-03-04';
  const clock = createClock(undefined, () => new Date(`${today}T02:00:00Z`));
  const store = await SQLiteStore.open(':memory:', clock);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar: config, instance: '体验' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  const call = async (path: string, name?: string, method = 'GET', data?: object) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1${path}`, {
      method, body: data && JSON.stringify({ baseVersion: await store.currentVersion(), ...data }),
      headers: { ...name ? { 'X-Capboard-User': encodeURIComponent(name) } : {}, ...data ? { 'Content-Type': 'application/json' } : {} } });
    return { status: response.status, body: await response.json() };
  };
  const ok = async (path: string, name?: string, method = 'GET', data?: object) => {
    const result = await call(path, name, method, data);
    assert.equal(result.status, 200, `${path}：${JSON.stringify(result.body)}`);
    return result.body;
  };
  return { call, ok, setToday: (value: string) => { today = value; } };
}

const dev = 'SW-0001-1';
const find = (item: any, id: string) => item.assignments.find((row: any) => row.id === id);

test('F-61 / H-43 / R-02 改剩余天数：预填说明、新的做完日、预览、回执', async (t) => {
  const { ok, setToday } = await d1(t);
  const workdays = new Workdays((await ok('/calendar')).config);
  // ① 3 月 4 日打开，填 13
  const { item } = await ok('/items/SW-0001');
  const row = find(item, dev);
  const prefill = await ok(`/assignments/${dev}/prefill?date=2027-03-04`, '开发 1');
  assert.equal(prefill.prefill, 10);
  // 页面对照（12.5，原型 v11-remaining）：“现在记的”写谁记的；预填说明前面写“预填 N，是计划推算：”，改了数写“原来预填”
  const { history } = await ok('/items/SW-0001');
  assert.equal(remainingNow(row, prefill, remainingBy(history, dev)), `还剩 11 天（3 月 3 日${remainingBy(history, dev) ? `，${remainingBy(history, dev)} ` : ''}记）· 计划 3 月 18 日做完`);
  assert.equal(remainingNow(row, prefill, '开发 1'), '还剩 11 天（3 月 3 日，开发 1 记）· 计划 3 月 18 日做完');
  assert.equal(remainingBy([{ kind: 'assign.remaining', target: { id: dev }, at: '2027-03-03T10:00', byName: '开发 1' },
    { kind: 'assign.remaining', target: { id: dev }, at: '2027-03-04T10:20', byName: '开发组长甲' }, { kind: 'assign.remaining', target: { id: 'x' }, at: '2027-03-05T10:00', byName: '别人' }], dev), '开发组长甲');
  assert.equal(prefillHint(prefill, workdays), '预填 10，是计划推算：按计划到 3 月 4 日还剩 10 天；3 月 3 日记的是 11 天。');
  assert.equal(prefillHint(prefill, workdays, '13'), '原来预填 10，是计划推算：按计划到 3 月 4 日还剩 10 天；3 月 3 日记的是 11 天。');
  assert.equal(finishLine(13, '2027-03-04', workdays), '3 月 23 日是从 3 月 5 日起数第 13 个工作日。');
  const preview = await ok(`/assignments/${dev}/remaining?preview=true`, '开发 1', 'POST', { remaining: 13, remainingAsOf: '2027-03-04', reason: '预览' });
  assert.equal(reasonLabel(preview), '原因（必填：预计班次会变）');
  // 页面对照（12.5）：后面那段指定了人的写人名（原型“测试 · 测试 1”），配合测试照旧写池名
  const tester = find(item, preview.downstream.find((next: any) => next.phase === '测试').id).names?.join('、') ?? '测试';
  assert.deepEqual(remainingTable(preview, row, item).map(({ name, now, after, tone }) => `${name}｜${now}｜${after}｜${tone}`), [
    '开发做完｜3 月 18 日｜3 月 23 日｜chg',
    `测试 · ${tester}｜3 月 19 日～4 月 9 日｜3 月 24 日～4 月 14 日｜chg`,
    '配合测试 · 开发甲组｜3 月 19 日～4 月 9 日｜3 月 24 日～4 月 14 日｜chg',
    // R-02：原来按这一段（开发）的做完日算成“17 → 14 个工作日”；架构师定按整条需求算（7.19 节），取最晚做完的测试：4 月 9 日 → 4 月 14 日，比 27.04 封版 4 月 13 日
    '离 27.04 封版｜2 个工作日｜过 1 个工作日｜bad',
    '预计｜27.04｜27.05（承诺 27.04，预计延期）｜bad']);
  // R-02：和调整班次预览、我的承接的离封版是同一个数
  const train = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestDays: 4, reason: 'R-02' });
  assert.equal(train.items.find((one: any) => one.id === 'SW-0001').toSeal.now, preview.toFreeze.now);
  assert.equal(remainingReceipt(item, row, 13, preview).text, '已把大需求 A 的开发剩余天数改为 13 天。计划 3 月 23 日做完，预计 27.04 → 27.05。');
  // 页面对照（12.5）：预览里后面几段照原型写“{人}的测试 / 跟着顺延 N 个工作日：……（原来 ……）。配合测试跟着测试走。”，回执写“顺延 N 个工作日，到 ……，配合测试跟着”
  const shifts = downstreamShifts(preview, item, workdays);
  assert.deepEqual(shifts.map(({ head, lead, amount, rest }) => `${head}｜${lead} ${amount}${rest}`),
    [`${spacedName(tester, '的')}测试｜跟着顺延 3 个工作日：3 月 24 日开始，4 月 14 日测完（原来 3 月 19 日～4 月 9 日）。配合测试跟着测试走。`]);
  assert.match(remainingReceipt(item, row, 13, preview, [], workdays).actual ?? '', /^.+的测试顺延 3 个工作日，到 3 月 24 日～4 月 14 日，配合测试跟着$/);
  // ② 3 月 5 日记过剩 9 天；3 月 8 日打开，预填 8，中间隔了周末
  setToday('2027-03-05');
  await ok(`/assignments/${dev}/remaining`, '开发 1', 'POST', { remaining: 9, remainingAsOf: '2027-03-05' });
  setToday('2027-03-08');
  const monday = await ok(`/assignments/${dev}/prefill?date=2027-03-08`, '开发 1');
  assert.equal(monday.prefill, 8);
  assert.equal(prefillHint(monday, workdays), '预填 8，是计划推算：按计划到 3 月 8 日还剩 8 天；3 月 5 日记的是 9 天。中间的周六、周日不算，只少了 1 天。'); // 页面对照（12.5）加前缀，同上
  const same = await ok(`/assignments/${dev}/remaining?preview=true`, '开发 1', 'POST', { remaining: 8, remainingAsOf: '2027-03-08' });
  assert.deepEqual([same.finish.now, same.finish.after, same.notices.length], ['2027-03-18', '2027-03-18', 0]);
  assert.equal(reasonLabel(same), '原因（选填：预计班次不变）');
  assert.equal(remainingReceipt(item, row, 8, same).text, '已把大需求 A 的开发剩余天数改为 8 天。计划不变，还是 3 月 18 日做完。');
  // ③ 更新日期改成 3 月 5 日：预填 9
  const friday = await ok(`/assignments/${dev}/prefill?date=2027-03-05`, '开发 1');
  assert.equal(friday.prefill, 9);
  assert.equal(prefillHint(friday, workdays), '3 月 5 日记的是 9 天');
});

test('F-57 / H-44 / R-15 没开工的承接：行上没有“改剩余天数”，写说明', async (t) => {
  const { call, ok } = await d1(t);
  const mine = (await ok('/me/assignments', '测试 1')).assignments;
  const row = mine.find((one: any) => one.itemId === 'SW-0001' && one.phase === '测试');
  const board = await ok('/board?types=需求,专项,穿刺', '测试 1');
  assert.equal(mineRow(row, board.items).remaining, false);
  assert.deepEqual(mineMenu(row, 2, () => true), []);
  const leader = (await ok('/pools')).pools.find((pool: any) => pool.id === row.poolId).leaderName;
  const level = (await ok('/people')).people.find((person: any) => person.name === '测试 1').level;
  // R-15：规格的新句子是“可以找 {人}”（原来写“找组长 {组长}”）；组长够 3 级写组长
  const finder = assignFinder(await ok('/permissions', '测试 1'), (await ok('/people')).people);
  const pool = (await ok('/pools')).pools.find((one: any) => one.id === row.poolId);
  assert.equal(finder(pool.category, pool.leader), leader, '测试组长甲够 3 级，写组长');
  assert.deepEqual(notStartedNote(level, finder(pool.category, pool.leader)), ['还没开工，没有“改剩余天数”：开工以后才改剩余天数。', '还没开工时，改的是预估人天。改预估要 3 级，自己的承接也一样。',
    '你现在 2 级：改预估要 3 级，可以找 测试组长甲。', '提前开工：点“开始”，以后就能改剩余天数。']);
  assert.equal(notStartedNote(3, leader).length, 3, '3 级的不写“你现在 N 级”');
  // 页面对照（12.5，原型 v11-remaining）：没开工的行写跟在谁后面、离封版几个工作日；说明里加“日子跟着开发走”
  const calendar = await ok('/calendar');
  const siblings = board.items.find((one: any) => one.id === 'SW-0001').assignments;
  const view = mineRow(row, board.items, '2027-03-04', { seal: mineSeal(row, board.items, calendar.trains, new Workdays(calendar.config).days) });
  assert.match(view.sub, /^测试 · .+ · 跟在开发后面：开发 1 等 \d 人计划 3 月 18 日做完$/);
  // D1 的 27.04 封版是 4 月 13 日（原型画的是 4 月 9 日、0 个工作日），4 月 9 日测完离它 2 个工作日
  assert.deepEqual(view.key, { main: '3 月 19 日～4 月 9 日', sub: '离 27.04 封版 2 个工作日' });
  assert.equal(afterLine(row, siblings), '跟在开发后面：开发 1 等 3 人计划 3 月 18 日做完');
  const follow = followLine(row, siblings);
  assert.equal(follow, '日子跟着开发走：开发 1 他们改了剩余天数，你的测试自动顺延，不用你改。');
  assert.deepEqual(notStartedNote(level, leader, follow).slice(-2), [follow, '提前开工：点“开始”，以后就能改剩余天数。']);
  // 改完剩余天数挪了日子的行写“原来 ……”
  assert.deepEqual(mineRow(row, board.items, '2027-03-04', { seal: '离 27.04 封版 0 个工作日', moved: '3 月 19 日～4 月 9 日' }).key.sub, '原来 3 月 19 日～4 月 9 日');
  assert.equal((await call(`/assignments/${row.id}/prefill?date=2027-03-04`, '测试 1')).status, 422);
  assert.equal((await call(`/assignments/${row.id}/remaining`, '测试 1', 'POST', { remaining: 5, remainingAsOf: '2027-03-04' })).status, 422);
});

test('F-61 / H-43 / H-54 改剩余天数预览：通知按人列“预计改上 27.05”，人力写“每天至少还剩”', async (t) => {
  // 2026-12-17 架构师定：D1 开发 1 给大需求 A 的开发填 13 天（原型 v11-remaining.html 的 pv）
  const { ok } = await d1(t);
  const workdays = new Workdays((await ok('/calendar')).config);
  const preview = await ok(`/assignments/${dev}/remaining?preview=true`, '开发 1', 'POST', { remaining: 13, remainingAsOf: '2027-03-04' });
  // 通知：标题写“{需求} 预计改上 {班}”，不写种类名“预计延期”（5.10 节）；标题一样的几个人并成一行
  const notices = noticeBlock(preview.notices);
  assert.match(notices.head, /^通知 · \d+ 人，每人一条$/);
  assert.ok(notices.lines.some((line) => /^产品甲(、.+)?：大需求 A 预计赶不上：承诺 27\.04，预计 27\.05$/.test(line)), notices.lines.join('\n'));
  assert.ok(!notices.lines.some((line) => line.includes('预计延期')), notices.lines.join('\n'));
  // 人力：同当前班次卡写“每天至少还剩”，没超载的接“，没有超载。”；新的超载照 R-04 按池按天写
  const capacity = remainingCapacity(preview, workdays.days);
  assert.ok(capacity.includes('27.05 开发甲组每天至少还可安排 7 → 4 人，没有超载。'), capacity.join('\n'));
  assert.ok(capacity.every((line) => !/还剩 [\d.]+ → [\d.]+ 人/.test(line) || line.includes('每天至少还剩')), capacity.join('\n'));
});

test('F-61 / H-43 改完剩余天数，我的承接里配合测试那一行也写“原来 ……”', async (t) => {
  // 1.1.0 页面复查：开发 5 改需求 B 的开发剩余天数，测试、配合测试都跟着挪；配合测试那一行要写原来的 3 月 8～10 日
  const { ok } = await d1(t);
  const preview = await ok('/assignments/SW-0003-1/remaining?preview=true', '开发 5', 'POST', { remaining: 6, remainingAsOf: '2027-03-04', reason: '复查' });
  const moved = movedSpans(preview);
  assert.deepEqual(moved, { 'SW-0003-2': '3 月 8～10 日', 'SW-0003-3': '3 月 8～10 日' });
  await ok('/assignments/SW-0003-1/remaining', '开发 5', 'POST', { remaining: 6, remainingAsOf: '2027-03-04', reason: '复查' });
  const mine = (await ok('/me/assignments', '开发 5')).assignments;
  const board = await ok('/board?types=需求,专项,穿刺', '开发 5');
  const follow = mineRows(mine, board.items, '2027-03-04', { moved }).find(({ row }) => row.phase === '配合测试')!;
  assert.deepEqual(follow.view.key, { main: '3 月 15～17 日', sub: '原来 3 月 8～10 日' });
  // 没开工、没有封版可比的行（不随火车）也写“原来 ……”，不写“几号开始”
  const test = (await ok('/me/assignments', '测试 2')).assignments.find((row: any) => row.id === 'SW-0003-2');
  assert.equal(mineRow(test, board.items, '2027-03-04', { moved: moved['SW-0003-2'] }).key.sub, '原来 3 月 8～10 日');
});

/** 预览里没写单位的数：日子、班次、人名里的数先去掉，剩下的数后面要跟人、人天、天、工作日（或 %、级、条、段；“N → M 单位”算带了）。 */
function bare(lines: string[]): string[] {
  return lines.flatMap((line) => {
    const text = line.replace(/\d{4} 年/g, '').replace(/\d+ 月 \d+(?:[、～]\d+)* 日/g, '·').replace(/\d+(?:[、～]\d+)* 日/g, '·')
      .replace(/\d\d\.\d\d/g, '·').replace(/(开发|测试|SE|配置|需求) \d+/g, '·').replace(/\d\d:\d\d/g, '·');
    // “另有 N 班的还剩也变了”（R-05 名单预览只写最先变的两班）：班也是单位
    return [...text.matchAll(/(?<![\d.])\d+(?:\.\d+)?(?![\d.])(?!\s*(?:→|人天|人|天|个工作日|工作日|%|级|条|段|个|班))/g)].map((match) => `${match[0]} 在“${line}”`);
  });
}

test('F-57 / H-54 ③ 预览里的数都带单位', async (t) => {
  const { ok } = await d1(t);
  assert.deepEqual(bare(['3 人', '2 → 1 个工作日', '4 月 14～16 日，3 天', '开发 5 个人超载 1 人']), []);
  assert.deepEqual(bare(['还剩 3', '3 → 1']), ['3 在“还剩 3”', '1 在“3 → 1”']);
  // 调整班次
  const train = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestDays: 4, fullTestPersonDays: 150, reason: 'H-54' });
  const dates = previewDates(train);
  const items = previewItems(train, '27.04');
  const trainLines = [...dates.rows.flatMap(({ name, now, after }) => [name, now, after]), dates.unchanged,
    ...items.rows.flatMap(({ finish, toSeal, forecast }) => [finish, toSeal, forecast]), ...items.notes, ...previewCapacity(train)];
  assert.ok(trainLines.length > 5);
  assert.deepEqual(bare(trainLines), []);
  // 改剩余天数
  const { item } = await ok('/items/SW-0001');
  const row = find(item, dev);
  const remaining = await ok(`/assignments/${dev}/remaining?preview=true`, '开发 1', 'POST', { remaining: 13, remainingAsOf: '2027-03-04', reason: '预览' });
  const remainingLines = [...remainingTable(remaining, row, item).flatMap(({ now, after }) => [now, after]), ...downstreamLines(remaining), ...previewCapacity(remaining), ...remainingCapacity(remaining),
    ...downstreamShifts(remaining, item, new Workdays((await ok('/calendar')).config)).map(({ lead, amount, rest }) => `${lead} ${amount}${rest}`)];
  assert.deepEqual(bare(remainingLines), []);
  // 调池
  const person = (await ok('/pool')).people.find(({ name }: any) => name === '开发 5');
  const change = { poolId: 'P-006', joinDate: '2027-03-08', pct: 80, reason: 'H-54' };
  const move = await ok(`/pool/people/${encodeURIComponent(person.id)}?preview=true`, '开发组长甲', 'PATCH', change);
  const page = personPreview(move, change, person, '2027-03-04', false);
  const moveLines = [...page.lines, ...page.load.flatMap(({ days, overload }) => [days, overload]), ...page.loadNote];
  assert.deepEqual(bare(moveLines), []);
});

// 发布包里没有源码，源码检查跳过（同 web-v2.test.ts）。
test('F-55 / A-16 / F-61 / H-43 原因格：看预览不要先填原因，保存时才要（页面）', { skip: !existsSync(join(process.cwd(), 'src', 'web')) && '没有源码' }, () => {
  const web = (name: string) => readFileSync(join(process.cwd(), 'src', 'web', name), 'utf8');
  // 2026-12-17 架构师补定：改剩余天数的预览不再塞占位原因
  assert.ok(!web('remaining-drawer.tsx').includes('保存时填的那句'));
  // 改对应表：预览下面一格“原因（必填）”（原型 v11-levels.html），“预览影响”不校验
  const drawer = web('index.tsx').split('function RoleLevelsDrawer(')[1].split('\nfunction ')[0];
  assert.match(drawer, /tail=\{<div class="field"><label for="levels-reason">原因（必填）<\/label><input id="levels-reason" name="reason" required/);
  const form = web('index.tsx').split('function EditForm(')[1].split('\nfunction ')[0];
  assert.ok(form.indexOf('{cancel && previewBlock}') < form.indexOf('{tail}') && form.indexOf('{tail}') < form.indexOf('drawer-footer'), '原因格在预览下面、底栏上面');
  assert.match(form, /value="preview" formNoValidate=\{!!previewDetails\}/);
});
test('R-06 写操作的预览都有通知块；建池写“不发通知”', { skip: !existsSync(join(process.cwd(), 'src', 'web')) && '没有源码' }, async (t) => {
  const web = (name: string) => readFileSync(join(process.cwd(), 'src', 'web', name), 'utf8');
  const index = web('index.tsx');
  const form = index.split('function EditForm(')[1].split('\nfunction ')[0];
  assert.match(form, /!ownImpact && !ownNotices && Array\.isArray\(previewResult\.value\.notices\) && <div class="pv"><NoticeBlock/, '没自己写通知块的预览，在最后补一块');
  const pool = index.split('function V2PoolEditor(')[1].split('\nfunction ')[0];
  assert.equal(pool.match(/<NoticeBlock notices=\{result\.notices\}\/>/g)?.length, 2, '建池、改池的预览都有通知块');
  assert.match(web('intent-confirm.tsx'), /noticeBlock\(preview\?\.notices\)/, '确认承接的预览有通知块');
  // 建池的预览不发通知
  const { ok } = await d1(t);
  const created = await ok('/pools?preview=true', '开发经理乙', 'POST', { name: '开发丙组', category: '开发', side: '端侧', source: '按成员', reason: 'R-06' });
  assert.deepEqual(created.notices, []);
});

test('F-61 / H-43 我的承接：记过剩余天数的写记的那天', async (t) => {
  // 规格 assignments“我的承接”的场景“记过剩余天数的写记的那天”（2026-12-17 架构师补定）
  const { ok } = await d1(t);
  await ok('/assignments/SW-0003-1/remaining', '开发 5', 'POST', { remaining: 3, remainingAsOf: '2027-03-04', reason: '验收' });
  const [{ assignments }, board] = await Promise.all([ok('/me/assignments', '开发 5'), ok('/board?types=需求,专项,穿刺', '开发 5')]);
  const rows = mineRows(assignments, board.items, '2027-03-04').map(({ view }) => `${view.title}｜${view.key.sub}`);
  assert.deepEqual(rows, ['需求 B · 开发｜还剩 3 天（3 月 4 日记）', '需求 B · 配合测试｜']);
});
