import { intakeHandlers } from '../../core/intake.ts';
import type { JoinRequest, Person, ToolRole } from '../../core/model.ts';
import { effectiveLevel, effectiveRoleLevels, effectiveRoles, newPersonId, toolRoles } from '../../core/role-levels.ts';
import { accountKey, requireIdentity, type Account } from '../auth.ts';
import { ApiError, badRequest, invalid, missing } from '../errors.ts';
import { object, readJson, textValue, type RequestContext } from '../http.ts';
import { requirePermission } from '../permissions.ts';
import { reasonText, writeBase, type Body, type Draft } from '../write.ts';
import type { View } from '../views.ts';

const joinKinds = new Set(['join.request', 'join.approve', 'join.reject', 'join.withdraw']);
/** 加入申请的四种记录：不到 5 级看不到，实时推送不带写入人（2.5 节，D-166）。 */
export const isJoinEntry = (kind: string) => joinKinds.has(kind);

const list = (roles: readonly string[]) => roles.join('、');
const roster = (view: View) => [...view.state.people.values()].map(({ value }) => value);

/** `GET /session` 的 `request`：本人待批的申请，或最近一条被驳回的。 */
export function ownRequest(view: View, empNo: string | undefined): JoinRequest | null {
  const last = empNo ? [...view.state.joins.values()].filter((row) => row.empNo === empNo).at(-1) : undefined;
  return last && (last.status === '待批' || last.status === '已驳回') ? last : null;
}

function roleValues(value: unknown): ToolRole[] {
  if (!Array.isArray(value) || value.some((role) => typeof role !== 'string')) return badRequest('roles 必须是角色的列表');
  if (value.includes('管理员')) invalid('管理员只由配置 admins 给');
  if (value.some((role) => !toolRoles.includes(role))) invalid('工具角色包含未知角色');
  if (!value.length) invalid('请至少选一个角色');
  return [...new Set(value as ToolRole[])];
}

/** 名单里加一行（不占池，可投入比例 100%），或给已有的人加角色、补工号；人员 id 按 1.8 取。 */
function grant(view: View, person: Person | undefined, empNo: string, name: string, roles: readonly ToolRole[], reason: string) {
  if (person) {
    const next = [...new Set([...person.roles, ...roles])];
    const payload: Body = {
      ...(person.empNo === empNo ? {} : { empNo: [person.empNo ?? null, empNo] }),
      ...(next.length === person.roles.length ? {} : { roles: [person.roles, next] }),
    };
    const updated = { ...person, empNo, roles: next };
    const draft: Draft | undefined = Object.keys(payload).length
      ? { kind: 'person.upsert', target: { type: 'person', id: person.id }, payload, reason } : undefined;
    return { person: updated, draft };
  }
  const id = newPersonId((key) => view.state.people.has(key), empNo, name);
  const created: Person = { id, name, empNo, pool: '不占池', pct: 100, roles: [...roles] };
  const payload: Body = { id: [null, id], name: [null, name], empNo: [null, empNo], ...(view.pooled ? {} : { pool: [null, '不占池'] }),
    pct: [null, 100], roles: [null, [...roles]] };
  return { person: created, draft: { kind: 'person.upsert', target: { type: 'person', id }, payload, reason } as Draft };
}

function signedIn(ctx: RequestContext): Account {
  if (!ctx.account) throw new ApiError(401, 'UNAUTHORIZED', '请先登录');
  return ctx.account;
}

/** 写入人：名单里的人照旧；还不在名单里的记“账号:{工号}”，0 级（6.4 节）。 */
function applicant(ctx: RequestContext, account: Account, name?: string): Person {
  return ctx.who ?? { id: accountKey(account.empNo), name: account.name ?? name ?? account.empNo, pool: '不占池', roles: [] };
}

function since(today: string, days: number): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

export async function joinRoute(ctx: RequestContext): Promise<Body | undefined> {
  const [resource, id, action] = ctx.path;
  if (resource !== 'join') return undefined;
  if (!ctx.accounts) return missing('接口不存在');
  const rules = ctx.accounts;
  const method = ctx.request.method;
  if (method === 'GET' && !id) {
    requirePermission(requireIdentity(ctx), 'join', '看加入申请');
    const status = ctx.url.searchParams.get('status') ?? 'pending';
    if (status !== 'pending' && status !== 'done') return badRequest('status 请写 pending 或 done');
    const from = since(ctx.view.today, 30);
    const people = roster(ctx.view);
    const rows = [...ctx.view.state.joins.values()].filter((row) => status === 'pending' ? row.status === '待批'
      : row.status !== '待批' && (row.decidedAt ?? row.submittedAt).slice(0, 10) >= from);
    if (status === 'done') rows.reverse();
    return {
      requests: rows.map((row) => {
        const listed = people.some((person) => person.empNo === row.empNo);
        const same = row.status === '待批' && !listed ? people.find((person) => person.name === row.name) : undefined;
        return { ...row, sameAs: same ? { id: same.id, name: same.name, empNo: same.empNo ?? null } : null };
      }),
      approveFromLevel: rules.approveFromLevel,
    };
  }
  if (method !== 'POST') return undefined;
  if (!id) {
    const account = signedIn(ctx);
    const body = await readJson(ctx.request);
    const wanted = roleValues(body.roles);
    const reason = reasonText(body);
    const typed = textValue(body.name, '姓名');
    const chosen = textValue(body.pool, '所在组');
    const change = await ctx.writer({
      actor: applicant(ctx, account, typed), level: ctx.who ? undefined : 0,
      baseVersion: writeBase(body), client: ctx.client, preview: ctx.preview,
      prepare(view) {
        const people = roster(view);
        const person = people.find((one) => one.empNo === account.empNo);
        if (person && effectiveLevel(person, view.state.roleLevels, rules) === 5) invalid('你是 5 级，直接在“人力 · 名单”里改工具角色');
        const name = person?.name ?? account.name ?? typed;
        if (!name) invalid('公司账号没有给出姓名，请填写姓名');
        const nameTyped = !person && !account.name;
        // 加入时选的组（5.25 节）：现有的池，待确认池不算；已在名单里的人（申请角色）传了也不用
        const pool = person ? undefined : chosen;
        const group = pool ? view.state.pools.get(pool)?.value : undefined;
        if (pool && (!group || group.pending)) invalid('选的组不是现有的池，请重新选');
        const open = [...view.state.joins.values()].find((row) => row.empNo === account.empNo && row.status === '待批');
        if (open) invalid(`你已有一条待批的申请（${list(open.pending)}），批完或撤回以后再申请`);
        const owned = new Set(person ? effectiveRoles(person, rules) : []);
        const roles = wanted.filter((role) => !owned.has(role));
        if (!roles.length) invalid('这些角色你已经有了');
        const same = person ? undefined : people.find((one) => one.name === name);
        const levels = effectiveRoleLevels(view.state.roleLevels, rules);
        const granted = same ? [] : roles.filter((role) => levels[role] < rules.approveFromLevel);
        const pending = roles.filter((role) => !granted.includes(role));
        const joinId = `J-${String(view.state.joins.size + 1).padStart(4, '0')}`;
        const drafts: Draft[] = [{
          kind: 'join.request', target: { type: 'join', id: joinId }, reason,
          payload: { empNo: [null, account.empNo], name: [null, name], roles: [null, roles], granted: [null, granted], pending: [null, pending],
            ...(same ? { sameName: [null, same.id] } : {}), ...(nameTyped ? { nameTyped: [null, true] } : {}), ...(pool ? { pool: [null, pool] } : {}) },
        }];
        let level = person ? effectiveLevel(person, view.state.roleLevels, rules) : 0;
        if (granted.length) {
          const added = grant(view, person, account.empNo, name, granted, `加入申请 ${joinId} 马上生效`);
          if (added.draft) drafts.push(added.draft);
          level = effectiveLevel(added.person, view.state.roleLevels, rules);
        }
        // 新建了人员就产生待纳入：找到的那一档办理人（7.21 节），加入框“提交以后”写给谁（5.25 节）
        const intake = !person && granted.length ? { intake: intakeHandlers(view, pool, '', rules) } : {};
        return { drafts, result: { id: joinId, roles, granted, pending, sameName: same?.id ?? null, level, ...intake } };
      },
    });
    return { ...change.result, dataVersion: change.version, notices: change.notices };
  }
  const target = { type: 'join', id };
  if (action === 'withdraw') {
    const account = signedIn(ctx);
    const body = await readJson(ctx.request);
    const change = await ctx.writer({
      actor: applicant(ctx, account), level: ctx.who ? undefined : 0,
      baseVersion: writeBase(body), client: ctx.client, preview: ctx.preview, targets: [target],
      prepare(view) {
        const request = view.state.joins.get(id) ?? missing('没有这条加入申请');
        if (request.empNo !== account.empNo) throw new ApiError(403, 'FORBIDDEN', '只能撤回自己的申请');
        if (request.status !== '待批') invalid(`这条申请${request.status}，不能撤回`);
        return { drafts: [{ kind: 'join.withdraw', target, payload: { status: ['待批', '已撤回'] }, reason: null }], result: { id, pending: request.pending } };
      },
    });
    return { ...change.result, dataVersion: change.version, notices: change.notices };
  }
  if (action !== 'approve' && action !== 'reject') return undefined;
  const who = requireIdentity(ctx);
  requirePermission(who, 'join', action === 'approve' ? '批加入申请' : '驳回加入申请');
  const body = await readJson(ctx.request);
  const reason = reasonText(body, action === 'reject');
  const resolution = body.resolution == null ? undefined : object(body.resolution, 'resolution');
  const change = await ctx.writer<Body>({
    actor: who, baseVersion: writeBase(body), client: ctx.client, preview: ctx.preview, targets: [target],
    prepare(view) {
      const request = view.state.joins.get(id) ?? missing('没有这条加入申请');
      if (request.status !== '待批') invalid(`这条申请${request.status}，不能再${action === 'approve' ? '批' : '驳回'}`);
      if (action === 'reject') {
        return { drafts: [{ kind: 'join.reject', target, payload: { status: ['待批', '已驳回'] }, reason }], result: { id } };
      }
      const people = roster(view);
      const listed = people.find((one) => one.empNo === request.empNo);
      const same = listed ? undefined : people.find((one) => one.name === request.name);
      let person = listed;
      let name = request.name;
      let chosen: { personId: string } | { name: string } | undefined;
      if (!listed && resolution) {
        const personId = textValue(resolution.personId, '认成的人');
        const other = textValue(resolution.name, '显示名');
        if (personId) {
          person = view.state.people.get(personId)?.value ?? invalid('名单里没有这个人');
          if (person.name !== request.name) invalid(`只能认成名单里的${request.name}`);
          if (person.empNo) invalid(`他已有工号 ${person.empNo}`);
          chosen = { personId };
        } else if (other) {
          if (people.some((one) => one.name === other)) invalid('和名单里的人重名，请换一个显示名');
          name = other;
          chosen = { name };
        } else return badRequest('resolution 要带 personId 或 name');
      } else if (same) {
        invalid(`名单里已有${request.name}，请选认成这个人、用另一个显示名加入，或驳回`, { sameName: same.id });
      }
      const added = grant(view, person, request.empNo, name, listed ? request.pending : [...request.granted, ...request.pending], `批了加入申请 ${id}`);
      const drafts: Draft[] = [{ kind: 'join.approve', target, reason,
        payload: { status: ['待批', '已批'], roles: [null, request.pending], ...(chosen ? { resolution: [null, chosen] } : {}) } }];
      if (added.draft) drafts.push(added.draft);
      // 新建了人员就产生待纳入：审批抽屉“批了以后”写首页和通知给谁（5.25 节）
      const intake = person ? {} : { intake: intakeHandlers(view, request.pool ?? undefined, '', rules) };
      return { drafts, result: { id, personId: added.person.id, level: effectiveLevel(added.person, view.state.roleLevels, rules), ...intake } };
    },
  });
  return { ...change.result, dataVersion: change.version, notices: change.notices };
}
