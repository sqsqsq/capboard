// 插件契约里的只读来源（source）：插件要写哪些方法、回答长什么样，以及怎么把插件的回答变成看板认的那一种。
// 插件给什么都不信：只抄认得的字段，对不上的丢掉并降结论，绝不把“没取全”读成“取全了”。
import type { IncomingMessage } from 'node:http';
import {
  ABILITIES, blank, itemKey, type Ability, type Answer, type Comp, type Item, type Params, type Reason, type Result, type Row, type Ver, type Who, type Why
} from '../../plan/pull.ts';

/** 每次调用的第二个参数。 */
export interface SourceCall {
  /** 点查询的那次请求，要用本人的授权就从它的请求头里取。自查命令里只有 headers。 */
  request: Pick<IncomingMessage, 'headers'>;
  user: { name: string; empNo?: string };
  /** 超时或不要了会触发，传给 fetch。 */
  signal: AbortSignal;
  /** 接着取：上次回答里的 next，原样带回来。第一次没有。 */
  cursor?: string;
  /** 这一次最多要几条，参考用。 */
  limit: number;
}

export interface SourceAnswer {
  /** 不写按 unknown。 */
  status?: 'complete' | 'partial' | 'unknown' | 'none' | 'denied' | 'offline';
  items?: unknown[];
  missing?: { no?: string; why?: 'denied' | 'failed' | 'notFound' | 'offline' }[];
  total?: number;
  next?: string;
  /** 2.1.0 起可选：清单为什么不全、不准。只认这三个，中文怎么说由看板定；不写照旧。 */
  reason?: 'notReady' | 'stale' | 'updateFailed';
  /** 2.1.0 起可选：这份清单是什么时候生成的（ISO 时间）。 */
  asOf?: string;
  /**
   * 2.2.0 起可选，listVersions 用：这份清单从哪里来。registry 是平台的版本库，查到就算核实过；
   * reference 是从需求单据里收集的，只能证明有单据写过这个版本号。不写按 reference 算。
   */
  basis?: 'registry' | 'reference';
}

type Ref = { id: string | null; name: string };
type Reply = Promise<SourceAnswer> | SourceAnswer;
/** 插件的 source 返回的东西。方法都是可选的，写了就是有这项能力。 */
export interface SourceProvider {
  /** 来源的名字，只在 selfcheck、source-check 里显示；页面一律写“DevOps”。 */
  name?: string;
  /** 一个 RR 号的例子，要查得到的，例如 RR-1103。输入框照它提示；人填的号大小写、空格、横线不一样时，照它的写法改。 */
  example?: string;
  /** 2.1.0 起可选：一个完整版本号的例子，照平台上的写法。只作填写提示，不拿它校验或改写。 */
  versionExample?: string;
  /**
   * 2.2.0 起可选：完整版本号怎么写，{component} 是部件名，{version} 是人填的那段。例如 '{component} {version}'。
   * 各部件不一样的写成对照表，键是部件的标识或名称。没写的部件，人填什么就存什么。
   */
  versionFormat?: string | Record<string, string>;
  limits?: { batch?: number; parallel?: number; timeoutMs?: number };
  findComponents?(query: { text: string }, call: SourceCall): Reply;
  listVersions?(query: { component: Ref }, call: SourceCall): Reply;
  getRR?(query: { no: string }, call: SourceCall): Reply;
  listSR?(query: { rr: string }, call: SourceCall): Reply;
  listAR?(query: { sr: string }, call: SourceCall): Reply;
  getItems?(query: { nos: string[] }, call: SourceCall): Reply;
  findByVersion?(query: { component: Ref; version: Ref }, call: SourceCall): Reply;
  getParents?(query: { nos: string[] }, call: SourceCall): Reply;
  getPeople?(query: { nos: string[] }, call: SourceCall): Reply;
  getWork?(query: { nos: string[] }, call: SourceCall): Reply;
  /**
   * 2.2.0 起可选：核实一个完整版本号在平台的版本库里有没有。查到答 complete，只给一条 { id, name }，已删除的加 deleted: true；
   * 确认没有答 none；只查得到版本计划、分不清有没有的答 unknown，不能答 none。答 partial 或给了几条的，看板都不自动匹配。
   */
  checkVersion?(query: { component: Ref; version: Ref }, call: SourceCall): Reply;
}

export type Method = Exclude<keyof SourceProvider, 'name' | 'example' | 'versionExample' | 'versionFormat' | 'limits'>;
export const METHODS: Record<Ability, Method> = {
  搜部件: 'findComponents',
  列版本: 'listVersions',
  看RR: 'getRR',
  列SR: 'listSR',
  列AR: 'listAR',
  按编号看: 'getItems',
  按版本查: 'findByVersion',
  取上级: 'getParents',
  取人员: 'getPeople',
  取工作量: 'getWork',
  核实版本: 'checkVersion',
};
export const ableOf = (source: SourceProvider): Ability[] => ABILITIES.filter((what) => typeof source[METHODS[what]] === 'function');

/** 看板内部的一句问话，写成插件收到的样子。 */
export function queryOf(what: Ability, p: Params): Record<string, unknown> {
  if (what === '搜部件') return { text: p.text };
  if (what === '列版本') return { component: { ...p.comp } };
  if (what === '看RR') return { no: p.no };
  if (what === '列SR') return { rr: p.no };
  if (what === '列AR') return { sr: p.no };
  if (what === '按版本查' || what === '核实版本') return { component: { ...p.comp }, version: { id: p.ver!.id, name: p.ver!.no } };
  return { nos: [...p.nos!] };
}

/* ---------- 插件的回答 → 看板的回答 ---------- */
const RESULT: Record<string, Result> = {
  complete: '取全了',
  partial: '取到一部分',
  unknown: '说不准全不全',
  none: '确实没有',
  denied: '没权限',
  offline: '没连上'
};
const REASON: Record<string, Reason> = { notReady: '清单没生成', stale: '清单过期', updateFailed: '清单更新失败' };
const WHY: Record<string, Why> = { denied: '没权限', failed: '没取到', notFound: '没查到', offline: '没连上' };
const LONGEST = 500;
const record = (value: unknown): Record<string, unknown> | undefined => (
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
);
const own = <T>(table: Record<string, T>, key: unknown): T | undefined => (
  typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined
);

/** 文字：头尾空格去掉，别的原样；数字写成文字。别的都不算给了。 */
export function textOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' ? value.trim().slice(0, LONGEST) : undefined;
}
/** 清单的生成时间：写成本机的“年-月-日 时:分”。认不出的不算给了。 */
function timeOf(value: unknown): string | undefined {
  const at = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? new Date(value) : undefined;
  if (!at || isNaN(+at)) return undefined;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
}
/** 编号、标识：空的不算，太长的不算（截断了就成了另一个）；和对象自带的名字重的（__proto__、constructor）也不算，看板拿编号当键。 */
export function keyText(value: unknown): string | undefined {
  const text = typeof value === 'number' ? textOf(value) : typeof value === 'string' ? value.trim() : undefined;
  return text && text.length <= 200 && !(text in Object.prototype) ? text : undefined;
}

type Note = (text: string) => void;
/** 给了的才写这个键。null、空串、空数组是“空的”，也算给了。 */
const set = <T extends object, K extends keyof T>(to: T, key: K, value: T[K] | undefined) => {
  if (value !== undefined) to[key] = value;
};

function whoOf(value: unknown, note: Note): Who[] | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return [];
  if (!Array.isArray(value)) {
    note('人员要写成数组');
    return undefined;
  }
  return value.slice(0, 50).flatMap((one): Who[] => {
    const from = record(one), name = textOf(from ? from.name : one) ?? '', empNo = from ? textOf(from.empNo) : undefined;
    if (!name && !empNo) {
      note('有一个人既没有 name 也没有 empNo');
      return [];
    }
    return [{ name: name || empNo!, ...(empNo ? { empNo } : {}) }];
  });
}

const ROW = ['type', 'no', 'name', 'parent', 'id', 'project', 'component', 'version', 'developers', 'testers', 'work'];
export function rowOf(value: unknown, type: 'RR' | 'SR' | 'AR' | undefined, note: Note, extra?: (field: string) => void): Row | undefined {
  const from = record(value);
  if (!from) {
    note('有一条不是对象');
    return undefined;
  }
  const no = keyText(from.no);
  if (!no) {
    note('有一条没有 no（编号），或者编号太长');
    return undefined;
  }
  if (extra) for (const field of Object.keys(from)) if (!ROW.includes(field)) extra(field);
  const kind = type ?? (['RR', 'SR', 'AR'].includes(from.type as string) ? from.type as Row['kind'] : undefined);
  const row: Row = { no, ...(kind ? { kind } : {}) };
  set(row, 'name', textOf(from.name) || undefined);
  if (from.parent === null || from.parent === '') row.up = null;
  else if (from.parent !== undefined) {
    const up = keyText(from.parent);
    if (up) row.up = up;
    else note(`${no} 的 parent 不是编号`);
  }
  set(row, 'id', keyText(from.id));
  set(row, 'project', textOf(from.project));
  if (from.component !== undefined) {
    const comp = record(from.component), name = textOf(comp ? comp.name : from.component);
    if (name) Object.assign(row, { comp: name, compId: (comp && keyText(comp.id)) ?? null });
    else note(`${no} 的 component 没有 name`);
  }
  if (from.version === null || from.version === '') Object.assign(row, { ver: '', verId: null });
  else if (from.version !== undefined) {
    const ver = record(from.version), name = textOf(ver ? ver.name : from.version);
    if (name !== undefined) Object.assign(row, { ver: name, verId: (ver && keyText(ver.id)) ?? null });
    else note(`${no} 的 version 没有 name`);
  }
  set(row, 'dev', whoOf(from.developers, (text) => note(`${no} 的 developers：${text}`)));
  set(row, 'test', whoOf(from.testers, (text) => note(`${no} 的 testers：${text}`)));
  if (from.work === null) Object.assign(row, { work: null, unit: '' });
  else if (from.work !== undefined) {
    const work = record(from.work),
      number = work?.value === null ? null
        : typeof work?.value === 'number' ? work.value
        : typeof work?.value === 'string' && work.value.trim() ? Number(work.value)
        : NaN;
    if (number === null || (Number.isFinite(number) && number >= 0)) {
      Object.assign(row, { work: number, unit: textOf(work!.unit) ?? '' });
      set(row, 'workKind', textOf(work!.kind));
    } else note(`${no} 的 work.value 不是数`);
  }
  return row;
}
function compOf(value: unknown, note: Note): Comp | undefined {
  const from = record(value), name = textOf(from?.name);
  if (!name) {
    note('有一个部件没有 name');
    return undefined;
  }
  return { id: keyText(from!.id) ?? null, name, project: textOf(from!.project) ?? '' };
}
function verOf(value: unknown, note: Note): Ver | undefined {
  const from = record(value), no = textOf(from?.name);
  if (!no) {
    note('有一个版本没有 name');
    return undefined;
  }
  return { id: keyText(from!.id) ?? null, no, ...(from!.deleted === true ? { gone: true as const } : {}) };
}

/** 看板收到的一次回答。notes 是不合规的地方，extra 是多给了、看板丢掉的字段：自查命令用，平时不看。 */
export function read(
  what: Ability, raw: unknown, max: number,
  asked?: readonly string[], notes: string[] = [], extra = new Set<string>()
): Answer {
  const from = record(raw),
    note: Note = (text) => {
      if (notes.length < 50) notes.push(text);
    };
  if (!from) {
    note('没有返回对象');
    return blank('没连上', true, '内容不对');
  }
  if (from.items !== undefined && !Array.isArray(from.items)) {
    note('items 不是数组');
    return blank('没连上', true, '内容不对');
  }
  let result = own(RESULT, from.status);
  if (!result) {
    if (from.status !== undefined) note(`status 写成了认不得的“${String(from.status).slice(0, 20)}”，按 unknown 算`);
    result = '说不准全不全';
  }
  const list = from.items as unknown[] | undefined ?? [],
    type = what === '看RR' ? 'RR' : what === '列SR' ? 'SR' : what === '列AR' ? 'AR' : undefined;
  let spare = 0;
  const read1 = (value: unknown): Item | undefined => {
    if (what === '搜部件') return compOf(value, note);
    if (what === '列版本' || what === '核实版本') return verOf(value, note);
    const row = rowOf(value, type, note, (field) => extra.add(field));
    if (row && !type && ['按编号看', '按版本查'].includes(what) && row.kind !== 'SR' && row.kind !== 'AR') {
      note(`${row.no} 的 type 要写 SR 或 AR`);
      return undefined;
    }
    if (row && asked && !asked.includes(row.no)) {
      note(`没问 ${row.no}，却给了它`);
      spare++;
      return undefined;
    }
    return row;
  };
  const good = list.slice(0, max).map(read1).filter((item): item is Item => !!item);
  const items = [...new Map(good.map((item) => [itemKey(item), item])).values()];
  if (items.length < good.length) note('同一次回答里有重复的编号，只留了后一条');
  const missing = (Array.isArray(from.missing) ? from.missing : []).slice(0, max).flatMap((gap) => {
    const one = record(gap);
    return one ? [{ no: keyText(one.no) ?? null, why: own(WHY, one.why) ?? '没取到' as Why }] : [];
  });
  const total = Number.isSafeInteger(from.total) && (from.total as number) >= 0 ? from.total as number : null;
  const reason = own(REASON, from.reason), asOf = timeOf(from.asOf);
  if (from.reason !== undefined && !reason) note('reason 认不得，当没写');
  if (from.asOf !== undefined && !asOf) note('asOf 不是 ISO 时间，当没写');
  if (from.basis !== undefined && from.basis !== 'registry' && from.basis !== 'reference') note('basis 只能写 registry 或 reference，当没写');
  const next = typeof from.next === 'string' && from.next && from.next.length <= 4000 ? from.next : undefined;
  // 说得比给得多的，往保守里改。丢掉的记成“少了一条”：翻到后面几页也不会忘
  const lost = list.length - spare - good.length;
  for (let index = 0; index < Math.min(lost, 20); index++) missing.push({ no: null, why: '没取到' });
  if (result === '确实没有' && items.length) {
    note('status 写 none，却给了 items');
    result = '说不准全不全';
  }
  if (result === '取全了' && !list.length && !missing.length) {
    note('status 写 complete，却一条都没给；真的没有请写 none');
    result = '说不准全不全';
  }
  if (['没权限', '没连上'].includes(result) && items.length) result = '取到一部分';
  if (lost || (result === '取全了' && missing.length)) result = '取到一部分';
  return { result, items, missing, total, more: !!next || result === '没连上', ...(next ? { next } : {}), ...(reason ? { reason } : {}), ...(asOf ? { asOf } : {}), ...(from.basis === 'registry' ? { sure: true as const } : {}) };
}
