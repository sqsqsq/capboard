// 执行：开始、更新剩余、完成（提测）、测试通过、退回、确认返修。只在看板内记录，不往 DevOps 写。
import * as B from './base.ts';
import { day, fill, flag, id, list, map, must, num, obj, text, word } from './fields.ts';
import { def } from './registry.ts';
import { isOpen } from './calc.ts';
import { sayer } from './say.ts';
import { now } from './ctx.ts';
import { V, act, assigners, byRole, headsTold, mayRun, mgrs } from './act.ts';
import { away, headsOf, linkedOn, onJob, sharesOn } from './crew.ts';
import { candidates, fitRatio, slipWhy } from './act-team.ts';
import { fixGroup, handFor } from './hand.ts';
import type { Args } from './registry.ts';
import type { Calc, Day, Id, Link, Person, Run, Say, Seg, State, Task } from './types.ts';

/** 都是对一条任务办的 */
const ONE = { taskId: must(id('tasks')) };
type One = Args<typeof ONE>;
const T = (x: { s: State }, p: One): Task => x.s.tasks[p.taskId];
const leadOf = (s: State, t: Task): Id | null => headsOf(s, t.groupId)[0] || null;
/** 谁更新进度：定了人的是他，没定的是组长 */
const boss = (s: State, t: Task): Id | null => t.ownerId || leadOf(s, t);
/** 要通知谁：定了人的是他，没定的是在岗的正副组长 */
const bosses = (s: State, t: Task): Id[] => (t.ownerId ? [t.ownerId] : headsTold(s, t.groupId));
// 负责人自己办 2 级；参与人不是负责人，办不了，写清由谁办
const OWN = {
  need: 3,
  own: (c: Calc, p: One, me: Person | null) => (me && boss(c.s, T(c, p)) === me.id ? { level: 2 } : null),
  groups: (c: Calc, p: One) => [T(c, p).groupId],
  ownNote: (c: Calc, p: One, me: Person | null, S: Say) => {
    const t = T(c, p);
    return me && t.people.includes(me.id) && boss(c.s, t) !== me.id ? `进度由负责人${S.person(boss(c.s, t))}更新，参与人无需操作` : `进度由负责人${S.person(boss(c.s, t))}更新`;
  },
};
const link = (t: Task): Link => ({ kind: 'task', id: t.id });
const seg = (t: Task, from: Day): Seg => ({ from, to: null, people: t.people.slice(), count: t.count, ratio: t.ratio, ...t.ratios ? { ratios: { ...t.ratios } } : {}, groupId: t.groupId });
// 投入记到 to 那天为止：这天以后才起的几段去掉，跨过这天的收到这天。中途改过投入的，前面几段也照这个收
const close = (c: Calc, t: Task, to: Day) => {
  keepTail(c, t, to);
  t.segs = t.segs.filter(g => g.from <= to);
  const g = t.segs[t.segs.length - 1];
  if (g && (!g.to || g.to > to)) g.to = to;
  if (g) trimPart(g, g.from, to);
};
// 剩余用完的那天只差多少，收口、更新剩余以前先记到这一段上，不然以后又按整天算
const keepTail = (c: Calc, t: Task, to: Day) => {
  const z = c.when(t.id)?.tail, g = t.segs.at(-1);
  if (z && g && !g.to && z.on >= g.from && z.on <= to) (g.part ||= {})[z.on] = z.n;
};
const trimPart = (g: Seg, from: Day, to: Day | null) => {
  if (!g.part) return;
  g.part = Object.fromEntries(Object.entries(g.part).filter(([d]) => d >= from && !(to && d > to)));
  if (!Object.keys(g.part).length) delete g.part;
};
/** 实际用了多少人天，只给分析估得准不准用，选填。不填就按每天的投入算，也就是 spent */
const ACTUAL = { actualPd: num(0, 999) };
const spent = (c: Calc, t: Task): number => B.sum(t.segs, g => B.sum(c.cal.range(g.from, g.to || c.today), d => c.segUse(t, g, d))) / 100;
const spentText = (c: Calc, t: Task): string => `不填写则按每天投入计算，共 ${B.num(spent(c, t))} 人天`;
const testsAfter = (s: State, t: Task) => B.list(s.tasks).filter(k => k.phase === '测试' && k.after.includes(t.id) && isOpen(k));
// 后面有测试在等的任务。每个按钮的名字都要问一次，一份推算只扫一遍任务
const awaited = B.memo((c: Calc) => new Set(B.list(c.s.tasks).flatMap(k => (k.phase === '测试' && isOpen(k) ? k.after : []))));
// 配合测试跟着测试走，不用人点：有一条在测就是进行中，停下来等返修就先停着，几条测试都做完才收口。只配合前几天的，到那天为止
const follow = (x: Run, t: Task | undefined, on: Day) => {
  if (!t) return;
  for (const k of B.list(x.s.tasks).filter(q => q.phase === '配合测试' && q.after.includes(t.id) && isOpen(q))) {
    const tests = k.after.map(i => x.s.tasks[i]).filter(q => q && q.phase === '测试' && q.state !== '已取消'),
      last = k.span && k.startedOn ? x.c.cal.add(k.startedOn, k.span - 1) : null,
      to = B.min(on, last)!;
    if (!tests.length && !k.startedOn) continue;             // 要配合的都取消了、一天也没配合过：留给人处理
    if (!tests.some(isOpen)) {
      k.startedOn ||= t.startedOn;
      if (!k.segs.length && k.state !== '等分配') k.segs = [seg(k, k.startedOn || on)];
      close(x.c, k, to);
      k.state = '已完成';
      k.doneOn = to;
    } else if (tests.some(q => q.state === '进行中')) {
      if (k.state !== '等开始' || (last && on > last)) continue;
      k.state = '进行中';
      k.startedOn ||= on;
      const g = k.segs.at(-1);
      if (g?.to && g.to >= on) g.to = null;                 // 同一天停了又接着测，不记成两份
      else k.segs.push(seg(k, on));
    } else if (k.state === '进行中') {
      k.state = '等开始';
      close(x.c, k, to);
    }
  }
};

// 记开始、记完成都走这里。早于已经开始的那天，投入记录会被清空，之后更正也补不回来
const onDate = (c: Calc, p: One & { on?: Day | null }, S: Say, word: '开始' | '完成') => {
  const t = T(c, p), on = p.on || c.today, rounds = t.phase === '测试' ? roundsOf(c.s, t) : [], back = rounds.at(-1)?.on || null;
  const from = B.max(t.startedOn, t.segs[0]?.from, back);
  return [
    V.date(on, 'on'),
    on > c.today ? { field: 'on', text: '日期不能晚于今日' } : null,
    from && on < from
      ? { field: 'on', text: S.sp(`${word}日期不能早于${from === back ? '上一轮测试退回日期' : '开始日期'} ${S.date(from)}`) }
      : null
  ];
};

/** 一批任务里还没做完的 */
const undone = (s: State, ids: Id[]) => ids.map(i => s.tasks[i]).filter(k => k && isOpen(k));
export const taskStart = def('task.start', {
  ...OWN,
  in: { ...ONE, on: day, back: flag },
  // 当天开始点一下就办；忘了点、要记成别的日子的，走“补记”
  once: (c, p) => !p.back,
  name: (c, p) => (p.back ? '补记开始日期' : B.pick(c.s.tasks, p.taskId)?.retest ? '开始复测' : '开始'),
  gate: (c, p, S) => {
    const t = T(c, p), w = undone(c.s, t.after);
    if (t.state === '等分配') return `任务尚未分配，须先由组长${S.assign(t.groupId)}`;
    if (t.state !== '等开始') return t.state === '等修复' ? '返修完成后方可复测' : `当前状态为“${S.taskState(t).word}”，不能重复开始`;
    if (t.phase === '配合测试') return '随测试任务自动开始，无需操作';
    if (!t.people.length && S.man(t.groupId) === '定人') return `已预留 ${B.num(c.size(t))} 人，尚未分配到人。请先由组长${S.assign(t.groupId)}`;
    return t.phase === '测试' && w.length ? `前序任务尚未完成：${w.map(k => S.task(k.id)).join('、')}` : null;
  },
  form: (c, p, S) => {
    const t = T(c, p), i = c.task[t.id];
    return {
      title: `${act.name('task.start', p)}：${S.taskFull(t.id)}`,
      now: [
        `${S.who(t)}，${S.pace(t)}，共 ${B.num(t.retest ? t.left : t.pd)} 人天`,
        t.retest && t.reason ? `${failed(c.s, t) ? '上一轮' : '共用代码'}退回原因：${t.reason}` : null,
        i.start && `原安排：${S.range(i.start, i.end)}`
      ],
      vals: { on: c.today }
    };
  },
  check: (c, p, S) => {
    const w = undone(c.s, T(c, p).after);
    return {
      errors: onDate(c, p, S, '开始'),
      warnings: [w.length ? `前序任务尚未完成：${w.map(k => S.task(k.id)).join('、')}` : null]
    };
  },
  run: x => {
    const t = T(x, x.p), on = x.p.on || x.today; // x.s 上的对象
    t.left = t.retest ? t.left : t.pd;
    t.leftFrom = on;
    t.state = '进行中';
    t.startedOn = t.startedOn || on;
    t.segs.push(seg(t, on));
    follow(x, t, on);
    x.title = `${t.retest ? '已开始复测' : '已开始'}：${x.S.task(t.id)}`;
    x.link = link(t);
    x.focus = t.people;
    x.after((c, S) => x.line(`预计 ${S.date(c.task[t.id].end)}完成`));
    x.log('task', t.id, `${t.retest ? '开始复测' : '开始'}：${x.S.task(t.id)}`, { demandId: t.demandId });
    x.tell(t.people.filter(i => i !== t.ownerId), `参与的任务已开始：${x.S.task(t.id)}`, link(t));
  },
});

export const taskLeft = def('task.left', {
  ...OWN,
  in: { ...ONE, left: fill(num(0, 999), '请填写今日后剩余工作量，范围 0～999 人天'), /** 已做完的那几张 AR，没带的不改 */ arDone: list(text(60)) },
  name: '更新剩余工作量',
  gate: (c, p, S) => {
    const t = T(c, p);
    return t.phase === '配合测试' ? '随测试任务自动更新，无需操作' : t.state === '进行中' ? null : `当前状态为“${S.taskState(t).word}”，任务开始后才能更新剩余工作量`;
  },
  form: (c, p, S) => {
    const t = T(c, p), left = c.leftNow(t, c.cal.next(c.today)), per = (c.size(t) * t.ratio) / 100;
    const was = c.leftNow(t), day = Math.round((was - left) * 100) / 100, work = c.cal.isWork(c.today);
    // 上次是谁、哪天记的、记的多少（H-43）。以后又被换人、调整投入改过的，对不上，不写
    const last = now().logs?.findLast(l => l.type === 'task.left' && l.objId === t.id),
      told = last && t.leftFrom === c.cal.next(last.on)
        ? `上次更新：${last.by ? S.person(last.by) : '系统'}，${S.date(last.on)}，剩余 ${B.num(t.left)} 人天`
        : null;
    const did = !work ? '今日为非工作日' : day ? `今日${t.ratios ? S.pace(t) : `按 ${t.ratio}% 投入`}，完成 ${B.num(day)} 人天` : '今日未安排';
    return {
      title: `更新剩余工作量：${S.taskFull(t.id)}`,
      now: [
        `${S.who(t)}，${S.pace(t)}，预计 ${S.date(c.task[t.id].end)}完成`,
        told
      ],
      vals: { left, ...(t.arNos.length > 1 ? { arDone: t.arNos.filter(n => t.arDone?.[n]) } : {}) } as { left: number; arDone?: string[] },
      opts: {
        ars: arRows(c.s, t),
        perDay: per,
        split: {
          yesterday: was,
          today: day,
          after: left,
          ratio: t.ratio,
          text: S.sp(`截至昨日剩余 ${B.num(was)} 人天，${did}，今日后剩余 ${B.num(left)} 人天`)
        }
      }
    };
  },
  check: (c, p) => ({
    errors: [B.isNum(p.left, 0, 999) ? null : { field: 'left', text: '请填写今日后剩余工作量，范围 0～999 人天' }],
    warnings: [
      p.left === 0 ? `剩余工作量为 0 时，任务不会自动完成，仍须选择${T(c, p).phase === '测试' ? '“测试通过”或“退回修改”' : `“${act.name('task.finish', p)}”`}` : null
    ]
  }),
  run: x => {
    const t = T(x, x.p), was = x.c.task[t.id].end, ars = x.p.arDone && t.arNos.filter(n => x.p.arDone!.includes(n));
    // 还有剩余的，今天按整天做的算；剩 0 的，今天只做了原来还差的那点
    keepTail(x.c, t, x.p.left ? x.c.cal.prev(x.today) : x.today);
    t.left = x.p.left;
    delete t.doubt;
    if (ars && t.arNos.length > 1) {
      const news = ars.filter(n => !t.arDone?.[n]);
      if (ars.length || t.arDone) t.arDone = Object.fromEntries(ars.map(n => [n, t.arDone?.[n] || x.today]));
      if (news.length) x.line(`完成 AR：${news.join('、')}${ars.length < t.arNos.length ? `，还有 ${t.arNos.length - ars.length} 张未完成` : ''}`);
    }
    t.leftFrom = x.c.cal.next(x.today);
    x.focus = t.people;
    x.link = link(t);
    x.after((c, S) => {
      const i = c.task[t.id];
      x.title = `已更新剩余工作量：${S.task(t.id)}，剩余 ${B.num(t.left)} 人天，预计 ${S.date(i.end)}完成`;
      if (was !== i.end) x.line(`预计完成日　${S.date(was)} → ${S.date(i.end)}`);
    });
    x.log('task', t.id, `更新剩余工作量：${x.S.task(t.id)}，剩余 ${B.num(t.left)} 人天`, { demandId: t.demandId });
  },
  extra: (c, p, S, r) => ({ needReason: slipWhy(c, r, (p.left ?? 0) > c.leftNow(T(c, p), c.cal.next(c.today))) })
});

// 测试还在等哪几条；拆开的几份名字一样，要写是谁那一份
const waits = (s: State, t: Task) => undone(s, B.uniq(testsAfter(s, t).flatMap(k => k.after))).filter(k => k.id !== t.id);
// 后面不止一条测试时，要说清还在等的是哪条：别的可能已经能测了
// 同一条需求的只写部件，不重复说需求名；能开始的单独说
const waitLines = (s: State, S: Say, t: Task, rest: Task[]) => {
  const twin = (k: Task) => k.name === t.name && k.phase === t.phase,
    others = (k: Task) => undone(s, k.after).filter(q => q.id !== t.id),
    free = testsAfter(s, t).filter(k => !others(k).length);
  const short = (k: Task) => {
    const q = B.pick(s.components, k.componentId)?.name, n = q && k.name.includes(q) ? q : k.name;
    return k.demandId === t.demandId ? n : `${s.demands[k.demandId].name} · ${n}`;
  },
    names = (l: Task[]) => S.join(B.uniq(l.map(short)), 5),
    wait = rest.filter(k => !twin(k));
  // 几条测试各等各的部件，不能写成每条都要等这几条开发
  const held = testsAfter(s, t).filter(k => !free.includes(k)),
    each = held.length > 1
      && held.every(k =>
        k.componentId && others(k).every(q => q.phase === '开发' && q.componentId === k.componentId && !twin(q))
      )
      && B.uniq(held.map(k => k.componentId)).length > 1;
  if (each) return [free.length ? `${names(free)} 测试可开始` : null, `${free.length ? '其他' : '各'}部件须待各自开发完成后开始测试：${names(wait)}`];
  const till = [
    ...rest.filter(twin).map(k => `${S.owner(k)}负责的部分`),
    ...B.uniq(wait.map(k => k.phase)).map(p => `${names(wait.filter(k => k.phase === p))} ${p}`)
  ];
  return [
    free.length ? `${names(free)} 测试可开始` : null,
    `${free.length ? '其他测试' : '测试'}须待以下工作完成：${S.join(till, 9)}`
  ];
};
// 一条任务做完以后，谁能接着办
/** 这条测试自己退回过；没有的，是共用的代码在别的班次退回，跟着复测 */
export const failed = (s: State, t: Task) => B.list(s.rounds).some(r => r.testId === t.id && r.result === '退回');
export const handOver = (x: Run, t: Task) => {
  const s = x.s, S = x.S;
  const rest = waits(s, t);
  if (rest.length) {
    waitLines(s, S, t, rest).forEach(l => x.line(l));
    for (const k of rest)
      if (k.ownerId)
        x.tell(
          k.ownerId,
          `任务已完成：${S.task(t.id)}（${S.owner(t)}）。测试还须等${k.name === t.name ? '你负责的部分' : `“${S.task(k.id)}”`}完成`,
          link(k),
          `完成${k.name === t.name ? '本人负责的部分' : `“${S.task(k.id)}”`}`
        );
  }
  for (const k of testsAfter(s, t)) {
    // 前面的全做完，才通知测试
    if (undone(s, k.after).length) continue;
    const again = k.state === '等修复';
    if (again) {
      k.state = '等开始';
      k.retest = true;
    }
    const due = x.c.task[k.id].start;
    if (k.state === '等开始' && k.ownerId && due && due > x.c.cal.next(x.today))
      x.line(`${S.task(k.id)}可提前开始，原定 ${S.date(due)}（${S.owner(k)}）`);
    if (k.state === '等分配')
      x.tell(
        headsTold(s, k.groupId),
        `测试任务${S.toAssign(k.groupId)}：${S.task(k.id)}，前序任务已完成`,
        link(k),
        `为“${S.task(k.id)}”${S.assign(k.groupId)}`
      );
    else if (k.state === '等开始')
      x.tell(
        bosses(s, k),
        again ? `返修已完成，可开始复测：${S.task(k.id)}。${failed(s, k) ? '上一轮' : '共用代码'}退回原因：${k.reason}` : `${S.point(t) === '联调' ? '前序开发已完成' : '已提测'}，可开始测试：${S.task(k.id)}`,
        link(k),
        `${again ? '开始复测' : '开始测试'}：${S.task(k.id)}`
      );
  }
  for (const k of B.list(s.tasks))
    if (k.phase !== '测试' && k.state === '等开始' && k.after.includes(t.id) && k.after.every(i => !isOpen(s.tasks[i])))
      x.tell(bosses(s, k), `前序任务已完成：${S.task(t.id)}。“${S.task(k.id)}”可开始`, link(k), `开始做“${S.task(k.id)}”`);
  const ready = t.serves.map(i => s.targets[i]).filter(
    g => x.c.live(g) && (!g.merged || x.c.unfixed(g).length) && B.list(s.tasks).filter(k => k.serves.includes(g.id) && k.phase !== '配合测试').every(k => !isOpen(k))
  );
  for (const id of mgrs(s, ready.map(g => g.trainId))) {
    const l = ready.filter(g => mgrs(s, [g.trainId]).includes(id));
    x.tell(
      id,
      `合入待确认：${l.map(g => S.target(g.id)).join('、')}，任务已全部完成`,
      { kind: 'target', id: l[0].id },
      `登记合入：${l.map(g => S.target(g.id)).join('、')}`
    );
  }
};

/** 一条任务挂了几张 AR 的，逐张列出来；只有一张的，整条做完就是它做完 */
const arRows = (s: State, t: Task) => (
  t.arNos.length > 1 ? t.arNos.map(no => ({ no, name: s.ars[no]?.name || '', on: t.arDone?.[no] || null })) : []
);
const actual = (t: Task, p: { actualPd?: number | null }) => {
  if (p.actualPd !== undefined && p.actualPd !== null) t.actualPd = p.actualPd;
};
export const taskFinish = def('task.finish', {
  ...OWN,
  in: { ...ONE, on: day, note: text(200), /** 还有没勾完成的 AR，确认都做完了 */ allDone: flag, ...ACTUAL },
  name: (c, p) => {
    const t = B.pick(c.s.tasks, p.taskId), w = t && ['开发', '返修'].includes(t.phase) && awaited(c).has(t.id) ? sayer(c).endWord(t) : '';
    return !w ? '完成任务' : t?.phase === '返修' ? `完成返修并${w}` : w;
  },
  gate: (c, p, S) => {
    const t = T(c, p);
    return t.phase === '测试' ? '测试任务请选择“测试通过”或“退回修改”'
      : t.phase === '配合测试' ? '测试完成后自动结束，无需操作'
      : t.state === '进行中' ? null
      : `当前状态为“${S.taskState(t).word}”，任务开始后才能${S.endWord(t)}`;
  },
  form: (c, p, S) => {
    const t = T(c, p), ts = testsAfter(c.s, t), rest = waits(c.s, t), own = ts.filter(k => k.ownerId);
    return {
      title: `${act.name('task.finish', p)}：${S.taskFull(t.id)}`,
      now: [
        `${S.who(t)}，${S.date(t.startedOn)}开始`,
        ...(
          ts.length
            ? (
              rest.length
                ? waitLines(c.s, S, t, rest)
                : [
                  own.length
                    ? `下一步：由${S.join(own.map(k => S.owner(k)))}测试`
                    : `测试任务${S.toAssign(ts[0].groupId)}，由${S.join(assigners(c.s, ts[0].groupId).map(S.person), 3)}处理`
                ]
            )
            : [t.serves.length && ['开发', '返修'].includes(t.phase) ? '无需测试，下一步由开发经理登记合入' : null]
        )
      ],
      vals: { on: c.today, note: '', allDone: false, actualPd: null as number | null },
      opts: { spentText: spentText(c, t), ars: arRows(c.s, t).filter(a => !a.on) }
    };
  },
  check: (c, p, S) => {
    const t = T(c, p), left = c.leftNow(t), ars = arRows(c.s, t).filter(a => !a.on);
    return {
      errors: [
        ...onDate(c, p, S, '完成'),
        ars.length && !p.allDone ? { field: 'allDone', text: `还有 ${ars.length} 张 AR 未标为完成，请确认已全部完成；仅部分完成的，请在“更新剩余工作量”中勾选` } : null
      ],
      warnings: [left > (c.size(t) * t.ratio) / 100 + 0.01 ? `按当前安排仍剩余 ${B.num(left)} 人天，${S.endWord(t)}后不再占用人力` : null]
    };
  },
  run: x => {
    const t = T(x, x.p), on = x.p.on || x.today, name = act.name('task.finish', x.p);
    t.state = '已完成';
    t.doneOn = on;
    t.left = 0;
    delete t.doubt;
    if (t.arDone) t.arDone = Object.fromEntries(t.arNos.map(n => [n, t.arDone![n] || on]));
    actual(t, x.p);
    close(x.c, t, on);
    x.title = `${name === '完成任务' ? '已完成' : x.S.point(t) === '联调' ? '已可联调' : '已提测'}：${x.S.task(t.id)}`;
    x.link = link(t);
    x.focus = t.people;
    x.line(`${x.S.who(t)}：自 ${x.S.date(x.c.cal.next(on))}起，本任务不再占用人力`);
    if (t.serves.length && ['开发', '返修'].includes(t.phase) && !B.list(x.s.tasks).some(k => k.phase === '测试' && k.after.includes(t.id)))
      x.line('无需测试');
    x.log('task', t.id, `${name}：${x.S.task(t.id)}${x.p.note ? `，${x.p.note}` : ''}`, { demandId: t.demandId });
    handOver(x, t);
  },
});

export const testPass = def('test.pass', {
  ...OWN,
  in: { ...ONE, on: day, report: text(200), scope: text(200), ...ACTUAL },
  name: '测试通过',
  gate: (c, p, S) => {
    const t = T(c, p);
    return t.phase !== '测试' ? '仅测试任务可以登记测试结论' : t.state === '进行中' ? null : `当前状态为“${S.taskState(t).word}”，测试开始后才能登记结论`;
  },
  form: (c, p, S) => {
    const t = T(c, p), n = roundsOf(c.s, t).length + 1;
    return {
      title: `测试通过：${S.taskFull(t.id)}`,
      now: [`第 ${n} 轮测试${t.reason ? `，${failed(c.s, t) ? '上一轮' : '共用代码'}退回原因：${t.reason}` : ''}`, `测试范围：${t.serves.map(i => S.target(i)).join('、')}`],
      vals: { on: c.today, report: '', scope: '全部', actualPd: null as number | null },
      opts: { spentText: spentText(c, t) }
    };
  },
  check: (c, p, S) => ({ errors: onDate(c, p, S, '完成') }),
  run: x => {
    const t = T(x, x.p), s = x.s, on = x.p.on || x.today, no = roundsOf(s, t).length + 1, id = x.id('R');
    s.rounds[id] = {
      id,
      testId: t.id,
      no,
      result: '通过',
      on,
      by: x.by,
      targetIds: t.serves.slice(),
      report: (x.p.report || '').trim(),
      scope: x.p.scope || '全部',
      reason: '',
      fixIds: []
    };
    t.state = '已完成';
    t.doneOn = on;
    t.left = 0;
    delete t.doubt;
    actual(t, x.p);
    close(x.c, t, on);
    follow(x, t, on);
    x.title = `已登记第 ${no} 轮测试通过：${x.S.task(t.id)}`;
    x.link = link(t);
    x.focus = t.people;
    x.log('task', t.id, `第 ${no} 轮测试通过${x.p.report ? `，报告编号 ${x.p.report}` : ''}`, { demandId: t.demandId });
    handOver(x, t);
  },
});

// 完成的时候没填的可以补，填错了可以改。配合测试是跟着测试自动结束的，只能在这里填（V-14、H-61）
export const taskActual = def('task.actual', {
  ...OWN,
  in: { ...ONE, actualPd: fill(num(0, 999), '请填写实际工作量，范围 0～999 人天') },
  name: '填写实际工作量',
  gate: (c, p, S) => {
    const t = T(c, p);
    return t.state === '已完成' ? null : `当前状态为“${S.taskState(t).word}”，任务完成后才能填写实际工作量`;
  },
  form: (c, p, S) => {
    const t = T(c, p), n = Math.round(spent(c, t) * 10) / 10;
    return {
      title: `填写实际工作量：${S.taskFull(t.id)}`,
      now: [`${S.who(t)}，${S.range(t.startedOn, t.doneOn)}，按每天投入计算共 ${B.num(n)} 人天`],
      vals: { actualPd: t.actualPd ?? n },
    };
  },
  run: x => {
    const t = T(x, x.p), was = t.actualPd === undefined ? '' : `${B.num(t.actualPd)} → `;
    t.actualPd = x.p.actualPd;
    x.link = link(t);
    x.title = `已填写实际工作量：${x.S.task(t.id)}，${B.num(t.actualPd)} 人天`;
    x.log('task', t.id, `填写实际工作量：${x.S.task(t.id)}，${was}${B.num(t.actualPd)} 人天`, { demandId: t.demandId });
  },
});

// 测试任务和它派生的复测，算同一串轮次
const chain = (s: State, t: Task) => {
  let r = t;
  while (r.retestOf && s.tasks[r.retestOf]) r = s.tasks[r.retestOf];
  const out = [r];
  for (let i = 0; i < out.length; i++) out.push(...B.list(s.tasks).filter(k => k.retestOf === out[i].id));
  return out.map(k => k.id);
};
const roundsOf = (s: State, t: Task) => {
  const ids = chain(s, t);
  return B.list(s.rounds).filter(r => ids.includes(r.testId)).sort(B.by(r => +r.id.slice(1)));
};
export const exec = { seg, close, trimPart, follow, testsAfter, awaited, leadOf, boss, roundsOf };

/** 返修、复测由谁接着做：先找最近一次做的人，再找原来做的人。要在职、还在负责组里分着投入；请假的不自动点名，写明哪天返岗 */
const again = (c: Calc, S: Say, k: Task, gid: Id | null): { put: Pick<Task, 'groupId' | 'people' | 'count' | 'ownerId'>; note: string } => {
  const s = c.s, d = c.cal.from(c.today), last = B.list(s.tasks).filter(t => (t.fixOf === k.id || t.retestOf === k.id) && t.state !== '已取消' && t.people.length).at(-1);
  if (!gid || s.groups[gid]?.mode === '人数') return { put: { groupId: gid, people: [], count: gid === k.groupId ? k.count : 1, ownerId: null }, note: '' };
  const can = (id: Id) => onJob(s.people[id], d) && (sharesOn(s.people[id], d).get(gid) ?? 0) > 0, was = B.uniq([...(last?.people ?? []).filter(can), ...k.people]);
  const from = [last?.people ?? [], k.people].map(l => l.filter(can)).find(l => l.length) ?? [], people = from.filter(i => !away(s.people[i], d)), off = from.filter(i => !people.includes(i)), gone = was.filter(i => !can(i));
  const back = (i: Id) => c.cal.next(s.people[i].leaves.filter(l => l.from <= d && d <= l.to).map(l => l.to).sort().at(-1)!), owner = [last?.ownerId, k.ownerId].find(i => i && people.includes(i));
  return {
    put: { groupId: gid, people, count: Math.max(1, people.length), ownerId: owner ?? people[0] ?? null },
    note: people.length ? '' : off.length ? `${S.person(off[0])}请假，${S.date(back(off[0]))}返岗，接手人员待安排` : gone.length ? `${S.person(gone[0])}已不在${S.group(gid)}，接手人员待安排` : '接手人员待安排'
  };
};
/** 照原来那条另起一条时，只属于原来那条的记号不带过去 */
const fresh = (t: Task) => {
  for (const f of ['arDone', 'fixGroupId', 'ratios', 'nudged', 'called', 'canOn', 'doubt'] as const) delete t[f];
};
const fixable = (c: Calc, t: Task) => t.after.map(i => c.s.tasks[i]).filter(k => k && k.phase === '开发' && k.state !== '已取消');
export const testReject = def('test.reject', {
  ...OWN,
  in: { ...ONE, fixIds: fill(list(id('tasks')), '请选择需要返修的任务'), report: text(200), left: fill(num(0, 999), '请填写返修后的测试工作量，须大于 0') },
  name: '退回修改',
  gate: (c, p, S) => {
    const t = T(c, p);
    return t.phase !== '测试' ? '仅测试任务可以退回修改' : t.state === '进行中' ? null : `当前状态为“${S.taskState(t).word}”，测试开始后才能退回`;
  },
  form: (c, p, S) => {
    const t = T(c, p), f = fixable(c, t);
    return {
      title: `退回修改：${S.taskFull(t.id)}`,
      now: [`第 ${roundsOf(c.s, t).length + 1} 轮测试，影响范围：${t.serves.map(i => S.target(i)).join('、')}`],
      vals: { fixIds: f.length === 1 ? [f[0].id] : [], reason: '', report: '', left: Math.max(0.5, c.leftNow(t, c.cal.next(c.today))) },
      opts: {
        fixes: f.map(k => ({
          id: k.id,
          name: S.task(k.id),
          shared: k.serves.length > 1,
          ...(a => ({
            ownerId: a.put.ownerId,
            owner: a.put.people.length ? S.people(a.put.people) : S.group(a.put.groupId),
            note: S.sp([
              a.note, fixGroup(k) !== k.groupId ? `后续返修由${S.group(fixGroup(k))}负责` : '',
              k.serves.length > 1 ? `多个目标共用，同时用于${k.serves.filter(i => !t.serves.includes(i)).map(i => S.targetShort(i)).join('、')}` : ''
            ].filter(Boolean).join('。'))
          }))(again(c, S, k, fixGroup(k)))
        }))
      },
      note: '默认仅退回当前交付目标。共用这份代码的其他班次，由 SE 选择沿用原代码或带修复再测'
    };
  },
  check: (c, p) => {
    const t = T(c, p), ok = fixable(c, t).map(k => k.id);
    return {
      errors: [
        !p.fixIds?.length ? { field: 'fixIds', text: '请选择需要返修的任务' }
          : p.fixIds.every(i => ok.includes(i)) ? null
          : { field: 'fixIds', text: '只能选择本测试任务的前序开发任务' },
        V.text(p.reason, 'reason', '请填写未通过的原因'),
        p.left && p.left > 0 ? null : { field: 'left', text: '请填写返修后的测试工作量，须大于 0' }
      ]
    };
  },
  run: x => {
    const t = T(x, x.p), s = x.s, p = x.p, no = roundsOf(s, t).length + 1, rid = x.id('R'), why = x.reason, fixIds: Id[] = [];
    for (const id of p.fixIds) {
      const k = s.tasks[id], n = x.id('K'), who = again(x.c, x.S, x.c.s.tasks[id], fixGroup(k));
      s.tasks[n] = Object.assign(B.clone(k), {
        id: n,
        ...who.put,
        phase: '返修',
        state: '等确认返修',
        fixOf: k.id,
        pd: 1,
        left: 1,
        leftFrom: null,
        startOn: null,
        startedOn: null,
        doneOn: null,
        after: [],
        serves: t.serves.filter(i => k.serves.includes(i)),
        plan: null,
        firstPlan: null,
        plans: [],
        segs: [],
        suggest: null,
        choices: {},
        reason: why,
        by: x.by,
        on: x.today
      });
      fresh(s.tasks[n]);
      if (who.note) x.line(`${x.S.task(k.id)}：${who.note}`);
      // 后续返修正在转给别的组、还没生效：这一项同属那份职责，记进同一张单子，到日子一起走。生效前仍归原组
      const had = handFor(s, k.id);
      if (had?.i.repair && s.tasks[n].groupId === had.h.fromId) {
        const { h, i } = had, to = x.S.group(h.toId), sure = i.state === '待生效';
        h.items.push({ taskId: n, withId: k.id, state: i.state, left: 1, ...i.took ? { took: { ...i.took, left: 1 } } : {} });
        const line = sure ? `${x.S.date(h.day)}起由${to}负责，此前由${x.S.group(h.fromId)}负责` : `已列入转交${to}的工作，待对方接收`;
        x.line(`新增返修“${x.S.task(k.id)}”${line}`);
        x.tell(headsTold(s, h.toId), `${x.S.group(h.fromId)}转交的工作新增 1 项返修：${x.S.taskFull(k.id)}${sure ? `，${x.S.date(h.day)}起由${to}负责` : '，请一并答复'}`, { kind: 'hand', id: h.id });
        x.log('task', n, line, { demandId: k.demandId });
      }
      if (!s.tasks[n].serves.length) s.tasks[n].serves = t.serves.slice();
      // 同一份代码还用在别的班次：没上车的由 SE 选带不带修复，已上车的由那一班的管理人处理
      const rest = k.serves.filter(i => !s.tasks[n].serves.includes(i)).map(i => s.targets[i]).filter(g => !g.withdrawn && !g.released),
        [on, free] = [rest.filter(g => g.board), rest.filter(g => !g.board)],
        what = `“${x.S.task(k.id)}”测试已退回，同一份代码还用于`;
      for (const g of on) x.tell(mgrs(s, [g.trainId]), `${what}${x.S.target(g.id)}，该目标已上车。退回原因：${why}。请确认本班是否受影响`, { kind: 'target', id: g.id });
      if (free.length) {
        x.tell(mgrs(s, free.map(g => g.trainId)), `${what}${free.map(g => x.S.target(g.id)).join('、')}，由 SE 选择是否带修复。退回原因：${why}`, { kind: 'task', id: n });
        const se = B.pick(s.people, k.by);
        x.tell(se?.active && se.roles.includes('SE') ? [se.id] : byRole(s, 'SE'), `${what}${free.map(g => x.S.target(g.id)).join('、')}，请选择是否带修复`, { kind: 'task', id: n }, `选择“${x.S.task(k.id)}”的其他班次是否带修复`);
        x.line(`${free.map(g => x.S.targetShort(g.id)).join('、')}共用这份代码，由 SE 选择沿用原代码或带修复再测`);
      }
      fixIds.push(n);
      t.after.push(n);
      x.tell(bosses(s, s.tasks[n]), `测试已退回：${x.S.task(k.id)}。退回原因：${why}。请确认返修安排`, { kind: 'task', id: n }, `确认“${x.S.task(k.id)}”的返修安排`);
    }
    s.rounds[rid] = {
      id: rid,
      testId: t.id,
      no,
      result: '退回',
      on: x.today,
      by: x.by,
      targetIds: t.serves.slice(),
      report: (p.report || '').trim(),
      scope: '',
      reason: why,
      fixIds
    };
    t.state = '等修复';
    t.left = p.left;
    t.reason = why;
    close(x.c, t, x.today);
    follow(x, t, x.today);
    x.title = `已退回第 ${no} 轮测试：${x.S.task(t.id)}`;
    x.link = link(t);
    x.focus = t.people;
    x.line(`待返修：${p.fixIds.map(i => x.S.task(i)).join('、')}。原完成记录保留，返修单独记录`);
    x.line(`${x.S.who(t)}：等待返修期间不占用人力，返修后还需测试 ${B.num(p.left)} 人天`);
    x.log('task', t.id, `第 ${no} 轮测试已退回`, { demandId: t.demandId, reason: why });
    x.tell(byRole(s, '测试经理'), `第 ${no} 轮测试已退回：${x.S.taskFull(t.id)}。退回原因：${why}`, link(t));
  },
});

// 返修时，同一份工作还支撑哪些列，能不能一起带上
const others = (c: Calc, f: Task, S: Say) => {
  const o = B.pick(c.s.tasks, f.fixOf);
  if (!o) return [];
  return o.serves.filter(i => !f.serves.includes(i)).map(i => c.s.targets[i]).filter(g => !g.withdrawn).map(g => {
    // 这一列测过这份代码的都算；已经另行安排了复测的，看复测那条
    const all = B.list(c.s.tasks).filter(k => k.phase === '测试' && k.serves.includes(g.id) && k.after.includes(o.id) && k.state !== '已取消'),
      tests = all.filter(k => !all.some(q => q.retestOf === k.id)), old = tests.filter(k => k.state === '已完成');
    const why = g.released ? '已发布，不能一并返修，须通过补丁班次修复' : g.board ? '已上车，由开发经理处理' : '';
    const st = !tests.length ? '无测试任务'
      : old.length ? '测试已通过，须另行安排复测'
      : !tests.some(k => k.state === '进行中') ? '测试未开始，返修完成后再测试'
      : isOpen(f) ? '测试中，将暂停至返修完成' : '测试中，修复合入后继续测试';
    return {
      targetId: g.id,
      name: S.target(g.id),
      ok: !why,
      reason: why,
      stateText: why || st,
      how: f.choices?.[g.id]?.how || null,
      tests: tests.map(k => ({ id: k.id, name: S.task(k.id), owner: S.owner(k), done: k.state === '已完成' }))
    };
  });
};
type Other = ReturnType<typeof others>[number];
// 开发确认返修时顺带勾的：SE 已经定了沿用的不能改
const free = (c: Calc, f: Task, S: Say) => others(c, f, S).map(o => (o.ok && o.how ? { ...o, ok: false, reason: 'SE 已选择沿用原代码' } : o));
// 返修拆给几个人的，选一次，几份一起
const rootId = (s: State, t: Task): Id => (t.splitFrom ? s.tasks[t.splitFrom] ? rootId(s, s.tasks[t.splitFrom]) : t.splitFrom : t.id);
const twins = (s: State, f: Task): Task[] => (f.splitFrom ? (r => B.list(s.tasks).filter(k => k.splitFrom && k.state !== '已取消' && rootId(s, k) === r))(rootId(s, f)) : [f]);
const chose = (x: Run, t: Task, tid: Id, how: '沿用' | '带修复') => {
  for (const k of twins(x.s, t)) {
    (k.choices ||= {})[tid] = { how, on: x.today, by: x.me!.id };
    if (how === '带修复') k.serves.push(tid);
  }
};
/** 还等 SE 选带不带修复的目标。旧数据里早做完的返修没有 choices，不翻出来问 */
export const toChoose = (c: Calc, f: Task, S: Say) => (
  f.phase === '返修' && twins(c.s, f)[0] === f && f.state !== '已取消' && (f.choices || isOpen(f)) ? others(c, f, S).filter(o => o.ok && !o.how) : []
);
const retestOf = (os: readonly Other[]) => Object.fromEntries(os.filter(o => o.ok).flatMap(o => o.tests.filter(k => k.done).map(k => [k.id, 1]))) as Record<Id, number>;
// 这一列也带上修复：正在测的停下来等，测完的另排复测，没开始的多等一条。返修早已做完的不用再等
// all 是这次一起选了带修复的。同一条测试还测着别的班次、那一班不带修复的，拆开：那一班接着测，这一班另排
const carry = (x: Run, t: Task, o: Other, retest: Readonly<Record<Id, number | null>>, all: readonly Id[]) => {
  const s = x.s, S = x.S, g = s.targets[o.targetId], fixes = twins(s, t), ids = fixes.map(k => k.id), open = fixes.some(isOpen);
  chose(x, t, g.id, '带修复');
  for (const { id, done } of o.tests) {
    const k = s.tasks[id], part = !done && k.serves.some(i => i !== g.id && !fixes.some(f => f.serves.includes(i)) && !all.includes(i));
    if (done || part) {
      const n = x.id('K'), pd = retest[k.id] || 1, who = again(x.c, S, x.c.s.tasks[k.id], k.groupId), bare = !who.put.people.length && !!k.groupId && S.man(k.groupId) === '定人';
      s.tasks[n] = Object.assign(B.clone(k), {
        id: n,
        ...who.put,
        // 原来测的人接不了的，回到待分配，由测试组长定人
        ...bare ? { count: 0, reply: k.reply ?? { how: '接' as const, readyOn: null, reason: '', on: x.today, by: x.by } } : {},
        state: bare ? '等分配' : open ? '等修复' : '等开始',
        retest: true,
        retestOf: k.id,
        pd,
        left: pd,
        startOn: null,
        startedOn: null,
        doneOn: null,
        serves: [g.id],
        after: k.after.concat(ids),
        plan: null,
        firstPlan: null,
        plans: [],
        segs: [],
        reason: t.reason,
        on: x.today,
        by: x.by
      });
      fresh(s.tasks[n]);
      if (who.note) x.line(`${o.name}：复测${who.note}`);
      if (part) k.serves = k.serves.filter(i => i !== g.id);
      x.line(part ? `${o.name}：测试单独安排，${B.num(pd)} 人天，返修完成后进行。${S.task(k.id)}继续用于其他班次` : `${o.name}：保留已通过的测试记录，另行安排 ${B.num(pd)} 人天复测`);
    } else {
      k.after = B.uniq([...k.after, ...ids]);
      if (k.state === '进行中' && open) {
        k.left = x.c.leftNow(x.c.s.tasks[k.id], x.c.cal.next(x.today)) || 0.5;   // 停下来的这一轮至少还剩半天
        k.state = '等修复';
        k.reason = t.reason;
        close(x.c, k, x.today);
        follow(x, k, x.today);
        x.line(`${o.name}：当前测试暂停，返修完成后继续`);
      }
    }
    x.tell(
      bosses(s, k),
      open ? `“${S.task(t.fixOf || t.id)}”需返修，完成后再测试：${S.task(k.id)}` : `“${S.task(t.fixOf || t.id)}”已修复，请用带修复的代码测试：${S.task(k.id)}`,
      link(k)
    );
  }
  if (!g.merged) return;
  x.line(`${o.name}：代码已登记合入，返修完成后须再次登记合入`);
  x.tell(mgrs(s, [g.trainId]), `${o.name}将带上“${S.task(t.fixOf || t.id)}”的修复，返修完成后须再次登记合入`, { kind: 'target', id: g.id });
};
export const fixChoose = def('fix.choose', {
  need: 3,
  own: (_c, _p, me) => (me && me.roles.includes('SE') ? { level: 1 } : null),
  ownNote: '由 SE 处理',
  in: {
    ...ONE,
    items: list(obj({ targetId: must(id('targets')), how: word('沿用', '带修复') })),
    /** 要另行复测的：任务 → 人天 */
    retest: map(num(0, 999), id('tasks'))
  },
  name: '选择是否带修复',
  gate: (c, p, S) => {
    const t = T(c, p);
    return t.phase !== '返修' || t.state === '已取消' ? '仅未取消的返修可以选择' : others(c, t, S).some(o => o.ok) ? null : '没有需要选择的班次';
  },
  form: (c, p, S) => {
    const t = T(c, p), os = others(c, t, S);
    return {
      title: `选择是否带修复：${S.taskFull(t.id)}`,
      now: [`退回原因：${t.reason}`, '以下班次共用这份代码。沿用原代码的，任务和计划不变'],
      vals: { items: os.filter(o => o.ok).map(o => ({ targetId: o.targetId, how: o.how })), retest: retestOf(os) },
      opts: { others: os }
    };
  },
  check: (c, p, S) => {
    const os = others(c, T(c, p), S), its = (p.items || []).filter(i => i.how), bad = its.find(i => !os.find(o => o.targetId === i.targetId)?.ok);
    return {
      errors: [
        bad ? { field: 'items', text: '只能选择共用这份代码、未上车的交付目标' }
          : its.some(i => i.how !== os.find(o => o.targetId === i.targetId)!.how) ? null
          : { field: 'items', text: '请至少为一个班次选择“沿用原代码”或“带修复再测”' }
      ]
    };
  },
  run: x => {
    const t = T(x, x.p), os = others(x.c, x.c.s.tasks[t.id], x.S), done: string[] = [];
    const its = [...new Map((x.p.items || []).map(i => [i.targetId, i])).values()], all = its.filter(i => i.how === '带修复').map(i => i.targetId);
    for (const i of its) {
      const o = os.find(k => k.targetId === i.targetId)!;
      if (!i.how || i.how === o.how) continue;
      if (i.how === '带修复') carry(x, t, o, x.p.retest || {}, all);
      else {
        chose(x, t, o.targetId, '沿用');
        x.line(`${o.name}：沿用原代码，任务和计划不变`);
      }
      done.push(`${o.name}${i.how === '沿用' ? '沿用原代码' : '带修复再测'}`);
    }
    x.title = `已选择：${done.join('；')}`;
    x.link = link(t);
    x.log('task', t.id, `${x.S.task(t.id)}：${done.join('；')}`, { demandId: t.demandId });
    x.tell(bosses(x.s, t), `返修“${x.S.task(t.fixOf || t.id)}”：${done.join('；')}`, link(t));
  }
});
export const fixConfirm = def('fix.confirm', {
  ...OWN,
  in: {
    ...ONE,
    left: fill(num(0, 999), '请填写返修工作量，须大于 0'),
    startOn: fill(day, '请选择返修开始日期'),
    ratio: num(5, 100),
    /** 谁来修：不填就照退回时推定的 */
    people: list(id('people'), 20),
    alsoTargetIds: list(id('targets')),
    /** 要另行复测的：任务 → 人天 */
    retest: map(num(0, 999), id('tasks'))
  },
  // 修的人自己排超了才要写原因；连带让别人（多半是复测的人）超出的，只提示，并通知他的组长
  name: '确认返修安排',
  load: true,
  loadOf: x => x.s.tasks[x.p.taskId].people,
  extra: (c, p, S, r) => {
    if (!r) return { lateText: '' };
    const { serves } = T(r.c, p);
    const late = serves.flatMap(i => {
      const { plan } = c.s.targets[i], to = r.c.target[i].forecast;
      return c.live(c.s.targets[i]) && plan && to !== plan ? [{ i, plan, to }] : [];
    });
    return {
      lateText: S.sp(
        late.map(({ i, plan, to }) => {
          const seal = `计划 ${S.no(plan)}（${S.date(c.shift[plan].seal)}封版）`;
          return `按此安排，${serves.length > 1 ? S.target(i) : ''}${seal}，${to ? `预计 ${S.no(to)}` : '后续班次待安排'}`;
        }).join('；')
      )
    };
  },
  gate: (c, p) => (T(c, p).state === '等确认返修' ? null : '本次返修安排已确认'),
  form: (c, p, S, me) => {
    const t = T(c, p), os = free(c, t, S), byName = !!t.groupId && S.man(t.groupId) === '定人', fit = fitRatio(c, t, (p.left && p.left > 0 ? p.left : t.pd) * 100, c.today);
    return {
      title: `确认返修安排：${S.taskFull(t.id)}`,
      now: [`退回原因：${t.reason}`, `影响范围：${t.serves.map(i => S.target(i)).join('、')}`],
      vals: {
        left: t.pd,
        startOn: c.today,
        ratio: fit.ratio,
        people: t.people,
        alsoTargetIds: [],
        retest: retestOf(os)
      },
      opts: {
        fit,
        others: os,
        // 换人由组长办；没推定出人的必须选
        cands: byName && mayRun(c.s, t.groupId, me) ? candidates(c, t, { left: t.pd, count: Math.max(1, t.people.length), startOn: c.today }).map(k => ({ id: k.id, name: k.name, ok: k.ok, text: k.text })) : [],
        who: S.who(t)
      },
      note: '确认前不计入进行中，也不占用人力'
    };
  },
  check: (c, p, S, me) => {
    const t = T(c, p), people = p.people ?? t.people, moved = [...people].sort().join() !== [...t.people].sort().join(), on = c.cal.from(p.startOn && p.startOn > c.today ? p.startOn : c.today), off = people.find(i => !linkedOn(c.s.people[i], t.groupId, on));
    const os = free(c, t, S), bad = (p.alsoTargetIds || []).map(i => os.find(o => o.targetId === i)).find(o => !o || !o.ok);
    return {
      errors: [
        V.pos(p.left, 'left', '请填写返修工作量，须大于 0'),
        t.groupId && S.man(t.groupId) === '定人' && !people.length ? { field: 'people', text: '请选择返修人员' }
          : off ? { field: 'people', text: `${S.person(off)}届时不在${S.group(t.groupId)}，请重新选择` }
          : moved && !mayRun(c.s, t.groupId, me) ? { field: 'people', text: `更换返修人员由${S.group(t.groupId)}的组长办理` } : null,
        p.ratio === undefined || p.ratio === null ? null : V.ratio(p.ratio),
        V.date(p.startOn, 'startOn', '请选择返修开始日期'),
        p.startOn && p.startOn < c.today ? { field: 'startOn', text: '返修开始日期不能早于今日' } : null,
        bad !== undefined ? { field: 'alsoTargetIds', text: bad ? `${bad.name}：${bad.reason}` : '只能选择共用该任务的交付目标' } : null
      ]
    };
  },
  run: x => {
    const t = T(x, x.p), s = x.s, p = x.p, S = x.S, os = free(x.c, x.c.s.tasks[t.id], S);
    t.pd = t.left = p.left;
    t.startOn = p.startOn;
    t.ratio = p.ratio || t.ratio;
    if (p.people?.length) {
      const add = p.people.filter(i => !t.people.includes(i));
      Object.assign(t, { people: B.uniq(p.people), count: B.uniq(p.people).length, ownerId: t.ownerId && p.people.includes(t.ownerId) ? t.ownerId : p.people[0] });
      x.tell(add, `由你负责返修：${S.taskFull(t.id)}，${S.date(p.startOn)}开始`, link(t), `处理“${S.task(t.id)}”的返修`);
    }
    t.by = x.by;
    if (p.startOn === x.today) {
      t.state = '进行中';
      t.startedOn = x.today;
      t.leftFrom = x.today;
      t.segs = [seg(t, x.today)];
    } else t.state = '等开始';
    const all = B.uniq(p.alsoTargetIds || []);
    for (const id of all) {
      const o = os.find(k => k.targetId === id);
      if (o) carry(x, t, o, p.retest || {}, all);
    }
    x.focus = t.people;
    x.link = link(t);
    x.after((c, S1) => {
      const i = c.task[t.id];
      t.plan = { start: i.start, end: i.end };
      t.firstPlan = t.firstPlan || Object.assign({}, t.plan);
      x.title = `已确认返修安排：${S1.task(t.id)}，${S1.range(i.start, i.end)}`;
      const ks = testsAfter(s, t);
      if (ks.length) x.line(`返修后复测：${ks.map(k => `${S1.owner(k)}，${S1.range(c.task[k.id].start, c.task[k.id].end)}`).join('；')}`);
    });
    x.log('task', t.id, `确认返修安排：${B.num(p.left)} 人天，每天投入 ${t.ratio}%，${S.date(p.startOn)}开始`, { demandId: t.demandId });
    x.tell(testsAfter(s, t).map(k => boss(s, k)), `返修安排已确认：${S.task(t.id)}，${S.date(p.startOn)}开始。完成后将通知复测`, link(t));
  },
});
