// 谁在哪个组、分给这个组多少、谁替这个组办事。名单、计算、授权、通知、历史、导入导出都问这里，不各自去看 groupId。
// 只看人和组自己的记录，不看任务。日子都含头尾两天。
import * as B from './base.ts';
import type { Day, Group, Id, Join, Loan, Person, State, Task, Temp } from './types.ts';

/** 一段日子：没写头的是空串，没写尾的是 END，直接按字比大小 */
export type Span = readonly [from: Day, to: Day];
export const END = '9999-12-31';
// B.max、B.min 把空串当没有，这里空串是“最早”
const later = (a: Day, b: Day): Day => (a > b ? a : b), sooner = (a: Day, b: Day): Day => (a < b ? a : b);
const covers = (x: { from?: Day | null; to?: Day | null }, d: Day): boolean => (!x.from || x.from <= d) && (!x.to || d <= x.to);

/** 长期在哪些组，过去、以后的都在内。没分过段的，照所属组读成一段，投入就是本人上限 */
export const joinsOf = (p: Person): readonly Join[] => p.joins ?? (p.groupId ? [{ groupId: p.groupId, ratio: p.max }] : []);
/** 在职的日子。以前停用的没记哪天，都不算 */
const jobSpan = (p: Person): Span | null => {
  const to = sooner(p.leaveOn || END, p.active ? END : p.offOn ? B.addDays(p.offOn, -1) : '');
  return to < (p.joinOn || '') ? null : [p.joinOn || '', to];
};
export const onJob = (p: Person | null | undefined, d: Day): p is Person => {
  const x = p && jobSpan(p);
  return !!x && x[0] <= d && d <= x[1];
};
/** 哪几段日子能替这个组干活：在职，而且长期在组或者临时支援 */
export const linksIn = (p: Person | null | undefined, gid: Id): Span[] => {
  const job = p && jobSpan(p);
  return !job ? [] : [...joinsOf(p), ...(p.temps || [])].flatMap(x => {
    const span: Span = [later(job[0], x.from || ''), sooner(job[1], x.to || END)];
    return x.groupId === gid && span[0] <= span[1] ? [span] : [];
  });
};
export const within = (spans: readonly Span[], d: Day): boolean => spans.some(([a, b]) => a <= d && d <= b);
/** 这天和这个组有关系：长期在组，或临时支援 */
export const linkedOn = (p: Person | null | undefined, gid: Id | null | undefined, d: Day): boolean => !!gid && within(linksIn(p, gid), d);

/** 组内交接以后这条谁做：别的人不动；没定接替的先空一个位子 */
export const relaySeat = (t: Pick<Task, 'groupId' | 'people' | 'count' | 'ratio' | 'ratios' | 'ownerId'>, who: Id, to?: Id): { groupId: Id | null; people: Id[]; count: number; ratio: number; ratios?: Record<Id, number>; ownerId: Id | null } => {
  const people = B.uniq(t.people.flatMap(i => (i === who ? to ?? [] : i))), { [who]: own, ...rest } = t.ratios ?? {}, ratios = { ...rest, ...to && own !== undefined ? { [to]: own } : {} };
  return {
    groupId: t.groupId, people, count: Math.max(t.count || 0, t.people.length), ratio: t.ratio, ...Object.keys(ratios).length ? { ratios } : {},
    ownerId: t.ownerId && t.ownerId !== who ? t.ownerId : to ?? people[0] ?? null
  };
};

/** 这天长期在哪几个组 */
export const homesOn = (p: Person | null | undefined, d: Day): Id[] => (
  p && onJob(p, d) ? B.uniq(joinsOf(p).filter(j => covers(j, d)).map(j => j.groupId)) : []
);
/** 这天在哪几个组，连临时支援的 */
export const groupsOn = (p: Person | null | undefined, d: Day): Id[] => (
  p && onJob(p, d) ? B.uniq([...homesOn(p, d), ...(p.temps || []).filter(t => covers(t, d)).map(t => t.groupId)]) : []
);
/** 以后还会在的、现在在的几个组 */
export const groupsFrom = (p: Person, d: Day): Id[] => B.uniq(
  [...joinsOf(p), ...(p.temps || [])].filter(x => !x.to || x.to >= d).map(x => x.groupId)
);
/** 一段临时支援这天从哪个组调不出来、差多少 */
export interface Gap { t: Temp; groupId: Id; ratio: number }
/**
 * 这天实际分给各组多少，加上临时调整。要从别的组调出、那个组当天没有这么多的，只算调得出的，差的写在 gaps：
 * 份额不会是负数，也不会改从第三个组多扣。先算凑得齐的；都凑不齐时先算最上游的那段。
 */
const splitOn = (p: Person, d: Day): { shares: Map<Id, number>; gaps: Gap[] } => {
  const homes = new Map<Id, number>(), put = (m: Map<Id, number>, g: Id, n: number) => m.set(g, (m.get(g) || 0) + n);
  for (const j of joinsOf(p)) if (covers(j, d)) put(homes, j.groupId, j.ratio);
  const m = new Map(homes), on = (p.temps || []).filter(t => covers(t, d));
  for (const t of on) {
    for (const o of t.outs) put(m, o.groupId, -o.ratio);
    put(m, t.groupId, t.ratio);
  }
  if ([...m.values()].every(n => n >= 0)) return { shares: m, gaps: [] };
  const out = homes, gaps: Gap[] = [], less = (o: { groupId: Id; ratio: number }) => Math.max(0, o.ratio - (out.get(o.groupId) || 0));
  for (let rest = on; rest.length;) {
    const t = rest.find(k => !k.outs.some(less)) ?? rest.find(k => !k.outs.some(o => less(o) && rest.some(r => r !== k && r.groupId === o.groupId))) ?? rest[0];
    let got = t.ratio;
    for (const o of t.outs) {
      const n = less(o);
      if (n) gaps.push({ t, groupId: o.groupId, ratio: n });
      put(out, o.groupId, n - o.ratio);
      got -= n;
    }
    put(out, t.groupId, got);
    rest = rest.filter(k => k !== t);
  }
  return { shares: out, gaps };
};
export const sharesOn = (p: Person, d: Day): Map<Id, number> => splitOn(p, d).shares;
/** 这段临时支援这天实际给了多少：不在职的、来源没有了的不算。不看请假 */
export const giveOn = (p: Person, t: Temp, d: Day): number => (
  !covers(t, d) || !onJob(p, d) ? 0 : t.ratio - B.sum(splitOn(p, d).gaps, g => (g.t.id === t.id ? g.ratio : 0))
);
/** 一直只在一个组、没分过段的：分给这个组的就是他的全部 */
export const plain = (p: Person): boolean => !p.joins && !p.temps?.length;
/** 这天只长期在一个组的，是哪个组；不在组里、同时在几个组的是 null */
export const onlyGroup = (p: Person, d: Day): Id | null => {
  if (!p.joins) return p.groupId;
  const l = B.uniq(p.joins.filter(j => covers(j, d)).map(j => j.groupId));
  return l.length === 1 ? l[0] : null;
};
/** 分段变了以后收拾一下：过不去的段去掉，能写回一个 groupId 的就写回去 */
export const settle = (p: Person, today: Day): void => {
  const l = (p.joins || []).filter(j => !j.from || !j.to || j.from <= j.to).map(j => ({
    groupId: j.groupId, ...j.from ? { from: j.from } : {}, ...j.to ? { to: j.to } : {}, ratio: j.ratio
  })).sort((a, b) => ((a.from || '') < (b.from || '') ? -1 : (a.from || '') > (b.from || '') ? 1 : 0));
  if (p.temps && !p.temps.length) delete p.temps;
  if (!p.joins) return;
  if (!l.length || (l.length === 1 && !l[0].from && !l[0].to && l[0].ratio === p.max)) {
    p.groupId = l[0]?.groupId ?? null;
    delete p.joins;
    return;
  }
  p.joins = l;
  p.groupId = onlyGroup(p, today);
};
/** 从这天起不在这个组了。以前的留着；以后才开始的整段去掉 */
export const quit = (p: Person, gid: Id, from: Day, today: Day): void => {
  p.joins = joinsOf(p).flatMap(j => (
    j.groupId !== gid || (j.to && j.to < from) ? j : j.from && j.from >= from ? [] : { ...j, to: B.addDays(from, -1) }
  ));
  settle(p, today);
};
/** 从这天起在这个组，投入多少。以前没进过组的、没说哪天的不写起始日 */
export const enter = (p: Person, gid: Id, ratio: number, from: Day | null, today: Day): void => {
  const had = joinsOf(p), first = !had.length && !from;
  p.joins = [...had, { groupId: gid, ...first ? {} : { from: from || today }, ratio }];
  delete p.apart;
  settle(p, today);
};

/** 从 from 到 to，各组的投入变一次切一段 */
export const stretches = (p: Person, from: Day, to: Day = END): Span[] => {
  const all = [...joinsOf(p), ...(p.temps || [])];
  const cuts = B.uniq([from, ...all.flatMap(x => [x.from || '', x.to ? B.addDays(x.to, 1) : ''])]).filter(d => d >= from && d <= to).sort();
  return cuts.map((d, i) => [d, cuts[i + 1] ? B.addDays(cuts[i + 1], -1) : to]);
};
/** 逐日核对各组的投入：分出去的合计不能超过上限。返回有问题的几段，从 from 起看 */
export interface Clash { from: Day; to: Day; /** 合计超过上限多少 */ over: number; total: number }
export const clashes = (p: Person, from: Day): Clash[] => stretches(p, from).flatMap(([d, to]) => {
  const total = B.sum([...sharesOn(p, d).values()], n => n), over = Math.max(0, total - p.max);
  return over ? [{ from: d, to, over, total }] : [];
});
/** 一段临时支援哪几天给不到登记的那么多，每天差多少 */
export interface Lack { t: Temp; from: Day; to: Day; ratio: number }
/** 从 from 看到 to，会变的那几天各算一次，一样的连成一段；是 0 的不写 */
const runs = (l: readonly Person[], from: Day, to: Day, f: (d: Day) => number): { from: Day; to: Day; ratio: number }[] => {
  const cuts = B.uniq([from, ...l.flatMap(p => [
    ...stretches(p, from, to).map(([d]) => d), ...(j => (j ? [j[0], j[1] < END ? B.addDays(j[1], 1) : ''] : []))(jobSpan(p))
  ])]).filter(d => d >= from && d <= to).sort();
  const out: { from: Day; to: Day; ratio: number }[] = [];
  cuts.forEach((d, i) => {
    const ratio = f(d), end = cuts[i + 1] ? B.addDays(cuts[i + 1], -1) : to, last = out.at(-1);
    if (last && last.ratio === ratio) last.to = end;
    else out.push({ from: d, to: end, ratio });
  });
  return out.filter(k => k.ratio > 0);
};
/** 在职、但来源没有了的几段 */
export const lacks = (p: Person, from: Day): Lack[] => (p.temps || []).filter(t => t.to >= from).flatMap(
  t => runs([p], later(from, t.from), t.to, d => (onJob(p, d) ? t.ratio - giveOn(p, t, d) : 0)).map(k => ({ t, ...k }))
);
/** 改了以后，原来答应的支援少兑现了哪几段。自己缩短、结束的那段不算，只看别的。moved：那时他离开了原来的组或不在职了 */
export const shorted = (was: Person, next: Person, from: Day): (Lack & { moved: boolean })[] => (was.temps || []).flatMap(w => {
  const t = next.temps?.find(k => k.id === w.id), a = t && later(from, later(w.from, t.from)), z = t && sooner(w.to, t.to);
  return !t || a! > z! ? [] : runs([was, next], a!, z!, d => giveOn(was, w, d) - giveOn(next, t, d)).map(k => ({
    t, ...k, moved: homesOn(was, k.from).some(g => !homesOn(next, k.from).includes(g))
  }));
});
/** 从这天起，还没分给哪个组的有多少：几段里最少的那一段 */
export const spare = (p: Person, from: Day, to: Day = END): number => (
  Math.max(0, p.max - Math.max(0, ...stretches(p, from, to).map(([d]) => B.sum([...sharesOn(p, d).values()], n => Math.max(0, n)))))
);
/** 任命、新加进组时默认填多少：一半，不超过还没分出去的 */
export const HALF = 50;
export const suggestShare = (p: Person, from: Day, most = HALF): number => Math.min(most, spare(p, from));

/** 这天长期在组里的人，投入 0% 的也算 */
export const membersOn = (s: State, gid: Id, d: Day): Person[] => B.list(s.people).filter(p => homesOn(p, d).includes(gid));
/** 按人数管理的组改人数：从今天起按新的，以前的还照以前的。later 是以后哪天起变成几个人，不写就照原来约好的 */
export const manned = (
  old: Group | null | undefined, mode: Group['mode'], count: number, later: readonly { from: Day; count: number }[] | null | undefined, today: Day
): Pick<Group, 'headcount' | 'heads'> => {
  if (mode !== '人数') return { headcount: 0 };
  const was = old?.mode === '人数' ? old : null, had = was?.heads ?? [];
  const now = was && headcountOn(was, today) !== count ? [...had.filter(h => h.from < today), { from: today, count }] : had.filter(h => h.from <= today);
  const heads = [...now, ...(later ? [...later].sort(B.by('from')) : had.filter(h => h.from > today))];
  return { headcount: was ? was.headcount : count, ...heads.length ? { heads } : {} };
};
/** 这天有几个人：分时段的看当天那一段 */
export const headcountOn = (g: Group, d: Day): number => g.heads?.findLast(h => h.from <= d)?.count ?? g.headcount;

/* ---------- 组间借调 ---------- */
/** 这条借调这天答应了几个人、每人多少 */
export const loanOn = (l: Loan, d: Day): { count: number; ratio: number } => (
  d < l.from || d > l.to ? { count: 0, ratio: 0 } : l.steps?.findLast(k => k.from <= d) ?? l
);
/** 点了名的临时调整，各属于哪条借调 */
export const namedFor = (s: State, loanId: Id): { p: Person; t: Temp }[] => (
  B.list(s.people).flatMap(p => (p.temps || []).filter(t => t.loanId === loanId).map(t => ({ p, t })))
);
/** 这天还没点名的有多少（1 人 = 100）。点过名又离开了原来的组、不在职了的，回到待落实。超过了答应的不算负数 */
export const unnamedOn = (l: Loan, named: readonly { p: Person; t: Temp }[], d: Day): number => {
  const { count, ratio } = loanOn(l, d);
  return Math.max(0, count * ratio - B.sum(named, k => giveOn(k.p, k.t, d)));
};

/* ---------- 临时调整投入 ---------- */
/** 一段日子里要多给多少、从哪几个组出。short：凑不够的 */
export interface Move { from: Day; to: Day; ratio: number; outs: { groupId: Id; ratio: number }[]; short: number }
/** 从哪几个组调出：先后就是调的次序，写了多少的最多调这么多 */
export interface Take { groupId: Id; ratio?: number | null }
/**
 * 临时多给一个组多少。aim 是调到多少，add 是再多给多少。长期安排、已有的临时调整变一次就切一段，每段各算各的，
 * 所以“目标 60%”跨过长期变化日，前后两段多给的不一样，合起来都是 60%。
 * 先用没分出去的，再从 take 里依次调出；even 按几个组原有的比例分摊。lend：先从 take 调，不够再用没分出去的。
 */
export const moves = (p: Person, gid: Id, want: { aim: number } | { add: number }, [from, to]: Span, take: readonly Take[], { even = false, lend = false } = {}): Move[] => (
  stretches(p, from, to).map(([a, b]) => {
    const m = sharesOn(p, a), has = (g: Id) => Math.max(0, m.get(g) || 0);
    const ratio = 'aim' in want ? Math.max(0, want.aim - has(gid)) : want.add;
    const idle = Math.max(0, p.max - B.sum([...m.values()], n => Math.max(0, n)));
    let rest = lend ? ratio : ratio - Math.min(ratio, idle);
    const outs: Move['outs'] = [], from1 = take.filter(k => k.groupId !== gid).map(k => ({ groupId: k.groupId, most: Math.min(has(k.groupId), k.ratio ?? 100) }));
    if (even) {
      // 按原有比例摊，零头归最后一个
      const all = B.sum(from1, k => k.most), need = Math.min(rest, all);
      let left = need;
      from1.forEach((k, i) => {
        const n = i === from1.length - 1 ? left : Math.min(left, k.most, Math.round(need * k.most / (all || 1)));
        if (n > 0) outs.push({ groupId: k.groupId, ratio: n });
        left -= n;
      });
      rest -= need;
    } else
      for (const k of from1) {
        const n = Math.min(rest, k.most);
        if (n > 0) outs.push({ groupId: k.groupId, ratio: n });
        rest -= n;
      }
    if (lend) rest -= Math.min(rest, idle);
    return { from: a, to: b, ratio, outs, short: rest };
  })
);
/** 把算好的几段写成临时调整。前后一样的并成一段，不用多给的那段不写 */
export const temper = (l: readonly Move[], gid: Id, more: Omit<Temp, 'id' | 'from' | 'to' | 'groupId' | 'ratio' | 'outs' | 'setId'>, newId: () => Id): Temp[] => {
  const out: Temp[] = [], alike = (a: Temp, m: Move) => a.ratio === m.ratio && JSON.stringify(a.outs) === JSON.stringify(m.outs) && B.addDays(a.to, 1) === m.from;
  for (const m of l) {
    const was = out.at(-1);
    if (m.ratio <= 0) continue;
    if (was && alike(was, m)) was.to = m.to;
    else out.push({ id: newId(), from: m.from, to: m.to, groupId: gid, ratio: m.ratio, outs: m.outs, ...more, ...out.length ? { setId: out[0].id } : {} });
  }
  return out;
};
/** 同一次登记的几段 */
export const setOf = (p: Person, tempId: Id): Temp[] => (l => l.filter(t => (t.setId || t.id) === (k => k?.setId || k?.id)(l.find(x => x.id === tempId))))(p.temps || []);
/** 这几段到 last 为止：过了 last 才开始的去掉 */
export const stop = (p: Person, ids: readonly Id[], last: Day): void => {
  p.temps = (p.temps || []).flatMap(t => (!ids.includes(t.id) || t.to <= last ? [t] : t.from > last ? [] : [{ ...t, to: last }]));
  if (!p.temps.length) delete p.temps;
};

/* ---------- 组长 ---------- */
export const headIds = (g: Group | null | undefined): Id[] => (g ? B.uniq([...(g.leadId ? [g.leadId] : []), ...(g.deputyIds || [])]) : []);
/** 定下来不再改的数据（calc 算过的），组长名单各组只找一次：每条任务、每个按钮都要问 */
const heads = new WeakMap<State, Map<Id, Id[]>>();
export const fixed = (s: State): void => void heads.set(s, new Map());
/** 正副组长里现在算数的：在职；进过这个组又离开的不算。以前就没进组的老组长还算，升级清单里会列出来 */
export const headsOf = (s: State, gid: Id | null | undefined, d: Day = s.today): Id[] => {
  const had = d === s.today && gid ? heads.get(s) : undefined;
  return had ? B.ensure(had, gid!, () => headsOn(s, gid, d)).slice() : headsOn(s, gid, d);
};
const headsOn = (s: State, gid: Id | null | undefined, d: Day): Id[] => {
  const g = B.pick(s.groups, gid);
  return headIds(g).filter(id => {
    const p = B.pick(s.people, id);
    return onJob(p, d) && (g!.headTo?.[id] ?? END) >= d && (homesOn(p, d).includes(g!.id) || !joinsOf(p).some(j => j.groupId === g!.id));
  });
};
/** 从 d 起连着在这个组到哪天；没有期限的是 null */
const stayTo = (p: Person, gid: Id, d: Day): Day | null => {
  const all = joinsOf(p).filter(j => j.groupId === gid), l = all.filter(j => !j.to || j.to >= d).sort((a, b) => ((a.from || '') < (b.from || '') ? -1 : 1));
  if (all.length && !l.length) return null;
  let end = l.length ? l[0].to ?? END : END;
  for (const j of l.slice(1)) if (end < END && (j.from || '') <= B.addDays(end, 1)) end = later(end, j.to ?? END);
  const last = sooner(end, jobSpan(p)?.[1] ?? END);
  return last === END ? null : last;
};
/** 在组的日子变了以后重算：预约离组的正副组长，职务和最后在组日同一天到期。已经到期的留着那天，再进组不会自己接着当 */
export const term = (s: State, p: Person, today: Day): void => {
  for (const g of B.list(s.groups)) {
    if (!headIds(g).includes(p.id)) continue;
    const { [p.id]: was, ...rest } = g.headTo ?? {}, to = was && was < today ? was : stayTo(p, g.id, today), next = { ...rest, ...to ? { [p.id]: to } : {} };
    if (Object.keys(next).length) g.headTo = next;
    else delete g.headTo;
  }
};
export const isHead = (s: State, gid: Id | null | undefined, id: Id | null | undefined): boolean => !!id && headsOf(s, gid).includes(id);
export const away = (p: Person, d: Day): boolean => p.leaves.some(l => l.from <= d && d <= l.to);
/** 现在在岗的正副组长：今天请假的不算。正组长在前 */
export const dutyOf = (s: State, gid: Id | null | undefined): Id[] => headsOf(s, gid).filter(id => !away(s.people[id], s.today));
/** 这个人现在是哪几个组的正副组长 */
export const ledBy = (s: State, id: Id | null | undefined): Group[] => (id ? B.list(s.groups).filter(g => headIds(g).includes(id) && isHead(s, g.id, id)) : []);

/* ---------- 开发经理管哪些组 ---------- */
/** 日常的事：没定过范围的照旧，都能办 */
export const oversees = (me: Person | null | undefined, gid: Id): boolean => (
  !!me?.active && me.roles.includes('开发经理') && (me.scope === undefined || me.scope === '全部' || me.scope.includes(gid))
);
/** 直接划转、更正全局历史这类影响大的：要明确定过范围 */
export const governs = (me: Person | null | undefined, gid: Id): boolean => oversees(me, gid) && me!.scope !== undefined;

/* ---------- 改分段 ---------- */
/** 今天起照 rows 排，今天以前的不动。接得上、投入又一样的两段合成一段 */
export const relay = (p: Person, rows: readonly Join[], today: Day): void => {
  const yest = B.addDays(today, -1), had = joinsOf(p), none = !had.length;
  const old = had.filter(j => (j.from || '') < today).map(j => ({ ...j, to: j.to && j.to < today ? j.to : yest }));
  const next = rows.filter(j => !j.to || j.to >= today).map(j => ({ ...j, from: none && !j.from ? undefined : later(j.from || '', today) }));
  for (const j of next) {
    const k = old.find(o => o.groupId === j.groupId && o.ratio === j.ratio && j.from && B.addDays(o.to!, 1) === j.from);
    if (k) k.to = j.to || END;
    else old.push({ ...j, to: j.to || END });
  }
  p.joins = old.map(({ to, ...j }) => ({ ...j, ...to && to !== END ? { to } : {} }));
  if (next.length) delete p.apart;
  settle(p, today);
};
/** 今天起的几段，给表单用：正在走的那段从哪天开始照写 */
export const rowsFrom = (p: Person, today: Day): Join[] => joinsOf(p).filter(j => !j.to || j.to >= today).map(j => ({ ...j }));

/** 今天起只在一个组、按本人上限投入、也没有临时支援的，或者哪个组都不在的：写一个组名就说清了 */
export const simple = (p: Person, today: Day): boolean => {
  const l = rowsFrom(p, today);
  return !(p.temps || []).some(t => t.to >= today) && (!l.length || (l.length === 1 && !l[0].to && (l[0].from || '') <= today && l[0].ratio === p.max));
};

/** 这个人现在算哪一种。不在组的，要分清是等分组、说定了不分组，还是走了 */
export type Standing = '在组' | '待入组' | '待分组' | '不分组' | '停用' | '已离职';
export const standing = (p: Person, today: Day): Standing => (
  !p.active ? '停用'
    : p.leaveOn && p.leaveOn < today ? '已离职'
    : homesOn(p, today).length ? '在组'
    : joinsOf(p).some(j => (!j.to || j.to >= today) && ((j.from || '') > today || (p.joinOn || '') > today)) ? '待入组'
    : p.apart ? '不分组'
    : '待分组'
);

/** 只在一个组的写回 groupId，日子一变就重算。没变的还是原来那份 */
export const homed = (people: State['people'], today: Day): State['people'] => {
  let out = people;
  for (const p of B.list(people)) {
    if (!p.joins) continue;
    const g = onlyGroup(p, today);
    if (g === (p.groupId ?? null)) continue;
    if (out === people) out = { ...people };
    out[p.id] = { ...p, groupId: g };
  }
  return out;
};
