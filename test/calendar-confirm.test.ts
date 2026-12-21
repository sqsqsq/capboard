import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { CalendarConfig } from '../src/core/calendar.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { dailyTasks } from '../src/server/daily-tasks.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { createNotifier } from '../src/server/providers.ts';
import { createViewReader } from '../src/server/views.ts';
import { adjustHint, adjustReceipt, confirmAfterLines, confirmCard, confirmConflictText, confirmDrawerText, confirmWaiting, previewConfirm, previewDates, previewItems,
  shareCell, sourceText, threshold, trainValues } from '../src/web/calendar-view.ts';
import { readinessView } from '../src/web/home-view.ts';
import { heads, peopleQuery } from '../src/web/roster-view.ts';
import { config } from './support/d1.ts';

/** 发布包里没有源码，源码检查跳过。 */
const page = join(process.cwd(), 'src', 'web', 'calendar-page.tsx');
const marker = '（按未确认的全量测试人天算）';
const fileCalendar = (fullTestDays: number, extra: Partial<CalendarConfig['defaults']> = {}): CalendarConfig =>
  ({ ...config, from: 'file', defaults: { ...config.defaults, fullTestDays, ...extra } });

/** 选人模式的实例：demo 为真灌 D1（今天 3 月 4 日）；setToday 换今天。restart 换日历配置重开一个服务（同一个库）。 */
async function start(t: TestContext, { demo = true, date = '2027-03-04', calendar = config } = {}) {
  let today = date;
  const clock = createClock(undefined, () => new Date(`${today}T02:00:00Z`));
  const store = await SQLiteStore.open(':memory:', clock);
  t.after(() => store.close());
  if (demo) {
    const { entries, batch, supplement } = await demoData(config);
    await store.resetDemo(entries, batch, supplement);
  }
  async function serve(calendar: CalendarConfig) {
    const server = createApplication({ store, clock, calendar, instance: '体验', logError: (_, error) => t.diagnostic(String(error)) });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const stop = async () => { if (!server.listening) return; server.close(); server.closeAllConnections(); await once(server, 'close'); };
    t.after(stop);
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
    return { call, ok, stop };
  }
  const first = await serve(calendar);
  return { ...first, store, clock, serve, setToday: (value: string) => { today = value; } };
}

const train = (body: any, id: string) => body.trains.find((row: any) => row.train === id);
const confirmation = (body: any, year: number, group: string) => body.confirmations.find((row: any) => row.year === year && row.group === group);
const confirm = (group: 'plan' | 'test', extra: object = {}) => ({ year: 2027, group, ...extra });
const strip = (body: unknown) => JSON.parse(JSON.stringify(body, (key, value) =>
  ['unconfirmedFullTest', 'dataVersion', 'asOf', 'version', 'lastWriteAt'].includes(key) ? undefined : value));

test('F-56 / C-13 各种来源', async (t) => {
  const { ok } = await start(t);
  await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', { releaseDate: '2027-04-22', reason: '验收 C-13' });
  await ok('/calendar/trains/27.05', '测试经理甲', 'PUT', { fullTestDays: 4, reason: '验收 C-13' });
  await ok('/calendar/trains/27.05', '测试经理甲', 'PUT', { fullTestDays: null, reason: '验收 C-13' });
  const body = await ok('/calendar');
  // 没覆盖的：内置默认
  assert.deepEqual(train(body, '27.06').source.crowdDays, { kind: 'builtin' });
  // 导入的：第 1 批导入，带写入人和时间；原有的 sources 照旧
  const imported = train(body, '27.06').source.fullTestPersonDays;
  assert.deepEqual([imported.kind, imported.importId, imported.importRow, imported.at], ['import', 1, '班次参数!7', '2027-03-03T18:30:00+08:00']);
  assert.ok(imported.by && imported.byName && imported.seq);
  assert.deepEqual(train(body, '27.06').sources.fullTestPersonDays, { seq: imported.seq, importId: 1, importRow: '班次参数!7' });
  // 网页改的：{人} 3 月 4 日改
  const manual = train(body, '27.04').source.releaseDate;
  assert.deepEqual([manual.kind, manual.by, manual.byName, manual.at.slice(0, 10), manual.importId], ['manual', '姓名:开发经理乙', '开发经理乙', '2027-03-04', undefined]);
  // 清空了的：用默认值（{人} 3 月 4 日清空）
  const cleared = train(body, '27.05').source.fullTestDays;
  assert.deepEqual([cleared.kind, cleared.cleared.by, cleared.cleared.byName, cleared.cleared.at.slice(0, 10), cleared.seq], ['builtin', '姓名:测试经理甲', '测试经理甲', '2027-03-04', undefined]);
  assert.equal(train(body, '27.05').params.fullTestDays, 3);
  // 开发修问题没覆盖：没有值（网页写“没指定，不扣”）
  assert.deepEqual([train(body, '27.06').source.devFixPersonDays, train(body, '27.06').params.devFixPersonDays], [{ kind: 'builtin' }, undefined]);
  // 顶层：日历来源、默认值、最近一次正式导入、确认状态、离日历最后一天
  assert.deepEqual(body.calendarSource, { from: 'builtin', range: config.range, scheduleFrom: config.scheduleFrom, basis: config.source });
  assert.deepEqual([body.defaults.from, body.defaults.fullTestDays, body.defaults.fullTestPersonDays, body.defaults.devFixPersonDays, body.defaults.noDepartTrains],
    ['builtin', 3, 120, null, ['27.01']]);
  assert.deepEqual([body.lastImport.id, body.lastImport.at, body.lastImport.trainParams.length], [1, '2027-03-03T18:30:00+08:00', 12]);
  assert.ok(body.lastImport.byName && body.lastImport.trainParams[0].fields.includes('fullTestPersonDays'));
  assert.deepEqual(body.confirmations, [{ year: 2027, group: 'plan', status: '未确认' }, { year: 2027, group: 'test', status: '未确认' }]);
  assert.equal(body.endsInDays, 302);
});

test('F-56 / C-15 日历文件的默认值', async (t) => {
  const { ok } = await start(t, { demo: false, date: '2026-12-17', calendar: fileCalendar(3, { fullTestPersonDays: 30 }) });
  const body = await ok('/calendar');
  assert.equal(body.calendarSource.from, 'file');
  assert.equal(body.defaults.from, 'file');
  for (const row of body.trains) {
    for (const field of ['releaseDate', 'crowdDays', 'fullTestDays', 'fullTestPersonDays']) assert.deepEqual(row.source[field], { kind: 'file' }, `${row.train} ${field}`);
    assert.deepEqual([row.source.devFixPersonDays, row.params.devFixPersonDays, row.params.fullTestPersonDays], [{ kind: 'file' }, undefined, 30]);
  }
  assert.deepEqual([body.lastImport, body.endsInDays], [null, 379]);
});

test('F-56 / C-17 确认发布计划', async (t) => {
  const { ok, call, store } = await start(t);
  const people = (await ok('/people')).people.map(({ id }: any) => id);
  const inbox = async () => (await Promise.all(people.map((id: string) => store.listNotifications(id)))).flat().length;
  const notices = await inbox();
  const numbers = async () => strip([await ok('/capacity?from=2027-03-04&to=2027-12-31'), (await ok('/calendar')).trains.map(({ source, ...row }: any) => row)]);
  const before = await numbers();
  const version = await store.currentVersion();
  const preview = await ok('/calendar/confirm?preview=true', '开发经理乙', 'POST', confirm('plan'));
  assert.equal(await store.currentVersion(), version);
  assert.deepEqual(Object.keys(preview.values), ['27.01', '27.02', '27.03', '27.04', '27.05', '27.06', '27.07', '27.08', '27.09', '27.10', '27.11', '27.12']);
  for (const cells of Object.values(preview.values) as any[]) assert.deepEqual(Object.keys(cells), ['releaseDate', 'crowdDays', 'cloudAheadDays', 'depart']);
  assert.deepEqual(preview.values['27.01'].depart, { value: '否', from: 'builtin' });
  assert.deepEqual(preview.values['27.04'], { releaseDate: { value: '2027-04-23', from: 'builtin' }, crowdDays: { value: 4, from: 'builtin' },
    cloudAheadDays: { value: 4, from: 'builtin' }, depart: { value: '是', from: 'builtin' } });
  await ok('/calendar/confirm', '开发经理乙', 'POST', confirm('plan'));
  const written = (await store.listEntries()).at(-1)!;
  assert.deepEqual([written.kind, written.target, written.payload.group, written.by], ['train.confirm', { type: 'calendar-year', id: '2027' }, 'plan', '姓名:开发经理乙']);
  assert.deepEqual(written.payload.values, preview.values);
  const plan = confirmation(await ok('/calendar'), 2027, 'plan');
  assert.deepEqual([plan.status, plan.byName, plan.at.slice(0, 10), plan.changedCount, plan.defaultsChanged], ['已确认', '开发经理乙', '2027-03-04', 0, []]);
  // 日子、还剩不变；确认不发通知
  assert.deepEqual(await numbers(), before);
  assert.equal(await inbox(), notices);
  // ② 3 级确认发布计划
  const denied = await call('/calendar/confirm', '测试经理甲', 'POST', confirm('plan'));
  assert.equal(denied.status, 403);
  assert.match(denied.body.error.message, /确认发布计划要 4 级/);
});

test('F-56 / C-18 打开以后被改过', async (t) => {
  const { ok, call, store } = await start(t);
  const opened = await store.currentVersion();
  await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', { fullTestPersonDays: 12, reason: '验收 C-18' });
  const conflict = await call('/calendar/confirm', '测试经理甲', 'POST', confirm('test', { baseVersion: opened }));
  assert.equal(conflict.status, 409);
  const [row, ...rest] = conflict.body.error.details.conflicts;
  assert.deepEqual(rest, []);
  // 第 6 组起 409 的改前改后统一取改动记录的重放（tasks 6.2），人天按接口的单位写 9 → 12（原为库里存的 900 → 1200）
  assert.deepEqual([row.by, row.byName, row.train, row.field, row.before, row.after, row.at.slice(0, 10), row.seq, row.kind],
    ['姓名:开发经理乙', '开发经理乙', '27.04', 'fullTestPersonDays', 9, 12, '2027-03-04', opened + 1, 'train.param']);
  assert.equal(row.text, '全量测试人天：9 人天 → 12 人天');
  assert.match(conflict.body.error.message, /^没确认上：你打开以后，开发经理乙 改过 27.04 的全量测试人天/);
  assert.ok(!(await store.listEntries()).some((entry) => entry.kind === 'train.confirm'));
  // 看一遍再点
  await ok('/calendar/confirm', '测试经理甲', 'POST', confirm('test'));
  assert.equal(confirmation(await ok('/calendar'), 2027, 'test').status, '已确认');
  // 另做一次：打开以后别人只改了发布日（另一组），确认测试那组直接成功；发布计划那组照样冲突
  const reopened = await store.currentVersion();
  await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', { releaseDate: '2027-04-22', reason: '验收 C-18' });
  await ok('/calendar/confirm', '测试经理甲', 'POST', confirm('test', { baseVersion: reopened }));
  const plan = await call('/calendar/confirm', '开发经理乙', 'POST', confirm('plan', { baseVersion: reopened }));
  assert.deepEqual([plan.status, plan.body.error.details.conflicts.map(({ field }: any) => field)], [409, ['releaseDate']]);
});

test('F-56 / C-19 只确认了一组', async (t) => {
  const { ok } = await start(t);
  // 准备清单（第 5 组补）：D1 下 5 级看全部 6 项，第 1、4、5、6 项打勾，第 2、3 项没做（说明书 5.11 节“D1 下各角色的首页”表下）
  const statuses = async () => (await ok('/readiness', '开发经理乙')).items.map(({ status }: any) => status);
  assert.deepEqual(await statuses(), ['done', 'todo', 'todo', 'done', 'done', 'done']);
  await ok('/calendar/confirm', '开发经理乙', 'POST', confirm('plan'));
  const body = await ok('/calendar');
  assert.deepEqual([confirmation(body, 2027, 'plan').status, confirmation(body, 2027, 'test').status], ['已确认', '未确认']);
  assert.deepEqual(await statuses(), ['done', 'done', 'todo', 'done', 'done', 'done'], '准备清单少一项没做');
  assert.equal((await ok('/readiness', '开发经理乙')).requiredTodo, 1);
  const capacity = await ok('/capacity?from=2027-03-15&to=2027-03-19');
  assert.equal(capacity.categories.测试.unconfirmedFullTest, true);
});

test('F-56 / C-20 确认以后再改', async (t) => {
  const { ok, store } = await start(t);
  await ok('/calendar/confirm', '测试经理甲', 'POST', confirm('test'));
  const confirmerInbox = (await store.listNotifications('姓名:测试经理甲')).length;
  const preview = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestDays: 4, reason: '验收 C-20' });
  assert.deepEqual(preview.confirmation.map(({ year, group, status, byName }: any) => [year, group, status, byName]), [[2027, 'test', '已确认', '测试经理甲']]);
  // 测试缺口：页面“确认和记录”那句用接口真返回的预览拼，断言原文（5.28 节）
  // 补截图时照原型 v11-calendar.html 的 pv 改：“这次改动进改动记录”另起一句写改了什么（原来夹在确认那句里）
  const row = (await ok('/calendar')).trains.find((one: any) => one.train === '27.04');
  assert.deepEqual(previewConfirm(preview, '测试组长甲', '2027-03-04', { fullTestDays: 4, reason: '验收 C-20' }, row), [
    '2027 年度的测试和修问题的人天已确认：保存以后不撤销确认，这一格写“测试经理甲 3 月 4 日确认后，测试组长甲 3 月 4 日改为 4 天”，不通知确认人。',
    '这次改动进改动记录：全量测试天数 3 天（默认）→ 4 天，原因照你填的。']);
  await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestDays: 4, reason: '验收 C-20' });
  let body = await ok('/calendar');
  let test = confirmation(body, 2027, 'test');
  assert.deepEqual([test.status, test.byName, test.changedCount, test.defaultsChanged], ['已确认', '测试经理甲', 1, []]);
  const source = train(body, '27.04').source.fullTestDays;
  assert.deepEqual([source.kind, source.byName, source.afterConfirm, source.at.slice(0, 10)], ['manual', '测试组长甲', true, '2027-03-04']);
  assert.equal(train(body, '27.04').params.fullTestDays, 4);
  // 确认人不因为确认、别人再改收到通知
  assert.equal((await store.listNotifications('姓名:测试经理甲')).length, confirmerInbox);
  // 改回 3 以后仍是“确认后改过 1 格”
  await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestDays: 3, reason: '验收 C-20' });
  body = await ok('/calendar');
  test = confirmation(body, 2027, 'test');
  assert.deepEqual([test.status, test.changedCount, train(body, '27.04').source.fullTestDays.afterConfirm], ['已确认', 1, true]);
  assert.equal(train(body, '27.05').source.fullTestDays.afterConfirm, undefined);
});

test('F-56 / C-21 换了日历文件', async (t) => {
  const { ok, store, stop, serve } = await start(t, { demo: false, date: '2026-12-17', calendar: fileCalendar(3) });
  await store.appendEntries([{ at: '2026-12-17T09:00:00+08:00', by: '系统:建库', byName: '建库', roles: [], client: 'web', baseVersion: 0,
    kind: 'person.upsert', target: { type: 'person', id: '测试经理丙' },
    payload: { id: [null, '测试经理丙'], name: [null, '测试经理丙'], pool: [null, '不占池'], roles: [null, ['测试经理']] } }]);
  await ok('/calendar/confirm', '测试经理丙', 'POST', confirm('test'));
  // 换一份全量测试默认 4 天的日历文件，重启
  await stop();
  const restarted = await serve(fileCalendar(4));
  const body = await restarted.ok('/calendar');
  const test = confirmation(body, 2027, 'test');
  assert.deepEqual([test.status, test.byName, test.changedCount], ['已确认', '测试经理丙', 0]);
  assert.equal(test.defaultsChanged.length, 12);
  assert.deepEqual(test.defaultsChanged[0], { train: '27.01', field: 'fullTestDays', before: 3, beforeFrom: 'file', after: 4, from: 'file' });
  assert.ok(test.defaultsChanged.every(({ field, before, after }: any) => field === 'fullTestDays' && before === 3 && after === 4));
  assert.deepEqual(train(body, '27.04').source.fullTestDays, { kind: 'file' });
});

test('F-56 / C-26 回看确认以前', async (t) => {
  const { ok, setToday } = await start(t);
  await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', { releaseDate: '2027-04-22', reason: '验收 C-26' });
  await ok('/calendar/confirm', '开发经理乙', 'POST', confirm('plan'));
  setToday('2027-03-05');
  const past = await ok('/calendar?asOf=2027-03-03');
  assert.equal(confirmation(past, 2027, 'plan').status, '未确认');
  assert.deepEqual(train(past, '27.04').source.releaseDate, { kind: 'builtin' });
  assert.equal(train(past, '27.06').source.fullTestPersonDays.kind, 'import');
  assert.equal(past.endsInDays, 303);
  const now = await ok('/calendar');
  assert.deepEqual([confirmation(now, 2027, 'plan').status, train(now, '27.04').source.releaseDate.kind], ['已确认', 'manual']);
});

test('F-56 / C-23 全量测试那几天才标', async (t) => {
  const { ok, store } = await start(t);
  const range = '/capacity?from=2027-03-04&to=2027-04-30';
  const share = (day: any, pool: string) => (day.sources?.[pool] ?? []).some(({ id, amount }: any) => /-全量测试$/.test(id) && amount > 0);
  let capacity = await ok(range);
  const pools = new Map(capacity.pools.map((pool: any) => [pool.id, pool.category]));
  let marked = 0;
  for (const day of capacity.days) for (const [pool, row] of Object.entries(day.pools) as [string, any][]) {
    // 只有那几天分到全量测试人天的测试池带字段，别的日子、别的池不带（不写 false）
    assert.equal(Object.hasOwn(row, 'unconfirmedFullTest'), share(day, pool), `${day.date} ${pool}`);
    if (row.unconfirmedFullTest) { assert.equal(pools.get(pool), '测试'); marked++; }
  }
  assert.ok(marked > 0);
  const day = (date: string) => capacity.days.find((row: any) => row.date === date);
  assert.equal(day('2027-03-16').pools['P-002'].unconfirmedFullTest, true);
  assert.equal(Object.hasOwn(day('2027-03-15').pools['P-002'], 'unconfirmedFullTest'), false);
  assert.equal(capacity.categories.测试.unconfirmedFullTest, true);
  assert.equal(Object.hasOwn(capacity.categories.开发, 'unconfirmedFullTest'), false);
  assert.equal(capacity.poolTotals['P-002'].unconfirmedFullTest, true);
  assert.equal(Object.hasOwn(capacity.poolTotals['P-001'], 'unconfirmedFullTest'), false);
  const window = capacity.windows.find((row: any) => row.days.includes('2027-03-16'));
  assert.deepEqual([window.categories.测试.unconfirmedFullTest, window.pools['P-002'].unconfirmedFullTest, Object.hasOwn(window.categories.开发, 'unconfirmedFullTest')],
    [true, true, false]);
  const overview = await ok('/overview');
  const card = overview.trains.find((row: any) => row.train === window.train).capacity;
  assert.deepEqual([card.test.unconfirmedFullTest, card.pools.find(({ id }: any) => id === 'P-002').unconfirmedFullTest, Object.hasOwn(card.dev, 'unconfirmedFullTest')],
    [true, true, false]);
  const load = await ok('/capacity/load?from=2027-03-15&to=2027-03-19');
  assert.deepEqual([load.pools.find(({ id }: any) => id === 'P-002').unconfirmedFullTest, Object.hasOwn(load.pools.find(({ id }: any) => id === 'P-001'), 'unconfirmedFullTest')],
    [true, false]);
  // 3 级把 27.03 的全量测试人天调大：全量测试那几天测试池新超载，超载和通知标题都带标记
  await ok('/calendar/trains/27.03', '测试经理甲', 'PUT', { fullTestPersonDays: 60, reason: '验收 C-23' });
  capacity = await ok(range);
  const overload = capacity.overloads.find((row: any) => row.date === '2027-03-16' && row.pool === 'P-002' && !row.person);
  assert.equal(overload?.unconfirmedFullTest, true);
  assert.ok(capacity.overloads.every((row: any) => Object.hasOwn(row, 'unconfirmedFullTest') === (!row.person && share(day(row.date) ?? capacity.days.find((d: any) => d.date === row.date), row.pool))));
  const loaded = await ok('/capacity/load?from=2027-03-15&to=2027-03-19');
  assert.ok(loaded.overloads.some((row: any) => row.pool === 'P-002' && row.unconfirmedFullTest));
  const titles = (await store.listNotifications('姓名:测试组长甲')).filter(({ kind }) => kind === 'overload').map(({ title }) => title);
  // 检视 R-17 改：标题里的日子原来是 ISO 写法（“2027-03-16”），现在写全（“3 月 16 日”）
  assert.ok(titles.some((title) => title.includes('3 月 16 日') && title.endsWith(marker)), titles.join('\n'));
  assert.ok(titles.every((title) => !title.includes('3 月 15 日') || !title.endsWith(marker)));
  // 确认以后标去掉，字段也不带了，数不变
  const before = await Promise.all([range, '/overview', '/capacity/load?from=2027-03-15&to=2027-03-19'].map((path) => ok(path)));
  await ok('/calendar/confirm', '测试经理甲', 'POST', confirm('test'));
  const after = await Promise.all([range, '/overview', '/capacity/load?from=2027-03-15&to=2027-03-19'].map((path) => ok(path)));
  assert.ok(!JSON.stringify(after).includes('unconfirmedFullTest'));
  assert.deepEqual(strip(after), strip(before));
});

test('F-55 / A-17 3 级改测试字段，发布计划和备注 403', async (t) => {
  const { ok, call, store } = await start(t);
  await ok('/calendar/trains/27.04', '测试经理甲', 'PUT', { fullTestDays: 4, reason: '验收 A-17' });
  const written = (await store.listEntries()).at(-1)!;
  assert.deepEqual([written.kind, written.payload.fullTestDays, written.payload.defaults], ['train.param', [null, 4], { fullTestDays: { value: 3, from: 'builtin' } }]);
  for (const body of [{ releaseDate: '2027-04-22' }, { note: '备注' }]) {
    const denied = await call('/calendar/trains/27.04', '测试经理甲', 'PUT', { ...body, reason: '验收 A-17' });
    assert.equal(denied.status, 403, JSON.stringify(body));
    assert.match(denied.body.error.message, /要 4 级.*你现在 3 级/);
  }
});

test('F-57 / C-22 清空发布日', async (t) => {
  const { ok, store } = await start(t);
  await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', { releaseDate: '2027-04-21', reason: '验收 C-22' });
  const version = await store.currentVersion();
  const preview = await ok('/calendar/trains/27.04?preview=true', '开发经理乙', 'PUT', { releaseDate: null, reason: '验收 C-22' });
  assert.equal(await store.currentVersion(), version);
  // 发布日和由它推出的众测、全量测试、封版、云侧封版（还有云侧众测、云侧发布）每一处都列（7.2 节）
  assert.deepEqual(preview.dates.map(({ name }: any) => name), ['云侧封版', '封版', '全量测试', '众测', '发布日', '云侧众测', '云侧发布']);
  assert.deepEqual(preview.unchanged, []);
  const byField = Object.fromEntries(preview.dates.map((row: any) => [row.field, [row.now, row.after]]));
  assert.deepEqual(byField.release, ['2027-04-21', '2027-04-23']);
  assert.deepEqual(byField.seal, [preview.oldTrain.seal, preview.train.seal]);
  assert.deepEqual(byField.fullTestDays, [preview.oldTrain.fullTestDays, preview.train.fullTestDays]);
  // 承诺 27.04 的需求逐条写离封版、预计
  assert.ok(preview.items.length);
  for (const item of preview.items) assert.ok(item.id && item.name && 'now' in item.toSeal && 'after' in item.forecast, JSON.stringify(item));
  const big = preview.items.find(({ name }: any) => name === '大需求 A');
  assert.deepEqual([big.toSeal.now, big.toSeal.after, big.forecast.now, big.forecast.after], [0, 2, '27.04', '27.04']);
  assert.deepEqual(preview.confirmation, [{ year: 2027, group: 'plan', status: '未确认' }]);
  await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', { releaseDate: null, reason: '验收 C-22' });
  const source = train(await ok('/calendar'), '27.04').source.releaseDate;
  assert.deepEqual([source.kind, source.cleared.byName, source.cleared.at.slice(0, 10)], ['builtin', '开发经理乙', '2027-03-04']);
});

test('F-57 / C-24 全量测试天数改成 4 的预览', async (t) => {
  const { ok, store } = await start(t);
  const version = await store.currentVersion();
  const preview = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestDays: 4, reason: '验收 C-24' });
  assert.equal(await store.currentVersion(), version);
  // 会变的日子：封版、云侧封版、全量测试，各写现在和改后（W-48）
  assert.deepEqual(preview.dates.map(({ name }: any) => name), ['云侧封版', '封版', '全量测试']);
  assert.deepEqual(preview.unchanged.map(({ name }: any) => name), ['众测', '发布日', '云侧众测', '云侧发布']);
  const [cloud, seal, full] = preview.dates;
  assert.deepEqual([cloud.now, cloud.after, seal.now, seal.after], [preview.oldTrain.cloudSeal, preview.train.cloudSeal, preview.oldTrain.seal, preview.train.seal]);
  assert.ok(seal.after < seal.now && cloud.after < cloud.now);
  assert.deepEqual([full.now.length, full.after.length, full.after.slice(1)], [3, 4, full.now]);
  // 承诺 27.04 的需求：做完、离封版、预计各写现在和改后（W-49）；封版提前一天，离封版少一天
  const big = preview.items.find(({ name }: any) => name === '大需求 A');
  assert.ok(big.finish.now && big.finish.now === big.finish.after);
  assert.equal(big.toSeal.after, big.toSeal.now - 1);
  assert.deepEqual(preview.confirmation, [{ year: 2027, group: 'test', status: '未确认' }]);
  // 通知块按人列（第 6 组补，D-177）：每人一条，写收件人、种类、标题；保存返回同一个列表（回执“通知了 N 人，每人一条”）。
  // 第 7 组补：这次写入发“班次的日子变了”，承诺 27.04 的需求的提出人、已确认承接的负责人、开发经理，改的人不收
  assert.deepEqual(preview.notices.filter(({ kinds }: any) => kinds.includes('train-dates')).map(({ to }: any) => to.name).sort(),
    ['SE 1', '产品甲', '开发 1', '开发经理乙', '开发经理甲', '测试 1'].sort());
  assert.ok(Array.isArray(preview.notices));
  for (const notice of preview.notices) {
    assert.deepEqual(Object.keys(notice).sort(), ['body', 'kinds', 'link', 'title', 'to']);
    assert.ok(notice.to.id && notice.to.name && notice.kinds.length && notice.title && notice.body.includes(notice.title), JSON.stringify(notice));
  }
  assert.equal(new Set(preview.notices.map(({ to }: any) => to.id)).size, preview.notices.length, '每人一条');
  const saved = await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestDays: 4, reason: '验收 C-24' });
  assert.deepEqual(saved.notices, preview.notices);
  assert.deepEqual((await store.listEntries()).at(-1)!.payload.defaults, { fullTestDays: { value: 3, from: 'builtin' } });
});

test('F-57 / H-46 预览和实际发的一致', async (t) => {
  const { ok, store } = await start(t);
  const people = ((await ok('/people')).people as { id: string }[]).map(({ id }) => id);
  const inbox = async () => new Map(await Promise.all(people.map(async (id) => [id, await store.listNotifications(id)] as const)));
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  // 改全量测试天数；再把全量测试人天调大，让测试池那几天新超载（超载通知给池的组长）
  const counts: number[] = [];
  for (const change of [{ fullTestDays: 4 }, { fullTestPersonDays: 400 }]) {
    const before = await inbox();
    const preview = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { ...change, reason: '验收 H-46' });
    assert.deepEqual(await inbox(), before, '预览不发');
    const saved = await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { ...change, reason: '验收 H-46' });
    // 预览、保存返回的、通知表里实际写的，逐人逐条相同
    assert.deepEqual(saved.notices, preview.notices);
    const after = await inbox();
    const written = people.flatMap((id) => after.get(id)!.slice(0, after.get(id)!.length - before.get(id)!.length)
      .map(({ kind, title, body, link }) => ({ id, kind, title, body, link })));
    assert.deepEqual(written.sort(byId),
      preview.notices.map(({ to, kinds, title, body, link }: any) => ({ id: to.id, kind: kinds[0], title, body, link })).sort(byId));
    counts.push(preview.notices.length);
  }
  assert.ok(counts[1] > 0, '调大人天以后有超载通知');
  assert.ok((await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestPersonDays: 800, reason: '验收 H-46' }))
    .notices.some(({ to, kinds }: any) => to.name === '测试组长甲' && kinds.includes('overload')), '改的人照收超载');
});

test('F-59 / H-46 改全量测试天数、备注、人天、停发', async (t) => {
  const { ok, store } = await start(t);
  const dates = (notices: any[]) => notices.filter(({ kinds }) => kinds.includes('train-dates'));
  const line = (notice: any) => notice.body.split('\n').find((text: string) => text.includes('的日子变了'));
  // ① 测试组长甲把 27.04 的全量测试天数 3 → 4：承诺 27.04 的大需求 A、需求 C 的提出人、已确认承接的负责人、开发经理各一条
  const preview = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestDays: 4, reason: '验收 H-46' });
  const saved = await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestDays: 4, reason: '验收 H-46' });
  assert.deepEqual(saved.notices, preview.notices, '预览的通知块和保存以后的一致');
  const sent = dates(saved.notices);
  assert.deepEqual(sent.map(({ to }: any) => to.name).sort(), ['SE 1', '产品甲', '开发 1', '开发经理乙', '开发经理甲', '测试 1'].sort());
  assert.equal(new Set(saved.notices.map(({ to }: any) => to.id)).size, saved.notices.length, '每人一条');
  const byName = (name: string) => sent.find(({ to }: any) => to.name === name);
  // 检视 R-07 改：原来断言链接是“/#trains?train=27.04”，网页没有这个路由，点开落到首页；改成人力页那一班、封版那天（D-179 ④）
  assert.deepEqual([byName('开发 1').kinds[0], byName('开发 1').title, byName('开发 1').link],
    ['train-dates', '27.04 的日子变了：封版提前到 4 月 12 日', '/#people?train=27.04&day=2027-04-12']);
  assert.equal(line(byName('开发 1')), '27.04 的日子变了：封版提前到 4 月 12 日，云侧封版提前到 4 月 6 日，全量测试改为 4 月 13 日～4 月 16 日。相关的需求：大需求 A');
  assert.match(line(byName('产品甲')), /。相关的需求：大需求 A、需求 C$/);
  assert.match(line(byName('开发经理甲')), /。相关的需求：大需求 A、需求 C$/);
  assert.match(line(byName('SE 1')), /。相关的需求：需求 C$/);
  // 改的人不收这一种
  assert.ok(!saved.notices.some(({ to, kinds }: any) => to.name === '测试组长甲' && kinds.includes('train-dates')));
  // 写进通知表的和返回的一样
  const stored = await store.listNotifications('姓名:开发 1');
  assert.deepEqual([stored[0].kind, stored[0].title, stored[0].link], ['train-dates', byName('开发 1').title, '/#people?train=27.04&day=2027-04-12']);
  // ② 开发经理甲只改 27.04 的备注：不发
  assert.deepEqual(dates((await ok('/calendar/trains/27.04', '开发经理甲', 'PUT', { note: '备注', reason: '验收 H-46' })).notices), []);
  // ③ 测试组长甲只改 27.04 的全量测试人天：不发这一种
  assert.deepEqual(dates((await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestPersonDays: 12, reason: '验收 H-46' })).notices), []);
  // ④ 开发经理甲把 27.05 标成不发车：只有开发经理乙收到（开发经理甲是改的人）
  const stop = dates((await ok('/calendar/trains/27.05', '开发经理甲', 'PUT', { depart: '否', reason: '验收 H-46' })).notices);
  assert.deepEqual(stop.map(({ to, title, body }: any) => [to.name, title, body]), [['开发经理乙', '27.05 的日子变了：停发', '27.05 的日子变了：停发']]);
});

test('F-59 / H-46 R-07 / D-179 ④ “日子变了”的链接落到人力页那一班那一天', async (t) => {
  const { ok } = await start(t);
  const saved = await ok('/calendar/trains/27.06', '开发经理乙', 'PUT', { releaseDate: '2027-06-18', reason: '检视 R-07' });
  const train = (await ok('/calendar')).trains.find((row: any) => row.train === '27.06');
  const notice = saved.notices.find(({ kinds }: any) => kinds.includes('train-dates'));
  assert.ok(notice, JSON.stringify(saved.notices));
  // 网页怎么认这条链接：hash 的“?”前是路由，“/”前是页面；人力页的 train、day 照 peopleQuery 取（index.tsx 的 switch）
  const [route, search] = notice.link.replace(/^\/#/, '').split('?');
  const [page, tab] = route.split('/');
  assert.deepEqual([page, tab, peopleQuery(search)], ['people', undefined, { train: '27.06', pool: undefined, focus: undefined, person: undefined, date: train.seal }]);
  const web = join(process.cwd(), 'src', 'web', 'index.tsx');
  if (existsSync(web)) assert.match(readFileSync(web, 'utf8'), /case 'people':[\s\S]*?<V2Capacity env=\{env\} \{\.\.\.peopleQuery\(search\)\}\/>/, '人力页按 peopleQuery 选班、选日子');
  // 停发的班没有封版日：取原来的封版日
  const before = (await ok('/calendar')).trains.find((row: any) => row.train === '27.05');
  const stop = (await ok('/calendar/trains/27.05', '开发经理乙', 'PUT', { depart: '否', reason: '检视 R-07' })).notices
    .find(({ kinds }: any) => kinds.includes('train-dates'));
  assert.equal(stop.link, `/#people?train=27.05&day=${before.seal}`);
});

test('F-59 / H-46 R-18 存着旧的“版本经理”的人按开发经理收“日子变了”', async (t) => {
  const { ok, store } = await start(t);
  // 造数据：库里开发经理甲的角色存的是旧的“版本经理”（D-172：按开发经理算）
  await store.appendEntries([{ at: '2027-03-04T09:40:00+08:00', by: '姓名:开发经理乙', byName: '开发经理乙', roles: ['开发经理', '管理员'], level: 5,
    client: 'web', reason: '造数据 R-18', baseVersion: await store.currentVersion(), kind: 'person.upsert', target: { type: 'person', id: '姓名:开发经理甲' },
    payload: { roles: [['开发经理'], ['版本经理']] } }]);
  assert.deepEqual((await store.listEntries()).at(-1)!.payload.roles, [['开发经理'], ['版本经理']]);
  const saved = await ok('/calendar/trains/27.05', '开发经理乙', 'PUT', { depart: '否', reason: '检视 R-18' });
  assert.deepEqual(saved.notices.filter(({ kinds }: any) => kinds.includes('train-dates')).map(({ to }: any) => to.name), ['开发经理甲']);
});

test('F-57 / C-24 调整班次看预览不要求先填原因，保存时照旧必填', async (t) => {
  const { call, ok, store } = await start(t);
  const before = await store.currentVersion();
  // 2026-12-17 架构师定（5.23 节“原因”一行）：所有写操作的预览都不校验原因
  const preview = await ok('/calendar/trains/27.04?preview=true', '测试组长甲', 'PUT', { fullTestDays: 4 });
  assert.ok(preview.notices.length > 0 && preview.dates, '没填原因也给出预览');
  assert.equal(await store.currentVersion(), before, '预览不写');
  const saved = await call('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestDays: 4 });
  assert.deepEqual([saved.status, saved.body.error?.message], [422, '原因必填，请补充原因']);
  assert.equal(await store.currentVersion(), before);
  // 别的写路由一样：删请假（原因必填）的预览不要原因，保存要
  const { id } = await ok('/pool/leaves', '开发经理乙', 'POST', { person: '开发 1', from: '2027-03-22', to: '2027-03-23' });
  await ok(`/pool/leaves/${encodeURIComponent(id)}?preview=true`, '开发经理乙', 'DELETE', {});
  const removed = await call(`/pool/leaves/${encodeURIComponent(id)}`, '开发经理乙', 'DELETE', {});
  assert.deepEqual([removed.status, removed.body.error?.message], [422, '原因必填，请补充原因']);
  // 页面：调整班次抽屉的“看预览”不先拦原因，只有保存时拦
  if (existsSync(page)) assert.match(readFileSync(page, 'utf8'), /if \(save && !reason\.trim\(\)\) \{ setError\('原因必填，请补充原因'\); return; \}/);
});

test('F-59 / H-47 身兼几职只收一条', async (t) => {
  const { ok, store } = await start(t);
  // 造数据：产品甲当测试池（P-002）的组长，大需求 A 的测试那段改成整池承接（负责人取池的组长 = 产品甲）；开发 1 只负责开发那几段
  const common = { at: '2027-03-04T09:40:00+08:00', by: '姓名:开发经理乙', byName: '开发经理乙', roles: ['开发经理', '管理员'], level: 5 as const,
    client: 'web' as const, reason: '造数据 H-47' };
  await store.appendEntries([
    { ...common, baseVersion: 73, kind: 'pool.upsert', target: { type: 'pool', id: 'P-002' }, payload: { leader: ['姓名:测试组长甲', '姓名:产品甲'] } },
    { ...common, baseVersion: 74, kind: 'assign.save', target: { type: 'item', id: 'SW-0001' }, payload: { assignments: [{ id: 'SW-0001-2', owner: ['姓名:测试 1', null] }] } },
  ]);
  // 一次写入：27.04 的日子变（封版提前 5 个工作日）、大需求 A 换班、测试池新超载
  const saved = await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestDays: 8, fullTestPersonDays: 400, reason: '验收 H-47' });
  const mine = saved.notices.filter(({ to }: any) => to.name === '产品甲');
  assert.equal(mine.length, 1, '产品甲只收一条');
  const [notice] = mine;
  const lines = notice.body.split('\n');
  // 标题取新的预计延期（D-179 补定 ⑤），正文逐行列全部（新的预计延期、超载、日子变了、预计换班）
  // 2026-12-17 架构师定（5.10 节的例“大需求 A 预计改上 27.05”）：新的预计延期换了预计班次的，标题写“{需求} 预计改上 {班}”，不写种类名“预计延期”；
  // 和预计换班那一行同一句，并成一行，种类记 delay（原来断言标题“大需求 A 预计延期”、种类另有 train-changed）
  assert.deepEqual([notice.kinds[0], notice.title.startsWith('大需求 A 预计赶不上：承诺 27.04，预计 27.05'), notice.link], ['delay', true, '/#items/SW-0001']);
  assert.deepEqual([...notice.kinds].sort(), ['delay', 'overload', 'train-dates'].sort());
  assert.ok(lines.includes(notice.title), '标题那一种也在正文里');
  assert.equal(lines.filter((line: string) => line.startsWith('大需求 A 预计')).length, 1, '预计改上只列一行');
  // 检视 R-17 改：超载那一行原来断言“测试超载 ”开头（后面接 ISO 日子），现在日子写全：“测试 4 月 13 日超载：……”
  for (const pattern of [/^测试 \d+ 月 \d+ 日超出 [\d.]+ 人的工作量：/, /^27\.04 的日子变了：/, /^大需求 A 预计赶不上：/]) {
    assert.equal(lines.filter((line: string) => pattern.test(line)).length > 0, true, `${pattern} ${notice.body}`);
  }
  const dates = lines.filter((line: string) => line.startsWith('27.04 的日子变了'));
  assert.equal(dates.length, 1);
  assert.equal((dates[0].match(/大需求 A/g) ?? []).length, 1, '提出人又是负责人：大需求 A 只列一次');
  // 只负责承接、不是提出人的开发 1 也收到“日子变了”
  const dev = saved.notices.find(({ to }: any) => to.name === '开发 1');
  assert.ok(dev?.kinds.includes('train-dates') && /27\.04 的日子变了：.*相关的需求：大需求 A/.test(dev.body), JSON.stringify(dev));
});

test('F-60 / C-25 90 天的边界', async (t) => {
  const { ok, store, clock, setToday, stop, serve } = await start(t);
  const people = (await ok('/people')).people as { id: string; level: number }[];
  // 检视补（测试缺口 C-25）：预期收件人写死 D1 的人（2.3 节默认对应表：开发经理、开发组长 4 级，管理员 5 级），不取被测的 /permissions
  const levels: Record<number, string[]> = {
    4: ['姓名:开发经理甲', '姓名:开发组长甲', '姓名:组长乙', '姓名:接入组长甲'],
    5: ['姓名:开发经理乙'],
  };
  const endings = async () => (await Promise.all(people.map(async ({ id }) => (await store.listNotifications(id))
    .filter(({ kind }) => kind === 'calendar-ending').map((row) => ({ ...row, toId: id }))))).flat();
  // 定时任务的“当天跑过了”记号照 serve 的做法存在文件里（ops/commands.ts 的 daily-tasks.date）
  const dir = await mkdtemp(join(tmpdir(), 'capboard-c25-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dateFile = join(dir, 'daily-tasks.date');
  const runner = (calendar: CalendarConfig) => dailyTasks(clock, createViewReader(store, calendar, clock), createNotifier(store, clock),
    () => {}, () => existsSync(dateFile) ? readFileSync(dateFile, 'utf8').trim() : '', (date) => writeFileSync(dateFile, date), undefined, store);
  const daily = runner(config);
  setToday('2027-10-02');
  await daily(true);
  assert.deepEqual(await endings(), [], '10 月 2 日正好差 90 天，不发');
  setToday('2027-10-03');
  await daily(true);
  const sent = await endings();
  assert.deepEqual(sent.filter(({ title }) => title === '日历只剩 90 天：准备 2028 年的发布计划').map(({ toId }) => toId).sort(), [...levels[4]].sort());
  assert.deepEqual(sent.filter(({ title }) => title === '日历只剩 90 天：请运维换日历文件').map(({ toId }) => toId).sort(), [...levels[5]].sort());
  assert.equal(sent.length, levels[4].length + levels[5].length);
  assert.ok(sent.every(({ link }) => link === '/#settings/calendar?ends=2027-12-31'));
  assert.match(sent.find(({ toId }) => toId === levels[4][0])!.body, /^日历到 2027 年 12 月 31 日。定 2028 年哪几班不发车/);
  assert.equal((await ok('/calendar')).endsInDays, 89);
  // 10 月 3 日重启：停服务、重开，新的定时任务读记号文件，不再发；记号文件丢了，按通知表去重，也不再发
  await stop();
  await serve(config);
  await runner(config)(true);
  assert.equal((await endings()).length, sent.length);
  rmSync(dateFile);
  await runner(config)(true);
  assert.equal(readFileSync(dateFile, 'utf8'), '2027-10-03', '记号丢了的重跑了一遍，只是没再发');
  // 10 月 4 日也不再发
  setToday('2027-10-04');
  await daily(true);
  assert.equal((await endings()).length, sent.length);
  // 换一份到 2028 年底的日历文件：不再提示
  const longer: CalendarConfig = { ...config, from: 'file', range: { from: config.range.from, to: '2028-12-31' }, trainYears: [2027, 2028] };
  setToday('2027-10-05');
  await runner(longer)(true);
  assert.equal((await endings()).length, sent.length);
  await stop();
  assert.equal((await (await serve(longer)).ok('/calendar')).endsInDays, 453);
});

// ---- 检视补的页面断言（R 表“测试的缺口”）：页面上的字由 calendar-view.ts、roster-view.ts 拼，这里接接口真返回的数 ----

test('F-56 / C-21 换了日历文件（页面）：卡上写默认值变了的格子，给“重新确认”次按钮', async (t) => {
  const { ok, store, stop, serve } = await start(t, { demo: false, date: '2026-12-17', calendar: fileCalendar(3) });
  await store.appendEntries([{ at: '2026-12-17T09:00:00+08:00', by: '系统:建库', byName: '建库', roles: [], client: 'web', baseVersion: 0,
    kind: 'person.upsert', target: { type: 'person', id: '测试经理丙' },
    payload: { id: [null, '测试经理丙'], name: [null, '测试经理丙'], pool: [null, '不占池'], roles: [null, ['测试经理']] } }]);
  await ok('/calendar/confirm', '测试经理丙', 'POST', confirm('test'));
  await stop();
  const calendar = await (await serve(fileCalendar(4))).ok('/calendar');
  const card = confirmCard(calendar, 2027, 'test', { level: 3 });
  assert.deepEqual([card.status, card.changed, card.button], ['已确认', undefined, { label: '重新确认', primary: false }], '默认值变了不算“确认后改过 N 格”');
  assert.equal(card.defaultsChanged.length, 12);
  assert.equal(card.defaultsChanged[0], '27.01 的全量测试天数：确认时 3 天，现在 4 天（日历文件）');
});

test('F-57 / C-22 清空发布日（页面）：预览“没有需求换班或延期。”，来源和回执', async (t) => {
  const { ok } = await start(t);
  await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', { releaseDate: '2027-04-21', reason: '验收 C-22 页面' });
  const preview = await ok('/calendar/trains/27.04?preview=true', '开发经理乙', 'PUT', { releaseDate: null, reason: '验收 C-22 页面' });
  assert.deepEqual(previewDates(preview).rows.map(({ name }) => name), ['云侧封版', '封版', '全量测试', '众测', '发布日', '云侧众测', '云侧发布']);
  assert.equal(previewItems(preview, '27.04').notes[0], '没有需求换班或延期。');
  const body = { releaseDate: null, reason: '验收 C-22 页面' };
  const saved = await ok('/calendar/trains/27.04', '开发经理乙', 'PUT', body);
  const calendar = await ok('/calendar');
  const row = train(calendar, '27.04');
  assert.equal(sourceText('releaseDate', row.source.releaseDate, calendar, '27.04', trainValues(row).releaseDate), '用默认值（开发经理乙 3 月 4 日清空）');
  assert.match(adjustReceipt('27.04', body, saved, calendar.defaults).text, /^已清空 27\.04 的发布日，用默认值 4 月 23 日/);
});

test('F-55 / A-17 3 级打开调整班次（页面）：发布计划那组和备注只读，组头下写原因', async (t) => {
  const { ok } = await start(t);
  const [calendar, permissions] = await Promise.all([ok('/calendar'), ok('/permissions')]);
  assert.equal(threshold(permissions, 'plan'), 4);
  assert.match(heads.releasePlan(permissions, 3, false), /^发布计划要 4 级：开发经理、开发组长（名单里有 .+）。你现在 3 级，这几格只能看。$/);
  assert.equal(heads.testDays(permissions, 3, false), '', '测试那组 3 级能改，不写原因');
  // 备注和发布计划那组一起按 4 级只读（calendar-page.tsx 的 field('note', canPlan)）；没人写过的备注不写来源
  assert.equal(adjustHint('note', calendar, train(calendar, '27.04')), '');
  if (existsSync(page)) {
    const drawer = readFileSync(page, 'utf8').split('function AdjustDrawer(')[1];
    assert.match(drawer, /\{head\('plan'\)\}\s*\{!canPlan && permissions && <div class="ro-why">\{heads\.releasePlan\(/);
    assert.match(drawer, /\{field\('note', canPlan\)\}/);
  }
});

// ---- Codex 验收返修（2026-12-17 架构师定，说明书 5.24、5.28 节）----

/** 日历配到 2028 年底：2027、2028 两个年度都涉及。 */
const twoYears: CalendarConfig = { ...config, range: { from: config.range.from, to: '2028-12-31' }, trainYears: [2027, 2028] };

test('F-56 / C-19 / Codex-5 跨年度确认取还没确认这一组的第一个年度', async (t) => {
  const { ok } = await start(t, { calendar: twoYears });
  const pools = (await ok('/pools')).pools;
  const view = async () => {
    const data = await ok('/readiness', '开发经理乙');
    const items = readinessView(data, { primary: false, pools })!.groups[0].items;
    return Object.fromEntries(['plan', 'test'].map((key) => {
      const item = items.find((one) => one.key === key)!;
      return [key, { title: item.title, year: item.actions[0].year, note: item.note ?? '' }];
    }));
  };
  const after = async (group: 'plan' | 'test', year: number) => {
    const calendar = await ok('/calendar');
    return confirmAfterLines(group, '你', '2027-03-04', [], year, undefined, confirmWaiting(calendar, group, '2027-03-04', year)).at(-1);
  };
  // 两年都没确认：标题、按钮都取 2027，小字末尾说还要确认 2028
  let now = await view();
  assert.deepEqual([now.plan.title, now.plan.year, now.test.title, now.test.year],
    ['确认 2027 年度的发布计划', 2027, '确认 2027 年度的测试和修问题的人天', 2027]);
  assert.ok(now.plan.note.endsWith('确认完还要确认 2028 年度。'), now.plan.note);
  assert.ok(now.test.note.endsWith('确认完还要确认 2028 年度。'), now.test.note);
  // 中文句子之间不空格（截图时看到“没指定。 确认完……”）
  for (const note of [now.plan.note, now.test.note]) assert.doesNotMatch(note, /。 /, note);
  assert.equal(await after('plan', 2027), '准备清单这一项还要等 2028 年度确认。');

  // 一种顺序：先确认 2027 发布计划，清单第 2 项打开 2028，不再提别的年度
  await ok('/calendar/confirm', '开发经理乙', 'POST', { year: 2027, group: 'plan' });
  now = await view();
  assert.deepEqual([now.plan.title, now.plan.year], ['确认 2028 年度的发布计划', 2028]);
  assert.ok(!now.plan.note.includes('确认完还要确认'), now.plan.note);
  assert.equal(confirmDrawerText(await ok('/calendar'), 2028, 'plan').button, '确认 2028 年度发布计划');
  assert.equal(await after('plan', 2028), '准备清单这一项打勾，管理员那里也打勾。');
  // 第 3 项照旧 2027，还要确认 2028
  assert.deepEqual([now.test.title, now.test.year], ['确认 2027 年度的测试和修问题的人天', 2027]);
  assert.ok(now.test.note.endsWith('确认完还要确认 2028 年度。'), now.test.note);
  assert.equal(await after('test', 2027), '准备清单这一项还要等 2028 年度确认。');

  // 另一种顺序：先确认 2028 测试那组，清单第 3 项打开 2027
  await ok('/calendar/confirm', '测试经理甲', 'POST', { year: 2028, group: 'test' });
  now = await view();
  assert.deepEqual([now.test.title, now.test.year], ['确认 2027 年度的测试和修问题的人天', 2027]);
  assert.ok(!now.test.note.includes('确认完还要确认'), now.test.note);
  assert.equal(confirmDrawerText(await ok('/calendar'), 2027, 'test').button, '确认 2027 年度测试和修问题的人天');
  assert.equal(await after('test', 2027), '准备清单这一项打勾，管理员那里也打勾。');
});

test('F-56 / C-18 / Codex-6 确认抽屉列分摊，冲突时标出变了的分摊', async (t) => {
  const { ok, call, store } = await start(t);
  const pools = (await ok('/pools')).pools;
  const poolName = (id: string) => pools.find((pool: any) => pool.id === id)?.name ?? id;
  const cells = (calendar: any, id: string) => ['fullTestPersonDays', 'devFixPersonDays'].map((field) => shareCell(calendar, train(calendar, id), field, poolName));
  // 没指定的写“分摊：自动”；开发修问题人天没指定、不扣，不出分摊行（f25eaa1 架构师定，原来断言也写“分摊：自动”）
  const opened = await store.currentVersion();
  const before = await ok('/calendar');
  assert.deepEqual(cells(before, '27.04').map(({ lines }) => lines), [['分摊：自动'], []]);
  // 打开以后，测试组长甲只改池间分摊，总人天不变
  const total = train(before, '27.04').params.fullTestPersonDays;
  await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestShares: { 'P-002': 7, 'P-008': 5 }, reason: '验收 Codex-6' });
  const conflict = await call('/calendar/confirm', '测试经理甲', 'POST', confirm('test', { baseVersion: opened }));
  assert.equal(conflict.status, 409);
  const conflicts = conflict.body.error.details.conflicts;
  // 冲突刷新后：变了的分摊格子标出来，写新的分摊和谁哪天指定的
  const latest = await ok('/calendar');
  assert.equal(train(latest, '27.04').params.fullTestPersonDays, total, '总人天没变');
  const changed = conflicts.map((row: any) => `${row.train}:${row.field}`);
  const [full, dev] = cells(latest, '27.04');
  // 7 + 5 比总数多：分摊行后面标出来（f25eaa1 架构师定，7.16 节；原来断言只写分摊）；开发修问题没指定，不出分摊行（原来断言写“分摊：自动”）
  assert.deepEqual([full.key, full.lines, full.set, changed.includes(`27.04:${full.key}`)],
    ['fullTestShares', [`分摊：${poolName('P-002')} 7、测试二组 5，比填的总数多 ${12 - total} 人天`, '测试组长甲 3 月 4 日指定'], true, true]);
  assert.deepEqual([dev.key, dev.lines, dev.set, changed.includes(`27.04:${dev.key}`)], ['devFixShares', [], false, false]);
  assert.match(confirmConflictText(conflicts, poolName), new RegExp(`把 27\\.04 的各测试组分担的全量测试改成了 ${poolName('P-002')} 7、测试二组 5`));
  // 提交前再打开：抽屉里就是新的分摊；确认记下的也是它
  const preview = await ok('/calendar/confirm?preview=true', '测试经理甲', 'POST', confirm('test'));
  assert.deepEqual(preview.values['27.04'].fullTestShares.value, { 'P-002': 700, 'P-008': 500 });
});

// ---- f25eaa1 架构师定（说明书 5.24、5.28、7.16 节）----

test('F-56 / C-19 / Codex-5 跨年度时小字只数标题那一年的班', async (t) => {
  const { ok } = await start(t, { calendar: twoYears });
  const pools = (await ok('/pools')).pools;
  const notes = async () => {
    const items = readinessView(await ok('/readiness', '开发经理乙'), { primary: false, pools })!.groups[0].items;
    return Object.fromEntries(['plan', 'test'].map((key) => [key, items.find((one) => one.key === key)!.note ?? '']));
  };
  // 两年都没确认：标题是 2027，只数 2027 的 12 班
  assert.equal((await notes()).plan, '现在 12 班都是内置默认。确认完还要确认 2028 年度。');
  // Codex 的复现：先确认 2027 发布计划，第 2 项标题写 2028，小字只数 2028 的 12 班（原来写“现在 24 班……”）
  await ok('/calendar/confirm', '开发经理乙', 'POST', { year: 2027, group: 'plan' });
  assert.equal((await notes()).plan, '现在 12 班都是内置默认。');
  // 2028 改了一班：其余 11 班是默认（原来按两年算成 23 班）；2027 改过的不算进来
  await ok('/calendar/trains/27.05', '开发经理乙', 'PUT', { releaseDate: '2027-05-20', reason: '验收 Codex-5' });
  await ok('/calendar/trains/28.04', '开发经理乙', 'PUT', { releaseDate: '2028-04-20', reason: '验收 Codex-5' });
  assert.equal((await notes()).plan, '现在 11 班是内置默认；28.04 的发布日，开发经理乙 3 月 4 日改成了 4 月 20 日。');
  // 第 3 项同理：先确认 2027 测试那组，2028 都是默认，不带 2027 导入的 9 人天
  await ok('/calendar/confirm', '测试经理甲', 'POST', { year: 2027, group: 'test' });
  assert.match((await notes()).test, /^现在每班全量测试 \d+ 人天，是内置默认。/);
});

test('F-56 / C-18 / Codex-6 确认抽屉：没指定的人天不出分摊行，分摊合计比总数多的写合计并标出来', async (t) => {
  const { ok } = await start(t);
  const pools = (await ok('/pools')).pools;
  const poolName = (id: string) => pools.find((pool: any) => pool.id === id)?.name ?? id;
  const cell = (calendar: any, field: string) => shareCell(calendar, train(calendar, '27.04'), field, poolName);
  await ok('/calendar/trains/27.04', '测试经理甲', 'PUT', { fullTestPersonDays: 9, reason: '验收 Codex-6' });
  // 开发修问题人天没指定、不扣：不出分摊行
  let calendar = await ok('/calendar');
  assert.deepEqual(cell(calendar, 'devFixPersonDays').lines, []);
  // 指定了开发修问题人天：有分摊行，没手工分的写“自动”
  await ok('/calendar/trains/27.04', '测试经理甲', 'PUT', { devFixPersonDays: 4, reason: '验收 Codex-6' });
  calendar = await ok('/calendar');
  assert.deepEqual(cell(calendar, 'devFixPersonDays').lines, ['分摊：自动']);
  // 测试 7、测试二组 5，总数 9：人天格写 12，分摊行后面标“比填的总数多 3 人天”
  await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestShares: { 'P-002': 7, 'P-008': 5 }, reason: '验收 Codex-6' });
  calendar = await ok('/calendar');
  const full = cell(calendar, 'fullTestPersonDays');
  assert.deepEqual([full.total, full.lines], [12, [`分摊：${poolName('P-002')} 7、测试二组 5，比填的总数多 3 人天`, '测试组长甲 3 月 4 日指定']]);
  // 不多的不标，人天格照填的总数
  await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestShares: { 'P-002': 5, 'P-008': 4 }, reason: '验收 Codex-6' });
  const even = cell(await ok('/calendar'), 'fullTestPersonDays');
  assert.deepEqual([even.total, even.lines[0]], [undefined, `分摊：${poolName('P-002')} 5、测试二组 4`]);
});

test('F-56 / C-18 / Codex-6 确认抽屉：各池都手工指定、合计比总数少的，人天格写实际扣的数并标“少”', async (t) => {
  const { ok } = await start(t);
  const pools = (await ok('/pools')).pools;
  const poolName = (id: string) => pools.find((pool: any) => pool.id === id)?.name ?? id;
  await ok('/calendar/trains/27.04', '测试经理甲', 'PUT', { fullTestPersonDays: 9, reason: '验收 Codex-6' });
  // 测试 7、测试二组 2，总数 9 → 合计 9 不少，不标；测试 5、测试二组 2 → 实际扣 7，比填的总数少 2（7.16 节表里的例子）
  await ok('/calendar/trains/27.04', '测试组长甲', 'PUT', { fullTestShares: { 'P-002': 5, 'P-008': 2 }, reason: '验收 Codex-6' });
  const calendar = await ok('/calendar');
  const full = shareCell(calendar, train(calendar, '27.04'), 'fullTestPersonDays', poolName);
  assert.deepEqual([full.total, full.lines[0]], [7, `分摊：${poolName('P-002')} 5、测试二组 2，比填的总数少 2 人天`]);
});
