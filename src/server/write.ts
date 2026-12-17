import { AsyncLocalStorage } from 'node:async_hooks';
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
import { conflictsSince, type Conflict } from '../core/audit.ts';
import type { Notice } from './providers.ts';
import { recordVisibility } from './permissions.ts';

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

/** 这次请求是不是预览（http.ts 按 `?preview=true` 设）：看预览不要求先填原因，保存时照旧必填（5.23 节，2026-12-17 架构师定）。 */
export const previewing = new AsyncLocalStorage<boolean>();

export function reasonText(body: Body, required = false): string | null {
  if (body.reason != null && typeof body.reason !== 'string') return badRequest('原因必须是文字');
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (required && !reason && !previewing.getStore()) invalid('原因必填，请补充原因');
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
 * 409 的 `conflicts`（8.2 节，D-177）：`collisions` 每条写入按变了的字段一行，改前改后取改动记录的重放（`conflictsSince`，
 * 单位同 `GET /audit`）；另带 `kind`，网页据此写“纳入了”“留在不占池”。`all` 是全部写入（重放要从头算）。
 * 脱敏和 GET /audit、GET /changes 同一套（`recordVisibility`）：`viewer` 是收到 409 的人。
 */
export function conflictRows(all: readonly Entry[], collisions: readonly Entry[], targets: readonly Target[], viewer: Person & Partial<Identity> | undefined,
  rules?: AccountRules): (Conflict & { kind: EntryKind })[] {
  const see = recordVisibility(viewer, rules);
  const kinds = new Map(collisions.filter((entry) => see.joins || !entry.kind.startsWith('join.')).map((entry) => [entry.seq, entry.kind]));
  if (!kinds.size) return [];
  return conflictsSince(all, [...targets, ...collisions.map((entry) => entry.target)], Math.min(...kinds.keys()) - 1, { leaveNotes: see.leaveNotes })
    .flatMap((row) => kinds.has(row.seq) ? [{ ...row, kind: kinds.get(row.seq)! }] : []);
}

export function createWriter(
  store: StoreProvider, config: CalendarConfig, clock: Clock, reader: ViewReader,
  log?: (event: string, details: Record<string, unknown>) => void,
  onWrite?: (before: View, after: View, entries: Entry[], impact: Impact | PoolImpact, actor: Person, batch: NewImport | undefined, notices: Notice[],
    /** 这次写入以前的全部记录（待纳入要从头算）。 */ prior: Entry[]) => Promise<void>,
  rules?: AccountRules,
  /** 算这次写入要发的通知（`planNotices`）；预览、保存用同一个，保存时 onWrite 照它发。 */
  plan?: (before: View, after: View, entries: Entry[], impact: Impact | PoolImpact, actor: Person, batch: NewImport | undefined, prior: Entry[]) => Notice[],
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
        { yourBase: baseVersion, changedAt: collision.seq, conflicts: conflictRows(all, collisions, options.targets ?? [], currentActor ?? options.actor, rules) },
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
      let notices: Notice[] = [];
      if (generated.length || batch) {
        // 算通知出错不挡写入（同 1.0.0 发通知出错只记日志）
        try { notices = plan?.(view, after, generated, impact, options.actor, batch, all) ?? []; }
        catch (error) { log?.('notification-error', { message: String(error), version: after.state.version }); }
      }
      // 改动记录的“带来的”要写班次的日子怎么变（5.29 节，原型 v11-changes.html）：只记在落库的 effect 上，接口返回的 impact 不变
      const trainDates = after.calendar.trains.flatMap((next) => {
        const old = view.calendar.trains.find(({ train }) => train === next.train);
        if (!old) return [];
        const read = (train: typeof next, field: 'seal' | 'cloudSeal' | 'crowd' | 'release') => 'seal' in train ? train[field] : undefined;
        return [...old.depart !== next.depart ? [{ train: next.train, field: 'depart', from: old.depart, to: next.depart }] : [],
          ...(['seal', 'cloudSeal', 'crowd', 'release'] as const).flatMap((field) => read(old, field) === read(next, field) ? []
            : [{ train: next.train, field, from: read(old, field) ?? null, to: read(next, field) ?? null }])];
      });
      const effect = { ...impact, ...trainDates.length ? { trainDates } : {} };
      const persisted = options.preview ? undefined : await store.appendEntries(
        entries.map((entry) => ({ ...entry, effect: { ...effect } })),
        batch ? { ...batch, at, effect: entries.length ? { ...effect } : null } : undefined,
      );
      if (persisted && drafts.length) reader.remember(after);
      for (const entry of persisted?.entries ?? []) log?.('entry', { seq: entry.seq, kind: entry.kind, target: entry.target });
      if (persisted?.importId) log?.('import', { importId: persisted.importId, summary: batch?.summary });
      if (persisted && (persisted.entries.length || persisted.importId)) {
        await onWrite?.(view, after, persisted.entries, impact, options.actor, batch, notices, all);
      } else if (persisted) notices = [];
      return { result, impact, version: persisted ? after.state.version : view.state.version, importId: persisted?.importId,
        /** 按人一条（8.2 节）：预览是要发的，保存是发了的，同一个列表。 */
        notices: notices.map(({ to, kinds, title, body, link }) => ({ to: { id: to.id, name: to.name }, kinds, title, body, link })),
        /** 写入前后的两个 view：各路由的预览据此另写（如人员抽屉的 roleDiff、move）。 */
        before: view, after };
    });
    tail = attempt.catch(() => {});
    return attempt;
  };
}

export type Writer = ReturnType<typeof createWriter>;
