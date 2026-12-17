import type { Assignment, BufferUse, FirstCommit, Item, JoinRequest, Leave, Parallel, Person, RoleLevels, Sourced, SourceRef, TrainParam, WorkPool } from '../core/model.ts';
import { requestFields } from '../core/request-fields.ts';
import { defaultRoleLevels, updateRoleLevels } from '../core/role-levels.ts';
import type { Entry } from './store.ts';

export interface Snapshot {
  version: number;
  pooled: boolean;
  lastWriteAt: string | null;
  people: Map<string, Sourced<Person>>;
  items: Map<string, Sourced<Item>>;
  returnedCardChanges: Set<string>;
  leaves: Map<string, Sourced<Leave>>;
  parallel: Map<string, Sourced<Parallel>>;
  trainParams: Map<string, Sourced<TrainParam>>;
  /** 每个年度每一组最新的一条 train.confirm，键是“2027:test”（7.20 节）；只是标记，不改数。 */
  confirmations: Map<string, Entry>;
  savedTrials: Map<string, Entry>;
  bufferUses: Sourced<BufferUse>[];
  boarding: Map<string, Entry>;
  reports: Map<string, Entry>;
  roleLevels: RoleLevels;
  pools: Map<string, Sourced<WorkPool>>;
  firstCommits: Map<string, FirstCommit>;
  /** 加入申请（统一账号模式，D-166）。 */
  joins: Map<string, JoinRequest>;
}

function source(entry: Entry): SourceRef {
  return {
    seq: entry.seq,
    ...(entry.importId === null ? {} : { importId: entry.importId, importRow: entry.importRow ?? undefined }),
  };
}

function apply<T>(
  records: Map<string, Sourced<T>>,
  key: string,
  entry: Entry,
  fields: Record<string, unknown>,
): void {
  const old = records.get(key);
  const fieldsWithValues = Object.entries(fields);
  const ref = source(entry);
  const value = { ...old?.value } as Record<string, unknown>;
  const fieldSources = { ...old?.fieldSources };
  for (const [field, next] of fieldsWithValues) {
    if (next == null) delete value[field];
    else value[field] = next;
    fieldSources[field] = ref;
  }
  records.set(key, { value: value as T, sourceRef: ref, fieldSources });
}

export function changes(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(payload).map(([key, pair]) => [
    key, Array.isArray(pair) && pair.length === 2 ? pair[1] : pair,
  ]));
}

function applyAssignments(old: Assignment[] = [], updates: Record<string, unknown>[], remove: readonly string[] = []): Assignment[] {
  const next = new Map(old.map((row) => [row.id, row]));
  for (const id of remove) next.delete(id);
  for (const update of updates) {
    const id = String(update.id);
    const previous = next.get(id);
    if (typeof update.phase === 'string') {
      const row = update as unknown as Assignment;
      next.set(id, previous?.planned ? { ...row, planned: previous.planned } : row);
      continue;
    }
    const { planned: plan, ...fields } = update;
    const row = { ...previous, ...changes(fields), id } as Assignment;
    if (previous?.planned) row.planned = previous.planned;
    else if (Array.isArray(plan)) row.planned = { from: plan[0], to: plan[1] };
    next.set(id, row);
  }
  return [...next.values()];
}

function assignmentFields(item: Item | undefined, assignments: Assignment[]) {
  return { assignments, assignmentSeq: assignments.reduce((max, row) => Math.max(max, Number(row.id.slice(row.id.lastIndexOf('-') + 1))), item?.assignmentSeq ?? 0) };
}

function accept(payload: Record<string, unknown>): Record<string, unknown> {
  const dev = payload.dev as { people: number; daysEach?: number; names: string[] } | undefined;
  const test = payload.test as { people: number; daysEach?: number; names: string[] } | undefined;
  return {
    status: '已接纳', startDate: payload.startDate, committedTrain: payload.committedTrain,
    plannedTestStart: payload.plannedTestStart, preconditions: payload.preconditions,
    ...(dev ? { devPeople: dev.people, devNames: dev.names } : {}),
    ...(test ? { testPeople: test.people, testNames: test.names } : {}),
    ...(dev?.daysEach === undefined ? {} : { devDaysEach: dev.daysEach }),
    ...(test?.daysEach === undefined ? {} : { testDaysEach: test.daysEach }),
  };
}

/**
 * 按 seq 重放。`observe` 给改动记录用（7.22 节）：每条记录调一次，`run()` 把这条应用到 state 上，
 * 调用方在 run 前后各取一次对象的值就是改前、改后（apply 每次换新对象，旧的引用不变）。
 */
export function replay(entries: readonly Entry[], observe?: (entry: Entry, state: Snapshot, run: () => void) => void): Snapshot {
  const ordered = [...entries].sort((a, b) => a.seq - b.seq);
  const latest = ordered.at(-1);
  const state: Snapshot = {
    version: latest?.seq ?? 0, lastWriteAt: latest?.at ?? null, people: new Map(), items: new Map(),
    pooled: ordered.some(({ kind, payload }) => kind === 'pool.upsert' || kind === 'person.upsert' && Object.hasOwn(payload, 'pct')
      || kind === 'item.create' && Object.hasOwn(payload, 'decision')),
    leaves: new Map(), parallel: new Map(), trainParams: new Map(), confirmations: new Map(), savedTrials: new Map(), bufferUses: [],
    boarding: new Map(), reports: new Map(), returnedCardChanges: new Set(),
    roleLevels: { ...defaultRoleLevels },
    pools: new Map(), firstCommits: new Map(), joins: new Map(),
  };
  const revoked = new Set(ordered.filter((entry) => entry.kind === 'entry.revoke').map((entry) => entry.payload.seq));
  for (const entry of ordered) {
    const run = () => { if (!revoked.has(entry.seq)) applyEntry(state, entry); };
    if (observe) observe(entry, state, run);
    else run();
  }
  return state;
}

function applyEntry(state: Snapshot, entry: Entry): void {
  {
    const id = entry.target.id;
    const { payload } = entry;
    const date = entry.at.slice(0, 10);
    if (['item.create', 'item.accept', 'item.recommit'].includes(entry.kind) && !state.firstCommits.has(id)) {
      const first = payload.firstCommit as FirstCommit | undefined;
      const train = changes(payload).committedTrain;
      if (first) state.firstCommits.set(id, first);
      else if (typeof train === 'string' && train) state.firstCommits.set(id, { train, at: entry.at, by: entry.by, importId: entry.importId });
    }
    // 确认只记最新的一条，不改任何数（未确认的标记用，7.20 节）
    if (entry.kind === 'train.confirm') state.confirmations.set(`${id}:${String(payload.group)}`, entry);
    switch (entry.kind) {
      case 'rolelevel.set':
        state.roleLevels = updateRoleLevels(changes(payload), state.roleLevels);
        break;
      case 'pool.upsert':
        apply(state.pools, id, entry, { ...changes(payload), id });
        break;
      case 'person.upsert':
        apply(state.people, id, entry, { ...changes(payload), id });
        break;
      case 'leave.upsert':
        apply(state.leaves, id, entry, { ...changes(payload), id });
        break;
      case 'parallel.upsert':
        apply(state.parallel, id, entry, { ...changes(payload), id });
        break;
      case 'leave.delete':
        state.leaves.delete(id);
        break;
      case 'parallel.delete':
        state.parallel.delete(id);
        break;
      case 'train.param': {
        // defaults 只记写入时的默认值（6.12 节），不是班次参数
        const fields = changes(payload);
        delete fields.defaults;
        apply(state.trainParams, id, entry, { ...fields, train: id });
        break;
      }
      case 'item.create':
      case 'item.update':
      case 'item.status':
      case 'remaining.update': {
        const next = changes(payload);
        const item = state.items.get(id)?.value;
        if (Object.hasOwn(next, 'status') && next.status !== item?.status) state.returnedCardChanges.delete(id);
        if (item?.status === '退回' && entry.importId === null && entry.roles.includes('产品')
          && (item.proposer === entry.byName || item.proposer === entry.by || item.proposer === state.people.get(entry.by)?.value.empNo)
          && requestFields.some((field) => Object.hasOwn(next, field))) state.returnedCardChanges.add(id);
        if (Object.hasOwn(next, 'todayPhase')) next.todayPhaseDate = date;
        const list = next.assignments as Assignment[] | undefined;
        apply(state.items, id, entry, { ...(entry.kind === 'item.create' ? { status: '排队' } : {}), ...next, id,
          ...(list ? assignmentFields(item, list) : {}) });
        break;
      }
      case 'queue.reorder': {
        const ids = payload.ids as string[];
        ids.forEach((itemId, index) => apply(state.items, itemId, entry, { queueOrder: index + 1 }));
        break;
      }
      case 'item.accept': {
        if (!Array.isArray(payload.assignments)) {
          apply(state.items, id, entry, accept(payload));
          break;
        }
        const item = state.items.get(id)?.value;
        const { assignments, remove, insertItemId, ...fields } = payload;
        apply(state.items, id, entry, { ...changes(fields), status: '已接纳', decision: '已接纳',
          ...assignmentFields(item, applyAssignments(item?.assignments, assignments as Record<string, unknown>[], remove as string[] | undefined)) });
        break;
      }
      case 'item.recommit':
        apply(state.items, id, entry, changes(payload));
        break;
      case 'item.reject':
        apply(state.items, id, entry, { decision: '退回', status: '退回' });
        break;
      case 'item.resubmit':
        apply(state.items, id, entry, { decision: '待接纳', status: '排队' });
        break;
      case 'item.track':
        apply(state.items, id, entry, { decision: '跟踪中', assignments: [] });
        break;
      case 'item.close':
        apply(state.items, id, entry, { closed: true });
        break;
      case 'item.cancel':
        apply(state.items, id, entry, { decision: '已取消', status: '已取消', cancelledOn: date });
        break;
      case 'assign.save':
      case 'assign.force': {
        const item = state.items.get(id)?.value;
        const updates = payload.assignments as Record<string, unknown>[];
        const rows = applyAssignments(item?.assignments, updates, payload.remove as string[] | undefined);
        if (entry.kind === 'assign.force') for (const row of rows) {
          if (row.forced && updates.some((update) => update.id === row.id)) row.forcedBy = entry.byName;
        }
        apply(state.items, id, entry, assignmentFields(item, rows));
        break;
      }
      case 'assign.start':
      case 'assign.finish':
      case 'assign.remaining':
      case 'assign.actual': {
        const itemId = id.slice(0, id.lastIndexOf('-'));
        const item = state.items.get(itemId)?.value;
        const assignments = item?.assignments?.map((row) => row.id === id ? { ...row, ...changes(payload) } : row);
        if (assignments) apply(state.items, itemId, entry, { assignments });
        break;
      }
      case 'acceptance.pass':
        apply(state.items, id, entry, { acceptance: { ...payload, by: entry.by, recordedOn: date } });
        break;
      case 'train.boarding': {
        state.boarding.set(id, entry);
        if (typeof payload.boardedTrain === 'string') {
          apply(state.items, id, entry, {
            boardedTrain: payload.boardedTrain,
            ...(state.pooled ? {} : { status: '已完成', todayPhase: payload.todayPhase, todayPhaseDate: date }),
          });
        }
        break;
      }
      case 'report.fill':
        state.reports.set(id, entry);
        break;
      case 'trial.save':
        state.savedTrials.set(String(payload.trialId), entry);
        break;
      case 'buffer.use':
        state.bufferUses.push({ value: payload as unknown as BufferUse, sourceRef: source(entry), fieldSources: {} });
        break;
      case 'correction':
        if (entry.target.type === 'assignment') {
          const itemId = id.slice(0, id.lastIndexOf('-'));
          const old = state.items.get(itemId)?.value.assignments;
          if (old) apply(state.items, itemId, entry, { assignments: old.map((row) => row.id === id
            ? { ...row, ...changes(payload.fields as Record<string, unknown>) } : row) });
        }
        if (entry.target.type === 'item' && state.items.has(id)) {
          apply(state.items, id, entry, changes(payload.fields as Record<string, unknown>));
        }
        if (entry.target.type === 'leave' && state.leaves.has(id)) {
          apply(state.leaves, id, entry, changes(payload.fields as Record<string, unknown>));
        }
        if (entry.target.type === 'parallel' && state.parallel.has(id)) {
          apply(state.parallel, id, entry, changes(payload.fields as Record<string, unknown>));
        }
        break;
      case 'join.request': {
        const fields = changes(payload) as Pick<JoinRequest, 'empNo' | 'name' | 'roles' | 'granted' | 'pending' | 'sameName' | 'nameTyped' | 'pool'>;
        // 同一次写入的 person.upsert 还没重放：这里看到的是提交时的名单
        const listed = [...state.people.values()].some(({ value }) => value.empNo === fields.empNo);
        state.joins.set(id, { ...fields, id, listed, status: fields.pending.length ? '待批' : '已批', submittedAt: entry.at,
          ...(entry.reason ? { note: entry.reason } : {}), ...(fields.pending.length ? {} : { decidedAt: entry.at }) });
        break;
      }
      case 'join.approve':
      case 'join.reject':
      case 'join.withdraw': {
        const old = state.joins.get(id);
        if (!old) break;
        const resolution = changes(payload).resolution as JoinRequest['resolution'] | undefined;
        state.joins.set(id, { ...old, status: entry.kind === 'join.approve' ? '已批' : entry.kind === 'join.reject' ? '已驳回' : '已撤回',
          decidedBy: entry.by, decidedByName: entry.byName, decidedAt: entry.at,
          ...(entry.reason ? { reason: entry.reason } : {}), ...(resolution ? { resolution } : {}) });
        break;
      }
      case 'entry.revoke':
      // 只是标记，不改任何算出来的数；确认状态、待纳入由各自的推算读记录（6.12 节）
      case 'train.confirm':
      case 'intake.keep':
        break;
    }
  }
}

