// 开着的抽屉、回执、没保存先问。画出来的样子在 drawer.tsx、shell.tsx、link.tsx。
import type { VNode } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { Form, Id, Link, Preview } from '../../plan/types.ts';
import { guard, mark, pastDay, version, type Outcome, type Trouble } from '../client.ts';
import { go, refresh, route, type Kids, type Params } from './kit.tsx';
import { act, stopped, store } from './store.ts';
import { tipHide } from './tips.ts';

/* ───── 表单登记：页面只写“填什么”，保存、预览、回执都由抽屉管 ───── */

/** 抽屉里填的值、能选的，按操作各不相同；写表单的人用 FormDef<V, O, P> 标上，P 是预览里自己那几样 */
export type Vals = Form['vals'];
export type Opts = Form['opts'];

/** 画一格：name 是 payload 里的字段，出错时红字就写在这一格下面 */
export type Put = (name: string, spec: Spec) => VNode;
export interface Spec {
  kind?: 'text' | 'area' | 'num' | 'pct' | 'date' | 'select' | 'seg' | 'shift' | 'person' | 'people' | 'batch' | 'check';
  label?: Kids;
  /** 标题后面的小字 */
  note?: Kids;
  /** 这一格下面的小字；有错时让位给错误 */
  hint?: Kids;
  /** 标题已经写明要选什么的：没选不标红，点了保存才标框，也不重复那句话。服务端退回来的照样写全 */
  quiet?: boolean;
  value?: unknown;
  // 每种控件给的值不一样，由写的人标
  onChange?: (value: never) => void;
  /** 现成的控件不够用时自己画 */
  render?: (p: { id: string; bad: boolean; value: Vals[string]; onChange(value: unknown): void }) => Kids;
  [rest: string]: unknown;
}
/** 影响里的一组。title 是 人、组、会改、接下来 的，显示时换成全站的叫法 */
export interface Group { title: string; rows: GroupRow[] }
/** 写影响的人常写“有才列这一组”：条件 && 一组。没有的那几个由抽屉去掉 */
export type Groups = (Group | false | number | '' | null | undefined)[];
export interface GroupRow { name: Kids; sub?: Kids; from?: Kids; to?: Kids; status?: string | null; note?: Kids }

export interface FormCtx<
  O = Opts,
  P = Preview
> {
  opts: O;
  /** 改几格 */
  set(part: Vals): void;
  pv: P;
  payload: Vals;
  /** “现在”那几句 */
  now: string[];
  /** 只看的抽屉：look 给的内容 */
  see: Look | null;
  /** 从来源查，要等：查的时候底部写“正在查询”，能取消；没查成的写在抽屉上面 */
  query<T>(ask: (stop: AbortSignal) => Promise<T>): Promise<T | undefined>;
  asking: boolean;
  shut(): void;
  /** 只看的抽屉里办完一件事：事情还在就写在上面，没了就收起 */
  done(receipt: Slip): void;
}
export interface Look { title: string; note?: Kids; [more: string]: unknown }
/** 不走 act 的事自己带这几样，写法和 act 一样 */
export interface Doer {
  can(type: string, payload: Vals): { ok: boolean; reason: string };
  name(type: string, payload: Vals): string;
  form(type: string, payload: Vals): Omit<Form, 'note'> & { note?: Kids };
  preview(type: string, vals: Vals): Preview;
  commit(type: string, vals: Vals, base?: number): Promise<Outcome>;
}
export interface FormDef<
  V = Vals,
  O = Opts,
  P = Preview
> {
  /** 不开抽屉，去某一页办 */
  go?(payload: Vals): [page: string, params?: Params];
  /** 只看的抽屉：没有要填的，也没有保存。事情没了返回空，就自己收起 */
  look?(payload: Vals): Look | null | undefined;
  own?: Doer;
  /** 没办就关了 */
  left?(): void;
  body?(f: Put, v: V, ctx: FormCtx<O, P>): Kids;
  /** 打开就办一次，比如先查来源 */
  first?(v: V, ctx: FormCtx<O, P>): void;
  /** 顶替底部的主按钮：off 是现在不能点的原因，onClick 是不走保存、做别的 */
  main?(v: V, ctx: FormCtx<O, P>): { label?: string; off?: string | null; onClick?(): void } | null | undefined | false;
  submit?: string | ((v: V, ctx: FormCtx<O, P>) => string);
  /** 超出上限也要办时按钮写什么 */
  force?(v: V, ctx: FormCtx<O, P>): string | null | undefined;
  /** full：整屏宽，影响排在下面，给横竖都多的表用 */
  wide?: boolean | 'full' | ((v: V, ctx: FormCtx<O, P>) => boolean);
  impact?(pv: P, v: V, ctx: FormCtx<O, P>): Groups;
  after?(receipt: Slip): void;
  /** 原因的几个现成说法 */
  reasons?: string[];
  /** 不管要不要，都给一格原因 */
  reason?: boolean;
  /** 还没填够时影响那里写什么 */
  wait?: string;
  /** 影响里先列“会改什么” */
  list?: boolean;
  /** 能选的跟着填的变 */
  liveOpts?: boolean;
  noImpact?: boolean;
  /** 影响那一段的标题，不写是“保存后的变化” */
  heading?: string;
  told?: string;
  /** 主按钮旁边先说清这次办几条、几条不办 */
  tally?(v: V, ctx: FormCtx<O, P>): string | null;
  /** 只改看板、不改 DevOps 的，底部写一句 */
  local?: boolean;
  /** 照别处的数预填的几格（如火车规则）：没改过就不发，不然会记成这一条自己单独设的（N-03） */
  lent?: readonly (keyof V & string)[];
}
export const forms: Record<string, FormDef> = {};
// 各表单填的东西不一样，登记在同一张表里只能先忘掉各自的类型；写表单的地方仍按自己的类型查
export const form = <V = Vals, O = Opts, P = Preview>(type: string, def: FormDef<V, O, P>): void => {
  forms[type] = def as unknown as FormDef;
};
export const doer = (type: string): Doer => forms[type]?.own ?? act;

/* ───── 开着的抽屉 ───── */

export interface Opened {
  type: string;
  payload: Vals;
  /** 从哪个抽屉里点来的 */
  from: Opened | null;
  /** 办成了告诉点它的那一页 */
  onDone?: ((r: Slip) => void) | undefined;
  /** 刚才点一下就办没办成，接着说 */
  trouble: Trouble | null;
  key: number;
  at: string;
  /** 填的时候看的是第几版数据 */
  base: number;
  /** 正在收 */
  out?: boolean;
  slip?: Slip | null;
  ask?(e?: Event): void;
}
/** 抽屉里再点别的事，就叠一个在上面；原来那个不拆，填的都在。最后一个在最上面 */
let pile: Opened[] = [], seq = 0;
// 开着的时候换了身份、换到另一天看、演示场景切换了，抽屉就关掉。别人改了数据、过了零点都不关，填的还在
const stamp = () => `${store.me().id}|${pastDay()?.day ?? ''}|${mark()}`;
export const drawers = (): readonly Opened[] => {
  if (pile.length && pile[0].at !== stamp()) pile = [];
  return pile;
};
export const drawer = (): Opened | null => drawers().at(-1) ?? null;

/** 没进来的人要办事：先进来。entry.tsx 放进真的 */
export const door = { signIn: (_next?: () => void): void => {} };
export const signIn = (next?: () => void): void => door.signIn(next);

export const open = (type: string, payload: Vals = {}, trouble: Trouble | null = null, onDone?: (r: Slip) => void): void => {
  tipHide();
  if (stopped()?.code === 'me' && !['sign.in', 'apply.submit', 'scene.pick'].includes(type)) return signIn(() => open(type, payload, trouble, onDone));
  const to = forms[type]?.go;
  // 办不了的照旧开抽屉写原因
  if (to && act.can(type, payload).ok) {
    pile = [];
    return go(...to(payload));
  }
  // 同一件事换一条，是换掉不是叠
  const on = drawers().filter((x) => !x.out), top = on.at(-1), from = top?.type === type ? top.from : top ?? null;
  pile = [
    ...on.filter((x) => x !== top || x === from),
    { type, payload, from, trouble, onDone, key: ++seq, at: stamp(), base: version() },
  ];
  refresh();
};
export const close = (): void => {
  pile = [];
  refresh();
};
export const askClose = (): void => {
  const x = drawer();
  if (x?.ask) x.ask();
  else close();
};
/** 收掉这一个。quiet：先不重画，后面还有要改的 */
export const drop = (x: Opened, quiet = false): void => {
  pile = pile.filter((y) => y !== x);
  if (!quiet) refresh();
};

/* ───── 填的时候数据变了：没动过的跟着新的走，动过的留着 ───── */

type Bag = Record<string, unknown>;
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** 真正发出去的：lent 里没改过的几格不带 */
export const toSend = (v: Vals, was: Vals, lent: readonly string[] = []): Vals => (Object.fromEntries(
  Object.entries(v).filter(([k, x]) => !lent.includes(k) || !same(x, was[k]))
));
const isBag = (x: unknown): x is Bag => !!x && typeof x === 'object';
// 一条一条的，按第一格（编号）对
const noOf = (x: unknown) => (isBag(x) ? Object.values(x)[0] : x);
const find = (l: unknown[], x: unknown) => l.find((y) => same(noOf(y), noOf(x)));
const mix = (was: unknown, now: unknown, v: unknown): unknown => {
  if (same(v, was)) return now;
  if (Array.isArray(v) && Array.isArray(was) && Array.isArray(now))
    return [
      ...v.filter((x) => find(was, x) === undefined || find(now, x) !== undefined).map(
        (x) => (find(was, x) === undefined ? x : mix(find(was, x), find(now, x), x))
      ),
      ...now.filter((x) => find(was, x) === undefined && find(v, x) === undefined),
    ];
  if (!isBag(was) || !isBag(now) || !isBag(v) || Array.isArray(v)) return v;
  return Object.fromEntries(Object.keys({ ...now, ...v }).map((k) => [k, mix(was[k], now[k], v[k])]));
};
export const merge = <T,>(was: T, now: T, v: T): T => mix(was, now, v) as T;

/* ───── 回执 ───── */

/** 核心给的回执直接能用；页面自己写的只要 title */
export interface Slip {
  title: string;
  tone?: string;
  changes?: string[];
  next?: (string | { say?: string; text: string })[];
  notified?: (Id | { name: string })[];
  /** 刚办的那一条 */
  link?: Link | null;
  act?: { label: string; onClick?(): void; to?: Partial<Record<'type' | 'page' | 'kind' | 'id', string>> & Vals } | null;
  act2?: Slip['act'];
  /** 成批办的，这次没办的几条 */
  left?: { id: Id; name: string; why: string }[];
}
let slip: (Slip & { at: string; key: number }) | null = null;
/** 给了就换上，null 是收起，不给是问现在有没有。只在办这件事的那一页、那个身份、那一天；内容在通知和改动记录里都有 */
export const receipt = (r?: Slip | null): typeof slip => {
  const at = [route().path, store.me().id, store.today()].join('|');
  if (r !== undefined) {
    slip = r && { ...r, at, key: ++seq };
    refresh();
  }
  if (slip && slip.at !== at) slip = null;
  return slip;
};

/* ───── 没保存先问 ───── */

const dirty = new Set<symbol>();
export const unsaved = guard.dirty = (): boolean => dirty.size > 0;
/** 有没保存的内容时传 true：点导航、后退、换日子、刷新、关网页都会先问。返回的函数当场放开，存好了马上要换页时用 */
export const useUnsaved = (yes: boolean): (() => void) => {
  const key = useRef(Symbol()).current, free = () => { dirty.delete(key); };
  if (yes) dirty.add(key);
  else free();
  useEffect(() => free, []);
  return free;
};
let going: (() => void) | null = null;
/** 正等着人答“放弃并离开”还是“继续填写”的那一步 */
export const leaving = (): typeof going => going;
/** 有没保存的就先问一句，点了“放弃并离开”才走 */
export const leave = (to: () => void): void => {
  if (!unsaved()) return to();
  going = to;
  refresh();
};
export const answer = (yes: boolean): void => {
  const to = going;
  going = null;
  if (yes) {
    dirty.clear();
    close();
    to?.();
  } else refresh();
};
