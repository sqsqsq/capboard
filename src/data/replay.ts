import type { BufferUse, Item, Leave, Parallel, Person, Sourced, SourceRef, TrainParam } from '../core/model.ts';
import { requestFields } from '../core/request-fields.ts';
import type { Entry } from './store.ts';

export interface Snapshot {
  version: number;
  lastWriteAt: string | null;
  people: Map<string, Sourced<Person>>;
  items: Map<string, Sourced<Item>>;
  returnedCardChanges: Set<string>;
  leaves: Map<string, Sourced<Leave>>;
  parallel: Map<string, Sourced<Parallel>>;
  trainParams: Map<string, Sourced<TrainParam>>;
  savedTrials: Map<string, Entry>;
  bufferUses: Sourced<BufferUse>[];
  boarding: Map<string, Entry>;
  reports: Map<string, Entry>;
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

function changes(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(payload).map(([key, pair]) => [
    key, Array.isArray(pair) && pair.length === 2 ? pair[1] : pair,
  ]));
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

export function replay(entries: readonly Entry[]): Snapshot {
  const ordered = [...entries].sort((a, b) => a.seq - b.seq);
  const latest = ordered.at(-1);
  const state: Snapshot = {
    version: latest?.seq ?? 0, lastWriteAt: latest?.at ?? null, people: new Map(), items: new Map(),
    leaves: new Map(), parallel: new Map(), trainParams: new Map(), savedTrials: new Map(), bufferUses: [],
    boarding: new Map(), reports: new Map(), returnedCardChanges: new Set(),
  };
  const revoked = new Set(ordered.filter((entry) => entry.kind === 'entry.revoke').map((entry) => entry.payload.seq));
  for (const entry of ordered) {
    if (revoked.has(entry.seq)) continue;
    const id = entry.target.id;
    const { payload } = entry;
    const date = entry.at.slice(0, 10);
    switch (entry.kind) {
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
      case 'train.param':
        apply(state.trainParams, id, entry, { ...changes(payload), train: id });
        break;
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
        apply(state.items, id, entry, { ...(entry.kind === 'item.create' ? { status: '排队' } : {}), ...next, id });
        break;
      }
      case 'queue.reorder': {
        const ids = payload.ids as string[];
        ids.forEach((itemId, index) => apply(state.items, itemId, entry, { queueOrder: index + 1 }));
        break;
      }
      case 'item.accept':
        apply(state.items, id, entry, accept(payload));
        break;
      case 'acceptance.pass':
        apply(state.items, id, entry, { acceptance: { ...payload, by: entry.by, recordedOn: date } });
        break;
      case 'train.boarding': {
        state.boarding.set(id, entry);
        if (typeof payload.boardedTrain === 'string') {
          apply(state.items, id, entry, {
            boardedTrain: payload.boardedTrain, status: '已完成', todayPhase: payload.todayPhase, todayPhaseDate: date,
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
      case 'entry.revoke':
        break;
    }
  }
  return state;
}

