// 从来源取一次数：问哪几句、按什么次序问、怎么拼成一份 pull。内网插件、模拟插件、文件都走这一份。
// 这里不碰来源本身：每一步把要问的几句交出去（yield），由外面答。服务端异步地问插件（server/source/service.ts），
// 演示和测试当场答（pullNow）。所以次序只有一份，也不用为同步、异步各写一遍。
import type { RrSeen } from './types.ts';

/** 来源可能有的能力。每一项都可以没有。 */
export const ABILITIES = ['搜部件', '列版本', '看RR', '列SR', '列AR', '按编号看', '按版本查', '取上级', '取人员', '取工作量', '核实版本'] as const;
export type Ability = typeof ABILITIES[number];

/** 一次回答的结论。只有“确实没有”才能写成没有。 */
export type Result = '取全了' | '取到一部分' | '说不准全不全' | '确实没有' | '没权限' | '没连上' | '没有这项能力';
export type Why = '没权限' | '没取到' | '没查到' | '没连上';
/** 没连上的具体原因，给日志和排查用；页面上都按“没连上”说。 */
export type Fault = '超时' | '出错' | '内容不对';
/** 来源自己说的：清单为什么不能全信 */
export type Reason = '清单没生成' | '清单过期' | '清单更新失败';

export interface Who { name: string; empNo?: string }

/** 一条单据。来源没给的字段就没有这个键；给了空的才是空的。 */
export interface Row {
  kind?: 'RR' | 'SR' | 'AR';
  no: string;
  name?: string;
  /** 上级编号。null 是来源上没写；没有这个键是来源没给这个字段。 */
  up?: string | null;
  id?: string;
  project?: string;
  compId?: string | null;
  comp?: string;
  verId?: string | null;
  ver?: string;
  dev?: Who[];
  test?: Who[];
  work?: number | null;
  unit?: string;
  workKind?: string;
}
export interface Comp { id: string | null; name: string; project?: string }
/** 列出来的一个部件版本；comp 是问的那个部件。 */
export interface Ver { id: string | null; no: string; comp?: Comp; /** 平台明确说这个版本已删除 */ gone?: true }
export type Item = Row | Comp | Ver;

export interface Answer {
  result: Result;
  items: Item[];
  /** 没拿到的：编号可以空，只知道少了、不知道少哪条。 */
  missing: { no: string | null; why: Why }[];
  /** 来源说一共几条；没说就是 null，不拿实收数冒充。 */
  total: number | null;
  /** 还能接着取。next 是来源给的记号，没有就从头再问这一句。 */
  more: boolean;
  next?: string;
  fault?: Fault;
  reason?: Reason;
  /** 清单的生成时间，只显示 */
  asOf?: string;
  /** 来源说明了这份版本清单出自版本库。没说明的，只能当作候选 */
  sure?: true;
}

export interface Params {
  no?: string;
  nos?: string[];
  text?: string;
  comp?: { id: string | null; name: string };
  ver?: { id: string | null; no: string }
}
export interface Question { what: Ability; p: Params; next?: string }

export type PullKind = 'RR' | '按版本' | '刷新' | '部件' | '版本' | '核实';
export interface PullArgs {
  no?: string;
  /** 按 RR 查：人填的写法。和 no 不一样时先照它问，平台没有才问 no */
  typed?: string;
  demandId?: string | null;
  text?: string;
  comps?: Comp[];
  shiftId?: string | null;
  versionIds?: string[];
  refs?: { componentId?: string | null; compText?: string; no?: string }[];
  vers?: { comp: { id: string | null; name: string }; ver: { id: string | null; no: string }; text: string }[];
  scope?: string;
  id?: string | null;
  key?: string;
  rrs?: string[];
  /** 刷新：照 rrs 里的号没查到时，再换成哪种写法问 */
  again?: Record<string, string>;
  /** 看板上登记过的单据：RR 号 → 它下面的 SR、AR。列不出来也按编号看一遍。 */
  known?: Record<string, string[]>;
  /** 不靠上下级和版本、直接按编号看的：看板上还没归到需求的，或者文件里写着的。 */
  loose?: string[];
  /** 从文件来的写文件名；skipped 是文件里用不了的行，read 是读到几条。 */
  file?: string;
  skipped?: string[];
  read?: Record<'RR' | 'SR' | 'AR', number>;
}
export interface Pull {
  id: string;
  kind: PullKind;
  args: PullArgs;
  /** 谁、哪天取的。at 是看板的时间，只用来显示。 */
  by: string;
  on: string;
  at?: string;
  /** 接着哪一份取的。 */
  from: string | null;
  rr: Map<string, Row>;
  sr: Map<string, Row>;
  ar: Map<string, Row>;
  /** 按版本直接查到的。 */
  hit: Set<string>;
  /** 一条 RR 下全部的 SR，只用来看共用的版本给哪几列，不算进取全没有。 */
  kin: Map<string, { whole: boolean; rows: Row[] }>;
  /** 问过的每一句和回答。看单据的回答里只留编号，内容在 rr、sr、ar 里。 */
  said: Map<string, Answer>;
  /** 问了没拿到的编号和原因。 */
  why: Record<string, Why>;
  /** 分不清是不是同一条 RR 时，顺便问的看板上那个号：问到的，或者怎么没问到。不算进这次的结论 */
  aside?: Record<string, Row | Why>;
  result: Result;
  more: boolean;
  /** 搜到的部件，或者列出的版本。 */
  items: Item[];
  /** 只在网页里有：当时接的是哪个来源；不是今天查的写一句提醒。 */
  side?: string;
  stale?: string;
}

type Steps<T = void> = Generator<Question[], T, Answer[]>;
/** 看板上的 RR 号 → 来源给过它什么；人填的、来源没给过的是 null。key 是现在接的来源 */
export interface Board { key?: string; rrs: ReadonlyMap<string, RrSeen | null> }
export interface PullMeta { id: string; by: string; on: string; at?: string; able: readonly Ability[]; board?: Board }

const uniq = <T>(list: readonly T[]): T[] => [...new Set(list)];
/** RR 号去掉写法上的差别：不看大小写、全角半角、空格，和字母、数字之间的横线。两段数字之间的横线要看，AB1-11 和 AB11-1 是两个号 */
export const rrKey = (no: string): string => no.normalize('NFKC').replace(/\s/g, '').toUpperCase()
  .replace(/(?<=\p{L})[_\-–—]+(?=\d)|(?<=\d)[_\-–—]+(?=\p{L})/gu, '');
/** 写得规整的，可能就是平台上的另一条：照原样问过没有，才换写法问。小写、空格、全角的是随手写的 */
export const neat = (no: string) => no === no.normalize('NFKC').toUpperCase().replace(/\s/g, '');
/** 来源给的一条 RR 怎么记。from 没有的是文件 */
export const rrMark = ({ id, project }: Row, from: string | null | undefined): RrSeen => ({
  ...(id ? { id } : {}), ...(project ? { project } : {}), ...(from === null ? { file: true } : from ? { from } : {})
});
/** 两边的标识都有、又是一个来源给的（或者有一边是文件），才比得出是不是同一条；比不出的是 undefined */
export const rrMatch = (a: RrSeen | null | undefined, b: RrSeen | null | undefined): boolean | undefined => (
  a?.id && b?.id && (a.file || b.file || a.from === b.from)
    ? a.id === b.id && !(a.project && b.project && a.project !== b.project)
    : undefined
);
const nosOf = (answer: Answer) => answer.items.map((row) => (row as Row).no);
const KIND: Partial<Record<Ability, Row['kind']>> = { 看RR: 'RR', 列SR: 'SR', 列AR: 'AR' };
const isRow = (what: Ability) => what !== '搜部件' && what !== '列版本' && what !== '核实版本';
/** 一条的身份：单据按编号，部件和版本按平台标识，没有标识的按名字。同名、不同标识的是两个，不能合成一条 */
export const itemKey = (item: Item): string => {
  const { no, id, kind, name, project } = item as Row & Comp;
  return kind || (no !== undefined && !('id' in item)) ? no : id ? `#${id}` : no ?? `${name}|${project ?? ''}`;
};
export const keyOf = (what: Ability, p: Params) => what + JSON.stringify(p);
export const blank = (result: Result, more = false, fault?: Fault): Answer => ({
  result,
  items: [],
  missing: [],
  total: null,
  more,
  ...(fault ? { fault } : {})
});

/** 几份回答合成一个结论：全一样就是它；有断的、缺的就是一部分；有说不准的就是说不准。 */
export function worst(results: Result[]): Result {
  const has = (...list: Result[]) => results.some((result) => list.includes(result));
  if (!results.length) return '没有这项能力';
  if (results.every((result) => result === results[0])) return results[0];
  return has('没连上', '取到一部分', '没权限') ? '取到一部分' : has('说不准全不全', '没有这项能力') ? '说不准全不全' : '取全了';
}

/** 同一句话分几页、分几批答的，合成一份。had 是先取到的。whole：合起来就是整张单子，条数够不够总数才能比；从半路接着取的，和上次的合起来以前不比 */
export function join(had: Answer, now: Answer, whole = true): Answer {
  const items = [...new Map([...had.items, ...now.items].map((item) => [itemKey(item), item])).values()];
  const got = new Set(items.map((item) => (item as Row).no)), total = now.total ?? had.total;
  const missing = [...had.missing, ...now.missing].filter(
    (gap, index, list) => gap.no === null || (!got.has(gap.no) && list.findIndex((other) => other.no === gap.no) === index)
  );
  // 后面几页说“确实没有”，是没有更多了
  let result = !had.items.length ? now.result : now.result === '确实没有' ? '取全了' : ['没连上', '没权限'].includes(now.result) ? '取到一部分' : now.result;
  if (result === '取全了' && (missing.length || (whole && total !== null && items.length < total))) result = '取到一部分';
  return {
    result, items, missing, total,
    more: now.more,
    ...(now.next ?? (now.fault ? had.next : undefined) ? { next: now.next ?? had.next } : {}),
    ...(now.fault ? { fault: now.fault } : {}),
    ...(now.reason ?? had.reason ? { reason: now.reason ?? had.reason } : {}),
    ...(now.asOf ?? had.asOf ? { asOf: now.asOf ?? had.asOf } : {}),
    ...(now.sure && (had.sure || !had.items.length) ? { sure: true as const } : {})
  };
}

/* ---------- 一步一步问 ---------- */
type Work = { q: Pull; can: (what: Ability) => boolean; old?: Pull; seen: Set<string>; board?: Board };

const put = (q: Pull, row: Row) => {
  const box = row.kind === 'RR' ? q.rr : row.kind === 'SR' ? q.sr : q.ar;
  delete q.why[row.no];
  box.set(row.no, { ...box.get(row.no), ...row });
};

/** 来源没说哪条没给的：它明说只给了一部分才算“没取到”，断了算“没连上”，别的只能说没查到 */
const lostBy = ({ result }: Answer): Why => (
  result === '没连上' || result === '没权限' ? result : result === '取到一部分' ? '没取到' : '没查到'
);
/** 问几句，记下回答。这一次已经问过的不再问；上次答到一半的接着问。 */
function* ask({ q, old, seen }: Work, list: [Ability, Params][]): Steps<Answer[]> {
  const keys = list.map(([what, p]) => keyOf(what, p)),
    todo = uniq(keys).filter((key) => !q.said.has(key)).map(
      (key) => ({ key, what: list[keys.indexOf(key)][0], p: list[keys.indexOf(key)][1], had: old?.said.get(key) })
    );
  const got = todo.length ? yield todo.map(({ what, p, had }) => (had?.next ? { what, p, next: had.next } : { what, p })) : [];
  todo.forEach(({ key, what, p, had }, index) => {
    const answer = had?.items.length || had?.next ? join(had, got[index]) : got[index];
    if (what === '按编号看') p.nos!.forEach((no) => seen.add(no));
    for (const given of isRow(what) ? got[index].items as Row[] : []) {
      const row = given.kind || !KIND[what] ? given : { kind: KIND[what], ...given };
      if (['看RR', '按编号看', '按版本查'].includes(what)) put(q, row);
      // 列下级时顺带给了内容的，就不用再按编号看一遍；没写上级的，列在谁下面就是谁的
      else if (row.name !== undefined && row.comp !== undefined) put(q, { ...row, up: row.up === undefined ? p.no : row.up });
    }
    q.said.set(key, isRow(what) ? { ...answer, items: answer.items.map((row) => ({ no: (row as Row).no })) } : answer);
    const have = (no: string) => q.rr.has(no) || q.sr.has(no) || q.ar.has(no);
    for (const gap of answer.missing) if (gap.no && !have(gap.no)) q.why[gap.no] = gap.why;
    for (const no of p.nos ?? (what === '看RR' ? [p.no!] : []))
      if (!have(no) && !answer.missing.some((gap) => gap.no === no)) q.why[no] = lostBy(answer);
  });
  return keys.map((key) => q.said.get(key)!);
}

/** 按编号看：手上已经有的、已经知道拿不到的不再问。 */
function* see(w: Work, nos: (string | null | undefined)[]): Steps {
  const { q } = w, list = uniq(nos).filter((no): no is string => !!no && !q.sr.has(no) && !q.ar.has(no) && !q.why[no]);
  if (list.length) yield* ask(w, [['按编号看', { nos: list }]]);
}

const FILL: [Ability, (row: Row) => boolean][] = [
  ['取上级', (row) => row.up === undefined],
  ['取人员', (row) => row.kind === 'AR' && row.dev === undefined && row.test === undefined],
  ['取工作量', (row) => row.work === undefined],
];
/** 查到了、但字段没给齐的，补一遍。来源在单据上直接带了的，就不问。 */
function* fill(w: Work): Steps {
  const { q, can, seen } = w, rows = () => [...q.sr.values(), ...q.ar.values()];
  const thin = rows().filter((row) => !seen.has(row.no) && [row.name, row.up, row.comp].includes(undefined)).map((row) => row.no);
  if (thin.length && can('按编号看')) yield* ask(w, [['按编号看', { nos: thin }]]);
  const list = FILL.map(([what, lack]) => ({
    what,
    nos: can(what) ? rows().filter(lack).map((row) => row.no).filter((no) => !q.said.has(`${what}|${no}`)) : []
  })).filter(({ nos }) => nos.length);
  if (!list.length) return;
  const got = yield list.map(({ what, nos }) => ({ what, p: { nos } }));
  got.forEach((answer, index) => {
    // 补的是参考信息：没补到不影响单据本身取全没有，只有上级例外，它决定归到哪条需求
    if (list[index].what === '取上级')
      q.said.set(keyOf('取上级', { nos: list[index].nos }), { ...answer, items: answer.items.map((row) => ({ no: (row as Row).no })) });
    for (const row of answer.items as Row[])
      for (const box of [q.sr, q.ar]) {
        const was = box.get(row.no);
        if (was) box.set(row.no, { ...was, ...row, kind: was.kind });
      }
  });
}

/** 一条 RR 下全部的 SR：手上没有的另外看一眼，不记进这次的结论。 */
function* kin({ q, can }: Work, lists: Map<string, Answer>): Steps {
  const far = uniq([...lists.values()].flatMap(nosOf)).filter((no) => !q.sr.has(no));
  const rows = far.length && can('按编号看') ? (yield [{ what: '按编号看', p: { nos: far } }])[0].items as Row[] : [];
  for (const [no, list] of lists) {
    const nos = nosOf(list), got = nos.map((n) => q.sr.get(n) ?? rows.find((row) => row.no === n)).filter((row): row is Row => !!row);
    q.kin.set(no, { whole: list.result === '取全了' && got.length === nos.length, rows: got });
  }
}

/** 从 RR 往下：看 RR，列它的 SR，再列 AR，最后按编号看。看不到 RR 自己的照样列一次它的下级：两样权限常常是分开的。 */
function* down(w: Work, rrs: string[], known: Record<string, string[]> = {}): Steps {
  const { q } = w;
  yield* see(w, rrs.flatMap((no) => known[no] ?? []));
  const tops = yield* ask(w, rrs.map((no) => ['看RR', { no }])), live = rrs.filter((_, index) => tops[index].result !== '没连上');
  const lists = yield* ask(w, live.map((no) => ['列SR', { no }]));
  const srs = uniq(live.flatMap((no, index) => [...nosOf(lists[index]), ...(known[no] ?? []).filter((n) => q.sr.get(n)?.up === no)]));
  const ars = yield* ask(w, srs.map((no) => ['列AR', { no }]));
  yield* see(w, [...srs, ...ars.flatMap(nosOf)]);
  // 单据上没给上级的，列在谁下面就是谁的
  const under = (box: Map<string, Row>, ups: string[], answers: Answer[]) => ups.forEach((up, index) => nosOf(answers[index]).forEach(
    (no) => {
      const row = box.get(no);
      if (row && row.up === undefined) box.set(no, { ...row, up });
    }
  ));
  under(q.sr, live, lists);
  under(q.ar, srs, ars);
  yield* fill(w);
  yield* kin(w, new Map(live.map((no, index) => [no, lists[index]])));
}

/** 从部件版本往上：按版本查，补看没拿到的上级 SR，再看 RR。 */
function* upward(w: Work, vers: NonNullable<PullArgs['vers']>): Steps {
  const { q, can } = w;
  for (const answer of yield* ask(w, vers.map(({ comp, ver }) => ['按版本查', { comp, ver }]))) for (const no of nosOf(answer)) q.hit.add(no);
  yield* fill(w);
  yield* see(w, [...q.ar.values()].filter((row) => q.hit.has(row.no)).map((row) => row.up));
  yield* fill(w);
  yield* tops(w);
  const more = uniq([...q.sr.values()].map((row) => row.up)).filter((no): no is string => !!no && !q.kin.has(no));
  if (!more.length || !can('列SR')) return;
  const lists = yield more.map((no) => ({ what: '列SR' as const, p: { no } }));
  yield* kin(w, new Map(more.map((no, index) => [no, lists[index]])));
}
function* tops(w: Work): Steps {
  const ups = uniq([...w.q.sr.values()].map((row) => row.up)).filter((no): no is string => !!no && !w.q.rr.has(no));
  yield* ask(w, ups.map((no) => ['看RR', { no }]));
}

const upsOf = (q: Pull) => [...q.sr.values()].map((row) => row.up);
/** 当这几个号没问过 */
const forget = (q: Pull, no: string) => {
  delete q.why[no];
  for (const what of ['看RR', '列SR'] as const) q.said.delete(keyOf(what, { no }));
};
/** 来源给的号和看板上的只差写法、靠标识又分不清的：拿看板上的号再问一次，看是不是真有两条。人填的号，写得规整的也问 */
function* aside({ q, can, board }: Work): Steps {
  if (!board || q.args.file || !can('看RR')) return;
  const byKey = new Map<string, string[]>();
  for (const [no, seen] of board.rrs) if (seen || neat(no)) byKey.set(rrKey(no), [...byKey.get(rrKey(no)) ?? [], no]);
  const came = uniq([...upsOf(q), ...q.rr.keys()]).filter((no): no is string => !!no && !board.rrs.has(no));
  const nos = uniq(came.flatMap((no) => (byKey.get(rrKey(no)) ?? []).filter((mine) => {
    const row = q.rr.get(no);
    return !q.said.has(keyOf('看RR', { no: mine })) && !q.aside?.[mine]
      && (!row || rrMatch(board.rrs.get(mine), rrMark(row, board.key)) === undefined);
  })));
  if (!nos.length) return;
  const got = yield nos.map((no) => ({ what: '看RR' as const, p: { no } }));
  q.aside = {
    ...q.aside,
    ...Object.fromEntries(nos.map((no, index) => [no, (got[index].items as Row[]).find((row) => row.no === no) ?? lostBy(got[index])]))
  };
}

const STEPS: Record<PullKind, (w: Work, args: PullArgs) => Steps> = {
  * RR(w, { no, typed, known }) {
    const { q } = w;
    if (typed) {
      yield* ask(w, [['看RR', { no: typed }]]);
      // 平台真有、说无权看，或者没连上还不知道的，就是它；别的按平台的写法再问
      if (q.rr.has(typed) || ['没权限', '没连上'].includes(q.why[typed] ?? '')) q.args = { ...q.args, no: typed };
      else forget(q, typed);
    }
    yield* down(w, [q.args.no ?? no!], known);
  },
  * 按版本(w, { rrs, vers, loose, file }) {
    if (loose?.length) yield* see(w, loose);    // 文件里写着的一条都不能漏，没写上级、没写版本的也要看到
    if (rrs?.length) yield* down(w, rrs);
    yield* upward(w, vers ?? []);
    if (file) for (const no of [...w.q.sr.keys(), ...w.q.ar.keys()]) w.q.hit.add(no);   // 文件里写着的都算直接给的
  },
  // 登记过的按编号看，再列下级找新增；一班的再按它的部件版本查一遍
  * 刷新(w, { rrs = [], again: turn = {}, known = {}, loose, vers, file }) {
    const { q, can, board } = w;
    yield* down(w, rrs, known);
    // 看板登记的写法没查到，这次带回来的单据上却是另一种写法：照来源的再列一次，不然新增的取不到，还说成没查到。
    // 那种写法已经是别的需求的号，或者还有单据写着原来的，就不是换了写法。原来的号下级没列全的，也不能算
    const ups = new Set(upsOf(q)), came = new Map([...ups, ...q.rr.keys()].map((no) => [rrKey(no ?? ''), no]));
    const real = new Map(file ? [] : rrs.filter((no) => q.why[no] === '没查到' && !ups.has(no)
      && !['没连上', '取到一部分'].includes(q.said.get(keyOf('列SR', { no }))?.result ?? '')).flatMap((no): [string, string][] => {
      const other = came.get(rrKey(no)) ?? turn[no];
      return other && !rrs.includes(other) && !board?.rrs.has(other) ? [[no, other]] : [];
    }));
    yield* ask(w, [...real.values()].map((no) => ['看RR', { no }]));
    // 标识对不上的是另一条，换了写法也没有的就是没有：原来的号照旧算没查到
    for (const [no, other] of real) {
      const row = q.rr.get(other), none = !ups.has(other) && can('看RR') && q.why[other] === '没查到';
      if (row ? rrMatch(board?.rrs.get(no), rrMark(row, board?.key)) !== false : !none) continue;
      real.delete(no);
      if (none) forget(q, other);
    }
    if (real.size) {
      const again = Object.fromEntries([...real].map(([no, other]) => [other, known[no] ?? []]));
      yield* down(w, Object.keys(again), again);
      for (const no of real.keys()) {
        forget(q, no);
        if (can('看RR')) q.aside = { ...q.aside, [no]: '没查到' };
      }
      q.args = { ...q.args, rrs: uniq(rrs.map((no) => real.get(no) ?? no)), known: { ...known, ...again } };
    }
    if (loose?.length) {
      yield* see(w, loose);
      yield* fill(w);
    }
    if (vers?.length) yield* upward(w, vers);
    else yield* tops(w);
  },
  * 部件(w, { text }) {
    if (text) yield* ask(w, [['搜部件', { text }]]);
  },
  // 专门的核实最准；没有这项能力的，列一次这个部件的版本清单，清单出自版本库的也作数
  * 核实(w, { vers = [] }) {
    if (w.can('核实版本')) yield* ask(w, vers.map(({ comp, ver }) => ['核实版本', { comp, ver }]));
    else if (w.can('列版本')) yield* ask(w, vers.map(({ comp }) => ['列版本', { comp }]));
  },
  * 版本(w, { comps }) { yield* ask(w, (comps ?? []).map(({ id, name }) => ['列版本', { comp: { id, name } }])); },
};

/** 取一次。old 是上次没取完的那一份：已经答全的不再问，只补没拿到的。 */
export function* pullSteps(kind: PullKind, args: PullArgs, { able, board, ...meta }: PullMeta, old?: Pull): Steps<Pull> {
  const q: Pull = {
    ...meta,
    kind, args,
    from: old?.id ?? null,
    rr: new Map(old?.rr),
    sr: new Map(old?.sr),
    ar: new Map(old?.ar),
    hit: new Set(old?.hit),
    kin: new Map(),
    said: new Map(old ? [...old.said].filter(([, answer]) => !answer.more) : []),
    why: Object.fromEntries(old ? Object.entries(old.why).filter(([, why]) => why === '没权限') : []),
    result: '没有这项能力',
    more: false,
    items: [],
  };
  const w: Work = { q, can: (what) => able.includes(what), old, seen: new Set(), board };
  yield* STEPS[kind](w, args);
  yield* aside(w);
  const all = [...q.said.values()];
  q.result = worst(all.map((answer) => answer.result));
  q.more = all.some((answer) => answer.more);
  if (kind === '部件') q.items = all.flatMap((answer) => answer.items);
  if (kind === '版本')
    q.items = (args.comps ?? []).flatMap(
      (comp) => (q.said.get(keyOf('列版本', { comp: { id: comp.id, name: comp.name } }))?.items ?? []).map((ver) => ({ ...ver as Ver, comp }))
    );
  return q;
}

/** 当场就能答的来源（演示、测试）。 */
export function pullNow(steps: Steps<Pull>, answer: (question: Question) => Answer): Pull {
  let step = steps.next();
  while (!step.done) step = steps.next(step.value.map(answer));
  return step.value;
}

/* ---------- 服务端和网页之间传的样子 ---------- */
export interface PullWire extends Omit<Pull, 'rr' | 'sr' | 'ar' | 'hit' | 'kin' | 'said'> {
  rr: Row[];
  sr: Row[];
  ar: Row[];
  hit: string[];
  kin: [string, { whole: boolean; rows: Row[] }][];
  said: [string, Answer][]
}
export const packPull = (q: Pull): PullWire => ({
  ...q,
  rr: [...q.rr.values()],
  sr: [...q.sr.values()],
  ar: [...q.ar.values()],
  hit: [...q.hit],
  kin: [...q.kin],
  said: [...q.said]
});
export const unpackPull = (w: PullWire): Pull => {
  const map = (rows: Row[]) => new Map(rows.map((row) => [row.no, row]));
  return { ...w, rr: map(w.rr), sr: map(w.sr), ar: map(w.ar), hit: new Set(w.hit), kin: new Map(w.kin), said: new Map(w.said) };
};
