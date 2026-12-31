// 2.1.0 完整版本：建车和班次、部件关联的组、规划版本、转版、引入和接管、返修去向。编号对应设计增量第 2 章的用例。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, simulate } from '../src/plan/act.ts';
import { unsure } from '../src/plan/act-work.ts';
import { calc } from '../src/plan/calc.ts';
import { within } from '../src/plan/ctx.ts';
import { q } from '../src/plan/query.ts';
import { sayer } from '../src/plan/say.ts';
import type { Id } from '../src/plan/types.ts';
import { board, start, type Body } from './support/board.ts';

type B = ReturnType<typeof board>;
/** 照表单填的、没通过的，给出错误 */
const errs = (b: B, type: string, payload: Body, set: Body = {}): string[] => within(b.ctx(), () => (
  act.preview(type, { ...act.form(type, payload).vals, ...set }) as { errors: { text: string }[] }).errors.map((e) => e.text));
const warns = (b: B, type: string, payload: Body, set: Body = {}): string[] => within(b.ctx(), () => act.preview(type, { ...act.form(type, payload).vals, ...set }).warnings);
const shifts = (b: B, trainId: Id) => calc(b.state).shiftsOf(trainId);
const last = <T extends { id: Id }>(t: Record<Id, T>): T => Object.values(t).at(-1)!;

test('P01 建车不强制建班；常用部件逐个设自动带入和提前天数，只影响以后的班次，本班能改回默认', () => {
  const b = board(undefined, { me: 'dm' }), [x, y] = Object.keys(b.state.components);
  const made = b.save('train.add', {}, undefined, { name: '试点线', later: true, firstNo: '', components: [x, y], parts: { [x]: { lead: 3 }, [y]: { skip: true } } });
  const t = last(b.state.trains);
  assert.equal(made.title, '已新建火车：试点线');
  assert.deepEqual([shifts(b, t.id), t.parts], [[], { [x]: { lead: 3 }, [y]: { skip: true } }]);

  b.save('shift.many', { trainId: t.id, firstNo: '1.0', count: 2 });
  const [a1, a2] = shifts(b, t.id);
  assert.deepEqual(a1.maps, [{ componentId: x, versionId: null, lead: 3 }]);
  // 改默认值：已有班次不动，以后的才变
  b.save('train.scope', { trainId: t.id }, undefined, { parts: { [x]: { lead: 5 } } });
  assert.deepEqual([shifts(b, t.id)[0].maps, shifts(b, t.id)[1].maps], [a1.maps, a2.maps]);
  b.save('shift.add', { trainId: t.id });
  assert.deepEqual(shifts(b, t.id)[2].maps, [{ componentId: x, versionId: null, lead: 5 }, { componentId: y, versionId: null, lead: null }]);
  // 没改的不让存
  assert.deepEqual(errs(b, 'train.scope', { trainId: t.id }), ['内容未变化，无需保存']);
});

test('P02 批量建班：能跳过、逐班改；休息日默认提前，明确指定的只提醒；封版晚于发布要拦', () => {
  const b = board(undefined, { me: 'dm' });
  b.save('train.add', {}, undefined, { name: '试点线', later: true, cycle: { kind: '每几周', weeks: 1, weekday: 3 }, testDays: 6, testPd: 6 });
  const { id } = last(b.state.trains), payload = { trainId: id, firstNo: '1.0', firstOn: '2027-04-20', count: 3 };
  const { vals, opts } = within(b.ctx(), () => act.form('shift.many', payload)) as unknown as { vals: { rows: Body[] }; opts: { dates: { release: string }[] } };
  assert.deepEqual(vals.rows.map((r) => [r.no, r.release]), [['1.0', '2027-04-21'], ['1.1', '2027-04-28'], ['1.2', '2027-04-30']], '5 月 5 日放假，提前到 4 月 30 日');
  assert.deepEqual(opts.dates.map((d) => d.release), vals.rows.map((r) => r.release));
  const set = (...rows: Body[]) => ({ rows: vals.rows.map((r, i) => ({ ...r, ...rows[i] })) });
  assert.ok(warns(b, 'shift.many', payload).some((w) => /1\.1 的全量测试与 1\.0 重叠/.test(w)));
  assert.ok(warns(b, 'shift.many', payload, set({}, { release: '2027-05-01' })).some((w) => /5 月 1 日不是工作日，将按此日期发布/.test(w)));
  assert.deepEqual(errs(b, 'shift.many', payload, set({ seal: '2027-04-22' }, { no: '1.0' })), ['封版日不能晚于发布日', '班次号 1.0 重复，请更换']);
  assert.deepEqual(errs(b, 'shift.many', payload, set({ skip: true }, { skip: true }, { skip: true })), ['请至少保留一个班次']);
  // 截止已过的说清影响，可以建：接管时火车多半已经开到一半
  assert.ok(warns(b, 'shift.add', { trainId: id }, { no: '0.9', release: '2027-03-03' }).some((w) => /已过，新的交付目标不能再排入/.test(w)));

  b.save('shift.many', payload, undefined, set({ no: '首班' }, { skip: true }, { testDays: 2, crowd: false }));
  const got = shifts(b, id);
  assert.deepEqual(got.map((k) => [k.no, k.over]), [['首班', {}], ['1.2', { crowd: false, testDays: 2 }]]);
});

test('P03 部件关联的组：开发经理都能改，组长只能改自己带的组，SE 改不了、分工时只能选关联的，缺的可以请求', () => {
  const open = (me: string) => board(undefined, { me }), b = open('dm'), dev = Object.values(b.state.groups).filter((g) => g.kind === '开发');
  const comp = Object.values(b.state.components).find((k) => k.devGroups.length === 1)!, mine = b.state.groups[comp.devGroups[0]], other = dev.find((g) => g.id !== mine.id && g.leadId && g.leadId !== mine.leadId)!;
  const payload = { componentId: comp.id }, add = { devGroups: [mine.id, other.id] };
  assert.deepEqual(errs(open(other.leadId!), 'comp.edit', payload, add), [], '加的是自己带的组');
  for (const me of [mine.leadId!, 'se1']) assert.match(errs(open(me), 'comp.edit', payload, add).join(), new RegExp(`无权调整${other.name}的关联`));
  assert.match(errs(open(other.leadId!), 'comp.edit', payload, { devGroups: [] }).join(), new RegExp(`无权调整${mine.name}的关联`));
  assert.deepEqual(errs(open('se1'), 'comp.edit', payload, { project: '换个项目' }), [], '不动组的照样能改');
  // 2.2.0：组长降到 2 级也能维护本组的关联，但改不了部件本身
  const low = open(other.leadId!);
  low.state.roleLevels = { ...low.state.roleLevels, 开发组长: 2, 测试组长: 2 };
  low.state.people[other.leadId!].roles = ['开发组长'];
  assert.deepEqual(errs(low, 'comp.edit', payload, add), []);
  assert.equal((within(low.ctx(), () => act.form('comp.edit', payload)).opts as { whole?: boolean }).whole, false);
  assert.match(errs(low, 'comp.edit', payload, { ...add, project: '换个项目' }).join(), /组长仅可调整本组与部件的关联/);

  const se = open('se1'), goal = Object.values(se.state.targets).find((t) => !t.released && !t.withdrawn && !t.board)!, k = se.state.contents[goal.contentId], targetIds = [goal.id];
  const row = (groupId: Id) => ({ rows: [{ contentId: k.id, phase: '开发', componentId: comp.id, groupId, name: '新加的一块', scope: '一块', targetIds }] });
  assert.match(errs(se, 'work.split', { demandId: k.demandId }, row(other.id)).join(), new RegExp(`${other.name}尚未关联 ?${comp.name}`));
  assert.deepEqual(errs(se, 'work.split', { demandId: k.demandId }, row(mine.id)), []);
  const asked = se.save('comp.ask', payload, undefined, { groupId: other.id, reason: '云侧也要改' });
  assert.match(asked.title, new RegExp(other.name));
});

test('P04 规划版本：没有号也能用、能共用；定号时一起换，或者只换本班；更正和解除先列出班次和任务', () => {
  const b = board(undefined, { me: 'dm' }), comp = Object.values(b.state.components)[0].id, no = (id: Id) => {
    const v = b.state.shifts[id].maps.find((m) => m.componentId === comp)?.versionId;
    return v ? b.state.versions[v].no : null;
  };
  const make = (name: string) => {
    b.save('train.add', {}, undefined, { name, later: true });
    const { id } = last(b.state.trains);
    b.save('shift.many', { trainId: id, firstNo: '1.0', count: 1 });
    return shifts(b, id)[0].id;
  };
  const [one, two] = ['甲线', '乙线'].map(make), map = (shiftId: Id, row: Body) => b.save('version.map', { shiftId }, undefined, { rows: [{ componentId: comp, versionId: null, lead: null, ...row }] });
  map(one, { draft: { guess: '9.3.0.399' } });
  const plan = last(b.state.versions);
  assert.deepEqual([plan.no, plan.draft], ['规划 1（未定号）', { guess: '9.3.0.399' }], '名字和预计号都能空着');
  map(two, { versionId: plan.id });
  // 任务也能写规划，定号时跟着换
  const task = Object.values(b.state.tasks).find((t) => t.componentId === comp && t.state === '进行中')!;
  Object.assign(b.state.tasks[task.id], { versionId: plan.id });
  // 只换一班，不动另一班
  b.save('ver.settle', { shiftId: two, componentId: comp }, undefined, { all: false, no: '9.3.0.401' });
  assert.deepEqual([no(one), no(two), b.state.tasks[task.id].versionId], ['规划 1（未定号）', '9.3.0.401', plan.id]);
  map(two, { versionId: plan.id });
  const { opts } = within(b.ctx(), () => act.form('ver.settle', { shiftId: one, componentId: comp })) as unknown as { opts: { shared: { id: Id }[]; tasks: { id: Id }[] } };
  assert.deepEqual([opts.shared.map((k) => k.id).sort(), opts.tasks.map((t) => t.id)], [[one, two].sort(), [task.id]]);
  const before = structuredClone(b.state.tasks[task.id].segs);
  b.save('ver.settle', { shiftId: one, componentId: comp }, undefined, { no: '9.3.0.400' });
  assert.deepEqual([no(one), no(two), b.state.versions[plan.id]], ['9.3.0.400', '9.3.0.400', undefined], '规划没人用了就不留着');
  assert.equal(b.state.versions[b.state.tasks[task.id].versionId!].no, '9.3.0.400');
  assert.deepEqual(b.state.tasks[task.id].segs, before, '计划和人员不变');
  // 正式版本的更正和解除要写原因，默认只动本班
  const why = (set: Body) => within(b.ctx(), () => act.preview('ver.settle', { ...act.form('ver.settle', { shiftId: one, componentId: comp }).vals, ...set }).needReason);
  assert.equal(why({ none: true }), '请填写调整原因');
  b.save('ver.settle', { shiftId: one, componentId: comp }, undefined, { none: true, reason: '选错了' });
  assert.deepEqual([no(one), no(two)], [null, '9.3.0.400']);
  assert.deepEqual(b.state.shifts[one].maps.map((m) => m.componentId), [comp], '部件还在，只是版本待选择');
});

/** 接管一整版：200 项引入的工作，分在 10 条需求，都有 AR、没定负责组 */
const taken = () => {
  const s = structuredClone(start), k = Object.values(s.components).find((x) => x.devGroups.length === 1)!, blank = Object.values(s.tasks).find((t) => t.phase === '开发' && t.state === '进行中')!;
  const goals = Object.values(s.targets).filter((t) => !t.released && !t.withdrawn && !t.board && t.plan).slice(0, 10);
  for (let i = 0; i < 200; i++) {
    const g = goals[i % goals.length], id = `KH${i}`;
    s.tasks[id] = {
      ...structuredClone(blank), id, demandId: s.contents[g.contentId].demandId, serves: [g.id], componentId: k.id, versionId: null, name: `引入 ${i}`, arNos: [`AR-H${i}`], srNo: null,
      groupId: null, people: [], count: 0, ownerId: null, state: '等分配', reply: null, asks: [], segs: [], plan: null, firstPlan: null, plans: [], startOn: null, startedOn: null, after: [], pd: 2, left: 2, leftFrom: null, suggest: null
    };
  }
  return { s, group: s.groups[k.devGroups[0]], ids: Object.keys(s.tasks).filter((i) => i.startsWith('KH')) };
};
const homeOf = (b: B, me: string) => within({ ...b.ctx(), me: b.state.people[me] }, () => {
  const h = q.home(me, 'all');
  return [...h.todo, ...h.watch];
});
const noticesOf = (type: string, payload: Body, b: B, set: Body) => within(b.ctx(), () => {
  const r = simulate(type, { ...act.form(type, payload).vals, ...set }, b.ctx().me!, true);
  assert.deepEqual(r.errors, []);
  return r.ok ? r.notices.flatMap((n) => n.lines ?? [n.text]) : [];
});

test('P05 接管登记：200 项登记原组 20 项、另派 1 项，还剩 179 项；登记的不催接单，首页各只有一件', () => {
  const { s, group, ids } = taken(), b = board(undefined, { from: s, me: 'se1' });
  const mine = () => homeOf(b, 'se1').filter((i) => i.id.startsWith('split:') && /引入/.test(i.title));
  assert.deepEqual(mine().map((i) => i.title), ['200 项引入的工作待确认负责组']);
  assert.deepEqual(errs(b, 'work.hand', {}), ['请至少登记或派发一项'], '默认都不处理');
  const items = ids.slice(0, 21).map((taskId, i) => ({ taskId, groupId: group.id, how: i < 20 ? '登记' : '派发' }));
  const pv = within(b.ctx(), () => act.preview('work.hand', { items })) as unknown as { count: object };
  assert.deepEqual(pv.count, { had: 20, sent: 1, left: Object.values(b.state.tasks).filter((t) => calc(b.state).loose(t) && ['开发', '测试'].includes(t.phase)).length - 21 });
  const told = noticesOf('work.hand', {}, b, { items });
  assert.deepEqual([told.filter((t) => /无需接单/.test(t)).length, told.filter((t) => /待接单/.test(t)).length], [1, 1], '一个组各说一次');
  const made = b.save('work.hand', {}, undefined, { items });
  assert.equal(made.title, '已登记 20 项原有工作，已派发 1 项新工作');
  assert.deepEqual(mine().map((i) => i.title), ['179 项引入的工作待确认负责组']);
  const lead = homeOf(b, group.leadId!).filter((i) => /KH|待核实|引入/.test(i.id + i.title)).map((i) => i.title);
  assert.equal(lead.length, 2, lead.join('；'));
  assert.ok(lead.some((t) => /20 项已登记的工作待核实投入/.test(t)));
  // 别人先办了的跳过，其余照办
  assert.match(b.save('work.hand', {}, undefined, { items: [...items.slice(0, 2), { taskId: ids[30], groupId: group.id, how: '登记' }] }).title, /已登记 1 项/);
});

test('P06 核实投入：可安排剩余、确认完成、退回；没核实的开发经理看得见，不当成不占人', () => {
  const { s, group, ids } = taken();
  for (const id of ids) Object.assign(s.tasks[id], { groupId: group.id, had: { by: 'se1', on: s.today } });
  const b = board(undefined, { from: s, me: group.leadId! }), boss = Object.values(b.state.trains).find((t) => t.id === b.state.targets[s.tasks[ids[0]].serves[0]].trainId)!.managers[0];
  const seen = () => within({ ...b.ctx(), me: b.state.people[boss] }, () => Object.values(q.boss()!.rows).flat().filter((r) => /投入待核实/.test(r.title)).map((r) => r.title));
  assert.equal(seen().length, 1, '合成一条');
  assert.match(seen()[0], /^\d+ 项已登记工作的投入待核实$/);
  const person = Object.values(b.state.people).find((p) => p.active && p.groupId === group.id)!, row = (taskId: Id, how: string, more: Body = {}) => ({ taskId, how, ...more });
  assert.deepEqual(errs(b, 'work.check', { groupId: group.id }, { items: [row(ids[0], '安排'), row(ids[1], '退回')] }).slice(0, 1), ['请填写今日起剩余工作量']);
  b.save('work.check', { groupId: group.id }, undefined, {
    reason: '先接上',
    items: [
      row(ids[0], '安排', { people: [person.id], ownerId: person.id, left: 3, ratio: 100, startedOn: '2027-03-01' }),
      row(ids[1], '做完', { on: '2027-03-02' }), row(ids[2], '退回', { reason: '不是本组的' })
    ]
  });
  const at = (i: number) => b.state.tasks[ids[i]];
  assert.deepEqual([at(0).state, at(0).left, at(0).startedOn, at(0).people], ['进行中', 3, '2027-03-01', [person.id]]);
  assert.deepEqual([at(1).state, at(1).doneOn], ['已完成', '2027-03-02']);
  assert.ok(calc(b.state).loose(at(2)), '退回的回到 SE 那里');
  assert.equal(at(2).had, undefined);
  assert.equal(Object.values(b.state.tasks).filter(unsure).length, 197);
});

test('P07 规划版本和转版：班次写着规划时不提示 DevOps 没改挂；规划定了号，等着这个版本的变化转到这一班', () => {
  const b = board(undefined, { me: 'dm' }), s = b.state;
  // 一个排在未封版班次、有在管单据的目标，单据和本班同一个部件
  const sr = Object.values(s.srs).find((r) => r.managed && r.versionId && r.serve.some((i) => {
    const t = s.targets[i], k = t?.plan ? s.shifts[t.plan] : null;
    return !!k && !k.released && !t.board && !t.withdrawn && k.maps.some((m) => m.componentId === r.componentId) && !!s.trains[k.trainId].managers.includes('dm');
  }))!;
  const t = sr.serve.map((i) => s.targets[i]).find((x) => x.plan && !x.board && !x.withdrawn)!, k = s.shifts[t.plan!], comp = sr.componentId!;
  const old = s.versions[sr.versionId!], put = (id: Id, no: string, more = {}) => { s.versions[id] = { ...structuredClone(old), id, no, ...more }; };
  put('v-plan', '规划 9（未定号）', { draft: {} });
  put('v-new', '99.0.0.1');
  const row = k.maps.find((m) => m.componentId === comp)!;
  t.moves = [{ from: k.trainId, to: k.trainId, plan: null, on: s.today, by: 'dm', reason: '' }];
  const stale = () => { const c = calc(b.state); return within(b.ctx(), () => sayer(c).stale(t.id)); };
  row.versionId = 'v-new';
  assert.equal(stale().length, 1, '对照：正式版本不一样就要提示');
  row.versionId = 'v-plan';
  assert.deepEqual(stale(), [], '规划还没有号，没法说单据挂错了');
  s.diffs.DX = { id: 'DX', key: 'DX', kind: '没有对应班次', status: '等处理', no: sr.no, trainId: k.trainId, versionId: 'v-new', targetIds: [t.id], shiftId: null, from: old.no, to: '99.0.0.1', title: '', text: '', on: s.today, demandId: null } as never;
  t.plan = null;
  b.save('ver.settle', { shiftId: k.id, componentId: comp }, undefined, { versionId: 'v-new' });
  assert.deepEqual([b.state.diffs.DX.kind, b.state.diffs.DX.shiftId, b.state.diffs.DX.status], ['版本', k.id, '等处理']);
});
