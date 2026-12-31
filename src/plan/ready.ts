// 准备清单和“每级能做什么”。设置页、管理员的首页都用这一份。
// 清单从上往下就是新部署以后该办的次序；前面没办、眼下还谈不上的另放在 later，不写成已就绪。
import * as B from './base.ts';
import { ROLES, btn, byRole, levelOf, levels, mgrs, rolesFrom, type Btn } from './act.ts';
import { confirmYears, unconfirmed, type Part } from './act-base.ts';
import { settledIn, ungrouped } from './act-join.ts';
import { noMaps, noMapsText, runway } from './act-version.ts';
import { now } from './ctx.ts';
import { ANEW } from './link.ts';
import { sayer } from './say.ts';
import { linked } from './source.ts';
import type { Calc } from './calc.ts';
import type { Group, Level, Link, Person, Role, State, Train } from './types.ts';

/** 清单上的一项。ok 的写现状，没好的写缺什么；to 是去哪里看，act 是当场就能办的那个按钮 */
export interface ReadyItem {
  key: string;
  title: string;
  /** 不办会怎样 */
  why: string;
  /** 几级能办 */
  need: Level;
  ok: boolean;
  tone: 'ok' | 'warn' | 'idle';
  text: string;
  to: Link;
  /** to 那个按钮写什么；不写就是“查看详情” */
  toText?: string;
  act: Btn | null;
}
/** 眼下还谈不上的一项：前面哪件办了才轮到它 */
export interface LaterItem { key: string; title: string; text: string }
export interface Ready {
  /** 页头的一句结论，不含待审批的申请 */
  line: string;
  checklist: ReadyItem[];
  later: LaterItem[];
}
/** 一项现在怎样。later：还轮不到，写等什么。why：要比平时那句多说一点的 */
type Now =
  | { later: string }
  | { ok: true; text: string; to: Link; tone?: 'idle' }
  | { ok: false; text: string; to: Link; toText?: string; act?: Btn | null; why?: string; tone?: 'idle' };
interface Step { key: string; title: string; why: string; need: Level; optional?: true; look: () => Now }

const tab = (name: string): Link => ({ page: 'settings', params: { tab: name, ...(['people', 'comps'].includes(name) ? ANEW : {}) } });
const some = (names: readonly string[], n: number, unit: string): string => (
  names.length > n ? `${names.slice(0, n).join('、')}等 ${names.length} ${unit}` : names.join('、')
);
const gone = (p: Person, s: State): boolean => !p.active || (!!p.leaveOn && p.leaveOn < s.today);

/* ---------- 准备清单 ---------- */
const CONFIRM = '目前按火车规则计算，请核对全年安排后确认';
const MAKERS: readonly Role[] = ['开发', 'SE', '测试'];
/** 只做事、不带人的：不进组就没法给他派任务。 */
const maker = (p: Person): boolean => (
  p.roles.some((r) => MAKERS.includes(r)) && p.roles.every((r) => r === '产品' || MAKERS.includes(r))
);

/** 这一步的东西做到哪了。me 是看的人：好几列火车都缺的，先给他办得了的那一列。 */
function steps(c: Calc, me: Person | null, sourceLine: string): Step[] {
  const s = c.s, S = sayer(c), far = c.cal.add(c.today, 60);
  const act = (type: string, payload: object = {}): Btn => btn(c, me, type, payload);
  const mine = <T>(rows: readonly T[], of: (row: T) => Btn): Btn => rows.map(of).find((k) => k.ok) ?? of(rows[0]);
  const groups = B.list(s.groups), people = B.list(s.people).filter((p) => !gone(p, s)),
    trains = B.list(s.trains).filter((t) => t.status !== '归档'),
    running = trains.filter((t) => t.status === '运行');
  // 不发车的班次不收需求，也不用选版本
  const ahead = (t: Train) => c.shiftsOf(t.id).filter((k) => !k.released && !k.off);
  const days = c.cal.range(c.today, s.calendar.range.to > far ? s.calendar.range.to : far);
  const staffed = (g: Group): boolean => days.some((d) => c.gcap(g.id, d) > 0);

  const roster = (): Now => (people.some((p) => !p.roles.includes('管理员'))
    ? { ok: true, text: `名单中有 ${people.length} 人`, to: tab('people') }
    : { ok: false, text: people.length ? '名单中只有管理员' : '尚未添加人员', to: tab('files'), act: act('person.add') });

  const capacity = (): Now => {
    const to = tab('groups');
    if (!groups.length) return { ok: false, text: '尚未建组，任务无法分配', to, act: act('group.edit') };
    const kinds = ['开发', '测试'] as const, of = (kind: Group['kind']) => groups.filter((g) => g.kind === kind),
      none = kinds.filter((kind) => !of(kind).length),
      idle = kinds.filter((kind) => of(kind).length && !of(kind).some(staffed)).flatMap(of);
    if (!none.length && !idle.length)
      return { ok: true, text: `有可用人员的${kinds.map((kind) => `${kind}组 ${of(kind).filter(staffed).length} 个`).join('、')}`, to };
    const text = [none.length && `尚无${none.join('组、')}组`, idle.length && `${some(idle.map((g) => g.name), 2, '个组')}暂无可用人员`];
    return {
      ok: false,
      text: text.filter(Boolean).join('，'),
      to: none.length ? to : tab('people'),
      act: none.length ? act('group.edit')
        : idle[0].mode === '人数' ? act('group.edit', { groupId: idle[0].id })
        : act('person.add')
    };
  };

  const grouping = (): Now => {
    const loose = B.uniq([...people.filter((p) => maker(p) && !settledIn(p, s.today)), ...ungrouped(s).map((k) => k.person)]);
    if (!people.some(maker) && !loose.length) return { later: '添加开发、SE、测试人员后再分组' };
    if (!loose.length) return { ok: true, text: '开发、SE、测试均已分组', to: tab('people') };
    return {
      ok: false,
      text: `${some(loose.map((p) => p.name), 3, '人')}未分组，无法安排工作`,
      to: tab('people'),
      act: groups.length ? act('person.edit', { personId: loose[0].id }) : act('group.edit')
    };
  };

  const leads = (): Now => {
    const none = groups.filter((g) => !S.leadOf(g.id));
    if (!groups.length) return { later: '建组后再指定' };
    if (!none.length) return { ok: true, text: '各组均已指定组长', to: tab('groups') };
    const n = B.list(s.tasks).filter((t) => t.state === '等分配' && none.some((g) => g.id === t.groupId)).length;
    return {
      ok: false,
      text: `${some(none.map((g) => g.name), 2, '个组')}暂无组长${n ? `，${n} 项任务无人安排` : ''}`,
      to: tab('groups'),
      act: act('group.edit', { groupId: none[0].id })
    };
  };

  // 管理员之外要有人管班次、排期和发布。统一账号模式下没有工号的登不上
  const handover = (): Now => {
    const { rules } = now(), to = tab('people');
    const able = people.filter((p) => levelOf(p) >= 4 && !p.roles.includes('管理员') && !rules?.admins.includes(p.empNo ?? '')),
      ready = able.filter((p) => !rules || p.empNo);
    if (ready.length) return { ok: true, text: `${some(ready.map((p) => p.name), 3, '人')}可管理班次、排期和发布`, to };
    if (able.length)
      return { ok: false, text: `${able[0].name}未填写工号，无法登录`, to, act: act('person.edit', { personId: able[0].id }) };
    const asks = B.list(s.applies).find((a) => a.status === '待批' && a.pending.some((r) => r !== '管理员' && levels()[r] >= 4));
    if (asks)
      return {
        ok: false,
        text: `${asks.name}申请${asks.pending.join('、')}，尚未审批`,
        to: tab('roles'),
        act: act('apply.approve', { applyId: asks.id })
      };
    const roles = rolesFrom(4).filter((r) => r !== '管理员');
    return { ok: false, text: `暂无 4 级人员${roles.length ? `（${roles.join('、')}）` : ''}`, to, act: act('person.add') };
  };

  // 2.2 起管理范围单独设。没设过的日常照旧，影响大的两件办不了，列出来请管理员核对
  const reach = (): Now => {
    const all = people.filter((p) => p.roles.includes('开发经理')), none = all.filter((p) => p.scope === undefined), to = tab('people');
    if (!all.length) return { later: '添加开发经理后再指定' };
    if (!none.length) return { ok: true, text: '各开发经理均已指定管理的组', to };
    return {
      ok: false,
      text: `${some(none.map((p) => p.name), 3, '人')}尚未指定管理的组`,
      to,
      act: act('person.edit', { personId: none[0].id })
    };
  };

  const roles = (): Now => {
    const none = ROLES.filter((r) => !byRole(s, r).length);
    return none.length
      ? { ok: false, text: `${some(none, 3, '个角色')}暂无人员`, to: tab('people'), toText: '去名单加角色',
        why: '在名单中编辑对应人员即可授予。未指定时，对应环节无人处理' }
      : { ok: true, text: '十个角色均有人员', to: tab('roles') };
  };

  const rolling = (): Now => (running.length
    ? { ok: true, text: `${running.length} 列火车运行中`, to: { page: 'version', params: {} } }
    : { ok: false, text: trains.length ? '没有运行中的火车' : '尚未新建火车', to: { page: 'version', params: {} }, act: act('train.add') });

  const managers = (): Now => {
    const none = trains.filter((t) => !mgrs(s, [t.id]).length);
    if (!trains.length) return { later: '新建火车后再指定' };
    if (!none.length) return { ok: true, text: '各列火车均已指定管理人', to: { page: 'version', params: {} } };
    return {
      ok: false,
      text: `${some(none.map((t) => t.name), 2, '列火车')}暂无管理人`,
      to: { kind: 'train', id: none[0].id },
      act: act('train.edit', { trainId: none[0].id })
    };
  };

  const shifts = (): Now => {
    const to: Link = { page: 'version', params: {} };
    // 一班都没有的，一次建几班
    const add = (t: Train) => act(c.shiftsOf(t.id).length ? 'shift.add' : 'shift.many', { trainId: t.id }), all = running.map((t) => ({ t, ...runway(c, t.id) }));
    // 看的人办得了的排在前面，说的和按钮就是同一列
    const short = all.filter((k) => k.need > k.has).sort((a, b) => +add(b.t).ok - +add(a.t).ok);
    if (!running.length) return { later: '新建火车后再安排' };
    if (!short.length) return { ok: true, text: '各列火车均已安排 60 个工作日后的班次', to };
    const [{ t, has, need }] = short, none = short.length === 1 && !c.shiftsOf(t.id).length;
    return {
      ok: false,
      text: none ? `${t.name}尚无班次` : `${some(short.map((k) => k.t.name), 1, '列火车')}后续班次不足`,
      why: `${short.length > 1 ? t.name : ''}${has ? `还有 ${has} 班，` : ''}至少需 ${need} 班，才能排到 60 个工作日以后。数量不足时，新需求无法排期`,
      to,
      act: add(t)
    };
  };

  const parts = (): Now => {
    const n = B.list(s.components).length, to = tab('comps');
    return n ? { ok: true, text: `已登记 ${n} 个`, to } : { ok: false, text: '尚未登记部件', to, act: act('comp.add') };
  };
  const demand = (): Now => {
    const n = B.list(s.demands).length, to: Link = { page: 'demand', params: {} };
    if (n) return { ok: true, text: `已有 ${n} 条需求`, to };
    return running.length ? { ok: false, text: '尚未提交需求', to, act: act('demand.create') } : { later: '新建火车后再提交' };
  };

  const maps = (): Now => {
    const none = noMaps(c);
    if (!running.flatMap(ahead).length) return { later: '安排班次后再选择' };
    if (!B.list(s.components).length) return { later: '登记部件后再选择' };
    if (!none.length) return { ok: true, text: '近 60 个工作日内的班次均已选择部件版本', to: { page: 'version', params: {} } };
    return {
      ok: false,
      text: none.length === 1 ? `${S.shift(none[0].id)}未选择部件版本` : noMapsText(none.length),
      to: { kind: 'shift', id: none[0].id },
      act: mine(none, (k) => act('version.map', { shiftId: k.id }))
    };
  };

  // 只提最早还没确认的那一年；班次数也只数那一年的
  const yearly = (part: Part, name: string) => (): Now => {
    const years = B.uniq(running.flatMap((t) => confirmYears(c, t.id))).sort(), to: Link = { page: 'version', params: {} };
    if (!years.length) return { later: '安排班次后再确认' };
    const left = unconfirmed(c, S).filter((k) => k.part === part);
    if (!left.length) return { ok: true, text: `${years.join('、')} 年${name}均已确认`, to };
    const year = left.map((k) => k.year).sort()[0], those = left.filter((k) => k.year === year);
    const n = B.sum(those, (k) => c.shiftsOf(k.trainId).filter(
      (x) => x.kind === '常规' && c.shift[x.id].release.startsWith(`${year}-`)
    ).length);
    return {
      ok: false,
      text: `${year} 年${name}未确认：${some(those.map((k) => s.trains[k.trainId].name), 1, '列火车')}`,
      why: `共 ${n} 个班次，${CONFIRM}`,
      to: { kind: 'train', id: those[0].trainId },
      act: mine(those, (k) => act('train.confirm', { trainId: k.trainId, year, part }))
    };
  };

  const source = (): Now => {
    const { on, lost, ready, off } = linked(), to = tab('source');
    if (on) return { ok: true, text: `${s.refresh.fail ? `${S.date(s.refresh.fail.on)}连接失败。` : ''}${sourceLine}`, to };
    if (lost) return { ok: false, text: off, to };
    const plug = !s.sourceOn && ready ? act('source.toggle', { on: true }) : null;
    return { ok: false, tone: 'idle', text: '未接入时，可在看板中直接添加任务，或从文件引入', to, act: plug };
  };

  const holidays = (): Now => (s.calendar.holidays.length
    ? { ok: true, text: `已维护 ${s.calendar.range.to.slice(0, 4)} 年节假日和调休`, to: tab('calendar') }
    : { ok: false, text: '节假日待维护', to: tab('calendar') });

  return [
    { key: 'calendar', title: '工作日历', why: '未维护时，封版日和任务日期会计算错误', need: 4, look: holidays },
    {
      key: 'people', title: '人员名单', need: 3, look: roster,
      why: '可逐个添加，也可在“导入导出”中用 Excel 一次导入组、人员、部件和火车'
    },
    { key: 'capacity', title: '开发组和测试组', why: '没有可用人员时，任务无法分配，也无法判断能否按期完成', need: 3, look: capacity },
    { key: 'groups', title: '人员分组', why: '未分组的人员无法分配任务', need: 3, look: grouping },
    { key: 'leads', title: '各组组长', why: '未指定组长时，分给该组的任务无人安排', need: 3, look: leads },
    { key: 'handover', title: '日常管理人员', why: '没有 4 级人员时，班次、排期和发布只能由管理员代为处理', need: 5, look: handover },
    {
      key: 'reach', title: '开发经理的管理范围', need: 5, optional: true, look: reach,
      why: '未指定时，日常工作照常办理，但不能直接划转工作或更正全局历史'
    },
    { key: 'roles', title: '角色', why: '未指定时，对应环节无人处理', need: 5, look: roles },
    { key: 'comps', title: '部件清单', why: '未登记时，班次无法选择部件版本，分工也不能按部件带出负责组', need: 3, look: parts },
    { key: 'trains', title: '版本火车', why: '没有火车和班次，需求无法排期', need: 4, look: rolling },
    { key: 'managers', title: '火车管理人', why: '未指定时，该火车的排期、上车和发布无人负责', need: 5, look: managers },
    { key: 'shifts', title: '后续班次', why: '数量不足时，新需求无法排期', need: 4, look: shifts },
    { key: 'maps', title: '班次对应的部件版本', why: '未选择时仍可排期，但无法按版本从 DevOps 核对遗漏', need: 4, look: maps },
    { key: 'dates', title: '年度发布安排', why: CONFIRM, need: 4, look: yearly('dates', '发布安排') },
    { key: 'tests', title: '年度测试安排', why: CONFIRM, need: 3, look: yearly('tests', '测试安排') },
    // 提需求 1 级就能办；清单只给搭看板的人看，所以写 3
    { key: 'demand', title: '第一条需求', why: '产品和研发人员均可提交，也可从 Excel 导入', need: 3, look: demand },
    { key: 'source', title: '接入 DevOps（可选）', why: '未接入时，RR、SR、AR 须手动登记', need: 5, optional: true, look: source }
  ];
}

/** 准备清单。只给看的人够级办的几项；sourceLine 是来源现在的一句话。 */
export function ready(c: Calc, me: Person | null, sourceLine: string): Ready {
  const S = sayer(c), lv = levelOf(me), checklist: ReadyItem[] = [], later: LaterItem[] = [];
  let left = 0, others = 0;
  for (const { key, title, why, need, optional, look } of steps(c, me, sourceLine)) {
    const k = look(), can = lv >= need;
    if ('later' in k) {
      if (can) later.push({ key, title, text: k.later });
      continue;
    }
    if (!k.ok && !optional && can) left++;
    if (!k.ok && !optional && !can) others++;
    if (!can) continue;
    checklist.push({
      key, title, need,
      why: S.sp((!k.ok && k.why) || why),
      ok: k.ok,
      tone: k.tone ?? (k.ok ? 'ok' : 'warn'),
      text: S.sp(k.text),
      to: k.to,
      ...'toText' in k && k.toText ? { toText: k.toText } : {},
      act: k.ok ? null : k.act ?? null
    });
  }
  // 一个人都没有：没有“更高等级的人员”可找，先导入人员
  if (!Object.keys(c.s.people).length) return { line: '导入人员后才能配置', checklist, later };
  const line = [left && `${left} 项配置待完善`, others && `${left ? '另有 ' : ''}${others} 项配置由更高等级的人员处理`];
  return { line: S.sp(line.filter(Boolean).join('，')), checklist, later };
}

/* ---------- 每级能做什么 ---------- */
/** 说明里的一件事，和它在登记表里对应的操作。等级看参数的，带上参数 */
export interface Does {
  say: string;
  ops: readonly (string | readonly [type: string, payload: object])[];
  /** 等级不够，但归本人的能办 */
  own?: true;
  /** 看是不是这个组的正副组长，不看等级 */
  team?: true;
}
/** 高一级的包含低一级的，只写这一级多出来的。测试拿登记表 defs 逐项核对，改了等级要一起改。 */
export const DOES: Record<Level, readonly Does[]> = {
  0: [],
  1: [
    { say: '提需求', ops: ['demand.create'] },
    {
      say: '编辑、取消本人提出的需求',
      own: true,
      ops: [
        'demand.edit', 'demand.end', 'demand.owner', 'demand.bindRR', 'content.add', 'content.edit',
        'target.expect', 'target.withdraw', 'target.restore'
      ]
    },
    { say: '按 RR 引入', ops: ['import.rr'] },
    { say: '添加依赖', ops: ['need.add'] }
  ],
  2: [
    {
      say: '处理本人的任务',
      own: true,
      ops: ['task.start', 'task.left', 'task.finish', 'task.actual', 'test.pass', 'test.reject', 'fix.confirm']
    },
    { say: '维护交付内容', ops: ['content.add', 'content.edit', 'demand.owner'] },
    { say: '关联 RR', ops: ['demand.bindRR'] },
    { say: '按部件版本引入', ops: ['import.version', 'scope.set'] },
    { say: '刷新和核对 DevOps 数据', ops: ['source.refresh', 'diff.handle'] },
    { say: '明确、移除依赖', ops: ['need.refine', 'need.remove'] },
    { say: '研发分工（SE）', own: true, ops: ['work.split', 'work.hand', 'fix.choose', 'up.bind'] },
    { say: '退回指定由本人分工的需求', own: true, ops: ['demand.back'] },
    { say: '维护部件（SE）', own: true, ops: ['comp.add', 'comp.edit', 'comp.link', 'dir.refresh', 'ver.add', 'ver.check', 'ver.off', 'ver.remove', 'comp.ask'] },
    {
      say: '担任正副组长的，办理本组的接单、人员分配、换人、投入、请假、机动人力、成员、临时支援、借调和跨组转交（不限等级）',
      team: true,
      ops: ['task.assign', 'task.assignMany', 'work.check', 'task.ratio', 'task.swap', 'task.crew', 'task.owner', 'leave.add', ['other.add', { kind: '预留' }], 'group.member', 'temp.set', 'temp.end', 'loan.add', 'loan.name', 'loan.wish', 'loan.edit', 'loan.end', 'leave.turn', 'hand.add', 'hand.reply', 'hand.seat', 'hand.edit', 'hand.cancel', 'hand.crew']
    }
  ],
  3: [
    {
      say: '办理所带的组或管理范围内的人员分配、换人、投入和任务计划调整',
      ops: ['task.assign', 'task.assignMany', 'work.check', 'task.ratio', 'task.swap', 'task.crew', 'task.owner', 'task.split', 'task.replan', 'task.cancel']
    },
    { say: '登记请假和需求外工作', ops: ['leave.add', 'leave.edit', 'leave.remove', 'other.add', 'other.edit', 'other.remove'] },
    { say: '登记涉及所带的组或管理范围内的临时支援和组间借调', ops: ['temp.set', 'temp.end', 'loan.add', 'loan.name', 'loan.wish', 'loan.edit', 'loan.end', 'leave.turn'] },
    { say: '维护所带的组或管理范围内的人员和组', ops: ['person.add', 'person.edit', 'group.edit', 'group.member', 'apply.keep'] },
    { say: '退回需求', ops: ['demand.back'] },
    { say: '指定、改派负责分工的 SE（SE 组长、开发经理）', ops: ['demand.se'] },
    { say: '安排全量测试，确认年度测试安排', ops: ['full.set', ['train.confirm', { part: 'tests' }]] },
    { say: '接单由负责组的组长办理', own: true, ops: ['work.reply'] }
  ],
  4: [
    { say: '新建火车', ops: ['train.add'] },
    {
      say: '管理本人负责的火车，包括班次、排期、合入、上车和发布',
      ops: [
        'train.edit', 'train.scope', 'train.stop', 'train.resume', 'train.archive', 'train.remove', 'target.migrate',
        'shift.add', 'shift.many', 'shift.patch', 'shift.edit', 'shift.remove', 'shift.off', 'version.map', 'shift.vers', 'ver.settle',
        'plan.order', 'plan.set', 'target.merge', 'shift.board', 'shift.release', 'shift.report', 'work.ask'
      ]
    },
    { say: '更正、合并共用的部件版本，确认或解除 DevOps 关联', ops: ['ver.match', 'ver.unlink', 'ver.fix', 'ver.merge'] },
    { say: '确认年度发布安排', ops: [['train.confirm', { part: 'dates' }]] },
    {
      say: '编辑、取消和恢复各项需求',
      ops: ['demand.edit', 'demand.end', 'demand.reopen', 'demand.askRR', 'target.expect', 'target.withdraw', 'target.restore']
    },
    { say: '新建、删除组，更换正组长，调整跨组的长期安排（开发经理按管理范围）', ops: ['group.remove'] },
    { say: '更正历史记录：任务和请假的实际日期、历史安排、实际投入（限管理员指定过管理范围的开发经理）', ops: ['past.fix', 'past.plan', 'past.real'] },
    { say: '维护工作日历', ops: ['calendar.set', 'calendar.unset'] },
    { say: '从 Excel 导入', ops: [] }                             // 不是登记表里的操作，等级在服务端的导入接口上
  ],
  5: [
    { say: '管理角色和权限申请', ops: ['apply.approve', 'apply.reject', 'level.set', ['person.add', { roles: ['管理员'] }]] },
    { say: '代组长接单，代管理人处理各列火车', ops: ['work.reply'] },
    { say: '接入 DevOps', ops: ['source.toggle'] }
  ]
};

export interface LevelRow {
  level: Level;
  roles: Role[];
  can: string;
  /** 现在这一级有几人 */
  n: number;
  /** 前几个名字；没有人的写“暂无人员” */
  who: string;
}
/** 1～5 级各有哪些角色、能做什么、现在是谁。改了等级表，跟着变。 */
export function levelRows(c: Calc): LevelRow[] {
  const S = sayer(c), people = B.list(c.s.people).filter((p) => !gone(p, c.s));
  return ([1, 2, 3, 4, 5] as const).map((level) => {
    const names = people.filter((p) => levelOf(p) === level).map((p) => p.name);
    return {
      level,
      roles: ROLES.filter((r) => levels()[r] === level),
      can: DOES[level].map((k) => k.say).join('；'),
      n: names.length,
      who: S.sp(some(names, 3, '人')) || '暂无人员'
    };
  });
}
