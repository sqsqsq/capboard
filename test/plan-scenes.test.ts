// 不接平台也能走通、只读来源、示例数字
import {
  C, CB, D, F, G, J, S, T, aboard, act, end, eq, fc, fit, fresh, go, has, list, lookRR, lookVer, no, noBadText, ok, once, part, plans, st,
  t, used
} from './support/plan-check.ts';
import { objs } from './support/plan-line.ts';
import type { Id } from '../src/plan/types.ts';

CB.store.reset();
t('A01 没有 RR 先提、估、分配、开工；上车前必须关联 RR', () => {
  fresh();
  go('pm1', 'demand.create', {}, { name: '聊天背景', contents: [{ name: '', targets: [{ trainId: 'am', shiftId: 'am-9.3', date: null }] }] });
  const d = F().demand('聊天背景'), g = F().target(d, '', 'am');
  const k = part('se1', d, '开发', 2);
  go('dla', 'task.assign', { taskId: k }, { people: ['dla'], ownerId: 'dla', ratio: 50, reason: '赶这一班' });
  go('dla', 'task.start', { taskId: k });
  eq(used('dla', D(3, 5)) >= 50, true);
  go('dm', 'plan.set', { items: [{ targetId: g, shiftId: 'am-9.3' }] });
  ok(CB.q.demand(d)!.missing.some(m => m.code === '没有 RR'));
  CB.store.advanceTo(D(3, 9));
  go('dla', 'task.finish', { taskId: k });
  go('dm', 'target.merge', { targetIds: [g] });
  CB.store.advanceTo(D(3, 15));
  no('RR', 'dm', 'shift.board', { shiftId: 'am-9.3' }, aboard(g));
  eq(CB.q.shift('am-9.3')!.board.rows.find(r => r.target.id === g)!.ok, false);
  go('pm1', 'demand.bindRR', { demandId: d }, { rrNo: 'RR-1120' });
  go('dm', 'shift.board', { shiftId: 'am-9.3' }, aboard(g));
  ok(G(g).board);
});
t('A02 开工以后关联 RR、补 AR：安排和投入不丢、不重复', () => {
  fresh();
  const k = J([T('K1001').people, T('K1001').ratio, T('K1001').left, T('K1001').segs, T('K1001').plan]),
    dev = list(st().tasks).filter(x => x.demandId === 'D10' && x.phase === '开发').length,
    day = C().cal.range(D(3, 1), D(3, 31)),
    u = J(day.map(d => [used('dev2', d), used('dev8', d)])),
    n = Object.keys(st().demands).length;
  go('pm1', 'demand.bindRR', { demandId: 'D10', rrNo: 'RR-1103' });
  eq(J([T('K1001').people, T('K1001').ratio, T('K1001').left, T('K1001').segs, T('K1001').plan]), k);
  eq(J(day.map(d => [used('dev2', d), used('dev8', d)])), u);
  eq(Object.keys(st().demands).length, n);
  ok(T('K1001').arNos.includes('AR-5170'));
  eq(list(st().tasks).filter(x => (x.arNos || []).includes('AR-5170') && x.phase === '开发').length, 1);
  eq(list(st().tasks).filter(x => x.demandId === 'D10' && x.phase === '开发').length, dev + 1, '只多出 AR-5171 那一条建议');
});
t('A03 同列同月几班并行，再加补丁：各有各的日子和测试，后面的不变', () => {
  fresh();
  const reg = () => J(C().shiftsOf('a8').filter(k => k.kind === '常规').map(k => C().shift[k.id])), r = reg();
  go('dm', 'shift.patch', { trainId: 'a8' }, { no: '8.6.1', release: D(3, 19), repairOf: 'a8-8.6', testDays: 1, testPd: 1, crowd: false });
  const p = C().shift[F().shift('a8', '8.6.1')];
  eq(reg(), r);
  eq(p.release, D(3, 19));
  eq([p.testDays, p.testPd], [1, 1]);
  eq([C().shift['a8-8.6'].testDays, C().shift['am-9.3'].testDays], [2, 3]);
  eq([p.crowdFrom || null, !!C().shift['am-9.3'].crowdFrom], [null, true]);
  ok(C().shiftsOf('a8').filter(k => C().shift[k.id].release.startsWith('2027-03')).length >= 4);
});
t('A04 停用维护线：一起迁、单条改、撤出、恢复、归档', () => {
  fresh();
  CB.store.setMe('dm');
  const f = CB.act.form('train.stop', { trainId: 'a8', toTrainId: 'am', toShiftId: 'am-9.4' }).vals,
    was = J([G('T4a').firstPlan, G('T61').released]);
  ok(f.items.length >= 3);
  const pv = CB.act.preview('train.stop', Object.assign({}, f, { reason: '并到主线' }));
  ok(pv.impact!.targets.some(x => x.id === 'T4a'), '预览看得到影响');
  go('dm', 'train.stop', { trainId: 'a8', toTrainId: 'am', toShiftId: 'am-9.4' }, v => ({
    reason: '并到主线',
    items: v.items.map(i => (
      i.targetId === 'T4a' ? { targetId: 'T4a', how: '迁移', shiftId: 'am-9.5' }
        : i.targetId === 'T113' ? { targetId: 'T113', how: '撤出' }
        : { targetId: i.targetId, how: '保留' }
    ))
  }));
  eq([G('T4a').trainId, G('T4a').plan], ['am', 'am-9.5']);
  ok(G('T113').withdrawn);
  eq(G('T5a').trainId, 'a8', '保留的不动');
  eq(J([G('T4a').firstPlan, G('T61').released]), was);
  no('停用', 'dm', 'shift.add', { trainId: 'a8' });
  go('dm', 'train.resume', { trainId: 'a8' });
  eq(st().trains.a8.status, '运行');
  CB.store.loadScene('s10');
  eq(st().trains.a8.status, '归档');
  eq(CB.q.train('a8')!.shifts.filter(k => k.state === '已发布').length > 0, true);
  ok(CB.q.train('a8')!.moved.length && CB.q.train('a8')!.logs.length);
});
t('A05 同一个 RR 先后补三项，同列跨班、同班多项，各排各的', () => {
  fresh();
  const n = Object.keys(st().demands).length;
  for (const [name, sh] of [['扫码登录', 'am-9.3'], ['设备管理', 'am-9.4'], ['登录提醒', 'am-9.4']]) {
    go('pm2', 'content.add', { demandId: 'D9' }, { name, targets: [{ trainId: 'am', shiftId: sh, date: null }] });
    go('dm', 'plan.set', { items: [{ targetId: F().target('D9', name, 'am'), shiftId: sh }] });
  }
  eq(C().contentsOf('D9').length, 4);
  eq(C().targetsOfDemand('D9').map(x => x.plan).sort(), ['am-9.3', 'am-9.3', 'am-9.4', 'am-9.4']);
  eq(Object.keys(st().demands).length, n);
  eq(st().demands.D9.rr, 'RR-1071');
});
t('A06 部分期望、研发又补一项、先排一部分：没给的不报，不一致的才提', () => {
  fresh();
  go('pm1', 'demand.create', {}, {
    name: '群投票',
    contents: [
      { name: '发起投票', targets: [{ trainId: 'am', shiftId: 'am-9.4', date: null }] },
      { name: '投票统计', targets: [{ trainId: 'am', shiftId: null, date: null }] }
    ]
  });
  const d = F().demand('群投票');
  go('se1', 'content.add', { demandId: d }, { name: '匿名投票', targets: [{ trainId: 'am', shiftId: null, date: null }] });
  const [a, b, c] = ['发起投票', '投票统计', '匿名投票'].map(x => F().target(d, x, 'am')),
    cmp = () => Object.fromEntries(CB.q.plan({}).rows.find(r => r.demandId === d)!.targets.map(x => [x.id, x.compare.code]));
  eq(cmp()[b], '没给期望');
  eq(cmp()[c], '研发新增');
  eq(S().gap(b), null);
  eq(cmp()[a], '范围缺失', '给了期望、还没拆出工作');
  part('se1', d, '开发', 2, { targetIds: [a] });
  go('dm', 'plan.set', { items: [{ targetId: a, shiftId: 'am-9.5' }] }, { reason: '和产品说好晚一班' });
  eq(G(b).plan, null);
  eq(cmp()[a], '已说好');
  has(S().gap(a)!.text, '晚');
  has(CB.q.demand(d)!.progress.allOn, '暂无法确定全部发布日期');
  ok(CB.q.plan({}).rows.flatMap(r => r.targets).some(x => x.compare.code === '日期分歧'), '有分歧的要看得见');
});
t('A07 提前只提示，赶不上往后推，恢复了回到计划，改期留首次', () => {
  fresh();
  go('dm', 'plan.set', { items: [{ targetId: 'T3', shiftId: 'am-9.4' }] }, { reason: '晚一班' });
  go('dlb', 'task.ratio', { taskId: 'K104' }, { ratio: 100, reason: '赶接口' });
  eq([G('T3').plan, C().target.T3.early, fc('T3')], ['am-9.4', 'am-9.3', 'am-9.4'], '能提前也只提示，不改预计');
  eq([G('T31').plan, fc('T31')], ['im-9.1', 'im-9.1']);
  no('请填写原因', 'dev3', 'task.left', { taskId: 'K301' }, { left: 9 });
  go('dev3', 'task.left', { taskId: 'K301' }, { left: 9, reason: '接口要重做' });
  eq([G('T31').plan, fc('T31')], ['im-9.1', 'im-9.2']);
  eq(fit('T31'), '赶不上');
  go('dev3', 'task.left', { taskId: 'K301' }, { left: 2.4 });
  eq(fc('T31'), 'im-9.1');
  go('dm', 'plan.set', { items: [{ targetId: 'T31', shiftId: 'im-9.2' }] }, { reason: '让出人手' });
  eq([G('T31').firstPlan!.shiftId, G('T31').plan, fc('T31')], ['im-9.1', 'im-9.2', 'im-9.2']);
  eq(G('T31').plans.map(p => p.shiftId), ['im-9.1', 'im-9.2']);
});
t('A08 一人跨四班 120%，换走 20% 回到 100%；拆开以后一个做完不关整单', () => {
  fresh();
  const four = ['K105', 'K301', 'K401', 'K501'];
  eq(four.map(k => T(k).ratio), [20, 30, 30, 40]);
  eq(used('dev3', D(3, 4)), 120);
  eq(new Set(four.flatMap(k => T(k).serves).map(i => G(i).plan)).size, 4);
  eq(CB.q.person('dev3')!.overs[0].items.length, 4);
  const rest = J(['K301', 'K401', 'K501'].map(k => T(k))), r = go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
  eq(used('dev3', D(3, 4)), 100);
  eq(J(['K301', 'K401', 'K501'].map(k => T(k))), rest);
  ok(r.changes.some(x => x.includes('120% → 100%，不再超出')));
  eq(T('K1001').people.length, 2, '默认一起填一份');
  go('dla', 'task.split', { taskId: 'K1001' }, v => ({ rows: v.rows.map((x, i) => Object.assign(x, { ratio: [50, 100][i] })) }));
  const k = list(st().tasks).filter(x => x.splitFrom === 'K1001'),
    two = k.find(x => x.ownerId === 'dev8')!,
    one = k.find(x => x.ownerId === 'dev2')!;
  CB.store.advanceTo(D(3, 5));
  go('dev8', 'task.finish', { taskId: two.id });
  eq([T(two.id).state, T(one.id).state], ['已完成', '进行中']);
  ok(C().target.T10 && !G('T10').merged);
  eq(used('dev2', D(3, 8)) > 0, true);
});
t('A09 一班配多个部件版本，一个版本支撑几班：分别算、取最早、只占一次', () => {
  fresh();
  const v = CB.q.shift('am-9.3')!.versions;
  eq(v.map(x => x.name), ['Android 客户端 V9.3', '消息服务 V3.2', '账号服务 V5.1']);
  has(v[1].othersText, 'iOS 主线 · 9.1');
  eq([C().codeBy('am-9.3', 'c-msg'), C().codeBy('im-9.1', 'c-msg')], [D(3, 9), D(3, 15)]);
  eq(C().must('K104'), D(3, 9));
  eq(T('K104').serves.length, 2);
  eq(C().pday('dev4', D(3, 8)).items.filter(i => i.taskId === 'K104').length, 1);
  eq(C().pday('dev4', D(3, 8)).items.map(i => [i.taskId, i.ratio]), [['K104', 50], ['K2101', 50]]);
  eq(used('dev4', D(3, 8)), 100);
  go('dm', 'version.map', { shiftId: 'am-9.3' }, x => ({
    rows: x.rows.map(r => (st().versions[r.versionId!].componentId === 'c-msg' ? Object.assign(r, { lead: 5 }) : r))
  }));
  eq(C().must('K104'), D(3, 8));
  eq(C().codeBy('im-9.1', 'c-msg'), D(3, 15), '别的班不跟着变');
  eq([D(3, 16), D(3, 22)].map(d => C().gday('gtb', d).items.some(i => /全量/.test(J(i)))), [true, true]);
  once();
});
t('A10 依赖先到 RR 再到 SR：不重复算；计划没对齐照样提示，只改预计', () => {
  fresh();
  const n = Object.keys(st().needs).length;
  eq(C().must('K1302'), null);
  go('se1', 'need.refine', { needId: 'N4' }, { upKind: 'sr', upId: 'SR-2241' });
  eq(Object.keys(st().needs).length, n);
  ok(C().must('K1302'));
  const l = C().linksOfTask('K1301').find(x => x.targetId === 'T9')!;
  eq([l.by, l.planEnd, l.ready, l.planBad, l.runBad], [D(3, 9), D(3, 18), D(3, 8), true, false]);
  eq(fit('T9'), '有风险');
  has(S().fit('T9').text, '计划晚 9 天');
  const rk = S().risks('T9').find(r => r.code === '对方计划晚')!.text;
  for (const w of ['计划 3 月 18 日完成，晚于截止日（3 月 9 日）9 天', '按当前进度预计 3 月 8 日完成，可按期', '需开发组长乙将计划完成日提前至 3 月 9 日']) has(rk, w);
  const p = plans();
  go('se1', 'need.remove', { needId: 'N3' }, { reason: '换了做法' });
  eq(plans(), p, '去掉依赖不动计划和任务');
  eq(fit('T9'), '赶得上');
});
t('A11 共用工作退回：返修只记一次，可带上没上车的列，等的时候不占人', () => {
  fresh();
  go('dm', 'plan.set', { items: [{ targetId: 'T3', shiftId: 'am-9.4' }] }, { reason: '晚一班' });
  CB.store.advanceTo(D(3, 12));
  go('dev1', 'task.finish', { taskId: 'K102' });
  go('dev4', 'task.finish', { taskId: 'K104' });
  go('dev3', 'task.finish', { taskId: 'K105' });
  go('t1', 'task.start', { taskId: 'K103' });
  go('t3', 'task.start', { taskId: 'K106' });
  CB.store.advanceTo(D(3, 15));
  const k104 = J([T('K104').state, T('K104').doneOn, T('K104').segs]);
  go('t1', 'test.reject', { taskId: 'K103' }, { fixIds: ['K104'], reason: '断网重连后消息重复' });
  const fx = list(st().tasks).find(k => k.phase === '返修' && k.fixOf === 'K104')!;
  eq([fx.state, fx.serves, T('K103').state, T('K106').state], ['等确认返修', ['T3'], '等修复', '进行中'], '默认只影响退回的那一列');
  eq(used('t1', D(3, 17)), 0, '等返修不占人');
  eq(used('dev4', D(3, 17)), 0, '确认以前不占人');
  go('dev4', 'fix.confirm', { taskId: fx.id }, { left: 1, alsoTargetIds: ['T4'] });
  eq(T(fx.id).serves, ['T3', 'T4']);
  eq(T('K106').state, '等修复');
  eq(list(st().tasks).filter(k => k.phase === '返修' && k.fixOf === 'K104').length, 1);
  eq(J([T('K104').state, T('K104').doneOn, T('K104').segs]), k104);
  eq(list(st().rounds).filter(r => r.testId === 'K103').map(r => [r.no, r.result, r.reason]), [[1, '退回', '断网重连后消息重复']]);
  eq([G('T1').released!.on, G('T2').released!.on], [D(2, 25), D(2, 26)]);
  once();
});
t('A12 同班两项：合入了还在测的能上车，测完没合入的不自动上；上车、发布不替人点完成', () => {
  fresh(null, D(3, 15));
  const load = used('t4', D(3, 16));
  ok(load > 0);
  CB.store.setMe('dm');
  eq(CB.act.form('shift.board', { shiftId: 'am-9.3' }).vals.items.find(i => i.targetId === 'T72')!.how, '先不定', '没合入的不替人选上车');
  go('dm', 'shift.board', { shiftId: 'am-9.3' }, aboard('T71'));
  ok(G('T71').board);
  eq(G('T72').board, null);
  eq(T('K702').state, '进行中');
  eq(used('t4', D(3, 16)), load);
  CB.store.advanceTo(D(3, 25));
  go('dm', 'shift.release', { shiftId: 'am-9.3' });
  ok(G('T71').released);
  eq([!!G('T72').released, !!G('T5').released], [false, false]);
  eq(T('K702').state, '进行中', '发布也不替人点完成');
});
t('A13 补丁修原来的、也能带新需求；专项和临时事务不要 RR', () => {
  fresh();
  go('dm', 'shift.patch', { trainId: 'am' }, { no: '9.2.1', release: D(3, 12), repairOf: 'am-9.2', testDays: 1, testPd: 1, crowd: false });
  const p = F().shift('am', '9.2.1'), old = J(G('T1'));
  go('pm1', 'content.add', { demandId: 'D1' }, { name: '收发修复', targets: [{ trainId: 'am', shiftId: p, date: null }] });
  const fixT = F().target('D1', '收发修复', 'am');
  go('dm', 'plan.set', { items: [{ targetId: fixT, shiftId: p }, { targetId: 'T16', shiftId: p }] }, { reason: '跟补丁一起发' });
  eq(J(G('T1')), old, '首次交付的记录不改');
  eq(st().demands.D16.rr, null);
  eq(used('dev8', D(3, 8)), 70);
  CB.store.advanceTo(C().shift[p].seal);
  go('dm', 'shift.board', { shiftId: p }, aboard(fixT, 'T16'));
  ok(G('T16').board, '临时事务没有 RR 也能上车');
  CB.store.advanceTo(D(3, 12));
  go('dm', 'shift.release', { shiftId: p });
  const q = (k: string) => CB.q.analysis({ from: D(3, 1), to: D(3, 31), shiftKind: k }).rows.map(r => r.name);
  ok(!q('常规').some(x => x.includes('收发修复')));
  ok(q('补丁').some(x => x.includes('收发修复')));
  eq(st().demands.D15.noTrain, true);
  ok(used('dev7', D(3, 22)) >= 30);
});
t('A14 发布以后追加范围：目标、内容、RR 分开汇总，以前的数不变', () => {
  fresh(null, D(3, 5));
  const feb = () => J(CB.q.analysis({ from: D(2, 1), to: D(2, 28) }).rows), was = feb();
  go('dm', 'shift.release', { shiftId: 'a8-8.5.1' });
  has(CB.q.demand('D17')!.progress.text, '当前范围已全部交付');
  go('pm2', 'content.add', { demandId: 'D17' }, { name: '跟随系统', targets: [{ trainId: 'am', shiftId: 'am-9.4', date: null }] });
  has(CB.q.demand('D17')!.progress.text, '2 项交付内容中 1 项已完整交付，2 个交付目标中 1 个已发布');
  eq(feb(), was);
  eq(G('T17').released!.on, D(3, 5));
});
t('A15 旧需求改过计划、已上车等发布：首次、调整、上车、人和报告都在，不多出云侧发布', () => {
  fresh();
  const g = G('T17');
  ok(st().demands.D17.legacy);
  eq([g.firstPlan!.shiftId === g.plan, g.plans.length > 1, !!g.board], [false, true, true]);
  eq(T('K1701').people, ['dev1']);
  ok(T('K1701').segs.length);
  ok(CB.q.logs({ demandId: 'D17' }).rows.length);
  eq(C().targetsOfDemand('D17').length, 1);
  ok(!list(st().trains).some(x => /消息服务|账号服务|云/.test(x.name)), '部件不当火车');
});
t('B01 新 RR 先没有 SR 也能规划；后来有了，刷新自动进来，不重复', () => {
  fresh();
  go('pm1', 'import.rr', { rrNo: 'RR-1120' });
  const d = list(st().demands).find(x => x.rr === 'RR-1120')!.id;
  eq(list(st().srs).filter(x => x.demandId === d).length, 0);
  if (!C().contentsOf(d).length || !C().targetsOfDemand(d).length)
    if (C().contentsOf(d).length)
      go('pm1', 'content.edit', { contentId: C().contentsOf(d)[0].id }, { addTrains: [{ trainId: 'am', shiftId: 'am-9.4', date: null }] });
    else go('pm1', 'content.add', { demandId: d }, { name: '语音转文字', targets: [{ trainId: 'am', shiftId: 'am-9.4', date: null }] });
  const g = C().targetsOfDemand(d)[0].id;
  go('dm', 'plan.set', { items: [{ targetId: g, shiftId: 'am-9.4' }] });
  eq(G(g).plan, 'am-9.4');
  CB.store.setSourceMode('newAr');
  go('se1', 'source.refresh', { scope: 'all' });
  ok(st().srs['SR-2260'] && st().ars['AR-5180'] && st().ars['AR-5131'], '范围里新增的自动进来');
  const a = objs(), r = go('se1', 'source.refresh', { scope: 'all' });
  has(r.title, '未发现变化');
  eq(objs(), a);
  eq(list(st().tasks).filter(k => (k.arNos || []).includes('AR-5131') && k.phase === '开发').length, 1);
  eq(list(st().tasks).filter(k => (k.arNos || []).includes('AR-5119') && k.phase === '开发').length, 1);
});
t('B02 从班次查版本：直接命中 SR、AR，只补出来的父项分得清，RR 没有版本', () => {
  CB.store.loadScene('s3');
  const sh = F().shift(F().train('桌面端主线'), '1.0'), q = lookVer({ shiftId: sh })!;
  eq([q.counts.rr, q.counts.sr, q.counts.ar], [1, 2, 3]);
  const srs = q.rrs[0].srs;
  eq(Object.fromEntries(srs.map(r => [r.no, r.basis])), { 'SR-2301': '直接命中', 'SR-2302': '补出来的父项' });
  eq(q.counts.srParent, 1);
  ok(!('ver' in q.rrs[0]) && !('versionId' in q.rrs[0]));
  ok(srs.every(r => r.ars.every(a => a.basis === '直接命中')));
});
t('B03 先按版本再按 RR、反过来，都是同一份，不重复建、不重复通知', () => {
  const setup = () => CB.store.loadScene('s3'), sh = () => F().shift(F().train('桌面端主线'), '1.0');
  setup();
  go('dm', 'import.version', { shiftId: sh() });
  const a = objs();
  const one = act('dm', 'import.rr', { rrNo: 'RR-1130' });
  eq(objs(), Object.assign({}, a, one.ok ? { n: st().notices.length } : {}));
  eq(st().notices.length, a.n);
  setup();
  go('dm', 'import.rr', { rrNo: 'RR-1130' });
  const b = objs();
  act('dm', 'import.version', { shiftId: sh() });
  const e = objs();
  eq([b.d, b.sr, b.ar], [a.d, a.sr, a.ar]);
  eq([e.d, e.sr, e.ar, e.k], [a.d, a.sr, a.ar, b.k]);
  eq(b.k, a.k);
});
t('B04 共用版本关联几班：不自动扩散；范围外的不进待办', () => {
  fresh();
  eq(lookVer({ shiftId: 'am-9.3' })!.ok, true);
  eq(st().srs['SR-2203'].serve.slice().sort(), ['T3', 'T4']);
  ok(list(st().shifts).filter(k => k.maps.some(m => m.versionId === 'v-msg-3.2')).length >= 3);
  eq(st().srs['SR-2232'].managed, false);
  eq(st().ars['AR-5133'].managed, false);
  eq(list(st().tasks).some(k => (k.arNos || []).includes('AR-5133')), false);
  for (const p of CB.store.identities()) {
    CB.store.setMe(p.id);
    ok(!/2232|5133|草稿/.test(J([CB.q.home(), CB.q.mine()])), `${p.name} 的工作台出现了范围外的工作`);
  }
});
t('B05 人对上了、工作量单位不明：带出人，工作量只参考，确认前占用是零', () => {
  fresh();
  const k = CB.q.task('K1101')!;
  eq(k.suggest!.people.map(p => p.name), ['开发 6']);
  has(k.suggest!.work, '单位未注明');
  ok(T('K1101').pd !== 40);
  eq(T('K1101').people, []);
  eq(C().cal.range(D(3, 4), D(4, 30)).some(d => C().pday('dev6', d).items.some(i => i.taskId === 'K1101')), false);
  go('dla', 'task.assign', { taskId: 'K1101' }, { startOn: D(3, 15) });
  eq(C().pday('dev6', D(3, 16)).items.some(i => i.taskId === 'K1101'), true);
});
t('B06 版本、负责人、工作量变了：只更新参考，计划、日历、人、投入不动', () => {
  fresh();
  const p = plans(), sh = J(C().shift);
  CB.store.setSourceMode('version');
  go('dm', 'source.refresh', { scope: 'all' });
  CB.store.setSourceMode('people');
  go('dm', 'source.refresh', { scope: 'all' });
  eq(plans(), p);
  eq(J(C().shift), sh);
  eq([st().srs['SR-2204'].verText, [st().ars['AR-5119'].dev].flat().join('、'), st().ars['AR-5119'].work], ['V9.4', '开发 2', 12]);
  const df = list(st().diffs).filter(q => q.status === '等处理').map(q => q.kind);
  ok(df.includes('版本') && df.includes('没有对应班次') && df.includes('人员'));
  go('dm', 'diff.handle', { diffId: F().diff('SR-2204') }, { how: '改计划' });
  // T3 里还有没改版的 SR-2203：它留在原来那班，改了版的 SR-2204 拆出来单独改班，首次计划带过去
  const g = G(st().srs['SR-2204'].serve[0]);
  eq([g.plan, g.firstPlan!.shiftId, G('T3').plan, st().srs['SR-2203'].serve.includes('T3')], ['am-9.4', 'am-9.3', 'am-9.3', true], '人确认了才改计划');
});
t('B07 平台的日期、状态、评审一概不取', () => {
  fresh('newAr');
  go('se1', 'source.refresh', { scope: 'all' });
  go('dm', 'import.rr', { rrNo: 'RR-1130' });
  const raw = CB.data.sourceRows('newAr'),
    words = [...new Set([...raw.rr, ...raw.sr, ...raw.ar].flatMap(r => [...Object.keys(r.raw), ...Object.values(r.raw)]))].filter(
      w => !/^2027-/.test(w)
    );
  ok(words.length > 5);
  const all = J([st(), CB.q.source(), CB.q.diffs({}), lookRR('RR-1042'), lookVer({ shiftId: 'am-9.3' })]);
  for (const w of words.filter(w => w !== '通过')) ok(!all.includes(w), `出现了平台字段“${w}”`);
});
t('B08 少了子项、没权限、连不上：不当成删了，不放人，不说全同步了；断开也能用', () => {
  for (const m of ['missing', 'noauth', 'down']) {
    fresh(m);
    const p = plans(), a = objs(), r = go('se1', 'source.refresh', { scope: 'all' });
    eq(plans(), p);
    eq([objs().sr, objs().ar, objs().k], [a.sr, a.ar, a.k]);
    ok(!/取得全部|未发现变化|处变化$/.test(r.title), `${m}：${r.title}`);
    has(r.title, m === 'down' ? '无法连接 DevOps' : '仅取得部分数据');
  }
  go('adm', 'source.toggle', {}, { on: false });
  eq(st().sourceOn, false);
  go('pm1', 'demand.create', {}, { name: '断开也能提' });
  go('dla', 'task.assign', { taskId: 'K109' }, { startOn: D(3, 22) });
  no('', 'se1', 'source.refresh', { scope: 'all' });
});
t('第 2 章：3 项内容、6 个目标、2 个已发布、1 个没排期', () => {
  fresh();
  eq(CB.q.demand('D1')!.progress.text, '3 项交付内容中 1 项已完整交付，6 个交付目标中 2 个已发布，另有 1 个未排期');
});
t('6.1 两人各 50% 做 4 人天要 4 个工作日，拆开各 2 人天、100% 和 50% 分别 2、4 个', () => {
  fresh();
  const c = C();
  eq([T('K1001').people.length, T('K1001').ratio, T('K1001').left], [2, 50, 4]);
  eq(c.cal.range(D(3, 4), end('K1001')).length, 4);
  go('dla', 'task.split', { taskId: 'K1001' }, v => ({ rows: v.rows.map((x, i) => Object.assign(x, { ratio: [50, 100][i] })) }));
  eq(list(st().tasks).filter(k => k.splitFrom === 'K1001').map(k => C().cal.range(D(3, 4), end(k.id)).length).sort(), [2, 4]);
});
t('7.2 3 月 15 日封版，往回留 3 个工作日测试，3 月 10 日就要交测', () => {
  fresh();
  eq(C().shift['am-9.3'].seal, D(3, 15));
  eq(T('K103').pd, 3);
  eq(C().cal.add(C().shift['am-9.3'].seal, 1 - 3), D(3, 11));
  eq(C().latest('T3', 'am-9.3', T('K102')), D(3, 10));
});
t('7.2 共用工作 3 月 9、15、18 日要，预计 12 日，只有第一个来不及；第一个改期后最早变 15 日', () => {
  fresh();
  const l = C().linksOfTask('K104'), by = l.map(x => x.by).sort();
  eq(by.slice(0, 3), [D(3, 9), D(3, 15), D(3, 18)]);
  eq(end('K104'), D(3, 12));
  eq(l.filter(x => x.runBad).map(x => x.targetId), ['T3']);
  go('dm', 'plan.set', { items: [{ targetId: 'T3', shiftId: 'am-9.4' }] }, { reason: '晚一班' });
  eq(C().must('K104'), D(3, 15));
  eq(C().linksOfTask('K104').some(x => x.runBad), false);
});
t('7.2 四行提示：对方计划晚 / 按进度晚 / 两个都有 / 对方没安排', () => {
  fresh();
  const l = (k: Id, g: Id) => {
    const x = C().linksOfTask(k).find(q => q.targetId === g)!;
    return [x.by, x.planEnd, x.ready, x.planBad, x.runBad];
  };
  eq(l('K1301', 'T9'), [D(3, 9), D(3, 18), D(3, 8), true, false]);
  go('dev4', 'task.left', { taskId: 'K104' }, { left: 8, reason: '接口要重做' });
  eq(l('K104', 'T3'), [D(3, 9), D(3, 8), D(3, 16), false, true]);
  go('dev7', 'task.left', { taskId: 'K1301' }, { left: 4.8, reason: '接口要重做' });
  eq(l('K1301', 'T9'), [D(3, 9), D(3, 18), D(3, 16), true, true]);
  go('se1', 'need.add', { downTargetIds: ['T9'] }, { upKind: 'sr', upId: 'SR-2241', downTargetIds: ['T9'], cond: '接口可联调' });
  const x = C().linksOfTask('K1302').find(q => q.targetId === 'T9')!;
  eq([x.by, x.planEnd || null, x.state], [D(3, 9), null, '对方没安排']);
  ok(fit('T9') !== '赶得上');
});
t('8.3 首次计划兑现 7/8，完整内容 3/4；后来改计划不改这个数', () => {
  fresh();
  const q = () => {
    const a = CB.q.analysis({ from: D(2, 1), to: D(2, 28) });
    return [a.target.text, a.content.text];
  };
  eq(q(), ['7/8', '3/4']);
  eq(G('T24').plans.length, 2);
});

noBadText();
