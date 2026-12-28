// 2.1.0 检视发现的反例：各自留一条，改回去就会失败。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { C, CB, D, G, S, T, eq, fresh, go, has, list, more, newest, no, ok, st, t } from './support/plan-check.ts';
import { within } from '../src/plan/ctx.ts';
import { act as core } from '../src/plan/act.ts';
import { board } from './support/board.ts';
import type { Id, Task } from '../src/plan/types.ts';

const home = (me: Id) => CB.home(me, 'all');
const reject = () => {
  go('adm', 'test.reject', { taskId: 'K604' }, { reason: '搜不到旧消息', fixIds: ['K601'] });
  return newest('tasks', k => k.fixOf === 'K601').id;
};
/** 照着一条任务造一条还没分工的 */
const blank = (id: Id, from: Id, more: Partial<Task>) => {
  st().tasks[id] = {
    ...structuredClone(T(from)), id, groupId: null, people: [], count: 0, ownerId: null, state: '等分配', reply: null, asks: [], segs: [], plan: null,
    firstPlan: null, plans: [], startOn: null, startedOn: null, doneOn: null, after: [], pd: 2, left: 2, leftFrom: null, suggest: null, ...more
  };
};
const hand = (l: [Id, Id][]) => go('se1', 'work.hand', { taskIds: l.map(([i]) => i) }, { items: l.map(([taskId, groupId]) => ({ taskId, groupId, how: '登记' as const })) });

t('P60 别的火车的经理请过提前，不替我把今天要协调的事移走；自己请过才移走', () => {
  fresh();
  st().trains.im.managers = ['dma'];
  T('K104').serves.push('T4');
  const row = () => {
    CB.store.setMe('dm');
    const [tab, it] = Object.entries(CB.q.boss()!.rows).flatMap(([k, l]) => l.filter(i => i.title === '协调同步接口').map(i => [k, JSON.stringify(i)]))[0];
    return [tab, it.includes('已请')];
  };
  const was = row(), ask = (me: Id, on: string) => go(me, 'work.ask', { taskId: 'K104' }, { wantBy: on, text: '请提前' });
  eq(was, ['today', false]);
  ask('dma', D(3, 11));
  eq(row(), was);
  ask('dm', D(3, 9));
  eq(row()[1], true);
});

t('P61 共用的代码退回以后 SE 还没选：那一班的经理收到通知，写有风险，不预选上车；选了就没有了', () => {
  fresh();
  go('dm', 'target.merge', { targetIds: ['T62', 'T63'] });
  const n = st().notices.length, f = reject(), risk = () => S().risks('T63').some(r => r.code === '待选修复');
  has(st().notices.slice(n).filter(k => k.to === 'dm').map(k => k.text).join(), '由 SE 选择是否带修复');
  eq([risk(), S().fit('T63').code], [true, '有风险']);
  CB.store.advanceTo(C().shift['im-9.1'].seal);
  CB.store.setMe('dm');
  eq(CB.act.form('shift.board', { shiftId: 'im-9.1' }).vals.items.find((i: { targetId: Id }) => i.targetId === 'T63')!.how, '先不定');
  go('se1', 'fix.choose', { taskId: f }, { items: [{ targetId: 'T63', how: '沿用' }] });
  eq([risk(), S().fit('T63').code === '有风险'], [false, false]);
});

t('P62 一条测试测着两班，一班带修复、一班沿用：沿用的接着测，带修复的另排；重复提交不多排；没退回过的不写已退回', () => {
  fresh();
  st().targets.TZ = { ...structuredClone(G('T63')), id: 'TZ', trainId: 'ta', plan: null, firstPlan: null, merged: null };
  T('K601').serves.push('TZ');
  const { segs, startedOn, leftFrom } = structuredClone(T('K604'));
  Object.assign(T('K605'), { serves: ['T63', 'TZ'], state: '进行中', doneOn: null, left: 2, segs, startedOn, leftFrom });
  const f = reject(), both = { targetId: 'T63', how: '带修复' as const };
  go('se1', 'fix.choose', { taskId: f }, { items: [both, both, { targetId: 'TZ', how: '沿用' }] });
  const re = list(st().tasks).filter(k => k.retestOf === 'K605');
  eq([T('K605').state, T('K605').serves, T('K605').after.includes(f), T(f).serves], ['进行中', ['TZ'], false, ['T62', 'T63']]);
  eq(re.map(k => [k.state, k.serves]), [['等修复', ['T63']]]);
  const row = home('tm').watch.find(i => i.id === `back:${re[0].id}`);
  has(row!.title, '共用代码返修，待复测');
});

t('P63 核实投入：关联到已有任务，它的目标不少一项工作；测试的前序没做完，不能登记完成，也不能补记开始', () => {
  fresh();
  const { groupId } = T('K601');
  T('K601').serves = ['T62'];
  blank('KN', 'K601', { serves: ['T63'], arNos: ['AR-N1'] });
  blank('KO', 'K601', { serves: ['T63'], arNos: ['AR-N2'], componentId: 'c-and' });
  hand([['KN', groupId!]]);
  go('adm', 'work.check', { taskIds: ['KN'] }, { items: [{ taskId: 'KN', how: '关联', sameId: 'K601' }] });
  eq([T('K601').serves, C().work('T63').some(k => k.id === 'K601')], [['T62', 'T63'], true]);
  blank('KT', 'K103', { arNos: [] });
  hand([['KT', 'gta']]);
  const row = { taskId: 'KT', people: ['t2'], ownerId: 't2', left: 2, ratio: 50, reason: '' };
  no('前序任务尚未完成', 'adm', 'work.check', { taskIds: ['KT'] }, { items: [{ ...row, how: '做完', on: D(3, 2) }] });
  no('前序任务尚未完成', 'adm', 'work.check', { taskIds: ['KT'] }, { items: [{ ...row, how: '安排', startedOn: D(3, 2) }] });
});

t('P64 登记已有分工：等产品补充的、指定了别人的不混进来；组长退回的合成一件；没核实的写在等谁核实，不算已回复', () => {
  fresh();
  const ds = Array.from({ length: 6 }, (_, i) => {
    const { demandId } = T('K601'), id = `DH${i}`, cid = `CH${i}`, tid = `TH${i}`;
    st().demands[id] = { ...structuredClone(st().demands[demandId]), id, name: `接管 ${i}` };
    st().contents[cid] = { ...structuredClone(st().contents[G('T62').contentId]), id: cid, demandId: id };
    st().targets[tid] = { ...structuredClone(G('T62')), id: tid, contentId: cid, plan: null, firstPlan: null, plans: [], merged: null };
    st().order.push(id);
    blank(`KH${i}`, 'K601', { demandId: id, serves: [tid], arNos: [`AR-H${i}`] });
    return id;
  });
  st().people.dev8.roles = ['SE'];
  st().demands[ds[4]].back = { on: st().today, by: 'se1', reason: '范围不清' };
  st().demands[ds[5]].seId = 'dev8';
  const mine = () => {
    CB.store.setMe('se1');
    return CB.act.form('work.hand', {}).vals.items.map((i: { taskId: Id }) => i.taskId).filter((i: Id) => i.startsWith('KH'));
  };
  eq(mine(), ['KH0', 'KH1', 'KH2', 'KH3']);
  ok(!home('se1').todo.concat(home('se1').watch).some(i => i?.id === `split:${ds[5]}`));
  hand(ds.slice(0, 4).map((_, i) => [`KH${i}`, 'gsv']));
  has(JSON.stringify(home(st().demands[ds[0]].by!).watch), '核实投入');
  has(JSON.stringify(CB.q.demand(ds[0])), '已回复 0/1 个组');
  go('dlb', 'work.check', { groupId: 'gsv' }, v => ({ items: v.items.map(i => ({ ...i, how: '退回' as const, reason: '不是本组在做' })) }));
  const todo = home('se1').todo.filter(i => /KH\d|split:had/.test(JSON.stringify([i.id, i.acts])));
  eq(todo.map(i => i.id), ['split:had']);
  has(todo[0].why, '4 项由组长退回');
});

t('P65 补丁的新增工作：从回执先加交付内容，带着这一班；不替产品写期望；全量测试叠在一起的，只写真正重叠的那几天', () => {
  fresh();
  const only = list(st().shifts).find(k => k.kind === '常规' && !k.off && new Set(list(st().targets).filter(g => !g.withdrawn && ((g.board || g.released)?.shiftId ?? g.plan) === k.id).map(g => C().demandOf(g.id).id)).size === 1
    && !C().demandOf(list(st().targets).find(g => !g.withdrawn && ((g.board || g.released)?.shiftId ?? g.plan) === k.id)!.id).track);
  ok(only, '样例里有只涉及一条需求的班次');
  const as = st().trains[only!.trainId].managers[0], r = go(as, 'shift.patch', { trainId: only!.trainId, repairOf: only!.id }, { patchFor: '发布后追加' }), to = more(r)!;
  const id = newest('shifts', k => k.kind === '补丁').id;
  eq(to.type, 'content.add');
  const added = go(as, 'content.add', to.payload as never, { name: '补丁里的新工作' });
  const g = newest('targets', () => true);
  eq([g.trainId, g.hint, g.expect, g.plan], [only!.trainId, id, null, null]);
  const put = more(added)!;
  eq(put.type, 'plan.set');
  go(as, 'plan.set', put.payload as never);
  eq(st().targets[g.id].plan, id);
  const o = C().overs('person', 't1').filter(k => S().clash(k.last.items));
  for (const k of o) for (const d of C().cal.range(k.from, k.to)) eq(S().clash(C().pday('t1', d).items), S().clash(k.last.items));
});

test('P66 转版拆分：选过的“沿用”跟着新目标走；两列先后拆同一批 SR，放在同一项内容下；换了本班版本，未定的项数重新算', () => {
  const b = board(undefined, { me: 'dm' }), s = b.state, L = <V>(o: Record<string, V>) => Object.values(o);
  s.diffs = {};
  s.trains.im.managers = ['dm'];
  s.srs['SR-2204'].serve = ['T3', 'T4'];
  s.ars['AR-5119'].versionId = 'v-and-9.4';
  s.tasks.KF = { ...structuredClone(s.tasks.K102), id: 'KF', phase: '返修', fixOf: 'K102', serves: [], choices: { T3: { how: '沿用', on: s.today, by: 'se1' } } };
  const move = (trainId: Id, target: Id, shiftId: Id) => {
    const id = `X-${trainId}`;
    b.state.diffs[id] = {
      id, key: id, kind: '版本', on: s.today, status: '等处理', how: '', no: 'SR-2204', title: id, text: id, from: '', to: '', demandId: 'D1', targetIds: [target], taskIds: [], trainId, shiftId, versionId: 'v-and-9.4'
    } as never;
    b.save('diff.handle', { diffId: id }, undefined, { how: '改计划', reason: '改版' });
  };
  move('am', 'T3', 'am-9.4');
  const now = L(b.state.targets).find(g => /SR-2204/.test(b.state.contents[g.contentId].name))!;
  assert.equal(b.state.tasks.KF.choices![now.id].how, '沿用');
  move('im', 'T4', L(b.state.shifts).filter(k => k.trainId === 'im' && !k.released && k.id !== b.state.targets.T4.plan).at(-1)!.id);
  const made = L(b.state.contents).filter(k => /SR-2204/.test(k.name));
  assert.deepEqual([made.length, L(b.state.targets).filter(g => g.contentId === made[0].id).map(g => g.trainId)], [1, ['am', 'im']]);

  (b.state.refresh.at ||= {})['shift:am-9.4'] = { on: s.today, by: 'dm', left: ['SR-X'] } as never;
  const { rows } = within(b.ctx(), () => core.form('version.map', { shiftId: 'am-9.4' }).vals);
  b.save('version.map', { shiftId: 'am-9.4' }, undefined, { rows });
  assert.deepEqual(b.state.refresh.at['shift:am-9.4'].left, ['SR-X'], '版本没变的不动');
  b.save('version.map', { shiftId: 'am-9.4' }, undefined, { rows: rows.map((r: { componentId: Id }, i: number) => (i ? r : { componentId: r.componentId, versionId: null, no: '9.9.9.9', lead: null })) });
  assert.equal(b.state.refresh.at['shift:am-9.4'].left, undefined);
});
