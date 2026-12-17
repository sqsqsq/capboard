import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import type { Cell, DataValidation, Worksheet } from 'exceljs';
import { readAsset } from '../src/assets.ts';
import { exportIssues } from '../src/io/export.ts';
import { calculateCalendar } from '../src/core/calendar.ts';
import { forecast } from '../src/core/occupancy.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { readWorkbook, readXlsx } from '../src/io/read-xlsx.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { config } from './support/d1.ts';
import { keptNote, placementRows } from '../src/web/import-view.ts';
import { peopleWorkbook } from './support/accounts.ts';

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

test('L1 / E-01 / E-02 / E-03 / E-19 从空库只校验、正式导入和重复导入', async (t) => {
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
  assert.equal(first.body.dataVersion, 38);
  assert.equal(first.body.importId, 1);
  assert.equal(first.body.asOf.lastImportAt, '2027-03-04T18:30:00+08:00');
  assert.ok((await store.listEntries()).every((line) => line.importId === 1 && line.by === '系统:初始导入'));
  // 1.1.0：导入写的班次参数也记下写入时的默认值和来源（6.12 节），人天按百分之一
  const params = (await store.listEntries()).filter(({ kind }) => kind === 'train.param');
  assert.equal(params.length, 12);
  for (const { target, payload: { defaults, ...fields } } of params) {
    assert.deepEqual(Object.keys(defaults as object), Object.keys(fields).filter((key) => key !== 'train'), target.id);
    for (const [key, value] of Object.entries(defaults as object)) {
      if (key === 'fullTestPersonDays') assert.deepEqual(value, { value: 12000, from: 'builtin' });
      else assert.ok(value === null || value.from === 'builtin', `${target.id} ${key}`);
    }
  }
  const overview = await (await fetch(`${root}/capacity?train=27.03`)).json();
  const march = overview.windows.find((train: { train: string }) => train.train === '27.03');
  assert.equal(march.pools['P-001'].remaining, 24, '仅导入时专项 P、穿刺 S 按 D-124 当天继续占用');
  assert.deepEqual(first.body.overdue.map((row: { item: string; people: number }) => [row.item, row.people]), [['SW-0004', 2], ['SW-0005', 1]]);
  assert.equal((await upload(d1, 38)).status, 401);
  const second = await upload(d1, 38, versionManager);
  assert.equal(second.status, 200);
  assert.equal(second.body.importId, 2);
  assert.equal(second.body.dataVersion, 38);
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
  const result = await upload(bytes, 38, versionManager);
  assert.equal(result.status, 200);
  assert.equal(result.body.errors, 0, JSON.stringify(result.body.issues));
  assert.equal(result.body.counts.事务.updated, 0);
  assert.equal(result.body.counts.事务.unchanged, 5);
  assert.deepEqual(await store.listEntries({ afterSeq: 38 }), []);
  assert.ok(result.body.issues.some((issue: { row?: number; message: string }) => issue.row === 2 && /分配抽屉/.test(issue.message)));
  assert.ok(result.body.issues.some((issue: { row?: number; message: string }) => issue.row === 4 && /分配抽屉/.test(issue.message)));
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
  assert.equal(result.body.dataVersion, 30);
});

test('E-14 / E-15 下载模板逐字节一致，导出后原样导入没有变化', async (t) => {
  const { upload, root } = await fixture(t);
  await upload(d1, 0);
  const template = await fetch(`${root}/downloads/template`);
  const downloaded = Buffer.from(await template.arrayBuffer());
  assert.deepEqual(downloaded, readAsset('template'));
  const source = await readWorkbook(downloaded);
  const exportResponse = await fetch(`${root}/downloads/export`, { headers: { 'X-Capboard-User': encodeURIComponent(versionManager) } });
  assert.equal(exportResponse.status, 200);
  const out = Buffer.from(await exportResponse.arrayBuffer());
  const workbook = await readWorkbook(out);
  assert.deepEqual(workbook.getWorksheet('填写说明')?.getSheetValues(), source.getWorksheet('填写说明')?.getSheetValues());
  const noteText = (note: Cell['note']) =>
    typeof note === 'string' ? note : note?.texts?.map(({ text }) => text).join('');
  const validations = (sheet: Worksheet) =>
    (sheet.model as Worksheet['model'] & { dataValidations: Record<string, DataValidation> }).dataValidations;
  for (const sheet of source.worksheets) {
    const result = workbook.getWorksheet(sheet.name)!;
    sheet.getRow(1).eachCell((cell) => assert.equal(noteText(result.getCell(cell.address).note), noteText(cell.note), `${sheet.name} ${cell.address}`));
    const expected = validations(sheet);
    const actual = validations(result);
    assert.equal(Object.keys(actual).length, Object.keys(expected).length, sheet.name);
    for (const [address, validation] of Object.entries(expected)) {
      const saved = actual[address];
      assert.deepEqual({ ...saved, showInputMessage: !!saved?.showInputMessage },
        { ...validation, showInputMessage: !!validation.showInputMessage }, `${sheet.name} ${address}`);
    }
  }
  assert.match(noteText(workbook.getWorksheet('人员')!.getCell('G1').note) ?? '', /导入时转成开发经理/);
  const read = await readXlsx(out);
  assert.equal(read.请假和借调?.rows.length, 0);
  assert.equal(read.并行占用?.rows.length, 0);
  assert.equal(read.事务?.rows[2].values.id, 'SW-0003');
  assert.ok(workbook.getWorksheet('第二版导出说明'));
  const imported = await upload(out, 38, versionManager);
  assert.equal(imported.status, 200);
  assert.equal(imported.body.errors, 0, JSON.stringify(imported.body.issues));
  assert.equal(imported.body.dataVersion, 38);
  // ② 刚提的需求、设成仅跟踪的需求没有开发承接：导出开发那几列写空，原样导回不报错（D-167）
  const write = async (path: string, fields: object, user: string) => {
    const response = await fetch(`${root}${path}`, { method: 'POST', body: JSON.stringify(fields),
      headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent(user) } });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  const created = await write('/items', { baseVersion: 38, name: '刚提的需求', totalPersonDays: 10, type: '需求', urgency: '普通' }, '产品甲');
  assert.equal(created.item.id, 'SW-0007');
  assert.equal(created.dataVersion, 39);
  assert.equal((await write('/items/SW-0006/track', { baseVersion: 39 }, versionManager)).dataVersion, 40);
  const again = Buffer.from(await (await fetch(`${root}/downloads/export`, { headers: { 'X-Capboard-User': encodeURIComponent(versionManager) } })).arrayBuffer());
  const items = (await readXlsx(again)).事务!.rows;
  assert.equal(items.length, 7);
  for (const row of items.slice(5)) {
    assert.deepEqual([row.values.devPeople, row.values.devDaysEach, row.values.devNames, row.values.remainingAsOf], [null, null, null, null], String(row.values.id));
    assert.deepEqual([row.values.testPeople, row.values.testDaysEach], [0, 0], String(row.values.id));
  }
  for (const dryRun of [true, false]) {
    const result = await upload(again, 40, versionManager, dryRun);
    assert.equal(result.status, 200);
    assert.equal(result.body.errors, 0, JSON.stringify(result.body.issues));
    for (const [sheet, counts] of Object.entries(result.body.counts as Record<string, Record<string, number>>)) {
      assert.deepEqual([counts.added, counts.updated, counts.skipped], [0, 0, 0], sheet);
    }
    assert.equal(result.body.counts.事务.unchanged, 7);
    assert.ok(!(result.body.issues as { row?: number }[]).some(({ row }) => row === 7 || row === 8), JSON.stringify(result.body.issues));
    assert.equal(result.body.dataVersion, 40);
  }
});

test('E-14 同一个旧并行任务拆到两个池，导出预算合计并原样重导', async (t) => {
  const { upload, store, root } = await fixture(t);
  const workbook = await changeWorkbook((book) => {
    book.getWorksheet('人员')!.getCell('D2').value = '乙组';
    const sheet = book.getWorksheet('并行占用')!;
    ['公共事务', '按池分摊算例', '开发', new Date('2027-03-08T00:00:00Z'), new Date('2027-03-10T00:00:00Z'), 7]
      .forEach((value, i) => { sheet.getRow(2).getCell(i + 1).value = value; });
  });
  const imported = await upload(workbook, 0);
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  const before = (await store.listEntries()).filter(({ kind }) => kind === 'parallel.upsert');
  assert.equal(before.length, 2);
  const exported = Buffer.from(await (await fetch(`${root}/downloads/export`)).arrayBuffer());
  const rows = (await readXlsx(exported)).并行占用?.rows;
  assert.deepEqual(rows?.map((row) => row.values.personDays), [7]);
  const again = await upload(exported, imported.body.dataVersion, versionManager);
  assert.equal(again.status, 200);
  assert.equal(again.body.errors, 0, JSON.stringify(again.body.issues));
  assert.equal(again.body.counts.并行占用.unchanged, 1);
  assert.equal(again.body.dataVersion, imported.body.dataVersion);
  assert.deepEqual((await store.listEntries()).filter(({ kind }) => kind === 'parallel.upsert'), before);
});

test('E-28 从导出文件补工号，人员编号不变，已填工号不能换成另一个人', async (t) => {
  const { root, upload, store } = await fixture(t);
  const initial = await upload(d1, 0);
  assert.equal(initial.status, 200);
  const data = await fetch(`${root}/downloads/export`);
  const book = await readWorkbook(Buffer.from(await data.arrayBuffer()));
  const sheet = book.getWorksheet('人员')!;
  const row = Array.from({ length: sheet.rowCount - 1 }, (_, i) => sheet.getRow(i + 2)).find((row) => row.getCell(1).value === versionManager)!;
  row.getCell(2).value = 'V001';
  const bytes = Buffer.from(await book.xlsx.writeBuffer());
  const preview = await upload(bytes, 38, versionManager, true);
  assert.deepEqual([preview.body.counts.人员.added, preview.body.counts.人员.updated, preview.body.errors], [0, 1, 0]);
  const confirmed = await upload(bytes, 38, versionManager);
  assert.equal(confirmed.body.dataVersion, 39);
  const [write] = await store.listEntries({ afterSeq: 38 });
  assert.deepEqual([write.target.id, write.payload], [`姓名:${versionManager}`, { empNo: [null, 'V001'] }]);
  assert.equal((await upload(bytes, 39, versionManager)).body.dataVersion, 39);
  row.getCell(2).value = 'V002';
  const other = await upload(Buffer.from(await book.xlsx.writeBuffer()), 39, versionManager, true);
  assert.equal(other.body.errors, 1);
  assert.ok(other.body.issues.some((row: { message: string }) => row.message.includes('人员姓名不能重名')));
});

test('D-157 新模板可直接上传，第一版的表名、表头、列和公式保留', async (t) => {
  const { upload } = await fixture(t);
  const template = readAsset('template');
  const workbook = await readWorkbook(template);
  const old = await readWorkbook(d1);
  assert.deepEqual(workbook.worksheets.map(({ name }) => name), old.worksheets.map(({ name }) => name));
  for (const sheet of old.worksheets) {
    const result = workbook.getWorksheet(sheet.name)!;
    assert.deepEqual(result.getRow(1).values, sheet.getRow(1).values, sheet.name);
    const formulas = (bookSheet: typeof sheet) => {
      const cells: Array<[string, string]> = [];
      bookSheet.eachRow((row) => row.eachCell(({ address, formula }) => { if (formula) cells.push([address, formula]); }));
      return cells;
    };
    assert.deepEqual(formulas(result), formulas(sheet), sheet.name);
  }
  assert.equal(workbook.creator, 'capboard');
  assert.equal(workbook.lastModifiedBy, 'capboard');
  assert.match(String(workbook.getWorksheet('人员')?.getCell('C2').dataValidation.formulae?.[0]), /SE/);
  const preview = await upload(template, 0, undefined, true);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.counts.班次参数.added, 12);
  assert.equal(preview.body.counts.事务.added, 0);
});

test('D-157 新模板导入 SE 人员，按所在组建池，空角色取默认且跳过未知角色', async (t) => {
  const { upload, store } = await fixture(t);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const latest = await readWorkbook(readAsset('template'));
  for (const sheet of latest.worksheets) if (!['人员', '并行占用'].includes(sheet.name)) latest.removeWorksheet(sheet.id);
  const people = latest.getWorksheet('人员')!;
  people.getRow(6).values = ['SE 3', null, 'SE', 'SE 组'];
  const first = await upload(Buffer.from(await latest.xlsx.writeBuffer()), 73, '开发组长甲');
  assert.equal(first.status, 200);
  assert.equal(first.body.counts.人员.added, 1);
  assert.ok(!first.body.issues.some(({ message }: { message: string }) => message === '改工具角色要 5 级'));
  const [person] = await store.listEntries({ afterSeq: 73 });
  assert.equal(person.kind, 'person.upsert');
  assert.deepEqual([person.payload.poolId, person.payload.pct, person.payload.roles], [[null, 'P-005'], [null, 100], [null, ['SE']]]);

  people.getRow(6).values = ['SE 样例乙', null, 'SE', '样例组', null, null, 'SE、SE 组长、未知角色'];
  const parallel = latest.getWorksheet('并行占用')!;
  parallel.getRow(5).values = ['公共事务', '不支持的类别', 'SE', new Date('2027-03-08T00:00:00Z'), new Date('2027-03-10T00:00:00Z'), 1];
  const result = await upload(Buffer.from(await latest.xlsx.writeBuffer()), first.body.dataVersion, '开发经理乙');
  assert.equal(result.status, 200);
  assert.equal(result.body.counts.人员.added, 1);
  assert.equal(result.body.counts.并行占用.skipped, 1);
  assert.ok(result.body.issues.some((row: { field: string; message: string }) => row.field === '工具角色' && row.message.includes('未知角色')));
  const writes = await store.listEntries({ afterSeq: first.body.dataVersion });
  const created = writes.find(({ kind }) => kind === 'person.upsert');
  const pool = writes.find(({ kind }) => kind === 'pool.upsert');
  assert.ok(pool);
  assert.deepEqual([created?.payload.poolId, created?.payload.roles], [[null, pool.target.id], [null, ['SE', 'SE 组长']]]);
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
  const result = await upload(mixed, 38, versionManager);
  assert.equal(result.body.counts.事务.added, 1);
  assert.equal(result.body.counts.事务.skipped, 2);
  assert.equal(result.body.dataVersion, 39);
  assert.equal(result.body.errors, 2);
  assert.ok(result.body.issues.some((entry: { field: string; message: string }) =>
    entry.field === '名称' && entry.message === '和已有事务“需求 B”相近，请确认是不是同一条'));
});

test('E-18 / E-20 / E-21 并发校验、空白列不覆盖，缺少更新日期的剩余天数组不采用', async (t) => {
  const { upload, store, root, changeDate } = await fixture(t);
  await upload(d1, 0);
  const changes = await changeWorkbook((book) => {
    const sheet = book.getWorksheet('事务')!;
    sheet.getCell('H4').value = '客户在问进度';
    for (let row = 2; row <= 7; row++) for (let col = 12; col <= 25; col++) sheet.getRow(row).getCell(col).value = null;
  });
  const adopted = await upload(changes, 38, versionManager);
  assert.equal(adopted.body.dataVersion, 39);
  assert.deepEqual((await store.listEntries({ afterSeq: 38 }))[0].payload, { urgencyReason: [null, '客户在问进度'] });
  const older = await changeWorkbook((book) => { book.getWorksheet('事务')!.getCell('H4').value = '旧表改需求卡'; });
  assert.equal((await upload(older, 39, versionManager, true)).body.counts.事务.updated, 1);
  changeDate('2027-03-05');
  const changed = await fetch(`${root}/items/SW-0003`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent('开发组长甲') },
    body: JSON.stringify({ baseVersion: 39, urgencyReason: '网页改需求卡' }),
  });
  assert.equal(changed.status, 200);
  const stale = await upload(older, 39, versionManager);
  assert.equal(stale.status, 409);
  assert.equal((await store.listImports()).length, 2);
  const noUpdateDate = await changeWorkbook((book) => {
    const sheet = book.getWorksheet('事务')!;
    sheet.getCell('M4').value = 6;
    sheet.getCell('S4').value = null;
  });
  const dropped = await upload(noUpdateDate, 40, versionManager);
  assert.equal(dropped.body.dataVersion, 40);
  assert.ok(dropped.body.issues.some((issue: { message: string }) => issue.message.includes('分配抽屉')));
});

test('E-22 第二版导入不修改已有需求的状态、开工日期和承诺', async (t) => {
  const { upload, root } = await fixture(t);
  await upload(d1, 0);
  const changed = await changeWorkbook((book) => {
    const sheet = book.getWorksheet('事务')!;
    sheet.getCell('U7').value = '已接纳';
    sheet.getCell('W7').value = new Date('2027-03-05T00:00:00Z');
    sheet.getCell('X7').value = '27.04';
  });
  const imported = await upload(changed, 38, versionManager);
  assert.equal(imported.body.dataVersion, 38);
  assert.ok(imported.body.issues.some((row: { row?: number; message: string }) => row.row === 7 && row.message.includes('分配抽屉')));
  const { item } = await (await fetch(`${root}/items/SW-0006`)).json();
  assert.equal(item.status, '待接纳');
  assert.equal(item.committedTrain, undefined);
  assert.ok(item.assignments.every((row: { confirmed: boolean }) => !row.confirmed));
});

test('D-157 已接纳的需求 B 改承诺为双月版本时不采用，也没有写入', async (t) => {
  const { upload, store } = await fixture(t);
  assert.equal((await upload(d1, 0)).body.dataVersion, 38);
  const changed = await changeWorkbook((book) => {
    const sheet = book.getWorksheet('事务')!;
    const row = sheet.getRows(2, 6)!.find((row) => row.getCell('B').value === '需求 B')!;
    row.getCell('X').value = '双月版本';
  });
  const result = await upload(changed, 38, versionManager);
  assert.equal(result.status, 200);
  assert.equal(result.body.dataVersion, 38);
  assert.ok(result.body.issues.some((row: { field: string; level: string; message: string }) =>
    row.field === '承诺班次' && row.level === '提醒' && /“双月版本”不采用/.test(row.message)));
  assert.deepEqual(await store.listEntries({ afterSeq: 38 }), []);
});

test('E-25 / E-26 第二版老需求校验和在制需求承接转换', async (t) => {
  const { upload, store, root } = await fixture(t);
  assert.equal((await upload(d1, 0)).status, 200);
  async function capacity() {
    const response = await fetch(`${root}/capacity?from=2027-03-04&to=2027-03-04`);
    assert.equal(response.status, 200);
    return response.json();
  }
  const before = await capacity();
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
  const result = await upload(changed, 38, versionManager);
  assert.equal(result.status, 200);
  assert.equal(result.body.counts.事务.added, 2);
  assert.equal(result.body.counts.事务.skipped, 1);
  const writes = (await store.listEntries({ afterSeq: 38 })).filter((row) => row.kind === 'item.create');
  assert.ok(writes.every((row) => !Object.hasOwn(row.payload, 'todayPhase')));
  assert.deepEqual((writes[0].payload.assignments as [null, { phase: string }[]])[1].map((row) => row.phase), ['开发', '测试', '配合测试']);
  assert.deepEqual((writes[1].payload.assignments as [null, { phase: string; manualStart?: string }[]])[1].map((row) => [row.phase, row.manualStart]),
    [['测试', '2027-03-05'], ['配合测试', undefined]]);
  const march = result.body.impact.trains.find((row: { train: string }) => row.train === '27.03');
  assert.deepEqual([march.dev.remaining, march.test.remaining], [[24, 18], [21, 18]]);
  const pools = new Map<string, [number, number]>(march.pools.map((row: { name: string; remaining: [number, number] }) => [row.name, row.remaining]));
  assert.deepEqual([
    pools.get('开发甲组'), pools.get('开发（待确认）'), pools.get('测试'), pools.get('测试（待确认）'),
  ], [[24, 20], [0, -2], [21, 20], [0, -2]]);

  const after = await capacity();
  const poolId = (name: string) => after.pools.find((pool: { name: string }) => pool.name === name).id;
  const dev = poolId('开发甲组');
  const testing = poolId('测试');
  assert.deepEqual([before.days[0].date, after.days[0].date], ['2027-03-04', '2027-03-04']);
  assert.deepEqual([before.days[0].pools[dev].remaining, after.days[0].pools[dev].remaining], [0, -1]);
  assert.equal(before.days[0].pools[testing].remaining, after.days[0].pools[testing].remaining);
  const april = (view: typeof before) => view.windows.find((row: { train: string }) => row.train === '27.04');
  assert.deepEqual(april(before), april(after));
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

test('E-13 / A-13 旧 Excel 不覆盖承接剩余天数，回看保留当日记录', async (t) => {
  const { upload, root, changeDate, store } = await fixture(t);
  await upload(d1, 0);
  changeDate('2027-03-05');
  const api = `${root}/items/SW-0003`;
  const update = await fetch(`${root}/assignments/SW-0003-1/remaining`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent('开发组长甲') },
    body: JSON.stringify({ baseVersion: 38, remaining: 4, remainingAsOf: '2027-03-05', reason: '接口联调问题' }),
  });
  assert.equal(update.status, 200);
  changeDate('2027-03-08');
  const preview = await upload(d1, 39, versionManager, true);
  assert.ok(preview.body.issues.some((row: { row?: number; message: string }) => row.row === 4 && row.message.includes('分配抽屉')));
  const confirmed = await upload(d1, 39, versionManager);
  assert.equal(confirmed.body.dataVersion, 39);
  assert.equal((await (await fetch(api)).json()).item.assignments[0].remaining, 4);
  assert.equal((await (await fetch(`${api}?asOf=2027-03-05`)).json()).item.assignments[0].remaining, 4);
  assert.equal((await store.listEntries({ afterSeq: 38 }))[0].kind, 'assign.remaining');
});

test('C-11 / E-24 承诺不发车是错误，并行占用改开始日期按新增提醒', async (t) => {
  const { upload, root } = await fixture(t);
  await upload(d1, 0);
  const changed = await changeWorkbook((book) => {
    book.getWorksheet('事务')!.getCell('X4').value = '27.01';
  });
  const unavailable = await upload(changed, 38, versionManager, true);
  assert.ok(unavailable.body.issues.some((entry: { message: string }) => entry.message.includes('27.01')));
  const parallel = await fetch(`${root}/pool/parallel`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent('开发经理甲') },
    body: JSON.stringify({ baseVersion: 38, name: '4 月问题处理', type: '问题处理', poolId: 'P-001', from: '2027-04-01', to: '2027-04-30', personDays: 50 }),
  });
  assert.equal(parallel.status, 200);
  const exported = await fetch(`${root}/downloads/export`);
  const book = await readWorkbook(Buffer.from(await exported.arrayBuffer()));
  book.getWorksheet('并行占用')!.getCell('D2').value = new Date('2027-04-02T00:00:00Z');
  const candidate = Buffer.from(await book.xlsx.writeBuffer());
  const preview = await upload(candidate, 39, versionManager, true);
  assert.equal(preview.body.counts.并行占用.added, 1);
  assert.match(preview.body.issues.find((entry: { sheet: string }) => entry.sheet === '并行占用').message, /日期重叠/);
});

test('F-61 / E-30 空库正式导入人员表：组名以类别名开头的不再拼', async (t) => {
  // 检视补（测试缺口 E-30）：v2.test.ts 只测了纯函数 convertV1，这里走一次正式导入
  const { upload, root } = await fixture(t);
  const bytes = await peopleWorkbook([
    ['甲', undefined, '开发', '开发甲组'], ['乙', undefined, 'SE', 'SE 组'], ['丙', undefined, '测试', '测试二组'], ['丁', undefined, '开发', '乙组'],
    ['戊', undefined, '测试'], ['己', undefined, '开发', '开发甲组'], ['管理员甲', undefined, '不占池', undefined, undefined, undefined, '管理员'],
  ]);
  const saved = await upload(bytes, 0);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const { pools } = await (await fetch(`${root}/pools`)).json();
  const names = pools.map(({ name }: { name: string }) => name);
  assert.deepEqual([...names].sort(), ['SE 组', '开发乙组', '开发甲组', '测试', '测试二组'].sort(), '“开发甲组”只建一个');
  assert.ok(!names.some((name: string) => /^(开发开发|SESE|测试测试)/.test(name)), names.join('、'));
  const { people } = await (await fetch(`${root}/people`)).json();
  const poolOf = (name: string) => pools.find(({ id }: { id: string }) => id === people.find((person: { name: string }) => person.name === name).poolId)?.name;
  assert.deepEqual(['甲', '己', '丁', '戊'].map(poolOf), ['开发甲组', '开发甲组', '开发乙组', '测试']);
});

test('F-57 / E-29 文件里没列出的人，档案不会被删除或覆盖；每个人落到哪个池', async (t) => {
  const { upload, store, root } = await fixture(t);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const exported = await fetch(`${root}/downloads/export`);
  const book = await readWorkbook(Buffer.from(await exported.arrayBuffer()));
  for (const sheet of [...book.worksheets]) if (sheet.name !== '人员') book.removeWorksheet(sheet.id);
  const people = book.getWorksheet('人员')!;
  const find = (name: string) => Array.from({ length: people.rowCount - 1 }, (_, i) => i + 2).find((n) => people.getRow(n).getCell(1).value === name)!;
  people.spliceRows(find('测试组长甲'), 1);
  people.getRow(find('开发 5')).getCell(4).value = '云组';
  const bytes = Buffer.from(await book.xlsx.writeBuffer());
  const preview = await upload(bytes, 73, '开发经理乙', true);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.hasPeopleSheet, true);
  const placed = (name: string) => preview.body.placements.find((row: { person: { name: string } }) => row.person.name === name);
  assert.deepEqual([placed('开发 5').now.name, placed('开发 5').after.name], ['开发甲组', '云组']);
  assert.equal(placed('测试组长甲'), undefined);
  // 页面：一句、一张表（人、现在的池、导入以后的池）
  assert.equal(keptNote, '文件里没列出的人，档案不会被删除或覆盖。');
  const rows = placementRows(preview.body);
  assert.deepEqual(rows.find(([name]) => name === '开发 5'), ['开发 5', '开发甲组', '云组']);
  assert.equal(rows.length, preview.body.placements.length);
  assert.ok(rows.every(([, now, after]) => now && after), JSON.stringify(rows));
  // 新建的池标“新建”，不占池的写“不占池”，名单里还没有的人现在一格空着
  assert.deepEqual(placementRows({ placements: [{ person: { name: '甲', added: true }, now: null, after: { name: '新组', new: true } }, { person: { name: '乙' }, now: { name: '测试' }, after: null }] }),
    [['甲', '', '新组（新建）'], ['乙', '测试', '不占池']]);
  // 正式导入以后，文件里没有的测试组长甲照旧在名单里
  const saved = await upload(bytes, 73, '开发经理乙');
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const list = await (await fetch(`${root}/people`)).json();
  assert.ok(list.people.some((person: { name: string }) => person.name === '测试组长甲'));
  assert.equal(list.people.find((person: { name: string }) => person.name === '开发 5').poolId, 'P-006');
});
