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
    assert.match(body.error.message, new RegExp(`需要 ${required} 级.*你现在是 ${required - 1} 级`));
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
  assert.match((await cycle.json()).error.message, /前置互相等待/);
  const result = await (await call('/trials', 'POST', { assignments: [
    { key: 'test', phase: '测试', pool: 'P-002', people: 1, personDays: 1, manualStart: '2027-03-11' },
    { key: 'support-a', phase: '配合测试', pool: 'P-007', people: 1, pct: 60, follows: ['test'] },
    { key: 'support-b', phase: '配合测试', pool: 'P-007', people: 1, pct: 60, follows: ['test'] },
  ] })).json();
  assert.equal(result.result.feasible, false);
  assert.match(result.result.problems[0].message, /接入组只剩 1 人，要 1\.2 人/);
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
  assert.match(reminders[0].body, /请点完成，或改剩余天数$/);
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
  assert.match((await denied.json()).error.message, /接入组只剩 -0.1 人，要 0.5 人/);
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
  assert.match((await denied.json()).error.message, /小王只剩 40%，要 50%/);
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
