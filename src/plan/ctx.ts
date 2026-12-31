// 当前数据和身份。核心里所有“现在的数据、我是谁”都从这里取，不另外存。
// 服务端每次用 within 包住一段同步代码；网页用 use 换当前数据。
import type { Ability, Item, Params, Pull, Reason, Why } from './pull.ts';
import type { Day, Id, Level, LogLine, Notice, Past, Person, PullResult, State } from './types.ts';

/** 问来源的一项能力 */
export type Able = Ability;

/** 问的时候带的。from 是上次回答里的记号 */
export type Ask = Params & { from?: string | null };

/** 来源的一次回答 */
export interface Answer {
  result: PullResult;
  /** raw 是来源自己的字段，看板不取 */
  items: (Item & { raw?: unknown })[];
  /** 问了、没给的编号和原因 */
  missing: { no: string | null; why: Why }[];
  /** 来源说一共几条，没说是 null */
  total: number | null;
  /** 接着取的记号 */
  more: string | null;
  reason?: Reason;
  asOf?: string;
  sure?: true;
}

/** 接的是什么来源。没有它，或者 State.sourceOn 是 false，就是没接 */
export interface Platform {
  /** 换了来源、换了情况就变，之前查的作废 */
  key: string;
  able: readonly Able[];
  /** 一个 RR 号的例子：输入框照它提示，也照它认写法 */
  example?: string;
  /** 平台上一个完整版本号的写法，只作提示 */
  versionExample?: string;
  /** 完整版本号的写法：部件的标识或名称 → 写法，键是空串的管所有部件 */
  versionFormat?: Record<string, string>;
  /** 当场问。只有模拟来源能这么问；真的来源由服务端先查好，放进 pulls */
  ask?(what: Able, args: Ask): Answer;
}

/** 查过的结果，编号 → 那一份。引入、关联、刷新只认编号，用的就是人看过的那一份 */
export type PullStore = Map<string, Pull>;

/** 配置文件里定的几个数：“即将空出的人”看几个工作日，最近几天里排多几天算“经常排多” */
export interface Limits { freeSoonWorkdays: number; overload: { windowDays: number; minDays: number } }
const LIMITS: Limits = { freeSoonWorkdays: 10, overload: { windowDays: 60, minDays: 12 } };

/** 更正历史要用到哪几天、哪几个人的记录 */
export interface Need { from: Day; to: Day; ids: Id[] }

export interface Ctx {
  state: State;
  me: Person | null;
  /** 冻结的历史，过了的日子优先用它。只有近一段 */
  past?: Past;
  /** 最早有人力记录的那天，可能比 past 早 */
  first?: Day;
  /** 更正历史时另取的更早几天，只保证有要更正的那几个人 */
  older?: Past;
  /** 网页：更正要用的更早几天还没取到时，返回给人看的话 */
  awaiting?: (need: Need) => string | null;
  pulls?: PullStore;
  platform?: Platform;
  /** 统一账号模式的规则；选人模式没有 */
  rules?: { admins: readonly string[]; approveFromLevel: Level };
  logs?: LogLine[];
  notices?: Notice[];
  /** 正在看过去的哪一天：只能看，什么都不能办 */
  asOf?: Day;
  /** 没给就用默认值，从 limitsNow 取 */
  limits?: Limits;
}

let cur: Ctx | null = null;

/** 网页：换当前数据 */
export function use(ctx: Ctx): void { cur = ctx; }

/** 服务端：在这份数据里跑一段同步代码，跑完复原。里面不能等 */
export function within<T>(ctx: Ctx, f: () => T): T {
  const was = cur;
  cur = ctx;
  try {
    const r = f();
    if (r && typeof (r as { then?: unknown }).then === 'function') throw new Error('within 里只能跑同步代码');
    return r;
  } finally { cur = was; }
}

export function now(): Ctx {
  if (!cur) throw new Error('还没有当前数据：服务端用 within 包住，网页先 use');
  return cur;
}
export const stateNow = (): State => now().state;
export const meNow = (): Person | null => now().me;
export const limitsNow = (): Limits => now().limits ?? LIMITS;
export const personNow = (id: Id): Person | undefined => now().state.people[id];
/** 有没有当前数据。载入模块的时候还没有 */
export const started = (): boolean => !!cur;
