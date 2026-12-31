// 操作的参数：每种操作写一份字段表（def 的 in），运行时检查和静态类型都从这一份来。
// 收到的东西不可信：可能缺、类型不对、编号不存在、特别长。这里挡住，后面的检查和执行拿到的都合用。
//
// 分两步。形状不对（该是字的传了数组、编号不存在）一进来就挡；填得不全、超出范围的，先让操作自己的 check 说，
// 它没说到的再由 rest 补上。这样操作自己的话优先，漏了也有底。
import * as B from './base.ts';
import type { Day, FieldError, Id, State } from './types.ts';

/** must 打开时就要有；fill 打开时可以先空着，保存时一定有；may 可以一直没有 */
export type Mark = 'must' | 'fill' | 'may';
type Is = 'id' | 'text' | 'word' | 'day' | 'num' | 'flag' | 'list' | 'map' | 'obj' | 'or';

/** 一种值。I 是打开、检查时看到的类型，D 是执行时看到的类型，两个只在里面有 fill 的时候不一样 */
export interface Kind<I, D = I, M extends Mark = 'may'> {
  mark: M;
  is: Is;
  /** 空着时说的话 */
  ask: string;
  /** 把收到的整理成合用的，形状不对就抛 Bad */
  read(v: unknown, s: State, at: string): I;
  /** 整理过的还差什么：该填的空着，或者超出范围 */
  rest(v: I, at: string): FieldError | null;
  /** 里面还有字段的：坏参数测试照着往下走 */
  inside?: Fields;
  /** 静态类型用，运行时没有 */
  done?: D;
}
export type Fields = Record<string, Kind<unknown, unknown, Mark>>;

type Seen<K> = K extends Kind<infer I, unknown, Mark> ? I : never;
type Kept<K> = K extends Kind<unknown, infer D, Mark> ? D : never;
type Flat<T> = { [K in keyof T]: T[K] } & {};
type Marked<F extends Fields, M extends Mark> = { [K in keyof F]: F[K]['mark'] extends M ? K : never }[keyof F];

/** 打开、检查时的参数：must 一定有，别的都可能空着 */
export type In<F extends Fields> = Flat<
  { [K in Marked<F, 'must'>]: Seen<F[K]> } & { [K in Marked<F, 'fill' | 'may'>]?: Seen<F[K]> | null }
>;
/** 执行时的参数：must、fill 一定有 */
export type Done<F extends Fields> = Flat<
  { [K in Marked<F, 'must' | 'fill'>]: Kept<F[K]> } & { [K in Marked<F, 'may'>]?: Kept<F[K]> | null }
>;

/** 参数不合用。lost：指到的那条已经没了 */
export class Bad extends Error {
  field: string;
  lost: boolean;
  constructor(field: string, text: string, lost = false) {
    super(text);
    this.field = field;
    this.lost = lost;
  }
}
const CHOOSE = '选项无效，请重新选择';

const kind = <T>(is: Is, ask: string, read: Kind<T>['read'], rest: Kind<T>['rest'] = () => null): Kind<T> => (
  { mark: 'may', is, ask, read, rest }
);

/* ---------- 单个的值 ---------- */
/** 有编号的那几张表 */
export type TableName = { [K in keyof State]-?: Required<State>[K] extends Record<Id, { id: Id } | { no: string }> ? K : never }[keyof State];
/** 看板里有的一条，存的是编号 */
export const id = (table: TableName): Kind<Id> => kind('id', '请选择', (v, s, at) => {
  if (typeof v === 'string' && Object.hasOwn(s[table] ?? {}, v)) return v;
  throw new Bad(at, typeof v === 'string' ? '所选内容已不存在，请重新选择' : CHOOSE, true);
});
/** 一段字，最多 max 个。头尾的空格留着，各操作自己去 */
export const text = (max = 2000): Kind<string> => kind('text', '请填写内容', (v, _, at) => {
  if (typeof v === 'string') return v;
  throw new Bad(at, '内容无效，请重新填写');
}, (v, at) => (v.trim().length > max ? { field: at, text: `最多 ${max} 个字，当前 ${v.trim().length} 个` } : null));
/** 几个词里的一个 */
export const word = <const W extends readonly string[]>(...words: W): Kind<W[number]> => kind('word', '请选择', (v, _, at) => {
  if (words.includes(v as string)) return v as W[number];
  throw new Bad(at, CHOOSE);
});
export const day: Kind<Day> = kind('day', '请选择日期', (v, _, at) => {
  if (B.isDate(v)) return v;
  throw new Bad(at, '日期无效，请重新选择');
});
/** 数字，两头都算 */
export const num = (min: number, max: number): Kind<number> => kind('num', '请填写数字', (v, _, at) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  throw new Bad(at, '请填写数字');
}, (v, at) => (v < min || v > max ? { field: at, text: `请填写 ${min}～${max} 之间的数` } : null));
export const flag: Kind<boolean> = kind('flag', '请选择', (v, _, at) => {
  if (typeof v === 'boolean') return v;
  throw new Bad(at, CHOOSE);
});

/* ---------- 合起来的 ---------- */
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** 会改到对象本身的几个名字，不能当键 */
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
const under = (at: string, k: string | number) => (at ? `${at}.${k}` : String(k));
const first = <T>(l: T[], f: (x: T, i: number) => FieldError | null): FieldError | null => {
  for (const [i, x] of l.entries()) {
    const e = f(x, i);
    if (e) return e;
  }
  return null;
};
const few = (n: number, max: number, at: string) => {
  if (n > max) throw new Bad(at, `一次最多 ${max} 项，当前 ${n} 项`);
};

/** 一串，最多 max 项 */
export const list = <I, D>(of: Kind<I, D, Mark>, max = 1000): Kind<I[], D[]> => ({
  mark: 'may',
  is: 'list',
  ask: '请至少选择一项',
  read: (v, s, at) => {
    if (!Array.isArray(v)) throw new Bad(at, CHOOSE);
    few(v.length, max, at);
    return v.map((x, i) => of.read(x, s, under(at, i)));
  },
  rest: (v, at) => first(v, (x, i) => of.rest(x, under(at, i))),
  inside: { 0: of }
});
/** 一张表：键是编号或单号，最多 max 项 */
export const map = <I, D>(of: Kind<I, D, Mark>, key: Kind<string> = text(200), max = 1000): Kind<Record<string, I>, Record<string, D>> => ({
  mark: 'may',
  is: 'map',
  ask: '请选择',
  read: (v, s, at) => {
    if (!isPlain(v)) throw new Bad(at, CHOOSE);
    const keys = Object.keys(v), out: Record<string, I> = {};
    few(keys.length, max, at);
    for (const k of keys) {
      if (UNSAFE.has(k)) throw new Bad(at, CHOOSE);
      out[key.read(k, s, under(at, k))] = of.read(v[k], s, under(at, k));
    }
    return out;
  },
  rest: (v, at) => first(Object.keys(v), k => of.rest(v[k], under(at, k))),
  inside: { '*': of }
});
/** 一组固定的字段。没写进表里的键去掉 */
export const obj = <F extends Fields>(fields: F): Kind<In<F>, Done<F>> => ({
  mark: 'may',
  is: 'obj',
  ask: '请填写内容',
  read: (v, s, at) => {
    const out = readAll(fields, v, s, at);
    if (out.bad) throw out.bad;
    return out.p;
  },
  rest: (v, at) => restAll(fields, v, at),
  inside: fields
});
/** 两种都行 */
export const or = <A, C>(a: Kind<A>, b: Kind<C>): Kind<A | C> => ({
  ...kind<A | C>('or', a.ask, (v, s, at) => {
    try {
      return b.read(v, s, at);
    } catch {
      return a.read(v, s, at);
    }
  }),
  inside: { a, b }
});
/** 可以是 null，用在一串、一张表里。单个字段不用写，空着就是 null */
export const orNull = <I, D>(k: Kind<I, D>): Kind<I | null, D | null> => ({
  ...k,
  read: (v, s, at) => (v === null ? null : k.read(v, s, at)),
  rest: (v, at) => (v === null ? null : k.rest(v, at))
});

export const must = <I, D>(k: Kind<I, D>): Kind<I, D, 'must'> => ({ ...k, mark: 'must' });
export const fill = <I, D>(k: Kind<I, D>, ask = k.ask): Kind<I, D, 'fill'> => ({ ...k, mark: 'fill', ask });

/* ---------- 一整份 ---------- */
export const GONE = '该内容已不存在，请刷新页面后重试';
/** 逐个字段整理。不合用的那一格去掉，记下第一处；gone 是 must 的没给，或者它指的东西没了 */
export function readAll<F extends Fields>(fields: F, v: unknown, s: State, at = ''): { p: In<F>; bad: Bad | null; gone: boolean } {
  const out: Record<string, unknown> = {}, from = isPlain(v) ? v : {};
  let bad: Bad | null = isPlain(v) ? null : new Bad(at, CHOOSE), gone = false;
  for (const [k, f] of Object.entries(fields)) {
    const had = Object.hasOwn(from, k), x = had ? from[k] : undefined, must = f.mark === 'must';
    // 没填的数、没选的日子，网页给的是空串
    if (x === undefined || x === null || (x === '' && f.is !== 'text')) {
      if (must) {
        gone = true;
        bad = bad || new Bad(under(at, k), GONE);
      } else if (x !== undefined) out[k] = null;
      continue;
    }
    try {
      out[k] = f.read(x, s, under(at, k));
    } catch (e) {
      if (!(e instanceof Bad)) throw e;
      if (must && e.lost) gone = true;
      bad = bad || e;
    }
  }
  return { p: out as In<F>, bad, gone };                       // 留下的每一格都按自己的那一种查过了
}
export function restAll<F extends Fields>(fields: F, p: In<F>, at = ''): FieldError | null {
  const got = p as Record<string, unknown>;
  return first(Object.entries(fields), ([k, f]) => {
    const x = got[k];
    if (x !== undefined && x !== null) return f.rest(x, under(at, k));
    return f.mark === 'may' ? null : { field: under(at, k), text: f.ask };
  });
}
