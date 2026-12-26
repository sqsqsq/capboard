// 开发经理首页的规则：只有一份行，格子、详情、计数、今日编号都从行里取
import { C, CB, D, J, S, T, eq, go, has, list, noBadText, ok, scan, st, t } from './support/plan-check.ts';
import type { Day, Id, Task } from '../src/plan/types.ts';
import type { Row, Tab } from '../src/plan/home-boss.ts';

const the = <X>(x: X | null | undefined): X => {
  ok(x, '没有这一件');
  return x;
};
const m = (id: string, day?: Day, me: Id = 'dm') => {
  CB.store.loadScene(id);
  CB.store.setMe('dm');
  if (day) CB.store.advanceTo(day);
  CB.store.setMe(me);
};
const see = (me: Id = 'dm') => {
  CB.store.setMe(me);
  return the(CB.q.boss());
},
  tab = (k: Tab) => see().rows[k],
  every = () => Object.values(see().rows).flat(),
  row = (id: string) => every().find(r => r.id === id || r.items?.some(q => q.id === id)),
  names = (k: Tab) => tab(k).map(r => r.title),
  cells = () => see().trains.flatMap(k => k.shifts),
  cell = (id: Id) => the(see().trains.flatMap(k => [...k.shifts, ...k.off]).find(k => k.shiftId === id)),
  hits = (r: Row) => r.hits.map(h => [h.shiftId, h.mark, h.text]);
const G = (id: Id) => the(st().targets[id]);
// 同步接口退回到接了单、没分人
const late104 = (readyOn: Day | null) => {
  Object.assign(T('K104'), {
    state: '等分配', people: [], count: 0, ownerId: null, startedOn: null, startOn: null, segs: [], left: null, pd: 7,
    reply: { how: '接', readyOn, reason: '', on: D(3, 2), by: 'dlb' }
  });
  CB.store.setMe('dm');
};
// 把 iOS 9.1 里消息那个部件的提前就绪改成 7 个工作日：同步接口同时卡住两班
const lead7 = (lead = 7) => go('dm', 'version.map', { shiftId: 'im-9.1' }, v => ({ rows: v.rows.map(k => (k.componentId === 'c-msg' ? { ...k, lead } : k)) }));

t('A26 一项工作卡住两条需求：只有一行一个动作，各班各写晚几天；改剩余以后按班解除，都解除了这行就没有', () => {
  m('s0');
  lead7();
  const l = every().filter(r => r.task === 'K104');
  eq([l.length, l[0].tab, l[0].title, l[0].plan], [1, 'today', '协调同步接口', true]);
  eq(hits(l[0]), [['am-9.3', 'bad', '同步接口晚 3 天'], ['im-9.1', 'bad', '同步接口晚 2 天']]);
  ok(l[0].near.some(k => k.shiftId === 'im-9.2'), 'iOS 9.2 是关联');
  ok(cell('im-9.2').mark !== 'bad' && !cell('im-9.2').lines.some(q => q.rowId === l[0].id), '关联的不标红、不计数');
  // 看安排：每一班的要求日期、晚几天，哪班不受影响；分别改班各有入口
  const p = the(CB.q.bossPlan('coord:K104'));
  eq(p.all!.map(w => [w.shiftId, w.by, w.late]), [['am-9.3', D(3, 9), 3], ['im-9.1', D(3, 10), 2], ['im-9.2', D(4, 14), 0]]);
  eq(p.table!.rows.filter(k => k.k === 'plan').map(k => (k.acts[0].act!.payload as { items: { targetId: Id }[] }).items.map(i => i.targetId)), [['T3'], ['T31']]);
  has(p.least!.note, '工作量只算一次');
  go('dev4', 'task.left', { taskId: 'K104' }, { left: 4 });
  eq([hits(the(row('coord:K104'))), the(row('coord:K104')).tab], [[['am-9.3', 'bad', '同步接口晚 1 天']], 'later'], '今天的进度更新过，今天定和明天定一样');
  ok(cell('im-9.1').mark !== 'bad');
  m('s0');
  lead7();
  go('dev4', 'task.left', { taskId: 'K104' }, { left: 3 });
  eq([row('coord:K104'), see().n.bad], [undefined, 0]);
});
t('A26 经依赖等它的那一班要得更早：首页、看安排、请求、记录、回执、对方的通知和待办是同一天；手动改了照改的发', () => {
  const [on, was] = ['3 月 8 日', '3 月 9 日'];
  for (const day of [null, D(3, 5)]) {
    m('s0');
    lead7(9);
    const r = the(row('coord:K104'));
    eq([r.by, hits(r).map(k => k[2])], [D(3, 8), ['同步接口晚 3 天', '同步接口晚 4 天']]);
    has(r.why, `${on}要联调`);
    const p = the(CB.q.bossPlan(r.id));
    eq(p.all!.filter(w => w.late).map(w => w.by).sort(), [D(3, 8), D(3, 9)]);
    has(p.table!.rows[0].day, on);
    const f = CB.act.form('work.ask', { taskId: 'K104' }), say = day ? '3 月 5 日' : on;
    eq([f.vals.wantBy, f.vals.text], [D(3, 8), `能否在 ${on}前达到联调条件？`]);
    ok(f.opts.needs.some(w => w.shiftId === 'im-9.1' && w.by === D(3, 8)), '对照表里有 9.1');
    const x = go('dm', 'work.ask', { taskId: 'K104' }, day ? { wantBy: day } : {}), a = the(T('K104').asks.at(-1));
    eq([a.wantBy, a.text], [day || D(3, 8), `能否在 ${say}前达到联调条件？`]);
    has(x.title, `至 ${say}`);
    const note = the(st().notices.filter(n => n.to === 'dlb').at(-1)).text;
    has(note, `希望 ${say}可联调`);
    for (const w of [J(x), note]) ok(!w.includes(was), w);
    // 对方打开以后：要求的日子、对照表、能选的日子里都有这一天
    CB.store.setMe('dlb');
    const its = [...CB.q.home('dlb', 'all').todo].filter(i => i.id.endsWith('K104'));
    ok(its.length && !J(its.map(i => [i.title, i.why])).includes(was), J(its.map(i => [i.title, i.why])));
    const q = CB.act.form('work.reply', { taskIds: ['K104'] }).opts.rows[0];
    eq([q.asked!.wantBy, q.mustText], [day || D(3, 8), `最早截止日 ${on}`]);
    ok(q.needs.some(w => w.by === D(3, 8)));
  }
  // 组长答的就绪日过了、人还没定的，也算上经依赖等它的那一班
  m('s0');
  lead7(9);
  late104(D(3, 3));
  const old = the(row('stale:K104')), p = the(CB.q.bossPlan('stale:K104'));
  eq([old.by, old.tab, old.shifts], [D(3, 8), 'wait', ['am-9.3', 'im-9.1', 'a8-8.7', 'im-9.2']]);
  eq([CB.act.form('work.ask', { taskId: 'K104' }).vals.wantBy, the(p.all!.find(w => w.shiftId === 'im-9.1')).by], [D(3, 8), D(3, 8)]);
  // 周五看，下一个工作日就是 3 月 8 日
  CB.store.advanceTo(D(3, 5));
  eq(the(row('stale:K104')).tab, 'today');
});
const away = (who: Id[]) => who.forEach(personId => go('dla', 'leave.add', { personId }, { from: D(3, 8), to: D(3, 16) }));
t('A27 两个组各卡一头：同一个目标两行里都有；一头解决了，另一头还在、班次仍标红', () => {
  m('s0');
  away(['dev1', 'dev2', 'dev6', 'dev8']);
  eq([names('today'), tab('today')[0].who], [['协调同步接口'], '云服务组 · 开发组长乙']);
  const four = the(tab('later').find(r => r.kind === 'late'));
  eq([four.title, four.who, four.items!.length], ['Android · 9.3 有 4 个目标预计延期', '客户端组 · 开发组长甲', 4]);
  eq(new Set(four.items!.map(q => q.title)).size, 4);
  for (const q of four.items!) {
    ok(/按现在的安排 .+日才完成/.test(q.why), q.why);
    ok(CB.q.bossPlan(q.id), `${q.title} 有自己的入口`);
  }
  ok(four.aims.includes('T3') && tab('today')[0].aims.includes('T3'), '多端同步被两项工作卡住，两行里都有');
  eq([cell('am-9.3').mark, cell('am-9.3').text], ['bad', '同步接口晚 3 天']);
  go('dlb', 'task.split', { taskId: 'K104' }, {
    rows: [{ personId: 'dev4', pd: 1.5, ratio: 50, startOn: D(3, 4) }, { personId: 'dev5', pd: 1.5, ratio: 50, startOn: D(3, 4) }, { personId: 'dev10', pd: 4, ratio: 100, startOn: D(3, 4) }]
  });
  eq([names('today'), cell('am-9.3').mark, cell('am-9.3').text], [[], 'bad', '4 个目标预计延期']);
  // 办掉一部分的，行里只剩没办的
  m('s0');
  away(['dev8']);
  const n = every().filter(r => r.kind === 'late' && r.task !== 'K104').flatMap(r => r.items || [r]).length;
  ok(n > 0 && n < 4, String(n));
  eq([names('today'), cell('am-9.3').mark], [['协调同步接口'], 'bad']);
});
t('A28 等一天有没有代价：余量会用完的进今天，两天都有余量的不进；没估工作量的不写', () => {
  m('s0');
  eq(names('today'), ['协调同步接口']);
  m('h1');
  eq(names('today'), ['协调消息同步 CloudE', '协调同步接口']);
  const room = (id: Id, by: Day) => (p => [p.room, p.cost])(CB.leastPeople(C(), T(id), by));
  eq(room('K104', D(3, 9)), [[1, 0], true]);
  eq(the(row('coord:K104')).why, '3 月 9 日要联调，按现在的安排 12 日才完成，还剩 7 人天。今天不协调，明天起就没有余量了');
  // 试过、确实可行的办法才写可以按期
  eq(the(row('coord:K9021')).why, '3 月 9 日要联调，组长回复 12 日可联调。安排开发 10、开发 11 可以按期，推到明天就没有这个办法了');
  has(CB.leastPeople(C(), T('K104'), D(3, 9)).text, '剩 7 人天。今天起每天投入 2 人天，余 1 人天；明天起同样投入，没有余量');
  m('h1', D(3, 5));
  eq(room('K104', D(3, 9)), [[0, -1], true]);
  // 3 月 5 日是周五：比的是下周一，不写明天
  eq(the(row('coord:K104')).why, '3 月 9 日要联调，按现在的安排 12 日才完成，还剩 6 人天。今天不协调，3 月 8 日起同样的投入就不够了');
  ok(!see().rows.today.some(r => r.why.includes('明天')));
  m('h1', D(3, 9));
  eq(the(row('coord:K9021')).why, '今天要联调，还剩 7 人天，请协调支援或调整安排');
  has(the(CB.q.bossPlan('coord:K9021')).least!.note, '按工作量估算，不代表有人可用');
  // 当天已经更新过进度的，不再催
  go('dev4', 'task.left', { taskId: 'K104' }, { left: 4 });
  see();
  eq([the(row('coord:K104')).tab, the(row('coord:K104')).why], ['later', '今天要联调。今天已更新进度，剩 4 人天，下个工作日再看']);
  // 两天都还有 2 人天余量
  m('s0');
  const k = T('K104');
  Object.assign(k, { left: 2, pd: 2, people: ['dev4'], ratio: 100, segs: [{ ...k.segs[0], people: ['dev4'], count: 1, ratio: 100 }] });
  const free = CB.leastPeople(C(), T('K104'), D(3, 9));
  eq([free.room[0], free.room[1], free.cost], [2, 2, false]);
  m('h1');
  Object.assign(T('K9021'), { pd: null });
  const none = CB.leastPeople(C(), T('K9021'), D(3, 9));
  eq([none.room, none.cost], [[], false]);
  ok(!/每天投入/.test(none.text));
});
// 加一班补丁：3 月 5 日封版，一项 1 人天的修复
const patch = (lead: number, task: Partial<Task>) => {
  m('s0');
  const s = st(), p = s.shifts['a8-8.5.1'], src = the(list(s.contents).find(k => s.demands[k.demandId].name === '弱网重连优化')), by = 'dm';
  s.shifts['am-9.2.1'] = {
    ...structuredClone(p), id: 'am-9.2.1', trainId: 'am', no: '9.2.1', base: D(3, 9), repairOf: 'am-9.2',
    over: { fixDays: 0, testDays: 1, testPd: 1, seal: D(3, 5), release: D(3, 9) }, maps: [{ ...structuredClone(p.maps[0]), lead }], released: null
  };
  const plan = { shiftId: 'am-9.2.1', release: D(3, 9), on: D(3, 3), by, reason: '' };
  s.targets.T921 = {
    ...structuredClone(s.targets.T5a), id: 'T921', contentId: src.id, trainId: 'am', plan: 'am-9.2.1', firstPlan: plan, plans: [plan],
    expect: null, expects: [], merged: null, board: null, misses: [], released: null, withdrawn: null
  };
  s.tasks.K921 = { ...structuredClone(s.tasks.K501), id: 'K921', name: '闪退修复', serves: ['T921'], after: [], pd: 1, left: 1, leftFrom: D(3, 4), ...task };
  CB.store.setMe('dm');
};
const half: Partial<Task> = {
  state: '进行中', people: ['dev6'], ratio: 50, count: 1, ownerId: 'dev6', startedOn: D(3, 3), startOn: D(3, 3),
  segs: [{ from: D(3, 3), to: null, people: ['dev6'], count: 1, ratio: 50, groupId: 'gcl' }]
},
  nobody: Partial<Task> = {
    state: '等分配', people: [], ratio: 100, count: 0, ownerId: null, startedOn: null, startOn: null, segs: [],
    reply: { how: '接', readyOn: D(3, 5), reason: '', on: D(3, 3), by: 'dla' }
  };
t('A29 补丁沿用本班的提前就绪天数：提前一天的晚了进今天；不提前的赶得及；没分人的先黄、归组长，到了当天还没人再进今天', () => {
  patch(1, half);
  eq([cell('am-9.2.1').mark, the(row('coord:K921')).tab, cell('am-9.2.1').patch], ['bad', 'today', true]);
  patch(0, half);
  ok(!tab('today').some(r => r.shifts.includes('am-9.2.1')) && cell('am-9.2.1').mark !== 'bad');
  patch(0, nobody);
  eq([the(row('staff:K921')).tab, the(row('staff:K921')).mark], ['wait', 'warn']);
  // 封版当天并在“确认上车”里，不另列一行
  CB.store.advanceTo(D(3, 5));
  eq(tab('today').filter(r => r.shifts.includes('am-9.2.1')).map(r => [r.title, r.mark]), [['确认 Android · 9.2.1 上车', 'bad']]);
});
t('A30 连续超限：满两个工作日、或者本组没有人能接的才进今天；中间恢复过的从头数；以后才超的不进；兼组长的只有一条', () => {
  const over = () => row('over:dev3');
  m('s0');
  eq([the(over()).tab, the(over()).why, hits(the(over()))], ['wait', '3 月 4～9 日超出 20%，本组有人有空余，请组长先调', [['a8-8.6', 'warn', '开发 3 已排 120%']]]);
  eq(the(over()).near.map(k => k.shiftId), ['im-9.1', 'a8-8.7', 'im-9.2'], '其余几班只是关联');
  ok(the(row('fix:dev3')).tab === 'wait', '返修待确认另有一行');
  m('s0', D(3, 5));
  eq(the(over()).tab, 'today');
  // 有空余说的是这几天，不写成能接整项
  eq(the(over()).why, '3 月 5～9 日超出 20%，已超 2 个工作日。这几天开发 2、开发 6 有空余，接手要核对整段时间');
  ok(!/可以?交给|可接手/.test(J(the(over()))));
  go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6', reason: '错开' });
  eq(over(), undefined);
  // 昨天恢复过一天，从头数
  m('s0', D(3, 8));
  has(the(over()).why, '已超 3 个工作日');
  m('s0', D(3, 8));
  const s = T('K105').segs[0];
  T('K105').segs = [{ ...s, to: D(3, 4) }, { ...s, from: D(3, 8), to: null }];
  eq([C().pday('dev3', D(3, 5)).over, the(over()).tab], [0, 'wait']);
  // 今天不超、以后才超
  m('s0');
  away(['dev1']);
  ok(the(every().find(r => r.people?.includes('dev1'))).tab === 'wait');
  // 本组谁都接不下
  m('s0');
  for (const p of list(st().people).filter(p => p.groupId === 'gcl' && p.id !== 'dev3')) p.leaves.push({ id: `lv-${p.id}`, from: D(3, 4), to: D(3, 9), why: '请假' });
  eq([the(over()).tab, the(over()).why], ['today', '3 月 4～9 日超出 20%，本组这几天没有人能再接一项']);
  // 请假的也写为什么轮到我：没有人能接，或者已超几天；归别人的才写请组长先调
  const off = (from: Day, who = 'dev1') => {
    m('s0');
    st().people[who].leaves.push({ id: `lv-${who}`, from, to: D(3, 5), why: '请假' });
    return (r => [r.tab, r.why])(the(row(`over:${who}`)));
  };
  eq(off(D(3, 4)), ['today', '3 月 4～5 日请假，本组这几天没有人能再接一项']);
  eq(off(D(3, 2)), ['today', '3 月 4～5 日请假，已超 2 个工作日，本组这几天没有人能再接一项']);
  eq(off(D(3, 4), 'dev2'), ['wait', '3 月 4～5 日请假，本组有人有空余，请组长先调']);
  m('s0');
  Object.assign(st().people.dm, { roles: ['开发经理', '开发组长'], groupId: 'gcl' });
  st().groups.gcl.leadId = 'dm';
  const mine = every().filter(r => r.people?.includes('dev3'));
  eq([mine.length, mine[0].tab, mine[0].act?.type], [1, 'later', 'task.swap']);
  ok(!/请组长/.test(mine[0].why));
  const low = CB.q.home('dm', 'rest');
  ok(![...low.todo, ...low.watch].some(i => i.id === 'person:dev3'));
});
t('A31 请过以后：今天必须有结果的留在今天、排最后、不能再发；其余写哪天再看，没答复到时自动回来；别人请过的写明是谁', () => {
  const asks = (id: string) => the(CB.q.bossPlan(id)).table!.rows.flatMap(w => w.acts).filter(a => a.act?.type === 'work.ask');
  m('h1', D(3, 9));
  go('dm', 'work.ask', { taskId: 'K104' });
  const r = the(tab('today').at(-1));
  eq([r.task, r.state, asks(r.id).length], ['K104', '等今天的结果', 0]);
  has(r.why, '已请云服务组提前，今天没有结果就调整班次');
  m('h1');
  go('dm', 'work.ask', { taskId: 'K104' });
  eq([the(row('coord:K104')).tab, the(row('coord:K104')).state], ['wait', '3 月 5 日再看']);
  CB.store.advanceTo(D(3, 5));
  eq([the(row('coord:K104')).tab, the(row('coord:K104')).state], ['today', '']);
  // 今天有办法、明天没有的，请过也留在今天
  m('h1');
  go('dm', 'work.ask', { taskId: 'K9021', all: true });
  eq([the(tab('today').at(-1)).task, the(tab('today').at(-1)).state], ['K9021', '等今天的结果']);
  // 封版日协调过的，也留在今天、排最后，写明请了谁
  m('h2');
  go('dm', 'work.ask', { taskId: 'K1601' });
  see();
  const last = the(tab('today').at(-1));
  eq([last.id, last.state, tab('today')[0].kind, !!last.main], ['save:T16', '等今天的结果', 'board', false]);
  eq(last.why, '今天封版，按现在的安排 3 月 16 日才完成。已请客户端组提前，今天没有结果就调整班次');
  // 回复的就绪日过了、这一班今天封版的，请过也留在今天
  patch(0, { ...nobody, reply: { how: '接', readyOn: D(3, 4), reason: '', on: D(3, 3), by: 'dla' } });
  CB.store.advanceTo(D(3, 5));
  go('dm', 'work.ask', { taskId: 'K921' });
  see();
  const shut = the(row('stale:K921'));
  eq([shut.shifts, shut.tab, shut.state], [['am-9.2.1'], 'today', '等今天的结果']);
  // 两人共管
  m('h1');
  st().trains.am.managers = ['dm', 'dma'];
  go('dma', 'work.ask', { taskId: 'K104' });
  has(the(row('coord:K104')).why, `${S().person('dma')}已请云服务组提前`);
  eq(asks('coord:K104').length, 0);
});
// 旧首页写过的一条风险，新首页哪一行说了它：说的是同一件事，也落在这一班
const told = (rows: Row[], i: Id): boolean => {
  const k = the(S().risks(i)[0]), who = 'id' in k.to ? k.to.id : null, plan = G(i).plan!;
  // 对方只是计划写得晚、照进度赶得上的，不用跟进
  if (k.code === '对方计划晚' && !the(C().link(k.linkId)).runBad) return true;
  return rows.flatMap(r => [r, ...(r.items || [])]).filter(r => r.aims.includes(i) && [...r.shifts, ...r.near.map(q => q.shiftId)].includes(plan)).some(r => (
    ['one', 'board'].includes(r.kind) || (k.code === '人排多了' ? r.people?.includes(the(who))
      : ({ 赶不上: ['late', 'stale'], 按进度晚: ['late', 'stale'], 对方计划晚: ['late', 'stale'], 合入后新增: ['added', 'split'], 等返修: ['fix'], '没有 RR': ['rr'], 没定人: ['staff', 'split'], 测试晚于封版: ['lag'] } as Record<string, string[]>)[k.code]?.includes(r.kind)
        ?? (r.kind === 'risk' && r.code === k.code || !!r.task && r.task === who))
  ));
};
t('A32 封版以后开发都做完、只等登记合入的，写待确认上车；风险第一条别处写过的，写下一条', () => {
  m('h4', D(3, 11));
  eq([cell('a8-8.6').mark, cell('a8-8.6').cellsText], ['warn', '1 个目标：1 个待确认上车']);
  m('h1');
  const l = S().risks('T5a').map(k => k.code), r = the(row('risk:T5a'));
  eq([l[0], r.code, r.title, r.shifts], ['人排多了', '没有余量', '弱网重连优化：时间无余量', ['a8-8.6']]);
});
t('A32 全部起点、全部开发经理：格子、详情、五类计数、页签、今日编号都对得上；每一行都能点；旧事项都有去处', () => {
  let n = 0;
  // h4 推到 3 月 16 日，有人后面一段超限才影响到另一班
  const starts: [string, Day?][] = [...CB.store.scenes().map((k): [string] => [k.id]), ['h4', D(3, 16)]];
  for (const [id, day] of starts) {
    m(id, day);
    for (const p of CB.store.identities()) {
      CB.store.setMe(p.id);
      const b = CB.q.boss(), at = `${id} ${p.name}`;
      if (!b) continue;
      n++;
      const all = Object.values(b.rows).flat(), show = b.trains.flatMap(k => k.shifts);
      eq(new Set(all.map(r => r.id)).size, all.length, at);
      for (const k of b.trains.flatMap(k => [...k.shifts, ...k.off])) {
        const on = all.filter(r => r.hits.some(h => h.shiftId === k.shiftId));
        eq([k.n, k.lines.length], [on.length, on.length], `${at} ${k.name}`);
        if (k.n) eq([k.text, k.mark], [k.lines[0].text, k.lines[0].mark], `${at} ${k.name}`);
        else ok(['ok', 'none'].includes(k.mark) && k.text);
        eq(k.now, on.filter(r => r.tab === 'today').map(r => b.rows.today.indexOf(r) + 1).sort((a, z) => a - z), `${at} ${k.name}`);
      }
      const { trains, shifts, ...five } = b.n;
      eq([trains, shifts], [b.trains.length, show.length], at);
      eq(five, Object.fromEntries((['bad', 'warn', 'open', 'ok', 'none'] as const).map(m => [m, show.filter(k => k.mark === m).length])), at);
      for (const k of b.trains) {
        ok(k.shifts.length <= 5 && (k.shifts.length >= 3 || !k.off.length), `${at} ${k.name} 摆了 ${k.shifts.length} 班`);
        eq(k.shifts.map(q => q.seal), k.shifts.map(q => q.seal).sort());
      }
      b.rows.today.forEach((r, i) => eq(r.no, i + 1));
      eq([...b.rows.later, ...b.rows.wait].filter(r => r.no), []);
      for (const r of all.flatMap(r => [r, ...(r.items || [])])) {
        ok(r.items || r.plan || r.act || r.to, `${at} ${r.title} 没有能点的`);
        if (r.act) ok(CB.act.can(r.act.type, r.act.payload).ok, `${at} ${r.title}`);
        if (r.plan) scan(CB.q.bossPlan(r.id), `${at} ${r.id}`);
        ok(!r.near.some(k => r.shifts.includes(k.shiftId)));
      }
      // 根上是同一项任务的只有一行
      const roots = all.flatMap(r => r.items || [r]).filter(r => r.kind === 'late').map(r => r.task).filter(Boolean);
      eq(new Set(roots).size, roots.length, at);
      const h = CB.q.home(p.id, 'all');
      eq([...h.todo, ...h.watch].filter(i => CB.isBoss(i.id) && !(i.code === 'risk' ? told(all, i.id.slice(5)) : b.from.includes(i.id))).map(i => [i.title, i.why]), [], at);
      scan([b.trains, b.rows], `${at} 首页`);
    }
  }
  eq(n, starts.length * 4);
});
t('A33 没分人的：一人全天从下一个工作日起，正好到截止日的黄，还有余量的蓝', () => {
  patch(0, nobody);
  eq(hits(the(row('staff:K921'))), [['am-9.2.1', 'warn', '闪退修复待分配']]);
  m('s0');
  const r = the(every().find(r => r.shifts.includes('am-9.4') && r.kind === 'staff'));
  eq([T('K304').pd, r.mark, cell('am-9.4').mark], [4, 'open', 'open']);
  has(r.why, '后面的开发、测试也待分配');
  // 已经来不及的进今天；另一班来得及的，不跟着说来不及
  m('s0');
  late104(null);
  const k = the(row('staff:K104')), why = (i: Id) => the(cell(i).lines.find(q => q.rowId === k.id)).row.why;
  eq([k.tab, k.shifts], ['today', ['am-9.3', 'im-9.2']]);
  eq([why('am-9.3'), why('im-9.2')], [
    '3 月 9 日要联调，工作量 7 人天。明天起一人全天投入也无法按期，请协调人员',
    '因 Android · 9.3 今天跟进。4 月 14 日要联调，工作量 7 人天。由组长安排'
  ]);
});
// 一个按钮会动到哪些目标、任务、班次
interface Load { targetId?: Id; targetIds?: Id[]; taskId?: Id; taskIds?: Id[]; shiftId?: Id; items?: Load[]; pick?: Load }
const moves = (p: Load): { aims: Id[]; tasks: Id[]; shifts: Id[] } => {
  const l = [...(p.items || []), ...(p.pick ? [p.pick] : [])].map(moves);
  return {
    aims: [...(p.targetIds || []), ...(p.targetId ? [p.targetId] : []), ...l.flatMap(k => k.aims)],
    tasks: [...(p.taskIds || []), ...(p.taskId ? [p.taskId] : []), ...l.flatMap(k => k.tasks)],
    // 改去哪一班的不算，只看直接动的那一班
    shifts: p.shiftId && !p.targetId ? [p.shiftId] : []
  };
};
t('A36 在某一班里办，只动这一班：全部起点、全部开发经理，按钮和安排里带的目标都在这一班，任务都服务这一班', () => {
  let n = 0;
  for (const { id } of CB.store.scenes()) {
    CB.store.loadScene(id);
    for (const p of CB.store.identities()) {
      CB.store.setMe(p.id);
      const b = CB.q.boss();
      if (!b) continue;
      const slot = new Map<Id, Id | null>(),
        // 直接用的，和经依赖等着它的
        serves = (i: Id, k: Id, seen: Id[] = []): boolean => !seen.includes(i) && T(i).serves.some(g => st().targets[g] && on(g, k)
          || list(st().targets).some(q => C().live(q) && on(q.id, k) && C().depsOf(q.id).some(n => n.blockTaskIds.some(b => serves(b, k, [...seen, i])) && C().upTasks(n).some(u => u.id === i)))),
        // 上了车的、计划的那一班；没排的，期望的、排期默认排去的、最早可排的都算
        on = (i: Id, k: Id): boolean => {
          const g = G(i), miss = g.plan && g.misses.some(k => k.shiftId === g.plan);
          if (g.board) return g.board.shiftId === k;
          if (g.plan && !miss && !st().shifts[g.plan].released) return g.plan === k;
          if (!slot.has(i)) slot.set(i, CB.act.form('plan.set', { items: [{ targetId: i }] }).vals.items[0].shiftId);
          return [C().wantShift(i).shiftId, slot.get(i), C().target[i].earliest].includes(k);
        };
      for (const k of b.trains.flatMap(k => [...k.shifts, ...k.off]))
        for (const r of k.lines.flatMap(q => [q.row, ...(q.row.items || [])])) {
          const at = `${id} ${p.name} ${k.name} ${r.title}`, plan = r.plan ? the(CB.q.bossPlan(r.id)) : null;
          eq(r.only, k.shiftId, at);
          eq(r.aims.filter(i => !on(i, k.shiftId)), [], at);
          for (const a of [
            r.act, r.also, plan?.remind, ...(plan?.ways || []).map(w => w.act), ...(plan?.maps || []).map(w => w.act),
            ...(plan?.table?.rows || []).flatMap(w => w.acts.map(x => x.act))
          ]) {
            if (!a) continue;
            n++;
            const m = moves(a.payload as Load);
            eq(m.aims.filter(i => !on(i, k.shiftId)), [], `${at} ${a.type}`);
            eq(m.tasks.filter(i => !serves(i, k.shiftId)), [], `${at} ${a.type}`);
            eq(m.shifts.filter(i => i !== k.shiftId), [], `${at} ${a.type}`);
          }
          if (plan) scan(plan, at);
        }
    }
  }
  ok(n > 300, String(n));
});
t('A36 从某一班登记合入，另一班的还在；从全局那行登记，两个一起', () => {
  const inShift = (k: Id) => cell(k).lines.find(q => q.row.kind === 'merge')?.row, press = (r: Row) => go('dm', r.act!.type, r.act!.payload as object), merged = () => ['T72', 'T63'].map(i => !!G(i).merged);
  m('h1');
  eq([the(row('merge')).title, the(row('merge')).shifts], ['2 个目标合入待确认，涉及两班', ['am-9.3', 'im-9.1']]);
  const one = the(inShift('am-9.3')), aim = G(one.aims[0]);
  eq([one.title, one.shifts, aim.plan, one.act!.payload], ['卡片按钮合入待确认', ['am-9.3'], 'am-9.3', { targetIds: one.aims }]);
  press(one);
  eq([merged().filter(Boolean).length, !!G(one.aims[0]).merged, inShift('am-9.3')], [1, true, undefined]);
  eq([the(row('merge')).title, the(inShift('im-9.1')).title], ['消息搜索合入待确认', '消息搜索合入待确认']);
  press(the(inShift('im-9.1')));
  eq([merged(), row('merge')], [[true, true], undefined]);
  m('h1');
  press(the(row('merge')));
  eq(merged(), [true, true]);
});
t('A36 共用的工作在哪一班点开都是同一项：请一次就是一次，改班只给这一班的', () => {
  m('s0');
  lead7();
  for (const [k, aim, day] of [['am-9.3', 'T3', D(3, 9)], ['im-9.1', 'T31', D(3, 10)]] as const) {
    const r = the(cell(k).lines.find(q => q.row.task === 'K104')).row, p = the(CB.q.bossPlan(r.id)), acts = p.table!.rows.flatMap(w => w.acts);
    has(r.why, `${S().date(day)}要联调`);
    eq(acts.filter(a => a.act?.type === 'work.ask').map(a => (a.act!.payload as Load).taskId), ['K104']);
    eq(acts.filter(a => a.act?.type === 'plan.set').map(a => moves(a.act!.payload as Load).aims), [[aim]]);
    eq(p.all!.length, 3, '各班的影响照样列全');
  }
  const later = the(cell('im-9.1').lines.find(q => q.row.task === 'K104')).row;
  has(later.facts.join(), '9.3 要得更早，3 月 9 日要联调');
  eq([later.why, later.date], ['因 Android · 9.3 今天跟进。3 月 10 日要联调，按现在的安排 12 日才完成', D(3, 10)]);
  const x = go('dm', 'work.ask', { taskId: 'K104' });
  has(x.title, '至 3 月 9 日');
  eq(T('K104').asks.length, 1);
});
t('A36 一个人的两项返修分在两班：从哪一班点开就写哪一项', () => {
  m('s0');
  st().tasks.K803b = { ...structuredClone(T('K803')), id: 'K803b', serves: ['T31'] };
  see();
  eq(the(row('fix:dev3')).title, '2 项返修待开发 3 确认');
  for (const [k, id] of [['am-9.3', 'K803'], ['im-9.1', 'K803b']] as const) {
    const r = the(cell(k).lines.find(q => q.rowId === 'fix:dev3')).row;
    eq([r.title, r.tasks], ['图片压缩返修待开发 3 确认', [id]]);
    has(r.why, '退回原因：弱网下图片一直转圈');
  }
});
// 给一班排全量测试，全给测试二组
const full = (shiftId: Id, testDays: number, pd: number) => go('dm', 'full.set', { shiftId }, { testDays, testPd: pd, rows: [{ groupId: 'gtb', kind: '全量测试', pd, people: [] }], reason: '压测' });
t('A37 一个组几段日子缺人：一段不漏，各班只写自己占用的那几天，人数不相加', () => {
  const at = (k: Id) => cell(k).lines.find(q => q.rowId === 'lack:gtb');
  m('h1');
  full('ta-3', 3, 6);
  const r = the(row('lack:gtb'));
  eq([every().filter(r => r.id === 'lack:gtb').length, r.title, r.why], [1, '测试二组 4 天缺人，最多缺 2 人', '3 月 12 日缺 1 人；3 月 16 日缺 2 人；3 月 17～18 日缺 1 人']);
  eq(hits(r), [
    ['a8-8.6', 'warn', '缺 1 人：测试二组，3 月 12 日'], ['am-9.3', 'warn', '3 天缺人，最多缺 2 人：测试二组'], ['ta-3', 'warn', '3 天缺人，最多缺 2 人：测试二组']
  ]);
  eq(r.segs!.map(k => k.text), ['3 月 12 日缺 1 人', '3 月 16 日缺 2 人', '3 月 17～18 日缺 1 人']);
  has(r.segs![1].use, 'A · 3 月班占 2 人');
  eq(the(at('a8-8.6')).row.segs!.map(k => k.text), ['3 月 12 日缺 1 人']);
  eq([the(at('a8-8.6')).row.title, the(at('a8-8.6')).row.why], ['测试二组 3 月 12 日缺 1 人', '几个班次的工作排在同一天，需要错开或补人']);
  eq(the(CB.q.bossPlan(the(at('ta-3')).row.id)).row.why, '3 月 16 日缺 2 人；3 月 17～18 日缺 1 人');
  see('dma');
  eq(the(CB.q.boss()!.rows.wait.find(r => r.id === 'lack:gtb')).why, '3 月 16 日缺 2 人；3 月 17～18 日缺 1 人');
  full('a8-8.6', 2, 2);
  eq(at('a8-8.6'), undefined);
  eq([the(at('am-9.3')).text, the(at('ta-3')).text], ['3 天缺人，最多缺 2 人：测试二组', '3 天缺人，最多缺 2 人：测试二组']);
  ok(!/缺 [3-9] 人/.test(J(the(row('lack:gtb')))));
  // 只有一班在用，自己就不够
  m('s0');
  full('a8-8.6', 2, 2);
  full('im-9.2', 3, 12);
  eq([the(row('lack:gtb')).shifts, the(row('lack:gtb')).why], [['im-9.2'], '这一班要的人比组里能投入的多']);
});
// “3 月 17～18 日”“3 月 31 日～4 月 1 日”里有没有这一天
function spansOf(text: string, d: Day) {
  const [a, z] = text.split('缺')[0].split('～'), [m1, d1] = a.match(/\d+/g)!.map(Number), e = (z || '').match(/\d+/g)?.map(Number) || [], v = +d.slice(5, 7) * 100 + +d.slice(8);
  const to = e.length > 1 ? e[0] * 100 + e[1] : e.length ? m1 * 100 + e[0] : m1 * 100 + d1;
  return v >= m1 * 100 + d1 && v <= to;
}
t('A37 全部起点、全部开发经理：看得见的哪天、哪一班缺人，和按占用算出来的一致', () => {
  let n = 0;
  for (const { id } of CB.store.scenes()) {
    CB.store.loadScene(id);
    for (const p of CB.store.identities()) {
      CB.store.setMe(p.id);
      const b = CB.q.boss();
      if (!b) continue;
      const c = C(), s = st(), ks = b.trains.flatMap(k => [...k.shifts, ...k.off]), want: string[] = [];
      for (const g of list(s.groups))
        for (const o of c.overs('group', g.id))
          for (const d of c.cal.range(o.from, o.to)) {
            const y = c.gday(g.id, d), on = new Set(y.items.flatMap(i => (i.shiftId ? [i.shiftId] : i.taskId ? s.tasks[i.taskId].serves.map(i => s.targets[i]).filter(g => g && !g.withdrawn && !g.released).map(g => g.board?.shiftId || g.plan) : [])));
            for (const k of ks) if (on.has(k.shiftId)) want.push(`${k.shiftId} ${g.name} ${S().range(d, d)}缺 ${+(y.over / 100).toFixed(1)} 人`);
          }
      // 页面上的一段一段拆回一天一天
      const got = ks.flatMap(k => k.lines.filter(q => q.row.kind === 'lack').flatMap(q => {
        const g = s.groups[q.rowId.slice(5)];
        return c.overs('group', g.id).flatMap(o => c.cal.range(o.from, o.to)).flatMap(d => q.row.segs!.some(w => spansOf(w.text, d)) ? [`${k.shiftId} ${g.name} ${S().range(d, d)}缺 ${/缺 ([\d.]+) 人/.exec(q.row.segs!.find(w => spansOf(w.text, d))!.text)![1]} 人`] : []);
      }));
      n += want.length;
      eq(got.sort(), want.sort(), `${id} ${p.name}`);
    }
  }
  ok(n > 50, String(n));
});
t('A30 超限有几段的：页签按今天那段定，后面几段也写出来，占着的班次画成关联', () => {
  m('s0');
  go('tl', 'leave.add', { personId: 't2' }, { from: D(3, 17), to: D(3, 18) });
  see();
  const t2 = the(row('over:t2')), text = '测试 2 3 月 18 日也会超限，其中有这一班的任务';
  eq([t2.shifts, t2.near], [['im-9.1'], [{ shiftId: 'a8-8.7', text }]]);
  ok(cell('a8-8.7').notes.includes(text));
  // 两个人合成一行，各在一班的：在哪一班就写哪一个
  m('h1', D(3, 11));
  const two = the(every().find(r => r.kind === 'over' && r.people!.includes('dev3')));
  eq([two.title, the(cell('a8-8.6').lines.find(k => k.rowId === two.id)).row.title], ['客户端组 2 人负载超限，最高 200%', '开发 3 已排 120%']);
  m('s0');
  ok(!the(row('over:dev3')).why.includes('也会超限'));
  m('s0');
  const p = st().people.dev3, on = C().cal.next(C().overs('person', 'dev3').at(-1)!.to);
  // 后面某天请假，那天手上还有活
  const d = C().cal.range(on, D(4, 9)).find(d => C().pday('dev3', d).items.some(i => i.taskId && T(i.taskId).serves.some(g => st().trains[G(g).trainId].managers.includes('dm'))));
  p.leaves.push({ id: 'lv-more', from: the(d), to: the(d), why: '请假' });
  const l = C().overs('person', 'dev3'), r = the(row('over:dev3'));
  ok(l.length > 1, J(l));
  eq(r.tab, 'wait');
  has(r.why, `${S().range(l[1].from, l[1].to)}也会超限`);
});
t('格子里：先看代码，再看只有测试晚的；红、黄、蓝依次排；和谁在看没有关系', () => {
  m('s0');
  eq(cell('am-9.3').lines.map(k => k.mark), ['bad', 'warn', 'warn', 'warn', 'warn', 'open', 'open', 'open']);
  eq(cell('am-9.3').lines.slice(0, 2).map(k => k.text), ['同步接口晚 3 天', '图片压缩返修待确认']);
  const was = J(cell('am-9.3').lines.map(k => k.text));
  st().trains.am.managers = ['dm', 'dma'];
  eq(J(the(see('dma').trains.find(k => k.id === 'am')).shifts.find(k => k.shiftId === 'am-9.3')!.lines.map(k => k.text)), was);
});
t('H-68 封版日三件，证书更换第一；平日推到发布那天：同步接口、确认发布、开发 3', () => {
  m('h2');
  eq(names('today'), ['协调证书更换', '确认 Android · 9.3 上车', '确认 A · 3 月班上车']);
  eq([cell('am-9.3').text, cell('am-9.3').now, cell('am-9.3').sealText], ['证书更换预计晚 1 天', [1, 2], '今天封版']);
  m('s0', D(3, 5));
  eq(names('today'), ['协调同步接口', '确认 8.x 线 · 8.5.1 发布', '开发 3 已排 120%']);
});
t('摆哪几班：不足三班用后面的空班补；超过五班的，今天的事涉及的、红黄的都摆出来或在“另有”里带着记号', () => {
  m('s0');
  eq(cells().length, 11);
  m('s0');
  const s = st(), ks = list(s.shifts).filter(k => k.trainId === 'im' && !k.released && !k.off).map(k => k.id);
  // 后面每一班都放一个目标，摆不下
  for (const [i, k] of ks.entries()) {
    const id = `TX${i}`;
    s.targets[id] = { ...structuredClone(s.targets.T31), id, plan: k, expect: null, expects: [], misses: [] };
  }
  const im = the(see().trains.find(k => k.id === 'im'));
  eq(im.shifts.length, Math.min(5, ks.length));
  eq(im.shifts.length + im.off.length, ks.length);
  // 今天的、红的、黄的先摆
  const rank = (k: (typeof im.shifts)[number]) => (k.now.length ? 0 : k.mark === 'bad' ? 1 : k.mark === 'warn' ? 2 : 3);
  ok(Math.max(...im.shifts.map(rank)) <= Math.min(9, ...im.off.map(rank)));
});
t('A38 全部起点、全部经理的文字：没有“结果相同”“0 个部件”；今天截止又没有人能顶上的，哪种办法都不推荐；自己确认的事写“由我处理”', () => {
  let now = 0;
  for (const { id } of CB.store.scenes()) {
    CB.store.loadScene(id);
    for (const p of CB.store.identities()) {
      CB.store.setMe(p.id);
      const b = CB.q.boss();
      if (!b) continue;
      const own = Object.values(b.rows).flat(), all = [...own, ...b.trains.flatMap(k => [...k.shifts, ...k.off]).flatMap(k => k.lines.map(q => q.row))].flatMap(r => [r, ...(r.items || [])]),
        plans = all.filter(r => r.plan).map(r => the(CB.q.bossPlan(r.id)));
      ok(!/结果相同|[^\d]0 个部件/.test(J([b, plans])), `${id} ${p.name}`);
      for (const r of all.filter(r => ['one', 'board'].includes(r.kind))) eq(r.who, '由我处理', `${id} ${r.title}`);
      // 没排进班次的，和排了又延期的分得开
      for (const r of own.filter(r => r.kind === 'late' && !r.items)) for (const h of r.hits.filter(h => /晚 \d+ 天$/.test(h.text)))
        eq(h.text.startsWith('待排期：'), h.aims.every(i => !st().targets[i].plan), `${id} ${h.text}`);
      for (const q of plans.filter(q => q.table && q.row.by === C().today)) {
        const l = q.table!.rows, add = l.find(w => w.k === 'add');
        now++;
        eq(l.filter(w => w.best).map(w => w.k).filter(k => k !== 'add' || !add), [], `${id} ${q.row.title}`);
        ok(!/明天|须赶上/.test(J([q.least?.text, l])), J([q.least?.text, l]));
      }
    }
  }
  ok(now > 2, String(now));
});
t('A38 还没有添加部件的班次：格子、清单、安排都照实写，按钮是“添加部件”', () => {
  m('h2');
  const p = the(CB.q.bossPlan('maps')), i = p.maps!.findIndex(k => /桌面.*1\.1$/.test(k.name));
  eq([p.maps![i].text, p.maps![i].act.label], ['5 月 24 日封版，还没有添加部件', '添加部件']);
  const l = the(cell(p.maps![i].shiftId).lines[0]);
  eq([l.text, l.row.act?.label], ['还没有添加部件', '添加部件']);
});
t('A38 兼测试经理：上面已经写了的预计延期、缺人，下面不再列一遍', () => {
  m('h2');
  st().people.dm.roles = ['开发经理', '测试经理'];
  const b = see(), low = CB.q.home('dm', 'rest'), ids = [...low.todo, ...low.watch].map(i => i.id);
  const said = Object.values(b.rows).flat(), late = said.flatMap(r => r.hits.filter(h => h.mark === 'bad').flatMap(h => h.aims));
  ok(late.length && ids.length);
  eq(ids.filter(i => late.some(t => i === `target:${t}`) || said.some(r => r.kind === 'lack' && i === r.id.replace('lack:', 'group:'))), []);
});
noBadText();
