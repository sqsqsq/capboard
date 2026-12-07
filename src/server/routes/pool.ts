import type { Leave, Parallel, Person, Role, Sourced } from '../../core/model.ts';
import { freeSoon } from '../../core/capacity.ts';
import { requireIdentity, findPerson } from '../auth.ts';
import { badRequest, invalid, missing } from '../errors.ts';
import { dateValue, numeric, readJson, textValue, type RequestContext } from '../http.ts';
import { ensureRequiredRoles, leaveNote, requirePermission } from '../permissions.ts';
import { fieldChanges, reasonText, writeBase, type Body, type Draft } from '../write.ts';
import type { View } from '../views.ts';

export const roles = ['产品', '开发', '测试', '开发组长', '开发经理', '测试经理', '版本经理', '管理员'] as const;

export function roleList(value: unknown): Role[] {
  if (!Array.isArray(value) || value.some((role) => typeof role !== 'string')) return badRequest('工具角色必须是列表');
  if (value.some((role) => !roles.includes(role))) invalid('工具角色包含未知角色');
  return [...new Set(value as Role[])];
}

function poolValue(value: unknown, allowNone: boolean): Person['pool'] {
  if (value === '开发' || value === '测试' || (allowNone && value === '不占池')) return value;
  return invalid(allowNone ? '所在池请填开发、测试或不占池' : '所在池请填开发或测试');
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

function personDraft(view: View, who: Person, body: Body, id?: string): Draft | undefined {
  const values = draftFields(body, ['name', 'empNo', 'pool', 'group', 'joinDate', 'leaveDate', 'roles']);
  const existing = id ? view.state.people.get(id)?.value : undefined;
  if (id && !existing) return missing('人员不存在');
  const merged = { ...existing, ...values };
  const pool = poolValue(merged.pool, true);
  const name = textValue(merged.name, '姓名');
  if (!name) return invalid('姓名必填');
  const empNo = textValue(merged.empNo, '工号');
  const key = existing?.id ?? empNo ?? `姓名:${name}`;
  if (!existing && view.state.people.has(key)) invalid('人员工号或姓名已存在');
  const person: Person = { ...merged, id: key, name, empNo, pool, roles: (merged.roles as Role[] | undefined)
    ?? (pool === '不占池' ? [] : [pool]) };
  if (person.joinDate && person.leaveDate && person.joinDate > person.leaveDate) invalid('离池日期不能早于入池日期');
  if (pool === '不占池' && !person.roles.length) invalid('不占池的人员必须填写工具角色');
  if ([...view.state.people.values()].some(({ value }) => value.id !== key && (value.name === name || (empNo && value.empNo === empNo)))) {
    invalid('人员工号或姓名已存在');
  }
  const changes = fieldChanges((existing ?? {}) as Body, existing ? values : { ...person });
  if (!existing || Object.keys(changes).some((field) => field !== 'roles')) {
    requirePermission(who, 'person', '维护人员', { pool });
    if (existing && existing.pool !== pool) requirePermission(who, 'person', '修改人员原来所在池', { pool: existing.pool });
  }
  if (Object.hasOwn(values, 'roles') && Object.hasOwn(changes, 'roles')) requirePermission(who, 'roles', '改工具角色');
  ensureRequiredRoles([...view.state.people.values()].flatMap(({ value }) => value.id === key ? [] : [value]).concat(person));
  if (!Object.keys(changes).length) return undefined;
  return { kind: 'person.upsert', target: { type: 'person', id: key }, payload: changes, reason: reasonText(body) };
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
        (!pool || pool === person.pool) && (!group || group === person.group)),
      totals: ctx.view.capacity.months.get(month) ?? null,
      leaves: [...ctx.view.state.leaves.values()].filter(({ value }) => value.to >= `${month}-01`)
        .map(({ value }) => ({ ...value, note: leaveNote(ctx.who, value.note),
          overloaded: ctx.view.capacity.conflicts.some((entry) => entry.type === '人超载'
            && entry.sources.some((source) => source.sourceId === value.id)) })),
      parallel: [...ctx.view.state.parallel.values()].map(({ value }) => {
        const workdays = ctx.view.calendar.workdays.between(value.from, value.to).length;
        return { ...value, workdays, perDay: workdays ? Math.ceil(value.personDays / workdays) : 0 };
      }),
      conflicts: ctx.view.capacity.conflicts,
      freeSoon: freeSoon(ctx.view.capacity.occupations, ctx.view.calendar.workdays, ctx.view.today, soonLimit),
    };
  }
  const method = ctx.request.method;
  if (!group || !['people', 'leaves', 'parallel'].includes(group)
    || !method || !['POST', 'PATCH', 'DELETE'].includes(method)) return undefined;
  if (method === 'DELETE' && group === 'people') return missing('人员使用离池日期维护');
  const actor = requireIdentity(ctx.who);
  const body = await readJson(ctx.request);
  const id = parameter ?? textValue(body.id, '编号');
  if (method !== 'POST' && !id) return badRequest('请填写要修改的记录编号');
  const type = group === 'people' ? 'person' : group === 'leaves' ? 'leave' : 'parallel';
  const change = await ctx.writer({
    actor, baseVersion: writeBase(body), client: ctx.client, preview: ctx.preview,
    targets: id ? [{ type, id }] : undefined,
    prepare(view) {
      const record = group === 'people' ? personDraft(view, actor, body, id)
        : group === 'leaves' ? leaveDraft(view, actor, body, id, method)
          : parallelDraft(view, actor, body, id, method);
      return { drafts: record ? [record] : [], result: { id: record?.target.id ?? id } };
    },
  });
  return { ...change.result, dataVersion: change.version, impact: change.impact };
}

function leaveDraft(view: View, actor: Person, body: Body, id: string | undefined, method: string): Draft | undefined {
  const record = id ? view.state.leaves.get(id)?.value : undefined;
  if (id && !record) return missing('请假和借调记录不存在');
  const fields = method === 'DELETE' ? {} : draftFields(body, ['person', 'from', 'to', 'note']);
  const previousPerson = record ? findPerson(view.capacity.people, record.person) : undefined;
  const newPerson = findPerson(view.capacity.people, textValue(fields.person ?? record?.person, '姓名'));
  if (!newPerson || newPerson.pool === '不占池') return invalid('请假人员必须在开发池或测试池');
  requirePermission(actor, 'leave', '维护请假和借调', { pool: newPerson.pool });
  if (previousPerson && previousPerson.pool !== newPerson.pool) {
    requirePermission(actor, 'leave', '修改原来的请假和借调', { pool: previousPerson.pool });
  }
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
  if (id && !record) return missing('并行占用记录不存在');
  const fields = method === 'DELETE' ? {} : draftFields(body, ['type', 'name', 'pool', 'from', 'to', 'personDays', 'note']);
  const target = { type: 'parallel', id: id ?? `PA-${view.state.version + 1}` };
  const next = { ...record, ...fields, id: target.id } as Parallel;
  poolValue(next.pool, false);
  requirePermission(actor, next.type === '缓冲' ? 'bufferLine' : 'parallel', '维护并行占用', { pool: next.pool });
  if (record && (record.pool !== next.pool || record.type !== next.type)) {
    requirePermission(actor, record.type === '缓冲' ? 'bufferLine' : 'parallel', '修改原来的并行占用', { pool: record.pool });
  }
  if (method === 'DELETE') {
    if (record!.from <= view.today) invalid('已经开始的并行占用不能删除，请改结束日期');
    return { kind: 'parallel.delete', target, payload: {}, reason: reasonText(body, true) };
  }
  if (!['问题处理', '公共事务', '缓冲', '专项', '穿刺'].includes(next.type)) invalid('并行占用类型无效');
  if (['专项', '穿刺'].includes(next.type) && !next.name) invalid('专项、穿刺必须填写名称');
  if (!Number.isFinite(next.personDays) || next.personDays <= 0) invalid('总人天必须大于 0');
  const payload = fieldChanges((record ?? {}) as Body, fields);
  editableDates(record, next, payload, view.today);
  if (!view.calendar.workdays.between(next.from, next.to).length) invalid('开始日期到结束日期之间没有工作日');
  return Object.keys(payload).length ? {
    kind: 'parallel.upsert', target, payload, reason: reasonText(body, next.from < view.today),
  } : undefined;
}
