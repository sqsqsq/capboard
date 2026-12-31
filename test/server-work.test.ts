import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act } from '../src/plan/act.ts';
import { calcFresh } from '../src/plan/calc.ts';
import { applyChanges } from '../src/plan/changes.ts';
import { within } from '../src/plan/ctx.ts';
import type { State } from '../src/plan/types.ts';
import { board } from './support/keep.ts';
import { startServer } from './support/server.ts';

/** 页面拿到的数据里，每条任务从哪天到哪天、每个目标预计哪一班。 */
const forecast = (state: State) => {
  const c = calcFresh(state);
  return {
    task: Object.fromEntries(Object.entries(c.task).map(([id, { start, end }]) => [id, [start, end]])),
    target: Object.fromEntries(Object.entries(c.target).map(([id, one]) => [id, one.forecast])),
  };
};

test('X-04 计划要换班却没写原因：拒绝，写明要填什么，什么都不改；写了原因就能存', async (t) => {
  const s = await startServer(t);
  const { state, version } = await s.state('dma');
  assert.equal(state.targets.T3.plan, 'am-9.3');
  for (const reason of [undefined, '', '   ']) {
    const { status, body } = await s.act('plan.set', { items: [{ targetId: 'T3', shiftId: 'am-9.4' }], reason }, 'dm');
    const fields = body.error.details.errors.map(({ field }: { field: string }) => field);
    assert.deepEqual([status, fields], [422, ['reason']], JSON.stringify(body));
    assert.match(body.error.message, /计划已确定，请填写调整原因/);
  }
  assert.deepEqual([await s.store.currentVersion(), (await s.state('dm')).state], [version, state]);
  await s.done('plan.set', { items: [{ targetId: 'T3', shiftId: 'am-9.4' }], reason: '同步接口晚两天' }, 'dm');
  const after = (await s.state('dm')).state.targets.T3;
  assert.deepEqual([after.plan, after.plans.at(-1).reason], ['am-9.4', '同步接口晚两天']);
});

test('X-09 依赖的那条往后，等它的跟着往后，做完的和没关系的不动；重启后一样', async (t) => {
  const s = await startServer(t);
  const { state } = await s.state('dm');
  const need = Object.values<any>(state.needs).find(({ upKind, downTargetIds }) => upKind === 'task' && downTargetIds.includes('T31'));
  const was = forecast(state);
  await s.done('task.left', { taskId: need.upId, left: 20, reason: '接口改了两次' }, state.tasks[need.upId].ownerId);
  const after = (await s.state('dm')).state, now = forecast(after);
  assert.ok(now.task[need.upId][1]! > was.task[need.upId][1]!);
  assert.deepEqual([was.target.T31, now.target.T31], ['im-9.1', 'im-9.2'], '赶不上原来那班，预计落到后一班');
  const moved = Object.keys(now.task).filter((id) => String(was.task[id]) !== String(now.task[id]));
  const waits = moved.filter((id) => state.tasks[id].serves.includes('T31'));
  assert.ok(waits.length > 0);
  for (const id of waits) assert.ok(now.task[id][0]! > now.task[need.upId][1]!, `${id} 等它好了才开始`);
  // 已经定了人的，只有等它的那几条往后；没定人的只是估算，会补到空出来的日子
  const fixed = moved.filter((id) => state.tasks[id].state !== '等分配');
  assert.deepEqual(fixed.filter((id) => now.task[id][1]! < was.task[id][1]!), []);
  assert.deepEqual(moved.filter((id) => ['已完成', '已取消'].includes(state.tasks[id].state)), []);
  await s.restart();
  assert.deepEqual(forecast((await s.state('dm')).state), now);
});

test('H-43 更新剩余：打开时预填的照原样存，日子不变；改了的，预览和保存是同一份', async (t) => {
  const s = await startServer(t);
  const { state, version } = await s.state('dev4');
  const form = within({ state, me: state.people.dev4 }, () => act.form('task.left', { taskId: 'K104' }));
  const was = forecast(state).task.K104;
  const more = { taskId: 'K104', left: 9, reason: '老机型要单独适配' };
  const seen = await s.act('task.left', more, 'dev4', version, true);
  assert.deepEqual([seen.status, await s.store.currentVersion()], [200, version]);
  const kept = await s.done('task.left', { taskId: 'K104', left: form.vals.left }, 'dev4');
  assert.deepEqual(forecast(applyChanges(state, kept.changes)).task.K104, was, '照预填的存，预计完成日不变');
  const saved = await s.done('task.left', more, 'dev4');
  assert.equal(saved.receipt.title, seen.body.receipt.title);
  assert.deepEqual(forecast(applyChanges(state, seen.body.changes)).task, forecast((await s.state('dev4')).state).task);
  assert.notDeepEqual(forecast((await s.state('dev4')).state).task.K104, was);
});

test('K-14 调整顺序：预览不存；存一次记一条，还没分配的按新顺序重估，已分配的一天不动', async (t) => {
  const s = await startServer(t);
  const { state, version } = await s.state('dm');
  const order = ['D11', ...state.order.filter((id: string) => id !== 'D11')];
  const seen = await s.act('plan.order', { order }, 'dm', version, true);
  assert.deepEqual([seen.status, await s.store.currentVersion()], [200, version]);
  const saved = await s.done('plan.order', { order }, 'dm');
  assert.equal(saved.version, version + 1);
  assert.deepEqual(saved.receipt, seen.body.receipt);
  const after = (await s.state('dm')).state, [was, now] = [forecast(state), forecast(after)];
  const moved = Object.keys(now.task).filter((id) => String(was.task[id]) !== String(now.task[id]));
  assert.ok(moved.length > 0);
  assert.deepEqual(moved.filter((id) => state.tasks[id].state !== '等分配'), []);
  assert.deepEqual(after.order, order);
});

test('G06 A-14 A-24 换人由本组正副组长办：组员页面上写明找谁，接口也拒绝；任命为副组长，不用改等级，两边一起放开', async (t) => {
  const s = await startServer(t);
  const swap = { taskId: 'K501', fromId: 'dev3', toId: 'dev6', reason: '换人' };
  const page = async () => {
    const { state } = await s.state('dev1');
    return within({ state, me: state.people.dev1 }, () => act.can('task.swap', swap));
  };
  const can = await page(), { status, body } = await s.act('task.swap', swap, 'dev1');
  assert.deepEqual([can.ok, can.need, status, body.error.details.need, body.error.details.have], [false, 3, 403, 3, 2]);
  assert.match(can.reason, /由客户端组的组长办理（开发组长甲）/);
  assert.ok(body.error.message.startsWith(can.reason), '接口拒绝时说的和页面上写的是同一句');
  await s.done('group.edit', { groupId: 'gcl', name: '客户端组', kind: '开发', mode: '名单', headcount: 0, leadId: 'dla', deputyIds: ['dev1'] }, 'dla');
  assert.equal((await page()).ok, true);
  assert.notEqual((await s.act('task.swap', swap, 'dev1', undefined, true)).status, 403);
});

test('K-07 K-08 排定人以后，那几天的空余跟着减；别的组、别的火车不动', async (t) => {
  const s = await startServer(t);
  const { state } = await s.state('dlb');
  const { groupId, serves } = state.tasks.K1302, trains = serves.map((id: string) => state.targets[id].trainId);
  assert.equal(state.tasks.K1302.state, '等分配');
  const load = (one: State) => {
    const c = calcFresh(one), days = c.cal.range(c.today, c.horizon);
    return {
      group: Object.fromEntries(Object.keys(one.groups).map((id) => [id, days.map((day) => c.gday(id, day).used)])),
      dev5: days.map((day) => c.pday('dev5', day).used),
    };
  };
  const was = { load: load(state), plan: forecast(state) };
  const given = { groupId, people: ['dev5'], count: 1, ratio: 100, ownerId: 'dev5', pd: 5, startOn: '2027-03-15' };
  await s.done('task.assign', { taskId: 'K1302', ...given }, 'dlb');
  const after = (await s.state('dlb')).state, now = { load: load(after), plan: forecast(after) };
  const added = now.load.group[groupId].map((used, index) => used - was.load.group[groupId][index]);
  assert.equal(added.reduce((sum, one) => sum + one, 0), 500, '5 人天，一天不多一天不少');
  assert.deepEqual(now.load.dev5.map((used, index) => used - was.load.dev5[index]), added);
  for (const id of Object.keys(state.groups)) if (id !== groupId) assert.deepEqual(now.load.group[id], was.load.group[id], id);
  const moved = Object.keys(was.plan.target).filter((id) => was.plan.target[id] !== now.plan.target[id]);
  assert.deepEqual(moved.filter((id) => !trains.includes(state.targets[id].trainId)), []);
});

interface Audited {
  title: string;
  reason: string | null;
  lines: string[];
  effect: string[];
  changes: { name: string; label: string; before: string; after: string }[];
}

test('H-50 改动记录：班次的天数和日期、剩余工作量逐项写改前改后，数后面有单位，带来的变化另写', async (t) => {
  const b = await board(t), find = (row: Audited, label: string) => {
    const { before, after } = row.changes.find((one) => one.label === label)!;
    return `${before} → ${after}`;
  };
  const set = { testDays: 5, release: '2027-04-15', reason: '机型多' };
  await b.s.done('shift.edit', b.fill('dm', 'shift.edit', { shiftId: 'im-9.2' }, set), 'dm');
  await b.refresh();
  await b.s.done('shift.edit', b.fill('dm', 'shift.edit', { shiftId: 'im-9.2' }, { testDays: 4, reason: '少两台' }), 'dm');
  await b.go('dlb', 'task.left', { taskId: 'K104' }, { left: 9, reason: '接口要改' });
  const { rows: [left, again, first] } = (await b.s.call('/audit', 'dma')).body as { rows: Audited[] };
  assert.deepEqual([find(first, '全量测试天数'), first.reason], ['照火车规则 → 5 天', '机型多']);
  assert.equal(find(first, '发布日'), '照火车规则 → 4 月 15 日');
  assert.equal(find(again, '全量测试天数'), '5 天 → 4 天');
  assert.ok(again.effect.some((line) => /封版 .+ → /.test(line)), JSON.stringify(again.effect));
  assert.equal(find(left, '剩余工作量'), '7 人天 → 9 人天');
  assert.ok(left.effect.some((line) => line.includes('预计 9.1 → 9.2')), JSON.stringify(left.effect));
});

test('H-53 别处的改动让需求的预计变了：它的变更记录、改动记录里都有这一条，写明谁的什么改动、从哪班到哪班', async (t) => {
  const b = await board(t), was = b.c, live = Object.values(b.state.targets).filter(({ released, withdrawn }) => !released && !withdrawn);
  await b.go('dlb', 'leave.add', { personId: 'dev4' }, { from: '2027-03-08', to: '2027-04-02', why: '家里有事' });
  const moved = live.filter(({ id }) => was.target[id].forecast && was.target[id].forecast !== b.c.target[id].forecast);
  assert.ok(moved.length, '这次请假要让几个目标换班');
  for (const { id, contentId } of moved) {
    const { demandId } = b.state.contents[contentId];
    const line = (await b.logs('demand', demandId)).find(({ objId, kind }) => kind === 'target' && objId === id);
    const [from, to] = [was, b.c].map((c) => b.state.shifts[c.target[id].forecast!]?.no ?? '未排期');
    assert.ok(line, demandId);
    assert.match(line.text, new RegExp(`：预计班次 .*${from} → .*${to}，因别处的改动：登记开发 4 的请假`.replaceAll('.', '\\.').replaceAll('\\.*', '.*')));
    assert.deepEqual([line.by, line.reason], ['dlb', ''], '请假原因不跟着露出去');
    const { rows } = (await b.s.call(`/audit?target=demand:${demandId}`, 'pm1')).body as { rows: Audited[] };
    assert.match(rows[0].title, /^已登记请假：开发 4/);
  }
  const { rows: [row] } = (await b.s.call('/audit', 'dma')).body as { rows: Audited[] };
  assert.equal(row.lines.length, 1, '带来的变化里已经有，不重复列');
  await b.s.restart();
  assert.ok((await b.logs('demand', b.state.contents[moved[0].contentId].demandId)).some(({ text }) => text.includes('因别处的改动')));
});
