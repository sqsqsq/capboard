// Excel 里的成员关系：同时在几个组、分时段、临时支援、副组长、部分点名。原样导回不变，改坏了只退回那个人。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { openBook } from '../src/io/sheets.ts';
import { list } from '../src/plan/base.ts';
import { headcountOn, homesOn, sharesOn } from '../src/plan/crew.ts';
import type { Person, State } from '../src/plan/types.ts';
import { Desk, lineOf, named, office, says, set, type Line } from './support/excel.ts';

/** 开发 2：甲组 60、乙组 40，4 月起全在乙组。开发 1：全在甲组，3 月中旬支援乙组 50。乙组副组长是开发 2。 */
const CREW: Line[] = [
  { 姓名: '开发 2', 组: '开发甲组', 类型: '长期', '每天投入（%）': 60, 结束日期: '2027-03-31' },
  { 姓名: '开发 2', 组: '开发乙组', 类型: '长期', '每天投入（%）': 40, 结束日期: '2027-03-31' },
  { 姓名: '开发 2', 组: '开发乙组', 类型: '长期', '每天投入（%）': 100, 开始日期: '2027-04-01' },
  { 姓名: '开发 1', 组: '开发乙组', 类型: '临时支援', '每天投入（%）': 50, 开始日期: '2027-03-15', 结束日期: '2027-03-26' },
];
const DAYS = ['2027-03-03', '2027-03-04', '2027-03-15', '2027-03-26', '2027-03-29', '2027-04-01'];
const shares = (s: State, name: string, days = DAYS) => days.map((day) => Object.fromEntries(
  [...sharesOn(named(s.people, name) as Person, day)].filter(([, n]) => n).map(([id, n]) => [s.groups[id]!.name, n]).sort(),
));
function mixed(): Desk {
  const desk = office();
  desk.load({ 组: [{ 组名: '开发乙组', 类型: '开发', 组长: '开发组长甲' }] });
  assert.deepEqual(says(desk.load({ 成员与投入: CREW })), []);
  desk.load({ 组: [{ 组名: '开发乙组', 副组长: '开发 2' }, { 组名: '外协组', 以后的人数: '2027-04-01 起 4.5 人' }] });
  return desk;
}

test('G40 成员与投入：今天以前的归属不动，今天起按表里的；支援到期恢复；副组长和以后的人数一起导入', () => {
  const { state: s } = mixed(), 甲 = '开发甲组', 乙 = '开发乙组';
  assert.deepEqual(shares(s, '开发 2'), [{ [甲]: 100 }, { [甲]: 60, [乙]: 40 }, { [甲]: 60, [乙]: 40 }, { [甲]: 60, [乙]: 40 }, { [甲]: 60, [乙]: 40 }, { [乙]: 100 }]);
  assert.deepEqual(shares(s, '开发 1'), [{ [甲]: 100 }, { [甲]: 100 }, { [甲]: 50, [乙]: 50 }, { [甲]: 50, [乙]: 50 }, { [甲]: 100 }, { [甲]: 100 }]);
  assert.deepEqual(named(s.groups, 乙).deputyIds, [named(s.people, '开发 2').id]);
  assert.deepEqual(['2027-03-31', '2027-04-01'].map((day) => headcountOn(named(s.groups, '外协组'), day)), [3, 4.5]);
});

test('G41 原样导回什么都不变，多组不会被改回一个组；导进一个空的看板，各天各组的投入也一样', async () => {
  const desk = mixed(), task = named(desk.state.tasks, '客户端开发').id;
  desk.edit('管理员甲', (s) => {
    const [one, two] = ['开发 1', '开发 2'].map((name) => named(s.people, name).id);
    // 定了 3 个人、点了两个，一个投入 60%
    Object.assign(s.tasks[task]!, { people: [one, two], count: 3, ratio: 100, ratios: { [two!]: 60 } });
  });
  const book = await desk.export(), again = desk.check(book), row = lineOf(book, '任务', '客户端开发');
  assert.deepEqual([says(again), again.changed], [[], false]);
  const cells = book.sheets.任务!.rows.find(({ line }) => line === row)!.cells;
  assert.deepEqual([cells.people, cells.count], ['开发 1、开发 2（60%）', 3]);
  assert.deepEqual(book.sheets.人员!.rows.map(({ cells: one }) => [one.name, one.group]).find(([name]) => name === '开发 2'), ['开发 2', '开发甲组、开发乙组']);
  assert.equal(book.sheets.成员与投入!.rows.length, 5, '两个人：长期 3 段，加上开发 1 的甲组和支援');
  const other = new Desk(), done = other.load(book, null);
  assert.deepEqual(says(done).filter((text) => !/负载超限/.test(text)), []);
  for (const name of ['开发 1', '开发 2']) assert.deepEqual(shares(other.state, name, DAYS.slice(1)), shares(desk.state, name, DAYS.slice(1)), name);
  const got = named(other.state.tasks, '客户端开发');
  assert.deepEqual([got.people.length, got.count, Object.values(got.ratios ?? {})], [2, 3, [60]]);
  assert.deepEqual([named(other.state.groups, '开发乙组').deputyIds?.length, headcountOn(named(other.state.groups, '外协组'), '2027-04-01')], [1, 4.5]);
});

test('G42 在几个组的人，人员表里改“组”不采用，写明去哪里改，别的格照常；每天最多投入调到不够分的不采用', async () => {
  const desk = mixed(), book = await desk.export(), line = lineOf(book, '人员', '开发 2');
  const moved = desk.check(set(set(structuredClone(book), '人员', line, '组', '外协组'), '人员', line, '最后在职日', '2027-06-30'));
  assert.deepEqual(says(moved), [`提醒 人员${line} 组：在几个组、只投入一部分或分时段的，请在“成员与投入”表中调整，“组”未采用`]);
  assert.deepEqual([shares(moved.after, '开发 2'), named(moved.after.people, '开发 2').leaveOn], [shares(desk.state, '开发 2'), '2027-06-30']);
  const less = desk.check(set(structuredClone(book), '人员', line, '每天最多投入（%）', 80));
  assert.deepEqual([less.changed, says(less).length], [false, 1]);
  assert.match(says(less)[0]!, /^错误 人员\d+ 每天最多投入（%）：3 月 4 日～3 月 31 日各组合计 100%，超出每天最多投入 80%/);
});

test('G42 一个人的几行合起来超了，只退回这个人的，别人的照常；调低一组、调高另一组可以一起改', async () => {
  const desk = mixed(), book = await desk.export(), rows = book.sheets.成员与投入!.rows;
  const at = (group: string, n: number) => rows.find(({ cells }) => cells.person === '开发 2' && cells.group === group && cells.ratio === n)!.line;
  const over = structuredClone(book);
  set(over, '成员与投入', at('开发乙组', 40), '每天投入（%）', 70);
  set(over, '人员', lineOf(over, '人员', '测试 1'), '每天最多投入（%）', 80);
  const bad = desk.check(over);
  assert.match(says(bad)[0]!, /^错误 成员与投入\d+ 每天投入（%）：开发 2 的安排未采用：3 月 4 日～3 月 31 日各组合计 130%/);
  assert.deepEqual([shares(bad.after, '开发 2'), named(bad.after.people, '测试 1').max, bad.counts.成员与投入!.skipped], [shares(desk.state, '开发 2'), 80, 1]);
  const both = structuredClone(book);
  set(both, '成员与投入', at('开发乙组', 40), '每天投入（%）', 70);
  set(both, '成员与投入', at('开发甲组', 60), '每天投入（%）', 30);
  const done = desk.check(both);
  assert.deepEqual([says(done), shares(done.after, '开发 2').slice(1, 3)], [[], [{ 开发甲组: 30, 开发乙组: 70 }, { 开发甲组: 30, 开发乙组: 70 }]]);
});

test('G42 已开始的只能从今天起改：开始日期不能动，结束日期最早到昨天；调低上游的投入，已答应的支援没了来源就不采用', async () => {
  const desk = mixed(), row = { 姓名: '开发 1', 组: '开发甲组', 类型: '长期', '每天投入（%）': 100 };
  assert.match(says(desk.check({ 成员与投入: [{ ...row, 开始日期: '2027-02-01' }] }))[0]!, /已开始，不能修改开始日期/);
  assert.match(says(desk.check({ 成员与投入: [{ ...row, 结束日期: '2027-03-01' }] }))[0]!, /已开始，结束日期最早可填写 3 月 3 日/);
  const low = desk.check({ 成员与投入: [{ 姓名: '开发 1', 组: '开发甲组', 类型: '长期', '每天投入（%）': 20 }] });
  assert.deepEqual([low.changed, says(low).length], [false, 1]);
  assert.match(says(low)[0]!, /还要从开发甲组调出，支援开发乙组 50%，保存后来源不足/);
  // 离开一个组：写结束日期。不再是副组长，今天以前的归属还在
  desk.edit('管理员甲', (s) => { s.today = '2027-03-08'; });
  const book = await desk.export(), line = book.sheets.成员与投入!.rows.find(({ cells }) => cells.group === '开发乙组' && cells.ratio === 40)!.line;
  const out = desk.check(set(set(book, '成员与投入', line, '结束日期', '2027-03-07'), '成员与投入', line + 1, '开始日期', '2027-05-06')).after;
  const at = ['2027-03-05', '2027-03-08', '2027-05-06'].map((day) => homesOn(named(out.people, '开发 2'), day).map((id) => out.groups[id]!.name));
  assert.deepEqual(at, [['开发甲组', '开发乙组'], ['开发甲组'], ['开发乙组']]);
  assert.equal(named(out.groups, '开发乙组').deputyIds?.length, 1, '5 月还回来，职务先留着');
});

test('G42 临时支援：能缩短、能改投入，今天以前的不动；借调落实到人的只能在看板里改', async () => {
  const desk = mixed(), { id } = desk.person('开发 1'), book = await desk.export();
  const line = book.sheets.成员与投入!.rows.find(({ cells }) => cells.kind === '临时支援')!.line;
  const cut = desk.check(set(structuredClone(book), '成员与投入', line, '结束日期', '2027-03-17'));
  assert.deepEqual([says(cut), cut.after.people[id]!.temps!.map(({ from, to, ratio }) => [from, to, ratio])], [[], [['2027-03-15', '2027-03-17', 50]]]);
  const more = desk.check(set(set(structuredClone(book), '成员与投入', line, '每天投入（%）', 80), '成员与投入', line, '从哪些组调出', '开发甲组（80%）'));
  assert.deepEqual([says(more), shares(more.after, '开发 1', ['2027-03-15'])], [[], [{ 开发甲组: 20, 开发乙组: 80 }]]);
  desk.edit('管理员甲', (s) => { s.people[id]!.temps![0]!.loanId = 'L1'; });
  const locked = desk.check(set(await desk.export(), '成员与投入', line, '结束日期', '2027-03-17'));
  assert.deepEqual([locked.changed, says(locked)], [false, [`提醒 成员与投入${line} 结束日期：这段支援属于组间借调，“结束日期”未采用。请在看板中调整`]]);
});

test('H14 有转交安排时整板导出再导入：转交单、后续返修归谁都原样留着；只改别的一格也不动它', async () => {
  const desk = mixed(), task = (s: State) => list(s.tasks).find((t) => t.phase === '开发' && t.groupId)!;
  desk.edit('管理员甲', (s) => {
    const k = task(s), to = named(s.groups, '开发乙组').id;
    s.hands = { H1: { id: 'H1', fromId: k.groupId!, toId: to, day: '2027-04-01', reason: '', on: s.today, by: null, items: [{ taskId: k.id, state: '待生效', left: 2, took: { on: s.today, by: null, left: 2 } }] } };
    k.fixGroupId = to;
  });
  const was = structuredClone([desk.state.hands, task(desk.state).fixGroupId]), book = await desk.export(), same = desk.check(structuredClone(book));
  assert.deepEqual([same.changed, says(same)], [false, []]);
  const line = book.sheets.成员与投入!.rows.find(({ cells }) => cells.kind === '临时支援')!.line, one = desk.check(set(book, '成员与投入', line, '结束日期', '2027-03-17'));
  assert.deepEqual([one.changed, one.after.hands, task(one.after).fixGroupId], [true, ...was]);
});

test('G43 同时在几个组的人：派活要写负责组，需求外工作要写占哪个组；支援期间也能派到支援的组', () => {
  const desk = mixed(), task = { 需求: '扫码登录', 阶段: '开发', 任务: '服务端开发', '工作量（人天）': 2 };
  assert.match(says(desk.check({ 任务: [{ ...task, 人员: '开发 2' }] }))[0]!, /开发 2 同时在开发甲组、开发乙组，请填写负责组/);
  assert.deepEqual(says(desk.check({ 任务: [{ ...task, 人员: '开发 1、开发 2（40%）', 负责组: '开发乙组' }] })).filter((text) => text.startsWith('错误')), []);
  assert.match(says(desk.check({ 任务: [{ ...task, 人员: '开发 1、开发 2', 人数: 1, 负责组: '开发乙组' }] }))[0]!, /已填写 2 人，人数不能比这少/);
  const work = { 工作内容: '值班', 人员: '开发 2', '每天投入（%）': 20, 开始日期: '2027-03-08', 结束日期: '2027-03-12' };
  assert.match(says(desk.check({ 需求外工作: [work] }))[0]!, /开发 2 同时在开发甲组、开发乙组，请填写占用哪个组的投入/);
  const { after } = desk.check({ 需求外工作: [{ ...work, 组: '开发乙组' }] });
  assert.equal(list(after.others).find(({ name }) => name === '值班')!.groupId, named(after.groups, '开发乙组').id);
});

test('G44 权限和网页一样：开发组长只能改自己带的组，不能把别的组的人调来、不能换正组长', () => {
  const desk = mixed(), as = (file: Parameters<Desk['check']>[0]) => desk.check(file, '开发组长甲');
  const own = as({ 成员与投入: [{ 姓名: '开发 1', 组: '开发甲组', 类型: '长期', '每天投入（%）': 60 }] });
  assert.deepEqual([says(own), own.changed], [[], true]);
  for (const [file, text] of [
    [{ 成员与投入: [{ 姓名: '测试 1', 组: '测试一组', 类型: '长期', '每天投入（%）': 60 }] }, /测试一组的成员由该组组长或开发经理调整/],
    [{ 人员: [{ 姓名: '测试 1', '每天最多投入（%）': 60 }] }, /测试 1 的资料由所在组的组长或开发经理维护，未采用/],
    [{ 人员: [{ 姓名: '测试 1', 组: '外协组' }] }, /跨组调整由开发经理或管理员办理，未采用/],
    [{ 组: [{ 组名: '开发甲组', 组长: '开发 1' }] }, /更换正组长由开发经理或管理员办理，未采用/],
    [{ 组: [{ 组名: '测试一组', 副组长: '测试 1' }] }, /测试一组的信息由该组正组长、开发经理或管理员调整，未采用/],
    [{ 请假: [{ 姓名: '测试 1', 开始日期: '2027-03-08', 结束日期: '2027-03-09' }] }, /测试 1 的安排由所在组的组长或开发经理办理/],
    [{ 需求外工作: [{ 工作内容: '值班', 组: '测试一组', 开始日期: '2027-03-08', 结束日期: '2027-03-09' }] }, /测试一组的安排由该组组长或开发经理办理/],
  ] as const) {
    const done = as(file as Parameters<Desk['check']>[0]);
    assert.deepEqual([done.changed, says(done).length], [false, 1], JSON.stringify([file, says(done)]));
    assert.match(says(done)[0]!, text);
  }
});

test('G45 2.2.0 以前的表头和叫法照样认：进组日、离组日、预留', async () => {
  const workbook = new ExcelJS.Workbook(), desk = office();
  workbook.addWorksheet('人员').addRows([['姓名', '进组日', '离组日'], ['开发 2', '2027-01-04', '2027-06-30']]);
  workbook.addWorksheet('需求外工作').addRows([['工作内容', '类型', '组', '开始日期', '结束日期'], ['留着', '预留', '开发甲组', '2027-03-08', '2027-03-12']]);
  const done = desk.load(await openBook(Buffer.from(await workbook.xlsx.writeBuffer())));
  assert.deepEqual(says(done), []);
  assert.deepEqual([desk.person('开发 2').joinOn, desk.person('开发 2').leaveOn, named(desk.state.others, '留着').kind], ['2027-01-04', '2027-06-30', '预留']);
});

test('G46 组长和副组长各认各的：一格写错只退那一格；正副对调一次导完；总人数和网页一样最多 999', () => {
  const desk = mixed(), id = (name: string) => named(desk.state.people, name).id, heads = () => { const g = named(desk.state.groups, '开发乙组'); return [g.leadId, g.deputyIds ?? []]; };
  assert.match(says(desk.load({ 组: [{ 组名: '开发乙组', 组长: '开发 1', 副组长: '没有这个人' }] })).join('\n'), /副组长未采用/);
  assert.deepEqual(heads(), [id('开发 1'), [id('开发 2')]]);
  assert.match(says(desk.load({ 组: [{ 组名: '开发乙组', 组长: '没有这个人', 副组长: '开发组长甲' }] })).join('\n'), /组长未采用/);
  assert.deepEqual(heads(), [id('开发 1'), [id('开发组长甲')]]);
  const swap = { 组: [{ 组名: '开发乙组', 组长: '开发组长甲', 副组长: '开发 1' }] };
  desk.load(swap, '开发经理甲', { take: desk.check(swap).issues.flatMap((one) => one.take ?? []) });
  assert.deepEqual(heads(), [id('开发组长甲'), [id('开发 1')]]);
  assert.match(says(desk.load({ 组: [{ 组名: '外协组', 总人数: 1000 }] })).join('\n'), /总人数不能超过 999/);
});

test('V09 写了已合并掉的版本号，按合并后的那个算，并提醒', () => {
  const desk = mixed();
  desk.load({ 部件: [{ 部件: '消息服务', 版本号: 'V3.1、V3.2' }] });
  const [old, kept] = ['V3.1', 'V3.2'].map((no) => list(desk.state.versions).find((one) => one.no === no)!);
  desk.edit('管理员甲', (s) => { s.versions[old.id].into = kept.id; });
  const got = desk.load({ 部件: [{ 部件: '消息服务', 版本号: 'V3.1、V3.9' }] });
  assert.match(says(got).join('\n'), /“V3.1”已合并到“V3.2”/);
});
