// 看板以外的依赖（X-09）：就绪日就是对方的计划和预计，被挡住的任务从那天当天起。直接往 state 里放依赖，只核算法。
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { calcFresh, calcWith } from '../src/plan/calc.ts';
import type { Day, Need, State } from '../src/plan/types.ts';
import { d1 } from './support/keep.ts';

const [boss, se, lead, tester] = ['开发经理乙', 'SE 组长甲', '开发组长甲', '测试组长甲'].map((name) => `姓名:${name}`) as [string, string, string, string];
const [dev, check, goal] = ['SW-0006-1', 'SW-0006-2', 'G-SW-0006'];

/** 3 月 4 日：开发三个人、15 人天，测试接在后面，计划 27.03（3 月 15 日封版）。返回“加一条依赖以后怎么算”。 */
async function ready(t: TestContext) {
  const b = await d1(t), people = ['开发 6', '开发 7', '开发 8'].map((name) => `姓名:${name}`);
  await b.go(se, 'work.split', { demandId: 'SW-0006' }, ({ rows }) => ({
    rows: rows.slice(0, 2).map((row: object, i: number) => ({ ...row, groupId: ['P-001', 'P-002'][i], pd: [15, 3][i] }))
  }));
  await b.go(lead, 'task.assign', { taskId: dev }, { people, ownerId: people[0], ratio: 100, startOn: '2027-03-04' });
  await b.go(tester, 'task.assign', { taskId: check });
  await b.go(boss, 'plan.set', {}, { items: [{ targetId: goal, shiftId: '27.03' }] });
  return (readyOn: Day | null, more: Partial<Need> = {}, today: Day = '2027-03-04') => {
    const need: Need = {
      id: 'N-1', upKind: 'out', upId: '账号接口', readyOn, scope: '', cond: '设计完成',
      downTargetIds: [goal], blockTaskIds: [dev], by: null, on: today, past: [], ...more
    };
    const s: State = { ...b.state, today, needs: { ...b.state.needs, [need.id]: need } };
    const c = calcFresh(s), link = c.linksOfTarget(goal)[0]!;
    const span = (id: string) => { const { start, end } = c.task[id]!; return `${start?.slice(5)}～${end?.slice(5)}`; };
    return { c, link, dev: span(dev), check: span(check), forecast: c.target[goal]!.forecast, plan: s.targets[goal]!.plan };
  };
}

test('X-09 看板以外的依赖：从就绪日当天起，不上班的顺到下一个工作日；没填日期不往后推；计划不变', async (t) => {
  const at = await ready(t);
  const said = (day: Day | null) => { const x = at(day); return [x.dev, x.forecast, x.plan]; };
  assert.deepEqual(said('2027-03-08'), ['03-08～03-12', '27.04', '27.03']);
  assert.deepEqual(said('2027-03-06'), ['03-08～03-12', '27.04', '27.03'], '3 月 6 日是周六');
  assert.deepEqual(said(null), ['03-04～03-10', '27.03', '27.03']);
  assert.deepEqual(said('2027-03-04'), ['03-04～03-10', '27.03', '27.03'], '今天就绪，今天就能做');
  // 名字和某个 AR 号一样，也不当成看板里的
  assert.deepEqual(at('2027-03-08', { upId: Object.keys(at(null).c.s.ars)[0] ?? 'AR' }).link.taskIds, []);
});

test('X-09 就绪日和最晚哪天要比：来得及、晚了、待定、到了那天就算已满足', async (t) => {
  const at = await ready(t);
  const say = (day: Day | null, more?: Partial<Need>, today?: Day) => {
    const { link: { by, ready, planEnd, lateDays, state, done } } = at(day, more, today);
    assert.equal(planEnd, ready, '就绪日既是对方的计划，也是预计');
    return [by, state, lateDays, done];
  };
  // 开发 5 天、测试 3 天，3 月 15 日封版：开发最晚 3 月 4 日开始，测试最晚 3 月 11 日开始
  assert.deepEqual(say('2027-03-08'), ['2027-03-04', '计划和进度都晚', 4, false]);
  assert.deepEqual(say(null), ['2027-03-04', '就绪日期待定', 0, false]);
  assert.deepEqual(say('2027-03-05', {}, '2027-03-05'), ['2027-03-04', '已满足', 0, true]);
  const tests: Partial<Need> = { cond: '接口可联调', blockTaskIds: [check] };
  assert.deepEqual(say('2027-03-11', tests), ['2027-03-11', '对得上', 0, false], '最晚开始的那天当天就绪，来得及');
  assert.deepEqual(say('2027-03-12', tests), ['2027-03-11', '计划和进度都晚', 1, false]);
  assert.deepEqual([at('2027-03-11', tests).check, at('2027-03-12', tests).check], ['03-11～03-15', '03-12～03-16']);
  // 还没说影响哪条任务的，封版前就绪就行
  const open = { blockTaskIds: [] };
  assert.deepEqual([say('2027-03-15', open), at('2027-03-15', open).forecast], [['2027-03-15', '对得上', 0, false], '27.03']);
  assert.deepEqual([say('2027-03-16', open)[1], at('2027-03-16', open).forecast], ['计划和进度都晚', '27.04']);
});

test('有看板以外的依赖时，改几条试算和整份重算一样', async (t) => {
  const { c } = (await ready(t))('2027-03-08'), one = { ...c.one(dev), pd: 6, startOn: null }, tried = calcWith(c, [one]);
  const whole = calcFresh({ ...c.s, tasks: { ...c.s.tasks, [dev]: one } });
  assert.deepEqual([tried.task[dev]!.start, tried.task[dev]!.end], ['2027-03-08', '2027-03-09']);
  assert.deepEqual({ ...tried.task }, whole.task);
  assert.deepEqual({ ...tried.target }, whole.target);
  assert.deepEqual(tried.linksOfTarget(goal), whole.linksOfTarget(goal));
});
