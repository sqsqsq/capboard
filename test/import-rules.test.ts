// Excel 导入：填的对不对、能不能新增。旧文件和锁定在 import-stale，模板和导出在 import-files。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcFresh } from '../src/plan/calc.ts';
import { list } from '../src/plan/base.ts';
import { sayer } from '../src/plan/say.ts';
import { brief } from '../src/io/import.ts';
import type { State } from '../src/plan/types.ts';
import { Desk, named, none, OFFICE, office, says, type Line, type Sheets } from './support/excel.ts';
import { TODAY } from './support/server.ts';

const PEOPLE = OFFICE.人员 as readonly Line[];

test('E-01 空库只校验：每张表新增几条说得清，没有错误，原来那份数据不动', () => {
  const desk = new Desk(), before = structuredClone(desk.state), seen = desk.check(OFFICE, null);
  assert.deepEqual(says(seen), []);
  assert.deepEqual([seen.ok, seen.changed, seen.canConfirm], [true, true, true]);
  for (const [sheet, lines] of Object.entries(OFFICE)) {
    assert.deepEqual(seen.counts[sheet as keyof typeof OFFICE], { ...none, added: lines.length, unchanged: 0 }, sheet);
  }
  assert.deepEqual(desk.state, before);
});

test('E-02 空库首次导入：人进了组，日子排得出来，已经开工的今天就占人', () => {
  const { state: s } = office(), c = calcFresh(s), task = named(s.tasks, '客户端开发'), check = named(s.tasks, '扫码测试');
  assert.equal(named(s.people, '开发 1').groupId, named(s.groups, '开发甲组').id);
  assert.deepEqual(named(s.people, '测试 1').roles, ['测试'], '没写角色的按组给');
  assert.equal(named(s.groups, '开发甲组').leadId, named(s.people, '开发组长甲').id);
  assert.deepEqual([task.state, task.plan, task.reply?.how], ['等开始', { start: '2027-03-04', end: '2027-03-10' }, '接']);
  assert.deepEqual([check.state, check.after], ['等分配', [task.id]], '测试接在开发后面');
  // 不随火车的那条已经开工：今天起还剩 2 人天，3 月 4 日、5 日占满
  const busy = (day: string) => c.pday(named(s.people, '开发 2').id, day).used;
  assert.deepEqual(['2027-03-03', '2027-03-04', '2027-03-05', '2027-03-08'].map(busy), [100, 100, 100, 0]);
  const target = list(s.targets)[0]!, shift = list(s.shifts).find(({ no }) => no === '3.0')!;
  assert.deepEqual([target.plan, target.firstPlan?.release, target.agreedOn], [shift.id, '2027-03-25', '2027-03-04']);
});

test('E-03 / L1 同一份手填的文件再导一次：每张表都是不变，没有写入', () => {
  const desk = office(), again = desk.check(OFFICE);
  assert.equal(again.changed, false);
  assert.equal(again.after, desk.state);
  for (const [sheet, lines] of Object.entries(OFFICE)) {
    assert.deepEqual(again.counts[sheet as keyof typeof OFFICE], { ...none, unchanged: lines.length }, sheet);
  }
  assert.deepEqual([again.rows, says(again), again.logs, again.notices], [[], [], [], []]);
});

test('E-06 / E-07 / E-11 示例行不算；重复的都不采用，不替人挑；名字相近的照常新增，提醒一句', () => {
  const done = office().load({ 需求: [
    { 需求: '改版首页' }, { 需求: '改版首页' }, { 需求: '扫码登录（二期）' }, { 需求: '完全另一回事' },
  ] });
  assert.deepEqual(done.counts.需求, { added: 2, updated: 0, unchanged: 0, skipped: 2 });
  assert.deepEqual(says(done), [
    '错误 需求2：与第 3 行指向同一条记录，均未采用。请只保留一行',
    '错误 需求3：与第 2 行指向同一条记录，均未采用。请只保留一行',
    '提醒 需求4 需求：与已有需求“扫码登录”名称相近，请确认是否为同一条',
  ]);
});

test('E-06 别的表重复也一样：同名没工号、同一个工号、同一班、同一天的请假、同一个编号', () => {
  const desk = office(), id = named(desk.state.demands, '扫码登录').id;
  const twice = (sheets: Sheets, count = 2) => {
    const done = desk.check(sheets), [name] = Object.keys(sheets) as (keyof Sheets)[];
    assert.deepEqual([done.changed, done.counts[name]?.skipped, done.errors], [false, count, count], JSON.stringify(says(done)));
  };
  twice({ 人员: [{ 姓名: '新人甲', 角色: '开发' }, { 姓名: '新人甲', 角色: '测试' }] });
  twice({ 人员: [{ 姓名: '新人甲', 角色: '开发', 工号: 'E900' }, { 姓名: '新人乙', 角色: '测试', 工号: 'E900' }] });
  twice({ 班次: [1, 2].map(() => ({ 火车: '火车 A', 班次: '6.0', 发布日: '2027-06-25' })) });
  twice({ 请假: ['2027-06-02', '2027-06-03'].map((to) => ({ 姓名: '开发 2', 开始日期: '2027-06-01', 结束日期: to })) });
  twice({ 需求外工作: [1, 2].map(() => ({ 工作内容: '培训', 人员: '开发 2', 开始日期: '2027-06-01', 结束日期: '2027-06-02' })) });
  twice({ 需求: [{ 需求: '扫码登录', 编号: id, 说明: '甲' }, { 需求: '扫码登录', 编号: id, 说明: '乙' }] });
});

test('E-06 库里本来就有两条同名的：只写名字的报错，请写编号，不取第一条', () => {
  const desk = office(), { id } = named(desk.state.demands, '整理值班排表');
  desk.edit('管理员甲', (s) => { s.demands[id]!.name = '扫码登录'; });
  const both = desk.check({ 交付目标: [{ 需求: '扫码登录', 交付内容: '网页端' }], 需求: [{ 需求: '扫码登录', 说明: '改' }] });
  assert.equal(both.changed, false);
  assert.equal(both.errors, 2);
  for (const { message } of both.issues) assert.match(message, /^有 2 个同名的需求“扫码登录”，请写成“扫码登录（D\d+）”，注明编号$/);
  assert.equal(desk.check({ 交付目标: [{ 需求: `扫码登录（${id}）`, 交付内容: '网页端' }] }).counts.交付目标?.added, 1);
});

test('E-08 日期写得不对：写清怎么改，只退这一行', () => {
  const done = office().load({
    请假: [
      { 姓名: '开发 2', 开始日期: '2027.1.4', 结束日期: '2027-03-09' },
      { 姓名: '开发 2', 开始日期: '2027-03-10', 结束日期: new Date('2027-03-11T00:00:00Z') },
    ],
    任务: [{ 需求: '扫码登录', 阶段: '开发', 任务: '补测', 实际开始日: '2027-02-30' }],
  });
  assert.deepEqual(says(done), [
    '错误 请假2 开始日期：开始日期不是日期。请写成 2027-01-04', '错误 任务2 实际开始日：实际开始日不是日期。请写成 2027-01-04',
  ]);
  assert.deepEqual([done.counts.请假, done.counts.任务], [
    { added: 1, updated: 0, unchanged: 0, skipped: 1 }, { ...none, unchanged: 0, skipped: 1 },
  ]);
});

test('E-08 一行错几处就报几处，不用改一处再传一次；这一行只算一次没采用', () => {
  const done = office().check({ 需求: [
    { 需求: '甲', 类型: '别的', 提出日期: '2 月', 紧急程度: '很急' }, { 类型: '别的', 提出日期: '2 月' },
    { 需求: '扫码登录', 类型: '别的', 提出日期: '2 月' },
  ] });
  assert.deepEqual(done.issues.map(({ row, field }) => [row, field]), [
    [2, '类型'], [2, '提出日期'], [2, '紧急程度'], [3, '需求'], [3, '类型'], [3, '提出日期'], [4, '类型'], [4, '提出日期'],
  ]);
  assert.deepEqual([done.changed, done.counts.需求!.skipped], [false, 3]);
});

test('E-09 几个人用错了分隔符：写出原来写的是什么，请用“、”隔开', () => {
  const desk = office();
  for (const mark of [',', '，', ';', '；', ' ']) {
    const text = `开发 1${mark}开发 2`, wrong = [
      desk.check({ 任务: [{ 需求: '扫码登录', 阶段: '开发', 任务: '联调', '工作量（人天）': 1, 人员: text }] }),
      desk.check({ 火车: [{ 火车: '火车 B', 管理人: text, 发布周期: '每周五' }] }),
    ];
    for (const { errors, changed, issues } of wrong) {
      assert.deepEqual([errors, changed, issues[0]!.message], [1, false, `未找到人员“${text}”；多个人请用“、”隔开`]);
    }
  }
});

test('E-10 班次号、版本号被 Excel 变成数字：报错，不能当成 27.1 那一班', () => {
  const desk = office();
  desk.load({ 班次: [{ 火车: '火车 A', 班次: '27.1', 发布日: '2027-06-25' }] });
  const done = desk.check({
    班次: [{ 火车: '火车 A', 班次: 27.1, 发布日: '2027-07-23' }],
    班次部件: [{ 火车: '火车 A', 班次: '4.0', 部件: '客户端', 版本号: 5.1 }],
    交付目标: [{ 需求: '扫码登录', 火车: '火车 A', 计划班次: 27.1 }],
    人员: [{ 姓名: '开发 2', 工号: 12 }],
  });
  assert.equal(done.changed, false);
  assert.deepEqual(done.issues.map(({ sheet, field }) => [sheet, field]), [['人员', '工号'], ['班次', '班次'], ['班次部件', '版本号'], ['交付目标', '计划班次']]);
  for (const { sheet, message } of done.issues) {
    assert.match(message, sheet === '人员' ? /开头的 0 可能已丢失.*设为文本格式后重新填写/ : /可能被 Excel 转为数字（例如 27\.10 变为 27\.1）.*设为文本格式后重新填写/);
  }
});

test('E-12 少了必填的列，整张表不导入，别的表照常；少了选填的列照常；不认识的列说一声', async () => {
  const desk = office(), book = await desk.export();
  const drop = (sheet: '需求' | '任务', head: string, to?: string) => {
    const { heads, rows } = book.sheets[sheet]!, key = head === '需求' ? 'name' : head === '说明' ? 'desc' : 'people';
    heads.splice(heads.indexOf(head), 1, ...to ? [to] : []);
    for (const { cells } of rows) delete cells[key];
  };
  drop('需求', '说明');
  drop('任务', '人员', '人名');
  assert.deepEqual(says(desk.check(book)), ['提醒 任务：以下列无法识别，未读取：人名。请按模板填写表头']);
  drop('需求', '需求');
  book.sheets.请假!.rows[0]!.cells.to = '2027-04-15';
  const done = desk.load(book);
  assert.equal(says(done)[0], '错误 需求：缺少列：需求。这张表未导入，请下载新模板重新填写');
  assert.deepEqual([done.counts.需求, done.counts.请假?.updated], [{ ...none, unchanged: 0, skipped: 2, unread: true }, 1]);
  assert.equal(named(desk.state.demands, '扫码登录').desc, '支持扫码登录电脑端');
});

test('E-20 空着的格子当没填：不清掉库里的，也不报缺', () => {
  const desk = office(), before = desk.state;
  const done = desk.load({
    需求: [{ 需求: '扫码登录', 紧急程度: '技术改进' }],
    任务: [{ 需求: '扫码登录', 阶段: '开发', 任务: '客户端开发', '工作量（人天）': 6 }],
  });
  assert.deepEqual([done.errors, done.rows.map(({ fields }) => fields.map(({ field, from, to }) => [field, from, to]))],
    [0, [[['紧急程度', null, '技术改进']], [['工作量（人天）', 5, 6]]]]);
  assert.deepEqual(named(desk.state.demands, '扫码登录'), { ...named(before.demands, '扫码登录'), urgent: '技术改进' });
  const [was, now] = [before, desk.state].map((s) => named(s.tasks, '客户端开发'));
  assert.deepEqual([now!.people, now!.arNos, now!.serves], [was!.people, was!.arNos, was!.serves]);
  assert.deepEqual([now!.pd, now!.plan?.end], [6, '2027-03-11']);
});

test('E-24 手填的改了开始日期是新的一条，提醒日期重叠；写了编号的就是改原来那条', async () => {
  const desk = office();
  const add = desk.check({
    请假: [{ 姓名: '开发 1', 开始日期: '2027-04-13', 结束日期: '2027-04-15' }],
    需求外工作: [{ 工作内容: '线上支持', 人员: '测试 1', '每天投入（%）': 50, 开始日期: '2027-03-09', 结束日期: '2027-03-12' }],
  });
  assert.deepEqual([add.counts.请假?.added, add.counts.需求外工作?.added], [1, 1]);
  assert.deepEqual(add.issues.map(({ level, field }) => `${level} ${field}`), ['提醒 开始日期', '提醒 开始日期']);
  assert.match(add.issues[0]!.message, /^与已有的一条（4 月 12 日～4 月 14 日）日期重叠/);
  assert.match(add.issues[1]!.message, /^与已有的一条（3 月 8 日～3 月 12 日）日期重叠/);
  const book = await desk.export();
  book.sheets.请假!.rows[0]!.cells.from = '2027-04-13';
  book.sheets.需求外工作!.rows[0]!.cells.from = '2027-03-09';
  const edit = desk.check(book);
  assert.deepEqual([edit.counts.请假, edit.counts.需求外工作, says(edit)], [
    { ...none, updated: 1, unchanged: 0 }, { ...none, updated: 1, unchanged: 1 }, [],
  ]);
});

test('E-25 / E-26 录正在做的老工作：开工的今天就占人；没写剩余的只退这一行', () => {
  const desk = office(), used = (day: string) => calcFresh(desk.state).pday(desk.person('开发 1').id, day).used;
  desk.edit('管理员甲', (s) => { for (const one of list(s.tasks)) if (one.name === '客户端开发') one.startOn = '2027-03-10'; });
  assert.equal(used('2027-03-04'), 0);
  const done = desk.load({
    需求: [{ 需求: '旧事务一', 类型: '临时事务', 不随火车: '是' }, { 需求: '旧事务二', 类型: '临时事务', 不随火车: '是' }],
    任务: [
      { 需求: '旧事务一', 阶段: '开发', 任务: '开发一', 人员: '开发 1', 实际开始日: '2027-03-04', '剩余工作量（人天）': 2 },
      { 需求: '旧事务一', 阶段: '测试', 任务: '测试一', 人员: '测试 1', '工作量（人天）': 1 },
      { 需求: '旧事务二', 阶段: '测试', 任务: '测试二', '工作量（人天）': 2 },
      { 需求: '旧事务二', 阶段: '开发', 任务: '开发二', 人员: '开发 2', '工作量（人天）': 2, 实际开始日: '2027-02-22' },
    ],
  });
  assert.deepEqual(done.counts.任务, { added: 3, updated: 0, unchanged: 0, skipped: 1 });
  assert.deepEqual(says(done), [
    '提醒 任务2 剩余更新日期：未填写剩余更新日期，按今日计算',
    '提醒 任务3 人员：测试 1 在 3 月 8 日负载超限：每天 150%，上限 100%',
    '错误 任务5 剩余工作量（人天）：已开始的任务须填写剩余工作量；已完成的任务不必填写这一行',
  ]);
  const { tasks } = desk.state, [dev, check, later] = ['开发一', '测试一', '测试二'].map((name) => named(tasks, name));
  assert.deepEqual([dev!.state, dev!.plan], ['进行中', { start: '2027-03-04', end: '2027-03-05' }]);
  assert.deepEqual(check!.plan, { start: '2027-03-08', end: '2027-03-08' });
  assert.deepEqual([later!.state, later!.groupId, later!.people], ['等分配', null, []]);
  assert.deepEqual([used('2027-03-04'), used('2027-03-05'), used('2027-03-08')], [100, 100, 0]);
});

test('E-16 新加的任务，剩余更新日期、实际开始日晚于今天的不采用', () => {
  const row = { 需求: '扫码登录', 阶段: '开发', 人员: '开发 2', '工作量（人天）': 3, '剩余工作量（人天）': 2 };
  const done = office().check({ 任务: [
    { ...row, 任务: '甲', 实际开始日: '2027-03-03', 剩余更新日期: '2027-03-08' }, { ...row, 任务: '乙', 实际开始日: '2027-03-08' },
  ] });
  assert.equal(done.changed, false);
  assert.deepEqual(says(done), [
    '错误 任务2 剩余更新日期：剩余更新日期须在实际开始日和今日之间', '错误 任务3 实际开始日：实际开始日不能晚于今日',
  ]);
});

test('E-30 / D-157 组名照表里写的，只建一个；没有这个组、组和角色都空着的只退这一行；不认识的角色跳过', () => {
  const desk = new Desk(), teams = [['开发甲组', '开发'], ['SE 组', 'SE'], ['测试二组', '测试'], ['乙组', '开发'], ['测试', '测试']] as const;
  const 组 = teams.map(([组名, 类型]) => ({ 组名, 类型 }));
  const done = desk.load({ 组, 人员: [
    ['甲', '开发甲组'], ['乙', 'SE 组', 'SE、SE 组长、未知角色'], ['丙', '测试二组'], ['丁', '乙组'], ['戊', '测试'], ['己', '开发甲组'],
    ['管理员甲', '不分组', '管理员'], ['庚', '开发乙组'], ['辛', null],
  ].map(([name, group, roles]) => ({ 姓名: name!, 组: group!, ...roles ? { 角色: roles } : {} })) }, null);
  assert.deepEqual(list(desk.state.groups).map(({ name }) => name), 组.map(({ 组名 }) => 组名));
  const { people, groups } = desk.state;
  assert.deepEqual(list(people).map(({ name, groupId, roles, max }) => [name, groups[groupId!]?.name, roles.join('、'), max]), [
    ['甲', '开发甲组', '开发', 100], ['乙', 'SE 组', 'SE、SE 组长', 100], ['丙', '测试二组', '测试', 100], ['丁', '乙组', '开发', 100],
    ['戊', '测试', '测试', 100], ['己', '开发甲组', '开发', 100], ['管理员甲', undefined, '管理员', 100],
  ]);
  assert.deepEqual(says(done), [
    '提醒 人员3 角色：角色“未知角色”无法识别，未采用',
    '错误 人员9 组：未找到组“开发乙组”。请先在“组”表中填写，或改为已有的组',
    '错误 人员10 角色：未加入组的人员须填写角色；已加入组的可不填写，按组的类型确定',
  ]);
});

test('E-27 导入以后没有管理员：整批不能导入；网页上仅剩的管理员也不能被文件改掉', () => {
  const empty = new Desk(), without = empty.check({ 组: OFFICE.组, 人员: PEOPLE.slice(1) }, null);
  assert.deepEqual([without.canConfirm, without.changed, without.after === empty.state], [false, false, true]);
  assert.match(says(without).at(-1)!, /^错误 人员 角色：文件中须有管理员（5 级）/);
  const alone = empty.check({ 人员: [{ 姓名: '产品甲', 角色: '产品' }] }, null);
  assert.match(says(alone)[0]!, /文件中须有管理员（5 级），以及开发经理或开发组长（4 级）/);
  // 5 级的人也能办 4 级的事
  assert.equal(empty.check({ 人员: PEOPLE.slice(0, 1) }, null).canConfirm, true);
  const desk = office();
  assert.equal(desk.check({ 人员: [{ 姓名: '管理员甲', 角色: '产品' }] }, '管理员甲').canConfirm, false);
  assert.equal(desk.check({ 人员: [{ 姓名: '管理员甲', 在名单中: '否' }] }, '管理员甲').canConfirm, false);
  // 统一账号模式管理员由配置给，不查
  const rules = { admins: ['E001'], approveFromLevel: 3 } as const;
  assert.equal(empty.check({ 人员: PEOPLE.slice(1, 3) }, null, { rules, level: 5 }).canConfirm, true);
});

test('E-19 空库第一次导入必须有人员表', () => {
  const done = new Desk().check({ 组: [{ 组名: '开发甲组', 类型: '开发' }] }, null);
  assert.deepEqual([done.canConfirm, done.changed, says(done)], [false, false, ['错误 人员：看板中暂无人员，首次导入须包含“人员”表']]);
});

test('E-28 / H-24 姓名、工号都不能重：手填的同名不同工号报错；补工号编号不变；按工号认出来的改名提醒一句', async () => {
  const desk = office(), { id } = desk.person('开发 2');
  const other = desk.check({ 人员: [{ 姓名: '开发 1', 工号: 'E999' }] });
  assert.deepEqual([other.changed, other.issues[0]!.level, other.issues[0]!.message],
    [false, '错误', '名单中已有同名人员“开发 1”，涉及的行均未采用。请在姓名中加以区分']);
  const book = await desk.export(), row = book.sheets.人员!.rows.find(({ cells }) => cells.name === '开发 2')!;
  row.cells.empNo = 'V001';
  const done = desk.load(book);
  assert.deepEqual([done.errors, done.counts.人员], [0, { ...none, updated: 1, unchanged: 8 }]);
  assert.deepEqual(done.rows[0]!.fields, [{ field: '工号', from: null, to: 'V001' }]);
  assert.deepEqual([desk.person('开发 2').id, desk.person('开发 2').empNo], [id, 'V001']);
  assert.deepEqual(desk.check(book).changed, false);
  const renamed = desk.load({ 人员: [{ 姓名: '开发 2 新名字', 工号: 'V001' }] });
  assert.deepEqual([renamed.counts.人员?.updated, desk.state.people[id]!.name], [1, '开发 2 新名字']);
  assert.match(says(renamed)[0]!, /^提醒 人员2 姓名：工号 V001 在名单中对应开发 2，导入后姓名将改为开发 2 新名字/);
});

test('H-25 一个工号只属于一个人：两行补同一个、和别人的撞上的都不采用；两行互换照常', async () => {
  const desk = office(), clash = desk.check({ 人员: [
    { 姓名: '开发 2', 工号: 'E777' }, { 姓名: '测试 1', 工号: 'E777' }, { 姓名: '新人甲', 工号: 'E002', 角色: '开发' },
  ] });
  assert.equal(clash.counts.人员?.skipped, 2);
  assert.deepEqual(clash.issues.filter(({ field }) => field === '工号').map(({ row, message }) => [row, message]),
    [2, 3].map((row) => [row, '导入后工号 E777 会重复，涉及的行均未采用']));
  const book = await desk.export(), at = (name: string) => book.sheets.人员!.rows.find(({ cells }) => cells.name === name)!.cells;
  [at('开发 1').empNo, at('开发经理甲').empNo] = [at('开发经理甲').empNo!, at('开发 1').empNo!];
  desk.load(book, '管理员甲');
  assert.deepEqual([desk.person('开发 1').empNo, desk.person('开发经理甲').empNo], ['E002', 'E011']);
});

test('F-07 / H-25 旧工号给了新人：是新的一个人，不接上原来那位', () => {
  const desk = office(), { id } = desk.person('开发 1');
  desk.edit('管理员甲', (s) => { s.people[id]!.empNo = 'E011-新'; });
  desk.load({ 人员: [{ 姓名: '新人甲', 工号: 'E011', 组: '开发甲组' }] });
  assert.notEqual(desk.person('新人甲').id, id);
  assert.deepEqual([desk.person('开发 1').id, named(desk.state.tasks, '客户端开发').people], [id, [id]]);
});

test('H-11 改角色要 5 级：4 级导入时角色不采用，别的格照常；5 级导入就采用', () => {
  const file: Sheets = { 人员: [{ 姓名: '开发 2', 角色: '开发组长、开发', 最后在职日: '2027-06-30' }] }, low = office(), high = office();
  assert.deepEqual(says(low.load(file)), ['提醒 人员2 角色：修改角色需 5 级权限，未采用']);
  assert.deepEqual([low.person('开发 2').roles, low.person('开发 2').leaveOn], [['开发'], '2027-06-30']);
  assert.deepEqual(says(high.load(file, '管理员甲')), []);
  assert.deepEqual(high.person('开发 2').roles, ['开发组长', '开发']);
});

test('H-25 / H-26 4 级加的新人给不了 3 级以上的角色；开发改成 3 级以后，空着的角色也不自动给', () => {
  const desk = office(), row = { 姓名: '新人甲', 组: '开发甲组' };
  desk.load({ 人员: [{ ...row, 角色: '开发、开发组长' }] });
  assert.deepEqual(desk.person('新人甲').roles, ['开发']);
  desk.edit('管理员甲', (s) => { s.roleLevels.开发 = 3; });
  const done = desk.load({ 人员: [{ ...row, 姓名: '新人乙' }] });
  assert.deepEqual([desk.person('新人乙').roles, says(done)], [[], ['提醒 人员2 角色：开发为 3 级角色，须由管理员指定，本次导入暂不设置角色']]);
});

test('A-18 / H-18 统一账号模式：改工号也要 5 级；“管理员”只由配置给，写了不采用', () => {
  const desk = office(), rules = { admins: ['E001'], approveFromLevel: 3 } as const;
  const low = desk.check({ 人员: [{ 姓名: '开发 2', 工号: 'E012', 最后在职日: '2027-06-30' }] }, '开发经理甲', { rules });
  assert.deepEqual([says(low), low.rows[0]!.fields.map(({ field }) => field)], [['提醒 人员2 工号：修改工号需 5 级权限，未采用'], ['最后在职日']]);
  const high = desk.check({ 人员: [{ 姓名: '开发 2', 工号: 'E012', 角色: '开发、管理员' }] }, '管理员甲', { rules });
  assert.deepEqual([says(high), high.rows[0]!.fields.map(({ field }) => field)], [['提醒 人员2 角色：管理员由服务配置指定，不能通过文件修改，未采用'], ['工号']]);
});

test('C-11 计划或期望写了不发车的班次：报错，写出下一班；同一份文件里刚设成不发车的也拦', () => {
  const desk = office();
  desk.load({ 班次: [{ 火车: '火车 A', 班次: '4.0', 不发车原因: '假期' }] });
  const text = '火车 A · 4.0 不发车，请填写下一班 5.0 或更晚的班次';
  for (const head of ['计划班次', '期望班次']) {
    const done = desk.check({ 交付目标: [{ 需求: '整理值班排表' }, { 需求: '扫码登录', 交付内容: '网页端', 火车: '火车 A', [head]: '4.0' }] });
    assert.deepEqual(says(done), [`错误 交付目标3 ${head}：${text}`]);
  }
  const same = desk.check({
    班次: [{ 火车: '火车 A', 班次: '5.0', 不发车原因: '合并' }], 交付目标: [{ 需求: '扫码登录', 火车: '火车 A', 计划班次: '5.0' }],
  });
  assert.deepEqual(says(same), ['错误 交付目标2 计划班次：火车 A · 5.0 不发车，暂无后续班次，请先在“班次”表中新增']);
});

test('E-29 / F-57 文件里没列出的人不动，换组的写清从哪到哪；还有没做完的任务要提醒', () => {
  const desk = office(), done = desk.load({ 人员: [
    { 姓名: '开发 1', 组: '外协组' }, { 姓名: '新人甲', 角色: '产品' },
  ] });
  assert.ok(done.lines.includes('文件中未列出的人员不受影响'));
  assert.deepEqual(done.rows.map(({ kind, name, fields }) => [kind, name, fields]), [
    ['更新', '开发 1', [{ field: '组', from: '开发甲组', to: '外协组' }]],
    ['新增', '新人甲', [{ field: '姓名', from: null, to: '新人甲' }, { field: '角色', from: null, to: '产品' }, { field: '组', from: null, to: '不分组' }]],
  ]);
  assert.deepEqual(says(done), ['提醒 人员2：开发 1 仍有 1 项未完成的任务，导入后停止推进，等待接手']);
  assert.deepEqual([Object.keys(done.counts), desk.person('开发 2').groupId], [['人员'], named(desk.state.groups, '开发甲组').id]);
});

test('只填一部分也行：先名单，再火车和班次，最后需求；只写名字的需求带一项同名的交付内容', () => {
  const desk = new Desk(), { 组, 人员, 部件, 火车, 班次, 班次部件, 需求, 交付目标, SR和AR, 任务 } = OFFICE;
  for (const part of [{ 组, 人员 }, { 部件, 火车, 班次, 班次部件 }, { 需求, 交付目标, SR和AR, 任务 }]) {
    assert.deepEqual(says(desk.load(part, list(desk.state.people).length ? '开发经理甲' : null)), []);
  }
  desk.load({ 需求: [{ 需求: '只有名字' }] });
  const { id } = named(desk.state.demands, '只有名字');
  const contents = list(desk.state.contents).filter((one) => one.demandId === id);
  assert.deepEqual(contents.map(({ name, needTest }) => [name, needTest]), [['只有名字', true]]);
});

/* ---------- 和网页同一把锁（R-19） ---------- */

/** 另有一位 4 级、不管火车 A 的开发经理乙，和不提这条需求的产品乙。 */
function two(): Desk {
  const desk = office();
  desk.load({ 人员: [{ 姓名: '开发经理乙', 角色: '开发经理', 组: '不分组' }, { 姓名: '产品乙', 角色: '产品' }] }, '管理员甲');
  return desk;
}
const goal = { 需求: '扫码登录', 火车: '火车 A' };

test('R-19 别人火车的期望改不了，写明由谁改；管理人改得了，也告诉别的管理人；提出人 4 级时改得了', () => {
  const desk = two(), was = list(desk.state.targets)[0]!;
  for (const more of [{ 期望班次: '4.0' }, { 期望日期: '2027-04-30' }] as Line[]) {
    const done = desk.check({ 交付目标: [{ ...goal, ...more }] }, '开发经理乙');
    assert.deepEqual([done.changed, done.counts.交付目标!.skipped], [false, 1]);
    assert.match(says(done)[0]!, /仅火车 A 的管理人（开发经理甲）可执行此操作，提出人产品甲也可以修改期望。未采用/);
  }
  // 夹着能改的一起来：能改的照常，期望和计划不采用
  const mixed = desk.check({ 交付目标: [{ ...goal, 期望班次: '4.0', 计划班次: '4.0', 需要测试: '否' }] }, '开发经理乙');
  assert.deepEqual([mixed.after.targets[was.id], mixed.changed, mixed.issues.length], [was, true, 2]);
  // 管理人自己改：之前说好的不算数，原来的期望留在历史里、带原因
  desk.edit('管理员甲', (s) => { list(s.trains)[0]!.managers.push(named(s.people, '开发经理乙').id); });
  const mine = desk.load({ 交付目标: [{ ...goal, 期望班次: '4.0' }] }, '开发经理甲', { reason: '客户要晚一班' });
  const { expect, expects, agreedOn } = desk.state.targets[was.id]!;
  assert.deepEqual([expect!.shiftId, agreedOn, expects.at(-1)!.reason], [`${was.trainId}-4.0`, null, '客户要晚一班']);
  assert.deepEqual(mine.notices.map(({ to, text }) => [desk.state.people[to]!.name, text]), [['开发经理乙', '交付期望已更新：扫码登录 · 火车 A，请核对现有计划']]);
  // 提出人不管这列火车也能改期望，改不了计划
  const asker = two();
  asker.edit('管理员甲', (s) => { s.demands[named(s.demands, '扫码登录').id]!.by = named(s.people, '开发经理乙').id; });
  const own = asker.check({ 交付目标: [{ ...goal, 期望班次: '4.0', 计划班次: '4.0' }] }, '开发经理乙');
  assert.deepEqual([own.after.targets[was.id]!.expect!.shiftId, own.after.targets[was.id]!.plan], [`${was.trainId}-4.0`, was.plan]);
});

test('R-19 不能绕路：提出人只能换成名单里的产品；同一份文件里先换提出人再改期望也不行', () => {
  const desk = two(), done = desk.check({ 需求: [{ 需求: '扫码登录', 提出人: '开发经理乙' }], 交付目标: [{ ...goal, 期望班次: '4.0' }] }, '开发经理乙');
  assert.deepEqual([done.changed, says(done).length], [false, 2]);
  assert.match(says(done)[0]!, /开发经理乙不是名单中的产品，不能作为这条需求的提出人，未采用/);
  desk.load({ 需求: [{ 需求: '扫码登录', 提出人: '产品乙' }] }, '开发经理乙');
  assert.equal(named(desk.state.demands, '扫码登录').by, desk.person('产品乙').id);
  assert.match(says(desk.check({ 需求: [{ 需求: '扫码登录', 'RR 号': 'RR-9' }] }))[0]!, /“RR 号”确定后不能通过文件修改，未采用/);
});

test('R-19 等接单的任务只有本组组长和 5 级能直接安排人；工作量照改；新写的一行安排了人就当接了单', () => {
  const desk = two(), row = { 需求: '扫码登录', 阶段: '测试', 任务: '扫码测试', 人员: '测试 1', '工作量（人天）': 4 };
  const done = desk.check({ 任务: [row] }, '开发经理乙'), test = (s: State) => named(s.tasks, '扫码测试');
  assert.deepEqual([test(done.after).people, test(done.after).pd, test(done.after).reply], [[], 4, null]);
  assert.match(says(done)[0]!, /测试一组尚未接单，请先由测试组长甲接单。人员、人数和日期未采用/);
  assert.equal(test(desk.check({ 任务: [row] }, '管理员甲').after).people.length, 1);
  assert.equal(test(desk.check({ 任务: [row] }, '测试组长甲', { level: 4 }).after).people.length, 1);
  const fresh = desk.check({ 任务: [{ ...row, 任务: '回归' }] }, '开发经理乙');
  assert.equal(named(fresh.after.tasks, '回归').reply!.how, '接');
});

test('H10 R-25 等接单的任务换了组、同时写上人，也要等新的组接单；接过单的不能用表格换组', () => {
  const desk = two();
  desk.edit('管理员甲', (s) => {
    const lead = { ...named(s.people, '测试组长甲'), id: 'lead2', name: '测试组长乙', groupId: 'g2' };
    s.people.lead2 = lead;
    s.people.t2 = { ...named(s.people, '测试 1'), id: 't2', name: '测试 2', groupId: 'g2' };
    s.groups.g2 = { ...named(s.groups, '测试一组'), id: 'g2', name: '测试二组', leadId: 'lead2' };
  });
  const move = (as: string, team: string, who: string, more: object = {}) => desk.check({ 任务: [
    { 需求: '扫码登录', 阶段: '测试', 任务: '扫码测试', 负责组: team, 人员: who, '工作量（人天）': 4 },
  ] }, as, more);
  const task = (s: State) => { const one = named(s.tasks, '扫码测试'); return [one.groupId, one.people, one.pd, one.state, one.reply]; };
  const done = move('开发经理乙', '测试二组', '测试 2');
  assert.deepEqual(task(done.after), ['g2', [], 4, '等分配', null], '组和工作量照改');
  assert.match(says(done)[0]!, /测试二组尚未接单，请先由测试组长乙接单。人员、人数和日期未采用/);
  assert.ok(done.notices.some(({ to, text }) => to === 'lead2' && /新任务待接单/.test(text)), JSON.stringify(done.notices));
  // 新组的组长自己换过来、5 级，都能直接安排
  for (const as of ['测试组长乙', '管理员甲']) assert.deepEqual(task(move(as, '测试二组', '测试 2', as === '测试组长乙' ? { level: 4 } : {}).after)[1], ['t2']);
  // 原来的组接过单，换组要对方接收：表格里改不了，谁导都一样
  desk.keep(move('管理员甲', '测试一组', '测试 1').after, '管理员甲');
  assert.equal(named(desk.state.tasks, '扫码测试').reply!.how, '接');
  for (const as of ['开发经理乙', '管理员甲']) {
    const no = move(as, '测试二组', '测试 2');
    assert.deepEqual([no.errors, no.changed], [1, false]);
    assert.match(JSON.stringify(says(no)), /测试一组已接单.*转交其他组/);
  }
});

test('X-09 先写了依赖、后来从表里加的任务也要等上游；只挑了其中几条来等的，不替人挑', () => {
  const add = (all: boolean) => {
    const desk = office(), old = named(desk.state.tasks, '客户端开发').id;
    desk.edit('开发经理甲', (s) => {
      s.needs.n1 = {
        id: 'n1', upKind: 'out', upId: '接口', readyOn: '2027-03-15', scope: '', downTargetIds: [list(s.targets)[0]!.id], cond: '设计完成',
        blockTaskIds: all ? [old] : [], by: null, on: TODAY, past: []
      };
    });
    const { state: s } = desk.load({ 任务: ['服务端开发', '后台开发'].map((name) => ({
      需求: '扫码登录', 阶段: '开发', 任务: name, 人员: '开发 2', '工作量（人天）': 2,
    })) }) && desk, fresh = ['服务端开发', '后台开发'].map((name) => named(s.tasks, name));
    return { blocks: s.needs.n1!.blockTaskIds, all: [old, ...fresh.map(({ id }) => id)], starts: fresh.map(({ plan }) => plan!.start! >= '2027-03-15') };
  };
  const wait = add(true), picked = add(false);
  assert.deepEqual([wait.blocks, wait.starts], [wait.all, [true, true]]);
  assert.deepEqual([picked.blocks, picked.starts], [[], [false, false]]);
});

test('H-37 R-19 刚加入的人 4 级也不能用表格给自己定组；组长按任职算，不看等级，要在职', () => {
  const desk = two(), rules = { admins: ['E001'], approveFromLevel: 3 as const };
  desk.edit('管理员甲', (s) => {
    const me = named(s.people, '开发经理乙');
    Object.assign(me, { empNo: 'E099' });
    delete me.apart;
    s.applies.a1 = {
      id: 'a1', empNo: 'E099', name: me.name, roles: ['开发经理'], granted: [], pending: [], listed: false, status: '已批', submittedAt: `${TODAY}T09:00:00+08:00`
    };
  });
  const row = { 人员: [{ 姓名: '开发经理乙', 工号: 'E099', 组: '开发甲组' }] };
  const own = desk.check(row, '开发经理乙', { rules });
  assert.deepEqual([own.changed, own.after.people[desk.person('开发经理乙').id]!.groupId], [false, null]);
  assert.match(says(own)[0]!, /本人不能确定自己的所属组，请联系/);
  assert.equal(desk.check(row, '开发经理甲', { rules }).changed, true);
  const lead = desk.check({ 组: [{ 组名: '开发甲组', 组长: '开发 1' }] });
  assert.deepEqual([says(lead), named(lead.after.groups, '开发甲组').leadId], [[], desk.person('开发 1').id]);
  desk.edit('管理员甲', (s) => { named(s.people, '开发 2').leaveOn = '2027-03-01'; });
  const gone = desk.check({ 组: [{ 组名: '开发甲组', 组长: '开发 2' }] });
  assert.deepEqual([gone.changed, says(gone)], [false, ['提醒 组2 组长：开发 2 不在职，不能担任组长。组长未采用']]);
});

/* ---------- 不能被一份文件拖垮（R-20） ---------- */

const many = (n: number, line: (index: number) => Line): Line[] => Array.from({ length: n }, (_, index) => line(index));

test('R-20 重复几千行：行号只写前几个，每句都短，回答不随行数翻着倍变大', () => {
  const size = (n: number) => {
    const done = office().check({ 人员: many(n, () => ({ 姓名: '同一个人', 角色: '开发' })) });
    assert.deepEqual([done.errors, done.counts.人员!.skipped], [n, n]);
    return done;
  };
  const three = says(office().check({ 人员: many(3, () => ({ 姓名: '同一个人', 角色: '开发' })) }));
  assert.match(three[1]!, /^错误 人员3：与第 2、4 行同名/);
  const big = size(5000), shown = brief(big);
  assert.match(big.issues.at(-1)!.message, /^与第 2、3、4 等 4999 行同名，均未采用/);
  assert.match(big.issues[0]!.message, /^与第 3、4、5 等 4999 行同名/);
  assert.deepEqual([shown.issues.length, shown.more, shown.errors], [1000, { issues: 4000, rows: 0 }, 5000]);
  assert.ok(JSON.stringify([shown.issues, shown.rows]).length < 300_000);
});

test('R-20 一格写得很长的，提示和回答里只引用前面一段', () => {
  const long = '长'.repeat(30_000), done = office().check({ 人员: many(20, (n) => ({ 姓名: `新人 ${n}`, 组: long })), 需求: [{ 需求: '新需求', 说明: long }] });
  assert.ok(done.issues.every(({ message }) => message.length <= 301), `${done.issues[0]!.message.length}`);
  assert.equal(named(done.after.demands, '新需求').desc, long, '存的是全的');
  const { issues, rows } = brief(done);
  assert.ok(JSON.stringify([issues, rows]).length < 20_000);
});

test('R-20 没有身份的只数新加的和改过的行：看板自己导出的文件多大都能验，改到一千行以内也行，再多就不收', async () => {
  const desk = office();
  desk.load({ 部件: many(1200, (n) => ({ 部件: `部件 ${n}` })) });
  const book = await desk.export(), { rows } = book.sheets.部件!, same = desk.check(book, null);
  assert.deepEqual([same.canConfirm, same.changed, says(same), same.counts.部件!.unchanged], [true, false, [], rows.length]);
  for (const { cells } of rows.slice(0, 1000)) cells.versions = '9.9';
  assert.equal(desk.check(book, null).counts.部件!.updated, 1000);
  rows[1000]!.cells.versions = '9.9';
  const over = desk.check(book, null);
  assert.deepEqual([over.canConfirm, over.changed, over.counts, over.issues.length], [false, false, {}, 1]);
  assert.match(says(over)[0]!, /新增和修改的行一次最多校验 1000 行/);
  assert.equal(desk.check(book).counts.部件!.updated, 1001);
});

test('R-20 没有身份的一次最多校验一千行；一条需求一次新增太多任务的不收，别的照常；空库第一次导入不限', () => {
  const rows = { 部件: many(1001, (n) => ({ 部件: `部件 ${n}` })) }, guest = office().check(rows, null);
  assert.deepEqual([guest.canConfirm, guest.changed, says(guest)],
    [false, false, ['错误 文件：未登录或未选择身份时，新增和修改的行一次最多校验 1000 行，此文件已超出。请先进入看板再校验']]);
  assert.equal(office().check(rows).counts.部件!.added, 1001);
  assert.equal(new Desk().check({ ...OFFICE, ...rows }, null).counts.部件!.added, 1001);
  const tasks = (n: number) => ({ 任务: [
    ...many(n, (index) => ({ 需求: '扫码登录', 阶段: (['设计', '开发', '测试'] as const)[index % 3]!, 任务: `第 ${index} 项` })),
    { 需求: '整理值班排表', 阶段: '开发', 任务: '补一项' },
  ] });
  const done = office().check(tasks(101));
  assert.deepEqual([done.counts.任务, done.issues.length], [{ added: 1, updated: 0, unchanged: 0, skipped: 101 }, 1]);
  assert.match(says(done)[0]!, /“扫码登录”新增了 101 项任务，每条需求一次最多新增 100 项，这些行均未采用/);
  assert.equal(office().check(tasks(31), null).counts.任务!.skipped, 31);
});

test('组长认不出的，组照常导入，提醒一句', () => {
  const desk = office(), done = desk.load({ 组: [{ 组名: '开发乙组', 类型: '开发', 组长: '没有的人' }] });
  assert.deepEqual([says(done), named(desk.state.groups, '开发乙组').leadId],
    [['提醒 组2 组长：未找到人员“没有的人”。组长未采用'], null]);
});

test('E-22 不归本人管的火车，班次和计划都不采用；5 级照样能改', () => {
  const desk = office();
  desk.load({ 人员: [{ 姓名: '开发经理乙', 角色: '开发经理' }] }, '管理员甲');
  const file: Sheets = {
    班次: [{ 火车: '火车 A', 班次: '4.0', 备注: '改' }, { 火车: '火车 A', 班次: '6.0', 发布日: '2027-06-25' }],
    交付目标: [{ 需求: '扫码登录', 火车: '火车 A', 计划班次: '4.0' }],
  };
  const other = desk.check(file, '开发经理乙');
  assert.equal(other.changed, false);
  for (const { message } of other.issues) assert.match(message, /^仅火车 A 的管理人（开发经理甲）可执行此操作/);
  assert.equal(other.issues.length, 3);
  assert.deepEqual(desk.check(file, '管理员甲').counts, {
    班次: { added: 1, updated: 1, unchanged: 0, skipped: 0 }, 交付目标: { ...none, updated: 1, unchanged: 0 },
  });
});

test('排超了上限的，一个人只提醒一条', () => {
  const row = { 需求: '扫码登录', 阶段: '开发', '工作量（人天）': 4, 人员: '开发 1' };
  const done = office().check({ 任务: [{ ...row, 任务: '甲' }, { ...row, 任务: '乙' }] });
  assert.deepEqual(says(done), ['提醒 任务2 人员：开发 1 在 3 月 4 日～3 月 9 日负载超限：每天 300%，上限 100%']);
});

test('N-13 导入改火车名：简称跟着重算；名字没变的不动', () => {
  const desk = office(), { id } = named(desk.state.trains, '火车 A'), name = '车机多端消息火车';
  const shift = list(desk.state.shifts).find((one) => one.trainId === id)!, short = () => sayer(calcFresh(desk.state)).shift(shift.id, 'short');
  desk.edit('开发经理甲', (draft) => { draft.trains[id].short = '主力'; });
  desk.load({ 火车: [{ 编号: id, 火车: '火车 A', 发布周期: '每周五' }] });
  assert.equal(short(), `主力 · ${shift.no}`);
  desk.load({ 火车: [{ 编号: id, 火车: name }] });
  assert.deepEqual([desk.state.trains[id].short, short()], [name, `${name} · ${shift.no}`]);
  desk.load({ 火车: [
    { 火车: '8.x 主线', 管理人: '开发经理甲', 发布周期: '每周五' }, { 火车: '8.x 维护线', 管理人: '开发经理甲', 发布周期: '每周五' },
  ] });
  assert.deepEqual(list(desk.state.trains).slice(-2).map((one) => one.short), ['8.x', '8.x 维护线']);
});
