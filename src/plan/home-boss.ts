// 管火车的人的首页：每列火车每一班现在怎样，今天要跟进哪几件。
// 只有一份“行”：格子、班次详情、页签上的数、今日编号都从行里取，不另算一套。日子、办法还是 coord、helper 那一份。
import * as B from './base.ts';
import { home as homeOf, laden, type Item } from './home.ts';
import { calc, calcWith, isOpen } from './calc.ts';
import { sayer, sp, type Risk, type Say, type Tone } from './say.ts';
import { homesOn, isHead } from './crew.ts';
import { act, assigners, btn as cbBtn, runs, type Btn } from './act.ts';
import { flying as cbFlying, noMaps, AHEAD } from './act-version.ts';
import { exec } from './act-exec.ts';
import { fullOwners } from './act-team.ts';
import { askOf, askedFor, coord, helpAct, helper, pushes, unanswered, wantRow, wantsOf, type Coord, type Help, type Quiet, unsure } from './act-work.ts';
import { ahead, boardOf, coordRow, full as fullOf, look, nearSeal, once, targetsOn, wishIn, type Look } from './query.ts';
import { tightText } from './act-lend.ts';
import type { BusyItem, Calc, Stretch, Tight, Want } from './calc.ts';
import type { Day, Id, Link, Person, Shift, Target, Task } from './types.ts';

// 还没排进班次的，短句前面写明
const WAIT = '待排期：';
// 开发没做完的目标：还没分工的照实写
const undone = (S: Say, id: Id) => (w => (w.endsWith('待分工') ? w : '开发未完成'))(S.mergeWord(id));

type Kind = 'save'
  | 'one'
  | 'board'
  | 'late'
  | 'stale'
  | 'split'
  | 'staff'
  | 'over'
  | 'fix'
  | 'quiet'
  | 'wait'
  | 'full'
  | 'lack'
  | 'lag'
  | 'added'
  | 'risk'
  | 'rr'
  | 'merge'
  | 'plan'
  | 'far'
  | 'gap'
  | 'maps'
  | 'owner'
  | 'train';
/** 今天跟进、稍后我办、等其他人 */
export type Tab = 'today' | 'later' | 'wait';
/** 红：预计延期；黄：有风险；蓝：待安排或核实 */
export type Mark = 'bad' | 'warn' | 'open';
/** 一行直接影响的一个班次：在这一班上各有自己的颜色和短句 */
export interface Hit {
  shiftId: Id;
  mark: Mark;
  text: string;
  /** 同色里的先后 */
  k: number;
  aims: Id[];
  /** 班次详情里这一行的标题；和格子里的短句一样就没有 */
  name?: string;
  /** 哪天要 */
  on: Day;
}
/** 一行一件要跟进的事 */
export interface Row {
  id: string;
  kind: Kind;
  /** 来自哪几件旧事项 */
  from: string[];
  tab: Tab;
  /** 今天跟进里的第几件；别的页签是 0 */
  no: number;
  /** 今天跟进里分四档排 */
  step: number;
  mark: Mark;
  date: Day | null;
  /** 日子是什么：封版、发布、联调截止 */
  node: string;
  title: string;
  who: string;
  why: string;
  /** 点开以后多写的几句 */
  facts: string[];
  hits: Hit[];
  /** 用同一份工作、没受影响的班次：选中时画虚线，不计数 */
  near: { shiftId: Id; text: string }[];
  /** 直接影响的几班，按封版先后 */
  shifts: Id[];
  /** 只是候选的那几班，写明为什么不是原来那班 */
  cand: Record<Id, string>;
  /** 影响哪几个目标 */
  aims: Id[];
  act: Btn | null;
  /** 另一个动作 */
  also?: Btn | null;
  to: Link | null;
  toText?: string;
  /** 能看安排 */
  plan: boolean;
  /** 已经请过的：等今天的结果、哪天再看 */
  state: string;
  /** 页面上唯一的主按钮给它 */
  main?: boolean;
  /** 收成一行的几项，各有各的入口 */
  items?: Row[];
  ids?: Id[];
  target?: Id | null;
  task?: Id | null;
  tasks?: Id[];
  people?: Id[];
  by?: Day | null;
  late?: number;
  helper?: Help | null;
  waiting?: Quiet['groups'];
  word?: string;
  /** 只看这一班：标题、原因、按钮带的目标和任务都只含这一班的 */
  only?: Id;
  /** 缺人的每一段：哪几天、缺几人、哪几班在用 */
  segs?: { text: string; use: string }[];
  code?: string;
}
/** 写一行时给的；影响的几班没给就按目标归，封版日没给就按那几班的 */
type RowIn = Partial<Omit<Row, 'id' | 'kind' | 'from' | 'date' | 'cand' | 'hits' | 'shifts' | 'near' | 'mark' | 'no'>> & {
  title: string;
  tab: Tab;
  days?: Day[];
  hits?: (Hit | null)[];
  near?: readonly Id[];
  nearText?: (k: Id) => string;
  mark?: Mark;
  /** 在某一班里看时换成什么 */
  on?: (h: Hit) => Partial<Row>;
};
type Cell = 'merged' | 'check' | 'doing' | 'todo' | 'late';
/** 协调里的一条 */
type Co = ReturnType<typeof coordRow>;
/** 标题以外的一截；bad 是要标红的那截 */
const MARKS: Mark[] = ['bad', 'warn', 'open'];

// q.home 里属于管火车的那几件；兼任的人，别的事接在新首页下面
export const isBoss = (id: string) => /^(rel|board|seal|replan|coord|late|stale|quiet|wait|gap|merge|plan|risk|train):|^(maps|owner|notrain)$/.test(
  id
);

/* 等一天有没有代价：用同样多的投入，比今天开始和下一个工作日开始各剩多少余量。
   每天投入多少按今天开始、到截止日刚好够来算，向上取整。已经开工的，剩余量按现在的人逐日减；今天的进度更新过的，从下一个工作日算 */
export const leastPeople = (c: Calc, t: Task, by: Day) => {
  const S = sayer(c),
    on = t.state === '进行中',
    ready = on ? B.max(c.cal.from(c.today), t.leftFrom) : c.canStart(t),
    d1 = ready && c.cal.from(ready),
    pd = (d: Day) => (on ? c.leftNow(t, d) : t.retest ? t.left : t.pd) || 0,
    left = pd(d1 || c.today),
    dl = `${S.dueName(t)} ${S.date(by)}`,
    none = (left: number, text: string) => ({ left, days: [], room: [], cost: false, text: sp(text) });
  if (!left) return none(0, on ? '已到期，剩余工作量待更新' : '工作量待估，暂无法计算每天需要的投入');
  if (by < c.today) return none(left, `${dl}已过，增加人员也无法按期`);
  if (!d1 || S.stuck(t)) return none(left, `${S.waitDay(t) || '开始日期待定'}，暂无法计算每天需要的投入`);
  if (d1 > by) return none(left, `最早 ${S.date(d1)}可开始，已晚于${dl}`);
  const at = (d: Day) => (d > d1 ? d : d1),
    from = B.uniq([d1, at(c.cal.next(c.today))]),
    day = (d: Day) => (d === c.today ? '今天' : d === B.addDays(c.today, 1) ? '明天' : `${S.date(d)}`),
    days = from.filter(d => d <= by).map(d => ({ on: d, n: Math.max(1, Math.ceil(pd(d) / c.cal.count(d, by) - 1e-9)) })),
    n = days[0].n,
    room = from.map(d => Math.round((n * (d > by ? 0 : c.cal.count(d, by)) - pd(d)) * 100) / 100),
    say = (r: number) => (r > 0 ? `余 ${B.num(r)} 人天` : r < 0 ? `差 ${B.num(-r)} 人天` : '没有余量');
  return {
    left, days, room,
    cost: room.length > 1 && room[1] < room[0] && room[1] <= 0,
    // 截止日就是今天的，没有明天可比
    text: by === c.today ? sp(`剩 ${B.num(left)} 人天，今天要完成`) : sp(
      `剩 ${B.num(left)} 人天。${day(from[0])}起每天投入 ${n} 人天，${say(room[0])}${room.length > 1 ? `；${day(from[1])}起同样投入，${say(room[1])}` : ''}`
    )
  };
};

const build = (x: Look) => {
  // 只剩停用、没有未完成目标的，还是原来的首页
  const { s, c, S, me } = x,
    today = c.today,
    my = (id: Id | null) => runs(s, me, id),
    trains = B.list(s.trains).filter(t => t.status !== '归档' && my(t.id)),
    flying = (t: { id: Id }) => cbFlying(c, t.id).length;
  if (!trains.some(t => t.status !== '停用' || flying(t))) return null;
  const next = c.cal.next(today),
    ones = <T>(l: readonly (T | null | undefined | false | '')[]) => B.uniq(l.filter(Boolean) as T[]),
    seal = (id: Id) => c.shift[id].seal,
    bySeal = (l: readonly (Id | null | undefined | false)[]) => ones(l).sort(B.by(i => seal(i) + i)),
    T = (i: Id) => s.targets[i],
    name = (i: Id) => S.content(T(i).contentId),
    mine = (i: Id | null) => !!i && !!T(i) && my(T(i).trainId);
  const home = homeOf(me.id, 'all'),
    items = [...home.todo, ...home.watch].filter(i => isBoss(i.id)),
    has = new Map(items.map(i => [i.id, i])),
    of = (p: string) => items.filter(i => i.id.startsWith(`${p}:`)),
    tail = (i: { id: string }) => i.id.slice(i.id.indexOf(':') + 1);
  const missed = (t: Target, id: Id) => t.misses.some(m => m.shiftId === id),
    real = (i: Id): Id | null => {
      const g = T(i);
      return g.board ? g.board.shiftId
        : g.plan && !missed(g, g.plan) && !s.shifts[g.plan].released ? g.plan
        : (!g.plan && c.wantShift(i).shiftId) || null;
    };
  // 打开“排期”时预填的那一班，日期、班次、按钮都用它
  const slot = (i: Id): Id | null => act.form('plan.set', { items: [{ targetId: i }] }).vals.items[0].shiftId || c.target[i].earliest,
    at = (i: Id) => real(i) || slot(i);
  // 只是候选的那几班：没有一个目标真的计划、期望在这一班。写明原来是哪一班、为什么不算了
  const was = (i: Id, cut = '') => {
    const g = T(i), e = g.expect && g.expect.shiftId;
    return g.plan ? `原计划 ${S.no(g.plan)}${cut}已封版`
      : !e ? (c.wantShift(i).gone ? S.goneText(i) : '')
      : seal(e) < today ? `原期望 ${S.no(e)}${cut}已封版`
      : `期望 ${S.no(e)}`;
  };
  const candOf = (shifts: readonly Id[], aims: readonly Id[]): Record<Id, string> => Object.fromEntries(
    shifts.filter(k => aims.length && !aims.some(i => real(i) === k)).map(
      k => [k, sp(aims.filter(i => at(i) === k || aims.length === 1).map(i => was(i)).find(Boolean) || '尚未选定班次')]
    )
  );
  const no = (id: Id) => (/月班/.test(S.no(id)) ? S.shift(id, 'short') : S.no(id));
  const work = (t: Task) => S.subject(t).replace(/\s*·\s*/g, ' ');
  const btn = (type: string, payload: object, text?: string) => {
    const a = cbBtn(c, me, type, payload, text ? { label: text } : {});
    return a.ok ? a : null;
  },
    isLate = (i: Id) => c.live(T(i)) && !!T(i).plan && c.target[i].forecast !== T(i).plan,
    leads = (g: Id | null) => isHead(s, g, me.id),
    // 等谁分工：退回产品补充的是产品，指定了 SE 的是他，没指定的是 SE 组长
    seIs = (ds: readonly Id[]) => S.join(ones(ds.flatMap(d => (s.demands[d].back ? [s.demands[d].by] : S.seOf(d)))).map(S.person), 2) || 'SE 组',
    whoIs = (g: Id | null) => (n => (n ? `${S.group(g)} · ${n}` : S.group(g)))(S.leadNames(g));

  /* ---------- 看得见的班次：没发布的都算。过了发布日、一个目标都没有的，只在班次页标着（H-68） ---------- */
  const running = trains.filter(t => t.status !== '停用' || flying(t)),
    poolOf = new Map(
      running.map(t => [
        t.id,
        c.shiftsOf(t.id).filter(k => ahead(k) && (seal(k.id) >= today || c.shift[k.id].release > today || laden(c, k.id)))
          .sort(B.by(k => seal(k.id) + k.id))
      ])
    ),
    pool = new Set([...poolOf.values()].flat().map(k => k.id)),
    kids = (id: Id) => targetsOn(c, id).filter(
      t => (c.live(t) && t.plan === id && !missed(t, id)) || (t.board && !t.released && t.board.shiftId === id)
    );

  /* ---------- 行 ---------- */
  const rows: Row[] = [],
    used = new Set<string>(),
    cos = new Map<string, Coord>();
  const hit = (shiftId: Id | null | undefined, mark: Mark, k: number, text: string, aims: readonly Id[] = [], on?: Day | null): Hit | null =>
    shiftId ? { shiftId, mark, k, text: sp(text), aims: [...aims], on: on || seal(shiftId) } : null;
  const named = (h: Hit | null, f: ((text: string) => string) | null) => (h && f ? { ...h, name: f(h.text) } : h);
  // 几个目标分到各自那一班，一班一句
  const spread = (ids: readonly Id[], mark: Mark, k: number, text: (ids: Id[]) => string) =>
    bySeal(ids.map(at)).map(q => (l => hit(q, mark, k, text(l), l))(ids.filter(i => at(i) === q)));
  // 能按班分开办的：只留这一班的
  const solo = (h: Hit, o: Partial<Row>): Partial<Row> => ({ hits: [h], shifts: [h.shiftId], near: [], aims: h.aims, title: h.text, ...o }),
    // 几班一起办的，标题写清牵涉几班
    wide = (title: string, hits: readonly (Hit | null)[]) => (n => (n > 1 ? `${title}，涉及${n === 2 ? '两' : ` ${n} `}班` : title))(hits.filter(h => h && pool.has(h.shiftId)).length),
    parts = new Map<Row, (h: Hit) => Partial<Row>>(),
    serving = (tasks: readonly Id[], ids: readonly Id[]) => tasks.filter(i => s.tasks[i].serves.some(k => ids.includes(k))),
    // 没回复的几个组里，只留服务这几个目标的任务
    cutQuiet = (l: Quiet['groups'], ids: readonly Id[]) => l.map(g => ({ ...g, taskIds: serving(g.taskIds, ids) })).filter(g => g.taskIds.length);
  const sum = (ids: readonly Id[], one: string) => (ids.length > 1 ? `${ids.length} 个目标${one}` : `${name(ids[0])}${one}`);
  const put = (kind: Kind, id: string, from: readonly string[], { days: given, hits: raw = [], near = [], nearText, on, ...o }: RowIn) => {
    from.forEach(i => used.add(i));
    const hits = raw.flatMap(h => (h && pool.has(h.shiftId) ? [h] : [])).sort(B.by(h => seal(h.shiftId) + h.shiftId)),
      shifts = hits.map(h => h.shiftId),
      days = ones(given || hits.map(h => seal(h.shiftId))),
      date = B.min(days),
      what = o.node || '封版',
      past = !!date && date < today,
      row: Row = Object.assign(
        {
          id, kind, no: 0, step: 3, date,
          who: '由我处理', why: '', facts: [], act: null, to: null, plan: false, state: '', aims: [], from: [...from],
          mark: MARKS[Math.min(...hits.map(h => MARKS.indexOf(h.mark)), 2)]
        },
        o,
        {
          hits, shifts,
          near: bySeal(near).filter(k => pool.has(k) && !shifts.includes(k)).map(shiftId => ({ shiftId, text: sp(nearText?.(shiftId) || '') })),
          cand: candOf(shifts, o.aims || []),
          node: !date ? '' : past ? `${what}，已过` : days.length > 1 ? `最早${what}` : /封版|发布|缺人|开始/.test(what) ? what : `${what}截止`,
          title: sp(o.title),
          why: sp(o.why || '')
        }
      );
    rows.push(row);
    if (on) parts.set(row, on);
    return row;
  };
  const olds = unanswered(c, my),
    quietOf = (d: Id) => olds.find(q => q.demandId === d),
    daysOf = (l: Quiet['groups']) => B.daysBetween(B.min(l.map(g => g.on))!, today),
    noReply = (l: Quiet['groups']) => (l.length ? sp(`${l.length > 1 ? `${l.length} 个组` : l[0].name} ${daysOf(l)} 天未回复`) : '');

  // 需求还没关联 RR 的不能确认上车
  const noRR = (ts: readonly Target[]) => ts.filter(t => !t.board && c.demandOf(t.id).kind === '需求' && !c.demandOf(t.id).rr);

  // 请过以后：今天必须有结果的留在今天，其余下一个工作日再看
  const asked = (t: Task | null) => {
    const a = t?.asks.findLast(askedFor(s, t, me));   // 别的火车的经理请的是他要的日子，不算我请过
    return a && today < c.cal.next(a.on) && (askOf(c, t!) || !t!.reply) ? a : null;
  },
    askedText = (t: Task, stay: boolean) => (a => (
      a ? `。${a.by === me.id ? '已' : `${S.person(a.by)}已`}${S.askWord(a, t.groupId ? S.group(t.groupId) : '')}${stay ? '，今天没有结果就调整班次' : ''}` : ''
    ))(asked(t)),
    shutNow = (ids: readonly Id[]) => ids.map(at).some(k => !!k && (seal(k) === today || c.shift[k].release === today));

  /* ---- 封版、发布到点的 ---- */
  const boarded = new Set<Id>();
  for (const i of of('rel')) {
    const id = tail(i), on = c.shift[id].release;
    put('board', i.id, [i.id], {
      tab: 'today',
      step: 2,
      days: [on],
      node: '发布',
      title: `确认 ${S.shift(id, 'short')} 发布`,
      why: on < today ? `原定 ${S.date(on)}发布，尚未确认` : '计划今天发布，发布后请确认',
      hits: [hit(id, 'open', 0, '待确认发布', [], on)],
      act: btn('shift.release', { shiftId: id })
    });
  }
  for (const i of of('board')) {
    const id = tail(i),
      ts = boardOf(c, id),
      bad = ts.filter(t => !c.codeIn(t) && !S.devDone(t.id)),
      one = ts.length === 1 && bad.length === 1 && ts[0].id,
      day = seal(id) === today,
      shut = day ? '今天封版' : `已于 ${S.date(seal(id))}封版`,
      rr = noRR(ts).length;
    ts.forEach(t => boarded.add(t.id));
    const wait = cutQuiet(olds.flatMap(q => q.groups.filter(g => g.old)), ts.map(t => t.id)),
      quiet = wait.length ? `，${noReply(wait.filter((g, i) => wait.findIndex(k => k.groupId === g.groupId) === i))}` : '';
    if (day && c.cal.isWork(today))
      for (const t of ts) {
        const h = canSave(t.id);
        if (h)
          put('save', `save:${t.id}`, [i.id], {
            tab: 'today',
            step: asked(h.t) ? 4 : 1,
            days: [today],
            title: `协调${name(t.id)}`,
            why: `今天封版，按现在的安排 ${S.date(c.task[h.t.id].end)}才完成${askedText(h.t, true) || `。${h.helper.all}，今天可以完成`}`,
            state: asked(h.t) ? '等今天的结果' : '',
            who: whoIs(h.t.groupId),
            hits: [hit(id, 'bad', 0, `${name(t.id)}预计晚 ${B.daysBetween(today, c.task[h.t.id].end!)} 天`, [t.id], today)],
            plan: true,
            target: t.id,
            task: h.t.id,
            helper: h.helper
          });
      }
    const n = [
      [ts.filter(c.codeIn).length, '已合入'], [ts.filter(t => !c.codeIn(t) && S.devDone(t.id)).length, '合入待确认'], [bad.length, '开发未完成']
    ].filter(k => k[0]).map(([n, w]) => `${n} 个${w}`);
    put(one ? 'one' : 'board', i.id, [i.id], {
      tab: 'today',
      step: 2,
      title: `确认 ${S.shift(id, 'short')} 上车`,
      why: one
        ? `${shut}，${name(one)}${undone(S, one)}${quiet}。请确认是否随本班上车`
        : `${shut}，${ts.length} 个目标中 ${n.join('，')}${rr ? `；${rr} 个未关联 RR` : ''}${quiet}`,
      hits: [
        named(hit(
          id,
          bad.length ? 'bad' : 'open',
          bad.length ? .5 : 0,
          one ? `${name(one)}${undone(S, one)}` : bad.length ? `${bad.length} 个目标开发未完成` : `${ts.length} 个目标待确认上车`,
          ts.map(t => t.id)
        ), bad.length ? k => `确认上车：${k}` : null)
      ],
      plan: !!one,
      target: one || null,
      waiting: wait,
      // 点开是逐个选上车、不上车
      act: one ? null : btn('shift.board', { shiftId: id }, bad.length ? '逐个确认' : undefined)
    });
  }
  function canSave(id: Id): { t: Task; helper: Help } | null {
    const bad = c.work(id).filter(k => isOpen(k) && k.phase !== '测试' && !(c.task[k.id].end && c.task[k.id].end! <= today && !c.guessy(k))),
      t = bad[0];
    if (c.codeIn(T(id)) || bad.length !== 1 || !(['进行中', '等开始'].includes(t.state) || c.said(t))) return null;
    const h = helper(c, t, today);
    return h && { t, helper: h };
  }
  for (const i of of('replan')) {
    const id = tail(i), ts = (i.act!.payload as { items: { targetId: Id }[] }).items.map(k => k.targetId);
    const to = (l: readonly Id[]) => btn('plan.set', { items: l.map(targetId => ({ targetId })) }, '调整计划');
    put('board', i.id, [i.id], {
      tab: 'today',
      step: 2,
      title: `${ts.length > 1 ? `${ts.length} 个目标` : name(ts[0])}待定后续班次`,
      why: `未随 ${no(id)} 上车`,
      aims: ts,
      hits: spread(ts, 'open', 0, l => sum(l, `未随 ${no(id)} 上车，待定班次`)),
      act: to(ts),
      on: h => solo(h, { act: to(h.aims) })
    });
  }

  /* ---- 预计延期的：都追到根上那项没完成的任务，一项任务一行，各班各写影响 ---- */
  interface Late { t: Task | null; from: string[]; miss: Map<Id, Want> }
  const lates = new Map<string, Late>(),
    lateOn = (key: string, t: Task | null, w: Want, from: readonly string[]) => {
      const l = B.ensure(lates, key, (): Late => ({ t, from: [], miss: new Map() })), had = l.miss.get(w.targetId!);
      l.from.push(...from.filter(i => has.has(i)));
      if (!had || had.late < w.late) l.miss.set(w.targetId!, w);
    },
    // 一直追到没有别人挡着的那项
    roots = (t: Task, seen: Id[] = []): Task[] => {
      const up = ones(t.serves.filter(i => T(i)).flatMap(i => c.depsOf(i)))
        .filter(n => n.blockTaskIds.includes(t.id))
        .flatMap(c.upTasks)
        .filter(k => isOpen(k) && !!k.groupId && ![t.id, ...seen].includes(k.id) && pushes(c, k, t));
      return up.length ? ones(up.flatMap(k => roots(k, [...seen, t.id]))) : [t];
    };
  for (const r of coord(c).filter(r => r.id.startsWith('coord:') && r.trainIds.some(my)))
    for (const w of r.miss.filter(w => mine(w.targetId))) lateOn(r.id, r.t, w, [r.id]);
  for (const g of B.list(s.targets).filter(g => my(g.trainId) && isLate(g.id) && !c.codeIn(g) && seal(g.plan!) > today && !missed(g, g.plan!))) {
    const from = [`late:${g.id}`],
      want = (by: Day | null, end: Day | null, late: number): Want => ({ targetId: g.id, shiftId: g.plan, basis: '计划', by, end, ok: false, late }),
      causes = S.causes(g.id, g.plan!),
      had = () => [...lates.values()].some(l => l.miss.has(g.id));
    for (const k of causes.filter(k => k.code === '对方晚')) {
      const l = c.link(k.linkId)!, n = B.pick(s.needs, l.needId);
      if (!n) continue;
      const open = l.taskIds.map(i => s.tasks[i]).filter(t => isOpen(t) && t.groupId),
        end = (t: Task) => c.endOf(t) || '9',
        late = open.filter(t => end(t) > l.by!),
        up = (late.length ? late : open).filter((t, _, all) => !all.some(q => t.after.includes(q.id)));
      for (const t of ones(up.flatMap(t => roots(t))))
        lateOn(`coord:${t.id}`, t, want(l.by, c.endOf(t), Math.max(l.lateDays, up.includes(t) && c.endOf(t) ? B.daysBetween(l.by!, c.endOf(t)!) : 0)), from);
      if (!up.length) lateOn(from[0], null, want(l.by, l.ready, l.lateDays), from);
      // 自己的任务只是被它推晚的，不另算一项
      else
        for (const [key, q] of lates)
          if (q.t && q.miss.has(g.id) && n.blockTaskIds.includes(q.t.id) && up.some(t => pushes(c, t, q.t!))) {
            q.miss.delete(g.id);
            const to = lates.get(`coord:${roots(up[0])[0].id}`)!;
            if (!q.miss.size) {
              to.from.push(...q.from);
              lates.delete(key);
            }
          }
    }
    if (had()) continue;
    const k = causes.find(k => k.taskIds?.some(i => isOpen(s.tasks[i]) && s.tasks[i].groupId)),
      t = k && s.tasks[k.taskIds!.find(i => isOpen(s.tasks[i]))!];
    if (t) lateOn(`coord:${t.id}`, t, want(c.needsOf(t).find(w => w.targetId === g.id)?.by || null, c.endOf(t), k!.late || 0), from);
    else lateOn(from[0], null, want(null, null, 0), from);
  }
  // 下一个工作日不是明天的，写日期
  const nextIs = next === B.addDays(today, 1) ? '明天' : ` ${S.date(next)}`;
  let later: Calc | null = null;
  const tomorrow = () => (later ||= calc(Object.assign({}, s, { today: next })));
  const POINT: Record<string, string> = { 设计: '完成设计', 测试: '完成测试' };
  for (const [id, { t, from, miss }] of lates) {
    const wants = [...miss.values()].sort(B.by(w => w.by || '9')),
      ids = wants.map(w => w.targetId!),
      a = asked(t),
      on = !!t && (t.reply !== null || t.state !== '等分配'),
      // 这几个目标要的日子，和等一天有没有代价
      dates = (l: readonly Want[]) => {
        const bys = ones(l.map(w => w.by)), live = bys.filter(d => d >= today), paces = t && on ? live.map(d => leastPeople(c, t, d)).filter(p => p.cost) : [];
        return { bys, by: live[0] || bys[0] || null, paces, short: paces.some(p => p.room[1] < 0) };
      },
      { bys, by, paces, short } = dates(wants),
      n = Math.max(...wants.map(w => w.late)),
      h = t && by && on ? helper(c, t, by) : null,
      hurry = !!h && !helper(tomorrow(), tomorrow().s.tasks[t!.id], by!),
      gone = hurry || short,
      // 今天就要处理：等一天有代价；请过的，今天必须有结果
      press = ({ by: d, paces, short }: ReturnType<typeof dates>, ids: readonly Id[]) => (
        a ? (!!d && d <= today) || (hurry && d === by) || short || shutNow(ids) : (hurry && d === by) || paces.length > 0
      ),
      now = press({ bys, by, paces, short }, ids),
      stay = !!a && now,
      groups = bySeal(ids.map(at)).map(k => (l => ({ k, now: press(dates(l), l.map(w => w.targetId!)) }))(wants.filter(w => at(w.targetId!) === k))),
      test = t?.phase === '测试',
      what = t ? work(t) : name(ids[0]),
      day = (d: Day | null) => (d ? S.date(d) : '待定');
    const links = t ? c.linksOfTask(t.id).map(l => l.targetId) : [],
      fine = t ? c.needsOf(t).filter(w => w.targetId && mine(w.targetId) && !miss.has(w.targetId) && c.live(T(w.targetId))) : [];
    const end = t ? c.endOf(t) : wants[0].end,
      point = t ? POINT[S.point(t)] || S.point(t) : '就绪',
      // 同一个月的只写哪一日
      near1 = (d: Day, by: Day | null) => (by && d.slice(0, 7) === by.slice(0, 7) ? `${+d.slice(8)} 日` : S.date(d)),
      said = (by: Day | null) => (
        !end ? '' : t && S.byLead(t) ? `，组长回复 ${near1(end, by)}${S.can(t)}`
          : by && by >= today && end > by ? `，按现在的安排 ${near1(end, by)}才完成`
          : `，预计 ${near1(end, by)}完成`
      );
    const stateOf = !a ? '' : stay ? '等今天的结果' : `${day(next)}再看`;
    // 没有试算过的办法，只写事实和要做的取舍，不说赶得及
    const tell = (l: readonly Want[], { by, paces, short }: Pick<ReturnType<typeof dates>, 'by' | 'paces' | 'short'>, hurry: boolean, stay: boolean) => {
      const left = t && on ? leastPeople(c, t, by || today) : null, rest = left?.left ? `，还剩 ${B.num(left.left)} 人天` : '';
      const why = !by ? S.lateWhy(l[0].targetId!)
        : by < today ? `${day(by)}${point}截止，已过${said(by)}。请调整班次或重新安排`
        : by === today && !h && !a && !paces.length && left?.left && t!.leftFrom && t!.leftFrom > today ? `今天要${point}。今天已更新进度，剩 ${B.num(left.left)} 人天，下个工作日再看`
        : by === today && !h && !a ? `今天要${point}${rest}，请协调支援或调整安排`
        : `${by === today ? '今天' : day(by)}要${point}${said(by)}${h || a || !paces.length ? '' : rest}`;
      const wait = !by || by < today || a ? ''
        : h ? `。${h.all}可以按期${hurry ? `，推到${nextIs}就没有这个办法了` : ''}`
        : by === today ? ''
        : short ? `。今天不协调，${nextIs.trim()}起同样的投入就不够了`
        : paces.length ? `。今天不协调，${nextIs.trim()}起就没有余量了`
        : '';
      return `${why}${wait}${t ? askedText(t, stay) : ''}`;
    };
    const waiting = ones(ids.map(i => c.demandOf(i).id)).flatMap(d => quietOf(d)?.groups || []);
    cos.set(id, {
      id, kind: '做晚了', taskId: t?.id || null, t, miss: wants, fine, also: [], end,
      ask: t && askOf(c, t),
      planned: ids.every(i => T(i).plan), tone: 'bad', targetIds: ids, title: '', why: '',
      trainIds: ones(ids.map(i => T(i).trainId)),
      ...((r => r && { kind: r.kind, also: r.also })(coord(c).find(r => r.id === id)))
    });
    put('late', id, ones(from), {
      tab: now ? 'today' : a ? 'wait' : 'later',
      step: a ? 4 : gone ? 1 : 1.5,
      days: bys.length ? bys : undefined,
      node: by ? S.point(t!) || '就绪' : '封版',
      title: `协调${what}${test ? '测试' : ''}`,
      why: tell(wants, { by, paces, short }, hurry, stay),
      who: t ? whoIs(t.groupId) : '由我处理',
      aims: ids,
      ids,
      hits: bySeal(ids.map(at)).map(k => {
        const l = wants.filter(w => at(w.targetId!) === k),
          late = Math.max(...l.map(w => w.late)),
          bad = l.some(w => isLate(w.targetId!));
        return hit(
          k,
          bad ? 'bad' : 'warn',
          bad ? (test ? 1 : 0) : 2,
          // 还没排进班次的，和排了又延期的分开
          late ? `${l.every(w => !T(w.targetId!).plan) ? WAIT : ''}${t ? what : `${what}的依赖项`}${test ? '测试' : ''}晚 ${late} 天` : `${name(l[0].targetId!)}预计延期`,
          l.map(w => w.targetId!),
          B.min(l.map(w => w.by))
        );
      }),
      near: ones([...fine.map(w => w.targetId!), ...links.filter(i => mine(i) && !miss.has(i) && c.live(T(i)))]).map(at).filter(k => !!k) as Id[],
      nearText: () => `${what}也用于这一班，不受影响`,
      plan: true,
      task: t && t.id,
      by,
      late: n,
      helper: h,
      waiting,
      state: stateOf,
      // 同一项工作不拆：办法还是那几种，日子和改班只说这一班的
      on: x => {
        const l = wants.filter(w => x.aims.includes(w.targetId!)), d = dates(l), first = wants.find(w => w.by === by),
          // 这一班自己不急的，先写是哪一班让它进的今天
          due = now && !press(d, x.aims) ? groups.find(g => g.now)?.k : null;
        return {
          aims: x.aims,
          why: sp(`${due ? `因 ${S.shift(due, 'short')} 今天跟进。` : ''}${tell(l, d, hurry && d.by === by, stay && !due)}`),
          facts: by && d.by !== by && first ? [sp(`${S.shift(at(first.targetId!)!, 'short')} 要得更早，${day(by)}要${point}，请求按这一天发送`)] : [],
          waiting: cutQuiet(waiting, x.aims)
        };
      }
    });
  }
  // 组长答的就绪日过了，人还没定
  for (const r of coord(c).filter(r => r.kind === '过期')) {
    const t = r.t!,
      // 直接用它的，和经依赖等它的
      wants = wantsOf(c, t).filter(w => mine(w.targetId) && c.live(T(w.targetId!))),
      ids = ones([...r.targetIds.filter(mine), ...wants.map(w => w.targetId)]),
      by = B.min(wants.map(w => w.by)),
      a = asked(t),
      stay = !!a && ((!!by && by <= today) || shutNow(ids)),
      waiting = ones(ids.map(i => c.demandOf(i).id)).flatMap(d => quietOf(d)?.groups || []);
    if (!ids.length) continue;
    cos.set(r.id, r);
    put('stale', r.id, [r.id], {
      tab: a ? (stay ? 'today' : 'wait') : by && by <= next ? 'today' : 'wait',
      step: a ? 4 : 3,
      days: [c.stale(t) as Day],
      node: '就绪',
      title: `协调${work(t)}`,
      why: `回复的就绪日 ${S.date(c.stale(t))}已过，尚未${S.assign(t.groupId)}${askedText(t, false)}`,
      who: whoIs(t.groupId),
      aims: ids,
      ids,
      hits: bySeal(ids.map(at)).map(k => {
        const l = ids.filter(i => at(i) === k);
        return hit(k, l.some(isLate) ? 'bad' : 'warn', 0, `${work(t)}回复的就绪日已过`, l, B.min(wants.filter(w => l.includes(w.targetId!)).map(w => w.by)));
      }),
      plan: true,
      task: t.id,
      by,
      late: 0,
      waiting,
      state: !a ? '' : stay ? '等今天的结果' : `${S.date(next)}再看`,
      on: h => ({ aims: h.aims, date: c.stale(t), waiting: cutQuiet(waiting, h.aims) })
    });
  }
  const inLate = new Set(rows.map(r => r.task));

  /* ---- 没分工的：一条需求一行，找存下它的那位 SE ---- */
  const flown = (i: Id) => mine(i) && c.live(T(i)),
    free = B.list(s.tasks).filter(t => c.loose(t) && t.serves.some(flown)),
    isSE = (p: Person | undefined) => !!p && p.roles.some(r => ['SE', 'SE 组长'].includes(r)),
    splitTab = (by: Day | null): Tab => (by && by <= next ? 'today' : isSE(me) ? 'later' : 'wait'),
    soonMark = (by: Day | null): Mark => (by && by <= next ? 'warn' : 'open');
  for (const d of ones(free.map(t => t.demandId))) {
    const l = free.filter(t => t.demandId === d).sort(B.by(t => c.wantBy(t) || '9')),
      ids = ones(l.flatMap(t => t.serves)).filter(flown),
      wants = l.flatMap(t => c.needsOf(t)).filter(w => w.targetId && ids.includes(w.targetId)),
      bys = ones(wants.map(w => w.by)),
      by = B.min(bys),
      node = ones(l.map(S.point)),
      back = l.some(t => S.hand(t).code === '退回'),
      some = (g: readonly Id[]) => l.filter(t => t.serves.some(i => g.includes(i))),
      whatOf = (l: Task[]) => `${s.demands[d].name}：${S.unsplit(l)}`,
      to = (l: Task[]) => btn('work.split', { demandId: d, taskId: l[0].id }, isSE(me) ? '分工' : '看分工'),
      what = whatOf(l);
    put('split', `split:${d}`, [`split:${d}`, ...ids.filter(i => S.added(i)).map(i => `risk:${i}`)], {
      tab: splitTab(by),
      days: bys.length ? bys : undefined,
      node: by ? (node.length > 1 ? '就绪' : node[0]) : '封版',
      title: what,
      why: by ? `${S.date(by)}前须就绪，分工后才能估算完成日期` : '分工后才能估算完成日期',
      who: s.demands[d].seId ? seIs([d]) : S.join(ones(l.map(t => (isSE(B.pick(s.people, t.by)) ? S.person(t.by) : seIs([d])))), 2),
      aims: ids,
      hits: bySeal(ids.map(at)).map(k => {
        const g = ids.filter(i => at(i) === k), b = B.min(wants.filter(w => g.includes(w.targetId!)).map(w => w.by));
        return hit(k, back ? 'warn' : soonMark(b), back ? 0 : b && b <= next ? 2 : 0, whatOf(some(g)), g, b);
      }),
      act: to(l),
      on: h => solo(h, { act: to(some(h.aims)) })
    });
  }
  const bare = B.list(s.targets).filter(t => c.live(t) && my(t.trainId) && !t.merged && !c.split(t.id) && !boarded.has(t.id)).map(t => t.id),
    dueOf = (i: Id) => (k => (k ? seal(k) : null))(real(i));
  for (const l of [bare.filter(i => splitTab(dueOf(i)) === 'today'), bare.filter(i => splitTab(dueOf(i)) !== 'today')].filter(l => l.length)) {
    const now = splitTab(dueOf(l[0])), many = l.length > 1,
      to = (l: readonly Id[]) => (l.length > 1 ? null : btn('work.split', { demandId: c.demandOf(l[0]).id, contentId: T(l[0]).contentId }, isSE(me) ? '分工' : '看分工'));
    put('split', now === 'today' ? 'bare:today' : 'bare', ones(l.map(i => `split:${c.demandOf(i).id}`)), {
      tab: now,
      title: `${many ? `${l.length} 个目标` : S.target(l[0])}${S.bare(...l)}`,
      why: '分工后才能估算完成日期',
      who: seIs(ones(l.map(i => c.demandOf(i).id))),
      aims: l,
      ids: l,
      hits: bySeal(l.map(at)).map(k => {
        const g = l.filter(i => at(i) === k), due = g.map(dueOf).find(d => d && d <= next) || null;
        return hit(k, soonMark(due), due ? 2 : 0, sum(g, S.bare(...g)), g);
      }),
      word: isSE(me) ? '分工' : '看分工',
      plan: many,
      act: to(l),
      on: h => solo(h, { ids: h.aims, who: seIs(ones(h.aims.map(i => c.demandOf(i).id))), plan: h.aims.length > 1, act: to(h.aims) })
    });
  }

  /* ---- 接管时登记了原组、还没核实投入的：合成一条，算不出能不能按期，也不当成不占人 ---- */
  const had = c.open().filter(t => unsure(t) && t.serves.some(mine));
  if (had.length) {
    const ids = ones(had.flatMap(t => t.serves.filter(mine))), gs = ones(had.map(t => t.groupId)), of = (l: readonly Id[]) => had.filter(t => t.serves.some(i => l.includes(i)));
    put('wait', 'wait:had', [], {
      tab: 'wait',
      title: `${had.length} 项已登记工作的投入待核实`,
      why: '原组已确定，剩余工作量和人员尚未核实，当前人力占用未包含这些工作',
      who: gs.length > 1 ? `${S.join(gs.map(g => S.group(g)), 2)}${gs.length > 2 ? '组' : ''}的组长` : whoIs(gs[0]),
      aims: ids,
      ids,
      hits: bySeal(ids.map(at)).map(k => (g => hit(k, 'warn', 1, `${of(g).length} 项投入待核实`, g))(ids.filter(i => at(i) === k))),
      act: (g => (g ? btn('work.check', { groupId: g }) : null))(gs.find(g => assigners(s, g).includes(me.id))),
      to: gs.length === 1 ? { kind: 'group', id: gs[0] } : { page: 'team', params: {} },
      toText: '看各组'
    });
  }

  /* ---- 接了单、没分人的：一个人全天做，从下一个工作日起，正好到截止日的黄，还有余量的蓝，已经不够的进今天。
     只看排进班次的目标；前一步也没分人的，跟着前一步写，它自己更急才单列 ---- */
  const unstaffed = c.open().filter(t => t.state === '等分配' && S.hand(t).code === '等定人' && !inLate.has(t.id)).flatMap(t => {
    const ids = t.serves.filter(i => flown(i) && T(i).plan && !c.codeIn(T(i)) && !boarded.has(i));
    if (!ids.length) return [];
    const wants = c.needsOf(t).filter(w => w.targetId && ids.includes(w.targetId)),
      from = B.max(next, c.canStart(t)),
      due = (l: readonly Id[]) => B.min(wants.filter(w => l.includes(w.targetId!)).map(w => w.by)),
      // 做到截止日还余几天；工作量没估、截止日没定的算不出
      room = (d: Day | null) => (!d ? null : d < next ? -1 : !t.pd || !from ? null : (from > d ? 0 : c.cal.count(from, d)) - Math.ceil(t.pd)),
      warn = (d: Day | null) => (r => (r !== null && r <= 0) || (!!d && d <= next && (!t.pd || !t.reply?.readyOn)))(room(d));
    // 已经预计延期的，原因在那一行里，不为它再催分人
    const fresh = ids.filter(i => !isLate(i));
    const over = (l: readonly Id[]) => (room(due(l.filter(i => fresh.includes(i)))) ?? 0) < 0;
    return [{ t, ids, wants, due, warn, over, risky: fresh.some(i => warn(due([i]))) }];
  });
  const behind = (id: Id): typeof unstaffed => unstaffed.filter(q => q.t.after.includes(id) && !q.risky).flatMap(q => [q, ...behind(q.t.id)]);
  for (const { t, ids, wants, due, warn, over: overOf, risky } of unstaffed) {
    if (!risky && unstaffed.some(q => t.after.includes(q.t.id))) continue;
    const own = leads(t.groupId), word = S.toAssign(t.groupId), rest = behind(t.id), over = overOf(ids);
    const whyOf = (l: readonly Id[], by = due(l)) => [
      by ? `${S.date(by)}要${POINT[S.point(t)] || S.point(t)}` : '截止日待定',
      t.pd ? `工作量 ${B.num(t.pd)} 人天` : '工作量待估',
      c.said(t) ? `组长回复 ${S.date(c.said(t))}${S.can(t)}` : ''
    ].filter(Boolean).join('，')
      + `${overOf(l) ? `。${nextIs.trim()}起一人全天投入也无法按期，请协调人员` : own ? '' : '。由组长安排'}${rest.length ? `。后面的${S.join(ones(rest.map(q => q.t.phase)), 2)}也${word}` : ''}`;
    put('staff', `staff:${t.id}`, [], {
      tab: over ? 'today' : own ? 'later' : 'wait',
      days: ones(wants.map(w => w.by)),
      node: S.point(t),
      title: `${S.task(t.id)}${word}`,
      why: whyOf(ids),
      who: whoIs(t.groupId),
      aims: ids,
      ids,
      hits: bySeal(ids.map(at)).map(k => {
        const g = ids.filter(i => at(i) === k), d = due(g), risk = warn(due(g.filter(i => !isLate(i))));
        return hit(k, risk ? 'warn' : 'open', risk ? 0 : 1, `${work(t)}${t.phase === '测试' ? '测试' : ''}${word}`, g, d);
      }),
      task: t.id,
      act: over || own ? btn('task.assign', { taskId: t.id }) : null,
      to: { kind: 'task', id: t.id },
      toText: '看进展',
      on: h => {
        const k = over && !overOf(h.aims) && bySeal(ids.map(at)).find(k => overOf(ids.filter(i => at(i) === k)));
        return { aims: h.aims, why: sp(`${k ? `因 ${S.shift(k, 'short')} 今天跟进。` : ''}${whyOf(h.aims)}`) };
      }
    });
  }

  /* ---- 排多了的人：手上有我管的火车的活没完成就算，目标合入了、上车了也一样，直到发布 ---- */
  const flies = (g: Target | undefined) => !!g && !g.withdrawn && !g.released && my(g.trainId),
    goals = (t: Task) => t.serves.filter(i => flies(T(i)));
  const workIn = (p: Id, o: Stretch) => ones(c.cal.range(o.from, o.to).flatMap(d => c.pday(p, d).items.map(i => i.taskId)))
    .map(i => s.tasks[i])
    .filter(t => isOpen(t) && goals(t).length);
  // 手上没有任务、只是几班的全量测试凑到一起的：我管的、还没发布的那几班
  const fullIn = (o: Stretch) => (S.clash(o.last.items) ? bySeal(o.last.items.map(i => i.shiftId)).filter(k => pool.has(k)) : []);
  // 已经过去的工作日，连着今天往前数有几天实际超
  const streak = (p: Id) => {
    let n = 0;
    for (let d = c.cal.prev(today); c.pday(p, d).over > 0; d = c.cal.prev(d)) n++;
    return n;
  };
  // 本组谁在超的那几天有空余，接得下其中任何一项。只用占用做加减，说的是那几天，不是整项
  const spare = (p: Person, o: Stretch): Id[] => {
    const days = c.cal.range(B.max(o.from, today)!, o.to), items = days.flatMap(d => c.pday(p.id, d).items).filter(i => (i.taskId ? isOpen(s.tasks[i.taskId]) : i.shiftId));
    return ones(homesOn(p, today).flatMap(g => c.members(g).map(q => q.id))).filter(i => i !== p.id).map(i => s.people[i]).filter(q =>
      ones(items.map(i => i.taskId || i.shiftId)).some(t =>
        days.every(d => {
          const i = c.pday(p.id, d).items.find(i => (i.taskId || i.shiftId) === t), y = c.pday(q.id, d);
          return !i || (!y.leave && y.used + i.ratio <= y.cap);
        })
      )
    ).map(q => q.id);
  };
  /** 几个组的人，写他那几天排得最多的那个组 */
  const teamOf = (p: Person, o: Stretch): Id | null => {
    const l = homesOn(p, today);
    return l.slice().sort(B.by(g => -B.sum(o.last.items, i => (i.groupId === g ? i.ratio : 0))))[0] || null;
  };
  // 让出时间最先影响代码按期的那一班；其余只是关联
  const firstOf = (p: Id, o: Stretch) => {
    const l = workIn(p, o),
      ws = l.flatMap(t => {
        const dev = t.phase !== '测试';
        return goals(t).flatMap(i => {
          const k = at(i);
          return k && pool.has(k) ? [{ k, i, dev, by: c.needsOf(t).find(w => w.targetId === i)?.by || seal(k) }] : [];
        });
      }).sort(B.by(w => (w.dev ? 0 : 1) + w.by + seal(w.k)));
    const full = l.length ? [] : fullIn(o);
    return { k: ws[0]?.k || full[0] || null, all: ones([...ws.map(w => w.k), ...full]), aims: ones(l.flatMap(goals)) };
  };
  interface Loaded { p: Person; g: Id | null; o: Stretch; tab: Tab; span: string; note: string; own?: Item; free: Id[]; more: Stretch[] }
  const load = B.list(s.people).flatMap((p): Loaded[] => {
    const all = c.overs('person', p.id).filter(o => workIn(p.id, o).length || fullIn(o).length),
      now = all.find(o => o.from <= c.cal.from(today) && o.to >= today),
      o = now || all[0],
      own = [...home.todo, ...home.watch].find(i => i.id === `person:${p.id}` && i.act && i.act.ok !== false),
      eased = rows.find(r => r.helper?.out === p.id && r.helper.eased.length);
    if (!o) return [];
    if (own) used.add(own.id);
    if (eased) {   // 上面有一行的办法就是把他换下来，办了就不超，不再单列
      if (own) eased.from.push(own.id);
      return [];
    }
    const n = now ? streak(p.id) : 0, free = spare(p, o), g = teamOf(p, o), tab: Tab = now && (n >= 2 || !free.length) ? 'today' : homesOn(p, today).some(leads) ? 'later' : 'wait';
    return [{
      p, g, o, own, free, tab,
      // 后面还有几段也超的，照样写出来
      more: all.slice(all.indexOf(o) + 1),
      span: S.range(o.from, o.to),
      // 轮到我的写为什么轮到：已超几天，或者本组没有人能接。请假也一样
      note: `${o.last.leave ? '请假' : ''}${n >= 2 ? `，已超 ${n} 个工作日` : ''}${free.length ? `，本组有人有空余${tab === 'wait' ? '，请组长先调' : ''}` : '，本组这几天没有人能再接一项'}${(w => (w ? `。${o.n > 1 ? `共 ${o.n} 个工作日，` : ''}${w}` : ''))(S.clash(o.last.items))}`
    }];
  });
  const overWord = (q: Loaded) => (q.o.last.leave ? `${q.p.name}请假期间仍有 ${q.o.last.items.length} 项工作` : `${q.p.name} 已排 ${q.o.last.used}%`),
    busyDay = (q: Loaded) => sp(
      `${q.p.name} ${S.range(q.o.from, q.o.to)}：${q.o.last.items.slice().sort((a, b) => b.ratio - a.ratio).map(i => `${i.taskId ? S.taskFull(i.taskId) : i.shiftId ? `${S.shift(i.shiftId, 'short')} 的${i.kind}` : i.kind || '其他工作'} ${i.ratio}%`).join('、')}`
    ),
    packs = new Map<string, Loaded[]>();
  for (const q of load)
    B.ensure(packs, !q.g ? q.p.id : `${q.g}:${q.tab}:${q.o.last.leave ? 'leave' : q.o.from <= c.cal.from(today) ? 'now' : 'soon'}`, () => []).push(q);
  const whyOver = (l: Loaded[]) => {
    const q = l[0], over = (k: Loaded) => (k.o.last.leave ? '' : l.length > 1 ? '负载超限' : `超出 ${B.num(k.o.last.over)}%`), more = ones(l.flatMap(k => k.more).sort(B.by(o => o.from + o.to)).map(o => S.range(o.from, o.to)));
    return (l.length > 1 ? ones(l.map(k => k.note)).map((w, _, all) => (g => `${all.length > 1 ? `${S.people(g.map(k => k.p.id))} ` : ''}${S.join(ones(g.map(k => k.span)), 2)}${over(q)}${w}`)(l.filter(k => k.note === w).sort(B.by(k => k.o.from + k.o.to)))).join('；')
      : q.free.length && q.tab === 'today' ? `${q.span}${over(q)}${q.note.replace('，本组有人有空余', '')}。这几天${S.people(q.free.slice(0, 2))}有空余，接手要核对整段时间`
      : `${q.span}${over(q)}${q.note}`)
      + (more.length ? `。${more.slice(0, 2).join('、')}${more.length > 2 ? `等 ${more.length} 段` : ''}也会超限` : '');
  };
  for (const [key, l] of packs) {
    const q = l[0], many = l.length > 1, firsts = l.map(k => ({ q: k, ...firstOf(k.p.id, k.o) })),
      // 后面几段占着的班次
      rest = l.flatMap(q => q.more.map(o => ({ q, o, ...firstOf(q.p.id, o) }))),
      titleOf = (l: Loaded[]) => (l.length < 2 ? overWord(l[0]) : `${S.group(q.g)} ${l.length} 人${q.o.last.leave ? '请假期间仍有工作' : `负载超限，最高 ${Math.max(...l.map(k => k.o.last.used))}%`}`);
    put('over', `over:${many ? key : q.p.id}`, [], {
      tab: q.tab,
      title: titleOf(l),
      why: whyOver(l),
      facts: [
        ...l.map(busyDay),
        ...l.filter(k => k.free.length).map(k => sp(`${k.p.name}超限的这几天，${S.people(k.free)}有空余，接手要核对整段时间`))
      ],
      who: q.g ? whoIs(q.g) : '',
      people: l.map(k => k.p.id),
      aims: ones([...firsts, ...rest].flatMap(f => f.aims)),
      hits: bySeal(firsts.map(f => f.k)).map(k => {
        const on = firsts.filter(f => f.k === k);
        return hit(k, 'warn', on.some(f => !f.q.free.length && f.q.tab === 'today') ? 0 : 2, on.length > 1 ? `${on.length} 人${q.o.last.leave ? '请假期间仍有工作' : '负载超限'}` : overWord(on[0].q), ones(on.flatMap(f => f.aims)).filter(i => at(i) === k));
      }),
      near: [...firsts, ...rest].flatMap(f => f.all),
      nearText: k => firsts.some(f => f.all.includes(k)) ? `${many ? `${S.group(q.g)} ${l.length} 人${q.o.last.leave ? '请假期间仍有工作' : '负载超限'}` : overWord(q)}，其中有这一班的任务`
        : (f => `${f.q.p.name} ${S.range(f.o.from, f.o.to)}也会超限，其中有这一班的任务`)(rest.find(f => f.all.includes(k))!),
      act: !many && q.own ? q.own.act : null,
      to: many ? { kind: 'group', id: q.g! } : { kind: 'person', id: q.p.id },
      toText: '看负载',
      // 换人只换这一班的工作
      on: h => {
        const g = firsts.filter(f => f.k === h.shiftId).map(f => f.q),
          a = !many && q.own ? q.own.act : null,
          i = (a?.payload as { taskId?: Id } | undefined)?.taskId,
          mineTask = workIn(q.p.id, q.o).map(t => t.id).find(i => serving([i], h.aims).length);
        return {
          aims: h.aims, title: sp(titleOf(g)), people: g.map(k => k.p.id), why: sp(whyOver(g)), facts: g.map(busyDay),
          act: !a || !i || serving([i], h.aims).length ? a : a.type === 'task.swap' && mineTask ? btn('task.swap', { taskId: mineTask, fromId: q.p.id }) : null
        };
      }
    });
  }

  /* ---- 退回来、返修还没确认的 ---- */
  const fixes = new Map<string, Task[]>();
  for (const t of c.open().filter(t => t.state === '等确认返修' && goals(t).length)) B.ensure(fixes, t.ownerId || t.id, () => []).push(t);
  for (const [who, l] of fixes) {
    const p = B.pick(s.people, who), ids = ones(l.flatMap(goals)), t = l[0], own = leads(t.groupId),
      say = (l: readonly Task[], max = p ? fixed(p, l) : 0) => ({
        title: sp(`${l.length > 1 ? `${l.length} 项` : work(l[0])}返修待${p ? ` ${p.name} ` : '负责人'}确认`),
        why: sp(`${l.length > 1 ? '' : `退回原因：${S.dot(l[0].reason || '')}`}${max > 100 ? `确认后${p!.name}排到 ${max}%` : '确认后才能估算复测日期'}`),
        tasks: l.map(t => t.id)
      }),
      to = (l: readonly Task[]) => (own && l.length === 1 ? btn('fix.confirm', { taskId: l[0].id }, '代为确认') : null);
    put('fix', `fix:${who}`, [], {
      tab: own ? 'later' : 'wait',
      ...say(l),
      who: whoIs(t.groupId),
      aims: ids,
      hits: spread(ids, 'warn', 0, g => (k => (k.length > 1 ? `${k.length} 项返修待确认` : `${work(k[0])}返修待确认`))(l.filter(t => t.serves.some(i => g.includes(i))))),
      act: to(l),
      to: p ? { kind: 'person', id: who } : { kind: 'task', id: t.id },
      toText: '看进展',
      // 要重排一遍人手，和整行一样的不重算
      on: h => (g => ({ aims: h.aims, ...(g.length < l.length ? { ...say(g), act: to(g) } : {}) }))(l.filter(t => t.serves.some(i => h.aims.includes(i))))
    });
  }
  // 返修照默认的安排确认以后，他最高排到多少
  function fixed(p: Person, l: readonly Task[]) {
    const ts = l.map(t => {
      const v = act.form('fix.confirm', { taskId: t.id }).vals,
        k = Object.assign({}, t, { state: '进行中', pd: v.left, left: v.left, ratio: v.ratio || t.ratio, startedOn: today, leftFrom: today });
      k.segs = [exec.seg(k, today)];
      return k;
    });
    return Math.max(0, ...calcWith(c, ts).overs('person', p.id).map(o => o.last.used));
  }

  /* ---- 没回复的。今天封版的那几班已经并进确认上车，只剩别的班才单列 ---- */
  for (const [kind, old] of [['quiet', true], ['wait', false]] as const)
    for (const i of of(kind)) {
      const q = quietOf(tail(i))!,
        gs = q.groups.filter(g => g.old === old),
        ids = ones(gs.flatMap(g => g.targetIds)).filter(mine),
        rest = ids.filter(k => !boarded.has(k));
      if (!rest.length) {
        used.add(i.id);
        rows.find(r => ['one', 'board'].includes(r.kind) && ids.some(k => boardOf(c, r.shifts[0]).some(t => t.id === k)))!.from.push(i.id);
        continue;
      }
      // 自己的组没接单，先接单；还有别的组没回的，再提醒他们
      const say = (gs: Quiet['groups']) => (old ? ` ${daysOf(gs)} 天未回复` : '待回复');
      const some = (gs: Quiet['groups']) => {
        const own = gs.filter(g => leads(g.groupId)),
          them = gs.filter(g => !own.includes(g)),
          a = them.length
            ? btn('work.ask', { taskIds: them.flatMap(g => g.taskIds) }, own.length ? `提醒${S.join(them.map(g => g.name), 2)}` : '提醒')
            : null,
          taskIds = own.flatMap(g => g.taskIds);
        return {
          title: `${q.name}${old ? say(gs) : gs.length > 1 ? `待 ${gs.length} 个组回复` : `待${gs[0].name}回复`}`,
          why: sp(`${S.date(B.min(gs.map(g => g.on)))}派发，共 ${gs.flatMap(g => g.taskIds).length} 项任务，回复后才能估算日期`),
          who: S.join(gs.map(g => g.name), 2),
          tasks: taskIds,
          act: own.length ? btn('work.reply', { taskIds }, '接单') : a,
          also: own.length ? a : null,
          state: own.length || a ? '' : '已提醒，待回复'
        };
      };
      put(kind, i.id, [i.id], {
        ...some(gs),
        tab: gs.some(g => leads(g.groupId)) ? 'later' : 'wait',
        aims: rest,
        hits: spread(rest, old ? 'warn' : 'open', old ? 2 : 1, l => `${q.name}${say(cutQuiet(gs, l))}`),
        to: { kind: 'demand', id: q.demandId },
        toText: '看进展',
        on: h => solo(h, some(cutQuiet(gs, h.aims)))
      });
    }

  /* ---- 影响全班的：全量测试缺人天，哪个组哪天缺人 ---- */
  for (const id of pool) {
    const f = kids(id).length ? fullOf(x, id) : null;
    if (!f?.soon || !f.lack) continue;
    const ids = fullOwners(c, id).all, own = ids.includes(me.id);
    put('full', `full:${id}`, own ? [`full:${id}`] : [], {
      tab: own ? 'later' : 'wait',
      days: [c.shift[id].testFrom!],
      node: '全量测试开始',
      title: `${S.shift(id, 'short')} 全量测试${f.lack}`,
      why: `全量测试 ${f.dates}，共需 ${B.num(f.need)} 人天`,
      who: S.people(ids) || '测试组长',
      hits: [hit(id, 'warn', 1, `全量测试${f.lack}`)],
      act: own ? btn('full.set', { shiftId: id }, '安排') : null,
      to: { kind: 'shift', id },
      toText: '看进展'
    });
  }
  // 一个组一行、只协调一次。缺人那天在这个组里有工作的班次都直接受影响，各写各占用的那几天；缺几人是整个组的，不按班、不按天相加
  const flyOn = (i: Id) => (g => g && !g.withdrawn && !g.released ? g.board?.shiftId || g.plan : null)(T(i)),
    peak = (l: readonly { last: { over: number } }[]) => B.num(Math.max(...l.map(o => o.last.over)) / 100),
    lackDay = (o: { from: Day; to: Day; last: { over: number } }) => `${S.range(o.from, o.to)}缺 ${peak([o])} 人`;
  for (const g of B.list(s.groups)) {
    const days = c.overs('group', g.id).flatMap(o => c.cal.range(o.from, o.to)).map(date => {
      const y = c.gday(g.id, date), use = new Map<string, number>(), on: Id[] = [];
      for (const i of y.items) {
        const ks = i.shiftId ? [i.shiftId] : i.taskId ? bySeal(s.tasks[i.taskId].serves.map(flyOn)) : [], w = ks.map(k => S.shift(k, 'short')).join('、') || i.kind;
        on.push(...ks);
        use.set(w, (use.get(w) || 0) + i.ratio);
      }
      return { date, over: y.over, on: ones(on).filter(k => pool.has(k)), all: ones(on), n: use.size, use: `可投入 ${B.num(y.cap / 100)} 人；${[...use].map(([w, n]) => `${w}占 ${B.num(n / 100)} 人`).join('，')}` };
    }).filter(d => d.on.length);
    if (!days.length) continue;
    const see = (l: typeof days) => {
      const ways = c.spans(l, (a, b) => a.over === b.over), n = l.length, most = `${n} 天缺人，最多缺 ${peak(ways)} 人`;
      return {
        title: ways.length > 1 ? `${g.name} ${most}` : `${g.name} ${lackDay(ways[0])}`,
        text: ways.length > 1 ? `${most}：${g.name}` : `缺 ${peak(ways)} 人：${g.name}，${S.range(ways[0].from, ways[0].to)}`,
        why: ways.length > 1
          ? `${ways.slice(0, 3).map(lackDay).join('；')}${ways.length > 3 ? `；另有 ${ways.length - 3} 段` : ''}`
          : new Set(l.flatMap(d => d.all)).size > 1 ? '几个班次的工作排在同一天，需要错开或补人'
          : l.some(d => d.n > 1) ? '这一班和组里其他工作排在同一天，需要错开或补人'
          : '这一班要的人比组里能投入的多',
        segs: c.spans(l, (a, b) => a.over === b.over && a.use === b.use).map(o => ({ text: sp(lackDay(o)), use: sp(o.last.use) }))
      };
    },
      own = leads(g.id), { title, why, segs } = see(days),
      onDays = (k: Id) => days.filter(d => d.on.includes(k));
    put('lack', `lack:${g.id}`, own ? [`group:${g.id}`] : [], {
      tab: own ? 'later' : 'wait',
      days: [days[0].date],
      node: '缺人',
      title, why, segs,
      who: whoIs(g.id),
      hits: bySeal(days.flatMap(d => d.on)).map(k => hit(k, 'warn', 1, see(onDays(k)).text, [], onDays(k)[0].date)),
      plan: true,
      to: { kind: 'group', id: g.id },
      toText: '看负载',
      on: h => (v => ({ title: sp(v.title), why: sp(v.why), segs: v.segs }))(see(onDays(h.shiftId)))
    });
  }

  // 几个组各自都够、合起来不够的：同样只写一次，只列影响到我管的班次的
  const shared = new Map<string, Tight[]>();
  for (const o of c.tight()) B.ensure(shared, [...o.groups].sort().join('+'), () => []).push(o);
  for (const [key, l] of shared) {
    const uses = l.flatMap(o => c.cal.range(o.from, o.to).flatMap(date => o.groups.flatMap(g => c.gday(g, date).items.filter(i => i.gap).flatMap(
      i => (i.shiftId ? [i.shiftId] : i.taskId ? bySeal(s.tasks[i.taskId].serves.map(flyOn)) : []).filter(k => pool.has(k)).map(k => ({ k, date }))
    ))));
    if (!uses.length) continue;
    const { groups } = l[0], own = groups.some(leads), id = `tight:${l[0].from}:${key}`, pd = B.sum(l, o => o.lack * o.n) / 100,
      text = `缺 ${B.num(Math.max(...l.map(o => o.lack)) / 100)} 人：${groups.map(S.group).join('、')}共用人员`;
    put('lack', `lack:${key}`, own ? [id] : [], {
      tab: own ? 'later' : 'wait',
      days: [uses[0].date],
      node: '缺人',
      title: tightText(S, l[0]),
      why: `单看各组人力充足，合计后同一批人员无法同时满足${l.length > 1 ? `。另有 ${l.length - 1} 段，共缺 ${B.num(pd)} 人天` : ''}`,
      segs: l.map(o => ({ text: `${S.range(o.from, o.to)}缺 ${B.num(o.lack / 100)} 人`, use: groups.map(S.group).join('、') })),
      who: S.join(groups.map(whoIs), 3),
      hits: bySeal(uses.map(u => u.k)).map(k => hit(k, 'warn', 1, text, [], uses.find(u => u.k === k)!.date)),
      plan: true
    });
  }

  /* ---- 合入以后还没完的：又加了开发任务，或者测试要到封版以后才完成 ---- */
  const inAll = [...pool].flatMap(kids);
  for (const t of inAll) {
    const more = S.added(t.id), k0 = at(t.id)!;
    // 修复都做完、只差再登记的，在下面“登记合入”那一行
    const fixed = S.devDone(t.id), done = fixed && (nearSeal(c, k0) || !c.work(t.id).some(isOpen));
    if (more && !done && !c.work(t.id).some(c.loose))
      put('added', `added:${t.id}`, [], {
        tab: 'wait',
        title: `${name(t.id)}${more}`,
        why: fixed ? '返修已完成，须再次登记合入' : '新增的工作完成以后，须重新核对合入',
        who: S.join(ones(c.work(t.id).filter(k => isOpen(k) && (fixed || k.phase !== '测试')).map(k => S.group(k.groupId))), 2),
        aims: [t.id],
        hits: [hit(k0, 'warn', 2, `${name(t.id)}${more}`, [t.id])],
        to: { kind: 'target', id: t.id },
        toText: '看进展'
      });
    const tests = c.codeIn(t) || t.board ? c.work(t.id).filter(k => isOpen(k) && k.phase === '测试' && !c.guessy(k)) : [],
      on = B.max(tests.map(k => c.task[k.id].end));
    if (on && on > seal(k0)) {
      const text = `${name(t.id)}测试晚 ${B.daysBetween(seal(k0), on)} 天`;
      put('lag', `lag:${t.id}`, [], {
        tab: 'wait',
        title: text,
        why: `代码已合入，测试预计 ${S.date(on)}完成，封版日为 ${S.date(seal(k0))}。不影响上车`,
        who: S.join(ones(tests.map(k => S.group(k.groupId))), 2),
        aims: [t.id],
        hits: [hit(k0, 'warn', 2, text, [t.id])],
        to: { kind: 'target', id: t.id },
        toText: '看进展'
      });
    }
  }
  // 其余的风险：依赖没说清、对方没安排、到期没完成、时间无余量
  const TOLD = ['赶不上', '等返修', '人排多了', '没有 RR', '没定人', '合入后新增', '测试晚于封版'];
  for (const t of inAll.filter(t => !t.board && (!c.codeIn(t) || c.toPick(t.id).length) && !boarded.has(t.id) && !isLate(t.id))) {
    // 别处已经写过的先去掉，再取第一条
    const upOf = (k: Risk) => ('kind' in k.to && k.to.kind === 'task' ? k.to.id : null),
      k = S.fit(t.id).code === '有风险' && S.risks(t.id).find(k => !TOLD.includes(k.code) && !(k.code === '对方计划晚' && !c.link(k.linkId)?.runBad) && !inLate.has(upOf(k)));
    if (!k) continue;
    put('risk', `risk:${t.id}`, [], {
      tab: 'wait',
      title: `${name(t.id)}：${k.title}`,
      why: k.text,
      code: k.code,
      who: S.people(k.who.slice(0, 1)) || '负责人待定',
      aims: [t.id],
      task: upOf(k),
      hits: [hit(at(t.id), 'warn', 2, `${name(t.id)}：${k.title}`, [t.id])],
      to: k.to,
      toText: '看进展'
    });
  }
  // 没关联 RR 的，一条需求一行
  const lone = noRR(inAll.filter(t => !boarded.has(t.id)));
  for (const d of ones(lone.map(t => c.demandOf(t.id).id))) {
    const ids = lone.filter(t => c.demandOf(t.id).id === d).map(t => t.id), by = s.demands[d].by, own = by === me.id;
    put('rr', `rr:${d}`, own ? [`rr:${d}`] : [], {
      tab: own ? 'later' : 'wait',
      title: `${s.demands[d].name}未关联 RR`,
      why: ids.length > 1 ? '关联以后才能确认上车，整条需求一起关联' : '关联以后才能确认上车',
      who: by ? S.person(by) : '产品负责人待定',
      aims: ids,
      hits: bySeal(ids.map(at)).map(k => hit(k, nearSeal(c, k) ? 'warn' : 'open', nearSeal(c, k) ? 2 : 0, `${s.demands[d].name}未关联 RR`, ids.filter(i => at(i) === k))),
      act: own ? btn('demand.bindRR', { demandId: d }) : null,
      to: { kind: 'demand', id: d },
      toText: '看进展'
    });
  }

  /* ---- 由我处理、一次能办完的，两件起合成一行 ---- */
  const near = of('seal')
    .map(i => ({ i, ids: boardOf(c, tail(i)).filter(t => !c.codeIn(t) && S.devDone(t.id)).map(t => t.id) }))
    .filter(q => q.ids.length),
    ready = ones([...of('merge').map(tail), ...near.flatMap(q => q.ids)]);
  if (ready.length) {
    const some = (l: Id[]) => ({
      why: `${l.every(i => !c.work(i).some(isOpen)) ? '任务' : '开发'}已完成，核对合入后登记`,
      act: btn('target.merge', { targetIds: l })
    }), hits = spread(ready, 'open', 0, l => sum(l, '合入待确认'));
    put('merge', 'merge', [...of('merge').map(i => i.id), ...near.map(q => q.i.id)], {
      ...some(ready),
      tab: 'later',
      title: wide(sum(ready, '合入待确认'), hits),
      aims: ready,
      hits,
      on: h => solo(h, some(h.aims))
    });
  }
  const un = of('plan').map(tail),
    early = (i: Id) => c.target[i].earliest!,
    far = un.filter(i => S.expect(i) && c.shift[early(i)].release > S.expect(i)!.date),
    soon = un.filter(i => !far.includes(i));
  if (soon.length) {
    const some = (l: Id[]) => ({
      why: sp(l.length > 1 ? `内容：${S.join(ones(l.map(name)), 2)}` : '各项任务均已有就绪日期'),
      act: btn('plan.set', { items: l.map(targetId => ({ targetId, shiftId: slot(targetId) })) }, '排期')
    }), hits = bySeal(soon.map(slot)).map(k => (l => hit(k, 'open', 1, sum(l, '待排期'), l))(soon.filter(i => slot(i) === k)));
    put('plan', 'plan', soon.map(i => `plan:${i}`), {
      ...some(soon),
      tab: 'later',
      title: wide(sum(soon, '待排期'), hits),
      aims: soon,
      hits,
      on: h => solo(h, some(h.aims))
    });
  }
  for (const i of far)
    put('far', `plan:${i}`, [`plan:${i}`], {
      tab: 'later',
      title: `${name(i)}待排期`,
      why: `期望 ${S.expect(i)!.short}，最早可排 ${S.no(early(i))}`,
      aims: [i],
      hits: [hit(early(i), 'open', 1, `${name(i)}待排期`, [i])],
      act: btn('plan.set', { items: [{ targetId: i, shiftId: early(i) }] }, sp(`安排至 ${S.no(early(i))}`))
    });
  const gaps = of('gap').map(tail);
  if (gaps.length) {
    const some = (l: Id[]) => ({
      ids: l,
      why: sp(l.length > 1 ? `内容：${S.join(ones(l.map(name)), 2)}` : S.gap(l[0])?.text || S.goneText(l[0])),
      act: btn('plan.set', { items: l.map(targetId => ({ targetId })) }, '调整计划')
    }), hits = spread(gaps, 'open', 1, l => sum(l, '与产品期望不符'));
    put('gap', 'gap', of('gap').map(i => i.id), {
      ...some(gaps),
      tab: 'later',
      title: wide(sum(gaps, '与产品期望不符'), hits),
      aims: gaps,
      hits,
      on: h => solo(h, some(h.aims))
    });
  }
  // 兼任管理员的，准备清单里那条数的是全部火车：两条并成这一条，也数全部（N-09）
  const every = home.todo.some(i => i.id === 'setup:maps'), lack = noMaps(c).filter(k => every || my(k.trainId));
  const mapWord = (k: Shift) => (!k.maps.length ? '还没有添加部件' : k.maps.some(m => m.versionId) ? '有部件未选择版本' : '未选择部件版本'),
    mapDo = (k: Shift) => btn('version.map', { shiftId: k.id }, k.maps.length ? '选择' : '添加部件');
  if (has.has('maps'))
    put('maps', 'maps', ['maps', ...(every ? ['setup:maps'] : [])], {
      tab: 'later',
      title: lack.length > 1
        ? `${lack.length} 个班次未选择部件版本`
        : `${no(lack[0].id)} ${mapWord(lack[0])}`,
      why: `${lack.length > 1 ? `只数近 ${AHEAD} 个工作日内封版的。` : ''}选择后才能计算就绪日期`,
      ids: lack.map(k => k.id),
      hits: lack.map(k => hit(k.id, 'open', 0, mapWord(k))),
      plan: lack.length > 1,
      act: lack.length > 1 ? null : mapDo(lack[0]),
      on: h => solo(h, { ids: [h.shiftId], plan: false, act: mapDo(s.shifts[h.shiftId]) })
    });
  if (has.has('owner')) {
    const i = has.get('owner')!,
      dids = (i.act!.payload as { demandIds: Id[] }).demandIds,
      ids = dids.flatMap(d => c.targetsOfDemand(d)).filter(t => c.live(t) && my(t.trainId)).map(t => t.id),
      // 产品负责人是整条需求的，不分班；写清是哪几条
      some = (l: Id[]) => ({
        why: sp(`${l.length > 1 ? `内容：${S.join(l.map(d => s.demands[d].name), 3)}。` : ''}指定后由产品负责人设置交付期望`),
        act: btn('demand.owner', { demandIds: l }, '指定')
      });
    put('owner', 'owner', ['owner'], {
      ...some(dids),
      tab: 'later',
      title: dids.length > 1 ? `${dids.length} 条需求未指定产品负责人` : `${s.demands[dids[0]].name}未指定产品负责人`,
      aims: ids,
      hits: spread(ids, 'open', 1, l => (g => (g.length > 1 ? `${g.length} 条需求未指定产品负责人` : `${g[0]}未指定产品负责人`))(ones(l.map(t => c.demandOf(t).name)))),
      on: h => solo(h, some(dids.filter(d => h.aims.some(i => c.demandOf(i).id === d))))
    });
  }
  for (const i of of('train').filter(i => i.act))
    put('train', i.id, [i.id], {
      tab: 'later',
      ...(i.act!.type === 'train.archive'
        ? { title: i.title.split('：')[0] + '可归档', why: '交付目标已处理完毕，归档后仍可查看历史记录', act: btn('train.archive', i.act!.payload, '归档') }
        : { title: i.title, why: i.why, act: btn(i.act!.type, i.act!.payload) })
    });

  /* ---- 兼任的：同一项任务、同一个目标上面已经有了，下面不再列；那条的动作在这一行或它的安排里 ---- */
  const tasksIn = new Set(rows.flatMap(r => [r.task, ...(r.tasks || [])])), goalsIn = new Set(rows.flatMap(r => (r.kind === 'maps' ? [] : r.ids || []))),
    lateIn = new Set(rows.flatMap(r => r.hits.filter(h => h.mark === 'bad').flatMap(h => h.aims))),
    lackIn = new Set(rows.filter(r => r.kind === 'lack').map(r => r.to && 'id' in r.to && r.to.id));
  for (const i of [...home.todo, ...home.watch]) {
    const p: { taskId?: Id; taskIds?: Id[]; items?: { taskId?: Id }[] } = i.act?.payload || {},
      l = p.taskIds || (p.items ? p.items.map(k => k.taskId) : [p.taskId || (i.to && 'id' in i.to ? i.to.id : undefined)]);
    if (
      ['reply', 'assign', 'stale', 'shared', 'fixwait'].includes(i.code)
        ? l.every(k => tasksIn.has(k))
        : i.code === 'gover' ? !i.act && lackIn.has(tail(i))
        : ['late', 'carry'].includes(i.code) && lateIn.has(i.id.slice(7)) || ['late', 'said', 'gap'].includes(i.code) && goalsIn.has(i.id.slice(7))
    ) used.add(i.id);
  }
  // 快封版的、停用的，格子和列名上写着
  for (const i of [
    ...of('seal').filter(i => pool.has(tail(i))),
    ...of('train').filter(i => !i.act)
  ]) used.add(i.id);

  /* ---------- 不同的工作，班次、办理人、页签、下一步都一样才收成一行 ---------- */
  const order = new Map(s.order.map((d, n) => [d, n])),
    first = (r: { aims: Id[] }) => Math.min(9999, ...r.aims.map(i => order.get(c.demandOf(i).id) ?? 9999)),
    packed = new Map<string, Row[]>();
  for (const r of rows)
    B.ensure(
      packed,
      ['late', 'staff', 'risk', 'rr', 'lag'].includes(r.kind) && r.shifts.length
        ? [r.kind, r.code, r.tab, r.state, r.who, r.hits.map(h => `${h.shiftId} ${h.mark} ${h.k}`), r.act?.type].join('|')
        : r.id,
      () => []
    ).push(r);
  const lines = [...packed.values()].map((l): Row => {
    if (l.length < 2) return l[0];
    l.sort(B.by(r => (r.date || '9') + String(first(r)).padStart(4, '0') + r.id));
    const r = l[0],
      aims = ones(l.flatMap(q => q.aims)),
      say = (n: number, k: number) => (
        r.kind === 'late' ? (r.mark === 'bad' ? `${k} 个目标预计延期` : `${k} 个目标的就绪日晚于期望`)
          : r.kind === 'staff' ? `${n} 项任务${S.toAssign(s.tasks[r.task!].groupId)}`
          : r.kind === 'rr' ? `${n} 条需求未关联 RR`
          : r.kind === 'lag' ? `${n} 个目标测试晚于封版`
          : `${n} 个目标${r.title.split('：').pop()}`
      ),
      one = r.shifts.length === 1 ? `${S.shift(r.shifts[0], 'short')} 有 ` : '';
    return Object.assign({}, r, {
      id: `${r.kind}+${l.map(q => q.id).join('+')}`,
      title: sp(`${one}${say(l.length, aims.length)}`),
      why: sp(`内容：${S.join(ones(l.map(q => (q.task && r.kind !== 'risk' ? work(s.tasks[q.task]) : name(q.aims[0])))), 3)}`),
      step: Math.min(...l.map(q => q.step)),
      from: l.flatMap(q => q.from),
      aims,
      ids: ones(l.flatMap(q => q.ids || [])),
      tasks: ones(l.map(q => q.task)),
      task: null,
      helper: null,
      hits: r.hits.map((h, i) => (g => ({ ...h, aims: g, text: sp(say(l.length, g.length)), on: B.min(l.map(q => q.hits[i].on))! }))(ones(l.flatMap(q => q.hits[i].aims)))),
      near: l.flatMap(q => q.near).filter((k, i, all) => all.findIndex(q => q.shiftId === k.shiftId) === i),
      act: null,
      also: null,
      to: null,
      plan: false,
      items: l
    });
  });

  /* ---------- 顺序 ---------- */
  const cmp = (a: (string | number)[], b: (string | number)[]) => {
    const i = a.findIndex((v, i) => v !== b[i]);
    return i < 0 ? 0 : a[i] < b[i] ? -1 : 1;
  },
    keyOf = new Map(lines.map(r => [r, [r.date || '9', -r.aims.length, first(r), r.id] as (string | number)[]])),
    tabs: Record<Tab, Row[]> = { today: [], later: [], wait: [] };
  for (const r of lines) tabs[r.tab].push(r);
  tabs.today.sort((a, b) => cmp([a.step, ...keyOf.get(a)!], [b.step, ...keyOf.get(b)!]));
  for (const k of ['later', 'wait'] as const) tabs[k].sort((a, b) => cmp([MARKS.indexOf(a.mark), ...keyOf.get(a)!], [MARKS.indexOf(b.mark), ...keyOf.get(b)!]));
  tabs.today.forEach((r, i) => { r.no = i + 1; });
  const all = [...tabs.today, ...tabs.later, ...tabs.wait],
    main = tabs.today.find(r => !r.state) || (tabs.today.length ? null : tabs.later[0]);
  if (main) main.main = true;

  /* ---------- 在某一班里看：目标、任务、原因、按钮都只含这一班的。同一项工作不拆，在哪一班点开都是那一项 ---------- */
  const scope = (r: Row, h: Hit): Row => {
    const o = { ...r, id: `${r.id}@${h.shiftId}`, only: h.shiftId, mark: h.mark, main: false, aims: h.aims, date: r.shifts.length > 1 ? h.on : r.date };
    if (!r.items) return Object.assign(o, parts.get(r)?.(h));
    return Object.assign(o, solo(h, { title: r.shifts.length > 1 ? sp(`${S.shift(h.shiftId, 'short')} 有 ${h.text}`) : r.title }), {
      items: r.items.map(q => scope(q, q.hits.find(x => x.shiftId === h.shiftId)!))
    });
  };

  /* ---------- 看板：一列火车一行，格子的条数、首条、颜色都从行里取 ---------- */
  const at1 = new Map<Id, { row: Row; hit: Hit }[]>();
  for (const row of all) for (const h of row.hits) B.ensure(at1, h.shiftId, () => []).push({ row, hit: h });
  const CELL: Cell[] = ['merged', 'check', 'doing', 'todo', 'late'],
    WORD: Record<Cell, string> = { merged: '已合入', check: '待确认上车', doing: '进行中', todo: '未开始', late: '预计延期' };
  const cellOf = (t: Target): Cell => (
    t.board || c.codeIn(t) ? 'merged'
      // 封版了、开发也做完了，只等登记合入
      : t.plan && seal(t.plan) < today && S.devDone(t.id) ? 'check'
      : isLate(t.id) ? 'late'
      : c.split(t.id) && c.work(t.id).some(k => k.startedOn || !isOpen(k)) ? 'doing'
      : 'todo'
  );
  const card = (k: Shift) => {
    const { id } = k,
      y = c.shift[id],
      ts = kids(id),
      l = (at1.get(id) || []).sort((a, b) =>
        cmp(
          [MARKS.indexOf(a.hit.mark), a.hit.k, a.hit.on, -a.hit.aims.length, first(a.hit), a.row.id],
          [MARKS.indexOf(b.hit.mark), b.hit.k, b.hit.on, -b.hit.aims.length, first(b.hit), b.row.id]
        )
      ),
      cells = ts.map(cellOf),
      n = (w: Cell) => cells.filter(k => k === w).length,
      day = (d: Day) => (d === today ? '今天' : d === B.addDays(today, 1) ? '明天' : `${S.date(d)}`),
      told = new Set(l.flatMap(q => q.hit.aims)),
      wish = wishIn(c, id).filter(t => !told.has(t.id)),
      // 首条里打头的名字：放不下时只收名字，后面的影响照样露全
      top = l[0],
      from = top?.hit.text.startsWith(WAIT) ? WAIT.length : 0,
      head = top && ones([top.row.task && work(s.tasks[top.row.task]), ...top.hit.aims.flatMap(i => [name(i), c.demandOf(i).name])]).filter(w => top.hit.text.startsWith(w, from)).sort(B.by(w => -w.length))[0],
      cut = head ? from + head.length + +/[ ：]/.test(top.hit.text.charAt(from + head.length)) : 0;
    return {
      shiftId: id,
      no: S.no(id),
      name: S.shift(id),
      patch: k.kind === '补丁',
      seal: y.seal,
      release: y.release,
      today: y.seal === today,
      sealText: sp(y.seal < today ? '已封版' : y.seal === today ? '今天封版' : `${S.date(y.seal)}封版`),
      // 和封版同一个月的，只写哪一日
      releaseText: sp(
        y.release < today ? `原定 ${S.date(y.release)}发布`
          : y.seal >= today && y.release.slice(0, 7) === y.seal.slice(0, 7) && day(y.release) === S.date(y.release) ? `${+y.release.slice(8)} 日发布`
          : `${day(y.release)}发布`
      ),
      mark: (l[0]?.hit.mark || (ts.length ? 'ok' : 'none')) as Mark | 'ok' | 'none',
      n: l.length,
      /** 今天跟进里的第几件 */
      now: l.flatMap(q => (q.row.no ? [q.row.no] : [])).sort((a, b) => a - b),
      lines: l.map(q => ({ rowId: q.row.id, mark: q.hit.mark, text: q.hit.text, row: scope(q.row, q.hit) })),
      head: cut,
      // 没有提醒的，写实际进展
      text: l[0]?.hit.text || sp(
        !ts.length ? (y.seal < today ? '本班没有交付内容' : '尚未安排交付内容')
          : ts.every(t => t.board) ? `${ts.length} 个目标已上车`
          : n('merged') === ts.length ? `${ts.length} 个目标${ts.length > 1 ? '均' : ''}已合入`
          : `${ts.length} 个目标预计按期`
      ),
      total: ts.length,
      merged: n('merged'),
      cellsText: ts.length ? sp(`${ts.length} 个目标：${CELL.filter(n).map(w => `${n(w)} 个${WORD[w]}`).join('，')}`) : '尚未安排交付内容',
      // 说明，不计数：产品期望这一班的，和用着同一份工作的
      notes: [
        ...([[wish.filter(t => S.expect(t.id)), '期望加入'], [wish.filter(t => !S.expect(t.id)), '可能加入']] as const)
          .filter(([l]) => l.length)
          .map(([l, w]) => sp(`${w}：${S.join(ones(l.map(t => name(t.id))), 3)}`)),
        ...all.flatMap(r => r.near.filter(q => q.shiftId === id).map(q => q.text))
      ]
    };
  };
  const board = running.map(t => {
    const l = poolOf.get(t.id)!.map(card),
      must = l.filter(k => k.n || k.total || k.seal < today),
      keep = new Set(must);
    // 不足三班用后面的空班补，常规的先；超过五班先留今天的事涉及的和红黄的
    for (const k of [...l.filter(k => !k.patch), ...l]) if (keep.size < 3) keep.add(k);
    const show = new Set(
      [...keep].sort((a, b) => cmp([a.now.length ? 0 : 1, ['bad', 'warn'].indexOf(a.mark) + 1 || 9, a.seal], [b.now.length ? 0 : 1, ['bad', 'warn'].indexOf(b.mark) + 1 || 9, b.seal])).slice(0, 5)
    );
    return {
      id: t.id,
      name: t.name,
      color: t.color,
      state: t.status === '停用' ? `已停用，${flying(t)} 个目标未完成` : '',
      shifts: l.filter(k => show.has(k)),
      off: l.filter(k => !show.has(k)),
      // 本来轮到、但不发车的
      idle: c.shiftsOf(t.id).filter(k => k.off && !k.released && seal(k.id) >= today).map(k => S.no(k.id))
    };
  });
  const seen = board.flatMap(t => t.shifts),
    count = (m: string) => seen.filter(k => k.mark === m).length;
  return {
    kit: { x, no, real, slot, was, cos, my },   // bossPlan 用的，不给页面
    b: {
      from: ones([...used, ...lines.flatMap(r => r.from), ...[...inLate].map(i => i && `need:${i}`)]),
      n: { trains: board.length, shifts: seen.length, bad: count('bad'), warn: count('warn'), open: count('open'), ok: count('ok'), none: count('none') },
      trains: board,
      rows: tabs
    }
  };
};
/** 方案里的一个按钮：办，或者去看 */
interface WayAct { act?: Btn; to?: Link; label: string; soft?: boolean }
/** 延期的一种办法：办法、哪天能好、代价、按钮 */
interface WayRow {
  k: 'add' | 'ask' | 'staff' | 'later' | 'plan';
  /** 推荐的那种 */
  best?: boolean;
  said?: string;
  good?: boolean;
  name: string;
  sub: string;
  day: string;
  cost: string;
  note: string;
  acts: WayAct[];
}
/** 能看的方案。哪一类事摆哪几块，没有的就没有 */
export interface Plan {
  id: string;
  row: Row;
  note?: string;
  group: string;
  /** 一个一个选、一个一个分工的几条 */
  maps?: { shiftId: Id; name: string; text: string; color: number; act: Btn }[];
  /** 同一条需求里还没回复的组 */
  waits?: (Quiet['groups'][number] & { n: number })[];
  waitText?: string;
  waitNote?: string;
  remind?: Btn | null;
  co?: Co;
  /** say：就绪日过了的，没有晚几天可比，直接写好的几格 */
  all?: (Omit<Co['miss'][number], 'readyOn'> & { readyOn?: Day | null; say?: { by: string; on: string; hit: string; bad: boolean } })[];
  /** 每个目标排在哪一班 */
  cols?: { targetId: Id; plan: string }[];
  tail?: string;
  least?: ReturnType<typeof leastPeople> & { note: string } | null;
  /** 现在谁在做 */
  now?: { text: string[]; task?: string; left?: string; end?: string } | null;
  ways?: Way[];
  tasks?: { id: Id; name: string; who: string; text: string; tone: Tone }[];
  table?: { day: string; rows: WayRow[] };
  mates?: { id: string; title: string; text: string }[];
}
/** 一件事的一种办法 */
interface Way {
  k: 'add' | 'skip' | 'nudge' | 'on';
  name: string;
  text: string;
  note?: string;
  act: Btn | null;
  /** 旁边能点去看的 */
  see?: Link | null;
}
/* ---------- 查看方案：一件事一份。办法照 q.coord 那几条，这里补上至少几人、加谁、现在谁在做 ---------- */
// 加人那条办法：改完谁降到多少、谁还超着写在下面；还超着的，旁边能点去看他的负载
const addWay = (c: Calc, me: Person, t: Task, h: Help, text: string): Way => {
  const a = helpAct(c, me, t, h);
  return {
    k: 'add',
    name: h.all,
    text,
    note: h.note,
    act: a.ok ? Object.assign(a, { label: h.out ? h.all.replace(/\s*负责$/, '') : '加人' }) : null,
    see: h.still.length ? { kind: 'person', id: h.still[0] } : null
  };
};
const crew = (x: Look, t: Task) => {
  const { s, c, S } = x, d = c.cal.from(c.today);
  if (!t.people.length) return [];
  const names = (l: readonly BusyItem[]) => l.map(i => {
    const k = B.pick(s.tasks, i.taskId), d = k && s.demands[k.demandId].name;
    return `${!k ? i.kind || '其他工作' : l.some(q => q !== i && q.taskId && s.tasks[q.taskId].demandId === k.demandId) ? S.taskFull(k.id) : d} ${i.ratio}%`;
  }).join('、');
  return t.people.map(p => ({
    id: p,
    name: S.person(p),
    ratio: t.ratio,
    over: (q => (
      q.over > 0 && !q.leave
        ? sp(
          `${S.person(p)}${d === c.today ? '今日' : ` ${S.date(d)}`}已排 ${q.used}%：${names(q.items.slice().sort((a, b) => b.ratio - a.ratio))}`
        )
        : ''
    ))(c.pday(p, d)),
    also: c.pday(p, d)
      .items.filter(i => i.taskId !== t.id)
      .map(i => (i.taskId ? `“${S.taskFull(i.taskId)}”${i.ratio}%` : `${i.kind || '其他工作'} ${i.ratio}%`))
  }));
};
export function bossPlan(id: Id): Plan | null {
  const b = boss(),
    whole = b ? Object.values(b.rows).flat() : [],
    every = [...whole, ...(b ? b.trains.flatMap(k => [...k.shifts, ...k.off]).flatMap(k => k.lines.map(q => q.row)) : [])].flatMap(q => q.items || [q]),
    r = every.find(q => q.id === id && q.plan);
  if (!r) return null;
  const { x, no, real, slot, was, cos, my } = built(look())!.kit,
    { s, c, S, me } = x,
    t = r.task ? s.tasks[r.task] : null,
    g = t && t.groupId,
    base = {
      id,
      row: r,
      group: g ? S.group(g) : ''
    },
    shiftIs = (i: Id) => {
      const on = real(i), may = on ? null : slot(i);
      return on
        ? `${s.targets[i].plan || s.targets[i].board ? '计划' : '期望'} ${S.no(on)}`
        : [was(i, '，'), may && `候选 ${S.no(may)}`].filter(Boolean).join('；') || '班次待定';
    };
  if (r.kind === 'maps')
    return Object.assign(base, {
      note: '逐班选择',
      maps: r.ids!.map(i => ({
        shiftId: i,
        name: S.shift(i),
        text: (l => sp(
          `${S.date(c.shift[i].seal)}封版，${!l.length ? '还没有添加部件' : l.every(m => !m.versionId) ? `${l.length} 个部件` : `${l.length} 个部件中有 ${l.filter(m => !m.versionId).length} 个`}${l.length ? '未选择版本' : ''}`
        ))(s.shifts[i].maps),
        color: s.trains[s.shifts[i].trainId].color,
        act: cbBtn(c, me, 'version.map', { shiftId: i }, { label: s.shifts[i].maps.length ? '选择' : '添加部件' })
      }))
    });
  if (r.kind === 'split')
    return Object.assign(base, {
      note: '逐个分工',
      maps: r.ids!.map(i => {
        const k = real(i) || slot(i), g = s.targets[i];
        return {
          shiftId: i,
          name: S.target(i),
          color: s.trains[g.trainId].color,
          text: k ? sp(`${shiftIs(i)}，${S.date(c.shift[k].seal)}封版`) : '班次待定',
          act: cbBtn(c, me, 'work.split', { demandId: c.demandOf(i).id, contentId: g.contentId }, { label: r.word })
        };
      })
    });
  const waits = (r.waiting || []).map(w => Object.assign({}, w, { n: w.taskIds.length })),
    nw = B.sum(waits, w => w.n),
    who = t ? crew(x, t) : [],
    ratio = who.length && who.every(p => p.ratio === who[0].ratio) ? `${who.length > 1 ? '各' : '每天'}投入 ${who[0].ratio}%` : '';
  const now = who.length ? [
    sp(`${S.people(who.map(p => p.id))}${ratio}`),
    ...who.filter(p => p.also.length).map(p => p.over || sp(`${p.name}同期另有${p.also.join('、')}`))
  ]
    : t ? [S.toAssign(g)]
    : [],
    remind = nw ? cbBtn(c, me, 'work.ask', { taskIds: waits.flatMap(w => w.taskIds) }, { label: '提醒' }) : null;
  const asked = remind && !remind.ok ? '今日已提醒，待回复' : '';
  // 本班不上车：打开“确认上车”，把这一个带成不上车、改到哪一班
  const skip = (i: Id): Way => {
    const id1 = r.shifts[0],
      e = S.expect(i),
      all: { id: Id; nexts: { id: Id; fits: boolean }[] }[] = act.form('shift.board', { shiftId: id1 }).opts.rows,
      k = all.find(q => q.id === i),
      cand = c.target[i].forecast,
      to = k && (k.nexts.find(n => n.id === cand) || k.nexts.find(n => n.fits) || k.nexts[0]);
    return {
      k: 'skip',
      name: to ? sp(`调整至 ${S.no(to.id)}`) : '后续班次待定',
      text: sp(
        to
          ? `${S.date(c.shift[to.id].release)}发布${e && c.shift[to.id].release > e.date ? `，晚于产品期望 ${B.daysBetween(e.date, c.shift[to.id].release)} 天` : ''}。须填写原因`
          : '须填写原因'
      ),
      act: cbBtn(c, me, 'shift.board', { shiftId: id1, pick: { targetId: i, how: '不上', nextId: to ? to.id : null } }, { label: to ? sp(`改到 ${S.no(to.id)}`) : '本班不上车' })
    };
  };
  if (r.kind === 'save' && t && r.helper && r.target)
    return Object.assign(base, {
      waits: [],
      now: {
        task: S.task(t.id),
        text: now,
        left: sp(`${t.state === '进行中' ? '剩余' : '工作量'} ${B.num(t.state === '进行中' ? c.leftNow(t) : t.pd)} 人天`),
        end: sp(`预计 ${S.date(c.task[t.id].end)}完成，晚于封版日 ${B.daysBetween(c.today, c.task[t.id].end!)} 天`)
      },
      ways: [addWay(c, me, t, r.helper, sp(`每天投入 ${r.helper.ratio}%，今日可完成开发，登记合入后可随 ${no(r.shifts[0])}上车`)), skip(r.target)]
    });
  if (r.kind === 'one' && r.target) {
    const open = c.work(r.target).filter(isOpen),
      word = (k: Task) => (
        S.hand(k).code === '等接单' ? sp(`${B.daysBetween(k.sentOn || k.on, c.today)} 天未回复`)
          : c.guessy(k) || !c.task[k.id].end ? S.taskState(k).word
          : sp(`${S.taskState(k).word}，预计 ${S.date(c.task[k.id].end)}完成`)
      );
    const ways: Way[] = [
      skip(r.target),
      ...(
        nw
          ? [
            {
              k: 'nudge' as const,
              name: `提醒${S.join(waits.map(w => w.name), 2)}回复`,
              text: asked || `共 ${nw} 项任务未回复，回复后才能判断完成日期`,
              act: remind?.ok ? remind : null
            }
          ]
          : []
      ),
      { k: 'on', name: '仍随本班上车', text: '须先确认所需代码已全部合入', act: cbBtn(c, me, 'shift.board', { shiftId: r.shifts[0] }, { label: '确认上车' }) }
    ];
    return Object.assign(base, {
      waits: [],
      tasks: open.map(k => ({
        id: k.id,
        name: S.task(k.id),
        who: k.people.length ? S.people(k.people) : S.group(k.groupId),
        text: word(k),
        tone: (S.hand(k).code === '等接单' ? 'warn' : k.phase === '测试' ? 'idle' : 'bad') as Tone
      })),
      ways
    });
  }
  if (r.kind === 'lack') return base;
  const only = r.only,
    co = coordRow(x, cos.get(only ? id.slice(0, -only.length - 1) : id)!, my),
    full1 = who.length ? B.sum(who, p => p.ratio) / 100 : 0,
    least = t && r.by ? leastPeople(c, t, r.by) : null,
    h = r.helper;
  // 排期那一格：期望哪一班、还没排，还是已经计划哪一班
  // 回复的就绪日过了的：没有晚几天可比，每个目标的截止日照样列出来
  const past = (d: Day) => `${S.date(d)}${d < c.today ? '，已过' : ''}`,
    all = co.kind !== '过期'
      ? [...co.miss, ...co.fine]
      : wantsOf(c, t!)
        .filter(w => w.targetId && c.live(s.targets[w.targetId]))
        .map(w => Object.assign(wantRow(S, w, t!), {
          say: {
            by: sp(w.by ? past(w.by) : '选定班次后计算'),
            on: sp(past(c.stale(t!) as Day)),
            hit: !w.by ? '待选定班次' : w.by < c.today ? '无法按期' : '待重新确认',
            bad: !!w.by && w.by < c.today
          }
        }));
  const cols = all.map(({ targetId: i }) => ({ targetId: i!, plan: sp(`${shiftIs(i!)}${s.targets[i!].plan || !real(i!) ? '' : '，未排期'}`) }));
  return Object.assign(base, {
    waits,
    waitText: !nw ? '' : sp(`${S.join(waits.map(w => w.name), 2)}有 ${nw} 项任务未回复`),
    waitNote: !nw ? '' : sp(`当前仅能判断${S.point(t!)}日期，尚不能判断能否${r.shifts[0] ? `随 ${S.no(r.shifts[0])}` : '按期'}发布`),
    remind: remind?.ok ? remind : null,
    co, all, cols,
    tail: co.tail,
    least: least && Object.assign(least, {
      note: sp(
        least.left
          ? `${least.days.length ? '' : `${t!.state === '进行中' ? '剩余' : '工作量'} ${B.num(least.left)} 人天，`}${who.length ? `现有 ${who.length} 人${who.length > 1 ? '合计' : ''}每天投入 ${B.num(full1)} 人天` : '尚未分配人员'}。按工作量估算，不代表有人可用${all.length > 1 ? '；工作量只算一次' : ''}`
          : ''
      )
    }),
    now: t && who.length ? { text: now } : null,
    table: {
      day: t ? `${S.point(t)}日期` : '日期',
      rows: wayRows(x, co, t, h, r.by, only ? r.aims : undefined).map(w => (waits.length && w.k !== 'add' ? Object.assign(w, { note: '' }) : w))
    },
    mates: (only ? every.filter(q => q.only === only && q.tab === 'today') : b!.rows.today.flatMap(q => q.items || [q]))
      .filter(q => q.id !== id && q.plan && q.task && s.tasks[q.task].groupId === g).map(q => {
      const k = s.tasks[q.task!], l = q.by && leastPeople(c, k, q.by), w = crew(x, k);
      return {
        id: q.id,
        title: q.title,
        text: sp(
          [w.length ? `${S.people(w.map(p => p.id))}${w.length > 1 ? '各' : '每天'}投入 ${k.ratio}%` : '', l ? l.text : '']
            .filter(Boolean)
            .join('。')
        )
      };
    })
  });
}
;
// 一件延期的几种办法，一行一种：办法、哪天能联调（提测）、代价、按钮。加人和请组长提前是同一件事，合在一行
// aims：只看某一班时是这一班的目标，改班、改截止日只给这一班的
const wayRows = (x: Look, co: Co, t: Task | null, h: Help | null | undefined, by: Day | null | undefined, aims?: readonly Id[]) => {
  const { c, S, me } = x,
    out: WayRow[] = [],
    late = !!by && by < c.today,
    a = (act: Btn | null | undefined, label: string, o?: { soft: boolean }): WayAct | false =>
      !!act && act.ok !== false && Object.assign({ act, label }, o),
    row = (o: Partial<WayRow> & Pick<WayRow, 'k' | 'name'>, acts: (WayAct | 0 | false)[]) => {
      const l = acts.filter(i => !!i) as WayAct[];
      if (l.length || o.said)
        out.push(
          Object.assign({}, o, {
            name: sp(o.name),
            sub: sp(o.sub || ''),
            day: sp(o.day || ''),
            cost: sp(o.cost || ''),
            note: sp(o.note || ''),
            acts: l
          })
        );
    };
  const sent = co.asked && !co.asked.answer,
    ask = !co.asked && co.ask && co.ask.act.ok !== false
      ? Object.assign({}, co.ask.act, { payload: Object.assign({ all: true }, co.ask.act.payload) })
      : null,
    staff = co.staff && co.staff.act,
    now = by === c.today,
    said = !co.asked ? ''
      : now && sent && co.asked.wantBy ? `${co.asked.on === c.today ? '今天' : S.date(co.asked.on)}已请${co.group}提前，待回复`
      : [co.asked.text, co.asked.answer].filter(Boolean).join('，');
  if (h && t) {
    const on = t.state === '进行中',
      from = on ? c.cal.from(c.today) : c.canStart(t),
      more = h.people.filter(p => !t.people.includes(p)),
      end = h.end!,
      days = c.cal.count(from!, end),
      keep = S.keepPlan(t, end),
      do1 = helpAct(c, me, t, h),
      soft = h.out ? '换人' : '分配';
    row(
      {
        k: 'add',
        best: !sent,
        said,
        name: h.out ? h.all : `加人：${S.people(more)}`,
        sub: `${on ? '今日起' : `${from === c.today ? '今日' : S.date(from)}开工`}${h.people.length > 1 ? '，各' : '，每天'}投入 ${h.ratio}%`,
        day: now ? `今天${S.can(t)}` : by && end < by ? `${S.date(end)}，可赶上` : `赶上 ${S.date(by)}`,
        good: true,
        cost: h.out ? h.note : `占用 ${more.length} 人 ${days} 个工作日`,
        note: [h.out ? '' : h.note, /晚 \d/.test(keep) ? keep : ''].filter(Boolean).join('；')
      },
      [
        a(ask, ask?.label || ''),
        a(do1, ask || sent ? `直接${soft}` : h.out ? h.all.replace(/\s*负责$/, '') : '分配人员', { soft: !!ask || !!sent }),
        h.still.length && { to: { kind: 'person', id: h.still[0] }, label: '看负载' }
      ]
    );
  } else if (ask || said)
    row(
      {
        k: 'ask',
        best: !sent && !now && !(late && co.kind !== '过期'),
        said,
        name: `请${co.group}${co.kind === '过期' ? '重新确认' : '提前'}`,
        sub: `由${co.leadText || '组长'}确认`,
        day: co.kind === '过期' || !by || late ? '待确认' : now ? '请对方今天给出结果' : `须赶上 ${S.date(by)}`,
        cost: co.kind === '过期' ? '视回复的日期而定' : '由该组调整人员'
      },
      [a(ask, '发送请求'), a(staff, `直接${staff?.label}`, { soft: true })]
    );
  else if (staff)
    row(
      {
        k: 'staff',
        best: !late && !now,
        name: staff.label,
        sub: '直接调整本任务的人员安排',
        day: !by || late ? '待确认' : now ? '今天要完成' : `须赶上 ${S.date(by)}`,
        cost: '视调整后的投入而定'
      },
      [a(staff, staff.label.slice(0, 2))]
    );
  const p = co.plan, to = (p?.to || []).filter(k => !aims || aims.includes(k.targetId)),
    l = co.later && (!aims || co.miss.some(w => aims.includes(w.targetId!) && w.shiftId === co.later!.shiftId)) ? co.later : null;
  if (l)
    row(
      {
        k: 'later',
        name: `推后${co.miss.length > 1 ? `${S.shift(l.shiftId, 'short')} 的` : ''}${S.dueName(t!)}`,
        sub: `封版前 ${l.was} 个工作日改为${l.now ? ` ${l.now} 个` : '封版当日'}`,
        day: `${S.date(co.readyOn)}即可`,
        cost: `测试时间少 ${l.was - l.now} 个工作日`,
        note: l.note
      },
      [a(l.act, '调整截止日')]
    );
  // 几个目标分别改班，各有各的入口
  if (p) {
    const hurt = co.miss.map(w => w.trainId),
      free = B.uniq(co.fine.map(w => (hurt.includes(w.trainId) && w.shiftId ? S.shift(w.shiftId, 'short') : S.train(w.trainId!)))),
      many = to.length > 1;
    for (const k of to) {
      const lack = k.shiftId && S.ready(k.targetId).lack, verb = k.had ? '调整' : '安排';
      row(
        {
          k: 'plan',
          name: `${many ? S.targetShort(k.targetId) : ''}${k.shiftId ? `${verb}至 ${S.no(k.shiftId)}` : '调整计划'}`,
          sub: free.length && k === to[0] ? `${S.join(free, 2)}不受影响` : '',
          day: '无须提前',
          cost: k.release ? `${S.date(k.release)}发布${(k.far || 0) > 0 ? `，晚于产品期望 ${k.far} 天` : ''}` : '',
          note: lack ? `${lack}，日期可能更晚` : ''
        },
        [a(many || aims ? cbBtn(c, me, 'plan.set', { items: [k.shiftId ? { targetId: k.targetId, shiftId: k.shiftId } : { targetId: k.targetId }] }) : p.act, k.shiftId ? `${k.had ? '改到' : '安排至'} ${S.no(k.shiftId)}` : '调整计划')]
      );
    }
  }
  // 截止日已过的，请人提前也赶不上，推荐后面的办法。今天就截止、又没有人能顶上的，哪种都不推荐
  const first = out.find(k => ['later', 'plan'].includes(k.k)) || out.at(0);
  if (!sent && !now && first && !out.some(k => k.best)) first.best = true;
  return out;
};
// 数据没变就不重算：一次要连下一个工作日也算一遍
const built = once((_: void) => '', x => build(x));
export function boss() {
  return built(look())?.b || null;
}
