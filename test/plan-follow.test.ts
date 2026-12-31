// 执行里跟着别的走的几件事：配合测试跟着测试、实际人天、不赶哪一班的开发；还有通知合成一条、回执里的先后
import { C, CB, D, F, T, act, eq, fc, fresh, go, has, list, no, ok, st, t } from './support/plan-check.ts';
import type { Id } from '../src/plan/types.ts';

// iOS 多端同步的测试 K106，配合它的是 K112（开发丙）。开发都做完，3 月 8 日开始测
const ready = (span?: number) => {
  fresh();
  if (span) go('dla', 'task.assign', { taskId: 'K112' }, { span });
  for (const [who, taskId] of [['dev1', 'K102'], ['dev4', 'K104'], ['dev3', 'K105']] as const) go(who, 'task.finish', { taskId });
  CB.store.advanceTo(D(3, 8));
  go('t3', 'task.start', { taskId: 'K106' });
};
/** 开发 3 那天配合测试占了几份 */
const on = (day: string) => C().pday('dev3', day).items.filter(i => i.taskId === 'K112');
const segs = (id: Id) => T(id).segs.map(g => [g.from, g.to]), to = (day: string) => CB.store.advanceTo(day);

t('V-02 H-61 测试开始，配合测试跟着是进行中，占着配合的人；退回返修就停，复测再接着', () => {
  ready();
  eq([T('K112').state, T('K112').startedOn], ['进行中', D(3, 8)]);
  eq(on(D(3, 8)).map(i => i.ratio), [T('K112').ratio], '占着配合的人');
  to(D(3, 9));
  go('t3', 'test.reject', { taskId: 'K106' }, { reason: '断网以后丢消息', fixIds: ['K105'] });
  eq([T('K112').state, segs('K112')], ['等开始', [[D(3, 8), D(3, 9)]]]);
  const fix = list(st().tasks).find(k => k.fixOf === 'K106' || (k.phase === '返修' && k.demandId === 'D1'))!;
  go('dla', 'fix.confirm', { taskId: fix.id }, { reason: '赶复测' });
  eq(on(D(3, 9)).length, 1, '做过的那两天照实记，不重复算');
});

t('V-14 只配合前几天：到那天为止，以后几天不占人；测试通过以后，完成日也是那一天', () => {
  ready(2);
  eq([D(3, 8), D(3, 9), D(3, 10)].map(d => on(d).length), [1, 1, 0]);
  to(D(3, 11));
  go('t3', 'test.pass', { taskId: 'K106' });
  eq([T('K112').state, T('K112').doneOn, segs('K112')], ['已完成', D(3, 9), [[D(3, 8), D(3, 9)]]]);
});

t('V-14 H-01 实际人天：完成、测试通过时能填，不填也行；配合测试做完以后补', () => {
  ready();
  no('任务完成后才能填写', 'dev3', 'task.actual', { taskId: 'K112' });
  to(D(3, 9));
  go('t3', 'test.pass', { taskId: 'K106' }, { actualPd: 2.5 });
  eq([T('K106').actualPd, T('K105').actualPd], [2.5, undefined]);
  CB.store.setMe('dev3');
  const f = CB.act.form('task.actual', { taskId: 'K112' }), days = 2 * T('K112').ratio / 100;
  eq(f.vals.actualPd, days, '先照每天投入算好');
  no('实际工作量', 'dev3', 'task.actual', { taskId: 'K112' }, { actualPd: null });
  no('进度由负责人开发 3 更新', 'dev1', 'task.actual', { taskId: 'K112' }, { actualPd: 1 });
  go('dev3', 'task.actual', { taskId: 'K112' }, { actualPd: 0.3 });
  eq(T('K112').actualPd, 0.3);
});

t('测试已经在测了才分配配合的人：分完就算开始；测试取消，跟着停', () => {
  ready();
  st().tasks.K112.after = ['K106', 'K103'];                 // 再跟一条还没测的
  go('t1', 'task.start', { taskId: 'K103' });
  go('tl', 'task.cancel', { taskId: 'K106' }, { reason: '不单独测了' });
  eq(T('K112').state, '进行中', '还有一条在测');
  go('t1', 'test.pass', { taskId: 'K103' });
  eq([T('K112').state, segs('K112')], ['已完成', [[D(3, 8), D(3, 8)]]]);
});

t('V-12 发布以后才做的配置：不关联交付目标，存得进，不影响预计班次，测试也不等它', () => {
  fresh();
  const was = fc('T4'), row = (o: object) => (v: { rows: object[] }) => ({
    rows: [...v.rows!, F().row('D1', '开发', 'gin', 2, { name: '推送配置', targetIds: [], ...o })]
  });
  no('请选择交付目标', 'se1', 'work.split', { demandId: 'D1' }, row({}));
  go('se1', 'work.split', { demandId: 'D1' }, row({ free: true }));
  const k = list(st().tasks).find(q => q.name === '推送配置')!;
  eq([k.serves, fc('T4'), T('K106').after.includes(k.id)], [[], was, false]);
  go('dlc', 'work.reply', { taskIds: [k.id] }, v => ({ items: v.items.map(i => ({ ...i, pd: 2, assign: null })), onlyReply: true }));
  go('dlc', 'task.assign', { taskId: k.id }, { count: 1, startOn: D(5, 17) });
  eq([C().task[k.id].start, fc('T4')], [D(5, 17), was]);
  CB.store.setMe('se1');
  eq(CB.act.form('work.split', { demandId: 'D1' }).vals.rows!.find(r => r.id === k.id)!.free, true, '再打开还是勾着的');
});

t('H-49 按人数的组超出，告诉组长；点过去就是超出的那几天', () => {
  fresh();
  const n = st().notices.length;
  go('dm', 'other.add', {}, {
    name: '机房搬迁', groupId: 'gin', personId: null, count: 5, ratio: 100, from: D(3, 8), to: D(3, 10), reason: '机房到期'
  });
  const q = st().notices.slice(n).find(k => k.to === 'dlc')!;
  has(q.lines!.join('；'), '接入组：3 月 8～10 日');
  eq(q.link, { page: 'team', params: { group: 'gin', from: D(3, 8) } });
});

t('A-19 没有角色的人被拦：写 0 级，不留空括号', () => {
  fresh();
  st().people.dev5.roles = [];
  const r = act('dev5', 'demand.create', {}, { name: '试一条', kind: '需求' });
  has(r.errors[0].text, '当前身份为 0 级');
  ok(!/（\s*）/.test(r.errors[0].text));
});

t('H-43 更新剩余：写上次是谁、哪天、记了多少', () => {
  fresh();
  go('dev3', 'task.left', { taskId: 'K105' }, { left: 6, reason: '接口多两个' });
  to(D(3, 5));
  CB.store.setMe('dev3');
  has(CB.act.form('task.left', { taskId: 'K105' }).now.join('；'), '上次更新：开发 3，3 月 4 日，剩余 6 人天');
});
