// 方案第 12 章 A 组：多经理、多组分工和接单。都从空库开始，走真的服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { within } from '../src/plan/ctx.ts';
import { q } from '../src/plan/registry.ts';
import '../src/plan/act.ts';
import { byName, demand, list, office, part, shiftsOf, targetOf, train, used, type Board, type Json } from './support/accept.ts';

const see = <T>(b: Board, name: string, read: () => T): T => within(b.ctx(name), read);

test('A16 甲管 A、B，乙共管 B，丙管 C：甲改 B，甲乙看到同一份；丙默认不看，也改不了', async (t) => {
  const b = await office(t);
  const A = await train(b, '火车 A', '2027-03-19'), B = await train(b, '火车 B', '2027-03-25', { managers: [b.id('开发经理甲'), b.id('开发经理乙')] }), C = await train(b, '火车 C', '2027-03-31', { cycle: { kind: '月底' } }, '开发经理丙');
  const mine = (name: string) => see(b, name, () => (q.myTrains() as Json).ids);
  assert.deepEqual([mine('开发经理甲'), mine('开发经理乙'), mine('开发经理丙')], [[A, B], [B], [C]]);
  const shift = shiftsOf(b, B)[0];
  await b.go('开发经理甲', 'shift.edit', { shiftId: shift.id }, { release: '2027-03-26', reason: '避开周四' });
  const states = await Promise.all(['开发经理甲', '开发经理乙'].map(async (name) => (await b.call('/state', b.who(name))).body.state));
  assert.equal(JSON.stringify(states[0].shifts[shift.id]), JSON.stringify(states[1].shifts[shift.id]));
  assert.equal(states[1].shifts[shift.id].over.release, '2027-03-26');
  // 乙是平级的管理人，也能改；丙不能，看全部火车也还是不能
  await b.go('开发经理乙', 'shift.edit', { shiftId: shift.id }, { release: '2027-03-25', reason: '改回来' });
  const denied = await b.no(403, /火车 B|管理/, '开发经理丙', 'shift.edit', { shiftId: shift.id }, { no: '9.1', release: '2027-03-30', reason: '试试' });
  assert.ok(denied.details, '要说清谁能办');
  assert.deepEqual(mine('开发经理丙'), [C]);
  await b.no(403, /./, '开发经理乙', 'shift.edit', { shiftId: shiftsOf(b, A)[0].id }, { no: '9.1', release: '2027-03-30', reason: '试试' });
});

test('A17 部件关联三个开发组、两个测试组；这条需求少用一组，版本先空着：只派给实际的组，下一条默认不变；没关联的组选不了', async (t) => {
  const b = await office(t);
  await b.go('管理员', 'group.edit', {}, { name: '平台组', kind: '开发' });
  await b.go('管理员', 'group.edit', { groupId: byName(b.state.groups, '平台组').id }, { leadId: b.id('开发组长甲') });
  const group = (name: string) => byName(b.state.groups, name).id;
  const am = await train(b, 'Android 主线', '2027-03-25'), [a1] = shiftsOf(b, am);
  await b.go('开发经理甲', 'comp.add', {}, { name: 'IM', project: '端', devGroups: [group('客户端组'), group('云服务组')], testGroups: [group('测试一组'), group('测试二组')] });
  const comp = byName(b.state.components, 'IM').id;
  await b.go('开发经理甲', 'version.map', { shiftId: a1.id }, { rows: [{ componentId: comp, versionId: null, lead: null }] });
  const one = await demand(b, '第一条', [[am, a1.id]]);
  const rowsOf = (id: string) => b.fill('SE 1', 'work.split', { demandId: id }, {}).rows as Json[], groups = (rows: Json[]) => rows.filter((row) => row.componentId === comp).flatMap((row) => row.groupId ?? row.picks).sort();
  const four = ['客户端组', '云服务组', '测试一组', '测试二组'].map(group).sort();
  assert.deepEqual(groups(rowsOf(one.id)), four, '默认带出四个组');
  // 平台组还没关联：SE 自己加不了，请求以后开发经理补上，才能选
  const rows = [{ ...rowsOf(one.id).find((row) => row.phase === '开发'), groupId: group('平台组') }];
  await b.no(422, /平台组尚未关联IM|平台组尚未关联 IM/, 'SE 1', 'work.split', { demandId: one.id }, { rows });
  await b.no(422, /无权调整平台组的关联/, 'SE 1', 'comp.edit', { componentId: comp }, { devGroups: [group('客户端组'), group('云服务组'), group('平台组')] });
  const asked = await b.go('SE 1', 'comp.ask', { componentId: comp }, { groupId: group('平台组'), reason: '平台侧也要改' });
  assert.ok(asked.sent.includes(b.id('开发经理甲')));
  await b.go('开发经理甲', 'comp.edit', { componentId: comp }, { devGroups: [group('客户端组'), group('云服务组'), group('平台组')] });
  const saved = await b.go('SE 1', 'work.split', { demandId: one.id }, ({ rows }) => {
    // 一个部件带了几个组，表单出一行加几个可选的组；选几个就是几行
    const each = (phase: string, names: string[]) => names.map((name) => ({ ...rows.find((row: Json) => row.phase === phase), groupId: group(name), scope: `${name}的部分` }));
    return { rows: [...each('开发', ['客户端组', '平台组']), ...each('测试', ['测试一组', '测试二组'])] };
  });
  const tasks = list(b.state.tasks);
  assert.deepEqual(tasks.map((task) => task.groupId!).sort(), ['客户端组', '平台组', '测试一组', '测试二组'].map(group).sort());
  assert.ok(tasks.every((task) => !task.versionId));
  assert.ok(saved.sent.includes(b.id('开发组长甲')) && saved.sent.includes(b.id('测试组长乙')) && !saved.sent.includes(b.id('开发组长乙')), '没派到的组不通知');
  assert.ok(!(await b.notices('开发组长乙')).some((one) => one.text.includes('第一条')));
  // 版本没定，照样能接单估算
  const dev = tasks.find((task) => task.groupId === group('客户端组'))!;
  await b.go('开发组长甲', 'work.reply', { taskIds: [dev.id] }, ({ items }) => ({ items: [{ ...items[0], pd: 3, readyOn: '2027-03-10', assign: null }] }));
  assert.deepEqual([b.state.tasks[dev.id].pd, b.state.tasks[dev.id].reply!.how], [3, '接']);
  const next = await demand(b, '第二条', [[am, a1.id]]);
  assert.deepEqual(groups(rowsOf(next.id)), [...four, group('平台组')].sort(), '下一条带出关联的全部组');
});

test('A18 三个组一个按期接、一个换一班接、一个退回；先接单不占人，不自动写计划；各人看到各人的', async (t) => {
  const b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-25'), [a1, a2] = shiftsOf(b, am);
  const one = await demand(b, '多组一起做', [[am, a1.id]]), goal = targetOf(b, one.id, am);
  const c = await part(b, one.id, '开发', '客户端组', 3, { scope: '端侧' }), s = await part(b, one.id, '开发', '云服务组', 5, { scope: '云侧' }), q1 = await part(b, one.id, '测试', '测试一组', 2);
  const reply = (lead: string, taskId: string, set: Json) => b.go(lead, 'work.reply', { taskIds: [taskId] }, ({ items }) => ({ items: [{ ...items[0], ...set }] }));
  await b.no(403, /./, '开发组长乙', 'work.reply', { taskIds: [c.id] }, { items: [{ taskId: c.id, how: '接', readyOn: '2027-03-10', reason: '', pd: 3, assign: null }] });
  await reply('开发组长甲', c.id, { how: '接', readyOn: '2027-03-10', assign: null });
  assert.equal(used(b, '开发 1', '2027-03-02'), 0, '接单不占人');
  // 3/19 封版赶不上，下一班 4/19 封版能赶上：接下，写原因，经理看到
  await b.no(422, /原因/, '开发组长乙', 'work.reply', { taskIds: [s.id] }, { items: [{ taskId: s.id, how: '排不开', readyOn: '2027-04-08', reason: '', pd: 5, assign: null }] });
  const late = await reply('开发组长乙', s.id, { how: '排不开', readyOn: '2027-04-08', reason: '3 月排满了', assign: null });
  assert.ok(late.sent.includes(b.id('开发经理甲')), '赶不上这一班要告诉经理');
  await b.no(422, /原因/, '测试组长甲', 'work.reply', { taskIds: [q1.id] }, { items: [{ taskId: q1.id, how: '退回', readyOn: null, reason: '', pd: 2, assign: null }] });
  const back = await reply('测试组长甲', q1.id, { how: '退回', reason: '不归我们组' });
  assert.ok(back.sent.includes(b.id('SE 1')) || back.sent.includes(b.id('SE 组长甲')), `退回要告诉 SE：${back.sent}`);
  assert.deepEqual([c, s, q1].map(({ id }) => [b.state.tasks[id].reply!.how, b.state.tasks[id].reply!.readyOn, b.state.tasks[id].reply!.reason]), [['接', '2027-03-10', ''], ['接', '2027-04-08', '3 月排满了'], ['退回', null, '不归我们组']], '各组说的各留各的');
  assert.deepEqual([b.state.targets[goal.id].plan, goal.expect!.shiftId], [null, a1.id], '不自动写计划，也不动产品期望');
  const coord = see(b, '开发经理甲', () => q.coord({})) as Json;
  assert.ok(JSON.stringify(coord).includes(s.id), '经理要协调的里面有这一条');
  assert.ok(!JSON.stringify(see(b, '开发经理丙', () => q.coord({}))).includes(s.id));
  // 客户端组不等别的组，先分人
  await b.go('开发组长甲', 'task.assign', { taskId: c.id }, { people: [b.id('开发 1')], count: 1, ownerId: b.id('开发 1'), ratio: 100, startOn: b.today });
  assert.equal(used(b, '开发 1', '2027-03-02'), 100);
  assert.equal(b.state.targets[goal.id].plan, null);
  assert.ok(JSON.stringify(see(b, '开发 1', () => q.mine())).includes(c.id));
  assert.ok(!JSON.stringify(see(b, '开发 2', () => q.mine())).includes(c.id));
  await b.go('开发经理甲', 'plan.set', { items: [{ targetId: goal.id }] }, { items: [{ targetId: goal.id, shiftId: a2.id }], reason: '云服务组 4 月 8 日才好' });
  assert.equal(b.state.targets[goal.id].plan, a2.id);
  await b.same();
});
