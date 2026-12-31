// 1.2.0 从开工到上车的旧用例，换成 2.0.0 的演示数据再守一遍：谁先测、晚开工、到期没完成、排超、不上车、请假和加人、改全量测试天数。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Id, State } from '../src/plan/types.ts';
import { board, type Board } from './support/keep.ts';

/** Android 的测试只等客户端那一条开发，不等云侧。 */
const apart = { prepare: ({ tasks }: State) => { Object.assign(tasks.K103, { after: ['K102'], afterBy: true }); } };
const span = (b: Board, id: Id) => { const { start, end } = b.c.task[id]; return [start, end]; };
const merge = async (b: Board) => (await b.notices('dm')).filter((text) => text.startsWith('合入待确认') && text.includes('多端同步 · Android 主线')).length;

test('V-04 测试比另一组开发先通过：还在做的那组照样占人、不催合入；最后一组做完，预计回到计划的班次，才请管理人登记合入', async (t) => {
  const b = await board(t, apart), had = await merge(b);
  await b.go('dev1', 'task.finish', { taskId: 'K102' });
  await b.to('2027-03-05');
  await b.go('t1', 'task.start', { taskId: 'K103' });
  await b.to('2027-03-09');
  await b.go('t1', 'test.pass', { taskId: 'K103' }, { report: 'R1' });
  assert.deepEqual([b.state.tasks.K104.state, b.c.task.K104.end, b.c.target.T3.forecast, await merge(b)], ['进行中', '2027-03-12', 'am-9.4', had]);
  await b.go('dev4', 'task.finish', { taskId: 'K104' });
  assert.deepEqual([b.c.target.T3.forecast, await merge(b)], ['am-9.3', had + 1]);
});

test('V-02 V-04 同一个目标两组各自提测：先做完的先测，两条测试先后通过，都过了才请管理人登记合入，两份报告各在各的测试上', async (t) => {
  const b = await board(t, apart), had = await merge(b);
  await b.go('adm', 'work.split', { demandId: 'D1' }, ({ rows }) => ({ rows: [...rows.filter(({ id }: { id?: Id }) => id),
    { contentId: rows[0].contentId, phase: '测试', name: '云侧同步', groupId: 'gtb', targetIds: ['T3'], after: ['K104'], scope: '云侧', pd: 2 }] }));
  const cloud = Object.values(b.state.tasks).find(({ name }) => name === '云侧同步')!.id;
  await b.go('tlb', 'task.assign', { taskId: cloud }, { startOn: '2027-03-10', reason: '接在云侧后面' });
  await b.go('dev1', 'task.finish', { taskId: 'K102' });
  await b.to('2027-03-05');
  await b.go('t1', 'task.start', { taskId: 'K103' });
  await b.no(/前序任务尚未完成/, 'tlb', 'task.start', { taskId: cloud });
  await b.to('2027-03-09');
  await b.go('t1', 'test.pass', { taskId: 'K103' }, { report: 'R1' });
  await b.go('dev4', 'task.finish', { taskId: 'K104' });
  await b.to('2027-03-10');
  await b.go('tlb', 'task.start', { taskId: cloud });
  assert.equal(await merge(b), had, '还有一条在测');
  await b.to('2027-03-11');
  await b.go('tlb', 'test.pass', { taskId: cloud }, { report: 'R2' });
  assert.equal(await merge(b), had + 1);
  assert.deepEqual(['K103', cloud].map((id) => b.see('dm', (q) => q.task(id).rounds.map(({ on, report }: { on: string; report: string }) => [on, report]))), [[['2027-03-09', 'R1']], [['2027-03-11', 'R2']]]);
});

test('V-02 V-14 配合测试跟着两条测试：第一条通过不能整条收口，要等第二条也通过', async (t) => {
  const b = await board(t, { prepare: ({ tasks }) => { tasks.K112.after = ['K106', 'K103']; } });
  for (const [who, taskId] of [['dev1', 'K102'], ['dev4', 'K104'], ['dev3', 'K105']]) await b.go(who, 'task.finish', { taskId });
  await b.to('2027-03-05');
  await b.go('t3', 'task.start', { taskId: 'K106' });
  await b.to('2027-03-08');
  await b.go('t3', 'test.pass', { taskId: 'K106' });
  assert.notEqual(b.state.tasks.K103.state, '已完成');
  assert.notEqual(b.state.tasks.K112.state, '已完成', '第二条还没测，配合的人还要接着配合');
});

test('V-05 过了计划日没开始：从今天重排，人照样占着；晚开始以后，后面的跟着推，首次计划不变', async (t) => {
  const b = await board(t), first = structuredClone(b.state.tasks.K902.firstPlan);
  assert.deepEqual(first, { start: '2027-03-04', end: '2027-03-09' });
  await b.to('2027-03-05');
  assert.deepEqual([b.c.task.K902.start, b.used('dev6', '2027-03-05')], ['2027-03-05', 50]);
  await b.to('2027-03-08');
  await b.go('dev6', 'task.start', { taskId: 'K902' });
  assert.deepEqual([b.state.tasks.K902.startedOn, span(b, 'K902'), b.c.task.K903.start], ['2027-03-08', ['2027-03-08', '2027-03-11'], '2027-03-12']);
  assert.deepEqual(b.state.tasks.K902.firstPlan, first);
});

test('V-06 到期没点完成：不当成做完，只占到今天，后面的从下一个工作日起；又过一天，跟着再往后', async (t) => {
  const b = await board(t), on = (day: string) => b.c.pday('dev2', day).items.some(({ taskId }) => taskId === 'K1001');
  await b.to('2027-03-11');
  assert.deepEqual([b.state.tasks.K1001.state, b.c.task.K1001.overdue, b.c.task.K1001.end, on('2027-03-11'), on('2027-03-12')], ['进行中', true, '2027-03-11', true, false]);
  await b.to('2027-03-12');
  assert.deepEqual([b.c.task.K1001.end, on('2027-03-12'), on('2027-03-15'), b.c.task.K1002.start], ['2027-03-12', true, false, '2027-03-15']);
});

test('L3 H-12 没上车的，下一班只能选晚于本班的；选了就改到那一班，首次计划不变', async (t) => {
  const b = await board(t), first = structuredClone(b.state.targets.T3.firstPlan);
  await b.to('2027-03-15');
  const off = (nextId: Id) => ({ items }: { items: { targetId: Id }[] }) => ({ items: items.map((one) => one.targetId === 'T3' ? { ...one, how: '不上', nextId } : { ...one, how: '先不定' }), reason: '主干待合入' });
  await b.no(/请选择晚于本班的班次/, 'dm', 'shift.board', { shiftId: 'am-9.3' }, off('am-9.3') as never);
  await b.go('dm', 'shift.board', { shiftId: 'am-9.3' }, off('am-9.4') as never);
  assert.deepEqual([b.state.targets.T3.plan, b.state.targets.T3.firstPlan], ['am-9.4', first]);
});

test('G25 L4 P-03 请假：组的产能少一个人，当天不推进也不占用，组和本人都不报超出', async (t) => {
  const b = await board(t), group = () => [b.c.gcap('gcl', '2027-03-09'), b.c.gday('gcl', '2027-03-09').used];
  assert.deepEqual(group(), [650, 490]);
  await b.go('dla', 'leave.add', {}, { personId: 'dev3', from: '2027-03-08', to: '2027-03-09' });
  assert.deepEqual([group(), b.c.overs('group', 'gcl')], [[550, 370], []]);
  assert.deepEqual([b.c.pday('dev3', '2027-03-09').used, b.c.pday('dev3', '2027-03-09').over], [0, 0]);
});

test('H-04 L4 P-01 P-04 加一个人，组的产能当天就多；离组日当天还算，次日起不算', async (t) => {
  const b = await board(t), cap = (day: string) => b.c.gcap('gsv', day);
  assert.equal(cap('2027-03-10'), 650);
  await b.go('dlb', 'person.add', {}, { name: '新来的成员', groupId: 'gsv', max: 50, roles: ['开发'] });
  assert.deepEqual([cap('2027-03-04'), cap('2027-03-10')], [700, 700]);
  await b.go('dlb', 'person.edit', { personId: 'dev5' }, { leaveOn: '2027-03-31' });
  assert.deepEqual([cap('2027-03-31'), cap('2027-04-01')], [700, 600]);
});

test('V-07 需求外工作已占 60%，再排 50%：不写原因不能存；写了能存，写明超 10 个百分点、是哪两件，只有本人超、组不超', async (t) => {
  const b = await board(t), set = { people: ['dev10'], ownerId: 'dev10', ratio: 50, startOn: '2027-03-04', pd: 2 };
  await b.go('dlb', 'other.add', {}, { name: '公共事务', personId: 'dev10', ratio: 60, from: '2027-03-04', to: '2027-03-12' });
  await b.no(/请填写原因/, 'dlb', 'task.assign', { taskId: 'K1302' }, set);
  const saved = await b.go('dlb', 'task.assign', { taskId: 'K1302' }, { ...set, reason: '赶封版' });
  assert.match(saved.changes.join('；'), /开发 10：3 月 4～9 日（共 4 个工作日）每天投入 60% → 110%，超出上限 10 个百分点/);
  assert.deepEqual(b.see('dlb', (q) => q.person('dev10').overs.map(({ over, items }: { over: number; items: { name: string }[] }) => [over, items.map(({ name }) => name).toSorted()])), [[10, ['公共事务', '隐私授权接口开发'].toSorted()]]);
  assert.deepEqual(b.c.overs('group', 'gsv'), []);
  assert.ok((await b.logs('task', 'K1302')).some(({ reason, by }) => reason === '赶封版' && by === 'dlb'));
});

test('V-07 按人数安排的组排超：写明约缺几人，不写原因不能存，写了能存', async (t) => {
  const b = await board(t);
  await b.go('adm', 'work.split', { demandId: 'D14' }, ({ rows }) => ({ rows: [...rows.filter(({ id }: { id?: Id }) => id),
    { contentId: rows[0].contentId, phase: '开发', name: '配置核对', groupId: 'gin', targetIds: [], pd: 6 }] }));
  const taskId = Object.values(b.state.tasks).find(({ name }) => name === '配置核对')!.id, set = { count: 3, ratio: 100, startOn: '2027-03-08', pd: 6 };
  await b.no(/请填写原因/, 'dlc', 'task.assign', { taskId }, set);
  const saved = await b.go('dlc', 'task.assign', { taskId }, { ...set, reason: '缩短等待' });
  assert.match(saved.changes.join('；'), /接入组：3 月 8～9 日每天投入 1 人 → 4 人，约缺 1 人/);
  assert.deepEqual(b.c.overs('group', 'gin').map(({ from, to }) => [from, to]), [['2027-03-08', '2027-03-09']]);
});

test('D-146 原来不随火车的，改成随火车：第一次排期那天才记首次计划，以后改期不变', async (t) => {
  const b = await board(t), goal = () => Object.values(b.state.targets).find(({ contentId }) => contentId === 'C13');
  assert.equal(goal(), undefined);
  await b.go('adm', 'demand.edit', { demandId: 'D13' }, { noTrain: false });
  await b.go('adm', 'content.edit', { contentId: 'C13' }, { addTrains: [{ trainId: 'am' }] });
  const { id, firstPlan } = goal()!;
  assert.equal(firstPlan, null);
  await b.go('dm', 'plan.set', {}, { items: [{ targetId: id, shiftId: 'am-9.4' }] });
  const first = structuredClone(goal()!.firstPlan);
  assert.deepEqual([first?.shiftId, first?.release, first?.on], ['am-9.4', '2027-04-23', '2027-03-04']);
  await b.go('dm', 'plan.set', {}, { items: [{ targetId: id, shiftId: 'am-9.5' }], reason: '晚一班' });
  assert.deepEqual([goal()!.plan, goal()!.firstPlan], ['am-9.5', first]);
});

test('A-05 X-03 更新剩余，数和原来预计的一样：不写任何变化，日子不动，谁也不通知', async (t) => {
  const b = await board(t);
  await b.to('2027-03-05');
  const was = [span(b, 'K301'), b.c.target.T31.forecast], saved = await b.go('dev3', 'task.left', { taskId: 'K301' });
  assert.deepEqual([saved.changes, saved.impact.empty, saved.notices], [[], true, []]);
  assert.deepEqual([span(b, 'K301'), b.c.target.T31.forecast], was);
});

test('X-02 C-03 C-04 C-07 全量测试 3 天改成 5 天：预览就写出封版提前、哪个目标赶不上、哪组缺人；总人天不变，每天要的人变少；修问题从全量测试第一天算到发布前一天', async (t) => {
  const b = await board(t), set = { testDays: 5, reason: '联调补充' };
  const daily = (group: Id, day: string) => b.c.gday(group, day).items.filter(({ key }) => key.startsWith('am-9.3:')).reduce((sum, { ratio }) => sum + ratio, 0);
  const people = () => [['gta', '2027-03-12'], ['gta', '2027-03-16'], ['gtb', '2027-03-16']].map(([group, day]) => daily(group, day));
  const fixing = () => b.c.cal.range('2027-03-10', '2027-03-26').filter((day) => daily('gcl', day) > 0).map((day) => Number(day.slice(8)));
  assert.deepEqual(fixing(), [16, 17, 18, 19, 22, 23, 24]);
  assert.deepEqual([b.c.shift['am-9.3'].seal, b.c.target.T9.forecast, people()], ['2027-03-15', 'am-9.3', [0, 200, 100]]);
  const seen = (await b.preview('tl', 'full.set', { shiftId: 'am-9.3' }, set)).receipt.changes.join('；');
  assert.match(seen, /封版日 3 月 15 日 → 3 月 11 日/);
  assert.match(seen, /登录安全升级 · Android 主线：预计 9\.3 → 9\.4/);
  assert.match(seen, /测试二组：3 月 12 日投入 3 人 → 3\.6 人，约缺 1\.6 人/);
  assert.equal(b.c.shift['am-9.3'].seal, '2027-03-15', '只看没存');
  await b.go('tl', 'full.set', { shiftId: 'am-9.3' }, set);
  const { seal, testFrom, testTo } = b.c.shift['am-9.3'];
  assert.deepEqual([seal, testFrom, testTo, fixing()], ['2027-03-11', '2027-03-12', '2027-03-18', [12, 15, 16, 17, 18, 19, 22, 23, 24]]);
  assert.deepEqual([b.c.target.T9.forecast, people()], ['am-9.4', [120, 120, 60]]);
});

test('L3 X-01 开发剩余改长，后面的测试被推到测试 2 已排满的那几天：回执写出是谁、哪几天、超多少，测试组长收到通知', async (t) => {
  const b = await board(t), { changes, notices } = await b.go('dev3', 'task.left', { taskId: 'K301' }, { left: 3, reason: '接口要改' });
  assert.ok(changes.includes('测试 2：3 月 19～22 日（共 2 个工作日）每天投入 100% → 200%，超出上限 100 个百分点'), changes.join('\n'));
  assert.ok(changes.includes('消息置顶与免打扰 · iOS 主线：预计 9.1 → 9.2'));
  assert.deepEqual([span(b, 'K302'), b.used('t2', '2027-03-19')], [['2027-03-19', '2027-03-22'], 200]);
  assert.ok(notices.some(({ to }) => to === 'tl'));
  assert.ok((await b.notices('tl')).some((one) => /测试 2.*3 月 19～22 日/.test(one)));
});

test('H-44 没开始的任务不能更新剩余，从接口改也拦，写明开始以后才能改；预估工作量由本组组长改', async (t) => {
  const b = await board(t), was = JSON.stringify(b.state.tasks.K302);
  for (const who of ['t2', 'tl']) await b.no(/任务开始后才能更新剩余工作量/, who, 'task.left', { taskId: 'K302' }, { left: 5 });
  await b.no(/由测试一组的组长办理（测试组长甲）/, 't2', 'task.assign', { taskId: 'K302' }, { pd: 5 }, 403);
  assert.equal(JSON.stringify(b.state.tasks.K302), was);
});

test('X-04 H-43 更新剩余让预计换到后一班：不写原因存不进、写明要填什么；写了原因留在变更记录里；不换班的不用写', async (t) => {
  const b = await board(t), ask = { taskId: 'K301' };
  const seen = await b.preview('dev3', 'task.left', ask, { left: 9 });
  assert.match(seen.needReason, /预计班次推迟.*消息置顶与免打扰.*请填写原因/);
  await b.no(/预计班次推迟.*请填写原因/, 'dev3', 'task.left', ask, { left: 9 });
  await b.no(/请填写原因/, 'dev3', 'task.left', ask, { left: 9, reason: '  ' });
  const same = b.c.leftNow(b.state.tasks.K301);
  assert.ok(!(await b.preview('dev3', 'task.left', ask, { left: same })).needReason);
  await b.go('dev3', 'task.left', ask, { left: 9, reason: '接口要改' });
  assert.equal(b.c.target.T31.forecast, 'im-9.2');
  assert.ok((await b.logs('task', 'K301')).some(({ reason }) => reason === '接口要改'));
});
