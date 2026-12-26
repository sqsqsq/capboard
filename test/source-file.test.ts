import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import test from 'node:test';
import type { Row } from '../src/plan/pull.ts';
import { fileSource } from '../src/server/source/file.ts';
import { asker, scene, serve, size, type Paper } from './support/source.ts';

const HEAD = ['类型', '编号', '名称', '上级编号', '项目', '部件', '版本', '开发人员', '测试人员', '工作量', '单位', '单据标识', '部件标识', '版本标识', '计划完成日期'];
async function sheet(rows: unknown[][], head = HEAD) {
  const book = new ExcelJS.Workbook(), page = book.addWorksheet('单据');
  page.addRow(head);
  rows.forEach((row) => page.addRow(row));
  return Buffer.from(await book.xlsx.writeBuffer());
}
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
/** 把示例插件里的全部单据拿出来，写成文件。 */
async function sample() {
  const source = scene('normal', { pageSize: 500 }), nos = Array.from({ length: 30 }, (_, index) => String(9001 + index));
  const call = { request: { headers: {} }, user: { name: '测试' }, signal: new AbortController().signal, limit: 200 };
  const [docs, ...rrs] = await Promise.all([
    source.getItems!({ nos: nos.flatMap((no) => [`SR-${no}`, `AR-${no}`]) }, call),
    ...nos.slice(0, 9).map((no) => source.getRR!({ no: `RR-${no}` }, call))
  ]);
  return [...rrs.flatMap((answer) => answer.items!), ...docs.items!] as Paper[];
}
const names = (list?: { name: string }[]) => (list ?? []).map((one) => one.name).join('、');

test('三种来源一种结果：模拟插件、.json、.xlsx 取到的单据一模一样', async () => {
  const items = await sample();
  const cells = items.map((k) => [
    k.type, k.no, k.name, k.parent, k.project, k.component?.name, k.version?.name,
    names(k.developers),
    names(k.testers),
    k.work?.value, k.work?.unit, k.id, k.component?.id, k.version?.id, k.planDate
  ]);
  const [a, b] = await Promise.all([fileSource('单据.json', json({ items })), fileSource('单据.xlsx', await sheet(cells))]);
  const { service } = serve(scene('normal')), all = { vers: a.args.vers, rrs: a.args.rrs };
  const [far, one, two] = await Promise.all([
    service.run('按版本', all, asker),
    service.run('按版本', a.args, asker, undefined, a.source),
    service.run('按版本', b.args, asker, undefined, b.source)
  ]);
  // RR 那一行没有部件；xlsx 的空格子读成“空的”，比的是单据本身
  const plain = (rows: Map<string, Row>) => [...rows.values()].sort((x, y) => x.no.localeCompare(y.no));
  assert.deepEqual([size(far), size(one), size(two)], [[9, 17, 17], [9, 17, 17], [9, 17, 17]]);
  for (const kind of ['sr', 'ar'] as const) {
    assert.deepEqual(plain(one[kind]), plain(far[kind]));
    assert.deepEqual(
      plain(two[kind])
        .map(({ unit: _, ...row }) => row)
        .map((row) => row.kind === 'SR' ? { ...row, dev: undefined, test: undefined, work: undefined } : row),
      plain(far[kind])
        .map(({ unit: _, ...row }) => row)
        .map((row) => row.kind === 'SR' ? { ...row, dev: undefined, test: undefined, work: undefined } : row)
    );
  }
  assert.equal(one.result, '说不准全不全', '文件只说得了它自己有什么');
  assert.ok(!JSON.stringify([...two.ar.values()]).includes('2027-03-20'));
});

test('文件里用不了的行写明原因，别的照用', async () => {
  const { args, rows } = await fileSource(
    '表.xlsx',
    await sheet([
      ['RR', 'RR-1', '甲'],
      ['SR', '', '没编号', 'RR-1'],
      ['SR', 'SR-1', '乙', 'RR-1', '', 'CloudE', 9.3],
      ['SR', 'SR-2', '丙', 'RR-1', '', 'CloudE', '9.30', '开发 1，开发 2', '', 3, '人天'],
      ['SR', 'SR-2', '又一条'],
      ['任务', 'T-1', '丁'],
      ['AR', 'AR-1', '戊', 'SR-2', '', 'CloudE', new Date('2027-03-09')],
      [],
      ['部件版本', '', '', '', '', 'CloudE', '9.40'],
    ])
  );
  assert.deepEqual(rows.map((row) => row.no), ['RR-1', 'SR-2']);
  assert.deepEqual(rows[1].dev, [{ name: '开发 1' }, { name: '开发 2' }]);
  assert.equal(args.skipped!.length, 5);
  for (const want of [/第 3 行：没有编号/, /第 4 行：版本号是数字或日期格式/, /第 6 行：编号 SR-2 和第 5 行重复/, /第 7 行：类型要写/, /第 8 行：版本号是数字或日期格式/])
    assert.ok(args.skipped!.some((text) => want.test(text)), String(want));
});

test('部件版本目录从文件来：能搜部件、列版本', async () => {
  const { source } = await fileSource(
    '目录.json',
    json({
      items: [],
      versions: [
        { component: { name: 'CloudE' }, version: { name: '1.0' } },
        { component: { name: 'CloudE' }, version: { name: '1.1' } },
        { component: { name: 'TvForG' }, version: { name: '1.0' } }
      ]
    })
  ),
    { service } = serve(undefined);
  const q = await service.run('版本', { comps: [{ id: null, name: 'CloudE' }] }, asker, undefined, source);
  assert.deepEqual(q.items.map((item) => 'no' in item && item.no), ['1.0', '1.1']);
  assert.equal((await service.run('部件', { text: 'cloud' }, asker, undefined, source)).items.length, 1);
});

test('打不开、格式不对的文件：说清楚，不留半份', async () => {
  for (const [name, bytes, want] of [
    ['a.csv', Buffer.from('x'), /只支持/],
    ['a.xlsx', Buffer.from('不是表格'), /打不开/],
    ['a.json', Buffer.from('{'), /打不开/],
    ['a.json', json({}), /items 数组/],
    ['a.json', json([]), /没有内容/],
    ['a.json', json([{ type: 'SR' }]), /没有能用的内容/],
    ['a.xlsx', await sheet([['RR', 'RR-1']], ['甲', '乙']), /表头/],
  ] as [string, Buffer, RegExp][])
    await assert.rejects(
      fileSource(name, bytes),
      (error: Error & { status?: number }) => want.test(error.message) && error.status === 400,
      name
    );
});

test('几 KB 的文件撑不满内存：解开太大、范围太大的不读，正常的数据验证和名称不受影响', async () => {
  const good = await sheet([['RR', 'RR-1', '甲'], ['SR', 'SR-1', '乙', 'RR-1']]);
  const change = async (part: string, edit: (xml: string) => string) => {
    const zip = await JSZip.loadAsync(good), file = zip.file(part)!;
    zip.file(part, edit(await file.async('string')));
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  };
  const after = (tag: string, more: string) => (xml: string) => xml.replace(tag, `${tag}${more}`);
  const page = 'xl/worksheets/sheet1.xml', book = 'xl/workbook.xml', whole = 'A1:XFD1048576', end = '</sheetData>';
  const big = await change(page, after('<sheetData>', `<!--${' '.repeat(30 * 1024 * 1024)}-->`));
  assert.ok(big.length < 100_000);
  await assert.rejects(fileSource('大.xlsx', big), /解压后超过 20 MB/);
  for (const ref of [whole, 'A1:XFD&#49;048576']) {
    const merged = await change(page, after(end, `<mergeCells count="1"><mergeCell ref="${ref}"/></mergeCells>`));
    await assert.rejects(fileSource('合并.xlsx', merged), /合并单元格的范围过大/);
  }
  const fine = [
    await change(page, after(end, '<mergeCells count="1"><mergeCell ref="C2:C3"/></mergeCells>')),
    await change(page, after(end, `<dataValidations count="1"><dataValidation type="list" sqref="${whole}"><formula1>"RR"</formula1></dataValidation></dataValidations>`)),
    await change(book, after('</sheets>', `<definedNames><definedName name="x">单据!$A$1:$XFD$1048576</definedName></definedNames>`))
  ];
  for (const file of fine) assert.deepEqual((await fileSource('好.xlsx', file)).rows.map((row) => row.no), ['RR-1', 'SR-1']);
});
