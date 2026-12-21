import type { Identity, Leave, Parallel, Person, Role, Sourced } from '../../core/model.ts';
import { freeSoon } from '../../core/capacity.ts';
import { effectiveLevel, effectiveRoleLevels, effectiveRoles, newPersonId, roleLevel, toolRole, toolRoles, type AccountRules } from '../../core/role-levels.ts';
import { previousCivilDay } from '../../core/calendar.ts';
import type { Entry } from '../../data/store.ts';
import { requireIdentity, findPerson } from '../auth.ts';
import { badRequest, invalid, missing } from '../errors.ts';
import { dateValue, numeric, percentValue, personDaysValue, readJson, textValue, type RequestContext } from '../http.ts';
import { ensureRequiredLevels, isConfigAdmin, leaveNote, requirePermission } from '../permissions.ts';
import { fieldChanges, reasonText, writeBase, type Body, type Draft } from '../write.ts';
import { overloads } from '../../core/pool-impact.ts';
import { pendingIntakes } from '../../core/intake.ts';
import { refuseOwnIntake } from './intake.ts';
import type { View } from '../views.ts';

export function roleList(value: unknown, legacy = false): Role[] {
  if (!Array.isArray(value) || value.some((role) => typeof role !== 'string')) return badRequest('工具角色必须是列表');
  if (value.some((role) => !toolRoles.includes(role) && !(legacy && role === '版本经理'))) invalid('工具角色包含未知角色');
  return [...new Set((value as Role[]).map(toolRole))];
}

function poolValue(value: unknown, allowNone: boolean): Person['pool'] {
  if (value === '开发' || value === '测试' || (allowNone && value === '不占池')) return value;
  return invalid(allowNone ? '所在组请填开发、测试或不分组' : '所在组请填开发或测试');
}

function draftFields(body: Body, writable: string[]): Body {
  const values: Body = {};
  const dates = ['joinDate', 'leaveDate', 'from', 'to'];
  for (const [key, value] of Object.entries(body)) {
    if (['baseVersion', 'reason', 'id'].includes(key)) continue;
    if (!writable.includes(key)) badRequest(`不能在这个接口设置 ${key}`);
    if (dates.includes(key)) values[key] = dateValue(value, key) ?? null;
    else if (key === 'roles') values[key] = roleList(value);
    else if (key === 'personDays') values[key] = numeric(value, '总人天');
    else if (key === 'pct') values[key] = percentValue(value);
    else values[key] = textValue(value, key) ?? null;
  }
  return values;
}

function editableDates(old: Leave | Parallel | undefined, next: Leave | Parallel, changed: Body, today: string): void {
  if (!next.from || !next.to || next.from > next.to) invalid('开始和结束日期必填，结束日期不能早于开始日期');
  if (old && old.from <= today && Object.keys(changed).some((key) => key !== 'to')) {
    invalid('已经开始的记录只能改结束日期，请改结束日期');
  }
}

type ConfigAdminChange = 'becomes' | 'stays' | 'stops' | 'no';

function personDraft(view: View, who: Person, body: Body, id: string | undefined, rules: AccountRules | undefined)
  : (Draft & { withheld: { role: string; level: number }[]; configAdmin?: ConfigAdminChange }) | undefined {
  const values = draftFields(body, ['name', 'empNo', 'pool', 'group', 'poolId', 'pct', 'joinDate', 'leaveDate', 'roles']);
  const existing = id ? view.state.people.get(id)?.value : undefined;
  if (id && !existing) return missing('人员不存在');
  if (rules && (values.roles as Role[] | undefined)?.includes('管理员')) invalid('管理员只由配置 admins 给');
  if (existing && Object.hasOwn(values, 'roles')) {
    // 两边不看顺序，“版本经理”按开发经理比：一样的不写这一项。库里存着的看板不认识的值（统一账号模式另有“管理员”）
    // 不算改，改了的原样接在最后（2.3、8.2 节，D-168 ③、D-172）
    const kept = existing.roles.filter((role) => !toolRoles.includes(toolRole(role)) || (rules && role === '管理员'));
    const now = values.roles as Role[];
    const was: Role[] = existing.roles.filter((role) => !kept.includes(role)).map(toolRole);
    if (new Set(now).size === new Set(was).size && now.every((role) => was.includes(role))) delete values.roles;
    else values.roles = [...now, ...kept];
  }
  const merged = { ...existing, ...values };
  const poolId = textValue(merged.poolId, '所在组');
  const group = poolId ? view.state.pools.get(poolId)?.value : undefined;
  if (poolId && !group) return invalid('组不存在');
  const pool = group?.category ?? (view.pooled ? '不占池' : poolValue(merged.pool, true));
  const name = textValue(merged.name, '姓名');
  if (!name) return invalid('姓名必填');
  const empNo = textValue(merged.empNo, '工号');
  let configAdmin: ConfigAdminChange | undefined;
  if (rules) {
    // 统一账号模式改已有人员的工号要 5 级（2.3 节，D-166）
    if (existing && Object.hasOwn(values, 'empNo') && (empNo ?? undefined) !== (existing.empNo ?? undefined)) {
      requirePermission(who, 'empNo', '改已有人员的工号');
      // 预览写明会不会因此变成配置管理员，或不再是（5.26 节，D-172）
      const was = isConfigAdmin(existing, rules);
      const will = isConfigAdmin({ ...existing, empNo }, rules);
      configAdmin = was ? will ? 'stays' : 'stops' : will ? 'becomes' : 'no';
    }
  }
  const key = existing?.id ?? newPersonId((taken) => view.state.people.has(taken), empNo, name);
  let roles = (merged.roles as Role[] | undefined) ?? (pool === '不占池' ? [] : [pool]);
  // 池的默认角色绕不过门槛：不到 5 级加人，达到 join.approveFromLevel 的不给（2.3 节）
  const levels = effectiveRoleLevels(view.state.roleLevels, rules);
  const withheld = rules && !existing && !values.roles && roleLevel(who.roles, (who as Partial<Identity>).roleLevels ?? levels) < 5
    ? roles.filter((role) => levels[toolRole(role)] >= rules.approveFromLevel) : [];
  roles = roles.filter((role) => !withheld.includes(role));
  const person: Person = { ...merged, id: key, name, empNo, pool, poolId, pct: merged.pct as number | undefined ?? 100, roles };
  if (person.joinDate && person.leaveDate && person.joinDate > person.leaveDate) invalid('离组日期不能早于进组日期');
  if ([...view.state.people.values()].some(({ value }) => value.id !== key && (value.name === name || (empNo && value.empNo === empNo)))) {
    invalid('人员工号或姓名已存在');
  }
  const { pool: legacyPool, group: legacyGroup, ...pooledFields } = person;
  const { pct, poolId: ignoredPool, ...legacyFields } = person;
  const changes = fieldChanges((existing ?? {}) as Body, existing ? values : view.pooled ? pooledFields : legacyFields);
  if (!existing || Object.keys(changes).some((field) => field !== 'roles')) {
    requirePermission(who, 'person', '维护人员');
  }
  if (Object.hasOwn(values, 'roles') && Object.hasOwn(changes, 'roles')) requirePermission(who, 'roles', '改工具角色');
  ensureRequiredLevels([...view.state.people.values()].flatMap(({ value }) => value.id === key ? [] : [value]).concat(person), view.state.roleLevels, rules);
  if (!Object.keys(changes).length) return undefined;
  const pastDateChanged = ['joinDate', 'leaveDate'].some((field) => {
    const change = changes[field] as (string | null)[] | undefined;
    return change?.some((date) => date && date < view.today);
  });
  return { kind: 'person.upsert', target: { type: 'person', id: key }, payload: changes, reason: reasonText(body, !!pastDateChanged),
    withheld: withheld.map((role) => ({ role: toolRole(role), level: levels[toolRole(role)] })), configAdmin };
}

export async function poolRoute(ctx: RequestContext, soonLimit?: number): Promise<Body | undefined> {
  const [resource, group, parameter] = ctx.path;
  if (resource !== 'pool') return undefined;
  if (ctx.request.method === 'GET' && !group) {
    const month = ctx.url.searchParams.get('month') ?? ctx.view.today.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return badRequest('月份请写成 YYYY-MM');
    const pool = ctx.url.searchParams.get('pool');
    const group = ctx.url.searchParams.get('group');
    const days = [...ctx.view.capacity.daily].filter(([day]) => day.startsWith(month)
      && ctx.view.calendar.workdays.idx(day) >= 0 && (month !== ctx.view.today.slice(0, 7) || day >= ctx.view.today));
    return {
      month, workdays: days.length, people: ctx.view.capacity.people.filter((person) =>
        (!pool || pool === person.pool || pool === person.poolId) && (!group || group === person.group)).map((person) => ({
        ...person, level: effectiveLevel(person, ctx.view.state.roleLevels, ctx.accounts), configAdmin: isConfigAdmin(person, ctx.accounts),
        unknownRoles: person.roles.filter((role) => !toolRoles.includes(toolRole(role))),
      })),
      totals: ctx.view.capacity.months.get(month) ?? null,
      leaves: [...ctx.view.state.leaves.values()].filter(({ value }) => value.to >= `${month}-01`)
        .map(({ value }) => ({ ...value, note: leaveNote(ctx.who, value.note),
          overloaded: ctx.view.pooled ? overloads(ctx.view.pooled, ctx.view.state, value.from, value.to).some((entry) =>
            entry.person && [ctx.view.state.people.get(entry.person)?.value.name, entry.person].includes(value.person))
            : ctx.view.capacity.conflicts.some((entry) => entry.type === '人超载' && entry.sources.some((source) => source.sourceId === value.id)) })),
      parallel: [...ctx.view.state.parallel.values()].map(({ value }) => {
        const workdays = ctx.view.calendar.workdays.between(value.from, value.to).length;
        const personDays = value.poolId ? value.personDays / 100 : value.personDays;
        return { ...value, personDays, workdays, perDay: workdays ? value.poolId ? personDays / workdays : Math.ceil(personDays / workdays) : 0 };
      }),
      conflicts: ctx.view.capacity.conflicts,
      freeSoon: freeSoon(ctx.view.capacity.occupations, ctx.view.calendar.workdays, ctx.view.today, soonLimit),
    };
  }
  const method = ctx.request.method;
  if (!group || !['people', 'leaves', 'parallel'].includes(group)
    || !method || !['POST', 'PATCH', 'DELETE'].includes(method)) return undefined;
  if (method === 'DELETE' && group === 'people') return missing('人员使用离组日期维护');
  const actor = requireIdentity(ctx);
  const body = await readJson(ctx.request);
  const id = parameter ?? textValue(body.id, '编号');
  if (method !== 'POST' && !id) return badRequest('请填写要修改的记录编号');
  const type = group === 'people' ? 'person' : group === 'leaves' ? 'leave' : 'parallel';
  let draft: Draft | undefined;
  const change = await ctx.writer({
    actor, baseVersion: writeBase(body), client: ctx.client, preview: ctx.preview,
    targets: id ? [{ type, id }] : undefined,
    async prepare(view) {
      let withheld: { role: string; level: number }[] = [];
      let configAdmin: ConfigAdminChange | undefined;
      draft = undefined;
      if (group === 'people') {
        const made = personDraft(view, actor, body, id, ctx.accounts);
        // 本人给自己改所在池就是办自己的待纳入：还等着纳入的，403（7.21 节）；别的资料照旧能改
        if (made && id === actor.id && ['poolId', 'pool'].some((field) => Object.hasOwn(made.payload, field))) {
          const open = pendingIntakes(view, await ctx.store.listEntries(), ctx.accounts).find((row) => row.person.id === id);
          if (open) refuseOwnIntake(open);
        }
        if (made) ({ withheld, configAdmin, ...draft } = made);
      } else draft = group === 'leaves' ? leaveDraft(view, actor, body, id, method) : parallelDraft(view, actor, body, id, method);
      // withheld：统一账号模式下没给的默认角色，网页回执加一句（5.12 节）；configAdmin：改工号时（5.26 节）
      return { drafts: draft ? [draft] : [], result: { id: draft?.target.id ?? id, ...(withheld.length ? { withheld } : {}),
        ...(configAdmin ? { configAdmin } : {}) } };
    },
  });
  // 预览另写的（5.26 节，8.2 节，D-177）：改已有人员的 roleDiff、move、revert；请假借调的 deductFrom、assignments。
  // 真改人员也带 roleDiff、move（不带 revert）：没点“预览影响”直接保存的，回执照样每项都写（1.1.0 页面对照 P3）
  const saved = () => { const { roleDiff, move } = personPreview(change.before, change.after, draft!, [], ctx.accounts); return { ...roleDiff ? { roleDiff } : {}, ...move ? { move } : {} }; };
  const extra = !draft || method === 'DELETE' ? {} : !ctx.preview ? group === 'people' && method === 'PATCH' ? saved() : {}
    : group === 'people' ? method === 'PATCH' ? personPreview(change.before, change.after, draft, await ctx.store.listEntries(), ctx.accounts) : {}
      : group === 'leaves' ? leavePreview(change.after, draft.target.id) : {};
  return { ...change.result, ...extra, dataVersion: change.version, notices: change.notices, impact: change.impact };
}

/** 首页“要你处理的”里按工具角色给的几类（5.11 节）；组长那几类按“是不是某个池的组长”给，不随角色变（W-03）。 */
const roleHome: Partial<Record<Role, string[]>> = {
  开发经理: ['等确认排期', '到期的封版检查', '等确认发布', '预计赶不上', '各组排多了', '当前班次'],
  测试经理: ['还没定组的测试任务', '测试组排多了', '测试没做完的需求', '全量测试人手不够', '当前班次'],
  产品: ['退回产品补充', '我提的需求'],
  开发: ['我的任务'], SE: ['我的任务'], 测试: ['我的任务'],
};
/** 按 4 级以上发的通知（5.10 节“第二版的通知”，D-142；日历快到头 D-180）；超载有组长的发组长，没有组长的池才发 4 级以上。 */
const levelFourKinds = ['item-new', 'card-changed', 'train-changed', 'delay', 'boarded', 'not-boarded', 'to-board', 'calendar-ending', 'overload'];
/** 带条件的几种，roleDiff 的 `notes` 写明（2026-12-17 架构师定）；role-added 不列。 */
const kindNotes: Record<string, string> = { intake: '新加入、还没分组的人（3 级以上，按办理人顺序找到你时）', overload: '没有组长的组排多了' };

/** 一个人按角色和等级拿到的首页块、通知种类；roleDiff 比改前改后两份。 */
function reach(view: View, person: Person, rules: AccountRules | undefined) {
  const level = effectiveLevel(person, view.state.roleLevels, rules);
  const roles = effectiveRoles(person, rules);
  // “交给你维护的”只给 3、4 级（5.24 节，D-175 ⑤），准备清单收起以后就没有
  const leadsGroup = [...view.state.pools.values()].some(({ value }) => value.leader === person.id);
  const home = [...new Set([...leadsGroup ? ['当前班次'] : [], ...roles.flatMap((role) => roleHome[role] ?? []), ...level >= 3 ? ['准备清单'] : []])];
  const kinds = [
    ...level >= 3 ? ['intake'] : [],
    ...level >= 4 ? levelFourKinds : [],
    // 班次的日子变了按角色发给开发经理（D-179）；需求分到某组池模式下没有入口，不列（D-177 补定 ⑤）
    ...roles.includes('开发经理') ? ['train-dates'] : [],
    ...!view.pooled && roles.some((role) => role === '开发组长' || role === '测试经理') ? ['assigned'] : [],
    ...isConfigAdmin(person, rules) ? ['join-request'] : [],
  ];
  return { level, home, kinds };
}

/** kept 是改前改后都有的几类（预览写“首页不变的”“通知不变的”，5.26 节，2026-12-17 架构师补定）。 */
const diff = (now: string[], after: string[]) => ({ added: after.filter((key) => !now.includes(key)), removed: now.filter((key) => !after.includes(key)),
  kept: now.filter((key) => after.includes(key)) });
const poolRef = (view: View, id: string | undefined) => id ? { id, name: view.state.pools.get(id)?.value.name ?? id } : null;

function personPreview(before: View, after: View, draft: Draft, entries: readonly Entry[], rules: AccountRules | undefined): Body {
  const id = draft.target.id;
  const old = before.state.people.get(id)?.value;
  const now = after.state.people.get(id)?.value;
  if (!old || !now) return {};
  const changed = (field: string) => Object.hasOwn(draft.payload, field);
  const result: Body = {};
  if (changed('roles') || changed('empNo')) {
    const [was, will] = [reach(before, old, rules), reach(after, now, rules)];
    const notices = diff(was.kinds, will.kinds);
    const notes = Object.fromEntries([...notices.added, ...notices.removed, ...notices.kept].flatMap((kind) => kindNotes[kind] ? [[kind, kindNotes[kind]]] : []));
    result.roleDiff = {
      level: { now: was.level, after: will.level },
      leaderOf: [...after.state.pools.values()].filter(({ value }) => value.leader === id).map(({ value }) => ({ id: value.id, name: value.name })),
      home: diff(was.home, will.home), notices, ...Object.keys(notes).length ? { notes } : {},
    };
  }
  if (changed('poolId')) {
    // 所在池保存时就改：今天离开旧池，入池日起算进新池，中间的日子他不算任何池（5.26 节“调池”）
    const today = after.today;
    const joinFrom = now.poolId ? now.joinDate && now.joinDate > today ? now.joinDate : today : null;
    const gapTo = joinFrom && joinFrom > today ? previousCivilDay(joinFrom) : null;
    result.move = {
      from: poolRef(before, old.poolId), to: poolRef(after, now.poolId), leaveFrom: old.poolId ? today : null, joinFrom,
      gap: gapTo ? { from: today, to: gapTo, workdays: after.calendar.workdays.between(today, gapTo) } : null,
      assignments: personLoad(after, id, today),
    };
  }
  // 改回原来的值（W-55）：这次改成的值就是上一次改这一格以前的值。只改以后，过去的快照不重写（6.7 节）
  const fields = Object.entries(draft.payload).filter(([field, pair]) => {
    const last = entries.findLast((entry) => entry.kind === 'person.upsert' && entry.target.id === id && Object.hasOwn(entry.payload, field));
    const previous = last?.payload[field];
    return Array.isArray(previous) && Array.isArray(pair) && JSON.stringify(previous[0]) === JSON.stringify(pair[1]);
  }).map(([field]) => field);
  if (fields.length) result.revert = { fields, from: after.today, pastUnchanged: previousCivilDay(after.today) };
  return result;
}

/** 请假借调的预览（5.26 节“请假借调”）：只从他所在的池扣人；这几天他已分配的承接和个人超载。 */
function leavePreview(after: View, id: string): Body {
  const leave = after.state.leaves.get(id)?.value;
  const person = leave && findPerson([...after.state.people.values()].map(({ value }) => value), leave.person);
  if (!leave || !person) return {};
  const from = leave.from < after.today ? after.today : leave.from;
  // away：这几天有几个工作日、他每天占几人（网页写“这 10 个工作日开发甲组每天少 1 人”）
  return { deductFrom: poolRef(after, person.poolId), assignments: personLoad(after, person.id, from, leave.to),
    away: { workdays: after.calendar.workdays.between(from, leave.to).length, people: (person.pct ?? 100) / 100 } };
}

/** 他从 from 起（到 to 为止）已分配的承接、挂人的并行任务：哪几天、个人超载几人（取这几天里最多的一天）。 */
function personLoad(view: View, personId: string, from: string, to?: string) {
  if (!view.pooled) return [];
  const rows = new Map<string, { days: string[]; overload: number }>();
  for (const [date, day] of view.pooled.daily) {
    if (date < from || (to && date > to)) continue;
    for (const { src } of day.persons[personId]?.occ ?? []) {
      const row = rows.get(src) ?? { days: [], overload: 0 };
      if (!row.days.includes(date)) row.days.push(date);
      rows.set(src, row);
    }
  }
  for (const entry of overloads(view.pooled, view.state, from, to)) {
    if (entry.person !== personId) continue;
    for (const src of entry.assignments) {
      const row = rows.get(src);
      if (row) row.overload = Math.max(row.overload, entry.shortage);
    }
  }
  return [...rows].map(([src, { days, overload }]) => {
    const parallel = view.state.parallel.get(src)?.value;
    const item = parallel ? undefined : view.state.items.get(src.slice(0, src.lastIndexOf('-')))?.value;
    const row = item?.assignments?.find((entry) => entry.id === src);
    const source = parallel ? { kind: 'parallel', name: parallel.name ?? parallel.type }
      : { kind: 'assignment', item: item && { id: item.id, name: item.name }, phase: row?.phase, pool: poolRef(view, row?.poolId), started: !!row?.actualStart };
    return { id: src, ...source, from: days[0], to: days.at(-1), days, overload };
  });
}

function leaveDraft(view: View, actor: Person, body: Body, id: string | undefined, method: string): Draft | undefined {
  const record = id ? view.state.leaves.get(id)?.value : undefined;
  if (id && !record) return missing('请假和借调记录不存在');
  const fields = method === 'DELETE' ? {} : draftFields(body, ['person', 'from', 'to', 'note']);
  const newPerson = findPerson(view.capacity.people, textValue(fields.person ?? record?.person, '姓名'));
  if (!newPerson || (view.pooled ? !newPerson.poolId : newPerson.pool === '不占池')) return invalid('请假人员必须在组里');
  requirePermission(actor, 'leave', method === 'POST' ? '录请假' : '维护请假和借调');
  const target = { type: 'leave', id: id ?? `LE-${view.state.version + 1}` };
  if (method === 'DELETE') {
    if (record!.from <= view.today) invalid('已经开始的请假和借调不能删除，请改结束日期');
    return { kind: 'leave.delete', target, payload: {}, reason: reasonText(body, true) };
  }
  const next = { ...record, ...fields, person: newPerson.name, id: target.id } as Leave;
  const payload = fieldChanges((record ?? {}) as Body, { ...fields, person: next.person });
  editableDates(record, next, payload, view.today);
  return Object.keys(payload).length ? {
    kind: 'leave.upsert', target, payload, reason: reasonText(body, next.from < view.today),
  } : undefined;
}

function parallelDraft(view: View, actor: Person, body: Body, id: string | undefined, method: string): Draft | undefined {
  const record = id ? view.state.parallel.get(id)?.value : undefined;
  if (id && !record) return missing('需求外的工作记录不存在');
  const fields = method === 'DELETE' ? {} : draftFields(body, ['type', 'name', 'pool', 'poolId', 'personId', 'pct', 'from', 'to', 'personDays', 'note']);
  const target = { type: 'parallel', id: id ?? `PA-${view.state.version + 1}` };
  const next = { ...record, ...fields, id: target.id } as Parallel;
  requirePermission(actor, next.type === '缓冲' || record?.type === '缓冲' ? 'bufferLine' : 'parallel', '维护需求外的工作');
  if (method === 'DELETE') {
    if (record!.from <= view.today) invalid('已经开始的需求外的工作不能删除，请改结束日期');
    return { kind: 'parallel.delete', target, payload: {}, reason: reasonText(body, true) };
  }
  if (!['问题处理', '公共事务', '缓冲', '专项', '穿刺'].includes(next.type)) invalid('需求外的工作类型无效');
  if (['专项', '穿刺'].includes(next.type) && !next.name) invalid('专项、穿刺必须填写名称');
  if (view.pooled) {
    if (next.personId) {
      if (next.poolId || next.type === '缓冲') invalid('安排给个人的需求外的工作不能同时安排给组，预留人手只能按组安排');
      if (!view.state.people.get(next.personId)?.value.poolId) invalid('请选择组里的人员');
      percentValue(next.pct);
    } else {
      const pool = next.poolId && view.state.pools.get(next.poolId)?.value;
      if (!pool) return invalid('请选择所在组');
      const amount = Object.hasOwn(fields, 'personDays') ? personDaysValue(fields.personDays, '总人天') : record?.personDays ?? 0;
      if (amount <= 0) invalid('总人天必须大于 0');
      fields.personDays = amount;
      fields.pool = pool.category;
    }
  } else {
    poolValue(next.pool, false);
    if (!Number.isFinite(next.personDays) || next.personDays <= 0) invalid('总人天必须大于 0');
  }
  const payload = fieldChanges((record ?? {}) as Body, fields);
  editableDates(record, next, payload, view.today);
  if (!view.calendar.workdays.between(next.from, next.to).length) invalid('开始日期到结束日期之间没有工作日');
  return Object.keys(payload).length ? {
    kind: 'parallel.upsert', target, payload, reason: reasonText(body, next.from < view.today),
  } : undefined;
}
