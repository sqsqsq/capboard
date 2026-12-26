// 方案第 12 章 A 组：需求、排期、预计。都从空库开始，走真的服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assign, chain, contentsOf, demand, forecast, list, office, part, shiftNo, shiftsOf, targetOf, train, used } from './support/accept.ts';

const why = { reason: '和产品协商一致' };

test('A01 V-03 L2 L3 没接平台：先提需求、估算、分人、开工，封版前补上 RR 才能上车', async (t) => {
  const b = await office(t);
  assert.equal(b.platform, null);
  const am = await train(b, 'Android 主线', '2027-03-25'), [march] = shiftsOf(b, am);
  // 发布 3/25（周四），修复 1 天 3/24，全量测试 3/22～3/23，所以 3/19 封版
  assert.deepEqual([b.c.shift[march.id].seal, b.c.shift[march.id].testFrom, b.c.shift[march.id].testTo], ['2027-03-19', '2027-03-22', '2027-03-23']);
  const made = await b.go('产品甲', 'demand.create', {}, { name: '语音转文字', contents: [{ name: '', targets: [{ trainId: am, shiftId: march.id, date: null }] }] });
  assert.ok(made.changes.some((line: string) => /RR/.test(line)), `没提示缺 RR：${made.changes}`);
  const id = list(b.state.demands)[0].id, goal = targetOf(b, id, am);
  const dev = await part(b, id, '开发', '客户端组', 4);
  assert.equal(used(b, '开发 1', '2027-03-01'), 0, '分工不占人');
  await assign(b, '开发组长甲', dev.id, ['开发 1'], { ratio: 50 });
  await b.go('开发 1', 'task.start', { taskId: dev.id });
  // 4 人天，每天一半，8 个工作日：3/1～3/10
  assert.deepEqual([b.c.task[dev.id].end, used(b, '开发 1', '2027-03-10'), used(b, '开发 1', '2027-03-11')], ['2027-03-10', 50, 0]);
  await b.go('开发经理甲', 'plan.set', { items: [{ targetId: goal.id }] }, { items: [{ targetId: goal.id, shiftId: march.id }] });
  await b.to('2027-03-10');
  await b.go('开发 1', 'task.finish', { taskId: dev.id });
  await b.go('开发经理甲', 'target.merge', { targetIds: [goal.id] });
  await b.to('2027-03-19');
  const board = { items: [{ targetId: goal.id, how: '上车', nextId: null }] };
  await b.no(422, /RR/, '开发经理甲', 'shift.board', { shiftId: march.id }, board);
  await b.go('产品甲', 'demand.bindRR', { demandId: id }, { rrNo: 'RR-1' });
  await b.go('开发经理甲', 'shift.board', { shiftId: march.id }, board);
  assert.equal(b.state.targets[goal.id].board!.shiftId, march.id);
  assert.deepEqual(b.state.tasks[dev.id].segs.map(({ from, to }) => [from, to]), [['2027-03-01', '2027-03-10']], '开工到完成的投入照实留着');
  await b.same();
});

test('A03 同月两班并行，再加一次临时补丁：日期、测试、众测各算各的，常规班次不动', async (t) => {
  const b = await office(t);
  const id = await train(b, '桌面端', '2027-03-19', { cycle: { kind: '每几周', weeks: 2, weekday: 5 }, firstNo: '1.0', testDays: 1 });
  assert.deepEqual(shiftsOf(b, id).map((one) => [one.no, b.c.shift[one.id].release]), [['1.0', '2027-03-19'], ['1.1', '2027-04-02'], ['1.2', '2027-04-16'], ['1.3', '2027-04-30']]);
  const before = JSON.stringify(shiftsOf(b, id).map((one) => b.c.shift[one.id]));
  await b.go('开发经理甲', 'shift.patch', { trainId: id }, { no: '1.1.1', release: '2027-04-09', repairOf: shiftNo(b, id, '1.1').id, testDays: 2, testPd: 1, crowd: true, crowdDays: 1, fixDays: 0 });
  const patch = shiftNo(b, id, '1.1.1'), day = b.c.shift[patch.id];
  // 4/9 发布，前一个工作日众测 4/8，全量测试 4/6～4/7（4/3～4/5 清明），4/2 封版
  assert.deepEqual([patch.kind, day.release, day.crowdFrom, day.testFrom, day.testTo, day.seal, day.testPd], ['补丁', '2027-04-09', '2027-04-08', '2027-04-06', '2027-04-07', '2027-04-02', 1]);
  assert.equal(JSON.stringify(shiftsOf(b, id).filter((one) => one.kind === '常规').map((one) => b.c.shift[one.id])), before, '常规班次变了');
  await b.go('开发经理甲', 'shift.add', { trainId: id });
  assert.equal(b.c.shift[shiftsOf(b, id).at(-1)!.id].release, '2027-05-14', '后面照原来的两周一班接着排');
});

test('A04 停用维护线：先统一迁到主线一班，再逐条改；历史不动，能恢复，归档不丢', async (t) => {
  const b = await office(t);
  const old = await train(b, '维护线', '2027-03-25', { firstNo: '8.1' }), main = await train(b, '主线', '2027-03-31', { cycle: { kind: '月底' } });
  const [o1, o2] = shiftsOf(b, old), [, m2, m3] = shiftsOf(b, main);
  const names = ['甲项', '乙项', '丙项', '丁项'], ids: string[] = [];
  for (const name of names) {
    const one = await demand(b, name, [[old, o1.id]]), goal = targetOf(b, one.id, old);
    await b.go('开发经理甲', 'plan.set', { items: [{ targetId: goal.id }] }, { items: [{ targetId: goal.id, shiftId: o1.id }] });
    ids.push(goal.id);
  }
  const work = await part(b, b.c.demandOf(ids[0]).id, '开发', '客户端组', 3);
  await assign(b, '开发组长甲', work.id, ['开发 1']);
  await b.go('开发 1', 'task.start', { taskId: work.id });
  await b.to('2027-03-02');
  const items = [{ targetId: ids[0], how: '迁移' }, { targetId: ids[1], how: '迁移', shiftId: m3.id }, { targetId: ids[2], how: '保留' }, { targetId: ids[3], how: '撤出' }];
  await b.no(422, /原因/, '开发经理甲', 'train.stop', { trainId: old }, { toTrainId: main, toShiftId: m2.id, items });
  await b.go('开发经理甲', 'train.stop', { trainId: old }, { toTrainId: main, toShiftId: m2.id, items, reason: '并入主线' });
  const { state } = b, goal = (index: number) => state.targets[ids[index]];
  assert.equal(state.trains[old].status, '停用');
  assert.deepEqual([goal(0).trainId, goal(0).plan, goal(1).plan, goal(2).trainId, goal(2).plan], [main, m2.id, m3.id, old, o1.id]);
  assert.ok(goal(3).withdrawn);
  for (const index of [0, 1]) {
    assert.equal(goal(index).firstPlan!.shiftId, o1.id, '首次计划要留着');
    assert.equal(goal(index).plans.at(-1)!.reason, '并入主线');
  }
  assert.deepEqual(state.tasks[work.id].segs[0].from, '2027-03-01');
  assert.equal(used(b, '开发 1', '2027-03-02'), 100, '共用的那份工作只算一次');
  await b.no(422, /停用/, '产品甲', 'demand.create', {}, { name: '新的', contents: [{ name: '', targets: [{ trainId: old, shiftId: o2.id, date: null }] }] });
  await b.go('开发经理甲', 'train.resume', { trainId: old });
  assert.equal(b.state.trains[old].status, '运行');
  await b.go('开发经理甲', 'target.withdraw', { targetId: ids[2] }, { reason: '不做了' });
  await b.no(422, /先停用/, '开发经理甲', 'train.archive', { trainId: old });
  await b.go('开发经理甲', 'train.stop', { trainId: old }, { reason: '不再维护' });
  await b.go('开发经理甲', 'train.archive', { trainId: old });
  assert.equal(b.state.trains[old].status, '归档');
  assert.ok(b.state.shifts[o1.id] && b.state.targets[ids[2]].plans.length, '归档以后记录都在');
  await b.no(422, /记录/, '开发经理甲', 'train.remove', { trainId: old });
  await b.same();
});

test('A05 同一个 RR 先后补三项内容，跨列、跨班、同班多项，都不用拆 RR', async (t) => {
  const b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-25'), im = await train(b, 'iOS 主线', '2027-03-31', { cycle: { kind: '月底' }, managers: undefined });
  const [a1, a2] = shiftsOf(b, am), [i1, i2] = shiftsOf(b, im);
  const one = await demand(b, '统一消息', [], { rr: 'RR-A', contents: [{ name: '基础收发', targets: [{ trainId: am, shiftId: a1.id, date: null }, { trainId: im, shiftId: i1.id, date: null }] }] });
  await b.go('产品甲', 'content.add', { demandId: one.id }, { name: '多端同步', targets: [{ trainId: am, shiftId: a1.id, date: null }, { trainId: im, shiftId: i2.id, date: null }] });
  await b.go('SE 1', 'content.add', { demandId: one.id }, { name: '消息撤回', targets: [{ trainId: am, shiftId: null, date: null }, { trainId: im, shiftId: null, date: null }] });
  assert.deepEqual(contentsOf(b, one.id).map((k) => k.name), ['基础收发', '多端同步', '消息撤回']);
  assert.equal(list(b.state.targets).length, 6);
  assert.equal(list(b.state.demands).length, 1);
  await b.no(422, /RR-A 已关联/, '产品甲', 'demand.create', {}, { name: '另一条', rr: 'RR-A' });
  const plan = (content: string, trainId: string, shiftId: string) => ({ targetId: targetOf(b, one.id, trainId, content).id, shiftId });
  // 同列跨班（Android 3 月、4 月），同班多项（3 月两项）
  const items = [plan('基础收发', am, a1.id), plan('多端同步', am, a1.id), plan('消息撤回', am, a2.id), plan('基础收发', im, i1.id)];
  await b.go('开发经理甲', 'plan.set', { items: items.map(({ targetId }) => ({ targetId })) }, { items });
  const { total, unplanned, contents, allOn } = b.c.demandProgress(one.id);
  assert.deepEqual({ total, unplanned, contents, allOn }, { total: 6, unplanned: 2, contents: 3, allOn: null }, '还有两个没排期，不能给全部发布的日子');
});

test('A06 产品只给部分期望，SE 又补一项，先排一部分；没给期望的不算冲突，协商以后留下差异', async (t) => {
  const b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-25'), [a1, a2] = shiftsOf(b, am);
  const one = await demand(b, '消息免打扰', [], { contents: [{ name: '开关', targets: [{ trainId: am, shiftId: a1.id, date: null }] }] });
  await b.go('SE 1', 'content.add', { demandId: one.id }, { name: '定时', targets: [{ trainId: am, shiftId: null, date: null }] });
  const first = targetOf(b, one.id, am, '开关'), second = targetOf(b, one.id, am, '定时');
  assert.equal(second.expect, null);
  // 没期望的先排：不用写原因，也不提“晚于期望”
  const free = await b.preview('开发经理甲', 'plan.set', { items: [{ targetId: second.id }] }, { items: [{ targetId: second.id, shiftId: a2.id }] });
  assert.equal(free.needReason, '');
  assert.ok(!free.warnings.some((line: string) => /晚于产品期望/.test(line)), String(free.warnings));
  assert.equal(b.state.targets[second.id].plan, null, '预览不落库');
  const late = await b.preview('开发经理甲', 'plan.set', { items: [{ targetId: first.id }] }, { items: [{ targetId: first.id, shiftId: a2.id }] });
  // 3/25 → 4/23，自然日 29 天
  assert.ok(late.warnings.some((line: string) => /晚于产品期望 29 天/.test(line)), String(late.warnings));
  await b.go('开发经理甲', 'plan.set', { items: [{ targetId: first.id }] }, { items: [{ targetId: first.id, shiftId: a2.id }], reason: '协商推后' });
  const saved = b.state.targets[first.id];
  assert.deepEqual([saved.plan, saved.expect!.shiftId, saved.agreedOn], [a2.id, a1.id, '2027-03-01'], '期望照原样留着，写明哪天说定的');
  assert.equal(b.c.demandProgress(one.id).unplanned, 1);
  assert.equal(b.c.demandProgress(one.id).allOn, null, '有没排期的，不报全部日期');
});

test('A07 V-08 进度提前、延期、恢复，再正式改期：预计跟着变，计划只由经理改，首次计划一直在', async (t) => {
  const b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-25'), [a1, a2] = shiftsOf(b, am);
  const { goal, dev, check } = await chain(b, '深色模式', am, a2.id, 4, 2);
  // 开发 3/1～3/4，测试 3/5、3/8
  assert.deepEqual([b.c.task[dev.id].end, b.c.task[check.id].start, b.c.task[check.id].end], ['2027-03-04', '2027-03-05', '2027-03-08']);
  assert.deepEqual([forecast(b, goal.id), b.c.target[goal.id].early], [a2.id, a1.id], '赶得上更早的班只提示，预计还是计划那一班');
  await b.go('开发经理甲', 'plan.set', { items: [{ targetId: goal.id }] }, { items: [{ targetId: goal.id, shiftId: a1.id }], reason: '提前' });
  await b.go('开发 1', 'task.start', { taskId: dev.id });
  // 班次因此推迟的，不写原因存不进
  await b.no(422, /预计班次推迟.*请填写原因/, '开发 1', 'task.left', { taskId: dev.id }, { left: 14 });
  const save = await b.go('开发 1', 'task.left', { taskId: dev.id }, { left: 14, reason: '接口比预想的多' });
  // 3/2 起 14 个工作日，3/19 做完；测试到 3/23，3/19 封版赶不上
  assert.equal(b.c.task[dev.id].end, '2027-03-19');
  assert.equal(b.c.task[check.id].end, '2027-03-23');
  assert.equal(forecast(b, goal.id), a2.id);
  assert.equal(b.state.targets[goal.id].plan, a1.id, '计划不自己变');
  assert.ok(save.sent.includes(b.id('开发经理甲')), `没有告诉管这列火车的人：${save.sent}`);
  await b.go('开发 1', 'task.left', { taskId: dev.id }, { left: 2 });
  assert.equal(forecast(b, goal.id), a1.id, '赶上来了，预计回到计划');
  await b.no(422, /原因/, '开发经理甲', 'plan.set', { items: [{ targetId: goal.id }] }, { items: [{ targetId: goal.id, shiftId: a2.id }], reason: '' });
  await b.go('开发经理甲', 'plan.set', { items: [{ targetId: goal.id }] }, { items: [{ targetId: goal.id, shiftId: a2.id }], ...why });
  const saved = b.state.targets[goal.id];
  assert.deepEqual([saved.firstPlan!.shiftId, saved.firstPlan!.release, saved.plans.map((one) => one.shiftId)], [a2.id, '2027-04-23', [a2.id, a1.id, a2.id]]);
  await b.same();
});
