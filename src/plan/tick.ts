
// 每天到点的事：封版前一天、封版日、转全量测试、发布日，任务到期、该开始。state.today 已经是新的一天，一天调一次。
import * as B from './base.ts';
import { within } from './ctx.ts';
import { calcFresh, isOpen } from './calc.ts';
import { sayer, sp } from './say.ts';
import { byRole, mgrs } from './act.ts';
import { toBoard } from './act-version.ts';
import type { Id, Link, Notice, State, Target } from './types.ts';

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

export const tick = (state: State): { state: State; notices: Notice[]; events: string[] } => {
  const s = B.clone(state), told: Notice[] = [], events: string[] = [];
  within({ state: s, me: null }, () => day(s, told, events));
  return { state: s, notices: told, events };
};
