// 引入（按 RR、按部件版本、从文件）、关联 RR、纳入管理、指到一条需求、刷新、处理平台的变化、部件清单和版本候选。
// 取数都在 pull 里先做完，这里只收 pullId，保存的就是人看过的那一份。
import * as B from './base.ts';
import { fill, flag, id, list, map, must, obj, or, orNull, text, word, type Done, type In } from './fields.ts';
import { def, defs } from './registry.ts';
import { calcFresh, isOpen } from './calc.ts';
import { sayer, sp } from './say.ts';
import {
  carries, comp, outOf, pull as P, serveFor, source as X, ver, who, type ArRow, type LookupRR, type LookupVersions, type Matcher, type NewComp, type Orphan, type Ref,
  type Gap, type Near, type RrGroup, type SrRow, cnt, nearAsk, nearText, nearWhy, plural, rrAsk, rrExample, rrGiven, rrLikes, rrNo, rrOwner, rrSame, rrsOf, rrStray, staysIn, tally
} from './source.ts';
import { V, act, byRole, headsTold, levelOf, linksAll, manages, mgrs, notMine, runs, seAll } from './act.ts';
import { groupsFrom, isHead, ledBy } from './crew.ts';
import { OWN, autoTarget, newContent, newTarget, products, rrErr, rrLine, shiftOpts } from './act-demand.ts';
import { setPlan } from './act-version.ts';
import { newTask, work } from './act-work.ts';
import { rrKey, rrMark, type Pull, type Row, type Ver, type Why } from './pull.ts';
import { now as ctxNow } from './ctx.ts';
import type {
  Ar, Calc, Component, Content, Day, Demand, Diff, DiffKind, FieldError, Got, Group, Hit, Id, Link, Person, RefreshAt, RefreshGap, Run,
  Say, Sr, State, Suggest, Target, Task, Up, Version
} from './types.ts';

type Nos = readonly string[];
/** 取数的那一份 */
const PULL = { pullId: text(100) };
type Pulled = In<typeof PULL>;
/** 一次引入的单据最多几条：文件最多 5000 行，加上看板上已有的 */
const MANY = 10_000;
/** 给哪几列用：SR 号 → 火车 */
const SERVE = { serveTrains: map(orNull(list(id('trains'), 100)), text(200), MANY) };
type Served = In<typeof SERVE>;
/** 文件里写的新部件，勾了要加进部件清单的那几个 */
const COMPS = { newComps: list(text(500), MANY) };
/** 引入时人勾的、选的，都按单号记 */
const PICKS = {
  ...PULL,
  ...SERVE,
  manage: list(text(200), MANY),
  bind: map(orNull(or(word('new'), id('tasks'))), text(200), MANY),
  /** 内容的编号，或者新增那一项的名字 */
  content: map(orNull(text(200)), text(200), MANY)
};
type Picks = In<typeof PICKS>;

const D = (c: Calc, p: { demandId: Id }): Demand => c.s.demands[p.demandId];
const dl = (id: Id): Link => ({ kind: 'demand', id });

/* ---------- 引入：两条路径共用 ---------- */
const strip = (n: string) => n.replace(/（.*?）$/, '');
const compOf = (s: State, k: Id | null | undefined): string => B.pick(s.components, k)?.name || '';
interface Slip { manage: string[]; bind: Record<string, Id | null>; content: Record<string, string> }
const defaults = (c: Calc, demandId: Id | null | undefined, srs: readonly SrRow[]): Slip => {
  const cs = demandId ? c.contentsOf(demandId) : [], { manage, bind, content }: Slip = { manage: [], bind: {}, content: {} };
  for (const r of srs) {
    if (r.manage) manage.push(r.no);
    for (const a of r.ars) {
      if (a.manage) manage.push(a.no);
      if (a.match) bind[a.no] = a.match.id;
      else if (a.pick === null) bind[a.no] = null;
    }
    const k = c.s.srs[r.no], same = cs.find(x => x.name === strip(r.name) || strip(r.name).startsWith(x.name));
    // 已放好的照旧；放在别的需求里的不算
    content[r.no] = cs.find(x => x.id === k?.contentId)?.id || (cs.length === 1 ? cs[0].id : same ? same.id : '');
  }
  return { manage, bind, content };
};
// 每个要纳入管理的 AR 对上哪条任务：给页面摆的，和还没选清的。早就在管的不算这次引入的，没挂任务也不问
interface ArPick {
  no: string;
  name: string;
  versionText: string;
  workText: string;
  candidates: ArRow['candidates'];
  /** null 是有几条、要人选 */
  pick: ArRow['pick'];
  text: string;
}
const arPicks = (rows: readonly SrRow[]): ArPick[] => rows.flatMap(r => r.ars).filter(a => !a.task && !a.managed).map(a => ({
  no: a.no,
  name: a.name,
  versionText: a.versionText,
  workText: a.workText,
  candidates: a.candidates,
  pick: a.pick,
  text: a.pickText
}));
const pickErr = (l: readonly ArPick[], p: Pick<Picks, "manage" | "bind">): FieldError[] => l.filter(
  a => !p.manage || p.manage.includes(a.no)
).flatMap(a => {
  const to = p.bind?.[a.no], field = `bind.${a.no}`;
  if (!to) return a.pick === null ? [{ field, text: `${a.no} ${a.name}可能与看板已有任务重复，请选择要关联的任务，或选择新建` }] : [];
  // 网页传来的编号，只认这条需求下给过的候选：别的需求、别人的任务不能挂过来
  return to === 'new' || a.candidates.some(k => k.id === to) ? [] : [{ field, text: `${a.no} 不能关联所选任务，请重新选择` }];
});
// 放进哪项内容也一样，只能是这条需求自己的。写的是名字的，是要新增一项；已经放好的不再动，不用看
const contentErr = (c: Calc, demandId: Id | null | undefined, srs: readonly SrRow[], p: Picks): FieldError[] => srs.filter(r => {
  const to = B.pick(c.s.contents, p.content?.[r.no]);
  return to && to.demandId !== demandId && !B.pick(c.s.srs, r.no)?.contentId;
}).map(r => ({ field: `content.${r.no}`, text: `${r.no} 所选交付内容不属于该需求，请重新选择` }));
const byErr = (c: Calc, p: { byId?: Id | null }): FieldError | null => (
  p.byId && !pms(c).some(k => k.id === p.byId) ? { field: 'byId', text: '请选择产品作为负责人' } : null
);
const toPick = (n: number) => ({ toPick: { n, text: n ? sp(`还有 ${n} 项待选择`) : '' } });
// act-demand.ts 里能当产品负责人的那几个
const pms = (c: Calc): Ref[] => products(c);
const isPm = (me: Person | null): me is Person => !!me && me.roles.includes('产品');
const isSe = (me: Person | null): me is Person => !!me && me.roles.some(r => ['SE', 'SE 组长'].includes(r));
// 看板上还没有 RR 号的需求：同名的一定要人认，别的也能选。只按名字提示，不自己合
const maybeSame = (c: Calc, name: string) => {
  const S = sayer(c),
    all = B.list(c.s.demands).filter(d => !d.rr && d.kind === '需求').map(
      d => ({ id: d.id, name: d.name, text: S.sp(`${S.asker(d)}${d.by ? '提出' : ''}，${S.progress(d.id)}`) })
    ),
    same = all.filter(d => d.name.trim() === (name || '').trim());
  return { need: same.length > 0, same, others: all.filter(d => !same.includes(d)) };
};
/* 平台的一行登记成看板里的一条。demandId 是归哪条需求，空的是上级待核实。q 是取数的那一份，up 是上级查得怎么样 */
const got = (q: Pull): Got => ({ by: q.by, on: q.on, pull: q.id, ...(q.args.file ? { file: true } : {}) }),
  /** 上级是谁、哪天给的，全在这里写。no 是平台写的上级原文，没写的、随手写的记 null */
  upBy = (q: Pull, no?: string | null): Sr['upGot'] => ({
    ...got(q), ...(no === undefined || q.args.file ? {} : { no: no && !rrStray(ctxNow().state, q, no) ? no : null })
  }),
  upOf = (q: Pull, no: string | null | undefined): Up => (
    no === undefined ? '没取到' : !no ? '没写' : q.why[no] === '没权限' ? '没权限' : q.why[no] ? '没取到' : '有'
  );
// 上级待核实的再认一遍：现在看得到了就改成“有”；还是看不到的，留着原来的原因；没连上的不改。upGot 是这个原因谁、哪天查的。
// 写着“有”、这次又没看到的不动：上级可能是人从 Excel 填的，不能记成来源给的。平台给过的号，文件里也有，还算平台给的
const upNow = (q: Pull, r: Sr, no: string): boolean => {
  const rr = q.rr.get(no), was = r.up, upGot = q.args.file && r.upGot && !r.upGot.file
    ? r.upGot
    : upBy(q, rr ? no : q.sr.get(r.no)?.up ?? r.upGot?.no);
  if (rr) Object.assign(r, { up: '有', upName: rr.name, upGot });
  else if (q.why[no] !== '没连上' && was !== '有' && upOf(q, no) === was) r.upGot = upGot;
  return !!rr && was !== '有';
};
// 来源这次写的上级是 up。人填的，和看板上这个号一样，才从这次起算来源给的；来源给过的，跟着平台现在写的
const gave = (q: Pull, r: Sr, up: string) => {
  const now = upBy(q, up);
  if (r.upGot ? !q.args.file && (r.upGot.file || r.upGot.no !== now!.no) : up === r.rrNo) r.upGot = now;
};
// 上级待核实的归到一条需求：号跟着需求，平台原来写的那个留着
const intoDemand = (r: Sr, d: Demand) => {
  if (r.upGot && !r.upGot.file && !r.bound && r.rrNo && r.upGot.no === undefined) r.upGot.no = r.rrNo;
  Object.assign(r, { demandId: d.id, rrNo: d.rr, up: '有' });
};
// 来源这次给出的 RR 自己，看板上有这条需求的记下来：以后分批来的、只差写法的，靠它分清。
// 文件的只在写了标识时记，不盖平台的；平台这次没给标识，以前记的留着
const markRr = (x: Run, q: Pull) => {
  const s = x.s, { row } = rrSame(s, q), rrs = rrsOf(s), from = q.args.file ? null : ctxNow().platform?.key;
  for (const { rr } of B.list(s.demands)) {
    const one = rr ? row(rr) : undefined, had = B.pick(rrs, rr);
    if (!rr || !one || (from === null && (!one.id || (had && !had.file)))) continue;
    const { file, ...old } = had ?? {};
    rrs[rr] = { ...(file || old.from === from ? old : {}), ...rrMark(one, from) };
  }
  s.refresh.rrs = rrs;
};
// 平台上的部件没见过就登记；文件里写的可能是写错字，人勾了的才加（见 addComps），这里只认已有的
const putOf = (x: Run, q: Pull, r: Row) => X.put(x, r, !q.args.file);
const addComps = (x: Run, q: Pull, names: readonly string[] | null | undefined) => {
  if (!q.args.file) return;
  const left = [];
  for (const k of X.newComps(x.s, q)) {
    if (names?.includes(k.name)) k.rows.forEach(r => X.put(x, r));
    else left.push(k);
  }
  if (left.length)
    x.line(x.S.sp(
      `未加入部件清单：${x.S.join(left.map(k => k.name), 3)}。${left.reduce((n, k) => n + k.n, 0)} 条单据仅保留部件名称，不关联部件`
    ), 5);
};
const newSr = (x: Run, q: Pull, r: Row, demandId: Id | null): Sr => (
  x.s.srs[r.no] = {
    no: r.no,
    rrNo: (demandId && x.s.demands[demandId].rr) || r.up || null,
    up: demandId ? '有' : upOf(q, r.up),
    upGot: upBy(q, r.up),
    name: r.name || r.no,
    ...putOf(x, q, r),
    demandId,
    contentId: null,
    serve: [],
    managed: false,
    hits: [],
    missing: '',
    got: got(q)
  }
);
const newAr = (x: Run, q: Pull, r: Row): Ar => (
  x.s.ars[r.no] = {
    no: r.no,
    srNo: r.up || null,
    up: upOf(q, r.up),
    name: r.name || r.no,
    ...putOf(x, q, r),
    dev: X.names(r.dev),
    test: X.names(r.test),
    work: r.work === undefined ? null : r.work,
    unit: r.unit || '',
    workKind: r.workKind || '',
    managed: false,
    hits: [],
    missing: '',
    got: got(q)
  }
);
// 只查到 AR、看不到它的上级 SR：先替上级留个位置，只有编号。以后取到了再补上
const stub = (x: Run, q: Pull, a: Row, no: string): Sr => (
  x.s.srs[no] || (
    x.s.srs[no] = {
      no,
      rrNo: null,
      up: '没取到',
      upGot: got(q),
      why: q.why[no] || '没查到',
      name: `${q.why[no] === '没权限' ? '无权查看的' : '未取得的'} SR（${a.name}的上级）`,
      componentId: null,
      compText: '',
      versionId: null,
      verText: '',
      demandId: null,
      contentId: null,
      serve: [],
      managed: false,
      hits: [{ how: '补', from: a.no }],
      missing: X.why(q.why[no]),
      stub: true,
      got: got(q)
    }
  )
);
// 占位的取到了，补成一条正常的
const unstub = (x: Run, q: Pull, r: Sr, now: Row) => {
  if (r.stub) {
    Object.assign(r, { name: now.name || r.no, rrNo: r.demandId ? r.rrNo : now.up || null, got: got(q) }, putOf(x, q, now));
    if (!r.demandId) Object.assign(r, { up: upOf(q, now.up), upGot: upBy(q, now.up) });
    delete r.stub;
    delete r.why;
  }
};
// 上级待核实的，记下来，不进任何人的待办
const keep = (x: Run, q: Pull, o: Orphan, how: Hit) => {
  const add = (no: string) => {
    if (!x.s.ars[no]) hitBy(newAr(x, q, rowOf(q.ar, no)), how);
  };
  if (o.kind === 'SR') {
    if (!x.s.srs[o.no]) hitBy(newSr(x, q, rowOf(q.sr, o.no), null), hitOf(o, how));
    for (const a of o.ars) add(a.no);
  } else if (o.up) {
    stub(x, q, rowOf(q.ar, o.no), o.up);
    add(o.no);
  }
};
const keepAll = (x: Run, q: Pull, L: LookupVersions) => {
  for (const o of L.orphans) keep(x, q, o, { how: '版本', versionId: o.versionId });
};
// 平台的一处变化。同样的事还没过去，只提一次；过去了（over）又发生，算新的一次
type NewDiff = Partial<Diff> & { kind: DiffKind; no: string; title: string; text: string };
const addDiff = (x: Run, key: string, d: NewDiff): Diff | null => {
  if (B.list(x.s.diffs).some(q => q.key === key && !q.over)) return null;
  const id = x.id('X');
  return (
    x.s.diffs[id] = Object.assign(
      { id, key, on: x.today, status: '等处理', how: '', targetIds: [], taskIds: [], shiftId: null, from: '', to: '' },
      d
    )
  );
};
// 放进哪项内容说不准的，等 SE 选
const park = (x: Run, sr: Sr, d: Demand) => {
  const q = addDiff(x, `新增SR|${sr.no}`, {
    kind: '新增 SR',
    no: sr.no,
    demandId: d.id,
    title: `${d.name} · 新增 ${sr.no} ${sr.name}`,
    text: `${X.verText(sr.compText, sr.verText)}，所属交付内容待选择`,
    to: sr.no
  });
  if (q) x.tell(diffWho(x.s, q), `新增 SR 待核对：${d.name} · ${sr.no}，请选择所属交付内容`, dl(d.id), `为 ${sr.no} 选择交付内容`);
  return q;
};
// 过去了的变化：没处理的不用再处理，以后再发生算新的一次
const drop = (x: Run, d: Diff, how: string) => {
  d.over = true;
  if (isLeft(d)) Object.assign(d, { status: '已处理', how, doneOn: x.today });
};
// RR 号以平台写的为准（Q-5）：是同一个号、写法不一样的，改成平台的写法，存着旧号的地方一起改。
// 先办这一步，后面拿号去比的就都对得上。q 是这次取的。nos 里不是平台这次带回来的（文件里的、以前存下的），只用来找到是哪条需求：
// 看板现在的写法平台认得就不改，不认得才改，也是改成平台的写法，不照文件的（R-32、R-34）。
// only 是单条刷新选中的需求，别的不碰。sure 是说不准、人认了就是它的那条，号就改成 nos 里这个；平台没给过这个号的，留看板的
const useNo = (x: Run, nos: Iterable<string | null | undefined>, q?: Pull, only?: Id, sure?: Demand) => {
  const s = x.s, all = [...new Set(nos)], one = rrSame(s, q), find = rrOwner(s, q, one),
    owner = (no: string | null | undefined) => find(no) ?? sure, likes = rrLikes(), to = new Map<string, string>(),
    came = new Set(q ? [...q.rr.keys(), ...[...q.sr.values()].map(r => r.up)] : []),
    own = (no: string | null | undefined) => !!no && !!q?.rr.has(no);
  for (const given of [...all.filter(own), ...all]) {            // 来源有这条 RR 的，比只在下级上写着的准
    const d = owner(given);
    // 来源写的和看板一样，就没有要改的
    if (!given || !d?.rr || given === d.rr || to.has(d.rr) || (only && d.id !== only)) continue;
    // 下级上随手写的、平台没有这条，不拿它换掉看板的
    if (!sure && one.none(given)) continue;
    // 两种写法下级上都有、其中一种就是现在这个的，不改，免得来回换
    if (!sure && came.has(d.rr) && !own(given)) continue;
    const no = sure ? (one.far(given) ? given : d.rr) : came.has(given) && !q?.args.file ? given : rrNo(d.rr, likes).no;
    // 要改成的号已经是另一条需求的，不改，免得两条同号
    if (no === d.rr || owner(no) !== d) continue;
    to.set(d.rr, no);
    const text = `RR 号改为 ${no}，原登记为 ${d.rr}`;
    if (to.size <= 3) x.line(`“${d.name}”的 ${text}`);
    x.log('demand', d.id, text, { demandId: d.id });
  }
  if (!to.size) return;
  if (to.size > 3) x.line(`另有 ${to.size - 3} 条需求的 RR 号也改为来源的写法`);
  const now = (no: string) => to.get(no) ?? no, keyNow = (key: string) => (key.startsWith('rr:') ? `rr:${now(key.slice(3))}` : key);
  for (const d of B.list(s.demands)) if (d.rr) d.rr = now(d.rr);
  for (const sr of B.list(s.srs)) {
    if (sr.rrNo) sr.rrNo = now(sr.rrNo);
    if (sr.upGot?.no) sr.upGot.no = now(sr.upGot.no);
  }
  for (const r of [...B.list(s.srs), ...B.list(s.ars)]) for (const h of r.hits) if (h.how === 'RR') h.no = now(h.no);
  for (const n of B.list(s.needs)) for (const k of [n, ...n.past]) if (k.upKind === 'rr') k.upId = now(k.upId);
  s.refresh.at = Object.fromEntries(Object.entries(s.refresh.at).map(([key, at]) => [keyNow(key), at]));
  if (s.refresh.rrs) s.refresh.rrs = Object.fromEntries(Object.entries(s.refresh.rrs).map(([no, seen]) => [now(no), seen]));
  // 只因写法不同提的“上级已变更”，号改好就不用再处理
  for (const d of B.list(s.diffs)) if (d.kind === '归属' && !d.over && to.get(d.from) === d.to) drop(x, d, '上级已一致');
  // 拿旧号去问、没问到的，不再算缺
  s.refresh.gaps = s.refresh.gaps.filter(g => !to.has(g.no || '') && !to.has(g.under || '')).map(g => ({ ...g, key: keyNow(g.key) }));
};
// SR 换到另一条需求：原来的内容和目标不再连着，选好新的内容再算在管。
// 还没办的版本变化说的是原来那几个目标，一起收掉，不然办了会去改原需求的计划（R-22）
const moveSr = (x: Run, sr: Sr, d: Demand) => {
  for (const k of B.list(x.s.diffs))
    if (k.no === sr.no && (byTrain(k) || k.kind === '新增 SR')) drop(x, k, '归属已调整');
  Object.assign(sr, { demandId: d.id, rrNo: d.rr, contentId: null, serve: [], managed: false });
};
const hitBy = (r: Sr | Ar, h: Hit) => {
  if (!r.hits.some(k => JSON.stringify(k) === JSON.stringify(h))) r.hits.push(h);
};
// 由下级补出来的上级，写明是哪一条补的
const hitOf = (r: SrRow, how: Hit): Hit => (r.basis === '补出来的父项' ? { how: '补', from: r.ars[0]?.no || '' } : how);
// 页面上的一行都是从这一份里来的，按编号一定找得到
const rowOf = (rows: Pull['sr'], no: string): Row => rows.get(no) || { no };
// 同一条需求下的 SR：看板上的，加上这次查到的
type Mates = ReturnType<typeof X.kin>['mates'];
const mates = (s: State, demandId: Id | null, more: Mates = []): Mates => [...B.list(s.srs).filter(r => r.demandId === demandId), ...more];
// 说得清给哪几列的，直接算给它们；说不清的返回 false，由人选
const autoServe = (x: Run, sr: Sr & { contentId: Id }, near?: Mates, whole?: boolean): boolean => {
  const k = serveFor(x.s, sr, near || mates(x.s, sr.demandId), whole);
  if (!k.trains.length) return false;
  for (const id of k.trains) {
    const t: Target | null = autoTarget(x, sr.contentId, id, k.at[id]);
    if (t && !sr.serve.includes(t.id)) sr.serve.push(t.id);
  }
  return true;
};
// 把查到的 SR、AR 登记进看板；勾了的才纳入管理、生成建议安排
interface Made { bound: number; tasks: number; tests: number; /** 这次新加的开发任务 */ devs: Id[]; /** 对上了的已有任务 */ to: Id[] }
/** 登记了几条：sr、ar 这次纳入管理的，late 是其中以前就记下来的；sr0、ar0 这次只记下来的，sr1、ar1 早就在管的，moved 是上级刚认清、归进来的 */
interface Count extends Made { sr: number; ar: number; late: string[]; sr0: number; ar0: number; sr1: number; ar1: number; moved: number }
const zero = (): Made => ({ bound: 0, tasks: 0, tests: 0, devs: [], to: [] });
const register = (x: Run, d: Demand, q: Pull, srs: readonly SrRow[], p: Picks, path: 'RR' | '版本'): Count => {
  const s = x.s,
    manage = new Set(p.manage || []),
    n: Count = { sr: 0, ar: 0, late: [], sr0: 0, ar0: 0, sr1: 0, ar1: 0, moved: 0, ...zero() },
    madeC: Record<string, Id> = {},
    todo: [Sr, Ar, Id | null][] = [];
  const one = rrSame(s, q);
  // 核对时选过“按新的上级”、那时这条需求还没引入的，现在归进来
  for (const r of srs) {
    const sr = B.pick(s.srs, r.no);
    if (!sr?.demandId || sr.demandId === d.id || staysIn(s, sr, d.id, d.rr, one)) continue;
    x.line(`${sr.no} 由“${s.demands[sr.demandId].name}”归入“${d.name}”，原需求的任务和计划不变`);
    moveSr(x, sr, d);
    n.moved++;
  }
  const kin = X.kin(s, q, d.rr),
    near = mates(s, d.id, kin.mates),
    cols = (r: SrRow) => serveFor(
      s,
      { versionId: r.versionId, componentId: r.componentId, contentId: B.pick(s.srs, r.no)?.contentId },
      near, kin.whole
    );
  for (const r of srs.slice().sort(B.by(r => cols(r).ask))) {   // 说得清给哪一列的先办，共用的跟着看
    const was = B.pick(s.srs, r.no), kept = !!was?.managed, now = q.sr.get(r.no), sr = was || newSr(x, q, rowOf(q.sr, r.no), d.id);
    if (was) {
      if (now) unstub(x, q, sr, now);
      if (!sr.demandId) {
        intoDemand(sr, d);
        n.moved++;
        x.line(`${sr.no} 的上级已确认，归入“${d.name}”`);
      }
      if (now?.up) gave(q, sr, now.up);
    }
    // 按 RR 引入的，这条需求一定有 RR 号了
    const how = (k: Sr | Ar): Hit => (path === 'RR' ? { how: 'RR', no: d.rr || '' } : { how: '版本', versionId: k.versionId });
    hitBy(sr, hitOf(r, how(sr)));
    // 仍归别的需求的 SR，这里不替它选内容，也不替它定适用火车，没定的仍没定；它下面新来的 AR 跟着它
    const away = sr.demandId !== d.id;
    let on = (manage.has(r.no) || r.ars.some(a => manage.has(a.no)) || sr.managed) && !(away && !sr.contentId);
    const cs = B.list(s.contents).filter(k => k.demandId === d.id), to = p.content?.[r.no],
      want = to && s.contents[to] && !cs.some(k => k.id === to) ? '' : to;   // 别的需求的内容不收
    // 需求有几项内容、又没选放哪一项：先登记，等 SE 选
    if (on && !sr.contentId && !want && cs.length > 1) {
      on = false;
      park(x, sr, d);
      x.line(`${sr.no} ${sr.name}：所属交付内容待 SE 选择`);
    }
    if (on) {
      sr.managed = true;
      const put = (): Id => {
        const name = want && !s.contents[want] ? want.trim() : '';
        return want && s.contents[want] ? want
          : name ? madeC[name] || cs.find(k => k.name === name)?.id || (madeC[name] = newContent(x, d.id, name, { by: d.by }))
          : cs[0]?.id || newContent(x, d.id, d.name, { by: d.by });
      };
      const placed = Object.assign(sr, { contentId: sr.contentId || put() });
      const inC = () => B.list(s.targets).filter(t => t.contentId === sr.contentId && !t.withdrawn);
      const open = !away && !sr.serve.length && !d.noTrain, pick = open ? p.serveTrains?.[r.no] : null;
      if (pick) serveOn(x, placed, pick);
      else if (open && !autoServe(x, placed, near, kin.whole)) {
        const a = inC().filter(t => !t.released);
        if (a.length === 1) sr.serve = [a[0].id];
        else x.line(`${r.name}：适用火车待选择`);
      }
    }
    if (kept) n.sr1++;
    else if (on) n.sr++;
    else if (!was) n.sr0++;   // sr0、ar0：没勾的，或者还没定放哪项内容的，只记下来
    if (was && !kept && on) n.late.push(r.no);
    for (const a of r.ars) {
      const had = B.pick(s.ars, a.no), ar = had || newAr(x, q, rowOf(q.ar, a.no)), take = on && manage.has(a.no);
      if (had && ar.srNo === r.no) ar.up = '有';
      if (ar.managed) n.ar1++;
      else if (take) n.ar++;
      else if (!had) n.ar0++;
      hitBy(ar, how(ar));
      if (!take || ar.managed) continue;   // 早就在管的不再带一遍任务
      if (had) n.late.push(a.no);
      ar.managed = true;
      todo.push([sr, ar, p.bind?.[a.no] || a.pick]);
    }
  }
  for (const k of todo) plan(x, B.pick(s.demands, k[0].demandId) || d, ...k, n, k[0].demandId !== d.id);   // 都登记完再排：同名的才认得出来
  return bringTests(x, n);
};
// 新来的 SR 该放进哪项内容：只有一项就是它，多项按名字对
const fitContent = (cs: readonly Content[], nm: string): Content | undefined => (
  cs.length === 1 ? cs[0] : cs.find(k => nm.startsWith(k.name))
);
// 平台写的人只是建议：认上的都在一个组就先选它，不在一个组的空着请 SE 选；一个都认不出就用部件的默认组，默认组有几个的也空着
const advise = (s: State, ar: Ar, kind: '开发' | '测试'): Pick<Suggest, 'names' | 'groupId' | 'work'> => {
  const names = X.names(kind === '开发' ? ar.dev : ar.test),
    g = B.uniq(names.flatMap(n => (p => (p ? groupsFrom(p, s.today) : []))(B.pick(s.people, who.find(s, n).id))).filter(i => s.groups[i]?.kind === kind)),
    l = g.length || !ar.componentId ? g : work.groupsOf(s, ar.componentId, kind);
  return { names, groupId: l.length === 1 ? l[0] : null, work: kind === '开发' ? X.workText(ar) : '没写' };
};
// SR 给几列用、下面的 AR 是别的部件的：只跟着用它那个版本的几列，没写版本就看哪几列带这个部件。认不出的照旧跟着 SR
const arServe = (s: State, sr: Sr, ar: Ar): Id[] => {
  if (sr.serve.length < 2 || !ar.componentId || ar.componentId === sr.componentId) return sr.serve.slice();
  const { on } = serveFor(s, ar), at = (ok: (trainId: Id) => boolean) => sr.serve.filter(i => ok(s.targets[i].trainId));
  return [at(i => on.includes(i)), at(i => carries(s, i, ar.componentId))].find(l => l.length) || sr.serve.slice();
};
const madeText = (n: Pick<Made, 'tasks' | 'tests'>): string => (
  [n.tasks && `${n.tasks} 项开发`, n.tests && `${n.tests} 项测试`].filter(Boolean).join('、')
);
// 一个纳入管理的 AR：已有任务就绑上，没有才加一条。组先空着，等 SE 分工，不直接派给组长。
// away：引入别的需求时顺带来的，SR 没定的适用火车不跟着任务定
const plan = (x: Run, d: Demand, sr: Sr, ar: Ar, bindId: Id | null | undefined, n: Made, away = false) => {
  const s = x.s;
  if (B.list(s.tasks).some(t => t.arNos.includes(ar.no) && t.state !== '已取消')) return;
  const b = bindId && s.tasks[bindId];
  if (b) {
    b.arNos.push(ar.no);
    b.srNo = b.srNo || sr.no;
    n.bound++;
    if (!n.to.includes(b.id)) n.to.push(b.id);
    x.line(`${ar.no} 关联现有任务“${x.S.task(b.id)}”，原有安排和投入不变`);
    if (!away && !sr.serve.length) sr.serve = b.serves.slice();
    return;
  }
  // 几个部件的 AR 同名，任务名带上部件才分得清
  const twin = B.list(s.ars).some(
    a => a.no !== ar.no && a.name === ar.name && a.componentId !== ar.componentId && B.pick(s.srs, a.srNo)?.demandId === d.id
  );
  const id = newTask(x, {
    demandId: d.id,
    name: twin ? `${ar.name} ${compOf(s, ar.componentId)}`.trim() : ar.name,
    serves: arServe(s, sr, ar),
    componentId: ar.componentId,
    versionId: ar.versionId,
    srNo: sr.no,
    arNos: [ar.no],
    refPd: X.refPd(ar),
    suggest: { ratio: 100, pd: 0, ar: ar.no, ...advise(s, ar, '开发') }
  });
  n.tasks++;
  n.devs.push(id);
};
// 这一次的开发都登记完了，再带测试：和手工分工同一套，AR 是哪个部件的，测试就跟着哪个部件。AR 上写了测试的人，先带他所在的组
const bringTests = <N extends Made>(x: Run, n: N): N => {
  const s = x.s, mine = n.devs.map(i => s.tasks[i]);
  if (!mine.length) return n;
  const c = calcFresh(s), at = Object.keys(s.components), hit = B.uniq(mine.flatMap(t => t.serves));
  for (const k of B.uniq(hit.map(i => s.targets[i].contentId)).map(i => s.contents[i])) {
    const ts = work.liveOf(c, k.id).filter(t => hit.includes(t.id)),
      on = (t: Task) => t.state !== '已取消' && t.serves.some(i => ts.some(g => g.id === i)),
      all = B.list(s.tasks).filter(on),
      devs = all.filter(t => t.phase === '开发').sort(B.by(t => (t.componentId ? at.indexOf(t.componentId) : -1)));
    // 先前那一列只有共用的部件，垫了一条测试：组长还没接的，重新看一遍，有了自己的测试就不要它了。先引入哪个、中间发没发出去，结果都一样
    const isPad = (t: Task) => t.phase === '测试' && isOpen(t) && !!t.suggest?.pad,
      pads = all.filter(t => isPad(t) && t.state === '等分配' && (!t.reply || t.reply.how === '退回')),
      kept = new Set<Task>(),
      own: Record<Id, string[]> = {};   // 交付目标 → 有了自己测试的几个部件
    for (const r of work.testRows(
      c, k,
      devs.map(t => ({ id: t.componentId || null, at: t.serves.filter(i => ts.some(g => g.id === i)), old: !mine.includes(t) })),
      ts,
      all.filter(t => t.phase === '测试' && !pads.includes(t))
    )) {
      const same = (t: Task) => (t.componentId || null) === (r.componentId || null) && t.serves.includes(r.targetIds[0]),
        was = pads.find(t => same(t) || (r.pad && t.groupId && t.serves.includes(r.targetIds[0])));
      if (was) {
        kept.add(was);
        continue;
      }
      const l = devs.filter(same), ars = l.flatMap(t => t.arNos).map(i => s.ars[i]).filter(Boolean), ar = ars.find(a => a.test) || ars[0];
      if (!ar) continue;
      newTask(x, {
        demandId: k.demandId,
        phase: '测试',
        name: r.name,
        componentId: r.componentId,
        versionId: l[0].versionId,
        serves: r.targetIds,
        suggest: { ratio: 100, pd: 0, ar: ar.no, ...(r.pad && { pad: true }), ...advise(s, ar, '测试') }
      });
      n.tests++;
      if (!r.pad) for (const i of r.targetIds) (own[i] ||= []).push(compOf(s, r.componentId));
    }
    const S = x.S, by = (t: Task) => `${S.join(B.uniq(t.serves.flatMap(i => own[i] || [])), 2)} 的测试任务`;
    for (const t of pads.filter(t => !kept.has(t))) {
      if (!t.groupId) {
        delete s.tasks[t.id];
        continue;
      }
      Object.assign(t, { state: '已取消', reason: `改由${by(t)}覆盖`, doneOn: x.today } satisfies Partial<Task>);
      x.line(`取消派给${S.group(t.groupId)}的任务：${S.task(t.id)}，${t.reason}`, 1);
      x.log('task', t.id, `取消派给${S.group(t.groupId)}的任务：${S.task(t.id)}，${t.reason}`, { demandId: k.demandId });
      if (!t.reply) x.tell(headsTold(s, t.groupId), `任务已取消：${S.taskFull(t.id)}，${t.reason}`, { kind: 'task', id: t.id });
    }
    // 组长已经接了的不替人撤，请 SE 看留哪条：放进“接下来”，排在分工前面
    for (const t of all.filter(t => isPad(t) && !pads.includes(t) && t.serves.some(i => own[i]))) {
      if (!t.groupId) continue;
      const w = `核对重复的测试任务：${S.group(t.groupId)}已接单“${S.task(t.id)}”，本次又新增 ${by(t)}`, me = x.me;
      if (isSe(me)) x.also.push({ personId: me.id, name: me.name, text: w, say: S.sp(`${me.name}需${w}`) });
      else x.tell(byRole(s, 'SE'), w, dl(k.demandId), w);
    }
  }
  work.relink(s, hit);
  return n;
};
// 自动带进来的：一条候选就对上；几条说不准的先带一条建议安排，写明可能是哪条，不猜
const autoPlan = (x: Run, d: Demand, sr: Sr, ar: Ar, m: Matcher, n: Made) => {
  const k = m(ar, sr.serve.length ? g => sr.serve.includes(g.id) : null), maybe = k.pick && k.pick !== 'new' ? [] : k.list.map(t => t.id);
  plan(x, d, sr, ar, k.pick, n);
  const t = maybe.length ? B.list(x.s.tasks).find(t => t.arNos.includes(ar.no) && t.state === '等分配' && t.suggest) : null;
  if (t?.suggest) t.suggest.maybe = maybe;
  return { pick: k.pick, maybe };
};
/* 说不清给哪几列用的 SR，由人当场勾；默认勾哪几列看 serveFor。list：[{no, versionId, componentId, demandId, contentId}]；kin：X.kin */
type Ask = Pick<SrRow, 'no' | 'versionId' | 'componentId'> & { demandId: Id | null; contentId: Id | null; ars?: SrRow['ars'] };
interface ServeCol { trainId: Id; name: string; color: number; shiftId: Id | null; shiftText: string; has: boolean }
interface ServeForm { opts: Record<string, ServeCol[]>; vals: Record<string, Id[]> }
const NONE: ServeForm = { opts: {}, vals: {} };
const serveForm = (
  c: Calc, l: readonly Ask[], p: Served, kin: { mates: Mates; whole: boolean } = { mates: [], whole: false }
): ServeForm => {
  const s = c.s, S = sayer(c), { opts, vals }: ServeForm = { opts: {}, vals: {} };
  for (const r of l) {
    const k = serveFor(s, r, mates(s, r.demandId, kin.mates), kin.whole);
    if (!k.ask || B.pick(s.srs, r.no)?.serve.length) continue;
    const have = r.contentId && s.contents[r.contentId]
      ? c.targetsOf(r.contentId).filter(t => !t.withdrawn && !t.released).map(t => t.trainId)
      : [];
    opts[r.no] = B.list(s.trains).filter(t => t.status === '运行').map(t => ({
      trainId: t.id,
      name: t.name,
      color: t.color,
      shiftId: k.at[t.id] || null,
      shiftText: ver.shifts(s, r.versionId).filter(h => h.trainId === t.id && !h.released).map(h => S.no(h.id)).join('、'),
      has: have.includes(t.id)
    }));
    // SR 没写部件的，看下面的 AR：说得清只给一列用的，那几列先勾上
    const below = r.componentId ? [] : (r.ars || []).map(a => serveFor(s, { ...a, contentId: r.contentId }).trains).filter(l => l.length === 1);
    vals[r.no] = p.serveTrains?.[r.no] || (k.trains.length ? k.trains : B.uniq(below.flat()));
  }
  return { opts, vals };
};
const serveErr = (c: Calc, p: Served): FieldError[] => Object.entries(p.serveTrains || {})
  .filter(([, l]) => l?.some(i => c.s.trains[i]?.status !== '运行'))
  .map(([no]) => ({ field: `serveTrains.${no}`, text: '所选火车中有已停用的，请移除' }));
// 保存：勾了的列上还没有这项内容的，就加上；撤出过的加回来
const serveOn = (x: Run, sr: Sr & { contentId: Id }, trainIds: readonly Id[]) => {
  const { at } = serveFor(x.s, sr);
  for (const trainId of trainIds) {
    let t = B.list(x.s.targets).find(t => t.contentId === sr.contentId && t.trainId === trainId && !t.withdrawn);
    if (!t) {
      const made: Id = newTarget(x, sr.contentId, trainId, { hint: at[trainId] || null });
      t = x.s.targets[made];
    }
    if (!sr.serve.includes(t.id)) sr.serve.push(t.id);
  }
  x.line(trainIds.length ? `${sr.name}：适用于${trainIds.map(i => x.s.trains[i].name).join('、')}` : `${sr.name}：适用火车待选择`);
};
const asksOf = (srs: readonly SrRow[], demandId: Id | null, content: Record<string, string>): Ask[] => srs.filter(r => !r.stays).map(
  r => ({ no: r.no, versionId: r.versionId, componentId: r.componentId, demandId, contentId: content[r.no] || null, ars: r.ars })
);
const kinOf = (c: Calc, p: Pulled, no: string, demandId?: Id | null) => X.kin(c.s, P.get(p.pullId), no, B.pick(c.s.demands, demandId)?.rr);
// 一次引入几条需求的，合成一句，不逐条刷
const tellMade = (x: Run, ds: readonly Demand[]) => {
  const free = B.list(x.s.tasks).filter(t => t.state === '等分配' && !t.groupId && !x.c.s.tasks[t.id]),
    l = B.uniq(ds).filter(d => free.some(t => t.demandId === d.id)), me = x.me;
  if (!l.length) return;
  const [{ id }] = l, text = `为${namesOf(l)}分工`;
  if (isSe(me)) {
    x.also.push({ personId: me.id, name: me.name, text, say: x.S.sp(`${me.name}需${text}`) });
    x.act = x.act || { label: '分工', to: { page: 'demand', params: { id, tab: 'work' } } };
    return;
  }
  // 指定了 SE 的只通知这一位，其余的合成一句
  const to = (d: Demand) => seAll(x.s, d).join();
  for (const ids of B.uniq(l.map(to))) {
    const ds = l.filter(d => to(d) === ids), n = free.filter(t => ds.some(d => d.id === t.demandId)).length;
    x.tell(ids.split(','), `需求待分工：${ds.length > 1 ? namesOf(ds) : ds[0].name}，共 ${n} 项任务`, dl(ds[0].id), `为${namesOf(ds)}分工`);
  }
};
const namesOf = (l: readonly Demand[]): string => (
  l.length > 3 ? `“${l[0].name}”“${l[1].name}”等 ${l.length} 条需求` : l.map(d => `“${d.name}”`).join('')
);
// 新增了几个、沿用了几个、对上了哪些已有任务、有没有占人，按 RR 引入和按版本引入说法一样
const gotLines = (x: Run, n: Count) => {
  const old = cnt(n.sr1, n.ar1), ks = n.to.map(i => x.s.tasks[i]), pd = B.sum(ks, k => k.pd);
  if (n.late.length) x.line(`此前已记录、本次纳入管理：${x.S.join(n.late, 4)}`, 1);
  if (old) x.line(`另有 ${old} 此前已纳入管理，不计入本次引入`, 4);
  if (ks.length) x.line(`${n.bound} 个 AR 对应现有任务 ${ks.length} 项，${pd ? `共 ${Math.round(pd * 10) / 10} 人天` : '工作量待估'}，请 SE 核对`, 1);
  if (n.sr + n.ar + n.tasks + n.bound) x.line('本次未新增人力占用', 7);
};
/** 引入前的合计：选了多少、新增什么、沿用什么、还要谁核对。RR 已有的，下级不一定都有，分开写。groups 是这次选到的几条需求 */
const briefOf = (c: Calc, p: Pick<Picks, 'manage'>, groups: readonly { demand: unknown; srs: readonly SrRow[] }[], n: Count & { rr?: number }, held = 0) => {
  const size = (head: string, sr: number, ar: number) => [head, cnt(sr, ar)].filter(Boolean).join('，含 '),
    [, sr, ar] = tally(groups, p.manage), [old, sr1, ar1] = tally(groups.filter(g => g.demand), p.manage), late = n.late.filter(no => B.pick(c.s.srs, no)).length,
    fresh = n.rr ?? groups.filter(g => !g.demand).length, pd = B.sum(n.to, i => c.s.tasks[i]?.pd || 0);
  return [
    { name: '本次选择', text: groups.length ? size(`${groups.length} 条需求`, sr, ar) : '' },
    { name: '新增需求', text: fresh ? `${fresh} 条` : '' },
    { name: '补充已有需求', text: old ? size(`${old} 条`, sr1, ar1) : '' },
    { name: '此前已记录', text: n.late.length ? `${cnt(late, n.late.length - late)}，本次纳入管理` : '' },
    { name: '暂不纳入管理', text: (l => l && `${l}，所属交付内容待选择`)(cnt(sr - n.sr, ar - n.ar)) },
    { name: '新增任务', text: madeText(n) },
    { name: '沿用任务', text: n.to.length ? `${n.to.length} 项，${pd ? `共 ${Math.round(pd * 10) / 10} 人天，` : ''}安排和投入不变` : '' },
    { name: '待 SE 核对', text: [n.tasks + n.tests && `${n.tasks + n.tests} 项新增任务的负责组`, n.bound && `${n.bound} 个 AR 与现有任务的对应`].filter(Boolean).join('、') },
    { name: '待确认，本次不引入', text: held ? `${held} 条需求` : '' }
  ].filter(r => r.text).map(r => ({ ...r, text: sp(r.text) }));
};
const report = (x: Run, n: Count, d: Demand) => {
  const bits = cnt(n.sr, n.ar), off = cnt(n.sr0, n.ar0);
  if (bits) x.line(`引入并纳入管理：${bits}`);
  if (off) x.line(`引入，暂不纳入管理：${off}`);
  if (!bits && !off && !n.moved && B.list(x.s.srs).some(r => r.demandId === d.id)) x.line('本次查询未发现新增的 SR、AR');
  if (n.tasks) x.line(`新增 ${madeText(n)}，待 SE 分工`);
  gotLines(x, n);
  tellMade(x, [d]);
};

// 抽屉里带着的那一份。号改了，原来查的就不算
const trim = (v: string | null | undefined) => (v || '').trim(),
  typed = (p: AskRR): string => trim(p.rrNo || P.get(p.pullId)?.args.no),
  // 查过的照查的那个号：填的写法平台真有，就不改写
  askedOf = (p: AskRR): Pull | null => {
    const q = P.get(p.pullId), no = typed(p);
    return q?.kind === 'RR' && (no === q.args.no || no === q.args.typed || rrAsk(no) === q.args.no) ? q : null;
  },
  rrOf = (p: AskRR): string => askedOf(p)?.args.no ?? rrAsk(typed(p)),
  // 填的号和看板上哪几条只差写法、分不清是不是同一条
  nearOf = (c: Calc, p: AskRR): Near[] => rrOwner(c.s, askedOf(p)).near(rrOf(p)),
  // 能查的先查，查过再认
  nearOpts = (c: Calc, p: AskRR): { near: Near[]; nearWhy: string } => {
    const near = p.pullId || !X.caps().看RR ? nearOf(c, p) : [];
    return { near, nearWhy: nearWhy(askedOf(p), rrOf(p), near) };
  },
  gone = (p: Pulled): string => (p.pullId && !P.get(p.pullId) ? '查询结果已失效，请重新查询' : ''),
  noFile = (p: Pulled): string => (gone(p) ? '文件内容已失效，请重新选择文件' : '请先选择文件');
type AskRR = Pulled & { rrNo?: string | null; demandId?: Id | null };
/** 查到了的：一定有 RR 和它在看板上是哪条需求 */
type FoundRR = LookupRR & { ok: true; rr: { no: string; name: string } };
const foundRR = (L: LookupRR | null): FoundRR | null => (L?.ok && L.rr ? L as FoundRR : null);
const lookRR = (c: Calc, p: AskRR): LookupRR | null => {
  const q = askedOf(p);
  return q ? X.lookupRR(c, q, p.demandId) : null;
};
/** 看板上没有的 RR 各是哪条需求：RR 号 → 需求编号，'new' 是新增一条，null 是还没选 */
const MATCH = { match: map(orNull(or(word('new'), id('demands'))), text(200), MANY) };
const lookVer = (c: Calc, p: Pulled & In<typeof MATCH>): LookupVersions | null => {
  const q = P.get(p.pullId);
  return q && q.kind === '按版本' ? X.lookupVersions(c, q, p.match) : null;
};
/** 文件读到了什么。引入和核对的抽屉都照它写 */
export interface Paper {
  name: string;
  read: Record<'RR' | 'SR' | 'AR', number>;
  /** 用不了的行，每行写了原因 */
  skipped: string[];
  /** 看板上已经有几个 SR、AR，还没有的几个 */
  known: number;
  fresh: number;
  /** 核对时没有用上的：看板上还没有它 */
  rest: number;
  /** 只有 RR、没有下级 SR 的，按 SR 带不进来 */
  alone: string[];
  /** 部件清单里没有的部件，由人勾要不要加 */
  comps: Pick<NewComp, 'name' | 'n' | 'like'>[];
}
const paper = (c: Calc, q: Pull): Paper => {
  const { file = '', read = { RR: 0, SR: 0, AR: 0 }, skipped = [] } = q.args,
    all = [...q.sr.keys(), ...q.ar.keys()],
    known = all.filter(no => c.s.srs[no] || c.s.ars[no]).length;
  return {
    name: file,
    read, skipped, known,
    fresh: all.length - known,
    rest: read.SR + read.AR - all.length,
    alone: [...q.rr.keys()].filter(no => ![...q.sr.values()].some(r => r.up === no)),
    comps: X.newComps(c.s, q).map(({ name, n, like }) => ({ name, n, like }))
  };
};
// 文件里用不了的行，文件那一格下面逐行写了，这里不再说一遍
const EMPTY: Slip = { manage: [], bind: {}, content: {} };
const soft = (L: LookupRR | LookupVersions) => [L.stale || null, ...(P.get(L.pullId) ? X.vagueComps(ctxNow().state, P.get(L.pullId)!) : []), ...(P.get(L.pullId)?.args.file ? [] : L.gaps)];
// 一份文件能有上千条，逐条写就把别的挤没了；每一条的原因，待核实那一段里有
const few = (l: string[]) => (l.length > 5 ? [...l.slice(0, 3), sp(`另有 ${l.length - 3} 条上级待核实`)] : l);
// 单号要产品来关联：开发经理点一下就提醒，一天一次
const ONE = { demandId: must(id('demands')) };
export const demandAskRR = def('demand.askRR', {
  in: ONE,
  name: (c, p) => {
    const by = B.pick(c.s.demands, p.demandId)?.by;
    return `提醒${by ? sayer(c).person(by) : '产品'}`;
  },
  need: 4,
  once: true,
  quiet: true,
  gate: (c, p, S) => {
    const d = D(c, p);
    return d.rr ? `已关联 ${d.rr}` : !d.by ? '产品负责人待定' : d.rrAsk === c.today ? `今日已提醒${S.person(d.by)}` : null;
  },
  form: (c, p, S) => ({ title: `${act.name('demand.askRR', p)}关联 RR：${D(c, p).name}`, now: [], vals: {} }),
  run: x => {
    const d = x.s.demands[x.p.demandId],
      S = x.S,
      due = S.rrBy(x.c.targetsOfDemand(d.id)),
      tail = due && `，${due}`;
    d.rrAsk = x.today;
    x.link = dl(d.id);
    x.title = `已提醒${S.person(d.by)}关联 RR`;
    x.line(`“${d.name}”待关联 RR${tail}`);
    x.tell(d.by, `${S.person(x.by)}提醒关联 RR：${d.name}${tail}`, dl(d.id), `为“${d.name}”关联 RR`);
    x.log('demand', d.id, `提醒${S.person(d.by)}关联 RR`, { demandId: d.id });
  },
});
export const demandBindRR = def('demand.bindRR', {
  ...OWN(D),
  in: { ...ONE, ...PICKS, rrNo: text(200), isNew: flag },
  name: '关联 RR',
  need: 2,
  extra: (c, p) => {
    const L = foundRR(lookRR(c, p));
    return toPick((L ? pickErr(arPicks(L.srs), p).length : 0) + (!p.isNew && nearOf(c, p).length ? 1 : 0));
  },
  gate: (c, p) => {
    const d = D(c, p);
    return d.rr ? `已关联 ${d.rr}` : d.kind !== '需求' ? `${d.kind}无需关联 RR` : null;
  },
  form: (c, p) => {
    const d = D(c, p),
      L = lookRR(c, p),
      ok = foundRR(L),
      k = ok ? defaults(c, d.id, ok.srs) : EMPTY,
      sv = ok ? serveForm(c, asksOf(ok.srs, d.id, k.content), p, kinOf(c, p, ok.rr.no)) : NONE;
    return {
      title: `关联 RR：${d.name}`,
      now: ['已有任务、计划和投入均保留，仅补充 RR 关联'],
      vals: { rrNo: askedOf(p)?.args.no ?? typed(p), pullId: p.pullId || null, isNew: !!p.isNew, serveTrains: sv.vals, ...k },
      opts: {
        lookup: L,
        ...nearOpts(c, p),
        caps: X.caps(),
        serveOf: sv.opts,
        ars: ok ? arPicks(ok.srs) : [],
        contents: c.contentsOf(d.id).map(k => ({ id: k.id, name: k.name }))
      }
    };
  },
  check: (c, p) => {
    const near = nearOf(c, p), e: FieldError | null = near.length ? null : rrErr(c, rrOf(p), p.demandId, askedOf(p)), L = e ? null : lookRR(c, p);
    return {
      errors: [
        near.length && !p.isNew ? { field: 'isNew', text: `请先确认 ${rrOf(p)} 与${nearText(near)} 不是同一需求` } : null,
        V.text(rrOf(p), 'rrNo', '请填写 RR 号'),
        e && { ...e, field: 'rrNo' },
        ...(L && L.ok ? [...pickErr(arPicks(L.srs), p), ...contentErr(c, p.demandId, L.srs, p)] : []),
        ...serveErr(c, p)
      ],
      warnings: L?.ok ? soft(L) : [L ? null : gone(p) || '尚未查询 DevOps', rrNo(typed(p)).odd || null]
    };
  },
  run: x => {
    const d = x.s.demands[x.p.demandId], L = lookRR(x.c, x.p), q = P.get(x.p.pullId);
    const no = d.rr = rrOf(x.p);
    x.title = `${L && L.ok ? '已关联 RR' : '已登记并关联'}：${d.name}（${d.rr}）`;
    x.link = dl(d.id);
    rrLine(x, typed(x.p), no);
    x.line('已有任务、计划和投入不变', 9);
    x.log('demand', d.id, `关联 ${d.rr}，已有计划和投入均保留`, { demandId: d.id });
    if (q && L?.ok) {
      x.title += vague(q);
      const n = register(x, d, q, L.srs, x.p, 'RR');
      x.brief = briefOf(x.c, x.p, [{ demand: d, srs: L.srs }], n);
      report(x, n, d);
      took(x, q, `rr:${d.rr}`, `“${d.name}”`);
    } else {
      tried(x, L, d.rr, `“${d.name}”`);
      x.line('本次仅登记 RR 号，后续刷新时再获取 SR、AR');
    }
    x.tell([d.by], `需求已关联 RR：${d.name}（${d.rr}）`, dl(d.id));
  },
});

// 这条 RR 问过平台、没拿到它自己的：怎么没拿到。没连上的、平台查不了 RR 的，不算查过
const missOf = (q: Pull, no: string): string => (
  q.why[no] && !['没连上', '没有这项能力'].includes(q.said.get(`看RR${JSON.stringify({ no })}`)?.result || '') ? X.why(q.why[no]) : ''
);
// 只登记了号的，也记下哪天查过。下面查到了 SR 的，这次没有带进来，只说它自己
const tried = (x: Run, L: LookupRR | null, no: string, scope: string, own = no) => {
  const q = P.get(L?.pullId), w = q && missOf(q, no);
  if (q) markRr(x, q);
  if (!w) return;
  const miss = `${w}${[...q.sr.values()].some(r => r.up === no) ? ' RR 本身' : ''}`;
  const at: RefreshAt = { pull: q.id, by: q.by, on: q.on, scope, result: q.result, part: '部分', more: false, miss, text: miss };
  x.s.refresh.at = { ...x.s.refresh.at, [`rr:${own}`]: at };
};
// 看板上有只差写法、分不清的，或者同名又没有 RR 号的：选了是哪条（demandId），或者说明是新的（isNew），才能存
const rrMust = (c: Calc, p: Picks & AskRR & { isNew?: boolean | null }): FieldError[] => {
  const L = foundRR(lookRR(c, p)), open = !p.demandId && !p.isNew, near = open ? nearOf(c, p) : [],
    k = L && !L.demand && open ? maybeSame(c, L.rr.name) : null;
  return [
    ...(near.length ? [{ field: 'demandId', text: nearAsk(rrOf(p), near) }] : k?.need ? [{ field: 'demandId', text: `看板中有未关联 RR 的同名需求“${k.same[0].name}”，请确认是否为同一需求` }] : []),
    ...(L ? pickErr(arPicks(L.srs), p) : [])
  ];
};
export const importRR = def('import.rr', {
  in: { ...PICKS, rrNo: text(200), demandId: id('demands'), isNew: flag, name: text(200), byId: id('people') },
  name: '按 RR 引入',
  need: 1,
  gate: () => X.barred('import.rr'),
  extra: (c, p) => toPick(rrMust(c, p).length),
  form: (c, p, S, me) => {
    const L = lookRR(c, p),
      ok = foundRR(L),
      did = p.demandId || ok?.demand?.id || null,
      k = ok ? defaults(c, did, ok.srs) : EMPTY,
      sv = ok ? serveForm(c, asksOf(ok.srs, did, k.content), p, kinOf(c, p, ok.rr.no, did)) : NONE;
    return {
      now: [],
      vals: {
        rrNo: askedOf(p)?.args.no ?? typed(p),
        pullId: p.pullId || null,
        demandId: did,
        isNew: !!p.isNew,
        name: '',
        byId: p.byId || (isPm(me) ? me.id : null),
        serveTrains: sv.vals,
        ...k
      },
      opts: {
        lookup: L,
        ...nearOpts(c, p),
        caps: X.caps(),
        serveOf: sv.opts,
        ars: ok ? arPicks(ok.srs) : [],
        people: pms(c),
        maybe: ok && !ok.demand ? maybeSame(c, ok.rr.name) : null,
        contents: did ? c.contentsOf(did).map(k => ({ id: k.id, name: k.name })) : [],
        plans: B.list(c.s.demands).filter(d => !d.rr && d.kind === '需求').map(d => ({ id: d.id, name: d.name }))
      },
      note: '勾选的单据纳入管理后进入待办和排期，未勾选的仅供查阅'
    };
  },
  check: (c, p) => {
    const L = lookRR(c, p), ok = foundRR(L), d = B.pick(c.s.demands, p.demandId), no = rrOf(p), near = nearOf(c, p), it = near.some(k => k.id === d?.id);
    const dup: FieldError | null = !ok && !d?.rr && no && !near.length ? rrErr(c, no, d?.id, askedOf(p)) : null;
    return {
      errors: [
        !no ? { field: 'rrNo', text: `请填写 RR 号，例如 ${rrExample()}` } : null,
        dup && { ...dup, field: 'rrNo' },
        no && !ok && !(p.name || '').trim() && !d && (p.isNew || !near.length)
          ? (L ? { field: 'name', text: '仅登记编号时，请填写需求名称' } : { field: 'rrNo', text: `${gone(p) || '请先查询该 RR 号'}。如仅登记编号，请填写需求名称` })
          : null,
        d && d.rr && d.rr !== no && !it && rrOwner(c.s, askedOf(p))(no) !== d ? { field: 'demandId', text: `“${d.name}”已关联 ${d.rr}` } : null,
        d && d.kind !== '需求' ? { field: 'demandId', text: `${d.kind}无需关联 RR，请选择需求` } : null,
        // 看板上已经有这条 RR 的，就是它，不能再挂到另一条上
        d && ok?.demand && ok.demand.id !== d.id ? { field: 'demandId', text: `${no} 已关联“${ok.demand.name}”` } : null,
        ...rrMust(c, p),
        ...(ok ? contentErr(c, (d || ok.demand)?.id, ok.srs, p) : []),
        byErr(c, p),
        ...serveErr(c, p)
      ],
      warnings: ok ? soft(ok) : [rrNo(typed(p)).odd || null]
    };
  },
  run: x => {
    const p = x.p, q = P.get(p.pullId), L0 = lookRR(x.c, p), L = foundRR(L0), no = rrOf(p);
    const old = B.pick(x.s.demands, p.demandId || L?.demand?.id), fresh = !old?.rr;
    // 说不准、人认了就是它的，查没查到它自己都改号
    const sure = nearOf(x.c, p).some(k => k.id === old?.id) ? old : undefined;
    const add = (): Demand => {
      const id = x.id('D');
      const d: Demand = x.s.demands[id] = {
        id,
        name: L ? L.rr.name : trim(p.name),
        desc: '',
        kind: '需求',
        rr: no,
        by: p.byId || null,
        on: x.today,
        noTrain: false,
        dueOn: null,
        scopeTBD: !!L && !L.srs.length
      };
      x.s.order.push(id);
      newContent(x, id, d.name, { by: d.by });
      x.log('demand', id, `按 ${no} 引入`, { demandId: id });
      return d;
    };
    const d = old || add();
    if (!d.rr) {
      d.rr = no;
      x.log('demand', d.id, `关联 ${no}，已有计划和投入均保留`, { demandId: d.id });
    } else if (sure || (q && L)) useNo(x, [no], q || undefined, undefined, sure);
    x.newId = d.id;
    x.link = dl(d.id);
    const kept = !!sure && d.rr !== no;                        // 认了是同一条，平台又没给过填的号
    if (kept) x.line(`RR 号保持 ${d.rr}，待 DevOps 核实`);
    else rrLine(x, typed(p), no);
    const n = q && L ? register(x, d, q, L.srs, p, 'RR') : null;
    x.title = sure && !L && !kept ? `已更新 RR 号：${d.name}（${no}）`
      : old && fresh ? `${L ? '已引入并关联' : '已登记并关联'}：${d.name}（${no}）`
      : old ? (n && n.sr + n.ar + n.moved ? `已补充引入：${d.name}（${no}）` : `需求“${d.name}”已在看板中，未重复创建`)
      : `${L ? '已引入' : '已登记'}：${d.name}（${no}）`;
    if (L) x.title += vague(q);
    if (!old && p.isNew) x.line(`新增需求“${d.name}”（${no}）`);
    if (!old && !d.by) x.line('产品负责人待定，指定后由其设置交付期望', 3);
    if (!old && d.by) x.tell(d.by, `需求已引入：${d.name}，请设置交付期望`, dl(d.id), `为“${d.name}”设置交付期望`);
    if (q && L) took(x, q, `rr:${no}`, `“${d.name}”`);
    if (n && L?.srs.length) {
      x.brief = briefOf(x.c, p, [{ demand: old, srs: L.srs }], n);
      report(x, n, d);
    }
    if (!L) {
      tried(x, L0, no, `“${d.name}”`, d.rr);
      x.line(`${sure ? '' : '本次仅登记 RR 号，'}后续刷新时再获取 SR、AR`);
    }
    if (L && !L.srs.length) {
      x.line(L.none ? 'DevOps 确认暂无下级 SR，可先按 RR 规划，后续刷新时引入' : '未取得下级 SR，待核实。可先按 RR 规划，后续刷新时再核对');
      if (fresh) x.tell(byRole(x.s, 'SE 组长'), `需求待分析：${d.name}，${L.none ? '暂无下级 SR' : '未取得下级 SR'}，请安排 SE`, dl(d.id), `安排 SE 分析“${d.name}”`);
    }
  },
});

type VerPick = Picks & In<typeof MATCH>;
const wanted = (p: VerPick, L: LookupVersions): RrGroup[] => {
  const on = new Set(p.manage || []);
  return L.rrs.filter(g => g.srs.some(r => on.has(r.no) || r.ars.some(a => on.has(a.no))));
};
/** 勾了、还没认清的几条：同名的没说是不是同一条，AR 没说对哪条任务。先不写入，别的照常引入；一条能引入的都没有时才拦下来 */
const heldOf = (c: Calc, p: VerPick, L: LookupVersions): Set<string> => {
  const l = wanted(p, L), held = l.filter(g => (
    (!g.demand && !p.match?.[g.no] && maybeSame(c, g.name).need)
    || arPicks(g.srs).some(a => a.pick === null && !p.bind?.[a.no] && (!p.manage || p.manage.includes(a.no)))
  ));
  return new Set(held.length < l.length ? held.map(g => g.no) : []);
};
// 有同名又没认的、对到同一条上的、AR 说不清对哪条任务的
const verErr = (c: Calc, p: VerPick, L: LookupVersions): FieldError[] => {
  const m = p.match || {},
    held = heldOf(c, p, L),
    gs = wanted(p, L).filter(g => !held.has(g.no)),
    taken: Record<Id, string> = {};
  const e = gs.filter(g => !g.demand)
    .map((g): FieldError | null => {
      const v = m[g.no], k = maybeSame(c, g.name), f = `match.${g.no}`;
      if (!v) return k.need ? { field: f, text: `看板中有未关联 RR 的同名需求“${k.same[0].name}”，请确认是否为同一需求` } : null;
      if (v === 'new') return null;
      const d = c.s.demands[v];
      if (!d || d.rr || d.kind !== '需求') return { field: f, text: '该需求已关联 RR，请选择其他需求' };
      if (taken[v]) return { field: f, text: `“${d.name}”已选择关联 ${taken[v]}，请选择其他需求` };
      taken[v] = g.no;
      return null;
    })
    .filter(k => k !== null);
  const to = (g: RrGroup) => (g.demand ? g.demand.id : m[g.no] === 'new' ? null : m[g.no]);
  return [...e, ...pickErr(arPicks(gs.flatMap(g => g.srs)), p), ...gs.flatMap(g => contentErr(c, to(g), g.srs, p))];
};
const newLone = (c: Calc, L: LookupVersions) => L.orphans.filter(o => !(o.kind === 'SR' ? c.s.srs : c.s.ars)[o.no]);
// 从文件引入也是这一件：文件读成一份 pull，后面和按部件版本引入走同一条路。file 只说从哪个入口来，认的是 pullId
const fromFile = (p: Pulled & { file?: boolean | null }): boolean => !!p.file || !!P.get(p.pullId)?.args.file;
export const importVersion = def('import.version', {
  in: {
    ...PICKS,
    ...MATCH,
    ...COMPS,
    file: flag,
    shiftId: id('shifts'),
    versionIds: list(id('versions'), 200),
    /** 手填的部件和版本 */
    refs: list(obj({ componentId: id('components'), compText: text(200), no: text(200) }), 200),
    byId: id('people'),
    /** 从一班查的：这次查到的 SR 里，哪几个不计入这一班。没给就不动 */
    outs: list(text(200), MANY),
    /** 这一批属于本班的原计划，引入后直接排到本班 */
    keepPlan: flag
  },
  name: (c, p) => (fromFile(p) ? '从文件引入' : '按部件版本引入'),
  need: 2,
  gate: (c, p) => (fromFile(p) ? '' : X.barred('import.version')),
  form: (c, p, S, me) => {
    const L = lookVer(c, p),
      ok = L?.ok ? L : null,
      q = P.get(p.pullId),
      file = fromFile(p),
      v: Slip = { manage: [], bind: {}, content: {} },
      ask = Object.fromEntries((ok?.rrs || []).filter(g => !g.demand).map(g => [g.no, maybeSame(c, g.name)])),
      was = p.match || {},
      sv: ServeForm = { vals: {}, opts: {} };
    for (const g of ok?.rrs || []) {
      const k = defaults(c, (g.demand || B.pick(c.s.demands, was[g.no]))?.id, g.srs);
      v.manage.push(...k.manage);
      Object.assign(v.bind, k.bind);
      Object.assign(v.content, k.content);
      const one = serveForm(c, asksOf(g.srs, g.demand ? g.demand.id : null, k.content), p, kinOf(c, p, g.no, g.demand?.id));
      Object.assign(sv.vals, one.vals);
      Object.assign(sv.opts, one.opts);
    }
    return {
      title: file ? '从文件引入' : p.shiftId ? `按部件版本引入：${S.shift(p.shiftId)}` : '按部件版本引入',
      now: [],
      vals: {
        pullId: p.pullId || null,
        file,
        versionIds: p.versionIds || [],
        refs: p.refs || [],
        byId: p.byId || (isPm(me) ? me.id : null),
        match: Object.fromEntries(Object.entries(ask).map(([no, k]) => [no, was[no] || (k.need ? null : 'new')])),
        serveTrains: sv.vals,
        newComps: p.newComps || [],
        outs: q?.args.shiftId ? (ok?.rrs || []).flatMap(g => g.srs).filter(r => r.out).map(r => r.no) : null,
        keepPlan: false,
        ...v
      },
      opts: {
        lookup: L,
        file: file && L && q ? paper(c, q) : null,
        caps: X.caps(),
        serveOf: sv.opts,
        versions: X.versions(c),
        /** 能不能替这一班拿主意：哪些不计入、是不是原计划 */
        mine: !!q?.args.shiftId && !mineErr(c, q.args.shiftId, me),
        plan: q?.args.shiftId ? planOff(c, q.args.shiftId) : '',
        match: ask,
        people: pms(c),
        ars: ok ? arPicks(ok.rrs.flatMap(g => g.srs)) : []
      },
      note: file ? '读取 SR、AR 清单，核对后引入。不连接 DevOps' : '按部件版本可直接查到 SR 和 AR，RR 根据上级关系补充'
    };
  },
  extra: (c, p) => {
    const L = lookVer(c, p);
    return { ...toPick(L?.ok ? verErr(c, p, L).length : 0), held: L?.ok ? [...heldOf(c, p, L)] : [] };
  },
  check: (c, p, S, me) => {
    // 和看板上哪条分不清，列表里逐条写了，这里只说几个
    const L = lookVer(c, p), ok = L?.ok ? L : null, unsure = ok ? ok.orphans.filter(o => o.why === '分不清').length : 0;
    return {
      errors: [
        ok ? null
          : fromFile(p) ? { field: 'pullId', text: noFile(p) }
          : { field: 'versionIds', text: L ? L.reason : gone(p) || '请先查询 DevOps' },
        ok && !(p.manage || []).length && !newLone(c, ok).length && !outMoves(c, p, ok).length ? { field: 'manage', text: '请至少勾选一项' } : null,
        ...(ok ? [...verErr(c, p, ok), ...outErr(c, p, ok, me)] : []),
        ...serveErr(c, p),
        byErr(c, p)
      ],
      warnings: ok ? [...soft(ok), unsure ? sp(`${unsure} 个 SR 的上级待确认`) : null, ...few(ok.orphans.filter(o => o.why !== '分不清').map(o => o.text))] : []
    };
  },
  run: x => {
    const q = P.get(x.p.pullId), L = lookVer(x.c, x.p);
    if (!q || !L) return;                                        // check 查过了，这里一定有
    const tot = { rr: 0, sr: 0, ar: 0, late: [] as string[], sr0: 0, ar0: 0, sr1: 0, ar1: 0, same: 0, moved: 0, ...zero() }, m = new Set(x.p.manage), lone = newLone(x.c, L);
    const made1: Demand[] = [], fresh: Demand[] = [], bare: string[] = [], got: Demand[] = [], chosen: { demand: Demand | null; srs: readonly SrRow[] }[] = [];
    addComps(x, q, x.p.newComps);
    const held = heldOf(x.c, x.p, L), groups = wanted(x.p, L).filter(g => !held.has(g.no));
    useNo(x, groups.map(g => g.no), q);
    // 一次引入得多的，同一种问题合成一句：哪几个的适用火车没定、哪几个要选内容，不逐条刷
    const bag: string[] = [], y: Run = groups.length > 5 ? { ...x, line: t => { if (t) bag.push(t); } } : x;
    for (const g of groups) {
      let d = B.pick(x.s.demands, g.demand?.id), p1: Picks = x.p;
      const to = d ? null : x.p.match?.[g.no];
      if (to && to !== 'new') {                                 // 人认过是同一件：和“关联正式 RR”一样，原来的计划、投入、人员都不动
        d = x.s.demands[to];
        d.rr = g.no;
        tot.same++;
        const k = defaults(x.c, d.id, g.srs);
        p1 = {
          ...x.p,
          bind: { ...k.bind, ...x.p.bind },
          content: { ...k.content, ...Object.fromEntries(Object.entries(x.p.content || {}).filter(([, v]) => v)) }
        };
        x.line(`看板已有需求“${d.name}”关联 ${g.no}，原有计划和投入不变`);
        x.log('demand', d.id, `关联 ${g.no}，已有计划和投入均保留`, { demandId: d.id });
        x.tell([d.by], `需求已关联 RR：${d.name}（${g.no}）`, dl(d.id));
      }
      if (!d) {
        const id = x.id('D');
        d = x.s.demands[id] = {
          id,
          name: g.name,
          desc: '',
          kind: '需求',
          rr: g.no,
          by: x.p.byId || null,
          on: x.today,
          noTrain: false,
          dueOn: null,
          scopeTBD: false
        };
        x.s.order.push(id);
        newContent(x, id, d.name, { by: d.by });
        fresh.push(d);
        x.log('demand', id, `${q.args.file ? '从文件引入' : '按部件版本引入'}，根据 SR、AR 的上级补充 ${g.no}`, { demandId: id });
        tot.rr++;
        if (y === x) x.line(`新增需求“${g.name}”（${g.no}）`);
        x.newId = x.newId || id;
      }
      const n = register(y, d, q, g.srs, p1, '版本');
      for (const k of ['sr', 'ar', 'sr0', 'ar0', 'sr1', 'ar1', 'moved', 'tasks', 'tests', 'bound'] as const) tot[k] += n[k];
      tot.to.push(...n.to);
      tot.late.push(...n.late);
      // 文件里早就在管的那几条也走一遍，但不算这次引入的
      if (n.sr + n.ar) got.push(d);
      if (tally([g], m)[0]) chosen.push({ demand: fresh.includes(d) ? null : d, srs: g.srs });
      if (n.tasks) {
        if (y === x) x.line(`“${d.name}”新增 ${madeText(n)}，待 SE 分工`);
        made1.push(d);
      }
      const loose = B.list(x.s.targets).some(t => x.s.contents[t.contentId].demandId === d.id);
      if (!loose && !x.c.s.demands[d.id]) bare.push(d.name);
    }
    if (y !== x) {
      if (fresh.length) x.line(`新增 ${fresh.length} 条需求：${x.S.join(fresh.map(d => d.name), 3)}`);
      if (tot.tasks) x.line(`新增 ${madeText(tot)}，待 SE 分工`);
      bagLines(x, bag);
    } else if (made1.length > 1) x.line(`共新增 ${madeText(tot)}`);
    const more = got.filter(d => !fresh.includes(d));
    if (more.length) x.line(`补充 ${more.length} 条已有需求：${x.S.join(more.map(d => d.name), 3)}`);
    if (bare.length) x.line(`${x.S.join(bare.map(t => `“${t}”`), 3)}的交付目标待定`);
    tellMade(x, made1);
    if (fresh.length && x.p.byId) x.tell(x.p.byId, `需求已引入：${fresh.length > 1 ? namesOf(fresh) : fresh[0].name}，请设置交付期望`, dl(fresh[0].id), `为${namesOf(fresh)}设置交付期望`);
    gotLines(x, tot);
    keepAll(x, q, L);
    markRr(x, q);
    x.brief = briefOf(x.c, x.p, chosen, tot, held.size);
    if (held.size) {
      x.line(`${held.size} 条需求待确认，本次未引入：${x.S.join([...held], 3)}`, 0);
      x.act = {
        label: `继续处理其余 ${held.size} 条`,
        to: { type: 'import.version', payload: { file: x.p.file, versionIds: x.p.versionIds, refs: x.p.refs, shiftId: x.p.shiftId, pullId: q.id } }
      };
    }
    const at = q.args.shiftId;
    if (at) {
      setOuts(x, at, L);
      took(x, q, `shift:${at}`, x.S.shift(at));
      const rest = setLeft(x, q, at, L);
      if (x.p.keepPlan) keepPlan(x, at, L, m);
      else if (tot.sr + tot.ar) x.line('未确认为原计划，新增内容待评估后再排期', 6);
      if (made1.length) x.act ||= { label: '查看分工', to: { page: 'demand', params: { id: made1[0].id, tab: 'work' } } };
      if (rest && !held.size) {
        x.line(`还有 ${rest} 个 SR 未定，可稍后继续处理`, 2);
        x.act2 = x.act;
        x.act = { label: `继续处理其余 ${rest} 项`, to: { type: 'import.version', payload: { shiftId: at, now: true } } };
      }
    }
    if (lone.length) x.line(`记录 ${lone.length} 条上级待核实的单据：${lone.slice(0, 3).map(o => o.no).join('、')}`, 5);
    if (tot.rr && !x.p.byId) x.line(`${tot.rr} 条新需求的产品负责人待定，指定后由其设置交付期望`, 3);
    const parts = !more.length ? '' : more.length === got.length ? '，均为补充已有需求' : `，其中新增 ${got.length - more.length} 条，补充 ${more.length} 条`, off = cnt(tot.sr0, tot.ar0), outN = outMoves(x.c, x.p, L).length;
    if (off) x.line(`引入，暂不纳入管理：${off}`, 5);
    x.title = [
      got.length ? `已引入 ${plural(got.length, tot.sr, tot.ar)}${parts}` : [tot.rr ? `已新增 ${tot.rr} 条需求` : '', tot.same ? `已关联 ${tot.same} 条现有需求` : ''].filter(Boolean).join('，'),
      tot.moved ? `${tot.moved} 个 SR 已归入需求` : ''
    ]
      .filter(Boolean)
      .join('，')
      || (tot.tasks ? `已新增 ${madeText(tot)}，待 SE 分工` : '')
      || (lone.length ? `已记录 ${lone.length} 条上级待核实的单据` : off ? '已记录未勾选的单据，均未纳入管理' : outN ? `已调整 ${outN} 个 SR 是否计入${x.S.shift(at!)}` : '本次查询未发现新增项');
    x.title += vague(q);
    x.link = at ? { kind: 'shift', id: at } : x.newId ? dl(x.newId) : null;
  },
});

// 替这一班拿主意的事：哪些不计入、是不是原计划。要能管这列火车，和排期同一级
const mineErr = (c: Calc, shiftId: Id, me: Person | null): string => (
  !me || levelOf(me) < 4 ? '仅该火车的管理人可设置' : notMine(c.s, me, c.s.shifts[shiftId].trainId)
);
/** 这一班还能不能排 */
const planOff = (c: Calc, shiftId: Id): string => (
  shiftOpts(c, c.s.shifts[shiftId].trainId).some(k => k.id === shiftId) ? '' : '该班次已封版、已发布或不发车，不能再排入'
);
type VerSet = Pulled & { outs?: Nos | null; keepPlan?: boolean | null; manage?: Nos | null };
const srsIn = (L: LookupVersions) => L.rrs.flatMap(g => g.srs.map(r => ({ r, rrNo: g.no })));
/** 不计入本班的，这次要改哪几个 */
const outMoves = (c: Calc, p: VerSet, L: LookupVersions) => {
  if (!p.outs || !P.get(p.pullId)?.args.shiftId) return [];
  const on = new Set(p.outs);
  return srsIn(L).filter(({ r }) => on.has(r.no) !== !!r.out);
};
const outErr = (c: Calc, p: VerSet, L: LookupVersions, me: Person | null): FieldError[] => {
  const at = P.get(p.pullId)?.args.shiftId, manage = new Set(p.manage || []);
  if (!at) return p.outs?.length || p.keepPlan ? [{ field: 'manage', text: '请先按班次查询，再设置是否计入该班次' }] : [];
  const by = new Map(srsIn(L).map(({ r }) => [r.no, r])), bad = (p.outs || []).find(no => !by.has(no) || by.get(no)!.managed),
    both = (p.outs || []).find(no => manage.has(no) || by.get(no)?.ars.some(a => manage.has(a.no)));
  const no = outMoves(c, p, L).length || p.keepPlan ? mineErr(c, at, me) : '';
  return [
    bad ? { field: 'manage', text: `${bad} 已纳入管理或不在本次查询中，不能标为不计入本班次` } : null,
    both ? { field: 'manage', text: `${both} 已勾选引入，不能同时标为不计入本班次` } : null,
    no ? { field: p.keepPlan ? 'keepPlan' : 'manage', text: no } : null,
    p.keepPlan && !no && planOff(c, at) ? { field: 'keepPlan', text: planOff(c, at) } : null
  ].filter(k => k !== null);
};
const setOuts = (x: Run<VerSet>, shiftId: Id, L: LookupVersions) => {
  const k = x.s.shifts[shiftId], l = outMoves(x.c, x.p, L), on = new Set(x.p.outs || []), add = l.filter(({ r }) => on.has(r.no)), back = l.filter(({ r }) => !on.has(r.no));
  if (!l.length) return;
  const outs = { ...k.outs };
  for (const { r, rrNo } of add) outs[r.no] = { rrNo, verText: r.ver, name: r.name, on: x.today, by: x.by };
  for (const { r } of back) delete outs[r.no];
  if (Object.keys(outs).length) k.outs = outs;
  else delete k.outs;
  // 整条需求都不计入的，刷新时提过的“尚未引入”也不用再办
  for (const g of L.rrs.filter(g => g.srs.every(r => on.has(r.no))))
    for (const d of B.list(x.s.diffs)) if (d.key === `待引入|${shiftId}|${g.no}` && isLeft(d)) Object.assign(d, { status: '已处理', how: '不属于这一班，不引入', by: x.by || undefined, doneOn: x.today });
  if (add.length) x.line(`${add.length} 个 SR 不计入${x.S.shift(shiftId)}：${x.S.join(add.map(({ r }) => r.no), 3)}`, 2);
  if (back.length) x.line(`${back.length} 个 SR 恢复为待定：${x.S.join(back.map(({ r }) => r.no), 3)}`, 2);
  x.log('shift', shiftId, [add.length && `不计入本班次：${add.map(({ r }) => r.no).join('、')}`, back.length && `恢复为待定：${back.map(({ r }) => r.no).join('、')}`].filter(Boolean).join('；'));
};
// 按班次取过一次，记下还有哪几个没定：没纳入管理、也没说不计入。没取全的，上次剩的也留着
const setLeft = (x: Run, q: Pull, shiftId: Id, L: LookupVersions): number => {
  const at = B.pick(x.s.refresh.at, `shift:${shiftId}`), k = x.s.shifts[shiftId], had = B.pick(x.c.s.refresh.at, `shift:${shiftId}`)?.left || [];
  const l = srsIn(L).filter(({ r }) => r.here), now = l.filter(({ r, rrNo }) => {
    const out = outOf(k, r, rrNo);
    if (out === '变了') k.outs![r.no].stale = true;
    return !out || out === '变了';
  }).map(({ r }) => r.no);
  if (at) at.left = B.uniq([...now, ...(q.result === '取全了' ? [] : had)]).filter(no => !x.s.srs[no]?.managed);
  return shiftLeft(x.s, shiftId).length;
};
/** 这一班还有哪几个 SR 没定 */
export const shiftLeft = (s: State, shiftId: Id): string[] => {
  const { outs } = s.shifts[shiftId];
  return (B.pick(s.refresh.at || {}, `shift:${shiftId}`)?.left || []).filter(no => !B.pick(s.srs, no)?.managed && (!B.pick(outs || {}, no) || outs![no].stale));
};
// 这一批本来就是这一班的：引入完直接排到本班。已经排在别的班的不动，列出来
const keepPlan = (x: Run, shiftId: Id, L: LookupVersions, manage: Set<string>) => {
  const c = calcFresh(x.s), { trainId } = x.s.shifts[shiftId],
    ids = B.uniq(srsIn(L).filter(({ r }) => r.here && (manage.has(r.no) || r.ars.some(a => manage.has(a.no)))).flatMap(({ r }) => x.s.srs[r.no]?.serve || [])),
    ts = ids.map(i => x.s.targets[i]).filter(t => t && t.trainId === trainId && c.live(t)),
    go = ts.filter(t => !t.plan), other = ts.filter(t => t.plan && t.plan !== shiftId);
  if (go.length) x.reason ||= '接管时确认为原计划';
  setPlan(x, go.map(t => ({ targetId: t.id, shiftId })), c);
  if (other.length) x.line(`${other.length} 个交付目标已排在其他班次，计划不变：${x.S.join(other.map(t => sayer(c).target(t.id)), 3)}`, 2);
  if (!go.length && !other.length) x.line('没有需要排期的交付目标', 6);
};
const BAG: [RegExp, string][] = [
  [/^(.*)：适用火车待选择$/, '适用火车待选择'], [/^(\S+).*：所属交付内容待 SE 选择$/, '所属交付内容待 SE 选择'],
  [/^(\S+) 关联现有任务/, '关联现有任务，原有安排和投入不变'], [/^(\S+) 由“.*”归入/, '改归现在的需求，原需求的任务和计划不变']
];
const bagLines = (x: Run, bag: string[]) => {
  const by = new Map<string, string[]>();
  for (const t of bag) {
    const hit = BAG.map(([re, say]) => ({ who: re.exec(t)?.[1], say })).find(k => k.who);
    if (hit) B.ensure(by, hit.say, () => []).push(hit.who!);
    else x.line(t, 1);
  }
  for (const [say, l] of by) x.line(l.length > 1 ? `${l.length} 项${say}：${x.S.join(l, 3)}` : `${l[0]}：${say}`, 1);
};

// 归哪条需求、放哪项内容。scope.set、刷新、处理变化都看它
const srOf = (s: State, no: string | null | undefined): Sr | undefined => B.pick(s.srs, no) || B.pick(s.srs, B.pick(s.ars, no)?.srNo);
const demandOf = (s: State, no: string | null | undefined): Demand | null => B.pick(s.demands, srOf(s, no)?.demandId) || null;
const arsOf = (s: State, no: string) => B.list(s.ars).filter(a => a.srNo === no),
  tasksOf = (s: State, no: string) => B.list(s.tasks).filter(t => (t.arNos.includes(no) || t.srNo === no) && t.state !== '已取消');
/** 几条单据，SR、AR 都行 */
const NOS = { nos: fill(list(or(id('srs'), id('ars')), MANY)) };
export const scopeSet = def('scope.set', {
  in: { ...NOS, managed: flag },
  name: (c, p) => (p.managed ? '纳入管理' : '移出管理'),
  need: 2,
  form: (c, p) => ({ now: [p.managed ? '纳入管理后进入待办和排期' : '移出管理后仍可查阅，不再进入待办和排期'], vals: { nos: p.nos || [], managed: !!p.managed } }),
  check: (c, p) => {
    const nos = p.nos || [], lone = nos.find(no => !demandOf(c.s, no));
    return {
      errors: [
        nos.length ? null : { field: 'nos', text: '请至少选择一项' },
        lone ? { field: 'nos', text: `${lone} 的所属需求待核实，请先归入需求` } : null,
        !lone && !p.managed && nos.some(no => tasksOf(c.s, no).some(t => t.state !== '等分配'))
          ? { field: 'nos', text: '相关任务已分配人员，不能移出管理。请先取消任务' }
          : null
      ]
    };
  },
  run: x => {
    const n = zero(), s = x.s;
    for (const no of x.p.nos) {
      const sr = srOf(s, no), d = demandOf(s, no);
      if (!sr || !d) continue;                                   // check 查过了，这里一定有
      const cs = B.list(s.contents).filter(k => k.demandId === d.id), list = s.srs[no] ? arsOf(s, no) : [s.ars[no]];
      if (!x.p.managed) {
        (s.srs[no] || s.ars[no]).managed = false;
        list.forEach(a => { a.managed = false; });
        for (const t of tasksOf(s, no)) {
          t.state = '已取消';
          t.reason = '移出管理';
        }
        x.log('sr', no, `将 ${no} 移出管理`, { demandId: d.id });
        continue;
      }
      const k: Id | null = sr.contentId || fitContent(cs, strip(sr.name))?.id || (cs.length ? null : newContent(x, d.id, d.name, {}));
      if (!k) {
        park(x, sr, d);
        x.line(`${sr.no} ${sr.name}：所属交付内容待 SE 选择`);
        continue;
      }
      const placed = Object.assign(sr, { managed: true, contentId: k });
      if (!sr.serve.length) autoServe(x, placed);
      const m = X.matcher(s, d.id);
      for (const a of list) {
        a.managed = true;
        autoPlan(x, d, sr, a, m, n);
      }
      x.log('sr', no, `将 ${no} 纳入管理`, { demandId: d.id });
    }
    bringTests(x, n);
    x.title = `${x.p.managed ? '已纳入管理' : '已移出管理，仍可查阅'}：${x.p.nos.join('、')}`;
    if (n.tasks) {
      x.line(`新增 ${madeText(n)}，待 SE 分工`);
      tellMade(x, x.p.nos.flatMap(no => demandOf(s, no) || []));
    }
  },
});
// 角色里有 SE 的，或者 3 级起：指到一条需求、改部件清单、更新版本候选
export const SEER = { need: 3, own: (_c: Calc, _p: object, me: Person | null) => (isSe(me) ? { level: 1 } : null) };
// 上级待核实的，由人指到一条需求。以后平台给了别的上级，不自动搬，出一条变化等核对
export const upBind = def('up.bind', {
  ...SEER,
  in: { ...NOS, demandId: fill(id('demands'), '请选择需求') },
  name: '归入需求',
  form: (c, p) => ({
    now: ['未从 DevOps 取得其所属需求，需人工指定。后续取得上级时，如与指定的需求不一致，将提示核对'],
    vals: { nos: p.nos || [], demandId: p.demandId || null },
    opts: { demands: B.list(c.s.demands).filter(d => d.kind === '需求').map(d => ({ id: d.id, name: d.name, rrText: d.rr || '未关联 RR' })) }
  }),
  check: (c, p) => ({
    errors: [
      p.nos?.length && p.nos.every(no => srOf(c.s, no)) ? null : { field: 'nos', text: '请至少选择一项' },
      (p.nos || []).some(no => demandOf(c.s, no)) ? { field: 'nos', text: '部分单据已归入需求，请刷新后重新选择' } : null,
      B.pick(c.s.demands, p.demandId)?.kind === '需求' ? null : { field: 'demandId', text: '请选择需求' }
    ]
  }),
  run: x => {
    const d = x.s.demands[x.p.demandId], l = B.uniq(x.p.nos.flatMap(no => srOf(x.s, no)?.no || []));
    for (const no of l) {
      const r = x.s.srs[no];
      Object.assign(r, { demandId: d.id, rrNo: d.rr, bound: { by: x.by || '', on: x.today } });
      park(x, r, d);
      x.log('sr', no, `将 ${no} 归入“${d.name}”`, { demandId: d.id });
    }
    x.title = `${l.join('、')} 已归入“${d.name}”`;
    x.line('所属交付内容待 SE 选择');
    x.link = dl(d.id);
  },
});

/* ---------- 刷新 ---------- */
const LACK: [Why, string][] = [['没取到', '未取得'], ['没查到', '未查到'], ['没连上', '因连接中断未取得'], ['没权限', '无权查看']];
const UNSURE = '数据完整性待核实';
// 文件只说得了它自己有什么，不拿“全不全”去说它
const vague = (q: Pull | null) => (q && !q.args.file && q.result === '说不准全不全' ? `，${UNSURE}` : '');
const gapText = (gaps: readonly Gap[]): string => {
  const cut = gaps.filter(g => g.list).length;
  return [
    ...LACK.map(([why, word]) => {
      const n = B.sum(gaps.filter(g => !g.list && g.why === why), g => g.n || 1);
      return n ? `${n} 条${word}` : '';
    }),
    cut ? `${cut} 处下级未取全` : ''
  ]
    .filter(Boolean)
    .join('，');
};
// 这个范围什么时候取的、取全没有。引入和刷新都记。这次看过的每条 RR 也各记一笔，页面不用拿“全部”那一笔顶；没连上的、看不到的不算取过
const note = (x: Run, q: Pull, range: string, scope: string, gaps: readonly Gap[], text: string): RefreshAt => {
  markRr(x, q);                                                  // 先记下平台给过的号，下面这一次没查到也不忘
  const s = x.s,
    id = x.id('Q'),
    withRR = rrOwner(s, q),
    // 按平台的写法去问、没问到的，看板上还是原来登记的号：记在那个号下面，页面才看得到
    keyOf = (no: string) => `rr:${withRR(no)?.rr ?? no}`,
    key = range.startsWith('rr:') ? keyOf(range.slice(3)) : range,
    of = (g: Gap): Id | null => (demandOf(s, g.no) || demandOf(s, g.under) || withRR(g.no) || withRR(g.under))?.id || null,
    rrs = q.args.rrs || (q.args.no ? [q.args.no] : []),
    mine = new Set(rrs.flatMap(no => withRR(no)?.id || []));
  const last: RefreshAt = {
    run: id,
    pull: q.id,
    by: q.by,
    on: q.on,
    scope,
    result: q.result,
    part: q.result === '没连上' ? '没连上' : gaps.length ? '部分' : '全部',
    more: !!q.more,
    text
  };
  if (q.result === '没连上' || q.args.file) return last;
  const lack = gaps.map((g): RefreshGap => ({ run: id, key, demandId: of(g), ...g })),
    at: Record<string, RefreshAt> = { ...s.refresh.at, [key]: last },
    sub = (no: string) => q.said.get(`列SR${JSON.stringify({ no })}`);
  for (const no of rrs) {
    const own = keyOf(no);
    if (q.rr.has(no) || sub(no)?.items.length) {
      const did = withRR(no)?.id, k = gaps.filter(g => did && of(g) === did);
      at[own] = {
        ...last,
        part: k.length ? '部分' : '全部',
        none: sub(no)?.result === '确实没有',
        ...(key === own ? {} : { text: `刷新${scope}时同步取得${k.length ? `，${gapText(k)}` : ''}` })
      };
    }
    // 查过、没查到它的：miss 写怎么没查到。以前取到过的不盖掉，单独查它的那一次才盖
    else if (missOf(q, no) && (key === own || !at[own] || at[own].miss))
      at[own] = { ...last, part: '部分', miss: missOf(q, no), text: missOf(q, no) };
  }
  // 只按部件版本查到过的：以前没单独取过才记，不盖掉取得更全的那一笔
  for (const d of B.list(s.demands))
    if (d.rr && q.rr.has(d.rr) && !rrs.includes(d.rr) && (!at[`rr:${d.rr}`] || at[`rr:${d.rr}`].via || at[`rr:${d.rr}`].miss))
      at[`rr:${d.rr}`] = { ...last, via: '版本', part: '全部', none: false, text: '按部件版本查得，其他下级 SR 待核实' };
  s.refresh.at = at;
  s.refresh.gaps = [
    ...(key === 'all' ? [] : (s.refresh.gaps || []).filter(g => !(g.demandId && mine.has(g.demandId)) && g.key !== key)),
    ...lack
  ];
  if (key === 'all') s.refresh.last = last;
  for (const [k, a] of q.said)
    if (k.startsWith('列AR')) {
      const r = s.srs[JSON.parse(k.slice(3)).no];
      if (r) r.arNone = a.result === '确实没有';
    }
  return last;
};
const sawOf = (q: Pull) => q.sr.size + q.ar.size;   // 这次取回来几条：预览、回执、记录都用它。查一个班次时，还没引入的也算在里面
const took = (x: Run, q: Pull, key: string, scope: string) => {
  const gaps = X.miss(x.c.s, q), bad = gapText(gaps);
  note(x, q, key, scope, gaps, bad || (q.result === '取全了' ? '已取得全部数据' : UNSURE));
};
const REFRESH = { ...PULL, ...COMPS, scope: word('all', 'rr', 'shift', 'file'), /** 哪条需求（或者 RR 号）、哪一班 */ id: text(200) };
const refreshErr = (p: In<typeof REFRESH>): string => {
  const q = P.get(p.pullId);
  if (p.scope === 'file') return q && q.kind === '刷新' && q.args.file ? '' : noFile(p);
  return !q || q.kind !== '刷新' ? '请先从 DevOps 获取数据'
    : q.args.scope !== (p.scope || 'all') || (q.args.id || null) !== (p.id || null) ? '刷新范围已更改，请重新获取'
    : '';
};
export const sourceRefresh = def('source.refresh', {
  in: REFRESH,
  name: (c, p) => (p.scope === 'file' ? '用文件核对' : '刷新'),
  need: 2,
  own: (c, p, me) => {
    const d = p.scope === 'rr' && p.id ? B.pick(c.s.demands, p.id) || rrOwner(c.s)(p.id) : null;
    return me && d && d.by === me.id ? { level: 1 } : null;
  },
  gate: (c, p) => (p.scope === 'file' ? '' : X.barred(p.scope === 'shift' ? 'shift.refresh' : 'source.refresh')),
  form: (c, p, S) => {
    const scope: NonNullable<typeof p.scope> = p.scope || 'all',
      id = p.id || null,
      d = scope === 'rr' ? B.pick(c.s.demands, id) : null,
      key = scope === 'all' ? 'all' : `${scope}:${d ? d.rr : id}`,
      at = B.pick(c.s.refresh.at || {}, key),
      q = refreshErr(p) ? null : P.get(p.pullId),
      gaps = q ? X.miss(c.s, q) : [],
      seen = q ? sawOf(q) : 0;
    const vals = { scope, id, pullId: q ? q.id : null, newComps: p.newComps || [] }, file = scope === 'file' && q ? paper(c, q) : null;
    if (scope === 'file')
      return {
        now: [],
        vals,
        opts: { caps: X.caps(), pull: null, last: null, file },
        note: '用 SR、AR 清单核对看板上已有的单据。仅更新参考信息，不影响计划、分配和进度'
      };
    return {
      title: `刷新：${!id ? '全部' : scope === 'shift' ? S.shift(id) : d ? `“${d.name}”` : id}`,
      now: [at ? S.sp(`上次${at.miss ? '查询' : '刷新'}：${S.date(at.on)}${at.by ? `，${S.person(at.by)}` : ''}。结果：${at.text}`) : '该范围尚未刷新'],
      vals,
      opts: {
        caps: X.caps(),
        file,
        pull: q
          ? { id: q.id, on: q.on, by: q.by, result: q.result, more: q.more, stale: q.stale, seen, gaps: gaps.map(g => g.text) }
          : null,
        last: at || null
      },
      note: '仅更新单据的参考信息，不影响看板中的计划、分配和进度'
    };
  },
  check: (c, p) => {
    const e = refreshErr(p), q = e ? null : P.get(p.pullId);
    return {
      errors: [e ? { field: 'pullId', text: e } : null],
      warnings: q ? [q.stale || null, q.result === '没连上' ? '无法连接 DevOps，本次未取得数据。看板内容不受影响' : null] : []
    };
  },
  run: x => {
    const s = x.s, c = x.c, S = x.S, q = P.get(x.p.pullId);
    if (!q) return;                                              // check 查过了，这里一定有
    const k = q.args,
      scope = k.text || '',
      key = k.key || '',
      up = (no: string) => (q.sr.get(no) || q.sr.get(q.ar.get(no)?.up || ''))?.up || '',
      how = (no: string): Hit => (
        q.hit.has(no) ? { how: '版本', versionId: (B.pick(s.srs, no) || s.ars[no]).versionId }
          : { how: 'RR', no: owner(up(no))?.rr || up(no) }
      );
    if (q.result === '没连上') {
      s.refresh.fail = { on: x.today, scope, text: '无法连接 DevOps' };
      s.refresh.runs.unshift({
        id: x.id('Q'),
        by: x.by,
        n: 0,
        on: x.today,
        scope,
        part: '没连上',
        result: '没连上',
        text: '无法连接 DevOps，未取得数据'
      });
      x.tone = 'idle';
      x.title = '无法连接 DevOps，本次未取得数据';
      x.line('看板内容不变，请稍后再试');
      return;
    }
    // 文件核对不说明平台连得上了
    if (!k.file) s.refresh.fail = null;
    addComps(x, q, x.p.newComps);
    // 单条刷新只写选中的那条需求：改号、归进来、新增的都不碰别的。单据真的换了归属的，照旧提出来
    const only = k.scope === 'rr' ? (B.pick(s.demands, k.id) ?? rrOwner(s, q)(k.id))?.id : undefined;
    // 这次带回来的号；以前取到过、上级还没归进来的也算
    useNo(x, [...q.rr.keys(), ...[...q.sr.values()].map(r => r.up), ...B.list(s.srs).map(r => (r.demandId ? null : rrGiven(r)))], q, only);
    const one = rrSame(s, q), owner = rrOwner(s, q, one), gaps = X.miss(c.s, q);
    let quiet = 0;
    const clear: string[] = [];
    // 过去了的：以前没取到、现在取到了，或者平台又改成别的了
    const over = (pre: string, why: string) => {
      for (const d of B.list(s.diffs)) if (d.key.startsWith(`${pre}|`) && !d.over) drop(x, d, why);
    };
    const moved = new Set(B.list(s.diffs).filter(d => d.kind === '归属' && !d.over).map(d => d.no));
    const change = (pre: string, val: string | null | undefined, d: NewDiff) => {
      if (B.list(s.diffs).some(q => q.key === `${pre}|${val}` && !q.over)) return null;
      over(pre, '平台上又改了');
      return addDiff(x, `${pre}|${val}`, d);
    };
    // 版本变了，牵涉几列就按列各记一条，各等各列的管理人：办完一条不影响另一条，谁也不用替别人那一列做主
    const verDiff = (old: Sr | Ar, now: Row, demandId: Id | null, targetIds: readonly Id[], taskIds: readonly Id[]) => {
      const at = putOf(x, q, now),
        sh = ver.shifts(s, at.versionId),
        was = old.verText || '未填写',
        live = targetIds.map(i => s.targets[i]).filter(t => t && c.live(t)),
        d = { no: now.no, demandId, versionId: at.versionId, from: old.verText || '没写', to: now.ver || '没写' },
        said = `${now.no} 的部件版本已变更：${was} → ${now.ver || '未填写'}`;
      over(`版本|${now.no}`, '平台上又改了');
      // 没有在途的交付目标，就没有计划可动，记下来就行
      if (!live.length)
        return addDiff(x, `版本|${now.no}||${now.ver}`, { ...d, kind: '版本', title: said, text: '没有在途的交付目标，无需处理', status: '只记录' });
      for (const trainId of B.uniq(live.map(t => t.trainId))) {
        const on = live.filter(t => t.trainId === trainId),
          ids = on.map(t => t.id),
          name = s.trains[trainId].name,
          own = sh.filter(h => h.trainId === trainId),
          hit = own.find(h => !h.released) || own[0],
          plans = B.uniq(on.flatMap(t => t.plan || [])),
          planned = plans.map(i => S.shift(i, 'short')),
          one = {
            ...d,
            trainId,
            targetIds: ids,
            taskIds: taskIds.filter(i => s.tasks[i].serves.some(k => ids.includes(k)))
          };
        if (hit)
          addDiff(x, `版本|${now.no}|${trainId}|${now.ver}`, {
            ...one,
            kind: '版本',
            title: `${name} · ${said}`,
            text: `${now.ver} 对应 ${S.shift(hit.id, 'short')}${planned.length ? `，看板计划仍为 ${planned.join('、')}` : ''}`,
            shiftId: hit.id,
            status: plans.length === 1 && plans[0] === hit.id ? '只记录' : '等处理'
          });
        else
          addDiff(x, `版本|${now.no}|${trainId}|${now.ver}`, {
            ...one,
            kind: '没有对应班次',
            title: now.ver ? `${name} · ${now.comp} ${now.ver} 未关联班次` : `${name} · ${now.no} 的部件版本已在 DevOps 中移除`,
            text: now.ver ? S.sp(`${now.no} 的部件版本由 ${was} 改为 ${now.ver}，请先将该版本关联到${name}的班次`) : `原部件版本为 ${was}，当前未填写。看板计划未变更`
          });
      }
    };
    // 文件里的部件没加进清单的，当作没写：单据原来关联的部件不变
    const kept = (r: Sr | Ar, now: Row | undefined): Row | undefined => {
      const was = B.pick(s.components, r.componentId);
      if (!k.file || !was || !now?.comp || X.at(s, now).componentId) return now;
      return { ...now, comp: was.name, compId: was.srcId, project: was.project };
    };
    // 登记过的一条一条比。平台没给的字段不比、也不动
    const each = (r: Sr | Ar) => {
      const sr = 'rrNo' in r ? r : null,
        ar = 'rrNo' in r ? null : r,
        now = kept(r, (sr ? q.sr : q.ar).get(r.no)),
        ts = tasksOf(s, r.no).filter(t => sr || t.arNos.includes(r.no)),
        // AR 换了上级，任务还留在原来的需求：变化记在任务那条需求下
        d = (ar && B.pick(s.demands, ts[0]?.demandId)) || demandOf(s, r.no),
        did = d ? d.id : null,
        serve = sr ? sr.serve : B.uniq(ts.flatMap(t => t.serves)),
        why = q.why[r.no];
      if (!now) {
        if (!why) return;
        if (sr?.stub) {
          if (why === sr.why) sr.upGot = got(q);
          return;
        }
        r.missing = X.why(why);
        if (d)
          change(`没取到|${r.no}`, why, {
            kind: '没取到',
            no: r.no,
            demandId: did,
            title: `${r.no} ${r.missing}${why === '没权限' ? '' : '，待核实'}`,
            text: `未视为删除，看板任务“${r.name}”的安排、进度和占用均保留`,
            to: r.missing
          });
        return;
      }
      const stub = sr?.stub;
      if (r.missing) {
        r.missing = '';
        over(`没取到|${r.no}`, '又取到了');
      }
      if (q.hit.has(r.no)) hitBy(r, { how: '版本', versionId: r.versionId });
      if (sr) unstub(x, q, sr, now);
      r.got = got(q);
      if (now.id) r.srcId = now.id;
      if (now.project) r.project = now.project;
      if (now.name !== undefined && now.name !== r.name) {
        if (d)
          change(`名称|${r.no}`, now.name, {
            kind: '名称',
            no: r.no,
            demandId: did,
            title: `${r.no} 已改名`,
            text: `${r.name} → ${now.name}`,
            from: r.name,
            to: now.name,
            status: '只记录'
          });
        r.name = now.name;
      }
      if (now.ver !== undefined && now.ver !== r.verText) {
        const up = ar?.srNo ? q.sr.get(ar.srNo) : null;
        if (r.managed && !(up && up.ver === now.ver && up.compId === now.compId)) verDiff(r, now, did, serve, ts.map(t => t.id));
        Object.assign(r, putOf(x, q, now));
        quiet++;
      } else if (!r.componentId && now.comp) Object.assign(r, putOf(x, q, now));   // 部件后来加进清单的，补上
      const was = 'rrNo' in r ? r.rrNo : r.srNo, up = now.up, own = owner(up);
      // 只是写法不一样，不算换了上级：跟着需求现在的号。看板上几条都像、说不准跟谁的，不动
      const same = !!sr && !!was && !!up && !!one(was, up) && (own?.id ?? did) === did;
      if (same) sr.rrNo = own?.rr || (k.file || own === null ? was : up);
      const agree = same || (up || null) === (was || null);
      // 平台又改回来，或者号已照平台改好：以前提的“上级已变更”不用再处理
      if (agree && up !== undefined && !k.file && moved.has(r.no)) over(`归属|${r.no}`, '上级已一致');
      if (!agree && up !== undefined) {
        if (d && sr?.bound && !up) return;                       // 人指过的，平台还是没写上级
        if (d) {
          const to = !up ? null : sr ? q.rr.get(up) : q.sr.get(up) || s.srs[up];
          // 两头都写明：平台上归谁，看板里现在归谁
          const at = (!sr && was && s.srs[was]?.name) || d.name;
          change(`归属|${r.no}`, up || '', {
            kind: '归属',
            no: r.no,
            demandId: did,
            title: `${r.no} 的上级已变更：${was || '未填写'} → ${up || '未填写'}`,
            text:
              `“${r.name}”在 DevOps 中${up ? `已归入${to?.name ? `“${to.name}”` : ` ${up}`}` : '未填写上级'}，看板中仍属于“${at}”。`
              + `涉及 ${serve.length} 个交付目标、${ts.length} 项任务，请选择处理方式`,
            from: was || '',
            to: up || '',
            targetIds: serve,
            taskIds: ts.map(t => t.id)
          });
          if (sr && up) gave(q, sr, up);
        } else if (sr) Object.assign(sr, { rrNo: up || null, up: upOf(q, up), upGot: upBy(q, up) });
      } else if (sr && up) {
        if (sr.bound) {                                          // 来源也写着这个上级，不再算人指的
          delete sr.bound;
          delete sr.upGot;
        }
        gave(q, sr, up);
      }
      if (sr && !d && sr.rrNo && (upNow(q, sr, sr.rrNo) || (stub && sr.up === '有'))) clear.push(sr.no);
      if (ar) people(ar, now, ts, d);
    };
    // AR 上的人和工作量变了，等组长看
    const people = (r: Ar, now: Row, ts: Task[], d: Demand | null) => {
      const busy = ts.filter(t => !['等分配', '已完成'].includes(t.state));
      const who = (v: Parameters<typeof X.names>[0]) => X.names(v).slice().sort().join('、');
      const blank = (v: string) => (!v || v === '没写' ? '未填写' : v);
      const rows: [key: string, kind: '人员' | '工作量', was: string, now: string | undefined][] = [
        ['dev', '人员', who(r.dev), now.dev && who(now.dev)],
        ['test', '人员', who(r.test), now.test && who(now.test)],
        ['work', '工作量', X.workText(r), now.work === undefined ? undefined : X.workText(now)]
      ];
      for (const [key, kd, a, b] of rows)
        if (b !== undefined && a !== b) {
          quiet++;
          if (r.managed && d)
            change(`${kd}|${r.no}|${key}`, b, {
              kind: kd,
              no: r.no,
              demandId: d.id,
              title: `${r.no} 的${kd === '工作量' ? kd : key === 'dev' ? '开发人员' : '测试人员'}已变更：${blank(a)} → ${blank(b)}`,
              text: busy.length
                ? S.sp(`看板中仍由${busy.map(t => `${S.who(t)}负责，剩余 ${B.num(c.leftNow(c.s.tasks[t.id]))} 人天`).join('；')}，未变更`)
                : '任务待分配，建议安排已同步更新',
              from: a,
              to: b,
              taskIds: ts.map(t => t.id),
              status: busy.length ? '等处理' : '只记录',
              groupId: ts[0] ? ts[0].groupId : null
            });
        }
      const { dev, test, work, unit, workKind } = now;
      if (dev) r.dev = X.names(dev);
      if (test) r.test = X.names(test);
      if (work !== undefined) r.work = work;
      if (unit !== undefined) r.unit = unit;
      if (workKind !== undefined) r.workKind = workKind;
      for (const t of ts)
        if (t.state === '等分配' && t.suggest && t.phase === '开发') {
          Object.assign(t.suggest, advise(s, r, '开发'));
          t.refPd = X.refPd(r);
        }
    };
    const had = { srs: B.list(s.srs), ars: B.list(s.ars) };
    had.srs.forEach(each);
    had.ars.forEach(each);
    // 原来上级待核实、现在知道归谁了：归进去，不多出一条
    for (const r of had.srs) {
      const d = r.demandId ? null : owner(r.rrNo);
      if (!d || (only && d.id !== only)) continue;
      intoDemand(r, d);
      arsOf(s, r.no).forEach(a => { a.up = '有'; });
      x.line(`${r.no} 的上级已确认，归入“${d.name}”`);
      park(x, r, d);
    }
    const known = clear.filter(no => !s.srs[no].demandId);
    if (known.length)
      x.line(S.sp(`${S.join(known, 3)} 的上级已可查看：${S.join(B.uniq(known.map(no => `${s.srs[no].rrNo} ${s.srs[no].upName}`)), 3)}，尚未引入`));
    // 新增：在管的 SR 下多出来的 AR 直接带进来；新的 SR 先核对放哪项内容
    const made = zero(), add: string[] = [],
      fresh = [...q.sr.values()].filter(r => !s.srs[r.no]).map(r => ({ r, to: owner(r.up)?.id }));
    for (const d of B.list(s.demands).filter(d => d.rr && (!only || d.id === only))) {
      for (const { r, to } of fresh)
        if (to === d.id && !s.srs[r.no]) {
          hitBy(newSr(x, q, r, d.id), how(r.no));
          add.push(r.no);
          for (const a of q.ar.values())
            if (a.up === r.no && !s.ars[a.no]) {
              hitBy(newAr(x, q, a), how(a.no));
              add.push(a.no);
            }
          park(x, s.srs[r.no], d);
        }
      const m = X.matcher(s, d.id);
      for (const a of q.ar.values())
        if (!s.ars[a.no] && a.up && B.pick(s.srs, a.up)?.demandId === d.id) {
          const sr = s.srs[a.up], ar = Object.assign(newAr(x, q, a), { managed: sr.managed });
          hitBy(ar, how(a.no));
          add.push(a.no);
          if (!sr.managed) continue;
          const b = autoPlan(x, d, sr, ar, m, made);
          addDiff(x, `新增AR|${a.no}`, {
            kind: '新增 AR',
            no: a.no,
            demandId: d.id,
            title: `${d.name} · 新增 ${a.no} ${a.name}`,
            text: b.pick && b.pick !== 'new' ? `已关联现有任务“${S.task(b.pick)}”，未重复创建`
              : b.maybe.length ? `已新增 1 项开发，待 SE 分工。可能与“${S.task(b.maybe[0])}”为同一项，分工时可选择关联`
              : '已新增 1 项开发，待 SE 分工',
            to: a.no,
            status: '只记录',
            targetIds: sr.serve.slice()
          });
        }
    }
    bringTests(x, made);
    if (made.tasks) tellMade(x, add.flatMap(no => demandOf(s, no) || []));
    if (k.shiftId) {
      const L = X.lookupVersions(c, q);
      for (const g of L.rrs)
        if (!g.demand && g.here && !g.srs.every(r => r.out))
          addDiff(x, `待引入|${k.shiftId}|${g.no}`, {
            kind: '等引入',
            no: g.no,
            title: `${g.no} ${g.name} · 尚未引入`,
            text: `${S.shift(k.shiftId)}的部件版本中包含该需求的 ${g.srs.length} 个 SR、${B.sum(g.srs, r => r.ars.length)} 个 AR`,
            to: g.no,
            shiftId: k.shiftId
          });
      keepAll(x, q, L);
      if (L.lost) x.line(L.lost);
    }
    const news = B.list(s.diffs).filter(q => !c.s.diffs[q.id]), bad = k.file ? (gaps.length ? `${gaps.length} 行无法读取` : '') : gapText(gaps);
    const did = news.filter(q => q.kind !== '没取到').length,
      saw = `已核对 ${sawOf(q)} 条记录，${did ? `发现 ${did} 项变化` : known.length ? `${known.length} 条的上级已可查看` : '未发现变化'}`,
      text = S.sp(bad ? `${saw}；${bad}` : k.file ? saw : q.result === '取全了' ? `已取得全部数据，${saw}` : `${saw}；${UNSURE}`);
    s.refresh.runs.unshift({ id: x.id('Q'), n: news.length, ...note(x, q, key, scope, gaps, text), by: x.by });
    s.refresh.runs.length = Math.min(s.refresh.runs.length, 20);
    if (k.shiftId) setLeft(x, q, k.shiftId, X.lookupVersions(c, q));
    if (bad) x.tone = 'warn';
    const verb = k.file ? '核对' : '刷新';
    x.title = bad && !k.file ? `仅取得部分数据：${bad}`
      : did ? `本次${verb}发现 ${did} 项变化`
      : known.length ? `本次${verb}后，${known.length} 条的上级已可查看`
      : `本次${verb}未发现变化`;
    if (k.file) {
      if (bad) x.line(`文件中有 ${bad}：${gaps.slice(0, 4).map(g => g.text).join('；')}`);
      x.line('文件中没有的单据不作处理，看板中的记录均保留', 8);
    } else if (bad) x.line(`${gaps.slice(0, 4).map(g => g.text).join('；')}。看板中的记录均保留，不按删除处理`);
    else if (q.result !== '取全了') x.line('已核对本次取得的记录，DevOps 是否还有其他新增项待核实', 8);
    for (const q of news.filter(q => q.kind !== '没取到').slice(0, 6)) x.line(q.title);
    if (news.length || quiet) x.line('看板中的计划、分配和进度不变', 9);
    for (const q of news) {
      if (q.status === '等处理' && ['版本', '没有对应班次', '人员', '工作量', '归属'].includes(q.kind))
        x.tell(diffWho(s, q), `DevOps 变化待核对：${q.title}`, q.demandId ? dl(q.demandId) : null, `核对：${q.title}`);
      x.log('diff', q.id, `${q.title}：${q.text}`, { demandId: q.demandId, from: k.file ? '文件核对' : 'DevOps 刷新', by: null });
    }
    x.link = x.p.scope === 'rr' && x.p.id && B.pick(s.demands, x.p.id) ? dl(x.p.id) : null;
  },
});

/* ---------- 部件清单和版本候选 ---------- */
const COMP = {
  name: fill(text(40), '请填写部件名称'),
  project: text(100),
  srcId: text(200),
  devGroups: list(id('groups'), 100),
  testGroups: list(id('groups'), 100),
  /** 测试也须在就绪日前完成。没传就照旧 */
  testToo: flag
};
/** 部件关联哪些组，全局共用：开发经理都能改，组长只能改自己带的组，其他人改不了 */
const mayGroup = (s: State, me: Person | null, g: Group | undefined): boolean => linksAll(s, me) || (!!g && !!me && isHead(s, g.id, me.id));
/** 部件的名称、项目、截止日归 SE 和开发经理管；组长进来只改本组的关联 */
const wholeComp = (s: State, me: Person | null): boolean => isSe(me) || levelOf(me, s.roleLevels) >= 3;
const compForm = (c: Calc, k: Partial<Component>, me: Person | null) => ({
  vals: {
    name: k.name || '',
    project: k.project || '',
    srcId: k.srcId || null,
    devGroups: (k.devGroups || []).slice(),
    testGroups: (k.testGroups || []).slice(),
    testToo: !!k.testToo
  },
  opts: {
    whole: wholeComp(c.s, me),
    groups: B.list(c.s.groups).filter(g => ['开发', '测试'].includes(g.kind)).map(g => ({ id: g.id, name: g.name, kind: g.kind, may: mayGroup(c.s, me, g) }))
  },
  note: '分工时从关联的组中选择。调整后，已派发的任务不变'
});
const compErr = (c: Calc, p: In<typeof COMP>, id: Id | null, me: Person | null) => {
  const n = trim(p.name),
    pj = trim(p.project),
    dup = B.list(c.s.components).find(
      k => k.id !== id && (p.srcId && k.srcId ? k.srcId === p.srcId : k.name === n && (!pj || !k.project || k.project === pj))
    ),
    bad = (l: Nos | null | undefined, kind: Group['kind']) => (l || []).some(g => c.s.groups[g].kind !== kind),
    was = id ? c.s.components[id] : null;
  const stuck = (k: 'devGroups' | 'testGroups') => {
    const a = was?.[k] || [], b = p[k] === undefined ? a : p[k] || [],
      ch = [...a.filter(g => !b.includes(g)), ...b.filter(g => !a.includes(g))].filter(g => !mayGroup(c.s, me, c.s.groups[g]));
    return ch.length ? { field: k, text: `无权调整${ch.map(g => c.s.groups[g]?.name || g).join('、')}的关联。正副组长仅可调整自己负责的组，其他组请开发经理调整` } : null;
  };
  return {
    errors: [
      V.text(p.name, 'name', '请填写部件名称', 40),
      was && !wholeComp(c.s, me) && (n !== was.name || (p.project !== undefined && pj !== (was.project || '')) || (p.testToo != null && p.testToo !== !!was.testToo))
        ? { field: 'name', text: '组长仅可调整本组与部件的关联。部件名称、项目和截止日由 SE 或开发经理修改' } : null,
      n && dup ? { field: 'name', text: `部件清单中已有“${dup.name}”${dup.project ? `（${dup.project}）` : ''}` } : null,
      bad(p.devGroups, '开发') ? { field: 'devGroups', text: '请选择开发组' } : null,
      bad(p.testGroups, '测试') ? { field: 'testGroups', text: '请选择测试组' } : null,
      stuck('devGroups'),
      stuck('testGroups')
    ]
  };
};
// 这个部件的哪几条测试任务，哪一班的截止日变了。改前改后都用推算的结果，和页面上写的是同一个日子
const testDue = (x: Run, c: Calc, S: Say, id: Id) => {
  const l = B.list(c.s.tasks).filter(t => t.phase === '测试' && t.componentId === id && isOpen(t)).flatMap(t => {
    const old = x.c.needsOf(x.c.s.tasks[t.id]);
    return c.needsOf(t).flatMap(w => {
      const was = old.find(o => o.targetId === w.targetId)?.by, at = S.wantAt(w);
      return was && w.by && was !== w.by ? [`${S.task(t.id)}：${at && `${at}的`}${S.dueName(t)} ${S.date(was)} → ${S.date(w.by)}`] : [];
    });
  });
  for (const row of l.slice(0, 6)) x.line(row, 1);
  if (l.length > 6) x.line(`另有 ${l.length - 6} 处测试截止日有调整`, 1);
};
const compSet = (x: Run, id: Id, p: In<typeof COMP>) => {
  const k = x.s.components[id];
  Object.assign(k, {
    name: trim(p.name),
    project: trim(p.project),
    srcId: p.srcId || k.srcId,
    // 没带的不动
    devGroups: p.devGroups === undefined ? k.devGroups : (p.devGroups || []).slice(),
    testGroups: p.testGroups === undefined ? k.testGroups : (p.testGroups || []).slice()
  });
  if (p.testToo != null && p.testToo !== !!k.testToo) {
    if (p.testToo) k.testToo = true;
    else delete k.testToo;
    x.line(p.testToo ? '测试也须在就绪日前完成' : '测试改为在封版日前完成');
    x.after((c, S) => testDue(x, c, S, id));
  }
  const g = [...k.devGroups, ...k.testGroups].map(i => x.s.groups[i].name);
  x.line(g.length ? `关联的组：${g.join('、')}` : '尚未关联开发组、测试组，关联后才能分工到组');
  x.link = { page: 'settings', params: { tab: 'comps' } };
};
export const compAdd = def('comp.add', {
  ...SEER,
  in: COMP,
  name: '添加部件',
  form: (c, p, S, me) => compForm(c, { name: p.name || '', project: p.project || '', srcId: p.srcId || null }, me),
  check: (c, p, S, me) => compErr(c, p, null, me),
  run: x => {
    const id = x.id('c');
    x.s.components[id] = { id, name: '', project: '', srcId: null, by: x.by || '', devGroups: [], testGroups: [] };
    compSet(x, id, x.p);
    x.newId = id;
    x.title = `已添加部件：${x.s.components[id].name}`;
    x.log('comp', id, '添加部件');
  }
});
export const compEdit = def('comp.edit', {
  need: 3,
  own: (c, _p, me: Person | null) => (ledBy(c.s, me?.id).some(g => g.kind !== 'SE') || isSe(me) ? { level: 1 } : null),
  in: { componentId: must(id('components')), ...COMP },
  name: '编辑部件',
  form: (c, p, S, me) => {
    const k = c.s.components[p.componentId];
    return { ...compForm(c, k, me), title: `编辑部件：${k.name}` };
  },
  check: (c, p, S, me) => compErr(c, p, p.componentId, me),
  run: x => {
    const id = x.p.componentId;
    compSet(x, id, x.p);
    x.title = `已更新部件：${x.s.components[id].name}`;
    x.line('已派发任务的负责组不变', 9);
    x.log('comp', id, '编辑部件和关联的组');
  }
});
// 分工时要派的组还没关联到部件上：请能改的人补，不用自己去找人
export const compAsk = def('comp.ask', {
  ...SEER,
  in: { componentId: must(id('components')), groupId: fill(id('groups'), '请选择组') },
  name: '请求关联组',
  form: (c, p) => {
    const k = c.s.components[p.componentId];
    return {
      title: `请求关联组：${k.name}`,
      vals: { groupId: p.groupId || null, reason: '' },
      opts: {
        groups: B.list(c.s.groups).filter(g => ['开发', '测试'].includes(g.kind) && ![...k.devGroups, ...k.testGroups].includes(g.id))
          .map(g => ({ id: g.id, name: g.name, kind: g.kind }))
      }
    };
  },
  check: (c, p) => {
    const k = c.s.components[p.componentId], g = B.pick(c.s.groups, p.groupId);
    return {
      errors: [
        !g ? null : [...k.devGroups, ...k.testGroups].includes(g.id) ? { field: 'groupId', text: `${g.name}已关联${k.name}` }
          : !['开发', '测试'].includes(g.kind) ? { field: 'groupId', text: '请选择开发组或测试组' }
          : null
      ],
      needReason: '请说明需要关联该组的原因'
    };
  },
  run: x => {
    const k = x.s.components[x.p.componentId], g = x.s.groups[x.p.groupId],
      on = B.list(x.s.trains).filter(t => t.status === '运行' && t.components.includes(k.id)).map(t => t.id),
      to = [...mgrs(x.s, on)], who = to.length ? to : byRole(x.s, '开发经理');
    x.title = `已请求关联：${k.name}，${g.name}`;
    x.line(who.length ? `等待${x.S.people(who)}处理，任一人处理即可` : '暂无开发经理，请联系管理员');
    x.link = { page: 'settings', params: { tab: 'comps' } };
    x.log('comp', k.id, `请求关联${g.name}：${x.reason}`);
    x.tell(who, `请求关联组：${k.name}需关联${g.name}，原因：${x.reason}`, { page: 'settings', params: { tab: 'comps', q: k.name } }, `为${k.name}关联${g.name}`);
  }
});
// 把取到的版本候选存进看板：手填过的补上标识，没有的加上。不带进任何需求
const DIR = {
  ...PULL,
  /** 勾了要登记的那几个，没勾的一个都不写。键是 dirRows 给的 key，带着部件：两个部件可以有同一个版本号 */
  picks: list(text(500), MANY),
  /** 只差大小写、空格的，由人说是不是它：key → 是 */
  same: map(flag, text(500), MANY)
};
const dirRows = (c: Calc, p: Pulled) => {
  const q = P.get(p.pullId);
  return !q || q.kind !== '版本'
    ? null
    : (q.items as Ver[]).flatMap(({ id, no, comp: of }) => {     // 列版本的回答里只有版本，都带着是哪个部件的
      if (!of) return [];
      const k = comp.find(c.s, { srcId: of.id, name: of.name, project: of.project }),
        f = k ? ver.find(c.s, { componentId: k.id, no, srcId: id }) : { hit: null, like: null };
      return [
        {
          key: `${of.id || of.name}|${id || no}`,
          id, no,
          component: of.name,
          comp: of,
          // 同一个标识、名称不一样了：看板的不跟着改，只写出来
          state: !f.hit ? (f.like ? '像' : '新的') : !f.hit.srcId && ver.cutOff(f.hit, { id, no }) ? '解除过' : f.hit.no !== no ? '改名' : f.hit.srcId || !id ? '已有' : '补标识',
          like: f.like ? { id: f.like.id, no: f.like.no } : f.hit && f.hit.no !== no ? { id: f.hit.id, no: f.hit.no } : null,
          off: !!f.hit?.off
        }
      ];
    }).sort((a, b) => (a.component === b.component ? B.verDesc(a.no, b.no) : 0));
};
type DirRow = NonNullable<ReturnType<typeof dirRows>>[number];
const toAdd = (r: DirRow): boolean => r.state === '新的' || r.state === '像' || r.state === '补标识';
const chosen = (c: Calc, p: In<typeof DIR>): DirRow[] => {
  const on = new Set(p.picks || []);
  return (dirRows(c, p) || []).filter(r => toAdd(r) && on.has(r.key));
};
const sameAs = (p: In<typeof DIR>, r: DirRow): boolean => !!p.same?.[r.key];
/** 每个部件的清单取得怎么样，和看板登记过、这次没查到的 */
const dirComps = (c: Calc, p: Pulled) => {
  const q = P.get(p.pullId), rows = dirRows(c, p) || [];
  return (q?.kind === '版本' && q.args.comps || []).map(of => {
    const a = X.answerOf(q!, of), mine = comp.find(c.s, { srcId: of.id, name: of.name, project: of.project }), l = rows.filter(r => (r.comp.id || r.comp.name) === (of.id || of.name) && r.comp.project === of.project);
    const seen = new Set(l.map(r => r.no));
    return {
      name: of.name,
      say: a ? X.listSay('版本', a, l.length, !of.id) : null,
      // 不是取全的，没查到说明不了什么，就不写
      unseen: a?.result === '取全了' && !a.reason && mine
        ? B.list(c.s.versions).filter(v => v.componentId === mine.id && v.srcId && !seen.has(v.no) && !l.some(r => r.like?.id === v.id)).map(v => v.no)
        : []
    };
  });
};
export const dirRefresh = def('dir.refresh', {
  ...SEER,
  in: DIR,
  name: '更新可选版本',
  gate: () => X.barred('dir.refresh'),
  form: (c, p) => ({
    now: ['勾选的版本登记到看板，供各班次选择。不改变任何班次、任务和需求'],
    vals: { pullId: p.pullId || null, picks: p.picks || [], same: p.same || {} },
    opts: { rows: (dirRows(c, p) || []).map(({ comp, ...r }) => r), comps: dirComps(c, p), /** 清单出自版本库 */ sure: ((q) => !!q && [...q.said.values()].every(a => !a.items.length || !!a.sure))(P.get(p.pullId)), result: P.get(p.pullId)?.result || null, more: !!P.get(p.pullId)?.more }
  }),
  check: (c, p) => {
    const l = dirRows(c, p), q = P.get(p.pullId), on = chosen(c, p), to = on.filter(r => r.like && sameAs(p, r)).map(r => r.like!.id);
    return {
      errors: [
        !l || !q ? { field: 'pullId', text: '请先从 DevOps 获取版本' }
          : !l.length ? { field: 'pullId', text: dirComps(c, p).map(k => k.say && `${k.say.text}。${k.say.next}`).find(Boolean) || '本次未查到版本' }
          : !l.some(toAdd) ? { field: 'picks', text: '本次查到的版本均已登记，无需更新' }
          : !on.length ? { field: 'picks', text: '请勾选要登记的版本' }
          : new Set(to).size < to.length ? { field: 'picks', text: '两个不同的版本不能都认作看板中的同一个版本' }
          : null
      ],
      warnings: on.map(r => (r.like && !sameAs(p, r) ? `${r.component} ${r.no} 与看板中的 ${r.like.no} 相近。如为同一版本，请勾选；未勾选则按两个版本保存` : null))
    };
  },
  run: x => {
    let add = 0, fix = 0;
    const fresh: Record<Id, string[]> = {};
    const l = chosen(x.c, x.p),
      cidOf = (r: DirRow) => comp.put(x, { srcId: r.comp.id, name: r.comp.name, project: r.comp.project }, '平台');
    for (const r of l.slice().reverse()) {
      const cid = cidOf(r), v = r.like && sameAs(x.p, r) ? x.s.versions[r.like.id] : null;
      // 出自版本库、又取全了的才算核实过；别的只记标识，等核实
      const a = X.answerOf(P.get(x.p.pullId)!, r.comp), got = (one: Version) => {
        if (a?.sure && a.result === '取全了') {
          one.seen = { no: r.no, on: x.today, by: x.by };
          delete one.miss;
        } else if (!one.seen) one.miss = { why: a?.sure ? '不完整' : '没依据', on: x.today, by: x.by };
      };
      if (v) {
        v.srcId = r.id;
        v.no = r.no;
        got(v);
        fix++;
        continue;
      }
      if (r.state === '补标识') fix++;
      else {
        add++;
        (fresh[cid] ||= []).unshift(r.no);
      }
      got(x.s.versions[ver.put(x, { componentId: cid, no: r.no, srcId: r.id }, '平台')]);
    }
    x.title = add ? `已登记 ${add} 个可选版本` : `已将 ${fix} 个版本与 DevOps 对应`;
    for (const [cid, nos] of Object.entries(fresh))
      x.line(`${x.s.components[cid].name}：新增 ${nos.slice(0, 6).join('、')}${nos.length > 6 ? ` 等 ${nos.length} 个版本` : ''}`, 3);
    if (fix) x.line(`${fix} 个手动填写的版本与 DevOps 匹配，原有班次和任务不变`);
    const rest = (dirRows(x.c, x.p) || []).filter(toAdd).length - l.length;
    if (rest) x.line(`其余 ${rest} 个未勾选，未登记`, 9);
    x.link = { page: 'settings', params: { tab: 'comps' } };
  },
});
/** 一个版本在看板上用在哪 */
export const verUse = (c: Calc, versionId: Id) => {
  const s = c.s, docs = [...B.list(s.srs), ...B.list(s.ars)].filter(r => r.versionId === versionId).length,
    shifts = ver.shifts(s, versionId), tasks = B.list(s.tasks).filter(t => t.versionId === versionId && t.state !== '已取消').length;
  return { shifts, text: [shifts.length && `${shifts.length} 个班次`, tasks && `${tasks} 项任务`, docs && `${docs} 条单据`].filter(Boolean).join('、') };
};
export const verOff = def('ver.off', {
  ...SEER,
  in: { versionId: must(id('versions')), /** 恢复 */ back: flag },
  name: (_c, p) => (p.back ? '恢复备选' : '移出备选'),
  gate: (c, p) => {
    const v = c.s.versions[p.versionId];
    return !!v.off === !!p.back ? null : p.back ? '该版本已在备选中' : '该版本已移出备选';
  },
  form: (c, p, S) => {
    const use = verUse(c, p.versionId);
    return {
      title: `${p.back ? '恢复备选' : '移出备选'}：${S.version(p.versionId)}`,
      now: p.back
        ? ['恢复后，选择部件版本时会再次列出']
        : ['移出后，选择部件版本时不再列出，可随时恢复', use.text ? `仍用于${use.text}，均不变` : '目前没有班次、任务和单据使用'],
      vals: { versionId: p.versionId, back: !!p.back }
    };
  },
  run: x => {
    const v = x.s.versions[x.p.versionId], name = x.S.version(v.id), what = x.p.back ? '恢复备选' : '移出备选';
    if (x.p.back) delete v.off;
    else v.off = { by: x.by, on: x.today };
    x.title = `已${what}：${name}`;
    const use = verUse(x.c, v.id);
    if (!x.p.back && use.text) x.line(`仍用于${use.text}，均不变`, 9);
    x.link = { page: 'version', params: { tab: 'parts', comp: v.componentId } };
    x.log('comp', v.componentId, `${what}：${name}`);
  }
});
// 看板上手填的部件，补上它在平台上的标识和所属项目。只补空的，已经有的不改
const LINK = { componentId: must(id('components')), ...PULL, /** 选的是查到的哪一个：linkRows 给的 key */ key: text(700) };
const linkRows = (c: Calc, p: Partial<In<typeof LINK>>) => {
  const q = P.get(p.pullId), mine = B.pick(c.s.components, p.componentId);
  if (q?.kind !== '部件' || !mine) return [];
  return (q.items as { id: string | null; name: string; project?: string }[]).map(one => {
    const { linked } = X.twinOf(c.s, one), other = linked && linked.id !== mine.id ? linked : null, project = one.project || '';
    return {
      key: `${one.id ?? ''}|${one.name}|${project}`,
      id: one.id, name: one.name, project,
      why: other ? `已关联看板中的“${other.name}”${other.project ? `（${other.project}）` : ''}` : one.id ? '' : 'DevOps 未提供标识，不能关联',
      diff: [
        one.name !== mine.name ? `名称不同：看板为“${mine.name}”，关联后不变` : '',
        project && mine.project && project !== mine.project ? `所属项目不同：看板为“${mine.project}”，关联后不变` : ''
      ].filter(Boolean),
      same: one.name === mine.name
    };
  }).sort((a, b) => +b.same - +a.same);
};
export const compLink = def('comp.link', {
  ...SEER,
  in: LINK,
  name: '关联 DevOps',
  gate: (c, p) => (B.pick(c.s.components, p.componentId)?.srcId ? '该部件已关联 DevOps' : X.barred('comp.link')),
  form: (c, p) => {
    const q = P.get(p.pullId), a = q?.kind === '部件' ? [...q.said.values()][0] : null, rows = linkRows(c, p);
    return {
      title: `关联 DevOps 部件：${c.s.components[p.componentId].name}`,
      now: ['仅补充该部件的 DevOps 标识和空缺的所属项目。名称、负责组、版本、班次和任务均不变'],
      vals: { componentId: p.componentId, pullId: p.pullId || null, key: p.key || null },
      opts: { rows, say: a ? X.listSay('部件', a, rows.length) : null }
    };
  },
  check: (c, p) => {
    const rows = linkRows(c, p), one = rows.find(r => r.key === p.key);
    return {
      errors: [
        !P.get(p.pullId) ? { field: 'pullId', text: '请先查询 DevOps 部件' }
          : !one ? { field: 'key', text: rows.length ? '请选择对应的 DevOps 部件' : '本次未查到部件，请更换名称后重试' }
          : one.why ? { field: 'key', text: one.why }
          : null
      ],
      warnings: one?.diff ?? []
    };
  },
  run: x => {
    const k = x.s.components[x.p.componentId], one = linkRows(x.c, x.p).find(r => r.key === x.p.key)!, fill = !k.project && one.project;
    k.srcId = one.id;
    if (fill) k.project = one.project;
    x.newId = k.id;
    x.title = `已关联 DevOps 部件：${k.name}`;
    if (fill) x.line(`所属项目补充为“${one.project}”`);
    for (const t of one.diff) x.line(t);
    x.line('已有版本、班次、任务和负责组不变', 9);
    x.link = { page: 'settings', params: { tab: 'comps' } };
    x.log('comp', k.id, `关联 DevOps 部件“${one.name}”${fill ? `，所属项目补充为“${one.project}”` : ''}`);
  }
});

/* ---------- 处理平台的变化 ---------- */
// 选的是哪件事，就按直接办那件事的权限：动到计划的和排期一样，改归属的和“归入需求”一样，放进内容的和“纳入管理”一样
const NEED: Partial<Record<DiffKind, number>> = { 版本: 4, 没有对应班次: 4, 人员: 3, 工作量: 3, 归属: 3 };
export const diffNeed = (q: Diff): number => NEED[q.kind] || 2;
const byTrain = (q: Diff): boolean => diffNeed(q) === 4;
const isLeft = (q: Diff): boolean => q.status === '等处理' || q.status === '稍后';
/** 平台的变化等谁处理：工作台、“等谁”、回执的“接下来”都用这一个 */
export const diffWho = (s: State, q: Diff): Id[] => {
  if (byTrain(q)) {
    const l = mgrs(s, [q.trainId]);
    return l.length ? l : byRole(s, '管理员');                   // 那一列还没有管理人，要管理员先指定
  }
  if (q.kind === '人员' || q.kind === '工作量') return B.uniq(q.taskIds.flatMap(i => headsTold(s, s.tasks[i]?.groupId)));
  return B.uniq([...byRole(s, 'SE'), ...byRole(s, 'SE 组长')]);
};
/** 这条变化现在还牵涉哪几个目标。后来迁到别的火车去的不算，那一列不归这条的管理人 */
export const diffTargets = (s: State, q: Diff): Target[] => q.targetIds.flatMap(i => {
  const t = B.pick(s.targets, i);
  return t && (!q.trainId || t.trainId === q.trainId) ? [t] : [];
});
// 同一张单据的版本变了，按列各记一条：这是别的几列还没办的
const others = (s: State, q: Diff): Diff[] => (
  byTrain(q) ? B.list(s.diffs).filter(k => k.id !== q.id && k.no === q.no && byTrain(k) && isLeft(k)) : []
);
// 改计划改哪几个目标，是这条变化自己记的，不收网页传的。班次由人选，不选就到新版本对应的那一班
const movesOf = (c: Calc, q: Diff, shiftId = q.shiftId) => (
  shiftId ? diffTargets(c.s, q).filter(t => c.live(t)).map(t => ({ targetId: t.id, shiftId })) : []
);
/** 一条变化改到哪一班。whole：目标里还有没改版的单据，也一起改过去 */
interface Step { q: Diff; shiftId: Id | null; whole: boolean }
/** 一个目标怎么改。take 是要单独拆出去的 SR，空的就是整个改；rest 是没改版的 SR，more 是没选、但已经是新版本的 */
interface Go { t: Target; shiftId: Id; qs: Diff[]; take: string[]; rest: string[]; more: string[] }
const stepsOf = (c: Calc, p: In<typeof DEAL>): Step[] => {
  const all: NonNullable<typeof p.moves> = p.moves ?? [{ diffId: p.diffId, shiftId: p.shiftId }];
  return [...all, ...(p.also || []).map(diffId => ({ diffId, shiftId: null, whole: false }))]
    .map(m => ({ q: c.s.diffs[m.diffId], shiftId: m.shiftId || c.s.diffs[m.diffId].shiftId, whole: !!m.whole }));
};
const srUp = (s: State, no: string): Sr | null => B.pick(s.srs, no) || B.pick(s.srs, B.pick(s.ars, no)?.srNo) || null;
// 一个目标挂着几张单据、只改了一部分版本的：改了的 SR 拆出来单独改班，其余留在原班。
// 同一个 SR 下还有 AR 是旧版本的拆不开，不管 SR 自己改没改，这一项先不办，写明原因，别的照办
const goesOf = (c: Calc, steps: Step[]): { goes: Go[]; held: Map<Id, string> } => {
  const { s } = c, held = new Map<Id, string>(), srs = B.list(s.srs).filter(r => r.managed),
    arsBy = new Map<string, Ar[]>(), jobs = new Map<string, Task[]>();
  for (const a of B.list(s.ars)) if (a.managed && a.srNo && (a.versionId || a.missing)) B.ensure(arsBy, a.srNo, () => []).push(a);
  for (const k of B.list(s.tasks)) if (k.state !== '已取消') for (const no of k.arNos) B.ensure(jobs, no, () => []).push(k);
  const once = (): Go[] => {
    const on = steps.filter(k => k.shiftId && !held.has(k.q.id)).map(k => ({ ...k, ids: movesOf(c, k.q).map(m => m.targetId) }));
    return B.uniq(on.flatMap(k => k.ids)).flatMap((id): Go[] => {
      const t = s.targets[id], mine = on.filter(k => k.ids.includes(id)), shiftId = mine[0].shiftId!;
      if (t.plan === shiftId) return [];
      const now = new Set([...s.shifts[shiftId].maps.map(m => m.versionId), ...mine.map(k => k.q.versionId)]),
        fresh = (r: Sr | Ar) => !!r.versionId && now.has(r.versionId),
        arsOf = (no: string) => arsBy.get(no) || [],
        // 只给别的火车做的 AR，和这个目标改不改班无关
        away = (a: Ar) => (l => l.length > 0 && !l.some(k => k.serves.includes(id)))(jobs.get(a.no) || []),
        // 还没跟着改的 AR
        stale = (no: string) => arsOf(no).filter(a => !mine.some(k => k.q.no === a.no) && !fresh(a) && !away(a)),
        nos = B.uniq(mine.flatMap(k => srUp(s, k.q.no)?.no || [])).sort(),
        // 留在原班的：这次拦下的，和 SR、AR 没有全改过来的。SR 自己没写版本的，只看它下面的 AR
        kept = steps.flatMap(k => (held.has(k.q.id) && srUp(s, k.q.no)?.no) || []),
        rest = srs.filter(r => r.serve.includes(id) && !nos.includes(r.no) && (kept.includes(r.no) || stale(r.no).length > 0 || !(r.versionId ? fresh(r) : arsOf(r.no).length)))
          .map(r => r.no),
        more = srs.filter(r => r.serve.includes(id) && !nos.includes(r.no) && !rest.includes(r.no)).map(r => r.no),
        go = { t, shiftId, qs: mine.map(k => k.q), rest, more };
      if (mine.some(k => k.whole)) return [{ ...go, take: [] }];
      for (const { q } of mine) {
        const sr = srUp(s, q.no), at = (s.srs[q.no] || s.ars[q.no])?.got?.pull,
          left = sr ? stale(sr.no) : [],
          // 这次刷新没带回来的，不能当成一起改了，也不说它没改
          lost = left.filter(a => a.missing || a.got?.pull !== at), same = left.filter(a => !lost.includes(a)), S = sayer(c);
        if (left.length)
          held.set(q.id, S.sp(`${sr!.no} 下的 ${[same.length && `${S.join(same.map(a => a.no), 3)} 未改至 ${q.to}`, lost.length && `${S.join(lost.map(a => a.no), 3)} 未查询到新版本，待核实`].filter(Boolean).join('，')}，同一 SR 不能分到两个班次。请维持当前计划，或选择整体迁移`));
        else if (!sr && rest.length) held.set(q.id, '未找到上级 SR，不能单独拆出。请维持当前计划，或选择整体迁移');
      }
      return [{ ...go, take: rest.length ? nos : [] }];
    });
  };
  // 拦下一项，同一个目标里别的几项就少一张单据，重新算一遍
  let goes = once(), n = 0;
  while (held.size > n) {
    n = held.size;
    goes = once();
  }
  return { goes, held };
};
interface How { id: Deal; label: string }
const LATER: How = { id: '稍后', label: '稍后处理' }, SEEN: How[] = [{ id: '不影响', label: '看过了，看板不改' }];
const HOWS: Partial<Record<DiffKind, How[]>> = {
  没有对应班次: [{ id: '不影响', label: '不影响，知道了' }, LATER],
  归属: [{ id: '按新的', label: '按新的上级' }, { id: '保持', label: '还算在原来的需求里' }, LATER],
  人员: SEEN,
  工作量: SEEN,
  '新增 SR': [{ id: '放进内容', label: '放进交付内容' }, { id: '不纳入', label: '先不管它' }],
  等引入: [{ id: '不影响', label: '不属于这一班，不引入' }]
};
const howsOf = (c: Calc, q: Diff): How[] => {
  if (q.kind !== '版本') return HOWS[q.kind] || [{ id: '不影响', label: '知道了' }];
  const move: How[] = q.shiftId && movesOf(c, q).length ? [{ id: '改计划', label: '调整计划' }] : [];
  return [{ id: '不影响', label: '计划不变' }, ...move, LATER];
};
/** 按这种方式处理这一条，差什么。能不能改计划，和排期用同一套检查：那一班还能不能排、归不归本人管 */
const dealErr = (c: Calc, q: Diff, how: string | null | undefined, S: Say, me: Person | null): string => {
  if (!howsOf(c, q).some(h => h.id === how)) return '请选择处理方式';
  return how === '改计划' ? planErr(c, movesOf(c, q), S, me) : '';
};
const planErr = (c: Calc, items: { targetId: Id; shiftId: Id }[], S: Say, me: Person | null): string => (
  defs['plan.set'].check?.(c, { items } as object, S, me).errors?.flatMap(e => (e ? [e.text] : []))[0] || ''
);
// 新版本对应的那一班排不了的，还可以改到这列火车后面的班次
const shiftsFor = (c: Calc, q: Diff) => (q.trainId ? shiftOpts(c, q.trainId) : []);
const howErr = (c: Calc, q: Diff, how: string | null | undefined, S: Say, me: Person | null): string => {
  if (how !== '改计划' || !movesOf(c, q).length) return dealErr(c, q, how, S, me);
  const l = shiftsFor(c, q).map(k => planErr(c, movesOf(c, q, k.id), S, me));
  return l.some(t => !t) ? '' : l[0] || '该火车暂无可排的班次';
};
// 能和这一条一批办的：同一列火车、同一部件、还没办的版本变化
const peers = (s: State, q: Diff): Diff[] => {
  const comp = (d: Diff) => B.pick(s.versions, d.versionId)?.componentId;
  return q.kind === '版本' && q.trainId && comp(q)
    ? B.list(s.diffs).filter(d => d.id !== q.id && d.kind === '版本' && isLeft(d) && d.trainId === q.trainId && comp(d) === comp(q))
    : [];
};
const movesErr = (c: Calc, p: In<typeof DEAL>, S: Say, me: Person | null): FieldError[] => {
  const main = Q(c, p), kin = [main, ...peers(c.s, main)], seen = new Set<Id>(), bad: FieldError[] = p.moves && !p.moves.length ? [{ field: 'moves', text: '请至少选择一项' }] : [];
  for (const m of p.moves || []) {
    const q = c.s.diffs[m.diffId], at = `moves.${m.diffId}`;
    if (seen.has(q.id)) bad.push({ field: at, text: `${q.no} 重复选择` });
    else if (!kin.includes(q)) bad.push({ field: at, text: `${q.no}：该变化已处理，或不属于同一火车、同一部件，请刷新后重试` });
    else if (!howsOf(c, q).some(h => h.id === p.how)) bad.push({ field: at, text: `${q.no}：请选择处理方式` });
    seen.add(q.id);
  }
  if (bad.length || p.how !== '改计划') return bad;
  // 一个目标只能去一班
  const to = new Map<Id, Step>(), steps = stepsOf(c, p);
  for (const k of steps)
    for (const { targetId } of movesOf(c, k.q)) {
      const old = to.get(targetId);
      if (old && old.shiftId !== k.shiftId)
        return [{ field: `moves.${k.q.id}`, text: `${old.q.no} 与 ${k.q.no} 属于同一交付目标“${S.target(targetId)}”，请选择相同班次` }];
      to.set(targetId, k);
    }
  const { goes, held } = goesOf(c, steps), text = goes.length ? planErr(c, goes.map(g => ({ targetId: g.t.id, shiftId: g.shiftId })), S, me) : [...held.values()][0] || '计划未变化，请选择维持当前计划';
  return text ? [{ field: p.moves ? 'moves' : 'how', text }] : [];
};
// 保存以前要看到的：哪几项没办成、哪几个目标要拆、单据的新版本和选的班次对不上
const movesWarn = (c: Calc, p: In<typeof DEAL>, S: Say): string[] => {
  const steps = stepsOf(c, p), { goes, held } = goesOf(c, steps), odd = new Map<string, string[]>();
  for (const { q, shiftId } of steps.filter(k => k.shiftId && !held.has(k.q.id))) {
    const v = B.pick(c.s.versions, q.versionId), at = v && c.s.shifts[shiftId!].maps.find(m => m.componentId === v.componentId)?.versionId;
    if (!v || at === v.id) continue;
    const no = S.shift(shiftId!, 'short');
    B.ensure(odd, `的部件版本已改为 ${v.no}，${at ? `${no}为 ${c.s.versions[at].no}` : `${no}尚未选择该部件版本`}。班次版本不变，请核对 DevOps`, () => []).push(q.no);
  }
  return [
    ...[...held].map(([id, why]) => `${c.s.diffs[id].no} 本次不处理：${why}`),
    ...goes.filter(g => g.rest.length).map(g => g.take.length
      ? `“${S.target(g.t.id)}”中 ${S.join(g.rest, 3)} 的版本未全部变更：${S.join(g.take, 3)} 拆为单独的交付内容，改至 ${S.no(g.shiftId)}，其余保留在${g.t.plan ? ` ${S.no(g.t.plan)}` : '原目标'}`
      : `“${S.target(g.t.id)}”中 ${S.join(g.rest, 3)} 的版本未全部变更，将一并改至 ${S.no(g.shiftId)}`),
    ...goes.filter(g => g.more.length).map(g => `“${S.target(g.t.id)}”中 ${S.join(g.more, 3)} 已是新版本，${g.take.length ? `未选择，保留在${g.t.plan ? ` ${S.no(g.t.plan)}` : '原目标'}` : `将一并改至 ${S.no(g.shiftId)}`}`),
    ...[...odd].map(([t, nos]) => `${S.join(nos, 3)} ${t}`),
    ...goes.filter(g => !g.take.length).flatMap(g => S.stale(g.t.id, g.shiftId, [...g.rest, ...g.qs.map(q => q.no)]))
  ];
};
// 一起办的那几条，照样一条一条查：是同一张单据的、还没办的、那一列归本人管、能这么办
const alsoErr = (c: Calc, p: In<typeof DEAL>, S: Say, me: Person | null): FieldError[] => {
  const kin = others(c.s, Q(c, p));
  return (p.also || []).flatMap(i => {
    const q = c.s.diffs[i], { trainId } = q;
    const bad = !kin.includes(q) || !trainId ? '该变化已处理，或不属于同一张单据，请刷新后重试' : notMine(c.s, me, trainId) || dealErr(c, q, p.how, S, me);
    return bad ? [{ field: 'also', text: `${trainId ? S.train(trainId) : q.title}：${bad}` }] : [];
  });
};
const DEAL = {
  diffId: must(id('diffs')),
  how: fill(word('不影响', '改计划', '稍后', '按新的', '保持', '放进内容', '不纳入'), '请选择处理方式'),
  /** 同一张单据别的几列的变化，一起办 */
  also: list(id('diffs'), 100),
  /** 这一条改到哪一班；不给就是新版本对应的那一班 */
  shiftId: id('shifts'),
  /** 同一列火车、同一部件的几条一起办，各去哪一班。给了就以它为准，要不要办 diffId 这一条也看里面有没有 */
  moves: list(obj({ diffId: must(id('diffs')), shiftId: id('shifts'), whole: flag }), 500),
  contentId: id('contents'),
  contentName: text(200),
  bind: PICKS.bind,
  ...SERVE
};
type Deal = NonNullable<In<typeof DEAL>['how']>;
const Q = (c: Calc, p: { diffId: Id }): Diff => c.s.diffs[p.diffId];
// HOWS 的 label 也存进 q.how，是内部值；显示一律过 diffHow，没列的照原样
const HOW_TEXT: Record<string, string> = {
  计划不变: '维持当前计划',
  '不影响，知道了': '无影响，确认已读',
  按新的上级: '按新上级调整归属',
  还算在原来的需求里: '保留原需求归属',
  '看过了，看板不改': '已核对，看板不变更',
  放进交付内容: '归入交付内容',
  先不管它: '暂不纳入管理',
  '不属于这一班，不引入': '不属于该班次，不引入',
  知道了: '确认已读',
  平台上又改了: 'DevOps 中再次变更',
  上级已一致: 'DevOps 中的上级已与看板一致',
  又取到了: '已重新取得'
};
export const diffHow = (w: string | null | undefined): string => HOW_TEXT[w || ''] || w || '';
const contentsFor = (c: Calc, q: Diff): Content[] => (q.demandId ? c.contentsOf(q.demandId) : []);
// 一个 SR 放进某项内容以后，它下面的 AR 各对哪条任务
const srPicks = (c: Calc, no: string, contentId: Id | null | undefined): ArPick[] => {
  const s = c.s, S = sayer(c), r = s.srs[no];
  if (!r.demandId) return [];
  const m = X.matcher(s, r.demandId), on = B.uniq(ver.shifts(s, r.versionId).map(h => h.trainId)), hit = on.length === 1 ? on : [];
  return B.list(s.ars).filter(a => a.srNo === no && !B.list(s.tasks).some(t => t.arNos.includes(a.no) && t.state !== '已取消')).map(a => {
    const k = m(a, g => !!contentId && g.contentId === contentId && (!hit.length || hit.includes(g.trainId))), work = X.workText(a);
    return {
      no: a.no,
      name: a.name,
      versionText: S.sp(X.verText(a.compText, a.verText)),
      workText: work === '没写' ? '未填写工作量' : work,
      candidates: X.cand(c, k),
      pick: k.pick,
      text: X.pickText(S, k)
    };
  });
};
/** 新增的 SR 打开时先选好的那项内容。人选了“新增一项”（null）就照人选的 */
const fitFor = (c: Calc, q: Diff, p: In<typeof DEAL>): Id | null => (
  p.contentId !== undefined ? p.contentId : fitContent(contentsFor(c, q), strip(c.s.srs[q.no].name))?.id || null
);
const newSrForm = (c: Calc, q: Diff, p: In<typeof DEAL>) => {
  if (q.kind !== '新增 SR') return { vals: {}, opts: { serveOf: {}, ars: [] } };
  const r = c.s.srs[q.no],
    contentId = fitFor(c, q, p),
    serve = serveForm(c, [{ no: r.no, versionId: r.versionId, componentId: r.componentId, demandId: r.demandId, contentId }], p);
  return {
    vals: { contentId: fitFor(c, q, { diffId: q.id }), contentName: strip(r.name), serveTrains: serve.vals },
    opts: { serveOf: serve.opts, ars: srPicks(c, q.no, contentId) }
  };
};
const bindErr = (c: Calc, p: In<typeof DEAL>): FieldError[] => (
  p.how === '放进内容' ? pickErr(srPicks(c, Q(c, p).no, p.contentId), { bind: p.bind }) : []
);
const contentAsk = (c: Calc, p: In<typeof DEAL>): FieldError | null => {
  if (p.how !== '放进内容') return null;
  const cs = contentsFor(c, Q(c, p)), name = trim(p.contentName);
  if (p.contentId) return cs.some(k => k.id === p.contentId) ? null : { field: 'contentId', text: '所选交付内容不属于该需求，请重新选择' };
  if (!name) return { field: 'contentName', text: '请选择交付内容，或填写新名称' };
  return cs.some(k => k.name === name) ? { field: 'contentName', text: `交付内容“${name}”已存在，请直接选择或更换名称` } : null;
};
// 同一张单据的另外几列：归本人管的默认一起办，别人管的只写等谁
const alsoRows = (c: Calc, q: Diff, S: Say, me: Person | null) => others(c.s, q).flatMap(k => {
  const { trainId } = k;
  if (!trainId) return [];
  const mine = manages(c.s, me, trainId), l = mgrs(c.s, [trainId]);
  return [
    {
      id: k.id,
      name: S.train(trainId),
      text: k.kind === '版本' ? k.text : '新版本未关联班次',
      who: mine ? '' : l.length ? `由${S.people(l)}处理` : '暂无管理人，须由管理员先指定',
      hows: mine ? howsOf(c, k).filter(h => !dealErr(c, k, h.id, S, me)).map(h => h.id) : [],
      /** 管理员能代办，但不替别人默认勾上 */
      on: !!me && runs(c.s, me, trainId)
    }
  ];
});
export const diffHandle = def('diff.handle', {
  in: DEAL,
  name: '核对变化',
  // 动计划的一定记着是哪一列。没记的说不清归谁管，只有管理员能办
  need: (c, p) => (byTrain(Q(c, p)) && !Q(c, p).trainId ? 5 : diffNeed(Q(c, p))),
  own: (c, p, me) => (Q(c, p).kind === '归属' && isSe(me) ? { level: 1 } : null),
  train: (c, p) => (byTrain(Q(c, p)) ? [Q(c, p).trainId] : []),
  gate: (c, p) => (isLeft(Q(c, p)) ? null : '该变化已处理'),
  form: (c, p, S, me) => {
    const q = Q(c, p),
      hows = howsOf(c, q).filter(h => !howErr(c, q, h.id, S, me)),
      batch = hows.some(h => h.id === '改计划') ? [q, ...peers(c.s, q)] : [],
      shifts = batch.length ? shiftsFor(c, q) : [],
      many = batch.length > 1 && (p.moves?.length || 0) > 1,
      to = (d: Diff) => (shifts.some(k => k.id === d.shiftId) ? d.shiftId : null),
      sr = newSrForm(c, q, p),
      // 几条一起办时，别的火车上只带得动打开的这一张：不默认勾，写明是哪一张
      also = alsoRows(c, q, S, me).map(r => (batch.length > 1 ? { ...r, on: r.on && !many, text: S.sp(`仅处理 ${q.no}：${r.text}`) } : r)),
      on = diffTargets(c.s, q),
      // SR 原来的上级和现在的只差写法：可能只是平台改了写法，不替人选
      like = q.kind === '归属' && !!c.s.srs[q.no] && !!q.from && !!q.to && rrKey(q.from) === rrKey(q.to);
    return {
      title: many ? S.sp(`批量核对版本变化：${S.train(q.trainId!)}，${p.moves!.length} 项`) : q.title,
      now: many ? [] : [q.text, like ? `两个号只差写法，也可能是 DevOps 改了写法。如为同一需求，请用“按 RR 引入”查询 ${q.to} 并确认` : null, on.length ? `涉及的交付目标：${on.map(t => S.target(t.id)).join('、')}` : null],
      vals: {
        how: like ? null : batch.length && p.moves ? '改计划' : hows[0].id,
        reason: q.kind === '版本' ? `DevOps 中的部件版本已改为 ${q.to}` : '',
        shiftId: to(q),
        moves: batch.length ? (p.moves || [{ diffId: q.id }]).map(m => ({ diffId: m.diffId, shiftId: m.shiftId || to(c.s.diffs[m.diffId]), whole: !!m.whole })) : null,
        also: also.filter(r => r.on && r.hows.includes(hows[0].id)).map(r => r.id),
        ...sr.vals
      },
      opts: {
        hows: hows.map(h => ({ ...h, label: diffHow(h.label) })),
        also,
        shifts: shifts.map(k => ({ id: k.id, text: S.sp(`${k.short}（${S.date(k.release)}发布）`) })),
        /** 能一批办的几条。mix：目标里还有没改版的单据，不勾整体迁移会怎样 */
        batch: batch.map(d => {
          const on = diffTargets(c.s, d).filter(t => c.live(t)), at = to(d) || shifts.find(k => on.some(t => t.plan !== k.id))?.id || null,
            one = goesOf(c, [{ q: d, shiftId: at, whole: false }]);
          return {
            id: d.id, no: d.no, name: srUp(c.s, d.no)?.name || '', to: d.to, shiftId: to(d),
            targets: S.join(on.map(t => S.target(t.id)), 2),
            plan: S.join(B.uniq(on.map(t => (t.plan ? S.no(t.plan) : '未排期'))), 2),
            mix: S.sp(one.held.get(d.id) || (l => (l.length ? `同一目标中 ${S.join(l, 3)} 的版本未全部变更，保留在原班次` : ''))(B.uniq(one.goes.flatMap(g => g.rest))))
          };
        }),
        contents: contentsFor(c, q).map(k => ({ id: k.id, name: k.name })),
        ...sr.opts
      }
    };
  },
  extra: (c, p) => (p.how === '放进内容' ? toPick(bindErr(c, p).length) : {}),
  check: (c, p, S, me) => {
    const q = Q(c, p), bad = howErr(c, q, p.how, S, me), move = p.how === '改计划' && !bad, also = alsoErr(c, p, S, me), errs = move || p.moves ? movesErr(c, p, S, me) : [];
    return {
      errors: [
        ...bindErr(c, p),
        ...serveErr(c, p),
        bad ? { field: 'how', text: bad } : null,
        contentAsk(c, p),
        ...also,
        ...(also.length ? [] : errs)
      ],
      warnings: move && !also.length && !errs.length ? movesWarn(c, p, S) : [],
      needReason: p.how === '改计划' ? '请填写调整计划的原因' : ''
    };
  },
  run: x => {
    const s = x.s, { how } = x.p, q = s.diffs[x.p.diffId], steps = stepsOf(x.c, x.p),
      { goes, held } = how === '改计划' ? goesOf(x.c, steps) : { goes: [], held: new Map<Id, string>() },
      all = B.uniq(steps.map(k => k.q.id)).filter(i => !held.has(i)).map(i => s.diffs[i]);
    const labels = all.map(k => howsOf(x.c, k).find(h => h.id === how)?.label || how);
    all.forEach(
      (k, i) => Object.assign(k, { status: how === '稍后' ? '稍后' : '已处理', how: labels[i], by: x.by || undefined, doneOn: x.today })
    );
    if (how === '改计划') moveTo(x, goes, labels, all, steps);
    for (const [i, why] of held) x.line(`${s.diffs[i].no} 未处理：${why}`, 1);
    if (how === '按新的') underNew(x, q);
    if (how === '放进内容') intoContent(x, q);
    const batch = (x.p.moves?.length || 0) > 1;
    x.title = how === '稍后' ? '已标记为稍后处理，仍在“需关注”中显示'
      : batch ? `已处理 ${all.length} 项版本变化${how === '改计划' ? `：${toText(x, all, steps)}` : ''}`
      : all.length > 1 ? `已处理 ${q.no} 在 ${all.length} 列火车上的变化` : `已处理：${diffHow(labels[0])}`;
    if (held.size) x.tone = 'warn';
    if (all.length > 1 && !batch) all.forEach((k, i) => x.line(`${k.trainId ? x.S.train(k.trainId) : k.title}：${diffHow(labels[i])}`));
    x.link = batch && how === '改计划' && steps[0].shiftId ? { kind: 'shift', id: steps[0].shiftId } : q.demandId ? dl(q.demandId) : null;
    all.forEach((k, i) => x.log('diff', k.id, `${k.title}：${diffHow(labels[i])}`, { demandId: k.demandId }));
  },
});
const toText = (x: Run, all: Diff[], steps: Step[]) => {
  const at = B.uniq(all.map(k => steps.find(i => i.q.id === k.id)!.shiftId));
  return x.S.join(at.map(i => `${all.filter(k => steps.find(z => z.q.id === k.id)!.shiftId === i).length} 项改至 ${x.S.no(i!)}`));
};
const docsOf = (s: State, k: Task) => B.uniq([k.srNo, ...k.arNos.map(no => B.pick(s.ars, no)?.srNo)].flatMap(no => no || []));
// 改了版本的 SR 从目标里拆出来：新的交付内容和目标，期望、首次计划、改过的计划都照原来的带过去。
// 只给这几个 SR 做的任务跟着走；共用的和没写单据的（多半是测试）两边都算，任务还是同一条，投入只算一次
const splitOff = (x: Run, g: Go, made: Map<string, Id>): Id => {
  const { s } = x, t = s.targets[g.t.id], old = s.contents[t.contentId],
    names = new Set(B.list(s.contents).filter(k => k.demandId === old.demandId).map(k => k.name)),
    // 简称撞名的多写几个编号，直到分得清
    name = g.take.map((_, i) => `${old.name}（${x.S.join(g.take, i + 2)}）`).find((n, i, l) => !names.has(n) || i === l.length - 1)!,
    // 另一列火车先从同一项内容拆过同一批 SR 的，放进那一项。照编号认，不照名字
    had = B.list(s.contents).find(k => k.cut?.from === old.id && k.cut.srs.join() === g.take.join() && !B.list(s.targets).some(i => i.contentId === k.id && i.trainId === t.trainId)),
    contentId = B.ensure(made, `${old.id}|${g.take.join()}`, () => had?.id || newContent(x, old.demandId, name, { by: old.by, needTest: old.needTest, cut: { from: old.id, srs: g.take } })),
    id = newTarget(x, contentId, t.trainId),
    swap = (l: Id[]) => l.map(i => (i === t.id ? id : i));
  Object.assign(s.targets[id], B.clone({ ...t, id, contentId }));
  for (const r of g.take.map(no => s.srs[no])) {
    r.serve = swap(r.serve);
    // 还给原来那项内容的别的火车用着，单据就还算在原来那项下面
    if (!r.serve.some(i => s.targets[i]?.contentId === old.id)) r.contentId = contentId;
  }
  for (const k of B.list(s.tasks).filter(k => k.serves.includes(t.id))) {
    const docs = docsOf(s, k), own = docs.filter(no => g.take.includes(no)).length;
    if (own && own === docs.length) k.serves = swap(k.serves);
    else if (own || !docs.length) k.serves.push(id);
  }
  for (const k of B.list(s.tasks)) if (k.choices?.[t.id]) k.choices[id] = { ...k.choices[t.id] };
  for (const n of B.list(s.needs)) if (n.downTargetIds.includes(t.id)) n.downTargetIds.push(id);
  for (const d of B.list(s.diffs)) if (g.take.includes(srUp(s, d.no)?.no || '')) d.targetIds = swap(d.targetIds);
  x.line(`${x.S.join(g.take, 3)} 拆为单独的交付内容“${s.contents[contentId].name}”，${x.S.join(g.rest, 3)} 仍在${t.plan ? ` ${x.S.no(t.plan)}` : '原目标'}`, 1);
  x.log('target', t.id, `拆出 ${g.take.join('、')}：版本已变更，单独改班`, { demandId: old.demandId });
  return id;
};
// 改到新的班次：原班登记的合入不算数，做过测试的提示重新核实；只给这几个目标做的任务换成新版本。
// 原班的去向、首次计划和已经做的投入都留着
const moveTo = (x: Run, goes: Go[], labels: string[], all: Diff[], steps: Step[]) => {
  const { s } = x, made = new Map<string, Id>(),
    on = goes.map(g => ({ ...g, id: g.take.length ? splitOff(x, g, made) : g.t.id, was: g.t.plan })),
    c = made.size ? calcFresh(s) : x.c, S = made.size ? sayer(c) : x.S;
  setPlan(x, on.map(g => ({ targetId: g.id, shiftId: g.shiftId })), c);
  const ids = on.map(g => g.id), shared = new Set<Id>();
  // 随整个目标一起改过去的，目标都在它对应的那一班了，任务也一起换版本，不用再办一遍
  const along = B.list(s.diffs).filter(d =>
    d.kind === '版本' && isLeft(d) && !all.includes(d) && d.targetIds.some(i => ids.includes(i)) && movesOf(c, d).every(m => s.targets[m.targetId].plan === d.shiftId));
  for (const g of on) g.qs = [...g.qs, ...along.filter(d => d.targetIds.includes(g.id) && !g.qs.includes(d))];
  let n = 0;
  for (const g of on) {
    const t = s.targets[g.id];
    // 换班时 setPlan 已经清过。还没排期就登记过合入的，单据改了版本，也要重新登记
    if (t.merged) {
      t.merged = null;
      x.log('target', t.id, `合入登记不随计划改至 ${S.no(g.shiftId)}，须重新登记`, { demandId: c.demandOf(t.id).id });
    }
    for (const q of g.qs) {
      const v = B.pick(s.versions, q.versionId), no = srUp(s, q.no)?.no;
      if (!v) continue;
      for (const k of B.list(s.tasks).filter(k => k.serves.includes(t.id) && isOpen(k) && k.componentId === v.componentId && k.versionId !== v.id)) {
        const docs = docsOf(s, k);
        if (docs.length && !(no && docs.includes(no))) continue;
        if (!k.serves.every(i => ids.includes(i) || !c.live(s.targets[i])) || docs.some(d => !g.qs.some(z => srUp(s, z.no)?.no === d))) {
          shared.add(k.id);
          continue;
        }
        k.versionId = v.id;
        n++;
        x.log('task', k.id, `部件版本改为 ${v.no}`, { demandId: k.demandId });
      }
    }
  }
  if (n) x.line(`${n} 项任务的部件版本改为新版本，人员、日期和投入不变`, 3);
  if (shared.size) x.line(`共用任务的部件版本不变，请核对：${S.join([...shared].map(i => S.taskFull(i)), 3)}`, 2);
  all.forEach((k, i) => {
    const to = steps.find(z => z.q.id === k.id)?.shiftId;
    if (to) labels[i] = `计划改至 ${S.shift(to, 'short')}`;
    k.how = labels[i];
  });
  for (const d of along) Object.assign(d, { status: '已处理', how: `计划改至 ${S.shift(d.shiftId, 'short')}`, by: x.by || undefined, doneOn: x.today });
};
// 上级改成平台现在写的那个。新上级还没引入的，只改单据上的上级
const underNew = (x: Run, q: Diff) => {
  const s = x.s, sr = B.pick(s.srs, q.no), to = rrOwner(s)(q.to),
    // 和现在这条需求只差写法、又提出来换了上级的，平台上是另一条，当作看板上还没有
    d = to && to.id === sr?.demandId && to.rr !== q.to ? null : to;
  if (d) useNo(x, [q.to]);
  const up = B.pick(s.srs, q.to),
    only = `${q.to ? `${q.to} 尚未引入看板，引入后再归入` : '未填写上级'}。本次仅更新上级信息`;
  if (sr) {
    sr.rrNo = d?.rr || q.to || null;
    delete sr.bound;
    if (sr.upGot?.no !== q.to) delete sr.upGot;                  // 原来那个上级是谁给的，不能算在新的上面；下次刷新再记
    x.line(d ? `${sr.name}归入“${d.name}”` : only);
    if (d && d.id !== sr.demandId) {
      moveSr(x, sr, d);
      park(x, sr, d);
      x.line('所属交付内容待 SE 选择');
    }
  } else {
    const ar = s.ars[q.no];
    ar.srNo = q.to || null;
    ar.up = up ? '有' : q.to ? '没取到' : '没写';
    if (up) for (const t of tasksOf(s, ar.no)) if (t.arNos.includes(ar.no) && t.demandId === up.demandId) t.srNo = up.no;
    x.line(up ? `${ar.name}改属 ${q.to}` : only);
  }
  x.line('已有任务和计划不变，如需调整请手动修改', 9);
};
// 新增的 SR 放进一项交付内容，下面的 AR 各对上任务
const intoContent = (x: Run<Done<typeof DEAL>>, q: Diff) => {
  const s = x.s, p = x.p, d = q.demandId ? s.demands[q.demandId] : null;
  if (!d) return;
  const contentId: Id = p.contentId || newContent(x, d.id, p.contentName || '', { by: d.by }),
    r = Object.assign(s.srs[q.no], { contentId, managed: true }),
    on = p.serveTrains?.[r.no],
    n = zero();
  if (!r.serve.length) {
    if (on) serveOn(x, r, on);
    else autoServe(x, r);
  }
  const picks = Object.fromEntries(srPicks(x.c, r.no, p.contentId).map(a => [a.no, a.pick]));
  for (const a of B.list(s.ars).filter(a => a.srNo === r.no)) {
    a.managed = true;
    plan(x, d, r, a, p.bind?.[a.no] || picks[a.no], n);
  }
  bringTests(x, n);
  x.line(`${p.contentId ? '归入' : '新增'}交付内容“${s.contents[contentId].name}”`);
  if (n.tasks) {
    x.line(`新增 ${madeText(n)}，待 SE 分工`);
    tellMade(x, [d]);
  }
  if (!r.serve.length && !on) x.line(`${r.name}：适用火车待选择`);
};

// 一项交付内容对应哪几个 SR
export const linkSr = (x: Run, contentId: Id, nos: Nos | null | undefined) => {
  const n = zero(), got: string[] = [];
  for (const no of nos || []) {
    const r = srOf(x.s, no);
    if (!r?.demandId) continue;
    const d = x.s.demands[r.demandId], ts = B.list(x.s.targets).filter(t => t.contentId === contentId && !t.withdrawn);
    Object.assign(r, { contentId, managed: true });
    const k = serveFor(x.s, r, mates(x.s, d.id));
    r.serve = (k.ask ? (ts.length === 1 ? ts : []) : ts.filter(t => k.trains.includes(t.trainId))).map(t => t.id);
    const m = X.matcher(x.s, d.id), was = n.tasks;
    for (const a of B.list(x.s.ars).filter(a => a.srNo === no)) {
      a.managed = true;
      autoPlan(x, d, r, a, m, n);
    }
    if (n.tasks > was) got.push(no);
  }
  bringTests(x, n);
  if (n.tasks) x.line(`${got.join('、')} 新增 ${madeText(n)}，待 SE 分工`);
};
