// 2.2.0 谁在做、一天能排多少：缺人时三份加起来就是剩余；没人做的停住并提醒；请假的顺延，不报成几件事。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sceneData } from '../src/demo/store.ts';
import { assigners, headsTold, standsFor } from '../src/plan/act.ts';
import { calcFresh } from '../src/plan/calc.ts';
import { headsOf, homesOn } from '../src/plan/crew.ts';
import type { Calc, Day, Id, Person, State, Task } from '../src/plan/types.ts';
import { board } from './support/keep.ts';

type Row = Record<string, any>;
const base = sceneData('s0').state;
const state = (today: Day, change: (s: State) => void): State => {
  const s = structuredClone(base);
  s.today = today;
  s.tasks = {};
  s.others = {};
  change(s);
  return s;
};
const person = (id: Id, name: string, more: Partial<Person> = {}): Person => ({ id, name, roles: ['开发'], groupId: 'gcl', max: 100, active: true, leaves: [], ...more });
const task = (id: Id, more: Partial<Task>): Task => ({ ...structuredClone(base.tasks.K102), id, after: [], serves: [], arNos: [], state: '进行中', groupId: 'gcl', people: [], count: 1, ratio: 100, pd: 10, left: 10, plan: null, ...more } as Task);
const three = (c: Calc, id: Id) => { const { doing, gap, later } = c.spread(c.s.tasks[id]); return [doing, gap, later]; };

test('G23 缺人七行：在做、待分、待重排加起来就是剩余，预计完成只按在做的人算', () => {
  const at = (today: Day, left: number, stay: boolean) => calcFresh(state(today, (s) => {
    s.people.a = person('a', '开发甲', { leaveOn: '2027-03-02' });
    s.people.b = person('b', '开发乙', stay ? {} : { leaveOn: '2027-03-02' });
    s.tasks.K1 = task('K1', { people: ['a', 'b'], ownerId: 'a', count: 2, left, leftFrom: today, startedOn: '2027-03-01', plan: { start: '2027-03-01', end: '2027-03-05' } });
  }));
  const rows: [Day, number, boolean, number[], Day | null][] = [
    ['2027-03-03', 6, true, [3, 3, 0], '2027-03-10'],
    ['2027-03-04', 5, true, [3, 2, 0], '2027-03-10'],
    ['2027-03-05', 4, true, [3, 1, 0], '2027-03-10'],
    ['2027-03-08', 3, true, [3, 0, 0], '2027-03-10'],
    ['2027-03-03', 6, false, [0, 6, 0], null],
    ['2027-03-05', 6, false, [0, 2, 4], null],
    ['2027-03-08', 6, false, [0, 0, 6], null]
  ];
  for (const [today, left, stay, want, end] of rows) {
    const c = at(today, left, stay), got = three(c, 'K1');
    assert.deepEqual([got, c.task.K1.end], [want, end], `${today} ${stay ? '走一人' : '两人都走'}`);
    assert.equal(got[0] + got[1] + got[2], c.leftNow(c.s.tasks.K1), '三份就是剩余');
  }
});

test('G24 按人数的组没有名字照样推进；按名单的组一个名字都没有的停住', () => {
  const c = calcFresh(state('2027-03-08', (s) => {
    s.groups.gn = { ...s.groups.gcl, id: 'gn', name: '云侧外包组', mode: '人数', headcount: 2 };
    s.tasks.K1 = task('K1', { groupId: 'gn', count: 2, leftFrom: '2027-03-04' });
    s.tasks.K2 = task('K2', { count: 2, leftFrom: '2027-03-04' });
  }));
  assert.deepEqual([c.leftNow(c.s.tasks.K1), c.stalled(c.s.tasks.K1)], [6, false]);
  assert.deepEqual([c.leftNow(c.s.tasks.K2), c.stalled(c.s.tasks.K2), c.task.K2.end], [10, true, null]);
});

test('G24 没有执行人的进行中任务：组长首页列出来，点开就是安排人员，安排完就没了', async (t) => {
  const b = await board(t, { prepare: (s) => { Object.assign(s.tasks.K102, { people: [], ownerId: null }); } });
  const bare = (who: Id) => b.see(who, (q) => q.home()).todo.find(({ id }: Row) => id === 'bare:gcl') as Row | undefined;
  assert.match(bare('dla')!.title, /客户端组有 1 项任务没有执行人，等待接手/);
  assert.equal(bare('dlb'), undefined, '只给本组组长');
  const { act } = bare('dla')!;
  await b.go('dla', act.type, act.payload, { ownerId: 'dev1', people: ['dev1'], reason: '接手' });
  assert.equal(bare('dla'), undefined);
  assert.deepEqual(b.state.tasks.K102.people, ['dev1']);
});

// R9：预约 3 月 10 日离组，当天就被撤了副组长
test('G05 预约离组的副组长当到最后在组日；到期后再进组不自动恢复；改回长期就一直当', async (t) => {
  const b = await board(t), now = () => [homesOn(b.state.people.dev2, b.state.today).includes('gcl'), headsOf(b.state, 'gcl').includes('dev2')];
  await b.go('dm', 'group.edit', { groupId: 'gcl' }, { deputyIds: ['dev2'] });
  const out = await b.go('dla', 'group.member', { personId: 'dev2', groupId: 'gcl', out: true }, { last: '2027-03-10', reason: '离组' });
  assert.ok(out.changes.some((k) => /副组长职务到 3 月 10 日为止/.test(k)), out.changes.join('\n'));
  assert.deepEqual(now(), [true, true]);
  // 撤回预约，职务照旧；再预约一次，并写好 3 月 22 日回来
  const back = (joins: object[]) => b.go('dm', 'person.edit', { personId: 'dev2' }, { joins, reason: '调整' });
  await back([{ groupId: 'gcl', ratio: 100, from: null, to: null }]);
  assert.equal(b.state.groups.gcl.headTo, undefined);
  await back([{ groupId: 'gcl', ratio: 100, from: null, to: '2027-03-10' }, { groupId: 'gcl', ratio: 100, from: '2027-03-22', to: null }]);
  for (const [day, want] of [['2027-03-10', [true, true]], ['2027-03-11', [false, false]], ['2027-03-22', [true, false]]] as const) {
    await b.to(day);
    assert.deepEqual(now(), want, day);
  }
  // 名单里只写在组，要重新任命才算
  await b.go('dm', 'group.edit', { groupId: 'gcl' }, { deputyIds: ['dev2'] });
  assert.deepEqual([now(), b.state.groups.gcl.headTo], [[true, true], undefined]);
});

test('G26 同一段请假里每天压着的工作不一样多，只算一件事', () => {
  const c = calcFresh(state('2027-03-08', (s) => {
    s.people.a = person('a', '开发甲', { leaves: [{ id: 'l1', from: '2027-03-09', to: '2027-03-11', why: '有事' }] });
    const other = (id: Id, from: Day, to: Day, ratio: number) => { s.others[id] = { id, name: id, groupId: 'gcl', personId: 'a', count: 1, ratio, from, to } as State['others'][string]; };
    other('值守', '2027-03-08', '2027-03-11', 30);
    other('培训', '2027-03-10', '2027-03-10', 20);
  }));
  const l = c.overs('person', 'a');
  assert.deepEqual(l.map((o) => [o.from, o.to, o.last.items.length]), [['2027-03-09', '2027-03-11', 2]]);
});

test('G20 先预留 2 人、再逐个点名：组里一直占 10 人天，个人只占点了名的那一份；取消名额只还没点名的', async (t) => {
  const b = await board(t, { prepare: (s) => {
    s.tasks = {};
    s.others = {};
    s.needs = {};
    for (const k of Object.values(s.shifts)) k.full = [];
    s.tasks.K1 = task('K1', { state: '等分配', people: [], count: 0, pd: 10, left: 0, startedOn: null, leftFrom: null, segs: [], ownerId: null, reply: { how: '接', readyOn: null, reason: '', on: s.today, by: 'dla' } } as Partial<Task>);
  } });
  const days = ['2027-03-08', '2027-03-09', '2027-03-10', '2027-03-11', '2027-03-12'];
  const sums = () => [days.reduce((n, d) => n + b.c.gday('gcl', d).used, 0), ...['dev1', 'dev2'].map((id) => days.reduce((n, d) => n + b.used(id, d), 0))];
  await b.go('dla', 'task.assign', { taskId: 'K1' }, { people: [], count: 2, ownerId: null, startOn: '2027-03-08', pd: 10, ratio: 100 });
  assert.deepEqual(sums(), [1000, 0, 0]);
  assert.match(b.see('dla', (q) => q.task('K1')).gapText, /剩余 10 人天：待分配 10 人天/);
  await b.no(/已预留 2 人，尚未分配到人/, 'dla', 'task.start', { taskId: 'K1' });
  const gap = (who: Id) => b.see(who, (q) => q.home()).todo.find(({ id }: Row) => id === 'gap:K1') as Row | undefined;
  assert.match(gap('dla')!.title, /2 人待分配/, '开工前两个工作日提醒');
  await b.go('dla', 'task.assign', { taskId: 'K1' }, (v) => ({ ...v, people: ['dev1'], count: 2, ownerId: 'dev1' }));
  assert.deepEqual(sums(), [1000, 500, 0]);
  assert.match(b.see('dla', (q) => q.task('K1')).peopleText, /开发 1、1 人待分配/);
  await b.go('dla', 'task.assign', { taskId: 'K1' }, (v) => ({ ...v, people: ['dev1', 'dev2'], count: 2 }));
  assert.deepEqual(sums(), [1000, 500, 500]);
  assert.equal(b.see('dla', (q) => q.task('K1')).gapText, '');
  assert.equal(gap('dla'), undefined);
  // 旧接口只传人、不传人数的照旧：要几人不会比点了名的少
  await b.go('dla', 'task.assign', { taskId: 'K1' }, (v) => ({ ...v, count: 1 }));
  assert.equal(b.state.tasks.K1.count, 2);
});

test('G21 逐人投入：张三 60%、李四 100%，10 人天要 7 个工作日；换人、统一调整都跟着变', async (t) => {
  const b = await board(t, { prepare: (s) => {
    s.tasks = {};
    s.others = {};
    s.needs = {};
    for (const k of Object.values(s.shifts)) k.full = [];
    s.tasks.K1 = task('K1', { people: ['dev1'], ownerId: 'dev1', pd: 10, left: 10, startedOn: s.today, leftFrom: s.today, segs: [{ from: s.today, to: null, people: ['dev1'], count: 1, ratio: 100, groupId: 'gcl' }] } as Partial<Task>);
  } });
  await b.go('dla', 'task.crew', { taskId: 'K1' }, { people: ['dev1', 'dev2'], count: 2, each: [{ personId: 'dev1', ratio: 60 }, { personId: 'dev2', ratio: 100 }] });
  const t1 = b.state.tasks.K1, today = b.state.today;
  assert.deepEqual([t1.ratios, t1.count, b.c.task.K1.days.length], [{ dev1: 60 }, 2, 7]);
  assert.deepEqual([b.used('dev1', today), b.used('dev2', today)], [60, 100]);
  assert.match(b.see('dla', (q) => q.task('K1')).ratioText, /开发 1 60%、开发 2 100%/);
  await b.go('dla', 'task.swap', { taskId: 'K1', fromId: 'dev1' }, { toId: 'dev6', reason: '换人' });
  assert.deepEqual(b.state.tasks.K1.ratios, { dev6: 60 }, '接手的人照原来那份');
  await b.go('dla', 'task.ratio', { taskId: 'K1' }, { ratio: 50, reason: '统一' });
  assert.equal(b.state.tasks.K1.ratios, undefined);
  // 少了人的那一份照剩余拆开，三份合起来还是剩余
  await b.go('dla', 'task.crew', { taskId: 'K1' }, { people: ['dev2'], count: 2, ownerId: 'dev2' });
  const { doing, gap, later } = b.c.spread(b.state.tasks.K1);
  assert.equal(doing + gap + later, b.c.leftNow(b.state.tasks.K1));
  assert.ok(gap > 0);
});

test('G22 最后一天只排还差的：两人不同投入、只有一天、正好除尽、有人待分，人和组合计都等于剩余', () => {
  const on = (more: Partial<Task>, leave: Day[] = []) => {
    const c = calcFresh(state('2027-03-08', (s) => {
      for (const id of ['a', 'b']) s.people[id] = person(id, id, { leaves: id === 'b' ? leave.map((d) => ({ id: d, from: d, to: d, why: '事假' })) : [] });
      s.tasks.K1 = task('K1', { state: '等开始', left: 0, startOn: '2027-03-08', ownerId: 'a', ...more });
    }));
    const of = (l: { taskId?: Id; ratio: number }[]) => l.reduce((n, i) => n + (i.taskId === 'K1' ? i.ratio : 0), 0);
    return c.task.K1.days.map((d) => [d.slice(5), of(c.pday('a', d).items), of(c.pday('b', d).items), of(c.gday('gcl', d).items)]);
  };
  const sum = (l: (string | number)[][], i: number) => l.reduce((n, r) => n + (r[i] as number), 0);
  const two = { people: ['a', 'b'], count: 2, ratio: 100, ratios: { a: 60 }, pd: 10 };
  const l = on(two);
  assert.deepEqual([l.length, l[0], l.at(-1), sum(l, 3), sum(l, 1) + sum(l, 2)], [7, ['03-08', 60, 100, 160], ['03-16', 15, 25, 40], 1000, 1000]);
  assert.deepEqual(on({ ...two, pd: 0.5 }), [['03-08', 19, 31, 50]], '除不尽的取整，合计不变');
  assert.deepEqual(on({ people: ['a'], count: 1, ratio: 100, pd: 0.4 }), [['03-08', 40, 0, 40]]);
  assert.deepEqual(on({ people: ['a', 'b'], count: 2, ratio: 100, pd: 4 }), [['03-08', 100, 100, 200], ['03-09', 100, 100, 200]], '正好除尽的不变');
  assert.deepEqual(on({ people: ['a'], count: 2, ratio: 100, pd: 2.5 }), [['03-08', 100, 0, 200], ['03-09', 50, 0, 50]], '待分的不超过剩余');
  assert.deepEqual(on(two, ['2027-03-16']).at(-1), ['03-16', 40, 0, 40], '那天请假的不分');
});

test('G22 最后一天的余数：收口、更新剩余以后不变回整天，冻结的合计等于工作量；拖过去的几天照实记', async (t) => {
  const b = await board(t, { prepare: (s) => {
    s.tasks = {};
    s.others = {};
    s.needs = {};
    for (const k of Object.values(s.shifts)) k.full = [];
    for (const id of ['K1', 'K2', 'K3']) s.tasks[id] = task(id, { people: [], state: '等分配', segs: [], startedOn: null, pd: 2.4, left: 0, count: 1, name: `任务 ${id}` });
  } });
  const plan = (taskId: Id, people: Id[], each: object[] = []) => b.go('dla', 'task.assign', { taskId }, (v) => ({ ...v, people, ownerId: people[0], count: people.length, ratio: 100, each, reason: '试' }));
  await plan('K1', ['dev1', 'dev2'], [{ personId: 'dev1', ratio: 60 }]);   // 周四 160，周五 80
  await plan('K2', ['dev3']);                                             // 周四、五各 100，周一 40
  await plan('K3', ['dev6']);
  for (const taskId of ['K1', 'K2', 'K3']) await b.go('dla', 'task.start', { taskId }, { on: '2027-03-04' });
  await b.to('2027-03-05');
  assert.deepEqual([b.used('dev1', '2027-03-05'), b.used('dev2', '2027-03-05')], [30, 50]);
  await b.go('dla', 'task.finish', { taskId: 'K1' });
  assert.deepEqual(b.state.tasks.K1.segs[0].part, { '2027-03-05': 80 });
  assert.deepEqual([b.used('dev1', '2027-03-05'), b.used('dev2', '2027-03-05')], [30, 50], '完成以后不变回整天');
  await b.to('2027-03-08');
  await b.go('dla', 'task.left', { taskId: 'K2' }, { left: 0 });
  assert.equal(b.used('dev3', '2027-03-08'), 40, '剩 0 的，今天只做了还差的');
  await b.to('2027-03-10');
  assert.match(b.form('dla', 'task.finish', { taskId: 'K3' }).opts.spentText, /4\.4 人天/);
  await b.go('dla', 'task.finish', { taskId: 'K3' });
  await b.to('2027-03-11');
  const past = (await b.s.call('/state')).body.past as Row, had = (who: Id, key: Id) => Object.keys(past).filter((d) => d >= '2027-03-04').sort()
    .flatMap((d) => past[d].people[who].items.filter((i: Row) => i[0] === key).map((i: Row) => i[1]));
  assert.deepEqual([had('dev1', 'K1'), had('dev2', 'K1')], [[60, 30], [100, 50]]);
  assert.deepEqual(had('dev6', 'K3'), [100, 100, 40, 100, 100], '过了预计完成日还没点完成的，按每天的投入记');
});

// 收尾走查：SE 组长就是 SE 组的正组长，请假当天代办又找回本人，开发经理一直接不到
test('G09 正副组长同一天都请假：开发组找开发经理，测试组找测试经理，SE 组找开发经理；代办的也请假就再往下；第二天换回来', async (t) => {
  const today = '2027-03-04', b = await board(t, { today });
  const stand = (gid: Id) => assigners(b.state, gid), off = (who: Id) => b.go('dm', 'leave.add', { personId: who }, { from: today, to: today, why: '事假' });
  for (const [gid, deputy] of [['gcl', 'dev2'], ['gta', 't1'], ['gse', 'se1']] as const) await b.go('dm', 'group.edit', { groupId: gid }, { deputyIds: [deputy] });
  for (const who of ['dla', 'tl', 'sel']) await off(who);
  assert.deepEqual([stand('gcl'), stand('gta'), stand('gse')], [['dev2'], ['t1'], ['se1']], '正组长不在，副组长办');
  for (const who of ['dev2', 't1', 'se1']) await off(who);
  const chiefs = ['dm', 'dma', 'dmb', 'dmc'];
  assert.deepEqual([stand('gcl').sort(), stand('gta'), stand('gse').sort()], [chiefs, ['tm'], chiefs]);
  for (const gid of ['gcl', 'gse']) assert.ok(standsFor(b.state, gid, b.state.people.dm) && !standsFor(b.state, gid, b.state.people.tm), gid);
  assert.ok(headsTold(b.state, 'gse').includes('sel') && headsTold(b.state, 'gse').includes('dm'), '本人和代办的都告诉');
  await off('tm');
  assert.deepEqual(stand('gta').sort(), chiefs, '测试经理也请假，找管这个组的开发经理');
  for (const who of chiefs.slice(1)) await off(who);
  await b.go('adm', 'leave.add', { personId: 'dm' }, { from: today, to: today, why: '事假' });
  assert.deepEqual([stand('gcl'), stand('gse')], [['adm'], ['adm']], '最后是管理员');
  await b.to('2027-03-05');
  assert.deepEqual([stand('gcl'), stand('gta'), stand('gse')], [['dla', 'dev2'], ['tl', 't1'], ['sel', 'se1']]);
});
