// 1.2.0 的换人用例（V-23～V-33、H-76、H-79），换成 2.0.0 的演示数据再守一遍。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Day, Id, Task } from '../src/plan/types.ts';
import { board, type Board } from './support/keep.ts';

const lead = 'dla';
const swap = (b: Board, taskId: Id, fromId: Id, toId: Id, more = {}) => b.go(lead, 'task.swap', { taskId, fromId }, { toId, ...more });
/** 这个人这一天的每一笔。 */
const day = (b: Board, who: Id, on: Day) => { const { used, cap, items } = b.c.pday(who, on); return structuredClone({ used, cap, items }); };
const span = (b: Board, id: Id) => { const { start, end } = b.c.task[id]; return [start, end]; };
/** 换人不该动的。 */
const kept = ({ startOn, startedOn, left, plan, firstPlan, ratio, state }: Task) => structuredClone({ startOn, startedOn, left, plan, firstPlan, ratio, state });
const told = (one: { notices: Record<string, unknown>[] }) => one.notices.map(({ to }) => to);

test('V-23 H-76 有人超出：组长首页写出哪几天、超多少，点开就是该换的那条、默认选有空的人；存了以后卡片没了，组的合计不变', async (t) => {
  const b = await board(t);
  const card = () => b.see(lead, (q) => q.home()).todo.find((one: { code: string }) => one.code === 'over');
  const one = card();
  assert.match(one.title, /开发 3 在 3 月 4～9 日已排 120%/);
  assert.match(one.why, /超出上限 20 个百分点/);
  assert.deepEqual([one.act.label, one.act.type, one.act.payload], ['换人', 'task.swap', { taskId: 'K105', fromId: 'dev3' }]);
  const { vals, opts } = b.form(lead, 'task.swap', one.act.payload);
  const picked = opts.to.find(({ id }: { id: Id }) => id === vals.toId);
  assert.ok(picked.ok && !picked.isLead, '默认选中有空的组员');
  // 有空的在前，组长排在有空的组员后面，会超出、请假的在最后
  const rank = opts.to.map(({ ok, isLead }: { ok: boolean; isLead: boolean }) => ok ? +isLead : 2);
  assert.deepEqual(rank, [...rank].sort());
  const group = b.c.gday('gcl', '2027-03-04').used;
  await b.go(lead, 'task.swap', one.act.payload);
  assert.equal(card(), undefined);
  assert.equal(b.used('dev3', '2027-03-04'), 100);
  assert.equal(b.c.gday('gcl', '2027-03-04').used, group);
});

test('V-24 A-04 今天以前的不变：昨天还算原来的人，实际开始日、剩余、预计完成日都接着算', async (t) => {
  const b = await board(t);
  await b.to('2027-03-05');
  // 剩余按昨天投入的 20% 扣到 2.8，换人接着这个数算
  const now = (from: Id) => [{ ...kept(b.state.tasks.K105), left: b.form(lead, 'task.swap', { taskId: 'K105', fromId: from }).vals.left }, span(b, 'K105'), day(b, 'dev3', '2027-03-04'), day(b, 'dev6', '2027-03-04')];
  const before = now('dev3');
  assert.deepEqual([(before[0] as { left: number }).left, b.used('dev3', '2027-03-04')], [2.8, 120]);
  await swap(b, 'K105', 'dev3', 'dev6');
  assert.deepEqual(now('dev6'), before);
  assert.deepEqual([b.used('dev3', '2027-03-05'), b.used('dev6', '2027-03-05')], [100, 70]);
});

test('V-25 V-33 没开始的换人：以后才开始的不往前挪，计划和首次计划不变，占用整笔转过去', async (t) => {
  const b = await board(t), was = kept(b.state.tasks.K1601), dates = span(b, 'K1601'), on = dates[0]!;
  const [from, to] = [b.used('dev8', on), b.used('dev6', on)];
  await swap(b, 'K1601', 'dev8', 'dev6');
  assert.deepEqual([kept(b.state.tasks.K1601), span(b, 'K1601'), b.state.tasks.K1601.segs], [was, dates, []]);
  assert.deepEqual([b.used('dev8', on), b.used('dev6', on)], [from - was.ratio, to + was.ratio]);
});

test('V-33 过了开始日还没开始的，换人以后从今天算，首次计划不变；换给没空的要写原因，日子不自动往后挪', async (t) => {
  const b = await board(t);
  await b.to('2027-03-09');
  const was = kept(b.state.tasks.K902);
  assert.equal(was.state, '等开始');
  const dates = span(b, 'K902');
  assert.equal(dates[0], '2027-03-09');
  const busy = b.form(lead, 'task.swap', { taskId: 'K902' }).opts.to.find(({ ok, over }: { ok: boolean; over: number }) => !ok && over > 0);
  await b.no(/原因/, lead, 'task.swap', { taskId: 'K902', fromId: 'dev6' }, { toId: busy.id, reason: '' });
  await swap(b, 'K902', 'dev6', busy.id, { reason: '只有这个人熟' });
  assert.deepEqual([kept(b.state.tasks.K902), span(b, 'K902')], [was, dates]);
});

test('V-26 换人时把剩余改长：预览说的日子就是保存以后的日子，后面的测试、配合测试跟着往后', async (t) => {
  const b = await board(t), after = ['K106', 'K112'], before = after.map((id) => span(b, id));
  const set = { toId: 'dev6', left: 8, reason: '接手要先熟悉' };
  const seen = await b.preview(lead, 'task.swap', { taskId: 'K105', fromId: 'dev3' }, set);
  const saved = await b.go(lead, 'task.swap', { taskId: 'K105', fromId: 'dev3' }, set);
  assert.deepEqual(saved.changes, seen.receipt.changes);
  const [, end] = span(b, 'K105');
  assert.ok(end! > '2027-03-24');
  assert.match(saved.changes.join('；'), new RegExp(`预计完成日.*${Number(end!.slice(5, 7))} 月 ${Number(end!.slice(8))} 日`));
  after.forEach((id, index) => assert.ok(span(b, id)[0]! > before[index][0]!, `${id} 没有跟着往后`));
});

test('V-26 V-27 H-76 换人时把剩余改长，预计班次因此变晚：不写原因不能存，写了留在变更记录里', async (t) => {
  const b = await board(t), payload = { taskId: 'K105', fromId: 'dev3' }, before = b.c.target.T4.forecast;
  await b.no(/原因/, lead, 'task.swap', payload, { toId: 'dev6', left: 12, reason: '' });
  await b.go(lead, 'task.swap', payload, { toId: 'dev6', left: 12, reason: '接手要重做一遍' });
  assert.notEqual(b.c.target.T4.forecast, before);
  assert.equal((await b.logs('task', 'K105')).at(0)!.reason, '接手要重做一遍');
});

test('V-27 换给没空的人：不写原因不能存，写了能存、记录里有；接手的和换下的各收到一条，换下的不收超出提醒', async (t) => {
  const b = await board(t), payload = { taskId: 'K1001', fromId: 'dev2' };
  await b.no(/原因/, lead, 'task.swap', payload, { toId: 'dev1', reason: '' });
  const saved = await b.go(lead, 'task.swap', payload, { toId: 'dev1', reason: '只有这个人熟' });
  assert.deepEqual(b.state.tasks.K1001.people.toSorted(), ['dev1', 'dev8']);
  assert.equal((await b.logs('task', 'K1001')).at(0)!.reason, '只有这个人熟');
  const all = told(saved);
  assert.equal(all.filter((who) => who === 'dev1').length, 1);
  assert.equal(all.filter((who) => who === 'dev2').length, 1);
  assert.match((await b.notices('dev1'))[0], /离线补拉/);
  const off = (await b.notices('dev2'))[0];
  assert.match(off, /离线补拉/);
  assert.match(off, /无需继续/);
  assert.doesNotMatch(off, /超出/);
});

test('V-28 H-76 配合测试勾着就一起换、每人只收一条，不勾就不动；里面已经没有换下的人就不问', async (t) => {
  const b = await board(t), payload = { taskId: 'K105', fromId: 'dev3' };
  assert.deepEqual(b.form(lead, 'task.swap', payload).vals.withIds, ['K112'], '默认一起换');
  await b.go(lead, 'task.swap', payload, { toId: 'dev6', withIds: [] });
  assert.deepEqual([b.state.tasks.K105.people, b.state.tasks.K112.people], [['dev6'], ['dev3']]);
  assert.deepEqual(b.form(lead, 'task.swap', { taskId: 'K105', fromId: 'dev6' }).opts.supports, []);
  const other = await board(t), both = await swap(other, 'K105', 'dev3', 'dev6');
  assert.deepEqual([other.state.tasks.K112.people, told(both).toSorted()], [['dev6'], ['dev3', 'dev6']]);
});

test('H-76 默认选人看得到以后：配合测试那几天请假的，一起换时不当有空，不一起换时照样有空', async (t) => {
  const b = await board(t), [from, to] = span(b, 'K112');
  await b.go(lead, 'leave.add', { personId: 'dev2' }, { from, to, reason: '休假' });
  const pick = (withIds: Id[]) => b.form(lead, 'task.swap', { taskId: 'K105', fromId: 'dev3', withIds }).opts.to.find(({ id }: { id: Id }) => id === 'dev2');
  assert.equal(pick([]).ok, true);
  assert.equal(pick(['K112']).ok, false);
  assert.notEqual(b.form(lead, 'task.swap', { taskId: 'K105', fromId: 'dev3' }).vals.toId, 'dev2');
});

test('V-29 按人数安排的组没有“换人”，也不收具体的人，都说得出为什么', async (t) => {
  const b = await board(t), task = b.state.tasks.K1401, group = b.state.groups[task.groupId!];
  assert.equal(group.mode, '人数');
  await b.no(/按人数安排/, group.leadId!, 'task.swap', { taskId: 'K1401' });
  await b.go('dm', 'work.split', { demandId: 'D14' }, (vals: { rows: object[] }) => ({ rows: [...vals.rows, { ...vals.rows[0], id: null, name: '归档第二段', scope: '第二段', pd: 3 }] }));
  const taskId = Object.values(b.state.tasks).find(({ name }) => name === '归档第二段')!.id;
  await b.go(group.leadId!, 'work.reply', { taskId });
  await b.no(/按人数安排，不指定具体人员/, group.leadId!, 'task.assign', { taskId }, { people: ['dev1'] });
  await b.go(group.leadId!, 'task.assign', { taskId }, { count: 2 });
  assert.deepEqual([b.state.tasks[taskId].people, b.state.tasks[taskId].count], [[], 2]);
});

test('V-30 不能换给别的组的人：说清怎么办，什么都没写进去', async (t) => {
  const b = await board(t), other = Object.values(b.state.people).find((one) => one.groupId === 'gsv')!.id;
  const { opts } = b.form(lead, 'task.swap', { taskId: 'K1001' });
  assert.ok(!opts.to.some(({ id }: { id: Id }) => id === other));
  assert.match(opts.others.find(({ id }: { id: Id }) => id === 'gsv').text, /先完成当前任务，再为云服务组新建任务/);
  await b.no(/客户端组的成员/, lead, 'task.swap', { taskId: 'K1001', fromId: 'dev2' }, { toId: other });
});

test('V-31 已开始的任务不能换组、不能删、不能重新分配，也不能在分工里改工作量，都说清该怎么办', async (t) => {
  const b = await board(t), rows = (change: (row: Record<string, unknown>) => object) => (vals: { rows: Record<string, unknown>[] }) =>
    ({ rows: vals.rows.map((row) => row.id === 'K1001' ? change(row) : row) });
  const split = (set: ReturnType<typeof rows>) => b.no(/已开始|进行中/, 'se1', 'work.split', { demandId: 'D10' }, set);
  await split(rows((row) => ({ ...row, groupId: 'gsv' })));
  await split(rows((row) => ({ ...row, drop: true })));
  await split(rows((row) => ({ ...row, pd: 42 })));
  await b.no(/已开始|进行中/, lead, 'task.assign', { taskId: 'K1001' });
});

test('H-79 V-29 已开始的只换负责人：人、日子、剩余都不变，新旧负责人各收到一条，别人没有', async (t) => {
  const b = await board(t), was = kept(b.state.tasks.K1001), dates = span(b, 'K1001');
  const saved = await b.go(lead, 'task.owner', { taskId: 'K1001' }, { ownerId: 'dev8' });
  assert.deepEqual([b.state.tasks.K1001.ownerId, b.state.tasks.K1001.people, kept(b.state.tasks.K1001), span(b, 'K1001')], ['dev8', ['dev2', 'dev8'], was, dates]);
  assert.deepEqual(told(saved).toSorted(), ['dev2', 'dev8']);
});

test('V-26 开发改长以后，后面的测试挪到测试 2 已排满的那两天：写明是谁、哪几天，写了原因才能存', async (t) => {
  const b = await board(t), payload = { taskId: 'K301', fromId: 'dev3' }, set = { toId: 'dev6', left: 3 };
  assert.deepEqual([span(b, 'K302'), span(b, 'K402')], [['2027-03-16', '2027-03-17'], ['2027-03-18', '2027-03-22']]);
  await b.no(/测试 2.*3 月 18～19 日.*原因|原因.*测试 2.*3 月 18～19 日/, lead, 'task.swap', payload, { ...set, reason: '' });
  await b.go(lead, 'task.swap', payload, { ...set, reason: '接口要重写' });
  assert.deepEqual([span(b, 'K302'), b.used('t2', '2027-03-18')], [['2027-03-18', '2027-03-19'], 200]);
  // 第二步把测试也换走：照挪过以后的日子看谁有空
  const to = b.form('tl', 'task.swap', { taskId: 'K302', fromId: 't2' }).opts.to.find(({ id }: { id: Id }) => id === 't1');
  assert.deepEqual([to.ok, to.start, to.end], [true, '2027-03-18', '2027-03-19']);
  await b.go('tl', 'task.swap', { taskId: 'K302', fromId: 't2' }, { toId: 't1' });
  assert.equal(b.used('t2', '2027-03-18'), 100);
});

test('V-26 周日换人，剩余不少一天，完成日不变', async (t) => {
  const b = await board(t);
  await b.to('2027-03-07');
  const now = () => [b.form(lead, 'task.swap', { taskId: 'K1001' }).vals.left, span(b, 'K1001')], before = now();
  await swap(b, 'K1001', 'dev2', 'dev6');
  assert.deepEqual(now(), before);
});

test('H-76 今天刚开始的不写“以前的投入仍计入”；不随火车的不提班次', async (t) => {
  const b = await board(t);
  assert.deepEqual([b.state.tasks.K2101.startedOn, b.state.demands.D13.noTrain], ['2027-03-04', true]);
  const fresh = await b.go('dlb', 'task.swap', { taskId: 'K2101', fromId: 'dev4' }, { toId: 'dev10', reason: '换人' });
  assert.doesNotMatch(fresh.changes.join('；'), /及以前的投入/);
  const alone = await b.go('dlb', 'task.swap', { taskId: 'K1301', fromId: 'dev7' }, { toId: 'dev11', reason: '换人' });
  assert.match(alone.changes.join('；'), /3 月 3 日及以前的投入仍计入开发 7/);
  assert.doesNotMatch(alone.changes.join('；'), /班次|随.*发布|预计 \d+\.\d/);
});

test('V-26 一连串随机的换人、改剩余、改投入：换人、改投入没要原因的，保存以后真的没有人新超出；预览和保存说的一样', async (t) => {
  const b = await board(t);
  let seed = 20270304;
  const pick = <T>(list: T[]): T => list[(seed = (seed * 48271) % 2147483647) % list.length];
  const over = () => new Map(Object.keys(b.state.people).flatMap((who) => b.c.cal.range('2027-03-04', '2027-05-31').flatMap((on: Day) => {
    const { used, cap } = b.c.pday(who, on);
    return used > cap ? [[`${who} ${on}`, used - cap] as const] : [];
  })));
  let saved = 0, blocked = 0;
  for (let turn = 0; turn < 40; turn++) {
    const task = pick(Object.values(b.state.tasks).filter((one) => ['gcl', 'gsv', 'gta'].includes(one.groupId!) && one.people.length && ['等开始', '进行中'].includes(one.state)));
    const who = { gcl: 'dla', gsv: 'dlb', gta: 'tl' }[task.groupId as 'gcl'], going = task.state === '进行中';
    const type = pick(going ? ['task.swap', 'task.left', 'task.ratio'] : ['task.swap']), payload = { taskId: task.id, ...type === 'task.swap' ? { fromId: pick(task.people) } : {} };
    const { vals, opts } = b.form(who, type, payload);
    const set = { reason: '', ...type === 'task.swap' ? { toId: pick(opts.to as { id: Id }[]).id } : type === 'task.left' ? { left: Math.max(1, vals.left + pick([-1, 1, 2, 4])) } : { ratio: pick([20, 50, 80, 100]) } };
    const before = over(), seen = await b.s.act(type, b.fill(who, type, payload, set), who, undefined, true);
    if (seen.status !== 200 || seen.body.needReason || seen.body.errors?.length) { await b.no(/原因|不在|未变化|不能|请|已/, who, type, payload, set); blocked++; continue; }
    const done = await b.go(who, type, payload, set);
    assert.deepEqual(done.changes, seen.body.receipt.changes);
    // 更新剩余是报进度，人手超出只写出来、不拦；预计班次变晚才要原因（X-04）
    if (type !== 'task.left') for (const [key, by] of over()) assert.ok(by <= (before.get(key) ?? 0), `第 ${turn} 次 ${type} ${task.id} ${JSON.stringify(set)}：${key} 新超出 ${by}，没有要原因`);
    saved++;
  }
  assert.ok(saved > 8 && blocked > 2, `存了 ${saved} 次，拦了 ${blocked} 次`);
});

test('G06 A-24 换人由本组组长办：别人看到的“换人”都点不动，写着找谁，直接调接口也拦住；别的组的组长、测试经理也不能换', async (t) => {
  const b = await board(t), payload = { taskId: 'K105', fromId: 'dev3', toId: 'dev6' };
  const offers = (who: Id) => b.see(who, (q) => JSON.stringify([q.home(), q.mine(), q.group('gcl'), q.person('dev3'), q.demand(b.c.demandOf('T4').id)]))
    .match(/"type":"task\.swap"[^}]*\}[^}]*\}/g)?.map((one) => (JSON.parse(`{${one}`) as { ok: boolean; reason: string })) ?? [];
  for (const who of ['dev6', 'pm1', 'dlb', 'tm']) {
    // 云服务组的组长在自己首页上能换自己组里的，只看写着客户端组的
    if (who !== 'dlb') assert.ok(offers(who).every(({ ok, reason }) => !ok && /由.+组的组长办理/.test(reason)), who);
    await b.no(/由客户端组的组长办理/, who, 'task.swap', payload, {}, 403);
  }
  assert.ok(offers('dla').some(({ ok }) => ok));
  await b.go('dm', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
  assert.equal(b.state.tasks.K105.ownerId, 'dev6');
});
