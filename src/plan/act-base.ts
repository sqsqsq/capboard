// 基础数据：人和组、请假、需求外工作、工作日历、年度确认。
// 今天以前的日子看冻结的数，这里只管今天以后；过去录错了的，由 act-past.ts 更正。
import { byRole, headsOfPerson, headsTold, isChief, levelOf, levels, mayRun, mgrs, ROLES, V } from './act.ts';
import { shiftLines } from './act-version.ts';
import * as B from './base.ts';
import { isOpen, type Calc } from './calc.ts';
import {
  clashes, dutyOf, END, enter, giveOn, groupsFrom, HALF, headcountOn, headIds, headsOf, homesOn, isHead, joinsOf, lacks, ledBy, manned, onJob, oversees, quit, relay, rowsFrom, settle, sharesOn, shorted, spare, stretches, suggestShare, term
} from './crew.ts';
import type { Lack } from './crew.ts';
import { now } from './ctx.ts';
import { day, fill, flag, id as ref, list as many, map, must, num, obj, or, orNull, text, word as oneOf } from './fields.ts';
import { loose, partsOf, partSay } from './part.ts';
import { def, type Args } from './registry.ts';
import type { Say } from './say.ts';
import type { Confirm, Day, FieldError, Group, Id, Join, Json, Leave, Link, Other, Person, Role, Run, Shift, State, Task, Temp } from './types.ts';

type Maybe<T> = T | null | undefined;

export const err = (field: string | null, text: string): FieldError => ({ field, text });
export const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
export const number = (value: unknown, from: number, to: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= from && value <= to;
const accounts = () => now().rules;
const personLink = (id: Id): Link => ({ kind: 'person', id });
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
/** 一段长期安排：哪个组、投入多少、从哪天到哪天。没写头的从今天起，没写尾的一直在 */
const JOIN = { groupId: fill(ref('groups'), '请选择组'), ratio: fill(num(0, 100), '请填写投入'), from: day, to: day };
const PERSON = {
  name: text(),
  empNo: text(),
  roles: many(text(20)),
  /** 只在一个组的：换到哪个组。在几个组的用 joins */
  groupId: ref('groups'),
  /** 换组从哪天起，不写就是今天 */
  from: day,
  /** 今天起长期在哪几个组，各投入多少 */
  joins: many(obj(JOIN), 50),
  /** 明确不分组 */
  apart: flag,
  max: num(0, 100),
  active: flag,
  joinOn: day,
  leaveOn: day,
  /** 开发经理管哪些组：全部，或者几个。空的是没定 */
  scope: or(oneOf('全部'), many(ref('groups'), 200))
};
type PersonArgs = Args<typeof PERSON>;
type OfPerson = { personId: Id };
const isRole = (r: string): r is Role => (ROLES as readonly string[]).includes(r);
const personOf = (c: Calc, p: OfPerson): Person => c.s.people[p.personId];
const openOf = (s: State, id: Id): Task[] => B.list(s.tasks).filter((t) => isOpen(t) && t.people.includes(id));
const rolesGiven = (p: PersonArgs): Role[] => (p.roles ?? []).filter(isRole);
const isAdmin = (empNo: string | undefined) => !!empNo && !!accounts()?.admins.includes(empNo);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** 照填的改分段。换组写一个 groupId 的，从 from 起离开原来的，投入照上限 */
export const regroup = (q: Person, p: Pick<PersonArgs, 'joins' | 'groupId' | 'from'>, today: Day, was = q.max): void => {
  // 分段原样带回来的不算改；没分过段的，投入跟着每天最多投入走
  if (p.joins) {
    const rows = p.joins.map((j) => ({ groupId: j.groupId!, ratio: j.ratio!, ...j.from ? { from: j.from } : {}, ...j.to ? { to: j.to } : {} }));
    const flat = (l: readonly Join[], max?: number) => l.map((j) => [j.groupId, j.from || null, j.to || null, max ?? j.ratio]), now = rowsFrom(q, today);
    const kept = same(flat(rows), flat(now)) || (!q.joins && same(flat(rows), flat(now, was)));
    if (!kept) return relay(q, rows, today);
  }
  if (p.groupId === undefined || (p.groupId === (q.groupId ?? null) && !q.joins)) return;
  const from = p.from && p.from > today ? p.from : null, day = from ?? today;
  // 今天就换、以前也只在一个组的
  for (const g of groupsFrom(q, today)) if (g !== p.groupId) quit(q, g, day, today);
  if (p.groupId && !homesOn({ ...q, active: true, joinOn: null, leaveOn: null }, day).includes(p.groupId)) enter(q, p.groupId, q.max, from, today);
};
/** 改完以后哪几天排不拢：同一个组写了重叠的两段、合计超过上限、别的临时支援没了来源。
 *  人离开了原来的组、不在职了的不拦：那几天的支援标成缺来源，请人重新安排 */
export const joinErrs = (sy: Pick<Say, 'group' | 'date' | 'range'>, q: Person, today: Day, field: string, was?: Person | null): FieldError | null => {
  const l = rowsFrom(q, today), twice = l.find((a, i) => l.some((b, k) => k > i && a.groupId === b.groupId && (a.from || '') <= (b.to || END) && (b.from || '') <= (a.to || END)));
  if (twice) return err(field, `${sy.group(twice.groupId)}有两段日期重叠，请合并或错开`);
  const [x] = clashes(q, today);
  if (x) return err(field, `${x.to === END ? `${sy.date(x.from)}起` : sy.range(x.from, x.to)}各组合计 ${x.total}%，超出每天最多投入 ${q.max}%，请调低其中一组`);
  const cut = was && shorted(was, q, today).find((k) => !k.moved);
  return cut ? err(field, `${q.name}在 ${sy.range(cut.from, cut.to)}还要从${cut.t.outs.map((o) => sy.group(o.groupId)).join('、')}调出，支援${sy.group(cut.t.groupId)} ${cut.t.ratio}%，保存后来源不足。请先调整或结束这段支援`) : null;
};
/** 支援没了来源的几段，写给要重新安排的人看 */
export const lackText = (sy: Pick<Say, 'range'>, l: readonly Pick<Lack, 'from' | 'to' | 'ratio'>[]): string => (
  l.length ? `${l.map((k) => `${sy.range(k.from, k.to)}每天缺 ${k.ratio}%`).join('、')}，需要重新安排` : ''
);
/** 离组、离职以后别的组得不到原来答应的支援：告诉调入组和借出的组，不替他们改从别处扣 */
const tellLost = (x: Run<unknown>, was: Person, q: Person) => {
  const all = shorted(was, q, x.today);
  for (const gid of B.uniq(all.map((k) => k.t.groupId))) {
    const l = all.filter((k) => k.t.groupId === gid), text = `${q.name}对${x.S.group(gid)}的支援来源不足：${lackText(x.S, l)}`;
    x.line(text, 1);
    x.tell(
      B.uniq([gid, ...l.flatMap((k) => (k.t.loanId ? [x.s.loans![k.t.loanId].fromId] : []))].flatMap((g) => headsTold(x.s, g))).filter((i) => i !== q.id && i !== x.by),
      text, { kind: 'group', id: gid }, `重新安排${q.name}对${x.S.group(gid)}的支援`
    );
  }
};
/** 以后要离开哪个组、手上的活做不做得完，改之前说一声 */
const partNotes = (c: Calc, S: Say, was: Person, q: Person): string[] => {
  const old = partsOf(c, was);
  return partsOf(c, q).filter((k) => k.last >= c.today && !old.some((o) => o.groupId === k.groupId && o.last === k.last)).map((k) => `${S.date(k.last)}为${q.name}在${S.group(k.groupId)}的最后一天，${partSay(S, k)}。可先保存，再安排交接`);
};
/** 存下以后：要交接的写进回执，告诉组长，回执上直接去安排 */
const tellPart = (x: Run<unknown>, was: Person, q: Person) => {
  const old = partsOf(x.c, was);
  for (const k of partsOf(x.c, q)) {
    const n = loose(k).length;
    if (!n || old.some((o) => o.groupId === k.groupId && o.last === k.last)) continue;
    x.act ??= { label: '安排交接', to: { type: 'hand.crew', payload: { personId: q.id, groupId: k.groupId } } };
    if (k.last < x.today) continue;
    x.line(`${x.S.group(k.groupId)}：${partSay(x.S, k)}，${x.S.date(k.last)}前安排`, 1);
    x.tell(headsTold(x.s, k.groupId).filter((i) => i !== q.id && i !== x.by), `${q.name}在${x.S.group(k.groupId)}的最后一天为 ${x.S.date(k.last)}，${partSay(x.S, k)}`, personLink(q.id), `安排${q.name}的工作交接`);
  }
};
/** 支援别的组的人请假的那几天，各少多少人天。支援关系不动，也不往后挪 */
export const supportOff = (c: Calc, p: Person): { t: Temp; from: Day; to: Day; pd: number }[] => (p.temps || []).filter((t) => t.to >= c.today).flatMap((t) => {
  const days = c.cal.range(B.max(t.from, c.today)!, t.to).filter((d) => c.leave(p.id, d) && giveOn(p, t, d) > 0), of = (d: Day) => c.leave(p.id, d)!.id;
  return B.uniq(days.map(of)).map((id) => (l => ({ t, from: l[0], to: l.at(-1)!, pd: B.sum(l, (d) => giveOn(p, t, d)) / 100 }))(days.filter((d) => of(d) === id)));
});
export const offText = (sy: Say, k: { from: Day; to: Day; pd: number }, name = ''): string => `${sy.range(k.from, k.to)}${name}请假，少 ${B.num(k.pd)} 人天`;
/** 请假一改，正在支援的组能得到多少也跟着变：双方都要知道 */
const tellSupport = (x: Run<unknown>, id: Id) => x.after((c) => {
  const [was, now] = [x.c, c].map((k) => supportOff(k, k.s.people[id])), q = c.s.people[id];
  for (const gid of B.uniq([...was, ...now].map((k) => k.t.groupId))) {
    const [a, b] = [was, now].map((l) => l.filter((k) => k.t.groupId === gid).map((k) => offText(x.S, k)).join('；'));
    if (a === b) continue;
    const text = b ? `${q.name}支援${x.S.group(gid)}期间，${b}` : `${q.name}对${x.S.group(gid)}的支援恢复为登记的投入`;
    x.line(text, 1);
    x.tell(
      B.uniq([gid, ...[...was, ...now].flatMap((k) => (k.t.groupId !== gid ? [] : k.t.loanId ? [x.s.loans![k.t.loanId].fromId] : k.t.outs.map((o) => o.groupId)))].flatMap((g) => headsTold(x.s, g))).filter((i) => i !== id && i !== x.by),
      text, { kind: 'group', id: gid }
    );
  }
});
/** 今天起在哪几个组、各多少；only 只写其中几段 */
export const joinText = (sy: Say, q: Person, today: Day, only: (j: Join) => boolean = () => true): string => {
  const l = rowsFrom(q, today).filter(only);
  return !l.length ? only.length ? '' : '未分组'
    : l.map((j) => `${sy.group(j.groupId)} ${j.ratio}%${j.from && j.from > today ? `（${sy.date(j.from)}起${j.to ? `，至 ${sy.date(j.to)}` : ''}）` : j.to ? `（至 ${sy.date(j.to)}）` : ''}`).join('、');
};
/** 这天各组投入多少，连临时调整的。没分给任何组的不写 */
export const sharesText = (sy: Say, q: Person, d: Day): string => (
  [...sharesOn(q, d)].filter(([, n]) => n > 0).map(([g, n]) => `${sy.group(g)} ${n}%`).join('、') || '未分配到组'
);
/** 长期安排改了、又压着临时调整的：写明那几段最后各组多少，不越界也写。登记过目标比例的，对不上时一起提醒 */
export const tempNotes = (sy: Say, was: Person, next: Person, today: Day, skip?: Id | null): string[] => {
  const live = (next.temps || []).filter((t) => t.to >= today && !(skip && t.loanId === skip));
  return !live.length ? [] : stretches(next, today).flatMap(([a, b]) => stretches(was, a, b)).flatMap(([a, b]) => {
    const on = live.filter((t) => t.from <= a && a <= t.to), now = sharesText(sy, next, a), old = sharesText(sy, was, a);
    const none = lacks(next, a).filter((k) => k.from <= a && a <= k.to);
    const off = none.length ? [] : on.filter((t) => t.aim !== undefined && (sharesOn(next, a).get(t.groupId) || 0) !== t.aim);
    return !on.length || now === old ? [] : [
      `${sy.range(a, b)}有临时支援，保存后为${now}（原为${old}）${none.map((k) => `。对${sy.group(k.t.groupId)}的支援每天缺 ${k.ratio}%，需要重新安排`).join('')}${off.map((t) => `。登记时的目标是${sy.group(t.groupId)} ${t.aim}%，请核对是否一并调整临时支援`).join('')}`
    ];
  });
};
/** 登记过目标比例的支援，长期安排或别的支援变了以后对不上了：哪几天、现在是多少 */
export const aimOff = (sy: Say, p: Person, l: readonly Temp[], today: Day): string => {
  for (const t of l) {
    if (t.aim === undefined || t.to < today) continue;
    for (const [a, b] of stretches(p, B.max(today, t.from)!, t.to)) {
      const n = sharesOn(p, a).get(t.groupId) || 0;
      if (n !== t.aim && !lacks(p, a).some((k) => k.t.id === t.id && k.from <= a)) return `${sy.range(a, b)}在${sy.group(t.groupId)}为 ${n}%，与登记的目标 ${t.aim}% 不一致，请核对`;
    }
  }
  return '';
};
/** 离开了哪几个组、新进了哪几个组。只看今天起的 */
const movedGroups = (was: Person, q: Person, today: Day) => {
  const a = groupsFrom(was, today), b = groupsFrom(q, today);
  return { out: a.filter((g) => !b.includes(g)), in: b.filter((g) => !a.includes(g)) };
};
/** 离开的组里还有没做完的任务，谁也不再推进：要告诉那个组 */
const strandedIn = (s: State, q: Person, gids: readonly Id[]): Task[] => openOf(s, q.id).filter((t) => !!t.groupId && gids.includes(t.groupId));

/** 本人的资料，不只是哪个组的事 */
const WHOLE = ['name', 'max', 'active', 'joinOn', 'leaveOn'] as const;
const touchesWhole = (q: Person, p: PersonArgs): boolean => (
  WHOLE.some((k) => p[k] !== undefined && !same(typeof p[k] === 'string' && k === 'name' ? str(p[k]) : p[k], q[k]))
);
/** 动到哪几个组：分段变了的那几个 */
const touchedGroups = (c: Calc, q: Person, p: PersonArgs): Id[] => {
  if (p.joins === undefined && p.groupId === undefined) return [];
  const next = B.clone(q);
  try {
    regroup(next, p, c.today);
  } catch {
    return groupsFrom(q, c.today);
  }
  const at = (x: Person, g: Id) => rowsFrom(x, c.today).filter((j) => j.groupId === g);
  return B.uniq([...groupsFrom(q, c.today), ...groupsFrom(next, c.today)]).filter((g) => !same(at(q, g), at(next, g)));
};

function personErrs(c: Calc, sy: Say, p: PersonArgs, q: Person | null): (FieldError | null)[] {
  const { s } = c, has = (key: keyof PersonArgs) => p[key] !== undefined, others = B.list(s.people).filter((k) => k.id !== q?.id);
  const name = str(p.name), empNo = str(p.empNo), twin = empNo ? others.find((k) => k.empNo === empNo) : undefined;
  const join = has('joinOn') ? p.joinOn : q?.joinOn, leave = has('leaveOn') ? p.leaveOn : q?.leaveOn;
  const roles = p.roles ?? null, was: Role[] = q?.roles ?? [];
  const after: Person = {
    ...q ?? { id: '', name, groupId: null, max: 100, leaves: [] },
    roles: roles ? rolesGiven(p) : was,
    active: p.active ?? q?.active ?? true,
    leaveOn: leave
  };
  const next: Person = { ...B.clone(q ?? { ...after, joinOn: join }), max: number(p.max, 0, 100) ? p.max : q?.max ?? 100 };
  const badDay = (p.joins ?? []).findIndex((j) => (j.from && !B.isDate(j.from)) || (j.to && (!B.isDate(j.to) || j.to < (j.from || '') || j.to < c.today)));
  if (badDay < 0) regroup(next, p, c.today, q?.max);
  const homes = rowsFrom(next, c.today);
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
    p.apart === true && homes.length ? err('apart', '已选择所属组，不能同时设为不分组') : null,
    has('max') && !number(p.max, 0, 100) ? err('max', '每天最多投入须在 0%～100% 之间') : null,
    has('active') && typeof p.active !== 'boolean' ? err('active', '请选择是否在名单中') : null,
    // 停用以后登录就没有权限了，服务配置还当这个人是管理员，谁都改不回来
    q && isAdmin(q.empNo) && ((q.active && p.active === false) || (!q.leaveOn && p.leaveOn))
      ? err(p.active === false ? 'active' : 'leaveOn', '该人员是服务配置中的管理员，请先在服务配置中移除')
      : null,
    has('joinOn') && p.joinOn !== null ? V.date(p.joinOn, 'joinOn', '到岗日无效，请重新选择') : null,
    has('leaveOn') && p.leaveOn !== null ? V.date(p.leaveOn, 'leaveOn', '最后在职日无效，请重新选择') : null,
    join && leave && leave < join ? err('leaveOn', '最后在职日不能早于到岗日') : null,
    p.from ? V.date(p.from, 'from') ?? (p.from < c.today ? err('from', '换组最早从今日起。过去的归属请用“更正记录”') : null) : null,
    badDay >= 0 ? err('joins', '起止日期无效：结束日期不能早于开始日期，也不能早于今日') : null,
    p.max !== undefined || p.joins || p.groupId !== undefined ? joinErrs(sy, next, c.today, p.joins ? 'joins' : p.groupId !== undefined ? 'groupId' : 'max', q) : null,
    p.scope != null && !after.roles.includes('开发经理') ? err('scope', '仅开发经理需要指定管理的组') : null,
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
    ? '到岗日或最后在职日涉及今日以前，请填写原因'
    : '';
/** 从哪天起算进哪个组。 */
const stayText = (sy: Say, q: Person, today: Day) => {
  const l = rowsFrom(q, today);
  return !l.length ? '未分组，不计入组的产能'
    : l.length > 1 || q.joins ? `所属组：${joinText(sy, q, today)}`
    : `所属组：${sy.group(l[0].groupId)}，每天最多投入 ${q.max}%${q.joinOn && q.joinOn > today ? `，${sy.date(q.joinOn)}起计入` : ''}${q.leaveOn ? `，计入至 ${sy.date(q.leaveOn)}` : ''}`;
};
const personOpts = (c: Calc) => ({
  roles: ROLES.map((r) => ({ id: r, name: r, level: levels()[r], fixed: !!accounts() && r === '管理员' })),
  groups: B.list(c.s.groups).map((g) => ({ id: g.id, name: g.name, mode: g.mode })),
});

export const personAdd = def('person.add', {
  in: PERSON,
  name: '添加人员',
  need: (c, p) => (rolesGiven(p).some((r) => levels()[r] >= 3) || p.scope != null ? 5 : 3),
  groups: (_c, p) => (p.joins ? p.joins.map((j) => j.groupId) : [p.groupId]),
  form: (c, p) => ({
    vals: { name: '', empNo: '', groupId: p.groupId ?? null, roles: [], max: 100, joinOn: null, leaveOn: null },
    opts: personOpts(c),
    note: '3 级及以上角色须由管理员授予'
  }),
  check: (c, p, sy) => ({ errors: personErrs(c, sy, { ...p, name: p.name ?? '' }, null), needReason: pastDates(c, p, null) }),
  run: x => {
    const p = x.p, id = x.id('p'), empNo = str(p.empNo);
    const q: Person = {
      id,
      name: str(p.name),
      ...empNo ? { empNo } : {},
      roles: B.uniq(rolesGiven(p)),
      groupId: null,
      max: p.max ?? 100,
      leaves: [],
      active: true,
      ...p.joinOn ? { joinOn: p.joinOn } : {},
      ...p.leaveOn ? { leaveOn: p.leaveOn } : {},
      ...p.scope != null ? { scope: p.scope as Person['scope'] } : {},
      ...p.apart === true ? { apart: true as const } : {},
    };
    regroup(q, p, x.today);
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
const noTerm = (g: Group, id: Id) => {
  if (!g.headTo) return;
  delete g.headTo[id];
  if (!Object.keys(g.headTo).length) delete g.headTo;
};
/** 离开了哪个组，就不再是那个组的正副组长；停用、离职的全都不再是。正组长空出来的提醒补上 */
const dropHeads = (x: Run<unknown>, q: Person, gids: readonly Id[]) => {
  for (const g of B.list(x.s.groups).filter((g) => gids.includes(g.id))) {
    noTerm(g, q.id);
    if (g.deputyIds?.includes(q.id)) {
      g.deputyIds = g.deputyIds.filter((i) => i !== q.id);
      if (!g.deputyIds.length) delete g.deputyIds;
      x.line(`${q.name}不再是${g.name}副组长`, 1);
    }
    if (g.leadId !== q.id) continue;
    x.line(`${g.name}需要补任组长${dutyOf(x.s, g.id).length ? `，暂由${x.S.join(dutyOf(x.s, g.id).map(x.S.person))}办理` : ''}`, 1);
    x.tell(chiefsOf(x.s, g.id), `${q.name}不再担任${g.name}组长，请补任`, { kind: 'group', id: g.id }, `为${g.name}指定组长`);
  }
};
const scopeText = (sy: Say, scope: Person['scope']) => (scope === undefined ? '未指定' : scope === '全部' ? '全部组' : scope.map((g) => sy.group(g)).join('、') || '无');
export const personEdit = def('person.edit', {
  in: { personId: must(ref('people')), ...PERSON },
  name: '编辑人员',
  need: (c, p) => {
    const q = personOf(c, p), empNo = p.empNo === undefined ? q.empNo ?? '' : str(p.empNo);
    return (p.roles && !sameSet(p.roles, q.roles)) || (accounts() && empNo !== (q.empNo ?? '')) || (p.scope !== undefined && !same(p.scope, q.scope)) ? 5 : 3;
  },
  // 改本人的资料，要管得到他所在的每个组；只改在某个组的安排，管得到那个组就行。刚打开还没改的，管得到其中一个就能看
  groups: (c, p) => {
    const q = personOf(c, p), all = groupsFrom(q, c.today);
    const moved = touchedGroups(c, q, p);
    return touchesWhole(q, p) ? B.uniq([...all, ...moved]) : moved.length ? moved : [all];
  },
  deny: (c, p, me) => {
    const q = personOf(c, p), at = touchedGroups(c, q, p);
    return touchesWhole(q, p) && levelOf(me) < 3 ? '姓名、每天最多投入和在职日期由开发经理或管理员维护。本组成员的投入请在组内调整'
      : at.length > 1 && !at.every((g) => isChief(me, g)) ? '涉及多个组的长期安排由开发经理或管理员调整'
      : null;
  },
  form: (c, p, sy, me) => {
    const q = personOf(c, p);
    return {
      title: `编辑人员：${q.name}`,
      vals: {
        name: q.name,
        empNo: q.empNo ?? '',
        groupId: q.groupId,
        joins: rowsFrom(q, c.today).map((j) => ({ groupId: j.groupId, ratio: j.ratio, from: j.from ?? null, to: j.to ?? null })),
        apart: !!q.apart,
        roles: q.roles.slice(),
        max: q.max,
        active: q.active,
        joinOn: q.joinOn ?? null,
        leaveOn: q.leaveOn ?? null,
        scope: q.scope ?? null,
        reason: ''
      },
      opts: {
        ...personOpts(c),
        today: c.today,
        /** 能不能改本人资料、几个组的长期安排、管理范围 */
        may: { whole: levelOf(me) >= 3 && groupsFrom(q, c.today).every((g) => mayRun(c.s, g, me)), scope: levelOf(me) >= 5 },
        past: joinsOf(q).filter((j) => j.to && j.to < c.today).map((j) => sy.sp(`${sy.group(j.groupId)} ${j.ratio}%，${j.from ? sy.date(j.from) : '最初'}～${sy.date(j.to!)}`))
      },
      note: accounts() ? '调整角色或工号须由管理员操作' : '调整角色须由管理员操作'
    };
  },
  check: (c, p, sy) => {
    const q = personOf(c, p), errors = personErrs(c, sy, p, q), open = openOf(c.s, q.id);
    if (errors.some(Boolean)) return { errors };
    const next = B.clone(q);
    if (p.max !== undefined && p.max !== null) next.max = p.max;
    regroup(next, p, c.today, q.max);
    const left = strandedIn(c.s, q, movedGroups(q, next, c.today).out),
      empNo = p.empNo === undefined ? q.empNo ?? '' : str(p.empNo),
      admin = [isAdmin(q.empNo), isAdmin(empNo)],
      heads = B.list(c.s.groups).filter((g) => g.leadId === q.id && (p.active === false || movedGroups(q, next, c.today).out.includes(g.id)));
    return {
      errors,
      needReason: pastDates(c, p, q),
      warnings: [
        open.length && p.active === false ? `${q.name}仍有 ${open.length} 项未完成任务，保存后停止推进，等待接手`
          : left.length ? `${q.name}在原组仍有 ${left.length} 项未完成任务，离组后停止推进，等待接手` : null,
        ...p.active === false ? [] : partNotes(c, sy, q, { ...next, ...p.joinOn !== undefined ? { joinOn: p.joinOn } : {}, ...p.leaveOn !== undefined ? { leaveOn: p.leaveOn } : {} } as Person),
        rowsFrom(next, c.today).length && next.max === 0 ? '每天最多投入为 0%，不计入组的产能' : null,
        admin[0] === admin[1] ? null : admin[1] ? `该工号在服务配置中为管理员，保存后${q.name}将成为管理员（5 级）` : `保存后${q.name}不再是服务配置中的管理员`,
        ...loneTrains(c, p).map((t) => `${t.name}将没有管理人，须由管理员另行指定`),
        ...heads.map((g) => (headsOf(c.s, g.id).length > 1 ? `${g.name}将没有正组长，由副组长继续办理，请补任` : `${g.name}将没有组长，请补任`)),
        ...tempNotes(sy, q, next, c.today),
        p.scope === null && q.scope !== undefined ? '不指定范围的，保留日常权限，不能直接划转工作或更正全局历史' : null
      ],
    };
  },
  run: x => {
    const p = x.p, s = x.s, sy = x.S, q = s.people[p.personId], was = x.c.s.people[p.personId], name = str(p.name), changed: string[] = [];
    const day = (d: Day | null | undefined) => (d ? sy.date(d) : '未填写');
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
    if ((p.max ?? was.max) !== was.max) {
      changed.push(`每天最多投入：${was.max}% → ${p.max}%`);
      q.max = p.max ?? was.max;
    }
    regroup(q, p, x.today, was.max);
    const moved = movedGroups(was, q, x.today), text0 = joinText(sy, was, x.today), text1 = joinText(sy, q, x.today);
    const arranged = !same(rowsFrom({ ...was, max: q.max }, x.today), rowsFrom(q, x.today));
    if (arranged) {
      changed.push(was.joins || q.joins && rowsFrom(q, x.today).length > 1 ? `所属组：${text0} → ${text1}` : `所属组：${was.groupId ? sy.group(was.groupId) : '未分组'} → ${
        (l => (l.length ? `${sy.group(l[0].groupId)}${l[0].from && l[0].from > x.today ? `（${sy.date(l[0].from)}起）` : ''}` : '未分组'))(rowsFrom(q, x.today).filter((j) => !j.to))
      }`);
      // 刚加入、还没分组的人等的就是这一句。通知插件按“你已分到”开头分类，别改
      if (moved.in.length && !groupsFrom(was, x.today).length) x.tell(q.id, `你已分到${moved.in.map((g) => sy.group(g)).join('、')}`, { page: 'home', params: {} });
      else if (moved.in.length || moved.out.length) x.tell(q.id, `你的所属组已调整：${text1}`, personLink(q.id));
      x.tell([...moved.in, ...moved.out].flatMap((g) => headsTold(s, g)).filter((i) => i !== q.id), `${q.name}的所属组已调整：${text1}`, personLink(q.id));
    }
    if (rowsFrom(q, x.today).length) delete q.apart;
    else if (p.apart !== undefined && !!p.apart !== !!was.apart) {
      changed.push(p.apart ? '确定不分组' : '取消“不分组”');
      if (p.apart) q.apart = true;
      else delete q.apart;
    }
    for (const [key, label] of [['joinOn', '到岗日'], ['leaveOn', '最后在职日']] as const) {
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
    if (!q.roles.includes('开发经理')) delete q.scope;
    if (p.scope !== undefined && !same(p.scope, was.scope)) {
      if (p.scope === null) delete q.scope;
      else q.scope = p.scope as Person['scope'];
      changed.push(`管理的组：${scopeText(sy, was.scope)} → ${scopeText(sy, q.scope)}`);
      x.tell(q.id, `你管理的组已调整为：${scopeText(sy, q.scope)}`, { page: 'team', params: {} });
    }
    if ((p.active ?? was.active) !== was.active) {
      changed.push(p.active ? '恢复到人员名单' : '移出人员名单');
      q.active = !!p.active;
      if (q.active) delete q.offOn;
      else q.offOn = x.today;
    }
    x.focus = [q.id];
    x.link = personLink(q.id);
    x.title = changed.length ? `已更新人员信息：${q.name}` : '内容未变化';
    changed.forEach((text) => x.line(text));
    if (!changed.length) return;
    if (moved.in.length && q.joinOn && q.joinOn > x.today)
      x.line(`${moved.out.length ? `今日起不再计入${moved.out.map((g) => sy.group(g)).join('、')}，` : ''}${sy.date(q.joinOn)}起计入${moved.in.map((g) => sy.group(g)).join('、')}，在此之前不计入任何组`, 1);
    if (levelOf(was) !== levelOf(q) && was.active && q.active) x.line(`权限等级：${levelOf(was)} 级 → ${levelOf(q)} 级`, 1);
    if (arranged || (p.max ?? was.max) !== was.max) x.line('今日以前的人力记录不变', 9);
    const gone = p.active === false && was.active, led = ledBy(x.c.s, q.id).map((g) => g.id);
    if (gone) dropHeads(x, q, led);
    else dropHeads(x, q, led.filter((g) => !homesOn(q, x.today).includes(g) && moved.out.includes(g)));
    term(s, q, x.today);
    for (const g of led.filter((i) => s.groups[i].headTo?.[q.id] && s.groups[i].headTo![q.id] !== x.c.s.groups[i].headTo?.[q.id]))
      x.line(`${q.name}在${sy.group(g)}的${s.groups[g].leadId === q.id ? '组长' : '副组长'}职务到 ${sy.date(s.groups[g].headTo![q.id])}为止`, 1);
    tellLost(x, was, q);
    const open = gone ? openOf(s, q.id) : strandedIn(s, q, moved.out);
    for (const g of B.uniq(open.map((t) => t.groupId))) {
      const n = open.filter((t) => t.groupId === g).length;
      x.line(`${sy.group(g)}有 ${n} 项任务等待接手`, 1);
      x.tell(
        headsTold(s, g).filter((i) => i !== q.id),
        `${q.name}${gone ? '已移出人员名单' : `已离开${sy.group(g)}`}，仍有 ${n} 项未完成任务等待接手`,
        personLink(q.id),
        `为${q.name}的 ${n} 项未完成任务换人`
      );
    }
    tellPart(x, was, q);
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
/** 补任组长、跨组调整找谁：管这个组的开发经理，没有就管理员 */
const chiefsOf = (s: State, gid: Id): Id[] => {
  const l = byRole(s, '开发经理').filter((i) => oversees(s.people[i], gid));
  return l.length ? l : byRole(s, '管理员');
};
/** 新进这个组默认填多少：按人数的组不看个人投入；其余一半，不超过还没分出去的 */
export const shareFor = (g: Pick<Group, 'mode'> | null | undefined, q: Person, from: Day): number => (g?.mode === '人数' ? 0 : suggestShare(q, from));
export const isMain = (s: State, gid: Id, me: Person | null) => !!me && s.groups[gid].leadId === me.id && isHead(s, gid, me.id);
/** 让他进组。以前挂过名、早就不算数的职务不跟着回来 */
const joinTeam = (x: Run<unknown>, gid: Id, q: Person, ratio: number, from: Day | null) => {
  const g = x.s.groups[gid];
  if (headIds(g).includes(q.id) && !isHead(x.s, gid, q.id)) {
    noTerm(g, q.id);
    if (g.leadId === q.id) g.leadId = null;
    g.deputyIds = g.deputyIds?.filter((i) => i !== q.id);
    if (!g.deputyIds?.length) delete g.deputyIds;
  }
  enter(q, gid, ratio, from, x.today);
};
/** 职务没到期的，还没到岗的也在内 */
const serving = (g: Group, today: Day): Group => {
  const on = (i: Id) => (g.headTo?.[i] ?? END) >= today;
  return { ...B.clone(g), leadId: g.leadId && on(g.leadId) ? g.leadId : null, deputyIds: (g.deputyIds ?? []).filter(on) };
};
export const groupEdit = def('group.edit', {
  in: {
    groupId: ref('groups'),
    name: text(),
    kind: fill(oneOf(...KINDS), '请选择组的类别'),
    mode: fill(oneOf(...MODES), '请选择管理方式'),
    headcount: num(0, 999),
    /** 以后哪天起变成几个人 */
    heads: many(obj({ from: fill(day, '请选择日期'), count: fill(num(0, 999), '请填写人数') }), 50),
    leadId: ref('people'),
    deputyIds: many(ref('people'), 20),
    /** 新进组的人：投入多少 */
    members: many(obj({ personId: must(ref('people')), ratio: num(0, 100), from: day }), 200)
  },
  name: (_, p) => (p.groupId ? '编辑组' : '新建组'),
  need: 3,
  groups: (_c, p) => [p.groupId],
  deny: (c, p, me) => (
    !p.groupId ? (isChief(me) ? null : '新建组由开发经理或管理员办理')
      : isMain(c.s, p.groupId, me) || isChief(me, p.groupId) ? null
      : '管理方式和副组长由正组长、开发经理或管理员调整。副组长可添加或移除成员、维护部件关联'
  ),
  form: (c, p, _sy, me) => {
    const g = p.groupId ? serving(c.s.groups[p.groupId], c.today) : null;
    return {
      title: g === null ? '新建组' : `编辑组：${g.name}`,
      vals: g
        ? {
          name: g.name, kind: g.kind, mode: g.mode, headcount: headcountOn(g, c.today), heads: (g.heads || []).filter((h) => h.from > c.today),
          leadId: g.leadId, deputyIds: g.deputyIds!.filter((i) => c.s.people[i].active), members: [] as { personId: Id; ratio: number; from: Day | null }[]
        }
        : { name: '', kind: '开发' as const, mode: '名单' as const, headcount: 0, heads: [], leadId: null, deputyIds: [], members: [] },
      opts: {
        kinds: KINDS,
        modes: MODES,
        /** 能不能换正组长 */
        mayLead: isChief(me, g?.id),
        people: B.list(c.s.people).filter((q) => q.active && !(q.leaveOn && q.leaveOn < c.today)).map((q) => ({
          id: q.id, name: q.name, in: !!g && homesOn(q, c.today).includes(g.id), groups: groupsFrom(q, c.today).map((i) => c.s.groups[i].name), ratio: suggestShare(q, c.today),
          free: spare(q, c.today)
        }))
      },
      note: '按名单管理：任务分配到具体成员。按人数管理：仅填写总人数，任务只安排人数'
    };
  },
  check: (c, p, sy, me) => {
    const g = p.groupId ? serving(c.s.groups[p.groupId], c.today) : undefined, lead = p.leadId ? c.s.people[p.leadId] : undefined;
    const deputies = p.deputyIds ?? g?.deputyIds ?? [], ids = B.uniq([...(p.leadId ? [p.leadId] : []), ...deputies]), rows = new Map((p.members ?? []).map((m) => [m.personId, m]));
    const cap = (id: Id) => {
      const q = c.s.people[id], at = rows.get(id), from = at?.from ?? c.today, free = spare(q, from);
      return at?.ratio != null && at.ratio > free && !homesOn(q, c.today).includes(g?.id ?? '')
        ? err(`members.${id}`, `${q.name}已有 ${q.max - free}% 约定给其他组，本组最多 ${free}%`) : null;
    };
    const leadChanged = (p.leadId ?? null) !== (g?.leadId ?? null), tasks = g ? B.list(c.s.tasks).filter((t) => t.groupId === g.id && isOpen(t)) : [];
    return {
      errors: [
        V.text(p.name, 'name', '请填写组名', 40, g?.name),
        B.list(c.s.groups).some((k) => k.id !== p.groupId && k.name === str(p.name)) ? err('name', '已有同名的组，请更换名称') : null,
        p.kind ? null : err('kind', '请选择组的类别'),
        p.mode ? null : err('mode', '请选择管理方式'),
        p.mode === '人数' && !(number(p.headcount, 0, 999) && p.headcount > 0) ? err('headcount', '请填写总人数') : null,
        p.mode === '人数' && Math.round((p.headcount ?? 0) * 10) !== (p.headcount ?? 0) * 10 ? err('headcount', '人数最多保留一位小数') : null,
        ...(p.heads ?? []).map((h) => (h.from && h.from <= c.today ? err('heads', '以后的人数须从明日起') : null)),
        g && leadChanged && !isChief(me, g.id) ? err('leadId', '更换正组长由开发经理或管理员办理') : null,
        !p.leadId && (!g || g.leadId) ? err('leadId', '请选择正组长') : null,
        leadChanged && lead && !onJob(lead, c.today) ? err('leadId', '组长须为在职人员') : null,
        p.leadId && deputies.includes(p.leadId) ? err('deputyIds', `${c.s.people[p.leadId].name}已是正组长，不能同时担任副组长`) : null,
        ...deputies.filter((i) => !g?.deputyIds?.includes(i)).map((i) => (onJob(c.s.people[i], c.today) ? null : err('deputyIds', `${sy.person(i)}不在职，不能担任副组长`))),
        ...B.uniq([...ids, ...rows.keys()]).map(cap),
        g && p.kind !== g.kind && tasks.length ? err('kind', '组内仍有未结束的任务，不能更改类别') : null,
      ],
      warnings: [
        g && p.mode !== g.mode ? p.mode === '人数'
          ? `改为按人数管理后，每天产能以填写的人数为准，不再按成员计算。已点名的 ${tasks.filter((t) => t.people.length).length} 项任务保留人员，新任务只安排人数`
          : `改为按名单管理后，每天产能按成员投入计算。${tasks.filter((t) => !t.people.length && t.state !== '等分配').length} 项只有人数的任务需要点名` : null,
        ...ids.filter((i) => leadChanged || !g?.deputyIds?.includes(i)).flatMap((i) => {
          const q = c.s.people[i], from = groupsFrom(q, c.today).filter((k) => k !== g?.id);
          return homesOn(q, c.today).includes(g?.id ?? '') || !from.length ? [] : [`${q.name}仍保留在${from.map((k) => sy.group(k)).join('、')}的成员关系和投入`];
        })
      ]
    };
  },
  run: x => {
    const p = x.p, s = x.s, sy = x.S, old = p.groupId ? s.groups[p.groupId] : undefined, id: Id = old?.id ?? x.id('g'), was = old && serving(old, x.today);
    const deputies = B.uniq(p.deputyIds === undefined ? was?.deputyIds ?? [] : p.deputyIds ?? []);
    const { heads: _h, deputyIds: _d, headTo: _t, ...rest } = old ?? {} as Partial<Group>;
    const g: Group = {
      ...rest,
      id,
      name: str(p.name),
      kind: p.kind,
      mode: p.mode,
      leadId: p.leadId || null,
      ...manned(old, p.mode, p.headcount ?? 0, p.heads, x.today),
      ...deputies.length ? { deputyIds: deputies } : {}
    };
    x.newId = id;
    x.link = { kind: 'group', id };
    const rows = new Map((p.members ?? []).map((m) => [m.personId, m])), ids = B.uniq([...(g.leadId ? [g.leadId] : []), ...deputies, ...rows.keys()]);
    const fresh = ids.filter((i) => !homesOn(s.people[i], x.today).includes(id) && onJob(s.people[i], x.today));
    if (was && same({ ...was, headTo: 0, heads: was.heads ?? [] }, { ...g, headTo: 0, deputyIds: deputies, heads: g.heads ?? [] }) && !fresh.length) {
      x.title = '内容未变化';
      return;
    }
    s.groups[id] = { ...g, leadId: null };
    delete s.groups[id].deputyIds;
    for (const i of fresh) joinTeam(x, id, s.people[i], rows.get(i)?.ratio ?? shareFor(g, s.people[i], x.today), rows.get(i)?.from ?? null);
    s.groups[id] = g;
    // 重新任命的从现在算起；预约了离组的，还是到那天为止
    for (const i of headIds(g)) term(s, s.people[i], x.today);
    x.focus = fresh;
    x.title = `${old ? '已更新组信息' : '已新建组'}：${g.name}`;
    const said = (i: Id) => {
      const j = rowsFrom(s.people[i], x.today).find((k) => k.groupId === id);
      return `${sy.person(i)}${j && g.mode === '名单' ? `（投入 ${j.ratio}%${j.from && j.from > x.today ? `，${sy.date(j.from)}起` : ''}）` : ''}`;
    };
    if (was?.leadId !== g.leadId && (was || g.leadId)) x.line(`组长：${was ? `${was.leadId ? sy.person(was.leadId) : '未指定'} → ` : ''}${g.leadId ? sy.person(g.leadId) : '未指定'}`);
    const wasDeputies = was?.deputyIds ?? [], up = deputies.filter((i) => !wasDeputies.includes(i)), down = wasDeputies.filter((i) => !deputies.includes(i));
    if (up.length || down.length) x.line(`副组长：${wasDeputies.map(sy.person).join('、') || '无'} → ${deputies.map(sy.person).join('、') || '无'}`);
    if (fresh.length) x.line(`新加入本组：${fresh.map(said).join('、')}`, 1);
    if (g.mode === '人数' && fresh.length) x.line('按人数管理，加入成员不改变总人力', 2);
    // 撤了职的还是组员，投入和任务都不动
    const out = [...down, ...(was?.leadId && was.leadId !== g.leadId && !deputies.includes(was.leadId) ? [was.leadId] : [])].filter((i) => homesOn(s.people[i], x.today).includes(id));
    if (out.length) x.line(`${out.map(sy.person).join('、')}仍为本组成员，投入和任务不变`, 2);
    if (g.leadId && g.leadId !== was?.leadId) x.tell(g.leadId, `你已成为${g.name}的组长`, x.link);
    for (const i of up) x.tell(i, `你已成为${g.name}的副组长`, x.link);
    for (const i of out) x.tell(i, `你不再担任${g.name}的${i === was?.leadId ? '组长' : '副组长'}，仍为本组成员`, x.link);
    if (was && (up.length || down.length || g.leadId !== was.leadId))
      x.tell([...(g.leadId === was.leadId && g.leadId ? [g.leadId] : []), ...deputies.filter((i) => !up.includes(i))], `${g.name}的正副组长已调整：${[g.leadId, ...deputies].filter((i) => !!i).map((i) => sy.person(i)).join('、')}`, x.link);
    // 管理方式、人数一改，产能就变了：保存以前看得到，记录里也查得到
    x.after(c => {
      const day = c.cal.from(x.today),
        had = was ? x.c.gcap(id, day) : 0,
        cap = c.gcap(id, day),
        text = was && had !== cap ? `每天产能 ${B.num(had / 100)} 人 → ${B.num(cap / 100)} 人` : '';
      x.line(text, 1);
      x.log('group', id, `${was ? '更新组信息' : '新建组'}：${g.name}${text && `，${text}`}`);
    });
    // 只管几个组的开发经理新建的组，算他管的
    const me = x.by ? s.people[x.by] : null;
    if (!was && me && Array.isArray(me.scope)) me.scope = [...me.scope, id];
  },
});

/** 组里加人、改投入、移出。只动这一个组，别的组的安排不碰 */
export const groupMember = def('group.member', {
  in: {
    groupId: must(ref('groups')),
    personId: fill(ref('people'), '请选择人员'),
    /** 每天投入多少 */
    ratio: num(0, 100),
    /** 从哪天起按这个投入，不写就是今天 */
    from: day,
    /** 最后在组日，写了就是移出 */
    last: day,
    out: flag
  },
  name: (c, p) => (p.out ? '移出本组' : p.personId && B.pick(c.s.people, p.personId) && groupsFrom(c.s.people[p.personId], c.today).includes(p.groupId!) ? '调整本组投入' : '添加成员'),
  need: 3,
  groups: (_c, p) => [p.groupId],
  form: (c, p, sy) => {
    const g = c.s.groups[p.groupId], q = p.personId ? c.s.people[p.personId] : null, now = q && rowsFrom(q, c.today).find((j) => j.groupId === g.id);
    return {
      title: p.out ? `移出${g.name}：${sy.person(p.personId ?? null)}` : now ? `调整投入：${q!.name}` : `添加成员：${g.name}`,
      now: q ? [`当前：${joinText(sy, q, c.today)}`] : [],
      vals: { personId: p.personId ?? null, ratio: now ? now.ratio : q ? shareFor(g, q, c.today) : HALF, from: c.today, last: p.out ? c.today : null, out: !!p.out, reason: '' },
      opts: {
        mode: g.mode,
        in: !!now,
        max: q ? (now ? now.ratio + spare(q, c.today) : spare(q, c.today)) : 100,
        people: B.list(c.s.people).filter((k) => k.active && !(k.leaveOn && k.leaveOn < c.today) && !groupsFrom(k, c.today).includes(g.id)).map((k) => ({
          id: k.id, name: k.name, groups: groupsFrom(k, c.today).map((i) => c.s.groups[i].name), ratio: shareFor(g, k, c.today), free: spare(k, c.today)
        }))
      },
      note: g.mode === '人数' ? '本组按人数管理，成员不改变总人力' : p.out ? '最后在组日当天仍计入本组' : ''
    };
  },
  check: (c, p, sy) => {
    const g = c.s.groups[p.groupId], q = p.personId ? c.s.people[p.personId] : null;
    if (!q) return { errors: [err('personId', '请选择人员')] };
    const inside = groupsFrom(q, c.today).includes(g.id);
    if (p.out) {
      const last = p.last ?? c.today, left = B.list(c.s.tasks).filter((t) => isOpen(t) && t.groupId === g.id && t.people.includes(q.id));
      return {
        errors: [
          inside ? null : err('personId', `${q.name}不在${g.name}`),
          B.isDate(last) && last >= B.addDays(c.today, -1) ? null : err('last', '最后在组日最早为昨日'),
          g.leadId === q.id && isHead(c.s, g.id, q.id) ? err('personId', `${q.name}是${g.name}的正组长，请先由开发经理或管理员更换组长`) : null
        ],
        warnings: [left.length && last < c.today ? `${q.name}在本组仍有 ${left.length} 项未完成任务，离组后停止推进，等待接手` : null, ...(k => (quit(k, g.id, B.addDays(last, 1), c.today), [...partNotes(c, sy, q, k), ...tempNotes(sy, q, k, c.today)]))(B.clone(q))]
      };
    }
    const next = B.clone(q), from = p.from ?? c.today;
    if (B.isDate(from) && p.ratio != null) putShare(next, g.id, p.ratio, from, c.today);
    const wrong = p.ratio == null ? null : joinErrs(sy, next, c.today, 'ratio', q), most = B.sum(rowsFrom(q, from).filter((j) => j.groupId === g.id), (j) => j.ratio) + spare(q, from);
    return {
      errors: [
        q.active && !(q.leaveOn && q.leaveOn < c.today) ? null : err('personId', `${q.name}不在职`),
        p.ratio == null ? err('ratio', '请填写投入') : null,
        B.isDate(from) && from >= c.today ? null : err('from', '最早从今日起'),
        wrong && !clashes(next, c.today).length ? wrong : wrong ? err('ratio', `${q.name}已有投入约定给其他组，本组最多 ${Math.max(0, most)}%。需要调整其他组的，由开发经理或管理员办理`) : null,
        inside && same(rowsFrom(next, c.today), rowsFrom(q, c.today)) ? err('ratio', '内容未变化，无需保存') : null
      ],
      warnings: tempNotes(sy, q, next, c.today)
    };
  },
  run: x => {
    const p = x.p, s = x.s, sy = x.S, g = s.groups[p.groupId], q = s.people[p.personId], inside = groupsFrom(q, x.today).includes(g.id), first = !groupsFrom(q, x.today).length;
    x.focus = [q.id];
    x.link = { kind: 'group', id: g.id };
    if (p.out) {
      const last = p.last ?? x.today, was = B.clone(q);
      quit(q, g.id, B.addDays(last, 1), x.today);
      x.title = `已移出${g.name}：${q.name}，最后在组日 ${sy.date(last)}`;
      x.line(rowsFrom(q, x.today).length ? `其余安排不变：${joinText(sy, q, x.today)}` : '目前不在任何组', 1);
      // 最后在组日当天还是副组长
      if (last < x.today) dropHeads(x, q, [g.id]);
      else if (isHead(s, g.id, q.id)) x.line(`${q.name}的副组长职务到 ${sy.date(last)}为止`, 1);
      term(s, q, x.today);
      tellLost(x, was, q);
      const left = last < x.today ? B.list(s.tasks).filter((t) => isOpen(t) && t.groupId === g.id && t.people.includes(q.id)) : [];
      if (left.length) {
        x.line(`${left.length} 项任务等待接手`, 1);
        x.tell(headsTold(s, g.id), `${q.name}已离开${g.name}，${left.length} 项未完成任务等待接手`, personLink(q.id), `为${q.name}的 ${left.length} 项未完成任务换人`);
      }
      tellPart(x, was, q);
      x.tell(q.id, `你在${g.name}的最后在组日为 ${sy.date(last)}`, personLink(q.id));
      x.log('person', q.id, `移出${g.name}：${q.name}，最后在组日 ${sy.date(last)}`);
      return;
    }
    if (inside) putShare(q, g.id, p.ratio!, p.from ?? x.today, x.today);
    else joinTeam(x, g.id, q, p.ratio!, p.from && p.from > x.today ? p.from : null);
    term(s, q, x.today);
    const when = p.from && p.from > x.today ? `，${sy.date(p.from)}起` : '';
    x.title = inside ? `已调整${q.name}在${g.name}的投入：${p.ratio}%${when}` : `已添加${g.name}成员：${q.name}${g.mode === '人数' ? '' : `，投入 ${p.ratio}%`}${when}`;
    x.line(joinText(sy, q, x.today));
    x.tell(q.id, first ? `你已分到${g.name}` : `你在${g.name}的投入为 ${p.ratio}%${when}`, first ? { page: 'home', params: {} } : personLink(q.id));
    x.log('person', q.id, inside ? `调整${q.name}在${g.name}的投入：${p.ratio}%${when}` : `添加${g.name}成员：${q.name}，投入 ${p.ratio}%${when}`);
  },
});
/** 从哪天起在这个组投入多少，别的组的不动 */
function putShare(q: Person, gid: Id, ratio: number, from: Day, today: Day) {
  const rows = rowsFrom(q, today), own = rows.filter((j) => j.groupId === gid), to = own.at(-1)?.to;
  const kept = own.flatMap((j) => ((j.from || '') < from ? [{ ...j, to: j.to && j.to < from ? j.to : B.addDays(from, -1) }] : []));
  relay(q, [...rows.filter((j) => j.groupId !== gid), ...kept, { groupId: gid, from, ...to ? { to } : {}, ratio }], today);
}
export const groupRemove = def('group.remove', {
  in: { groupId: must(ref('groups')) },
  name: '删除组',
  need: 4,
  deny: (_c, p, me) => (isChief(me, p.groupId) ? null : '删除组由开发经理或管理员办理'),
  gate: (c, p) => {
    const id = p.groupId, s = c.s, n = B.list(s.tasks).filter((t) => t.groupId === id || t.segs.some((g) => g.groupId === id)).length;
    return n ? `该组有 ${n} 项任务或历史投入，删除会丢失归属。不再使用的，请移出成员并保留`
      : B.list(s.others).some((o) => o.groupId === id) || B.list(s.shifts).some((k) => k.full.some((r) => r.groupId === id)) ? '该组已登记需求外工作或全量测试，不能删除'
      : B.list(s.loans ?? {}).some((l) => l.fromId === id || l.groupId === id) || B.list(s.people).some((q) => q.temps?.some((t) => t.groupId === id || t.outs.some((o) => o.groupId === id))) ? '该组有借调或临时支援记录，不能删除'
      : B.list(s.hands ?? {}).some((h) => h.fromId === id || h.toId === id) || B.list(s.tasks).some((t) => t.fixGroupId === id) ? '该组有转交记录或后续返修职责，不能删除'
      : B.list(s.people).some((q) => joinsOf(q).some((j) => j.groupId === id && (j.from || q.joinOn || '') < c.today)) ? '该组有成员的在组记录，删除会丢失历史。请移出成员并保留'
      : null;
  },
  form: (c, p) => ({ title: `删除组：${c.s.groups[p.groupId].name}`, now: ['该组没有任务和历史投入，删除后不能恢复'] }),
  run: x => {
    const id = x.p.groupId, name = x.s.groups[id].name;
    for (const q of B.list(x.s.people)) {
      if (groupsFrom(q, x.today).includes(id)) {
        q.joins = joinsOf(q).filter((j) => j.groupId !== id);
        settle(q, x.today);
      }
      if (Array.isArray(q.scope)) q.scope = q.scope.filter((g) => g !== id);
    }
    for (const k of B.list(x.s.components)) {
      k.devGroups = k.devGroups.filter((g) => g !== id);
      k.testGroups = k.testGroups.filter((g) => g !== id);
    }
    delete x.s.groups[id];
    x.title = `已删除组：${name}`;
    x.link = { page: 'team', params: {} };
    x.log('group', id, `删除组：${name}`);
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
    hit.length ? `请假期间有 ${hit.length} 项任务会顺延：${hit.map((id) => sy.taskFull(id)).join('、')}。可能延误的任务请换人` : null,
    twin ? `与已登记的请假（${sy.range(twin.from, twin.to)}）重叠` : null,
    // 2.1 用请假记借调，只扣人不加人。老的照旧有效，不再新增
    why.includes('借调') ? '借调请改用“安排借调”登记，调入的组才会增加人力' : null,
  ];
};
const awayLine = (c: Calc, sy: Say, q: Person) => {
  const l = homesOn(q, c.today).length ? homesOn(q, c.today) : groupsFrom(q, c.today), named = l.filter((g) => c.s.groups[g].mode !== '人数');
  return !l.length || !q.max ? '不影响组的产能'
    : !named.length ? `${l.map((g) => sy.group(g)).join('、')}按人数管理，请假不影响该组人力`
    : `${named.map((g) => `${sy.group(g)}在此期间每天减少 ${c.share(q.id, g, c.today) || q.max}% 的单人投入`).join('；')}`;
};
const tellLead = (x: Run, q: Person, from: Day, to: Day, hit: Id[]) => {
  if (!hit.length) return;
  x.line(`${hit.length} 项任务顺延：${hit.map((id) => x.S.taskFull(id)).join('、')}`);
  x.tell(
    headsOfPerson(x.s, q.id).filter((i) => i !== q.id),
    `${q.name}在 ${x.S.range(from, to)}请假，期间的 ${hit.length} 项任务顺延`,
    personLink(q.id),
    `确认${q.name}请假期间的 ${hit.length} 项任务是否换人`
  );
};
const WHYS = ['年假', '病假', '事假', '调休', '培训'];
/** 请假动到他所在的任一个组；还没选人的，带着组的先能打开 */
const ofLeave = (c: Calc, p: { personId?: Maybe<Id> }, me: Person | null) => [p.personId ? groupsFrom(c.s.people[p.personId], c.today) : ledBy(c.s, me?.id).map((g) => g.id)];

export const leaveAdd = def('leave.add', {
  in: { personId: fill(ref('people'), '请选择请假人员'), ...LEAVE },
  name: '登记请假',
  need: 3,
  groups: ofLeave,
  form: (c, p) => ({
    title: p.personId ? `登记请假：${c.s.people[p.personId].name}` : '登记请假',
    vals: { personId: p.personId || null, from: p.from || c.today, to: p.to || p.from || c.today, why: '年假', reason: '' },
    opts: {
      people: B.list(c.s.people).filter((q) => q.active).map((q) => ({ id: q.id, name: q.name })),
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
    tellSupport(x, q.id);
    x.log('person', q.id, `登记${q.name}的请假：${x.S.range(from, to)}`);
  },
});
export const leaveEdit = def('leave.edit', {
  in: { ...THAT, from: day, to: day, why: text() },
  name: '调整请假',
  need: 3,
  groups: ofLeave,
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
    tellSupport(x, q.id);
    x.log('person', q.id, `调整${q.name}的请假：${moved ? `${x.S.range(old.from, old.to)} → ${x.S.range(l.from, l.to)}` : '更新说明'}`);
  },
});
export const leaveRemove = def('leave.remove', {
  in: THAT,
  name: '撤销请假',
  need: 3,
  groups: ofLeave,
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
    tellSupport(x, q.id);
    x.log(
      'person', q.id,
      started
        ? `提前结束${q.name}的请假：${x.S.range(old.from, old.to)} → ${x.S.range(l.from, l.to)}`
        : `撤销${q.name}的请假：${x.S.range(old.from, old.to)}`
    );
  },
});

/* ---------- 需求外工作，和机动人力 ---------- */
// 机动人力（kind 是“预留”）只挂在组上，占组的额度。动用就是改小或提前结束，由本组正副组长或开发经理办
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
const word = (o: { kind?: string | null }) => (o.kind === '预留' ? '机动人力' : '需求外工作');
/** 挂在组上的看那个组；挂在人身上的，管得到他任一个组就行 */
const ofOther = (c: Calc, p: OfOther) => (o => [o.personId ? groupsFrom(c.s.people[o.personId], c.today) : o.groupId])(otherOf(c, p));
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
/** 只在一个组的，工作就算在那个组；在几个组的要选，不选就只占他本人的时间 */
const onlyHome = (c: Calc, id: Id): Id | null => (l => (l.length === 1 ? l[0] : null))(groupsFrom(c.s.people[id], c.today));
export const otherAdd = def('other.add', {
  in: { ...OTHER, kind: oneOf('预留'), personId: ref('people'), groupId: ref('groups') },
  name: (_, p) => (p.kind === '预留' ? '登记机动人力' : '登记需求外工作'),
  need: 3,
  groups: (c, p, me) => [p.personId ? groupsFrom(c.s.people[p.personId], c.today) : p.groupId ?? ledBy(c.s, me?.id).map((g) => g.id)],
  load: true,
  form: (c, p) => ({
    vals: {
      name: p.kind === '预留' ? '机动人力' : '',
      personId: null,
      groupId: p.personId ? onlyHome(c, p.personId) : null,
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
        : B.list(c.s.people).filter((q) => q.active && groupsFrom(q, c.today).length).map((q) => ({ id: q.id, name: q.name, groupId: onlyHome(c, q.id), groupIds: groupsFrom(q, c.today) }))
    },
    note: p.kind === '预留' ? '预留的人力占用组的额度。需要动用时，调小人数或提前结束' : '',
  }),
  check: (c, p, sy) => {
    const q = p.personId ? c.s.people[p.personId] : undefined;
    return {
      errors: [
        p.kind === '预留' && p.personId ? err('personId', '机动人力只能按组登记，不能选择人员') : null,
        p.personId ? (q?.active && groupsFrom(q, c.today).length ? p.groupId && !groupsFrom(q, c.today).includes(p.groupId) ? err('groupId', `${q.name}不在${sy.group(p.groupId)}`) : null : err('personId', '请选择组内的在职人员')) : p.groupId ? null : err('groupId', '请选择组或人员'),
        ...otherErrs(c, sy, { ...p, name: p.name ?? '', count: p.count ?? 1 }),
      ],
      needReason: p.from && p.from < c.today ? '开始日期早于今日，请填写原因' : ''
    };
  },
  run: x => {
    const p = x.p, id = x.id('O'), groupId = p.personId ? p.groupId ?? onlyHome(x.c, p.personId) : p.groupId ?? null;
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
    if (o.kind) x.tell(headsTold(x.s, groupId), `已为${x.S.group(groupId)}登记机动人力：${amount(x.c, x.S, o)}`, x.link);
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
  name: (c, p) => (B.pick(c.s.others, p.otherId)?.kind === '预留' ? '调整或动用机动人力' : '调整需求外工作'),
  need: 3,
  groups: ofOther,
  load: true,
  gate: otherGate,
  form: (c, p, sy) => {
    const o = otherOf(c, p), started = o.from < c.today;
    return {
      title: `${o.kind === '预留' ? '调整或动用机动人力' : '调整需求外工作'}：${o.name}`,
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
    const used = o.kind === '预留' && (less(o) < less(was) || o.to < was.to), title = used ? '动用机动人力' : `调整${word(o)}`;
    x.title = `已${title}：${o.name}`;
    x.line(`${amount(x.c, x.S, was)} → ${amount(x.c, x.S, o)}`);
    x.log('other', o.id, `${title}“${o.name}”：${amount(x.c, x.S, was)} → ${amount(x.c, x.S, o)}`);
    x.tell(o.personId ?? (o.kind ? headsTold(x.s, o.groupId) : null), `${word(o)}已调整：${o.name}，${amount(x.c, x.S, o)}`, x.link);
  },
});
export const otherRemove = def('other.remove', {
  in: { otherId: must(ref('others')) },
  name: (c, p) => ((B.pick(c.s.others, p.otherId)?.from ?? c.today) < c.today ? '提前结束' : '删除'),
  need: 3,
  groups: ofOther,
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
    x.tell(o.personId ?? (o.kind ? headsTold(x.s, o.groupId) : null), `${word(o)}已${started ? '提前结束' : '删除'}：${o.name}`, x.link);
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
