// 1.2.0 → 2.0.0 的转换。fixtures/upgrade-120.json 是 1.2.0 的程序真写出来的记录，不是照着转换凑的。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replay } from '../src/data/replay.ts';
import type { Entry } from '../src/data/store.ts';
import { calc } from '../src/plan/calc.ts';
import { diffState } from '../src/plan/changes.ts';
import { within } from '../src/plan/ctx.ts';
import { q } from '../src/plan/query.ts';
import type { State } from '../src/plan/types.ts';
import { pastOf, upgradeState } from '../src/plan/upgrade.ts';
import { compare, UNKNOWN } from '../src/server/ops/upgrade-compare.ts';
import saved from './fixtures/upgrade-120.json' with { type: 'json' };
import { config, extraEntry } from './support/d1.ts';

const { common, sample, wide, dep, late, first } = saved as unknown as Record<'common' | 'sample' | 'wide' | 'dep' | 'late' | 'first', Entry[]>;
const [plain, full] = [[...common, ...sample], [...common, ...wide]];
const until = (entries: Entry[], day: string) => entries.filter(({ at }) => at.slice(0, 10) <= day);
const on = (entries: Entry[], day: string) => upgradeState(until(entries, day), config, day);
const plan = (state: State) => within({ state, me: null }, () => calc(state));
const against = (entries: Entry[], day: string) => { const next = on(entries, day); return { ...next, result: compare(next, plan(next.state)) }; };
const pick = <T extends object>(value: T, ...keys: (keyof T)[]) => Object.fromEntries(keys.map((key) => [key, value[key]]));
const 乙 = '姓名:开发经理乙';

test('A15 SW-0010：首次承诺、改期、上车、还没做完的任务、实际发布，三个时间点都对', () => {
  const at = (day: string) => { const { state } = on(plain, day); return { target: state.targets['G-SW-0010'], first: state.tasks['SW-0010-1'], rest: state.tasks['SW-0010-2'], c: plan(state), state }; };

  const promised = at('2027-03-04');
  assert.deepEqual(pick(promised.target, 'plan', 'firstPlan', 'merged', 'board', 'released'), {
    plan: '27.03', firstPlan: { shiftId: '27.03', release: '2027-03-25', on: '2027-03-04', by: 乙 }, merged: null, board: null, released: null });

  const boarded = at('2027-04-13');
  assert.deepEqual(boarded.target.firstPlan, promised.target.firstPlan, '首次承诺不跟着改');
  assert.deepEqual(boarded.target.plans.map(({ shiftId, on: day, by, reason }) => [shiftId, day, by, reason]),
    [['27.03', '2027-03-04', 乙, '初次承诺'], ['27.04', '2027-03-08', 乙, '改到后班']]);
  assert.deepEqual(pick(boarded.target, 'plan', 'merged', 'board', 'released'), {
    plan: '27.04', merged: { on: '2027-04-13', by: 乙 }, board: { shiftId: '27.04', on: '2027-04-13', by: 乙 }, released: null });
  assert.deepEqual(pick(boarded.first, 'state', 'startedOn', 'doneOn', 'left'), { state: '已完成', startedOn: '2027-03-04', doneOn: '2027-03-08', left: 0 });
  // 配置的工作不赶封版：上车以后照样占接入组
  assert.deepEqual(pick(boarded.rest, 'state', 'groupId', 'pd', 'left', 'serves', 'startedOn'), { state: '等开始', groupId: 'P-007', pd: 2, left: 2, serves: [], startedOn: null });
  assert.deepEqual(pick(boarded.c.gday('P-007', '2027-04-13'), 'cap', 'used'), { cap: 100, used: 210 });
  const groups = Object.keys(boarded.state.groups).map((id) => boarded.c.gday(id, '2027-04-13'));
  assert.deepEqual([groups.reduce((sum, { cap }) => sum + cap, 0), groups.reduce((sum, { used }) => sum + used, 0)], [2100, 810], '1.2.0 那天查出来是 21 和 8.1 人');

  const released = at('2027-04-26');
  assert.deepEqual(released.target, { ...boarded.target, released: { shiftId: '27.04', on: '2027-04-23' } });
  assert.deepEqual(released.state.shifts['27.04'].released, { on: '2027-04-23', by: 乙, reason: '', planned: '2027-04-23' });
  assert.equal(released.rest.state, '等开始', '发布了，没做完的配置还在');
  assert.equal(released.c.gday('P-007', '2027-04-26').items.some(({ taskId }: { taskId?: string }) => taskId === 'SW-0010-2'), true);
});

test('A15 C-04 C-05 C-06 C-07 S-05 U-01 U-02 U-05 U-06 K-08 K-09 V-32 逐人逐日、各组余量、班次日期、需求数、兑现率和 1.2.0 一样，不一样的说得出原因', () => {
  for (const day of ['2027-03-04', '2027-04-13', '2027-04-26']) {
    const { result } = against(plain, day);
    assert.equal(result.unexplained, 0, JSON.stringify(result.differences));
    assert.equal(result.people.same, result.people.n);
    assert.equal(result.shifts.same, result.shifts.n);
    assert.deepEqual(result.differences.map(({ id }) => id), day === '2027-03-04' ? [] : ['SW-0010-2']);
  }
  const total = (label: string) => { const { result } = against(plain, '2027-04-26'); const one = result.totals.find((row) => row.label === label)!; return [one.before, one.after]; };
  assert.deepEqual(total('27.04 发布结果'), ['按计划 1，提前 0，延后 2，撤出 0', '按计划 1，提前 0，延后 2，撤出 0']);
  assert.deepEqual(total('首次承诺兑现（1.2.0 的口径）'), ['0/2', '0/2']);
});

test('请假、离开、换人、需求外工作、没上车、取消这些都有的库，对照也没有说不出原因的', () => {
  for (const day of ['2027-03-12', '2027-04-12', '2027-04-26']) {
    const { result } = against(full, day);
    assert.deepEqual(result.differences.filter(({ why }) => why === UNKNOWN), [], day);
  }
});

test('对照抓得出算错的：少一个人、晚一天、丢一次承诺都算说不出原因', () => {
  const next = on(plain, '2027-04-13');
  const broken = (change: (state: State) => void) => { const state = structuredClone(next.state); change(state); return compare({ ...next, state }, plan(state)).unexplained; };
  assert.equal(broken(() => {}), 0);
  assert.ok(broken((state) => { state.people['姓名:开发 1'].max = 80; }));
  assert.ok(broken((state) => { state.tasks['SW-0001-1'].left += 3; }));
  assert.ok(broken((state) => { state.shifts['27.05'].over.release = '2027-05-24'; }));
  assert.ok(broken((state) => { state.targets['G-SW-0010'].plans.pop(); }));
  assert.ok(broken((state) => { delete state.tasks['SW-0009-1']; }));
});

test('一列火车，不凭空多一次云侧发布；停发、单班改过的日子、发布后填的数都在', () => {
  const { state } = on(full, '2027-04-26');
  const [train, ...more] = Object.values(state.trains);
  assert.equal(more.length, 0);
  assert.deepEqual(train.managers, ['姓名:开发经理甲', 乙]);
  assert.equal(Object.keys(state.shifts).length, 12);
  const [cloud] = Object.keys(state.components);
  assert.deepEqual([state.components[cloud].name, state.components[cloud].devGroups], ['云侧', ['P-006']]);
  assert.deepEqual([state.shifts['27.05'].maps, state.shifts['27.05'].over], [[{ componentId: cloud, versionId: null, lead: 5 }], { release: '2027-05-21', testDays: 4, testPd: 9 }]);
  assert.deepEqual(state.shifts['27.08'].off, { on: '2027-03-04', by: 乙, reason: '暑期不发' });
  // 日历里定的停发，没人写过原因：备注归备注，不当成原因
  assert.deepEqual([state.shifts['27.01'].off?.reason, state.shifts['27.01'].note], ['1.2.0 中已设为不发车', '2027 年 27.01 不发车，第一班是 27.02（2026-12-01 定）']);
  assert.deepEqual(state.shifts['27.03'].released, { on: '2027-03-26', by: 乙, reason: '', planned: '2027-03-25', defects: 2, testPd: 9.5 });
  assert.equal(Math.round(state.shifts['27.09'].full.filter(({ kind }) => kind === '开发修复').reduce((sum, { pd }) => sum + pd * 100, 0)), 300);
  const { dates, tests } = train.confirms!['2027'];
  assert.deepEqual([dates!.by, dates!.was['27.05'], tests!.was['27.10'].testPd, state.shifts['27.10'].over.testPd],
    [乙, { release: '2027-05-21', crowdDays: 4, lead: 5, off: false }, 9, 10], '确认时的数照旧，确认以后改的看得出');
});

test('V-15 没上车、取消、退回、只跟踪、关闭、不随火车，各归各位，历史不丢', () => {
  const { state } = on(full, '2027-04-26'), { demands, targets, tasks } = state;
  assert.deepEqual(targets['G-SW-0011'].misses, [
    { shiftId: '27.03', on: '2027-03-22', by: 乙, reason: '开发没做完', nextId: '27.04', candId: '27.04' },
    { shiftId: '27.04', on: '2027-04-20', by: 乙, reason: '还没做完', nextId: '27.05', candId: '27.05' }]);
  assert.equal(targets['G-SW-0011'].merged, null, '没登记合入的不写成已合入');
  assert.deepEqual([demands['SW-0012'].end, targets['G-SW-0012'].withdrawn, tasks['SW-0012-1'].state, tasks['SW-0012-1'].doneOn],
    [{ kind: '取消', on: '2027-03-09', by: 乙, reason: '客户不要了' }, { on: '2027-03-09', by: 乙, reason: '客户不要了' }, '已取消', '2027-03-09']);
  assert.deepEqual([demands['SW-0014'].back, demands['SW-0014'].scopeTBD, demands['SW-0016'].back], [{ on: '2027-03-04', by: 乙, reason: '补验收条件' }, true, undefined]);
  assert.deepEqual([demands['SW-0017'].track, demands['SW-0018'].end?.kind, targets['G-SW-0017']], [true, '关闭', undefined]);
  // 排过 27.04 又改成不随火车：首次承诺留着，目标记成那天撤出
  assert.deepEqual([demands['SW-0007'].noTrain, targets['G-SW-0007'].firstPlan?.shiftId, targets['G-SW-0007'].plan, targets['G-SW-0007'].withdrawn],
    [true, '27.04', null, { on: '2027-04-13', by: 乙, reason: '改为不随火车发布：改成配置下发' }]);
  for (const id of ['SW-0002', 'SW-0005', 'SW-0019', 'SW-0020', 'SW-0021']) assert.deepEqual([demands[id].noTrain, targets[`G-${id}`]], [true, undefined], id);
  assert.deepEqual([demands['SW-0005'].kind, demands['SW-0010'].urgent, demands['SW-0010'].urgentWhy], ['专项', '紧急', '客户催']);
  assert.deepEqual(state.order.toSorted(), Object.keys(demands).toSorted());
});

test('换人、剩余天数、测试报告、配合测试都带过来，总工作量只有一份', () => {
  const { state } = on(full, '2027-04-26'), { tasks, rounds } = state;
  assert.deepEqual(tasks['SW-0022-1'].segs.map(({ from, to, people, ratio }) => [from, to, people, ratio]),
    [['2027-04-01', '2027-04-11', ['姓名:开发 6'], 100], ['2027-04-12', null, ['姓名:开发 5'], 60]]);
  // 剩 8 个工作日，三个人各一半：12 人天，从下一个工作日起
  assert.deepEqual(pick(tasks['SW-0023-1'], 'pd', 'left', 'leftFrom', 'count'), { pd: 16.5, left: 12, leftFrom: '2027-04-27', count: 3 });
  assert.deepEqual(tasks['SW-0001-1'].doneOn, '2027-03-26', '更正过的完成日');
  assert.deepEqual(Object.values(rounds).filter(({ testId }) => testId === 'SW-0010-2').map((one) => pick(one, 'result', 'on', 'report', 'targetIds')),
    [{ result: '通过', on: '2027-03-12', report: 'R-0010', targetIds: ['G-SW-0010'] }]);
  assert.deepEqual(pick(tasks['SW-0010-3'], 'phase', 'after', 'span', 'actualPd'), { phase: '配合测试', after: ['SW-0010-2'], span: 1, actualPd: 1.5 });
  assert.equal(Object.values(tasks).reduce((sum, { pd }) => sum + pd, 0),
    [...replay(full).items.values()].flatMap(({ value }) => value.assignments ?? []).reduce((sum, { personDays }) => sum + (personDays ?? 0), 0) / 100);
});

test('U-03 需求外的工作带上原来的总人天，按天均摊；动用过的预留从里面扣，拆成几段各带各的；保存的试算只写进记录', () => {
  const { state, notes, logs } = on(full, '2027-04-26'), { others } = state;
  const spans = (id: string) => Object.values(others).filter((one) => one.id === id || one.id.startsWith(`${id}-`)).map(({ from, to, count, ratio, kind }) => [from, to, count * ratio, kind]);
  assert.deepEqual(spans('PA-79'), [['2027-05-03', '2027-05-14', 100, '预留'], ['2027-05-17', '2027-05-19', 50, '预留'], ['2027-05-20', '2027-05-31', 100, '预留']]);
  assert.deepEqual([others['PA-79'].pd, others['PA-79-2'].pd, others['PA-79-3'].pd], [8, 1.5, 8]);
  assert.deepEqual(pick(others['PA-77'], 'pd', 'count', 'ratio'), { pd: 7, count: 1, ratio: 41 });
  assert.deepEqual(notes.filter(({ kind, id }) => kind === '存放方式有变' && id.startsWith('PA-')).map(({ id }) => id), ['PA-79'], '放法没变的不报');
  assert.deepEqual(pick(others['PA-78'], 'personId', 'ratio'), { personId: '姓名:测试 3', ratio: 30 });
  assert.deepEqual(notes.filter(({ kind }) => kind === '无处存放').map(({ id }) => id), ['SW-0026']);
  assert.ok(logs.some(({ demandId, text }) => demandId === 'SW-0026' && text.includes('保存过试算')));
  // 旧的改动在需求下面看得到，超额的原因也在
  assert.ok(logs.some(({ demandId, text, by, from }) => demandId === 'SW-0028' && text.includes('两件事一起做') && by === 乙 && from === '1.2.0'));
});

test('O-17 V-16 V-17 第一版先用 1.2.0 迁移、再升级：另记的首次承诺、没有日期的上车都带过来，对照对得上', () => {
  const { state, notes, result } = against(first, '2027-03-05'), target = state.targets['G-SW-0001'];
  assert.deepEqual(result.differences.map(({ id, why }) => [id, why === UNKNOWN]), [['SW-0005-1', false]]);
  assert.deepEqual([target.firstPlan?.shiftId, target.plan, target.board?.shiftId, target.plans.length], ['27.04', '27.05', '27.05', 2]);
  assert.ok(notes.some(({ kind, id }) => kind === '需人工确认' && id === 'SW-0001'), '哪天上的车不知道，要说出来');
  // 迁移、导入写的，经手人是系统，不说成还没分配的人
  assert.deepEqual(within({ state, me: Object.values(state.people)[0] }, () => q.demand('SW-0001')!.contents[0].targets[0].plans.map(({ by }) => by)), ['系统', '系统']);
  // 只有“已完成”的旧需求：照样是关闭，不占人，完成日不编
  const done = state.tasks['SW-0004-1'];
  assert.deepEqual([state.demands['SW-0004'].end?.kind, done.state, done.doneOn], ['关闭', '已完成', null]);
  assert.deepEqual(done.people.map((who) => plan(state).pday(who, '2027-03-05').used), [0, 0]);
});

test('O-16 加入申请、还没分组、明确不分组、取消了的角色、名单外的请假、待确认的组', () => {
  const next = full.at(-1)!.seq + 1, day = '2027-04-26';
  const join = { id: 'J-0001', empNo: 'V900', name: '开发 11', roles: ['开发组长'], granted: [], pending: ['开发组长'], listed: false, status: '待批', submittedAt: `${day}T12:00:00+08:00` };
  const more = [...full, extraEntry(next, 'join.request', { type: 'join', id: 'J-0001' }, join, day),
    extraEntry(next + 1, 'person.upsert', { type: 'person', id: 'V901' }, { id: [null, 'V901'], name: [null, '开发 12'], empNo: [null, 'V901'], roles: [null, ['开发']] }, day),
    extraEntry(next + 2, 'intake.keep', { type: 'person', id: 'V901' }, { pool: null }, day),
    extraEntry(next + 4, 'person.upsert', { type: 'person', id: 'V902' }, { id: [null, 'V902'], name: [null, '开发 13'], empNo: [null, 'V902'], roles: [null, ['版本经理', '排期员']] }, day),
    extraEntry(next + 3, 'leave.upsert', { type: 'leave', id: 'L-99' }, { id: [null, 'L-99'], person: [null, '外部的人'], from: [null, '2027-05-06'], to: [null, '2027-05-07'] }, day)];
  const { state, notes } = on(more, day);
  assert.deepEqual(pick(state.applies['J-0001'], 'empNo', 'pending', 'status'), { empNo: 'V900', pending: ['开发组长'], status: '待批' });
  assert.deepEqual(pick(state.people.V901, 'groupId', 'max', 'apart', 'empNo'), { groupId: null, max: 0, apart: true, empNo: 'V901' });
  assert.deepEqual(state.people.V902.roles, ['开发经理'], '版本经理并入开发经理，排期员早取消了');
  assert.ok(notes.some(({ kind, id }) => kind === '无处存放' && id === 'V902'));
  assert.deepEqual([state.people.V902.groupId, state.people.V902.apart], [null, undefined], '还没分组的照样等着分');
  assert.ok(notes.some(({ kind, id }) => kind === '无处存放' && id === 'L-99'));
  assert.deepEqual(pick(state.groups['P-003'], 'mode', 'headcount'), { mode: '人数', headcount: 0 });
  assert.ok(notes.some(({ kind, id }) => kind === '需人工确认' && id === 'P-003'));
  assert.deepEqual(pick(state.people['姓名:开发 5'], 'active', 'leaveOn'), { active: true, leaveOn: '2027-04-30' });
});

test('转换不改传入的记录，结果能原样存取，算两遍一样', () => {
  const before = JSON.stringify(full), { state, logs } = upgradeState(full, config, '2027-04-26');
  assert.equal(JSON.stringify(full), before);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
  assert.deepEqual(diffState(state, upgradeState(full, config, '2027-04-26').state), []);
  assert.equal(new Set(logs.map(({ id }) => id)).size, logs.length);
  for (const { firstPlan, plan: now, board } of Object.values(state.targets)) for (const id of [firstPlan?.shiftId, now, board?.shiftId]) if (id) assert.ok(state.shifts[id], id);
  for (const { groupId, people, after, serves } of Object.values(state.tasks)) {
    if (groupId) assert.ok(state.groups[groupId]);
    for (const id of people) assert.ok(state.people[id], id);
    for (const id of after) assert.ok(state.tasks[id], id);
    for (const id of serves) assert.ok(state.targets[id], id);
  }
});

test('A-04 A-13 看升级以前的某一天：重放到那天再转换，占用和 1.2.0 冻结的一样', () => {
  for (const day of ['2027-03-05', '2027-03-11', '2027-03-31', '2027-04-12', '2027-04-13']) {
    const { state, capacity } = on(full, day), c = plan(state), was = pastOf(JSON.parse(JSON.stringify(capacity.daily.get(day)!)))!;
    for (const [id, { used, cap, leave }] of Object.entries(was.people)) assert.deepEqual(pick(c.pday(id, day), 'used', 'cap'), { used: leave ? 0 : used, cap }, `${day} ${id}`); // 2.2.0 起请假那天不占，冻结的旧数照旧
    for (const [id, { cap }] of Object.entries(was.groups)) assert.equal(c.gday(id, day).cap, cap, `${day} ${id}`);
  }
  const leave = pastOf(JSON.parse(JSON.stringify(on(full, '2027-03-11').capacity.daily.get('2027-03-11')!)))!;
  assert.deepEqual(leave.people['姓名:开发 2'], { used: 100, cap: 0, leave: '请假', items: [['SW-0001-1', 100]] });
  assert.deepEqual([null, 1, {}, { v: 2, people: {}, groups: {} }].map(pastOf), [null, null, null, null], '认不出来的不猜');
});

test('V-13 云开发晚做完，云侧测试赶不上云侧封版：1.2.0 预计 27.04，升级以后还是 27.04', () => {
  // 1.2.0 只写了人数、已经开工的：升级以后要安排到人才继续，对照写得出原因
  const bare = against([...common, ...late], '2027-03-08');
  assert.deepEqual([bare.result.unexplained, plan(bare.state).stalled(bare.state.tasks['SW-0010-2'])], [0, true], JSON.stringify(bare.result.differences));
  assert.match(bare.result.differences.find(({ id }) => id === 'SW-0010-2')!.why, /没有具体人员/);
  const named = late.map((entry) => entry.kind !== 'item.accept' ? entry : { ...entry, payload: { ...entry.payload, assignments: (entry.payload.assignments as { id: string }[]).map((row) => row.id !== 'SW-0010-2' ? row : { ...row, named: [null, ['姓名:云开发 2', '姓名:云开发 3']] }) } });
  const entries = [...common, ...named] as Entry[], ids = ['SW-0010-2', 'SW-0010-3', 'SW-0010-4', 'SW-0010-5'];
  const at = (day: string) => { const next = against(entries, day), c = plan(next.state); return { ...next, target: c.target['G-SW-0010'], dates: ids.map((id) => [c.task[id].start, c.task[id].end]) }; };
  const before = at('2027-03-08');
  assert.equal(before.result.unexplained, 0, JSON.stringify(before.result.differences));
  assert.deepEqual([before.dates, before.target.forecast], [[['2027-03-04', '2027-03-08'], ['2027-03-09', '2027-03-09'], ['2027-03-10', '2027-03-11'], ['2027-03-09', '2027-03-09']], '27.03']);
  const after = at('2027-03-09');
  assert.equal(after.result.unexplained, 0, JSON.stringify(after.result.differences));
  assert.deepEqual([after.dates, after.target.forecast], [[['2027-03-04', '2027-03-09'], ['2027-03-10', '2027-03-10'], ['2027-03-11', '2027-03-12'], ['2027-03-10', '2027-03-10']], '27.04']);
  assert.equal(after.capacity.forecasts.get('SW-0010')!.get('SW-0010-5')!.to, '2027-03-10', '1.2.0 自己算的也是这一天');
  const { firstPlan, startedOn, doneOn } = after.state.tasks['SW-0010-2'];
  assert.deepEqual([firstPlan, startedOn, doneOn], [{ start: '2027-03-04', end: '2027-03-05' }, '2027-03-04', '2027-03-09']);
});

test('X-09 看板以外的依赖升级成依赖：名字、就绪日都在，从就绪日当天开工；没做完的才算，不要紧的写进说明', () => {
  const { state, result } = against([...common, ...dep], '2027-03-04'), c = plan(state);
  assert.equal(result.unexplained, 0, JSON.stringify(result.differences));
  const [need, ...more] = Object.values(state.needs);
  assert.deepEqual([more, pick(need, 'upKind', 'upId', 'readyOn', 'cond', 'downTargetIds', 'blockTaskIds')], [[], {
    upKind: 'out', upId: '账号接口', readyOn: '2027-03-08', cond: '设计完成', downTargetIds: ['G-SW-0006'], blockTaskIds: ['SW-0006-1', 'SW-0006-2'] }]);
  assert.deepEqual([c.task['SW-0006-1'].start, c.task['SW-0006-1'].end, c.target['G-SW-0006'].forecast, state.demands['SW-0006'].desc.includes('外部依赖')], ['2027-03-08', '2027-03-12', '27.04', false]);
  // 对方再往后，跟着往后；没有日期的不推
  const moved = (readyOn: string | null) => { const next = structuredClone(state); next.needs[need.id].readyOn = readyOn; return plan(next).task['SW-0006-1'].start; };
  assert.deepEqual([moved('2027-03-10'), moved('2027-03-13')], ['2027-03-10', '2027-03-15']);

  // 任务都指定了开始日的，1.2.0 不看就绪日，升级以后也不看
  const fixed = [...common, ...dep].map((entry) => entry.seq === 76 ? { ...entry, payload: { ...entry.payload, assignments: (entry.payload.assignments as object[]).map((row) => ({ ...row, manualStart: [null, '2027-03-08'] })) } } : entry);
  const free = against(fixed as Entry[], '2027-03-04');
  assert.deepEqual([free.state.needs, free.state.demands['SW-0006'].desc.includes('外部依赖：账号接口（2027-03-08 就绪）'), free.result.unexplained], [{}, true, 0]);

  const long = '账号平台提供的'.repeat(8), cut = (entries: Entry[]) => entries.map((entry) => entry.seq === 75 ? { ...entry, payload: { ...entry.payload, dependency: [null, long] } } : entry);
  const named = on(cut([...common, ...dep]), '2027-03-04').state;
  assert.deepEqual([Object.values(named.needs)[0].upId.length, named.demands['SW-0006'].desc.includes(long)], [40, true], '名字太长的，全文留在说明里');
});
