// 只读查询：一页取一两次，名字、日子、比例、整句说法都带好。
import * as B from './base.ts';
import { limitsNow, meNow, now as cbNow, stateNow } from './ctx.ts';
import { q as Q } from './registry.ts';
import { calc, dutyShift, isOpen, portion, tooLong } from './calc.ts';
import { LEFT, sayer, sp, testOrder, type Word } from './say.ts';
import { linked, nearText, pull, rrOwner, source, ver, who } from './source.ts';
import { act, assigners, btn, homeFor, levelOf, manages, mgrs, notMine, runs } from './act.ts';
import { aimOff, joinText, lackText, offText, sharesText, supportOff } from './act-base.ts';
import { handLive, handName, handRoom, rowView } from './act-hand.ts';
import { fixGroup, handGone, handsOf, pending } from './hand.ts';
import { dutiesOf, loose, partsOf, partSay } from './part.ts';
import { loanOff, loanRisk, loanSum, oldLoan, tightText } from './act-lend.ts';
import { shiftOpts, tryShift, tryShifts, upstreamOpts } from './act-demand.ts';
import { diffNeed, diffTargets, diffWho, shiftLeft } from './act-import.ts';
import { levelRows, ready } from './ready.ts';
import { boardList, flying, handOver, moveItems, moveShifts, toBoard, trainUsed } from './act-version.ts';
import { candidates, fullShort } from './act-team.ts';
import { exec, failed, toChoose } from './act-exec.ts';
import { askOf, askedFor, brought, coord, ests, helpAct, helpOf, helper, saySaid, splitAdd, trial, unanswered, wantRow, wantsOf, whyOf, work } from './act-work.ts';
import { home, workLine } from './home.ts';
import { boss, bossPlan } from './home-boss.ts';
import { END, groupsFrom, groupsOn, headcountOn, headsOf, homesOn, isHead, lacks, ledBy, linkedOn, linksIn, namedFor, plain, setOf, sharesOn, standing, stretches } from './crew.ts';
import type { BusyItem, Calc, DayLoad, DepLink, Want } from './calc.ts';
import type { Fit, Hand, Risk, Say, Tone } from './say.ts';
import type { Btn } from './act.ts';
import type { Coord } from './act-work.ts';
import type { FrozenItem,
  Ar, Day, Demand, Diff, Group, HandItem, Handover, Id, Link, Loan, LogLine, Need, Notice, Other, Person, Phase, Role, Shift, Sr, State, Target, Task
} from './types.ts';

/** 查的时候手里的东西。me 是在看的人：没登录、没加入的打不开这些页，到这里一定有 */
export interface Look { s: State; c: Calc; S: Say; me: Person }
let over: { c: Calc; me: Person } | null = null;
/** pid：看某个人的，不写就是自己 */
export const look = (pid?: Id | null): Look => {
  const c = over ? over.c : calc(stateNow()), s = c.s;
  return { s, c, S: sayer(c), me: (pid && s.people[pid]) || (over ? over.me : meNow()!) };
};
// 用另一份数据、以另一个人的身份查：看“办完以后他的工作台上有没有这件事”
export const seeAs = <T>(c: Calc, me: Person, f: () => T): T => {
  const was = over;
  over = { c, me };
  try {
    return f();
  } finally {
    over = was;
  }
};
/** 同一份数据、同一个人看同一样东西，只算一次 */
export function once<A, V>(id: (a: A) => Id, make: (x: Look, a: A) => V): (x: Look, a: A) => V {
  const all = B.memo((_: Calc) => new Map<string, V>());
  return (x, a) => {
    const m = all(x.c), k = `${x.me.id}|${id(a)}`;
    if (!m.has(k)) m.set(k, make(x, a));
    return m.get(k)!;
  };
}
const self = (id: Id): Id => id;
type Key = Id | null | undefined;
// 归一次类留着用：同一份数据里谁有哪几条，次序和从头找一遍的一样。拿到的不能改，要排序先 slice
const sortOut = <T>(list: readonly T[], keys: (t: T) => readonly Key[]): (i: Key) => readonly T[] => {
  const m = new Map<Key, T[]>();
  for (const t of list) for (const i of new Set(keys(t))) B.ensure(m, i, () => []).push(t);
  for (const l of m.values()) Object.freeze(l);
  return i => m.get(i) || [];
};
const index = <T>(all: (c: Calc) => readonly T[], keys: (t: T, c: Calc) => readonly Key[]) => {
  const of = B.memo((c: Calc) => sortOut(all(c), t => keys(t, c)));
  return (c: Calc, i: Key): readonly T[] => of(c)(i);
};
const tasksOf = index(c => B.list(c.s.tasks), t => [t.demandId]),
  tasksIn = index(c => B.list(c.s.tasks), t => [t.groupId]),
  tasksBy = index(c => B.list(c.s.tasks), t => [...t.people, t.ownerId]),
  tasksFor = index(c => B.list(c.s.tasks), t => t.serves),
  targetsIn = index(c => B.list(c.s.targets), t => [t.trainId]),
  targetsAt = index(c => B.list(c.s.targets), t => [t.plan]),
  shiftsBy = index(c => B.list(c.s.shifts), k => k.maps.map(m => m.versionId)),
  srsOf = index(c => B.list(c.s.srs), r => [r.demandId]),
  arsOf = index(c => B.list(c.s.ars), a => [a.srNo]);
/** 计划在这一班的、已经上了这一班的 */
export const targetsOn = index(c => B.list(c.s.targets), t => [t.plan, t.board && t.board.shiftId]);
const boards = B.memo((_: Calc) => new Map<Id, readonly Target[]>());
/** 这一班要定上不上车的 */
export const boardOf = (c: Calc, id: Id): readonly Target[] => (B.ensure(boards(c), id, () => Object.freeze(
  toBoard(c, id, targetsIn(c, c.s.shifts[id].trainId))
)));
const ranks = B.memo((c: Calc) => new Map(c.s.order.map((id, i) => [id, i])));
const rankOf = (c: Calc, did: Id): number => ranks(c).get(did) ?? -1;
// 沾着这几个目标里任何一个的，照原来的次序
const forAny = <T>(all: (c: Calc) => readonly T[], keys: (t: T) => readonly Id[]) => {
  const at = B.memo((c: Calc) => {
    const l = all(c);
    return { of: sortOut(l, keys), n: new Map(l.map((t, i) => [t, i])) };
  });
  return (c: Calc, ids: Iterable<Id>): T[] => {
    const { of, n } = at(c);
    return [...new Set([...ids].flatMap(of))].sort((a, b) => n.get(a)! - n.get(b)!);
  };
};
const tasksForAny = forAny(c => B.list(c.s.tasks), t => t.serves),
  coordForAny = forAny(c => coord(c), q => q.targetIds),
  waitForAny = forAny(c => unanswered(c, () => true).flatMap(q => q.groups), g => g.targetIds);
const hands = B.memo((_: Calc) => new Map<Id, Hand['code']>());
const handOf = (c: Calc, t: Task): Hand['code'] => B.ensure(hands(c), t.id, () => sayer(c).hand(t).code);
/** 一个人：编号和名字 */
export interface Who { id: Id; name: string }
function P(x: Look, id: Id): Who;
function P(x: Look, id: Id | null | undefined): Who | null;
function P(x: Look, id: Id | null | undefined): Who | null {
  return id ? { id, name: x.S.person(id) } : null;
}
const dl = (id: Id): Link => ({ kind: 'demand', id });
const SEV: Fit['code'][] = ['赶不上', '有风险', '没定人', '没排期', '没有 RR', '赶得上', '不用看'];
const PHASES: Phase[] = ['设计', '开发', '返修', '配合测试', '测试'];
const PLUS = 15;                                                  // 负载默认看今后几个工作日
/** 看哪几天的负载：从 from 起 days 个工作日。from 空着是今天，早于今天的看当天冻结的数 */
export interface Win { days?: number; from?: Day | null }
const days = (x: Look, { days: n, from }: Win = {}): Day[] => {
  const { cal, today } = x.c, { range } = x.s.calendar, a = from && from >= range.from && from <= range.to ? from : today;
  return cal.range(a, cal.add(cal.from(a), (n || PLUS) - 1));
};
/** 还没发布、照常发车的 */
export const ahead = (k: Shift): boolean => !k.released && !k.off;

/** 只看哪几列：trainId 一列，trainIds 几列，都不给就是全部 */
export interface OfTrain { trainId?: Id | null; trainIds?: readonly Id[] | null }
const only1 = (o: OfTrain, id: Id): boolean => (!o.trainId || id === o.trainId) && (!o.trainIds || o.trainIds.includes(id));
const replyRow = (x: Look, t: Task) => (
  t.reply ? Object.assign({}, t.reply, { byName: x.S.person(t.reply.by), text: x.S.replyText(t.reply, t) }) : null
);

// 以前答过什么：从改动记录里取，不另存
const NO_LOGS: LogLine[] = [], logsNow = (): LogLine[] => cbNow().logs || NO_LOGS;
const oldReplies = B.memo((all: LogLine[]) => sortOut(all.filter(l => l.type === 'work.reply' || l.said).reverse(), l => [l.objId]));
const repliesOf = (x: Look, id: Id) => {
  return oldReplies(logsNow())(id).map(l => ({
    on: l.on,
    by: l.by,
    byName: x.S.person(l.by),
    reason: l.reason,
    text: x.S.sp(`${x.S.person(l.by)} ${x.S.date(l.on)}：${l.text}${l.reason ? `，${l.reason}` : ''}`)
  }));
};

/* ---------- 小卡片 ---------- */
const shiftRef = (x: Look, id: Id | null) => (
  id ? { shiftId: id, date: x.c.shift[id].release, text: x.S.shift(id, 'date'), short: x.S.no(id) } : null
);
const serve = (x: Look, id: Id) => {
  const at = dutyShift(x.s.targets[id]);
  return { id, name: x.S.targetShort(id), fullName: x.S.target(id), trainId: x.s.targets[id].trainId, shiftId: at, shift: x.S.at(id), /** 预计要改到的班次，和计划一样的不写 */ next: (f => (f && f !== at ? f : null))(x.c.live(x.s.targets[id]) && at ? x.c.target[id].forecast : null) };
};

// 这条任务对不上日子，归谁协调：晚的那几列火车的管理人。被前面拖晚的，跟着前面那一条算
const lates = B.memo((c: Calc) => {
  const l = coord(c).filter(q => ['日子', '排不开', '做晚了', '过期'].includes(q.kind)), n = new Map(l.map((q, i) => [q, i]));
  return { byTask: sortOut(l, q => [q.taskId]), byTarget: sortOut(l, q => q.targetIds), n };
});
const coordOf = (x: Look, t: Task) => {
  if (!isOpen(t)) return null;
  const { s, c, S } = x,
    { byTask, byTarget, n } = lates(c),
    late = c.needsOf(t).filter(k => k.ok === false).map(k => k.targetId),
    q = [...byTask(t.id).slice(0, 1), ...late.flatMap(i => byTarget(i).slice(0, 1))].sort(B.by(q => n.get(q)))[0],
    by = q ? mgrs(s, q.trainIds) : [];
  return q && by.length ? { id: q.id, by, text: S.handling(q, by) } : null;
};

const task = once(self, (x, id) => {
  const { s, c, S, me } = x,
    t = s.tasks[id],
    i = c.task[id],
    st = S.taskState(t),
    open = isOpen(t),
    exec: Btn[] = [],
    more: Btn[] = [],
    part = t.people.includes(me.id) && t.ownerId !== me.id;
  const b = (type: string, p = {}, o?: Partial<Btn>) => btn(c, me, type, { taskId: id, ...p }, o),
    put = (list: Btn[], ...k: Btn[]) => list.push(...k);
  if (open) {
    if (t.state === '等分配') {
      const h = S.hand(t).code;
      put(
        exec,
        ...(h === '等接单' ? [btn(c, me, 'work.reply', { taskIds: [id] })] : h === '待核实' ? [btn(c, me, 'work.check', { taskIds: [id] })] : []),
        ...(['等分工', '退回'].includes(h) ? [btn(c, me, 'work.split', { demandId: t.demandId })] : [b('task.assign')])
      );
      if (t.reply && t.reply.how === '接') put(more, btn(c, me, 'work.reply', { taskIds: [id] }));
    } else if (t.state === '等确认返修') put(exec, b('fix.confirm'));
    else if (t.phase !== '配合测试') {
      if (t.state === '等开始') put(exec, b('task.start'));
      // 今天该做完、或者剩下的今天就能做完，先摆收尾的；没到收尾先摆“更新剩余”
      if (t.state === '进行中') {
        const end = t.phase === '测试' ? [b('test.pass'), b('test.reject')] : [b('task.finish')],
          near = (!!i.end && i.end <= c.cal.from(c.today)) || c.leftNow(t, c.cal.next(c.today)) <= 0;
        put(exec, ...(near ? [...end, b('task.left')] : [b('task.left'), ...end]));
      }
    }
    if (t.state === '等开始') {
      const k = b('task.start', { back: true });
      if (k.ok && t.phase !== '配合测试') put(more, k);
      put(more, b('task.assign'));
    }
    if (t.state !== '等分配' && t.state !== '等确认返修') {
      put(more, b('task.ratio'));
      if (t.phase !== '配合测试' && t.people.length) put(more, b('task.swap'));
      if (t.phase !== '配合测试' && t.state !== '等开始' && S.man(t.groupId) === '定人') put(more, b('task.crew'));
      // 换谁更新进度：有别人可选才摆。只有一个人的，换负责人就是换人，用上面的“换人”
      const lead = t.ownerId || (t.groupId && s.groups[t.groupId]?.leadId),
        heirs = t.people.length ? t.people : t.groupId ? c.members(t.groupId).map(p => p.id) : [];
      if (t.phase !== '配合测试' && t.people.length !== 1 && heirs.some(k => k !== lead)) put(more, b('task.owner'));
      if (['等开始', '进行中'].includes(t.state) && t.phase !== '配合测试' && t.people.length) put(more, b('task.split'));
      if (t.plan) put(more, b('task.replan'));
    }
    if (t.state !== '等分配' || t.reply) put(more, ...[btn(c, me, 'hand.add', { taskIds: [id] })].filter(a => a.ok));
    if (!['等确认返修'].includes(t.state)) put(more, b('task.cancel'));
  }
  if (toChoose(c, t, S).length) put(exec, ...[b('fix.choose')].filter(a => a.ok));
  // 做完了能补、能改实际工作量；开始了的，管理员和有范围的开发经理能更正日子。办不了的不摆
  put(
    more,
    ...[
      ...(t.state === '已完成' ? [b('task.actual'), ...t.phase === '开发' ? [btn(c, me, 'hand.add', { taskIds: [id] }, { label: '转交后续返修' })] : []] : []),
      ...(t.startedOn && levelOf(me) >= 4 ? [btn(c, me, 'past.fix', { kind: 'task', id }, { label: '更正实际日期' })] : [])
    ].filter(a => a.ok)
  );
  // 参与人不出现他办不了的事；没到 3 级的，不摆一排灰按钮
  const acts = part ? exec.filter(a => a.ok) : exec, first = acts.find(a => a.ok);
  if (first) first.primary = true;
  const wait0 = t.after.map(k => s.tasks[k]).filter(k => k && isOpen(k)),
    endOf = (k: Task) => (c.guessy(k) ? '9' : c.task[k.id].end || '9'),
    waits = wait0
      .filter(k =>
        !k.splitFrom
        || !wait0.some(q => q !== k && q.splitFrom === k.splitFrom && (endOf(q) > endOf(k) || (endOf(q) === endOf(k) && q.id > k.id)))
      )
      .map(k => ({
        id: k.id,
        name: S.task(k.id),
        owner: S.owner(k),
        end: c.guessy(k) ? null : c.task[k.id].end,
        text: S.sp(`等待${S.task(k.id)}${c.guessy(k) ? `（${S.taskState(k).word}）` : `，预计 ${S.date(c.task[k.id].end)}完成`}${(w => (w ? `，由${w}负责` : ''))(S.whose(k))}`)
      }));
  const late = t.plan && open && !i.guess && i.end && i.end > t.plan.end! ? B.daysBetween(t.plan.end!, i.end) : 0,
    su = t.state === '等分配' && t.suggest,
    ids = su ? su.names.map(n => ({ name: n, id: who.find(s, n).id || null })) : [];
  // 晚于截止日的和截止日比，和工作台同一句；没晚于截止日、只晚于计划的，才写比计划晚
  const due = open ? S.dueText(t) : '', over = (due.match(/晚于.+天$/) || [''])[0].replace('，封版日', '');
  const hand = open ? S.hand(t) : { code: '', word: '', tone: '', whoText: '' },
    needs = open ? c.needsOf(t).map(w => wantRow(S, w, t)) : [],
    must = open ? c.wantBy(t) : null;
  const left = open ? c.leftNow(t) : 0,
    maybe = ((t.suggest || {}).maybe || []).map(k => s.tasks[k]).filter(k => k && k.state !== '已取消');
  return {
    id,
    name: S.task(id),
    fullName: S.taskFull(id),
    phase: t.phase,
    demandId: t.demandId,
    demand: s.demands[t.demandId].name,
    contentText: B.uniq(t.serves.map(k => S.content(s.targets[k].contentId))).join('、'),
    groupId: t.groupId,
    group: t.groupId ? S.group(t.groupId) : '待指定负责组',
    people: t.people.map(k => P(x, k)),
    peopleText: S.who(t),
    ownerId: t.ownerId,
    owner: S.owner(t),
    count: c.size(t),
    ratio: t.ratio,
    ratioText: S.sp(t.ratios ? S.pace(t) : `每天 ${t.ratio}%`),
    /** 还差几个人没点名，补齐了哪天能做完 */
    gapText: open && t.state !== '等分配' && S.man(t.groupId) === '定人' && t.phase !== '配合测试' ? gapText(x, t) : '',
    pd: t.pd,
    left,
    leftText: open
      ? S.sp(t.phase === '配合测试' ? '随测试进行' : t.state === '等分配' ? (t.pd ? `预估 ${B.num(t.pd)} 人天` : '工作量待估') : `剩余 ${B.num(left)} 人天${t.doubt ? '（待核实）' : ''}`)
      : '',
    /** 升级时说不清的剩余工作量，两个数都写出来 */
    doubtText: open && t.doubt ? S.sp(`升级前记为剩余 ${B.num(t.doubt.old)} 人天，按在组日期重新核算为 ${B.num(t.doubt.now)} 人天，更早的在组日期没有记录。请核对后更新剩余工作量`) : '',
    daysLeft: open && i.end && !i.guess ? c.cal.range(B.max(c.today, i.start), i.end).length : null,
    state: t.state,
    stateText: st.word,
    tone: st.tone,
    start: i.start,
    end: i.end,
    dates: S.range(i.start, i.end),
    datesText: open && i.noPd ? '工作量待估'
      : open && c.said(t) ? S.sp(`${S.group(t.groupId)}回复 ${S.date(i.end)}${S.can(t)}`)
      : i.stalled ? S.sp(`${S.date(i.start)}开始，等待接手，预计完成日待定`)
      : i.tooLong ? S.sp(`${i.start ? `${S.date(i.start)}开始，` : ''}${tooLong()}`)
      : !i.start ? '日期待定'
      : S.sp(`${i.guess ? '预计 ' : ''}${S.range(i.start, i.end)}`),
    planStart: t.plan ? t.plan.start : null,
    planEnd: t.plan ? t.plan.end : null,
    planText: t.plan ? S.sp(`计划 ${S.date(t.plan.end)}完成`) : '',
    late,
    overdue: !!i.overdue,
    lateText: i.tooLong ? tooLong()
      : i.overdue ? `已到期，尚未${S.endWord(t)}`
      : over || (late ? S.sp(`比计划（${S.date(t.plan!.end)}）晚 ${late} 天`) : ''),
    guess: !!i.guess,
    dueText: due,
    noDate: !!(open && S.noDate(t)),
    shared: t.serves.length > 1,
    serves: t.serves.map(k => serve(x, k)),
    servesText: S.sp(t.serves.map(k => serve(x, k)).map(k => (k.shiftId ? k.shift : `${k.name}（${k.shift}）`)).join('；') || '不随火车'),
    componentId: t.componentId,
    component: t.componentId ? s.components[t.componentId].name : '',
    srNo: t.srNo,
    arNos: t.arNos,
    retest: !!t.retest,
    lastReason: t.reason || '',
    suggest: su
      ? {
        people: ids.filter(k => k.id),
        peopleText: su.names.join('、') || '未填写人员',
        unknown: ids.filter(k => !k.id).map(k => k.name),
        ratio: su.ratio,
        pd: su.pd,
        work: su.work,
        ar: su.ar,
        text: S.sp(`DevOps 参考值：人员 ${su.names.join('、') || '未填写'}，工作量 ${su.work === '没写' ? '未填写' : su.work}`),
        maybe: maybe.map(k => ({ id: k.id, name: S.task(k.id) })),
        maybeText: maybe.length ? S.sp(`可能对应“${S.task(maybe[0].id)}”`) : ''
      }
      : null,
    hand: { code: hand.code, word: hand.word, tone: hand.tone, whoText: hand.whoText },
    now: S.now(t),
    verb: S.can(t),
    pdBy: S.pdBy(t),
    reply: replyRow(x, t),
    replies: repliesOf(x, id),
    asks: (t.asks || []).map(a => Object.assign({}, a, {
      byName: S.person(a.by),
      open: a === askOf(c, t),
      line: S.sp(
        `${S.person(a.by)}于 ${S.date(a.on)}`
          + `${a.nudge ? '提醒回复' : a.redo ? `请求重新确认${a.wantBy ? `，希望 ${S.date(a.wantBy)}${S.can(t)}` : ''}` : a.wantBy ? `请求提前至 ${S.date(a.wantBy)}` : '请求提前'}`
          + `：${a.text}`
      )
    })),
    fixed: t.state !== '等分配',
    needs, must,
    mustText: must ? S.sp(`最早截止日 ${S.date(must)}`) : '',
    scope: t.scope || '',
    version: t.versionId ? { id: t.versionId, text: work.verText(s, t.versionId) } : null,
    refPd: t.refPd || null,
    noPd: open && !t.pd && t.phase !== '配合测试',
    saidText: S.saidLate(t),
    waits,
    coord: coordOf(x, t),
    participant: part,
    note: part ? S.sp(`当前为参与人，进度由${S.owner(t)}更新`) : '',
    acts,
    more: more.filter(a => a.ok || levelOf(me) >= 3),
    startedOn: t.startedOn,
    doneOn: t.doneOn,
  };
});

const target = once(self, (x, id) => {
  const { s, c, S, me } = x,
    t = s.targets[id],
    d = c.demandOf(id),
    v = c.target[id],
    live = c.live(t),
    work = c.work(id),
    b = (type: string, p: object) => btn(c, me, type, p),
    gs = live ? groupsAt(x, work, id) : [],
    ws = live ? c.wantShift(id) : null;
  const cell = t.withdrawn ? '已撤出' : t.released ? '已发布' : t.board ? '已上车' : !t.plan ? '没排期' : v.forecast !== t.plan ? '预计改期' : '已排期';
  const miss = t.misses[t.misses.length - 1], fp = t.firstPlan, acts = [];
  if (live) {
    // 需求、排期、版本三处先摆的都是第一个：没加任务的先加任务，做完了的先记合入，别的先排期、改计划。没做完的，“记合入”往后放
    const bare = !c.split(id) && !t.merged,
      done = !c.codeIn(t) && c.split(id) && work.every(k => !isOpen(k)),
      P = b('plan.set', { items: [{ targetId: id }] }),
      M = b('target.merge', { targetIds: [id], undo: !!t.merged && c.unfixed(t).every(isOpen) }),
      E = b('target.expect', { targetId: id }),
      W = b('target.withdraw', { targetId: id });
    acts.push(...(bare ? [b('work.split', { demandId: d.id, contentId: t.contentId }), P, E, M, W] : done ? [M, P, E, W] : [P, E, M, W]));
    if (!t.plan || bare || done) acts[0].primary = acts[0].ok;
  } else if (t.withdrawn) acts.push(b('target.restore', { targetId: id }));
  return {
    id,
    name: S.target(id),
    shortName: S.targetShort(id),
    contentId: t.contentId,
    content: S.content(t.contentId),
    demandId: d.id,
    demand: d.name,
    rr: d.rr,
    kind: d.kind,
    trainId: t.trainId,
    train: S.train(t.trainId),
    color: s.trains[t.trainId].color,
    cell,
    cellText: S.sp(
      {
        已撤出: '已撤出',
        已发布: t.released ? `${S.no(t.released.shiftId)}，${S.date(t.released.on)}发布` : '',
        已上车: t.board ? `${S.no(t.board.shiftId)}，待发布` : '',
        没排期: v.earliest ? `最早可排 ${S.no(v.earliest)}` : '未排期',
        预计改期: t.plan ? `${S.no(t.plan)} → ${v.forecast ? S.no(v.forecast) : '待安排'}` : '',
        已排期: t.plan ? S.no(t.plan) : ''
      }[cell]
    ),
    expect: S.expect(id),
    oldExpect: t.released ? null : S.oldExpect(id),
    plan: shiftRef(x, t.plan),
    first: fp
      ? {
        shiftId: fp.shiftId,
        date: fp.release,
        text: S.sp(`${S.shift(fp.shiftId)}（${S.date(fp.release)}）`),
        short: s.shifts[fp.shiftId] ? S.no(fp.shiftId) : ''
      }
      : null,
    forecast: live ? shiftRef(x, v.forecast) : null,
    earliest: live && !t.plan ? shiftRef(x, v.earliest) : null,
    actual: t.released
      ? { shiftId: t.released.shiftId, date: t.released.on, text: S.shift(t.released.shiftId, 'date'), short: S.no(t.released.shiftId) }
      : null,
    fit: S.fit(id),
    why: S.why(id),
    step: S.step(id),
    gap: S.gap(id),
    changed: t.plans.length > 1,
    merged: c.codeIn(t),
    mergeText: t.merged ? S.added(id) || '已合入' : S.mergeWord(id),
    mergedOn: t.merged ? t.merged.on : null,
    boarded: t.board ? t.board.shiftId : null,
    missed: miss
      ? {
        shiftId: miss.shiftId,
        reason: miss.reason,
        on: miss.on,
        text: S.sp(
          `未随 ${S.no(miss.shiftId)}上车：${miss.reason}`
            + `${live && t.plan === miss.shiftId ? `。${v.forecast ? `下一候选班次 ${S.no(v.forecast)}` : '后续班次待安排'}` : ''}`
        )
      }
      : null,
    withdrawn: t.withdrawn ? { on: t.withdrawn.on, reason: t.withdrawn.reason } : null,
    outs: (t.outs || []).map(o => S.sp(`${S.date(o.on)}撤出：${o.reason}，${S.date(o.back)}重新纳入`)),
    planText: S.plan(id),
    plans: t.plans.map((p, i) => ({
      shiftId: p.shiftId,
      shift: p.shiftId ? S.shift(p.shiftId) : '未排期',
      release: p.release,
      on: p.on,
      by: S.person(p.by),
      reason: p.reason || '',
      first: i === 0,
      text: S.sp(
        `${S.date(p.on)}，${S.person(p.by)}`
          + `${!p.shiftId ? '取消排期' : `${i ? '调整为' : '排入'}${S.shift(p.shiftId)}${p.release ? `（${S.date(p.release)}发布）` : ''}`}`
          + `${p.reason ? `：${p.reason}` : ''}`
      )
    })),
    risks: S.risks(id).map(r => riskOf(x, r)),
    early: v.early ? { shiftId: v.early, text: S.sp(`按当前进度，最早可随 ${S.no(v.early)}发布。计划不会自动提前`) } : null,
    tasks: work.length,
    openTasks: work.filter(isOpen).length,
    groups: gs,
    groupsText: live ? groupsLine(x, gs, work) : '',
    unsplit: live ? S.unsplit(work) || (work.length && !t.merged ? S.bare(id) : '') : '',
    groupsShort: !live
      ? ''
      : S.unsplit(work) || (gs.length ? S.sp(`已回复 ${gs.filter(g => g.replied).length}/${gs.length} 个组`) : groupsLine(x, gs, work)),
    ready: live && S.ready(id).ok,
    lackText: live ? S.ready(id).lack : '',
    cand: live && !t.plan && v.known
      ? {
        shiftId: v.known,
        sure: S.ready(id).ok,
        text: S.sp(S.ready(id).ok ? `排入${S.shift(v.known)}` : `${S.ready(id).lack}，初步估算最早可排${S.shift(v.known)}`),
        act: b('plan.set', { items: [{ targetId: id, shiftId: v.known }] })
      }
      : null,
    needShift: ws && ws.shiftId
      ? { shiftId: ws.shiftId, text: S.sp(`${S.shift(ws.shiftId, 'short')}${S.basis(ws)}`), basis: ws.basis }
      : null,
    spent: B.num(spent(x, everWork(x, id))),
    acts,
  };
});
// 已经投入的人天：按历史段实际占用算。还在做的只算到昨天，“还要”从今天算起，两个数一个分界
const gapText = (x: Look, t: Task): string => {
  const n = x.c.crew(t).gap;
  return !n ? '' : x.S.spread(t) || x.S.sp(`${B.num(n)} 人待分配`);
};
const spent = (x: Look, ts: readonly Task[]) => B.sum(ts, t => B.sum(t.segs, g => {
  const to = g.to || B.addDays(x.c.today, -1);
  return to < g.from ? 0 : B.sum(x.c.cal.range(g.from, B.min(to, x.c.today)), d => x.c.segUse(t, g, d)) / 100;
}));
// 算投入时，拆开前的、停掉的那几条做过的也算
const everWork = (x: Look, tid: Id) => tasksFor(x.c, tid).filter(t => t.phase !== '配合测试' && t.segs.length);
const riskOf = (x: Look, r: Risk) => ({
  code: r.code,
  title: r.title,
  text: r.text,
  tone: r.tone,
  who: r.who.map(i => P(x, i)),
  whoText: r.who.length ? x.S.people(r.who) : '',
  to: r.to,
  targetId: r.targetId,
  target: r.targetId ? x.S.target(r.targetId) : '',
  act: riskAct(x, r)
});
// 单号要产品自己关联，别人看到的是提醒他
const riskAct = (x: Look, r: Risk) => (
  !r.act ? null
    : r.code === '没有 RR' && x.c.demandOf(r.targetId).by !== (x.me || {}).id ? btn(x.c, x.me, 'demand.askRR', r.act.payload)
    : btn(x.c, x.me, r.act.type, r.act.payload)
);

/* ---------- 负载 ---------- */
/** 某一天占着的一件事，写给人看的 */
interface LoadItem {
  id: Id;
  kind: BusyItem['kind'];
  name: string;
  ratio: number;
  demandId: Id | null;
  demand: string;
  trainId: Id | null;
  color: number;
  shiftId: Id | null;
  shift: string;
  /** 供哪几班用 */
  shifts: Id[];
  shared: boolean;
  expected: boolean;
  /** 是不是正在看的那一班的 */
  on: boolean;
  /** 接了还没定人，照试算落在这天 */
  est?: true;
}
const items = (x: Look, list: readonly (Pick<BusyItem, 'ratio'> & Partial<BusyItem>)[], on?: Id | null): LoadItem[] => list.map(i => {
  const { s, S } = x;
  if (i.taskId) {
    const t = s.tasks[i.taskId],
      sv = t.serves.map(k => serve(x, k)).filter(k => k.shiftId).sort(B.by(k => x.c.shift[k.shiftId!].release)),
      f = sv[0];
    return {
      id: i.taskId,
      kind: '任务',
      name: S.task(i.taskId),
      ratio: i.ratio,
      demandId: t.demandId,
      demand: s.demands[t.demandId].name,
      trainId: f ? f.trainId : (t.serves[0] ? s.targets[t.serves[0]].trainId : null),
      color: f ? s.trains[f.trainId].color : t.serves[0] ? s.trains[s.targets[t.serves[0]].trainId].color : 0,
      shiftId: f ? f.shiftId : null,
      shift: sv.length ? sv.map(k => k.shift).join('；')
        : t.serves.length ? (t.serves.every(k => s.targets[k].withdrawn) ? '已撤出' : '未排期')
        : '不随火车',
      shifts: sv.map(k => k.shiftId!),
      shared: t.serves.length > 1,
      expected: !!i.expected,
      on: on ? sv.some(k => k.shiftId === on) : false
    };
  }
  if (i.shiftId)
    return {
      id: i.shiftId,
      kind: i.kind!,
      name: S.sp(`${S.shift(i.shiftId, 'short')} ${i.kind}`),
      ratio: i.ratio,
      demandId: null,
      demand: '',
      trainId: s.shifts[i.shiftId].trainId,
      color: s.trains[s.shifts[i.shiftId].trainId].color,
      shiftId: i.shiftId,
      shift: S.shift(i.shiftId, 'short'),
      shifts: [i.shiftId],
      shared: false,
      expected: false,
      on: on === i.shiftId
    };
  if (i.kind === '借调') {
    const l = B.pick(s.loans ?? {}, i.loanId);
    return {
      id: i.loanId ?? i.groupId ?? i.key!, kind: '借调',
      name: l ? `借给${S.group(l.groupId)}，待落实人员` : i.groupId ? `投入${S.group(i.groupId)}` : '借调',
      ratio: i.ratio, demandId: null, demand: '', trainId: null, color: 0, shiftId: null, shift: '', shifts: [], shared: false, expected: false, on: false
    };
  }
  return {
    id: i.otherId!,
    kind: '需求外工作',
    name: s.others[i.otherId!]?.name ?? '其他投入（没有明细）',
    ratio: i.ratio,
    demandId: null,
    demand: '',
    trainId: null,
    color: 0,
    shiftId: null,
    shift: '',
    shifts: [],
    shared: false,
    expected: false,
    on: false
  };
});
/** 过了的一天：数照当天冻结的，名字按现在的叫法 */
const frozen = (x: Look, kind: 'person' | 'group', id: Id, d: Day): (DayLoad & { none?: true }) => {
  const { s } = x, day = cbNow().past?.[d], one = day?.people[id], row = kind === 'person' ? one : day?.groups[id];
  if (!day || !row) return { date: d, cap: 0, used: 0, over: 0, leave: '', items: [], none: true };
  const back = ([key, ratio, at]: FrozenItem): BusyItem => {
    const it = { key, ratio, expected: false }, [shiftId, what, own] = key.split(':'), groupId = at ?? own;
    // 算在哪个组看当天记的。早先没记的不拿现在的组去补
    if (s.tasks[key]) return { ...it, kind: '任务', taskId: key, groupId: at };
    if (B.pick(s.loans ?? {}, key)) return { ...it, kind: '借调', loanId: key, groupId: at };
    if (key.includes('>')) return { ...it, kind: '借调', groupId: key.split('>')[1] };
    if (s.shifts[shiftId] && (what === '全量测试' || what === '开发修复')) return { ...it, kind: what, shiftId, groupId };
    return { ...it, kind: '需求外工作', otherId: key, groupId: at };
  };
  let items = (one?.items || []).map(back);
  if (kind === 'group') {
    // 各人的，加上没点名的；认不出来的合成一笔。按人数的组不点名，全在组里记着
    const sum = new Map<string, BusyItem>(), pool = day.groups[id];
    for (const i of [...pool.own === undefined ? Object.values(day.people).flatMap(p => p.items.map(back)).filter(i => i.groupId === id) : [], ...(pool.items || []).map(back)])
      sum.set(i.key, { ...i, ratio: i.ratio + (sum.get(i.key)?.ratio || 0) });
    const known = B.sum([...sum.values()], i => i.ratio), rest = row.used - known;
    items = rest < 0 ? [] : [...sum.values()];
    if (rest) items.push({ key: 'rest', kind: '需求外工作', otherId: 'rest', ratio: rest < 0 ? row.used : rest, expected: false });
  }
  return {
    date: d,
    cap: row.cap,
    used: row.used,
    over: Math.max(0, row.used - row.cap),
    leave: one && kind === 'person' ? one.leave : '',
    items
  };
};
const dayOf = (x: Look, kind: 'person' | 'group', id: Id, d: Day): DayLoad & { none?: true } => (
  d < x.c.today ? frozen(x, kind, id, d) : (kind === 'person' ? x.c.pday : x.c.gday)(id, d)
);
const bars = (x: Look, kind: 'person' | 'group', id: Id, w?: Win, on?: Id | null) => days(x, w).map(d => {
  const y = dayOf(x, kind, id, d);
  return {
    date: d,
    work: true,
    cap: y.cap,
    used: y.used,
    over: y.over,
    leave: y.leave,
    items: [...items(x, y.items, on), ...estAt(x, kind, id, d, on)],
    /** 这一天没有人力记录：那时还没用看板 */
    ...y.none && { none: true as const }
  };
});
// 接了、还没定人的，照试算落在这几天：只给图上画斜纹，不算进 used
const estAt = (x: Look, kind: 'person' | 'group', id: Id, d: Day, on?: Id | null) => ests(x.c)
  .filter(e => e.days.includes(d) && (kind === 'person' ? e.people.includes(id) : e.groupId === id))
  .flatMap(e => {
    const n = e.tail?.on === d ? e.tail.n : null;
    const ratio = kind === 'group' ? n ?? e.ratio * e.count
      : n === null ? e.ratio : portion(e.people.filter(p => !x.c.leave(p, d)).map(p => ({ id: p, ratio: e.ratio })), n).get(id) || 0;
    return ratio ? items(x, [{ taskId: e.taskId, ratio }], on) : [];
  })
  .map(i => Object.assign(i, { est: true as const }));
// 一个人在某几天的负载条，去掉某一班自己的那笔
export const barsOn = (c: Calc, pid: Id, ds: readonly Day[], skipShift: Id) => {
  const x: Look = { c, s: c.s, S: sayer(c), me: meNow()! };
  return ds.map(d => {
    const y = c.pday(pid, d), l = y.items.filter(i => i.shiftId !== skipShift), used = B.sum(l, i => i.ratio);
    return { date: d, work: true, cap: y.cap, used, over: Math.max(0, used - y.cap), leave: y.leave, items: items(x, l) };
  });
};
// 指定了从哪天看起的，只看那一段；没指定就看今天起
const oversIn = (x: Look, kind: 'person' | 'group', id: Id, w?: Win) => (
  w?.from
    ? x.c.spans(days(x, w).map(d => dayOf(x, kind, id, d)).filter(d => d.over > 0), (a, b) => a.used === b.used && a.cap === b.cap)
    : x.c.overs(kind, id)
);
const overs = (x: Look, kind: 'person' | 'group', id: Id, w?: Win) => oversIn(x, kind, id, w).map(o => ({
  from: o.from,
  to: o.to,
  used: o.last.used,
  cap: o.last.cap,
  over: o.last.over,
  leave: o.last.leave,
  text: kind === 'person' ? x.S.overText(id, o) : x.S.gOverText(id, o),
  items: items(x, o.last.items)
}));
// 一句话说清一个人忙不忙
const busy = (x: Look, id: Id, w?: Win) => {
  const { c, S } = x, o = oversIn(x, 'person', id, w)[0], p = x.s.people[id];
  if (!p.max) return { text: '不安排工作', tone: 'idle' };
  if (o)
    return { text: S.sp(o.last.leave ? `${S.range(o.from, o.to)}请假，期间仍有工作安排` : `${S.range(o.from, o.to)}已排 ${o.last.used}%`), tone: 'bad' };
  const ds = days(x, w).map(d => dayOf(x, 'person', id, d)),
    full = c.spans(ds.filter(d => d.cap && d.used >= d.cap), () => true)[0],
    lv = c.spans(ds.filter(d => d.leave), () => true)[0],
    mx = Math.max(0, ...ds.map(d => d.used));
  if (ds.every(d => 'none' in d)) return { text: '没有人力记录', tone: 'idle' };
  const t = !mx ? '未安排工作' : full ? `${S.range(full.from, full.to)}已排满` : `单日最高 ${mx}%`;
  return { text: S.sp(lv ? `${t}，${S.range(lv.from, lv.to)}请假` : t), tone: full ? 'warn' : mx ? 'ok' : 'idle' };
};

/* ---------- 班次 ---------- */
const inShift = index(
  c => B.list(c.s.targets).filter(t => !t.withdrawn),
  t => [dutyShift(t)]
);
// 计划这一班的，加上还没排、产品期望这一班的
const wantIn = (x: Look, id: Id) => B.uniq([
  ...inShift(x.c, id).map(t => t.id),
  ...wishIn(x.c, id).map(t => t.id)
]);
// 还没排，产品期望、部件版本对着这一班的
export const wishIn = index(c => B.list(c.s.targets).filter(t => c.live(t) && !t.plan), (t, c) => [c.wantShift(t.id).shiftId]);
// 目标数全站只数已排期的，还没排的另写这一句。产品期望这一班的叫“期望加入”，只是部件版本对得上的叫“可能加入”
const wishText = (l: readonly Target[], plan: number) => {
  const n = l.filter(t => t.expect).length, may = l.length - n;
  return l.length ? `${plan ? '另有 ' : ''}${[n && `${n} 个期望加入`, may && `${may} 个可能加入`].filter(Boolean).join('、')}` : '';
};
// 这一班带哪些部件、各选了哪个版本
const compsAt = (x: Look, id: Id) => {
  const { s, c, S } = x, k = s.shifts[id];
  return work.compsOf(s, id).filter(i => s.components[i]).map(i => {
    const v = work.verOf(s, id, i),
      q = s.components[i],
      by = c.codeBy(id, i),
      others = v ? shiftsBy(c, v).filter(h => h.id !== id && !h.off) : [];
    return {
      componentId: i,
      name: q.name,
      project: q.project || '',
      versionId: v,
      no: v ? s.versions[v].no : '',
      chosen: !!v,
      draft: !!v && !!s.versions[v].draft,
      guess: (v && s.versions[v].draft?.guess) || '',
      /** 核实到哪一步；发布以后更正过的，发布时写的是哪个号 */
      check: v ? source.verSay(s, S, s.versions[v], false) : null,
      was: v && k.released?.nos?.[i] !== s.versions[v].no ? k.released?.nos?.[i] ?? '' : '',
      settle: v ? btn(c, x.me, 'ver.settle', { shiftId: id, componentId: i }) : null,
      text: v ? S.sp(B.verName(q.name, s.versions[v].no)) : S.sp(`${q.name}：待选择版本`),
      lead: c.lead(id, i),
      own: (k.maps.find(m => m.componentId === i) || { lead: null }).lead !== null,
      codeBy: by,
      byText: S.sp(`代码就绪截止日 ${S.date(by)}`),
      others: others.map(h => ({ shiftId: h.id, name: S.shift(h.id, 'short') })),
      othersText: others.length ? S.sp(`与${others.map(h => S.shift(h.id)).join('、')}共用`) : ''
    };
  });
};
// 只差 RR 号的：几条、等谁、哪天以前。各处都从这里取
const rrOf = (x: Look, ids: readonly Id[]) => {
  const { c, S } = x, l = ids.filter(i => S.fit(i).code === '没有 RR'), ds = B.uniq(l.map(i => c.demandOf(i).id));
  return ds.length
    ? {
      n: ds.length,
      text: `${ds.length} 条需求未关联 RR`,
      tip: S.sp(
        ds.map(i => `“${x.s.demands[i].name}”：${S.risks(l.find(k => c.demandOf(k).id === i)!).find(k => k.code === '没有 RR')!.text}`).join(
          '；'
        )
      ),
      tone: (l.some(i => S.fit(i).tone === 'warn') ? 'warn' : 'idle') as Tone
    }
    : null;
};
// 这一班各组接得怎么样：一句结论、一行数，和给时间轴画的差的那几段。封了版就没有接单的事，照原来的说
const NONE = '暂无交付计划';
// 这一班的日期和火车规则不一样：只看会动日期的几项，测试人天单独设过的不算
const ownDates = (s: State, { over, base, trainId }: Shift) => {
  const { rule } = s.trains[trainId];
  return !!over.seal
    || (!!over.release && over.release !== base)
    || (['crowd', 'crowdDays', 'fixDays', 'testDays', 'lead'] as const).some(i => over[i] !== undefined && over[i] !== rule[i]);
};
// 还没有就绪日的是哪几个组：两个以内点名
const undated = ({ c, S }: Look, ids: readonly Id[]) => {
  const g = B.uniq(ids.flatMap(i => c.work(i)).filter(t => isOpen(t) && t.groupId && !c.endOf(t)).map(t => t.groupId));
  return !g.length ? '就绪日待定' : `${g.length > 2 ? `${g.length} 个组` : g.map(S.group).join('、')}的就绪日待定`;
};
/** 时间轴上画的：从该好的那天到预计好的那天 */
interface GapRow { from: Day; to: Day; late: number; kind: string; name: string; text: string }
const takeAt = (x: Look, id: Id, line: string, tone: Tone) => {
  const { s, c, S } = x,
    k = s.shifts[id],
    ids = wantIn(x, id),
    n = numsOf(x, ids),
    on = new Set(ids),
    plan = inShift(c, id).length,
    r = (text: string, tone: Tone, gaps: GapRow[] = []) => ({
      text: S.sp(text),
      tone, gaps,
      note: S.sp(
        [
          plan ? `${plan} 个目标` : '',
          wishText(wishIn(c, id), plan),
          n.wait && `${n.wait} 项待接单`,
          n.unsplit && `${n.unsplit} 项待分工`,
          ...compsAt(x, id).filter(q => q.others.length).slice(0, 1).map(q => `${q.name} 与 ${q.others.map(o => o.name).join('、')}共用`)
        ]
          .filter(Boolean)
          .join(' · ')
      )
    });
  // 封版了还有没定的，说的是定不定上车，不再说有没有风险。和“要先处理的”、这一班的页头一个说法
  const seal = c.shift[id].seal, left = ahead(k) && seal <= c.today ? boardOf(c, id).length : 0;
  if (left) return r(`${left} 个目标待确认上车`, seal === c.today ? 'warn' : 'bad');
  if (!ahead(k) || seal <= c.today) return r(line, tone);
  if (!ids.length) return r('暂无交付计划', 'idle');
  const l = coordForAny(c, on),
    // 不一定指得到哪一条任务：等看板以外的依赖，或者排到日历以外了
    miss = l.flatMap(q => q.miss.filter(w => w.shiftId === id).map(w => ({ t: q.t, end: q.end, w }))),
    stale = l.filter(q => q.kind === '过期'),
    quiet = l.filter(q => q.kind === '没回复'),
    wait = B.uniq(waitForAny(c, on).filter(g => !g.old).map(g => g.name)),
    bare = ids.filter(i => c.live(s.targets[i]) && !s.targets[i].merged && !c.split(i));
  const risky = ([code, word, tone]: [Fit['code'], string, Tone]) => {
    const l = ids.filter(i => S.fit(i).code === code);
    return l.length
      ? Object.assign(r(`${l.length} 个目标${word}`, tone), {
        note: '已派发的组均已接单',
        tip: [
          S.sp(
            l.map(i =>
              `${S.target(i)}：`
              + `${(k => (!k ? S.fit(i).text : k.code === '没有余量' ? `${k.text}，${k.title}` : S.riskShort(k)).replace('：', '，'))(S.risks(i)[0])}`
            ).join('；')
          ),
          r('', '').note
        ]
          .filter(Boolean)
          .join('\n')
      })
      : null;
  };
  // 都是同一种截止日的，写明是联调、提测还是测试
  const gaps = miss.flatMap(({ t, end, w }) => (t && end && w.by
    ? [{ from: w.by, to: end, late: w.late, kind: S.point(t), name: S.task(t.id), text: S.sp(`${S.task(t.id)}晚 ${w.late} 天`) }]
    : [])),
    step = B.uniq(miss.map(m => (m.t ? S.can(m.t).replace(/^可(完成)?|^能/, '') : ''))),
    kind = step.length === 1 ? step[0] : '';
  // 组长回复的叫计划，系统按进度算的叫预计
  if (miss.length) {
    const n = Math.max(...miss.map(m => m.w.late)),
      said = miss.filter(m => m.t && S.byLead(m.t)).length,
      how = said === miss.length ? '计划' : !said ? '预计' : '';
    return r(
      `${miss.length} 项${!n ? '预计延期' : miss.length > 1 ? `${how && kind}${how}延期，最多晚 ${n} 天` : `${kind}${how}晚 ${n} 天`}`,
      'bad', gaps
    );
  }
  if (stale.length) return r(`${stale.length} 项已回复的就绪日已过`, 'bad');
  if (quiet.length) {
    const l = B.uniq(quiet.flatMap(q => q.groupIds)), text = `${Math.max(...quiet.map(q => q.days!))} 天未回复`;
    return Object.assign(r(`${l.length} 个组 ${text}`, 'warn'), { tip: S.sp(`${S.join(l.map(S.group))} ${text}`) });
  }
  const un = B.uniq(ids.flatMap(i => c.work(i))).filter(c.loose);
  return wait.length ? Object.assign(r(wait.length > 2 ? S.waitFor(wait) : `待${S.join(wait)}回复`, 'idle'), {
    tip: S.sp(`待${S.join(wait)}回复`)
  })
    : n.unsplit ? r(n.unsplit === un.length ? S.unsplit(un) : `${n.unsplit} 项任务待分工`, 'idle')
    : bare.length ? r(`${bare.length} 个目标${S.bare(...bare)}`, 'idle')
    : ids.every(i => !c.work(i).some(t => isOpen(t) && c.guessy(t)))
      ? risky(['赶不上', '预计延期', 'bad'])
        || risky(['有风险', '有风险', 'warn'])
        || (q => (
          q
            ? Object.assign(r(q.text, q.tone), { note: '已派发的组均已接单', tip: [q.tip, r('', '').note].filter(Boolean).join('\n') })
            : r('已派发的组均已按期接单', 'ok')
        ))(rrOf(x, ids))
    : r(line === NONE ? undated(x, ids) : line, tone);
};
/* 一个班次实际做到哪：从最早开始的任务，画到今天（还有没做完的）或最后做完那天；一项都没开始是 null
   on：还没封版，有目标已经开始、还没收尾（任务没做完，或者还没登记合入）。“进行中”全站只按这一条数，首页、版本页、时间轴都用它 */
const actual = (c: Calc, id: Id) => {
  const ts = inShift(c, id),
    begun = (t: Target) => c.work(t.id).filter(k => k.startedOn),
    w = B.uniq(ts.flatMap(begun)),
    open = w.filter(isOpen);
  if (!w.length) return null;
  return {
    from: B.min(w.map(k => k.startedOn)),
    to: open.length ? c.today : B.max(w.map(k => k.doneOn)),
    n: open.length,
    on: c.shift[id].seal >= c.today && ts.some(
      t => !t.released && !t.misses.some(m => m.shiftId === id) && begun(t).length > 0 && (!c.codeIn(t) || c.work(t.id).some(isOpen))
    )
  };
};
/** 图上数目标时归哪一类；差 RR 号的算来得及，另记一个数 */
const FIT_AS = { 赶得上: 'ok', '没有 RR': 'ok', 有风险: 'risk', 赶不上: 'bad', 没定人: 'idle', 没排期: 'idle', 不用看: 'done' } as const;
const shift = once(self, (x, id) => {
  const { s, c, S } = x,
    k = s.shifts[id],
    y = c.shift[id],
    tr = s.trains[k.trainId],
    list = c.shiftsOf(k.trainId).filter(q => q.kind === '常规'),
    i = list.findIndex(q => q.id === id),
    prev = i > 0 ? list[i - 1] : null,
    ts = inShift(c, id),
    st = S.shiftState(id);
  const n = { total: ts.length, ok: 0, risk: 0, bad: 0, idle: 0, done: 0, rr: 0 };
  for (const t of ts) {
    const { code } = S.fit(t.id);
    n[FIT_AS[code]]++;
    if (code === '没有 RR') n.rr++;
  }
  const rr = n.rr ? rrOf(x, ts.map(t => t.id)) : null;
  const start = k.kind === '补丁' ? c.cal.add(y.seal, -3) : prev ? c.cal.next(c.shift[prev.id].seal) : c.cal.add(y.seal, -20);
  const line = k.off && !n.total ? '该班次不发车'
    : !n.total ? (k.kind === '补丁' ? '补丁班次暂无交付内容' : NONE)
    : k.released ? `已交付 ${n.total} 个目标`
    : n.bad ? `${n.bad} 个目标预计延期`
    : n.risk ? `${n.risk} 个目标有风险`
    : n.idle ? `${n.idle} 个目标${S.lackWords(ts.filter(t => ['没定人', '没排期'].includes(S.fit(t.id).code)).map(t => t.id))}`
    : n.done === n.total ? `${n.total} 个目标${n.total > 1 ? '均' : ''}已上车`
    : `${n.total > 1 ? '均' : ''}预计按期${rr ? `，${rr.text}` : ''}`,
    calm: Tone = n.bad ? 'bad' : n.risk ? 'warn' : n.idle ? 'idle' : rr ? rr.tone : n.total ? 'ok' : 'idle';
  return {
    id,
    no: k.no,
    name: S.shift(id),
    shortName: S.shift(id, 'short'),
    dateName: S.shift(id, 'date'),
    trainId: k.trainId,
    train: tr.name,
    color: tr.color,
    kind: k.kind,
    patch: k.kind === '补丁',
    patchFor: k.patchFor || '',
    repairOf: k.repairOf ? { id: k.repairOf, name: S.shift(k.repairOf) } : null,
    start,
    actual: actual(c, id),
    seal: y.seal,
    testFrom: y.testFrom,
    testTo: y.testTo,
    crowdFrom: y.crowdFrom,
    crowdTo: y.crowdTo,
    fixFrom: y.fixFrom,
    fixTo: y.fixTo,
    release: y.release,
    releasedOn: k.released ? k.released.on : null,
    custom: ownDates(s, k),
    state: st.word,
    stateWord: st.show,
    tone: st.tone,
    stateText: st.text,
    count: n,
    line,
    fitTone: calm,
    testDays: y.testDays,
    testPd: y.testPd,
    crowdDays: y.crowdDays,
    fixDays: y.fixDays,
    lead: y.lead,
    datesText: S.sp(`${S.date(y.seal)}封版，${k.released ? `${S.date(k.released.on)}已发布` : `${S.date(y.release)}发布`}`),
    maps: k.maps.filter(m => m.versionId).length,
    comps: compsAt(x, id),
    nums: Object.assign(numsOf(x, ts.map(t => t.id)), { expected: wantIn(x, id).length - ts.length }),
    take: takeAt(x, id, line, calm)
  };
});
// 全量测试没安排好，离封版 10 个工作日以内才标黄
export const fullSoon = (c: Calc, id: Id) => c.cal.gap(c.today, c.shift[id].seal) <= 10;
const full = (x: Look, id: Id) => {
  const { s, c, S, me } = x, k = s.shifts[id], y = c.shift[id];
  if (!y.testFrom || k.off)
    return { soon: false, need: 0, short: 0, arranged: 0, gap: 0, rows: [], line: k.off ? '本班次不发车' : '本班次不安排全量测试', act: null, clash: [] };
  const testFrom = y.testFrom, testTo = y.testTo!;
  const rows = k.full.map(r => ({
    groupId: r.groupId,
    group: S.group(r.groupId),
    kind: r.kind,
    pd: r.pd,
    people: r.people.map(q => Object.assign(P(x, q.id), { ratio: q.ratio })),
    text: S.sp(
      `${S.group(r.groupId)} ${B.num(r.pd)} 人天`
        + `${r.people.length ? `：${r.people.map(q => `${S.person(q.id)} ${q.ratio}%`).join('、')}` : s.groups[r.groupId].mode === '人数' || k.released || c.today > testTo ? '' : '，待分配人员'}`
    )
  }));
  const past = !!k.released || c.today > testTo,
    got = B.sum(rows.filter(r => r.kind === '全量测试'), r => r.pd),
    gap = past ? 0 : Math.max(0, y.testPd - got),
    noOne = !past && rows.some(r => r.kind === '全量测试' && !r.people.length && s.groups[r.groupId].mode === '名单');
  const clash = B.list(s.shifts)
    .filter(q =>
      q.id !== id
      && ahead(q)
      && s.trains[q.trainId].status !== '归档'
      && c.shift[q.id].testFrom
      && c.shift[q.id].testFrom! <= testTo
      && c.shift[q.id].testTo! >= testFrom
    )
    .map(q => ({
      id: q.id,
      name: S.shift(q.id, 'short'),
      text: S.sp(`与${S.shift(q.id)}的全量测试时间重叠（${S.range(c.shift[q.id].testFrom, c.shift[q.id].testTo)}），须分别安排人力`)
    }));
  // 还缺多少、缺在哪一层，和测试安排同一个说法：S.fullSay
  const short = past ? 0 : fullShort(c, id, k.full), lack = S.fullLack(short);
  return {
    soon: fullSoon(c, id),
    need: y.testPd,
    short, lack,
    days: y.testDays,
    from: y.testFrom,
    to: y.testTo,
    dates: S.range(y.testFrom, y.testTo),
    arranged: got,
    gap,
    noPeople: noOne,
    past, rows, clash,
    line: S.sp(
      past
        ? `全量测试 ${S.range(y.testFrom, y.testTo)}（${y.testDays} 天），已分到组 ${B.num(got)} 人天`
        : `全量测试 ${S.fullSay({ need: y.testPd, short, gap, from: y.testFrom, to: y.testTo, days: y.testDays })}`
          + `${y.testPd && !lack && noOne ? '，待分配人员' : ''}`
    ),
    act: btn(c, me, 'full.set', { shiftId: id })
  };
};
const viewShift = (id: Id) => {
  const x = look(), { s, c, S, me } = x, k = s.shifts[id];
  if (!k) return null;
  const y = c.shift[id], card = shift(x, id), b = (t: string, p = {}) => btn(c, me, t, { shiftId: id, ...p });
  const all = targetsIn(c, k.trainId).filter(t => !t.withdrawn),
    at = (t: Target) => (t.released || t.board)?.shiftId,
    live = all.filter(t => c.live(t)),
    G = (key: string, title: string, list: readonly Target[], note?: string) => ({
      key, title,
      note: note || '',
      items: list.map(t => target(x, t.id))
    });
  const mine = live.filter(t => t.plan === id),
    // 发布的时候漏了登记的，也是没上车
    missed = (t: Target) => t.misses.some(m => m.shiftId === id) || (!!k.released && t.plan === id && c.live(t)),
    // 原来排在这一班、后来改走的：封版以前改的计划，和没上车以后改的。发布以后也留着
    gone = all.filter(t => t.plan !== id && at(t) !== id && (missed(t) || t.plans.some(p => p.shiftId === id))),
    wish = (l: readonly Target[]) => {
      const n = l.filter(t => t.expect).length, may = l.length - n;
      return G(
        'wish',
        `${[n && '期望', may && '可能加入'].filter(Boolean).join('或')}本班次，尚未排期`,
        l,
        n && may ? `${n} 个产品期望随本班次发布；${may} 个按部件版本可能加入。排期后才计入本班次` : `${may ? '按部件版本可能加入' : '产品期望随本班次发布'}，排期后才计入本班次`
      );
    };
  const groups = [
    G('late', '计划本班次，预计延期', mine.filter(t => !missed(t) && c.target[t.id].forecast !== id)),
    ...([['dev', '开发未完成', false], ['open', '合入待确认', true]] as const).map(
      ([k, w, done]) => G(k, w, mine.filter(t => !c.codeIn(t) && !missed(t) && c.target[t.id].forecast === id && S.devDone(t.id) === done))
    ),
    G('merged', '已合入，待确认上车', mine.filter(t => c.codeIn(t) && !missed(t))),
    G('board', '已上车', all.filter(t => t.board && !t.released && at(t) === id)),
    G('done', '已发布', all.filter(t => t.released && at(t) === id)),
    G('missed', '未上车，后续班次待定', live.filter(t => missed(t) && t.plan === id)),
    G('moved', '原计划本班次，已改至其他班次', gone.filter(t => c.target[t.id].early !== id)),
    G('carry', '预计由更早班次延期至本班次', live.filter(t => t.plan && t.plan !== id && c.target[t.id].forecast === id && !missed(t))),
    G('early', '可提前至本班次', live.filter(t => c.target[t.id].early === id), '计划不会自动提前，如需提前请先调整计划'),
    wish(live.filter(t => !t.plan && c.wantShift(t.id).shiftId === id))
  ].filter(g => g.items.length);
  const rows = B.uniq([...boardList(c, id), ...live.filter(t => c.target[t.id].early === id)]).map(t => {
    const d = c.demandOf(t.id), no = d.kind === '需求' && !d.rr;
    return {
      target: target(x, t.id),
      merged: c.codeIn(t),
      ok: c.codeIn(t) && !no,
      reason: no ? '未关联 RR，须先关联再确认上车' : c.codeIn(t) ? '' : S.mergeWord(t.id),
      extra: t.plan !== id,
      warn: S.sp(c.work(t.id).filter(isOpen).map(w => S.task(w.id)).join('、'))
    };
  });
  const tids = new Set(inShift(c, id).concat(live.filter(t => c.target[t.id].forecast === id)).map(t => t.id)),
    tasks = tasksForAny(c, tids).filter(t => t.state !== '已取消');
  const span = c.cal.range(card.start, y.release),
    who = B.list(s.people)
      .map(p => {
        const m = new Map<string, { i: BusyItem; from: Day; to: Day }>();
        for (const d of span)
          for (const i of c.pday(p.id, d).items)
            if (i.shiftId === id || (i.taskId && s.tasks[i.taskId].serves.some(q => tids.has(q)))) {
              const o = m.get(i.key) || { i, from: d, to: d };
              o.to = d;
              m.set(i.key, o);
            }
        if (!m.size) return null;
        const list = [...m.values()].map(o => {
          const q = items(x, [o.i])[0];
          return Object.assign(q, {
            from: o.from,
            to: o.to,
            text: S.sp(`${q.demand ? `${q.demand} · ` : ''}${q.name}，每天 ${q.ratio}%，${S.range(o.from, o.to)}${q.shared ? '（共用）' : ''}`)
          });
        });
        return {
          id: p.id,
          name: p.name,
          groupId: groupsOn(p, c.today)[0] || null,
          group: S.homes(p.id),
          busy: busy(x, p.id),
          items: list,
          shared: list.some(q => q.shared)
        };
      })
      .filter(p => p !== null);
  const maps = k.maps.filter(m => m.versionId).map(m => {
    const v = s.versions[m.versionId!],
      others = shiftsBy(c, v.id).filter(q => q.id !== id && !q.off),
      by = c.codeBy(id, v.componentId),
      ld = c.lead(id, v.componentId);
    return {
      versionId: v.id,
      name: S.version(v.id),
      component: s.components[v.componentId].name,
      no: v.no,
      project: s.components[v.componentId].project,
      own: m.lead !== null,
      lead: ld,
      codeBy: by,
      text: S.sp(`代码就绪截止日 ${S.date(by)}${ld ? `（封版前 ${ld} 个工作日）` : '（封版当日）'}`),
      others: others.map(q => ({ id: q.id, name: S.shift(q.id, 'short') })),
      othersText: others.length ? S.sp(`与${others.map(q => S.shift(q.id)).join('、')}共用`) : '',
      srs: B.list(s.srs).filter(r => r.managed && r.versionId === v.id).map(
        r => ({ no: r.no, name: r.name, demandId: r.demandId, demand: r.demandId ? s.demands[r.demandId].name : '' })
      )
    };
  });
  const steps: [key: string, label: string, from: Day | null, to: Day | null][] = [
    ['seal', '封版', y.seal, y.seal],
    ['test', '全量测试', y.testFrom, y.testTo],
    ['crowd', '众测', y.crowdFrom, y.crowdTo],
    ['fix', '问题修复', y.fixFrom, y.fixTo],
    ['release', '发布', y.release, y.release]
  ];
  const dates = steps.flatMap(([key, label, from, to]) => (
    from && to ? [{ key, label, from, to, text: S.range(from, to), past: to < c.today, now: from <= c.today && c.today <= to }] : []
  ));
  const settle: Record<Id, { text: string; tone: Tone }> = {};
  for (const t of all) {
    if (at(t) === id) settle[t.id] = { text: t.released ? '已发布' : '已上车', tone: 'done' };
    else if (c.live(t) && missed(t) && t.plan === id) settle[t.id] = { text: '未上车，后续班次待定', tone: 'warn' };
    else if (gone.includes(t)) {
      const to = at(t) || t.plan, why = missed(t) ? '' : t.plans[t.plans.findLastIndex(p => p.shiftId === id) + 1]?.reason;
      settle[t.id] = {
        text: S.sp(`${missed(t) ? '未上车，' : ''}${to ? `已调整至 ${S.no(to)}` : '未排期'}${why ? `，原因：${why}` : ''}`),
        tone: 'idle'
      };
    }
  }
  const acts = k.released
    ? []
    : [
      b('shift.board'),
      b('shift.release'),
      b('shift.edit'),
      b('version.map'),
      btn(c, me, 'import.version', { shiftId: id }),
      btn(c, me, 'source.refresh', { scope: 'shift', id }),
      b('full.set'),
      b('shift.remove')
    ],
    main = acts.find(a => a.ok && (boardOf(c, id).length && c.today >= y.seal ? a.type === 'shift.board' : a.type === 'shift.release'));
  if (main) main.primary = true;
  return Object.assign({}, card, {
    dates,
    versions: maps,
    groups, settle,
    board: { can: act.can('shift.board', { shiftId: id }), rows },
    full: full(x, id),
    people: who,
    tasks: tasks.map(t => task(x, t.id)),
    risks: [...tids].flatMap(i => target(x, i).risks),
    acts,
    /** 按部件版本查得到、还没定要不要引入的 SR 有几个；说过不计入本班次的有哪几个 */
    undecided: shiftLeft(s, id).length,
    outs: Object.entries(k.outs || {}).filter(([no]) => !B.pick(s.srs, no)?.managed).map(([no, o]) => ({
      no, name: o.name, rrNo: o.rrNo, stale: !!o.stale, text: S.sp(`${o.by ? `${S.person(o.by)}，` : ''}${S.date(o.on)}${o.stale ? '，归属或版本已变更，待重新确认' : ''}`)
    })),
    changes: k.over && Object.keys(k.over).length && !k.released && y.seal > c.today ? ['本班次已单独调整，与火车规则不一致'] : [],
    released: k.released
      ? {
        on: k.released.on,
        by: S.person(k.released.by),
        reason: k.released.reason || '',
        text: S.sp(
          `${S.date(k.released.on)}发布${k.released.planned && k.released.planned !== k.released.on ? `，原定 ${S.date(k.released.planned)}` : ''}`
        )
      }
      : null,
    logs: logRows(x, l => l.objId === id || tids.has(l.objId)).slice(0, 30)
  });
};
const viewTimeline = ({ from, to, archived, trainIds }: {
  from?: Day;
  to?: Day;
  archived?: boolean;
  trainIds?: readonly Id[] | null
} = {}) => {
  const x = look(),
    { s, c, S } = x,
    a = from || B.addDays(c.today, -14),
    z = to || B.addDays(c.today, 77),
    months: { from: Day; label: string }[] = [];
  for (let d = `${a.slice(0, 7)}-01`; d <= z; d = B.addDays(
    B.ymd(+d.slice(0, 4), +d.slice(5, 7), B.monthEnd(+d.slice(0, 4), +d.slice(5, 7))),
    1
  )) months.push({ from: d < a ? a : d, label: +d.slice(5, 7) === 1 ? S.month(d) : `${+d.slice(5, 7)} 月` });
  const trains = B.list(s.trains).filter(t => (archived || t.status !== '归档') && only1({ trainIds }, t.id)).map(t => {
    const list = c.shiftsOf(t.id).map(k => shift(x, k.id)).filter(k => k.release >= a && k.start <= z);
    return Object.assign({}, trainCard(x, t.id), { shifts: list });
  });
  // 正在做的、封了版等发布的，看全部班次，不受图上画几周影响
  const all = trains.flatMap(t => c.shiftsOf(t.id)).filter(ahead).map(k => shift(x, k.id)),
    on = all.filter(k => k.actual && k.actual.on),
    ship = all.filter(k => k.seal < c.today && k.release > c.today),
    nm = (k: { no: string; shortName: string }) => (/月班/.test(k.no) ? k.shortName : k.no),
    run = S.sp(
      `${on.length ? `${on.length} 个班次进行中` : '暂无班次进行中'}${ship.length ? `，${ship.length > 1 ? `${ship.length} 个班次` : nm(ship[0])}待发布` : ''}`
    ),
    risk = on.filter(k => k.count.bad),
    late = trains.flatMap(t => t.shifts).filter(k => k.state === '等确认发布' || k.state === '今天发布' || k.state === '今天封版');
  return {
    from: a,
    to: z,
    today: c.today,
    months, trains,
    nums: viewNums({ trainIds: trains.map(t => t.id) }),
    offDays: offs(x, a, z),
    on: on.map(k => k.id),
    run,
    line: S.sp(
      late.length
        ? late.map(k => `${k.name}${k.stateWord}`).join('，')
        : `${run}${risk.length ? `，${S.join(risk.map(k => k.name), 3)}有目标预计延期` : on.length > 1 ? '，均预计按期' : on.length ? '，预计按期' : ''}`
    )
  };
};
const offs = (x: Look, a: Day, z: Day) => {
  const out = [];
  for (const h of x.s.calendar.holidays || []) if (h.to >= a && h.from <= z) out.push({ from: h.from, to: h.to, name: h.name });
  return out;
};
const trainCard = once(self, (x, id) => {
  const { s, c, S, me } = x,
    t = s.trains[id],
    list = c.shiftsOf(id),
    next = list.find(ahead),
    fly = flying(c, id),
    used = trainUsed(c, id),
    b = (type: string) => btn(c, me, type, { trainId: id });
  const acts = t.status === '运行' ? [
    'train.edit', 'train.scope', 'shift.vers', 'shift.add', 'shift.many', 'shift.patch', 'train.stop',
    ...(fly.some(k => !k.board) ? ['target.migrate'] : []),
    'train.remove'
  ]
    : t.status === '停用' ? ['train.resume', ...(fly.some(k => !k.board) ? ['target.migrate'] : []), 'train.archive', 'train.edit']
    : ['train.resume'];
  return {
    id,
    name: t.name,
    short: t.short,
    color: t.color,
    status: t.status,
    tone: (t.status === '运行' ? 'ok' : 'idle') as Tone,
    cycleText: S.sp(S.cycle(t.rule)),
    ruleText: S.rule(t.rule),
    rule: B.clone(t.rule),
    next: next ? { id: next.id, name: S.shift(next.id, 'date'), text: S.shiftState(next.id).text } : null,
    counts: {
      shifts: list.length,
      open: list.filter(ahead).length,
      flying: fly.length,
      released: targetsIn(c, id).filter(k => k.released).length
    },
    used,
    managers: mgrs(s, [id]).map(i => P(x, i)),
    managersText: mgrs(s, [id]).map(i => S.person(i)).join('、') || '暂无管理人',
    noMgr: !mgrs(s, [id]).length,
    mine: manages(s, me, id),
    components: (t.components || []).filter(i => s.components[i]).map(
      i => ({ id: i, name: s.components[i].name, project: s.components[i].project || '', skip: !!t.parts?.[i]?.skip, lead: t.parts?.[i]?.lead ?? null })
    ),
    nums: numsOf(x, targetsIn(c, id).filter(k => c.live(k)).map(k => k.id)),
    countText: S.sp(`${list.filter(ahead).length} 个班次未发布，${fly.length} 个目标未发布`),
    acts: acts.map(b)
  };
});
const viewTrains = ({ archived, trainIds }: { archived?: boolean; trainIds?: readonly Id[] | null } = {}) => {
  const x = look(),
    rows = B.list(x.s.trains).filter(t => only1({ trainIds }, t.id)).map(t => trainCard(x, t.id)),
    n = rows.filter(t => t.status === '归档').length;
  return {
    line: x.S.sp(
      `${rows.filter(t => t.status === '运行').length} 列火车运行中`
        + `${rows.some(t => t.status === '停用') ? `，${rows.filter(t => t.status === '停用').length} 列已停用` : ''}`
    ),
    rows: rows.filter(t => archived || t.status !== '归档'),
    archived: n,
    acts: [btn(x.c, x.me, 'train.add', {})]
  };
};
const viewTrain = (id: Id) => {
  const x = look(), { s, c, S } = x, t = s.trains[id];
  if (!t) return null;
  const card = trainCard(x, id),
    moved = B.list(s.targets).flatMap(k => (k.moves || []).filter(m => m.from === id).map(m => ({
      targetId: k.id,
      name: S.content(k.contentId),
      demand: c.demandOf(k.id).name,
      to: S.train(m.to),
      on: m.on,
      by: S.person(m.by),
      reason: m.reason,
      text: S.sp(`${S.content(k.contentId)}迁移至${S.train(m.to)}${m.plan ? `，原计划 ${S.no(m.plan)}` : ''}`)
    })));
  return Object.assign({}, card, {
    line: S.sp(
      t.status === '运行' ? (card.next ? `下一班次 ${card.next.name}，${card.next.text}` : '暂无后续班次，请新增班次')
        : t.status === '停用' ? (card.counts.flying ? `已停用，尚有 ${card.counts.flying} 个目标未发布，待处理` : '已停用，未发布目标均已处理，可归档')
        : '已归档，仅供查阅'
    ),
    shifts: c.shiftsOf(id).map(k => shift(x, k.id)),
    flying: flying(c, id).map(k => target(x, k.id)),
    moved,
    logs: logRows(x, l => l.objId === id || (s.shifts[l.objId] || {}).trainId === id)
  });
};
interface Move { targetId: Id; how?: '迁移' | '保留' | '撤出' | null; shiftId?: Id | null }
const viewMigration = ({ trainId, toTrainId, toShiftId, items }: {
  trainId: Id;
  toTrainId?: Id | null;
  toShiftId?: Id | null;
  items?: Move[] | null
}) => {
  const x = look(),
    { s, c, S } = x,
    by: Record<Id, Move> = Object.fromEntries((items || moveItems(c, trainId, toTrainId)).map(i => [i.targetId, i])),
    runs = B.list(s.trains).filter(t => t.id !== trainId && t.status === '运行'),
    opts = toTrainId ? moveShifts(c, toTrainId, Object.values(by)) : [],
    plain = toTrainId ? shiftOpts(c, toTrainId) : [];
  const rows = flying(c, trainId).map(t => {
    const i: Partial<Move> = by[t.id] || { how: '保留' },
      dup = toTrainId && c.targetsOf(t.contentId).some(k => k.trainId === toTrainId && !k.withdrawn),
      at = i.shiftId === undefined ? toShiftId : i.shiftId,
      no = t.board ? '已上车，须保留至发布' : '';
    const mis = at ? S.stale(t.id, at) : [];
    return {
      targetId: t.id,
      target: target(x, t.id),
      how: i.how || '保留',
      shiftId: at || null,
      own: i.shiftId !== undefined,
      to: at ? S.shift(at, 'date') : '迁移后再定班次',
      shifts: no || dup ? [] : tryShifts(c, t.id, plain),
      can: {
        保留: { ok: true, reason: '' },
        迁移: no || dup ? { ok: false, reason: no || S.sp(`${S.train(toTrainId!)}已有该交付内容`) } : { ok: true, reason: '' },
        撤出: no ? { ok: false, reason: no } : { ok: true, reason: '' }
      },
      spentText: S.sp(`已投入 ${target(x, t.id).spent} 人天`),
      warn: i.how === '迁移' && mis.length ? S.sp(`${mis.join('、')}，与目标班次的部件版本不一致`) : ''
    };
  });
  const n = (k: string) => rows.filter(r => r.how === k).length;
  return {
    rows,
    trains: runs.map(
      t => ({ id: t.id, name: t.name, mine: !notMine(s, x.me, t.id), managersText: mgrs(s, [t.id]).map(i => S.person(i)).join('、') })
    ),
    shifts: toTrainId && notMine(s, x.me, toTrainId) ? [] : opts,
    hand: toTrainId ? handOver(s, x.me, toTrainId) : '',
    line: S.sp(rows.length ? `未发布目标 ${rows.length} 个：迁移 ${n('迁移')} 个，保留 ${n('保留')} 个，撤出 ${n('撤出')} 个` : '暂无未发布目标')
  };
};

/* ---------- 我的任务、任务详情 ---------- */
const viewTask = (id: Id) => {
  const x = look(), { s, c, S } = x, t = s.tasks[id];
  if (!t) return null;
  const orig = t.fixOf || id, ls = c.linksOfTask(id);
  const rounds = (t.phase === '测试' ? exec.roundsOf(s, t) : B.list(s.rounds).filter(r => r.fixIds.includes(id))).map(r => ({
    id: r.id,
    no: r.no,
    result: r.result,
    tone: (r.result === '通过' ? 'ok' : 'warn') as Tone,
    on: r.on,
    by: S.person(r.by),
    report: r.report,
    reason: r.reason,
    scope: r.scope,
    targets: r.targetIds.map(i => S.target(i)),
    fixes: r.fixIds.filter(i => s.tasks[i]).map(i => ({ id: i, name: S.task(i), owner: S.owner(s.tasks[i]) })),
    text: S.sp(`第 ${r.no} 轮${r.result}，${S.date(r.on)}，${S.person(r.by)}${r.reason ? `：${r.reason}` : ''}`)
  }));
  return Object.assign({}, task(x, id), {
    rounds,
    moving: movingOf(x)[id] ?? (t.state === '已完成' && fixGroup(t) !== t.groupId ? `后续返修由${S.group(fixGroup(t))}负责` : ''),
    downs: ls.length ? viewShared(id).downs : [],
    after: B.list(s.tasks).filter(k => k.after.includes(id) && k.state !== '已取消').map(
      k => ({ id: k.id, name: S.task(k.id), owner: S.owner(k), text: S.taskState(k).word })
    ),
    ...(c.must(id) ? { must: c.must(id), mustText: S.sp(`最早截止日 ${S.date(c.must(id))}`) } : {}),
    fixes: B.list(s.tasks).filter(k => k.fixOf === orig).map(
      k => ({ id: k.id, reason: k.reason, stateText: S.taskState(k).word, dates: S.range(c.task[k.id].start, c.task[k.id].end) })
    ),
    plans: [...t.plans, ...(t.plan ? [{ ...t.plan, reason: '' }] : [])].map((p, i) => ({
      start: p.start,
      end: p.end,
      first: i === 0,
      reason: p.reason || '',
      text: S.sp(`${i ? '计划完成日调整为' : '首次计划完成日'} ${S.date(p.end)}${p.reason ? `：${p.reason}` : ''}`)
    })),
    segs: t.segs.map(g => ({
      from: g.from,
      to: g.to,
      text: S.sp(
        `${S.range(g.from, g.to || c.task[id].end)}：${g.people.length ? S.people(g.people) : `${S.group(g.groupId)} ${g.count} 人`}，${g.ratios ? S.pace({ ...t, ...g } as Task) : `每天 ${g.ratio}%`}`
      )
    })),
    spentText: S.sp(`已投入 ${B.num(spent(x, [t]))} 人天`),
    ars: t.arNos.map(n => ({ no: n, name: (s.ars[n] || {}).name || '', work: s.ars[n] ? source.workText(s.ars[n]) : '' })),
    logs: logRows(x, l => l.objId === id)
  });
};
const viewMine = (pid?: Id | null) => {
  const x = look(pid),
    { s, c, S, me } = x,
    all = tasksBy(c, me.id),
    own = all.filter(t => t.ownerId === me.id && isOpen(t)),
    key = (t: Task) => c.task[t.id].end || '9';
  const canStart = (t: Task) =>
    t.state === '等开始'
    && t.phase !== '配合测试'
    && !t.after.some(k => s.tasks[k] && isOpen(s.tasks[k]))
    && c.task[t.id].start! <= c.cal.from(c.today),
    due = (t: Task) => t.state === '进行中' && t.phase !== '配合测试' && key(t) <= c.cal.from(c.today);
  const now = own.filter(t => t.state === '等确认返修' || canStart(t) || due(t)).sort(
    B.by(t => (t.state === '等确认返修' ? '0' : t.retest ? '1' : '2') + key(t))
  ),
    doing = own.filter(t => t.state === '进行中' && !now.includes(t)).sort(B.by(key)),
    waiting = own.filter(t => !now.includes(t) && !doing.includes(t)).sort(B.by(t => c.task[t.id].start || '9'));
  const joined = all.filter(t => t.ownerId !== me.id && isOpen(t)).sort(B.by(key)),
    done = all.filter(t => t.state === '已完成' && t.doneOn! >= c.cal.add(c.today, -10)).sort(B.by('doneOn')).reverse(),
    f = (a: readonly Task[]) => a.map(t => task(x, t.id)),
    o = overs(x, 'person', me.id);
  return {
    personId: me.id,
    name: me.name,
    line: S.sp(
      !all.some(isOpen)
        ? (homesOn(me, c.today).length ? '暂无分配给我的任务' : '尚未加入小组，暂无任务')
        : [
          workLine({ doing, waiting, joined }, now.length),
          o.length ? `${S.range(o[0].from, o[0].to)}已排 ${o[0].used}%，可联系组长调整` : ''
        ]
          .filter(Boolean)
          .join('；')
    ),
    now: f(now),
    doing: f(doing),
    waiting: f(waiting),
    joined: f(joined),
    done: f(done),
    load: me.max ? bars(x, 'person', me.id) : [],
    overs: o,
    busy: busy(x, me.id)
  };
};

/* ---------- 全部任务：一行只算清单要的几样，几千条也不慢；点开再看整条 ---------- */
const TASK_RISKS = ['晚于截止日', '晚于计划', '等待接手', '人员待落实'] as const;
export type TaskRisk = (typeof TASK_RISKS)[number];
/** 正在交接的写一句，免得又选一遍：交给谁、哪天起 */
const movingOf = ({ s, S }: Look): Record<Id, string> => Object.fromEntries(handsOf(s).flatMap(h => h.items.filter(pending).map(i => {
  const to = h.personId ? S.person(i.toId) : S.group(h.toId), what = i.repair ? '后续返修' : '';
  return [i.taskId, S.sp(h.personId && !i.toId ? `${S.date(h.day)}起待重新安排人员` : i.state === '待接收' ? `${what}正转交${to}，待答复` : `${S.date(h.day)}起${what}由${to}${h.personId ? '接手' : '负责'}`)];
})));
const taskLine = once(self, (x, id) => {
  const { s, c, S } = x, t = s.tasks[id], i = c.task[id], open = isOpen(t), st = S.taskState(t), d = s.demands[t.demandId],
    must = open ? c.wantBy(t) : null, late = must && i.end && !i.guess && i.end > must ? B.daysBetween(must, i.end) : 0,
    slip = open && !i.guess && t.plan && i.end && i.end > t.plan.end! ? B.daysBetween(t.plan.end!, i.end) : 0,
    gap = open && t.phase !== '配合测试' && (t.state === '等分配' || (S.man(t.groupId) === '定人' && c.size(t) > t.people.length)),
    on = t.serves.filter(k => dutyShift(s.targets[k])), at = B.uniq(on.map(k => dutyShift(s.targets[k])!)), v = t.versionId ? s.versions[t.versionId] : null;
  const risks: TaskRisk[] = !open ? [] : [
    ...(late || i.overdue || i.tooLong ? ['晚于截止日' as const] : []),
    ...(slip ? ['晚于计划' as const] : []),
    ...(i.stalled ? ['等待接手' as const] : []),
    ...(gap ? ['人员待落实' as const] : [])
  ];
  return {
    id, phase: t.phase, name: S.task(id), demandId: t.demandId, demand: d.name, rr: d.rr || '', docs: [t.srNo, ...t.arNos].filter(k => !!k) as string[],
    groupId: t.groupId, group: t.groupId ? S.group(t.groupId) : '待指定负责组',
    people: t.people, who: S.who(t), ownerId: t.ownerId,
    state: st.word, tone: st.tone, open,
    left: open && t.phase !== '配合测试' && !i.noPd ? (t.state === '等分配' ? t.pd ?? null : c.leftNow(t)) : null, unsized: open && !!i.noPd,
    ratio: t.people.length || c.size(t) ? (t.ratios ? S.pace(t) : `${t.ratio}%`) : '',
    trainIds: B.uniq(t.serves.map(k => s.targets[k].trainId)), shiftIds: at, shift: B.uniq(on.map(S.at)).join('、') || (t.serves.length ? '班次待定' : '不随火车'),
    componentId: t.componentId,
    component: t.componentId ? s.components[t.componentId].name : '', version: v ? work.verText(s, v.id).replace(`${s.components[v.componentId].name} `, '') : '', check: v ? source.verSay(s, S, v, false).word : '',
    start: i.start, end: i.end, guess: !!i.guess, doneOn: t.doneOn, plan: t.plan ? S.range(t.plan.start, t.plan.end) : '', must,
    waits: open ? t.after.filter(k => s.tasks[k] && isOpen(s.tasks[k])).map(k => S.task(k)) : [],
    handText: open ? S.hand(t).whoText || S.owner(t) : '',
    risks,
    risk: i.tooLong ? tooLong() : late ? `晚于截止日 ${late} 天` : i.overdue ? `已到期，尚未${S.endWord(t)}` : i.stalled ? '等待接手' : slip ? `比计划晚 ${slip} 天` : gap ? '人员待落实' : ''
  };
});
export interface TasksAsk extends OfTrain {
  /** 按计划的班次选，已上车、已发布的按实际；预计要改期的仍算在计划那一班 */
  shiftIds?: readonly Id[]; groupIds?: readonly Id[]; phases?: readonly string[];
  /** none 是不分部件的 */
  componentIds?: readonly Id[];
  /** 不写是未完成的 */
  state?: '' | 'done' | 'all';
  risk?: string;
  /** 截止日在今后几天以内，过了的也算；没有截止日的看预计完成日 */
  near?: number; text?: string;
}
const viewTasks = (o: TasksAsk = {}) => {
  const x = look(), { s, c, S } = x, text = (o.text || '').trim().toLowerCase(), last = o.near ? B.addDays(c.today, o.near) : null;
  const any = !!(o.trainIds || o.trainId || o.shiftIds?.length);
  const rows = B.list(s.tasks)
    .filter(t => t.state !== '已取消' && (o.state === 'all' || isOpen(t) === (o.state !== 'done')) && (!o.groupIds?.length || o.groupIds.includes(t.groupId ?? 'none')) && (!o.phases?.length || o.phases.includes(t.phase)) && (!o.componentIds?.length || o.componentIds.includes(t.componentId ?? 'none'))
      && (!any || t.serves.some(k => only1(o, s.targets[k].trainId))))
    .map(t => taskLine(x, t.id))
    .filter(r => (!o.shiftIds?.length || r.shiftIds.some(k => o.shiftIds!.includes(k))) && (!o.risk || (o.risk === '有风险' ? r.risks.length > 0 : r.risks.includes(o.risk as TaskRisk)))
      && (!last || (r.must ?? r.end ?? '9') <= last)
      && (!text || `${r.name} ${r.demand} ${r.rr} ${r.docs.join(' ')} ${r.component} ${r.version} ${r.group} ${r.who} ${r.id}`.toLowerCase().includes(text)))
    .sort(B.by(r => `${r.open ? 0 : 1}${r.risks.length && r.risks[0] !== '人员待落实' ? 0 : 1}${r.must ?? r.end ?? '9'}`));
  return {
    rows,
    total: B.list(s.tasks).filter(isOpen).length,
    risks: ['有风险', ...TASK_RISKS],
    groups: B.list(s.groups).map(g => ({ id: g.id, name: S.group(g.id) })),
    comps: B.uniq(B.list(s.tasks).filter(t => t.state !== '已取消').flatMap(t => t.componentId ?? [])).map(k => ({ id: k, name: s.components[k].name })).sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true })),
    moving: movingOf(x),
    /** 还没发布的班次，按发布日排 */
    shifts: B.list(s.shifts).filter(k => ahead(k) && s.trains[k.trainId].status !== '归档' && only1(o, k.trainId)).sort(B.by(k => c.shift[k.id].release)).map(k => ({ id: k.id, name: S.shift(k.id, 'short') }))
  };
};

/* ---------- 需求 ---------- */
const worst = (x: Look, ts: readonly Target[]) => {
  const f = ts.map(t => x.S.fit(t.id)).sort(B.by(k => SEV.indexOf(k.code)));
  return f[0] || null;
};
const demandRow = once(
  (d: Demand) => d.id,
  (x, d) => {
    const { s, c, S } = x,
      ts = c.targetsOfDemand(d.id),
      live = ts.filter(t => c.live(t)),
      p = c.demandProgress(d.id),
      open = tasksOf(c, d.id).filter(isOpen);
    const w = live.length ? worst(x, live) : null,
      trains = B.uniq(ts.filter(t => !t.withdrawn).map(t => t.trainId)),
      bad = live.filter(t => S.fit(t.id).code === '赶不上' || S.fit(t.id).code === '有风险');
    const fit: Fit & { target?: string } = d.end ? { code: '不用看', word: S.ended(d), text: S.progress(d.id), tone: 'done' }
      : d.track ? { code: '不用看', word: S.progress(d.id), text: S.progress(d.id), tone: 'idle' }
      : d.noTrain ? (
        open.some(t => c.task[t.id].overdue) || (d.dueOn && open.some(t => !c.guessy(t) && c.task[t.id].end! > d.dueOn!))
          ? {
            code: '有风险',
            word: '有风险',
            text: S.sp(
              `最晚一项任务预计 ${S.date(B.max(open.filter(t => !c.guessy(t)).map(t => c.task[t.id].end)))}完成${d.dueOn ? `，截止日为 ${S.date(d.dueOn)}` : ''}`
            ),
            tone: 'warn'
          }
          : {
            code: open.length ? '赶得上' : '不用看',
            word: open.length ? '进行中' : '暂无进行中的任务',
            text: open.length ? S.sp(`${open.length} 项任务未完成，预计 ${S.date(B.max(open.map(t => c.task[t.id].end)))}完成`) : '暂无进行中的任务',
            tone: open.length ? 'ok' : 'idle'
          }
      )
      : w ? Object.assign({}, w, { target: S.targetShort(live.find(t => S.fit(t.id) === w)!.id) })
      : p.full ? { code: '不用看', word: '已全部交付', text: S.progress(d.id), tone: 'done' }
      : ts.some(t => t.board && !t.released) ? { code: '不用看', word: '已上车', text: '已上车，待发布', tone: 'done' }
      : { code: '没排期', word: d.scopeTBD ? '范围待确认' : '范围待定', text: d.scopeTBD ? '范围待确认' : '暂无交付内容', tone: 'idle' };
    const state = p.full || d.end ? 'done'
      : bad.length || fit.code === '有风险' ? 'risk'
      : live.some(t => !t.plan) || (!ts.length && !d.noTrain && !d.track) ? 'unplanned'
      : 'ok';
    return {
      id: d.id,
      name: d.name,
      rr: d.rr,
      rrText: d.rr || (d.kind === '需求' ? '未关联 RR' : d.kind),
      kind: d.kind,
      desc: d.desc,
      by: S.asker(d),
      byId: d.by,
      on: d.on,
      order: rankOf(c, d.id) + 1,
      noTrain: !!d.noTrain,
      dueOn: d.dueOn || null,
      scopeTBD: !!d.scopeTBD,
      progress: S.progress(d.id),
      allOn: S.allOn(d.id),
      counts: p,
      trains: trains.map(i => ({ id: i, name: S.train(i), short: s.trains[i].short, color: s.trains[i].color })),
      targets: ts.map(t => target(x, t.id)),
      fit, state,
      stateText: S.ended(d) || { done: '已全部交付', risk: '有风险', unplanned: '含未排期目标', ok: '正常' }[state],
      openTasks: open.length,
      /** 指定由谁分工；还有几项没分工、被退回几项；最早哪天要；现在等谁 */
      se: d.seId ? S.person(d.seId) : '',
      todo: live.filter(t => !c.split(t.id)).length + open.filter(t => handOf(c, t) === '等分工').length,
      back: open.filter(t => handOf(c, t) === '退回').length,
      need: B.min(open.flatMap(t => c.wantBy(t) ?? [])) || null,
      wait: B.uniq(open.filter(t => t.state === '等分配').flatMap(t => S.hand(t).whoText || [])).join('、'),
      want: B.uniq(live.flatMap(t => S.expect(t.id)?.text || [])).join('；')
    };
  }
);
const match = (x: Look, d: Demand, text?: string) => {
  const t = (text || '').trim().toLowerCase();
  return !t || [
    d.name, d.rr, d.desc,
    ...x.c.contentsOf(d.id).map(k => k.name),
    ...srsOf(x.c, d.id).map(r => r.no),
    ...srsOf(x.c, d.id).flatMap(r => arsOf(x.c, r.no)).map(a => a.no)
  ].some(
    v => v && v.toLowerCase().includes(t)
  );
};
/* 自己提的，哪天能用上：一条需求一组，每列火车一行，一行一个日子。算不出的写“说不准”，后面写在等谁。
   排了期、不用等谁的，后半句写做到哪一步，和详情页格子第二行同一处取字。S.ready 只用在没排期的：排了期的没有“最早哪班”，它的 ok 永远是 false
   RR 号不在这里说，那是他自己的待办。刚交完的（10 个工作日里）在最前，然后先到日子的在前，说不准的在后 */
/** 我提的需求，一个交付目标一行；说不到目标的也占一行 */
interface WishRow {
  targetId: Id | null;
  trainId: Id | null;
  short: string;
  train: string;
  color: number;
  content: string;
  date: Day | null;
  dayText: string;
  text: string;
  tone: Tone;
  to: Link | null;
}
const viewWishes = () => {
  const { s, c, S, me } = look(), since = c.cal.add(c.today, -3), day = (id: Id) => c.shift[id].release;
  const row = (t: Target): WishRow => {
    const tr = s.trains[t.trainId],
      v = c.target[t.id],
      e = S.expect(t.id),
      g = S.gap(t.id),
      many = c.contentsOf(c.demandOf(t.id).id).length > 1,
      r = (date: Day | null, text: string, tone: Tone, pre = ''): WishRow => ({
        targetId: t.id,
        trainId: t.trainId,
        short: tr.short,
        train: tr.name,
        color: tr.color,
        content: many ? S.content(t.contentId) : '',
        date,
        dayText: date ? S.sp(`${pre}${S.date(date)}`) : '待定',
        text: S.sp(text),
        tone,
        to: { kind: 'target', id: t.id }
      });
    const late = (d: Day) => {
      const n = e ? B.daysBetween(e.date, d) : 0;
      return n > 0 && !(g && g.agreed) ? `，晚于期望 ${n} 天` : '';
    };
    if (t.released) return r(t.released.on, '已发布', 'done');
    if (t.board) return r(day(t.board.shiftId), `计划 ${S.no(t.board.shiftId)}，已上车`, 'done');
    const ready = S.ready(t.id),
      step = S.step(t.id),
      risky = S.fit(t.id).code === '有风险',
      ask = B.uniq(c.work(t.id).filter(k => S.hand(k).code === '等接单').map(k => S.group(k.groupId))),
      wait = t.merged ? ''
        : !c.split(t.id) ? S.sp(S.bare(t.id).replace('待', '待 SE '))
        : ask.length ? `待${S.join(ask, 2)}${ask.length > 2 ? '组' : ''}回复`
        : ready.lack;
    if (t.plan) {
      const no = S.no(t.plan), f = v.forecast;
      return f && f !== t.plan ? r(day(f), `计划 ${no}，预计 ${S.no(f)}${late(day(f))}`, 'bad')
        : !f ? r(null, `计划 ${no}，预计延期，后续班次待安排`, 'bad')
        : r(
          day(f),
          `计划 ${no}${late(day(f))}，${risky ? `有风险${wait ? `，${wait}` : ''}` : wait || step.word}`,
          risky || late(day(f)) || (!wait && step.tone === 'warn') ? 'warn' : wait ? 'idle' : 'ok'
        );
    }
    return ready.ok ? r(day(v.earliest!), `未排期${late(day(v.earliest!))}`, late(day(v.earliest!)) ? 'warn' : 'idle', '最早 ')
      : wait ? r(null, wait, 'idle')
      : r(null, c.split(t.id) ? '按当前人力，后续班次均无法按期' : '代码已合入，未排期', c.split(t.id) ? 'warn' : 'idle');
  };
  const none = (text: string, date: Day | null = null): WishRow => ({
    targetId: null,
    trainId: null,
    short: '',
    train: '',
    color: 0,
    content: '',
    date,
    dayText: date ? S.date(date) : '待定',
    text: S.sp(text),
    tone: 'idle',
    to: null
  });
  const at = (q: { rows: WishRow[] }): Day =>
    B.min(q.rows.filter(k => k.tone !== 'done').map(k => k.date))
    || B.max(q.rows.filter(k => k.tone === 'done' && q.rows.every(z => z.tone === 'done')).map(k => k.date))
    || '9',
    all = s.order.map(i => s.demands[i])
      .filter(d => d.by === me.id && !d.end && !d.track)
      .map(d => {
        const p = c.demandProgress(d.id),
          ts = c.targetsOfDemand(d.id).filter(t => !t.withdrawn),
          open = tasksOf(c, d.id).filter(isOpen),
          ends = open.map(t => c.endOf(t));
        return {
          id: d.id,
          name: d.name,
          on: d.on,
          full: p.full,
          fullOn: p.full ? p.fullOn : null,
          rows: d.noTrain ? (open.length ? [none(`${open.length} 项任务进行中`, ends.every(Boolean) ? B.max(ends) : null)] : [])
            : ts.length ? ts.map(row).sort((a, b) => ((a.date || '9') < (b.date || '9') ? -1 : (a.date || '9') > (b.date || '9') ? 1 : 0))
            : [none('待确定火车')]
        };
      })
      .filter(q => q.rows.length && (!q.full || q.fullOn! >= since)),
    // 首页只摆前几条：延期的最先，再是有风险、晚于期望的，别挤到“查看全部”里去
    rank = new Map(all.map(q => [q, q.rows.some(k => k.tone === 'bad') ? 0 : q.rows.some(k => k.tone === 'warn') ? 1 : 2]));
  return [
    ...all.filter(q => q.full).sort((a, b) => (a.fullOn! > b.fullOn! ? -1 : 1)),
    ...all.filter(q => !q.full).sort(
      (a, b) => rank.get(a)! - rank.get(b)! || (at(a) !== at(b) ? (at(a) < at(b) ? -1 : 1) : a.on > b.on ? -1 : 1)
    )
  ];
};
/** 需求页的筛选 */
interface DemandsAsk extends OfTrain {
  text?: string;
  kind?: string;
  mine?: boolean;
  state?: string;
  /** 只看已取消、已关闭的；不给就不列它们 */
  ended?: boolean;
}
const viewDemands = ({ text, trainId, trainIds, kind, mine, state, ended }: DemandsAsk = {}) => {
  const x = look(),
    all = x.s.order.map(i => x.s.demands[i]).filter(d => d && !!d.end === !!ended).map(d => demandRow(x, d)),
    base = all.filter(r =>
      (!trainId || r.trains.some(t => t.id === trainId))
      && (!trainIds || !r.trains.length || r.trains.some(t => trainIds.includes(t.id)))
      && (!kind || r.kind === kind)
      && (!mine || r.byId === x.me.id)
      && match(x, x.s.demands[r.id], text)
    ),
    n = (k: string) => base.filter(r => r.state === k).length;
  const counts = { all: base.length, risk: n('risk'), unplanned: n('unplanned'), ok: n('ok'), done: n('done') };
  return {
    line: x.S.sp(
      !base.length
        ? '暂无符合条件的需求'
        : [
          `${base.length} 条需求`,
          counts.risk && `${counts.risk} 条有风险`,
          counts.unplanned && `${counts.unplanned} 条含未排期目标`,
          counts.done && `${counts.done} 条已全部交付`
        ]
          .filter(Boolean)
          .join('，')
    ),
    rows: base.filter(r => !state || state === 'all' || r.state === state),
    counts,
    states: ([['all', '全部'], ['risk', '有风险'], ['unplanned', '含未排期目标'], ['ok', '正常'], ['done', '已全部交付']] as const).map(
      ([id, name]) => ({ id, name, n: counts[id] })
    ),
    trains: viewOptions('trains'),
    kinds: ['需求', '专项', '临时事务'],
    acts: [
      btn(x.c, x.me, 'demand.create', {}),
      btn(x.c, x.me, 'import.rr', {}),
      btn(x.c, x.me, 'import.version', {}),
      btn(x.c, x.me, 'import.version', { file: true }),
      btn(x.c, x.me, 'source.refresh', { scope: 'all' })
    ]
  };
};
const viewMatrix = (o?: DemandsAsk) => {
  const x = look(),
    { s, c, S } = x,
    list = viewDemands(o).rows,
    trains = B.list(s.trains)
      .filter(t => (t.status !== '归档' || c && B.list(s.targets).some(k => k.trainId === t.id)) && only1(o || {}, t.id))
      .filter(t => t.status !== '归档')
      .map(t => ({
        id: t.id,
        name: t.name,
        short: t.short,
        color: t.color,
        status: t.status,
        shifts: c.shiftsOf(t.id).filter(ahead).slice(0, 4).map(k => {
          const q = shift(x, k.id);
          return { id: k.id, no: k.no, seal: q.seal, release: q.release, text: q.datesText };
        })
      }));
  const rows = list.filter(r => !r.noTrain).map(r => ({
    demandId: r.id,
    name: r.name,
    rr: r.rr,
    rrText: r.rrText,
    kind: r.kind,
    progress: r.progress,
    allOn: r.allOn,
    fit: r.fit,
    verdict: S.demandVerdict(r.id),
    contents: c.contentsOf(r.id).map(k => {
      const ts = c.targetsOf(k.id);
      return {
        id: k.id,
        name: k.name,
        progress: S.contentProgress(k.id),
        expectText: S.contentExpect(k.id),
        ...S.contentState(k.id),
        verdict: S.contentVerdict(k.id),
        cells: Object.fromEntries(
          trains.map(t => {
            const g = ts.filter(q => q.trainId === t.id).sort(B.by(q => (q.withdrawn ? 1 : 0)))[0];
            return [t.id, g ? target(x, g.id) : null];
          })
        )
      };
    })
  }));
  const cells = rows.flatMap(r => r.contents.flatMap(k => Object.values(k.cells))).filter(q => q !== null),
    n = (k: string) => cells.filter(q => q.cell === k).length;
  return {
    line: S.sp(
      cells.length
        ? [`${cells.length} 个交付目标`, n('已发布') && `${n('已发布')} 个已发布`, n('预计改期') && `${n('预计改期')} 个预计改期`, n('没排期') && `${n('没排期')} 个未排期`]
          .filter(Boolean)
          .join('，')
        : '暂无符合条件的交付目标'
    ),
    trains, rows,
    others: list.filter(r => r.noTrain).map(r => ({ demandId: r.id, name: r.name, kind: r.kind, text: r.progress })),
    legend: ['没排期', '已排期', '预计改期', '已上车', '已发布', '已撤出']
  };
};

// 期望和研发安排对照
const compare = (x: Look, id: Id) => {
  const { s, c, S } = x,
    t = s.targets[id],
    e = S.expect(id),
    v = c.target[id],
    w = c.split(id) || !!t.merged,
    d = c.demandOf(id),
    g = S.gap(id)!,
    r = (code: string, text: string, tone: Tone) => ({ code, text: S.sp(text), tone }),
    // 估不出能上哪一班：先看是不是后面没有班次了，再看任务有没有分配
    unsure = !c.shiftsOf(t.trainId).some(k => ahead(k) && c.shift[k.id].seal >= c.today) ? '暂无后续班次，请先新增班次'
      : S.lack(id).length ? `${S.unsplit(c.work(id)) || '任务待分配'}，暂无法估算最早班次`
      : '现有班次均无法按期交付，请新增班次',
    bare = e && !w ? r('范围缺失', `已设置产品期望，${S.bare(id)}`, 'warn') : null,
    on = t.plan ? c.shift[t.plan].release : v.earliest ? c.shift[v.earliest].release : null;
  if (!c.live(t)) return r('不用看', S.step(id).word, 'done');
  if (!e) {
    const old = S.oldExpect(id);
    if (old) return r('没给期望', old.text, 'idle');
    const at = c.wantShift(id), may = at.basis === '版本' ? `，按部件版本可能加入 ${S.no(at.shiftId!)}` : '';
    return s.contents[t.contentId].by !== d.by ? r('研发新增', `研发提出，产品未设置期望${may}`, 'idle') : r('没给期望', `未设置期望${may}`, 'idle');
  }
  // 日子没分歧、只是没分工的，写一句，不算对不上
  if (t.plan)
    return g.days > 0 && !g.agreed
      ? r('日期分歧', g.text, 'warn')
      : bare || (g.days <= 0 ? r('一致', g.text, g.tone === 'warn' ? 'idle' : 'ok') : r('已说好', g.text, 'idle'));
  return on && on > e.date
    ? r('日期分歧', `最早可排 ${S.no(v.earliest!)}，晚于期望 ${B.daysBetween(e.date, on)} 天`, 'warn')
    : bare || (!on ? r('还没估', unsure, 'idle') : r('一致', `最早可排 ${S.no(v.earliest!)}，符合期望`, 'ok'));
};
const viewPlan = ({ trainId, trainIds, text, only }: OfTrain & { text?: string; only?: string } = {}) => {
  const x = look(), { s, c, S, me } = x;
  const rows = s.order.map(i => s.demands[i])
    .filter(d => d && !d.noTrain && !d.end && !d.track && match(x, d, text))
    .map((d, i) => {
      const ever = c.targetsOfDemand(d.id).filter(t => !t.withdrawn),
        ts = ever.filter(t => only1({ trainId, trainIds }, t.trainId)),
        live = ts.filter(t => c.live(t));
      return {
        demandId: d.id,
        order: rankOf(c, d.id) + 1,
        name: d.name,
        rr: d.rr,
        rrText: d.rr || (d.kind === '需求' ? '未关联 RR' : d.kind),
        kind: d.kind,
        by: S.asker(d),
        progress: S.progress(d.id),
        hidden: ts.length - live.length,
        missing: !ever.length,
        targets: live.map(t => {
          const k = target(x, t.id), v = c.target[t.id];
          return Object.assign({}, k, {
            compare: compare(x, t.id),
            study: t.plan ? { shiftId: v.forecast, text: v.forecast ? S.shift(v.forecast, 'date') : '后续班次待安排' }
              : v.earliest ? { shiftId: v.earliest, text: S.shift(v.earliest, 'date') }
              : { shiftId: null, text: '暂无法估算' },
            lack: S.lack(t.id).join('，')
          });
        })
      };
    })
    .filter(r => r.targets.length || (r.missing && !trainId));
  const all = rows.flatMap(r => r.targets),
    un = all.filter(t => !t.plan),
    dis = all.filter(t => t.compare.code === '日期分歧'),
    mute = all.filter(t => !t.expect),
    again = mute.filter(t => t.oldExpect).length,
    bad = all.filter(t => t.fit.code === '赶不上'),
    bare = un.filter(t => !t.merged && (!c.split(t.id) || t.unsplit)).length,
    pick = B.pick<(t: typeof all[number]) => boolean>(
      { unplanned: t => !t.plan, dispute: t => dis.includes(t), noexpect: t => mute.includes(t), late: t => bad.includes(t) },
      only
    );
  return {
    line: S.sp(
      [
        un.length ? `${un.length} 个交付目标未排期${bare ? `，${bare === un.length ? '均' : `其中 ${bare} 个`}待分工` : ''}` : '交付目标均已排期',
        dis.length && `${dis.length} 个与产品期望不符`,
        mute.length > again && `${mute.length - again} 个未设置期望`,
        again && `${again} 个原期望待重新确认`,
        bad.length && `${bad.length} 个预计延期`
      ]
        .filter(Boolean)
        .join('，')
    ),
    counts: { all: all.length, unplanned: un.length, dispute: dis.length, noexpect: mute.length, late: bad.length },
    rows: pick ? rows.map(r => Object.assign({}, r, { targets: r.targets.filter(pick) })).filter(r => r.targets.length) : rows,
    order: s.order.slice(),
    trains: viewOptions('trains'),
    acts: [
      btn(c, me, 'plan.order', {}),
      btn(c, me, 'plan.set', { items: un.filter(t => t.earliest).map(t => ({ targetId: t.id })) }, { label: '批量排期' })
    ]
  };
};

// 每一班挤不挤：这一班没做完的要几人天，和组里到封版前还能投几人天比。没分配的不占人，在这里也算进去。
// 代码已合入的不算，测试没完也能上车。几班共用的只算在最早那一班；还能投的，先扣掉给别的班排好的、全量测试留的，再扣掉先封版的班还没分配的
const viewRoom = ({ items, trainId, trainIds }: OfTrain & { items?: { targetId: Id; shiftId?: Id | null }[] | null } = {}) => {
  const { s, c, S } = look(),
    to = new Map((items || []).filter(i => i.shiftId !== undefined).map(i => [i.targetId, i.shiftId || null])),
    at = (t: Target, now?: boolean) => (
      t.withdrawn || t.released ? null : t.board ? t.board.shiftId : !now && to.has(t.id) ? to.get(t.id) : t.plan
    );
  const ks = B.list(s.shifts).filter(k => ahead(k) && c.shift[k.id].seal >= c.today && s.trains[k.trainId].status !== '归档'),
    seal = (id: Id) => c.shift[id].seal,
    ts = B.list(s.targets),
    idle = (t: Task) => ['等分配', '等确认返修'].includes(t.state);
  const need: Record<string, number> = {}, own: Record<string, Id[]> = {}, wait: Record<string, number> = {};   // 班次|组 → 人天、任务；没占上人的另记
  for (const t of B.list(s.tasks).filter(t => isOpen(t) && t.phase !== '配合测试' && t.groupId)) {
    const k = t.serves.filter(i => !s.targets[i].merged)
      .map(i => at(s.targets[i]))
      .filter((i): i is Id => !!i && seal(i) >= c.today)
      .sort(B.by(seal))[0];
    if (!k) continue;
    const n = (idle(t) ? t.left || t.pd || t.suggest?.pd : c.leftNow(t)) || 0, key = `${k}|${t.groupId}`;
    need[key] = (need[key] || 0) + n;
    (own[key] = own[key] || []).push(t.id);
    if (idle(t)) wait[key] = (wait[key] || 0) + n;
  }
  return ks.filter(k => only1({ trainId, trainIds }, k.trainId))
    .map(k => {
      const days = c.cal.range(c.today, seal(k.id)),
        mine = ts.filter(t => at(t) === k.id),
        bare = mine.filter(t => c.live(t) && !t.merged && !c.split(t.id)).length;
      const groups = B.list(s.groups).filter(g => need[`${k.id}|${g.id}`]).map(g => {
        const key = `${k.id}|${g.id}`,
          ids = own[key],
          n = Math.round(need[key] * 10) / 10,
          room = B.sum(days, d => {
            const y = c.gday(g.id, d);
            return Math.max(0, y.cap - B.sum(y.items.filter(i => !i.taskId || !ids.includes(i.taskId)), i => i.ratio));
          }) / 100;
        const first = B.sum(ks.filter(q => q.id !== k.id && (seal(q.id) < seal(k.id) || (seal(q.id) === seal(k.id) && q.id < k.id))), q =>
          wait[`${q.id}|${g.id}`] || 0
        ),
          free = Math.max(0, Math.round((room - first) * 10) / 10),
          short = Math.round((n - free) * 10) / 10;
        return {
          id: g.id,
          name: g.name,
          need: n,
          free,
          short: Math.max(0, short),
          tone: (short > 0 ? 'bad' : n > free * 0.9 ? 'warn' : 'ok') as Tone,
          text: S.sp(`${g.name}封版前可投入 ${B.num(free)} 人天，共需 ${B.num(n)} 人天`)
        };
      }),
        bad = groups.filter(g => g.tone === 'bad'),
        near = groups.filter(g => g.tone === 'warn');
      const text = !mine.length ? '暂无交付计划'
        : bad.length ? bad.map(g => `${g.name}缺 ${B.num(g.short)} 人天`).join('，')
        : `${near.length ? `人力充足，${S.join(near.map(g => g.name), 2)}接近上限` : '人力充足'}${bare ? `，${bare} 个目标待分工，未计入` : ''}`;
      return {
        shiftId: k.id,
        trainId: k.trainId,
        color: s.trains[k.trainId].color,
        name: S.shift(k.id),
        no: k.no,
        seal: seal(k.id),
        release: c.shift[k.id].release,
        count: [ts.filter(t => at(t, true) === k.id).length, mine.length],
        bare, groups,
        tone: (!mine.length ? 'idle' : bad.length ? 'bad' : near.length ? 'warn' : bare ? 'idle' : 'ok') as Tone,
        text: S.sp(text)
      };
    })
    .sort(
      (a, b) => Object.keys(s.trains).indexOf(a.trainId) - Object.keys(s.trains).indexOf(b.trainId) || (a.release < b.release ? -1 : 1)
    );
};

// 离封版这几天，这一班没记合入的归一条说，不再一个目标一条
export const nearSeal = (c: Calc, id: Id | null | undefined): boolean => !!id && c.cal.gap(c.today, c.shift[id].seal) <= 3;
export const unmergedText = (c: Calc, ts: readonly Target[]): string => {
  const S = sayer(c), words = ts.map(t => S.mergeWord(t.id));
  return ['合入待确认', '修复待合入', '返修未完成', '开发未完成', '待接单', '待分工', '开发待分工']
    .map(w => {
      const l = ts.filter((t, i) => words[i] === w);
      return l.length ? `${S.join(B.uniq(l.map(t => c.s.contents[t.contentId].name)), 2)}：${w}` : '';
    })
    .filter(Boolean)
    .join('；');
};
// 到点要点的：该确认发布、封版要定上不上、没上又没定去哪的、快封版的。每个班次一样一条，工作台和版本页用同一份
/** 一个班次到点要办的一件事 */
export interface SealTodo {
  rank: number;
  code: 'release' | 'board' | 'seal' | 'replan';
  id: string;
  shiftId: Id;
  title: string;
  why: string;
  tone: Tone;
  act: [type: string, payload: object] | null;
  n: number;
  to: Link;
}
export const sealTodo = (c: Calc): SealTodo[] => {
  const { s } = c,
    S = sayer(c),
    out: SealTodo[] = [],
    names = (ts: readonly Target[]) => S.join(ts.map(t => S.target(t.id)), 2),
    needs = (ts: readonly Target[]) => {
      const l = B.uniq(ts.map(t => c.demandOf(t.id).name));
      return `${l.slice(0, 2).join('、')}${l.length > 2 ? '等' : ''}`;
    };
  for (const k of B.list(s.shifts).filter(k => ahead(k) && s.trains[k.trainId].status !== '归档').sort(B.by(k => c.shift[k.id].seal))) {
    const y = c.shift[k.id], on = boardOf(c, k.id), ok = on.filter(c.codeIn), no = on.filter(t => !c.codeIn(t)), near = nearSeal(c, k.id);
    const add = (rank: number, code: SealTodo['code'], id: string, title: string, why: string, tone: Tone, act: SealTodo['act'], n: number) => out.push(
      {
        rank, code,
        id: `${id}:${k.id}`,
        shiftId: k.id,
        title: S.sp(title),
        why: S.sp(why),
        tone, act, n,
        to: { kind: 'shift', id: k.id }
      }
    );
    if (c.today >= y.release)
      add(
        8, 'release', 'rel',
        `${S.shift(k.id)}：待确认发布`,
        c.today > y.release ? `原定 ${S.date(y.release)}发布，尚未确认` : '计划今日发布，发布后请确认',
        c.today > y.release ? 'bad' : 'warn',
        ['shift.release', { shiftId: k.id }],
        ok.length
      );
    if (c.today >= y.seal && on.length)
      add(
        9, 'board', 'board',
        `${S.shift(k.id)}：${on.length} 个目标待确认上车`,
        `${c.today === y.seal ? '今日封版' : '已封版'}。` + [
          ok.length && `${ok.length} 个代码已合入`,
          ...([[true, '合入待确认'], [false, '开发未完成']] as const).map(
            ([done, w]) => (l => l.length && `${l.length} 个${w}（${needs(l)}）`)(no.filter(t => S.devDone(t.id) === done))
          )
        ]
          .filter(Boolean)
          .join('，'),
        c.today === y.seal ? 'warn' : 'bad',
        ['shift.board', { shiftId: k.id }],
        on.length
      );
    if (c.today < y.seal && near && on.length)
      add(
        11, 'seal', 'seal',
        `${S.shift(k.id)}：将于 ${S.date(y.seal)}封版`,
        no.length ? unmergedText(c, no) : `${ok.length} 个目标${ok.length > 1 ? '均' : ''}已合入`,
        'warn',
        no.length ? ['target.merge', { shiftId: k.id }] : null,
        no.length
      );
  }
  // 没上车、计划还停在那一班的：过了发布日也要有人定
  const stay: Record<Id, Target[]> = {};
  for (const t of B.list(s.targets)) {
    if (c.live(t) && t.plan && (s.shifts[t.plan].released || t.misses.some(q => q.shiftId === t.plan))) (stay[t.plan] ||= []).push(t);
  }
  for (const id of Object.keys(stay).sort(B.by(i => c.shift[i].seal))) {
    const ts = stay[id], next = c.target[ts[0].id].forecast;
    out.push({
      rank: 12,
      code: 'replan',
      id: `replan:${id}`,
      shiftId: id,
      title: S.sp(`${ts.length === 1 ? S.target(ts[0].id) : `${ts.length} 个目标`}未随 ${S.no(id)}上车，后续班次待定`),
      why: ts.length === 1
        ? S.sp(
          [
            ts[0].misses.at(-1)?.reason || (s.shifts[id].released && LEFT),
            next ? `下一候选班次 ${S.no(next)}` : '后续班次待安排'
          ]
            .filter(Boolean)
            .join('。')
        )
        : names(ts),
      tone: 'warn',
      act: ['plan.set', { items: ts.map(t => ({ targetId: t.id })) }],
      n: ts.length,
      to: { kind: 'shift', id }
    });
  }
  return out;
};
// 版本首页“要先处理的”：到点的在前，再按封版先后；同一个原因碰到几个目标，合成一条
interface TodoCard {
  id: string;
  shiftId: Id;
  shift: string;
  title: string;
  why: string;
  tone: Tone;
  n: number;
  targets: Id[];
  act: Btn | null;
  to: Link;
  whoText: string;
}
const viewVersionTodo = ({ trainId, trainIds }: OfTrain = {}): TodoCard[] => {
  const x = look(), { s, c, S, me } = x, on = (id: Id) => only1({ trainId, trainIds }, s.shifts[id].trainId);
  const m = new Map<string, { key: string; up: Id | undefined; rs: { r: Risk; t: Target }[] }>(),
    idOf = (l: Link) => ('id' in l ? l.id : '');
  const urgent = sealTodo(c)
    .filter(q => on(q.shiftId) && (q.code !== 'seal' || q.n))
    .map(({ rank, code, ...q }) => Object.assign(q, {
      shift: S.shift(q.shiftId, 'short'),
      act: q.act ? btn(c, me, ...q.act) : null,
      whoText: S.people(mgrs(s, [s.shifts[q.shiftId].trainId])),
      targets: []
    }));
  for (const t of B.list(s.targets).filter(t => c.live(t) && t.plan && c.shift[t.plan].seal > c.today && on(t.plan)))
    for (const r of S.risks(t.id)) {
      const k = r.code === '赶不上' ? S.causes(t.id, t.plan!)[0] : undefined,
        l = r.code !== '赶不上' && r.linkId ? c.link(r.linkId) : undefined,
        up = (k || l)?.taskIds?.[0];
      const key = up ? `up|${up}`
        : r.code === '人排多了' ? `p|${idOf(r.to)}`
        : r.code === '没定人' ? `lack|${t.plan}`
        : r.code === '没有 RR' ? `rr|${idOf(r.to)}`
        : 'kind' in r.to && r.to.kind === 'task' ? `t|${r.to.id}|${r.code}`
        : `${r.code}|${t.id}|${r.linkId || ''}`;
      B.ensure(m, key, () => ({ key, up, rs: [] })).rs.push({ r, t });
    }
  const TONE: Tone[] = ['bad', 'warn', 'ok', 'idle'],
    rest = [...m.values()]
      .map(g => {
        const rs = g.rs.sort((a, b) => TONE.indexOf(a.r.tone) - TONE.indexOf(b.r.tone)),
          { r, t } = rs[0],
          ids = B.uniq(rs.map(q => q.t.id)),
          n = ids.length,
          late = B.uniq(rs.filter(q => q.r.code === '赶不上').map(q => q.t.id)),
          shiftId = ids.map(i => s.targets[i].plan!).sort(B.by(i => c.shift[i].seal))[0],
          all = S.join(ids.map(i => S.target(i)), 3),
          nm = g.up && S.task(g.up);
        const title = g.up
          ? (
            late.length
              ? `${nm}预计延期，影响${late.length === 1 ? `${S.target(late[0])}的 ${S.no(s.targets[late[0]].plan!)}计划` : ` ${late.length} 个交付目标的计划`}`
              : B.pick({ 对方计划晚: `${nm}计划晚于截止日`, 按进度晚: `${nm}按当前进度将延期`, 对方没安排: `${nm}待分配人员` }, r.code) || `${nm}：${r.title}`
          )
          : r.code === '人排多了' ? r.text
          : r.code === '没定人' && n > 1 ? `${S.shift(shiftId)}：${n} 个目标${S.lackWords(ids)}`
          : r.code === '没有 RR' ? `“${c.demandOf(t.id).name}”未关联 RR`
          : `${S.target(t.id)}：${r.title}`;
        const why = r.code === '人排多了' ? `影响：${all}`
          : r.code === '没定人' && n > 1 ? all
          : `${r.text}${n > (late.length || 1) || late.length > 1 ? `。影响：${all}` : ''}`;
        return {
          id: g.key,
          shiftId,
          shift: S.shift(shiftId, 'short'),
          title: S.sp(title),
          why: S.sp(why),
          tone: r.tone,
          n,
          targets: ids,
          act: riskAct(x, r),
          to: r.to,
          whoText: r.who.length ? S.people(r.who) : ''
        };
      })
      .sort((a, b) => (
        c.shift[a.shiftId].seal < c.shift[b.shiftId].seal ? -1
          : c.shift[a.shiftId].seal > c.shift[b.shiftId].seal ? 1
          : TONE.indexOf(a.tone) - TONE.indexOf(b.tone) || b.n - a.n
      ));
  return [...urgent, ...rest];
};

const viewShared = (id: Id) => {
  const x = look(),
    { s, c, S, me } = x,
    t = s.tasks[id],
    ls = c.linksOfTask(id).slice().sort(B.by(l => l.by || '9')),
    must = c.must(id),
    i = c.task[id],
    bad = ls.filter(l => l.runBad),
    pb = ls.filter(l => l.planBad);
  // 内部码、记号、显示的字
  const late = (l: DepLink) => B.daysBetween(l.by!, l.planEnd!),
    word = (l: DepLink): [state: string, tone: Tone, word: string] => (
      l.done ? ['已满足', 'done', '已满足']
        : l.planBad && l.runBad ? ['计划和进度都晚', 'bad', '计划和预计均延期']
        : l.planBad ? [`计划晚 ${late(l)} 天`, 'warn', `计划晚 ${late(l)} 天`]
        : l.runBad ? [`按进度晚 ${l.lateDays} 天`, 'bad', `按当前进度晚 ${l.lateDays} 天`]
        : !l.by ? ['没排期', 'idle', '未排期']
        : !l.ready ? ['还没安排人', 'warn', '待分配人员']
        : ['按进度来得及', 'ok', '按当前进度可按期就绪']
    );
  const downs = ls.map(l => {
    const g = s.targets[l.targetId], w = word(l);
    return {
      targetId: l.targetId,
      name: S.target(l.targetId),
      demandId: c.demandOf(l.targetId).id,
      demand: c.demandOf(l.targetId).name,
      kind: l.kind,
      needId: l.needId,
      shiftId: g.plan,
      shift: g.plan ? S.shift(g.plan, 'date') : '未排期',
      by: l.by,
      byText: l.by ? S.sp(`截止日 ${S.date(l.by)}`) : '未排期，暂无截止日',
      lateDays: l.lateDays,
      planBad: l.planBad,
      runBad: l.runBad,
      state: w[0],
      stateWord: w[2],
      tone: w[1],
      first: !!must && l.by === must,
      why: why(x, l),
      act: btn(c, me, 'plan.set', { items: [{ targetId: l.targetId }] })
    };
  });
  const sent = !ls.length ? '暂无交付目标依赖此任务'
    : t.state === '已完成' ? '任务已完成，依赖方无需等待'
    : !must ? `依赖此任务的目标${ls.length > 1 ? '均' : ''}未排期`
    : c.guessy(t) ? `最早截止日 ${S.date(must)}，${S.toAssign(t.groupId)}`
    : bad.length ? `最早截止日 ${S.date(must)}，按当前进度预计 ${S.date(i.end)}完成，影响 ${bad.length} 个交付目标`
    : pb.length
      ? `最早截止日 ${S.date(must)}，计划 ${S.date(t.plan!.end)}完成，晚于截止日 ${B.daysBetween(must, t.plan!.end!)} 天`
        + `${i.end && i.end <= must ? `；按当前进度预计 ${S.date(i.end)}完成` : ''}`
    : `最早截止日 ${S.date(must)}，按当前进度预计 ${S.date(i.end)}完成，可按期就绪`;
  return {
    id,
    name: S.task(id),
    task: task(x, id),
    must,
    mustText: must ? S.sp(`最早截止日 ${S.date(must)}`) : '',
    plan: t.plan ? t.plan.end : null,
    planText: t.plan ? S.date(t.plan.end) : '待定',
    forecast: c.guessy(t) ? null : i.end,
    forecastText: c.guessy(t) ? '待定' : S.date(i.end),
    planBad: pb.length > 0,
    runBad: bad.length > 0,
    tone: (bad.length ? 'bad' : pb.length ? 'warn' : 'ok') as Tone,
    line: S.sp(sent),
    downs,
    once: t.serves.length > 1 ? S.sp(`${t.serves.length} 个交付目标共用，工作量只计一次`) : '',
    acts: [btn(c, me, 'task.ratio', { taskId: id }), btn(c, me, 'task.replan', { taskId: id })]
  };
};
// 为什么是这一天要
const why = (x: Look, l: DepLink) => {
  const { s, c, S } = x, g = s.targets[l.targetId];
  if (!g.plan || !l.by) return '';
  const y = c.shift[g.plan], comp = l.needId ? null : s.tasks[l.taskIds[0]].componentId, code = c.codeBy(g.plan, comp);
  return S.sp(
    l.by === code || l.by === y.seal
      ? `${S.no(g.plan)}于 ${S.date(y.seal)}封版${l.by < y.seal ? `，该部件须提前 ${c.cal.gap(l.by, y.seal)} 个工作日就绪` : ''}`
      : l.by === y.release ? `${S.no(g.plan)}于 ${S.date(y.release)}发布`
      : `${S.no(g.plan)}于 ${S.date(y.seal)}封版，须为后续工作预留 ${c.cal.gap(l.by, y.seal)} 个工作日`
  );
};

const CONDS = ['设计完成', '接口可联调', '测试通过', '正式发布'];
const needCard = (x: Look, n: Need) => {
  const { s, c, S, me } = x,
    ls = c.links.filter(l => l.needId === n.id),
    ups = c.upTasks(n),
    bad = ls.find(l => l.runBad) || ls.find(l => l.planBad) || ls[0],
    upD = n.upKind === 'rr' ? B.list(s.demands).find(d => d.rr === n.upId)
      : n.upKind === 'task' ? B.pick(s.demands, s.tasks[n.upId]?.demandId)
      : B.pick(s.demands, (n.upKind === 'sr' ? s.srs[n.upId] : B.pick(s.srs, s.ars[n.upId]?.srNo))?.demandId);
  return {
    id: n.id,
    up: { kind: n.upKind, id: n.upId, name: S.upName(n), demandId: upD ? upD.id : null, demand: upD ? upD.name : '' },
    scope: n.scope || '',
    cond: n.cond,
    coarse: n.upKind === 'rr',
    downs: n.downTargetIds.map(i => ({ targetId: i, name: S.target(i), demandId: c.demandOf(i).id, demand: c.demandOf(i).name })),
    blocks: n.blockTaskIds.filter(i => s.tasks[i]).map(i => ({ id: i, name: S.task(i) })),
    taskIds: ups.map(t => t.id),
    by: bad ? bad.by : null,
    plan: bad ? bad.planEnd : null,
    forecast: bad ? bad.ready : null,
    state: bad ? bad.state : '依赖方均已结束',
    tone: !bad ? 'idle'
      : bad.runBad ? 'bad'
      : bad.planBad || bad.coarse || ['对方没安排', '就绪日期待定'].includes(bad.state) ? 'warn'
      : bad.done ? 'done'
      : 'ok',
    text: S.sp(!bad ? '依赖方均已结束' : S.linkSay(bad).text),
    past: n.past.map(
      p => S.sp(`${S.date(p.on)}，${S.person(p.by)}明确依赖项（原为 ${p.upKind === 'task' && s.tasks[p.upId] ? S.task(p.upId) : p.upId}）`)
    ),
    owner: ups.length ? B.uniq(ups.map(t => S.owner(t))).join('、') : '',
    createdBy: S.person(n.by),
    on: n.on,
    acts: [btn(c, me, 'need.refine', { needId: n.id }), btn(c, me, 'need.remove', { needId: n.id })]
  };
};
const srRow = (x: Look, r: Sr) => {
  const { s, S } = x,
    ars = arsOf(x.c, r.no),
    sh = ver.shifts(s, r.versionId),
    V = (k: { compText: string; verText: string }) => source.verText(k.compText, k.verText);
  return {
    no: r.no,
    name: r.name,
    component: r.compText,
    ver: r.verText,
    versionText: V(r),
    shifts: sh.map(k => ({ id: k.id, name: S.shift(k.id, 'short') })),
    shiftText: sh.length ? sh.map(k => S.shift(k.id)).join('、') : '未关联班次',
    managed: !!r.managed,
    manageText: r.managed ? '已纳入管理' : '仅供查阅',
    hits: r.hits,
    basis: !r.hits.length || r.hits.some(h => h.how !== '补') ? '直接命中' : '补出来的父项',
    missing: r.missing || '',
    contentId: r.contentId,
    content: r.contentId && s.contents[r.contentId] ? S.content(r.contentId) : '',
    targets: r.serve.filter(i => s.targets[i]).map(i => ({ id: i, name: S.targetShort(i) })),
    shared: r.serve.length > 1,
    arNote: source.arNote(s, r.no, r.arNone, ars),
    ars: ars.map(a => {
      const ts = B.list(s.tasks).filter(t => t.arNos.includes(a.no) && t.state !== '已取消');
      return {
        no: a.no,
        name: a.name,
        versionText: V(a),
        mismatch: V(a) !== V(r),
        managed: !!a.managed,
        manageText: a.managed ? '已纳入管理' : '仅供查阅',
        missing: a.missing || '',
        dev: source.names(a.dev).join('、'),
        test: source.names(a.test).join('、'),
        peopleText: source.peopleText(s, a) || '未填写人员',
        workText: source.workText(a),
        // 几张 AR 挂在一条任务上的，做完的那张单独写已完成，不等整条
        tasks: ts.map(t => {
          const { word, tone }: Word = t.arDone?.[a.no] ? { word: '已完成', tone: 'done' } : S.taskState(t);
          return { id: t.id, name: S.task(t.id), stateText: word, tone, people: S.who(t) };
        })
      };
    })
  };
};
/** 还差什么 */
interface Lack {
  code: string;
  text: string;
  act: Btn | null;
  to: Link | null;
  /** 归谁办 */
  who: string;
  /** 只有要协调的写这两样 */
  tone?: Tone;
  wait?: string;
}
export const withTask = (q: Coord): q is Coord & { t: Task } => !!q.t;
const viewDemand = (id: Id) => {
  const x = look(), { s, c, S, me } = x, d = s.demands[id];
  if (!d) return null;
  const row = demandRow(x, d),
    b = (type: string, p = {}) => btn(c, me, type, { demandId: id, ...p }),
    cs = c.contentsOf(id),
    tg = c.targetsOfDemand(id),
    tids = tg.map(t => t.id),
    ts = testOrder(s, tasksOf(c, id).filter(t => t.state !== '已取消').sort(B.by(t => PHASES.indexOf(t.phase)))),
    srs = srsOf(c, id),
    needs = B.list(s.needs);
  const downOf = needs.filter(n => n.downTargetIds.some(i => tids.includes(i))),
    upNo = new Set(
      [
        d.rr,
        ...srs.map(r => r.no),
        ...B.list(s.ars).filter(a => srs.some(r => r.no === a.srNo)).map(a => a.no),
        ...ts.map(t => t.id)
      ].filter(Boolean)
    ),
    waited = needs.filter(n => upNo.has(n.upId) && !downOf.includes(n));
  const shared = B.uniq([
    ...ts.filter(t => t.serves.length > 1 && ['设计', '开发', '返修'].includes(t.phase)).map(t => t.id),
    ...waited.flatMap(n => c.upTasks(n).map(t => t.id))
  ]).map(i => viewShared(i)),
    miss: Lack[] = [],
    add = (code: string, text: string, act?: Btn | null, to?: Link | null, who?: string) => miss.push({
      code,
      text: S.sp(text),
      act: act || null,
      to: to || null,
      who: who || ''
    });
  // 组里说的日子对不上、经理在协调的：和首页、“需要协调的”同一个来源。管这几列的人看到办法，别人看到谁在协调
  for (const q of coord(c).filter(withTask)) {
    if (!q.miss.length || (q.t.demandId !== id && !q.miss.some(w => tids.includes(w.targetId!)))) continue;
    const own = !!me && q.trainIds.some(i => runs(s, me, i)), asked = !!q.t.asks?.some(a => !a.done && a.on === c.today && askedFor(s, q.t, me)(a)), who = mgrs(s, q.trainIds);
    add(
      '要协调',
      `${S.group(q.t.groupId)}${c.said(q.t) ? '回复' : '预计'} ${S.date(q.end)}${S.can(q.t)}，${S.join(q.miss.map(w => S.late(w, q.t)), 2)}`,
      own && !asked ? btn(c, me, 'work.ask', { taskId: q.taskId }) : null,
      null,
      S.people(who)
    );
    Object.assign(miss[miss.length - 1], {
      tone: own || q.miss.some(w => S.fit(w.targetId!).code === '赶不上') ? q.tone : 'warn',
      wait: S.handling(q, who)
    });
  }
  if (d.scopeTBD && !d.end) add('范围待确认', '范围待确认，确认后请补充交付内容', b('demand.edit'));
  if (!d.by && !d.end) add('没定产品', '产品负责人待定，指定后由其设置交付期望', b('demand.owner', { demandIds: [id] }));
  if (!d.noTrain && !d.end && !d.track && !cs.length) add('没有内容', '暂无交付内容', b('content.add'));
  if (d.kind === '需求' && !d.rr && !d.end && !d.track) add('没有 RR', `未关联 RR，${S.rrBy(tg) || '封版前须关联'}`, b('demand.bindRR'));
  const un = ts.filter(t => t.state === '等分配'),
    of = (...l: Hand['code'][]) => un.filter(t => l.includes(S.hand(t).code)),
    no = of('等分工'),
    back = of('退回'),
    ask = of('等接单'),
    free = of('等定人', '过期'),
    gs = (l: readonly Task[]) => B.uniq(l.map(t => t.groupId)),
    leads = (l: readonly Task[]) => S.join(B.uniq(gs(l).map(g => S.leadNames(g) || `${S.group(g)}组长`)), 4),
    bare = tg.filter(t => c.live(t) && !c.split(t.id) && !t.merged);
  // 同一项内容、同一步的合成一条
  const each = (l: readonly Target[], f: (contentId: Id, ts: Target[], name: string) => void) => {
    for (const k of B.uniq(l.map(t => t.contentId))) {
      const a = l.filter(t => t.contentId === k);
      f(k, a, `${s.contents[k].name} · ${S.join(a.map(t => S.train(t.trainId)), 5)}`);
    }
  };
  each(bare, (k, a, nm) => add('没加任务', `${nm}${S.bare(...a.map(t => t.id))}`, b('work.split', { contentId: k }), null, 'SE'));
  if (no.length) add('没分工', S.unsplit(no), b('work.split', { taskId: no[0].id }), null, 'SE');
  if (back.length)
    add(
      '退回',
      gs(back)
        .map(g => back.filter(t => t.groupId === g))
        .map(l => `${S.group(l[0].groupId)}退回 ${l.length} 项：${S.join(B.uniq(l.map(t => t.reply!.reason)), 2)}`)
        .join('；'),
      b('work.split'),
      null, 'SE'
    );
  if (ask.length) {
    const own = ask.filter(t => me && isHead(s, t.groupId, me.id));
    add(
      '等回复',
      `待${S.join(gs(ask).map(S.group), 4)}回复，共 ${ask.length} 项任务`,
      own.length ? btn(c, me, 'work.reply', { taskIds: own.map(t => t.id) }) : btn(c, me, 'work.ask', { taskIds: ask.map(t => t.id) }),
      null,
      leads(ask)
    );
  }
  if (free.length)
    add(
      '没分配',
      `${free.length} 项任务已接单，`
        + `${(l => (l.length > 1 ? '待分配人员或安排人数' : l[0]))(B.uniq(free.map(t => (S.man(t.groupId) === '定人' ? '待分配人员' : '待安排人数'))))}`
        + `：${free.slice(0, 3).map(t => S.task(t.id)).join('、')}${free.length > 3 ? '等' : ''}`,
      btn(c, me, 'task.assign', { taskId: free[0].id }),
      null,
      leads(free)
    );
  each(tg.filter(k => c.live(k) && !bare.includes(k) && !k.plan), (k, a, nm) => add(
    '没排期',
    `${nm}未排期`,
    btn(c, me, 'plan.set', { items: a.map(t => ({ targetId: t.id })) })
  ));
  for (const n of downOf.filter(n => n.upKind === 'rr'))
    add('依赖没说清', `依赖仅指定到 ${n.upId}，待明确具体内容`, btn(c, me, 'need.refine', { needId: n.id }));
  const df = B.list(s.diffs).filter(q => q.demandId === id && ['等处理', '稍后'].includes(q.status));
  if (df.length)
    add('平台有变化', `DevOps 有 ${df.length} 项变化待核对：${S.join(df.map(q => q.title), 2)}`, btn(c, me, 'diff.handle', { diffId: df[0].id }));
  const bad = tg.filter(t => c.live(t) && S.fit(t.id).code === '赶不上')[0], risk = tg.filter(t => c.live(t) && S.fit(t.id).code === '有风险')[0];
  const line = bad ? `${S.target(bad.id)}${S.fit(bad.id).text}`
    : risk ? `${S.target(risk.id)}${S.fit(risk.id).text}`
    : d.noTrain ? row.fit.text
    : S.progress(id);
  const trains = row.trains.map(
    t => Object.assign({}, t, { targets: tg.filter(k => k.trainId === t.id && !k.withdrawn).map(k => target(x, k.id)) })
  );
  return {
    head: (({ targets, ...h }) => Object.assign(h, { legacy: !!d.legacy }))(row),
    line: S.sp(line),
    tone: bad ? 'bad' : risk ? 'warn' : row.fit.tone,
    progress: { text: S.progress(id), allOn: S.allOn(id), counts: c.demandProgress(id) },
    contents: cs.map(k => ({
      id: k.id,
      name: k.name,
      by: S.person(k.by),
      progress: S.contentProgress(k.id),
      expectText: S.contentExpect(k.id),
      ...S.contentState(k.id),
      needTest: k.needTest !== false,
      targets: c.targetsOf(k.id).map(t => target(x, t.id)),
      srs: srs.filter(r => r.contentId === k.id).map(r => r.no),
      acts: [b('content.edit', { contentId: k.id })]
    })),
    trains,
    tree: {
      rr: d.rr ? { no: d.rr, name: d.name } : null,
      srs: srs.map(r => srRow(x, r)),
      managed: srs.filter(r => r.managed).length,
      others: srs.filter(r => !r.managed).length,
      line: S.sp(
        !d.rr ? '未关联 RR，可在看板中添加任务'
          : !srs.length ? `${d.rr} 下${((s.refresh.at || {})[`rr:${d.rr}`] || {}).none ? '暂无 SR（DevOps 已确认）' : '是否有 SR 待核实'}，暂按 RR 规划`
          : `已取得 ${srs.length} 个 SR、${B.sum(srs, r => arsOf(c, r.no).length)} 个 AR`
            + `${srs.some(r => !r.managed) ? `，其中 ${srs.filter(r => !r.managed).length} 个 SR 仅供查阅` : ''}`
      ),
      gaps: (s.refresh.gaps || []).filter(g => g.demandId === id),
      last: (s.refresh.at || {})[`rr:${d.rr}`] || null
    },
    phases: PHASES.map(p => ({
      phase: p,
      tasks: ts.filter(t => t.phase === p).map(t => task(x, t.id)),
      before: B.list(s.tasks).filter(t => t.demandId === id && t.phase === p && t.splitTo && t.segs.length).map(t => {
        const n = spent(x, [t]), a = t.segs[0].from, z = t.segs[t.segs.length - 1].to;
        return {
          id: t.id,
          name: S.task(t.id),
          spent: n,
          from: a,
          to: z,
          people: S.people(B.uniq(t.segs.flatMap(g => g.people))),
          text: S.sp(`拆分前，${S.range(a, z)}，已完成 ${B.num(n)} 人天`)
        };
      })
    })).filter(p => p.tasks.length),
    tasks: ts.map(t => task(x, t.id)),
    needs: downOf.map(n => needCard(x, n)),
    waited: waited.map(n => needCard(x, n)),
    shared,
    logs: logRows(x, l => l.demandId === id || l.objId === id || tids.includes(l.objId)),
    compare: tg.filter(t => !t.withdrawn).map(t => Object.assign(
      {
        targetId: t.id,
        name: S.target(t.id),
        expect: S.expect(t.id),
        // 已经发布的改不了期望，不列为待确认
        oldExpect: t.released ? null : S.oldExpect(t.id),
        plan: shiftRef(x, t.plan),
        study: t.plan ? null : shiftRef(x, c.target[t.id].earliest)
      },
      compare(x, t.id)
    )),
    missing: miss,
    diffs: df.map(q => diffCard(x, q)),
    acts: [
      b('demand.edit'),
      b('content.add'),
      ...(d.rr ? [btn(c, me, 'source.refresh', { scope: 'rr', id: d.rr })] : d.kind === '需求' ? [b('demand.bindRR')] : []),
      b('work.split'),
      ...(ts.some(t => c.loose(t) && brought(t)) ? [b('work.hand')] : []),
      btn(c, me, 'need.add', { downTargetIds: tg.filter(t => c.live(t)).slice(0, 1).map(t => t.id) })
    ]
  };
};

/* ---------- 来源 ---------- */
// 查好的那一份（pull）对着现在的看板看：哪些是新的、哪些已经有了。match：按版本查的时候，人认过的 {RR 号: 需求}
const viewLookup = (pullId: string, { demandId, match }: { demandId?: Id | null; match?: Parameters<typeof source.lookupVersions>[2] } = {}) => {
  const { c } = look(), q = pull.get(pullId);
  return !q ? null
    : q.kind === 'RR' ? source.lookupRR(c, q, demandId || q.args.demandId)
    : q.kind === '按版本' ? source.lookupVersions(c, q, match)
    : null;
};
// 上级待核实的：查到了，但不知道归哪条需求。看不到是取的那个人看不到，写清是谁、哪天；后来看得到了就能引入
const viewOrphans = () => {
  const { s, S, c, me } = look(),
    when = (r: Sr) => {
      const g = r.upGot || r.got;
      return g ? `${S.date(g.on)}${g.by ? `由${S.person(g.by)}` : ''}获取时，` : '';
    },
    W = {
      没写: () => '未填写上级',
      没权限: (r: Sr) => `${when(r)}无权查看上级 ${r.rrNo}`,
      没取到: (r: Sr) => `${when(r)}未取得上级${r.rrNo ? ` ${r.rrNo}` : ''}`,
      有: (r: Sr) => `上级为 ${r.rrNo}${r.upName ? ` ${r.upName}` : ''}，尚未引入`
    },
    owner = rrOwner(s),
    take = (r: Sr, near: boolean) => (r.rrNo && (r.up === '有' || near) ? btn(c, me, 'import.rr', { rrNo: r.rrNo }, { label: '引入' }) : null),
    V = (k: Sr | Ar) => (k.compText ? source.verText(k.compText, k.verText) : '');
  return B.list(s.srs).filter(r => !r.demandId).map(r => ({ r, near: r.stub ? [] : owner.near(r.rrNo) })).map(({ r, near }) => ({
    no: r.no,
    name: r.name,
    stub: !!r.stub,
    versionText: V(r),
    up: r.up,
    upNo: r.rrNo || '',
    text: S.sp(r.stub ? `${r.no}：${when(r)}${r.why === '没权限' ? '无权查看该 SR' : '未取得该 SR'}，仅取得其下的 AR` : `${r.no}：${near.length ? `上级 ${r.rrNo} 与${nearText(near)} 只差写法，待确认是否为同一需求` : W[r.up](r)}`),
    gotText: r.got ? S.sp(`${S.date(r.got.on)}${r.got.by ? `由${S.person(r.got.by)}` : ''}刷新`) : '',
    ars: arsOf(c, r.no).map(a => ({ no: a.no, name: a.name, versionText: V(a) })),
    act: take(r, near.length > 0)?.ok ? take(r, near.length > 0) : btn(c, me, 'up.bind', { nos: [r.no] })
  }));
};
const viewSourceVersions = () => {
  const x = look();
  return source
    .versions(x.c)
    .map(v => Object.assign({}, v, { shiftText: v.shifts.length ? v.shifts.map(i => x.S.shift(i)).join('、') : '未关联班次' }));
};
const viewSource = () => {
  const { s, S, c, me } = look(), l = s.refresh.last, open = B.list(s.diffs).filter(q => q.status === '等处理').length;
  const { on, lost, ready, off } = linked(), { fail, at = {} } = s.refresh;
  // 接上了、还没有全部刷新过：不能说成没接入，也不说成刷新失败
  const never = `已接入 DevOps，${fail ? `${S.date(fail.on)}无法连接，` : ''}${Object.keys(at).length ? '尚未全部刷新' : '尚未刷新'}`;
  return {
    // lost：开关开着、来源没有加载上；ready：有加载好的来源，开关才打得开
    on,
    lost, ready,
    mode: cbNow().platform?.key || '',
    caps: source.caps(),
    at,
    orphans: B.list(s.srs).filter(r => !r.demandId).length,
    line: S.sp(
      lost ? off
        : !on ? '未接入 DevOps，看板可正常使用'
        : !l ? never
        : `上次全部刷新：${S.date(l.on)}${l.part !== '全部' ? '，未取全数据' : l.result === '说不准全不全' ? '，数据完整性待核实' : ''}${open ? `，${open} 项变化待核对` : ''}`
    ),
    last: l,
    gaps: s.refresh.gaps || [],
    fail: fail || null,
    runs: s.refresh.runs.slice(),
    open,
    acts: [btn(c, me, 'source.refresh', { scope: 'all' })]
  };
};
const diffCard = (x: Look, q: Diff) => ({
  id: q.id,
  kind: q.kind,
  title: q.title,
  text: q.text,
  from: q.from,
  to: q.to,
  on: q.on,
  no: q.no,
  demandId: q.demandId || null,
  demand: q.demandId ? x.s.demands[q.demandId].name : '',
  /** 一张单据牵涉几列火车的，一列一条，这是哪一列 */
  train: q.trainId ? x.S.train(q.trainId) : '',
  /** 同一列火车、同一部件的版本变化能一批办，这是哪一批 */
  batch: q.kind === '版本' && q.trainId && q.versionId && x.s.versions[q.versionId] ? x.S.sp(`${x.S.train(q.trainId)} · ${x.s.components[x.s.versions[q.versionId].componentId].name}`) : '',
  status: q.status,
  tone: q.status === '等处理' ? 'warn' : 'idle',
  how: q.how || '',
  by: q.by ? x.S.person(q.by) : '',
  targets: diffTargets(x.s, q).map(t => ({ id: t.id, name: x.S.target(t.id) })),
  tasks: (q.taskIds || []).filter(i => x.s.tasks[i]).map(i => ({ id: i, name: x.S.taskFull(i) })),
  act: ['等处理', '稍后'].includes(q.status) ? btn(x.c, x.me, 'diff.handle', { diffId: q.id }) : null,
  who: diffWho(x.s, q).length ? x.S.people(diffWho(x.s, q)) : x.S.sp(`需 ${diffNeed(q)} 级权限处理`)
});
const viewDiffs = ({ state, demandId, shiftId }: { state?: Diff['status'] | 'open'; demandId?: Id; shiftId?: Id } = {}) => {
  const x = look();
  return B.list(x.s.diffs)
    .filter(q =>
      (!state || (state === 'open' ? ['等处理', '稍后'].includes(q.status) : q.status === state))
      && (!demandId || q.demandId === demandId)
      && (!shiftId || diffTargets(x.s, q).some(t => t.plan === shiftId) || q.shiftId === shiftId)
    )
    .reverse()
    .map(q => diffCard(x, q));
};

/* ---------- 团队 ---------- */
const toMan = (S: Say, gid: Id | null) => (S.man(gid) === '定人数' ? '待安排人数' : '待分配');   // S.man 是内部值
const personCard = (x: Look, id: Id, w?: Win, on?: Id | null) => {
  const p = x.s.people[id], b = bars(x, 'person', id, w, on), o = oversIn(x, 'person', id, w)[0], y = busy(x, id, w);
  return {
    id,
    name: p.name,
    roles: p.roles,
    max: p.max,
    isLead: ledBy(x.s, id).length > 0,
    bars: b,
    text: y.text,
    tone: y.tone,
    over: o ? o.last.over : 0,
    leaves: p.leaves.filter(l => l.to >= x.c.today).map(
      l => ({ id: l.id, from: l.from, to: l.to, why: l.why, text: x.S.sp(`${x.S.range(l.from, l.to)}${l.why}`) })
    ),
    on: on ? b.some(d => d.items.some(i => i.on)) : false
  };
};
// 近四周已经结束的请假和需求外工作：平时不用看，登记错了要从这里更正
const endedOf = (x: Look, ids: Id[], mine: (o: Other) => boolean) => {
  const { s, c, S } = x, from = c.cal.add(c.today, -20), hit = (k: { to: Day }) => k.to < c.today && k.to >= from;
  return [
    ...ids.flatMap(id => s.people[id].leaves.filter(hit).map(l => ({
      kind: 'leave' as const,
      id: l.id,
      personId: id,
      name: S.person(id),
      why: l.why,
      from: l.from,
      to: l.to,
      text: S.sp(`${S.range(l.from, l.to)}${l.why}`)
    }))),
    ...B.list(s.others).filter(o => mine(o) && hit(o)).map(o => ({
      kind: 'other' as const,
      id: o.id,
      personId: null,
      name: o.name,
      why: '',
      from: o.from,
      to: o.to,
      text: S.sp(`${S.otherSize(o)}，${S.range(o.from, o.to)}`)
    }))
  ].sort((a, b) => (a.to < b.to ? 1 : a.to > b.to ? -1 : 0));
};
// 即将空出：手上最后一件做完的下一个工作日起，往后几天都没有安排。做完日子还说不准的不算
const freeSoon = (x: Look, id: Id) => {
  const { c, S } = x, n = limitsNow().freeSoonWorkdays, last = c.cal.add(c.cal.from(c.today), n - 1);
  return c.members(id)
    .flatMap(p => {
      const ends = tasksBy(c, p.id).filter(t => t.people.includes(p.id) && isOpen(t)).map(t => c.task[t.id].end);
      if (!p.max || !ends.length || !ends.every(Boolean)) return [];
      const on = c.cal.next(B.max(ends)!);
      const free = on <= last
        && c.pday(p.id, on).cap >= p.max
        && c.cal.range(on, c.cal.add(on, n - 1)).every(d => !c.pday(p.id, d).items.length);
      return free ? [{ personId: p.id, name: S.person(p.id), on }] : [];
    })
    .sort(B.by('on'));
};
// 几个人排多了：从今天看起的照平时的说法，指定了哪一段的只说那一段
const overLine = (x: Look, bad: readonly { id: Id; name: string; text: string }[], w?: Win) => (
  !w?.from ? x.S.busyText(bad.map(p => p.id))
    : bad.length === 1 ? `${bad[0].name}在 ${bad[0].text}`
    : `${x.S.join(bad.map(p => p.name), 3)}负载超限`
);
// 只有一部分投入在这个组的，写明是多少：负载图画的是这个人的总上限，看不出来
const partText = (x: Look, p: Person, id: Id, w?: Win) => {
  if (plain(p)) return '';
  const { S, c } = x, ds = days(x, w), l: { from: Day; to: Day; n: number }[] = [];
  for (const [from, to] of stretches(p, ds[0])) {
    const n = sharesOn(p, from).get(id) ?? 0, had = l.at(-1);
    if (had?.n === n) had.to = to;
    else l.push({ from, to, n });
  }
  return S.sp(l.filter(k => k.n !== p.max && k.from <= ds.at(-1)!).slice(0, 2)
    .map(k => `${k.to !== END ? S.range(k.from, k.to) : k.from > B.max(c.today, ds[0]) ? `${S.date(k.from)}起` : ''}在本组 ${k.n}%`).join('，'));
};
const groupCard = (x: Look, id: Id, w?: Win, on?: Id | null) => {
  const { s, c, S, me } = x,
    g = s.groups[id],
    un = tasksIn(c, id).filter(t => t.state === '等分配'),
    fix = tasksIn(c, id).filter(t => t.state === '等确认返修'),
    ov = overs(x, 'group', id, w),
    ppl = g.mode === '人数' ? [] : [
      ...c.members(id).map(p => ({ ...personCard(x, p.id, w, on), tag: partText(x, p, id, w) })),
      // 临时来支援的、快要加入的也排得了工作，写明从哪天到哪天
      ...c.pool(id).filter(p => !homesOn(p, c.today).includes(id)).flatMap(p => {
        const l = linksIn(p, id).filter(([, to]) => to >= c.today), a = l[0], z = l.at(-1)!;
        return a[0] > c.horizon ? [] : [{ ...personCard(x, p.id, w, on), tag: S.sp(z[1] === END ? `${S.date(a[0])}加入` : `${S.range(a[0], z[1])}支援，每天 ${sharesOn(p, a[0] > c.today ? a[0] : c.today).get(id) ?? 0}%`) }];
      })
    ],
    shared = c.tight().filter(o => o.groups.includes(id)),
    // 借进来的人手还没有姓名，不能点名，单独写出来
    due = Math.max(0, ...c.cal.range(c.today, c.horizon).map(d => c.due(id, d))),
    bad = ppl.filter(p => p.over),
    nobody = g.mode === '人数' ? !g.headcount : !ppl.some(p => p.max);
  const line = [
    // 升级带来的“开发（待确认）”这类组，说清从哪来、怎么收拾
    nobody && (/（待确认）$/.test(g.name) ? `1.2.0 中未写明负责组的任务放在此处${tasksIn(c, id).some(isOpen) ? '，请改派到实际的组' : ''}` : '暂无可用人力'),
    bad.length ? overLine(x, bad, w) : ov.length ? S.gOver(ov[0]) : '',
    ...([[['等接单'], '待接单'], [['待核实'], '投入待核实'], [['等定人', '过期'], toMan(S, id)]] as [Hand['code'][], string][]).map(([k, w]) => {
      const n = un.filter(t => k.includes(S.hand(t).code)).length;
      return n ? `${n} 项${w}` : '';
    }),
    fix.length ? `${fix.length} 项返修待确认` : '',
    shared.length ? '共用人员需要协调' : '',
    due ? `预计借入最多 ${B.num(due / 100)} 人，待落实` : ''
  ]
    .filter(Boolean)
    .join('，')
    || '人力充足';
  return {
    id,
    name: g.name,
    kind: g.kind,
    mode: g.mode,
    headcount: g.mode === '人数' ? headcountOn(g, x.c.today) : ppl.length,
    leadId: g.leadId,
    lead: S.leadNames(id) || '待分配',
    /** 有事今天找谁：组长都不在岗的写代办的人 */
    ask: S.join(assigners(x.s, id).map(S.person), 2),
    mine: isHead(x.s, id, me.id),
    line: S.sp(line),
    tone: (bad.length || ov.length ? 'bad' : shared.length || un.length || fix.length || nobody ? 'warn' : 'ok') as Tone,
    bars: bars(x, 'group', id, w, on),
    overs: ov,
    tight: shared.map(o => tightText(S, o, id)),
    people: ppl,
    freeSoon: g.mode === '人数' ? [] : freeSoon(x, id),
    unassigned: un.length,
    acts: [btn(c, me, 'group.edit', { groupId: id })]
  };
};
const viewTeams = ({ shiftId, ...w }: Win & { shiftId?: Id | null } = {}) => {
  const x = look(), gs = B.list(x.s.groups).map(g => groupCard(x, g.id, w, shiftId)), bad = gs.flatMap(g => g.people).filter(p => p.over);
  return {
    days: days(x, w),
    line: x.S.sp(
      [
        bad.length ? overLine(x, bad, w) : gs.find(g => g.overs.length)?.overs[0].text || '暂无负载超限人员',
        gs.some(g => g.unassigned) ? `${B.sum(gs, g => g.unassigned)} 项任务尚未分配人员` : ''
      ]
        .filter(Boolean)
        .join('，')
    ),
    groups: shiftId
      ? gs.map(g => Object.assign(g, { people: g.people.filter(p => p.on) })).filter(
        g => g.people.length || g.bars.some(d => d.items.some(i => i.on))
      )
      : gs,
    shiftId: shiftId || null,
    shift: shiftId ? x.S.shift(shiftId, 'date') : '',
    shifts: viewOptions('shifts'),
    mine: gs.find(g => g.mine)?.id || homesOn(x.me, x.c.today)[0] || null
  };
};
/** 组里有哪些人：正副组长在前，今天起分给这个组多少、其余在哪。人数组的成员也列，只是不算人力 */
const memberRows = ({ s, c, S, me }: Look, id: Id) => {
  const g = s.groups[id], heads = headsOf(s, id);
  return B.list(s.people).filter(p => p.active && !(p.leaveOn && p.leaveOn < c.today) && groupsFrom(p, c.today).includes(id)).map(p => {
    const [own, rest] = [true, false].map(k => joinText(S, p, c.today, j => (j.groupId === id) === k));
    return {
      id: p.id,
      name: p.name,
      roles: p.roles.join('、'),
      head: !heads.includes(p.id) ? '' : `${g.leadId === p.id ? '正组长' : '副组长'}${g.headTo?.[p.id] ? `（到 ${S.date(g.headTo[p.id])}）` : ''}`,
      ratio: own,
      rest,
      note: [p.joinOn && p.joinOn > c.today && `${S.date(p.joinOn)}到岗`, p.leaveOn && `最后在职日 ${S.date(p.leaveOn)}`].filter(Boolean).join('，'),
      acts: [btn(c, me, 'group.member', { groupId: id, personId: p.id }), btn(c, me, 'group.member', { groupId: id, personId: p.id, out: true })]
    };
  }).sort((a, b) => (r => r(a.id) - r(b.id))((i: Id) => (k => (k < 0 ? 99 : k))(heads.indexOf(i))));
};
/** 点过名、后来离开了借出的组的：哪几天要换人 */
const loanGone = (c: Calc, S: Say, l: Loan): string[] => B.uniq(namedFor(c.s, l.id).map(k => k.p.id)).flatMap(i => {
  const k = lacks(c.s.people[i], c.today).filter(x => x.t.loanId === l.id);
  return k.length ? [`${c.s.people[i].name}在${S.group(l.fromId)}的投入不足，${k.map(x => S.range(x.from, x.to)).join('、')}需要换人`] : [];
});
/** 一条借调，写给其中一个组看 */
const loanRow = ({ c, S, me }: Look, l: Loan, gid: Id) => {
  const k = loanSum(c, l), out = l.fromId === gid, now = l.steps?.at(-1) ?? l, risk = loanRisk(c, l), off = loanOff(c, S, l), gone = loanGone(c, S, l), ids = { loanId: l.id };
  return {
    id: l.id,
    out,
    name: S.sp(out ? `借给${S.group(l.groupId)}` : `从${S.group(l.fromId)}借入`),
    text: S.sp(`${B.num(now.count)} 人，每人每天 ${now.ratio}%，${S.range(l.from, l.to)}`),
    note: l.note ?? '',
    people: k.ids.map(i => ({ id: i, name: S.person(i) })),
    state: S.sp([
      k.open ? `待落实 ${B.num(k.open)} 人天` : '人员已落实',
      ...gone, ...off,
      k.missed ? `过期未兑现 ${B.num(k.missed)} 人天` : '',
      risk ? `其中每天 ${B.num(risk / 100)} 人可能无法兑现：${S.group(l.fromId)}已排满` : '',
      l.wish?.length && k.open ? `${S.group(l.groupId)}提名 ${l.wish.map(i => S.person(i)).join('、')}` : ''
    ].filter(Boolean).join('；')),
    tone: (k.missed || risk ? 'bad' : k.open || off.length ? 'warn' : 'ok') as Tone,
    acts: [
      ...k.open ? [btn(c, me, 'loan.name', ids), ...out ? [] : [btn(c, me, 'loan.wish', ids)]] : [], btn(c, me, 'loan.edit', ids), btn(c, me, 'loan.end', ids)
    ]
  };
};
/** 一次转交到哪一步了 */
const handState = ({ c, S }: Look, h: Handover): { text: string; tone: Tone } => {
  const s = c.s, n = (...l: HandItem['state'][]) => h.items.filter(i => l.includes(i.state) && !(pending(i) && handGone(s, h, i))).length, wait = n('待接收'), set = n('待生效'), off = h.items.length - wait - set - n('已生效', '已退回', '已撤回', '已取消');
  const over = wait > 0 && ((!!h.day && h.day <= c.today) || (!!h.replyBy && h.replyBy < c.today));
  return {
    text: S.sp([
      wait && `${wait} 项待接收${over ? '，已过约定日期' : ''}`, set && `${set} 项已确认、待生效`, n('已生效') && `${n('已生效')} 项已生效`, n('已退回') && `${n('已退回')} 项已退回`,
      n('已撤回', '已取消') && `${n('已撤回', '已取消')} 项已取消`, off && `${off} 项不再转交`
    ].filter(Boolean).join('；')),
    tone: over ? 'bad' : wait ? 'warn' : set ? 'idle' : n('已生效') ? 'ok' : 'idle'
  };
};
const handActs = ({ c, me }: Look, h: Handover) => {
  const ids = { handId: h.id };
  if (h.personId) return h.items.some(i => i.state === '待生效') ? [btn(c, me, 'hand.crew', { personId: h.personId, groupId: h.fromId }, { label: '调整交接' }), btn(c, me, 'hand.cancel', ids)] : [];
  return [
    ...handLive(c.s, h, '待接收').length ? [btn(c, me, 'hand.reply', ids)] : [],
    ...h.items.some(pending) ? [btn(c, me, 'hand.edit', ids), btn(c, me, 'hand.cancel', ids)] : []
  ];
};
const handWhen = (S: Say, h: Handover): string => S.sp(h.day ? `${S.date(h.day)}生效` : h.items.some(i => i.done) ? `${S.date(h.items.find(i => i.done)!.done!.on)}生效` : '接收当日生效');
/** 一张转交单，写给其中一个组看 */
const handRow = (x: Look, h: Handover, gid: Id) => {
  const { c, S } = x, out = h.fromId === gid, open = h.items.filter(i => !i.repair), left = B.sum(open.filter(i => pending(i) && !handGone(c.s, h, i)), i => c.leftNow(c.s.tasks[i.taskId]));
  return {
    id: h.id, out, on: h.on,
    name: S.sp(h.personId ? handName(S, h) : out ? `转交${S.group(h.toId)}` : `${S.group(h.fromId)}转来`),
    text: S.sp(`${h.items.length} 项工作${h.items.length > open.length ? `（含 ${h.items.length - open.length} 项后续返修）` : ''}，${handWhen(S, h)}${left ? `，当前剩余 ${B.num(left)} 人天` : ''}`),
    ...(k => ({ state: k.text, tone: k.tone }))(handState(x, h)),
    acts: handActs(x, h)
  };
};
/** 一张转交单的整页：先看影响哪几班，再看每一项 */
const viewHand = (id: Id) => {
  const x = look(), { s, c, S, me } = x, h = B.pick(s.hands ?? {}, id);
  if (!h) return null;
  const on = h.day && h.day > c.today ? h.day : c.today, live = h.items.filter(i => pending(i) && !handGone(s, h, i)), head = s.groups[h.toId].mode === '人数';
  const own = !!h.personId, rows = h.items.filter(i => s.tasks[i.taskId]).map(i => {
    const t = s.tasks[i.taskId], gone = pending(i) ? handGone(s, h, i) : '', need = c.needsOf(t).filter(w => w.ok === false), now = pending(i) && !gone;
    return {
      ...rowView(c, S, t, !!i.repair),
      step: gone ? '不再转交' as const : i.state,
      seat: own ? i.toId ? S.person(i.toId) : '待安排' : i.seat ? i.seat.people.length ? S.people(i.seat.people) : `${B.num(i.seat.count)} 人` : now && i.state === '待生效' && !i.repair && t.phase !== '配合测试' ? '待安排' : '',
      at: now && !i.repair ? c.leftNow(t, on) : i.done?.left ?? null,
      risk: now && need.length ? S.sp(S.late(need[0], t)) : '',
      // 确认以后工作量又涨了的，提醒接收组核对
      grew: !own && now && i.took && !i.repair && c.leftNow(t) > i.took.left ? S.sp(`较确认时增加 ${B.num(c.leftNow(t) - i.took.left)} 人天`) : '',
      why: S.sp(gone || i.why || (i.withId ? `随“${S.task(i.withId)}”转交` : '')),
      acts: !own && now && i.state === '待生效' && !i.repair ? [btn(c, me, 'hand.seat', { handId: id, taskId: t.id }, { label: i.seat ? '调整接手人员' : '安排接手人员' })] : []
    };
  });
  const by = new Map<Id, { n: number; late: number }>();
  for (const i of live) {
    const t = s.tasks[i.taskId], bad = new Set(c.needsOf(t).filter(w => w.ok === false).map(w => w.shiftId));
    for (const k of B.uniq(t.serves.map(q => dutyShift(s.targets[q])).filter((q): q is Id => !!q))) {
      const m = B.ensure(by, k, () => ({ n: 0, late: 0 }));
      m.n++;
      if (bad.has(k)) m.late++;
    }
  }
  const sum = (d: Day) => B.sum(live.filter(i => !i.repair), i => c.leftNow(s.tasks[i.taskId], d));
  return {
    id, own, name: handName(S, h), from: { id: h.fromId, name: S.group(h.fromId) }, to: { id: h.toId, name: S.group(h.toId) }, direct: !!h.direct, reason: h.reason, head,
    by: S.person(h.by), on: h.on, day: h.day, replyBy: h.replyBy ?? null, open: live.length > 0,
    ...(k => ({ state: k.text, tone: k.tone }))(handState(x, h)), when: handWhen(S, h),
    left: live.length ? S.sp(`当前剩余 ${B.num(sum(c.today))} 人天${on > c.today ? `，预计 ${S.date(on)}剩余 ${B.num(sum(on))} 人天` : ''}`) : '',
    shifts: [...by].sort(([a], [b]) => (c.shift[a].release < c.shift[b].release ? -1 : 1)).map(([k, m]) => ({ id: k, name: S.shift(k, 'date'), n: m.n, late: m.late })),
    room: live.length && !own ? handRoom(c, S, h.toId, on) : null,
    rows, acts: handActs(x, h)
  };
};
/** 一个人还没过去的临时支援，同一次登记的合成一条；属于借调的在借调里改 */
const tempRows = ({ c, S, me }: Look, p: Person, gid?: Id) => {
  const seen = new Set<Id>();
  return (p.temps || []).flatMap(t => {
    const key = t.setId || t.id, set = setOf(p, t.id), z = set.at(-1)!, outs = B.uniq(set.flatMap(k => k.outs.map(o => o.groupId)));
    if (seen.has(key) || z.to < c.today || (gid && t.groupId !== gid && !outs.includes(gid))) return [];
    seen.add(key);
    const ids = { personId: p.id, tempId: t.id }, from = set[0].from, at = B.max(from, c.today)!;
    return [{
      id: key, personId: p.id, person: p.name, groupId: t.groupId, loanId: t.loanId ?? null, from, to: z.to,
      name: S.sp(`支援${S.group(t.groupId)}`),
      text: S.sp(`${S.range(from, z.to)}，${t.aim ? `目标 ${t.aim}%` : `多投入 ${set.map(k => k.ratio).filter((n, i, l) => l.indexOf(n) === i).join('%、')}%`}${outs.length ? `，从${outs.map(S.group).join('、')}调出` : '，使用未分配的投入'}`),
      shares: S.sp(`${at > c.today ? '届时' : '目前'}${sharesText(S, p, at)}`),
      lack: S.sp([lackText(S, lacks(p, c.today).filter(k => set.some(x => x.id === k.t.id))), ...supportOff(c, p).filter(k => set.some(x => x.id === k.t.id)).map(k => offText(S, k)), aimOff(S, p, set, c.today)].filter(Boolean).join('；')),
      acts: t.loanId ? [] : [btn(c, me, 'temp.set', ids), btn(c, me, 'temp.end', ids)]
    }];
  });
};
const viewGroup = (id?: Id | null, w: Win = {}) => {
  const x = look(), { s, c, S, me } = x;
  if (!id || !s.groups[id]) return null;
  const ts = tasksIn(c, id).filter(isOpen),
    rank = (t: Task) => rankOf(c, t.demandId),
    un = ts.filter(t => t.state === '等分配').sort(B.by(rank)),
    f = (a: readonly Task[]) => a.map(t => task(x, t.id));
  return Object.assign(groupCard(x, id, w), {
    days: days(x, w),
    todo: {
      unassigned: f(un),
      fixes: f(ts.filter(t => t.state === '等确认返修')),
      overdue: f(ts.filter(t => c.task[t.id].overdue)),
      conflicts: ts.filter(t => c.linksOfTask(t.id).some(l => l.planBad || l.runBad)).map(t => viewShared(t.id))
    },
    tasks: f(ts.filter(t => t.state !== '等分配').sort(B.by(t => c.task[t.id].end || '9'))),
    others: B.list(s.others).filter(o => o.groupId === id && o.to >= c.today).map(o => ({
      id: o.id,
      name: o.name,
      text: S.sp(`${S.otherSize(o)}，${S.range(o.from, o.to)}`),
      acts: [btn(c, me, 'other.remove', { otherId: o.id })]
    })),
    ended: endedOf(x, s.groups[id].mode === '人数' ? [] : c.members(id).map(p => p.id), o => o.groupId === id),
    diffs: B.list(s.diffs)
      .filter(q => q.status === '等处理' && ['人员', '工作量'].includes(q.kind) && (q.taskIds || []).some(i => s.tasks[i]?.groupId === id))
      .map(q => diffCard(x, q)),
    members: memberRows(x, id),
    loans: B.list(s.loans ?? {}).filter(l => l.to >= c.today && (l.fromId === id || l.groupId === id)).sort(B.by('from')).map(l => loanRow(x, l, id)),
    temps: B.list(s.people).flatMap(p => (p.temps?.length ? tempRows(x, p, id) : [])).filter(t => !t.loanId),
    // 没结束的都列；结束了的留 30 天，方便回头看
    hands: handsOf(s).filter(h => [h.fromId, h.toId].includes(id) && (h.items.some(pending) || B.max(h.on, ...h.items.map(i => i.done?.on))! >= B.addDays(c.today, -30))).map(h => handRow(x, h, id)).reverse(),
    add: btn(c, me, 'group.member', { groupId: id }),
    /** 能把本组的工作转交给别的组 */
    canHand: ts.some(t => btn(c, me, 'hand.add', { taskIds: [t.id] }).ok),
    acts: [
      btn(c, me, 'task.assignMany', { groupId: id }),
      btn(c, me, 'leave.add', {}),
      btn(c, me, 'loan.add', { fromId: id }),
      btn(c, me, 'other.add', { groupId: id }),
      btn(c, me, 'group.edit', { groupId: id }),
      ...s.groups[id].mode === '人数' ? pastActs(c, me, { what: '人数', groupId: id }).slice(0, 1) : []
    ],
    // 调进来是另一个入口：表单一样，先填好的一头不同
    borrow: btn(c, me, 'loan.add', { groupId: id }),
    lend: btn(c, me, 'temp.set', {})
  });
};
/** 更正历史：办不了的不摆，不然每个组长都看到一排灰的 */
const pastActs = (c: Calc, me: Person | null, p: object) => (levelOf(me) < 4 ? [] : [btn(c, me, 'past.plan', p), btn(c, me, 'past.real', p)].filter(a => a.ok));
const viewPerson = (id: Id, w: Win = {}) => {
  const x = look(), { s, c, S, me } = x, p = s.people[id];
  if (!p) return null;
  const mine = tasksBy(c, id).filter(t => t.people.includes(id) && isOpen(t)).sort(B.by(t => c.task[t.id].start || '9')),
    by: Record<Id, Task[]> = {};
  for (const t of mine) {
    const sv = t.serves.map(i => dutyShift(s.targets[i])).filter(i => !!i) as Id[];
    for (const k of sv.length ? B.uniq(sv) : ['']) (by[k] ||= []).push(t);
  }
  const ov = overs(x, 'person', id, w).map(o => ({
    ...o,
    items: o.items.map(i => ({
      ...i,
      acts: o.to < c.today ? []
        : i.kind === '任务' ? [btn(c, me, 'task.swap', { taskId: i.id, fromId: id }), btn(c, me, 'task.ratio', { taskId: i.id })]
        : i.kind === '需求外工作' ? [btn(c, me, 'other.remove', { otherId: i.id })]
        : i.kind === '借调' ? []
        : [btn(c, me, 'full.set', { shiftId: i.id })]
    }))
  }));
  const others = B.list(s.others).filter(o => o.personId === id && o.to >= c.today).map(o => ({
    id: o.id,
    name: o.name,
    text: S.sp(`每天 ${o.ratio}%，${S.range(o.from, o.to)}`),
    acts: [btn(c, me, 'other.remove', { otherId: o.id })]
  })),
    card = personCard(x, id, w);
  // 要离开某个组，或者已经离开：活交给谁、还担着什么职责。离职的连本人的待办一起列
  const parts = partsOf(c, p), off = !p.active || !!p.leaveOn, duty = off ? dutiesOf(c, S, p) : parts.flatMap(k => dutiesOf(c, S, p, k.groupId));
  return Object.assign(card, {
    leaving: parts.length || (off && duty.length) ? {
      parts: parts.map(k => ({
        id: k.groupId, bad: loose(k).length > 0,
        text: S.sp(`${k.last < c.today ? `已不在${S.group(k.groupId)}` : `在${S.group(k.groupId)}的最后一天为 ${S.date(k.last)}`}，${partSay(S, k)}${(n => (n ? `，其中 ${n} 项尚未安排` : k.list.some(x => !x.fine) ? '，均已安排' : ''))(loose(k).length)}`),
        acts: [btn(c, me, 'hand.crew', { personId: id, groupId: k.groupId })]
      })),
      duties: duty.map(({ act: [type, payload], ...k }) => ({ ...k, note: S.sp(k.note), act: btn(c, me, type, payload) })),
      todo: off && p.active ? homeFor(c, id).map(i => ({ id: i.id, text: i.title, to: i.to })) : []
    } : null,
    groupId: p.groupId,
    groupIds: groupsFrom(p, c.today),
    group: S.homes(id) || '未分组',
    /** 在几个组、分阶段的，逐段写；一直在一个组的不写 */
    joins: p.joins ? joinText(S, p, c.today) : '',
    temps: tempRows(x, p),
    /** 还没结束、以前用请假记的借调：去向要人核对 */
    turns: p.leaves.filter(l => oldLoan(l, c.today)).map(l => ({
      id: l.id, text: S.sp(`${S.range(l.from, l.to)}请假（${l.why}）`), acts: [btn(c, me, 'leave.turn', { personId: id, leaveId: l.id })]
    })),
    level: levelOf(p),
    line: S.sp(
      ov.length
        ? (ov[0].leave ? ov[0].text : `${S.range(ov[0].from, ov[0].to)}安排了 ${ov[0].items.length} 项工作，共 ${ov[0].used}%`)
        : `${p.name}：${card.text}`
    ),
    overs: ov,
    shifts: Object.keys(by).sort(B.by(k => (k ? c.shift[k].release : '9'))).map(k => ({
      shiftId: k || null,
      name: k ? S.shift(k, 'date') : '不随火车或未排期',
      color: k ? s.trains[s.shifts[k].trainId].color : 0,
      tasks: by[k].map(t => task(x, t.id))
    })),
    tasks: mine.map(t => task(x, t.id)),
    others,
    ended: endedOf(x, [id], o => o.personId === id),
    acts: [
      btn(c, me, 'leave.add', { personId: id }),
      btn(c, me, 'temp.set', { personId: id }),
      btn(c, me, 'other.add', { personId: id }),
      btn(c, me, 'person.edit', { personId: id }),
      ...pastActs(c, me, { personIds: [id] })
    ]
  });
};
const viewCandidates = (taskId: Id, o?: Parameters<typeof candidates>[2]) => {
  const x = look(), t = x.s.tasks[taskId];
  return candidates(x.c, t, o || {}).map(
    k => Object.assign(k, { tone: (k.ok && k.clear >= (o?.ratio || t.ratio || 100) ? 'ok' : 'warn') as Tone, bars: bars(x, 'person', k.id, { days: 10 }) })
  );
};
const viewTests = () => {
  const x = look(),
    { s, c, S, me } = x,
    T = B.list(s.tasks).filter(t => t.phase === '测试' && isOpen(t)),
    f = (a: readonly Task[]) => a.map(t => task(x, t.id)),
    at = new Map<Id | null | undefined, Task[]>();   // 每一班有哪些测试：定的是这一班，或者按现在的进度会落到这一班
  for (const t of T)
    for (const i of new Set(
      t.serves.flatMap(i => {
        const g = s.targets[i];
        return [g.board ? g.board.shiftId : g.plan, c.live(g) ? c.target[i].forecast : null];
      })
    )) at.get(i)?.push(t) ?? at.set(i, [t]);
  const shifts = B.list(s.shifts)
    .filter(k => ahead(k) && s.trains[k.trainId].status !== '归档')
    .sort(B.by(k => c.shift[k.id].release))
    .map(k => {
      const ts = at.get(k.id) || [], canTest = (t: Task) => !t.after.some(i => s.tasks[i] && isOpen(s.tasks[i]));
      const back = ts.filter(t => t.state === '等修复'),
        ready = ts.filter(t => t.state === '等开始' && canTest(t)),
        doing = ts.filter(t => t.state === '进行中'),
        un = ts.filter(t => t.state === '等分配'),
        wait = ts.filter(t => t.state === '等开始' && !canTest(t)),
        carry = targetsAt(c, k.id).filter(t => c.live(t) && c.target[t.id].forecast !== k.id),
        fu = full(x, k.id);
      // 这一班测试上最该先办的一件：没定人 > 退回等修 > 全量测试缺人天、没定人 > 能测了还没开始
      const fixer = (t: Task) => t.after.map(i => s.tasks[i]).filter(q => q && q.phase === '返修' && isOpen(q))[0],
        b0 = back.slice().sort(B.by(t => (fixer(t)?.state === '等确认返修' ? 0 : 1)))[0],
        q0 = b0 && fixer(b0),
        sure = q0 && q0.state === '等确认返修',
        tk = (t: Task): Link => ({ kind: 'task', id: t.id });
      const now = un.filter(t => !S.noDate(t));   // 前面的还没估、日子算不出来的，先不催
      const next: { text: string; tone: Tone; act: Btn | null; to: Link } | null = now.length ? {
        text: now.length === 1 ? `${S.taskFull(now[0].id)}${toMan(S, now[0].groupId)}` : `${now.length} 项测试任务待分配`,
        tone: 'warn',
        act: now.length === 1
          ? btn(c, me, 'task.assign', { taskId: now[0].id })
          : btn(c, me, 'task.assignMany', { taskIds: now.map(t => t.id) }),
        to: tk(now[0])
      }
        : b0 ? {
          text: q0
            ? `${S.taskFull(b0.id)}已退回，${sure ? `待${S.owner(q0)}确认返修安排` : `由${S.owner(q0)}返修，预计 ${S.date(c.task[q0.id].end)}完成`}`
            : `${S.taskFull(b0.id)}已退回，待返修`,
          tone: sure || !q0 ? 'warn' : 'idle',
          act: q0 && sure ? btn(c, me, 'fix.confirm', { taskId: q0.id }) : null,
          to: tk(q0 || b0)
        }
        : fu.gap > 0.05 ? {
          text: `全量测试${S.fullLack(fu.short)}`,
          tone: fu.soon ? 'warn' : 'idle',
          act: fu.act,
          to: { kind: 'shift', id: k.id }
        }
        : fu.noPeople ? { text: '全量测试待分配人员', tone: fu.soon ? 'warn' : 'idle', act: fu.act, to: { kind: 'shift', id: k.id } }
        : fu.short > 0.05 ? {
          text: `全量测试${S.fullLack(fu.short)}`,
          tone: fu.soon ? 'warn' : 'idle',
          act: fu.act,
          to: { kind: 'shift', id: k.id }
        }
        : ready.length ? {
          text: ready.length === 1 ? `${S.taskFull(ready[0].id)}可开始` : `${ready.length} 项测试可开始`,
          tone: 'idle',
          act: null,
          to: tk(ready[0])
        }
        : null;
      return {
        shift: shift(x, k.id),
        full: fu,
        next: next && Object.assign(next, { text: S.sp(next.text) }),
        nextLine: next ? S.sp(next.text) : '',
        ready: f(ready),
        doing: f(doing),
        waiting: f(wait),
        unassigned: f(un),
        back: back.map(t => ({
          task: task(x, t.id),
          reason: t.reason,
          shared: !failed(s, t),
          fixers: t.after.map(i => s.tasks[i]).filter(q => q && q.phase === '返修' && isOpen(q)).map(
            q => ({ id: q.id, name: S.owner(q), stateText: S.taskState(q).word, end: c.guessy(q) ? null : c.task[q.id].end })
          )
        })),
        carry: carry.map(t => ({
          target: target(x, t.id),
          to: c.target[t.id].forecast ? S.shift(c.target[t.id].forecast) : '后续班次待安排',
          fixers: B.uniq(c.work(t.id).filter(isOpen).map(q => S.owner(q)))
        })),
        line: S.sp(
          [
            ready.length && `${ready.length} 项待测试`,
            doing.length && `${doing.length} 项测试中`,
            back.length && `${back.length} 项已退回`,
            wait.length && `${wait.length} 项等待前序任务`,
            un.length && `${un.length} 项尚未分配人员`,
            carry.length && `${carry.length} 个目标预计延期`
          ]
            .filter(Boolean)
            .join('，')
            || '暂无需求测试'
        )
      };
    })
    .filter(k => k.shift.count.total || k.full.need);
  const gs = B.list(s.groups).filter(g => g.kind === '测试'),
    clash = gs.flatMap(g => overs(x, 'group', g.id)),
    ppl = gs.flatMap(g => (g.mode === '名单' ? c.members(g.id) : [])).flatMap(p => overs(x, 'person', p.id)),
    n = (k: 'ready' | 'back') => B.sum(shifts, q => q[k].length),
    noOne = shifts.filter(k => k.full.need && (k.full.short > 0.05 || k.full.noPeople));
  return {
    line: S.sp(
      [n('ready') && `${n('ready')} 项待测试`, n('back') && `${n('back')} 项已退回`, clash.length && `${clash[0].text}`].filter(Boolean).join('，')
        || (
          !gs.length ? '尚未建立测试组' : gs.some(g => (g.mode === '人数' ? g.headcount : c.members(g.id).some(p => p.max))) ? '测试人力充足' : '测试组暂无可用人力'
        )
    ),
    shifts, clash,
    people: ppl,
    unassigned: f(T.filter(t => t.state === '等分配')),
    noPeople: noOne.map(k => ({ shiftId: k.shift.id, name: k.shift.dateName, short: k.full.short, text: k.full.line, act: k.full.act })),
    groups: gs.map(g => ({ id: g.id, name: g.name }))
  };
};

/* ---------- 分析 ---------- */
type First = Target & { firstPlan: NonNullable<Target['firstPlan']> };
/** 从提出到上线用了几天，最久的在前。mid：一半的目标在几天以内 */
const leadTimes = (x: Look, ts: readonly (Target & { released: NonNullable<Target['released']> })[]) => {
  const rows = ts.map(
    t => ({ targetId: t.id, name: x.S.target(t.id), days: Math.max(0, B.daysBetween(x.c.demandOf(t.id).on, t.released.on)) })
  ).sort((a, b) => b.days - a.days);
  return { mid: rows.length ? rows[Math.floor(rows.length / 2)].days : 0, rows };
};
/** 经常排多的人和组：最近几个工作日里，按当天冻结的数，排多的有几天。seen 是有记录的几天 */
const overOften = (x: Look) => {
  const { s, c, S } = x,
    { windowDays, minDays } = limitsNow().overload,
    past = cbNow().past || {},
    ds = c.cal.range(s.calendar.range.from, B.addDays(c.today, -1)).slice(-windowDays).filter(d => past[d]),
    n = { people: new Map<Id, number>(), groups: new Map<Id, number>() };
  for (const d of ds)
    for (const k of ['people', 'groups'] as const)
      for (const [id, { used, cap }] of Object.entries(past[d][k])) if (used > cap && s[k][id]) n[k].set(id, (n[k].get(id) || 0) + 1);
  const rows = [
    ...[...n.people].map(([personId, days]) => ({ personId, groupId: undefined, name: S.person(personId), days })),
    ...[...n.groups].map(([groupId, days]) => ({ personId: undefined, groupId, name: S.group(groupId), days }))
  ];
  return { window: windowDays, min: minDays, seen: ds.length, rows: rows.filter(r => r.days >= minDays).sort((a, b) => b.days - a.days) };
};
/** from、to 是首次计划的发布日 */
interface AnalysisAsk extends OfTrain { from?: Day; to?: Day; shiftKind?: string; demandId?: Id | null }
const viewAnalysis = ({ from, to, trainId, trainIds, shiftKind, demandId }: AnalysisAsk = {}) => {
  const x = look(),
    { s, c, S } = x,
    a = from || `${c.today.slice(0, 4)}-01-01`,
    z = to || c.today,
    okT = (i: Id) => only1({ trainId, trainIds }, i),
    inT = (t: Target) => okT(t.trainId) && (!demandId || c.demandOf(t.id).id === demandId),
    kindOk = (id: Id) => !shiftKind || s.shifts[id]?.kind === shiftKind;
  const kept = (t: First) => !!t.released && (t.released.shiftId === t.firstPlan.shiftId || t.released.on <= t.firstPlan.release),
    // 发布日过了才算到期；当天已经确认发布的，当天就算
    due = (t: First) => t.firstPlan.release < c.today || !!t.released,
    planned = (t: Target): t is First => !!t.firstPlan,
    inP = (t: Target): t is First => planned(t) && t.firstPlan.release >= a && t.firstPlan.release <= z && kindOk(t.firstPlan.shiftId);
  const all = B.list(s.targets).filter(inT).filter(inP),
    base = all.filter(t => !t.withdrawn && due(t)),
    hit = base.filter(kept),
    gone = all.filter(t => t.withdrawn),
    soon = all.filter(t => !t.withdrawn && !due(t));
  const cs = B.uniq(base.map(t => t.contentId))
    .map(i => ({ id: i, ts: c.targetsOf(i).filter(t => !t.withdrawn && inT(t)) }))
    .filter(k => k.ts.every(t => planned(t) && due(t) && t.firstPlan.release <= z)),
    full = cs.filter(k => k.ts.every(t => planned(t) && kept(t)));
  const out = (t: Target): t is Target & { released: NonNullable<Target['released']> } => !!t.released,
    sent = (k: Shift): k is Shift & { released: NonNullable<Shift['released']> } => !!k.released;
  const rate = (n: number, d: number) => ({ n, d, pct: d ? Math.round((n / d) * 100) : null, text: d ? `${n}/${d}` : '暂无数据' }),
    rel = B.list(s.targets).filter(out).filter(t => inT(t) && t.released.on >= a && t.released.on <= z && kindOk(t.released.shiftId)),
    cur = rel.filter(t => t.released.shiftId === t.plan),
    ex = rel.filter(t => t.expect),
    old = rel.filter(t => S.oldExpect(t.id)),
    exOk = ex.filter(t => t.released.on <= S.expect(t.id)!.date);
  const sh = B.list(s.shifts)
    .filter(sent)
    .filter(k => okT(k.trainId) && (!shiftKind || k.kind === shiftKind) && k.released.on >= a && k.released.on <= z),
    on = sh.filter(k => k.released.on <= (k.released.planned || c.shift[k.id].release));
  // 目标名里已有火车，同一列的只写班次号
  const lab = (t: Target, id: Id | null) => (!id ? '未排期' : s.shifts[id]?.trainId === t.trainId ? S.no(id) : S.shift(id));
  const moves = B.list(s.targets)
    .filter(inT)
    .flatMap(t => t.plans.map((p, i) => ({ p, was: t.plans[i - 1], t })).slice(1))
    .filter(m => m.p.on >= a && m.p.on <= z)
    .map(m => ({
      targetId: m.t.id,
      target: S.target(m.t.id),
      demandId: c.demandOf(m.t.id).id,
      demand: c.demandOf(m.t.id).name,
      on: m.p.on,
      by: S.person(m.p.by),
      reason: m.p.reason || '未填写',
      from: lab(m.t, m.was.shiftId),
      to: lab(m.t, m.p.shiftId),
      later: !!(m.was.release && m.p.release && m.p.release > m.was.release),
      text: S.sp(`${lab(m.t, m.was.shiftId)} → ${lab(m.t, m.p.shiftId)}`)
    }))
    .sort(B.by('on'))
    .reverse();
  const why: Record<string, typeof moves> = {}, slip: Record<Id, typeof moves> = {};
  for (const m of moves) (why[m.reason] ||= []).push(m);
  for (const m of moves.filter(m => m.later)) (slip[m.demandId] ||= []).push(m);
  const tr = rate(hit.length, base.length), cr = rate(full.length, cs.length), miss = base.filter(t => !kept(t));
  const undone = B.list(s.shifts)
    .filter(k =>
      okT(k.trainId)
      && (!shiftKind || k.kind === shiftKind)
      && ahead(k)
      && s.trains[k.trainId].status !== '归档'
      && c.shift[k.id].release < c.today
      && c.shift[k.id].release >= a
      && c.shift[k.id].release <= z
    )
    .sort(B.by(k => c.shift[k.id].release));
  // 不在今年的写明是哪一年
  const year = (m: string) => `${m.slice(0, 4)} 年 `,
    bare = (m: string) => `${+m.slice(5, 7)} 月`,
    month = (m: string) => `${m.slice(0, 4) === c.today.slice(0, 4) ? '' : year(m)}${bare(m)}`,
    span = a.slice(0, 7) === z.slice(0, 7) ? month(a) : `${year(a)}${bare(a)}～${a.slice(0, 4) === z.slice(0, 4) ? '' : year(z)}${bare(z)}`;
  return {
    from: a,
    to: z,
    line: S.sp(
      base.length
        ? `${span}计划交付 ${base.length} 个目标，按首次计划兑现 ${hit.length} 个（${tr.pct}%）${miss.length ? `，${miss.length} 个未按期` : ''}`
        : `${span}暂无到期的首次计划`
    ),
    target: Object.assign(tr, { label: '首次计划兑现（按交付目标）', note: '以首次排定的班次为准，之后调整计划不影响此项统计' }),
    content: Object.assign(cr, { label: '完整内容兑现', note: '交付内容在各列火车均按首次计划发布，才计为兑现' }),
    current: Object.assign(rate(cur.length, rel.length), { label: '按当前计划发布' }),
    shift: Object.assign(rate(on.length, sh.length), {
      label: '班次按时发布',
      // 分母只有已确认发布的，过期没确认的一起写明，不让 100% 单独摆着
      note: S.sp(
        (sh.length ? `已确认发布 ${sh.length} 班，其中按时 ${on.length} 班` : '所选时段暂无已确认发布的班次') + (undone.length ? `；另有 ${undone.length} 班过期未确认` : '')
      )
    }),
    expect: Object.assign(rate(exOk.length, ex.length), { label: '满足产品期望', note: old.length ? S.sp(`${old.length} 个迁移后期望待确认，未计入`) : '' }),
    lead: leadTimes(x, rel),
    often: overOften(x),
    rr: B.uniq(base.map(t => c.demandOf(t.id).rr).filter(Boolean)).length,
    withdrawn: gone.map(t => ({ id: t.id, name: S.target(t.id), reason: t.withdrawn!.reason })),
    goneText: gone.length ? S.sp(`另有 ${gone.length} 个目标已撤出，未计入统计`) : '',
    unconfirmed: undone.map(k => ({ id: k.id, name: S.shift(k.id), release: c.shift[k.id].release })),
    unconfirmedText: undone.length ? S.sp(`另有 ${undone.length} 个班次已过发布日，尚未确认发布：${S.join(undone.map(k => S.shift(k.id)), 3)}`) : '',
    pending: soon.length,
    rows: base.map(t => ({
      targetId: t.id,
      name: S.target(t.id),
      demandId: c.demandOf(t.id).id,
      demand: c.demandOf(t.id).name,
      first: S.sp(`${lab(t, t.firstPlan.shiftId)}（${S.date(t.firstPlan.release)}）`),
      actual: t.released ? S.sp(`${lab(t, t.released.shiftId)}（${S.date(t.released.on)}）`) : '未发布',
      kept: kept(t),
      tone: (kept(t) ? 'ok' : 'bad') as Tone,
      text: kept(t) ? '已兑现' : t.released ? S.sp(`比首次计划晚 ${B.daysBetween(t.firstPlan.release, t.released.on)} 天`) : '未兑现'
    })),
    byTrain: B.list(s.trains)
      .map(q => {
        const l = base.filter(t => t.trainId === q.id);
        return Object.assign(rate(l.filter(kept).length, l.length), { id: q.id, name: q.name, color: q.color });
      })
      .filter(q => q.d),
    shifts: sh.map(k => ({
      id: k.id,
      name: S.shift(k.id),
      kind: k.kind,
      planned: k.released.planned || c.shift[k.id].release,
      on: k.released.on,
      ok: k.released.on <= (k.released.planned || c.shift[k.id].release),
      n: inShift(c, k.id).length
    })),
    changes: moves,
    reasons: Object.keys(why).map(r => ({ reason: r, n: why[r].length })).sort((p, q) => q.n - p.n),
    repeat: Object.keys(slip).map(i => ({ demandId: i, name: s.demands[i].name, n: slip[i].length })).sort((p, q) => q.n - p.n),
    trains: viewOptions('trains', true).filter(t => okT(t.id)),
    kinds: ['常规', '补丁'],
    months: B.uniq(B.list(s.targets).filter(planned).map(t => t.firstPlan.release.slice(0, 7))).sort().map(m => ({
      id: m,
      name: month(m),
      from: `${m}-01`,
      to: B.ymd(+m.slice(0, 4), +m.slice(5), B.monthEnd(+m.slice(0, 4), +m.slice(5)))
    }))
  };
};

/* ---------- 设置、记录、通知、下拉、搜索 ---------- */
/** 准备清单，按现有的数据算；只有本人够级办的几项。首页和设置页用同一份 */
const setup = (x: Look) => ready(x.c, x.me, viewSource().line);
const viewSettings = () => {
  const x = look(), { s, c, S, me } = x, act = (t: string, p?: object) => btn(c, me, t, p);
  const waitN = B.list(s.applies).filter(a => a.status === '待批').length;
  const { line, checklist, later } = setup(x);
  return {
    line: S.sp([line, waitN && `${waitN} 个申请待审批`].filter(Boolean).join('，') || '各项配置已就绪'),
    checklist, later,
    people: B.list(s.people).map(p => ({
      id: p.id,
      name: p.name,
      roles: p.roles,
      rolesText: p.roles.join('、') || '未分配角色',
      level: levelOf(p),
      groupId: p.groupId,
      groupIds: groupsFrom(p, c.today),
      joins: p.joins ? joinText(S, p, c.today) : '',
      scope: p.scope === undefined ? '' : p.scope === '全部' ? '全部组' : p.scope.map(S.group).join('、') || '无',
      group: S.homes(p.id) || (l => (l === '待入组' ? `${l}：${S.join(groupsFrom(p, c.today).map(S.group), 2)}` : l === '在组' || l === '待分组' ? '未分组' : l))(standing(p, c.today)),
      max: p.max,
      /** 任哪几个组的正副组长 */
      duty: ledBy(s, p.id).map(g => S.sp(`${g.name}${g.leadId === p.id ? '组长' : '副组长'}`)).join('、'),
      /** 往后最近一次组织变动 */
      next: ([[p.joinOn, '到岗'], [p.leaveOn, '最后在职日'], ...(p.joins ?? []).flatMap(j => [[j.from, `进入${S.group(j.groupId)}`], [j.to, `在${S.group(j.groupId)}的最后一天`]])] as [Day | null | undefined, string][])
        .filter(([d]) => d && d >= c.today).sort(B.by(([d]) => d!)).slice(0, 1).map(([d, w]) => ({ on: d!, text: S.sp(`${S.date(d!)}${w}`) }))[0] ?? null,
      /** 参与的任务里，没人接着做的 */
      orphan: tasksBy(c, p.id).filter(t => isOpen(t) && c.stalled(t)).length,
      maxText: p.max ? `每天 ${p.max}%` : '不安排工作',
      active: p.active,
      leaves: p.leaves.map(l => ({
        id: l.id,
        from: l.from,
        to: l.to,
        why: l.why,
        text: S.sp(`${S.range(l.from, l.to)}${l.why}`),
        act: act('leave.remove', { personId: p.id, leaveId: l.id })
      })),
      acts: [act('person.edit', { personId: p.id }), act('leave.add', { personId: p.id })]
    })),
    groups: B.list(s.groups).map(g => ({
      id: g.id,
      name: g.name,
      kind: g.kind,
      mode: g.mode,
      lead: g.leadId && headsOf(s, g.id).includes(g.leadId) ? S.person(g.leadId) : '',
      deputies: headsOf(s, g.id).filter(i => i !== g.leadId).map(S.person),
      n: g.mode === '人数' ? headcountOn(g, c.today) : c.members(g.id).length,
      text: S.sp(g.mode === '人数' ? `按人数安排，${headcountOn(g, c.today)} 人` : `按名单安排，${c.members(g.id).length} 人`),
      acts: [act('group.edit', { groupId: g.id }), act('group.member', { groupId: g.id }), act('group.remove', { groupId: g.id })]
    })),
    levels: levelRows(c),
    applies: B.list(s.applies).map(a => ({
      id: a.id,
      name: a.name,
      roles: a.roles,
      on: a.submittedAt.slice(0, 10),
      status: a.status,
      reason: a.reason || '',
      text: S.sp(`${S.date(a.submittedAt.slice(0, 10))}申请，角色：${a.roles.join('、')}`),
      acts: a.status === '待批' ? [act('apply.approve', { applyId: a.id }), act('apply.reject', { applyId: a.id })] : []
    })),
    calendar: {
      holidays: s.calendar.holidays.map(h => ({ from: h.from, to: h.to, name: h.name, text: S.range(h.from, h.to) })),
      workWeekends: (s.calendar.workWeekends || []).map(d => ({ date: d, text: S.dateW(d) })),
      edits: Object.keys(s.calendar.edits).sort().map(d => ({
        date: d,
        work: s.calendar.edits[d].work,
        name: s.calendar.edits[d].name,
        text: S.sp(`${S.dateW(d)}${s.calendar.edits[d].work ? '工作日' : '非工作日'}`)
      })),
      isWork: c.cal.isWork,
      name: c.cal.name,
      act: act('calendar.set', {})
    },
    source: viewSource(),
    comps: B.list(s.components).map(k => ({
      id: k.id,
      name: k.name,
      project: k.project || '',
      by: k.by,
      srcId: k.srcId || null,
      devGroups: k.devGroups.map(i => ({ id: i, name: S.group(i) })),
      testGroups: k.testGroups.map(i => ({ id: i, name: S.group(i) })),
      trains: B.list(s.trains).filter(t => t.status !== '归档' && t.components.includes(k.id)).map(
        t => ({ id: t.id, name: t.name, color: t.color })
      ),
      versions: B.list(s.versions).filter(v => v.componentId === k.id && !v.off).length,
      off: B.list(s.versions).filter(v => v.componentId === k.id && v.off).length,
      acts: [act('comp.edit', { componentId: k.id }), act('comp.link', { componentId: k.id })]
    })),
    acts: {
      comp: act('comp.add', {}),
      person: act('person.add', {}),
      group: act('group.edit', {}),
      source: act('source.toggle', {}),
      file: act('import.version', { file: true })
    }
  };
};
/** 变更记录里的对象在哪张表 */
const TABLES = {
  task: 'tasks',
  target: 'targets',
  demand: 'demands',
  shift: 'shifts',
  train: 'trains',
  person: 'people',
  group: 'groups'
} as const;
const isKind = (k: string): k is keyof typeof TABLES => Object.hasOwn(TABLES, k);
const logRows = (x: Look, f: (l: LogLine) => boolean) => logsNow().filter(f).slice().reverse().map(l => {
  const to: Link | null = isKind(l.kind) && x.s[TABLES[l.kind]][l.objId] ? { kind: l.kind, id: l.objId }
    : l.demandId ? dl(l.demandId)
    : null;
  return {
    id: l.id,
    on: l.on,
    when: x.S.date(l.on),
    byId: l.by,
    by: l.by ? x.S.person(l.by) : '系统',
    text: l.text,
    reason: l.reason || '',
    from: l.from,
    kind: l.kind,
    demandId: l.demandId,
    demand: l.demandId && x.s.demands[l.demandId] ? x.s.demands[l.demandId].name : '',
    to
  };
});
const viewLogs = ({ demandId, kind, personId, text, limit }: {
  demandId?: Id | null;
  kind?: string;
  personId?: Id | null;
  text?: string;
  limit?: number
} = {}) => {
  const x = look(),
    r = logRows(x, l =>
      (!demandId || l.demandId === demandId)
      && (!kind || l.kind === kind)
      && (!personId || l.by === personId)
      && (!text || l.text.includes(text))
    );
  return { total: r.length, rows: r.slice(0, limit || 100) };
};
// 我最近改的几处：改了什么、什么时候、去哪看
const viewChanges = (n: number = 10) => {
  const x = look();
  return logRows(x, l => l.by === x.me.id).slice(0, n).map(l => ({
    id: l.id,
    on: l.on,
    when: l.on === x.c.today ? '今日' : l.when,
    title: l.text,
    text: [l.demand, l.reason && `原因：${l.reason}`].filter(Boolean).join('，'),
    to: l.to
  }));
};
// 通知说的事办完了（他工作台上没有这一条了），自动算看过
const viewNotices = (pid?: Id | null) => {
  const x = look(pid),
    now = new Set(homeFor(x.c, x.me.id).map(i => `${i.code}|${i.id}`)),
    slow = (n: Notice) => {
      const t = B.pick(x.s.tasks, n.late);
      return !!t && isOpen(t) && x.c.needsOf(t).some(w => w.ok === false);
    },
    done = (n: Notice) => (!!n.todo && !now.has(n.todo)) || (!!n.late && !slow(n)),
    a = (cbNow().notices || []).filter(n => n.to === x.me.id).slice().reverse();
  return {
    unread: a.filter(n => !n.read && !done(n)).length,
    rows: a.map(n => ({
      id: n.id,
      done: done(n),
      title: n.text,
      text: (n.lines || []).filter(t => t !== n.text).join('；'),
      lines: n.lines || [n.text],
      when: n.on === x.c.today ? '今日' : x.S.date(n.on),
      on: n.on,
      by: n.by ? x.S.person(n.by) : '',
      read: n.read || done(n),
      to: n.link || null
    }))
  };
};
/** 下拉里能选的 */
const PICKS = {
  /** all：连归档的 */
  trains: ({ s }: Look, all?: boolean) => B.list(s.trains).filter(t => all || t.status !== '归档').map(
    t => ({ id: t.id, name: t.name, color: t.color, status: t.status })
  ),
  shifts: ({ s, c, S }: Look, trainId?: Id) => (
    trainId
      ? shiftOpts(c, trainId)
      : B.list(s.shifts).filter(k => ahead(k) && s.trains[k.trainId].status !== '归档').sort(B.by(k => c.shift[k.id].release)).map(
        k => ({ id: k.id, name: S.shift(k.id, 'date'), trainId: k.trainId, kind: k.kind })
      )
  ),
  groups: ({ s }: Look, kind?: Group['kind']) => B.list(s.groups).filter(g => !kind || g.kind === kind).map(
    g => ({ id: g.id, name: g.name, kind: g.kind, mode: g.mode })
  ),
  people: ({ s, S }: Look, groupId?: Id) => B.list(s.people).filter(p => p.active && (!groupId || linkedOn(p, groupId, s.today))).map(
    p => ({ id: p.id, name: p.name, groupId: groupsOn(p, s.today)[0] || null, group: S.homes(p.id) })
  ),
  components: ({ s }: Look) => B.list(s.components).map(k => ({ id: k.id, name: k.name, project: k.project })),
  versions: ({ s, S }: Look, componentId?: Id) => B.list(s.versions).filter(v => !componentId || v.componentId === componentId).map(
    v => ({ id: v.id, name: S.version(v.id) })
  ),
  phases: () => ['设计', '开发', '测试', '配合测试'].map(p => ({ id: p, name: p })),
  conds: () => CONDS.map(p => ({ id: p, name: p })),
  targets: ({ s, c, S }: Look, demandId?: Id) => (demandId ? c.targetsOfDemand(demandId) : B.list(s.targets)).filter(t => !t.withdrawn).map(
    t => ({ id: t.id, name: S.target(t.id), live: c.live(t), text: S.step(t.id).word })
  ),
  tasks: ({ s, S }: Look, demandId?: Id) => B.list(s.tasks).filter(t => t.state !== '已取消' && (!demandId || t.demandId === demandId)).map(
    t => ({ id: t.id, name: demandId ? S.task(t.id) : S.taskFull(t.id), phase: t.phase, text: S.taskState(t).word })
  ),
  contents: ({ c }: Look, demandId?: Id) => c.contentsOf(demandId!).map(k => ({ id: k.id, name: k.name })),
  demands: ({ s }: Look) => s.order.filter(i => !s.demands[i].end).map(i => ({ id: i, name: s.demands[i].name, rr: s.demands[i].rr })),
  upstream: ({ c }: Look) => upstreamOpts(c)
};
type Picks = typeof PICKS;
function viewOptions(kind: 'shifts', trainId: Id): ReturnType<typeof shiftOpts>;
function viewOptions(kind: 'shifts'): { id: Id; name: string; trainId: Id; kind: Shift['kind'] }[];
function viewOptions<K extends Exclude<keyof Picks, 'shifts'>>(kind: K, arg?: Parameters<Picks[K]>[1]): ReturnType<Picks[K]>;
function viewOptions(kind: keyof Picks, arg?: unknown): unknown {
  return (PICKS[kind] as (x: Look, arg?: unknown) => unknown)(look(), arg);
}
/** 搜到的一条 */
interface Hit { kind: string; id: Id; name: string; sub: string; to: Link | null }
const viewFind = (text?: string): Hit[] => {
  // 归档的火车，没发的班次不会再发，搜不到
  const t = (text || '').trim().toLowerCase();
  if (!t) return [];
  const x = look(),
    { s, S } = x,
    out: Hit[] = [],
    hit = (...v: (string | null | undefined)[]) => v.some(k => k && k.toLowerCase().includes(t)),
    // 按编号找：整个写对的才算。1.2.0 过来的编号（SW-0010）原样在用，写了开头几位也算
    byId = (id: Id) => id.toLowerCase() === t || (t.length > 2 && /^[a-z]+-\d/i.test(id) && id.toLowerCase().startsWith(t)),
    add = (kind: string, id: Id, name: string, sub: string, to: Link | null) => out.push({ kind, id, name, sub: S.sp(sub), to }),
    off = (k: Shift) => s.trains[k.trainId].status === '归档' && !k.released;
  for (const i of s.order) {
    const d = s.demands[i];
    if (hit(d.name, d.rr) || byId(i))
      add('需求', i, d.name, `${/^[a-z]+-\d/i.test(i) ? `${i}，` : ''}${d.rr || '未关联 RR'}，${S.progress(i)}`, dl(i));
  }
  for (const k of B.list(s.tasks))
    if (byId(k.id)) add('任务', k.id, S.task(k.id), `${k.id}，${S.taskState(k).word}`, { kind: 'task', id: k.id });
  for (const k of B.list(s.groups)) if (byId(k.id)) add('组', k.id, k.name, k.id, { kind: 'group', id: k.id });
  for (const k of B.list(s.contents))
    if (hit(k.name) && !out.some(o => o.id === k.demandId)) add('交付内容', k.id, k.name, s.demands[k.demandId].name, dl(k.demandId));
  for (const r of B.list(s.srs))
    if (hit(r.no, r.name))
      add('SR', r.no, `${r.no} ${r.name}`, r.demandId ? s.demands[r.demandId].name : '未归属需求', r.demandId ? { kind: 'sr', id: r.no } : null);
  for (const a of B.list(s.ars))
    if (hit(a.no, a.name)) {
      const r = B.pick(s.srs, a.srNo);
      add('AR', a.no, `${a.no} ${a.name}`, r && r.demandId ? s.demands[r.demandId].name : '', { kind: 'ar', id: a.no });
    }
  for (const k of B.list(s.components))
    if (hit(k.name, k.project))
      add(
        '部件', k.id, k.name,
        `${k.project || '项目未填写'}，`
          + `${(l => (l.length ? `用于${l.join('、')}` : '暂未用于任何火车'))(B.list(s.trains).filter(t => t.status !== '归档' && t.components.includes(k.id)).map(t => t.name))}`,
        { page: 'settings', params: { tab: 'comps', q: k.name } }
      );
  for (const v of B.list(s.versions))
    if (hit(v.no) || (hit(S.version(v.id)) && !hit(s.components[v.componentId].name))) {
      const all = ver.shifts(s, v.id), l = all.filter(k => !off(k));
      add(
        '部件版本', v.id,
        S.version(v.id),
        l.length ? l.map(k => S.shift(k.id)).join('、') : all.length ? '对应的火车已归档，不再发版' : '未关联班次',
        l.length ? { kind: 'shift', id: (l.find(ahead) || l[l.length - 1]).id } : null
      );
    }
  for (const p of B.list(s.people))
    if (byId(p.id) || (p.active && hit(p.name)))
      add('人', p.id, p.name, `${S.homes(p.id) || p.roles.join('、')}，${busy(x, p.id).text}`, { kind: 'person', id: p.id });
  for (const k of B.list(s.shifts))
    if (!off(k) && (hit(S.shift(k.id), S.shift(k.id, 'short')) || byId(k.id)))
      add('班次', k.id, S.shift(k.id), shift(x, k.id).datesText, { kind: 'shift', id: k.id });
  // 编号整个写对的摆最前
  const at = (o: Hit) => (o.id.toLowerCase() === t ? 0 : 1);
  return out.sort((a, b) => at(a) - at(b));
};
/* ---------- 默认只看自己的：管的、本组的、跟自己有关的。只管显示，不改权限，也不改人的占用 ---------- */
const viewMyTrains = () => {
  const { s, c, me } = look(),
    all = B.list(s.trains).filter(t => t.status !== '归档'),
    has = (r: Role) => me.roles.includes(r),
    open = B.list(s.tasks).filter(isOpen),
    of = (ts: readonly Task[]) => ts.flatMap(t => t.serves).map(i => s.targets[i]).filter(g => g && !g.withdrawn).map(g => g.trainId),
    ids = new Set<Id>(),
    add = (l: readonly Id[]) => l.forEach(i => all.some(t => t.id === i) && ids.add(i));
  const run = all.filter(t => runs(s, me, t.id)).map(t => t.id),
    lead = ledBy(s, me.id).map(g => g.id),
    team = of(open.filter(t => t.groupId && lead.includes(t.groupId)));
  add(run);
  add(team);
  add(of(open.filter(t => t.people.includes(me.id) || t.ownerId === me.id)));
  add(B.list(s.demands).filter(d => d.by === me.id).flatMap(d => c.targetsOfDemand(d.id)).filter(t => !t.withdrawn).map(t => t.trainId));
  if (has('SE') || has('SE 组长'))
    add(
      B.list(s.targets)
        .filter(t => c.live(t) && (!c.split(t.id) || c.work(t.id).some(k => k.by === me.id && isOpen(k))))
        .map(t => t.trainId)
    );
  const wide = has('测试经理') || has('管理员') || !ids.size, l = all.filter(t => wide || ids.has(t.id));
  return {
    ids: l.map(t => t.id),
    all: wide,
    label: wide ? '全部火车' : sp(`${run.length ? '我管理的' : lead.length ? '本组相关' : '与我相关'} ${l.length} 列火车`),
    trains: all.map(t => ({
      id: t.id,
      name: t.name,
      color: t.color,
      mine: wide || ids.has(t.id),
      managersText: mgrs(s, [t.id]).map(i => s.people[i].name).join('、')
    }))
  };
};
// 目标、工作、需求各几个，都去重；还在等谁。几列合起来也用它，共用的工作只算一条
const numsOf = (x: Look, tids: readonly Id[]) => {
  const ts = B.uniq(tids).map(i => x.s.targets[i]).filter(t => t && !t.withdrawn),
    on = new Set(ts.map(t => t.id)),
    work = tasksForAny(x.c, on).filter(t => t.state !== '已取消' && t.phase !== '配合测试'),
    n = (...code: Hand['code'][]) => work.filter(t => code.includes(handOf(x.c, t))).length;
  return {
    targets: ts.length,
    works: work.length,
    demands: B.uniq(ts.map(t => x.c.demandOf(t.id).id)).length,
    unsplit: n('等分工', '退回'),
    wait: n('等接单'),
    coord: coordForAny(x.c, on).length,
    unstaffed: n('等定人', '过期')
  };
};
const viewNums = ({ trainIds }: OfTrain = {}) => {
  const x = look();
  return numsOf(x, B.list(x.s.targets).filter(t => x.c.live(t) && only1({ trainIds }, t.trainId)).map(t => t.id));
};
// 一个目标涉及哪几个组，各自答了没有
const groupsAt = (x: Look, ts: readonly Task[], tid?: Id) => B.uniq(
  ts.flatMap(t => (t.groupId && ['开发', '测试', '返修'].includes(t.phase) ? [t.groupId] : []))
).map(g => {
  const l = ts.filter(t => t.groupId === g && ['开发', '测试', '返修'].includes(t.phase)),
    h = l.map(t => x.S.hand(t, tid)),
    open = l.filter(isOpen),
    pick = (code: Hand['code']) => h.find(k => k.code === code),
    w0 = pick('等接单') || pick('退回') || pick('过期') || h.find(k => k.late),
    slow = w0
      ? null
      : open.flatMap(t => x.c.needsOf(t)).filter(k => k.ok === false && (!tid || k.targetId === tid)).sort((a, b) => b.late - a.late)[0],
    w = w0 || (slow ? null : pick('待核实') || pick('等定人')),
    own = (str: string) => (
      !tid || !str
        ? str
        : open.reduce(
          (m, t) => x.c.needsOf(t)
            .filter(k => k.targetId === tid && k.late)
            .reduce(
              (n, k) => n.replace(x.S.late(k, t), x.S.sp(`${x.S.point(t)}晚 ${k.late} 天`)).replace(
                x.S.late(k),
                x.S.sp(`${x.S.point(t)}晚 ${k.late} 天`)
              ),
              m
            ),
          str
        )
    ),
    ends = open.map(t => x.c.endOf(t)),
    on = open.length && ends.every(Boolean) ? B.max(ends) : null;
  return {
    groupId: g,
    name: x.S.group(g),
    lead: x.S.join(headsOf(x.s, g).map(x.S.person), 2) || '组长',
    word: w ? w.brief || w.word : open.length ? (on ? `预计 ${x.S.date(on)}完成` : '进行中') : '已完成',
    sub: own(
      w ? (w.brief ? '' : w.sub)
        : slow ? x.S.late(slow, open.find(t => x.c.needsOf(t).some(k => k.late === slow.late && k.targetId === slow.targetId)))
        : ''
    ),
    tone: (w ? w.tone : slow ? 'bad' : open.length ? 'ok' : 'done') as Tone,
    mark: (w ? w.mark : slow ? 'bad' : '') as Hand['mark'] | '',
    readyOn: on,
    replied: !h.some(k => ['等接单', '退回', '待核实'].includes(k.code)),
    taskIds: l.map(t => t.id)
  };
});
const groupsLine = (x: Look, l: readonly { replied: boolean }[], ts: readonly Task[]) => x.S.sp(
  [
    !l.length ? ''
      : l.every(g => g.replied) ? `已派发的 ${l.length} 个组${l.length > 1 ? '均' : ''}已回复`
      : `已回复 ${l.filter(g => g.replied).length}/${l.length} 个组`,
    x.S.unsplit([...ts])
  ]
    .filter(Boolean)
    .join('，')
);

/* ---------- 分工：一条需求分给了哪几个组 ---------- */
const viewSplit = (id: Id) => {
  const x = look(), { s, c, S, me } = x, d = s.demands[id];
  if (!d) return null;
  const ts = testOrder(s, tasksOf(c, id).filter(t => t.state !== '已取消' && ['设计', '开发', '测试', '配合测试', '返修'].includes(t.phase))),
    gs = groupsAt(x, ts),
    wait = gs.filter(g => !g.replied && g.mark !== 'back'),
    back = ts.filter(t => S.hand(t).code === '退回'),
    no = ts.filter(t => S.hand(t).code === '等分工').length,
    tg = c.targetsOfDemand(id).filter(t => c.live(t)),
    bare = tg.filter(t => !c.split(t.id) && !t.merged),
    bad = coord(c).filter(withTask).filter(q => q.t.demandId === id && ['日子', '排不开', '做晚了', '过期'].includes(q.kind)),
    // 登记的原有工作没有派发、接单这回事，单独说
    had = ts.filter(t => S.hand(t).code === '待核实').map(t => t.id),
    sent = gs.filter(g => !g.taskIds.every(i => had.includes(i))),
    got = sent.filter(g => g.replied).length;
  const rowOf = (t: Task) => Object.assign({}, task(x, t.id), {
    locked: work.started(t),
    lockText: work.started(t) ? '已开工' : '',
    verNote: work.verNote(c, S, t.versionId, t.serves)
  }),
    late = (q: Coord & { t: Task }) => S.sp(
      q.kind === '过期'
        ? `${S.group(q.t.groupId)}回复的就绪日已过`
        : `${S.group(q.t.groupId)}${S.point(q.t)}`
          + `${B.uniq(q.miss.map(w => w.late)).length > 1 ? '最多晚' : '晚'} ${Math.max(...q.miss.map(w => w.late))} 天`
          + `（${S.join(q.miss.map(S.wantAt), 1)}）`
    );
  // 谁还没回、几条、哪天发的
  const mute = B.uniq(ts.filter(t => S.hand(t).code === '等接单').map(t => t.groupId!))
    .map(g => {
      const l = ts.filter(t => t.groupId === g && S.hand(t).code === '等接单'), on = B.min(l.map(t => t.sentOn || t.on))!;
      return { groupId: g, name: S.group(g), taskIds: l.map(t => t.id), n: l.length, on, text: S.sp(`${S.group(g)} ${l.length} 项任务`) };
    })
    .sort(B.by('on')),
    days = B.uniq(mute.map(g => g.on)),
    when = (on: Day) => `${S.date(on)}派发`;
  const waitText = !mute.length
    ? ''
    : S.sp(
      mute.length > 2 ? `${mute.length} 个组共 ${B.sum(mute, g => g.n)} 项任务待回复，${days.length > 1 ? '最早于 ' : ''}${when(days[0])}`
        : days.length > 1 ? `${mute.map(g => `${g.text}待回复，${when(g.on)}`).join('；')}`
        : `${mute.map(g => g.text).join('、')}待回复，${when(days[0])}`
    );
  return {
    demandId: id,
    name: d.name,
    waits: mute,
    waitText,
    rrText: d.rr || (d.kind === '需求' ? '未关联 RR' : d.kind),
    replied: [got, sent.length],
    unsplit: S.unsplit(ts),
    tone: (bad.length ? 'bad' : back.length || no || bare.length ? 'warn' : wait.length ? 'idle' : gs.length ? 'ok' : 'idle') as Tone,
    line: S.sp(
      !gs.length && !no
        ? (bare.length && S.bare(...bare.map(t => t.id))) || '待分工'
        : [
          sent.length && (
            got === sent.length ? `已派发的 ${sent.length} 个组${sent.length > 1 ? '均' : ''}已接单`
              : !got && wait.length ? `已派发给 ${sent.length} 个组，待回复`
              : `已派发的 ${sent.length} 个组中 ${got} 个已接单`
          ),
          had.length && `${had.length} 项已登记的工作待核实投入`,
          bad.length && S.join(bad.map(late), 1),
          S.unsplit(ts),
          bare.length && `${S.join(bare.map(t => S.target(t.id)), 2)}${S.bare(...bare.map(t => t.id))}`
        ]
          .filter(Boolean)
          .join('，')
    ),
    contents: c.contentsOf(id).map(k => ({
      id: k.id,
      name: k.name,
      targets: c.targetsOf(k.id).filter(t => c.live(t)).map(t => {
        const w = c.wantShift(t.id);
        return {
          id: t.id,
          trainId: t.trainId,
          name: S.train(t.trainId),
          color: s.trains[t.trainId].color,
          needText: w.shiftId ? S.sp(`${S.no(w.shiftId)}${S.basis(w)}，${S.date(c.shift[w.shiftId].seal)}封版`)
            : w.gone ? S.goneText(t.id)
            : '班次待定'
        };
      }),
      rows: ts.filter(t => t.serves.some(i => s.targets[i]?.contentId === k.id)).map(rowOf),
      bare: bare.filter(t => t.contentId === k.id).map(t => ({ id: t.id, name: S.target(t.id) }))
    })),
    loose: ts.filter(t => !t.serves.length).map(rowOf),
    groups: gs.map(g => Object.assign({}, g, { text: S.sp(`${g.name}：${g.word}${g.sub ? `，${g.sub}` : ''}`) })),
    acts: [btn(c, me, 'work.split', { demandId: id })]
  };
};
const viewSplitAdd = (o: Parameters<typeof splitAdd>[1]) => splitAdd(look().c, o);

/* ---------- 组长的单子 ---------- */
/** 组长的单子分三堆：待接单、待定人、已定好 */
type Pile = 'wait' | 'staff' | 'set';
const viewReplies = ({ groupId, trainIds }: { groupId?: Id | null; trainIds?: readonly Id[] | null } = {}) => {
  const x = look(), { s, c, S, me } = x, gid = groupId || ledBy(s, me.id)[0]?.id || homesOn(me, c.today)[0];
  if (!gid || !s.groups[gid]) return null;
  const all = tasksIn(c, gid).filter(t => isOpen(t) && t.phase !== '配合测试' && S.hand(t).code !== '退回'),
    at = (t: Task): (Id | null)[] => {
      const l = B.uniq(t.serves.map(i => s.targets[i]).filter(g => g && !g.withdrawn && !g.released).map(g => g.trainId));
      return l.length && c.needsOf(t).some(w => w.shiftId) ? l : [null];
    },
    in1 = (t: Task) => !trainIds || at(t).some(i => !i || trainIds.includes(i));
  // 请过还没回的、过期的、晚了的在前，再按哪天要
  const key = (t: Task): Pile => B.pick<Pile>({ 等接单: 'wait', 待核实: 'staff', 等定人: 'staff', 过期: 'staff' }, S.hand(t).code) || 'set',
    ord = (t: Task) => (askOf(c, t) ? '0' : S.hand(t).code === '过期' ? '1' : S.hand(t).late ? '2' : '3') + (B.min(wantsOf(c, t).map(w => w.by)) || '9'),
    rows = all.filter(in1).sort(B.by(ord));
  // 等回复的，照现在的人手一条接一条试算；试的是整组的单子，筛火车不影响
  const asks = all.filter(t => key(t) === 'wait').sort(B.by(ord)),
    auto = new Map(
      trial(c, asks.map(t => t.id)).map(q => {
        const t = s.tasks[q.id];
        return [
          q.id,
          q.end
            ? Object.assign(
              { readyOn: q.end, help: helpOf(c, q), why: whyOf(S, c, q) },
              (k => ({ ok: k.ok, unsure: k.unsure, tone: k.tone, text: k.text, needs: k.needs.map(w => wantRow(S, w, t)) }))(
                saySaid(S, c, t, q.end)
              )
            )
            : null
        ];
      })
    );
  const pile = (k: Pile, name: string) => {
    const l = rows.filter(t => key(t) === k);
    return { key: k, name, n: l.length, rows: l.map(t => ({ ...task(x, t.id), ...(k === 'wait' ? { auto: auto.get(t.id) } : {}) })) };
  };
  const piles = [pile('wait', '待接单'), pile('staff', `已接单，${toMan(S, gid)}`), pile('set', '进行中')],
    w = piles[0].rows,
    ready = w.filter(t => t.auto && t.auto.ok !== false).map(t => t.id),
    late = w.filter(t => t.auto && t.auto.ok === false),
    cnt = B.uniq(all.flatMap(at));
  return {
    groupId: gid,
    group: S.group(gid),
    mine: isHead(s, gid, me.id),
    ready,
    line: S.sp(
      !w.length
        ? (piles[1].n ? `${piles[1].n} 项任务已接单，${toMan(S, gid)}` : '任务均已安排')
        : `${w.length} 项任务待接单${ready.length ? `，其中 ${ready.length} 项可直接接单` : ''}`
          + `${late.length ? `；${S.task(late[0].id)}预计${S.join((late[0].auto?.needs || []).filter(n => n.late).map(w => S.late(w, s.tasks[late[0].id])), 1)}` : ''}`
    ),
    tone: (late.length ? 'bad' : w.length ? 'warn' : 'ok') as Tone,
    trains: cnt.map(
      i => ({ id: i, name: i ? S.train(i) : '班次待定', color: i ? s.trains[i].color : 0, n: all.filter(t => at(t).includes(i)).length })
    ),
    piles,
    acts: [btn(c, me, 'work.reply', ready.length ? { taskIds: ready } : { groupId: gid })]
  };
};

/* ---------- 需要我协调的 ---------- */
/** 换到哪一班。只有编号的，班次等他自己选 */
interface Shifted { targetId: Id; shiftId?: Id; shift?: string; release?: Day; had?: boolean; /** 比产品期望晚几天 */ far?: number }
// 三种办法都在这里试算：请这个组提前（加上谁）、这边晚点要、换一班
const viewCoord = ({ trainIds, mine = true }: { trainIds?: readonly Id[] | null; mine?: boolean } = {}) => {
  const x = look(),
    { s, c, S, me } = x,
    ok = (i: Id) => (!trainIds || trainIds.includes(i)) && (!mine || runs(s, me, i));
  const rows = coord(c).filter(q => q.trainIds.some(ok)).map(q => coordRow(x, q, ok));
  const waiting = unanswered(c, ok)
    .map(q => Object.assign({}, q, { groups: q.groups.filter(g => !g.old) }))
    .filter(q => q.groups.length)
    .map(q => {
      const ids = q.groups.flatMap(g => g.taskIds);
      return Object.assign(q, {
        taskIds: ids,
        text: S.sp(S.waitFor(q.groups.map(g => g.name))),
        note: S.sp(
          `${S.date(B.min(q.groups.map(g => g.on)))}派发${q.groups.length > 1 ? `给${S.join(q.groups.map(g => g.name))}` : ''}，共 ${ids.length} 项任务`
        ),
        act: btn(c, me, 'work.ask', { taskIds: ids })
      });
    });
  // 标题和下面的清单同一个数；seal 是手上带着内容、最早封版的那一班
  const nd = rows.filter(r => r.miss.length).length,
    s0 = B.list(s.shifts)
      .filter(
        k => ahead(k) && s.trains[k.trainId].status !== '归档' && ok(k.trainId) && c.shift[k.id].seal >= c.today && wantIn(x, k.id).length
      )
      .sort(B.by(k => c.shift[k.id].seal))[0],
    seal = s0
      ? {
        shiftId: s0.id,
        name: S.shift(s0.id, 'short'),
        on: c.shift[s0.id].seal,
        text: S.sp(`${S.shift(s0.id)}将于 ${S.date(c.shift[s0.id].seal)}封版`)
      }
      : null;
  return {
    n: rows.length,
    nDate: nd,
    seal,
    line: S.sp(
      [
        rows.length
          ? `${rows.length} 项待协调${!nd || rows.length === 1 ? '' : nd === rows.length ? '，均为就绪日延期' : `，其中 ${nd} 项为就绪日延期`}`
          : '暂无待协调事项',
        waiting.length ? `${waiting.length} 条需求待各组回复` : ''
      ]
        .filter(Boolean)
        .join('，')
    ),
    rows, waiting
  };
};
/** 一件要协调的事，带上能办的几条；ok 是要看的那几列火车 */
export const coordRow = (x: Look, q: Coord, ok: (trainId: Id) => boolean) => {
  const { s, c, S, me } = x, w1 = (w: Want, t: Task | null) => Object.assign(wantRow(S, w, t || undefined), { readyOn: w.end });
  // on：接了单的、早就在做的；own1：负责组的组长就是我，不请自己提前
  const t = q.t,
    own = q.miss.filter(w => ok(s.targets[w.targetId!].trainId)),
    by = B.min(own.map(w => w.by)),
    g = q.groupIds ? S.join(q.groupIds.map(S.group), 2) : t && S.group(t.groupId),
    leadName = q.leads || t && (S.leadNames(t.groupId) || S.leadAway(t.groupId)),
    last = t && (t.asks.findLast(askedFor(s, t, me)) || t.asks.at(-1)),
    on = t && (t.reply !== null || t.state !== '等分配'),
    h = t && by && on ? helper(c, t, by) : null,
    own1 = !!t && (q.groupIds || [t.groupId]).every(g => isHead(s, g, me.id));
  const askAct = t && btn(c, me, 'work.ask', q.taskIds ? { taskIds: q.taskIds } : { taskId: t.id }),
    ask = askAct && !own1
      ? {
        act: askAct,
        text: S.sp(
          q.kind === '没回复' ? `提醒${leadName}回复`
            : q.kind === '过期' ? `请${leadName}重新确认就绪日`
            : h ? `${h.text}，${S.keepPlan(t, h.end!)}`
            : by && by < c.today ? `请${leadName}回复最早${S.can(t)}的日期`
            : `请${leadName}确认能否${by ? `在 ${S.date(by)}前` : '提前'}就绪`
        )
      }
      : null;
  const wait = t && ['等分配', '等开始'].includes(t.state),
    sAct = on && (
      h ? helpAct(c, me, t, h, '调整人员')
        : wait ? btn(c, me, 'task.assign', { taskId: t.id }, { label: S.man(t.groupId) === '定人' ? '调整人员' : '调整人数' })
        : t.state === '进行中' ? btn(c, me, 'task.ratio', { taskId: t.id }, { label: '调整投入' })
        : null
    ),
    staff = sAct && sAct.ok ? { act: sAct, text: h ? h.text : '直接调整本任务的人员安排' } : null;
  const w0 = own.find(w => w.shiftId && t && q.end && c.leadFor(w.targetId!, w.shiftId, t, q.end) !== null),
    at0 = w0?.shiftId,
    n0 = w0 && at0 && t && q.end ? c.leadFor(w0.targetId!, at0, t, q.end) : null,
    later = w0 && at0 && t && q.end && n0 !== null
      ? {
        act: btn(c, me, 'version.map', { shiftId: at0, componentId: t.componentId, lead: n0 }, { label: `调整${S.dueName(t)}` }),
        text: S.leadSay(
          c.lead(at0, t.componentId),
          n0, q.end,
          B.uniq(own.filter(w => w.shiftId).map(w => s.shifts[w.shiftId!].trainId)).length > 1 ? S.train(s.shifts[at0].trainId) : ''
        ),
        was: c.lead(at0, t.componentId),
        now: n0,
        trainId: s.shifts[at0].trainId,
        shiftId: at0,
        note: w0.unsure ? `${s.tasks[w0.unsure].phase}工作量待估，截止日可能提前` : ''
      }
      : null;
  const ids = own.length ? own.map(w => w.targetId!) : q.kind === '期望' ? q.targetIds : [],
    to = ids.flatMap((i): Shifted[] => {
      const g = s.targets[i],
        e = S.expect(i),
        at = g.plan || c.wantShift(i).shiftId,
        // 赶不上的那几班，换过去也是延期，不用逐个试
        l = q.kind === '期望'
          ? []
          : shiftOpts(c, g.trainId).filter(k => k.kind === '常规' && (!at || k.release > c.shift[at].release) && c.okIn(g, k.id, false)),
        k = l.find(k => tryShift(c, i, k.id).fits) || l[0];
      return q.kind === '期望' ? [{ targetId: i }]
        : k ? [
          {
            targetId: i,
            shiftId: k.id,
            shift: S.shift(k.id, 'short'),
            release: k.release,
            had: !!g.plan,
            far: e ? B.daysBetween(e.date, k.release) : 0
          }
        ]
        : [];
    });
  const lack = to.map(k => S.ready(k.targetId).lack).find(Boolean),
    plan = to.length
      ? {
        act: btn(c, me, 'plan.set', {
          items: to.map(k => (k.shiftId ? { targetId: k.targetId, shiftId: k.shiftId } : { targetId: k.targetId }))
        }),
        text: S.sp(
          q.kind === '期望'
            ? '调整计划，或与产品确认接受当前班次'
            : `${to[0].had ? '调整至' : '安排至'}${S.join(to.map(k => S.shift(k.shiftId)), 2)}（${S.date(to[0].release)}发布）`
              + `${(to[0].far || 0) > 0 ? `，晚于产品期望 ${to[0].far} 天` : ''}`
              + `${q.fine.length ? `；${S.keepFine(t!, q.fine)}` : ''}${lack ? `。${lack}，日期可能更晚` : ''}`
        ),
        to
      }
      : null;
  // 别的列的经理请过的写在说明里，不挡本人再请
  const today = last && (askedFor(s, t!, me)(last) || !askAct?.ok) && c.today < c.cal.next(last.on),
    said = t && t.reply && t.reply.how === '接' && t.reply.reason ? S.replyText(t.reply, t) : '',
    askText = last && S.sp(
      `${S.date(last.on)}已${S.askWord(last, g || '')}${!last.nudge && !last.redo && last.wantBy ? `至 ${S.date(last.wantBy)}` : ''}`
    );
  return {
    id: q.id,
    kind: q.kind,
    tone: q.tone,
    title: q.title,
    facts: S.sp(q.why),
    why: S.sp(`${q.why}${last && !today ? `。${askText}，${q.ask ? '待回复' : S.replyText(t?.reply, t)}` : ''}`),
    said,
    taskId: q.taskId,
    taskIds: q.taskIds || (q.taskId ? [q.taskId] : []),
    targetIds: q.targetIds,
    groupId: t ? t.groupId : null,
    group: g || '',
    leadText: leadName || '',
    readyOn: q.end,
    miss: own.map(w => w1(w, t)),
    fine: q.fine.map(w => w1(w, t)),
    tail: q.also.join('；'),
    way: h && h.way,
    asked: today
      ? {
        on: last.on,
        wantBy: last.nudge ? null : last.wantBy,
        text: `${askText}${q.ask ? '，待回复' : ''}`,
        answer: q.ask ? '' : S.replyText(t?.reply, t)
      }
      : null,
    ask, staff, later, plan
  };
};

/** 部件版本页：登记过的每一个版本，核实到哪一步，用在哪几列几班，能怎么处理。from 是从哪一班点进来的 */
const viewParts = () => {
  const { s, c, S, me } = look(), shifts = new Map<Id, Shift[]>(), tasks = new Map<Id, number>(), docs = new Map<Id, number>(), on = linked().on, can = on && !source.barred('ver.check');
  const more = (m: Map<Id, number>, id: Id | null | undefined) => { if (id) m.set(id, (m.get(id) ?? 0) + 1); };
  for (const k of B.list(s.shifts)) for (const m of k.maps) if (m.versionId) B.ensure(shifts, m.versionId, () => []).push(k);
  for (const t of B.list(s.tasks)) if (t.state !== '已取消') more(tasks, t.versionId);
  for (const r of [...B.list(s.srs), ...B.list(s.ars)]) more(docs, r.versionId);
  const rows = B.list(s.versions).map(v => {
    const ks = (shifts.get(v.id) ?? []).sort(B.by(k => c.shift[k.id].release)), k = s.components[v.componentId], cited = docs.get(v.id) ?? 0,
      say = source.verSay(s, S, v, !!cited), b = (type: string, p: object = {}, o?: Partial<Btn>) => btn(c, me, type, { versionId: v.id, ...p }, o), trains = B.uniq(ks.map(q => q.trainId)), ahead = ks.filter(q => !q.released),
      first = ahead.find(q => !notMine(s, me, q.trainId)) ?? ahead[0];
    return {
      id: v.id, name: v.no, no: v.no, componentId: v.componentId, component: k.name, project: k.project, say,
      by: v.by === '平台' ? '来自 DevOps' : v.by === '文件' ? '来自文件' : '手动登记',
      draft: !!v.draft, into: !!v.into,
      off: v.off && !v.into ? S.sp(`${S.date(v.off.on)}移出备选`) : '',
      open: can && say.open,
      shifts: ks.map(q => ({ id: q.id, name: S.shift(q.id), short: S.shift(q.id, 'short'), date: S.date(c.shift[q.id].release), was: q.released?.nos?.[v.componentId] ?? '', released: !!q.released })),
      trains: trains.length, tasks: tasks.get(v.id) ?? 0, docs: cited,
      use: ks.length ? S.sp(`${trains.length} 列火车 · ${ks.length} 个班次`) : tasks.get(v.id) || cited ? S.sp([tasks.get(v.id) && `${tasks.get(v.id)} 项任务`, cited && `${cited} 条单据`].filter(Boolean).join('、')) : '未使用',
      /** 改过名、并过来的，按时间列出来 */
      was: [
        ...(v.was ?? []).map(w => S.sp(`${S.date(w.on)}，${S.person(w.by)}：${w.no === v.no ? '解除 DevOps 关联' : `原名 ${w.no}`}${w.reason ? `，原因：${w.reason}` : ''}`)),
        ...B.list(s.versions).filter(o => o.into === v.id).map(o => S.sp(`${o.off ? `${S.date(o.off.on)}，` : ''}${o.no} 合并到此版本`))
      ],
      acts: v.into ? [] : [
        ...(say.ask ? [b(v.miss?.why === '重复' ? 'ver.merge' : 'ver.match', {}, { primary: true })] : []),
        ...(v.draft && first ? [btn(c, me, 'ver.settle', { shiftId: first.id, componentId: v.componentId }, { label: '确定版本号', primary: true })] : []),
        ...(!v.draft ? [btn(c, me, 'import.version', { versionIds: [v.id], now: true }, { label: '查需求' })] : [])
      ].filter(a => a.ok),
      more: v.into ? [] : [
        ...(v.draft ? [] : [b('ver.fix'), b('ver.merge'), ...(v.srcId || v.seen ? [b('ver.unlink')] : [])]), b('ver.off', v.off ? { back: true } : {}), b('ver.remove')
      ].filter(a => a.ok)
    };
  }).sort((a, b) => a.component.localeCompare(b.component, 'zh') || (a.componentId === b.componentId ? B.verDesc(a.no, b.no) : a.componentId < b.componentId ? -1 : 1));
  return {
    rows, linked: on, can, why: on ? source.barred('ver.check') : '',
    comps: B.list(s.components).map(k => ({ id: k.id, name: k.name, project: k.project, n: rows.filter(r => r.componentId === k.id && !r.into).length })).sort(B.by(k => k.name)),
    add: btn(c, me, 'ver.add', {})
  };
};

export { actual, full, setup };

/** 各页要显示的内容。一页取一两次，返回什么就显示什么；页面和服务端都从这里引 */
export const q = {
  shift: viewShift,
  timeline: viewTimeline,
  trains: viewTrains,
  train: viewTrain,
  migration: viewMigration,
  task: viewTask,
  mine: viewMine,
  tasks: viewTasks,
  wishes: viewWishes,
  demands: viewDemands,
  matrix: viewMatrix,
  plan: viewPlan,
  room: viewRoom,
  versionTodo: viewVersionTodo,
  parts: viewParts,
  shared: viewShared,
  demand: viewDemand,
  lookup: viewLookup,
  orphans: viewOrphans,
  sourceVersions: viewSourceVersions,
  source: viewSource,
  diffs: viewDiffs,
  teams: viewTeams,
  group: viewGroup,
  hand: viewHand,
  person: viewPerson,
  candidates: viewCandidates,
  tests: viewTests,
  analysis: viewAnalysis,
  settings: viewSettings,
  logs: viewLogs,
  changes: viewChanges,
  notices: viewNotices,
  options: viewOptions,
  find: viewFind,
  myTrains: viewMyTrains,
  nums: viewNums,
  split: viewSplit,
  splitAdd: viewSplitAdd,
  replies: viewReplies,
  coord: viewCoord,
  home, boss, bossPlan
};
// 登记处那一份给不引本文件的用
Object.assign(Q, q);
