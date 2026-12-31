// 2.2.0 人力投入汇报：逐人逐日算完再汇总，计划、对外支援、可供部门、已记录投入四样分清，月季年和各种看法对得上。
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { test } from 'node:test';
import { sceneData } from '../src/demo/store.ts';
import { calcFresh } from '../src/plan/calc.ts';
import { dayOf, linesOf, MEASURES, pdOf, pivot, report, spanState, sums, valueOf, DIMS, type Report, type Sums } from '../src/plan/report.ts';
import type { FrozenDay, Group, Id, Other, Person, State, Task } from '../src/plan/types.ts';
import { createClock } from '../src/server/clock.ts';
import { demoStart } from '../src/server/start.ts';
import { board, type Board } from './support/keep.ts';
import { startServer, TODAY as D0 } from './support/server.ts';

type Json = Record<string, any>;
const base = sceneData('s0').state, D = '2027-03-08', END = '2027-04-02', NOW = '2027-04-06';
const person = (s: State, id: Id, groupId: Id | null, more: Partial<Person> = {}) => { s.people[id] = { id, name: `员工${id.replace(/\d/g, (n) => '零一二三四五六七八九'[+n])}`, roles: ['开发'], groupId, max: 100, leaves: [], active: true, ...more }; };
const group = (s: State, id: Id, more: Partial<Group> = {}) => { s.groups[id] = { id, name: `${id}组`, kind: '开发', mode: '名单', headcount: 0, leadId: null, ...more }; };
const other = (s: State, id: Id, more: Partial<Other>) => { s.others[id] = { id, name: `支援项目${id}`, personId: null, groupId: null, count: 1, ratio: 100, from: D, to: END, ...more }; };
const work = (s: State, id: Id, more: Partial<Task>) => {
  s.tasks[id] = {
    ...structuredClone(base.tasks.K102), id, name: `工作${id}`, componentId: null, after: [], serves: [], arNos: [], count: 1, ratio: 100, startOn: null, startedOn: null, leftFrom: null, state: '等开始', segs: [], plan: null, plans: [], ...more
  };
};
const scene = (more: (s: State) => void) => (s: State) => {
  Object.assign(s, { tasks: {}, others: {}, needs: {}, loans: {}, hands: {}, groups: {} });
  for (const k of Object.values(s.shifts)) k.full = [];
  for (const p of Object.values(s.people)) {
    Object.assign(p, { groupId: null, max: 0, leaves: [] });
    for (const k of ['joins', 'temps'] as const) delete p[k];
  }
  more(s);
};
const open = (t: Parameters<typeof board>[0], more: (s: State) => void, today = D) => board(t, { today, prepare: scene(more) });
const ask = async (b: Board, groups: string, more: Json = {}, who: Id = 'adm'): Promise<Report & { sum: Sums; before?: Sums; fixes: Json[] }> => {
  const { status, body } = await b.s.call(`/report?${new URLSearchParams({ from: D, to: END, ...groups ? { groups } : {}, ...more })}`, who);
  assert.equal(status, 200, JSON.stringify(body));
  const sum = sums(b.state, body);
  adds(sum);
  return { ...body, sum };
};
/** 逐项对得上：总产能 = 各种投入和安排 + 机动人力 + 余量 − 缺口 */
const adds = (x: Sums) => assert.equal(Math.round(x.cap), Math.round(x.done + x.plan + x.next + x.odd + x.hold + x.free - x.lack), JSON.stringify(x));
/** 人天：总产能、对外支援、可供部门 */
const three = ({ sum: { cap, out } }: { sum: Sums }) => [cap, out, cap - out].map(pdOf);
const later = async (b: Board, day = NOW) => {
  await b.to(day);
  await b.s.app.filled();
  await b.refresh();
};

test('Y01 S 100 人里 10 人对外 20 个工作日：2,000、200、1,800；请假、超出上限逐日算；中途换人按人去重', async (t) => {
  const b = await open(t, (s) => {
    for (const id of ['甲', '乙', '丙', '丁']) group(s, id);
    for (let i = 1; i <= 100; i++) {
      person(s, `a${i}`, '甲');
      if (i <= 10) other(s, `X${i}`, { personId: `a${i}`, groupId: '甲' });
    }
    // 张三 20 天里每天 60% 对外，请假 2 天；李四第一周 150%，后面 50%
    person(s, 'zhang', '乙', { leaves: [{ id: 'L1', from: '2027-03-11', to: '2027-03-12', why: '年假' }] });
    other(s, 'Y1', { personId: 'zhang', groupId: '乙', ratio: 60 });
    person(s, 'li', '丙');
    other(s, 'Y2', { personId: 'li', groupId: '丙', ratio: 100, to: '2027-03-12' });
    other(s, 'Y3', { personId: 'li', groupId: '丙', ratio: 50 });
    for (let i = 1; i <= 100; i++) person(s, `d${i}`, '丁', i <= 5 ? { leaveOn: '2027-03-19' } : {});
    for (let i = 101; i <= 105; i++) person(s, `d${i}`, '丁', { joinOn: '2027-03-22' });
  });
  const ahead = await ask(b, '甲');
  assert.deepEqual([three(ahead), pdOf(ahead.sum.done), pdOf(ahead.sum.next)], [[2000, 200, 1800], 0, 200], '还没到的日子只有安排，没有投入');
  await later(b);
  const all = await ask(b, '甲'), { any, end } = all.heads.all;
  assert.deepEqual([three(all), any, end, all.until, all.missing], [[2000, 200, 1800], 100, 100, END, 0]);
  assert.deepEqual([pdOf(all.sum.done), pdOf(all.sum.by.看板外支援), pdOf(all.sum.next)], [200, 200, 0]);

  assert.deepEqual(three(await ask(b, '乙')), [18, 10.8, 7.2], '请假那两天没有产能，也没有对外');
  const zhang = await ask(b, '乙');
  assert.deepEqual([pdOf(zhang.sum.done), pdOf(zhang.sum.plan), pdOf(zhang.sum.lack), pdOf(zhang.sum.clash)], [10.8, 1.2, 1.2, 0], '请假当天没有做，算没执行的安排');
  const li = (await ask(b, '丙')).sum;
  assert.deepEqual([li.free, li.lack, li.over].map(pdOf), [7.5, 2.5, 2.5], '余量和缺口分开合计，不能抵成 5');
  const ding = await ask(b, '丁');
  assert.deepEqual([ding.heads.all.any, ding.heads.all.end, ding.heads['m:2027-03'].any, ding.heads['m:2027-04'].any], [105, 100, 105, 100], '期间按人去重，期末另写');

  // 换哪种看法，加起来都是同一个总数；分两个月取，和一次取对得上
  const whole = await ask(b, ''), half = await Promise.all([ask(b, '', { to: '2027-03-31' }), ask(b, '', { from: '2027-04-01' })]);
  for (const dim of DIMS) assert.equal(pivot(b.state, whole, dim).reduce((n, { sum }) => n + sum.done, 0), whole.sum.done, dim);
  for (const key of ['cap', 'out', 'done', 'free', 'lack', 'over', 'plan'] as const) assert.equal(half[0].sum[key] + half[1].sum[key], whole.sum[key], key);

  // 导出的和页面同一批数：范围、截至日、单位写在第一张，各表的合计对得上
  const book = async (who: Id, query: string) => {
    const got = await fetch(`${b.s.origin}/api/v2/report/export?${query}`, { headers: b.s.headers(who) }), file = new ExcelJS.Workbook();
    assert.equal(got.status, 200);
    await file.xlsx.load(await got.arrayBuffer());
    return file;
  };
  const file = await book('adm', `from=${D}&to=${END}`), about = new Map(file.getWorksheet('说明')!.getSheetValues().filter(Array.isArray).map((row) => [row[1], row[2]] as [unknown, unknown]));
  assert.deepEqual([about.get('统计范围'), about.get('已记录投入'), about.get('历史更正')], ['整个部门', pdOf(whole.sum.done), '无']);
  for (const dim of DIMS) {
    const last = file.getWorksheet(dim)!.lastRow!;
    assert.deepEqual([last.getCell(1).value, last.getCell(2).value], ['合计', pdOf(whole.sum.done)], dim);
  }
  assert.equal(file.getWorksheet('明细')!.rowCount, whole.facts.length + 1);
  assert.equal((await book('a1', `from=${D}&to=${END}`)).getWorksheet('按人员'), undefined, '看不到明细的不给按人员的表');

  // 看不到明细的人，只有汇总和他自己的
  const low = await ask(b, '', {}, 'a1');
  assert.deepEqual([...new Set([...low.facts.map((f) => f[1]), ...low.caps.map((c) => c[2])])].sort(), ['a1', null].sort());
  for (const key of ['cap', 'out', 'done', 'free', 'over'] as const) assert.equal(low.sum[key], whole.sum[key], key);
  assert.equal((await b.s.call(`/report?from=${END}&to=${D}`, 'adm')).status, 422);
  assert.equal((await b.s.call(`/report?from=${D}&to=${END}&groups=__proto__`, 'adm')).status, 400);
});

test('Y02 T 晚两天开工：已记录 5 人天、计划未执行 2 人天；两人投入不同的 10 人天，合计还是 10；按人数的组只算一次', async (t) => {
  const b = await open(t, (s) => {
    for (const id of ['戊', '己', '庚']) group(s, id);
    group(s, '辛', { mode: '人数', headcount: 3 });
    person(s, 'e1', '戊');
    work(s, 'K1', { groupId: '戊', people: ['e1'], ownerId: 'e1', pd: 5, left: 5, startOn: D });
    person(s, 'f1', '己');
    person(s, 'f2', '己');
    work(s, 'K2', { groupId: '己', people: ['f1', 'f2'], ownerId: 'f1', count: 2, ratios: { f1: 60 }, pd: 10, left: 10, startOn: D });
    // 己组有一份没落实到人的机动人力，庚组有一条没人的任务
    other(s, 'R1', { kind: '预留', groupId: '己', count: 1, ratio: 50 });
    work(s, 'K3', { groupId: '庚', people: [], ownerId: null, count: 1, pd: 5, left: 5, startOn: D });
    person(s, 'g1', '庚');
    person(s, 'h1', '辛');
    other(s, 'Z1', { personId: 'h1', groupId: '辛', ratio: 100, to: '2027-03-12' });
    work(s, 'K4', { groupId: '辛', people: [], ownerId: null, count: 2, pd: 10, left: 10, startOn: D });
  });
  await b.go('adm', 'task.start', { taskId: 'K2' });
  await b.go('adm', 'task.start', { taskId: 'K4' });
  await b.to('2027-03-09');
  await b.to('2027-03-10');
  await b.go('adm', 'task.start', { taskId: 'K1' });
  await b.to('2027-03-16');
  await b.go('adm', 'task.finish', { taskId: 'K1', on: '2027-03-16' });
  await later(b);
  const wu = await ask(b, '戊');
  assert.deepEqual([wu.sum.done, wu.sum.plan].map(pdOf), [5, 2]);
  assert.equal(pdOf(wu.sum.told), 5, '确认完成以前的投入，算核实过');
  const ji = (await ask(b, '己')).sum;
  assert.deepEqual([pdOf(ji.done), pdOf(ji.plan)], [10, 0], '末日只算还差的那点；机动人力不是投入，也不是没执行的安排');
  const geng = (await ask(b, '庚')).sum;
  assert.equal(pdOf(geng.done), 0, '没人做的不算投入');
  assert.ok(geng.plan > 0);
  const xin = await ask(b, '辛');
  assert.deepEqual([three(xin), pdOf(xin.sum.done), pdOf(xin.sum.group), xin.heads.all.hand, xin.heads.all.any], [[60, 5, 55], 15, 15, 3, 1], '手填 3 人算产能，名单里的人只进在职人数');
});

test('Y03 借入借出不重复：名单组借给人数组，部门总量不变；转交以后，以前的仍算原来的组', async (t) => {
  const b = await open(t, (s) => {
    group(s, '甲');
    group(s, '乙', { mode: '人数', headcount: 2 });
    group(s, '丙');
    person(s, 'a1', '甲', { temps: [{ id: 'T1', groupId: '乙', ratio: 60, from: D, to: END, outs: [{ groupId: '甲', ratio: 60 }], why: '', by: null, on: D }] as unknown as Person['temps'] });
    person(s, 'a2', '甲');
    person(s, 'c1', '丙');
    work(s, 'K1', { groupId: '甲', people: ['a2'], ownerId: 'a2', pd: 20, left: 20, startOn: D });
  });
  await b.go('adm', 'task.start', { taskId: 'K1' });
  await b.to('2027-03-15');
  const all = await ask(b, ''), by = Object.fromEntries(pivot(b.state, all, '按组').map(({ id, sum }) => [id, pdOf(sum.cap)]));
  assert.equal(pdOf(all.sum.cap), 100, '名单 3 人加手填 2 人，20 天');
  assert.deepEqual([by.甲, by.乙, by.丙], [28, 52, 20]);
  b.state.tasks.K1.groupId = '丙';
  const moved = await b.s.act('hand.add', b.fill('adm', 'hand.add', { taskIds: ['K1'] }, (v) => ({ ...v, toId: '丙', direct: true, on: '2027-03-15', reason: '调整分工' })), 'adm');
  assert.equal(moved.status, 200, JSON.stringify(moved.body.error));
  await later(b);
  const done = Object.fromEntries(pivot(b.state, await ask(b, ''), '按组').map(({ id, sum }) => [id, pdOf(sum.done)]));
  assert.equal(done.甲, 5, '3 月 8～12 日是甲组做的');
});

test('Y04 旧版冻结的日子：后台按当天的数据补上归属，占用和产能一个数不改；对不上的写明没有明细', async (t) => {
  const b = await open(t, (s) => {
    group(s, '甲');
    group(s, '乙', { mode: '人数', headcount: 2 });
    person(s, 'a1', '甲');
    work(s, 'K1', { groupId: '甲', people: ['a1'], ownerId: 'a1', pd: 20, left: 20, startOn: D });
    work(s, 'K2', { groupId: '乙', people: [], ownerId: null, count: 2, pd: 10, left: 10, startOn: D });
  });
  await b.go('adm', 'task.start', { taskId: 'K1' });
  await b.go('adm', 'task.start', { taskId: 'K2' });
  await b.to('2027-03-10');
  await b.s.app.filled();
  await b.refresh();
  const now = structuredClone(await b.s.store.listFrozen('')) as unknown as { date: string; data: FrozenDay }[], whole = await ask(b, '');
  // 换回 2.1.0 的写法；其中一天乙组的总数和重放出来的不一样
  const old = now.map(({ date, data }) => [date, {
    v: 2,
    people: Object.fromEntries(Object.entries(data.people).map(([id, { used, cap, leave, items }]) => [id, { used, cap, leave, items: items.map((i) => i.slice(0, 2)) }])),
    groups: Object.fromEntries(Object.entries(data.groups).map(([id, { used, cap }]) => [id, { used: id === '乙' && date === '2027-03-09' ? used + 30 : used, cap }]))
  }] as const);
  const fills = async () => (await b.s.store.listEntries()).filter(({ payload }) => (payload as Json).type === 'day.fill').length, had = await fills();
  await b.s.stop();
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(b.s.path);
  for (const [date, data] of old) db.prepare('UPDATE frozen SET data = ? WHERE date = ?').run(JSON.stringify(data), date);
  db.close();
  await b.s.start();
  await b.refresh();
  await b.s.app.filled();
  await b.refresh();
  const kept = await b.s.store.listFrozen('') as { date: string; data: FrozenDay }[], after = await ask(b, '');
  assert.deepEqual(kept.find(({ date }) => date === D)!.data, now.find(({ date }) => date === D)!.data);
  for (const [i, [, was]] of old.entries()) for (const part of ['people', 'groups'] as const) for (const [id, row] of Object.entries(was[part])) assert.deepEqual([kept[i].data[part][id].used, kept[i].data[part][id].cap], [row.used, row.cap]);
  assert.deepEqual([after.sum.done, after.sum.odd].map(pdOf), [pdOf(whole.sum.done) - 2, 2.3], '那天乙组的 2.3 人天单列');
  assert.equal(after.sum.cap, whole.sum.cap);
  assert.equal(await fills(), had + 1);
  await b.s.restart();
  await b.refresh();
  await b.s.app.filled();
  assert.equal(await fills(), had + 1, '补过的不再补');
});

/** 不经服务，直接拿一份数据算这一周。today 是周一的，都还是预计 */
const week = (more: (s: State) => void) => {
  const s = structuredClone(base);
  s.today = D;
  for (const id of Object.keys(s.people)) delete s.people[id];
  scene(more)(s);
  const c = calcFresh(s), all = (today: string) => sums(s, report({ s, today, from: D, to: '2027-03-12', days: c.cal.range(D, '2027-03-12').map((date) => ({ date, day: dayOf(c, s, date) })), sees: () => true, told: new Map(), first: D }));
  const ahead = all(D), past = all(NOW);
  adds(ahead);
  adds(past);
  return { c, ahead, past };
};
const wait = (s: State, id: Id, groupId: Id, count: number, ratio = 100) => work(s, id, { groupId, people: [], ownerId: null, count, ratio, pd: count * ratio / 20, left: count * ratio / 20, startOn: D });

test('Y05 R16 几个组共用一个人：缺不缺人和所属组的先后无关，和团队页的核对一致；真缺的不拿别人的闲人盖过去', () => {
  const run = (flip: boolean, c = 20, more = 0) => week((s) => {
    for (const id of ['甲', '乙', '丙']) group(s, id);
    const joins = [{ groupId: '甲', ratio: 40 }, { groupId: '乙', ratio: 30 }, { groupId: '丙', ratio: 30 }];
    person(s, 'k', null, { joins: flip ? joins.reverse() : joins });
    person(s, 'a', '甲');
    person(s, 'b', '甲');
    work(s, 'K1', { groupId: '甲', people: ['k'], ownerId: 'k', ratio: 70, pd: 3.5, left: 3.5, startOn: D });
    wait(s, 'K2', '乙', 1, c);
    if (more) wait(s, 'K3', '丙', 1, more);
  });
  for (const flip of [false, true]) {
    const one = run(flip), two = run(flip, 30, 30);
    for (const x of [one.ahead, one.past]) assert.deepEqual([x.cap, x.free, x.lack].map(pdOf), [15, 10.5, 0]);
    assert.deepEqual([one.c.fit(D).lack, two.c.fit(D).lack], [0, 30]);
    assert.deepEqual([two.ahead.free, two.ahead.lack].map(pdOf), [10, 1.5], '乙、丙各要 30%，他只剩 30%');
  }
});

test('Y06 R17 答应借出还没点名：预计的余量和团队页一致，点名前后部门总数不变；借出组自己不够的不算数；过了的日子不补', () => {
  const run = (own: number, stage: number) => week((s) => {
    group(s, '甲');
    group(s, '乙');
    for (let i = 1; i <= own; i++) person(s, `a${i}`, '甲');
    person(s, 'b', '乙');
    s.loans = { L: { id: 'L', fromId: '甲', groupId: '乙', from: D, to: '2027-03-12', count: 3, ratio: 100, on: D, by: null } } as unknown as State['loans'];
    wait(s, 'K1', '甲', own === 4 ? 1 : 2);
    wait(s, 'K2', '乙', 2);
    if (stage > 0) for (const id of ['a1', 'a2']) s.people[id].temps = [{ id: `T${id}`, groupId: '乙', from: D, to: '2027-03-12', ratio: 100, outs: [{ groupId: '甲', ratio: 100 }], loanId: 'L', why: '', on: D, by: null }] as unknown as Person['temps'];
    if (stage > 1) s.tasks.K2.people = ['a1', 'a2'];
  });
  for (const stage of [0, 1, 2]) {
    const { c, ahead } = run(4, stage), left = (g: Id) => c.gday(g, D).cap - c.gday(g, D).used;
    assert.deepEqual([ahead.cap, ahead.free, ahead.lack, ahead.due].map(pdOf), [25, 10, 0, 0]);
    assert.deepEqual([left('甲'), left('乙')], [0, 200]);
  }
  const short = run(2, 0);
  assert.deepEqual([short.ahead.cap, short.ahead.free, short.ahead.lack].map(pdOf), [15, 0, 5], '3 个人要做 4 个人的事，借不借都缺 1 个');
  assert.deepEqual([run(4, 0).past.free, run(4, 0).past.lack].map(pdOf), [15, 5], '过了没点名就是没借成：甲空着 3 个，乙缺 1 个');
});

// R18：体验数据带着起点以前的样例记录，停机补记从那时的周末开始补，没有数据可取，整次都没补上
test('Y07 体验数据停机一个月再启动：起点以后逐日补齐，起点以前的样例不动，重启也一样', async (t) => {
  let day: string = D0;
  const clock = { today: () => day, now: () => createClock(day).now() }, s = await startServer(t, { data: 'empty' });
  await s.store.reset(await demoStart(clock));
  s.app.worlds.forget();
  const look = async () => {
    await s.state('adm');
    await s.app.filled();
    const { body } = await s.call('/state', 'adm'), days = Object.keys(body.past);
    const { status, body: { missing } } = await s.call('/report?from=2027-03-08&to=2027-04-02', 'adm');
    return [days.filter((d) => d < D0).length, days.filter((d) => d >= D0).length, status, missing, body.filling];
  };
  const [seed] = await look();
  assert.ok(Number(seed) > 40);
  day = '2027-04-06';
  s.setDay(day);
  assert.deepEqual(await look(), [seed, 33, 200, 0, undefined]);
  await s.restart();
  assert.deepEqual(await look(), [seed, 33, 200, 0, undefined]);
  assert.deepEqual(s.records.filter(({ event }) => event === 'daily-error'), []);
});

test('Y08 R24 哪些是记录、哪些是预计，按起止日、当日和有没有记录一起判断；没有记录的不当成 0，真是 0 的留 0', () => {
  const s = structuredClone(base);
  s.today = D;
  for (const id of Object.keys(s.people)) delete s.people[id];
  scene((x) => { group(x, '甲'); person(x, 'a', '甲'); person(x, 'b', '甲'); other(x, 'X1', { personId: 'a', groupId: '甲', from: '2027-03-10' }); })(s);
  const c = calcFresh(s), [done, cap] = ['done', 'cap'].map((key) => MEASURES.find((m) => m.key === key)!);
  /** 今天是 2027-03-10（周三）。lost：哪几天没有记录 */
  const see = (from: string, to: string, lost: (date: string) => boolean = () => false, today = '2027-03-10') => {
    const days = c.cal.range(from, to).map((date) => ({ date, day: date < today && lost(date) ? undefined : dayOf(c, s, date) }));
    const r = report({ s, today, from, to, days, sees: () => true, told: new Map(), first: null }), all = sums(s, r);
    return { r, says: spanState(r), nums: [done, cap].map((m) => valueOf(m, all, r.cover.all)), heads: r.heads.all, missing: r.missing };
  };
  const rows: [string, ReturnType<typeof see>, string, (number | null)[], number][] = [
    ['未来', see('2027-03-15', '2027-03-19'), '期间尚未开始，均为预计', [0, 10], 0],
    ['从今天起', see('2027-03-10', '2027-03-12'), '2027-03-10 起为预计', [0, 6], 0],
    ['过去完整，末两天是周末，投入真是 0', see('2027-03-01', '2027-03-07'), '数据截至 2027-03-05', [0, 10], 0],
    ['过去完整，今天是下周一', see('2027-03-01', '2027-03-14', undefined, '2027-03-15'), '数据截至 2027-03-12', [3, 20], 0],
    ['过去整段没有', see('2027-03-01', '2027-03-07', () => true), '当期无可核实的人力记录', [null, null], 5],
    ['过去开头没有', see('2027-03-01', '2027-03-07', (d) => d < '2027-03-04'), '数据截至 2027-03-05', [0, 4], 3],
    ['过去末尾没有', see('2027-03-01', '2027-03-07', (d) => d > '2027-03-02'), '数据截至 2027-03-02', [0, 4], 3],
    ['跨今天，记录齐', see('2027-03-08', '2027-03-12'), '数据截至 2027-03-09，2027-03-10 起为预计', [0, 10], 0],
    ['跨今天，过去没有', see('2027-03-08', '2027-03-12', () => true), '2027-03-10 以前无人力记录，当日起为预计', [null, 6], 2],
    ['跨今天，昨天没有', see('2027-03-08', '2027-03-12', (d) => d === '2027-03-09'), '数据截至 2027-03-08，2027-03-10 起为预计', [0, 8], 1],
    ['只有周末', see('2027-03-06', '2027-03-07'), '期间没有工作日', [0, 0], 0],
  ];
  for (const [name, x, says, nums, missing] of rows) assert.deepEqual([x.says, x.nums, x.missing], [says, nums, missing], name);
  assert.deepEqual([rows[6][1].heads.any, rows[6][1].heads.end], [2, 2], '末尾没有记录的，期末人数取最后有记录的一天，不是 0');

  // 跨月：2 月整月没有，3 月有。按月看 2 月也在，写没有，不悄悄少一行
  const both = see('2027-02-01', '2027-03-31', (d) => d < '2027-03-01').r, months = linesOf(s, both, '按月');
  assert.deepEqual(months.map((x) => [x.id, valueOf(done, x.sum, x.cover), valueOf(cap, x.sum, x.cover) !== null]), [['2027-02', null, false], ['2027-03', 0, true]]);
});

test('Y08 R24 没有历史的库看以前的月份：接口、导出的说明和各表都写无记录，照样能下载；补齐以后只写截至', async (t) => {
  const b = await open(t, (s) => { group(s, '甲'); person(s, 'a', '甲'); other(s, 'X1', { personId: 'a', groupId: '甲' }); });
  const book = async (from: string, to: string) => {
    const got = await fetch(`${b.s.origin}/api/v2/report/export?from=${from}&to=${to}`, { headers: b.s.headers('adm') });
    assert.equal(got.status, 200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await got.arrayBuffer());
    const grid = (name: string) => book.getWorksheet(name)!.getSheetValues().filter(Boolean).map((row) => (row as unknown[]).slice(1));
    return { grid, note: Object.fromEntries(grid('说明').map(([k, v]) => [k, v])) as Json };
  };
  const { body: page } = await b.s.call('/report?from=2027-02-01&to=2027-02-28', 'adm');
  assert.deepEqual([page.until, page.cover.all], [null, { past: 15, kept: 0, ahead: 0 }]);
  const none = await book('2027-02-01', '2027-02-28');
  assert.equal(none.note.数据截至, '当期无可核实的人力记录');
  assert.match(none.note.没有记录的工作日, /^15 天，期间已过 15 个工作日。看板尚未产生历史记录$/);
  for (const name of ['在职人数', '待核实投入', ...MEASURES.map((m) => m.label), '投入·看板外支援']) assert.equal(none.note[name], '无记录', name);
  for (const dim of DIMS) for (const row of none.grid(dim).slice(1)) assert.deepEqual(row.slice(1).filter((x) => x === 0), [], dim);
  assert.deepEqual(none.grid('明细')[1], ['当期无可核实的人力记录']);

  const now = await book('2027-03-01', '2027-03-31');
  assert.equal(now.note.数据截至, `${D} 以前无人力记录，当日起为预计`);
  assert.deepEqual([now.note.已记录投入, now.note.计划未执行, now.note.预计投入 > 0, now.note.总产能 > 0], ['无记录', '无记录', true, true]);
  assert.match(now.note.在职人数, /不含没有记录的工作日$/);
  assert.equal((await book('2027-04-01', '2027-04-30')).note.数据截至, '期间尚未开始，均为预计');

  await later(b, '2027-04-05');
  const half = await book('2027-03-01', '2027-03-31'), whole = await book('2027-04-01', '2027-04-04');
  assert.deepEqual([half.note.数据截至, half.note.已记录投入], ['2027-03-31', 18]);
  assert.match(half.note.没有记录的工作日, /^5 天，期间已过 23 个工作日。最早的记录为 2027-03-08$/);
  assert.deepEqual(half.grid('按月').map((row) => [row[0], row.at(-1)]), [['月', '没有记录的工作日'], ['2027 年 3 月', 5], ['合计（不含没有记录的工作日）', 5]]);
  assert.deepEqual([whole.note.数据截至, whole.note.没有记录的工作日, whole.note.计划未执行], ['2027-04-02', '无', 0], '末尾是周末的，不写之后为预计；有记录的 0 留 0');
});
