import { personDayChange } from './support/acceptance.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { readAsset } from '../src/assets.ts';
import { exportIssues } from '../src/io/export.ts';
import { calculateCalendar } from '../src/core/calendar.ts';
import { forecast } from '../src/core/occupancy.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { readWorkbook, readXlsx } from '../src/io/read-xlsx.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { config } from './support/d1.ts';

const d1 = readAsset('demo');
const versionManager = '版本经理甲';

async function fixture(t: TestContext) {
  let day = '2027-03-04';
  const clock = createClock(undefined, () => new Date(`${day}T10:30:00Z`));
  const store = await SQLiteStore.open(':memory:', clock);
  const server = createApplication({ store, clock, calendar: config, instance: '体验' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const root = `http://127.0.0.1:${address.port}/api/v1`;
  t.after(async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
    store.close();
  });
  async function upload(bytes: Buffer, baseVersion: number, user?: string, dryRun = false) {
    const body = new FormData();
    body.append('file', new Blob([new Uint8Array(bytes)]), 'd1.xlsx');
    body.append('baseVersion', String(baseVersion));
    body.append('reason', '导入演示数据 D1');
    const response = await fetch(`${root}/imports${dryRun ? '?dryRun=true' : ''}`, {
      method: 'POST', body, headers: user ? { 'X-Capboard-User': encodeURIComponent(user) } : {},
    });
    return { status: response.status, body: await response.json() };
  }
  return { store, root, upload, changeDate: (value: string) => { day = value; } };
}

async function changeWorkbook(edit: (workbook: Awaited<ReturnType<typeof readWorkbook>>) => void): Promise<Buffer> {
  const workbook = await readWorkbook(d1);
  edit(workbook);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test('E-01 / E-02 / E-03 / E-19 从空库只校验、正式导入和重复导入', async (t) => {
  const { upload, store, root } = await fixture(t);
  const preflight = await upload(d1, 0, undefined, true);
  assert.equal(preflight.status, 200);
  assert.equal(preflight.body.errors, 0, JSON.stringify(preflight.body.issues));
  assert.equal(preflight.body.warnings, 11);
  assert.deepEqual(['人员', '班次参数', '事务'].map((sheet) => preflight.body.counts[sheet].added), [16, 12, 6]);
  assert.equal(preflight.body.dataVersion, 0);
  assert.equal(await store.currentVersion(), 0);
  assert.deepEqual(await store.listImports(), []);
  const first = await upload(d1, 0);
  assert.equal(first.status, 200);
  assert.equal(first.body.dataVersion, 34);
  assert.equal(first.body.importId, 1);
  assert.equal(first.body.asOf.lastImportAt, '2027-03-04T18:30:00+08:00');
  assert.ok((await store.listEntries()).every((line) => line.importId === 1 && line.by === '系统:初始导入'));
  const overview = await (await fetch(`${root}/overview`)).json();
  const march = overview.trains.find((train: { train: string }) => train.train === '27.03');
  assert.equal(march.capacity.开发.free, 27);
  assert.equal((await upload(d1, 34)).status, 401);
  const second = await upload(d1, 34, versionManager);
  assert.equal(second.status, 200);
  assert.equal(second.body.importId, 2);
  assert.equal(second.body.dataVersion, 34);
  assert.equal(second.body.counts.事务.unchanged, 6);
  assert.equal((await store.getImport(2))?.firstSeq, null);
});

test('E-04 / E-05 / E-16 / E-17 只更新发生变化且未锁定的字段', async (t) => {
  const { upload, store } = await fixture(t);
  await upload(d1, 0);
  const bytes = await changeWorkbook((workbook) => {
    const items = workbook.getWorksheet('事务')!;
    items.getCell('M4').value = 3;
    items.getCell('W2').value = new Date('2027-01-05T00:00:00Z');
    items.getCell('S2').value = new Date('2027-03-08T00:00:00Z');
    for (let col = 1; col <= 25; col++) items.getRow(6).getCell(col).value = null;
  });
  const result = await upload(bytes, 34, versionManager);
  assert.equal(result.status, 200);
  assert.equal(result.body.errors, 0, JSON.stringify(result.body.issues));
  assert.equal(result.body.counts.事务.updated, 1);
  assert.equal(result.body.counts.事务.unchanged, 4);
  const [write] = await store.listEntries({ afterSeq: 34 });
  assert.equal(write.importRow, '事务!4');
  assert.equal(write.target.id, 'SW-0003');
  assert.deepEqual(write.payload, { devDaysEach: [2, 3] });
  assert.ok(result.body.issues.some((issue: { message: string }) => /开工日期不采用/.test(issue.message)));
  assert.ok(result.body.issues.some((issue: { message: string }) => /剩余天数更新日期晚于今天/.test(issue.message)));
  const notes = await store.listNotifications('姓名:版本经理甲');
  assert.ok(notes.some((note) => note.body.includes('导入有不采用的行或字段')));
});

test('E-08 / E-09 / E-10 / E-12 不规范单元格和缺列按范围拒绝', async (t) => {
  const { upload } = await fixture(t);
  const bad = await changeWorkbook((book) => {
    const items = book.getWorksheet('事务')!;
    items.getCell('W2').value = '2027.1.4';
    items.getCell('O5').value = '开发 6,开发 8';
    book.getWorksheet('班次参数')!.getCell('A11').value = 27.1;
  });
  const preview = await upload(bad, 0, undefined, true);
  assert.ok(preview.body.issues.some((issue: { message: string }) => /不是日期/.test(issue.message)));
  assert.ok(preview.body.issues.some((issue: { message: string }) => /开发 6,开发 8/.test(issue.message)));
  assert.ok(preview.body.issues.some((issue: { message: string }) => /27.10 被 Excel 变成了数字/.test(issue.message)));
  const missing = await changeWorkbook((book) => { book.getWorksheet('事务')!.getCell('U1').value = null; });
  const result = await upload(missing, 0);
  assert.equal(result.status, 200);
  assert.equal(result.body.counts.事务.skipped, 6);
  assert.equal(result.body.dataVersion, 28);
});

test('E-14 / E-15 下载模板逐字节一致，导出后原样导入没有变化', async (t) => {
  const { upload, root } = await fixture(t);
  await upload(d1, 0);
  const template = await fetch(`${root}/downloads/template`);
  assert.deepEqual(Buffer.from(await template.arrayBuffer()), readAsset('template'));
  const exportResponse = await fetch(`${root}/downloads/export`, { headers: { 'X-Capboard-User': encodeURIComponent(versionManager) } });
  assert.equal(exportResponse.status, 200);
  const out = Buffer.from(await exportResponse.arrayBuffer());
  const workbook = await readWorkbook(out);
  assert.ok(workbook.getWorksheet('人员')?.getCell('G1').note);
  assert.match(workbook.getWorksheet('事务')?.getCell('AC2').formula ?? '', /./);
  assert.match(String(workbook.getWorksheet('事务')?.getCell('X2').dataValidation.formulae?.[0]), /双月版本/);
  const read = await readXlsx(out);
  assert.equal(read.请假和借调?.rows.length, 0);
  assert.equal(read.并行占用?.rows.length, 0);
  assert.equal(read.事务?.rows[2].values.id, 'SW-0003');
  const imported = await upload(out, 34, versionManager);
  assert.equal(imported.status, 200);
  assert.equal(imported.body.errors, 0, JSON.stringify(imported.body.issues));
  assert.equal(imported.body.dataVersion, 34);
});

test('10.1 原始模板可直接上传，八张表、批注和公式保留', async (t) => {
  const { upload } = await fixture(t);
  const template = readAsset('template');
  const workbook = await readWorkbook(template);
  assert.equal(workbook.worksheets.length, 8);
  assert.ok(workbook.getWorksheet('人员')?.getCell('G1').note);
  assert.ok(workbook.getWorksheet('事务')?.getCell('AC2').formula);
  const preview = await upload(template, 0, undefined, true);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.counts.班次参数.added, 12);
  assert.equal(preview.body.counts.事务.added, 0);
});

test('10.4 问题清单是只有一张表的新工作簿', async () => {
  const data = await exportIssues([{ sheet: '事务', row: 4, field: '开工日期', level: '错误', message: '不是日期' }]);
  const workbook = await readWorkbook(data);
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['问题清单']);
  assert.deepEqual(workbook.worksheets[0].getRow(2).values, [, '事务', 4, '开工日期', '错误', '不是日期']);
});

test('A-12 / E-27 缺管理员会阻止整批导入，产品可预览但不能确认', async (t) => {
  const { upload, store } = await fixture(t);
  const withoutAdmin = await changeWorkbook((workbook) => {
    workbook.getWorksheet('人员')!.getCell('G14').value = '版本经理';
  });
  const first = await upload(withoutAdmin, 0, undefined, true);
  assert.equal(first.body.canConfirm, false);
  assert.equal(first.body.errors, 1);
  assert.equal((await upload(withoutAdmin, 0)).status, 422);
  assert.equal(await store.currentVersion(), 0);
  assert.equal((await upload(d1, 0)).status, 200);
  assert.equal((await upload(d1, 34, '产品甲', true)).status, 200);
  assert.equal((await upload(d1, 34, '产品甲')).status, 403);
});

test('E-06 / E-07 / E-11 忽略示例，重复行都跳过，相近名称照常新增', async (t) => {
  const { upload } = await fixture(t);
  await upload(d1, 0);
  const mixed = await changeWorkbook((book) => {
    const sheet = book.getWorksheet('事务')!;
    for (const [i, name] of ['名字重复', '名字重复', '【示例】再试一条', '需求 B（二期）'].entries()) {
      const row = sheet.getRow(i + 8);
      for (let col = 1; col <= 25; col++) row.getCell(col).value = sheet.getRow(7).getCell(col).value;
      row.getCell('B').value = name;
    }
  });
  const result = await upload(mixed, 34, versionManager);
  assert.equal(result.body.counts.事务.added, 1);
  assert.equal(result.body.counts.事务.skipped, 2);
  assert.equal(result.body.dataVersion, 35);
  assert.equal(result.body.errors, 2);
  assert.ok(result.body.issues.some((entry: { message: string }) => /名称.*相近/.test(entry.message)));
});

test('E-18 / E-20 / E-21 并发校验、空白列不覆盖，缺少更新日期的剩余天数组不采用', async (t) => {
  const { upload, store, root, changeDate } = await fixture(t);
  await upload(d1, 0);
  const changes = await changeWorkbook((book) => {
    const sheet = book.getWorksheet('事务')!;
    sheet.getCell('H4').value = '客户在问进度';
    for (let row = 2; row <= 7; row++) for (let col = 12; col <= 25; col++) sheet.getRow(row).getCell(col).value = null;
  });
  const adopted = await upload(changes, 34, versionManager);
  assert.equal(adopted.body.dataVersion, 35);
  assert.deepEqual((await store.listEntries({ afterSeq: 34 }))[0].payload, { urgencyReason: [null, '客户在问进度'] });
  const older = await changeWorkbook((book) => { book.getWorksheet('事务')!.getCell('M4').value = 3; });
  assert.equal((await upload(older, 35, versionManager, true)).body.counts.事务.updated, 1);
  changeDate('2027-03-05');
  const changed = await fetch(`${root}/items/SW-0003/remaining`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent('开发组长甲') },
    body: JSON.stringify({ baseVersion: 35, devDaysEach: 4, testDaysEach: 3, remainingAsOf: '2027-03-05', reason: '接口联调问题' }),
  });
  assert.equal(changed.status, 200);
  const stale = await upload(older, 35, versionManager);
  assert.equal(stale.status, 409);
  assert.equal((await store.listImports()).length, 2);
  const noUpdateDate = await changeWorkbook((book) => {
    const sheet = book.getWorksheet('事务')!;
    sheet.getCell('M4').value = 6;
    sheet.getCell('S4').value = null;
  });
  const dropped = await upload(noUpdateDate, 36, versionManager);
  assert.equal(dropped.body.dataVersion, 36);
  assert.ok(dropped.body.issues.some((issue: { message: string }) => issue.message.includes('表里更新日期空着而天数不同')));
});

test('E-22 / E-23 导入接纳行的测试先紧接开发，可改测试计划与待定席位', async (t) => {
  const { upload, root } = await fixture(t);
  await upload(d1, 0);
  const changed = await changeWorkbook((book) => {
    const sheet = book.getWorksheet('事务')!;
    sheet.getCell('U7').value = '已接纳';
    sheet.getCell('W7').value = new Date('2027-03-05T00:00:00Z');
    sheet.getCell('X7').value = '27.04';
  });
  const imported = await upload(changed, 34, versionManager);
  assert.equal(imported.body.dataVersion, 35);
  assert.ok(imported.body.impact.newOverloads.some((issue: { pool: string; from: string; shortage: number }) =>
    issue.pool === '测试' && issue.from === '2027-03-16' && issue.shortage === 1));
  const inbox = await fetch(`${root}/notifications`, { headers: { 'X-Capboard-User': encodeURIComponent('测试经理甲') } });
  assert.equal(inbox.status, 200);
  const { notifications } = await inbox.json();
  assert.ok(notifications.some((note: { kind: string; body: string }) =>
    note.kind === 'overload' && /测试池.*2027-03-16.*缺口/.test(note.body)));
  const change = (payload: object, user = versionManager) => fetch(`${root}/items/SW-0006`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent(user) }, body: JSON.stringify(payload),
  });
  assert.equal((await change({ baseVersion: 35, plannedTestStart: '2027-03-11' })).status, 422);
  assert.equal((await change({ baseVersion: 35, plannedTestStart: '2027-03-19' })).status, 200);
  assert.equal((await change({ baseVersion: 36, testNames: ['测试 3'] }, '测试经理甲')).status, 200);
  assert.equal((await change({ baseVersion: 37, testNames: ['测试 1', '测试 3'] }, '测试经理甲')).status, 422);
  const exported = await fetch(`${root}/downloads/export`);
  const workbook = await readWorkbook(Buffer.from(await exported.arrayBuffer()));
  assert.equal(workbook.getWorksheet('事务')?.getCell('R7').value, '测试 3');
});

test('E-25 / E-26 老需求校验，新增在制事务当天按剩余天数记录阶段', async (t) => {
  const { upload, store } = await fixture(t);
  await upload(d1, 0);
  const changed = await changeWorkbook((book) => {
    const sheet = book.getWorksheet('事务')!;
    for (const [i, name] of ['旧事务E', '老需求F', '非法老工作'].entries()) {
      const row = sheet.getRow(i + 8);
      for (let col = 1; col <= 25; col++) row.getCell(col).value = sheet.getRow(7).getCell(col).value;
      row.getCell('B').value = name;
      row.getCell('L').value = 1;
      row.getCell('M').value = i === 0 ? 2 : 0;
      row.getCell('O').value = i === 0 ? '开发 6' : null;
      row.getCell('Q').value = i === 0 ? 1 : 2;
      row.getCell('R').value = i === 0 ? '测试 3' : null;
      row.getCell('S').value = new Date('2027-03-04T00:00:00Z');
      row.getCell('U').value = i === 2 ? '排队' : '进行中';
      row.getCell('V').value = null;
      row.getCell('W').value = new Date(i === 0 ? '2027-03-04T00:00:00Z' : '2027-02-22T00:00:00Z');
      row.getCell('X').value = '双月版本';
    }
  });
  const result = await upload(changed, 34, versionManager);
  assert.equal(result.body.counts.事务.added, 2);
  assert.equal(result.body.counts.事务.skipped, 1);
  assert.deepEqual((await store.listEntries({ afterSeq: 34 })).map((row) => row.payload.todayPhase), [[null, '开发'], [null, '测试']]);
  assert.deepEqual(personDayChange(result.body.impact.trains[0]), { train: '27.03', devFree: [27, 20], testFree: [21, 17] });
});

test('10.15 / S-01 / S-03 / S-04 计算与 Excel 原生重算的 AC、AD、AE、AF 一致', async () => {
  const wb = await readWorkbook(readAsset('formulas'));
  const sheet = wb.getWorksheet('事务')!;
  const cd = calculateCalendar(config);
  const cellDate = (value: unknown) => value instanceof Date ? value.toISOString().slice(0, 10)
    : typeof value === 'number' ? new Date((value - 25569) * 86400000).toISOString().slice(0, 10) : value;
  for (let row = 2; row <= 5; row++) {
    const result = forecast({
      id: `SW-000${row}`, name: String(sheet.getCell(`B${row}`).value), type: '需求', status: '已接纳', proposer: '产品甲',
      startDate: '2027-01-04', devPeople: 1, devDaysEach: Number(sheet.getCell(`M${row}`).value),
      testPeople: 1, testDaysEach: Number(sheet.getCell(`Q${row}`).value),
    }, cd, '2026-12-15');
    const native = ['AC', 'AD', 'AE', 'AF'].map((col) => cellDate(sheet.getCell(`${col}${row}`).result));
    assert.deepEqual([result.start, result.dev.at(-1), result.finish, result.train], native);
  }
});

test('E-13 / A-13 旧 Excel 明确列出回退字段，回看保留当日记录', async (t) => {
  const { upload, root, changeDate, store } = await fixture(t);
  await upload(d1, 0);
  changeDate('2027-03-05');
  const api = `${root}/items/SW-0003`;
  const update = await fetch(`${api}/remaining`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent('开发组长甲') },
    body: JSON.stringify({ baseVersion: 34, devDaysEach: 4, testDaysEach: 3, remainingAsOf: '2027-03-05', reason: '接口联调问题' }),
  });
  assert.equal(update.status, 200);
  changeDate('2027-03-08');
  const preview = await upload(d1, 35, versionManager, true);
  const changes = preview.body.changes.find((entry: { id: string }) => entry.id === 'SW-0003');
  assert.ok(changes.fields.some((entry: { from: unknown; to: unknown }) => entry.from === 4 && entry.to === 2));
  assert.ok(changes.fields.some((entry: { from: unknown; to: unknown }) => entry.from === '2027-03-05' && entry.to === '2027-03-03'));
  const confirmed = await upload(d1, 35, versionManager);
  assert.equal(confirmed.body.dataVersion, 36);
  assert.equal((await (await fetch(api)).json()).devDaysEach, 2);
  assert.equal((await (await fetch(`${api}?asOf=2027-03-05`)).json()).devDaysEach, 4);
  assert.equal((await store.listEntries({ afterSeq: 34 }))[0].kind, 'remaining.update');
});

test('C-11 / E-24 承诺不发车是错误，并行占用改开始日期按新增提醒', async (t) => {
  const { upload, root } = await fixture(t);
  await upload(d1, 0);
  const changed = await changeWorkbook((book) => {
    book.getWorksheet('事务')!.getCell('X4').value = '27.01';
  });
  const unavailable = await upload(changed, 34, versionManager, true);
  assert.ok(unavailable.body.issues.some((entry: { message: string }) => entry.message.includes('27.01')));
  const parallel = await fetch(`${root}/pool/parallel`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent('开发经理甲') },
    body: JSON.stringify({ baseVersion: 34, name: '4 月问题处理', type: '问题处理', pool: '开发', from: '2027-04-01', to: '2027-04-30', personDays: 50 }),
  });
  assert.equal(parallel.status, 200);
  const exported = await fetch(`${root}/downloads/export`);
  const book = await readWorkbook(Buffer.from(await exported.arrayBuffer()));
  book.getWorksheet('并行占用')!.getCell('D2').value = new Date('2027-04-02T00:00:00Z');
  const candidate = Buffer.from(await book.xlsx.writeBuffer());
  const preview = await upload(candidate, 35, versionManager, true);
  assert.equal(preview.body.counts.并行占用.added, 1);
  assert.match(preview.body.issues.find((entry: { sheet: string }) => entry.sheet === '并行占用').message, /日期重叠/);
});
