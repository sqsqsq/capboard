// 基础数据：人和组、请假、需求外工作、工作日历、年度确认。
// 今天以前的日子看冻结的数，这里只管今天以后；过去录错了的，由 act-past.ts 更正。
import { byRole, levelOf, levels, mgrs, ROLES, V } from './act.ts';
import { shiftLines } from './act-version.ts';
import * as B from './base.ts';
import { isOpen, type Calc } from './calc.ts';
import { now } from './ctx.ts';
import { day, fill, flag, id as ref, list as many, map, must, num, or, orNull, text, word as oneOf } from './fields.ts';
import { def, type Args } from './registry.ts';
import type { Say } from './say.ts';
import type { Confirm, Day, FieldError, Group, Id, Json, Leave, Link, Other, Person, Role, Run, Shift, State, Task } from './types.ts';

type Maybe<T> = T | null | undefined;

export const err = (field: string | null, text: string): FieldError => ({ field, text });
export const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
export const number = (value: unknown, from: number, to: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= from && value <= to;
const accounts = () => now().rules;
const personLink = (id: Id): Link => ({ kind: 'person', id });
const leadOf = (s: State, groupId: Id | null | undefined): Id | null => (groupId && s.groups[groupId]?.leadId) || null;
const roleText = (roles: readonly string[]) => roles.join('、') || '无角色';
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k) => b.includes(k));
/** 起止日期：都要有效、不倒着、不超出工作日历。 */
export const spanErr = (c: Calc, S: Say, from: unknown, to: unknown): FieldError | null =>
  !B.isDate(from) || !B.isDate(to) || to < from ? err('to', '起止日期无效，请重新选择')
    : from < c.s.calendar.range.from || to > c.s.calendar.range.to ? err(
      'to',
      `请选择工作日历范围内的日期（${S.date(c.s.calendar.range.from)}～${S.date(c.s.calendar.range.to)}）`
    )
    : null;

/* ---------- 人 ---------- */
const PERSON = {
  name: text(),
  empNo: text(),
  roles: many(text(20)),
  groupId: ref('groups'),
  /** 明确不分组 */
  apart: flag,
  max: num(0, 100),
  active: flag,
  joinOn: day,
  leaveOn: day
};
type PersonArgs = Args<typeof PERSON>;
type OfPerson = { personId: Id };
const isRole = (r: string): r is Role => (ROLES as readonly string[]).includes(r);
const personOf = (c: Calc, p: OfPerson): Person => c.s.people[p.personId];
const openOf = (s: State, id: Id): Task[] => B.list(s.tasks).filter((t) => isOpen(t) && t.people.includes(id));
const rolesGiven = (p: PersonArgs): Role[] => (p.roles ?? []).filter(isRole);
const isAdmin = (empNo: string | undefined) => !!empNo && !!accounts()?.admins.includes(empNo);

function personErrs(c: Calc, p: PersonArgs, q: Person | null): (FieldError | null)[] {
  const { s } = c, has = (key: keyof PersonArgs) => p[key] !== undefined, others = B.list(s.people).filter((k) => k.id !== q?.id);
  const name = str(p.name), empNo = str(p.empNo), twin = empNo ? others.find((k) => k.empNo === empNo) : undefined;
  const groupId = has('groupId') ? p.groupId : q?.groupId ?? null,
    join = has('joinOn') ? p.joinOn : q?.joinOn,
    leave = has('leaveOn') ? p.leaveOn : q?.leaveOn;
  const roles = p.roles ?? null, was: Role[] = q?.roles ?? [];
  const after: Person = {
    ...q ?? { id: '', name, groupId: null, max: 100, leaves: [] },
    roles: roles ? rolesGiven(p) : was,
    active: p.active ?? q?.active ?? true,
    leaveOn: leave
  };
  // 有离组日的不算数，照 1.2.0
  const five = (k: Person) => levelOf(k) >= 5 && !k.leaveOn;
  return [
    !q || has('name') ? V.text(p.name, 'name', '请填写姓名', 40, q?.name) : null,
    name && name !== q?.name && others.some((k) => k.name === name) ? err('name', '名单中已有同名人员，请加以区分') : null,
    has('empNo') && p.empNo !== null && p.empNo !== q?.empNo && (typeof p.empNo !== 'string' || empNo.length > 40 || /\s/.test(empNo))
      ? err('empNo', '工号无效，请重新填写')
      : null,
    twin ? err('empNo', `该工号已属于${twin.name}`) : null,
    has('roles') && (!roles || !roles.every(isRole)) ? err('roles', '存在无法识别的角色，请重新选择') : null,
    roles && accounts() && roles.includes('管理员') !== was.includes('管理员') ? err('roles', '管理员由服务配置指定，不能在此调整') : null,
    p.apart === true && groupId ? err('apart', '已选择所属组，不能同时设为不分组') : null,
    has('max') && !number(p.max, 0, 100) ? err('max', '每天最多投入须在 0%～100% 之间') : null,
    has('active') && typeof p.active !== 'boolean' ? err('active', '请选择是否在名单中') : null,
    // 停用以后登录就没有权限了，服务配置还当这个人是管理员，谁都改不回来
    q && isAdmin(q.empNo) && ((q.active && p.active === false) || (!q.leaveOn && p.leaveOn))
      ? err(p.active === false ? 'active' : 'leaveOn', '该人员是服务配置中的管理员，请先在服务配置中移除')
      : null,
    has('joinOn') && p.joinOn !== null ? V.date(p.joinOn, 'joinOn', '进组日无效，请重新选择') : null,
    has('leaveOn') && p.leaveOn !== null ? V.date(p.leaveOn, 'leaveOn', '离组日无效，请重新选择') : null,
    join && leave && leave < join ? err('leaveOn', '离组日不能早于进组日') : null,
    // 只拦让最后一个 5 级没了的改动；本来就没有的，不拦别的修改
    q && !accounts() && five(q) && !five(after) && !others.some(five)
      ? err(has('active') && !p.active ? 'active' : 'roles', '请至少保留 1 名管理员（5 级）')
      : null,
    q && !accounts() && levelOf(q) >= 4 && levelOf(after) < 4 && !others.some((k) => levelOf(k) >= 4 && !k.leaveOn)
      ? err('roles', '请至少保留 1 名 4 级及以上人员')
      : null,
  ];
}
const pastDates = (c: Calc, p: PersonArgs, q: Person | null) =>
  (['joinOn', 'leaveOn'] as const).some((key) => {
    const was = q?.[key] ?? null, to = p[key] === undefined ? was : p[key];
    return was !== to && [was, to].some((day) => B.isDate(day) && day < c.today);
  })
    ? '进组日或离组日涉及今日以前，请填写原因'
    : '';
/** 从哪天起算进哪个组。 */
const stayText = (sy: Say, q: Person, today: Day) =>
  !q.groupId
    ? '未分组，不计入组的产能'
    : `所属组：${sy.group(q.groupId)}，每天最多投入 ${q.max}%${q.joinOn && q.joinOn > today ? `，${sy.date(q.joinOn)}起计入` : ''}${q.leaveOn ? `，计入至 ${sy.date(q.leaveOn)}` : ''}`;
const personOpts = (c: Calc) => ({
  roles: ROLES.map((r) => ({ id: r, name: r, level: levels()[r], fixed: !!accounts() && r === '管理员' })),
  groups: B.list(c.s.groups).map((g) => ({ id: g.id, name: g.name })),
});

export const personAdd = def('person.add', {
  in: PERSON,
  name: '添加人员',
  need: (c, p) => (rolesGiven(p).some((r) => levels()[r] >= 3) ? 5 : 3),
  form: c => ({
    vals: { name: '', empNo: '', groupId: null, roles: [], max: 100, joinOn: null, leaveOn: null },
    opts: personOpts(c),
    note: '3 级及以上角色须由管理员授予'
  }),
  check: (c, p) => ({ errors: [...personErrs(c, { ...p, name: p.name ?? '' }, null)], needReason: pastDates(c, p, null) }),
  run: x => {
    const p = x.p, id = x.id('p'), empNo = str(p.empNo);
    const q: Person = {
      id,
      name: str(p.name),
      ...empNo ? { empNo } : {},
      roles: B.uniq(rolesGiven(p)),
      groupId: p.groupId ?? null,
      max: p.max ?? 100,
      leaves: [],
      active: true,
      ...p.joinOn ? { joinOn: p.joinOn } : {},
      ...p.leaveOn ? { leaveOn: p.leaveOn } : {},
      ...p.apart === true ? { apart: true as const } : {},
    };
    x.s.people[id] = q;
    x.newId = id;
    x.title = `已添加人员：${q.name}`;
    x.link = personLink(id);
    x.line(stayText(x.S, q, x.today));
    if (isAdmin(empNo)) x.line('该工号在服务配置中为管理员，权限等级为 5 级');
    x.log('person', id, `添加人员：${q.name}`);
  },
});

const afterOf = (c: Calc, p: PersonArgs & OfPerson): Person => {
  const q = personOf(c, p);
  return { ...q, active: p.active ?? q.active, roles: p.roles ? rolesGiven(p) : q.roles };
};
/** 改了以后，哪几列火车就没人管了。 */
const loneTrains = (c: Calc, p: PersonArgs & OfPerson) => {
  const q = personOf(c, p);
  return levelOf(afterOf(c, p)) >= 4
    ? []
    : B.list(c.s.trains).filter((t) => t.status !== '归档' && t.managers.includes(q.id) && mgrs(c.s, [t.id]).every((id: Id) => id === q.id));
};
export const personEdit = def('person.edit', {
  in: { personId: must(ref('people')), ...PERSON },
  name: '编辑人员',
  need: (c, p) => {
    const q = personOf(c, p), empNo = p.empNo === undefined ? q.empNo ?? '' : str(p.empNo);
    return (p.roles && !sameSet(p.roles, q.roles)) || (accounts() && empNo !== (q.empNo ?? '')) ? 5 : 3;
  },
  form: (c, p) => {
    const q = personOf(c, p);
    return {
      title: `编辑人员：${q.name}`,
      vals: {
        name: q.name,
        empNo: q.empNo ?? '',
        groupId: q.groupId,
        apart: !!q.apart,
        roles: q.roles.slice(),
        max: q.max,
        active: q.active,
        joinOn: q.joinOn ?? null,
        leaveOn: q.leaveOn ?? null,
        reason: ''
      },
      opts: personOpts(c),
      note: accounts() ? '调整角色或工号须由管理员操作' : '调整角色须由管理员操作'
    };
  },
  check: (c, p, sy) => {
    const q = personOf(c, p),
      errors = personErrs(c, p, q),
      open = openOf(c.s, q.id),
      groupId = p.groupId === undefined ? q.groupId : p.groupId;
    if (errors.some(Boolean)) return { errors };
    const day = p.leaveOn,
      late = day ? open.filter((t) => (c.task[t.id]?.end ?? '') > day) : [],
      empNo = p.empNo === undefined ? q.empNo ?? '' : str(p.empNo),
      admin = [isAdmin(q.empNo), isAdmin(empNo)];
    return {
      errors,
      needReason: pastDates(c, p, q),
      warnings: [
        open.length && (p.active === false || groupId !== q.groupId) ? `${q.name}仍有 ${open.length} 项未完成任务，保存后需要换人`
          : late.length ? `${sy.date(p.leaveOn)}以后仍有 ${late.length} 项任务安排给${q.name}，需要换人`
          : null,
        groupId && (p.max ?? q.max) === 0 ? '每天最多投入为 0%，不计入组的产能' : null,
        admin[0] === admin[1] ? null : admin[1] ? `该工号在服务配置中为管理员，保存后${q.name}将成为管理员（5 级）` : `保存后${q.name}不再是服务配置中的管理员`,
        ...loneTrains(c, p).map((t) => `${t.name}将没有管理人，须由管理员另行指定`),
        ...p.active === false ? B.list(c.s.groups).filter((g) => g.leadId === q.id).map((g) => `${g.name}将没有组长，新分派的任务无人接单`)
          // 组长要 3 级（H-39）。原来就不够的不提
          : levelOf(q) >= 3 && levelOf(afterOf(c, p)) < 3 ? B.list(c.s.groups)
            .filter((g) => g.leadId === q.id)
            .map((g) => `${q.name}仍是${g.name}组长，请先更换组长`)
          : [],
      ],
    };
  },
  run: x => {
    const p = x.p, s = x.s, sy = x.S, q = s.people[p.personId], was = x.c.s.people[p.personId], name = str(p.name), changed: string[] = [];
    const team = (id: Maybe<Id>) => (id ? sy.group(id) : '未分组'), day = (d: Day | null | undefined) => (d ? sy.date(d) : '未填写');
    if (p.name !== undefined && name !== was.name) {
      changed.push(`姓名：${was.name} → ${name}`);
      q.name = name;
    }
    if (p.empNo !== undefined && str(p.empNo) !== (was.empNo ?? '')) {
      const to = str(p.empNo);
      changed.push(`工号：${was.empNo ?? '未填写'} → ${to || '未填写'}`);
      if (to) q.empNo = to;
      else delete q.empNo;
    }
    const moved = p.groupId !== undefined && p.groupId !== was.groupId;
    if (moved) {
      changed.push(`所属组：${team(was.groupId)} → ${team(p.groupId)}`);
      q.groupId = p.groupId ?? null;
      // 刚加入、还没分组的人等的就是这一句。通知插件按“你已分到”开头分类，别改
      if (q.groupId && !was.groupId) x.tell(q.id, `你已分到${sy.group(q.groupId)}`, { page: 'home', params: {} });
    }
    if (q.groupId) delete q.apart;
    else if (p.apart !== undefined && !!p.apart !== !!was.apart) {
      changed.push(p.apart ? '确定不分组' : '取消“不分组”');
      if (p.apart) q.apart = true;
      else delete q.apart;
    }
    if ((p.max ?? was.max) !== was.max) {
      changed.push(`每天最多投入：${was.max}% → ${p.max}%`);
      q.max = p.max ?? was.max;
    }
    for (const [key, label] of [['joinOn', '进组日'], ['leaveOn', '离组日']] as const) {
      if (p[key] === undefined || p[key] === (was[key] ?? null)) continue;
      changed.push(`${label}：${day(was[key])} → ${day(p[key])}`);
      if (p[key]) q[key] = p[key];
      else delete q[key];
    }
    if (p.roles && !sameSet(p.roles, was.roles)) {
      q.roles = B.uniq(rolesGiven(p));
      changed.push(`角色：${roleText(was.roles)} → ${roleText(q.roles)}`);
      x.tell(q.id, `你的角色已调整为：${roleText(q.roles)}`, { page: 'home', params: {} });
    }
    if ((p.active ?? was.active) !== was.active) {
      changed.push(p.active ? '恢复到人员名单' : '移出人员名单');
      q.active = !!p.active;
    }
    x.focus = [q.id];
    x.link = personLink(q.id);
    x.title = changed.length ? `已更新人员信息：${q.name}` : '内容未变化';
    changed.forEach((text) => x.line(text));
    if (!changed.length) return;
    // 今天就离开原来的组，进组日才算进新组
    if (moved && q.groupId && q.joinOn && q.joinOn > x.today)
      x.line(`${was.groupId ? `今日起不再计入${sy.group(was.groupId)}，` : ''}${sy.date(q.joinOn)}起计入${sy.group(q.groupId)}，在此之前不计入任何组`, 1);
    if (levelOf(was) !== levelOf(q) && was.active && q.active) x.line(`权限等级：${levelOf(was)} 级 → ${levelOf(q)} 级`, 1);
    if (moved || (p.max ?? was.max) !== was.max) x.line('今日以前的人力记录不变', 9);
    const open = openOf(s, q.id), gone = p.active === false && was.active;
    if (open.length && (gone || moved)) {
      x.tell(
        B.uniq(open.map((t) => leadOf(s, t.groupId))),
        `${q.name}${gone ? '已移出人员名单' : `已由${team(was.groupId)}调整至${team(q.groupId)}`}，仍有 ${open.length} 项未完成任务需要换人`,
        personLink(q.id),
        `为${q.name}的 ${open.length} 项未完成任务换人`
      );
    }
    for (const t of loneTrains(x.c, p)) {
      x.line(`${t.name}暂无管理人`, 1);
      x.tell(
        byRole(s, '管理员'),
        `${q.name}${p.active === false ? '已移出人员名单' : '的权限已低于 4 级'}，${t.name}暂无管理人`,
        { kind: 'train', id: t.id },
        `为${t.name}指定管理人`
      );
    }
    x.log('person', q.id, `更新${q.name}的信息，${changed.join('，')}`);
  },
});

/* ---------- 组 ---------- */
const KINDS = ['SE', '开发', '测试'] as const, MODES = ['名单', '人数'] as const;
export const groupEdit = def('group.edit', {
  in: {
    groupId: ref('groups'),
    name: text(),
    kind: fill(oneOf(...KINDS), '请选择组的类别'),
    mode: fill(oneOf(...MODES), '请选择管理方式'),
    headcount: num(0, 999),
    leadId: ref('people')
  },
  name: (_, p) => (p.groupId ? '编辑组' : '新建组'),
  need: 3,
  form: (c, p) => {
    const g = p.groupId ? c.s.groups[p.groupId] : null;
    return {
      title: g === null ? '新建组' : `编辑组：${g.name}`,
      vals: g
        ? { name: g.name, kind: g.kind, mode: g.mode, headcount: g.headcount, leadId: g.leadId }
        : { name: '', kind: '开发', mode: '名单', headcount: 0, leadId: null },
      opts: {
        kinds: KINDS,
        modes: MODES,
        people: B.list(c.s.people).filter((q) => q.active && levelOf(q) >= 3).map((q) => ({ id: q.id, name: q.name }))
      },
      note: '按名单管理：任务分配到具体成员。按人数管理：仅填写总人数，任务只安排人数'
    };
  },
  check: (c, p) => {
    const g = p.groupId ? c.s.groups[p.groupId] : undefined, lead = p.leadId ? c.s.people[p.leadId] : undefined;
    return {
      errors: [
        V.text(p.name, 'name', '请填写组名', 40, g?.name),
        B.list(c.s.groups).some((k) => k.id !== p.groupId && k.name === str(p.name)) ? err('name', '已有同名的组，请更换名称') : null,
        p.kind ? null : err('kind', '请选择组的类别'),
        p.mode ? null : err('mode', '请选择管理方式'),
        p.mode === '人数' && !(number(p.headcount, 0, 999) && p.headcount > 0) ? err('headcount', '请填写总人数') : null,
        p.leadId && p.leadId !== g?.leadId && !(lead && levelOf(lead) >= 3) ? err('leadId', '组长须为 3 级及以上的在职人员') : null,
        g && p.kind !== g.kind && B.list(c.s.tasks).some((t) => t.groupId === g.id && isOpen(t)) ? err('kind', '组内仍有未结束的任务，不能更改类别') : null,
      ]
    };
  },
  run: x => {
    const p = x.p, s = x.s, old = p.groupId ? s.groups[p.groupId] : undefined, id: Id = old?.id ?? x.id('g');
    const g: Group = {
      ...old,
      id,
      name: str(p.name),
      kind: p.kind,
      mode: p.mode,
      headcount: p.mode === '人数' ? p.headcount ?? 0 : 0,
      leadId: p.leadId || null
    };
    x.newId = id;
    x.link = { kind: 'group', id };
    if (old && JSON.stringify(old) === JSON.stringify(g)) {
      x.title = '内容未变化';
      return;
    }
    s.groups[id] = g;
    x.title = `${old ? '已更新组信息' : '已新建组'}：${g.name}`;
    if (old?.leadId !== g.leadId && (old || g.leadId))
      x.line(
        `组长：${old ? `${x.S.person(old.leadId) === '待分配' ? '未指定' : x.S.person(old.leadId)} → ` : ''}${g.leadId ? x.S.person(g.leadId) : '未指定'}`
      );
    if (g.leadId && g.leadId !== old?.leadId) x.tell(g.leadId, `你已成为${g.name}的组长`, x.link);
    // 管理方式、人数一改，产能就变了：保存以前看得到，记录里也查得到
    x.after(c => {
      const day = c.cal.from(x.today),
        was = old ? x.c.gcap(id, day) : 0,
        cap = c.gcap(id, day),
        text = old && was !== cap ? `每天产能 ${B.num(was / 100)} 人 → ${B.num(cap / 100)} 人` : '';
      x.line(text, 1);
      x.log('group', id, `${old ? '更新组信息' : '新建组'}：${g.name}${text && `，${text}`}`);
    });
  },
});

/* ---------- 请假 ---------- */
// 请假原因只有 3 级以上和本人能看：回执、变更记录、通知里都不写
const LEAVE = { from: fill(day), to: fill(day), why: text() };
const THAT = { personId: must(ref('people')), leaveId: must(text(100)) };
type OfLeave = OfPerson & { leaveId: Id };
const leaveOf = (c: { s: State }, p: OfLeave): Leave | undefined => c.s.people[p.personId].leaves.find((l) => l.id === p.leaveId);
const leaveGate = (c: Calc, p: OfLeave) => {
  const l = leaveOf(c, p);
  return !l ? '该请假记录已不存在，请刷新页面后重试' : l.to < c.today ? '该请假已结束。登记有误的，由管理员更正' : null;
};
/** 这段日子里（今天起）还排着哪几项任务。 */
const busyIn = (c: Calc, id: Id, from: Day, to: Day): Id[] => B.uniq(
  c.cal.range(B.max(from, c.today), to).flatMap((d) => c.pday(id, d).items.flatMap((i) => i.taskId || []))
);
const leaveWarn = (c: Calc, sy: Say, q: Person, from: Day, to: Day, why: string, self?: Id) => {
  const hit = busyIn(c, q.id, from, to), twin = q.leaves.find((l) => l.id !== self && l.from <= to && from <= l.to);
  return [
    hit.length ? `请假期间仍安排了 ${hit.length} 项任务：${hit.map((id) => sy.taskFull(id)).join('、')}。请换人或延后任务` : null,
    twin ? `与已登记的请假（${sy.range(twin.from, twin.to)}）重叠` : null,
    // 借调就是一条请假，去向写在说明里
    why.includes('借调') ? `借调期间只从${q.groupId ? sy.group(q.groupId) : '原所属组'}扣减人力，借入的组不增加人力。需要让借入的组增加人力的，请调整所属组，不要重复登记` : null,
  ];
};
const awayLine = (c: Calc, sy: Say, q: Person) => (
  !q.groupId || !q.max ? '不影响组的产能'
    : c.s.groups[q.groupId].mode === '人数' ? `${sy.group(q.groupId)}按人数管理，请假不影响该组人力`
    : `${sy.group(q.groupId)}在此期间每天减少 ${q.max}% 的单人投入`
);
const tellLead = (x: Run, q: Person, from: Day, to: Day, hit: Id[]) => {
  if (!hit.length) return;
  x.line(`请假期间仍安排了 ${hit.length} 项任务：${hit.map((id) => x.S.taskFull(id)).join('、')}`);
  x.tell(
    leadOf(x.s, q.groupId),
    `${q.name}在 ${x.S.range(from, to)}请假，期间仍安排了 ${hit.length} 项任务`,
    personLink(q.id),
    `确认${q.name}请假期间的 ${hit.length} 项任务是否换人`
  );
};
const WHYS = ['年假', '病假', '事假', '调休', '培训', '借调'];

export const leaveAdd = def('leave.add', {
  in: { personId: fill(ref('people'), '请选择请假人员'), ...LEAVE },
  name: '登记请假',
  need: 3,
  form: (c, p) => ({
    title: p.personId ? `登记请假：${c.s.people[p.personId].name}` : '登记请假',
    vals: { personId: p.personId || null, from: p.from || c.today, to: p.to || p.from || c.today, why: '年假', reason: '' },
    opts: {
      people: B.list(c.s.people).filter((q) => q.active && q.max).map((q) => ({ id: q.id, name: q.name })),
      whys: WHYS
    },
  }),
  check: (c, p, sy) => {
    const q = p.personId ? c.s.people[p.personId] : null, { from, to } = p;
    const errors = [
      q?.active ? null : err('personId', '请选择请假人员'),
      spanErr(c, sy, p.from, p.to),
      str(p.why).length > 100 ? err('why', '说明最多 100 个字') : null
    ];
    return errors.some(Boolean) || !q || !from || !to
      ? { errors }
      : { errors, warnings: leaveWarn(c, sy, q, from, to, str(p.why)), needReason: from < c.today ? '开始日期早于今日，请填写原因' : '' };
  },
  run: x => {
    const { from, to } = x.p, q = x.s.people[x.p.personId];
    q.leaves.push({ id: x.id('lv'), from, to, why: str(x.p.why) || '请假' });
    x.focus = [q.id];
    x.link = personLink(q.id);
    x.title = `已登记请假：${q.name}，${x.S.range(from, to)}`;
    x.line(awayLine(x.c, x.S, q), 1);
    tellLead(x, q, from, to, busyIn(x.c, q.id, from, to));
    x.log('person', q.id, `登记${q.name}的请假：${x.S.range(from, to)}`);
  },
});
export const leaveEdit = def('leave.edit', {
  in: { ...THAT, from: day, to: day, why: text() },
  name: '调整请假',
  need: 3,
  gate: leaveGate,
  form: (c, p, sy) => {
    const l = leaveOf(c, p)!, started = l.from < c.today;
    return {
      title: `调整请假：${sy.person(p.personId)}`,
      now: [`当前：${sy.range(l.from, l.to)}`, started ? '请假已开始，只能调整结束日期' : null],
      vals: { from: l.from, to: l.to, why: l.why, reason: '' },
      opts: { started, whys: WHYS }
    };
  },
  check: (c, p, sy) => {
    const q = personOf(c, p),
      l = leaveOf(c, p)!,
      from = p.from ?? l.from,
      to = p.to ?? l.to,
      why = p.why === undefined ? l.why : str(p.why),
      least = B.addDays(c.today, -1);
    const errors = [
      spanErr(c, sy, from, to),
      why.length > 100 && why !== l.why ? err('why', '说明最多 100 个字') : null,
      l.from < c.today && from !== l.from ? err('from', '请假已开始，只能调整结束日期。开始日期登记有误的，由管理员更正') : null,
      l.from < c.today && B.isDate(to) && to < least ? err('to', `结束日期最早为昨日（${sy.date(least)}）`) : null,
      from === l.from && to === l.to && why === l.why ? err('to', '内容未变化，无需保存') : null,
    ];
    return errors.some(Boolean)
      ? { errors }
      : {
        errors,
        warnings: leaveWarn(c, sy, q, from, to, why, l.id),
        needReason: from !== l.from && from < c.today ? '开始日期早于今日，请填写原因' : ''
      };
  },
  run: x => {
    const q = x.s.people[x.p.personId], l = leaveOf({ s: x.s }, x.p)!, old = { ...l };
    Object.assign(l, { from: x.p.from ?? l.from, to: x.p.to ?? l.to, why: x.p.why === undefined ? l.why : str(x.p.why) || '请假' });
    x.focus = [q.id];
    x.link = personLink(q.id);
    x.title = `已调整请假：${q.name}，${x.S.range(l.from, l.to)}`;
    const moved = old.from !== l.from || old.to !== l.to;
    if (moved) x.line(`请假日期：${x.S.range(old.from, old.to)} → ${x.S.range(l.from, l.to)}`);
    if (old.why !== l.why) x.line('已更新请假说明');
    // 原来就在请假期间的任务已经说过，只说这次新碰上的
    const had = busyIn(x.c, q.id, old.from, old.to);
    tellLead(x, q, l.from, l.to, busyIn(x.c, q.id, l.from, l.to).filter((id) => !had.includes(id)));
    x.log('person', q.id, `调整${q.name}的请假：${moved ? `${x.S.range(old.from, old.to)} → ${x.S.range(l.from, l.to)}` : '更新说明'}`);
  },
});
export const leaveRemove = def('leave.remove', {
  in: THAT,
  name: '撤销请假',
  need: 3,
  gate: leaveGate,
  form: (c, p, sy) => {
    const l = leaveOf(c, p)!;
    return {
      title: `撤销请假：${sy.person(p.personId)}`,
      now: [`${sy.range(l.from, l.to)}，${l.why}`, l.from < c.today ? `请假已开始，撤销后截至昨日（${sy.date(B.addDays(c.today, -1))}），此前的记录保留` : null]
    };
  },
  run: x => {
    const q = x.s.people[x.p.personId], l = leaveOf({ s: x.s }, x.p)!, old = { ...l }, started = l.from < x.today;
    if (started) l.to = B.addDays(x.today, -1);
    else q.leaves = q.leaves.filter((k) => k !== l);
    x.focus = [q.id];
    x.link = personLink(q.id);
    x.title = started ? `已提前结束请假：${q.name}，${x.S.range(l.from, l.to)}` : `已撤销请假：${q.name}，${x.S.range(old.from, old.to)}`;
    x.log(
      'person', q.id,
      started
        ? `提前结束${q.name}的请假：${x.S.range(old.from, old.to)} → ${x.S.range(l.from, l.to)}`
        : `撤销${q.name}的请假：${x.S.range(old.from, old.to)}`
    );
  },
});

/* ---------- 需求外工作，和预留人力 ---------- */
// 预留只挂在组上，占组的额度。动用就是改小或提前结束，登记和动用都要 4 级
const OTHER = {
  name: text(),
  count: num(0, 99),
  ratio: num(1, 100),
  from: fill(day),
  to: fill(day),
  /** 一共几人天，只限挂在组上的。写了它，人数和每天投入由它和起止日算 */
  pd: num(0, 9999)
};
type OtherArgs = Args<typeof OTHER>;
type OfOther = { otherId: Id };
const otherOf = (c: Calc, p: OfOther): Other => c.s.others[p.otherId];
const word = (o: { kind?: string | null }) => (o.kind === '预留' ? '预留人力' : '需求外工作');
const otherNeed = (c: Calc, p: OfOther) => (otherOf(c, p).kind === '预留' ? 4 : 3);
const otherGate = (c: Calc, p: OfOther) => (otherOf(c, p).to < c.today ? `该${word(otherOf(c, p))}已结束。登记有误的，由管理员更正` : null);
const otherLink = (o: Other): Link | null => (o.personId ? personLink(o.personId) : o.groupId ? { kind: 'group', id: o.groupId } : null);
/** 一共几人天，平摊到这些工作日：每天几个人、每人投入多少（U-03） */
export const evenly = (pd: number, days: number): { count: number; ratio: number } => {
  const each = pd * 100 / Math.max(1, days), count = Math.max(1, Math.ceil(each / 100));
  return { count, ratio: Math.max(1, Math.round(each / count)) };
};
const spread = (c: Calc, o: Other): Other => (o.pd ? { ...o, ...evenly(o.pd, c.cal.range(o.from, o.to).length) } : o);
const amount = (c: Calc, sy: Say, o: Other) =>
  (
    o.pd
      ? `${sy.group(o.groupId)}共 ${B.num(o.pd)} 人天，约每天 ${B.num(Math.round(o.pd / Math.max(1, c.cal.range(o.from, o.to).length) * 10) / 10)} 人`
      : `${o.personId ? sy.person(o.personId) : `${sy.group(o.groupId)} ${B.num(o.count)} 人`}，每天投入 ${o.ratio}%`
  )
  + `，${sy.range(o.from, o.to)}`;
const otherErrs = (c: Calc, sy: Say, o: OtherArgs & { personId?: Id | null }, was?: string) => [
  V.text(o.name, 'name', '请填写工作内容', 40, was),
  ...(o.pd ?? null) === null
    ? [V.ratio(o.ratio), o.personId ? null : V.pos(o.count, 'count', '请填写人数', 99)]
    : [
      o.personId ? err('pd', '已选择具体人员，不能按总工作量登记') : V.pos(o.pd, 'pd', '请填写总工作量', 9999),
      o.from && o.to && o.pd! / Math.max(1, c.cal.range(o.from, o.to).length) > 99 ? err('pd', '平均每天超过 99 人，请核对总工作量和起止日期') : null
    ],
  spanErr(c, sy, o.from, o.to) ?? (c.cal.range(o.from!, o.to!).length ? null : err('to', '所选日期内没有工作日')),
];
export const otherAdd = def('other.add', {
  in: { ...OTHER, kind: oneOf('预留'), personId: ref('people'), groupId: ref('groups') },
  name: (_, p) => (p.kind === '预留' ? '登记预留人力' : '登记需求外工作'),
  need: (_, p) => (p.kind === '预留' ? 4 : 3),
  load: true,
  form: (c, p) => ({
    vals: {
      name: p.kind === '预留' ? '预留人力' : '',
      personId: null,
      groupId: B.pick(c.s.people, p.personId)?.groupId ?? null,
      count: 1,
      ratio: p.kind === '预留' ? 100 : 20,
      pd: null,
      from: c.today,
      to: c.cal.add(c.today, 4),
      reason: '',
      ...p
    },
    opts: {
      groups: B.list(c.s.groups).map((g) => ({ id: g.id, name: g.name, mode: g.mode })),
      people: p.kind === '预留'
        ? []
        : B.list(c.s.people).filter((q) => q.active && q.groupId).map((q) => ({ id: q.id, name: q.name, groupId: q.groupId }))
    },
    note: p.kind === '预留' ? '预留的人力占用组的额度。需要动用时，调小人数或提前结束' : '',
  }),
  check: (c, p, sy) => {
    const q = p.personId ? c.s.people[p.personId] : undefined;
    return {
      errors: [
        p.kind === '预留' && p.personId ? err('personId', '预留人力只能按组登记，不能选择人员') : null,
        p.personId ? (q?.active && q.groupId ? null : err('personId', '请选择组内的在职人员')) : p.groupId ? null : err('groupId', '请选择组或人员'),
        ...otherErrs(c, sy, { ...p, name: p.name ?? '', count: p.count ?? 1 }),
      ],
      needReason: p.from && p.from < c.today ? '开始日期早于今日，请填写原因' : ''
    };
  },
  run: x => {
    const p = x.p, id = x.id('O'), groupId = p.personId ? x.s.people[p.personId].groupId : p.groupId ?? null;
    const o: Other = spread(x.c, {
      id,
      name: str(p.name),
      personId: p.personId || null,
      groupId,
      count: p.personId ? 1 : p.count ?? 1,
      ratio: p.ratio ?? 100,
      from: p.from,
      to: p.to,
      ...p.pd ? { pd: p.pd } : {},
      ...p.kind === '预留' ? { kind: '预留' as const } : {}
    });
    x.s.others[id] = o;
    x.newId = id;
    x.focus = o.personId ? [o.personId] : [];
    x.title = `已登记${word(o)}：${o.name}`;
    x.link = otherLink(o);
    x.line(amount(x.c, x.S, o));
    x.log('other', id, `登记${word(o)}“${o.name}”，${amount(x.c, x.S, o)}`);
    x.tell(o.personId, `新增需求外工作：${o.name}，每天投入 ${o.ratio}%，${x.S.range(o.from, o.to)}`, x.link);
    if (o.kind) x.tell(leadOf(x.s, groupId), `已为${x.S.group(groupId)}登记预留人力：${amount(x.c, x.S, o)}`, x.link);
  },
});
const otherNext = (c: Calc, o: Other, p: Partial<OtherArgs>): Other => {
  const count = p.count ?? o.count, ratio = p.ratio ?? o.ratio, pd = p.pd === undefined ? o.pd : p.pd ?? undefined;
  const next: Other = {
    ...o,
    name: p.name === undefined ? o.name : str(p.name),
    from: p.from ?? o.from,
    to: p.to ?? o.to,
    count, ratio
  };
  // 没动总工作量、直接改了人数或投入的，以后就按人数算
  if (pd === undefined || (pd === o.pd && (count !== o.count || ratio !== o.ratio))) {
    delete next.pd;
    return next;
  }
  return spread(c, { ...next, pd });
};
export const otherEdit = def('other.edit', {
  in: { ...OTHER, otherId: must(ref('others')), from: day, to: day },
  name: (c, p) => (B.pick(c.s.others, p.otherId)?.kind === '预留' ? '调整或动用预留人力' : '调整需求外工作'),
  need: otherNeed,
  load: true,
  gate: otherGate,
  form: (c, p, sy) => {
    const o = otherOf(c, p), started = o.from < c.today;
    return {
      title: `${o.kind === '预留' ? '调整或动用预留人力' : '调整需求外工作'}：${o.name}`,
      now: [`当前：${amount(c, sy, o)}`, started ? '已开始，不能调整开始日期。今日以前的投入记录保留' : null],
      vals: { name: o.name, from: o.from, to: o.to, count: o.count, ratio: o.ratio, pd: o.pd ?? null, reason: '' },
      opts: { started, byPerson: !!o.personId },
      note: o.kind === '预留' ? '动用时，调小人数或提前结束，空出的人力即可安排任务' : ''
    };
  },
  check: (c, p, sy) => {
    const o = otherOf(c, p), next = otherNext(c, o, p), least = B.addDays(c.today, -1), started = o.from < c.today;
    const errors = [
      // 清空了的照空的查，不当成没改
      ...otherErrs(c, sy, {
        ...next,
        ...p.pd === 0 ? { pd: 0 } : {},
        ...Object.fromEntries(
          (next.pd ? ['from', 'to'] as const : ['count', 'ratio', 'from', 'to'] as const).filter((k) => p[k] === null).map((k) => [k, null])
        )
      }, o.name),
      started && next.from !== o.from ? err('from', '已开始，不能调整开始日期。登记有误的，由管理员更正') : null,
      started && B.isDate(next.to) && next.to < least ? err('to', `结束日期最早为昨日（${sy.date(least)}）`) : null,
      o.personId && next.count !== 1 ? err('count', '已选择具体人员，不能调整人数') : null,
      JSON.stringify(next) === JSON.stringify(o) ? err(null, '内容未变化，无需保存') : null,
    ];
    return { errors, needReason: next.from !== o.from && next.from < c.today ? '开始日期早于今日，请填写原因' : '' };
  },
  run: x => {
    const o = x.s.others[x.p.otherId], was = { ...o }, less = (k: Other) => k.count * k.ratio;
    const next = otherNext(x.c, o, x.p);
    if (!next.pd) delete o.pd;
    Object.assign(o, next);
    x.focus = o.personId ? [o.personId] : [];
    x.link = otherLink(o);
    const used = o.kind === '预留' && (less(o) < less(was) || o.to < was.to), title = used ? '动用预留人力' : `调整${word(o)}`;
    x.title = `已${title}：${o.name}`;
    x.line(`${amount(x.c, x.S, was)} → ${amount(x.c, x.S, o)}`);
    x.log('other', o.id, `${title}“${o.name}”：${amount(x.c, x.S, was)} → ${amount(x.c, x.S, o)}`);
    x.tell(o.personId ?? (o.kind ? leadOf(x.s, o.groupId) : null), `${word(o)}已调整：${o.name}，${amount(x.c, x.S, o)}`, x.link);
  },
});
export const otherRemove = def('other.remove', {
  in: { otherId: must(ref('others')) },
  name: (c, p) => ((B.pick(c.s.others, p.otherId)?.from ?? c.today) < c.today ? '提前结束' : '删除'),
  need: otherNeed,
  gate: otherGate,
  form: (c, p, sy) => {
    const o = otherOf(c, p), started = o.from < c.today;
    return {
      title: `${started ? '提前结束' : '删除'}${word(o)}：${o.name}`,
      now: [`当前：${amount(c, sy, o)}`, started ? '截至昨日，今日以前的投入记录保留' : null]
    };
  },
  run: x => {
    const o = x.s.others[x.p.otherId], started = o.from < x.today, did = `${started ? '提前结束' : '删除'}${word(o)}`;
    if (started) {
      o.to = B.addDays(x.today, -1);
      delete o.pd;                                               // 没做满，总数不算数了；每天的人数照旧
    } else delete x.s.others[o.id];
    x.focus = o.personId ? [o.personId] : [];
    x.title = `已${did}：${o.name}`;
    x.link = otherLink(o);
    x.log('other', o.id, `${did}“${o.name}”`);
    x.tell(o.personId ?? (o.kind ? leadOf(x.s, o.groupId) : null), `${word(o)}已${started ? '提前结束' : '删除'}：${o.name}`, x.link);
  },
});

/* ---------- 工作日历 ---------- */
/** 日历文件里这天本来是不是工作日，不看单独改过的。 */
const fileWork = (s: State, day: Day) => B.cal({ ...s.calendar, edits: {} }).isWork(day);
const workText = (work: boolean) => (work ? '工作日' : '休息日');
const onDate = (c: Calc, sy: Say, date: Maybe<Day>): FieldError | null =>
  V.date(date, 'date', '请选择日期') ?? (
    date! <= c.today ? err('date', '只能调整今日以后的日期')
      : date! > c.s.calendar.range.to ? err('date', `工作日历到 ${sy.date(c.s.calendar.range.to)}为止，请选择范围内的日期`)
      : null
  );
/** 改成休息日，正好是哪几班的发布日：发布日不会自己挪。 */
const onRelease = (c: Calc, sy: Say, date: Day, work: boolean) => (
  work
    ? []
    : B.list(c.s.shifts)
      .filter((k) => !k.released && !k.off && c.shift[k.id].release === date)
      .map((k) => `${sy.shift(k.id)}的发布日为 ${sy.date(date)}，调整后不是工作日，请另行调整该班次`)
);
const calendarDone = (x: Run, date: Day) => {
  x.link = { page: 'settings', params: { tab: 'calendar' } };
  const open = B.list(x.s.shifts).filter((k) => !k.released && !k.off && x.c.shift[k.id].seal >= x.today);
  shiftLines(x, open.map((k) => k.id));
  x.after(c => {
    const moved = open.filter((k) => c.shift[k.id].seal !== x.c.shift[k.id].seal || c.shift[k.id].release !== x.c.shift[k.id].release);
    for (const id of B.uniq(moved.map((k) => k.trainId)))
      x.tell(mgrs(x.s, [id]), `工作日历已调整（${x.S.date(date)}）：${x.S.train(id)}有 ${moved.filter((k) => k.trainId === id).length} 个班次的日期随之变化`, {
        kind: 'train',
        id
      });
  });
};
export const calendarSet = def('calendar.set', {
  in: { date: fill(day), work: fill(flag, '请选择工作日或休息日'), name: text() },
  name: '调整工作日',
  need: 4,
  form: (c, p, sy) => {
    const date = p.date ?? c.cal.next(c.today), work = c.cal.isWork(date);
    return { vals: { date, work: !work, name: '' }, now: [`当前：${sy.dateW(date)}为${workText(work)}`], note: '保存后，未封版的班次和所有任务的日期将重新计算' };
  },
  check: (c, p, sy) => {
    const { date, work } = p,
      bad = onDate(c, sy, date) ?? (
        typeof work !== 'boolean' ? err('work', '请选择工作日或休息日')
          : c.cal.isWork(date!) === work ? err('work', '与当前设置相同，请重新选择')
          : str(p.name).length > 20 ? err('name', '说明最多 20 个字')
          : null
      );
    return { errors: [bad], warnings: bad || !date ? [] : onRelease(c, sy, date, !!work) };
  },
  run: x => {
    const { date, work } = x.p;
    // 改回日历文件里原来的样子，就是取消调整，不留一条多余的
    if (fileWork(x.s, date) === work) delete x.s.calendar.edits[date];
    else x.s.calendar.edits[date] = { work, name: str(x.p.name) };
    x.title = `已将 ${x.S.dateW(date)}调整为${workText(work)}`;
    x.log('calendar', date, `将 ${x.S.dateW(date)}调整为${workText(work)}`);
    calendarDone(x, date);
  },
});
export const calendarUnset = def('calendar.unset', {
  in: { date: must(day) },
  name: '取消调整',
  need: 4,
  gate: (c, p) => (!Object.hasOwn(c.s.calendar.edits, p.date) ? '该日期没有调整记录' : p.date <= c.today ? '只能取消今日以后的调整' : null),
  form: (c, p, sy) => ({
    title: `取消调整：${sy.dateW(p.date)}`,
    now: [`当前为${workText(c.cal.isWork(p.date))}，取消后按工作日历文件为${workText(fileWork(c.s, p.date))}`]
  }),
  check: (c, p, sy) => ({ warnings: onRelease(c, sy, p.date, fileWork(c.s, p.date)) }),
  run: x => {
    const { date } = x.p;
    delete x.s.calendar.edits[date];
    x.title = `已取消对 ${x.S.dateW(date)}的调整，恢复为${workText(fileWork(x.s, date))}`;
    x.log('calendar', date, `取消对 ${x.S.dateW(date)}的调整`);
    calendarDone(x, date);
  },
});

/* ---------- 年度确认 ---------- */
// 一列火车一年两组：发布安排由管理人确认，测试安排由 3 级确认。只存当时的数，不改数，也不挡别的操作
export type Part = 'dates' | 'tests';
const PART: Record<Part, string> = { dates: '发布安排', tests: '测试安排' };
const CELL: Record<Part, Record<string, string>> = {
  dates: { off: '是否发车', release: '发布日', crowdDays: '众测天数', lead: '封版前就绪天数' },
  tests: { testDays: '全量测试天数', testPd: '全量测试工作量', fixPd: '开发修复工作量' },
};
/** 一班要确认的那几个数，和 1.2.0 确认的是同样几格；名字和 upgrade.ts 转过来的一致，改一边要改两边。 */
function cellsOf(c: Calc, k: Shift, part: Part): Record<string, Json> {
  const x = c.shift[k.id];
  if (part === 'tests')
    return {
      testDays: x.testDays,
      testPd: x.testPd,
      fixPd: Math.round(B.sum(k.full.filter((r) => r.kind === '开发修复'), (r) => r.pd) * 100) / 100
    };
  return {
    off: !!k.off,
    release: x.release,
    crowdDays: x.crowdDays,
    // 部件能各定各的，确认看最早的那个；1.2.0 的云侧提前量升级以后就在部件上
    lead: k.maps.length ? Math.max(...k.maps.map((m) => m.lead ?? x.lead)) : x.lead
  };
}
function cellText(sy: Say, key: string, v: Json | undefined): string {
  if (key === 'off') return v ? '不发车' : '发车';
  if (key === 'release') return v ? sy.date(String(v)) : '未指定';
  return `${v ?? 0} ${key.endsWith('Pd') ? '人天' : '天'}`;
}
/** 这一年发布的常规班次。补丁是临时加的，不在年度安排里。 */
const inYear = (c: Calc, trainId: Id, year: string): Shift[] => c.shiftsOf(trainId).filter(
  (k) => k.kind === '常规' && c.shift[k.id].release.startsWith(`${year}-`)
);
const NO = 'no';   // 存的那份里另带班次号：班次删了以后还说得出是哪一班
const snap = (c: Calc, trainId: Id, year: string, part: Part): Confirm['was'] => Object.fromEntries(
  inYear(c, trainId, year).map((k) => [k.id, { [NO]: k.no, ...cellsOf(c, k, part) }])
);
/** 这一组的数是从班次的哪几格来的。火车规则在火车那条记录上，确认时本来就要查 */
const MADE: Record<Part, string[]> = { dates: ['base', 'over', 'off', 'maps'], tests: ['over', 'full'] };
// 哪些操作会改到这一组的数，用来找是谁改的
const EDITS: Record<Part, string[]> = {
  dates: ['shift.edit', 'shift.off', 'shift.add', 'shift.many', 'shift.remove', 'version.map', 'ver.settle', 'train.scope', 'train.edit'],
  tests: ['full.set', 'shift.edit', 'shift.add', 'shift.many', 'shift.remove', 'train.edit'],
};
const editor = (sy: Say, trainId: Id, shiftId: Id, part: Part): string => {
  const l = (now().logs ?? []).filter((k) => EDITS[part].includes(k.type) && [shiftId, trainId].includes(k.objId)).pop();
  return l?.by ? `（${sy.person(l.by)}，${sy.date(l.on)}）` : '';
};
/** 和存的那份比，哪几处不一样。改回去就不算。who：带上最近是谁、哪天改的。 */
function against(c: Calc, sy: Say, was: Confirm['was'], trainId: Id, year: string, part: Part, who = false): string[] {
  const same = (a: Json | undefined, b: Json | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return B.uniq([...Object.keys(was), ...inYear(c, trainId, year).map((k) => k.id)]).flatMap((id) => {
    const k = B.pick(c.s.shifts, id), old = B.pick(was, id), by = who ? editor(sy, trainId, id, part) : '';
    if (!k) return [`${old?.[NO] ?? id}：已删除${by}`];
    if (!old) return [`${k.no}：新增班次${by}`];
    const cells = cellsOf(c, k, part);
    return Object.keys(CELL[part])
      .filter((key) => !same(old[key], cells[key]))
      .map((key) => sy.sp(
        key === 'off'
          ? `${k.no}：${cells[key] ? '改为不发车' : '恢复发车'}${by}`
          : `${k.no}：${CELL[part][key]}由 ${cellText(sy, key, old[key])}改为 ${cellText(sy, key, cells[key])}${by}`
      ));
  });
}
export interface Confirmed {
  trainId: Id;
  year: string;
  part: Part;
  name: string;
  done: boolean;
  on: Day | null;
  by: Id | null;
  /** 确认以后改过的，一处一句 */ changed: string[]
}
/** 这列火车这一年的这一组确认了没有，确认以后改过哪几处。 */
export function confirmOf(c: Calc, sy: Say, trainId: Id, year: string, part: Part): Confirmed {
  const got: Confirm | undefined = c.s.trains[trainId].confirms?.[year]?.[part];
  return {
    trainId, year, part,
    name: PART[part],
    done: !!got,
    on: got?.on ?? null,
    by: got?.by ?? null,
    changed: got ? against(c, sy, got.was, trainId, year, part) : []
  };
}
/** 哪几年有还没发布的班次：准备清单和火车设置按这几年列。 */
export const confirmYears = (c: Calc, trainId: Id): string[] => B.uniq(
  c.shiftsOf(trainId).filter((k) => k.kind === '常规' && !k.released).map((k) => c.shift[k.id].release.slice(0, 4))
);
/** 运行中的火车，还没确认的几组。 */
export const unconfirmed = (c: Calc, sy: Say): Confirmed[] => B.list(c.s.trains)
  .filter((t) => t.status === '运行')
  .flatMap((t) => confirmYears(c, t.id).flatMap((year) => (['dates', 'tests'] as const).map((part) => confirmOf(c, sy, t.id, year, part))))
  .filter((k) => !k.done);
// 开着的时候看到的那几个数：班次 → 哪一格 → 值
const SEEN = map(map(orNull(or(or(text(100), num(-1e9, 1e9)), flag))));
export const trainConfirm = def('train.confirm', {
  in: {
    trainId: must(ref('trains')),
    part: fill(oneOf('dates', 'tests'), '请选择要确认的内容'),
    year: fill(text(10), '请选择年度'),
    seen: SEEN
  },
  name: (_, p) => `确认${PART[p.part ?? 'dates']}`,
  need: (_, p) => (p.part === 'tests' ? 3 : 4),
  train: (_, p) => (p.part === 'tests' ? [] : [p.trainId]),
  quiet: true,
  gate: (c, p) => (c.s.trains[p.trainId].status === '归档' ? '火车已归档，请先恢复' : null),
  form: (c, p, sy) => {
    const part = p.part ?? 'dates',
      year = p.year ?? (confirmYears(c, p.trainId)[0] ?? c.today.slice(0, 4)),
      at = confirmOf(c, sy, p.trainId, year, part),
      ks = inYear(c, p.trainId, year);
    return {
      title: `确认${PART[part]}：${sy.train(p.trainId)}，${year} 年度`,
      now: [at.done ? `${sy.person(at.by)}已于 ${sy.date(at.on)}确认${at.changed.length ? `，之后改过 ${at.changed.length} 处` : ''}` : '尚未确认'],
      vals: { trainId: p.trainId, year, part, seen: snap(c, p.trainId, year, part) },
      opts: {
        changed: at.changed,
        cells: CELL[part],
        rows: ks.map((k) => ({
          shiftId: k.id,
          no: k.no,
          cells: Object.fromEntries(Object.entries(cellsOf(c, k, part)).map(([key, v]) => [key, cellText(sy, key, v)]))
        }))
      },
      note: '确认只记录当前的安排，不改变任何日期和工作量。之后仍可调整，改过的会标明',
    };
  },
  check: (c, p, sy) => {
    const part = p.part, year = p.year ?? '';
    if (!part) return { errors: [err('part', '请选择要确认的内容')] };
    if (!/^\d{4}$/.test(year) || !inYear(c, p.trainId, year).length) return { errors: [err('year', `${sy.train(p.trainId)}在该年度没有班次`)] };
    const at = confirmOf(c, sy, p.trainId, year, part);
    if (at.done && !at.changed.length) return { errors: [err(null, '已确认，此后没有改动，无需重复确认')] };
    // 确认的是看过的那几个数：打开以后别人改过，要再看一遍
    const seen = p.seen ? against(c, sy, p.seen, p.trainId, year, part, true) : [];
    return {
      errors: [
        seen.length ? err('seen', `打开本页后已有改动：${seen.slice(0, 3).join('；')}${seen.length > 3 ? `等 ${seen.length} 处` : ''}。请核对后再确认`) : null
      ]
    };
  },
  // 没带看过的那几个数，就看这几班在打开以后改过没有
  from: (c, { seen, part, trainId, year }) => (
    seen || !part ? [] : inYear(c, trainId, year ?? '').flatMap((k) => MADE[part].map((field) => ({ key: `shifts/${k.id}`, field })))
  ),
  run: x => {
    const { trainId, part, year } = x.p,
      t = x.s.trains[trainId],
      was = snap(x.c, trainId, year, part),
      before = confirmOf(x.c, x.S, trainId, year, part);
    const all = t.confirms ??= {};
    (all[year] ??= {})[part] = { on: x.today, by: x.by, was };
    x.link = { kind: 'train', id: trainId };
    x.title = `已确认${PART[part]}：${t.name}，${year} 年度共 ${Object.keys(was).length} 个班次`;
    if (before.changed.length) x.line(`包含上次确认后的 ${before.changed.length} 处改动`);
    x.log('train', trainId, `${before.done ? '重新确认' : '确认'} ${year} 年度${PART[part]}，共 ${Object.keys(was).length} 个班次`);
  },
});
