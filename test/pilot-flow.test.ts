// 2.1.0 从头走到尾的两条链：四个组分工、一组退回再安排；两端先后封版、发布，各看各的。
import {
  C, CB, D, G, T, aboard, eq, fresh, go, list, newest, ok, st, t
} from './support/plan-check.ts';
import type { Id } from '../src/plan/types.ts';

const todo = (me: Id, id: Id) => CB.home(me, 'all').todo.filter(i => JSON.stringify([i.id, i.acts]).includes(id));
const reply = (me: Id, id: Id, on: string) => go(me, 'work.reply', { taskIds: [id] }, v => ({ items: v.items.map(i => ({ ...i, readyOn: on, assign: null })) }));

t('P08 一条需求分给四个组：云侧只占一次；一组退回只重办这一项；接单不等于排了人；开工后换人，进度和记录都在', () => {
  fresh();
  go('pm1', 'demand.create', {}, { name: '消息多端同步', kind: '需求', seId: 'se1', contents: [{ name: '多端同步', targets: [{ trainId: 'ta', shiftId: 'ta-3' }, { trainId: 'tb', shiftId: 'tb-3' }] }] });
  const d = newest('demands', () => true).id, [a, b] = C().targetsOfDemand(d).map(x => x.id), contentId = G(a).contentId;
  const row = (phase: '开发' | '测试', componentId: Id, groupId: Id, name: string, targetIds: Id[], pd: number) => ({ contentId, phase, componentId, groupId, name, targetIds, pd });
  go('se1', 'work.split', { demandId: d }, {
    rows: [
      row('开发', 'c-ifa', 'gcl', 'iOS 同步', [a], 2), row('开发', 'c-afc', 'gcl', '安卓同步', [b], 2), row('开发', 'c-cle', 'gin', '云侧同步', [a, b], 3),
      row('测试', 'c-ifa', 'gta', 'iOS 验证', [a], 1), row('测试', 'c-afc', 'gtb', '安卓验证', [b], 1)
    ]
  });
  const of = (name: string) => list(st().tasks).find(k => k.demandId === d && k.name === name && k.state !== '已取消')!, cloud = of('云侧同步').id;
  eq([list(st().tasks).filter(k => k.demandId === d).length, new Set(list(st().tasks).filter(k => k.demandId === d).map(k => k.groupId)).size], [5, 4]);
  eq(T(cloud).serves, [a, b], '两端用同一份，只有一条任务');
  for (const lead of ['dla', 'dlc', 'tl', 'tlb']) ok(CB.home(lead, 'all').todo.some(i => i.id.startsWith('reply:') && i.title.includes('消息多端同步')), `${lead} 首页有接单`);

  for (const [me, name] of [['dla', 'iOS 同步'], ['dla', '安卓同步'], ['tl', 'iOS 验证'], ['tlb', '安卓验证']] as const) reply(me, of(name).id, D(3, 12));
  const was = JSON.stringify(list(st().tasks).filter(k => k.demandId === d && k.id !== cloud));
  go('dlc', 'work.reply', { taskIds: [cloud] }, v => ({ items: v.items.map(i => ({ ...i, how: '退回' as const, reason: '应由云服务组负责' })) }));
  eq(todo('se1', d).length, 1, '指定的 SE 首页有且只有一条');
  go('se1', 'work.split', { demandId: d }, v => ({ rows: v.rows.map(r => (r.id === cloud ? { ...r, groupId: 'gsv' } : r)) }));
  eq(JSON.stringify(list(st().tasks).filter(k => k.demandId === d && k.id !== cloud)), was, '别的组答复过的不重来');
  eq(list(st().tasks).filter(k => k.demandId === d && k.name === '云侧同步' && k.state !== '已取消').map(k => k.groupId), ['gsv']);

  // 接了单还没排人：组长有一条分配，开发还看不到
  const now = of('云侧同步').id;
  reply('dlb', now, D(3, 10));
  eq([T(now).people, T(now).state], [[], '等分配']);
  ok(todo('dlb', now).length + todo('dlb', d).length > 0, '组长还要分配人员');
  go('dlb', 'task.assign', { taskId: now }, { people: ['dev4'], ownerId: 'dev4', pd: 3, ratio: 50, reason: '先接上' });
  ok(todo('dev4', now).some(i => i.acts.some(x => x.type === 'task.start')), '开发自己的首页能开工');
  go('dev4', 'task.start', { taskId: now });
  CB.store.advanceTo(C().cal.next(st().today));
  const on = T(now).startedOn;
  go('dlb', 'task.swap', { taskId: now, fromId: 'dev4', toId: 'dev5' }, { reason: '另有安排' });
  eq([T(now).startedOn, T(now).state, T(now).people], [on, '进行中', ['dev5']]);
  ok(T(now).segs.some(k => k.people.includes('dev4')), '原来那位做过的留着');
});

t('P09 两端先后封版、发布：各班各自登记；Android 已发布时 iOS 仍是已上车，发布后各有各的记录', () => {
  fresh();
  const [a, b] = ['T62', 'T63'], word = (i: Id) => CB.sayer(C()).step(i).word, sh = (i: Id) => C().shift[i];
  CB.store.advanceTo(sh('am-9.3').seal);
  go('dm', 'shift.board', { shiftId: 'am-9.3' }, v => ({ ...aboard(a)(v), reason: '代码已核实' }));
  eq([G(a).board?.shiftId, G(b).board], ['am-9.3', null]);
  CB.store.advanceTo(sh('im-9.1').seal);
  eq(G(b).board, null, '到了封版日没登记，不会自己变成上车');
  go('dm', 'shift.board', { shiftId: 'im-9.1' }, v => ({ ...aboard(b)(v), reason: '代码已核实' }));
  CB.store.advanceTo(sh('am-9.3').release);
  go('dm', 'shift.release', { shiftId: 'am-9.3' });
  eq([G(a).released?.shiftId, G(b).released, word(a), word(b)], ['am-9.3', null, '已发布', '已上车，待发布']);
  CB.store.advanceTo(sh('im-9.1').release);
  go('dm', 'shift.release', { shiftId: 'im-9.1' });
  eq([G(a).released!.shiftId, G(b).released!.shiftId, G(a).released!.on < G(b).released!.on], ['am-9.3', 'im-9.1', true]);
});
