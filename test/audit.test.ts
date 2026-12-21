import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import ExcelJS from 'exceljs';
import { readAsset } from '../src/assets.ts';
import { auditPage, buildAudit, conflictsSince, upgradeText } from '../src/core/audit.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import type { Entry } from '../src/data/store.ts';
import { readWorkbook } from '../src/io/read-xlsx.ts';
import { conflictRows } from '../src/server/write.ts';
import { effectLine } from '../src/web/audit-view.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { startAccounts } from './support/accounts.ts';
import { config, schema2D1 } from './support/d1.ts';

/** 选人模式的 D1（第二版，seq 1～73），今天 2027-03-04。 */
async function d1(t: TestContext) {
  // 钟定在北京时间 10:00：固定日子的钟取的是本机时分（改动记录已改成按 seq 倒序，这里留着不碍事）
  const clock = createClock('2027-03-04', () => new Date('2027-03-04T02:00:00Z'));
  const store = await SQLiteStore.open(':memory:', clock);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar: config, instance: '体验', logError: (_, error) => t.diagnostic(String(error)) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  const url = `http://127.0.0.1:${address.port}/api/v1`;
  async function call(path: string, method = 'GET', data?: Record<string, unknown>, user?: string) {
    const body = data && method !== 'GET' ? { baseVersion: await store.currentVersion(), ...data } : undefined;
    const response = await fetch(url + path, { method, body: body ? JSON.stringify(body) : undefined,
      headers: { ...(user ? { 'X-Capboard-User': encodeURIComponent(user) } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) } });
    const json = await response.json() as any;
    if (method !== 'GET') assert.equal(response.status, 200, `${method} ${path} ${JSON.stringify(json.error)}`);
    return json;
  }
  async function upload(bytes: Uint8Array, user: string) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)]), '班次参数.xlsx');
    form.append('baseVersion', String(await store.currentVersion()));
    form.append('reason', '27.03、27.04 全量测试多测一天');
    const response = await fetch(`${url}/imports`, { method: 'POST', body: form, headers: { 'X-Capboard-User': encodeURIComponent(user) } });
    const json = await response.json() as any;
    assert.equal(response.status, 200, JSON.stringify(json.error));
    return json;
  }
  return { call, upload, store };
}

const texts = (row: any) => row.changes.map(({ text }: { text: string }) => text);

test('F-58 / H-50 / R-10 改前改后、重排、删除', async (t) => {
  const { call } = await d1(t);
  const people = (await call('/people')).people as { id: string; name: string }[];
  const dev5 = people.find(({ name }) => name === '开发 5')!.id;
  await call(`/pool/people/${encodeURIComponent(dev5)}`, 'PATCH', { pct: 80, reason: '兼做别的事' }, '开发组长甲');
  // D1 里需求 B 的开发已开始，路由不让改池（只能改人数、比例、剩余天数和负责人）；改需求 C 没开始的开发那一段
  await call('/items/SW-0007/assignments', 'POST', { assignments: [{ id: 'SW-0007-2', pool: 'P-006' }], reason: '支援云侧' }, '开发经理乙');
  await call('/assignments/SW-0001-1/remaining', 'POST', { remaining: 13, remainingAsOf: '2027-03-04', reason: '联调发现接口要改' }, '开发经理乙');
  // 再提两条，凑够三条以上重排：把最后一条挪到最前，其余各往后一位
  for (const name of ['需求 G', '需求 H']) await call('/items', 'POST', { name, totalPersonDays: 5 }, '产品甲');
  const waiting = (await call('/queue')).waiting.map(({ id }: { id: string }) => id) as string[];
  assert.ok(waiting.length >= 3);
  const order = [waiting.at(-1)!, ...waiting.slice(0, -1)];
  await call('/queue/order', 'POST', { ids: order }, '开发经理乙');
  const leave = await call('/pool/leaves', 'POST', { person: '开发 2', from: '2027-03-08', to: '2027-03-08', note: '看牙' }, '开发组长甲');
  await call(`/pool/leaves/${leave.id}`, 'DELETE', { reason: '记错人了' }, '开发组长甲');

  const all = await call('/audit?from=2027-03-04', 'GET', undefined, '开发经理乙');
  const top = all.rows.slice(0, 8);
  assert.deepEqual(top.map((row: any) => row.kind),
    ['leave.delete', 'leave.upsert', 'queue.reorder', 'item.create', 'item.create', 'assign.remaining', 'assign.save', 'person.upsert']);
  for (const row of top) assert.ok(row.byName && row.at && typeof row.level === 'number' && row.target.name, '每条写谁（带等级）、时间、对象');
  const [deleted, , reorder, , , remaining, moved, pct] = top;
  assert.deepEqual(texts(pct), ['比例：100% → 80%']);
  assert.equal(pct.reason, '兼做别的事');
  assert.equal(pct.level, 4, 'D1 的开发组长是 4 级');
  // W-54：改承接的池、改剩余天数，payload 里没有原值也写出改前改后
  assert.ok(texts(moved).includes('开发（云组）：组：开发甲组 → 云组'), JSON.stringify(texts(moved)));
  assert.deepEqual(moved.changes.find(({ field }: { field: string }) => field === 'poolId'),
    { field: 'poolId', label: '开发（云组）：组', before: 'P-001', after: 'P-006', item: 'SW-0007', assignment: 'SW-0007-2', text: '开发（云组）：组：开发甲组 → 云组' });
  assert.equal(moved.target.name, '需求 C');
  assert.ok(texts(remaining).some((text: string) => /^开发（开发甲组）：剩余天数：\d+ 天 → 13 天$/.test(text)), JSON.stringify(texts(remaining)));
  assert.ok(remaining.refs.includes('item:SW-0001'), '承接的写入关联回需求');
  assert.ok(remaining.effect, '“带来的”取这条写入的影响');
  // P6 对照：带来的不能是空的；网页写“带来的：……”
  assert.ok(remaining.effect.text, JSON.stringify(remaining.effect));
  assert.match(remaining.effect.text, /^大需求 A 预计 27\.04 → 27\.05；/);
  assert.equal(effectLine(remaining), `带来的：${remaining.effect.text}`);
  // 没挪需求的写入（开发 5 的比例），带来的也写各班的还剩（7.8 节）。
  // R-10：原来的断言把“开发还剩 x → y 人天（每天至少 a → b 人）”当对的；检视定按池写人、按天写超载（W-31，原型 v11-changes.html）
  assert.equal(pct.effect?.text, '开发 5 在 3 月 4～10 日每天已排 100%，超出 20%；27.03 开发甲组还可安排 3 → 2.8 人；27.04 开发甲组还可安排 4 → 3.8 人；另有 8 班可安排的人手变了', JSON.stringify(pct.effect));
  assert.ok(pct.effect.trains.every(({ remaining: [from, to], people: [was, now] }: any) => from !== to || was !== now));
  // 排队重排每条位置变了的需求一行
  assert.deepEqual(reorder.changes.map(({ item }: { item: string }) => item).sort(), [...waiting].sort(), JSON.stringify(texts(reorder)));
  assert.ok(texts(reorder).includes(`需求 H：排队：第 ${waiting.length} → 第 1`), JSON.stringify(texts(reorder)));
  assert.ok(reorder.changes.every(({ text }: { text: string }) => /：排队：第 \d+ → 第 \d+$/.test(text)));
  // 删除写删掉以前的值
  assert.equal(deleted.summary, '删除：3 月 8 日；说明：看牙');
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.target.name, '开发 2');
  assert.equal(deleted.reason, '记错人了');

  // 筛选和计数
  const today = await call('/audit?from=2027-03-04&to=2027-03-04', 'GET', undefined, '开发经理乙');
  assert.equal(today.total, today.rows.length);
  assert.equal((await call('/audit?type=person&from=2027-03-04', 'GET', undefined, '开发经理乙')).total, today.rows.filter((row: any) => row.category === 'person').length);
  const byLead = await call(`/audit?by=${encodeURIComponent('姓名:开发组长甲')}`, 'GET', undefined, '开发经理乙');
  assert.deepEqual(byLead.rows.map((row: any) => row.kind), ['leave.delete', 'leave.upsert', 'person.upsert']);
  assert.equal(byLead.total, 3);
  const system = await call(`/audit?by=${encodeURIComponent('系统')}`, 'GET', undefined, '开发经理乙');
  assert.deepEqual(system.rows.map((row: any) => row.kind), ['import'], '初始导入的 38 条归成一批');
  assert.equal(system.rows[0].entries.length, 38);
  assert.equal((await call('/audit?to=2027-03-03', 'GET', undefined, '开发经理乙')).total, 1);
  const paged = await call('/audit?from=2027-03-04&cursor=2', 'GET', undefined, '开发经理乙');
  assert.deepEqual(paged.rows[0], all.rows[2]);
  assert.equal(paged.total, all.total);
});

test('F-58 / H-51 导入、撤销试算、新老日历记录', async (t) => {
  const { call } = await d1(t);
  // ① 第 1 批导入一批一行，带逐条
  const batch = (await call('/audit?type=import')).rows;
  assert.equal(batch.length, 1);
  assert.equal(batch[0].importId, 1);
  assert.equal(batch[0].fileName, 'd1.xlsx');
  assert.equal(batch[0].noChange, false);
  assert.ok(batch[0].entries.every((row: any) => row.importId === 1));
  // ② 保存、撤销两条都在
  const saved = await call('/trials/saved', 'POST', { name: '15 人天的新事务', assignments: [{ key: 'a1', phase: '开发', pool: 'P-001', people: 3, pct: 100, personDays: 15 }] }, '产品甲');
  await call(`/trials/saved/${saved.trialId}`, 'DELETE', { reason: '范围还没和 SE 对过' }, '开发经理乙');
  const trials = (await call('/audit?type=trial')).rows;
  assert.deepEqual(trials.map((row: any) => row.kind), ['entry.revoke', 'trial.save']);
  const train = saved.trial.train ?? '未定';
  assert.equal(trials[1].summary, `保存这次结果：预计 ${train}`);
  assert.match(trials[0].summary, new RegExp(`^撤销保存的结果：产品甲 \\d\\d:\\d\\d 保存的那次（当时预计 ${train.replace('.', '\\.')}）$`));
  assert.equal(trials[0].target.name, '15 人天的新事务');
  // ③ 1.0.0 的老记录写“没指定 → 9 人天”；1.1.0 写入时记了默认值的写“没指定（按默认 3 天）→ 4 天”
  await call('/calendar/trains/27.04', 'PUT', { fullTestDays: 4, reason: '新机型多' }, '测试组长甲');
  const history = (await call(`/audit?target=${encodeURIComponent('train:27.04')}`)).rows;
  assert.deepEqual(texts(history[0]), ['全量测试天数：没指定（按默认 3 天）→ 4 天']);
  assert.deepEqual(history[0].changes[0].default, { value: 3, from: 'builtin' });
  const old = history.at(-1);
  assert.equal(old.importId, 1);
  assert.ok(texts(old).includes('全量测试人天：没指定 → 9 人天'), JSON.stringify(texts(old)));
  assert.equal(old.changes.find(({ field }: { field: string }) => field === 'fullTestPersonDays').after, 9, '人天按对外单位');
});

test('F-58 / H-53 别处的改动', async (t) => {
  const { call } = await d1(t);
  // 改大需求 A 承诺的那一班的日子：不是改它本身，但让它预计换班
  const moved = await call('/calendar/trains/27.04', 'PUT', { releaseDate: '2027-04-16', reason: '整机提前' }, '开发经理乙');
  await call('/assignments/SW-0001-1/remaining', 'POST', { remaining: 13, remainingAsOf: '2027-03-04', reason: '联调发现接口要改' }, '开发经理乙');
  const shift = moved.impact.itemTrains.find(({ item }: { item: string }) => item === 'SW-0001');
  assert.ok(shift, JSON.stringify(moved.impact.itemTrains));
  const history = await call(`/audit?target=${encodeURIComponent('item:SW-0001')}`);
  assert.ok(history.rows.some((row: any) => row.kind === 'assign.remaining'), '它的承接的改动也列在这里');
  assert.ok(history.rows.every((row: any) => row.refs.includes('item:SW-0001')));
  const elsewhere = history.elsewhere.find((row: any) => row.kind === 'train.param');
  assert.ok(elsewhere, JSON.stringify(history.elsewhere));
  assert.equal(elsewhere.target.id, '27.04');
  assert.match(elsewhere.for, new RegExp(`^给大需求 A 带来的：预计 ${shift.from} → ${shift.to}；`.replaceAll('.', '\\.')));
  assert.ok(!elsewhere.for.includes('需求 B'), '只写这条需求的那几项');
  assert.ok(typeof elsewhere.seq === 'number', '链接到那条记录');
});

test('F-58 / E-31 导入两次同一份班次参数表', async (t) => {
  const { call, upload } = await d1(t);
  const demo = await readWorkbook(readAsset('demo'));
  const sheet = demo.getWorksheet('班次参数')!;
  const workbook = new ExcelJS.Workbook();
  const copy = workbook.addWorksheet('班次参数');
  sheet.eachRow((row, line) => {
    const values = (row.values as unknown[]).slice(1);
    if (line > 1 && ['27.03', '27.04'].includes(String(values[0]))) values[3] = 4;
    copy.addRow(values);
  });
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  await upload(bytes, '开发经理乙');
  await upload(bytes, '开发经理乙');
  const batches = (await call('/audit?type=import')).rows;
  assert.deepEqual(batches.map((row: any) => row.importId), [3, 2, 1]);
  const [second, first] = batches;
  assert.equal(first.noChange, false);
  assert.deepEqual(first.entries.map((row: any) => [row.target.id, texts(row)]), [
    ['27.03', ['全量测试天数：没指定（按默认 3 天）→ 4 天']],
    ['27.04', ['全量测试天数：没指定（按默认 3 天）→ 4 天']],
  ]);
  assert.equal(second.noChange, true, '没有改动也记下这一批');
  assert.deepEqual(second.entries, []);
});

test('F-58 / E-31 / Codex-4 查过改动记录再重复导入，新批次马上出现', async (t) => {
  // Codex 验收报告第 4 项：重复导入只加批次、不加 seq，原来的缓存键（数据版本号、今天、脱敏）不变，新批次查不到
  const { call, upload } = await d1(t);
  const demo = await readWorkbook(readAsset('demo'));
  const workbook = new ExcelJS.Workbook();
  const copy = workbook.addWorksheet('班次参数');
  demo.getWorksheet('班次参数')!.eachRow((row, line) => {
    const values = (row.values as unknown[]).slice(1);
    if (line > 1 && ['27.03', '27.04'].includes(String(values[0]))) values[3] = 4;
    copy.addRow(values);
  });
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  await upload(bytes, '开发经理乙');
  const imported = async () => (await call('/audit?type=import', 'GET', undefined, '开发经理乙')).rows;
  assert.deepEqual((await imported()).map((row: any) => row.importId), [2, 1]);
  await upload(bytes, '开发经理乙');
  const rows = await imported();
  assert.deepEqual(rows.map((row: any) => row.importId), [3, 2, 1]);
  assert.equal(rows[0].noChange, true, '标“没有改动”');
});

test('F-59 / E-31 导入改两班', async (t) => {
  const { call, upload, store } = await d1(t);
  const demo = await readWorkbook(readAsset('demo'));
  const workbook = new ExcelJS.Workbook();
  const copy = workbook.addWorksheet('班次参数');
  demo.getWorksheet('班次参数')!.eachRow((row, line) => {
    const values = (row.values as unknown[]).slice(1);
    if (line > 1 && ['27.03', '27.04'].includes(String(values[0]))) values[3] = 4;
    copy.addRow(values);
  });
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  const people = ((await call('/people')).people as { id: string; name: string }[]);
  const inbox = async () => (await Promise.all(people.map(async ({ id, name }) =>
    (await store.listNotifications(id)).map((row) => ({ ...row, name }))))).flat();
  await upload(bytes, '开发经理乙');
  const sent = (await inbox()).filter(({ body }) => body.includes('的日子变了'));
  // 承诺这两班的需求的提出人、负责人、开发经理，一人一条；导入人开发经理乙不收这一种
  assert.deepEqual(sent.map(({ name }) => name).sort(), ['SE 1', '产品甲', '开发 1', '开发 5', '开发经理甲', '接入组长甲', '测试 1', '测试 2'].sort());
  const product = sent.find(({ name }) => name === '产品甲')!;
  const lines = product.body.split('\n').filter((text) => text.includes('的日子变了'));
  assert.deepEqual(lines.map((text) => text.slice(0, 5)), ['27.03', '27.04'], '两班都涉及他的，一条里列两班');
  assert.match(lines[0], /相关的需求：需求 B、需求 F$/);
  assert.match(lines[1], /相关的需求：大需求 A、需求 C$/);
  // 同一份文件再导入一次：日子没变，不发
  await upload(bytes, '开发经理乙');
  assert.equal((await inbox()).filter(({ body }) => body.includes('的日子变了')).length, sent.length);
});

test('F-58 / H-52 各级看到的改动记录', async (t) => {
  const { call, version } = await startAccounts(t, { admins: ['V001'], empNos: { 开发经理乙: 'V001', 测试经理甲: 'V310', '开发 1': 'V101', 开发组长甲: 'V104' } });
  assert.equal((await call('/join', ['V700', '庚'], 'POST', { baseVersion: await version(), roles: ['测试'] })).status, 200);
  // 请假写入的原因（reason）也会写私事：不到 3 级同样写“不在”（5.29 节，2026-12-17 架构师补定）
  const created = await call('/pool/leaves', 'V104', 'POST', { baseVersion: await version(), person: '开发 6', from: '2027-03-22', to: '2027-03-26', note: '看牙', reason: '他说要去看牙' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const corrected = await call(`/pool/leaves/${created.body.id}`, 'V104', 'PATCH', { baseVersion: await version(), note: '看牙复诊' });
  assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
  const other = await call('/pool/leaves', 'V104', 'POST', { baseVersion: await version(), person: '开发 2', from: '2027-03-08', to: '2027-03-08', note: '看牙' });
  assert.equal((await call(`/pool/leaves/${other.body.id}`, 'V104', 'DELETE', { baseVersion: await version(), reason: '记错人了' })).status, 200);

  const seen = async (as: string, query = '') => {
    const response = await call(`/audit${query}`, as);
    assert.equal(response.status, 200);
    return response.body;
  };
  const low = await seen('V101');
  const lowText = JSON.stringify(low);
  assert.ok(!lowText.includes('看牙'), '2 级的返回里整个 JSON 搜不到“看牙”');
  assert.ok(!low.rows.some((row: any) => row.kind?.startsWith('join.')), '不到 5 级不列 join.*');
  const leaves = low.rows.filter((row: any) => row.target?.type === 'leave');
  assert.equal(leaves.length, 4);
  assert.equal(leaves[0].summary, '删除：3 月 8 日；说明：不在');
  assert.deepEqual(leaves[2].changes.find(({ field }: { field: string }) => field === 'note'), { field: 'note', label: '说明', before: '不在', after: '不在', text: '说明：不在 → 不在' });
  assert.equal(leaves[3].reason, '不在', '请假写入的原因也写“不在”');
  assert.equal(leaves[0].reason, '不在');
  // GET /changes 照同一套
  const changes = await call('/changes', 'V101');
  assert.equal(changes.status, 200);
  assert.ok(!JSON.stringify(changes.body).includes('看牙'), '2 级的 /changes 里也搜不到“看牙”');
  assert.ok(JSON.stringify((await call('/changes', 'V310')).body).includes('他说要去看牙'), '3 级看得到原因');
  // 历史、别处的改动走同一套
  const ofPerson = JSON.stringify(await seen('V101', `?target=${encodeURIComponent('person:姓名:开发 6')}`));
  assert.ok(ofPerson.includes('LE-') && !ofPerson.includes('看牙'));
  assert.ok(!JSON.stringify(await seen('V101', '?type=join')).includes('庚'));

  const mid = await seen('V310');
  assert.ok(JSON.stringify(mid).includes('看牙复诊'), '3 级看得到请假说明');
  assert.ok(JSON.stringify(mid).includes('他说要去看牙'), '3 级看得到请假写入的原因');
  assert.ok(!mid.rows.some((row: any) => row.kind?.startsWith('join.')));
  const top = await seen('V001', '?type=join');
  assert.deepEqual(top.rows.map((row: any) => row.kind), ['join.request']);
  assert.equal(top.rows[0].summary, '申请加入：测试');
  assert.ok(JSON.stringify(await seen('V001')).includes('看牙'));
});

test('F-58 / H-51 升级分隔行', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-audit-'));
  const path = join(dir, 'capboard.db');
  await schema2D1(path);
  const clock = createClock('2027-03-04', () => new Date('2027-03-04T02:00:00Z'));
  const store = await SQLiteStore.open(path, clock);
  const server = createApplication({ store, clock, calendar: config, instance: '体验' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close(); server.closeAllConnections(); await once(server, 'close'); store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const body = await (await fetch(`http://127.0.0.1:${address.port}/api/v1/audit`)).json() as any;
  const upgradedAt = await store.upgradedAt();
  assert.ok(upgradedAt);
  assert.equal(body.upgradedAt, upgradedAt);
  const index = body.rows.findIndex((row: any) => row.kind === 'upgrade');
  assert.equal(index, 0, '升级以后还没有写入：分隔行在最上面，下面都是 1.0.0 的记录');
  assert.equal(body.rows[0].text, upgradeText(upgradedAt));
  assert.match(body.rows[0].text, /^3 月 4 日 升级到 1\.1\.0。再往前是 1\.0\.0 的记录：1\.0\.0 没记下当时日历的默认值/);
  assert.equal(body.total, body.rows.length - 1, '分隔行不算条数');
  // 新库没有分隔行
  const fresh = auditPage(buildAudit([]), { upgradedAt: null });
  assert.deepEqual(fresh.rows, []);
});

test('F-58 conflictsSince：打开以后改过这个对象的写入，带改前改后', () => {
  const base = { by: '姓名:开发组长甲', byName: '开发组长甲', roles: [], client: 'web' as const, importId: null, reason: null, effect: null };
  const entries: Entry[] = [
    { ...base, seq: 1, at: '2027-03-04T09:00:00+08:00', baseVersion: 0, kind: 'person.upsert', target: { type: 'person', id: 'P1' }, payload: { name: [null, '开发 3'], poolId: [null, 'P-001'], pct: [null, 100] } },
    { ...base, seq: 2, at: '2027-03-04T13:12:00+08:00', baseVersion: 1, kind: 'person.upsert', target: { type: 'person', id: 'P1' }, payload: { poolId: 'P-006' } },
    { ...base, seq: 3, at: '2027-03-04T13:20:00+08:00', baseVersion: 2, kind: 'person.upsert', target: { type: 'person', id: 'P2' }, payload: { name: [null, '开发 4'] } },
  ];
  assert.deepEqual(conflictsSince(entries, [{ type: 'person', id: 'P1' }], 1), [
    { seq: 2, at: '2027-03-04T13:12:00+08:00', by: '姓名:开发组长甲', byName: '开发组长甲', field: 'poolId', label: '组', before: 'P-001', after: 'P-006', text: '组：P-001 → P-006' },
  ]);
  assert.deepEqual(conflictsSince(entries, [{ type: 'person', id: 'P1' }], 2), []);
});

test('F-57 / A-06 409 的 conflicts 和改动记录同一套脱敏', () => {
  const base = { by: '姓名:开发组长甲', byName: '开发组长甲', roles: [], client: 'web' as const, importId: null, effect: null };
  const entries: Entry[] = [
    { ...base, seq: 1, at: '2027-03-04T09:00:00+08:00', baseVersion: 0, reason: '他说要去看牙', kind: 'leave.upsert', target: { type: 'leave', id: 'LE-1' },
      payload: { person: [null, '开发 4'], from: [null, '2027-03-08'], to: [null, '2027-03-09'], note: [null, '看牙复诊'] } },
    { ...base, seq: 2, at: '2027-03-04T09:10:00+08:00', baseVersion: 1, reason: '他说还要多一天', kind: 'leave.upsert', target: { type: 'leave', id: 'LE-1' },
      payload: { to: ['2027-03-09', '2027-03-10'], note: ['看牙复诊', '看牙复诊两天'] } },
    { ...base, seq: 3, at: '2027-03-04T09:20:00+08:00', baseVersion: 2, reason: '附言', kind: 'join.request', target: { type: 'join', id: 'V601' },
      payload: { empNo: [null, 'V601'], name: [null, '新同事丙'], roles: [null, ['开发组长']], granted: [null, []], pending: [null, ['开发组长']] } },
  ];
  const leave = [{ type: 'leave', id: 'LE-1' }];
  const two = { id: '姓名:开发 5', name: '开发 5', pool: '开发' as const, roles: ['开发' as const], level: 2 as const };
  const masked = conflictRows(entries, entries.slice(1, 2), leave, two);
  // 不到 3 级：请假说明写“不在”，原因、说明的原文都搜不到
  assert.deepEqual(masked.find(({ field }) => field === 'note'), { seq: 2, at: '2027-03-04T09:10:00+08:00', by: '姓名:开发组长甲', byName: '开发组长甲',
    field: 'note', label: '说明', before: '不在', after: '不在', text: '说明：不在 → 不在', kind: 'leave.upsert' });
  assert.ok(!/看牙|多一天/.test(JSON.stringify(masked)));
  assert.equal(masked.find(({ field }) => field === 'to')?.after, '2027-03-10', '日子照写');
  const three = { ...two, roles: ['测试经理' as const], level: 3 as const };
  assert.equal(conflictRows(entries, entries.slice(1, 2), leave, three).find(({ field }) => field === 'note')?.after, '看牙复诊两天');
  // 统一账号模式不到 5 级：不列 join.* 的内容
  const rules = { admins: ['V900'], approveFromLevel: 3 as const };
  assert.deepEqual(conflictRows(entries, entries.slice(2), [{ type: 'join', id: 'V601' }], three, rules), []);
  assert.deepEqual(conflictRows(entries, entries.slice(2), [{ type: 'join', id: 'V601' }], { ...three, level: 5 }, rules).map(({ kind }) => kind), ['join.request']);
});

test('F-58 / H-50 所在池存了池编号的也写池名', () => {
  // P2 对照：纳入那条写“所在池：空 → P-001”露出了池编号；池编号一律写池名
  const base = { by: '姓名:开发组长甲', byName: '开发组长甲', roles: [], client: 'web' as const, importId: null, reason: null, effect: null };
  const entries: Entry[] = [
    { ...base, seq: 1, at: '2027-03-04T09:00:00+08:00', baseVersion: 0, kind: 'pool.upsert', target: { type: 'pool', id: 'P-001' }, payload: { name: [null, '开发甲组'], category: [null, '开发'] } },
    { ...base, seq: 2, at: '2027-03-04T09:10:00+08:00', baseVersion: 1, kind: 'person.upsert', target: { type: 'person', id: 'V601' }, payload: { name: [null, '新同事丙'] } },
    { ...base, seq: 3, at: '2027-03-04T09:20:00+08:00', baseVersion: 2, kind: 'person.upsert', target: { type: 'person', id: 'V601' }, payload: { pool: [null, 'P-001'], poolId: [null, 'P-001'] } },
  ];
  const [row] = auditPage(buildAudit(entries), { target: 'person:V601' }).rows as any[];
  assert.deepEqual(texts(row), ['所在组：空 → 开发甲组', '组：空 → 开发甲组']);
  assert.ok(!JSON.stringify(texts(row)).includes('P-001'));
});

test('F-58 / H-50 改对应表的“对象”写人看的名字，不写内部编号 default', () => {
  // 1.1.0 页面复查：对象一栏露出了 default
  const base = { by: '姓名:管理员甲', byName: '管理员甲', roles: [], client: 'web' as const, importId: null, reason: '测试组长不办理入池', effect: null };
  const entries: Entry[] = [
    { ...base, seq: 1, at: '2027-03-04T10:40:00+08:00', baseVersion: 0, kind: 'rolelevel.set', target: { type: 'rolelevel', id: 'default' }, payload: { 测试组长: [3, 2] } },
  ];
  const [row] = auditPage(buildAudit(entries)).rows as any[];
  assert.equal(row.target.name, '角色和等级的对应表');
});

test('F-58 改动记录按 seq 倒序，不按时间（5.29 节）', () => {
  // 体验实例的钟只固定日子、时分取本机时间：后写的一条时间可能更早
  const base = { by: '姓名:开发组长甲', byName: '开发组长甲', roles: [], client: 'web' as const, importId: null, reason: null, effect: null };
  const entries: Entry[] = [
    { ...base, seq: 1, at: '2027-03-04T09:30:00+08:00', baseVersion: 0, kind: 'person.upsert', target: { type: 'person', id: 'P1' }, payload: { name: [null, '开发 3'] } },
    { ...base, seq: 2, at: '2027-03-04T08:10:00+08:00', baseVersion: 1, kind: 'person.upsert', target: { type: 'person', id: 'P2' }, payload: { name: [null, '开发 4'] } },
    { ...base, seq: 3, at: '2027-03-04T08:20:00+08:00', baseVersion: 2, kind: 'person.upsert', target: { type: 'person', id: 'P1' }, payload: { name: '开发 5' } },
  ];
  const audit = buildAudit(entries);
  assert.deepEqual(auditPage(audit).rows.map((row: any) => row.seq), [3, 2, 1]);
  assert.deepEqual(auditPage(audit, { target: 'person:P1' }).rows.map((row: any) => row.seq), [3, 1]);
});
