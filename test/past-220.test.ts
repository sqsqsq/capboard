// 2.2.0 历史更正：历史安排和实际投入分开更正，只换所选日子的记录，原值留着，改回去一模一样。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act as plan } from '../src/plan/act.ts';
import { needOf } from '../src/plan/act-past.ts';
import { within, type Ctx } from '../src/plan/ctx.ts';
import { sceneData } from '../src/demo/store.ts';
import { pdOf, pivot, sums, type Report, type Sums } from '../src/plan/report.ts';
import type { Group, Id, Other, Person, State } from '../src/plan/types.ts';
import { board, type Board } from './support/keep.ts';
import { calendar } from './support/server.ts';

type Json = Record<string, any>;
const FROM = '2027-03-08', TO = '2027-04-02', NOW = '2027-04-06';
const person = (s: State, id: Id, groupId: Id | null, more: Partial<Person> = {}) => { s.people[id] = { id, name: `员工${id}`, roles: ['开发'], groupId, max: 100, leaves: [], active: true, ...more }; };
const group = (s: State, id: Id, more: Partial<Group> = {}) => { s.groups[id] = { id, name: `${id}组`, kind: '开发', mode: '名单', headcount: 0, leadId: null, ...more }; };
const other = (s: State, id: Id, more: Partial<Other>) => { s.others[id] = { id, name: `支援${id}`, personId: null, groupId: null, count: 1, ratio: 100, from: FROM, to: TO, ...more }; };
/** 只有这几个组 */
const scene = (more: (s: State) => void) => (s: State) => {
  Object.assign(s, { tasks: {}, others: {}, needs: {}, loans: {}, hands: {}, groups: {} });
  for (const k of Object.values(s.shifts)) k.full = [];
  for (const p of Object.values(s.people)) {
    Object.assign(p, { groupId: null, max: 0, leaves: [] });
    for (const k of ['joins', 'temps'] as const) delete p[k];
  }
  more(s);
};
/** 日子已经过到更正的那天，人力记录都补齐了 */
const open = async (t: Parameters<typeof board>[0], more: (s: State) => void) => {
  const b = await board(t, { today: FROM, prepare: scene(more) });
  await b.to(NOW);
  await b.s.app.filled();
  await b.refresh();
  return b;
};
const ask = async (b: Board, groups = '', more: Json = {}): Promise<Report & { sum: Sums; before?: Sums; fixes: Json[] }> => {
  const { status, body } = await b.s.call(`/report?${new URLSearchParams({ from: FROM, to: TO, ...groups ? { groups } : {}, ...more })}`, 'adm');
  assert.equal(status, 200, JSON.stringify(body));
  const sum = sums(b.state, body);
  assert.equal(Math.round(sum.cap), Math.round(sum.done + sum.plan + sum.next + sum.odd + sum.hold + sum.free - sum.lack), JSON.stringify(sum));
  return { ...body, sum };
};
const byGroup = (b: Board, r: Report, what: 'cap' | 'done') => Object.fromEntries(pivot(b.state, r, '按组').map(({ id, sum }) => [id, pdOf(sum[what])]).filter(([, n]) => n));
const past = async (b: Board) => (await b.s.state('adm')).past as Json;
/** 和网页一样在本机试算 */
const look = async (b: Board, who: Id, type: string, payload: Json): Promise<Json> => {
  const { state, past: days } = await b.s.state(who) as Json;
  return within({ state, me: state.people[who], past: days, logs: [] } as unknown as Ctx, () => plan.preview(type, payload)) as Json;
};
const when = { from: FROM, to: TO };

test('G10 Y10 T 约定登记错了：80 / 20 改成各半，16 / 4 变 10 / 10，部门合计 20 不变；办第二遍没有变化，改回去和原来一模一样', async (t) => {
  const b = await open(t, (s) => {
    for (const id of ['甲', '乙', '丙']) group(s, id);
    person(s, '张', null, { joins: [{ groupId: '甲', ratio: 80 }, { groupId: '乙', ratio: 20 }] });
    person(s, '李', '丙');
    other(s, 'X1', { personId: '张', groupId: '甲', ratio: 80 });
    s.people.dma.scope = ['甲', '乙'];
    s.people.dmb.scope = ['甲'];
    s.people['张'].roles = ['开发组长'];
  });
  const was = await past(b), first = await ask(b);
  assert.deepEqual([byGroup(b, first, 'cap'), pdOf(first.sum.cap), byGroup(b, first, 'done')], [{ 甲: 16, 乙: 4, 丙: 20 }, 40, { 甲: 16 }]);

  const half = { ...when, personIds: ['张'], what: '投入', shares: [{ groupId: '甲', ratio: 50 }, { groupId: '乙', ratio: 50 }] };
  const no = async (who: Id, words: RegExp, payload: Json = half, status = 403) => {
    const { status: got, body } = await b.s.act('past.plan', { reason: '登记有误', ...payload }, who);
    assert.deepEqual([got, words.test(JSON.stringify(body))], [status, true], JSON.stringify(body));
  };
  await no('张', /历史记录由管理员，或管理相关组的开发经理更正/);
  await no('dm', /管理员尚未指定你管理哪些组/);
  await no('dmb', /乙组不在你的管理范围内/);
  await no('dma', /请填写更正原因/, { ...half, reason: '' }, 422);
  await no('dma', /超过/, { ...half, shares: [{ groupId: '甲', ratio: 80 }, { groupId: '乙', ratio: 50 }] }, 422);
  await no('dma', /只能更正今天以前的记录/, { ...half, to: NOW }, 422);
  await no('dma', /可更正的记录从/, { ...half, from: '2026-12-01' }, 422);

  await b.refresh();
  const seen = await look(b, 'dma', 'past.plan', half);
  assert.deepEqual(seen.sums, [{ name: '甲组', was: 16, now: 10 }, { name: '乙组', was: 4, now: 10 }, { name: '合计', was: 20, now: 20 }]);
  assert.deepEqual(seen.diffs, [{ who: '员工张', days: '3 月 8 日～4 月 2 日', was: '甲组 80%、乙组 20%', now: '甲组 50%、乙组 50%' }]);
  assert.ok(seen.spans.some((x: string) => x.startsWith('2027 年度：甲组减少 6 人天、乙组增加 6 人天，合计不变')), seen.spans.join('；'));

  const state = JSON.stringify({ ...b.state, seq: 0 });
  await b.s.done('past.plan', { ...half, reason: '登记有误' }, 'dma');
  await b.refresh();
  assert.equal(JSON.stringify({ ...b.state, seq: 0 }), state, '今天起的安排不动');
  const now = await ask(b);
  assert.deepEqual([byGroup(b, now, 'cap'), pdOf(now.sum.cap), byGroup(b, now, 'done')], [{ 甲: 10, 乙: 10, 丙: 20 }, 40, { 甲: 16 }], '投入不会跟着搬到另一组');
  assert.deepEqual([now.fixes.length, now.fixes[0].reason, pdOf(now.before!.cap)], [1, '登记有误', 40]);
  assert.deepEqual(byGroup(b, await ask(b, '', { old: '1' }), 'cap'), { 甲: 16, 乙: 4, 丙: 20 }, '更正前的还能看');
  const q = await ask(b, '', { from: '2027-04-01', to: '2027-04-02' });
  assert.deepEqual(byGroup(b, q, 'cap'), { 甲: 1, 乙: 1, 丙: 2 }, '按月取的也变了');

  await no('dma', /已与填写内容一致/, half, 422);
  assert.ok((await b.notices('张')).some((x) => x.includes('历史安排已更正')));

  // 重启以后一样；改回去和更正前逐字相同，也不再算更正过
  const mid = await past(b);
  await b.s.restart();
  assert.equal(JSON.stringify(await past(b)), JSON.stringify(mid));
  await b.s.done('past.plan', { ...half, shares: [{ groupId: '乙', ratio: 20 }, { groupId: '甲', ratio: 80 }], reason: '更正错了' }, 'adm');
  assert.equal(JSON.stringify(await past(b)), JSON.stringify(was));
  await b.refresh();
  const back = await ask(b);
  assert.deepEqual([byGroup(b, back, 'cap'), back.before, back.fixes.length], [{ 甲: 16, 乙: 4, 丙: 20 }, undefined, 2], '两次更正都查得到');
});

test('Y11 T 漏记一天请假：产能少一天，当天的投入不清零、列出来核实；离岗、恢复在岗、按人数的组都能更正', async (t) => {
  const b = await open(t, (s) => {
    group(s, '甲');
    group(s, '丁', { mode: '人数', headcount: 3 });
    person(s, '张', '甲');
    person(s, '王', '甲');
    // 长期在两个组，丁组手填的人数里已经有他两成
    person(s, '赵', null, { joins: [{ groupId: '甲', ratio: 80 }, { groupId: '丁', ratio: 20 }] });
    other(s, 'X1', { personId: '张', groupId: '甲', ratio: 60 });
  });
  const was = await past(b), first = await ask(b);
  assert.deepEqual([byGroup(b, first, 'cap'), pdOf(first.sum.done)], [{ 甲: 56, 丁: 60 }, 12]);
  const plan = (payload: Json) => b.s.done('past.plan', { ...when, reason: '补登记', ...payload }, 'adm').then(() => b.refresh());
  const one = { from: '2027-03-10', to: '2027-03-10' };

  const warn = (await look(b, 'adm', 'past.plan', { ...one, personIds: ['张'], what: '请假' })).warnings.join();
  assert.match(warn, /仍有已记录的投入：员工张（1 天）/);
  await plan({ ...one, personIds: ['张'], what: '请假' });
  let now = await ask(b);
  assert.deepEqual([byGroup(b, now, 'cap'), pdOf(now.sum.done), pdOf(now.sum.clash)], [{ 甲: 55, 丁: 60 }, 12, 0.6]);
  assert.equal((await past(b))['2027-03-10'].groups['甲'].cap, was['2027-03-10'].groups['甲'].cap - 100);
  await plan({ ...one, personIds: ['张'], what: '在岗' });
  assert.equal(JSON.stringify(await past(b)), JSON.stringify(was), '撤销补登记，和原来一样');

  // 王其实 3 月 22 日才到岗
  await plan({ to: '2027-03-19', personIds: ['王'], what: '离岗' });
  now = await ask(b);
  assert.deepEqual(byGroup(b, now, 'cap'), { 甲: 46, 丁: 60 });
  assert.deepEqual([(await ask(b, '甲', { to: '2027-03-19' })).heads.all.any, (await ask(b, '甲', { to: '2027-03-19', old: '1' })).heads.all.any, now.heads['g:甲'].any], [2, 3, 3], '那时不在职的不算人数');
  await plan({ to: '2027-03-19', personIds: ['王'], what: '在岗' });
  assert.equal(JSON.stringify(await past(b)), JSON.stringify(was));

  // 名单组和按人数的组之间更正：总产能不变
  await plan({ personIds: ['赵'], what: '投入', shares: [{ groupId: '甲', ratio: 100 }] });
  now = await ask(b);
  assert.deepEqual([byGroup(b, now, 'cap'), pdOf(now.sum.cap)], [{ 甲: 60, 丁: 56 }, 116]);
  await plan({ personIds: ['赵'], what: '投入', shares: [{ groupId: '甲', ratio: 80 }, { groupId: '丁', ratio: 20 }] });
  assert.equal(JSON.stringify(await past(b)), JSON.stringify(was));

  await plan({ what: '人数', groupId: '丁', count: 4, to: '2027-03-12' });
  assert.deepEqual(byGroup(b, await ask(b), 'cap'), { 甲: 56, 丁: 65 });
  assert.equal((await b.s.act('past.plan', { ...when, what: '人数', groupId: '甲', count: 4, reason: '补' }, 'adm')).status, 422, '名单组按人更正');
});

test('Y12 T 实际投入单独更正：归属、比例、漏记、多记；任务剩余和今天的安排不动，按人数的组也对得上', async (t) => {
  const base = sceneData('s0').state;
  const b = await open(t, (s) => {
    for (const id of ['甲', '乙']) group(s, id);
    group(s, '丁', { mode: '人数', headcount: 3 });
    person(s, '张', null, { joins: [{ groupId: '甲', ratio: 80 }, { groupId: '乙', ratio: 20 }] });
    person(s, '李', '甲');
    person(s, '赵', '丁');
    s.tasks.K1 = {
      ...structuredClone(base.tasks.K102), id: 'K1', name: '改接口', componentId: null, after: [], serves: [], arNos: [], groupId: '甲', people: ['张'], ownerId: '张', count: 1, ratio: 80,
      left: 60, state: '进行中', startOn: null, startedOn: FROM, leftFrom: FROM, segs: [{ from: FROM, to: null, groupId: '甲', people: ['张'], count: 1, ratio: 80 }], plan: null, plans: []
    };
    other(s, 'X1', { personId: '赵', groupId: '丁', ratio: 50 });
  });
  const was = await past(b), first = await ask(b), left = b.c.leftNow(b.state.tasks.K1);
  assert.deepEqual(byGroup(b, first, 'done'), { 甲: 16, 丁: 10 });
  const real = (payload: Json) => b.s.done('past.real', { ...when, reason: '记错了', ...payload }, 'adm').then(() => b.refresh());

  // 一半其实是替乙组做的：后两周归乙，每天 50%
  const works = (await look(b, 'adm', 'past.real', { ...when, personIds: ['张'], rows: [] })).works;
  assert.deepEqual(works.map((x: Json) => [x.key, x.ratio, x.groups, x.days, x.state]), [['K1', '80%', '甲组', 20, '已记录']]);
  const move = { from: '2027-03-22', personIds: ['张'], rows: [{ key: 'K1', groupId: '乙', ratio: 50 }] };
  await real(move);
  let now = await ask(b);
  assert.deepEqual([byGroup(b, now, 'done'), byGroup(b, now, 'cap')], [{ 甲: 8, 乙: 5, 丁: 10 }, byGroup(b, first, 'cap')], '约定不跟着改');
  assert.deepEqual([pdOf(now.sum.fixed), pdOf(now.before!.done)], [5, 26]);
  assert.equal(b.c.leftNow(b.state.tasks.K1), left, '任务剩余不动');
  assert.equal((await b.s.act('past.real', { ...when, ...move, reason: '记错了' }, 'adm')).status, 422, '办第二遍没有变化');
  await real({ ...move, rows: [{ key: 'K1', groupId: '甲', ratio: 80 }] });
  assert.equal(JSON.stringify(await past(b)), JSON.stringify(was));

  // 多记的去掉，漏记的补上；补登记的看板外工作算对外支援
  await real({ to: '2027-03-12', personIds: ['张'], rows: [{ key: 'K1', ratio: 0 }, { name: '外部评审', groupId: '甲', ratio: 40 }] });
  now = await ask(b);
  assert.deepEqual([byGroup(b, now, 'done'), pdOf(now.sum.by.看板外支援), pdOf(now.sum.out)], [{ 甲: 14, 丁: 10 }, 12, 12]);
  assert.ok(Object.values(b.state.others).some((o) => o.name === '外部评审' && o.personId === '张' && o.to === '2027-03-12'));
  await real({ to: '2027-03-12', personIds: ['李'], rows: [{ key: 'K1', groupId: '甲', ratio: 60, all: true }] });
  assert.deepEqual(byGroup(b, await ask(b), 'done'), { 甲: 17, 丁: 10 });

  // 按人数的组，工作也记在组上
  await real({ to: '2027-03-12', personIds: ['赵'], rows: [{ key: 'X1', ratio: 20 }] });
  now = await ask(b);
  assert.deepEqual([byGroup(b, now, 'done').丁, (await past(b))['2027-03-09'].groups['丁'].used], [8.5, 20]);
  await real({ to: '2027-03-12', personIds: ['赵'], rows: [{ key: 'X1', ratio: 50 }] });
  assert.equal(JSON.stringify((await past(b))['2027-03-09'].groups['丁']), JSON.stringify(was['2027-03-09'].groups['丁']));

  for (const rows of [[], [{ key: 'K1' }], [{ key: 'K404', ratio: 20, groupId: '甲' }], [{ name: ' ', ratio: 20, groupId: '甲' }], [{ name: '评审', ratio: 20 }], [{ key: 'K1', ratio: 20 }, { key: 'K1', ratio: 30 }]])
    assert.equal((await b.s.act('past.real', { ...when, personIds: ['张'], rows, reason: '补' }, 'adm')).status, 422, JSON.stringify(rows));
});

test('Y13 A-05 更正请假、任务的日子：动到的每一天都重算，和报表对得上；跨组的按当时在的组减', async (t) => {
  const b = await open(t, (s) => {
    for (const id of ['甲', '乙']) group(s, id);
    person(s, '张', null, { joins: [{ groupId: '甲', ratio: 60 }, { groupId: '乙', ratio: 40 }], leaves: [{ id: 'L1', from: '2027-03-10', to: '2027-03-12', why: '年假' }] });
    s.people.dma.scope = ['甲', '乙'];
    s.people.dmb.scope = ['甲'];
  });
  const was = await past(b);
  assert.deepEqual(byGroup(b, await ask(b), 'cap'), { 甲: 10.2, 乙: 6.8 });
  const fix = { kind: 'leave', id: 'L1', personId: '张', fields: { to: '2027-03-19' }, reason: '多休了一周' };
  assert.equal((await b.s.act('past.fix', fix, 'dmb')).status, 403, '要覆盖全部动到的组');
  await b.s.done('past.fix', fix, 'dma');
  await b.refresh();
  assert.deepEqual(byGroup(b, await ask(b), 'cap'), { 甲: 7.2, 乙: 4.8 });
  await b.s.done('past.fix', { ...fix, fields: { to: '2027-03-12' } }, 'dma');
  assert.equal(JSON.stringify(await past(b)), JSON.stringify(was));
});

// R19：看板用久了，手上只有近 400 天。去年的更正提示成功、报表却不变，重启以后又说改不了
test('Y14 用了一年半：去年的记录随时能更正，马上反映在年报里，重启前后一样；一段跨过 400 天的整段一起改；日常同步不带早年的', async (t) => {
  const FAR = '2027-01-05', year = { from: '2027-01-01', to: '2027-12-31' };
  const long = { ...calendar, range: { from: '2026-12-01', to: '2028-12-31' }, holidays: [], workWeekends: [] };
  const b = await board(t, { today: '2027-01-01', options: { calendar: long }, prepare: scene((s) => {
    group(s, '甲');
    group(s, '乙');
    for (const id of ['张', '李']) person(s, id, '甲');
    other(s, 'X1', { personId: '张', groupId: '甲', ...year });
    s.people['dma'].scope = ['甲'];
  }) });
  for (const day of ['2027-04-05', '2028-01-03', '2028-07-03']) {
    await b.to(day);
    await b.s.app.filled();
  }
  const pd = async (more: Json = {}, who = 'adm') => { const { body } = await b.s.call(`/report?${new URLSearchParams({ ...year, ...more })}`, who); return [pdOf(sums(b.state, body).done), body.first, body.missing]; };
  const real = (ratio: number, span: Json = { from: FAR, to: FAR }) => ({ personIds: ['张'], ...span, rows: [{ key: 'X1', ratio }], reason: '年报复核' });
  const size = async () => { const { body } = await b.s.call('/state', 'adm'), days = Object.keys(body.past); return [days.length, days[0], body.first]; };
  assert.deepEqual([await pd(), await size()], [[261, '2027-01-01', 0], [400, '2027-05-30', '2027-01-01']]);

  const { version } = await b.s.state('李');
  await b.s.done('past.real', real(80), 'dma');
  assert.deepEqual([await pd(), await pd({ old: '1' })], [[260.8, '2027-01-01', 0], [261, '2027-01-01', 0]], '存完马上变');
  assert.equal((await b.s.call(`/state?since=${version}`, '李')).body.past, undefined, '别人不用为早年的更正重取全量');
  assert.equal((await b.s.act('past.real', real(80), 'dma')).status, 422, '同样的不再算一次');
  // 照旧数填的，先看过别人刚存的
  assert.equal((await b.s.act('past.real', real(20), 'adm', version)).status, 409);
  assert.equal((await b.s.act('past.real', { ...real(20), personIds: ['李'], rows: [{ name: '临时支援', groupId: '甲', ratio: 20 }] }, 'adm', version, true)).status, 200, '不是同一个人的不拦');

  await b.s.restart();
  assert.deepEqual([await pd(), await size()], [[260.8, '2027-01-01', 0], [400, '2027-05-30', '2027-01-01']]);
  await b.s.done('past.real', real(30), 'dma');
  assert.deepEqual(await pd(), [260.3, '2027-01-01', 0]);
  await b.s.done('past.real', real(100), 'dma');
  assert.deepEqual([await pd(), (await b.s.call(`/report?${new URLSearchParams(year)}`, 'adm')).body.before], [[261, '2027-01-01', 0], undefined], '改回原值就不算更正过');

  // 5 月 27 日到 6 月 2 日共 5 个工作日，跨过手上最早的那天
  const over = { from: '2027-05-27', to: '2027-06-02' };
  await b.s.done('past.real', real(50, over), 'dma');
  assert.equal((await pd())[0], 258.5, '5 天每天少一半，不能只改一段');
  await b.s.done('past.plan', { what: '投入', personIds: ['张'], ...over, shares: [{ groupId: '甲', ratio: 60 }, { groupId: '乙', ratio: 40 }], reason: '当时约定登记有误' }, 'adm');
  const { body } = await b.s.call(`/report?${new URLSearchParams(over)}`, 'adm');
  assert.deepEqual(byGroup(b, body, 'cap'), { 甲: 8, 乙: 2 });
  assert.match(JSON.stringify((await b.s.act('past.real', real(50, { from: '2027-01-01', to: '2028-06-30' }), 'adm')).body), /一次最多更正一年/);

  // 网页：没取到以前不算、不让存；取到以后和服务端算的一样
  const { state, past: near, first } = await b.s.state('dma') as Json, need = needOf(real(70, over))!;
  const got = await b.s.call(`/past?${new URLSearchParams({ from: need.from, to: need.to, people: need.ids.join(',') })}`, 'dma');
  assert.deepEqual([Object.keys(got.body.past['2027-05-27'].people), (await b.s.call(`/past?from=${need.from}&to=${need.to}`, '李')).status], [['张'], 403]);
  const web = (more: Json) => within({ state, me: state.people.dma, past: near, first, logs: [], ...more } as unknown as Ctx, () => plan.preview('past.real', real(70, over))) as Json;
  const wait = web({ awaiting: () => '正在读取' }), seen = web({ older: got.body.past }), real_ = (await b.s.act('past.real', real(70, over), 'dma', undefined, true)).body;
  assert.deepEqual([wait.errors.map((e: Json) => e.text), wait.diffs], [['正在读取'], []]);
  assert.deepEqual([seen.sums, seen.diffs.length], [[{ name: '甲组', was: 2.5, now: 3.5 }], 1]);
  assert.deepEqual(Object.keys(real_.past), ['2027-05-27', '2027-05-28', '2027-05-31', '2027-06-01', '2027-06-02']);
});
