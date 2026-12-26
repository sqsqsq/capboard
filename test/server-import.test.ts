import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { test } from 'node:test';
import { readAsset } from '../src/assets.ts';
import { readWorkbook } from '../src/io/read-xlsx.ts';
import { columnsOf, sheetNames, type SheetName } from '../src/io/sheets.ts';
import { board } from './support/keep.ts';
import { startServer, type As, type TestServer } from './support/server.ts';

const WHY = '去医院复查';
type Rows = Partial<Record<SheetName, Record<string, string | number>[]>>;

/** 照模板的表名、列名写一份 Excel。 */
async function book(sheets: Rows): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const heads = columnsOf(name as SheetName).map(({ head }) => head);
    for (const head of rows.flatMap((row) => Object.keys(row))) assert.ok(heads.includes(head), `${name}没有“${head}”这一列`);
    const sheet = workbook.addWorksheet(name);
    sheet.addRow(heads);
    for (const row of rows) sheet.addRow(heads.map((head) => row[head] ?? null));
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
const post = (s: TestServer, path: string, bytes: Uint8Array, as?: As, type = 'application/octet-stream') => s.call(path, as, '', {
  body: new Uint8Array(bytes), headers: { 'Content-Type': type },
});
const check = (s: TestServer, bytes: Uint8Array, as?: As) => post(s, `/import/check?name=${encodeURIComponent('数据.xlsx')}`, bytes, as);
async function apply(
  s: TestServer, bytes: Uint8Array, as?: As,
  { baseVersion, reason = '批量维护' }: { baseVersion?: number; reason?: string } = {}
) {
  const query = new URLSearchParams({ name: '数据.xlsx', baseVersion: String(baseVersion ?? await s.store.currentVersion()), reason });
  return post(s, `/import/apply?${query}`, bytes, as);
}
const exported = async (s: TestServer, as?: As) => {
  const file = await fetch(`${s.origin}/api/v2/export`, { headers: s.headers(as) });
  return Buffer.from(await file.arrayBuffer());
};
const imports = async (s: TestServer, as: As) => (await s.call(`/audit?type=${encodeURIComponent('导入')}`, as)).body.rows;
/** 班次那张表里的一行：把全量测试天数改成几天。编号要有，不然改不了已有的。 */
const testDays = (state: Record<string, any>, shiftId: string, days: number) => {
  const shift = state.shifts[shiftId];
  return { 火车: state.trains[shift.trainId].name, 班次: shift.no, 全量测试天数: days, 编号: shiftId };
};
/** 开发经理甲管的、还没封版的常规班次。 */
const coming = (state: Record<string, any>) => Object.values<any>(state.shifts)
  .filter(({ trainId, kind, releasedOn, over, base }) => state.trains[trainId].managers.includes('dma')
    && kind === '常规' && !releasedOn && (over?.release ?? base) > '2027-04-01')
  .map(({ id }) => id);

test('A-12 E-04 只校验谁都能用、什么都不存；确认导入要 4 级，写清交给谁', async (t) => {
  const s = await startServer(t);
  const { version } = await s.state('dma');
  const file = await book({ 部件: [{ 部件: '扫码登录' }] });
  for (const who of [undefined, 'pm1', 'dma']) {
    const { status, body } = await check(s, file, who);
    const { canConfirm, changed, errors, dataVersion } = body;
    assert.deepEqual([status, canConfirm, changed, errors, dataVersion], [200, true, true, 0, version], JSON.stringify(body));
    assert.deepEqual([body.rows.length, body.counts.部件.added], [1, 1]);
  }
  const low = await apply(s, file, 'pm1');
  assert.equal(low.status, 403);
  assert.match(low.body.error.message, /正式导入需 4 级权限。可先校验，再交由 4 级及以上人员导入。名单里有/);
  assert.equal((await apply(s, file)).status, 401);
  assert.equal(await s.store.currentVersion(), version);
  assert.deepEqual(await s.store.listImports(), []);
  const done = await apply(s, file, 'dma');
  assert.deepEqual([done.status, done.body.dataVersion, done.body.importId], [200, version + 1, 1], JSON.stringify(done.body));
  assert.ok(!Object.hasOwn(done.body, 'after'), '整份数据不跟着回');
});

test('E-03 L1 导出的文件原样再导入：没有改动，版本不动，批次照样记下，改动记录里看得到', async (t) => {
  const s = await startServer(t);
  const { version, state } = await s.state('dma');
  const file = await exported(s, 'dma');
  const seen = await check(s, file, 'dma');
  assert.deepEqual([seen.body.canConfirm, seen.body.changed, seen.body.errors], [true, false, 0], JSON.stringify(seen.body.issues));
  const done = await apply(s, file, 'dma');
  assert.deepEqual([done.status, done.body.dataVersion, done.body.importId], [200, version, 1], JSON.stringify(done.body));
  const [row] = await imports(s, 'dma');
  assert.deepEqual([row.title, row.effect, row.changes, row.importId], ['导入 数据.xlsx', ['文件内容和当时的数据一样，没有改动'], [], 1]);
  await s.restart();
  assert.deepEqual((await s.state('dma')).state, state);
  assert.equal((await imports(s, 'dma')).length, 1);
});

test('E-31 H-51 一份文件记一条，点开看得到每一处；重启后不变；再导一次写“没有改动”', async (t) => {
  const s = await startServer(t);
  const { state, version } = await s.state('dma');
  const [a, b] = coming(state);
  const file = await book({ 班次: [testDays(state, a, 6), testDays(state, b, 6)] });
  const done = await apply(s, file, 'dma', { reason: '全量测试加人' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const after = (await s.state('dma')).state;
  for (const id of [a, b]) assert.equal(after.shifts[id].over.testDays, 6);
  const [row, ...more] = await imports(s, 'dma');
  assert.deepEqual([more.length, row.reason, row.importId, row.type], [0, '全量测试加人', 1, '导入']);
  assert.ok(new Set(row.changes.map(({ name }: { name: string }) => name)).size >= 2, JSON.stringify(row.changes));
  // 网页拿增量，和全量一样
  const delta = (await s.call(`/state?since=${version}`, 'dma')).body;
  assert.ok(delta.changes?.length || delta.state);
  const [batch] = await s.store.listImports();
  const { by, fileName, fileSize, fileSha256, firstSeq } = batch;
  assert.deepEqual([by, fileName, fileSize, fileSha256.length, firstSeq], ['dma', '数据.xlsx', file.length, 64, version + 1]);
  await s.restart();
  assert.deepEqual((await s.state('dma')).state, after);
  assert.equal((await apply(s, file, 'dma')).body.dataVersion, version + 1);
  assert.deepEqual((await imports(s, 'dma')).map(({ importId }: { importId: number }) => importId), [2, 1]);
});

test('H-47 导入带来的通知：改了班次的告诉有关的人；有没采用的行，只告诉导入的人；种类照 1.2.0', async (t) => {
  const s = await startServer(t);
  const { state } = await s.state('dma');
  const file = await book({ 班次: [testDays(state, 'ta-3', 4), { ...testDays(state, 'ta-3', 4), 班次: '没有这一班', 编号: '' }] });
  const done = await apply(s, file, 'dma');
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.counts.班次.updated, 1);
  const told = await Promise.all(Object.keys(state.people).map(async (id) => {
    const [last] = (await s.store.listNotifications(id)).filter(({ data }) => data?.on === '2027-03-04' && /Excel 导入|班次安排/.test(data.text));
    return last && [id === 'dma', last.kind];
  }));
  const found = told.filter(Boolean).map(String);
  assert.deepEqual([...new Set(found)].sort(), ['false,train-dates', 'true,import-errors']);
});

test('E-19 H-54 空库第一次导入不用身份，记成初始导入，不填原因写首次导入；以后要先选身份；两个人同时导，后一个拦下', async (t) => {
  const s = await startServer(t, { data: 'empty' });
  const file = await book({
    组: [{ 组名: '开发一组', 类型: '开发' }],
    人员: [{ 姓名: '管理员甲', 角色: '管理员' }, { 姓名: '开发经理甲', 角色: '开发经理' }, { 姓名: '开发 1', 角色: '开发', 组: '开发一组' }],
  });
  const { version } = await s.state();
  // 页面上第一次导入没有“导入原因”这一格
  const both = await Promise.all([1, 2].map(() => apply(s, file, undefined, { baseVersion: version, reason: '' })));
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409], JSON.stringify(both.map(({ body }) => body)));
  const { state } = await s.state();
  assert.deepEqual(Object.values<any>(state.people).map(({ name }) => name).sort(), ['开发 1', '开发经理甲', '管理员甲']);
  const [batch] = await s.store.listImports();
  assert.deepEqual([batch.by, batch.byName, batch.reason], ['系统:初始导入', '初始导入', '首次导入']);
  assert.deepEqual([(await apply(s, file)).status, (await apply(s, file)).body.error.message], [401, '尚未选择身份']);
  const boss = Object.values<any>(state.people).find(({ name }) => name === '管理员甲').id;
  assert.equal((await s.call('/session', boss)).body.level, 5, '名单里有了管理员');
});

test('H-18 H-19 H-25 统一账号：没登录只能校验；4 级能导入，改工号要 5 级；新人用自己的工号登录', async (t) => {
  const s = await startServer(t, { data: 'empty', accounts: { admins: ['V900'] } });
  const file = await book({
    组: [{ 组名: '开发一组', 类型: '开发' }],
    人员: [
      { 姓名: '开发经理甲', 工号: 'V101', 角色: '开发经理' },
      { 姓名: '开发 1', 工号: 'V102', 角色: '开发', 组: '开发一组' },
      { 姓名: '开发 2', 角色: '开发', 组: '开发一组' },
    ],
  });
  assert.equal((await check(s, file)).status, 200);
  assert.deepEqual([(await apply(s, file)).status, (await apply(s, file)).body.error.message], [401, '请先登录'], '空库也要登录');
  const first = await apply(s, file, ['V900', '管理员甲']);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const who = async (empNo: string) => (await s.call('/session', empNo)).body;
  assert.deepEqual([(await who('V101')).level, (await who('V102')).level, (await who('V199')).me], [4, 2, null]);
  const more = await book({ 人员: [{ 姓名: '开发 2', 工号: 'V103', 角色: '开发', 组: '开发一组' }] });
  assert.equal((await apply(s, more, 'V102')).status, 403);
  const tried = await apply(s, more, 'V101');
  assert.equal(tried.status, 200, JSON.stringify(tried.body));
  assert.match(JSON.stringify(tried.body.issues), /修改工号需 5 级权限，未采用/);
  assert.equal((await who('V103')).me, null);
  assert.equal((await apply(s, more, 'V900')).status, 200);
  assert.equal((await who('V103')).level, 2);
});

test('H-50 预览以后同一条被别人改过，确认导入拦下并写清谁改的；改的是别的就照常', async (t) => {
  const s = await startServer(t);
  const { state, version } = await s.state('dma');
  const [a, b] = coming(state);
  const file = await book({ 班次: [testDays(state, a, 6)] });
  assert.equal((await check(s, file, 'dma')).body.dataVersion, version);
  assert.equal((await apply(s, await book({ 班次: [testDays(state, b, 4)] }), 'adm')).status, 200);
  assert.equal((await check(s, file, 'dma')).status, 200);
  assert.equal((await apply(s, await book({ 班次: [testDays(state, a, 4)] }), 'adm')).status, 200);
  const late = await apply(s, file, 'dma', { baseVersion: version });
  assert.equal(late.status, 409);
  assert.match(late.body.error.message, /管理员甲在 .* 改过同一项内容/);
  assert.equal(late.body.error.details.conflicts.length, 1);
  const again = await check(s, file, 'dma');
  assert.equal((await apply(s, file, 'dma', { baseVersion: again.body.dataVersion })).status, 200);
});

test('E-18 H-50 校验以后别人改了同一格、先加了同一个人：都拦下，不当成已导入；别人改的是别的照常', async (t) => {
  const b = await board(t);
  const { s } = b;
  const [demand, other] = Object.values(b.state.demands).filter(({ by }) => by === 'pm1');
  const added = { 姓名: '开发 99', 角色: '开发' };
  const line = { 需求: demand.name, 编号: demand.id, 说明: '文件里的说明' };
  const file = await book({ 需求: [line] });
  // 整份导出、只改了其中一条
  const whole = await book({ 需求: [line, { 需求: other.name, 编号: other.id, 说明: other.desc }] });
  const people = await book({ 人员: [added] });
  const seen = (await check(s, file, 'dma')).body;
  assert.equal(seen.counts.需求.updated, 1, JSON.stringify(seen.issues));
  // 别人改的是另一条：照常
  await b.go('pm1', 'demand.edit', { demandId: other.id }, { desc: '改的是另一条' });
  assert.equal((await apply(s, people, 'dma', { baseVersion: seen.dataVersion })).status, 200);
  const some = await apply(s, whole, 'dma', { baseVersion: seen.dataVersion });
  assert.equal(some.status, 200, JSON.stringify(some.body));
  assert.deepEqual([some.body.counts.需求.updated, some.body.changed], [1, true]);
  await b.refresh();
  assert.deepEqual([demand.id, other.id].map((id) => b.state.demands[id].desc), ['文件里的说明', '改的是另一条']);
  // 改的是同一格：写明是谁
  await b.go('pm1', 'demand.edit', { demandId: demand.id }, { desc: '网页上刚改的说明' });
  const version = await s.store.currentVersion();
  const late = await apply(s, file, 'dma', { baseVersion: seen.dataVersion });
  assert.equal(late.status, 409, JSON.stringify(late.body));
  assert.match(late.body.error.message, /产品甲在 .* 改过同一项内容/);
  // 同一个人刚被加进来，文件里那一行从“新增”变成“不变”：也要重看
  const twice = await apply(s, people, 'dma', { baseVersion: seen.dataVersion });
  assert.deepEqual([twice.status, /请重新核对/.test(twice.body.error.message)], [409, true], JSON.stringify(twice.body));
  assert.equal(await s.store.currentVersion(), version);
  assert.equal((await s.state('dma')).state.demands[demand.id].desc, '网页上刚改的说明');
});

test('H-52 请假原因：3 级以下校验、导出都看不到', async (t) => {
  const s = await startServer(t);
  await s.done('leave.add', { personId: 'dev1', from: '2027-03-08', to: '2027-03-09', why: WHY }, 'dla');
  const full = await exported(s, 'dma');
  const text = async (bytes: Buffer) => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
    return JSON.stringify(workbook.worksheets.map((sheet) => sheet.getSheetValues()));
  };
  assert.ok((await text(full)).includes(WHY));
  assert.ok(!(await text(await exported(s, 'dev2'))).includes(WHY));
  const { state } = await s.state('dma');
  const { id } = state.people.dev1.leaves.at(-1);
  const file = await book({ 请假: [{ 姓名: state.people.dev1.name, 开始日期: '2027-03-08', 结束日期: '2027-03-10', 原因: '换个说法', 编号: id }] });
  assert.ok(JSON.stringify((await check(s, file, 'dma')).body).includes(WHY));
  for (const who of ['dev2', undefined]) assert.ok(!JSON.stringify((await check(s, file, who)).body).includes(WHY), String(who));
});

test('E-01 传来的东西不对，写清哪里不对，不出服务端错误，什么都不存', async (t) => {
  const s = await startServer(t);
  const { version } = await s.state('dma');
  const good = await book({ 人员: [{ 姓名: '开发 1', 角色: '开发' }] });
  const name = `name=${encodeURIComponent('数据.xlsx')}`;
  const statuses = await Promise.all([
    post(s, `/import/check?${name}`, Buffer.from('这不是 Excel'), 'dma'),
    post(s, `/import/check?${name}`, Buffer.alloc(0), 'dma'),
    post(s, '/import/check?name=a.csv', good, 'dma'),
    post(s, '/import/check', good, 'dma'),
    post(s, `/import/check?${name}`, good, 'dma', 'text/plain'),
    post(s, `/import/check?${name}&take=[1]`, good, 'dma'),
    post(s, `/import/check?${name}&take={`, good, 'dma'),
    post(s, `/import/apply?${name}&reason=a`, good, 'dma'),
    post(s, `/import/apply?${name}&baseVersion=${version}`, good, 'dma'),
    post(s, `/import/apply?${name}&baseVersion=${version + 9}&reason=a`, good, 'dma'),
  ]);
  assert.deepEqual(
    statuses.map(({ status }) => status),
    [422, 400, 400, 400, 400, 400, 400, 400, 422, 409],
    JSON.stringify(statuses.map(({ body }) => body))
  );
  assert.deepEqual(s.records.filter(({ event }) => event === 'error'), []);
  assert.equal(await s.store.currentVersion(), version);
  assert.deepEqual(await s.store.listImports(), []);
});

test('E-01 拿错了文件：单据清单写明该去哪里用；1.x 的旧模板写明换成了哪几张表；都不能导入', async (t) => {
  const s = await startServer(t), workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('单据');
  sheet.addRows([['类型', '编号', '名称'], ['SR', 'SR-1001', '扫码登录']]);
  const list = Buffer.from(await workbook.xlsx.writeBuffer());
  const json = Buffer.from(JSON.stringify({ items: [{ type: 'SR', no: 'SR-1001', name: '扫码登录' }] }));
  for (const [name, bytes] of [['清单.xlsx', list], ['清单.json', json]] as const) {
    const { status, body } = await post(s, `/import/check?name=${encodeURIComponent(name)}`, bytes, 'dma');
    assert.deepEqual([status, body.error.code, body.error.details], [400, 'WRONG_FILE', { use: 'source' }], JSON.stringify(body));
    assert.match(body.error.message, /这是单据清单.*请到 需求 → 引入与刷新 中使用/);
  }
  // 说得清为什么打不开的，原样告诉用的人，不说成“打不开”
  const zip = await JSZip.loadAsync(readAsset('template')), path = 'xl/worksheets/sheet2.xml';
  const xml = await zip.file(path)!.async('string'), all = '<mergeCells count="1"><mergeCell ref="A1:XFD1048576"/></mergeCells>';
  zip.file(path, xml.replace('</sheetData>', `</sheetData>${all}`));
  const wide = (await check(s, await zip.generateAsync({ type: 'nodebuffer' }), 'dma')).body.error;
  assert.match(wide.message, /^合并单元格的范围过大/);
  const old = new ExcelJS.Workbook();
  old.addWorksheet('事务').addRow(['名称']);
  const { body } = await check(s, Buffer.from(await old.xlsx.writeBuffer()), 'dma');
  assert.deepEqual([body.canConfirm, body.issues.length], [false, 1]);
  assert.match(body.issues[0].message, /此文件使用 1\.x 的模板/);
});

test('A-14 E-15 空白模板和问题清单都是能打开的 Excel；看过去某一天时不能导入', async (t) => {
  const s = await startServer(t);
  for (const [path, name] of [['/template', '产能看板-空白模板.xlsx'], ['/export', '产能看板-2027-03-04.xlsx']]) {
    const response = await fetch(`${s.origin}/api/v2${path}`, { headers: s.headers('dma') });
    assert.equal(response.headers.get('content-disposition'), `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    assert.match(response.headers.get('content-type') ?? '', /spreadsheetml/);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (path === '/template') assert.ok(bytes.equals(readAsset('template')), '下载的就是仓库里那一份');
    const book = await readWorkbook(bytes);
    assert.ok(sheetNames.every((name) => book.getWorksheet(name)), path);
  }
  const file = await book({ 班次: [{ 火车: '没有这列火车', 班次: '1.0', 发布日: '不是日期' }] });
  const name = encodeURIComponent('数据.xlsx');
  const response = await fetch(`${s.origin}/api/v2/import/check?name=${name}&as=xlsx`, {
    method: 'POST', body: new Uint8Array(file), headers: { 'Content-Type': 'application/octet-stream', ...s.headers('dma') },
  });
  await new ExcelJS.Workbook().xlsx.load(await response.arrayBuffer());
  const back = await post(s, `/import/apply?name=${name}&baseVersion=1&reason=a&asOf=2027-03-01`, file, 'dma');
  assert.equal(back.status, 422);
});
