// 方案第 12 章 A 组：人力、共用工作、提测返修、上车发布。都从空库开始，走真的服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { within } from '../src/plan/ctx.ts';
import { q } from '../src/plan/registry.ts';
import '../src/plan/act.ts';
import { assign, byName, chain, contentsOf, demand, forecast, list, office, part, plan1, shiftsOf, targetOf, train, used, type Board, type Json } from './support/accept.ts';

const finish = (b: Board, who: string, taskId: string) => b.go(who, 'task.finish', { taskId });
const boardIt = (b: Board, shiftId: string, items: Json[], reason = '') => b.go('开发经理甲', 'shift.board', { shiftId }, { items: items.map((one) => ({ how: '上车', nextId: null, ...one })), reason });

test('A08 同一人跨四班 120%，移走 20% 回到 100%，另外三笔不变；多人先共同进度，拆开后一人做完不关整单', async (t) => {
  const b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-25'), im = await train(b, 'iOS 主线', '2027-03-31', { cycle: { kind: '月底' } });
  const at = [[am, shiftsOf(b, am)[0].id, 40], [am, shiftsOf(b, am)[1].id, 30], [im, shiftsOf(b, im)[0].id, 30], [im, shiftsOf(b, im)[1].id, 20]] as const, ids: string[] = [];
  for (const [index, [trainId, shiftId, ratio]] of at.entries()) {
    const one = await demand(b, `第 ${index + 1} 项`, [[trainId, shiftId]]), work = await part(b, one.id, '开发', '客户端组', 4);
    await plan1(b, targetOf(b, one.id, trainId).id, shiftId);
    ids.push(work.id);
    if (index < 3) await assign(b, '开发组长甲', work.id, ['开发 1'], { ratio });
    else {
      // 超过每天上限，要写原因才能存
      await b.no(422, /原因|上限|超/, '开发组长甲', 'task.assign', { taskId: work.id }, { people: [b.id('开发 1')], count: 1, ownerId: b.id('开发 1'), ratio, startOn: b.today });
      await assign(b, '开发组长甲', work.id, ['开发 1'], { ratio, reason: '先顶两天' });
    }
  }
  const day = () => b.c.pday(b.id('开发 1'), b.today);
  assert.deepEqual([day().used, day().items.map((one) => one.ratio).sort()], [120, [20, 30, 30, 40]]);
  const rest = () => JSON.stringify(ids.slice(0, 3).map((id) => [b.state.tasks[id], b.c.task[id]])), before = rest();
  await b.go('开发组长甲', 'task.swap', { taskId: ids[3] }, { toId: b.id('开发 2') });
  assert.deepEqual([day().used, used(b, '开发 2', b.today), rest()], [100, 20, before]);

  // 两人各 50% 做 4 人天：4 个工作日，一份进度
  const both = await demand(b, '两人一起做'), work = await part(b, both.id, '开发', '客户端组', 4);
  await assign(b, '开发组长甲', work.id, ['开发 3', '开发 4'], { ratio: 50 });
  assert.equal(b.c.task[work.id].end, '2027-03-04');
  assert.deepEqual([used(b, '开发 3', '2027-03-04'), used(b, '开发 4', '2027-03-04')], [50, 50]);
  // 拆成各 2 人天，一个 100% 做 2 天，一个 50% 做 4 天
  const had = new Set(Object.keys(b.state.tasks));
  await b.go('开发组长甲', 'task.split', { taskId: work.id }, { rows: [{ personId: b.id('开发 3'), pd: 2, ratio: 100, startOn: b.today }, { personId: b.id('开发 4'), pd: 2, ratio: 50, startOn: b.today }] });
  const mine = (name: string) => list(b.state.tasks).find((one) => one.demandId === both.id && one.state !== '已取消' && one.people.includes(b.id(name)))!;
  assert.deepEqual([b.c.task[mine('开发 3').id].end, b.c.task[mine('开发 4').id].end], ['2027-03-02', '2027-03-04']);
  assert.ok(list(b.state.tasks).some((one) => !had.has(one.id)));
  await b.go('开发 3', 'task.start', { taskId: mine('开发 3').id });
  await b.go('开发 4', 'task.start', { taskId: mine('开发 4').id });
  await b.to('2027-03-02');
  await finish(b, '开发 3', mine('开发 3').id);
  assert.deepEqual([mine('开发 3').state, mine('开发 4').state], ['已完成', '进行中']);
  assert.equal(used(b, '开发 3', '2027-03-03'), 0, '做完的那个人只放自己的');
  assert.equal(used(b, '开发 4', '2027-03-04'), 50);
  await b.same();
});

/** 两列火车共用一个云侧版本：A 3/15 封版、3/9 要；B 3/19 封版、3/15 要（方案 §2.1）。 */
async function cloud(b: Board) {
  const A = await train(b, '火车 A', '2027-03-19'), B = await train(b, '火车 B', '2027-03-25');
  await b.go('开发经理甲', 'comp.add', {}, { name: 'CloudE', project: '云', devGroups: [byName(b.state.groups, '云服务组').id], testGroups: [] });
  await b.go('开发经理甲', 'comp.add', {}, { name: 'Client', project: '端', devGroups: [byName(b.state.groups, '客户端组').id], testGroups: [] });
  const cloudE = byName(b.state.components, 'CloudE').id, client = byName(b.state.components, 'Client').id, a = shiftsOf(b, A)[0], z = shiftsOf(b, B)[0];
  // CloudE 提前 4 天；Client 照这一班统一的 2 天
  for (const shift of [a, z]) {
    await b.go('开发经理甲', 'shift.edit', { shiftId: shift.id }, { lead: 2 });
    await b.go('开发经理甲', 'version.map', { shiftId: shift.id }, { rows: [{ componentId: cloudE, no: '1.0.199.399', lead: 4 }, { componentId: client, no: shift === a ? '9.1' : '19.1', lead: null }] });
  }
  const version = (shiftId: string, componentId: string) => b.state.shifts[shiftId].maps.find((one) => one.componentId === componentId)!.versionId!;
  assert.equal(version(a.id, cloudE), version(z.id, cloudE), '同一个版本两班用，不重复建');
  assert.notEqual(version(a.id, client), version(z.id, client));
  const one = await demand(b, '消息同步', [[A, a.id], [B, z.id]], { rr: 'RR-M' });
  return { A, B, a, z, one, ta: targetOf(b, one.id, A), tb: targetOf(b, one.id, B), cloudE, client, version };
}

test('A09 一班配多个部件版本，一个版本撑两班：按提前量各算各的，取最早的；共用只扣一次，全量测试各班独立', async (t) => {
  const b = await office(t), { a, z, one, ta, tb, cloudE, client, version } = await cloud(b);
  const share = await part(b, one.id, '开发', '云服务组', 5, { componentId: cloudE, versionId: version(a.id, cloudE) });
  const own = await part(b, one.id, '开发', '客户端组', 3, { componentId: client, versionId: version(a.id, client), targetIds: [ta.id] });
  const by = (id: string) => b.c.needsOf(b.state.tasks[id]).map((need) => [need.targetId, need.by]);
  assert.deepEqual([b.c.shift[a.id].seal, b.c.shift[z.id].seal], ['2027-03-15', '2027-03-19']);
  assert.deepEqual(by(share.id), [[ta.id, '2027-03-09'], [tb.id, '2027-03-15']]);
  assert.deepEqual(by(own.id), [[ta.id, '2027-03-11']], '没单独写提前量的照这一班统一的 2 天');
  await assign(b, '开发组长乙', share.id, ['开发 10'], { ratio: 60 });
  assert.equal(used(b, '开发 10', b.today), 60, '给两班用，也只扣一次');
  await plan1(b, ta.id, a.id); await plan1(b, tb.id, z.id);
  assert.equal(used(b, '开发 10', b.today), 60);
  // 两班的全量测试 3/16～3/17 和 3/22～3/23，各安排各的
  const full = async (shiftId: string) => b.go('测试组长甲', 'full.set', { shiftId }, { rows: [{ groupId: byName(b.state.groups, '测试一组').id, kind: '全量测试', pd: 4, people: [{ id: b.id('测试 1'), ratio: 100 }, { id: b.id('测试 2'), ratio: 100 }] }] });
  await full(a.id); await full(z.id);
  assert.deepEqual(['2027-03-16', '2027-03-17', '2027-03-18', '2027-03-22', '2027-03-23'].map((day) => used(b, '测试 1', day)), [100, 100, 0, 100, 100]);
  assert.deepEqual([b.state.shifts[a.id].full[0].pd, b.state.shifts[z.id].full[0].pd], [4, 4]);
});

test('A19 共用的云侧 3/12 才好，A 要 3/9、B 要 3/15：一份工作，只提示 A；B 照走，协调以后期望和历史都在', async (t) => {
  const b = await office(t), { a, z, A, one, ta, tb, cloudE, version } = await cloud(b);
  const share = await part(b, one.id, '开发', '云服务组', 10, { componentId: cloudE, versionId: version(a.id, cloudE) });
  await plan1(b, ta.id, a.id); await plan1(b, tb.id, z.id);
  const reply = await b.go('开发组长乙', 'task.assign', { taskId: share.id }, { people: [b.id('开发 10')], count: 1, ownerId: b.id('开发 10'), ratio: 100, startOn: b.today });
  assert.equal(b.c.task[share.id].end, '2027-03-12');
  assert.deepEqual(b.c.needsOf(b.state.tasks[share.id]).map((need) => [need.targetId, need.ok, need.late]), [[ta.id, false, 3], [tb.id, true, 0]], '只有 A 晚，晚 3 个工作日');
  assert.deepEqual([forecast(b, ta.id), forecast(b, tb.id)], [shiftsOf(b, A)[1].id, z.id]);
  assert.ok(reply.sent.includes(b.id('开发经理甲')), 'A 赶不上，要告诉管这列火车的人');
  await plan1(b, ta.id, shiftsOf(b, A)[1].id, '云侧 3 月 12 日才好');
  const { plan, firstPlan, expect } = b.state.targets[ta.id];
  assert.deepEqual([plan, firstPlan!.shiftId, expect!.shiftId], [shiftsOf(b, A)[1].id, a.id, a.id]);
  assert.equal(b.state.targets[tb.id].plan, z.id);
  assert.equal(list(b.state.tasks).length, 1);
  assert.ok(b.c.needsOf(b.state.tasks[share.id]).every((need) => need.ok), 'A 改期以后都赶得上');
});

test('A10 先依赖 RR，再说清是哪条工作：不重复算；计划晚、预计赶得上，照样提示计划对不上', async (t) => {
  const b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-25'), [a1, a2] = shiftsOf(b, am);
  const up = await demand(b, '云侧接口', [], { rr: 'RR-UP' }), work = await part(b, up.id, '开发', '云服务组', 4), other = await part(b, up.id, '开发', '云服务组', 9, { name: '另一批' });
  const { goal, check } = await chain(b, '下游', am, a1.id, 2, 2);
  await b.go('SE 1', 'need.add', { downTargetIds: [goal.id] }, { upKind: 'rr', upId: 'RR-UP', scope: '同步接口', cond: '接口可联调', blockTaskIds: [check.id] });
  const [need] = list(b.state.needs), links = () => b.c.links.filter((one) => one.needId === need.id);
  assert.deepEqual([links().length, links()[0].coarse, links()[0].planBad], [1, true, false], '还没说清是哪块，不判日期');
  await assign(b, '开发组长乙', work.id, ['开发 10']);
  await assign(b, '开发组长乙', other.id, ['开发 11']);
  await b.go('SE 1', 'need.refine', { needId: need.id }, { upKind: 'task', upId: work.id, reason: '就要这一条' });
  assert.deepEqual([list(b.state.needs).length, links().length, b.state.needs[need.id].past.length], [1, 1, 1], '还是同一条依赖');
  // 3/19 封版，测试 2 天是 3/18～3/19，接口 3/17 要好。上游计划 3/4，对得上
  assert.deepEqual([links()[0].by, links()[0].planBad, links()[0].runBad], ['2027-03-17', false, false]);
  const plans = () => JSON.stringify(b.state.targets), kept = plans();
  await b.go('开发 10', 'task.start', { taskId: work.id });
  await b.go('开发组长乙', 'task.replan', { taskId: work.id }, { end: '2027-03-18', reason: '先做别的' });
  const bad = links()[0];
  assert.deepEqual([bad.planBad, bad.runBad, bad.planEnd! > bad.by!, bad.ready! <= bad.by!], [true, false, true, true], JSON.stringify(bad));
  await b.go('开发 10', 'task.left', { taskId: work.id }, { left: 14, reason: '接口比预想的多' });
  assert.deepEqual([links()[0].planBad, links()[0].runBad, links()[0].ready], [true, true, '2027-03-19']);
  assert.equal(forecast(b, goal.id), a2.id);
  assert.equal(plans(), kept, '只改预计，不动计划');
  await plan1(b, goal.id, a2.id, '等云侧接口');
  assert.ok(links()[0].by! > '2027-04-01');
  assert.deepEqual([links()[0].planBad, links()[0].runBad], [false, false]);
});

test('A11 退回共用的工作，顺带另一列复测：返修只记一次，等的时候放人，各轮都在，发了的不回退', async (t) => {
  const b = await office(t);
  const names = ['一', '二', '三'], trains: string[] = [];
  for (const [index, name] of names.entries()) trains.push(await train(b, `火车${name}`, ['2027-03-10', '2027-03-25', '2027-03-31'][index], { testDays: 1, fixDays: 0 }));
  const shifts = trains.map((id) => shiftsOf(b, id)[0].id);
  const one = await demand(b, '共用改动', trains.map((id, index) => [id, shifts[index]]), { rr: 'RR-C' }), goals = trains.map((id) => targetOf(b, one.id, id));
  for (const [index, goal] of goals.entries()) await plan1(b, goal.id, shifts[index]);
  const dev = await part(b, one.id, '开发', '客户端组', 2), tests: Json[] = [];
  for (const [index, goal] of goals.entries()) tests.push(await part(b, one.id, '测试', '测试一组', 3, { targetIds: [goal.id], name: `验证${names[index]}` }));
  await assign(b, '开发组长甲', dev.id, ['开发 1']);
  for (const [index, who] of ['测试 1', '测试 2', '测试组长甲'].entries()) await assign(b, '测试组长甲', tests[index].id, [who]);
  await b.go('开发 1', 'task.start', { taskId: dev.id });
  await b.to('2027-03-02'); await finish(b, '开发 1', dev.id);
  await b.to('2027-03-03');
  for (const [index, who] of ['测试 1', '测试 2', '测试组长甲'].entries()) await b.go(who, 'task.start', { taskId: tests[index].id });
  await b.to('2027-03-05');
  await b.go('测试 1', 'test.pass', { taskId: tests[0].id }, { report: 'T-1' });
  await b.go('测试组长甲', 'test.pass', { taskId: tests[2].id }, { report: 'T-3' });
  // 第一列 3/9 测试、3/8 封版：上车、发出去
  await b.to('2027-03-08');
  await b.go('开发经理甲', 'target.merge', { targetIds: [goals[0].id] });
  await boardIt(b, shifts[0], [{ targetId: goals[0].id }]);
  await b.to('2027-03-10'); await b.go('开发经理甲', 'shift.release', { shiftId: shifts[0] });
  const shipped = JSON.stringify(b.state.targets[goals[0].id]), old = JSON.stringify(b.state.tasks[dev.id]);
  await b.no(422, /原因/, '测试 2', 'test.reject', { taskId: tests[1].id }, { fixIds: [dev.id], reason: '', left: 1 });
  const back = await b.go('测试 2', 'test.reject', { taskId: tests[1].id }, { fixIds: [dev.id], reason: '丢消息', report: 'T-2', left: 2 });
  assert.ok(back.sent.includes(b.id('开发 1')));
  const fixes = () => list(b.state.tasks).filter((task) => task.phase === '返修');
  assert.equal(fixes().length, 1);
  const [fix] = fixes();
  assert.deepEqual(fix.serves, [goals[1].id], '默认只退回这一列');
  assert.equal(b.state.tasks[tests[1].id].state, '等修复');
  assert.deepEqual([used(b, '测试 2', '2027-03-09'), used(b, '测试 2', '2027-03-10') <= 100, used(b, '开发 1', '2027-03-10')], [100, true, 0], '测过的投入留着，开发没确认前不占人');
  await b.no(422, /上车|发布/, '开发 1', 'fix.confirm', { taskId: fix.id }, { left: 2, startOn: '2027-03-11', ratio: 100, alsoTargetIds: [goals[0].id], retest: {} });
  await b.go('开发 1', 'fix.confirm', { taskId: fix.id }, { left: 2, startOn: '2027-03-11', ratio: 100, alsoTargetIds: [goals[2].id], retest: { [tests[2].id]: 1 } });
  assert.equal(fixes().length, 1, '返修只记一次');
  assert.deepEqual([...fixes()[0].serves].sort(), [goals[1].id, goals[2].id].sort());
  // 3/11、3/12 修，修的时候测试的人空着；3/15 起复测
  assert.deepEqual([used(b, '开发 1', '2027-03-11'), used(b, '测试 2', '2027-03-11'), used(b, '测试 2', '2027-03-12'), used(b, '测试 2', '2027-03-15')], [100, 0, 0, 100]);
  await b.to('2027-03-11'); await b.go('开发 1', 'task.start', { taskId: fix.id });
  await b.to('2027-03-12'); await finish(b, '开发 1', fix.id);
  await b.to('2027-03-15');
  const again = (goal: Json) => list(b.state.tasks).find((task) => task.phase === '测试' && task.serves.includes(goal.id) && task.state !== '已完成')!;
  for (const [index, who] of [[1, '测试 2'], [2, '测试组长甲']] as const) { const task = again(goals[index]); assert.ok(task, `第 ${index + 1} 列要复测`); await b.go(who, 'task.start', { taskId: task.id }); await b.go(who, 'test.pass', { taskId: task.id }, { report: `T-${index + 1}b` }); }
  assert.deepEqual(list(b.state.rounds).map((round) => [round.result, round.report, round.no]).sort(), [['退回', 'T-2', 1], ['通过', 'T-1', 1], ['通过', 'T-2b', 2], ['通过', 'T-3', 1], ['通过', 'T-3b', 2]].sort());
  assert.equal(JSON.stringify(b.state.targets[goals[0].id]), shipped, '发了的不动');
  assert.equal(JSON.stringify(b.state.tasks[dev.id]), old, '原来的完成记录不动');
  await b.same();
});

test('A12 同班两项：合入了还在测的能上车，测完了没合入的不能；上车不放人，发布只算上车的', async (t) => {
  const b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-25'), [a1, a2] = shiftsOf(b, am);
  const one = await demand(b, '两项', [], { rr: 'RR-2', contents: ['先合的', '先测的'].map((name) => ({ name, targets: [{ trainId: am, shiftId: a1.id, date: null }] })) });
  const [c1, c2] = contentsOf(b, one.id), first = targetOf(b, one.id, am, '先合的'), second = targetOf(b, one.id, am, '先测的');
  const testing = await part(b, one.id, '测试', '测试一组', 20, { contentId: c1.id, targetIds: [first.id] }), tested = await part(b, one.id, '测试', '测试一组', 1, { contentId: c2.id, targetIds: [second.id] });
  await assign(b, '测试组长甲', testing.id, ['测试 1']); await assign(b, '测试组长甲', tested.id, ['测试 2']);
  await plan1(b, first.id, a1.id); await plan1(b, second.id, a1.id);
  await b.go('测试 1', 'task.start', { taskId: testing.id }); await b.go('测试 2', 'task.start', { taskId: tested.id });
  await b.go('测试 2', 'test.pass', { taskId: tested.id }, { report: 'T-2' });
  await b.go('开发经理甲', 'target.merge', { targetIds: [first.id] });
  await b.no(422, /封版/, '开发经理甲', 'shift.board', { shiftId: a1.id }, { items: [{ targetId: first.id, how: '上车', nextId: null }] });
  await b.to('2027-03-19');
  // 选“上车”就是确认代码已合入，所以没登记合入的那项默认是“先不定”，测完了也一样
  const pre = b.fill('开发经理甲', 'shift.board', { shiftId: a1.id }, {}).items as Json[];
  assert.deepEqual([first, second].map((goal) => pre.find((item) => item.targetId === goal.id)!.how), ['上车', '先不定']);
  await boardIt(b, a1.id, [{ targetId: first.id }, { targetId: second.id, how: '不上' }], '没合入');
  assert.ok(b.state.targets[first.id].board && !b.state.targets[second.id].board);
  assert.deepEqual([forecast(b, second.id), b.state.targets[second.id].plan], [a2.id, a1.id], '预计跟着走，计划不自己变');
  assert.deepEqual([b.state.tasks[testing.id].state, used(b, '测试 1', '2027-03-22')], ['进行中', 100], '上车不放人');
  await b.to('2027-03-25');
  await b.no(422, /晚于今日/, '开发经理甲', 'shift.release', { shiftId: a1.id }, { on: '2027-03-26' });
  await b.no(422, /原因/, '开发经理甲', 'shift.release', { shiftId: a1.id }, { on: '2027-03-24' });
  await b.go('开发经理甲', 'shift.release', { shiftId: a1.id });
  assert.deepEqual([b.state.targets[first.id].released, b.state.targets[second.id].released ?? null], [{ shiftId: a1.id, on: '2027-03-25' }, null]);
  assert.equal(b.state.tasks[testing.id].state, '进行中', '发布也不替人点完成');
  const { total, released } = b.c.demandProgress(one.id) as Json;
  assert.deepEqual([total, released], [2, 1]);
});

test('A13 补丁修原来的 RR、提前带一条新需求；专项和临时事务可以不要 RR；人力都算上', async (t) => {
  const b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-10', { testDays: 1, fixDays: 0 }), [a1, a2] = shiftsOf(b, am);
  const ship = async (goal: Json, shiftId: string, on: string) => { await b.go('开发经理甲', 'target.merge', { targetIds: [goal.id] }); await b.to(b.c.shift[shiftId].seal); await boardIt(b, shiftId, [{ targetId: goal.id }]); await b.to(on); await b.go('开发经理甲', 'shift.release', { shiftId }); };
  const one = await demand(b, '原来的', [[am, a1.id]], { rr: 'RR-3' }), goal = targetOf(b, one.id, am);
  await plan1(b, goal.id, a1.id);
  await ship(goal, a1.id, '2027-03-10');
  const first = JSON.stringify(b.state.targets[goal.id]);
  await b.go('开发经理甲', 'shift.patch', { trainId: am }, { no: '9.1.1', release: '2027-03-18', repairOf: a1.id });
  const patch = list(b.state.shifts).find((shift) => shift.kind === '补丁')!;
  // 修复是同一个 RR 的一项新内容
  await b.go('产品甲', 'content.add', { demandId: one.id }, { name: '闪退修复', targets: [{ trainId: am, shiftId: patch.id, date: null }] });
  const repair = targetOf(b, one.id, am, '闪退修复');
  const fresh = await demand(b, '新需求', [[am, a2.id]], { rr: 'RR-4' }), early = targetOf(b, fresh.id, am);
  await plan1(b, early.id, a2.id);
  await plan1(b, repair.id, patch.id);
  const work = await part(b, one.id, '开发', '客户端组', 2, { contentId: contentsOf(b, one.id).find((c) => c.name === '闪退修复')!.id, targetIds: [repair.id] });
  await assign(b, '开发组长甲', work.id, ['开发 1'], { ratio: 50 });
  const special = await demand(b, '安全整改', [[am, patch.id]], { kind: '专项' }), chore = await demand(b, '机房搬迁', [], { kind: '临时事务', noTrain: true, dueOn: '2027-03-31' });
  const move = await part(b, chore.id, '开发', '客户端组', 3);
  await assign(b, '开发组长甲', move.id, ['开发 1'], { ratio: 50, startOn: '2027-03-11' });
  const sp = targetOf(b, special.id, am);
  await plan1(b, sp.id, patch.id);
  assert.equal(used(b, '开发 1', '2027-03-11'), 100, '补丁和临时事务的人力都算');
  await b.go('开发经理甲', 'target.merge', { targetIds: [repair.id, early.id, sp.id] });
  await b.to(b.c.shift[patch.id].seal);
  // 新需求计划在下一班，已经合入：经理挑进补丁这一班，专项没有 RR 也能上
  await boardIt(b, patch.id, [repair, early, sp].map((k) => ({ targetId: k.id })), '提前带上');
  await b.to('2027-03-18'); await b.go('开发经理甲', 'shift.release', { shiftId: patch.id });
  assert.equal(JSON.stringify(b.state.targets[goal.id]), first, '第一次交付的记录不动');
  assert.deepEqual([b.state.targets[early.id].plan, b.state.targets[early.id].released!.shiftId], [a2.id, patch.id]);
  const say = (shiftKind?: string): Json => within(b.ctx('开发经理甲'), () => q.analysis({ from: '2027-01-01', to: '2027-12-31', shiftKind })) as Json;
  assert.deepEqual([say('常规').shift.text, say('补丁').shift.text, say().shift.text], ['1/1', '1/1', '2/2'], '补丁单独统计');
  await b.same();
});

test('A14 发布以后给同一个 RR 加范围：目标、内容、RR 各汇总各的，以前的报告不变', async (t) => {
  const b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-10', { testDays: 1, fixDays: 0 }), [a1, a2] = shiftsOf(b, am);
  const one = await demand(b, '收藏夹', [[am, a1.id]], { rr: 'RR-5' }), goal = targetOf(b, one.id, am);
  await plan1(b, goal.id, a1.id);
  await b.go('开发经理甲', 'target.merge', { targetIds: [goal.id] });
  await b.to('2027-03-08'); await boardIt(b, a1.id, [{ targetId: goal.id }]);
  await b.to('2027-03-10');
  const sent = await b.go('开发经理甲', 'shift.release', { shiftId: a1.id });
  assert.ok(sent.sent.includes(b.id('产品甲')));
  const say = (): Json => { const { target, content } = within(b.ctx('产品甲'), () => q.analysis({ from: '2027-03-01', to: '2027-03-10' })) as Json; return [target.text, content.text]; };
  assert.deepEqual([say(), (b.c.demandProgress(one.id) as Json).allOn], [['1/1', '1/1'], '2027-03-10']);
  await b.go('产品甲', 'content.add', { demandId: one.id }, { name: '分组', targets: [{ trainId: am, shiftId: a2.id, date: null }] });
  assert.equal(list(b.state.demands).length, 1);
  const { total, released, contents, allOn } = b.c.demandProgress(one.id) as Json;
  assert.deepEqual([total, released, contents, allOn], [2, 1, 2, null]);
  assert.deepEqual(say(), ['1/1', '1/1'], '以前那段的报告不变');
  assert.equal(b.state.targets[goal.id].released!.on, '2027-03-10');
});
