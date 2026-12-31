// 分配、拆分、改比例、换人、请假、需求外工作、全量测试人手、名单、权限、日历。
import * as B from './base.ts';
import { day, fill, flag, id, list, must, num, obj, text, word } from './fields.ts';
import { def } from './registry.ts';
import { calcFresh, isOpen, tooLong } from './calc.ts';
import { same as alike } from './changes.ts';
import { sayer } from './say.ts';
import { linked, who } from './source.ts';
import { V, act, assigner, headsTold, byRole, levelOf, mgrs, simulate, standsFor } from './act.ts';
import { groupsFrom, groupsOn, headsOf, isHead, ledBy, linkedOn, linksIn, plain } from './crew.ts';
import { exec } from './act-exec.ts';
import { askOf, helper, newTask, work } from './act-work.ts';
import { barsOn } from './query.ts';
import { tellDates } from './act-version.ts';
import './act-base.ts';
import './act-past.ts';
import type { After, Args, Checked, Full } from './registry.ts';
import type { BusyItem, DayLoad } from './calc.ts';
import type { Calc, Day, FieldError, Group, Id, Link, Need, Person, Phase, Reply, Run, Say, Shift, ShiftFull, Target, Task } from './types.ts';

/** 都是对一条任务办的 */
const ONE = { taskId: must(id('tasks')) };
type One = Args<typeof ONE>;
/** 一条任务怎么安排。接单时一起分人的也用它 */
export const SEAT = {
  groupId: fill(id('groups')),
  people: list(id('people'), 200),
  /** 一共要几人。按名单的组可以比点了名的多，多出来的先占组里的人手，以后再点名 */
  count: num(0, 999),
  ratio: fill(num(5, 100)),
  /** 每天投入和 ratio 不一样的几个人 */
  each: list(obj({ personId: fill(id('people'), '请选择人员'), ratio: fill(num(5, 100)) }), 200),
  /** 谁更新进度 */
  ownerId: id('people'),
  pd: num(0, 999),
  startOn: day,
  /** 只配合前几个工作日，空着是全程 */
  span: num(1, 60)
};
const PUT = { ...ONE, ...SEAT };
type Put = Args<typeof PUT>;
type Err = FieldError | null;
/** 默认的人是怎么来的 */
type From = '平台带的' | '按空闲挑的' | '按答的' | '做开发的' | '不在名单里' | '';
/** 一条任务安排好以后的样子 */
type Seat = Pick<Task, 'groupId' | 'people' | 'count' | 'ratio' | 'ownerId' | 'pd' | 'startOn'> & { each?: Each[] | null };
type Each = { personId: Id; ratio: number };
/** 逐人填的收成任务上的样子：和统一比例一样的不留 */
const ratiosOf = (people: readonly Id[], ratio: number, each: readonly Each[] | null | undefined): Task['ratios'] => {
  const l = (each || []).filter(k => people.includes(k.personId) && k.ratio !== ratio);
  return l.length ? Object.fromEntries(l.map(k => [k.personId, k.ratio])) : undefined;
};
const eachOf = (t: Pick<Task, 'ratios'>): Each[] => Object.entries(t.ratios || {}).map(([personId, ratio]) => ({ personId, ratio }));
const setRatios = (t: Task, ratios: Task['ratios']) => {
  if (ratios) t.ratios = ratios;
  else delete t.ratios;
};
/** 要几人：按名单的组不能少于点了名的 */
const needOf = (g: Group | null | undefined, people: readonly Id[], count: number | null | undefined): number => (
  g?.mode === '人数' ? count ?? 1 : Math.max(people.length, count || 0)
);
const crewErr = (people: readonly Id[], count: number | null | undefined, each: readonly Partial<Record<keyof Each, unknown>>[] | null | undefined, f: string): Err[] => [
  count === null || count === undefined || (Number.isInteger(count) && count <= 50) ? null : { field: f + 'count', text: '需要的人数须为 50 以内的整数' },
  ...(each || []).filter(k => people.includes(k.personId as Id)).map(k => V.ratio(k.ratio, f + 'each'))
];

const T = (c: Calc, p: { taskId: Id }): Task => c.s.tasks[p.taskId], link = (t: Task): Link => ({ kind: 'task', id: t.id });
/** 今天起能不能在这个组接活：长期在组、临时支援，或者以后才来的 */
const canJoin = (c: Calc, id: Id | null | undefined, gid: Id | null | undefined): boolean => !!gid && linksIn(B.pick(c.s.people, id), gid).some(([, to]) => to >= c.today);
/** 任务所在的组；还没分工的是 undefined */
const groupOf = (c: Calc, t: Pick<Task, 'groupId'>): Group | undefined => B.pick(c.s.groups, t.groupId);
const byCount = (c: Calc, t: { groupId?: Id | null }): boolean => B.pick(c.s.groups, t.groupId)?.mode === '人数';
const seg: typeof exec.seg = (...a) => exec.seg(...a),
  close: typeof exec.close = (...a) => exec.close(...a),
  follow: typeof exec.follow = (...a) => exec.follow(...a);
const KIND: Record<Phase, Group['kind']> = { 设计: 'SE', 开发: '开发', 返修: '开发', 配合测试: '开发', 测试: '测试' };

const namesOf = (t: Task): string[] => t.suggest?.names || [];
export const sugIds = (c: Calc, t: Task) => namesOf(t).map(n => who.find(c.s, n).id).filter(i => i !== undefined);
const mine = (skip: readonly Id[]) => (i: BusyItem) => i.taskId !== undefined && skip.includes(i.taskId);

// 拿掉这几条以后，这个人这天还剩多少
const left = (c: Calc, pid: Id, d: Day, skip: Id[]) => {
  const x = c.pday(pid, d), mine1 = mine(skip);
  let free = x.cap;
  for (const i of x.items) if (!mine1(i)) free -= i.ratio;    // 选人时每人每天都要问，不另建数组
  return { free, leave: x.leave, d };
};
// 组里装不装得下：给全量测试留的人手也算；换人这种组里总量不变的不算挤
const groupRoom = (c: Calc, gid: Id, d: Day, skip: Id[]): number => {
  const y = c.gday(gid, d), own = mine(skip);
  let n = Math.max(y.cap, y.used) - y.used;
  for (const i of y.items) if (own(i)) n += i.ratio;
  return n;
};
// 从 from 起，最早哪天开始能连着排完、天天不超：中间请假的顺延，不算没空。九十个工作日内都没有就是 null
const fitStart = (
  c: Calc,
  gid: Id,
  ids: Id[],
  n: number,
  skip: Id[],
  ratio: number,
  units: number,
  from: Day,
  room = (d: Day, one: number): boolean => n * one <= groupRoom(c, gid, d, skip)
): Day | null => {
  const need = Math.max(1, Math.ceil(units / (n * ratio))), rest = Math.ceil(units / n - (need - 1) * ratio);   // 最后一天只要还差的
  let d = c.cal.from(from), at: Day | null = null, run = 0;
  for (let i = 0; i < 90; i++, d = c.cal.next(d)) {
    const now = ids.map(id => left(c, id, d, skip));
    if (now.some(x => x.leave)) continue;
    const one = run === need - 1 ? rest : ratio;
    if (room(d, one) && now.every(x => x.free >= one)) {
      at = at || d;
      if (++run === need) return at;
    } else {
      at = null;
      run = 0;
    }
  }
  return null;
};
// 一个人从 from 起做这么多，哪类组里最早哪天做得完。都排不下是 null
export const soonest = (c: Calc, kind: Group['kind'], pd: number, from: Day) => B.min(
  B.list(c.s.groups)
    .filter(g => g.kind === kind)
    .flatMap(
      g => (
        g.mode === '人数' ? [{ ids: [], ratio: 100 }] : c.pool(g.id).filter(q => q.max > 0).map(q => ({ ids: [q.id], ratio: q.max }))
      ).map(k => {
        const at = fitStart(c, g.id, k.ids, 1, [], k.ratio, pd * 100, from);
        return at && c.cal.add(at, Math.max(1, Math.ceil(pd * 100 / k.ratio)) - 1);
      })
    )
);
// 人选：按“真保存会排在哪几天”看每人还有多少，排得下的在前。看的是把这条（和一起换的）拿掉以后的占用
interface Look {
  groupId?: Id | null;
  ratio?: number;
  /** 一起换过去的几条 */
  withIds?: Id[] | null;
  /** 这几个人不看 */
  exclude?: Id[];
  count?: number;
  left?: number | null;
  pd?: number;
  startOn?: Day | null;
}
export interface Candidate {
  id: Id;
  name: string;
  free: number;
  over: number;
  /** 排得下 */
  ok: boolean;
  isLead: boolean;
  /** 不影响别的组已经答应的事，每天最多还能给多少 */
  clear: number;
  /** 同时在几个组、或有临时投入的：这几个数分开写 */
  note: string;
  start: Day | null;
  end: Day | null;
  /** 最早从哪天起排得下 */
  fitFrom: Day | null;
  fitText: string;
  text: string;
}
export const candidates = (c: Calc, t: Task, o: Look = {}): Candidate[] => {
  const S = sayer(c),
    gid = o.groupId || t.groupId,
    g = B.pick(c.s.groups, gid),
    ratio = o.ratio || t.ratio || 100,
    skip = [t.id, ...(o.withIds || [])],
    keep = (o.exclude || []);
  if (!g || !gid || g.mode === '人数') return [];
  const n = Math.max(1, o.count || t.people.length || t.count || 1),
    units = (o.left ?? (t.state === '进行中' ? c.leftNow(t) : t.state === '等修复' ? t.left : o.pd || t.pd || 1)) * 100,
    on = t.state === '进行中',
    sup = t.phase === '配合测试';
  const from = on ? c.cal.from(c.today) : c.canStart(Object.assign({}, t, { startOn: o.startOn !== undefined ? o.startOn : t.startOn }));
  const extra = (o.withIds || []).flatMap(
    id => (c.task[id] ? c.task[id].days.filter(d => d >= c.today).map(d => ({ d, need: c.s.tasks[id].ratio })) : [])
  );
  // 组里哪天还装得下，几个人看的是同几天
  const at = new Map<Day, number>(), room = (d: Day, one: number): boolean => n * one <= B.ensure(at, d, () => groupRoom(c, gid, d, skip));
  return c.pool(gid)
    .filter(p => p.max > 0 && !keep.includes(p.id))
    .map(p => {
      const run = sup ? null : c.run(Object.assign({}, t, { people: [p.id], count: 1, ratios: undefined, ratio }), from, units / n);
      const days: Day[] = run || c.task[t.id].days.filter(d => d >= c.today), needOn = (d: Day): number => (run?.tail?.on === d ? run.tail.n : ratio);
      let free = p.max, over = 0, own = p.max, need = 0, clear = p.max;
      const lv: Day[] = [], stuck: Day[] = [], hit = new Set<Id>(), mixed = !plain(p),
        look = (d: Day, need1: number, fixed: boolean): void => {
          const x = left(c, p.id, d, skip);
          // 请假的顺延；配合测试的日子跟着测试走，挪不动
          if (x.leave) (fixed ? stuck : lv).push(d);
          if (x.leave && !fixed) return;
          free = Math.min(free, x.free);
          over = Math.max(over, need1 - x.free);
          if (!mixed || !linkedOn(p, gid, d)) return;
          const r = c.room(p.id, gid, d, skip);
          own = Math.min(own, r.own);
          clear = Math.min(clear, r.clear);
          need = Math.max(need, r.need);
          for (const g of r.hit) if (g !== gid) hit.add(g);
        };
      for (const d of days) look(d, needOn(d), sup);
      for (const k of extra) look(k.d, k.need, true);
      if (!mixed) own = clear = free;
      // 支援到期、要离开的，做不到头
      const till = run?.stuck ? c.spanOf(p.id, gid)?.[1] ?? null : null;
      const full = days.filter(d => !room(d, needOn(d))), fine = over <= 0 && !full.length && !till && days.length > 0, can = Math.max(0, free), more = over;
      let fit: Day | null | undefined;
      const others = [...hit].map(S.group).join('、');
      // 后面三样要用的时候才算：排人手时一次试很多人，多数只看空不空
      return {
        id: p.id,
        name: p.name,
        free: can,
        over: more,
        ok: fine,
        isLead: isHead(c.s, g.id, p.id),
        clear: Math.max(0, Math.min(can, clear)),
        note: !mixed ? '' : S.sp(`本组约定内可用 ${Math.max(0, own)}%，个人未安排 ${can}%${need ? `；${others || '其他组'}预留需要 ${need}%，无冲突可用 ${Math.max(0, clear)}%` : ''}`),
        start: days[0] || null,
        end: days[days.length - 1] || null,
        get fitFrom() {
          if (fit === undefined)
            fit = fine ? days[0] || from : on || sup || till ? null : fitStart(c, gid, [p.id], n, skip, ratio, units, from, room);
          return fit;
        },
        get fitText() {
          return S.sp(ratio > p.max ? `每天最多投入 ${p.max}%` : this.fitFrom ? `${S.date(this.fitFrom)}起可安排` : on || sup || till ? '' : '近期均无法安排');
        },
        get text() {
          return S.sp(
            stuck.length ? `${S.range(stuck[0], stuck[stuck.length - 1])}请假`
              : till || !days.length ? till ? `在本组到 ${S.date(till)}，届时未完成` : '在此期间不在本组'
              : more > 0 ? `将超出上限 ${more} 个百分点`
              : full.length
                ? `${c.spans(full.map(d => c.gday(gid, d)), () => true).slice(0, 2).map(x => S.range(x.from, x.to)).join('、')}组内已排满`
              : mixed && clear < ratio ? `影响${others || '其他组'}的预留`
              : mixed && own < ratio ? `超出本组约定 ${ratio - Math.max(0, own)} 个百分点`
              : `每天可投入 ${can}%${lv.length ? `，${S.range(lv[0], lv[lv.length - 1])}请假，工作顺延` : ''}`
          );
        }
      };
    })
    .sort((a, b) =>
      +b.ok - +a.ok
      // 不占别的组预留的在前
      || (a.ok ? +(b.clear >= ratio) - +(a.clear >= ratio) : 0)
      || +a.isLead - +b.isLead
      || (
        a.ok ? b.free - a.free
          : (a.fitFrom || '9') < (b.fitFrom || '9') ? -1
          : (a.fitFrom || '9') > (b.fitFrom || '9') ? 1
          : a.over - b.over
      )
    );
};
// 每天投多少：从这天起天天不超的里面挑最大的；都排不下就给 100%，另说怎么排能最早修完又不超
export const fitRatio = (c: Calc, t: Task, units: number, from: Day) => {
  const gid = t.groupId,
    n = t.people.length || t.count || 1,
    day = c.cal.from(from),
    all = [100, 50, 30, 20]
      .map(ratio => ({ ratio, from: gid && fitStart(c, gid, t.people, n, [t.id], ratio, units, day) }))
      .flatMap(({ ratio, from }) => (from ? [{ ratio, from, end: c.cal.add(from, Math.max(1, Math.ceil(units / (n * ratio))) - 1) }] : [])),
    ok = all.find(k => k.from === day),
    soon = ok || all.slice().sort(B.by('end'))[0];
  return {
    ratio: ok ? ok.ratio : 100,
    ok: !!ok,
    soon: !ok && soon ? { ratio: soon.ratio, startOn: soon.from } : null,
    text: ok ? ''
      : soon ? sayer(c).sp(`现有任务已排满，${sayer(c).date(soon.from)}起可每天投入 ${soon.ratio}%，预计 ${sayer(c).date(soon.end)}完成返修`)
      : '近期均无法安排'
  };
};
// 挑谁：排得下的优先，其次最早有空的
const pickOne = (cand: Candidate[]): Candidate | null =>
  (cand[0] && cand[0].ok ? cand[0] : cand.filter(k => k.fitFrom).sort(B.by('fitFrom'))[0]) || null;
/** 办一条任务，动到的是它的负责组 */
const ofTask = (c: Calc, p: { taskId: Id }) => [B.pick(c.s.tasks, p.taskId)?.groupId];
const groupsFor = (c: Calc, t: Task) => B.list(c.s.groups).filter(g => g.id === t.groupId).map(
  g => ({ id: g.id, name: g.name, mode: g.mode, lead: headsOf(c.s, g.id)[0] || null })
);

/* ---------- 分配 ---------- */
// 谁更新进度：选了人的从这几个人里挑；按人数的组不选人，得是本组在职的人
const ownerErr = (c: Calc, gid: Id | null | undefined, people: Id[], id: Id | null | undefined, field: string): Err => {
  const g = B.pick(c.s.groups, gid);
  if (!id || !g) return null;
  if (people.length) return people.includes(id) ? null : { field, text: '进度更新人须从已选人员中选择' };
  return isHead(c.s, g.id, id) || c.pool(g.id).some(q => q.id === id) ? null : { field, text: `进度更新人须为${g.name}的成员` };
};
const asErr = (c: Calc, p: Put, S: Say, f = ''): Err[] => {
  const t = T(c, p), g = B.pick(c.s.groups, p.groupId), ppl = p.people || [];
  if (!t) return [{ field: f + 'taskId', text: '该任务已不存在' }];
  return [
    !g ? { field: f + 'groupId', text: '请选择负责组' }
      : t.groupId && p.groupId !== t.groupId ? { field: f + 'groupId', text: `该任务已分派给${S.group(t.groupId)}，如需更换负责组，请在“分工”中调整` }
      : g.kind !== KIND[t.phase] ? { field: f + 'groupId', text: `${t.phase}任务须由${KIND[t.phase]}组负责` }
      : g.mode === '人数' ? (ppl.length ? { field: f + 'people', text: `${g.name}按人数安排，不指定具体人员` } : V.pos(p.count, f + 'count', '请填写安排人数'))
      : !ppl.length && !((p.count || 0) > 0 && t.phase !== '配合测试') ? { field: f + 'people', text: '请选择人员' }
      : ppl.some(i => !canJoin(c, i, p.groupId)) ? {
        field: f + 'people',
        text: `只能选择${g.name}的成员`
      }
      : null,
    ...(g?.mode === '名单' ? crewErr(ppl, p.count, p.each, f) : []),
    V.ratio(p.ratio, f + 'ratio'),
    t.phase === '配合测试' ? null : V.pos(p.pd, f + 'pd', '请填写预估工作量'),
    p.span === undefined || p.span === null ? null
      : t.phase !== '配合测试' ? { field: f + 'span', text: '仅配合测试任务可填写配合天数' }
      : Number.isInteger(p.span) && p.span >= 1 && p.span <= 60 ? null
      : { field: f + 'span', text: '配合天数须为 1～60 的整数，不填则全程配合' },
    p.startOn ? V.date(p.startOn, f + 'startOn', '开始日期无效，请重新选择') : null,
    ownerErr(c, p.groupId, ppl, p.ownerId, f + 'ownerId')
  ];
};
/** 登记给一个组的工作，由谁核实 */
export const checkBy = (c: Calc, S: Say, gid: Id | null): string => {
  const who = assigner(c.s, gid), own = !!who && isHead(c.s, gid, who);
  return S.sp(own ? `由${S.group(gid)}${S.person(who)}核实投入` : `由${who ? S.person(who) : '管理员'}代${S.group(gid)}核实投入`);
};
// 还没接单的，只有替本组办事的人能直接分人（保存就算接了）；换组回分工去办
const asGate = (c: Calc, p: One, S: Say, me: Person | null): string | null => {
  const t = T(c, p), h = t && S.hand(t), g = t && groupOf(c, t);
  if (h && h.code === '等分工') return '任务待分工，请先由 SE 指定负责组';
  if (h && h.code === '退回') return '已退回 SE，待重新分工';
  if (h && h.code === '待核实' && !standsFor(c.s, t.groupId, me)) return checkBy(c, S, t.groupId);
  if (h && h.code === '等接单' && me && g && !standsFor(c.s, g.id, me))
    return `${g.name}尚未接单，请先由${S.leadNames(t.groupId) || '组长'}接单`;
  return !t ? '该任务已不存在'
    : ['等分配', '等开始'].includes(t.state) ? null
    : t.state === '进行中' && t.phase === '配合测试' ? '配合测试已随测试开始，人员随开发任务一并调整'
    : t.state === '进行中' ? '任务已开始。更换人员请使用“换人”，调整每天投入请使用“调整投入”'
    : `当前状态为“${S.taskState(t).word}”，不能重新分配`;
};
// 这个人是怎么来的：平台带的；平台写了人、但用不上；没有平台信息，按空闲挑的
const whyNot = (c: Calc, S: Say, t: Task, names = namesOf(t)) => S.sp(
  names
    .map(n => {
      const k = who.find(c.s, n);
      return `${n}${k.id ? `不属于${S.group(t.groupId)}` : k.many ? `在名单中有 ${k.many.length} 位同名人员` : '不在人员名单中'}`;
    })
    .join('、')
);
// 同名的几个里有本组的，是要认一下，不是另外找人
const pickSay = (c: Calc, S: Say, t: Task) => {
  const l = namesOf(t),
    dup = l.filter(n => (who.find(c.s, n).many || []).some(i => linkedOn(c.s.people[i], t.groupId, c.today))),
    no = l.filter(n => !dup.includes(n));
  return [dup.length && `${whyNot(c, S, t, dup)}，请确认具体人员`, no.length && `${whyNot(c, S, t, no)}，请另选人员`].filter(Boolean).join('；');
};
// 还没分配的配合测试，配合的是本组哪几条开发
const devsOf = (c: Calc, t: Task) => B.list(c.s.tasks).filter(k =>
  k.phase === '开发'
  && k.state !== '已取消'
  && k.groupId === t.groupId
  && (t.supportFor ? k.id === t.supportFor : t.after.some(i => (B.pick(c.s.tasks, i)?.after || []).includes(k.id)))
);
const byOf = (c: Calc, S: Say, t: Task, by: From): { by: From; byText: string } => {
  const names = namesOf(t);
  return by === '做开发的' ? { by, byText: '默认由完成此开发任务的人员配合' }
    : by !== '按空闲挑的' ? { by, byText: by && S.sp(`DevOps 负责人：${names.join('、')}，仅供参考`) }
    : names.length ? { by: '不在名单里', byText: S.sp(`DevOps 中的负责人${whyNot(c, S, t)}，已按空闲情况另行推荐`) }
    : { by, byText: '按空闲情况推荐' };
};
// avoid：日子还算不出来的几条一起分，别都挑同一个人。want：从推荐的办法点进来的，每天投多少一起带着
type Form = Seat & { cand: Candidate[]; by: From; byText: string };
const asForm = (c: Calc, t: Task, avoid: Id[] = [], want?: number | null): Form => {
  const gid = t.groupId,
    g = groupOf(c, t),
    sug = sugIds(c, t).filter(i => linkedOn(c.s.people[i], gid, c.today)),
    devs = t.phase === '配合测试' && !t.people.length && !sug.length ? devsOf(c, t) : [],
    crew = B.uniq(devs.flatMap(k => k.people)).filter(i => B.pick(c.s.people, i)?.active && linkedOn(c.s.people[i], gid, c.today)),
    ids = sug.length ? sug : crew,
    ratio = want || (t.state === '等分配' && t.suggest ? t.suggest.ratio : t.ratio),
    pd = (t.retest ? t.left : t.pd) || (t.suggest && t.suggest.pd) || 0;
  const cand = candidates(c, t, { groupId: gid, ratio, pd }),
    one = t.people.length || ids.length || (t.state !== '等分配' && (t.count || 0) > 0 && g?.mode === '名单') || !g || g.mode !== '名单' ? null : pickOne(cand.filter(k => !avoid.includes(k.id))) || pickOne(cand),
    people = t.people.length ? t.people : ids.length ? ids : one ? [one.id] : [];
  // 默认打开就不超出：今天起排不下的，从最早排得下的那天开始
  const S = sayer(c),
    stuck = S.stuck(t),
    from = c.canStart(t),
    n = people.length || (g && g.mode === '人数' ? t.count || 1 : 0),
    fit = t.state === '等分配' && gid && n && !stuck && t.phase !== '配合测试'
      ? fitStart(c, gid, people, n, [t.id], ratio, (pd || 1) * 100, from)
      : null;
  return {
    groupId: gid,
    people,
    count: g && g.mode === '人数' ? t.count || Math.max(1, ...devs.map(k => k.count || 0)) : Math.max(people.length, t.state === '等分配' ? 0 : t.count || 0),
    ratio,
    each: eachOf(t),
    ownerId: (t.ownerId && (!people.length || people.includes(t.ownerId)) ? t.ownerId : people[0]) || (
      g && g.mode === '人数' ? headsOf(c.s, g.id)[0] || null : null
    ),
    pd,
    startOn: fit && fit > from
      ? fit
      : (t.startOn && t.startOn >= c.today ? t.startOn : null) || (!stuck && from === c.cal.from(c.today) ? from : null),
    ...byOf(c, S, t, crew.length ? '做开发的' : ids.length && !t.people.length ? '平台带的' : one ? '按空闲挑的' : ''),
    cand
  };
};
/* 打开分人时默认带谁。接过单、答过日子、还没分人的，默认的人要赶得上答的那天：一个人不行就换一个，再不行照 helper 找人；
   都赶不上才照平常挑，由下面 tardy 那句提醒。只是预填，不存。回执、首页、团队页、批量分配都从这里来 */
const vowOf = (t: Task): Day | null => (t && t.state === '等分配' && t.reply && t.reply.how === '接' && t.reply.readyOn) || null;
const withSeat = (c: Calc, t: Task, v: Seat) => calcFresh(
  Object.assign({}, c.s, {
    tasks: Object.assign({}, c.s.tasks, {
      [t.id]: Object.assign({}, t, {
        groupId: v.groupId,
        people: v.people,
        count: v.count,
        ownerId: v.ownerId,
        ratio: v.ratio,
        ratios: ratiosOf(v.people, v.ratio, v.each),
        pd: v.pd,
        left: t.retest ? v.pd : t.left,
        startOn: v.startOn,
        state: '等开始'
      })
    })
  })
);
const seatFor = (c: Calc, t: Task, avoid: Id[], want?: number | null): Form => {
  const f = asForm(c, t, avoid, want),
    S = sayer(c),
    on = vowOf(t),
    fits = (v: Seat) => {
      const end = withSeat(c, t, v).task[t.id].end;
      return !!end && !!on && end <= on;
    };
  if (!on || t.people.length || !(f.pd > 0) || !f.people.length || S.stuck(t) || fits(f)) return f;
  const put = (people: Id[], ratio?: number | null): Form => ({
    ...asForm(c, { ...t, people, count: people.length }, avoid, ratio),
    by: '按答的',
    byText: S.sp(`按已回复的 ${S.date(on)}推荐`)
  });
  for (const k of f.by === '平台带的' ? [] : f.cand.filter(k => k.ok && k.end && k.end <= on && !f.people.includes(k.id))) {
    const v = put([k.id], want);
    if (fits(v)) return v;
  }
  const h = helper(c, t, on, f.pd);
  return h ? put(h.people, h.ratio) : f;
};
// 按现在选的人排出来，比组长答过的那天晚
const tardy = (S: Say, was: Task, end: Day | null) => {
  const on = vowOf(was);
  return on && end && end > on ? S.sp(`${S.date(end)}${S.can(was)}，比已回复的 ${S.date(on)}晚 ${B.daysBetween(on, end)} 天`) : '';
};
// 比答过的更早：提一句就行，不拦
const ahead = (S: Say, was: Task, end: Day | null) => {
  const on = vowOf(was);
  return on && end && end < on ? S.sp(`已回复 ${S.date(on)}，按此安排 ${S.date(end)}${S.can(was)}`) : '';
};
// 这条最晚哪天要：等它的需求里最早的那天，或者它自己给用的那一班
export const dueOf = (c: Calc, t: Task): { by: Day; word: string } | null => {
  const S = sayer(c),
    own = c.needsOf(t).flatMap(w => (w.by ? [{ ...w, by: w.by }] : [])).sort(B.by('by'))[0],
    m = c.linksOfTask(t.id).some(l => l.needId) ? c.must(t.id) : null;
  return m && (!own || m < own.by) ? { by: m, word: '依赖方的最晚就绪日' }
    : own ? { by: own.by, word: `${own.shiftId ? ` ${S.wantAt(own)}的` : ''}${S.dueName(t)}` }
    : null;
};
// 分完以后逐条看：排在哪几天，谁会超、谁请假，比要的晚不晚
interface Landed {
  taskId: Id;
  start: Day | null;
  end: Day | null;
  dates: string;
  ok: boolean;
  /** 日子要等前序任务 */
  noDate?: true;
  late: number;
  lateText: string;
  tone: 'ok' | 'warn' | 'bad' | 'idle';
  text: string;
}
const landed = (c: Calc, S: Say, id: Id): Landed => {
  const t = c.s.tasks[id],
    i = c.task[id],
    due = t.phase === '配合测试' ? null : dueOf(c, t),   // 跟着测试走，不拿提测的截止日去比
    late = due && i.end && i.end > due.by ? B.daysBetween(due.by, i.end) : 0,
    days = i.days.filter(d => d >= c.today);
  const hit = t.people.flatMap(
    p => c.spans(days.map(d => c.pday(p, d)).filter(d => d.over > 0), (a, b) => a.used === b.used && !!a.leave === !!b.leave)
      .slice(0, 1)
      .map(o => `${S.person(p)}在 ${S.range(o.from, o.to)}${o.last.leave ? '请假，期间仍有安排' : `负载将达 ${o.last.used}%，超出上限 ${o.last.over} 个百分点`}`)
  );
  const gid = t.groupId;
  if (gid && (t.count || 0) > t.people.length)
    hit.push(
      ...c.spans(days.map(d => c.gday(gid, d)).filter(d => d.over > 0), () => true)
        .slice(0, 1)
        .map(o => `${S.group(t.groupId)}在 ${S.range(o.from, o.to)}人力不足`)
    );
  // 没超个人上限的两种轻提示：超出和本组的约定、占了别的组预留要用的
  const most = (p: Id) => Math.max(0, ...days.map(d => (linkedOn(c.s.people[p], gid, d) ? B.sum(c.pday(p, d).items, k => (k.groupId === gid ? k.ratio : 0)) - c.share(p, gid!, d) : 0)));
  const mixed = gid ? t.people.filter(p => !plain(c.s.people[p])) : [], beyond = hit.length ? [] : mixed.flatMap(p => (n => (n > 0 ? [`${S.person(p)}超出本组约定 ${n} 个百分点`] : []))(most(p)));
  const clash = mixed.length || (t.count || 0) > t.people.length ? days.map(c.tightOn).find(k => k.lack && (k.groups.includes(gid!) || mixed.some(p => groupsOn(c.s.people[p], c.today).some(g => k.groups.includes(g))))) : null;
  const soft = [...beyond, clash ? `与${clash.groups.filter(g => g !== gid).map(S.group).join('、') || '其他组'}共用人员不足，需要协调` : ''].filter(Boolean);
  if (S.stuck(t))
    return {
      taskId: id,
      start: null,
      end: null,
      dates: '',
      ok: true,
      noDate: true,
      late: 0,
      lateText: '',
      tone: 'idle',
      text: S.waitDay(t)
    };
  if (i.tooLong)
    return {
      taskId: id,
      start: i.start,
      end: null,
      dates: S.sp(`${S.date(i.start)}开始`),
      ok: false,
      late: 0,
      lateText: '',
      tone: 'bad',
      text: tooLong()
    };
  const lateText = late && due ? `晚于${due.word} ${late} 天` : '';
  return {
    taskId: id,
    start: i.start,
    end: i.end,
    dates: S.range(i.start, i.end),
    ok: !hit.length,
    late,
    lateText: S.sp(lateText),
    tone: hit.length ? 'bad' : late || clash ? 'warn' : 'ok',
    text: S.sp([hit.length ? hit.join('；') : `${i.guess ? '预计 ' : ''}${S.range(i.start, i.end)}，${soft.length ? soft.join('；') : '人力充足'}`, lateText].filter(Boolean).join('，'))
  };
};
const lateTip = (S: Say, r: Landed, name?: boolean) => (
  r.late ? `${name ? `${S.taskFull(r.taskId)}：` : ''}预计 ${S.date(r.end)}完成，${r.lateText}` : null
);
// 开发经理请再看看的，重新答了、重新安排了，就算回了
const askDone = (x: Run, t: Task) => {
  for (const a of t.asks || []) if (!a.done && x.by) a.done = { on: x.today, by: x.by };
};
// 不点“接”、直接安排也是答复：等分人的里没答过、退回过的，和有人请提前还没回的。答的日子就是排出来做完那天。已经分过人、没人在请的，再改安排不算
const took = (x: Run): Reply => ({ how: '接', readyOn: null, reason: '', on: x.today, by: x.by }),
  answer = (x: Run, t: Task): boolean => {
    const on = !!askOf(x.c, t) || (t.state === '等分配' && (t.reply === null || (t.reply && t.reply.how !== '接')));
    if (on) t.reply = took(x);
    askDone(x, t);
    return on;
  };
const saidOn = (c: Calc, S: Say, t: Task) => (c.endOf(t) ? `，${S.date(c.endOf(t))}${S.can(t)}` : '');
// 保存以后的那几句和点“接”同一套：晚了告诉谁协调，几个组都答齐了告诉经理可以排期
const tellSaid = (x: Run, ids: Id[]) => {
  if (!ids.length) return;
  x.told = ids;
  x.after((c, S) => work.answered(x, c, S, ids));
};
// known：这一次已经答过了（接单时一起分人），不再说一遍。交出来的是：这样安排算不算答复了
const assign = (x: Run, p: Full<typeof PUT>, known = false): boolean => {
  const t = x.s.tasks[p.taskId], fresh = answer(x, t), said = fresh || known;
  if (t.reply === null) {
    const r = t.reply = took(x);
    x.after(c => { r.readyOn = c.task[t.id].end; });
  }
  const again = t.state === '等开始', was = t.people.slice(), g = x.s.groups[p.groupId], old = x.c.s.tasks[t.id];
  t.groupId = p.groupId;
  t.people = (p.people || []).slice();
  t.count = needOf(g, t.people, p.count);
  t.ratio = p.ratio;
  setRatios(t, ratiosOf(t.people, p.ratio, p.each));
  t.ownerId = p.ownerId || t.people[0] || headsOf(x.s, g.id)[0] || null;
  if (t.phase !== '配合测试') t.pd = p.pd ?? t.pd;
  // 只配合前几个工作日；清空就是全程
  else if (p.span) t.span = p.span;
  else if (p.span === null) delete t.span;
  if (t.retest) t.left = p.pd ?? t.left;
  t.startOn = p.startOn || null;
  t.state = '等开始';
  // 要配合的测试已经在做了，分配完就算开始
  if (t.phase === '配合测试') follow(x, t.after.map(i => x.s.tasks[i]).find(k => k?.state === '进行中'), x.today);
  work.join(x, t.id);
  x.focus.push(...t.people, ...was);
  x.after((c, S) => {
    const i = c.task[t.id];
    if (t.plan) t.plans.push(Object.assign({ on: x.today, by: x.by, reason: x.reason }, t.plan));
    t.plan = i.start ? { start: i.start, end: i.end } : null;
    t.firstPlan = t.firstPlan || (t.plan && Object.assign({}, t.plan));
    x.line(`${S.task(t.id)}：${S.who(t)}，${S.pace(t)}，${S.days(t)}${i.guess && i.start ? '（前序任务尚未分配，日期为预估）' : ''}`);
    x.tell(
      [t.ownerId],
      `${again ? '任务安排已调整' : '新任务'}：${S.taskFull(t.id)}，${S.stuck(t) ? '日期待前序任务估算后确定' : S.range(i.start, i.end)}`,
      link(t),
      S.stuck(t) ? '' : `${again ? '按调整后的安排，' : ''}从 ${S.date(i.start)}${t.state === '进行中' ? '继续' : '开始'}“${S.task(t.id)}”`
    );
    x.tell(t.people.filter(i => i !== t.ownerId), `参与任务：${S.taskFull(t.id)}，进度由${S.person(t.ownerId)}更新`, link(t));
    x.tell(was.filter(i => !t.people.includes(i)), `已移出任务：${S.taskFull(t.id)}，无需继续处理`, link(t));
    // 答了又没做到，开发经理得知道
    const slow = said ? '' : tardy(S, old, i.end);
    if (slow)
      x.tell(
        mgrs(x.s, B.uniq(t.serves.map(k => B.pick(x.s.targets, k)?.trainId))),
        `${S.group(t.groupId)}已安排${g.mode === '人数' ? '人数' : '人员'}：${S.subject(t)} 预计 ${slow}`,
        link(t)
      );
    x.log(
      'task', t.id,
      `将“${S.task(t.id)}”分配给${S.who(t)}，${S.pace(t)}，${t.phase === '配合测试' ? '随测试进行' : `工作量 ${B.num(t.pd)} 人天`}${saidOn(c, S, t)}`,
      {
        demandId: t.demandId,
        said
      }
    );
  });
  return fresh;
};
// 平台带来的建议安排，可能就是手加过的那条：对上它，这条建议就不要了
const maybeOf = (c: Calc, t: Task) => (t.suggest?.maybe || [])
  .map(i => c.s.tasks[i])
  .filter(k => k && k.state !== '已取消');
/** 关联以后谁的依赖要改到已有任务上，和能不能改：会绕成一圈的不能存，由人先调依赖。into：这一次要并掉的 → 并到哪条 */
const joined = (c: Calc, S: Say, into: Map<Id, Id>) => {
  const s = c.s, needs = B.list(s.needs), at = (i: Id) => into.get(i) || i, ups = (n: Need) => c.upTasks(n).map(k => k.id), notes: string[] = [];
  // 并好以后，一条任务等哪些：并掉的那条原来在等的，由已有的这条接着等
  const waits = (i: Id): Id[] => [
    ...s.tasks[i].after, ...needs.filter(n => n.blockTaskIds.some(k => at(k) === i)).flatMap(ups)
  ].map(at).filter(k => s.tasks[k] && isOpen(s.tasks[k]));
  const reaches = (from: Id[], to: Id[]) => {
    const seen = new Set<Id>(), go = (i: Id): boolean => to.includes(i) || (!seen.has(i) && (seen.add(i), waits(i).some(go)));
    return from.some(go);
  };
  const errs = new Map<Id, string>();
  for (const [tid, bid] of into) {
    const on = needs.filter(n => ups(n).includes(tid)), b = s.tasks[bid], mine = [...b.serves, ...s.tasks[tid].serves];
    const down = [
      ...B.list(s.tasks).filter(k => k.after.includes(tid)).map(k => k.id),
      ...on.flatMap(n => [...n.blockTaskIds, ...n.downTargetIds.filter(i => !mine.includes(i)).flatMap(i => c.work(i).filter(isOpen).map(k => k.id))])
    ].map(at);
    if (isOpen(b) && (reaches(waits(bid), [bid]) || reaches([bid], down.filter(i => i !== bid))))
      errs.set(tid, S.sp(`“${S.task(bid)}”也在等待依赖“${S.task(tid)}”的工作，关联后形成循环依赖。请先调整依赖，或不关联`));
    if (!on.length) continue;
    const twin = on.filter(n => n.upKind === 'task' && needs.some(m => m !== n && doubles(m, n, bid)));
    notes.push(S.sp(`${S.join(B.uniq(on.flatMap(n => n.downTargetIds)).map(i => S.target(i)), 3)}依赖“${S.task(tid)}”，关联后改为等待“${S.task(bid)}”${twin.length ? '。其中已有相同依赖的，合并为一条' : ''}`));
  }
  return { errs, notes };
};
// 改到 bid 以后，和已有的哪条依赖说的是同一件事
const doubles = (m: Need, n: Need, bid: Id) => (
  m.upKind === 'task' && m.upId === bid && m.cond === n.cond && m.downTargetIds.some(i => n.downTargetIds.includes(i))
);
// 等着并掉的那条的，改成等已有的这条；它自己在等的，由已有的这条接着等。原来依赖谁留在 past
const passNeeds = (x: Run, t: Task, b: Task) => {
  const s = x.s, on = new Set(x.c.s.tasks[t.id] ? B.list(x.c.s.needs).filter(n => x.c.upTasks(n).some(k => k.id === t.id)).map(n => n.id) : []), downs: Id[] = [];
  for (const k of B.list(s.tasks)) if (k.splitTo?.includes(t.id)) k.splitTo = B.uniq(k.splitTo.map(i => (i === t.id ? b.id : i)));
  for (const n of B.list(s.needs)) {
    if (n.blockTaskIds.includes(t.id)) n.blockTaskIds = B.uniq(n.blockTaskIds.flatMap(i => (i !== t.id ? i : ['等分配', '等开始'].includes(b.state) ? b.id : [])));
    if (on.has(n.id)) downs.push(...n.downTargetIds);
    if (n.upKind !== 'task' || n.upId !== t.id) continue;
    const old = { upKind: n.upKind, upId: n.upId, cond: n.cond, on: x.today, by: x.by }, d = B.list(s.needs).find(m => m !== n && doubles(m, n, b.id));
    n.past.push(old);
    n.upId = b.id;
    x.log('need', n.id, `依赖项由“${x.S.task(t.id)}”改为“${x.S.task(b.id)}”：两项为同一任务${d ? '，与已有依赖合并' : ''}`, { demandId: s.contents[s.targets[n.downTargetIds[0]].contentId].demandId });
    if (!d) continue;
    d.downTargetIds = B.uniq([...d.downTargetIds, ...n.downTargetIds]);
    d.blockTaskIds = B.uniq([...d.blockTaskIds, ...n.blockTaskIds]);
    d.scope = B.uniq([d.scope, n.scope].filter(Boolean)).join('；');
    d.past.push(...n.past);
    delete s.needs[n.id];
  }
  if (!downs.length) return;
  const who = x.S.join(B.uniq(downs).map(i => x.S.target(i)), 3);
  x.line(`${who}改为等待“${x.S.task(b.id)}”`, 1);
  if (isOpen(b)) x.tell([b.ownerId, ...headsTold(s, b.groupId)], `${who}依赖“${x.S.task(b.id)}”，请按期就绪`, { kind: 'task', id: b.id });
};
const same = (x: Run, tid: Id, bid: Id) => {
  const s = x.s, t = s.tasks[tid], b = s.tasks[bid];
  passNeeds(x, t, b);
  b.arNos = B.uniq(b.arNos.concat(t.arNos));
  b.srNo = b.srNo || t.srNo;
  // 它服务的目标由已有的这条接着做，不然那几个目标就少了一项工作
  const more = t.serves.filter(i => !b.serves.includes(i));
  b.serves = B.uniq([...b.serves, ...t.serves]);
  t.state = '已取消';
  t.reason = `与“${x.S.task(b.id)}”为同一任务`;
  t.doneOn = x.today;
  x.told.push(t.id);
  for (const k of B.list(s.tasks)) if (k.after.includes(t.id)) k.after = B.uniq(k.after.map(i => (i === t.id ? b.id : i)));
  work.relink(s, b.serves);
  x.focus.push(...b.people);
  x.line(`${t.arNos.join('、')} 已匹配现有任务“${x.S.task(b.id)}”，人员、投入和进度不变，未新增任务`);
  if (more.length) x.line(`“${x.S.task(b.id)}”同时用于${more.map(i => x.S.target(i)).join('、')}`);
  x.log('task', b.id, `将 ${t.arNos.join('、')} 匹配到已有任务“${x.S.task(b.id)}”`, { demandId: b.demandId });
};
// 再加一个人到哪天：组里要真有人空着才算得数，没有就说从哪天起才有
type EndIf = (o: Partial<Task>, at: Day) => string;
const oneMore = (c: Calc, S: Say, t: Task, from: Day, units: number, end: EndIf) => {
  const n = c.size(t) + 1, gid = t.groupId;
  if (gid && byCount(c, t))
    return (l => l.some(d => (l.tail?.on === d ? l.tail.n : n * t.ratio) > groupRoom(c, gid, d, [t.id])))(c.run({ ...t, count: n }, from, units)) ? '组内人力已排满' : end({ count: n }, from);
  const list = candidates(c, t, { count: n, exclude: t.people, startOn: from }),
    ok = list.find(k => k.ok),
    next = B.min(list.map(k => k.fitFrom));
  return ok ? end({ people: [...t.people, ok.id], count: n }, from) : next ? `${S.date(next)}起组内才有可用人员` : '组内暂无可用人员';
};
// 晚一天开始、多一人、少一人，各到哪天：只给看，不用再点
const tries = (c: Calc, S: Say, id: Id) => {
  const t = c.s.tasks[id], i = c.task[id], n = c.size(t);
  if (!i.end || !i.start || S.stuck(t) || t.phase === '配合测试') return '';
  const on = t.state === '进行中',
    from = on ? c.today : i.start,
    units = c.leftNow(t) * 100,
    end: EndIf = (o, at) => {
      const d = c.run(Object.assign({}, t, o), at, units).pop();
      return d ? S.date(d) : '暂无法估算';
    };
  return S.sp(
    [
      on ? '' : `晚 1 天开始：${end({}, c.cal.next(from))}`,
      `多 1 人：${oneMore(c, S, t, from, units, end)}`,
      n > 1 ? `少 1 人：${end({ people: t.people.slice(0, -1), count: n - 1 }, from)}` : ''
    ]
      .filter(Boolean)
      .join('；')
  );
};
// 录老工作：实际已经开始的，填实际开始日和今天起剩余的人天。今天以前的人力记录不补
const ASSIGN = {
  ...PUT,
  /** 实际已经开始的，补记哪天开始、今天起还剩几人天 */
  startedOn: day,
  left: num(0, 999),
  /** 测试期间继续配合，顺带建一条配合测试 */
  support: obj({ ratio: num(5, 100), span: num(1, 60) })
};
type Assign = Args<typeof ASSIGN>;
const begunErr = (c: Calc, p: Assign, S: Say): Err[] => {
  const t = T(c, p), w = t.after.map(i => c.s.tasks[i]).filter(k => k && isOpen(k));
  return !p.startedOn
    ? []
    : [
      t.phase === '配合测试'
        ? { field: 'startedOn', text: '随测试任务自动开始，无需填写' }
        : V.date(p.startedOn, 'startedOn', '实际开始日无效，请重新选择') || (
          p.startedOn > c.today ? { field: 'startedOn', text: '实际开始日不能晚于今日' }
            : p.startedOn < c.s.calendar.range.from ? { field: 'startedOn', text: `实际开始日不能早于工作日历的起始日 ${S.date(c.s.calendar.range.from)}` }
            : null
        ),
      t.phase === '测试' && w.length ? { field: 'startedOn', text: `前序任务尚未完成：${w.map(k => S.task(k.id)).join('、')}` } : null,
      p.startOn ? { field: 'startOn', text: '已填写实际开始日，不能同时填写计划开始日' } : null,
      V.pos(p.left, 'left', '请填写今日起剩余工作量')
    ];
};
export const begin = (x: Run, t: Task, on: Day, left: number) => {
  t.state = '进行中';
  t.startedOn = t.startedOn || on;
  t.left = left;
  t.leftFrom = x.today;
  t.segs.push(seg(t, on));
  follow(x, t, on);
};
// 分配开发时能不能顺带定下“测试期间继续配合”（V-14）：后面有没做完的测试，本组还没有配合这些测试的任务。返回要配合的测试
const helpable = (c: Calc, t: Task) => {
  if (t.phase !== '开发') return [];
  const tests = B.list(c.s.tasks).filter(k => k.phase === '测试' && isOpen(k) && [...k.after, ...(k.soon || [])].includes(t.id)),
    has = B.list(c.s.tasks).some(k =>
      k.phase === '配合测试'
      && k.state !== '已取消'
      && k.groupId === t.groupId
      && (k.supportFor === t.id || tests.some(q => k.after.includes(q.id)))
    );
  return has ? [] : tests;
};
const helpRows = (S: Say, tests: readonly Task[]) => tests.map(k => ({
  taskId: k.id,
  name: S.task(k.id),
  dates: S.days(k) || (k.pd ? '日期待定' : '日期待定，测试工作量待估')
}));
const helpErr = (c: Calc, p: Assign): Err[] => {
  const h = p.support;
  if (!h) return [];
  return !helpable(c, T(c, p)).length
    ? [{ field: 'support', text: '此任务没有待完成的测试，或本组已有配合测试任务' }]
    : [
      h.ratio === undefined || h.ratio === null ? null : V.ratio(h.ratio, 'support.ratio'),
      h.span === undefined || h.span === null || (Number.isInteger(h.span) && h.span >= 1 && h.span <= 60)
        ? null
        : { field: 'support.span', text: '配合天数须为 1～60 的整数，不填则全程配合' }
    ];
};
// 同样的人，跟着这几条测试走；比例不填就和开发一样，天数不填就是全程
const addHelp = (x: Run, t: Task & { groupId: Id }, h: { ratio?: number | null; span?: number | null }): Id => {
  const tests = helpable(x.c, x.c.s.tasks[t.id]),
    id = newTask(x, {
      demandId: t.demandId,
      phase: '配合测试',
      name: t.name,
      groupId: t.groupId,
      after: tests.map(k => k.id),
      serves: t.serves.filter(i => tests.some(k => k.serves.includes(i))),
      componentId: t.componentId,
      versionId: t.versionId,
      supportFor: t.id,
      sentOn: x.today,
      reply: took(x)
    });
  x.after(c => {
    const r = x.s.tasks[id].reply;
    if (r) r.readyOn = c.task[id].end;
  });
  assign(
    x,
    {
      taskId: id,
      groupId: t.groupId,
      people: t.people,
      count: t.count,
      ownerId: t.ownerId,
      ratio: h.ratio ?? t.ratio,
      span: h.span ?? null
    },
    true
  );
  return id;
};
// 还没开始的，最晚哪天开始才赶得上截止日；正好卡在截止日做完的，说没有余量
const lastStart = (c: Calc, S: Say, id: Id) => {
  const t = c.s.tasks[id], i = c.task[id], due = t.phase === '配合测试' ? null : dueOf(c, t);
  if (t.state !== '等开始' || !due || !i.start || !i.end || i.end > due.by) return '';
  return `${i.end === due.by ? '时间无余量，' : ''}最晚 ${S.date(c.cal.add(due.by, 1 - i.days.length))}开始，才能赶上${due.word}`;
};
export const taskAssign = def('task.assign', {
  in: ASSIGN,
  name: (c, p) => {
    const t = B.pick(c.s.tasks, p.taskId), num = t && byCount(c, t), again = t && t.state === '等开始';
    return num ? (again ? '调整人数' : '安排人数') : again ? '调整人员' : '分配人员';
  },
  need: 3,
  groups: (c, p) => [B.pick(c.s.tasks, p.taskId)?.groupId || p.groupId],
  load: true,
  gate: asGate,
  form: (c, p, S) => {
    const t = T(c, p),
      { cand, by, byText, ...v } = seatFor(
        c,
        { ...t, ...(p.people ? { people: p.people, count: p.people.length } : {}), ...(p.pd && p.pd > 0 ? { pd: p.pd } : {}) },
        [],
        p.ratio
      );
    if (p.startOn && p.startOn >= c.today) v.startOn = p.startOn;
    const need = S.wantLine(c.needsOf(t));
    const s = t.suggest, m = c.must(t.id), helps = helpable(c, t);
    return {
      title: `${act.name('task.assign', p)}：${S.taskFull(t.id)}`,
      now: [
        s
          ? `DevOps 参考值（${s.ar}）：${(s.names || []).length ? s.names.join('、') : '人员未填写'}，工作量 ${s.work && s.work !== '没写' ? s.work : '未填写'}`
          : null,
        s && s.names.length && !sugIds(c, t).some(i => linkedOn(c.s.people[i], t.groupId, c.today)) ? pickSay(c, S, t) : null,
        m ? `依赖此任务的交付目标，最早截止日为 ${S.date(m)}` : null,
        need || (t.serves.length ? `交付目标：${t.serves.map(i => S.target(i)).join('、')}` : null)
      ],
      vals: Object.assign(
        v,
        t.phase === '配合测试' ? { span: t.span ?? null } : { startedOn: null, left: null },
        helps.length ? { support: null as { ratio: number; span: number | null } | null } : {},
        { reason: '' }
      ),
      opts: {
        // 没有就不出这一行。勾上时 vals.support 填 { ratio, span }
        ...(
          helps.length
            ? {
              support: {
                label: '测试期间继续配合',
                ratio: v.ratio,
                span: null,
                tests: helpRows(S, helps)
              }
            }
            : {}
        ),
        groups: groupsFor(c, t),
        people: cand,
        by, byText,
        startNote: v.startOn ? '' : S.sp(`不填写则在前序任务完成后开始，${S.waitDay(t) || `目前预计 ${S.date(c.canStart(t))}`}`)
      },
      note: '保存后生效，并占用人力'
    };
  },
  check: (c, p, S) => ({
    errors: [...asErr(c, p, S), ...begunErr(c, p, S), ...helpErr(c, p)],
    warnings: [!S.stuck(T(c, p)) && T(c, p).after.some(i => c.guessy(c.s.tasks[i])) ? '前序任务尚未分配，当前日期为预估' : null]
  }),
  run: x => {
    const t = x.s.tasks[x.p.taskId], said = assign(x, x.p), { startedOn, left, groupId, support } = x.p;
    if (startedOn) {
      begin(x, t, startedOn, left ?? 0);
      x.line(`实际开始日 ${x.S.date(startedOn)}，今日起剩余 ${B.num(left ?? 0)} 人天`);
      x.log('task', t.id, `补记开始：${x.S.task(t.id)}，实际开始日 ${x.S.date(startedOn)}`, { demandId: t.demandId });
    }
    x.after((c, S) => x.line(lastStart(c, S, t.id), 1));
    const helpId = support ? addHelp(x, { ...t, groupId }, support) : null;
    tellSaid(x, said ? [t.id] : []);
    x.after((c, S) => earlier(x, c, S, [t.id]));
    const o = x.c.s.tasks[t.id], num = x.S.man(t.groupId) === '定人数', first = x.c.s.tasks[t.id].state !== '等开始';
    x.title =
      `${num ? (first ? `已安排 ${t.count} 人` : `已调整为 ${t.count} 人`) : x.S.hand(o).code === '等接单' ? '已接单并分配' : first ? '已分配' : '已调整人员'}：${x.S.task(t.id)}`;
    x.link = link(t);
    return helpId;
  },
  extra: (c, p, S, r) => {
    // 一处 return：分成两处，推出来的类型就没有 rows 这几样了
    const row = r && landed(r.c, r.S, p.taskId), slow = row && tardy(r.S, T(c, p), row.end);
    return {
      ...(
        row && {
          rows: [row],
          ...(r.did ? { support: landed(r.c, r.S, r.did) } : {}),
          // 要配合的测试按这次填的算，不是没填以前的
          tests: helpRows(r.S, helpable(c, T(c, p)).map(k => r.c.s.tasks[k.id])),
          tries: tries(r.c, r.S, p.taskId),
          hint: ahead(r.S, T(c, p), row.end),
          warnings: [slow && `按此安排，${slow}`, lateTip(r.S, row)]
        }
      )
    };
  }
});
// 接单和分配用同一套：预填、检查、保存、逐条结论
// 后面的测试估了人天，前面那条要的日子往前挪了；前面答的、排的因此不够了，才告诉那个组长一次
const earlier = (x: Run, c: Calc, S: Say, ids: Id[]) => {
  for (const id of B.uniq(ids.flatMap(i => x.s.tasks[i].after))) {
    const t = x.s.tasks[id], old = x.c.s.tasks[id];
    if (!t || !old || !isOpen(t) || !t.groupId || ids.includes(id)) continue;
    const was = x.c.needsOf(old),
      w = c.needsOf(t).find(k => k.ok === false && k.push && !was.some(o => o.targetId === k.targetId && o.ok === false));
    if (!w) continue;
    x.tell(
      headsTold(x.s, t.groupId),
      `截止日提前：${S.task(id)}，${S.dueName(t)}为 ${S.date(w.by)}（${S.wantWhy(w)}）。${t.state === '等分配' ? '已回复的就绪日' : '目前预计完成日'}为 ${S.date(w.end)}，晚 ${w.late} 天`,
      link(t)
    );
  }
};
/** 批量分配只管分到人：清空了人的那一行照样要选，先定人数的到单条里办 */
const manyErr = (c: Calc, p: Put, S: Say, f = ''): Err[] => (
  !p.people?.length && T(c, p) && B.pick(c.s.groups, p.groupId)?.mode === '名单' && p.groupId === T(c, p).groupId ? [{ field: f + 'people', text: '请选择人员' }] : asErr(c, p, S, f)
);
/** 批量分配预览的一行 */
type ManyRow = Landed & { hint?: string };
export const kit = { asForm, asErr, assign, landed, askDone, same, joined, earlier, devsOf };
const manAll = (c: Calc, items: { groupId?: Id | null }[]) => (items.length && items.every(k => byCount(c, k)) ? '安排人数' : '分配人员');
export const taskAssignMany = def('task.assignMany', {
  in: { items: fill(list(obj({ ...PUT, by: text(20) }), 200)), taskIds: list(id('tasks')), groupId: id('groups') },
  name: '批量分配',
  need: 3,
  groups: (c, p, me) => (p.items || p.taskIds?.map(taskId => ({ taskId })))?.map(i => B.pick(c.s.tasks, i.taskId)?.groupId)
    || (p.groupId ? [p.groupId] : ledBy(c.s, me?.id).map(g => g.id)),
  load: true,
  // 默认只带已经接了单、等定人的。等接单的在“接单”里一起办
  // 一条接一条算：前面几条已经占上的人，后面的看得见。平台没带人的按空闲挑；挑不出人、没估工作量的先不勾
  form: (c, p, S, me) => {
    const lead = ledBy(c.s, me?.id).map(g => g.id),
      ids = p.taskIds || B.list(c.s.tasks)
        .filter(t =>
          ['等定人', '过期'].includes(S.hand(t).code) && (
            p.groupId ? t.groupId === p.groupId : !lead.length || (!!t.groupId && lead.includes(t.groupId))
          )
        )
        .map(t => t.id);
    let cc = c;
    const same: Id[] = [],
      rows = ids.map(id => {
        const t = cc.s.tasks[id],
          wait = S.noDate(t),
          { cand, by, byText, ...v } = seatFor(cc, t, wait ? same : []),
          head = byCount(cc, v),
          item = { taskId: id, ...v, by },
          no = asGate(cc, { taskId: id }, S, me),
          note = no || (
            !v.pd && t.phase !== '配合测试' ? '工作量待估，请先填写预估工作量'
              : !v.people.length && !head ? namesOf(t).length ? `${whyNot(cc, S, t)}，组内近期无可用人员` : '组内近期无可用人员'
              : wait ? S.sp(`前序任务“${S.task(wait)}”工作量待估，暂无法估算日期。如需现在分配，请勾选`)
              : ''
          );
        if (wait) same.push(...v.people);
        if (!note) cc = withSeat(cc, t, v);
        return {
          taskId: id,
          name: S.taskFull(id),
          suggest: t.suggest,
          work: t.suggest ? t.suggest.work : '',
          pd: t.pd,
          people: cand,
          by, byText,
          byNames: namesOf(t),
          mode: B.pick(cc.s.groups, v.groupId)?.mode,
          item,
          on: !note,
          note,
          noDate: !!wait
        };
      }),
      n = (...k: From[]) => rows.filter(r => r.on && k.includes(r.by)).length,
      hold = rows.filter(r => r.noDate).length,
      off = rows.filter(r => !r.on && !r.noDate).length;
    return {
      title: `${manAll(c, rows.map(r => r.item)) === '安排人数' ? '批量安排人数' : '批量分配'}：${rows.length} 项任务`,
      now: [
        `${rows.length} 项${rows.length && rows.every(r => r.mode === '人数') ? '待安排人数' : '待分配'}${n('平台带的') ? `，${n('平台带的')} 项采用 DevOps 负责人` : ''}${n('按答的') ? `，${n('按答的')} 项按已回复的日期推荐` : ''}${n('按空闲挑的', '不在名单里') ? `，${n('按空闲挑的', '不在名单里')} 项按空闲情况推荐` : ''}${hold ? `，${hold} 项暂无法估算日期，默认不选` : ''}${off ? `，${off} 项需手动指定` : ''}`
      ],
      vals: { items: rows.filter(r => r.on).map(r => r.item), reason: '' },
      opts: { rows },
      note: '仅分配已选任务，保存后占用人力'
    };
  },
  extra: (c, p, S, r, me) => {
    const of = (q: Pick<After<unknown, unknown>, 'c' | 'S'>, ids: Id[]): ManyRow[] => ids.map(i => landed(q.c, q.S, i));
    if (r) {
      const rows = of(r, r.x.p.items.map(k => k.taskId)).map(k => ({ ...k, hint: ahead(r.S, c.s.tasks[k.taskId], k.end) }));
      return {
        rows,
        warnings: rows
          .flatMap(k => {
            const w = tardy(r.S, c.s.tasks[k.taskId], k.end);
            return [w && `${S.taskFull(k.taskId)}：按此安排，${w}`, lateTip(r.S, k, true)];
          })
          .filter(Boolean)
          .slice(0, 4)
      };
    }
    const items = p.items || [],
      bad = Object.fromEntries(items.map(k => [k.taskId, asGate(c, k, S, me) || manyErr(c, k, S).find(Boolean)?.text])),
      good = items.filter(k => !bad[k.taskId]),
      // simulate 按名字办哪种操作都行，它交出来的 extra 是什么样只有这里知道
      part = good.length && good.length < items.length
        ? simulate('task.assignMany', { items: good, reason: p.reason }, me).extra as { rows?: ManyRow[] }
        : null,
      q = part?.rows || [];
    return {
      rows: items.map((k): ManyRow =>
        q.find(x => x.taskId === k.taskId) || {
          taskId: k.taskId,
          start: null,
          end: null,
          dates: '',
          ok: false,
          late: 0,
          lateText: '',
          tone: 'bad',
          text: S.sp(bad[k.taskId] || '')
        }
      )
    };
  },
  check: (c, p, S, me) => ({
    errors: [
      p.items?.length ? null : { field: 'items', text: '请至少选择 1 项任务' },
      ...(p.items || []).flatMap((k, i, items) => {
        const g = items.findIndex(q => q.taskId === k.taskId) < i ? '该任务重复选择，请保留一项' : asGate(c, k, S, me);
        return g ? [{ field: `items.${i}`, text: g }] : manyErr(c, k, S, `items.${i}.`);
      })
    ]
  }),
  run: x => {
    tellSaid(x, x.p.items.filter(k => assign(x, k)).map(k => k.taskId));
    x.after((c, S) => earlier(x, c, S, x.p.items.map(k => k.taskId)));
    x.title = manAll(x.c, x.p.items) === '安排人数' ? `已安排 ${x.p.items.length} 项任务的人数` : `已分配 ${x.p.items.length} 项任务`;
    x.link = { page: 'team', params: {} };
  }
});

const activeGate = (c: Calc, p: One, _S: Say) => {
  const t = T(c, p);
  return !t ? '该任务已不存在' : t.state === '等分配' ? '任务尚未分配' : !isOpen(t) ? '任务已结束' : t.state === '等确认返修' ? '请先确认返修安排，再作调整' : null;
};
// 已经开始的，从今天起换一段：今天以前的不动
const cut = (x: Run, t: Task) => {
  if (t.state !== '进行中') return;
  const left = x.c.leftNow(x.c.s.tasks[t.id]);
  close(x.c, t, x.c.cal.prev(x.today));
  t.left = left;
  t.leftFrom = x.today;
};
const reopen = (x: Run, t: Task) => {
  if (t.state === '进行中') t.segs.push(seg(t, x.today));
};
const hist = (x: Run, t: Task, who?: string) => (
  t.startedOn && t.startedOn < x.today ? `${x.S.date(x.c.cal.prev(x.today))}及以前的投入${who ? `仍计入${who}` : '按原比例计算'}` : ''
);

export const taskRatio = def('task.ratio', {
  in: { ...ONE, ratio: fill(num(5, 100)), left: num(0, 999) },
  name: '调整投入',
  need: 3,
  groups: ofTask,
  load: true,
  gate: activeGate,
  form: (c, p, S) => {
    const t = T(c, p),
      i = c.task[t.id],
      m = c.must(t.id),
      from = t.state === '进行中' ? c.today : i.start,
      try1 = (r: number) => (i.end && from && c.run({ ...t, ratio: r, ratios: undefined }, from, c.leftNow(t) * 100).pop()) || null;
    const opts = [25, 50, 75, 100].filter(r => r !== t.ratio).map(
      r => ({ ratio: r, end: try1(r), text: i.end ? `${r}%：预计 ${S.date(try1(r))}完成` : `${r}%` })
    ),
      fit = m && i.end && i.end > m ? opts.filter(o => o.end && o.end <= m)[0] : null;
    return {
      title: `调整投入：${S.taskFull(t.id)}`,
      now: [
        `当前：${S.who(t)}，${S.pace(t)}，${S.doneBy(t)}`,
        m ? `依赖此任务的交付目标，最早截止日为 ${S.date(m)}` : null,
        t.people.length > 1 ? '所有人员将统一调整为同一比例。如需逐人设置，请使用“调整参与人员”' : null
      ],
      vals: { ratio: p.ratio || (fit ? fit.ratio : t.ratio), reason: '' },
      opts: { quick: opts, left: B.num(c.leftNow(t)) }
    };
  },
  check: (c, p) => ({
    errors: [
      V.ratio(p.ratio),
      leftErr(T(c, p), p.left),
      p.ratio === T(c, p).ratio && !T(c, p).ratios && (p.left ?? null) === null ? { field: 'ratio', text: '与当前投入相同，请重新填写' } : null
    ]
  }),
  extra: (c, p, S, r) => ({ needReason: slipWhy(c, r, (p.left ?? 0) > c.leftNow(T(c, p))) }),
  run: x => {
    const { left } = x.p, t = x.s.tasks[x.p.taskId], was = t.ratio, e0 = x.c.task[t.id].end, said = answer(x, t);
    cut(x, t);
    if (left !== undefined && left !== null && t.state === '进行中') t.left = left;
    t.ratio = x.p.ratio;
    delete t.ratios;
    reopen(x, t);
    x.focus = t.people;
    x.link = link(t);
    x.title = `已调整投入：${x.S.task(t.id)}，每天 ${t.ratio}%`;
    x.after((c, S) => {
      const e = c.task[t.id].end;
      x.line(!e ? S.waitDay(t) : e === e0 ? `预计完成日仍为 ${S.date(e)}` : `预计完成日 ${S.date(e0)} → ${S.date(e)}`);
      if (hist(x, t)) x.line(hist(x, t), 9);
      x.tell(t.people, `投入已调整：${S.task(t.id)}，每天 ${t.ratio}%，${S.doneBy(t)}`, link(t));
      x.log('task', t.id, `调整“${S.task(t.id)}”的每天投入：${was}% → ${t.ratio}%${saidOn(c, S, t)}`, { demandId: t.demandId, said });
    });
    tellSaid(x, said ? [t.id] : []);
  }
});

// 剩余改多了、预计班次因此变晚的，要写原因。换人、调整投入、更新剩余共用；r 是照这次算出来的结果
export const slipWhy = (c: Calc, r: { c: Calc } | null, more: boolean) => {
  if (!r || !more) return '';
  const l = B.list(c.s.targets).filter(t => {
    const a = c.target[t.id].forecast, b = r.c.target[t.id].forecast;
    return a && c.live(t) && (!b || r.c.shift[b].release > c.shift[a].release);
  });
  return l.length ? `剩余工作量增加，预计班次推迟：${sayer(c).join(l.map(t => sayer(c).target(t.id)), 3)}。请填写原因` : '';
};
// 顺手改剩余：不填就是不改；没开始的没有剩余可改
const leftErr = (t: Task, v: number | null | undefined): Err => (
  v === undefined || v === null ? null : t.state !== '进行中' ? { field: 'left', text: '任务尚未开始，不能调整剩余工作量' } : V.pos(v, 'left', '请填写剩余工作量')
);
const supports = (c: Calc, t: Task, pid: Id) => B.list(c.s.tasks).filter(k =>
  k.phase === '配合测试'
  && isOpen(k)
  && k.state !== '等分配'
  && k.people.includes(pid)
  && (k.supportFor ? k.supportFor === t.id : k.demandId === t.demandId && k.groupId === t.groupId)
);
export const taskSwap = def('task.swap', {
  in: { ...ONE, fromId: fill(id('people'), '请选择原人员'), toId: fill(id('people'), '请选择接手人员'), withIds: list(id('tasks')), left: num(0, 999) },
  name: '换人',
  need: 3,
  groups: ofTask,
  load: true,
  gate: (c, p, S) => {
    const t = T(c, p), g = activeGate(c, p, S);
    return g || (t.phase === '配合测试' ? '配合测试的人员随开发任务一并调整' : !t.people.length ? `${S.group(t.groupId)}按人数安排，未指定具体人员` : null);
  },
  form: (c, p, S) => {
    const t = T(c, p),
      from = p.fromId && t.people.includes(p.fromId) ? p.fromId : t.people[0],
      sup = supports(c, t, from),
      withIds = p.withIds || (sup.length === 1 ? [sup[0].id] : []),
      left = p.left ?? c.leftNow(t),
      cand = candidates(c, t, { exclude: t.people, withIds, left }),
      o = c.overs('person', from)[0],
      i = c.task[t.id];
    return {
      title: `换人：${S.taskFull(t.id)}`,
      now: [
        `当前：${S.who(t)}，${S.pace(t)}，${i.end ? S.range(B.max(i.start, t.state === '进行中' && c.today), i.end) : S.waitDay(t)}`,
        o ? `${S.overText(from, o)}` : null
      ],
      vals: Object.assign(
        { fromId: from, toId: p.toId || (cand[0] && cand[0].ok ? cand[0].id : null), withIds, reason: '' },
        t.state === '进行中' ? { left } : {}
      ),
      opts: {
        from: t.people.map(i => ({ id: i, name: S.person(i) })),
        to: cand,
        supports: sup.map(k => ({ id: k.id, name: `${S.task(k.id)}，${S.days(k)}` })),
        others: B.list(c.s.groups).filter(g => g.kind === KIND[t.phase] && g.id !== t.groupId).map(
          g => ({ id: g.id, name: g.name, text: S.sp(`${g.name}的成员不能直接接手${S.group(t.groupId)}的任务。可先完成当前任务，再为${g.name}新建任务`) })
        )
      },
      note: '保存后由接手人员继续，此前的投入仍计入原人员'
    };
  },
  check: (c, p, S) => {
    const t = T(c, p), q = B.pick(c.s.people, p.toId), from = p.fromId || '';
    return {
      errors: [
        t.people.includes(from) ? null : { field: 'fromId', text: '请选择原人员' },
        !q ? { field: 'toId', text: '请选择接手人员' }
          : !linkedOn(q, t.groupId, c.today) ? { field: 'toId', text: `接手人员须为${S.group(t.groupId)}的成员` }
          : t.people.includes(q.id) ? { field: 'toId', text: `${q.name}已参与该任务` }
          : null,
        leftErr(t, p.left),
        (p.withIds || []).some(i => !supports(c, t, from).some(k => k.id === i)) ? { field: 'withIds', text: '一并移交的任务已变化，请重新选择' } : null
      ]
    };
  },
  extra: (c, p, S, r) => ({ needReason: slipWhy(c, r, (p.left ?? 0) > c.leftNow(T(c, p))) }),
  run: x => {
    const p = x.p,
      t = x.s.tasks[p.taskId],
      go = (k: Task) => {
        cut(x, k);
        k.people = k.people.map(i => (i === p.fromId ? p.toId : i));
        if (k.ratios?.[p.fromId] !== undefined) {
          const { [p.fromId]: ratio, ...rest } = k.ratios;
          k.ratios = { ...rest, [p.toId]: ratio };
        }
        if (k.ownerId === p.fromId) k.ownerId = p.toId;
        reopen(x, k);
      };
    const from = (c: Calc) => (before ? x.today : c.task[t.id].start);
    const before = t.state === '进行中', said = answer(x, t);
    go(t);
    if (before && p.left) t.left = p.left;
    for (const id of B.uniq(p.withIds || [])) go(x.s.tasks[id]);
    x.focus = [p.fromId, p.toId];
    x.link = link(t);
    x.title = `已换人：${x.S.task(t.id)}，${x.S.person(p.fromId)} → ${x.S.person(p.toId)}`;
    x.after((c, S) => {
      const e0 = x.c.task[t.id].end, e = c.task[t.id].end;
      x.line(
        !e
          ? `后续投入计入${S.person(p.toId)}，${S.waitDay(t)}`
          : `${S.date(from(c))}起由${S.person(p.toId)}接手，预计完成日${e === e0 ? `仍为 ${S.date(e)}` : ` ${S.date(e0)} → ${S.date(e)}`}`
      );
      if (hist(x, t)) x.line(hist(x, t, S.person(p.fromId)), 9);
      if ((p.withIds || []).length) x.line(`配合测试任务一并转给${S.person(p.toId)}`, 3);
      x.tell(
        p.toId,
        `接手任务：${S.taskFull(t.id)}，${e ? S.range(from(c), e) : '日期待前序任务估算后确定'}`,
        link(t),
        !e ? '' : `从 ${S.date(before ? x.today : c.task[t.id].start)}起接手“${S.task(t.id)}”`
      );
      x.tell(p.fromId, `任务已转给${S.person(p.toId)}：${S.taskFull(t.id)}，无需继续处理`, link(t));
      x.tell(
        t.people.filter(i => ![p.toId].includes(i)),
        `任务人员已调整：${S.taskFull(t.id)}，${S.person(p.fromId)} → ${S.person(p.toId)}`,
        link(t)
      );
      x.log('task', t.id, `将“${S.task(t.id)}”由${S.person(p.fromId)}转给${S.person(p.toId)}${saidOn(c, S, t)}`, {
        demandId: t.demandId,
        said
      });
    });
    tellSaid(x, said ? [t.id] : []);
  }
});

// 已经开始的任务加人、减人、逐人定投入，也定一共要几人：先占着组里的人手、以后逐个点名的，在这里落实
export const taskCrew = def('task.crew', {
  in: {
    ...ONE,
    people: list(id('people'), 200),
    count: num(0, 999),
    ratio: fill(num(5, 100)),
    each: SEAT.each,
    ownerId: id('people'),
    left: num(0, 999)
  },
  name: '调整参与人员',
  need: 3,
  groups: ofTask,
  load: true,
  gate: (c, p, S) => {
    const t = T(c, p);
    return activeGate(c, p, S) || (t.phase === '配合测试' ? '配合测试的人员随开发任务一并调整'
      : t.state === '等开始' ? '任务尚未开始，请使用“调整人员”'
      : byCount(c, t) ? `${S.group(t.groupId)}按人数安排，不指定具体人员` : null);
  },
  form: (c, p, S) => {
    const t = T(c, p), gone = c.crew(t).gone, stay = t.people.filter(i => !gone.includes(i)), cand = candidates(c, t, { ratio: t.ratio }),
      first = stay.length ? null : pickOne(cand), people = p.people || (first ? [first.id] : stay);
    return {
      title: `调整参与人员：${S.taskFull(t.id)}`,
      now: [
        `当前：${S.who(t)}，${S.pace(t)}，${c.stalled(t) ? '等待接手' : S.doneBy(t)}`,
        gone.length ? `${S.people(gone)}已不在${S.group(t.groupId)}` : null
      ],
      vals: {
        people,
        count: Math.max(c.size(t), people.length),
        ratio: t.ratio,
        each: eachOf(t),
        ownerId: t.ownerId && (people.includes(t.ownerId) || !people.length) ? t.ownerId : people[0] || t.ownerId,
        reason: '',
        ...(t.state === '进行中' ? { left: c.leftNow(t) } : {})
      },
      opts: { people: cand },
      note: '今日起按新安排推进，此前的投入仍计入原人员'
    };
  },
  check: (c, p, S) => {
    const t = T(c, p), l = p.people || [];
    return {
      errors: [
        l.length || (p.count || 0) > 0 ? null : { field: 'people', text: '请选择人员，或填写需要的人数' },
        l.some(i => !linkedOn(c.s.people[i], t.groupId, c.today)) ? { field: 'people', text: `只能选择${S.group(t.groupId)}的成员` } : null,
        ...crewErr(l, p.count, p.each, ''),
        V.ratio(p.ratio),
        ownerErr(c, t.groupId, l, p.ownerId, 'ownerId'),
        leftErr(t, p.left)
      ],
      warnings: [
        !l.length ? '保存后没有执行人，任务暂停推进，等待接手' : null
      ]
    };
  },
  extra: (c, p, S, r) => ({
    needReason: slipWhy(c, r, (p.left ?? 0) > c.leftNow(T(c, p))),
    ...(r && { rows: [landed(r.c, r.S, p.taskId)], spread: r.S.spread(r.c.s.tasks[p.taskId]) })
  }),
  run: x => {
    const p = x.p, t = x.s.tasks[p.taskId], people = (p.people || []).slice(), was = t.people.slice(), e0 = x.c.task[t.id].end, said = answer(x, t);
    const more = people.filter(i => !was.includes(i)), less = was.filter(i => !people.includes(i));
    cut(x, t);
    if (p.left !== undefined && p.left !== null && t.state === '进行中') t.left = p.left;
    t.people = people;
    t.count = needOf(groupOf(x.c, t), people, p.count);
    t.ratio = p.ratio;
    setRatios(t, ratiosOf(people, p.ratio, p.each));
    t.ownerId = p.ownerId || people[0] || headsOf(x.s, t.groupId)[0] || null;
    reopen(x, t);
    x.focus = B.uniq([...was, ...people]);
    x.link = link(t);
    x.title = `已调整参与人员：${x.S.task(t.id)}`;
    x.after((c, S) => {
      const e = c.task[t.id].end, gap = S.spread(t);
      x.line(`${S.who(t)}，${S.pace(t)}`);
      x.line(c.stalled(t) ? '暂无执行人，等待接手，预计完成日待定' : !e ? S.waitDay(t) : e === e0 ? `预计完成日仍为 ${S.date(e)}` : e0 ? `预计完成日 ${S.date(e0)} → ${S.date(e)}` : `预计 ${S.date(e)}完成`);
      if (gap) x.line(gap, 1);
      if (hist(x, t)) x.line(hist(x, t, S.people(was)), 9);
      x.tell(more, `参与任务：${S.taskFull(t.id)}，${S.doneBy(t)}`, link(t), `从 ${S.date(x.today)}起参与“${S.task(t.id)}”`);
      x.tell(less, `已移出任务：${S.taskFull(t.id)}，无需继续处理`, link(t));
      x.tell(people.filter(i => was.includes(i)), `任务人员已调整：${S.taskFull(t.id)}，${S.who(t)}，${S.pace(t)}`, link(t));
      x.log('task', t.id, `调整“${S.task(t.id)}”的参与人员：${S.who(x.c.s.tasks[t.id])} → ${S.who(t)}，${S.pace(t)}${saidOn(c, S, t)}`, { demandId: t.demandId, said });
    });
    tellSaid(x, said ? [t.id] : []);
  }
});
const bossOf = (c: Calc, t: Task): Id | null => t.ownerId || headsOf(c.s, t.groupId)[0] || null;
// 只换谁更新进度：人、日子、剩余都不动
export const taskOwner = def('task.owner', {
  in: { ...ONE, ownerId: fill(id('people'), '请选择负责人') },
  name: '更换负责人',
  need: 3,
  groups: ofTask,
  gate: activeGate,
  form: (c, p, S) => {
    const t = T(c, p), g = groupOf(c, t), at = bossOf(c, t);
    const ids = t.people.length ? t.people : g ? B.uniq([...headsOf(c.s, g.id), ...c.members(g.id).map(q => q.id)]) : [];
    return {
      title: `更换负责人：${S.taskFull(t.id)}`,
      now: [`当前负责人：${S.person(at)}`],
      vals: { ownerId: p.ownerId || (ids.length === 2 && ids.find(i => i !== at)) || null },
      opts: { people: ids.map(id => ({ id, name: S.person(id), now: id === at })) },
      note: '仅更换负责更新进度的人员，任务人员、日期和剩余工作量不变'
    };
  },
  check: (c, p) => {
    const t = T(c, p);
    return {
      errors: [
        !p.ownerId ? { field: 'ownerId', text: '请选择负责人' }
          : p.ownerId === bossOf(c, t) ? { field: 'ownerId', text: '与当前负责人相同，请重新选择' }
          : ownerErr(c, t.groupId, t.people, p.ownerId, 'ownerId')
      ]
    };
  },
  run: x => {
    const t = x.s.tasks[x.p.taskId], S = x.S, was = bossOf(x.c, t), name = S.task(t.id);
    t.ownerId = x.p.ownerId;
    x.title = `已更换负责人：${name}，${S.person(was)} → ${S.person(t.ownerId)}`;
    x.link = link(t);
    x.line('任务人员、日期和剩余工作量不变', 9);
    x.tell(t.ownerId, `你已成为任务负责人：${S.taskFull(t.id)}`, link(t), `更新“${name}”的进度`);
    x.tell(was, `任务负责人已更换：${S.taskFull(t.id)}，改由${S.person(t.ownerId)}更新进度`, link(t));
    x.log('task', t.id, `更换“${name}”的负责人：${S.person(was)} → ${S.person(t.ownerId)}`, { demandId: t.demandId });
  }
});

/** 拆分预览的一行 */
type SplitRow = Pick<Landed, 'start' | 'end' | 'ok' | 'noDate' | 'tone' | 'text'> & Partial<Pick<Landed, 'dates' | 'lateText'>>;
export const taskSplit = def('task.split', {
  in: {
    ...ONE,
    rows: fill(list(obj({ personId: fill(id('people'), '请选择人员'), pd: fill(num(0, 999)), ratio: fill(num(5, 100)), startOn: day }), 50)),
    /** 打开时先带哪几个人 */
    people: list(id('people'), 50)
  },
  name: '拆分给多人',
  need: 3,
  groups: ofTask,
  load: true,
  gate: (c, p, S) =>
    activeGate(c, p, S) || (
      T(c, p).phase === '配合测试' ? '配合测试任务不支持拆分' : T(c, p).state === '等修复' ? '请在返修完成后再拆分' : byCount(c, T(c, p)) ? '按人数安排的组不指定具体人员，不能拆分' : null
    ),
  form: (c, p, S) => {
    const t = T(c, p),
      left = t.state === '进行中' ? c.leftNow(t) : t.pd,
      want = p.people || t.people,
      n = Math.max(2, want.length),
      each = Math.round((left / n) * 10) / 10,
      cand = candidates(c, t, {}),
      extra = cand.filter(k => !want.includes(k.id));
    const rows = Array.from({ length: n }, (_, i) => ({
      personId: want[i] || extra[i - want.length]?.id || null,
      pd: i === n - 1 ? Math.round((left - each * (n - 1)) * 10) / 10 : each,
      ratio: t.ratio,
      startOn: t.state === '进行中' ? c.today : c.task[t.id].start
    }));
    return {
      title: `拆分给多人：${S.taskFull(t.id)}`,
      now: [
        `当前：${S.who(t)}，${t.state === '进行中' ? '剩余' : '工作量'} ${B.num(left)} 人天，${c.task[t.id].end ? `预计 ${S.date(c.task[t.id].end)}完成` : S.waitDay(t)}`
      ],
      vals: { rows, reason: '' },
      opts: { people: cand, left }
    };
  },
  check: (c, p, S) => {
    const t = T(c, p),
      rows = p.rows || [],
      left = t.state === '进行中' ? c.leftNow(t) : t.pd,
      sum = B.sum(rows, r => r.pd || 0),
      gid = t.groupId;
    return {
      errors: [
        rows.length < 2 ? { field: 'rows', text: '请至少拆分为 2 项' } : null,
        ...rows.flatMap((r, i) => [
          canJoin(c, r.personId, gid)
            ? null
            : { field: `rows.${i}.personId`, text: `请选择${S.group(t.groupId)}的成员` },
          V.pos(r.pd, `rows.${i}.pd`, '请填写工作量'),
          V.ratio(r.ratio, `rows.${i}.ratio`),
          r.startOn ? V.date(r.startOn, `rows.${i}.startOn`, '开始日期无效，请重新选择') : null
        ])
      ],
      warnings: [Math.abs(sum - left) > 0.05 ? `拆分后合计 ${B.num(sum)} 人天，与原${t.state === '进行中' ? '剩余' : ''}工作量 ${B.num(left)} 人天不一致` : null]
    };
  },
  run: x => {
    const t = x.s.tasks[x.p.taskId], s = x.s, on = t.state === '进行中', ids: Id[] = [];
    for (const r of x.p.rows) {
      const id = x.id('K'),
        later = r.startOn && r.startOn > x.today,
        k: Task = s.tasks[id] = {
          ...B.clone(t),
          id,
          people: [r.personId],
          count: 1,
          ownerId: r.personId,
          ratio: r.ratio,
          pd: r.pd,
          left: r.pd,
          startOn: r.startOn || null,
          startedOn: null,
          doneOn: null,
          leftFrom: null,
          after: on ? [] : t.after.slice(),
          state: '等开始',
          plan: null,
          firstPlan: null,
          plans: [],
          segs: [],
          splitFrom: t.id,
          suggest: null,
          on: x.today,
          by: x.by
        };
      delete k.arDone;   // 拆开以后哪份做哪张 AR 说不清，重新勾
      if (on && !later) {
        k.state = '进行中';
        k.startedOn = x.today;
        k.leftFrom = x.today;
        k.segs = [seg(k, x.today)];
      }
      ids.push(id);
    }
    close(x.c, t, x.c.cal.prev(x.today));
    t.state = '已取消';
    t.splitTo = ids;
    t.reason = '已拆分给多人';
    t.doneOn = x.c.cal.prev(x.today);
    for (const k of B.list(s.tasks)) if (k.after.includes(t.id)) k.after = k.after.flatMap(i => (i === t.id ? ids : [i]));
    for (const n of B.list(s.needs))
      if (n.blockTaskIds.includes(t.id)) n.blockTaskIds = n.blockTaskIds.flatMap(i => (i === t.id ? ids : [i]));
    for (const k of B.list(s.tasks))
      if (k.supportFor === t.id) k.supportFor = ids.find(i => s.tasks[i].people.some(q => k.people.includes(q))) || ids[0];
    x.newId = ids[0];
    x.newIds = ids;
    x.focus = B.uniq([...t.people, ...x.p.rows.map(r => r.personId)]);
    x.link = link(s.tasks[ids[0]]);
    x.title = `已拆分为 ${ids.length} 项：${x.S.task(t.id)}`;
    x.after((c, S) => {
      for (const id of ids) {
        const k = s.tasks[id], i = c.task[id];
        if (i.end) {
          k.plan = { start: i.start, end: i.end };
          k.firstPlan = Object.assign({}, k.plan);
        }
        x.line(`${S.owner(k)}：${B.num(k.pd)} 人天，每天投入 ${k.ratio}%，${S.days(k)}`);
        x.tell(k.ownerId, `任务已拆分：${S.taskFull(id)}，你负责 ${B.num(k.pd)} 人天，请单独更新进度`, link(k), `负责“${S.task(id)}”中的 ${B.num(k.pd)} 人天，单独更新进度`);
      }
    });
    if (on) x.line('已完成的工作量保留在原任务中，不重复计算', 9);
    x.log('task', t.id, `将“${x.S.task(t.id)}”拆分为 ${ids.length} 项，分别更新进度`, { demandId: t.demandId });
    return ids;
  },
  extra: (c, p, S, r) => {
    const t = T(c, p),
      rows = p.rows || [],
      on = t.state === '进行中',
      before = Math.round((on ? c.leftNow(t) : t.pd) * 10) / 10,
      after = Math.round(B.sum(rows, k => k.pd || 0) * 10) / 10,
      d = Math.round((after - before) * 10) / 10;
    const each: SplitRow[] = r
      ? r.did.map(id => landed(r.c, r.S, id))
      : rows.map(k => {
        const { personId, pd, ratio } = k;
        if (!personId || !pd || pd < 0 || !ratio || ratio < 0) return { start: null, end: null, ok: false, tone: 'idle', text: '信息未填写完整' };
        if (S.stuck(t)) return { start: null, end: null, ok: true, noDate: true, tone: 'idle', text: S.waitDay(t) };
        const ds = c.run(
          { ...t, people: [personId], count: 1, ratio },
          B.max(on ? c.cal.from(c.today) : c.canStart(t), k.startOn),
          pd * 100
        ),
          start = ds[0] || null,
          end = ds[ds.length - 1] || null;
        return { start, end, ok: true, tone: 'ok', text: S.range(start, end) };
      });
    return {
      split: {
        before, after,
        ok: !d,
        text: S.sp(
          `${on ? '原剩余' : '原工作量'} ${B.num(before)} 人天，拆分后合计 ${B.num(after)} 人天，${!d ? '两者一致' : d > 0 ? `多 ${B.num(d)} 人天` : `少 ${B.num(-d)} 人天`}`
        )
      },
      rows: each
    };
  }
});
export const taskReplan = def('task.replan', {
  in: { ...ONE, end: fill(day, '请选择计划完成日') },
  name: '调整任务计划',
  need: 3,
  groups: ofTask,
  gate: activeGate,
  form: (c, p, S) => {
    const t = T(c, p), i = c.task[t.id], m = c.must(t.id);
    return {
      title: `调整任务计划：${S.taskFull(t.id)}`,
      now: [
        t.plan ? `计划 ${S.date(t.plan.end)}完成，${i.end ? `按当前进度预计 ${S.date(i.end)}完成` : S.waitDay(t)}`
          : i.end ? `按当前进度预计 ${S.date(i.end)}完成`
          : S.waitDay(t),
        m ? `依赖此任务的交付目标，最早截止日为 ${S.date(m)}` : null
      ],
      vals: { end: p.end || (m && i.end && i.end <= m ? m : i.end), reason: '' },
      opts: { must: m, forecast: i.end },
      note: '仅调整计划完成日，不改变人员和进度'
    };
  },
  check: (c, p, S) => {
    const t = T(c, p), i = c.task[t.id];
    return {
      errors: [
        V.date(p.end, 'end', '请选择计划完成日'),
        p.end && p.end < c.today ? { field: 'end', text: '计划完成日不能早于今日' } : null,
        t.plan && p.end === t.plan.end ? { field: 'end', text: '与当前计划相同，请重新选择' } : null
      ],
      warnings: [i.end && p.end && p.end < i.end ? `按当前进度预计 ${S.date(i.end)}完成，仅调整计划日期不会加快进度` : null],
      needReason: '请填写调整原因'
    };
  },
  run: x => {
    const t = x.s.tasks[x.p.taskId], was = t.plan;
    if (was) t.plans.push(Object.assign({ on: x.today, by: x.by, reason: x.reason }, was));
    t.plan = { start: was ? was.start : x.c.task[t.id].start, end: x.p.end };
    if (!t.firstPlan) t.firstPlan = Object.assign({}, t.plan);
    x.link = link(t);
    x.title = `已调整任务计划：${x.S.task(t.id)}，计划 ${x.S.date(x.p.end)}完成`;
    const ds = x.c.linksOfTask(t.id);
    x.tell(
      [t.ownerId, ...ds.map(l => x.c.demandOf(l.targetId).by), ...byRole(x.s, '开发经理')],
      `任务计划已调整：${x.S.taskFull(t.id)}，计划 ${x.S.date(x.p.end)}完成`,
      link(t)
    );
    x.log('task', t.id, `调整“${x.S.task(t.id)}”的计划完成日：${was ? x.S.date(was.end) : '未设置'} → ${x.S.date(x.p.end)}`, { demandId: t.demandId });
  }
});
export const taskCancel = def('task.cancel', {
  in: ONE,
  name: '取消任务',
  need: 3,
  groups: ofTask,
  gate: (c, p) => {
    const t = T(c, p);
    return isOpen(t) ? null : '任务已结束';
  },
  form: (c, p, S) => {
    const t = T(c, p);
    return {
      title: `取消任务：${S.taskFull(t.id)}`,
      now: [
        t.serves.length > 1 ? `该任务由 ${t.serves.length} 个交付目标共用，取消后均受影响：${t.serves.map(i => S.target(i)).join('、')}` : null,
        '已有的工作记录将保留'
      ],
      vals: { reason: '' }
    };
  },
  check: (c, p, S) => ({
    needReason: '请填写取消原因',
    warnings: [
      c.linksOfTask(p.taskId).some(l => l.needId)
        ? `以下交付目标依赖此任务：${B.uniq(c.linksOfTask(p.taskId).filter(l => l.needId).map(l => S.target(l.targetId))).join('、')}`
        : null
    ]
  }),
  run: x => {
    const t = x.s.tasks[x.p.taskId];
    if (t.segs.length) close(x.c, t, x.today);
    t.state = '已取消';
    t.doneOn = x.today;
    t.reason = x.reason;
    follow(x, t, x.today);
    x.focus = t.people;
    x.title = `已取消任务：${x.S.task(t.id)}`;
    x.link = link(t);
    x.tell(
      [...t.people, ...x.c.linksOfTask(t.id).map(l => x.c.demandOf(l.targetId).by)],
      `任务已取消：${x.S.taskFull(t.id)}，原因：${x.reason}`,
      link(t)
    );
    x.log('task', t.id, `取消任务“${x.S.task(t.id)}”`, { demandId: t.demandId });
  }
});

/* ---------- 全量测试人手 ---------- */
// 某一班要人的日子：全量测试只算测试那几天，开发修复到发布前一天
type FullKind = ShiftFull['kind'];
/** 负载条上的一天，和 query.ts 的 barsOn 交出来的一样 */
type DayBar = Pick<DayLoad, 'cap' | 'used' | 'over' | 'leave'> & {
  date: Day;
  work: boolean;
  items: { id: Id; name: string; ratio: number; color: number }[];
};
const fullDays = (c: Calc, id: Id, kind: FullKind = '全量测试') => {
  const x = c.shift[id];
  return c.cal.range(x.testFrom, kind === '开发修复' ? c.cal.prev(x.release) : x.testTo);
};
const ofShift = (id: Id) => (i: BusyItem) => i.shiftId !== id;
/** 有几个人天。kind、people 空着：照全量测试、还没定人算 */
interface Row {
  groupId?: Id | null;
  kind?: FullKind | null;
  pd?: number | null;
  people?: { id?: Id | null; ratio?: number | null }[] | null
}
// 按空闲挑几个人凑够这么多人天；组长放最后
const fillFull = (c: Calc, id: Id, gid: Id | null | undefined, pd: number, kind: FullKind = '全量测试'): { id: Id; ratio: number }[] => {
  const g = B.pick(c.s.groups, gid), ds = fullDays(c, id, kind);
  if (!g || g.mode === '人数' || !ds.length) return [];
  let want = Math.ceil((pd * 100) / ds.length / 5) * 5;
  const out = [];
  for (const p of c.pool(g.id)
    .map(q => ({
      id: q.id,
      lead: isHead(c.s, g.id, q.id),
      // 不超个人上限，也不超分给本组的
      free: Math.floor(
        Math.min(
          ...ds.map(d => {
            const y = c.pday(q.id, d), l = y.items.filter(ofShift(id));
            return Math.min(y.cap - B.sum(l, i => i.ratio), c.share(q.id, g.id, d) - B.sum(l, i => (i.groupId === g.id ? i.ratio : 0)));
          })
        ) / 5
      ) * 5
    }))
    .filter(q => q.free >= 10)
    .sort((a, b) => +a.lead - +b.lead || b.free - a.free)) {
    if (want <= 0) break;
    const ratio = Math.max(10, Math.min(p.free, want));
    out.push({ id: p.id, ratio });
    want -= ratio;
  }
  return out;
};
// 还没安排过的：各测试组按这几天剩下的人手分，合计正好等于要的
const shareFull = (c: Calc, id: Id, gs: Group[]): ShiftFull[] => {
  const x = c.shift[id],
    ds = fullDays(c, id),
    room = gs.map(g => ({
      g,
      n: B.sum(ds, d => {
        const y = c.gday(g.id, d);
        return Math.max(0, y.cap - B.sum(y.items.filter(ofShift(id)), i => i.ratio));
      })
    })),
    all = B.sum(room, r => r.n);
  const rows = room.map(
    (r): ShiftFull => ({ groupId: r.g.id, kind: '全量测试', pd: Math.round(x.testPd * (all ? r.n / all : 1 / gs.length) * 2) / 2, people: [] })
  ),
    big = rows.slice().sort((a, b) => b.pd - a.pd)[0];
  if (big) big.pd = Math.round((big.pd + x.testPd - B.sum(rows, r => r.pd)) * 10) / 10;
  return rows.filter(r => r.pd > 0);
};
// 全量测试还差几人天：没分出去的，加上分了但选的人出不够的。按人数算的组不看到人
export const fullShort = (c: Calc, id: Id, rows: Row[]) => {
  const x = c.shift[id];
  if (!x.testFrom) return 0;
  const ds = fullDays(c, id),
    workers = (l: Row['people']) => B.sum(l || [], q => B.sum(ds, d => (!q.id || c.leave(q.id, d) ? 0 : q.ratio || 0))),
    got = B.sum(rows.filter(r => r.kind !== '开发修复'), r => (byCount(c, r) ? r.pd || 0 : Math.min(r.pd || 0, workers(r.people) / 100)));
  return Math.max(0, Math.round((x.testPd - got) * 10) / 10);
};
// 没补齐的归谁：开始测前 10 个工作日起，出在测试组长、测试经理的工作台上。首页待办和这里用同一条规则
export const fullOwners = (c: Calc, id: Id) => {
  const x = c.shift[id], all = B.uniq([...byRole(c.s, '测试组长'), ...byRole(c.s, '测试经理')]), from = c.cal.add(x.testFrom || x.release, -10);
  return { all, from, ids: from <= c.cal.from(c.today) ? all : [] };
};
const oweText = (c: Calc, S: Say, id: Id, short: number) => {
  if (!(short > 0.05)) return '';
  const o = fullOwners(c, id), who = S.people(o.all) || '测试组长';
  return S.sp(o.ids.length ? `${S.fullLack(short)}，由${who}补充，补齐前持续在工作台提醒` : `${S.fullLack(short)}，由${who}补充，${S.date(o.from)}起在工作台提醒`);
};
const fullState = (c: Calc, S: Say, id: Id, rows: Row[]) => {
  const need = c.shift[id].testPd,
    num = (v: number | null | undefined) => Math.max(0, v || 0),
    arranged = Math.round(B.sum(rows.filter(r => r.kind !== '开发修复'), r => num(r.pd)) * 10) / 10,
    gap = Math.round((need - arranged) * 10) / 10;
  const short = fullShort(c, id, rows);
  return {
    need, arranged, gap, short,
    owe: oweText(c, S, id, short),
    text: gap < 0 ? S.sp(`共需 ${B.num(need)} 人天，各组合计 ${B.num(arranged)} 人天，超出需求 ${B.num(-gap)} 人天`) : S.fullSay({ need, short, gap }),
    rows: rows.map(r => {
      const kind = r.kind || '全量测试',
        ds = fullDays(c, id, kind),
        head = byCount(c, r),
        pd = num(r.pd),
        got = head ? pd : Math.round(B.sum(r.people || [], q => B.sum(ds, d => (!q.id || c.leave(q.id, d) ? 0 : num(q.ratio)))) / 10) / 10,
        short = Math.max(0, Math.round((pd - got) * 10) / 10);
      return {
        groupId: r.groupId,
        kind, pd, got,
        gap: short,
        // 按空闲选人是 5% 一档、最少 10%，凑出来的零头不算多
        extra: head || got - pd <= ds.length * .1 + .05 ? 0 : Math.round((got - pd) * 10) / 10,
        fill: fillFull(c, id, r.groupId, pd, kind),
        text: S.sp(head ? '按人数安排，不指定具体人员' : !(r.people || []).length ? '待分配人员' : `已安排 ${B.num(got)} 人天，${S.fullLack(short) || '已满足'}`)
      };
    })
  };
};
// 测试天数、测试人天和人手一起改：3 级能改。天数会动封版日，下面都按改过的日子算
const FULL = [
  { f: 'testDays', name: '全量测试天数', unit: '天', max: 20, whole: true },
  { f: 'testPd', name: '全量测试工作量', unit: '人天', max: 999, whole: false }
] as const;
const FULL_SET = {
  shiftId: must(id('shifts')),
  testDays: num(0, 20),
  testPd: num(0, 999),
  rows: list(
    obj({
      groupId: fill(id('groups'), '请选择组'),
      kind: word('全量测试', '开发修复'),
      pd: fill(num(0, 999), '请填写工作量'),
      people: list(obj({ id: fill(id('people'), '请选择人员'), ratio: fill(num(0, 100)) }), 200)
    }),
    200
  )
};
type FullSet = Args<typeof FULL_SET>;
/** 填了、也合用的那个数；没填、不合用的是 null */
const goodFull = (p: FullSet, k: typeof FULL[number]): number | null => {
  const v = p[k.f] ?? null;
  return B.isNum(v, 0, k.max) && (!k.whole || Number.isInteger(v)) ? v : null;
};
const overFull = (c: Calc, k: Shift, p: FullSet): Shift['over'] => {
  const r = c.s.trains[k.trainId].rule, o = { ...k.over };
  for (const q of FULL) {
    const v = goodFull(p, q);
    if (v === null) continue;
    if (v === r[q.f]) delete o[q.f];
    else o[q.f] = v;
  }
  return o;
};
const onFull = (c: Calc, p: FullSet): Calc => {
  const k = c.s.shifts[p.shiftId], x = c.shift[k.id];
  return FULL.every(q => (goodFull(p, q) ?? x[q.f]) === x[q.f])
    ? c
    : calcFresh({ ...c.s, shifts: { ...c.s.shifts, [k.id]: { ...k, over: overFull(c, k, p) } } });
};
const rowsOf = (c: Calc, p: FullSet) => (p.rows || c.s.shifts[p.shiftId].full).map(r => ({ ...r, people: r.people || [] }));
const kindOf = (c: Calc, gid: Id | null | undefined) => B.pick(c.s.groups, gid)?.kind;
const plannedOn = (c: Calc, id: Id) => B.list(c.s.targets).filter(t => t.plan === id && c.live(t));
export const fullSet = def('full.set', {
  in: FULL_SET,
  name: '安排全量测试',
  need: 3,
  // 不到 3 级的组长只安排自己组的那几行，总量和别的组的不能动
  groups: (c, _p, me) => (levelOf(me) >= 3 ? [] : [ledBy(c.s, me?.id).filter(g => g.kind !== 'SE').map(g => g.id)]),
  deny: (c, p, me) => {
    if (levelOf(me) >= 3) return null;
    const x = c.shift[p.shiftId], others = (l: readonly Row[]) => l.filter(r => !isHead(c.s, r.groupId, me?.id));
    return FULL.some(q => (p[q.f] ?? x[q.f]) !== x[q.f]) || (p.rows && !alike(others(p.rows), others(c.s.shifts[p.shiftId].full)))
      ? '全量测试的总量和其他组的安排由测试组长、测试经理或火车管理人调整' : null;
  },
  load: true,
  gate: (c, p) => (c.s.shifts[p.shiftId].released ? '该班次已发布' : c.s.shifts[p.shiftId].off ? '该班次不发车，请先恢复发车' : null),
  form: (c, p, S) => {
    const k = c.s.shifts[p.shiftId];
    c = onFull(c, p);
    const x = c.shift[k.id],
      days = c.cal.range(x.testFrom, x.testTo),
      gs = B.list(c.s.groups).filter(g => g.kind === '测试'),
      rows = k.full.length ? B.clone(k.full) : x.testFrom ? shareFull(c, k.id, gs) : [],
      freeOf = (q: Person, ds: Day[]): { id: Id; name: string; free: number; bars: DayBar[]; text: string } => {
        if (!ds.length) return { id: q.id, name: q.name, free: 0, bars: [], text: '' };
        const free = Math.min(
          ...ds.map(d => {
            const y = c.pday(q.id, d);
            return y.cap - B.sum(y.items.filter(i => i.shiftId !== k.id), i => i.ratio);
          })
        );
        return {
          id: q.id,
          name: q.name,
          free: Math.max(0, free),
          bars: barsOn(c, q.id, ds, k.id),
          text: free > 0 ? `每天可投入 ${free}%` : free === 0 ? '已排满' : `已超出上限 ${-free} 个百分点`
        };
      };
    return {
      title: `安排全量测试：${S.shift(k.id)}`,
      now: [
        x.testFrom
          ? S.sp(`${S.range(x.testFrom, x.testTo)}（${x.testDays} 天）${x.testPd > 0 ? `共需 ${B.num(x.testPd)} 人天` : '，总工作量待填写'}`)
          : '该班次没有全量测试阶段。填写天数后即可安排'
      ],
      vals: { testDays: x.testDays, testPd: x.testPd, rows, reason: '' },
      opts: {
        // 安排以后改了类别的组也列出来，才能移除
        groups: B.list(c.s.groups).filter(g => g.kind !== 'SE' || rows.some(r => r.groupId === g.id))
          .map(g => ({ id: g.id, name: g.name, mode: g.mode, kind: g.kind })),
        people: Object.fromEntries(
          B.list(c.s.groups).filter(g => g.mode === '名单' && g.kind !== 'SE').map(
            g => [g.id, c.pool(g.id).filter(q => !days.length || days.some(d => linkedOn(q, g.id, d))).map(q => freeOf(q, days)).sort((a, b) => b.free - a.free)]
          )
        ),
        days: days.length,
        others: Object.fromEntries(
          B.list(c.s.groups).filter(g => g.mode === '名单' && g.kind !== 'SE').map(g => [
            g.id,
            B.list(c.s.groups)
              .filter(q => q.id !== g.id && q.kind === g.kind && q.mode === '名单')
              .flatMap(q => c.members(q.id).map(m => Object.assign(freeOf(m, days), { group: q.name })))
              .sort((a, b) => b.free - a.free)
          ])
        ),
        fill: Object.fromEntries(rows.filter(r => r.kind !== '开发修复').map(r => [r.groupId, fillFull(c, k.id, r.groupId, r.pd)]))
      },
      note: '各班次的全量测试单独安排。人力未补齐时也可先保存'
    };
  },
  // 各组的工作量是照总工作量和天数分的：人手和已经安排的一样，就是没改
  from: (c, p) => {
    const k = c.s.shifts[p.shiftId], rows = !!p.rows && !alike(p.rows, k.full),
      cells = FULL.map(q => q.f).filter(f => k.over[f] === undefined && (rows || (p[f] ?? null) !== null));
    return cells.length ? [{ key: `trains/${k.trainId}`, field: 'rule', cells }] : [];
  },
  extra: (c, p, S) => {
    const y = onFull(c, p);
    return { full: fullState(y, y === c ? S : sayer(y), p.shiftId, rowsOf(c, p)) };
  },
  check: (c0, p, S0) => {
    const c = onFull(c0, p),
      S = c === c0 ? S0 : sayer(c),
      rows = rowsOf(c0, p),
      a = c0.shift[p.shiftId],
      b = c.shift[p.shiftId],
      F = fullState(c, S, p.shiftId, rows),
      moved = a.seal !== b.seal,
      ts = moved ? plannedOn(c0, p.shiftId) : [],
      was = c0.s.shifts[p.shiftId].full.flatMap(r => r.people.map(q => q.id)),
      text = (l: Target[]) => S.join(l.map(t => S0.target(t.id)), 3);
    const risk = ts.filter(t => c0.okIn(t, p.shiftId, true) && !c.okIn(t, p.shiftId, true));
    return {
      // 总工作量改小，缺口就没了：是真的不用测这么多，还是补不上人，要写清楚
      needReason: ts.length ? '该班次已有排期，请填写调整日期的原因'
        : b.testPd < a.testPd ? S.sp(`全量测试总工作量 ${B.num(a.testPd)} → ${B.num(b.testPd)} 人天，请填写下调的原因`)
        : '',
      errors: [
        ...FULL.map(q => (
          (p[q.f] ?? null) !== null && goodFull(p, q) === null
            ? { field: q.f, text: `${q.name}须为 0～${q.max} ${q.unit}${q.whole ? '的整数' : ''}` }
            : null
        )),
        moved && a.seal < c.today ? { field: 'testDays', text: `${S0.date(a.seal)}已封版，不能再调整全量测试天数` }
          : moved && b.seal < c.today ? { field: 'testDays', text: `按此天数，封版日为 ${S0.date(b.seal)}，早于今日。请减少天数，或由管理人推迟发布日` }
          : b.testFrom && b.seal >= b.testFrom ? { field: 'testDays', text: `全量测试须在封版后开始，当前封版日为 ${S0.date(b.seal)}，请减少天数` }
          : null,
        !b.testFrom && rows.some(r => r.pd && r.pd > 0) ? { field: 'testDays', text: '该班次没有全量测试阶段，请先填写全量测试天数' } : null,
        ...rows.flatMap((r, i) => [
          r.groupId ? null : { field: `rows.${i}.groupId`, text: '请选择组' },
          r.groupId && kindOf(c, r.groupId) !== (r.kind === '开发修复' ? '开发' : '测试')
            ? { field: `rows.${i}.pd`, text: `${S.group(r.groupId)}不是${r.kind === '开发修复' ? '开发' : '测试'}组，请移除` }
            : null,
          B.isNum(r.pd, 0, 999) ? null : { field: `rows.${i}.pd`, text: '请填写工作量' },
          r.people.some(q => !B.isNum(q.ratio, 0, 100)) ? { field: `rows.${i}.people`, text: '每天投入须在 0%～100% 之间' } : null,
          new Set(r.people.map(q => q.id)).size < r.people.length ? { field: `rows.${i}.people`, text: '同一人员只能选择一次' } : null,
          r.people.some(q => q.id && !c.s.people[q.id].active && !was.includes(q.id))
            ? { field: `rows.${i}.people`, text: '已停用的人员不能安排，请重新选择' }
            : null,
          r.people.some(q => !q.id || !groupsFrom(c.s.people[q.id], c.today).some(g => kindOf(c, g) === kindOf(c, r.groupId)))
            ? { field: `rows.${i}.people`, text: `只能选择${kindOf(c, r.groupId) || '本'}组的成员` }
            : null
        ])
      ],
      warnings: [
        moved ? `封版日 ${S0.date(a.seal)} → ${S0.date(b.seal)}${ts.length ? `，影响已安排的 ${ts.length} 个交付目标：${text(ts)}` : ''}，保存后通知火车管理人` : null,
        risk.length ? `调整后预计延期：${text(risk)}` : null,
        F.gap && b.testFrom ? F.text : null,
        ...F.rows.map((r, i) => (r.gap && rows[i].people.length ? `${S.group(r.groupId)}：${r.text}` : null)),
        ...F.rows.map(r => (
          r.extra ? `${S.group(r.groupId)}：人员投入合计 ${B.num(r.got)} 人天，比本组的 ${B.num(r.pd)} 人天多 ${B.num(r.extra)} 人天，可降低投入比例或增加本组工作量` : null
        ))
      ]
    };
  },
  run: x => {
    const k = x.s.shifts[x.p.shiftId],
      was = k.full.flatMap(r => r.people.map(q => q.id)),
      c1 = onFull(x.c, x.p),
      S1 = sayer(c1),
      a = x.c.shift[k.id],
      b = c1.shift[k.id],
      ch = FULL.filter(q => a[q.f] !== b[q.f]).map(q => `${q.name} ${B.num(a[q.f])} → ${B.num(b[q.f])} ${q.unit}`);
    k.over = overFull(x.c, k, x.p);
    k.full = (x.p.rows || k.full).filter(r => r.pd > 0).map(
      r => ({ groupId: r.groupId, kind: r.kind || '全量测试', pd: r.pd, people: r.people || [] })
    );
    if (x.by) k.fullBy = x.by;
    const now = B.uniq(k.full.flatMap(r => r.people.map(q => q.id)));
    x.focus = now;
    x.link = { kind: 'shift', id: k.id };
    const lack = fullShort(c1, k.id, k.full), owe = b.testFrom ? oweText(c1, S1, k.id, lack) : '';
    if (owe) {
      x.tone = 'warn';
      x.also.push({ personId: fullOwners(x.c, k.id).all[0] || null, name: '', text: owe, say: owe });
    }
    x.title = lack > 0.05 ? `已保存全量测试安排：${x.S.shift(k.id)}，${x.S.fullLack(lack)}` : `已安排全量测试：${x.S.shift(k.id)}`;
    for (const r of k.full)
      x.line(
        `${x.S.group(r.groupId)}：${r.kind} ${B.num(r.pd)} 人天${r.people.length ? `，${x.S.people(r.people.map(q => q.id))}` : x.s.groups[r.groupId].mode === '人数' ? '' : '，待分配人员'}`
      );
    x.log('shift', k.id, `安排 ${k.no} 的全量测试${ch.length ? `：${ch.join('，')}` : ''}`);
    if (b.testFrom)
      x.tell(
        now.filter(i => !was.includes(i)),
        `全量测试任务：${x.S.shift(k.id)}，${x.S.range(b.testFrom, b.testTo)}`,
        { kind: 'shift', id: k.id },
        `参加${x.S.shift(k.id)}的全量测试`
      );
    if (!ch.length) return;
    const at: Link = { kind: 'shift', id: k.id },
      ts = a.seal !== b.seal ? plannedOn(x.c, k.id) : [],
      seal = a.seal !== b.seal ? `封版日 ${x.S.date(a.seal)} → ${x.S.date(b.seal)}` : '';
    x.line([...ch, seal, b.testPd < a.testPd && x.reason ? `下调原因：${x.reason}` : ''].filter(Boolean).join('，'));
    if (ts.length) x.line(`影响已安排的 ${ts.length} 个交付目标：${x.S.join(ts.map(t => x.S.target(t.id)), 3)}`);
    x.tell(mgrs(x.s, [k.trainId]), `全量测试安排已调整：${x.S.shift(k.id)}，${[...ch, seal].filter(Boolean).join('，')}`, at);
    tellDates(x, [k.id]);
  }
});

/* ---------- 接入 ---------- */
export const sourceToggle = def('source.toggle', {
  in: { on: fill(flag) },
  name: c => (c.s.sourceOn ? '断开 DevOps' : '接入 DevOps'),
  need: 5,
  // 没有加载好的来源，打开了也查不到东西。断开随时可以
  gate: c => (c.s.sourceOn || linked().ready ? null : '服务端没有可用的 DevOps 来源。请先在配置文件的 plugin 中填写来源插件，重启服务并用 selfcheck 确认'),
  form: c => ({ vals: { on: !c.s.sourceOn }, now: [c.s.sourceOn ? '断开后保留已引入的数据，看板可继续使用' : '接入后可按 RR 或部件版本引入、刷新数据'] }),
  run: x => {
    x.s.sourceOn = !!x.p.on;
    x.title = x.s.sourceOn ? '已接入 DevOps' : '已断开 DevOps，看板可继续使用';
    x.log('source', 'source', x.s.sourceOn ? '接入 DevOps' : '断开 DevOps');
  }
});

export { KIND as groupKind, maybeOf };
