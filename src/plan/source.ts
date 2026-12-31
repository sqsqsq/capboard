// 来源里的单据，只读：认部件、认版本、认人；查一次存成一份 pull；把 pull 对到看板的数据上，给引入、关联、刷新用。
// 插件、模拟、文件查回来的都走这里。来源说不准的照实说，“没取到”和“没有”分开。
import * as B from './base.ts';
import { calc } from './calc.ts';
import { meNow, now, stateNow, type Able } from './ctx.ts';
import {
  blank, keyOf, neat, pullNow, pullSteps, rrKey, rrMark, rrMatch, unpackPull, type Ability, type Answer, type Board, type Comp, type Item, type Pull, type PullArgs,
  type PullKind, type PullWire, type Result, type Row, type Ver, type Who, type Why,
} from './pull.ts';
import { sayer, sp, type Tone } from './say.ts';
import type { Ar, Component, Day, Demand, Id, Person, RrSeen, Shift, Sr, State, Target, Task, VerMiss, Version } from './types.ts';

type Calc = ReturnType<typeof calc>;
type Say = ReturnType<typeof sayer>;
/** 写操作里登记部件、版本要用的几样。 */
export interface Doing { s: State; id(prefix: string): Id; line(text: string, level?: number): void }

/* ---------- RR 号的写法 ---------- */
/** 来源给过的上级 RR 号，平台写的照原文。人填的不算：从 Excel 导入的没有 upGot，人工归入的有 bound。no 是 null 的，平台没写或者是随手写的 */
export const rrGiven = (sr: Sr): string | null => (sr.upGot && !sr.bound && sr.upGot.no !== null ? sr.upGot.no ?? sr.rrNo : null);
/** 来源给出过的 RR 自己。以前的库没有这张表，看按它查过的记录：查到了才写 none，没查到的不写；文件不记在那里 */
export const rrsOf = ({ refresh }: State): Record<string, RrSeen> => ({
  ...Object.fromEntries(Object.entries(refresh.at).flatMap(
    ([key, { none }]) => (key.startsWith('rr:') && none !== undefined ? [[key.slice(3), {}]] : [])
  )),
  ...refresh.rrs
});
/** 取数时要知道的：看板上有哪些 RR 号，来源给过它们什么 */
export const rrBoard = (): Board => {
  const { state, platform } = now(), rrs = rrsOf(state), given = new Set(B.list(state.srs).map(rrGiven));
  return {
    key: platform?.key,
    rrs: new Map(B.list(state.demands).flatMap(({ rr }) => (rr ? [[rr, B.pick(rrs, rr) ?? (given.has(rr) ? {} : null)]] : [])))
  };
};
// 各处平台的单号写法不一样，不写死成“RR-数字”。同一个平台也可能有几种写法，每种留一个例子
const COMMON = 'RR-1103';
const shape = (no: string) => no.replace(/\d+/g, '#');
/**
 * 认得的写法，头一个是主要的：来源给的例子，再是平台给过的号，写得多的在前。文件里的可能是手写的，不算（R-34）。
 * 空的是不知道平台怎么写，就不能改人填的号（Q-5）
 */
export const rrLikes = (): string[] => {
  const { state, platform } = now(), example = platform?.example, byShape = new Map<string, string[]>();
  // RR 下面还没有 SR 的，看来源给过的 RR 自己
  const found = Object.entries(rrsOf(state)).flatMap(([no, { file }]) => (file ? [] : no));
  const far = B.list(state.srs).flatMap((sr) => (sr.upGot?.file ? null : rrGiven(sr)) ?? []);
  for (const no of new Set([...far, ...found])) B.ensure(byShape, shape(no), () => []).push(no);
  const most = [...byShape].sort(([, a], [, b]) => b.length - a.length).map(([key, [no]]) => (key === shape(COMMON) ? COMMON : no));
  return example ? [example, ...most.filter((no) => shape(no) !== shape(example))] : most;
};
/** 输入框里提示的例子，只给人看，不拿它改写。不知道平台怎么写时，用文件里的一个；文件也没有的，用常见的 */
export const rrExample = (): string => rrLikes()[0] ?? B.list(now().state.srs).map(rrGiven).find(Boolean) ?? COMMON;
const fits = (no: string, likes: readonly string[]) => likes.some((like) => shape(like) === shape(no));
/**
 * 写法认得的 RR 号照原样；不认得、但只差写法的，改成平台的写法；认不出的也照原样，odd 是提醒的话，不拦。
 * 一次认很多个的，likes 先取好传进来
 */
export const rrNo = (text: string | null | undefined, likes: readonly string[] = rrLikes()): { no: string; odd: string } => {
  const raw = trim(text), key = rrKey(raw);
  if (fits(raw, likes)) return { no: raw, odd: '' };
  for (const like of likes) {
    // 把填的数字放进例子里，放完还是同一个号才算认出来
    const nums = key.match(/\d+/g) ?? [], made = like.replace(/\d+/g, () => nums.shift() ?? '#');
    if (rrKey(made) === key) return { no: made, odd: '' };
  }
  const strange = likes.length > 0 || !/\d/.test(key);
  return { no: raw, odd: raw && strange ? `“${raw}”与 RR 号的写法（例如 ${likes[0] ?? COMMON}）不同，是否仍要登记？` : '' };
};
/** 填的号去查哪一个：看板上有写法完全一样的，就是它，不改写 */
export const rrAsk = (text: string | null | undefined): string => {
  const raw = trim(text);
  return B.list(stateNow().demands).some(({ rr }) => rr === raw) ? raw : rrNo(raw).no;
};
/** 问过平台，没查到。平台分不清没有和看不到时也这么答，文件没写的不算 */
const missed = (q: Pull | null | undefined, no: string): boolean => !!q && !q.args.file && (
  q.aside?.[no] === '没查到' || (q.why[no] === '没查到' && !['没有这项能力', undefined].includes(resultOf(q, '看RR', no)))
);
/** SR 上写的这个号，平台没有这条 RR：平台明说没有，或者没查到、写得又随手。写得规整的，可能是看不到的另一条 */
const gone = (q: Pull | null | undefined, no: string): boolean => missed(q, no) && (!neat(no) || resultOf(q!, '看RR', no) === '确实没有');
/**
 * 两个 RR 号是不是同一条，全看板只用这一个：true 是，false 是两条，null 说不准。
 * a 是看板上的号（或者 SR 原来的上级），b 是来源写的，q 是这次取的。
 */
export const rrSame = (s: State, q?: Pull | null) => {
  const rrs = rrsOf(s), file = !!q?.args.file, from = file ? null : now().platform?.key;
  let had: Set<string | null> | undefined, ups: Set<string | null | undefined> | undefined, kids: Map<string | null, Sr[]> | undefined;
  /** 这次看到的 RR 自己 */
  const row = (no: string): Row | undefined => {
    const one = q?.aside?.[no];
    return q?.rr.get(no) ?? (typeof one === 'object' ? one : undefined);
  };
  const seen = (no: string) => {
    const one = row(no);
    return one?.id ? rrMark(one, from) : B.pick(rrs, no);
  };
  const none = (no: string) => gone(q, no);
  /** 这次带回来的 SR 上写着它 */
  const wrote = (no: string) => (ups ??= new Set([...q?.sr.values() ?? []].map((sr) => sr.up))).has(no);
  /** 平台写过这个号 */
  const far = (no: string) => {
    had ??= new Set(B.list(s.srs).map((sr) => (sr.upGot?.file ? null : rrGiven(sr))));
    const one = B.pick(rrs, no);
    return (!!one && !one.file) || had.has(no) || (!file && (!!row(no) || wrote(no)));
  };
  /** 这次没看到它，平台是怎么说的 */
  const why = (no: string) => q?.aside?.[no] ?? q?.why[no];
  /** 平台没给过的号，平台上可能真有它：问了说无权看、没连上，或者写得规整、能问却还没问过 */
  const hid = (no: string) => {
    const said = why(no);
    if (!said) return neat(no) && !!caps().看RR;
    return said === '没权限' || said === '没连上';
  };
  /** 看板上 a 下面的 SR，这次一张不少都带回来了，都改写成了 b。有没带回来的就不算：它可能还在 a 下面 */
  const turned = (a: string, b: string) => {
    if (!q || file || row(a) || wrote(a)) return false;
    // 没连上的、下级没列全的，取全了再说；只有它无权看、新号不是，它多半还在
    const said = [why(a), resultOf(q, '列SR', a)];
    if (said.some((one) => one === '没连上' || one === '取到一部分') || (why(a) === '没权限' && why(b) !== '没权限')) return false;
    if (!kids) for (const sr of (kids = new Map(), B.list(s.srs))) B.ensure(kids, sr.rrNo, () => []).push(sr);
    return !!kids.get(a)?.every((sr) => q.sr.get(sr.no)?.up === b);
  };
  const same = (a: string, b: string): boolean | null => {
    if (a === b) return true;
    if (rrKey(a) !== rrKey(b)) return false;
    const match = rrMatch(seen(a), seen(b));
    if (match !== undefined) return match;
    if (row(a) && row(b)) return false;
    if (none(b)) return true;                                    // b 是随手写的
    // 两个都是平台写过的才说不准；看板的号是人填的、只有文件写过的，照旧算同一条（D-225），平台上可能真有它的除外。b 说无权看的，平台上可能真有
    return !(far(a) || hid(a)) || !(far(b) || ['没权限', '没连上'].includes(q?.why[b] ?? '')) || turned(a, b) || null;
  };
  return Object.assign(same, { row, none, far });
};
/** SR 上写的号，平台没有这条 RR，又和平台给过的只差写法：是随手写的，不当成平台的写法 */
export const rrStray = (s: State, q: Pull, no: string): boolean => {
  if (!gone(q, no)) return false;
  const { far } = rrSame(s, q);
  return [...q.rr.keys(), ...B.list(s.demands).map(({ rr }) => rr)].some((rr) => !!rr && rr !== no && rrKey(rr) === rrKey(no) && far(rr));
};
/** 说不准的时候，看板上分不清的一条需求。to 是认成同一条以后用哪个号 */
export interface Near { id: Id; name: string; rr: string; to: string }
/** 按 RR 号找需求：先找写法完全一样的，没有再找只差写法的。先整理好，找很多个也不用反复扫。null 是说不准是不是看板上那条，near 说是哪几条，由人来认 */
export const rrOwner = (s: State, q?: Pull | null, same = rrSame(s, q)) => {
  const exact = new Map<string, Demand>(), near = new Map<string, Demand[]>();
  for (const one of B.list(s.demands)) {
    if (!one.rr) continue;
    if (!exact.has(one.rr)) exact.set(one.rr, one);
    B.ensure(near, rrKey(one.rr), () => []).push(one);
  }
  const like = (no: string) => (near.get(rrKey(no)) ?? []).filter(({ rr }) => same(rr!, no) !== false);
  const find = (no: string | null | undefined): Demand | undefined | null => {
    if (!no) return undefined;
    const one = exact.get(no);
    if (one) return one;
    const all = like(no);
    return !all.length ? undefined : all.length === 1 && same(all[0].rr!, no) ? all[0] : null;
  };
  return Object.assign(find, {
    near: (no: string | null | undefined): Near[] => (no && find(no) === null ? like(no).map(({ id, name, rr }) => ({ id, name, rr: rr!, to: same.far(no) ? no : rr! })) : []),
  });
};
/** “消息同步”的 RR-9001 */
export const nearText = (near: readonly Near[]): string => near.map(({ rr, name }) => `“${name}”的 ${rr}`).join('、');
/** 请人认的一句话 */
export const nearAsk = (no: string, near: readonly Near[]): string => (
  `看板中${near.length > 1 ? `有 ${near.length} 条需求的 RR 号` : `“${near[0].name}”的 RR 号为 ${near[0].rr}，`}与 ${no} 只差写法，请确认是否为同一需求`
);
/** 为什么分不清：哪个号没问到、怎么没问到。平台没有“看 RR”的不写 */
export const nearWhy = (q: Pull | null | undefined, no: string, near: readonly Near[]): string => {
  if (!q || !near.length || !caps().看RR) return '';
  const lost = [...near.map(({ rr }) => rr), no].filter((one) => !q.rr.has(one) && typeof q.aside?.[one] !== 'object');
  for (const one of lost) {
    const said = (q.aside?.[one] as Why | undefined) ?? q.why[one];
    if (said) return NEAR_WHY[said](one);
  }
  return lost.length ? '看板已更新，请重新查询' : '';
};
const NEAR_WHY: Record<Why, (no: string) => string> = {
  没权限: (no) => `当前账号无权查看 ${no}`,
  没连上: () => '暂时无法连接 DevOps，请稍后再查',
  没查到: (no) => `DevOps 中未查到 ${no}`,
  没取到: (no) => `未取得 ${no}，请稍后再查`,
};

/* ---------- 认部件、认版本、认人：全看板只有这一处 ---------- */

type Marked = { srcId?: string | null };
const same = (a: Marked, b: Marked) => !!a.srcId && a.srcId === b.srcId;
const both = (a: Marked, b: Marked) => !!a.srcId && !!b.srcId;
const low = (text: string) => text.toLowerCase().replace(/\s+/g, '');
const trim = (value: unknown) => String(value ?? '').trim();
/** 人工解除过的那一个：按标识认；有一边没有标识的，同名就要人再确认 */
const cutOff = (mine: Pick<Version, 'cut' | 'cutNos'>, one: { id?: string | null; no?: string }): boolean => (
  !!mine.cutNos?.includes(trim(one.no)) || (one.id ? !!mine.cut?.includes(one.id) : !!mine.cut?.length)
);

export interface CompKey extends Marked { name?: string; project?: string }
export interface VerKey extends Marked { componentId: Id | null; no?: string }

// 有平台标识就按标识；有一边没有标识的，按名字原文一样
export const comp = {
  find(s: State, key: CompKey): Component | null {
    const all = B.list(s.components), name = trim(key.name);
    return all.find((one) => same(one, key))
      ?? all.find((one) => !both(one, key) && one.name === name && (!key.project || !one.project || one.project === key.project))
      ?? null;
  },
  put(x: Doing, key: CompKey, by: string): Id {
    const has = comp.find(x.s, key);
    if (has) return has.id;
    const id = x.id('c'), name = trim(key.name);
    x.s.components[id] = { id, name, project: key.project || '', srcId: key.srcId || null, by, devGroups: [], testGroups: [] };
    x.line(`部件清单加入“${name}”，尚未关联开发组、测试组`, 5);
    return id;
  },
};

/** 去掉开头的部件名，剩下版本号那一段。只用来比是不是只差写法 */
const tailNo = (component: string | undefined, no: string): string => {
  const name = low(component ?? ''), text = low(no), rest = name && text.startsWith(name) ? text.slice(name.length) : '';
  // 名字后面还接着字的，是另一个词，不是部件名
  return !rest || (/^\p{L}/u.test(rest) && !/^v\d/.test(rest)) ? text : rest.replace(/^[^\p{L}\p{N}]+/u, '');
};
/** 人填的版本号补成平台的完整写法。粘贴的就是完整写法的，不再拼一遍；没有声明写法的照原样存。bad 是明显填错了的话 */
export const fullNo = (s: State, componentId: Id | null | undefined, text: string | null | undefined): { no: string; bad: string } => {
  const raw = trim(text), mine = B.pick(s.components, componentId);
  if (!raw || !mine) return { no: raw, bad: '' };
  const forms = now().platform?.versionFormat, form = B.pick(forms ?? {}, mine.srcId) ?? B.pick(forms ?? {}, mine.name) ?? forms?.[''];
  const starts = (name: string) => raw.length > name.length && low(raw).startsWith(low(name)) && /^[\s:：_-]/.test(raw.slice(name.length));
  // 开头写的是别的部件：多半是贴错了列
  const other = starts(mine.name) ? undefined : B.list(s.components).filter((one) => one.id !== mine.id && one.name !== mine.name && starts(one.name)).sort(B.by((one) => one.name.length, true))[0];
  if (other) return { no: raw, bad: `“${raw}”以${other.name}开头，与所选部件${mine.name}不符` };
  if (!form) return { no: raw, bad: '' };
  const [head, end] = form.replaceAll('{component}', mine.name).split('{version}');
  if (raw.startsWith(head) && raw.endsWith(end) && raw.length > head.length + end.length) return { no: raw, bad: '' };
  // 带着部件名、只差大小写或空格的，照平台的写法
  let at = 0;
  if (low(raw).startsWith(low(head))) while (at < raw.length && low(raw.slice(0, at)) !== low(head)) at++;
  const bare = raw.slice(at).trim();
  return bare ? { no: `${head}${bare}${end}`, bad: '' } : { no: raw, bad: `请填写${mine.name}的完整版本号` };
};
/** 人填的、贴的一个版本号，对到看板上。to 是已有的那一个；add 是要新登记的写法；like 是相近的，要人说是不是它 */
export interface Typing { versionId?: Id | null; no?: string | null; /** 相近的就是它 */ same?: boolean | null; /** 相近但是另一个 */ apart?: boolean | null }
export interface Read { no: string; to: Version | null; add: boolean; like: Version | null; bad: string; note: string }
export const DRAFT_END = '（未定号）';
export const readNo = (s: State, componentId: Id, typed: Typing): Read => {
  const out = (more: Partial<Read>): Read => ({ no: '', to: null, add: false, like: null, bad: '', note: '', ...more });
  const picked = B.pick(s.versions, typed.versionId), raw = trim(typed.no);
  if (picked) return picked.componentId === componentId ? out({ no: picked.no, to: picked }) : out({ no: picked.no, bad: '版本与部件不匹配，请重新选择' });
  if (!raw) return out({});
  const { no, bad } = raw.endsWith(DRAFT_END) ? { no: raw, bad: '' } : fullNo(s, componentId, raw);
  if (bad) return out({ no: raw, bad });
  if (no.length > 200) return out({ no: raw, bad: '版本号最多 200 个字' });
  const { hit, like } = ver.find(s, { componentId, no });
  if (hit) return out({ no: hit.no, to: hit, note: hit.no !== no ? `原写法 ${no} 已更正为 ${hit.no}` : hit.off ? '已移出备选，使用后恢复' : '' });
  if (like && typed.same) return out({ no: like.no, to: like });
  if (like && !typed.apart) return out({ no, like, bad: `与已登记的 ${like.no} 相近，请确认是否为同一版本` });
  return out({ no, add: true });
};

/** 合并走了的，顺着去向找到现在用的那一个 */
const root = (s: State, one: Version | null | undefined): Version | null => {
  let at = one ?? null;
  for (let i = 0; at?.into && i < 50; i++) at = s.versions[at.into] ?? null;
  return at;
};
export const ver = {
  /** hit 是同一个；like 是只差大小写、空格或者带不带部件名的，由人点是不是它。更正、合并过的旧写法，照去向认 */
  find(s: State, key: VerKey): { hit: Version | null; like: Version | null } {
    const no = trim(key.no), list = B.list(s.versions).filter((one) => one.componentId === key.componentId), all = list.filter((one) => !one.into);
    const named = (of: Version[]) => (no ? of.find((one) => !both(one, key) && one.no === no) : undefined);
    const hit = all.find((one) => same(one, key)) ?? root(s, list.find((one) => one.into && same(one, key))) ?? named(all) ?? root(s, named(list))
      ?? (no ? all.find((one) => !both(one, key) && one.was?.some((old) => old.no === no)) : undefined) ?? null;
    const part = B.pick(s.components, key.componentId)?.name, bare = tailNo(part, no);
    return { hit, like: hit || !no ? null : all.find((one) => low(one.no) === low(no)) ?? all.find((one) => !one.draft && tailNo(part, one.no) === bare) ?? null };
  },
  put(x: Doing, key: VerKey & { componentId: Id }, by: string): Id {
    // 从“到平台查”列出来的里面选的，算平台来的，不算手填
    const far = by !== '手填' ? undefined : key.srcId ? { id: key.srcId } : listed(x.s, key);
    const srcId = (far ? far.id : key.srcId) || null, { hit } = ver.find(x.s, { ...key, srcId });
    if (hit) {
      if (by === '手填') delete hit.off;                            // 人又填了它，就是还要用
      if (srcId && !cutOff(hit, { id: srcId, no: hit.no })) hit.srcId ||= srcId;    // 人工解除过的，不自动绑回去
      return hit.id;
    }
    const id = x.id('V');
    x.s.versions[id] = { id, componentId: key.componentId, no: by === '手填' && !far ? fullNo(x.s, key.componentId, key.no).no : trim(key.no), srcId, by: far ? '平台' : by };
    return id;
  },
  cutOff,
  /** 现在被班次、任务、单据、待处理变化用着的 */
  uses: (s: State): Set<Id> => new Set([
    ...B.list(s.shifts).flatMap((shift) => shift.maps), ...B.list(s.tasks), ...B.list(s.srs), ...B.list(s.ars), ...B.list(s.diffs),
  ].flatMap(({ versionId }) => versionId ?? [])),
  /** 这次改完以后哪儿都不用了的，留个记号：用过的不能当成错误登记删掉 */
  keep(was: State, s: State): void {
    const now = ver.uses(s);
    for (const id of ver.uses(was)) if (!now.has(id) && s.versions[id] && !s.versions[id].used) s.versions[id].used = s.today;
  },
  shifts: (s: State, id: Id | null): Shift[] => (
    id ? B.list(s.shifts).filter((shift) => shift.maps.some((map) => map.versionId === id)) : []
  ),
  /** 这一班选好了的正式版本。部件带着、版本还没选的，和未定号的规划，都不算：拿去问平台问不出来。 */
  of: (shift: Shift, s: State = stateNow()): Id[] => shift.maps.flatMap((map) => (map.versionId && !s.versions[map.versionId]?.draft ? map.versionId : [])),
  /** 现在还有哪几列在用。 */
  trains: (s: State, id: Id | null): Id[] => B.uniq(ver.shifts(s, id).filter((shift) => !shift.released).map((shift) => shift.trainId)),
};

/** 看板里存的人名是文字：光看名字会认错或者认不出的，才带上工号。 */
type Name = string | Partial<Who>;
const whoOf = (one: Name): Partial<Who> => {
  if (typeof one !== 'string') return one;
  const match = /^(.*)（工号 ([^（）]+)）$/.exec(one.trim());
  return match ? { name: match[1], empNo: match[2] } : { name: one.trim() };
};
export type Found = { id: Id; many?: undefined } | { id?: undefined; many?: Id[] };
export const who = {
  /** 对上两个就算没对上，交组长选。 */
  find(s: State, one: Name, srcId?: string | null): Found {
    const { name, empNo } = whoOf(one), all = B.list(s.people).filter((person) => person.active);
    const sure = srcId ? all.filter((person) => person.srcId === srcId) : empNo ? all.filter((person) => person.empNo === empNo) : [];
    // 两边都有工号、又不一样，就不是同一个人
    const list = sure.length || !name ? sure : all.filter((person) => person.name === name && !(empNo && person.empNo));
    return list.length === 1 ? { id: list[0].id } : list.length ? { many: list.map((person) => person.id) } : {};
  },
};

/** 存着的和新取的都过一遍这里，名单变了也不会当成换了人。 */
const names = (list: readonly Name[] | null | undefined): string[] => (list ?? []).map((one) => {
  const { name = '', empNo } = whoOf(one);
  if (!empNo) return name;
  const alike = B.list(stateNow().people).filter((person: Person) => person.active && person.name === name);
  return alike.length === 1 && (!alike[0].empNo || alike[0].empNo === empNo) ? name : `${name}（工号 ${empNo}）`;
});
export interface Named { name: string; id: Id | null; note: string }
// 每个人各自去名单里认：认上的、同名的、名单里没有的分开写
const people = (s: State, list: readonly Name[] | null | undefined): Named[] => names(list).map((name) => {
  const { id = null, many } = who.find(s, name);
  return { name, id, note: id ? '' : many ? `（${many.length} 人同名，由组长分配时确认）` : '（不在名单中）' };
});
const peopleText = (s: State, ar: { dev?: readonly Name[]; test?: readonly Name[] }): string => {
  const [dev, test] = [ar.dev, ar.test].map((list) => people(s, list).map(({ name, note }) => name + note).join('、'));
  return [dev, test && `测试：${test}`].filter(Boolean).join('，');
};

/** 来源的一行，对到看板里的部件和版本。没登记过的是 null，照原文显示。 */
const at = (s: State, row: Row): { componentId: Id | null; versionId: Id | null } => {
  const component = comp.find(s, { srcId: row.compId, name: row.comp, project: row.project });
  const version = component && ver.find(s, { componentId: component.id, no: row.ver ?? '', srcId: row.verId }).hit;
  return { componentId: component?.id ?? null, versionId: version?.id ?? null };
};
/* 名字相近：一个包着另一个，或者最多差 most 个字。先用 plain 去掉标点、空格，不分大小写 */
export const plain = (name: string): string => name.toLowerCase().replace(/[\p{P}\s]/gu, '');
export function near(a: string, b: string, most = 2): boolean {
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > most) return false;
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++) next.push(Math.min(next[j] + 1, last[j + 1] + 1, last[j] + Number(a[i] !== b[j])));
    if (Math.min(...next) > most) return false;
    last = next;
  }
  return last[b.length] <= most;
}
/** 文件里写了、部件清单里没有的部件。name 是名称，有项目的带上项目；n 是几条单据用到它；like 是名称相近的已有部件。 */
export interface NewComp { name: string; n: number; like: string[]; rows: Row[] }
const compKey = (row: Row): CompKey & { name: string } => ({ srcId: row.compId, name: row.comp ?? '', project: row.project });
export const newComps = (s: State, pull: Pull): NewComp[] => {
  const out = new Map<string, NewComp>(), had = new Map<string, boolean>();
  for (const row of [...pull.sr.values(), ...pull.ar.values()]) {
    if (!row.comp) continue;
    const key = compKey(row), id = JSON.stringify(key), name = row.project ? `${row.comp}（${row.project}）` : row.comp;
    if (!had.has(id)) had.set(id, !!comp.find(s, key));
    if (had.get(id)) continue;
    const mine = plain(row.comp), one = out.get(name) ?? {
      name, n: 0, rows: [],
      // 四五个字的差两个字就是另一个部件了
      like: B.uniq(B.list(s.components).filter((has) => near(plain(has.name), mine, mine.length < 6 ? 1 : 2)).map((has) => has.name)).slice(0, 3),
    };
    one.n++;
    one.rows.push(row);
    out.set(name, one);
  }
  return [...out.values()];
};
/** 登记进看板：部件、版本没见过的顺手登记。没给部件的照样登记，部件空着。add 为 false 的不加部件，只认已有的。 */
const put = (x: Doing, row: Row, add = true) => {
  const key = compKey(row), componentId = !row.comp ? null : add ? comp.put(x, key, '平台') : comp.find(x.s, key)?.id ?? null;
  return {
    componentId,
    compText: row.comp || '',
    versionId: componentId && row.ver ? ver.put(x, { componentId, no: row.ver, srcId: row.verId }, '平台') : null,
    verText: row.ver || '',
    project: row.project || '',
    srcId: row.id || null,
  };
};

/* ---------- 这份工作给哪几列用（总设计 2.4） ---------- */
export interface Serve {
  /** 默认勾的。 */
  trains: Id[];
  /** 哪几列在用。 */
  on: Id[];
  /** 每列最近的一班。 */
  at: Record<Id, Id>;
  /** 要不要人选。 */
  ask: boolean;
  text: string;
}
type Mate = { versionId: Id | null; verText?: string | null };
/** 这列火车带不带这个部件：火车上配的，加上还没发布的班次里选了的。 */
export const carries = (s: State, train: Id, component: Id | null): boolean => !!component && (
  s.trains[train].components.includes(component) || B.list(s.shifts).some(
    (shift) => shift.trainId === train && !shift.released && shift.maps.some((map) => map.componentId === component)
  )
);
/**
 * 说得清才勾，说不清的不勾、请人选。
 * 交付目标定过的（有人提过、排过），只从这些目标里选；没定过的看版本：一列在用就是它，几列都在用才看别的 SR。
 * mates 是同一条 RR 下别的 SR；whole 是这些 SR 这次取全了没有，没取全不许拿它们推，会漏掉一列。
 */
export function serveFor(
  s: State,
  row: { versionId: Id | null; componentId: Id | null; contentId?: Id | null },
  mates: readonly Mate[] = [],
  whole = false,
): Serve {
  const cols = (id: Id | null) => ver.trains(s, id).filter((train) => s.trains[train].status === '运行');
  const on = cols(row.versionId), next: Record<Id, Id> = {}, short = (list: Id[]) => list.map((id) => s.trains[id].short).join('、');
  const coming = ver.shifts(s, row.versionId).filter((shift) => !shift.released).sort(B.by((shift) => shift.over.release || shift.base));
  for (const shift of coming) next[shift.trainId] ??= shift.id;

  const have = row.contentId && s.contents[row.contentId]
    ? B.list(s.targets).filter((target) => target.contentId === row.contentId && !target.withdrawn && !target.released)
    : [];
  // hint：引入时照版本带出来的，不算定过。有过期望的算，迁走以后期望失效了也算
  const fixed = have.some((target) => !target.hint || target.expect || target.plan || target.expects.length > 0),
    own = have.map((target) => target.trainId);
  const near = () => {
    if (on.length < 2) return on;
    if (!whole || mates.some((mate) => !mate.versionId && !mate.verText)) return [];
    return B.uniq(mates.map((mate) => cols(mate.versionId)).filter((list) => list.length === 1).flat()).filter((id) => on.includes(id));
  };
  const mine = () => (on.length ? own.filter((id) => on.includes(id)) : own.length === 1 ? own : own.filter((id) => carries(s, id, row.componentId)));
  const trains = fixed ? mine() : near();
  return {
    trains: Object.keys(s.trains).filter((id) => trains.includes(id)),
    on,
    at: next,
    ask: on.length !== 1 || trains.length !== 1,
    text: sp(
      !row.versionId ? '未填写部件版本，适用火车可暂不选择'
        : !on.length ? '该版本未关联班次，适用火车可暂不选择'
        : on.length > 1 ? `${short(on)} 共用该版本，请选择适用火车`
        : `${short(on)} 使用该版本`,
    ),
  };
}

/* ---------- 查一次，存成预览 ---------- */
// 问哪几句、按什么次序，都在 pull.ts。点“查一下”才查，抽屉、预览、保存都只认 pullId，用的是人看过的这一份。只在内存里，不进数据。
// 真的来源由服务端问，网页拿到以后用 keep 放进来；当场能问的只有模拟来源（platform.ask）。
const ABLE: readonly Able[] = ['搜部件', '列版本', '看RR', '列SR', '列AR', '按编号看', '按版本查', '核实版本'];
export type Caps = Record<string, boolean>;
const caps = (): Caps => {
  const { state, platform } = now();
  return Object.fromEntries(ABLE.map((able) => [able, state.sourceOn && !!platform && platform.able.includes(able)]));
};
/** 接没接 DevOps。开关打开、来源也加载成功，才算接上；别处都问这里，不直接看 sourceOn。 */
export interface Linked {
  on: boolean;
  /** 开关开着，来源没有加载上。 */
  lost: boolean;
  /** 有没有加载好的来源：没有的，开关不能打开。 */
  ready: boolean;
  /** 没接上的原因，接上了是空串。 */
  off: string;
}
export const linked = (): Linked => {
  const { state, platform } = now(), ready = !!platform, lost = state.sourceOn && !ready;
  return {
    on: state.sourceOn && ready,
    lost, ready,
    off: lost ? 'DevOps 来源没有加载成功，请管理员查看 selfcheck' : state.sourceOn ? '' : '尚未接入 DevOps',
  };
};

/** 要去 DevOps 查的几件事：靠哪一项能力（有其中一项就能办），办不了的时候改用什么。 */
const ASKS = {
  'import.rr': { able: ['看RR', '列SR'], what: 'RR 查询', use: '可从文件引入，或在新增需求时填写 RR 号' },
  'import.version': { able: ['按版本查'], what: '按部件版本查询', use: '可从文件引入' },
  'source.refresh': { able: ['按编号看'], what: '按编号查询', use: '可用文件核对' },
  // 刷新一班还能靠按部件版本查
  'shift.refresh': { able: ['按编号看', '按版本查'], what: '按编号或按部件版本查询', use: '可用文件核对' },
  'dir.refresh': { able: ['列版本'], what: '版本列表', use: '可手动填写版本号' },
  'ver.check': { able: ['核实版本', '列版本'], what: '版本核实', use: '已登记的版本仍可使用' },
  'comp.link': { able: ['搜部件'], what: '部件查询', use: '部件仍按名称查询，不影响使用' },
} satisfies Record<string, { able: Able[]; what: string; use: string }>;
/** 现在办不了的原因；能办是空串。按钮、写操作、服务端都看这一句。 */
const barred = (ask: keyof typeof ASKS): string => {
  const { able, what, use } = ASKS[ask], { on, lost, off } = linked(), can = caps();
  if (lost || (on && able.some((one) => can[one]))) return off;
  return `${on ? `当前接入方式不提供${what}` : off}，${use}`;
};
const box = (): Map<string, Pull> => (now().pulls ??= new Map());
const side = () => `${now().platform?.key ?? ''}|${stateNow().sourceOn}`;

export interface Want { kind: PullKind; args: PullArgs }
const run = ({ kind, args }: Want, old?: Pull): Pull => {
  const { platform, state } = now(), can = caps(), able = ABLE.filter((one) => can[one]);
  const meta = { id: `P${box().size + 1}`, by: meNow()?.id ?? '', on: state.today, able, board: rrBoard() };
  const pull = pullNow(pullSteps(kind, args, meta, old), ({ what, p, next }): Answer => {
    const one = able.find((name) => name === what);
    if (!one || !platform?.ask) return blank('没有这项能力');
    const { result, items, missing, total, more, reason, asOf, sure } = platform.ask(one, { ...p, from: next || old?.id });
    const rows = items.map(({ raw, ...row }) => row) as Item[];
    return { result, items: rows, missing: missing as Answer['missing'], total, more: !!more, ...(more ? { next: String(more) } : {}), ...(reason && { reason }), ...(asOf && { asOf }), ...(sure && { sure }) };
  });
  box().set(pull.id, Object.assign(pull, { side: side() }));
  return pull;
};
const resultOf = (pull: Pull, what: Ability, no: string): Result | undefined => pull.said.get(keyOf(what, { no }))?.result;

/** 这几个 SR 和它们下面的 AR 的编号。 */
const below = (s: State, pick: (sr: Sr) => boolean): string[] => {
  const srs = B.list(s.srs).filter(pick).map((sr) => sr.no);
  return [...srs, ...B.list(s.ars).filter((ar) => !!ar.srNo && srs.includes(ar.srNo)).map((ar) => ar.no)];
};
/** 这条 RR 下登记过的。was 是看板上登记的写法，和来源不一样的，两种写法都算。 */
const underRR = (s: State, no: string, was: string | null | undefined): string[] =>
  below(s, was && was !== no ? (sr) => sr.rrNo === no || sr.rrNo === was : (sr) => sr.rrNo === no);
/** 看板上登记过的单据，按 RR 号分。 */
const knownOf = (s: State, rrs: readonly string[], owner = rrOwner(s)): Record<string, string[]> => Object.fromEntries(
  rrs.map((no) => [no, underRR(s, no, owner(no)?.rr)])
);

type Aim = NonNullable<PullArgs['vers']>[number];
const aimOf = (s: State, id: Id): Aim => {
  const version = s.versions[id], component = s.components[version.componentId];
  return {
    comp: { id: component.srcId, name: component.name },
    ver: { id: version.srcId, no: version.no },
    text: B.verName(component.name, version.no),
  };
};
export type Typed = NonNullable<PullArgs['refs']>[number];
/** 手填的部件和版本：看板上有就用看板的，没有就照填的字去问。 */
const typedOf = (s: State, ref: Typed): Aim => {
  const component = (ref.componentId && s.components[ref.componentId]) || comp.find(s, { name: ref.compText });
  const no = trim(ref.no), version = component && ver.find(s, { componentId: component.id, no }).hit;
  if (version) return aimOf(s, version.id);
  const name = component?.name ?? trim(ref.compText);
  return { comp: { id: component?.srcId ?? null, name }, ver: { id: null, no }, text: B.verName(name, no) };
};

export interface AskRR { no?: string; demandId?: Id | null }
export interface AskVersions { shiftId?: Id | null; versionIds?: Id[] | null; refs?: Typed[] | null }
export interface AskRefresh { scope?: string; id?: string | null }
/** 看板的部件编号，或者搜出来的部件。 */
export type AskComp = Id | { id?: string | null; name: string; project?: string };

/** 每种查法要问什么。服务端收到网页的请求也是从这里算，所以两边一样。 */
const want = {
  rr({ no, demandId }: AskRR): Want {
    const raw = trim(no), key = rrAsk(raw), typed = key !== raw && neat(raw) ? raw : undefined;
    return {
      kind: 'RR',
      args: { no: key, ...(typed && { typed }), demandId: demandId || null, known: knownOf(stateNow(), typed ? [key, typed] : [key]) }
    };
  },
  versions({ shiftId, versionIds, refs }: AskVersions): Want {
    const s = stateNow(), typed = refs ?? [];
    const ids = versionIds?.length ? versionIds : shiftId && !typed.length ? ver.of(s.shifts[shiftId]) : [];
    const vers = [...ids.map((id) => aimOf(s, id)), ...typed.map((ref) => typedOf(s, ref))];
    return { kind: '按版本', args: { shiftId: shiftId || null, versionIds: ids, refs: typed, vers } };
  },
  // 刷新：登记过的按编号看，再列下级找新增；一班的再按它的部件版本查一遍。上级待核实的也顺便看看
  refresh({ scope = 'all', id }: AskRefresh): Want {
    const s = stateNow(), c = calc(s), demand: Demand | undefined = id ? s.demands[id] : undefined;
    const here = scope === 'shift' && id ? ver.of(s.shifts[id]) : [];
    const inShift = () => B.list(s.targets)
      .filter((target) => target.plan === id && !target.withdrawn)
      .map((target) => c.demandOf(target.id));
    const demands: Demand[] = scope === 'shift' ? inShift() : B.list(s.demands);
    // 先登记、后接来源的，号可能是人随手写的：知道平台怎么写，就按平台的写法去问。
    // 改写出来的号已经是另一条需求的，不改写；写得规整的先照原样问，没有再换（again）。待核实的 SR 上写着的，比照例子改的准
    const wrote = new Map(B.list(s.srs).flatMap((sr) => {
      const no = sr.demandId || sr.upGot?.file ? null : rrGiven(sr);
      return no ? [[rrKey(no), no]] : [];
    }));
    const likes = rrLikes(), taken = new Set(B.list(s.demands).map(({ rr }) => rr)), again: Record<string, string> = {};
    const far = (no: string) => {
      const to = wrote.get(rrKey(no)) ?? rrNo(no, likes).no;
      if (to === no || taken.has(to)) return no;
      if (!neat(no)) return to;
      again[no] = to;
      return no;
    };
    const own = demand ? demand.rr : id, one = own && far(own);
    const rrs = scope === 'rr' ? (one ? [one] : []) : B.uniq(demands.flatMap(({ rr }) => (rr ? far(rr) : [])));
    const loose = () => [
      ...below(s, (sr) => !sr.demandId || !sr.rrNo || !rrs.includes(sr.rrNo)),
      ...B.list(s.ars).filter((ar) => !ar.srNo || !s.srs[ar.srNo]).map((ar) => ar.no),
    ];
    return {
      kind: '刷新',
      args: {
        scope,
        id: id || null,
        key: scope === 'all' ? 'all' : `${scope}:${scope === 'rr' ? one : id}`,
        text: scope === 'all' ? '全部' : scope === 'shift' ? sayer(c).shift(id) : demand ? `“${demand.name}”` : id ?? '',
        rrs, again,
        shiftId: here.length && id ? id : null,
        versionIds: here,
        vers: here.map((version) => aimOf(s, version)),
        known: knownOf(s, rrs),
        loose: scope === 'all' ? loose() : [],
      },
    };
  },
  // 用文件核对看板上已经有的：只问文件里写了的，文件没写的不算平台上没有
  file({ file, skipped, read, rrs = [] }: PullArgs, rows: readonly Row[]): Want {
    const s = stateNow(), inFile = new Set(rows.map(({ no }) => no)), owner = rrOwner(s);
    const mine = rrs.filter((no) => owner(no));
    const known = Object.fromEntries(
      Object.entries(knownOf(s, mine, owner)).map(([no, list]) => [no, list.filter((one) => inFile.has(one))])
    );
    return {
      kind: '刷新',
      args: {
        scope: 'file',
        id: file,
        key: `file:${file}`,
        text: `文件“${file}”`,
        rrs: mine,
        shiftId: null,
        versionIds: [],
        vers: [],
        known,
        loose: rows.filter(({ no }) => s.srs[no] || s.ars[no]).map(({ no }) => no),
        file, skipped, read,
      },
    };
  },
  /** 核实登记过的版本。规划的、合并走了的不问 */
  check(ids: readonly Id[]): Want {
    const s = stateNow(), versionIds = ids.filter((id) => s.versions[id] && !s.versions[id].draft && !s.versions[id].into);
    return { kind: '核实', args: { versionIds, vers: versionIds.map((id) => aimOf(s, id)) } };
  },
  components: ({ text }: { text?: string }): Want => ({ kind: '部件', args: { text: trim(text) } }),
  componentVersions({ list }: { list: readonly AskComp[] }): Want {
    const s = stateNow();
    const comps = list.map((one): Comp => {
      if (typeof one !== 'string') return { id: one.id || null, name: one.name, project: one.project || '' };
      const { srcId, name, project } = s.components[one];
      return { id: srcId, name, project };
    });
    return { kind: '版本', args: { comps } };
  },
};

/** 换了平台情况、刷新了页面的就没有了，要再查。服务端送来的没有 side：换来源要重启，重启就都没有了。 */
const fresh = (pull: Pull) => pull.side === undefined || pull.side === side();
/** 过了一天还能用，写明是哪天查的。 */
const get = (id: string | null | undefined): Pull | null => {
  const pull = id ? box().get(id) : undefined;
  if (!pull || !fresh(pull)) return null;
  pull.stale = pull.on === stateNow().today ? '' : `当前结果查询于 ${sayer(calc(stateNow())).date(pull.on)}，数据可能已变化`;
  return pull;
};
/** 上次没取完、这次要接着取的那一份。 */
const unfinished = (asked: AskRefresh = {}): Pull | null => {
  const { key = '' } = want.refresh(asked).args, last = stateNow().refresh.at[key], pull = last ? get(last.pull) : null;
  return pull?.more && pull.args.key === key ? pull : null;
};
/** 刚才列过的版本里有没有这一个。 */
const listed = (s: State, { componentId, no }: VerKey): Ver | undefined => {
  const component = componentId ? s.components[componentId] : undefined, key = trim(no);
  const mine = (from?: Comp) =>
    !!from && !!component && (from.id && component.srcId ? from.id === component.srcId : from.name === component.name);
  return [...box().values()]
    .filter((pull) => pull.kind === '版本' && fresh(pull))
    .flatMap((pull) => pull.items as Ver[])
    .find((one) => one.no === key && mine(one.comp));
};
/** 接着取：只问上次没拿到的。上次那份已经没有了就返回空，从头取。 */
const more = (id: string): Pull | null => {
  const old = box().get(id);
  return old?.more ? run(old, old) : null;
};
const rr = (no: string, asked?: AskRR) => run(want.rr({ ...asked, no }));
const versions = (asked: AskVersions = {}) => run(want.versions(asked));
const refresh = (asked: AskRefresh = {}, resume = false): Pull | null => {
  const was = resume ? unfinished(asked) : null;
  return was ? more(was.id) : run(want.refresh(asked));
};

export const pull = {
  want, get, unfinished, more, rr, versions, refresh,
  comps: (text: string) => run(want.components({ text })),
  vers: (list: readonly AskComp[]) => run(want.componentVersions({ list })),
  check: (ids: readonly Id[]) => run(want.check(ids)),
  /** 服务端查好送来的一份。 */
  keep(wire: PullWire): Pull {
    const got = unpackPull(wire);
    box().set(got.id, got);
    return got;
  },
  /** 一个操作要先查什么：页面的“查一下”、演示重放、自查都用它。 */
  start(type: string, asked: AskRR & AskVersions & AskRefresh & { rrNo?: string } = {}): Pull | null {
    if (type === 'import.rr' || type === 'demand.bindRR') return rr(asked.rrNo ?? '', asked);
    if (type === 'import.version') return versions(asked);
    return type === 'source.refresh' ? refresh(asked) : null;
  },
};

/* ---------- 缺了什么、怎么说 ---------- */

/**
 * 引入 rrNo 这条需求（demandId）时，SR 仍归哪条别的需求。归这条的、还没归的是 null。
 * 核对时选过“按新的上级”、改到了 rrNo 下面的，这次归过来，也是 null。one 是 rrSame。
 */
export const staysIn = (
  s: State, sr: Sr | undefined, demandId: Id | null | undefined, rrNo: string | null, one: (a: string, b: string) => boolean | null
): Demand | null => {
  const at = sr?.demandId && sr.demandId !== demandId ? s.demands[sr.demandId] : null;
  return at && rrNo && sr!.rrNo && sr!.rrNo !== at.rr && one(sr!.rrNo, rrNo) ? null : at;
};
/** 同一条 RR 下别的 SR，和这次取全没有。看板上登记过的也算；was 是看板上登记的写法，来源的写法不一样时才用得上。 */
const kin = (s: State, pull: Pull | null | undefined, rrNo: string | null, was = rrNo) => {
  const { whole, rows } = (rrNo && pull?.kin.get(rrNo)) || { whole: false, rows: [] };
  const known = B.list(s.srs).filter((sr) => sr.rrNo === rrNo || (!!was && sr.rrNo === was));
  // 仍归别的需求的，不算它的
  const mine = rows.filter(({ no }) => known.includes(s.srs[no]) || !staysIn(s, s.srs[no], null, rrNo, (a, b) => rrSame(s, pull)(a, b)));
  const seen = mine.map((row) => ({ no: row.no, verText: row.ver, versionId: at(s, row).versionId }));
  return { whole, mates: [...known, ...seen] as (Mate & { no: string })[] };
};

// 键是内部值。UNSEEN 是查的人当场看的；SAID 是记下来、别人也会看到的，不说“当前账号”
type Lost = Why | '没给' | '没写' | '分不清';
const UNSEEN: Record<Exclude<Lost, '没写'>, (up: string, like: string) => string> = {
  分不清: (up, like) => `上级 ${up} 与看板中${like} 只差写法，是否为同一条待核实`,
  没给: () => '来源未提供上级信息，待核实',
  没权限: (up) => `当前账号无权查看上级 ${up}`,
  没取到: (up) => `未取得上级 ${up}，待核实`,
  没查到: (up) => `未查到上级 ${up}，待核实`,
  没连上: (up) => `连接中断，未取得上级 ${up}`,
};
const SAID: Record<Why, string> = { 没权限: '无权查看', 没取到: '未取得', 没查到: '未查到', 没连上: '因连接中断未取得' };
const why = (reason: Why | undefined): string => (reason ? SAID[reason] : '');

/** 列下级的那几句：在谁下面列出了哪些编号。 */
const lists = (pull: Pull) => [...pull.said].filter(([key]) => /^列[SA]R/.test(key)).map(
  ([key, answer]) => ({ under: (JSON.parse(key.slice(3)) as { no: string }).no, nos: answer.items.map((row) => (row as Row).no) })
);

/** 顺着往上找、看不到的上级：看板上没有它，下级也已经进了“上级待核实”，不再算一遍“少回来”。没连上的还能再取，照样算。 */
const loneUp = (s: State, pull: Pull, owner: ReturnType<typeof rrOwner>) => {
  const seen = new Set(lists(pull).flatMap(({ nos }) => nos)),
    ups = new Set([...pull.sr.values(), ...pull.ar.values()].map((row) => row.up));
  const ours = (no: string) => !!s.ars[no] || (!!s.srs[no] && !s.srs[no].stub) || !!owner(no);
  return (no: string) => pull.why[no] !== '没连上' && ups.has(no) && !seen.has(no) && no !== pull.args.no && !ours(no);
};

export interface Gap {
  no: string | null;
  under: string | null;
  /** 少几条，说不出编号时才有。 */
  n?: number;
  why: Why;
  text: string;
  /** 只知道这张单子没列完，不知道少几条。 */
  list?: true;
}
/** 这一份里缺了什么：说得出编号的写编号，说不出的写少几条。 */
const miss = (s: State, pull: Pull): Gap[] => {
  // 文件只管它自己写了的：用不了的行写出来，它没写的不算少
  if (pull.args.file) return (pull.args.skipped ?? []).map((text) => ({ no: null, under: null, n: 1, why: '没取到', text: sp(text) }));
  const owner = rrOwner(s, pull), skip = loneUp(s, pull, owner);
  const asked = [...pull.said].flatMap(([key, answer]): Gap[] => {
    const { no, comp: component, ver: version } = JSON.parse(key.slice(key.indexOf('{'))) as { no?: string; comp?: Comp; ver?: Ver };
    const under = no ?? null, name = no ?? (component ? [component.name, version?.no].filter(Boolean).join(' ') : '');
    // 说得出编号的，下面按编号写，这里不重复算
    const mine = no ? [...underRR(s, no, owner(no)?.rr), ...B.list(s.ars).filter((ar) => ar.srNo === no).map((ar) => ar.no)] : [];
    const named = B.uniq(mine).filter((one) => pull.why[one]).length;
    const short = answer.total === null ? 0 : answer.total - answer.items.length - named;
    const n = Math.max(short, answer.missing.filter((gap) => !gap.no).length);
    if (n > 0) return [{ no: null, under, n, why: '没取到', text: sp(name ? `${name} 下有 ${n} 条未取得` : `有 ${n} 条未取得`) }];
    // 说不出少几条的，也要写明是哪一张单子没列完
    const reason = answer.result === '取到一部分' ? '没取到' : answer.result;
    if (reason !== '没取到' && reason !== '没权限' && reason !== '没连上') return [];
    if (!(component || /^列[SA]R/.test(key)) || answer.missing.length || answer.total !== null) return [];
    const text = sp(`${name} 的下级${reason === '没取到' ? '仅取得一部分' : SAID[reason]}`);
    return [{ no: null, under, n: 1, why: reason, text, list: true }];
  });
  const byNo = Object.entries(pull.why).filter(([no]) => !skip(no)).map(([no, reason]): Gap => {
    const text = reason === '没查到' ? `未查到 ${no}` : `${no} ${SAID[reason]}${reason === '没取到' ? '，待核实' : ''}`;
    return { no, under: null, why: reason, text: sp(text) };
  });
  return [...asked, ...byNo];
};
/** 列在它下面、单据上写的却是别的上级：不替人选，写出来。 */
const astray = (pull: Pull): string[] => lists(pull).flatMap(({ under, nos }) => nos.flatMap((no) => {
  const row = pull.sr.get(no) ?? pull.ar.get(no);
  return row && row.up !== under ? sp(`${no} 列在 ${under} 下，单据上的上级为 ${row.up || '空'}，未带入`) : [];
}));
const tail = ({ result }: Pull) => (result === '取到一部分' ? '，仅取得部分数据' : result === '说不准全不全' ? '，数据完整性待核实' : '');

/* ---------- 工作量、版本怎么写 ---------- */
type Effort = { work?: number | null; unit?: string };
/** 来源写的数，单位说清是人天的才拿来给组长参考。“人·天”“人天”是一回事。 */
const refPd = ({ work, unit }: Effort): number | null => (work && (unit ?? '').replace(/[\s·・]/g, '') === '人天' ? work : null);
/** 认不出的单位照原样。“没写”是内部值，别处拿它判断，显示时换成“未填写”。 */
const workText = (row: Effort): string => {
  if (!row.work) return '没写';
  return refPd(row) ? `${row.work} 人天` : row.unit ? `${row.work} ${row.unit}` : `${row.work}（单位未注明）`;
};
const verText = (component: string | null | undefined, no: string | null | undefined): string => (
  !component ? '未填写部件版本' : no ? B.verName(component, no) : `${component}（未填写版本）`
);
/** 一个 AR 都没列出来，来源又没明说没有的，写还没核实，不写 0 个。看板上登记过它的 AR 就不写。 */
const arNote = (s: State, no: string, none: boolean | undefined, ars: readonly unknown[] = [], ups?: Set<string | null>): string => (
  none || ars.length || (ups ? ups.has(no) : B.list(s.ars).some((ar) => ar.srNo === no)) ? '' : '下级 AR 待核实'
);

/* ---------- 页面上的一行 ---------- */
export type Basis = '直接命中' | '补出来的父项';
export interface Ref { id: Id; name: string }
interface BaseRow {
  no: string;
  name: string;
  componentId: Id | null;
  versionId: Id | null;
  compId: string | null;
  component: string;
  /** 看板里还没有这个部件。 */
  newComp: boolean;
  ver: string;
  versionText: string;
  shifts: { id: Id; text: string; short: string; released: boolean }[];
  shiftText: string;
  known: boolean;
  managed: boolean;
  basis: Basis;
  /** 默认勾不勾。 */
  manage: boolean;
}
export interface ArRow extends BaseRow {
  kind: 'AR';
  dev: Named[];
  test: Named[];
  peopleText: string;
  workText: string;
  task: Ref | null;
  match: Ref | null;
  /** null 是有几条、要人选。 */
  pick: Id | 'new' | null;
  candidates: Candidate[];
  pickText: string;
}
export interface SrRow extends BaseRow {
  kind: 'SR';
  content: Ref | null;
  ars: ArRow[];
  arNote: string;
  rrNo?: string | null;
  /** 仍归哪条别的需求：这次不动它的交付内容、适用火车，也不问。 */
  stays: Ref | null;
  /** 从一班查：算不算这一班的。 */
  here?: boolean;
  mismatch?: string;
  /** 从一班查：已经说过不计入这一班 */
  out?: boolean;
  /** 说过不计入，后来归属或版本变了，要重新确认 */
  outWas?: string;
}
export type Orphan = (SrRow | ArRow) & { up: string | null | undefined; why: Lost; text: string };
export interface Owner extends Ref { where: string }

const rowsOf = (c: Calc) => {
  const s: State = c.s, S: Say = sayer(c);
  const release = (shift: Shift): Day => c.shift[shift.id].release;
  const shiftsFor = (row: Row) => ver.shifts(s, at(s, row).versionId).sort(B.by(release));
  // 一份文件几千个 AR，看板上几千条任务：一个个去翻要好几秒，先按 AR 号排好
  let byAr: Map<string, Task> | undefined;
  const live = () => B.list(s.tasks).filter((task) => task.state !== '已取消').reverse();
  return {
    base(row: Row, known: Sr | Ar | undefined, basis: Basis): BaseRow {
      const shifts = shiftsFor(row).map(({ id, released }) => ({
        id,
        text: S.shift(id) as string,
        short: S.shift(id, 'short') as string,
        released: !!released,
      }));
      return {
        no: row.no,
        name: row.name || row.no,
        ...at(s, row),
        compId: row.compId || null,
        component: row.comp || '',
        newComp: !!row.comp && !comp.find(s, { srcId: row.compId, name: row.comp, project: row.project }),
        ver: row.ver || '',
        versionText: verText(row.comp, row.ver),
        shifts,
        shiftText: shifts.length ? B.uniq(shifts.map(({ short }) => short)).join('、') : '未关联班次',
        known: !!known,
        managed: !!known?.managed,
        basis,
        manage: false,
      };
    },
    /** 只在发布过的班次里。 */
    past(row: Row): boolean {
      const shifts = shiftsFor(row);
      return shifts.length > 0 && shifts.every((shift) => shift.released);
    },
    taskOf(no: string): Task | undefined {
      byAr ??= new Map(live().flatMap((task) => task.arNos.map((one) => [one, task])));
      return byAr.get(no);
    },
    /** 看板上已经有的需求：是哪一条、交付到哪几班。 */
    owner(demand: Demand): Owner {
      const order = Object.keys(s.trains), targets = (c.targetsOfDemand(demand.id) as Target[]).filter((target) => !target.withdrawn);
      const places = targets.sort(B.by((target) => order.indexOf(target.trainId))).map((target): string => {
        const shift = target.released ? target.plan : c.wantShift(target.id).shiftId || target.hint;
        return shift ? S.shift(shift, 'short') : s.trains[target.trainId].short;
      });
      return { id: demand.id, name: demand.name, where: S.sp(places.length ? `交付至 ${B.uniq(places).join('、')}` : '交付目标待定') };
    },
  };
};
type Rows = ReturnType<typeof rowsOf>;

/* ---------- AR 对看板上已有的任务 ---------- */
export interface Match { pick: Id | 'new' | null; list: Task[]; /** 也能挂的：测试任务、已经关联了 AR 的。只供人选，不自动对上 */ also: Task[] }
export type Matcher = (ar: { componentId: Id | null }, fits?: ((target: Target) => boolean) | null) => Match;
/**
 * 来源上的 AR 先对看板上已有的开发任务，不另外生成一条：同一个需求、还没有 AR 号的才算，fits 限定给哪些目标做的。
 * 部件一样的最准；手加的任务没写部件，组对得上也算。一条就默认对上，几条要人选，没有就另加。自动对的时候一条任务只对一个 AR；
 * 平台上几张 AR 其实是一项工作、或者 AR 对的是测试任务的，由人选（also）。
 */
const matcher = (s: State, demandId: Id | null | undefined): Matcher => {
  const used = new Set<Id>();
  return (ar, fits) => {
    const open = (task: Task) => task.demandId === demandId && task.phase === '开发' && task.state !== '已取消' && !task.arNos.length;
    const serves = (task: Task) => !fits || !task.serves.length || task.serves.some((id) => fits(s.targets[id]));
    const groups = ar.componentId ? s.components[ar.componentId]?.devGroups ?? [] : [];
    const all = !demandId
      ? []
      : B.list(s.tasks).filter(
        (task) => (open(task) && !used.has(task.id) && (!task.componentId || task.componentId === ar.componentId) && serves(task))
      );
    const exact = all.filter((task) => task.componentId);
    const near = all.filter((task) => !task.componentId && !!task.groupId && groups.includes(task.groupId));
    const sure = exact.length ? exact : near, pick = sure.length === 1 ? sure[0].id : sure.length ? null : 'new';
    if (pick && pick !== 'new') used.add(pick);
    const list = sure.length ? [...sure, ...all.filter((task) => !sure.includes(task))] : all;
    const also = !demandId ? [] : B.list(s.tasks).filter((task) => (
      task.demandId === demandId && (task.phase === '开发' || task.phase === '测试') && task.state !== '已取消'
      && (!task.componentId || task.componentId === ar.componentId) && serves(task) && !list.includes(task)
    ));
    return { pick, list, also };
  };
};
/** 一条需求只建一个 matcher：对上过的任务，不再给它的另一个 AR。 */
const matchers = (s: State) => {
  const made = new Map<Id | null, Matcher>();
  return (demandId: Id | null): Matcher => B.ensure(made, demandId, () => matcher(s, demandId));
};
const pickText = (S: Say, { pick, list }: Pick<Match, 'pick' | 'list'>): string => S.sp(
  pick === null ? `有 ${list.length} 项任务可能与之对应，请选择`
    : pick !== 'new' ? `关联已有任务“${S.task(pick)}”`
    : list.length ? `新建任务。如与“${S.task(list[0].id)}”为同一项，请改为关联该任务`
    : '新建任务',
);
export interface Candidate extends Ref { text: string; /** 不是自动对的那几条：测试任务，或者已经关联了 AR */ also?: string }
const cand = (c: Calc, { list, also }: Match): Candidate[] => {
  const S: Say = sayer(c), one = (task: Task) => ({ id: task.id, name: S.task(task.id), text: S.sp(`${S.who(task)}，${S.taskState(task).word}`) });
  return [...list.map(one), ...also.map((task) => ({
    ...one(task),
    also: [task.phase === '测试' ? '测试任务' : '', task.arNos.length ? `已关联 ${S.join(task.arNos, 2)}` : ''].filter(Boolean).join('，') || '开发任务'
  }))];
};

const srRow = (c: Calc, R: Rows, row: Row, basis: Basis, ars: ArRow[], stays: Demand | null = null): SrRow => {
  const s: State = c.s, known: Sr | undefined = s.srs[row.no], content = known?.contentId ? s.contents[known.contentId] : undefined;
  return { ...R.base(row, known, basis), kind: 'SR', content: content ? { id: content.id, name: content.name } : null, ars, arNote: '', stays: stays && { id: stays.id, name: stays.name } };
};
const arRow = (c: Calc, R: Rows, row: Row, match: Matcher | null, manage: boolean): ArRow => {
  const s: State = c.s, S: Say = sayer(c), base = R.base(row, s.ars[row.no], '直接命中'), task = R.taskOf(row.no);
  const trains = B.uniq(base.shifts.map(({ id }) => s.shifts[id].trainId));
  const made = !task && match ? match(base, trains.length === 1 ? (target) => target.trainId === trains[0] : null) : null;
  return {
    ...base,
    kind: 'AR',
    dev: people(s, row.dev),
    test: people(s, row.test),
    peopleText: peopleText(s, row) || '未填写人员',
    workText: workText(row),
    task: task ? { id: task.id, name: S.task(task.id) } : null,
    match: made?.pick && made.pick !== 'new' ? { id: made.pick, name: S.task(made.pick) } : null,
    pick: made ? made.pick : 'new',
    candidates: made ? cand(c, made) : [],
    pickText: made ? pickText(S, made) : '新建任务',
    manage,
  };
};

/* ---------- 路径一：按 RR 往下 ---------- */
interface Head { pullId: string; result: Result; more: boolean; /** 没取全时：取了几条、共几条、还能不能接着取 */ got: string; stale: string; on: Day; by: string }
/** 没取全的，说取到第几条。来源给了总数才写总数 */
export const gotText = (pull: Pull): string => {
  if (pull.args.file || !['取到一部分', '说不准全不全'].includes(pull.result)) return '';
  const lists = [...pull.said].filter(([key]) => /^(列|按版本查)/.test(key)).map(([, answer]) => answer).filter((answer) => answer.items.length || answer.total);
  const n = B.sum(lists, ({ items }) => items.length), all = lists.every(({ total }) => total !== null) ? B.sum(lists, ({ total }) => total ?? 0) : 0;
  const num = (of: number) => of.toLocaleString('en-US');
  return sp(
    pull.more ? (all > n ? `已获取 ${num(n)} / ${num(all)} 条` : `已获取 ${num(n)} 条，还有更多`)
      : pull.result === '取到一部分' ? `已获取 ${num(n)}${all > n ? ` / ${num(all)}` : ''} 条，DevOps 未提供其余数据。可减少部件版本后重新查询` : ''
  );
};
const headOf = (pull: Pull): Head => ({
  pullId: pull.id,
  result: pull.result,
  more: pull.more,
  got: gotText(pull),
  stale: pull.stale ?? '',
  on: pull.on,
  by: pull.by
});
export interface LookupRR extends Head {
  ok: boolean;
  reason: string;
  line: string;
  srs: SrRow[];
  gaps: string[];
  /** null 是说不准几个。 */
  counts: { sr: number | null; ar: number | null; known: number; fresh: number };
  /** 下面这些只有 ok 时才有。 */
  rr?: { no: string; name: string };
  demand?: Owner | null;
  /** 来源明说没有下级。 */
  none?: boolean;
  complete?: string;
}

/** 看不到 RR 自己时怎么说。 */
const noRR = (s: State, key: string, result: Result, srs: number, mine: Demand | undefined, near: boolean): string => {
  // 它下面的照样列过一次，列到了就说清楚怎么带进来
  if (srs && result !== '没连上') {
    const next = mine ? `看板中已有“${mine.name}”，刷新后可引入这些 SR` : near ? '请先确认是否为同一需求' : '请先登记 RR 号并填写需求名称，刷新后可引入这些 SR';
    return `${result === '没权限' ? '当前账号无权查看' : '未查到'} ${key} 本身，但已取得其下级 ${srs} 个 SR。${next}`;
  }
  switch (result) {
    case '确实没有': return `DevOps 确认不存在 ${key}，请核对编号`;
    case '没连上': return '无法连接 DevOps，请稍后再试。看板内容不受影响';
    case '没权限': return `当前账号无权查看 ${key}，不代表该 RR 不存在。可仅登记 RR 号`;
    case '没有这项能力': return linked().on ? '当前接入方式不提供 RR 查询，可仅登记 RR 号' : '未接入 DevOps。可仅登记 RR 号，任务在看板中添加';
    default: return `未查到 ${key}，可能是编号有误，也可能是当前账号无权查看。可仅登记 RR 号`;
  }
};

/** pull 是查好的那一份（pull.rr）。 */
const lookupRR = (c: Calc, pull: Pull, demandId?: Id | null): LookupRR => {
  const s: State = c.s, S: Say = sayer(c), key = pull.args.no, head = headOf(pull);
  const fail = (text: string): LookupRR => {
    const reason: string = S.sp(text);
    return { ...head, ok: false, reason, line: reason, srs: [], gaps: [], counts: { sr: null, ar: null, known: 0, fresh: 0 } };
  };
  if (!key) return fail(`请填写 RR 号，例如 ${rrExample()}`);
  const top = pull.rr.get(key), under = [...pull.sr.values()].filter((row) => row.up === key);
  const one = rrSame(s, pull), owner = rrOwner(s, pull, one), mine = owner(key) ?? undefined;   // 说不准的，照看板上没有的列出来，由人认（见 rrOwner 的 near）
  if (!top)
    return fail(noRR(s, key, [...pull.said].find(([said]) => said.startsWith('看RR'))?.[1].result ?? pull.result, under.length, mine, owner.near(key).length > 0));

  const R = rowsOf(c), matchOf = matchers(s), to = demandId || mine?.id || null;
  // 默认勾上：已经在管的；没登记过的，除了只在发布过的班次里的都勾。
  // 先记成上级待核实的（SR 还没归到需求，连同它下面的 AR）按没登记过的算，两条路进来的才是同一份
  const tick = (row: Row): boolean => {
    const sr: Sr | undefined = s.srs[row.no], ar: Ar | undefined = s.ars[row.no], owner = sr ?? (ar?.srNo ? s.srs[ar.srNo] : undefined);
    return owner?.demandId ? (sr ?? ar).managed : !R.past(row);
  };
  const srs = under.map((row): SrRow => {
    const stays = staysIn(s, s.srs[row.no], to, key, one), match = matchOf(stays?.id ?? to);   // 它下面新来的 AR 跟着它，只对它那条需求的任务
    const ars = [...pull.ar.values()].filter((ar) => ar.up === row.no).map((ar) => arRow(c, R, ar, match, tick(ar)));
    const note = arNote(s, row.no, resultOf(pull, '列AR', row.no) === '确实没有', ars);
    return { ...srRow(c, R, row, '直接命中', ars, stays), manage: tick(row) || ars.some((ar) => ar.manage), arNote: note };
  });
  const all = resultOf(pull, '列SR', key), none = all === '确实没有', asked = under.map((row) => resultOf(pull, '列AR', row.no));
  const n = B.sum(srs, (sr) => sr.ars.length), knownSr = srs.filter((sr) => sr.known).length;
  const known = knownSr + B.sum(srs, (sr) => sr.ars.filter((ar) => ar.known).length);
  // 来源列不出 AR，或者一个都没查到又说不准的，不报 AR 的个数
  const cannot = asked.length > 0 && asked.every((result) => result === '没有这项能力');
  const unsure = !n && asked.some((result) => result !== '取全了' && result !== '确实没有');
  const arCount = cannot || unsure ? null : n;

  const name = top.name || top.no, title = `${top.no}${top.name ? ` ${top.name}` : ''}`;
  const line = () => {
    if (none && !srs.length) return `${title}：DevOps 确认暂无下级 SR，可先引入并按 RR 规划`;
    if (!srs.length) {
      const hint = caps().列SR ? '' : '。当前接入方式不提供下级查询，可改为按部件版本查询';
      return `${title}：未取得下级 SR，待核实。可先引入并按 RR 规划${hint}`;
    }
    const had = arCount === null ? knownSr : known, inBoard = had ? `，其中 ${had} ${arCount === null ? '个' : '条'}已在看板中` : '';
    // 只有取全了才说“共”
    const got = `${title}：${pull.result === '取全了' ? '共' : '已取得'} ${srs.length} 个 SR`;
    if (arCount === null) return `${got}${inBoard}${all === '取全了' ? '' : '，数据完整性待核实'}。下级 AR 待核实`;
    return `${got}、${arCount} 个 AR${inBoard}${tail(pull)}`;
  };
  const sure = srs.length > 0 || none;
  return {
    ...head,
    ok: true,
    reason: '',
    rr: { no: top.no, name },
    demand: mine ? R.owner(mine) : null,
    srs,
    gaps: [...miss(s, pull).map(({ text }) => text), ...astray(pull)],
    none,
    complete: pull.result === '取全了' ? '已取得全部数据' : pull.result === '取到一部分' ? '仅取得部分数据' : '数据完整性待核实',
    counts: { sr: sure ? srs.length : null, ar: sure ? arCount : null, known, fresh: srs.length + n - known },
    line: S.sp(line()),
  };
};

/* ---------- 路径二：按部件版本往上 ---------- */
export interface RrGroup {
  no: string;
  name: string;
  demand: Owner | null;
  srs: SrRow[];
  /** 从一班查：有没有算这一班的。 */
  here: boolean;
  hereText: string;
}
/**
 * 引入时的筛选落到哪几张单据：RR 命中的下面都算，SR 命中的带着它的 AR，AR 命中的带上必须有的上级 SR；选了部件的，只算那个部件的。
 * rows 是算在内的，rest 是同一条 RR 里没算进来的，留着给人看。
 */
export const narrow = ({ no, name, srs }: Pick<RrGroup, 'no' | 'name' | 'srs'>, { text = '', part = '' }: { text?: string; part?: string }): { rows: SrRow[]; rest: SrRow[] } => {
  const word = text.trim().toLowerCase(), says = (x: { no: string; name: string }) => `${x.no} ${x.name}`.toLowerCase().includes(word), of = (x: { component: string }) => !part || x.component === part;
  const all = says({ no, name }), rows: SrRow[] = [], rest: SrRow[] = [];
  for (const sr of srs) {
    const own = all || says(sr), ars = sr.ars.filter((ar) => (own || says(ar)) && of(ar)), on = ars.length > 0 || (own && of(sr));
    if (on) rows.push({ ...sr, ars });
    if (!on || ars.length < sr.ars.length) rest.push(on ? { ...sr, ars: sr.ars.filter((ar) => !ars.includes(ar)) } : sr);
  }
  return { rows, rest };
};
/** 这几个单号里还没纳入管理的，是几条需求、几个 SR、几个 AR。勾了 AR 的，上级 SR 一起算。引入的按钮、预览、回执都用这个数 */
export const tally = (groups: readonly { srs: readonly SrRow[] }[], nos: Iterable<string> | null | undefined): [rr: number, sr: number, ar: number] => {
  const on = nos instanceof Set ? nos : new Set(nos), take = (one: BaseRow) => !one.managed && on.has(one.no), n: [number, number, number] = [0, 0, 0];
  for (const { srs } of groups) {
    const ars = srs.flatMap((sr) => sr.ars).filter(take), own = srs.filter((sr) => !sr.managed && (on.has(sr.no) || sr.ars.some(take)));
    if (own.length || ars.length) n[0]++;
    n[1] += own.length;
    n[2] += ars.length;
  }
  return n;
};
export const cnt = (sr: number, ar: number): string => [sr && `${sr} 个 SR`, ar && `${ar} 个 AR`].filter(Boolean).join('、');
export const plural = (rr: number, sr: number, ar: number): string => sp(`${rr} 条需求（${cnt(sr, ar)}）`);
export interface LookupVersions extends Head {
  ok: boolean;
  reason: string;
  line: string;
  versions: { id: Id | null; text: string }[];
  rrs: RrGroup[];
  orphans: Orphan[];
  gaps: string[];
  counts: { rr: number; sr: number; ar: number | null; srParent: number; known: number; fresh: number };
  /** 哪几个版本没查到，只有 ok 时才有。 */
  lost?: string;
}

/** 看板上登记过的一条，写成来源那样的一行。 */
const back = (s: State, sr: Sr): Row => {
  const version = sr.versionId ? s.versions[sr.versionId] : undefined,
    component = sr.componentId ? s.components[sr.componentId] : undefined;
  return {
    kind: 'SR',
    no: sr.no,
    name: sr.name,
    up: sr.rrNo,
    compId: component?.srcId ?? null,
    comp: sr.compText,
    project: component?.project,
    verId: version?.srcId ?? null,
    ver: sr.verText,
  };
};

/**
 * 直接结果只有 SR 和 AR，RR 是沿上级找回来的。pull 是查好的那一份（pull.versions）。
 * match：{ RR 号: 需求编号 | 'new' }，人已经认过的，按那条需求的任务来对。
 */
/** 这个 SR 说过不计入这一班没有。所属 RR、版本和那时不一样的，说过的不算 */
export const outOf = (k: Pick<Shift, 'outs'>, sr: Pick<SrRow, 'no' | 'ver'>, rrNo: string): '' | '是' | '变了' => {
  const o = k.outs && Object.hasOwn(k.outs, sr.no) ? k.outs[sr.no] : undefined;
  return !o ? '' : !o.stale && o.rrNo === rrNo && o.verText === sr.ver ? '是' : '变了';
};
const lookupVersions = (c: Calc, pull: Pull, match?: Record<string, Id | null> | null): LookupVersions => {
  const s: State = c.s, S: Say = sayer(c), { vers = [], shiftId, versionIds = [], file } = pull.args;
  const head = { ...headOf(pull), versions: vers.map(({ text }, index) => ({ id: versionIds[index] ?? null, text })) };
  const fail = (reason: string): LookupVersions => ({
    ...head,
    ok: false,
    reason,
    line: reason,
    rrs: [],
    orphans: [],
    gaps: [],
    counts: { rr: 0, sr: 0, ar: 0, srParent: 0, known: 0, fresh: 0 },
  });
  if (!file && !linked().on) return fail(barred('import.version'));
  if (!vers.length && !file) return fail(shiftId ? '该班次未选择部件版本，请选择后再查询' : '请选择部件版本');
  if (pull.result === '没连上') return fail('无法连接 DevOps，请稍后再试。看板内容不受影响');
  if (pull.result === '没有这项能力') return fail(barred('import.version') || '当前接入方式不提供按部件版本查询，可从文件引入');

  const R = rowsOf(c), hits = (rows: Map<string, Row>) => [...rows.values()].filter((row) => pull.hit.has(row.no));
  const groups = new Map<string, { name: string; demand: Demand | undefined; srs: SrRow[]; to: Id | null }>();
  const srSeen = new Map<string, SrRow>(), orphans: Orphan[] = [];
  const one = rrSame(s, pull), demandOf = rrOwner(s, pull, one), matchOf = matchers(s);
  /** 看得到的上级 RR 叫什么；看不到的是 undefined。 */
  const nameOf = (no: string | null | undefined): string | undefined => {
    const demand = demandOf(no), row = no ? pull.rr.get(no) : undefined;
    if (!no || demand === null) return undefined;
    return row ? row.name || no : demand?.name;
  };
  // 来源这次看不到的上级，看板上登记过就用看板的
  const srOf = (no: string | null | undefined): Row | undefined => {
    if (!no) return undefined;
    const known: Sr | undefined = s.srs[no];
    return pull.sr.get(no) ?? (known?.demandId ? back(s, known) : undefined);
  };
  /** 同一个 SR 只留一条；直接命中优先于补出来的。 */
  const need = (row: Row, rrNo: string, name: string, basis: Basis) => {
    let group = groups.get(rrNo);
    if (!group) {
      const demand = demandOf(rrNo) ?? undefined, chosen = match?.[rrNo];
      group = { name, demand, srs: [], to: demand?.id ?? (chosen && s.demands[chosen] ? chosen : null) };
      groups.set(rrNo, group);
    }
    let sr = srSeen.get(row.no);
    if (!sr) {
      sr = { ...srRow(c, R, row, basis, [], staysIn(s, s.srs[row.no], group.to, rrNo, one)), rrNo };
      srSeen.set(row.no, sr);
      group.srs.push(sr);
    } else if (basis === '直接命中') sr.basis = basis;
    return { sr, group };
  };
  // 查到了、但不知道归哪条需求的：SR 连同它下面的 AR，或者单独一个 AR。先记下来，不猜、不建需求
  const wait = (row: SrRow | ArRow, up: string | null | undefined): Orphan => {
    const had = orphans.find((one) => one.no === row.no);
    if (had) return had;
    // AR 的上级是 SR 号，不在需求里找
    const near = row.kind === 'SR' ? demandOf.near(up) : [];
    const reason: Lost = near.length ? '分不清' : up ? pull.why[up] ?? '没查到' : up === undefined ? '没给' : '没写';
    const text = reason === '没写' ? `${row.no}${file ? ' ' : ' 在 DevOps 中'}未填写上级` : `${row.no}：${UNSEEN[reason](up ?? '', nearText(near))}`;
    const orphan: Orphan = { ...row, manage: false, up, why: reason, text: sp(text) };
    orphans.push(orphan);
    return orphan;
  };
  for (const row of hits(pull.sr)) {
    const name = nameOf(row.up);
    if (row.up && name) need(row, row.up, name, '直接命中');
    else wait(srRow(c, R, row, '直接命中', []), row.up);
  }
  const hitAr = hits(pull.ar);
  for (const row of hitAr) {
    const up = srOf(row.up), name = nameOf(up?.up);
    if (!up) wait(arRow(c, R, row, null, false), row.up);
    else if (up.up && name) {
      const { sr, group } = need(up, up.up, name, '补出来的父项'), known: Ar | undefined = s.ars[row.no];
      const managed = known?.srNo && s.srs[known.srNo]?.demandId ? known.managed : !R.past(row);
      sr.ars.push(arRow(c, R, row, matchOf(sr.stays?.id ?? group.to), managed));
    } else {
      const orphan = wait(srRow(c, R, up, '补出来的父项', []), up.up);
      if (orphan.kind === 'SR') orphan.ars.push(arRow(c, R, row, null, false));
    }
  }

  // 从一班查：几列共用的版本，会把只给别的列用的也查出来。看得出不算这一班的，默认不勾；看不出来的照旧勾
  const train = shiftId ? s.shifts[shiftId].trainId : null;
  const trainsOf = (rrNo: string, demand: Demand | undefined, sr: SrRow): Id[] => {
    const known: Sr | undefined = s.srs[sr.no], targets = (known?.serve ?? []).map((id) => s.targets[id]);
    const done = targets.filter((target) => target && !target.withdrawn).map((target) => target.trainId);
    if (done.length) return done;
    const contents: { id: Id }[] = demand ? c.contentsOf(demand.id) : [], { mates, whole } = kin(s, pull, rrNo, demand?.rr);
    const contentId = known?.contentId || (contents.length === 1 ? contents[0].id : null);
    return serveFor(s, { versionId: sr.versionId, componentId: sr.componentId, contentId }, mates, whole).trains;
  };
  const asked = (row: SrRow) => vers.some(({ comp: component, ver: version }) => (
    (component.id && row.compId ? component.id === row.compId : component.name === row.component) && version.no === row.ver
  ));
  const rrs = [...groups].map(([no, { name, demand, srs }]): RrGroup => {
    const others = new Set<Id>();
    for (const sr of srs) {
      const known: Sr | undefined = s.srs[sr.no], trains = train ? trainsOf(no, demand, sr) : [], row = srOf(sr.no);
      sr.here = !train || !trains.length || trains.includes(train);
      if (!sr.here) {
        for (const id of trains) others.add(id);
        if (!known?.demandId) for (const ar of sr.ars) ar.manage = false;
      }
      const some = sr.ars.some((ar) => ar.manage);
      sr.manage = known?.demandId ? known.managed || some : sr.here && (some || !row || !R.past(row));
      const out = shiftId ? outOf(s.shifts[shiftId], sr, no) : '';
      sr.out = out === '是' && !sr.managed;
      if (sr.out) {
        sr.manage = false;
        for (const ar of sr.ars) ar.manage = false;
      }
      sr.outWas = out === '变了' && !sr.managed ? '此前标为不计入本班次，之后所属 RR 或版本有变更，请重新确认' : '';
      sr.mismatch = sr.basis === '补出来的父项' && !asked(sr) ? `该 SR 填写的部件版本为 ${sr.versionText}` : '';
    }
    const here = srs.some((sr) => sr.here), elsewhere = [...others].map((id) => s.trains[id].short).join('、');
    return {
      no, name,
      demand: demand ? R.owner(demand) : null,
      srs, here,
      hereText: here ? '' : S.sp(`这些部件版本由多列火车共用，该需求仅用于 ${elsewhere}，不属于 ${S.shift(shiftId, 'short')}`),
    };
  });

  const alone = orphans.filter((one) => one.kind === 'SR'), every = [...srSeen.values(), ...alone];
  const upsOf = new Set(B.list(s.ars).map((one) => one.srNo));
  for (const sr of every) sr.arNote = arNote(s, sr.no, resultOf(pull, '列AR', sr.no) === '确实没有', sr.ars, upsOf);
  const sr = every.length, ar = hitAr.length, srParent = every.filter(({ basis }) => basis !== '直接命中').length;
  const count = (known: boolean) => B.sum(rrs, (group) => B.sum(group.srs, (one) =>
    [one, ...one.ars].filter((row) => row.known === known).length
  ));
  // 按哪几个版本没查到：多半是写法和来源不一样，不能说成这一版没有
  const empty = vers.filter(({ comp: component, ver: version }) => {
    const answer = pull.said.get(keyOf('按版本查', { comp: component, ver: version }));
    return answer && !answer.items.length && answer.result !== '确实没有' && answer.result !== '没连上';
  });
  const which = empty.length > 3 ? `其中 ${empty.length} 个部件版本` : empty.map(({ text }) => `“${text}”`).join('、');
  const lost: string = empty.length ? S.sp(`按${which}未查到匹配记录，请核对 DevOps 中的部件名称和版本号`) : '';
  // 没连上的上级也写在那一行上了
  const ups = new Set(orphans.map(({ up }) => up)), gaps = miss(s, pull).filter(({ no }) => !no || !ups.has(no)).map(({ text }) => text);
  const line = () => {
    if (!(sr + ar)) {
      if (file) return '文件中没有可以引入的 SR、AR';
      return pull.result === '确实没有' ? 'DevOps 确认这些部件版本下没有 SR、AR，请核对部件和版本号' : lost || '未查到 SR、AR，实际是否存在待核实';
    }
    const counts = ([[rrs.length, 'RR'], [sr, 'SR'], [ar, 'AR']] as const)
      .filter(([n]) => n)
      .map(([n, word]) => `${n} 个 ${word}`)
      .join('、');
    return [
      `${file ? '文件中有' : pull.result === '取全了' ? '共查到' : '已取得'} ${counts}`,
      srParent ? `，其中 ${srParent} 个 SR 根据下级 AR 补充` : '',
      orphans.length ? `，${orphans.length} 条上级待核实` : '',
      file ? '' : tail(pull),
    ].join('');
  };
  return {
    ...head,
    ok: true,
    reason: '',
    rrs, orphans,
    gaps: sr + ar && lost ? [...gaps, lost] : gaps,
    lost,
    counts: {
      rr: rrs.length,
      sr,
      ar: ar || pull.result === '取全了' || pull.result === '确实没有' ? ar : null,
      srParent,
      known: count(true),
      fresh: count(false),
    },
    line: S.sp(line()),
  };
};

/* ---------- 清单取得怎么样：结论和下一步，选版本、选部件、批量登记、关联部件都照这一句 ---------- */
export interface ListSay { t: 'ok' | 'warn'; text: string; next: string }
/** 一个部件的版本清单，这次是怎么答的 */
const answerOf = (pull: Pull, { id, name }: { id?: string | null; name: string }): Answer | undefined => pull.said.get(keyOf('列版本', { comp: { id: id || null, name } }));
/** a 是来源的回答，n 是取得几个，unlinked 是问的那个部件还没有平台标识 */
const listSay = (what: '部件' | '版本', a: Pick<Answer, 'result' | 'more' | 'reason' | 'asOf'>, n: number, unlinked = false): ListSay => {
  const hand = what === '部件' ? '可先在看板中新建部件，以后再关联'
    : `可手动填写 DevOps 中的完整版本号${caps().按版本查 ? '，仍能按该版本查询单据' : ''}`;
  const bad = (text: string, next = ''): ListSay => ({ t: 'warn', text, next: `${next}${hand}` });
  if (a.result === '没有这项能力') return bad(`当前接入方式不提供${what}清单`);
  if (a.result === '没连上') return bad('暂时无法连接 DevOps', '请稍后重试；');
  if (a.result === '没权限') return bad(`当前账号无权查看${what}清单`, '请在 DevOps 中申请查看权限；');
  const old = a.asOf ? `，清单生成于 ${a.asOf}` : '';
  if (!n) {
    if (a.reason === '清单没生成') return bad(`${what}清单尚未生成`, '请联系 DevOps 接入的维护人生成清单；');
    if (a.reason === '清单更新失败') return bad(`${what}清单更新失败，本次未取得${what}${old}`, '请联系 DevOps 接入的维护人；');
    if (a.result === '确实没有') return bad(`DevOps 确认没有匹配的${what}${old}`, what === '版本' ? '请核对部件是否对应；' : '请核对部件名称；');
    return bad(`DevOps 未返回${what}，不能确定是没有还是看不到${old}`, what === '部件' ? '请核对部件名称和查看权限；'
      : unlinked ? '该部件尚未关联 DevOps，请先在“设置”的部件清单中关联；' : '请核对查看权限和部件的关联；');
  }
  const got = `${a.result === '取全了' ? '共' : '已取得'} ${n} 个${what}${old}`;
  if (a.reason === '清单更新失败') return bad(`${got}。清单上次更新失败，可能缺少新${what}`);
  if (a.reason) return bad(`${got}。清单可能不是最新的`);
  if (a.result === '取全了') return { t: 'ok', text: got, next: '' };
  return bad(`${got}，${a.result === '取到一部分' ? '清单不完整' : '是否完整待核实'}`, a.more ? '可继续获取；' : '未列出的不代表不存在；');
};
/** 查到的部件对看板上的：已经关联的、只有名称一样还没关联的、看板没有的 */
const twinOf = (s: State, x: Comp): { linked: Component | null; same: Component[] } => {
  const all = B.list(s.components);
  return {
    linked: all.find((one) => (x.id ? one.srcId === x.id : one.name === x.name && one.project === (x.project ?? ''))) ?? null,
    same: all.filter((one) => one.name === x.name && !(one.srcId && x.id))
  };
};
/** 这次查到几个不同的平台部件，都对上了看板里同一个还没关联的部件：不能默认取哪一个，先要人关联 */
const vagueComps = (s: State, pull: Pull): string[] => {
  const seen = new Map<Id, Map<string, string>>();
  for (const row of [...pull.sr.values(), ...pull.ar.values()]) {
    const mine = row.comp ? comp.find(s, compKey(row)) : null;
    if (mine && !mine.srcId && (row.compId || row.project)) B.ensure(seen, mine.id, () => new Map()).set(row.compId ?? row.project!, row.project || row.compId!);
  }
  return [...seen].filter(([, all]) => all.size > 1).map(([id, all]) => (
    `DevOps 中有 ${all.size} 个名为“${s.components[id].name}”的部件（${[...all.values()].slice(0, 3).join('、')}），看板中的该部件尚未关联，请先在“设置”的部件清单中关联`
  ));
};

/* ---------- 核实版本：平台这次怎么说，页面上怎么写 ---------- */
/** 这次核实到的，或者为什么没核实成。没问到的是 null */
export type VerSaid = { hit: Ver } | { why: VerMiss['why']; list?: { id: string | null; no: string }[] };
const verSaid = (s: State, pull: Pull, id: Id): VerSaid | null => {
  const mine = s.versions[id], aim = pull.args.vers?.[pull.args.versionIds?.indexOf(id) ?? -1];
  if (!mine || !aim) return null;
  const own = pull.said.get(keyOf('核实版本', { comp: aim.comp, ver: aim.ver })), a = own ?? pull.said.get(keyOf('列版本', { comp: aim.comp }));
  if (!a || a.result === '没有这项能力') return null;
  if (a.result === '没连上' || a.result === '没权限') return { why: a.result };
  const sure = !!own || !!a.sure, full = a.result === '取全了', all = a.items as Ver[], list = (of: Ver[]) => of.map(({ id, no }) => ({ id, no }));
  const known = mine.srcId ? all.find((one) => one.id === mine.srcId && !cutOff(mine, one)) : undefined, named = all.filter((one) => one.no === mine.no);
  // 按这个号核实的，给的几条都是候选；整份清单里只看同名的，没有再看只差写法的
  const part = s.components[mine.componentId].name, near = own ? all : named.length ? named : all.filter((one) => tailNo(part, one.no) === tailNo(part, mine.no));
  if (!known && !near.length) return { why: sure && (a.result === '确实没有' || (!own && full)) ? '不存在' : '没查到' };
  // 说不清出自版本库的，只能证明有单据写过，不拿它认身份
  if (!sure) return { why: '没依据' };
  if (known) {
    if (known.gone) return { why: '已删除' };
    if (known.no !== mine.no) return { why: '改名', list: list([known]) };
    if (!full) return { why: '不完整', list: list([known]) };
    // 核实过的照标识认；标识是从单据、清单带来的，还要只有这一个
    return mine.seen || near.length === 1 ? { hit: known } : { why: '多个', list: list(near) };
  }
  if (near.every((one) => cutOff(mine, one))) return { why: '已解除', list: list(near) };
  if (mine.srcId && named.some((one) => one.id)) return { why: '新标识', list: list(named) };
  if (near.length > 1) return { why: '多个', list: list(near) };
  const [one] = near, twin = one.id ? B.list(s.versions).find((other) => other.id !== id && other.componentId === mine.componentId && !other.into && other.srcId === one.id) : undefined;
  if (twin) return { why: '重复', list: [{ id: one.id, no: twin.no }] };
  if (one.no !== mine.no) return { why: '改名', list: list(near) };
  if (one.gone) return { why: '已删除' };
  return full ? { hit: one } : { why: '不完整', list: list(near) };
};
export interface VerSay { word: string; text: string; tone: Tone; /** 要人拿主意 */ ask: boolean; /** 还没核实成，可以再核实 */ open: boolean }
const MISS: Record<VerMiss['why'], (list: string) => string> = {
  不存在: () => '看板已登记，可用于班次和分工。DevOps 尚未创建该版本',
  没查到: () => '未查到版本计划，暂时无法确认版本是否已创建',
  没依据: () => 'DevOps 返回的清单中有这个版本号，但未说明出自版本库，平台版本尚未核实',
  不完整: (list) => `DevOps 返回了 ${list}，但结果不完整或待核实，请确认是否为该版本`,
  没权限: () => '当前账号无权查看该版本',
  没连上: () => '暂时无法连接 DevOps',
  多个: (list) => `DevOps 中有多个对应的版本：${list}，请选择`,
  改名: (list) => `DevOps 中的名称为 ${list}，请确认`,
  新标识: () => '原关联的版本未查到，DevOps 中有另一个同名版本，请重新确认',
  重复: (list) => `与看板中的 ${list} 对应 DevOps 中的同一个版本，请合并`,
  已删除: () => 'DevOps 已删除该版本，已有安排保留',
  已解除: (list) => (list ? `已人工解除关联。DevOps 中仍有 ${list}，如确认是同一版本，可重新关联` : '已解除与 DevOps 版本的关联'),
};
/** 一个版本和平台对得上没有。cited：有 SR、AR 写着它 */
const verSay = (s: State, S: Say, one: Version, cited: boolean): VerSay => {
  const say = (word: string, text: string, tone: Tone, more: Partial<VerSay> = {}): VerSay => ({ word, text: sp(text), tone, ask: false, open: false, ...more });
  if (one.into) return say('已合并', `已合并到 ${root(s, one)?.no ?? ''}`, 'idle');
  if (one.draft) return say('规划中', `未定号${one.draft.guess ? `，预计 ${one.draft.guess}` : ''}`, 'idle');
  const { seen, miss } = one, last = seen ? `${S.date(seen.on)}核实` : '';
  if (!miss) {
    if (last) return say('已匹配 DevOps', last, 'ok');
    if (!linked().on) return say('待核实', '已登记。接入 DevOps 后可核实', 'idle');
    if (barred('ver.check')) return say('待核实', '已登记。当前接入方式暂不支持核实正式版本', 'idle');
    return say('待核实', one.srcId ? '已记录 DevOps 标识，尚无核实记录' : cited ? '单据中使用了这个版本号，平台版本尚未核实' : '尚未核实', 'idle', { open: true });
  }
  const text = MISS[miss.why]((miss.list ?? []).map(({ no }) => no).join('、'));
  if (['多个', '改名', '新标识', '重复'].includes(miss.why) || (miss.list?.length && !last)) return say('待确认', text, 'warn', { ask: true, open: true });
  if (miss.why === '已删除') return say('DevOps 已删除', text, 'warn', { open: true });
  if (last && miss.why === '不存在') return say('DevOps 中未查到', `${last}。${S.date(miss.on)}再次核实时，DevOps 中没有该版本`, 'warn', { open: true });
  if (last && miss.why !== '已解除') return say('已匹配 DevOps', `${last}。${S.date(miss.on)}未能再次核实：${text}`, 'idle', { open: true });
  return say(miss.why === '不存在' ? 'DevOps 未创建' : '待核实', cited && miss.why === '没查到' ? `单据中使用了这个版本号。${text}` : text, 'idle', { open: true });
};

/** 看板上已经知道的版本，挑着查用。没有的去列版本，或者自己填。n：看板上有几条 SR、AR 写着它。 */
const knownVersions = (c: Calc) => {
  const s: State = c.s, S: Say = sayer(c), docs = [...B.list(s.srs), ...B.list(s.ars)];
  return B.list(s.versions)
    .filter(({ draft, into }) => !draft && !into)
    .map(({ id, componentId, no }) => ({
      id,
      project: s.components[componentId]?.project ?? '',
      componentId, no,
      text: S.version(id) as string,
      n: docs.filter((doc) => doc.versionId === id).length,
      known: true,
      shifts: ver.shifts(s, id).map((shift) => shift.id),
    }))
    .sort((a, b) => (a.componentId === b.componentId ? B.verDesc(a.no, b.no) : a.text < b.text ? -1 : 1));
};

export const source = {
  names, people, peopleText, at, put, newComps, caps, linked, barred, kin, why, miss, workText, refPd, verText, arNote, matcher, pickText, cand,
  lookupRR, lookupVersions,
  /** 平台上一个完整版本号的写法，插件给了才有，只作提示 */
  versionExample: (): string | undefined => now().platform?.versionExample,
  versions: knownVersions,
  back, answerOf, listSay, twinOf, vagueComps, verSaid, verSay,
};
