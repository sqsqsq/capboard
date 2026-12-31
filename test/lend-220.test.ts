// 2.2.0 临时投入和组间借调：跨过长期变化日分段、先借人数再点名部门总量不变、几个组共用人员时的四个数。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sceneData } from '../src/demo/store.ts';
import { act } from '../src/plan/act.ts';
import { calcFresh } from '../src/plan/calc.ts';
import { clashes, sharesOn } from '../src/plan/crew.ts';
import type { Calc, Day, Group, Id, Join, Person, State, Task } from '../src/plan/types.ts';
import { board } from './support/keep.ts';

const base = sceneData('s0').state, D = '2027-03-08';
const person = (id: Id, joins: Record<Id, number>, more: Partial<Person> = {}): Person => {
  const l = Object.entries(joins);
  return { id, name: id, roles: ['开发'], groupId: l.length === 1 ? l[0][0] : null, max: 100, active: true, leaves: [], ...l.length > 1 || l.some(([, n]) => n !== 100) ? { joins: l.map(([groupId, ratio]) => ({ groupId, ratio })) } : {}, ...more };
};
const group = (id: Id, name: string, more: Partial<Group> = {}): Group => ({ id, name, kind: '开发', mode: '名单', headcount: 0, leadId: null, ...more });
const task = (id: Id, groupId: Id, count: number, more: Partial<Task> = {}): Task => ({
  ...structuredClone(base.tasks.K102), id, after: [], serves: [], arNos: [], segs: [], state: '等开始', startedOn: null, startOn: D, groupId, people: [], count, ratio: 100, pd: count * 5, left: count * 5, plan: null, ...more
} as Task);
/** 只留要看的几个组和人，今天是 3 月 8 日（周一） */
const world = (s: State, change: (s: State) => void) => {
  s.tasks = {};
  s.others = {};
  s.needs = {};
  for (const k of Object.values(s.shifts)) k.full = [];
  for (const id of ['甲', '乙', '丙']) s.groups[id] = group(id, `${id}组`);
  change(s);
};
const make = (change: (s: State) => void): State => {
  const s = structuredClone(base);
  s.today = D;
  world(s, change);
  return s;
};
const room = (c: Calc, gid: Id, d: Day = D) => (({ cap, used }) => cap - used)(c.gday(gid, d));

test('G01 共享余量：张三约定甲 40、乙 30、丙 30，甲已排 70', () => {
  const at = (more: (s: State) => void) => calcFresh(make((s) => {
    s.people.张三 = person('张三', { 甲: 40, 乙: 30, 丙: 30 });
    s.tasks.K1 = task('K1', '甲', 1, { people: ['张三'], ratio: 70, pd: 3.5, left: 3.5 });
    more(s);
  }));
  const four = (c: Calc) => (({ free, own, need, clear, hit }) => [free, own, need, clear, hit])(c.room('张三', '丙', D));
  const only = at((s) => { s.tasks.K2 = task('K2', '乙', 1, { ratio: 20, pd: 1, left: 1 }); });
  assert.deepEqual(four(only), [30, 30, 20, 10, ['乙']], '乙预留 20，只有张三能做');
  assert.deepEqual([only.fit(D).lack, only.tight()], [0, []]);
  const zhao = at((s) => { s.people.赵六 = person('赵六', { 乙: 100 }); s.tasks.K2 = task('K2', '乙', 1, { ratio: 20, pd: 1, left: 1 }); });
  assert.deepEqual(four(zhao), [30, 30, 0, 30, []], '乙另有赵六空着，不扣张三');
  const both = at((s) => {
    s.people.王五 = person('王五', { 甲: 100 });
    for (const [id, g] of [['K2', '乙'], ['K3', '丙']]) s.tasks[id] = task(id, g, 1, { ratio: 30, pd: 1.5, left: 1.5 });
  });
  assert.deepEqual([room(both, '乙'), room(both, '丙')], [0, 0], '单看哪个组都排得下');
  assert.deepEqual(both.tight().map(({ from, to, n, lack, groups }) => [from, to, n, lack, [...groups].sort()]), [[D, '2027-03-12', 5, 30, ['丙', '乙']]], '合起来每天缺 30，五天缺 1.5 人天，只记一次');
  assert.equal(room(both, '甲'), 100, '甲组还空着的王五不能拿来抵');
});

test('G03 一天的账：约定甲 60、乙 40，三种排法下两个组和个人各还剩多少', () => {
  const at = (a: number, b: number) => {
    const c = calcFresh(make((s) => {
      s.people.张三 = person('张三', { 甲: 60, 乙: 40 });
      for (const [id, g, n] of [['K1', '甲', a], ['K2', '乙', b]] as const) s.tasks[id] = task(id, g, 1, { people: ['张三'], ratio: n, pd: n / 20, left: n / 20 });
    }));
    const y = c.pday('张三', D);
    return [c.room('张三', '甲', D).own, c.room('张三', '乙', D).own, Math.max(0, y.cap - y.used), y.over];
  };
  assert.deepEqual([at(30, 10), at(80, 10), at(80, 40)], [[30, 30, 60, 0], [0, 10, 10, 0], [0, 0, 0, 20]]);
});

test('G33 先借 3 人，再点名 2 人，再派任务：部门还能排的数一直不变', () => {
  const at = (more: (s: State) => void) => calcFresh(make((s) => {
    for (const id of ['a1', 'a2', 'a3', 'a4']) s.people[id] = person(id, { 甲: 100 });
    s.people.b1 = person('b1', { 乙: 100 });
    s.tasks.K1 = task('K1', '甲', 1);
    s.tasks.K2 = task('K2', '乙', 2);
    s.loans = { ln1: { id: 'ln1', fromId: '甲', groupId: '乙', from: D, to: '2027-03-19', count: 3, ratio: 100, on: D, by: null } };
    more(s);
  }));
  const named = (s: State) => { for (const id of ['a1', 'a2']) s.people[id].temps = [{ id: `t${id}`, from: D, to: '2027-03-19', groupId: '乙', ratio: 100, outs: [{ groupId: '甲', ratio: 100 }], loanId: 'ln1', on: D, by: null }]; };
  const steps = [at(() => {}), at(named), at((s) => { named(s); s.tasks.K2.people = ['a1', 'a2']; })];
  assert.deepEqual(steps.map((c) => [room(c, '甲'), room(c, '乙'), room(c, '甲') + room(c, '乙')]), [[0, 200, 200], [0, 200, 200], [0, 200, 200]]);
  assert.deepEqual(steps.map((c) => c.due('乙', D)), [300, 100, 100], '没点名的那部分写明是预计借入');
  assert.deepEqual([steps[1].gday('甲', '2027-03-22').cap, steps[1].gday('乙', '2027-03-22').cap], [400, 100], '到期恢复');
  // 过了的几天没点名，不往后挪
  const late = make((s) => { for (const id of ['a1', 'a2', 'a3', 'a4']) s.people[id] = person(id, { 甲: 100 }); s.loans = { ln1: { id: 'ln1', fromId: '甲', groupId: '乙', from: D, to: '2027-03-12', count: 1, ratio: 100, on: D, by: null } }; });
  late.today = '2027-03-11';
  const c = calcFresh(late);
  assert.deepEqual(['2027-03-10', '2027-03-11', '2027-03-12', '2027-03-15'].map((d) => [c.due('乙', d), c.gday('甲', d).used]), [[0, 0], [100, 100], [100, 100], [0, 0]]);
});

test('G34 按人数管理的组：借来的另加，点了名的人在原组整份占着；借出的从总量里留出来', () => {
  const c = calcFresh(make((s) => {
    s.groups.外 = group('外', '外包组', { mode: '人数', headcount: 4 });
    s.people.a1 = person('a1', { 甲: 100 }, { temps: [{ id: 't1', from: D, to: '2027-03-12', groupId: '外', ratio: 60, outs: [{ groupId: '甲', ratio: 60 }], loanId: 'ln1', on: D, by: null }] });
    s.loans = {
      ln1: { id: 'ln1', fromId: '甲', groupId: '外', from: D, to: '2027-03-12', count: 1, ratio: 60, on: D, by: null },
      ln2: { id: 'ln2', fromId: '外', groupId: '乙', from: '2027-03-15', to: '2027-03-19', count: 1.5, ratio: 100, on: D, by: null }
    };
  }));
  assert.deepEqual([c.gday('外', D).cap, c.pday('a1', D).used, room(c, '甲')], [460, 60, 40]);
  assert.deepEqual([c.gday('外', '2027-03-15').cap, c.gday('外', '2027-03-15').used, c.gday('乙', '2027-03-15').cap], [400, 150, 150]);
});

const cross = (s: State) => world(s, () => {
  const joins: Join[] = [{ groupId: 'gcl', to: '2027-03-31', ratio: 100 }, { groupId: 'gcl', from: '2027-04-01', ratio: 80 }, { groupId: '乙', from: '2027-04-01', ratio: 20 }];
  Object.assign(s.people.dev1, { max: 100, groupId: null, joins });
});
type Seen = Record<string, any>;
const flat = (v: unknown): string => String(v).replaceAll(/\s/g, '');
test('G30 目标 60% 跨过长期变化日：前一段多给 60、后一段多给 40，两段都是甲 40 / 乙 60', async (t) => {
  const b = await board(t, { prepare: cross }), p = { rows: [{ personId: 'dev1' }], groupId: '乙', from: '2027-03-22', to: '2027-04-09', way: '目标', ratio: 60 };
  const [one] = (b.see('dm', () => act.preview('temp.set', p)) as Seen).people;
  assert.deepEqual(one.segs.map((k: Record<string, string>) => [flat(k.days), flat(k.now)]), [['3月22～31日', '客户端组40%、乙组60%'], ['4月1～9日', '客户端组40%、乙组60%']]);
  assert.equal(flat(one.then), '4月10日起恢复：客户端组80%、乙组20%');
  await b.go('dm', 'temp.set', {}, p);
  const q = b.state.people.dev1;
  assert.deepEqual(q.temps!.map(({ from, to, ratio, outs, aim }) => [from, to, ratio, outs, aim]), [
    ['2027-03-22', '2027-03-31', 60, [{ groupId: 'gcl', ratio: 60 }], 60], ['2027-04-01', '2027-04-09', 40, [{ groupId: 'gcl', ratio: 40 }], 60]
  ]);
  assert.deepEqual([clashes(q, '2027-03-04'), [...sharesOn(q, '2027-04-12')]], [[], [['gcl', 80], ['乙', 20]]]);
  // 长期安排以后又变了：不越界也要写出最后各组多少，和登记时的目标对不上要提醒
  const joins = [{ groupId: 'gcl', ratio: 100, from: null, to: '2027-03-31' }, { groupId: 'gcl', ratio: 70, from: '2027-04-01', to: null }, { groupId: '乙', ratio: 30, from: '2027-04-01', to: null }];
  const edit = await b.preview('dm', 'person.edit', { personId: 'dev1' }, { joins });
  assert.match(flat(edit.warnings.join('\n')), /4月1～9日有临时支援，保存后为客户端组30%、乙组70%（原为客户端组40%、乙组60%）。登记时的目标是乙组60%/);
});

test('G31 重叠的临时支援：甲 40 / 乙 60 期间再从乙抽 30 支援丙，那几天是 40/30/30，之后各自恢复', async (t) => {
  const b = await board(t, { prepare: (s) => world(s, () => { Object.assign(s.people.dev1, { max: 100, groupId: 'gcl' }); delete s.people.dev1.joins; }) });
  await b.go('dm', 'temp.set', {}, { rows: [{ personId: 'dev1' }], groupId: '乙', from: '2027-03-08', to: '2027-03-31', ratio: 60 });
  const more = { groupId: '丙', from: '2027-03-15', to: '2027-03-19', way: '调入', ratio: 30 };
  await b.no(/同时在客户端组、乙组，请选择从哪个组调出/, 'dm', 'temp.set', {}, { ...more, rows: [{ personId: 'dev1' }] });
  await b.go('dm', 'temp.set', {}, { ...more, rows: [{ personId: 'dev1', outs: [{ groupId: '乙' }] }] });
  const at = (d: Day) => Object.fromEntries([...sharesOn(b.state.people.dev1, d)].filter(([, n]) => n));
  assert.deepEqual([at('2027-03-12'), at('2027-03-17'), at('2027-03-22'), at('2027-04-01')], [{ gcl: 40, 乙: 60 }, { gcl: 40, 乙: 30, 丙: 30 }, { gcl: 40, 乙: 60 }, { gcl: 100 }]);
  // 按比例分摊是主动选的：甲 40、乙 60 各出 12、18
  const even = b.see('dm', () => act.preview('temp.set', { ...more, from: '2027-03-22', to: '2027-03-26', rows: [{ personId: 'dev1', even: true }] })) as Seen;
  assert.equal(flat(even.people[0].segs[0].now), '客户端组28%、乙组42%、丙组30%');
});

// R8：上游支援提前结束，下游的 30% 没了来源，乙组变成 −30%，加起来 130%
test('G32 叠着的支援：上游要缩短先指出下游哪几天；离组不拦，写成缺口并告诉双方；份额都不为负，重启一样', async (t) => {
  for (const lend of [false, true]) {
    const b = await board(t, { prepare: (s) => world(s, () => { Object.assign(s.people.dev1, { max: 100, groupId: 'gcl' }); delete s.people.dev1.joins; s.groups.丙.leadId = 'se1'; s.people.se1.roles = ['开发组长']; }) });
    const q = () => b.state.people.dev1, at = (d: Day) => Object.fromEntries([...sharesOn(q(), d)].filter(([, n]) => n)), last = '2027-03-12';
    if (lend) await b.go('dla', 'loan.add', {}, { fromId: 'gcl', groupId: 'gsv', from: D, to: '2027-03-31', count: 1, ratio: 60, rows: [{ personId: 'dev1' }], reason: '支援' });
    else await b.go('dm', 'temp.set', {}, { rows: [{ personId: 'dev1' }], groupId: 'gsv', from: D, to: '2027-03-31', ratio: 60 });
    const up = q().temps![0], loanId = up.loanId!;
    await b.go('dm', 'temp.set', {}, { rows: [{ personId: 'dev1', outs: [{ groupId: 'gsv' }] }], groupId: '丙', from: '2027-03-15', to: '2027-03-19', way: '调入', ratio: 30 });
    const why = /3 ?月 ?15～19 ?日.*支援丙组 30%，保存后来源不足/;
    if (lend) {
      await b.no(why, 'dlb', 'loan.end', { loanId }, { last, reason: '提前结束' });
      await b.no(why, 'dlb', 'loan.edit', { loanId }, { to: last, reason: '提前结束' });
    } else {
      await b.no(why, 'dm', 'temp.end', { personId: 'dev1', tempId: up.id }, { last });
      await b.no(why, 'dm', 'temp.set', { personId: 'dev1', tempId: up.id }, { rows: [{ personId: 'dev1' }], groupId: 'gsv', from: D, to: last, ratio: 60 });
    }
    // 不碰下游的日子照常缩短
    const ok = await b.preview('dm', lend ? 'loan.end' : 'temp.end', lend ? { loanId } : { personId: 'dev1', tempId: up.id }, { last: '2027-03-19' });
    assert.deepEqual(ok.errors, []);
    await b.go('dla', 'group.member', { personId: 'dev1', groupId: 'gcl', out: true }, { last, reason: '离组' });
    assert.deepEqual([at(last), at('2027-03-17'), clashes(q(), b.state.today)], [{ gcl: 40, gsv: 60 }, {}, []]);
    assert.deepEqual(['gcl', 'gsv', '丙'].map((g) => b.c.share('dev1', g, '2027-03-17')), [0, 0, 0]);
    assert.ok((await b.notices('dlb')).some((k) => /对云服务组的支援来源不足：3 ?月 ?13～31 ?日每天缺 60%/.test(k)), '调入组知道');
    assert.ok((await b.notices('se1')).some((k) => /对丙组的支援来源不足：3 ?月 ?15～19 ?日每天缺 30%/.test(k)), '丙组的承诺不悄悄消失');
    if (lend) {
      assert.equal(b.c.due('gsv', '2027-03-17'), 60, '回到待落实，由借出的组另外点人');
      const [row] = (b.see('dlb', (x) => x.group('gsv')) as Seen).loans;
      assert.match(row.state, /待落实 7.8 人天.*开发 1 在客户端组的投入不足，3 ?月 ?13～31 ?日需要换人/);
      await b.go('dla', 'loan.name', { loanId }, { rows: [{ personId: 'dev2', from: '2027-03-15' }], reason: '换人' });
      assert.equal(b.c.due('gsv', '2027-03-17'), 0);
    } else {
      const [row] = (b.see('dlb', (x) => x.group('gsv')) as Seen).temps;
      assert.match(row.lack, /3 ?月 ?13～31 ?日每天缺 60%，需要重新安排/);
    }
    assert.ok(b.see('se1', (x) => x.home()).todo.some((k: Seen) => /对丙组的支援来源不足/.test(k.title)));
  }
});

// R10：点了名的人请假，两边的借调都要看得出来
test('G37 支援期间请假：两边都写明哪天少多少人天，不算待落实；撤销后恢复', async (t) => {
  const b = await board(t), day = '2027-03-10', cap = () => b.c.gcap('gsv', day), before = cap();
  await b.go('dlb', 'loan.add', {}, { fromId: 'gcl', groupId: 'gsv', from: D, to: '2027-03-12', count: 1, ratio: 80, rows: [{ personId: 'dev2' }], reason: '支援' });
  const rows = () => ([['dlb', 'gsv'], ['dla', 'gcl']] as const).map(([who, g]) => (({ state, tone }) => [state, tone])((b.see(who, (x) => x.group(g)) as Seen).loans[0]));
  const fine = rows();
  await b.go('adm', 'leave.add', { personId: 'dev2' }, { from: day, to: day, why: '年假' });
  assert.deepEqual([cap(), b.c.due('gsv', day), b.c.share('dev2', 'gsv', '2027-03-11')], [before, 0, 80]);
  for (const [state, tone] of rows()) {
    assert.match(state, /^人员已落实；3 ?月 ?10 ?日开发 2 请假，少 0.8 人天$/);
    assert.equal(tone, 'warn');
  }
  for (const who of ['dla', 'dlb'] as const) assert.ok((await b.notices(who)).some((k) => /支援云服务组期间，3 ?月 ?10 ?日请假，少 0.8 人天/.test(k)), who);
  await b.go('adm', 'leave.remove', { personId: 'dev2', leaveId: b.state.people.dev2.leaves.at(-1)!.id }, {});
  assert.deepEqual([rows(), cap()], [fine, before + 80]);
  assert.ok((await b.notices('dlb')).some((k) => /对云服务组的支援恢复为登记的投入/.test(k)));
});

test('G35 借调：任一方组长登记，另一方收到通知；点名、换算人数、超额、改期和结束', async (t) => {
  const b = await board(t), names = (l: string[], ratio?: number) => l.map((personId) => ({ personId, ...ratio ? { ratio } : {} }));
  const p = { fromId: 'gcl', groupId: 'gsv', from: D, to: '2027-03-17', count: 3, ratio: 100, reason: '云服务组赶工' };
  await b.no(/组的组长办理/, 'se1', 'loan.add', {}, p, 403);
  await b.no(/组的组长办理/, 'dla', 'loan.add', {}, { ...p, fromId: 'gin', groupId: 'gsv' }, 403);
  await b.no(/约缺 1.4 人/, 'dlb', 'loan.add', {}, { ...p, reason: '' });
  await b.go('dlb', 'loan.add', {}, p);
  const [{ id: loanId }] = Object.values(b.state.loans!);
  assert.ok((await b.notices('dla')).some((k) => /借调：客户端组借给云服务组 3 人/.test(k)), '调出组的组长要去落实');
  assert.equal(b.c.due('gsv', D), 300);
  await b.go('dla', 'loan.name', { loanId }, { rows: names(['dev1', 'dev2']), reason: '落实' });
  assert.deepEqual([b.c.due('gsv', D), b.c.pool('gsv').some((k) => k.id === 'dev1')], [100, true], '点了名的可以由调入组安排');
  await b.no(/超过约定/, 'dla', 'loan.name', { loanId }, { rows: names(['dev3', 'dev6'], 60), reason: '落实' });
  await b.no(/约定 3 人各 100%，现为 4 人，人天相同、人数不同/, 'dla', 'loan.name', { loanId }, { rows: names(['dev3', 'dev6'], 50), reason: '落实' });
  await b.preview('dla', 'loan.name', { loanId }, { rows: names(['dev3', 'dev6'], 50), even: true, reason: '落实' });
  await b.go('dla', 'loan.edit', { loanId }, { to: '2027-03-12', count: 2, reason: '提前' });
  assert.deepEqual([b.state.people.dev1.temps![0].to, b.c.due('gsv', D)], ['2027-03-12', 0]);
  await b.go('dlb', 'loan.end', { loanId }, { reason: '不需要了' });
  assert.deepEqual([b.state.loans, b.state.people.dev1.temps], [{}, undefined], '还没开始的整条取消');
});

test('G36 取消借调以后，压在上面的支援达不到原来的目标：保存前写明，之后也标出来；负载图写明借出多少', async (t) => {
  const b = await board(t), day = '2027-03-19', of = () => b.state.people.dev11.temps!;
  await b.go('dlb', 'loan.add', {}, { fromId: 'gsv', groupId: 'gcl', from: D, to: day, count: 1, ratio: 50, rows: [{ personId: 'dev11' }], reason: '支援' });
  await b.go('dlb', 'temp.set', {}, { rows: [{ personId: 'dev11' }], groupId: 'gcl', from: '2027-03-15', to: day, way: '目标', ratio: 60, reason: '再多一点' });
  const row = () => b.see('dlb', (q) => q.group('gsv')), tag = () => row().people.find((k: { id: Id }) => k.id === 'dev11').tag;
  assert.match(tag(), /3 月 8～14 日在本组 50%，3 月 15～19 日在本组 40%/);
  assert.equal(row().temps[0].lack, '');
  const pv = await b.preview('dlb', 'loan.end', { loanId: Object.keys(b.state.loans!)[0] }, { reason: '不借了' });
  assert.match(JSON.stringify(pv), /开发 11：3 月 15～19 日有临时支援，保存后为云服务组 90%、客户端组 10%.*目标是客户端组 60%/);
  await b.go('dlb', 'loan.end', { loanId: Object.keys(b.state.loans!)[0] }, { reason: '不借了' });
  assert.match(row().temps[0].lack, /3 月 15～19 日在客户端组为 10%，与登记的目标 60% 不一致/);
  await b.go('dlb', 'temp.set', { personId: 'dev11', tempId: of()[0].id }, { reason: '重新按目标算' });
  assert.deepEqual([of().map((k) => k.ratio), row().temps[0].lack], [[60], '']);
});

test('G04 几个组共用的人不够：涉及的组长各看到一条，开发经理的缺人里只列一次', async (t) => {
  const serves = [...base.tasks.K102.serves];
  const b = await board(t, { prepare: (s) => {
    world(s, () => {});
    Object.assign(s.groups.乙, { leadId: 'dla' });
    Object.assign(s.groups.丙, { leadId: 'dlb' });
    s.people.张三 = person('张三', { 甲: 40, 乙: 30, 丙: 30 });
    s.tasks.K1 = task('K1', '甲', 1, { people: ['张三'], ratio: 70, pd: 3.5, left: 3.5 });
    for (const [id, g] of [['K2', '乙'], ['K3', '丙']]) s.tasks[id] = task(id, g, 1, { ratio: 30, pd: 1.5, left: 1.5, serves });
  } });
  const seen = (who: Id) => b.see(who, (q) => q.home()).watch.filter((k: { code: string }) => k.code === 'tight').map((k: { title: string }) => k.title);
  for (const who of ['dla', 'dlb']) assert.deepEqual(seen(who), ['丙组、乙组共用人员，3 月 8～12 日每天合计缺 0.3 人，共缺 1.5 人天，需要协调']);
  const rows = b.see('dm', (q) => q.boss()).rows, hit = Object.values(rows).flat().filter((k) => /共用人员/.test((k as { title: string }).title));
  assert.equal(hit.length, 1);
});

test('G38 旧的请假借调：到切换日为止照旧，以后按新的算；不猜去向', async (t) => {
  const b = await board(t, { prepare: (s) => { s.people.dev1.leaves = [{ id: 'lv1', from: '2027-03-01', to: '2027-03-19', why: '借调到云侧' }]; } });
  const of = { personId: 'dev1', leaveId: 'lv1' };
  await b.no(/请选择去向/, 'dla', 'leave.turn', of);
  await b.go('dla', 'leave.turn', of, { on: D, how: '看板外工作', name: '云侧专项', ratio: 60, reason: '核对去向' });
  assert.equal(b.state.people.dev1.leaves[0].to, '2027-03-07');
  assert.deepEqual([b.c.pday('dev1', '2027-03-05').cap, b.c.pday('dev1', D).items.find((i) => i.otherId)?.ratio], [0, 60]);
});
