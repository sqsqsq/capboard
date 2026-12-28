// 开发经理的首页和“看安排”。页签、代价、计数的规则在 plan-boss-rows.test.ts
import {
  C, CB, D, G, J, S, T, act, end, eq, fresh, go, has, list, more, noBadText, ok, scan, st, t, used
} from './support/plan-check.ts';
import type { Day, Id, Target } from '../src/plan/types.ts';
import { MAIN, ONE, sync, tg, TWO } from './support/plan-line.ts';
import type { Payload } from '../src/plan/ops.ts';
import type { Btn } from '../src/plan/act.ts';

CB.store.reset();
fresh();
go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
// 找得到才往下查，找不到当场报
const the = <X>(x: X | null | undefined): X => {
  ok(x, '没有这一件');
  return x;
};
const m = (id: string, me: Id = 'dm') => {
  CB.store.loadScene(id);
  CB.store.setMe(me);
},
  B1 = () => the(CB.q.boss()),
  planOf = (id: string) => the(CB.q.bossPlan(id)),
  rows = () => Object.values(B1().rows).flat(),
  today = () => B1().rows.today,
  seek = (id: string) => rows().flatMap(r => [r, ...(r.items || [])]).find(r => r.id === id),
  row = (id: string) => the(seek(id)),
  short = (ids: Id[]) => ids.map(i => S().shift(i, 'short')).join('、');
const line = (r: ReturnType<typeof rows>[number]) => [
  r.date, r.node, r.title,
  short(r.shifts),
  r.state || (r.plan ? '看安排' : r.act ? r.act.label : r.toText)
],
  card = (id: Id) => the(B1().trains.flatMap(t => [...t.shifts, ...t.off]).find(k => k.shiftId === id));
const EVERY = (f: (scene: string, p: ReturnType<typeof CB.store.identities>[number], b: ReturnType<typeof CB.q.boss>) => void) => {
  for (const { id } of CB.store.scenes()) {
    CB.store.loadScene(id);
    for (const p of CB.store.identities()) {
      CB.store.setMe(p.id);
      f(id, p, CB.q.boss());
    }
  }
};
t('平日，4 列火车：今天、稍后各行的日期、班次、动作，格子上的数', () => {
  m('h1');
  eq(B1().n, { trains: 4, shifts: 14, bad: 1, warn: 4, open: 5, ok: 2, none: 2 });
  eq(today().map(line), [
    [D(3, 9), '联调截止', '协调消息同步 CloudE', 'A · 3 月班', '看安排'],
    [D(3, 9), '联调截止', '协调同步接口', 'Android · 9.3', '看安排']
  ]);
  // 待排期的两个，打开“排期”预填的都是 9.2，所以日期、班次写 9.2，不写最早可排的 9.1
  eq(B1().rows.later.map(line), [
    [D(3, 15), '最早封版', '2 个目标合入待确认，涉及两班', 'Android · 9.3、iOS · 9.1', '登记合入'],
    [D(4, 13), '封版', '多语言适配待排期', 'Android · 9.4', '安排至 9.4'],
    [D(4, 20), '封版', '2 个目标待排期', 'iOS · 9.2', '排期'],
    [D(4, 21), '最早封版', '4 个班次未选择部件版本', '8.x 线 · 8.9、8.x 线 · 8.10、A · 5 月班、iOS · 9.3', '看安排']
  ]);
  eq(['quiet:D21', 'quiet:D12', 'bare'].map(i => line(row(i))), [
    [D(3, 15), '封版', '通知设置 3 天未回复', 'A · 3 月班', '提醒'],
    [D(4, 20), '封版', '通讯录改版 9 天未回复', 'iOS · 9.2', '提醒'],
    [null, '', '多语言适配 · Android 8.x 维护线待分工', '', '看分工']
  ]);
  eq(CB.act.form('plan.set', the(row('plan').act).payload).vals.items.map(i => i.shiftId), ['im-9.2', 'im-9.2']);
  const k = card('am-9.3');
  eq([k.total, k.merged, k.cellsText], [9, 2, '9 个目标：2 个已合入，4 个进行中，2 个未开始，1 个预计延期']);
  eq(rows().filter(r => r.main).map(r => r.id), ['coord:K9021']);
});
t('封版日，5 列火车：今天、稍后各行、格子；加人能救的单列，今天封版的不再说谁排多了', () => {
  m('h2');
  eq(B1().n, { trains: 5, shifts: 17, bad: 2, warn: 3, open: 8, ok: 2, none: 2 });
  eq(today().map(line), [
    [D(3, 15), '封版', '协调证书更换', 'Android · 9.3', '看安排'],
    [D(3, 15), '封版', '确认 Android · 9.3 上车', 'Android · 9.3', '逐个确认'],
    [D(3, 15), '封版', '确认 A · 3 月班上车', 'A · 3 月班', '看安排']
  ]);
  eq(B1().rows.later.map(line), [
    [D(3, 19), '封版', '消息搜索合入待确认', 'iOS · 9.1', '登记合入'],
    [
      D(4, 7),
      '最早封版', '7 个班次未选择部件版本', 'iOS · 9.1.1、A · 4 月班、8.x 线 · 8.9、8.x 线 · 8.10、A · 5 月班、iOS · 9.3、桌面端 · 1.1', '看安排'
    ],
    [D(4, 20), '封版', '多语言适配待排期', 'iOS · 9.2', '排期'],
    [D(4, 22), '封版', '桌面端消息接入未指定产品负责人', '桌面端 · 1.0', '指定']
  ]);
  eq(line(row('split:D9031')), [D(4, 22), '就绪截止', '桌面端消息接入：3 项任务待分工', '桌面端 · 1.0', '看分工']);
  ok(!rows().some(r => r.kind === 'over' && r.shifts.includes('am-9.3')));
  const k = card('am-9.3');
  eq([k.total, k.merged, k.today], [8, 2, true]);
  eq(k.lines.slice(0, 2).map(r => r.text), ['证书更换预计晚 1 天', '2 个目标开发未完成']);
  eq(rows().filter(r => r.main).map(r => r.id), ['save:T16']);
  eq(
    the(planOf('maps').maps).map(q => q.text.split('，')[0]),
    ['4 月 7 日封版', '4 月 13 日封版', '4 月 21 日封版', '5 月 6 日封版', '5 月 13 日封版', '5 月 19 日封版', '5 月 24 日封版']
  );
});
t('每天至少投入多少：剩余人天除以工作日，向上取整；开不了工、过了截止日、剩余量没更新的不硬算', () => {
  m('h1');
  const n = (id: Id, by: Day) => CB.leastPeople(C(), T(id), by), l = (id: Id) => n(id, D(3, 9)).days.map(d => d.n);
  eq([n('K9021', D(3, 9)).left, l('K9021'), n('K104', D(3, 9)).left, l('K104')], [7, [2, 3], 7, [2, 2]]);
  eq(n('K9021', D(3, 9)).text, '剩 7 人天。今天起每天投入 2 人天，余 1 人天；明天起同样投入，差 1 人天');
  CB.store.advanceTo(D(3, 5));
  eq([l('K9021'), n('K104', D(3, 9)).left, l('K104')], [[3, 4], 6, [2, 3]]);
  has(n('K104', D(3, 9)).text, '3 月 8 日起同样投入，差 1 人天');
  CB.store.advanceTo(D(3, 10));
  eq(n('K104', D(3, 9)).days, []);
  has(n('K104', D(3, 9)).text, '已过');
  eq(n('K2101', D(3, 12)).text, '已到期，剩余工作量待更新');
});
t('全部起点：管火车的人才有新首页，别人没有；主按钮最多一个', () => {
  EVERY((id, p, b) => {
    const mine = list(st().trains).some(t => t.status !== '归档' && CB.runs(st(), st().people[p.id], t.id));
    eq(!!b, mine, `${id} ${p.name}`);
    if (b) ok(rows().filter(r => r.main).length <= 1);
  });
});
t('兼任：管火车的事在上面，别的身份的在下面，不丢也不重', () => {
  for (const [grp, role] of [['gsv', '开发组长'], ['gcl', '开发组长'], [null, '产品']] as const) {
    CB.store.loadScene('h1');
    const s = st();
    s.people.dm.roles = ['开发经理', role];
    if (grp) {
      s.groups[grp].leadId = 'dm';
      s.people.dm.groupId = grp;
    } else for (const d of ['D1', 'D11']) s.demands[d].by = 'dm';
    CB.store.setMe('dm');
    const a = CB.q.home('dm', 'all'), low = CB.q.home('dm', 'rest'), ids = [...low.todo, ...low.watch], up = B1().from;
    ok(ids.length, role!);
    eq(ids.filter(i => up.includes(i.id)).map(i => i.id), []);
    eq([...a.todo, ...a.watch].filter(i => !CB.isBoss(i.id) && !up.includes(i.id)).length, ids.reduce((k, i) => k + 1 + (i.more || 0), 0), `${grp} ${role}`);
    if (grp === 'gcl') {
      eq([row('over:dev3').toText, row('over:dev3').to], ['看负载', { kind: 'person', id: 'dev3' }]);
      ok(up.includes('person:dev3'));
    }
    if (grp === 'gsv') ok(up.includes('need:K104'));
  }
});
// 直接加人的那个按钮：封版日的在第一种办法里，别的在表里
const addOf = (p: ReturnType<typeof planOf>) => (p.ways ? p.ways[0].act : p.table!.rows.find(w => w.k === 'add')?.acts.find(a => a.act && a.act.type !== 'work.ask')?.act);
t('写了“增加某人”的，按钮真能加上，加完这一行就没了；已经开工的走拆分，拆完按期', () => {
  for (const [sc, id] of [['h1', 'coord:K9021'], ['h2', 'save:T16']]) {
    m(sc);
    const a = the(addOf(planOf(id)));
    go('dm', a.type, a.payload);
    CB.store.setMe('dm');
    eq(seek(id), undefined, id);
  }
  m('h1');
  has(the(planOf('coord:K9021').table!.rows.find(w => w.k === 'add')).name, '开发 10、开发 11');
  const f = CB.act.form('task.split', { taskId: 'K2101', people: ['dev4', 'dev11'] });
  eq(f.vals.rows.map(r => r.personId), ['dev4', 'dev11']);
  eq(CB.act.form('task.split', { taskId: 'K2101' }).vals.rows.length, 2);
});
t('从方案过去，选好的带着：改到哪一班、请谁；请过、提醒过的不能再发，这一行还在', () => {
  m('h2');
  const a = the(the(planOf('board:ta-3').ways)[0].act), v = CB.act.form('shift.board', a.payload as Payload<'shift.board'>).vals.items;
  eq(a.type, 'shift.board');
  eq(v.map(i => [i.targetId, i.how, i.nextId]), [['T211', '不上', 'ta-4']]);
  eq(CB.act.form('shift.board', { shiftId: 'ta-3' }).vals.items[0].how, '先不定');
  m('h1');
  has(CB.act.form('work.ask', { taskId: 'K9021', all: true }).vals.text, '能否安排开发 10、开发 11');
  has(CB.act.form('work.ask', { taskId: 'K9021' }).vals.text, '能否增加开发 11');
  go('dm', 'work.ask', { taskId: 'K9021', all: true });
  go('dm', 'work.ask', the(row('quiet:D21').act).payload);
  CB.store.setMe('dm');
  eq([row('coord:K9021').state, row('quiet:D21').state, row('quiet:D21').act], ['等今天的结果', '已提醒，待回复', null]);
  eq(rows().filter(r => r.main).map(r => r.id), ['coord:K104']);
  eq(CB.act.can('work.ask', { taskId: 'K9021' }).ok, false);
});
t('没上车、后续班次没定的单列一行；封了版还没确认的，格子写已封版、待确认', () => {
  m('h2');
  go('dm', 'shift.board', { shiftId: 'am-9.3' }, v => ({
    reason: '测试',
    items: v.items.map(i => ({ ...i, how: S().mergeWord(i.targetId) === '开发未完成' ? '不上' : '上车', nextId: null }))
  }));
  CB.store.setMe('dm');
  const r = row('replan:am-9.3');
  eq([...line(r).slice(0, 4), r.why, r.tab], [D(4, 13), '封版', '2 个目标待定后续班次', 'Android · 9.4', '未随 9.3 上车', 'today']);
  m('h2');
  CB.store.advanceTo(D(3, 16));
  CB.store.setMe('dm');
  const k = card('am-9.3');
  eq([k.sealText, k.text, k.now.length], ['已封版', '2 个目标开发未完成', 1]);
});
type Line = ReturnType<typeof CB.splitAdd>[number];
const four = (skip: (r: Line) => boolean) => {   // 消息同步勾四个部件，除了 skip 的都选好组
  m('m2', 'se1');
  const d = MAIN().d(), f = CB.act.form('work.split', { demandId: d }).opts.contents[0];
  return {
    d,
    rows: CB.q.splitAdd({
      demandId: d,
      contentId: MAIN().content(),
      componentId: f.comps.map(q => q.componentId),
      targetIds: f.targets.map(q => q.id),
      rows: []
    }).map(r => ({ ...r, groupId: skip(r) ? null : r.groupId || r.picks[0] }))
  };
};
const cle = (r: Line) => r.componentId === 'c-cle',
  mine = (d: Id) => list(st().tasks).filter(k => k.demandId === d && k.state !== '已取消'),
  seen = (who: Id) => {
    CB.store.setMe(who);
    const b = CB.q.boss();
    return b ? Object.values(b.rows).flat().map(r => r.title) : CB.q.home(who, 'all').todo.map(i => i.title);
  };
const takeAll = (d: Id, not?: Id) => {
  for (const g of ['gcl', 'gta', 'gtb']) {
    const l = mine(d).filter(k => k.groupId === g).map(k => k.id);
    if (l.length)
      go(st().groups[g].leadId!, 'work.reply', { taskIds: l }, v => ({
        onlyReply: true,
        items: v.items.map(i => ({ ...i, assign: null, pd: 2 }))
      }));
  }
};
t('返修 1 先派三个组：SE、SE 组长、两位经理都有且只有一条 CloudE 待分工；三个组都接了也不算齐，不说最早可排', () => {
  const { d, rows: l } = four(cle), r = go('se1', 'work.split', { demandId: d }, { rows: l });
  eq(r.title, '已向 3 个组派发 6 项任务，等待 3 位组长回复');
  has(J(r.changes), 'CloudE 待分工，已列入待办');
  for (const who of ['se1', 'sel', 'dma', 'dmb'])
    eq(seen(who).filter(x => /CloudE/.test(x) && /待分工/.test(x)).length, 1, `${who}：${J(seen(who))}`);
  const n = st().notices.length;
  takeAll(d);
  for (const tr of ['ta', 'tb']) eq(S().ready(tg(tr)).ok, false, tr);
  ok(!/待排期/.test(J(st().notices.slice(n).map(q => q.text))));
  CB.store.setMe('dma');
  ok(!/最早可排/.test(J([CB.q.boss(), the(CB.q.plan({}).rows.find(q => q.demandId === d)).targets.map(q => [q.groupsText, q.study.text])])));
});
t('返修 1 再补云服务组：只多派一条，原来六条的派发日、接单都不变，别的组长没有新通知；答 3 月 12 日只有 A 晚；取消勾选的不算缺', () => {
  let { d, rows: l } = four(cle);
  go('se1', 'work.split', { demandId: d }, { rows: l });
  takeAll(d);
  const was = () => J(mine(d).filter(k => k.phase !== '设计' && k.componentId !== 'c-cle').map(k => [k.id, k.sentOn, k.reply])),
    w0 = was(),
    id = mine(d).find(k => !k.groupId)!.id,
    n = st().notices.length;
  go('se1', 'work.split', { demandId: d }, v => ({ rows: v.rows.map(r => (r.id === id ? { ...r, groupId: 'gsv' } : r)) }));
  eq(was(), w0);
  eq([...new Set(st().notices.slice(n).map(q => q.to))], ['dlb']);
  go('dlb', 'work.reply', { taskIds: [id] }, () => ({
    onlyReply: true,
    items: [{ taskId: id, how: '接' as const, readyOn: D(3, 12), pd: 7, reason: '排满了', assign: null }]
  }));
  eq(C().needsOf(T(id)).map(w => [G(w.targetId!).trainId, w.late]), [['ta', 3], ['tb', 0]]);
  ({ d, rows: l } = four(cle));
  go('se1', 'work.split', { demandId: d }, { rows: l.filter(r => !cle(r)) });
  ok(!/CloudE/.test(J([seen('se1'), seen('dma'), the(CB.q.split(d)).line])));
  ({ d, rows: l } = four(() => true));
  const r = act('se1', 'work.split', { demandId: d }, { rows: l });
  ok(r.ok);
  eq(mine(d).filter(k => !k.groupId).length, l.length);
  has(r.receipt!.title, '待分工');
});
t('返修 2 加人先看原来的人还超不超：能换就换、投入取整；照办以后没人超，首页也没有；两人一起做还超的单列', () => {
  m('h2');
  const k = 'K1601', p = planOf('save:T16'), way = the(p.ways)[0], go1 = the(way.act);
  eq([way.name, way.note], ['改由开发 1 负责', '开发 8 降至 100%']);
  has(J(p), '开发 8 今日已排 120%：离线消息补拉 100%、证书更换 20%');
  go('dm', go1.type, go1.payload, { reason: '封版' });
  eq([T(k).people, T(k).ratio, used('dev8', D(3, 15)), end(k)], [['dev1'], 40, 100, D(3, 15)]);
  CB.store.setMe('dm');
  ok(!rows().some(r => r.kind === 'over'));
  m('h2');
  go('dm', 'task.assign', { taskId: k, people: ['dev8', 'dev1'] }, { reason: '封版' });
  CB.store.setMe('dm');
  ok(rows().some(r => r.title === '开发 8 已排 120%'), J(rows().map(r => r.title)));
});
t('返修 2 开了工的走“换人”；一个人接不下、只能加人的，写明原来的人仍超，超负荷照样单列', () => {
  m('h2');
  go('dev8', 'task.start', { taskId: 'K1601' });
  ok(CB.helper(C(), T('K1601'), D(3, 15)), '没有拆分权限的人也看得到办法，不报错');
  CB.store.setMe('dm');
  const h = CB.helper(C(), T('K1601'), D(3, 16)), a = CB.helpAct(C(), CB.store.person(), T('K1601'), h!);
  eq([h!.way, h!.note, a.type], ['swap', '开发 8 降至 100%', 'task.swap']);
  go('dm', a.type, a.payload, { reason: '封版' });
  eq([used('dev8', D(3, 15)), used('dev1', D(3, 15)), end('K1601')], [100, 20, D(3, 16)]);
  m('h2');
  Object.assign(T('K1601'), { ratio: 60, pd: 1.2, left: 1.2 });
  const w = the(planOf('save:T16').ways)[0];
  eq([w.name, w.note, w.see], ['增加开发 1', '开发 8 仍为 160%', { kind: 'person', id: 'dev8' }]);
  ok(rows().some(r => r.title === '开发 8 已排 160%'));
});
t('返修 3 没排期的不写“计划不变”，写赶得上联调截止日；排了的写计划不变；请提前的回执和组长回复的通知跟组长自己看到的一样', () => {
  m('m4', 'dma');
  const id = sync('c-cle'), text = J([CB.q.coord({}).rows, CB.q.bossPlan('coord:' + id)]);
  ok(!/计划不变|3 月班不变/.test(text));
  has(text, '火车 A、火车 B 均赶得上联调截止日');
  has(text, '火车 B 仍赶得上 3 月班的联调截止日');
  ok(!/计划不变/.test(J(go('dma', 'work.ask', { taskId: id }).changes)));
  m('h1');
  const p = the(CB.q.coord({}).rows.find(r => r.taskId === 'K104'));
  has(J(p.ask) + J(p.plan), '计划不变');
});
t('返修 4 没关联 RR 的单列一行；关联以后就没了；封版那天写在“确认上车”里', () => {
  m('h1');
  const rr = () => rows().find(r => r.kind === 'rr' && r.shifts.includes('am-9.3'));
  eq(the(rr()).title, '离线消息补拉未关联 RR');
  const d = list(st().demands).find(x => x.name === '离线消息补拉');
  go(d!.by!, 'demand.bindRR', { demandId: d!.id }, { rrNo: 'RR-7777' });
  CB.store.setMe('dm');
  ok(!rr());
  m('h2');
  ok(!/RR/.test(row('board:am-9.3').why));
  m('h2');
  list(st().demands).find(x => x.name === '离线消息补拉')!.rr = null;
  has(row('board:am-9.3').why, '1 个未关联 RR');
});
t('返修 11 版本页写几个班次进行中、哪一班待发布', () => {
  const run = (me: Id) => {
    CB.store.setMe(me);
    return CB.q.timeline({
      trainIds: list(st().trains).filter(k => k.status !== '归档' && CB.runs(st(), st().people[me], k.id)).map(k => k.id)
    }).run;
  };
  m('h1');
  eq(run('dm'), '6 个班次进行中，8.5.1 待发布');
  m('m1');
  eq(run('dmb'), '暂无班次进行中');
  m('h2');
  eq(run('dm'), '6 个班次进行中，8.6 待发布');
  const a = (i: Id) => the(CB.q.shift(i)).actual;
  m('h1');
  eq([a('im-9.2'), a('am-9.4')].map(q => q && [q.from, q.to, q.n]), [[D(2, 18), D(3, 4), 3], null]);
});
const promise = () => {
  m('m4');
  const id = sync('c-cle');
  go('dma', 'work.ask', { taskId: id, all: true });
  return [
    id,
    go('dlb', 'work.reply', { taskIds: [id] }, v => ({
      onlyReply: true,
      items: v.items.map(i => ({ ...i, assign: null, readyOn: D(3, 9) }))
    }))
  ] as const;
};
t('返修 12 答应了 3 月 9 日，从回执、首页、团队页、批量分配进去，默认的人都赶得上；没保存就不占人', () => {
  const [id, r] = promise();
  CB.store.setMe('dlb');
  eq(more(r), { type: 'task.assign', payload: { taskId: id } });
  const f = CB.act.form('task.assign', { taskId: id });
  eq([f.vals.people, f.vals.ratio, f.opts.byText], [[ONE, TWO], 100, '按已回复的 3 月 9 日推荐']);
  const pv = CB.act.preview('task.assign', { ...f.vals, taskId: id });
  eq([pv.rows![0].dates, pv.warnings], ['3 月 4～9 日', []]);
  for (const v of [
    CB.act.form('task.assign', { taskId: id }).vals,
    CB.act.form('task.assignMany', {}).vals.items.find(i => i.taskId === id),
    CB.act.form('task.assignMany', { taskIds: [id] }).vals.items[0]
  ]) eq([v!.people, v!.ratio, v!.startOn], [[ONE, TWO], 100, D(3, 4)]);
  eq([T(id).state, T(id).people, used(ONE, D(3, 4)), used(TWO, D(3, 4))], ['等分配', [], 0, 0]);
});
t('返修 12 推荐的人没空、又没人能补：照平常挑，但要提醒比答过的晚几天；照样能存，开发经理收到一条', () => {
  const [id] = promise();
  go('dlb', 'leave.add', { personId: TWO }, { from: D(3, 4), to: D(3, 9) });
  CB.store.setMe('dlb');
  const f = CB.act.form('task.assign', { taskId: id }), warn = '按此安排，3 月 12 日可联调，比已回复的 3 月 9 日晚 3 天';
  eq(f.vals.people, [ONE]);
  eq(CB.act.preview('task.assign', { ...f.vals, taskId: id }).warnings[0], warn);
  const w = CB.act.form('task.assignMany', { taskIds: [id] }).vals;
  has(CB.act.preview('task.assignMany', w).warnings[0], warn);
  const n = st().notices.length;
  go('dlb', 'task.assign', { taskId: id });
  eq(st().notices.slice(n).filter(q => q.to === 'dma').map(q => q.text), ['云服务组已安排人员：消息同步 · CloudE 预计 3 月 12 日可联调，比已回复的 3 月 9 日晚 3 天']);
  promise();
  CB.store.setMe('dlb');
  eq(
    CB.act.preview('task.assign', {
      ...CB.act.form('task.assign', { taskId: id }).vals,
      taskId: id,
      people: [ONE],
      count: 1,
      ownerId: ONE
    }).warnings[0],
    warn, '自己改选别人，同样提醒'
  );
});
/* 第二批（2026-12-24）守住的几件。at1：某个起点推到某天，换成某人 */
const at1 = (id: string, day: Day | null, me: Id) => {
  CB.store.loadScene(id);
  if (day && day > st().today) {
    CB.store.setMe('dm');
    CB.store.advanceTo(day);
  }
  CB.store.setMe(me);
};
// 行里有班次就有日期；方案都打得开
const whole = (where: string) => {
  for (const r of rows()) {
    ok(r.shifts.length ? r.date : ['split', 'train'].includes(r.kind), `${where} ${r.title} 没有日期或班次`);
    if (r.plan) ok(CB.q.bossPlan(r.id), `${where} ${r.title} 方案打不开`);
    for (const q of r.items || []) ok(q.date && (!q.plan || CB.q.bossPlan(q.id)), `${where} ${q.title}`);
  }
};
t('返修 13 有班次的行都有日期，方案都打得开：全部起点，h1 推到 3 月 11 日、16 日、4 月 13 日；多语言适配写 9.5、5 月 13 日', () => {
  EVERY((id, p, b) => {
    if (b) whole(`${id} ${p.name}`);
  });
  for (const day of [D(3, 11), D(3, 16), D(4, 13)])
    for (const me of ['dma', 'dmb', 'dm']) {
      at1('h1', day, me);
      whole(`h1 ${day} ${me}`);
    }
  m('m8');
  eq(line(the(rows().find(r => /与产品期望不符/.test(r.title)))).slice(0, 4), [D(5, 13), '封版', '多语言适配与产品期望不符', 'Android · 9.5']);
});
t('返修 13 补充：就绪日过了写回复的那天，候选班次标明候选，别的火车的截止日不算到自己头上；请人重新确认，不要求过去的日期', () => {
  at1('h1', D(3, 16), 'dm');
  const r = row('stale:K9021'), p = planOf(r.id);
  eq([...line(r).slice(0, 4), r.cand], [D(3, 12), '就绪，已过', '协调消息同步 CloudE', 'A · 4 月班', { 'ta-4': '原期望 3 月班已封版' }]);
  eq([p.least, the(p.all).map((w, i) => [the(p.cols)[i].plan, the(w.say).by])], [
    null,
    [['原期望 3 月班，已封版；候选 4 月班', '选定班次后计算'], ['期望 3 月班，未排期', '3 月 15 日，已过']]
  ]);
  const a = the(the(p.table).rows[0].acts[0].act);
  eq([a.label, CB.act.form(a.type, a.payload).vals.wantBy], ['请云服务组重新确认', null]);
  ok(!act('dm', a.type, a.payload, { wantBy: D(3, 15) }).ok, '手工填过去的也不收');
  const n = st().notices.length, got = go('dm', a.type, a.payload);
  eq([got.title, T('K9021').asks.pop()!.wantBy], ['已请云服务组重新确认，等待组长回复', null]);
  eq(st().notices.slice(n).map(q => q.text), ['开发经理丁请云服务组重新确认：消息同步 · CloudE 开发。原回复的 3 月 12 日已过，请重新确认就绪日']);
  at1('h1', D(3, 16), 'dm');
  go('dm', a.type, a.payload);
  CB.store.setMe('dlb');
  const f = CB.act.form('work.reply', { taskIds: ['K9021'] });
  eq([f.vals.items[0].readyOn, f.vals.items[0].reason], [D(3, 24), '']);
  eq(go('dlb', 'work.reply', { taskIds: ['K9021'] }).title, '已调整就绪日：消息同步 · CloudE 开发，3 月 24 日可联调');
});
t('返修 13 补充：推到 3 月 11 日、16 日、24 日、4 月 13 日，每个人首页上的请求、提醒，默认日期不早于今日；照默认发出去，组长收到的也一样', () => {
  let n = 0;
  for (const [id, days] of [['h1', [D(3, 11), D(3, 16), D(3, 24), D(4, 13)]], ['m4', [D(3, 11), D(3, 16)]], ['h2', [D(3, 24)]]] as const)
    for (const day of days)
      for (const me of ['dma', 'dmb', 'dm']) {
        at1(id, day, me);
        const asks = new Map<string, Payload<'work.ask'>>(),
          put = (a?: Btn | null) => a && a.ok !== false && a.type === 'work.ask' && asks.set(J(a.payload), a.payload);
        for (const r of rows()) {
          put(r.act);
          put(r.also);
          const p = r.plan && CB.q.bossPlan(r.id);
          if (p) {
            put(p.remind);
            for (const w of (p.table || { rows: [] }).rows) w.acts.forEach(q => put(q.act));
          }
        }
        for (const p of asks.values()) {
          if (!CB.act.can('work.ask', p).ok) continue;
          n++;
          const f = CB.act.form('work.ask', p), k = st().notices.length, now = st().today;
          ok(!f.vals.wantBy || f.vals.wantBy >= now, `${id} ${day} ${f.title} ${f.vals.wantBy}`);
          go(me, 'work.ask', p);
          CB.store.setMe(me);
          for (const i of p.taskIds || [p.taskId!]) for (const q of T(i).asks || []) if (q.on === now) ok(!q.wantBy || q.wantBy >= now);
          for (const q of st().notices.slice(k))
            for (const [, mm, dd] of q.text.matchAll(/(?:希望|能否在) (\d+) 月 (\d+) 日/g)) ok(D(+mm, +dd) >= now, q.text);
        }
      }
  ok(n > 20, `只查到 ${n} 个`);
});
t('返修 14 组退回以后和没分工一样：经理各看到一行，排期页写待估算；SE 改派、新的组接单以后恢复', () => {
  m('m4');
  const id = sync('c-cle'),
    d = T(id).demandId,
    plan = () => {
      CB.store.setMe('dma');
      return the(CB.q.plan({}).rows.find(q => q.demandId === d)).targets.map(k => !!k.study.shiftId);
    },
    gone = (who: Id) => seen(who).filter(x => /已退回/.test(x));
  for (const g of ['gta', 'gtb'])
    go(st().groups[g].leadId!, 'work.reply', { taskIds: mine(d).filter(k => k.groupId === g).map(k => k.id) }, v => ({
      onlyReply: true,
      items: v.items.map(i => ({ ...i, assign: null, pd: 2 }))
    }));
  go('dlb', 'work.reply', { taskIds: [id] }, v => ({
    items: v.items.map(i => ({ ...i, how: '退回', reason: '不属于本组职责', readyOn: null, assign: null }))
  }));
  for (const who of ['dma', 'dmb']) {
    eq(gone(who), ['消息同步：CloudE 已退回，待重新分工'], who);
    eq([the(rows().find(r => r.kind === 'split')).who, rows().some(r => r.kind === 'plan')], ['SE 1', false]);
  }
  eq(plan(), [false, false], '最早可排写“待估算”');
  // 客户端组还没关联 CloudE：开发经理先补上，SE 才能改派过去
  go('dma', 'comp.edit', { componentId: 'c-cle' }, v => ({ devGroups: [...v.devGroups, 'gcl'] }));
  has(J(card('ta-3').lines), '消息同步：CloudE 已退回，待重新分工');
  go('se1', 'work.split', { demandId: d }, v => ({ rows: v.rows.map(k => (k.id === id ? { ...k, groupId: 'gcl' } : k)) }));
  go('dla', 'work.reply', { taskIds: [id] }, v => ({ onlyReply: true, items: v.items.map(i => ({ ...i, assign: null, pd: 2 })) }));
  for (const who of ['dma', 'dmb']) eq(gone(who), []);
  eq(plan(), [true, true]);
  ok(!/已退回/.test(J(B1())));
});
t('返修 15 全部起点、每位开发经理：右边列的超负荷的人，等于用占用重新数出来的，一个不漏', () => {
  EVERY((id, p, b) => {
    if (!b) return;
    const c = C(),
      my = (g: Target) => g && !g.withdrawn && !g.released && CB.runs(st(), st().people[p.id], g.trainId),
      until = CB.base.max(list(st().tasks).filter(CB.isOpen).map(k => c.task[k.id].end)),
      days = c.cal.range(st().today, until || st().today);
    const want = list(st().people)
      .filter(q => days.some(d => {
        const y = c.pday(q.id, d);
        return y.over > 0 && y.items.some(i => i.taskId && CB.isOpen(T(i.taskId)) && T(i.taskId).serves.some(k => my(G(k))));
      }))
      .map(q => q.id),
      got = rows().flatMap(r => [...(r.kind === 'over' && !/^fix:/.test(r.id) ? the(r.people) : []), ...(r.helper ? r.helper.eased : [])]);
    eq([...new Set(got)].sort(), want.sort(), `${id} ${p.name}`);
  });
});
t('返修 15 登记合入以后，测试还会晚的照写；返修没确认，把人换下来也留着一行', () => {
  m('m6');
  eq(seek('board:am-9.3'), undefined);
  const merge = the(row('merge').act);
  go('dm', merge.type, merge.payload);
  CB.store.setMe('dm');
  ok(!rows().some(r => r.kind === 'late'));
  ok(rows().some(r => r.kind === 'lag' && /多端同步/.test(J(r))), J(rows().map(r => r.title)));
  m('h1');
  go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6', reason: '开发 3 要处理返修' });
  CB.store.setMe('dm');
  ok(rows().some(r => r.title === '图片压缩返修待开发 3 确认'), J(rows().map(r => r.title)));
});
t('返修 16 兼组长的：不请自己提前、不提醒自己，“调整投入”还在；同一项任务上下只有一条', () => {
  const as = (g: Id) => {
    CB.store.loadScene('h1');
    Object.assign(st().people.dm, { roles: ['开发经理', '开发组长'], groupId: g });
    st().groups[g].leadId = 'dm';
    CB.store.setMe('dm');
  },
    labels = (id: string) => the(planOf(id).table).rows.flatMap(w => w.acts).map(a => a.act && a.act.type),
    once = () => {
      const up = rows().flatMap(r => [r, ...(r.items || [])]).flatMap(r => [r.task, ...(r.tasks || [])]).filter(Boolean), low = CB.q.home('dm', 'rest');
      for (const i of [...low.todo, ...low.watch]) {
        const q: { taskId?: Id } = i.act?.payload ?? {};
        ok(!q.taskId || !up.includes(q.taskId), i.title);
      }
    };
  as('gsv');
  for (const id of ['coord:K9021', 'coord:K104']) ok(!labels(id).includes('work.ask'), id);
  ok(labels('coord:K104').includes('task.ratio'));
  once();
  m('h1');
  ok(labels('coord:K104').includes('task.ratio'), '不兼组长的也有');
  as('gcl');
  once();
  const r = row('quiet:D12');
  eq([the(r.act).label, the(r.also).label], ['接单', '提醒测试一组']);
  const n = st().notices.length, x = go('dm', 'work.ask', the(r.also).payload);
  has(x.title, '已提醒测试一组');
  ok(!/客户端组/.test(J(x)));
  eq([...new Set(st().notices.slice(n).map(q => q.to))], [st().groups.gta.leadId]);
});
t('返修 18 每一班的目标数，首页、版本页、班次页是同一个；排期页上还没分工的目标，首页都有', () => {
  EVERY((id, p, b) => {
    if (!b) return;
    for (const k of b.trains.flatMap(q => [...q.shifts, ...q.off]))
      eq(k.total, the(CB.q.shift(k.shiftId)).nums.targets, `${id} ${k.name}`);
    const c = C(),
      board = new Set(
        rows().filter(r => ['one', 'board', 'save'].includes(r.kind)).flatMap(r => CB.toBoard(c, r.shifts[0]).map(q => q.id))
      ),
      up = new Set(
        rows().filter(r => r.kind === 'split').flatMap(
          r => [...(r.ids || []), ...(/^split:/.test(r.id) ? c.targetsOfDemand(r.id.slice(6)).map(q => q.id) : [])]
        )
      );
    for (const g of list(st().targets).filter(
      g => c.live(g) && !g.merged && CB.runs(st(), st().people[p.id], g.trainId) && !c.work(g.id).length
    )) ok(up.has(g.id) || board.has(g.id), `${id} ${p.name} ${S().target(g.id)}`);
  });
});
t('返修 19 同组超负荷、要办的一样的收成一行；同一项任务只在一行里', () => {
  at1('h1', D(3, 11), 'dm');
  const l = rows(), over = l.filter(r => r.kind === 'over' && /客户端组/.test(r.title));
  eq(new Set(over.map(r => r.tab)).size, over.length, '同一个页签里一个组只有一行');
  const ids = l.flatMap(r => r.items || [r]).filter(r => r.kind === 'late').map(r => r.task);
  eq(new Set(ids).size, ids.length);
  ok(B1().rows.today.length <= 8, String(B1().rows.today.length));
});
t('“合入待确认”只指开发已完成、还没登记：班次页分组、行内状态、首页待办都照这个', () => {
  const done = (id: Id) => {
    const l = C().work(id).filter(k => k.phase !== '测试');
    return C().work(id).length > 0 && !l.some(CB.isOpen);
  };
  for (const { id: sc } of CB.store.scenes()) {
    CB.store.loadScene(sc);
    CB.store.setMe('adm');
    for (const g of list(st().targets).filter(g => C().live(g) && !g.merged))
      eq(S().mergeWord(g.id) === '合入待确认', done(g.id), `${sc} ${g.id}`);
    for (const k of list(st().shifts)) {
      const q = the(CB.q.shift(k.id));
      for (const x of q.groups)
        for (const r of x.items)
          if (x.key === 'open') ok(done(r.id), `${sc} ${k.id} ${r.id}`);
          else if (x.key === 'dev') ok(!done(r.id), `${sc} ${k.id} ${r.id}`);
    }
  }
});

noBadText();
