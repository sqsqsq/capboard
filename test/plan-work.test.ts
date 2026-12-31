// 几个人一起管、分工、接单、协调
import assert from 'node:assert/strict';
import {
  C, CB, D, F, G, J, S, T, act, end, eq, fc, fresh, go, has, list, lookVer, more, no, noBadText, ok, once, own, part, st, t, used, type Case
} from './support/plan-check.ts';
import { newVers } from './support/plan-samples.ts';
import type { Day, FieldError, Id, Phase, Reply, State, Task } from '../src/plan/types.ts';
import {
  both, CLOUD, coord, errText, home, m, MAIN, missing, need, ONE, others, reply, run, said, SCENES, sync, SYNC_NAME, syncTest, syncTests,
  testOf, tg, TWO
} from './support/plan-line.ts';
import type { FormFor, Payload } from '../src/plan/ops.ts';

CB.store.reset();
fresh();
go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
const waitOf = (g: Id) => list(st().tasks)
  .filter(k => k.groupId === g && k.state === '等分配' && ['开发', '测试'].includes(k.phase) && !k.reply)
  .map(k => k.id);
// 等这个组接的
const cardOf = (id: Id) => CB.q.demand(st().contents[G(id).contentId].demandId)!.contents.flatMap(k => k.targets).find(x => x.id === id);
const notes = (who: Id) => st().notices.filter(n => n.to === who).length;
const load = () => J([
  list(st().people).map(p => C().cal.range(D(3, 4), D(4, 30)).map(d => C().pday(p.id, d).used)),
  Object.keys(st().groups).map(g => C().cal.range(D(3, 4), D(4, 30)).map(d => C().gday(g, d).used))
]);
const fixed = () => J(['ta', 'tb'].map(k => [G(tg(k)).plan, G(tg(k)).firstPlan, G(tg(k)).plans, G(tg(k)).expect]));
/* 前提：A 封版 3/15，B 封版 3/19，CloudE 都提前 4 个工作日。
   A：15 往回 12、11、10、9 → 3/9。B：19 往回 18、17、16、15 → 3/15。
   A 的测试最多 4 天：15、12、11、10 → 从 3/10 测，开发 3/9 前，还是 3/9。5 天就要 3/8，例子不成立。B 同理：19、18、17、16 → 3/15。 */
t('N5 的前提：CloudE 对 A 是 3 月 9 日、对 B 是 3 月 15 日；A、B 每条测试都不超过 4 个工作日', () => {
  m('m3');
  eq([C().shift['ta-3'].seal, C().shift['tb-3'].seal], [D(3, 15), D(3, 19)]);
  eq([need(sync('c-cle'), tg('ta'))!.by, need(sync('c-cle'), tg('tb'))!.by], [D(3, 9), D(3, 15)]);
  eq(CB.q.task(sync('c-cle'))!.must, D(3, 9));
  m('m5');
  const l = list(st().tasks).filter(k => k.phase === '测试' && k.state !== '已完成' && k.serves.some(i => ['ta', 'tb'].includes(G(i).trainId)));
  eq(l.length, 4);
  ok(l.every(k => Math.ceil(k.pd * 100 / (Math.max(1, k.count || 0, k.people.length) * k.ratio)) <= 4));
});
// 只验设计里列的“一列火车的事”。引入、刷新、全量测试安排不在里面，照旧
t('N1 甲看 A、B，乙看 B，丙看 C；B 只有一份；不归他管的办不了，直接提交也拦，管理员能代办', () => {
  fresh();
  const mine = (id: Id) => {
    CB.store.setMe(id);
    return CB.q.myTrains().ids.slice().sort();
  };
  eq([mine('dma'), mine('dmb'), mine('dmc')], [['ta', 'tb'], ['tb'], ['tc']]);
  go('dma', 'shift.edit', { shiftId: 'tb-4' }, { release: D(4, 29), reason: '月底最后一天有活动' });
  CB.store.setMe('dmb');
  eq(CB.q.shift('tb-4')!.release, D(4, 29));
  const wear = G(CB.data.pick.target(CB.data.pick.demand('通知设置'), '', 'ta')).id,
    tries: Case[] = [
      ['train.edit', { trainId: 'ta' }, { name: '改个名' }],
      ['train.scope', { trainId: 'ta' }, { components: ['c-ifa'] }],
      ['train.stop', { trainId: 'ta' }, { reason: '试' }],
      ['shift.add', { trainId: 'ta' }],
      ['shift.edit', { shiftId: 'ta-4' }, { release: D(4, 22), reason: '试' }],
      ['version.map', { shiftId: 'ta-4' }],
      ['plan.set', { items: [{ targetId: wear, shiftId: 'ta-4' }] }, { reason: '试' }],
      ['target.merge', { targetIds: [wear] }]
    ];
  for (const who of ['dmc', 'dla']) {                                         // 丙是别的列的管理人；开发组长也是 4 级，但哪一列都不管
    CB.store.setMe(who);
    for (const a of [...CB.q.train('ta')!.acts, ...CB.q.shift('ta-4')!.acts].filter(
      a => a.type !== 'train.add' && /^(train|shift|version|target|plan\.set)/.test(a.type)
    )) {
      eq(a.ok, false, `${who} 不该能办 ${a.type}`);
      has(a.reason, '开发经理甲');
    }
    for (const [type, p, set] of tries) {
      const s0 = J(st()), r = CB.act.commit(type, { ...p, ...set });
      eq(r.ok, false, `${who} 直接提交 ${type}`);
      has(errText(r), '开发经理甲');
      eq(J(st()), s0, `${who} ${type} 没办成却改了数据`);
    }
  }
  go('adm', 'shift.edit', { shiftId: 'ta-4' }, { release: D(4, 22), reason: '代甲改' });
  eq(C().shift['ta-4'].release, D(4, 22));
});
// 通知设置已经在看板上，SR-9005 只给 A 用。从 B 查同一个 CloudE 版本会一起查到它
t('N3 从 B 按版本查，看得到只给 A 用的 SR-9005；照默认引入，它还是只给 A，不算 B 的；从 A 去掉 CloudE，B 一个字不变', () => {
  const of = (train: Id) => J([
    list(st().shifts).filter(k => k.trainId === train),
    list(st().tasks).filter(k => k.serves.some(i => G(i).trainId === train)),
    list(st().targets).filter(x => x.trainId === train)
  ]);
  fresh();
  const L = lookVer({ shiftId: 'tb-3' })!;
  ok('rrs' in L, '按版本查的，要带各条 RR');
  const sr = L.rrs.flatMap(g => g.srs).find(r => r.no === 'SR-9005');
  ok(sr, '要看得到');
  const note = MAIN().dev(CB.data.pick.demand('通知设置'), 'c-cle'), was = J([T(note).serves, st().srs['SR-9005'].serve]);
  ok(T(note).serves.every(i => G(i).trainId === 'ta'));
  act('dmb', 'import.version', { shiftId: 'tb-3' }, v => {
    ok(!((v.serveTrains || {})['SR-9005'] || []).includes('tb'), '默认不能给 B 勾上');
    return v;
  });
  eq(J([T(note).serves, st().srs['SR-9005'].serve]), was);
  CB.store.setMe('dmb');
  ok(!CB.q.shift('tb-3')!.tasks.some(k => k.id === note), '不算 B 的工作');
  ok(CB.q.shift('ta-3')!.tasks.some(k => k.id === note), '算 A 的工作');
  ok(!coord('dmb').some(r => r.taskId === note));
  m('m3');
  const b = of('tb'), v = list(st().versions).filter(x => x.no === '1.0.199.399' && x.componentId === 'c-cle').length;
  go('dma', 'train.scope', { trainId: 'ta' }, { components: ['c-ifa', 'c-afb'], shiftIds: ['ta-3', 'ta-4'] });
  ok(!st().shifts['ta-3'].maps.some(x => x.componentId === 'c-cle'));
  eq(of('tb'), b);
  eq(list(st().versions).filter(x => x.no === '1.0.199.399' && x.componentId === 'c-cle').length, v);
  ok(T(sync('c-cle')).serves.includes(tg('ta')), '工作还在，也还给 A 用');
});
// 用只走 A 4 月班的需求：那一班版本还没选，正好验“先定组、后定版本”
const cloudOnly = () => {
  fresh();
  go('pm1', 'demand.create', {}, {
    name: '免打扰时段',
    contents: [{ name: '免打扰时段', targets: [{ trainId: 'ta', shiftId: 'ta-4', date: null }] }]
  });
  const d = CB.data.pick.demand('免打扰时段');
  CB.store.setMe('se1');
  return { d, rows: CB.q.splitAdd({ demandId: d, contentId: CB.data.pick.content(d), componentId: 'c-cle', rows: [] }) };
};
t('N4 CloudE 默认两个开发组、两个测试组：SE 这次减一个加一个，减掉的没有待办，默认不变；后来补版本不用重接', () => {
  const { d, rows } = cloudOnly(), dev = rows.filter(r => r.phase === '开发'), test = rows.filter(r => r.phase === '测试');
  eq([dev.length, dev[0].groupId || null, dev[0].picks.slice().sort()], [1, null, ['gin', 'gsv']]);
  eq([test.length, test[0].groupId || null, test[0].picks.slice().sort()], [1, null, ['gta', 'gtb']]);
  const was = { gin: waitOf('gin'), gta: waitOf('gta') };
  go('dm', 'comp.edit', { componentId: 'c-cle' }, v => ({ devGroups: [...v.devGroups, 'gcl'] }));
  go('se1', 'work.split', { demandId: d }, {
    rows: [
      { ...dev[0], groupId: 'gsv', scope: '接口' },
      { ...dev[0], groupId: 'gcl', scope: '端上接入', name: '免打扰接入' },
      { ...test[0], groupId: 'gtb' }
    ]
  });
  eq({ gin: waitOf('gin'), gta: waitOf('gta') }, was, '减掉的组没有新的等接单');
  const mine = (g: Id) => waitOf(g).filter(i => T(i).demandId === d);
  eq([mine('gsv').length, mine('gcl').length, mine('gtb').length], [1, 1, 1]);
  for (const [who, n] of [['dlc', 0], ['tl', 0], ['dlb', 1], ['dla', 1], ['tlb', 1]])
    eq(st().notices.filter(x => x.to === who && x.text.includes('免打扰') && !x.text.includes('待分工')).length, n, `${who} 收到几条`);
  eq([st().components['c-cle'].devGroups.toSorted(), st().components['c-cle'].testGroups.toSorted()], [['gcl', 'gin', 'gsv'], ['gta', 'gtb']]);
  const next = cloudOnly().rows.find(r => r.phase === '开发');
  eq(next!.picks.slice().sort(), ['gin', 'gsv'], '重新开始的场景还是原来的');
});
t('N4 没选版本就接单，后来班次选了版本：任务自己带上，回答还在，组长没有新的待办', () => {
  const { d, rows } = cloudOnly();
  go('se1', 'work.split', { demandId: d }, { rows: rows.map(r => ({ ...r, groupId: r.phase === '开发' ? 'gsv' : 'gtb' })) });
  const id = MAIN().dev(d, 'c-cle');
  eq(T(id).versionId || null, null);
  said('dlb', id, { pd: 3, readyOn: D(3, 19) });
  const a = J(T(id).reply), w = waitOf('gsv'), k = notes('dlb');
  go('dma', 'version.map', { shiftId: 'ta-4' }, v => ({
    rows: v.rows.map(r => (r.componentId === 'c-cle' ? { ...r, no: '1.0.200.100' } : r))
  }));
  eq(T(id).versionId, st().shifts['ta-4'].maps.find(x => x.componentId === 'c-cle')!.versionId, '班次选了，任务自己带上');
  eq([J(T(id).reply), waitOf('gsv'), notes('dlb')], [a, w, k]);
  has(J(CB.q.task(id)!.version), '1.0.200.100');
});
t('N5 没排计划：只有 A 晚 3 天，A 的候选是 4 月班、B 是 3 月班；改成 3 月 8 日，都消失', () => {
  m('m3');
  others();
  const p = fixed();
  CLOUD(D(3, 12));
  const a = need(sync('c-cle'), tg('ta')), b = need(sync('c-cle'), tg('tb'));
  eq([a!.ok, a!.late, b!.ok, b!.late], [false, 3, true, 0]);
  eq(missing('dma', tg('ta')).map(r => r.taskId), [sync('c-cle')]);
  eq(missing('dma', tg('tb')), []);
  eq(coord('dmb').filter(r => r.miss.some(x => x.targetId === tg('tb'))), []);
  eq([C().target[tg('ta')].earliest, C().target[tg('tb')].earliest], ['ta-4', 'tb-3']);
  CLOUD(D(3, 8));
  eq(missing('dma', tg('ta')), []);
  eq([C().target[tg('ta')].earliest, C().target[tg('tb')].earliest], ['ta-3', 'tb-3']);
  eq(fixed(), p);
});
t('N5 已经排了 3 月班：A 的预计变 4 月班，B 不变；改成 3 月 8 日回到 3 月班；计划、首次计划一直没动', () => {
  m('m3');
  both(3);
  others();
  const p = fixed();
  eq([fc(tg('ta')), fc(tg('tb'))], ['ta-3', 'tb-3']);
  CLOUD(D(3, 12));
  eq([fc(tg('ta')), fc(tg('tb'))], ['ta-4', 'tb-3']);
  eq(need(sync('c-cle'), tg('ta'))!.late, 3);
  eq(missing('dma', tg('ta')).length, 1);
  eq(missing('dma', tg('tb')), []);
  eq(fixed(), p);
  CLOUD(D(3, 8));
  eq([fc(tg('ta')), fc(tg('tb'))], ['ta-3', 'tb-3']);
  eq(missing('dma', tg('ta')), []);
  eq(fixed(), p);
});
// 3/12 周五要，3/15 周一好：日历 3 天，工作日只有 1 天。写“晚 3 天”
t('N5 跨周末：3 月 12 日要、3 月 15 日好，写晚 3 天，不写 1 天', () => {
  fresh();
  go('pm1', 'demand.create', {}, { name: '免打扰时段', contents: [{ name: '免打扰时段', targets: [{ trainId: 'ta', shiftId: null, date: null }] }] });
  const d = CB.data.pick.demand('免打扰时段');
  CB.store.setMe('se1');
  const rows = CB.q.splitAdd({ demandId: d, contentId: CB.data.pick.content(d), componentId: 'c-cle', rows: [] })
    .filter(r => r.phase === '开发')
    .map(r => ({ ...r, groupId: 'gsv', needBy: D(3, 12) }));
  go('se1', 'work.split', { demandId: d }, { rows });
  const id = MAIN().dev(d, 'c-cle');
  said('dlb', id, { pd: 2, readyOn: D(3, 15) });
  const n = CB.q.task(id)!.needs[0];
  eq([n.by, n.late], [D(3, 12), 3]);
  has(n.text, '晚 3 天');
});
t('N6 客户端接了、测试一组没回、云服务组晚：三个组三种说法；客户端能先定人；产品看到的是还没排', () => {
  m('m3');
  said('dla', sync('c-ifa'), { pd: 2, readyOn: D(3, 9) });
  said('dla', sync('c-afb'), { pd: 2, readyOn: D(3, 9) });
  CLOUD(D(3, 12));
  const g = cardOf(tg('ta'))!.groups, w = (k: Id) => g.find(x => x.groupId === k)!.word;
  eq(g.map(x => x.groupId).sort(), ['gcl', 'gsv', 'gta']);
  eq(new Set([w('gcl'), w('gta'), w('gsv')]).size, 3);
  has(cardOf(tg('ta'))!.groupsText, '3 个组');
  has(cardOf(tg('ta'))!.groupsText, '已回复 2/3 个组');
  go('dla', 'task.assign', { taskId: sync('c-ifa') }, { people: ['dev2'], ownerId: 'dev2', ratio: 50, startOn: D(3, 4) });
  eq(T(sync('c-ifa')).people, ['dev2']);
  eq(waitOf('gta').includes(syncTest('ta')), true);
  CB.store.setMe('pm1');
  const c = cardOf(tg('ta'))!, seen = [c.planText, c.cellText, c.fit.text, c.step.word, c.why];
  eq(G(tg('ta')).plan, null);
  ok(seen.every(Boolean), `每一句都要有：${J(seen)}`);
  ok(!/已排|排好|计划 (?:A|火车|\d)/.test(J(seen)), `产品看到的：${J(seen)}`);
});
// 一个人 3/4～12 整天做：他自己每天 100，云服务组每天多 100，不是 200
t('N7 接单不占人，定了人才占；给两列用的工作只占一次', () => {
  m('m3');
  const was = load(), g = (d: Day) => C().gday('gsv', d).used, g0 = g(D(3, 4));
  CLOUD(D(3, 12));
  eq(load(), was, '接单前后谁的占用都不变');
  go('dlb', 'task.assign', { taskId: sync('c-cle') }, { people: [ONE], ownerId: ONE, ratio: 100, startOn: D(3, 4) });
  eq([used(ONE, D(3, 4)), used(ONE, D(3, 12)), used(ONE, D(3, 15))], [100, 100, 0]);
  eq(g(D(3, 4)) - g0, 100);
  eq(T(sync('c-cle')).serves.length, 2);
  once();
});
t('N8 平台已经有 SR、AR 和人：分工带出来的行原样就能发，每行都有组，不用重填', () => {
  m('m2');
  go('pm1', 'demand.bindRR', { demandId: MAIN().d(), rrNo: 'RR-9001' });
  CB.store.setMe('se1');
  const p = { demandId: MAIN().d() }, v = CB.act.form('work.split', p).vals;
  ok(v.rows.length >= 4);
  ok(v.rows.every(r => r.groupId), `没有组的：${J(v.rows.filter(r => !r.groupId).map(r => r.name))}`);
  eq(CB.act.preview('work.split', v).errors, []);
  const r = CB.act.commit('work.split', v);
  ok(r.ok, errText(r));
  eq(['c-cle', 'c-ifa', 'c-afb', 'c-afc'].map(k => T(sync(k)).arNos.join()), ['AR-9001', 'AR-9002', 'AR-9003', 'AR-9004']);
  CB.store.setMe('dla');
  eq(CB.act.form('work.reply', { taskIds: [sync('c-ifa')] }).vals.items[0].pd, 2, '“2 人·天”也认得出是人天');
});
// 共用的同步接口给 A、B 的 4 月班用。两班选了不同的版本，看不出该用哪个，空着等 SE 选；选得一样就带上
t('N4 A、B 的班次选得不一样，共用的任务不替 SE 填版本；选得一样才自己带上', () => {
  const at = (a: string, b: string) => {
    fresh();
    go('pm1', 'demand.create', {}, {
      name: '免打扰时段',
      contents: [{ name: '免打扰时段', targets: ['ta', 'tb'].map(k => ({ trainId: k, shiftId: `${k}-4`, date: null })) }]
    });
    const d = CB.data.pick.demand('免打扰时段');
    CB.store.setMe('se1');
    go('se1', 'work.split', { demandId: d }, {
      rows: CB.q.splitAdd({ demandId: d, contentId: CB.data.pick.content(d), componentId: 'c-cle', rows: [] })
        .filter(r => r.phase === '开发')
        .map(r => ({ ...r, groupId: 'gsv' }))
    });
    const id = MAIN().dev(d, 'c-cle');
    eq([T(id).serves.length, T(id).versionId || null], [2, null]);
    for (const [k, no] of [['ta-4', a], ['tb-4', b]])
      go('dma', 'version.map', { shiftId: k }, v => ({ rows: v.rows.map(r => (r.componentId === 'c-cle' ? { ...r, no } : r)) }));
    return T(id).versionId || null;
  };
  eq(at('1.0.200.100', '1.0.200.200'), null);
  eq(at('1.0.200.100', '1.0.200.100'), st().shifts['tb-4'].maps.find(x => x.componentId === 'c-cle')!.versionId);
});
t('N8 一个版本都没有：照样能发、能接、能定人；以后补上版本，不用重来', () => {
  fresh();
  go('pm1', 'demand.create', {}, {
    name: '免打扰时段',
    contents: [{ name: '免打扰时段', targets: [{ trainId: 'ta', shiftId: 'ta-4', date: null }] }]
  });
  const d = CB.data.pick.demand('免打扰时段');
  CB.store.setMe('se1');
  go('se1', 'work.split', { demandId: d }, {
    rows: CB.q.splitAdd({ demandId: d, contentId: CB.data.pick.content(d), componentId: 'c-ifa', rows: [] })
  });
  const id = MAIN().dev(d, 'c-ifa');
  eq(T(id).versionId || null, null);
  said('dla', id, { pd: 2, assign: { people: ['dev8'], ownerId: 'dev8', ratio: 100, count: 1, startOn: D(3, 22) } });
  const was = J([T(id).people, T(id).state, T(id).reply, T(id).plan]);
  go('dma', 'version.map', { shiftId: 'ta-4' }, v => ({
    rows: v.rows.map(r => (r.componentId === 'c-ifa' ? { ...r, no: '1.0.11.100' } : r))
  }));
  eq(J([T(id).people, T(id).state, T(id).reply, T(id).plan]), was);
  has(J(CB.q.task(id)!.version), '1.0.11.100');
});
// 组长只多填一个人天：把人天带进 form，默认的人要跟着挑出来。约定：form('work.reply', {items:[{taskId, pd}]})
t('N9 简单需求（一列、一个部件、一个组）：提、分工、接单并定人都用默认值，组长只填一个人天，做的人就看得到', () => {
  fresh();
  go('dma', 'train.add', {}, {
    name: '火车 D',
    cycle: { kind: '每月', day: 20 },
    firstNo: '4 月班',
    firstOn: D(4, 20),
    count: 2,
    crowd: false,
    crowdDays: 0,
    fixDays: 1,
    testDays: 2,
    testPd: 0,
    components: ['c-afb']
  });
  const tr = CB.data.pick.train('火车 D'), sh = CB.data.pick.shift(tr, '4 月班');
  go('pm1', 'demand.create', {}, { name: '图标换新', contents: [{ name: '图标换新', targets: [{ trainId: tr, shiftId: sh, date: null }] }] });
  const d = CB.data.pick.demand('图标换新');
  go('se1', 'work.split', { demandId: d });
  const id = MAIN().dev(d, 'c-afb');
  eq([T(id).groupId, list(st().tasks).filter(k => k.demandId === d).length], ['gcl', 2]);
  CB.store.setMe('dla');
  const r = CB.act.commit('work.reply', CB.act.form('work.reply', { items: [{ taskId: id, pd: 2 }] }).vals);
  ok(r.ok, errText(r));
  eq(T(id).people.length, 1);
  const q = CB.q.mine(T(id).ownerId);
  ok([...q.now, ...q.doing, ...q.waiting].some(k => k.id === id), '他的任务里要有这一条');
});
t('N10 改 A 的常用部件：默认只管以后新建的；勾了已建的，预览说清影响谁；发布了的不出现也不变', () => {
  m('m3');
  const maps = (id: Id) => J(st().shifts[id].maps), was = ['ta-2', 'ta-3', 'ta-4', 'tb-3'].map(maps);
  CB.store.setMe('dma');
  const f = CB.act.form('train.scope', { trainId: 'ta' });
  eq(f.vals.shiftIds, []);
  ok(!f.opts.shifts.some(k => k.id === 'ta-2'));
  ok(f.opts.shifts.some(k => k.id === 'ta-3'));
  const pv = CB.act.preview('train.scope', { ...f.vals, components: ['c-ifa', 'c-afb'], shiftIds: ['ta-3'] });
  has([...pv.changes, ...pv.warnings].join('；'), SYNC_NAME);
  eq(['ta-2', 'ta-3', 'ta-4', 'tb-3'].map(maps), was);
  go('dma', 'train.scope', { trainId: 'ta' }, { components: ['c-ifa', 'c-afb'] });
  eq(['ta-2', 'ta-3', 'ta-4', 'tb-3'].map(maps), was);
  go('dma', 'shift.add', { trainId: 'ta' }, { no: '7 月班' });
  eq(st().shifts[CB.data.pick.shift('ta', '7 月班')].maps.map(x => x.componentId).sort(), ['c-afb', 'c-ifa']);
  go('dma', 'train.scope', { trainId: 'ta' }, { components: ['c-ifa', 'c-afb'], shiftIds: ['ta-3'] });
  ok(!st().shifts['ta-3'].maps.some(x => x.componentId === 'c-cle'));
  eq([maps('ta-2'), maps('ta-4'), maps('tb-3')], [was[0], was[2], was[3]]);
});
/* RR-9001 下面 SR 4 条（9001～9004）、AR 4 条（9001～9004）。按 A 3 月班的版本查，只命中前 3 条；再按 RR 取，补上第 4 条。
   反过来先取 4 条，再按版本查，一条不多。两种顺序：SR 4、AR 4、开发任务 4。 */
t('N13 先按版本再按 RR，和先按 RR 再按版本：RR、SR、AR、任务一样多；再引一次不多一条', () => {
  const V = () => go('se1', 'import.version', { shiftId: 'ta-3' }),
    R = () => go('se1', 'import.rr', { rrNo: 'RR-9001' }),
    again = ([type, p]: Case) => act('se1', type, p),
    ofRR = () => {
      const s = list(st().srs).filter(r => r.rrNo === 'RR-9001'),
        a = list(st().ars).filter(r => s.some(q => q.no === r.srNo)),
        d = list(st().demands).filter(q => q.rr === 'RR-9001');
      return {
        d: d.length,
        s: s.map(r => r.no).sort(),
        a: a.map(r => r.no).sort(),
        k: list(st().tasks).filter(k => k.demandId === d[0].id && k.state !== '已取消').map(k => [k.phase, k.arNos.join(), k.name]).sort()
      };
    };
  fresh();
  V();
  R();
  const one = ofRR();
  again(['import.version', { shiftId: 'ta-3' }]);
  again(['import.rr', { rrNo: 'RR-9001' }]);
  eq(ofRR(), one);
  fresh();
  R();
  V();
  eq(ofRR(), one);
  eq([one.d, one.s.length, one.a.length, one.k.filter(k => k[0] === '开发').length], [1, 4, 4, 4]);
});
const about = <X>(items: X[], id: Id) => items.filter(i => J(i).includes(id) || J(i).includes(T(id).name));
// 工作台上说到这条任务的
const live = () => list(st().tasks).filter(k => k.state !== '已取消');
const planRow = (targetId: Id) => CB.q.plan({}).rows.flatMap(r => r.targets).find(x => x.id === targetId);
const direct = (as: Id, type: string, p: object) => {
  CB.store.setMe(as);
  const was = J(st()), r = CB.act.commit(type, p);
  eq(r.ok, false, `${as} 直接提交 ${type} 应该拦下`);
  eq(J(st()), was);
  return errText(r);
};
/* 火车 D：4/20 二发布，修复 1 天 4/19，测试 2 天 4/15、16，封版 4/14 三。其余日子见 walk.js 主线最上面。 */
t('N13 主线从起点一口气走完，不换场景：每一步办完该看到的都看得到，最后产品看到 2/2', () => {
  fresh();
  let n = 0;
  const see: Record<number, () => void> = {
    1: () => {
      eq(st().shifts['ta-4'].maps.filter(x => x.versionId).length, 3);
      const tr = CB.data.pick.train('火车 D'), k = C().shift[CB.data.pick.shift(tr, '4 月班')];
      eq([k.release, k.seal, st().trains[tr].managers], [D(4, 20), D(4, 14), ['dma']]);
    },
    2: () => {
      eq(['ta', 'tb'].map(k => G(tg(k)).plan), [null, null]);
      ok(home('se1').some(i => J(i).includes(SYNC_NAME)), 'SE 要看到等分工');
    },
    3: () => {
      const l = live().filter(k => k.demandId === MAIN().d());
      eq(l.length, 7);
      eq(['gcl', 'gsv', 'gta', 'gtb'].map(g => l.filter(k => k.groupId === g).length), [3, 1, 2, 1]);
      for (const [who, g] of [['dla', 'gcl'], ['dlb', 'gsv'], ['tl', 'gta'], ['tlb', 'gtb']]) {
        ok(waitOf(g).length);
        ok(home(who).some(i => i.code === 'reply'), `${who} 工作台要有接单`);
      }
    },
    4: () => {
      const a = need(sync('c-cle'), tg('ta'));
      eq([a!.ok, a!.late, need(sync('c-cle'), tg('tb'))!.ok], [false, 3, true]);
      eq(T(sync('c-cle')).people, []);
      eq(missing('dma', tg('ta')).length, 1);
      eq(missing('dmb', tg('tb')), []);
    },
    5: () => {
      eq([end(sync('c-cle')), T(sync('c-cle')).people.length], [D(3, 9), 2]);
      eq(missing('dma', tg('ta')), []);
      eq(['ta', 'tb'].map(k => [G(tg(k)).plan, fc(tg(k))]), [['ta-3', 'ta-3'], ['tb-3', 'tb-3']]);
      eq([CB.base.max(syncTests('ta').map(end)), end(sync('c-afc')), end(syncTest('tb'))], [D(3, 15), D(3, 12), D(3, 18)]);
    },
    6: () => {
      eq(st().today, D(3, 12));
      eq([...syncTests('ta'), sync('c-afc')].map(i => T(i).state).filter(x => x !== '进行中'), []);
      eq(live().filter(k => k.demandId === MAIN().d()).length, 7, '关联平台以后，工作还是 7 条');
      eq(T(sync('c-cle')).arNos, ['AR-9001']);
      eq(T(sync('c-cle')).state, '已完成');
    },
    7: () => {
      eq(st().today, D(3, 15));
      ok(home('dma').some(i => J(i).includes('ta-3')));
      ok(!home('dmb').some(i => J(i).includes('ta-3')), '乙不管 A');
    },
    8: () => {
      eq([st().today, !!st().shifts['ta-3'].released, !!st().shifts['tb-3'].released], [D(3, 31), true, true]);
      CB.store.setMe('pm1');
      const c = CB.q.demand(MAIN().d())!.progress.counts;
      eq([c.released, c.total, c.full, c.fullOn], [2, 2, true, D(3, 31)]);
    },
  };
  for (const [i, w] of CB.data.main.entries()) {
    const r = CB.data.play(w);
    ok(!r || r.ok !== false, `第 ${w.n} 步第 ${i + 1} 条 ${w.act || w.to} 没办成：${r && errText(r)}`);
    if (!CB.data.main[i + 1] || CB.data.main[i + 1].n !== w.n) {
      see[w.n!]();
      n++;
    }
  }
  eq(n, 8);
  once();
});
t('N14 只看 A 的时候，人的占用和不筛一样', () => {
  m('m5');
  CB.store.setMe('dma');
  // 筛了以后只少列人，留下的人和组每天占多少、超多少要和不筛一样
  type Bars = { date: Day; cap: number; used: number; over: number }[];
  const days = (bars: Bars) => bars.map(b => [b.date, b.cap, b.used, b.over]),
    strip = (r: ReturnType<typeof CB.q.teams>) => new Map<string, unknown>(
      r.groups.flatMap(g => [[g.id, days(g.bars)] as const, ...g.people.map(p => [p.id, [p.over, days(p.bars)]] as const)])
    ),
    was = load(),
    all = strip(CB.q.teams({ days: 20 })),
    some = strip(CB.q.teams({ days: 20, shiftId: 'ta-3' }));
  ok(some.size > 3 && some.size < all.size, `筛了要真的少：${some.size}／${all.size}`);
  for (const [id, one] of some) eq(one, all.get(id), id);
  eq(load(), was);
});
// 3/12 对 A 的 3/9 晚 3 天，赶不上 3 月班，下一班 4 月班；对 B 的 3/15 来得及
t('N15 答 3 月 12 日、没定人：A 的预计晚一班，B 不变，计划和首次计划没动；接单、排期、首页三处说法一样', () => {
  m('m3');
  both(3);
  others();
  const p = fixed();
  CLOUD(D(3, 12));
  const id = sync('c-cle');
  eq(T(id).people, []);
  eq([fc(tg('ta')), fc(tg('tb'))], ['ta-4', 'tb-3']);
  eq(fixed(), p);
  CB.store.setMe('dlb');
  const k = CB.q.replies({ groupId: 'gsv' })!.piles.flatMap(x => x.rows).find(x => x.id === id),
    n = (i: Id) => k!.needs.find(x => x.targetId === i);
  eq([n(tg('ta'))!.ok, n(tg('ta'))!.late, n(tg('tb'))!.ok], [false, 3, true]);
  CB.store.setMe('dma');
  eq([planRow(tg('ta'))!.forecast, planRow(tg('tb'))!.forecast].map(x => x!.shiftId), ['ta-4', 'tb-3']);
  const h = home('dma').filter(i => i.code === 'coord' && about([i], id).length);
  eq(h.length, 1);
  has(J(h[0]), '晚 3 天');
  ok(!/火车 B[^，。]*晚|B · 3 月班[^，。]*晚/.test(J(home('dma'))));
});
// 主线第 5 步：先答 3/12，甲请提前以后加了人，改答 3/9。CB.q.task 的答复新的在前，其中一条是分人
t('N15 主线第 5 步：云服务组两次答的日子不一样，后一次就是任务现在的回答', () => {
  for (const k of ['m5', 'm6', 'm7', 'm8']) {
    m(k);
    const id = sync('c-cle'), days = CB.q.task(id)!.replies.map(r => (r.text.match(/(\d+ 月 \d+ 日)可联调/) || [])[1]).filter(Boolean);
    eq(days, ['3 月 9 日', '3 月 12 日'], k);
    eq(T(id).reply!.readyOn, D(3, 9), k);
  }
});
// 3/8 比 3/9 早，当时来得及；3/10 还没定人，3/8 已经过了，3/9 也过了
t('N16 答了 3 月 8 日没定人，到 3 月 10 日：这个回答过期，组长和开发经理都看得到，不再说来得及', () => {
  m('m3');
  CLOUD(D(3, 8));
  const id = sync('c-cle');
  eq(need(id, tg('ta'))!.ok, true);
  CB.store.advanceTo(D(3, 10));
  eq(st().today, D(3, 10));
  for (const k of ['ta', 'tb']) {
    ok(need(id, tg(k))!.ok !== true);
    ok(!/来得及|按期/.test(need(id, tg(k))!.text));
  }
  const h = about(home('dlb'), id);
  ok(h.length, '组长工作台要有');
  has(J(h), '3 月 8 日');
  ok(coord('dma').some(r => r.taskId === id), '开发经理甲要有');
});
/* 测试没估：客户端只看封版日 3/15。测试估 6 天、一个人：3/15、12、11、10、9、8 → 开发 3/5 前要。
   同步接口原来 3/9 前，取更早的 → 也是 3/5。B 的测试没估，B 还是 3/15。 */
t('N17 开发没估没答，等它的测试算不出日子；测试估了 6 天，开发要的日子提前到 3 月 5 日，写明原因', () => {
  m('m3');
  eq(end(syncTest('ta')) || null, null);
  eq([need(sync('c-ifa'), tg('ta'))!.by, need(sync('c-cle'), tg('ta'))!.by], [D(3, 15), D(3, 9)]);
  said('tl', syncTest('ta'), { pd: 6, readyOn: null });
  eq(end(syncTest('ta')) || null, null, '前面没估，还是算不出');
  eq(
    ['c-ifa', 'c-afb', 'c-cle'].map(k => need(sync(k), tg('ta'))!.by),
    [D(3, 5), D(3, 15), D(3, 5)],
    'IOSForA 的测试不等 AndroidForB，只催 IOSForA 和共用的 CloudE'
  );
  eq(need(sync('c-cle'), tg('tb'))!.by, D(3, 15));
  const why = J(CB.q.task(sync('c-ifa')));
  ok(/测试一组的测试需 6 人天/.test(why), '写明为什么提前');
});
t('N18 越权直接提交都拦：开发 5 改分工；测试组长给没接单的云服务任务定人；谁都不能在“分配”里改组', () => {
  m('m3');
  const id = sync('c-cle'),
    rows = CB.act.form('work.split', { demandId: MAIN().d() }).vals.rows,
    one = { people: [ONE], ownerId: ONE, ratio: 100, count: 1, pd: 7, startOn: D(3, 4), reason: '试' };
  direct('dev5', 'work.split', { demandId: MAIN().d(), rows: rows.map(r => ({ ...r, scope: '改一下' })) });
  has(direct('tl', 'task.assign', { taskId: id, groupId: 'gsv', ...one }), '开发组长乙');
  CLOUD(D(3, 12));
  for (const as of ['dlb', 'dma', 'adm']) direct(as, 'task.assign', { taskId: id, groupId: 'gin', ...one, people: [], ownerId: 'dlc' });
  eq(T(id).groupId, 'gsv');
});
// 先只给 B：3/15 前要，答 3/12 来得及。再加 A：3/9 前要，晚 3 天
t('N19 接了单以后加一个更早的目标：不用重新接，组长收到一条通知', () => {
  m('m2');
  CB.store.setMe('se1');
  const p = { demandId: MAIN().d() },
    row = CB.q.splitAdd({ ...p, contentId: MAIN().content(), componentId: 'c-cle', targetIds: [tg('tb')], rows: [] }).find(
      r => r.phase === '开发'
    );
  go('se1', 'work.split', p, { rows: [{ ...row, groupId: 'gsv', targetIds: [tg('tb')] }] });
  const id = sync('c-cle');
  CLOUD(D(3, 12));
  eq(need(id, tg('tb'))!.ok, true);
  const a = J(T(id).reply), n = notes('dlb');
  go('se1', 'work.split', p, v => ({ rows: v.rows.filter(r => r.id === id).map(r => ({ ...r, targetIds: [tg('tb'), tg('ta')] })) }));
  eq(J(T(id).reply), a);
  ok(!waitOf('gsv').includes(id));
  eq(notes('dlb') - n, 1);
  const x = need(id, tg('ta'));
  eq([x!.by, x!.late], [D(3, 9), 3]);
  const last = J(st().notices.filter(q => q.to === 'dlb'));
  has(last, '3 月 9 日');
  has(last, '晚 3 天');
});
t('N20 请组里提前，组长照原日子答：不写原因不行；写了就从他工作台消失，开发经理那一行有原话', () => {
  m('m3');
  const id = sync('c-cle');
  CLOUD(D(3, 12));
  go('dma', 'work.ask', { taskId: id });
  eq(T(id).asks.at(-1)!.wantBy, D(3, 9));
  const asked = () => about(home('dlb').filter(i => i.code === 'ask'), id).length;
  eq(asked(), 1);
  no('今日已发送请求', 'dma', 'work.ask', { taskId: id });
  const r = reply('dlb', id, { pd: 7, readyOn: D(3, 12), reason: '' });
  eq(r.ok, false);
  has(errText(r), '请填写无法提前的原因');
  eq(asked(), 1);
  said('dlb', id, { pd: 7, readyOn: D(3, 12), reason: '这块只有一个人熟' });
  eq(asked(), 0);
  const c = missing('dma', tg('ta'));
  eq(c.map(x => x.taskId), [id]);
  has(J(c), '这块只有一个人熟');
});
t('N21 组长不在职：管理员准备清单多一条，分工选这个组有提醒；C 唯一的管理人不在职：预览说没人管了，管理员收到通知', () => {
  m('m2');
  const undone = () => CB.q.settings().checklist.filter(x => !x.ok);
  CB.store.setMe('adm');
  const was = undone().length;
  go('dm', 'person.edit', { personId: 'dlb' }, { active: false });
  CB.store.setMe('adm');
  eq(undone().length, was + 1);
  has(J(undone()), '云服务组');
  CB.store.setMe('se1');
  const row = CB.q.splitAdd({ demandId: MAIN().d(), contentId: MAIN().content(), componentId: 'c-cle', rows: [] }).find(
    r => r.phase === '开发'
  ),
    pv = CB.act.preview('work.split', { demandId: MAIN().d(), rows: [{ ...row, groupId: 'gsv' }] });
  eq(pv.errors, [], '提醒，不拦');
  has(pv.warnings.join('；'), '云服务组');
  CB.store.setMe('dm');
  const f = CB.act.form('person.edit', { personId: 'dmc' }).vals,
    v = { ...f, active: false },
    q = CB.act.preview('person.edit', v);
  eq(q.errors, []);
  has(J([q.changes, q.warnings]), '火车 C 将没有管理人');
  const n = notes('adm');
  ok(CB.act.commit('person.edit', v).ok);
  ok(notes('adm') > n);
  has(J(st().notices.filter(x => x.to === 'adm')), '火车 C');
});
t('N22 甲一起排期，里面混着 C 的：表单里列在“不归我管”，写明找谁；直接提交整单拦下', () => {
  m('m3');
  const c = list(st().targets).find(x => x.trainId === 'tc' && C().live(x) && !x.merged)!.id,
    items = [{ targetId: tg('ta'), shiftId: 'ta-3' }, { targetId: c, shiftId: 'tc-4' }];
  CB.store.setMe('dma');
  const f = CB.act.form('plan.set', { items });
  ok(!f.vals.items.some(i => i.targetId === c));
  ok(f.vals.items.some(i => i.targetId === tg('ta')));
  has(J(f.opts.cannot), c);
  has(J(f.opts.cannot), '开发经理丙');
  has(direct('dma', 'plan.set', { items, reason: '试' }), '开发经理丙');
  eq(G(tg('ta')).plan, null);
});
// A 的测试等同步接口，也跟着晚；它是被拖晚的，不另起一行
t('N23 同一个原因让 A 晚了，开发经理只看到一条，跟着晚的测试不另算；接单引起的预计变化，产品没有新通知', () => {
  m('m3');
  both(3);
  others();
  const n = notes('pm1');
  CLOUD(D(3, 12));
  eq(missing('dma', tg('ta')).map(r => r.taskId), [sync('c-cle')]);
  eq(
    home('dma').filter(
      i => J(i).includes(tg('ta')) || about([i], sync('c-cle')).length || syncTests('ta').some(k => about([i], k).length)
    ).length, 1
  );
  eq(fc(tg('ta')), 'ta-4');
  go('dma', 'work.ask', { taskId: sync('c-cle') });
  eq(notes('pm1'), n);
});
// 同步接口两列共用：两列分开数各算 1，合起来只算 1。约定：几列合计放在 timeline({trainIds}).nums
t('N24 A、B 一起看：工作数是去掉重复的，比两列加起来少', () => {
  m('m3');
  CB.store.setMe('dma');
  const n = (ids: Id[]) => CB.q.timeline({ trainIds: ids }).nums.works,
    open = (ids: Id[]) => live().filter(k => CB.isOpen(k) && k.serves.some(i => ids.includes(G(i).trainId))).length,
    two = live().filter(k => CB.isOpen(k) && ['ta', 'tb'].every(tr => k.serves.some(i => G(i).trainId === tr))).length;
  ok(two >= 1);
  eq([n(['ta']), n(['tb']), n(['ta', 'tb'])], [open(['ta']), open(['tb']), open(['ta', 'tb'])]);
  eq(n(['ta']) + n(['tb']) - n(['ta', 'tb']), two);
});
t('N25 平台带来的 AR 先在 SE 手上，组长没有待办；SE 原样发出以后组长才有', () => {
  fresh();
  const was = ['gcl', 'gsv'].map(g => waitOf(g).length), had = new Set(Object.keys(st().tasks));
  go('se1', 'import.rr', { rrNo: 'RR-9001' });
  const d = list(st().demands).find(x => x.rr === 'RR-9001')!.id, dev = live().filter(k => !had.has(k.id) && k.phase === '开发');
  eq(dev.length, 4);
  ok(dev.every(k => !k.groupId && k.suggest));
  eq(['gcl', 'gsv'].map(g => waitOf(g).length), was);
  for (const as of ['dla', 'dlb'])
    for (const k of dev) eq(home(as).filter(i => J(i).includes(`"${k.id}"`)).length, 0, `${as} 不该有“${k.name}”`);
  ok(home('se1').some(i => J(i).includes(d)));
  for (const x of CB.q.demand(d)!.contents.flatMap(k => k.targets)) {
    has(x.groupsText, '待分工');
    ok(!/都(回|接)了|均已(回复|接单)/.test(x.groupsText));
  }
  for (const [type, p] of [
    ['work.reply', { items: [{ taskId: dev[0].id, how: '接', readyOn: D(3, 9), reason: '', pd: 2, assign: null }], onlyReply: true }],
    ['work.ask', { taskId: dev[0].id, wantBy: D(3, 9), text: '早点' }],
    ['task.assign', { taskId: dev[0].id, people: ['dev2'], ownerId: 'dev2', ratio: 50, pd: 2, count: 1, startOn: D(3, 4) }]
  ] as Case[]) has(direct('adm', type, p!), 'SE');
  go('se1', 'work.split', { demandId: d });
  eq(['gcl', 'gsv'].map((g, i) => waitOf(g).length - was[i]), [3, 1]);
});
// 平台新冒出一条 AR-5131（Android，多端同步）。看板上有两条 Android 的活都没有 AR 号，认不准是哪条，先挂着等 SE 说
t('N25 认成“就是它”：任务数回到引入以前，原来的人、投入、进度都在', () => {
  fresh();
  const [a, b] = ['已读状态', '已读角标'].map(
    (name, i) => part('se1', 'D1', '开发', 1, { componentId: 'c-and', targetIds: ['T3'], name, scope: name })
  );
  said('dla', a, { pd: 1, assign: { people: ['dev8'], ownerId: 'dev8', ratio: 50, count: 1, startOn: D(3, 10) } });
  const keep = () => {
    const k = T(a);
    return J([k.people, k.ownerId, k.ratio, k.pd, k.left, k.state, k.startOn, k.plan, k.reply]);
  },
    had = new Set(Object.keys(st().tasks)),
    n = live().length,
    was = keep(),
    l = load();
  CB.store.setSourceMode('newAr');
  go('se1', 'source.refresh', { scope: 'all' });
  const x = live().filter(k => !had.has(k.id));
  eq(x.map(k => k.arNos.join()), ['AR-5131']);
  eq(x[0].groupId, null);
  eq(x[0].suggest!.maybe!.slice().sort(), [a, b].sort());
  go('se1', 'work.split', { demandId: 'D1' }, v => ({ rows: v.rows.filter(r => r.id === x[0].id).map(r => ({ ...r, same: a })) }));
  eq([live().length, keep(), load(), T(a).arNos], [n, was, l, ['AR-5131']]);
});
// 开发 2 起点每天 50，接上以后 3/4 是 100，放掉回到 50
t('N26 组长退回一条定了人、还没开始的：人放掉，他收到通知，SE 那边写着退回的原因', () => {
  m('m3');
  const id = sync('c-ifa');
  said('dla', id, { pd: 2, assign: { people: ['dev2'], ownerId: 'dev2', ratio: 50, count: 1, startOn: D(3, 4) } });
  eq([T(id).state, used('dev2', D(3, 4))], ['等开始', 100]);
  const n = notes('dev2');
  no('请填写原因', 'dla', 'work.reply', { items: [{ taskId: id, how: '退回', reason: '', readyOn: null, pd: 2, assign: null }] });
  said('dla', id, { how: '退回', reason: '这块归接入组', readyOn: null });
  eq([T(id).people, used('dev2', D(3, 4)), T(id).groupId], [[], 50, 'gcl']);
  ok(notes('dev2') > n);
  CB.store.setMe('se1');
  has(J(home('se1')), '这块归接入组');
  has(J(CB.q.split(MAIN().d())), '这块归接入组');
  ok(!waitOf('gcl').includes(id));
});
/* 客户端要 3/15 前（测试没估，只看封版），答 3/16 → 晚 1 天。同步接口要 3/9 前，答 3/12 → 晚 3 天。两份工作互不等，都要协调。 */
t('加 1 两份互不相干的工作都让 A 晚：协调清单里两条都在；一条解决了，另一条还在', () => {
  m('m3');
  CLOUD(D(3, 12));
  said('dla', sync('c-ifa'), { pd: 2, readyOn: D(3, 16) });
  const l = () => missing('dma', tg('ta')).map(r => [r.taskId, r.miss.find(x => x.targetId === tg('ta'))!.late]).sort();
  eq(l(), [[sync('c-cle'), 3], [sync('c-ifa'), 1]].sort());
  CLOUD(D(3, 9));
  eq(l(), [[sync('c-ifa'), 1]]);
});
// 7 人天，两人整天 3.5 → 4 天：3/4、5、8、9 → 3/9，正好来得及
t('加 2 请组里提前，组长加了人、来得及了：这一条自己消失，两边工作台都没有，谁也没点“处理完”', () => {
  m('m4');
  const id = sync('c-cle');
  eq(missing('dma', tg('ta')).map(r => r.taskId), [id]);
  go('dma', 'work.ask', { taskId: id });
  ok(J(missing('dma', tg('ta'))).includes('待回复'));
  eq(about(home('dlb').filter(i => i.code === 'ask'), id).length, 1);
  go('dlb', 'task.assign', { taskId: id }, { people: [ONE, TWO], ownerId: ONE, ratio: 100, pd: 7, startOn: D(3, 4) });
  eq([end(id), need(id, tg('ta'))!.ok], [D(3, 9), true]);
  eq(coord('dma').filter(r => r.taskId === id), []);
  eq(about(home('dma').filter(i => i.code === 'coord'), id), []);
  eq(about(home('dlb').filter(i => i.code === 'ask'), id), []);
});
/* 同步接口没估过，组长当场填 7 人天：一个人 3/12，A 要 3/9，加一个人 3/9 正好。填 3 人天自己就来得及，不用加人。带着人和人天去分人，不用再填一遍 */
t('加 5 接单时当场填人天：赶不上就说加上谁哪天能好；分人时带着人和人天，开工日子照它算', () => {
  m('m3');
  CB.store.setMe('dlb');
  const id = sync('c-cle'),
    help = (pd: number) => CB.act.form('work.reply', { items: [{ taskId: id, pd }] }).opts.rows[0].help,
    h = help(7);
  eq([h!.readyOn, h!.people.length, h!.act], [D(3, 9), 2, '增加开发 11']);
  eq(help(3), null);
  eq(help(null!), null);
  const v = CB.act.form('task.assign', { taskId: id, people: h!.people, pd: 7 }).vals;
  eq([v.pd, v.people], [7, h!.people]);
  const r = CB.act.commit('task.assign', v);
  ok(r.ok, errText(r));
  eq([end(id), T(id).pd], [D(3, 9), 7]);
});
// 云服务组定了人、3/12 才好：A 要 3/9 晚了，B 要 3/15 来得及，B 的卡片上不标红
t('加 6 目标卡上各组只看这个目标自己要的日子；同一个操作名定义两次就报错', () => {
  m('m4');
  const id = sync('c-cle');
  CB.store.setMe('dma');
  const g = (tr: Id) => CB.q.demand(MAIN().d())!
    .contents.flatMap(x => x.targets)
    .find(x => x.id === tg(tr))!
    .groups.find(x => x.groupId === 'gsv');
  eq([g('ta')!.tone === 'bad', g('tb')!.tone === 'bad'], [true, false], J([g('ta'), g('tb')]));
  ok(need(id, tg('tb'))!.ok);
  assert.throws(() => CB.def('task.assign', { name: '再定义一次', need: 0, run: () => {} }), /定义了两次/);
});
// 3/4 发给测试两个组，3/8 满 2 个工作日还没答：经理点的是“提醒”。云服务组答过、晚了：点的是“请提前”，组长工作台上只出一件
t('加 7 没答过的叫提醒，写“提醒过谁，还没回复”；答过的才叫请提前，组长那边只有一件', () => {
  m('m4');
  const a = sync('c-cle'), l = () => coord('dma').find(r => r.kind === '没回复' && r.taskIds.includes(syncTests('ta')[0]));
  go('dma', 'work.ask', { taskId: a });
  CB.store.advanceTo(D(3, 8));
  go('dma', 'work.ask', { taskIds: l()!.taskIds });
  eq([l()!.asked!.text, l()!.asked!.wantBy], ['3 月 8 日已提醒测试一组、测试二组，待回复', null]);
  eq(about(home('dlb'), a).map(i => i.code), ['ask']);
});
// 先手加了四条、分了人，后来才关联 RR：四条带 AR 的都现认出是哪一条，合并以后不多出来，回执也不提被并掉的那几条
t('加 8 就是它：手加的在前、平台的在后也认得出，合并以后一条不多，回执只说对上了', () => {
  m('m5');
  const n = () => live().filter(k => k.demandId === MAIN().d()).length, was = n();
  go('pm1', 'demand.bindRR', { demandId: MAIN().d(), rrNo: 'RR-9001' }, {
    bind: Object.fromEntries(['AR-9001', 'AR-9002', 'AR-9003', 'AR-9004'].map(k => [k, 'new']))
  });
  eq(n(), was + 4);
  CB.store.setMe('se1');
  const f = CB.act.form('work.split', { demandId: MAIN().d() }),
    rows = f.vals.rows.map((w, i) => ({ ...w, same: (f.opts.rows[i].like || {}).taskId })).filter(w => w.same);
  eq(rows.length, 4);
  const r = CB.act.commit('work.split', { ...f.vals, rows });
  ok(r.ok, errText(r));
  eq([n(), r.receipt!.changes.length], [was, 4], J(r.receipt!.changes));
});
// 平台上的版本：IOSForA、AndroidForB 对上 A 3 月班，AndroidForC 对上 B 3 月班，CloudE 两班都有
t('加 9 没排、产品也没期望的，按部件版本认出是哪一班：有日子、能按期接；只当建议；产品写了期望就改用期望的', () => {
  fresh();
  const r = go('se1', 'import.rr', { rrNo: 'RR-9001' }),
    d = list(st().demands).find(x => x.rr === 'RR-9001')!.id,
    mine = (p: (k: Task) => unknown) => live().filter(k => k.demandId === d && p(k)),
    miss = () => CB.q.demand(d)!.missing.map(x => x.code),
    ts = C().targetsOfDemand(d),
    k = mine(x => x.srNo && x.phase === '开发' && x.serves.length === 2)[0];
  eq([r.next.map(n => n.say), r.notified], [['你需为“消息同步”分工'], []]);
  eq(ts.map(x => x.trainId), ['ta', 'tb'], '按火车的先后排');
  eq(k.serves.map(i => G(i).trainId), ['ta', 'tb']);
  eq(C().needsOf(k).map(w => [w.shiftId, w.basis, w.by]), [['ta-3', '版本', D(3, 9)], ['tb-3', '版本', D(3, 15)]]);
  has(S().wantText(C().needsOf(k)[0]), 'A · 3 月班（按部件版本推算），截止日 3 月 9 日');
  eq(ts.map(x => [x.plan, x.expect]), [[null, null], [null, null]]);
  ok(miss().includes('没分工') && !miss().includes('没分配'));
  has(CB.q.demand(d)!.missing.find(x => x.code === '没分工')!.text, '7 项任务待分工');
  go('se1', 'work.split', { demandId: d }, v => ({ rows: v.rows.map(w => ({ ...w, groupId: w.groupId || w.picks![0] })) }));
  has(CB.q.demand(d)!.missing.find(x => x.code === '等回复')!.text, '共 7 项任务');
  ok(miss().indexOf('等回复') < miss().indexOf('没排期'));
  const wish = () => CB.q.shift('ta-3')!.groups.find(g => g.key === 'wish')!.items.map(x => x.id);
  eq(wish(), [ts[0].id]);
  const a = mine(x => x.phase === '开发' && x.groupId === 'gcl');
  CB.store.setMe('dla');
  ok(a.every(x => CB.q.replies()!.ready.includes(x.id)));
  go('dla', 'work.reply', { taskIds: a.map(x => x.id) });
  ok(a.every(x => T(x.id).reply!.how === '接' && C().needsOf(T(x.id)).every(w => w.ok)));
  said('dlb', k.id, { pd: 7, readyOn: D(3, 12) });
  ok(coord('dma').some(x => x.taskId === k.id && x.miss[0].basis === '版本'));
  said('dla', a[0].id, { how: '退回', reason: '归接入组', readyOn: null });
  has(CB.q.demand(d)!.missing.find(x => x.code === '退回')!.text, '客户端组退回 1 项：归接入组');
  const s = st();
  s.targets[ts[0].id].expect = { shiftId: 'ta-4', date: null, on: s.today, by: 'pm1' };
  const c = CB.calcFresh(s);
  eq(c.wantShift(ts[0].id), { shiftId: 'ta-4', basis: '期望' });
  eq(c.wantShift(ts[1].id).basis, '版本');
  s.targets[ts[0].id].expect = null;
});
t('加 10 停用火车：还估不出哪天好的不算赶不上，放离原计划最近的一班；管理人换成一个人，不说“和你自己一起”', () => {
  fresh();
  CB.store.setMe('dma');
  const f = CB.act.form('train.stop', { trainId: 'ta' });
  eq([f.vals.toTrainId, f.vals.toShiftId], ['tb', 'tb-3']);
  has(f.opts.why, '通知设置尚有组未回复，暂选离原计划最近的 3 月班');
  eq(CB.act.form('plan.set', { items: [] }).title, '排期');
  go('dma', 'train.edit', { trainId: 'ta' }, { managers: ['dmb'] });
  ok(st().notices.some(n => n.to === 'dmb' && n.text === '管理人已变更：你已成为火车 A 的管理人'));
  eq(CB.act.name('work.ask', { taskId: 'K104' }), '请云服务组提前');
  eq(T('K104').reply || null, null, '没走过接单、已经在做的，也是请提前');
});
t('加 11 按部件带的测试只等同部件的和几列共用的开发；只有一条不分部件的测试，照旧等全部；种子里的前后关系也对得上', () => {
  m('m3');
  const nm = (t: Task) => t.after.map(i => T(i)).filter(k => k.phase === '开发').map(k => k.componentId).sort();
  eq(nm(T(syncTest('ta'))), ['c-cle', 'c-ifa']);
  const s: State = JSON.parse(J(st())), all = list(s.tasks), was = J(all.map(t => t.after.slice().sort()));
  CB.work.relink(s, Object.keys(s.targets));
  eq(J(all.map(t => t.after.slice().sort())), was, '重对一遍，谁也不变');
  const test = s.tasks[syncTest('ta')], g = test.serves[0];
  for (const t of all) if (t.id !== test.id && t.phase === '测试' && t.serves.includes(g)) t.state = '已取消';
  CB.work.relink(s, [g]);
  eq(test.after.map(i => s.tasks[i].componentId).sort(), ['c-afb', 'c-cle', 'c-ifa'], 'AndroidForB 的测试撤了，它的开发就归剩下这条等');
  test.componentId = null;
  test.after = [];
  CB.work.relink(s, [g]);
  eq(test.after.length, all.filter(k => k.phase === '开发' && k.state !== '已取消' && k.serves.includes(g)).length);
  test.after = [];
  test.afterBy = true;
  CB.work.relink(s, [g]);
  eq(test.after, [], '人改过先后的不动');
});
t('加 12 接单晚了写明是前面拖的还是组里没空；回执里自己的事写“你”，带一个去处；一个组都没回写“等他们回复”', () => {
  m('m3');
  const d = MAIN().d(),
    miss = (as: Id) => {
      CB.store.setMe(as);
      return CB.q.demand(d)!.missing.find(x => x.code === '等回复')!.act;
    },
    mine = (as: Id) => CB.act.can('work.reply', miss(as)!.payload).ok;
  CB.store.setMe('se1');
  has(CB.q.split(d)!.line, '已派发给 4 个组，待回复');
  eq([miss('dlb')!.type, miss('dma')!.type, miss('dma')!.ok, miss('pm1')!.ok], ['work.reply', 'work.ask', true, false]);
  ok(mine('dlb'));
  eq((miss('dlb')!.payload as { taskIds: Id[] }).taskIds, [sync('c-cle')]);
  const r = go('dlb', 'work.reply', { items: [{ taskId: sync('c-cle'), pd: 7 }] }, v => ({
    onlyReply: true,
    items: v.items.map(i => ({ ...i, assign: null }))
  }));
  eq([r.next[0].say, r.act], [
    '你需为“消息同步 · CloudE 开发”分配人员',
    { label: '分配人员', to: { type: 'task.assign', payload: { taskId: sync('c-cle') } } }
  ]);
  has(CB.q.split(d)!.line, '已派发的 4 个组中 1 个已接单');
  m('m4');
  CB.store.setMe('tl');
  eq(
    CB.act.form('work.reply', { items: [{ taskId: syncTest('ta'), pd: 2 }] }).opts.rows[0].why,
    '前序任务“消息同步 · CloudE 开发”预计 3 月 12 日完成，本任务最早 3 月 16 日可完成测试；组内最早 3 月 18 日有可用人力'
  );
  fresh();
  const e = go('dma', 'train.add', {}, { name: '火车 E' });
  eq([e.act!.label, more(e)?.type, e.next[0].say], ['选择部件版本', 'version.map', '你需为火车 E · 1.0 选择部件版本']);
  ok(CB.act.can('version.map', more(e)!.payload).ok);
  const i = go('se1', 'import.rr', { rrNo: 'RR-9001' });
  eq(i.act, { label: '分工', to: { page: 'demand', params: { id: list(st().demands).find(x => x.rr === 'RR-9001')!.id, tab: 'work' } } });
  eq(['ta-3', 'ta-4'].map(k => CB.q.shift(k)!.full.soon), [true, false], '离封版 10 个工作日以内才标黄');
});
t('加 13 前面提前了，答的日子不替组长改，只提醒他，点一下就改好；答的本来就赶得上的不打扰；自己改过日子就不再提', () => {
  m('m4');
  const ans = (as: Id, id: Id, pd: number) => go(as, 'work.reply', { items: [{ taskId: id, pd }] }, v => ({
    onlyReply: true,
    items: v.items.map(i => ({ ...i, assign: null }))
  })),
    early = (as: Id) => home(as).filter(i => i.code === 'early'),
    a = syncTest('ta'),
    b = syncTest('tb'),
    at = (id: Id) => coord('dma').filter(q => q.taskId === id);
  ans('tl', a, 2);
  ans('tlb', b, 2);
  eq([T(a).reply!.readyOn, T(b).reply!.readyOn], [D(3, 19), D(3, 18)]);
  eq([early('tl').length, early('tlb').length], [0, 0], '没提前以前不提');
  ok(C().needsOf(T(b)).every(w => w.ok), 'B 的测试本来就赶得上');
  const n = notes('tlb');
  const p = CB.act.form('work.reply', { taskIds: [sync('c-cle')] }).opts.rows[0].help!.people;
  go('dlb', 'task.assign', { taskId: sync('c-cle'), people: p });
  eq(end(sync('c-cle')), D(3, 9));
  eq(T(a).reply!.readyOn, D(3, 19), '不替他改');
  const l = early('tl');
  eq([l.length, l[0].act!.label, l[0].act!.once], [1, '调整为 3 月 15 日', true]);
  has(l[0].why, '前序任务“消息同步 · CloudE 开发”预计 3 月 9 日完成，比接单时早 3 天。原回复的就绪日为 3 月 19 日');
  has(st().notices.filter(q => q.to === 'tl').pop()!.text, '按当前人力，“消息同步 · IOSForA 测试”3 月 15 日可完成测试，原回复的就绪日为 3 月 19 日');
  has(at(a)[0].why, '按当前人力可提前至 3 月 15 日，待测试组长甲调整就绪日');
  eq(l[0].acts[1].type, 'task.assign');
  ok(!home('tl').some(i => i.code === 'assign' && 'id' in i.to! && i.to.id === a), '同一条任务只出一件');
  eq(early('tlb'), []);
  eq(notes('tlb'), n);
  const r = go('tl', 'work.reply', l[0].act!.payload);
  eq([r.title, T(a).reply!.readyOn], ['已调整就绪日：消息同步 · IOSForA 测试，3 月 15 日可完成测试', D(3, 15)]);
  eq([early('tl'), at(a)], [[], []], '待办和 A 的这处风险都没了');
});
t('加 14 估不出日子的写说不准，不标成赶不上；部件名加版本号也搜得到；两处以上对不上写最多晚几天', () => {
  fresh();
  go('se1', 'import.rr', { rrNo: 'RR-9001' });
  CB.store.setMe('dma');
  const g = C().targetsOfDemand(list(st().demands).find(x => x.rr === 'RR-9001')!.id)[0],
    f = CB.act.form('plan.set', { items: [{ targetId: g.id }] }),
    hints = f.opts.byTarget[g.id].map(k => k.hint),
    w = CB.act.preview('plan.set', { items: [{ targetId: g.id, shiftId: 'ta-3' }] }).warnings;
  ok(hints.every(h => h === '5 项任务待分工，暂无法估算'), J(hints));
  ok(f.opts.byTarget[g.id].every(k => k.tone !== 'bad'));
  has(J(w), '暂无法估算能否按期');
  ok(!/赶不上|预计延期|无法按期/.test(J([hints, w])));
  const find = (q: string) => CB.q.find(q).map(k => [k.kind, k.name]);
  ok(
    find('CloudE 1.0').length > 0 && find('CloudE 1.0').every(k => k[0] === '部件版本' && k[1].startsWith('CloudE 1.0')),
    J(find('CloudE 1.0'))
  );
  ok(!find('CloudE').some(k => k[0] === '部件版本'));
  ok(find('CloudE').some(k => k[0] === '部件'));
  const e = go('dma', 'train.add', {}, { name: '火车 D' });
  eq(st().trains[more(e)!.payload.shiftId.split('-')[0]].color, 7, '第七列用第七种颜色');
  m('m4');
  go('dlb', 'task.assign', {
    taskId: sync('c-cle'),
    people: CB.act.form('work.reply', { taskIds: [sync('c-cle')] }).opts.rows[0].help!.people
  });
  const late = (p: string) => said('tl', live().find(k => k.phase === '测试' && k.name === p)!.id, { pd: 2, readyOn: D(3, 19) });
  late('消息同步 IOSForA');
  eq(CB.q.shift('ta-3')!.take.text, '1 项测试计划晚 4 天');
  late('消息同步 AndroidForB');
  eq(CB.q.shift('ta-3')!.take.text, '2 项测试计划延期，最多晚 4 天');
  eq(home('tl').filter(i => i.code === 'early'), [], '前面早就提前了，他自己还答这天，不催他');
});
t('加 15 提测的提示只写部件、不重复说需求名；能开始的单独说；还要等的只算用得着的开发', () => {
  m('m4');
  const s = st(), dev = (c: Id) => T(sync(c)),
    who: Record<Id, Id> = { 'c-cle': 'dev10', 'c-ifa': 'dev3', 'c-afb': 'dev2', 'c-afc': 'dev5' };
  for (const c in who)
    Object.assign(dev(c), {
      state: '进行中',
      people: [who[c]],
      count: 1,
      ownerId: who[c],
      startedOn: s.today,
      leftFrom: s.today,
      pd: 2,
      left: 2,
      segs: [{ from: s.today, to: null, people: [who[c]], count: 1, ratio: 100, groupId: dev(c).groupId }]
    });
  const fin = (c: Id) => go(who[c], 'task.finish', { taskId: sync(c) }).changes,
    now = (c: Id) => {
      CB.store.setMe(who[c]);
      return CB.act.form('task.finish', { taskId: sync(c) }).now;
    };
  ok(now('c-afc').includes('测试须待以下工作完成：CloudE 开发'), J(now('c-afc')));
  ok(now('c-cle').includes('各部件须待各自开发完成后开始测试：IOSForA、AndroidForB、AndroidForC'), J(now('c-cle')));
  fin('c-afc');
  const w = ['AndroidForC 测试可开始', '其他部件须待各自开发完成后开始测试：IOSForA、AndroidForB'], n = now('c-cle'), r = fin('c-cle');
  ok(w.every(l => n.includes(l) && r.includes(l)), J([n, r]));
  ok(!/须待/.test(J(fin('c-ifa'))), 'IOSForA 的测试这时就能开始，不等 AndroidForB');
});
t('加 16 同一项内容、同一步的合成一条；不分部件的测试按火车排；有的列已发布先说能用的；分人时空着的开始日写今天', () => {
  fresh();
  for (const k of ['tb-3', 'ta-3']) {
    const p = { shiftId: k };
    CB.store.setMe('se1');
    go('se1', 'import.version', { ...p, pullId: CB.pull.versions(p).id });
  }
  const d = list(st().demands).find(x => x.rr === 'RR-9001')!.id, q = CB.q.demand(d), un = q!.missing.filter(x => x.code === '没排期');
  // 不分部件的，照旧按火车排
  eq([un.length, un[0].text, (un[0].act!.payload as Payload<'plan.set'>).items!.length], [1, '消息同步 · 火车 A、火车 B 未排期', 2]);
  const ts = list(st().tasks).filter(t => t.demandId === d && t.phase === '测试'),
    on = (k: Id) => ts.find(t => G(t.serves[0]).trainId === k)!.serves;
  [['B', on('tb')], ['A', on('ta')]].forEach(
    ([k, serves], i) => Object.assign(ts[i], { componentId: null, versionId: null, name: `${k} 消息同步`, serves })
  );
  const test = ['A 消息同步', 'B 消息同步'], own = (l: (string | null | undefined)[]) => l.filter(n => n && test.includes(n));
  eq(own(CB.q.demand(d)!.tasks.filter(t => t.phase === '测试').map(t => T(t.id).name)), test);
  eq(own(CB.act.form('work.split', { demandId: d }).vals.rows.filter(r => r.phase === '测试').map(r => r.name)), test);
  m('m7');
  const main = MAIN().d(), a = G(tg('ta')), b = G(tg('tb'));
  Object.assign(a, { board: null, plan: a.plan || 'ta-3', released: { shiftId: 'ta-3', on: st().today, by: 'dma' } });
  const v = CB.sayer(CB.calcFresh(st())).demandVerdict(main).text;
  ok(v.startsWith('A 已发布，B '), v);
  ok(!b.released);
  m('m3');
  CB.store.setMe('dlb');
  const f = CB.act.form('task.assign', { taskId: sync('c-cle') });
  eq([f.vals.startOn, f.opts.startNote], [st().today, '']);
  const can = CB.q.settings().levels.map(l => l.can);
  has(can[1], '研发分工（SE）');
  has(can[2], '接单由负责组的组长办理');
  has(can[3], '管理本人负责的火车');
});
/* 从平台引入的，测试也按部件带，和 SE 手工分工用同一个函数。先引入 B：AndroidForC 开发、测试各一行；共用的 CloudE 只带开发；A 还没有别的测试行，垫一条。
   再引入 A：那条垫的不要了。先引入哪一班、还是按 RR 引入，带出来的都一样 */
t('加 17 引入带出来的测试按部件带，全登记完再带一次；先后不影响，再引入不多；AR 上写了测试的先带他的组', () => {
  const ver = (shiftId: Id) => {
    CB.store.setMe('se1');
    go('se1', 'import.version', { shiftId, pullId: CB.pull.versions({ shiftId }).id });
  },
    rr = () => go('se1', 'import.rr', { rrNo: 'RR-9001' }),
    mine = (p: Phase) => {
      const d = list(st().demands).find(x => x.rr === 'RR-9001')!.id;
      return list(st().tasks).filter(t => t.demandId === d && t.phase === p && t.state !== '已取消');
    };
  const comp = (t: Task) => st().components[t.componentId!].name,
    sig = (p: Phase) => mine(p).map(t => [comp(t), t.serves.map(i => G(i).trainId).join(), t.suggest!.groupId].join(' ')).sort(),
    after = (n: string) => mine('测试').find(t => comp(t) === n)!.after.map(i => comp(T(i))).sort();
  fresh();
  ver('tb-3');
  eq(sig('开发'), ['AndroidForC tb gcl', 'CloudE ta,tb gsv']);
  eq(sig('测试'), ['AndroidForC tb gtb', 'CloudE ta gta']);
  eq(after('AndroidForC'), ['AndroidForC', 'CloudE']);
  eq(mine('测试').find(t => comp(t) === 'CloudE')!.name, '消息同步 CloudE（给 A）');
  ver('ta-3');
  const all = ['AndroidForB ta gta', 'AndroidForC tb gtb', 'IOSForA ta gta'];
  eq(sig('测试'), all, '垫的那条不要了');
  eq(after('IOSForA'), ['CloudE', 'IOSForA']);
  const n = mine('测试').length + mine('开发').length;
  ver('tb-3');
  eq(mine('测试').length + mine('开发').length, n, '再引入一次不多');
  fresh();
  ver('ta-3');
  ver('tb-3');
  eq(sig('测试'), all);
  fresh();
  rr();
  eq(sig('测试'), all);
  eq(sig('开发').length, 4);
  CB.store.setMe('se1');
  eq(CB.act.form('work.split', { demandId: mine('测试')[0].demandId }).vals.rows.filter(r => r.phase === '测试').length, 3, '分工页就是这几行，不另外再带');
  // 部件的默认测试组有两个：AR 上没写人的空着，两个组并排给 SE 点；写了的先带他那个组
  const two = (who: string) => {
    fresh();
    st().components['c-afc'].testGroups = ['gta', 'gtb'];
    const real = CB.data.platform;
    CB.data.platform = (...a) => {
      const q = real(...a);
      q.items = q.items.map(k => ('no' in k && k.no === 'AR-9004' ? { ...k, test: who ? [who] : [] } : k)) as typeof q.items;
      return q;
    };
    try {
      rr();
    } finally {
      CB.data.platform = real;
    }
    return mine('测试').find(t => comp(t) === 'AndroidForC');
  };
  eq([two('')!.suggest!.groupId, two('')!.suggest!.names], [null, []]);
  const p = list(st().people).find(q => q.groupId === 'gtb' && list(st().people).filter(z => z.name === q.name).length === 1),
    t = two(p!.name);
  eq([t!.suggest!.groupId, t!.suggest!.names, t!.groupId], ['gtb', [p!.name], null]);
});
t('加 18 更新版本候选：勾了的才登记，看板上原来有的不动', () => {
  fresh();
  go('se1', 'comp.add', {}, { name: 'CloudH' });
  const id = list(st().components).find(k => k.name === 'CloudH')!.id,
    of = (i: Id) => list(st().versions).filter(v => v.componentId === i),
    upd = (i: Id) => {
      CB.store.setMe('se1');
      const p = { pullId: CB.pull.vers([i]).id }, l = CB.act.form('dir.refresh', p).opts.rows.map(r => r.no), picks = newVers(p.pullId);
      if (picks.length) go('se1', 'dir.refresh', { ...p, picks });
      return l;
    };
  const l = upd(id);
  ok(l.length > 60, String(l.length));
  eq(CB.q.parts().rows.filter(v => v.componentId === id).map(v => v.no), l, '从新到旧，和查到的次序一样');
  upd(id);
  eq(of(id).length, l.length);
  const e = list(st().components).find(k => k.name === 'CloudE')!.id, was = of(e).map(v => v.id);
  upd(e);
  eq(of(e).slice(0, was.length).map(v => v.id), was);
});
// 主线 8“离线消息补拉”：开发做完，只剩测试没定人。上面一行已经写“还没定人”，下面写卡在哪一步，不重说
t('加 19 只剩测试还没定人的，做到哪一步写测试卡在哪：等分工、等接单、退回了、等分人', () => {
  m('m8');
  const k = live().find(
    t => t.phase === '测试' && t.state === '等分配' && S().hand(t).code === '等定人' && t.serves.some(i => /离线消息补拉/.test(S().target(i)))
  ),
    id = k!.serves[0],
    word = () => CB.sayer(CB.calcFresh(st())).step(id).word,
    back: Reply = { how: '退回', by: 'tl', on: st().today, reason: '不归我们', readyOn: null },
    was = [k!.groupId, k!.reply] as const,
    at = (g: Id | null, a: Reply | null) => {
      Object.assign(k!, { groupId: g, reply: a });
      return word();
    };
  const q = CB.q.demand(k!.demandId)!.contents.flatMap(x => x.targets).find(x => x.id === id);
  eq([q!.fit.word, q!.step.word], ['待分配', '测试待分配']);
  eq([at(null, null), at(was[0], null), at(was[0], back), at(...was)], ['测试待分工', '测试待接单', '测试已退回，待分工', '测试待分配']);
});
/* 先引入 A、发给各组，再补进 AndroidForC：替 B 垫的那条测试，组长没回的、退回给 SE 的跟着撤，没回的告诉他；已经接了的不替人撤，请 SE 选。
   哪种情形，AndroidForC 的测试都等同步接口 */
t('加 20 垫的测试发出去以后又带出按部件分的：没回的撤掉并告诉组长，接了的留着请 SE 选；都等共用的接口', () => {
  const run = (how: '' | '接' | '退回') => {
    fresh();
    CB.store.setMe('se1');
    go('se1', 'import.version', { shiftId: 'ta-3', pullId: CB.pull.versions({ shiftId: 'ta-3' }).id });
    const d = list(st().demands).find(x => x.rr === 'RR-9001')!.id,
      open = () => list(st().tasks).filter(t => t.demandId === d && CB.isOpen(t));
    go('se1', 'work.split', { demandId: d });
    const pad = open().find(t => t.name === '消息同步 CloudE（给 B）')!.id;
    eq([open().length, T(pad).groupId], [6, 'gta']);
    if (how)
      go('tl', 'work.reply', { taskIds: [pad] }, {
        items: [{ taskId: pad, how, pd: 2, readyOn: how === '接' ? D(3, 19) : null, reason: '不归我们' }]
      });
    const n = st().notices.length;
    CB.store.setMe('se1');
    const r = go('se1', 'import.rr', { rrNo: 'RR-9001', demandId: d }),
      c = open().find(t => t.phase === '测试' && t.name === '消息同步 AndroidForC');
    eq(c!.after.map(i => st().components[T(i).componentId!].name).sort(), ['AndroidForC', 'CloudE']);
    return [
      open().length, T(pad).state,
      st().notices.slice(n).filter(q => q.to === 'tl').map(q => q.text),
      [...r.changes, r.next[0].say].filter(l => l.includes('消息同步 · CloudE 测试（火车 B）')),
      Object.values(CB.act.form('work.split', { demandId: d }).opts.rows).flatMap(q => q.keep?.text || [])
    ];
  },
    cut = ['取消派给测试一组的任务：消息同步 · CloudE 测试（火车 B），改由 AndroidForC 的测试任务覆盖'];
  eq(run(''), [7, '已取消', ['任务已取消：消息同步 · CloudE 测试（火车 B），改由 AndroidForC 的测试任务覆盖'], cut, []]);
  eq(run('退回'), [7, '已取消', [], cut, []]);
  eq(run('接'), [
    8, '等分配',
    [],
    ['你需核对重复的测试任务：测试一组已接单“消息同步 · CloudE 测试（火车 B）”，本次又新增 AndroidForC 的测试任务'],
    ['测试一组已接单“消息同步 · CloudE 测试（火车 B）”，两项任务请保留一项']
  ]);
});
/* 没排期的，组长接单时看到的“哪天要”按期望那一班算。排进同一班，日子没变，预览、回执都不说，也不再通知他一遍来不及；换到别的班才说 */
t('加 21 排期预览的最晚哪天要和组长看到的比：一样就不说、不多通知，真变了才写哪天到哪天；回执的去分人带上这几条的号', () => {
  m('m4');
  const id = sync('c-cle'), g = ['ta', 'tb'].map(tg), by = () => C().wantBy(T(id)), was = by();
  eq([was, G(g[0]).plan, C().needsOf(T(id))[0].ok], [D(3, 9), null, false]);
  const n = st().notices.length,
    set = (l: [targetId: Id, shiftId: Id][]) => ({ items: l.map(([targetId, shiftId]) => ({ targetId, shiftId })) });
  const p = CB.act.preview('plan.set', set([[g[0], 'ta-3'], [g[1], 'tb-3']]));
  CB.store.setMe('dma');
  const r = go('dma', 'plan.set', set([[g[0], 'ta-3']]));
  eq([by(), p.impact!.needs, r.changes.filter(l => /截止日|就绪日|延期|晚于|晚 \d+ 天/.test(l))], [was, [], []]);
  ok(!st().notices.slice(n).some(q => /截止日|就绪日|延期|晚于|晚 \d+ 天/.test(J(q.lines))));
  go('dmb', 'plan.set', set([[g[1], 'tb-3']]));
  const next = list(st().shifts).filter(k => k.trainId === 'ta' && !k.released && k.id !== 'ta-3').map(k => k.id)[0],
    q = go('dma', 'plan.set', set([[g[0], next]]), { reason: '换一班' });
  ok(q.changes.some(l => l.startsWith('消息同步 · CloudE 开发：联调截止日　3 月 9 日 → 3 月 15 日')), J(q.changes));
  m('m3');
  const l = CB.q.replies({ groupId: 'gta' })!.piles.find(x => x.key === 'wait')!.rows.map(t => t.id);
  ok(l.length > 1);
  CB.store.setMe('tl');
  const a = go('tl', 'work.reply', { items: l.map(taskId => ({ taskId, pd: 1 })), onlyReply: true }, v => ({
    items: v.items.map(i => ({ ...i, assign: null }))
  }));
  const can = l.filter(i => !S().noDate(T(i)));
  eq([can.length, a.act], [1, { label: '分配人员', to: { type: 'task.assign', payload: { taskId: can[0] } } }]);
  m('m3');
  eq(
    go('dla', 'work.reply', { taskIds: [sync('c-ifa'), sync('c-afb')] }, v => ({
      onlyReply: true,
      items: v.items.map(i => ({ ...i, pd: 1, assign: null }))
    })).act,
    { label: '分配人员', to: { type: 'task.assignMany', payload: { taskIds: [sync('c-ifa'), sync('c-afb')] } } }
  );
});
t('加 22 按版本引入：早就在管、没挂任务的 AR 不再带一遍任务，也不逼着选它是哪条', () => {
  for (const [shiftId, no] of [['im-9.0', 'AR-5012'], ['am-9.2', 'AR-5011']]) {
    fresh();
    CB.store.setMe('se1');
    ok(st().ars[no].managed && !list(st().tasks).some(t => t.arNos.includes(no)));
    const n = Object.keys(st().tasks).length,
      f = CB.act.form('import.version', { shiftId, pullId: CB.pull.versions({ shiftId }).id }),
      p = CB.act.preview('import.version', f.vals);
    ok(f.vals.manage.includes(no));
    eq([p.ok, p.errors, p.toPick!.n, p.changes.filter(l => !l.endsWith('此前已纳入管理，不计入本次引入')), f.opts.ars], [true, [], 0, [], []]);
    go('se1', 'import.version', f.vals);
    eq(Object.keys(st().tasks).length, n);
  }
});
/* m3：测试组长先接、先分人，开发和云服务后答。前面的没估，测试的日子算不出来：不催定人，要硬定也行，每句都写在等谁，不拼空日子 */
t('加 23 前面的还没估，测试的日子算不出来：接单不催定人，分几条先不勾，硬定了每句写在等谁；前面都答了，工作台才出定人', () => {
  m('m3');
  const ids = [testOf('c-ifa'), testOf('c-afb')],
    want = (f: FormFor<'work.reply'>['vals']) => ({ onlyReply: true, items: f.items.map(i => ({ ...i, pd: 2, assign: null })) }),
    asks = () => {
      const l = CB.homeFor(C(), 'tl').filter(k => k.code === 'assign').flatMap(k => {
        const p = k.act!.payload as { taskIds?: Id[]; taskId?: Id };
        return p.taskIds || [p.taskId];
      });
      return ids.map(i => l.includes(i));
    };
  const take = () => {
    m('m3');
    return go('tl', 'work.reply', { taskIds: ids }, want);
  },
    wait = '日期待定，须先估算“消息同步 · IOSForA 开发”的工作量';
  // 1、2 接单和等定人那一栏
  let q = take();
  eq([q.act, q.next.map(k => k.say)], [null, ['开发确定就绪日后，你需为这 2 项任务分配人员']]);
  eq(asks(), [false, false]);
  CB.store.setMe('tl');
  eq(
    [CB.q.task(testOf('c-ifa'))!.hand.word, CB.q.task(testOf('c-ifa'))!.hand.code, CB.q.task(testOf('c-ifa'))!.noDate],
    ['已接单，待消息同步 · IOSForA 开发确定就绪日', '等定人', true]
  );
  // 3 分几条：先不勾，写明原因；两条不挑同一个人
  let f = CB.act.form('task.assignMany', { taskIds: ids });
  eq([f.vals.items, f.opts.rows.map(k => [k.on, k.noDate, k.by, k.item.startOn])], [[], ids.map(() => [false, true, '按空闲挑的', null])]);
  eq(f.opts.rows[0].note, '前序任务“消息同步 · IOSForA 开发”工作量待估，暂无法估算日期。如需现在分配，请勾选');
  ok(f.opts.rows[0].item.people[0] !== f.opts.rows[1].item.people[0]);
  // 4 硬定：逐条结论、回执、通知都写在等谁，不给“从哪天开始做”的待办
  const items = f.opts.rows.map(k => k.item), p = CB.act.preview('task.assignMany', { items }), n = st().notices.length;
  eq([p.ok, p.rows![0].text, p.rows![0].tone, p.rows![0].noDate], [true, wait, 'idle', true]);
  q = go('tl', 'task.assignMany', { taskIds: ids }, { items });
  const who = S().person(items[0].people[0]);
  eq(q.changes[0], CB.sp(`消息同步 · IOSForA 测试：${who}，每天投入 100%，${wait}`));
  eq(q.next, []);
  eq(st().notices.slice(n).map(k => k.text), ['新任务：消息同步 · IOSForA 测试，日期待前序任务估算后确定', '新任务：消息同步 · AndroidForB 测试，日期待前序任务估算后确定']);
  for (const [type, set] of [
    ['task.ratio', { ratio: 50 }],
    ['task.swap', { toId: list(st().people).find(k => k.groupId === 'gta' && !items[0].people.includes(k.id) && k.active)!.id }],
    ['task.split', {}],
    ['task.replan', { end: D(3, 19), reason: '先答应这天' }]
  ] as [type: string, set: object][]) {
    take();
    go('tl', 'task.assignMany', { taskIds: ids }, { items });
    go('tl', type, { taskId: testOf('c-ifa') }, set);
  }
  // 前面的都答了：接着照常排；没先定人的，这时工作台才催
  const devs = () => {
    for (const [g, l] of [['dla', [sync('c-ifa'), sync('c-afb')]], ['dlb', [sync('c-cle')]]] as [Id, Id[]][]) {
      go(g, 'work.reply', { taskIds: l }, v => ({
        onlyReply: true,
        items: v.items.map(i => ({ ...i, pd: 1, readyOn: D(3, 10), assign: null }))
      }));
      if (g === 'dla') eq(asks(), [false, false], '云服务还没答，先不催');
    }
  };
  take();
  devs();
  eq(asks(), [true, true]);
  CB.store.setMe('tl');
  f = CB.act.form('task.assignMany', { taskIds: ids });
  ok(f.opts.rows.every(k => k.on && !k.noDate && !k.note));
  take();
  go('tl', 'task.assignMany', { taskIds: ids }, { items });
  const n1 = st().notices.length;
  devs();
  ok(st().notices.slice(n1).some(k => k.to === 'tl' && /超出/.test(J(k.lines))), '云服务答了日子，测试的人排超了：不用云服务组长写原因，告诉测试组长');
  ok(ids.every(i => C().task[i].start! > D(3, 10) && !S().noDate(T(i))));
  // 等的也是开发：别的组的写组名，自己组的写是哪一条
  for (const [k, w] of [[sync('c-cle'), '云服务组'], [sync('c-afb'), '消息同步 · AndroidForB 开发']]) {
    m('m3');
    T(sync('c-ifa')).after = [k];
    eq(go('dla', 'work.reply', { taskIds: [sync('c-ifa')] }, want).next.map(q => q.say), [`${w}确定就绪日后，你需为“消息同步 · IOSForA 开发”分配人员`]);
  }
  // 5 这个人怎么来的，三种
  fresh();
  CB.store.setMe('dla');
  const by = (id: Id) => {
    const k = CB.act.form('task.assign', { taskId: id }).opts;
    return [k.by, k.byText];
  };
  eq(by('K1102'), ['平台带的', 'DevOps 负责人：开发 8，仅供参考']);
  eq(by('K1202'), ['不在名单里', 'DevOps 中的负责人外部 A 不在人员名单中，已按空闲情况另行推荐']);
  m('m3');
  CB.store.setMe('tl');
  eq(by(testOf('c-ifa')), ['按空闲挑的', '按空闲情况推荐']);
});
t('加 24 分工里去掉一条：还没分组的写“不要了”，分了组的写“不分给谁了”，改动记录一样', () => {
  for (const [scene, sent] of [['s4', false], ['m3', true]] as const) {
    CB.store.loadScene(scene);
    const t = list(st().tasks).find(k => k.phase === '测试' && k.state === '等分配' && !k.people.length && !!k.groupId === sent);
    ok(t, scene);
    const d = t.demandId, no = sent ? `不再分配给${S().group(t.groupId)}` : '取消任务', n = st().logs.length;
    const r = go('se1', 'work.split', { demandId: d }, v => ({ rows: v.rows.filter(k => k.id === t.id).map(k => ({ ...k, drop: true })) }));
    eq(T(t.id).state, '已取消');
    ok(r.changes.includes(CB.sp(`${no}：${S().task(t.id)}`)), J(r.changes));
    ok(st().logs.slice(n).some(k => k.text === CB.sp(`${no}：${S().task(t.id)}`)));
  }
});
/* 走查-测试先接：测试组长先接，客户端答了、云服务没答，不出；云服务也答了，工作台合成一件，通知一条，点进去停对栏 */
t('加 25 前面的都说了日子：工作台按需求合成一件，测试组长收到一条通知，每条任务只说一次；折起来的点进去停在有事的组和栏', () => {
  m('m3');
  const ids = [testOf('c-ifa'), testOf('c-afb')],
    ans = (who: Id, l: Id[], pd: number, on: Day | null) => go(who, 'work.reply', { taskIds: l }, v => ({
      onlyReply: true,
      items: v.items.map(i => ({ ...i, pd, readyOn: on, assign: null }))
    })),
    told = () => st().notices.filter(n => n.to === 'tl' && /可为.+分配人员/.test(J(n.lines))),
    it = () => {
      CB.store.setMe('tl');
      return CB.q.home().todo.filter(k => k.title.includes('消息同步'));
    };
  m('m3');
  ans('tl', ids, 2, null);
  ans('dla', [sync('c-ifa'), sync('c-afb')], 2, D(3, 10));
  go('dla', 'task.assignMany', { taskIds: [sync('c-ifa'), sync('c-afb')] });
  eq([it(), told()], [[], []]);
  ans('dlb', [sync('c-cle')], 7, D(3, 12));
  eq(it().map(k => [k.code, k.title, k.why, k.act!.type, k.act!.payload]), [
    ['assign', '消息同步 · 2 项任务待分配', '最早截止日 3 月 15 日', 'task.assignMany', { taskIds: ids }]
  ]);
  let n = told();
  eq(n.map(k => [k.text, k.link]), [
    ['“消息同步”的开发已确定就绪日，可为 2 项测试任务分配人员', { page: 'team', params: { group: 'gta', work: 'staff', reply: ids.join(',') } }]
  ]);
  ans('dlb', [sync('c-cle')], 7, D(3, 11));
  eq(told().length, 1, '改了日子不再说一遍');
  const seen = () => {
    CB.store.setMe('tl');
    return CB.q.notices().rows.find(k => k.id === n[0].id)!.done;
  };
  eq(seen(), false);
  go('tl', 'task.assignMany', { taskIds: ids });
  eq([seen(), it()], [true, []]);
  // 一条一条等到的，写是哪条
  m('m3');
  T(testOf('c-ifa')).after = [sync('c-ifa')];
  T(testOf('c-afb')).after = [sync('c-afb')];
  ans('tl', ids, 2, null);
  ans('dla', [sync('c-ifa')], 2, D(3, 10));
  eq(told().map(k => k.text), ['前序任务“消息同步 · IOSForA 开发”已确定就绪日，可为“消息同步 · IOSForA 测试”分配人员']);
  eq(it().map(k => k.title), ['消息同步 · IOSForA 测试：待分配']);
  // 折起来的停在哪：带两个组的，每件都停在自己那个组；点进去那一栏里就有它
  SCENES(sc => {
    st().groups.gtb.leadId = 'tl';
    CB.store.setMe('tl');
    const h = CB.q.home(), piles: Record<string, string> = { wait: 'wait', staff: 'staff', doing: 'set' };
    for (const k of [...h.todo, ...h.watch]) {
      if (!k.moreTo || !('page' in k.moreTo) || k.moreTo.page !== 'team' || k.moreTo.params!.view) continue;
      const p = k.moreTo.params!, w = { reply: 'wait', assign: 'staff', stale: 'staff', early: 'staff' }[k.code];
      ok(p.group && p.work, `${sc} ${k.code}`);
      if (w) eq(p.work, w, `${sc} ${k.code}`);
      ok(CB.q.replies({ groupId: p.group })!.piles.find(q => q.key === piles[p.work])!.n > 0, `${sc} ${k.code} 停在空的一栏`);
    }
  });
});
t('加 26 分工的错带着哪一行、哪一格、什么原因；谁还没回、几条、哪天发的，谁在协调，都有现成的字', () => {
  m('m2');
  CB.store.setMe('se1');
  const d = MAIN().d(),
    rows = CB.q.splitAdd({ demandId: d, contentId: MAIN().content(), componentId: ['c-ifa', 'c-afb'], rows: [] }).map(
      (r, i) => ({ ...r, pd: [1000, -3, 0, 1.5][i] })
    );
  const want = [['rows.0.pd', '工作量超过 999 人天，请核对'], ['rows.1.pd', '工作量须大于 0 人天'], ['rows.2.pd', '工作量须大于 0 人天']],
    pds = (l: FieldError[]) => l.filter(e => /\.pd$/.test(e.field!)).map(e => [e.field, e.text]);
  eq(rows.length, 4);
  eq(pds(CB.act.preview('work.split', { demandId: d, rows }).errors), want);
  eq(pds(CB.act.commit('work.split', { demandId: d, rows }).errors), want);
  eq(pds(CB.act.preview('work.split', { demandId: d, rows: rows.map(r => ({ ...r, pd: null })) }).errors), [], '人天可以先空着');
  m('m3');
  eq([CB.q.split(MAIN().d())!.waitText, CB.q.split(MAIN().d())!.waits.length], ['4 个组共 7 项任务待回复，3 月 4 日派发', 4]);
  m('m4');
  const q = CB.q.split(MAIN().d());
  eq(q!.waitText, '测试一组 2 项任务、测试二组 1 项任务待回复，3 月 4 日派发');
  eq(q!.waits.map(g => [g.n, g.on]), [[2, D(3, 4)], [1, D(3, 4)]]);
  eq(CB.q.task(sync('c-cle'))!.coord, { id: `coord:${sync('c-cle')}`, by: ['dma'], text: '待开发经理甲协调' });
  eq(CB.q.task(sync('c-ifa'))!.coord, null);
  m('m5');
  eq(CB.q.task(sync('c-cle'))!.coord, null, '协调好了就没有了');
  eq(CB.q.split(MAIN().d())!.waitText, '');
});
t('加 27 还没选部件版本的几班合成一件，选完一班接着下一班；没选过叫选，选过叫改；短名写“D 4 月班”；等回复的写“通知设置等 2 个组回复，已经 3 天”', () => {
  m('m8');
  CB.store.setMe('dma');
  const it = () => CB.q.home().todo.filter(k => k.code === 'maps');
  eq(it().map(k => [k.title, k.why]), [['近 60 个工作日内有 7 个班次未选择部件版本', '最早封版的是火车 D · 4 月班（4 月 14 日）。选择后才能按版本查询工作、计算就绪日期']]);
  ok(it()[0].why.length <= 58);
  const seen = [];
  let a: { payload: object } | null = it()[0].act;
  while (a && seen.length < 9) {
    const id = (a.payload as { shiftId: Id }).shiftId;
    seen.push(CB.act.form('version.map', { shiftId: id }).title);
    eq(CB.act.name('version.map', { shiftId: id }), '选择部件版本');
    const r = go('dma', 'version.map', { shiftId: id }, v => ({
      rows: Object.values(st().versions).filter((q, i, l) => l.findIndex(z => z.componentId === q.componentId) === i).slice(0, 2).map(
        q => ({ componentId: q.componentId, versionId: q.id, no: '', lead: null })
      )
    }));
    eq(CB.act.name('version.map', { shiftId: id }), '调整部件版本');
    a = more(r)?.type === 'version.map' ? more(r) : null;
    if (a) has(r.act!.label, '继续选择：');
  }
  eq(seen, ['D · 4 月班', 'B · 4 月班', 'A · 5 月班', 'D · 5 月班', 'B · 5 月班', 'A · 6 月班', 'B · 6 月班'].map(n => `选择部件版本：火车 ${n}`));
  eq(it(), []);
  m('m3');
  CB.store.setMe('dma');
  const co = CB.q.coord({ mine: true });
  eq(co.rows.map(r => r.title), ['通知设置 · 客户端组、测试一组 3 天未回复']);
  eq(co.waiting.map(w => [w.name, w.text, w.note]), [['消息同步', '待 4 个组回复', '3 月 4 日派发给客户端组、云服务组、测试一组、测试二组，共 7 项任务']]);
  eq(CB.q.home().watch.filter(k => k.code === 'waitgroup').map(k => k.title), ['消息同步 · 待 4 个组回复']);
  eq(['ta-3', 'tb-3'].map(i => CB.q.shift(i)!.take).map(k => [k.text, 'tip' in k && k.tip]), [
    ['2 个组 3 天未回复', '客户端组、测试一组 3 天未回复'],
    ['待 3 个组回复', '待客户端组、云服务组、测试二组回复']
  ]);
  m('m4');
  CB.store.setMe('dmb');
  eq(CB.q.coord({ mine: true }).waiting.map(w => w.text), ['待测试二组回复']);
  SCENES(sc => {
    for (const w of ['dma', 'dmb', 'dmc', 'dmd'])
      if (st().people[w]) {
        CB.store.setMe(w);
        for (const r of CB.q.coord({ mine: true }).rows) {
          ok(!/[“”]/.test(r.title), `${sc} ${r.title}`);
          ok(r.miss.length || !r.title.includes('：'), `${sc} ${r.title}`);
        }
      }
  });
});
t('加 28 产品首页“你提的，哪天能用上”一列一行，一列一个日子，不合成一句；算不出的写在等谁；排了期的写做到哪一步，不写“还没定人”；RR 号不进这一栏', () => {
  const rows = (n: string) => CB.q.wishes().find(q => q.name === n)!.rows.map(r => [r.short, r.dayText, r.text, r.tone]);
  m('m5');
  CB.store.setMe('pm1');
  eq(rows('消息同步'), [['A', '3 月 25 日', '计划 3 月班，有风险', 'warn'], ['B', '3 月 31 日', '计划 3 月班，待开发', 'ok']]);
  CB.store.loadScene('s4');
  CB.store.setMe('pm1');
  eq(rows('语音转文字'), [['Android', '待定', '待测试一组回复', 'idle']]);
  m('m4');
  CB.store.setMe('pm1');
  const full = CB.q.wishes().filter(q => q.full).map(q => q.fullOn);
  ok(full.length && full.every(d => d! >= C().cal.add(st().today, -3)) && !CB.q.wishes().some(q => q.name === '登录提醒'), '发完三个工作日就不占最前面');
  for (const k of CB.store.scenes()) {
    CB.store.loadScene(k.id);
    for (const w of ['pm1', 'pm2'])
      if (st().people[w]) {
        CB.store.setMe(w);
        for (const q of CB.q.wishes()) {
          eq(q.rows.length, new Set(q.rows.map(r => r.targetId)).size, q.name);
          for (const r of q.rows) {
            const t = G(r.targetId!), at = `${k.id} ${q.name}：${r.text}`;
            ok(!/还没定人|待分配/.test(r.text), at);
            if (t && t.plan && r.text.startsWith('计划 ') && !/^计划 [^，]+，预计 /.test(r.text)) {
              const tail = r.text.replace(`计划 ${S().no(t.plan)}`, '').replace(/^，晚于期望 \d+ 天/, '').slice(1), step = S().step(t.id),
                risky = S().fit(t.id).code === '有风险';
              // 有风险的写有风险，不写做到哪一步；在等谁回复的接在后面
              eq([tail.startsWith('有风险'), risky && r.tone !== 'warn'], [risky, false], at);
              ok(
                tail && (
                  risky
                  || tail === step.word
                  || (step.word === '已上车，待发布' && tail === '已上车' && r.tone === 'done')
                  || (!t.merged && (/^待 SE 分工$|^待.+回复$/.test(tail) || tail === S().ready(t.id).lack))
                ),
                at
              );
              if (step.tone === 'warn' && tail === step.word) eq(r.tone, 'warn', at);
            }
            ok(!/RR/.test(r.text), r.text);
            ok(r.text && r.dayText, q.name);
            ok(r.date || r.dayText === '待定', q.name);
          }
        }
      }
  }
  fresh();
  CB.store.setMe('pm1');
  eq(rows('消息卡片').map(r => r[2]), ['计划 9.3，测试中', '计划 9.3，已完成，合入待确认']);
  m('m4');
  for (const w of ['tl', 'tlb', 'dlb']) {
    const l = live().filter(t => /消息同步/.test(t.name) && t.state === '等分配' && (st().groups[t.groupId!] || {}).leadId === w);
    if (l.length)
      go(w, 'work.reply', { items: l.map(t => ({ taskId: t.id, pd: 2 })) }, v => ({
        onlyReply: true,
        items: v.items.map(i => ({ ...i, assign: null, readyOn: D(12, 20), reason: '排不开' }))
      }));
  }
  CB.store.setMe('pm1');
  eq(rows('消息同步').map(r => r.slice(1)), [['待定', '按当前人力，后续班次均无法按期', 'warn'], ['待定', '按当前人力，后续班次均无法按期', 'warn']]);
});
t('加 29 分工发出去以后，没发的那一行重进还是不勾，不自动加行，标题和待办都不多数它一条；勾上再发照样能发', () => {
  m('m1');
  go('pm1', 'demand.create', {}, { name: '手表震动提醒', contents: [{ name: '震动提醒', targets: [{ trainId: 'tc', shiftId: null, date: null }] }] });
  const demandId = F().demand('手表震动提醒'), contentId = CB.q.demand(demandId)!.contents[0].id;
  CB.store.setMe('se1');
  const form = () => CB.act.form('work.split', { demandId }).vals.rows,
    bring = (rows: Parameters<typeof CB.splitAdd>[1]['rows']) => CB.q.splitAdd({ demandId, contentId, componentId: 'c-wfd', rows }),
    [dev, test] = bring([]);
  eq([dev.phase, test.phase, dev.off, test.off], ['开发', '测试', undefined, undefined]);
  eq(CB.act.commit('work.split', { demandId, rows: [{ ...dev, groupId: 'gcl' }] }).ok, true);
  eq(form().map(r => [!!r.id, r.phase, !!r.off]), [[true, '开发', false], [false, '测试', true]]);
  eq(bring(form()), [], '两行都在了，不再带');
  eq(form().filter(r => !r.name || !r.componentId), []);
  const said = J([CB.q.split(demandId), CB.q.home().todo.filter(k => J(k).includes('震动提醒')), CB.q.wishes()]);
  ok(!/没分工|没发|没选组|待分工|未分工|待发送|待指定|待选择/.test(said), said);
  eq(CB.q.split(demandId)!.waitText, '客户端组 1 项任务待回复，3 月 4 日派发');
  eq(CB.act.commit('work.split', { demandId, rows: form().filter(r => !r.id).map(r => ({ ...r, off: false, groupId: 'gtb' })) }).ok, true);
  eq(form().map(r => [!!r.id, r.phase, !!r.off]), [[true, '开发', false], [true, '测试', false]]);
});
// 上 Android、iOS 两列火车，期望“不指定”（提需求时的默认）：哪一班都没定，部件给谁用只能看火车的常用部件
const twoTrains = () => {
  fresh();
  go('pm1', 'demand.create', {}, {
    name: '阅读提醒',
    contents: [{ name: '', targets: ['am', 'im'].map(trainId => ({ trainId, shiftId: null, date: null })) }]
  });
  const demandId = F().demand('阅读提醒'), contentId = CB.q.demand(demandId)!.contents[0].id,
    [and, ios] = ['am', 'im'].map(k => C().targetsOfDemand(demandId).find(g => g.trainId === k)!.id);
  CB.store.setMe('se1');
  return {
    demandId, and, ios,
    form: () => CB.act.form('work.split', { demandId }),
    bring: (componentId: Id | Id[]) => CB.q.splitAdd({ demandId, contentId, componentId, rows: [] })
  };
};
const brief = (rows: ReturnType<typeof CB.splitAdd>) => rows.map(r => [r.phase, r.componentId, r.targetIds]);
t('U-30 没定班次，全选部件：Android 客户端只给 Android，iOS 客户端只给 iOS，共用的消息服务给两列；都不带的部件照旧给全部', () => {
  const { and, ios, form, bring } = twoTrains(), { comps } = form().opts.contents[0];
  eq(comps.map(q => [q.componentId, q.trainIds]), [['c-and', ['am']], ['c-msg', ['am', 'im']], ['c-ios', ['im']]]);
  eq(brief(bring(comps.map(q => q.componentId))), [
    ['开发', 'c-and', [and]], ['测试', 'c-and', [and]],
    ['开发', 'c-msg', [and, ios]],
    ['开发', 'c-ios', [ios]], ['测试', 'c-ios', [ios]]
  ]);
  eq(brief(bring('c-desk')).filter(r => r[0] === '开发'), [['开发', 'c-desk', [and, ios]]]);
});
t('U-30 只给 Android 分了工，再打开分工页：不给没有开发的 iOS 带测试，iOS 还是待分工', () => {
  const { demandId, and, ios, form, bring } = twoTrains();
  go('se1', 'work.split', { demandId }, { rows: bring('c-and').map(r => ({ ...r, targetIds: [and] })).slice(0, 2) });
  eq(form().vals.rows.map(r => [!!r.id, r.phase, r.targetIds]), [[true, '开发', [and]], [true, '测试', [and]]]);
  eq([C().split(and), C().split(ios)], [true, false]);
});
t('U-30 共用部件的开发只勾了 Android：再打开只给 Android 带测试；后来也给 iOS 用了才带 iOS 的；SE 自己加 iOS 的测试照旧可以', () => {
  const { demandId, and, ios, form, bring } = twoTrains(), [dev] = bring('c-msg');
  go('se1', 'work.split', { demandId }, { rows: [{ ...dev, targetIds: [and] }] });
  const open = () => form().vals.rows.map(r => [!!r.id, r.phase, r.targetIds]);
  eq(open(), [[true, '开发', [and]], [false, '测试', [and]]]);
  const [saved] = form().vals.rows, test = { ...dev, phase: '测试' as const, groupId: 'gta', name: '阅读提醒 iOS 测试', targetIds: [ios] };
  eq(CB.act.preview('work.split', { demandId, rows: [saved, test] }).ok, true);
  go('se1', 'work.split', { demandId }, { rows: [{ ...saved, targetIds: [and, ios] }] });
  eq(open(), [[true, '开发', [and, ios]], [false, '测试', [and]], [false, '测试', [ios]]]);
});
t('加 30 只差 RR 号的叫“还没有 RR 号”，四个地方说法一致，不叫有风险；离封版 3 个工作日以内才转黄；经理那里给“提醒产品甲”，一天一次', () => {
  m('m5');
  CB.store.setMe('dmb');
  const d = MAIN().d(),
    b = tg('tb'),
    q = CB.q.shift('tb-3'),
    item = q!.groups.flatMap(k => k.items).find(k => k.id === b),
    risk = item!.risks.find(k => k.code === '没有 RR');
  eq([item!.fit.word, item!.fit.tone], ['未关联 RR', 'idle']);
  eq([risk!.text, risk!.tone, risk!.act!.label], ['请产品甲在 3 月 19 日封版前关联 RR', 'idle', '提醒产品甲']);
  eq(
    [q!.line, q!.take.text, q!.take.tone, 'tip' in q!.take && q!.take.tip, q!.fitTone],
    ['预计按期，1 条需求未关联 RR', '1 条需求未关联 RR', 'idle', '“消息同步”：请产品甲在 3 月 19 日封版前关联 RR\n1 个目标 · CloudE 与 A · 3 月班共用', 'idle']
  );
  eq(q!.take.note, '已派发的组均已接单');
  eq([q!.count.ok, q!.count.risk, q!.count.rr], [1, 0, 1]);
  const now = CB.act.form('plan.set', { items: [{ targetId: b }] }).opts.byTarget[b].find(k => k.now)!;
  eq([now.tone, now.fits], ['ok', true]);
  const row = CB.q.matrix({}).rows.find(k => k.demandId === d);
  ok(!/B 有风险/.test(J(row)));
  has(J(row), '未关联 RR');
  CB.store.setMe('pm1');
  const it = () => CB.q.home().todo.find(k => k.title === '消息同步 · 未关联 RR');
  eq(it()!.tone, 'idle');
  eq(
    CB.q.shift('tb-3')!.groups.flatMap(k => k.items).find(k => k.id === b)!.risks.find(k => k.code === '没有 RR')!.act!.type,
    'demand.bindRR'
  );
  CB.store.setMe('dmb');
  ok(CB.btn(C(), st().people.dmb, 'demand.askRR', { demandId: d }).once);
  go('dmb', 'demand.askRR', { demandId: d });
  eq(CB.act.can('demand.askRR', { demandId: d }).reason, '今日已提醒产品甲');
  CB.store.setMe('pm1');
  has(CB.q.notices().rows[0].title, '开发经理乙提醒关联 RR：消息同步，须在 3 月 15 日封版前关联');
  m('m6');
  eq(CB.q.shift('am-9.3')!.groups.flatMap(k => k.items).flatMap(k => k.risks).filter(k => k.code === '没有 RR').map(k => [k.tone, k.text]), [
    ['warn', '请产品甲在 3 月 15 日封版前关联 RR']
  ]);
});

noBadText();
