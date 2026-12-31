// 主线里没走到的操作，各办一遍，对结果；最后增量、全量、重启重放逐字相同。从空库开始，走真的服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assign, byName, contentsOf, demand, list, office, part, plan1, shiftsOf, targetOf, train, used, type Json } from './support/accept.ts';

test('同一结果：其余操作各办一遍，数对得上；增量、全量、重启重放一样', async (t) => {
  const b = await office(t), id = b.id;
  const am = await train(b, 'Android 主线', '2027-03-25'), im = await train(b, 'iOS 主线', '2027-03-31', { cycle: { kind: '月底' } }), [a1, a2, , a4] = shiftsOf(b, am), [i1] = shiftsOf(b, im);
  // 人：加人、请假、撤假、需求外工作
  await b.go('管理员', 'person.add', {}, { name: '开发 5', roles: ['开发'], groupId: byName(b.state.groups, '客户端组').id, max: 80 });
  const p5 = byName(b.state.people, '开发 5').id;
  assert.equal(b.c.pday(p5, '2027-03-02').cap, 80);
  await b.go('开发组长甲', 'leave.add', {}, { personId: p5, from: '2027-03-02', to: '2027-03-03', why: '年假' });
  assert.equal(b.c.pday(p5, '2027-03-02').cap, 0);
  await b.go('开发组长甲', 'leave.remove', { personId: p5, leaveId: b.state.people[p5].leaves[0].id });
  assert.equal(b.c.pday(p5, '2027-03-02').cap, 80);
  await b.go('开发组长甲', 'other.add', {}, { name: '值班', personId: p5, ratio: 30, from: '2027-03-01', to: '2027-03-10' });
  assert.equal(b.c.pday(p5, '2027-03-05').used, 30);
  await b.to('2027-03-02');
  await b.go('开发组长甲', 'other.remove', { otherId: list(b.state.others)[0].id });
  assert.deepEqual([b.c.pday(p5, '2027-03-05').used, list(b.state.others)[0].to], [0, '2027-03-01'], '以后的放掉，以前的留着');
  // 日历：3 月 6 日周六改成上班
  assert.equal(b.c.pday(p5, '2027-03-06').cap, 0);
  await b.go('开发经理甲', 'calendar.set', {}, { date: '2027-03-06', work: true, name: '补班' });
  assert.equal(b.c.pday(p5, '2027-03-06').cap, 80);
  // 需求：改、指定负责人、催 RR、期望、撤出、恢复、改内容、排顺序
  const one = await demand(b, '第一条', [[am, a1.id]]), two = await demand(b, '第二条', [[am, a2.id], [im, i1.id]], {}, 'SE 1'), g1 = targetOf(b, one.id, am), g2 = targetOf(b, two.id, am), g3 = targetOf(b, two.id, im);
  await b.go('产品甲', 'demand.edit', { demandId: one.id }, { name: '第一条（改）' });
  assert.equal(b.state.demands[one.id].name, '第一条（改）');
  await b.go('SE 1', 'demand.owner', { demandIds: [two.id] }, { items: [{ demandId: two.id, byId: id('产品甲') }] });
  assert.equal(b.state.demands[two.id].by, id('产品甲'));
  const ask = await b.go('开发经理甲', 'demand.askRR', { demandId: one.id });
  assert.ok(ask.sent.includes(id('产品甲')));
  await b.no(422, /今日已提醒/, '开发经理甲', 'demand.askRR', { demandId: one.id });
  await b.go('产品甲', 'target.expect', { targetId: g1.id }, { shiftId: a2.id, date: null, reason: '往后放' });
  assert.equal(b.state.targets[g1.id].expect!.shiftId, a2.id);
  await b.go('产品甲', 'target.withdraw', { targetId: g3.id }, { reason: 'iOS 先不做' });
  assert.ok(b.state.targets[g3.id].withdrawn);
  await b.go('产品甲', 'target.restore', { targetId: g3.id });
  assert.ok(!b.state.targets[g3.id].withdrawn);
  await b.go('产品甲', 'content.edit', { contentId: contentsOf(b, one.id)[0].id }, { name: '主体' });
  assert.equal(contentsOf(b, one.id)[0].name, '主体');
  await b.go('开发经理甲', 'plan.order', {}, { order: [two.id, one.id] });
  assert.deepEqual(b.state.order, [two.id, one.id]);
  // 工作：催、一次分几条、改投入、取消、去掉依赖
  const k1 = await part(b, one.id, '开发', '客户端组', 4), k2 = await part(b, two.id, '开发', '客户端组', 2);
  const nag = await b.go('开发经理甲', 'work.ask', { taskIds: [k1.id] });
  assert.ok(nag.sent.includes(id('开发组长甲')));
  await b.go('开发组长甲', 'task.assignMany', { taskIds: [k1.id, k2.id] }, { items: [[k1, '开发 1'], [k2, '开发 2']].map(([k, who]) => ({ taskId: (k as Json).id, groupId: (k as Json).groupId, people: [id(who as string)], count: 1, ownerId: id(who as string), ratio: 100, pd: (k as Json).pd, startOn: b.today })) });
  assert.deepEqual([b.state.tasks[k1.id].people, b.state.tasks[k2.id].people], [[id('开发 1')], [id('开发 2')]]);
  assert.equal(b.c.task[k1.id].end, '2027-03-05');
  await b.go('开发组长甲', 'task.ratio', { taskId: k1.id }, { ratio: 50 });
  assert.equal(used(b, '开发 1', '2027-03-08'), 50);
  await b.go('SE 1', 'need.add', { downTargetIds: [g1.id] }, { upKind: 'task', upId: k2.id, scope: '', cond: '接口可联调' });
  await b.go('SE 1', 'need.remove', { needId: list(b.state.needs)[0].id }, { reason: '不用等' });
  assert.equal(list(b.state.needs).length, 0);
  const off = await b.go('开发组长甲', 'task.cancel', { taskId: k2.id }, { reason: '不做了' });
  assert.ok(off.sent.includes(id('开发 2')));
  assert.equal(used(b, '开发 2', '2027-03-03'), 0);
  // 火车：改规则、常用部件、迁移、删没用过的班
  await b.go('SE 1', 'comp.add', {}, { name: 'Client', project: '端', devGroups: [], testGroups: [] });
  const comp = byName(b.state.components, 'Client').id;
  await b.go('开发经理甲', 'comp.edit', { compId: comp, componentId: comp }, { name: 'Client2', project: '端', devGroups: [byName(b.state.groups, '客户端组').id] });
  assert.equal(b.state.components[comp].name, 'Client2');
  await b.go('开发经理甲', 'train.edit', { trainId: am }, { testPd: 9 });
  assert.equal(b.c.shift[a1.id].testPd, 9);
  await b.go('开发经理甲', 'train.scope', { trainId: am }, { components: [comp], shiftIds: [a2.id] });
  assert.deepEqual([b.state.trains[am].components, b.state.shifts[a2.id].maps.map((m) => m.componentId), b.state.shifts[a1.id].maps], [[comp], [comp], []]);
  await plan1(b, g2.id, a1.id, '提前');
  await b.go('开发经理甲', 'target.migrate', { trainId: am }, { toTrainId: im, toShiftId: i1.id, items: [{ targetId: g1.id, how: '迁移' }, { targetId: g2.id, how: '保留' }], reason: '合到 iOS' });
  assert.deepEqual([b.state.targets[g1.id].trainId, b.state.targets[g1.id].plan, b.state.targets[g2.id].plan], [im, i1.id, a1.id]);
  await b.go('开发经理甲', 'shift.remove', { shiftId: a4.id });
  assert.ok(!b.state.shifts[a4.id]);
  // 加入申请：驳回、撤回、不分组
  const join = (no: string, name: string, roles: string[]) => b.call('/join', no, { name, roles, groupId: null });
  await join('V501', '新人甲', ['开发组长']); await join('V502', '新人乙', ['测试经理']); await join('V503', '新人丙', ['产品']);
  assert.equal((await b.call('/join/withdraw', 'V502', {})).status, 200);
  await b.refresh();
  const applyOf = (empNo: string) => list(b.state.applies).find((one) => one.empNo === empNo)!;
  await b.go('管理员', 'apply.reject', { applyId: applyOf('V501').id }, { reason: '先问组长' });
  await b.go('管理员', 'apply.keep', { applyId: applyOf('V503').id });
  assert.deepEqual([applyOf('V501').status, applyOf('V502').status, applyOf('V503').status], ['已驳回', '已撤回', '已批']);
  // 等级表：提一级马上生效
  await b.no(403, /./, 'SE 1', 'task.ratio', { taskId: k1.id }, { ratio: 25 });
  await b.go('管理员', 'level.set', {}, ({ levels }) => ({ levels: { ...levels, SE: 3 }, reason: 'SE 也管部件' }));
  await b.no(403, /由.+的组长办理/, 'SE 1', 'task.ratio', { taskId: k1.id }, { ratio: 25 }); // 等级高了也不等于管得了别的组
  await b.same();
});
