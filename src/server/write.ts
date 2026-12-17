import { compareCapacity, type Impact } from '../core/impact.ts';
import { comparePools, type PoolImpact } from '../core/pool-impact.ts';
import { replay } from '../data/replay.ts';
import type { Entry, EntryKind, NewEntry, NewImport, StoreProvider, Target } from '../data/store.ts';
import { ApiError, badRequest, invalid } from './errors.ts';
import { buildView, type View, type ViewReader } from './views.ts';
import type { CalendarConfig } from '../core/calendar.ts';
import type { Assignment, Identity, Level, Person } from '../core/model.ts';
import { identify, type AccountRules } from '../core/role-levels.ts';
import type { Clock } from './clock.ts';

export type Body = Record<string, unknown>;

export interface Draft {
  kind: EntryKind;
  target: Target;
  payload: Body;
  reason?: string | null;
  importRow?: string;
}

export function writeBase(body: Body): number {
  if (typeof body.baseVersion !== 'number' || !Number.isSafeInteger(body.baseVersion) || body.baseVersion < 0) {
    return badRequest('baseVersion 必须是非负整数');
  }
  return body.baseVersion;
}

export function reasonText(body: Body, required = false): string | null {
  if (body.reason != null && typeof body.reason !== 'string') return badRequest('原因必须是文字');
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (required && !reason) invalid('原因必填，请补充原因');
  return reason || null;
}

export function fieldChanges(previous: Body, next: Body): Body {
  return Object.fromEntries(Object.entries(next).flatMap(([key, value]) => {
    const old = previous[key] ?? null;
    return JSON.stringify(old) === JSON.stringify(value ?? null) ? [] : [[key, [old, value ?? null]]];
  }));
}

export function assignmentChanges(previous: readonly Assignment[], next: readonly Assignment[]): Body[] {
  return next.flatMap(({ id, planned, ...fields }) => {
    const old = previous.find((row) => row.id === id);
    const payload = fieldChanges({ ...old }, fields);
    return Object.keys(payload).length || !old?.planned && planned
      ? [{ id, ...payload, ...(planned ? { planned: [planned.from, planned.to] } : {}) }] : [];
  });
}

function changedObject(entry: Entry, target: Target): boolean {
  if (entry.kind === 'trial.save') return target.type === 'trial' && entry.payload.trialId === target.id;
  if (entry.target.type === target.type && entry.target.id === target.id) return true;
  if (target.type === 'item' && entry.target.type === 'assignment' && entry.target.id.startsWith(`${target.id}-`)) return true;
  if (target.type === 'assignment' && entry.target.type === 'item' && target.id.startsWith(`${entry.target.id}-`)) return true;
  return target.type === 'item' && entry.kind === 'queue.reorder'
    && Array.isArray(entry.payload.ids) && entry.payload.ids.includes(target.id);
}

/**
 * 409 的 `conflicts`（8.2 节，D-177）：每条写入按字段一行。`*.upsert` 的 payload 本来就是 [改前, 改后]，直接给；
 * 别的种类先只给字段，改前改后等第 8 组的重放补（tasks 6.2）。另带 `kind`，网页据此写“纳入了”“留在不占池”。
 */
export function conflictRows(entries: readonly Entry[]): Body[] {
  return entries.flatMap(({ seq, at, by, byName, kind, payload }) => {
    const base = { seq, at, by, byName, kind };
    const fields = Object.entries(payload);
    if (!fields.length) return [{ ...base, field: null }];
    return fields.map(([field, value]): Body => kind.endsWith('.upsert') && Array.isArray(value) && value.length === 2
      ? { ...base, field, before: value[0], after: value[1] } : { ...base, field });
  });
}

export function createWriter(
  store: StoreProvider, config: CalendarConfig, clock: Clock, reader: ViewReader,
  log?: (event: string, details: Record<string, unknown>) => void,
  onWrite?: (before: View, after: View, entries: Entry[], impact: Impact | PoolImpact, actor: Person, batch?: NewImport) => Promise<void>,
  rules?: AccountRules,
) {
  let tail: Promise<unknown> = Promise.resolve();
  type Prepared<T> = { drafts: Draft[]; batch?: NewImport; result: T };
  return function write<T>(options: {
    actor: Person & Partial<Identity>;
    /** 写入人还不在名单里时记的等级（如 admins 自动加入的一行记 5）。 */
    level?: Level;
    client: NewEntry['client'];
    baseVersion: number;
    targets?: Target[];
    preview?: boolean;
    prepare: (view: View) => Promise<Prepared<T>> | Prepared<T>;
  }) {
    const attempt = tail.then(async () => {
      const view = await reader.read();
      const { baseVersion } = options;
      const currentPerson = view.state.people.get(options.actor.id)?.value;
      const currentActor = currentPerson && identify(currentPerson, view.state.roleLevels, rules);
      if (options.actor.roleLevels && (!currentActor
        || JSON.stringify(currentActor.roles) !== JSON.stringify(options.actor.roles)
        || JSON.stringify(currentActor.roleLevels) !== JSON.stringify(options.actor.roleLevels))) {
        throw new ApiError(409, 'VERSION_CONFLICT', '身份权限已变更，请刷新后再试');
      }
      const all = await store.listEntries();
      const collisions = all.filter((entry) => entry.seq > baseVersion
        && options.targets?.some((target) => changedObject(entry, target)));
      const collision = collisions.at(-1);
      if (collision) throw new ApiError(
        409, 'VERSION_CONFLICT',
        `对象在你打开页面以后被 ${collision.byName} 改过（${collision.at}）。请刷新后再改。`,
        { yourBase: baseVersion, changedAt: collision.seq, conflicts: conflictRows(collisions) },
      );
      const { drafts, batch, result } = await options.prepare(view);
      const at = clock.now();
      const common = {
        at, by: options.actor.id, byName: currentActor?.name ?? options.actor.name, roles: options.actor.roles,
        level: options.level ?? currentActor?.level ?? 0,
        client: options.client, baseVersion,
      };
      const entries = drafts.map((draft) => ({ ...common, ...draft }));
      const batchId = batch ? ((await store.listImports()).at(-1)?.id ?? 0) + 1 : null;
      const generated = entries.map((entry, i): Entry => ({
        ...entry, seq: view.state.version + i + 1, importId: batchId,
      }));
      const after = drafts.length ? buildView(replay([...all, ...generated]), config, view.today) : view;
      const impact = after.pooled ? comparePools(view.pooled, after.pooled, after.state, view.today)
        : compareCapacity(view.capacity, after.capacity, view.calendar.trains, after.calendar.trains);
      const persisted = options.preview ? undefined : await store.appendEntries(
        entries.map((entry) => ({ ...entry, effect: { ...impact } })),
        batch ? { ...batch, at, effect: entries.length ? { ...impact } : null } : undefined,
      );
      if (persisted && drafts.length) reader.remember(after);
      for (const entry of persisted?.entries ?? []) log?.('entry', { seq: entry.seq, kind: entry.kind, target: entry.target });
      if (persisted?.importId) log?.('import', { importId: persisted.importId, summary: batch?.summary });
      if (persisted && (persisted.entries.length || persisted.importId)) {
        await onWrite?.(view, after, persisted.entries, impact, options.actor, batch);
      }
      return { result, impact, version: persisted ? after.state.version : view.state.version, importId: persisted?.importId };
    });
    tail = attempt.catch(() => {});
    return attempt;
  };
}

export type Writer = ReturnType<typeof createWriter>;
