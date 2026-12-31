// 两份 State 的差 ⇄ 改动清单。落库、重放、网页增量更新都用它，规则改了历史也不变。
import type { Id, Json, State } from './types.ts';

/**
 * - 改字段   { key: 'tasks/K12', field: 'people', before: ['dev1'], after: ['dev2'] }
 * - 新增字段 只有 after；删字段只有 before
 * - 新增记录 { key: 'tasks/K12', after: {…} }；删除记录 { key: 'tasks/K12', before: {…} }
 * - 单值     { key: 'order', before: […], after: […] }
 * - 单个对象 { key: 'refresh', field: 'runs', … }、{ key: 'roleLevels', field: '开发经理', before: 4, after: 3 }
 * - 日历改动 { key: 'calendar/2027-03-13', after: {…} }
 * 没有 before 或 after 就是原来没有、现在没有了，和值是 null 是两回事：一律用 Object.hasOwn 判断。
 */
export interface Change { key: string; field?: string; before?: Json; after?: Json }

// 每个字段归哪一类。State 加了字段、这里没写，类型检查就过不去
const HOW = {
  v: 'skip',
  today: 'skip',
  calendar: 'calendar',
  seq: 'one',
  sourceOn: 'one',
  order: 'one',
  roleLevels: 'object',
  refresh: 'object',
  people: 'table',
  groups: 'table',
  components: 'table',
  versions: 'table',
  trains: 'table',
  shifts: 'table',
  demands: 'table',
  contents: 'table',
  targets: 'table',
  srs: 'table',
  ars: 'table',
  tasks: 'table',
  needs: 'table',
  rounds: 'table',
  others: 'table',
  loans: 'table',
  hands: 'table',
  diffs: 'table',
  applies: 'table',
} as const satisfies Record<keyof Required<State>, 'skip' | 'calendar' | 'one' | 'object' | 'table'>;

/** 系统记的标记，查冲突时不算 */
export const MARKS: ReadonlySet<string> = new Set(['called', 'nudged', 'canOn', 'rrAsk']);

type Obj = Record<string, unknown>;
const NONE: Obj = {};
const has = (o: object, k: string) => Object.hasOwn(o, k);

/** 内容一样，键的先后不算 */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => same(x, (b as unknown[])[i]));
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => has(b, k) && same((a as Obj)[k], (b as Obj)[k]));
}

/** undefined、NaN、无穷大存成 JSON 会变样，重放就对不上：当场报错，不悄悄存进去 */
function sound(v: unknown, at: string): Json {
  if (v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return v;
  if (Array.isArray(v)) for (let i = 0; i < v.length; i++) sound(v[i], `${at}[${i}]`);
  else if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype)
    for (const k in v) sound((v as Obj)[k], `${at}.${k}`);
  else throw new Error(`${at} 是 ${String(v)}，不能存`);
  return v as Json;
}
function put(out: Change[], key: string, field: string | undefined, a: Obj, b: Obj, k: string) {
  const at = field === undefined ? key : `${key}.${field}`;
  out.push({
    key,
    ...field === undefined ? {} : { field },
    ...has(a, k) ? { before: sound(a[k], at) } : {},
    ...has(b, k) ? { after: sound(b[k], at) } : {}
  });
}
function fields(key: string, a: Obj, b: Obj, out: Change[]) {
  for (const f in b) if (!has(a, f) || !same(a[f], b[f])) put(out, key, f, a, b, f);
  for (const f in a) if (!has(b, f)) put(out, key, f, a, b, f);
}
function table(name: string, a: Obj, b: Obj, out: Change[]) {
  if (a === b) return;
  for (const id in a) if (!has(b, id)) put(out, `${name}/${id}`, undefined, a, b, id);
  for (const id in b)
    if (!has(a, id)) put(out, `${name}/${id}`, undefined, a, b, id);
    else if (a[id] !== b[id]) fields(`${name}/${id}`, a[id] as Obj, b[id] as Obj, out);
}

/** before → after 改了哪些。today 和日历文件里的内容不算 */
export function diffState(before: State, after: State): Change[] {
  const out: Change[] = [], A: Obj = { ...before }, Z: Obj = { ...after };
  for (const [k, how] of Object.entries(HOW)) {
    if (how === 'table') table(k, (A[k] ?? NONE) as Obj, (Z[k] ?? NONE) as Obj, out);   // 以前没有的表当成空的
    else if (how === 'calendar') table(k, before.calendar.edits, after.calendar.edits, out);
    else if (how === 'object') {
      if (A[k] !== Z[k]) fields(k, A[k] as Obj, Z[k] as Obj, out);
    } else if (how === 'one' && !same(A[k], Z[k])) put(out, k, undefined, A, Z, k);
  }
  return out;
}

/** 套上改动，给一份新的；没变的表和记录还是原来那一个。认不出的键报错，不悄悄丢掉 */
export function applyChanges(state: State, changes: readonly Change[]): State {
  if (!changes.length) return state;
  const next = { ...state } as State & Obj, fresh = new Set<unknown>([next]);
  // 这次第一次动到才复制一份
  const own = (o: Obj, k: string): Obj => {
    if (!fresh.has(o[k])) fresh.add(o[k] = { ...o[k] as Obj });
    return o[k] as Obj;
  };
  for (const c of changes) {
    const { key, field } = c, cut = key.indexOf('/'), name = cut < 0 ? key : key.slice(0, cut), id = cut < 0 ? null : key.slice(cut + 1);
    const how = has(HOW, name) ? HOW[name as keyof State] : 'skip';
    if (field === '__proto__' || id === '__proto__') throw new Error('改动清单里有不能用的名字');
    const set = (o: Obj, k: string) => {
      if (has(c, 'after')) o[k] = c.after;
      else delete o[k];
    };
    if (how === 'one' && id === null && field === undefined && has(c, 'after')) next[name] = c.after;
    else if (how === 'object' && id === null && field !== undefined) set(own(next, name), field);
    else if ((how === 'table' || how === 'calendar') && id) {
      const t = how === 'table' ? own(next, name) : own(own(next, name), 'edits');
      if (field === undefined) set(t, id);
      else if (!has(t, id)) throw new Error(`改动清单对不上：没有 ${key}`);
      else set(own(t, id), field);
    } else throw new Error(`认不出这条改动：${JSON.stringify(c)}`);
  }
  return next;
}

/** 这条改动说的是哪个对象：'tasks/K12' → { table: 'tasks', id: 'K12' }；单值没有 id */
export function objectOf(c: Change): { table: keyof State; id: Id | null } {
  const i = c.key.indexOf('/');
  return { table: (i < 0 ? c.key : c.key.slice(0, i)) as keyof State, id: i < 0 ? null : c.key.slice(i + 1) };
}
