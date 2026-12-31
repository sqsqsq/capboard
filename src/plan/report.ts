// 人力投入汇报：把一段日子每天的人力记录累成可以逐项核对的几张表。冻结、出数、网页换着看、导出都用这里，口径只有一份。
// 先逐人逐日算，再汇总：请假、超出上限都是某一天的事，按月直接相减会算错。单位一直是“百分比 × 天”，写出来时再换成人天。
import * as B from './base.ts';
import type { BusyItem, Calc } from './calc.ts';
import { headcountOn, homesOn, joinsOf, onJob, sharesOn } from './crew.ts';
import { handed } from './hand.ts';
import { sayer, say, sp } from './say.ts';
import { cover, type Hand } from './share.ts';
import type { Day, FrozenDay, FrozenItem, FrozenRow, Id, State } from './types.ts';

/* ---------- 一天的记录 ---------- */

/** 这一天每个人、每个组排了多少。请假只记“请假”，原因不进来。`c` 要按 `s` 算出来 */
export function dayOf(c: Calc, s: State, date: Day): FrozenDay {
  const counted = (id: Id) => s.groups[id]?.mode === '人数';
  // 开了工的任务才是真的投入；排着没开工的、机动人力、空位只是安排；当天请假的，占着的也没有做。
  // 借调只是分给哪个组多少，真做了什么看那边的任务，算进来就重复了
  const real = ({ kind, taskId, otherId }: BusyItem, away = false): 0 | 1 | 2 => {
    if (away || kind === '借调') return 0;
    if (!taskId) return otherId && s.others[otherId]?.kind === '预留' ? 0 : 1;
    const t = s.tasks[taskId];
    if (!t?.startedOn || t.startedOn > date) return 0;
    // 照剩余早该做完了、没人点完成的，人还占着，做没做要等组长核实
    return t.state === '进行中' && t.phase !== '配合测试' && !(t.leftFrom && t.leftFrom > date) && c.leftNow(t, date) <= 0 ? 2 : 1;
  };
  return {
    v: 2,
    full: 1,
    people: Object.fromEntries(Object.entries(s.people).map(([id, person]): [Id, FrozenRow] => {
      const { used, cap, leave, items } = c.pday(id, date);
      const share = Object.fromEntries([...sharesOn(person, date)].filter(([, n]) => n > 0));
      // 长期算在按人数的组里的那一份：组里手填的人数已经包括他，汇总时不能再加
      const home: Record<Id, number> = {};
      if (onJob(person, date)) for (const j of joinsOf(person)) if (j.ratio && counted(j.groupId) && (!j.from || j.from <= date) && (!j.to || date <= j.to)) home[j.groupId] = (home[j.groupId] || 0) + j.ratio;
      return [id, {
        used, cap, leave: leave ? '请假' : '',
        items: items.map((i): FrozenItem => [i.key, i.ratio, i.groupId ?? null, real(i, !!leave)]),
        ...Object.keys(share).length ? { share } : {},
        ...Object.keys(home).length ? { home } : {}
      }];
    })),
    groups: Object.fromEntries(Object.keys(s.groups).map((id) => {
      const { used, cap, items } = c.gday(id, date), free = counted(id);
      // 点了名的在各人那里，这里只记没点名的。按人数的组不点名，全记在这里
      const rest = items.flatMap((i): FrozenItem[] => {
        const n = free ? i.ratio : i.gap ?? 0;
        return n ? [[i.key, n, id, free || i.otherId ? real(i) : 0]] : [];
      });
      return [id, { used, cap, ...rest.length ? { items: rest } : {}, ...free ? { own: c.cal.isWork(date) ? headcountOn(s.groups[id], date) * 100 : 0 } : {} }];
    }))
  };
}
/** 停着的时候到日子的转交，那天起就算接收组的 */
export const thatDay = (s: State, date: Day): State => handed({ ...s, today: date }, date);

/* ---------- 一项工作算什么 ---------- */

export const TYPES = ['研发', '测试', '返修', '专项及临时事务', '看板外支援'] as const;
/** 认不出来的：早期记录里的工作现在已经没有了 */
export type WorkType = typeof TYPES[number] | '无可核实明细';
export interface Work {
  type: WorkType;
  /** 按项目看时归到哪里：需求、看板外的工作、班次 */
  of: { kind: 'demand' | 'other' | 'shift'; id: Id } | null;
}
const isLoan = (s: State, key: string) => key.includes('>') || !!s.loans?.[key];
/** 机动人力：占着余量，但没有做 */
const isHold = (s: State, key: string) => s.others[key]?.kind === '预留';
/** 借调只是人力分给哪个组，机动人力是留着的：都不是做了的工作 */
export const notWork = (s: State, key: string) => isLoan(s, key) || isHold(s, key);
export function workOf(s: State, key: string): Work {
  const t = s.tasks[key];
  if (t) {
    return {
      type: s.demands[t.demandId]?.kind !== '需求' ? '专项及临时事务' : t.fixOf ? '返修' : t.phase === '测试' ? '测试' : '研发',
      of: { kind: 'demand', id: t.demandId }
    };
  }
  if (s.others[key]) return { type: '看板外支援', of: { kind: 'other', id: key } };
  const [shiftId, what] = key.split(':');
  return s.shifts[shiftId] && what ? { type: what === '全量测试' ? '测试' : '返修', of: { kind: 'shift', id: shiftId } } : { type: '无可核实明细', of: null };
}

/* ---------- 一段日子 ---------- */

/** 做了的、到日子没开工的、今天起排着的、待核实的（剩余早已用完却没点完成，早期记录里说不清开没开工） */
export type FactKind = 'done' | 'plan' | 'next' | 'odd';
/** 依据：按已开工的安排记录、组长核实过、更正过、只有组级总量 */
export type Basis = 'auto' | 'told' | 'fixed' | 'group';
/** 连着几个工作日、每天一样多的一笔。personId 是 null 的没有落到人，或者看的人只能看汇总 */
export type Fact = [groupId: Id | null, personId: Id | null, key: string, kind: FactKind, basis: Basis, ratio: number, from: Day, to: Day, days: number];
/** 某个月、某个组、某个人：产能、对外支援占用、排完还剩、缺多少、超出上限的投入、请假当天还记着的投入、产能里预计借入（借出是负的）的、留作机动的、是不是今天起的预计（1 是） */
export type CapRow = [month: string, groupId: Id | null, personId: Id | null, cap: number, out: number, free: number, lack: number, over: number, clash: number, due: number, hold: number, ahead: 0 | 1];
export interface Heads { any: number; end: number; work: number; hand: number }
/** 几个工作日：今天以前的、其中有人力记录的、今天起的 */
export interface Cover { past: number; kept: number; ahead: number }
export interface Report {
  from: Day; to: Day;
  /** 照哪天算的：这天起是预计 */
  today: Day;
  /** 已记录投入截至哪天；今天的算安排 */
  until: Day | null;
  facts: Fact[];
  caps: CapRow[];
  /** 在职人数：all、g:组、m:月 */
  heads: Record<string, Heads>;
  /** 有没有记录：all、每个月 */
  cover: { all: Cover; months: Record<string, Cover> };
  /** 这段日子里没有人力记录的工作日 */
  missing: number;
  /** 最早有记录的一天 */
  first: Day | null;
}
export interface ReportOf {
  s: State;
  /** 每个工作日一份，从早到晚。今天起的是排出来的 */
  days: readonly { date: Day; day: FrozenDay | undefined }[];
  today: Day;
  from: Day; to: Day;
  /** 只看这几个组；没给就是整个部门 */
  groups?: readonly Id[] | null;
  /** 哪些人的明细能看 */
  sees: (personId: Id) => boolean;
  /** 组长哪天核实过剩余、确认过完成：那天以前的投入算核实过 */
  told: ReadonlyMap<Id, Day>;
  first: Day | null;
}

const add = (m: Map<string, number>, k: string, n: number) => { if (n) m.set(k, (m.get(k) || 0) + n); };
const byKey = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]) => (a < b ? -1 : 1);
/** 先从自己那一组的份额里出，不够的用别组剩下的。只管记在哪个组，合计和先后没有关系 */
function pour(left: Map<string, number>, need: ReadonlyMap<string, number>, took: (g: string, n: number) => void): void {
  const rest = new Map(need);
  for (const own of [true, false]) for (const [g, n] of rest) for (const h of own ? [g] : [...left.keys()].sort()) {
    const x = Math.min(rest.get(g)!, left.get(h) || 0);
    if (n <= 0 || x <= 0) continue;
    left.set(h, left.get(h)! - x);
    took(h, x);
    rest.set(g, rest.get(g)! - x);
  }
}
/** 超出的算在哪个组头上：超出约定最多的先算 */
function blame(used: ReadonlyMap<string, number>, own: ReadonlyMap<string, number>, more: number, put: (g: string, n: number) => void): void {
  let rest = more;
  for (const [g, n] of [...used].sort(([a, x], [b, y]) => (y - (own.get(b) || 0)) - (x - (own.get(a) || 0)) || (a < b ? -1 : 1))) {
    const x = Math.min(n, rest);
    if (x <= 0) return;
    put(g, x);
    rest -= x;
  }
}
/** 按人数的组整个当成一个人 */
const poolId = (g: Id) => `#${g}`;
const CAP = { cap: 3, out: 4, free: 5, lack: 6, over: 7, clash: 8, due: 9, hold: 10 } as const;

export function report({ s, days, today, from, to, groups, sees, told, first }: ReportOf): Report {
  const only = groups ? new Set(groups) : null, inside = (g: string) => !only || only.has(g), last = days.findLast(({ day }) => day)?.date;
  const caps = new Map<string, CapRow>(), facts: Fact[] = [], open = new Map<string, { fact: Fact; at: number }>();
  const heads = new Map<string, { any: Set<Id>; end: Set<Id>; work: Set<Id>; hand: number }>();
  let ahead: 0 | 1 = 0;
  const put = (month: string, g: string, p: Id | null, what: keyof typeof CAP, n: number) => {
    if (!n || !inside(g)) return;
    const who = p && sees(p) ? p : null, k = `${month}|${g}|${who ?? ''}|${ahead}`;
    B.ensure(caps, k, (): CapRow => [month, g || null, who, 0, 0, 0, 0, 0, 0, 0, 0, ahead])[CAP[what]] += n;
  };
  const count = (key: string) => B.ensure(heads, key, () => ({ any: new Set<Id>(), end: new Set<Id>(), work: new Set<Id>(), hand: 0 }));
  const lastOf = new Map<string, Day>(), whole: Cover = { past: 0, kept: 0, ahead: 0 }, months: Record<string, Cover> = {};
  for (const { date, day } of days) {
    if (day) lastOf.set(date.slice(0, 7), date);
    for (const n of [whole, months[date.slice(0, 7)] ??= { past: 0, kept: 0, ahead: 0 }]) {
      if (date >= today) n.ahead++;
      else {
        n.past++;
        if (day) n.kept++;
      }
    }
  }

  days.forEach(({ date, day }, at) => {
    if (!day) return;
    ahead = date < today ? 0 : 1;
    const month = date.slice(0, 7), past = !ahead, pools = new Map<string, number>(), hands: Hand[] = [], tail = date === last, ends = lastOf.get(month) === date;
    const headOf = (id: Id, gs: readonly string[], works: boolean) => {
      for (const [key, end] of [['all', tail], [`m:${month}`, ends], ...gs.filter(inside).map((g) => [`g:${g}`, tail])] as [string, boolean][]) {
        const h = count(key);
        h.any.add(id);
        if (end) h.end.add(id);
        if (works) h.work.add(id);
      }
    };
    /** 记一笔，回答算不算投入 */
    const fact = (g: string, p: Id | null, [key, ratio, , real]: FrozenItem, fixed: boolean): boolean => {
      if (notWork(s, key)) return false;
      const sure = (told.get(key) ?? '') >= date, kind: FactKind = !past ? 'next' : real === undefined || real === 2 && !sure ? 'odd' : real ? 'done' : 'plan';
      const basis: Basis = fixed ? 'fixed' : !p ? 'group' : kind === 'done' && sure ? 'told' : 'auto';
      if (!inside(g)) return kind === 'done';
      const k = [g, p, key, kind, basis].join('|'), was = open.get(k);
      if (was && was.at === at - 1 && was.fact[5] === ratio && was.fact[7].slice(0, 7) === month) {
        was.fact[7] = date;
        was.fact[8]++;
        was.at = at;
      } else {
        const one: Fact = [g || null, p, key, kind, basis, ratio, date, date, 1];
        facts.push(one);
        open.set(k, { fact: one, at });
      }
      return kind === 'done';
    };
    const counted = (g: string) => day.groups[g]?.own !== undefined;
    const outside = (key: string) => !!s.others[key] && !notWork(s, key);

    for (const [id, row] of Object.entries(day.people)) {
      const { cap, leave, share = {}, home = {} } = row, person = s.people[id];
      // 名下的工作记在按人数的组里的，那边已经算过
      const items = row.items.filter(([, , g]) => !g || !counted(g));
      const slots = new Map<string, number>();
      if (cap) {
        let rest = cap;
        for (const [g, n] of Object.entries(share).sort(byKey)) {
          const x = Math.min(n, rest);
          rest -= x;
          add(slots, g, x);
        }
        add(slots, '', rest);
        for (const [g, n] of Object.entries(home)) add(slots, g, -Math.min(n, cap));
      }
      const own = Object.keys(share), at0 = own.length || cap || leave || !person ? own : homesOn(person, date);
      // 更正成那时不在职的，名单上在职也不算
      if (cap || leave || row.used || (person && onJob(person, date) && !(row.was && !row.share))) {
        const gs = B.uniq([...at0, ...Object.keys(home)]);
        if (!only || gs.some(inside)) headOf(id, gs, cap > 0 || !!leave);
      }
      const left = new Map<string, number>(), used = new Map<string, number>(), out = new Map<string, number>(), did = new Map<string, number>();
      for (const [g, n] of slots) {
        put(month, g, id, 'cap', n);
        if (counted(g)) add(pools, g, n);
        else left.set(g, n);
      }
      const fixed = new Set(row.was ? items.filter((i) => !row.was!.items.some((o) => o[0] === i[0] && o[1] === i[1] && o[2] === i[2] && o[3] === i[3])).map(([key]) => key) : []);
      for (const i of items) {
        const [key, ratio, at] = i, g = at ?? '';
        if (fact(g, id, i, fixed.has(key))) add(did, g, ratio);
        if (isLoan(s, key)) continue;
        add(used, g, ratio);
        if (isHold(s, key)) put(month, g, id, 'hold', ratio);
        if (outside(key)) add(out, g, ratio);
      }
      const base = B.sum([...left.values()]), all = B.sum([...used.values()]), free = Math.max(0, base - all);
      pour(new Map(left), out, (g, n) => put(month, g, id, 'out', n));
      blame(used, left, all - base, (g, n) => put(month, g, id, 'lack', n));
      // 只看超出当天上限的那部分；请假当天还记着的另列，等人核实
      blame(did, left, B.sum([...did.values()]) - cap, (g, n) => put(month, g, id, leave ? 'clash' : 'over', n));
      if (free) hands.push({ id, free, at: new Map([...left].filter(([g]) => g).map(([g, n]): [string, number] => [g, Math.max(0, Math.min(n - (used.get(g) || 0), free))])) });
    }
    /* 组里没点名的，和按人数的组：几个组共用的人只有一份时间，和团队页一样放在一起核对，不看先后 */
    const want = new Map<string, number>(), out = new Map<string, number>(), loans: { key: string; from: string; to: string; n: number }[] = [];
    for (const [id, row] of Object.entries(day.groups).sort(byKey)) {
      if (row.own !== undefined) {
        put(month, id, null, 'cap', row.own);
        add(pools, id, row.own);
        if (inside(id)) for (const [key, end] of [['all', tail], [`m:${month}`, ends], [`g:${id}`, tail]] as [string, boolean][]) if (end) count(key).hand += row.own;
      }
      const n = Math.max(0, pools.get(id) || 0);
      if (n) hands.push({ id: poolId(id), free: n, at: new Map([[id, n]]) });
      let did = 0;
      for (const i of row.items ?? []) {
        const [key, ratio] = i, to = s.loans?.[key]?.groupId;
        if (fact(id, null, i, false)) did += ratio;
        // 答应借出、还没点名的：今天起按预计转给借入组，部门总量不变；过了的那天就是没兑现
        if (to) {
          if (!past) loans.push({ key, from: id, to, n: ratio });
        } else {
          add(want, id, ratio);
          if (isHold(s, key)) put(month, id, null, 'hold', ratio);
          if (outside(key)) add(out, id, ratio);
        }
      }
      if (row.own !== undefined) put(month, id, null, 'over', Math.max(0, did - n));
    }
    hands.sort((a, b) => (a.id < b.id ? -1 : 1));
    /** 借来的先抵借入组的缺口，借出的占着借出组的人 */
    const needs = (got: typeof loans, gone = got) => {
      const m = new Map(want);
      for (const { to, n } of got) m.set(to, Math.max(0, (m.get(to) || 0) - n));
      for (const { from, n } of gone) add(m, from, n);
      return m;
    };
    if (loans.length && cover(hands, needs(loans)).lack) {
      // 借出组自己也不够的，那部分兑现不了，不能当成借入组的人力
      loans.sort((a, b) => (a.key < b.key ? -1 : 1));
      const sure: typeof loans = [];
      for (const l of loans) {
        const short = cover(hands, needs([...sure, l])).lack - cover(hands, needs([...sure, l], sure)).lack;
        sure.push({ ...l, n: Math.max(0, l.n - short) });
      }
      loans.splice(0, loans.length, ...sure);
    }
    const need = needs(loans), took = new Map<string, number>(), gave = new Map<Id, Map<string, number>>();
    if (need.size) cover(hands, need, (id, g, n) => {
      add(took, g, n);
      add(B.ensure(gave, id, () => new Map<string, number>()), g, n);
    });
    for (const { id, free, at } of hands) {
      const pool = id.startsWith('#'), who = pool ? null : id, to = gave.get(id);
      let rest = free;
      for (const [g, n] of to ?? []) {
        put(month, g, who, 'free', n);
        rest -= n;
      }
      for (const [g, n] of [...at].sort(byKey)) {
        const x = Math.min(rest, n - (to?.get(g) || 0));
        if (x <= 0) continue;
        put(month, g, who, 'free', x);
        rest -= x;
      }
      put(month, '', who, 'free', rest);
    }
    const lent = new Map<string, number>();
    for (const { from, to, n } of loans) {
      add(lent, to, n);
      for (const [g, x] of [[from, -n], [to, n]] as const) {
        put(month, g, null, 'cap', x);
        put(month, g, null, 'due', x);
      }
    }
    for (const g of new Set([...need.keys(), ...want.keys(), ...lent.keys()])) {
      const got = took.get(g) || 0, mine = want.get(g) || 0, due = lent.get(g) || 0, lack = Math.max(0, (need.get(g) || 0) - got);
      put(month, g, null, 'free', Math.max(0, due - mine) - got);
      put(month, g, null, 'lack', lack);
      put(month, g, null, 'out', Math.min(out.get(g) || 0, Math.max(0, mine - lack)));
    }
  });
  const until = days.findLast(({ date, day }) => day && date < today)?.date ?? null;
  return {
    from, to, today, until, first, missing: whole.past - whole.kept, cover: { all: whole, months },
    facts: hide(facts, sees),
    caps: [...caps.values()].map((r) => r.map((x) => (typeof x === 'number' ? Math.round(x * 100) / 100 : x)) as CapRow),
    heads: Object.fromEntries([...heads].map(([k, { any, end, work, hand }]) => [k, { any: any.size, end: end.size, work: work.size, hand: hand / 100 }]))
  };
}
/** 看不到明细的人，只留到组：同一组、同一件事、同一段日子的合成一笔 */
function hide(facts: readonly Fact[], sees: (id: Id) => boolean): Fact[] {
  const out: Fact[] = [], same = new Map<string, Fact>();
  for (const f of facts) {
    if (!f[1] || sees(f[1])) {
      out.push(f);
      continue;
    }
    const k = [f[0], f[2], f[3], f[4], f[6], f[7]].join('|'), had = same.get(k);
    if (had) had[5] += f[5];
    else {
      const one: Fact = [f[0], null, f[2], f[3], f[4], f[5], f[6], f[7], f[8]];
      same.set(k, one);
      out.push(one);
    }
  }
  return out;
}

/* ---------- 换着看 ---------- */

export const amount = (f: Fact): number => f[5] * f[8];
/** 百分比 × 天 → 人天，一位小数 */
export const pdOf = (n: number): number => Math.round(n / 10) / 10;

export interface Sums {
  cap: number; out: number; free: number; lack: number; over: number; clash: number; due: number; hold: number;
  /** 已记录投入，和按类型分开的 */
  done: number; by: Record<WorkType, number>;
  /** 可供部门使用里，今天以前的 */
  gone: number;
  /** 到日子没开工的、今天起排着的、说不清的、只有组级总量的（在已记录里） */
  plan: number; next: number; odd: number; group: number; fixed: number; told: number;
}
const zero = (): Sums => ({
  cap: 0, out: 0, free: 0, lack: 0, over: 0, clash: 0, due: 0, hold: 0, gone: 0, done: 0, plan: 0, next: 0, odd: 0, group: 0, fixed: 0, told: 0,
  by: { 研发: 0, 测试: 0, 返修: 0, 专项及临时事务: 0, 看板外支援: 0, 无可核实明细: 0 }
});
const putFact = (x: Sums, s: State, f: Fact) => {
  const n = amount(f), kind = f[3];
  x[kind] += n;
  if (kind !== 'done') return;
  x.by[workOf(s, f[2]).type] += n;
  if (f[4] !== 'auto') x[f[4]] += n;
};
const putCap = (x: Sums, r: CapRow) => {
  for (const k of ['cap', 'out', 'free', 'lack', 'over', 'clash', 'due', 'hold'] as const) x[k] += r[CAP[k]];
  if (!r[11]) x.gone += r[CAP.cap] - r[CAP.out];
};
export const sums = (s: State, r: Pick<Report, 'facts' | 'caps'>): Sums => {
  const x = zero();
  r.facts.forEach((f) => putFact(x, s, f));
  r.caps.forEach((c) => putCap(x, c));
  return x;
};

/** 今天以前的一天都没有记录：过去是什么样说不出来，不能当成 0 */
export const noPast = (n: Cover): boolean => n.past > 0 && !n.kept;
/** 整段都是这样，也没有今天起的：一个数都说不出来 */
export const noFacts = (n: Cover): boolean => noPast(n) && !n.ahead;
/** 一个数，没有记录可依的是 null，写“无记录” */
export const valueOf = ({ past, of }: { past?: true; of: (x: Sums) => number }, x: Sums, n: Cover): number | null => (noFacts(n) || past && noPast(n) ? null : pdOf(of(x)));
export const NONE = '无记录';
/** 数据到哪天为止、哪天起是预计。网页写“3 月 4 日”，导出写整个日期 */
export function spanState({ from, today, until, cover: { all: { past, kept, ahead } } }: Pick<Report, 'from' | 'today' | 'until' | 'cover'>, date: (d: Day) => string = (d) => d): string {
  if (!past) return !ahead ? '期间没有工作日' : from > today ? '期间尚未开始，均为预计' : sp(`${date(today)} 起为预计`);
  if (!kept) return ahead ? sp(`${date(today)} 以前无人力记录，当日起为预计`) : '当期无可核实的人力记录';
  return sp(`数据截至 ${date(until!)}${ahead ? `，${date(today)} 起为预计` : ''}`);
}

export const DIMS = ['按组', '按项目', '按人员', '按工作类型', '按月'] as const;
export type Dim = typeof DIMS[number];
/** 一笔算在这一种看法的哪一行。空串是没落到组、没落到人的 */
export const rowOf = (s: State, dim: Dim, f: Fact): string => {
  if (dim === '按组') return f[0] ?? '';
  if (dim === '按人员') return f[1] ?? '';
  if (dim === '按月') return f[6].slice(0, 7);
  const { type, of } = workOf(s, f[2]);
  return dim === '按工作类型' ? type : of ? `${of.kind}/${of.id}` : '';
};
/** 同一批投入换一种归法。哪种看法加起来都是同一个总数 */
export function pivot(s: State, r: Pick<Report, 'facts' | 'caps'>, dim: Dim): { id: string; sum: Sums }[] {
  const rows = new Map<string, Sums>();
  for (const f of r.facts) putFact(B.ensure(rows, rowOf(s, dim, f), zero), s, f);
  const at = { 按组: 1, 按人员: 2, 按月: 0 }[dim as string];
  if (at !== undefined) for (const c of r.caps) putCap(B.ensure(rows, c[at] as string ?? '', zero), c);
  return [...rows].map(([id, sum]) => ({ id, sum }));
}
/** 要列出来的几行，每行带着自己那几天有没有记录。按月时每个月都在：没有记录的也要写明，不能悄悄少一行 */
export function linesOf(s: State, r: Pick<Report, 'facts' | 'caps' | 'cover'>, dim: Dim): { id: string; sum: Sums; cover: Cover }[] {
  const rows = pivot(s, r, dim);
  if (dim !== '按月') return rows.map((x) => ({ ...x, cover: r.cover.all })).sort((a, b) => b.sum.done - a.sum.done || b.sum.next - a.sum.next);
  return Object.entries(r.cover.months).sort(byKey).map(([id, cover]) => ({ id, cover, sum: rows.find((x) => x.id === id)?.sum ?? zero() }));
}

/* ---------- 写成文字：网页和导出用同一套叫法 ---------- */

export const KINDS: Record<FactKind, string> = { done: '已记录', plan: '计划未执行', next: '预计', odd: '待核实' };
export const BASES: Record<Basis, string> = { auto: '按安排记录', told: '组长已核实', fixed: '已更正', group: '仅有组级总量' };
/** 没发生的只是安排，不写成记录 */
export const basisOf = (f: Fact): string => (f[4] === 'auto' && f[3] !== 'done' ? '按当前安排' : BASES[f[4]]);
/** 一种看法里能列的数。caps：和产能有关的，按项目、按工作类型看时没有。past：只有今天以前的记录里才有 */
export const MEASURES: { key: string; label: string; caps?: true; past?: true; of: (x: Sums) => number }[] = [
  { key: 'done', label: '已记录投入', past: true, of: (x) => x.done },
  { key: 'cap', label: '总产能', caps: true, of: (x) => x.cap },
  { key: 'out', label: '对外支援占用', caps: true, of: (x) => x.out },
  { key: 'mine', label: '可供部门使用', caps: true, of: (x) => x.cap - x.out },
  { key: 'free', label: '余量', caps: true, of: (x) => x.free },
  { key: 'lack', label: '缺口', caps: true, of: (x) => x.lack },
  { key: 'hold', label: '机动人力', caps: true, of: (x) => x.hold },
  { key: 'next', label: '预计投入', of: (x) => x.next },
  { key: 'plan', label: '计划未执行', past: true, of: (x) => x.plan },
  { key: 'odd', label: '待核实', past: true, of: (x) => x.odd },
  { key: 'group', label: '仅有组级总量', past: true, of: (x) => x.group },
  { key: 'over', label: '超出上限', caps: true, past: true, of: (x) => x.over },
  { key: 'clash', label: '请假当天仍有投入', caps: true, past: true, of: (x) => x.clash }
];
/** 统计口径，一条一句 */
export const RULES: readonly [string, string][] = [
  ['已记录投入', '当天已开工的工作，按安排的投入比例逐日记录。组长更新剩余工作量或确认完成后，视为已核实。这不是打卡工时'],
  ['总产能', '在职人员每个工作日的投入上限合计，请假当天不计。按人数管理的组按填写的人数计算'],
  ['对外支援占用', '登记为工作占用的看板外工作。借给其他组不算对外支援，只改变人力归属'],
  ['可供部门使用', '总产能减去对外支援占用'],
  ['余量和缺口', '按每人每天分别计算后合计，两者不互相抵消。机动人力已从余量中扣除'],
  ['预计投入', '今天起已安排的工作。已约定、尚未落实到人的借调，按预计计入借入组；到期仍未落实的不计'],
  ['计划未执行', '到了日期仍未开工、未落实到人，或请假当天的安排，不计入已记录投入'],
  ['待核实', '剩余工作量已用完但未确认完成，或早期记录未注明是否开工。核实前不计入已记录投入'],
  ['仅有组级总量', '按人数管理的组只记录组内合计，不落实到人'],
  ['没有记录的工作日', '看板启用以前，或缺少每日记录的工作日。写“无记录”，不按 0 计，也不计入人数和各项合计'],
  ['工作类型', '返修单独统计；专项和临时事务不计入研发、测试；看板外支援包括全部工作占用']
];
export interface Words { row: (dim: Dim, id: string) => string; work: (key: string) => string; who: (f: Fact) => string }
/** c 要按 s 算出来 */
export function wordsOf(c: Calc): Words {
  const { s } = c, S = sayer(c);
  const of = (kind: string, id: Id): string => (kind === 'demand' ? sp(s.demands[id].name) : kind === 'other' ? sp(s.others[id].name) : sp(`${S.shift(id)} 全量测试和修复`));
  return {
    row: (dim, id) => {
      if (dim === '按月') return `${+id.slice(0, 4)} 年 ${+id.slice(5)} 月`;
      if (dim === '按工作类型') return id;
      if (!id) return dim === '按组' ? '未计入任何组' : dim === '按人员' ? '未落实到人' : '无可核实明细';
      if (dim === '按组') return S.group(id);
      if (dim === '按人员') return S.person(id);
      const at = id.indexOf('/');
      return of(id.slice(0, at), id.slice(at + 1));
    },
    work: (key) => {
      if (s.tasks[key]) return S.taskFull(key);
      if (s.others[key]) return of('other', key);
      const [shiftId, what] = key.split(':');
      return s.shifts[shiftId] ? sp(`${S.shift(shiftId)} ${what}`) : '无可核实明细';
    },
    who: (f) => (f[1] ? S.person(f[1]) : f[4] === 'group' ? '未落实到人' : '')
  };
}
/** 这段日子叫什么 */
export const spanName = (from: Day, to: Day): string => `${from.slice(0, 4)} 年 ${say.date(from)}至 ${from.slice(0, 4) === to.slice(0, 4) ? '' : `${to.slice(0, 4)} 年 `}${say.date(to)}`;
