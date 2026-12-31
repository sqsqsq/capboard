// 工作台：今天要办、要留意、手上的工作、常用入口。全从当前数据和本人权限推出来，办完自己消失。
import * as B from './base.ts';
import { isOpen, type Calc } from './calc.ts';
import { linked, who } from './source.ts';
import { assigners, btn, headsTold, levelOf, mgrs, runs, seAll } from './act.ts';
import { diffWho } from './act-import.ts';
import { flying, noMaps, noMapsText } from './act-version.ts';
import { fullOwners } from './act-team.ts';
import { askOf, askedFor, brought, coord, early, unanswered, unsure, wantsOf } from './act-work.ts';
import { toChoose } from './act-exec.ts';
import { canTake, mix } from './act-had.ts';
import { handlers, settledIn, ungrouped } from './act-join.ts';
import { lackText } from './act-base.ts';
import { groupsOn, isHead, lacks, ledBy, linkedOn } from './crew.ts';
import { handLive } from './act-hand.ts';
import { handsOf } from './hand.ts';
import { ANEW } from './link.ts';
import { loose, partsOf } from './part.ts';
import { loanSum, loanText, oldLoan, tightText } from './act-lend.ts';
import { fullSoon, look, nearSeal, q as cbQ, sealTodo, setup, targetsOn, withTask } from './query.ts';
import { boss, isBoss } from './home-boss.ts';
import type { Btn } from './act.ts';
import type { Tone } from './say.ts';
import type { Day, Demand, Id, Link, Role, Target, Task } from './types.ts';
import type { Coord } from './act-work.ts';

/** 工作台里的一件事 */
export interface Item {
  id: string;
  /** 哪一类：同类的折起来、排先后都看它 */
  code: string;
  rank: number;
  title: string;
  why: string;
  tone: Tone;
  /** 主要动作；自己办不了的没有 */
  act: Btn | null;
  acts: Btn[];
  to: Link | null;
  /** 同类的还有几件折起来了 */
  more: number;
  /** 折起来的点了去哪 */
  page: Link | null;
  /** 离得最近的封版日，没有是 9 */
  seal: Day;
  /** 晚了的、今天到期的 */
  now: boolean;
  /** 今天新发来的 */
  isNew?: boolean;
}
/** 页面上摆的一件 */
export type Shown = Omit<Item, 'rank' | 'page' | 'seal' | 'now'> & { moreTo: Link | null; moreText: string };
export interface Home {
  name: string;
  roles: Role[];
  /** 要办的几件里最早的截止日 */
  due: Day | null;
  count: number;
  counts: { todo: number; watch: number; doing: number };
  line: string;
  todo: Shown[];
  watch: Shown[];
  doing: Shown[];
  links: { label: string; note: string; to: Link }[];
  /** 自己手上的任务要多说的一句：谁在等这份设计、可以提前开始。“我的任务”那一块接在后面 */
  notes: Record<Id, string>;
  /** 什么事都没有的时候说的话 */
  empty: { text: string; to: Link | null } | null;
}
/** 点了办什么：操作、填好的内容、按钮上的字 */
type Do = [type: string, payload: object, label?: string];
type Put = [
  rank: number,
  code: string,
  key: string,
  title: string,
  why: string,
  tone: Tone,
  act: Do | null,
  to: Link | null,
  page?: Link | null
];

const LINKS: Partial<Record<Role, [label: string, note: string, to: Link][]>> = {
  产品: [
    ['我的需求', '查看未排期和延期的需求', { page: 'demand', params: { mine: '1' } }],
    ['交付矩阵', '查看各项内容的目标火车和班次', { page: 'demand', params: { view: 'matrix' } }]
  ],
  SE: [['需求', '分工、关联 SR 和 AR', { page: 'demand', params: {} }], ['按部件版本引入', '按班次查询 DevOps 中的 SR、AR', { page: 'import', params: {} }]],
  开发: [['我的任务', '开始任务、更新剩余工作量、提测', { page: 'mine', params: {} }]],
  测试: [['我的任务', '测试、复测、填写测试结论', { page: 'mine', params: {} }]],
  开发组长: [['我的组', '查看成员负载、分配任务', { page: 'team', params: {} }]],
  'SE 组长': [['我的组', '分配设计任务', { page: 'team', params: {} }]],
  测试组长: [['我的组', '分配测试任务', { page: 'team', params: {} }], ['测试安排', '查看各班次待测任务、安排全量测试', { page: 'team', params: { view: 'tests' } }]],
  开发经理: [
    ['排期', '调整优先顺序、确定目标班次', { page: 'plan', params: {} }],
    ['版本', '查看各列火车的进展', { page: 'version', params: {} }],
    ['分析', '查看计划兑现情况', { page: 'analysis', params: {} }]
  ],
  测试经理: [['测试安排', '查看各班次待测、退回和全量测试', { page: 'team', params: { view: 'tests' } }], ['版本', '查看各班次封版和发布', { page: 'version', params: {} }]],
  管理员: [
    ['人员名单', '添加人员、分组、审批申请', { page: 'settings', params: { tab: 'people' } }],
    ['DevOps 接入', '查看刷新记录和数据完整性', { page: 'settings', params: { tab: 'source' } }]
  ],
};

/** 这一班有目标：计划在这一班的，或者已经上了这一班的 */
export const laden = (c: Calc, shiftId: Id): boolean => targetsOn(c, shiftId).some(t => !t.withdrawn);
// 标题里的数就是下面摆的行数（加上折起来的）。有进行中任务的人，不说“暂无待处理事项”
export const workLine = (m: { doing: readonly unknown[]; joined: readonly unknown[]; waiting: readonly unknown[] }, todo: number) => {
  const n = m.doing.length, j = m.joined.length;
  return todo ? `待处理 ${todo} 项${n ? ` · 进行中 ${n} 项` : ''}`
    : n ? `进行中 ${n} 项`
    : j ? `参与中 ${j} 项`
    : m.waiting.length ? `待开始 ${m.waiting.length} 项`
    : '暂无待处理事项';
};
/** raw：all 首页要的全部，一件不折；true 只要动作；rest 去掉管火车的那几件 */
export function home(pid: Id | null | undefined, raw: 'all'): { todo: Item[]; watch: Item[] };
export function home(pid: Id | null | undefined, raw: true): Item[];
export function home(pid?: Id | null, raw?: false | 'rest'): Home;
export function home(pid?: Id | null, raw?: boolean | 'rest' | 'all'): Home | Item[] | { todo: Item[]; watch: Item[] } {
  const x = look(pid),
    { s, c, S, me } = x,
    today = c.cal.from(c.today),
    has = (r: Role) => me.roles.includes(r),
    todo: Item[] = [],
    watch: Item[] = [],
    doing: Item[] = [],
    seen = new Map<string, Item[]>();
  // key 相同的只留一条（兼任去重）；写操作只有本人现在能办的才放进“今天要做”
  const put = (list: Item[], ...[rank, code, key, title, why, tone, act, to, page]: Put) => {
    const old = seen.get(key);
    if (old && (old === todo || list !== todo)) return;
    let a = null;
    if (act) {
      a = btn(c, me, act[0], act[1], act[2] ? { label: act[2] } : {});
      if (!a.ok) {
        if (list === todo) return;
        a = null;
      }
    }
    // 要办的盖过要关注的
    if (old) old.splice(old.findIndex(i => i.id === key), 1);
    seen.set(key, list);
    if (a) a.primary = true;
    const it: Item = {
      id: key,
      code, rank,
      title: S.sp(title),
      why: S.sp(why || ''),
      tone,
      act: a,
      acts: a ? [a] : [],
      to: to || null,
      more: 0,
      page: page || null,
      seal: sealOf(to),
      now: NOW.includes(code) || (['seal', 'rr'].includes(code) && sealOf(to) <= c.today)
    };
    list.push(it);
    return it;
  };
  // 离得最近的封版日：排先后用
  const sealOf = (to: Link | null): Day => {
    if (!to || !('kind' in to)) return '9';
    const o = to,
      ts = o.kind === 'target' ? [o.id]
        : o.kind === 'task' ? s.tasks[o.id].serves
        : o.kind === 'demand' ? c.targetsOfDemand(o.id).map(t => t.id)
        : o.kind === 'person' ? tasks.filter(t => t.people.includes(o.id)).flatMap(t => t.serves)
        : [];
    return (
      o.kind === 'shift'
        ? c.shift[o.id].seal
        : B.min(ts.map(i => s.targets[i]).filter(t => c.live(t) && t.plan).map(t => c.shift[t.plan!].seal))
    )
      || '9';
  };
  // 晚了的、今天到期的
  const NOW = ['overdue', 'od', 'due', 'release', 'board', 'miss'], TONES = ['bad', 'warn', 'ok', 'idle', 'done'];
  const D = (...a: Put) => put(todo, ...a),
    W = (...a: Put) => put(watch, ...a),
    G = (...a: Put) => put(doing, ...a),
    tk = (id: Id): Link => ({ kind: 'task', id }),
    tg = (id: Id): Link => ({ kind: 'target', id }),
    dl = (id: Id): Link => ({ kind: 'demand', id }),
    sh = (id: Id): Link => ({ kind: 'shift', id });
  const cans = (i: Target) => c.live(i),
    targets = B.list(s.targets).filter(cans),
    tasks = B.list(s.tasks).filter(isOpen),
    mine = { page: 'mine', params: ANEW },
    my = (id: Id | null) => runs(s, me, id),
    runsOne = B.list(s.trains).some(t => t.status !== '归档' && my(t.id)),
    hand = (t: Task) => S.hand(t),
    soon = c.cal.add(today, 10),
    fit = (id: Id) => S.fit(id);

  // 最迟哪天：这几个目标计划、期望的班次里最早封版的那一班。没有、已经封版的不写
  const lastBy = (ts: readonly Target[]): string => {
    const k = ts.map(t => c.wantShift(t.id)).flatMap(w => (w.shiftId && w.basis !== '版本' && c.shift[w.shiftId].seal >= c.today ? [w.shiftId] : []))
      .sort(B.by(i => c.shift[i].seal))[0];
    return k ? `，最迟 ${S.date(c.shift[k].seal)}（${S.no(k)} 封版）` : '';
  },
    names = (ids: readonly Id[]) => S.join(ids.map(S.person), 2),
    // 这个目标现在等谁办哪一步
    waitWho = (t: Target): string => {
      const l = c.work(t.id).filter(isOpen), ask = l.filter(k => hand(k).code === '等接单'), who = (ids: readonly Id[], what: string, none: string) => `待${names(ids) || none}${what}`;
      const d = c.demandOf(t.id);
      return d.back ? `待${S.asker(d)}补充` : !c.split(t.id) || l.some(k => ['等分工', '退回'].includes(hand(k).code)) ? who(S.seOf(d.id), '分工', 'SE ')
        : ask.length ? `待${S.join(B.uniq(ask.map(S.whose)), 2)}接单`
        : l.some(unsure) ? `待${S.join(B.uniq(l.filter(unsure).map(S.whose)), 2)}核实投入`
        : who(mgrs(s, [t.trainId]), t.plan ? '协调' : '排期', '开发经理');
    };
  // 一个人哪几天排多了、差在哪几班的全量测试：共几个工作日，去哪一班调（投入最多的那一班）
  const clashOf = (o: ReturnType<Calc['overs']>[number]) => {
    const text = S.clash(o.last.items), most = o.last.items.filter(i => i.shiftId).sort((a, b) => b.ratio - a.ratio)[0];
    return text ? { text: `${o.n > 1 ? `共 ${o.n} 个工作日，` : ''}${text}`, act: ['full.set', { shiftId: most.shiftId }, '调整安排'] as Do } : null;
  };
  // “……已排 120%，超出上限 20 个百分点”：标题只留前半句，超出多少放到说明里
  const over2 = (text: string, why: string): [string, string] => {
    const i = text.indexOf('，超出');
    return i < 0 ? [text, why] : [text.slice(0, i), `${text.slice(i + 1)}，${why}`];
  };

  /* 自己的任务：不管什么角色，负责的就要办 */
  // 做的人手上就两件事：做完了、还差多少。都摆出来，先摆哪个由 task 定；测试的“做完了”是通过、退回两个
  const m = cbQ.mine(me.id),
    two = (it: Item | undefined, t: (typeof m.now)[number]) => {
      if (it) it.acts = t.acts.filter(a => a.ok).slice(0, t.phase === '测试' && t.acts[0].type === 'task.left' ? 3 : 2);
    };
  // 设计要写谁在等；前面都做完、没到计划日的，写明可以提前开始
  const notes: Home['notes'] = {},
    waiting = (id: Id) => tasks.filter(k => k.after.includes(id)),
    after = (l: Task[]) => `后续任务：${S.join(l.map(k => S.task(k.id)), 2)}`,
    noted = (id: Id, text: string) => [text, notes[id]].filter(Boolean).join('。');
  for (const t of [...m.now, ...m.doing, ...m.waiting]) {
    const l = t.phase === '设计' ? waiting(t.id) : [];
    if (l.length) notes[t.id] = S.sp(after(l));
    else if (m.waiting.includes(t) && t.start && !t.waits.length && t.acts.some(a => a.ok && a.type === 'task.start'))
      notes[t.id] = S.sp(`计划 ${S.date(t.start)}开始，可提前开始`);
  }
  const dueOf = (t: (typeof m.now)[number], need: string) => `${need && `。用于 ${need}`}${t.must ? `${need ? '，' : '。'}${S.dueName(s.tasks[t.id])} ${S.date(t.must)}` : ''}`;
  for (const t of m.now) {
    const first = t.acts.find(a => a.ok),
      need = t.serves.filter(k => k.shiftId).map(k => k.shift.replace(/计划 (.+?)，预计 (.+)$/, '$1')).join('、');
    if (t.state === '等确认返修')
      D(10, 'fix', `task:${t.id}`, `${t.fullName}：待确认`, `退回原因：${t.lastReason.replace(/。$/, '')}${dueOf(t, need)}`, 'warn', ['fix.confirm', { taskId: t.id }], tk(t.id), mine);
    else if (t.retest && t.state === '等开始')
      D(
        11, 'retest',
        `task:${t.id}`,
        `${t.fullName}：待复测`,
        `上次退回原因：${t.lastReason.replace(/。$/, '')}${dueOf(t, need)}`,
        'warn',
        ['task.start', { taskId: t.id }],
        tk(t.id),
        mine
      );
    else if (t.overdue)
      two(
        D(
          12, 'overdue',
          `task:${t.id}`,
          `${t.fullName}：已到期`,
          noted(t.id, S.endNow(s.tasks[t.id])),
          'bad',
          first ? [first.type, first.payload] : ['task.left', { taskId: t.id }],
          tk(t.id),
          mine
        ),
        t
      );
    else if (t.state === '进行中') {
      const it = D(
        14, 'due',
        `task:${t.id}`,
        `${t.fullName}：${today === c.today ? '今日' : S.date(today)}应${S.endWord(s.tasks[t.id]).replace('标记', '')}`,
        noted(t.id, need ? `用于 ${need}` : ''),
        'warn',
        first ? [first.type, first.payload] : null,
        tk(t.id),
        mine
      );
      two(it, t);
    } else
      D(
        13, 'start',
        `task:${t.id}`,
        `${t.fullName}：可开始`,
        noted(t.id, `${need ? `用于 ${need}，` : ''}${t.dueText}`),
        'ok',
        ['task.start', { taskId: t.id }],
        tk(t.id),
        mine
      );
  }
  for (const t of m.doing)
    two(
      G(
        40, 'doing',
        `task:${t.id}`,
        `${t.fullName}：进行中`,
        noted(t.id, `${t.leftText}，${S.endText(s.tasks[t.id])}`),
        t.late ? 'warn' : 'ok',
        ['task.left', { taskId: t.id }],
        tk(t.id),
        mine
      ),
      t
    );
  const own = groupsOn(me, c.today), chiefs = B.uniq(own.flatMap(g => headsTold(s, g))).filter(i => i !== me.id);
  for (const o of m.overs.slice(0, 1))
    W(20, 'busy', `person:${me.id}`, ...over2(o.text.replace(S.person(me.id), '本人'), own.some(g => isHead(s, g, me.id)) ? '请换人或调整投入比例' : `可联系${S.join(chiefs.map(S.person), 2) || '组长'}换人或调整投入比例`), 'bad', null, {
      kind: 'person',
      id: me.id
    });
  for (const t of m.waiting)
    G(
      45, 'wait',
      `task:${t.id}`,
      `${t.fullName}：${t.state === '等修复' ? '待返修' : '未开始'}`,
      t.waits.length ? t.waits[0].text : notes[t.id] || t.datesText,
      'idle',
      notes[t.id] && !t.waits.length ? ['task.start', { taskId: t.id }] : null,
      tk(t.id),
      mine
    );
  for (const t of m.joined)
    G(46, 'joined', `task:${t.id}`, `${t.fullName}：参与中`, `进度由${t.owner}更新，${t.datesText}`, 'idle', null, tk(t.id), mine);
  // 排进全量测试的：没有任务也是手上的活。十个工作日以内开始的才写
  const crew = B.list(s.shifts)
    .filter(k => !k.released && !k.off && s.trains[k.trainId].status !== '归档' && c.shift[k.id].testFrom && c.shift[k.id].testFrom! <= soon && c.shift[k.id].testTo! >= c.today)
    .flatMap(k => k.full.filter(r => r.kind === '全量测试').flatMap(r => r.people.filter(p => p.id === me.id).map(p => ({ k, r, ratio: p.ratio, on: c.shift[k.id].testFrom! <= c.today }))));
  for (const { k, r, ratio, on } of crew)
    G(
      47, 'crew',
      `crew:${k.id}`,
      `${S.shift(k.id)}全量测试：${on ? '进行中' : '即将开始'}`,
      `${S.range(c.shift[k.id].testFrom, c.shift[k.id].testTo)}，每天 ${ratio}%，由${k.fullBy ? S.person(k.fullBy) : S.leadOf(r.groupId) ? S.person(S.leadOf(r.groupId)!.id) : '测试组长'}安排`,
      on ? 'ok' : 'idle', null,
      sh(k.id)
    );

  /* 自己提的需求。取消、关闭的和只跟踪的没有要办的，和需求页一样不催 */
  const owned = s.order.map(i => s.demands[i]).filter(d => d.by === me.id && !d.end && !d.track),
    nearest = (d: Demand) => B.min(c.targetsOfDemand(d.id).filter(t => cans(t) && t.plan).map(t => c.shift[t.plan!].seal));
  // 组里答的日子对不上、经理正在协调的：和经理那份同一个来源，对上了自己就没了。几个组都晚，说最晚的那个
  const slip = (id: Id) =>
    coord(c)
      .filter(withTask)
      .flatMap(q => q.miss.filter(w => w.targetId === id && w.late > 0 && w.end).map(w => ({ q, w })))
      .sort((a, b) => b.w.late - a.w.late)[0];
  // 延期的等谁：正在协调的写协调到哪一步，别的写管理人
  const waitLate = (t: Target): string => {
    const q = coord(c).filter(withTask).find(q => q.miss.some(w => w.targetId === t.id));
    return `。${q ? S.handling(q, mgrs(s, [t.trainId])) : `待${names(mgrs(s, [t.trainId])) || '开发经理'}协调`}`;
  };
  // 同一条需求里，这份任务能按期给到的另外几列
  const kin = (d: Demand, q: Coord) => B.uniq(
    q.fine.map(k => s.targets[k.targetId!])
      .filter(g => g && c.demandOf(g.id).id === d.id && !q.miss.some(k => s.targets[k.targetId!].trainId === g.trainId))
      .map(g => S.train(g.trainId))
  );
  for (const d of owned) {
    const ts = c.targetsOfDemand(d.id).filter(cans),
      seal = nearest(d),
      bare = c.contentsOf(d.id).find(k => c.targetsOf(k.id).every(t => t.withdrawn));
    // 退回来的先照原因补，补好重新提交；这时不再另外催交付内容
    if (d.back)
      D(10, 'back', `scope:${d.id}`, `${d.name} · 已退回，待补充`, `退回原因：${d.back.reason}${lastBy(ts)}`, 'warn', ['demand.edit', { demandId: d.id }], dl(d.id));
    else if (d.scopeTBD || (!d.noTrain && !c.contentsOf(d.id).length))
      D(
        20, 'scope',
        `scope:${d.id}`,
        `${d.name} · 交付内容待明确`,
        `${bare ? '' : '填写交付内容并'}选择火车后，才能安排分工和排期${lastBy(ts)}`,
        'warn',
        // 已经有一项、只是没选火车的，补全它，不另加一项
        bare ? ['content.edit', { contentId: bare.id }, '选择交付火车'] : ['content.add', { demandId: d.id }],
        dl(d.id)
      );
    if (d.kind === '需求' && !d.rr && seal)
      (seal <= soon ? D : W)(
        21, 'rr',
        `rr:${d.id}`,
        `${d.name} · 未关联 RR`,
        S.rrBy(ts),
        c.cal.gap(c.today, seal) <= 3 ? 'warn' : 'idle',
        ['demand.bindRR', { demandId: d.id }],
        dl(d.id)
      );
    for (const t of ts) {
      const e = S.expect(t.id), old = S.oldExpect(t.id), v = c.target[t.id], g = S.gap(t.id), late = t.plan && v.forecast !== t.plan;
      // 换了火车，原来按班次定的期望不再有效，只有产品说得准还要不要赶那一天
      if (old)
        D(
          22, 'expect',
          `expect:${t.id}`,
          `${S.target(t.id)}：已更换火车`,
          `${old.text}${lastBy([t])}`, 'warn',
          ['target.expect', { targetId: t.id }, '重新确认期望'],
          dl(d.id)
        );
      else if (!e && !t.plan && !t.noWish)
        D(
          22, 'expect',
          `expect:${t.id}`,
          `${S.target(t.id)}：未设置交付期望`,
          `${s.contents[t.contentId].by === d.by ? '该目标尚未排期' : `交付内容由${s.contents[t.contentId].by ? S.person(s.contents[t.contentId].by) : '研发'}添加，尚未排期`}${lastBy([t])}`,
          'idle',
          ['target.expect', { targetId: t.id }, '设置交付期望'],
          dl(d.id)
        );
      if (late)
        W(10, 'late', `target:${t.id}`, `${S.target(t.id)}：预计延期`, `${S.lateWhy(t.id)}${waitLate(t)}`, 'bad', null, dl(d.id), {
          page: 'plan',
          params: { only: 'late' }
        });
      else if (e && slip(t.id)) {
        const { q, w } = slip(t.id), busy = S.handling(q, mgrs(s, [t.trainId]));
        W(
          11, 'said',
          `target:${t.id}`,
          `${S.target(t.id)}：有延期风险`,
          `${S.group(q.t.groupId)}的${S.byLead(q.t) ? `${S.point(q.t)}计划晚于截止日（${S.date(w.by)}）${w.late} 天` : `任务预计 ${S.date(w.end)}${S.can(q.t)}，晚于截止日（${S.date(w.by)}）${w.late} 天`}${busy && `，${busy}`}${kin(d, q).length ? `。${S.join(kin(d, q), 2)}${q.fine.some(k => k.unsure && c.demandOf(k.targetId!).id === d.id) ? '暂' : ''}不受影响` : ''}`,
          'warn', null,
          dl(d.id)
        );
      } else if (e && !t.plan)
        W(
          12, 'unplanned',
          `target:${t.id}`,
          `${S.target(t.id)}：未排期`,
          `产品期望：${e.text}${v.earliest ? `，按当前人力最早可排 ${S.no(v.earliest)}` : ''}，${waitWho(t)}`,
          'idle', null,
          dl(d.id),
          { page: 'plan', params: { only: 'unplanned' } }
        );
      else if (g && g.days > 0 && !g.agreed)
        W(11, 'gap', `target:${t.id}`, `${S.target(t.id)}：与产品期望不符`, `${g.text}，${waitWho(t)}`, 'warn', null, dl(d.id), {
          page: 'plan',
          params: { only: 'dispute' }
        });
    }
  }

  /* SE：分析、关联、依赖 */
  if (has('SE')) {
    for (const n of B.list(s.needs).filter(n => n.upKind === 'rr' && n.downTargetIds.some(i => cans(s.targets[i]))))
      D(
        15, 'need',
        `need:${n.id}`,
        `${S.target(n.downTargetIds[0])}：依赖项待明确`,
        `仅关联到 ${S.upName(n)}，尚未明确具体的 SR 或 AR${lastBy(n.downTargetIds.map(i => s.targets[i]).filter(cans))}${n.scope ? `。说明：${n.scope}` : ''}`,
        'warn',
        ['need.refine', { needId: n.id }],
        dl(c.demandOf(n.downTargetIds[0]).id)
      );
    for (const t of tasks.filter(t => c.linksOfTask(t.id).some(l => l.runBad || l.planBad))) {
      const w = S.lateWork(t.id), bad = c.linksOfTask(t.id).some(l => l.runBad);
      W(15, 'shared', `need:${t.id}`, `${w.title}（${S.whose(t)}负责）`, w.why, bad ? 'bad' : 'warn', null, tk(t.id));
    }
  }
  /* SE、SE 组长：还没分工的一条需求一件；组里退回来的 */
  if (has('SE') || has('SE 组长')) {
    const bare = new Map<Id, (Target | null)[]>(), put1 = (did: Id, t: Target | null) => void B.ensure(bare, did, () => []).push(t);
    for (const t of targets.filter(t => !c.split(t.id) && !t.merged)) put1(c.demandOf(t.id).id, t);
    const free = tasks.filter(t => hand(t).code === '等分工' || (hand(t).code === '退回' && brought(t))), sent = (t: Task) => hand(t).code === '退回';
    // 接管一整版时引入的工作，跨好几条需求都没定是哪个组在做：合成一件，一次登记，不逐条需求催
    const took = free.filter(t => brought(t) && ['开发', '测试'].includes(t.phase)), dids = B.uniq(took.map(t => t.demandId))
        .filter(d => canTake(s, s.demands[d], me));
    const pooled = new Set(dids.length > 3 ? dids.filter(d => free.every(t => t.demandId !== d || took.includes(t))) : []);
    if (pooled.size > 1) {
      const l = took.filter(t => pooled.has(t.demandId)), by = B.min(l.map(t => c.wantBy(t)).filter(Boolean)), had = tasks.filter(unsure).length;
      D(
        16, 'split',
        'split:had',
        `${l.length} 项引入的工作待确认负责组`,
        `涉及 ${pooled.size} 条需求，${mix(l)}${l.some(sent) ? `，其中 ${l.filter(sent).length} 项由组长退回` : ''}${by ? `，最早截止日 ${S.date(by)}` : ''}。${had ? `另有 ${had} 项已登记，待组长核实投入。` : ''}原组已在做的登记即可，新增的再派发`,
        by && by <= soon ? 'warn' : 'idle',
        ['work.hand', {}],
        { page: 'demand', params: ANEW }
      );
      for (const t of l) free.splice(free.indexOf(t), 1);
      took.length = 0;
      took.push(...l);
    } else took.length = 0;
    // 没合进去的退回项，照旧一条一件
    for (const t of free.filter(sent)) free.splice(free.indexOf(t), 1);
    for (const t of free) (t.serves.length ? t.serves : [null]).forEach(i => put1(t.demandId, B.pick(s.targets, i) || null));
    for (const [did, ts] of bare) {
      if (pooled.has(did) && pooled.size > 1) continue;
      const l = B.uniq(ts.filter(t => !!t) as Target[]),
        own = free.filter(t => t.demandId === did),
        some = own.length > 0
          && l.every(t => c.split(t.id))
          && B.list(s.tasks).some(t => t.demandId === did && t.groupId && t.state !== '已取消'),
        by = some && B.min(own.map(t => c.wantBy(t)).filter(Boolean)),
        w = l.map(t => c.wantShift(t.id)).filter(w => w.shiftId),
        near = w.length ? B.min(w.map(q => c.shift[q.shiftId!].seal)) : null,
        d = s.demands[did], [se] = seAll(s, d), named = !!se && se === d.seId;
      // 指定了别人分工的，SE 组长留一条能改派的，别的 SE 不看；退回产品补充的，等他重新提交
      if (named && se !== me.id && !has('SE 组长')) continue;
      if (d.back) {
        W(17, 'splitwait', `split:${did}`, `${d.name} · 已退回，待${S.asker(d)}补充`, `退回原因：${d.back.reason}，重新提交后继续分工`, 'idle', null, dl(did));
        continue;
      }
      if (named && se !== me.id) {
        W(17, 'splitwait', `split:${did}`, `${d.name} · 待${S.person(se)}分工`, near ? `用于${S.join(B.uniq(w.map(q => S.shift(q.shiftId))), 2)}，${S.date(near)}封版` : '分工后才能估算可排的班次', 'idle', ['demand.se', { demandId: did }], dl(did));
        continue;
      }
      const it = D(
        16, 'split',
        `split:${did}`,
        `${s.demands[did].name} · ${some ? S.unsplit(own) : (!own.length && S.bare(...l.map(t => t.id))) || '待分工'}`,
        by && w.length
          ? `${S.join(B.uniq(w.map(q => S.shift(q.shiftId))), 2)}${own.length === 1 && l.length > 1 ? '共用' : ''}，${own.length > 1 ? '最早截止日' : S.dueName(own[0])} ${S.date(by)}`
          : w.length
            ? `用于${S.join(B.uniq(w.map(q => S.shift(q.shiftId))), 2)}，${B.uniq(w.map(q => q.shiftId)).length > 1 ? '最早 ' : ''}${S.date(near)}封版`
          : '分工后才能估算可排的班次',
        near && near <= c.cal.add(today, 20) ? 'warn' : 'idle',
        [
          'work.split',
          Object.assign(
            { demandId: did },
            some ? { taskId: own[0].id } : {},
            B.uniq(l.map(t => t.contentId)).length === 1 ? { contentId: l[0].contentId } : {}
          )
        ],
        dl(did)
      );
      if (it && has('SE 组长')) it.acts.push(...[btn(c, me, 'demand.se', { demandId: did })].filter(b => b.ok));
    }
    for (const t of tasks.filter(t => hand(t).code === '退回' && !took.includes(t) && (hand(t).who.includes(me.id) || !has('SE'))))
      D(
        12, 'back',
        `back:${t.id}`,
        `${S.taskFull(t.id)}：${S.group(t.groupId)}已退回`,
        `退回原因：${t.reply!.reason}${c.wantBy(t) ? `。${S.dueName(t)} ${S.date(c.wantBy(t))}` : ''}`,
        'warn',
        ['work.split', { demandId: t.demandId }],
        tk(t.id)
      );
    // 一份代码几班共用，一班退回了：别的班带不带修复要由人选
    for (const t of B.list(s.tasks).filter(t => t.phase === '返修')) {
      const l = toChoose(c, t, S);
      if (l.length)
        D(
          12, 'choose',
          `choose:${t.id}`,
          `${S.taskFull(t.id)}：${l.length} 个班次待选择是否带修复`,
          `${B.uniq(l.map(o => (p => (p ? S.shift(p) : `${S.targetShort(o.targetId)}（未排期）`))(s.targets[o.targetId].plan))).join('、')}共用这份代码，请选择沿用原代码或带修复再测`,
          'warn',
          ['fix.choose', { taskId: t.id }],
          tk(t.id)
        );
    }
  }
  /* 来源变化：按谁能处理分给谁 */
  const lead = ledBy(s, me.id);
  for (const q of B.list(s.diffs).filter(q => q.status === '等处理')) {
    if (!diffWho(s, q).includes(me.id)) continue;
    D(
      18, 'diff',
      `diff:${q.id}`,
      q.title, q.text, 'warn',
      ['diff.handle', { diffId: q.id }],
      q.demandId ? dl(q.demandId) : { page: 'import', params: {} },
      { page: 'import', params: {} }
    );
  }

  /* 组长：分配、排多了、返修没确认、对不上的 */
  const stand = B.list(s.groups).filter(g => !lead.includes(g) && assigners(s, g.id).includes(me.id));
  for (const g of [...lead, ...stand]) {
    const mine = lead.includes(g);
    // 折起来的点进去，停在这个组的哪一栏
    const at = (work: string): Link => ({ page: 'team', params: { group: g.id, work } }),
      wait = at('wait'),
      staff = at('staff'),
      busy = at('doing');
    const gt = tasks.filter(t => t.groupId === g.id && (mine || ['等定人', '过期', '待核实'].includes(hand(t).code))),
      un = gt.filter(t => ['等定人', '过期'].includes(hand(t).code)),
      by = (t: Task) => B.min(wantsOf(c, t).map(w => w.by)),
      urgent = (t: Task) => by(t) || '9',
      sorted = un.slice().sort(B.by(t => urgent(t) + (t.canOn ? 0 : 1) + String(s.order.indexOf(t.demandId)).padStart(3, '0')));
    const fresh = new Map<Id, Task[]>();
    for (const t of gt.filter(t => hand(t).code === '等接单')) B.ensure(fresh, t.demandId, () => []).push(t);
    for (const [did, l] of fresh) {
      const d1 = B.min(l.map(by)),
        w = l.flatMap(t => wantsOf(c, t)),
        it = D(
          15, 'reply',
          `reply:${g.id}:${did}`,
          l.length === 1 ? `${S.taskFull(l[0].id)}：待接单` : `${s.demands[did].name} · ${l.length} 项任务待接单`,
          S.wantLine(w, true, B.uniq(l.map(S.dueName)).length === 1 ? S.dueName(l[0]) : undefined)
            || S.join(B.uniq(w.map(q => S.wantText(q))), 2)
            || '截止日待定',
          d1 && d1 < c.today ? 'bad' : d1 && d1 <= soon ? 'warn' : 'idle',
          ['work.reply', { taskIds: l.map(t => t.id) }],
          tk(l[0].id),
          wait
        );
      if (it && d1 && d1 < it.seal) it.seal = d1;
      if (it && l.some(t => t.sentOn === c.today)) it.isNew = true;
    }
    // 接管时登记给本组的，合成一件核实
    const had = gt.filter(unsure);
    if (had.length)
      D(
        16, 'staff',
        `had:${g.id}`,
        had.length === 1 ? `${S.taskFull(had[0].id)}：投入待核实` : `${S.group(g.id)}：${had.length} 项已登记的工作待核实投入`,
        `无需接单。请安排剩余工作、确认已完成，或退回 SE${(d => (d ? `。最早截止日 ${S.date(d)}` : ''))(B.min(had.map(t => c.wantBy(t)).filter(Boolean)))}`,
        'warn',
        ['work.check', had.length === 1 ? { taskIds: [had[0].id] } : { groupId: g.id }],
        had.length === 1 ? tk(had[0].id) : { kind: 'group', id: g.id },
        staff
      );
    // 被请提前的只出这一件，改日子、分人都在这里
    const pushed = new Set<Id>();
    for (const t of gt.filter(t => t.reply !== null || t.state !== '等分配')) {
      const a = askOf(c, t);
      if (!a) continue;
      pushed.add(t.id);
      const free = t.state === '等分配',
        act: Do = free ? ['work.reply', { taskIds: [t.id] }]
          : t.state === '等开始' ? ['task.assign', { taskId: t.id }, S.man(g.id) === '定人' ? '调整人员' : '调整人数']
          : ['task.ratio', { taskId: t.id }, '调整投入'];
      const it = D(
        11, 'ask',
        `ask:${t.id}`,
        `${S.task(t.id)}：${S.person(a.by)}请求${a.redo ? '重新确认' : '提前'}`,
        `${S.dot(a.text)}${free ? (t.reply && t.reply.readyOn && !a.text.includes(S.date(t.reply.readyOn)) ? `原回复 ${S.date(t.reply.readyOn)}${S.can(t)}${c.stale(t) ? '，该日期已过' : ''}` : '') : c.task[t.id].end ? `当前预计 ${S.date(c.task[t.id].end)}${S.can(t)}` : S.waitDay(t)}`,
        'warn', act,
        tk(t.id),
        free ? staff : busy
      );
      if (it)
        it.acts.push(
          ...[
            free
              ? btn(c, me, 'task.assign', { taskId: t.id })
              : btn(c, me, 'work.reply', { taskIds: [t.id], say: true }, { label: '说明无法提前' })
          ].filter(b => b.ok)
        );
    }
    // 前面提前了，点一下就改日子
    for (const q of early(c).filter(q => mine && q.groupId === g.id && !pushed.has(q.taskId))) {
      pushed.add(q.taskId);
      const it = D(
        11, 'early',
        `early:${q.taskId}`,
        q.title, q.why, 'warn',
        [
          'work.reply',
          { items: [{ taskId: q.taskId, how: '接', readyOn: q.on, pd: s.tasks[q.taskId].pd, reason: '', assign: null }], onlyReply: true },
          S.sp(`调整为 ${S.date(q.on)}`)
        ],
        tk(q.taskId),
        staff
      );
      if (it) {
        it.act!.once = true;
        it.acts.push(...[btn(c, me, 'task.assign', { taskId: q.taskId })].filter(b => b.ok));
      }
    }
    const byD = new Map<Id, Task[]>();
    for (const t of sorted.filter(t => !pushed.has(t.id) && !S.noDate(t))) {
      // 前面的还没说日子，先不催定人；说了就出来
      if (c.stale(t)) {
        D(
          10, 'stale',
          `task:${t.id}`,
          `${S.task(t.id)}：${hand(t).word}`,
          `请重新确认就绪日，或直接${S.assign(g.id)}`,
          'bad',
          ['task.assign', { taskId: t.id }],
          tk(t.id),
          staff
        );
        continue;
      }
      B.ensure(byD, t.demandId, () => []).push(t);
    }
    // 定人的一条需求合成一件，急不急、排先后都按最早要的那条；同一天要的，刚等到日子的在前（回执答应过他）
    for (const [did, l] of byD) {
      const t = l[0],
        by = urgent(t),
        many = l.length > 1,
        it = D(
          by <= soon ? 17 : 24,
          'assign',
          `assign:${g.id}:${did}`,
          many ? `${s.demands[did].name} · ${l.length} 项任务${S.toAssign(g.id)}` : `${S.taskFull(t.id)}：${S.toAssign(g.id)}`,
          `${many || !t.suggest || !t.suggest.names.length ? '' : t.suggest.names.some(n => who.find(s, n).id) ? `DevOps 负责人：${t.suggest.names.join('、')}，仅供参考` : `DevOps 指定的${t.suggest.names.join('、')}不在人员名单中，须另行选择`}${by !== '9' ? `，${many ? '最早截止日' : S.dueName(t)} ${S.date(by)}${by < c.today ? '，已过期' : ''}` : '，截止日待定'}`.replace(
            /^，/,
            ''
          ),
          by < c.today ? 'bad' : by <= soon ? 'warn' : 'idle',
          many
            ? ['task.assignMany', { taskIds: l.map(q => q.id) }, S.man(g.id) === '定人' ? '批量分配' : '批量安排人数']
            : ['task.assign', { taskId: t.id }],
          tk(t.id),
          staff
        );
      if (it && by < it.seal) it.seal = by;
    }
    if (mine && g.mode === '名单')
      for (const p of c.members(g.id)) {
        const o = c.overs('person', p.id)[0];
        if (o) {
          // 能换人的先换人；只剩配合测试的，在那一条里改参与的人；都是需求外工作的，去看这个人的安排
          const mates = o.last.items.filter(i => i.taskId),
            most = mates.filter(i => s.tasks[i.taskId!].phase !== '配合测试').sort(B.by('ratio'))[0],
            help = most ? null : mates[0],
            full = clashOf(o),
            fix = full && btn(c, me, full.act[0], full.act[1]).ok ? full.act : null;
          D(
            o.from <= soon ? 16 : 25,
            'over',
            `person:${p.id}`,
            ...over2(
              S.overText(p.id, o),
              help ? `${S.taskFull(help.taskId!)}需调整参与人员`
                : full ? full.text
                : !most ? '均为需求外工作，请调整安排'
                : o.last.leave ? '请换人或调整日期'
                : `同期安排了 ${o.last.items.length} 项工作，可将其中一项换人`
            ),
            'bad',
            most ? ['task.swap', { taskId: most.taskId, fromId: p.id }, '换人']
              : help ? ['task.assign', { taskId: help.taskId }, '调整人员']
              : fix,
            { kind: 'person', id: p.id },
            busy
          );
        }
      }
    // 已经不在组里的：做到哪天算哪天，剩下的等人接。快要离开、做不完的先提醒
    if (g.mode === '名单') {
      for (const p of B.uniq(gt.filter(t => t.state !== '等分配').flatMap(t => t.people))) {
        const k = partsOf(c, s.people[p]).find(k => k.groupId === g.id), l = k ? loose(k).map(n => n.t) : [], over = !!k && k.last < c.today, act: [string, object, string] = ['hand.crew', { personId: p, groupId: g.id }, '安排交接'], to: Link = { kind: 'person', id: p };
        if (!k || !l.length) continue;
        if (over)
          D(9, 'left', `left:${g.id}:${p}`, `${S.person(p)}已不在${g.name}，${l.length} 项任务等待接手`, S.join(l.map(t => S.sp(`${S.taskFull(t.id)}${t.state === '进行中' ? `剩余 ${B.num(c.leftNow(t))} 人天` : ''}`)), 2), 'bad', act, to, busy);
        else {
          const near = k.last <= soon;
          D(near ? 18 : 27, 'leaving', `leaving:${g.id}:${p}`, `${S.person(p)}在${g.name}的最后一天为 ${S.date(k.last)}，${l.length} 项任务需要安排接手`, S.sp(`${S.join(l.map(t => S.taskFull(t.id)), 2)}${(n => (n ? `。另 ${n} 项预计届时完成` : ''))(k.list.filter(x => x.fine).length)}`), near ? 'warn' : 'idle', act, to, near ? busy : staff);
        }
      }
      // 已经开始、又一个名字都没有的：没有人在做，也没有“谁离开了”可说
      const bare = gt.filter(t => t.state === '进行中' && !t.people.length && c.stalled(t));
      if (bare.length)
        D(
          9, 'left',
          `bare:${g.id}`,
          `${g.name}有 ${bare.length} 项任务没有执行人，等待接手`,
          S.join(bare.map(t => S.sp(`${S.taskFull(t.id)}剩余 ${B.num(c.leftNow(t))} 人天`)), 2),
          'bad',
          ['task.crew', { taskId: bare[0].id }, '安排人员'],
          { kind: 'group', id: g.id },
          busy
        );
      // 先定了人数、名字还没点够的：开工前两个工作日提醒，过了开工日写明晚了几天
      const near = c.cal.add(c.today, 2);
      for (const t of gt.filter(t => ['等开始', '进行中'].includes(t.state) && t.phase !== '配合测试' && !c.stalled(t) && (t.count || 0) > t.people.length)) {
        const from = c.task[t.id].start, n = t.count - t.people.length, wait = from && from < c.today && t.state === '等开始' ? c.cal.count(from, c.cal.prev(c.today)) : 0;
        if (!from || from > near) continue;
        D(
          wait || t.state === '进行中' ? 10 : 16, 'gap',
          `gap:${t.id}`,
          `${S.taskFull(t.id)}：${B.num(n)} 人待分配`,
          S.sp([wait ? `原定 ${S.date(from)}开始，已过 ${wait} 个工作日` : t.state === '进行中' ? S.spread(t) : `${S.date(from)}开始`, '目前只占用本组人力，未分配到人'].filter(Boolean).join('。')),
          wait || t.state === '进行中' ? 'bad' : 'warn',
          [t.state === '等开始' ? 'task.assign' : 'task.crew', { taskId: t.id }, '分配人员'],
          tk(t.id),
          t.state === '等开始' ? staff : busy
        );
      }
    }
    const near2 = c.cal.add(c.today, 2), grp: Link = { kind: 'group', id: g.id };
    for (const l of mine ? B.list(s.loans ?? {}).filter(l => l.to >= c.today && [l.fromId, l.groupId].includes(g.id)) : []) {
      const k = loanSum(c, l), out = l.fromId === g.id;
      if (!k.open) continue;
      const say = S.sp(`${loanText(S, l)}，待落实 ${B.num(k.open)} 人天${k.missed ? `，已过期未兑现 ${B.num(k.missed)} 人天` : ''}`);
      if (out)
        D(l.from <= c.today ? 10 : l.from <= near2 ? 16 : 26, 'loan', `loan:${l.id}`, `借给${S.group(l.groupId)}的人员待落实`, say, k.missed ? 'bad' : l.from <= near2 ? 'warn' : 'idle', ['loan.name', { loanId: l.id }, '落实人员'], grp, staff);
      else if (l.from <= near2) W(17, 'loan', `loan:${l.id}`, `从${S.group(l.fromId)}借入的人员尚未落实`, `${say}。落实前不能安排到人`, 'warn', ['loan.wish', { loanId: l.id }], grp, staff);
    }
    // 跨组转交：别的组转来的等答复，接了的提前安排接手的人；自己转出去的，对方一直没答复的留意
    for (const h of mine ? handsOf(s).filter(h => [h.fromId, h.toId].includes(g.id)) : []) {
      const wait = handLive(s, h, '待接收'), set = handLive(s, h, '待生效'), over = (!!h.day && h.day <= c.today) || (!!h.replyBy && h.replyBy < c.today), at: Link = { kind: 'hand', id: h.id };
      const when = h.day ? h.day <= c.today ? `约定 ${S.date(h.day)}生效，已到期，暂由${S.group(h.fromId)}继续负责` : `${S.date(h.day)}生效` : '接收当日生效';
      if (wait.length && h.toId === g.id)
        D(over ? 10 : 15, 'hand', `hand:${h.id}`, `${S.group(h.fromId)}转交 ${wait.length} 项工作，待答复`, `${when}${h.replyBy ? `，希望 ${S.date(h.replyBy)}前答复` : ''}。${S.join(wait.map(i => S.task(i.taskId)), 2)}`, over ? 'bad' : 'warn', ['hand.reply', { handId: h.id }], at, staff);
      else if (wait.length && over)
        W(12, 'hand', `hand:${h.id}`, `转交${S.group(h.toId)}的 ${wait.length} 项工作尚未答复`, when, 'warn', ['hand.edit', { handId: h.id }], at, staff);
      const more = h.toId === g.id ? set.filter(i => !i.repair && i.took && c.leftNow(s.tasks[i.taskId]) > i.took.left) : [];
      if (more.length)
        W(19, 'handmore', `handmore:${h.id}`, `${S.group(h.fromId)}转交的 ${more.length} 项工作，剩余工作量较确认时增加`, S.join(more.map(i => `${S.task(i.taskId)}增加 ${B.num(c.leftNow(s.tasks[i.taskId]) - i.took!.left)} 人天`), 2), 'warn', null, at, staff);
      const bare = h.toId === g.id && h.day && h.day <= soon ? set.filter(i => !i.repair && s.tasks[i.taskId].phase !== '配合测试' && !i.seat) : [];
      if (bare.length)
        D(18, 'handseat', `handseat:${h.id}`, `${S.group(h.fromId)}转交的 ${bare.length} 项工作，接手人员待安排`, `${S.date(h.day)}起由${g.name}负责。${S.join(bare.map(i => S.task(i.taskId)), 2)}`, 'warn', ['hand.seat', { handId: h.id, taskId: bare[0].taskId }], at, staff);
    }
    // 来源组变了、支援兑现不了的：借调的回到上面“待落实”，单独登记的在这里请人重新安排
    for (const p of mine ? B.list(s.people).filter(p => p.temps?.some(t => t.groupId === g.id && !t.loanId && t.to >= c.today)) : [])
      for (const [k] of [lacks(p, c.today).filter(k => k.t.groupId === g.id && !k.t.loanId)].filter(l => l.length))
        D(k.from <= near2 ? 10 : 22, 'lend', `lack:${k.t.id}`, `${p.name}对${g.name}的支援来源不足`, S.sp(lackText(S, [k])), 'bad', ['temp.set', { personId: p.id, tempId: k.t.id }, '重新安排'], { kind: 'person', id: p.id }, staff);
    // 支援快到期、那边的活还没做完：调入组的在上面“最后一天”那条，这里告诉调出组
    for (const p of mine ? B.list(s.people).filter(p => p.temps?.length) : [])
      for (const t of p.temps!.filter(t => t.to >= c.today && t.to <= soon && t.outs.some(o => o.groupId === g.id) && !linkedOn(p, t.groupId, B.addDays(t.to, 1)))) {
        const l = tasks.filter(k => k.groupId === t.groupId && k.people.includes(p.id) && k.state !== '等分配' && !(c.task[k.id].end && c.task[k.id].end! <= t.to));
        if (l.length)
          W(20, 'lend', `lend:${t.id}`, `${p.name}对${S.group(t.groupId)}的支援到 ${S.date(t.to)}，仍有 ${l.length} 项任务未完成`, `${S.join(l.map(k => S.taskFull(k.id)), 2)}。请与${S.group(t.groupId)}确认延长或换人`, 'warn', t.loanId ? ['loan.edit', { loanId: t.loanId }] : ['temp.set', { personId: p.id, tempId: t.id }], { kind: 'person', id: p.id }, busy);
      }
    // 几个组共用的人不够：只有一件事，涉及的几个组长都看得到
    for (const o of mine ? c.tight().filter(o => o.groups.includes(g.id)).slice(0, 2) : [])
      W(o.from <= near2 ? 12 : 21, 'tight', `tight:${o.from}:${o.groups.slice().sort().join('+')}`, tightText(S, o), '单看各组人力充足，合计后同一批人员无法同时满足。可调整日期、改派，或与相关组长协商', o.from <= near2 ? 'bad' : 'warn', null, grp, staff);
    if (mine)
      for (const p of c.members(g.id)) for (const l of p.leaves.filter(l => oldLoan(l, c.today)))
        D(22, 'turn', `turn:${l.id}`, `${p.name}的请假记录实为借调，请核对去向`, S.sp(`${S.range(l.from, l.to)}请假（${l.why}）。目前按请假计算，调入的组未增加人力`), 'warn', ['leave.turn', { personId: p.id, leaveId: l.id }, '核对去向'], { kind: 'person', id: p.id }, staff);
    for (const t of gt.filter(t => t.doubt))
      D(
        13, 'doubt',
        `doubt:${t.id}`,
        `${S.taskFull(t.id)}：剩余工作量待核实`,
        `升级前记为 ${B.num(t.doubt!.old)} 人天，按在组日期重新核算为 ${B.num(t.doubt!.now)} 人天`,
        'warn',
        ['task.left', { taskId: t.id }],
        tk(t.id),
        busy
      );
    for (const t of gt.filter(t => t.state === '等确认返修'))
      (t.people.length || S.man(g.id) !== '定人' ? W : D)(
        14, 'fixwait',
        `task:${t.id}`,
        `${S.taskFull(t.id)}：待确认`,
        t.people.length || S.man(g.id) !== '定人' ? `待${t.ownerId ? S.owner(t) : '返修负责人'}确认返修安排。退回原因：${t.reason}` : `返修人员待安排。退回原因：${t.reason}`,
        'warn',
        ['fix.confirm', { taskId: t.id }, t.people.length || S.man(g.id) !== '定人' ? '代为确认' : '安排返修'],
        tk(t.id),
        busy
      );
    // 被请提前的，那一条里已经写了，不再列一次
    for (const t of gt.filter(t => !askOf(c, t) && c.linksOfTask(t.id).some(l => l.runBad || l.planBad))) {
      const w = S.lateWork(t.id), bad = c.linksOfTask(t.id).some(l => l.runBad);
      D(
        15, 'shared',
        `need:${t.id}`,
        `${w.title}（${S.whose(t)}负责）`, w.why,
        bad ? 'bad' : 'warn',
        bad ? ['task.ratio', { taskId: t.id }] : ['task.replan', { taskId: t.id }],
        tk(t.id),
        busy
      );
    }
    for (const t of gt.filter(t => c.task[t.id].overdue))
      W(16, 'od', `task:${t.id}`, `${S.taskFull(t.id)}：已到期`, `由${S.owner(t)}负责，尚未${S.endWord(t)}，请跟进`, 'bad', null, tk(t.id), busy);
    const go = c.overs('group', g.id)[0];
    if (mine && go) W(13, 'gover', `group:${g.id}`, S.gOverText(g.id, go), '多个班次的工作重叠，可查看明细', 'bad', null, { kind: 'group', id: g.id });
  }
  if (has('SE 组长'))
    for (const t of tasks.filter(t => t.phase === '设计' && t.state !== '等分配')) {
      const w = waiting(t.id);
      if (w.length)
        W(
          18, 'block',
          `block:${t.id}`,
          `${S.taskFull(t.id)}：尚未完成，后续任务等待中`,
          `由${S.whose(t)}设计${c.guessy(t) ? '' : `，预计 ${S.date(c.task[t.id].end)}完成`}。${after(w)}`,
          'warn', null,
          tk(t.id)
        );
    }

  /* 测试：全量测试、各班待测和退回 */
  if (has('测试组长') || has('测试经理')) {
    const q = cbQ.tests(), tests = { page: 'team', params: { view: 'tests' } };
    for (const k of q.noPeople.filter(k => fullSoon(c, k.shiftId) && fullOwners(c, k.shiftId).ids.includes(me.id)))
      D(
        19, 'full',
        `full:${k.shiftId}`,
        `${S.shift(k.shiftId)}全量测试${k.short > 0.05 ? S.fullLack(k.short) : '未分配人员'}`,
        k.text.replace(/^全量测试\s*/, '').replace(/（\d+ 天）/, ''),
        'warn',
        ['full.set', { shiftId: k.shiftId }],
        sh(k.shiftId),
        tests
      );
    for (const k of q.shifts) {
      for (const b of k.back)
        W(
          12, 'back',
          `back:${b.task.id}`,
          `${b.task.fullName}：${b.shared ? '共用代码返修，待复测' : '已退回，待返修'}`,
          `退回原因：${b.reason}${b.fixers.length ? `。${B.uniq(b.fixers.map(f => (f.stateText === '待确认返修' ? `待${/待定$/.test(f.name) ? '返修负责人' : f.name}确认返修安排` : `${f.name}${f.stateText}`))).join('，')}` : ''}`,
          'warn', null,
          tk(b.task.id),
          tests
        );
      for (const t of k.carry)
        W(
          13, 'carry',
          `target:${t.target.id}`,
          `${t.target.name}：预计延期`,
          (f => `${S.plan(t.target.id)}${f.length ? `。未完成的任务由${f.join('、')}负责${f.length < t.fixers.length ? '，其余任务负责人待定' : ''}` : ''}`)(
            t.fixers.filter(n => !/待定$/.test(n))
          ),
          'bad', null,
          sh(k.shift.id),
          tests
        );
      if (k.ready.length)
        W(
          14, 'ready',
          `ready:${k.shift.id}`,
          `${k.shift.name}：${k.ready.length} 项任务待测试`,
          `任务：${S.join(k.ready.map(t => `${t.fullName}（${S.whose(s.tasks[t.id])}）`), 2)}`,
          'idle', null,
          sh(k.shift.id),
          tests
        );
    }
    // 几班的全量测试凑到一个人身上的：组长那里有一条，测试经理也看得到
    if (has('测试经理'))
      for (const p of B.list(s.groups).filter(g => g.kind === '测试' && g.mode === '名单').flatMap(g => c.members(g.id))) {
        const o = c.overs('person', p.id).find(o => clashOf(o)), full = o && clashOf(o);
        if (full) W(11, 'gover', `person:${p.id}`, ...over2(S.overText(p.id, o), full.text), 'bad', full.act, { kind: 'person', id: p.id }, tests);
      }
    if (has('测试经理')) for (const o of q.clash) W(11, 'gover', `gover:${o.text}`, o.text, '多个班次的测试时间重叠，请协调错开', 'bad', null, tests);
    const un = q.unassigned, had = tasks.filter(t => t.phase === '测试' && unsure(t));
    if (has('测试经理') && had.length)
      W(
        20, 'un', 'had:test',
        `${had.length} 项已登记的测试待核实投入`,
        S.join(B.uniq(had.map(t => t.groupId!)).map(g => `${S.group(g)} ${had.filter(t => t.groupId === g).length} 项，待${S.leadOf(g) ? S.person(S.leadOf(g)!.id) : '组长'}核实`), 3).replaceAll('、', '；'),
        'idle', null, tests
      );
    if (has('测试经理') && un.length)
      W(
        20, 'un', 'un:test',
        `${un.length} 项测试任务待分配`,
        S.join(B.uniq(un.map(t => t.groupId)).map(g => {
          const n = un.filter(t => t.groupId === g).length, lead = S.leadOf(g);
          return g ? `${S.group(g)} ${n} 项，待${lead ? S.person(lead.id) : '组长'}分配` : `${n} 项待 SE 分工`;
        }), 3).replaceAll('、', '；'),
        'idle', null, tests
      );
  }

  /* 开发经理：封版、发布、排期、风险、版本变化 */
  if (runsOne || has('开发经理')) {
    if (!runsOne)
      W(5, 'notrain', 'notrain', '暂未管理任何火车', '可新建火车，或请现有管理人将本人添加为管理人', 'warn', ['train.add', {}], { page: 'version', params: {} });
    // 一个目标都没有的班次，过了发布日只在班次页标着，不进首页（H-68）
    for (const q of sealTodo(c).filter(q => my(s.shifts[q.shiftId].trainId) && (q.code !== 'release' || laden(c, q.shiftId))))
      (q.act ? D : W)(q.rank, q.code, q.id, q.title, q.why, q.tone, q.act, q.to);
    // 要我协调的：哪个组、差几天，影响哪几个目标；还没回的只提一句
    const mineTg = targets.filter(t => my(t.trainId)), ver = { page: 'version', params: ANEW };
    // 需要协调的：和版本页、排期页同一份，这里只摆结论和一个主要动作
    for (const q of coord(c).filter(q => q.trainIds.some(my))) {
      const to = q.taskId ? tk(q.taskId) : tg(q.targetIds[0]),
        last = q.t?.asks.findLast(askedFor(s, q.t, me)),
        today = !!q.ask && last?.on === c.today,
        act: Do = q.t
          ? ['work.ask', q.taskIds ? { taskIds: q.taskIds } : { taskId: q.taskId }]
          : ['plan.set', { items: q.targetIds.map(i => ({ targetId: i })) }];
      (today ? W : D)(
        ({ 没回复: 14, 期望: 23 } as Partial<Record<Coord['kind'], number>>)[q.kind] || 12,
        ({ 没回复: 'quiet', 期望: 'gap' } as Partial<Record<Coord['kind'], string>>)[q.kind] || 'coord',
        q.id, q.title,
        today && last
          ? `已${S.askWord(last, S.join((q.groupIds || [q.t!.groupId]).map(S.group), 2))}${!last.nudge && !last.redo && last.wantBy ? `至 ${S.date(last.wantBy)}` : ''}，待回复`
          : q.why,
        q.tone,
        today ? null : act,
        to,
        q.kind === '期望' ? { page: 'plan', params: { only: 'dispute' } } : ver
      );
    }
    for (const q of unanswered(c, my).filter(q => q.groups.some(g => !g.old)))
      W(
        17, 'waitgroup',
        `wait:${q.demandId}`,
        `${q.name} · ${q.text}`,
        `${S.date(q.on)}派发给${S.join(q.groups.map(g => g.name), 3)}${q.groups.length > 3 ? '组' : ''}，共 ${q.taskIds.length} 项任务`,
        'idle',
        ['work.ask', { taskIds: q.groups.filter(g => !g.old).flatMap(g => g.taskIds) }],
        dl(q.demandId)
      );
    // 还没选部件版本的几班合成一件，点开先选最早封版的，选完接着下一班
    const lack = noMaps(c).filter(k => my(k.trainId)), k0 = lack[0], none = k0 && k0.maps.filter(m => !m.versionId).length;
    if (k0)
      D(
        26, 'maps', 'maps',
        lack.length > 1 ? noMapsText(lack.length)
          : none && none < k0.maps.length ? `${S.shift(k0.id)}：${none} 个部件未选择版本`
          : `${S.shift(k0.id)}：未选择部件版本`,
        `${lack.length > 1 ? `最早封版的是${S.shift(k0.id)}（${S.date(c.shift[k0.id].seal)}）` : `${S.date(c.shift[k0.id].seal)}封版`}。选择后才能${linked().on ? '按版本查询工作、' : ''}计算就绪日期`,
        'idle',
        ['version.map', { shiftId: k0.id }],
        sh(k0.id)
      );
    for (const t of mineTg.filter(t => !c.codeIn(t) && !nearSeal(c, t.plan) && c.split(t.id) && c.work(t.id).every(k => !isOpen(k))))
      D(
        12, 'merge',
        `merge:${t.id}`,
        `${S.target(t.id)}：任务已完成，合入待确认`,
        t.plan ? `计划 ${S.no(t.plan)}，${S.date(c.shift[t.plan].seal)}封版` : '未排期',
        'ok',
        ['target.merge', { targetIds: [t.id] }],
        tg(t.id)
      );
    const lone = s.order.map(i => s.demands[i]).filter(d =>
      d
      && !d.by
      && !d.end
      && !c.demandProgress(d.id).full
      && (!c.targetsOfDemand(d.id).length || c.targetsOfDemand(d.id).some(t => my(t.trainId)))
    );
    if (lone.length)
      D(
        25, 'owner', 'owner',
        lone.length === 1 ? `${lone[0].name} · 未指定产品负责人` : `${lone.length} 条需求未指定产品负责人`,
        lone.length === 1 ? '指定后由产品负责人设置交付期望' : `需求：${S.join(lone.map(d => d.name), 2)}`,
        'idle',
        ['demand.owner', { demandIds: lone.map(d => d.id) }],
        lone.length === 1 ? dl(lone[0].id) : { page: 'demand', params: ANEW }
      );
    const un = s.order.flatMap(i => c.targetsOfDemand(i)).filter(t => cans(t) && !t.plan && my(t.trainId)),
      able = un.filter(
        t => c.target[t.id].earliest && !c.work(t.id).some(k => ['等接单', '等分工', '退回'].includes(hand(k).code)) && !c.wantShift(t.id).gone
      );
    for (const t of able)
      D(
        22, 'plan',
        `plan:${t.id}`,
        `${S.target(t.id)}：待排期`,
        `最早可排 ${S.shift(c.target[t.id].earliest, 'date')}，${S.expect(t.id) ? `产品期望 ${S.expect(t.id)!.short}` : S.noExpect(t.id)}`,
        'idle',
        ['plan.set', { items: [{ targetId: t.id }] }],
        tg(t.id),
        { page: 'plan', params: { only: 'unplanned' } }
      );
    for (const t of mineTg.filter(
      t => t.plan && c.shift[t.plan].seal <= soon && c.shift[t.plan].seal > c.today && fit(t.id).code === '有风险'
    ))
      W(
        15, 'risk',
        `risk:${t.id}`,
        `${S.target(t.id)}：有风险`,
        S.risks(t.id)[0] ? S.riskShort(S.risks(t.id)[0]) : fit(t.id).text,
        'warn', null,
        tg(t.id)
      );
    // 后面一班都没有的火车，新需求排不进去
    for (const t of B.list(s.trains).filter(t => t.status === '运行' && my(t.id) && !c.shiftsOf(t.id).some(k => !k.released && !k.off && c.shift[k.id].seal >= c.today)))
      D(
        24, 'noshift',
        `train:${t.id}`,
        `${t.name}：暂无后续班次`, '新增班次后，需求才能排期',
        'warn',
        ['shift.many', { trainId: t.id }],
        { kind: 'train', id: t.id }
      );
    for (const t of B.list(s.trains).filter(t => t.status === '停用' && my(t.id))) {
      const n = flying(c, t.id).length;
      (n ? W : D)(
        27, 'stopped',
        `train:${t.id}`,
        n ? `${t.name}：已停用，仍有 ${n} 个交付目标未完成` : `${t.name}：交付目标已处理完毕，可归档`,
        n ? '交付目标全部完成或迁移后可归档' : '归档后仍可查看历史记录',
        'idle',
        n ? null : ['train.archive', { trainId: t.id }],
        { kind: 'train', id: t.id }
      );
    }
  }

  // 准备清单里的“后续班次”和上面缺班次的那列火车是同一件
  const told = (k: { key: string; act: Btn | null }) => k.key === 'shifts' && !!k.act && seen.has(`train:${(k.act.payload as { trainId: Id }).trainId}`);
  /* 管理员：申请、准备清单、接入 */
  if (has('管理员')) {
    for (const t of B.list(s.trains).filter(t => t.status !== '归档' && t.managers && !mgrs(s, [t.id]).length))
      D(9, 'nomgr', `nomgr:${t.id}`, `${t.name}：暂无管理人`, '该火车的管理操作无人处理，请先指定管理人', 'bad', ['train.edit', { trainId: t.id }], {
        kind: 'train',
        id: t.id
      });
    for (const a of B.list(s.applies).filter(a => a.status === '待批'))
      D(
        10, 'apply',
        `apply:${a.id}`,
        `${a.name}申请加入`,
        `申请角色：${a.roles.join('、')}，${S.date(a.submittedAt.slice(0, 10))}提交`,
        'warn',
        ['apply.approve', { applyId: a.id }],
        { page: 'settings', params: { tab: 'roles' } }
      );
    for (const k of setup(x).checklist.filter(k => !k.ok && !['managers', 'source'].includes(k.key) && !told(k)))
      k.act && k.act.ok
        ? D(20, 'setup', `setup:${k.key}`, k.text, k.why, 'idle', [k.act.type, k.act.payload], k.to)
        : W(20, 'setup', `setup:${k.key}`, k.text, k.why, 'idle', null, k.to);
    const r = cbQ.source(), src = { page: 'settings', params: { tab: 'source' } };
    if (r.on && r.last && r.last.part !== '全部')
      D(12, 'source', 'source', '上次刷新的数据不完整', r.last.text, 'warn', ['source.refresh', { scope: 'all' }], src);
    // 都正常的不进首页：没接入、有变化等处理、三个工作日以上没刷新，才提一句
    else if (r.lost) W(12, 'source', 'source', r.line, '看板可正常使用，可先从文件引入或核对', 'warn', null, src);
    // 没有配置来源的，独立使用就是常态，不天天提
    else if (!r.on) {
      if (r.ready) W(30, 'source', 'source', '未接入 DevOps', '不影响使用，SR、AR 可从文件引入', 'idle', ['source.toggle', { on: true }], src);
    } else {
      const wait = B.list(s.diffs).filter(q => q.status === '等处理'), old = r.last ? c.cal.gap(r.last.on, c.today) : 0;
      if (wait.length)
        W(
          29, 'source', 'source',
          `DevOps 有 ${wait.length} 项变化待核对`,
          `待${S.people(B.uniq(wait.flatMap(q => diffWho(s, q))).slice(0, 3))}核对`,
          'warn', null,
          { page: 'import', params: {} }
        );
      if (old >= 3)
        W(30, 'stale', 'stale', `已 ${old} 个工作日未刷新 DevOps 数据`, '刷新后才能获知 DevOps 中的变化', 'warn', ['source.refresh', { scope: 'all' }], src);
    }
  }
  // 看板还没搭好：组长、经理也列自己能办的几步，搭好以后这些只留在准备清单里
  else if (levelOf(me) >= 3) {
    const up = setup(x).checklist.filter(k => !k.ok && !told(k));
    if (!s.order.length || up.some(k => ['capacity', 'trains'].includes(k.key)))
      for (const k of up.filter(k => k.act?.ok))
        D(20, 'setup', k.key === 'trains' ? 'notrain' : `setup:${k.key}`, k.text, k.why, 'idle', [k.act!.type, k.act!.payload], k.to);
  }
  // 自己加入的，照当时选的组找人办，不到 3 级的副组长也算。管理员那边合在准备清单的“人员分组”里
  if (!has('管理员')) {
    for (const { person: p, apply: a } of ungrouped(s)) {
      const g = a.pool && s.groups[a.pool];
      if (handlers(s, a.pool, p.id).includes(me.id))
        D(
          19, 'group',
          `group:${p.id}`,
          `${p.name}等待分组`,
          `角色：${p.roles.join('、')}，${g ? `希望加入${g.name}` : '未选择组'}`,
          'warn',
          // 不到 3 级的副组长只能往自己的组里加
          levelOf(me) < 3 ? ['group.member', { personId: p.id, groupId: g ? g.id : ledBy(s, me.id)[0].id }] : ['person.edit', { personId: p.id, ...(g ? { groupId: g.id } : {}) }],
          { page: 'settings', params: { tab: 'people', q: p.name } }
        );
    }
  }

  // all：首页要的全部，一件不折；rest：去掉管火车的那几件，剩下的照旧排、照旧折，接在新首页下面
  if (raw === 'all') return { todo, watch };
  if (raw === 'rest') {
    const up = boss()?.from || [];
    for (const l of [todo, watch]) l.splice(0, l.length, ...l.filter(i => !isBoss(i.id) && !up.includes(i.id)));
  }
  if (raw === true)
    return [...todo, ...doing.filter(i => i.code === 'doing')].map(
      i => Object.assign(i, { code: ['doing', 'due'].includes(i.code) ? 'work' : i.code })
    );
  // 没有要办的：自己的东西在等谁，最多写两条
  if (!raw && !todo.length && !watch.length) {
    const from = tasks.filter(t => t.by === me.id && ['等接单', '等定人', '过期'].includes(hand(t).code)),
      ts = owned.flatMap(d => c.targetsOfDemand(d.id)).filter(t => cans(t) && !t.merged && !t.plan);
    for (const t of ts.slice(0, 2)) W(31, 'await', `target:${t.id}`, `${S.target(t.id)}：未排期`, waitWho(t), 'idle', null, dl(c.demandOf(t.id).id));
    for (const t of from.slice(0, 2 - watch.length)) W(31, 'await', `task:${t.id}`, `${S.taskFull(t.id)}：${hand(t).word}`, `待${S.whose(t)}${hand(t).code === '等接单' ? '接单' : S.assign(t.groupId)}`, 'idle', null, tk(t.id));
  }
  // 逾期的最前，然后是今天封版、今天发布的班次，再是今天到期的；其余按轻重、封版先后。
  // 同一类最多摆两条，剩下的折起来，点了去筛好的列表；没有这样的列表就都摆出来。今天新发来的排同类第一（红的后面）、不折；只剩一件的也直接摆出来
  const first = (i: Item) => (!i.now ? 3 : i.tone === 'bad' ? 0 : ['board', 'release'].includes(i.code) ? 1 : 2);
  const pack = (list: Item[]): Shown[] => {
    const l = list.sort((a, b) =>
      first(a) - first(b)
      || TONES.indexOf(a.tone) - TONES.indexOf(b.tone)
      || (a.seal < b.seal ? -1 : a.seal > b.seal ? 1 : 0)
      || a.rank - b.rank
    ),
      hide = new Set<Item>();
    for (const i of l.filter(i => i.isNew)) {
      const k = l.findIndex(o => o.code === i.code && !o.isNew && o.tone !== 'bad'), at = l.indexOf(i);
      if (k >= 0 && k < at) l.splice(k, 0, ...l.splice(at, 1));
    }
    for (const code of B.uniq(l.map(i => i.code))) {
      const same = l.filter(i => i.code === code), rest = same.slice(2).filter(i => i.page && !i.isNew);
      if (rest.length > 1) {
        rest.forEach(i => hide.add(i));
        const o = same.filter(i => !hide.has(i)).pop()!;
        o.more = rest.length;
        o.page = rest[0].page;
      }
    }
    return l.filter(i => !hide.has(i)).map(
      ({ rank, page, seal, now, ...i }) => Object.assign(i, { moreTo: i.more ? page : null, moreText: i.more ? `另有 ${i.more} 项同类事项` : '' })
    );
  };
  // 要办的几件里最早的截止日
  const idsOf = (p: { taskId?: Id; taskIds?: Id[]; items?: { taskId?: Id }[] }) => (
    p.taskId ? [p.taskId] : p.taskIds || (p.items || []).map(k => k.taskId || '')
  ).filter(i => s.tasks[i]),
    due = B.min(todo.flatMap(i => (i.act ? idsOf(i.act.payload) : [])).map(i => c.wantBy(s.tasks[i])).filter(Boolean)) || null;
  const total = todo.length, bad = watch.length, links: Home['links'] = [], lk = new Set<string>();
  for (const r of me.roles)
    for (const [label, note, to] of LINKS[r] || [])
      if (!lk.has(label) && (linked().on || label !== '按部件版本引入')) {
        lk.add(label);
        links.push({ label, note: linked().on ? note : note.replace('、关联 SR 和 AR', ''), to });
      }
  if (!lk.has('我的任务') && (m.now.length || m.doing.length || m.waiting.length || m.joined.length))
    links.push({ label: '我的任务', note: '查看分配给我的任务', to: mine });
  // 自己加入的写在等哪个组、谁能办
  const noGroup = () => {
    const wait = ungrouped(s).find(k => k.person.id === me.id),
      g = wait && B.pick(s.groups, wait.apply.pool),
      who = wait ? handlers(s, wait.apply.pool, me.id) : [];
    return who.length
      ? `等待${g ? `加入${g.name}` : '分组'}，由${who.length > 3 ? `${S.people(who.slice(0, 3))}等 ${who.length} 人` : S.people(who)}办理，加入后才能分配任务`
      : wait ? `等待${g ? `加入${g.name}` : '分组'}，暂无可办理的人员，管理员登录后会看到`
      : '尚未加入任何组，请联系组长添加，加入后才能分配任务';
  };
  const empty: Home['empty'] = !me.roles.length ? { text: '暂无角色，请联系管理员分配', to: null }
    : total || watch.length || doing.length ? null
    : !settledIn(me, c.today) && levelOf(me) === 2 ? { text: S.sp(noGroup()), to: { page: 'settings', params: { tab: 'people' } } }
    : { text: '暂无待处理事项。可在需求页查看整体进展', to: { page: 'demand', params: {} } };
  return {
    name: me.name,
    roles: me.roles,
    due,
    count: total,
    counts: { todo: total, watch: bad, doing: doing.length },
    line: S.sp(`${workLine({ ...m, doing: [...m.doing, ...crew.filter(k => k.on)], waiting: [...m.waiting, ...crew.filter(k => !k.on)] }, total)}${bad ? ` · 需关注 ${bad} 项` : ''}`),
    todo: pack(todo),
    watch: pack(watch),
    doing: pack(doing),
    links, empty, notes
  };
}
