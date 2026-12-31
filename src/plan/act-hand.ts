// 跨组转交：把一批工作的责任从一个组交给另一个组。只借人的是借调，见 act-lend.ts。
// 正副组长发起，要对方接收；定过管理范围、两边都在范围里的开发经理可以直接划转。约好日子的，到那天才换，见 hand.ts。
import { act, headsTold, linksAll, mayRewrite, mgrs, standsFor, V } from './act.ts';
import { err, spanErr, str } from './act-base.ts';
import { KIND, linkable, saySaid, trial, unlinked } from './act-work.ts';
import { support, supportErr } from './act-lend.ts';
import { candidates, kit } from './act-team.ts';
import * as B from './base.ts';
import { calcFresh, calcWith, dutyShift, isOpen, type Calc, type Want } from './calc.ts';
import { linkedOn, relaySeat } from './crew.ts';
import { day, fill, flag, id as ref, list as many, map, must, num, obj, text, word as oneOf } from './fields.ts';
import { fixGroup, handFor, handFrom, handGone, handsOf, pending, turn } from './hand.ts';
import { doneBy, dutiesOf, heldFor, partSay, stayTo, worksOf } from './part.ts';
import { def, type Args } from './registry.ts';
import { sayer, type Say, type Tone } from './say.ts';
import type { Day, FieldError, Group, HandItem, Handover, Id, Link, Person, Run, State, Task } from './types.ts';

type Err = FieldError | null;
type Maybe<T> = T | null | undefined;
const link = (id: Id): Link => ({ kind: 'hand', id });
const names = (S: Say, ids: readonly Id[]) => S.join(ids.map(i => S.task(i)), 2);
/** 这张单子叫什么 */
export const handName = (S: Say, h: Pick<Handover, 'fromId' | 'toId' | 'personId'>): string => S.sp(h.personId ? `${S.person(h.personId)} 的工作交接` : `${S.group(h.fromId)}转交${S.group(h.toId)}`);

/* ---------- 哪些能转 ---------- */
/** 一项工作能不能转给这个组。repair：已经完成的，只转以后的返修。why 是不能转的原因 */
const fit = (c: Calc, S: Say, t: Task, toId: Maybe<Id>, direct = false): { repair: boolean; why: string } => {
  const s = c.s, repair = t.state === '已完成', at = handFrom(t, repair), had = handFor(s, t.id), g = B.pick(s.groups, toId);
  const why = t.state === '已取消' ? '任务已取消，仅供查阅'
    : repair && t.phase !== '开发' ? '任务已完成，无需转交'
    : !at ? '待指定负责组，由 SE 分工'
    : t.state === '等分配' && t.reply === null && t.had ? '投入待核实，核实后再转交'
    : t.state === '等分配' && t.phase !== '配合测试' && t.phase !== '设计' && !t.reply ? '尚未接单，由 SE 改派'
    : t.reply?.how === '退回' ? '已退回，由 SE 改派'
    : had && !direct ? had.h.personId ? '已安排人员交接，请先取消' : `正在转交给${S.group(had.h.toId)}，请先取消`
    : !g ? ''
    : at === g.id ? repair ? `后续返修已由${g.name}负责` : `已由${g.name}负责`
    : g.kind !== KIND[t.phase] ? `${g.name}不承担${t.phase}工作`
    // 接收组要先关联这个部件。能维护关联的人、能直接划转的经理也一样，先把关联补上
    : t.componentId && KIND[t.phase] !== 'SE' && !linkable(s, t.componentId, g.kind, null).includes(g.id) ? `${s.components[t.componentId].name}尚未关联${g.name}`
    : '';
  return { repair, why };
};
/** 跟着一起走的：没做完的返修、配合测试。值是跟着哪一条 */
const along = (c: Calc, ids: readonly Id[]): Map<Id, Id> => {
  const set = new Set(ids), out = new Map<Id, Id>(), at = new Set(ids.map(i => c.s.tasks[i].groupId));
  for (const k of B.list(c.s.tasks)) {
    if (set.has(k.id) || !isOpen(k) || !at.has(k.groupId)) continue;
    if (k.phase === '返修' && k.fixOf && set.has(k.fixOf)) out.set(k.id, k.fixOf);
    if (k.phase !== '配合测试') continue;
    const devs = kit.devsOf(c, k);
    if (devs.length && devs.every(d => set.has(d.id))) out.set(k.id, devs[0].id);
  }
  return out;
};
/** 同一条需求里、同一个组已经做完还没发布的开发任务：默认把以后的返修也一起交出去 */
const doneWith = (c: Calc, ids: readonly Id[]): Id[] => {
  const set = new Set(ids), key = (d: Id, g: Maybe<Id>) => `${d}|${g}`, open = new Set(ids.map(i => c.s.tasks[i]).filter(t => isOpen(t) && t.phase === '开发').map(t => key(t.demandId, t.groupId)));
  return B.list(c.s.tasks).filter(t => (
    t.phase === '开发' && t.state === '已完成' && !set.has(t.id) && open.has(key(t.demandId, fixGroup(t))) && !handFor(c.s, t.id)
    && (!t.serves.length || t.serves.some(i => c.live(c.s.targets[i])))
  )).map(t => t.id);
};

/* ---------- 转过去以后大概什么样 ---------- */
/** 一项：到那天预计还剩多少，照接收组的人手排，最早哪天做完，赶不赶得上 */
interface Seen { left: number; end: Day | null; needs: Want[]; tone: Tone; text: string }
/** 要看的一项：转给哪个组、从哪天起 */
interface Ask { t: Task; toId: Id; on: Day }
const foresee = (c: Calc, S: Say, l: readonly Ask[]): Map<Id, Seen> => {
  const out = new Map<Id, Seen>(), left = (k: Ask) => c.leftNow(k.t, k.on), go = l.filter(k => k.t.phase !== '配合测试' && isOpen(k.t) && left(k) > 0);
  const cc = go.length ? calcWith(c, go.map(k => ({
    ...k.t, groupId: k.toId, phase: k.t.phase === '测试' ? '测试' as const : '开发' as const, state: '等分配' as const, people: [], count: 0, ownerId: null, ratios: undefined, reply: null, plan: null,
    pd: left(k), left: left(k), leftFrom: null, startedOn: null, startOn: B.max(k.t.startOn, k.on), segs: k.t.segs.map(g => (g.to ? g : { ...g, to: c.cal.prev(k.on) }))
  }))) : c;
  const end = new Map(go.length ? trial(cc, go.map(k => k.t.id), [], c).map(q => [q.id, q.can ? q.end : null]) : []);
  for (const k of l) {
    if (k.t.phase === '配合测试') out.set(k.t.id, { left: 0, end: null, needs: [], tone: 'idle', text: '随开发任务转交' });
    else if (!isOpen(k.t)) out.set(k.t.id, { left: 0, end: null, needs: [], tone: 'idle', text: '仅转交后续返修，不增加当前工作量' });
    else if (!left(k)) out.set(k.t.id, { left: 0, end: null, needs: [], tone: 'idle', text: k.t.pd ? '预计届时已完成，不再转交' : '工作量待估' });
    else {
      const on = end.get(k.t.id) ?? null, q = saySaid(S, c, k.t, on);
      out.set(k.t.id, { left: left(k), end: on, needs: q.needs, tone: !on ? 'warn' : q.tone, text: on ? S.sp(`预计最早 ${q.text}`.replace('最早最早', '最早')) : '接收组暂无可用人力，预计完成日待定' });
    }
  }
  return out;
};
/** 各班次受多大影响：几项、几项赶不上 */
const byShift = (c: Calc, S: Say, rows: readonly { taskId: Id; see?: Seen }[]) => {
  const { tasks, targets } = c.s, m = new Map<Id, { n: number; late: number }>();
  for (const r of rows) {
    const needs = r.see?.needs ?? [];
    for (const i of B.uniq(tasks[r.taskId].serves.flatMap(k => dutyShift(targets[k]) ?? []))) {
      const k = B.ensure(m, i, () => ({ n: 0, late: 0 }));
      k.n++;
      if (needs.some(w => w.shiftId === i && w.ok === false)) k.late++;
    }
  }
  return [...m].sort(([a], [b]) => (c.shift[a].release < c.shift[b].release ? -1 : 1)).map(([id, { n, late }]) => ({
    id, name: S.shift(id, 'date'), tone: (late ? 'bad' : 'idle') as Tone, text: S.sp(late ? `${n} 项工作，其中 ${late} 项预计晚于截止日` : `${n} 项工作`)
  }));
};
const SPAN = 20;
/** 接收组往后 20 个工作日装不装得下：已经确认要转进来的算进去，还没确认的单列 */
export const handRoom = (c: Calc, S: Say, gid: Id, from: Day): { text: string; short: boolean } => {
  const days = c.cal.range(c.cal.from(from), c.cal.add(c.cal.from(from), SPAN - 1)).map(d => c.gday(gid, d)), sum = (f: (d: typeof days[number]) => number) => B.sum(days, f) / 100;
  const cap = sum(d => d.cap), used = sum(d => d.used - B.sum(d.items, i => (i.moved ? i.ratio : 0)));
  const of = (state: HandItem['state']) => B.sum(handsOf(c.s).filter(h => h.toId === gid && !h.personId).flatMap(h => h.items.filter(i => i.state === state && !i.repair && !handGone(c.s, h, i)).map(i => c.leftNow(c.s.tasks[i.taskId], B.max(h.day, c.today)!))), n => n);
  const into = of('待生效'), ask = of('待接收'), rest = cap - used - into;
  return {
    short: rest < ask,
    text: S.sp(`${S.date(from)}起 ${SPAN} 个工作日：可用 ${B.num(cap)} 人天，已安排 ${B.num(used)}${into ? `，已确认转入 ${B.num(into)}` : ''}，${rest < 0 ? `超出 ${B.num(-rest)}` : `剩余 ${B.num(rest)}`}${ask ? `。另有待接收 ${B.num(ask)} 人天` : ''}`)
  };
};

/* ---------- 发起 ---------- */
const HAND = {
  taskIds: fill(many(ref('tasks')), '请选择要转交的工作'),
  toId: ref('groups'),
  /** 个别转给另外的组：任务 → 组 */
  tos: map(ref('groups'), ref('tasks')),
  /** 不转的 */
  skip: many(ref('tasks')),
  /** 相关已完成工作的后续返修也转 */
  done: flag,
  /** 从哪天起由对方负责，不填就是对方接收当天 */
  day,
  replyBy: day,
  direct: flag,
  note: text(200)
};
type HandArgs = Args<typeof HAND>;
interface Row { t: Task; toId: Id | null; repair: boolean; why: string; withId?: Id; extra: boolean; skip: boolean }
/** 这次会转哪几项：选的、跟着走的、相关已完成的。不能转的也列出来，写明原因 */
const rowsOf = (c: Calc, S: Say, p: HandArgs): Row[] => {
  const ids = B.uniq(p.taskIds || []).filter(i => c.s.tasks[i]), skip = new Set(p.skip || []), to = (i: Id) => p.tos?.[i] ?? p.toId ?? null;
  const row = (id: Id, extra: boolean, withId?: Id): Row => {
    const t = c.s.tasks[id], toId = to(withId ?? id);
    return { t, toId, ...fit(c, S, t, toId, !!p.direct), ...withId ? { withId } : {}, extra, skip: skip.has(id) || (!!withId && skip.has(withId)) };
  };
  const main = ids.map(i => row(i, false)), more = p.done === false ? [] : doneWith(c, ids).map(i => row(i, true)).filter(r => !r.why || !r.toId);
  const all = [...main, ...more].filter(r => !r.why || !r.toId).map(r => r.t.id);
  // 跟着走的：那一条不转，它也不转
  return [...main, ...more, ...[...along(c, all)].map(([i, w]) => row(i, true, w)).filter(r => !r.why || !r.toId)];
};
const goes = (l: readonly Row[]) => l.filter(r => !r.skip && !r.why && r.toId);
const froms = (l: readonly Row[]): Id[] => B.uniq(l.flatMap(r => handFrom(r.t, r.repair) ?? []));
/** 立即生效的从今天起；约了日子的从那天起 */
const start = (c: Calc, d: Maybe<Day>): Day => (d && d > c.today ? d : c.today);
/** 任务一结束，涉及的人：原来在做的、分工的 SE */
const crewOf = (l: readonly Task[]) => B.uniq(l.flatMap(t => [...t.people, t.ownerId]).filter((i): i is Id => !!i));

/** 现在就换：直接改 s，交出来的是换成了的几项 */
const now = (x: Run, h: Handover, l: readonly HandItem[]): HandItem[] => {
  for (const i of l) turn(x.s, x.c, h, i, x.today);
  return l.filter(i => i.state === '已生效');
};
/** 分工的 SE：派这条的那位；他不在职、不再是 SE 的，照需求找 */
const seFor = (S: Say, t: Task): Id[] => (p => (p?.active && p.roles.some(r => r === 'SE' || r === 'SE 组长') ? [p.id] : S.seOf(t.demandId)))(B.pick(S.s.people, t.by));
/** 换了以后告诉谁：两边组长、原来在做的人、SE。was 是换以前的任务 */
export const handTold = (S: Say, h: Handover, l: readonly HandItem[], was: State['tasks']): { ids: Id[]; text: string; next?: string }[] => {
  if (h.personId) return relayTold(S, h, l);
  const s = S.s, open = l.filter(i => !i.repair), fix = l.length - open.length, left = B.sum(open, i => i.done?.left ?? 0), to = S.group(h.toId), from = S.group(h.fromId);
  const bySe = new Map<string, Id[]>();
  for (const i of l) B.ensure(bySe, seFor(S, was[i.taskId]).join(), () => []).push(i.taskId);
  const what = [open.length && `${open.length} 项工作`, fix && `${fix} 项已完成工作的后续返修`].filter(Boolean).join('、'), bare = open.filter(i => i.taskId in s.tasks && !s.tasks[i.taskId].people.length).length;
  return [
    { ids: headsTold(s, h.toId), text: `${from}转交的${what}已由${to}负责${left ? `，交接时剩余 ${B.num(left)} 人天` : ''}`, ...bare ? { next: `安排${from}转交工作的接手人员` } : {} },
    { ids: headsTold(s, h.fromId), text: `${what}已转交${to}负责` },
    { ids: crewOf(open.map(i => was[i.taskId])).filter(i => !open.every(k => s.tasks[k.taskId].people.includes(i))), text: `${names(S, open.map(i => i.taskId))}已转交${to}负责，请与对方做好交接` },
    ...[...bySe].map(([ids, k]) => ({ ids: ids.split(',').filter(Boolean), text: `${names(S, k)}已由${from}转交${to}负责` }))
  ].filter(k => k.ids.length);
};
/** 组内交接到日子了：接手的人、组长 */
const relayTold = (S: Say, h: Handover, l: readonly HandItem[]): { ids: Id[]; text: string; next?: string }[] => {
  const who = B.uniq(l.flatMap(i => i.toId ?? [])), bare = l.filter(i => !i.toId);
  return [
    ...who.map(id => (ids => ({ ids: [id], text: `${names(S, ids)}已由你接手，原由${S.person(h.personId!)}负责` }))(l.filter(i => i.toId === id).map(i => i.taskId))),
    { ids: headsTold(S.s, h.toId), text: `${S.person(h.personId!)}的 ${l.length} 项工作已交接${bare.length ? `，其中 ${bare.length} 项的接手人员待安排` : ''}` }
  ];
};
const tellNow = (x: Run, h: Handover, l: readonly HandItem[]) => {
  if (l.length) for (const k of handTold(x.S, h, l, x.c.s.tasks)) x.tell(k.ids.filter(i => i !== x.by), k.text, link(h.id), k.next ?? '');
  tellSeats(x, h, l);
  for (const i of l) logItem(x, h, i, h.personId ? relayLine(x.S, h, i) : i.repair ? `后续返修由${x.S.group(h.fromId)}转交${x.S.group(h.toId)}负责` : `由${x.S.group(h.fromId)}转交${x.S.group(h.toId)}负责${i.done!.left ? `，剩余 ${B.num(i.done!.left)} 人天` : ''}`);
};
/** 组内交接的一句 */
export const relayLine = (S: Say, h: Handover, i: HandItem): string => `由${S.person(h.personId!)}交给${i.toId ? S.person(i.toId) : '组内其他成员，人员待定'}${i.done?.left ? `，剩余 ${B.num(i.done.left)} 人天` : ''}`;
/** 定了谁接手，就告诉本人：接手哪几项、从哪天起。每人只讲自己的。到生效那天不再说第二遍 */
const tellSeats = (x: Run, h: Handover, l: readonly HandItem[], text = '') => {
  const s = x.s, wait = !!h.day && h.day > x.today, by = new Map<Id, Id[]>();
  for (const i of l) for (const p of i.seat?.people ?? []) if (wait || (s.tasks[i.taskId].people.includes(p) && !x.c.s.tasks[i.taskId].people.includes(p))) B.ensure(by, p, () => []).push(i.taskId);
  for (const [p, ids] of by)
    x.tell(p, `${text}${wait ? `${x.S.date(h.day)}起` : '今日起'}由你接手${ids.length > 1 ? ` ${ids.length} 项工作` : ''}：${ids.length > 1 ? names(x.S, ids) : x.S.taskFull(ids[0])}，原由${x.S.group(h.fromId)}负责`, wait ? link(h.id) : ids.length > 1 ? { page: 'mine', params: {} } : { kind: 'task', id: ids[0] }, ids.length > 1 ? `接手${x.S.group(h.fromId)}转来的 ${ids.length} 项工作` : `接手${x.S.task(ids[0])}`);
};
const logItem = (x: Run, _h: Handover, i: HandItem, line: string) => x.log('task', i.taskId, line, { demandId: x.s.tasks[i.taskId].demandId });
const dayText = (S: Say, h: Pick<Handover, 'day'>): string => (h.day ? `${S.date(h.day)}起由接收组负责` : '接收当日起由接收组负责');

export const handAdd = def('hand.add', {
  in: HAND,
  name: '转交其他组',
  need: 3,
  load: true,
  groups: (c, p) => (l => (l.length ? l : [null]))(B.uniq((p.taskIds || []).flatMap(i => (t => (t ? handFrom(t, t.state === '已完成') ?? [] : []))(c.s.tasks[i])))),
  deny: (c, p, me) => (!p.direct || mayRewrite(me, [...froms(rowsOf(c, sayer(c), p)), ...[p.toId, ...Object.values(p.tos || {})].filter((i): i is Id => !!i)]) ? null
    : '直接划转由管理范围包含双方的开发经理办理，管理范围由管理员指定'),
  gate: (c, p, S, me) => (l => (l.length === 1 ? fit(c, S, l[0], null, mayRewrite(me, froms([{ t: l[0], repair: l[0].state === '已完成' } as Row]))).why || null : null))((p.taskIds || []).map(i => c.s.tasks[i])),
  form: (c, p, S, me) => {
    const ids = B.uniq(p.taskIds || []), ts = ids.map(i => c.s.tasks[i]), rows = rowsOf(c, S, { ...p, done: true }), from = froms(rows), kinds = B.uniq(ts.map(t => KIND[t.phase]));
    return {
      title: ids.length === 1 ? `转交其他组：${S.taskFull(ids[0])}` : `转交其他组：${ids.length} 项工作`,
      now: [from.length ? `目前由${from.map(S.group).join('、')}负责` : null, ids.length === 1 ? S.sp(`${S.who(ts[0])}，${S.taskState(ts[0]).word}${isOpen(ts[0]) ? `，剩余 ${B.num(c.leftNow(ts[0]))} 人天` : ''}`) : null],
      vals: {
        taskIds: ids, toId: p.toId ?? null, tos: p.tos ?? {}, skip: p.skip ?? [], done: true, day: p.day ?? null as Day | null, replyBy: c.cal.add(c.cal.from(c.today), 3),
        direct: false, note: '', reason: ''
      },
      opts: {
        today: c.today,
        canDirect: mayRewrite(me, from),
        groups: B.list(c.s.groups).filter(g => (kinds as string[]).includes(g.kind)).map(g => ({
          id: g.id, name: g.name, n: rowsOf(c, S, { taskIds: ids, toId: g.id, done: false }).filter(r => !r.extra && !r.why).length
        })).filter(g => g.n > 0 || from.length > 1 || !from.includes(g.id))
      },
      note: '转交后由接收组负责后续工作。原编号、依赖、计划和历史投入保留，部件的默认负责组不变'
    };
  },
  check: (c, p, S, me) => {
    const rows = rowsOf(c, S, p), go = goes(rows), bad = rows.filter(r => !r.skip && r.why), had = p.direct ? go.flatMap(r => handFor(c.s, r.t.id)?.h.toId ?? []) : [];
    return {
      errors: [
        !p.taskIds?.length ? err('taskIds', '请选择要转交的工作') : !p.toId && !Object.keys(p.tos || {}).length ? err('toId', '请选择接收组')
          : !go.length ? err('toId', !bad.length ? '请至少保留一项要转交的工作' : bad[0].why.includes('尚未关联') ? linksAll(c.s, me) ? `${bad[0].why}，请先在部件设置中补充关联，再转交` : unlinked(c.s, bad[0].t.componentId!, c.s.groups[bad[0].toId!]) : bad[0].why) : null,
        p.day ? p.day < c.today ? err('day', '生效日期最早为今日') : (e => (e ? err('day', e.text) : null))(spanErr(c, S, c.today, p.day)) : null,
        !p.direct && p.replyBy && p.replyBy < c.today ? err('replyBy', '答复日期最早为今日') : null
      ],
      warnings: [
        bad.length ? `${bad.length} 项不能转交，不在本次范围内：${S.join(bad.map(r => `${S.task(r.t.id)}（${r.why}）`), 2)}` : null,
        ...B.uniq(had).map(g => `${had.filter(k => k === g).length} 项已安排转交${S.group(g)}，直接划转后原安排取消，并通知双方`),
        p.day && !c.cal.isWork(p.day) ? `${S.date(p.day)}为非工作日，接收组从 ${S.date(c.cal.from(p.day))}开始投入` : null,
        !p.direct && p.day && p.replyBy && p.replyBy > p.day ? '答复日期晚于生效日期。未按时接收的，仍由原组负责，从实际接收日起生效' : null
      ],
      needReason: p.direct ? '请填写直接划转的原因' : ''
    };
  },
  run: x => {
    const { s, S, p } = x, go = goes(rowsOf(x.c, S, p)), sets = new Map<string, Row[]>(), made: Handover[] = [], day1 = p.day && p.day > x.today ? p.day : null;
    for (const r of go) B.ensure(sets, `${handFrom(r.t, r.repair)}>${r.toId}`, () => []).push(r);
    for (const l of sets.values()) {
      const id = x.id('H'), h: Handover = {
        id, fromId: handFrom(l[0].t, l[0].repair)!, toId: l[0].toId!, day: day1, ...!p.direct && p.replyBy ? { replyBy: p.replyBy } : {}, ...p.direct ? { direct: true as const } : {},
        reason: x.reason || str(p.note), on: x.today, by: x.by,
        items: l.map(({ t, repair, withId }) => ({
          taskId: t.id, ...repair ? { repair: true as const } : {}, ...withId ? { withId } : {}, state: p.direct ? '待生效' : '待接收', left: repair ? 0 : x.c.leftNow(t),
          ...p.direct ? { took: { on: x.today, by: x.by, left: repair ? 0 : x.c.leftNow(t) } } : {}
        }))
      };
      // 直接划转的，原来那张没结束的单子里这几项作废，两边都告诉
      const old = new Map<Handover, HandItem[]>();
      for (const { t } of p.direct ? l : []) {
        const had = handFor(s, t.id);
        if (had) B.ensure(old, had.h, () => []).push(had.i);
      }
      for (const [k, is] of old) {
        for (const i of is) Object.assign(i, { state: '已取消', why: `改为直接划转给${S.group(h.toId)}` });
        x.line(`原转交${S.group(k.toId)}的 ${is.length} 项安排已取消`, 1);
        x.tell(B.uniq([k.fromId, k.toId].flatMap(g => headsTold(s, g))), `${names(S, is.map(i => i.taskId))}原定由${S.group(k.fromId)}转交${S.group(k.toId)}，现改为直接划转给${S.group(h.toId)}`, link(id));
      }
      (s.hands ||= {})[id] = h;
      made.push(h);
      const what = `${h.items.length} 项工作`, pair = `${S.group(h.fromId)}转交${S.group(h.toId)}`;
      if (!p.direct) {
        x.line(`${pair} ${what}，待${S.leadNames(h.toId) || S.group(h.toId)}接收。${dayText(S, h)}`);
        x.tell(headsTold(s, h.toId), `${S.group(h.fromId)}请求转交 ${what}：${names(S, h.items.map(i => i.taskId))}。${dayText(S, h)}${h.replyBy ? `，请于 ${S.date(h.replyBy)}前答复` : ''}`, link(id), `答复${S.group(h.fromId)}转交的工作`);
      } else if (day1) {
        x.line(`${pair} ${what}，${S.date(day1)}生效，此前仍由${S.group(h.fromId)}负责`);
        x.tell(headsTold(s, h.toId), `${S.person(x.by)}将${S.group(h.fromId)}的 ${what}划转给${S.group(h.toId)}，${S.date(day1)}生效。原因：${h.reason}`, link(id), `安排${S.group(h.fromId)}转交工作的接手人员`);
        x.tell(headsTold(s, h.fromId), `${S.person(x.by)}将 ${what}划转给${S.group(h.toId)}，${S.date(day1)}生效，此前仍由${S.group(h.fromId)}负责。原因：${h.reason}`, link(id));
      } else {
        const did = now(x, h, h.items);
        x.line(`${pair} ${did.length} 项工作，今日起生效${(n => (n ? `，交接时剩余 ${B.num(n)} 人天` : ''))(B.sum(did, i => i.done!.left))}`);
        tellNow(x, h, did);
      }
      for (const i of h.items) if (i.state !== '已生效') logItem(x, h, i, p.direct ? `划转给${S.group(h.toId)}，${S.date(day1)}生效` : `请求转交${S.group(h.toId)}，待接收`);
    }
    const n = B.sum(made, h => h.items.length);
    x.newId = made[0].id;
    x.newIds = made.map(h => h.id);
    x.link = link(made[0].id);
    x.title = p.direct ? day1 ? `已安排划转 ${n} 项工作` : `已划转 ${n} 项工作` : `已发起转交：${n} 项工作`;
    x.left = rowsOf(x.c, S, p).filter(r => !r.extra && (r.skip || r.why)).map(r => ({ id: r.t.id, name: S.taskFull(r.t.id), why: S.sp(r.why) || '本次未选' }));
  },
  extra: (c, p, S, done) => {
    const rows = rowsOf(c, S, p), go = goes(rows), on = start(c, p.day), see = foresee(c, S, go.map(r => ({ t: r.t, toId: r.toId!, on }))), sum = (f: (r: Row) => number) => B.sum(go, f);
    void done;
    return {
      n: go.length,
      doneN: doneWith(c, (p.taskIds || []).filter(i => c.s.tasks[i])).length,
      sum: S.sp(!go.length ? '' : `共 ${go.length} 项。${(a => (a ? `当前剩余 ${B.num(a)} 人天${on > c.today ? `，预计 ${S.date(on)}剩余 ${B.num(sum(r => (r.repair ? 0 : see.get(r.t.id)!.left)))} 人天` : ''}` : '不含未完工作量'))(sum(r => (r.repair ? 0 : c.leftNow(r.t))))}`),
      shifts: byShift(c, S, go.map(r => ({ taskId: r.t.id, see: see.get(r.t.id) }))),
      rooms: B.uniq(go.filter(r => !r.repair).map(r => r.toId!)).map(g => ({ id: g, name: S.group(g), ...handRoom(c, S, g, on) })),
      rows: rows.map(r => ({ ...rowView(c, S, r.t, r.repair), toId: r.toId, own: p.tos?.[r.t.id] ?? null, extra: r.extra, withId: r.withId ?? null, skip: r.skip, why: S.sp(r.why), see: see.get(r.t.id) ?? null }))
    };
  }
});
/** 一项工作写给人看的几样 */
export const rowView = (c: Calc, S: Say, t: Task, repair: boolean) => ({
  id: t.id, name: S.taskFull(t.id), phase: t.phase, repair, state: S.taskState(t).word, tone: S.taskState(t).tone, who: S.who(t),
  left: repair || !isOpen(t) ? 0 : c.leftNow(t), end: c.when(t.id)?.end ?? null, group: S.group(handFrom(t, repair))
});

/* ---------- 答复、安排接手、调整、取消 ---------- */
const OF = { handId: must(ref('hands')) };
type OfHand = { handId: Id };
const H = (x: { s: State }, p: OfHand): Handover => x.s.hands![p.handId];
/** 还能办的几项：任务自己先有结果的不算 */
export const handLive = (s: State, h: Handover, ...states: HandItem['state'][]): HandItem[] => h.items.filter(i => states.includes(i.state) && !handGone(s, h, i));
const SEAT = { people: many(ref('people'), 20), ratio: num(5, 100) };
type Seat = { people?: Maybe<Id[]>; ratio?: Maybe<number>; ownerId?: Maybe<Id>; count?: Maybe<number> };
const seatErr = (c: Calc, S: Say, h: Handover, p: Seat, at: string): Err[] => {
  const on = start(c, h.day), off = (p.people || []).find(i => !linkedOn(c.s.people[i], h.toId, c.cal.from(on)));
  return [
    off ? err(`${at}people`, `${S.person(off)}届时不在${S.group(h.toId)}`) : null,
    p.ratio == null ? null : V.ratio(p.ratio, `${at}ratio`),
    p.ownerId && !(p.people || []).includes(p.ownerId) ? err(`${at}ownerId`, '进度更新人须从接手人员中选择') : null
  ];
};
const seatOf = (t: Task, p: Seat): HandItem['seat'] => {
  // 只定了一部分人的，其余的位置照原计划留着
  const people = B.uniq(p.people || []), count = Math.max(people.length, p.count ?? (people.length ? heldFor(t) : 0));
  return count ? { people, count, ratio: p.ratio ?? t.ratio, ownerId: p.ownerId ?? people[0] ?? null } : undefined;
};
/** 把一项当成已经转过去、等着分人，照这个看接收组谁有空 */
const lookIn = (c: Calc, h: Handover, i: HandItem) => {
  const t = c.s.tasks[i.taskId], on = start(c, h.day), left = c.leftNow(t, on) || t.pd || 1;
  const k: Task = { ...t, groupId: h.toId, state: '等分配', people: [], count: 0, ownerId: null, pd: left, left, startedOn: null, startOn: B.max(t.startOn, on), segs: [] };
  delete k.ratios;
  const cc = calcFresh({ ...c.s, tasks: { ...c.s.tasks, [t.id]: k }, hands: { ...c.s.hands, [h.id]: { ...h, items: h.items.filter(x => x !== i) } } });
  return candidates(cc, k, { groupId: h.toId, ratio: i.seat?.ratio ?? t.ratio, count: 1, left });
};
/** 只有接收组的人能替接收组答应 */
const takes = (c: Calc, p: OfHand, me: Person | null): boolean => standsFor(c.s, H(c, p).toId, me) || mayRewrite(me, [H(c, p).toId]);

export const handReply = def('hand.reply', {
  in: { ...OF, items: fill(many(obj({ taskId: must(ref('tasks')), how: oneOf('接收', '退回'), why: text(200), ...SEAT })), '请至少答复一项') },
  name: '答复转交',
  need: 3,
  load: true,
  groups: (c, p) => [H(c, p).toId],
  deny: (c, p, me, S) => (takes(c, p, me) ? null : `由${S.group(H(c, p).toId)}的组长（${S.leadNames(H(c, p).toId) || '待任命'}）或管理范围包含该组的开发经理答复`),
  gate: (c, p) => (handLive(c.s, H(c, p), '待接收').length ? null : '没有待答复的工作'),
  form: (c, p, S) => {
    const h = H(c, p), l = handLive(c.s, h, '待接收'), on = start(c, h.day), see = foresee(c, S, l.map(i => ({ t: c.s.tasks[i.taskId], toId: h.toId, on })));
    const g: Group = c.s.groups[h.toId], left = B.sum(l, i => (i.repair ? 0 : c.leftNow(c.s.tasks[i.taskId])));
    return {
      title: `答复${S.group(h.fromId)}转交的工作`,
      now: [
        `${S.person(h.by)} ${S.date(h.on)}发起，${h.day ? h.day < c.today ? `原定 ${S.date(h.day)}生效，已过期，接收后今日起生效` : dayText(S, h) : '接收后今日起生效'}`,
        h.reason ? `说明：${h.reason}` : null,
        left ? S.sp(`当前剩余 ${B.num(left)} 人天${on > c.today ? `，预计 ${S.date(on)}剩余 ${B.num(B.sum([...see.values()], k => k.left))} 人天` : ''}`) : null
      ],
      vals: { items: l.map(i => ({ taskId: i.taskId, how: '接收' as '接收' | '退回' | null, why: '', people: [] as Id[], ratio: null as number | null })), reason: '' },
      opts: {
        group: g.name, mode: g.mode, day: on, room: handRoom(c, S, h.toId, on),
        shifts: byShift(c, S, l.map(i => ({ taskId: i.taskId, see: see.get(i.taskId) }))),
        members: g.mode === '人数' ? [] : c.pool(h.toId).filter(q => q.max > 0).map(q => ({ id: q.id, name: q.name })),
        rows: l.map(i => ({ ...rowView(c, S, c.s.tasks[i.taskId], !!i.repair), withId: i.withId ?? null, see: see.get(i.taskId)! }))
      },
      note: '可只答复一部分，未答复的仍待接收。接手人员可稍后安排'
    };
  },
  check: (c, p, S) => {
    const h = H(c, p), live = new Set(handLive(c.s, h, '待接收').map(i => i.taskId)), l = (p.items || []).filter(i => i.how);
    return {
      errors: [
        l.length ? null : err('items', '请至少答复一项'),
        ...l.flatMap(i => [
          live.has(i.taskId) ? null : err('items', `${S.task(i.taskId)}：${(k => (k && handGone(c.s, h, k)) || '已答复，请刷新后重试')(h.items.find(k => k.taskId === i.taskId))}`),
          i.how === '退回' && !str(i.why) ? err(`items.${i.taskId}.why`, '请填写退回原因') : null,
          ...i.how === '接收' ? seatErr(c, S, h, i, `items.${i.taskId}.`) : []
        ])
      ]
    };
  },
  run: x => {
    const h = H(x, x.p), S = x.S, l = x.p.items.filter(i => i.how), on = start(x.c, h.day), at = (id: Id) => h.items.find(k => k.taskId === id)!, yes: HandItem[] = [], no: { i: HandItem; why: string }[] = [];
    for (const r of l) {
      const i = at(r.taskId), t = x.c.s.tasks[r.taskId];
      if (r.how === '退回') {
        Object.assign(i, { state: '已退回', why: str(r.why) });
        no.push({ i, why: str(r.why) });
        logItem(x, h, i, `${S.group(h.toId)}退回转交：${str(r.why)}`);
        continue;
      }
      const seat = i.repair ? undefined : seatOf(t, r);
      Object.assign(i, { state: '待生效', took: { on: x.today, by: x.by, left: i.repair ? 0 : x.c.leftNow(t) }, ...seat ? { seat } : {} });
      x.focus.push(...seat?.people ?? []);
      yes.push(i);
    }
    x.link = link(h.id);
    const wait = on > x.today, did = wait ? yes : now(x, h, yes), rest = handLive(x.s, h, '待接收').length, tasks = did.map(i => x.s.tasks[i.taskId]).filter(isOpen), bare = did.filter(i => !i.repair && !(i.seat?.people.length)).length;
    x.title = [did.length && `已接收 ${did.length} 项`, no.length && `已退回 ${no.length} 项`].filter(Boolean).join('，');
    if (did.length) x.line(wait ? `${S.date(on)}起由${S.group(h.toId)}负责，此前仍由${S.group(h.fromId)}负责` : `今日起由${S.group(h.toId)}负责${(n => (n ? `，剩余 ${B.num(n)} 人天` : ''))(B.sum(did, i => i.done!.left))}`);
    if (bare) x.line(`${bare} 项的接手人员待安排`, 1);
    if (no.length) x.line(`退回的 ${no.length} 项仍由${S.group(h.fromId)}负责`, 1);
    if (rest) x.line(`另有 ${rest} 项尚未答复`, 1);
    const back = B.uniq([...headsTold(x.s, h.fromId), ...h.by ? [h.by] : []]).filter(i => i !== x.by);
    // 退回的要原组再安排，写在前面
    if (no.length) x.tell(back, `${S.group(h.toId)}退回 ${no.length} 项工作：${S.join(no.map(k => `${S.task(k.i.taskId)}（${k.why}）`), 2)}。仍由${S.group(h.fromId)}负责`, link(h.id));
    if (wait && yes.length) {
      x.tell(back, `${S.group(h.toId)}已接收 ${yes.length} 项工作，${S.date(on)}起由其负责，此前仍由${S.group(h.fromId)}负责`, link(h.id));
      for (const i of yes) logItem(x, h, i, `${S.group(h.toId)}已接收转交，${S.date(on)}生效`);
      tellSeats(x, h, yes);
    } else tellNow(x, h, did);
    if (!wait && bare && tasks.length) {
      const t = tasks.find(k => !k.people.length)!;
      x.act = t.state === '等分配' ? { label: '分配人员', to: { type: 'task.assignMany', payload: { taskIds: tasks.filter(k => k.state === '等分配' && k.phase !== '配合测试').map(k => k.id) } } } : t.state === '等开始' ? { label: '分配人员', to: { type: 'task.assign', payload: { taskId: t.id } } } : t.state === '进行中' ? { label: '安排接手人员', to: { type: 'task.crew', payload: { taskId: t.id } } } : null;
    }
  }
});

export const handSeat = def('hand.seat', {
  in: { ...OF, taskId: must(ref('tasks')), ...SEAT, count: num(0, 99), ownerId: ref('people') },
  name: '安排接手人员',
  need: 3,
  load: true,
  groups: (c, p) => [H(c, p).toId],
  gate: (c, p) => (!H(c, p).personId && handLive(c.s, H(c, p), '待生效').some(i => i.taskId === p.taskId && !i.repair) ? null : '该项工作不在待生效的转交中'),
  form: (c, p, S) => {
    const h = H(c, p), i = h.items.find(k => k.taskId === p.taskId)!, t = c.s.tasks[p.taskId], on = start(c, h.day);
    return {
      title: `安排接手人员：${S.taskFull(t.id)}`,
      now: [`${S.date(on)}起由${S.group(h.toId)}负责，预计届时剩余 ${B.num(c.leftNow(t, on))} 人天`, `目前：${S.who(t)}`],
      vals: { people: i.seat?.people ?? [], count: i.seat?.count ?? (Math.max(t.count || 0, t.people.length) || 1), ratio: i.seat?.ratio ?? t.ratio, ownerId: i.seat?.ownerId ?? null, reason: '' },
      opts: { mode: c.s.groups[h.toId].mode, held: heldFor(t), cands: lookIn(c, h, i).map(k => ({ id: k.id, name: k.name, ok: k.ok, text: k.text, note: k.note })) },
      note: '生效日前不占用接收组的人力'
    };
  },
  check: (c, p, S) => ({
    errors: [
      c.s.groups[H(c, p).toId].mode === '人数' ? p.count ? null : err('count', '请填写人数') : p.people?.length ? null : err('people', '请选择接手人员'),
      ...seatErr(c, S, H(c, p), p, '')
    ]
  }),
  run: x => {
    const h = H(x, x.p), i = h.items.find(k => k.taskId === x.p.taskId)!, S = x.S, t = x.s.tasks[i.taskId], head = x.s.groups[h.toId].mode === '人数', was = i.seat;
    i.seat = seatOf(t, { ...x.p, people: head ? [] : x.p.people, count: head || heldFor(t) ? x.p.count : 0 });
    x.focus = i.seat!.people;
    x.link = link(h.id);
    const more = i.seat!.count - i.seat!.people.length, who = head ? `${B.num(i.seat!.count)} 人` : `${S.people(i.seat!.people)}${more > 0 ? `等 ${B.num(i.seat!.count)} 人（${B.num(more)} 人待定）` : ''}`;
    x.title = `已安排接手人员：${who}`;
    x.after(c => x.line(`${S.date(h.day)}起由${who}接手${S.task(t.id)}${(e => (e ? `，预计 ${S.date(e)}完成` : ''))(c.when(t.id)?.end)}`));
    // 人没换、投入也没变的，不再说一遍；换下来的也告诉一声
    tellSeats(x, h, [{ ...i, seat: { ...i.seat!, people: i.seat!.people.filter(p => !was?.people.includes(p) || was.ratio !== i.seat!.ratio) } }]);
    x.tell((was?.people ?? []).filter(p => !i.seat!.people.includes(p)), `无需接手${S.taskFull(t.id)}，已改由${who}接手`, link(h.id));
    logItem(x, h, i, `安排 ${S.date(h.day)}起由${who}接手`);
  }
});

/** 谁能撤、谁能改：没接收的归发起的一方；接收以后两边都行；经理划转的归经理 */
const sides = (c: Calc, p: OfHand) => {
  const h = H(c, p);
  return h.items.some(i => i.state === '待生效') ? [[h.fromId, h.toId]] : [h.fromId];
};
const byChief = (c: Calc, p: OfHand, me: Person | null) => (!H(c, p).direct || mayRewrite(me, [H(c, p).fromId, H(c, p).toId]) ? null : '此项由开发经理直接划转，请联系办理的开发经理调整');
export const handEdit = def('hand.edit', {
  in: { ...OF, day, replyBy: day, note: text(200) },
  name: '调整转交日期',
  need: 3,
  load: true,
  groups: sides,
  deny: byChief,
  gate: (c, p) => (H(c, p).personId ? '请在“调整交接”中修改' : H(c, p).items.some(pending) ? null : '该转交已结束'),
  form: (c, p, S) => {
    const h = H(c, p), wait = h.items.filter(i => i.state === '待接收').length, set = h.items.filter(i => i.state === '待生效').length;
    return {
      title: `调整转交日期：${S.group(h.fromId)}转交${S.group(h.toId)}`,
      now: [[wait && `${wait} 项待接收`, set && `${set} 项已确认、待生效`].filter(Boolean).join('，')],
      vals: { day: h.day, replyBy: h.replyBy ?? null, note: h.reason, reason: '' },
      opts: { wait, set, today: c.today },
      note: set ? '已确认的安排同步改期，对方会收到通知' : ''
    };
  },
  check: (c, p, S) => {
    const h = H(c, p), set = h.items.some(i => i.state === '待生效');
    return {
      errors: [
        p.day ? p.day < c.today && p.day !== h.day ? err('day', '生效日期最早为今日') : (e => (e ? err('day', e.text) : null))(spanErr(c, S, c.today, B.max(p.day, c.today))) : set ? err('day', '请选择生效日期') : null,
        p.replyBy && p.replyBy < c.today && p.replyBy !== h.replyBy ? err('replyBy', '答复日期最早为今日') : null,
        (p.day ?? null) === h.day && (p.replyBy ?? null) === (h.replyBy ?? null) && str(p.note) === h.reason ? err(null, '内容未变化，无需保存') : null
      ],
      warnings: [p.day && !c.cal.isWork(p.day) ? `${S.date(p.day)}为非工作日，接收组从 ${S.date(c.cal.from(p.day))}开始投入` : null]
    };
  },
  run: x => {
    const h = H(x, x.p), S = x.S, was = h.day, set = h.items.filter(i => i.state === '待生效');
    h.day = x.p.day ?? null;
    if (x.p.replyBy) h.replyBy = x.p.replyBy;
    else delete h.replyBy;
    h.reason = str(x.p.note);
    x.link = link(h.id);
    x.title = `已调整转交：${S.group(h.fromId)}转交${S.group(h.toId)}`;
    x.line(h.day === was ? h.replyBy ? `请于 ${S.date(h.replyBy)}前答复` : '已更新说明' : `生效日期：${was ? S.date(was) : '接收当日'} → ${h.day ? S.date(h.day) : '接收当日'}`);
    if (set.length && h.day! <= x.today) tellNow(x, h, now(x, h, set));
    else if (h.day !== was) tellSeats(x, h, set, '生效日期已调整，');
    if (!set.length || h.day! > x.today) x.tell(B.uniq([h.fromId, h.toId].flatMap(g => headsTold(x.s, g))).filter(i => i !== x.by), `${S.group(h.fromId)}转交${S.group(h.toId)}的安排已调整：${dayText(S, h)}${h.replyBy ? `，请于 ${S.date(h.replyBy)}前答复` : ''}`, link(h.id));
    x.log('hand', h.id, `调整转交：${dayText(S, h)}`);
  }
});
export const handCancel = def('hand.cancel', {
  in: { ...OF, taskIds: many(ref('tasks')) },
  name: (c, p) => (h => (h?.personId ? '取消交接' : h?.items.some(i => i.state === '待生效') ? '取消转交' : '撤回转交'))(p.handId ? B.pick(c.s.hands ?? {}, p.handId) : undefined),
  need: 3,
  load: true,
  groups: sides,
  deny: byChief,
  gate: (c, p) => (H(c, p).items.some(pending) ? null : '该转交已结束'),
  form: (c, p, S) => {
    const h = H(c, p), l = h.items.filter(pending);
    return {
      title: h.personId ? `取消交接：${handName(S, h)}` : `${l.some(i => i.state === '待生效') ? '取消' : '撤回'}转交：${handName(S, h)}`,
      now: [`取消后，以下工作仍由${h.personId ? S.person(h.personId) : S.group(h.fromId)}负责`],
      vals: { taskIds: p.taskIds ?? l.map(i => i.taskId), reason: '' },
      opts: { rows: l.map(i => ({ id: i.taskId, name: S.taskFull(i.taskId), state: i.state, repair: !!i.repair })) }
    };
  },
  check: (c, p, S) => {
    const h = H(c, p), l = (p.taskIds || []).map(i => h.items.find(k => k.taskId === i));
    return {
      errors: [!l.length ? err('taskIds', '请至少选择一项') : l.some(i => !i || !pending(i)) ? err('taskIds', '所选工作的转交已结束，请刷新后重试') : null],
      needReason: !h.personId && l.some(i => i?.state === '待生效') ? `对方已确认，请填写取消原因，供${S.group(h.toId)}了解` : ''
    };
  },
  run: x => {
    const h = H(x, x.p), S = x.S, set = new Set(x.p.taskIds || []), l = h.items.filter(i => pending(i) && (set.has(i.taskId) || (!!i.withId && set.has(i.withId)))), was = l.some(i => i.state === '待生效');
    for (const i of l) {
      const word = i.state === '待生效' ? '取消' : '撤回';
      Object.assign(i, { state: word === '取消' ? '已取消' : '已撤回', ...x.reason ? { why: x.reason } : {} });
      logItem(x, h, i, h.personId ? '取消人员交接' : `${word}转交${S.group(h.toId)}`);
    }
    x.link = link(h.id);
    x.title = `已${was ? '取消' : '撤回'} ${l.length} 项${h.personId ? '交接' : '转交'}`;
    x.line(`${names(S, l.map(i => i.taskId))}仍由${h.personId ? S.person(h.personId) : S.group(h.fromId)}负责`);
    const seats = B.uniq(l.flatMap(i => i.toId ?? i.seat?.people ?? []));
    x.tell(B.uniq([h.fromId, h.toId].flatMap(g => headsTold(x.s, g))).filter(i => i !== x.by), `${h.personId ? `${handName(S, h)}已取消 ${l.length} 项，仍由${S.person(h.personId)}负责` : `${handName(S, h)}的 ${l.length} 项工作已${was ? '取消' : '撤回'}，仍由${S.group(h.fromId)}负责`}${x.reason ? `。原因：${x.reason}` : ''}`, link(h.id));
    if (seats.length) x.tell(seats, `${h.personId ? handName(S, h) : `${S.group(h.fromId)}转交的工作`}已取消，无需接手：${names(S, l.map(i => i.taskId))}`, null);
  }
});
/* ---------- 组内交接：一个人要离开，或者已经离开 ---------- */
/** 现成的那张：同一个人、同一个组、还没生效的 */
const relayOf = (s: State, who: Id, gid: Id): Handover | undefined => handsOf(s).find(h => h.personId === who && h.fromId === gid && h.items.some(i => i.state === '待生效'));
const CREW = {
  personId: must(ref('people')),
  groupId: must(ref('groups')),
  /** 从哪天起由别人接手 */
  day: fill(day, '请选择交接日期'),
  rows: fill(many(obj({ taskId: must(ref('tasks')), how: oneOf('换人', '待定', '收尾', '暂不处理'), toId: ref('people') })), '没有需要交接的工作'),
  /** 原人继续收尾的：每天投入多少、到哪天 */
  ratio: num(1, 100),
  until: day
};
type CrewArgs = Args<typeof CREW>;
/** 原人继续收尾，就是离组以后再临时支援原组一段日子 */
const closing = (c: Calc, p: CrewArgs) => {
  const last = stayTo(c.s.people[p.personId!], p.groupId!, c.today), from = B.max(p.day || c.today, last && B.addDays(last, 1))!;
  return (p.rows || []).some(r => r.how === '收尾') ? { last, from, fill: { rows: [{ personId: p.personId!, even: true }], groupId: p.groupId!, from, to: p.until ?? from, way: '目标' as const, ratio: p.ratio } } : null;
};
export const handCrew = def('hand.crew', {
  in: CREW,
  name: '安排交接',
  need: 3,
  load: true,
  groups: (_c, p) => [p.groupId],
  gate: (c, p, S) => (c.s.groups[p.groupId].mode === '人数' ? `${S.group(p.groupId)}按人数安排，无需逐人交接` : worksOf(c.s, p.personId, p.groupId).length ? null : `${S.person(p.personId)}在${S.group(p.groupId)}没有未完成的工作`),
  form: (c, p, S) => {
    const q = c.s.people[p.personId], g = c.s.groups[p.groupId], ts = worksOf(c.s, q.id, g.id), had = relayOf(c.s, q.id, g.id), last = stayTo(q, g.id, c.today), on = B.max(c.today, p.day ?? had?.day ?? (last && B.addDays(last, 1)))!;
    // 当成已经空出来、等着分人，一条接一条排：前面几条占上的人，后面的看得见
    const look = new Set(ts.filter(t => t.phase !== '配合测试' && t.pd > 0)), rest = (t: Task) => c.leftNow(t, on) || t.pd || 1, stay = c.pool(g.id).filter(k => k.id !== q.id && k.max > 0 && linkedOn(k, g.id, on));
    const bare = (t: Task) => ({
      ...t, state: '等分配' as const, phase: t.phase === '返修' ? '开发' as const : t.phase, people: [], count: 0, ownerId: null, ratios: undefined, plan: null, pd: rest(t), left: rest(t), leftFrom: null, startedOn: null, startOn: B.max(t.startOn, on),
      segs: t.segs.map(k => (k.to ? k : { ...k, to: c.cal.prev(on) }))
    });
    let cc = calcWith(c, [...look].map(bare));
    const rows = ts.map(t => {
      const other = (k => (k && k.h !== had ? k.h : null))(handFor(c.s, t.id)), fine = !!last && doneBy(c, t, last), was = had?.items.find(i => i.taskId === t.id && i.state === '待生效');
      const can = look.has(t) ? candidates(cc, cc.s.tasks[t.id], { exclude: t.people, ratio: t.ratio, count: 1, left: rest(t) }).filter(k => stay.some(i => i.id === k.id)).map(k => ({ id: k.id, ok: k.ok, text: k.text })) : [];
      const pick = was ? was.toId : fine || other ? undefined : can.find(k => k.ok)?.id;
      if (pick && look.has(t)) cc = calcWith(cc, [{ ...bare(t), ...relaySeat({ ...t, ratios: undefined }, q.id, pick), state: '等开始' as const }]);
      return { t, other, fine, was, can, pick: pick ?? null };
    });
    const busy = rows.filter(r => !r.fine && !r.other);
    // 配合测试跟着同一条需求的开发一起交
    const mate = (t: Task) => (t.phase === '配合测试' ? rows.find(r => r.t.demandId === t.demandId && r.t.phase !== '配合测试' && r.pick) : undefined);
    return {
      title: `安排交接：${q.name}`,
      now: [
        !last ? `${q.name}仍在${g.name}，可提前安排交接` : last < c.today ? `${q.name}已不在${g.name}` : `${q.name}在${g.name}的最后一天为 ${S.date(last)}`,
        partSay(S, { groupId: g.id, last: last ?? c.today, list: rows.map(r => ({ t: r.t, fine: r.fine, had: null })) })
      ],
      vals: {
        personId: q.id, groupId: g.id, day: on,
        rows: rows.map(r => {
          const toId = r.pick ?? (r.fine || r.was ? null : mate(r.t)?.pick ?? null);
          return { taskId: r.t.id, how: (toId ? '换人' : r.was ? '待定' : '暂不处理') as '换人' | '待定' | '收尾' | '暂不处理', toId };
        }),
        ratio: Math.max(10, Math.min(100, B.sum(busy.filter(r => r.t.state === '进行中'), r => r.t.ratios?.[q.id] ?? r.t.ratio) || 20)), until: null as Day | null, reason: ''
      },
      opts: {
        today: c.today, group: g.name, name: q.name, last,
        /** 离组以后还在职的，才能留下来收尾 */
        stay: !!last && q.active && (!q.leaveOn || q.leaveOn > last),
        members: stay.map(k => ({ id: k.id, name: k.name })),
        rows: rows.map(({ t, fine, other, can }) => ({
          ...rowView(c, S, t, false), fine, by: S.sp(fine ? `预计 ${S.date(c.task[t.id].end)}完成` : t.phase === '配合测试' ? '随测试进行' : t.state === '等确认返修' ? '返修待确认' : `${S.date(on)}预计剩余 ${B.num(rest(t))} 人天`), why: other ? S.sp(`正在${handName(S, other)}`) : '',
          can: stay.filter(k => !t.people.includes(k.id)).map(k => (x => ({ id: k.id, name: k.name, ok: x?.ok ?? true, text: x?.text ?? '' }))(can.find(n => n.id === k.id)))
        })),
        duties: dutiesOf(c, S, q, q.active && !q.leaveOn ? g.id : undefined).map(k => ({ text: k.text, note: k.note, to: k.to })),
        out: act.can('hand.add', { taskIds: busy.map(r => r.t.id) }).ok
      },
      note: '交接前的投入仍计入原人员。预计届时完成的，每天重新核对，做不完会再提醒'
    };
  },
  check: (c, p, S) => {
    const ok = new Set(worksOf(c.s, p.personId, p.groupId).map(t => t.id)), l = (p.rows || []).filter(r => r.how !== '暂不处理'), had = relayOf(c.s, p.personId, p.groupId), k = closing(c, p);
    return {
      errors: [
        !p.day || p.day < c.today ? err('day', '交接日期最早为今日') : (e => (e ? err('day', e.text) : null))(spanErr(c, S, c.today, p.day)),
        l.length || had ? null : err('rows', '请至少安排一项'),
        ...l.map(r => {
          const t = c.s.tasks[r.taskId], other = handFor(c.s, r.taskId), at = `rows.${r.taskId}`;
          return !ok.has(r.taskId) ? err('rows', `${S.task(r.taskId)}的人员已变化，请刷新后重试`)
            : other && other.h !== had ? err(at, `正在${handName(S, other.h)}，请先取消`)
            : r.how !== '换人' ? null
            : !r.toId ? err(at, '请选择接手人员')
            : t.people.includes(r.toId) ? err(at, `${S.person(r.toId)}已参与该任务`)
            : !linkedOn(c.s.people[r.toId], p.groupId, p.day || c.today) ? err(at, `${S.person(r.toId)}届时不在${S.group(p.groupId)}`) : null;
        }),
        !k ? null : !k.last ? err('rows', `${S.person(p.personId)}仍在${S.group(p.groupId)}，无需登记收尾`) : !p.until ? err('until', '请选择收尾结束日') : p.until < k.from ? err('until', `收尾结束日不能早于 ${S.date(k.from)}`)
          : !p.ratio ? err('ratio', '请填写每天投入') : (e => (e ? err('ratio', e) : null))(supportErr(c, S, k.fill))
      ],
      warnings: [
        (n => (n ? `${n} 项进行中的工作未定接手人员，交接日起暂停推进` : null))(l.filter(r => r.how === '待定' && c.s.tasks[r.taskId].state === '进行中' && c.s.tasks[r.taskId].people.length < 2).length),
        k?.last && p.until ? (n => (n ? `${n} 项收尾工作按目前进度可能做不完，到期会再次提醒` : null))((p.rows || []).filter(r => r.how === '收尾' && c.leftNow(c.s.tasks[r.taskId], k.from) * 100 > c.cal.count(k.from, p.until!) * (p.ratio || 0)).length) : null
      ]
    };
  },
  run: x => {
    const { s, S, p } = x, l = p.rows.filter(r => r.how === '换人' || r.how === '待定'), wait = p.day > x.today, had = relayOf(s, p.personId, p.groupId), who = S.person(p.personId), k = closing(x.c, p), stays = p.rows.filter(r => r.how === '收尾').length;
    const h: Handover = had ?? { id: x.id('H'), fromId: p.groupId, toId: p.groupId, personId: p.personId, day: p.day, reason: x.reason, items: [], on: x.today, by: x.by }, picked = new Set(l.map(r => r.taskId));
    h.day = p.day;
    // 这次没选的，原来约好的取消；选了的照新的
    const off = h.items.filter(i => i.state === '待生效' && !picked.has(i.taskId));
    for (const i of off) i.state = '已取消';
    h.items = [
      ...h.items.filter(i => !(i.state === '待生效' && picked.has(i.taskId))),
      ...l.map(r => ({ taskId: r.taskId, state: '待生效' as const, left: x.c.leftNow(x.c.s.tasks[r.taskId]), ...r.how === '换人' ? { toId: r.toId! } : {} }))
    ];
    if (h.items.length) (s.hands ||= {})[h.id] = h;
    const mine = h.items.filter(i => i.state === '待生效'), did = wait ? mine : now(x, h, mine), to = B.uniq(did.flatMap(i => i.toId ?? [])), bare = did.filter(i => !i.toId).length;
    x.focus = [p.personId, ...to];
    x.link = h.items.length ? link(h.id) : { kind: 'person', id: p.personId };
    x.title = `${wait ? '已安排' : '已完成'}${who}的工作交接：${[did.length && `${did.length} 项交接`, stays && `${stays} 项由本人收尾`].filter(Boolean).join('，') || '已取消原安排'}`;
    for (const i of to) x.line(`${wait ? S.date(p.day) : '今日'}起由${S.person(i)}接手 ${did.filter(n => n.toId === i).length} 项`);
    if (bare) x.line(`${bare} 项的接手人员待定${wait ? '，届时再次提醒' : ''}`, 1);
    if (off.length) x.line(`${off.length} 项原定的交接已取消`, 1);
    const rest = p.rows.filter(r => r.how === '暂不处理' && !handFor(s, r.taskId)).length;
    if (rest) x.line(`${rest} 项未安排交接，到期未完成的将在工作台提醒`, 1);
    if (k) support(x, k.fill);
    if (!wait) return void (did.length && tellNow(x, h, did));
    for (const i of to) x.tell(i, `${S.date(p.day)}起由你接手${who}的工作：${names(S, did.filter(n => n.toId === i).map(n => n.taskId))}`, link(h.id));
    if (did.length) x.tell(p.personId, `你的 ${did.length} 项工作将于 ${S.date(p.day)}交接，此前仍由你负责`, link(h.id));
    for (const i of mine) logItem(x, h, i, `${S.date(p.day)}起${relayLine(S, h, i)}`);
  }
});

/** 涉及哪几列火车的管理人：到期没人答复时要提醒 */
export const handMgrs = (s: State, h: Handover): Id[] => mgrs(s, B.uniq(h.items.filter(pending).flatMap(i => (s.tasks[i.taskId]?.serves ?? []).map(k => s.targets[k]?.trainId))));
