// 1.2.0 排计划的用例，换成 2.0.0 的演示数据和班次再守一遍。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Entry } from '../src/data/store.ts';
import * as B from '../src/plan/base.ts';
import { calc } from '../src/plan/calc.ts';
import { within } from '../src/plan/ctx.ts';
import { sayer } from '../src/plan/say.ts';
import type { Day, Id, Task } from '../src/plan/types.ts';
import { upgradeState } from '../src/plan/upgrade.ts';
import saved from './fixtures/upgrade-120.json' with { type: 'json' };
import { config } from './support/d1.ts';
import { board, d1, type Board } from './support/keep.ts';

test('S-01 S-03 S-04 S-06 S-08 开发做完接着测，跨周末、春节和清明，日子和 1.2.0 的 Excel 公式算的一样，上哪一班也一样', () => {
  const at = (dev: number, check: number) => {
    const { state } = upgradeState((saved as unknown as { common: Entry[] }).common, config, '2026-12-15');
    const tasks = Object.values(state.tasks).filter(({ demandId }) => demandId === 'SW-0003');
    const one = (phase: string, pd: number): Task => ({ ...tasks.find((task) => task.phase === phase)!, count: 1, ratio: 100, pd, left: pd, leftFrom: null, startOn: phase === '开发' ? '2027-01-04' : null, startedOn: null, doneOn: null, state: '等开始', segs: [] });
    const [made, tried] = [one('开发', dev), one('测试', check)];
    made.people = made.people.slice(0, 1);
    tried.people = tried.people.slice(0, 1);
    state.tasks = { [made.id]: made, [tried.id]: tried };
    state.targets['G-SW-0003'].plan = '27.02'; // 计划放在最早一班，预计就是真能上的那一班
    return within({ state, me: null }, () => { const c = calc(state); return [c.task[made.id].end, c.task[tried.id].end, c.target['G-SW-0003'].forecast]; });
  };
  assert.deepEqual([at(8, 3), at(50, 17), at(50, 18), at(50, 37)], [
    ['2027-01-13', '2027-01-18', '27.02'],
    ['2027-03-18', '2027-04-13', '27.04'],
    ['2027-03-18', '2027-04-14', '27.05'],
    ['2027-03-18', '2027-05-13', '27.05'],
  ]);
});

test('H-45 还没分配的不占人：排期前后各组各人的投入不变，写明等哪位组长；分配以后才占，配合测试不用填工作量', async (t) => {
  const b = await board(t);
  const used = () => ['gcl', 'gta'].map((group) => b.c.cal.range('2027-03-04', '2027-04-30').map((on) => b.c.gday(group, on).used));
  const waits = () => b.see('dev5', (q) => q.demand('D11')).missing.find(({ code }: { code: string }) => code === '没分配');
  const before = used(), one = waits();
  assert.deepEqual([one.who, one.act.ok], ['开发组长甲、测试组长甲', false]);
  assert.match(one.act.reason, /由客户端组的组长办理（开发组长甲）/);
  await b.go('dm', 'plan.set', { items: [{ targetId: 'T112', shiftId: 'im-9.2' }] });
  assert.equal(b.state.targets.T112.plan, 'im-9.2');
  assert.deepEqual(used(), before);
  await b.go('se1', 'work.split', { demandId: 'D11' }, ({ rows }: { rows: { id: string }[] }) => ({ rows: [...rows, { ...rows.find(({ id }) => id === 'K1102'), id: null, phase: '配合测试', after: ['K1104'], pd: null }] }));
  assert.deepEqual(used(), before);
  await b.go('tl', 'task.assign', { taskId: 'K1104' });
  const help = Object.values(b.state.tasks).find(({ demandId, phase }) => demandId === 'D11' && phase === '配合测试')!.id;
  const [free] = used();
  await b.go('dla', 'task.assign', { taskId: help });
  assert.equal(b.state.tasks[help].pd, 0);
  assert.deepEqual([b.c.task[help].start, b.c.task[help].end], [b.c.task.K1104.start, b.c.task.K1104.end]);
  assert.notDeepEqual(used()[0], free);
});

const T6 = { items: [{ targetId: 'T6', shiftId: 'im-9.2' }] };
const assignText = (who: string, group: string) => `${who}需为“消息撤回 · iOS 主线”的${group}任务分配人员`;

test('H-45 组长自己排的期：预览和回执里自己那件排最前，写“你”；别人排的写名字；自己不收通知', async (t) => {
  const b = await board(t, { prepare: ({ trains }) => { trains.im.managers = ['dm', 'dla']; } });
  const next = ({ receipt }: Record<string, any>) => receipt.next.map(({ say }: { say: string }) => say);
  assert.deepEqual(next(await b.preview('dm', 'plan.set', T6)), [assignText('开发组长甲', '客户端组'), assignText('测试组长甲', '测试一组')]);
  const mine = [assignText('你', '客户端组'), assignText('测试组长甲', '测试一组')];
  assert.deepEqual(next(await b.preview('dla', 'plan.set', T6)), mine);
  const saved = await b.go('dla', 'plan.set', T6);
  assert.deepEqual(next({ receipt: saved }), mine);
  assert.ok(!saved.notices.some(({ to }) => to === 'dla'));
});

test('G06 H-45 组长不看等级：调到 2 级照样分配本组的任务，首页看得到、按钮能办，排期的回执也写他', async (t) => {
  const b = await board(t);
  await b.go('adm', 'level.set', {}, ({ levels }) => ({ levels: { ...levels, 开发组长: 2, 测试组长: 2 }, reason: '试行' }));
  const saved = await b.go('dm', 'plan.set', T6), people = (saved.next as { personIds: Id[] }[]).flatMap(({ personIds }) => personIds);
  assert.ok(people.length > 0 && people.every((who) => ['dla', 'dlb', 'tl'].includes(who)), `接下来找的是 ${people.join('、') || '没有人'}`);
  const holds = B.uniq(people).filter((who) => b.see(who, (q) => q.home(who, 'all')).todo.some(({ code, acts }: { code: string; acts: { type: string; ok: boolean }[] }) => code === 'assign' && acts.some(({ ok }) => ok)));
  assert.deepEqual(holds, B.uniq(people), '待分配的任务组长自己看得到、办得了');
});

const says = (b: Board) => within({ state: b.state, me: null }, () => sayer(b.c));
const fit = (b: Board, id: Id) => { const { code, text, tone } = says(b).fit(id); return [code, tone, text]; };

test('H-59 能不能赶上，几种结论分得开：封版当天没做完写有风险，过了封版写延期；上了车的不再判断', async (t) => {
  const b = await board(t);
  assert.deepEqual(['T72', 'T8', 'T3', 'T6', 'T17', 'T61'].map((id) => fit(b, id)[0]), ['赶得上', '有风险', '赶不上', '没排期', '不用看', '不用看']);
  assert.deepEqual([fit(b, 'T17')[2], fit(b, 'T61')[2]], ['已上车，待发布', '已发布']);
  // 有人没分配：先写待分配，做的人又超出也一样
  assert.deepEqual(fit(b, 'T10'), ['没定人', 'idle', '测试待分配']);
  const { ownerId } = b.state.tasks.K1001;
  await b.go('dla', 'other.add', {}, { name: '值班', personId: ownerId, from: '2027-03-04', to: '2027-03-09', ratio: 80, reason: '临时顶上' });
  assert.ok(b.used(ownerId!, '2027-03-05') > 100);
  assert.deepEqual(fit(b, 'T10'), ['没定人', 'idle', '测试待分配']);
  await b.to('2027-03-15');
  assert.deepEqual(fit(b, 'T8'), ['有风险', 'warn', '有风险：9.3 今日封版，开发未完成']);
  // 还有人没分配，已经排不进 9.3
  assert.match(fit(b, 'T10')[2]!, /待分配.*最早可排 9\.4/);
  await b.to('2027-03-16');
  assert.deepEqual(fit(b, 'T8'), ['赶不上', 'bad', '预计延期，计划 9.3，预计 9.4：9.3 已于 3 月 15 日封版，开发未完成']);
  assert.deepEqual(fit(b, 'T10'), ['赶不上', 'bad', '预计延期，计划 9.3，预计 9.4：9.3 已于 3 月 15 日封版，开发未完成；测试待分配，可能更晚']);
});

test('H-59 测试正好在封版那天做完：写时间没有余量', async (t) => {
  const b = await board(t), { seal } = b.c.shift['im-9.1'], { K110 } = b.state.tasks;
  await b.go(b.state.trains.im.managers[0], 'plan.set', {}, { items: [{ targetId: 'T6', shiftId: 'im-9.1' }], reason: '赶这一班' });
  await b.go('dla', 'task.assign', { taskId: 'K109' });
  await b.go('tl', 'task.assign', { taskId: 'K110' }, { startOn: b.c.cal.add(seal, 1 - K110.pd) });
  assert.equal(b.c.task.K110.end, seal);
  assert.deepEqual(fit(b, 'T6'), ['有风险', 'warn', '有风险：预计于封版当日（3 月 19 日）完成，时间无余量']);
});

test('H-59 封版当天还没分配人：写今天封版，不只写待分配', async (t) => {
  const b = await board(t);
  await b.to(b.c.shift['am-9.4'].seal);
  const [, tone, text] = fit(b, 'T32');
  assert.match(text!, /今日封版/);
  assert.notEqual(tone, 'idle');
});

test('H-59 计划和期望比：早几天、晚几天都写；没填期望的不写', async (t) => {
  const b = await board(t), gap = (id: Id) => says(b).gap(id)?.plain ?? null;
  assert.deepEqual([gap('T9'), gap('T4'), gap('T5'), gap('T16')], ['符合期望', '晚于期望 30 天（晚 1 个班次），已协商一致', null, null]);
  await b.go('dm', 'plan.set', {}, { items: [{ targetId: 'T32', shiftId: 'am-9.5' }], reason: '让一班' });
  assert.equal(gap('T32'), '晚于期望 32 天（晚 1 个班次），已协商一致');
  await b.go(b.c.demandOf('T32').by!, 'target.expect', { targetId: 'T32' }, { shiftId: 'am-9.6', reason: '不急了' });
  assert.match(gap('T32')!, /^早于期望 \d+ 天$/);
});

test('V-08 改到后一班：原来那班照样记没兑现，写明为什么改、从哪班改到哪班', async (t) => {
  const b = await d1(t), manager = '姓名:开发经理甲', targetId = 'G-SW-0003';
  await b.go(manager, 'plan.set', {}, { items: [{ targetId, shiftId: '27.04' }], reason: '改到后班' });
  await b.to('2027-04-13');
  const seen = b.see(manager, (q) => q.analysis());
  assert.equal(seen.rows.find((row: { targetId: Id }) => row.targetId === targetId)!.text, '未兑现');
  assert.deepEqual(seen.changes.filter((row: { targetId: Id }) => row.targetId === targetId).map(({ text, reason }: { text: string; reason: string }) => [text, reason]), [['27.03 → 27.04', '改到后班']]);
});

test('V-12 目标发布了、还没做完的配置：照样占人，需求页看得到没做，组长首页还在催', async (t) => {
  const day = '2027-04-26', id = 'SW-0010-2', { common, sample } = saved as unknown as Record<'common' | 'sample', Entry[]>;
  const b = await board(t, { data: 'empty', today: day, prepare: (state) => Object.assign(state, upgradeState([...common, ...sample].filter(({ at }) => at.slice(0, 10) <= day), config, day).state) });
  const { groupId } = b.state.tasks[id], leadId = b.state.groups[groupId!].leadId!;
  assert.ok(b.state.targets['G-SW-0010'].released);
  const used = b.see(leadId, (q) => q.group(groupId!)).bars.find(({ date }: { date: Day }) => date === day)!.items;
  assert.ok(used.some((item: { id: Id }) => item.id === id), JSON.stringify(used));
  const rows: { id: Id; stateText: string }[] = b.see(leadId, (q) => q.demand('SW-0010')).phases.flatMap(({ tasks }: { tasks: { id: Id; stateText: string }[] }) => tasks);
  assert.deepEqual(rows.map((row) => [row.id, row.stateText]), [['SW-0010-1', '已完成'], [id, '可开始']]);
  assert.ok(b.see(leadId, (q) => q.home()).todo.some(({ title }: { title: string }) => title === '跨班改期后发布，配置继续开发：可开始'));
});
