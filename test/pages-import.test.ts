// 导入导出页：校验结果先说能不能导入、写入多少，再说哪几条不采用。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { readAsset } from '../src/assets.ts';
import type { Issue } from '../src/io/import.ts';
import { readWorkbook } from '../src/io/read-xlsx.ts';
import { columnsOf, sheetNames, type SheetName } from '../src/io/sheets.ts';
import { change, issuesIn, issuesNote, type Preview, verdict, willWrite, wroteWhere } from '../src/web/pages/import-result.ts';
import { startPages } from './support/pages.ts';

const got = (set: Partial<Preview> = {}): Preview => ({
  ok: true, changed: true, canConfirm: true, dataVersion: 1, errors: 0, warnings: 0, title: '', lines: [], rows: [], issues: [],
  counts: { 人员: { added: 10, updated: 2, unchanged: 3, skipped: 0 }, 需求: { added: 2, updated: 1, unchanged: 0, skipped: 0 } },
  ...set,
});

test('E-02 E-08 E-13 导入前先看清：写入多少、不采用几条、不能导入', () => {
  assert.equal(willWrite(got()), '新增 12 条、更新 3 条');
  assert.equal(wroteWhere(got()), '人员 新增 10 条、更新 2 条；需求 新增 2 条、更新 1 条');
  assert.deepEqual(verdict(got()), { tone: 'ok', text: '将新增 12 条、更新 3 条' });
  const old = got({ counts: { 需求: { added: 0, updated: 3, unchanged: 0, skipped: 2 } } });
  assert.deepEqual(verdict(old), { tone: 'warn', text: '将更新 3 条，2 条未采用' });
  assert.equal(verdict(got({ canConfirm: false })).tone, 'bad');
  // 整份不能导入的，不再说“其他行照常”
  assert.equal(issuesNote(got({ canConfirm: false, errors: 2, warnings: 1 })), '2 个错误，1 个提醒。');
  assert.equal(issuesNote(got({ canConfirm: true, errors: 2, warnings: 0 })), '2 个错误。有错误的行不会导入，其他行照常导入。');
  // 导出再导入：什么都不变，不能写成“将……”
  const same = got({ changed: false, counts: { 人员: { added: 0, updated: 0, unchanged: 15, skipped: 0 } } });
  assert.deepEqual(verdict(same), { tone: 'ok', text: '没有要写入的内容，文件与看板一致' });
  // 有几条没采用，就不能再说一致
  const skip = got({ changed: false, counts: { 人员: { added: 0, updated: 0, unchanged: 14, skipped: 1 } } });
  assert.deepEqual(verdict(skip), { tone: 'warn', text: '没有要写入的内容，1 条未采用' });
});

const none = { added: 0, updated: 0, unchanged: 0, skipped: 0 };
const bad = (sheet: string, row: number): Issue => ({ sheet, row, field: '组', level: '错误', message: '没有这个组' });

test('S-2 什么都没写入：没读的表、不采用的行分开说；没有数据的单说；真的一致才打勾', () => {
  const lost = { ...none, skipped: 1, unread: true as const };
  const nothing = (counts: Preview['counts'], errors = 0) => got({ changed: false, counts, errors });
  // 问题清单最多回 1000 条，所以只看各表的标记，不从问题里数
  assert.deepEqual(verdict(nothing({ 组: lost, 人员: lost, 部件: lost, 火车: lost }, 4)), { tone: 'bad', text: '4 张表无法导入，没有写入任何内容' });
  assert.deepEqual(verdict(nothing({ 人员: { ...none, unchanged: 5, skipped: 2 } }, 3)), { tone: 'bad', text: '2 条未采用，没有写入任何内容' });
  assert.equal(verdict(nothing({ 人员: { ...none, skipped: 1 }, 需求: lost }, 2)).text, '1 张表无法导入，1 条未采用，没有写入任何内容');
  assert.deepEqual(verdict(nothing({ 人员: none, 需求: none })), { tone: 'warn', text: '文件里没有数据' });
  assert.deepEqual(verdict(nothing({ 人员: { ...none, unchanged: 5 }, 需求: none })), { tone: 'ok', text: '没有要写入的内容，文件与看板一致' });
  assert.deepEqual(verdict(got({ counts: { 人员: { ...none, added: 1 }, 需求: lost }, errors: 1 })), { tone: 'warn', text: '将新增 1 条，1 张表无法导入' });
});

test('S-2 S-33 真接口：四张都缺列、一张缺列三张正常、空模板、完全一致，结论和各表的数量都对', { timeout: 60_000 }, async (t) => {
  const pages = await startPages(t), { files, intake } = pages, names = ['组', '人员', '部件', '火车'];
  await pages.as('dm');
  const look = async (bytes: Uint8Array) => {
    const seen = await files.checkFile(new File([new Uint8Array(bytes)], 'a.xlsx'));
    return { seen, says: files.verdict(seen), counts: pages.paint(intake.Counts, { got: seen }).text };
  };
  const poor = new ExcelJS.Workbook();
  for (const name of names) poor.addWorksheet(name).addRows([['示意列'], ['一行文字']]);
  const none4 = await look(new Uint8Array(await poor.xlsx.writeBuffer()));
  assert.deepEqual([none4.seen.errors, none4.seen.warnings, none4.seen.changed], [4, 4, false], JSON.stringify(none4.seen.issues));
  assert.deepEqual(none4.says, { tone: 'bad', text: '4 张表无法导入，没有写入任何内容' });
  assert.equal(none4.counts, '人员、组、部件、火车：缺少列，未导入');
  assert.deepEqual(files.issuesIn(none4.seen, false).map(({ level }) => level), [...Array(4).fill('错误'), ...Array(4).fill('提醒')]);
  const list = pages.paint(intake.Issues, { got: none4.seen, take: [], onTake() {}, onSave() {} });
  assert.deepEqual(list.all('button', ({ props }) => props['aria-pressed'] === false).map(({ text }) => text), ['4 个错误']);

  const same = new Uint8Array(await (await fetch(`${files.API}export`)).arrayBuffer());
  const whole = await look(same);
  assert.deepEqual([whole.seen.errors, whole.says], [0, { tone: 'ok', text: '没有要写入的内容，文件与看板一致' }]);
  assert.match(whole.counts, /^\d+ 张表都没有变化$/);

  const book = await readWorkbook(Buffer.from(same));
  for (const { id, name } of [...book.worksheets]) if (sheetNames.includes(name as SheetName) && !names.includes(name)) book.removeWorksheet(id);
  book.getWorksheet('组')!.getRow(1).eachCell((cell) => { cell.value = `别的${cell.col}`; });
  const people = book.getWorksheet('人员')!, line = people.actualRowCount + 1;
  const put = (head: string, value: string) => { people.getRow(line).getCell(columnsOf('人员').findIndex((one) => one.head === head) + 1).value = value; };
  put('姓名', '新来的');
  put('角色', '产品');
  const one = await look(new Uint8Array(await book.xlsx.writeBuffer()));
  assert.deepEqual(one.says, { tone: 'warn', text: '将新增 1 条，1 张表无法导入' }, JSON.stringify(one.seen.issues));
  assert.match(one.counts, /组：缺少列，未导入\n其余 2 张表没有变化$/);

  const empty = await look(readAsset('template'));
  assert.deepEqual([empty.says, empty.counts], [{ tone: 'warn', text: '文件里没有数据' }, '']);
});

test('S-32 S-33 改动预览：原来是空的写“填入”；问题先列错误，可以只看错误', async (t) => {
  const { paint, intake } = await startPages(t);
  const fields = [{ field: '说明', from: null, to: '新的说明' }, { field: '负责人', from: '开发 1', to: '开发 2' }, { field: '单号', from: 'AR1', to: null }];
  const text = paint(intake.Rows, { got: got({ rows: [{ sheet: '需求', row: 5, kind: '更新', name: '需求甲', fields }] }) }).text;
  assert.match(text, /填入 新的说明/);
  assert.doesNotMatch(text, /空 ?→|空\n→/);
  assert.deepEqual(fields.map((one) => change('更新', one)), [{ fill: true, to: '新的说明' }, { from: '开发 1', to: '开发 2' }, { from: 'AR1', to: '空' }]);
  assert.deepEqual(change('新增', fields[0]!), { to: '新的说明' });
  const tip: Issue = { sheet: '人员', row: 2, level: '提醒', message: '单号已有，请核对' }, seen = got({ issues: [tip, bad('人员', 3)], errors: 1, warnings: 1 });
  assert.deepEqual(issuesIn(seen, false).map(({ level }) => level), ['错误', '提醒']);
  assert.deepEqual(issuesIn(seen, true).map(({ level }) => level), ['错误']);
});
