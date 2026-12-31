// 登记处：每种操作（def）和各页要显示的内容（q）都挂在这里。
// 单独一个文件，运行时不引用别的模块：各文件一载入就要往这里登记，它必须先准备好。
import type { Calc } from './calc.ts';
import type { Done, Fields, In } from './fields.ts';
import type { Say } from './say.ts';
import type { FieldError, Id, Person, Role, Run } from './types.ts';

type Not = null | undefined | false | '';
/** 每种操作都能带的原因 */
type Why = { reason?: string | null };
/** 打开、检查时的参数 */
export type Args<F extends Fields> = In<F> & Why;
/** 执行时的参数 */
export type Full<F extends Fields> = Done<F> & Why;

/** 抽屉打开时的样子。vals 是预填，opts 是给页面选的 */
export interface FormOf<V, O> { title?: string; now?: (string | Not)[]; vals?: V; opts?: O; note?: string }
export interface Checked { errors?: (FieldError | Not)[]; warnings?: (string | Not)[]; needReason?: string }
/** 照哪条记录填的：key 和改动记录里的写法一样，如 trains/a8；cells 是那一格里用到的几样，没写就是整格 */
export interface Source { key: string; field?: string; cells?: readonly string[] }
/** 试办完以后手里的东西。did 是 run 交出来的 */
export interface After<P, R> { c: Calc; S: Say; x: Run<P>; did: R }

/** 一种写操作。c、S 是改之前的数据和说法，p 是整理过的参数，me 是办的人 */
export interface Def<F extends Fields, V, O, R, E> {
  /** 参数的字段表。没写的，收到什么就是什么 */
  in?: F;
  /** 按钮和标题上的名字。列操作清单时没有参数 */
  name: string | ((c: Calc, p: Partial<Args<F>>) => string);
  /** 要几级 */
  need: number | ((c: Calc, p: Args<F>) => number);
  /** 等级不够、但这件事归本人的：归他就给出最低要几级 */
  own?(c: Calc, p: Args<F>, me: Person | null): { level: number } | Not;
  /** 归谁办，不够等级时说给他听 */
  ownNote?: string | ((c: Calc, p: Args<F>, me: Person | null, S: Say) => string);
  /** 动到哪几个组，每一项都要归本人办（mayRun），归他办就不看等级。一项里又是几个组的，有一个归他就行。空的照等级看 */
  groups?(c: Calc, p: Args<F>, me: Person | null): (Id | Not | (Id | Not)[])[];
  /** 等级、分组都说不清的：不归这个人办时说的话 */
  deny?(c: Calc, p: Args<F>, me: Person | null, S: Say): string | Not;
  /** 限定的角色 */
  roles?: Role[];
  /** 动到哪几列火车，每一项都要归本人管。一项里又是几列的，有一列归他就行 */
  train?(c: Calc, p: Args<F>, me: Person | null): (Id | Not | (Id | Not)[])[];
  /** 有的火车不归本人管时说的话。没写就说“仅……的管理人可执行此操作” */
  trainNote?(c: Calc, p: Args<F>, me: Person | null, S: Say): string;
  /** 不归本人的那几行由 check 逐行报，别的行照办 */
  byRow?: boolean;
  /** 眼下为什么不该办；能办是空 */
  gate?(c: Calc, p: Args<F>, S: Say, me: Person | null): string | Not;
  form?(c: Calc, p: Args<F>, S: Say, me: Person | null): FormOf<V, O>;
  check?(c: Calc, p: Args<F>, S: Say, me: Person | null): Checked;
  /** 带来的数是照别的哪几条记录填的：那几条在打开以后被别人改过，保存时要拦（N-03）。只写真的带了的那几格；这次要写的记录不用写 */
  from?(c: Calc, p: Args<F>): Source[];
  /** 改数据。没登录也能办的（need 是 0），me 可能是 null */
  run(x: Run<Full<F>>): R;
  /** 预览上多给的结论。done 是 null：检查没过，没有试办 */
  extra?(c: Calc, p: Args<F>, S: Say, done: After<Full<F>, R> | null, me: Person | null): E & {
    warnings?: (string | Not)[];
    /** 为什么要写原因 */
    needReason?: string;
  };
  /** 有人或组比原来超得更多时，要写原因 */
  load?: boolean;
  /** 只看这几个人超没超 */
  loadOf?(x: Run<Full<F>>): Id[];
  /** 还在组里商量的，不惊动提出人 */
  inside?: boolean;
  /** 不自动通知受影响的人 */
  quiet?: boolean;
  /** 没写原因时替他写的 */
  why?(p: Args<F>): string;
  /** 不用填什么，点一下就办 */
  once?: boolean | ((c: Calc, p: Args<F>) => boolean);
}
/** 登记好的一种操作。只用来取类型，运行时就是那个名字 */
export interface Op<K extends string, F extends Fields, V, O, E> { type: K; in: F; vals: V; opts: O; extra: E }
export type AnyDef = Def<Fields, object, object, unknown, object>;

export const defs: Record<string, AnyDef> = Object.create(null);
export function def<K extends string, F extends Fields = Record<never, never>, V = object, O = object, R = void, E = object>(
  type: K,
  d: Def<F, V, O, R, E>
): Op<K, F, V, O, E> {
  if (defs[type]) throw new Error(`${type} 定义了两次`);
  defs[type] = d as AnyDef;                         // 表里放的是各种参数的操作，取出来时参数都先按它自己的 in 整理过
  return { type } as Op<K, F, V, O, E>;                        // 其余几格只在类型里有
}

/** 各页要显示的内容。用的人从 query.ts 引入，保证都登记好了 */
export const q = {} as typeof import('./query.ts').q;
