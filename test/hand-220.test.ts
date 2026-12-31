// 2.2.0 跨组转交：对方接收才算、到日子才换、停机补记和每天跑的一样、经理直接划转、部分接收和退回。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sceneData } from '../src/demo/store.ts';
import type { Group, Id, Person, State, Task } from '../src/plan/types.ts';
import { board, type Board } from './support/keep.ts';

const base = sceneData('s0').state, D = '2027-03-22', ON = '2027-04-01';
/** 甲组 dla 带 dev1～dev4，乙组 dlb 带 dev5、dev6，丙组 dlc；dma 管甲、乙，dmb 没定范围。甲组手上四项，剩 6、4、8、5 人天 */
const scene = (more: (s: State) => void = () => {}) => (s: State) => {
  Object.assign(s, { tasks: {}, others: {}, needs: {}, loans: {}, hands: {} });
  for (const k of Object.values(s.shifts)) k.full = [];
  for (const [id, leadId] of [['甲', 'dla'], ['乙', 'dlb'], ['丙', 'dlc']]) s.groups[id] = { id, name: `${id}组`, kind: '开发', mode: '名单', headcount: 0, leadId } as Group;
  for (const [id, groupId] of Object.entries({ dla: '甲', dlb: '乙', dlc: '丙', dev1: '甲', dev2: '甲', dev3: '甲', dev4: '甲', dev5: '乙', dev6: '乙' })) {
    const p: Person = s.people[id];
    Object.assign(p, { groupId, max: id.startsWith('dl') ? 0 : 100, leaves: [] });
    for (const k of ['joins', 'temps'] as const) delete p[k];
  }
  s.people.dma.scope = ['甲', '乙'];
  [6, 4, 8, 5].forEach((left, i) => { s.tasks[`K${i + 1}`] = work(`K${i + 1}`, `dev${i + 1}`, left); });
  more(s);
};
const work = (id: Id, who: Id, left: number, more: Partial<Task> = {}): Task => ({
  ...structuredClone(base.tasks.K102), id, name: `工作${'一二三四五六七八九'[+id.slice(1) - 1]}`, componentId: null, after: [], serves: [], arNos: [], groupId: '甲', people: [who], count: 1, ownerId: who, ratio: 100,
  pd: left + 2, left, leftFrom: D, startOn: '2027-03-18', startedOn: '2027-03-18', segs: [{ from: '2027-03-18', to: null, people: [who], count: 1, ratio: 100, groupId: '甲' }], ...more
});
const open = (t: Parameters<typeof board>[0], more?: (s: State) => void) => board(t, { today: D, prepare: scene(more) });
const ALL = ['K1', 'K2', 'K3', 'K4'];
const used = (b: Board, gid: Id, day: string) => b.c.gday(gid, day).used;
const only = (b: Board) => Object.values(b.state.hands!).at(-1)!;
const steps = (b: Board, h = only(b)) => h.items.map((i) => `${i.taskId} ${i.state}${i.done ? ` ${i.done.left}` : ''}`);

test('H01 预约转交：答复前不占乙组，接收后生效日起才占；生效时照当时的剩余交接，做完的、取消的不转', async (t) => {
  const b = await open(t);
  await b.go('dla', 'hand.add', { taskIds: ALL }, { toId: '乙', day: ON });
  const id = only(b).id;
  assert.deepEqual(steps(b), ALL.map((k) => `${k} 待接收`));
  assert.equal(only(b).items.reduce((n, i) => n + i.left, 0), 23);
  assert.equal(used(b, '乙', ON), 0, '没答复的不占人力');
  assert.match((await b.notices('dlb')).join('\n'), /甲组请求转交 4 项工作/);
  await b.no(/乙组/, 'dla', 'hand.reply', { handId: id }, {}, 403);
  await b.no(/转交给乙组/, 'dla', 'hand.add', { taskIds: ['K1'] }, { toId: '丙' });

  await b.go('dlb', 'hand.reply', { handId: id });
  await b.go('dla', 'task.left', { taskId: 'K3' }, { left: 17, reason: '范围比预计大' });
  await b.go('dlb', 'hand.seat', { handId: id, taskId: 'K3' }, { people: ['dev5'] });
  assert.deepEqual([b.used('dev3', '2027-03-31'), b.used('dev3', ON), b.used('dev5', '2027-03-31'), b.used('dev5', ON)], [100, 0, 0, 100], '31 日还是甲组的人，1 日起是乙组的');
  assert.deepEqual([used(b, '甲', '2027-03-31'), used(b, '乙', ON)], [100, 100]);
  assert.equal(b.state.tasks.K3.groupId, '甲');

  await b.go('dla', 'task.finish', { taskId: 'K2' });
  await b.go('dla', 'task.cancel', { taskId: 'K4' }, { reason: '不做了' });
  await b.go('dla', 'task.left', { taskId: 'K1' }, { left: 9, reason: '范围比预计大' });
  for (const day of ['2027-03-23', '2027-03-26', '2027-03-31', ON]) await b.to(day);
  assert.deepEqual(steps(b), ['K1 已生效 2', 'K2 不再转交', 'K3 已生效 10', 'K4 不再转交']);
  const { K1, K2, K3 } = b.state.tasks;
  assert.deepEqual([K1.groupId, K1.people, K2.groupId, K3.groupId, K3.people], ['乙', [], '甲', '乙', ['dev5']]);
  assert.deepEqual(K3.segs.map((g) => [g.groupId, g.from, g.to]), [['甲', '2027-03-18', '2027-03-31'], ['乙', ON, null]]);
  assert.equal(b.c.leftNow(K1), 2);
  assert.match((await b.logs('task', 'K3')).map((l) => l.text).join('\n'), /由甲组转交乙组负责，剩余 10 人天/);
  assert.match((await b.notices('dlb')).join('\n'), /甲组转交的 2 项工作已由乙组负责，交接时剩余 12 人天/);
  assert.deepEqual((await b.s.store.listNotifications('dlb')).filter(({ title }) => /已由乙组负责/.test(title)).map(({ kind }) => kind), ['assign-changed'], '到日子自动发的也是分工变了，不是火车到了日子');
  // 没人接的停在 2 人天
  await b.to('2027-04-07');
  assert.equal(b.c.leftNow(b.state.tasks.K1), 2);
  await b.s.restart();
  await b.refresh();
  assert.deepEqual(steps(b), ['K1 已生效 2', 'K2 不再转交', 'K3 已生效 10', 'K4 不再转交']);
});

test('H02 约好 4 月 1 日生效，停机到 4 月 6 日：补记的归属、剩余和天天开着的一样', async (t) => {
  const run = async (days: string[]) => {
    const b = await open(t);
    await b.go('dla', 'hand.add', { taskIds: ['K3'] }, { toId: '乙', day: ON });
    await b.go('dlb', 'hand.reply', { handId: only(b).id });
    await b.go('dla', 'task.left', { taskId: 'K3' }, { left: 17, reason: '范围比预计大' });
    await b.go('dlb', 'hand.seat', { handId: only(b).id, taskId: 'K3' }, { people: ['dev5'] });
    for (const day of days) await b.to(day);
    await b.s.app.filled();
    const { past } = (await b.s.call('/state')).body, k = b.state.tasks.K3;
    return {
      past: ['2027-03-31', ON, '2027-04-02'].map((day) => [day, past[day].groups.甲?.used, past[day].groups.乙?.used, past[day].people.dev3?.used, past[day].people.dev5?.used]),
      left: b.c.leftNow(k), segs: k.segs.map((g) => [g.groupId, g.from, g.to]), done: only(b).items[0].done
    };
  };
  const [off, on] = await Promise.all([run(['2027-03-29', '2027-04-06']), run(['2027-03-29', '2027-03-30', '2027-03-31', ON, '2027-04-02', '2027-04-06'])]);
  assert.deepEqual(off, on);
  assert.deepEqual(off.done, { on: ON, left: 10 });
});

test('H03 当天接收：部分接收、部分退回，退回的仍归原组；迟到的确认不追溯；生效后只能反向转交', async (t) => {
  const b = await open(t);
  await b.go('dla', 'hand.add', { taskIds: ALL, skip: ['K4'] }, { toId: '乙', day: '2027-03-24', replyBy: '2027-03-23' });
  await b.to('2027-03-25');
  assert.equal(b.state.tasks.K1.groupId, '甲', '到日子没答复，不转');
  assert.match((await b.notices('dla')).join('\n'), /仍有 3 项未答复，暂由甲组继续负责/);
  const id = only(b).id, had = b.c.leftNow(b.state.tasks.K1);
  await b.no(/退回原因/, 'dlb', 'hand.reply', { handId: id }, { items: [{ taskId: 'K2', how: '退回', why: '' }] });
  await b.go('dlb', 'hand.reply', { handId: id }, { items: [{ taskId: 'K1', how: '接收', people: ['dev6'] }, { taskId: 'K2', how: '退回', why: '不熟悉该模块' }] });
  assert.deepEqual(steps(b), [`K1 已生效 ${had}`, 'K2 已退回', 'K3 待接收']);
  assert.deepEqual(b.state.tasks.K1.segs.map((g) => [g.groupId, g.from, g.to]), [['甲', '2027-03-18', '2027-03-24'], ['乙', '2027-03-25', null]]);
  assert.deepEqual([b.state.tasks.K2.groupId, b.state.tasks.K2.people], ['甲', ['dev2']]);
  assert.match((await b.notices('dla')).join('\n'), /不熟悉该模块/);
  await b.go('dla', 'hand.cancel', { handId: id });
  assert.equal(steps(b)[2], 'K3 已撤回');
  await b.to('2027-03-29');
  await b.go('dlb', 'hand.add', { taskIds: ['K1'] }, { toId: '甲' });
  await b.go('dla', 'hand.reply', { handId: only(b).id });
  assert.deepEqual([b.state.tasks.K1.groupId, b.state.tasks.K1.segs.map((g) => g.groupId)], ['甲', ['甲', '乙', '甲']], '历史两边各记各的，同一天只记一次');
});

test('G10 H04 经理直接划转：两个组都在管理范围里才行，要写原因；和已有的转交冲突时先说明，两边都通知', async (t) => {
  const b = await open(t);
  await b.no(/管理范围/, 'dmb', 'hand.add', { taskIds: ['K1'] }, { toId: '乙', direct: true, reason: '调整分工' }, 403);
  await b.no(/管理范围/, 'dma', 'hand.add', { taskIds: ['K1'] }, { toId: '丙', direct: true, reason: '调整分工' }, 403);
  await b.no(/管理范围/, 'dla', 'hand.add', { taskIds: ['K1'] }, { toId: '乙', direct: true, reason: '调整分工' }, 403);
  await b.no(/原因/, 'dma', 'hand.add', { taskIds: ['K1'] }, { toId: '乙', direct: true });
  await b.go('dla', 'hand.add', { taskIds: ['K1', 'K2'] }, { toId: '丙', day: ON });
  const old = only(b).id, set = { toId: '乙', direct: true, reason: '调整分工' };
  assert.match(JSON.stringify((await b.preview('dma', 'hand.add', { taskIds: ['K1'] }, set)).warnings), /转交丙组.*取消/);
  await b.go('dma', 'hand.add', { taskIds: ['K1'] }, set);
  assert.deepEqual([b.state.tasks.K1.groupId, steps(b, b.state.hands![old])], ['乙', ['K1 已取消', 'K2 待接收']]);
  for (const who of ['dla', 'dlc']) assert.match((await b.notices(who)).join('\n'), /改为直接划转给乙组/);
  // 预约的划转，组长撤不了，经理能撤
  await b.go('dma', 'hand.add', { taskIds: ['K3'] }, { ...set, day: ON });
  assert.deepEqual(steps(b), ['K3 待生效']);
  await b.no(/开发经理/, 'dlb', 'hand.cancel', { handId: only(b).id }, { reason: '忙不过来' }, 403);
  await b.go('dma', 'hand.cancel', { handId: only(b).id }, { reason: '改主意了' });
  await b.to(ON);
  assert.equal(b.state.tasks.K3.groupId, '甲');
});

test('H06 没开工的转过去仍是没开工；有转交记录的组不能删', async (t) => {
  const b = await open(t, (s) => { s.tasks = { K5: work('K5', 'dev1', 3, { state: '等开始', startOn: '2027-04-05', startedOn: null, leftFrom: null, segs: [] }) }; });
  await b.go('dla', 'hand.add', { taskIds: ['K5'] }, { toId: '乙', day: ON });
  await b.go('dlb', 'hand.reply', { handId: only(b).id }, { items: [{ taskId: 'K5', how: '接收', people: ['dev5'] }] });
  await b.to(ON);
  const k = b.state.tasks.K5;
  assert.deepEqual([k.state, k.groupId, k.people, k.startedOn, k.segs], ['等开始', '乙', ['dev5'], null, []]);
  assert.match(JSON.stringify(await b.s.act('group.remove', { groupId: '甲' }, 'adm')), /该组有转交记录或后续返修职责，不能删除/);
});

/* ───── 返修归谁 ───── */
/** 甲组做完的 K1 正由测试一组的 K9 测着 */
const tested = (more: (s: State) => void = () => {}) => scene((s) => {
  s.tasks.K1 = work('K1', 'dev1', 0, { state: '已完成', doneOn: '2027-03-19', pd: 4, segs: [{ from: '2027-03-15', to: '2027-03-19', people: ['dev1'], count: 1, ratio: 100, groupId: '甲' }] });
  s.tasks.K9 = work('K9', 't1', 3, { name: '联合测试', phase: '测试', groupId: 'gta', after: ['K1'] });
  s.tasks.K9.segs[0].groupId = 'gta';
  more(s);
});
const reject = async (b: Board) => {
  await b.go('t1', 'test.reject', { taskId: 'K9' }, { fixIds: ['K1'], reason: '偶发闪退', left: 2 });
  return Object.values(b.state.tasks).filter((k) => k.phase === '返修').at(-1)!;
};
const who = (k: Task) => [k.groupId, k.people, k.ownerId];

test('H07 返修：原人还能做就找原人；请假、调走的不自动点名，由现在负责的组重新安排', async (t) => {
  const plain = await board(t, { today: D, prepare: tested() });
  assert.deepEqual(who(await reject(plain)), ['甲', ['dev1'], 'dev1']);

  const off = await board(t, { today: D, prepare: tested((s) => { s.people.dev1.leaves = [{ id: 'l1', from: D, to: '2027-03-26', why: '年假' }]; }) });
  const line = await off.go('t1', 'test.reject', { taskId: 'K9' }, { fixIds: ['K1'], reason: '偶发闪退', left: 2 });
  assert.match(line.changes.join('；'), /开发 1 ?请假，3 月 29 日返岗/);
  const k = Object.values(off.state.tasks).at(-1)!;
  assert.deepEqual(who(k), ['甲', [], null]);
  assert.match((await off.notices('dla')).join('\n'), /请确认返修安排|确认/);
  await off.no(/选择返修人员/, 'dla', 'fix.confirm', { taskId: k.id });
  await off.go('dla', 'fix.confirm', { taskId: k.id }, { people: ['dev2'], reason: '优先返修' });
  assert.deepEqual(who(off.state.tasks[k.id]), ['甲', ['dev2'], 'dev2']);
  // 修完再退回：先找上一次修的人
  await off.go('dev2', 'task.finish', { taskId: k.id });
  await off.go('t1', 'task.start', { taskId: 'K9' }, {});
  assert.deepEqual(who(await reject(off)), ['甲', ['dev2'], 'dev2']);

  // 只调走了人，活没转：责任还在甲组
  const moved = await board(t, { today: D, prepare: tested((s) => { s.people.dev1.groupId = '乙'; }) });
  assert.deepEqual(who(await reject(moved)), ['甲', [], null]);
});

test('H08 返修：只转后续返修职责的，已完成的任务和历史不动，再退回找接收组；没转的未完返修留在原组', async (t) => {
  const b = await board(t, { today: D, prepare: tested() });
  await b.go('dla', 'hand.add', { taskIds: ['K1'] }, { toId: '乙' });
  assert.deepEqual(only(b).items, [{ taskId: 'K1', repair: true, state: '待接收', left: 0 }]);
  await b.go('dlb', 'hand.reply', { handId: only(b).id });
  const { groupId, people, state, segs, fixGroupId } = b.state.tasks.K1;
  assert.deepEqual([groupId, people, state, segs.length, fixGroupId], ['甲', ['dev1'], '已完成', 1, '乙']);
  assert.equal(used(b, '乙', D), 0, '不凭空多出工作量');
  const k = await reject(b);
  assert.deepEqual(who(k), ['乙', [], null]);
  assert.match((await b.notices('dlb')).join('\n'), /返修/);
  await b.no(/乙组/, 'dla', 'fix.confirm', { taskId: k.id }, { people: ['dev5'] }, 403);
  await b.go('dlb', 'fix.confirm', { taskId: k.id }, { people: ['dev5'] });
  assert.deepEqual([b.state.tasks[k.id].segs[0].groupId, b.state.tasks.K9.groupId], ['乙', 'gta'], '测试仍归测试组');

  // 同一需求里做完的，转未完成的工作时默认一起带上，可以不带
  const c = await board(t, { today: D, prepare: tested((s) => { s.tasks.K6 = work('K6', 'dev1', 1, { phase: '返修', fixOf: 'K1', state: '等开始', startedOn: null, startOn: D, leftFrom: null, segs: [] }); }) });
  await c.go('dla', 'hand.add', { taskIds: ['K2'] }, { toId: '乙', skip: ['K6'] });
  assert.deepEqual(only(c).items.map((i) => [i.taskId, !!i.repair]), [['K2', false], ['K1', true]]);
  await c.go('dla', 'hand.cancel', { handId: only(c).id });
  await c.go('dla', 'hand.add', { taskIds: ['K2'] }, { toId: '乙', done: false });
  assert.deepEqual(only(c).items.map((i) => i.taskId), ['K2']);
});

/* ───── R12～R15 ───── */
const LATER = '2027-04-06', MSG = 'c-msg';
/** 没开工、排了两个位置的；和只接了单、没排过人的 */
const booked = (more: Partial<Task> = {}) => work('K5', 'dev1', 4, { state: '等开始', startOn: LATER, startedOn: null, leftFrom: null, segs: [], pd: 4, count: 2, plan: { start: LATER, end: '2027-04-07' }, ...more });
const waiting = (id: Id, reply: Task['reply']) => work(id, 'dev1', 4, { state: '等分配', people: [], count: 0, ownerId: null, startOn: null, startedOn: null, leftFrom: null, segs: [], pd: 4, reply });
const yes: Task['reply'] = { how: '接', readyOn: '2027-04-20', reason: '', on: D, by: 'dla' };

test('H05 R12 没开工但排了人数的：人数、开始日和计划跟着走，只定一部分人的其余位置照留；没排过的不会变成已预留', async (t) => {
  const plan = booked().plan;
  for (const people of [[], ['dev5']]) {
    const b = await open(t, (s) => { s.tasks.K5 = booked(); s.tasks.K6 = waiting('K6', yes); });
    const both = (day: string) => ['甲', '乙'].map((g) => b.c.gday(g, day).items.filter((i) => i.taskId === 'K5').reduce((n, i) => n + i.ratio, 0));
    assert.deepEqual(both(LATER), [200, 0]);
    await b.go('dla', 'hand.add', { taskIds: ['K5', 'K6'] }, { toId: '乙', day: ON });
    await b.go('dlb', 'hand.reply', { handId: only(b).id }, { items: [{ taskId: 'K5', how: '接收', people }, { taskId: 'K6', how: '接收' }] });
    const before = [both(LATER), both('2027-04-07'), b.c.when('K5')!.end];
    assert.deepEqual(before[0], [0, 200], '生效前就看得到：归乙组，两个位置都在');
    await b.to(ON);
    const { K5, K6 } = b.state.tasks;
    assert.deepEqual([K5.state, K5.groupId, K5.people, K5.count, K5.startOn, K5.startedOn, K5.plan, K5.plans.length], ['等开始', '乙', people, 2, LATER, null, plan, 0]);
    assert.deepEqual([both(LATER), both('2027-04-07'), b.c.when('K5')!.end], before, '生效前后同一天看到的一样');
    assert.deepEqual([K6.state, K6.groupId, K6.count, K6.plan], ['等分配', '乙', 0, null]);
    const was = structuredClone(b.state);
    await b.s.restart(); await b.refresh();
    assert.deepEqual(b.state, was);
  }
  // 预先定人时可以改计划人数
  const c = await open(t, (s) => { s.tasks.K5 = booked(); });
  await c.go('dla', 'hand.add', { taskIds: ['K5'] }, { toId: '乙', day: ON });
  await c.go('dlb', 'hand.reply', { handId: only(c).id });
  assert.equal(c.form('dlb', 'hand.seat', { handId: only(c).id, taskId: 'K5' }).vals.count, 2);
  await c.go('dlb', 'hand.seat', { handId: only(c).id, taskId: 'K5' }, { people: ['dev5'], count: 1 });
  await c.to(ON);
  assert.deepEqual([c.state.tasks.K5.people, c.state.tasks.K5.count, used(c, '乙', LATER)], [['dev5'], 1, 100]);
});

test('H09 R13 返修职责交接生效前又退回的，记进同一张单子一起走；原先排除的、生效前修完的留在原组', async (t) => {
  const old = work('K6', 'dev1', 1, { phase: '返修', fixOf: 'K1', state: '等开始', startedOn: null, startOn: D, leftFrom: null, segs: [] });
  for (const early of [true, false]) {
    const b = await board(t, { today: D, prepare: tested((s) => { s.tasks.K6 = structuredClone(old); }) });
    await b.go('dla', 'hand.add', { taskIds: ['K1'] }, { toId: '乙', day: ON, skip: ['K6'] });
    const fix = early ? await reject(b) : null;
    await b.go('dlb', 'hand.reply', { handId: only(b).id });
    const k = fix ?? await reject(b);
    assert.deepEqual(who(b.state.tasks[k.id]), ['甲', ['dev1'], 'dev1'], '生效前仍归原组');
    assert.deepEqual(steps(b), ['K1 待生效', `${k.id} 待生效`]);
    assert.match((await b.notices('dlb')).join('\n'), /新增 1 项返修/);
    const done = structuredClone(b.state.tasks.K1);
    await b.to(ON);
    const { K1, K6, K9 } = b.state.tasks;
    assert.deepEqual([who(b.state.tasks[k.id]), b.state.tasks[k.id].state], [['乙', [], null], '等确认返修']);
    assert.deepEqual([K1.segs, K1.groupId, K1.fixGroupId, K6.groupId, K9.groupId], [done.segs, '甲', '乙', '甲', 'gta'], '做完的历史、排除的返修、测试组都不变');
    await b.go('dlb', 'fix.confirm', { taskId: k.id }, { people: ['dev6'] });
    assert.deepEqual(b.state.tasks[k.id].people, ['dev6']);
  }
  const c = await board(t, { today: D, prepare: tested() });
  await c.go('dla', 'hand.add', { taskIds: ['K1'] }, { toId: '乙', day: ON });
  await c.go('dlb', 'hand.reply', { handId: only(c).id });
  const k = await reject(c);
  await c.go('dla', 'fix.confirm', { taskId: k.id }, { people: ['dev1'] });
  await c.go('dev1', 'task.finish', { taskId: k.id });
  await c.to(ON);
  assert.deepEqual([c.state.tasks[k.id].groupId, steps(c)[1]], ['甲', `${k.id} 不再转交`]);
});

test('H10 R14 组里承接了的不能从分工换组，提示走转交，人力不动；没接单、已退回的照常改派', async (t) => {
  const b = await open(t, (s) => {
    s.components[MSG].devGroups = ['甲', '乙'];
    Object.assign(s.tasks, { K5: booked(), K6: waiting('K6', yes), K7: waiting('K7', null), K8: waiting('K8', { ...yes, how: '退回', reason: '不熟悉' }) });
    ['K1', 'K5', 'K6', 'K7', 'K8'].forEach((id, i) => Object.assign(s.tasks[id], { componentId: MSG, versionId: null, scope: ['登录', '设置', '搜索', '归档', '清理'][i], serves: [] }));
  });
  const demandId = b.state.tasks.K1.demandId, move = (id: Id) => ({ rows }: { rows: { id: Id }[] }) => ({ rows: rows.map((r) => (r.id === id ? { ...r, groupId: '乙' } : r)), reason: '负责范围变化' });
  const kept = structuredClone(b.state.tasks);
  for (const id of ['K1', 'K5', 'K6']) await b.no(/转交其他组/, 'sel', 'work.split', { demandId }, move(id));
  assert.deepEqual(b.state.tasks, kept);
  for (const id of ['K7', 'K8']) {
    await b.go('sel', 'work.split', { demandId }, move(id));
    assert.deepEqual([b.state.tasks[id].groupId, b.state.tasks[id].reply], ['乙', null]);
  }
});

test('H11 R15 接收组没关联部件的不能转，经理直接划转也一样；混着的先转能转的，补上关联就能转', async (t) => {
  const b = await open(t, (s) => { s.components[MSG].devGroups = ['甲']; s.tasks.K1.componentId = MSG; });
  const now = { toId: '乙', direct: true, reason: '调整分工' };
  await b.no(/尚未关联/, 'dla', 'hand.add', { taskIds: ['K1'] }, { toId: '乙' });
  await b.no(/尚未关联/, 'dma', 'hand.add', { taskIds: ['K1'] }, now);
  await b.go('dma', 'hand.add', { taskIds: ['K1', 'K2'] }, now);
  assert.deepEqual([b.state.tasks.K1.groupId, b.state.tasks.K2.groupId, b.state.components[MSG].devGroups], ['甲', '乙', ['甲']]);
  await b.go('adm', 'comp.edit', { componentId: MSG }, { devGroups: ['甲', '乙'] });
  await b.go('dma', 'hand.add', { taskIds: ['K1'] }, now);
  assert.deepEqual([b.state.tasks.K1.groupId, b.state.components[MSG].devGroups], ['乙', ['甲', '乙']], '不改部件的默认负责组');
});

// R22：接收时当场定的人，也要知道自己接了什么
test('H12 定了接手人就告诉本人，按人合成一条、只讲自己的：当天接收的、预约的；没接收的不发，到生效那天不再说第二遍', async (t) => {
  const b = await open(t), said = async (who: Id) => (await b.notices(who)).filter((x) => /接手/.test(x)), seat = (rows: Record<Id, Id[]>) => ({ items }: { items: { taskId: Id }[] }) => ({ items: items.map((i) => ({ ...i, people: rows[i.taskId] ?? [] })) });
  await b.go('dla', 'hand.add', { taskIds: ['K1', 'K2', 'K3'] }, { toId: '乙' });
  assert.deepEqual([await said('dev5'), await said('dev6')], [[], []], '没接收的不发');
  await b.go('dlb', 'hand.reply', { handId: only(b).id }, (f: { items: { taskId: Id }[] }) => ({ ...seat({ K1: ['dev5'], K2: ['dev5', 'dev6'] })(f), reason: '先接过来再排次序' }));
  const [five, six] = [await said('dev5'), await said('dev6')];
  assert.equal(five.length, 1);
  assert.match(five[0], /今日起由你接手 2 项工作：.*工作一.*工作二.*原由甲组负责/);
  assert.match(six[0], /今日起由你接手：.*工作二.*原由甲组负责/);
  assert.doesNotMatch(six[0], /工作一|工作三/);
  assert.match((await b.notices('dlb')).join('\n'), /甲组请求转交/);

  await b.go('dla', 'hand.add', { taskIds: ['K4'] }, { toId: '乙', day: ON });
  const id = only(b).id;
  await b.go('dlb', 'hand.reply', { handId: id }, seat({ K4: ['dev6'] }));
  assert.match((await said('dev6'))[0], /4 月 1 日起由你接手：.*工作四/);
  assert.equal((b.see('dla', (q) => q.tasks({})) as { moving: Record<Id, string> }).moving.K4, '4 月 1 日起由乙组负责', '清单里标出来，免得又选一遍');
  assert.equal((b.see('dla', (q) => q.task('K4')) as { moving: string }).moving, '4 月 1 日起由乙组负责', '任务详情也写');
  // 换人：新的告诉他，换下来的也告诉；改日期的写明新日子
  await b.go('dlb', 'hand.seat', { handId: id, taskId: 'K4' }, { people: ['dev5'], ownerId: 'dev5' });
  assert.match((await said('dev5'))[0], /4 月 1 日起由你接手：.*工作四/);
  assert.match((await said('dev6'))[0], /无需接手.*工作四.*已改由/);
  await b.go('dla', 'hand.edit', { handId: id }, { day: '2027-03-30' });
  assert.match((await said('dev5'))[0], /生效日期已调整，3 月 30 日起由你接手：.*工作四/);
  const n = (await said('dev5')).length;
  await b.to('2027-03-30');
  assert.deepEqual([b.state.tasks.K4.people, (await said('dev5')).length], [['dev5'], n], '已经说过的不再说');
});
