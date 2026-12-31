// 连接服务端：取数、定时拿增量、保存、认人、看过去某一天。
// 页面要的数还是问核心的 q、act；这里只把服务端的数据搬进 use()，变了就叫大家重画。
import { applyChanges, type Change } from '../plan/changes.ts';
import { use, type Need, type Platform } from '../plan/ctx.ts';
import { unpackPull, type Pull, type PullWire } from '../plan/pull.ts';
import type { Apply, Day, FieldError, Id, Level, LogLine, Notice, Past, Person, Receipt, Role, State } from '../plan/types.ts';

/* ───── 服务端给的 ───── */

export interface Session {
  account: { empNo: string; name?: string } | null;
  me: Id | null;
  level: Level;
  admin: boolean;
  /** 等批的，或最近一条被驳回的 */
  apply: Apply | null;
  /** 几级起要批；选人登录是 null */
  approveFromLevel: Level | null;
  loginMode: { kind: 'pick-person' } | { kind: 'redirect'; url: string } | { kind: 'broken' };
  /** 登录插件认人时出错：不是没登录。Cookie 坏了的，重新登录一次就好 */
  loginError?: boolean;
  instance: '正式' | '体验';
  /** 是哪一份数据 */
  mark: string;
  /** 能切换的演示场景，和现在是哪个。没开的实例没有 */
  scenes?: { id: string; name: string; note: string; group: string }[];
  scene?: string | null;
  people?: { id: Id; name: string; roles: Role[]; group: string | null }[];
  join?: { groups: { id: Id; name: string; kind: string }[]; roles: { role: Role; level: Level }[] };
}
/** 别人（或自己）的一次操作 */
export interface Did { seq: number; at: string; by: Id; byName: string; title: string }
/** 撞上的一次操作：谁、什么时候、把什么从几改成几 */
export interface Clash extends Did { lines?: (string | { name: string; label: string; before: string; after: string })[] }
interface Data {
  version: number;
  /** 是哪一份数据：变了就是整库换过。版本号可能碰巧一样，不能靠它认 */
  mark: string;
  today: Day;
  me: Id | null;
  platform: Platform | null;
  state: State;
  /** 只有近一段 */
  past: Past;
  /** 最早有人力记录的那天，只有全量带 */
  first?: Day;
  /** 升级以前的日子 */
  old?: boolean;
  filling?: Filling;
  /** 配置里定的提醒口径，只有全量带 */
  limits?: { freeSoonWorkdays: number; overload: { windowDays: number; minDays: number } };
}
/** 停用过几天，人力记录还在后台补，past 里暂时没有：页面写“正在整理”。补完会给一次全量 */
export interface Filling { from: Day; to: Day }
type More = Omit<Data, 'state' | 'past' | 'mark'> & { changes: Change[]; acts?: Did[]; state?: undefined };
interface AuditRow extends Did {
  effect: string[];
  lines: string[];
  target: { type: string; id: Id; name: string };
  /** 网页保存时起的编号，只有本人的带 */ saveId?: string
}
/** 出错时带的：逐格的错、撞上了谁 */
interface Details { errors?: FieldError[]; conflicts?: Clash[]; /** 传来的文件是另一种用途的 */ use?: string }

/* ───── 一次请求 ───── */

// 相对地址：看板挂在网关的子路径下也能用
export const API = 'api/v2/';

/** status 是 0：没有得到服务端的回答，办没办成不知道 */
export class Failed extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Details;
  constructor(status: number, code: string, message: string, details: Details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let build = '';
const isBag = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
/** 看板自己的错都是 { error: { code, message, details } }，别的（网关的错误页）认不出来 */
const failed = (status: number, got: unknown): Failed => {
  const error = isBag(got) && isBag(got.error) ? got.error : {}, { code, message, details } = error;
  return new Failed(
    status,
    typeof code === 'string' ? code : 'ERROR',
    typeof message === 'string' ? message : '服务端未说明原因',
    isBag(details) ? details : {}
  );
};
/** 每次请求都说清手上是哪一份数据，服务端认得出是不是换之前的 */
export const stamped = (): Record<string, string> => (live?.mark ? { 'X-Capboard-Data': live.mark } : {});
/** 就是来取新数据的，不管手上是哪一份 */
const whichever = new Set(['session', 'state', 'login', 'scene']);
interface CallOptions { signal?: AbortSignal; ms?: number; /** 页面关了、刷新了也要送到 */ keep?: boolean }
export async function call<T>(path: string, body?: unknown, { signal, ms = 30_000, keep }: CallOptions = {}): Promise<T> {
  const raw = body instanceof Blob, stop = AbortSignal.timeout(ms);
  let reply: Response, got: unknown;
  const { mark } = live ?? {};
  try {
    reply = await fetch(API + path, {
      signal: signal ? AbortSignal.any([signal, stop]) : stop,
      credentials: 'same-origin',
      ...keep && new Blob([JSON.stringify(body)]).size < 60_000 ? { keepalive: true } : {}, // 浏览器只替关掉的页面送 64 KB
      ...body === undefined
        ? {}
        : {
          method: 'POST',
          body: raw ? body : JSON.stringify(body)
        },
      headers: { ...stamped(), ...body === undefined ? {} : { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } }
    });
    got = await reply.json();
  } catch (error) {
    if (signal?.aborted) throw error;
    // 断网、超时、网关自己的错误页、网关把请求转去了登录页：都是没连上看板
    flag({ down: true });
    throw new Failed(0, 'DOWN', '无法连接看板服务');
  }
  const now = reply.headers.get('x-capboard-build') ?? '';
  build ||= now;
  flag({ down: false, ...now && now !== build || reply.status === 410 ? { old: true } : {} });
  if (!reply.ok) throw failed(reply.status, got);
  if (!isBag(got)) throw new Failed(reply.status, 'ERROR', '无法识别服务端的返回内容');
  // 等回答的时候手上换了一份数据：答的是旧的那份，不能混进来
  if (live?.mark !== mark && !whichever.has(path)) throw new Failed(409, 'DATA_CHANGED', '看板数据已整体更换，请重新打开后再操作');
  // 网页和服务端是同一次打包出来的，用的是同一份类型；版本对不上的，上面已经提示刷新
  return got as T;
}

/* ───── 当前的样子 ───── */

/** 连着没有。lost：登录过期了，或者身份在别的页面换了 */
export interface Link { down: boolean; old: boolean; lost: 'expired' | 'other' | null }
let link: Link = { down: false, old: false, lost: null };
let live: Data | null = null, back: Data | null = null, who: Session | null = null, did: Did[] = [];
let notices: Notice[] = [];
const logs = new Map<string, LogLine>(), asked = new Map<string, string>(), pulls = new Map<string, Pull>();
/** 这个页面自己保存过的几次：和它们撞上不算别人改了 */
const mine = new Set<number>();

export const session = (): Session => who!;
export const linkNow = (): Link => link;
/** 正在看的那一天；看今天是 null */
export const pastDay = (): { day: Day; old: boolean } | null => back && { day: back.today, old: !!back.old };
export const today = (): Day => live!.today;
export const version = (): number => live!.version;
/** 手上是哪一份库 */
export const mark = (): string => live!.mark;
export const filling = (): Filling | null => (back ?? live!).filling ?? null;

const ears = new Set<() => void>();
/** 数据、连接、身份变了都叫一声 */
export const on = (f: () => void): (() => void) => {
  ears.add(f);
  return () => ears.delete(f);
};
const tell = () => ears.forEach((f) => f());
/** 换了身份、换了一份数据：页面上临时记着的（勾选、展开、翻到第几页）是上一位的，都不算了 */
export const door = { swapped: (): void => {} };
/** 不在数据里的事变了（后台核实到第几个），叫大家重画 */
export const redraw = tell;
function flag(part: Partial<Link>) {
  if (Object.entries(part).every(([k, v]) => link[k as keyof Link] === v)) return;
  link = { ...link, ...part };
  if (live) tell();
}
/** 刚才别人做了什么，最近的在前；看过了就清掉 */
export const news = (): Did[] => did;
export const newsRead = (): void => {
  did = [];
  tell();
};

/** 编号是“哪一次操作.第几句”；一个对象的和另一个对象的合在一起，还按先后排 */
const order = ({ id }: LogLine) => {
  const [a, b] = id.split('.').map((x) => Number(x.replace(/^\D+/, '')));
  return b === undefined ? [0, a] : [a, b];
};
/** 没选身份、没登录、没加入的人：什么都能看，一个角色也没有。页面和核心就不用处处判断有没有人 */
const VISITOR: Person = { id: '', name: '', roles: [], groupId: null, max: 100, leaves: [], active: false };
function show() {
  const { state, past, first, me, platform, limits, today: day } = back ?? live!, approveFromLevel = who!.approveFromLevel;
  // 统一账号下，服务端已经照配置把“管理员”算进各人的角色，从角色就认得出；配置里的工号不用发到网页
  const admins = Object.values(state.people).flatMap((p) => (p.empNo && p.roles.includes('管理员') ? [p.empNo] : []));
  use({
    state, past, awaiting,
    ...first ? { first } : {},
    ...older ? { older } : {},
    me: state.people[me ?? ''] ?? VISITOR,
    pulls,
    ...platform ? { platform } : {},
    ...limits ? { limits } : {},
    ...approveFromLevel == null ? {} : { rules: { admins, approveFromLevel } },
    notices,
    logs: [...logs.values()].sort((x, y) => {
      const a = order(x), b = order(y);
      return a[0] - b[0] || a[1] - b[1];
    }),
    ...back ? { asOf: day } : {}
  });
  tell();
}

/* 更正历史时要的更早几天：全量只带近一段，别的按日期、按人取。抽屉会叠着开，各自取到的都留着 */
let older: Past | null = null;
/** 取到过哪几段、是哪一版的；正在取的、没取成的 */
const held = new Map<string, number>(), getting = new Set<string>(), missed = new Set<string>();
const forget = () => { older = null; for (const x of [held, getting, missed]) x.clear(); };
const needKey = ({ from, to, ids }: Need) => [from, to, ...ids].join('|');
/** 用不用得着去取：选的日子里，有记录而手上没有的 */
const beyond = ({ from, to }: Need) => {
  const { first, past, today: day } = live!, near = Object.keys(past)[0] ?? day;
  return !!first && first < near && from < near && to >= first;
};
const awaiting = (need: Need): string | null => (
  !beyond(need) || held.has(needKey(need)) ? null : missed.has(needKey(need)) ? '未能读取所选日期的人力记录，正在重试' : '正在读取所选日期的人力记录'
);
/** 手上没有就去取，取到了会重画，表单照常重算。别人更正过的跟着换新 */
export function wantPast(need: Need | null): void {
  if (back || !need || !beyond(need)) return;
  const { mark: data, me, version: now } = live!, key = needKey(need), once = `${key}|${now}`, gone = () => live!.mark !== data || live!.me !== me;
  if (getting.has(once) || (held.get(key) ?? -1) >= now) return;
  getting.add(once);
  call<{ past: Past }>(`past?${new URLSearchParams({ from: need.from, to: need.to, people: need.ids.join(',') })}`).then(
    (got) => {
      if (gone()) return;
      getting.delete(once);
      if ((held.get(key) ?? -1) >= now) return; // 后发的先回来了
      held.set(key, now);
      missed.delete(key);
      older = { ...older, ...Object.fromEntries(Object.entries(got.past).map(([day, one]) => [day, { ...one, people: { ...older?.[day]?.people, ...one.people } }])) };
      show();
    },
    () => {
      if (gone()) return;
      missed.add(key);
      tell();
      setTimeout(() => {
        getting.delete(once);
        if (!gone()) tell();
      }, AGAIN);
    }
  );
}

/* ───── 取数 ───── */

/** 有没有填了没保存的。界面登记；有的话不自动换身份 */
export const guard = { dirty: (): boolean => false };

const whole = () => call<Data>('state');
const mail = async () => { notices = live!.me ? (await call<{ notices: Notice[] }>('notices')).notices : []; };

/* 本人的列表设置。改了先用上再存：点一下就定的马上存，拖动、键入的攒一会儿；离开页面、换身份以前都送出去 */
let prefs: Record<string, unknown> = {}, later: ReturnType<typeof setTimeout> | undefined, line: Promise<unknown> = Promise.resolve();
/** 改了还没存住的 */
const owed = new Set<string>();
const loadPrefs = async () => {
  prefs = {};
  owed.clear();
  if (live!.me) prefs = (await call<{ prefs: Record<string, unknown> }>('prefs')).prefs;
};
const flushPrefs = (): Promise<unknown> => {
  clearTimeout(later);
  return Promise.all([...owed].map((key) => {
    owed.delete(key);
    return call('prefs', { key, value: prefs[key] ?? null }, { keep: true }).catch(() => owed.add(key)); // 没存住的下次一起补
  }));
};
if (typeof addEventListener === 'function') addEventListener('pagehide', () => { void flushPrefs(); });
export const prefOf = (key: string): unknown => prefs[key];
export function setPref(key: string, value: unknown, now = false): void {
  if (value === null) delete prefs[key];
  else prefs[key] = value;
  tell();
  // 看过去的数据时改的不存
  if (!live!.me || back) return;
  owed.add(key);
  clearTimeout(later);
  if (now) line = line.then(flushPrefs);
  else later = setTimeout(() => { line = line.then(flushPrefs); }, 600);
}
/** 明确点了“保存”的：拿最新的一份来改，存住了才算；没存住抛出原因。另一个标签页刚存的不会被盖掉 */
export async function keepPref<T>(key: string, edit: (now: T | undefined) => T): Promise<void> {
  const { me } = live!, value = edit((await call<{ prefs: Record<string, unknown> }>('prefs')).prefs[key] as T | undefined);
  await call('prefs', { key, value }, { keep: true });
  if (live!.me !== me) return;
  prefs[key] = value;
  tell();
}

/** 第一次打开、登录、加入、换身份以后：从头取一遍 */
export async function start(): Promise<void> {
  let s: Session, d: Data;
  // 两样正好取在更换前后，就再取一遍
  do [s, d] = await Promise.all([call<Session>('session'), whole()]);
  while (s.mark !== d.mark);
  asking++; // 换身份以前点的日子不算数了
  if (live?.mark !== d.mark) mine.clear();
  const other = !!live && (live.mark !== d.mark || live.me !== d.me);
  who = s;
  live = d;
  if (other) door.swapped();
  back = null;
  did = [];
  notices = [];
  logs.clear();
  asked.clear();
  pulls.clear();
  forget();
  link = { ...link, lost: null };
  // 通知、个人设置取不到不耽误看别的
  await Promise.all([mail(), loadPrefs()].map((one) => one.catch(() => undefined)));
  show();
}

let pulling: Promise<void> | null = null;
/** 有新的就拿来。正在拿就等那一次；要刚保存以后的，用 fresh */
export const pull = (): Promise<void> =>
  pulling ??= once()
    .catch((error) => {
      if (!(error instanceof Failed)) throw error;
      if (error.status >= 500) flag({ down: true });
    })
    .finally(() => { pulling = null; });
export const fresh = async (): Promise<void> => {
  await pulling;
  await pull();
};

async function once(): Promise<void> {
  const was = live!, got = await call<Data | More>(`state?since=${was.version}`);
  if (live !== was) return; // 等的时候保存过，那一次更新
  // 演示场景切换了：手上的一样都不留，从头取。填着的也是照原来那份填的，不能带过去
  if (got.state && got.mark !== was.mark) {
    const lost = guard.dirty() ? '，没保存的内容已清除' : '';
    await start();
    const now = who!.scenes?.find((x) => x.id === who!.scene);
    did = [{ seq: live!.version, at: '', by: '', byName: '演示场景已切换', title: (now?.name ?? '重新开始') + lost }];
    return tell();
  }
  if (got.me !== was.me) {
    // 登录过期、别的页面换了身份：手上的不动，填的都在。没有填的就直接换过来
    if (was.me && (guard.dirty() || !got.me)) return flag({ lost: got.me ? 'other' : 'expired' });
    return start();
  }
  flag({ lost: null });
  if (got.state) live = got;
  else if (got.version !== was.version) {
    try {
      live = { ...was, filling: undefined, ...got, state: applyChanges(was.state, got.changes), past: was.past };
    } catch (error) {
      console.error(error);
      live = await whole();
    }
  } else if (got.platform?.key !== was.platform?.key) live = { ...was, platform: got.platform };
  if (live === was) return;
  did = [...'acts' in got && got.acts ? got.acts.filter((x) => x.by !== was.me && !mine.has(x.seq)).reverse() : [], ...did].slice(0, 20);
  await after(was);
}
/** 版本变了：通知、自己的申请跟着看一眼；还没进来的，能选的人也可能变了（空库刚导入人员） */
async function after(was: Data) {
  if (live!.version !== was.version)
    await Promise.all([
      mail(),
      !live!.me || who!.apply ? call<Session>('session').then((s) => { who = s; }) : null
    ]).catch(() => undefined);
  show();
}

const EVERY = 15_000, AGAIN = 4_000;
let timer: ReturnType<typeof setTimeout> | undefined;
/** 定时拿新的。页面看不见时不拿，回来马上拿一次 */
export function watch(): void {
  const next = () => {
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(turn, link.down ? AGAIN : EVERY);
  };
  const turn = () => pull().finally(next);
  document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(timer) : turn()));
  addEventListener('online', turn);
  on(() => {
    if (link.down) next();
  });
  next();
}

/* ───── 看过去某一天 ───── */

/** 第几次选日子。连着点几个，只认最后一次，晚回来的丢掉 */
let asking = 0;
/** day 是 null 或今天：回到今天。看不了的抛 Failed，说明在 message 里 */
export async function goDay(day: Day | null): Promise<void> {
  const turn = ++asking;
  let next: Data | null = null;
  try {
    if (day && day < live!.today) next = await call<Data>(`state?asOf=${day}`);
  } catch (error) {
    if (turn === asking) throw error;
  }
  if (turn !== asking) return;
  back = next;
  logs.clear();
  asked.clear();
  show();
}

/* ───── 按需取的：变更记录、我的操作、通知、来源 ───── */

/** 要某个对象的变更记录：没有就去取，取到了会重画，页面照常问 q */
export function wantLogs(kind: string, id: Id): void {
  const key = `${kind}/${id}`, stamp = `${live!.version}|${back?.today ?? ''}`;
  if (asked.get(key) === stamp) return;
  asked.set(key, stamp);
  call<{ logs: LogLine[] }>(`logs?${new URLSearchParams({ kind, id, ...back ? { asOf: back.today } : {} })}`).then(
    (got) => {
      if (asked.get(key) !== stamp) return; // 等的时候换了日子、换了人
      const more = got.logs.filter((line) => !logs.has(line.id));
      if (!more.length) return;
      for (const line of more) logs.set(line.id, line);
      show();
    },
    () => {
      if (asked.get(key) === stamp) asked.delete(key);
    }
  );
}
export const myActs = async (limit = 10): Promise<AuditRow[]> => {
  const { me } = live!;
  return me ? (await call<{ rows: AuditRow[] }>(`audit?by=${encodeURIComponent(me)}&limit=${limit}`)).rows : [];
};

/** ids 不给就是全部 */
export function readNotices(ids?: readonly string[]): void {
  notices = notices.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n));
  show();
  call('notices/read', ids ? { ids: ids.map(Number) } : {}).catch(() => undefined);
}

/** 查来源。平台连不上、没权限写在 pull.result 里；看板自己没连上才抛 Failed。最多等 60 秒，signal 用来取消 */
export async function ask(
  what: string,
  body: Record<string, unknown> | File,
  signal?: AbortSignal,
  purpose: 'import' | 'refresh' = 'import'
): Promise<Pull> {
  const file = body instanceof File;
  const got = unpackPull(
    await call<PullWire>(file ? `source/file?${new URLSearchParams({ name: body.name, use: purpose })}` : `source/${what}`, body, {
      signal,
      ms: 60_000
    })
  );
  pulls.set(got.id, got);
  show();
  return got;
}

/* ───── 保存 ───── */

/** 没保存成时给人看的话：出了什么事、下一步怎么办 */
export interface Trouble {
  code: 'clash' | 'login' | 'level' | 'check' | 'gone' | 'down' | 'old' | 'past' | 'error';
  title: string;
  text: string;
  clashes: Clash[]
}
/** 回执。断线后从改动记录里找回来的，只有要给人看的这几样 */
export type Done = Pick<Receipt, 'title' | 'tone' | 'act' | 'changes' | 'next' | 'notified'> & Partial<Receipt>;
export type Outcome = { ok: true; receipt: Done; errors: FieldError[]; trouble?: undefined }
  | { ok: false; errors: FieldError[]; trouble: Trouble; receipt?: undefined };

const say = (code: Trouble['code'], title: string, text: string, clashes: Clash[] = []): Trouble => ({ code, title, text, clashes });
export function troubleOf(error: unknown, s: Pick<Session, 'loginMode' | 'account'> | null = who): Trouble {
  if (!(error instanceof Failed)) {
    console.error(error);
    return say('error', '未保存', '页面出现异常，填写的内容仍保留。请复制重要的内容，刷新页面后重试。');
  }
  const { status, message, details } = error, pick = s?.loginMode.kind === 'pick-person';
  if (status === 0) return say('down', '无法连接看板服务', '未保存，填写的内容仍保留。连接恢复后请再保存一次。');
  if (status === 401) return pick ? say('login', '尚未选择身份', '填写的内容仍保留。请先选择身份，再保存。') : say('login', '登录已过期', '填写的内容仍保留。请重新登录，再回到此页保存。');
  if (status === 403) return say('level', '当前身份无法执行此操作', message);
  if (error.code === 'DATA_CHANGED') return say('old', '看板数据已整体更换', '这次操作没有保存，原来填写的内容不能用在新的数据上。请刷新页面后重新操作。');
  if (status === 409)
    return details.conflicts?.length
      ? say('clash', '未保存：其他人刚修改了相关内容', '填写的内容仍保留。请核对以下改动，确认后再保存。', details.conflicts)
      : say('clash', '数据已整体更新', '填写的内容仍保留，页面已取得最新数据。请核对后再保存。');
  if (status === 410) return say('old', '看板已更新', '当前页面是旧版本，请刷新页面后重试。');
  if (status === 404) return say('gone', '未保存', `${message}，可能已被移除。页面已取得最新数据。`);
  if (status === 413) return say('check', '未保存', '填写的内容过多，请分几次保存。');
  if (status === 422) return say('check', '未保存', message);
  if (status >= 500) return say('error', '未保存，服务端出现异常', `${message}。填写的内容仍保留，请稍后重试；仍无法解决时，请把请求编号发给管理员。`);
  return say('error', '未保存', `${message}。请刷新页面后重试。`);
}

/** 查来源没查成时给人看的话。平台自己连不上不走这里，写在查询结果里 */
export function lookTrouble(error: unknown): Trouble {
  const { code, text } = troubleOf(error);
  return code === 'down'
    ? say(code, '没有得到查询结果', '无法连接看板服务，或等待时间过长，请稍后重试。')
    : say(code, '没有得到查询结果', error instanceof Failed ? error.message : text);
}

/** 正在确认上一次到底存上没有 */
export const checking = (): boolean => settling > 0;
let settling = 0;
/** 每次保存起一个编号。内网多半是 http，浏览器不给 crypto.randomUUID */
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2);
/** 发出去了、没等到回答：连上以后查自己的改动记录。存上了就给出那一次，没存上是 undefined，说不准是 null */
async function settle(from: number, saveId: string): Promise<AuditRow | undefined | null> {
  settling++;
  tell();
  try {
    for (;;) {
      await new Promise((go) => setTimeout(go, 2_000));
      try {
        const rows = (await myActs(20)).filter((row) => row.seq > from && !mine.has(row.seq));
        // 有新的、编号却对不上：本人在别的页面也办了事，不能当成这一次，也不能说一定没存上
        return rows.find((row) => row.saveId === saveId) ?? (rows.length ? null : undefined);
      } catch (error) {
        if (!(error instanceof Failed) || error.status !== 0) return null;
      }
    }
  } finally {
    settling--;
    tell();
  }
}

/** 保存。base 是人看着填的那一版：从那以后别人动过同一处，服务端会拦下来。不抛错，成没成都在返回值里 */
export async function commit(type: string, payload: Record<string, unknown> = {}, base = live!.version): Promise<Outcome> {
  const no = (trouble: Trouble, errors: FieldError[] = []): Outcome => ({ ok: false, errors, trouble });
  if (back) return no(say('past', '正在查看过去的数据', '只能查看，不能修改。请返回今天后再操作。'));
  if (link.lost === 'other') return no(say('old', '身份已在其他页面切换', '请刷新页面，按现在的身份重新操作。'));
  const sent = live!.version, saveId = newId();
  const send = async (from: number): Promise<Outcome> => {
    const got = await call<{ version: number; since: number; receipt: Receipt; changes: Change[]; reload?: boolean }>(`act/${type}`, {
      baseVersion: from,
      payload, saveId
    });
    mine.add(got.version);
    const was = live!;
    // 中间没有别人的，就用这次带回来的改动；有别人的，一起重新拿
    if (got.since === was.version && !got.reload) {
      live = { ...was, version: got.version, state: applyChanges(was.state, got.changes) };
      await after(was);
    } else await fresh();
    return { ok: true, receipt: got.receipt, errors: [] };
  };
  try {
    return await send(base);
  } catch (error) {
    const { status, details } = error instanceof Failed ? error : { status: -1, details: {} as Details };
    if (status === 0) {
      const row = await settle(sent, saveId);
      await fresh();
      if (row) {
        mine.add(row.seq);
        return { ok: true, errors: [], receipt: { title: row.title, tone: 'ok', act: null, changes: row.effect, next: [], notified: [] } };
      }
      if (row === null) return no(say('down', '不确定是否已保存', '保存时连接中断，没有收到结果。填写的内容仍保留，请先在“我的操作”中核对，再决定是否重新保存。'));
      return no(say('down', '未保存', '刚才连接中断，已核对：这次修改没有保存成功。填写的内容仍保留，请再保存一次。'));
    }
    // 整库换过的先不取新的：抽屉留着，让人看到这次没保存
    if (status > 0 && !(error instanceof Failed && error.code === 'DATA_CHANGED')) await fresh();
    // 只和这个页面自己刚保存的撞上：那几处本来就是按新的填的，照最新的再来一次
    if (status === 409 && base < live!.version && details.conflicts?.length && details.conflicts.every((x) => mine.has(x.seq)))
      return commit(type, payload, live!.version);
    return no(troubleOf(error), details.errors ?? []);
  }
}

/* ───── 登录、加入 ───── */

export async function login(id: Id): Promise<void> {
  await flushPrefs();
  await call('login', { id });
  await start();
}
/** 切换演示场景：整库换掉，身份换成它建议的那个 */
export async function swapScene(id: string): Promise<void> {
  clearTimeout(later);
  owed.clear();
  await call('scene', { id }, { ms: 60_000 });
  await start();
}
export interface Joining { name?: string; roles: Role[]; groupId: Id | null; reason: string }
/** 提交加入、申请角色，或者撤回；回答和 commit 一个样子。会怎样在本机用核心先算 */
async function ownApply(path: string, body: object): Promise<Outcome> {
  try {
    const got = await call<{ receipt: Receipt }>(path, body);
    await start();
    return { ok: true, receipt: got.receipt, errors: [] };
  } catch (error) {
    // 可能已经提交上了、也可能批了又变了：从头看一遍自己走到哪一步
    await start().catch(() => undefined);
    return { ok: false, errors: error instanceof Failed ? error.details.errors ?? [] : [], trouble: troubleOf(error) };
  }
}
export const join = (form: Joining): Promise<Outcome> => ownApply('join', form);
export const withdrawJoin = (): Promise<Outcome> => ownApply('join/withdraw', {});
