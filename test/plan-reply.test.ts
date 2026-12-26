// 回复、分配、改日子以后各处说的一样
import {
  C, CB, D, G, J, S, T, act, done, eq, fresh, go, has, list, lookRR, lookVer, no, noBadText, ok, quietly, st, t, used,
  type Case, type Doing, type Any
} from './support/plan-check.ts';
import type { Day, Id, Receipt } from '../src/plan/types.ts';
import type { FormFor } from '../src/plan/ops.ts';
import {
  both, CLOUD, coord, errText, home, m, MAIN, need, others, reply, run, said, SCENES, sync, syncTests, testOf, tg
} from './support/plan-line.ts';

CB.store.reset();
fresh();
go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
t('加 39 前面的还没答，接单那行写整句“前面的……还没回复”；按人数算的组说“定人数”，按人算的照旧说“定人”', () => {
  m('m3');
  const k = testOf('c-afc'), front = '客户端组尚未确认 AndroidForC 的提测日期';
  CB.store.setMe('tlb');
  eq([CB.say.front(T(k)), CB.act.form('work.reply', { items: [{ taskId: k, pd: 2 }] }).opts.rows[0].front], [front, front]);
  for (const [w, id, pd] of [['dlb', sync('c-cle'), 7], ['dla', sync('c-afc'), 3], ['tlb', k, 2]] as const)
    go(w, 'work.reply', { items: [{ taskId: id, pd }] }, v => ({ onlyReply: true, items: v.items.map(q => ({ ...q, assign: null })) }));
  CB.store.setMe('tlb');
  const a = S().hand(T(k)),
    it = CB.q.home().todo.find(q => q.code === 'assign')!,
    at = CB.q.replies({})!,
    f = CB.act.form('task.assign', { taskId: k });
  has(a.word, '待安排人数');
  has(it.title, '安排人数');
  eq(it.act!.label, '安排人数');
  has(f.title, '安排人数：');
  eq(at.piles[1].name, '已接单，待安排人数');
  eq(CB.act.form('task.assignMany', { taskIds: [k] }).opts.rows[0].mode, '人数');
  go('tlb', 'task.assign', { taskId: k }, v => ({ ...v, reason: '先占上' }));
  eq(CB.act.name('task.assign', { taskId: k }), '调整人数');
  eq(S().man('gta'), '定人');
});
t('加 40 上级待核实写谁、哪天取的时候看不到；看得到了给“引入”；没取过的 RR 不拿“全部”的日子顶；没接平台不出按版本引入，没有 SR 不提 SR', () => {
  fresh('noauth');
  go('se1', 'import.version', { shiftId: 'tc-3' });
  CB.store.setMe('dm');
  const l = () => Object.fromEntries(CB.q.orphans().map(r => [r.no, r]));
  let q = l();
  eq(
    [q['SR-9013'].text, q['SR-9012'].name, q['SR-9012'].text, q['SR-9013'].act!.type],
    ['SR-9013：3 月 4 日由 SE 1 获取时，无权查看上级 RR-9009', '无权查看的 SR（断网续传接口的上级）', 'SR-9012：3 月 4 日由 SE 1 获取时，无权查看该 SR，仅取得其下的 AR', 'up.bind']
  );
  ok(!/你/.test(J(Object.values(q).map(r => r.text))));
  CB.store.setSourceMode('normal');
  go('se1', 'source.refresh', { scope: 'all' });
  q = l();
  eq([q['SR-9013'].text, q['SR-9013'].act!.label, q['SR-9013'].act!.payload], ['SR-9013：上级为 RR-9009 接口限流，尚未引入', '引入', { rrNo: 'RR-9009' }]);
  eq(q['SR-9014'].text, 'SR-9014：未填写上级');
  fresh();
  go('pm1', 'demand.create', {}, v => ({
    ...v,
    name: '夜间免打扰',
    rr: 'RR-7777',
    contents: [{ name: '夜间免打扰', targets: [{ trainId: 'tc', shiftId: null, date: null }] }]
  }));
  const d = list(st().demands).find(k => k.name === '夜间免打扰');
  eq([CB.q.demand(d!.id)!.tree.last, CB.q.demand('D1')!.tree.last.on], [null, D(3, 1)]);
  eq(CB.q.demand('D1')!.tree.srs[0].ars[0].peopleText, '开发 4，测试：测试 1');
  CB.store.setMe('dm');
  const now = (ids: Id[]) => CB.act.form('target.merge', { targetIds: ids }).now[0],
    bare = list(st().targets).find(k => C().live(k) && !list(st().srs).some(r => r.demandId === C().demandOf(k.id).id))!.id;
  eq([now([bare]), now(['T3'])], ['请确认交付目标所需的代码已全部合入', '请确认交付目标所需的代码已全部合入，包括关联的全部 SR']);
  CB.store.setMe('se1');
  const has1 = () => CB.q.home().links.some(k => k.label === '按部件版本引入');
  eq(has1(), true);
  go('adm', 'source.toggle', {});
  CB.store.setMe('se1');
  eq(has1(), false);
});
t('加 41 定上车选“不上”，默认先不改计划：正式计划不动，记下一候选；自己点“改到”才改', () => {
  CB.store.loadScene('s8');
  CB.store.setMe('dm');
  const f = () => CB.act.form('shift.board', { shiftId: 'am-9.3' }),
    off = (o: object = {}) => (v: FormFor<'shift.board'>['vals']) => ({
      items: v.items.map(i => (i.targetId === 'T10' ? { ...i, how: '不上' as const, ...o } : { ...i, how: '先不定' as const })),
      reason: '没做完'
    }),
    i = f().vals.items.find(k => k.targetId === 'T10')!;
  ok(f().vals.items.every(k => k.nextId === null));
  ok(f().opts.bulk!.items.every(k => k.how === '不上' && k.nextId === null));
  eq(i.candId, 'am-9.4');
  eq(f().opts.rows.find(r => r.id === 'T10')!.stay, '暂不调整计划，当前计划仍为 9.3，待调整。下一候选班次 9.4');
  const n = G('T10').plans.length, r = go('dm', 'shift.board', { shiftId: 'am-9.3' }, off());
  eq(
    [G('T10').plan, G('T10').plans.length, G('T10').misses.slice(-1)[0].nextId, G('T10').misses.slice(-1)[0].candId],
    ['am-9.3', n, null, 'am-9.4']
  );
  has(r.changes.join('；'), '离线消息补拉 · Android 主线未随 9.3 上车，暂不调整计划，当前计划仍为 9.3，待调整。下一候选班次 9.4');
  const w = CB.sealTodo(C()).find(q => q.code === 'replan');
  has(w!.title, '离线消息补拉 · Android 主线未随 9.3 上车，后续班次待定');
  eq(
    [w!.why, CB.q.plan({}).rows.flatMap(r => r.targets).find(k => k.id === 'T10')!.missed!.text],
    ['没做完。下一候选班次 9.4', '未随 9.3 上车：没做完。下一候选班次 9.4']
  );
  has(st().notices.filter(q => q.to === C().demandOf('T10').by).pop()!.lines!.join('；'), '下一候选班次 9.4');
  CB.store.loadScene('s8');
  go('dm', 'shift.board', { shiftId: 'am-9.3' }, off({ nextId: 'am-9.4' }));
  eq(G('T10').plan, 'am-9.4');
});
t('加 42 封了版的班次，不再按它报晚几天；要办的只剩“封版了，还有几个没定”', () => {
  for (const [k, day] of [['m3', 10], ['m3', 15], ['m4', 19], ['m3', 29], ['s4', 29]] as const) {
    CB.store.loadScene(k);
    CB.store.advanceTo(D(3, day));
    for (const q of CB.coord(C())) {
      for (const w of q.miss) ok(!w.shiftId || C().shift[w.shiftId].seal > st().today, `${k} 3 月 ${day} 日 ${q.title}`);
      if (q.kind === '期望') ok(q.targetIds.every(i => !G(i).plan || C().shift[G(i).plan!].seal > st().today), q.title);
    }
  }
  m('m3');
  CB.store.setMe('dma');
  const has1 = () => CB.q.home().todo.filter(q => /通知设置接口开发/.test(q.title)).length,
    board = () => CB.q.home().todo.filter(q => q.code === 'board' && /火车 A · 3 月班/.test(q.title));
  CB.store.advanceTo(D(3, 29));
  eq(has1(), 0);
  eq([board().length, board()[0].act!.type], [1, 'shift.board']);
  has(board()[0].title, '火车 A · 3 月班：1 个目标待确认上车');
  has(board()[0].why, '已封版。');
  has(board()[0].why, '通知设置');
  ok(!CB.q.coord({}).rows.some(r => /通知设置接口/.test(r.title)));
});
t('加 43 产品首页：组里答的日子对不上，写一条谁说哪天、晚几天、谁在协调；对上了自己没了', () => {
  m('m4');
  CB.store.setMe('pm1');
  const l = () => CB.q.home().watch.filter(q => q.code === 'said').map(q => [q.title, q.why, q.tone]);
  eq(l(), [['消息同步 · 火车 A：有延期风险', '云服务组的联调计划晚于截止日（3 月 9 日）3 天，待开发经理甲协调。火车 B 暂不受影响', 'warn']]);
  eq(CB.q.home().watch.filter(q => q.id === `target:${tg('ta')}`).length, 1, '一个目标只有一条');
  m('m5');
  CB.store.setMe('pm1');
  eq(l(), []);
  for (const k of CB.store.scenes()) {
    CB.store.loadScene(k.id);
    for (const p of list(st().people).filter(p => p.roles.includes('产品'))) {
      CB.store.setMe(p.id);
      for (const q of CB.q.home().watch.filter(q => q.code === 'said')) {
        const id = q.id.slice(7);
        ok(C().demandOf(id).by === p.id && G(id).expect && CB.coord(C()).some(w => w.miss.some(z => z.targetId === id)), q.title);
        ok(q.title.length <= 34 && q.why.length <= 58, q.title);
      }
    }
  }
});
t('加 44 “对不上期望”只算日子真不一样的；只是没分工的不算，照样写一句', () => {
  m('m2');
  CB.store.setMe('dma');
  const all = (o: object = {}) => CB.q.plan(o).rows.flatMap(r => r.targets), one = all().filter(k => k.demand === '消息同步');
  eq(one.map(k => k.compare.code), ['范围缺失', '范围缺失']);
  const d = all({ only: 'dispute' });
  eq([d.map(k => k.name), CB.q.plan({}).counts.dispute], [['多语言适配 · Android 主线'], 1]);
  fresh();
  go('dm', 'shift.patch', { trainId: 'am' }, { reason: '修闪退' });
  const k = list(st().shifts).filter(q => q.trainId === 'am' && q.kind === '补丁').pop()!.id,
    d0 = list(st().demands).find(q => q.name === '群聊基础能力')!.id;
  go('pm1', 'content.add', { demandId: d0 }, v => ({ ...v, name: '群公告闪退修复', targets: [{ trainId: 'am', shiftId: k, date: null }] }));
  const g = list(st().targets).find(q => st().contents[q.contentId].name === '群公告闪退修复')!.id;
  go('dm', 'plan.set', { items: [{ targetId: g }] }, { items: [{ targetId: g, shiftId: k }] });
  CB.store.setMe('dm');
  eq([all().find(q => q.id === g)!.compare.code, all({ only: 'dispute' }).some(q => q.id === g)], ['范围缺失', false]);
  go('pm1', 'target.expect', { targetId: g }, { shiftId: null, date: D(3, 5) });
  CB.store.setMe('dm');
  eq([all().find(q => q.id === g)!.compare.code, all({ only: 'dispute' }).some(q => q.id === g)], ['日期分歧', true], '没分工、日子又真晚了的，照样算');
});
t('加 45 今天新发来的接单排同类最前、不折；折起来只剩一件的直接摆出来', () => {
  CB.store.loadScene('s4');
  CB.store.setMe('tl');
  eq(CB.q.home().todo.filter(q => q.code === 'reply')[0].title, 'Android 语音转文字测试：待接单');
  SCENES(sc => {
    for (const p of list(st().people).filter(p => p.active && p.roles.length)) {
      CB.store.setMe(p.id);
      const h = CB.q.home();
      for (const l of [h.todo, h.watch, h.doing]) {
        ok(l.every(q => q.more !== 1), `${sc} ${p.name}`);
        const r = l.filter(q => q.code === 'reply' && q.tone !== 'bad'), n = r.filter(q => q.isNew).length;
        ok(r.slice(0, n).every(q => q.isNew), `${sc} ${p.name}`);
      }
      for (const g of list(st().groups).filter(g => g.leadId === p.id))
        for (const t of list(st().tasks).filter(t => t.groupId === g.id && t.sentOn === st().today && S().hand(t).code === '等接单'))
          ok(h.todo.some(q => q.id === `reply:${g.id}:${t.demandId}`), `${sc} ${p.name} 首屏没有 ${t.name}`);
    }
  });
});
t('加 46 改一列火车的班次、部件版本、常用部件、管理人，告诉这一列其余的管理人；自己不告诉自己，只有一个人管就没人可告诉', () => {
  const said: Doing<Record<Id, string[] | undefined>> = (...a: Any) => {
    const n = st().notices.length;
    (go as (...a: Any) => Receipt)(...a);
    return Object.fromEntries(st().notices.slice(n).map(q => [q.to, q.lines]));
  },
    L = '开发经理甲调整了火车 B';
  fresh();
  let q;
  q = said('dma', 'shift.edit', { shiftId: 'tb-3' }, { testDays: 2, reason: '提前测完' });
  eq([q.dmb, q.dma], [[L + ' 的 3 月班：全量测试天数 3 → 2；封版日 3 月 19 日 → 3 月 22 日'], undefined]);
  q = said('dma', 'version.map', { shiftId: 'tb-3' }, v => ({ rows: v.rows.map((r, i) => (i ? r : { ...r, lead: 5 })) }));
  has(q.dmb![0], L + ' 的 3 月班部件版本：');
  q = said('dma', 'shift.add', { trainId: 'tb' });
  has(q.dmb![0], '开发经理甲新增了火车 B 的 7 月班');
  q = said('dma', 'shift.patch', { trainId: 'tb' }, { reason: '修问题' });
  has(q.dmb![0], '开发经理甲新增了火车 B 的补丁班次 2 月班补丁');
  const cut = said('dma', 'shift.remove', { shiftId: list(st().shifts).filter(k => k.trainId === 'tb' && k.kind === '补丁').pop()!.id });
  has(cut.dmb![0], '开发经理甲删除了火车 B 的 2 月班补丁');
  q = said('dma', 'train.scope', { trainId: 'tb' }, v => ({ components: v.components.slice(0, -1) }));
  has(q.dmb![0], L + ' 的常用部件：');
  q = said('dma', 'train.edit', { trainId: 'tb' }, v => ({ managers: [...v.managers, 'dm'] }));
  eq([q.dmb, q.dm], [[L + '：新增管理人开发经理丁'], ['管理人已变更：你已成为火车 B 的管理人，与开发经理甲、开发经理乙共同管理']], '刚加进来的只说一句');
  eq(Object.keys(said('adm', 'train.edit', { trainId: 'tb' }, { testPd: 5 })).sort(), ['dm', 'dma', 'dmb']);
  eq(said('dma', 'shift.add', { trainId: 'ta' }), {});
  // 排期、定上车、发布：待办从另一个管理人那里消失，告诉他谁办的，一次一句
  m('m5');
  const b = tg('tb'),
    a = tg('ta'),
    to = (id: Id, shiftId: Id) => ({ items: [{ targetId: id, shiftId }], reason: '挪一下' }),
    P = (id: Id) => ({ items: [{ targetId: id }] });
  eq(said('dma', 'plan.set', P(b), to(b, 'tb-4')).dmb, ['开发经理甲已调整计划：消息同步 · 火车 B，3 月班 → 4 月班']);
  eq(said('dma', 'plan.set', P(b), to(b, 'tb-3')).dmb!.length, 1);
  eq(said('dma', 'plan.set', P(a), to(a, 'ta-4')).dmb, undefined, '只归甲管的列，不告诉乙');
  eq(said('dmb', 'plan.set', P(b), to(b, 'tb-4')).dma, ['开发经理乙已调整计划：消息同步 · 火车 B，3 月班 → 4 月班']);
  m('m7');
  CB.store.advanceTo(D(3, 19));
  eq(
    said('dma', 'shift.board', { shiftId: 'tb-3' }, v => ({ items: v.items.map(i => ({ ...i, how: '不上' })), reason: '代码没合齐' })).dmb,
    ['开发经理甲已保存上车安排：火车 B · 3 月班，本班不上车 1 个']
  );
  CB.store.advanceTo(D(3, 31));
  eq(said('dma', 'shift.release', { shiftId: 'tb-3' }).dmb, ['开发经理甲已确认发布：火车 B · 3 月班']);
});
t('加 47 3 月 1 日那次刷新在记录里，再刷一次还在；请提前的那句话跟着日子走', () => {
  fresh();
  eq(st().refresh.runs.map(k => [k.on, k.scope, k.by]), [[D(3, 1), '全部', 'se1']]);
  go('se1', 'source.refresh', { scope: 'all' });
  eq(CB.q.source().runs.map(k => k.on), [st().today, D(3, 1)]);
  eq(new Set(st().refresh.runs.map(k => k.id)).size, 2);
  const ask = (day: Day, text?: string) => {
    m('m4');
    const id = sync('c-cle');
    CB.store.setMe('dma');
    const f = CB.act.form('work.ask', { taskId: id });
    eq(f.vals.wantBy, D(3, 9));
    has(f.vals.text, '3 月 9 日');
    go('dma', 'work.ask', { taskId: id }, { wantBy: day, ...(text ? { text } : {}) });
    return T(id).asks.slice(-1)[0].text;
  };
  const a = ask(D(3, 8));
  ok(a.includes('3 月 8 日') && !a.includes('3 月 9 日'), a);
  has(ask(D(3, 9)), '3 月 9 日');
  eq(ask(D(3, 8), '越早越好'), '越早越好');
});
t('加 48 这一班有风险，各处都不写“各组都按期接了”；封版前几天，记合入只说一条', () => {
  for (const sc of ['m1', 'm5', 'm6', 's7', 's9']) {
    m(sc);
    CB.store.setMe('adm');
    for (const k of list(st().shifts)) {
      const o = CB.q.shift(k.id)!;
      if (o.take && /有风险|预计延期/.test(o.line))
        ok(!/按期接/.test(o.take.text) && o.take.tone !== 'ok', `${sc} ${o.name}：${o.line}，却写${o.take.text}`);
    }
  }
  m('m6');
  CB.store.setMe('dma');
  const o = CB.q.shift('ta-3')!;
  eq(o.take.note, '已派发的组均已接单');
  eq([o.take.text, o.take.tone], ['1 个目标有风险', 'warn']);
  ok('tip' in o.take);
  has(o.take.tip, '无余量');
  const l = CB.q.home().todo.filter(q => ['seal', 'merge'].includes(q.code));
  eq(l.map(q => [q.title, q.why]), [['火车 A · 3 月班：将于 3 月 15 日封版', '通知设置、消息同步：合入待确认']]);
  CB.store.setMe('dm');
  eq(CB.q.home().todo.filter(q => q.code === 'merge').map(q => q.title), ['消息搜索 · iOS 主线：任务已完成，合入待确认'], '离封版还有几天的照旧单列');
});
t('加 49 平台带的人没空，不说成组里没人；组里换个人能更早，写出来', () => {
  const why = (d: string) => {
    const t = tk(d);
    return CB.whyOf(S(), C(), CB.trial(C(), [t!.id])[0]);
  },
    tk = (nm: string) => list(st().tasks).find(t => S().taskFull(t.id).includes(nm));
  m('m3');
  eq(why('隐私授权接口开发'), 'DevOps 指定的开发 5 最早可从 3 月 15 日开始，改由开发 10 负责可提前至 3 月 10 日');
  eq(why('iOS 多语言开发'), 'DevOps 指定的开发 8 最早可从 3 月 10 日开始', '换谁都不更早，不写');
  has(why('Android 置顶与免打扰测试'), '组内最早 3 月 18 日有可用人力');
});
t('加 54 “换某某能提前到哪天”：照这句换人，从他排得下的那天开始，保存以后就是那天，不超出、不用写原因', () => {
  let n = 0;
  for (const [sc, id, who, to] of [
    ['m5', 'K109', 'dev12', D(3, 15)],
    ['m5', 'K1102', 'dev12', D(3, 17)],
    ['m3', 'K1302', 'dev10', D(3, 10)]
  ]) {
    m(sc);
    CB.store.setMe(st().groups[st().tasks[id].groupId!].leadId!);
    const f = CB.act.form('work.reply', { taskIds: [id] }),
      i = f.vals.items[0],
      p = CB.q.candidates(id, { pd: i.pd!, ratio: i.assign!.ratio, count: 1, startOn: null }).find(q => q.id === who)!;
    has(f.opts.rows[0].why, S().sp(`改由${S().person(who)}负责可提前至 ${S().date(to)}`));
    const pv = CB.act.preview('work.reply', {
      ...f.vals,
      items: [{ ...i, assign: { ...i.assign, people: [who], ownerId: who, startOn: p.ok ? p.start : p.fitFrom } }]
    });
    eq([pv.rows![0].readyOn, pv.rows![0].assign!.ok, !!pv.needReason], [to, true, false]);
    n++;
  }
  eq(n, 3);
});
t('加 50 平台来的 SR 还没选给哪几列用：分工页不再多带一条，补选以后也还是那几条', () => {
  m('m2');
  const d = MAIN().d();
  go('pm1', 'demand.bindRR', { demandId: d, rrNo: 'RR-9001' }, { serveTrains: { 'SR-9001': [] } });
  CB.store.setMe('se1');
  const rows = () => CB.act.form('work.split', { demandId: d }).vals.rows, v = rows();
  eq([v.length, v.filter(r => !r.id).length, v.filter(r => r.componentId === 'c-cle').map(r => [r.phase, r.targetIds!.length])], [
    7, 0,
    [['开发', 0]]
  ]);
  eq(CB.q.splitAdd({ demandId: d, contentId: MAIN().content(), componentId: 'c-cle', rows: v }), []);
  go('se1', 'work.split', { demandId: d }, q => ({
    rows: q.rows.map(r => (r.targetIds!.length ? r : { ...r, targetIds: [tg('ta'), tg('tb')] }))
  }));
  eq(rows().filter(r => !r.id).length, 0);
});
t('加 51 协调清单的尾巴写清是哪条测试；假设前面按时好了，还是赶不上的才写“也晚”，别的写“跟着晚”', () => {
  const also = (a: number, b: number) => {
    m('m4');
    const say = (id: Id, pd: number) => go('tl', 'work.reply', { items: [{ taskId: id, pd }] }, v => ({
      onlyReply: true,
      items: v.items.map(i => ({ ...i, assign: null }))
    }));
    say(testOf('c-ifa'), a);
    say(testOf('c-afb'), b);
    return coord('dma').find(q => q.taskId === sync('c-cle'))!.tail;
  };
  eq(also(2, 2), '“消息同步 · IOSForA 测试”随之晚 4 天；“消息同步 · AndroidForB 测试”随之晚 7 天');
  eq(also(3, 2), '“消息同步 · IOSForA 测试”自身也晚 7 天；“消息同步 · AndroidForB 测试”随之晚 9 天', '3 人天的，前面按时好了组里也排不进 3 月 15 日前');
  m('m4');
  eq(coord('dm').map(q => q.tail).filter(k => k.includes('多端')), ['“Android 多端同步测试”随之晚 2 天'], '没有部件的写任务名');
});
t('加 52 到平台查列出来的版本，选了算平台来的；自己写的算手填。分人预览不把做完日说成计划；排期页的一句话读得懂', () => {
  const pick = (no: string, srcId?: Id | null) => {
    go('dma', 'version.map', { shiftId: 'ta-4' }, v => ({
      rows: v.rows.map(k => (k.componentId === 'c-cle' ? { ...k, versionId: null, no, srcId } : k))
    }));
    return list(st().versions).find(v => v.no === no);
  };
  m('m2');
  CB.store.setMe('dma');
  const has1 = new Set(list(st().versions).map(v => v.no));
  const v = CB.pull.vers(['c-cle']).items.flatMap(k => ('no' in k ? [k] : [])).find(k => !has1.has(k.no));
  let k = pick(v!.no, v!.id);
  eq([k!.by, k!.srcId], ['平台', v!.id]);
  m('m2');
  CB.store.setMe('dma');
  CB.pull.vers(['c-cle']);
  k = pick(v!.no);
  eq([k!.by, k!.srcId], ['平台', v!.id], '没带标识，也认得出是刚列出来的');
  eq(pick('9.9.9.1')!.by, '手填');
  m('m4');
  CB.store.setMe('dlb');
  const need = CB.act.preview('task.assign', CB.act.form('task.assign', { taskId: sync('c-cle') }).vals).impact!.needs.map(n => n.text);
  eq(need, ['消息同步 · CloudE 开发：计划完成日　待定 → 3 月 12 日，晚于联调截止日']);
  m('m3');
  go('dlb', 'work.reply', { items: [{ taskId: sync('c-cle'), pd: 4 }] }, q => ({
    onlyReply: true,
    items: q.items.map(i => ({ ...i, assign: null }))
  }));
  CB.store.setMe('dma');
  const g = CB.q.plan({}).rows.flatMap(r => r.targets).find(q => q.id === tg('ta'))!.groups.find(q => q.name === '云服务组')!;
  eq([g.word, g.sub], ['3 月 9 日可联调，测试工作量待估', '']);
});
t('加 53 按人数算的组说定人数：回执写定了几个人，两周图写等定人数', () => {
  m('m4');
  const id = testOf('c-afc');
  go('tlb', 'work.reply', { items: [{ taskId: id, pd: 2 }] }, v => ({
    onlyReply: true,
    items: v.items.map(i => ({ ...i, assign: null }))
  }));
  CB.store.setMe('tlb');
  const line = (n: string) => CB.q.teams().groups.find(g => g.name === n)!.line;
  has(line('测试二组'), '1 项待安排人数');
  has(line('云服务组'), '待分配');
  ok(!line('云服务组').includes('待安排人数'));
  eq(go('tlb', 'task.assign', { taskId: id }, { count: 2, reason: '赶一赶' }).title, '已安排 2 人：消息同步 · AndroidForC 测试');
});
t('加 55 需求页“还差这几步”最前面写着日子对不上、谁在协调：和首页同一件事、同一个颜色、同一个动作；请过了写等谁回复', () => {
  const at = (w: Id, id = MAIN().d()) => {
    CB.store.setMe(w);
    return CB.q.demand(id)!.missing[0];
  };
  m('m3');
  ok(at('pm1').code !== '要协调', '没有对不上的不写');
  m('m4');
  const home = (w: Id) => {
    CB.store.setMe(w);
    const h = CB.q.home();
    return [...h.todo, ...h.watch].find(q => q.title.includes('消息同步') && ['said', 'coord'].includes(q.code))!;
  };
  let p = at('pm1');
  eq(
    [p.code, p.text, p.act, p.who, p.wait, p.tone],
    ['要协调', '云服务组回复 3 月 12 日可联调，联调晚 3 天（A · 3 月班）', null, '开发经理甲', '待开发经理甲协调', home('pm1').tone]
  );
  let d = at('dma'), h = home('dma');
  has(h.why, '3 月 12 日');
  has(home('pm1').why, '晚于截止日（3 月 9 日）3 天');
  eq([d.text, d.act!.type, d.act!.ok, d.act!.payload, d.tone], [p.text, h.act!.type, true, h.act!.payload, h.tone]);
  eq(at('dmb').act, null, '只有 A 晚，B 的经理不用管');
  go('dma', 'work.ask', { taskId: sync('c-cle') }, { wantBy: D(3, 9) });
  d = at('dma');
  eq([d.act, d.wait, at('pm1').wait], [null, '已请云服务组提前，待回复', '已请云服务组提前，待回复']);
});
t('加 56 封版当天和封版以后还有没定的：“最近几班”“各组接得怎么样”写几个要定上不上车，和首页、这一班的页头同一个数、同一个颜色', () => {
  const take = () => CB.q.timeline({}).trains.flatMap(k => k.shifts).find(k => k.id === 'ta-3')!.take,
    todo = () => {
      CB.store.setMe('dma');
      return CB.q.home().todo.find(q => q.id === 'board:ta-3')!;
    };
  m('m7');
  eq([take().text, take().tone], ['2 个目标待确认上车', 'warn']);
  has(todo().title, '2 个目标待确认上车');
  eq(todo().tone, take().tone);
  CB.store.advanceTo(D(3, 16));
  eq([take().text, take().tone], ['2 个目标待确认上车', 'bad']);
  has(todo().title, '2 个目标待确认上车');
  has(todo().why, '已封版。');
  eq(todo().tone, take().tone);
});
t('加 57 接单时人也定了、前面那步还没分人：回执写了哪几天做，不再跟一句“日子以后说”；没定人的照旧写', () => {
  const lines = (people: Id[]) => {
    m('m4');
    return go('dla', 'work.reply', { items: [{ taskId: 'K304', pd: 3 }] }, v => ({
      reason: '赶一赶',
      items: v.items.map(
        i => ({ ...i, readyOn: null, assign: people && { people, ownerId: people[0], ratio: 100, startOn: D(3, 11), count: 1 } })
      )
    })).changes.join('；');
  };
  const on = lines(['dev1']);
  has(on, '3 月 11～15 日');
  ok(!on.includes('就绪日待定'), on);
  has(lines(null!), '已接单，就绪日待定');
});
t('加 58 全量测试还差几人天只有一个数：没安排的加上没定人的，等于标题里还差的；首页、测试安排、班次页一样', () => {
  SCENES(sc => {
    for (const k of CB.q.tests().shifts.map(k => k.full).filter(k => k.need)) {
      const n = (k.lack!.match(/[\d.]+(?= 人天)/g) || []).reduce((a, b) => a + +b, 0);
      ok(Math.abs(n - k.short) < 0.05, `${sc}：${k.lack} / ${k.short}`);
      if (k.lack) has(k.line, k.lack);
    }
  });
  CB.store.loadScene('s4');
  CB.store.setMe('tl');
  const h = CB.q.home().todo.find(i => i.id === 'full:am-9.3')!, f = CB.q.shift('am-9.3')!.full;
  eq(f.lack, '尚缺 7 人天');
  has(h.title, '尚缺 7 人天');
  has(h.why, f.lack!);
  for (const x of [h.why, f.line]) has(x, '尚缺 7 人天（1 人天未分到组，6 人天未分配人员）');
  m('m4');
  const fill = CB.act.form('full.set', { shiftId: 'am-9.3' }).opts.fill;
  go('tl', 'full.set', { shiftId: 'am-9.3' }, v => ({
    reason: '赶一赶',
    rows: v.rows.map(k => ({ ...k, people: fill[k.groupId!] || k.people }))
  }));
  eq(CB.q.shift('am-9.3')!.full.lack, '尚缺 1.5 人天');
  has(CB.q.shift('am-9.3')!.full.line, '尚缺 1.5 人天（未分配人员）');
  has(CB.q.shift('ta-3')!.full.line, '总工作量待填写');
});
t('加 59 列名、班次名结尾是字母数字的，和后面的字之间有空格：“火车 A 和产品期望对不上”“Android 9.3 带的”', () => {
  m('m3');
  go('pm1', 'target.expect', { targetId: tg('ta') }, { shiftId: 'ta-4' });
  go('dma', 'plan.set', { items: [{ targetId: tg('ta'), shiftId: 'ta-4' }] });
  go('pm1', 'target.expect', { targetId: tg('ta') }, { shiftId: 'ta-3' });
  const q = CB.coord(C()).find(q => q.id === `gap:${tg('ta')}`);
  eq(q && q.title, '消息同步 · 火车 A：与产品期望不符');
  CB.store.setMe('se1');
  const from = (d: Id) => CB.act.form('work.split', { demandId: d }).opts.contents.flatMap(k => k.comps).flatMap(k => k.from);
  for (const d of st().order) for (const x of from(d)) eq(x, CB.sp(x));
  ok(from('D1').some(x => /Android · 9\.3 包含/.test(x)));
});
t('加 60 不点“接”、直接分人也算答复：任务上的答复、记录、通知和先答再分一样；晚了告诉经理，答齐了告诉他可以排期；没人在请的再改分人不算', () => {
  const id = () => sync('c-cle'),
    T1 = () => T(id()),
    crew = (p: Id[], pd: number) => () => ({
      people: p, ownerId: p[0] || null, count: p.length || 1, ratio: 100, startOn: null, pd, reason: '赶一赶'
    });
  // 做事的人不比：先答再分时，变晚发生在还没定人的那一步，没人可发
  const run = (first: () => void, who: Id, tid: () => Id, p: Id[], pd: number, two?: Day | null) => {
    first();
    const k = tid(), n = st().notices.length, l = st().logs.length;
    if (two)
      go(who, 'work.reply', { items: [{ taskId: k, pd }] }, v => ({
        onlyReply: true,
        items: v.items.map(i => ({ ...i, assign: null, readyOn: two, reason: '说一下' }))
      }));
    go(who, 'task.assign', { taskId: k }, crew(p, pd));
    const r = T(k).reply;
    return {
      reply: [r!.how, r!.readyOn, r!.on, r!.by],
      logs: st().logs.slice(l).map(q => q.text).join('；'),
      told: [...new Set(st().notices.slice(n).flatMap(q => q.lines!.map(w => `${q.to}：${w}`.replace(/。(?:说明|原因)：说一下$/, ''))))]
        .filter(w => !p.some(i => w.startsWith(i)))
        .sort(),
      ask: CB.askOf(C(), T(k)),
      days: CB.q.task(k)!.replies.map(q => (q.text.match(/(\d+ 月 \d+ 日)可(联调|完成测试)/) || [])[1]).filter(Boolean)
    };
  };
  const asked = () => {
    m('m4');
    go('dma', 'work.ask', { taskId: id() }, { wantBy: D(3, 9) });
  },
    late = ['dma：云服务组反馈延期：消息同步 · CloudE 开发，3 月 12 日可联调，联调晚 3 天（A · 3 月班）'];
  const each: [name: string, ...Parameters<typeof run> extends [...infer A, unknown?] ? A : never, on: string, boss: string[]][] = [
    ['第一次', () => m('m3'), 'dlb', id, ['dev10', 'dev11'], 7, '3 月 9 日可联调', []],
    ['被请提前', asked, 'dlb', id, ['dev10', 'dev11'], 7, '3 月 9 日可联调', ['dma：云服务组已回复：消息同步 · CloudE 预计 3 月 9 日可联调，暂可按期，测试工作量待估']],
    ['晚了', () => m('m3'), 'dlb', id, ['dev10'], 7, '3 月 12 日可联调', late],
    ['答齐了', () => m('m4'), 'tlb', () => testOf('c-afc'), [], 2, '可完成测试', ['dma：待排期：消息同步 · 火车 B，已派发的组均已回复，最早可排火车 B · 3 月班']]
  ];
  for (const [nm, first, who, tid, p, pd, on, boss] of each) {
    const a = run(first, who, tid, p, pd), b = run(first, who, tid, p, pd, a.reply[1]);
    eq([a.reply[0], a.reply[2], a.reply[3]], ['接', st().today, who], nm);
    eq(a.reply, b.reply, nm);
    has(a.logs, on);
    has(b.logs, on);
    eq(a.told, b.told, nm);
    eq(a.days, b.days, nm);
    eq(a.days.length, nm === '被请提前' ? 2 : 1, nm);
    eq([a.ask, b.ask], [null, null], nm);
    eq(a.told.filter(k => k.startsWith('dma：')), boss, nm);
  }
  m('m3');
  go('dlb', 'task.assign', { taskId: id() }, crew(['dev10', 'dev11'], 7));
  const was = J(T1().reply), n = st().notices.length;
  go('dlb', 'task.assign', { taskId: id() }, crew(['dev11'], 7));
  eq(J(T1().reply), was, '没人在请，改分人不算答复');
  ok(!st().logs[st().logs.length - 1].said);
  eq(st().notices.slice(n).filter(q => q.to === 'dma' && J(q.lines).includes('可联调')).length, 0);
  fresh();
  const k5 = J(T('K105').reply);
  go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev8', reason: '忙不过来' });
  eq(J(T('K105').reply), k5, '早就开工、没人在请的，换人不算答复');
  m('m3');
  go('dlb', 'task.assignMany', { taskIds: [id()] }, () => ({
    reason: '赶一赶',
    items: [{ taskId: id(), groupId: 'gsv', ...crew(['dev10', 'dev11'], 7)() }]
  }));
  eq(T1().reply!.readyOn, D(3, 9));
  has(st().logs[st().logs.length - 1].text, '3 月 9 日可联调');
  for (const [type, v, word] of [
    ['task.ratio', { ratio: 50 }, '100% → 50%'],
    ['task.swap', { fromId: 'dev10', toId: 'dev11' }, '由开发 10 转给开发 11']
  ] as const) {
    m('m3');
    go('dlb', 'task.assign', { taskId: id() }, crew(['dev10'], 4));
    go('dma', 'work.ask', { taskId: id() }, { wantBy: D(3, 8) });
    CB.store.advanceTo(D(3, 5));
    go('dlb', type, { taskId: id() }, { ...v, reason: '赶一赶' });
    const r = T1().reply, l = st().logs[st().logs.length - 1].text;
    eq([r!.on, r!.readyOn], [D(3, 5), C().task[id()].end], type);
    has(l, word);
    has(l, `${S().date(r!.readyOn)}可联调`);
  }
});
t('加 61 平台写的人用不上，单条分人和批量分人说同一个原因：名单里有几个、不在这个组、不在名单里分开说；同名的有本组的，写“选一下是哪个”', () => {
  for (const [n, why, then = '请另选人员'] of [
    ['开发 12', '开发 12 在名单中有 2 位同名人员', '请确认具体人员'],
    ['外部 A', '外部 A 不在人员名单中'],
    ['开发 10', `开发 10 不属于${S().group(T('K1202').groupId)}`]
  ]) {
    fresh();
    T('K1202').suggest!.names = [n];
    CB.store.setMe('dla');
    const f = CB.act.form('task.assign', { taskId: 'K1202' }), r = CB.act.form('task.assignMany', { taskIds: ['K1202'] }).opts.rows[0];
    eq(f.now.filter(k => k && /请另选人员|请确认具体人员/.test(k)), [`${why}，${then}`]);
    eq([f.opts.byText, r.byText], [`DevOps 中的负责人${why}，已按空闲情况另行推荐`, `DevOps 中的负责人${why}，已按空闲情况另行推荐`]);
  }
});
t('加 62 没接平台，工作台不提 SR、AR 和按版本查', () => {
  const say = () => {
    CB.store.setMe('se1');
    const a = CB.q.home().links.map(l => `${l.label}：${l.note}`);
    CB.store.setMe('dma');
    return [a, CB.q.home().todo.find(k => k.code === 'maps')!.why];
  };
  m('m8');
  let [a, w] = say();
  eq(a[0], '需求：分工、关联 SR 和 AR');
  has(w, '选择后才能按版本查询工作、计算就绪日期');
  go('adm', 'source.toggle', { on: false });
  [a, w] = say();
  eq(a, ['需求：分工']);
  has(w, '选择后才能计算就绪日期');
  ok(!/SR|AR|按版本查/.test(J([a, w])));
});
t('加 64 今天没连上平台，准备清单里“接入平台”那行也写；连上了再刷新就不写了', () => {
  const row = () => {
    CB.store.setMe('adm');
    return CB.q.settings().checklist.find(k => k.key === 'source')!.text;
  };
  fresh();
  eq(row(), '上次全部刷新：3 月 1 日');
  const day = S().date(st().today);
  CB.store.setSourceMode('down');
  go('adm', 'source.refresh', { scope: 'all' });
  eq(row(), `${day}连接失败。上次全部刷新：3 月 1 日`);
  CB.store.setSourceMode('normal');
  go('adm', 'source.refresh', { scope: 'all' });
  ok(!row().includes('连接失败'));
  has(row(), `上次全部刷新：${day}`);
});
t('加 65 请过提前的人，组长答了来得及就告诉他哪天能好；还是晚的只说晚几天，不多发一条；没人请过、只是提醒的不发', () => {
  const id = () => sync('c-cle'),
    ans = (ask: boolean, on: Day, reason = '') => {
      m('m4');
      if (ask) go('dma', 'work.ask', { taskId: id() }, { wantBy: D(3, 9) });
      const n = st().notices.length;
      CB.store.setMe('dlb');
      const v = CB.act.form('work.reply', { taskIds: [id()] }).vals,
        p = { taskIds: [id()], ...v, onlyReply: true, items: v.items.map(i => ({ ...i, assign: null, readyOn: on, reason })) },
        pv = CB.act.preview('work.reply', p);
      go('dlb', 'work.reply', { taskIds: [id()] }, () => p);
      return [st().notices.slice(n).filter(q => q.to === 'dma').flatMap(q => q.lines), pv.notify.some(k => k.id === 'dma')];
    };
  eq(ans(true, D(3, 9)), [['云服务组已回复：消息同步 · CloudE 预计 3 月 9 日可联调，暂可按期，测试工作量待估'], true]);
  eq(ans(true, D(3, 11), '排不开'), [['云服务组已回复：消息同步 · CloudE 预计 3 月 11 日可联调，晚 2 天，原因：排不开'], true]);
  eq(ans(true, D(3, 12), '排不开'), [['云服务组已回复：消息同步 · CloudE 维持 3 月 12 日可联调，晚 3 天，原因：排不开'], true]);
  ok(!J(ans(false, D(3, 9))[0]).includes('已回复：'));
  m('m4');
  const last = testOf('c-afc');
  T(last).asks = [{ by: 'dma', on: D(3, 4), wantBy: D(3, 19), nudge: false, text: '能早点吗', done: null }];
  const n0 = st().notices.length;
  go('tlb', 'task.assign', { taskId: last }, () => ({ people: [], count: 1, ratio: 100, startOn: null, pd: 2, reason: '赶一赶' }));
  const two = st().notices.slice(n0).filter(q => q.to === 'dma');
  eq(two.length, 1, '答了、能排期合成一条通知');
  eq(two[0].lines, ['测试二组已回复：消息同步 · AndroidForC 预计 3 月 16 日可完成测试，可按期就绪', '待排期：消息同步 · 火车 B，已派发的组均已回复，最早可排火车 B · 3 月班']);
  m('m3');
  const k = st().tasks[id()];
  CB.store.advanceTo(D(3, 5));
  go('dma', 'work.ask', { taskId: k.id }, {});
  eq(T(id()).asks.map(a => a.nudge), [true]);
  const n = st().notices.length;
  go('dlb', 'work.reply', { taskIds: [id()] }, v => ({
    onlyReply: true,
    items: v.items.map(i => ({ ...i, assign: null, pd: 3, readyOn: D(3, 9) }))
  }));
  ok(!J(st().notices.slice(n).map(q => q.lines)).includes('已回复：'));
});
t('加 66 归档的火车没发的班次搜不到，发过的照旧搜得到；它的版本写不再发版', () => {
  m('end');
  const off = list(st().trains).find(k => k.status === '归档'),
    l = list(st().shifts).filter(k => k.trainId === off!.id),
    got = (q: string) => CB.q.find(q).filter(k => k.kind === '班次').map(k => k.id);
  ok(l.some(k => !k.released) && l.some(k => k.released));
  for (const k of l) eq(got(S().shift(k.id)).includes(k.id), !!k.released, k.id);
  eq(CB.q.find('V8.7').map(k => [k.kind, k.sub, k.to]), [['部件版本', '对应的火车已归档，不再发版', null]]);
});
t('加 67 周末看工作台，下个工作日到期的写那一天，不写“今天该”；工作日照旧', () => {
  const due = () => list(st().people).flatMap(p => {
    CB.store.setMe(p.id);
    return CB.q.home().todo.filter(k => k.code === 'due').map(k => k.title);
  }),
    at = (d: Day, word: string) => {
      CB.store.advanceTo(d);
      const l = due();
      ok(l.length, d);
      for (const k of l) has(k, word);
    };
  fresh();
  at(D(3, 6), '3 月 8 日应');
  at(D(3, 12), '今日应');
  at(D(3, 13), '3 月 15 日应提测');
  at(D(3, 14), '3 月 15 日应提测');
  at(D(3, 20), '3 月 22 日应完成');
});
t('加 68 按版本查和按 RR 查，默认勾的一样：只挂在已发布班次上的都不勾，在管的照旧；没发布的班次一条不少', () => {
  const ver = (p: Parameters<typeof CB.pull.versions>[0]) => {
    CB.store.setMe('se1');
    return CB.act.form('import.version', { ...p, pullId: CB.pull.versions(p).id });
  },
    rr = (no: string) => {
      CB.store.setMe('se1');
      return CB.act.form('import.rr', { rrNo: no, pullId: CB.pull.rr(no).id }).vals.manage;
    };
  for (const sc of ['m1', 'm8']) {
    m(sc);
    for (const v of list(st().versions)) {
      const f = ver({ versionIds: [v.id] }), L = f.opts.lookup;
      if (L!.ok)
        for (const g of L!.rrs) {
          const nos = g.srs.flatMap(r => [r.no, ...r.ars.map(a => a.no)]), of = (l: string[]) => l.filter(i => nos.includes(i)).sort();
          eq(of(f.vals.manage), of(rr(g.no)), `${sc} ${v.id} ${g.no}`);
        }
    }
  }
  m('m1');
  const old = { versionIds: ['v-cle-1.0.198.120'] };
  eq(ver(old).opts.lookup!.rrs.flatMap(g => g.srs.map(r => r.no)), ['SR-9009']);
  eq(ver(old).vals.manage, []);
  ok(!rr('RR-9004').includes('SR-9009'));
  eq(ver({ shiftId: 'am-9.3' }).vals.manage.length, 24, 'Android 9.3 一条不少');
  eq(
    ver({ shiftId: 'ta-3' }).vals.manage.sort(),
    ['AR-9001', 'AR-9002', 'AR-9003', 'AR-9005', 'AR-9006', 'SR-9001', 'SR-9002', 'SR-9003', 'SR-9005', 'SR-9006']
  );
  eq(ver({ shiftId: 'tb-3' }).vals.manage.sort(), ['AR-9001', 'AR-9004', 'AR-9005', 'SR-9001', 'SR-9004', 'SR-9005']);
  const n = list(st().tasks).length;
  no('请至少勾选一项', 'se1', 'import.version', { ...old, pullId: CB.pull.versions(old).id }, { manage: [] });
  eq(list(st().tasks).length, n, '不勾就存不了');
  go('se1', 'import.version', { ...old, pullId: CB.pull.versions(old).id }, () => ({ manage: ['SR-9009', 'AR-9009'] }));
  eq(list(st().tasks).length, n + 1, '人要勾还能勾');
});
t('加 69 等处理的不都叫变化：没取到的也在里面，工作台、需求页、平台那行写“N 处等处理”', () => {
  fresh();
  CB.store.setSourceMode('missing');
  go('dm', 'source.refresh', { scope: 'all' });
  const n = CB.q.diffs({ state: 'open' }).length;
  ok(n > 0);
  has(CB.q.source().line, `，${n} 项变化待核对`);
  let seen = 0;
  fresh();
  CB.store.setSourceMode('newAr');
  go('dm', 'source.refresh', { scope: 'all' });
  for (const p of ['dma', 'dm', 'se1', 'dla', 'adm']) {
    CB.store.setMe(p);
    for (const k of CB.q.home().watch.filter(k => k.id === 'source')) {
      ok(/^DevOps 有 \d+ 项变化待核对$/.test(k.title), k.title);
      seen++;
    }
  }
  ok(seen > 0);
  for (const i of st().order) ok(!/变化(等|待处理)/.test(J(CB.q.demand(i)!.missing)));
});
t('加 70 先接、后分人，再改分人、改比例、换人：改动记录都带上新日子，只看最后一条就知道现在是哪天', () => {
  m('m3');
  const id = sync('c-cle'),
    last = () => st().logs[st().logs.length - 1],
    same = (nm: string) => {
      const l = last();
      has(l.text, `，${S().date(C().endOf(T(id)))}可联调`);
      eq(l.said, false, nm);
    };
  go('dlb', 'work.reply', { items: [{ taskId: id, pd: 4 }] }, v => ({
    onlyReply: true,
    items: v.items.map(i => ({ ...i, assign: null, readyOn: D(3, 12), reason: '说一下' }))
  }));
  const said = CB.q.task(id)!.replies.length;
  const crew = (ratio: number) => ({ people: ['dev10'], ownerId: 'dev10', count: 1, ratio, startOn: null, pd: 4, reason: '忙别的' });
  go('dlb', 'task.assign', { taskId: id }, crew(50));
  same('先接后分人');
  ok(C().endOf(T(id))! > D(3, 12));
  go('dlb', 'task.assign', { taskId: id }, crew(100));
  same('改分人');
  go('dlb', 'task.ratio', { taskId: id }, { ratio: 50, reason: '忙别的' });
  same('改比例');
  go('dlb', 'task.swap', { taskId: id, fromId: 'dev10' }, { toId: 'dev11', reason: '忙别的' });
  same('换人');
  eq(CB.q.task(id)!.replies.length, said, '没人在请，不多算一次答复');
});
t('加 71 归档火车没发的班次：从旧通知点进去，写这一班不再发版，什么都办不了；没归档的、归档了已经发布的照旧写', () => {
  m('end');
  const k = 'a8-8.7', why = '火车已归档，不再发版。如需使用，请先恢复';
  eq(st().trains.a8.status, '归档');
  eq([CB.q.shift(k)!.state, CB.q.shift(k)!.stateText], ['不再发版', '火车已归档，该班次不再发布']);
  CB.store.setMe('se1');
  ok(CB.q.shift(k)!.acts.filter(a => 'shiftId' in a.payload).every(a => !a.ok));
  eq(CB.canBy(C(), 'import.version', { shiftId: k }, st().people.se1).reason, why);
  for (const p of ['dm', 'adm']) {
    CB.store.setMe(p);
    for (const type of ['shift.edit', 'version.map', 'shift.board', 'shift.release', 'full.set', 'import.version', 'shift.remove']) {
      const r = CB.canBy(C(), type, { shiftId: k }, st().people[p]);
      eq([r.ok, r.reason], [false, why], `${p} ${type}`);
    }
    ok(CB.q.shift(k)!.acts.filter(a => 'shiftId' in a.payload).every(a => !a.ok && a.reason === why));
  }
  for (const q of list(st().shifts)) {
    const off = st().trains[q.trainId].status === '归档' && !q.released;
    eq(S().shiftState(q.id).word === '不再发版', off, q.id);
    if (q.released) eq(S().shiftState(q.id).word, '已发布');
  }
  CB.store.setMe('dm');
  go('dm', 'train.resume', { trainId: 'a8' }, { reason: '还要用' });
  ok(S().shiftState(k).word !== '不再发版');
  ok(CB.canBy(C(), 'shift.edit', { shiftId: k }, st().people.dm).ok, '恢复了就能办');
});
/* 文案返修（2026-12-23）守住的几条口径 */
t('文案 1 没登记合入的一律写“合入待确认”，不下“没有合入”的结论', () => {
  let n = 0;
  for (const sc of ['s0', 's7', 's8', 's9', 's10', 'm7']) {
    m(sc);
    const S1 = S(),
      done = list(st().targets).filter(g => C().live(g) && !g.merged && C().work(g.id).length && C().work(g.id).every(k => !CB.isOpen(k)));
    for (const g of done) {
      n++;
      eq(S1.step(g.id).word, '已完成，合入待确认', `${sc} ${g.id}`);
    }
    CB.store.setMe('dm');
    const h = CB.q.home();
    for (const i of h.todo.filter(q => q.code === 'merge')) {
      n++;
      has(i.title, '合入待确认');
    }
    ok(
      !/(还没|尚未|没有?|未)(登记)?合入/.test(
        J([h.todo.map(i => [i.title, i.why]), h.watch.map(i => [i.title, i.why]), done.map(g => [S1.step(g.id), S1.fit(g.id).text])])
      ),
      sc
    );
  }
  ok(n > 3, '场景里要有没登记合入的');
});
t('文案 2 只派了一部分：分工页、需求页都只说“已派发的 N 个组”，另写还有几项待分工，不说各组都接了', () => {
  fresh();
  go('se1', 'import.version', { shiftId: 'ta-3' });
  const d = list(st().demands).find(x => x.rr === 'RR-9001')!.id;
  go('se1', 'work.split', { demandId: d }, v => ({
    rows: v.rows.map((r, i) => ({ ...r, groupId: i < 3 ? r.groupId || r.picks![0] : null }))
  }));
  const look = () => [CB.q.split(d)!.line, ...CB.q.demand(d)!.contents.flatMap(k => k.targets).map(x => x.groupsText)],
    fair = (l: string[]) => {
      for (const x of l) {
        ok(!/(各|全部|所有)[^，。]{0,4}组|(?<!已派发的 \d+ 个)组(均|都)已/.test(x), x);
        ok(/待分工/.test(x), x);
      }
    };
  let l = look();
  fair(l);
  has(l[0], '已派发给 2 个组，待回复');
  for (const k of list(st().tasks).filter(k => k.demandId === d && k.groupId))
    go(k.groupId === 'gcl' ? 'dla' : 'dlb', 'work.reply', { taskIds: [k.id] }, v => ({
      onlyReply: true,
      items: v.items.map(i => ({ ...i, assign: null, pd: 2 }))
    }));
  l = look();
  fair(l);
  has(l[0], '已派发的 2 个组均已接单');
  ok(l.slice(1).every(x => /^已派发的 \d+ 个组均?已回复，[^，]+待分工$/.test(x)), J(l));
});
t('文案 3 DevOps 说不清取没取全：查询结果、引入和刷新的回执、刷新记录、设置里那一行都写“数据完整性待核实”', () => {
  const W = '数据完整性待核实';
  fresh('unsure');
  has(lookRR('RR-9001').line, W);
  eq(lookRR('RR-9001').complete, W);
  has(lookVer({ shiftId: 'tc-3' }).line, W);
  const said = (r: Receipt) => J([r.title, r.changes]);
  const r = go('dm', 'source.refresh', { scope: 'all' });
  has(st().refresh.runs[0].text, W);
  has(CB.q.source().line, W);
  ok(/待核实/.test(said(r)), said(r));
  ok(!/取得全部|全部数据/.test(J([r, st().refresh.runs[0].text])));
  for (const [type, p, set] of [['import.rr', { rrNo: 'RR-9001' }, { isNew: true }], ['import.version', { shiftId: 'tc-3' }, {}]] as Case[])
    has(said(go('se1', type, p, set)), W);
  const bind = () => said(go('pm1', 'demand.bindRR', { demandId: 'D10', rrNo: 'RR-1103' }));
  fresh('unsure');
  has(bind(), W);
  fresh();
  ok(!bind().includes(W), '取全了的不写');
  fresh();
  ok(!said(go('se1', 'import.rr', { rrNo: 'RR-9001' }, { isNew: true })).includes(W), '取全了的不写');
});
t('文案 4 联调、提测、测试晚几天，写明是哪一段晚，不写成班次晚几天', () => {
  let n = 0;
  const bad = new Set(),
    walk = (v: unknown) => {
      if (typeof v === 'string') {
        if (/(联调|提测|测试)[^，。]{0,6}晚 \d+ 天/.test(v)) n++;
        if (/(月班|\d\.\d)[^\u4e00-\u9fff，。]*晚 \d+ 天/.test(v)) bad.add(v.replace(/^.*?。/, ''));
      } else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'payload') walk(x);
    };
  for (const sc of ['m4', 'm5', 's0', 's8', 's9']) {
    m(sc);
    walk([CB.q.demands({}), CB.q.matrix({}), CB.q.plan({}), CB.q.timeline({}), st().notices.map(q => q.text)]);
    for (const i of st().order) walk([CB.q.demand(i), CB.q.split(i)]);
    for (const p of ['pm1', 'dma', 'dm']) {
      CB.store.setMe(p);
      walk(CB.q.home());
    }
  }
  ok(n > 0);
  eq([...bad].slice(0, 12), []);
});
t('文案 5 过了发布日，版本页最上面那行用“待确认发布”，不露内部的叫法', () => {
  fresh();
  CB.store.advanceTo(D(3, 28));
  const l = CB.q.timeline({}).line;
  has(l, 'Android 主线 · 9.3');
  has(l, '待确认发布');
  ok(!l.includes('等确认'), l);
});
t('文案 6 一条开发完成，测试还等别的开发：告诉他们时点名还等哪一项，不说完成以后就能测', () => {
  CB.store.reset();
  const l = CB.data.main, at = l.findIndex(w => w.act === 'task.finish'), n0 = () => list(st().tasks).filter(k => k.state === '已完成').length;
  quietly(() => {
    for (const w of l.slice(0, at)) CB.data.play(w);
  });
  const n = st().notices.length, was = n0();
  CB.data.play(l[at]);
  eq(n0(), was + 1);
  for (const i of ['c-ifa', 'c-afb', 'c-afc'].map(sync)) {
    ok(CB.isOpen(T(i)));
    const q = st().notices.slice(n).find(k => k.to === T(i).ownerId), w = J(q && q.lines);
    has(w, '还须等');
    has(w, S().task(i));
    ok(!/可开始测试/.test(w), w);
  }
});
t('文案 7 全量测试的日子过了：只说分到组多少人天，不说已安排、已全部安排', () => {
  let n = 0;
  for (const sc of ['s0', 's9', 'm8']) {
    m(sc);
    for (const k of list(st().shifts)) {
      const f = CB.q.shift(k.id)!.full;
      if (!f || !f.past) continue;
      n++;
      ok(!/已(全部)?安排/.test(J([f.line, f.lack, f.rows])), `${sc} ${k.id} ${f.line}`);
      has(f.line, `${CB.base.num(f.arranged)} 人天`);
    }
  }
  ok(n > 9);
  m('s9');
  const f = CB.q.shift('am-9.3')!.full;
  ok(f.past && f.arranged < f.need, '场景里要有没分够就过了日子的');
});
t('文案 8 没分人、日子是组长答的：换班以后的回执不说“按当前进度”，说是组长答的日子', () => {
  m('m3');
  others();
  CLOUD(D(3, 12));
  both(3);
  const id = sync('c-cle');
  ok(S().byLead(T(id)) && !T(id).people.length);
  const go4 = (k: Id) => go('dma', 'plan.set', { items: [{ targetId: tg('ta') }] }, {
    items: [{ targetId: tg('ta'), shiftId: k }],
    reason: '换一班'
  }).changes.filter(x => x.includes(S().task(id)));
  for (const [k, w] of [['ta-4', '可按期就绪'], ['ta-3', '晚于']]) {
    const l = go4(k);
    eq(l.length, 1, J(l));
    has(l[0], w);
    has(l[0], '组长回复');
    ok(!l[0].includes('当前进度'), l[0]);
  }
});
t('文案 9 只有一部分组没有日子：点出是哪个组，不说各组都没有', () => {
  m('m3');
  others();
  CLOUD(D(3, 9));
  const i = testOf('c-afc');
  said('tlb', i, { pd: 3, readyOn: null });
  const no1 = CB.base.uniq(C().work(tg('tb')).filter(k => CB.isOpen(k) && !C().endOf(k)).map(k => k.groupId));
  eq(no1, ['gtb'], '只有测试二组没有日子');
  const w = CB.q.shift('tb-3')!.take.text;
  has(w, '待定');
  has(w, S().group('gtb'));
  ok(!/各组|所有组|全部组/.test(w) && !w.includes(S().group('gcl')) && !w.includes(S().group('gsv')), w);
});
t('文案 10 排期以后几位组长都有任务要分人：后续事项一人一条，各写自己的组，不说一人办就行', () => {
  m('m3');
  others();
  CLOUD(D(3, 9));
  const g = CB.base.uniq(C().work(tg('ta')).filter(k => S().hand(k).code === '等定人').map(k => k.groupId));
  ok(g.length >= 2);
  const l = go('dma', 'plan.set', { items: [{ targetId: tg('ta') }] }, { items: [{ targetId: tg('ta'), shiftId: 'ta-3' }] }).next;
  eq(l.map(k => k.personIds).sort(), g.map(k => [st().groups[k!].leadId]).sort());
  for (const k of g) ok(l.some(q => q.personId === st().groups[k!].leadId && q.say.includes(S().group(k))), J(l));
  ok(!/一人/.test(J(l.map(k => k.say))), J(l));
});
t('文案 11 接过单、日子没变的再答一次：标题不写“已接单”，写日子没变', () => {
  m('m3');
  has(CLOUD(D(3, 12))!.title, '已接单');
  const r = CLOUD(D(3, 12))!.title;
  ok(!r.includes('已接单'), r);
  has(r, '3 月 12 日');
});
t('文案 12 同一个目标，已经估出最早能排哪班的，排期选项和产品工作台都不写“暂无法估算”', () => {
  const seen = { fit: 0, hint: 0, day: 0 }, bad = new Set(), X = '暂无法估算';
  for (const { id: sc } of CB.store.scenes()) {
    m(sc);
    const c = C(), can = new Set(list(st().targets).filter(g => c.live(g) && S().fit(g.id).text.includes('初步估算最早可排')).map(g => g.id));
    seen.fit += can.size;
    for (const i of can)
      for (const k of list(st().shifts).filter(k => k.trainId === G(i).trainId && !k.released)) {
        const h = CB.tryShift(c, i, k.id).hint;
        seen.hint++;
        if (h.includes(X)) bad.add(`${sc} ${S().target(i)} ${k.id}：${h}`);
      }
    for (const p of list(st().people).filter(p => p.active && p.roles.includes('产品'))) {
      CB.store.setMe(p.id);
      for (const q of CB.q.wishes())
        for (const r of q.rows.filter(r => r.targetId && can.has(r.targetId))) {
          seen.day++;
          if (r.dayText.includes(X)) bad.add(`${sc} 产品工作台 ${q.name}：${r.dayText}`);
        }
    }
  }
  ok(seen.fit && seen.hint && seen.day, J(seen));
  eq([...bad].slice(0, 8), []);
});
t('文案 13 早接过单的，被请提前后还答原来那天又没写原因：存不上，提示只说回复没保存，不说“接单未保存”', () => {
  m('m3');
  const id = sync('c-cle');
  CLOUD(D(3, 12));
  go('dma', 'work.ask', { taskId: id }, { wantBy: D(3, 9) });
  const was = J(st()), r = reply('dlb', id, { pd: 7, readyOn: D(3, 12), reason: '' });
  eq(r.ok, false);
  has(errText(r), '原因');
  eq(J(st()), was, '没存上，数据不变');
});
t('文案 14 登记一个 DevOps 查不到的 RR：从需求页关联和从引入页登记，回执标题一样，都说明只登记了单号；查得到的不这么说', () => {
  const no1 = 'RR-9999',
    one = (type: string, no: string) => {
      m('m2');
      const demandId = MAIN().d(), r = go('pm1', type, { demandId }, { rrNo: no });
      eq(st().demands[demandId].rr, no);
      return r;
    },
    W = '本次仅登记 RR 号，后续刷新时再获取 SR、AR';
  m('m2');
  ok(!lookRR(no1).ok);
  const a = one('demand.bindRR', no1), b = one('import.rr', no1);
  eq(a.title, b.title);
  has(a.title, '登记');
  has(a.title, no1);
  for (const r of [a, b]) eq(r.changes.filter(l => l === W).length, 1, J(r.changes));
  for (const k of ['demand.bindRR', 'import.rr']) {
    const r = one(k, 'RR-9001');
    ok(!/登记/.test(J([r.title, r.changes])), J([r.title, r.changes]));
  }
});
t('文案 15 没排期的格子，期望班次下面那行：已派给组、在等回复的写“待评估”，还没分工的写“暂无法估算”', () => {
  const cells = (sc: string) => {
    m(sc);
    const row = CB.q.matrix({}).rows.find(r => r.demandId === MAIN().d())!;
    return ['ta', 'tb'].map(k => {
      const c = row.contents.map(x => x.cells[k]).find(x => x && x.id === tg(k))!;
      eq([c.earliest, !!c.expect], [null, true]);
      return c.groups.length > 0;
    });
  };
  eq(cells('m4'), [true, true]);
  eq(cells('m2'), [false, false]);
  // 有任务但一项都没派给组的，也算没分工
  m('end');
  const g = list(st().targets).find(x => S().target(x.id) === '消息漫游 · Android 主线'), w = C().work(g!.id);
  ok(w.length && w.every(k => !k.groupId));
  const c = CB.q.matrix({}).rows.flatMap(r => r.contents).map(x => x.cells.am).find(x => x && x.id === g!.id)!;
  eq(c.groups.length, 0);
});
t('文案 16 后一步工作量待估、截止日还可能提前的，经理看到的结论也写“暂可按期就绪”；截止日已确定的不带“暂”', () => {
  const note = (who: Id, tid: Id, name: string, type = 'target.withdraw', o: object = {}) => {
    CB.store.setMe(who);
    const pv = CB.act.preview(type, { targetId: tid, reason: '不做了', ...o }), l = pv.impact!.needs.filter(n => n.name === name);
    eq(l.length, 1, `${name} 有 ${l.length} 行`);
    ok(pv.changes.some(x => x.startsWith(name) && x.endsWith(l[0].note)), J(pv.changes));
    return l[0].note;
  },
    soft = (i: Id) => C().needsOf(T(i)).map(w => !!w.unsure),
    CLE = '消息同步 · CloudE 开发';
  m('m4');
  const id = sync('c-cle');
  eq(soft(id), [true, true]);
  eq(note('pm1', tg('ta'), CLE), '按组长回复的日期暂可按期就绪');
  eq(soft('K104'), [false, false]);
  eq(note('dm', 'T3', '同步接口开发'), '按当前进度可按期就绪');
  // 分了人以后，计划和进度一起变好
  const men = (l: Id[]) => ({ people: l, reason: '赶一下' });
  go('dlb', 'task.assign', { taskId: id }, men(['dev10']));
  eq(note('pm1', tg('ta'), CLE), '暂可按期就绪');
  // 进度赶得上、只是计划写得晚：只说计划
  m('m4');
  go('dlb', 'task.assign', { taskId: id }, men(['dev10', 'dev11']));
  go('dlb', 'task.replan', { taskId: id }, { end: D(3, 12), reason: '留点余量' });
  eq(note('pm1', tg('ta'), CLE), '计划暂可按期就绪');
  // 经理替组里改了人，组长收到的那条
  m('m4');
  const n = st().notices.length;
  go('dma', 'task.assign', { taskId: id }, men(['dev10', 'dev11']));
  const l = st().notices.slice(n).filter(q => q.to === 'dlb' && q.text.includes('调整任务'));
  eq(l.length, 1);
  ok(l[0].text.endsWith('，暂可按期就绪'), l[0].text);
  // 协调表：给它的行里要带着“后一步待估”；表怎么写在 plan-pages
  m('m4');
  CB.store.setMe('dma');
  const row = CB.q.coord({ mine: true }).rows.find(k => k.taskId === id)!;
  eq([...row.miss, ...row.fine].map(w => [w.targetId, w.ok, !!w.unsure]), [[tg('ta'), false, true], [tg('tb'), true, true]]);
  ok(CB.act.form('work.ask', { taskId: id }).opts.needs.every(w => w.unsure));
});
t('加 63 批量分人的标题和回执都叫“分人”，按人数算的叫“定人数”；请提前只说能提前的话赶得上哪班；等谁放不下名字就写哪个组', () => {
  m('m3');
  const ids = [sync('c-ifa'), sync('c-afb')];
  CB.store.setMe('dla');
  eq(CB.act.form('task.assignMany', { taskIds: ids }).title, '批量分配：2 项任务');
  eq(
    go('dla', 'task.assignMany', { taskIds: ids }, () => ({
      items: ids.map((taskId, i) => ({
        taskId,
        groupId: 'gcl',
        people: [['dev1'], ['dev2']][i],
        count: 1,
        ownerId: null,
        ratio: 50,
        startOn: null,
        pd: 2
      })),
      reason: '先定下来'
    })).title, '已分配 2 项任务'
  );
  const k = testOf('c-afc');
  CB.store.setMe('tlb');
  eq(CB.act.form('task.assignMany', { taskIds: [k] }).title, '批量安排人数：1 项任务');
  eq(
    go('tlb', 'task.assignMany', { taskIds: [k] }, () => ({
      items: [{ taskId: k, groupId: T(k).groupId, people: [], count: 1, ownerId: null, ratio: 100, startOn: null, pd: 2 }]
    })).title, '已安排 1 项任务的人数'
  );
  m('m4');
  go('dma', 'work.ask', { taskId: sync('c-cle') }, { wantBy: D(3, 9) });
  CB.store.setMe('dma');
  const f = CB.act.form('plan.set', { items: [{ targetId: 'T9010' }] }), j = J(f);
  has(j, '尚未回复。如可提前，该任务满足 3 月班的要求');
  has(j, '预计延期：等待云服务组完成');
  ok(!/回了能赶上|等对方做完|回复后可|等待对方/.test(j));
});
// IOSForA、AndroidForB 只给 A，AndroidForC 只给 B，各两行；CloudE 给 A、B，只带开发。只动 CloudE 时一列补一条测试，组由 SE 点
t('加 4 测试按部件带：消息同步勾四个部件是 7 条，一条测试只给一列；只动 CloudE，A、B 各带一条；都发布了的内容不带行', () => {
  m('m2');
  CB.store.setMe('se1');
  type Rows = Parameters<typeof CB.splitAdd>[1]['rows'];
  const add = (componentId: Id | Id[], rows: Rows = []) => CB.q.splitAdd({
      demandId: MAIN().d(), contentId: MAIN().content(), componentId, rows
    }),
    sig = (l: ReturnType<typeof add>) => l.map(r => [r.phase, r.name, r.targetIds.map(i => G(i).trainId).join()]);
  eq(sig(add(['c-ifa', 'c-afb', 'c-afc', 'c-cle'])), [
    ['开发', '消息同步 IOSForA', 'ta'],
    ['测试', '消息同步 IOSForA', 'ta'],
    ['开发', '消息同步 AndroidForB', 'ta'],
    ['测试', '消息同步 AndroidForB', 'ta'],
    ['开发', '消息同步 AndroidForC', 'tb'],
    ['测试', '消息同步 AndroidForC', 'tb'],
    ['开发', '消息同步 CloudE', 'ta,tb']
  ]);
  eq(sig(add('c-ifa')).length, 2, '先勾 IOSForA，不给 B 带测试');
  const two = add('c-cle');
  eq(sig(two), [['开发', '消息同步 CloudE', 'ta,tb'], ['测试', '消息同步 CloudE（给 A）', 'ta'], ['测试', '消息同步 CloudE（给 B）', 'tb']]);
  eq(two[1].picks, ['gta', 'gtb']);
  eq(two[1].groupId, null);
  fresh();
  const f = CB.act.form('work.split', { demandId: 'D1' }), k = f.opts.contents.find(x => x.name === '基础收发');
  eq([k!.comps.length, f.vals.rows.filter(r => r.contentId === k!.id && !r.id).length], [0, 0]);
});
/* 主线 3 月 11 日：A 的两条客户端开发当天点完成。测试从下一个工作日 3/12 起，不挪到 3/11；测试 2 那天手上有别的活 100，还是 100。
   他自己当天点开始，才算 3/11 */
t('加 3 开发当天点完成，后面的测试从下一个工作日起排，测试的人当天占用不变；自己点了开始才算今天', () => {
  CB.store.reset();
  const l = CB.data.main, at = l.findIndex(w => w.act === 'task.finish' && w.as === 'dev2');
  quietly(() => {
    for (const w of l.slice(0, at)) CB.data.play(w);
  });
  eq(st().today, D(3, 11));
  const ids = syncTests('ta'), who = ids.flatMap(i => T(i).people), day = () => who.map(p => used(p, D(3, 11))), was = day();
  ok(was.length);
  for (const w of l.slice(at, at + 2)) {
    eq(w.act, 'task.finish');
    CB.data.play(w);
  }
  eq(ids.map(i => C().task[i].start), ids.map(() => D(3, 12)));
  eq(day(), was);
  go(T(ids[0]).ownerId!, 'task.start', { taskId: ids[0] });
  eq(C().task[ids[0]].start, D(3, 11));
});

noBadText();
