// 2.2.0 人员变动的工作交接：先存组织变动再交接、逐项四种安排、到日子才换、每天重新核对、离职的职责清单。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sceneData } from '../src/demo/store.ts';
import type { Group, Id, Person, State, Task } from '../src/plan/types.ts';
import { board, type Board } from './support/keep.ts';

const base = sceneData('s0').state, D = '2027-03-15', LAST = '2027-03-31', ON = '2027-04-01';
/** 甲组 dla 带 dev1、dev2、dev3，乙组 dlb 带 dev5。dev1 手上四项：一项 3 月 25 日前做完，一项跨 4 月 1 日，两项还没开始 */
const scene = (more: (s: State) => void = () => {}) => (s: State) => {
  Object.assign(s, { tasks: {}, others: {}, needs: {}, loans: {}, hands: {} });
  for (const k of Object.values(s.shifts)) k.full = [];
  for (const [id, leadId] of [['甲', 'dla'], ['乙', 'dlb']]) s.groups[id] = { id, name: `${id}组`, kind: '开发', mode: '名单', headcount: 0, leadId } as Group;
  for (const [id, groupId] of Object.entries({ dla: '甲', dlb: '乙', dev1: '甲', dev2: '甲', dev3: '甲', dev5: '乙' })) {
    const p: Person = s.people[id];
    Object.assign(p, { groupId, max: id.startsWith('dl') ? 0 : 100, leaves: [] });
    for (const k of ['joins', 'temps'] as const) delete p[k];
  }
  const on = (id: Id, left: number, ratio: number) => work(id, left, { ratio, state: '进行中', startedOn: '2027-03-11', leftFrom: D, segs: [{ from: '2027-03-11', to: null, people: ['dev1'], count: 1, ratio, groupId: '甲' }] });
  s.tasks.K1 = on('K1', 2, 30);
  s.tasks.K2 = on('K2', 10, 50);
  s.tasks.K3 = work('K3', 4, { startOn: '2027-04-05', ratio: 60 });
  s.tasks.K4 = work('K4', 3, { startOn: '2027-04-12', ratio: 60 });
  more(s);
};
const work = (id: Id, left: number, more: Partial<Task> = {}): Task => ({
  ...structuredClone(base.tasks.K102), id, name: `工作${'一二三四五六'[+id.slice(1) - 1]}`, componentId: null, after: [], serves: [], arNos: [], groupId: '甲', people: ['dev1'], count: 1, ownerId: 'dev1', ratio: 100,
  pd: left, left, leftFrom: null, startOn: null, startedOn: null, state: '等开始', segs: [], plan: null, plans: [], ...more
});
const open = (t: Parameters<typeof board>[0], more?: (s: State) => void) => board(t, { today: D, prepare: scene(more) });
const ID = { personId: 'dev1', groupId: '甲' };
const move = { joins: [{ groupId: '甲', ratio: 100, from: null, to: LAST }, { groupId: '乙', ratio: 100, from: ON, to: null }] };
const todo = (b: Board, who: Id) => b.see(who, (q) => q.home().todo.filter((i: { id: string }) => /^(leaving|left):/.test(i.id)).map((i: { title: string }) => i.title));

test('H20 先存调组，再安排交接：3 项要交接、1 项届时完成；换人、待定、收尾各按生效日算，到日子才换', async (t) => {
  const b = await open(t);
  const look = await b.preview('dma', 'person.edit', { personId: 'dev1' }, move);
  assert.match(look.warnings.join('\n'), /3 月 31 日为开发 1 在甲组的最后一天，有 3 项工作需要交接，另 1 项预计届时完成/);
  const done = await b.go('dma', 'person.edit', { personId: 'dev1' }, move);
  assert.deepEqual(done.act, { label: '安排交接', to: { type: 'hand.crew', payload: ID } });
  assert.match((await b.notices('dla')).join('\n'), /开发 1 在甲组的最后一天为 3 月 31 日，有 3 项工作需要交接/);
  assert.match(todo(b, 'dla').join(), /3 项任务需要安排接手/);

  const f = await b.form('dla', 'hand.crew', ID);
  assert.equal(f.vals.day, ON);
  assert.deepEqual(f.vals.rows.map((r: { taskId: Id; how: string }) => [r.taskId, r.how]), [['K1', '暂不处理'], ['K2', '换人'], ['K3', '换人'], ['K4', '暂不处理']], '届时能做完的不用换；前两项占上以后，没人排得下第四项，留给组长定');
  await b.no(/甲组/, 'dlb', 'hand.crew', ID, {}, 403);
  const rows = [{ taskId: 'K1', how: '暂不处理' }, { taskId: 'K2', how: '收尾' }, { taskId: 'K3', how: '换人', toId: 'dev2' }, { taskId: 'K4', how: '待定' }];
  await b.no(/收尾结束日/, 'dla', 'hand.crew', ID, { rows });
  await b.go('dla', 'hand.crew', ID, { rows, until: '2027-04-13', ratio: 50 });
  assert.deepEqual([b.used('dev1', LAST) > 0, b.used('dev2', '2027-04-06'), b.used('dev1', '2027-04-06')], [true, 60, 50], '4 月 6 日起记在 dev2 头上，dev1 只剩收尾');
  assert.deepEqual(b.state.tasks.K3.people, ['dev1'], '没到日子不换');
  assert.match(todo(b, 'dla').join(), /1 项任务需要安排接手/, '人员待定的仍要安排');
  assert.match((await b.notices('dlb')).join('\n'), /开发 1 在 4 月 1～13 日临时支援甲组/);

  await b.to('2027-03-29');
  await b.to(ON);
  const { K1, K2, K3, K4 } = b.state.tasks;
  assert.deepEqual([K2.people, K3.people, K3.ownerId, K4.people, K4.count, K4.state], [['dev1'], ['dev2'], 'dev2', [], 1, '等开始']);
  assert.deepEqual([K3.groupId, K4.groupId, K1.groupId], ['甲', '甲', '甲']);
  assert.match((await b.logs('task', 'K3')).map((l) => l.text).join('\n'), /按约定 4 月 1 日起，由开发 1 交给开发 2/);
  assert.match((await b.notices('dev2')).join('\n'), /工作三开发已由你接手，原由开发 1 负责/);
  await b.s.restart();
  await b.refresh();
  assert.deepEqual(b.state.tasks.K3.people, ['dev2']);
});

test('H21 进行中的到日子交接：剩余照当时的，以前的投入仍是原人员的；停机补记和每天开着的一样', async (t) => {
  const run = async (days: string[]) => {
    const b = await open(t);
    await b.go('dma', 'person.edit', { personId: 'dev1' }, move);
    await b.go('dla', 'hand.crew', ID, { rows: [{ taskId: 'K2', how: '换人', toId: 'dev3' }] });
    for (const day of days) await b.to(day);
    await b.s.app.filled();
    const { past } = (await b.s.call('/state')).body, k = b.state.tasks.K2;
    return { left: b.c.leftNow(k), segs: k.segs.map((g) => [g.people, g.from, g.to]), past: [LAST, ON].map((d) => ['dev1', 'dev3'].map((i) => past[d].people[i]?.used ?? 0)) };
  };
  const [off, on] = await Promise.all([run(['2027-03-29', '2027-04-06']), run(['2027-03-29', '2027-03-30', LAST, ON, '2027-04-02', '2027-04-05', '2027-04-06'])]);
  assert.deepEqual(off, on);
  assert.deepEqual(off.segs, [[['dev1'], '2027-03-11', LAST], [['dev3'], ON, null]]);
  assert.deepEqual(off.past, [[80, 0], [0, 50]], '工作一没点完成，仍按每天 30% 记在 dev1 名下；离组以后不再记');
});

test('H22 没安排的到日子停下等人接；原以为能做完的跨过日期也转成待交接；收尾到期没做完再提醒', async (t) => {
  const b = await open(t);
  await b.go('dma', 'person.edit', { personId: 'dev1' }, move);
  await b.go('dev1', 'task.left', { taskId: 'K1' }, { left: 6, reason: '比预计多' });
  assert.match(todo(b, 'dla').join(), /4 项任务需要安排接手/, '每天照最新进度核对');
  await b.go('dla', 'hand.crew', ID, { rows: [{ taskId: 'K2', how: '收尾' }], until: '2027-04-02', ratio: 50 });
  await b.to('2027-04-03');
  const at = b.c.leftNow(b.state.tasks.K1);
  assert.ok(at > 0);
  await b.to('2027-04-08');
  assert.equal(b.c.leftNow(b.state.tasks.K1), at, '没人接，不再推进');
  assert.ok(b.c.stalled(b.state.tasks.K1) && b.c.stalled(b.state.tasks.K2));
  assert.match(todo(b, 'dla').join(), /开发 1 已不在甲组，4 项任务等待接手/);
});

test('H23 调整、取消交接；本人先做完的不再交接；已经离开的当天就换', async (t) => {
  const b = await open(t);
  await b.go('dma', 'person.edit', { personId: 'dev1' }, move);
  await b.go('dla', 'hand.crew', ID, { rows: [{ taskId: 'K2', how: '换人', toId: 'dev2' }, { taskId: 'K3', how: '换人', toId: 'dev2' }], reason: '暂无其他人选' });
  await b.no(/已安排人员交接/, 'dla', 'hand.add', { taskIds: ['K2'] }, { toId: '乙' });
  await b.go('dla', 'hand.crew', ID, { rows: [{ taskId: 'K2', how: '换人', toId: 'dev3' }] });
  const [h] = Object.values(b.state.hands!);
  assert.deepEqual(h.items.map((i) => [i.taskId, i.state, i.toId]), [['K3', '已取消', 'dev2'], ['K2', '待生效', 'dev3']]);
  await b.go('dev1', 'task.finish', { taskId: 'K2' });
  await b.to(ON);
  assert.deepEqual([b.state.hands![h.id].items[1].state, b.state.tasks.K2.people], ['不再转交', ['dev1']]);
  await b.go('dla', 'hand.crew', ID, { rows: [{ taskId: 'K3', how: '换人', toId: 'dev2' }, { taskId: 'K4', how: '换人', toId: 'dev3' }] });
  assert.deepEqual([b.state.tasks.K3.people, b.state.tasks.K4.people], [['dev2'], ['dev3']]);
});

test('H24 离职：列出组长、火车管理人、指定 SE 和本人待办；不能再选收尾', async (t) => {
  const b = await open(t, (s) => { s.groups['甲'].deputyIds = ['dev1']; s.demands.D1.seId = 'dev1'; });
  await b.go('dma', 'person.edit', { personId: 'dev1' }, { leaveOn: LAST });
  const p = b.see('dma', (q) => q.person('dev1'))!.leaving!;
  assert.match(p.parts[0].text, /在甲组的最后一天为 3 月 31 日，有 3 项工作需要交接，另 1 项预计届时完成，其中 3 项尚未安排/);
  assert.deepEqual(p.duties.map((d: { text: string; note: string }) => [d.text, d.note]), [['甲组副组长', '另有开发组长甲可继续办理'], ['“统一消息能力”的指定 SE', '取消指定后由 SE 组长安排']]);
  assert.equal((await b.form('dla', 'hand.crew', ID)).opts.stay, false);
  await b.no(/不全在职/, 'dla', 'hand.crew', ID, { rows: [{ taskId: 'K2', how: '收尾' }], until: '2027-04-09', ratio: 50 });
  const m = b.see('adm', (q) => q.person('dma'))!;
  assert.equal(m.leaving, null, '没有离开安排的不列');
  await b.go('adm', 'person.edit', { personId: 'dma' }, { leaveOn: LAST });
  assert.match(b.see('adm', (q) => q.person('dma'))!.leaving!.duties.map((d: { text: string; note: string }) => `${d.text}：${d.note}`).join('\n'), /管理人：另有.*可继续办理/);
});
