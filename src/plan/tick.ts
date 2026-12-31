
// 每天到点的事：封版前一天、封版日、转全量测试、发布日，任务到期、该开始。state.today 已经是新的一天，一天调一次。
import * as B from './base.ts';
import { within } from './ctx.ts';
import { calcFresh, isOpen } from './calc.ts';
import { sayer, sp } from './say.ts';
import { byRole, headsTold, mgrs } from './act.ts';
import { handMgrs, handName, handTold, relayLine } from './act-hand.ts';
import { handGone, handsOf, pending, settleHands } from './hand.ts';
import { toBoard } from './act-version.ts';
import type { Id, Link, LogLine, Notice, State, Target } from './types.ts';

/** 发一条。out 是网页上翻一天时列出来的那几句 */
const say = (s: State, told: Notice[], ids: Id | null | Id[], raw: string, link: Link, out: string[], todo: string | null = null) => {
  const text = sp(raw);
  for (const to of B.uniq([ids].flat()))
    if (to && s.people[to]) told.push({ id: `M${++s.seq}`, to, on: s.today, by: null, text, lines: [text], link, todo, read: false });
  out.push(text);
};
const day = (s: State, told: Notice[], out: string[]) => {
  const c = calcFresh(s),
    S = sayer(c),
    tm = byRole(s, '测试经理'),
    t = s.today,
    /** 没合入的分两拨：开发做完的、没做完的 */
    cut = (l: Target[]) => [true, false]
      .map((done): [string, Target[]] => [done ? '合入待确认' : '开发未完成', l.filter(q => S.devDone(q.id) === done)])
      .filter(k => k[1].length);
  // 不发车的班次没有封版、上车、发布可办
  for (const k of B.list(s.shifts).filter(k => !k.released && !k.off && s.trains[k.trainId].status !== '归档')) {
    const x = c.shift[k.id],
      dm = mgrs(s, [k.trainId]),
      link: Link = { kind: 'shift', id: k.id },
      on: Target[] = toBoard(c, k.id),
      no = on.filter(q => !c.codeIn(q));
    if (t === c.cal.add(x.seal, -1) && no.length) {
      const near = B.addDays(t, 1) === x.seal ? '明日' : `下个工作日（${S.date(x.seal)}）`,
        which = (l: Target[]) => S.join(l.map(q => S.target(q.id)), 3).replace(/等 \d+ 个$/, '等');
      say(
        s, told, dm,
        `${S.shift(k.id)}${near}封版，${cut(no).map(([w, l]) => `${l.length} 个交付目标${w}：${which(l)}`).join('；')}`,
        link, out,
        `seal|seal:${k.id}`
      );
      for (const q of no)
        say(
          s, told,
          c.work(q.id).flatMap(w => (isOpen(w) && w.phase !== '测试' && w.ownerId) || []),
          `${S.shift(k.id)}${near}封版，${S.mergeWord(q.id)}：${S.target(q.id)}`,
          link,
          []
        );
    }
    if (t === x.seal) {
      const lack = cut(no).map(([w, l]) => (l.length === on.length ? `均${w}` : `${l.length} 个${w}`)).join('，'),
        tail = !no.length ? '' : on.length === 1 ? `，${S.mergeWord(no[0].id)}` : no.length < on.length ? `，其中 ${lack}` : `，${lack}`;
      say(
        s, told, dm,
        `${S.shift(k.id)}今日封版，${on.length ? `${on.length} 个交付目标待确认上车${tail}` : '暂无交付计划'}`,
        link, out,
        on.length ? `board|board:${k.id}` : null
      );
    }
    if (x.testFrom && t === x.testFrom) say(s, told, tm, `${S.shift(k.id)}今日开始全量测试，计划 ${S.date(x.testTo)}结束`, link, out);
    if (t === x.release) say(s, told, dm, `${S.shift(k.id)}计划今日发布，发布后请确认`, link, out, `release|rel:${k.id}`);
    if (t === c.cal.add(x.release, 1)) say(s, told, dm, `${S.shift(k.id)}已过计划发布日，发布待确认。请确认发布或调整发布日期`, link, out, `release|rel:${k.id}`);
  }
  if (!c.cal.isWork(t)) return;
  for (const k of B.list(s.tasks).filter(isOpen)) {
    const i = c.task[k.id], link: Link = { kind: 'task', id: k.id };
    if (i.overdue && !k.nudged) {
      k.nudged = t;
      say(s, told, k.ownerId, `任务已到期：${S.taskFull(k.id)}。${S.endNow(k)}`, link, out, `overdue|task:${k.id}`);
    }
    if (k.state === '等开始' && i.start === t && k.ownerId && k.called !== (k.startOn || t) && !k.after.some(a => isOpen(s.tasks[a]))) {
      k.called = k.startOn || t;
      say(s, told, k.ownerId, `今日应开始：${S.taskFull(k.id)}`, link, out, `start|task:${k.id}`);
    }
  }
};

/** 约好日子的转交：到日子的换过去，告诉两边。对方一直没答复的仍归原组，到日子那天提醒两边和管火车的人 */
const hands = (was: State, s: State, told: Notice[], out: string[], logs: LogLine[]) => {
  if (!handsOf(s).some(h => h.items.some(pending))) return;
  const due = new Map(handsOf(was).map(h => [h.id, new Set(h.items.filter(i => i.state === '待生效').map(i => i.taskId))]));
  settleHands(s, s.today);
  const c = calcFresh(s), S = sayer(c), t = s.today;
  for (const h of handsOf(s)) {
    const link: Link = { kind: 'hand', id: h.id }, mine = h.items.filter(i => due.get(h.id)!.has(i.taskId)), on = mine.filter(i => i.state === '已生效'), pair = handName(S, h);
    if (on.length) {
      for (const k of handTold(S, h, on, was.tasks)) say(s, told, k.ids, k.text, link, []);
      out.push(sp(`${pair}${h.personId ? `：${on.length} 项` : `的 ${on.length} 项工作`}已生效`));
    }
    for (const i of on)
      logs.push({
        id: '', on: t, by: null, type: h.personId ? 'hand.crew' : 'hand.add', kind: 'task', objId: i.taskId, demandId: s.tasks[i.taskId].demandId, reason: h.reason, from: '看板',
        text: sp(h.personId ? `按约定 ${S.date(i.done!.on)}起，${relayLine(S, h, i)}` : `按约定 ${S.date(i.done!.on)}起，${i.repair ? '后续返修' : ''}由${pair}负责${i.done!.left ? `，剩余 ${B.num(i.done!.left)} 人天` : ''}`)
      });
    // 任务自己先有了结果的，不用再等
    const gone = h.items.filter(i => pending(i) && handGone(s, h, i));
    for (const i of gone) Object.assign(i, { state: '不再转交', why: handGone(s, h, i) });
    const off = [...mine.filter(i => i.state === '不再转交'), ...gone.filter(i => !mine.includes(i))];
    if (off.length && !h.personId)
      say(s, told, [...headsTold(s, h.fromId), ...headsTold(s, h.toId)], `${pair}：${off.length} 项不再转交，${S.join(off.map(i => `${S.task(i.taskId)}（${i.why}）`), 2)}`, link, []);
    // 到期日那天服务可能停着，之后头一次跑的时候补上；同一个日子只提醒一次
    const wait = h.items.filter(i => i.state === '待接收').length, due1 = h.day && h.day <= t ? h.day : h.replyBy && h.replyBy < t ? h.replyBy : null;
    if (!wait || !due1 || h.nudged === due1) continue;
    h.nudged = due1;
    if (due1 === h.day)
      say(s, told, [...headsTold(s, h.fromId), ...headsTold(s, h.toId), ...handMgrs(s, h)], `${pair}：约定 ${S.date(h.day)}生效，仍有 ${wait} 项未答复，暂由${S.group(h.fromId)}继续负责`, link, out, `hand|hand:${h.id}`);
    else
      say(s, told, headsTold(s, h.toId), `${pair}：${wait} 项工作已过答复日期，请尽快答复`, link, out, `hand|hand:${h.id}`);
  }
};

export const tick = (state: State): { state: State; notices: Notice[]; events: string[]; logs: LogLine[] } => {
  const s = B.clone(state), told: Notice[] = [], events: string[] = [], logs: LogLine[] = [];
  within({ state: s, me: null }, () => {
    hands(state, s, told, events, logs);
    day(s, told, events);
  });
  return { state: s, notices: told, events, logs };
};
