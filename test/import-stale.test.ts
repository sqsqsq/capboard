// Excel 导入：旧文件不把后来的改动改回去，已经定了的事不接受文件里的改动。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sheetNames } from '../src/io/sheets.ts';
import { diffState } from '../src/plan/changes.ts';
import { list } from '../src/plan/base.ts';
import type { Task } from '../src/plan/types.ts';
import { lineOf, named, none, office, says, set, type Desk } from './support/excel.ts';

const LATER = '2027-03-05T09:00:00+08:00';
const task = (desk: Desk, name: string): Task => named(desk.state.tasks, name);

test('E-04 只改一格再导入：只写那一格，说得清哪一行从什么改成什么', async () => {
  const desk = office(), book = await desk.export(), line = lineOf(book, '需求', '扫码登录'), before = desk.state;
  const done = desk.load(set(book, '需求', line, '说明', '改过的说明'));
  assert.deepEqual([done.counts.需求, done.counts.人员], [{ ...none, updated: 1, unchanged: 1 }, { ...none, unchanged: 9 }]);
  assert.deepEqual(done.rows, [
    { sheet: '需求', row: line, kind: '更新', name: '扫码登录', fields: [{ field: '说明', from: '支持扫码登录电脑端', to: '改过的说明' }] },
  ]);
  const { id } = named(before.demands, '扫码登录');
  assert.deepEqual(diffState(before, desk.state), [
    { key: `demands/${id}`, field: 'desc', before: '支持扫码登录电脑端', after: '改过的说明' },
  ]);
  assert.deepEqual(done.logs.map(({ kind, objId, demandId, text }) => [kind, objId, demandId, text]), [
    ['demand', id, id, `从 Excel 更新需求“扫码登录”，修改了说明（第 ${line} 行）`],
  ]);
});

test('E-04 / E-29 结果只写有动静的表和不是 0 的数；人都在文件里就不提没列出的人；数照旧全给', async () => {
  const desk = office(), book = await desk.export(), line = lineOf(book, '需求', '扫码登录');
  assert.deepEqual(desk.check(book).lines, []);
  set(set(book, '需求', line, '说明', '改过的说明'), '任务', lineOf(book, '任务', '排表'), '剩余工作量（人天）', 6);
  const done = desk.check(book);
  assert.deepEqual(done.lines, ['需求：更新 1 条，不变 1 条', '任务：不变 2 条，未采用 1 条']);
  assert.equal(Object.keys(done.counts).length, sheetNames.length);
  book.sheets.人员!.rows.pop();
  assert.deepEqual(desk.check(book).lines, [...done.lines, '文件中未列出的人员不受影响']);
});

test('E-05 文件里少了一行、少了一张表：库里的不删，也不提', async () => {
  const desk = office(), book = await desk.export();
  for (const sheet of ['需求', '任务', '请假'] as const) book.sheets[sheet]!.rows.shift();
  delete book.sheets.班次;
  const done = desk.check(book);
  assert.deepEqual([done.changed, done.rows, says(done), done.counts.班次], [false, [], [], undefined]);
});

test('E-13 导出以后网页上改过的，旧文件不改回去；一格一条提醒，选了“仍然采用”的那一格才改', async () => {
  const desk = office(), old = await desk.export(), demand = named(desk.state.demands, '扫码登录').id, dev = task(desk, '客户端开发').id;
  desk.edit('开发经理甲', (s) => { s.demands[demand]!.desc = '网页上改过'; }, LATER);
  desk.edit('开发组长甲', (s) => { s.tasks[dev]!.pd = 8; }, LATER);
  const now = desk.state, done = desk.check(old), at = [lineOf(old, '需求', '扫码登录'), lineOf(old, '任务', '客户端开发')];
  assert.deepEqual([done.changed, done.ok], [false, true]);
  assert.deepEqual(done.issues, [
    {
      sheet: '需求', row: at[0], field: '说明', level: '提醒', take: `需求!${at[0]}!说明`,
      message: '开发经理甲已于 3 月 5 日修改“说明”：看板中为“网页上改过”，文件中为“支持扫码登录电脑端”，未采用',
    },
    {
      sheet: '任务', row: at[1], field: '工作量（人天）', level: '提醒', take: `任务!${at[1]}!工作量（人天）`,
      message: '开发组长甲已于 3 月 5 日修改“工作量（人天）”：看板中为“8”，文件中为“5”，未采用',
    },
  ]);
  desk.load(old, '开发经理甲', { take: [done.issues[1]!.take!] });
  assert.deepEqual([desk.state.demands[demand]!.desc, desk.state.tasks[dev]!.pd], [now.demands[demand]!.desc, 5]);
});

test('E-13 文件里改了一格、网页上改了同一条的另一格：各改各的；改的是同一格就提醒', async () => {
  const desk = office(), book = await desk.export(), { id } = named(desk.state.demands, '扫码登录'), line = lineOf(book, '需求', '扫码登录');
  set(set(book, '需求', line, '说明', '文件里改的'), '需求', line, '紧急程度', '技术改进');
  desk.edit('产品甲', (s) => { s.demands[id]!.rr = 'RR-2002'; }, LATER);
  const both = desk.check(book);
  assert.deepEqual([both.after.demands[id]!.rr, both.after.demands[id]!.desc, says(both).length], ['RR-2002', '文件里改的', 1]);
  desk.edit('产品甲', (s) => { s.demands[id]!.desc = '网页上改的'; }, LATER);
  const same = desk.check(book);
  assert.deepEqual([same.after.demands[id]!.desc, same.after.demands[id]!.urgent], ['网页上改的', '技术改进']);
  assert.match(says(same).join('\n'), /看板中为“网页上改的”，文件中为“文件里改的”，未采用/);
});

test('E-13 手填的文件没有版本：文件里的值以前有过的，也不改回去', () => {
  const desk = office(), { id } = named(desk.state.demands, '扫码登录');
  desk.edit('产品甲', (s) => { s.demands[id]!.desc = '网页上改过'; }, LATER);
  const old = desk.check({ 需求: [{ 需求: '扫码登录', 说明: '支持扫码登录电脑端' }] });
  assert.deepEqual([old.changed, old.issues[0]!.take], [false, '需求!2!说明']);
  const fresh = desk.check({ 需求: [{ 需求: '扫码登录', 说明: '第三种说法' }] });
  assert.deepEqual([fresh.after.demands[id]!.desc, says(fresh)], ['第三种说法', []]);
});

test('E-13 网页上删掉的、改了名的，旧文件不再加回来；选了仍然采用才加', () => {
  const desk = office(), leave = [{ 姓名: '开发 1', 开始日期: '2027-04-12', 结束日期: '2027-04-14', 原因: '年假' }];
  desk.edit('开发组长甲', (s) => {
    named(s.people, '开发 1').leaves = [];
    named(s.demands, '整理值班排表').name = '值班排表';
    named(s.tasks, '扫码测试').name = '扫码功能测试';
    delete s.shifts[list(s.shifts).find(({ no }) => no === '5.0')!.id];
  }, LATER);
  const file = {
    请假: leave, 需求: [{ 需求: '整理值班排表' }], 班次: [{ 火车: '火车 A', 班次: '5.0', 发布日: '2027-05-25' }],
    任务: [{ 需求: '扫码登录', 阶段: '测试', 任务: '扫码测试', 负责组: '测试一组' }],
  };
  const done = desk.check(file);
  assert.equal(done.changed, false);
  assert.deepEqual(done.issues.map(({ level, take }) => [level, take]), ['请假', '班次', '需求', '任务'].map((sheet) => ['提醒', `${sheet}!2`]));
  for (const { message } of done.issues) assert.match(message, /^这一条曾存在，开发组长甲已于 3 月 5 日修改或删除，未采用/);
  assert.equal(desk.check(file, '开发经理甲', { take: ['请假!2'] }).counts.请假!.added, 1);
});

test('E-13 组改了名：别的表里还写着旧名字的，不算改，也不报错；同一份文件里改组名也一样', async () => {
  const desk = office(), old = await desk.export(), { id } = named(desk.state.groups, '开发甲组');
  desk.edit('管理员甲', (s) => { s.groups[id]!.name = '客户端组'; }, LATER);
  assert.deepEqual(desk.check(old).issues.map(({ sheet, field }) => [sheet, field]), [['组', '组名']]);
  const other = office(), book = await other.export();
  const done = other.load(set(book, '组', lineOf(book, '组', '开发甲组'), '组名', '客户端组'));
  assert.deepEqual([says(done), done.rows.map(({ sheet, name }) => [sheet, name])], [[], [['组', '客户端组']]]);
});

test('E-17 / E-21 / E-22 已经开工的任务：文件改不动开始日、剩余和人，写清去哪里改；改名字可以', async () => {
  const desk = office(), book = await desk.export(), line = lineOf(book, '任务', '排表'), was = task(desk, '排表');
  for (const [head, value] of [['实际开始日', '2027-03-03'], ['剩余工作量（人天）', 6], ['人员', '开发 1'], ['计划开始日期', '2027-03-08']] as const) {
    set(book, '任务', line, head, value);
  }
  const locked = desk.check(book);
  assert.equal(locked.changed, false);
  assert.deepEqual(says(locked), [
    `提醒 任务${line}：任务已开始，“人员”、“计划开始日期”、“实际开始日”、“剩余工作量（人天）”未采用。请在看板中修改；开始日期登记有误的，由管理员更正`,
  ]);
  desk.load(set(book, '任务', line, '任务', '排下个月的班'));
  assert.deepEqual(desk.state.tasks[was.id], { ...was, name: '排下个月的班' });
  // 5 级来导入也一样
  assert.equal(says(desk.check(set(book, '任务', line, '任务', '排下个月的班'), '管理员甲')).length, 1);
});

test('E-13 / A-13 开工以后网页上更新过的剩余工作量，旧文件盖不掉，选了仍然采用也不行', async () => {
  const desk = office(), old = await desk.export(), { id } = task(desk, '排表');
  desk.edit('开发 2', (s) => { Object.assign(s.tasks[id]!, { left: 1, leftFrom: '2027-03-05' }); }, LATER);
  const done = desk.check(old, '开发经理甲', { take: [`任务!${lineOf(old, '任务', '排表')}!剩余工作量（人天）`] });
  assert.equal(done.changed, false);
  assert.deepEqual(done.issues.map(({ field, take }) => [field, take]), [['剩余工作量（人天）', undefined], ['剩余更新日期', undefined]]);
  assert.match(done.issues[0]!.message, /^开发 2 ?已于 .*看板中为“1”，文件中为“2”，未采用/);
});

test('E-22 还没开始的，文件能改计划班次、人和日子，和网页一样记一笔，写进预览', async () => {
  const desk = office(), book = await desk.export(), before = list(desk.state.targets)[0]!, was = task(desk, '客户端开发');
  set(book, '交付目标', lineOf(book, '交付目标', '火车 A'), '计划班次', '4.0');
  const line = lineOf(book, '任务', '客户端开发');
  set(set(book, '任务', line, '人员', '开发 2'), '任务', line, '计划开始日期', '2027-03-08');
  const done = desk.load(book, '开发经理甲', { reason: '四月再上' });
  assert.deepEqual(done.rows.map(({ sheet, fields }) => [sheet, fields.map(({ field, from, to }) => [field, from, to])]), [
    ['交付目标', [['计划班次', '3.0', '4.0']]], ['任务', [['人员', '开发 1', '开发 2'], ['计划开始日期', null, '2027-03-08']]],
  ]);
  const target = desk.state.targets[before.id]!, next = desk.state.tasks[was.id]!;
  assert.deepEqual([target.plans.length, target.plans.at(-1)!.reason, target.firstPlan], [2, '四月再上', before.firstPlan]);
  assert.deepEqual([next.people, next.ownerId, next.plan, next.firstPlan, next.plans.length],
    [[desk.person('开发 2').id], desk.person('开发 2').id, { start: '2027-03-08', end: '2027-03-12' }, was.firstPlan, 1]);
});

test('E-22 导出以后别人改过计划班次、人和日子，文件里的不盖掉，写明谁改的；文件里另外改过的也一样', async () => {
  const desk = office(), old = await desk.export(), mine = await desk.export(), [{ id }] = list(desk.state.targets), dev = task(desk, '客户端开发').id;
  const [aim, line] = [lineOf(old, '交付目标', '火车 A'), lineOf(old, '任务', '客户端开发')];
  set(set(mine, '交付目标', aim, '计划班次', '4.0'), '任务', line, '计划开始日期', '2027-03-09');
  const startOn = '2027-03-15', plan = { start: startOn, end: '2027-03-19' }, next = desk.person('开发 2').id;
  desk.edit('开发经理甲', (s) => { s.targets[id]!.plan = list(s.shifts).find(({ no }) => no === '5.0')!.id; }, LATER);
  desk.edit('开发组长甲', (s) => { Object.assign(s.tasks[dev]!, { people: [next], ownerId: next, startOn, plan }); }, LATER);
  for (const book of [old, mine]) {
    const done = desk.check(book), said = says(done).join('\n');
    assert.deepEqual([done.changed, done.after.targets[id], done.after.tasks[dev]], [false, desk.state.targets[id], desk.state.tasks[dev]], said);
    assert.match(said, /提醒 交付目标\d+ 计划班次：开发经理甲已于 3 月 5 日修改“计划班次”：看板中为“5\.0”，文件中为“[34]\.0”，未采用/);
    assert.match(said, /提醒 任务\d+ 人员：开发组长甲已于 3 月 5 日修改“人员”：看板中为“开发 2”，文件中为“开发 1”，未采用/);
    // 导出的时候还没有日子，空着的格子当没填，不用提
    assert.equal(/提醒 任务\d+ 计划开始日期：开发组长甲已于 3 月 5 日修改“计划开始日期”/.test(said), book === mine);
    assert.ok(done.issues.every(({ take }) => take), '每一条都能选“仍然采用”');
  }
});

test('E-17 / E-22 已经上车、发布、撤出、归档、取消的，文件里的改动都不采用', async () => {
  const desk = office(), { id: train } = named(desk.state.trains, '火车 A');
  const shift = list(desk.state.shifts).find(({ no }) => no === '3.0')!.id;
  const target = list(desk.state.targets)[0]!.id, by = desk.person('开发经理甲').id;
  const tries: [Parameters<Desk['edit']>[1], string, string, string, string | number, RegExp][] = [
    [(s) => { s.targets[target]!.board = { shiftId: shift, on: '2027-03-04', by }; }, '交付目标', '火车 A', '计划班次', '4.0', /已上车，“计划班次”未采用/],
    [(s) => { s.targets[target]!.released = { shiftId: shift, on: '2027-03-04' }; }, '交付目标', '火车 A', '期望班次', '4.0', /已发布，“期望班次”未采用/],
    [(s) => { s.targets[target]!.withdrawn = { on: '2027-03-04', by, reason: '' }; }, '交付目标', '火车 A', '计划班次', '4.0', /已撤出，“计划班次”未采用/],
    [(s) => { s.shifts[shift]!.released = { on: '2027-03-04', by, reason: '' }; }, '班次', '3.0', '发布日', '2027-03-26', /^这一班已发布/],
    [(s) => { s.shifts[shift]!.released = { on: '2027-03-04', by, reason: '' }; }, '班次部件', '5.2', '版本号', '5.3', /^班次已发布，不能调整部件版本，“版本号”未采用/],
    [(s) => { s.trains[train]!.status = '归档'; }, '班次部件', '5.2', '版本号', '5.3', /^火车已归档，不再发版，“版本号”未采用。如需使用，请先恢复/],
    [(s) => { s.trains[train]!.status = '归档'; }, '班次', '3.0', '发布日', '2027-03-26', /^火车已归档，不再发版/],
    [(s) => { s.trains[train]!.status = '归档'; }, '火车', '火车 A', '发布周期', '每周五', /^火车已归档/],
    [(s) => { named(s.demands, '扫码登录').end = { kind: '取消', on: '2027-03-04', by, reason: '' }; }, '需求', '扫码登录', '说明', '改', /^需求已取消/],
    [(s) => { named(s.tasks, '客户端开发').state = '已完成'; }, '任务', '客户端开发', '工作量（人天）', 9, /^任务已完成，“工作量（人天）”未采用。请在看板中修改/],
  ];
  for (const [change, sheet, row, head, value, why] of tries) {
    const one = office();
    one.edit('开发经理甲', change);
    const book = await one.export(), name = sheet as '任务', done = one.check(set(book, name, lineOf(book, name, row), head, value));
    assert.equal(done.changed, false, head);
    assert.equal(done.issues.length, 1, JSON.stringify(says(done)));
    assert.match(done.issues[0]!.message, why);
  }
});

test('E-17 / E-24 已经开始的请假、需求外工作只能改结束日期，已经结束的都不能改', async () => {
  const desk = office();
  desk.edit('开发组长甲', (s) => {
    Object.assign(named(s.people, '开发 1').leaves[0]!, { from: '2027-03-02', to: '2027-03-05' });
    Object.assign(named(s.others, '线上支持'), { from: '2027-02-22', to: '2027-02-26' });
  });
  const book = await desk.export(), row = lineOf(book, '请假', '开发 1');
  const from = desk.check(set(structuredClone(book), '请假', row, '开始日期', '2027-03-03'));
  assert.deepEqual([from.changed, says(from)], [false, [`错误 请假${row} 开始日期：已开始，只能修改结束日期。开始日期登记有误的，由管理员更正`]]);
  assert.equal(desk.check(set(structuredClone(book), '请假', row, '结束日期', '2027-03-08')).counts.请假!.updated, 1);
  const past = desk.check(set(book, '需求外工作', lineOf(book, '需求外工作', '线上支持'), '结束日期', '2027-03-08'));
  assert.deepEqual([past.changed, says(past)[0]], [false, '提醒 需求外工作2 结束日期：这项工作已结束，“结束日期”未采用。登记有误的，由管理员更正']);
});

test('已有交付目标的需求，文件里改成不随火车：这一格不采用，同一行别的照常', async () => {
  const desk = office(), book = await desk.export(), line = lineOf(book, '需求', '扫码登录');
  const done = desk.check(set(set(book, '需求', line, '不随火车', '是'), '需求', line, '说明', '改过'));
  assert.deepEqual(says(done), [`提醒 需求${line} 不随火车：已有交付目标，请先撤出，再改为不随火车。这一格未采用`]);
  assert.deepEqual(done.rows[0]!.fields.map(({ field }) => field), ['说明']);
});

test('编号对不上的说清楚：写错的、导出以后删掉的、编号和名字不是一条的', async () => {
  const desk = office(), book = await desk.export();
  book.sheets.请假!.rows.push({ line: 9, cells: { ...book.sheets.请假!.rows[0]!.cells, person: '测试 1' } });
  book.sheets.请假!.rows.shift();
  assert.deepEqual(says(desk.check(book)), ['错误 请假9 姓名：编号对应的姓名是“开发 1”，与这一行填写的“测试 1”不一致。新增的行请不要填写编号']);
  assert.deepEqual(says(desk.check({ 需求: [{ 需求: '甲', 编号: 'D999' }] })), ['错误 需求2 编号：未找到编号“D999”。新增的行请不要填写编号']);
  const old = await desk.export();
  desk.edit('开发组长甲', (s) => { const other = named(s.others, '线上支持'); delete s.others[other.id]; }, LATER);
  assert.deepEqual(says(desk.check(old)), ['错误 需求外工作2 编号：这一条在文件导出后已被删除。如仍需要，请清空编号，按新增处理']);
});

test('R-21 网页去掉的班次部件，旧文件不会加回来，除非人选了仍然采用；手填的一行也认得', async () => {
  const desk = office(), old = await desk.export(), shift = list(desk.state.shifts).find(({ no }) => no === '3.0')!;
  const parts = (s = desk.state) => s.shifts[shift.id]!.maps.map(({ componentId }) => s.components[componentId]!.name);
  desk.edit('开发经理甲', (s) => { s.shifts[shift.id]!.maps = s.shifts[shift.id]!.maps.filter(({ versionId }) => !versionId); }, LATER);
  assert.deepEqual(parts(), ['登录服务']);
  const typed = { 班次部件: [{ 火车: '火车 A', 班次: '3.0', 部件: '客户端', 版本号: '5.2' }] };
  for (const file of [set(old, '人员', lineOf(old, '人员', '开发 1'), '每天最多投入（%）', 0.7), typed]) {
    const done = desk.check(file), hit = done.issues.find(({ sheet }) => sheet === '班次部件')!;
    assert.match(hit.message, /这一条曾存在，开发经理甲已于 3 月 5 日修改或删除，未采用/);
    assert.deepEqual([parts(done.after), done.counts.班次部件!.added], [['登录服务'], 0]);
    assert.deepEqual(parts(desk.check(file, undefined, { take: [hit.take!] }).after), ['登录服务', '客户端']);
  }
});

test('R-23 别的看板导出的文件：提醒一句，编号不认、按名字认，这里改过的值不改回去；同一个看板的照常', async () => {
  const [a, b] = [office(), office()];
  assert.deepEqual(says(b.check(await a.export())), [], '同一份备份、谁都没改过，就是同一个看板');
  a.edit('产品甲', (s) => { named(s.demands, '整理值班排表').desc = '甲边改的'; }, LATER);
  b.edit('开发组长甲', (s) => { named(s.people, '开发 1').max = 70; named(s.demands, '扫码登录').name = '扫码登录二期'; }, LATER);
  const file = await a.export(), done = b.check(file);
  assert.match(says(done)[0]!, /此文件由其他看板导出，编号不适用，将按姓名、名称等匹配/);
  assert.deepEqual([named(done.after.people, '开发 1').max, list(done.after.demands).length], [70, 2]);
  assert.ok(says(done).some((text) => /开发组长甲已于 3 月 5 日修改“每天最多投入（%）”：看板中为“70”，文件中为“100”/.test(text)), says(done).join('\n'));
  assert.equal(named(done.after.demands, '整理值班排表').desc, '甲边改的', '没改过的照文件');
  // 两边的编号各排各的：同一个编号在这里可能是另一个人，照编号改就把名字换错了
  const swapped = structuredClone(file), rows = swapped.sheets.人员!.rows;
  [rows[2]!.cells.id, rows[6]!.cells.id] = [rows[6]!.cells.id!, rows[2]!.cells.id!];
  assert.deepEqual(list(b.check(swapped).after.people).map(({ name }) => name), list(b.state.people).map(({ name }) => name));
  const [own, other] = [office(), office()];
  other.origin = '2027-02-01T09:00:00+08:00';
  assert.match(says(other.check(await own.export()))[0]!, /此文件由其他看板导出/);
});

test('导入的人和有关的人：本人知道有没采用的；派到活的、班次改了日期的各收一条，请假原因不出现', async () => {
  const desk = office(), done = desk.load({
    班次: [{ 火车: '火车 A', 班次: '3.0', 发布日: '2027-03-29' }],
    任务: [
      { 需求: '扫码登录', 阶段: '开发', 任务: '联调', 负责组: '开发甲组' },
      { 需求: '扫码登录', 阶段: '开发', 任务: '收尾', '工作量（人天）': 1, 人员: '开发 2' },
      { 需求: '没有的', 阶段: '开发', 任务: '甲' },
    ],
    请假: [{ 姓名: '开发 2', 开始日期: '2027-06-01', 结束日期: '2027-06-02', 原因: '私事不外传' }],
  });
  const got = (name: string) => done.notices.filter(({ to }) => to === desk.person(name).id).map(({ text }) => text);
  assert.deepEqual(done.notices.find(({ to }) => to === desk.person('开发组长甲').id)!.lines,
    ['新任务待接单：扫码登录 · 联调', '新任务已安排人员，请核对：扫码登录 · 收尾']);
  assert.deepEqual(got('开发 2'), ['新任务：扫码登录 · 收尾']);
  assert.deepEqual([got('产品甲'), got('开发 1')], [['班次安排已调整：火车 A · 3.0'], ['班次安排已调整：火车 A · 3.0']]);
  assert.match(got('开发经理甲')[0]!, /^Excel 导入完成：1 行未采用，共 3 条提示/);
  assert.doesNotMatch(JSON.stringify([done.logs, done.lines, done.notices]), /私事不外传/);
});
