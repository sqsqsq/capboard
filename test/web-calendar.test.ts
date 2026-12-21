import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { auditHeader, auditTabs, batchSummary, changeParts, clientText, effectLine, historyItems, objectKind, whatLines, whoText } from '../src/web/audit-view.ts';
import {
  adjustCapacity, adjustHint, adjustReceipt, confirmAfterLines, previewConfirm, confirmCard, confirmConflictText, confirmDrawerText, confirmReceipt, daysText, endingBlock, lookbackLine, previewDates,
  previewCapacity, previewItems, saveConflictText, sourceLines, sourceText, trainValues, workDay,
} from '../src/web/calendar-view.ts';
import { Workdays } from '../src/core/calendar.ts';
import { heads } from '../src/web/roster-view.ts';
import { config } from './support/d1.ts';

/** D1（今天 3 月 4 日，选人模式）；网页的页面函数直接吃接口的返回。 */
async function d1(t: TestContext) {
  const clock = createClock(undefined, () => new Date('2027-03-04T02:00:00Z'));
  const store = await SQLiteStore.open(':memory:', clock);
  t.after(() => store.close());
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar: config, instance: '体验', logError: (_, error) => t.diagnostic(String(error)) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const api = `http://127.0.0.1:${address.port}/api/v1`;
  async function call(url: string, user?: string, method = 'GET', body?: object) {
    const response = await fetch(api + url, { method, body: body ? JSON.stringify({ baseVersion: await store.currentVersion(), ...body }) : undefined,
      headers: { ...(user ? { 'X-Capboard-User': encodeURIComponent(user) } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) } });
    return { status: response.status, body: await response.json() as any };
  }
  async function ok(url: string, user?: string, method = 'GET', body?: object) {
    const result = await call(url, user, method, body);
    assert.equal(result.status, 200, `${method} ${url} ${JSON.stringify(result.body.error)}`);
    return result.body;
  }
  return { call, ok, store };
}

const train = (calendar: any, id: string) => calendar.trains.find((row: any) => row.train === id);
const clockText = String.raw`\d\d:\d\d`;

test('F-56 / C-17 确认卡（页面）', async (t) => {
  const { ok } = await d1(t);
  const permissions = await ok('/permissions');
  let calendar = await ok('/calendar');
  // 4 级以上（开发经理乙 5 级）：两张卡都未确认，发布计划给主按钮
  const plan = confirmCard(calendar, 2027, 'plan', { level: 5, permissions });
  assert.deepEqual([plan.title, plan.need, plan.status, plan.by, plan.button], ['发布计划', '4 级确认', '未确认', undefined, { label: '确认 2027 年度发布计划', primary: true }]);
  assert.equal(plan.notes[0], '发布日、众测天数、云侧提前天数、是否发车。确认只是标记，记下谁、哪天、每一格的值，不改数。');
  // 3 级（测试经理甲）：测试那张给主按钮、写未确认的标记；发布计划那张没有按钮，写一句要几级
  const test3 = confirmCard(calendar, 2027, 'test', { level: 3, permissions });
  assert.deepEqual([test3.title, test3.need, test3.button], ['测试和修问题的人天', '3 级确认', { label: '确认 2027 年度测试和修问题的人天', primary: true }]);
  assert.ok(test3.notes.includes('没确认时照样按这些数算；班次、各组人手上用到它的可安排人手和超出情况，标“按未确认的全量测试人天算”。'));
  const plan3 = confirmCard(calendar, 2027, 'plan', { level: 3, permissions });
  assert.equal(plan3.button, undefined);
  assert.match(plan3.perm!, /^确认发布计划要 4 级：开发经理、开发组长（名单里有 .+）。你现在 3 级，这一组只能看。$/);
  // 2 级：卡上没有按钮、也不重复写，块头写一句（A-22）
  const plan2 = confirmCard(calendar, 2027, 'plan', { level: 2, permissions });
  assert.deepEqual([plan2.button, plan2.perm], [undefined, undefined]);
  // 收尾：块头统一用 roster-view.ts 的 heads.calendar（原 calendar-view.ts 的 pageNeedLine 重复，删了），断言的原文不变
  assert.match(heads.calendar(permissions, 2, false), /^改测试和修问题的人天要 3 级：SE 组长、测试经理、测试组长、开发经理、开发组长（名单里有 .+）；改发布计划要 4 级。你现在 2 级。$/);
  assert.equal(heads.calendar(permissions, 3, false), '');
  // 没选身份（选人模式）：按钮照样给，点了先选身份；回看时不给
  assert.ok(confirmCard(calendar, 2027, 'plan', { permissions }).button);
  assert.equal(confirmCard(calendar, 2027, 'plan', { level: 5, permissions, lookback: true }).button, undefined);
  // 确认抽屉的标题、lead、按钮
  const drawer = confirmDrawerText(calendar, 2027, 'test');
  // 1.1.0 页面复查改：按钮照原型 v11-calendar.html 写全“测试和修问题的人天”
  assert.deepEqual([drawer.title, drawer.button], ['确认 2027 年度的测试和修问题的人天', '确认 2027 年度测试和修问题的人天']);
  assert.equal(confirmDrawerText(calendar, 2027, 'plan').button, '确认 2027 年度发布计划');
  // 页面对照（12.5）改：测试那组的 lead、“确认以后”照原型 cft
  assert.equal(drawer.lead, '27.01～27.12。这一组 3 级就能确认，发布计划另由 4 级确认。确认就是说这些数对：各班 9 人天是第 1 批导入的，不对先去调整班次。');
  assert.equal(confirmDrawerText(calendar, 2027, 'plan').lead, '27.01～27.12，12 班。确认只是标记：记下你、今天、每一格现在的值，不改任何数。');
  assert.deepEqual(confirmAfterLines('test', '测试组长甲', '2027-03-04', ['27.01', '27.02'], 2027, '27.03').slice(0, 4), [
    '2027 年度的测试和修问题的人天标成已确认：测试组长甲，3 月 4 日。', '数都不变。27.03 起各班测试的可安排人手和超出的数，去掉“按未确认的全量测试人天算”。',
    '27.01、27.02 已经过去：确认记在今天，回看那几天照旧是未确认。', '确认不改分摊的结果，各组分到多少不变。']);
  assert.deepEqual(confirmAfterLines('plan', '开发经理乙', '2027-03-04', ['27.01', '27.02'], 2027).slice(0, 2),
    ['2027 年度的发布计划标成已确认：开发经理乙，3 月 4 日。', '班次的日子、可安排人手和超出的数都不变。']);
  // ① 开发经理乙确认发布计划：卡上“已确认 · 开发经理乙 3 月 4 日确认”，不再给按钮
  const confirmed = await ok('/calendar/confirm', '开发经理乙', 'POST', { year: 2027, group: 'plan' });
  assert.equal(confirmReceipt(confirmed.year, 'plan', confirmed.trains), '已确认 2027 年度的发布计划（27.01～27.12）。确认时的值都记下了，班次的日子和可安排人手没变。');
  calendar = await ok('/calendar');
  const done = confirmCard(calendar, 2027, 'plan', { level: 5, permissions });
  assert.deepEqual([`${done.status} · ${done.by}`, done.changed, done.button], ['已确认 · 开发经理乙 3 月 4 日确认', undefined, undefined]);
  // 确认以后再改：“确认后改过 1 格 →”，次按钮“重新确认”；那一格的来源写确认人和改的人（C-20 的页面部分）
  await ok('/calendar/trains/27.04', '开发经理甲', 'PUT', { releaseDate: '2027-04-22', reason: '验收 C-17 页面' });
  calendar = await ok('/calendar');
  const again = confirmCard(calendar, 2027, 'plan', { level: 5, permissions });
  assert.deepEqual([again.changed, again.button], ['确认后改过 1 格 →', { label: '重新确认', primary: false }]);
  const row = train(calendar, '27.04');
  assert.equal(sourceText('releaseDate', row.source.releaseDate, calendar, '27.04', trainValues(row).releaseDate), '开发经理乙 3 月 4 日确认后，开发经理甲 3 月 4 日改为 4 月 22 日');
  // 测试那张照旧未确认
  assert.equal(confirmCard(calendar, 2027, 'test', { level: 5, permissions }).status, '未确认');
});

test('F-56 / C-18 没确认上的写法（页面）', async (t) => {
  const { ok, call, store } = await d1(t);
  // 说明书 5.28 节的原例
  assert.equal(confirmConflictText([{ byName: '开发组长甲', at: '2027-03-04T10:42:00+08:00', train: '27.06', field: 'releaseDate', before: null, after: '2027-06-24' }]),
    '没确认上：你打开以后，开发组长甲 10:42 把 27.06 的发布日改成了 6 月 24 日。确认要记下你看过的值，下面已换成新值，看一遍再确认。');
  // 接口真返回的 409：测试经理甲打开确认测试那组的抽屉，开发经理乙这时改了 27.04 的全量测试人天
  const opened = await store.currentVersion();
  await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', { fullTestPersonDays: 12, reason: '验收 C-18 页面' });
  const conflict = await call('/calendar/confirm', '测试经理甲', 'POST', { year: 2027, group: 'test', baseVersion: opened });
  assert.equal(conflict.status, 409);
  assert.match(confirmConflictText(conflict.body.error.details.conflicts),
    new RegExp(`^没确认上：你打开以后，开发经理乙 ${clockText} 把 27\\.04 的全量测试人天改成了 12 人天。确认要记下你看过的值，下面已换成新值，看一遍再确认。$`));
  // 调整班次的 409（5.28 节的原例）：开发经理乙改了众测天数，测试组长甲改的全量测试天数还在
  const before = await store.currentVersion();
  const seen = trainValues(train(await ok('/calendar'), '27.04'));
  await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', { crowdDays: 3, reason: '验收 C-18 页面' });
  const saved = await call('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestDays: 4, reason: '验收 C-18 页面', baseVersion: before });
  assert.equal(saved.status, 409);
  // 众测天数原来没有覆盖值（409 的改前是空的），改前取打开时看到的 4 天
  assert.match(saveConflictText(saved.body.error.details.conflicts, '27.04', [{ field: 'fullTestDays', value: '4 天' }], seen),
    new RegExp(`^没保存上：你打开以后，开发经理乙 ${clockText} 把 27\\.04 的众测天数从 4 天改成了 3 天。下面已换成新值，你改的全量测试天数（4 天）还在。看一遍预览再保存。$`));
  // 同一格两边都改了：不写“还在”（那一格旁边另写“你填的是 ……”）
  assert.match(saveConflictText(saved.body.error.details.conflicts, '27.04', [{ field: 'crowdDays', value: '5 天' }]), /下面已换成新值。看一遍预览再保存。$/);
});

test('F-56 / C-13 各格的来源和日历来源块（页面）', async (t) => {
  const { ok } = await d1(t);
  await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', { releaseDate: '2027-04-22', reason: '验收 C-13 页面' });
  await ok('/calendar/trains/27.05', '测试经理甲', 'PUT', { fullTestDays: 4, reason: '验收 C-13 页面' });
  await ok('/calendar/trains/27.05', '测试经理甲', 'PUT', { fullTestDays: null, reason: '验收 C-13 页面' });
  const calendar = await ok('/calendar');
  const text = (id: string, field: string) => sourceText(field, train(calendar, id).source[field], calendar, id, trainValues(train(calendar, id))[field]);
  assert.equal(text('27.06', 'crowdDays'), '内置默认');
  assert.equal(text('27.06', 'fullTestPersonDays'), '第 1 批导入');
  assert.equal(text('27.04', 'releaseDate'), '开发经理乙 3 月 4 日改');
  assert.equal(text('27.05', 'fullTestDays'), '用默认值（测试经理甲 3 月 4 日清空）');
  assert.equal(text('27.06', 'devFixPersonDays'), '不扣');
  // 页面对照（12.5）：调整抽屉里的小字照原型——手工改过的接默认值，全量测试人天写现在怎么分摊，开发修问题没指定写“没指定，不扣”
  const hint = (id: string, field: string) => adjustHint(field, calendar, train(calendar, id), {
    shared: calendar.shared?.find((row: any) => row.train === id && row.category === '测试'), poolName: (pool) => ({ 'P-002': '测试' } as any)[pool] ?? pool });
  assert.equal(hint('27.04', 'releaseDate'), '开发经理乙 3 月 4 日改 · 默认 4 月 23 日');
  assert.equal(hint('27.06', 'crowdDays'), '内置默认');
  assert.equal(hint('27.06', 'devFixPersonDays'), '没指定，不扣');
  assert.match(hint('27.04', 'fullTestPersonDays'), /^第 1 批导入 · 现在都给测试。没手工指定的组，按承诺这一班、已确认排期的需求里已分配的相应任务的人天分；这些组的这种人天合计为零时，按这些组在那几天可投入的人手分。$/);
  const lines = sourceLines(calendar, '2027-03-04');
  assert.equal(lines.head, '程序内置的日历 · 2026 年 12 月 1 日～2027 年 12 月 31 日 · 节假日按 国办发明电〔2026〕10 号 · 起排日 2027 年 1 月 4 日');
  assert.equal(lines.defaults, '每月 25 日发布，遇周末、节假日提前 · 众测 4 天 · 云侧提前 4 天 · 全量测试 3 天、120 人天 · 开发修问题不扣 · 27.01 不发车');
  assert.equal(lines.imported, '第 1 批 · 3 月 3 日 18:30 · 初始导入 · 改了 12 班的班次参数');
  // 日历文件默认（C-15 的页面部分）
  const file = { ...calendar, calendarSource: { ...calendar.calendarSource, from: 'file' }, defaults: { ...calendar.defaults, from: 'file' } };
  assert.equal(sourceText('crowdDays', { kind: 'file' }, file, '27.06'), '日历文件默认');
  assert.match(sourceLines(file).head, /^运维配的日历文件 · /);
  assert.match(confirmDrawerText(file, 2027, 'test').lead, /默认值来自运维配的日历文件，不是程序内置的。$/);
  // 3 级打开调整班次抽屉：发布计划那组的组头（A-17）
  assert.match(heads.releasePlan(await ok('/permissions'), 3, false), /^发布计划要 4 级：开发经理、开发组长（名单里有 .+）。你现在 3 级，这几格只能看。$/);
});

test('F-57 / C-24 调整班次的预览和回执（页面）', async (t) => {
  const { ok } = await d1(t);
  const preview = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestDays: 4, reason: '验收 C-24 页面' });
  const dates = previewDates(preview);
  assert.deepEqual(dates.rows.map(({ name }) => name), ['云侧封版', '封版', '全量测试']);
  assert.deepEqual(dates.rows[2], { name: '全量测试', now: '4 月 14～16 日，3 天', after: '4 月 13～16 日，4 天' });
  assert.match(dates.unchanged, /^不变：众测 4 月 19 日起、发布日 4 月 23 日 周五/);
  const items = previewItems(preview, '27.04');
  // 补截图时照原型加 finishBy：做完下面小字“测试 1 测完”
  assert.deepEqual(items.rows.find(({ name }) => name === '大需求 A'), { name: '大需求 A', finish: '4 月 9 日', finishBy: '测试 1 测完', toSeal: '2 → 1 个工作日', forecast: '27.04，不变', moved: false });
  assert.deepEqual(items.notes, ['没有需求换班或延期。', '别的班次的需求不受影响。']);
  const saved = await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestDays: 4, reason: '验收 C-24 页面' });
  const receipt = adjustReceipt('27.04', { fullTestDays: 4, reason: '验收 C-24 页面' }, saved);
  assert.equal(receipt.text, '已把 27.04 的全量测试天数改为 4 天。');
  assert.equal(receipt.second, `真改了的：27.04 云侧封版 4 月 7 日 周三 → 4 月 6 日 周二，封版 4 月 13 日 周二 → 4 月 12 日 周一，全量测试改成 4 月 13～16 日。没有需求换班或延期。通知了 ${saved.notices.length} 人，每人一条。`);
  assert.equal(daysText(['2027-04-09', '2027-04-12', '2027-04-13', '2027-04-14']), '4 月 9 日、12～14 日');
  // 页面对照（12.5）：只连两天的拆开写，照原型“5 月 14、17、18 日”；落在周末的工作日写“（调休上班）”
  assert.equal(daysText(['2027-05-14', '2027-05-17', '2027-05-18']), '5 月 14、17、18 日');
  assert.equal(daysText(['2027-10-14', '2027-10-15', '2027-10-18']), '10 月 14、15、18 日');
  assert.equal(workDay('2027-05-08'), '5 月 8 日（调休上班）');
  assert.equal(workDay('2027-05-07'), '5 月 7 日');
});

test('R-03 调整班次预览：依据不完整的需求照 D-165 写“算不出”“至少”', async (t) => {
  // 原型 v11-calendar.html：“算不出 / 开发、测试还没分配（小字）｜算不出｜至少 27.03，不变”。
  // 补截图时改：原来断言做完写“算不出（开发、测试还没分配）”、离封版照样写“9 个工作日”；原型离封版一格也是“算不出”，“还没分配”是做完下面的小字
  const preview = { items: [{ name: '需求 C', finish: { now: '2027-03-15', after: '2027-03-15' }, toSeal: { now: 9, after: 9 }, forecast: { now: '27.03', after: '27.03' },
    incomplete: { now: true, after: true }, missing: ['开发', '测试'] }] };
  assert.deepEqual(previewItems(preview, '27.03').rows[0], { name: '需求 C', finish: '算不出', finishBy: '开发、测试还没分配', toSeal: '算不出', forecast: '至少 27.03，不变', moved: false });
  const none = { items: [{ ...preview.items[0], toSeal: { now: null, after: null }, forecast: { now: null, after: null } }] };
  assert.deepEqual(previewItems(none, '27.03').rows[0], { name: '需求 C', finish: '算不出', finishBy: '开发、测试还没分配', toSeal: '算不出', forecast: '还没排定，不变', moved: false });
  // 过了封版写“过 N 个工作日”（同需求详情）
  assert.equal(previewItems({ items: [{ ...preview.items[0], incomplete: {}, toSeal: { now: 1, after: -2 } }] }, '27.03').rows[0].toSeal, '1 个工作日 → 过 2 个工作日');
  // 接口：每条带 incomplete、missing；D1 承诺 27.04 的大需求 A 依据完整
  const { ok } = await d1(t);
  const real = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestDays: 4, reason: 'R-03' });
  const big = real.items.find(({ name }: any) => name === '大需求 A');
  assert.deepEqual([big.incomplete, big.missing], [{ now: false, after: false }, []]);
});

test('R-04 人力按池、按天写，单位是人', async (t) => {
  // 原型：“测试 4 月 9 日超载 0.25 人”“测试 4 月 12～14 日每天超载 1 人”；还剩写人，负的写超载，不写类别人天
  const impact = { trains: [{ train: '27.04', dev: { remaining: [196, 183.5], people: [9.5, 9.5] },
    pools: [{ pool: 'P-002', name: '测试', remaining: [76, 71], people: [2, -0.25] }, { pool: 'P-001', name: '开发甲组', remaining: [80, 70], people: [4, 4] }] }],
  newOverloads: [{ date: '2027-04-09', pool: 'P-002', poolName: '测试', shortage: 0.25 },
    ...['2027-04-12', '2027-04-13', '2027-04-14'].map((date) => ({ date, pool: 'P-002', poolName: '测试', shortage: 1 }))] };
  const { ok } = await d1(t);
  const workdays = new Workdays((await ok('/calendar')).config).days;
  assert.deepEqual(previewCapacity({ impact }, { workdays }), ['27.04 测试还可安排 2 人 → 超出 0.25 人', '测试 4 月 9 日超出 0.25 人的工作量', '测试 4 月 12～14 日每天超出 1 人的工作量']);
  // 4 月 9 日（周五）和 12 日（周一）中间只隔周末：超几人一样的并成一段
  assert.deepEqual(previewCapacity({ impact: { trains: [], newOverloads: ['2027-04-09', '2027-04-12'].map((date) => ({ date, pool: 'P-002', poolName: '测试', shortage: 1 })) } }, { workdays }),
    ['测试 4 月 9～12 日每天超出 1 人的工作量']);
  // 原来就超载、这次更多的写“超载 1 → 2 人”；个人超载写人名
  assert.deepEqual(previewCapacity({ impact: { trains: [], newOverloads: [{ date: '2027-04-14', pool: 'P-002', poolName: '测试', shortage: 2, was: 1 },
    { date: '2027-04-14', pool: 'P-002', person: 'T1', personName: '测试 1', shortage: 1 }] } }), ['测试 4 月 14 日超出 1 → 2 人的工作量', '测试 1 在 4 月 14 日超出 100%']);
  // 接口真返回的：没有“人天”
  const real = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestDays: 4, fullTestPersonDays: 150, reason: 'R-04' });
  const lines = previewCapacity(real, { workdays });
  assert.ok(lines.length > 0 && lines.every((line) => !line.includes('人天') && / 人(?:的工作量)?$/.test(line) || line.startsWith('另有')), JSON.stringify(lines));
});

test('F-57 / C-24 / W-31 调整班次预览（补截图）：人力块没超载也写、依据不完整的离封版算不出、做完小字、改动记录一句', async (t) => {
  // 原型 v11-calendar.html 的 pv、err、clear
  const { ok } = await d1(t);
  const row = train(await ok('/calendar'), '27.04');
  const body = { fullTestDays: 4, reason: '补截图' };
  const preview = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', body);
  // 服务端给这一班改前改后的分摊（单位人天）、每条需求最晚做完的那段
  assert.deepEqual(preview.shared.after.find((one: any) => one.category === '测试'),
    { category: '测试', budget: 9, days: 4, pools: [{ pool: 'P-002', name: '测试', personDays: 9 }, { pool: 'P-008', name: '测试二组', personDays: 0 }] });
  const rows = previewItems(preview, '27.04').rows;
  assert.deepEqual(rows.map(({ name, finish, finishBy, toSeal }) => [name, finish, finishBy, toSeal]),
    [['大需求 A', '4 月 9 日', '测试 1 测完', '2 → 1 个工作日'], ['需求 C', '算不出', '开发、测试还没分配', '算不出']]);
  assert.deepEqual(adjustCapacity(preview), ['全量测试 9 人天摊到 4 天：测试每天 3 → 2.25 人，没有超出。']);
  assert.deepEqual(previewConfirm(preview, '测试组长甲', '2027-03-04', body, row),
    ['2027 年度的测试和修问题的人天还没确认，保存以后照样未确认。', '这次改动进改动记录：全量测试天数 3 天（默认）→ 4 天，原因照你填的。']);
  // 只挪了日子（发布日提前）：“全量测试挪到 ……，测试每天 3 人”
  const moved = await ok('/calendar/trains/27.04?preview=true', '开发经理乙', 'PUT', { releaseDate: '2027-04-21', reason: '补截图' });
  assert.deepEqual(adjustCapacity(moved), ['全量测试挪到 4 月 12～14 日，测试每天 3 人，没有超出。']);
  // 加人天、有超载的不写“没有超载”；什么都没变的也写一句
  const more = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestPersonDays: 12, reason: '补截图' });
  assert.deepEqual(adjustCapacity(more), ['全量测试 9 → 12 人天摊到 3 天：测试每天 3 → 4 人。', '测试 4 月 14～16 日每天超出 1 人的工作量。']);
  assert.deepEqual(adjustCapacity({}), ['各组可安排人手不变，没有超出。']);
});

test('F-60 / C-25 日历快到头的页顶（页面）', () => {
  const calendar = { calendarSource: { range: { from: '2026-12-01', to: '2027-12-31' } }, endsInDays: 89 };
  const block = endingBlock(calendar)!;
  assert.equal(block.title, '日历快到头：只到 2027 年 12 月 31 日，还有 89 天');
  assert.equal(block.sent, '10 月 3 日进入最后 90 天时，已经提醒过 4 级的人和管理员，各一条，只提醒这一次；重启看板不会再提醒。');
  assert.equal(endingBlock({ ...calendar, endsInDays: 90 }), undefined, '正好差 90 天不写');
  assert.equal(endingBlock({ calendarSource: { range: { to: '2028-12-31' } }, endsInDays: 453 }), undefined, '换了日历文件以后不再提示');
});

test('F-56 / C-26 回看的页顶（页面）', () => {
  assert.equal(lookbackLine('2027-03-03'), '你在回看 3 月 3 日。下面是那天的日历、来源和确认状态，那天以后的改动和确认都不算进来。回看时不能改。');
});

test('F-58 / H-52 各级看到的页签和块头', () => {
  const names = (level: number, unified: boolean) => auditTabs(level, unified).map(([, name]) => name);
  assert.deepEqual(names(2, true), ['全部', '班次', '需求', '人员和请假', '组', '保存的结果', '导入']);
  assert.deepEqual(names(3, true), names(2, true));
  assert.deepEqual(names(5, true), [...names(2, true), '加入申请'], '5 级多一个“加入申请”');
  assert.deepEqual(names(5, false), names(2, true), '选人模式没有加入申请');
  assert.equal(auditHeader(2, true), '你现在 2 级：请假只写“不在”，请假说明 3 级以上才看得到；加入申请的记录只有管理员（5 级）看得到，这里不列。');
  assert.equal(auditHeader(0, true), '你现在 0 级：请假只写“不在”，请假说明 3 级以上才看得到；加入申请的记录只有管理员（5 级）看得到，这里不列。');
  assert.equal(auditHeader(3, true), '你现在 3 级：加入申请的记录只有管理员（5 级）看得到，这里不列。', '3、4 级去掉请假那半句');
  assert.equal(auditHeader(4, true), '你现在 4 级：加入申请的记录只有管理员（5 级）看得到，这里不列。');
  assert.equal(auditHeader(5, true), undefined);
  assert.equal(auditHeader(2, false), '你现在 2 级：请假只写“不在”，请假说明 3 级以上才看得到。', '选人模式去掉后半句');
  assert.equal(auditHeader(3, false), undefined);
});

test('F-58 / H-50 / R-10 改动记录一行的写法（页面）', async (t) => {
  const { ok } = await d1(t);
  await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestDays: 4, reason: '验收 H-50 页面' });
  const audit = await ok('/audit', '开发经理乙');
  const [latest] = audit.rows;
  assert.equal(whoText(latest), '测试组长甲（3 级）');
  assert.deepEqual(changeParts(latest.changes[0]), { label: '全量测试天数', before: '没指定（按默认 3 天）', after: '4 天', text: '没指定（按默认 3 天）→ 4 天' });
  // P6 对照：改全量测试天数没挪需求，带来的也不空；看详情“在哪改的”推出页面。
  // R-10：原来的断言把“27.04 测试还剩 x → y 人天”当对的；检视定班次写入的带来的写日子怎么变和需求影响（原型 v11-changes.html，5.29 节），不写类别人天
  assert.equal(effectLine(latest), '带来的：27.04 封版 4 月 13 日 → 4 月 12 日，云侧封版 4 月 7 日 → 4 月 6 日', JSON.stringify(latest.effect));
  assert.equal(clientText(latest), '日历参数 › 27.04 › 调整');
  const web = { client: 'web', importId: null, target: { name: '开发 3' } };
  assert.equal(clientText({ ...web, kind: 'person.upsert' }), '名单 › 开发 3 › 编辑', '原型 one 的写法');
  assert.equal(clientText({ ...web, kind: 'person.upsert', reason: '批了加入申请 V601' }), '网页', '批加入申请写的人员记录推不出页面');
  assert.equal(clientText({ ...web, kind: 'pool.upsert', created: true }), '各组设置 › 建组');
  assert.equal(clientText({ ...web, kind: 'assign.remaining' }), '网页');
  assert.equal(clientText({ ...web, kind: 'person.upsert', client: 'cli' }), 'CLI');
  assert.equal(clientText({ ...web, kind: 'person.upsert', importId: 2 }), '导入');
  const batch = audit.rows.find((row: any) => row.kind === 'import');
  assert.match(batchSummary(batch), /^新建 \d+ 条需求/);
  // 导入批次逐条看：新建的需求写一句概括，对象下写编号，池名不套两层
  const big = batch.entries.find((row: any) => row.target.name === '大需求 A');
  assert.equal(objectKind(big, true), `需求 · ${big.target.id}`);
  assert.equal(objectKind(big), '需求');
  const [line] = whatLines(big);
  assert.match(line, /^新建：承诺 27\.04；总工作量 48 人天；开发（开发甲组）：3 人 · 100% · 33 人天；测试：1 人 · 100% · 15 人天；配合测试（开发甲组）：3 人 · 100%$/);
  const intent = whatLines(batch.entries.find((row: any) => row.target.name === '15 人天的新事务'))[0];
  assert.match(intent, /^新建：等确认排期；总工作量 18 人天；开发（待确认）：3 人 · 100% · 15 人天 · 等分配；/);
  assert.ok(!JSON.stringify(batch).includes('（开发（'), '不写“开发（开发（待确认））”');
  // 班次的历史：导入那一批逐条列；确认那条只写这一班
  await ok('/calendar/confirm', '开发经理乙', 'POST', { year: 2027, group: 'plan' });
  const history = historyItems(await ok('/audit?target=train:27.04'));
  assert.equal(whatLines(history[0], 'train:27.04')[0], '确认 2027 年度的发布计划。记下 27.04：发布日 2027-04-23；众测天数 4 天；云侧提前天数 4 天；是否发车 是'
    .replace('2027-04-23', '4 月 23 日'));
  assert.deepEqual(history.map((row) => row.kind), ['train.confirm', 'train.param', 'train.param']);
});
