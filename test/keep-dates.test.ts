// 1.2.0 说明书第 13 章带具体日子的用例，在升级以后的 D1（3 月 4 日）上再排一遍：开始日、做完日、班次、余量都写死。
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act } from '../src/plan/act.ts';
import type { Day, Id } from '../src/plan/types.ts';
import { d1, type Board } from './support/keep.ts';

type Json = Record<string, any>;
const [boss, se, lead, tester, pm] = ['开发经理乙', 'SE 组长甲', '开发组长甲', '测试组长甲', '产品甲'].map((name) => `姓名:${name}`) as [Id, Id, Id, Id, Id];
const crew = (n: number) => [6, 7, 8, 5].slice(0, n).map((one) => `姓名:开发 ${one}`);
const [dev, check, help] = ['SW-0006-1', 'SW-0006-2', 'SW-0006-3'], goal = 'G-SW-0006';
const span = (b: Board, ...ids: Id[]) => ids.map((id) => { const { start, end } = b.c.task[id]; return [start, end].map((day) => day && day.slice(5)).join('～'); });
/** 这几天每天剩几个人。 */
const left = (b: Board, group: Id, from: Day, to: Day) => b.c.cal.range(from, to).map((day) => { const { cap, used } = b.c.gday(group, day); return (cap - used) / 100; });
/** 页面上边填边算的那份预览。 */
const look = (b: Board, who: Id, type: string, payload: Json, set: Json | ((vals: any) => Json) = {}) => b.see(who, () => { const { vals } = act.form(type, payload) as Json; return act.preview(type, { ...payload, ...vals, ...typeof set === 'function' ? set(vals) : set }) as Json; });
/** 给一条需求加几条任务，按加的顺序返回编号。 */
async function add(b: Board, demandId: Id, rows: Json[]): Promise<Id[]> {
  const had = new Set(Object.keys(b.state.tasks)), targetIds = b.c.targetsOfDemand(demandId).map(({ id }) => id);
  await b.go(se, 'work.split', { demandId }, ({ rows: old }) => ({ rows: [...old.filter(({ id }: Json) => id), ...rows.map((row) => ({ phase: '开发', targetIds, componentId: null, versionId: null, scope: '', ...row, id: null }))] }));
  const more = Object.values(b.state.tasks).filter(({ id }) => !had.has(id));
  return rows.map(({ name }) => more.find((task) => task.name === name)!.id);
}
/** 新提一条需求，返回需求和目标的编号。 */
async function ask(b: Board, name: string): Promise<[Id, Id]> {
  await b.go(pm, 'demand.create', {}, { name, contents: [{ name: '', targets: [{ trainId: Object.keys(b.state.trains)[0] }] }] });
  const { id } = Object.values(b.state.demands).find((one) => one.name === name)!;
  return [id, b.c.targetsOfDemand(id)[0]!.id];
}
/** SW-0006 三条分到开发甲组、测试、开发甲组。 */
const share = (b: Board) => b.go(se, 'work.split', { demandId: 'SW-0006' }, ({ rows }) => ({ rows: rows.slice(0, 3).map((row: Json, i: number) => ({ ...row, groupId: ['P-001', 'P-002', 'P-001'][i], pd: [15, 3, null][i] })) }));
/** 分好组，再把开发分给几个人。 */
async function split(b: Board, n: number, pd: number, startOn: Day) {
  await share(b);
  await b.go(lead, 'task.assign', { taskId: dev }, { people: crew(n), ownerId: crew(1)[0], ratio: 100, pd, startOn });
}
/** K-02 排好：三个人，27.03。 */
async function k02(b: Board) {
  await split(b, 3, 15, '2027-03-04');
  await b.go(tester, 'task.assign', { taskId: check });
  await b.go(lead, 'task.assign', { taskId: help }, { people: crew(3), ownerId: crew(1)[0], ratio: 100 });
  await b.go(boss, 'plan.set', {}, { items: [{ targetId: goal, shiftId: '27.03' }] });
}

/** 几个人、几人天、哪天开始 → 开发起止、测试起止（用默认的人和日子）、最早上哪一班。 */
const row = (n: number, pd: number, startOn: Day, made: string, tried: string, shift: string) => async (t: TestContext) => {
  const b = await d1(t);
  await split(b, n, pd, startOn);
  await b.go(tester, 'task.assign', { taskId: check });
  assert.deepEqual([...span(b, dev, check, help), b.c.target[goal].earliest], [made, tried, tried, shift]);
};
test('S-02 K-02 三个人 5 天，接着测 3 天：3 月 15 日做完，最早上 27.03', row(3, 15, '2027-03-04', '03-04～03-10', '03-11～03-15', '27.03'));
test('K-03 晚一天开始，测试等到 3 月 19 日才有人：落到 27.04', row(3, 15, '2027-03-05', '03-05～03-11', '03-19～03-23', '27.04'));
test('K-04 两个人 8 天：落到 27.04', row(2, 16, '2027-03-04', '03-04～03-15', '03-19～03-23', '27.04'));
test('K-05 一个人 15 天：落到 27.04', row(1, 15, '2027-03-04', '03-04～03-24', '03-25～03-29', '27.04'));
test('K-06 四个人凑齐要到 3 月 11 日：落到 27.04', row(4, 16, '2027-03-11', '03-11～03-16', '03-19～03-23', '27.04'));

test('K-06 四个人的默认开始日是凑得齐的 3 月 11 日；硬从 3 月 4 日开始要写原因', async (t) => {
  const b = await d1(t);
  await share(b);
  assert.equal(b.form(lead, 'task.assign', { taskId: dev, people: crew(4), pd: 16 }).vals.startOn, '2027-03-11');
  await b.no(/负载将超出上限，请填写原因/, lead, 'task.assign', { taskId: dev }, { people: crew(4), ownerId: crew(1)[0], pd: 16, startOn: '2027-03-04' });
});

test('S-10 开始以后一直没更新剩余：完成日和班次不变，剩余一天扣三人天；排上以后组里每天剩几个人', async (t) => {
  const b = await d1(t);
  await k02(b);
  assert.deepEqual(left(b, 'P-001', '2027-03-04', '2027-03-15'), [0, 0, 0, 0, 0, 1, 1, 1]);
  await b.go(crew(1)[0]!, 'task.start', { taskId: dev });
  await b.to('2027-03-08');
  const { yesterday, after } = b.form(crew(1)[0]!, 'task.left', { taskId: dev }).opts.split;
  assert.deepEqual([yesterday, after], [9, 6]);
  assert.deepEqual([...span(b, dev, check), b.c.target[goal].forecast], ['03-04～03-10', '03-11～03-15', '27.03']);
});

test('S-07 开始日填在节假日，从下一个工作日算', async (t) => {
  const b = await d1(t, '2026-12-15');
  await split(b, 1, 5, '2027-01-02');
  assert.deepEqual(span(b, dev), ['01-04～01-08']);
});

test('S-09 做到最后一班封版以后：有完成日，没有班次，写后续班次待安排', async (t) => {
  const b = await d1(t);
  await split(b, 1, 200, '2027-03-04');
  await b.go(boss, 'plan.set', {}, { items: [{ targetId: goal, shiftId: '27.03' }] });
  assert.deepEqual([...span(b, dev), b.c.target[goal].forecast], ['03-04～12-20', null]);
  assert.match(JSON.stringify(b.see(boss, (q) => q.demand('SW-0006'))), /预计延期，计划 27\.03，后续班次待安排：[^"]*12 月 20 日完成/);
});

test('H-10 粗算 15 人天：最早可能赶上 27.04，说清哪天封版；只算不写', async (t) => {
  const b = await d1(t), before = await b.s.store.currentVersion();
  const set = { name: '粗算', contents: [{ name: '', targets: [{ trainId: Object.keys(b.state.trains)[0] }] }], rough: { dev: 15, test: null } };
  assert.equal(look(b, pm, 'demand.create', {}, set).rough, '按现有安排，最早可能赶上 27.04（4 月 13 日封版），仅供参考');
  await b.preview(pm, 'demand.create', {}, set);
  assert.equal(await b.s.store.currentVersion(), before);
});

test('V-11 按人数的组：默认排到有人手的 3 月 11 日；3 月 4 日人手不够要写原因；不能点名', async (t) => {
  const b = await d1(t), [id] = await add(b, 'SW-0006', [{ name: '接入', groupId: 'P-007', pd: 1 }]);
  const { vals, opts } = b.form(boss, 'task.assign', { taskId: id });
  assert.deepEqual([vals.startOn, vals.people, opts.people], ['2027-03-11', [], []]);
  await b.no(/负载将超出上限，请填写原因/, boss, 'task.assign', { taskId: id }, { startOn: '2027-03-04' });
  await b.no(/接入组按人数安排，不指定具体人员/, boss, 'task.assign', { taskId: id }, { people: ['姓名:接入组长甲'] });
  await b.go(boss, 'task.assign', { taskId: id });
  assert.deepEqual([...span(b, id!), ...left(b, 'P-007', '2027-03-11', '2027-03-11')], ['03-11～03-11', 0]);
});

test('V-09 一次分两条抢同一个组：第二条自动排到第一条后面；两条配合测试单看都够、合起来 1.2 人不够，要写原因', async (t) => {
  const b = await d1(t), half = ({ items }: Json) => ({ items: items.map((one: Json) => ({ ...one, count: 1, ratio: 60 })) }), [id] = await ask(b, '两条接入');
  const two = await add(b, id, ['接入一', '接入二'].map((name) => ({ name, groupId: 'P-007', pd: 1.2 })));
  await b.go(boss, 'task.assignMany', { taskIds: two }, half);
  assert.deepEqual(span(b, ...two), ['03-11～03-12', '03-15～03-16']);
  const [tried] = await add(b, id, [{ name: '接入测试', phase: '测试', groupId: 'P-002', pd: 1 }]);
  await b.go(tester, 'task.assign', { taskId: tried }, { startOn: '2027-03-19' });
  const helps = await add(b, id, ['配合一', '配合二'].map((name) => ({ name, phase: '配合测试', groupId: 'P-007', pd: null, after: [tried] })));
  assert.match(JSON.stringify(look(b, boss, 'task.assignMany', { taskIds: helps }, half).warnings), /接入组：3 月 19 日投入 0 人 → 1\.2 人，约缺 0\.2 人/);
  await b.no(/负载将超出上限，请填写原因/, boss, 'task.assignMany', { taskIds: helps }, half);
});

/** 急需求：开发 12 人天，测试 2 人天，开发跟着配合测试。 */
async function urgent(b: Board): Promise<[Id, Id[]]> {
  const [id, target] = await ask(b, '急需求');
  const ids = await add(b, id, [{ name: '急开发', groupId: 'P-001', pd: 12 }, { name: '急测试', phase: '测试', groupId: 'P-002', pd: 2 }]);
  return [target, [...ids, ...await add(b, id, [{ name: '急配合', phase: '配合测试', groupId: 'P-001', pd: null, after: [ids[1]] }])]];
}

test('K-14 让路：急需求插到前面上 27.03，新事务让到 27.04，两条的日子和各组余量一起看得到；预览不写入', async (t) => {
  const b = await d1(t);
  await k02(b);
  const [target, ids] = await urgent(b), why = '急需求客户要求 3 月上线';
  assert.deepEqual([span(b, ids[0]!)[0]!.slice(0, 5), b.c.target[target].earliest], ['03-16', '27.04'], '不让的话，排在新事务后面');
  const items = { items: [{ targetId: target, shiftId: '27.03' }, { targetId: goal, shiftId: '27.04' }] }, before = await b.s.store.currentVersion();
  await b.no(/计划已确定，请填写调整原因/, boss, 'plan.set', {}, items);
  assert.match((await b.preview(boss, 'plan.set', {}, { ...items, reason: why })).receipt.changes.join('；'), /27\.03.*27\.04/);
  assert.equal(await b.s.store.currentVersion(), before);
  await b.go(boss, 'plan.set', {}, { ...items, reason: why });
  const both = (now: Id, old: Id, starts: Day[] = []) => b.go(boss, 'task.assignMany', { taskIds: [now, old] }, ({ items: rows }) => ({ reason: why, items: rows.map((row: Json, i: number) => ({ ...row, ...now === ids[1] ? {} : { people: crew(3), count: 3, ownerId: crew(1)[0], ratio: 100 }, ...starts[i] ? { startOn: starts[i] } : {} })) }));
  await both(ids[0]!, dev, ['2027-03-04', '2027-03-12']);
  await both(ids[1]!, check);
  await both(ids[2]!, help);
  assert.deepEqual(span(b, ...ids, dev, check, help), ['03-04～03-09', '03-10～03-11', '03-10～03-11', '03-12～03-18', '03-19～03-23', '03-19～03-23']);
  assert.deepEqual([b.c.target[target].forecast, b.c.target[goal].forecast, b.state.targets[goal].firstPlan?.shiftId], ['27.03', '27.04', '27.03']);
  assert.deepEqual(left(b, 'P-001', '2027-03-04', '2027-03-23'), [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(left(b, 'P-002', '2027-03-10', '2027-03-10'), [1]);
});

test('K-14 已开始的开发不能让，照样占着人；没开始的测试和配合测试还能往后改', async (t) => {
  const b = await d1(t);
  await k02(b);
  await b.go(crew(1)[0]!, 'task.start', { taskId: dev });
  await b.no(/任务已开始/, boss, 'task.assign', { taskId: dev }, { startOn: '2027-03-12' });
  await b.go(boss, 'task.assign', { taskId: check }, { people: ['姓名:测试 2'], ownerId: '姓名:测试 2', startOn: '2027-03-19' });
  assert.deepEqual(span(b, dev, check, help), ['03-04～03-10', '03-19～03-23', '03-19～03-23']);
  // 没开始的配合测试去掉，人马上空出来
  await b.go(boss, 'task.cancel', { taskId: help }, { reason: '缩减范围' });
  assert.deepEqual(left(b, 'P-001', '2027-03-10', '2027-03-23'), [0, 4, 4, 4, 4, 4, 4, 4, 4, 4]);
});

test('X-09 依赖晚了：只有被挡住的这条往后，写出测试组哪天缺几人、预计换班，计划不变；改计划以后首次计划还在', async (t) => {
  const b = await d1(t);
  await k02(b);
  const [id] = await ask(b, '账号接口'), [up] = await add(b, id, [{ name: '接口', groupId: 'P-006', pd: 2 }]), cloud = '姓名:云开发 2';
  await b.go(boss, 'task.assign', { taskId: up }, { people: [cloud], ownerId: cloud, startOn: '2027-03-04' });
  const fixed = Object.values(b.state.tasks).filter((task) => task.people.length && ![dev, check, help].includes(task.id)).map((task) => task.id), was = span(b, ...fixed);
  const saved = await b.go(pm, 'need.add', { demandId: 'SW-0006' }, { upKind: 'task', upId: up, cond: '接口可联调', downTargetIds: [goal], blockTaskIds: [dev] });
  assert.deepEqual(span(b, dev, check, help), ['03-08～03-12', '03-15～03-17', '03-15～03-17']);
  assert.match(saved.changes.join('；'), /测试：3 月 16～17 日每天投入 3 人 → 4 人，约缺 1 人/);
  assert.match(saved.changes.join('；'), /预计 27\.03 → 27\.04/);
  assert.deepEqual([b.c.target[goal].forecast, b.state.targets[goal].plan, span(b, ...fixed)], ['27.04', '27.03', was]);
  assert.ok(saved.notices.some(({ to }) => to === boss), '管这列火车的人要知道');
  await b.go(boss, 'plan.set', {}, { items: [{ targetId: goal, shiftId: '27.04' }], reason: '依赖已更新' });
  assert.deepEqual([b.state.targets[goal].plan, b.state.targets[goal].firstPlan?.shiftId, b.state.tasks[dev]!.plan?.start], ['27.04', '27.03', '2027-03-04']);
});

test('V-13 前面的晚做完：没做完时只占今天，后面的从明天接；做完以后各往后一天，计划、首次计划、实际各留各的', async (t) => {
  const b = await d1(t), [id] = await ask(b, '端云都有'), cloud = Object.keys(b.state.components)[0];
  await b.go(boss, 'comp.edit', { componentId: cloud }, ({ testGroups }: Json) => ({ testGroups: [...testGroups, 'P-008'] }));
  const [near, far] = await add(b, id, [{ name: '端开发', groupId: 'P-001', pd: 6 }, { name: '云开发', groupId: 'P-006', pd: 4, componentId: cloud }]) as [Id, Id];
  const [joint] = await add(b, id, [{ name: '联调', groupId: 'P-001', pd: 1, after: [near, far] }]) as [Id];
  const [nearTest, farTest] = await add(b, id, [{ name: '端测', phase: '测试', groupId: 'P-002', pd: 2, after: [near, far, joint] }, { name: '云测', phase: '测试', groupId: 'P-008', pd: 1, componentId: cloud, after: [far] }]) as [Id, Id];
  const all = [near, far, joint, nearTest, farTest];
  for (const [i, people] of [['开发 6', '开发 7'], ['云开发 2', '云开发 3'], ['开发 6'], ['测试 1'], ['测试 4']].entries()) {
    const who = people.map((name) => `姓名:${name}`);
    await b.go(boss, 'task.assign', { taskId: all[i] }, { people: who, ownerId: who[0], ratio: 100, startOn: i < 2 ? '2027-03-04' : null });
  }
  assert.deepEqual(span(b, ...all), ['03-04～03-08', '03-04～03-05', '03-09～03-09', '03-10～03-11', '03-08～03-08']);
  for (const task of [near, far]) await b.go(boss, 'task.start', { taskId: task });
  await b.to('2027-03-08');
  assert.deepEqual([b.c.task[far].overdue, ...span(b, joint, nearTest, farTest)], [true, '03-09～03-09', '03-10～03-11', '03-09～03-09']);
  assert.deepEqual(['2027-03-08', '2027-03-09'].map((day) => b.used('姓名:云开发 2', day)), [100, 0]);
  await b.go(boss, 'task.finish', { taskId: near });
  await b.to('2027-03-09');
  await b.go(boss, 'task.finish', { taskId: far });
  assert.deepEqual(span(b, joint, nearTest, farTest), ['03-10～03-10', '03-11～03-12', '03-10～03-10']);
  const { plan, firstPlan, startedOn, doneOn } = b.state.tasks[far]!;
  assert.deepEqual([plan?.end, firstPlan?.end, startedOn, doneOn], ['2027-03-05', '2027-03-05', '2027-03-04', '2027-03-09']);
});

test('K-12 前一条分配了，第二条按剩下的人手估，3 月 16 日才有人，上 27.04；把排在最后的调到最前，重新估，已分配的不变', async (t) => {
  const b = await d1(t);
  await k02(b);
  const [id, second] = await ask(b, '第二条需求'), [next] = await add(b, id, [{ name: '第二条', groupId: 'P-001', pd: 8 }]) as [Id];
  const [tried] = await add(b, id, [{ name: '第二条测试', phase: '测试', groupId: 'P-002', pd: 2, after: [next] }]) as [Id];
  assert.equal(b.c.task[next].start, '2027-03-16');
  const rows: [Id, Id][] = [];
  for (const name of ['云一', '云二', '云三', '云四', '云五', '云六']) { const [one] = await ask(b, name); rows.push([one, (await add(b, one, [{ name, groupId: 'P-006', pd: 40 }]))[0]!]); }
  const [last, task] = rows.at(-1)!, end = () => b.c.task[task].end, fixed = span(b, dev, check, help);
  assert.equal(end(), '2027-06-29');
  await b.go(boss, 'plan.order', {}, ({ order }) => ({ order: [last, ...order.filter((one: Id) => one !== last)], reason: '先做这条' }));
  assert.deepEqual([end(), span(b, dev, check, help)], ['2027-04-29', fixed]);
  // 默认的开始日就是凑得齐两个人的那天
  await b.go(lead, 'task.assign', { taskId: next, people: crew(2) }, { people: crew(2), ownerId: crew(1)[0], ratio: 100 });
  await b.go(tester, 'task.assign', { taskId: tried });
  assert.deepEqual([...span(b, next, tried), b.c.target[second].earliest], ['03-16～03-19', '03-22～03-23', '27.04']);
});

test('组里哪天由哪几件事超出：连着几天、超得一样多的合成一段，隔着周末也连；数变了、中间断开的分开', async (t) => {
  const b = await d1(t), spans = () => b.c.overs('group', 'P-007').map(({ from, to, last }) => `${from.slice(5)}～${to.slice(5)} 超 ${last.over}`);
  assert.deepEqual(spans(), ['03-04～03-09 超 10']);
  assert.deepEqual(b.c.overs('group', 'P-007')[0]!.last.items.map(({ taskId, ratio }) => [taskId, ratio]), [['SW-0009-1', 50], ['SW-0008-1', 60]]);
  for (const [name, pd, ratio, startOn] of [['甲', 1, 100, '2027-03-08'], ['乙', 0.5, 50, '2027-03-12'], ['丙', 0.6, 60, '2027-03-12']] as const) {
    const [taskId] = await add(b, 'SW-0006', [{ name, groupId: 'P-007', pd }]);
    await b.go(boss, 'task.assign', { taskId }, { count: 1, ratio, startOn, reason: '客户指定日期' });
  }
  assert.deepEqual(spans(), ['03-04～03-05 超 10', '03-08～03-08 超 110', '03-09～03-09 超 10', '03-12～03-12 超 10']);
});

test('D-155 没定下来的组、没有人的组：任务和后面的测试都没有日子，排在前面也不挤后面的需求', async (t) => {
  const b = await d1(t);
  const work = async (name: string, groupId: Id) => { const [id] = await ask(b, name), [made] = await add(b, id, [{ name, groupId, pd: 8 }]) as [Id]; return [id, made, ...await add(b, id, [{ name: `${name}测试`, phase: '测试', groupId: 'P-002', pd: 2, after: [made] }])] as [Id, Id, Id]; };
  const waiting = Object.values(b.state.tasks).filter(({ groupId }) => groupId === 'P-003' || groupId === 'P-004');
  assert.deepEqual([waiting.length, ...waiting.flatMap(({ id }) => span(b, id))], [3, '～', '～', '～']);
  const [, ...later] = await work('有人的', 'P-001'), was = span(b, ...later);
  assert.ok(!was.includes('～'), was.join());
  await b.go(boss, 'group.edit', {}, { name: '还没人的组', leadId: lead });
  const empty = Object.values(b.state.groups).find(({ name }) => name === '还没人的组')!.id;
  const [id, ...ahead] = await work('没人的', empty);
  await b.go(boss, 'plan.order', {}, ({ order }) => ({ order: [id, ...order.filter((one: Id) => one !== id)], reason: '先做这条' }));
  assert.deepEqual([span(b, ...ahead), span(b, ...later)], [['～', '～'], was]);
});

test('前面的开发在日历里排不完：后面的测试也不该有日子，不该占着人', async (t) => {
  const b = await d1(t);
  await share(b);
  await b.go(lead, 'task.assign', { taskId: dev }, { people: crew(1), ownerId: crew(1)[0], ratio: 50, pd: 200, startOn: '2027-03-04' });
  assert.equal(b.c.task[dev].end, null);
  await b.go(tester, 'task.assign', { taskId: check }, { people: ['姓名:测试 1'], ownerId: '姓名:测试 1' });
  assert.deepEqual([...span(b, check), b.used('姓名:测试 1', '2027-03-04')], ['～', 0]);
});

test('分工时接口送来的“排在谁后面”也要查：前后互相等、没有这条、别的需求的任务，都不能存', async (t) => {
  const b = await d1(t);
  await share(b);
  const row = (after: Id[]) => ({ rows }: Json) => ({ rows: [...rows, { id: null, phase: '开发', name: '联调', targetIds: [goal], groupId: 'P-001', componentId: null, versionId: null, pd: 1, scope: '', after }] });
  // 测试本来就等这条需求的全部开发，开发再等测试就成了环，所以先查它
  for (const after of [[check], ['没有这条'], ['SW-0001-1']]) await b.no(/./, se, 'work.split', { demandId: 'SW-0006' }, row(after));
});

test('V-14 两个组各有一条开发、只有一条配合测试：分配另一组的开发时，还能顺带定下那一组谁配合', async (t) => {
  const b = await d1(t);
  await share(b);
  const [other] = await add(b, 'SW-0006', [{ name: '另一组的开发', groupId: 'P-003', after: [] }]);
  assert.equal(b.form(lead, 'task.assign', { taskId: dev }).opts.support, undefined, '本组已经有一条');
  const { support } = b.form('姓名:管理员甲', 'task.assign', { taskId: other }).opts;
  assert.deepEqual(support.tests.map(({ taskId }: Json) => taskId), [check]);
});

test('V-12 日子只看谁排在谁后面，不看先填哪条：联调等两边开发，端侧测试等联调，云侧测试只等云开发', async (t) => {
  const b = await d1(t), [id, target] = await ask(b, '乱着填的');
  const [near, cloud] = await add(b, id, [{ name: '端开发', groupId: 'P-001', pd: 6 }, { name: '云开发', groupId: 'P-006', pd: 4 }]);
  const [tried, joint] = await add(b, id, [{ name: '云测', phase: '测试', groupId: 'P-008', pd: 1, after: [cloud] }, { name: '联调', groupId: 'P-001', pd: 1, after: [near, cloud] }]);
  const [last] = await add(b, id, [{ name: '端测', phase: '测试', groupId: 'P-002', pd: 2, after: [joint] }]);
  for (const [taskId, n] of [[cloud, 2], [near, 2], [tried, 1], [joint, 1], [last, 1]] as [Id, number][]) {
    const people = b.form(boss, 'task.assign', { taskId }).opts.people.slice(0, n).map((one: Json) => one.id);
    await b.go(boss, 'task.assign', { taskId }, { people, ownerId: people[0], ratio: 100 });
  }
  assert.deepEqual([...span(b, near, cloud, joint, tried, last), b.c.target[target].earliest], ['03-04～03-08', '03-04～03-05', '03-09～03-09', '03-08～03-08', '03-10～03-11', '27.03']);
});

test('X-09 先写依赖、后分工：后来分出来的开发也要等上游', async (t) => {
  const b = await d1(t), up = 'SW-0003-1';
  await b.go(pm, 'need.add', { demandId: 'SW-0006' }, { upKind: 'task', upId: up, cond: '设计完成', downTargetIds: [goal], blockTaskIds: undefined });
  const [id] = await add(b, 'SW-0006', [{ name: '后来分的', groupId: 'P-001', pd: 2 }]);
  assert.ok(b.c.task[id].start! > b.c.task[up].end!, `${b.c.task[id].start} 应晚于 ${b.c.task[up].end}`);
});
