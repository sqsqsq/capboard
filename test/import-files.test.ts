// Excel 文件本身：模板、导出、问题清单、认旧模板、大文件。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { readAsset } from '../src/assets.ts';
import type { Entry } from '../src/data/store.ts';
import { cellValue, readWorkbook } from '../src/io/read-xlsx.ts';
import { columnsOf, META, openBook, sheetNames, type Book, type SheetName } from '../src/io/sheets.ts';
import { exportBook, exportIssues } from '../src/io/write-xlsx.ts';
import { list } from '../src/plan/base.ts';
import type { State } from '../src/plan/types.ts';
import { upgradeState } from '../src/plan/upgrade.ts';
import { sceneData } from '../src/demo/store.ts';
import { blankFile } from '../src/server/source/file.ts';
import saved from './fixtures/upgrade-120.json' with { type: 'json' };
import { config } from './support/d1.ts';
import { bookOf, Desk, lineOf, named, none, office, says, set, type Line } from './support/excel.ts';

const template = () => readWorkbook(readAsset('template'));

test('E-15 模板的表名、表头和代码认的一字不差；必填的标了 *，每列都有说明，表头冻结', async () => {
  const workbook = await template();
  assert.equal(workbook.worksheets[0]!.name, '填写说明');
  assert.deepEqual(workbook.worksheets.slice(1).map(({ name }) => name).sort(), [...sheetNames].sort());
  for (const name of sheetNames) {
    const sheet = workbook.getWorksheet(name)!, columns = columnsOf(name);
    const heads = columns.map((_, index) => sheet.getRow(1).getCell(index + 1).value);
    assert.deepEqual(heads, columns.map(({ must, head }) => (must ? `* ${head}` : head)));
    assert.equal(sheet.getRow(1).actualCellCount, columns.length, name);
    const [view] = sheet.views;
    assert.deepEqual([view!.state, 'ySplit' in view! && view.ySplit], ['frozen', 1], name);
    columns.forEach(({ head, kind, must }, index) => {
      const { note } = sheet.getRow(1).getCell(index + 1);
      const text = typeof note === 'string' ? note : note?.texts?.map((one) => one.text).join('') ?? '';
      assert.ok(text.length > 4 && text.startsWith('必填。') === !!must, `${name} ${head}：${text}`);
      assert.ok(sheet.getColumn(index + 1).width! >= 9, `${name} ${head} 太窄`);
      const { numFmt } = sheet.getColumn(index + 1);
      // 27.10 不会变成 27.1，日期看得懂
      if (kind === 'code') assert.equal(numFmt, '@', `${name} ${head}`);
      if (kind === 'date') assert.equal(numFmt, 'yyyy-mm-dd', `${name} ${head}`);
    });
  }
});

test('E-15 / D-157 只能选那几个的列都有下拉，选项和代码认的一样；人、组这些能从别的表里挑', async () => {
  const workbook = await template();
  for (const name of sheetNames) {
    columnsOf(name).forEach(({ head, kind }, index) => {
      const cell = workbook.getWorksheet(name)!.getRow(2).getCell(index + 1), check = cell.dataValidation;
      // 配合测试、返修在看板里办，不给选
      const pick = head === '阶段' ? ['设计', '开发', '测试'] : kind;
      if (Array.isArray(pick)) assert.deepEqual([check?.type, check?.formulae?.[0]], ['list', `"${pick.join(',')}"`], `${name} ${head}`);
      const from = check?.type === 'list' ? /^'(.+)'!\$([A-Z]+)\$2:/.exec(String(check.formulae[0])) : null;
      if (!from) return;
      // 挑的是那张表里写名字的那一列
      const source = workbook.getWorksheet(from[1]!)!.getCell(`${from[2]}1`).value;
      const real = { 组长: '姓名', 提出人: '姓名', 人员: '姓名', 负责组: '组名', 组: '组名', 期望班次: '班次', 计划班次: '班次' }[head] ?? head;
      assert.equal(String(source).replace('* ', ''), real, `${name} ${head}`);
    });
  }
});

test('D-157 文件属性里没有人名', async () => {
  const { creator, lastModifiedBy } = await template();
  assert.deepEqual([creator, lastModifiedBy], ['capboard', 'capboard']);
  const again = await readWorkbook(await exportBook(office().state, 1));
  assert.deepEqual([again.creator, again.lastModifiedBy], ['capboard', 'capboard']);
});

test('E-07 / D-157 空模板直接导入：示例行不算、不报错；在示例下面填一行，只新增这一行，行号对得上', async () => {
  const desk = office(), bytes = readAsset('template'), empty = desk.check(await openBook(bytes));
  assert.deepEqual([says(empty), empty.changed, Object.keys(empty.counts).length], [[], false, sheetNames.length]);
  for (const count of list(empty.counts)) assert.deepEqual(count, { ...none, unchanged: 0 });
  const workbook = await readWorkbook(bytes), sheet = workbook.getWorksheet('需求')!, line = sheet.actualRowCount + 1;
  assert.match(String(sheet.getCell('A2').value), /^【示例】/);
  sheet.getRow(line).getCell(1).value = '新的一条';
  const done = desk.check(await openBook(Buffer.from(await workbook.xlsx.writeBuffer())));
  assert.deepEqual([says(done), done.rows.map(({ sheet, row, name }) => [sheet, row, name])], [[], [['需求', line, '新的一条']]]);
});

const entries = saved as unknown as Record<'common' | 'sample', Entry[]>;
/** 容易出错的几样都要有：刚提的、只跟踪的、没分组没估的、机动人力、补丁班次、不发车、同名的人、已发布的目标。 */
function odd(): State {
  const { state } = office(), s = structuredClone(state), [first] = list(s.shifts), by = named(s.people, '开发经理甲').id;
  const demand = named(s.demands, '扫码登录');
  s.demands.D901 = { ...demand, id: 'D901', name: '刚提的', rr: null, desc: '' };
  s.demands.D902 = { ...demand, id: 'D902', name: '只跟踪', rr: null, track: true, end: { kind: '关闭', on: '2027-03-01', by, reason: '' } };
  s.tasks.K901 = { ...named(s.tasks, '扫码测试'), id: 'K901', name: '还没派', groupId: null, pd: 0, after: [], arNos: [], srNo: null };
  const over = { crowd: false, crowdDays: 0, seal: '2027-03-30' };
  s.shifts.S901 = { ...first!, id: 'S901', no: '3.0.1', kind: '补丁', repairOf: first!.id, base: '2027-04-01', over };
  s.shifts.S902 = { ...first!, id: 'S902', no: '6.0', base: '2027-06-25', off: { on: '2027-03-01', by, reason: '' }, note: '合并到 7 月' };
  s.people.p901 = { ...named(s.people, '开发 1'), id: 'p901', empNo: 'E999', leaves: [] };
  s.targets.T901 = { ...list(s.targets)[0]!, id: 'T901', contentId: 'C901', released: { shiftId: first!.id, on: '2027-03-01' } };
  s.contents.C901 = { id: 'C901', demandId: demand.id, name: '网页端', by, on: '2027-03-01', needTest: false };
  s.order.push('D901', 'D902');
  return s;
}

test('E-14 / L1 导出以后原样导回：什么都不变，也不报错；演示的几套、从 1.2.0 升级来的、边角情况都算', async () => {
  const upgraded = upgradeState([...entries.common, ...entries.sample], config, '2027-03-04').state;
  const demos = ['s0', 'm8'].map((id): [string, State] => [id, sceneData(id).state]);
  const all: [string, State][] = [['边角', odd()], ['升级来的', upgraded], ...demos];
  for (const [name, state] of all) {
    const desk = new Desk(state), admin = list(state.people).find(({ roles }) => roles.includes('管理员'))!;
    const book = await desk.export(), done = desk.check(book, admin.name);
    assert.deepEqual([says(done), done.changed, done.rows, done.canConfirm], [[], false, [], true], name);
    for (const sheet of sheetNames) {
      assert.deepEqual(done.counts[sheet], { ...none, unchanged: book.sheets[sheet]!.rows.length }, `${name} ${sheet}`);
    }
    assert.equal(book.sheets.任务!.rows.length, Object.keys(state.tasks).length, `${name} 一条不少`);
  }
});

test('E-14 没登录的人导出，请假原因写“不在”；再导回来不会把原因改成“不在”，也看不到改了没有', async () => {
  const desk = office(), hidden = structuredClone(desk.state);
  for (const one of list(hidden.people)) for (const leave of one.leaves) leave.why = '不在';
  const book = await openBook(await exportBook(hidden, desk.version));
  assert.equal(book.sheets.请假!.rows[0]!.cells.why, '不在');
  assert.deepEqual([desk.check(book).changed, says(desk.check(book))], [false, []]);
  // 不到 3 级的人拿原因来试，试不出对不对
  const row = { 姓名: '开发 1', 开始日期: '2027-04-12', 结束日期: '2027-04-14' };
  const guess = (why: string, as: string | null) => desk.check({ 请假: [{ ...row, 原因: why }] }, as);
  for (const as of [null, '产品甲']) assert.deepEqual(guess('年假', as).counts, guess('病假', as).counts);
  assert.equal(guess('病假', '开发经理甲').counts.请假!.updated, 1);
});

/** 每张表正好一条。 */
const SINGLE: Record<SheetName, Line[]> = {
  组: [{ 组名: '开发甲组', 类型: '开发' }], 人员: [{ 姓名: '管理员甲', 角色: '管理员、开发', 组: '开发甲组' }],
  成员与投入: [{ 姓名: '管理员甲', 组: '开发甲组', 类型: '长期', '每天投入（%）': 60 }],
  部件: [{ 部件: '客户端', 项目: '手机端', 版本号: '5.2' }], 火车: [{ 火车: '火车 A', 管理人: '管理员甲', 发布周期: '每月 25 日' }],
  班次: [{ 火车: '火车 A', 班次: '3.0', 发布日: '2027-03-25' }],
  班次部件: [{ 火车: '火车 A', 班次: '3.0', 部件: '客户端', 版本号: '5.2' }],
  需求: [{ 需求: '扫码登录' }], 交付目标: [{ 需求: '扫码登录', 火车: '火车 A', 期望班次: '3.0' }],
  SR和AR: [{ 类型: 'SR', 单号: 'SR-2001', 名称: '扫码登录' }],
  任务: [{ 需求: '扫码登录', 阶段: '开发', 任务: '客户端开发', 负责组: '开发甲组', '工作量（人天）': 5 }],
  请假: [{ 姓名: '管理员甲', 开始日期: '2027-04-12', 结束日期: '2027-04-14' }],
  需求外工作: [{ 工作内容: '线上支持', 人员: '管理员甲', 开始日期: '2027-03-08', 结束日期: '2027-03-12' }],
};
/** 真有几条，直接从数据里数，不用导出自己的算法。 */
const sizes = (s: State): Record<SheetName, number> => {
  const count = (table: object) => Object.keys(table).length, aimed = new Set(list(s.targets).map(({ contentId }) => contentId));
  return {
    组: count(s.groups), 人员: count(s.people),
    // 一个组名说不清的人才列
    成员与投入: list(s.people).reduce((sum, { joins = [], temps = [], max }) => {
      const on = joins.filter(({ to }) => !to || to >= s.today), later = temps.filter(({ to }) => to >= s.today);
      const plain = !later.length && on.length < 2 && on.every(({ from, to, ratio }) => !to && (from ?? '') <= s.today && ratio === max);
      return sum + (plain ? 0 : on.length + later.length);
    }, 0),
    部件: count(s.components), 火车: count(s.trains), 班次: count(s.shifts),
    班次部件: list(s.shifts).reduce((sum, { maps }) => sum + maps.length, 0), 需求: count(s.demands),
    // 还没定目标的内容也占一行
    交付目标: count(s.targets) + list(s.contents).filter(({ id }) => !aimed.has(id)).length,
    SR和AR: count(s.srs) + count(s.ars), 任务: count(s.tasks),
    请假: list(s.people).reduce((sum, { leaves }) => sum + leaves.length, 0), 需求外工作: count(s.others),
  };
};

// 坏过：真的条数比示例少的表，示例行留在文件里
test('E-14 导出的每张表只有真的那几条，没有示例行，也没有留下的底色；下拉还在：空库、每表一条、体验数据', async () => {
  const single = new Desk(), source = await template();
  single.load(SINGLE, null);
  assert.deepEqual(Object.values(sizes(single.state)), sheetNames.map(() => 1));
  for (const [what, state] of [['空库', new Desk().state], ['每表一条', single.state], ['体验数据', sceneData('s0').state]] as const) {
    const workbook = await readWorkbook(await exportBook(state, 1)), real = sizes(state);
    for (const name of sheetNames) {
      const sheet = workbook.getWorksheet(name)!, rows: number[] = [];
      sheet.eachRow((row, line) => {
        assert.doesNotMatch(JSON.stringify(row.values), /示例/, `${what} ${name} 第 ${line} 行`);
        if (line === 1) return;
        if (row.hasValues && (row.values as unknown[]).some((value) => value !== null && value !== undefined)) rows.push(line);
        // 示例行是灰字，清掉以后要和整列一个样子
        row.eachCell({ includeEmpty: true }, (cell, index) => {
          assert.deepEqual([cell.style, cell.note], [sheet.getColumn(index).style, undefined], `${what} ${name} ${cell.address}`);
        });
      });
      // 从第 2 行起连着写，中间不空
      assert.deepEqual(rows, Array.from({ length: real[name] }, (_, index) => index + 2), `${what} ${name}`);
      columnsOf(name).forEach((_, index) => {
        const [was, now] = [source.getWorksheet(name)!, sheet].map((one) => one.getColumn(index + 1));
        const [a, b] = [was!, now!].map(({ letter }) => letter);
        assert.equal(now!.width, was!.width, `${what} ${name} ${b}`);
        const check = source.getWorksheet(name)!.getCell(`${a}2`).dataValidation?.formulae;
        for (const line of [2, real[name] + 2]) {
          assert.deepEqual(sheet.getCell(`${b}${line}`).dataValidation?.formulae, check, `${what} ${name} ${b}${line}`);
        }
      });
    }
  }
});

test('E-14 导出的文件和模板一样有说明、批注、下拉，没有示例行；记着从哪一版导出的', async () => {
  const workbook = await readWorkbook(await exportBook(office().state, 12));
  const source = await template(), meta = workbook.getWorksheet(META)!;
  assert.deepEqual([meta.state, meta.getCell('B1').value, meta.getCell('B2').value], ['veryHidden', 12, '2027-03-04']);
  for (const { name } of source.worksheets) {
    const [was, now] = [source.getWorksheet(name)!, workbook.getWorksheet(name)!];
    was.getRow(1).eachCell((cell, index) => {
      assert.deepEqual([cellValue(now.getRow(1).getCell(index).value), JSON.stringify(now.getRow(1).getCell(index).note)?.length],
        [cellValue(cell.value), JSON.stringify(cell.note)?.length], `${name} ${index}`);
      const [a, b] = [was, now].map((one) => one.getRow(2).getCell(index).dataValidation);
      assert.deepEqual([b?.type, b?.formulae, b?.error], [a?.type, a?.formulae, a?.error], `${name} ${index}`);
    });
  }
  const links: string[] = [];
  workbook.worksheets[0]!.getColumn(2).eachCell((cell) => { if (cell.formula) links.push(cell.formula); });
  assert.deepEqual([links.length, links[0]], [sheetNames.length, `HYPERLINK("#'组'!A1","组")`]);
  const day = workbook.getWorksheet('班次')!.getCell('C2');
  assert.deepEqual([day.value, day.numFmt], [new Date('2027-03-25T00:00:00Z'), 'yyyy-mm-dd']);
});

// 这两样坏过：ExcelJS 自己读得回来，Excel 却说文件坏了，打不开
test('导出的文件 Excel 打得开：检查里没有 NaN，一列的下拉只有一段，表属性的先后对', async () => {
  const zip = await JSZip.loadAsync(await exportBook(office().state, 1));
  const sheets = await Promise.all(zip.file(/^xl\/worksheets\/sheet\d+\.xml$/).map((file) => file.async('string')));
  assert.equal(sheets.length, sheetNames.length + 2);
  for (const xml of sheets) {
    assert.doesNotMatch(xml, /NaN|undefined|<outlinePr/);
    const ranges = [...xml.matchAll(/<dataValidation [^>]*sqref="([A-Z]+)2:\1(\d+)"/g)];
    assert.equal(ranges.length, xml.split('<dataValidation ').length - 1);
    assert.equal(new Set(ranges.map(([, letter]) => letter)).size, ranges.length);
  }
});

test('E-14 同名同日子、不同组的两项需求外工作各是各的，手填的也是', async () => {
  const row = { 工作内容: '公共事务', 开始日期: '2027-03-08', 结束日期: '2027-03-31' }, desk = office();
  const done = desk.load({ 需求外工作: [{ ...row, 组: '开发甲组', 人数: 1 }, { ...row, 组: '测试一组', 人数: 0.5 }] });
  assert.deepEqual([done.counts.需求外工作!.added, says(done)], [2, []]);
  const book = await desk.export(), again = desk.check(book);
  assert.deepEqual([again.changed, says(again), book.sheets.需求外工作!.rows.slice(-2).map(({ cells }) => [cells.group, cells.count])],
    [false, [], [['开发甲组', 1], ['测试一组', 0.5]]]);
});

test('U-03 需求外工作可以只写总人天：平摊到工作日；导出再导入不变；改写人数以后按人数算；和人数、人员不能一起填', async () => {
  const row = { 工作内容: '年度审计', 组: '开发甲组', 总人天: 24, 开始日期: '2027-03-08', 结束日期: '2027-03-19' }, desk = office();
  const seat = () => { const { pd, count, ratio } = named(desk.state.others, '年度审计'); return [pd, count, ratio]; };
  assert.deepEqual([says(desk.load({ 需求外工作: [row] })), seat()], [[], [24, 3, 80]]);
  const book = await desk.export(), line = lineOf(book, '需求外工作', '年度审计');
  const cells = book.sheets.需求外工作!.rows.find(({ cells }) => cells.name === '年度审计')!.cells;
  assert.deepEqual([cells.pd, cells.count, cells.ratio, desk.check(book).changed], [24, null, null, false]);
  assert.match(says(desk.load(set(book, '需求外工作', line, '人数', '2')))[0]!, /改为按人数和每天投入计算，原总人天 24 不再使用/);
  assert.deepEqual(seat(), [undefined, 2, 80]);
  const bad = (more: object) => says(office().check({ 需求外工作: [{ ...row, ...more }] }))[0];
  assert.match(bad({ 组: undefined, 人员: '测试 1' })!, /已填写人员的，请填写每天投入，不要填写总人天/);
  assert.match(bad({ 人数: 2 })!, /总人天不能与人数、每天投入同时填写/);
  assert.match(bad({ 总人天: 0 })!, /总人天须大于 0/);
  assert.match(bad({ 总人天: 2000 })!, /平均每天超过 99 人/);
  assert.match(bad({ 开始日期: '2027-03-06', 结束日期: '2027-03-07' })!, /所选日期内没有工作日/);
});

test('V-13 部件能写测试也须在就绪日前完成：不填是否，导出再导入不变，改成否就取消', async () => {
  const desk = office(), part = () => named(desk.state.components, '云侧服务').testToo;
  desk.load({ 部件: [{ 部件: '云侧服务', 项目: '云服务', 测试也须在就绪日前完成: '是' }] });
  assert.deepEqual([part(), named(desk.state.components, '客户端').testToo], [true, undefined]);
  const book = await desk.export(), line = lineOf(book, '部件', '云侧服务');
  assert.equal(desk.check(book).changed, false);
  desk.load(set(book, '部件', line, '测试也须在就绪日前完成', '否'));
  assert.equal(part(), undefined);
});

test('10.4 问题清单是只有一张表的新工作簿', async () => {
  const workbook = await readWorkbook(await exportIssues([
    { sheet: '需求', row: 12, field: '说明', level: '提醒', message: '没有采用' }, { sheet: '班次', level: '错误', message: '缺少列：班次' },
  ]));
  assert.deepEqual(workbook.worksheets.map(({ name }) => name), ['问题清单']);
  const rows = [1, 2, 3].map((line) => [1, 2, 3, 4, 5].map((index) => workbook.worksheets[0]!.getRow(line).getCell(index).value));
  assert.deepEqual(rows, [
    ['工作表', 'Excel 行', '列', '级别', '问题'], ['需求', 12, '说明', '提醒', '没有采用'], ['班次', null, null, '错误', '缺少列：班次'],
  ]);
});

test('1.2.0 的旧模板认得出来：说清哪几张表换成了什么、请下载新模板，一条都不导入', async () => {
  const book = await openBook(readAsset('demo'));
  const desk = office(), done = desk.check(book, '管理员甲');
  assert.deepEqual(book.old, ['人员', '事务', '请假和借调', '并行占用', '班次参数']);
  assert.deepEqual([done.canConfirm, done.changed, done.after === desk.state, done.rows, done.errors], [false, false, true, [], 5]);
  const said = says(done).join('\n');
  for (const text of ['“事务”表已改为“需求”“交付目标”“任务”三张表', '“班次参数”表已改为“火车”“班次”“班次部件”三张表', '请下载新模板填写，此文件未导入']) {
    assert.ok(said.includes(text), said);
  }
});

test('E-01 拿来的是单据清单：空白的、内容写错的、换了表名的都认得，写明去哪里用；带看板的表的照常读', async () => {
  const of = async (name: string, rows: unknown[][]) => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet(name).addRows(rows);
    return Buffer.from(await workbook.xlsx.writeBuffer());
  };
  const lists = [
    await blankFile(), await of('单据', [['随便写的']]), await of('单据', [['类型（必填）', '编号（必填）'], ['写错了', 'SR-1']]),
    await of('Sheet1', [['名称', ' 编号 ', '类型'], ['扫码登录', 'SR-1', 'SR']]),
  ];
  const wrong = { status: 400, code: 'WRONG_FILE', details: { use: 'source' }, message: /这是单据清单.*请到 需求 → 引入与刷新 中使用$/ };
  for (const bytes of lists) {
    await assert.rejects(openBook(bytes), wrong);
  }
  assert.deepEqual((await openBook(await of('Sheet1', [['姓名', '编号']]))).sheets, {});
  // “需求外工作”也有“类型”和“编号”两列
  const mine = await openBook(await of('需求外工作', [['工作内容', '类型', '编号'], ['线上支持', '', '']]));
  assert.equal(mine.sheets.需求外工作!.rows.length, 1);
});

test('不是看板的 Excel：说没找到表；打不开的抛错', async () => {
  const other: Book = bookOf({});
  assert.deepEqual(says(office().check(other)), ['错误 文件：未找到看板模板中的表。请下载模板填写，不要修改表名和表头']);
  await assert.rejects(openBook(Buffer.from('不是 Excel')));
});

// 检视 R-10：几十 KB 的文件解开能有上百 MB，只看上传大小不够
test('E-01 解开以后过大、合并范围过大的文件不往下读，写明为什么，不说成“打不开”', async () => {
  const zip = await JSZip.loadAsync(readAsset('template')), blank = '<row r="9"><c r="A9"/></row>';
  const [path] = Object.keys(zip.files).filter((name) => /worksheets\/sheet2\.xml$/.test(name)), xml = await zip.file(path!)!.async('string');
  const pack = async (more: string, merge = '') => {
    zip.file(path!, xml.replace('</sheetData>', `${more}</sheetData>${merge}`));
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  };
  const huge = await pack(blank.repeat(Math.ceil(65 * 1024 * 1024 / blank.length)));
  assert.ok(huge.length < 1024 * 1024, `传上来只有 ${huge.length} 字节`);
  await assert.rejects(openBook(huge), { status: 400, message: /^文件过大，解压后超过 64 MB/ });
  const merged = await pack('', '<mergeCells count="1"><mergeCell ref="A1:XFD1048576"/></mergeCells>');
  await assert.rejects(openBook(merged), { status: 400, message: /^合并单元格的范围过大/ });
});

test('两千条需求、三万行安排，校验要多久', { skip: process.env.ACCEPT_PERF !== '1' && '设 ACCEPT_PERF=1 才跑', timeout: 300_000 }, async () => {
  const desk = office(), of = (n: number, make: (i: number) => Line) => Array.from({ length: n }, (_, i) => make(i));
  const team = (i: number) => (['开发', '测试'] as const)[i % 2]!;
  const file: Partial<Record<SheetName, Line[]>> = {
    组: of(40, (i) => ({ 组名: `大组 ${i}`, 类型: team(i) })), 人员: of(400, (i) => ({ 姓名: `成员 ${i}`, 组: `大组 ${i % 40}` })),
    需求: of(2000, (i) => ({ 需求: `要做的第 ${i} 件事`, 'RR 号': `RR-9${i}` })),
    交付目标: of(2000, (i) => ({ 需求: `要做的第 ${i} 件事`, 火车: '火车 A', 期望班次: '5.0', 计划班次: '5.0' })),
    任务: of(30_000, (i) => ({
      需求: `要做的第 ${i % 2000} 件事`, 阶段: team(i % 40), 任务: `活 ${i}`, 负责组: `大组 ${i % 40}`, 人员: `成员 ${i % 400}`,
      '工作量（人天）': 1, '每天投入（%）': 5,
    })),
  };
  const time = async <T>(what: string, run: () => T | Promise<T>): Promise<T> => {
    const from = performance.now(), got = await run();
    console.log(`${what}：${Math.round(performance.now() - from)} ms`);
    return got;
  };
  const done = await time('第一次导入（校验、合并、重算日子）', () => desk.check(file));
  assert.deepEqual([done.errors, done.counts.任务!.added], [0, 30_000]);
  desk.keep(done.after, '开发经理甲');
  const bytes = await time('导出', () => exportBook(desk.state, desk.version));
  const book = await time('打开文件', () => openBook(bytes));
  assert.equal((await time('再校验同一份', () => desk.check(book))).changed, false);
});
