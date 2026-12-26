// 班次：不发车、备注、发布结果、年度确认、全量测试。名字开头是它守的 1.2.0 用例编号
import { confirmOf, unconfirmed } from '../src/plan/act-base.ts';
import * as B from '../src/plan/base.ts';
import { calcFresh } from '../src/plan/calc.ts';
import { sayer } from '../src/plan/say.ts';
import { upgradeState } from '../src/plan/upgrade.ts';
import saved from './fixtures/upgrade-120.json' with { type: 'json' };
import { config } from './support/d1.ts';
import { C, CB, D, S, aboard, act, eq, fresh, go, has, list, no, noBadText, ok, st, t } from './support/plan-check.ts';
import { preview, said } from './support/plan-rules.ts';
import type { Payload } from '../src/plan/ops.ts';
import type { Day, Id } from '../src/plan/types.ts';
import type { Entry } from '../src/data/store.ts';

type Part = Parameters<typeof confirmOf>[4];
// JSON 里的字读进来都是宽的
const entries = saved as unknown as Record<'common' | 'wide', Entry[]>;
const K = (id: Id) => st().shifts[id], told = (n: number) => st().notices.slice(n).map(x => x.to);

t('C-08 C-12 不发车：已有目标的先改计划；设了以后不能再排，能恢复', () => {
  fresh();
  no('请先调整计划', 'dm', 'shift.off', { shiftId: 'am-9.4' }, { reason: '节前不发' });
  no('请填写不发车的原因', 'dm', 'shift.off', { shiftId: 'am-9.5' });
  no('仅 Android 主线的管理人', 'dma', 'shift.off', { shiftId: 'am-9.5' });
  go('dm', 'shift.off', { shiftId: 'am-9.5' }, { reason: '节前不发' });
  eq(K('am-9.5').off!.reason, '节前不发');
  ok(C().shift['am-9.5'].release, '日历上还看得到');
  no('不发车，请选择其他班次', 'dm', 'plan.set', { items: [{ targetId: 'T111', shiftId: 'am-9.5' }] });
  no('不发车', 'pm1', 'target.expect', { targetId: 'T111' }, { shiftId: 'am-9.5', date: null });
  no('不发车', 'pm1', 'demand.create', {}, { name: '甲', contents: [{ name: '', targets: [{ trainId: 'am', shiftId: 'am-9.5' }] }] });
  CB.store.setMe('dm');
  ok(!CB.act.form('target.expect', { targetId: 'T111' }).opts.shifts.some(k => k.id === 'am-9.5'));
  no('不发车', 'tl', 'full.set', { shiftId: 'am-9.5' });
  go('dm', 'shift.off', { shiftId: 'am-9.5' });
  ok(!('off' in K('am-9.5')));
  go('dm', 'plan.set', { items: [{ targetId: 'T111', shiftId: 'am-9.5' }] });
});
t('C-13 A-17 班次备注：4 级能写能清，3 级不行', () => {
  fresh();
  go('dm', 'shift.edit', { shiftId: 'am-9.5' }, { note: '配合大促' });
  eq(K('am-9.5').note, '配合大促');
  go('dm', 'shift.edit', { shiftId: 'am-9.5' }, { note: '' });
  ok(!('note' in K('am-9.5')));
  no('管理人', 'tl', 'shift.edit', { shiftId: 'am-9.5' }, { note: '甲' });
});
t('A-17 C-20 C-24 H-46 X-02 V-10 全量测试：3 级能改天数和人天，写清封版日怎么动、碰到哪些目标，通知管理人', () => {
  fresh();
  const p = { shiftId: 'am-9.4' },
    pv = preview('tl', 'full.set', p, {
      testDays: 4,
      testPd: 10,
      rows: [{ groupId: 'gta', kind: '全量测试', pd: 10, people: [] }, { groupId: 'gcl', kind: '开发修复', pd: 3, people: [] }],
      reason: '用例增加'
    });
  has(said(pv), '封版日 4 月 13 日 → 4 月 12 日，影响已安排的 1 个交付目标：');
  eq([pv.full!.need, pv.full!.arranged], [10, 10]);
  no('请填写调整日期的原因', 'tl', 'full.set', p, { testDays: 4 });
  const n = st().notices.length;
  go('tl', 'full.set', p, {
    testDays: 4,
    testPd: 10,
    rows: [{ groupId: 'gta', kind: '全量测试', pd: 10, people: [] }, { groupId: 'gcl', kind: '开发修复', pd: 3, people: [] }],
    reason: '用例增加'
  });
  eq([K('am-9.4').over, C().shift['am-9.4'].seal, C().shift['am-9.4'].release], [{ testDays: 4, testPd: 10 }, D(4, 12), D(4, 23)]);
  ok(told(n).includes('dm') && told(n).includes('pm1'), '管理人、提出人都要知道');
  go('tl', 'full.set', p, { testDays: 3, testPd: 9, reason: '改回' });
  eq(K('am-9.4').over, {});
  no('管理人', 'tl', 'shift.edit', p, { release: D(4, 26) });
  no('需 3 级权限', 't1', 'full.set', p);
  no('全量测试天数须为', 'tl', 'full.set', p, { testDays: 2.5 });
  no('全量测试工作量须为', 'tl', 'full.set', p, { testPd: -1 });
  no('早于今日', 'tl', 'full.set', { shiftId: 'a8-8.6' }, { testDays: 9, reason: '甲' });
});
t('全量测试：原来没有这个阶段的，3 级填上天数就能安排；去掉天数要先去掉人力', () => {
  fresh();
  go('tl', 'full.set', { shiftId: 'am-9.5' }, { testDays: 0, rows: [] });
  eq(C().shift['am-9.5'].testFrom, null);
  no('没有全量测试阶段', 'tl', 'full.set', { shiftId: 'am-9.5' }, { rows: [{ groupId: 'gta', pd: 3, people: [] }] });
  go('tl', 'full.set', { shiftId: 'am-9.5' }, { testDays: 2, rows: [{ groupId: 'gta', pd: 3, people: [] }] });
  eq(C().shift['am-9.5'].testDays, 2);
});

const at = (part: Part, train = 'am', year = '2027') => confirmOf(C(), S(), train, year, part);
t('C-14 C-17 C-19 年度确认：两组分开，发布安排要管理人，测试安排 3 级就行；只记数、不改数', () => {
  fresh();
  eq([at('dates').done, unconfirmed(C(), S()).filter(k => k.trainId === 'am').length], [false, 2]);
  no('管理人', 'tm', 'train.confirm', { trainId: 'am', part: 'dates' });
  no('管理人', 'dma', 'train.confirm', { trainId: 'am', part: 'dates' });
  const was = C().shift;
  go('dm', 'train.confirm', { trainId: 'am', part: 'dates' });
  eq(C().shift, was);
  eq([at('dates').done, at('dates').by, at('dates').on, at('tests').done], [true, 'dm', D(3, 4), false]);
  go('tm', 'train.confirm', { trainId: 'am', part: 'tests' });
  eq(unconfirmed(C(), S()).filter(k => k.trainId === 'am'), []);
  no('已确认，此后没有改动', 'tm', 'train.confirm', { trainId: 'am', part: 'tests' });
  no('没有班次', 'dm', 'train.confirm', { trainId: 'am', part: 'dates', year: '2030' }, { year: '2030' });
});
t('C-18 确认的是看过的那几个数：打开以后同一组被改过要再看一遍，另一组改了不影响', () => {
  fresh();
  CB.store.setMe('tm');
  const f = CB.act.form('train.confirm', { trainId: 'am', part: 'tests' }).vals;
  go('dm', 'shift.edit', { shiftId: 'am-9.5' }, { release: D(5, 26) });
  eq(act('tm', 'train.confirm', f, { seen: f.seen }).ok, true, '只改了发布日的，不影响确认测试安排');
  fresh();
  go('tl', 'full.set', { shiftId: 'am-9.4' }, { testPd: 12 });
  no('打开本页后已有改动：9.4：全量测试工作量由 9 人天改为 12 人天', 'tm', 'train.confirm', f, { seen: f.seen });
});
t('C-20 C-22 C-23 确认以后改过的，说得出是哪几处；改回去就不算；新增、不发车也算', () => {
  fresh();
  go('dm', 'train.confirm', { trainId: 'am', part: 'dates' });
  go('tm', 'train.confirm', { trainId: 'am', part: 'tests' });
  go('tl', 'full.set', { shiftId: 'am-9.4' }, { testDays: 4, reason: '用例增加' });
  eq([at('tests').done, at('tests').changed], [true, ['9.4：全量测试天数由 3 天改为 4 天']]);
  go('tl', 'full.set', { shiftId: 'am-9.4' }, { testDays: 3, reason: '改回' });
  eq(at('tests').changed, []);
  go('dm', 'shift.off', { shiftId: 'am-9.6' }, { reason: '不发' });
  go('dm', 'shift.add', { trainId: 'am' }, { release: D(7, 23) });
  eq(at('dates').changed, ['9.6：改为不发车', '9.7：新增班次']);
  has(go('dm', 'train.confirm', { trainId: 'am', part: 'dates' }).changes.join(), '包含上次确认后的 2 处改动');
  eq(at('dates').changed, []);
});

t('H-12 H-13 发布结果：确认发布时能先填，发布以后能补、能改；都可以不填', () => {
  fresh(null, D(3, 25));
  go('dm', 'shift.board', { shiftId: 'am-9.3' }, v => ({
    items: v.items.map((i, n) => ({ ...i, how: n ? '先不定' : '不上', nextId: null })),
    reason: '甲'
  }));
  no('0～9999 的整数', 'dm', 'shift.release', { shiftId: 'am-9.3' }, { defects: 1.5 });
  go('dm', 'shift.release', { shiftId: 'am-9.3' }, { testPd: 8.5 });
  eq([K('am-9.3').released!.testPd, 'defects' in K('am-9.3').released!], [8.5, false]);
  no('内容未变化', 'dm', 'shift.report', { shiftId: 'am-9.3' });
  go('dm', 'shift.report', { shiftId: 'am-9.3' }, { defects: 0 });
  eq(K('am-9.3').released!.defects, 0);
  go('dm', 'shift.report', { shiftId: 'am-9.3' }, { testPd: null });
  ok(!('testPd' in K('am-9.3').released!));
  no('尚未发布', 'dm', 'shift.report', { shiftId: 'am-9.4' });
  no('管理人', 'tl', 'shift.report', { shiftId: 'am-9.3' }, { defects: 1 });
});
t('实际发布日填错了能改：目标的发布日一起改，要写原因', () => {
  fresh();
  const p = { shiftId: 'am-9.2' };
  no('请填写更改实际发布日期的原因', 'dm', 'shift.report', p, { on: D(2, 26) });
  no('不能早于封版日', 'dm', 'shift.report', p, { on: D(2, 1), reason: '甲' });
  go('dm', 'shift.report', p, { on: D(2, 26), reason: '登记有误' });
  eq(
    [K('am-9.2').released!.on, ...list(st().targets).filter(x => x.released?.shiftId === 'am-9.2').map(x => x.released!.on)].every(
      d => d === D(2, 26)
    ),
    true
  );
});
t('Y-01 新增班次接着原来的周期排：隔两周一班的，默认就是两周以后；最后一班改过日期、遇节假日提前过，也不带偏', () => {
  // 每次重来：calc 按 state 缓存，算过以后再直接改就看不到了
  const next = (weeks: number, base: Day, over: { release?: Day } = {}) => {
    fresh();
    const k = list(st().shifts).filter(q => q.trainId === 'ta' && q.kind === '常规').sort((a, b) => (a.base < b.base ? -1 : 1)).at(-1)!;
    st().trains.ta.rule.cycle = { kind: '每几周', weeks, weekday: 5 };
    Object.assign(k, { base, over });
    CB.store.setMe('dma');
    return CB.act.form('shift.add', { trainId: 'ta' }).vals.release;
  };
  eq(next(2, D(6, 11)), D(6, 25));
  eq(next(3, D(6, 11)), D(7, 2));
  eq(next(2, D(6, 11), { release: D(6, 15) }), D(6, 25));
  eq(next(2, D(6, 10)), D(6, 25));
});
t('排顺序：别人刚提的接在后面，已经没有的去掉，有重复才拒绝', () => {
  fresh();
  const was = st().order.slice(), [a, b, ...more] = was;
  go('dma', 'plan.order', {}, { order: [b, a, 'D999', ...more.slice(0, -1)] });
  eq(st().order, [b, a, ...more]);
  no('顺序数据有重复', 'dma', 'plan.order', {}, { order: [a, a, ...more] });
});
t('C-23 升级过来的年度确认：没改过的不误报，确认以后真改过的说得出', () => {
  const { state } = upgradeState([...entries.common, ...entries.wide], config, '2027-04-26'),
    c = calcFresh(state),
    [train] = Object.keys(state.trains),
    at = (part: Part) => confirmOf(c, sayer(c), train, '2027', part);
  eq([at('dates').done, at('dates').changed], [true, []]);
  eq(at('tests').changed, ['27.10：全量测试工作量由 9 人天改为 10 人天']);
});
t('A-15 确认上车夹带别人火车的目标：上车、不上都整批不办；不存在的、同一个提交两次的也拦住', () => {
  fresh(null, D(3, 22));
  type Items = Payload<'shift.board'>['items'];
  const row = (targetId: Id, more: Partial<NonNullable<Items>[number]> = {}) => ({ targetId, how: '不上' as const, nextId: 'ta-4', ...more }),
    p = { shiftId: 'ta-3' },
    was = JSON.stringify(st());
  const bad = (text: string, ...items: NonNullable<Items>) => no(text, 'dma', 'shift.board', p, { items, reason: '没赶上' });
  eq([st().targets.T211.trainId, st().targets.T221.trainId], ['ta', 'tc']);
  bad('不属于该火车', row('T211'), row('T221'));
  bad('不属于该火车', row('T211'), row('T221', { how: '上车' }));
  bad('已不存在', row('T211'), row('T000'));
  bad('重复提交', row('T211'), row('T211', { nextId: null }));
  eq(JSON.stringify(st()), was);
  go('dma', 'shift.board', p, { items: [row('T211')], reason: '没赶上' });
  eq([st().targets.T211.plan, st().targets.T221.plan === 'ta-4'], ['ta-4', false]);
});
t('排期、迁移里同一个目标提交两次：拦住，不会多建一个', () => {
  fresh();
  no('重复提交', 'dm', 'plan.set', {}, {
    items: [{ targetId: 'T111', shiftId: 'am-9.4' }, { targetId: 'T111', shiftId: 'am-9.5' }],
    reason: '甲'
  });
  no('重复提交', 'dm', 'target.migrate', { trainId: 'am' }, {
    toTrainId: 'im',
    items: [{ targetId: 'T111', how: '迁移' }, { targetId: 'T111', how: '撤出' }],
    reason: '甲'
  });
});
t('A-15 确认上车：同一列火车、但没排在这一班的也不收', () => {
  fresh(null, D(3, 22));
  st().targets.T211.plan = 'ta-5';
  const was = JSON.stringify(st()),
    bad = (how: '上车' | '不上') => no('未安排在该班次', 'dma', 'shift.board', { shiftId: 'ta-3' }, {
      items: [{ targetId: 'T211', how, nextId: null }],
      reason: '没赶上'
    });
  if (C().target.T211.forecast !== 'ta-3') {
    bad('不上');
    bad('上车');
  } else ok(false, '样例变了，这条没测到');
  eq(JSON.stringify(st()), was);
});
t('A-15 登记合入：夹带别人火车的、不在这一班的都不办', () => {
  fresh();
  no('仅火车 A', 'dm', 'target.merge', { targetIds: ['T72'] }, { targetIds: ['T72', 'T211'] });
  no('不在该班次中', 'dm', 'target.merge', { shiftId: 'am-9.3' }, { targetIds: ['T72', 'T32'] });
  no('已不存在', 'dm', 'target.merge', { shiftId: 'am-9.3' }, { targetIds: ['T000'] });
  eq([st().targets.T72.merged, st().targets.T211.merged, st().targets.T32.merged], [null, null, null]);
});
t('A-15 新建、编辑火车：不存在的部件、不够 4 级的管理人都不收；全量测试不收停用的和重复的人', () => {
  fresh();
  const v = { name: '新火车', firstOn: D(4, 30) };
  no('所选内容已不存在', 'dm', 'train.add', {}, { ...v, components: ['没有'] });
  no('4 级及以上权限', 'dm', 'train.add', {}, { ...v, managers: ['dm', 'dev1'] });
  // U-18 新建的人就是管理人，管理员也一样
  for (const who of ['dm', 'adm']) {
    CB.store.setMe(who);
    eq(CB.act.form('train.add', {}).vals.managers, [who]);
  }
  no('所选内容已不存在', 'dm', 'train.edit', { trainId: 'am' }, { managers: ['dm', '没有'] });
  const p = { shiftId: 'am-9.4' },
    rows = (...ids: Id[]) => ({
      rows: [{ groupId: 'gta', kind: '全量测试' as const, pd: 1, people: ids.map(id => ({ id, ratio: 50 })) }],
      reason: '甲'
    });
  no('只能选择一次', 'tl', 'full.set', p, rows('t1', 't1'));
  st().people.t2.active = false;
  no('已停用', 'tl', 'full.set', p, rows('t1', 't2'));
});
t('班次不能排到工作日历以外：新增、补丁、改日期、新建火车、改周期都拦，写明到哪天；原来就在外面的只改备注不拦', () => {
  fresh();
  const END = '工作日历到 2027 年 12 月 31 日为止', far = '2028-03-01', was = JSON.stringify(st());
  no(END, 'dm', 'shift.add', { trainId: 'am' }, { release: far });
  no(END, 'dm', 'shift.patch', { trainId: 'am' }, { release: far, reason: '甲' });
  no(END, 'dm', 'shift.edit', { shiftId: 'am-9.6' }, { release: far, reason: '甲' });
  no(END, 'dm', 'train.add', {}, { name: '新火车', firstOn: far });
  no('最多可生成 9 个班次', 'dm', 'train.add', {}, { name: '新火车', firstOn: '2027-04-20', cycle: { kind: '每月', day: 25 }, count: 24 });
  eq(JSON.stringify(st()), was);
  go('dm', 'train.add', {}, { name: '新火车', firstOn: '2027-04-20', cycle: { kind: '每月', day: 25 }, count: 9 });
  st().shifts['am-9.6'].over.release = far;
  go('dm', 'shift.edit', { shiftId: 'am-9.6' }, { note: '备注' });
  fresh();
  st().calendar.range.to = '2027-08-31';
  no('超出工作日历。工作日历到 2027 年 8 月 31 日为止', 'dm', 'train.edit', { trainId: 'am' }, { cycle: { kind: '每几周', weeks: 12, weekday: 3 } });
  go('dm', 'train.edit', { trainId: 'am' }, { cycle: { kind: '月底' } });
});
// 排在这一班、还没做完任务的负责人；这一班目标的提出人
const onShift = (id: Id) => {
  const ids = list(st().targets).filter(g => g.plan === id && C().live(g)).map(g => g.id);
  return {
    owners: B.uniq(
      list(st().tasks)
        .filter(k => !['已完成', '已取消'].includes(k.state) && k.ownerId && k.serves.some(i => ids.includes(i)))
        .map(k => k.ownerId)
    ),
    by: B.uniq(ids.map(i => C().demandOf(i).by))
  };
};
const datesTold = (n: number) => B.uniq(st().notices.slice(n).filter(m => (m.lines || [m.text]).join().includes('班次日期已调整')).map(m => m.to));
t('H-46 班次日期变了：提出人、测试经理、没做完任务的负责人都收到，赶得上的也收，自己不收；只改备注只告诉共管人，只改人天只告诉管理人', () => {
  fresh();
  const p = { shiftId: 'im-9.2' }, { owners, by } = onShift(p.shiftId);
  ok(owners.length && by.length);
  let n = st().notices.length;
  const late = C().shift['im-9.2'].release;
  go('dm', 'shift.edit', p, { release: C().cal.next(late), reason: '推迟一天' });
  eq(
    datesTold(n).sort(),
    B.uniq([...owners, ...by, ...list(st().people).filter(q => q.active && q.roles.includes('测试经理')).map(q => q.id)])
      .filter(i => i !== 'dm')
      .sort()
  );
  n = st().notices.length;
  go('tl', 'full.set', p, { testDays: C().shift['im-9.2'].testDays + 1, reason: '用例增加' });
  eq(datesTold(n).sort(), B.uniq([...owners, ...by]).filter(i => i !== 'tl').sort());
  fresh();
  st().trains.im.managers = ['dm', 'dma'];
  n = st().notices.length;
  go('dm', 'shift.edit', p, { note: '配合大促' });
  eq(told(n), ['dma']);
  n = st().notices.length;
  go('tl', 'full.set', p, { testPd: 20 });
  eq(told(n).sort(), ['dm', 'dma']);
});
t('H-46 不发车：管理人、测试经理、期望随这一班发布的提出人收到', () => {
  fresh();
  st().trains.am.managers = ['dm', 'dma'];
  const g = list(st().targets).find(g => !g.plan && C().live(g) && g.trainId === 'am')!;
  g.expect = { ...g.expect!, shiftId: 'am-9.6' };
  const by = C().demandOf(g.id).by, n = st().notices.length;
  go('dm', 'shift.off', { shiftId: 'am-9.6' }, { reason: '不发' });
  eq(told(n).sort(), B.uniq(['dma', by, ...list(st().people).filter(q => q.active && q.roles.includes('测试经理')).map(q => q.id)]).sort());
});
t('C-18 确认以前别人改过：写清谁、哪天改的，没有确认记录；看过新的数再确认就成', () => {
  fresh();
  const p = { trainId: 'am', part: 'tests' } as const;
  CB.store.setMe('tm');
  const f = CB.act.form('train.confirm', p).vals;
  go('tl', 'full.set', { shiftId: 'am-9.4' }, { testPd: 12 });
  no(`由 9 人天改为 12 人天（${S().person('tl')}，3 月 4 日）`, 'tm', 'train.confirm', p, { seen: f.seen });
  eq(at('tests').done, false);
  go('tm', 'train.confirm', p);
  eq([at('tests').done, at('tests').by], [true, 'tm']);
});
noBadText();
t('C-22 单独改过的班次日期能恢复按规则计算：先给出规则算的日子，预览和改发布日一样写；没改过的不用恢复', () => {
  fresh();
  const p = { shiftId: 'am-9.4', reset: true }, was = { ...C().shift['am-9.4'] };
  no('日期未单独调整，无需恢复', 'dm', 'shift.edit', p);
  go('dm', 'shift.edit', { shiftId: 'am-9.4' }, { release: C().cal.add(was.release, 2), testDays: 4, note: '配合大促', reason: '推迟' });
  const now = { ...C().shift['am-9.4'] };
  ok(now.release !== was.release);
  CB.store.setMe('dm');
  const f = CB.act.form('shift.edit', p);
  eq([f.vals.release, f.vals.testDays, f.vals.seal], [was.release, 3, null]);
  has(f.now.join('｜'), `按火车规则 ${S().date(was.seal)}封版，${S().date(was.release)}发布`);
  const pv = said(preview('dm', 'shift.edit', p, { reason: '不推迟了' }));
  has(pv, `封版 ${S().date(now.seal)} → ${S().date(was.seal)}`);
  has(pv, `发布 ${S().date(now.release)} → ${S().date(was.release)}`);
  no('请填写调整日期的原因', 'dm', 'shift.edit', p);
  no('仅 Android 主线的管理人', 'dma', 'shift.edit', p);
  has(go('dm', 'shift.edit', p, { reason: '不推迟了' }).title, '已恢复按规则计算');
  eq([K('am-9.4').over, K('am-9.4').note, C().shift['am-9.4'].release], [{}, '配合大促', was.release]);
});
t('N-13 火车改名：简称跟着重算，只改别的不动；和别的火车撞了就用全名；任务名后面自动带的火车也跟着新名字', () => {
  fresh();
  const name = '车机多端消息火车', short = (id: Id) => S().shift(id, 'short');
  go('dm', 'train.edit', { trainId: 'a8' }, { testDays: 3 });
  eq([st().trains.a8.short, short('a8-8.10')], ['8.x 线', '8.x 线 · 8.10']);
  // 几列各测各的，任务名是“内容 部件（给 B）”
  const test = list(st().tasks).find(k => k.serves.length === 1 && st().targets[k.serves[0]].trainId === 'ta')!;
  test.phase = '测试';
  test.componentId = 'c-cle';
  test.name = `${st().contents[st().targets[test.serves[0]].contentId].name} CloudE（给 A）`;
  has(S().task(test.id), '（火车 A）');
  go('dma', 'train.edit', { trainId: 'ta' }, { name });
  eq([st().trains.ta.short, short('ta-3')], [name, `${name} · 3 月班`]);
  has(S().task(test.id), `测试（${name}）`);
  go('dma', 'train.edit', { trainId: 'ta' }, { name: '火车 甲' });
  eq(short('ta-3'), '甲 · 3 月班');
  // “甲”已经有人用了
  go('dma', 'train.edit', { trainId: 'tb' }, { name: '甲主线' });
  eq([short('ta-3'), short('tb-3')], ['甲 · 3 月班', '甲主线 · 3 月班']);
  go('dm', 'train.add', {}, { name: '甲维护线', firstOn: D(4, 30), count: 1 });
  eq(list(st().trains).at(-1)!.short, '甲维护线');
  // 首个班次号和编辑班次一样，最多 20 个字
  no('20', 'dm', 'train.add', {}, { name: '乙', firstOn: D(4, 30), count: 1, firstNo: '1'.repeat(21) });
  go('dm', 'train.add', {}, { name: '乙', firstOn: D(4, 30), count: 1, firstNo: '1'.repeat(20) });
});
