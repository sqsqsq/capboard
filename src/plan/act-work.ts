// 分工、接单、请组里再看看：SE 把一条需求分到各组，组长各答各的，对不上的开发经理协调。
// 接单挂在任务上：一份共用工作只有一条任务，自然只接一次。接单不占人，不动正式计划。
import * as B from './base.ts';
import { meNow, stateNow } from './ctx.ts';
import { day, fill, flag, id, list, must, num, obj, text, word } from './fields.ts';
import { def } from './registry.ts';
import { calcWith, isOpen } from './calc.ts';
import { byTrain, sayer, sp, testOrder } from './say.ts';
import { ver as cbVer } from './source.ts';
import { V, act, assigner, btn, headsTold, levelOf, linksAll, mgrs, runs as cbRuns, standsFor } from './act.ts';
import { headsOf, isHead, ledBy } from './crew.ts';
import { handFor, taken } from './part.ts';
import type { In } from './fields.ts';
import type { Args, Full } from './registry.ts';
import type { TaskDates, Trial, Want } from './calc.ts';
import type {
  Ask, Calc, Content, Day, Demand, FieldError, Group, Id, Link, Need, Person, Phase, Reply, Run, Say, State, Target, Task
} from './types.ts';
import { candidates as cbCandidates, kit, maybeOf } from './act-team.ts';

export const KIND: Record<Phase, string> = { 设计: 'SE', 开发: '开发', 测试: '测试', 配合测试: '开发', 返修: '开发' }, PH: Phase[] = ['设计', '开发', '测试', '配合测试'];
const link = (id: Id): Link => ({ kind: 'task', id }),
  dl = (id: Id): Link => ({ kind: 'demand', id }),
  trainsOf = (s: State, t: Task): Id[] => B.uniq(t.serves.map(i => s.targets[i]).filter(g => g && !g.withdrawn).map(g => g.trainId));
/** 任务编号按负责组分开；没有组的不算 */
const groupBy = (ids: Id[], of: (id: Id) => Id | null) => {
  const m: Record<Id, Id[]> = {};
  for (const id of ids) {
    const g = of(id);
    if (g) (m[g] = m[g] || []).push(id);
  }
  return m;
};
const started = (t: Task) => !['等分配', '等开始'].includes(t.state);

/** 一条空的任务 */
const BLANK: Task = {
  id: '',
  demandId: '',
  phase: '开发',
  name: '',
  groupId: null,
  people: [],
  count: 0,
  ratio: 100,
  ownerId: null,
  pd: 0,
  left: 0,
  leftFrom: null,
  startOn: null,
  startedOn: null,
  doneOn: null,
  state: '等分配',
  after: [],
  serves: [],
  componentId: null,
  versionId: null,
  scope: '',
  needBy: null,
  refPd: null,
  reply: null,
  asks: [],
  sentOn: null,
  srNo: null,
  arNos: [],
  plan: null,
  firstPlan: null,
  plans: [],
  segs: [],
  suggest: null,
  fixOf: null,
  reason: '',
  by: null,
  on: ''
};
// 新建一条任务只有这一处：分工、平台带来的建议安排都用它。reply 为 null 就是等组长接单
export const newTask = (x: Pick<Run, 's' | 'id' | 'by' | 'today'>, o: Partial<Task> & { demandId: Id }): Id => {
  const id = x.id('K');
  x.s.tasks[id] = { ...B.clone(BLANK), id, by: x.by, on: x.today, ...o };
  waitToo(x.s, x.s.tasks[id]);
  return id;
};
/** 这种依赖挡住哪一类任务；“测试通过”“正式发布”只看日期，不挡任务 */
export const HOLDS: Record<Need['cond'], Phase | null> = { 设计完成: '开发', 接口可联调: '测试', 测试通过: null, 正式发布: null };
// 先写了依赖、后来才分出来的任务也要等上游（X-09）。只挑了其中几条来等的，新来的不替人挑
const waitToo = (s: State, t: Task) => {
  for (const n of B.list(s.needs)) {
    const hit = (k: Task) => k.phase === HOLDS[n.cond] && k.serves.some(i => n.downTargetIds.includes(i));
    if (hit(t) && B.list(s.tasks).every(k => k === t || !hit(k) || !['等分配', '等开始'].includes(k.state) || n.blockTaskIds.includes(k.id)))
      n.blockTaskIds.push(t.id);
  }
};

/** 分工的一行。建议新加的（NewRow）这几格一定有 */
type Row = In<typeof ROW>;
type NewRow = Row & { contentId: Id; phase: Phase; targetIds: Id[]; picks: Id[]; name: string };
/** 已经有的一份工作：任务，或者抽屉里摆着、还没存的一行 */
type Mine = Task | Row;
const to = (q: Mine): Id[] => ('serves' in q ? q.serves : q.targetIds) || [];
/** 要开发的一个部件：给哪几个目标做，是不是早就有开发任务了 */
interface Dev { id: Id | null; at: Id[]; old: boolean }

/* ---------- 部件、默认组、这一班带什么 ---------- */
const groupsOf = (s: State, id: Id, kind: string): Id[] => {
  const k = s.components[id];
  return k ? (kind === '测试' ? k.testGroups : k.devGroups).filter(g => s.groups[g]?.kind === kind) : [];
};
/** 分工能给这个部件选哪几个组：只有关联过的。一个都没关联也不放开，先待定、请人补上关联；能管关联的人和设计任务不受限 */
export const linkable = (s: State, id: Id | null, kind: string, me: Person | null): Id[] => (
  id && kind !== 'SE' && !linksAll(s, me) ? groupsOf(s, id, kind) : B.list(s.groups).filter(g => g.kind === kind).map(g => g.id)
);
export const unlinked = (s: State, id: Id, g: Pick<Group, 'name' | 'kind'>): string => sp(groupsOf(s, id, g.kind).length
  ? `${g.name}尚未关联${compName(s, id)}。请选择已关联的组，或请开发经理补充关联`
  : `${compName(s, id)}尚未关联${g.kind}组。请先保存为待分工，并请求关联负责组`);
const compsOf = (s: State, shiftId: Id | null): Id[] => B.pick(s.shifts, shiftId)?.maps.map(m => m.componentId) || [];
const verOf = (s: State, shiftId: Id | null, compId: Id | null): Id | null => {
  const m = B.pick(s.shifts, shiftId)?.maps.find(m => m.componentId === compId);
  return m ? m.versionId : null;
};
const liveOf = (c: Calc, contentId: Id): Target[] => c.targetsOf(contentId).filter(c.live);
// 这一列带哪些部件：定了班次看那一班的，没定就看这列火车常用的
const carried = (c: Calc, t: Target): Id[] => {
  const { shiftId } = c.wantShift(t.id);
  return shiftId ? compsOf(c.s, shiftId) : c.s.trains[t.trainId].components || [];
};
const inComp = (c: Calc, ts: Target[], compId: Id) => ts.filter(t => carried(c, t).includes(compId));
const manned = (t: Task) => t.state === '等开始';                  // 组长定了人、还没开工
const compName = (s: State, id: Id | null): string => B.pick(s.components, id)?.name || '';
const verText = (s: State, id: Id | null): string => (
  id && s.versions[id] ? sp(B.verName(compName(s, s.versions[id].componentId), s.versions[id].no)) : ''
);

// 一项内容能选哪些部件：这几列这一班带的、平台上这条需求用到的、已经分过的
const candidates = (c: Calc, d: Demand, k: Content) => {
  const s = c.s, S = sayer(c), ts = liveOf(c, k.id);
  if (!ts.length && !d.noTrain) return [];
  const m = new Map<Id, { from: string[]; on: boolean }>(),
    add = (id: Id, from: string, on: boolean) => {
      if (!s.components[id]) return;
      const o = m.get(id) || { from: [], on: false };
      if (from && !o.from.includes(from)) o.from.push(from);
      o.on = o.on || on;
      m.set(id, o);
    };
  for (const t of B.list(s.tasks))
    if (isOpen(t) && t.componentId && t.serves.some(i => ts.some(g => g.id === i))) add(t.componentId, '已分工', true);
  for (const r of B.list(s.srs))
    if (r.demandId === d.id && r.managed && r.componentId && (!r.contentId || r.contentId === k.id)) add(r.componentId, 'DevOps 中已有', true);
  for (const t of ts) {
    const w = c.wantShift(t.id);
    for (const id of carried(c, t)) add(id, S.sp(w.shiftId ? `${S.shift(w.shiftId, 'short')}包含` : `${s.trains[t.trainId].name}常用`), false);
  }
  if (m.size === 1) for (const o of m.values()) o.on = true;            // 只有一个部件，不用选
  return [...m].map(([id, o]) => {
    const at = inComp(c, ts, id), vs = B.list(s.versions).filter(v => v.componentId === id), q = s.components[id];
    return {
      componentId: id,
      name: q.name,
      project: q.project || '',
      on: o.on,
      from: o.from.join('、'),
      trainIds: B.uniq((at.length ? at : ts).map(t => t.trainId)),
      devGroups: groupsOf(s, id, '开发'),
      testGroups: groupsOf(s, id, '测试'),
      versions: vs.map(v => ({
        versionId: v.id,
        no: v.no,
        text: S.sp(
          B.list(s.shifts).filter(h => !h.released && h.maps.some(x => x.versionId === v.id)).map(h => S.shift(h.id, 'short')).join('、')
        )
      })),
      note: ''
    };
  });
};
// 替人拟的任务名：内容名加部件。最多 40 个字，长了截内容名，后面的部件要看得见
const taskName = (head: string, tail: string): string => {
  let name = sp(`${head} ${tail}`).trim();
  for (let n = head.length - 1; name.length > 40 && n > 0; n--) name = sp(`${head.slice(0, n)}… ${tail}`).trim();
  return name.slice(0, 40);
};
// 测试一行只给一列用。几列共用的部件要测，名字前面带上火车才分得清
const testRow = (c: Calc, k: Content, t: Target, id: Id | null, wide: boolean): NewRow => {
  const gs = id ? groupsOf(c.s, id, '测试') : [];
  return {
    contentId: k.id,
    phase: '测试',
    componentId: id,
    versionId: verOf(c.s, c.wantShift(t.id).shiftId, id),
    no: '',
    groupId: gs.length === 1 ? gs[0] : null,
    picks: gs,
    name: taskName(
      k.name,
      `${compName(c.s, id)}${wide && !k.name.includes(c.s.trains[t.trainId].short) ? `（给 ${c.s.trains[t.trainId].short}）` : ''}`
    ),
    scope: '',
    targetIds: [t.id],
    needBy: null,
    pd: null
  };
};
/* 要带哪几条测试。手工分工、平台引入都走这里。devs：[{id 部件, at:[目标], old 早就有开发了}]，have：已经有的测试
   只给一列用的部件各带一条；几列共用的不带，除非哪一列一条测试都没有。不知道部件的，那一列有一条就行 */
const testRows = (c: Calc, k: Content, devs: Dev[], ts: Target[], have: Mine[]): NewRow[] => {
  const out: NewRow[] = [],
    tested = (t: Target, id?: Id | null) => [...have, ...out].some(
      q => (to(q).includes(t.id) || !to(q).length) && (!id || !q.componentId || q.componentId === id)
    );
  if (k.needTest === false) return out;
  // 同一个部件每列各做一份的，名字前面也带上火车
  for (const q of devs) {
    const t = ts.find(t => t.id === q.at[0]);
    if (q.id && !q.old && q.at.length === 1 && t && !tested(t, q.id))
      out.push(testRow(c, k, t, q.id, devs.some(o => o.id === q.id && o.at.some(i => i !== t.id))));
  }
  for (const t of ts) {
    const q = !tested(t) && devs.find(q => q.at.includes(t.id));
    if (q) out.push(Object.assign(testRow(c, k, t, q.id, !q.id || q.at.length > 1), { pad: true }));
  }
  return out;
};
/* 勾上这些部件，建议新加哪几行。只建议，SE 可以减、加、换组。have：抽屉里已经摆着的行，不重复带
   只给一列用的部件：开发一行、测试一行。几列共用的只带开发。勾完以后哪一列一条测试都没有，再给它带一条 */
const suggest = (c: Calc, d: Demand, k: Content, compIds: Id[], targetIds?: Id[] | null, have?: Row[] | null): NewRow[] => {
  // 都发布了，没有要分的
  const s = c.s, ts = liveOf(c, k.id).filter(t => !targetIds || !targetIds.length || targetIds.includes(t.id)), rows: NewRow[] = [];
  if (!ts.length && !d.noTrain) return rows;
  // 还没选给哪几列用的，也算这项内容已经有了
  const mine: Mine[] = [
    ...B.list(s.tasks).filter(t => t.demandId === d.id && t.state !== '已取消'),
    ...(have || []).filter(r => !r.id && !r.drop && r.contentId === k.id)
  ],
    here = (t: Mine) => (('contentId' in t && t.contentId) || c.contentsOf(d.id)[0]?.id) === k.id,
    on = (t: Mine) => (to(t).length ? ts.some(g => to(t).includes(g.id)) : !ts.length || here(t));
  const devs = compIds.map(id => {
    const has = mine.filter(t => t.phase === '开发' && t.componentId === id && on(t)), old = has.length > 0,
      // 已经有开发的，给哪几列用以开发自己选的为准：没选的那一列没有开发，不能替它带测试
      at = old ? ts.filter(t => has.some(q => to(q).includes(t.id))) : inComp(c, ts, id);
    return { id, at: (old || at.length ? at : ts).map(t => t.id), old };
  }),
    tests = testRows(c, k, devs, ts, mine.filter(q => q.phase === '测试' && (to(q).length || here(q))));
  for (const { id, at: tids, old } of devs) {
    if (old) continue;
    const at = ts.filter(t => tids.includes(t.id)),
      vs = B.uniq(at.map(t => verOf(s, c.wantShift(t.id).shiftId, id)).filter(Boolean)),
      gs = groupsOf(s, id, '开发');
    rows.push({
      contentId: k.id,
      phase: '开发',
      componentId: id,
      versionId: vs.length === 1 ? vs[0] : null,
      no: '',
      groupId: gs.length === 1 ? gs[0] : null,
      picks: gs,
      name: taskName(k.name, compName(s, id)),
      scope: '',
      targetIds: at.map(t => t.id),
      needBy: null,
      pd: null
    });
    if (at.length === 1) rows.push(...tests.filter(r => r.componentId === id));
  }
  return [...rows, ...tests.filter(r => !rows.includes(r))];
};
// 平台带来的，建议的组先带上；可能就是手加过的那条，给 maybe 让人认
const rowOf = (c: Calc, t: Task) => ({
  id: t.id,
  contentId: t.serves[0] && c.s.targets[t.serves[0]] ? c.s.targets[t.serves[0]].contentId : (c.contentsOf(t.demandId)[0] || {}).id || null,
  phase: t.phase,
  componentId: t.componentId || null,
  versionId: t.versionId || null,
  no: '',
  groupId: t.groupId || (t.suggest || {}).groupId || null,
  picks: t.groupId || !t.componentId ? [] : groupsOf(c.s, t.componentId, KIND[t.phase]),
  name: t.name,
  scope: t.scope || '',
  targetIds: t.serves.slice(),
  needBy: t.needBy || null,
  pd: t.pd || null,
  free: t.phase === '开发' && !t.serves.length && c.targetsOfDemand(t.demandId).some(c.live),
  again: true,
  drop: false
});
const mineRows = (c: Calc, did: Id, cid?: Id | null) => testOrder(
  c.s,
  B.list(c.s.tasks).filter(t => t.demandId === did && isOpen(t) && PH.includes(t.phase))
)
  .map(t => rowOf(c, t))
  .filter(r => !cid || r.contentId === cid)
  .sort(B.by(r => PH.indexOf(r.phase)));

interface Add {
  demandId: Id;
  contentId: Id;
  /** 空的是不分部件 */
  componentId: Id | Id[] | null;
  targetIds?: Id[] | null;
  /** 抽屉里已经摆着的行 */
  rows?: Row[] | null;
  test?: boolean;
}
// 点一个或者几个部件，带出它们的行。test：单独测这个部件，开发给哪几列用就带哪几列，一列一行
export const splitAdd = (c: Calc, { demandId, contentId, componentId, targetIds, rows, test }: Add): NewRow[] => {
  const k = c.s.contents[contentId], ids = [componentId].flat();
  if (!test) return suggest(c, c.s.demands[demandId], k, ids.filter(i => i !== null), targetIds, rows);
  const all = liveOf(c, k.id).filter(t => !targetIds || !targetIds.length || targetIds.includes(t.id));
  return ids.flatMap(id => all.map(t => testRow(c, k, t, id, all.length > 1)));
};
// 角色里有 SE 的，或者 3 级起
export const SE_OK = {
  own: (_c: Calc, _p: object, me: Person | null) => (me && me.roles.includes('SE') ? { level: 1 } : null),
  ownNote: '由 SE 处理'
};
export const work = {
  relink: (s: State, ids: Id[], only?: Id[]) => relink(s, ids, only),
  join: (x: Run, id: Id) => join(x, id),
  answered: (x: Run, c: Calc, S: Say, done: Id[]) => answered(x, c, S, done),
  verNote: (c: Calc, S: Say, versionId: Id | null | undefined, ids: Id[]) => verNote(c, S, versionId, ids),
  testRows, liveOf, candidates, compsOf, verOf, verText, groupsOf, trainsOf, started, mineRows
};

// k 一完成，t 的下一个工作日就开始：t 的日子是 k 推出来的
export const pushes = (c: Calc, k: Task, t: Task): boolean => {
  const e = c.endOf(k), on = c.task[t.id].start;
  return !!e && !!on && t.state !== '进行中' && on > e && on <= c.cal.next(e);
};
/** 哪天要：直接用这项任务的目标，加上经依赖等它的，一个目标取最早的那天。请人提前、接单、首页都用这一份 */
export const wantsOf = (c: Calc, t: Task, seen: readonly Id[] = []): Want[] => {
  const out = c.needsOf(t).slice();
  if (!c.s.tasks[t.id] || !isOpen(t)) return out;
  const put = (w: Want) => {
    const n = out.findIndex(k => k.targetId === w.targetId);
    if (n < 0) out.push(w);
    else if (w.by && (!out[n].by || w.by < out[n].by!)) out[n] = w;
  };
  for (const l of c.linksOfTask(t.id)) {
    const n = !l.done && c.s.needs[l.needId!];
    if (!n) continue;
    // 下游还没排期的，照它的期望班次倒推；期望也没有的，说不出哪天要
    const { shiftId, basis } = c.wantShift(l.targetId), by = l.by || (shiftId && c.needBy(n, l.targetId, shiftId));
    if (!by) continue;
    const end = c.endOf(t), late = (l.runBad || !l.by) && end && end > by ? B.daysBetween(by, end) : 0;
    put({ targetId: l.targetId, shiftId, basis, by, end, ok: end ? !late : null, late });
    // 它一完成，被挡着的那项才开始：再往后等的也算
    for (const k of n.blockTaskIds.flatMap(i => T(c, i) || []))
      if (isOpen(k) && ![t.id, ...seen].includes(k.id) && pushes(c, t, k))
        wantsOf(c, k, [...seen, t.id]).filter(w => w.targetId && !k.serves.includes(w.targetId)).forEach(put);
  }
  return out;
};

// 每个目标的截止日，给页面看的一行。dayText 跟着任务说：联调截止日 3 月 9 日
const wantRow = (S: Say, w: Want, t?: Task) => ({
  targetId: w.targetId,
  trainId: w.targetId ? S.s.targets[w.targetId].trainId : null,
  shiftId: w.shiftId,
  name: w.targetId ? S.target(w.targetId) : '',
  shift: S.wantAt(w),
  basis: w.basis,
  by: w.by,
  ok: w.ok,
  late: w.late,
  gone: !!w.gone,
  dayText: w.by ? S.sp(`${t ? S.dueName(t) : '最晚就绪日'} ${S.date(w.by)}`) : w.gone && w.targetId ? S.goneText(w.targetId) : '截止日待定',
  why: S.sp(S.wantWhy(w)),
  unsure: w.unsure ? S.s.tasks[w.unsure].phase : '',
  text: S.wantText(w, true)
});

/* ---------- 分工 ---------- */
const mannedText = (c: Calc, S: Say, t: Task) => S.sp(
  `${S.group(t.groupId)}已分配${S.people(t.people) || '人员'}，请${S.leadNames(t.groupId) || '组长'}先退回任务`
);
// 组里接了单、排了人或者开了工的，换组走转交：对方接收才算，原来的人手、计划和投入都留着
const takenText = (c: Calc, S: Say, t: Task) => (h => S.sp(h
  ? `正在转交${S.group(h.h.toId)}，不能在分工中更换负责组`
  : `${S.group(t.groupId)}已${started(t) ? '开始执行' : manned(t) ? '安排人力' : '接单'}，更换负责组须由${S.leadNames(t.groupId) || '组长'}发起“转交其他组”`))((q => (q && !q.h.personId ? q : null))(handFor(c.s, t.id)));
// 平台来的一条，可能就是已经在做的哪条：引入时认出来的，或者这条需求里同一个部件、同一种活、不是平台带来的。给同一列用的优先
const likeOf = (c: Calc, k: Task | undefined): Task | null => {
  if (!k || k.groupId || !k.arNos.length) return null;
  const maybe: Task[] = maybeOf(c, k);
  const l = B.list(c.s.tasks).filter(q =>
    q !== k
    && q.demandId === k.demandId
    && q.phase === k.phase
    && q.state !== '已取消'
    && !!q.componentId
    && q.componentId === k.componentId
    && (!q.arNos.length || !q.suggest)   // 手工建的已经对上过一张 AR，还可以再对别的
  );
  return maybe[0] || l.find(q => q.serves.some(i => k.serves.includes(i))) || l[0] || null;
};
const verNote = (c: Calc, S: Say, versionId: Id | null | undefined, ids: Id[]): string => {
  const ts = ids.map(i => c.s.targets[i]).filter(Boolean),
    l = cbVer
      .shifts(c.s, versionId || null)
      .filter(h => !h.released && (!ts.length || ts.some(g => g.trainId === h.trainId)))
      .map(h => S.shift(h.id, 'short'));
  return !l.length ? '' : S.sp(l.length === 1 ? `用于 ${l[0]}` : `${l.join('、')}共用`);
};

// 一行旁边要给人看的：锁没锁、现在怎样、哪天要、版本和谁共用、平台上写的、可能就是哪一条
const rowInfo = (c: Calc, S: Say, r: Omit<Row, 'phase'> & { phase?: Phase | null; demandId: Id }, me: Person | null) => {
  const s = c.s,
    k = B.pick(s.tasks, r.id),
    sg = k?.suggest,
    ts = (r.targetIds || []).map(i => s.targets[i]).filter(Boolean),
    like = likeOf(c, k);
  // 这一列垫的那条测试组长已经接了：新带的这条先别发，看留哪条
  const held = r.phase === '测试'
    && !(k && k.groupId)
    && B.list(s.tasks).find(t =>
      t.id !== r.id
      && t.phase === '测试'
      && isOpen(t)
      && t.suggest?.pad
      && t.reply
      && t.reply.how !== '退回'
      && t.serves.some(i => (r.targetIds || []).includes(i))
    );
  const comp = r.componentId,
    at = comp ? B.uniq(ts.flatMap(g => verOf(s, c.wantShift(g.id).shiftId, comp) || [])) : [],
    plat = k ? (k.arNos.map(n => s.ars[n]).find(a => a && a.versionId) || B.pick(s.srs, k.srNo))?.versionId || null : null,
    odd = plat && at.length && !at.includes(plat) && r.versionId === plat ? plat : null;
  // 还没存的行也当成一条任务，问它哪天要。k 有就照它的，没有就是一条空的
  const fake: Task = Object.assign({}, k || BLANK, {
    id: r.id || '',
    demandId: r.demandId,
    phase: r.phase || '开发',
    componentId: r.componentId || null,
    serves: r.targetIds || [],
    needBy: r.needBy || null,
    pd: r.pd || 0
  });
  return {
    locked: !!k && (started(k) || (manned(k) && levelOf(me) < 3)),
    lockText: !k ? ''
      : started(k) ? takenText(c, S, k)
      : !manned(k) ? ''
      : levelOf(me) < 3 ? mannedText(c, S, k)
      : S.sp(`${S.group(k.groupId)}已分配${S.people(k.people) || '人员'}，移除任务须填写原因`),
    // 组里已经接单的不能在这里换组。说明原因，能转交的给个入口
    moveText: k && taken(k) ? takenText(c, S, k) : '',
    hand: k ? S.hand(k).word : '',
    now: k ? S.now(k) : null,
    needs: r.phase ? c.needsOf(fake).map(w => wantRow(S, w, fake)) : [],
    picks: r.picks || [],
    arNos: k ? k.arNos : [],
    refText: !sg?.work || sg.work === '没写' ? '' : k?.refPd ? S.sp(`DevOps 中为 ${sg.work}，仅供参考`) : sg.work,
    like: like
      ? {
        taskId: like.id,
        text: S.sp(
          `可能与已有任务“${S.task(like.id)}”重复，${like.people.length ? `由${S.who(like)}${like.startedOn && isOpen(like) ? '执行中' : '负责'}` : S.taskState(like).word}`
        )
      }
      : null,
    verAsk: odd
      ? {
        text: S.sp(
          `DevOps 中为 ${s.versions[odd].no}，${S.shift(c.wantShift(ts[0].id).shiftId, 'short')}使用 ${at.map(v => s.versions[v].no).join('、')}`
        ),
        options: [odd, ...at].map((v, n) => ({ versionId: v, no: s.versions[v].no, text: n ? '本班次使用' : 'DevOps 记录' }))
      }
      : null,
    keep: held ? { taskId: held.id, text: S.sp(`${S.group(held.groupId)}已接单“${S.task(held.id)}”，两项任务请保留一项`) } : null,
    verNote: verNote(c, S, r.versionId, r.targetIds || [])
  };
};
const D = (c: Calc, p: { demandId: Id }): Demand => c.s.demands[p.demandId];
/** 要办的一行：没填的都换成空，i 是它在表里的第几行 */
interface Line {
  i: number;
  id: Id | null;
  contentId: Id | null;
  phase: Phase | null;
  componentId: Id | null;
  versionId: Id | null;
  no: string;
  srcId: string | null;
  groupId: Id | null;
  name: string;
  scope: string;
  targetIds: Id[];
  needBy: Day | null;
  pd: number | null;
  free: boolean;
  after: Id[] | null;
  again: boolean;
  drop: boolean;
  same: Id | null;
}
const sames = (c: Calc, rows: Line[]) => new Map(rows.flatMap((r): [Id, Id][] => (r.id && r.same && c.s.tasks[r.id] && c.s.tasks[r.same] && r.id !== r.same ? [[r.id, r.same]] : [])));
const isFree = (r: Row): boolean => !!r.free && r.phase === '开发';
const kept = (p: { rows?: Row[] | null }): Line[] => (p.rows || []).flatMap((r, i) => (
  r.on === false || r.off || (r.drop && !r.id)
    ? []
    : [
      {
        i,
        id: r.id || null,
        contentId: r.contentId || null,
        phase: r.phase || null,
        componentId: r.componentId || null,
        versionId: r.versionId || null,
        no: (r.no || '').trim(),
        srcId: r.srcId || null,
        groupId: r.groupId || null,
        name: (r.name || '').trim(),
        scope: (r.scope || '').trim(),
        targetIds: (!isFree(r) && r.targetIds) || [],
        needBy: r.needBy || null,
        pd: r.pd ?? null,
        free: isFree(r),
        after: r.after || null,
        again: r.again !== false,
        drop: !!r.drop,
        same: r.same || null
      }
    ]
)),
  same = (a: unknown, b: unknown) => (a || null) === (b || null),
  sameSet = (a: Id[] | null | undefined, b: Id[]) => JSON.stringify((a || []).slice().sort()) === JSON.stringify((b || []).slice().sort());
// 已有的一行改了什么
type Part = 'same' | 'drop' | 'group' | 'comp' | 'targets' | 'scope' | 'version' | 'name' | 'needBy' | 'pd';
const changed = (c: Calc, r: Line): Part[] => {
  const t = B.pick(c.s.tasks, r.id);
  if (!t) return [];
  const ch: (Part | false)[] = r.same
    ? ['same']
    : [
      r.drop && 'drop',
      !same(r.groupId, t.groupId) && 'group',
      !same(r.componentId, t.componentId) && 'comp',
      !sameSet(r.targetIds, t.serves) && 'targets',
      r.scope !== (t.scope || '') && 'scope',
      (!same(r.versionId, t.versionId) || !!r.no) && 'version',
      r.name !== t.name && 'name',
      !same(r.needBy, t.needBy) && 'needBy',
      (r.pd || 0) !== (t.pd || 0) && 'pd'
    ];
  return ch.filter(k => k !== false);
};
// 测试等哪些开发：没写部件的，等这个目标的每一条；写了部件的，等同部件的，加上自己没有测试行的（几列共用的、不分部件的）。加了、改了都重新对一遍，人改过先后的不动
// 测试已经接了或定了人，新来的开发还没估人天：先不挂，挂了它的日子就没了。开发有了人天再由 join 补挂
const took = (t: Task) => t.state !== '等分配' || !!(t.reply && t.reply.how === '接'), sized = (k: Task) => !isOpen(k) || (k.pd > 0 && took(k));
// only：只补挂这几条，别的不动
const relink = (s: State, tids: Id[], only?: Id[]) => {
  const on = (k: Task, t: Task) => k.state !== '已取消' && k.serves.some(i => t.serves.includes(i)), all = B.list(s.tasks);
  for (const t of all.filter(
    t => t.phase === '测试' && ['等分配', '等开始', '等修复'].includes(t.state) && !t.afterBy && t.serves.some(i => tids.includes(i))
  )) {
    const tested = new Set(
      all.filter(k => k.phase === '测试' && k.componentId && !(k.suggest || {}).pad && on(k, t)).map(k => k.componentId)
    ),
      all1 = all.filter(
        k => k.phase === '开发' && on(k, t) && (!t.componentId || k.componentId === t.componentId || !tested.has(k.componentId))
      ).map(k => k.id),
      wait = all1.filter(i => t.after.includes(i) || !took(t) || sized(s.tasks[i]));
    if (only) t.after = B.uniq([...t.after, ...wait.filter(i => only.includes(i))]);
    else t.after = B.uniq([...t.after.filter(i => (s.tasks[i] || {}).phase !== '开发' || wait.includes(i)), ...wait]);
    // 还没估、先没挂上的：测试的日子不等它，它的“最晚哪天要”照挂上以后算
    const soon = all1.filter(i => !t.after.includes(i));
    if (soon.length) t.soon = soon;
    else delete t.soon;
  }
};
// 开发估了人天：等它的测试补挂上。日子往后挪了，告诉那个测试组长
const join = (x: Run, id: Id) => {
  const s = x.s, k = s.tasks[id];
  if (k.phase !== '开发' || !sized(k)) return;
  const had = new Set(B.list(s.tasks).filter(t => t.after.includes(id)).map(t => t.id));
  relink(s, k.serves, [id]);
  const hit = B.list(s.tasks).filter(t => took(t) && !had.has(t.id) && t.after.includes(id));
  if (hit.length)
    x.after((c, S) => {
      for (const t of hit) {
        const a = x.c.task[t.id], b = c.task[t.id], day = (i: TaskDates) => (i.start ? S.range(i.start, i.end) : S.date(i.end));
        if (!a?.end || (b.end && b.end <= a.end)) continue;
        x.tell(
          headsTold(s, t.groupId),
          S.sp(
            `前序任务工作量已确定：${S.task(id)}${c.endOf(k) ? `，${S.dayOf(k, c.endOf(k))}` : ''}。受此影响，“${S.task(t.id)}”${b.end ? `由 ${day(a)}调整为 ${day(b)}` : '的日期暂为待定'}`
          ),
          link(t.id)
        );
      }
    });
};
// 这个部件发过任务了、当时没一起发的那一行：再进来还是不勾，要发由人勾上。后来加的列还没分过工，不算
const held = (c: Calc, d: Demand, r: NewRow) =>
  r.targetIds.every(c.split) && B.list(c.s.tasks).some(t =>
    t.demandId === d.id
    && (t.groupId || (!t.srNo && !t.arNos.length))
    && t.state !== '已取消'
    && t.componentId === r.componentId
    && (!t.serves.length || t.serves.some(i => (c.s.targets[i] || {}).contentId === r.contentId))
  );
/** 分工的一行。已有的带 id，新加的没有 */
const ROW = {
  id: id('tasks'),
  contentId: id('contents'),
  phase: word('设计', '开发', '测试', '配合测试'),
  componentId: id('components'),
  versionId: id('versions'),
  /** 手填的版本号，和 srcId（来源上的编号）一起记成一个部件版本 */
  no: text(40),
  srcId: text(200),
  groupId: id('groups'),
  /** 可以选的组，只给页面看 */
  picks: list(id('groups')),
  name: text(200),
  scope: text(200),
  targetIds: list(id('targets')),
  needBy: day,
  pd: num(0, 999),
  /** 人改过先后的：等哪几条 */
  after: list(id('tasks')),
  /** 改了负责范围，要不要组长重新接单 */
  again: flag,
  /** 取消这条任务 */
  drop: flag,
  /** 不赶哪一班的开发，如发布以后才做的配置：不挂交付目标，也就不算进预计班次（V-12） */
  free: flag,
  /** 和哪条已有任务是同一件事，并过去 */
  same: id('tasks'),
  /** 只有共用部件时垫的一条测试 */
  pad: flag,
  /** 这一行不办。两个都认：on 是没勾，off 是上次没一起发的 */
  on: flag,
  off: flag
};
// 新加的一行排在谁后面：得是本需求还在的任务。测试总要等同一目标的开发，开发（隔着几条也算）再等它就成了环
const afterErr = (c: Calc, demandId: Id, r: { phase?: Phase | null; after?: Id[] | null; targetIds: Id[] }, field: string): FieldError
  | null => {
  const ids = r.after || [], all: Id[] = ids.slice();
  if (ids.some(i => c.s.tasks[i]?.demandId !== demandId || c.s.tasks[i].state === '已取消')) return { field, text: '前序任务须为本需求中未取消的任务，请重新选择' };
  for (const i of all) all.push(...(B.pick(c.s.tasks, i)?.after || []).filter(k => !all.includes(k)));
  const ring = r.phase === '开发' && all.some(i => {
    const k = B.pick(c.s.tasks, i);
    return !!k && k.phase === '测试' && isOpen(k) && k.serves.some(g => r.targetIds.includes(g));
  });
  return ring ? { field, text: '测试须在开发完成后进行，不能排在开发之前，请重新选择前序任务' } : null;
};
export const workSplit = def('work.split', {
  ...SE_OK,
  in: { demandId: must(id('demands')), contentId: id('contents'), targetIds: list(id('targets')), rows: fill(list(obj(ROW), 500)) },
  name: '分工',
  need: 3,
  gate: (c, p) => {
    const { end } = D(c, p);
    return end ? `该需求已${end.kind}，请先恢复` : null;
  },
  form: (c, p, S, me) => {
    const d = D(c, p),
      cs = c.contentsOf(d.id).filter(k => !p.contentId || k.id === p.contentId),
      opts = cs.map(k => ({
        id: k.id,
        name: k.name,
        targets: liveOf(c, k.id).filter(t => !p.targetIds || p.targetIds.includes(t.id)).map(t => {
          const w = c.wantShift(t.id);
          return {
            id: t.id,
            trainId: t.trainId,
            name: c.s.trains[t.trainId].name,
            color: c.s.trains[t.trainId].color,
            shift: w.shiftId ? S.shift(w.shiftId, 'short') : '',
            basis: w.basis
          };
        }),
        comps: candidates(c, d, k)
      }));
    // DevOps 上的人带出来的组没关联过这个部件，不替 SE 选上
    const old = mineRows(c, d.id, p.contentId).map(r => (
        r.groupId && r.componentId && !c.s.tasks[r.id].groupId && !linkable(c.s, r.componentId, KIND[r.phase], me).includes(r.groupId) ? { ...r, groupId: null } : r
      )),
      fresh = cs.flatMap((k, i) => suggest(c, d, k, opts[i].comps.filter(q => q.on).map(q => q.componentId), p.targetIds)),
      rows = p.rows || [...old, ...fresh.map(r => (held(c, d, r) ? Object.assign(r, { off: true }) : r))];
    return {
      title: `分工：${d.name}`,
      now: [],
      vals: { rows, reason: '' },
      opts: {
        contents: opts,
        /** 能派给没关联到部件的组 */
        anyGroup: linksAll(c.s, me),
        groups: B.list(c.s.groups).map(g => ({
          id: g.id,
          name: g.name,
          kind: g.kind,
          lead: S.leadNames(g.id),
          away: S.leadAway(g.id),
          mode: g.mode
        })),
        rows: Object.fromEntries(rows.map((r, i) => [i, rowInfo(c, S, Object.assign({ demandId: d.id }, r), me)]))
      },
      note: '工作量和部件版本可暂不填写，由组长接单时补充'
    };
  },
  check: (c, p, S, me) => {
    const d = D(c, p),
      rows = kept(p),
      must = !d.noTrain && c.targetsOfDemand(d.id).some(c.live),
      on = rows.filter(r => !r.drop),
      key = (r: Line) => `${r.contentId}|${r.phase}|${r.componentId || r.name}|${r.phase === '测试' ? r.targetIds.toSorted().join() : ''}`,
      twins: Record<string, Set<Id>> = {};
    for (const r of on)
      if (r.groupId && (r.phase === '开发' || r.phase === '测试')) (twins[key(r)] = twins[key(r)] || new Set()).add(r.groupId);
    const mine = (i: Id) => c.s.contents[c.s.targets[i].contentId]?.demandId === d.id,
      moved = (ch: Part[]) => ch.includes('drop') || ch.includes('group'),
      join = kit.joined(c, S, sames(c, rows)),
      // 配合测试跟着它那条开发，开发在哪个组就能选哪个组
      devIn = (r: Line, comp: Id, gid: Id) => r.phase === '配合测试' && B.list(c.s.tasks).some(k => k.demandId === d.id && k.phase === '开发' && k.componentId === comp && k.groupId === gid);
    const err = rows.flatMap((r): (FieldError | null)[] => {
      const t = B.pick(c.s.tasks, r.id), f = (k: keyof Line) => `rows.${r.i}.${k}`, ch = changed(c, r);
      if (r.id && t?.demandId !== d.id) return [{ field: f('id'), text: '未找到该任务，请刷新后重试' }];
      if (t && !ch.length) return [];
      if (!r.drop && !r.targetIds.every(i => mine(i) || t?.serves.includes(i))) return [{ field: f('targetIds'), text: '只能选择本需求的交付目标' }];
      if (r.same) {
        const k = c.s.tasks[r.same];
        return [
          t && k !== t && k.demandId === t.demandId && k.phase === t.phase && k.state !== '已取消' && !started(t) && !rows.some(q => q.id === k.id && (q.same || q.drop))
            ? (w => (w ? { field: f('same'), text: w } : null))(join.errs.get(t.id))
            : { field: f('same'), text: '请选择本需求中同类型的任务' }
        ];
      }
      if (t && taken(t) && ch.includes('group')) return [{ field: f('groupId'), text: takenText(c, S, t) }];
      if (t && manned(t) && moved(ch) && levelOf(me) < 3) return [{ field: f('groupId'), text: mannedText(c, S, t) }];
      if (t && started(t) && moved(ch)) return [{ field: f('groupId'), text: S.sp(`${S.who(t)}已开始执行，不能在分工中移除。如不再需要，请组长取消任务`) }];
      // 开始以后排的日子只看剩余；在这里改总量，两个数就对不上了
      if (t && started(t) && ch.includes('pd')) return [{ field: f('pd'), text: S.sp(`${S.who(t)}已开始执行。工作量有变化的，请负责人更新剩余工作量`) }];
      if (r.drop) return [];
      const g = B.pick(c.s.groups, r.groupId), v = B.pick(c.s.versions, r.versionId), comp = r.componentId || t?.componentId || null;
      return [
        v && v.componentId !== comp ? { field: f('versionId'), text: '版本与部件不匹配，请重新选择' } : null,
        !r.phase ? { field: f('phase'), text: '请选择任务类型' }
          : !g ? (t?.groupId ? { field: f('groupId'), text: '请选择负责组' } : null)
          : g.kind !== KIND[r.phase] ? { field: f('groupId'), text: S.sp(`${r.phase}任务请选择${KIND[r.phase]}类的组`) }
          : comp && (g.id !== t?.groupId || comp !== t.componentId) && !linkable(c.s, comp, g.kind, me).includes(g.id) && !devIn(r, comp, g.id)
            ? { field: f('groupId'), text: unlinked(c.s, comp, g) }
          : null,
        V.text(r.name, f('name'), '请填写任务名称', 40, t?.name),
        must && !r.free && !r.targetIds.length ? { field: f('targetIds'), text: '请选择交付目标' } : null,
        r.pd === null ? null
          : r.pd <= 0 ? { field: f('pd'), text: '工作量须大于 0 人天' }
          : r.pd > 999 ? { field: f('pd'), text: '工作量超过 999 人天，请核对' }
          : null,
        r.phase === '测试' && !t && r.targetIds.length > 1 ? { field: f('targetIds'), text: '每项测试任务只对应一个交付目标，请为其他目标分别新增' } : null,
        twins[key(r)]?.size > 1 && !r.scope ? { field: f('scope'), text: '同一部件已分给多个组，请填写各组的负责范围' }
          : r.scope.length > 40 ? { field: f('scope'), text: '最多 40 个字' }
          : null,
        r.phase === '配合测试' && !(r.after || t?.after || []).some(i => c.s.tasks[i]?.phase === '测试') ? {
          field: f('after'),
          text: '请选择所配合的测试任务'
        }
          : t ? null
          : afterErr(c, d.id, r, f('after'))
      ];
    });
    return {
      errors: [
        rows.some(r => !r.id || changed(c, r).length) ? null : { field: 'rows', text: rows.length ? '内容未变化，各组已收到当前分工' : '请至少为一个组分配任务' },
        ...err
      ],
      warnings: [
        ...join.notes,
        ...B.uniq(rows.filter(r => !r.drop && !r.same && (!r.id || changed(c, r).includes('group'))).flatMap(r => r.groupId || []))
          .map(g => S.leadAway(g))
          .filter(Boolean)
          .map(w => `${w}，须待组长返岗或另行指定后才能接单`)
      ],
      needReason: rows.some(r => r.id && r.drop && manned(c.s.tasks[r.id])) ? '人员已分配，请填写调整原因' : ''
    };
  },
  run: x => {
    const s = x.s,
      c = x.c,
      S = x.S,
      d = s.demands[x.p.demandId],
      sent: Id[] = [],
      rows = kept(x.p),
      of = (ph: Phase, ids: Id[]) => B.list(s.tasks)
        .filter(t => t.demandId === d.id && t.phase === ph && isOpen(t) && (!ids.length || t.serves.some(i => ids.includes(i))))
        .map(t => t.id);
    const ver = (r: Line): Id | null => (
      r.no && r.componentId ? cbVer.put(x, { componentId: r.componentId, no: r.no, srcId: r.srcId }, '手填') : r.versionId
    );
    const gone = (t: Task, why: string, to: Id | null = null) => {
      x.tell(
        [...headsTold(s, t.groupId), t.ownerId],
        to ? `任务已改由${S.group(to)}负责：${S.taskFull(t.id)}` : `任务已取消：${S.taskFull(t.id)}${why ? `，原因：${why}` : ''}`,
        link(t.id)
      );
    };
    const fresh: Id[] = [],
      more: { id: Id; add: Id[]; cut: Id[] }[] = [],
      touched = rows.flatMap(r => [...r.targetIds, ...(B.pick(c.s.tasks, r.id)?.serves || [])]);
    for (const r of rows) {
      const t = B.pick(s.tasks, r.id), ch = changed(c, r);
      if (!t || !ch.length) continue;
      const old = c.s.tasks[t.id];
      if (r.same) {
        kit.same(x, t.id, r.same);
        continue;
      }
      const crew = manned(t) ? t.people.slice() : [];
      if (r.drop) {
        gone(old, x.reason);
        x.tell(crew, `任务已取消：${S.taskFull(t.id)}，无需继续处理`, link(t.id));
        t.state = '已取消';
        t.reason = '分工调整，任务取消';
        t.doneOn = x.today;
        const no = t.groupId ? `不再分配给${S.group(t.groupId)}` : '取消任务';
        x.line(`${no}：${S.task(t.id)}`);
        x.log('task', t.id, `${no}：${S.task(t.id)}`, { demandId: d.id });
        continue;
      }
      const word: string[] = [], again = ch.includes('group') || (ch.includes('scope') && r.again);
      if (ch.includes('group')) {
        if (t.groupId) {
          gone(old, '', r.groupId);
          x.tell(crew, `任务已改由${S.group(r.groupId)}负责：${S.taskFull(t.id)}，你无需继续处理`, link(t.id));
          word.push(`负责组 ${S.group(t.groupId)} → ${S.group(r.groupId)}`);
        } else word.push(`负责组为${S.group(r.groupId)}`);
        t.groupId = r.groupId;
        t.people = [];
        t.count = 0;
        t.ownerId = null;
        t.state = '等分配';
        t.startOn = null;
        t.plan = null;
      }
      if (ch.includes('comp')) {
        t.componentId = r.componentId;
        if ((B.pick(s.versions, t.versionId)?.componentId || null) !== t.componentId) t.versionId = null;
        word.push(t.componentId ? `部件为 ${compName(s, t.componentId)}` : '部件待定');
      }
      if (ch.includes('targets')) {
        more.push({
          id: t.id,
          add: r.targetIds.filter(i => !old.serves.includes(i)),
          cut: old.serves.filter(i => !r.targetIds.includes(i))
        });
        t.serves = byTrain(s, r.targetIds);
        word.push(r.free ? '不关联交付目标，不计入预计班次' : `交付目标为 ${t.serves.map(i => S.targetShort(i)).join('、') || '待定'}`);
      }
      if (ch.includes('scope')) {
        t.scope = r.scope;
        word.push(`负责范围：${t.scope || '未填写'}`);
      }
      if (ch.includes('version')) {
        t.versionId = ver(r);
        word.push(t.versionId ? `部件版本为 ${verText(s, t.versionId)}` : '部件版本待定');
      }
      if (ch.includes('name')) {
        t.name = r.name;
        word.push(`名称改为“${t.name}”`);
      }
      if (ch.includes('needBy')) t.needBy = r.needBy;
      if (ch.includes('pd')) {
        t.pd = r.pd || 0;
        word.push(t.pd ? `工作量为 ${B.num(t.pd)} 人天` : '工作量待定');
      }
      // 换了组，或者改了负责的范围又要组长再看：重新等接单，原来答的留在历史里
      if (again && t.state === '等分配' && t.groupId && ['开发', '测试'].includes(t.phase)) {
        t.reply = null;
        t.asks = [];
        delete t.had;
        sent.push(t.id);
      }
      x.line(`${S.task(t.id)}：${word.join('，') || '已更新'}`);
      x.log('task', t.id, `调整分工：${S.task(t.id)}，${word.join('，') || '已更新'}`, { demandId: d.id });
    }
    // 开发换了组，配合它测试的那条跟着换到同一个组（H-06）；已经分配的不动，只提醒
    const own = new Set(rows.filter(r => r.id && changed(c, r).length).map(r => r.id));
    for (const k of B.list(s.tasks).filter(k => k.demandId === d.id && k.phase === '配合测试' && isOpen(k) && k.groupId && !own.has(k.id))) {
      const old = c.s.tasks[k.id],
        to = B.uniq(kit.devsOf(c, old).map(t => s.tasks[t.id]).filter(t => t.state !== '已取消').map(t => t.groupId));
      if (to.length !== 1 || !to[0] || to[0] === k.groupId) continue;
      if (k.state !== '等分配') {
        x.line(`${S.task(k.id)}已分配给${S.who(old)}，仍由${S.group(k.groupId)}负责，请确认是否需要调整`, 4);
        continue;
      }
      const text = `${S.task(k.id)}随开发任务改由${S.group(to[0])}负责`;
      gone(old, '', to[0]);
      Object.assign(k, { groupId: to[0], reply: null, asks: [] });
      sent.push(k.id);
      x.line(text);
      x.log('task', k.id, text, { demandId: d.id });
    }
    for (const ph of PH)
      for (const r of rows.filter(r => !r.id && r.phase === ph)) {
        const ids = r.targetIds,
          id = newTask(x, {
            demandId: d.id,
            phase: ph,
            name: r.name,
            groupId: r.groupId,
            pd: r.pd || 0,
            after: r.after || (ph === '开发' ? of('设计', ids) : ph === '测试' ? of('开发', ids) : []),
            serves: byTrain(s, ids),
            componentId: r.componentId,
            versionId: ver(r),
            scope: r.scope,
            needBy: r.needBy,
            ...(r.after ? { afterBy: true } : {})
          });
        // 只差负责组的也存：派给谁以后再选，不通知谁、不占人
        fresh.push(id);
        if (r.groupId) sent.push(id);
        x.log('task', id, `分工：${S.nameOf(s.tasks[id])}，${r.groupId ? `负责组为${S.group(r.groupId)}` : '待分工'}`, { demandId: d.id });
      }
    relink(s, touched);
    for (const id of sent) s.tasks[id].sentOn = x.today;
    const m = groupBy(sent, id => s.tasks[id].groupId);
    x.after((c1, S1) => {
      for (const g of Object.keys(m)) {
        const l = m[g].map(i => s.tasks[i]),
          nm = l.length === 1 ? S1.taskFull(l[0].id) : `“${d.name}”，共 ${l.length} 项`,
          ask = l.some(t => ['开发', '测试'].includes(t.phase));
        x.line(`${S1.group(g)}：${l.map(t => `${S1.task(t.id)}${t.scope ? `（${t.scope}）` : ''}`).join('、')}`, 0);
        x.tell(
          headsTold(s, g),
          `新任务待${ask ? '接单' : S1.assign(g)}：${nm}${ask ? '，请回复预计就绪日' : ''}`,
          link(l[0].id),
          ask ? '接单并回复预计就绪日' : S1.assign(g)
        );
      }
      // 加减了给谁用：不重新接单。加的那一处要得更早，才告诉组长
      for (const q of more.filter(q => !sent.includes(q.id))) {
        const t = s.tasks[q.id], was = c.wantBy(c.s.tasks[q.id]), who = [...headsTold(s, t.groupId), t.ownerId], end = c1.endOf(t);
        for (const w of c1.needsOf(t).filter(w => w.targetId && q.add.includes(w.targetId) && w.by && (!was || w.by < was)))
          x.tell(
            who,
            `任务新增交付目标：${S1.taskFull(t.id)}，${S1.wantText(w)}${end ? `。${S1.byLead(t) ? '原回复' : '预计'} ${S1.date(end)}${S1.can(t)}${w.late ? `，晚 ${w.late} 天` : w.unsure ? `，暂可按期，${s.tasks[w.unsure].phase}工作量待估` : '，可按期就绪'}` : ''}`,
            link(t.id),
            w.late ? `确认“${S1.task(t.id)}”能否提前` : ''
          );
        if (q.cut.length) x.tell(who, `任务移除交付目标：${S1.taskFull(t.id)}，不再用于${q.cut.map(i => S1.targetShort(i)).join('、')}`, link(t.id));
      }
      for (const t of c1.targetsOfDemand(d.id).filter(c1.live)) {
        const ph = c1.work(t.id).map(k => k.phase),
          no = ph.length
            ? (['开发', '测试'] as const).filter(q => !ph.includes(q) && (q !== '测试' || s.contents[t.contentId].needTest !== false))
            : [];
        if (no.length) x.line(`${S1.target(t.id)}暂无${no.join('、')}任务`, 3);
      }
    });
    x.newId = fresh[0];
    x.newIds = fresh;
    x.link = dl(d.id);
    const gs = Object.keys(m),
      had = B.uniq(B.list(c.s.tasks).filter(t => t.demandId === d.id && t.groupId && t.state !== '已取消').map(t => t.groupId)),
      add = gs.filter(g => !had.includes(g)),
      leads = B.uniq(gs.filter(g => m[g].some(id => ['开发', '测试'].includes(s.tasks[id].phase))).map(g => headsOf(s, g)[0] || g)),
      left = S.unsplit(B.list(s.tasks).filter(t => t.demandId === d.id));
    x.title = gs.length
      ? `已向${gs.length > 1 ? ` ${gs.length} 个组` : S.group(gs[0])}派发 ${sent.length} 项任务，${leads.length ? `等待${leads.length > 1 ? ` ${leads.length} 位` : ''}组长回复` : `待${S.assign(gs[0])}`}`
      : left && fresh.length ? `已保存：${left}，已列入待办`
      : `已更新分工：${d.name}`;
    if (gs.length && left) x.line(`${left}，已列入待办`, -2);
    // 部件一个组都没关联的，先待定；从回执直接请人补
    const lack = B.uniq(B.list(s.tasks).filter(t => t.demandId === d.id && isOpen(t) && !t.groupId && t.componentId && !linkable(s, t.componentId, KIND[t.phase], x.me).length)
      .map(t => `${t.componentId}|${KIND[t.phase]}`)).map(k => k.split('|'));
    for (const [id, kind] of lack) x.line(`${compName(s, id)}尚未关联${kind}组，关联后可继续分工`, 1);
    if (lack.length && !x.act) x.act = { label: '请求关联负责组', to: { type: 'comp.ask', payload: { componentId: lack[0][0] } } };
    if (had.length && add.length) x.line(`本次新增 ${add.length} 个组，累计 ${had.length + add.length} 个组`, -1);
    if (sent.length) x.line('各组分别回复，分配人员或安排人数后才占用人力', 9);
    return { sent };
  },
  // 保存以后谁会收到
  extra: (c, _p, S, r) => {
    if (!r) return { groups: [] };
    const m = groupBy(r.did.sent, id => r.c.s.tasks[id].groupId);
    return {
      groups: Object.keys(m).map(g => ({
        groupId: g,
        name: S.group(g),
        lead: S.leadNames(g) || '待分配',
        n: m[g].length,
        text: S.sp(
          `${S.group(g)} ${m[g].length} 项，由${S.leadNames(g) || '组长'}${m[g].some(i => ['开发', '测试'].includes(r.c.s.tasks[i].phase)) ? '接单' : S.assign(g)}`
        )
      }))
    };
  }
});

/* ---------- 接单 ---------- */
const T = (c: { s: State }, id: Id): Task => c.s.tasks[id];
/** 接管时登记过、还没核实投入的 */
/** 引入带来的工作。自动补的测试没有 AR 号，看它是照哪张 AR 补的 */
export const brought = (t: Task): boolean => t.arNos.length > 0 || !!t.suggest?.ar;
export const unsure = (t: Task): boolean => !!t.had && t.state === '等分配' && !t.reply;
const waiting = (t: Task) => t.state === '等分配' && ['开发', '测试'].includes(t.phase) && !!t.groupId;
// 请过、还没答的，要得早的在前。组长又答了一次，或者现在的日子已经不晚于要的那天，就算答了；几列的经理各要各的日子，逐条看
const asksOf = (c: Calc, t: Task): Ask[] => {
  const end = c.endOf(t);
  return (t.asks || []).filter(a => !a.done && !(a.wantBy && t.reply !== null && end && end <= a.wantBy))
    .reverse()   // 同一天的、都没写日子的，后请的在前
    .sort(B.by(a => a.wantBy || '9'));
};
const askOf = (c: Calc, t: Task): Ask | null => asksOf(c, t)[0] || null;
// 定了人的，日子是排出来的：被请提前了能回一句原因，还没开始的能退回
const canReply = (c: Calc, t: Task) =>
  waiting(t) || (manned(t) && ['开发', '测试'].includes(t.phase)) || (isOpen(t) && !!t.groupId && !!askOf(c, t));

/** 能挑的人，和看他行不行的那几句 */
type Cand = ReturnType<typeof cbCandidates>[number];
/** 替一条任务留出来的人手 */
type Spot = NonNullable<Trial['seat']>;
/** 试算时替他挑的人 */
interface Crew { people: Id[]; ownerId: Id | null; ratio: number; startOn: Day | null; count: number }
/** 试算出来的一条。fixed：人已经定了，日子是排出来的 */
export interface Tried {
  id: Id;
  /** 没填、也没得参考的是 null */
  pd: number | null;
  end: Day | null;
  cand: Cand[];
  /** 组里排不排得出人 */
  can: boolean;
  as: Crew | null;
  fixed?: boolean;
  /** 试这一条之前的样子 */
  from?: Calc;
  start?: Day | null;
  by?: string;
}
/** 加人、换人以后排出来的样子。ok：赶得上；over：谁还超 */
interface Way { n: Calc; people: Id[]; ratio: number; end: Day | null; ok: boolean; over: Id[] }
/** 怎么加人能按期 */
export interface Help {
  way: 'add' | 'swap' | 'over';
  personId: Id;
  name: string;
  people: Id[];
  ratio: number;
  end: Day | null;
  /** 换下来的人 */
  out: Id | null;
  /** 这么办了还超的人 */
  still: Id[];
  /** 换下来以后不超了的人 */
  eased: Id[];
  act: string;
  all: string;
  note: string;
  text: string;
  allText: string;
}

/* 照组里现在的人手，一条接一条试算：前面几条用掉的人后面看得见，接了还没定人的也先留出来。不占人，只用来估 */
const withOn = (c: Calc, t: Task, v: Partial<Trial>) => calcWith(c, [Object.assign({}, t, v)]);
const seat = (c: Calc, t: Task, pd: number | null) => {
  const { cand, by, ...v } = kit.asForm(c, Object.assign({}, t, { pd: pd || 0 })),
    can = !!pd && (v.people.length > 0 || B.pick(c.s.groups, v.groupId)?.mode === '人数');
  return {
    v, cand, by, can,
    c: can
      ? withOn(c, t, {
        people: v.people,
        count: v.count,
        ownerId: v.ownerId,
        ratio: v.ratio,
        startOn: v.startOn,
        state: '等开始',
        pd,
        left: t.retest ? pd : t.left
      })
      : c
  };
};
// 接了还没定人的：哪天好照组长答的，不替他重排；人手留在答的那天之前的几天，那几天排不下才往前或往后找
const spot = (c: Calc, t: Task, startOn?: Day): Spot | null => {
  const { cand, by, byText, ...v } = kit.asForm(c, Object.assign({}, t, { startOn: startOn || t.startOn })),
    k = Object.assign({}, t, { people: v.people, count: v.count, ratio: v.ratio, startOn: v.startOn });
  if (!v.people.length && B.pick(c.s.groups, v.groupId)?.mode !== '人数') return null;
  const days = c.run(k, c.canStart(k), t.pd * 100);
  return { people: v.people, count: c.size(k), ratio: v.ratio, groupId: v.groupId, days, tail: days.tail };
};
const holdOne = (c: Calc, t: Task): Calc => {
  const last = (q: Spot): Day => q.days[q.days.length - 1], end = c.when(t.id)!.end;
  let q = spot(c, t);
  if (!q) return c;
  if (end && last(q) < end) {
    const late = spot(c, t, c.cal.add(c.cal.upto(end), 1 - q.days.length));
    if (late && last(late) <= end) q = late;
  }
  return withOn(c, t, { seat: q });
};
// l：按答的日子排的那几条；before：轮到第几条以前的样子
const heldIn = (c: Calc): Task[] => c.open().filter(t => c.said(t) && t.pd && t.groupId).sort(B.by(t => t.reply?.readyOn));
const kept0 = B.memo((c: Calc) => {
  const l = heldIn(c), before: Calc[] = [];
  let cc = c;
  for (const t of l) {
    before.push(cc);
    cc = holdOne(cc, t);
  }
  return { c: cc, l, before };
});
// 在 base 上改了几条，只问 ids 这几条排到哪天：没牵连的组不用留，没受影响的组照 base 留的
const holdNear = (c: Calc, ids: Id[], base: Calc): Calc => {
  const at = c.reach(ids);
  if (!at) return hold(c, ids);
  const was = kept0(base).c;
  let cc = c, same: Trial[] = [];
  const settle = (): void => {
    if (same.length) cc = calcWith(cc, same);
    same = [];
  };
  for (const t of heldIn(c)) {
    if (!at.need.has(t.groupId) || ids.includes(t.id)) continue;
    if (at.hit.has(t.groupId) || t.people.length) {
      settle();
      cc = holdOne(cc, t);
    } else {
      const had: Trial = was.one(t.id);
      if (had.seat) same.push(had);
    }
  }
  settle();
  return cc;
};
// 这几条不留。排在它们前面的和原来一样，从第一条不留的往后重排
const hold = (c: Calc, skip: Id[]): Calc => {
  const { l, before, c: whole } = kept0(c), i = l.findIndex(t => skip.includes(t.id));
  return i < 0 ? whole : l.slice(i + 1).filter(t => !skip.includes(t.id)).reduce(holdOne, before[i]);
};
// 接了还没定人的，照试算会落在谁身上、哪几天：负载图画成斜纹，不算进占用
export const ests = B.memo((c: Calc) => {
  const h = kept0(c);
  return h.l.flatMap(({ id }) => {
    const t: Trial = h.c.one(id);
    return t.seat
      ? [
        {
          taskId: id,
          groupId: t.groupId,
          people: t.seat.people,
          count: t.seat.count,
          ratio: t.seat.ratio,
          days: t.seat.days.filter(d => d >= c.today),
          tail: t.seat.tail
        }
      ]
      : [];
  });
});
const tried = B.memo((_: Calc) => new Map<string, Tried[]>());
// base：c 是在它上面改了几条的，而且只问这几条排到哪天，别的不看
export const trial = (c: Calc, ids: Id[], items: { taskId: Id; pd?: number | null }[] = [], base?: Calc): Tried[] => {
  return B.ensure(tried(c), JSON.stringify([ids, items.map(i => [i.taskId, i.pd])]), () => {
    // 没有要排的，就不用先把别的留出来
    let cc = !ids.some(i => waiting(c.one(i))) ? c : base ? holdNear(c, ids, base) : hold(c, ids);
    return ids.map(id => {
      const from = cc;
      const t = cc.one(id), typed = items.find(i => i.taskId === id)?.pd, pd = typed !== undefined ? typed : t.pd || t.refPd || null;
      if (!waiting(t)) return { id, fixed: true, end: c.endOf(c.one(id)), pd: t.pd, cand: [], as: null, can: true };
      const q = seat(cc, t, pd);
      let end: Day | null = null;
      if (q.can) {
        cc = q.c;
        end = cc.when(id)!.end;
      } else if (pd) end = withOn(cc, t, { reply: null, pd }).when(id)!.end || null;
      return {
        id, from,
        start: q.can ? cc.when(id)!.start : null,
        end,
        pd: pd || null,
        cand: q.cand,
        by: q.by,
        can: q.can,
        as: q.can ? { people: q.v.people, ownerId: q.v.ownerId, ratio: q.v.ratio, startOn: q.v.startOn, count: q.v.count } : null
      };
    });
  });
};
/* 怎么加人能按期，全站一份，依次试三种。看的都是这条任务占用的那几天
   add：原来的人不动，加一个人，没人超；swap：把超了的人换下来，另一个人接，投入够用就行，取整到 10%；over：前两种都不行，才加人、留着原来的人超，写明白 */
export const helper = (c: Calc, t: Task, by: Day | null, pd: number | null = t.pd, from?: Calc): Help | null => {
  if (from || t !== c.one(t.id)) return findHelp(c, t, by, pd, from);
  // 同一条首页、协调、方案里都要问：同一份数据、同一个人只算一次
  const m = helped(c), k = [t.id, by, pd, meNow()?.id, c.s === stateNow()].join('|');
  if (!m.has(k)) m.set(k, findHelp(c, t, by, pd));
  return m.get(k)!;
};
const helped = B.memo((_: Calc) => new Map<string, Help | null>());
const findHelp = (c: Calc, t: Task, by: Day | null, pd: number | null, from?: Calc): Help | null => {
  const S = sayer(c), g = B.pick(c.s.groups, t.groupId);
  // 要的那天已经过了，加谁都赶不上
  if (!by || by < c.today || !g || g.mode === '人数' || !pd || t.phase === '配合测试') return null;
  const base = waiting(t) ? seat(from || hold(c, [t.id]), t, pd) : { c: kept0(c).c, can: true };
  if (!base.can) return null;
  const b = base.c,
    k = b.one(t.id),
    on = k.state === '进行中',
    yest = c.cal.prev(c.today),
    hot = (n: Calc, i: Id) => n.when(k.id)!.days.filter(d => d >= c.today && n.pday(i, d).over > 0);
  // 已经开工的：今天以前的照旧，从今天起换成新的这几个人
  const from1 = (people: Id[], ratio: number): Partial<Task> => (
    on
      ? {
        left: b.leftNow(k),
        leftFrom: c.today,
        segs: [
          ...k.segs.filter(q => q.from < c.today).map(q => (q.to ? q : { ...q, to: yest })),
          { from: c.today, to: null, people, count: people.length, ratio, groupId: k.groupId }
        ]
      }
      : {}
  );
  const at = (people: Id[], ratio: number): Way => {
    const v = { people, count: people.length, ratio, ...from1(people, ratio) };
    // 日子来不来得及先单看这一条；来得及的才整个试算，看有没有人超
    let n: Calc | null = null, over: Id[] | null = null;
    const t1: Trial = { ...k, ...v }, now = (): Calc => n ||= withOn(b, k, v), end = (b.whenIf(t1) || now().when(k.id)!).end;
    return {
      people, ratio, end,
      ok: !!end && end <= by,
      get n() { return now(); },
      get over() { return over ||= people.filter(i => b.hotIf(t1, i) ?? hot(now(), i).length > 0); }
    };
  };
  // 已经开工的，加人是“拆分给多人”：照它真排一遍，排不进的不算
  const split = (r: Way): Way | null => {
    if (!on || c.s !== stateNow()) return r;
    const p = { taskId: t.id, people: r.people };
    if (!act.can('task.split', p).ok) return r;               // 他自己不能拆分，排不了，只看不办
    // 拆出来的几条都从今天做起，只看各自的人天和请假，不用整份重算
    const end = act.form('task.split', p).vals.rows.map((q: { personId: Id | null; pd: number; ratio: number }): Day | null => {
      const days = q.personId && c.s.people[q.personId] && q.pd > 0 && q.ratio > 0
        ? c.run(Object.assign({}, t, { people: [q.personId], count: 1, ratio: q.ratio }), c.today, q.pd * 100)
        : null;
      return days && !days.over ? days[days.length - 1] : null;
    });
    return end.every((q: Day | null) => q && q <= by) ? Object.assign(r, { end: B.max(end) }) : null;
  };
  const give = (way: Help['way'], p: Cand, r: Way, out?: Id): Help => {
    const act = out ? `改由${p.name}负责` : `增加${p.name}`,
      all = t.people.length ? act : `安排${S.people(r.people)}`,
      note = () => S.sp(
        out
          ? `${S.person(out)}降至 ${r.n.pday(out, hot(b, out)[0]).used}%`
          : S.join(r.over.map(i => `${S.person(i)}仍为 ${r.n.pday(i, hot(r.n, i)[0]).used}%`), 2)
      ),
      say = (w: string) => S.sp(
        [`${w}${out ? '' : '后'}`, out && r.ratio !== k.ratio && `每天投入 ${r.ratio}%`, `${S.date(r.end)}${S.can(t)}`, note()]
          .filter(Boolean)
          .join('，')
      );
    // 说明要整份重算才写得出，几百条里多数只问“有没有办法”，用到才写
    return {
      way,
      personId: p.id,
      name: p.name,
      people: r.people,
      ratio: r.ratio,
      end: r.end,
      out: out || null,
      still: r.over,
      get eased() { return out && !r.n.overs('person', out).length ? [out] : []; },
      act: S.sp(act),
      all: S.sp(all),
      get note() { return note(); },
      get text() { return say(act); },
      get allText() { return say(all); }
    };
  };
  const cand = cbCandidates(b, k, { ratio: k.ratio }).filter((p: Cand) => !k.people.includes(p.id) && !p.isLead && p.free > 0);
  let last: Help | null = null;
  for (const p of cand.filter((p: Cand) => p.free >= k.ratio)) {
    const plain = at([...k.people, p.id], k.ratio), r = plain.ok && !plain.over.includes(p.id) && split(plain);
    if (!r) continue;
    if (!r.over.length) return give('add', p, r);
    last = last || give('over', p, r);
  }
  // 开工了的走“换人”，每天投入照旧
  const days = c.cal.count(on ? c.today : b.canStart(k), by);
  if (days > 0)
    for (const out of k.people.filter(i => hot(b, i).length))
      for (const p of cand)
        for (let ratio = on ? k.ratio : Math.max(1, Math.ceil((b.leftNow(k) * 10) / (k.people.length * days) - 1e-9)) * 10; ratio <= (
          on ? k.ratio : 100
        ); ratio += 10) {
          const r = at(k.people.map(i => (i === out ? p.id : i)), ratio);
          if (r.ok && !r.over.length) return give('swap', p, r, out);
        }
  return last;
};
// 照上面那个办法去办的按钮：人和每天投入都带进去
export const helpAct = (c: Calc, me: Person | null, t: Task, h: Help, label?: string) => (
  t.state !== '进行中' ? btn(c, me, 'task.assign', { taskId: t.id, people: h.people, ratio: h.ratio }, label ? { label } : {})
    : h.out ? btn(c, me, 'task.swap', { taskId: t.id, fromId: h.out, toId: h.personId })
    : btn(c, me, 'task.split', { taskId: t.id, people: h.people })
);

// 照现在的人手赶不上，再加谁就赶得上最早要的那天。q 是 trial 的一条，人天照当场填的算；没有这样的人是 null
export const helpOf = (c: Calc, q: Tried) => {
  const t = T(c, q.id), by = c.wantBy(t);
  if (!q.can || !q.from || !q.end || !by || q.end <= by) return null;
  const h = helper(c, t, by, q.pd, q.from);
  return h ? { text: h.text, readyOn: h.end, people: h.people, ratio: h.ratio, act: h.act } : null;
};

// 这个日子是怎么来的：等前面的、等人空出来；都没有，就说从哪天做起、几人天。来得及也说，填的人才敢信
export const whyOf = (S: Say, c: Calc, q: Tried): string => {
  if (q.fixed || !q.end || !q.from || !q.start || !q.pd) return '';
  const t = T(c, q.id), by = c.wantBy(t), f = q.from, as = q.as || { count: 1, ratio: 100 }, go = f.canStart(f.one(q.id));
  const best = c.cal.add(go, Math.max(1, Math.ceil((q.pd * 100) / (Math.max(1, as.count) * as.ratio))) - 1),
    k = t.after.map(i => f.s.tasks[i])
      .filter(k => {
        const end = k && isOpen(k) && f.task[k.id].end;
        return end && c.cal.next(end) >= go;
      })
      .sort(B.by(k => f.task[k.id].end))
      .pop();
  // 平台写了人的，空不空说的是这个人，不是组里；组里换个人能更早，带上一句
  const his = q.by === '平台带的',
    alt = his && q.start > go
      ? seat(f, Object.assign({}, f.one(q.id), { suggest: Object.assign({}, t.suggest, { names: [] }) }), q.pd)
      : null,
    on = alt?.can ? alt.c.task[t.id].end : null;
  const l = [
    k
      && `前序${k.phase !== t.phase && (k.componentId || null) === (t.componentId || null) ? k.phase : `任务“${S.task(k.id)}”`}预计 ${S.date(f.task[k.id].end)}完成${by && q.end > by && best > by ? `，本任务最早 ${S.date(best)}${S.can(t)}` : ''}`,
    q.start > go && (
      his
        ? `DevOps 指定的${S.people(q.as?.people || [])}最早可从 ${S.date(q.start)}开始${alt && on && on < q.end ? `，改由${S.people(alt.v.people)}负责可提前至 ${S.date(on)}` : ''}`
        : `组内最早 ${S.date(q.start)}有可用人力`
    )
  ].filter(Boolean);
  return S.sp(
    l.length
      ? l.join('；')
      : `${S.date(q.start)}开始，工作量 ${B.num(q.pd)} 人天${as.count > 1 ? `，安排 ${as.count} 人` : ''}${as.ratio < 100 ? `，每天投入 ${as.ratio}%` : ''}`
  );
};

// 前面提前了、答的日子还没跟着改：接了还没定人，答的赶不上，照现在的人手又能比答的早。日子不替他改，只告诉他
const cbEarly = B.memo((c: Calc) => B.list(c.s.tasks).flatMap(t => {
  const said = waiting(t) && t.pd ? c.said(t) : null, fronts = t.reply?.fronts;
  if (!said || !fronts || !c.needsOf(t).some(w => w.ok === false)) return [];
  // 比接单时说的早了的前序，挑最后才好的那条
  const k = t.after.flatMap(i => {
    const now = c.s.tasks[i] && fronts[i] && c.endOf(c.s.tasks[i]);
    return now && now < fronts[i] ? [{ t: c.s.tasks[i], now, was: fronts[i] }] : [];
  })
    .sort(B.by('was'))
    .pop(),
    on = k && trial(c, [t.id])[0].end;
  if (!k || !on || on >= said) return [];
  const S = sayer(c),
    was = `原回复的就绪日为 ${S.date(said)}`,
    day = `${S.date(k.now)}完成`,
    front = `前序任务“${S.task(k.t.id)}”${k.t.state === '已完成' ? `已于 ${day}` : `预计 ${day}`}，比接单时早 ${B.daysBetween(k.now, k.was)} 天`;
  return [
    {
      taskId: t.id,
      groupId: t.groupId,
      on,
      title: S.sp(`${S.task(t.id)}：可提前至 ${S.date(on)}`),
      why: S.sp(`${front}。${was}`),
      text: S.sp(`${front}。按当前人力，“${S.task(t.id)}”${S.date(on)}${S.can(t)}，${was}`),
      note: S.sp(`按当前人力可提前至 ${S.date(on)}，待${S.leadNames(t.groupId) || `${S.group(t.groupId)}组长`}调整就绪日`)
    }
  ];
}));

// 不指定就是：我带的组里等接单的，和被请提前还没回的
const which = (c: Calc, p: { items?: { taskId: Id }[] | null; taskIds?: Id[] | null; groupId?: Id | null }, me: Person | null): Id[] => (
  p.items
    ? p.items.map(i => i.taskId)
    : p.taskIds || B.list(c.s.tasks)
      .filter(t =>
        (p.groupId ? t.groupId === p.groupId : me && isHead(c.s, t.groupId, me.id)) && (
          (waiting(t) && t.reply === null) || (canReply(c, t) && askOf(c, t))
        )
      )
      .map(t => t.id)
).filter(i => c.s.tasks[i]);
/** 照答的日子，来不来得及 */
interface Said {
  needs: Want[];
  /** 哪一步还没估 */
  unsure: string;
  ok: boolean | null;
  tone: 'ok' | 'bad' | 'idle';
  text: string;
}
const say = (S: Say, c: Calc, t: Task, on: Day | null): Said => {
  const w = wantsOf(c, t).map(k => Object.assign({}, k, {
    end: on,
    ok: !k.by || !on ? null : on <= k.by,
    late: k.by && on && on > k.by ? B.daysBetween(k.by, on) : 0
  })),
    at = (k: Want) => S.wantAt(k) || '该目标',
    bad = w.filter(k => k.ok === false),
    good = w.filter(k => k.ok),
    can = S.can(t);
  // 后一步还没估：赶得上封版，不等于来得及，不给绿的，话也说一半
  const wait = good.every(k => k.unsure) ? B.pick(S.s.tasks, good[0]?.unsure) : null,
    soft = wait ? `${wait.phase}工作量待估` : '',
    at1 = B.uniq(good.map(k => k.shiftId)),
    free = good.length > 0 && !at1.some(Boolean) ? S.date(B.min(good.map(k => k.by))) : '',   // 不随火车、只有 SE 写了日子的：没有班次，不写封版
    sealed = free || (
      at1.length === 1 && at1[0] ? `${S.date(c.shift[at1[0]].seal)}封版` : `${good.filter(k => k.shiftId).map(at).join('、')}封版`
    );
  return {
    needs: w,
    unsure: soft,
    ok: on ? !bad.length : null,
    tone: bad.length ? 'bad' : on && good.length && !soft ? 'ok' : 'idle',
    text: S.sp(
      !on ? '已接单，就绪日待定'
        : !w.some(k => k.by) ? `最早 ${S.date(on)}${can}，记为本组建议`
        : [
          `${S.date(on)}${can}`,
          ...bad.map(k => (k.shiftId ? S.late(k, t) : `晚于截止日（${S.date(k.by)}）${k.late} 天`)),
          free && !soft ? `可按期就绪，截止日为 ${free}`
            : soft ? `${bad.length ? `${good.map(at).join('、')}暂可按期就绪` : `暂可满足 ${sealed}`}，${soft}`
            : good.length ? (bad.length ? `${good.map(at).join('、')}可按期就绪` : '可按期就绪')
            : ''
        ]
          .filter(Boolean)
          .join('，')
    )
  };
};
// 回执里只答了一条的，一个班次一行，晚的在前（收起时只露第一行）：晚几天、需谁协调；来得及的写可按期。几个目标在同一班的，写最晚的那个
const byShift = (S: Say, c: Calc, t: Task, k: Said): string[] => {
  if (t.phase === '配合测试') return [];   // 跟着测试走，不和提测的截止日比
  const s = c.s, m = new Map<string, Want>(), can = S.can(t).slice(1);
  for (const w of k.needs.filter(w => w.by)) {
    const key = w.shiftId || w.targetId || '', old = m.get(key);
    if (!old || old.late < w.late) m.set(key, w);
  }
  return [...m.values()].sort(B.by(w => (w.ok === false ? 0 : 1))).map(w => {
    const g = B.pick(s.targets, w.targetId), own = w.ok === false && g ? mgrs(s, [g.trainId]) : [];
    return `${w.shiftId ? S.shift(w.shiftId) : g ? S.target(g.id) : `截止日 ${S.date(w.by)}`}：${w.ok === false ? `${S.point(t)}晚 ${w.late} 天${own.length ? `，需${S.people(own)}协调` : ''}` : `${w.unsure ? '暂' : ''}可按期${can}`}`;
  });
};
// 答复保存以后：来不来得及写进回执；晚了告诉这几列的管理人；几个组都答齐了，告诉他可以排期。点“接”和直接分人都走这里
const answered = (x: Run, c: Calc, S: Say, done: Id[]) => {
  const s = x.s, heard = (id: Id) => (o => (o ? asksOf(x.c, o).filter(a => !a.nudge) : []))(x.c.s.tasks[id]),
    late = (id: Id, end: Day) => heard(id).filter((q, i, l) => q.wantBy && end > q.wantBy && q.by !== x.by && l.findIndex(k => k.by === q.by) === i);
  for (const id of done) {
    const t = s.tasks[id], a = t.reply;
    if (!a) continue;
    if (t.state !== '等分配') a.readyOn = c.task[id].end;
    const end = c.endOf(t),
      k = say(S, c, t, end),
      bad = t.phase === '配合测试' ? [] : k.needs.filter(w => w.ok === false),
      own = mgrs(s, bad.length ? bad.flatMap(w => B.pick(s.targets, w.targetId)?.trainId || []) : trainsOf(s, t));
    if (done.length === 1 && a.how !== '退回' && end && k.needs.some(w => w.by)) {
      const l = byShift(S, c, t, k);
      if (!x.title.includes(S.date(end))) l.unshift(`${S.date(end)}${S.can(t)}`);
      l.forEach(q => x.line(q));
      if (k.unsure) x.line(`${k.unsure}，截止日可能提前`);
    } else if (end || a.how === '退回' || t.state === '等分配')
      x.line(
        `${S.task(id)}：${a.how === '退回' ? `已退回 SE，原因：${a.reason}` : `${k.text}${bad.length && own.length ? `，需${S.people(own)}协调` : ''}`}`
      );
    if (a.how !== '退回' && end) for (const q of late(id, end)) x.line(`比${S.person(q.by)}要求的 ${S.date(q.wantBy)}晚 ${B.daysBetween(q.wantBy!, end)} 天`);
    // 答的时候前面各是哪天好
    if (a.how !== '退回' && a.readyOn && t.state === '等分配')
      a.fronts = Object.fromEntries(
        t.after.flatMap(i => {
          const on = c.endOf(s.tasks[i]);
          return on ? [[i, on]] : [];
        })
      );
    if (a.how === '退回')
      x.tell(S.hand(t).who, `${S.group(t.groupId)}已退回任务：${S.taskFull(id)}，原因：${a.reason}`, link(id), `为“${S.task(id)}”重新分工`);
    else if (bad.length) {
      // 同一项几列的经理都请过的，一次都答到；这一答够了的，只告诉他可按期
      const asks = heard(id), unmet = asks.filter(k => !k.wantBy || !end || end > k.wantBy), ask = unmet[0] || null,
        met = asks.map(k => k.by).filter(i => i !== x.by && !own.includes(i) && !unmet.some(k => k.by === i)),
        stay = ask && x.c.endOf(x.c.s.tasks[id]) === end,
        q = coord(c).find(q => q.miss.some(m => bad.some(w => w.targetId === m.targetId)));
      x.tell(
        [...own, ...unmet.map(k => k.by)],
        ask
          ? `${S.group(t.groupId)}已回复：${S.subject(t)} ${stay ? '维持' : '预计'} ${S.date(end)}${S.can(t)}，${bad.length > 1 ? bad.map(w => S.late(w, t)).join('，') : `晚 ${bad[0].late} 天`}${a.reason ? `，原因：${a.reason}` : ''}`
          : `${S.group(t.groupId)}反馈延期：${S.taskFull(id)}，${S.date(end)}${S.can(t)}，${bad.map(w => S.late(w, t)).join('，')}${a.reason ? `。原因：${a.reason}` : ''}`,
        q && q.taskId ? link(q.taskId) : link(id),
        `协调“${S.task(id)}”的就绪日`
      );
      x.tell(met, `${S.group(t.groupId)}已回复：${S.subject(t)} 预计 ${S.date(end)}${S.can(t)}，不晚于你要求的日期${a.reason ? `。说明：${a.reason}` : ''}`, link(id));
    } else {
      // 各班都按期，也可能比某位经理要的那天晚：只对他说晚几天
      if (end) for (const q of late(id, end))
        x.tell(q.by, `${S.group(t.groupId)}已回复：${S.subject(t)} 预计 ${S.date(end)}${S.can(t)}，比你要求的 ${S.date(q.wantBy)}晚 ${B.daysBetween(q.wantBy!, end)} 天${a.reason ? `。说明：${a.reason}` : ''}`, link(id));
      const by = heard(id).map(q => q.by).filter(i => i !== x.by && !(end && late(id, end).some(q => q.by === i)));
      if (by.length && end)
        x.tell(
          by,
          `${S.group(t.groupId)}已回复：${S.subject(t)} 预计 ${S.date(end)}${S.can(t)}${k.unsure ? `，暂可按期，${k.unsure}` : k.needs.some(w => w.by) ? '，可按期就绪' : ''}${a.reason ? `。说明：${a.reason}` : ''}`,
          link(id)
        );
    }   // 请过提前的人等着听这一句；还是晚的，上面那句已经告诉管理人了
  }
  // 几个组都答了，还没排计划的目标，可以排了
  for (const g of B.uniq(done.flatMap(i => s.tasks[i].serves))
    .map(i => s.targets[i])
    .filter(g => g && c.live(g) && !g.plan && S.ready(g.id).ok))
    x.tell(
      mgrs(s, [g.trainId]),
      `待排期：${S.target(g.id)}，已派发的组均已回复，最早可排 ${S.shift(c.target[g.id].earliest)}`,
      { kind: 'target', id: g.id },
      `为“${S.target(g.id)}”排期`
    );
};

/** 接单时一起定的人 */
const CREW = { people: list(id('people'), 100), ownerId: id('people'), ratio: num(5, 100), startOn: day, count: num(0, 999) };
const REPLY = {
  taskId: must(id('tasks')),
  how: fill(word('接', '退回', '排不开'), '请选择接单或退回'),
  readyOn: day,
  pd: num(0, 999),
  reason: text(500),
  assign: obj(CREW)
};
export const workReply = def('work.reply', {
  // taskIds、items 都不给，就是本人组里等接单的全部
  in: { taskIds: list(id('tasks')), groupId: id('groups'), items: fill(list(obj(REPLY), 500), '请至少回复一项任务'), onlyReply: flag },
  name: (c, p) => {
    const l = (p.taskIds || (p.items || []).map(i => i.taskId)).map(i => T(c, i)).filter(Boolean);
    return !l.length || l.some(t => !t.reply) ? '接单'
      : l.every(t => waiting(t) && askOf(c, t)) ? (l.every(t => askOf(c, t)?.redo) ? '重新确认就绪日' : '回复提前请求')
      : l.every(waiting) ? '调整就绪日'
      : '回复';
  },
  need: 5,
  load: true,
  inside: true,
  // 自己组排超了才要写原因；连带让后面别的组超出的只提示，并通知那个组的组长
  loadOf: x => {
    const g = B.uniq((x.p.items || []).flatMap(i => x.c.s.tasks[i.taskId]?.groupId || []));
    return [...g, ...g.flatMap(i => x.c.members(i).map(p => p.id))];
  },
  why: p => B.uniq((p.items || []).map(i => (i.reason || '').trim()).filter(Boolean)).join('；'),   // 每条自己写过原因的，不用再写一遍
  own: (c, p, me) => {
    const l = which(c, p, me);
    return me
      && l.every(i => standsFor(c.s, T(c, i).groupId, me))
      && (l.length || (p.groupId ? standsFor(c.s, p.groupId, me) : ledBy(c.s, me.id).length))
      ? { level: 1 }
      : null;
  },
  ownNote: (c, p, me, S) => {
    const t = B.pick(c.s.tasks, which(c, p, me)[0]), g = p.groupId || t?.groupId;
    return g ? `由${S.group(g)}${S.leadNames(g) || '组长'}接单` : t ? '任务待分工，请先由 SE 指定负责组' : '由各组组长接单';
  },
  gate: (c, p, S, me) => {
    const l = which(c, p, me), t = l.length === 1 && T(c, l[0]);
    return !l.length ? '暂无待接单任务'
      : t && !t.groupId ? '任务待分工，请先由 SE 指定负责组'
      : t && !canReply(c, t) ? `当前状态为“${S.taskState(t).word}”，无需接单`
      : null;
  },
  form: (c, p, S, me) => {
    const ids = which(c, p, me),
      rows = trial(c, ids, p.items || []).map(q => {
        const t = T(c, q.id),
          asks = asksOf(c, t),
          ask = asks[0],
          re0 = ask && !ask.nudge && !q.fixed && t.reply ? t.reply.readyOn : null,
          re = re0 && re0 >= c.today ? re0 : null,
          w = wantsOf(c, t),
          must = B.min(w.map(k => k.by));
        return {
          // 被请提前的先答日子：停在原来答的那天，改早了还是说明原因，由组长定
          item: {
            taskId: q.id,
            how: '接',
            readyOn: q.fixed ? null : re && !p.items ? re : q.end,
            reason: '',
            pd: q.fixed ? undefined : q.pd,
            assign: re0 ? null : q.as
          },
          row: {
            taskId: q.id,
            as: q.as,
            name: S.taskFull(q.id),
            phase: t.phase,
            scope: t.scope || '',
            version: verText(c.s, t.versionId),
            verb: S.can(t),
            fixed: !!q.fixed,
            canBack: waiting(t) || manned(t),
            needs: w.map(k => wantRow(S, k, t)),
            mustText: must ? S.sp(`最早截止日 ${S.date(must)}`) : '截止日待定',
            quick: q.fixed
              ? []
              : [
                q.end && { on: q.end, text: S.sp(`按当前人力，${S.date(q.end)}`) },
                ...w.map(k => k.by && k.by >= c.today && { on: k.by, text: S.sp(`按 ${S.wantAt(k) || '该目标'}的截止日，${S.date(k.by)}`) })
              ].filter(k => !!k),
            pd: t.pd || null,
            refPd: t.refPd || null,
            pdBy: S.pdBy(t),
            refText: t.suggest && t.suggest.work && t.suggest.work !== '没写' ? S.sp(`DevOps 中为 ${t.suggest.work}，仅供参考`) : '',
            suggest: t.suggest || null,
            people: q.cand,
            mode: B.pick(c.s.groups, t.groupId)?.mode,
            by: q.by || '',
            front: S.front(t),
            why: whyOf(S, c, q),
            help: q.fixed ? null : helpOf(c, q),
            asked: ask ? { text: S.sp(ask.text), wantBy: ask.wantBy, by: S.person(ask.by) } : null,
            /** 都请过的，各要哪天都看得见，一次答完 */
            asks: asks.map(a => ({ text: S.sp(a.text), wantBy: a.wantBy, by: S.person(a.by) })),
            was: t.reply ? S.replyText(t.reply, t) : '',
            autoOn: q.end,
            note: q.fixed ? (S.man(t.groupId) === '定人数' ? '人数已安排，日期由系统计算。如需提前，请调整人数；无法提前的，请填写原因' : '人员已分配，日期由系统计算。如需提前，请调整人员；无法提前的，请填写原因')
              : !q.pd ? '工作量待估，填写后才能估算就绪日'
              : !q.can ? '组内暂无可用人力，可先接单，稍后再分配人员'
              : ''
          }
        };
      });
    return {
      title: ids.length === 1 ? `${act.name('work.reply', { taskIds: ids })}：${S.taskFull(ids[0])}` : `批量接单：${ids.length} 项任务`,
      now: ids.length ? [] : ['暂无待接单任务'],
      vals: { items: rows.map(r => r.item), onlyReply: !!p.onlyReply, reason: '' },
      opts: { rows: rows.map(r => r.row) },
      note:
        `${S.keep(B.pick(c.s.tasks, ids[0])?.groupId || p.groupId || null)}${ids.some(i => T(c, i).serves.some(k => (c.s.targets[k] || {}).plan)) ? '；正式计划不变' : ''}`
    };
  },
  check: (c, p, S, me) => {
    const its = p.items || [],
      auto = its.some(i => i.readyOn && !(i.assign && !p.onlyReply)) ? trial(c, its.map(i => i.taskId).filter(i => T(c, i)), its) : [];
    return {
      warnings: its.flatMap(i => {
        const on = i.readyOn;
        if (!T(c, i.taskId) || !B.isDate(on) || i.how === '退回' || (i.assign && !p.onlyReply)) return [];
        const q = auto.find(k => k.id === i.taskId), nm = its.length > 1 ? `${S.task(i.taskId)}：` : '';
        return [
          c.cal.isWork(on) ? null : `${nm}${S.date(on)}为非工作日，将按 ${S.date(c.cal.from(on))}计算`,
          q && q.end && c.cal.from(on) < q.end ? `${nm}按组内当前余量，最早为 ${S.date(q.end)}` : null
        ];
      }),
      errors: [
        its.length ? null : { field: 'items', text: '请至少回复一项任务' },
        ...its.flatMap(i => {
          const t = T(c, i.taskId), f = (k: string) => `items.${i.taskId}.${k}`, why = (i.reason || '').trim();
          if (!t) return [{ field: 'items', text: '有任务未找到，请刷新后重试' }];
          if (!t.groupId) return [{ field: f('how'), text: '任务待分工，请先由 SE 指定负责组' }];
          if (!canReply(c, t)) return [{ field: f('how'), text: `当前状态为“${S.taskState(t).word}”，无需接单` }];
          if (!i.how) return [{ field: f('how'), text: '请选择接单或退回' }];
          if (i.how === '退回')
            return [
              why ? null : { field: f('reason'), text: '请填写退回原因，供 SE 重新分工' },
              waiting(t) || manned(t) ? null : { field: f('how'), text: '任务已开始，不能退回。请先提测或取消任务' }
            ];
          if (!waiting(t))
            return [why ? null : { field: f('reason'), text: `日期由系统计算。如需提前，请调整${S.man(t.groupId) === '定人数' ? '人数' : '人员'}；无法提前的，请填写原因` }];
          const as = i.how === '接' && !p.onlyReply && i.assign,
            pd = i.pd || 0,
            was = t.reply?.how === '接' && askOf(c, t) ? t.reply.readyOn : null,
            again = !as && !!was && !!i.readyOn && was >= c.today && c.cal.from(i.readyOn) >= was;
          return [
            i.how === '排不开' && !i.readyOn ? { field: f('readyOn'), text: '请填写最早就绪日' } : null,
            (i.how === '排不开' || again) && !why ? { field: f('reason'), text: again ? '就绪日未提前，请填写无法提前的原因' : '请填写延期原因，供开发经理协调' } : null,
            i.readyOn && !as && (!B.isDate(i.readyOn) || i.readyOn < c.today) ? { field: f('readyOn'), text: '就绪日不能早于今日' } : null,
            as && !(pd > 0) ? { field: f('pd'), text: `请先填写预估工作量，再${S.assign(t.groupId)}` }
              : i.pd === null || i.pd === undefined ? null
              : V.pos(i.pd, f('pd'), '工作量须大于 0 人天；暂无法估算可留空'),
            ...(as && pd > 0 ? kit.asErr(c, Object.assign({ taskId: t.id, groupId: t.groupId, count: 1, pd }, i.assign), S, f('')) : [])
          ];
        })
      ]
    };
  },
  extra: (c, p, S, r) => ({
    rows: (p.items || []).filter(i => T(c, i.taskId)).map(i => {
      const t = T(c, i.taskId),
        as = r && i.how === '接' && !p.onlyReply && i.assign ? kit.landed(r.c, r.S, t.id) : null,
        on = as ? as.end : !waiting(t) ? c.endOf(t) : B.isDate(i.readyOn) ? c.cal.from(i.readyOn) : null,
        k = i.how === '退回' ? { needs: [], ok: null, tone: 'warn', text: '退回 SE 调整分工' } : say(S, c, t, on);
      return Object.assign({ taskId: t.id, readyOn: on, assign: as ? { dates: as.dates, ok: as.ok, text: as.text } : null }, k, {
        needs: k.needs.map(w => wantRow(S, w, t))
      });
    })
  }),
  run: x => {
    const s = x.s,
      p = x.p,
      S = x.S,
      n = { 接: 0, 退回: 0, 人: 0 },
      done: Id[] = [],
      proxy = (g: Id | null) => (headsOf(s, g).length && !isHead(s, g, x.by) ? `代${S.leadNames(g)}` : '');
    for (const i of p.items) {
      const t = s.tasks[i.taskId],
        free = waiting(t),
        how = i.how === '退回' ? '退回' : '接',
        as = i.how === '接' && free && !p.onlyReply && i.assign,
        crew = t.people.slice(),
        by = proxy(t.groupId);
      n[how]++;
      if (by) x.tell(headsOf(s, t.groupId), `${S.person(x.by)}已代${headsOf(s, t.groupId).length > 1 ? S.group(t.groupId) : '你'}${how === '接' ? '接单' : '退回任务'}：${S.taskFull(t.id)}`, link(t.id));
      t.reply = {
        how,
        readyOn: how === '退回' ? null : free ? (i.readyOn ? x.c.cal.from(i.readyOn) : null) : x.c.endOf(t),
        reason: (i.reason || '').trim(),
        on: x.today,
        by: x.by
      };
      if (free && i.pd) t.pd = i.pd;
      kit.askDone(x, t);
      if (!as) join(x, t.id);
      if (how === '退回' && !free) {
        x.tell(crew, `任务已退回 SE：${S.taskFull(t.id)}，请暂停处理`, link(t.id));
        Object.assign(t, { state: '等分配', people: [], count: 0, ownerId: null, startOn: null, plan: null });
        x.focus.push(...crew);
      }
      if (as && t.groupId) {
        n.人++;
        kit.assign(x, { count: 1, ...as, ratio: as.ratio ?? t.ratio, taskId: t.id, groupId: t.groupId, pd: i.pd }, true);
      }
      done.push(t.id);
      x.log(
        'task', t.id,
        `${S.group(t.groupId)}${by ? `（${by}操作）` : ''}${how === '退回' ? `退回任务：${S.task(t.id)}` : free ? `接单：${S.task(t.id)}${t.reply.readyOn && !as ? `，${S.date(t.reply.readyOn)}${S.can(t)}` : ''}` : `回复：${S.task(t.id)}，就绪日仍为 ${S.date(t.reply.readyOn)}`}`,
        { demandId: t.demandId, reason: t.reply.reason }
      );
    }
    // 估了人天，前面那几条要的日子往前挪了；他答的因此不够了，才告诉那个组长
    x.told = done;
    x.after((c, S) => answered(x, c, S, done));
    x.after((c, S) => kit.earlier(x, c, S, done));
    const t1 = done.length === 1 ? S.task(done[0]) : '', by1 = proxy(s.tasks[done[0]].groupId);
    x.link = done.length === 1 ? link(done[0]) : { page: 'team', params: {} };
    const old1 = done.length === 1 ? T(x.c, done[0]).reply : null, new1 = done.length === 1 ? s.tasks[done[0]].reply : null;
    // 接过单的再答一次，不写“已接单”；日子没变的写“就绪日维持”
    const again1 = old1 && (old1.how === '接' || !waiting(T(x.c, done[0]))),
      same1 = again1 && old1.readyOn && old1.readyOn === new1?.readyOn;
    x.title = done.length === 1
      ? (
        n.接
          && !n.人
          && !by1
          && old1
          && old1.how === '接'
          && old1.readyOn
          && new1?.readyOn
          && waiting(T(x.c, done[0]))
          && old1.readyOn !== new1.readyOn
          ? `已调整就绪日：${t1}，${S.date(new1.readyOn)}${S.can(s.tasks[done[0]])}`
          : n.接
            ? `已${by1}${again1 ? '回复' : '接单'}${n.人 ? `并${S.assign(s.tasks[done[0]].groupId)}` : ''}：${t1}${!n.人 && new1?.readyOn ? `，${same1 ? `就绪日维持 ${S.date(new1.readyOn)}` : `${S.date(new1.readyOn)}${S.can(s.tasks[done[0]])}`}` : ''}`
          : `已退回 SE：${t1}`
      )
      : [n.接 && `已接单 ${n.接} 项`, n.人 && `其中 ${n.人} 项已${S.assign(s.tasks[done[0]].groupId)}`, n.退回 && `已退回 ${n.退回} 项`]
        .filter(Boolean)
        .join('，');
    const bare = done.filter(i => s.tasks[i].state === '等分配' && s.tasks[i].reply?.how === '接');
    if (bare.length) x.line(S.keep(s.tasks[bare[0]].groupId), 9);
    // 接下来：日子算得出来的去分人；前面的还没说日子的，等说了再定
    if (bare.length)
      x.after((c1, S1) => {
        const g = assigner(s, s.tasks[bare[0]].groupId, x.by),
          hold = bare.filter(i => S1.noDate(s.tasks[i])),
          now = bare.filter(i => !hold.includes(i)),
          it = (l: Id[], more = false) => (l.length > 1 ? `${more ? '另外' : '这'} ${l.length} 项任务` : `“${S.task(l[0])}”`);
        if (!g) return;
        const name = g === x.by ? '你' : S.person(g),
          put = (text: string, first = '') => x.also.push({
            personId: g,
            name,
            text: `${first}${text}`,
            say: S.sp(`${first}${name}${text}`)
          });
        if (now.length) {
          put(`需为${it(now)}${S.assign(s.tasks[bare[0]].groupId)}`);
          if (g === x.by)
            x.act = {
              label: S.assign(s.tasks[bare[0]].groupId),
              to: now.length > 1
                ? { type: 'task.assignMany', payload: { taskIds: now } }
                : { type: 'task.assign', payload: { taskId: now[0] } }
            };
        }
        if (hold.length)
          put(
            `需为${it(hold, now.length > 0)}${S.assign(s.tasks[bare[0]].groupId)}`,
            `${B.uniq(hold.map(i => S1.ahead(s.tasks[i]))).join('、')}确定就绪日后，`
          );
      });
  },
});

/* ---------- 请组里提前、提醒 ---------- */
const nag = (t: Task) => t.reply === null && t.state === '等分配';   // 还没答的叫提醒；没答过、但已经定了人在做的，也是请提前
type Asking = { taskId?: Id | null; taskIds?: Id[] | null };
// 自己就是组长的，不提醒自己
const asked = (c: { s: State }, p: Asking): Task[] => (p.taskIds || [p.taskId]).flatMap(i => (i && T(c, i)) || []),
  notMe = (c: { s: State }, l: Task[], me: Person | null) => (me ? l.filter(t => !isHead(c.s, t.groupId, me.id)) : l);
// 默认想要哪天好：只看我管的火车；已经过了的不拿来要求别人，另放在 past
const askDue = (c: Calc, t: Task, me: Person | null) => {
  const runs = (i: Id) => !!me && cbRuns(c.s, me, c.s.targets[i]?.trainId),
    all = wantsOf(c, t),
    own = all.some(k => k.targetId && runs(k.targetId)),
    w = all.filter(k => k.by && (!own || !k.targetId || runs(k.targetId))),
    bad = w.filter(k => k.ok === false),
    l = (bad.length ? bad : w).flatMap(k => k.by || []);
  return { by: B.min(l.filter(d => d >= c.today)), past: B.min(l.filter(d => d < c.today)) };
};
// 答的日子已经过了的，不叫提前，叫重新确认
const askWord = (c: Calc, t: Task): [string, string] => (nag(t) ? ['提醒', '回复'] : c.stale(t) ? ['请', '重新确认'] : ['请', '提前']);
/** 替这个人请过的：本人请的，或者和他共管同一列的人请的。别的列的经理要的日子可能不一样，不算 */
export const askedFor = (s: State, t: Task, me: Person | null | undefined) => (a: Ask): boolean => (
  !!me && (a.by === me.id || trainsOf(s, t).some(i => [me.id, a.by].every(p => s.trains[i]?.managers.includes(p))))
);
// 一天只请一次
const sentToday = (s: State, t: Task, me: Person | null | undefined, today: Day) => (t.asks || []).some(a => !a.done && a.on === today && askedFor(s, t, me)(a));
export const workAsk = def('work.ask', {
  // all：换人的办法说全，不只说加谁
  in: { taskId: id('tasks'), taskIds: list(id('tasks')), wantBy: day, text: fill(text(60), '请填写补充说明'), all: flag },
  name: (c, p) => {
    const l = asked(c, p), g = B.pick(c.s.groups, l[0]?.groupId), t = l.find(t => !nag(t));
    return !g || !t ? '提醒' : `请${g.name}${askWord(c, t)[1]}`;
  },
  need: 4,
  quiet: true,
  train: (c, p) => asked(c, p).map(t => trainsOf(c.s, t)),    // 一条任务给几列火车做的，管其中一列就能催
  gate: (c, p, S, me) => {
    const l0 = asked(c, p), l = notMe(c, l0, me), today = l.filter(t => sentToday(c.s, t, me, c.today));
    return !l0.length ? '未找到该任务'
      : !l.length ? '该任务由本人所在组负责，可直接接单或调整人员'
      : l.every(t => !isOpen(t)) ? '任务已完成'
      : l.some(t => !t.groupId || S.hand(t).code === '退回') ? '任务待 SE 分工，暂无负责组'
      : today.length === l.length ? `今日已${nag(today[0]) ? '提醒' : '发送请求'}，待${S.join(B.uniq(today.map(t => S.group(t.groupId))), 3)}回复`
      : null;
  },
  form: (c, p, S, me) => {
    const l = notMe(c, asked(c, p), me),
      t = l[0],
      w = wantsOf(c, t),
      { by, past } = askDue(c, t, me),
      nw = nag(t),
      old = !nw && c.stale(t),
      h0 = nw || old || !by ? null : helper(c, t, by),
      h = h0 && p.all ? Object.assign({}, h0, { act: h0.all, text: h0.allText }) : h0;
    return {
      title: `${act.name('work.ask', p)}：${l.length > 1 ? `${l.length} 项任务` : S.taskFull(t.id)}`,
      now: [
        t.reply ? S.replyText(t.reply, t)
          : !nw ? c.endOf(t) ? `当前预计 ${S.date(c.endOf(t))}${S.can(t)}` : S.waitDay(t)
          : `${S.join(B.uniq(l.map(k => S.group(k.groupId))), 3)}尚未回复`,
        old ? ''
          : l.length === 1 && S.basisNote(w.filter(k => k.by)) ? `截止日${S.basisNote(w.filter(k => k.by))}`
          : w.filter(k => k.by).map(k => S.wantText(k, true)).join('；')
      ],
      vals: {
        wantBy: by,
        text: nw
          ? '请回复预计就绪日'
          : S.sp(
            old ? `原回复的 ${S.date(old)}已过，请重新确认就绪日`
              : h ? `能否${h.act}，在 ${S.date(by)}前${S.reach(t)}？`
              : !by && past ? `${S.dueName(t)} ${S.date(past)}已过，请回复最早${S.can(t)}的日期`
              : by ? `能否在 ${S.date(by)}前${S.reach(t)}？`
              : '能否提前就绪？'
          )
      },
      opts: { helper: h, needs: l.length > 1 ? [] : w.filter(k => k.by).map(k => Object.assign(wantRow(S, k, t), { readyOn: k.end })) },
      note: ''
    };
  },
  check: (c, p) => ({
    errors: [
      V.text(p.text, 'text', '请填写补充说明', 60),
      p.wantBy && !B.isDate(p.wantBy) ? { field: 'wantBy', text: '日期无效，请重新选择' }
        : p.wantBy && p.wantBy < c.today ? { field: 'wantBy', text: '希望就绪日不能早于今日' }
        : null
    ]
  }),
  run: x => {
    const S = x.S,
      l = notMe(x, asked({ s: x.s }, x.p), x.me).filter(t => isOpen(t) && !sentToday(x.s, t, x.me, x.today)),
      by0 = askDue(x.c, asked(x.c, x.p)[0], x.me).by,
      say1 = (t => (by0 && x.p.wantBy ? t.split(S.date(by0)).join(S.date(x.p.wantBy)) : t))(x.p.text.trim()),
      nw = nag(l[0]),
      old = !nw && !!x.c.stale(T(x.c, l[0].id)),
      gs = S.join(B.uniq(l.map(t => S.group(t.groupId))), 3);
    x.link = link(l[0].id);
    for (const t of l) {
      const [w0, w1] = askWord(x.c, T(x.c, t.id)), redo = w1 === '重新确认';
      (t.asks = t.asks || []).push(
        Object.assign(
          { by: x.me!.id, on: x.today, wantBy: x.p.wantBy || null, nudge: nag(t), text: say1, done: null },
          redo ? { redo } : {}
        )
      );
      x.log('task', t.id, `${w0}${S.group(t.groupId)}${w1}：${say1}`, { demandId: t.demandId });
      x.tell(
        headsTold(x.s, t.groupId),
        `${S.person(x.by)}${nag(t) ? '提醒你回复' : `请${S.group(t.groupId)}${w1}`}：${S.taskFull(t.id)}${!nag(t) && x.p.wantBy ? `，希望 ${S.date(x.p.wantBy)}${S.can(t)}` : ''}。${say1}`,
        link(t.id),
        nag(t) ? `回复“${S.task(t.id)}”的预计就绪日` : redo ? `重新确认“${S.task(t.id)}”的就绪日` : `确认“${S.task(t.id)}”能否提前`
      );
    }
    x.title = nw ? `已提醒${gs}回复预计就绪日` : old ? `已请${gs}重新确认，等待组长回复` : `已请${gs}提前${x.p.wantBy ? `至 ${S.date(x.p.wantBy)}` : ''}，等待组长回复`;
    x.line(say1);
    x.line(`组长调整就绪日后，延期提示会自动更新${l.every(t => t.serves.every(i => (x.s.targets[i] || {}).plan)) ? '，交付计划不变' : ''}`, 9);
  },
});

/* ---------- 需要协调的：全站只有这一个来源 ----------
   一份工作 × 对不上的那几个目标。被前面拖晚的不另起一条，挂在前面那条下面；互不相干的两份工作各出一条 */
const QUIET = 2;   // 满几个工作日没回，算要催的
const sentOn = (t: Task): Day => t.sentOn || t.on;
/** 一件要协调的事 */
export interface Coord {
  id: string;
  kind: '做晚了' | '排不开' | '日子' | '过期' | '没回复' | '期望';
  taskId: Id | null;
  /** 没回复的那几条 */
  taskIds?: Id[];
  t: Task | null;
  /** 对不上的几个目标 */
  miss: Want[];
  /** 还来得及的几个 */
  fine: Want[];
  /** 被它拖晚的，一条一句 */
  also: string[];
  end: Day | null;
  ask: Ask | null;
  /** 晚的都是排了计划的 */
  planned: boolean;
  tone: 'bad' | 'warn';
  targetIds: Id[];
  title: string;
  why: string;
  groupIds?: Id[];
  /** 几天没回了 */
  days?: number;
  leads?: string;
  trainIds: Id[];
}
/** 一条需求里还没回的几个组 */
export interface Quiet {
  demandId: Id;
  name: string;
  taskIds: Id[];
  groups: { groupId: Id; name: string; taskIds: Id[]; targetIds: Id[]; on: Day; /** 满两个工作日了 */ old: boolean }[];
  text: string;
  on: Day;
}
/** 一条任务，和它赶不上的一个目标 */
interface LateRow { t: Task; w: Want }
export const coord = B.memo((c: Calc) => buildCoord(c));
const buildCoord = (c: Calc): Coord[] => {
  const s = c.s,
    S = sayer(c),
    out: Omit<Coord, 'trainIds'>[] = [],
    map = new Map<Id, { t: Task; miss: Want[]; also: string[] }>(),
    covered = new Set(),
    early = (t: Task) => cbEarly(c).find(q => q.taskId === t.id)?.note,
    shut = (i: Id | null) => !!i && c.shift[i].seal <= s.today,   // 封版了的不再按那一班报晚几天，去“封版了，还有几个没定”里定改到哪一班
    lateAt = (t: Task) => c.needsOf(t).filter(
      k => k.ok === false && k.targetId && c.live(s.targets[k.targetId]) && !c.codeIn(s.targets[k.targetId]) && !shut(k.shiftId)
    );
  // 按目标归拢：每个目标有哪几条任务赶不上
  const at = new Map<Id, LateRow[]>();
  for (const t of c.open())
    if (
      t.groupId
      && !c.loose(t)
      && t.phase !== '配合测试'
      && c.endOf(t)
      && t.serves.some(i => s.targets[i] && c.live(s.targets[i]) && !c.codeIn(s.targets[i]))
    ) for (const w of lateAt(t)) if (w.targetId) B.ensure(at, w.targetId, () => []).push({ t, w });
  const behind = (t: Task, l: LateRow[]) => l.some(k => k.t !== t && t.after.includes(k.t.id));
  // 假设前面那条按时好了，后面几条照组里的人手重排一遍：还是赶不上的，是它自己排不开，不算被前面拖的
  const solo = new Map<string, Set<Id>>(),
    selfLate = (f: Task, l: LateRow[]): Set<Id> => {
      const by = l.find(k => k.t === f)?.w.by;
      return by
        ? B.ensure(solo, `${f.id}|${by}`, () => {
          const rest = l.filter(k => k.t !== f).sort(B.by(k => PH.indexOf(k.t.phase))),
            reply: Reply = { reason: '', on: s.today, by: null, ...f.reply, how: '接', readyOn: by },
            ts: Task[] = [
              { ...f, state: '等分配', people: [], after: [], reply },
              ...rest.filter(k => waiting(k.t)).map(k => ({ ...k.t, reply: null }))
            ];
          return new Set(
            trial(calcWith(c, ts), rest.map(k => k.t.id), [], c).flatMap((q, n) => {
              const due = rest[n].w.by;
              return q.end && due && q.end > due ? [q.id] : [];
            })
          );
        })
        : new Set();
    };
  for (const [id, l] of at) {
    const own = l.filter(k => !behind(k.t, l)).sort((a, b) => b.w.late - a.w.late),
      heads = own.length ? own : [l[0]],
      at1 = (t: Task) => B.ensure(map, t.id, () => ({ t, miss: [], also: [] }));
    covered.add(id);
    for (const k of heads) at1(k.t).miss.push(k.w);
    for (const k of l.filter(k => !heads.includes(k))) {
      const o = at1((heads.find(h => k.t.after.includes(h.t.id)) || heads[0]).t),
        text = S.sp(
          `“${S.task(k.t.id)}”${selfLate(o.t, l).has(k.t.id) ? '自身也晚' : '随之晚'} ${k.w.late} 天${early(k.t) ? `，${early(k.t)}` : ''}`
        );
      if (!o.also.includes(text)) o.also.push(text);
    }
  }
  const trainOf = (k: Want) => B.pick(s.targets, k.targetId)?.trainId;
  // 上文写了火车就够；同一列火车有两个目标的，带上班次或目标名才分得清
  for (const { t, miss, also } of map.values()) {
    const all = c.needsOf(t).filter(k => k.targetId),
      at2 = (k: Want) => {
        const train = trainOf(k), same = all.filter(q => trainOf(q) === train);
        return !train || !k.targetId ? ''
          : same.length < 2 ? S.train(train)
          : k.shiftId && same.every(q => q === k || q.shiftId !== k.shiftId) ? S.shift(k.shiftId)
          : S.target(k.targetId);
      };
    const end = c.endOf(t),
      fine = c.needsOf(t).filter(k => k.ok && k.targetId),
      free = t.state === '等分配',
      a = t.reply,
      tight = free && a && a.reason;
    out.push({
      id: `coord:${t.id}`,
      kind: !free ? '做晚了' : tight ? '排不开' : '日子',
      taskId: t.id,
      t, miss, fine, also, end,
      ask: askOf(c, t),
      planned: !free && miss.every(k => k.basis === '计划'),
      tone: 'bad',
      targetIds: miss.flatMap(k => k.targetId || []),
      title: S.lateTitle(t, Math.max(...miss.map(k => k.late)), S.byLead(t)),
      why: S.sp(
        [
          `${S.dayOf(t, end)}${tight ? `，原因：${a.reason}` : ''}`,
          [
            `${at2(miss[0])}的${S.dueName(t)}为 ${S.date(miss[0].by)}`,
            ...miss.slice(1, 2).map(k => `${at2(k)}为 ${S.date(k.by)}`),
            miss.length > 2 ? `共 ${miss.length} 个目标延期` : '',
            fine.length ? `${S.join(B.uniq(fine.map(at2)), 2)}${fine.some(k => k.unsure) ? '暂' : ''}不受影响` : ''
          ]
            .filter(Boolean)
            .join('，'),
          early(t)
        ]
          .filter(Boolean)
          .join('。')
      )
    });
  }
  // 任务都对得上，目标还是赶不上：等别的需求，或者封版日前合不进来
  for (const g of B.list(s.targets)) {
    if (
      !c.live(g)
      || !g.plan
      || c.codeIn(g)
      || covered.has(g.id)
      || shut(g.plan)
      || c.target[g.id].forecast === g.plan
      || g.misses.some(m => m.shiftId === g.plan)
    ) continue;
    const k = S.causes(g.id, g.plan).at(0), t = (k?.taskIds || []).map(i => s.tasks[i]).find(t => isOpen(t) && t.groupId) || null;
    covered.add(g.id);
    out.push({
      id: `late:${g.id}`,
      kind: '做晚了',
      taskId: t ? t.id : null,
      t,
      miss: [{ targetId: g.id, shiftId: g.plan, basis: '计划', by: null, end: null, ok: false, late: k?.late || 0 }],
      fine: [],
      also: [],
      end: t ? c.endOf(t) : null,
      ask: t ? askOf(c, t) : null,
      planned: true,
      tone: 'bad',
      targetIds: [g.id],
      title: S.sp(`${S.target(g.id)}：预计延期`),
      why: S.lateWhy(g.id)
    });
  }
  for (const t of B.list(s.tasks))
    if (c.stale(t)) {
      const ids = t.serves.filter(i => s.targets[i] && c.live(s.targets[i]));
      if (ids.length)
        out.push({
          id: `stale:${t.id}`,
          kind: '过期',
          taskId: t.id,
          t,
          miss: [],
          fine: [],
          also: [],
          end: null,
          ask: askOf(c, t),
          planned: false,
          tone: 'bad',
          targetIds: ids,
          title: S.sp(`${S.task(t.id)}：回复的就绪日 ${S.date(c.stale(t))}已过`),
          why: S.sp(`${S.group(t.groupId)}尚未${S.assign(t.groupId)}，须重新确认就绪日`)
        });
    }
  for (const q of unanswered(c, () => true)) {
    const l = q.groups.filter(g => g.old);
    if (!l.length) continue;
    const on = B.min(l[0].on, l.map(g => g.on)),
      ids = l.flatMap(g => g.taskIds),
      who = (g: { groupId: Id; name: string }) => (S.leadNames(g.groupId) || `${g.name}组长`),
      away = B.uniq(l.map(g => S.leadAway(g.groupId)).filter(Boolean));
    out.push({
      id: `quiet:${q.demandId}`,
      kind: '没回复',
      taskId: ids[0],
      taskIds: ids,
      t: s.tasks[ids[0]],
      miss: [],
      fine: [],
      also: [],
      end: null,
      ask: askOf(c, s.tasks[ids[0]]),
      planned: false,
      tone: 'warn',
      groupIds: l.map(g => g.groupId),
      days: B.daysBetween(on, s.today),
      leads: S.join(l.map(who), 2),
      targetIds: B.uniq(l.flatMap(g => g.targetIds)),
      title: S.sp(`${q.name} · ${S.join(l.map(g => g.name), 2)} ${B.daysBetween(on, s.today)} 天未回复`),
      why: S.sp(`${S.date(on)}派发给${S.join(l.map(who), 2)}，共 ${ids.length} 项任务${away.length ? `。${away.join('，')}` : ''}`)
    });
  }
  for (const g of B.list(s.targets).filter(g => c.live(g) && g.expect && !covered.has(g.id) && !shut(g.plan))) {
    const d = S.gap(g.id), why = !g.plan && c.wantShift(g.id).gone ? S.goneText(g.id) : d && d.days > 0 && !d.agreed ? d.text : null;
    if (why === null) continue;
    out.push({
      id: `gap:${g.id}`,
      kind: '期望',
      taskId: null,
      t: null,
      miss: [],
      fine: [],
      also: [],
      end: null,
      ask: null,
      planned: true,
      tone: 'warn',
      targetIds: [g.id],
      title: S.sp(`${S.target(g.id)}：与产品期望不符`),
      why
    });
  }
  const sealOf = (g: Target) => (g.plan ? c.shift[g.plan].seal : null),
    soon = (q: Coord) => B.min(q.miss.map(k => k.by), q.targetIds.map(i => sealOf(s.targets[i]))) || '9';
  return out.map(q => Object.assign(q, { trainIds: B.uniq(byTrain(s, q.targetIds).map(i => s.targets[i].trainId)) })).sort(
    (a, b) => (a.tone === 'bad' ? 0 : 1) - (b.tone === 'bad' ? 0 : 1) || (soon(a) < soon(b) ? -1 : 1)
  );
};

// 一条需求里还有哪几个组没回。old：发出去满两个工作日了
export const unanswered = (c: Calc, trainOk: (trainId: Id) => boolean): Quiet[] => {
  const s = c.s, S = sayer(c), m = new Map<Id, Task[]>();
  for (const t of c.open())
    if (S.hand(t).code === '等接单' && t.serves.some(i => s.targets[i] && c.live(s.targets[i]) && trainOk(s.targets[i].trainId)))
      B.ensure(m, t.demandId, () => []).push(t);
  return [...m].map(([demandId, ts]) => {
    const groups = B.uniq(ts.flatMap(t => t.groupId || [])).map(g => {
      const l = ts.filter(t => t.groupId === g), on = B.min(sentOn(l[0]), l.map(sentOn));
      return {
        groupId: g,
        name: S.group(g),
        taskIds: l.map(t => t.id),
        targetIds: B.uniq(l.flatMap(t => t.serves)).filter(i => s.targets[i] && c.live(s.targets[i])),
        on,
        old: c.cal.gap(on, s.today) >= QUIET
      };
    });
    return {
      demandId,
      name: s.demands[demandId].name,
      taskIds: ts.map(t => t.id),
      groups,
      text: S.sp(S.waitFor(groups.map(g => g.name))),
      on: B.min(sentOn(ts[0]), groups.map(g => g.on))
    };
  });
};

export { wantRow, askOf, canReply, cbEarly as early, say as saySaid };
