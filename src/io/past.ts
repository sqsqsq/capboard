// 以前改过什么：文件比库里旧的，靠这里认出来。
import { createHash } from 'node:crypto';
import { applyChanges, type Change } from '../plan/changes.ts';
import type { Day, Id, State } from '../plan/types.ts';
import { pair } from './find.ts';
import type { Ref } from './sheets.ts';

/** 一次操作的记录。 */
export interface PastAct { seq: number; at: string; byName: string; changes: readonly Change[] }
export interface Step { act: PastAct; change: Change }
/** 库里的一条，不管是哪张表。 */
export type Rec = Record<string, unknown>;

export const recOf = (s: State, { table, id }: Ref): Rec | undefined => (s[table] as unknown as Record<Id, Rec>)[id];

/**
 * 导出的文件带的记号：起点什么时候建的、到那一版为止每次操作是谁哪刻办的。版本号每个看板都从头数，
 * 只有这一串也一样，才是这个看板（或者同一份备份）导出来的。只存算出来的十六位，不带人名。
 */
export function markOf(origin: string, acts: readonly PastAct[], version: number): string {
  const seen = acts.filter(({ seq }) => seq <= version), hash = createHash('sha256').update(origin);
  for (const { seq, at, byName, changes } of seen) hash.update(`\n${seq} ${at} ${byName} ${changes.length} ${changes[0]?.key ?? ''}`);
  return hash.update(JSON.stringify(seen.at(-1)?.changes ?? [])).digest('hex').slice(0, 16);
}

/** 把后来的改动倒着套回去，得到那一版的样子。对不上的回 null，当成没有版本的文件。 */
export function asOf(state: State, acts: readonly PastAct[], version: number): State | null {
  const back = acts.filter(({ seq }) => seq > version).flatMap(({ changes }) => changes).reverse().map((change): Change => {
    const { before, after, ...at } = change;
    return {
      ...at,
      ...Object.hasOwn(change, 'after') ? { before: after } : {},
      ...Object.hasOwn(change, 'before') ? { after: before } : {},
    };
  });
  try { return applyChanges(state, back); } catch { return null; }
}

/** 每条记录被改过的几次，新的在前。 */
export function stepsOf(acts: readonly PastAct[]): Map<string, Step[]> {
  const out = new Map<string, Step[]>();
  for (const act of [...acts].reverse()) {
    for (const change of [...act.changes].reverse()) {
      const step = { act, change };
      out.get(change.key)?.push(step) ?? out.set(change.key, [step]);
    }
  }
  return out;
}

/** 这次改动以前，这条记录是什么样；还没有它的是 undefined。 */
export function undo(rec: Rec | undefined, change: Change): Rec | undefined {
  const { field, before } = change;
  if (field === undefined) return before as Rec | undefined;
  const { [field]: _now, ...rest } = rec ?? {};
  return Object.hasOwn(change, 'before') ? { ...rest, [field]: before } : rest;
}

/** 没写编号的行靠什么认：新的一行和它一样，就是以前有过的那条。 */
export const nameKey = (table: string, ...parts: (string | null | undefined)[]): string => pair(table, ...parts);
function keysOf(table: string, id: Id, rec: Rec): string[] {
  const one = rec as {
    name?: string; no?: string; trainId?: Id; personId?: Id; groupId?: Id; demandId?: Id; phase?: string; componentId?: Id;
    from?: Day; leaves?: { from: Day }[]; maps?: { componentId: Id }[];
  };
  switch (table) {
    case 'people': return [nameKey(table, one.name), ...(one.leaves ?? []).map(({ from }) => nameKey('leaves', id, from))];
    case 'shifts': return [nameKey(table, one.trainId, one.no), ...(one.maps ?? []).map((map) => nameKey('maps', id, map.componentId))];
    case 'others': return [nameKey(table, one.name, one.personId, one.personId ? null : one.groupId, one.from)];
    case 'contents': return [nameKey(table, one.demandId, one.name)];
    case 'tasks': {
      const parts = [table, one.demandId, one.phase, one.name] as const;
      return [nameKey(...parts), nameKey(...parts, one.componentId)];
    }
    default: return [nameKey(table, one.name)];
  }
}
const NAMED = ['people', 'groups', 'components', 'trains', 'shifts', 'demands', 'contents', 'others', 'tasks'] as const;

/** 以前有、现在没有了的，是哪次操作删掉或改掉的。 */
export function goneOf(state: State, steps: ReadonlyMap<string, Step[]>): Map<string, PastAct> {
  const out = new Map<string, PastAct>();
  for (const [key, all] of steps) {
    const cut = key.indexOf('/'), table = NAMED.find((name) => name === key.slice(0, cut)), id = key.slice(cut + 1);
    if (!table) continue;
    let rec = recOf(state, { table, id });
    for (const { act, change } of all) {
      rec = undo(rec, change);
      for (const name of rec ? keysOf(table, id, rec) : []) if (!out.has(name)) out.set(name, act);
    }
  }
  if (!out.size) return out;
  for (const table of NAMED) {
    for (const [id, rec] of Object.entries(state[table])) for (const name of keysOf(table, id, rec as unknown as Rec)) out.delete(name);
  }
  return out;
}
