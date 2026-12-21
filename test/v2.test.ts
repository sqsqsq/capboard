import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { readAsset } from '../src/assets.ts';
import { largestRemainder, splitDays } from '../src/core/quantities.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { replay } from '../src/data/replay.ts';
import { defaultRoleLevels } from '../src/core/role-levels.ts';
import { convertV1 } from '../src/core/v1-conversion.ts';
import { poolCapacity } from '../src/core/pool-capacity.ts';
import { mergePoolShortages } from '../src/core/pool-impact.ts';
import { calculateCalendar } from '../src/core/calendar.ts';
import { forecastsFor } from '../src/core/assignment-forecast.ts';
import type { Item } from '../src/core/model.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { migrateV1 } from '../src/server/ops/migrate-v1.ts';
import { dailyTasks } from '../src/server/daily-tasks.ts';
import { createNotifier } from '../src/server/providers.ts';
import { createViewReader } from '../src/server/views.ts';
import { readWorkbook } from '../src/io/read-xlsx.ts';
import { config, d1Entries, extraEntry } from './support/d1.ts';
import { advanceD1ToMarch9 } from './support/d1-dates.ts';
import baseline0304 from './fixtures/v110-0304.json' with { type: 'json' };
import baseline0309 from './fixtures/v110-0309.json' with { type: 'json' };
import { swapApi, swapData, task, personId, leader } from './support/swap.ts';
import { homeCards, homeCardTitle } from '../src/web/cards.ts';
import { canSwap, candidates, previewSwap, selectedSwapSupports, swapNeedsReason, swapPayload, swapPreviewLines, swapReceipt, swapSupports } from '../src/web/swap-view.ts';
import { myGroups, navigationFor } from '../src/web/navigation.ts';
import { auditConclusion, boardConclusion, capacityConclusion, calendarConclusion, importConclusion, myGroupConclusion, myTaskConclusion, poolsConclusion, queueConclusion, roleLevelsConclusion, rosterConclusion } from '../src/web/page-conclusions.ts';
import { rowFields } from '../src/web/intent-view.ts';
import { whatLines } from '../src/web/audit-view.ts';
import { oldWordMatches, withoutUserText } from './support/plain-language.ts';

async function instance(t: TestContext, demo = true, initialDate = '2027-03-04') {
  let today = initialDate;
  const clock = createClock(undefined, () => new Date(`${today}T02:00:00Z`));
  const store = await SQLiteStore.open(':memory:', clock);
  if (demo) {
    const { entries, batch, supplement } = await demoData(config);
    await store.resetDemo(entries, batch, supplement);
  }
  const server = createApplication({ store, clock, calendar: config, instance: '体验', logError: (_, error) => t.diagnostic(String(error)) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  const url = `http://127.0.0.1:${address.port}/api/v1`;
  async function call(path: string, method = 'GET', data?: object, user?: string) {
    return fetch(url + path, { method, body: data ? JSON.stringify(data) : undefined,
      headers: { ...(user ? { 'X-Capboard-User': encodeURIComponent(user) } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) } });
  }
  async function upload(bytes: Uint8Array, preview: boolean, baseVersion = 0, user?: string) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)]), 'd1.xlsx');
    if (!preview) { form.append('baseVersion', String(baseVersion)); form.append('reason', '导入演示数据'); }
    return fetch(url + (preview ? '/imports?dryRun=true' : '/imports'), { method: 'POST', body: form,
      headers: user ? { 'X-Capboard-User': encodeURIComponent(user) } : {} });
  }
  return { call, upload, store, clock, onDate: (date: string) => { today = date; } };
}

async function v110Comparison(d1: Awaited<ReturnType<typeof instance>>) {
  const paths = ['/overview', '/capacity?level=pool', '/capacity?level=person', '/board', '/pools'];
  const entries = await Promise.all(paths.map(async (path) => {
    const response = await d1.call(path);
    assert.equal(response.status, 200, path);
    const body = await response.json();
    // 版本号与最近一次写入、导入的时间戳属于响应元数据。今天仍参与比较。
    delete body.dataVersion;
    delete body.asOf?.lastWriteAt;
    delete body.asOf?.lastImportAt;
    return [path, body];
  }));
  return Object.fromEntries(entries);
}

test('F-63 / V-32 1.1.0 和 1.2.0 的数逐字段相同', async (t) => {
  for (const date of ['0304', '0309']) {
    const d1 = await instance(t);
    if (date === '0309') await advanceD1ToMarch9(d1);
    const actual = await v110Comparison(d1);
    const expected = date === '0304' ? baseline0304 : baseline0309;
    assert.deepEqual(actual, expected);
    actual['/overview'].trains[0].riskCount += 1;
    assert.throws(() => assert.deepEqual(actual, expected));
  }
});

const replacePerson = (id: string, name: string) => ({ id, named: [personId(name)], owner: personId(name) });
const trialDates = (result: any, id: string) => result.trial.assignments.find((row: any) => row.id === id)?.dates;
const dailyPct = (day: any, name: string) => day.persons[personId(name)].occ.reduce((sum: number, occ: any) => sum + occ.pct, 0);

test('F-67 / V-23 / V-24 换人以后的数和冻结的昨天', async (t) => {
  const env = await instance(t);
  const api = await swapData(env);
  const path = '/items/SW-0013/assignments';
  const body = { assignments: [replacePerson(api.k, '开发 7')] };
  const getDay = () => api.get('/capacity?from=2027-03-08&to=2027-03-08&level=person');
  const before = await getDay();
  const others = await Promise.all(api.ids.slice(0, 3).map(api.row));
  const version = await env.store.currentVersion();
  const preview = await api.post(`${path}?preview=true`, body);
  assert.equal(await env.store.currentVersion(), version);
  const saved = await api.post(path, body);
  assert.deepEqual(saved.trial, preview.trial);
  assert.equal(await env.store.currentVersion(), version + 1);
  assert.equal((await env.store.listEntries({})).at(-1)?.kind, 'assign.save');
  const current = await api.row(api.k);
  assert.deepEqual([current.owner, !!current.forced, current.actualStart, current.remaining, current.remainingAsOf, current.forecast.to, current.forecast.train],
    [personId('开发 7'), false, '2027-03-08', 3, '2027-03-09', '2027-03-12', '27.03']);
  assert.deepEqual(await Promise.all(api.ids.slice(0, 3).map(api.row)), others);
  assert.deepEqual((await getDay()).days, before.days);
  const after = await api.get('/capacity?from=2027-03-09&to=2027-03-12&level=person');
  assert.deepEqual(after.days.map((day: any) => [dailyPct(day, '开发 6'), dailyPct(day, '开发 7'), day.pools['P-001'].remaining]),
    [[100, 20, 1.8], [100, 20, 1.8], [100, 20, 2.8], [100, 20, 2.8]]);
  assert.deepEqual(saved.notices.map((note: any) => [note.to.name, note.kinds, note.title]), [
    ['开发 7', ['assign-changed'], '需求 K 的开发安排给你了'], ['开发 6', ['assign-changed'], '需求 K 的开发换给开发 7 了，你不用再做'],
  ]);
});

test('F-67 / V-25 没开始的任务只换人，日子不变', async (t) => {
  const api = await swapData(await instance(t), false);
  const before = await api.row(api.k);
  const cap = await api.get(capacityForSwap);
  const body = { assignments: [replacePerson(api.k, '开发 7')] };
  const preview = await api.post('/items/SW-0013/assignments?preview=true', body);
  const saved = await api.post('/items/SW-0013/assignments', body);
  const after = await api.row(api.k);
  assert.deepEqual([after.planned, after.manualStart, after.forecast.days], [before.planned, before.manualStart, before.forecast.days]);
  assert.deepEqual(trialDates(preview, api.k), after.forecast.days);
  assert.deepEqual(trialDates(saved, api.k), after.forecast.days);
  const receipt = swapReceipt(saved.item, before, { id: personId('开发 6'), name: '开发 6' }, { id: personId('开发 7'), name: '开发 7' }, saved, cap, '2027-03-04', calculateCalendar(config, new Map()).workdays.days);
  assert.equal(receipt.text, '已把需求 K 的开发从开发 6 换成开发 7，3 月 8 日起。开发 6 这几天 120% → 100%。');
});

test('F-67 / V-27 仍然安排要原因，换下的人不收超额安排通知', async (t) => {
  const env = await instance(t);
  const api = await swapData(env);
  const body = { assignments: [replacePerson(api.k, '开发 1')] };
  const version = await env.store.currentVersion();
  const refused = await api.post('/items/SW-0013/assignments', body, leader, 422);
  assert.equal(refused.error.message, '人手不够：3 月 9 日开发 1 还有 0%，要 20%');
  await api.post('/items/SW-0013/assignments/force', body, leader, 422);
  assert.equal(await env.store.currentVersion(), version);
  const saved = await api.post('/items/SW-0013/assignments/force', { ...body, reason: '只有他熟' });
  assert.equal((await env.store.listEntries({})).at(-1)?.kind, 'assign.force');
  const notes = new Map(saved.notices.map((note: any) => [note.to.name, note]));
  const old = notes.get('开发 6') as any;
  const next = notes.get('开发 1') as any;
  assert.deepEqual(old.kinds, ['assign-changed']);
  assert.match(old.title, /^需求 K 的开发换给开发 1 了，你不用再做/);
  assert.ok(next.kinds.includes('forced'));
  assert.match(next.body, /需求 K 的开发安排给你了（超额安排）/);
  const audit = await api.get(`/audit?target=${encodeURIComponent('item:SW-0013')}`);
  const forced = audit.rows.find((row: any) => row.kind === 'assign.force');
  assert.ok(forced);
  const lines = whatLines(forced);
  assert.ok(lines.includes('超额安排，原因：只有他熟'));
  assert.ok(lines.some((line) => /指定的人：开发 6 → 开发 1/.test(line)));
  assert.deepEqual(oldWordMatches(lines.join('\n')), []);
  assert.deepEqual(oldWordMatches(saved.notices.map((note: any) => `${note.title}\n${note.body ?? ''}`).join('\n')), []);
  const cap = await api.get('/capacity?from=2027-03-09&to=2027-03-12&level=person');
  assert.deepEqual(cap.days.map((day: any) => [dailyPct(day, '开发 6'), dailyPct(day, '开发 1')]), Array(4).fill([100, 120]));
});

test('F-63 / H-58 写入失败的句子使用新叫法', async (t) => {
  const env = await instance(t);
  const api = swapApi(env);
  const version = await env.store.currentVersion();
  const manager = '开发经理乙';
  const cases: [string, object][] = [
    ['/items/SW-0006/reject', {}],
    ['/items/SW-0001/assignments', { assignments: [replacePerson('SW-0001-1', '小王')] }],
    ['/pools', { name: '开发甲组', category: '开发', side: '端侧', source: '按成员' }],
    ['/pool/leaves', { person: '产品甲', from: '2027-03-04', to: '2027-03-05', note: '请假' }],
    ['/pool/parallel', { type: '未知', poolId: 'P-001', from: '2027-03-04', to: '2027-03-05', personDays: 1 }],
    ['/queue/order', { ids: [] }],
    ['/trains/27.03/boarding', { itemId: 'SW-0003', boarded: true }],
    ['/corrections', { target: { type: 'assignment', id: 'SW-0001-1' }, date: '2027-03-04', fields: { actualStart: '2027-03-04' }, reason: '核对' }],
  ];
  for (const [path, body] of cases) {
    const result = await api.post(path, body, manager, 422);
    assert.deepEqual(oldWordMatches(result.error.message), [], `${path} ${result.error.message}`);
  }
  assert.equal(await env.store.currentVersion(), version);
  const changed = await env.call('/items/SW-0006', 'PATCH', { baseVersion: version, dependency: '新依赖' }, '产品甲');
  assert.equal(changed.status, 200);
  const stale = await env.call('/items/SW-0006', 'PATCH', { baseVersion: version, dependency: '过期输入' }, '产品甲');
  assert.equal(stale.status, 409);
  const error = (await stale.json()).error;
  assert.deepEqual(oldWordMatches(error.message), []);
  assert.deepEqual(oldWordMatches(error.details.conflicts.map((row: any) => row.text).join('\n')), []);
});

test('F-67 / V-28 已分配的配合测试仅在明确提交时换人', async (t) => {
  for (const include of [true, false]) {
    const api = swapApi(await instance(t));
    const names = ['开发 1', '开发 3', '开发 7'].map(personId);
    const assignments = [{ id: 'SW-0001-1', named: names }, ...(include ? [{ id: 'SW-0001-3', named: names }] : [])];
    const saved = await api.post('/items/SW-0001/assignments', { assignments });
    const dev = await api.row('SW-0001-1');
    const support = await api.row('SW-0001-3');
    assert.deepEqual([dev.named, dev.forecast.to, support.named, support.forecast.from, support.forecast.to],
      [names, '2027-03-18', include ? names : ['开发 1', '开发 2', '开发 3'].map(personId), '2027-03-19', '2027-04-09']);
    const phase = include ? '开发、配合测试' : '开发';
    assert.deepEqual(saved.notices.map((note: any) => [note.to.name, note.title]), [
      ['开发 1', `大需求 A 的${phase}改了安排`], ['开发 7', `大需求 A 的${phase}安排给你了`], ['开发 2', `大需求 A 的${phase}换给开发 7 了，你不用再做`],
    ]);
    if (!include) {
      await api.post('/items/SW-0001/assignments', { assignments: [{ id: dev.id, named: ['开发 1', '开发 3', '开发 8'].map(personId) }] });
      assert.deepEqual((await api.row(support.id)).named, support.named);
    }
  }
  const api = swapApi(await instance(t));
  const id = await api.add('需求 L', [task('开发 6', 100, 3), task('测试 3', 100, 2, { phase: '测试', pool: 'P-002' })]);
  await api.post(`/items/${id}/assignments`, { assignments: [replacePerson(`${id}-1`, '开发 7')] });
  const support = (await api.get(`/items/${id}`)).item.assignments.find((one: any) => one.phase === '配合测试');
  assert.deepEqual([support.named, support.owner, support.confirmed], [[personId('开发 7')], personId('开发 7'), false]);
});

test('F-67 / H-79 只换负责人，工期不动且通知交接双方', async (t) => {
  const api = swapApi(await instance(t));
  const result = await api.post('/items/SW-0001/assignments', { assignments: [{ id: 'SW-0001-1', owner: personId('开发 2') }] });
  assert.equal((await api.row('SW-0001-1')).forecast.to, '2027-03-18');
  assert.deepEqual(result.notices.map((note: any) => [note.to.name, note.kinds, note.title]), [
    ['开发 1', ['assign-changed'], '大需求 A 的开发改由开发 2 负责，你接着做，开始、完成由开发 2 点'],
    ['开发 2', ['assign-changed'], '大需求 A 的开发改由你负责，开始、完成由你点'],
  ]);
});

test('F-67 / V-29 / V-30 / V-31 不能跨组、不能给按人数算的组指定人，已开始的任务仍受原有限制', async (t) => {
  const env = await instance(t);
  const api = swapApi(env);
  const version = await env.store.currentVersion();
  const fields = { assignments: [{ id: 'SW-0008-1', named: [personId('接入组长甲')] }] };
  assert.equal((await api.post('/items/SW-0008/assignments', fields, leader, 422)).error.message, '接入组按人数算，不能指定人');
  const cross = await api.post('/items/SW-0001/assignments', { assignments: [replacePerson('SW-0001-1', '小王')] }, leader, 422);
  assert.equal(cross.error.message, '小王在云组，不能直接接开发甲组的任务');
  const path = '/items/SW-0001/assignments';
  for (const field of [{ phase: '测试' }, { pool: 'P-006' }, { side: '云侧' }, { personDays: 42 }, { manualStart: '2027-03-08' }, { predecessors: [] }, { confirmed: false }]) {
    await api.post(path, { assignments: [{ id: 'SW-0001-1', ...field }] }, leader, 422);
    assert.equal(await env.store.currentVersion(), version);
  }
  await api.post(path, { assignments: [], remove: ['SW-0001-1'] }, leader, 422);
  assert.equal(await env.store.currentVersion(), version);
});

test('F-67 / A-24 换人要 3 级', async (t) => {
  const api = await swapData(await instance(t));
  const body = { assignments: [replacePerson(api.k, '开发 7')] };
  for (const [person, level] of [['开发 6', 2], ['产品甲', 1]] as const) {
    const denied = await api.post('/items/SW-0013/assignments', body, person, 403);
    assert.match(denied.error.message, new RegExp(`^换人要 3 级：.+（名单里有 .+）。你现在 ${level} 级。$`));
  }
  await api.post('/items/SW-0013/assignments', body, '测试经理甲');
});

async function checkSwapPreview(api: ReturnType<typeof swapApi>, before: any, preview: any, saved: any, today: string) {
  const after = await api.get('/capacity?from=2027-03-04&to=2027-04-30&level=person');
  const rows = new Map<string, any>(preview.item.assignments.map((row: any) => [row.id, row]));
  const changes = new Map<string, any>(preview.trial.assignments.map((placement: any) => [placement.id, placement]));
  const actualRows = (await api.get(`/items/${saved.item.id}`)).item.assignments;
  for (const [id, placement] of changes) {
    const forecast = actualRows.find((row: any) => row.id === id).forecast;
    assert.deepEqual(placement.dates.filter((date: string) => date >= today), forecast.days, id);
  }
  for (const day of before.days) {
    if (day.date < today) continue;
    const actual = after.days.find((one: any) => one.date === day.date);
    for (const [person, load] of Object.entries<any>(day.persons)) {
      const retained = load.occ.filter((occ: any) => !changes.has(occ.src));
      const added = [...changes.values()].flatMap((placement) => {
        const row = rows.get(placement.id);
        return row?.named?.includes(person) && placement.dates.includes(day.date) ? [{ src: row.id, pct: row.pct, poolId: row.poolId }] : [];
      });
      const order = (a: any, b: any) => a.src.localeCompare(b.src);
      assert.deepEqual([...retained, ...added].sort(order), actual.persons[person].occ.toSorted(order), `${day.date} ${person}`);
    }
  }
}

const capacityForSwap = '/capacity?from=2027-03-04&to=2027-04-30&level=person';

test('F-67 / V-26 ①～④ 换人同时改变剩余天数，预计变化才要原因', async (t) => {
  for (const [remaining, end, train] of [[undefined, '2027-03-12', '27.03'], [4, '2027-03-15', '27.03'], [5, '2027-03-16', '27.04']] as const) {
    const env = await instance(t);
    const api = await swapData(env);
    const before = await api.get(capacityForSwap);
    const version = await env.store.currentVersion();
    const row = { ...replacePerson(api.k, '开发 7'), ...(remaining == null ? {} : { remaining }) };
    const body = { assignments: [row] };
    const preview = await api.post('/items/SW-0013/assignments?preview=true', body);
    assert.equal(trialDates(preview, api.k)?.at(-1), end);
    if (remaining === 5) {
      await api.post('/items/SW-0013/assignments', body, leader, 422);
      assert.equal(await env.store.currentVersion(), version);
    }
    const saved = await api.post('/items/SW-0013/assignments', { ...body, ...(remaining === 5 ? { reason: '开发 7 要先看代码' } : {}) });
    assert.deepEqual([(await api.row(api.k)).forecast.to, (await api.row(api.k)).forecast.train], [end, train]);
    await checkSwapPreview(api, before, preview, saved, '2027-03-09');
  }
});

test('F-67 / V-26 ⑤⑦ 前段改长，实际提交的后段检查真冲突', async (t) => {
  for (const submittedTest of [false, true]) {
    const env = await instance(t);
    const api = swapApi(env);
    const before = await api.get(capacityForSwap);
    const version = await env.store.currentVersion();
    const path = '/items/SW-0001/assignments';
    const assignments = [{ id: 'SW-0001-1', remaining: 13, named: ['开发 1', '开发 3', '开发 7'].map(personId) },
      ...(submittedTest ? [replacePerson('SW-0001-2', '测试 3')] : [])];
    const body = { assignments, reason: '前段改长' };
    if (submittedTest) {
      for (const url of [`${path}?preview=true`, path]) {
        const denied = await api.post(url, body, leader, 422);
        assert.equal(denied.error.message, '人手不够：4 月 14 日测试还可安排 0 人，要 1 人');
      }
      assert.equal(await env.store.currentVersion(), version);
    }
    const savePath = submittedTest ? `${path}/force` : path;
    const preview = await api.post(`${savePath}?preview=true`, body);
    assert.deepEqual(['SW-0001-1', 'SW-0001-2', 'SW-0001-3'].map((id) => [trialDates(preview, id)?.[0], trialDates(preview, id)?.at(-1)]),
      [['2027-03-04', '2027-03-23'], ['2027-03-24', '2027-04-14'], ['2027-03-24', '2027-04-14']]);
    assert.ok(preview.impact.newOverloads.some((overload: any) => overload.pool === 'P-002' && overload.date === '2027-04-14' && overload.shortage === 1));
    const saved = await api.post(savePath, body);
    await checkSwapPreview(api, before, preview, saved, '2027-03-04');
    assert.equal((await api.row('SW-0001-3')).forced, undefined);
  }
});

test('F-67 / V-26 ⑥ 测试换给测试 2，跟前段移动后按实际日子查冲突', async (t) => {
  const env = await instance(t);
  const api = swapApi(env);
  const id = await api.add('前段变化的需求', [task('开发 6', 100, 1), task('测试 3', 100, 1, { phase: '测试', pool: 'P-002' })]);
  await api.post(`/assignments/${id}-1/start`, {}, '开发 6');
  const before = await api.get(capacityForSwap);
  const version = await env.store.currentVersion();
  const path = `/items/${id}/assignments`;
  const body = { assignments: [{ id: `${id}-1`, remaining: 2 }, replacePerson(`${id}-2`, '测试 2')], reason: '前段改长' };
  for (const url of [`${path}?preview=true`, path]) {
    const denied = await api.post(url, body, leader, 422);
    assert.equal(denied.error.message, '人手不够：3 月 9 日测试 2 还有 0%，要 100%');
  }
  assert.equal(await env.store.currentVersion(), version);
  const preview = await api.post(`${path}/force?preview=true`, body);
  assert.equal(trialDates(preview, `${id}-1`)?.at(-1), '2027-03-08');
  assert.deepEqual(trialDates(preview, `${id}-2`), ['2027-03-09']);
  const saved = await api.post(`${path}/force`, body);
  await checkSwapPreview(api, before, preview, saved, '2027-03-04');
  assert.equal(dailyPct((await api.get(capacityForSwap)).days.find((day: any) => day.date === '2027-03-09'), '测试 2'), 200);
});

test('F-67 / V-26 ⑧ 周日只换负责人，剩余天数不少一天', async (t) => {
  const env = await instance(t);
  const api = swapApi(env);
  env.onDate('2027-03-05');
  await api.post('/assignments/SW-0003-1/finish', {}, '开发 5');
  env.onDate('2027-03-07');
  const path = '/items/SW-0001/assignments';
  const body = { assignments: [{ id: 'SW-0001-1', owner: personId('开发 2') }] };
  const preview = await api.post(`${path}?preview=true`, body);
  const saved = await api.post(path, body);
  assert.equal(trialDates(preview, 'SW-0001-1')?.at(-1), '2027-03-18');
  assert.equal(trialDates(saved, 'SW-0001-1')?.at(-1), '2027-03-18');
  const after = await api.row('SW-0001-1');
  assert.deepEqual([after.forecast.to, after.remaining], ['2027-03-18', 9]);
});

test('F-67 / V-26 需求 B 的跟测行是被动跟随，明确提交以后才拦冲突', async (t) => {
  const env = await instance(t);
  const api = swapApi(env);
  await api.add('开发 5 的另一条任务', [task('开发 5', 100, 1, { manualStart: '2027-03-11' })]);
  const before = await api.get(capacityForSwap);
  const version = await env.store.currentVersion();
  const path = '/items/SW-0003/assignments';
  const dev = { id: 'SW-0003-1', remaining: 2 };
  const testing = replacePerson('SW-0003-2', '测试 3');
  const one = await api.post(`${path}?preview=true`, { assignments: [dev] });
  const two = await api.post(`${path}?preview=true`, { assignments: [dev, testing] });
  for (const preview of [one, two]) {
    assert.deepEqual(trialDates(preview, 'SW-0003-3'), ['2027-03-09', '2027-03-10', '2027-03-11']);
    assert.ok(preview.impact.newOverloads.some((row: any) => row.person === personId('开发 5') && row.date === '2027-03-11'));
  }
  await api.post(`${path}?preview=true`, { assignments: [dev, testing, { id: 'SW-0003-3', named: [personId('开发 5')] }] }, leader, 422);
  assert.equal(await env.store.currentVersion(), version);
  const saved = await api.post(path, { assignments: [dev, testing] });
  await checkSwapPreview(api, before, two, saved, '2027-03-04');
  assert.equal((await api.row('SW-0003-3')).forced, undefined);
});

test('F-67 / V-33 没开始的换人，三种情形', async (t) => {
  for (const scenario of ['future', 'manual', 'late', 'late-free'] as const) {
    const env = await instance(t);
    const api = swapApi(env);
    const future = scenario === 'future';
    const manual = scenario === 'manual';
    const id = await api.add(`未开始的任务 ${scenario}`, [task(future ? '开发 5' : '开发 6', future ? 100 : 20, future ? 2 : 1,
      manual ? { manualStart: '2027-03-08' } : {})]);
    if (scenario === 'late' || scenario === 'late-free') await api.add('开发 7 的另一条任务', [task('开发 7', 100, 5, { manualStart: '2027-03-09' })]);
    if (!future) await advanceD1ToMarch9(env);
    const beforeRow = await api.row(`${id}-1`);
    const before = await api.get(capacityForSwap);
    const path = `/items/${id}/assignments`;
    const body = { assignments: [replacePerson(`${id}-1`, future ? '开发 1' : scenario === 'late-free' ? '开发 8' : '开发 7')], reason: '换人算例' };
    const forced = future || scenario === 'late';
    const normal = await api.post(`${path}?preview=true`, body, leader, forced ? 422 : 200);
    const preview = await api.post(`${path}/force?preview=true`, body);
    const dates = trialDates(preview, `${id}-1`);
    assert.deepEqual([dates[0], dates.at(-1)], future ? ['2027-03-11', '2027-03-12'] : ['2027-03-09', '2027-03-15']);
    if (!forced) assert.deepEqual(trialDates(normal, `${id}-1`), dates);
    const saved = await api.post(forced ? `${path}/force` : path, body);
    const after = await api.row(`${id}-1`);
    assert.deepEqual(after.planned, beforeRow.planned);
    assert.equal(after.manualStart, manual ? '2027-03-09' : undefined);
    const oldName = future ? '开发 5' : '开发 6';
    const newName = future ? '开发 1' : scenario === 'late-free' ? '开发 8' : '开发 7';
    const receipt = swapReceipt(saved.item, beforeRow, { id: personId(oldName), name: oldName }, { id: personId(newName), name: newName }, saved,
      before, future ? '2027-03-04' : '2027-03-09', calculateCalendar(config, new Map()).workdays.days, forced);
    assert.ok(receipt.text.startsWith(`已把未开始的任务 ${scenario} 的开发从${oldName} 换成${newName}，${future ? '3 月 11 日' : '3 月 9 日'}起。`), receipt.text);
    await checkSwapPreview(api, before, preview, saved, future ? '2027-03-04' : '2027-03-09');
  }
});

test('F-67 随机一次改几行，预览就是保存以后的样子', async (t) => {
  let successful = 0;
  for (const seed of [7, 29, 71, 131]) {
    let state = seed;
    const rand = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
    const pick = <T,>(values: readonly T[]): T => values[Math.floor(rand() * values.length)];
    const env = await instance(t);
    const api = swapApi(env);
    const people = new Map<string, string[]>();
    for (const one of (await api.get('/people')).people) if (one.poolId) people.set(one.poolId, [...people.get(one.poolId) ?? [], one.id]);
    const randomTask = (phase: string, pool: string) => {
      const members = people.get(pool)!;
      const id = pick(members);
      return { phase, pool, people: 1, pct: pick([50, 100]), personDays: pick([1, 2, 3]), named: [id], owner: id, confirmed: true, side: '端侧' };
    };
    const items = ['SW-0001'];
    for (let i = 0; i < 3; i++) {
      const created = await api.post('/items', { name: `随机 ${seed}-${i}`, totalPersonDays: 10 }, '产品甲');
      const id = created.item.id;
      const rows = [...(rand() < 0.5 ? [randomTask('设计', 'P-005')] : []), randomTask('开发', 'P-001'),
        ...(rand() < 0.5 ? [randomTask('开发', 'P-006')] : []), randomTask('测试', 'P-002')];
      const response = await env.call(`/items/${id}/accept`, 'POST', { baseVersion: await env.store.currentVersion(), committedTrain: '27.05',
        assignments: rows, reason: '随机算例' }, leader);
      if (response.status !== 200) continue;
      const result = await response.json();
      items.push(id);
      const support = result.item.assignments.find((one: any) => one.phase === '配合测试');
      if (support && rand() < 0.65) await api.post(`/items/${id}/assignments/force`, { assignments: [{ id: support.id, confirmed: true }], reason: '随机算例' });
    }
    for (const today of ['2027-03-04', '2027-03-05', '2027-03-07', '2027-03-08', '2027-03-09', '2027-03-10', '2027-03-11']) {
      env.onDate(today);
      const id = pick(items);
      const item = (await api.get(`/items/${id}`)).item;
      const live = item.assignments.filter((row: any) => row.confirmed && !row.forecast?.finished && !row.cancelledOn && row.named?.length);
      if (!live.length) continue;
      const chosen = live.filter(() => rand() < 0.5);
      if (!chosen.length) chosen.push(pick(live));
      const edits = chosen.map((row: any) => {
        const peopleInGroup = people.get(row.poolId)!;
        const next = peopleInGroup.filter((id) => !row.named.includes(id));
        const replacement = next.length ? pick(next) : row.named[0];
        const named = row.named.map((id: string, i: number) => i === 0 ? replacement : id);
        return { id: row.id, named, owner: named.includes(row.owner) ? row.owner : replacement,
          ...(row.actualStart && rand() < 0.5 ? { remaining: Math.floor(rand() * 7) } : {}),
          ...(!row.actualStart && row.phase !== '配合测试' && rand() < 0.4 ? { personDays: pick([1, 2, 3, 4]) * row.people } : {}) };
      });
      const path = `/items/${id}/assignments`;
      const payload = { baseVersion: await env.store.currentVersion(), assignments: edits, reason: '随机算例' };
      const ordinary = await env.call(`${path}?preview=true`, 'POST', payload, leader);
      const normal = ordinary.status === 200;
      const response = normal ? ordinary : await env.call(`${path}/force?preview=true`, 'POST', payload, leader);
      if (response.status !== 200) continue;
      const preview = await response.json();
      if (!preview.trial) continue;
      const before = await api.get(capacityForSwap);
      const saved = await api.post(normal ? path : `${path}/force`, { assignments: edits, reason: '随机算例' });
      await checkSwapPreview(api, before, preview, saved, today);
      const after = (await api.get(`/items/${id}`)).item;
      const edited = new Set(edits.map((row: any) => row.id));
      const cap = await api.get(capacityForSwap);
      // 只有实际提交的行受普通安排冲突门槛约束。未提交的配合测试可以被动跟随；
      // 如果和提交行在同组或同人同日叠加，提交行查到的余量已经包含它。
      const overlaps = after.assignments.filter((row: any) => edited.has(row.id)).flatMap((row: any) => cap.days.flatMap((day: any) => {
        if (day.date < today || !row.forecast?.days.includes(day.date)) return [];
        return [...(day.pools[row.poolId].remaining < 0 ? [`${day.date} ${row.poolId}`] : []),
          ...row.named.filter((id: string) => day.persons[id].occupied > day.persons[id].cap).map((id: string) => `${day.date} ${id}`)];
      }));
      if (normal) assert.deepEqual(overlaps, [], `${seed} ${today} ${id}`);
      else assert.ok(overlaps.length > 0, `${seed} ${today} ${id} 普通排期被拦，强制保存却没有超出`);
      successful++;
    }
  }
  assert.ok(successful >= 10, `实际验证 ${successful} 次保存`);
});

async function homeOf(env: Awaited<ReturnType<typeof instance>>, user: string) {
  const get = async (path: string) => {
    const response = await env.call(path, 'GET', undefined, user);
    assert.equal(response.status, 200, path);
    return response.json();
  };
  const [session, people, board, mine, capacity, load, overview, readiness, permissions, calendar] = await Promise.all([
    get('/session'), get('/people'), get('/board?types=需求,专项,穿刺'), get('/me/assignments'), get('/capacity'), get('/capacity/load?days=10'), get('/overview'), get('/readiness'), get('/permissions'), get('/calendar'),
  ]);
  const actor = session.person ?? people.people.find((person: any) => person.name === user);
  const queue = actor.roles.includes('开发经理') ? await get('/queue') : undefined;
  const testDays = capacity.trains.filter((train: any) => train.fullTestDays.some((date: string) => load.days.includes(date))).flatMap((train: any) => train.fullTestDays);
  const personCapacity = await get(`/capacity?level=person&from=${capacity.asOf.today}&to=${[...testDays, ...load.days].sort().at(-1)}`);
  return homeCards({ actor, roles: actor.roles, level: session.level ?? actor.level, people: people.people, items: board.items,
    mine: mine.assignments, pools: capacity.pools, today: capacity.asOf.today, queue, capacity, load, overview, readiness, permissions, personCapacity,
    workdays: calculateCalendar(calendar.config, new Map()).workdays.days });
}

test('F-64 / H-61 / H-62 / H-63 首页自己的任务和接下来的安排', async (t) => {
  const env = await instance(t);
  const mine = await homeOf(env, '开发 5');
  assert.deepEqual(mine.today.map((row) => row.title), ['正在做需求 B 的开发，预计 3 月 5 日做完']);
  assert.deepEqual(mine.watch.map((row) => row.title), ['接下来：需求 B 的配合测试 3 月 8 日开始']);
  assert.equal(mine.watch[0].body, '开发甲组 · 每天 100% · 到 3 月 10 日。测试 2 测的时候，你跟着改问题；测试做完自动结束，不用点。');
  const design = await homeOf(env, 'SE 1');
  assert.equal(design.today[0].title, '正在做需求 C 的设计，预计 3 月 8 日做完');
  assert.equal(design.watch[0].title, '2 个开发任务在等你的设计');
  const test = await homeOf(env, '测试 2');
  assert.equal(test.today.length, 0);
  assert.equal(test.watch[0].title, '接下来：需求 B 的测试 3 月 8 日开始');
  await advanceD1ToMarch9(env);
  const active = await homeOf(env, '开发 5');
  assert.equal(active.today.length, 0);
  assert.equal(active.empty, '今天没有要你在看板上点的，手里的活见下面。');
  assert.equal(active.watch[0].title, '你在跟需求 B 的配合测试，到 3 月 10 日');
  env.onDate('2027-03-10');
  await swapApi(env).post('/assignments/SW-0003-2/finish', { reportNo: 'R-SW-0003-2' }, '测试 2');
  env.onDate('2027-03-11');
  const finished = await homeOf(env, '开发 5');
  assert.equal(finished.today[0].title, '需求 B 的配合测试做完了，实际人天等你确认');
  assert.equal(finished.today[0].body, '按计划是 3 人天，对就确认，不对改一下。');
});

test('F-64 / H-77 参与的人的首页', async (t) => {
  const env = await instance(t);
  for (const name of ['开发 2', '开发 3']) {
    const home = await homeOf(env, name);
    assert.equal(home.today.length, 0);
    assert.equal(home.empty, '今天没有要你在看板上点的，手里的活见下面。');
    assert.deepEqual(home.watch.map((row) => row.title), ['你在做大需求 A 的开发，预计 3 月 18 日做完', '接下来：大需求 A 的配合测试 3 月 19 日开始']);
  }
});

test('F-64 / H-64 / H-65 / H-66 / H-67 / H-68 / H-69 / H-71 十角色首页的今天要做和准备清单', async (t) => {
  const env = await instance(t);
  for (const [name, titles] of [
    ['开发组长甲', ['需求 C 的开发还没定人', '准备清单还差 2 项']],
    ['接入组长甲', ['接入组 3 月 4～9 日每天超出 0.1 人的工作量', '正在做需求 F 的开发，预计 3 月 9 日做完', '正在做配置 E 的开发，预计 3 月 10 日做完', '准备清单还差 2 项']],
    ['SE 组长甲', ['准备清单还差 1 项']], ['测试组长甲', ['准备清单还差 1 项']],
    ['测试经理甲', ['需求 C 的测试还没定组', '准备清单还差 1 项']],
    ['开发经理乙', ['15 人天的新事务等确认排期', '准备清单还差 2 项']],
  ] as const) {
    const home = await homeOf(env, name);
    assert.deepEqual(home.today.map((card) => card.title), titles, name);
    assert.equal(home.watch[0].key, 'current');
  }
});

test('F-64 / H-60 产品首页我的需求', async (t) => {
  const home = await homeOf(await instance(t), '产品甲');
  assert.equal(home.today.length, 0);
  assert.equal(home.watch[0].title, '我提的需求 · 6 条');
  assert.equal(home.watch[0].rows?.length, 6);
  assert.equal(home.watch[0].rows?.[0].name, '需求 F');
  assert.equal(home.links.length, 3);
  const name = '一个很长的需求名字用于验证首页标题里的需求名称被截短';
  const title = homeCardTitle(`正在做${name}的开发，预计 3 月 5 日做完`, [{ name }]);
  assert.ok(title.replaceAll(' ', '').length <= 25);
  assert.match(title, /^正在做.+…的开发，预计 3 月 5 日做完$/);
});

test('F-64 / H-66 / H-67 / H-68 全量测试日和组长、经理关注卡', async (t) => {
  const env = await instance(t);
  const leader = await homeOf(env, '测试组长甲');
  const full = leader.watch.find((card) => card.key === 'full-test-27.03');
  assert.equal(full?.title, '27.03 全量测试 3 月 16～18 日，不能挪');
  assert.equal(full?.body, '测试这 3 天每天 3 人，共 9 人天。');
  assert.equal(leader.watch.find((card) => card.key === 'free')?.body, '接下来 10 个工作日，不算 27.03 全量测试的日子。测试 3 月 8～10 日最紧。');
  const manager = await homeOf(env, '开发经理甲');
  assert.equal(manager.watch.find((card) => card.key === 'manager-overload')?.body, '配置 E 60%、需求 F 50% 叠在一起。需求 F 是接入组长甲超额安排的。');
  const testManager = await homeOf(env, '测试经理甲');
  assert.equal(testManager.watch.some((card) => card.key.startsWith('full-test-short-')), false);
  await swapApi(env).post('/pool/leaves', { person: '测试 3', from: '2027-03-16', to: '2027-03-18', note: '请假' });
  const shortage = (await homeOf(env, '测试经理甲')).watch.find((card) => card.key === 'full-test-short-27.03');
  assert.equal(shortage?.title, '27.03 全量测试 3 月 16～18 日人手不够');
  assert.match(shortage?.body ?? '', /^每天要 3 人，只到 2 人：测试 3/);
});

test('F-64 / V-23 排多了的卡默认打开需求 K', async (t) => {
  const env = await instance(t);
  await swapData(env);
  const home = await homeOf(env, '开发组长甲');
  const card = home.today.find((row) => row.primary?.kind === 'swap');
  assert.equal(card?.title, '开发 6 在 3 月 9～12 日已排 120%');
  assert.equal(card?.primary?.row, 'SW-0013-1');
});

test('F-65 / H-72 按角色给导航，兼任取并集', () => {
  assert.deepEqual(navigationFor(['产品']).direct.map(([id]) => id), ['home', 'items', 'overview']);
  assert.deepEqual(navigationFor(['开发']).direct.map(([id]) => id), ['home', 'my-tasks', 'my-group', 'items']);
  assert.deepEqual(navigationFor(['SE 组长']).direct.map(([id]) => id), ['home', 'my-tasks', 'my-group', 'items', 'overview']);
  assert.deepEqual(navigationFor(['开发经理', '管理员']).direct.map(([id]) => id), ['home', 'items', 'overview', 'people', 'queue', 'settings']);
  assert.deepEqual(navigationFor([]).more, []);
});

test('F-65 / H-73 我的组打开自己当组长的几个组，或者所在组', async (t) => {
  const api = swapApi(await instance(t));
  const { pools } = await api.get('/pools');
  const { people } = await api.get('/people');
  for (const [name, expected] of [['开发组长甲', ['开发甲组']], ['测试组长甲', ['测试', '测试二组']], ['开发 5', ['开发甲组']], ['产品甲', []]] as const) {
    assert.deepEqual(myGroups(pools, people.find((person: any) => person.name === name)).map((pool) => pool.name), expected);
  }
});

test('F-67 / H-76 / V-26 候选人顺序、预览四行、剩余天数和回执', async (t) => {
  const env = await instance(t);
  const api = await swapData(env);
  const row = await api.row(api.k);
  const item = (await api.get('/items/SW-0013')).item;
  const { pools } = await api.get('/pools');
  const { people } = await api.get('/people');
  const cap = await api.get(capacityForSwap);
  const days = calculateCalendar(config, new Map()).workdays.days;
  const old = people.find((one: any) => one.name === '开发 6');
  const next = people.find((one: any) => one.name === '开发 7');
  assert.ok(canSwap(row, pools.find((one: any) => one.id === row.poolId)));
  const ranked = candidates(row, old.id, people, cap, new Map(), [], '2027-03-09');
  assert.deepEqual(ranked.slice(0, 2).map(({ person }) => person.name), ['开发 7', '开发 8']);
  assert.ok(ranked[0].feasible);
  const body = swapPayload(row, old.id, next.id);
  assert.ok(!Object.hasOwn(body.assignments[0], 'remaining'));
  const preview = await api.post('/items/SW-0013/assignments?preview=true', body);
  const text = swapPreviewLines(cap, old, next, item, row, preview, '2027-03-09', days);
  assert.deepEqual(text.lines, ['开发 6：3 月 9～12 日每天 120% → 100%，不再超出。', '开发 7：3 月 9～12 日每天 0% → 20%。',
    '这条任务：还是 3 月 12 日做完，预计 27.03，不变。到 3 月 8 日为止的还算开发 6。', '会通知开发 7、开发 6。']);
  assert.deepEqual(swapReceipt(item, row, old, next, preview, cap, '2027-03-09', days), {
    text: '已把需求 K 的开发从开发 6 换成开发 7，3 月 9 日起。开发 6 这几天 120% → 100%。', notice: '通知了 2 人',
  });
  const plusOne = await api.post('/items/SW-0013/assignments?preview=true', swapPayload(row, old.id, next.id, [], 4));
  const plusOneLines = swapPreviewLines(cap, old, next, item, row, plusOne, '2027-03-09', days).lines;
  assert.match(plusOneLines[1], /开发 7：3 月 9～15 日每天 0% → 20%/);
  assert.equal(plusOneLines[2], '这条任务：3 月 12 日 → 3 月 15 日做完，预计 27.03，不变。到 3 月 8 日为止的还算开发 6。');
  const extended = await api.post('/items/SW-0013/assignments?preview=true', swapPayload(row, old.id, next.id, [], 5));
  assert.ok(extended.impact.itemTrains.some((change: any) => change.item === item.id));
  assert.equal(swapPreviewLines(cap, old, next, item, row, extended, '2027-03-09', days).lines[2], '这条任务：3 月 12 日 → 3 月 16 日做完，预计 27.03 → 27.04。到 3 月 8 日为止的还算开发 6。');
  assert.equal(extended.item.committedTrain, '27.04');
  assert.equal(swapNeedsReason({ value: extended }, item.id), true);
  const restored = await api.post('/items/SW-0013/assignments?preview=true', body);
  assert.deepEqual(swapPreviewLines(cap, old, next, item, row, restored, '2027-03-09', days).lines, text.lines);
  assert.equal(restored.item.committedTrain, '27.04');
  assert.equal(swapNeedsReason({ value: restored }, item.id), false);
  assert.equal(canSwap(await api.row('SW-0008-1'), pools.find((one: any) => one.id === 'P-007')), false);
});

test('F-67 / H-76 今天刚开始与不随火车的换人预览', async (t) => {
  for (const withTrain of [true, false]) {
    const env = await instance(t);
    const api = swapApi(env);
    const { item: created } = await api.post('/items', { name: '今天开始的任务', totalPersonDays: 1 }, '产品甲');
    await api.post(`/items/${created.id}/accept`, { withTrain, ...(withTrain ? { committedTrain: '27.03' } : {}),
      assignments: [task('开发 6', 20, 1, { manualStart: '2027-03-04' })], reason: '换人用例' }, '开发经理乙');
    await api.post(`/assignments/${created.id}-1/start`, {}, '开发 6');
    const item = (await api.get(`/items/${created.id}`)).item;
    const row = await api.row(`${created.id}-1`);
    assert.equal(row.actualStart, '2027-03-04');
    const cap = await api.get(capacityForSwap);
    const old = { id: personId('开发 6'), name: '开发 6' };
    const next = { id: personId('开发 7'), name: '开发 7' };
    const days = calculateCalendar(config, new Map()).workdays.days;
    const preview = await api.post(`/items/${created.id}/assignments?preview=true`, swapPayload(row, old.id, next.id));
    const detail = swapPreviewLines(cap, old, next, item, row, preview, '2027-03-04', days).lines[2];
    assert.equal(detail, withTrain ? '这条任务：还是 3 月 10 日做完，预计 27.03，不变。' : '这条任务：还是 3 月 10 日做完，不随火车。');
    assert.equal(swapNeedsReason({ value: preview }, item.id), false);
  }
});

test('F-67 / V-27 / H-76 先预览普通换人，再判断能否仍然安排', async () => {
  const path = '/items/item/assignments';
  const body = { assignments: [{ id: 'row', named: ['new'] }] };
  const calls: string[] = [];
  const conflict = { status: 422, message: '人手不够' };
  const send = async (url: string, payload: object) => {
    calls.push(url);
    assert.deepEqual(payload, body);
    if (!url.includes('/force')) throw conflict;
    return { trial: {} };
  };
  const forced = await previewSwap(send, path, body);
  assert.deepEqual(calls, [`${path}?preview=true`, `${path}/force?preview=true`]);
  assert.ok(forced.force);
  assert.ok(swapNeedsReason(forced, 'item'));
  calls.length = 0;
  await assert.rejects(previewSwap(async (url, payload) => { await send(url, payload); throw { status: 422 }; }, path, body), (failure) => failure === conflict);
  assert.deepEqual(calls, [`${path}?preview=true`, `${path}/force?preview=true`]);
});

test('F-67 / V-28 / H-76 配合测试只随明确选中的人换', async (t) => {
  const api = swapApi(await instance(t));
  const item = (await api.get('/items/SW-0001')).item;
  const row = item.assignments.find((one: any) => one.id === 'SW-0001-1');
  const support = swapSupports(item, row, personId('开发 2'), personId('开发 7'));
  assert.deepEqual(support.map((one) => one.id), ['SW-0001-3']);
  const body = swapPayload(row, personId('开发 2'), personId('开发 7'), support);
  assert.equal(body.assignments.length, 2);
  assert.deepEqual(body.assignments[1].named, ['开发 1', '开发 7', '开发 3'].map(personId));
  assert.ok(!Object.hasOwn(body.assignments[1], 'owner'));
  assert.equal(swapSupports(item, row, personId('开发 2'), personId('开发 3')).length, 0);
  const supports = [...support, { ...support[0], id: 'other', named: [personId('开发 2'), personId('开发 7')] }];
  assert.deepEqual(selectedSwapSupports(supports, personId('开发 8'), undefined), []);
  assert.deepEqual(selectedSwapSupports(supports, personId('开发 7'), undefined).map((row) => row.id), [support[0].id]);
  assert.deepEqual(selectedSwapSupports(supports, personId('开发 8'), ['other']).map((row) => row.id), ['other']);
});

test('F-66 / H-74 / H-59 需求、排序会和各组的第一句', async (t) => {
  const env = await instance(t);
  const api = swapApi(env);
  const [board, queue, overview, pools, roster, calendar, load] = await Promise.all(['/board?types=需求,专项,穿刺', '/queue', '/overview', '/pools', '/pool', '/calendar', '/capacity/load?days=10'].map(api.get));
  const context = { trains: overview.trains, today: '2027-03-04' };
  assert.equal(boardConclusion(board.items, context).text, '共 6 条需求：1 条等确认排期，1 条还没排完，1 条有风险。另有专项、穿刺 1 条。');
  assert.equal(boardConclusion(board.items.filter((item: any) => item.name === '配置 E'), context).text, '共 1 条需求。');
  const conclusion = queueConclusion(board.items, queue.waiting, pools.pools, context);
  assert.equal(conclusion.text, '1 条等确认排期，1 条需求还有 3 个任务等分配。');
  assert.equal(conclusion.tasks.length, 3);
  const cap = await api.get(`/capacity?from=2027-03-04&to=${load.days.at(-1)}`);
  assert.equal(capacityConclusion(cap, load, '接下来 10 个工作日'), '接下来 10 个工作日，接入组 3 月 4～9 日每天超出 0.1 人的工作量，其他组够。');
  assert.equal(myGroupConclusion(pools.pools.filter((pool: any) => pool.name === '开发甲组'), cap, 1, load.days), '接下来 10 个工作日，开发甲组没有超出，每天还可安排 3 人的工作量；1 个任务等分配。');
  assert.equal(poolsConclusion(pools.pools), '6 个组有人手，都有组长。');
  assert.equal(rosterConclusion(roster.people, pools.pools, [], roster.leaves, '2027-03-04'), '28 人，6 个组有人手。');
  assert.equal(calendarConclusion(2027, calendar.confirmations), '2027 年度：发布计划、测试和修问题的人天都还没确认。');
  const mineResponse = await env.call('/me/assignments', 'GET', undefined, '开发 5');
  assert.equal(mineResponse.status, 200);
  const mine = (await mineResponse.json()).assignments;
  assert.equal(myTaskConclusion(mine, board.items, personId('开发 5'), '2027-03-04'), '你手里有 2 个任务：1 个在做，1 个还没开始。');
  assert.equal(myTaskConclusion(mine, board.items, personId('开发 5'), '2027-03-05'), '你手里有 2 个任务：1 个在做，1 个还没开始。1 个今天该开始或该完成。');
  assert.equal(myTaskConclusion([], board.items, personId('开发 2'), '2027-03-04'), '你手里有 2 个任务：1 个在做，1 个还没开始。');
  const [imports, table, audit] = await Promise.all(['/imports', '/permissions', '/audit'].map(api.get));
  assert.match(importConclusion(imports.imports[0]), /^上次导入 .+，.+导的，(?:没有问题|\d+ 条提醒)。$/);
  assert.equal(roleLevelsConclusion(table.roleLevels, 5), '用的是默认的对应表。你现在 5 级。');
  const auditLine = auditConclusion(audit, false);
  assert.ok(auditLine.prefix.startsWith(`共 ${audit.total} 条改动，最近一次 `));
  assert.ok(auditLine.prefix.includes(audit.rows[0].byName));
  assert.equal(auditConclusion(audit, true).prefix, `筛出 ${audit.total} 条。`);
});

test('F-64 / H-78 请假撞上配合测试只能改分配', async (t) => {
  const env = await instance(t);
  await swapApi(env).post('/pool/leaves', { person: '开发 5', from: '2027-03-08', to: '2027-03-09', note: '请假' });
  const home = await homeOf(env, '开发组长甲');
  const card = home.today.find((row) => row.key === `person-${personId('开发 5')}`);
  assert.equal(card?.title, '开发 5 在 3 月 8～9 日请假，还排着任务');
  assert.equal(card?.body, '需求 B 的配合测试，每天 100%。');
  assert.equal(card?.primary?.label, '改分配');
});

test('F-64 / H-70 没有任务和新人首页', async (t) => {
  const home = await homeOf(await instance(t), '开发 7');
  assert.equal(home.today.length, 0);
  assert.equal(home.empty, '今天没有要你做的事。');
  const basic = { roles: [], level: 0, people: [], items: [], mine: [], pools: [], today: '2027-03-04' };
  assert.equal(homeCards(basic).empty, '选身份以后，这里显示要你做的事');
  const newcomer = homeCards({ ...basic, roles: ['开发'], level: 2, actor: { id: 'new' }, intake: { intakes: [{ person: { id: 'new' }, handlers: [{ name: '管理员甲' }] }] } });
  assert.equal(newcomer.watch[0].title, '你还没分到组');
});

test('F-66 / H-75 抽屉只露用得上的格子', () => {
  assert.equal(rowFields('开发', false, '按人数').named, false);
  assert.equal(rowFields('开发', false, '按成员', true).manualStart, false);
  assert.equal(rowFields('配合测试', false).side, false);
  assert.equal(rowFields('设计', false, '按成员').named, true);
});

test('F-67 / H-76 配合测试也换时按后面的日子判断请假', async (t) => {
  const env = await instance(t);
  const api = await swapData(env, false);
  await api.post('/pool/leaves', { person: '开发 7', from: '2027-03-22', to: '2027-03-22', note: '请假' });
  const item = (await api.get('/items/SW-0001')).item;
  const row = item.assignments.find((one: any) => one.phase === '开发');
  const people = (await api.get('/people')).people;
  const cap = await api.get(capacityForSwap);
  const old = personId('开发 2'), next = personId('开发 7');
  const support = swapSupports(item, row, old, next);
  const rank = (supports: any[]) => candidates(row, old, people, cap, new Map(), supports, '2027-03-04');
  assert.equal(rank([]).find((entry) => entry.person.id === next)?.feasible, true);
  assert.equal(rank(support).find((entry) => entry.person.id === next)?.feasible, false);
  assert.equal(rank([]).find((entry) => entry.person.id === next)?.feasible, true);
});

test('F-63 / H-56 十角色首页的可见文字使用新叫法', async (t) => {
  const env = await instance(t);
  const api = swapApi(env);
  const [board, pools, roster] = await Promise.all(['/board?types=需求,专项,穿刺', '/pools', '/people'].map(api.get));
  const names = [...board.items.map((item: any) => item.name), ...pools.pools.map((pool: any) => pool.name), ...roster.people.map((person: any) => person.name)];
  for (const role of ['产品甲', '开发 5', 'SE 1', '测试 2', '开发组长甲', '接入组长甲', 'SE 组长甲', '测试组长甲', '测试经理甲', '开发经理乙']) {
    const home = await homeOf(env, role);
    const cards = [...home.today, ...home.watch];
    const text = [home.empty, ...home.links.map((action) => action.label), ...cards.flatMap((card) => [card.title, card.body, card.note, card.link,
      card.primary?.label, card.secondary?.label, ...(card.rows ?? []).flatMap((row) => [row.name, row.status, row.text, row.expected])])].filter(Boolean).join('\n');
    assert.deepEqual(oldWordMatches(withoutUserText(text, names)), [], `${role} ${text}`);
  }
});

test('L7 十倍 D1 部门规模交易走查与耗时', async (t) => {
  const { call, upload, store } = await instance(t, false);
  const workbook = await readWorkbook(readAsset('demo'));
  const people = workbook.getWorksheet('人员')!;
  const items = workbook.getWorksheet('事务')!;
  const read = (sheet: typeof people, rows: number, columns: number) => Array.from({ length: rows }, (_, i) =>
    Array.from({ length: columns }, (_, j) => sheet.getRow(i + 2).getCell(j + 1).value));
  const originalPeople = read(people, 16, 7);
  const originalItems = read(items, 6, 25);
  const write = (sheet: typeof people, row: number, cells: typeof originalPeople[number]) =>
    cells.forEach((value, column) => { sheet.getRow(row).getCell(column + 1).value = value; });
  for (let group = 0; group < 10; group++) {
    const suffix = group === 0 ? '' : `（模拟 ${group + 1}）`;
    const groupName = group === 0 ? '甲组' : `模拟组 ${group + 1}`;
    for (const [i, original] of originalPeople.entries()) {
      const cells = original.slice();
      cells[0] = String(cells[0]) + suffix;
      if (cells[2] === '开发' || cells[2] === '测试') cells[3] = cells[2] === '开发' ? groupName : group ? `模拟测试组 ${group + 1}` : null;
      write(people, group * 16 + i + 2, cells);
    }
    for (const [i, original] of originalItems.entries()) {
      const cells = original.slice();
      cells[0] = null;
      cells[1] = String(cells[1]) + suffix;
      if (cells[3]) cells[3] = String(cells[3]) + suffix;
      for (const idx of [14, 17]) if (cells[idx]) cells[idx] = String(cells[idx]).split('、').map((name) => name + suffix).join('、');
      if (i === 5) { cells[19] = groupName; cells[17] = `测试 3${suffix}`; cells[21] = group + 1; }
      write(items, group * 6 + i + 2, cells);
    }
  }
  const input = new Uint8Array(await workbook.xlsx.writeBuffer());
  const elapsed: Record<string, number> = {};
  async function measured(name: string, run: () => Promise<Response>) {
    const start = performance.now();
    const res = await run();
    const body = await res.json();
    elapsed[name] = Math.round(performance.now() - start);
    assert.equal(res.status, 200, `${name} ${JSON.stringify(body.error)}`);
    return body;
  }
  const actor = '版本经理甲';
  const preview = await measured('导入预览', () => upload(input, true));
  assert.deepEqual([preview.counts.人员.added, preview.counts.事务.added, preview.errors], [160, 60, 0]);
  const imported = await measured('确认导入', () => upload(input, false));
  let version = imported.dataVersion;
  let queue = await measured('排序会', () => call('/queue'));
  assert.equal(queue.waiting.length, 10);
  const first = queue.waiting[0];
  let taken: DataBatch | undefined;
  for (const [i, row] of queue.waiting.slice(0, 3).entries()) {
    const details = await measured(`打开需求 ${i + 1}`, () => call(`/items/${row.id}`));
    const assignments = details.item.assignments.map((line: any) => ({ id: line.id, confirmed: true }));
    const plan = await measured(`试算 ${i + 1}`, () => call('/trials', 'POST', { itemId: row.id, assignments, variants: true }, actor));
    assert.ok(plan.result.feasible, JSON.stringify(plan.result.problems));
    const confirmed = await measured(`接纳 ${i + 1}`, () => call(`/items/${row.id}/accept`, 'POST', {
      baseVersion: version, committedTrain: plan.result.train, assignments, reason: '部门规模彩排',
    }, actor));
    version = confirmed.dataVersion;
    if (i === 0) taken = details.item;
  }
  const urgent = await measured('提急需求', () => call('/items', 'POST', { baseVersion: version, name: '部门彩排急需求', totalPersonDays: 14 }, '产品甲'));
  version = urgent.dataVersion;
  const urgentId = urgent.item.id;
  const dev = taken!.assignments.find((row: any) => row.phase === '开发');
  const test = taken!.assignments.find((row: any) => row.phase === '测试');
  assert.ok(dev && test);
  const intended = await measured('填意向', () => call(`/items/${urgentId}/assignments`, 'POST', { baseVersion: version, assignments: [
    { key: 'dev', phase: '开发', pool: dev.poolId, people: 3, personDays: 12 },
    { key: 'test', phase: '测试', pool: test.poolId, people: 1, personDays: 2 },
    { phase: '配合测试', pool: dev.poolId, people: 3, follows: ['test'] },
  ] }, actor));
  version = intended.dataVersion;
  queue = await measured('刷新排序会', () => call('/queue'));
  const ids = [urgentId, ...queue.waiting.filter((row: any) => row.id !== urgentId).map((row: any) => row.id)];
  version = (await measured('插队', () => call('/queue/order', 'POST', { baseVersion: version, ids }, actor))).dataVersion;
  const move = { baseVersion: version, insertItemId: urgentId, yieldItemId: first.id, reason: '部门彩排让路' };
  assert.equal((await measured('预览让路', () => call('/queue/yield?preview=true', 'POST', move, actor))).dataVersion, version);
  assert.equal((await measured('确认让路', () => call('/queue/yield', 'POST', move, actor))).dataVersion, version + 2);
  assert.ok((await store.listNotifications('姓名:产品甲')).some((note) => note.kind === 'item-accepted' && note.title.includes('部门彩排急需求')));
  const exported = await call('/downloads/export');
  const exportBytes = new Uint8Array(await exported.arrayBuffer());
  const roundTrip = await measured('导出后原样预览', () => upload(exportBytes, true, version + 2, actor));
  assert.ok(Object.values(roundTrip.counts).every((row: any) => row.added === 0 && row.updated === 0), JSON.stringify(roundTrip.counts));
  t.diagnostic(JSON.stringify(elapsed));
});

type DataBatch = { assignments: { phase: string; poolId: string }[] };

const manager = '开发经理乙';

test('H-10 只按开发池正余量粗算，不写入', async (t) => {
  const { call, store } = await instance(t);
  const result = await call('/estimate', 'POST', { totalPersonDays: 15, earliestStart: '2027-03-04' }, '产品甲');
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.deepEqual([body.finish, body.train, body.advice, body.dataVersion], ['2027-03-05', '27.03', '没算云侧、SE、测试，没算哪个组接', 73]);
  assert.equal(await store.currentVersion(), 73);
});

test('H-09 冻结的个人超载第 12 天计入长期超载，今天不进历史', async (t) => {
  const { call, onDate } = await instance(t);
  assert.equal((await call('/pool/parallel', 'POST', { baseVersion: 73, type: '公共事务', personId: '姓名:小王', pct: 60,
    from: '2027-03-04', to: '2027-05-31' }, manager)).status, 200);
  const id = (await (await call('/items', 'POST', { baseVersion: 74, name: '长期超载算例', totalPersonDays: 30 }, '产品甲')).json()).item.id;
  const plan = { phase: '开发', pool: 'P-006', people: 1, pct: 50, personDays: 30, named: ['姓名:小王'], manualStart: '2027-03-04' };
  assert.equal((await call(`/items/${id}/accept`, 'POST', { baseVersion: 75, committedTrain: '27.03', reason: '观察负载', assignments: [plan] }, manager)).status, 200);
  const forced = await call(`/items/${id}/assignments/force`, 'POST', { baseVersion: 76, assignments: [{ ...plan, id: `${id}-1`, confirmed: true }], reason: '观察硬派' }, manager);
  assert.equal(forced.status, 200);
  // D-140：与本用例无关的 D1 承接按计划点完成。
  onDate('2027-03-09');
  assert.equal((await call('/assignments/SW-0009-1/finish', 'POST', { baseVersion: 77 }, '接入组长甲')).status, 200);
  onDate('2027-03-10');
  assert.equal((await call('/assignments/SW-0008-1/finish', 'POST', { baseVersion: 78 }, '接入组长甲')).status, 200);
  onDate('2027-03-19');
  const early = await (await call('/capacity/load')).json();
  assert.deepEqual([early.longTerm.people, early.longTerm.pools], [[], []]);
  assert.ok(early.people.find((row: any) => row.name === '小王').soon);
  onDate('2027-03-22');
  const late = await (await call('/capacity/load')).json();
  assert.deepEqual(late.longTerm.people, [{ id: '姓名:小王', name: '小王', days: 12 }]);
  assert.deepEqual(late.longTerm.pools, []);
});

test('L3 / H-12 / H-13 封版、发车、实际发布日期更正及跨班次交付复盘', async (t) => {
  const { call, onDate } = await instance(t);
  let baseVersion = 73;
  const write = async (path: string, fields: object, user = manager, method = 'POST', expected = 200) => {
    const res = await call(path, method, { ...fields, baseVersion }, user);
    const body = await res.json();
    assert.equal(res.status, expected, `${path} ${JSON.stringify(body.error)}`);
    if (expected === 200) baseVersion = body.dataVersion;
    return body;
  };
  const get = async (path: string) => (await (await call(path)).json());
  const { item } = await write('/items', { name: '提前上车算例', totalPersonDays: 2 }, '产品甲');
  await write(`/items/${item.id}/accept`, { committedTrain: '27.04', reason: '先承诺次班', assignments: [
    { phase: '开发', pool: 'P-001', people: 1, personDays: 2, named: ['姓名:开发 6'], confirmed: true },
  ] });
  await write('/trains/27.03/boarding', { itemId: 'SW-0003', boarded: true, merged: true }, manager, 'POST', 422);
  onDate('2027-03-05');
  await write(`/assignments/${item.id}-1/finish`, { actualStart: '2027-03-04', actualFinish: '2027-03-05' }, '开发 6');
  await write('/assignments/SW-0003-1/finish', { actualFinish: '2027-03-05' }, '开发 5');
  onDate('2027-03-09');
  await write('/assignments/SW-0009-1/finish', { actualFinish: '2027-03-09' }, '接入组长甲');
  onDate('2027-03-10');
  await write('/assignments/SW-0003-2/finish', { actualStart: '2027-03-08', actualFinish: '2027-03-10', reportNo: 'R-B' }, '测试 2');
  onDate('2027-03-15');
  await write('/items/SW-0007/recommit', { withTrain: false, reason: '改成配置下发' });
  const checklist = await get('/trains/27.03');
  assert.ok(!checklist.boarding.find(({ id }: { id: string }) => id === 'SW-0008'));
  assert.ok(checklist.boarding.find(({ id }: { id: string }) => id === 'SW-0003').assignments.some(({ reportNo }: { reportNo: string }) => reportNo === 'R-B'));
  await write('/trains/27.03/boarding', { itemId: 'SW-0003', boarded: true }, manager, 'POST', 422);
  await write('/trains/27.03/boarding', { itemId: 'SW-0003', boarded: true, merged: true });
  await write('/trains/27.03/boarding', { itemId: item.id, boarded: true, merged: true });
  await write('/trains/27.03/boarding', { itemId: 'SW-0009', boarded: false, nextTrain: '27.03', reason: '主干待合入' }, manager, 'POST', 422);
  await write('/trains/27.03/boarding', { itemId: 'SW-0009', boarded: false, nextTrain: '27.04', reason: '主干待合入' });
  assert.equal((await get('/items/SW-0003')).item.status, '待发布');
  assert.deepEqual([(await get('/items/SW-0009')).item.status, (await get('/items/SW-0009')).item.train], ['待上车', '27.04']);
  onDate('2027-03-18');
  await write('/assignments/SW-0001-1/finish', { actualFinish: '2027-03-18' }, manager);
  onDate('2027-03-25');
  assert.equal((await get('/trains/27.03/report')).awaitingRelease, false);
  onDate('2027-03-26');
  assert.equal((await get('/trains/27.03/report')).awaitingRelease, true);
  await write('/trains/27.03/report', { releasedOn: '2027-03-25' }, '测试组长甲', 'PUT', 403);
  await write('/trains/27.03/report', { releasedOn: '2027-03-27' }, manager, 'PUT', 422);
  await write('/trains/27.03/report', { releasedOn: '2027-03-26' }, manager, 'PUT');
  await write('/trains/27.03/report', { releasedOn: '2027-03-25', fullTestPersonDays: 9.5 }, manager, 'PUT');
  assert.equal((await get('/items/SW-0003')).item.status, '已发布');
  assert.deepEqual([(await get(`/items/${item.id}/review`)).review.releasedOn, (await get('/trains/27.03/report')).fill.fullTestPersonDays], ['2027-03-25', 9.5]);
  onDate('2027-04-09');
  await write('/assignments/SW-0001-2/finish', { actualStart: '2027-03-19', actualFinish: '2027-04-09', reportNo: 'R-A' }, '测试 1');
  onDate('2027-04-13');
  await write('/trains/27.04/boarding', { itemId: 'SW-0001', boarded: true, merged: true });
  await write('/trains/27.04/boarding', { itemId: 'SW-0009', boarded: true, merged: true });
  onDate('2027-04-26');
  await write('/trains/27.04/report', { releasedOn: '2027-04-23' }, manager, 'PUT');
  const march = await get('/trains/27.03/report');
  const april = await get('/trains/27.04/report');
  const ids = (rows: any[]) => rows.map((row) => row.id);
  assert.deepEqual([ids(march.onTime), ids(march.early), ids(march.deferred), ids(march.withdrawn)], [['SW-0003'], [], ['SW-0009'], []]);
  assert.deepEqual([ids(april.onTime), ids(april.early), ids(april.deferred), ids(april.withdrawn)], [['SW-0001'], [item.id], [], ['SW-0007']]);
  const review = await get('/trains/27.04/review?from=27.03&to=27.04');
  assert.deepEqual([review.count, review.onTime, review.deferred, review.onTimeRate, review.deferredRate], [4, 3, 1, 0.75, 0.25]);
  assert.equal((await get('/items/SW-0001/review')).review.fromImport, true);
});

test('V-12 发布之后配置仍照占；V-08 改承诺的旧班记承诺未兑现', async (t) => {
  const { call, onDate } = await instance(t);
  const create = await call('/items', 'POST', { baseVersion: 73, name: '含配置的复盘算例', totalPersonDays: 5 }, '产品甲');
  const id = (await create.json()).item.id;
  const accept = await call(`/items/${id}/accept`, 'POST', { baseVersion: 74, committedTrain: '27.03', reason: '初次承诺', assignments: [
    { phase: '开发', pool: 'P-001', people: 1, personDays: 3, named: ['姓名:开发 6'], confirmed: true },
    { phase: '开发', pool: 'P-007', people: 1, personDays: 2, manualStart: '2027-04-12', side: '不限', confirmed: true },
  ] }, manager);
  assert.equal(accept.status, 200);
  onDate('2027-03-08');
  const result = await call(`/assignments/${id}-1/finish`, 'POST', { baseVersion: 75, actualStart: '2027-03-04', actualFinish: '2027-03-08' }, '开发 6');
  assert.equal(result.status, 200);
  assert.equal((await call(`/items/${id}/recommit`, 'POST', { baseVersion: 76, committedTrain: '27.04', reason: '改到后班' }, manager)).status, 200);
  onDate('2027-04-13');
  const oldReport = (await (await call('/trains/27.03/report')).json()).deferred.find((row: any) => row.id === id);
  assert.equal(oldReport.reason, '改到后班');
  const board = await call('/trains/27.04/boarding', 'POST', { baseVersion: 77, itemId: id, boarded: true, merged: true }, manager);
  assert.equal(board.status, 200);
  const manifest = await (await call('/trains/27.04')).json();
  assert.deepEqual(manifest.boarded.find((row: any) => row.id === id).marks, ['配置未完成']);
  const future = await (await call('/capacity?from=2027-04-13&to=2027-04-13')).json();
  assert.ok(future.days[0].sources['P-007'].some((source: any) => source.id === `${id}-2`));
  onDate('2027-04-26');
  assert.equal((await call('/trains/27.04/report', 'PUT', { baseVersion: 78, releasedOn: '2027-04-23' }, manager)).status, 200);
  const item = (await (await call(`/items/${id}`)).json()).item;
  assert.deepEqual([item.status, item.marks], ['已发布', ['配置未完成']]);
  const review = (await (await call(`/items/${id}/review`)).json()).review;
  assert.deepEqual([review.firstCommit.train, review.committedTrain, review.commitmentHistory.at(-1).reason, review.commitmentHistory.at(-1).by],
    ['27.03', '27.04', '改到后班', manager]);
});

test('D-156 同比拆分每天动用缓冲，抵扣到零后报告类别差额', async () => {
  const date = '2027-03-04';
  const state = replay([...(await d1Entries()).slice(0, 16),
    extraEntry(17, 'person.upsert', { type: 'person', id: '姓名:开发 1' }, { group: ['甲组', '乙组'] }, date),
    extraEntry(18, 'parallel.upsert', { type: 'parallel', id: 'PA-1' }, { type: [null, '缓冲'], pool: [null, '开发'],
      from: [null, date], to: [null, '2027-03-08'], personDays: [null, 7] }, date),
    extraEntry(19, 'buffer.use', { type: 'buffer', id: 'BU-1' }, { pool: '开发', from: date, to: '2027-03-05', people: 1 }, date),
    extraEntry(20, 'buffer.use', { type: 'buffer', id: 'BU-2' }, { pool: '开发', from: '2027-03-05', to: '2027-03-05', people: 9 }, date),
  ]);
  const converted = convertV1(state, config, date);
  const poolId = (name: string) => [...converted.pools.values()].find(({ value }) => value.name === name)!.value.id;
  const small = poolId('开发乙组');
  const large = poolId('开发甲组');
  const buffers = converted.drafts.filter(({ kind }) => kind === 'buffer.use').map(({ payload }) => payload);
  assert.deepEqual(buffers.filter((row) => row.from === date).map((row) => [row.poolId, row.people]), [[small, 0.13], [large, 0.87]]);
  const convertedState = replay(converted.drafts.map((draft, i) => ({ ...draft, seq: i + 1, at: `${date}T10:00:00+08:00`,
    client: 'cli', by: '系统:迁移', byName: '系统:迁移', roles: [], baseVersion: i, importId: null })));
  const days = poolCapacity(convertedState, calculateCalendar(config, convertedState.trainParams, 100), date).daily;
  assert.deepEqual([days.get(date)?.pools[small].occ, days.get(date)?.pools[large].occ], [17, 117]);
  assert.deepEqual([days.get('2027-03-05')?.pools[small].occ, days.get('2027-03-05')?.pools[large].occ], [0, 0]);
  assert.deepEqual(converted.bufferDifferences, [{ category: '开发', date, before: 2, after: 1.34, difference: -0.66 }]);
});
test('F-61 / E-30 组名以类别名开头的不再拼', () => {
  const date = '2027-03-04';
  const people: [string, string, string | undefined][] = [
    ['甲', '开发', '开发甲组'], ['乙', 'SE', 'SE 组'], ['丙', '测试', '测试二组'], ['丁', '开发', '乙组'], ['戊', '测试', undefined], ['己', '开发', '开发甲组'],
  ];
  const state = replay([...people.map(([name, pool, group], i) => extraEntry(i + 1, 'person.upsert', { type: 'person', id: `姓名:${name}` },
    { name: [null, name], pool: [null, pool], ...(group ? { group: [null, group] } : {}), roles: [null, [pool]] }, date)),
  // 负责组找池用同一个起名：“开发甲组”“乙组”都找得到新起名的池
  ...['开发甲组', '乙组'].map((group, i) => extraEntry(10 + i, 'item.create', { type: 'item', id: `SW-000${i + 1}` }, {
    name: [null, `需求${i + 1}`], type: [null, '需求'], status: [null, '排队'], group: [null, group], devPeople: [null, 2], devDaysEach: [null, 3],
  }, date))]);
  const converted = convertV1(state, config, date);
  const names = [...converted.pools.values()].map(({ value }) => value.name);
  assert.deepEqual(names, ['开发甲组', 'SE 组', '测试二组', '开发乙组', '测试'], '“开发甲组”只建一个，没有“开发开发甲组”这类');
  const poolOf = (person: string) => converted.pools.get(String((converted.drafts.find(({ target }) => target.id === `姓名:${person}`)!.payload.poolId as unknown[])[1]))!.value.name;
  assert.equal(poolOf('己'), '开发甲组');
  assert.equal(poolOf('丁'), '开发乙组');
  assert.deepEqual(converted.items.map((item) => item.assignments!.map(({ poolId }) => converted.pools.get(poolId!)!.value.name)),
    [['开发甲组'], ['开发乙组']]);
});

const rows = [
  { key: 'a1', phase: '开发', pool: 'P-001', people: 3, pct: 100, personDays: 15 },
  { key: 'a2', phase: '测试', pool: 'P-002', people: 1, pct: 100, personDays: 3, predecessors: ['a1'] },
  { key: 'a3', phase: '配合测试', pool: 'P-001', people: 3, pct: 100, follows: ['a2'], span: '全程' },
];
const acceptance = { baseVersion: 73, withTrain: true, committedTrain: '27.03', reason: '排序会接纳',
  assignments: rows.map(({ key, ...rest }, i) => ({ ...rest, id: `SW-0006-${i + 1}`, confirmed: true,
    ...(rest.predecessors ? { predecessors: ['SW-0006-1'] } : {}), ...(rest.follows ? { follows: ['SW-0006-2'] } : {}) })) };

test('D1 / H-07 / 7.3 复算八个池、补充记录、比例冻结', async (t) => {
  const { call, store, onDate } = await instance(t);
  const { dataVersion, pools } = await (await call('/pools')).json();
  assert.equal(dataVersion, 73);
  assert.deepEqual(pools.map((pool: any) => [pool.capacity, pool.memberCount, pool.unclaimedCount]),
    [[8, 8, 0], [3, 3, 0], [0, 0, 2], [0, 0, 1], [2.5, 3, 0], [4.5, 5, 0], [1, 1, 0], [2, 2, 0]]);
  const data = await (await call('/capacity?from=2027-03-04&to=2027-03-09')).json();
  assert.deepEqual(data.days.map((day: any) => day.pools['P-007'].remaining), [-0.1, -0.1, -0.1, -0.1]);
  assert.equal(data.overloads.find((row: any) => row.pool === 'P-007').cause, '硬派');
  onDate('2027-03-05');
  await call('/capacity');
  const day = (await store.readFrozen('2027-03-04'))?.data as any;
  assert.deepEqual(day.pools['P-007'], { cap: 100, occ: 110, rem: -10, overdue: 0 });
  assert.deepEqual(day.persons['姓名:开发 5'].occ[0], { src: 'SW-0003-1', pct: 100, poolId: 'P-001' });
});

test('H-03 / H-08 / A-08 / A-02 角色等级写入、权限变化和请假说明', async (t) => {
  const { call } = await instance(t);
  const restricted = await call('/items/SW-0006/accept', 'POST', acceptance, '产品甲');
  assert.equal(restricted.status, 403);
  // 1.1.0 起 details 另有 holders（D-171、D-183），原有三项不变
  const { holders, ...details } = (await restricted.json()).error.details;
  assert.deepEqual(details, { required: 3, have: 1, roles: ['产品'] });
  assert.ok(holders.length && holders.every((person: { level: number }) => person.level >= 3));
  for (const [name, expected] of [[manager, 5], ['开发组长甲', 4], ['测试组长甲', 3], ['开发 5', 2], ['产品甲', 1], [undefined, 0]] as const) {
    assert.equal((await (await call('/session', 'GET', undefined, name)).json()).level, expected);
  }
  const refused = await call('/role-levels', 'PUT', { baseVersion: 73, roleLevels: { 管理员: 4 }, reason: '演示' }, manager);
  assert.equal(refused.status, 422);
  assert.match((await refused.json()).error.message, /没有 5 级/);
  const changed = await call('/role-levels', 'PUT', { baseVersion: 73, roleLevels: { 测试组长: 4 }, reason: '排序' }, manager);
  assert.equal(changed.status, 200);
  assert.equal((await (await call('/session', 'GET', undefined, '测试组长甲')).json()).level, 4);
  const reorder = await call('/queue/order', 'POST', { baseVersion: 74, ids: ['SW-0006'] }, '测试组长甲');
  assert.equal(reorder.status, 200);
  const leave = { baseVersion: 75, person: '开发 6', from: '2027-03-22', to: '2027-03-26', note: '年假' };
  assert.equal((await call('/pool/leaves', 'POST', leave, '开发 5')).status, 403);
  const write = await call('/pool/leaves', 'POST', leave, '测试经理甲');
  assert.equal(write.status, 200);
  const impact = (await write.json()).impact.trains.find((row: any) => row.train === '27.04');
  assert.deepEqual(impact.pools.find((pool: any) => pool.pool === 'P-001').remaining, [86, 81]);
  assert.equal((await (await call('/pool', 'GET', undefined, '开发 5')).json()).leaves[0].note, '不在');
  assert.equal((await (await call('/pool', 'GET', undefined, '测试经理甲')).json()).leaves[0].note, '年假');
  const history = (await (await call('/changes?since=73', 'GET', undefined, manager)).json()).entries;
  assert.deepEqual(history.map((entry: any) => [entry.kind, entry.level]), [['rolelevel.set', 5], ['queue.reorder', 4], ['leave.upsert', 3]]);
});

test('1.2 逐级调用第二版写接口，拒绝低一级并返回所需等级', async (t) => {
  const { call, store } = await instance(t);
  const run = async (path: string, method: string, fields: object, user: string, required: number, version = 73) => {
    const response = await call(path, method, { baseVersion: version, ...fields }, user);
    const body = await response.json();
    assert.equal(response.status, 403, `${path} ${JSON.stringify(body)}`);
    assert.equal(body.error.code, 'FORBIDDEN');
    assert.equal(body.error.details.required, required);
    assert.equal(body.error.details.have, required - 1);
    assert.ok(body.error.details.roles.length);
    assert.match(body.error.message, new RegExp(`要 ${required} 级.*你现在 ${required - 1} 级`));
  };
  const dev = '开发 6';
  const lead = '测试组长甲';
  for (const path of ['accept', 'reject', 'track', 'close', 'cancel', 'recommit', 'assignments', 'assignments/force']) {
    await run(`/items/SW-0006/${path}`, 'POST', {}, dev, 3);
  }
  for (const path of ['start', 'finish', 'remaining', 'actual']) await run(`/assignments/SW-0003-1/${path}`, 'POST', {}, dev, 3);
  await run('/pools', 'POST', {}, dev, 3);
  await run('/pools/P-001', 'PATCH', {}, dev, 3);
  await run('/pool/people', 'POST', { name: '权限算例', poolId: 'P-001' }, dev, 3);
  await run('/pool/leaves', 'POST', { person: dev, from: '2027-03-08', to: '2027-03-09' }, dev, 3);
  await run('/pool/parallel', 'POST', { type: '问题处理', poolId: 'P-001' }, dev, 3);
  for (const data of [{ fullTestDays: 4 }, { fullTestPersonDays: 10 }, { devFixPersonDays: 10 }, { fullTestShares: {} }, { devFixShares: {} }]) {
    await run('/calendar/trains/27.03', 'PUT', data, dev, 3);
  }
  for (const path of ['/queue/order', '/queue/yield', '/buffer/use', '/trains/27.03/boarding']) await run(path, 'POST', {}, lead, 4);
  await run('/trains/27.03/report', 'PUT', {}, lead, 4);
  await run('/calendar/trains/27.03', 'PUT', { releaseDate: '2027-03-25' }, lead, 4);
  await run('/items/SW-0006', 'PATCH', { name: '改别人需求' }, lead, 4);
  await run('/items/SW-0006/resubmit', 'POST', {}, lead, 4);
  await run('/items', 'POST', { legacy: true }, lead, 4);
  await run('/pool/parallel', 'POST', { type: '缓冲', poolId: 'P-001' }, lead, 4);
  await run('/role-levels', 'PUT', { roleLevels: { 开发: 1 } }, '开发组长甲', 5);
  await run('/pool/people/姓名%3A开发%206', 'PATCH', { roles: ['开发', '管理员'] }, '开发组长甲', 5);
  await run('/corrections', 'POST', {}, '开发组长甲', 5);
  assert.equal(await store.currentVersion(), 73);
  const saved = await call('/trials/saved', 'POST', { baseVersion: 73, assignments: rows }, '产品甲');
  assert.equal(saved.status, 200);
  const id = (await saved.json()).trialId;
  await run(`/trials/saved/${id}`, 'DELETE', {}, lead, 4, 74);
  assert.equal((await call('/role-levels', 'PUT', { baseVersion: 74, roleLevels: { 产品: 0, 开发: 1 }, reason: '验证权限边界' }, manager)).status, 200);
  await run('/items', 'POST', { name: '不能提出' }, '产品甲', 1, 75);
  await run('/items/SW-0006', 'PATCH', { name: '不能改卡' }, '产品甲', 1, 75);
  await run('/items/SW-0006/resubmit', 'POST', {}, '产品甲', 1, 75);
  await run('/trials/saved', 'POST', { assignments: rows }, '产品甲', 1, 75);
  await run(`/trials/saved/${id}`, 'DELETE', {}, '产品甲', 1, 75);
  for (const path of ['start', 'finish', 'remaining', 'actual']) await run(`/assignments/SW-0003-1/${path}`, 'POST', {}, '开发 5', 2, 75);
  assert.equal(await store.currentVersion(), 75);
});

test('E-01 / E-02 / E-03 第一版模板预览、导入和重导', async (t) => {
  const { call, upload } = await instance(t, false);
  const preview = await (await upload(readAsset('demo'), true)).json();
  assert.deepEqual(preview.converted, { pools: 4, assignments: 12 });
  assert.equal(preview.dataVersion, 0);
  const imported = await upload(readAsset('demo'), false);
  assert.equal(imported.status, 200);
  assert.equal((await imported.json()).dataVersion, 38);
  const denied = await upload(readAsset('demo'), false, 38, '测试经理甲');
  assert.equal(denied.status, 403);
  const second = await upload(readAsset('demo'), false, 38, '版本经理甲');
  const report = await second.json();
  assert.equal(second.status, 200, JSON.stringify(report.error));
  assert.equal(report.dataVersion, 38);
  assert.deepEqual((await (await call('/items/SW-0003')).json()).item.firstCommit.train, '27.03');
  assert.equal((await (await call('/items/SW-0003')).json()).item.fromImport, true);
  const exported = await call('/downloads/export');
  const reimport = await (await upload(new Uint8Array(await exported.arrayBuffer()), true, 38, '版本经理甲')).json();
  assert.equal(reimport.errors, 0, JSON.stringify(reimport.issues));
  assert.ok(Object.values(reimport.counts as any).every((row: any) => row.added === 0 && row.updated === 0), JSON.stringify(reimport.counts));
});

test('V-15 ①② 原排期对账、开发剩 0 时保留配合测试', async (t) => {
  const { call, upload } = await instance(t, false, '2027-03-08');
  const book = await readWorkbook(readAsset('demo'));
  const items = book.getWorksheet('事务')!;
  items.getCell('M4').value = 0;
  items.getCell('Q4').value = 2;
  items.getCell('S4').value = new Date('2027-03-05T00:00:00Z');
  for (const index of [5, 6]) items.getCell(`U${index}`).value = '已完成';
  for (const [index, name] of ['旧需求 M', '旧需求 N'].entries()) {
    const row = items.getRow(index + 8);
    for (let column = 1; column <= 25; column++) row.getCell(column).value = items.getRow(7).getCell(column).value;
    row.getCell('B').value = name;
    row.getCell('L').value = 2;
    row.getCell('M').value = 3;
    row.getCell('P').value = 0;
    row.getCell('Q').value = 0;
    row.getCell('T').value = '甲组';
    row.getCell('U').value = index === 0 ? '排队' : '已接纳';
    row.getCell('W').value = index === 0 ? null : new Date('2027-03-15T00:00:00Z');
    row.getCell('X').value = index === 0 ? null : '27.04';
  }
  const res = await upload(new Uint8Array(await book.xlsx.writeBuffer()), false);
  assert.equal(res.status, 200);
  const load = (await (await call('/capacity?from=2027-03-08&to=2027-03-17')).json()).days;
  assert.deepEqual(load.slice(0, 3).map((day: any) => [day.pools['P-001'].remaining, day.pools['P-002'].remaining]), [[3, 2], [3, 2], [4, 3]]);
  const b = (await (await call('/items/SW-0003')).json()).item;
  assert.deepEqual(b.assignments.map((row: any) => [row.phase, row.forecast.from, row.forecast.to]),
    [['测试', '2027-03-08', '2027-03-09'], ['配合测试', '2027-03-08', '2027-03-09']]);
  const m = (await (await call('/items/SW-0007')).json()).item;
  const n = (await (await call('/items/SW-0008')).json()).item;
  assert.deepEqual([m.status, m.assignments[0].confirmed, n.assignments[0].forecast.from, n.assignments[0].forecast.to],
    ['待接纳', false, '2027-03-15', '2027-03-17']);
  assert.deepEqual(load.slice(-3).map((day: any) => day.pools['P-001'].remaining), [2, 2, 2]);
});

test('7.13 / U-03 百分之一人天守恒、余数按顺序分配', () => {
  assert.deepEqual(splitDays(700, 3), [234, 233, 233]);
  assert.deepEqual(splitDays(5000, 21), [239, 239, ...Array(19).fill(238)]);
  assert.deepEqual(splitDays(5000, 15), [...Array(5).fill(334), ...Array(10).fill(333)]);
  assert.deepEqual(largestRemainder(900, [3, 2, 0]), [540, 360, 0]);
});

test('S-02 / K-02～K-06 / K-04 / K-05 / K-06 合同例 1、例 2 第二版试算、接纳一次写入', async (t) => {
  const { call } = await instance(t);
  const invalid = await call('/trials', 'POST', { assignments: [{ ...rows[0], personDays: 2.555 }] });
  assert.equal(invalid.status, 400);
  const trial = await call('/trials', 'POST', { itemId: 'SW-0006', assignments: acceptance.assignments, variants: true });
  const draft = await trial.json();
  assert.equal(trial.status, 200, JSON.stringify(draft.error));
  assert.deepEqual([draft.result.finish, draft.result.train, draft.result.margin, draft.result.latestStart], ['2027-03-15', '27.03', 0, '2027-03-04']);
  assert.equal(draft.result.incomplete, 0);
  assert.deepEqual(draft.ifAccepted.trains.find((row: any) => row.train === '27.03').pools
    .find((row: any) => row.pool === 'P-001').people, [3, 0]);
  assert.deepEqual(draft.result.assignments[0].candidates, ['开发 6', '开发 7', '开发 8']);
  assert.deepEqual(draft.variants.map((row: any) => [row.label, row.finish, row.train]), [
    ['晚一天开工', '2027-03-23', '27.04'], ['少一个人', '2027-03-23', '27.04'],
    ['多一个人', '2027-03-23', '27.04'], ['只能 1 个人做', '2027-03-29', '27.04'],
  ]);
  assert.deepEqual(draft.variants.map((row: any) => [row.from, row.days]), [
    ['2027-03-05', 5], ['2027-03-04', 8], ['2027-03-11', 4], ['2027-03-04', 15],
  ]);
  const later = await (await call('/trials', 'POST', { itemId: 'SW-0006', assignments: acceptance.assignments, earliestStart: '2027-03-05' })).json();
  assert.deepEqual([later.result.finish, later.result.train], ['2027-03-23', '27.04']);
  const response = await call('/items/SW-0006/accept', 'POST', acceptance, '测试组长甲');
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result.error));
  assert.equal(result.dataVersion, 74);
  const march = result.impact.trains.find((row: any) => row.train === '27.03');
  assert.deepEqual(march.dev, { remaining: [66, 42], people: [7.4, 4.4] });
  assert.deepEqual(march.test, { remaining: [37, 34], people: [4, 4] });
  assert.deepEqual(result.impact.newOverloads, []);
  const item = (await (await call('/items/SW-0006')).json()).item;
  assert.equal(item.firstCommit.train, '27.03');
  assert.equal(item.status, '待开发');
  const again = (await (await call('/trials', 'POST', { assignments: rows })).json()).result;
  assert.deepEqual([again.assignments[0].from, again.finish, again.train], ['2027-03-16', '2027-03-25', '27.04']);
  const record = (await (await call('/changes?since=73')).json()).entries[0];
  assert.deepEqual(record.payload.assignments.map((row: any) => [row.poolId, row.confirmed, row.planned]), [
    [['P-003', 'P-001'], [false, true], ['2027-03-04', '2027-03-10']],
    [['P-004', 'P-002'], [false, true], ['2027-03-11', '2027-03-15']],
    [['P-003', 'P-001'], [false, true], ['2027-03-11', '2027-03-15']],
  ]);
  const noReason = await call('/items/SW-0006/recommit', 'POST', { baseVersion: 74, committedTrain: '27.04' }, manager);
  assert.equal(noReason.status, 422);
  const moved = await call('/items/SW-0006/recommit', 'POST', { baseVersion: 74, committedTrain: '27.04', reason: '计划变更' }, manager);
  assert.equal(moved.status, 200);
  assert.equal((await (await call('/items/SW-0006')).json()).item.firstCommit.train, '27.03');
});

test('S-05 / S-06 / S-07 / S-08 / S-10 第一版日期在第二版承接中重算', () => {
  const calendar = calculateCalendar(config);
  const item: Item = { id: 'SW-0050', name: '日期算例', type: '需求', proposer: '产品甲', status: '进行中', decision: '已接纳', withTrain: true };
  const result = (start: string, dev: number, testing: number, work?: { remaining: number; remainingAsOf: string }, people = 1) => {
    const rows = forecastsFor({ ...item, assignments: [
      { id: 'dev', itemId: item.id, phase: '开发', side: '端侧', confirmed: true, pct: 100, people, personDays: dev * people * 100,
        trialStart: start, actualStart: start, ...work },
      { id: 'test', itemId: item.id, phase: '测试', side: '端侧', confirmed: true, pct: 100, people: 1, personDays: testing * 100, trialStart: start },
    ] }, calendar, calendar.workdays.range.from);
    return [rows.get('dev')?.from, rows.get('dev')?.to, rows.get('test')?.to, rows.get('test')?.train];
  };
  assert.equal(result('2027-01-04', 25, 15, { remaining: 14, remainingAsOf: '2027-02-26' })[1], '2027-03-18');
  assert.deepEqual(result('2027-01-19', 10, 3).slice(1), ['2027-01-31', '2027-02-03', '27.02']);
  assert.equal(result('2027-01-02', 5, 1)[0], '2027-01-04');
  assert.deepEqual(result('2027-01-04', 5, 1, { remaining: 5, remainingAsOf: '2026-12-10' }).slice(0, 2), ['2027-01-04', '2027-01-08']);
  assert.deepEqual(result('2027-03-04', 5, 3, undefined, 3).slice(1), ['2027-03-10', '2027-03-15', '27.03']);
});

test('11.1 连续工作日的同池等量超载合并，变动或中断分开', () => {
  const days = ['2027-03-04', '2027-03-05', '2027-03-08', '2027-03-09', '2027-03-10', '2027-03-11', '2027-03-12'];
  const rows = days.flatMap((date, index) => index === 5 ? [] : [{ date, poolId: 'P-007', name: '接入组', shortage: index === 4 ? 0.2 : 0.1 }]);
  const spans = mergePoolShortages([...rows, { date: days[4], pool: 'P-007', shortage: 0.5, person: '示例人员' }], days);
  assert.deepEqual(spans.map(({ from, to, shortage }) => [from, to, shortage]), [
    ['2027-03-04', '2027-03-09', 0.1], ['2027-03-10', '2027-03-10', 0.2], ['2027-03-12', '2027-03-12', 0.1],
  ]);
});

test('D-155 待确认池和产能为零的池不参与试算，也不挤占后排承接', async (t) => {
  const { call, store } = await instance(t);
  const queue = async () => (await (await call('/queue')).json());
  const initial = await queue();
  assert.deepEqual(initial.waiting.map((row: any) => [row.id, row.waitingPool.length, row.trial]), [['SW-0006', 3, undefined]]);
  assert.deepEqual(initial.unassigned, []);
  assert.deepEqual([...new Set(initial.bottlenecks.map((row: any) => row.name))], ['接入组']);
  const overview = (await (await call('/overview')).json()).trains.find((train: any) => train.train === '27.03');
  assert.deepEqual(overview.bottlenecks, initial.bottlenecks);
  assert.deepEqual(overview.expectedBoarding.filter((row: any) => row.incomplete).map((row: any) => row.name), ['需求 C']);
  const trials = await call('/trials', 'POST', { itemId: 'SW-0006', assignments: acceptance.assignments.map(({ pool, ...row }, i) =>
    ({ ...row, pool: i === 1 ? 'P-004' : 'P-003' })) });
  assert.equal(trials.status, 200);
  const pending = (await trials.json()).result;
  assert.deepEqual([pending.assignments, pending.waitingPool.map((row: any) => row.poolId), pending.train], [[], ['P-003', 'P-004', 'P-003'], undefined]);
  const pool = await call('/pools', 'POST', { baseVersion: 73, name: '尚无成员', category: '开发', side: '端侧', source: '按成员' }, manager);
  assert.equal(pool.status, 200);
  const poolId = (await pool.json()).pool.id;
  const noCapacity = (await (await call('/trials', 'POST', { assignments: [{ ...rows[0], pool: poolId }] })).json()).result;
  assert.deepEqual([noCapacity.assignments, noCapacity.waitingPool[0].name], [[], '尚无成员']);
  const created = await call('/items', 'POST', { baseVersion: 74, name: '后排需求', totalPersonDays: 18 }, '产品甲');
  const { item } = await created.json();
  assert.equal((await call(`/items/${item.id}/assignments`, 'POST', { baseVersion: 75, assignments: rows }, manager)).status, 200);
  const after = await queue();
  assert.deepEqual(after.waiting.map((row: any) => [row.id, row.trial?.finish]), [['SW-0006', undefined], [item.id, '2027-03-15']]);
  assert.equal(await store.currentVersion(), 76);
});

test('接纳权限和退回、重新提出、仅跟踪、关闭按需求状态执行', async (t) => {
  const { call, store } = await instance(t);
  const proposed = await call('/items', 'POST', { baseVersion: 73, name: '新需求', totalPersonDays: 2 }, '产品甲');
  assert.equal(proposed.status, 200);
  const id = (await proposed.json()).item.id;
  assert.ok((await store.listNotifications('姓名:开发组长甲')).some((event) => event.kind === 'item-new'));
  assert.equal((await call(`/items/${id}`, 'PATCH', { baseVersion: 74, name: '抢改卡片' }, '开发 6')).status, 403);
  assert.equal((await call(`/items/${id}/accept`, 'POST', { baseVersion: 74, assignments: [] }, manager)).status, 422);
  assert.equal((await call(`/items/${id}/reject`, 'POST', { baseVersion: 74 }, '测试组长甲')).status, 422);
  assert.equal((await call(`/items/${id}/reject`, 'POST', { baseVersion: 74, reason: '补验收条件' }, '测试组长甲')).status, 200);
  assert.equal((await call(`/items/${id}/resubmit`, 'POST', { baseVersion: 75 }, '产品甲')).status, 200);
  assert.equal((await call(`/items/${id}/track`, 'POST', { baseVersion: 76 }, '测试组长甲')).status, 200);
  assert.equal((await call(`/items/${id}/close`, 'POST', { baseVersion: 77 }, '测试组长甲')).status, 200);
  assert.equal((await (await call(`/items/${id}`)).json()).item.status, '已完成');
  const queue = await call('/queue/order', 'POST', { baseVersion: 78, ids: ['SW-0006'] }, '测试组长甲');
  assert.equal(queue.status, 403);
});

test('D-132 / D-146 首次承诺在首次改成随火车时留下', async (t) => {
  const { call } = await instance(t);
  const id = (await (await call('/items', 'POST', { baseVersion: 73, type: '专项', name: '按班同步', totalPersonDays: 2 }, '产品甲')).json()).item.id;
  const body = { baseVersion: 74, assignments: [{ phase: '开发', pool: 'P-001', people: 1, personDays: 2, side: '不限' }], reason: '按配置跟踪' };
  assert.equal((await call(`/items/${id}/accept`, 'POST', { ...body, withTrain: true, committedTrain: '27.03' }, manager)).status, 422);
  assert.equal((await call(`/items/${id}/accept`, 'POST', body, manager)).status, 200);
  assert.equal((await call(`/items/${id}/assignments`, 'POST', { baseVersion: 75,
    assignments: [{ id: `${id}-1`, side: '端侧' }] }, manager)).status, 200);
  const changed = await call(`/items/${id}/recommit`, 'POST', { baseVersion: 76, withTrain: true, committedTrain: '27.03', reason: '跟车发布' }, manager);
  assert.equal(changed.status, 200);
  const after = (await (await call(`/items/${id}`)).json()).item;
  assert.equal(after.firstCommit.train, '27.03');
  assert.equal(after.fromImport, false);
});

test('D-144 / H-02 无身份试算，保存只改试算记录，撤销他人须 4 级', async (t) => {
  const { call, store } = await instance(t);
  const input = { baseVersion: 73, itemId: 'SW-0006', assignments: acceptance.assignments };
  assert.equal((await call('/trials', 'POST', input)).status, 200);
  assert.equal(await store.currentVersion(), 73);
  const saved = await call('/trials/saved', 'POST', input, '产品甲');
  assert.equal(saved.status, 200);
  const result = await saved.json();
  assert.equal(result.dataVersion, 74);
  assert.deepEqual(result.impact.trains, []);
  const view = await (await call('/capacity?train=27.03&overlay=true')).json();
  assert.equal(view.windows[0].pools['P-001'].remaining, 3);
  const other = await call(`/trials/saved/${result.trialId}`, 'DELETE', { baseVersion: 74, reason: '撤销' }, '测试组长甲');
  assert.equal(other.status, 403);
  const own = await call(`/trials/saved/${result.trialId}`, 'DELETE', { baseVersion: 74, reason: '重新试算' }, '产品甲');
  assert.equal(own.status, 200);
  assert.deepEqual((await (await call('/trials/saved')).json()).trials, []);
});

test('P-04 / E-24 / U-03 人员离池与挂池的总人天按工作日计算', async (t) => {
  const { call, onDate } = await instance(t);
  const leave = await call(`/pool/people/${encodeURIComponent('姓名:开发 8')}`, 'PATCH', { baseVersion: 73, leaveDate: '2027-03-31' }, manager);
  const reply = await leave.json();
  assert.equal(leave.status, 200, JSON.stringify(reply.error));
  const april = reply.impact.trains.find((row: any) => row.train === '27.04');
  assert.deepEqual(april.pools.find((row: any) => row.pool === 'P-001').remaining, [86, 78]);
  onDate('2026-12-15');
  const period = '/capacity?from=2027-01-04&to=2027-01-31';
  const baseline = (await (await call(period)).json()).days.map((day: any) => day.pools['P-001'].occupied);
  const added = await call('/pool/parallel', 'POST', { baseVersion: 74, type: '问题处理', name: '1 月问题处理', poolId: 'P-001',
    from: '2027-01-01', to: '2027-01-31', personDays: 50 }, manager);
  const entry = await added.json();
  assert.equal(added.status, 200, JSON.stringify(entry.error));
  const shifted = await call(`/pool/parallel/${entry.id}`, 'PATCH', { baseVersion: 75, from: '2027-01-04' }, manager);
  assert.equal(shifted.status, 200);
  const { parallel } = await (await call('/pool')).json();
  assert.deepEqual(parallel.map((row: any) => [row.id, row.from, row.workdays, row.personDays]), [[entry.id, '2027-01-04', 21, 50]]);
  const actual = (await (await call(period)).json()).days.map((day: any, index: number) => Math.round((day.pools['P-001'].occupied - baseline[index]) * 100));
  assert.deepEqual(actual, [239, 239, ...Array(19).fill(238)]);
});

test('V-09 ② / V-12 ② 同日合并检查、依赖排序及前置成环', async (t) => {
  const { call } = await instance(t);
  const sequential = [
    { key: 'end', phase: '开发', pool: 'P-001', people: 1, personDays: 1, predecessors: ['cloud'] },
    { key: 'cloud', phase: '开发', pool: 'P-006', people: 1, personDays: 2 },
  ];
  const scheduled = await (await call('/trials', 'POST', { assignments: sequential })).json();
  assert.deepEqual(scheduled.result.assignments.map((row: any) => [row.key, row.from, row.to]),
    [['end', '2027-03-08', '2027-03-08'], ['cloud', '2027-03-04', '2027-03-05']]);
  const cycle = await call('/trials', 'POST', { assignments: [sequential[0], { ...sequential[1], predecessors: ['end'] }] });
  assert.equal(cycle.status, 422);
  assert.match((await cycle.json()).error.message, /任务互相等待/);
  const result = await (await call('/trials', 'POST', { assignments: [
    { key: 'test', phase: '测试', pool: 'P-002', people: 1, personDays: 1, manualStart: '2027-03-11' },
    { key: 'support-a', phase: '配合测试', pool: 'P-007', people: 1, pct: 60, follows: ['test'] },
    { key: 'support-b', phase: '配合测试', pool: 'P-007', people: 1, pct: 60, follows: ['test'] },
  ] })).json();
  assert.equal(result.result.feasible, false);
  assert.match(result.result.problems[0].message, /接入组还可安排 1 人，要 1\.2 人/);
});

test('V-12 / V-01 预计班次按截止侧，排除配置，保留未分配下限和未上车候选', async (t) => {
  const { call, store } = await instance(t);
  const under = (await (await call('/items/SW-0007')).json()).item;
  assert.deepEqual([under.train, under.incomplete, under.assigned], ['27.03', true, [1, 4]]);
  assert.equal((await (await call('/items/SW-0006')).json()).item.train, undefined);
  const assignments = [
    { key: '联调', phase: '开发', pool: 'P-001', people: 1, personDays: 1, predecessors: ['端开发', '云开发'] },
    { key: '配置', phase: '开发', pool: 'P-007', people: 1, pct: 50, personDays: 2, side: '不限', manualStart: '2027-04-12' },
    { key: '端测', phase: '测试', pool: 'P-002', people: 1, personDays: 2 },
    { key: '云测', phase: '测试', pool: 'P-008', people: 1, personDays: 1, side: '云侧', predecessors: ['云开发'] },
    { key: '端开发', phase: '开发', pool: 'P-001', people: 2, personDays: 6 },
    { key: '云开发', phase: '开发', pool: 'P-006', people: 2, personDays: 4 },
  ];
  const trial = (await (await call('/trials', 'POST', { assignments })).json()).result;
  assert.deepEqual([trial.finish, trial.train], ['2027-03-11', '27.03']);
  assert.deepEqual(trial.assignments.map((row: any) => [row.key, row.from, row.to]), [
    ['联调', '2027-03-09', '2027-03-09'], ['配置', '2027-04-12', '2027-04-15'],
    ['端测', '2027-03-10', '2027-03-11'], ['云测', '2027-03-08', '2027-03-08'],
    ['端开发', '2027-03-04', '2027-03-08'], ['云开发', '2027-03-04', '2027-03-05'],
  ]);
  const loop = await call('/trials', 'POST', { assignments: assignments.map((row) => row.key === '联调' ? { ...row, predecessors: ['端测'] } : row) });
  assert.equal(loop.status, 422);
  assert.deepEqual((await loop.json()).error.details.assignments, ['联调', '端测']);
  await store.appendEntries([extraEntry(74, 'train.boarding', { type: 'item', id: 'SW-0003' }, { train: '27.03', nextTrain: '27.04' }, '2027-03-04')]);
  const b = (await (await call('/items/SW-0003')).json()).item;
  assert.deepEqual([b.committedTrain, b.train, b.delayed], ['27.03', '27.04', true]);
});

test('4.4 / V-09① 分配预览不写入、同池依次占用、换人不重排、未开始可删', async (t) => {
  const { call, store } = await instance(t);
  const accepted = await call('/items/SW-0006/accept', 'POST', acceptance, manager);
  assert.equal(accepted.status, 200);
  const replace = { baseVersion: 74, assignments: [{ id: 'SW-0006-2', named: ['姓名:测试 3'] }] };
  const forecast = (result: any) => result.trial.assignments.find((row: any) => row.id === 'SW-0006-2');
  const preview = await call('/items/SW-0006/assignments?preview=true', 'POST', replace, '测试组长甲');
  assert.equal(preview.status, 200);
  assert.deepEqual([forecast(await preview.json()).from, await store.currentVersion()], ['2027-03-11', 74]);
  const saved = await call('/items/SW-0006/assignments', 'POST', replace, '测试组长甲');
  assert.equal(saved.status, 200);
  let item = (await (await call('/items/SW-0006')).json()).item;
  assert.deepEqual([item.assignments[1].named, item.assignments[1].forecast.from, item.assignments[1].planned.from], [['姓名:测试 3'], '2027-03-11', '2027-03-11']);
  const created = await call('/items', 'POST', { baseVersion: 75, name: '两条接入开发', totalPersonDays: 2.4 }, '产品甲');
  const id = (await created.json()).item.id;
  const request = { phase: '开发', pool: 'P-007', people: 1, pct: 60, personDays: 1.2, confirmed: true };
  const response = await call(`/items/${id}/accept`, 'POST', { baseVersion: 76, committedTrain: '27.04', reason: '两条分开排', assignments: [request, request] }, manager);
  const json = await response.json();
  assert.equal(response.status, 200, JSON.stringify(json.error));
  assert.deepEqual(json.trial.assignments.map((row: any) => [row.from, row.to]), [['2027-03-11', '2027-03-12'], ['2027-03-15', '2027-03-16']]);
  const deleted = await call(`/items/${id}/assignments`, 'POST', { baseVersion: 77, assignments: [], remove: [`${id}-2`], reason: '缩减范围' }, manager);
  assert.equal(deleted.status, 200);
  item = (await (await call(`/items/${id}`)).json()).item;
  assert.deepEqual(item.assignments.map((row: any) => row.id), [`${id}-1`]);
});

test('V-02 / V-04 两组开发、测试分别衔接，两份报告随承接上车', async (t) => {
  const { call, onDate } = await instance(t);
  const id = (await (await call('/items', 'POST', { baseVersion: 73, name: '端云分批提测', totalPersonDays: 16 }, '产品甲')).json()).item.id;
  const accepted = await call(`/items/${id}/accept`, 'POST', { baseVersion: 74, committedTrain: '27.03', reason: '端云分批', assignments: [
    { key: 'dev-a', phase: '开发', pool: 'P-001', people: 2, personDays: 4, named: ['姓名:开发 6', '姓名:开发 7'], confirmed: true },
    { key: 'dev-b', phase: '开发', pool: 'P-006', people: 2, personDays: 8, named: ['姓名:小王', '姓名:云开发 2'], confirmed: true },
    { key: 'test-a', phase: '测试', pool: 'P-002', people: 1, personDays: 2, named: ['姓名:测试 3'], predecessors: ['dev-a'], confirmed: true },
    { key: 'test-b', phase: '测试', pool: 'P-008', people: 1, personDays: 2, named: ['姓名:测试 4'], predecessors: ['dev-b'], confirmed: true },
  ] }, manager);
  const initial = await accepted.json();
  assert.equal(accepted.status, 200, JSON.stringify(initial.error));
  const item = async () => (await (await call(`/items/${id}`)).json()).item;
  const before = await item();
  assert.deepEqual([before.train, before.finish], ['27.03', '2027-03-11']);
  assert.deepEqual(before.assignments.filter((row: any) => row.phase === '配合测试').map((row: any) => [row.poolId, row.follows, row.confirmed]),
    [['P-001', [`${id}-3`], false], ['P-006', [`${id}-4`], false]]);
  const march = initial.impact.trains.find((row: any) => row.train === '27.03');
  assert.deepEqual(['P-001', 'P-006', 'P-002', 'P-008'].map((id) => march.pools.find((row: any) => row.pool === id).remaining),
    [[27, 23], [36, 28], [21, 19], [16, 14]]);
  assert.equal((await call(`/assignments/${id}-2/start`, 'POST', { baseVersion: 75 }, '小王')).status, 200);
  onDate('2027-03-08');
  assert.equal((await call(`/assignments/${id}-1/finish`, 'POST', { baseVersion: 76, actualStart: '2027-03-04', actualFinish: '2027-03-05' }, '开发 6')).status, 200);
  assert.equal((await call(`/assignments/${id}-3/start`, 'POST', { baseVersion: 77 }, '测试 3')).status, 200);
  assert.deepEqual([(await item()).status, (await item()).marks], ['开发中', ['1/2 组完成', '测试已开始']]);
  const preview = await call(`/items/${id}/assignments?preview=true`, 'POST', { baseVersion: 78, assignments: [{ id: `${id}-5`, confirmed: true }] }, manager);
  const planned = await preview.json();
  assert.equal(preview.status, 200, JSON.stringify(planned.error));
  assert.deepEqual(planned.trial.assignments.map((row: any) => [row.id, row.from, row.to]), [[`${id}-5`, '2027-03-08', '2027-03-09']]);
  onDate('2027-03-09');
  assert.equal((await call(`/assignments/${id}-3/finish`, 'POST', { baseVersion: 78, reportNo: 'R1' }, '测试 3')).status, 200);
  assert.equal((await call(`/assignments/${id}-2/finish`, 'POST', { baseVersion: 79 }, '小王')).status, 200);
  onDate('2027-03-10');
  assert.equal((await call(`/assignments/${id}-4/start`, 'POST', { baseVersion: 80 }, '测试 4')).status, 200);
  const ongoing = await item();
  assert.deepEqual([ongoing.status, ongoing.marks], ['测试中', ['1/2 组完成']]);
  onDate('2027-03-11');
  assert.equal((await call(`/assignments/${id}-4/finish`, 'POST', { baseVersion: 81, reportNo: 'R2' }, '测试 4')).status, 200);
  assert.equal((await item()).status, '待上车');
  const checklist = (await (await call('/trains/27.03')).json()).boarding.find((row: any) => row.id === id);
  assert.equal(checklist.ready, true);
  assert.deepEqual(checklist.assignments.filter((row: any) => row.phase === '测试').map((row: any) => [row.reportNo, row.actualFinish]),
    [['R1', '2027-03-09'], ['R2', '2027-03-11']]);
});

test('V-11 按人数的池按总余量安排，不校验个人档位，也不能指定人', async (t) => {
  const { call } = await instance(t);
  const row = { phase: '开发', pool: 'P-007', people: 1, pct: 100, personDays: 1 };
  const trial = await (await call('/trials', 'POST', { earliestStart: '2027-03-11', assignments: [row] })).json();
  assert.deepEqual([trial.result.finish, trial.result.assignments[0].candidates], ['2027-03-11', []]);
  assert.equal((await call('/trials', 'POST', { earliestStart: '2027-03-11', assignments: [{ ...row, named: ['姓名:接入组长甲'] }] })).status, 422);
});

test('K-12 / 4.6 依次试算和动用缓冲均按真实池计算', async (t) => {
  const { call, store } = await instance(t);
  assert.equal((await call('/items/SW-0006/accept', 'POST', acceptance, manager)).status, 200);
  const added = await call('/items', 'POST', { baseVersion: 74, name: '第二条需求', totalPersonDays: 10 }, '产品甲');
  const id = (await added.json()).item.id;
  const intent = rows.map((row, i) => ({ ...row, ...(i === 0 ? { people: 2, personDays: 8 }
    : i === 1 ? { personDays: 2 } : { people: 2 }) }));
  assert.equal((await call(`/items/${id}/assignments`, 'POST', { baseVersion: 75, assignments: intent }, manager)).status, 200);
  const { waiting } = await (await call('/queue')).json();
  assert.deepEqual([waiting[0].trial.assignments[0].from, waiting[0].trial.finish, waiting[0].trial.train], ['2027-03-16', '2027-03-23', '27.04']);
  assert.equal(await store.currentVersion(), 76);
  assert.equal((await call('/pool/parallel', 'POST', { baseVersion: 76, name: '接入缓冲', type: '缓冲', poolId: 'P-007',
    from: '2027-03-17', to: '2027-03-17', personDays: 0.7 }, manager)).status, 200);
  const use = { baseVersion: 77, poolId: 'P-007', from: '2027-03-17', to: '2027-03-17', people: 0.3, reason: '临时使用' };
  assert.equal((await call('/buffer/use', 'POST', use, '测试组长甲')).status, 403);
  assert.equal((await call('/buffer/use', 'POST', use, manager)).status, 200);
  const { days } = await (await call('/capacity?from=2027-03-17&to=2027-03-17')).json();
  assert.deepEqual([days[0].pools['P-007'].occupied, days[0].pools['P-007'].remaining], [0.4, 0.6]);
});

test('X-09① 已接纳的需求按原池重新试算，只去掉本次承接的占用', async (t) => {
  const { call, store } = await instance(t);
  assert.equal((await call('/items/SW-0006/accept', 'POST', acceptance, manager)).status, 200);
  const change = await call('/items/SW-0006', 'PATCH', { baseVersion: 74, dependency: '账号接口' }, '产品甲');
  assert.equal(change.status, 200);
  const { result } = await (await call('/trials', 'POST', { itemId: 'SW-0006', assignments: acceptance.assignments })).json();
  assert.deepEqual([result.assignments[0].from, result.finish, result.train], ['2027-03-04', '2027-03-15', '27.03']);
  assert.ok(result.reasons.includes('依赖账号接口的就绪日期未定'));
  assert.equal(await store.currentVersion(), 75);
});

test('X-09②③ 依赖改晚只移动本需求，重新接纳时释放旧占用', async (t) => {
  const { call } = await instance(t);
  assert.equal((await call('/items/SW-0006/accept', 'POST', acceptance, manager)).status, 200);
  const change = await call('/items/SW-0006', 'PATCH', { baseVersion: 74, dependency: '账号接口', dependencyReady: '2027-03-08' }, '产品甲');
  const impact = (await change.json()).impact;
  assert.equal(change.status, 200);
  assert.deepEqual(impact.newDelays, ['SW-0006']);
  assert.deepEqual(impact.newOverloads.filter((row: any) => row.pool === 'P-002').map((row: any) => [row.date, row.shortage]),
    [['2027-03-16', 1], ['2027-03-17', 1]]);
  const trial = (await (await call('/trials', 'POST', { itemId: 'SW-0006', assignments: acceptance.assignments })).json()).result;
  assert.deepEqual([trial.assignments[0].from, trial.assignments[1].from, trial.finish, trial.train], ['2027-03-08', '2027-03-19', '2027-03-23', '27.04']);
  const reaccept = await call('/items/SW-0006/accept', 'POST', { ...acceptance, baseVersion: 75, committedTrain: '27.04', reason: '依赖已更新' }, manager);
  assert.equal(reaccept.status, 200);
  const after = (await (await call('/items/SW-0006')).json()).item;
  assert.deepEqual([after.firstCommit.train, after.committedTrain, after.assignments[0].planned.from, after.assignments[0].forecast.from],
    ['27.03', '27.04', '2027-03-04', '2027-03-08']);
});

test('V-13 前置超期先只占今天，实际晚完成后推后续并保留三套日期', async (t) => {
  const { call, onDate } = await instance(t);
  const created = await call('/items', 'POST', { baseVersion: 73, name: '前置晚完成算例', totalPersonDays: 14 }, '产品甲');
  const id = (await created.json()).item.id;
  const accepted = await call(`/items/${id}/accept`, 'POST', { baseVersion: 74, committedTrain: '27.03', reason: '端云排期', assignments: [
    { key: 'front', phase: '开发', pool: 'P-001', people: 2, personDays: 6, confirmed: true },
    { key: 'cloud', phase: '开发', pool: 'P-006', people: 2, personDays: 4, confirmed: true },
    { key: 'joint', phase: '开发', pool: 'P-001', people: 1, personDays: 1, predecessors: ['front', 'cloud'], confirmed: true },
    { key: 'foretest', phase: '测试', pool: 'P-002', people: 1, personDays: 2, confirmed: true },
    { key: 'cloudtest', phase: '测试', pool: 'P-008', people: 1, personDays: 1, side: '云侧', predecessors: ['cloud'], confirmed: true },
  ] }, manager);
  assert.equal(accepted.status, 200);
  assert.equal((await call(`/assignments/${id}-2/start`, 'POST', { baseVersion: 75 }, manager)).status, 200);
  onDate('2027-03-08');
  const current = async () => (await (await call(`/items/${id}`)).json()).item;
  const before = await current();
  assert.deepEqual([before.assignments[1].forecast.overdue, before.assignments[1].forecast.days, before.assignments[2].forecast.from,
    before.assignments[4].forecast.from, before.train], [true, ['2027-03-08'], '2027-03-09', '2027-03-09', '27.03']);
  assert.equal((await call(`/assignments/${id}-1/finish`, 'POST', { baseVersion: 76, actualStart: '2027-03-04', actualFinish: '2027-03-08' }, manager)).status, 200);
  onDate('2027-03-09');
  assert.equal((await call(`/assignments/${id}-2/finish`, 'POST', { baseVersion: 77, actualFinish: '2027-03-09' }, '组长乙')).status, 200);
  const after = await current();
  assert.deepEqual([after.assignments[1].planned.to, after.assignments[1].actualFinish, after.assignments[2].forecast.from,
    after.assignments[3].forecast.from, after.assignments[4].forecast.from, after.train, after.delayed],
    ['2027-03-05', '2027-03-09', '2027-03-10', '2027-03-11', '2027-03-10', '27.04', true]);
});

test('L5 / E-25 老工作直接登记；启动补跑按承接通知且当天不重复', async (t) => {
  const { call, onDate, clock, store } = await instance(t);
  const input = { baseVersion: 73, type: '需求', name: '双月版本老工作', totalPersonDays: 5, legacy: true, committedTrain: '双月版本',
    startDate: '2027-03-04', status: '进行中', assignments: [{ phase: '开发', pool: 'P-001', people: 1, personDays: 5, named: ['姓名:开发 7'] }] };
  assert.equal((await call('/items', 'POST', { ...input, type: '专项' }, manager)).status, 422);
  assert.equal((await call('/items', 'POST', input, '测试组长甲')).status, 403);
  const created = await call('/items', 'POST', input, '开发组长甲');
  const reply = await created.json();
  assert.equal(created.status, 200, JSON.stringify(reply.error));
  const item = (await (await call(`/items/${reply.item.id}`)).json()).item;
  assert.deepEqual([item.assignments[0].actualStart, item.committedTrain, item.train, item.delayed], ['2027-03-04', '双月版本', undefined, false]);
  onDate('2027-03-15');
  let last = '';
  const run = dailyTasks(clock, createViewReader(store, config, clock), createNotifier(store, clock), () => {}, () => last, (date) => { last = date; });
  await run(true);
  await run(true);
  const reminders = (await store.listNotifications('姓名:开发 7')).filter(({ kind, title }) => kind === 'overdue' && title.includes(input.name));
  assert.equal(reminders.length, 1);
  assert.match(reminders[0].body, /请点完成，或更新剩余天数$/);
});

test('A-05 / X-03 / X-10 开始日期锁定，可更正和重冻；更新与原预计一致时无影响', async (t) => {
  const { call, onDate, store } = await instance(t);
  assert.equal((await call('/items/SW-0006/accept', 'POST', acceptance, manager)).status, 200);
  onDate('2027-03-05');
  const zero = await call('/assignments/SW-0003-1/remaining', 'POST', { baseVersion: 74, remaining: 0, remainingAsOf: '2027-03-05' }, '开发 5');
  assert.equal(zero.status, 200);
  assert.deepEqual((await zero.json()).impact.trains, []);
  assert.equal((await call('/assignments/SW-0006-1/start', 'POST', { baseVersion: 75, actualStart: '2027-03-04' }, manager)).status, 200);
  onDate('2027-03-08');
  assert.equal((await call('/assignments/SW-0006-1/start', 'POST', { baseVersion: 76, actualStart: '2027-03-05' }, manager)).status, 422);
  assert.equal((await call('/corrections', 'POST', { baseVersion: 76, date: '2027-03-04', target: { type: 'assignment', id: 'SW-0006-1' },
    fields: { actualStart: '2027-03-05' }, reason: '更正录入日期' }, manager)).status, 200);
  await call('/capacity');
  assert.equal((await store.readFrozen('2027-03-04'))?.correctedBy, 77);
  onDate('2027-03-10');
  const same = await call('/assignments/SW-0001-1/remaining', 'POST', { baseVersion: 77, remaining: 6, remainingAsOf: '2027-03-10' }, '开发 1');
  assert.equal(same.status, 200);
  assert.deepEqual((await same.json()).impact.trains, []);
});

test('7.9 / C-12 已取消接口返回 404，标不发车预览先列出承诺阻挡', async (t) => {
  const { call } = await instance(t);
  assert.equal((await call('/people-view')).status, 404);
  assert.equal((await call('/items')).status, 404);
  for (const path of ['remaining', 'acceptance', 'status']) assert.equal((await call(`/items/SW-0003/${path}`, 'POST', { baseVersion: 73 }, manager)).status, 404);
  const input = { baseVersion: 73, depart: '否', reason: '检查不发车' };
  const preview = await call('/calendar/trains/27.03?preview=true', 'PUT', input, manager);
  assert.equal(preview.status, 200);
  assert.ok((await preview.json()).blockers.some(({ id }: { id: string }) => id === 'SW-0003'));
  assert.equal((await call('/calendar/trains/27.03', 'PUT', input, manager)).status, 422);
});

test('5.17 / K-01 / K-07 统计三层人力、实际来源、负载率和班次叠加', async (t) => {
  const { call } = await instance(t);
  const load = (await (await call('/capacity/load?from=2027-03-04&to=2027-03-15')).json()).pools.find((row: any) => row.id === 'P-007');
  assert.deepEqual([load.load, load.soon, load.overloadDays], [0.625, true, ['2027-03-04', '2027-03-05', '2027-03-08', '2027-03-09']]);
  const first = await (await call('/capacity?train=27.03&level=person')).json();
  const total = Object.values(first.categories).reduce<number[]>((result, row: any) => [result[0] + row.capacity, result[1] + row.occupied, result[2] + row.remaining], [0, 0, 0]);
  assert.deepEqual(total, [168, 48, 120]);
  assert.ok(first.days[0].sources['P-007'].find(({ id }: { id: string }) => id === 'SW-0009-1'));
  assert.ok(first.days[0].persons['姓名:开发 5'].occ.some(({ src }: { src: string }) => src === 'SW-0003-1'));
  const board = (await (await call('/board')).json()).items;
  assert.ok(board.find((row: any) => row.id === 'SW-0009').overloaded);
  const forecast = await call('/trials/saved', 'POST', { ...acceptance, itemId: 'SW-0006' }, '产品甲');
  assert.equal(forecast.status, 200);
  const trains = (await (await call('/overview?overlay=true')).json()).trains;
  const march = trains.find((row: any) => row.train === '27.03');
  assert.deepEqual([march.capacity.dev.people, march.hypothetical.dev.people], [7.4, 4.4]);
  const base = march.capacity.pools.find((row: any) => row.id === 'P-001');
  const overlay = march.hypothetical.pools.find((row: any) => row.id === 'P-001');
  assert.deepEqual([base.capacity, base.occupied, base.remaining, overlay.remaining], [64, 37, 27, 3]);
});

test('C-10 / C-09 起排日和不发车班次适用于第二版的成组试算', async (t) => {
  const { call, upload } = await instance(t, false, '2026-12-15');
  const book = await readWorkbook(readAsset('demo'));
  book.removeWorksheet('事务');
  const load = await upload(new Uint8Array(await book.xlsx.writeBuffer()), false);
  assert.equal(load.status, 200);
  const plan = await call('/trials', 'POST', { earliestStart: '2026-12-16', assignments: [
    { key: 'dev', phase: '开发', pool: 'P-001', people: 1, personDays: 5 },
    { key: 'test', phase: '测试', pool: 'P-002', people: 1, personDays: 1 },
  ] });
  const { result } = await plan.json();
  assert.deepEqual([result.assignments[0].from, result.finish, result.train], ['2027-01-04', '2027-01-11', '27.02']);
});

test('K-09 / K-13 / D-95 人力窗口的最小值、每日余量与月度数字', async (t) => {
  const { call } = await instance(t);
  const stats = async (from: string, to: string) => (await (await call(`/capacity?from=${from}&to=${to}`)).json());
  const march = await stats('2027-03-04', '2027-03-31');
  const april = await stats('2027-04-01', '2027-04-30');
  const totals = (days: any[], pool: string) => days.reduce((sum, row) => [sum[0] + row.pools[pool].capacity, sum[1] + row.pools[pool].remaining], [0, 0]);
  assert.deepEqual(totals(march.days, 'P-001'), [160, 75]);
  assert.deepEqual(totals(march.days, 'P-002'), [60, 39]);
  assert.deepEqual(totals(april.days, 'P-001'), [168, 129]);
  assert.deepEqual(totals(april.days, 'P-002'), [63, 48]);
  assert.deepEqual(march.windows[0].pools['P-001'].alwaysFree, ['开发 6', '开发 7', '开发 8']);
  assert.equal(april.windows.find((row: any) => row.train === '27.04').pools['P-002'].people, 2);
  assert.deepEqual(march.days.slice(0, 11).map((row: any) => row.pools['P-002'].remaining), [3, 3, 2, 2, 2, 3, 3, 3, 0, 0, 0]);
});

test('X-02 / C-03 / C-04 / C-07 调班次先预览，公共工作按原预算扣减', async (t) => {
  const { call, store } = await instance(t);
  assert.equal((await call('/items/SW-0006/accept', 'POST', acceptance, manager)).status, 200);
  const preview = await call('/calendar/trains/27.03?preview=true', 'PUT', { baseVersion: 74, fullTestDays: 4, reason: '联调补充' }, '测试组长甲');
  const body = await preview.json();
  assert.equal(preview.status, 200, JSON.stringify(body.error));
  assert.deepEqual([body.train.seal, body.train.fullTestDays], ['2027-03-12', ['2027-03-15', '2027-03-16', '2027-03-17', '2027-03-18']]);
  const pool = (train: string, id: string) => body.impact.trains.find((row: any) => row.train === train).pools.find((row: any) => row.pool === id).remaining;
  assert.deepEqual([pool('27.03', 'P-001'), pool('27.03', 'P-002'), pool('27.04', 'P-001'), pool('27.04', 'P-002')], [[3, 2], [18, 16], [86, 87], [36, 38]]);
  assert.deepEqual(body.impact.newOverloads.filter((row: any) => row.pool === 'P-002').map((row: any) => [row.date, row.shortage]), [['2027-03-15', 0.25]]);
  assert.ok(body.impact.newDelays.includes('SW-0006'));
  assert.equal(await store.currentVersion(), 74);
  const full = await (await call('/calendar/trains/27.03?preview=true', 'PUT', { baseVersion: 74, fullTestDays: 4, fullTestPersonDays: 120,
    reason: 'C-03' }, manager)).json();
  assert.equal(full.train.fullTestSeats, 30);
  const divide = await (await call('/calendar/trains/27.03?preview=true', 'PUT', { baseVersion: 74, fullTestPersonDays: 120,
    reason: 'C-04' }, manager)).json();
  assert.equal(divide.train.fullTestSeats, 40);
  assert.deepEqual(divide.train.devFixDays, ['2027-03-16', '2027-03-17', '2027-03-18', '2027-03-19', '2027-03-22', '2027-03-23', '2027-03-24']);
});

test('L4 / P-03 / P-05 / U-04 请假只提醒个人超载，挂池占用保持原预算', async (t) => {
  const { call, onDate } = await instance(t);
  const parallel = await call('/pool/parallel', 'POST', { baseVersion: 73, type: '问题处理', name: '3 月处理',
    poolId: 'P-001', from: '2027-03-01', to: '2027-03-31', personDays: 46, reason: '按月安排' }, manager);
  assert.equal(parallel.status, 200);
  const window = (await parallel.json()).impact.trains.find((row: any) => row.train === '27.03');
  assert.deepEqual(window.pools.find((row: any) => row.pool === 'P-001').remaining, [27, 11]);
  const leave = await call('/pool/leaves', 'POST', { baseVersion: 74, person: '开发 5', from: '2027-03-08', to: '2027-03-09' }, manager);
  assert.equal(leave.status, 200);
  const agree = (await leave.json()).impact.newOverloads.filter((row: any) => row.personName === '开发 5');
  assert.deepEqual(agree.map((row: any) => [row.date, row.shortage, row.cause]), [
    ['2027-03-08', 1, '请假和已有安排冲突'], ['2027-03-09', 1, '请假和已有安排冲突'],
  ]);
  onDate('2026-12-15');
  const period = '/capacity?from=2027-01-04&to=2027-02-15';
  const loads = async () => (await (await call(period)).json()).days.map((row: any) => row.pools['P-001'].occupied);
  const before = await loads();
  const buffer = await call('/pool/parallel', 'POST', { baseVersion: 75, type: '缓冲', poolId: 'P-001',
    from: '2027-01-04', to: '2027-02-15', personDays: 135 }, manager);
  assert.equal(buffer.status, 200);
  const after = await loads();
  assert.equal(after.length, 27);
  assert.deepEqual(after.map((value: number, index: number) => value - before[index]), Array(27).fill(5));
});

test('V-10 / D-150 公共工作按承诺权重分摊，没有候选池时报告待分摊', async (t) => {
  const { call } = await instance(t);
  const shared = async (train: string) => (await (await call('/capacity')).json()).shared.find((row: any) => row.train === train && row.category === '测试');
  assert.deepEqual((await shared('27.06')).totals, { 'P-002': 540, 'P-008': 360 });
  assert.equal((await call('/calendar/trains/27.04', 'PUT', { baseVersion: 73, fullTestPersonDays: 10,
    fullTestShares: { 'P-002': 7, 'P-008': 5 }, reason: '手工分摊' }, '测试组长甲')).status, 200);
  assert.deepEqual([(await shared('27.04')).charged, (await shared('27.04')).budget], [1200, 1000]);
  assert.equal((await call('/calendar/trains/27.04', 'PUT', { baseVersion: 74, fullTestShares: { 'P-002': 7 }, reason: '测试二组自动分摊' }, manager)).status, 200);
  assert.deepEqual((await shared('27.04')).totals, { 'P-002': 700, 'P-008': 300 });
  for (const number of [1, 2, 3, 4, 5]) {
    const end = await call(`/pool/people/${encodeURIComponent(`姓名:测试 ${number}`)}`, 'PATCH', { baseVersion: 74 + number, leaveDate: '2027-03-25' }, manager);
    assert.equal(end.status, 200);
  }
  const after = await shared('27.04');
  assert.deepEqual([after.budget, after.unallocated, after.charged, after.totals], [1000, 1000, 0, {}]);
});

test('S-09 跨到最后一个工作日的承接没有可上的班次', async (t) => {
  const { call } = await instance(t, true, '2026-12-15');
  const trial = await (await call('/trials', 'POST', { assignments: [
    { phase: '开发', pool: 'P-006', side: '端侧', people: 1, personDays: 248, named: ['姓名:小王'] },
  ] })).json();
  assert.deepEqual([trial.result.finish, trial.result.train, trial.result.margin], ['2027-12-31', '超出日历范围', undefined]);
});

test('X-01 剩余天数推迟测试，写入成功并报告前一段延期造成的超载', async (t) => {
  const { call, onDate } = await instance(t);
  assert.equal((await call('/items/SW-0006/accept', 'POST', acceptance, manager)).status, 200);
  onDate('2027-03-05');
  const result = await call('/assignments/SW-0003-1/remaining', 'POST', { baseVersion: 74, remaining: 4, remainingAsOf: '2027-03-05',
    reason: '接口联调问题' }, '开发 5');
  const changed = await result.json();
  assert.equal(result.status, 200, JSON.stringify(changed.error));
  assert.deepEqual(changed.impact.newDelays, ['SW-0003']);
  assert.deepEqual(changed.impact.newOverloads.filter((row: any) => row.pool === 'P-002').map((row: any) => [row.date, row.shortage, row.cause]),
    [['2027-03-16', 1, '前一段延期推进来的']]);
});

test('V-07 / V-08 / H-01 / A-11 分配、硬派、预计延期和本人权限', async (t) => {
  const { call } = await instance(t);
  const created = await call('/items', 'POST', { baseVersion: 73, name: '测试延期', totalPersonDays: 5 }, '产品甲');
  assert.equal(created.status, 200);
  const item = (await created.json()).item.id;
  const row = { phase: '开发', pool: 'P-007', people: 1, pct: 50, personDays: 2, manualStart: '2027-03-04' };
  const accepted = await call(`/items/${item}/accept`, 'POST', { baseVersion: 74, assignments: [{ ...row, confirmed: false }],
    committedTrain: '27.03', reason: '预留班次' }, manager);
  assert.equal(accepted.status, 200);
  const assign = { baseVersion: 75, assignments: [{ ...row, id: `${item}-1`, confirmed: true }] };
  const denied = await call(`/items/${item}/assignments`, 'POST', assign, manager);
  assert.equal(denied.status, 422);
  assert.match((await denied.json()).error.message, /接入组还可安排 -0.1 人，要 0.5 人/);
  const forced = await call(`/items/${item}/assignments/force`, 'POST', { ...assign, reason: '缩短等待' }, manager);
  assert.equal(forced.status, 200);
  assert.equal((await forced.json()).impact.newOverloads.find((row: any) => row.pool === 'P-007').shortage, 0.6);
  const start = await call(`/assignments/${item}-1/start`, 'POST', { baseVersion: 76 }, '接入组长甲');
  assert.equal(start.status, 200);
  const wrong = await call(`/assignments/${item}-1/remaining`, 'POST', { baseVersion: 77, remaining: 9 }, '开发 6');
  assert.equal(wrong.status, 403);
  // 1.1.0 起 details 另有 holders（D-171、D-183），原有三项不变
  const { holders, ...details } = (await wrong.json()).error.details;
  assert.deepEqual(details, { required: 3, have: 2, roles: ['开发'] });
  assert.ok(holders.length);
  const late = await call(`/assignments/${item}-1/remaining`, 'POST', { baseVersion: 77, remaining: 9, reason: '工作量变化' }, '接入组长甲');
  assert.equal(late.status, 200);
  assert.deepEqual((await late.json()).impact.newDelays, [item]);
  const after = (await (await call(`/items/${item}`)).json()).item;
  assert.deepEqual([after.committedTrain, after.train, after.delayed], ['27.03', '27.04', true]);
});

test('V-03② / V-05 / V-06 点开始、按日推进、保留首次计划和完成当日占用', async (t) => {
  const { call, onDate } = await instance(t);
  assert.equal((await call('/items/SW-0006/accept', 'POST', acceptance, manager)).status, 200);
  onDate('2027-03-05');
  const newItem = async () => (await (await call('/items/SW-0006')).json()).item;
  assert.equal((await newItem()).assignments[0].forecast.late, true);
  onDate('2027-03-08');
  const b = (await (await call('/items/SW-0003')).json()).item;
  assert.deepEqual([b.assignments[0].forecast.overdue, b.assignments[0].forecast.days, b.assignments[1].forecast.from],
    [true, ['2027-03-08'], '2027-03-09']);
  assert.equal((await call('/assignments/SW-0006-1/start', 'POST', { baseVersion: 74, actualStart: '2027-03-09' }, manager)).status, 422);
  assert.equal((await call('/assignments/SW-0006-1/start', 'POST', { baseVersion: 74, actualStart: '2027-03-08' }, manager)).status, 200);
  const plan = await newItem();
  assert.deepEqual([plan.assignments[0].planned.from, plan.assignments[0].actualStart, plan.train, plan.delayed],
    ['2027-03-04', '2027-03-08', '27.04', true]);
  assert.equal((await call('/assignments/SW-0006-1/start', 'POST', { baseVersion: 75, actualStart: '2027-03-05' }, manager)).status, 422);
  onDate('2027-03-10');
  const done = await call('/assignments/SW-0008-1/finish', 'POST', { baseVersion: 75, actualFinish: '2027-03-10' }, '接入组长甲');
  const result = await done.json();
  assert.equal(done.status, 200, JSON.stringify(result.error));
  assert.equal(result.assignment.actualPersonDays, 3);
  const item = (await (await call('/items/SW-0008')).json()).item;
  assert.equal(item.status, '已完成');
  assert.equal(item.committedTrain, undefined);
  const access = (await (await call('/capacity?from=2027-03-10&to=2027-03-11')).json()).days;
  assert.deepEqual(access.map((day: any) => day.pools['P-007'].occupied), [1.1, 0]);
  assert.equal((await call('/me/assignments')).status, 401);
  const mine = await (await call('/me/assignments', 'GET', undefined, '接入组长甲')).json();
  assert.deepEqual(mine.assignments.map((row: any) => row.id), ['SW-0009-1', 'SW-0008-1']);
});

test('H-04 / H-05 / V-10② 云组加人、改产能来源、全量测试手工分摊', async (t) => {
  const { call } = await instance(t);
  const unchanged = await (await call('/pools/P-007?preview=true', 'PATCH', { baseVersion: 73, source: '按成员', reason: '要逐人校验' }, manager)).json();
  assert.deepEqual(unchanged.capacityChange, [1, 1]);
  assert.equal(unchanged.dataVersion, 73);
  const add = await call('/pool/people', 'POST', { baseVersion: 73, name: '云组新增成员', poolId: 'P-006', pct: 50 }, '测试组长甲');
  assert.equal(add.status, 200);
  const march = (await add.json()).impact.trains.find((row: any) => row.train === '27.03');
  assert.deepEqual(march.pools.find((row: any) => row.pool === 'P-006').remaining, [36, 40]);
  const added = await call('/pool/people', 'POST', { baseVersion: 74, name: '接入成员', poolId: 'P-007', pct: 50 }, '测试组长甲');
  assert.equal(added.status, 200);
  const exact = async () => (await (await call('/pools/P-007')).json()).pool;
  assert.deepEqual([(await exact()).source, (await exact()).capacity], ['按人数', 1]);
  const adjust = await call(`/pool/people/${encodeURIComponent('姓名:接入组长甲')}`, 'PATCH', { baseVersion: 75, pct: 50 }, manager);
  assert.equal(adjust.status, 200);
  const source = await call('/pools/P-007', 'PATCH', { baseVersion: 76, source: '按成员', reason: '试点逐人排' }, manager);
  assert.equal(source.status, 200);
  assert.equal((await exact()).capacity, 1);
  const params = await call('/calendar/trains/27.04', 'PUT', { baseVersion: 77, fullTestPersonDays: 10,
    fullTestShares: { 'P-002': 7, 'P-008': 2 }, reason: '调整全量测试' }, '测试组长甲');
  assert.equal(params.status, 200);
  const book = (await (await call('/capacity')).json()).shared.find((row: any) => row.train === '27.04' && row.category === '测试');
  assert.deepEqual([book.budget, book.charged, book.totals], [1000, 900, { 'P-002': 700, 'P-008': 200 }]);
});

test('H-11 正式导入按等级采用工具角色，其余人员字段照常更新', async (t) => {
  const { upload, call } = await instance(t);
  const book = await readWorkbook(readAsset('demo'));
  for (const sheet of book.worksheets) if (sheet.name !== '人员') book.removeWorksheet(sheet.id);
  const people = book.getWorksheet('人员')!;
  for (let row = 2; row <= people.rowCount; row++) people.getRow(row).values = [];
  people.getRow(2).values = ['开发 6', null, '开发', '甲组', null, new Date('2027-12-31T00:00:00Z'), '开发、管理员'];
  people.getRow(3).values = ['开发 9', null, '开发', '甲组', null, null, '开发组长'];
  const bytes = new Uint8Array(await book.xlsx.writeBuffer());
  const preview = await (await upload(bytes, true, 73, '开发组长甲')).json();
  assert.equal(preview.issues.filter((row: any) => row.message === '改工具角色要 5 级').length, 2);
  const confirmed = await (await upload(bytes, false, 73, '开发组长甲')).json();
  const march = confirmed.impact.trains.find((row: any) => row.train === '27.03');
  assert.deepEqual(march.pools.find((row: any) => row.pool === 'P-001').remaining, [27, 35]);
  const level = async (name: string) => (await (await call('/session', 'GET', undefined, name)).json()).level;
  assert.equal(await level('开发 6'), 2);
  assert.equal(await level('开发 9'), 2);
  const second = await (await upload(bytes, false, confirmed.dataVersion, manager)).json();
  assert.equal(second.issues.filter((row: any) => row.message === '改工具角色要 5 级').length, 0);
  assert.equal(await level('开发 6'), 5);
  assert.equal(await level('开发 9'), 4);
});

test('V-07 指定人只剩 40%，正常确认拒绝，硬派显示个人超载 10 个百分点', async (t) => {
  const { call } = await instance(t);
  const other = await call('/pool/parallel', 'POST', { baseVersion: 73, type: '公共事务', personId: '姓名:小王', pct: 60,
    from: '2027-03-04', to: '2027-03-04' }, manager);
  assert.equal(other.status, 200);
  const item = (await (await call('/items', 'POST', { baseVersion: 74, name: '个人超载算例', totalPersonDays: 0.5 }, '产品甲')).json()).item;
  const row = { phase: '开发', pool: 'P-006', people: 1, pct: 50, personDays: 0.5, named: ['姓名:小王'], manualStart: '2027-03-04' };
  const accepted = await call(`/items/${item.id}/accept`, 'POST', { baseVersion: 75, assignments: [row], committedTrain: '27.03', reason: '接纳' }, manager);
  assert.equal(accepted.status, 200);
  const payload = { baseVersion: 76, assignments: [{ ...row, id: `${item.id}-1`, confirmed: true }] };
  const denied = await call(`/items/${item.id}/assignments`, 'POST', payload, manager);
  assert.equal(denied.status, 422);
  assert.match((await denied.json()).error.message, /小王 还有 40%，要 50%/);
  const forced = await call(`/items/${item.id}/assignments/force`, 'POST', { ...payload, reason: '赶封版' }, manager);
  const result = await forced.json();
  assert.equal(forced.status, 200, JSON.stringify(result.error));
  const load = result.impact.newOverloads.find((row: any) => row.personName === '小王');
  assert.deepEqual([load.shortage, load.cause, load.reasons], [0.1, '硬派', ['赶封版']]);
  assert.ok(result.impact.newOverloads.every((row: any) => row.person || row.pool !== 'P-006'));
});

test('H-06 开发承接换池，配合测试意向跟着换池且继续不占', async (t) => {
  const { call } = await instance(t);
  const created = await call('/items', 'POST', { baseVersion: 73, name: '换池演示', totalPersonDays: 3 }, '产品甲');
  const id = (await created.json()).item.id;
  const accepted = await call(`/items/${id}/accept`, 'POST', { baseVersion: 74, committedTrain: '27.03', reason: '待确认测试', assignments: [
    { phase: '开发', pool: 'P-001', people: 1, personDays: 2, confirmed: true },
    { phase: '测试', pool: 'P-002', people: 1, personDays: 1, confirmed: false },
  ] }, manager);
  assert.equal(accepted.status, 200);
  const before = (await (await call(`/items/${id}`)).json()).item.assignments.find((row: any) => row.phase === '配合测试');
  assert.equal(before.poolId, 'P-001');
  const changed = await call(`/items/${id}/assignments`, 'POST', { baseVersion: 75, assignments: [{ id: `${id}-1`, pool: 'P-006' }] }, manager);
  const reply = await changed.json();
  assert.equal(changed.status, 200, JSON.stringify(reply.error));
  const after = (await (await call(`/items/${id}`)).json()).item.assignments.filter((row: any) => row.phase === '配合测试');
  assert.deepEqual(after.map((row: any) => [row.id, row.poolId, row.confirmed]), [[before.id, 'P-006', false]]);
});

test('V-14 配合前 3 天，测试和配合一起找日子，完成后确认实际人天', async (t) => {
  const { call, store, onDate } = await instance(t);
  const blocked = await call('/pool/parallel', 'POST', { baseVersion: 73, type: '公共事务', personId: '姓名:小王', pct: 80,
    from: '2027-03-09', to: '2027-03-09' }, manager);
  assert.equal(blocked.status, 200);
  const created = await call('/items', 'POST', { baseVersion: 74, name: '两轮测试', totalPersonDays: 5, earliestStart: '2027-03-08' }, '产品甲');
  const id = (await created.json()).item.id;
  const accepted = await call(`/items/${id}/accept`, 'POST', { baseVersion: 75, committedTrain: '27.04', reason: '两轮安排', assignments: [
    { key: 'round-1', phase: '测试', pool: 'P-002', people: 1, personDays: 4, named: ['姓名:测试 1'], confirmed: true },
    { key: 'support', phase: '配合测试', pool: 'P-006', people: 1, pct: 30, named: ['姓名:小王'], follows: ['round-1'], span: 3, confirmed: true },
    { key: 'round-2', phase: '测试', pool: 'P-002', people: 1, personDays: 1, predecessors: ['round-1'], named: ['姓名:测试 2'], confirmed: true },
  ] }, manager);
  const data = await accepted.json();
  assert.equal(accepted.status, 200, JSON.stringify(data.error));
  const phases = (await (await call(`/items/${id}`)).json()).item.assignments;
  assert.deepEqual(phases.map((row: any) => [row.forecast.from, row.forecast.to]),
    [['2027-03-10', '2027-03-15'], ['2027-03-10', '2027-03-12'], ['2027-03-19', '2027-03-19']]);
  onDate('2027-03-15');
  const finished = await call(`/assignments/${id}-1/finish`, 'POST', { baseVersion: 76, actualStart: '2027-03-10',
    actualFinish: '2027-03-15', reportNo: 'R-1' }, '测试 1');
  assert.equal(finished.status, 200);
  const automatic = (await (await call(`/items/${id}`)).json()).item.assignments[1];
  assert.equal(automatic.forecast.finishedOn, '2027-03-12');
  assert.equal(automatic.actualPersonDays, undefined);
  assert.ok((await store.listNotifications('姓名:小王')).some((row) => row.kind === 'cotest-actual'));
  const actual = await call(`/assignments/${id}-2/actual`, 'POST', { baseVersion: 77, actualPersonDays: 0.9 }, '小王');
  assert.equal(actual.status, 200);
  assert.equal((await actual.json()).assignment.actualPersonDays, 0.9);
  const [written] = await store.listEntries({ afterSeq: 77 });
  assert.deepEqual(written.payload.actualPersonDays, [null, 90]);
});

test('L2 / K-14②③ 让路先预览，确认一次写两条，期望余量由程序计算', async (t) => {
  const { call } = await instance(t);
  const old = await call('/items/SW-0006/accept', 'POST', acceptance, manager);
  assert.equal(old.status, 200);
  const proposed = (await (await call('/items', 'POST', { baseVersion: 74, name: '急需求', totalPersonDays: 14 }, '产品甲')).json()).item;
  const intents = await call(`/items/${proposed.id}/assignments`, 'POST', { baseVersion: 75, assignments: rows.map((row, index) =>
    ({ ...row, personDays: index === 0 ? 12 : index === 1 ? 2 : undefined, confirmed: false })) }, manager);
  assert.equal(intents.status, 200);
  const input = { baseVersion: 76, insertItemId: proposed.id, yieldItemId: 'SW-0006', reason: '急需求客户要求当班上线' };
  const preview = await call('/queue/yield?preview=true', 'POST', input, manager);
  const proposedChange = await preview.json();
  assert.equal(preview.status, 200, JSON.stringify(proposedChange.error));
  assert.deepEqual(proposedChange.trials.map((trial: any) => [trial.train, trial.finish]), [['27.03', '2027-03-11'], ['27.04', '2027-03-23']]);
  const april = proposedChange.impact.trains.find((row: any) => row.train === '27.04');
  assert.deepEqual(april.pools.filter((pool: any) => ['P-001', 'P-002'].includes(pool.pool)).map((pool: any) => pool.remaining), [[86, 68], [36, 33]]);
  assert.equal(proposedChange.dataVersion, 76);
  const confirmed = await call('/queue/yield', 'POST', input, manager);
  const result = await confirmed.json();
  assert.equal(confirmed.status, 200, JSON.stringify(result.error));
  assert.equal(result.dataVersion, 78);
});

test('K-14④ 已开始的承接仍占着，只重排没开始的测试和配合', async (t) => {
  const { call } = await instance(t);
  assert.equal((await call('/items/SW-0006/accept', 'POST', acceptance, manager)).status, 200);
  assert.equal((await call('/assignments/SW-0006-1/start', 'POST', { baseVersion: 74 }, manager)).status, 200);
  const proposed = (await (await call('/items', 'POST', { baseVersion: 75, name: '插队算例', totalPersonDays: 14 }, '产品甲')).json()).item;
  const intents = await call(`/items/${proposed.id}/assignments`, 'POST', { baseVersion: 76, assignments: rows.map((row, i) =>
    ({ ...row, personDays: i === 0 ? 12 : i === 1 ? 2 : undefined, confirmed: false })) }, manager);
  assert.equal(intents.status, 200);
  const queue = async () => (await (await call('/queue')).json()).candidates.find((row: any) => row.id === 'SW-0006');
  assert.equal((await queue()).canYield, true);
  const preview = await call('/queue/yield?preview=true', 'POST', { baseVersion: 77, insertItemId: proposed.id, yieldItemId: 'SW-0006' }, manager);
  const result = await preview.json();
  assert.equal(preview.status, 200, JSON.stringify(result.error));
  assert.deepEqual(result.trials[1].assignments.map((row: any) => row.id), ['SW-0006-2', 'SW-0006-3']);
  assert.equal((await call('/assignments/SW-0006-2/start', 'POST', { baseVersion: 77 }, manager)).status, 200);
  assert.equal((await queue()).canYield, false);
});

test('V-15 ③ / V-16 / V-17 迁移旧计划测试开始日、首次承诺和两种已完成', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'capboard-v1-fixture-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const db = join(dataDir, 'capboard.db');
  const old = new DatabaseSync(db);
  try {
    old.exec(readAsset('schema').toString('utf8').replace(/^  level[ \t]+INTEGER,.*\r?\n/m, ''));
    old.prepare('INSERT INTO schema_version VALUES (1, ?, ?)').run('2027-03-03T18:30:00+08:00', '0.1.0');
    const addition = [
      extraEntry(35, 'remaining.update', { type: 'item', id: 'SW-0003' },
        { devDaysEach: [2, 0], testDaysEach: [3, 2], remainingAsOf: ['2027-03-03', '2027-03-05'] }, '2027-03-05'),
      extraEntry(36, 'item.update', { type: 'item', id: 'SW-0003' }, { plannedTestStart: [null, '2027-03-11'] }, '2027-03-05'),
      extraEntry(37, 'item.update', { type: 'item', id: 'SW-0001' }, { committedTrain: ['27.04', '27.05'] }, '2027-03-05'),
      extraEntry(38, 'acceptance.pass', { type: 'item', id: 'SW-0001' }, { date: '2027-03-05', reportNo: 'R-A' }, '2027-03-05'),
      extraEntry(39, 'train.boarding', { type: 'item', id: 'SW-0001' }, { boardedTrain: '27.05' }, '2027-03-05'),
      extraEntry(40, 'item.status', { type: 'item', id: 'SW-0004' }, { status: ['已接纳', '已完成'] }, '2027-03-05'),
    ];
    const insert = old.prepare(`INSERT INTO entries (at, by_id, by_name, roles, client, kind, target_type, target_id,
      base_version, payload, reason, import_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const [index, entry] of [...await d1Entries(), ...addition].entries()) {
      insert.run(entry.at, entry.by, entry.byName, JSON.stringify(entry.roles), entry.client, entry.kind, entry.target.type,
        entry.target.id, index, JSON.stringify(entry.payload), entry.reason ?? null, index < 34 ? 1 : null);
    }
  } finally { old.close(); }
  const clock = createClock('2027-03-05');
  const before = SQLiteStore.readLegacyEntries(db, clock);
  await migrateV1({ db, dataDir, file: '', host: '127.0.0.1', port: 0, instance: '体验', demo: false, fixedToday: '2027-03-05',
    calendar: config, roleLevels: defaultRoleLevels, freeSoonWorkdays: 10, retentionDays: 90, plugin: undefined,
    overload: { windowDays: 60, minDays: 12 }, admins: undefined, approveFromLevel: 3 });
  const after = await SQLiteStore.open(db, clock);
  try {
    const records = await after.listEntries();
    assert.ok(records.every((record) => record.level === null && record.by === '系统:迁移' && record.reason === '从第一版迁移'));
    const state = replay(records);
    const a = state.items.get('SW-0001')!.value;
    const b = state.items.get('SW-0003')!.value;
    assert.deepEqual([a.boardedTrain, a.closed, state.items.get('SW-0004')!.value.closed], ['27.05', undefined, true]);
    assert.deepEqual(a.assignments?.filter(({ phase }) => phase === '测试').map((row) => [row.reportNo, row.actualFinish]), [['R-A', '2027-03-05']]);
    assert.deepEqual(state.firstCommits.get(a.id), { train: '27.04', by: before.find((row) => row.target.id === a.id)!.by,
      at: before.find((row) => row.target.id === a.id)!.at, importId: 1 });
    assert.deepEqual(b.assignments?.map((row) => [row.phase, row.manualStart]), [['测试', '2027-03-11'], ['配合测试', undefined]]);
  } finally { after.close(); }
});
