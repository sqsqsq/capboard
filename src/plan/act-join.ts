// 加入看板、申请角色、批准、驳回，和角色对应的等级。规则照 1.2.0（说明书 2.2、2.3 节，D-166）。
// `apply.submit`、`apply.withdraw`、`apply.enroll` 只由服务端发起：里面的工号是会话认出来的，不收网页传的。
import { byRole, levelOf, ROLES } from './act.ts';
import { now } from './ctx.ts';
import { fill, flag, id, list as listOf, map, must, num, text as string } from './fields.ts';
import { def, type Args } from './registry.ts';
import type { Apply, Day, Id, Level, Link, Person, Role, RoleLevels, Run, State } from './types.ts';

interface C { s: State }
const short = string(200);
/** 角色先当一般的字收下，再认：`act.ts` 和这里互相引用，登记的时候还拿不到角色表。 */
const roles = listOf(short), isRole = (one: string): one is Role => ROLES.some((role) => role === one);
/** 对一条申请办的。 */
const ONE = { applyId: must(id('applies')) };
type One = Args<typeof ONE>;

/** 统一账号模式的规则，服务端放在 ctx 里；选人模式没有。 */
const accounts = () => now().rules;
const list = <T>(table: Record<string, T>): T[] => Object.values(table);
const words = (roles: readonly string[]) => roles.join('、');
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const topOf = (levels: RoleLevels, roles: readonly Role[]) => Math.max(0, ...roles.map((role) => levels[role] ?? 0)) as Level;
const applyOf = (s: State, p: One): Apply => s.applies[p.applyId];
const byNo = (s: State, empNo: string) => list(s.people).find((person) => person.empNo === empNo);
const byName = (s: State, name: string) => list(s.people).find((person) => person.name === name);
/** 批申请去的地方。 */
export const APPROVALS: Link = { page: 'settings', params: { tab: 'roles' } };
const err = (field: string | null, message: string) => ({ field, text: message });

/** 要分到组里去的新人，找谁办：选的组的组长 → 其他能办的人 → 管理员。找到就停，不一次惊动所有人。 */
export function handlers(s: State, groupId: Id | null | undefined, self: Id): Id[] {
  // 统一账号模式下没工号的登不上，收不到
  const able = list(s.people).filter((person) => person.id !== self && levelOf(person) >= 3 && (!accounts() || !!person.empNo));
  const lead = groupId ? s.groups[groupId]?.leadId : null;
  const first = able.filter((person) => person.id === lead);
  const others = able.filter((person) => levelOf(person) < 5);
  return (first.length ? first : others.length ? others : able).map((person) => person.id);
}

interface Given { empNo: string; name: string; roles: Role[]; groupId?: Id | null }
/** 名单里加一个人，或给已有的人加角色、补工号。 */
function grant(x: Run<unknown>, person: Person | undefined, a: Given): Person {
  if (person) {
    person.empNo = a.empNo;
    person.roles = [...person.roles, ...a.roles.filter((role) => !person.roles.includes(role))];
    return person;
  }
  const id = x.id('p');
  // 每天最多投入先按 100%：分到组以后马上能排，不用再改一次
  x.s.people[id] = {
    id,
    name: a.name,
    empNo: a.empNo,
    roles: [...a.roles],
    groupId: a.groupId ?? null,
    max: 100,
    leaves: [],
    active: true
  };
  return x.s.people[id];
}
/** 新来的还没分组：告诉能办的人。 */
function askGroup(x: Run<unknown>, person: Person, wanted: Id | null | undefined) {
  const group = wanted ? x.s.groups[wanted] : undefined;
  x.tell(
    handlers(x.s, wanted, person.id),
    `${person.name}已加入看板，角色：${words(person.roles)}，${group ? `希望加入${group.name}` : '未选择组'}`,
    { kind: 'person', id: person.id },
    `为${person.name}确定所属组`
  );
}

/** 不用再给这个人定组：分好了、定了不分组、停用或离开了。 */
export const settledIn = (person: Person | undefined, today: Day): boolean =>
  !person || !person.active || !!person.groupId || !!person.apart || !!person.leaveOn && person.leaveOn < today;

/** 加入以后还没确定进哪个组的人，和当时选的组。首页、准备清单都用这一份。 */
export const ungrouped = (s: State): { person: Person; apply: Apply }[] => {
  const waits = list(s.people).filter((person) => person.empNo && !settledIn(person, s.today));
  return waits.flatMap((person) => list(s.applies).filter((apply) => apply.empNo === person.empNo && !apply.listed).slice(-1).map(
    (apply) => ({ person, apply })
  ));
};

const rolesError = (asked: readonly string[]) =>
  !asked.length ? err('roles', '请至少选择一个角色')
    : !asked.every(isRole) ? err('roles', '角色无效，请重新选择')
    : accounts() && asked.includes('管理员') ? err('roles', '管理员由服务配置指定，不能在此申请')
    : null;

export const applySubmit = def('apply.submit', {
  in: {
    empNo: must(short), name: short, nameTyped: flag, approveFrom: must(num(0, 6)), roles: fill(roles, '请至少选择一个角色'), groupId: id('groups'),
  },
  name: '加入看板',
  need: 0,
  quiet: true,
  check: ({ s }, p) => {
    const person = byNo(s, p.empNo), asked = p.roles ?? [], wrong = rolesError(asked);
    if (!text(p.empNo)) return { errors: [err(null, '请先登录')] };
    if (wrong) return { errors: [wrong] };
    if (person && levelOf(person) === 5) return { errors: [err(null, '当前已是 5 级，可直接在“设置”中修改角色')] };
    const open = list(s.applies).find((apply) => apply.empNo === p.empNo && apply.status === '待批');
    return {
      errors: [
        person || text(p.name) ? null : err('name', '公司账号没有提供姓名，请填写姓名'),
        text(p.name).length > 40 ? err('name', '姓名最多 40 个字') : null,
        open ? err(null, `已有一条待批的申请（${words(open.pending)}），批准或撤回后可再次申请`) : null,
        person && asked.filter(isRole).every((one) => person.roles.includes(one)) ? err('roles', '所选角色均已拥有') : null,
      ]
    };
  },
  run: (x) => {
    const { s, p } = x, person = byNo(s, p.empNo), name = person?.name ?? text(p.name);
    const roles = [...new Set(p.roles)].filter(isRole).filter((role) => !person?.roles.includes(role));
    const same = person ? undefined : byName(s, name);
    // 重名的先不给：可能就是名单里那个人，要管理员认
    const granted = same ? [] : roles.filter((role) => s.roleLevels[role] < p.approveFrom),
      pending = roles.filter((role) => !granted.includes(role));
    const id = x.id('ap'), group: Id | null = person ? null : p.groupId ?? null;
    const apply: Apply = {
      id,
      empNo: p.empNo,
      name, roles, granted, pending,
      ...same ? { sameName: same.id } : {},
      listed: !!person,
      ...!person && p.nameTyped ? { nameTyped: true } : {},
      status: pending.length ? '待批' : '已批',
      submittedAt: x.today,
      ...x.reason ? { note: x.reason } : {},
      ...group ? { pool: group } : {},
      ...pending.length ? {} : { decidedAt: x.today }
    };
    s.applies[id] = apply;
    x.title = pending.length ? granted.length ? '已加入看板，部分角色待批' : '申请已提交，等待批准' : person ? '角色已生效' : '已加入看板';
    if (granted.length) {
      const joined = grant(x, person, { empNo: p.empNo, name, roles: granted });
      x.line(`已生效的角色：${words(granted)}`);
      if (!person) askGroup(x, joined, group);
      // 名单里的人自己加的，不用谁办，让组长知道
      else x.tell(handlers(s, person.groupId, person.id), `${name}已加上角色：${words(granted)}，即时生效`, { kind: 'person', id: person.id });
    }
    if (pending.length) {
      x.line(`待批的角色：${words(pending)}`);
      if (same) x.line('名单中已有同名人员，由管理员核对');
      x.tell(
        byRole(s, '管理员'),
        `${name}${person ? '申请角色' : '申请加入'}：${words(pending)}${same ? '，名单中已有同名人员' : ''}`,
        APPROVALS,
        `审批${name}的申请`
      );
    }
    x.log('apply', id, `${name}${person ? '申请角色' : '申请加入'}：${words(roles)}`);
  },
});

export const applyWithdraw = def('apply.withdraw', {
  in: { empNo: must(short) },
  name: '撤回申请',
  need: 0,
  quiet: true,
  check: (c, p) => ({
    errors: [list(c.s.applies).some((apply) => apply.empNo === p.empNo && apply.status === '待批') ? null : err(null, '没有待批的申请')]
  }),
  run: (x) => {
    const apply = list(x.s.applies).find((one) => one.empNo === x.p.empNo && one.status === '待批')!;
    apply.status = '已撤回';
    apply.decidedAt = x.today;
    x.title = '已撤回申请';
    x.log('apply', apply.id, `${apply.name}撤回申请：${words(apply.pending)}`);
  },
});

/** 服务配置里的管理员第一次来：自动进名单，角色由配置给，这里不存。 */
export const applyEnroll = def('apply.enroll', {
  in: { empNo: must(short), name: must(short) },
  name: '管理员加入名单',
  need: 0,
  quiet: true,
  run: (x) => {
    const { empNo, name } = x.p;
    if (byNo(x.s, empNo)) return;
    const person = grant(x, undefined, { empNo, name: byName(x.s, name) ? `${name}（${empNo}）` : name, roles: [] });
    x.title = `已加入名单：${person.name}`;
    x.log('person', person.id, `按服务配置将${person.name}加入名单`);
  },
});

const waiting = (c: C, p: One) => applyOf(c.s, p).status === '待批' ? null : '该申请已处理';
const APPROVE = { ...ONE, roles, groupId: id('groups'), personId: id('people'), name: short };
type Approve = Args<typeof APPROVE>;
/** 批准以后是名单里的谁：已有这个工号的、管理员认的，都不新建。 */
const claimed = (s: State, p: Approve): Person | undefined =>
  byNo(s, applyOf(s, p).empNo) ?? (p.personId ? s.people[p.personId] : undefined);
const giving = (s: State, p: Approve): Role[] => {
  const { pending } = applyOf(s, p), { roles } = p;
  return roles ? pending.filter((one) => roles.includes(one)) : pending;
};

export const applyApprove = def('apply.approve', {
  in: APPROVE,
  name: '批准',
  need: 5,
  gate: waiting,
  form: (c, p) => {
    const a = applyOf(c.s, p), listed = byNo(c.s, a.empNo), same = listed ? undefined : byName(c.s, a.name);
    return {
      title: `批准申请：${a.name}`,
      now: [`申请角色：${words(a.pending)}`, ...a.granted.length ? [`已生效的角色：${words(a.granted)}`] : [], ...a.note ? [`附言：${a.note}`] : []],
      vals: {
        roles: a.pending,
        groupId: a.pool && c.s.groups[a.pool] ? a.pool : null,
        personId: same && !same.empNo ? same.id : null,
        name: ''
      },
      opts: {
        roles: a.pending,
        groups: list(c.s.groups).map(({ id, name }) => ({ id, name })),
        same: same ? { id: same.id, name: same.name, empNo: same.empNo ?? null } : null,
        listed: !!listed
      },
    };
  },
  check: (c, p) => {
    const { s } = c, a = applyOf(s, p), listed = byNo(s, a.empNo), same = byName(s, a.name), roles = p.roles, name = text(p.name);
    if (roles?.some((one) => !isRole(one) || !a.pending.includes(one))) return { errors: [err('roles', '只能批准申请中的角色')] };
    if (roles && !roles.length) return { errors: [err('roles', '至少批准一个角色；都不批准请选择驳回')] };
    const claim = p.personId ? s.people[p.personId] : undefined;
    return {
      errors: [
        ...listed
          ? []
          : [
            claim && claim.name !== a.name ? err('personId', `只能认作名单中的${a.name}`)
              : claim?.empNo ? err('personId', `${claim.name}已有工号，不是同一个人`)
              : null,
            !claim && name && byName(s, name) ? err('name', '名单中已有这个名字，请更换') : null,
            name.length > 40 ? err('name', '姓名最多 40 个字') : null,
            !claim && !name && same ? err('personId', `名单中已有${a.name}：请认作此人，或换一个显示名`) : null,
          ],
      ],
      needReason: roles && roles.length < a.pending.length ? '只批准了部分角色，请填写原因，申请人可见' : '',
    };
  },
  run: (x) => {
    const { s, p } = x,
      a = applyOf(s, p),
      was = claimed(s, p),
      roles = giving(s, p),
      left = a.pending.filter((role) => !roles.includes(role));
    const wanted = p.groupId === undefined ? a.pool ?? null : p.groupId;
    // 马上生效的那几个在提交时已经给了；重名的一个都没给，这里一起给
    const person = grant(x, was, {
      empNo: a.empNo,
      name: text(p.name) || a.name,
      roles: byNo(s, a.empNo) ? roles : [...a.granted, ...roles],
      groupId: wanted
    });
    if (was && !was.groupId && wanted) person.groupId = wanted;
    Object.assign(a, {
      status: '已批',
      decidedBy: x.me!.id,
      decidedByName: x.me!.name,
      decidedAt: x.today,
      ...x.reason ? { reason: x.reason } : {},
      ...p.personId && was ? { resolution: { personId: was.id } } : text(p.name) ? { resolution: { name: person.name } } : {}
    });
    if (left.length) a.pending = roles;
    x.title = `已批准${person.name}的申请`;
    x.line(`角色：${words(person.roles)}，权限等级 ${topOf(s.roleLevels, person.roles)} 级`);
    if (left.length) x.line(`未批准的角色：${words(left)}`);
    x.line(person.groupId ? `所属组：${s.groups[person.groupId].name}` : '未分组，不计入组的产能');
    x.link = { kind: 'person', id: person.id };
    x.log('apply', a.id, `批准${person.name}的申请：${words(roles)}${left.length ? `，未批准：${words(left)}` : ''}`);
    x.log('person', person.id, `${was ? '增加' : '加入名单，'}角色：${words(roles)}`);
    x.tell(person.id, `申请已批准，角色：${words(roles)}${left.length ? `；未批准：${words(left)}，原因：${x.reason}` : ''}`, { page: 'home', params: {} });
    if (!person.groupId && !was) askGroup(x, person, a.pool);
  },
});

/** 刚加入、还没定组的，进哪个组、分不分组由别人定，本人定不了（1.2.0 照旧）。改人员信息时也用这一句。 */
export function notOwn(s: State, me: Person | null, personId: Id): string | null {
  const own = me?.id === personId && ungrouped(s).find(({ person }) => person.id === personId);
  if (!own) return null;
  const names = handlers(s, own.apply.pool, personId).slice(0, 3).map((id) => s.people[id].name).join('、');
  return `本人不能确定自己的所属组，请联系${names || '管理员'}`;
}

export const applyKeep = def('apply.keep', {
  in: ONE,
  name: '不分组',
  need: 3,
  gate: (c, p, _S, me) => {
    const one = ungrouped(c.s).find(({ apply }) => apply.id === p.applyId);
    return one ? notOwn(c.s, me, one.person.id) : '此人已分组，或已确定不分组';
  },
  form: (c, p) => ({ title: `不分组：${applyOf(c.s, p).name}`, now: ['仍在人员名单中，不计入任何组的产能，以后可在人员信息中调整'] }),
  run: (x) => {
    const a = applyOf(x.s, x.p), person = byNo(x.s, a.empNo)!;
    person.apart = true;
    x.title = `已确定不分组：${person.name}`;
    x.link = { kind: 'person', id: person.id };
    x.log('person', person.id, `确定${person.name}不分组`);
  },
});

export const applyReject = def('apply.reject', {
  in: ONE,
  name: '驳回',
  need: 5,
  gate: waiting,
  form: (c, p) => ({ title: `驳回申请：${applyOf(c.s, p).name}`, vals: { reason: '' } }),
  check: () => ({ needReason: '请填写驳回原因，申请人可见' }),
  run: (x) => {
    const a = applyOf(x.s, x.p), person = byNo(x.s, a.empNo);
    Object.assign(a, { status: '已驳回', reason: x.reason, decidedBy: x.me!.id, decidedByName: x.me!.name, decidedAt: x.today });
    x.title = `已驳回${a.name}的申请`;
    x.log('apply', a.id, `驳回${a.name}的申请：${words(a.pending)}`);
    // 不在名单里的没有收件箱，登录后在首页看结果
    if (person) x.tell(person.id, `角色申请已驳回：${words(a.pending)}，原因：${x.reason}`, { page: 'home', params: {} });
  },
});

/** 改了以后的对应表；没写的角色照旧。 */
const LEVELS = { levels: fill(map(num(0, 5)), '请选择角色等级') };
const nextLevels = (s: State, p: Args<typeof LEVELS>): RoleLevels => ({ ...s.roleLevels, ...p.levels as Partial<RoleLevels> });
/** 谁的等级会变。 */
const moved = (s: State, next: RoleLevels) => list(s.people)
  .filter((person) => person.active)
  .map((person) => ({ person, from: topOf(s.roleLevels, person.roles), to: topOf(next, person.roles) }))
  .filter(({ from, to }) => from !== to);

/** 组长降到 3 级以下：还是组长，但组里的任务要别人来排。写明是谁、以后找谁，先找同一类的。 */
function losing(s: State, next: RoleLevels): string[] {
  const able = list(s.people).filter((person) => levelOf(person, next) >= 3);
  return moved(s, next).filter(({ from, to }) => from >= 3 && to < 3).flatMap(({ person }) => {
    const led = list(s.groups).filter((group) => group.leadId === person.id);
    if (!led.length) return [];
    const same = able.filter((one) => one.roles.some((role) => role.startsWith(led[0].kind)));
    const names = (same.length ? same : able).slice(0, 3).map(({ name }) => name).join('、');
    const groups = led.map(({ name }) => name).join('、');
    return [`${person.name}仍是${groups}的组长，但不能再接单、分配人员和换人${names ? `，可由${names}处理` : ''}`];
  });
}

export const levelSet = def('level.set', {
  in: LEVELS,
  name: '调整角色等级',
  need: 5,
  form: (c) => ({
    title: '调整角色等级',
    vals: { levels: { ...c.s.roleLevels }, reason: '' },
    opts: { roles: ROLES.map((role) => ({ role, fixed: !!accounts() && role === '管理员', max: accounts() && role !== '管理员' ? 4 : 5 })) },
    note: accounts() ? '管理员由服务配置指定，固定为 5 级，其余角色最高 4 级' : ''
  }),
  check: (c, p) => {
    const { s } = c, asked = p.levels;
    if (!asked) return { errors: [err('levels', '请选择角色等级')] };
    for (const [role, level] of Object.entries(asked)) {
      if (!isRole(role)) return { errors: [err('levels', '角色无效，请重新选择')] };
      if (!Number.isInteger(level) || level < 0 || level > 5)
        return { errors: [err('levels', `${role}的等级须为 0～5`)] };
      if (accounts() && role === '管理员' && level !== 5) return { errors: [err('levels', '管理员固定为 5 级')] };
      if (accounts() && role !== '管理员' && level === 5) return { errors: [err('levels', `${role}最高为 4 级`)] };
    }
    const next = nextLevels(s, p), active = list(s.people).filter((person) => person.active);
    const lost = accounts() ? undefined : ([5, 4] as const).find((level) => !active.some((person) => topOf(next, person.roles) >= level));
    return {
      errors: [
        lost ? err('levels', `调整后将没有 ${lost} 级的人员，请至少保留一人`) : null,
        ROLES.every((role) => next[role] === s.roleLevels[role]) ? err('levels', '等级未变化') : null
      ],
      warnings: losing(s, next),
      needReason: '请填写调整原因',
    };
  },
  /** 每个人从几级到几级，页面排成清单。 */
  extra: (c, p) => ({
    moved: p.levels ? moved(c.s, nextLevels(c.s, p)).map(({ person: { id, name }, from, to }) => ({ id, name, from, to })) : []
  }),
  run: (x) => {
    const { s } = x, next = nextLevels(s, x.p), people = moved(s, next), roles = ROLES.filter((role) => next[role] !== s.roleLevels[role]);
    for (const role of roles) x.line(`${role}：${s.roleLevels[role]} 级 → ${next[role]} 级`);
    if (people.length) x.line(`${people.length} 人的权限等级有变化`, 1);
    x.title = '已调整角色等级';
    x.link = APPROVALS;
    x.log('level', 'levels', `调整角色等级，${roles.map((role) => `${role}：${s.roleLevels[role]} 级 → ${next[role]} 级`).join('，')}`);
    for (const { person, from, to } of people) x.tell(person.id, `你的权限等级已由 ${from} 级调整为 ${to} 级`, { page: 'home', params: {} });
    s.roleLevels = next;
  },
});
