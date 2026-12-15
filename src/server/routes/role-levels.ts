import { effectiveRoleLevels, updateRoleLevels } from '../../core/role-levels.ts';
import { requireIdentity } from '../auth.ts';
import { badRequest, invalid } from '../errors.ts';
import { readJson, type RequestContext } from '../http.ts';
import { ensureRequiredLevels, requirePermission } from '../permissions.ts';
import { fieldChanges, reasonText, writeBase } from '../write.ts';

export async function roleLevelsRoute(ctx: RequestContext) {
  if (ctx.path.length !== 1 || ctx.path[0] !== 'role-levels') return undefined;
  const rules = ctx.accounts;
  if (ctx.request.method === 'GET') {
    if (!rules) return { roleLevels: ctx.view.state.roleLevels };
    // 统一账号模式：管理员固定 5，其余最高 4；另列 admins（在名单里的带姓名）（2.3 节，D-166）
    const people = [...ctx.view.state.people.values()].map(({ value }) => value);
    return {
      roleLevels: effectiveRoleLevels(ctx.view.state.roleLevels, rules),
      admins: rules.admins.map((empNo) => ({ empNo, name: people.find((person) => person.empNo === empNo)?.name ?? null })),
    };
  }
  if (ctx.request.method !== 'PUT') return undefined;
  const actor = requireIdentity(ctx);
  const body = await readJson(ctx.request);
  const target = { type: 'rolelevel', id: 'default' };
  const saved = await ctx.writer({
    actor, client: ctx.client, baseVersion: writeBase(body), targets: [target], preview: ctx.preview,
    prepare({ state }) {
      requirePermission(actor, 'roles', '改角色和等级');
      const reason = reasonText(body, true);
      let roleLevels;
      try { roleLevels = updateRoleLevels(body.roleLevels, state.roleLevels); }
      catch (error) { return badRequest((error as Error).message); }
      if (rules) {
        const asked = body.roleLevels as Record<string, number>;
        if (Object.hasOwn(asked, '管理员') && asked.管理员 !== 5) invalid('管理员由配置 admins 给，固定 5 级');
        if (Object.entries(asked).some(([role, level]) => role !== '管理员' && level === 5)) invalid('管理员以外的角色最高 4 级');
      }
      ensureRequiredLevels([...state.people.values()].map(({ value }) => value), roleLevels, rules);
      const payload = fieldChanges(state.roleLevels, roleLevels);
      const drafts = Object.keys(payload).length ? [{ kind: 'rolelevel.set' as const, target, payload, reason }] : [];
      return { drafts, result: { roleLevels: rules ? effectiveRoleLevels(roleLevels, rules) : roleLevels } };
    },
  });
  return { ...saved.result, dataVersion: saved.version, impact: saved.impact };
}
