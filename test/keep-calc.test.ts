// 1.2.0 的日历、估算和改剩余的用例，换成 2.0.0 的操作再守一遍。写死的数来自说明书第 13 章。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act } from '../src/plan/act.ts';
import { calc } from '../src/plan/calc.ts';
import { within, type Ctx } from '../src/plan/ctx.ts';
import type { Day, Id, State } from '../src/plan/types.ts';
import { board, d1, type Board } from './support/keep.ts';
import { calendar } from './support/server.ts';

const span = (b: Board, id: Id) => { const { start, end } = b.c.task[id]; return [start, end]; };
const told = (one: { notices: Record<string, unknown>[] }) => one.notices.map(({ to }) => to).toSorted();

test('C-01 内置日历的工作日数对：春节不上班，调休的周末上班', async (t) => {
  const { cal } = (await board(t)).c;
  assert.deepEqual([cal.count('2026-12-01', '2027-12-31'), cal.count('2027-01-01', '2027-12-31')], [271, 248]);
  assert.deepEqual(['2027-01-31', '2027-02-14', '2027-05-08', '2027-09-26', '2027-10-09'].filter((day) => !cal.isWork(day)), []);
  assert.deepEqual(cal.range('2027-02-05', '2027-02-13'), []);
});

test('C-02 每月 25 日发布、遇到不上班就提前：新建火车一次推出 12 班，日子和 1.2.0 的日历一样', async (t) => {
  const b = await d1(t, '2026-12-15');
  await b.go('姓名:开发经理甲', 'train.add', {}, { name: '新车', cycle: { kind: '每月', day: 25 }, firstNo: '27.01', firstOn: '2027-01-25', count: 12 });
  const train = Object.values(b.state.trains).find(({ name }) => name === '新车')!;
  const dates = b.c.shiftsOf(train.id).map((shift) => b.c.dates(shift));
  assert.deepEqual(dates.map(({ release }) => Number(release.slice(8))), [25, 25, 25, 23, 25, 25, 23, 25, 24, 25, 25, 24]);
  assert.deepEqual(dates.map(({ release }) => Number(release.slice(5, 7))), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test('C-09 不发车的班次，算预计时跳过；恢复发车以后回来', async (t) => {
  const b = await board(t), at = () => b.c.target.T3.forecast;
  assert.equal(at(), 'am-9.4');
  await b.go('dm', 'plan.set', {}, { items: [{ targetId: 'T32', shiftId: 'am-9.5' }], reason: '先让出来' });
  await b.go('dm', 'shift.off', { shiftId: 'am-9.4' }, { reason: '这一班不发' });
  assert.equal(at(), 'am-9.5');
  await b.go('dm', 'shift.off', { shiftId: 'am-9.4' }, { reason: '照常发' });
  assert.equal(at(), 'am-9.4');
});

test('班次不能排到工作日历以外：说清日历到哪天', async (t) => {
  const b = await board(t);
  await b.no(/日历.*2027 年 12 月 31 日/, 'dm', 'shift.add', { trainId: 'am' }, { release: '2028-03-01', reason: '提前排' });
});

test('K-11 K-12 没分配的几条按顺序估：先排的占住人手，后面的往后；前面的取消了，后面的提前', async (t) => {
  const b = await board(t), names = ['第一段', '第二段', '第三段'];
  // 接入组 3 人，归档任务已经占了 1 人的量，只够两条同时做
  for (const scope of names) {
    await b.go('dm', 'work.split', { demandId: 'D14' }, ({ rows }: { rows: object[] }) => ({ rows: [...rows, { ...rows[0], id: null, name: `归档${scope}`, scope, pd: 3 }] }));
  }
  const [one, two, three] = names.map((scope) => Object.values(b.state.tasks).find(({ name }) => name === `归档${scope}`)!.id);
  assert.deepEqual([one, two, three].map((id) => span(b, id!)), [['2027-03-04', '2027-03-08'], ['2027-03-04', '2027-03-08'], ['2027-03-09', '2027-03-11']]);
  await b.go('dlc', 'task.cancel', { taskId: one }, { reason: '先不做' });
  assert.deepEqual([two, three].map((id) => span(b, id!)), [['2027-03-04', '2027-03-08'], ['2027-03-04', '2027-03-08']]);
});

test('X-01 开发剩余改大：测试顺推、预计换到下一班、测试组哪天超出都写出来，提出人、火车管理人、测试组长各收到一条', async (t) => {
  const b = await d1(t, '2027-03-05'), [dev, check] = ['SW-0003-1', 'SW-0003-2'];
  assert.deepEqual([span(b, dev), span(b, check), b.c.target['G-SW-0003'].forecast], [['2027-02-22', '2027-03-05'], ['2027-03-08', '2027-03-10'], '27.03']);
  const saved = await b.go('姓名:开发 5', 'task.left', { taskId: dev }, { left: 4, reason: '接口联调问题' });
  assert.deepEqual([span(b, dev)[1], span(b, check), b.c.target['G-SW-0003'].forecast], ['2027-03-11', ['2027-03-12', '2027-03-16'], '27.04']);
  assert.equal(b.c.gday('P-002', '2027-03-16').over, 100);
  assert.match(saved.changes.join('；'), /测试：3 月 16 日投入 3 人 → 4 人，约缺 1 人/);
  assert.match(saved.changes.join('；'), /预计 27\.03 → 27\.04/);
  assert.deepEqual(told(saved), ['姓名:产品甲', '姓名:开发经理甲', '姓名:开发经理乙', '姓名:测试组长甲'].toSorted());
});

test('X-10 剩余填 0：今天照占，测试从下一个工作日接上，预计不变，谁也不通知', async (t) => {
  const b = await d1(t, '2027-03-05');
  const free = () => b.c.cal.range('2027-03-05', '2027-04-23').map((on: Day) => ['P-001', 'P-002'].map((group) => b.c.gday(group, on).used)), before = free();
  const saved = await b.go('姓名:开发 5', 'task.left', { taskId: 'SW-0003-1' }, { left: 0 });
  assert.equal(b.used('姓名:开发 5', '2027-03-05'), 100);
  assert.deepEqual([span(b, 'SW-0003-2'), b.c.target['G-SW-0003'].forecast], [['2027-03-08', '2027-03-10'], '27.03']);
  assert.deepEqual([free(), told(saved)], [before, []]);
});

test('H-44 还没开始的任务不能改剩余，写清什么时候才能改', async (t) => {
  const b = await board(t);
  await b.no(/开始后才能更新/, 't2', 'task.left', { taskId: 'K302' }, { left: 1 });
});

test('H-40 调组有空档：两边都不算的那几天写清楚；进组日空着，今天起算', async (t) => {
  const days = ['2027-03-04', '2027-03-05', '2027-03-08'], caps = (b: Board) => days.map((on) => [b.c.gday('gsv', on).cap, b.c.gday('gcl', on).cap]);
  const b = await board(t), [[from, to]] = caps(b), payload = { personId: 'dev10' };
  const gap = await b.preview('dm', 'person.edit', payload, { groupId: 'gcl', joinOn: '2027-03-08' });
  assert.match(JSON.stringify(gap), /今日起不再计入云服务组/);
  assert.match(JSON.stringify(gap), /3 月 8 日起计入客户端组，在此之前不计入任何组/);
  await b.go('dm', 'person.edit', payload, { groupId: 'gcl', joinOn: '2027-03-08' });
  assert.deepEqual(caps(b), [[from - 100, to], [from - 100, to], [from - 100, to + 100]]);
  const other = await board(t);
  await other.go('dm', 'person.edit', payload, { groupId: 'gcl' });
  assert.deepEqual(caps(other), days.map(() => [from - 100, to + 100]));
});

test('H-47 H-46 一个人又是提出人又是组长：改发布日牵出日期变了、班次变了、有人超出，只收一条，三件都在，点开到这一班', async (t) => {
  const b = await board(t, { prepare: (state) => { for (const demand of Object.values(state.demands)) demand.by = 'tl'; } }), shiftId = 'im-9.2';
  await b.go('tl', 'full.set', { shiftId }, { rows: [{ groupId: 'gta', kind: '全量测试', pd: 3, people: [{ id: 't3', ratio: 100 }] }] });
  const saved = await b.go('dm', 'shift.edit', { shiftId }, { release: '2027-04-02', reason: '提前发' });
  assert.equal(told(saved).filter((who) => who === 'tl').length, 1);
  const [{ lines, link }] = (await b.s.call('/notices', 'tl')).body.notices;
  assert.deepEqual([lines.length, link], [3, { kind: 'shift', id: shiftId }]);
  for (const word of [/3 月 23 日封版、4 月 2 日发布/, /多端同步 · iOS 主线，9\.2 → 9\.3/, /测试 3：3 月 25～26 日.*超出上限 100/]) assert.equal(lines.filter((line: string) => word.test(line)).length, 1, `${word}`);
  assert.equal(lines.join().split('多端同步').length, 2, '同一条需求只提一次');
});

test('C-08 设为不发车，全量测试和修复不再占人；恢复以后照旧占', async (t) => {
  const b = await board(t), shiftId = 'am-9.4', { testFrom, fixFrom } = b.c.dates(b.state.shifts[shiftId]);
  await b.go('tl', 'full.set', { shiftId }, { rows: [{ groupId: 'gta', kind: '全量测试', pd: 9, people: [] }, { groupId: 'gcl', kind: '开发修复', pd: 4, people: [] }] });
  await b.go('dm', 'plan.set', {}, { items: [{ targetId: 'T32', shiftId: 'am-9.5' }], reason: '先让出来' });
  const used = () => [b.c.gday('gta', testFrom!).used, b.c.gday('gcl', fixFrom!).used], on = used();
  assert.ok(on.every((value) => value > 0), on.join());
  await b.go('dm', 'shift.off', { shiftId }, { reason: '这一班不发' });
  assert.deepEqual(used(), [0, 0]);
  await b.go('dm', 'shift.off', { shiftId }, { reason: '照常发' });
  assert.deepEqual(used(), on);
});

test('发布日没填、排到日历以外不能存；指定休息日发布的可以存', async (t) => {
  const b = await board(t), edit = (release: string, why: RegExp) => b.no(why, 'dm', 'shift.edit', { shiftId: 'am-9.5' }, { release, reason: '改期' });
  await edit('', /请选择发布日/);
  await edit('2028-03-10', /工作日历到 2027 年 12 月 31 日为止/);
  await b.go('dm', 'shift.edit', { shiftId: 'am-9.5' }, { release: '2027-05-09', reason: '改期' });
  assert.equal(b.c.shift['am-9.5'].release, '2027-05-09');
});

test('K-01 看到封版为止的 8 天：产能、已占、空余和 1.2.0 一样，占在哪几件事上写得出，没排事的人看得出来', async (t) => {
  const b = await d1(t), group = b.see('姓名:开发组长甲', (q) => q.group('P-001'));
  const days = group.bars.filter(({ date, work }: { date: Day; work: boolean }) => work && date <= '2027-03-15');
  const sum = (key: string) => days.reduce((total: number, day: Record<string, number>) => total + day[key], 0) / 100;
  assert.deepEqual([days.length, sum('cap'), sum('used')], [8, 64, 37]);
  const by: Record<string, number> = {};
  for (const { demand, ratio } of days.flatMap(({ items }: { items: object[] }) => items)) by[demand] = (by[demand] ?? 0) + ratio / 100;
  assert.deepEqual(by, { '需求 B': 5, '大需求 A': 24, '年度专项': 8 });
  assert.deepEqual(group.people.filter(({ text }: { text: string }) => text === '未安排工作').map(({ name }: { name: string }) => name), ['开发 6', '开发 7', '开发 8']);
});

test('C-17 确认发布安排只记谁确认的：日期、占用都不变，谁也不通知', async (t) => {
  const b = await board(t), seen = () => structuredClone([b.state.shifts, b.c.cal.range('2027-03-04', '2027-06-30').map((on) => b.c.gday('gta', on).used)]), before = seen();
  await b.no(/管理人|4 级/, 'tm', 'train.confirm', { trainId: 'am' }, {}, 403);
  const saved = await b.go('dm', 'train.confirm', { trainId: 'am' });
  assert.deepEqual([seen(), told(saved)], [before, []]);
});

test('没分配的测试只用测试组空着的人手：全量测试占满的三天跳过去，按它估的班次跟着往后', async (t) => {
  const b = await d1(t);
  // 27.03 的全量测试 3 月 16～18 日把测试组 3 人占满，15 日封版
  const add = (pd: number) => b.go('姓名:SE 组长甲', 'work.split', { demandId: 'SW-0003' }, ({ rows }: { rows: Record<string, unknown>[] }) =>
    ({ rows: [...rows.slice(0, 3), { ...rows[1], id: null, name: `补测 ${pd}`, scope: `补测 ${pd}`, pd }] }));
  await add(6);
  const only = () => Object.values(b.state.tasks).find(({ name }) => name.startsWith('补测'))!.id;
  assert.deepEqual([span(b, only()), b.c.target['G-SW-0003'].guess], [['2027-03-08', '2027-03-15'], '27.03']);
  await b.go('姓名:测试组长甲', 'task.cancel', { taskId: only() }, { reason: '重新估' });
  await add(7);
  const next = Object.values(b.state.tasks).find(({ name }) => name.startsWith('补测 7'))!.id;
  assert.deepEqual([span(b, next), b.c.target['G-SW-0003'].guess], [['2027-03-08', '2027-03-19'], '27.04']);
});

test('X-06 今天点完成，今天照占；补填上一个工作日完成，今天就空出来', async (t) => {
  for (const [on, today] of [['2027-03-08', 50], ['2027-03-05', 0]] as const) {
    const b = await board(t);
    await b.to('2027-03-08');
    await b.go('dev2', 'task.finish', { taskId: 'K1001' }, { on });
    assert.deepEqual([b.used('dev2', '2027-03-05'), b.used('dev2', '2027-03-08'), b.used('dev2', '2027-03-09')], [50, today, 0], on);
  }
});

test('H-43 更新剩余先填好按计划该剩的数，跨周末只减工作日；照着存，日子不变，谁也不通知', async (t) => {
  const b = await board(t), before = span(b, 'K105');
  await b.to('2027-03-08');
  assert.equal(b.form('dev3', 'task.left', { taskId: 'K105' }).vals.left, 2.4);
  const saved = await b.go('dev3', 'task.left', { taskId: 'K105' });
  assert.deepEqual([b.state.tasks.K105.left, span(b, 'K105')[1], saved.changes, told(saved)], [2.4, before[1], [], []]);
});

test('C-24 调整班次没有影响到谁，也写一句，不留空', async (t) => {
  const b = await board(t), { receipt, needReason } = await b.preview('dm', 'shift.edit', { shiftId: 'am-9.5' }, { testDays: 4, reason: '多测一天' });
  assert.deepEqual([receipt.changes[0], receipt.impact.line, needReason ?? ''], ['全量测试天数 3 → 4', '交付目标的预计班次不变，人力充足', '']);
});

test('C-25 日历快到头只提醒一次：重启不重发；换上更长的日历以后不再提', async (t) => {
  const b = await board(t), last = b.state.calendar.range.to, day = (off: number) => new Date(Date.parse(last) - off * 864e5).toISOString().slice(0, 10);
  const count = async () => (await b.notices('dm')).filter((text) => /日历/.test(text) && /更换|还剩/.test(text)).length;
  await b.to(day(80));
  assert.equal(await count(), 1);
  await b.s.restart();
  await b.to(day(79));
  assert.equal(await count(), 1);
  await b.s.restart({ calendar: { ...calendar, range: { ...calendar.range, to: '2028-12-31' } } });
  await b.to(day(78));
  assert.deepEqual([b.state.calendar.range.to, await count()], ['2028-12-31', 1]);
});

test('十倍的 D1（150 多人）：算一遍、预览一次分配，各在一秒内', async (t) => {
  const b = await d1(t), one = structuredClone(b.state) as unknown as Record<string, Record<string, object>>, all = structuredClone(one);
  const kinds = ['people', 'groups', 'demands', 'contents', 'targets', 'tasks', 'outside'].filter((kind) => one[kind]);
  const own = new Set(kinds.flatMap((kind) => Object.keys(one[kind])));
  for (let i = 1; i < 10; i++) {
    for (const kind of kinds) for (const [id, value] of Object.entries(one[kind])) {
      all[kind][`${id}~${i}`] = JSON.parse(JSON.stringify(value), (_, part) => typeof part === 'string' && own.has(part) ? `${part}~${i}` : part);
    }
  }
  const state = all as unknown as State, me = state.people['姓名:开发组长甲'];
  assert.ok(Object.keys(state.people).length > 150);
  const time = (work: () => unknown) => { const from = performance.now(); work(); return performance.now() - from; };
  const ms = within({ state, me, past: {}, logs: [] } as unknown as Ctx, () => {
    const { vals } = act.form('task.swap', { taskId: 'SW-0003-1' });
    return [time(() => calc(structuredClone(state))), time(() => act.preview('task.swap', { ...vals as object, taskId: 'SW-0003-1' }))];
  });
  assert.ok(ms.every((one) => one < 1000), ms.map(Math.round).join('、'));
});

test('V-10 全量测试各组合计比总数多：照存，按填的占人，写明超出几人天；比总数少写还差几人天、不替别的组补', async (t) => {
  const b = await d1(t), days: [Day, Day] = ['2027-04-14', '2027-04-16'], payload = { shiftId: '27.04' };
  await b.go('姓名:开发经理乙', 'group.edit', {}, { name: '另一个测试组', kind: '测试', mode: '人数', headcount: 5, leadId: '姓名:测试组长甲' });
  const second = Object.values(b.state.groups).find(({ name }) => name === '另一个测试组')!.id;
  const rows = (...pds: number[]) => pds.map((pd, i) => ({ groupId: ['P-002', second][i], kind: '全量测试', pd, people: [] }));
  const used = (group: Id) => Math.round(b.c.cal.range(...days).reduce((sum, day) => sum + b.c.gday(group, day).items.filter(({ shiftId }: { shiftId?: Id }) => shiftId).reduce((all: number, { ratio }: { ratio: number }) => all + ratio, 0), 0)) / 100;
  const said = (set: object): string => b.see('姓名:测试组长甲', () => (act.preview('full.set', { ...payload, ...act.form('full.set', payload).vals, ...set }) as any).full.text);
  assert.match(said({ testPd: 10, rows: rows(7, 5) }), /共需 10 人天，各组合计 12 人天，超出需求 2 人天/);
  await b.go('姓名:测试组长甲', 'full.set', payload, { testPd: 10, rows: rows(7, 5), reason: '用例增加' });
  assert.deepEqual([used('P-002'), used(second)], [7, 5]);
  assert.match(said({ rows: rows(7) }), /3 人天未分到组/);
  await b.go('姓名:测试组长甲', 'full.set', payload, { rows: rows(7) });
  assert.deepEqual([used('P-002'), used(second)], [7, 0]);
});

test('U-03 按总人天填的需求外工作只摊到工作日，每天真占着组里的人；改起止日以后按新的天数摊', async (t) => {
  const b = await d1(t), who = '姓名:开发经理乙', groupId = 'P-001';
  await b.go(who, 'other.add', { groupId }, { name: '线上问题处理', pd: 50, from: '2027-04-01', to: '2027-04-30' });
  const { id: otherId } = Object.values(b.state.others).find(({ name }) => name === '线上问题处理')!;
  const held = (...days: Day[]) => days.map((day) => b.c.gday(groupId, day).items.find((one) => one.otherId === otherId)?.ratio ?? 0);
  // 4 月 21 个工作日，每天 2.38 人；4 月 3 日是周六，5 日放假
  assert.deepEqual(held('2027-03-31', '2027-04-01', '2027-04-03', '2027-04-05', '2027-04-30', '2027-05-06'), [0, 237, 0, 0, 237, 0]);
  await b.go(who, 'other.edit', { otherId }, { to: '2027-04-15', reason: '提前收尾' });
  assert.deepEqual(held('2027-04-01', '2027-04-15', '2027-04-16'), [500, 500, 0], '10 个工作日，还是 50 人天');
});

test('F-59 一条通知里有几件事：标题写预计变了，接着写超出，日子变了放最后', async (t) => {
  const b = await board(t, { prepare: (state) => { for (const demand of Object.values(state.demands)) demand.by = 'tl'; } }), shiftId = 'im-9.2';
  await b.go('tl', 'full.set', { shiftId }, { rows: [{ groupId: 'gta', kind: '全量测试', pd: 3, people: [{ id: 't3', ratio: 100 }] }] });
  await b.go('dm', 'shift.edit', { shiftId }, { release: '2027-04-02', reason: '提前发' });
  const [{ text, lines }] = (await b.s.call('/notices', 'tl')).body.notices;
  assert.equal(text, lines[0]);
  for (const [i, word] of [/^预计班次变化：多端同步/, /^测试 3：.*超出上限/, /^班次日期已调整/].entries()) assert.match(lines[i], word);
});

test('F-13 D-99 几个组的投入都变：回执全写出来，缺得多的在前，跟在这次改的事后面', async (t) => {
  const b = await d1(t, '2027-03-05'), { cap, used } = b.c.gday('P-001', '2027-03-11');
  await b.go('姓名:开发组长甲', 'other.add', {}, { name: '搬迁', groupId: 'P-001', count: (cap - used) / 100 + 1, ratio: 100, from: '2027-03-11', to: '2027-03-11', reason: '搬迁' });
  const { changes } = await b.go('姓名:开发 5', 'task.left', { taskId: 'SW-0003-1' }, { left: 4, reason: '接口联调问题' });
  assert.match(changes[0], /^预计完成日/);
  assert.deepEqual(changes.slice(1, 3).map((line) => line.replace(/：.*，/, '：')), ['开发甲组：约缺 2 人', '测试：约缺 1 人']);
});

test('C-24 改班次的日子，那一班有目标还算不出预计：影响里点出是哪条，不说“预计班次不变”', async (t) => {
  const b = await board(t, { prepare: ({ tasks }) => { tasks.K1002.pd = 0; } });
  await b.go('dm', 'plan.set', { items: [{ targetId: 'T113', shiftId: 'a8-8.9' }] });
  for (const [shiftId, release, name] of [['am-9.3', '2027-03-26', /离线消息补拉 · Android 主线.*暂无法计算预计班次/], ['a8-8.9', '2027-04-28', /多语言适配 · Android 8\.x 维护线.*暂无法计算预计班次/]] as const) {
    const { line } = (await b.preview('dm', 'shift.edit', { shiftId }, { release, reason: '晚一天' })).receipt.impact;
    assert.match(line, name);
    assert.doesNotMatch(line, /不变/);
  }
});
