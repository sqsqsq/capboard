import { intakeStarts, pendingIntakes, withNoPoolsThen, type Intake } from '../../core/intake.ts';
import { ownIntakeText } from '../../core/wording.ts';
import { requireIdentity } from '../auth.ts';
import { ApiError, invalid, missing } from '../errors.ts';
import { readJson, type RequestContext } from '../http.ts';
import { requirePermission } from '../permissions.ts';
import { conflictRows, reasonText, writeBase, type Body } from '../write.ts';

const until = (ctx: RequestContext) => ({ untilTime: `${ctx.view.today}T23:59:59+08:00` });

/** 申请人办自己的待纳入（保持不占池、纳入、人员编辑里改自己的所在池）：403，带能办理的人（7.21 节，2026-12-17 Codex 验收后架构师定）。
 *  不带 required、不走 withHolders：那里列的是所有 3 级以上的人，会把他自己也列进去。 */
export function refuseOwnIntake(open: Intake): never {
  throw new ApiError(403, 'FORBIDDEN', ownIntakeText(open.handlers), { holders: open.handlers });
}

/** `GET /session` 的 `intake`：本人等着纳入时，选的池、从哪天起、找到的那一档办理人（5.25 节新人首页）。 */
export async function ownIntake(ctx: RequestContext) {
  if (!ctx.accounts || !ctx.who || ctx.who.poolId) return null;
  const mine = pendingIntakes(ctx.view, await ctx.store.listEntries(until(ctx)), ctx.accounts).find(({ person }) => person.id === ctx.who!.id);
  return mine ? { pool: mine.pool, since: mine.since, tier: mine.tier, handlers: mine.handlers, eligible: mine.eligible } : null;
}

/** `GET /intake`、`POST /intake/{personId}/keep`（7.21、8.2 节，D-176）；办理是“人员入池离池”，3 级。 */
export async function intakeRoute(ctx: RequestContext): Promise<Body | undefined> {
  const [resource, id, action] = ctx.path;
  if (resource !== 'intake') return undefined;
  const method = ctx.request.method;
  if (method === 'GET' && !id) {
    const who = requireIdentity(ctx);
    requirePermission(who, 'person', '看待纳入');
    const entries = await ctx.store.listEntries(until(ctx));
    const intakes = withNoPoolsThen(entries, pendingIntakes(ctx.view, entries, ctx.accounts));
    return { intakes: intakes.map((row) => ({ ...row, mine: row.handlers.some((handler) => handler.id === who.id) })) };
  }
  if (method !== 'POST' || !id || action !== 'keep') return undefined;
  const who = requireIdentity(ctx);
  requirePermission(who, 'person', '保持不占池');
  const body = await readJson(ctx.request);
  const reason = reasonText(body);
  const target = { type: 'person', id };
  const change = await ctx.writer({
    actor: who, baseVersion: writeBase(body), client: ctx.client, preview: ctx.preview, targets: [target],
    async prepare(view) {
      const person = view.state.people.get(id)?.value ?? missing('人员不存在');
      const entries = await ctx.store.listEntries();
      const open = pendingIntakes(view, entries, ctx.accounts).find((row) => row.person.id === id);
      if (!open) {
        const start = intakeStarts(entries).find((row) => row.personId === id);
        if (!start) invalid(`${person.name}不是等着纳入的人`);
        // 已经有人办了（或他不在册了）：谁、几点、怎么办的
        throw new ApiError(409, 'VERSION_CONFLICT', `${person.name}已经不是等着纳入的人了，请刷新后再看`, {
          conflicts: conflictRows(entries, entries.filter((entry) => entry.seq > start.seq && entry.target.type === 'person' && entry.target.id === id), [target], who, ctx.accounts),
        });
      }
      if (id === who.id) refuseOwnIntake(open);
      return { drafts: [{ kind: 'intake.keep', target, payload: { pool: open.pool?.id ?? null }, reason }], result: { id } };
    },
  });
  return { ...change.result, dataVersion: change.version, notices: change.notices };
}
