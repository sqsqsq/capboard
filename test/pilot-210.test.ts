// 2.1.0 完整版本：建车和班次、部件关联的组、规划版本、转版、引入和接管、返修去向。编号对应设计增量第 2 章的用例。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act } from '../src/plan/act.ts';
import { calc } from '../src/plan/calc.ts';
import { within } from '../src/plan/ctx.ts';
import type { Id } from '../src/plan/types.ts';
import { board, type Body } from './support/board.ts';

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
