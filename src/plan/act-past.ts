// 更正已经发生的事。三种：
// 更正记录（past.fix）改任务的实际开始日、完成日，请假和需求外工作的起止日、人数、投入，动到的每一天重算；
// 更正历史安排（past.plan）、更正实际投入（past.real）只换每天的人力记录，今天起的安排、任务剩余、合入和发布都不动。
// 管理员能更正全部，开发经理要由管理员指定过管理范围、动到的每个组都在里面。都要写原因。
import { err, evenly, spanErr } from './act-base.ts';
import { V, headsTold, mayRewrite } from './act.ts';
import * as B from './base.ts';
import type { Calc } from './calc.ts';
import { groupsFrom, joinsOf, sharesOn } from './crew.ts';
import { now, type Need } from './ctx.ts';
import { day, fill, flag, id as ref, list, must, num, obj, text as str, word } from './fields.ts';
import { capNear, editPlan, editPool, editReal, groupsHit, NOBODY, type Edits, type PlanAsk, type RealAsk } from './past.ts';
import { def, type Args } from './registry.ts';
import { notWork, pdOf, wordsOf, workOf } from './report.ts';
import { say, type Say } from './say.ts';
import type { Day, FieldError, FrozenItem, FrozenRow, Id, Leave, Link, Other, Past, Person, Run, Seg, State, Task } from './types.ts';
import { exec } from './act-exec.ts';

/** 手上有多少天的人力记录：更早的只能看，不能按人改 */
const NEAR = 400;
const VALUES = { startedOn: day, doneOn: day, from: day, to: day, count: num(0, 99), ratio: num(5, 100) };
type Values = Args<typeof VALUES>;
type Key = keyof typeof VALUES;
type Which = { kind: 'task' | 'leave' | 'other'; id: Id; personId?: Id | null };
const FIELDS: Record<Which['kind'], Partial<Record<Key, string>>> = {
  task: { startedOn: '实际开始日', doneOn: '实际完成日' },
  leave: { from: '开始日期', to: '结束日期' },
  other: { from: '开始日期', to: '结束日期', count: '人数', ratio: '每天投入' },
};
type DayKey = Exclude<Key, 'count' | 'ratio'>;
const isDay = (key: Key): key is DayKey => key !== 'count' && key !== 'ratio';
const keysOf = (kind: Which['kind']) => (Object.keys(VALUES) as Key[]).filter((key) => FIELDS[kind][key]);
type Found = { kind: 'task'; it: Task } | { kind: 'leave'; it: Leave } | { kind: 'other'; it: Other };
const find = (s: State, p: Which): Found | null => {
  if (p.kind === 'task') {
    const it = B.pick(s.tasks, p.id);
    return it ? { kind: p.kind, it } : null;
  }
  if (p.kind === 'other') {
    const it = B.pick(s.others, p.id);
    return it ? { kind: p.kind, it } : null;
  }
  const it = B.pick(s.people, p.personId)?.leaves.find((l) => l.id === p.id);
  return it ? { kind: p.kind, it } : null;
};
/** 能更正的那几个数，现在是多少 */
const valuesOf = (q: Found): Values => (
  q.kind === 'task' ? { startedOn: q.it.startedOn, doneOn: q.it.doneOn }
    : q.kind === 'leave' ? { from: q.it.from, to: q.it.to }
    : { from: q.it.from, to: q.it.to, count: q.it.count, ratio: q.it.ratio }
);
const nameOf = (c: Calc, sy: Say, p: Which): string => (
  p.kind === 'task' ? sy.taskFull(p.id) : p.kind === 'other' ? c.s.others[p.id].name : `${sy.person(p.personId)}的请假`
);
const text = (sy: Say, key: Key, v: string | number | null | undefined) => (
  v === null || v === undefined ? '未填写' : key === 'ratio' ? `${v}%` : key === 'count' ? `${v} 人` : sy.date(String(v))
);
/** 填了、和现在不一样的那几个。 */
const changedOf = (kind: Which['kind'], old: Values, to: Values) => keysOf(kind).filter(
  (key) => to[key] !== undefined && to[key] !== old[key]
);
const span = (kind: Which['kind'], v: Values) => (
  kind === 'task' ? [v.startedOn ?? null, v.doneOn ?? null] : [v.from ?? null, v.to ?? null]
);

/** 改了起止日，投入的那几段跟着：超出去的裁掉，不够的把头尾那段接上。 */
function reach(segs: Seg[], from: Day, to: Day | null): Seg[] {
  const kept = segs.filter((g) => !(g.to && g.to < from) && !(to && g.from > to)).map((g) => ({ ...g }));
  const list = kept.length ? kept : segs.slice(-1).map((g) => ({ ...g }));   // 整个挪到另一段日子：人和投入照最后那一段
  if (list.length) {
    list[0].from = from;
    if (to) list[list.length - 1].to = to;
    for (const g of list) exec.trimPart(g, g.from, g.to);
  }
  return list;
}
function fixTask(s: State, t: Task, startedOn: Day, doneOn: Day | null) {
  const was = { startedOn: t.startedOn, doneOn: t.doneOn };
  t.segs = reach(t.segs, startedOn, doneOn);
  // 没更新过剩余的，剩余从开始那天算起；更新过的以更新的为准
  if (t.leftFrom === was.startedOn) t.leftFrom = startedOn;
  t.startedOn = startedOn;
  if (!doneOn || doneOn === was.doneOn) return;
  t.doneOn = doneOn;
  const round = B.list(s.rounds).filter((r) => r.testId === t.id).pop();
  if (round && round.on === was.doneOn) round.on = doneOn;
}

/** 不归他更正时说的话。组都在他的范围里就是空 */
const notYours = (me: Person | null, sy: Say, gids: readonly Id[]): string | null => {
  if (mayRewrite(me, gids)) return null;
  if (!me?.roles.includes('开发经理')) return '历史记录由管理员，或管理相关组的开发经理更正';
  if (me.scope === undefined) return '管理员尚未指定你管理哪些组，暂不能更正历史记录';
  const out = gids.filter((g) => !mayRewrite(me, [g]));
  return out.length ? `${say.join(out.map((g) => sy.group(g)), 3)}不在你的管理范围内，请由管理员更正` : '相关人员当时不在任何组，请由管理员更正';
};
/** 改起止日期、数值会动到今天以前的哪几天 */
const daysHit = (c: Calc, kind: Which['kind'], old: Values, to: Values): Day[] => {
  const days = (v: Values): Day[] => { const [f, t] = span(kind, v); return f ? c.cal.range(f, B.min(t ?? c.today, B.addDays(c.today, -1))) : []; };
  const was = days(old), will = days(to);
  return changedOf(kind, old, to).some((key) => !isDay(key))
    ? B.uniq([...was, ...will]).sort()
    : [...was.filter((d) => !will.includes(d)), ...will.filter((d) => !was.includes(d))].sort();
};
/** 配合测试跟着测试走，日子原来一样的一起改 */
const mates = (s: State, t: Task, startedOn: Day | null): Task[] => (
  t.phase !== '测试' ? [] : B.list(s.tasks).filter((k) => k.phase === '配合测试' && k.after.includes(t.id) && k.startedOn === startedOn)
);
const groupsOf = (s: State, q: Found, personId?: Id | null): Id[] => {
  if (q.kind === 'task') return B.uniq([q.it, ...mates(s, q.it, q.it.startedOn)].flatMap((t) => [t.groupId, ...t.segs.map((g) => g.groupId)].flatMap((g) => g ?? [])));
  const p = B.pick(s.people, q.kind === 'other' ? q.it.personId : personId), at = p ? B.uniq([...sharesOn(p, q.it.from).keys(), ...sharesOn(p, q.it.to).keys()]) : [];
  return B.uniq([...q.kind === 'other' && q.it.groupId ? [q.it.groupId] : [], ...q.kind === 'leave' || !q.it.groupId ? at.length || !p ? at : groupsFrom(p, s.today) : []]);
};

export const pastFix = def('past.fix', {
  in: {
    kind: must(word('task', 'leave', 'other')),
    id: must(str(100)),
    /** 请假是谁的 */
    personId: ref('people'),
    fields: fill(obj(VALUES), '请填写更正后的内容')
  },
  name: '更正记录',
  need: 4,
  deny: (c, p, me, sy) => { const q = find(c.s, p); return q && notYours(me, sy, groupsOf(c.s, q, p.personId)); },
  gate: (c, p) => {
    const old = find(c.s, p);
    if (!old) return '要更正的记录已不存在，请刷新页面后重试';
    if (old.kind === 'task') return old.it.startedOn ? null : '任务尚未开始，没有可更正的日期';
    return old.it.from > c.today ? '尚未开始，请直接调整' : null;
  },
  form: (c, p, sy) => {
    const q = find(c.s, p)!,                                       // gate 拦过没有的
      old = valuesOf(q),
      keys = keysOf(p.kind).filter((key) => (old[key] ?? null) !== null && !(key === 'count' && q.kind === 'other' && q.it.personId));
    return {
      title: `更正记录：${nameOf(c, sy, p)}`,
      now: keys.map((key) => `当前${FIELDS[p.kind][key]}：${text(sy, key, old[key])}`),
      vals: {
        kind: p.kind,
        id: p.id,
        ...p.personId ? { personId: p.personId } : {},
        fields: Object.fromEntries(keys.map((key) => [key, old[key]])) as Values,
        reason: ''
      },
      opts: { fields: keys.map((key) => ({ key, name: FIELDS[p.kind][key] })) },
      note: '更正涉及的每个工作日都会重新计算人力，原记录保留可查'
    };
  },
  check: (c, p, sy) => {
    const q = find(c.s, p)!, old = valuesOf(q), { fields } = p, onePerson = q.kind === 'other' && !!q.it.personId;
    if (!fields) return { errors: [err('fields', '请填写更正后的内容')] };
    const extra = (Object.keys(fields) as Key[]).find((key) => fields[key] !== undefined && !FIELDS[p.kind][key]);
    if (extra) return { errors: [err('fields', `不能更正“${extra}”`)] };
    const keys = changedOf(p.kind, old, fields), [from, to] = span(p.kind, { ...old, ...fields });
    const dayErr = (key: DayKey): FieldError | null => {
      const on = fields[key];
      if (p.kind === 'task' && !old[key]) return err(`fields.${key}`, '任务尚未完成，不能更正实际完成日');
      return V.date(on, `fields.${key}`) ?? (on && on > c.today ? err(`fields.${key}`, `${FIELDS[p.kind][key]}不能晚于今日`) : null);
    };
    const errors = [
      ...keys.map((key) => (
        isDay(key) ? dayErr(key)
          : key === 'count' ? onePerson ? err('fields.count', '已选择具体人员，不能更正人数') : V.pos(fields.count, 'fields.count', '请填写人数', 99)
          : V.ratio(fields.ratio, 'fields.ratio')
      )),
      keys.length ? null : err('fields', '内容未变化，请填写更正后的内容'),
    ];
    if (errors.some(Boolean)) return { errors };
    const order = p.kind === 'task' ? (to && from && from > to ? err('fields.doneOn', '实际完成日不能早于实际开始日') : null) : spanErr(c, sy, from, to);
    if (order) return { errors: [{ ...order, field: order.field === 'to' ? 'fields.to' : order.field }] };
    const hit = daysHit(c, p.kind, old, { ...old, ...fields }), none = hit.filter((d) => !now().past?.[d] && d >= B.addDays(c.today, -NEAR));
    return {
      errors,
      needReason: '请填写更正原因',
      warnings: [none.length ? `${none.length === hit.length ? '更正涉及的日期' : `其中 ${none.length} 个工作日`}没有人力记录，人力投入不会变化` : null]
    };
  },
  run: x => {
    const p = x.p,
      s = x.s,
      q = find(s, p)!,
      old = valuesOf(find(x.c.s, p)!),
      keys = changedOf(p.kind, old, p.fields),
      name = nameOf(x.c, x.S, p),
      next: Values = { ...old, ...p.fields };
    if (q.kind === 'task') {
      const t = q.it, from = next.startedOn!, to = next.doneOn ?? null;   // gate 拦过没开始的，check 拦过清空的
      for (const k of mates(s, t, old.startedOn ?? null)) fixTask(s, k, from, k.doneOn && k.doneOn === old.doneOn ? to : k.doneOn);
      fixTask(s, t, from, to);
      x.focus = t.people;
      x.link = { kind: 'task', id: t.id };
      x.tell(
        [t.ownerId, ...t.people, ...headsTold(s, t.groupId)],
        `任务的实际日期已更正：${name}，${keys.filter(isDay).map((key) => `${FIELDS.task[key]}改为 ${x.S.date(next[key])}`).join('，')}`,
        x.link
      );
    } else {
      const { from, to, count, ratio } = p.fields;
      if (from) q.it.from = from;
      if (to) q.it.to = to;
      if (q.kind === 'other') {
        q.it.count = count ?? q.it.count;
        q.it.ratio = ratio ?? q.it.ratio;
        // 按总工作量登记的：只改日子就重新平摊，直接改人数或投入就不再按总数算
        if (keys.includes('count') || keys.includes('ratio')) delete q.it.pd;
        else if (q.it.pd) Object.assign(q.it, evenly(q.it.pd, x.c.cal.range(q.it.from, q.it.to).length));
      }
      const who = q.kind === 'leave' ? p.personId ?? null : q.it.personId,
        groupId = q.kind === 'leave' ? B.pick(s.people, p.personId)?.groupId ?? null : q.it.groupId,
        at: Link | null = who ? { kind: 'person', id: who } : groupId ? { kind: 'group', id: groupId } : null;
      x.focus = who ? [who] : [];
      x.link = at;
      x.tell(
        [who, ...headsTold(s, groupId)],
        `${p.kind === 'leave' ? `${name}记录` : `需求外工作“${name}”`}已更正：${x.S.range(q.it.from, q.it.to)}`,
        at
      );
    }
    x.title = `已更正记录：${name}`;
    const lines = keys.map((key) => `${FIELDS[p.kind][key]}：${text(x.S, key, old[key])} → ${text(x.S, key, p.fields[key])}`);
    lines.forEach((line) => x.line(line));
    x.again = daysHit(x.c, p.kind, old, next);
    if (x.again.length) x.line(`${x.S.range(x.again[0], x.again.at(-1)!)}共 ${x.again.length} 个工作日的人力记录重新计算`, 9);
    x.log(p.kind === 'leave' ? 'person' : p.kind, p.kind === 'leave' && p.personId ? p.personId : p.id, `更正${name}：${lines.join('，')}`, {
      demandId: q.kind === 'task' ? q.it.demandId : null,
      // 变更记录人人看得到，请假的原因不写进去
      ...p.kind === 'leave' ? { reason: '' } : {}
    });
  },
});

/* ---------- 更正每天的人力记录 ---------- */

const kept = (): Past => { const { past = {}, older } = now(); return older ? { ...older, ...past } : past; };
const firstOn = (): Day | undefined => now().first ?? Object.keys(kept()).sort()[0];
const SPAN = {
  personIds: list(ref('people'), 200),
  from: fill(day, '请选择开始日期'),
  to: fill(day, '请选择结束日期')
};
type Span = { personIds?: Id[] | null; from?: Day | null; to?: Day | null };
const SAME: FieldError = { field: null, text: '所选期间的记录已与填写内容一致，无需更正', soft: true };
/** 一次最多更正这么多天：再长的，读和存都太重 */
const MOST = 366;
const longer = (from: Day, to: Day) => (Date.parse(to) - Date.parse(from)) / 86400000 >= MOST;
/** 手上只有近一段记录，这次更正用得到的要按它去取。往前多取两个月：“恢复在岗”要照邻近的上限 */
export const needOf = ({ personIds, from, to }: Span): Need | null => (
  B.isDate(from) && B.isDate(to) && from <= to && !longer(from, to) ? { from: B.addDays(from, -60), to, ids: B.uniq(personIds ?? []).sort() } : null
);
/** 还没取到：写给人看的话。这时什么都不算，免得只改了手上有的那一半 */
export const waitFor = (p: Span): string | null => { const need = needOf(p); return need && (now().awaiting?.(need) ?? null); };
/** 选的这段里有记录的工作日 */
const daysIn = (c: Calc, p: Span): Day[] => {
  const { from, to } = p, past = kept();
  return from && to && from <= to && !waitFor(p) ? c.cal.range(from, to).filter((d) => d < c.today && past[d]) : [];
};
const spanBad = (c: Calc, sy: Say, p: Span): (FieldError | null)[] => {
  const { from, to } = p, first = firstOn()!;
  if (!from || !to) return [from ? null : err('from', '请选择开始日期'), to ? null : err('to', '请选择结束日期')];
  const wait = waitFor(p);
  if (wait) return [{ ...err(null, wait), soft: true }];
  return [
    to >= from && longer(from, to) ? err('to', '一次最多更正一年，请分段办理') : null,
    to < from ? err('to', '结束日期不能早于开始日期') : to >= c.today ? err('to', '只能更正今天以前的记录') : null,
    from < first ? err('from', `可更正的记录从 ${sy.date(first)}开始`) : null,
    to >= from && from >= first && to < c.today && !daysIn(c, p).length ? err('from', '所选期间没有人力记录') : null
  ];
};
const spanOf = (c: Calc, p: Span) => ({ from: p.from ?? p.to ?? c.cal.prev(c.today), to: p.to ?? p.from ?? c.cal.prev(c.today) });
const peopleOf = (c: Calc) => B.list(c.s.people).filter((q) => joinsOf(q).length || q.max > 0).map((q) => ({ id: q.id, name: q.name, sub: q.active ? c.s.groups[q.groupId ?? '']?.name ?? '' : '已停用' }));
const groupList = (c: Calc) => B.list(c.s.groups).map((g) => ({ id: g.id, name: g.name, counted: g.mode === '人数' }));
/** 还没填到能看出动了哪几个组：先看这些人当时、现在在哪些组。一个人都没选的，有范围就能打开 */
const denied = (c: Calc, me: Person | null, sy: Say, p: Span, hit: Id[], more: Id[] = []): string | null => {
  const ids = p.personIds ?? [], past = kept();
  if ((!ids.length && !more.length || waitFor(p)) && me?.scope !== undefined && me.roles.includes('开发经理')) return null;
  return notYours(me, sy, hit.length ? hit : B.uniq([...more, ...ids.flatMap((id) => {
    const then = B.uniq(daysIn(c, p).flatMap((d) => Object.keys(past[d].people[id]?.share ?? {})));
    return then.length ? then : groupsFrom(c.s.people[id], c.today);
  })]));
};

export interface Diff { who: string; what?: string; days: string; was: string; now: string }
export interface Total { name: string; was: number; now: number }
/** 连着几个工作日变得一样的合成一段 */
function diffsOf(c: Calc, sy: Say, edits: Edits, cells: (d: Day) => { id: string; who: string; what?: string; was: string; now: string }[]): Diff[] {
  const out: (Diff & { from: Day; to: Day })[] = [], open = new Map<string, Diff & { from: Day; to: Day }>();
  for (const d of Object.keys(edits).sort()) for (const { id, ...cell } of cells(d)) {
    if (cell.was === cell.now) continue;
    const had = open.get(id);
    if (had && had.was === cell.was && had.now === cell.now && c.cal.prev(d) === had.to) had.to = d;
    else {
      const one = { ...cell, days: '', from: d, to: d };
      out.push(one);
      open.set(id, one);
    }
  }
  return out.map(({ from, to, ...diff }) => ({ ...diff, days: sy.range(from, to) }));
}
type Cells = (row: FrozenRow | undefined) => [groupId: Id, n: number][];
/** 选中的这些人（这个组）在这段日子里合计多少，和月、季、年各变化多少 */
function totalsOf(c: Calc, sy: Say, edits: Edits, days: readonly Day[], each: (d: Day, after: boolean) => [Id, number][]): { sums: Total[]; spans: string[] } {
  const all = new Map<Id, [number, number]>(), by = new Map<string, Map<Id, number>>();
  for (const d of days) {
    const [y, m] = d.split('-').map(Number), names = [`${y} 年 ${m} 月`, `${y} 年第 ${Math.ceil(m / 3)} 季度`, `${y} 年度`];
    for (const after of [false, true]) for (const [g, n] of each(d, after)) {
      B.ensure(all, g, (): [number, number] => [0, 0])[after ? 1 : 0] += n;
      if (edits[d]) for (const name of names) { const at = B.ensure(by, name, () => new Map<Id, number>()); at.set(g, (at.get(g) || 0) + (after ? n : -n)); }
    }
  }
  const nameOf = (g: Id) => (g ? sy.group(g) : '未计入任何组'), signed = (n: number) => `${n > 0 ? '增加' : '减少'} ${pdOf(Math.abs(n))} 人天`, same = new Map<string, string[]>();
  // 先各月，再季度、年度
  const rank = (name: string) => (name.endsWith('年度') ? 2 : name.endsWith('季度') ? 1 : 0);
  for (const [name, m] of [...by].sort(([p], [q]) => rank(p) - rank(q))) {
    const parts = [...m].filter(([, n]) => pdOf(n)).map(([g, n]) => `${nameOf(g)}${signed(n)}`), sum = B.sum([...m.values()]);
    if (parts.length) B.ensure(same, `${parts.join('、')}${parts.length > 1 ? `，合计${pdOf(sum) ? signed(sum) : '不变'}` : ''}`, () => []).push(name);
  }
  const sums = [...all].map(([g, [was, now]]) => ({ name: nameOf(g), was: pdOf(was), now: pdOf(now) })).filter((x) => x.was || x.now);
  return {
    sums: sums.length > 1 ? [...sums, { name: '合计', was: pdOf(B.sum([...all.values()], ([n]) => n)), now: pdOf(B.sum([...all.values()], ([, n]) => n)) }] : sums,
    spans: [...same].map(([text, names]) => `${names.join('、')}：${text}`)
  };
}
const NOTHING = { diffs: [] as Diff[], sums: [] as Total[], spans: [] as string[] };
const rowAt = (edits: Edits, past: Past, id: Id) => (d: Day, after: boolean) => (after ? edits[d]?.data : undefined)?.people[id] ?? past[d]?.people[id];
/** 回执和记录：换了什么、合计怎么变 */
function tellPast(x: Run, title: string, diffs: Diff[], { sums, spans }: { sums: Total[]; spans: string[] }): void {
  x.title = title;
  diffs.slice(0, 12).forEach((d) => x.line(`${[d.who, d.what].filter(Boolean).join('，')}，${d.days}：${d.was} → ${d.now}`));
  if (diffs.length > 12) x.line(`另有 ${diffs.length - 12} 项变化`);
  if (sums.length) x.line(`期间合计：${sums.map((t) => `${t.name} ${t.was} → ${t.now} 人天`).join('，')}`, 2);
  spans.forEach((t) => x.line(t, 2));
  x.line('今天起的安排、任务剩余工作量和发布记录不变，原记录保留可查', 9);
}
/** 每个人各记一条、各告诉一次：本人，和动到的那几个组的组长 */
function sayEach(x: Run, word: string, diffs: Diff[], ids: readonly Id[], groups: readonly Id[], quiet: boolean): void {
  for (const id of ids) {
    const mine = diffs.filter((d) => d.who === x.S.person(id)).map((d) => `${d.what ? `${d.what}，` : ''}${d.days}：${d.was} → ${d.now}`);
    if (!mine.length) continue;
    const text = `${mine.slice(0, 3).join('；')}${mine.length > 3 ? `；另有 ${mine.length - 3} 项` : ''}`, link: Link = { kind: 'person', id };
    // 变更记录人人看得到，请假的原因不写进去
    x.log('person', id, `${word}：${x.S.person(id)}，${text}`, quiet ? { reason: '' } : {});
    x.tell(B.uniq([id, ...groups.flatMap((g) => headsTold(x.s, g))]), `${word}：${x.S.person(id)}，${text}`, link);
  }
  if (ids.length === 1) x.link = { kind: 'person', id: ids[0] };
}

/* ───── 历史安排：约定、请假、在不在职，按人数的组几个人 ───── */

const WHATS = ['投入', '请假', '在岗', '离岗', '人数'] as const;
const PLAN = {
  what: word(...WHATS),
  ...SPAN,
  /** 各组每天的投入，写全 */
  shares: list(obj({ groupId: must(ref('groups')), ratio: must(num(0, 100)) }), 30),
  /** 恢复在岗时每天的投入上限。没写就照邻近的记录 */
  max: num(5, 100),
  /** 按人数管理的组 */
  groupId: ref('groups'),
  count: num(0, 999)
};
type PlanArgs = Args<typeof PLAN>;
const askOf = (p: PlanArgs): PlanAsk => ({
  what: p.what === '人数' || !p.what ? '投入' : p.what,
  shares: p.shares?.length && p.what !== '请假' && p.what !== '离岗' ? Object.fromEntries(p.shares.map((r) => [r.groupId, r.ratio])) : null,
  max: p.max
});
const planEdits = (c: Calc, p: PlanArgs): Edits => {
  const days = daysIn(c, p);
  if (p.what === '人数') return p.groupId && p.count != null ? editPool(kept(), days, p.groupId, p.count) : {};
  const ask = askOf(p);
  return !p.personIds?.length || (ask.what === '投入' && !ask.shares) ? {} : editPlan(kept(), days, p.personIds, ask);
};
/** 当时各组分多少，写成一句 */
const planText = (sy: Say, row: FrozenRow | undefined, both = false): string => {
  if (!row) return '没有记录';
  const on = Object.entries(row.share ?? {}).filter(([, n]) => n).map(([g, n]) => `${sy.group(g)} ${n}%`).join('、');
  if (row.leave) return both && on ? `请假（${on}）` : '请假';
  if (!row.cap) return '不在岗';
  const sum = B.sum(Object.values(row.share ?? {}));
  return `${on || '未计入任何组'}${row.cap !== 100 && row.cap !== sum ? `（上限 ${row.cap}%）` : ''}`;
};
const planCells: Cells = (row) => {
  let rest = row?.cap ?? 0;
  const out = Object.entries(row?.share ?? {}).map(([g, n]): [Id, number] => { const x = Math.min(n, rest); rest -= x; return [g, x]; });
  return rest ? [...out, ['', rest]] : out;
};
const planSeen = (c: Calc, sy: Say, p: PlanArgs, edits: Edits) => {
  const past = kept(), days = daysIn(c, p), gid = p.groupId;
  if (p.what === '人数') {
    const own = (d: Day, after: boolean) => (after ? edits[d]?.data : undefined)?.groups[gid!]?.own ?? past[d].groups[gid!]?.own ?? 0;
    return {
      diffs: diffsOf(c, sy, edits, (d) => [{ id: gid!, who: sy.group(gid!), was: `${own(d, false) / 100} 人`, now: `${own(d, true) / 100} 人` }]),
      ...totalsOf(c, sy, edits, days, (d, after) => [[gid!, own(d, after)]])
    };
  }
  const ids = p.personIds ?? [];
  return {
    diffs: diffsOf(c, sy, edits, (d) => ids.map((id) => {
      const at = rowAt(edits, past, id), a = at(d, false), b = at(d, true), both = !!a?.leave && !!b?.leave;
      return { id, who: sy.person(id), was: planText(sy, a, both), now: planText(sy, b, both) };
    })),
    ...totalsOf(c, sy, edits, days, (d, after) => ids.flatMap((id) => planCells(rowAt(edits, past, id)(d, after))))
  };
};
/** 这些人在这段日子里最常见的分配：打开、换人换日子时照它填 */
export const sharesThen = (c: Calc, p: Span): { groupId: Id; ratio: number }[] => {
  const past = kept(), seen = new Map<string, number>();
  for (const d of daysIn(c, p)) for (const id of p.personIds ?? []) {
    const l = Object.entries(past[d].people[id]?.share ?? {}).filter(([, n]) => n);
    if (l.length) { const k = JSON.stringify(l); seen.set(k, (seen.get(k) || 0) + 1); }
  }
  const [most] = [...seen].sort(([, a], [, b]) => b - a);
  return most ? (JSON.parse(most[0]) as [Id, number][]).map(([groupId, ratio]) => ({ groupId, ratio })) : [];
};
const noPast = () => (firstOn() ? null : '尚未产生人力记录，记录从次日起自动生成');

export const pastPlan = def('past.plan', {
  in: PLAN,
  name: '更正历史安排',
  need: 4,
  gate: noPast,
  deny: (c, p, me, sy) => denied(c, me, sy, p, groupsHit(planEdits(c, p), kept()), p.what === '人数' && p.groupId ? [p.groupId] : []),
  form: (c, p) => {
    const at = spanOf(c, p);
    return {
      vals: { what: p.what ?? '投入', personIds: p.personIds ?? [], ...at, shares: p.shares ?? (waitFor({ ...p, ...at }) ? null : sharesThen(c, { ...p, ...at })), max: p.max ?? null, groupId: p.groupId ?? null, count: p.count ?? null, reason: '' },
      opts: { people: peopleOf(c), groups: groupList(c), first: firstOn()!, last: B.addDays(c.today, -1) },
      note: '只更正所选期间的人力记录，不改变今天起的安排，也不会移动已记录的投入'
    };
  },
  check: (c, p, sy) => {
    const past = kept(), days = daysIn(c, p), ids = p.personIds ?? [], ask = askOf(p), bad = spanBad(c, sy, p), group = p.groupId ? c.s.groups[p.groupId] : undefined;
    const sum = B.sum(Object.values(ask.shares ?? {})), rows = (id: Id) => days.flatMap((d) => past[d].people[id] ?? []);
    const errors = p.what === '人数' ? [
      !group ? err('groupId', '请选择按人数管理的组') : days.length && !days.some((d) => past[d].groups[group.id]?.own !== undefined) ? err('groupId', `${group.name}在所选期间不按人数管理`) : null,
      p.count == null ? err('count', '请填写当时的人数') : null, ...bad
    ] : [ids.length ? null : err('personIds', '请选择人员'), ...bad];
    if (p.what !== '人数' && ids.length && !bad.some(Boolean)) {
      const twice = (p.shares ?? []).find((r, i, l) => l.findIndex((o) => o.groupId === r.groupId) !== i);
      if (ask.what === '投入' && !sum) errors.push(err('shares', '请填写在各组的每天投入'));
      if (twice) errors.push(err('shares', `${sy.group(twice.groupId)}重复，请合并填写`));
      const away = ask.what === '投入' ? ids.filter((id) => !rows(id).some((r) => r.cap || r.leave)) : [];
      if (away.length) errors.push(err('personIds', `${sy.people(away)}在所选期间没有在岗记录，请改用“恢复在岗”`));
      const lost = ask.what === '在岗' && !p.max ? ids.filter((id) => !capNear(past, id, days[0])) : [];
      if (lost.length) errors.push(err('max', `${sy.people(lost)}没有可参照的记录，请填写每天的投入上限`));
      const over = ask.shares && !away.length && !lost.length ? ids.find((id) => (ask.what === '在岗' ? sum > (p.max || capNear(past, id, days[0])) : rows(id).some((r) => r.cap && sum > r.cap))) : undefined;
      if (over) errors.push(err('shares', `各组合计 ${sum}%，超过${sy.person(over)}当时的投入上限`));
    }
    if (errors.some(Boolean)) return { errors };
    const edits = planEdits(c, p), none = c.cal.range(p.from!, p.to!).length - days.length;
    if (!Object.keys(edits).length) return { errors: [SAME] };
    const work = (ask.what === '请假' || ask.what === '离岗') && p.what !== '人数' ? ids.flatMap((id) => {
      const n = days.filter((d) => past[d].people[id]?.items.some(([key, , , real]) => real && !notWork(c.s, key))).length;
      return n ? [`${sy.person(id)}（${n} 天）`] : [];
    }) : [];
    return {
      needReason: '请填写更正原因',
      warnings: [
        work.length ? `所选期间仍有已记录的投入：${say.join(work, 4)}。投入不会自动清零，请另行核实` : null,
        none ? `其中 ${none} 个工作日没有人力记录，不作更正` : null
      ]
    };
  },
  extra: (c, p, sy, done) => (done ? planSeen(c, sy, p, done.x.edits ?? {}) : NOTHING),
  run: (x) => {
    const { p } = x, edits = planEdits(x.c, p), seen = planSeen(x.c, x.S, p, edits), ids = p.what === '人数' ? [] : p.personIds ?? [], when = x.S.range(p.from, p.to);
    x.edits = edits;
    tellPast(x, `已更正历史安排：${ids.length ? x.S.people(ids) : x.S.group(p.groupId!)}，${when}`, seen.diffs, seen);
    if (ids.length) return sayEach(x, '历史安排已更正', seen.diffs, ids, groupsHit(edits, kept()), p.what === '请假');
    const gid = p.groupId!, text = `${x.S.group(gid)}历史人数已更正：${seen.diffs.map((d) => `${d.days}，${d.was} → ${d.now}`).join('；')}`;
    x.link = { kind: 'group', id: gid };
    x.log('group', gid, text);
    x.tell(headsTold(x.s, gid), text, x.link);
  }
});

/* ───── 实际投入 ───── */

const REAL = {
  ...SPAN,
  rows: list(obj({
    /** 记录里的工作：任务、需求外工作、全量测试。空着的是补登记看板外的工作，要写 name */
    key: str(200),
    name: str(60),
    groupId: ref('groups'),
    /** 每天的投入。空着不变，0 是没有做 */
    ratio: num(0, 100),
    /** 期间每个工作日都记上，不只是原来记着的那几天 */
    all: flag
  }), 50)
};
type RealArgs = Args<typeof REAL>;
type RealRow = NonNullable<RealArgs['rows']>[number];
const asked = (r: RealRow) => r.ratio != null || r.groupId != null || !!r.all;
const freshKey = (i: number) => `new:${i}`;
/** 补登记的工作还没有编号时先占个位 */
const realEdits = (c: Calc, p: RealArgs, keyOf: (i: number, id: Id) => string = freshKey): Edits => {
  const rows = (p.rows ?? []).map((r, i) => ({ r, i })).filter(({ r }) => asked(r) && (r.key || r.name?.trim()));
  return !p.personIds?.length || !rows.length ? {} : editReal(kept(), daysIn(c, p), p.personIds, (id) => rows.map(({ r, i }): RealAsk => (
    r.key ? { key: r.key, groupId: r.groupId, ratio: r.ratio, all: r.all } : { key: keyOf(i, id), groupId: r.groupId, ratio: r.ratio, all: true }
  )));
};
export interface Worked { key: string; name: string; type: string; groupId: Id | null; groups: string; ratio: string; days: number; people: number; state: string }
const STATES = ['未开工', '已记录', '待核实'];
/** 选中的这些人，这段日子记着哪几项工作 */
const worked = (c: Calc, sy: Say, p: Span): Worked[] => {
  const past = kept(), w = wordsOf(c), by = new Map<string, { ratios: number[]; groups: Set<Id>; days: Set<Day>; people: Set<Id>; states: Set<string> }>();
  for (const d of daysIn(c, p)) for (const id of p.personIds ?? []) for (const [key, n, g, real] of past[d].people[id]?.items ?? []) {
    if (notWork(c.s, key)) continue;
    const at = B.ensure(by, key, () => ({ ratios: [], groups: new Set<Id>(), days: new Set<Day>(), people: new Set<Id>(), states: new Set<string>() }));
    at.ratios.push(n);
    at.days.add(d);
    at.people.add(id);
    at.states.add(STATES[real ?? 2]);
    if (g) at.groups.add(g);
  }
  return [...by].map(([key, { ratios, groups, days, people, states }]) => {
    const lo = Math.min(...ratios), hi = Math.max(...ratios), l = [...groups];
    return { key, name: w.work(key), type: workOf(c.s, key).type, groupId: l.length === 1 ? l[0] : null, groups: l.map((g) => sy.group(g)).join('、') || '未计入任何组', ratio: lo === hi ? `${lo}%` : `${lo}%～${hi}%`, days: days.size, people: people.size, state: [...states].join('、') };
  }).sort(B.by((r) => -r.days));
};
/** 能补记上去的：那段日子开着工的任务、登记过的看板外工作，本人的和当时所在组的 */
const couldBe = (c: Calc, p: Span, has: ReadonlySet<string>): { id: string; name: string; sub: string; groupId: Id | null }[] => {
  const { from, to } = p, ids = new Set(p.personIds ?? []), past = kept(), w = wordsOf(c);
  if (!from || !to || !ids.size) return [];
  const at = new Set(daysIn(c, p).flatMap((d) => [...ids].flatMap((id) => Object.keys(past[d].people[id]?.share ?? {}))));
  const tasks = B.list(c.s.tasks).filter((t) => t.startedOn && t.startedOn <= to && (!t.doneOn || t.doneOn >= from) && !has.has(t.id) && (at.has(t.groupId ?? '') || t.people.some((id) => ids.has(id))));
  const others = B.list(c.s.others).filter((o) => o.kind !== '预留' && o.from <= to && o.to >= from && !has.has(o.id) && (o.personId ? ids.has(o.personId) : at.has(o.groupId ?? '')));
  return [...tasks.sort(B.by((t) => !t.people.some((id) => ids.has(id)))), ...others].map((k) => ({ id: k.id, name: w.work(k.id), sub: c.s.groups[k.groupId ?? '']?.name ?? '', groupId: k.groupId }));
};
/** 刚补登记的工作，改之前的数据里还没有 */
const nameIn = (s: State, c: Calc) => { const w = wordsOf(c); return (key: string) => (c.s.others[key] ? w.work(key) : s.others[key]?.name ?? w.work(key)); };
const itemText = (sy: Say, i: FrozenItem | undefined): string => (!i ? '没有投入' : `每天 ${i[1]}%${i[2] ? `，计入${sy.group(i[2])}` : ''}${i[3] === 1 ? '' : `（${STATES[i[3] ?? 2]}）`}`);
const realCells: Cells = (row) => (row?.items ?? []).flatMap(([, n, g, real]): [Id, number][] => (real === 1 ? [[g ?? '', n]] : []));
const realSeen = (c: Calc, sy: Say, p: RealArgs, edits: Edits, nameOf: (key: string) => string) => {
  const past = kept(), ids = p.personIds ?? [];
  return {
    diffs: diffsOf(c, sy, edits, (d) => ids.flatMap((id) => {
      const [a, b] = [false, true].map((after) => new Map((rowAt(edits, past, id)(d, after) ?? NOBODY).items.map((i) => [i[0], i])));
      return [...new Set([...a.keys(), ...b.keys()])].map((key) => ({ id: `${id}|${key}`, who: sy.person(id), what: nameOf(key), was: itemText(sy, a.get(key)), now: itemText(sy, b.get(key)) }));
    })),
    ...totalsOf(c, sy, edits, daysIn(c, p), (d, after) => ids.flatMap((id) => realCells(rowAt(edits, past, id)(d, after)))
      .filter(([, n]) => n))
  };
};

export const pastReal = def('past.real', {
  in: REAL,
  name: '更正实际投入',
  need: 4,
  gate: noPast,
  deny: (c, p, me, sy) => denied(c, me, sy, p, groupsHit(realEdits(c, p), kept())),
  form: (c, p) => ({
    vals: { personIds: p.personIds ?? [], ...spanOf(c, p), rows: p.rows ?? [], reason: '' },
    opts: { people: peopleOf(c), groups: groupList(c), first: firstOn()!, last: B.addDays(c.today, -1) },
    note: '只更正所选期间已记录的投入，不改变任务剩余工作量、完成时间和发布记录'
  }),
  check: (c, p, sy) => {
    const bad = spanBad(c, sy, p), ids = p.personIds ?? [], rows = p.rows ?? [], has = new Set(worked(c, sy, p).map((r) => r.key)), shifts = (key: string) => key.includes(':') && workOf(c.s, key).of;
    const errors = [ids.length ? null : err('personIds', '请选择人员'), ...bad];
    if (errors.some(Boolean)) return { errors };
    rows.forEach((r, i) => {
      const at = `rows.${i}`, fresh = !r.key;
      if (fresh && !r.name?.trim()) errors.push(err(`${at}.name`, '请填写工作内容'));
      else if (!fresh && !has.has(r.key!) && (notWork(c.s, r.key!) || !(B.pick(c.s.tasks, r.key) || B.pick(c.s.others, r.key) || shifts(r.key!)))) errors.push(err(at, '该工作不存在，请重新选择'));
      else if (!fresh && rows.findIndex((o) => o.key === r.key) !== i) errors.push(err(at, '同一项工作只能填写一次'));
      if (fresh || !has.has(r.key!)) {
        if (!r.ratio) errors.push(err(`${at}.ratio`, '请填写每天投入'));
        if (!r.groupId) errors.push(err(`${at}.groupId`, '请选择计入的组'));
      }
    });
    if (!rows.some(asked)) errors.push(err('rows', '请修改至少一项工作的归属或每天投入'));
    if (errors.some(Boolean)) return { errors };
    const edits = realEdits(c, p), past = kept(), none = c.cal.range(p.from!, p.to!).length - daysIn(c, p).length;
    if (!Object.keys(edits).length) return { errors: [SAME] };
    const over = ids.flatMap((id) => {
      const n = Object.entries(edits).filter(([d, { data }]) => {
        const load = (row: FrozenRow | undefined) => B.sum(realCells(row), ([, x]) => x), b = data.people[id];
        return b && load(b) > b.cap && load(b) > load(past[d].people[id]);
      }).length;
      return n ? [`${sy.person(id)}（${n} 天）`] : [];
    });
    return { needReason: '请填写更正原因', warnings: [
      over.length ? `更正后投入超过当天上限：${say.join(over, 4)}，将在人力投入中列出` : null,
      none ? `其中 ${none} 个工作日没有人力记录，不作更正` : null
    ] };
  },
  extra: (c, p, sy, done) => {
    const works = worked(c, sy, p);
    return { works, more: couldBe(c, p, new Set(works.map((r) => r.key))), ...done ? realSeen(c, sy, p, done.x.edits ?? {}, nameIn(done.x.s, c)) : NOTHING };
  },
  run: (x) => {
    const { p } = x, days = daysIn(x.c, p), ids = p.personIds ?? [], made = new Map<string, Id>();
    // 补登记的看板外工作：每人一条，日子都在今天以前
    (p.rows ?? []).forEach((r, i) => {
      if (!r.key) for (const id of ids) {
        const key = x.id('O');
        made.set(`${i}|${id}`, key);
        x.s.others[key] = { id: key, name: r.name!.trim(), personId: id, groupId: r.groupId ?? null, count: 1, ratio: r.ratio!, from: days[0], to: days.at(-1)! };
      }
    });
    const edits = realEdits(x.c, p, (i, id) => made.get(`${i}|${id}`)!), seen = realSeen(x.c, x.S, p, edits, nameIn(x.s, x.c));
    x.edits = edits;
    tellPast(x, `已更正实际投入：${x.S.people(ids)}，${x.S.range(p.from, p.to)}`, seen.diffs, seen);
    sayEach(x, '实际投入已更正', seen.diffs, ids, groupsHit(edits, kept()), false);
  }
});
