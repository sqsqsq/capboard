// 每种写操作办一遍要的样例：操作 → [起点（或者先准备、再返回起点）, 在预填上改什么]。加了新操作，在这里加一行。
import type { OpName, Payload } from '../../src/plan/ops.ts';
import type { Form } from '../../src/plan/types.ts';
import { CB, D, F, G, go, newest, ok, st, type Change } from './plan-check.ts';

// 分一条给客户端组，等它接单
export const split1 = () => {
  const { link } = go('se1', 'work.split', { demandId: 'D11', targetIds: ['T113'] }, {
    rows: [{ contentId: G('T113').contentId, phase: '开发', groupId: 'gcl', name: '8.x 多语言', targetIds: ['T113'], pd: 3 }]
  });
  ok(link);
  return newest('tasks', k => k.name === '8.x 多语言').id;
};
const LEND = { fromId: 'gcl', groupId: 'gsv', from: D(3, 8), to: D(3, 19), count: 1, ratio: 100, reason: '赶进度' };
const lent = () => {
  go('adm', 'loan.add', {}, LEND);
  return { loanId: Object.keys(st().loans!)[0] };
};
/** 客户端组的一项活转给云侧，约好 3 月 15 日。云侧要先关联这个部件 */
const linked = () => (go('adm', 'comp.edit', { componentId: 'c-and' }, { devGroups: ['gcl', 'gsv'] }), { taskIds: ['K102'] });
const handing = (yes = false) => {
  linked();
  go('adm', 'hand.add', { taskIds: ['K102'] }, { toId: 'gsv', day: D(3, 15) });
  const handId = Object.keys(st().hands!)[0];
  if (yes) go('adm', 'hand.reply', { handId });
  return { handId };
};
/** 分工时没选组的一条 */
export const loose1 = () => {
  ok(go('se1', 'work.split', { demandId: 'D11', targetIds: ['T113'] }, {
    rows: [{ contentId: G('T113').contentId, phase: '开发', groupId: null, name: '原来就在做', targetIds: ['T113'], pd: 3 }]
  }).link);
  return newest('tasks', k => k.name === '原来就在做').id;
};
/** 这次查到的、看板上还没有的，全勾上 */
export const newVers = (pullId: string): string[] => (
  CB.act.form('dir.refresh', { pullId }).opts.rows.filter(r => ['新的', '像', '补标识'].includes(r.state)).map(r => r.key)
);
/** 起点（或者先准备、再返回起点），和在预填上改什么（或者照预填算出改什么）。用的时候按名字取，参数已经在每一行上对过 */
type Sample = [start?: Form['vals'] | (() => Form['vals']), set?: object | ((vals: any) => object)];
/** 写的时候每一行按那种操作的参数查，一种都不能少 */
type Samples = { [K in OpName]: [start?: Payload<K> | (() => Payload<K>), set?: Change<K>] };
export const EACH = {
  'up.bind': [
    () => {
      go('se1', 'import.version', { shiftId: 'tc-3' });
      return { nos: ['SR-9014'] };
    },
    { demandId: 'D1' }
  ],
  'dir.refresh': [() => {
    const pullId = CB.pull.vers(['c-cle']).id;
    return { pullId, picks: newVers(pullId) };
  }],
  'comp.link': [() => {
    CB.store.state.components['c-afb'].srcId = null;
    const pull = CB.pull.comps('AndroidForB');
    return { componentId: 'c-afb', pullId: pull.id, key: CB.act.form('comp.link', { componentId: 'c-afb', pullId: pull.id }).opts.rows[0].key };
  }],
  'ver.off': [{ versionId: 'v-cle-1.0.199.399' }],
  'ver.add': [undefined, { rows: [{ componentId: 'c-cle', no: '1.0.777.100' }, { componentId: 'c-cle', no: '1.0.199.399' }] }],
  'ver.check': [() => ({ pullId: CB.pull.check(['v-cle-1.0.199.399']).id })],
  'ver.match': [() => {
    CB.store.state.versions['v-cle-1.0.199.399'].miss = { why: '改名', on: CB.store.state.today, by: null, list: [{ id: 'PV-9', no: '1.0.199.400' }] };
    return { versionId: 'v-cle-1.0.199.399' };
  }],
  'ver.unlink': [{ versionId: 'v-cle-1.0.199.399' }, { reason: '关联错了' }],
  'ver.fix': [{ versionId: 'v-cle-1.0.199.399' }, { no: '1.0.199.398', same: '只改写法', reason: '登记时写错' }],
  'ver.merge': [() => {
    CB.store.state.versions['v-cle-1.0.198.120'].srcId = null;
    return { versionId: 'v-cle-1.0.198.120', toId: 'v-cle-1.0.199.399' };
  }, { reason: '重复登记' }],
  'ver.remove': [() => {
    CB.store.state.versions.V77 = { id: 'V77', componentId: 'c-cle', no: '9.9.9.9', srcId: null, by: '手填' };
    return { versionId: 'V77' };
  }],
  'shift.vers': [{ trainId: 'tb', cells: [{ shiftId: 'tb-4', componentId: 'c-cle', no: '1.0.199.399' }] }],
  'work.split': [
    { demandId: 'D11', targetIds: ['T113'] },
    () => ({ rows: [{ contentId: G('T113').contentId, phase: '开发', groupId: 'gcl', name: '8.x 多语言', targetIds: ['T113'] }] })
  ],
  'work.hand': [() => ({ taskIds: [loose1()] }), v => ({ items: v.items.map(i => ({ ...i, groupId: 'gcl', how: '登记' as const })) })],
  'work.check': [
    () => {
      const taskIds = [loose1()];
      go('se1', 'work.hand', { taskIds, items: [{ taskId: taskIds[0], groupId: 'gcl', how: '登记' }] });
      return { taskIds };
    },
    v => ({ items: v.items.map(i => ({ ...i, how: '做完' as const })) })
  ],
  'work.reply': [() => ({ taskIds: [split1()] })],
  'work.ask': [() => ({ taskId: split1() })],
  'demand.create': [{}, { name: '新需求一条' }],
  'demand.edit': [{ demandId: 'D1' }, { desc: '改一下说明' }],
  'demand.bindRR': [{ demandId: 'D10', rrNo: 'RR-1103' }],
  'demand.askRR': [{ demandId: 'D10' }],
  'import.rr': [{ rrNo: 'RR-1125' }],
  'import.version': [{ shiftId: 'am-9.3', match: { 'RR-1103': 'D10' } }],
  'source.refresh': [{ scope: 'all' }],
  'diff.handle': [
    () => {
      CB.store.setSourceMode('parent');
      go('adm', 'source.refresh', { scope: 'all' });
      return { diffId: F().diff('SR-2207') };
    }
  ],
  'scope.set': [{ nos: ['SR-2232'], managed: true }],
  'content.add': [{ demandId: 'D1' }, { name: '消息置顶' }],
  'content.edit': [{ contentId: 'C2' }, { name: '多端同步和漫游' }],
  'target.expect': [{ targetId: 'T6' }, { shiftId: 'im-9.2' }],
  'target.withdraw': [{ targetId: 'T6' }, { reason: '先不做' }],
  'need.add': [{ downTargetIds: ['T12'] }, { upKind: 'sr', upId: 'SR-2240', downTargetIds: ['T12'] }],
  'need.refine': [{ needId: 'N4' }, { upId: 'SR-2241' }],
  'need.remove': [{ needId: 'N4' }, { reason: '不用了' }],
  'train.scope': [{ trainId: 'ta' }, { components: ['c-ifa', 'c-afb'], shiftIds: ['ta-4'] }],
  'comp.add': [{}, { name: 'TvForG', devGroups: ['gcl'], testGroups: ['gta'] }],
  'comp.edit': [{ componentId: 'c-cle' }, { devGroups: ['gsv'] }],
  'comp.ask': [{ componentId: 'c-cle' }, { groupId: 'gcl', reason: '云侧也要改' }],
  'train.add': [{}, { name: '手表端', firstNo: '1.0', firstOn: D(4, 20), managers: ['dm'] }],
  'train.edit': [{ trainId: 'im' }, { testPd: 12 }],
  'train.stop': [{ trainId: 'a8', toTrainId: 'am', toShiftId: 'am-9.4' }, { reason: '并到主线' }],
  'train.resume': [
    () => {
      go('dm', 'train.stop', { trainId: 'a8', toTrainId: 'am', toShiftId: 'am-9.4' }, { reason: '并' });
      return { trainId: 'a8' };
    }
  ],
  'train.archive': [
    () => {
      CB.store.loadScene('s9');
      for (const w of CB.data.walk.filter(k => k.n === 9).slice(0, 1)) CB.data.play(w);
      return { trainId: 'a8' };
    }
  ],
  'train.remove': [
    () => {
      go('dm', 'train.add', {}, { name: '建错了', firstNo: '1.0', firstOn: D(4, 20) });
      return { trainId: F().train('建错了') };
    }
  ],
  'target.migrate': [{ trainId: 'a8', toTrainId: 'am', toShiftId: 'am-9.4' }, { reason: '挪过去' }],
  'shift.add': [{ trainId: 'am' }],
  'shift.many': [{ trainId: 'am' }],
  'shift.patch': [{ trainId: 'im' }, { release: D(3, 23) }],
  'shift.edit': [{ shiftId: 'am-9.4' }, { release: D(4, 27), reason: '让开假期' }],
  'shift.remove': [{ shiftId: 'im-9.4' }],
  'version.map': [{ shiftId: 'am-9.5' }, { rows: [{ componentId: 'c-and', no: 'V9.5', lead: null }] }],
  'ver.settle': [{ shiftId: 'am-9.4', componentId: 'c-and' }, { no: '9.4.1', reason: '平台上的号改了' }],
  'plan.order': [{}, v => ({ order: v.order.slice().reverse() })],
  'shift.board': [
    () => {
      CB.store.advanceTo(D(3, 15));
      return { shiftId: 'am-9.3' };
    },
    v => ({ items: v.items.map((i, n) => Object.assign(i, n ? {} : { how: '不上' })), reason: '没合齐' })
  ],
  'target.restore': [
    () => {
      go('dm', 'target.withdraw', { targetId: 'T3' }, { reason: '先不做' });
      return { targetId: 'T3' };
    }
  ],
  'demand.owner': [
    () => {
      go('se1', 'import.rr', { rrNo: 'RR-1125' }, {});
      return { demandIds: [newest('demands', d => d.rr === 'RR-1125').id] };
    },
    v => ({ items: v.items.map(i => ({ ...i, byId: 'pm1' })) })
  ],
  'demand.se': [{ demandId: 'D1' }, { seId: 'se1' }],
  'plan.set': [{ items: [{ targetId: 'T111', shiftId: 'am-9.4' }] }],
  'target.merge': [{ targetIds: ['T72'] }],
  'shift.release': [
    () => {
      CB.store.advanceTo(D(3, 5));
      return { shiftId: 'a8-8.5.1' };
    }
  ],
  'task.assign': [{ taskId: 'K1302' }, { startOn: D(3, 15) }],
  'task.assignMany': [{}, { reason: '先定下来' }],
  'task.split': [{ taskId: 'K1001' }],
  'task.ratio': [{ taskId: 'K104' }, { ratio: 100, reason: '赶接口' }],
  'task.owner': [{ taskId: 'K1001' }, { ownerId: 'dev8' }],
  'task.swap': [{ taskId: 'K501', fromId: 'dev3' }, { toId: 'dev6' }],
  'task.crew': [{ taskId: 'K102' }, { people: ['dev1', 'dev2'], count: 2, ownerId: 'dev1', reason: '赶进度' }],
  'task.replan': [{ taskId: 'K104' }, { end: D(3, 12), reason: '按实际来' }],
  'task.cancel': [{ taskId: 'K1302' }, { reason: '不做了' }],
  'leave.add': [{ personId: 'dev1' }, { from: D(3, 8), to: D(3, 9), why: '年假', reason: '已经说过' }],
  'leave.remove': [{ personId: 'dev8', leaveId: 'lv1' }],
  'other.add': [{ personId: 'dev5' }, { name: '值班', ratio: 20, from: D(3, 8), to: D(3, 9) }],
  'other.remove': [{ otherId: 'O1' }],
  'full.set': [{ shiftId: 'am-9.4' }, { rows: [{ groupId: 'gtb', kind: '全量测试', pd: 6, people: [] }] }],
  'person.add': [{}, { name: '开发 20', groupId: 'gcl', roles: ['开发'] }],
  'person.edit': [{ personId: 'dev1' }, { max: 80, reason: '有别的事' }],
  'group.edit': [{ groupId: 'gcl' }, { name: '客户端一组' }],
  'group.member': [{ groupId: 'gsv' }, { personId: 'dev2', ratio: 0 }],
  'temp.set': [{}, { rows: [{ personId: 'dev1' }], groupId: 'gsv', from: D(3, 8), to: D(3, 19), ratio: 50, reason: '支援' }],
  'temp.end': [() => {
    go('adm', 'temp.set', {}, { rows: [{ personId: 'dev1' }], groupId: 'gsv', from: D(3, 8), to: D(3, 19), ratio: 50, reason: '支援' });
    return { personId: 'dev1', tempId: st().people.dev1.temps![0].id };
  }],
  'loan.add': [{}, LEND],
  'loan.name': [lent, { rows: [{ personId: 'dev1' }], reason: '落实' }],
  'loan.wish': [lent, { people: ['dev1'] }],
  'loan.edit': [lent, { to: D(3, 17), reason: '提前' }],
  'loan.end': [lent, { reason: '不需要了' }],
  'hand.add': [linked, { toId: 'gsv' }],
  'hand.reply': [handing],
  'hand.seat': [() => ({ ...handing(true), taskId: 'K102' }), { people: ['dev4'] }],
  'hand.edit': [handing, { day: D(3, 16) }],
  'hand.cancel': [handing],
  'hand.crew': [{ personId: 'dev1', groupId: 'gcl' }, { day: D(3, 15), rows: [{ taskId: 'K102', how: '待定' }] }],
  'leave.turn': [() => {
    go('adm', 'leave.add', { personId: 'dev1' }, { from: D(3, 8), to: D(3, 19), why: '借调到云侧', reason: '已协调' });
    return { personId: 'dev1', leaveId: st().people.dev1.leaves.at(-1)!.id };
  }, { how: '看板外工作', name: '云侧专项', ratio: 60 }],
  'group.remove': [() => {
    go('adm', 'group.edit', {}, { name: '建错的组', leadId: 'dev2' });
    return { groupId: newest('groups', g => g.name === '建错的组').id };
  }],
  'apply.approve': [{ applyId: 'ap1' }, { groupId: 'gcl' }],
  'apply.reject': [{ applyId: 'ap1' }, { reason: '找错人了' }],
  'calendar.set': [{}, { date: D(3, 13), work: true, name: '加班' }],
  'source.toggle': [{}, { on: false }],
  'task.start': [{ taskId: 'K902' }],
  'task.left': [{ taskId: 'K104' }, { left: 5 }],
  'task.finish': [{ taskId: 'K104' }],
  'task.actual': [{ taskId: 'K107' }, { actualPd: 3.5 }],
  'test.pass': [{ taskId: 'K604' }, { report: 'BG-400' }],
  'test.reject': [{ taskId: 'K604' }, v => ({ reason: '搜不到旧消息', fixIds: v.fixIds.length ? v.fixIds : ['K602'] })],
  'fix.confirm': [{ taskId: 'K803' }, { startOn: D(3, 5), reason: '挤一天' }],
  'fix.choose': [
    () => {
      go('adm', 'test.reject', { taskId: 'K604' }, { reason: '搜不到旧消息', fixIds: ['K601'] });
      return { taskId: newest('tasks', k => k.fixOf === 'K601').id };
    },
    v => ({ items: v.items.map(i => ({ ...i, how: '带修复' as const })) })
  ],
  // 加入和角色等级（act-join.ts）。前三种由服务端发起，工号是登录认出来的
  'apply.submit': [{ empNo: 'demo21', name: '开发 21', roles: ['开发'], groupId: 'gcl', approveFrom: 3 }],
  'apply.withdraw': [
    () => {
      go('adm', 'apply.submit', { empNo: 'demo22', name: '开发 22', roles: ['开发组长'], groupId: null, approveFrom: 3 });
      return { empNo: 'demo22' };
    }
  ],
  'apply.enroll': [{ empNo: 'demo23', name: '管理员乙' }],
  'apply.keep': [
    () => {
      go('adm', 'apply.submit', { empNo: 'demo24', name: '开发 24', roles: ['开发'], groupId: null, approveFrom: 3 });
      return { applyId: newest('applies', a => a.empNo === 'demo24').id };
    }
  ],
  'level.set': [{}, { levels: { 产品: 2 }, reason: '产品也要能改任务' }],
  // 1.2.0 要留的能力（act-base、act-past 和三个 act-*）
  'leave.edit': [{ personId: 'dev8', leaveId: 'lv1' }, { to: D(3, 22) }],
  'other.edit': [{ otherId: 'O1' }, { ratio: 30 }],
  'calendar.unset': [
    () => {
      go('adm', 'calendar.set', { date: D(3, 9) }, { work: false });
      return { date: D(3, 9) };
    }
  ],
  'train.confirm': [{ trainId: 'am', part: 'dates' }],
  'shift.off': [{ shiftId: 'am-9.6' }, { reason: '节前不发' }],
  'shift.report': [{ shiftId: 'am-9.2' }, { defects: 2, testPd: 9 }],
  'demand.back': [{ demandId: 'D18' }, { reason: '缺少验收标准' }],
  'demand.end': [{ demandId: 'D11', kind: '取消' }, { reason: '不做了' }],
  'demand.reopen': [
    () => {
      go('adm', 'demand.end', { demandId: 'D11', kind: '取消' }, { reason: '不做了' });
      return { demandId: 'D11' };
    },
    { reason: '还有后续' }
  ],
  'past.fix': [{ kind: 'task', id: 'K801' }, { fields: { startedOn: D(2, 23) }, reason: '登记有误' }],
  'past.plan': [() => { CB.store.keepPast(); return { personIds: ['dev1'], from: D(3, 1), to: D(3, 3) }; }, { what: '请假', reason: '漏登记' }],
  'past.real': [() => { CB.store.keepPast(); return { personIds: ['dev1'], from: D(3, 1), to: D(3, 3) }; }, { rows: [{ name: '支援演练', groupId: 'gcl', ratio: 20 }], reason: '漏登记' }]
} satisfies Samples as Record<string, Sample>;
