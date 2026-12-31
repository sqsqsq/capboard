// 临时调整投入、组间借调，和旧的“请假记借调”转换。
// 双方线下谈好再来登记，不设审批：任一方的正副组长都能登记、点名、提前结束，另一方收到通知。
import { headsTold, mayRun } from './act.ts';
import { err, joinErrs, offText, sharesText, spanErr, str, supportOff, tempNotes } from './act-base.ts';
import * as B from './base.ts';
import { isOpen, type Calc, type Tight } from './calc.ts';
import { giveOn, joinsOf, ledBy, loanOn, moves, namedFor, onJob, setOf, sharesOn, spare, stop, stretches, temper, unnamedOn } from './crew.ts';
import type { Move, Span, Take } from './crew.ts';
import { day, fill, flag, id as ref, list as many, must, num, obj, text, word as oneOf } from './fields.ts';
import { def, type Args } from './registry.ts';
import type { Say } from './say.ts';
import type { Day, FieldError, Id, Leave, Link, Loan, Person, Run, State, Temp } from './types.ts';

type Maybe<T> = T | null | undefined;
type Err = FieldError | null;
const personLink = (id: Id): Link => ({ kind: 'person', id }), groupLink = (id: Id): Link => ({ kind: 'group', id });
const yesterday = (c: Calc): Day => B.addDays(c.today, -1);
/** 今天起长期在哪几个组，不算临时支援的 */
const homes = (c: Calc, id: Maybe<Id>): Id[] => (p => (p ? B.uniq(joinsOf(p).filter(j => !j.to || j.to >= c.today).map(j => j.groupId)) : []))(B.pick(c.s.people, id));
const here = (p: Person, d: Day): boolean => onJob(p, d);
const mine = (c: Calc, me: Person | null): Id[] => ledBy(c.s, me?.id).map(g => g.id);
/** 几个组的在岗组长，办的人自己不用告诉 */
const tellHeads = (x: Run, gids: readonly Id[], line: string, link: Link, next?: string) => (
  x.tell(B.uniq(gids.flatMap(g => headsTold(x.s, g))).filter(i => i !== x.by), line, link, next)
);
/** 这几段日子里，这个人在这个组还没做完、做不到头的任务 */
const leftIn = (c: Calc, id: Id, gid: Id, last: Day) => B.list(c.s.tasks).filter(
  t => isOpen(t) && t.groupId === gid && t.people.includes(id) && (c.when(t.id)?.end ?? '9') > last
);

/* ---------- 临时调整投入 ---------- */
const ROW = {
  personId: must(ref('people')),
  /** 每人可以不一样，不写就照统一的 */
  ratio: num(1, 100),
  /** 从哪几个组调出，先后就是次序；写了数的最多调这么多 */
  outs: many(obj({ groupId: must(ref('groups')), ratio: num(1, 100) }), 20),
  /** 按几个组原有的比例分摊 */
  even: flag
};
const TEMP = {
  rows: fill(many(obj(ROW), 50), '请选择人员'),
  groupId: fill(ref('groups'), '请选择支援的组'),
  from: fill(day),
  to: fill(day),
  /** 目标：在这个组调到多少。调入：在现有的基础上再多给多少 */
  way: oneOf('目标', '调入'),
  ratio: num(1, 100),
  /** 从哪个人的页面、哪一段打开的 */
  personId: ref('people'),
  tempId: text(100)
};
type TempArgs = Args<typeof TEMP>;
type TempRow = NonNullable<TempArgs['rows']>[number];
interface Planned { was: Person; next: Person; list: Move[]; outs: Id[]; error: string }

/** 照填的算出一个人的几段。没说从哪调的：别的组只有一个就是它，有几个的要人选 */
const planOf = (c: Calc, S: Say, p: TempArgs, r: TempRow, newId: () => Id, by: Id | null): Planned => {
  const was = c.s.people[r.personId], next = B.clone(was), gid = p.groupId!, span: Span = [p.from!, p.to!], aim = p.way !== '调入', ratio = r.ratio ?? p.ratio ?? 0;
  if (p.tempId) stop(next, setOf(next, p.tempId).map(t => t.id), yesterday(c));
  const others = B.uniq(stretches(next, ...span).flatMap(([d]) => [...sharesOn(next, d)].filter(([g, n]) => g !== gid && n > 0).map(([g]) => g)));
  const take: Take[] = r.outs?.length ? r.outs : others.length === 1 || r.even ? others.map(groupId => ({ groupId })) : [];
  const list = moves(next, gid, aim ? { aim: ratio } : { add: ratio }, span, take, { even: !!r.even }), short = list.find(m => m.short > 0);
  const temps = temper(list, gid, { on: c.today, by, ...aim ? { aim: ratio } : {} }, newId);
  if (temps.length) next.temps = [...(next.temps || []), ...temps];
  const off = stretches(was, ...span).find(([a, b]) => !onJob(was, a) || !onJob(was, b)), wrong = temps.length ? joinErrs(S, next, c.today, '', was) : null;
  return {
    was, next, list,
    outs: B.uniq(list.flatMap(m => m.outs.map(o => o.groupId))),
    error: off ? `${was.name}在 ${S.range(...span)}内不全在职`
      : short && !take.length && others.length > 1 ? `${was.name}同时在${others.map(g => S.group(g)).join('、')}，请选择从哪个组调出`
      : short ? `${was.name}在 ${S.range(short.from, short.to)}还差 ${short.short}%，请增加调出的组，或调低投入`
      : !temps.length ? `${was.name}在此期间已达到 ${ratio}%，无需调整`
      : wrong?.text ?? ''
  };
};
const ready = (p: TempArgs): boolean => !!p.groupId && B.isDate(p.from) && B.isDate(p.to) && p.from <= p.to && !!p.rows?.length;
const draft = (c: Calc, S: Say, p: TempArgs) => (ready(p) ? p.rows!.map(r => planOf(c, S, p, r, () => 'new', null)) : []);
/** 每段最后各组多少，和原来比 */
const segsOf = (S: Say, was: Person, next: Person, from: Day, to: Day) => stretches(next, from, to).map(([a, b]) => ({
  days: S.range(a, b), was: sharesText(S, was, a), now: sharesText(S, next, a)
}));
type Filled = { rows: TempRow[]; groupId: Id; from: Day; to: Day; way?: TempArgs['way']; ratio?: Maybe<number>; tempId?: Maybe<string> };
/** 登记一段支援能不能成，哪里不对 */
export const supportErr = (c: Calc, S: Say, p: Filled): string => draft(c, S, p as TempArgs).find(k => k.error)?.error ?? '';
/** 登记下去，告诉本人和两边组长。收尾支援也走这里 */
export const support = (x: Run, p: Filled) => {
  const S = x.S, gid = p.groupId, plans = p.rows.map(r => planOf(x.c, S, p as TempArgs, r, () => x.id('tm'), x.by)), at = S.range(p.from, p.to), name = S.group(gid);
  for (const k of plans) {
    x.s.people[k.was.id] = k.next;
    for (const g of segsOf(S, k.was, k.next, p.from, p.to)) x.line(`${plans.length > 1 ? `${k.was.name}，` : ''}${g.days}：${g.now}`, 1);
    x.tell(k.was.id, `${at}临时支援${name}：${segsOf(S, k.was, k.next, p.from, p.to).map(g => g.now).filter((t, i, l) => l.indexOf(t) === i).join('；')}`, personLink(k.was.id));
    x.log('person', k.was.id, `${p.tempId ? '调整' : '登记'}临时投入：${k.was.name}，${segsOf(S, k.was, k.next, p.from, p.to).map(g => `${g.days} ${g.now}`).join('；')}`);
  }
  const who = S.join(plans.map(k => k.was.name), 3);
  tellHeads(x, [gid, ...plans.flatMap(k => k.outs)], `${who}在 ${at}临时支援${name}`, plans.length === 1 ? personLink(plans[0].was.id) : groupLink(gid));
  return { plans, who, at };
};
export const tempSet = def('temp.set', {
  in: TEMP,
  name: (_, p) => (p.tempId ? '调整临时投入' : '临时调整投入'),
  need: 3,
  load: true,
  groups: (c, p, me) => [
    p.groupId || p.rows?.length || p.personId ? [
      p.groupId, ...(p.rows || []).flatMap(r => homes(c, r.personId)), ...homes(c, p.personId),
      // 已登记的这一条，调入、调出的组都能改，人已经离开原来的组也一样
      ...p.personId && p.tempId ? setOf(c.s.people[p.personId], p.tempId).flatMap(t => [t.groupId, ...t.outs.map(o => o.groupId)]) : []
    ] : mine(c, me)
  ],
  // 组长只能处理涉及本组的：调进本组，或者从本组调出。别的两个组之间的，由它们自己或开发经理办
  deny: (c, p, me, S) => {
    if (!ready(p) || mayRun(c.s, p.groupId, me)) return null;
    const no = B.uniq(draft(c, S, p).flatMap(k => k.outs)).filter(g => !mayRun(c.s, g, me));
    return no.length ? `只能登记调入本组或从本组调出的投入，涉及${no.map(g => S.group(g)).join('、')}的由该组组长或开发经理办理` : null;
  },
  gate: (c, p) => (p.tempId && p.personId && !setOf(c.s.people[p.personId], p.tempId).some(t => t.to >= c.today) ? '该临时安排已结束' : null),
  form: (c, p, S, me) => {
    const q = p.personId ? c.s.people[p.personId] : null, set = q && p.tempId ? setOf(q, p.tempId) : [], [a] = set, z = set.at(-1);
    const own = mine(c, me), live = B.list(c.s.people).filter(k => here(k, c.today) || (k.active && (k.joinOn || '') > c.today));
    return {
      title: a ? `调整临时投入：${q!.name}` : q ? `临时调整投入：${q.name}` : '临时调整投入',
      now: [
        q && `目前：${sharesText(S, q, c.today)}`,
        a && `${S.range(a.from, z!.to)}支援${S.group(a.groupId)}${a.aim ? `，目标 ${a.aim}%` : `，多投入 ${a.ratio}%`}`,
        a && a.from < c.today ? '已开始，今日以前的投入不变' : null
      ],
      vals: {
        rows: (p.rows ?? (q ? [{ personId: q.id }] : [])).map(r => ({ personId: r.personId, ratio: r.ratio ?? null, outs: r.outs ?? (a ? a.outs.map(o => ({ groupId: o.groupId, ratio: null as number | null })) : []), even: !!r.even })),
        groupId: a?.groupId ?? p.groupId ?? (q && own.length === 1 && !homes(c, q.id).includes(own[0]) ? own[0] : null),
        from: a ? B.max(a.from, c.today) : p.from ?? c.today,
        to: z?.to ?? p.to ?? null,
        way: a && !a.aim ? '调入' as const : '目标' as const,
        ratio: a ? a.aim ?? a.ratio : p.ratio ?? 50,
        personId: q?.id ?? null,
        tempId: p.tempId ?? null,
        reason: ''
      },
      opts: {
        today: c.today,
        groups: B.list(c.s.groups).map(g => ({ id: g.id, name: g.name, mode: g.mode })),
        people: live.filter(k => k.max > 0).map(k => ({ id: k.id, name: k.name, groupIds: homes(c, k.id), now: sharesText(S, k, c.today), free: spare(k, c.today) }))
      },
      note: '期满后自动恢复届时有效的长期安排，不改变任务分配'
    };
  },
  check: (c, p, S) => {
    const rows = p.rows || [], twice = rows.find((r, i) => rows.findIndex(k => k.personId === r.personId) < i);
    const errors: Err[] = [
      rows.length ? twice ? err('rows', `${S.person(twice.personId)}重复选择`) : null : err('rows', '请选择人员'),
      p.groupId ? null : err('groupId', '请选择支援的组'),
      spanErr(c, S, p.from, p.to),
      p.from && p.from < c.today ? err('from', '最早从今日起。以前的投入有误，由有权限的人员更正') : null,
      ...rows.map((r, i) => ((r.ratio ?? p.ratio) ? null : err(`rows.${i}.ratio`, '请填写投入')))
    ];
    if (errors.some(Boolean)) return { errors };
    return { errors: draft(c, S, p).map((k, i) => (k.error ? err(`rows.${i}`, k.error) : null)) };
  },
  run: x => {
    const { plans, who, at } = support(x, x.p), gid = x.p.groupId;
    x.focus = plans.map(k => k.was.id);
    x.link = plans.length === 1 ? personLink(plans[0].was.id) : groupLink(gid);
    x.title = `已${x.p.tempId ? '调整' : '登记'}临时投入：${who}，${at}支援${x.S.group(gid)}`;
  },
  extra: (c, p, S) => ({
    people: draft(c, S, p).map(k => {
      const after = B.addDays(p.to!, 1);
      return {
        personId: k.was.id, name: k.was.name, error: k.error,
        segs: k.error ? [] : segsOf(S, k.was, k.next, p.from!, p.to!),
        then: k.error ? '' : `${S.date(after)}起恢复：${sharesText(S, k.next, after)}`
      };
    })
  })
});
/** 提前结束以后，别的支援会不会没了来源 */
const stopErr = (c: Calc, S: Say, q: Person, mine: (t: Temp) => boolean, last: Day): Err => {
  const next = B.clone(q);
  stop(next, (next.temps || []).filter(mine).map(t => t.id), last);
  return joinErrs(S, next, c.today, 'last', q);
};
const TEMPID = { personId: must(ref('people')), tempId: must(text(100)), last: day };
/** 去掉几段、停在 last 以后的样子，只用来预览 */
const without = (q: Person, hit: (t: Temp) => boolean, last: Day): Person => {
  const me = B.clone(q);
  stop(me, (me.temps || []).filter(hit).map(t => t.id), last);
  return me;
};
export const tempEnd = def('temp.end', {
  in: TEMPID,
  name: '结束临时支援',
  need: 3,
  load: true,
  groups: (c, p) => [B.uniq(setOf(c.s.people[p.personId], p.tempId).flatMap(t => [t.groupId, ...t.outs.map(o => o.groupId)]))],
  gate: (c, p) => (setOf(c.s.people[p.personId], p.tempId).some(t => t.to >= c.today) ? null : '该临时安排已结束'),
  form: (c, p, S) => {
    const l = setOf(c.s.people[p.personId], p.tempId), [a] = l;
    return {
      title: `结束临时支援：${S.person(p.personId)}`,
      now: [`${S.range(a.from, l.at(-1)!.to)}支援${S.group(a.groupId)}`],
      vals: { last: a.from < c.today ? c.today : yesterday(c), reason: '' },
      opts: { started: a.from < c.today, from: a.from, least: yesterday(c), to: l.at(-1)!.to },
      note: '结束后恢复届时有效的长期安排'
    };
  },
  check: (c, p, S) => {
    const q = c.s.people[p.personId], l = setOf(q, p.tempId), last = p.last ?? yesterday(c), left = leftIn(c, q.id, l[0].groupId, last);
    return {
      errors: [
        last >= yesterday(c) && last < l.at(-1)!.to ? null : err('last', `最后一天须在 ${S.date(yesterday(c))}～${S.date(B.addDays(l.at(-1)!.to, -1))}之间`),
        stopErr(c, S, q, t => l.some(k => k.id === t.id), last)
      ],
      warnings: [
        left.length && !homes(c, q.id).includes(l[0].groupId) ? `${q.name}在${S.group(l[0].groupId)}仍有 ${left.length} 项任务未完成，结束后停止推进，请提前换人` : null,
        ...tempNotes(S, q, without(q, t => l.some(k => k.id === t.id), last), c.today)
      ]
    };
  },
  run: x => {
    const p = x.p, q = x.s.people[p.personId], l = setOf(q, p.tempId), last = p.last ?? yesterday(x.c), gid = l[0].groupId, none = last < l[0].from;
    stop(q, l.map(t => t.id), last);
    x.focus = [q.id];
    x.link = personLink(q.id);
    x.title = none ? `已取消临时支援：${q.name}` : `已提前结束临时支援：${q.name}，最后一天 ${x.S.date(last)}`;
    const at = B.max(x.today, none ? l[0].from : B.addDays(last, 1));
    x.line(`${x.S.date(at)}起${none ? '仍为' : '恢复'}：${sharesText(x.S, q, at)}`, 1);
    x.log('person', q.id, `${none ? '取消' : '提前结束'}${q.name}对${x.S.group(gid)}的临时支援${none ? '' : `，最后一天 ${x.S.date(last)}`}`);
    x.tell(q.id, `对${x.S.group(gid)}的临时支援${none ? '已取消' : `到 ${x.S.date(last)}为止`}`, x.link);
    tellHeads(x, [gid, ...l.flatMap(t => t.outs.map(o => o.groupId))], `${q.name}对${x.S.group(gid)}的临时支援${none ? '已取消' : `提前到 ${x.S.date(last)}结束`}`, x.link);
  }
});

/* ---------- 组间借调 ---------- */
/** 几个组共用人员不够的一段 */
export const tightText = (S: Say, o: Tight, gid?: Id): string => S.sp(
  `${gid ? `与${o.groups.filter(g => g !== gid).map(S.group).join('、') || '其他组'}` : o.groups.map(S.group).join('、')}共用人员，${S.range(o.from, o.to)}${o.n > 1 ? '每天' : ''}合计缺 ${B.num(o.lack / 100)} 人，共缺 ${B.num(o.lack * o.n / 100)} 人天，需要协调`
);
/** 调出组把剩下的人又排满了：答应借的里，每天有多少可能兑现不了 */
export const loanRisk = (c: Calc, l: Loan): number => {
  const named = namedFor(c.s, l.id);
  return Math.max(0, ...workdays(c, B.max(l.from, c.today)!, B.min(l.to, c.horizon)!).map(d => Math.min(unnamedOn(l, named, d), c.gday(l.fromId, d).over)));
};
/** 点过名的人请假，哪几天少多少。约定和点名都不动，也不算待落实 */
export const loanOff = (c: Calc, S: Say, l: Loan): string[] => (
  B.uniq(namedFor(c.s, l.id).map(k => k.p.id)).flatMap(i => supportOff(c, c.s.people[i]).filter(k => k.t.loanId === l.id).map(k => offText(S, k, c.s.people[i].name)))
);
/** 点名的一行：谁、投入多少、哪几天。不写就照约定的 */
const NAMED = many(obj({ personId: must(ref('people')), ratio: num(1, 100), from: day, to: day }), 100);
const LOAN = {
  fromId: fill(ref('groups'), '请选择调出组'),
  groupId: fill(ref('groups'), '请选择调入组'),
  from: fill(day),
  to: fill(day),
  count: fill(num(0.5, 99), '请填写人数'),
  ratio: fill(num(1, 100), '请填写每人每天投入'),
  note: text(200),
  rows: NAMED,
  /** 人天相同、人数不同，双方已经谈好 */
  even: flag
};
type NameRow = NonNullable<Args<{ rows: typeof NAMED }>['rows']>[number];
type OfLoan = { loanId: Id };
const loanOf = (c: { s: State }, p: OfLoan): Loan => c.s.loans![p.loanId];
/** “甲组借给乙组 3 人” */
export const loanText = (S: Say, l: Pick<Loan, 'fromId' | 'groupId' | 'count' | 'ratio' | 'from' | 'to'>): string => (
  `${S.group(l.fromId)}借给${S.group(l.groupId)} ${B.num(l.count)} 人，每人每天 ${l.ratio}%，${S.range(l.from, l.to)}`
);
const lastStep = (l: Loan) => l.steps?.at(-1) ?? l;
const workdays = (c: Calc, from: Day, to: Day) => c.cal.range(from, to);
/** 今天起，已点名多少、还差多少，都是人天 */
export const loanSum = (c: Calc, l: Loan) => {
  const named = namedFor(c.s, l.id), days = workdays(c, l.from, l.to), sum = (f: (d: Day) => number) => B.sum(days, f) / 100;
  const all = sum(d => (k => k.count * k.ratio)(loanOn(l, d))), open = sum(d => (d < c.today ? 0 : unnamedOn(l, named, d))), missed = sum(d => (d < c.today ? unnamedOn(l, named, d) : 0));
  return { all, open, missed, named: all - open - missed, ids: B.uniq(named.filter(k => k.t.to >= c.today).map(k => k.p.id)) };
};
/** 保存以前就写明：这段日子里两个组各还能排多少，前后各是多少 */
const bothSides = (x: Run, fromId: Id, groupId: Id, from: Day, to: Day) => x.after(c => {
  const days = workdays(c, B.max(from, x.today)!, B.min(to, c.horizon)!), left = (k: Calc, g: Id) => B.sum(days, d => (({ cap, used }) => cap - used)(k.gday(g, d))) / 100;
  const say = (n: number) => (n < 0 ? `超出 ${B.num(-n)} 人天` : `${B.num(n)} 人天`);
  if (days.length) for (const g of [fromId, groupId]) x.line(`${x.S.group(g)}在 ${x.S.range(days[0], days.at(-1)!)}可安排的人力：${say(left(x.c, g))} → ${say(left(c, g))}`, 1);
});
/** 给一条借调点名。改的是 people 里那几个人；说不通的写在 errors */
const nameTo = (c: Calc, S: Say, l: Loan, rows: readonly NameRow[], newId: () => Id, by: Id | null) => {
  const people = new Map<Id, Person>(), errors: Err[] = [], byCount = c.s.groups[l.fromId].mode === '人数';
  rows.forEach((r, i) => {
    const q = people.get(r.personId) ?? B.clone(c.s.people[r.personId]), at = `rows.${i}`, from = B.max(r.from ?? l.from, l.from, c.today)!, to = r.to ?? l.to, ratio = r.ratio ?? lastStep(l).ratio;
    const say = (t: string) => errors.push(err(at, t));
    if (to > l.to || from > to || (r.from && r.from < l.from)) return say(`${q.name}的日期须在借调期间内`);
    if (!homes(c, q.id).includes(l.fromId)) return say(`${q.name}不在${S.group(l.fromId)}`);
    if (!here(q, from) || !here(q, to)) return say(`${q.name}在 ${S.range(from, to)}内不全在职`);
    if (people.has(q.id) && (q.temps || []).some(t => t.loanId === l.id && t.from <= to && from <= t.to)) return say(`${q.name}的日期重叠`);
    const list = moves(q, l.groupId, { add: ratio }, [from, to], [{ groupId: l.fromId }], { lend: true }), short = list.find(m => m.short > 0);
    if (short) return say(`${q.name}在 ${S.range(short.from, short.to)}最多可借出 ${ratio - short.short}%${byCount ? '' : `（按在${S.group(l.fromId)}的投入）`}`);
    q.temps = [...(q.temps || []), ...temper(list, l.groupId, { on: c.today, by, loanId: l.id }, newId)];
    people.set(q.id, q);
  });
  const s: State = { ...c.s, people: { ...c.s.people, ...Object.fromEntries(people) } }, named = namedFor(s, l.id);
  // 点多了的不行；人天够了、人数不一样的，要登记人确认是双方谈好的
  let odd = 0;
  for (const d of workdays(c, B.max(l.from, c.today)!, l.to)) {
    const k = loanOn(l, d), on = named.filter(n => giveOn(n.p, n.t, d) > 0), got = B.sum(on, n => giveOn(n.p, n.t, d)), men = B.uniq(on.map(n => n.p.id)).length;
    if (got > k.count * k.ratio) {
      errors.push(err('rows', `${S.date(d)}已点名合计 ${B.num(got / 100)} 人天，超过约定的 ${B.num(k.count * k.ratio / 100)} 人天，请减少人员或调整约定`));
      break;
    }
    if (got === k.count * k.ratio && men !== k.count) odd = men;
  }
  return { people, errors, odd, s };
};
const evenErr = (l: Loan, odd: number, even: Maybe<boolean>): Err => (
  odd && !even ? err('even', `约定 ${B.num(lastStep(l).count)} 人各 ${lastStep(l).ratio}%，现为 ${odd} 人，人天相同、人数不同，请确认双方已协调`) : null
);
const bySide = (c: Calc, p: OfLoan) => [[loanOf(c, p).fromId, loanOf(c, p).groupId]];
const live = (c: Calc, p: OfLoan) => (loanOf(c, p).to < c.today ? '该借调已结束' : null);
/** 可以点谁：调出组这段日子里的人，最多能借多少、手上还有多少活 */
const cands = (c: Calc, fromId: Maybe<Id>, from: Maybe<Day>, to: Maybe<Day>, skip?: Id) => {
  if (!fromId || !B.isDate(from) || !B.isDate(to) || from > to) return [];
  const days = workdays(c, B.max(from, c.today)!, to);
  return c.pool(fromId).filter(q => q.max > 0 && homes(c, q.id).includes(fromId)).map(q => {
    const most = Math.min(...stretches(q, B.max(from, c.today)!, to).map(([d]) => Math.max(0, sharesOn(q, d).get(fromId) || 0) + spare(q, d, d)));
    const busy = Math.max(0, ...days.map(d => B.sum(c.pday(q.id, d).items, i => (i.groupId === fromId ? i.ratio : 0))));
    return { id: q.id, name: q.name, most, busy, on: (q.temps || []).some(t => t.loanId === skip && !!skip && t.to >= c.today) };
  }).sort((a, b) => +a.on - +b.on || a.busy - b.busy || b.most - a.most);
};
const saveNames = (x: Run, l: Loan, rows: readonly NameRow[]) => {
  const { people } = nameTo({ ...x.c, s: x.s }, x.S, l, rows, () => x.id('tm'), x.by);
  for (const [id, q] of people) {
    x.s.people[id] = q;
    const ts = (q.temps || []).filter(t => t.loanId === l.id && t.on === x.today), at = x.S.range(ts[0].from, ts.at(-1)!.to);
    x.line(`${q.name}：${at}支援${x.S.group(l.groupId)}，每天 ${ts[0].ratio}%`, 1);
    x.tell(id, `${at}支援${x.S.group(l.groupId)}，每天投入 ${ts[0].ratio}%`, personLink(id));
    const still = B.sum(ts[0].outs, o => o.ratio) && x.c.cal.range(ts[0].from, ts.at(-1)!.to).some(d => B.sum(x.c.pday(id, d).items, i => (i.groupId === l.fromId ? i.ratio : 0)) > 0);
    if (still) x.line(`${q.name}在此期间仍有${x.S.group(l.fromId)}的工作，请协调`, 2);
  }
  x.focus.push(...people.keys());
  return [...people.values()];
};
export const loanAdd = def('loan.add', {
  in: LOAN,
  name: '安排借调',
  need: 3,
  load: true,
  groups: (c, p, me) => [p.fromId || p.groupId ? [p.fromId, p.groupId] : mine(c, me)],
  form: (c, p, S, me) => {
    const own = mine(c, me);
    return {
      title: '安排借调',
      vals: {
        fromId: p.fromId ?? null, groupId: p.groupId ?? (own.length === 1 && own[0] !== p.fromId ? own[0] : null), from: p.from ?? c.today, to: p.to ?? null,
        count: p.count ?? 1, ratio: p.ratio ?? 100, note: '', rows: (p.rows ?? []) as { personId: Id; ratio: number | null; from: Day | null; to: Day | null }[], even: false, reason: ''
      },
      opts: { today: c.today, groups: B.list(c.s.groups).map(g => ({ id: g.id, name: g.name, mode: g.mode, mine: mayRun(c.s, g.id, me) })) },
      note: '登记双方已协调的结果，无需审批，对方组长会收到通知。可先填写人数，稍后落实到人'
    };
  },
  check: (c, p, S) => {
    const errors: Err[] = [
      p.fromId ? null : err('fromId', '请选择调出组'),
      p.groupId ? p.groupId === p.fromId ? err('groupId', '调入组和调出组不能相同') : null : err('groupId', '请选择调入组'),
      spanErr(c, S, p.from, p.to),
      p.from && p.from < c.today ? err('from', '最早从今日起') : null,
      p.count && Math.round(p.count * 10) !== p.count * 10 ? err('count', '人数最多保留一位小数') : null
    ];
    if (errors.some(Boolean) || !p.count || !p.ratio) return { errors };
    const l = { ...p, id: 'new', on: c.today, by: null } as Loan, k = nameTo(c, S, l, p.rows || [], () => 'new', null);
    if (!workdays(c, l.from, l.to).length) errors.push(err('to', '所选日期内没有工作日'));
    return { errors: [...errors, ...k.errors, evenErr(l, k.odd, p.even)] };
  },
  run: x => {
    const p = x.p, S = x.S, id = x.id('ln');
    const l: Loan = { id, fromId: p.fromId, groupId: p.groupId, from: p.from, to: p.to, count: p.count, ratio: p.ratio, ...str(p.note) ? { note: str(p.note) } : {}, on: x.today, by: x.by };
    (x.s.loans ||= {})[id] = l;
    const names = saveNames(x, l, p.rows || []), days = workdays(x.c, l.from, l.to).length;
    x.newId = id;
    x.link = groupLink(x.me && mayRun(x.s, l.fromId, x.me) ? l.fromId : l.groupId);
    x.title = `已登记借调：${loanText(S, l)}`;
    x.after(c => {
      const { open } = loanSum(c, l);
      x.line(`共 ${B.num(l.count * l.ratio * days / 100)} 人天，${!open ? '均已落实人员' : names.length ? `其中 ${B.num(open)} 人天待落实人员` : '人员待落实'}`);
      tellHeads(x, [l.fromId], `借调：${loanText(S, l)}`, groupLink(l.fromId), open ? `落实借给${S.group(l.groupId)}的人员（${B.num(open)} 人天）` : undefined);
      tellHeads(x, [l.groupId], `借调：${loanText(S, l)}${open ? '，人员待落实' : `，人员为${S.join(names.map(q => q.name), 3)}`}`, groupLink(l.groupId));
    });
    bothSides(x, l.fromId, l.groupId, l.from, l.to);
    x.log('loan', id, `登记借调：${loanText(S, l)}${names.length ? `，人员为${names.map(q => q.name).join('、')}` : ''}`);
  },
  extra: (c, p) => ({
    cands: cands(c, p.fromId, p.from, p.to),
    pd: p.count && p.ratio && B.isDate(p.from) && B.isDate(p.to) && p.from <= p.to ? p.count * p.ratio * workdays(c, p.from, p.to).length / 100 : 0
  })
});
export const loanName = def('loan.name', {
  in: { loanId: must(ref('loans')), rows: fill(NAMED, '请选择人员'), even: flag },
  name: '落实借调人员',
  need: 3,
  load: true,
  groups: bySide,
  gate: live,
  form: (c, p, S) => {
    const l = loanOf(c, p), k = loanSum(c, l);
    return {
      title: `落实借调人员：${S.group(l.fromId)}借给${S.group(l.groupId)}`,
      now: [
        `约定：${loanText(S, { ...l, ...lastStep(l), from: l.from })}`,
        `已落实 ${B.num(k.named)} 人天，待落实 ${B.num(k.open)} 人天${k.missed ? `，已过期未兑现 ${B.num(k.missed)} 人天` : ''}`,
        l.wish?.length ? `${S.group(l.groupId)}提名：${l.wish.map(i => S.person(i)).join('、')}` : null
      ],
      vals: { rows: (p.rows ?? []) as { personId: Id; ratio: number | null; from: Day | null; to: Day | null }[], even: false, reason: '' },
      opts: { today: c.today, from: B.max(l.from, c.today)!, to: l.to, ratio: lastStep(l).ratio, count: lastStep(l).count, open: k.open, wish: l.wish ?? [], cands: cands(c, l.fromId, l.from, l.to, l.id) },
      note: '落实后，人员在此期间可由调入组安排工作，到期自动恢复'
    };
  },
  check: (c, p, S) => {
    const l = loanOf(c, p), k = nameTo(c, S, l, p.rows || [], () => 'new', null);
    return { errors: [p.rows?.length ? null : err('rows', '请选择人员'), ...k.errors, evenErr(l, k.odd, p.even)] };
  },
  run: x => {
    const l = loanOf(x, x.p), S = x.S, names = saveNames(x, l, x.p.rows), who = S.join(names.map(q => q.name), 3);
    x.link = groupLink(l.fromId);
    x.title = `已落实借调人员：${who}`;
    x.after(c => {
      const { open } = loanSum(c, l);
      x.line(open ? `仍有 ${B.num(open)} 人天待落实` : '约定的人力均已落实');
      tellHeads(x, [l.fromId, l.groupId], `借调人员已落实：${who}支援${S.group(l.groupId)}${open ? `，仍有 ${B.num(open)} 人天待落实` : ''}`, groupLink(l.groupId));
    });
    x.log('loan', l.id, `落实借调人员：${names.map(q => q.name).join('、')}`);
  }
});
export const loanWish = def('loan.wish', {
  in: { loanId: must(ref('loans')), people: fill(many(ref('people'), 50), '请选择人员'), note: text(200) },
  name: '提名借调人员',
  need: 3,
  groups: (c, p) => [loanOf(c, p).groupId],
  gate: live,
  form: (c, p, S) => {
    const l = loanOf(c, p);
    return {
      title: `提名借调人员：${S.group(l.fromId)}`,
      now: [loanText(S, l)],
      vals: { people: l.wish ?? [], note: '', reason: '' },
      opts: { cands: cands(c, l.fromId, l.from, l.to, l.id) },
      note: '仅供调出组参考，不占用人力。双方已商定的，可直接落实人员'
    };
  },
  check: (c, p, S) => ({ errors: [p.people?.length ? null : err('people', '请选择人员'), ...(p.people || []).map(i => (homes(c, i).includes(loanOf(c, p).fromId) ? null : err('people', `${S.person(i)}不在${S.group(loanOf(c, p).fromId)}`)))] }),
  run: x => {
    const l = loanOf(x, x.p), who = x.S.join(x.p.people.map(i => x.S.person(i)), 3);
    l.wish = B.uniq(x.p.people);
    x.link = groupLink(l.groupId);
    x.title = `已提名：${who}`;
    x.tell(headsTold(x.s, l.fromId), `${x.S.group(l.groupId)}提名${who}参与借调${str(x.p.note) ? `：${str(x.p.note)}` : ''}`, groupLink(l.fromId), `落实借给${x.S.group(l.groupId)}的人员`);
    x.log('loan', l.id, `提名借调人员：${who}`);
  }
});
export const loanEdit = def('loan.edit', {
  in: { loanId: must(ref('loans')), from: day, to: day, count: num(0.5, 99), ratio: num(1, 100), note: text(200), /** 日期延长时，已点名的一起延长 */ along: flag },
  name: '调整借调',
  need: 3,
  load: true,
  groups: bySide,
  gate: live,
  form: (c, p, S) => {
    const l = loanOf(c, p), k = lastStep(l), started = l.from < c.today, sum = loanSum(c, l);
    return {
      title: `调整借调：${S.group(l.fromId)}借给${S.group(l.groupId)}`,
      now: [`已落实 ${B.num(sum.named)} 人天，待落实 ${B.num(sum.open)} 人天`, started ? '已开始，人数和投入从今日起按新的计算，以前的不变' : null],
      vals: { from: l.from, to: l.to, count: k.count, ratio: k.ratio, note: l.note ?? '', along: true, reason: '' },
      opts: { started, today: c.today, names: sum.ids.map(i => S.person(i)) },
    };
  },
  check: (c, p, S) => {
    const l = loanOf(c, p), k = editLoan(c, S, l, p, () => 'new', null), least = c.today;
    return {
      errors: [
        spanErr(c, S, p.from ?? l.from, p.to ?? l.to),
        l.from < c.today && p.from && p.from !== l.from ? err('from', '已开始，不能调整开始日期') : null,
        l.from >= c.today && p.from && p.from < c.today ? err('from', '最早从今日起') : null,
        p.to && p.to < least ? err('to', '结束日期最早为今日。需要更早结束的，请使用“结束借调”') : null,
        ...k.errors,
        JSON.stringify(k.next) === JSON.stringify(l) ? err(null, '内容未变化，无需保存') : null
      ],
      warnings: k.people.flatMap(q => tempNotes(S, c.s.people[q.id], q, c.today, l.id).map(t => `${q.name}：${t}`))
    };
  },
  run: x => {
    const l = loanOf(x, x.p), was = B.clone(l), k = editLoan(x.c, x.S, l, x.p, () => x.id('tm'), x.by), S = x.S;
    x.s.loans![l.id] = k.next;
    for (const q of k.people) x.s.people[q.id] = q;
    x.focus = k.people.map(q => q.id);
    x.link = groupLink(l.fromId);
    const a = loanText(S, { ...was, ...pickOf(was) }), z = loanText(S, { ...k.next, ...pickOf(k.next) });
    x.title = `已调整借调：${z}`;
    x.line(a === z ? '已更新说明' : `原为：${a}`);
    if (a !== z) bothSides(x, l.fromId, l.groupId, B.min(was.from, k.next.from)!, B.max(was.to, k.next.to)!);
    for (const q of k.people) x.line(`${q.name}的支援日期随之调整`, 1);
    x.log('loan', l.id, a === z ? '更新借调说明' : `调整借调：${a} → ${z}`);
    if (a !== z) {
      tellHeads(x, [l.fromId, l.groupId], `借调已调整：${z}`, groupLink(l.groupId));
      x.tell(k.people.map(q => q.id), `支援${S.group(l.groupId)}的日期已调整`, null);
    }
  }
});
const pickOf = (l: Loan) => (({ count, ratio }) => ({ count, ratio }))(lastStep(l));
/** 改期、改人数。开始以后改的人数从今天起算；点过名的人，缩短时跟着缩短，延长时按 along 一起延长 */
function editLoan(
  c: Calc, S: Say, l: Loan, q: { from?: Maybe<Day>; to?: Maybe<Day>; count?: Maybe<number>; ratio?: Maybe<number>; note?: Maybe<string>; along?: Maybe<boolean> }, newId: () => Id, by: Id | null
) {
  const next = B.clone(l), errors: Err[] = [], now = lastStep(l), count = q.count ?? now.count, ratio = q.ratio ?? now.ratio, started = l.from < c.today;
  next.from = started ? l.from : q.from ?? l.from;
  next.to = q.to ?? l.to;
  if (q.note !== undefined) {
    if (str(q.note)) next.note = str(q.note);
    else delete next.note;
  }
  if (count !== now.count || ratio !== now.ratio) {
    if (started) next.steps = [...(l.steps || []).filter(k => k.from < c.today), { from: c.today, count, ratio }];
    else Object.assign(next, { count, ratio });
  }
  const people: Person[] = [];
  for (const id of B.uniq(namedFor(c.s, l.id).map(k => k.p.id))) {
    const was = c.s.people[id], me = B.clone(was), own = () => (me.temps || []).filter(t => t.loanId === l.id), end = B.max(own().map(t => t.to))!, last = own().at(-1)!.ratio;
    if (next.to < l.to) stop(me, own().map(t => t.id), next.to);
    if (next.from > l.from) {
      me.temps = (me.temps || []).flatMap(t => (t.loanId !== l.id || t.from >= next.from ? [t] : t.to < next.from ? [] : [{ ...t, from: next.from }]));
      if (!me.temps.length) delete me.temps;
    }
    if (next.to > l.to && end === l.to && q.along !== false) {
      const span: Span = [B.max(B.addDays(l.to, 1), c.today)!, next.to], list = moves(me, l.groupId, { add: last }, span, [{ groupId: l.fromId }], { lend: true }), short = list.find(m => m.short > 0);
      if (short || !here(me, next.to)) errors.push(err('to', short ? `${me.name}在 ${S.range(short.from, short.to)}最多可借出 ${last - short.short}%，请改为只延长约定，再另行点名` : `${me.name}届时已不在职，请改为只延长约定`));
      else me.temps = [...(me.temps || []), ...temper(list, l.groupId, { on: c.today, by, loanId: l.id }, newId)];
    }
    if (JSON.stringify(me.temps) !== JSON.stringify(was.temps)) people.push(me);
    errors.push(joinErrs(S, me, c.today, next.from > l.from ? 'from' : 'to', was));
  }
  const s: State = { ...c.s, people: { ...c.s.people, ...Object.fromEntries(people.map(k => [k.id, k])) } }, named = namedFor(s, l.id);
  const over = workdays(c, B.max(next.from, c.today)!, next.to).find(d => B.sum(named, k => giveOn(k.p, k.t, d)) > (k => k.count * k.ratio)(loanOn(next, d)));
  if (over) errors.push(err('count', `${S.date(over)}已点名的人力超过调整后的约定，请先结束部分人员的支援`));
  return { next, people, errors };
}
export const loanEnd = def('loan.end', {
  in: { loanId: must(ref('loans')), last: day },
  name: '结束借调',
  need: 3,
  load: true,
  groups: bySide,
  gate: live,
  form: (c, p, S) => {
    const l = loanOf(c, p), k = loanSum(c, l), started = l.from < c.today;
    return {
      title: `${started ? '结束' : '取消'}借调：${S.group(l.fromId)}借给${S.group(l.groupId)}`,
      now: [loanText(S, { ...l, ...pickOf(l) }), k.ids.length ? `已落实：${k.ids.map(i => S.person(i)).join('、')}` : null],
      vals: { last: started ? c.today : null as Day | null, reason: '' },
      opts: { started, least: yesterday(c), to: l.to },
      note: '结束后，人员恢复届时有效的长期安排。未完成的任务由调入组换人或另行协调'
    };
  },
  check: (c, p, S) => {
    const l = loanOf(c, p), last = p.last ?? yesterday(c), left = loanSum(c, l).ids.flatMap(i => leftIn(c, i, l.groupId, last));
    return {
      errors: [
        last >= yesterday(c) && last < l.to ? null : err('last', `最后一天须在 ${S.date(yesterday(c))}～${S.date(B.addDays(l.to, -1))}之间`),
        ...loanSum(c, l).ids.map(i => stopErr(c, S, c.s.people[i], t => t.loanId === l.id, last))
      ],
      warnings: [
        left.length ? `${left.length} 项任务届时尚未完成，请提前换人或协调延长` : null,
        ...loanSum(c, l).ids.flatMap(i => (q => tempNotes(S, q, without(q, t => t.loanId === l.id, last), c.today).map(k => `${q.name}：${k}`))(c.s.people[i]))
      ]
    };
  },
  run: x => {
    const l = loanOf(x, x.p), S = x.S, last = x.p.last ?? yesterday(x.c), none = last < l.from, end = l.to, ids = loanSum(x.c, l).ids, t = loanText(S, { ...l, ...pickOf(l) });
    for (const id of ids) stop(x.s.people[id], (x.s.people[id].temps || []).filter(k => k.loanId === l.id).map(k => k.id), last);
    if (none) delete x.s.loans![l.id];
    else {
      l.to = last;
      if (l.steps) l.steps = l.steps.filter(k => k.from <= last);
    }
    x.focus = ids;
    x.link = groupLink(l.fromId);
    x.title = none ? `已取消借调：${t}` : `已结束借调：最后一天 ${S.date(last)}`;
    if (!none) x.line(t);
    bothSides(x, l.fromId, l.groupId, B.max(l.from, B.addDays(last, 1))!, end);
    if (ids.length) x.line(`${S.join(ids.map(i => S.person(i)), 3)}恢复长期安排`, 1);
    x.log('loan', l.id, none ? `取消借调：${t}` : `提前结束借调：${t}，最后一天 ${S.date(last)}`);
    tellHeads(x, [l.fromId, l.groupId], none ? `借调已取消：${t}` : `借调提前到 ${S.date(last)}结束：${t}`, groupLink(l.groupId));
    x.tell(ids, `对${S.group(l.groupId)}的支援${none ? '已取消' : `到 ${S.date(last)}为止`}`, null);
  }
});

/* ---------- 旧的“请假记借调” ---------- */
/** 2.2.0 以前用请假原因写“借调”的：只扣人，调入的组不加人。还没结束的保持原样，等人核对去向 */
export const oldLoan = (l: Leave, today: Day): boolean => l.to >= today && l.why.includes('借调');
export const leaveTurn = def('leave.turn', {
  in: {
    personId: must(ref('people')),
    leaveId: must(text(100)),
    /** 从哪天起按新的算。这天以前仍是原来的请假记录 */
    on: fill(day, '请选择切换日'),
    to: fill(day),
    how: fill(oneOf('支援组', '看板外工作'), '请选择去向'),
    groupId: ref('groups'),
    name: text(40),
    ratio: fill(num(5, 100), '请填写每天投入')
  },
  name: '转为借调或工作占用',
  need: 3,
  groups: (c, p) => [homes(c, p.personId)],
  gate: (c, p) => (l => (!l ? '该请假记录已不存在，请刷新页面后重试' : l.to < c.today ? '该请假已结束' : null))(c.s.people[p.personId].leaves.find(l => l.id === p.leaveId)),
  form: (c, p, S) => {
    const q = c.s.people[p.personId], l = q.leaves.find(k => k.id === p.leaveId)!;
    return {
      title: `转换原有借调记录：${q.name}`,
      now: [`原记录：${S.range(l.from, l.to)}请假（${l.why}），期间不计入任何组的人力`],
      vals: { on: B.max(l.from, c.today), to: l.to, how: null as '支援组' | '看板外工作' | null, groupId: null as Id | null, name: '', ratio: q.max, reason: '' },
      opts: { least: B.max(l.from, c.today)!, max: q.max, groups: B.list(c.s.groups).filter(g => !homes(c, q.id).includes(g.id)).map(g => ({ id: g.id, name: g.name })) },
      note: '切换日以前保留原记录，切换日起按新的登记计算'
    };
  },
  check: (c, p, S) => {
    const q = c.s.people[p.personId], l = q.leaves.find(k => k.id === p.leaveId)!, from = homes(c, q.id);
    const errors: Err[] = [
      spanErr(c, S, p.on, p.to),
      p.on && (p.on < c.today || p.on < l.from) ? err('on', `切换日最早为 ${S.date(B.max(l.from, c.today))}`) : null,
      p.on && p.on > B.addDays(l.to, 1) ? err('on', '切换日不能晚于原记录结束的次日') : null,
      p.how === '支援组' && !p.groupId ? err('groupId', '请选择支援的组') : null,
      p.how === '看板外工作' && !str(p.name) ? err('name', '请填写支援的项目') : null,
      p.ratio && p.ratio > q.max ? err('ratio', `每天最多投入 ${q.max}%`) : null
    ];
    if (errors.some(Boolean) || p.how !== '支援组' || !p.ratio) return { errors };
    const [k] = moves(q, p.groupId!, { add: p.ratio }, [p.on!, p.to!], from.map(groupId => ({ groupId })), { lend: true }).filter(m => m.short > 0);
    return { errors: [k ? err('ratio', `${S.range(k.from, k.to)}最多可调出 ${p.ratio - k.short}%`) : null] };
  },
  run: x => {
    const { p, S } = x, q = x.s.people[p.personId], l = q.leaves.find(k => k.id === p.leaveId)!, old = S.range(l.from, l.to), from = homes(x.c, q.id);
    if (p.on <= l.from) q.leaves = q.leaves.filter(k => k !== l);
    else l.to = B.addDays(p.on, -1);
    if (p.how === '支援组') {
      const list = moves(q, p.groupId!, { add: p.ratio }, [p.on, p.to], from.map(groupId => ({ groupId })), { lend: true });
      const loan: Loan | null = from.length === 1 ? { id: x.id('ln'), fromId: from[0], groupId: p.groupId!, from: p.on, to: p.to, count: 1, ratio: p.ratio, on: x.today, by: x.by } : null;
      if (loan) (x.s.loans ||= {})[loan.id] = loan;
      q.temps = [...(q.temps || []), ...temper(list, p.groupId!, { on: x.today, by: x.by, ...loan ? { loanId: loan.id } : {} }, () => x.id('tm'))];
      tellHeads(x, [p.groupId!, ...from], `${q.name}在 ${S.range(p.on, p.to)}支援${S.group(p.groupId!)}，每天 ${p.ratio}%`, personLink(q.id));
    } else {
      const id = x.id('O');
      x.s.others[id] = { id, name: str(p.name), personId: q.id, groupId: from.length === 1 ? from[0] : null, count: 1, ratio: p.ratio, from: p.on, to: p.to };
    }
    x.focus = [q.id];
    x.link = personLink(q.id);
    x.title = `已转换：${q.name}，${S.range(p.on, p.to)}${p.how === '支援组' ? `支援${S.group(p.groupId!)}` : `支援“${str(p.name)}”`}，每天 ${p.ratio}%`;
    x.line(p.on <= l.from ? `原请假记录（${old}）由新登记取代` : `原请假记录保留到 ${S.date(B.addDays(p.on, -1))}`, 1);
    x.tell(q.id, `${S.range(p.on, p.to)}支援${p.how === '支援组' ? S.group(p.groupId!) : `“${str(p.name)}”`}，每天投入 ${p.ratio}%`, x.link);
    x.log('person', q.id, `将${q.name}的借调记录（${old}）转为${p.how === '支援组' ? `支援${S.group(p.groupId!)}` : `看板外工作“${str(p.name)}”`}，${S.date(p.on)}起`);
  }
});
