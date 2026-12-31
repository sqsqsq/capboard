// 办完以后告诉谁、说什么：回执的“接下来”、通知先后、改班次的影响。名字开头是它守的 1.2.0 用例编号
import { C, CB, D, S, eq, fresh, go, has, list, no, noBadText, ok, st, t } from './support/plan-check.ts';
import { preview } from './support/plan-rules.ts';
import type { Day, Id, Receipt } from '../src/plan/types.ts';

const says = (r: Receipt) => r.next.map(n => n.say), toldSince = (n: number) => st().notices.slice(n);
const T6 = { items: [{ targetId: 'T6', shiftId: 'im-9.2' }] };

t('H-45 自己排期、自己又是组长：回执和预览都先写“你需……分配人员”，不给自己发通知；别人来排写组长的名字', () => {
  fresh();
  st().trains.im.managers = ['dm', 'dla'];
  const mine = '你需为“消息撤回 · iOS 主线”的客户端组任务分配人员', other = '测试组长甲需为“消息撤回 · iOS 主线”的测试一组任务分配人员';
  eq(preview('dla', 'plan.set', T6, { reason: '排上' }).own, [mine]);
  const n = st().notices.length;
  eq(says(go('dla', 'plan.set', T6, { reason: '排上' })), [mine, other]);
  ok(!toldSince(n).some(m => m.to === 'dla'));
  fresh();
  eq(preview('dm', 'plan.set', T6, { reason: '排上' }).own, []);
  eq(says(go('dm', 'plan.set', T6, { reason: '排上' })), [mine.replace('你', '开发组长甲'), other]);
});
t('H-45 组长不到 3 级照样分人：通知、回执、首页都还是他；今天正副组长都不在岗，换成管这个组的人', () => {
  fresh();
  const seen = (as: Id) => CB.q.home(as, 'all').todo.filter(i => i.code === 'assign').map(i => i.id),
    free = ['K109', 'K1002', 'K1101'],
    who = () => free.map(i => S().hand(st().tasks[i]).who.join());
  eq(who(), ['dla', 'tl', 'dla']);
  eq(seen('dm'), []);
  const was = seen('dla');
  ok(was.length);
  go('adm', 'level.set', {}, { levels: { ...st().roleLevels, 开发组长: 2, 测试组长: 2 }, reason: '试' });
  eq([who(), seen('dla'), seen('dm')], [['dla', 'tl', 'dla'], was, []]);
  const n = st().notices.length, l = says(go('dm', 'plan.set', T6, { reason: '排上' }));
  eq(l, ['开发组长甲需为“消息撤回 · iOS 主线”的客户端组任务分配人员', '测试组长甲需为“消息撤回 · iOS 主线”的测试一组任务分配人员']);
  ok(['dla', 'tl'].every(i => toldSince(n).some(m => m.to === i)));
  for (const i of ['dla', 'tl']) st().people[i].leaves.push({ id: `lv-${i}`, from: st().today, to: st().today, why: '事假' });
  eq(who(), ['dm,dma,dmb,dmc', 'tm', 'dm,dma,dmb,dmc']);
  ok(was.every(i => seen('dm').includes(i)), seen('dm').join());
});
t('H-49 按人数的组超出，告诉组长缺几人；超出通知的链接带上那一天', () => {
  fresh();
  let n = st().notices.length;
  const set = { name: '值班', ratio: 100, from: D(3, 8), to: D(3, 12), reason: '必须做' };
  go('dma', 'other.add', {}, { ...set, groupId: 'gin', count: 3 });
  eq(toldSince(n).map(m => [m.to, m.text, m.link]), [
    ['dlc', '接入组：3 月 8～12 日每天投入 1 人 → 4 人，约缺 1 人', { page: 'team', params: { group: 'gin', from: D(3, 8) } }]
  ]);
  n = st().notices.length;
  go('dma', 'other.add', {}, { ...set, personId: 'dev1' });
  const m = toldSince(n).find(q => q.to === 'dla')!, link = m.link as { page: string; params: { id: Id; from: Day } };
  has(m.text, '超出上限');
  eq([link.page, link.params.id, link.params.from >= D(3, 8)], ['team/person', 'dev1', true]);
});
t('V-12 不关联交付目标的配置：预计班次不变，排在那几天照样占人；只有开发能这样填，测试仍要选', () => {
  fresh();
  CB.store.setMe('sel');
  const p = { demandId: 'D1' },
    f = CB.act.form('work.split', p),
    ends = () => C().targetsOfDemand('D1').map(g => C().target[g.id].forecast),
    was = ends();
  const row = {
    contentId: f.opts.contents[0].id,
    phase: '开发' as const,
    name: '发布后切换配置',
    groupId: 'gin',
    targetIds: [],
    free: true,
    pd: 4,
    on: true
  },
    rows = [...f.vals.rows, row];
  no('请选择交付目标', 'sel', 'work.split', p, { rows: [...f.vals.rows, { ...row, phase: '测试' as const, groupId: 'gta' }] });
  go('sel', 'work.split', p, { rows });
  const { id } = list(st().tasks).at(-1)!;
  go('dlc', 'work.reply', { taskIds: [id] });
  go('dlc', 'task.assign', { taskId: id }, { count: 1, startOn: D(4, 12) });
  eq([C().task[id].start, C().task[id].end, C().gday('gin', D(4, 13)).used, ends()], [D(4, 12), D(4, 15), 100, was]);
});
t('F-59 D-179 合成一条的通知：新的延期、超出排在前面，标题跟着它', () => {
  fresh();
  const n = st().notices.length;
  go('dm', 'shift.edit', { shiftId: 'am-9.3' }, { release: C().cal.add(C().shift['am-9.3'].release, -2), reason: '提前' });
  const both = toldSince(n).filter(
    ({ lines = [] }) => lines.length > 1 && lines.some(l => l.startsWith('预计班次变化')) && lines.some(l => l.startsWith('班次日期已调整'))
  );
  ok(both.length, '要有一人收到两种');
  for (const m of both) {
    ok(m.lines![0].startsWith('预计班次变化'), m.lines!.join('｜'));
    eq(m.text, m.lines![0]);
  }
});
t('D-99 F-13 几个按人数的组都变了：全列，缺人的在前；有人超出时也不漏', () => {
  fresh();
  const made = ['测试三组', '测试四组', '测试五组'].map((name, i) => {
    go('adm', 'group.edit', {}, { name, kind: '测试', mode: '人数', headcount: [9, 1, 9][i], leadId: 'tl' });
    return list(st().groups).at(-1)!.id;
  });
  const man = { groupId: 'gta', kind: '全量测试' as const, pd: 3, people: [{ id: 't1', ratio: 100 }] },
    rows = [man, ...made.map(groupId => ({ groupId, kind: '全量测试' as const, pd: 9, people: [] }))];
  const { changes } = go('tl', 'full.set', { shiftId: 'am-9.4' }, { rows, reason: '试' }),
    at = (name: string) => changes.findIndex(l => l.startsWith(`${name}：`) && l.includes('每天投入'));
  ok(['测试三组', '测试四组', '测试五组'].every(name => at(name) >= 0), changes.join('｜'));
  ok(at('测试四组') < at('测试三组') && at('测试四组') < at('测试五组'), changes.join('｜'));
  has(changes[at('测试四组')], '约缺 2 人');
});
t('V-18 R-03 改班次日期：班上有还算不出预计的，写明是哪条、缺什么，不混在“不变”里', () => {
  fresh();
  const f = preview('dma', 'shift.edit', { shiftId: 'ta-3' }, { release: C().cal.next(C().shift['ta-3'].release), reason: '推迟' });
  eq(f.impact!.line, '通知设置 · 火车 A 工作量待估，暂无法计算预计班次');
  go('dm', 'plan.set', { items: [{ targetId: 'T113', shiftId: 'a8-8.9' }] }, { reason: '排上' });
  eq(
    preview('dm', 'shift.edit', { shiftId: 'a8-8.9' }, { release: C().cal.next(C().shift['a8-8.9'].release), reason: '推迟' }).impact!.line,
    '多语言适配 · Android 8.x 维护线待分工，暂无法计算预计班次'
  );
  eq(
    preview('dm', 'shift.edit', { shiftId: 'am-9.4' }, { release: C().cal.next(C().shift['am-9.4'].release), reason: '推迟' }).impact!.line,
    '交付目标的预计班次不变，人力充足'
  );
});
t('V-14 H-45③ 给配合测试分人：预览、回执写随测试完成，不写可提测、不比提测截止日', () => {
  fresh();
  CB.store.setMe('sel');
  const p = { demandId: 'D1' },
    f = CB.act.form('work.split', p),
    row = {
      contentId: f.opts.contents.find(k => k.targets.some(g => g.id === 'T4'))!.id,
      phase: '配合测试' as const,
      name: '配合 iOS',
      groupId: 'gcl',
      targetIds: ['T4'],
      after: ['K106'],
      on: true
    };
  go('sel', 'work.split', p, { rows: [...f.vals.rows, row] });
  const taskId = list(st().tasks).at(-1)!.id,
    l = [
      ...preview('dla', 'task.assign', { taskId }, { reason: '人手紧' }).changes,
      ...go('dla', 'task.assign', { taskId }, { reason: '人手紧' }).changes
    ].join('｜');
  has(l, '配合 iOS 配合测试：');
  has(l, '3 月 29 日随测试完成');
  ok(!l.includes('提测'), l);
});
noBadText();
