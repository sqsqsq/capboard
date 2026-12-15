import { updateRoleLevels } from '../../core/role-levels.ts';
import { requireIdentity } from '../auth.ts';
import { badRequest } from '../errors.ts';
import { readJson, type RequestContext } from '../http.ts';
import { ensureRequiredLevels, requirePermission } from '../permissions.ts';
import { fieldChanges, reasonText, writeBase } from '../write.ts';

export async function roleLevelsRoute(ctx: RequestContext) {
  if (ctx.path.length !== 1 || ctx.path[0] !== 'role-levels') return undefined;
  if (ctx.request.method === 'GET') return { roleLevels: ctx.view.state.roleLevels };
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
      ensureRequiredLevels([...state.people.values()].map(({ value }) => value), roleLevels, ctx.accounts);
      const payload = fieldChanges(state.roleLevels, roleLevels);
      const drafts = Object.keys(payload).length ? [{ kind: 'rolelevel.set' as const, target, payload, reason }] : [];
      return { drafts, result: { roleLevels } };
    },
  });
  return { ...saved.result, dataVersion: saved.version, impact: saved.impact };
}
