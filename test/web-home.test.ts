// 1.1.0 第 9 组：首页（准备清单、交给你维护的、组长待办、新人首页、当前班次卡）和空和零的页面部分（5.24、5.25、5.30 节）。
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
import { leaderEmpNos, startAccounts } from './support/accounts.ts';
import { config } from './support/d1.ts';
import {
  assignFinder, cardFoot, emptyCard, fiveNames, intakeConflict, intakeLead, intakePoolHint, intakePreview, intakeReceipt, intakeRows, keepReceipt, maintainRows,
  newcomerBlock, poolCreateLines, poolCreateReceipt, readinessView, sourceNote, todoHead,
} from '../src/web/home-view.ts';
import { groupSummary } from '../src/web/calendar-view.ts';
import { cellText, peopleBar, peopleCells, peopleView, todoRows, trainCard, UNCONFIRMED, windowLine } from '../src/web/v2-view.ts';

const today = '2026-12-17';

/** D1 体验数据，今天 2027-03-04；按身份取接口。 */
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
  return async (path: string, name?: string, data?: object, method?: string) => (await fetch(`http://127.0.0.1:${address.port}/api/v1${path}`, {
    method: method ?? (data ? 'POST' : 'GET'), body: data && JSON.stringify(data),
    headers: { ...name ? { 'X-Capboard-User': encodeURIComponent(name) } : {}, ...data ? { 'Content-Type': 'application/json' } : {} } })).json();
}

/** 清单里每项一行：勾、标题、按钮（* 是主按钮）。 */
const lines = (view: NonNullable<ReturnType<typeof readinessView>>) => view.groups.flatMap((group) => group.items.map((item) =>
  `${group.name}｜${item.status}｜${item.title}｜${item.actions.map((action) => `${action.label}${action.primary ? '*' : ''}`).join('、')}`));

test('F-52 / H-31 空库的四个阶段（页面）', async (t) => {
  const { call, version } = await startAccounts(t, { data: 'empty', today });
  const write = async (path: string, as: string, method: string, body: object) => {
    const result = await call(path, as, method, { baseVersion: await version(), ...body });
    assert.equal(result.status, 200, `${method} ${path} ${JSON.stringify(result.body)}`);
    return result.body;
  };
  const home = async (as?: string) => {
    const [readiness, capacity, calendar, pools] = await Promise.all(['/readiness', '/capacity', '/calendar', '/pools'].map(async (path) => (await call(path, as)).body));
    return { readiness, capacity, calendar, pools: pools.pools ?? [] };
  };
  // S1 没登录：卡上写“看板还在准备”，没有清单
  const s1 = await home();
  assert.equal(readinessView(s1.readiness, { primary: true, pools: [] }), undefined);
  const card1 = emptyCard(s1.capacity.windows[0], s1.calendar, s1.capacity.pools, false, today, null)!;
  assert.deepEqual([card1.value, card1.lines, card1.buttons], ['还没有组', ['看板还在准备。管理员登录以后会看到准备清单。'], false]);
  // S2 只有管理员：必要 3 项都还没做，6 项；原有待办一行都没有，清单第一个有按钮的项用主按钮（原型：导入人员表）
  await call('/session', ['V900', '管理员甲']);
  const s2 = await home('V900');
  const view2 = readinessView(s2.readiness, { primary: true, pools: s2.pools })!;
  assert.equal(view2.collapsed, false);
  if (view2.collapsed) return;
  assert.equal(view2.count, '必要 3 项都还没做');
  assert.deepEqual(view2.sub, ['要准备 2027 年度（27.01～27.12）。每一项按现在的数据算，做完自动打勾。']);
  assert.deepEqual(lines(view2), [
    '必要｜todo｜开发、测试各有一个有人手的组｜建组、导入人员表*', '必要｜todo｜确认 2027 年度的发布计划｜确认', '必要｜todo｜确认 2027 年度的测试和修问题的人天｜确认',
    '建议｜na｜有人手的组都指定了组长｜', '建议｜done｜新加入、还没分组的人都处理完了｜', '建议｜todo｜除了配置管理员，有人接手日常维护｜给角色']);
  assert.deepEqual(view2.groups[0].items.slice(1).map((item) => [item.cf, item.note]),
    [['未确认', '现在 12 班都是内置默认。'], ['未确认', '现在每班全量测试 120 人天，是内置默认。测试的人少时，全量测试那几天会超出，要按实际定。']]);
  assert.equal(view2.roleLine, '角色和等级用的是默认的对应表。');
  // 页面对照 P1 第 4 条：第 6 项现状前面写“名单里只有你（配置给的管理员）。”（原型 v11-init.html 的 S2）
  const roster = async () => (await call('/pool', 'V900')).body.people;
  const me = (await call('/session', 'V900')).body.person?.id;
  const lead = async (data: any) => readinessView(data, { primary: true, pools: data.pools ?? [], roster: await roster(), me })!.groups[1].items.find((item) => item.key === 'handover')?.lead;
  assert.equal(await lead(s2.readiness), '名单里只有你（配置给的管理员）。');
  assert.deepEqual(todoHead(0, true, '没有要你处理的。'), { title: '要你处理的', note: '其余没有要处理的。', empty: '' }, '块里只有清单');
  // 卡：看得到清单的人写准备清单第一项那句，按钮建池、导入人员表
  const card2 = emptyCard(s2.capacity.windows[0], s2.calendar, s2.capacity.pools, true, today, null)!;
  assert.deepEqual([card2.lines, card2.buttons], [['准备清单第一项还没做：开发、测试各要有一个有人手的组。建组或导入人员表以后，这里才算每天还可安排多少人。'], true]);
  // 5 级管理员没有“交给你维护的”（只有 3 级、4 级）
  assert.equal(maintainRows(5, ''), undefined);
  // S3 两人自己加入：第一项、第五项的字；还没有池，第五项按钮是“去名单”
  for (const [as, roles] of [[['V601', '新同事丙'], ['开发']], [['V612', '新同事戊'], ['开发']]] as const) {
    assert.equal((await call('/join', [...as], 'POST', { baseVersion: await version(), roles })).status, 200);
  }
  const s3 = await home('V900');
  const view3 = readinessView(s3.readiness, { primary: true, pools: s3.pools })!;
  assert.ok(!view3.collapsed);
  assert.equal(view3.groups[0].items[0].text, '还没有组。名单里有 2 人自己加入了，都还没分到组。');
  assert.deepEqual(view3.groups[1].items[1].actions.map((action) => action.label), ['去名单']);
  // 2026-12-17 架构师补定：第 5 项只有一个按钮，“保持不占池”只是小字提示，在纳入抽屉里选（原型 v11-init.html 第 156～157 行）
  assert.equal(view3.groups[1].items[1].note, '办理时也可以选“不分组”，这一条就结束。');
  // 页面对照 P1 第 1 条：自己加入的、在等审批的写在第 6 项现状里（原型 v11-init.html 的 S3）
  assert.equal((await call('/join', ['V613', '新同事丁'], 'POST', { baseVersion: await version(), roles: ['开发组长'] })).status, 200);
  assert.equal(await lead((await home('V900')).readiness), '名单里另有 2 人自己加入，都是开发（2 级）；新同事丁申请了开发组长（4 级），在等你审批。');
  // 新人首页：没有池，只能选“不知道”；管理员登录过，是能办理的人
  const session = (await call('/session', 'V601')).body;
  // R-24 改：有办理人的，下一行不再重复“你已加入看板……等着纳入人力池”（原型 v11-join.html 的 joined）
  assert.deepEqual(newcomerBlock(session.intake, session), {
    title: '你还没分到组，管理员甲可以办理。', sub: '分到组以前，你不算进组里人手。' });
  // S4 建池、确认发布计划：前两项打勾，必要 3 项还差 1 项；有原有待办行时清单里没有主按钮
  await write('/pools', 'V900', 'POST', { name: '开发甲组', category: '开发', side: '端侧', source: '按人数', tiers: [{ people: 3, pct: 100 }] });
  await write('/pools', 'V900', 'POST', { name: '测试一组', category: '测试', side: '端侧', source: '按人数', tiers: [{ people: 2, pct: 100 }] });
  await write('/calendar/confirm', 'V900', 'POST', { year: 2027, group: 'plan' });
  const s4 = await home('V900');
  const view4 = readinessView(s4.readiness, { primary: false, pools: s4.pools })!;
  assert.ok(!view4.collapsed);
  assert.equal(view4.count, '必要 3 项还差 1 项');
  assert.deepEqual(lines(view4).slice(0, 3), ['必要｜done｜开发、测试各有一个有人手的组｜看各组设置 →', '必要｜done｜2027 年度的发布计划已确认｜看日历参数 →',
    '必要｜todo｜确认 2027 年度的测试和修问题的人天｜确认']);
  assert.equal(view4.groups[0].items[1].cf, '已确认');
  assert.deepEqual(view4.groups[1].items[1].actions.map((action) => action.label), ['分到组'], '有组了，第五项能分到组');
  assert.equal(view4.groups[1].items[1].note, '办理时也可以选“不分组”，这一条就结束。');
  assert.equal(emptyCard(s4.capacity.windows[0], s4.calendar, s4.capacity.pools, true, today, null), undefined, '有池以后卡照常');
  // 3 级、4 级：只看到自己能做的项；看不全的计数、块头；交给你维护的
  await write('/pool/people', 'V900', 'POST', { name: '测试经理甲', empNo: 'V301', roles: ['测试经理'] });
  await write('/pool/people', 'V900', 'POST', { name: '开发经理甲', empNo: 'V201', roles: ['开发经理'] });
  const three = await home('V301');
  const view3l = readinessView(three.readiness, { primary: true, pools: three.pools })!;
  assert.ok(!view3l.collapsed);
  assert.equal(view3l.count, '你能做的必要项还差 1 项');
  assert.deepEqual(view3l.perm, ['发布计划要 4 级确认：开发经理、开发组长（名单里有 开发经理甲）。你现在 3 级。']);
  assert.deepEqual(view3l.groups[0].items[0].actions.map((action) => action.label), ['看各组设置 →'], '3 级第一项没有导入');
  const permissions = (await call('/permissions', 'V301')).body;
  const keep3 = maintainRows(3, fiveNames(permissions))!;
  assert.deepEqual(keep3.rows.map((row) => `${row.title}｜${row.label}`), ['每一班的日子和人天｜调整班次', '组和组长｜去各组设置', '人员、请假借调、需求外的工作｜去名单']);
  assert.equal(keep3.rows[2].sub, '加人、换组、比例、请假借调（3 级）。改工具角色要 5 级，找 管理员甲。');
  assert.equal(keep3.note, '');
  const keep4 = maintainRows(4, fiveNames(permissions))!;
  assert.deepEqual(keep4.rows.map((row) => row.label), ['调整班次', '去各组设置', '去名单', '导入']);
  assert.match(keep4.note, /^日历离到头不到 90 天时，你和管理员会收到提醒。/);
  const four = await home('V201');
  const view4l = readinessView(four.readiness, { primary: true, pools: four.pools })!;
  assert.ok(!view4l.collapsed);
  assert.deepEqual([view4l.count, view4l.perm], ['必要 3 项还差 1 项', []]);
  // 必要项做完：收成一行，“建议还有 N 项没做：{第一项}”
  await write('/calendar/confirm', 'V201', 'POST', { year: 2027, group: 'test' });
  const done = readinessView((await home('V900')).readiness, { primary: true, pools: s4.pools })!;
  assert.ok(done.collapsed);
  assert.equal(done.line, '准备清单：必要的 3 项都做完了');
  // R-30 改：原断言“2 个池里 0 个有组长”，一个有组长的都没有时直接写哪几个池还没有组长
  assert.match(done.next, /^建议还有 2 项没做：[^；]+、[^；]+都还没有组长。/);
});

// 发布包里也跑这些测试，那里没有源码，源码检查跳过（同 web-v2.test.ts）。
const web = join(process.cwd(), 'src', 'web');
test('F-52 / H-31 首页源码不再只提示“先导入人员表”（W-12）', { skip: !existsSync(web) && '没有源码' }, () => {
  const source = readFileSync(join(web, 'index.tsx'), 'utf8');
  const home = source.split('function V2Home(')[1].split('\nfunction ')[0];
  assert.doesNotMatch(home, /title="先导入人员表"/);
  assert.match(home, /<ReadinessDrawer env=\{env\}/);
  const drawer = source.split('function ReadinessDrawer(')[1].split('\nfunction ')[0];
  assert.match(drawer, /<ReadinessBlock view=\{ready\}/);
  assert.match(drawer, /env\.refresh\(message, impact, true\); setDetail\(null\); setStamp/);
});

test('F-67 / H-76 首页换人后回执留在今天要做块下', { skip: !existsSync(web) && '没有源码' }, () => {
  const source = readFileSync(join(web, 'index.tsx'), 'utf8');
  const home = source.split('function V2Home(')[1].split('\nfunction ')[0];
  const todo = home.split('data-receipt="todo"')[1].split('</section>')[0];
  assert.match(todo, /cards\.today\.length[\s\S]*<ReceiptSlot anchor="todo"\/>\s*$/, '回执在卡片和空状态的条件之外');
});

test('F-52 / C-14 年底上线的空库', async (t) => {
  const { call } = await startAccounts(t, { data: 'empty', today });
  await call('/session', ['V900', '管理员甲']);
  const [capacity, calendar, readiness] = await Promise.all(['/capacity', '/calendar', '/readiness'].map(async (path) => (await call(path, 'V900')).body));
  const card = emptyCard(capacity.windows[0], calendar, capacity.pools, true, today, readiness.upgradedAt)!;
  assert.deepEqual([card.train, card.dates, card.source, card.confirmed, card.value], ['27.02', '2 月 15 日（周一）封版 · 2 月 25 日发布', '内置默认', false, '还没有组']);
  assert.equal(card.foot, '排期从 1 月 4 日起 · 27.01 不发车');
  // 准备清单只涉及 2027 年度
  const view = readinessView(readiness, { primary: true, pools: [] })!;
  assert.ok(!view.collapsed);
  assert.deepEqual(view.sub, ['要准备 2027 年度（27.01～27.12）。每一项按现在的数据算，做完自动打勾。']);
  // 从 1.0.0 升级来的：卡脚换成升级那句
  assert.equal(cardFoot(calendar, today, '27.02', '2026-12-17T01:00:00Z'), '从 1.0.0 升级来的：日历的数没变，只是都标成未确认，升级前后算出的可安排人手一样。');
  const upgraded = readinessView({ ...readiness, upgradedAt: '2026-12-17T01:00:00Z' }, { primary: true, pools: [] })!;
  assert.ok(!upgraded.collapsed);
  assert.equal(upgraded.sub[1], '这个看板是从 1.0.0 升级来的：日历都标成未确认，数和升级前一样。');
});

test('F-61 / H-54 ① 年底上线看 27.02 的窗口', async (t) => {
  const { call, version } = await startAccounts(t, { data: 'empty', today });
  await call('/session', ['V900', '管理员甲']);
  for (const [name, category] of [['开发甲组', '开发'], ['测试一组', '测试']]) {
    const made = await call('/pools', 'V900', 'POST', { baseVersion: await version(), name, category, side: '端侧', source: '按人数', tiers: [{ people: 2, pct: 100 }] });
    assert.equal(made.status, 200);
  }
  const capacity = (await call('/capacity', 'V900')).body;
  const line = windowLine(capacity.windows, '27.02', today);
  assert.equal(line, '1 月 4 日～2 月 15 日（从起排日算到封版；今天 12 月 17 日，排期从 1 月 4 日起）');
  assert.doesNotMatch(line, /从今天算到封版|那时工具里还没有数据/);
  // 人力页结论也不写“那时工具里还没有数据”
  const window = capacity.windows.find((row: any) => row.train === '27.02');
  const span = await call(`/capacity?from=${window.days[0]}&to=${window.days.at(-1)}&level=person`, 'V900');
  const calendar = (await call('/calendar', 'V900')).body;
  const view = peopleView(span.body, undefined, [], '27.02 窗口', today, window.days.at(-1), new Workdays(calendar.config).between(window.days[0], window.days.at(-1)));
  assert.doesNotMatch(JSON.stringify([view.verdict, view.summary]), /那时工具里还没有数据/);
});

test('F-53 / H-34 ⑤ 满额 0 写“—”', async (t) => {
  const { call, version } = await startAccounts(t, { data: 'empty', today });
  await call('/session', ['V900', '管理员甲']);
  const write = async (path: string, method: string, body: object) => {
    const result = await call(path, 'V900', method, { baseVersion: await version(), ...body });
    assert.equal(result.status, 200, `${method} ${path} ${JSON.stringify(result.body)}`);
    return result.body;
  };
  const people = async () => {
    const capacity = (await call('/capacity?train=27.02&level=person', 'V900')).body;
    const window = (await call('/capacity', 'V900')).body.windows.find((row: any) => row.train === '27.02');
    const calendar = (await call('/calendar', 'V900')).body;
    const days = new Workdays(calendar.config).between(window.days[0], window.days.at(-1));
    return { capacity, window, view: peopleView(capacity, undefined, [], '27.02 窗口', today, window.days.at(-1), days) };
  };
  const text = (parts: { text: string }[]) => parts.map((part) => part.text).join('');
  // ① 一个池都没有：结论“还没有池”，柱图、池表不显示
  const first = await people();
  assert.deepEqual([text(first.view.verdict), first.view.none, first.view.empty], ['还没有组', true, true]);
  assert.equal(first.view.summary, '建组或导入人员表以后，这里才画每天还可安排多少人。');
  // ③ 只有开发池：“还没有测试池”（琥珀），开发照算；首页卡的测试那格
  await write('/pools', 'POST', { name: '开发甲组', category: '开发', side: '端侧', source: '按人数', tiers: [{ people: 3, pct: 100 }] });
  const third = await people();
  assert.deepEqual(third.view.verdict, [{ text: '还没有测试组', tone: 'warn' }]);
  assert.equal(third.view.summary, '开发照常算；测试先空着。建测试组或导入人员表以后才算。');
  const card3 = trainCard(third.window, third.capacity.pools, third.capacity.overloads);
  assert.deepEqual(card3.columns.map((column) => [column.label, column.text ?? column.value, column.note]),
    [['SE 还可安排', '没有 SE 组', ''], ['开发还可安排', 3, '到封版前每天都有'], ['测试还可安排', '还没有测试组', '测试的人手情况还算不出']]);
  // ④ 测试池按人数、⑤ 再加开发丙组（没人、没人数档）：不写“人手够”，那一行写没有产能，满额 0、已占 0 的格子写“—”
  await write('/pools', 'POST', { name: '测试一组', category: '测试', side: '端侧', source: '按人数', tiers: [{ people: 2, pct: 50 }] });
  const made = await write('/pools', 'POST', { name: '开发丙组', category: '开发', side: '端侧', source: '按成员' });
  const idle = made.pool.id;
  const fifth = await people();
  assert.deepEqual(fifth.view.verdict.map((part) => part.text), ['没有组排多，也没有排满的日子']);
  assert.equal(fifth.view.summary, '开发丙组还没有人手：加人或填人数档以后才算，暂时无法判断人手是否够用。');
  const row = fifth.view.chart.find((line) => line.id === idle)!;
  assert.equal(row.gap, '还没有人手（还没有人，也没有人数档）');
  const table = fifth.view.table.flatMap((group) => group.pools).find((pool) => pool.id === idle)!;
  assert.deepEqual([table.idle, table.tight], [true, '—']);
  // 满额 0、已占 0 的格子：写“—”（5.17 节原为灰色“0”）；有人的写人数
  const dev = fifth.view.chartFor(idle).find((line) => line.id === idle)!;
  assert.equal(dev.gap, '还没有人手（还没有人，也没有人数档）');
  assert.equal(cellText({ state: 'none', n: 0 }), '—');
  assert.equal(cellText({ state: 'ok', n: 0 }), '0');
  assert.equal(cellText({ state: 'ok', n: 2.5 }), '2.5');
  // 首页卡：开发那一类照算别的池，小字写开发丙组没有产能
  const card5 = trainCard(fifth.window, fifth.capacity.pools, fifth.capacity.overloads);
  assert.equal(card5.columns[1].note, '到封版前每天都有；开发丙组还没有人手，不算在内');
  // 概况卡那一格的小字同样带上（开发、SE、测试、产品的首页）
  const home = (await call('/capacity', 'V900')).body;
  assert.match(peopleCells(home, home.windows[0])[1].sub!, /；开发丙组还没有人手，不算在内$/);
  // 池管理：建池的预览四条、回执
  const preview = await call('/pools?preview=true', 'V900', 'POST', { baseVersion: await version(), name: '开发丁组', category: '开发', side: '端侧', source: '按成员' });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const body = { name: '开发丁组', category: '开发', side: '端侧', source: '按成员', leader: null };
  assert.deepEqual(poolCreateLines(preview.body, body), ['还没有人手：加人或填人数档以后才算。', '还没有人手，暂时无法判断是否够用。', '别的组、班次不变。', '还没定组长不影响准备清单的必要项。']);
  assert.deepEqual(poolCreateReceipt(made, { ...body, name: '开发丙组' }),
    { text: '已建开发丙组（开发，按名单算）。还没有人手：加人或填人数档以后才算，别的组和日子都没变', zero: true });
});

test('F-53 / H-34 ③ 只有一个空开发池：不写“开发照常算”', async (t) => {
  // 1.1.0 页面复查：开发池没有产能时，开发不是“照常算”（5.30 节）
  const { call, version } = await startAccounts(t, { data: 'empty', today });
  await call('/session', ['V900', '管理员甲']);
  const made = await call('/pools', 'V900', 'POST', { baseVersion: await version(), name: '开发丙组', category: '开发', side: '端侧', source: '按成员' });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const capacity = (await call('/capacity?train=27.02&level=person', 'V900')).body;
  const window = (await call('/capacity', 'V900')).body.windows.find((row: any) => row.train === '27.02');
  const calendar = (await call('/calendar', 'V900')).body;
  const view = peopleView(capacity, undefined, [], '27.02 窗口', today, window.days.at(-1), new Workdays(calendar.config).between(window.days[0], window.days.at(-1)));
  assert.deepEqual(view.verdict, [{ text: '还没有测试组', tone: 'warn' }]);
  assert.equal(view.summary, '测试先空着。建测试组或导入人员表以后才算。开发丙组还没有人手：加人或填人数档以后才算。');
});

test('F-53 / H-34 ⑧ 没有池、只有一个没产能的开发池（页面）', async (t) => {
  // P7 对照：结论和班次条照 7.18 节的先后取第一种；没有产能不算排满，也不算人手够
  const { call, version } = await startAccounts(t, { data: 'empty', today });
  await call('/session', ['V900', '管理员甲']);
  const get = async () => {
    const [overview, capacity] = await Promise.all(['/overview', '/capacity'].map(async (path) => (await call(path, 'V900')).body));
    const bar = peopleBar(overview.trains, capacity, {}, today).filter((block) => !block.off);
    return { capacity, bar: bar.map((block) => block.status.map((part) => part.text).join('')) };
  };
  // ① 一个池都没有：每班写“还没有池”，不写“人手够”
  const none = await get();
  assert.ok(none.bar.length > 1);
  assert.deepEqual([...new Set(none.bar)], ['还没有组']);
  // ② 只有一个没人、没人数档的开发池：缺测试排在前面；班次卡开发那格写“没有产能”，不写“0 人，有的日子一个都不剩”
  const made = await call('/pools', 'V900', 'POST', { baseVersion: await version(), name: '开发丙组', category: '开发', side: '端侧', source: '按成员' });
  assert.equal(made.status, 200);
  const idle = await get();
  assert.deepEqual([...new Set(idle.bar)], ['还没有测试组'], '不写“有排满的日子”');
  const card = trainCard(idle.capacity.windows[0], idle.capacity.pools, idle.capacity.overloads);
  assert.deepEqual(card.columns.map((column) => [column.text ?? column.value, column.note]),
    [['没有 SE 组', ''], ['还没有人手', '开发丙组还没有人，也没有填人数档'], ['还没有测试组', '测试的人手情况还算不出']]);
  assert.deepEqual(peopleCells(idle.capacity, idle.capacity.windows[0]).map((cell) => cell.value), ['没有 SE 组', '还没有人手', '还没有测试组']);
  // ③ 再建一个有人数档的测试池：结论“没有产能”排在人手够前面，班次条不写“有排满的日子”，也不写“人手够”
  await call('/pools', 'V900', 'POST', { baseVersion: await version(), name: '测试一组', category: '测试', side: '端侧', source: '按人数', tiers: [{ people: 2, pct: 50 }] });
  // （测试一组只有 1 人，后面有的班全量测试那几天超载，照写超载）
  const both = await get();
  assert.equal(both.bar[0], '有组还没有人手', '当前班 27.02');
  assert.ok(both.bar.every((text) => text === '有组还没有人手' || /^超出 \d+ 天$/.test(text)), JSON.stringify(both.bar));
});

test('F-57 / H-39 组长待办按池给', async (t) => {
  const get = await d1(t);
  const capacity = await get('/capacity');
  const { people } = await get('/people');
  const permissions = await get('/permissions');
  const finder = assignFinder(permissions, people);
  const person = (name: string) => people.find((row: { id: string }) => row.id === '姓名:' + name);
  // D1 里需求 C 的测试意向还没定池；在内存里挪到测试池（P-002，组长测试组长甲）再看
  const board = await get('/board?types=需求,专项,穿刺', '测试组长甲');
  const items = board.items.map((item: any) => ({ ...item, assignments: item.assignments.map((row: any) => row.phase === '测试' && !row.poolId ? { ...row, poolId: 'P-002' } : row) }));
  const leader = person('测试组长甲');
  assert.equal(capacity.pools.find((pool: any) => pool.id === 'P-002').leader, leader.id, '测试组长甲是测试池的组长');
  const rows = (actor: any) => todoRows({ roles: actor.roles, actor, pools: capacity.pools, items, finder })?.rows.filter((row) => row.assign) ?? [];
  // 3 级：照旧
  const three = rows(leader);
  assert.ok(three.length > 0);
  assert.equal(three[0].gate, undefined);
  // 测试组长改成 2 级：照样有本池的组长待办，写“确认承接要 3 级，可以找 测试经理甲”
  // 原断言是副行末尾“ · 分配要 3 级……”：说明书 5.26 节、H-39 已改成“确认承接要 3 级”（1.1.0 意向改叫确认，2026-12-17 架构师补定），
  // 组长待办并进了意向行，按 5.31 节“确认”灰掉、旁边写这句（gate），副行不变
  const two = rows({ ...leader, level: 2 });
  assert.deepEqual(two.map((row) => [row.title, row.sub]), three.map((row) => [row.title, row.sub]));
  assert.equal(two[0].gate, '分配要 3 级，可以找 测试经理甲');
  // 没定池的测试意向（D1 的需求 C）给测试经理：“……的测试：意向，还没定池，等你确认”（5.31 节）
  const manager = person('测试经理甲');
  const open = todoRows({ roles: manager.roles, actor: manager, pools: capacity.pools, items: board.items, finder })!.rows.filter((row) => row.confirm);
  assert.deepEqual(open.map((row) => [row.title, row.label]), [['需求 C 的测试还没定组', '分配']]);
  assert.match(open[0].sub!, /^(\d+ 人 · )?[\d.]+ 人天。还没分配，不占人。$|^还没分配，不占人。$/);
  assert.deepEqual(rows(manager).filter((row) => row.title.includes('还没定组')), [], '挪到测试池以后就是测试组长甲的了');
  const { homeCards } = await import('../src/web/cards.ts');
  const home = homeCards({ actor: { ...leader, level: 2 }, roles: leader.roles, level: 2, people, pools: capacity.pools, items, mine: [], today: '2027-03-04', permissions });
  assert.ok(!home.today.some((card) => card.primary?.kind === 'assign'));
  assert.ok(home.watch.some((card) => card.body?.includes('分配要 3 级，可以找 测试经理甲')));
  // 开发池的组长找开发经理
  assert.match(finder('开发'), /开发经理/);
  // 开发 3 加上开发组长角色（他不是任何池的组长）：没有组长待办
  const dev3 = person('开发 3');
  assert.deepEqual(todoRows({ roles: [...dev3.roles, '开发组长'], actor: { ...dev3, level: 4 }, pools: capacity.pools, items, finder })?.rows.filter((row) => row.assign) ?? [], []);
  // 角色上没有组长、但是某个池的组长的（W-03）：照样出
  const plain = rows({ ...leader, roles: ['测试'] });
  assert.deepEqual(plain.map((row) => row.title), three.map((row) => row.title));
});

test('F-43 / H-35 首页：待纳入（新人那一块、办理人那一行、纳入抽屉）', async (t) => {
  // 检视 R-13 改：办理人要有工号，D1 的组长、经理都配上工号（原来只配了三人，后面“多于 5 人”靠的是没工号的人）
  const { call, version } = await startAccounts(t, { data: 'd1', empNos: { ...leaderEmpNos, 开发组长甲: 'V401', 开发经理乙: 'V002', 测试经理甲: 'V301' } });
  // V601 加入，勾开发，选开发甲组
  const joined = await call('/join', ['V601', '新同事丙'], 'POST', { baseVersion: await version(), roles: ['开发'], pool: 'P-001' });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  const session = (await call('/session', 'V601')).body;
  // R-24 改：原断言下一行“你已加入看板：开发（2 级），等着纳入人力池。……”和第一句重复；原型 v11-join.html 的 joined、说明书 527 行只写“确认之前，你不占池，不算产能。”
  assert.deepEqual(newcomerBlock(session.intake, session), {
    title: '你还没分到开发甲组，开发组长甲（开发甲组组长）可以办理。', sub: '分到组以前，你不算进组里人手。' });
  // 开发组长甲首页：清单没收起时待纳入是第 5 项；收起以后单独一行
  const [pools, people] = await Promise.all([call('/pools', 'V401'), call('/people', 'V401')]);
  const intakes = (await call('/intake', 'V401')).body.intakes;
  const rows = intakeRows(intakes, pools.body.pools, people.body.people, people.body.people.find((row: any) => row.name === '开发组长甲').id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, '新同事丙新加入，还没分组');
  assert.match(rows[0].sub, /^他 \d\d:\d\d 自己加入，选了开发甲组。你是开发甲组的组长，由你办理；名单里能办理的人也都看得到，谁先办都行。$/);
  const ready = readinessView((await call('/readiness', 'V401')).body, { primary: false, pools: pools.body.pools, roster: people.body.people,
    me: people.body.people.find((row: any) => row.name === '开发组长甲').id })!;
  assert.ok(!ready.collapsed);
  const item = ready.groups.flatMap((group) => group.items).find((row) => row.key === 'intake')!;
  assert.equal(item.text, '新同事丙等着分到开发甲组（他自己选的）。你是开发甲组的组长，由你办理；名单里能办理的人也都看得到，谁先办都行。');
  // 测试经理甲（3 级，不是开发甲组的组长）看：组长能办理，他首页有这一条；你也能办理
  const other = readinessView((await call('/readiness', 'V301')).body, { primary: false, pools: pools.body.pools, roster: people.body.people, me: 'V301' })!;
  assert.ok(!other.collapsed);
  assert.equal(other.groups.flatMap((group) => group.items).find((row) => row.key === 'intake')!.text,
    '新同事丙等着分到开发甲组（他自己选的）。开发甲组的组长开发组长甲能办理，他首页有这一条；你也能办理。');
  // 纳入抽屉：头一句、预览“纳入以后”、回执
  const newcomer = people.body.people.find((row: any) => row.name === '新同事丙');
  const entry = intakes[0];
  assert.match(intakeLead({ ...newcomer, roles: ['开发'], level: 2 }, entry), /^V601 · 12 月 17 日|^.+ · \d+ 月 \d+ 日 \d\d:\d\d 自己加入 · 开发（2 级，已生效）。分组时定下他从哪天起、按多少比例算进哪个组。$/);
  const body = { name: newcomer.name, poolId: 'P-001', pct: 100, joinDate: null, reason: '' };
  const preview = await call(`/pool/people/${encodeURIComponent(newcomer.id)}?preview=true`, 'V401', 'PATCH', { baseVersion: await version(), ...body });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const pool = pools.body.pools.find((row: any) => row.id === 'P-001');
  const lines = intakePreview(preview.body, body, newcomer, pool, '2027-03-04');
  assert.equal(lines[0], '新同事丙 3 月 4 日起算进开发甲组，每天 1 人（100%）。');
  assert.ok(lines.includes('这一条从所有能办理的人那里消失。'));
  assert.ok(lines.includes('比例、进组日是系统默认，不是他填的；不对就在上面改。'));
  assert.match(lines[1], /^27\.\d\d 开发甲组还可安排 [\d.]+ → [\d.]+ 人；开发合计 [\d.]+ → [\d.]+ 人。$/);
  const done = await call(`/pool/people/${encodeURIComponent(newcomer.id)}`, 'V401', 'PATCH', { baseVersion: await version(), ...body });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.match(intakeReceipt(done.body, body, newcomer, pool, '2027-03-04'), /^已把新同事丙分到开发甲组：3 月 4 日起，可投入比例 100%。27\.\d\d 开发甲组还可安排 [\d.]+ → [\d.]+ 人。已通知新同事丙。$/);
  assert.equal(keepReceipt('新同事丙'), '已将新同事丙设为不分组：这一条待办结束了。以后要分组，去名单编辑他。');
  // 别人已经办了（409）
  // 1.1.0 页面复查改：照原型 v11-join.html 的 err 写上日子和比例、“这一条已经办完”
  const by = { byName: '开发组长甲', at: '2027-03-04T10:05:00+08:00', seq: 80 };
  const conflict = { status: 409, details: { conflicts: [{ ...by, field: 'poolId', after: 'P-001' }] } };
  assert.equal(intakeConflict(conflict, '新同事丙', pools.body.pools),
    '没保存上：你打开以后，开发组长甲 10:05 已经把新同事丙分到了开发甲组（3 月 4 日起，可投入比例 100%）。这一条已经办完，从你的待办里去掉了。');
  const set = { status: 409, details: { conflicts: [{ ...by, field: 'pct', after: 80 }, { ...by, field: 'poolId', after: 'P-001' }, { ...by, field: 'joinDate', after: '2027-03-08' }] } };
  assert.match(intakeConflict(set, '新同事丙', pools.body.pools)!, /分到了开发甲组（3 月 8 日起，可投入比例 80%）。/);
  assert.equal(intakeConflict({ status: 422 }, '新同事丙', pools.body.pools), undefined);
  // 纳入抽屉“所在池”旁边：选了池的、加入时已有池却选“不知道”的
  assert.equal(intakePoolHint(entry), '他加入时选的');
  assert.equal(intakePoolHint({ pool: null, noPoolsThen: false }), '他加入时选了“不知道”');
  // 选了池、池的组长办不了（从第 2 档起找）：“你在等着纳入{池}，{办理人}可以办理。”，办理人按 5.27 节块头的列人规则（5.25 节）
  await call('/session', ['V900', '管理员甲']);
  assert.equal((await call('/role-levels', 'V900', 'PUT', { baseVersion: await version(), roleLevels: { 测试组长: 2 }, reason: 'H-35' })).status, 200);
  assert.equal((await call('/join', ['V611', '新同事丁'], 'POST', { baseVersion: await version(), roles: ['测试'], pool: 'P-002' })).status, 200);
  const tested = (await call('/session', 'V611')).body;
  assert.equal(tested.intake.tier, 2);
  assert.equal(newcomerBlock(tested.intake, tested)!.title, `你还没分到测试，${tested.intake.handlers.slice(0, 2).map((row: any) => row.name).join('、')} 等 ${tested.intake.handlers.length} 人可以办理。`);
  assert.ok(tested.intake.handlers.length > 5, '多于 5 人列前 2 人加“等 N 人”');
  const few = { pool: { id: 'P-002', name: '测试' }, tier: 2, handlers: ['测试经理甲', 'SE 组长甲', '开发经理甲'].map((name) => ({ name })) };
  assert.equal(newcomerBlock(few, tested)!.title, '你还没分到测试，测试经理甲、SE 组长甲、开发经理甲可以办理。', '不超过 5 人全列');
});

test('F-43 / H-38 首页：还没有能办理的人', async (t) => {
  const { call, version } = await startAccounts(t, { data: 'empty', today });
  // ① 管理员甲还没登录过：V601 加入，没有能办理的人
  assert.equal((await call('/join', ['V601', '新同事丙'], 'POST', { baseVersion: await version(), roles: ['开发'] })).status, 200);
  const before = (await call('/session', 'V601')).body;
  assert.equal(newcomerBlock(before.intake, before)!.title, '你还没分到组。还没有能办理的人，管理员登录以后会看到。');
  // ② 管理员甲第一次登录：准备清单第 5 项有这一条
  await call('/session', ['V900', '管理员甲']);
  const ready = readinessView((await call('/readiness', 'V900')).body, { primary: true, pools: [] })!;
  assert.ok(!ready.collapsed);
  const item = ready.groups.flatMap((group) => group.items).find((row) => row.key === 'intake')!;
  assert.deepEqual([item.status, item.text, item.actions.map((action) => action.label)], ['todo', '新同事丙自己加入了，等着分组。还没有组，先建组再分组。', ['去名单']]);
  const after = (await call('/session', 'V601')).body;
  assert.equal(newcomerBlock(after.intake, after)!.title, '你还没分到组，管理员甲可以办理。');
  // ① 他加入那时一个池都没有：纳入抽屉写全句（5.25 节，GET /intake 的 noPoolsThen）
  const [entry] = (await call('/intake', 'V900')).body.intakes;
  assert.equal(intakePoolHint(entry), '他加入时选了“不知道”：那时还没有组可选。');
});

test('F-56 / C-23 全量测试那几天才标（页面）', async (t) => {
  const get = await d1(t);
  const calendar = await get('/calendar');
  const from = '2027-03-04';
  const to = '2027-04-13';
  const capacity = await get(`/capacity?from=${from}&to=${to}&level=person`);
  const days = new Workdays(calendar.config).between(from, to);
  const view = peopleView(capacity, undefined, [], '看这几天', '2027-03-04', undefined, days);
  const test = view.chart.find((row) => row.name === '测试')!;
  const marked = days.filter((_, i) => test.cells[i]?.mark);
  const flagged = capacity.days.filter((day: any) => Object.values(day.pools ?? {}).some((pool: any) => pool.unconfirmedFullTest)).map((day: any) => day.date);
  assert.ok(flagged.length > 0, 'D1 测试那组未确认，全量测试那几天带字段');
  assert.deepEqual(marked, flagged.filter((date: string) => days.includes(date)), '只标全量测试那几天');
  assert.ok(view.chart.filter((row) => row.name === '开发' || row.name === 'SE').every((row) => row.cells.every((cell) => !cell?.mark)), '开发、SE 不标');
  assert.match(view.unconfirmed, /测试的可安排人手、超出情况按未确认的全量测试人天算。$/);
  // 池表、首页卡
  const marks = view.table.flatMap((group) => group.pools).filter((row) => row.mark).map((row) => row.mark);
  assert.ok(marks.length > 0 && marks.every((mark) => mark === UNCONFIRMED));
  const home = await get('/capacity');
  const card = trainCard(home.windows[0], home.pools, home.overloads);
  assert.equal(card.columns[2].mark, home.windows[0].categories.测试.unconfirmedFullTest ? UNCONFIRMED : undefined);
  // 确认测试那组以后都不带，数不变
  const before = JSON.stringify(view.chart.map((row) => row.values));
  await get('/calendar/confirm', '开发经理乙', { baseVersion: (await get('/calendar')).dataVersion, year: 2027, group: 'test' });
  const confirmed = await get(`/capacity?from=${from}&to=${to}&level=person`);
  const after = peopleView(confirmed, undefined, [], '看这几天', '2027-03-04', undefined, days);
  assert.ok(after.chart.every((row) => row.cells.every((cell) => !cell?.mark)));
  assert.equal(after.unconfirmed, '');
  assert.equal(JSON.stringify(after.chart.map((row) => row.values)), before);
});

test('F-52 / H-31 准备清单的小字按导入、手工改的拼（D1）', async (t) => {
  const get = await d1(t);
  const three = await get('/readiness', '测试经理甲');
  const test = three.items.find((item: any) => item.key === 'test');
  assert.equal(sourceNote(test, 12), '现在每班全量测试 9 人天，是第 1 批导入的；开发修问题人天没指定。');
  const view = readinessView(three, { primary: true, pools: [] })!;
  assert.ok(!view.collapsed);
  assert.equal(view.count, '你能做的必要项还差 1 项');
  assert.deepEqual(view.groups.flatMap((group) => group.items).map((item) => item.key), ['capacity', 'test', 'leaders', 'intake']);
  assert.match(view.perm[0], /^发布计划要 4 级确认：开发经理、开发组长（名单里有 .+）。你现在 3 级。$/);
  // 单独改了一班的：列出那一格
  const one = { ...test, overrides: [{ train: '27.04', field: 'fullTestDays', name: '全量测试天数', kind: 'web', byName: '测试经理甲', at: '2026-12-16T10:00:00+08:00', value: 4 }] };
  // 检视 R-16 改：原来断言“现在27.04 ……”，把缺空格的错写法当成了对的；“现在”后面接数字要空一格（W-75，5.24 节的例“现在 11 班……”）
  // 2026-12-17 架构师定（5.24 节）：字段名和人名之间加逗号，原来断言连着写
  assert.equal(sourceNote(one, 12), '现在 27.04 的全量测试天数，测试经理甲 12 月 16 日改成了 4 天；开发修问题人天没指定。');
});

test('F-52 / H-31 R-01 准备清单第 2 项写改过的发布日，不写“没指定”（D1）', async (t) => {
  const get = await d1(t);
  const put = await get('/calendar/trains/27.04', '开发经理乙', { baseVersion: (await get('/calendar')).dataVersion, releaseDate: '2027-04-26', reason: '检视 R-01' }, 'PUT');
  assert.ok(!put.error, JSON.stringify(put.error));
  const plan = (await get('/readiness', '开发经理乙')).items.find((item: any) => item.key === 'plan');
  assert.deepEqual(plan.overrides.map(({ train, field, value }: any) => [train, field, value]), [['27.04', 'releaseDate', '2027-04-26']]);
  // 字段名和人名之间加逗号（5.24 节，2026-12-17 架构师定；原来断言连着写）
  assert.equal(sourceNote(plan, 12), '现在 11 班是内置默认；27.04 的发布日，开发经理乙 3 月 4 日改成了 4 月 26 日。');
  // 是否发车也取得到值
  await get('/calendar/trains/27.05', '开发经理乙', { baseVersion: (await get('/calendar')).dataVersion, depart: '否', reason: '检视 R-01' }, 'PUT');
  const again = (await get('/readiness', '开发经理乙')).items.find((item: any) => item.key === 'plan');
  assert.deepEqual(again.overrides.find(({ train }: any) => train === '27.05').value, false);
  assert.match(sourceNote(again, 12)!, /27\.05 的是否发车，开发经理乙 3 月 4 日改成了 不发车/);
});

test('F-52 / H-31 R-11 来源小字同一来源的并成一句，不逐班列（D1）', async (t) => {
  const get = await d1(t);
  await get('/calendar/trains/27.04', '测试经理甲', { baseVersion: (await get('/calendar')).dataVersion, fullTestPersonDays: 12, reason: '检视 R-11' }, 'PUT');
  const item = (await get('/readiness', '测试经理甲')).items.find((row: any) => row.key === 'test');
  // 字段名和人名之间加逗号（5.24 节，2026-12-17 架构师定；原来断言连着写）
  assert.equal(sourceNote(item, 12), '现在 11 班全量测试 9 人天，是第 1 批导入的；27.04 的全量测试人天，测试经理甲 3 月 4 日改成了 12 人天；开发修问题人天没指定。');
  // 日历参数页测试那张确认卡的来源小字：只有一班手工改的照准备清单写（2026-12-17 架构师定，原来写“27.04 的全量测试人天 12 人天（测试经理甲 3 月 4 日改）”）
  assert.equal(groupSummary(await get('/calendar'), 2027, 'test'),
    '11 班全量测试人天 9 人天（第 1 批导入）；27.04 的全量测试人天，测试经理甲 3 月 4 日改成了 12 人天；开发修问题没指定，不扣；其余是内置默认。');
  await get('/calendar/trains/27.04', '开发经理乙', { baseVersion: (await get('/calendar')).dataVersion, releaseDate: '2027-04-21', reason: '来源小字' }, 'PUT');
  assert.match(groupSummary(await get('/calendar'), 2027, 'plan'), /^27\.04 的发布日，开发经理乙 3 月 4 日改成了 4 月 21 日；/);
  // 同一批导入、各班值不一样的：不写值，只写几班、哪来的
  const rows = Array.from({ length: 12 }, (_, i) => ({ train: `27.${String(i + 1).padStart(2, '0')}`, field: 'fullTestPersonDays', name: '全量测试人天', kind: 'import', importId: 2, value: i + 1 }));
  assert.equal(sourceNote({ key: 'test', status: 'todo', overrides: rows }, 12), '现在每班的全量测试人天是第 2 批导入的；开发修问题人天没指定。');
});
