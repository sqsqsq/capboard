import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { Workdays } from '../src/core/calendar.ts';
import type { CapacityWindow } from '../src/core/capacity.ts';
import type { Person, Role } from '../src/core/model.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication, writeRoutes } from '../src/server/http.ts';
import ExcelJS from 'exceljs';
import { readAsset } from '../src/assets.ts';
import { readWorkbook } from '../src/io/read-xlsx.ts';
import { startAccounts } from './support/accounts.ts';
import { dailyTasks } from '../src/server/daily-tasks.ts';
import { createNotifier } from '../src/server/providers.ts';
import { createViewReader } from '../src/server/views.ts';
import { requirePermission, type Action } from '../src/server/permissions.ts';
import { defaultRoleLevels, identify } from '../src/core/role-levels.ts';
import { accepted, config, d1Entries } from './support/d1.ts';
import { checkedExpectations, personDayChange } from './support/acceptance.ts';

async function start(t: TestContext, date = '2027-03-04', withAcceptance = false,
  options: Pick<Parameters<typeof createApplication>[0], 'notifier' | 'log'> = {}) {
  const clock = createClock(date, () => new Date('2026-12-03T10:05:40Z'));
  const store = await SQLiteStore.open(':memory:', clock);
  const initial = await d1Entries();
  await store.appendEntries(initial, {
    at: initial[0].at, client: 'web', by: initial[0].by, byName: initial[0].byName, reason: '导入演示数据 D1',
    fileName: 'd1.xlsx', fileSize: 0, fileSha256: 'test', baseVersion: 0, issues: [], summary: {},
  });
  if (withAcceptance) await store.appendEntries([accepted]);
  const server = createApplication({ store, clock, calendar: config, instance: '体验', ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
    store.close();
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
  async function call(path: string, method = 'GET', body?: object | string, user?: string) {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (user) headers['X-Capboard-User'] = encodeURIComponent(user);
    const response = await fetch(`${baseUrl}${path}`, {
      method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), headers,
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
  }
  return { call, store, clock, baseUrl };
}

test('T-01 / T-02 / T-04 封版清单、验收门槛、记上车、误车报告和下一班清单', async (t) => {
  const { call, store } = await start(t, '2027-03-15', true);
  const manager = '版本经理甲';
  const acceptance = await call('/items/SW-0003/acceptance', 'POST', { baseVersion: 35, date: '2027-03-10', reportNo: 'YS-B1' }, '测试经理甲');
  assert.equal(acceptance.status, 200);
  const path = '/trains/27.03/boarding';
  const first = await call('/trains/27.03');
  assert.deepEqual(first.body.boarding.map((item: { id: string; seal: string }) => [item.id, item.seal]),
    [['SW-0003', '2027-03-15'], ['SW-0006', '2027-03-15']]);
  const missingMerge = await call(path, 'POST', { baseVersion: 36, itemId: 'SW-0003', boarded: true }, manager);
  assert.equal(missingMerge.status, 422);
  assert.match(missingMerge.body.error.message, /没有勾选/);
  const missingAcceptance = await call(path, 'POST', { baseVersion: 36, itemId: 'SW-0006', boarded: true, merged: true }, manager);
  assert.equal(missingAcceptance.status, 422);
  assert.match(missingAcceptance.body.error.message, /还没登记验收通过/);
  assert.equal(await store.currentVersion(), 36);
  assert.equal((await call(path, 'POST', { baseVersion: 36, itemId: 'SW-0003', boarded: true, merged: true }, manager)).status, 200);
  const confirmation = await call('/items/SW-0006/acceptance', 'POST', { baseVersion: 37, date: '2027-03-15', reportNo: 'YS-N1' }, '测试经理甲');
  assert.equal(confirmation.status, 200);
  const miss = { baseVersion: 38, itemId: 'SW-0006', boarded: false, reason: '3 月 16 日才合入主干' };
  for (const nextTrain of ['27.01', '27.03', undefined]) {
    assert.equal((await call(path, 'POST', { ...miss, nextTrain }, manager)).status, 422);
  }
  assert.equal((await call(path, 'POST', { ...miss, nextTrain: '27.04' }, manager)).status, 200);
  assert.deepEqual((await call('/trains/27.03')).body.boarded.map((item: { id: string }) => item.id), ['SW-0003']);
  const missed = (await call('/items/SW-0006')).body;
  assert.equal(missed.forecast.finish, '2027-03-15');
  assert.equal(missed.forecast.train, '27.04');
  assert.equal(missed.committedTrain, '27.03');
  assert.equal(missed.forecast.risk, true);
  const next = (await call('/trains/27.04')).body.boarding;
  assert.deepEqual(next.map((item: { id: string }) => item.id), ['SW-0001', 'SW-0006']);
  assert.equal(next[1].acceptance.reportNo, 'YS-N1');
  const report = (await call('/trains/27.03/report')).body;
  assert.equal(report.maximumConcurrent, 3);
  assert.deepEqual(report.misses, [{ id: 'SW-0006', name: '15 人天的新事务', reason: '3 月 16 日才合入主干' }]);
  assert.equal((await call('/trains/27.03/report', 'PUT', { baseVersion: 39, onTime: true }, '产品甲')).status, 403);
  assert.equal((await call('/trains/27.03/report', 'PUT', { baseVersion: 39, onTime: true }, manager)).status, 200);
  assert.equal((await call('/trains/27.03/report')).body.fill.onTime, true);
  const notes = (await call('/notifications', 'GET', undefined, '产品甲')).body.notifications;
  // 1.1.0 改（D-179 补定 ⑤）：合成一条的标题取最要紧的一种，这一条还有新增误车风险，kind 不再是 not-boarded，改按正文找
  const missedNotes = notes.filter((note: { body: string }) => note.body.includes('没赶上 27.03'));
  assert.equal(missedNotes.length, 1);
  assert.deepEqual([missedNotes[0].kind, missedNotes[0].title], ['miss-risk', '15 人天的新事务新增误车风险（版本经理甲 3 月 15 日更新了数据，原因：3 月 16 日才合入主干）']);
  assert.match(missedNotes[0].body, /预计赶不上：承诺 27\.03，预计 27\.04/);
});

test('T-03 记上车保留当天占用并冻结，下一班再上车以后不再误车', async (t) => {
  const { call, store } = await start(t, '2027-03-15', true);
  await store.appendEntries([{
    ...accepted, at: '2027-03-05T12:00:00+08:00', kind: 'remaining.update', target: { type: 'item', id: 'SW-0003' },
    payload: { remainingAsOf: [null, '2027-03-05'], devDaysEach: [1, 4], testDaysEach: [3, 3], todayPhase: [null, '开发'] },
  }]);
  const qa = await call('/items/SW-0006/acceptance', 'POST', { baseVersion: 36, date: '2027-03-15' }, '测试经理甲');
  assert.equal(qa.status, 200);
  const before = (await call('/trains/27.03')).body.window;
  const response = await call('/trains/27.03/boarding', 'POST', { baseVersion: 37, itemId: 'SW-0006', boarded: true, merged: true }, '版本经理甲');
  assert.equal(response.status, 200);
  const after = (await call('/trains/27.03')).body.window;
  for (const [pool, free] of [['开发', 0], ['测试', 1]] as const) {
    assert.equal(before[pool].free, free);
    assert.equal(after[pool].free, free);
    assert.equal(after[pool].days[0].free, free);
  }
  assert.equal((await call('/trains/27.03/boarding', 'POST', {
    baseVersion: 38, itemId: 'SW-0003', boarded: false, nextTrain: '27.04', reason: '接口联调问题，测试 3 月 16 日才完',
  }, '版本经理甲')).status, 200);
  const nextClock = createClock('2027-03-16');
  await createViewReader(store, config, nextClock).read();
  const frozen = (await store.readFrozen('2027-03-15'))!.data as Record<string, CapacityWindow['days'][number]>;
  assert.equal(frozen.开发.occupations.find((entry) => entry.sourceId === 'SW-0006')?.seats, 3);
  assert.equal(frozen.测试.occupations.find((entry) => entry.sourceId === 'SW-0006')?.seats, 1);
  assert.equal((await call('/trains/27.03/report')).body.misses[0].id, 'SW-0003');
  assert.equal((await call('/trains/27.04')).body.boarding.find((item: { id: string }) => item.id === 'SW-0003').expectedTrain, '27.04');
  await store.appendEntries([{
    ...accepted, at: '2027-03-16T12:00:00+08:00', kind: 'acceptance.pass', target: { type: 'item', id: 'SW-0003' },
    payload: { date: '2027-03-16', reportNo: 'YS-B1' },
  }]);
  const later = createApplication({ store, clock: createClock('2027-04-13'), calendar: config, instance: '体验' });
  later.listen(0, '127.0.0.1');
  await once(later, 'listening');
  t.after(() => { later.close(); later.closeAllConnections(); });
  const address = later.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const finish = await fetch(`${base}/trains/27.04/boarding`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent('版本经理甲') },
    body: JSON.stringify({ baseVersion: 40, itemId: 'SW-0003', boarded: true, merged: true }) });
  assert.equal(finish.status, 200);
  const item = await (await fetch(`${base}/items/SW-0003`)).json();
  assert.equal(item.boardedTrain, '27.04');
  assert.equal(item.committedTrain, '27.03');
  assert.equal(item.status, '已完成');
  assert.equal(item.forecast.risk, false);
});

test('T-05 日历末尾未上车，候选留空，预计超出日历范围', async (t) => {
  const { call, store } = await start(t, '2027-12-14');
  const fields = { name: '需求 Z', type: '需求', proposer: '产品甲', proposedOn: '2027-03-03', urgency: '普通', cloud: '否',
    status: '进行中', startDate: '2027-12-01', committedTrain: '27.12', devPeople: 1, devDaysEach: 5, devNames: ['开发 1'],
    testPeople: 1, testDaysEach: 2, testNames: ['测试 1'] };
  await store.appendEntries([{ ...accepted, kind: 'item.create', target: { type: 'item', id: 'SW-0007' },
    payload: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, [null, value]])) }, {
    ...accepted, kind: 'acceptance.pass', target: { type: 'item', id: 'SW-0007' }, at: '2027-12-09T12:00:00+08:00',
    payload: { date: '2027-12-09', reportNo: 'YS-Z1' },
  }]);
  const miss = { baseVersion: 36, itemId: 'SW-0007', boarded: false, reason: '12 月 15 日才合入主干' };
  assert.equal((await call('/trains/27.11/boarding', 'POST', miss, '版本经理甲')).status, 422);
  assert.equal((await call('/trains/27.12/boarding', 'POST', { ...miss, nextTrain: '27.12' }, '版本经理甲')).status, 422);
  assert.equal((await call('/trains/27.12/boarding', 'POST', miss, '版本经理甲')).status, 200);
  const item = (await call('/items/SW-0007')).body;
  assert.equal(item.forecast.train, '超出日历范围');
  assert.equal(item.forecast.risk, true);
  assert.equal((await call('/trains/27.12/report')).body.misses[0].id, 'SW-0007');
});

test('X-06 / D-93 启动补当天的提醒和冻结，同一天重启不重复', async (t) => {
  const { store, clock } = await start(t, '2027-03-11', true);
  const notices = createNotifier(store, clock);
  let lastDay = '';
  const log: string[] = [];
  const tasks = () => dailyTasks(clock, createViewReader(store, config, clock), notices, (event) => log.push(event),
    () => lastDay, (date) => { lastDay = date; });
  await tasks()(true);
  await tasks()(true);
  assert.ok(await store.readFrozen('2027-03-10'));
  assert.equal(await store.readFrozen('2027-03-11'), null);
  for (const name of ['版本经理甲', '测试经理甲']) {
    const rows = (await store.listNotifications(`姓名:${name}`)).filter((notice) => notice.kind === 'overdue');
    assert.equal(rows.length, 1);
    assert.match(rows[0].body, /需求 B 到期未验收：预计 3 月 10 日完成/);
  }
  assert.deepEqual(log, ['daily-freeze', 'daily-recalculate', 'daily-overdue', 'daily-already-run']);
});

test('F-13 通知渠道失败留日志，事务仍写入且编号已经分配', async (t) => {
  const failures: unknown[] = [];
  const { call, store } = await start(t, '2027-03-04', false, {
    notifier: { async send() { throw new Error('测试通知渠道失败'); } },
    log: (kind, data) => { if (kind === 'notification-error') failures.push(data.message); },
  });
  const created = await call('/items', 'POST', {
    baseVersion: 34, name: '通知失败验收', type: '需求', urgency: '普通', cloud: '否',
  }, '产品甲');
  assert.equal(created.status, 200);
  assert.equal(created.body.item.id, 'SW-0007');
  assert.equal(await store.currentVersion(), 35);
  assert.match(String(failures[0]), /测试通知渠道失败/);
});

test('F-13 接纳推送数据版本和操作人，另一客户端在五秒内收到', async (t) => {
  const { call, baseUrl } = await start(t);
  const stream = await fetch(`${baseUrl}/events`, { signal: AbortSignal.timeout(5000) });
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  try {
    assert.match(new TextDecoder().decode((await reader.read()).value), /"dataVersion":34/);
    const saved = await call('/items/SW-0006/accept', 'POST', { baseVersion: 34, reason: '推送验收' }, '版本经理甲');
    assert.equal(saved.status, 200);
    const pushed = new TextDecoder().decode((await reader.read()).value);
    assert.match(pushed, /"dataVersion":35/);
    assert.match(pushed, /版本经理甲确认了排期 15 人天的新事务/);
  } finally { await reader.cancel(); }
});

test('E-25 老需求到期未验收发专用提醒，负责组为空时只发版本经理', async (t) => {
  const { call, store, clock } = await start(t, '2027-03-15');
  const old = await call('/items', 'POST', { baseVersion: 34, name: '老需求 C', type: '需求', urgency: '普通', cloud: '否',
    status: '进行中', startDate: '2027-03-01', committedTrain: '双月版本', devPeople: 1, devDaysEach: 1,
    testPeople: 0, testDaysEach: 0 }, '版本经理甲');
  assert.equal(old.status, 200);
  const notifier = createNotifier(store, clock);
  await dailyTasks(clock, createViewReader(store, config, clock), notifier, () => {}, () => '', () => {})(true);
  const note = (await store.listNotifications('姓名:版本经理甲')).find((row) => row.kind === 'overdue' && row.title.includes('老需求 C'));
  assert.match(note?.body ?? '', /请更新剩余天数、登记验收通过，或把状态改成已完成$/);
  for (const person of ['开发组长甲', '测试经理甲']) {
    assert.ok(!(await store.listNotifications(`姓名:${person}`)).some((row) => row.title.includes('老需求 C') && row.kind === 'overdue'));
  }
});

test('F-02 未达 4 级不能补填发车报告', async (t) => {
  const { call, store } = await start(t);
  const roles: Role[] = ['产品', '版本经理', '开发经理', '开发组长', '开发', '测试经理', '测试', '管理员'];
  await store.appendEntries(roles.map((role) => ({ ...accepted, kind: 'person.upsert',
    target: { type: 'person', id: `验收:${role}` },
    payload: { name: [null, `验收:${role}`], pool: [null, '不占池'], roles: [null, [role]] },
  })));
  const baseVersion = await store.currentVersion();
  for (const role of ['产品', '开发', '测试', '测试经理']) {
    const denial = await call('/trains/27.03/report', 'PUT', { baseVersion, onTime: true }, `验收:${role}`);
    assert.equal(denial.status, 403, `${role}不能补填发车报告`);
    assert.equal(denial.body.error.details.required, 4);
  }
  assert.equal(await store.currentVersion(), baseVersion);
});

test('D-92 版本经理撤销他人保存的试算通知原写入人，只能读取自己的通知', async (t) => {
  const { call } = await start(t);
  const save = await call('/trials/saved', 'POST', { baseVersion: 34, itemId: 'SW-0006',
    dev: { people: 3, daysEach: 5 }, test: { people: 1, daysEach: 3 } }, '产品甲');
  assert.equal(save.status, 200);
  assert.equal((await call('/trials/saved', 'DELETE', { baseVersion: 35, trialId: save.body.trialId, reason: '需要调整' }, '版本经理甲')).status, 200);
  assert.deepEqual((await call('/trials/saved')).body.trials, []);
  assert.equal((await call('/notifications')).status, 401);
  const get = (name: string) => call('/notifications', 'GET', undefined, name);
  const own = (await get('产品甲')).body;
  assert.equal(own.unread, 1);
  assert.equal(own.notifications[0].kind, 'trial-revoked');
  assert.deepEqual((await get('版本经理甲')).body.notifications, []);
  const path = `/notifications/${own.notifications[0].id}/read`;
  await call(path, 'POST', {}, '版本经理甲');
  assert.equal((await get('产品甲')).body.unread, 1);
  await call(path, 'POST', {}, '产品甲');
  assert.equal((await get('产品甲')).body.unread, 0);
});

test('6.1 404、格式 400、数值 422 都携带 JSON 错误和数据版本', async (t) => {
  const { call } = await start(t);
  for (const [response, status, code] of [
    [await call('/items/SW-9999'), 404, 'NOT_FOUND'],
    [await call('/trials', 'POST', '{'), 400, 'BAD_REQUEST'],
    [await call('/trials', 'POST', { dev: { people: '3', daysEach: 5 } }), 400, 'BAD_REQUEST'],
    [await call('/trials', 'POST', { dev: { people: 3, daysEach: -1 } }), 422, 'VALIDATION_ERROR'],
  ] as const) {
    assert.equal(response.status, status);
    assert.equal(response.body.error.code, code);
    assert.equal(response.body.asOf.today, '2027-03-04');
    assert.equal(response.body.dataVersion, 34);
    assert.ok(response.headers.get('x-request-id'));
  }
});

test('5.5 / K-02 无身份试算，返回结果、四个变体、接纳影响和答复', async (t) => {
  const { call, store } = await start(t);
  const result = await call('/trials', 'POST', {
    itemId: 'SW-0006', dev: { people: 3, daysEach: 5 }, test: { people: 1, daysEach: 3 }, variants: true,
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.result.dev.candidates, ['开发 6', '开发 7', '开发 8']);
  assert.equal(result.body.result.train, '27.03');
  assert.equal(result.body.variants.length, 4);
  assert.deepEqual(result.body.ifAccepted.trains.map(personDayChange), [{ train: '27.03', devFree: [27, 3], testFree: [21, 18] }]);
  assert.match(result.body.reply, /确认排期后才算承诺/);
  assert.equal(result.body.asOf.lastImportAt, '2027-03-03T18:30:00+08:00');
  assert.equal(await store.currentVersion(), 34);
});

test('A-01 / A-03 / A-11 未认领身份，或缺少对应职责时拒绝写入', async (t) => {
  const { call, store, baseUrl } = await start(t);
  assert.equal((await call('/items', 'POST', {}, '陌生人')).status, 401);
  assert.equal((await call('/session', 'POST', { user: '陌生人' })).status, 404);
  const session = await call('/session', 'POST', { user: '产品甲' });
  assert.ok(session.headers.get('set-cookie')?.startsWith(`capboard_user_${new URL(baseUrl).port}=`));
  const estimate = await call('/items/SW-0006', 'PATCH', { baseVersion: 34, testDaysEach: 4 }, '测试 1');
  assert.equal(estimate.status, 403);
  assert.equal(estimate.body.error.details.required, 3);
  const remaining = await call('/items/SW-0003/remaining', 'POST',
    { baseVersion: 34, devDaysEach: 4, testDaysEach: 3, remainingAsOf: '2027-03-04' }, '产品甲');
  assert.equal(remaining.status, 403);
  assert.equal(remaining.body.error.details.required, 3);
  assert.equal(await store.currentVersion(), 34);
});

test('A-06 / A-07 / X-01 / X-04 两个浏览器同时写，后一个 409；预览和缺原因都不写', async (t) => {
  const { call, store } = await start(t, '2027-03-05', true);
  const body = { baseVersion: 35, devDaysEach: 4, testDaysEach: 3, remainingAsOf: '2027-03-05' };
  const path = '/items/SW-0003/remaining';
  const needsReason = await call(path, 'POST', body, '开发组长甲');
  assert.equal(needsReason.status, 422);
  assert.equal(needsReason.body.error.message, '需求 B 的预计班次会从 27.03 变成 27.04，请填原因');
  const preview = await call(`${path}?preview=true`, 'POST', { ...body, reason: '接口联调问题' }, '开发组长甲');
  assert.equal(preview.status, 200);
  assert.equal(preview.body.dataVersion, 35);
  assert.deepEqual(preview.body.impact.trains.map(personDayChange), checkedExpectations['X-01'].trains);
  assert.equal(await store.currentVersion(), 35);
  const results = await Promise.all([1, 2].map(() => call(path, 'POST', { ...body, reason: '接口联调问题' }, '开发组长甲')));
  assert.deepEqual(results.map((item) => item.status).sort(), [200, 409]);
  const conflict = results.find((item) => item.status === 409);
  // 1.1.0 起 409 另带 conflicts（D-177，第 4 组先加；改前改后由第 6、8 组补全），原有两项不变
  const { conflicts, ...details } = conflict?.body.error.details;
  assert.deepEqual(details, { yourBase: 35, changedAt: 36 });
  assert.ok(conflicts.length > 0 && conflicts.every((row: { seq: number; byName: string }) => row.seq === 36 && row.byName === '开发组长甲'));
  const changes = await call('/changes?since=35');
  const [entry] = changes.body.entries;
  assert.equal(entry.at, '2027-03-05T18:05:40+08:00');
  assert.equal(entry.byName, '开发组长甲');
  assert.equal(entry.reason, '接口联调问题');
  assert.deepEqual(entry.payload.todayPhase, ['开发', '开发']);
  assert.equal(entry.importId, null);
  assert.equal(entry.importRow, null);
  assert.deepEqual(entry.effect.trains, preview.body.impact.trains);
  for (const person of ['产品甲', '版本经理甲']) {
    const notes = await store.listNotifications(`姓名:${person}`);
    assert.ok(notes.some((note) => /需求 B.*预计赶不上：承诺 27\.03，预计 27\.04.*接口联调问题/.test(note.body)));
  }
  const testing = await store.listNotifications('姓名:测试经理甲');
  assert.ok(testing.some((note) => /测试组.*2027-03-16.*缺口/.test(note.body)));
});

test('X-03 更新的是原计划剩余天数，保留当天阶段且界面数字不变', async (t) => {
  const { call, store } = await start(t, '2027-03-10', true);
  const result = await call('/items/SW-0001/remaining', 'POST', {
    baseVersion: 35, devDaysEach: 6, testDaysEach: 15, remainingAsOf: '2027-03-10',
  }, '开发组长甲');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.impact.trains, []);
  for (const person of ['产品甲', '版本经理甲', '测试经理甲']) {
    assert.deepEqual(await store.listNotifications(`姓名:${person}`), []);
  }
  const item = await call('/items/SW-0001');
  assert.equal(item.body.forecast.phaseToday, '开发');
  assert.equal(item.body.forecast.dev.at(-1), '2027-03-18');
  assert.equal(item.body.forecast.finish, '2027-04-09');
});

test('X-09 依赖改晚只重排该事项，重新试算先去掉自己的旧占用', async (t) => {
  const { call } = await start(t, '2027-03-04', true);
  const path = '/items/SW-0006';
  const update = await call(path, 'PATCH', { baseVersion: 35, dependency: '账号接口' }, '产品甲');
  assert.equal(update.status, 200);
  const trial = { itemId: 'SW-0006', dev: { people: 3, daysEach: 5 }, test: { people: 1, daysEach: 3 } };
  const unknown = await call('/trials', 'POST', trial);
  assert.equal(unknown.body.result.train, '27.03');
  assert.match(unknown.body.reply, /依赖账号接口的就绪日期未定/);
  const delay = await call(path, 'PATCH', { baseVersion: 36, dependencyReady: '2027-03-08' }, '产品甲');
  assert.equal(delay.status, 200);
  assert.equal(delay.body.item.committedTrain, '27.03');
  assert.deepEqual(delay.body.impact.trains.slice(0, 2).map(personDayChange), [
    { train: '27.03', devFree: [3, 9], testFree: [18, 20] },
    { train: '27.04', devFree: [86, 80], testFree: [36, 34] },
  ]);
  assert.deepEqual(delay.body.impact.newRisks, checkedExpectations['X-09'].newRisks);
  assert.deepEqual(delay.body.impact.itemTrains, [{ item: 'SW-0006', from: '27.03', to: '27.04' }]);
  assert.deepEqual(delay.body.impact.newOverloads.map(({ pool, from, to, shortage }: { pool: string; from: string; to: string; shortage: number }) =>
    ({ pool, from, to, shortage })), [checkedExpectations['X-09'].shortage]);
  const view = await call(path);
  assert.equal(view.body.forecast.risk, true);
  const { body: overview } = await call('/overview');
  const march = overview.trains.find((train: { train: string }) => train.train === '27.03');
  const april = overview.trains.find((train: { train: string }) => train.train === '27.04');
  assert.equal(march.riskCount, 1);
  assert.equal(april.riskCount, 0);
  assert.ok(april.expectedBoarding.some((item: { id: string }) => item.id === 'SW-0006'));
  const replanned = await call('/trials', 'POST', trial);
  assert.deepEqual([replanned.body.result.start, replanned.body.result.testWait, replanned.body.result.finish, replanned.body.result.train],
    ['2027-03-08', 4, '2027-03-23', '27.04']);
});

test('A-09 / A-10 / D-75 日期晚于今天的写入都拒绝', async (t) => {
  const { call } = await start(t, '2027-03-04', true);
  const remaining = await call('/items/SW-0003/remaining', 'POST',
    { baseVersion: 35, devDaysEach: 4, testDaysEach: 3, remainingAsOf: '2027-03-05' }, '开发组长甲');
  const started = await call('/items/SW-0006/status', 'POST', { baseVersion: 35, status: '进行中', startDate: '2027-03-05' }, '版本经理甲');
  const acceptedLate = await call('/items/SW-0003/acceptance', 'POST', { baseVersion: 35, date: '2027-03-05' }, '测试 2');
  const acceptedOther = await call('/items/SW-0003/acceptance', 'POST', { baseVersion: 35, date: '2027-03-04' }, '测试 3');
  assert.deepEqual([remaining.status, started.status, acceptedLate.status, acceptedOther.status], [422, 422, 422, 403]);
});

test('C-12 / X-02 调参数预览列出影响，承诺本班的事务阻止停发', async (t) => {
  const { call, store } = await start(t, '2027-03-04', true);
  const path = '/calendar/trains/27.03';
  const change = await call(`${path}?preview=true`, 'PUT', { baseVersion: 35, fullTestDays: 4, reason: '回归' }, '测试经理甲');
  assert.equal(change.status, 200);
  assert.equal(change.body.train.seal, '2027-03-12');
  assert.deepEqual(personDayChange(change.body.impact.trains[0]), { train: '27.03', devFree: [3, 2], testFree: [18, 16] });
  const body = { baseVersion: 35, depart: '否', reason: '调整发布计划' };
  const preview = await call(`${path}?preview=true`, 'PUT', body, '版本经理甲');
  assert.equal(preview.status, 200);
  assert.ok(preview.body.blockers.some((item: { name: string }) => item.name === '需求 B'));
  assert.equal((await call(path, 'PUT', body, '版本经理甲')).status, 422);
  assert.equal(await store.currentVersion(), 35);
});

test('C-12 / 9.7 改承诺后可以停发，无理由退回和无效承诺不写入', async (t) => {
  const { call, store } = await start(t);
  assert.equal((await call('/items/SW-0006/status', 'POST', { baseVersion: 34, status: '退回' }, '版本经理甲')).status, 422);
  for (const committedTrain of ['27.01', '双月版本']) {
    assert.equal((await call('/items/SW-0006/accept', 'POST', { baseVersion: 34, committedTrain, reason: '验收' }, '版本经理甲')).status, 422);
  }
  assert.equal(await store.currentVersion(), 34);
  const changed = await call('/items/SW-0003', 'PATCH', { baseVersion: 34, committedTrain: '27.04' }, '版本经理甲');
  assert.equal(changed.status, 200);
  const stopped = await call('/calendar/trains/27.03', 'PUT', { baseVersion: 35, depart: '否', reason: '调整发布计划' }, '版本经理甲');
  assert.equal(stopped.status, 200);
  assert.equal(stopped.body.train.depart, false);
  assert.equal((await call('/trains/27.03')).body.train.depart, false);
});

test('A-08 / D-69 请假说明按权限遮盖；唯一管理员角色不得去掉', async (t) => {
  const { call } = await start(t);
  const leave = await call('/pool/leaves', 'POST', {
    baseVersion: 34, person: '开发 6', from: '2027-03-22', to: '2027-03-26', note: '年假',
  }, '开发经理甲');
  assert.equal(leave.status, 200);
  assert.equal((await call('/pool')).body.leaves[0].note, '不在');
  assert.equal((await call('/pool', 'GET', undefined, '版本经理甲')).body.leaves[0].note, '年假');
  const roleUpdate = await call('/pool/people', 'PATCH', {
    baseVersion: 35, id: '姓名:版本经理甲', roles: ['开发经理'],
  }, '版本经理甲');
  assert.equal(roleUpdate.status, 422);
  assert.deepEqual(roleUpdate.body.error.details.missing, [5]);
});

test('A-01 / A-02 / K-01 / K-07 / K-08 接纳前后的总览、来源和预计上车筛选', async (t) => {
  const { call } = await start(t);
  const { body: before } = await call('/overview');
  const current = (overview: { trains: { train: string; capacity: Record<'开发' | '测试', CapacityWindow>;
    expectedBoarding: { id: string; name: string }[]; riskCount: number }[] }) => {
    const march = overview.trains.find((row) => row.train === '27.03');
    assert.ok(march);
    return march;
  };
  assert.equal(current(before).capacity.开发.days.length, 8);
  assert.deepEqual(current(before).capacity.开发.alwaysFree, ['开发 6', '开发 7', '开发 8']);
  assert.deepEqual(current(before).capacity.开发.segments.map(({ from, free }: { from: string; free: number }) => [from, free]),
    [['2027-03-04', 3], ['2027-03-11', 4]]);
  assert.deepEqual(current(before).expectedBoarding, [{ id: 'SW-0003', name: '需求 B' }]);
  assert.deepEqual(before.fullTestBlockedDays, ['2027-03-16', '2027-03-17', '2027-03-18']);
  assert.equal(current(before).riskCount, 0);
  const boarding = () => call('/items?train=27.03&boarding=true');
  assert.deepEqual((await boarding()).body.items.map((item: { id: string }) => item.id), ['SW-0003']);
  const body = { baseVersion: 34, startDate: '2027-03-04', committedTrain: '27.03', reason: '排序会接纳' };
  const path = '/items/SW-0006/accept';
  assert.equal((await call(path, 'POST', body)).status, 401);
  const forbidden = await call(path, 'POST', body, '产品甲');
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error.details.required, 3);
  assert.equal((await call(path, 'POST', { ...body, committedTrain: '27.01' }, '版本经理甲')).status, 422);
  const result = await call(path, 'POST', body, '版本经理甲');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.names, { dev: [], test: [] });
  assert.deepEqual(result.body.impact.trains.map(personDayChange), [{ train: '27.03', devFree: [27, 3], testFree: [21, 18] }]);
  assert.equal(result.body.dataVersion, 35);
  const detail = await call('/items/SW-0006');
  assert.equal(detail.body.status, '已接纳');
  assert.equal(detail.body.committedTrain, '27.03');
  const { body: after } = await call('/overview');
  assert.deepEqual(after.previousFree, { 开发: 27, 测试: 21 });
  assert.equal(current(after).capacity.开发.free, 3);
  assert.equal(current(after).capacity.测试.free, 18);
  assert.deepEqual(current(after).capacity.开发.alwaysFree, current(before).capacity.开发.alwaysFree);
  assert.deepEqual(current(after).expectedBoarding.map((item) => item.id), ['SW-0003', 'SW-0006']);
  assert.deepEqual((await boarding()).body.items.map((item: { id: string }) => item.id), ['SW-0003', 'SW-0006']);
});

test('A-05 / T-03 开工日期锁定，已完成状态保留当天测试占用', async (t) => {
  const { call } = await start(t, '2027-03-15', true);
  const path = '/items/SW-0006';
  const done = await call(`${path}/status`, 'POST', { baseVersion: 35, status: '已完成' }, '版本经理甲');
  assert.equal(done.status, 200);
  const locked = await call(path, 'PATCH', { baseVersion: 36, startDate: '2027-03-05' }, '版本经理甲');
  assert.equal(locked.status, 422);
  const detail = await call(path);
  assert.deepEqual(detail.body.forecast.occupiedTest, ['2027-03-15']);
});

test('K-14 让路预览不写，确认顺序一次写两条并更新工作日起止', async (t) => {
  const { call, store } = await start(t, '2027-03-04', true);
  const urgent = await call('/items', 'POST', { baseVersion: 35, name: '急需求', type: '需求', urgency: '紧急', urgencyReason: '上线窗口', cloud: '否' }, '产品甲');
  assert.equal(urgent.status, 200);
  assert.equal(urgent.body.item.id, 'SW-0007');
  assert.ok((await store.listNotifications('姓名:版本经理甲')).some((note) => note.kind === 'item-new' && note.title.includes('急需求')));
  const path = `/items/${urgent.body.item.id}`;
  const basedOn = await call(path, 'PATCH', { baseVersion: 36, devPeople: 3, devDaysEach: 4, earliestStart: '2027-03-04' }, '开发组长甲');
  assert.equal(basedOn.status, 200);
  const tested = await call(path, 'PATCH', { baseVersion: 37, testPeople: 1, testDaysEach: 2 }, '测试经理甲');
  assert.equal(tested.status, 200);
  assert.equal(tested.body.trial.result.train, '27.04');
  const body = { baseVersion: 38, insertItemId: urgent.body.item.id, yieldItemId: 'SW-0006', reason: '急需求先做' };
  const queue = await call('/queue');
  assert.equal(queue.body.dataVersion, 38);
  assert.equal(queue.body.results[0].item.id, urgent.body.item.id);
  const noYield = queue.body.results[0].result;
  assert.deepEqual([noYield.dev.from, noYield.dev.to, noYield.test.from, noYield.finish, noYield.train],
    ['2027-03-16', '2027-03-19', '2027-03-22', '2027-03-23', '27.04']);
  const blocked = await call('/queue/yield?preview=true', 'POST', { ...body, yieldItemId: 'SW-0003' }, '版本经理甲');
  assert.equal(blocked.status, 422);
  assert.match(blocked.body.error.message, /已开工的需求不能让路或重新确认排期/);
  const preview = await call('/queue/yield?preview=true', 'POST', body, '版本经理甲');
  assert.equal(preview.status, 200);
  assert.equal(preview.body.dataVersion, 38);
  assert.deepEqual(preview.body.trials.map((trial: { dev: { from: string; to: string }; test: { from: string }; finish: string; train: string; testWait: number }) =>
    [trial.dev.from, trial.dev.to, trial.test.from, trial.finish, trial.train, trial.testWait]), [
    ['2027-03-04', '2027-03-09', '2027-03-10', '2027-03-11', '27.03', 0],
    ['2027-03-12', '2027-03-18', '2027-03-19', '2027-03-23', '27.04', 0],
  ]);
  const expected = checkedExpectations['K-14'];
  assert.deepEqual(preview.body.impact.trains.map(personDayChange), expected.trains);
  assert.ok(preview.body.impact.itemTrains.some(({ item, from, to }: { item: string; from: string; to: string }) =>
    item === 'SW-0006' && from === '27.03' && to === '27.04'));
  const confirm = await call('/queue/yield', 'POST', body, '版本经理甲');
  assert.equal(confirm.status, 200);
  assert.equal(confirm.body.dataVersion, 40);
  assert.deepEqual(confirm.body.impact, preview.body.impact);
  const combined = (await store.listNotifications('姓名:产品甲')).filter((note) => note.kind === 'item-accepted');
  assert.equal(combined.length, 1);
  assert.match(combined[0].body, /急需求已确认排期，承诺 27\.03/);
  assert.match(combined[0].body, /15 人天的新事务已确认排期，承诺 27\.04/);
  const changes = await call('/changes?since=38');
  assert.deepEqual(changes.body.entries.map((entry: { kind: string }) => entry.kind), ['item.accept', 'item.accept']);
  assert.deepEqual(changes.body.entries.map(({ target, payload, reason }: { target: { id: string }; payload: { committedTrain: string; dev: { names: string[] }; test: { names: string[] } }; reason: string }) =>
    [target.id, payload.committedTrain, payload.dev.names, payload.test.names, reason]), [
    [urgent.body.item.id, '27.03', [], [], body.reason],
    ['SW-0006', '27.04', [], [], body.reason],
  ]);
  const people = await call('/people-view?from=2027-03-04&to=2027-03-23');
  const workdays = new Workdays(config);
  for (const { from, to, free } of expected.developmentFree) {
    const days = people.body.days.filter((day: { pool: string; date: string }) => day.pool === '开发' && day.date >= from && day.date <= to);
    assert.deepEqual(days.map((day: { date: string; free: number }) => [day.date, day.free]),
      workdays.between(from, to).map((date) => [date, free]));
  }
  const { date, free } = expected.testingFree;
  assert.equal(people.body.days.find((day: { pool: string; date: string }) => day.pool === '测试' && day.date === date).free, free);
  await store.appendEntries([{
    at: '2027-03-04T19:00:00+08:00', by: '姓名:开发组长甲', byName: '开发组长甲', roles: ['开发组长'],
    client: 'web', baseVersion: 40, kind: 'remaining.update', target: { type: 'item', id: 'SW-0006' },
    payload: { remainingAsOf: [null, '2027-03-04'] },
  }]);
  assert.equal((await call('/items/SW-0006')).body.status, '已接纳');
  const started = await call('/queue/yield?preview=true', 'POST', { ...body, baseVersion: 41 }, '版本经理甲');
  assert.equal(started.status, 422);
  assert.match(started.body.error.message, /已开工的需求不能让路或重新确认排期/);
});

test('9.2 保存试算不改变占用，4 级可以撤销别人的试算', async (t) => {
  const { call } = await start(t);
  const saved = await call('/trials/saved', 'POST', {
    baseVersion: 34, itemId: 'SW-0006', dev: { people: 3, daysEach: 5 }, test: { people: 1, daysEach: 3 },
  }, '产品甲');
  assert.equal(saved.status, 200);
  const overview = await call('/overview');
  assert.equal(overview.body.trains.find((train: { train: string }) => train.train === '27.03').capacity.开发.free, 27);
  const overlaid = await call('/overview?overlay=true');
  assert.equal(overlaid.body.trains.find((train: { train: string }) => train.train === '27.03').hypothetical.开发.free, 3);
  const revoke = { baseVersion: 35, trialId: saved.body.trialId, reason: '重新试算' };
  assert.equal((await call('/trials/saved', 'DELETE', revoke, '测试经理甲')).status, 403);
  assert.equal((await call('/trials/saved', 'DELETE', revoke, '版本经理甲')).status, 200);
  assert.deepEqual((await call('/trials/saved')).body.trials, []);
});

test('P-02 / E-24 更新和删除按内部编号，开始之后只能改结束日期', async (t) => {
  const { call } = await start(t);
  const payload = { baseVersion: 34, person: '开发 6', from: '2027-03-22', to: '2027-03-26' };
  assert.equal((await call('/pool/leaves', 'POST', payload, '开发 5')).status, 403);
  const result = await call('/pool/leaves', 'POST', payload, '开发经理甲');
  assert.equal(result.status, 200);
  const march = await call('/trains/27.04');
  assert.equal(march.body.window.开发.free, 81);
  const path = `/pool/leaves/${result.body.id}`;
  assert.equal((await call(path, 'PATCH', { baseVersion: 35, from: '2027-03-23' }, '开发经理甲')).status, 200);
  assert.equal((await call(path, 'DELETE', { baseVersion: 36 }, '开发经理甲')).status, 422);
  assert.equal((await call(path, 'DELETE', { baseVersion: 36, reason: '取消请假' }, '开发经理甲')).status, 200);
  const started = await call('/pool/leaves', 'POST', { ...payload, baseVersion: 37, from: '2027-03-04' }, '开发经理甲');
  const startedPath = `/pool/leaves/${started.body.id}`;
  assert.equal((await call(startedPath, 'DELETE', { baseVersion: 38, reason: '修改' }, '开发经理甲')).status, 422);
  assert.equal((await call(startedPath, 'PATCH', { baseVersion: 38, from: '2027-03-05' }, '开发经理甲')).status, 422);
  assert.equal((await call(startedPath, 'PATCH', { baseVersion: 38, to: '2027-03-25' }, '开发经理甲')).status, 200);
});

test('A-05 管理员更正留痕并重写受影响当天的冻结记录', async (t) => {
  const { call, store } = await start(t, '2027-03-08');
  await call('/overview');
  const before = await store.readFrozen('2027-03-04');
  assert.equal(before?.correctedBy, null);
  const correction = {
    baseVersion: 34, date: '2027-03-04', target: { type: 'item', id: 'SW-0003' },
    fields: { startDate: '2027-03-05' }, reason: '更正实际开工日期',
  };
  assert.equal((await call('/corrections', 'POST', correction, '开发组长甲')).status, 403);
  const result = await call('/corrections', 'POST', correction, '版本经理甲');
  assert.equal(result.status, 200);
  const after = await store.readFrozen('2027-03-04');
  assert.equal(after?.correctedBy, 35);
  assert.notDeepEqual(after?.data, before?.data);
  const history = await call('/items/SW-0003/history');
  assert.equal(history.body.entries.at(-1).reason, '更正实际开工日期');
});

test('E-25 网页录老工作只允许旧需求，按实际人员算占用', async (t) => {
  const { call } = await start(t);
  const body = {
    baseVersion: 34, name: '老需求 C', type: '需求', urgency: '普通', cloud: '否',
    status: '进行中', startDate: '2027-03-04', committedTrain: '双月版本', devPeople: 1, devDaysEach: 5,
    devNames: ['开发 7'], testPeople: 1, testDaysEach: 2, testNames: ['测试 3'],
  };
  assert.equal((await call('/items', 'POST', { ...body, type: '专项' }, '版本经理甲')).status, 422);
  const result = await call('/items', 'POST', body, '版本经理甲');
  assert.equal(result.status, 200);
  assert.deepEqual(personDayChange(result.body.impact.trains[0]), { train: '27.03', devFree: [27, 20], testFree: [21, 19] });
});

test('U-04 / 9.6 动用缓冲只少扣选择日期的对应人数', async (t) => {
  const { call } = await start(t);
  const seeded = await call('/pool/parallel', 'POST', {
    baseVersion: 34, from: '2027-03-04', to: '2027-03-05', type: '缓冲',
    name: '开发缓冲', pool: '开发', personDays: 10,
  }, '版本经理甲');
  assert.equal(seeded.status, 200);
  const params = { baseVersion: 35, pool: '开发', from: '2027-03-04', to: '2027-03-04', people: 2 };
  assert.equal((await call('/buffer/use', 'POST', params, '版本经理甲')).status, 422);
  assert.equal((await call('/buffer/use', 'POST', { ...params, reason: '优先事项' }, '版本经理甲')).status, 200);
  const data = await call('/people-view?pool=%E5%BC%80%E5%8F%91&from=2027-03-04&to=2027-03-05');
  assert.deepEqual(data.body.days.map((day: { parallel: number }) => day.parallel), [3, 5]);
  assert.deepEqual((await call('/queue')).body.conclusions, ['动用预留人手：开发 3 月 4 日 2 人，优先事项']);
});

const matrix: Record<Action, number | [number, number]> = {
  create: 1, legacy: 4, request: [1, 4], saveTrial: 1, devEstimate: 3, testEstimate: 3, devNames: 3, testNames: 3,
  remainingDevelopment: [2, 3], remainingTesting: [2, 3], acceptance: [2, 3], execute: [2, 3], manageItem: 3,
  accept: 3, queue: 4, buffer: 4, boarding: 4, train: 4, trainTesting: 3, trainDevelopment: 3,
  person: 3, roles: 5, leave: 3, parallel: 3, bufferLine: 4, import: 4, revokeTrial: [1, 4], correction: 5, join: 5, empNo: 5,
};
const examples: Role[] = ['产品', '产品', '开发', '测试组长', '开发组长', '管理员'];
for (const [action, thresholds] of Object.entries(matrix) as [Action, number | [number, number]][]) {
  for (const [index, required] of (Array.isArray(thresholds) ? thresholds : [thresholds]).entries()) {
    test(`F-02 ${action} 拒绝 ${required - 1} 级`, () => {
      const own = index === 0;
      const levels = { ...defaultRoleLevels, 产品: required === 1 ? 0 as const : 1 as const };
      const person: Person = { id: 'actor', name: '例', pool: '不占池', roles: [examples[required - 1]] };
      assert.throws(() => requirePermission(identify(person, levels), action, action, { own }), {
        status: 403, details: { required, have: required - 1, roles: person.roles },
      });
      assert.doesNotThrow(() => requirePermission(identify({ ...person, roles: [examples[required]] }, defaultRoleLevels), action, action, { own }));
    });
  }
}

test('D-96 L2 b4 变更和本次结论来自写入，按顺序且不同身份一致', async (t) => {
  const { call } = await start(t);
  const manager = '版本经理甲';
  const initial = await call('/queue');
  assert.deepEqual([initial.body.changes, initial.body.conclusions], [[], []]);
  const accept = await call('/items/SW-0006/accept', 'POST', {
    baseVersion: 34, startDate: '2027-03-04', reason: '排序会接纳', preconditions: '估算不变',
  }, manager);
  assert.equal(accept.status, 200);
  const urgent = await call('/items', 'POST', { baseVersion: 35, name: '急需求', type: '需求', urgency: '普通', cloud: '否' }, '产品甲');
  assert.equal(urgent.status, 200);
  const id = urgent.body.item.id;
  const path = '/items/' + id;
  assert.equal((await call(path, 'PATCH', { baseVersion: 36, devPeople: 3, devDaysEach: 4, earliestStart: '2027-03-04' }, '开发组长甲')).status, 200);
  assert.equal((await call(path, 'PATCH', { baseVersion: 37, testPeople: 1, testDaysEach: 2 }, '测试经理甲')).status, 200);
  assert.equal((await call(path + '/status', 'POST', { baseVersion: 38, status: '退回', reason: '缺验收标准' }, manager)).status, 200);
  assert.equal((await call(path + '/status', 'POST', { baseVersion: 39, status: '排队' }, manager)).status, 200);
  const reason = '急需求客户要求 3 月上线';
  const yieldParams = { baseVersion: 40, insertItemId: id, yieldItemId: 'SW-0006', reason };
  const before = await call('/queue');
  assert.equal((await call('/queue/yield?preview=true', 'POST', yieldParams, manager)).status, 200);
  assert.deepEqual((await call('/queue')).body.conclusions, before.body.conclusions);
  const result = await call('/queue/yield', 'POST', yieldParams, manager);
  assert.equal(result.status, 200);
  const writes = (await call('/changes?since=40')).body.entries;
  assert.deepEqual(writes.map((entry: { payload: Record<string, unknown> }) =>
    [entry.payload.insertItemId, entry.payload.preconditions]), [[undefined, null], [id, null]]);
  const queue = (await call('/queue', 'GET', undefined, manager)).body;
  assert.deepEqual(queue.changes, [{
    item: 'SW-0006', name: '15 人天的新事务', from: '27.03', to: '27.04',
    sources: [{ date: '2027-03-04', by: manager, reason, seq: 42 }],
  }]);
  assert.deepEqual(queue.conclusions, [
    '15 人天的新事务：确认排期，承诺 27.03，前提见答复',
    '急需求：退回产品补充，缺验收标准',
    '急需求：确认排期，承诺 27.03',
    '15 人天的新事务：让路，承诺 27.03 → 27.04',
  ]);
  const other = (await call('/queue', 'GET', undefined, '产品甲')).body;
  assert.deepEqual([other.changes, other.conclusions], [queue.changes, queue.conclusions]);
  const next = await call('/items/SW-0006/accept', 'POST', { baseVersion: 42, committedTrain: '27.05', reason: '晚一班' }, manager);
  assert.equal(next.status, 200);
  assert.equal((await call('/queue')).body.conclusions.at(-1), '15 人天的新事务：重新确认排期，承诺 27.04 → 27.05');
});

test('D-96 只查七个日历日，累计变更、排除回原值、记录导入和云侧来源', async (t) => {
  const { call, store } = await start(t);
  const entry = (day: string, target: string, payload: Record<string, unknown>, itemTrains: unknown[]) => ({
    at: day + 'T09:00:00+08:00', by: '姓名:版本经理甲', byName: '版本经理甲', roles: ['版本经理'],
    baseVersion: 34, client: 'web' as const, kind: 'item.update' as const, target: { type: 'item', id: target },
    payload, reason: '调整测试记录', effect: { itemTrains },
  });
  const change = (item: string, from: string | null, to: string, cloudToCheck?: [boolean, boolean]) =>
    ({ item, from, to, ...(cloudToCheck && { cloudToCheck }) });
  await store.appendEntries([
    entry('2027-02-25', 'SW-0003', {}, [change('SW-0003', '27.02', '27.03')]),
    entry('2027-02-26', 'SW-0001', {}, [change('SW-0001', '27.05', '27.03')]),
    entry('2027-02-27', 'SW-0002', {}, [change('SW-0002', null, '27.03')]),
    entry('2027-02-28', 'SW-0003', {}, [change('SW-0003', '27.03', '27.04')]),
    entry('2027-03-01', 'SW-0003', {}, [change('SW-0003', '27.04', '27.03')]),
  ]);
  const imported = entry('2027-03-02', 'SW-0001', { cloud: ['否', '是'] }, [
    change('SW-0001', '27.03', '27.04', [false, true]),
  ]);
  await store.appendEntries([imported], {
    ...imported, fileName: 'changes.xlsx', fileSize: 1, fileSha256: 'test', issues: [], summary: {}, effect: imported.effect,
  });
  const queue = (await call('/queue')).body;
  assert.deepEqual(queue.changes, [{
    item: 'SW-0001', name: '大需求 A', from: '27.05', to: '27.04', cloudToCheck: [false, true],
    sources: [
      { date: '2027-02-26', by: '版本经理甲', reason: '调整测试记录', seq: 36 },
      { date: '2027-03-02', by: '版本经理甲', reason: '调整测试记录', importId: 2 },
    ],
  }]);
  assert.deepEqual(queue.conclusions, []);
  assert.deepEqual((await call('/queue?asOf=2027-02-25')).body.changes.map((row: { item: string }) => row.item), ['SW-0003']);
});


test('F-09 / K-02 人力视图占用开始日跨窗口，叠加返回试算的条', async (t) => {
  const { call } = await start(t);
  const raw = (await call('/people-view?from=2027-03-08&to=2027-03-16')).body;
  const day = raw.days.find((row: { pool: string; date: string }) => row.pool === '开发' && row.date === '2027-03-08');
  assert.equal(Object.hasOwn(day, 'hypotheticalFree'), false);
  assert.equal(Object.hasOwn(day, 'trialOccupations'), false);
  assert.equal(day.occupations.find((entry: { name: string }) => entry.name === '需求 B').start, '2027-02-22');
  assert.equal(day.occupations.find((entry: { name: string }) => entry.name === '年度专项').itemType, '专项');
  const full = raw.days.find((row: { pool: string; date: string }) => row.pool === '测试' && row.date === '2027-03-16').occupations
    .find((entry: { phase: string }) => entry.phase === '全量测试');
  assert.equal(full.start, '2027-03-16');
  assert.equal(Object.hasOwn(full, 'itemType'), false);
  const saved = await call('/trials/saved', 'POST', {
    baseVersion: 34, itemId: 'SW-0006', dev: { people: 3, daysEach: 5 }, test: { people: 1, daysEach: 3 },
  }, '产品甲');
  assert.equal(saved.status, 200);
  const overlay = (await call('/people-view?overlay=true&from=2027-03-08&to=2027-03-15')).body;
  const first = overlay.days.find((row: { pool: string; date: string }) => row.pool === '开发' && row.date === '2027-03-08');
  assert.equal(first.hypotheticalFree, 0);
  assert.deepEqual(first.trialOccupations.map((row: { trialId: string; name: string; start: string; seats: number }) =>
    [row.trialId, row.name, row.start, row.seats]), [[saved.body.trialId, '15 人天的新事务', '2027-03-04', 3]]);
});


test('K-07 / F-13 D-99 接纳返回且记录开发 3 → 0、D-95 测试 2 → 2', async (t) => {
  const { call, store } = await start(t);
  const result = await call('/items/SW-0006/accept', 'POST', { baseVersion: 34, reason: 'D-99 测试' }, '版本经理甲');
  assert.equal(result.status, 200);
  const line = result.body.impact.trains.find((row: { train: string }) => row.train === '27.03');
  assert.deepEqual([line.devPeople, line.testPeople], [[3,0],[2,2]]);
  assert.deepEqual((await store.listEntries({ afterSeq: 34 }))[0].effect?.trains, result.body.impact.trains);
});

for (const sample of [
  { test: 'P-02', path: '/pool/leaves', method: 'POST', body: { person: '开发 6', from: '2027-03-22', to: '2027-03-26', note: '年假' }, train: '27.04', people: [4,3] },
  { test: 'P-04', path: '/pool/people/' + encodeURIComponent('姓名:开发 8'), method: 'PATCH',
    body: { leaveDate: '2027-03-31' }, train: '27.04', people: [4,3] },
  { test: 'P-05', path: '/pool/parallel', method: 'POST',
    body: { type: '问题处理', name: '3 月问题处理', pool: '开发', from: '2027-03-01', to: '2027-03-31', personDays: 46 }, train: '27.03', people: [3,1] },
]) test(sample.test + ' D-99 接口影响带班次还空人数', async (t) => {
  const { call } = await start(t);
  const result = await call(sample.path, sample.method, { ...sample.body, baseVersion: 34, reason: '核对人数' }, '开发经理甲');
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const line = result.body.impact.trains.find((row: { train: string }) => row.train === sample.train);
  assert.deepEqual(line.devPeople, sample.people);
  assert.deepEqual(line.testPeople, [2,2]);
});

test('D-99 独立试算名称持久化，未命名返回空，叠加用正式名称', async (t) => {
  const { call, store } = await start(t);
  const body = { dev: { people: 3, daysEach: 5 }, test: { people: 1, daysEach: 3 } };
  const named = await call('/trials/saved', 'POST', { ...body, name: '新接口演练', baseVersion: 34 }, '产品甲');
  const blank = await call('/trials/saved', 'POST', { ...body, baseVersion: 35 }, '产品甲');
  assert.equal(named.status, 200);
  assert.equal(blank.status, 200);
  assert.deepEqual((await store.listEntries({ afterSeq: 34 })).map((entry) => entry.payload.name), ['新接口演练', null]);
  assert.deepEqual((await call('/trials/saved')).body.trials.map((entry: { name: string | null }) => entry.name), ['新接口演练', null]);
  const overlay = await call('/people-view?overlay=true&to=2027-03-04');
  assert.deepEqual(overlay.body.days[0].trialOccupations.map((entry: { name: string | null }) => entry.name), ['新接口演练', null]);
  const revoked = await call('/trials/saved', 'DELETE', { trialId: named.body.trialId, baseVersion: 36, reason: '撤销核对' }, '产品甲');
  assert.equal(revoked.body.name, '新接口演练');
});

/** F-58 那份工作簿：27.03、27.04 的全量测试天数改成 4。 */
async function fullTestWorkbook(): Promise<Uint8Array<ArrayBuffer>> {
  const demo = await readWorkbook(readAsset('demo'));
  const workbook = new ExcelJS.Workbook();
  const copy = workbook.addWorksheet('班次参数');
  demo.getWorksheet('班次参数')!.eachRow((row, line) => {
    const values = (row.values as unknown[]).slice(1);
    if (line > 1 && ['27.03', '27.04'].includes(String(values[0]))) values[3] = 4;
    copy.addRow(values);
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

test('F-58 / H-52 / Codex-2 导入收到 preview=true 返回 400，不写库', async (t) => {
  // Codex 验收报告第 2 项：带原因的原来 200 且写库，不带原因的原来 500
  const { api, headers, store, sent, version } = await startAccounts(t, { empNos: { 开发经理乙: 'V201' } });
  const bytes = await fullTestWorkbook();
  for (const reason of ['27.03、27.04 全量测试多测一天', undefined]) {
    const [before, batches, notices] = [await version(), (await store.listImports()).length, sent.length];
    const form = new FormData();
    form.set('file', new File([bytes], '班次参数.xlsx'));
    form.set('baseVersion', String(before));
    if (reason) form.set('reason', reason);
    const response = await fetch(`${api}/imports?preview=true`, { method: 'POST', body: form, headers: headers('V201') });
    const body = await response.json() as any;
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.match(body.error.message, /^这个接口不支持预览/);
    assert.match(body.error.message, /dryRun=true/);
    assert.equal(await version(), before, '库版本不变');
    assert.equal((await store.listImports()).length, batches, '没有新批次');
    assert.equal(sent.length, notices, '没有通知');
  }
});

test('F-58 / H-52 / Codex-2 写接口逐个带 preview=true', async (t) => {
  // 从登记表取，不手写清单：支持预览的不被挡、不写库；不支持的 400，库版本不变、没有新批次、没有通知
  const { call, store, sent, version } = await startAccounts(t, { empNos: { 开发经理乙: 'V201' } });
  const before = await version();
  const [batches, inbox] = [(await store.listImports()).length, (await store.listNotifications('姓名:开发经理乙')).length];
  let unsupported = 0;
  // 每段几选一的都展开，“*”填一个编号
  const paths = (pattern: string) => pattern.split('/').reduce<string[]>((heads, part) =>
    heads.flatMap((head) => (part === '*' ? ['X-1'] : part.split('|')).map((one) => head ? `${head}/${one}` : one)), ['']);
  for (const route of writeRoutes) for (const method of route.method.split('|')) for (const path of paths(route.path)) {
    const label = `${method} /${path}`;
    const result = await call(`/${path}?preview=true`, 'V201', method, { baseVersion: before });
    const rejected = result.status === 400 && /^这个接口不支持预览/.test(result.body.error?.message ?? '');
    assert.equal(rejected, !route.preview, `${label} ${result.status} ${JSON.stringify(result.body.error)}`);
    if (!route.preview) unsupported++;
    assert.equal(await version(), before, `${label} 库版本不变`);
    assert.equal((await store.listImports()).length, batches, `${label} 没有新批次`);
    assert.equal(sent.length, 0, `${label} 没有通知`);
    assert.equal((await store.listNotifications('姓名:开发经理乙')).length, inbox, `${label} 没有站内通知`);
  }
  assert.ok(unsupported >= 2, '至少有导入、标已读两个不支持');
  // 支持预览的照旧 200：挑一个带全请求体的
  const preview = await call('/calendar/trains/27.04?preview=true', 'V201', 'PUT', { baseVersion: before, fullTestDays: 4 });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(await version(), before);
});
