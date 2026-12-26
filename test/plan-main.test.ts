// 十步主线，从头走到尾
import { C, CB, D, F, G, J, T, end, eq, fc, has, list, noBadText, ok, once, st, t, used } from './support/plan-check.ts';
import { run } from './support/plan-line.ts';

const M = { desk: '', v: '', vd: '', vt: '' };   // 前几步建出来的，后面接着用
CB.store.reset();
t('第 1 步 建第四列、选部件版本、加补丁、改规则', () => {
  const im0 = C().shiftsOf('im').map(k => [k.id, C().shift[k.id].seal, C().shift[k.id].release]);
  run(1);
  M.desk = F().train('桌面端主线');
  const d1 = F().shift(M.desk, '1.0');
  eq(list(st().trains).length, 7);
  eq(C().shiftsOf(M.desk).length, 4);
  eq(CB.q.shift(d1)!.versions.map(v => v.name), ['桌面客户端 V1.0', '消息服务 V3.4']);
  ok(C().codeBy(d1, 'c-msg') < C().codeBy(d1, 'c-desk'), '消息服务要提前就绪');
  eq(im0.every(([id, a, b]) => C().shift[id].seal === a && C().shift[id].release === b), true, '加补丁不动后面的常规班次');
  eq(st().shifts[F().shift('im', '9.1.1')].kind, '补丁');
  eq(C().shift['am-9.3'].testPd, 10);
  eq(C().shift['am-9.2'].testPd, 9, '发过的班次不跟着改');
});
t('第 2 步 没有 RR 号，提需求、估、分配、开工', () => {
  run(2);
  M.v = F().demand('语音转文字');
  M.vd = F().task(M.v, '开发');
  M.vt = F().target(M.v, '', 'am');
  eq(st().demands[M.v].rr, null);
  eq(T(M.vd).state, '进行中');
  eq(used('dev2', D(3, 10)), 50);
  eq(G(M.vt).plan, null);
  ok(CB.q.demand(M.v)!.missing.some(m => m.code === '没有 RR'), '要提醒没有 RR');
  eq(C().contentsOf('D11').length, 2);
});
t('第 3 步 关联 RR 不重建，按部件版本引入 1 RR / 2 SR / 3 AR', () => {
  const before = J([T(M.vd), T('K1001').people, T('K1001').segs, used('dev2', D(3, 5)), used('dev8', D(3, 5))]),
    hold = ['dev2', 'dev5', 'dev8', 't4'].map(p => C().cal.range(D(3, 4), D(4, 30)).map(d => used(p, d)));
  const n = Object.keys(st().demands).length, r = run(3, 0, 3);
  eq(J([T(M.vd), T('K1001').people, T('K1001').segs, used('dev2', D(3, 5)), used('dev8', D(3, 5))]), before);
  eq(st().demands[M.v].rr, 'RR-1120');
  eq(st().demands.D10.rr, 'RR-1103');
  eq(Object.keys(st().demands).length, n + 1);
  has(r[2]!.receipt!.title, '2 个 SR、3 个 AR');
  eq(list(st().srs).filter(x => x.rrNo === 'RR-1130').map(x => x.no).sort(), ['SR-2301', 'SR-2302']);
  eq(list(st().ars).filter(a => /^AR-53/.test(a.no)).length, 3);
  eq(['dev2', 'dev5', 'dev8', 't4'].map(p => C().cal.range(D(3, 4), D(4, 30)).map(d => used(p, d))), hold, '带出来的建议不占人');
  const sw = F().task('D10', '开发', '补拉开关');
  eq([T(sw).groupId, T(sw).suggest!.groupId, T(sw).pd], [null, 'gcl', 0]);
  run(3, 3);
  eq([T(sw).groupId, T(sw).pd, T(sw).reply!.how], ['gcl', 1, '接'], 'SE 分工、组长接单以后才有估算');
});
t('第 4 步 依赖说清到 SR，两边对日子，改掉最早的下游', () => {
  eq(C().must('K104'), D(3, 9));
  eq(C().must('K1302'), null);
  const up = J(T('K104').plan);
  run(4);
  eq(st().needs.N4.upId, 'SR-2241');
  ok(C().must('K1302'), '隐私授权接口有了要求日');
  eq(C().linksOfTask('K1301').some(l => l.planBad), false);
  eq(C().must('K104'), D(3, 15));
  eq(J(T('K104').plan), up, '下游改期不动上游的计划');
  eq(G('T3').plan, 'am-9.4');
  eq(G('T3').firstPlan!.shiftId, 'am-9.3');
  eq(C().linksOfTask('K104').some(l => l.runBad), false);
});
t('第 5 步 排顺序，先排一部分，没排的照样挂着', () => {
  run(5);
  eq(st().order.slice(0, 3), ['D1', 'D9', M.v]);
  eq(G('T111').plan, 'am-9.4');
  eq(G(M.vt).plan, 'am-9.4');
  eq(G('T6').plan, 'im-9.2');
  eq(G('T112').plan, null);
  eq(G('T113').plan, null);
});
t('第 6 步 分配、开发 3 换走 20%、拆开各填各的', () => {
  eq(used('dev3', D(3, 4)), 120);
  run(6);
  eq(used('dev3', D(3, 4)), 100);
  eq(C().overs('person', 'dev3').length, 0);
  eq(T('K105').people, ['dev6']);
  eq(T('K112').people, ['dev6'], '配合测试一起换');
  eq(['K301', 'K401', 'K501'].map(k => [T(k).people[0], T(k).ratio]), [['dev3', 30], ['dev3', 30], ['dev3', 40]]);
  const kids = list(st().tasks).filter(k => k.splitFrom === 'K1001');
  eq(kids.map(k => [k.ownerId, k.pd, k.ratio, end(k.id)]).sort(), [['dev2', 2, 50, D(3, 9)], ['dev8', 2, 100, D(3, 5)]]);
  once();
});
t('第 7 步 确认返修、复测、再退回、再修、通过，每轮都在', () => {
  const k801 = J(T('K801'));
  run(7);
  eq(list(st().rounds).filter(r => r.testId === 'K802').map(r => [r.no, r.result]), [[1, '退回'], [2, '通过']]);
  eq(list(st().rounds).filter(r => r.testId === 'K903').map(r => r.result), ['退回', '通过']);
  eq(J(T('K801')), k801, '原来的完成记录不改');
  eq(st().today, D(3, 15));
  eq(st().shifts['a8-8.5.1'].released!.on, D(3, 5));
  ok(G('T5a').board, '弱网重连上了 8.6');
  ok(st().notices.some(n => n.to === 't2' && n.text.includes('上一轮退回原因：弱网下图片一直转圈')), '复测通知带上次原因');
});
t('第 8 步 封版那天定上车、没上车的写明去哪、发布、追加范围', () => {
  run(8);
  eq(['T5', 'T71', 'T62', 'T8', 'T9'].map(i => (G(i).released || {}).shiftId), Array(5).fill('am-9.3'));
  eq(['T72', 'T10', 'T16'].map(i => !!G(i).released), [false, false, false]);
  eq([G('T72').firstPlan!.shiftId, G('T72').plan], ['am-9.3', 'am-9.4']);
  eq(['T10', 'T16'].map(i => [G(i).firstPlan!.shiftId, G(i).plan]), [['am-9.3', 'am-9.4'], ['am-9.3', 'am-9.4']], '定上车时当场改计划，首次计划留着');
  eq(fc('T10'), 'am-9.4');
  eq(C().contentsOf('D1').length, 4);
  has(CB.q.demand('D1')!.progress.text, '4 项交付内容中 1 项已完整交付，8 个交付目标中 3 个已发布');
  eq(G('T1').released!.on, D(2, 25), '以前交付的不变');
});
t('第 9 步 停用维护线，迁走、撤出、归档，历史还在', () => {
  const old = J(['T61', 'T17', 'T5a'].map(i => G(i).released));
  run(9);
  eq(st().trains.a8.status, '归档');
  eq([G('T4a').trainId, G('T4a').plan, G('T4a').firstPlan!.shiftId], ['am', 'am-9.5', 'a8-8.7']);
  ok(G('T113').withdrawn);
  eq(J(['T61', 'T17', 'T5a'].map(i => G(i).released)), old);
});
t('第 10 步 刷新来源：新增的自动进来，重复刷新不重复，计划不动', () => {
  const p = J(list(st().targets).map(x => [x.id, x.plan]));
  const r = run(10).filter(Boolean).filter(x => x!.receipt).map(x => x!.receipt!.title);
  has(r[0], '4 项变化');
  has(r[1], '未发现变化');
  eq(J(list(st().targets).slice(0, JSON.parse(p).length).map(x => [x.id, x.plan])), p);
  eq(st().srs['SR-2230'].contentId, F().content('D1', '消息漫游'));
  eq(list(st().tasks).filter(k => (k.arNos || []).includes('AR-5131')).length, 1);
  ok(st().people[list(st().people).find(x => x.name === '开发 9')!.id]);
  once();
});
const walked = J(st());
t('场景起点每次重放都一样，走完和主线一样', () => {
  for (const k of CB.store.scenes()) {
    CB.store.loadScene(k.id);
    const a = J(st());
    CB.store.reset();
    CB.store.loadScene(k.id);
    eq(J(st()), a, k.id);
  }
  CB.store.loadScene('end');
  eq(J(st()), walked);
});

noBadText();
