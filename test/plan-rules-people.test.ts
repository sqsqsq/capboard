// 人、组、请假、需求外工作、工作日历、分配。名字开头是它守的 1.2.0 用例编号
import { now } from '../src/plan/ctx.ts';
import { C, CB, D, J, S, act, eq, fresh, go, has, list, no, noBadText, ok, st, t } from './support/plan-check.ts';
import { preview, said } from './support/plan-rules.ts';
import type { FormFor, Payload } from '../src/plan/ops.ts';
import type { Id, Role } from '../src/plan/types.ts';

const P = (id: Id) => st().people[id];
/** 统一账号模式：管理员由配置给 */
const accounts = (f: () => void) => {
  const c = now();
  c.rules = { admins: ['V900'], approveFromLevel: 4 };
  try {
    f();
  } finally {
    delete c.rules;
  }
};

t('H-19 E-28 工号：能填、不能重复，选人模式 3 级能改', () => {
  fresh();
  go('dla', 'person.add', {}, { name: '新人甲', empNo: 'V101', groupId: 'gcl' });
  eq(P(list(st().people).at(-1)!.id).empNo, 'V101');
  no('该工号已属于新人甲', 'dla', 'person.add', {}, { name: '新人乙', empNo: 'V101' });
  no('名单中已有同名人员', 'dla', 'person.add', {}, { name: '开发 1' });
  go('dla', 'person.edit', { personId: 'dev1' }, { empNo: 'V001' });
  eq(P('dev1').empNo, 'V001');
  go('dla', 'person.edit', { personId: 'dev1' }, { empNo: '' });
  ok(!('empNo' in P('dev1')));
  no('工号无效', 'dla', 'person.edit', { personId: 'dev1' }, { empNo: 'V 1' });
});
t('A-18 统一账号：改工号要 5 级，说清会不会变成管理员', () => accounts(() => {
  fresh();
  no('需 5 级权限', 'dma', 'person.edit', { personId: 'dev3', empNo: 'V333' }, { empNo: 'V333' });
  eq(act('dma', 'person.edit', { personId: 'dev3' }, { empNo: 'V333' }).ok, false);
  has(said(preview('adm', 'person.edit', { personId: 'dev3' }, { empNo: 'V900' })), '将成为管理员（5 级）');
  ok(!said(preview('adm', 'person.edit', { personId: 'dev3' }, { empNo: 'V333' })).includes('将成为管理员'));
  go('adm', 'person.edit', { personId: 'dev3' }, { empNo: 'V900' });
  has(said(preview('adm', 'person.edit', { personId: 'dev3' }, { empNo: 'V333' })), '不再是服务配置中的管理员');
  go('dla', 'person.add', {}, { name: '新人丙', empNo: 'V902' });
}));
t('A-19 H-26 改角色要 5 级；不认识的角色拦住；统一账号下不能在网页里给或去掉管理员', () => {
  fresh();
  eq(act('dma', 'person.edit', { personId: 'dev3' }, { roles: [] }).ok, false);
  go('adm', 'person.edit', { personId: 'dev3' }, { roles: [] });
  eq(P('dev3').roles, []);
  no('存在无法识别的角色', 'adm', 'person.edit', { personId: 'dev5' }, { roles: ['排期员'] });
  accounts(() => {
    no('管理员由服务配置指定', 'adm', 'person.edit', { personId: 'dla' }, { roles: ['开发组长', '管理员'] });
    no('管理员由服务配置指定', 'adm', 'person.edit', { personId: 'adm' }, { roles: ['开发'] });
  });
  has(said(preview('adm', 'person.edit', { personId: 'dev1' }, { roles: ['开发', '开发组长'] })), '权限等级：2 级 →');
});
t('E-27 H-03 至少留一名 5 级，和一名 4 级及以上', () => {
  fresh();
  no('请至少保留 1 名管理员（5 级）', 'adm', 'person.edit', { personId: 'adm' }, { roles: ['开发经理'] });
  no('请至少保留 1 名管理员（5 级）', 'adm', 'person.edit', { personId: 'adm' }, { active: false });
  go('adm', 'person.edit', { personId: 'dla' }, { roles: ['开发组长', '管理员'] });
  go('adm', 'person.edit', { personId: 'adm' }, { roles: ['开发经理'] });
});
t('P-01 P-04 H-40 到岗日、最后在职日：能提前填，调组写清哪天起算哪个组', () => {
  fresh();
  no('最后在职日不能早于到岗日', 'dlb', 'person.edit', { personId: 'dev5' }, { joinOn: D(3, 20), leaveOn: D(3, 10) });
  no('涉及今日以前，请填写原因', 'dlb', 'person.edit', { personId: 'dev5' }, { joinOn: D(3, 1) });
  no('由云服务组的组长办理（开发组长乙）', 'dla', 'person.edit', { personId: 'dev5' }, { groupId: 'gcl' });
  ok(!preview('dlb', 'person.edit', { personId: 'dev5' }, { groupId: 'gcl' }).ok, '跨组的长期调整要开发经理');
  const pv = preview('dm', 'person.edit', { personId: 'dev5' }, { groupId: 'gcl', joinOn: D(3, 8) });
  has(said(pv), '今日起不再计入云服务组');
  has(said(pv), '3 月 8 日起计入客户端组，在此之前不计入任何组');
  has(said(pv), '项未完成任务');
  go('dm', 'person.edit', { personId: 'dev5' }, { groupId: 'gcl', joinOn: D(3, 8), leaveOn: D(6, 30) });
  eq([P('dev5').groupId, P('dev5').joinOn, P('dev5').leaveOn], ['gcl', D(3, 8), D(6, 30)]);
  go('dm', 'person.edit', { personId: 'dev5' }, { joinOn: null, leaveOn: null });
  ok(!('joinOn' in P('dev5')) && !('leaveOn' in P('dev5')));
});
t('H-22 明确不分组：记得下来，分到组就去掉', () => {
  fresh();
  go('dla', 'person.edit', { personId: 'dev1' }, { groupId: null, apart: true });
  eq([P('dev1').groupId, P('dev1').apart], [null, true]);
  no('不能同时设为不分组', 'dla', 'person.edit', { personId: 'dev1' }, { groupId: 'gcl', apart: true });
  go('dlb', 'person.edit', { personId: 'dev1' }, { groupId: 'gsv', apart: false });
  ok(!('apart' in P('dev1')));
});
t('H-39 H-42 改人员：只改今天起，说清还有几项任务、哪列火车没人管', () => {
  fresh();
  has(said(preview('dlb', 'person.edit', { personId: 'dev5' }, { max: 80 })), '今日以前的人力记录不变');
  has(said(preview('adm', 'person.edit', { personId: 'dma' }, { roles: ['开发'] })), '火车 A 将没有管理人');
  eq(preview('dlb', 'person.edit', { personId: 'dev5' }, {}).title, '内容未变化');
});
t('组：同名、类别、正组长查过才存；建组归开发经理，正副组长不限等级、不能是同一人', () => {
  fresh();
  no('新建组由开发经理或管理员办理', 'dla', 'group.edit', {}, { name: '新组', leadId: 'dev1' });
  no('已有同名的组', 'dm', 'group.edit', {}, { name: '客户端组', leadId: 'dev1' });
  no('选项无效，请重新选择', 'dm', 'group.edit' as string, {}, { name: '新组', kind: '产品', leadId: 'dev1' });
  no('请选择正组长', 'dm', 'group.edit', {}, { name: '新组' });
  no('不能更改类别', 'dm', 'group.edit', { groupId: 'gcl' }, { kind: '测试' });
  ok(preview('dm', 'group.edit', { groupId: 'gcl' }, { deputyIds: ['dla'] }).errors.length, '同一个人不能又正又副');
  const g = list(st().groups).length;
  go('dm', 'group.edit', {}, { name: '新组', leadId: 'dev1', members: [{ personId: 'dev1', ratio: 0, from: null }] });
  eq([list(st().groups).length - g, list(st().groups).find(x => x.name === '新组')!.leadId], [1, 'dev1']);
  no('所选内容已不存在', 'dm', 'group.edit', { groupId: 'g0' });
});

t('P-02 P-03 H-29 L4 请假：没开始的随便改，开始了的只能改结束日，撤销算到昨天', () => {
  fresh();
  go('dla', 'leave.edit', { personId: 'dev8', leaveId: 'lv1' }, { from: D(3, 17), to: D(3, 18) });
  eq([P('dev8').leaves[0].from, P('dev8').leaves[0].to], [D(3, 17), D(3, 18)]);
  eq(C().cap('dev8', D(3, 17)), 0);
  eq(C().cap('dev8', D(3, 19)), 100);
  go('dla', 'leave.remove', { personId: 'dev8', leaveId: 'lv1' });
  eq(P('dev8').leaves, []);
  no('请填写原因', 'dla', 'leave.add', { personId: 'dev8' }, { from: D(3, 1), to: D(3, 9) });
  go('dla', 'leave.add', { personId: 'dev8' }, { from: D(3, 1), to: D(3, 9), reason: '补登记' });
  const l = P('dev8').leaves[0];
  no('只能调整结束日期', 'dla', 'leave.edit', { personId: 'dev8', leaveId: l.id }, { from: D(3, 2) });
  no('结束日期最早为昨日（3 月 3 日）', 'dla', 'leave.edit', { personId: 'dev8', leaveId: l.id }, { to: D(3, 2) });
  no('内容未变化', 'dla', 'leave.edit', { personId: 'dev8', leaveId: l.id });
  go('dla', 'leave.edit', { personId: 'dev8', leaveId: l.id }, { to: D(3, 12) });
  go('dla', 'leave.remove', { personId: 'dev8', leaveId: l.id });
  eq([P('dev8').leaves[0].from, P('dev8').leaves[0].to], [D(3, 1), D(3, 3)]);
  eq(C().cap('dev8', D(3, 2)), 0);
  no('该请假已结束', 'dla', 'leave.remove', { personId: 'dev8', leaveId: l.id });
  no('由客户端组的组长办理（开发组长甲）', 'dev8', 'leave.add', { personId: 'dev8' });
});
t('H-41 请假：任务顺延，说清是哪几项；老写法“借调”只扣原来的组，提醒改用安排借调；原因不进通知和变更记录', () => {
  fresh();
  const p = { personId: 'dev4' },
    set = { from: D(3, 8), to: D(3, 19), why: '借调到客户端组' },
    pv = preview('dlb', 'leave.add', p, set),
    cap = C().gcap('gcl', D(3, 9));
  has(said(pv), '借调请改用“安排借调”登记，调入的组才会增加人力');
  has(said(pv), '2 项任务会顺延');
  const n = st().logs.length, m = st().notices.length;
  go('dlb', 'leave.add', p, set);
  eq(C().gcap('gcl', D(3, 9)), cap);
  ok(!J([st().logs.slice(n), st().notices.slice(m)]).includes('借调'), '请假原因漏出去了');
});

t('U-04 机动人力：只挂组、本组组长或开发经理登记和动用，占组的额度；动用就是改小或提前结束', () => {
  fresh();
  const set = { name: '线上应急', groupId: 'gcl', count: 2, ratio: 100, from: D(3, 8), to: D(4, 9), reason: '春季大促' },
    used = () => C().gday('gcl', D(3, 10)).used,
    was = used();
  no('每天投入须在', 'tl', 'other.edit', { otherId: 'O1' }, { ratio: null, name: '改名' });
  no('由客户端组的组长办理（开发组长甲）', 'tl', 'other.add', { kind: '预留' }, set);
  no('只能按组登记', 'dma', 'other.add', { kind: '预留' }, { ...set, personId: 'dev1' });
  const id = go('dma', 'other.add', { kind: '预留' }, set) && list(st().others).pop()!.id;
  eq([st().others[id].kind, used() - was], ['预留', 200]);
  no('由客户端组的组长办理（开发组长甲）', 'tl', 'other.edit', { otherId: id }, { count: 1 });
  has(go('dma', 'other.edit', { otherId: id }, { count: 1 }).title, '已动用机动人力');
  eq(used() - was, 100);
  go('dma', 'other.remove', { otherId: id });
  ok(!st().others[id]);
});
t('P-05 U-03 U-05 需求外工作：能改结束日和每天投入；开始了的不能改开始日，删除算到昨天', () => {
  fresh();
  go('tl', 'other.edit', { otherId: 'O1' }, { to: D(4, 9), ratio: 50 });
  eq([st().others.O1.to, st().others.O1.ratio], [D(4, 9), 50]);
  no('不能调整人数', 'tl', 'other.edit', { otherId: 'O1' }, { count: 2 });
  no('没有工作日', 'tl', 'other.edit', { otherId: 'O1' }, { from: D(3, 20), to: D(3, 21) });
  CB.store.advanceTo(D(3, 24));
  no('不能调整开始日期', 'tl', 'other.edit', { otherId: 'O1' }, { from: D(3, 23) });
  has(go('tl', 'other.remove', { otherId: 'O1' }).title, '已提前结束需求外工作');
  eq(st().others.O1.to, D(3, 23));
  no('已结束', 'tl', 'other.edit', { otherId: 'O1' });
});

t('工作日历：能取消以前的调整；改回原样就不留一条；只能动今天以后、日历范围内的', () => {
  fresh();
  go('dma', 'calendar.set', { date: D(3, 9) }, { work: false, name: '团建' });
  eq(C().cal.isWork(D(3, 9)), false);
  go('dma', 'calendar.unset', { date: D(3, 9) });
  eq([C().cal.isWork(D(3, 9)), J(st().calendar.edits)], [true, '{}']);
  go('dma', 'calendar.set', { date: D(3, 9) }, { work: false });
  go('dma', 'calendar.set', { date: D(3, 9) }, { work: true });
  eq(J(st().calendar.edits), '{}');
  no('没有调整记录', 'dma', 'calendar.unset', { date: D(3, 9) });
  no('只能调整今日以后', 'dma', 'calendar.set', { date: D(3, 3) }, { work: false });
  no('工作日历到', 'dma', 'calendar.set', { date: '2028-02-01' }, { work: false });
  has(said(preview('dma', 'calendar.set', { date: D(3, 25) }, { work: false })), '发布日为 3 月 25 日，调整后不是工作日');
});

t('E-25 E-26 录入已经在做的老工作：分配时一次填实际开始日和剩余人天', () => {
  fresh();
  const p = { taskId: 'K1302' }, set = { people: ['dev11'], ownerId: 'dev11', ratio: 100, startOn: null, startedOn: D(2, 22), left: 2 };
  no('请填写今日起剩余工作量', 'dlb', 'task.assign', p, { ...set, left: null });
  no('不能晚于今日', 'dlb', 'task.assign', p, { ...set, startedOn: D(3, 8) });
  go('dlb', 'task.assign', p, set);
  const k = st().tasks.K1302;
  eq([k.state, k.startedOn, k.left, k.leftFrom, k.segs[0].from], ['进行中', D(2, 22), 2, D(3, 4), D(2, 22)]);
  eq(C().task.K1302.end, D(3, 5));
  go('dev11', 'task.finish', { taskId: 'K1302' });
});
t('K-10 K-02 分配的预览写出晚 1 天、多 1 人、少 1 人各到哪天', () => {
  fresh();
  const one = preview('dlb', 'task.assign', { taskId: 'K1302' }, {
    people: ['dev11'],
    ownerId: 'dev11',
    ratio: 100,
    startOn: D(3, 8),
    pd: 6
  });
  eq(one.rows![0].end, D(3, 15));
  eq(one.tries, '晚 1 天开始：3 月 16 日；多 1 人：3 月 10 日');
  eq(
    preview('dlb', 'task.assign', { taskId: 'K1302' }, {
      people: ['dev10', 'dev11'],
      ownerId: 'dev11',
      ratio: 100,
      startOn: D(3, 8),
      pd: 6
    }).tries, '晚 1 天开始：3 月 11 日；多 1 人：3 月 12 日起组内才有可用人员；少 1 人：3 月 15 日', '组里没有整天空着的第三个人，不能照有人算'
  );
  fresh();
  for (const p of list(st().people)) if (p.groupId === 'gsv' && !['dev10', 'dev11', 'dlb'].includes(p.id)) p.active = false;
  has(
    preview('dlb', 'task.assign', { taskId: 'K1302' }, {
      people: ['dev10', 'dev11'],
      ownerId: 'dev11',
      ratio: 100,
      startOn: D(3, 8),
      pd: 6
    }).tries, '多 1 人：组内暂无可用人员'
  );
});
t('V-14 配合测试只配合前几个工作日：分配时填几天，清空就是全程；别的任务不能填', () => {
  fresh();
  const id = list(st().tasks).find(k => k.phase === '配合测试' && ['等分配', '等开始'].includes(k.state) && C().task[k.id].days.length > 1)!.id,
    days = () => C().task[id].days.length,
    all = days();
  CB.store.setMe('adm');
  const vals = CB.act.form('task.assign', { taskId: id }).vals;
  eq([vals.span, 'startedOn' in vals], [null, false]);
  const v = { ...vals, reason: '甲' };
  go('adm', 'task.assign', { taskId: id }, { ...v, span: 1 });
  eq([st().tasks[id].span, days()], [1, 1]);
  no('1～60 的整数', 'adm', 'task.assign', { taskId: id }, { ...v, span: 1.5 });
  go('adm', 'task.assign', { taskId: id }, { ...v, span: null });
  eq(['span' in st().tasks[id], days()], [false, all]);
  no('仅配合测试任务', 'dlb', 'task.assign', { taskId: 'K1302' }, {
    people: ['dev11'],
    ownerId: 'dev11',
    ratio: 100,
    startOn: D(3, 8),
    pd: 6,
    span: 2
  });
});
t('A-19 统一账号：服务配置里的管理员不能在网页停用或定离组日，不然登录就没有权限了', () => accounts(() => {
  fresh();
  st().people.adm.empNo = 'V900';
  const text = '请先在服务配置中移除';
  no(text, 'dla', 'person.edit', { personId: 'adm' }, { active: false });
  no(text, 'dla', 'person.edit', { personId: 'adm' }, { leaveOn: D(6, 30) });
  go('dla', 'person.edit', { personId: 'adm' }, { max: 50 });
  go('dla', 'person.edit', { personId: 'dev3' }, { active: false });
}));
t('A-15 分任务：同一条任务提交两次、按人数的组填外面的人更新进度、拆给停用的人，都拦住', () => {
  fresh();
  const it = C().s.tasks.K1601,
    one = { taskId: 'K1601', groupId: 'gcl', people: ['dev8'], count: 1, ratio: 100, pd: it.pd, ownerId: 'dev8' };
  no('重复选择', 'dla', 'task.assignMany', { taskIds: ['K1601'] }, { items: [one, one] });
  st().tasks.K1401.state = '等开始';
  no('的成员', 'dlc', 'task.assign', { taskId: 'K1401' }, { ownerId: 'pm1' });
  st().people.dev6.active = false;
  no('的成员', 'dla', 'task.split', { taskId: 'K105' }, v => ({ rows: v.rows.map((r, i) => ({ ...r, personId: ['dev1', 'dev6'][i] })) }));
});
t('H-79 V-29 只换负责人：按人数的组也能换，不能换成外面的人；没变化、没分配的说清', () => {
  fresh();
  no('须从已选人员中选择', 'dla', 'task.owner', { taskId: 'K1001' }, { ownerId: 'dev1' });
  no('与当前负责人相同', 'dla', 'task.owner', { taskId: 'K1001' }, { ownerId: 'dev2' });
  no('尚未分配', 'dla', 'task.owner', { taskId: 'K1101' }, { ownerId: 'dev1' });
  no('由客户端组的组长办理（开发组长甲）', 'dev8', 'task.owner', { taskId: 'K1001' }, { ownerId: 'dev8' });
  st().people.dev13.groupId = 'gin';
  no('的成员', 'dlc', 'task.owner', { taskId: 'K1401' }, { ownerId: 'dev1' });
  const was = JSON.stringify(C().task.K1401);
  go('dlc', 'task.owner', { taskId: 'K1401' }, { ownerId: 'dev13' });
  eq([st().tasks.K1401.ownerId, st().tasks.K1401.people, JSON.stringify(C().task.K1401)], ['dev13', [], was]);
});
t('H-79 还没分组的人分到组：本人收到“你已分到…”；换组的说清现在在哪个组、投入多少，确定不分组的不发', () => {
  fresh();
  st().people.dev1.groupId = null;
  const got = (f: () => void) => {
    const n = st().notices.length;
    f();
    return st().notices.slice(n).filter(x => x.to === 'dev1').map(x => x.text);
  },
    set = (more: Partial<Payload<'person.edit'>>) => () => go('adm', 'person.edit', { personId: 'dev1' }, more);
  eq(got(set({ apart: true })), []);
  eq(got(set({ groupId: 'gsv', apart: false, roles: ['测试'] })), ['你已分到云服务组']);
  eq(got(set({ groupId: 'gcl' })), ['你的所属组已调整：客户端组 100%']);
});
t('V-26 调整投入、换人时顺手改剩余：负数、0、超大、不是数的都不收，没开始的不能改', () => {
  fresh();
  const was = st().tasks.K105.left, one = { taskId: 'K105' };
  for (const left of [-3, 0, 99999, '5'])
    for (const [type, p, set] of [
      ['task.ratio', one, { ratio: 50 }],
      ['task.swap', { ...one, fromId: 'dev3' }, { toId: 'dev6' }]
    ] as const) {
      CB.store.setMe('dla');
      const pv = CB.act.preview(type as string, { ...CB.act.form(type as string, p).vals, ...set, left, reason: '甲' });
      ok(pv.errors.some(e => e.field === 'left') || pv.ok === false, `${type} ${left}`);
    }
  eq(st().tasks.K105.left, was);
  no('尚未开始', 'dla', 'task.ratio', { taskId: 'K1601' }, { ratio: 50, left: 3 });
  go('dla', 'task.ratio', one, { ratio: 50, left: 6, reason: '甲' });
  eq(st().tasks.K105.left, 6);
});
type Vals = FormFor<'work.split'>['vals'];
/** 给 K902 那条开发加一条还没分配的配合测试 */
const addHelp = (v: Vals): Partial<Payload<'work.split'>> => ({
  rows: [
    ...v.rows,
    {
      on: true,
      contentId: st().contents[st().targets[st().tasks.K902.serves[0]].contentId].id,
      phase: '配合测试',
      name: '登录安全',
      groupId: 'gcl',
      componentId: st().tasks.K902.componentId,
      targetIds: st().tasks.K902.serves,
      after: ['K903']
    }
  ]
});
const helpOf = (id: Id) => list(st().tasks).filter(k => k.phase === '配合测试' && k.supportFor === id),
  assignForm = (id: Id) => {
    CB.store.setMe('adm');
    return CB.act.form('task.assign', { taskId: id });
  };
t('V-14 分配开发时可一起定下配合测试：默认不勾也不建；勾上就同样的人跟测试全程，比例默认和开发一样，都能改', () => {
  fresh();
  const f = assignForm('K902'), why = { reason: '甲' };
  eq([f.vals.support, f.opts.support!.ratio, f.opts.support!.tests.map(k => k.taskId)], [null, 50, ['K903']]);
  go('adm', 'task.assign', { taskId: 'K902' }, why);
  eq(helpOf('K902').length, 0);
  const pv = preview('adm', 'task.assign', { taskId: 'K902' }, { ...why, support: {} }), test = C().task.K903;
  has(said(pv), `登录安全配合测试：${S().person('dev6')}，每天投入 50%，${S().range(test.start, test.end)}`);
  eq([pv.support!.start, pv.support!.end, pv.rows!.length], [test.start, test.end, 1]);
  eq(helpOf('K902').length, 0);
  go('adm', 'task.assign', { taskId: 'K902' }, { ...why, support: {} });
  const [k] = helpOf('K902');
  eq([k.people, k.ratio, k.after, k.state, 'span' in k, [...C().task[k.id].days], C().task.K903.end], [
    ['dev6'],
    50,
    ['K903'],
    '等开始', false,
    [...test.days],
    test.end
  ]);
  eq('support' in assignForm('K902').opts, false);
  no('本组已有配合测试任务', 'adm', 'task.assign', { taskId: 'K902' }, { ...why, support: {} });
  fresh();
  go('adm', 'task.assign', { taskId: 'K902' }, { ...why, support: { ratio: 30, span: 1 } });
  eq([helpOf('K902')[0].ratio, helpOf('K902')[0].span, C().task[helpOf('K902')[0].id].days.length], [30, 1, 1]);
});
t('V-14 配合测试填错拦住；后面没有测试的、批量分配的不出这一行', () => {
  fresh();
  const was = JSON.stringify(st().tasks);
  for (const [text, support] of [
    ['选项无效', '是'],
    ['选项无效', [1]],
    ['1～60 的整数', { span: 0 }],
    ['', { ratio: 'x' }],
    ['', { ratio: 900 }]
  ] as const) no(text, 'adm', 'task.assign' as string, { taskId: 'K902' }, { reason: '甲', support });
  eq('support' in assignForm('K1302').opts, false);
  no('没有待完成的测试', 'adm', 'task.assign', { taskId: 'K1302' }, { reason: '甲', support: {} });
  eq(JSON.stringify(st().tasks), was);
  eq('support' in assignForm('K112').opts, false);
  CB.store.setMe('adm');
  ok(!JSON.stringify(CB.act.form('task.assignMany', { taskIds: ['K304'] })).includes('测试期间继续配合'));
});
t('V-14 没分配的配合测试：默认选做这条开发的人，不按空闲选，可以改', () => {
  fresh();
  go('adm', 'work.split', { demandId: 'D9' }, addHelp);
  const k = list(st().tasks).find(k => k.phase === '配合测试' && k.after.includes('K903'))!, f = assignForm(k.id);
  eq([k.state, f.vals.people, f.vals.ownerId, f.opts.byText], ['等分配', ['dev6'], 'dev6', '默认由完成此开发任务的人员配合']);
  CB.store.setMe('adm');
  eq(CB.act.form('task.assignMany', { taskIds: [k.id] }).vals.items[0].people, ['dev6']);
  go('adm', 'task.assign', { taskId: k.id }, { people: ['dev1'], ownerId: 'dev1', reason: '甲' });
  eq(st().tasks[k.id].people, ['dev1']);
});
t('K-10 分配的预览写出最晚哪天开始；正好卡在截止日的写时间无余量，赶不上的不写；只看不存', () => {
  fresh();
  const was = JSON.stringify(st()),
    end = C().task.K902.end!,
    line = (set: Partial<Payload<'task.assign'>>) => said(preview('adm', 'task.assign', { taskId: 'K902' }, { reason: '甲', ...set }));
  has(line({}), '最晚 3 月 8 日开始，才能赶上');
  ok(!line({}).includes('时间无余量'));
  ok(end < D(3, 11));
  has(line({ pd: 3 }), '时间无余量，最晚 3 月 4 日开始');
  ok(!line({ pd: 5 }).includes('最晚'));
  eq(JSON.stringify(st()), was);
});
t('G12 H-05 组从按人数改成按名单、改人数：保存以前写清产能从多少变多少，按人数排的任务照旧，改回去就恢复', () => {
  fresh();
  const g = list(st().groups).find(g => g.mode === '人数' && list(st().tasks).some(k => k.groupId === g.id && k.count > 0))!,
    day = D(3, 8),
    cap = () => C().gcap(g.id, day),
    old = cap(),
    used = C().gday(g.id, day).used,
    tasks = JSON.stringify(list(st().tasks).filter(k => k.groupId === g.id));
  const members = C().members(g.id).reduce((n, p) => n + C().cap(p.id, day), 0);
  has(said(preview('adm', 'group.edit', { groupId: g.id }, { mode: '名单' })), `每天产能 ${old / 100} 人 → ${members / 100} 人`);
  eq(cap(), old);
  ok(used >= 100);
  has(said(preview('adm', 'group.edit', { groupId: g.id }, { headcount: used / 100 - 0.5 })), '约缺 0.5 人');
  go('adm', 'group.edit', { groupId: g.id }, { mode: '名单' });
  eq([cap(), C().gday(g.id, day).used, JSON.stringify(list(st().tasks).filter(k => k.groupId === g.id))], [members, used, tasks]);
  has(st().logs.at(-1)!.text, '每天产能');
  go('adm', 'group.edit', { groupId: g.id }, { mode: '人数', headcount: old / 100 });
  eq(cap(), old);
  ok(!said(preview('adm', 'group.edit', { groupId: g.id }, { name: '新名字' })).includes('每天产能'));
});
noBadText();
t('H-06 开发任务换了组：还没分配的配合测试跟着换到同一个组，回执写一句；已经分配的不动，只提醒', () => {
  const swap = (v: Vals) => ({ rows: v.rows.map(r => (r.id === 'K902' ? { ...r, groupId: 'gsv' } : r)), reason: '改由服务组做' });
  const help = () => list(st().tasks).find(k => k.phase === '配合测试' && k.after.includes('K903'))!;
  // 开发组还没接单的，分工时才能换组
  const open = () => { fresh(); Object.assign(st().tasks.K902, { state: '等分配', reply: null, people: [], count: 0, ownerId: null, startOn: null, plan: null }); };
  open();
  go('adm', 'work.split', { demandId: 'D9' }, addHelp);
  const n = st().notices.length, r = go('adm', 'work.split', { demandId: 'D9' }, swap);
  eq([st().tasks.K902.groupId, help().groupId, help().state], ['gsv', 'gsv', '等分配']);
  has(JSON.stringify(r), `随开发任务改由${S().group('gsv')}负责`);
  ok(st().notices.slice(n).some(x => x.to === 'dlb' && /登录安全/.test(x.text)), '新的组长知道');
  open();
  go('adm', 'work.split', { demandId: 'D9' }, addHelp);
  go('adm', 'task.assign', { taskId: help().id }, { reason: '甲' });
  const who = help().people.slice(), q = go('adm', 'work.split', { demandId: 'D9' }, swap);
  eq([st().tasks.K902.groupId, help().groupId, help().people], ['gsv', 'gcl', who]);
  has(JSON.stringify(q), '请确认是否需要调整');
});
t('H-39 改组长的角色：组长不看等级，改完还是组长，不催着换', () => {
  fresh();
  ok(!said(preview('adm', 'person.edit', { personId: 'dla' }, { roles: ['开发'] })).includes('更换组长'));
  go('adm', 'person.edit', { personId: 'dla' }, { roles: ['开发'] });
  eq([st().groups.gcl.leadId, CB.act.can('task.assign', { taskId: 'K109' }).ok], ['dla', true]);
});
t('U-03 需求外工作可按总人天登记：平摊到每天，改起止日总数不变，直接改人数就不再按总数算；只限挂在组上的', () => {
  fresh();
  const set = { name: '安全整改', groupId: 'gcl', from: D(3, 8), to: D(3, 19), pd: 24, reason: '必须做' },
    last = () => list(st().others).at(-1)!,
    O = (id: Id) => st().others[id];
  no('不能按总工作量登记', 'dma', 'other.add', {}, { ...set, personId: 'dev1' });
  no('请填写总工作量', 'dma', 'other.add', {}, { ...set, pd: 0 });
  no('平均每天超过 99 人', 'dma', 'other.add', {}, { ...set, pd: 5000 });
  has(JSON.stringify(go('dma', 'other.add', {}, set)), '共 24 人天，约每天 2.4 人');
  const id = last().id;
  eq([O(id).pd, O(id).count, O(id).ratio], [24, 3, 80]);
  go('dma', 'other.edit', { otherId: id }, { to: D(3, 12), reason: '必须做' });
  eq([O(id).pd, O(id).count, O(id).ratio], [24, 5, 96]);
  go('dma', 'other.edit', { otherId: id }, { pd: 10, reason: '必须做' });
  eq([O(id).pd, O(id).count, O(id).ratio], [10, 2, 100]);
  no('请填写总工作量', 'dma', 'other.edit', { otherId: id }, { pd: 0 });
  no('内容未变化', 'dma', 'other.edit', { otherId: id });
  go('dma', 'other.edit', { otherId: id }, { count: 1 });
  eq(['pd' in O(id), O(id).count, O(id).ratio], [false, 1, 100]);
  no('不能按总工作量登记', 'dma', 'other.edit', { otherId: 'O1' }, { pd: 5 });
  go('dma', 'other.edit', { otherId: id }, { pd: 10, reason: '必须做' });
  CB.store.advanceTo(D(3, 15));
  go('adm', 'past.fix', { kind: 'other', id }, { fields: { to: D(3, 10) }, reason: '登记有误' });
  eq([O(id).pd, O(id).count, O(id).ratio, O(id).to], [10, 4, 83, D(3, 10)]);
});
