// 写操作的公共部分：权限、预览、保存、前后比较、历史、通知、回执。
// 预览和保存是同一段代码（simulate）：复制一份数据，套上操作，重算，和原来的比。
import * as B from './base.ts';
import './act-join.ts';
import { meNow, now, stateNow } from './ctx.ts';
import { GONE, readAll, restAll, text } from './fields.ts';
import { defs, q } from './registry.ts';
import { calc, calcFresh, isOpen } from './calc.ts';
import { away, dutyOf, governs, groupsOn, headsOf, isHead, ledBy, oversees } from './crew.ts';
import { sayer, sp } from './say.ts';
import './act-demand.ts';
import './act-import.ts';
import './act-version.ts';
import './act-ver.ts';
import { dueOf } from './act-team.ts';
import './act-exec.ts';
import './act-had.ts';
import './act-lend.ts';
import './act-hand.ts';
import { early } from './act-work.ts';
import { seeAs } from './query.ts';
import { source as src, ver } from './source.ts';
import type { Calc, TaskDates } from './calc.ts';
import type { Bad, Fields } from './fields.ts';
import type { Item } from './home.ts';
import type { AnyDef, Args, FormOf, Full } from './registry.ts';
import type {
  Act, Can, Day, Demand, FieldError, Id, Impact, Link, LoadMove, LogLine, Next, Notice, Person, Role, RoleLevels, Run, Say, Sim, State, Task
} from './types.ts';
export type { Run } from './types.ts';

const LEVEL: RoleLevels = { 产品: 1, 开发: 2, SE: 2, 测试: 2, 'SE 组长': 3, 测试经理: 3, 测试组长: 3, 开发经理: 4, 开发组长: 4, 管理员: 5 };
const { ROLES } = B;
export { ROLES } from './base.ts';

const cbLevels = (): RoleLevels => stateNow().roleLevels;
export const levelOf = (p: Person | null | undefined, levels = cbLevels()) => (
  p && p.active ? Math.max(0, ...p.roles.map(r => levels[r] || 0)) : 0
);
export const rolesFrom = (n: number) => ROLES.filter(r => cbLevels()[r] >= n);

const byRole = (s: State, r: Role): Id[] => B.list(s.people).filter(p => p.active && p.roles.includes(r)).map(p => p.id);

/** 这个组的事今天找谁：在岗的正副组长，等级不限。都不在岗、或者没有组长的，换成管这一类的人，再是管这个组的开发经理，最后是管理员（D-176）。
 *  统一账号时没有工号的登不上，不算 */
export const assigners = (s: State, gid: Id | null | undefined): Id[] => {
  const g = B.pick(s.groups, gid), able = (l: Id[]) => l.filter(i => {
    const p = B.pick(s.people, i);
    return !!p?.active && (!now().rules || !!p.empNo);
  });
  if (!g) return [];
  const chiefs: Role[] = [...(g.kind === '测试' ? ['测试经理' as const] : g.kind === 'SE' ? ['SE 组长' as const] : [])];
  // 代办的人自己今天请假，也往下找：SE 组长多半就是 SE 组的正组长，不看这个会又找回本人
  const here = (l: Id[]) => l.filter(i => !away(s.people[i], s.today));
  // 一级一级往下找，前一级有人就不再扫全员：每个组、每条任务都要问
  for (const who of [
    () => dutyOf(s, gid),
    ...chiefs.map(r => () => here(byRole(s, r)).filter(i => levelOf(s.people[i]) >= 3)),
    () => here(byRole(s, '开发经理')).filter(i => oversees(s.people[i], g.id)),
    () => byRole(s, '管理员')
  ]) {
    const l = able(who());
    if (l.length) return l;
  }
  return [];
};
/** 替这个组办事的人：正副组长；都不在岗时照上面找；管理员能代办，要写明是代谁 */
export const standsFor = (s: State, gid: Id | null | undefined, me: Person | null | undefined): boolean => (
  !!me && (levelOf(me) >= 5 || isHead(s, gid, me.id) || assigners(s, gid).includes(me.id))
);
/** 组里日常的事谁能办：上面这些人，加上管这个组的开发经理 */
export const mayRun = (s: State, gid: Id | null | undefined, me: Person | null | undefined): boolean => (
  standsFor(s, gid, me) || (!!gid && !!me && oversees(me, gid))
);
/** 组的事告诉谁：在岗的正副组长；都不在的，他们和代办的人都告诉 */
export const headsTold = (s: State, gid: Id | null | undefined): Id[] => {
  const l = dutyOf(s, gid);
  return l.length ? l : B.uniq([...headsOf(s, gid), ...assigners(s, gid)]);
};
/** 一个人的事告诉他今天所在各组的组长 */
export const headsOfPerson = (s: State, id: Id | null | undefined): Id[] => B.uniq(
  groupsOn(B.pick(s.people, id || ''), s.today).flatMap(g => headsTold(s, g))
);
/** 建组、换正组长、跨组调整：管这个组的开发经理、管理员。没给组的看是不是开发经理 */
export const isChief = (me: Person | null | undefined, gid?: Id | null): boolean => (
  levelOf(me) >= 5 || (!!me?.active && me.roles.includes('开发经理') && (!gid || oversees(me, gid)))
);
/** 直接划转、更正全局历史：开发经理要由管理员指定过范围，动到的每个组都在里面 */
export const mayRewrite = (me: Person | null | undefined, gids: readonly Id[]): boolean => (
  levelOf(me) >= 5 || (gids.length > 0 && gids.every(g => governs(me, g)))
);
/** 组的事由谁办，不归他办时说给他听 */
export const groupWho = (s: State, gid: Id): string => {
  const g = s.groups[gid], l = headsOf(s, gid).map(i => s.people[i].name), on = dutyOf(s, gid).length;
  const by = assigners(s, gid).map(i => s.people[i].name).slice(0, 2).join('、') || '管理员';
  return !l.length ? `${g.name}暂无组长，由${by}代为办理` : !on ? `${g.name}的组长今日均不在岗，由${by}代为办理` : `由${g.name}的组长办理（${l.join('、')}）`;
};
/** 只找一位：办的人自己能分就是自己，不然第一位 */
export const assigner = (s: State, gid: Id | null | undefined, by: Id | null = null): Id | null => {
  const l = assigners(s, gid);
  return l.find(i => i === by) || l[0] || null;
};
/** 部件关联哪些组，哪个组都能改：开发经理、管着火车的人、管理员。正副组长只能改自己带的组，所以不能只看等级 */
export const linksAll = (s: State, me: Person | null | undefined): boolean => (
  levelOf(me) >= 5 || (levelOf(me) >= 4 && (me!.roles.includes('开发经理') || B.list(s.trains).some(t => t.managers.includes(me!.id))))
);
// 能分工的几个人，谁先办都行。需求指定了 SE 的只找这一位；他停用了、不再是 SE 了，照没指定的办
export const seAll = (s: State, d?: Demand | null): Id[] => {
  const l = B.uniq([...byRole(s, 'SE 组长'), ...byRole(s, 'SE')]), id = d?.seId;
  return id && l.includes(id) ? [id] : l;
};
/** 一格可以直接写，也可以写怎么算 */
const val = <A extends unknown[], T extends string | number | boolean | undefined>(f: T | ((...a: A) => T), ...a: A): T => (
  typeof f === 'function' ? f(...a) : f
);

/* ---------- 一列火车归谁管 ---------- */
// 管理人平级，一个人办完就行：4 级起、在职才算。数据里没写管理人的，算所有开发经理
const managersOf = (s: State, id: Id | null | undefined): Id[] => (
  B.pick(s.trains, id)?.managers?.filter(i => levelOf(s.people[i]) >= 4) || byRole(s, '开发经理')
);
/** 火车的简称，由名字算：去掉开头的“火车”、结尾的“主线”“维护线”。和别的火车撞了就用全名。新建、改名、导入都用它；id 是改名的那一列 */
export const trainShort = (s: State, name: string, id?: Id): string => {
  const short = name.replace(/^火车\s*|主线$|维护线$/g, '').trim() || name;
  return B.list(s.trains).some(t => t.id !== id && t.short === short) ? name : short;
};
export const mgrs = (s: State, trainIds: readonly (Id | null | undefined | false)[]): Id[] => (
  B.uniq(trainIds.flatMap(i => (i && s.trains[i] ? managersOf(s, i) : [])))
);
export const manages = (s: State, me: Person | null, trainId: Id | null | undefined): boolean => (
  !!me && (levelOf(me) >= 5 || managersOf(s, trainId).includes(me.id))
);
// 管理人名单里有我。管理员能代办，但不算他管的
export const runs = (s: State, me: Person, trainId: Id | null | undefined): boolean => managersOf(s, trainId).includes(me.id);
// 不归我管时说的话；归我管是空串
export const notMine = (s: State, me: Person | null, trainId: Id): string => {
  if (!s.trains[trainId] || !s.trains[trainId].managers || manages(s, me, trainId)) return '';
  const who = managersOf(s, trainId).map(i => s.people[i].name);
  return sp(who.length ? `仅${s.trains[trainId].name}的管理人（${who.join('、')}）可执行此操作` : `${s.trains[trainId].name}暂无管理人，须由管理员先指定`);
};
const notMineAll = (s: State, me: Person | null, ids: Id[]): string => {
  if (ids.length === 1) return notMine(s, me, ids[0]);
  const whose = ids.map(i => `${s.trains[i].name}（${managersOf(s, i).map(k => s.people[k].name).join('、') || '暂无管理人'}）`);
  return sp(`仅以下火车的管理人可执行此操作：${whose.join('、')}`);
};

/* ---------- 能不能办 ---------- */
// 这件事动到的火车里，不归我管的几列各是谁的。train 给的每一项都要归我管；一项里又是几列的（一条任务同时给几列火车做），有一列归我就行
/** 动到的组里，不归我办的那几个。一项里几个组的（一个人在几个组），有一个归我就行 */
const beyond = (c: Calc, d: AnyDef, p: Args<Fields>, me: Person | null): { any: boolean; no: Id[] } => {
  const asks = d.groups ? d.groups(c, p, me).map(k => [k].flat().flatMap(i => (i && c.s.groups[i] ? i : []))).filter(k => k.length) : [];
  return { any: asks.length > 0, no: B.uniq(asks.filter(k => !k.some(i => mayRun(c.s, i, me))).map(k => k[0])) };
};
const foreign = (c: Calc, d: AnyDef, p: Args<Fields>, me: Person | null): { all: boolean; ids: Id[] } => {
  if (!d.train || levelOf(me) >= 5) return { all: false, ids: [] };
  const asks = d.train(c, p, me).map(k => [k].flat().flatMap(i => i || [])).filter(k => k.length),
    not = asks.filter(k => k.every(i => notMine(c.s, me, i)));
  return { all: asks.length > 0 && not.length === asks.length, ids: B.uniq(not.map(k => k[0])) };
};
/** 把收到的参数照这种操作的字段表整理好。原因每种操作都能带，在这里统一加上 */
const WHY = { reason: text() };
/** 几处公共处理要看的几格。各操作字段表里这几格都是编号，没写字段表的可能什么都不是，用之前再查一次表 */
const seen = (p: object) => p as { shiftId?: Id | null; taskId?: Id | null; items?: { taskId?: Id; targetId?: Id }[] | null };
const take = (s: State, d: AnyDef, raw: unknown): { p: Args<Fields>; bad: Bad | null; gone: boolean } => {
  const from = raw === undefined || raw === null ? {} : raw;
  if (d.in) return readAll({ ...d.in, ...WHY }, from, s);
  const { bad } = readAll(WHY, from, s);                       // 还没写字段表的，只查得了原因
  return { p: Object(from), bad, gone: false };
};
export const canBy = (c: Calc, type: string, raw: unknown, me: Person | null): Can => {
  const d = B.pick(defs, type);
  if (!d) return { ok: false, reason: `不支持此操作：${type}`, need: 9, code: 'type' };
  const S = sayer(c), lv = levelOf(me), { p, bad, gone } = take(c.s, d, raw);
  if (now().asOf) return { ok: false, reason: '正在查看过去的数据，只能查看。返回今天后可操作', need: 9, code: 'past' };
  if (gone) return { ok: false, reason: GONE, need: 9, code: 'gone' };
  let need: number, own: ReturnType<NonNullable<AnyDef['own']>>, gate: ReturnType<NonNullable<AnyDef['gate']>>;
  try {
    need = val(d.need, c, p);
    own = d.own ? d.own(c, p, me) : null;
  } catch (e) {
    return { ok: false, reason: GONE, need: 9, code: 'gone' };
  }
  if (!me && need > 0) return { ok: false, need, reason: '请先选择身份或登录', code: 'me' };
  const mine = !!own && lv >= own.level;
  // 组里的事，看是不是这个组的正副组长，不看等级；动到几个组的，每个组都要归他。改本人全局资料的，等级也要够
  const at = mine ? null : beyond(c, d, p, me);
  if (at?.no.length && lv < 5) {
    const who = at.no.map(g => groupWho(c.s, g)).slice(0, 2).join('；');
    return { ok: false, need, code: 'group', reason: S.sp(d.ownNote ? `${val(d.ownNote, c, p, me, S)}。也可${who}` : `${who}`) };
  }
  const led = !!at?.any && need < 5;
  // 一列火车的事，只有它的管理人能办；几列一起动的，有一列不归我就整件不办。
  // 声明了 byRow 的（排期），有一列归我就能打开，不归我的那几行由它的 check 各说各的
  if (!mine) {
    const no = foreign(c, d, p, me);
    if (d.byRow ? no.all : no.ids.length)
      return { ok: false, need, reason: d.trainNote ? S.sp(d.trainNote(c, p, me, S)) : notMineAll(c.s, me, no.ids), code: 'train' };
  }
  const { roles } = d;
  if (roles && !mine && !led && lv < 5 && !me?.roles.some(r => roles.includes(r)))
    return { ok: false, need, reason: S.sp(`仅${roles.join('、')}可执行此操作`), code: 'role' };
  if (!(lv >= need || mine || led)) {
    const extra = d.ownNote ? val(d.ownNote, c, p, me, S) : '',
      can = rolesFrom(need).join('、'),
      now = `当前身份为 ${lv} 级${me?.roles.length ? `（${me.roles.join('、')}）` : ''}`;
    return {
      ok: false,
      need,
      code: 'level',
      reason: S.sp(`${extra ? `${extra}。也可由${can}代为处理` : `需 ${need} 级权限（${can}）`}，${now}`)
    };
  }
  const no = lv < 5 && d.deny?.(c, p, me, S);
  if (no) return { ok: false, need, reason: S.sp(no), code: 'group' };
  // 从旧通知、旧链接进来的
  const sh = B.pick(c.s.shifts, seen(p).shiftId);
  if (sh && c.s.trains[sh.trainId].status === '归档') return { ok: false, need, reason: '火车已归档，不再发版。如需使用，请先恢复', code: 'gate' };
  if (bad) return { ok: false, need, reason: bad.message, code: 'input', field: bad.field };
  try {
    gate = d.gate ? d.gate(c, p, S, me) : null;
  } catch (e) {
    return { ok: false, need, reason: GONE, code: 'gone' };
  }
  return gate ? { ok: false, need, reason: S.sp(gate), code: 'gate' } : { ok: true, reason: '', need };
};

/* ---------- 前后比较 ---------- */
/** 一个人或一个组的一天，只看这几样 */
type Used = { used: number; cap: number; over: number; leave?: string };
type Load = (id: Id, d: Day) => Used;
/** 一份工作：哪天要，计划、预计哪天好 */
interface Due { down: boolean; must: Day | null; plan: Day | null; forecast: Day | null; planBad: boolean; runBad: boolean }
const same = (a: readonly Id[], b: readonly Id[]) => a.length === b.length && a.every(i => b.includes(i));
const isAfter = (a: Day | null | undefined, b: Day | null) => !!a && !!b && a > b;
const NO_DUE: Due = { down: false, must: null, plan: null, forecast: null, planBad: false, runBad: false };
export const diff = (a: Calc, b: Calc): Impact => {
  const A = sayer(a),
    Z = sayer(b),
    out: Omit<Impact, 'empty' | 'line'> = { targets: [], tasks: [], people: [], groups: [], shared: [], needs: [], shifts: [] },
    sp = Z.sp;
  const plan = (c: Calc, id: Id): Id | null => {
    const t = c.s.targets[id];
    return t && c.live(t) ? t.plan : (t?.board || t?.released)?.shiftId || null;
  };
  const no = (S: Say, id: Id | null) => (id ? S.no(id) : '未排期');
  for (const id of B.uniq([...Object.keys(a.s.targets), ...Object.keys(b.s.targets)])) {
    const t0 = a.s.targets[id], t1 = b.s.targets[id];
    if (!t1) continue;
    const p: [Id | null, Id | null] = [t0 ? plan(a, id) : null, plan(b, id)],
      f: [Id | null, Id | null] = [t0 ? a.target[id].forecast : null, b.target[id].forecast],
      fit: Impact['targets'][number]['fit'] = [t0 ? A.fit(id).code : null, Z.fit(id).code];
    if (p[0] === p[1] && f[0] === f[1] && fit[0] === fit[1]) continue;
    const cross = t0 && t0.trainId !== t1.trainId, lab = (S: Say, k: Id | null) => (cross && k ? S.shift(k, 'short') : no(S, k));
    out.targets.push({
      id,
      name: Z.target(id),
      plan: p,
      forecast: f,
      fit,
      planText: p[0] === p[1] ? '' : `${lab(A, p[0])} → ${lab(Z, p[1])}`,
      forecastText: f[0] === f[1] ? '' : `${lab(A, f[0])} → ${lab(Z, f[1])}`,
      isNew: !t0,
      better: !!(f[0] && f[1] && a.shift[f[0]] && b.shift[f[1]].release < a.shift[f[0]].release),
      fitText: [t0 ? A.fit(id).word : '', Z.fit(id).word]
    });
  }
  const when = (S: Say, i: TaskDates) => (i.start ? S.range(i.start, i.end) : i.end ? `预计完成日 ${S.date(i.end)}` : i.noPd ? '工作量待估' : '日期待定');
  for (const id in b.s.tasks) {
    const t = b.s.tasks[id], o = a.s.tasks[id], i = b.task[id], j = o && a.task[id];
    if (!isOpen(t) || (j && j.start === i.start && j.end === i.end)) continue;
    const said = !j || !i.end ? when(Z, i)
      : j.end !== i.end ? `预计完成日　${A.date(j.end) || '待定'} → ${Z.date(i.end)}`
      : `开始日期　${A.date(j.start) || '待定'} → ${Z.date(i.start) || '待定'}`;
    out.tasks.push({
      id,
      name: Z.taskFull(id),
      start: [j ? j.start : null, i.start],
      end: [j ? j.end : null, i.end],
      isNew: !o,
      guess: i.guess,
      text: sp(`${Z.taskFull(id)}：${said}`)
    });
  }
  const days = b.cal.range(b.today, b.horizon);
  const who = (kind: 'people' | 'groups', ids: Id[], day0: Load, day1: Load, name: (id: Id) => string) => {
    for (const id of ids) {
      // 只是每天最多投入变了、又没影响的不列
      const ch = days
        .map(d => {
          const x = day0(id, d), y = day1(id, d);
          return { date: d, x, y };
        })
        .filter(d => d.x.used !== d.y.used || d.x.over !== d.y.over || !!d.x.leave !== !!d.y.leave);
      const pc = (z: Used) => (kind === 'groups' ? (z.cap ? Math.round((z.used / z.cap) * 100) : 0) : z.used);
      for (const g of b.spans(ch, (m, n) =>
        m.x.used === n.x.used
        && m.y.used === n.y.used
        && m.x.over === n.x.over
        && m.y.over === n.y.over
        && !!m.x.leave === !!n.x.leave
        && !!m.y.leave === !!n.y.leave
      )) {
        const { x, y } = g.last,
          over: [number, number] = [x.over, y.over], same = x.used === y.used;
        const rest = kind === 'people' && !!y.leave !== !!x.leave;
        const tail = over[1] ? (kind === 'groups' ? `，约缺 ${B.num(over[1] / 100)} 人` : y.leave ? '，期间请假' : `，超出上限 ${over[1]} 个百分点`)
          : over[0] ? (kind === 'groups' ? '，人力充足' : '，不再超出上限')
          : '';
        const men = (v: number) => `${B.num(v / 100)} 人`,
          each = g.from === g.to ? '' : '每天',
          long = kind === 'people' && over[1] && g.n > 1 ? `（共 ${g.n} 个工作日）` : '';
        const said = rest && y.leave ? `请假${y.used ? `，期间仍安排 ${y.used}% 的工作` : ''}`
          : rest ? `取消请假${y.used ? `，已排 ${y.used}%` : ''}`
          : kind === 'groups' ? `${each}${same ? `已排 ${men(y.used)}` : `投入 ${men(x.used)} → ${men(y.used)}`}${tail}`
          : `${each}${same ? `已排 ${y.used}%` : `投入 ${x.used}% → ${y.used}%`}${tail}`;
        out[kind].push({
          id,
          name: name(id),
          from: g.from,
          to: g.to,
          load: [pc(x), pc(y)],
          over,
          n: g.n,
          leave: !!y.leave,
          text: sp(`${name(id)}：${Z.range(g.from, g.to)}${long}${said}`)
        });
      }
    }
  };
  who(
    'people',
    Object.keys(b.s.people).filter(i => b.s.people[i].active),   // 离开的人不说他超没超，组长那边另有一条换人
    (i, d) => (a.s.people[i] ? a.pday(i, d) : { used: 0, cap: b.pday(i, d).cap, over: 0 }),
    b.pday, Z.person
  );
  who(
    'groups',
    Object.keys(b.s.groups),
    (i, d) => (a.s.groups[i] ? a.gday(i, d) : { used: 0, cap: b.gday(i, d).cap, over: 0 }),
    b.gday, Z.group
  );
  // 几个组共用的人：单看谁都没超、哪个组都够，合起来不够的
  for (const g of b.spans(
    days.map(date => ({ date, x: a.tightOn(date), y: b.tightOn(date) })).filter(d => d.x.lack !== d.y.lack),
    (m, n) => m.x.lack === n.x.lack && m.y.lack === n.y.lack && same(m.x.groups, n.x.groups) && same(m.y.groups, n.y.groups)
  )) {
    const { x, y } = g.last, groups = y.lack ? y.groups : x.groups, name = groups.map(Z.group).join('、'), each = g.n > 1 ? '每天' : '';
    out.shared.push({
      from: g.from, to: g.to, n: g.n, lack: [x.lack, y.lack], groups, name,
      text: sp(`${name}：${Z.range(g.from, g.to)}共用人员${y.lack ? `${each}合计缺 ${B.num(y.lack / 100)} 人${x.lack ? `（原缺 ${B.num(x.lack / 100)} 人）` : ''}，需要协调` : '不再冲突'}`)
    });
  }
  // 这次拆开的，几条合起来和原来那条比
  const root = (id: Id): Id => {
    const t = b.s.tasks[id];
    return t && t.splitFrom && !a.s.tasks[id] ? root(t.splitFrom) : id;
  },
    kids = (id: Id): Id[] => ((!a.s.tasks[id]?.splitTo && b.s.tasks[id]?.splitTo?.flatMap(kids)) || [id]);
  const up = (c: Calc) => B.uniq(c.links.filter(l => !l.done).flatMap(l => l.taskIds));
  for (const id0 of B.uniq([...up(a), ...up(b)].map(root))) {
    // 哪天要、来不来得及，都拿组长看到的比（needsOf：没排的按期望算），再加上等它的别的需求。排进原来就按它算的那一班，不算变
    const f = (c: Calc, ids: Id[]): Due => {
      const ts = ids.map(i => c.s.tasks[i]).filter(Boolean),
        ls = ids.flatMap(i => c.linksOfTask(i)).filter(l => l.needId),
        own = ts.flatMap(t => c.needsOf(t).filter(w => w.by && isOpen(t) && (!w.targetId || c.live(c.s.targets[w.targetId]))).map(
          w => ({ planBad: isAfter(t.plan?.end, w.by), runBad: !c.guessy(t) && isAfter(c.task[t.id].end, w.by) })
        )),
        all = [...ls, ...own];
      return ts.length
        ? {
          down: ls.length > 0,
          must: B.min(ts.map(t => dueOf(c, t)?.by)),
          plan: ts.every(t => t.plan) ? B.max(ts.map(t => t.plan?.end)) : null,
          forecast: ts.some(c.guessy) ? null : B.max(ts.map(t => c.task[t.id].end)),
          planBad: all.some(l => l.planBad),
          runBad: all.some(l => l.runBad)
        }
        : NO_DUE;
    };
    const to = kids(id0), x = f(a, [id0]), y = f(b, to);
    if (JSON.stringify(x) === JSON.stringify(y) || !b.s.tasks[id0]) continue;
    const id = to.slice().sort(B.by(i => b.task[i].end || '')).at(-1) || id0;
    // 这次新冒出来的，只说有没有问题
    const bits: string[] = [], nm = Z.task(id), due = Z.dueName(b.s.tasks[id]), fresh = !x.must && !x.plan && !x.forecast;
    if (!fresh && x.must !== y.must)
      bits.push(!y.must && x.down && !y.down ? '已无交付目标依赖' : `${due}　${x.must ? A.date(x.must) : '待定'} → ${y.must ? Z.date(y.must) : '待定'}`);
    if (!fresh && x.plan !== y.plan && y.plan) bits.push(`计划完成日　${x.plan ? A.date(x.plan) : '待定'} → ${Z.date(y.plan)}`);
    if (!fresh && x.forecast !== y.forecast && y.forecast && (x.plan || x.forecast || y.forecast !== y.plan))
      bits.push(`预计完成日　${x.forecast ? A.date(x.forecast) : '待定'} → ${Z.date(y.forecast)}`);
    // 前面刚写了预计完成日，结论不再说“按当前进度”
    const moved = bits.length, run = /^预计完成日/.test(bits[moved - 1] || '') ? '' : Z.byLead(b.s.tasks[id]) ? '按组长回复的日期' : '按当前进度';
    const maybe = to.some(i => b.needsOf(b.s.tasks[i]).some(w => w.ok && w.unsure)) ? '暂' : '';   // 后一步的工作量待估，截止日还可能提前
    const dp = !!x.planBad !== !!y.planBad, dr = !!x.runBad !== !!y.runBad;   // 计划和进度一起变好或变差，只说一句
    if (dp && dr && !!y.planBad === !!y.runBad) bits.push(y.planBad ? `晚于${due}` : `${maybe}可按期就绪`);
    else {
      if (dp) bits.push(y.planBad ? `${x.plan ? '计划' : ''}晚于${due}` : `计划${maybe}可按期就绪`);
      if (dr) bits.push(y.runBad ? `${run}将晚于${due}` : `${run}${maybe}可按期就绪`);
    }
    if (!bits.length) continue;
    const end = bits.splice(moved).join('，'), last = end ? bits.concat(end) : bits, say = [bits.join('；'), end].filter(Boolean).join('，');
    out.needs.push({
      id,
      name: nm,
      due,
      note: last.filter(b => !b.startsWith(`${due}　`)).map(sp).join('\n'),   // note：不含截止日那一句，影响表里截止日另有一栏
      must: [x.must || null, y.must || null],
      plan: [x.plan || null, y.plan || null],
      forecast: [x.forecast || null, y.forecast || null],
      planBad: [!!x.planBad, !!y.planBad],
      runBad: [!!x.runBad, !!y.runBad],
      text: sp(`${nm}：${say}`)
    });
  }
  for (const id in b.s.shifts)
    if (
      !a.s.shifts[id]
      || JSON.stringify(a.shift[id]) !== JSON.stringify(b.shift[id])
      || !!a.s.shifts[id].released !== !!b.s.shifts[id].released
    ) out.shifts.push(id);
  const f = out.targets.filter(t => t.forecast[0] !== t.forecast[1] && t.forecast[0]),
    clash = B.uniq(out.people.filter(p => p.over[1] > p.over[0] && p.leave).map(p => p.name)),
    worse = B.uniq(out.people.filter(p => p.over[1] > p.over[0]).map(p => p.name)).filter(n => !clash.includes(n)),
    ok = B.uniq(out.people.filter(p => p.over[0] && !p.over[1]).map(p => p.name)).filter(n => !worse.includes(n)),
    tight = worse.length ? [] : B.uniq(out.groups.filter(p => p.over[1] > p.over[0]).map(p => p.name));
  // 动到的班次上，有工作还没估的目标算不出日子，不能跟着说“不变”
  const why = (t: State['targets'][Id]) => {
      const l = b.codeIn(t) ? [] : b.work(t.id);
      return b.codeIn(t) ? ''
        : !b.split(t.id) ? `${Z.bare(t.id)}，`
        : l.some(b.loose) ? '待分工，'
        : l.some(k => isOpen(k) && b.task[k.id].noPd) ? '工作量待估，'
        : '';
    },
    blank = B.list(b.s.targets).filter(t => b.live(t) && t.plan && out.shifts.includes(t.plan) && (!b.target[t.id].forecast || why(t))),
    whys = B.uniq(blank.map(why)),
    dark = blank.length ? `${Z.join(blank.map(t => Z.target(t.id)), 2)}${whys.length === 1 ? whys[0] : ''}暂无法计算预计班次` : '';
  const empty = !Object.values(out).some(l => l.length);
  const line = sp(
    [
      f.length === 1 ? `${f[0].name}的预计班次 ${f[0].forecastText}` : f.length ? `${f.length} 个交付目标的预计班次有变化` : '',
      dark,
      clash.length ? `${F(clash)}请假期间有工作安排` : '',
      worse.length ? `${F(worse)}负载超限` : '',
      tight.length ? `${tight.join('、')}人力不足` : '',
      out.shared.some(g => g.lack[1] > g.lack[0]) ? `${B.uniq(out.shared.filter(g => g.lack[1] > g.lack[0]).flatMap(g => g.groups)).map(Z.group).join('、')}共用人员需要协调` : '',
      ok.length ? `${F(ok)}负载不再超限` : ''
    ]
      .filter(Boolean)
      .join('；')
      || (empty ? '其他安排不变' : '交付目标的预计班次不变，人力充足')
  );
  return { ...out, empty, line };
};
const F = (a: string[]) => (a.length > 3 ? `${a.slice(0, 3).join('、')}等 ${a.length} 人` : a.join('、'));

/* ---------- 预览和保存共用 ---------- */
// 通知说的事，对应他工作台上的哪一条
const sameThing = (c: Calc, a: Link | null | undefined, b: Link | null | undefined): boolean => {
  if (!a || !b || !('kind' in a) || !('kind' in b)) return false;
  if (a.kind === b.kind && a.id === b.id) return true;
  const { tasks, targets } = c.s;
  const demand = (o: { kind: string; id: Id }) => (
    o.kind === 'demand' ? o.id
      : o.kind === 'target' && targets[o.id] ? c.demandOf(o.id).id
      : o.kind === 'task' && tasks[o.id] ? tasks[o.id].demandId
      : null
  );
  if ([a, b].some(o => o.kind === 'demand')) return !!demand(a) && demand(a) === demand(b);
  const g = [a, b].find(o => o.kind === 'target'), k = [a, b].find(o => o.kind === 'task');
  return !!g && !!k && !!tasks[k.id] && tasks[k.id].serves.includes(g.id);
};
// 不是组长的人动了组里的任务：改了什么，现在来不来得及。TOUCH 以外的操作自己会告诉组长
// 改一列火车的班次、部件版本、常用部件、管理人：告诉这一列其余的管理人。刚加进来的另有一句，不重复
const SHARE = ['train.edit', 'train.scope', 'shift.add', 'shift.many', 'shift.patch', 'shift.edit', 'shift.remove', 'version.map', 'ver.settle'];
const shared = (c: Calc, c1: Calc, S1: Say, me: Person, logs: LogLine[]) => {
  const ls = logs.filter(l => ['train', 'shift'].includes(l.kind)), l = ls.find(l => l.kind === 'train') || ls[0];
  if (!l) return null;
  const a = c.shift[l.objId],
    b = c1.shift[l.objId],
    tid = l.kind === 'train' ? l.objId : (c1.s.shifts[l.objId] || c.s.shifts[l.objId]).trainId,
    was = mgrs(c.s, [tid]);
  // 一句只用一个冒号：“开发经理甲调整了火车 B 的 3 月班：封版日 3 月 19 日 → 3 月 18 日”
  const T = S1.train(tid),
    day = (n: string, k: 'seal' | 'release') => a && b && a[k] !== b[k] && `${n} ${S1.date(a[k])} → ${S1.date(b[k])}`,
    days = [day('封版日', 'seal'), day('发布日', 'release')].filter(Boolean).join('；');
  const did = l.text.replace(/^编辑火车/, `调整了${T}`)
    .replace(/^调整常用部件/, `调整了${T}的常用部件`)
    .replace(/^调整 (.+?) ?的(部件(?:版本)?)/, `调整了${T}的 $1$2`)
    .replace(/^(编辑|新增|删除)(补丁)?班次 /, (_, v: string, q?: string) => `${v === '编辑' ? '调整' : v}了${T}的${q ? '补丁班次' : ''} `);
  return {
    ids: mgrs(c1.s, [tid]).filter(i => was.includes(i)),
    text: S1.sp(`${S1.person(me.id)}${did}${days && (did.includes('：') ? '；' : '：')}${days}`)
  };
};
// 共管的火车排了期、定了上车、点了发布：待办会从别的管理人那里自己消失，告诉他是谁办的。
// 一次操作一人一句；about 是这句已经说到的目标，不再另说它预计怎么变
const handled = (c: Calc, c1: Calc, S1: Say, me: Person, x: Run<object>): { ids: Id[]; text: string; about: Id[] }[] => {
  const { type } = x, p = seen(x.p);
  const M = (i: Id) => mgrs(c1.s, [i]),
    who = S1.person(me.id),
    k = B.pick(c1.s.shifts, p.shiftId),
    about = (p.items || []).flatMap(i => i.targetId || []);
  if (type === 'shift.board' && k) return [{ ids: M(k.trainId), text: `${who}${x.title}`, about }];   // 标题都以“已”开头，直接接在人名后面
  if (type === 'shift.release' && k) return [{ ids: M(k.trainId), text: `${who}已确认发布：${S1.shift(k.id)}`, about }];
  if (type !== 'plan.set') return [];
  const l = B.uniq(about).map(i => c1.s.targets[i]).filter(t => t && t.plan !== c.s.targets[t.id].plan);
  return B.uniq(l.flatMap(t => M(t.trainId))).map(i => {
    const mine = l.filter(t => M(t.trainId).includes(i)),
      t = mine[0],
      was = c.s.targets[t.id].plan,
      nm = S1.join(mine.map(t => S1.target(t.id)), 2),
      at = B.uniq(mine.map(t => t.plan));
    const did = mine.length > 1 ? (at.length === 1 && at[0] ? `排期：${nm}，计划${S1.shift(at[0])}` : `调整计划：${nm}`)
      : !t.plan ? `取消排期：${nm}`
      : was ? `调整计划：${nm}，${S1.no(was)} → ${S1.no(t.plan)}`
      : `排期：${nm}，计划 ${S1.no(t.plan)}`;
    return { ids: [i], about, text: `${who}已${did}` };
  });
};
const TOUCH = ['task.assign', 'task.assignMany', 'task.ratio', 'task.swap', 'task.crew', 'task.split', 'task.replan'];
const touched = (c: Calc, c1: Calc, S: Say, id: Id): string => {
  const a = c.s.tasks[id],
    b = c1.s.tasks[id],
    add = b.people.filter(i => !a.people.includes(i)),
    del = a.people.filter(i => !b.people.includes(i)),
    nm = `调整任务：${S.task(id)}`,
    late = (k: Calc, l: Task[]) => l.flatMap(t => k.needsOf(t)).filter(w => w.ok === false),
    now = (b.splitTo || [id]).map(i => c1.s.tasks[i]);
  const did = [
    b.splitTo ? `拆分为 ${b.splitTo.length} 项`
      : a.state === '等分配' ? `分配给${S.who(b)}`
      : add.length && del.length ? `由${S.people(del)}改为${S.people(add)}`
      : add.length ? `增加${S.people(add)}`
      : del.length ? `移出${S.people(del)}`
      : a.count !== b.count ? `人数改为 ${b.count} 人`
      : '',
    a.state !== '等分配' && !b.splitTo && (a.ratio !== b.ratio || JSON.stringify(a.ratios || {}) !== JSON.stringify(b.ratios || {}) ? S.pace(b).replace(/^每天投入/, '每天投入改为') : ''),
    !b.splitTo && a.pd !== b.pd && a.pd ? `工作量改为 ${B.num(b.pd)} 人天` : '',
    a.state !== '等分配' && a.startOn !== b.startOn && b.startOn ? `开始日期改为 ${S.date(b.startOn)}` : '',
    a.plan && b.plan && a.plan.end !== b.plan.end && a.state !== '等分配' ? `计划完成日改为 ${S.date(b.plan.end)}` : ''
  ]
    .filter(Boolean)
    .slice(0, 2);
  const bad = late(c1, now),
    fit = bad.length
      ? S.late(bad[0], now.find(t => c1.needsOf(t).some(w => w.ok === false && w.targetId === bad[0].targetId && w.late === bad[0].late)))
      : now.some(t => c1.needsOf(t).some(w => w.ok && w.unsure)) ? '暂可按期就绪'
      : late(c, [a]).length ? '已可按期就绪'
      : now.some(t => c1.needsOf(t).some(w => w.ok)) ? '可按期就绪'
      : '';
  return did.length ? [`${nm}`, ...did, fit].filter(Boolean).join('，') : '';
};
// 同一件事告诉了几个人，一个人办了就行：合成一句，不写成两个人都要办
const anyOf = (l: string[]) => (
  l.length > 2 ? l.join('、')
    : l[0].slice(0, -1) === l[1].slice(0, -1) ? `${l[0]}或${l[1].slice(-1)}`
    : `${l[0]}或${l[1]}`
);
/** 这次要告诉一个人的话，合成一条 */
interface Letter {
  /** 说了哪几件事。合成一条时照 rank 排：-1 可以分配了，0 预计延期，1 负载超出，3 其余（F-59） */
  texts: { t: string; rank: number }[];
  /** 点开去哪里：有要接着办的就去办的地方，没有就去最先说的那件事，也就是这次改的东西（H-47） */
  link: Link | null;
  /** 要接着办的那一句；没有要办的是空串 */
  next: string;
  does: string[];
  /** 对应他工作台上的哪一条 */
  todo?: string;
}
/** 首页上要办的几条，一件不折 */
export const homeFor = (c: Calc, id: Id): Item[] => seeAs(c, c.s.people[id], () => q.home(id, true));
function simulate(type: string, payload: unknown, me: Person | null, final = false): Sim {
  const s0 = stateNow(), c = calc(s0), S = sayer(c), can = canBy(c, type, payload, me);
  if (!can.ok) return { ok: false, errors: [{ field: can.field || null, text: can.reason }], warnings: [], needReason: '' };
  const d = defs[type], p = B.clone(take(s0, d, payload).p);
  const said = d.check ? d.check(c, p, S, me) : {},
    words = (l: readonly (string | null | undefined | false)[] = []) => l.flatMap(t => (t ? S.sp(t) : []));
  const chk = {
    errors: (said.errors || []).flatMap((e): FieldError[] => (e ? [{ field: e.field, text: S.sp(e.text), ...e.soft ? { soft: true } : {} }] : [])),
    warnings: words(said.warnings),
    needReason: said.needReason || ''
  };
  // byRow 的 check 漏了一行也不放过去
  if (d.byRow && !chk.errors.length) chk.errors = foreign(c, d, p, me).ids.map(i => ({ field: null, text: notMine(c.s, me, i) }));
  // 操作自己没说到的：该填的空着，或者超出范围
  const rest = d.in && !chk.errors.length ? restAll(d.in, p) : null;
  if (rest) chk.errors = [rest];
  if (chk.errors.length) return { ...chk, ok: false, extra: d.extra ? d.extra(c, p, S, null, me) : {} };

  const s = B.clone(s0),
    tells = new Map<Id, Letter>(),
    lines: { t: string; rank: number }[] = [],
    later: ((c: Calc, S: Say) => void)[] = [],
    had = (now().logs || []).length,
    logs: LogLine[] = [],
    notices: Notice[] = [];
  // 同一次操作发给同一个人的合成一条
  const put = (ids: Parameters<Run['tell']>[0], text: Parameters<Run['tell']>[1], link: Link | null, next: string, rank: number) => {
    for (const id of B.uniq([ids].flat()))
      if (id && s.people[id]) {
        const m: Letter = tells.get(id) || { texts: [], link, next: '', does: [] }, t = S.sp(text);
        if (!m.texts.some(q => q.t === t)) m.texts.push({ t, rank });
        if (!m.next && (next || rank < 0)) m.link = link;
        if (next) m.next ||= t;
        if (next && !m.does.includes(next)) m.does.push(next);
        tells.set(id, m);
      }
  };
  const x: Run<Full<Fields>> = {
    type, s, c, S, p, me,
    by: me ? me.id : null,
    today: s.today,
    reason: (p.reason || (d.why ? d.why(p) : '') || '').trim(),
    title: '',
    link: null,
    focus: [],
    id: k => `${k}${++s.seq}`,
    // 越要紧数越小：0 这次改的，3 顺带改的，9 说明性的放最后
    line: (t, rank = 0) => {
      if (t) lines.push({ t: S.sp(t), rank });
    },
    // text 是发给对方的原话；next 写他接下来办什么（第三人称，前面会加上名字，别用数字开头）
    tell: (ids, text, link = null, next = '') => put(ids, text, link, next, 3),
    log: (kind, objId, text, o = {}) => logs.push(
      Object.assign(
        {
          id: `L${had + logs.length + 1}`,
          on: s.today,
          by: me ? me.id : null,
          type, kind, objId,
          demandId: null,
          text: S.sp(text),
          reason: x.reason,
          from: '看板'
        },
        o
      )
    ),
    after: f => {
      later.push(f);
    },
    told: [],                                                 // 操作自己已经逐条说过的任务，后面不再说一遍
    act: null,                                                // 回执上的一个按钮：{label, to}，to 是去处或者 {type, payload}
    also: [],                                                 // 回执“接下来”里不是发给某个人、只是说明归谁的话
  };
  const did = d.run(x);
  if (later.length) {
    const m = calcFresh(s);
    later.forEach(f => f(m, sayer(m)));
  }
  ver.keep(c.s, s);
  const c1 = calcFresh(s), S1 = sayer(c1), impact = diff(c, c1);
  // 有人或组比原来超得更多：要写原因
  const mineOnly = d.loadOf && d.loadOf(x),
    grew = d.load ? [...impact.people, ...impact.groups].filter(g => g.over[1] > g.over[0]) : [],
    worse = mineOnly ? grew.filter(g => mineOnly.includes(g.id)) : grew;
  if (mineOnly)
    chk.warnings.push(
      ...grew
        .filter(g => !worse.includes(g) && impact.people.includes(g))
        .slice(0, 3)
        .map(g => `${g.text}，保存后通知${S1.people(headsOfPerson(s, g.id))}`)
    );
  // 排到请假那几天，和排得超出，分开说
  const off = worse.filter(g => g.leave), much = worse.length > off.length;
  const why = [
    off.length > 2 ? `${F(B.uniq(off.map(g => g.name)))}在此期间请假`
      : off.length ? `${off.map(g => `${g.name}在 ${S1.range(g.from, g.to)}`).join('、')}请假`
      : '',
    much && (off.length ? '另有人员负载超限' : '负载将超出上限')
  ]
    .filter(Boolean)
    .join('，');
  if (worse.length) {
    chk.needReason = chk.needReason || S1.sp(`${why}，请填写原因`);
    chk.warnings.push(...worse.slice(0, 4).map(g => g.text));
  }
  // 没超个人上限、只是占了别的组预留要用的：说清影响谁，不拦
  chk.warnings.push(...impact.shared.filter(g => g.lack[1] > g.lack[0]).slice(0, 3).map(g => g.text));
  const forceText = worse.length ? `仍然安排（${[off.length && '请假期间', much && '超出上限'].filter(Boolean).join('，')}）` : '';
  // 这个操作自己的结论（逐条排不排得下、还差几人天）
  const { warnings: tips = [], needReason: ask = '', ...extra } = d.extra ? d.extra(c, p, S, { c: c1, S: S1, x, did }, me) : {};
  chk.warnings.push(...words(tips));
  // 试算以后才看得出要写原因的（预计班次因此推迟）
  chk.needReason ||= S1.sp(ask);
  const missing = chk.needReason && !x.reason ? [{ field: 'reason', text: chk.needReason }] : [];
  // 由计算推出来的变化，接在操作自己写的几句后面
  for (const t of impact.targets)
    if (t.forecastText && t.forecast[0] && !(t.planText && t.forecast[1] === t.plan[1]))
      lines.push({ t: S1.sp(`${t.name}：预计 ${t.forecastText}${t.better && ['赶得上', '没有 RR'].includes(t.fit[1]) ? '，可按期交付' : ''}`), rank: 2 });
  // 谁不再超出、谁变成超出，紧跟在这次改的事后面。写了组里的人就不再写组；几个组都变的全列，缺人的在前（D-99、F-13）
  const turned = (a: LoadMove[]) => a.filter(g => !!g.over[0] !== !!g.over[1] || g.over[1] > g.over[0]),
    over = turned(impact.people),
    told = new Set(over.flatMap(g => groupsOn(s.people[g.id], s.today))),
    hit = turned(impact.groups),
    short = hit.filter(g => !told.has(g.id)).sort(B.by(g => -g.over[1]));
  for (const g of [...over.slice(0, 5), ...short]) lines.push({ t: g.text, rank: 1 });
  for (const g of impact.shared.slice(0, 5)) lines.push({ t: g.text, rank: 1 });
  // 按人数的组没有个人可看，不缺人的也写，排在缺人的后面
  const calm = impact.groups.filter(g => s.groups[g.id]?.mode === '人数' && !hit.includes(g)),
    asked = impact.people.filter(g => x.focus.includes(g.id) && !over.includes(g));
  for (const g of [...calm.slice(0, 5), ...asked.slice(0, 5)]) lines.push({ t: g.text, rank: 4 });
  for (const n of impact.needs)
    if (!(x.told || []).includes(n.id) && (n.must[0] !== n.must[1] || n.planBad[0] !== n.planBad[1] || n.runBad[0] !== n.runBad[1]))
      lines.push({ t: n.text, rank: n.planBad[0] !== n.planBad[1] || n.runBad[0] !== n.runBad[1] ? 2 : 4 });
  const changes = B.uniq(lines.sort((a, b) => a.rank - b.rank).map(l => l.t));
  // 自动通知：预计变了告诉提出人和开发经理（inside：还在组里商量的，不惊动产品）；新出现的依赖冲突告诉上游；新超出的告诉组长
  const quiet = d.quiet || me === null;
  const tellMgr = me ? handled(c, c1, S1, me, x) : [],
    knows = (i: Id, tid: Id) => tellMgr.some(q => q.ids.includes(i) && q.about.includes(tid));
  for (const q of tellMgr) x.tell(q.ids, q.text, x.link);
  if (!quiet) {
    for (const t of impact.targets)
      if (t.forecastText && t.forecast[0] && !t.isNew && !(t.planText && t.forecast[1] === t.plan[1]))
        put(
          [d.inside ? null : c1.demandOf(t.id).by, ...mgrs(s, [s.targets[t.id].trainId]).filter(i => !knows(i, t.id))],
          `预计班次变化：${t.name}，${t.forecastText}`,
          { kind: 'target', id: t.id }, '', t.better ? 3 : 0
        );
    for (const n of impact.needs)
      if ((n.planBad[1] && !n.planBad[0]) || (n.runBad[1] && !n.runBad[0])) {
        const t = s.tasks[n.id];
        put([t.ownerId, ...headsTold(s, t.groupId)], n.text, { kind: 'task', id: n.id }, '', 0);
      }
    // 前面提前了：接了还没定人、答的赶不上的，告诉那个组长可以改日子了
    const was = new Map(early(c).map(q => [q.taskId, q.on]));
    for (const q of early(c1))
      if (was.get(q.taskId) !== q.on)
        x.tell(
          headsTold(s, q.groupId), q.text,
          { kind: 'task', id: q.taskId },
          `确认“${S1.task(q.taskId)}”是否改为 ${S1.date(q.on)}就绪`
        );
    // 点过去就是超出的那几天（H-49）。组里有人超出的写人，按人数的组、还没定人的写组
    const heavy = impact.people.filter(g => g.over[1] > g.over[0]), full = B.uniq(heavy.flatMap(g => groupsOn(s.people[g.id], s.today)));
    for (const { id, from, text } of heavy)
      put(headsOfPerson(s, id), text, { page: 'team/person', params: { id, from } }, '', 1);
    for (const { id, from, text, over: [old, now] } of impact.groups)
      if (now > old && !full.includes(id)) put(headsTold(s, id), text, { page: 'team', params: { group: id, from } }, '', 1);
    for (const g of impact.shared) if (g.lack[1] > g.lack[0])
      for (const id of g.groups) put(headsTold(s, id), g.text, { page: 'team', params: { group: id, from: g.from } }, '', 1);
    // 接了还没定人、原来算不出日子的，现在算得出了：一个组、一条需求合成一条，每条任务只说一次
    const can = new Map<string, Task[]>(), front = (t: Task) => B.pick(s.tasks, S.noDate(c.s.tasks[t.id]));
    for (const t of B.list(s.tasks))
      if (
        c.s.tasks[t.id]
        && t.groupId
        && !t.canOn
        && S1.hand(t).code === '等定人'
        && S.noDate(c.s.tasks[t.id])
        && !S1.noDate(t)
        && c1.task[t.id].end
      ) B.ensure(can, `${t.groupId}:${t.demandId}`, () => []).push(t);
    for (const [k, l] of can) {
      const t = l[0],
        who = headsTold(s, t.groupId),
        one = l.length === 1,
        k0 = c.s.tasks[S.noDate(c.s.tasks[t.id])!],            // 上面挑的就是原来被它卡住的
        from = B.uniq(l.map(q => S.ahead(c.s.tasks[q.id]))),
        off = l.every(q => front(q)?.state === '已取消'),
        all = !B.list(s.tasks).some(
          q => q.groupId === t.groupId && q.demandId === t.demandId && q.phase === t.phase && q.state === '等分配' && S1.noDate(q)
        );
      const man = S1.assign(t.groupId),
        nm = `“${s.demands[t.demandId]?.name || t.name}”`,
        n = one ? S1.task(t.id) : `${l.length} 项${t.phase}任务`,
        text = S1.sp(
          off ? `${nm}的前序任务已取消，可为 ${n}${man}`
            : one ? `前序任务“${k0.demandId === t.demandId ? S.task(k0.id) : S.taskFull(k0.id)}”已确定就绪日，可为“${n}”${man}`
            : all && from.length === 1 && k0.phase === from[0] ? `${nm}的${from[0]}已确定就绪日，可为 ${n}${man}`
            : `${from.join('、')}已确定就绪日，可为${nm}的 ${n}${man}`
        );
      for (const q of l) q.canOn = s.today;
      put(who, text, { page: 'team', params: { group: t.groupId || '', work: 'staff', reply: l.map(q => q.id).join(',') } }, '', -1);
      for (const i of who) {
        const m = tells.get(i);
        if (m && !m.next) m.todo = `assign|assign:${k}`;
      }
    }
  }
  if (me && TOUCH.includes(type))
    for (const id of B.uniq([seen(p).taskId, ...(seen(p).items || []).map(i => i.taskId)])) {
      const t = B.pick(c.s.tasks, id) && B.pick(s.tasks, id),
        g = t ? headsTold(s, t.groupId).filter(i => i !== me.id) : [],
        text = t && g.length ? touched(c, c1, S1, t.id) : '';
      if (t && text) x.tell(g, `${S1.person(me.id)}${text}`, { kind: 'task', id: t.id });
    }
  if (me && SHARE.includes(type)) {
    const q = shared(c, c1, S1, me, logs);
    if (q) x.tell(q.ids, q.text, x.link);
  }
  // 自己办的不给自己发通知；要自己接着办的，回执里照样写（H-45）
  const own = me && tells.get(me.id);
  if (me) tells.delete(me.id);
  for (const [to, m] of tells) {
    const l = m.texts.sort(B.by('rank')), link = m.link;
    notices.push({
      id: `M${++s.seq}`,
      to,
      on: s.today,
      by: me ? me.id : null,
      text: m.next || l[0].t,
      lines: l.map(q => q.t),
      link,
      // 说的是哪条任务晚了，不晚了就算看过
      late: link && 'kind' in link && link.kind === 'task' && l.some(q => /晚 \d+ 天|晚于[^，；。]*截止日[^；。]*\d+ 天/.test(q.t)) ? link.id : null,
      read: false
    });
  }
  if (final)
    for (const [to, m] of tells)
      if (m.todo && !m.next && homeFor(c1, to).some(i => `${i.code}|${i.id}` === m.todo))
        for (const n of notices.filter(n => n.to === to).slice(-1)) n.todo = m.todo;
  const all = new Map(tells);
  if (me && own?.next && !x.also.some(n => n.personId === me.id)) all.set(me.id, own);
  // 首页上没有这一条的，不写进“接下来”。预览也要核对，不然比保存以后多一句
  for (const [to, m] of all)
    if (m.next) {
      const l = m.link,
        has = (i: Item, id: Id) => (i.act?.payload as { taskIds?: Id[] } | undefined)?.taskIds?.includes(id),
        i = homeFor(c1, to).find(i => (
          l && 'page' in l
            ? l.page === 'demand' && i.code === 'split'
            : sameThing(c1, i.to, l) || (l?.kind === 'task' && has(i, l.id))
        )),
        n = notices.find(n => n.to === to && n.text === m.next && !n.todo && n.on === s.today && !n.read);
      if (!i) m.next = '';
      else if (n) n.todo = `${i.code}|${i.id}`;
    }
  // 同一句、去同一处的几个人归到一起
  const same = new Map<string, { m: Letter; ids: Id[] }>();
  for (const [i, m] of all) if (m.next) B.ensure(same, `${m.does[0]}|${JSON.stringify(m.link)}`, () => ({ m, ids: [] })).ids.push(i);
  // 几个人各办各的、办的是同一件事：合成一条，不只点前两位
  const each = new Map<string, { m: Letter; ls: Id[][] }>();
  for (const { m, ids } of same.values())
    B.ensure(each, ids.length === 1 && m.does.length === 1 ? m.does[0] : ids.join(), () => ({ m, ls: [] })).ls.push(ids);
  // 自己的事排最前，写“你”
  const mineFirst = (l: Id[]) => l.sort(B.by(i => i !== me?.id)), nm = (i: Id) => (i === me?.id ? '你' : S1.person(i));
  const notified = [...tells.keys()], next: Next[] = [...each.values()]
    .map(({ m, ls }): Next => {
      if (ls.length > 1) {
        const l = mineFirst(ls.flat()),
          name = l.length > 3
            ? `${l.length} ${l.every(i => ledBy(s, i).length) ? '位组长' : '人'}`
            : l.map(nm).join('、');
        return { personId: l[0], personIds: l, name, text: m.next, say: S1.sp(`${name}需分别${m.does[0]}`) };
      }
      const l = mineFirst(ls[0]),
        one = l.length === 1,
        name = one ? nm(l[0]) : anyOf(l.map(nm)),
        n = m.does.length - 1;
      return {
        personId: l[0],
        personIds: l,
        name,
        text: m.next,
        say: S1.sp(
          one ? `${name}需${m.does[0]}${n ? `，另有 ${n} 项` : ''}`
            : l.length === 2 ? `${name}需${m.does[0]}，由一人处理即可`
            : `${/分工$/.test(m.does[0]) ? 'SE 需' : ''}${m.does[0]}（${name}中任一人处理即可）`
        )
      };
    })
    .concat(x.also)
    .map(n => (
      me && n.personId === me.id && n.say.startsWith(me.name)
        ? Object.assign({}, n, { name: '你', say: S1.sp(`你${n.say.slice(me.name.length).trim()}`) })
        : n
    ))
    .sort(B.by(n => !n.name.startsWith('你')));
  return {
    ok: true,
    extra: x.brief ? { ...extra, brief: x.brief } : extra,
    errors: missing,
    warnings: B.uniq(chk.warnings),
    needReason: chk.needReason,
    force: worse.length > 0,
    forceText, impact, changes,
    notify: notified.map(i => ({ id: i, name: S1.person(i) })),
    state: s,
    calc: c1,
    logs, notices,
    edits: x.edits, again: x.again,
    receipt: {
      id: `R${s.seq}`,
      type,
      title: S1.sp(x.title),
      tone: x.tone || 'ok',
      act: x.act,
      ...(x.act2 && { act2: x.act2 }),
      ...(x.toCheck?.length && !src.barred('ver.check') && { toCheck: x.toCheck }),
      ...(x.left?.length && { left: x.left }),
      changes, next, notified,
      notifiedText: notified.length ? S1.sp(`已通知：${S1.people(notified)}`) : '',
      impact,
      on: s.today,
      link: x.link
    }
  };
}

const me = () => meNow();
export const act: Act = {
  types: new Proxy({}, {
    get: (_, k) => {
      const d = typeof k === 'string' ? B.pick(defs, k) : undefined;
      return d && { name: typeof d.name === 'function' ? k : d.name, need: d.need };
    },
    ownKeys: () => Object.keys(defs),
    getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true })
  }),
  name: (type, p) => val(defs[type].name, calc(stateNow()), take(stateNow(), defs[type], p).p),
  can: (type, p) => canBy(calc(stateNow()), type, p, me()),
  form: (type, raw) => {
    const c = calc(stateNow()), S = sayer(c), d = defs[type], got = take(c.s, d, raw);
    // 某一格填得不对，不耽误打开：去掉那一格照样给
    const { p } = got;
    // 抽屉开着时数据被重置、东西没了：不报错，说清为什么办不了。能办却出错的照样抛出来
    let f: FormOf<object, object>;
    try {
      if (got.gone) throw new Error(GONE);
      f = d.form ? d.form(c, B.clone(p), S, me()) : {};
    } catch (e) {
      const k = canBy(c, type, p, me());
      if (k.ok) throw e;
      let title = '';
      try {
        title = val(d.name, c, p);
      } catch (_) {
        /* 名字也要靠那条数据 */
      }
      return { title: S.sp(title || '暂时无法操作'), now: [k.reason], vals: Object.assign({}, p), opts: {}, note: '' };
    }
    return {
      title: S.sp(f.title || val(d.name, c, p)),
      now: (f.now || []).flatMap(t => (t ? S.sp(t) : [])),
      vals: Object.assign({}, p, f.vals),
      opts: f.opts || {},
      note: S.sp(f.note || '')
    };
  },
  preview: (type, p) => {
    const r = simulate(type, p, me()), { ok, errors, warnings, needReason } = r;
    return r.ok
      ? {
        ...r.extra, ok, errors, warnings, needReason,
        force: r.force,
        forceText: r.forceText,
        impact: r.impact,
        changes: r.changes,
        // 办完以后自己还要接着办的，办以前就写出来（H-45）
        own: r.receipt.next.filter(n => n.name.startsWith('你')).map(n => n.say),
        notify: r.notify,
        title: r.receipt.title
      }
      : { ...r.extra, ok, errors, warnings, needReason, force: false, forceText: '', impact: null, changes: [], notify: [], title: '' };
  },
};
/** 页面上的一个按钮 */
export interface Btn {
  type: string;
  payload: object;
  label: string;
  ok: boolean;
  /** 为什么不能办 */
  reason: string;
  need: number;
  primary: boolean;
  once?: boolean;
}
// 按钮：能办的给出来，不能办的带原因
// once：不用填什么，点一下就办
export const btn = (c: Calc, me: Person | null, type: string, payload: object = {}, more: Partial<Btn> = {}): Btn => {
  const k = canBy(c, type, payload, me), d = defs[type], { p } = take(c.s, d, payload);
  return {
    type,
    payload,
    label: val(d.name, c, p),
    ok: k.ok,
    reason: k.reason,
    need: k.need,
    primary: false,
    ...(val(d.once, c, p) ? { once: true } : {}),
    ...more
  };
};
// 常用检查
export const V = {
  pos: (v: unknown, field: string, text: string, max = 999): FieldError | null => (
    typeof v !== 'number' || !(v > 0) || !isFinite(v) ? { field, text } : v > max ? { field, text: `最多填写 ${max}，超出请拆分` } : null
  ),
  ratio: (v: unknown, field = 'ratio'): FieldError | null => (B.isNum(v, 5, 100) ? null : { field, text: '每天投入须在 5%～100% 之间' }),
  /** was：原来写的。早就有的长名字，不改就不拦 */
  text: (v: unknown, field: string, text: string, max?: number, was?: string | null): FieldError | null => (
    typeof v !== 'string' || !v.trim() ? { field, text }
      : max && v.trim().length > max && v.trim() !== was?.trim() ? { field, text: `最多 ${max} 个字，当前 ${v.trim().length} 个` }
      : null
  ),
  date: (v: unknown, field: string, text = '日期无效，请重新选择'): FieldError | null => (B.isDate(v) && v > '2020' ? null : { field, text }),
};

export { LEVEL, cbLevels as levels, byRole, simulate };
