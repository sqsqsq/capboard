// 需求、交付内容、期望、依赖、共用。引入、刷新、差异在 act-import.js。
import * as B from './base.ts';
import { day, fill, flag, id as ref, list as many, must, num, obj, text, word } from './fields.ts';
import { def, type Args } from './registry.ts';
import { calcWith, carry, isOpen, type Calc } from './calc.ts';
import { say, sayer, type Say, type Tone } from './say.ts';
import type { Pull } from './pull.ts';
import { nearText, rrNo, rrOwner, source as X } from './source.ts';
import { V, byRole, levelOf, mgrs, runs, notMine, rolesFrom, seAll } from './act.ts';
import { linkSr } from './act-import.ts';
import { soonest } from './act-team.ts';
import { HOLDS } from './act-work.ts';
import type { Content, Day, Demand, FieldError, Id, Link, Need, Person, Run, Target, Task } from './types.ts';

function OWN<P>(f: (c: Calc, p: P) => Demand) {
  return {
    own: (c: Calc, p: P, me: Person | null) => (me && f(c, p).by === me.id ? { level: 1 } : null),
    ownNote: (c: Calc, p: P, me: Person | null, S: Say) => (f(c, p).by ? `由提出人${S.person(f(c, p).by)}处理` : '产品负责人待定')
  };
}
function D(c: Calc, p: { demandId: Id }) { return c.s.demands[p.demandId]; }
const C = (c: Calc, p: { contentId: Id }) => c.s.contents[p.contentId],
  TG = (c: Calc, p: { targetId: Id }) => c.s.targets[p.targetId],
  ofC = (c: Calc, p: { contentId: Id }) => c.s.demands[C(c, p).demandId],
  ofT = (c: Calc, p: { targetId: Id }) => c.demandOf(p.targetId);
const dl = (id: Id): Link => ({ kind: 'demand', id }), tl = (id: Id): Link => ({ kind: 'target', id });

// 收尾了的需求：说一个词；拦操作时说一句
const endWord = (d: Demand) => (d.end?.kind === '取消' ? '已取消' : '已关闭'), ended = (d: Demand) => (d.end ? `该需求${endWord(d)}，请先恢复` : null);
const str = (v: string | null | undefined) => (v || '').trim();
// 紧急程度只供筛选和排期时参考。紧急、固定日期的要说清为什么；固定日期的还得有个日期。fixed：有没有期望的日子
const URGENT = ['普通', '紧急', '固定日期', '技术改进'] as const, KINDS = ['需求', '专项', '临时事务'] as const;
type Err = FieldError | null;
const urgentErr = (v: Demand['urgent'] | null, why: string | null | undefined, fixed: unknown, was?: string): (FieldError | null)[] => [
  (v === '紧急' || v === '固定日期') && !str(why) ? { field: 'urgentWhy', text: `请填写${v === '紧急' ? '紧急' : '须在固定日期交付'}的理由` } : null,
  str(why).length > 200 && str(why) !== was ? { field: 'urgentWhy', text: '理由最多 200 个字' } : null,
  v === '固定日期' && !fixed ? { field: 'urgent', text: '固定日期的需求须设置期望班次或日期' } : null
];
const setUrgent = (d: Demand, v: Demand['urgent'] | null, why: string | null | undefined) => {
  if (v) d.urgent = v;
  else delete d.urgent;
  if (v && str(why)) d.urgentWhy = str(why);
  else delete d.urgentWhy;
};
// 范围补充好了：退回的一起了结
const settle = (d: Demand) => {
  d.scopeTBD = false;
  delete d.back;
};
// 撤出过的加回来：还是原来那个目标，期望、首次计划、历次计划、任务都接得上；计划清空，重新排
interface Wanted { shiftId?: Id | null; date?: Day | null; hint?: Id | null }
const restore = (x: Run, t: Target, e?: Wanted) => {
  if (t.plan) t.plans.push({ shiftId: null, release: null, on: x.today, by: x.by, reason: '撤出后重新纳入，计划需重新排期' });
  if (t.withdrawn) (t.outs = t.outs || []).push({ back: x.today, backBy: x.me!.id, ...t.withdrawn });
  t.withdrawn = null;
  t.plan = null;
  t.agreedOn = null;
  if (e && (e.shiftId || e.date)) {
    if (t.expect) t.expects.push(Object.assign({}, t.expect));
    t.expect = { shiftId: e.shiftId || null, date: e.shiftId ? null : e.date || null, on: x.today, by: x.by };
    delete t.noWish;
  }
  x.log('target', t.id, `重新纳入：${x.S.target(t.id)}，待重新排期`, { demandId: x.c.demandOf(t.id).id });
  return t.id;
};
const newTarget = (x: Run, contentId: Id, trainId: Id, e?: Wanted): Id => {
  // 一项内容在一列火车上只有一个目标
  const old = B.list(x.s.targets).find(t => t.contentId === contentId && t.trainId === trainId && t.withdrawn);
  if (old) return restore(x, old, e);
  const id = x.id('T'), has = e && (e.shiftId || e.date);
  x.s.targets[id] = {
    id, contentId, trainId,
    expect: has ? { shiftId: e.shiftId || null, date: e.shiftId ? null : e.date || null, on: x.today, by: x.by } : null,
    expects: [],
    plan: null,
    firstPlan: null,
    plans: [],
    agreedOn: null,
    merged: null,
    board: null,
    misses: [],
    released: null,
    withdrawn: null,
    hint: (e && e.hint) || null
  };
  return id;
};
// 表单里选的几列。产品自己选了火车、期望留着“不指定”的，就是答过了，首页不再催
const addTargets = (x: Run, contentId: Id, list: readonly (Wanted & { trainId: Id })[] | null | undefined) => {
  const asked = x.by === x.s.demands[x.s.contents[contentId].demandId].by;
  for (const k of list || []) {
    const t = x.s.targets[newTarget(x, contentId, k.trainId, k)];
    if (asked && !t.expect) t.noWish = true;
  }
};
// 平台带来的一列：已经有就用它；撤出过的不自动加回来；停用的火车不接
const autoTarget = (x: Run, contentId: Id, trainId: Id, hint?: Id | null): Target | null => {
  const all = B.list(x.s.targets).filter(t => t.contentId === contentId && t.trainId === trainId), on = all.find(t => !t.withdrawn);
  if (on) return on;
  if (all.length) {
    x.line(`“${x.s.contents[contentId].name}”曾从${x.s.trains[trainId].name}撤出，未自动重新纳入`);
    return null;
  }
  const d = x.s.demands[x.s.contents[contentId].demandId];
  if (d.end || d.track) {
    x.line(`“${d.name}”${d.end ? endWord(d) : '只跟踪、不排期'}，未新增交付目标`);
    return null;
  }
  return x.s.trains[trainId].status === '运行' ? x.s.targets[newTarget(x, contentId, trainId, { hint })] : null;
};
const newContent = (x: Run, demandId: Id, name: string, extra?: Partial<Content>): Id => {
  const id = x.id('C');
  x.s.contents[id] = { id, demandId, name: name.trim(), by: x.by, on: x.today, needTest: true, ...extra };
  return id;
};
/** 要不要上一列火车，想要哪一班或者哪天以前 */
const WANT = obj({ trainId: fill(ref('trains'), '请选择火车'), shiftId: ref('shifts'), date: day, /** 从哪一班点进来的：排期时先选好它，不算产品期望 */ hint: ref('shifts') });
type Want = NonNullable<Args<typeof CONTENT_ADD>['targets']>[number];
const targetErr = (c: Calc, list: Want[] | null | undefined, field: string): Err => {
  const S = sayer(c), seen = new Set();
  for (const t of list || []) {
    if (!t.trainId) return { field, text: '请选择火车' };
    const tr = c.s.trains[t.trainId];
    if (seen.has(t.trainId)) return { field, text: `${tr.name}重复选择，同一项内容在一列火车上只能有一个交付目标` };
    seen.add(t.trainId);
    if (tr.status !== '运行') return { field, text: `${tr.name}已${tr.status}，不能新增交付目标` };
    if ([t.shiftId, t.hint].some(i => i && c.s.shifts[i].trainId !== t.trainId)) return { field, text: `期望班次不属于${tr.name}，请重新选择` };
    if (t.shiftId && c.s.shifts[t.shiftId].released) return { field, text: `${S.shift(t.shiftId)}已发布，请选择后续班次` };
    if (t.shiftId && c.s.shifts[t.shiftId].off) return { field, text: `${S.shift(t.shiftId)}不发车，请选择其他班次` };
  }
  return null;
};
// q 是这次取的：查到平台上确实是另一条的，不拦。typed 是没查过、人填的原样，和看板上那条写法不一样的，写明怎么去查
const rrErr = (c: Calc, no: string | null | undefined, selfId?: Id | null, q?: Pull | null, typed?: string | null): Err => {
  const k = str(no);
  if (!k) return null;
  const d = rrOwner(c.s, q)(k);
  if (d === null) return { field: 'rr', text: `${k} 与看板中${nearText(rrOwner(c.s, q).near(k))} 只差写法，请在“按 RR 引入”中确认是否为同一需求` };
  if (!d || d.id === selfId) return null;
  const more = !typed || str(typed) === d.rr ? '' : `。填的 ${str(typed)} 与它只差写法，如为另一需求，请用“按 RR 引入”查询`;
  return { field: 'rr', text: `${k} 已关联“${d.name}”，请在该需求中添加交付内容${more}` };
};
// 自动改过写法的，保存以前就写出来。no 是实际登记的
const rrLine = (x: Run, typed: string | null | undefined, no = rrNo(typed).no) => {
  if (no !== str(typed)) x.line(`RR 号按 ${no} 登记`);
};
const trains = (c: Calc) => B.list(c.s.trains).filter(t => t.status === '运行').map(t => ({
  id: t.id,
  name: t.name,
  color: t.color,
  shifts: c.shiftsOf(t.id).filter(k => !k.released && !k.off && c.shift[k.id].seal >= c.today).map(
    k => ({ id: k.id, text: sayer(c).shift(k.id, 'date'), short: k.no, release: c.shift[k.id].release, ...shiftBusy(c, k.id) })
  )
}));

const pdErr = (pd: number | null | undefined): Err => (
  pd === undefined || pd === null || (pd > 0 && pd <= 9999) ? null : { field: 'pd', text: '整体预估须为 0～9999 人天，可不填' }
);
const CREATE = {
  name: fill(text(), '请填写需求名称'),
  kind: word(...KINDS),
  desc: text(),
  rr: text(200),
  noTrain: flag,
  dueOn: day,
  scopeTBD: flag,
  track: flag,
  urgent: word(...URGENT),
  urgentWhy: text(),
  /** 大概的工作量，只用来估最早能赶上哪一班，不存 */
  rough: obj({ dev: num(0, 200), test: num(0, 200) }),
  pd: num(0, 9999),
  contents: many(obj({ name: text(), targets: many(WANT, 100) }), 100),
  /** 直接交给哪位 SE；空着是请 SE 组长安排 */
  seId: ref('people')
};
type Create = Args<typeof CREATE>;
export const demandCreate = def('demand.create', {
  in: CREATE,
  name: '提需求',
  need: 1,
  form: (c, p, S, me) => ({
    now: [],
    vals: Object.assign(
      {
        name: '',
        kind: '需求',
        desc: '',
        rr: '',
        noTrain: false,
        dueOn: null,
        scopeTBD: false,
        track: false,
        urgent: null,
        urgentWhy: '',
        rough: null,
        pd: null,
        contents: [{ name: '', targets: [] }],
        seId: null
      },
      p
    ),
    opts: { kinds: KINDS, urgents: URGENT, trains: trains(c), ses: ses(c) },
    note: '填写名称即可提交，其他信息可后续补充'
  }),
  check: (c, p) => ({
    errors: [
      V.text(p.name, 'name', '请填写需求名称', 40),
      B.list(c.s.demands).some(d => d.name === (p.name || '').trim()) ? { field: 'name', text: '已有同名需求，请更换名称，或在该需求中添加交付内容' } : null,
      rrErr(c, rrNo(p.rr).no, null, null, p.rr),
      ...(p.noTrain ? [] : (p.contents || []).map((k, i) => targetErr(c, k.targets, `contents.${i}`))),
      (p.contents || []).length > 1 && (p.contents || []).some(k => !str(k.name))
        ? { field: 'contents', text: '有多项交付内容时，请填写每一项的名称' }
        : null,
      ...(p.contents || []).map((k, i) => (str(k.name) ? V.text(k.name, `contents.${i}`, '', 40) : null)),
      p.track && (p.contents || []).some(k => (k.targets || []).length) ? { field: 'track', text: '只跟踪的需求不设交付目标，请先去掉交付火车' } : null,
      ...urgentErr(
        p.urgent, p.urgentWhy,
        p.noTrain ? p.dueOn : (p.contents || []).some(k => (k.targets || []).some(t => t.shiftId || t.date))
      ),
      pdErr(p.pd),
      seErr(c, p.seId),
      [p.rough?.dev, p.rough?.test].some(k => k && !B.isNum(k, 0, 200)) ? { field: 'rough', text: '工作量须为 0～200 人天' } : null
    ],
    warnings: [rrNo(p.rr).odd || null]
  }),
  extra: (c, p, S) => ({ rough: roughly(c, p, S) }),
  run: x => {
    const p = x.p, id = x.id('D'), name = p.name.trim(), kind = p.kind || '需求';
    x.s.demands[id] = {
      id, name,
      desc: str(p.desc),
      kind,
      rr: rrNo(p.rr).no || null,
      by: x.by,
      on: x.today,
      noTrain: !!p.noTrain,
      dueOn: p.noTrain ? p.dueOn || null : null,
      scopeTBD: !!p.scopeTBD,
      ...(p.track ? { track: true } : {}),
      ...(p.pd ? { pd: p.pd } : {}),
      ...(p.seId && !p.track ? { seId: p.seId } : {})
    };
    setUrgent(x.s.demands[id], p.urgent, p.urgentWhy);
    x.s.order.push(id);
    const cs = p.contents?.length ? p.contents : [{ name: '', targets: [] }];
    for (const k of cs) {
      const cid = newContent(x, id, str(k.name) || name, { needTest: kind === '需求' });
      if (!p.noTrain) addTargets(x, cid, k.targets);
    }
    x.newId = id;
    x.title = `已提出${kind}：${name}`;
    x.link = dl(id);
    x.line(cs.length > 1 ? `${cs.length} 项交付内容` : '创建 1 项交付内容，后续可继续添加');
    rrLine(x, p.rr);
    if (p.track) x.line('只跟踪，不设交付目标，不进入排期');
    if (p.urgent === '紧急' || p.urgent === '固定日期') x.line(`紧急程度：${p.urgent}，${str(p.urgentWhy)}`);
    if (kind === '需求' && !x.s.demands[id].rr && !p.track) x.line('暂未关联 RR，不影响分工和开发，封版前须关联');
    x.log('demand', id, `提出${kind}${x.s.demands[id].rr ? `，${x.s.demands[id].rr}` : ''}`, { demandId: id });
    if (!p.track) x.line(p.seId ? `由${x.S.person(p.seId)}分工` : '未指定 SE：由 SE 组长安排，或任一 SE 接手分工');
    if (p.track) x.tell(seAll(x.s), `${kind}已登记：${name}，只跟踪、不排期`, dl(id));
    else x.tell(seAll(x.s, x.s.demands[id]), `${kind}待分工：${name}，由${x.S.person(x.by)}提出`, dl(id), `为“${name}”分工`);
    x.tell(mgrs(x.s, cs.flatMap(k => (k.targets || []).map(t => t.trainId))), `${x.S.person(x.by)}提出了${kind}：${name}`, dl(id));
  },
});

// 提需求时填了大概的工作量：按现在排的，一人开发、接着一人测试，最早能赶上哪一班。只给看，不存
const roughly = (c: Calc, p: Create, S: Say) => {
  const ok = (v?: number | null) => (v && B.isNum(v, 0, 200) ? v : 0),
    dev = ok(p.rough?.dev),
    test = ok(p.rough?.test),
    ids = B.uniq((p.contents || []).flatMap(k => (k.targets || []).flatMap(t => t.trainId || [])));
  if (p.track || p.noTrain || !(dev || test) || !ids.length) return '';
  const a = dev ? soonest(c, '开发', dev, c.today) : c.cal.prev(c.today), b = a && test ? soonest(c, '测试', test, c.cal.next(a)) : a;
  if (!b) return S.sp('近期人力已排满，暂无法估算最早可赶上的班次');
  const hit = ids.map(i => {
    const k = trainShifts(c, i).find(k => k.kind === '常规' && k.seal >= b);
    return k ? `${ids.length > 1 ? S.shift(k.id) : k.short}（${S.date(k.seal)}封版）` : `${S.train(i)}暂无合适的班次`;
  });
  return S.sp(`按现有安排，最早可能赶上 ${hit.join('、')}，仅供参考`);
};
const products = (c: Calc) => byRole(c.s, '产品').map(id => ({ id, name: sayer(c).person(id) }));
// act-import.js 也用
// 指定产品负责人：设置期望、关联 RR 以后找这个人
const own = (x: Run, d: Demand, id: Id) => {
  for (const k of B.list(x.s.contents)) if (k.demandId === d.id && k.by === d.by) k.by = id;
  const was = d.by;
  d.by = id;
  x.log('demand', d.id, was ? `更换产品负责人：${x.S.person(was)} → ${x.S.person(id)}` : `将产品负责人设为${x.S.person(id)}`, { demandId: d.id });
  x.tell(was, `产品负责人已更换：“${d.name}”改由${x.S.person(id)}负责，无需继续处理`, dl(d.id));
  x.tell(id, `你已成为“${d.name}”的产品负责人，请设置交付期望`, dl(d.id), `设置“${d.name}”的交付期望`);
};
// 认“提出人”的权限（取消、撤出、改需求）都跟着负责人走，所以有了负责人以后，2 级不能再改成别人或自己
const heldBy = (c: Calc, S: Say, me: Person | null, d: Demand) => (
  d.by && !(me && (me.id === d.by || levelOf(me) >= 4)) ? `“${d.name}”已由${S.person(d.by)}负责，仅本人或${rolesFrom(4).join('、')}可更换` : null
);
// 只能选名单里的产品；没换人的不查，原来的负责人可能不是产品
const ownerErr = (c: Calc, id: Id | null | undefined, was: Id | null, field: string): Err => (
  !id || id === was || products(c).some(k => k.id === id) ? null : { field, text: '产品负责人须为名单中的产品，请重新选择' }
);
export const demandOwner = def('demand.owner', {
  in: { demandIds: many(ref('demands')), items: fill(many(obj({ demandId: must(ref('demands')), byId: ref('people') })), '请选择产品负责人') },
  name: '指定产品负责人',
  need: 2,
  own: (c, p, me) => (me && p.demandIds?.length && p.demandIds.every(i => c.s.demands[i].by === me.id) ? { level: 1 } : null),
  gate: (c, p, S, me) => {
    const held = (p.demandIds || []).map(i => heldBy(c, S, me, c.s.demands[i]));
    return held.length && held.every(Boolean) ? held[0] : null;
  },
  form: (c, p, S) => {
    const ds = (p.demandIds || []).map(i => c.s.demands[i]);
    return {
      title: ds.length === 1 ? `指定产品负责人：${ds[0].name}` : `指定产品负责人：${ds.length} 条需求`,
      now: ['指定后，由产品负责人设置交付期望、关联 RR'],
      vals: { items: ds.map(d => ({ demandId: d.id, byId: d.by })) },
      opts: { people: products(c), rows: ds.map(d => ({ id: d.id, name: d.name, rrText: d.rr || '未关联 RR' })) }
    };
  },
  check: (c, p, S, me) => {
    const l = p.items || [];
    return {
      errors: [
        l.some(i => i.byId) ? null : { field: 'items', text: '请选择产品负责人' },
        ...l.map(i => {
          const d = c.s.demands[i.demandId], field = `items.${i.demandId}`;
          // 1 级能进来是因为选中的都归自己；夹带的没人负责的那几条，照样要 2 级
          const held = i.byId
            && i.byId !== d.by
            && (heldBy(c, S, me, d) || (!d.by && !(levelOf(me) >= 2) && `“${d.name}”尚无产品负责人，需 2 级权限才能指定`));
          return held ? { field, text: held } : ownerErr(c, i.byId, d.by, field);
        })
      ]
    };
  },
  run: x => {
    const l = x.p.items.flatMap(i => (i.byId && x.s.demands[i.demandId].by !== i.byId ? { demandId: i.demandId, byId: i.byId } : []));
    for (const i of l) {
      const d = x.s.demands[i.demandId];
      own(x, d, i.byId);
      x.line(`“${d.name}”：${x.s.people[i.byId].name}`);
    }
    x.title = l.length === 1 ? `已指定产品负责人：“${x.s.demands[l[0].demandId].name}”由${x.s.people[l[0].byId].name}负责`
      : l.length ? `已指定 ${l.length} 条需求的产品负责人`
      : '内容未变化';
    x.link = l.length ? dl(l[0].demandId) : null;
  },
});

const ONE = { demandId: must(ref('demands')) };
const ses = (c: Calc) => seAll(c.s).map(id => ({ id, name: sayer(c).person(id) }));
const seErr = (c: Calc, id: Id | null | undefined): Err => (
  !id || seAll(c.s).includes(id) ? null : { field: 'seId', text: '请选择名单中的 SE' }
);
// 谁来分工。退回补充、重新提交以后还是这一位；已经分好的任务不动
export const demandSe = def('demand.se', {
  in: { ...ONE, seId: fill(ref('people'), '请选择 SE') },
  name: (c, p) => (B.pick(c.s.demands, p.demandId)?.seId ? '改派 SE' : '指定 SE'),
  need: 3,
  roles: ['SE 组长', '开发经理'],
  gate: (c, p) => ended(D(c, p)) || (D(c, p).track ? '该需求只跟踪、不排期，无需分工' : null),
  form: (c, p, S) => {
    const d = D(c, p);
    return {
      title: `${d.seId ? '改派' : '指定'} SE：${d.name}`,
      now: [d.seId ? `当前由${S.person(d.seId)}分工` : '尚未指定，可由任一 SE 分工'],
      vals: { seId: null },
      opts: { people: ses(c).filter(k => k.id !== d.seId) }
    };
  },
  check: (c, p, S) => ({
    errors: [seErr(c, p.seId), p.seId && p.seId === D(c, p).seId ? { field: 'seId', text: `已由${S.person(p.seId)}分工，请选择其他 SE` } : null]
  }),
  run: x => {
    const d = x.s.demands[x.p.demandId], was = d.seId, to = x.p.seId;
    d.seId = to;
    x.title = `${was ? '已改派' : '已指定'}：“${d.name}”由${x.S.person(to)}分工`;
    x.link = dl(d.id);
    x.line('已分好的任务不变');
    x.log('demand', d.id, was ? `改派 SE：${x.S.person(was)} → ${x.S.person(to)}` : `指定由${x.S.person(to)}分工`, { demandId: d.id });
    if (was) x.tell(was, `“${d.name}”改由${x.S.person(to)}分工，无需继续处理`, dl(d.id));
    x.tell(to, `需求待分工：${d.name}，由${x.S.person(x.by)}指定给你`, dl(d.id), `为“${d.name}”分工`);
  }
});
export const demandEdit = def('demand.edit', {
  in: {
    ...ONE,
    name: text(),
    desc: text(),
    kind: word(...KINDS),
    noTrain: flag,
    dueOn: day,
    scopeTBD: flag,
    track: flag,
    urgent: word(...URGENT),
    urgentWhy: text(),
    pd: num(0, 9999),
    byId: ref('people')
  },
  ...OWN(D),
  name: (c, p) => (B.pick(c.s.demands, p.demandId)?.back ? '补充并重新提交' : '编辑需求'),
  need: 4,
  gate: (c, p) => ended(D(c, p)),
  form: (c, p, S, me) => {
    const d = D(c, p), mine = !!d.back && !!me && me.id === d.by;
    return {
      title: `${d.back ? '补充并重新提交' : '编辑需求'}：${d.name}`,
      now: [d.back ? `${S.person(d.back.by)}于 ${S.date(d.back.on)}退回，原因：${d.back.reason}` : null],
      vals: {
        name: d.name,
        desc: d.desc,
        kind: d.kind,
        noTrain: d.noTrain,
        dueOn: d.dueOn,
        scopeTBD: mine ? false : d.scopeTBD,
        track: !!d.track,
        urgent: d.urgent || null,
        urgentWhy: d.urgentWhy || '',
        pd: d.pd || null,
        byId: d.by
      },
      opts: {
        kinds: KINDS,
        urgents: URGENT,
        people: B.list(c.s.people).filter(q => q.active && (q.roles.includes('产品') || q.id === d.by)).map(q => ({ id: q.id, name: q.name }))
      }
    };
  },
  check: (c, p) => ({
    errors: [
      V.text(p.name, 'name', '请填写需求名称', 40, D(c, p).name),
      B.list(c.s.demands).some(d => d.id !== p.demandId && d.name === str(p.name)) ? { field: 'name', text: '已有同名需求，请更换名称' } : null,
      p.track && c.targetsOfDemand(p.demandId).some(t => !t.withdrawn) ? { field: 'track', text: '已有交付目标，请先撤出，再改为只跟踪' } : null,
      ownerErr(c, p.byId, D(c, p).by, 'byId'),
      ...(
        p.urgent !== undefined || p.urgentWhy !== undefined
          ? urgentErr(
            p.urgent === undefined ? D(c, p).urgent : p.urgent,
            p.urgentWhy === undefined ? D(c, p).urgentWhy : p.urgentWhy,
            (p.dueOn === undefined ? D(c, p).dueOn : p.dueOn) || c.targetsOfDemand(p.demandId).some(t => !t.withdrawn && t.expect),
            D(c, p).urgentWhy
          )
          : []
      ),
      p.noTrain && c.targetsOfDemand(p.demandId).some(t => !t.withdrawn) ? { field: 'noTrain', text: '已有交付目标，请先撤出，再改为不随火车发布' } : null,
      pdErr(p.pd)
    ]
  }),
  run: x => {
    const p = x.p,
      d = x.s.demands[p.demandId],
      was = B.clone(d),
      ch: string[] = [],
      put = <K extends keyof Demand>(k: K, name: string, v: Demand[K] | null | undefined, blank = false) => {
        // 只有完成日期能改成空的，别的给 null 就是没改
        if (v === undefined || (v === null && !blank) || v === d[k]) return;
        d[k] = v as Demand[K];
        ch.push(name);
      };
    put('name', '名称', p.name?.trim());
    put('desc', '说明', p.desc?.trim());
    put('kind', '类型', p.kind);
    put('noTrain', '是否随火车', p.noTrain);
    put('dueOn', '完成日期', p.dueOn, true);
    put('scopeTBD', '范围确认状态', p.scopeTBD);
    if (x.p.urgent !== undefined || x.p.urgentWhy !== undefined) {
      setUrgent(d, x.p.urgent === undefined ? d.urgent : x.p.urgent, x.p.urgentWhy === undefined ? d.urgentWhy : x.p.urgentWhy);
      if (d.urgent !== was.urgent || d.urgentWhy !== was.urgentWhy) ch.push('紧急程度');
    }
    if (x.p.track !== undefined && !!x.p.track !== !!was.track) {
      if (x.p.track) d.track = true;
      else delete d.track;
      ch.push(d.track ? '改为只跟踪' : '改为需要排期');
      if (!d.track) x.tell(seAll(x.s, d), `需求待分工：${d.name}，已由只跟踪改为需要排期`, dl(d.id), `为“${d.name}”分工`);
    }
    // 只用来核对，不占人
    if (x.p.pd !== undefined && (x.p.pd || undefined) !== d.pd) {
      if (x.p.pd) d.pd = x.p.pd;
      else delete d.pd;
      ch.push('整体预估');
    }
    const again = !!was.back && (x.by === d.by || x.p.scopeTBD === false);
    if (again && was.back) {
      delete d.back;
      ch.push('重新提交');
      x.tell([was.back.by, ...seAll(x.s, d)], `需求已补充并重新提交：${d.name}，待分工`, dl(d.id), `为“${d.name}”分工`);
    }
    const one = x.c.contentsOf(d.id);
    if (one.length === 1 && one[0].name === was.name) x.s.contents[one[0].id].name = d.name;
    if (x.p.byId && x.p.byId !== d.by) {
      own(x, d, x.p.byId);
      ch.push('产品负责人');
    }
    x.title = again ? `已重新提交：${d.name}` : ch.length ? `已更新需求：${d.name}` : '内容未变化';
    x.link = dl(d.id);
    if (ch.length) {
      x.line(`修改项：${ch.join('、')}`);
      x.log('demand', d.id, `修改${ch.join('、')}`, { demandId: d.id });
    }
  },
});

/* ---------- 交付内容、期望、撤出 ---------- */
const srOpts = (c: Calc, did: Id, cid: Id | null) => B.list(c.s.srs)
  .filter(r => r.demandId === did && (!r.contentId || r.contentId === cid))
  .map(r => ({ id: r.no, name: `${r.no} ${r.name}`, on: r.contentId === cid && !!cid }));
// 只能关联表单里列出来的那些，不然能把别的需求的 SR 连着任务一起拿过来
const srErr = (c: Calc, nos: string[] | null | undefined, did: Id, cid: Id | null): Err => {
  const ok = new Set(srOpts(c, did, cid).map(k => k.id)), bad = (nos || []).filter(no => !ok.has(no));
  return bad.length ? { field: 'srNos', text: `${bad.slice(0, 3).join('、')}不属于该需求，或已关联其他交付内容` } : null;
};
const CONTENT_ADD = { ...ONE, name: fill(text(), '请填写内容名称'), targets: many(WANT, 100), srNos: many(ref('srs')) };
const tellSplit = (x: Run, d: Demand, name: string) => x.tell(seAll(x.s, d), `交付内容待分工：${name}，属于“${d.name}”`, dl(d.id), `为“${name}”分工`);
export const contentAdd = def('content.add', {
  in: CONTENT_ADD,
  ...OWN(D),
  name: '添加交付内容',
  need: 2,
  gate: (c, p) => ended(D(c, p)) || (D(c, p).noTrain ? '该需求不随火车发布，无需划分交付内容' : null),
  form: (c, p, S, me) => ({
    title: `添加交付内容：${D(c, p).name}`,
    now: [`现有内容：${c.contentsOf(p.demandId).map(k => `“${k.name}”`).join('、')}`],
    vals: { name: '', targets: p.targets || [], srNos: [] },
    opts: { trains: trains(c), srs: srOpts(c, p.demandId, null), isProduct: !!me && (me.roles.includes('产品') || D(c, p).by === me.id) },
    note: '已交付的内容不受影响'
  }),
  check: (c, p) => ({
    errors: [
      V.text(p.name, 'name', '请填写内容名称', 40),
      c.contentsOf(p.demandId).some(k => k.name === str(p.name)) ? { field: 'name', text: '该需求中已有同名内容，请更换名称' } : null,
      targetErr(c, p.targets, 'targets'),
      srErr(c, p.srNos, p.demandId, null),
      D(c, p).track && (p.targets || []).length ? { field: 'targets', text: '该需求只跟踪、不排期，不能设置交付火车' } : null
    ],
    warnings: [(p.targets || []).length ? null : '尚未选择交付火车，可后续补充']
  }),
  run: x => {
    const d = x.s.demands[x.p.demandId], id = newContent(x, d.id, x.p.name);
    settle(d);
    x.newId = id;
    addTargets(x, id, x.p.targets);
    linkSr(x, id, x.p.srNos);
    x.title = `已添加交付内容：${x.p.name.trim()}`;
    x.link = dl(d.id);
    x.line(x.p.targets?.length ? `交付火车：${x.p.targets.map(t => x.s.trains[t.trainId].name).join('、')}` : '交付火车待定');
    x.log('content', id, `添加交付内容“${x.p.name.trim()}”`, { demandId: d.id });
    // 从某一班点进来的，接着排进那一班
    const at = B.list(x.s.targets).filter(t => t.contentId === id && t.hint);
    if (at.length === 1 && x.me && runs(x.s, x.me, at[0].trainId))
      x.after((_, S) => { x.act = { label: `排入 ${S.shift(at[0].hint, 'short')}`, to: { type: 'plan.set', payload: { items: [{ targetId: at[0].id, shiftId: at[0].hint }] } } }; });
    if (x.by === d.by) tellSplit(x, d, x.p.name.trim());
    else x.tell([d.by], `研发为“${d.name}”添加了交付内容“${x.p.name.trim()}”，请确认是否需要并设置交付期望`, dl(d.id), `确认是否需要“${x.p.name.trim()}”并设置交付期望`);
    x.tell(mgrs(x.s, (x.p.targets || []).map(t => t.trainId)), `“${d.name}”新增交付内容：${x.p.name.trim()}`, dl(d.id));
  },
});
const AT = { targetId: must(ref('targets')) };
export const contentEdit = def('content.edit', {
  in: {
    contentId: must(ref('contents')),
    name: fill(text(), '请填写内容名称'),
    addTrains: many(WANT, 100),
    srNos: many(ref('srs')),
    needTest: flag
  },
  ...OWN(ofC),
  name: '编辑交付内容',
  need: 2,
  gate: (c, p) => ended(ofC(c, p)),
  form: (c, p, S, me) => {
    const k = C(c, p), has = c.targetsOf(k.id).filter(t => !t.withdrawn).map(t => t.trainId);
    return {
      title: `${has.length ? '编辑' : '补全'}交付内容：${k.name}`,
      now: [has.length ? `当前交付火车：${has.map(i => S.train(i)).join('、')}` : '交付火车待定'],
      vals: {
        name: k.name,
        addTrains: [],
        srNos: B.list(c.s.srs).filter(r => r.contentId === k.id).map(r => r.no),
        needTest: k.needTest
      },
      opts: {
        trains: trains(c)
          .filter(t => !has.includes(t.id))
          .map(
            t => Object.assign(t, c.targetsOf(k.id).some(q => q.trainId === t.id && q.withdrawn) ? { back: true, note: '曾撤出，勾选后重新纳入' } : {})
          ),
        srs: srOpts(c, k.demandId, k.id),
        /** 还没有交付火车，这次是补全 */
        bare: !has.length,
        isProduct: !!me && (me.roles.includes('产品') || ofC(c, p).by === me.id)
      }
    };
  },
  check: (c, p) => ({
    errors: [
      V.text(p.name, 'name', '请填写内容名称', 40, C(c, p).name),
      targetErr(c, p.addTrains, 'addTrains'),
      srErr(c, p.srNos, ofC(c, p).id, p.contentId),
      ofC(c, p).track && (p.addTrains || []).length ? { field: 'addTrains', text: '该需求只跟踪、不排期，不能设置交付火车' } : null,
      (p.addTrains || []).some(a => c.targetsOf(p.contentId).some(t => t.trainId === a.trainId && !t.withdrawn))
        ? { field: 'addTrains', text: '该火车已在交付范围内' }
        : null
    ]
  }),
  run: x => {
    const k = x.s.contents[x.p.contentId], d = x.s.demands[k.demandId];
    if (x.p.name.trim() !== k.name) {
      x.line(`名称：${k.name} → ${x.p.name.trim()}`);
      k.name = x.p.name.trim();
    }
    if (x.p.needTest !== undefined && x.p.needTest !== null && x.p.needTest !== k.needTest) {
      k.needTest = x.p.needTest;
      x.line(k.needTest ? '改为需要测试' : '改为无需测试');
    }
    addTargets(x, k.id, x.p.addTrains);
    for (const t of x.p.addTrains || []) {
      const back = B.list(x.c.s.targets).some(q => q.contentId === k.id && q.trainId === t.trainId && q.withdrawn);
      x.line(back ? `重新纳入${x.s.trains[t.trainId].name}，沿用原有期望、首次计划和任务` : `新增交付火车：${x.s.trains[t.trainId].name}`);
    }
    const had = B.list(x.c.s.srs).filter(r => r.contentId === k.id).map(r => r.no), add = (x.p.srNos || had).filter(n => !had.includes(n));
    if (add.length) {
      linkSr(x, k.id, add);
      x.line(`关联 SR：${add.join('、')}`);
    }
    if ((x.p.addTrains || []).length) settle(d);
    x.title = `已更新交付内容：${k.name}`;
    x.link = dl(d.id);
    x.log('content', k.id, `修改交付内容“${k.name}”`, { demandId: d.id });
    // 一直没选火车、这次由产品补上的，和新加一项一样通知：可以分工了
    if (x.p.addTrains?.length && x.c.targetsOf(k.id).every(t => t.withdrawn) && x.by === d.by) {
      tellSplit(x, d, k.name);
      x.tell(mgrs(x.s, x.p.addTrains.map(t => t.trainId)), `“${d.name}”已确定交付火车：${k.name}`, dl(d.id));
    } else x.tell([d.by], `“${d.name}”的交付内容已更新：${k.name}`, dl(d.id));
  },
});
export const targetExpect = def('target.expect', {
  in: { ...AT, shiftId: ref('shifts'), date: day },
  ...OWN(ofT),
  name: (c, p) => (B.pick(c.s.targets, p.targetId)?.expect ? '调整交付期望' : '设置交付期望'),
  need: 4,
  train: (c, p) => [TG(c, p).trainId],
  gate: (c, p) => {
    const t = TG(c, p);
    return t.released ? '已发布，不能修改交付期望' : t.withdrawn ? '已撤出，不能修改交付期望' : null;
  },
  form: (c, p, S) => {
    // 换了火车、原期望不再有效的：写出原来的，给两个现成的选项，都不预选
    const t = TG(c, p), e = S.expect(t.id), old = S.oldExpect(t.id), plan = t.plan && c.s.shifts[t.plan];
    const again = old && [
      { shiftId: null, date: old.date, text: `仍按 ${S.date(old.date)}前` },
      plan && !plan.off && { shiftId: t.plan, date: null, text: `按当前计划：${S.shift(t.plan, 'date')}` }
    ].filter(
      Boolean
    );
    return {
      title: `${t.expect ? '调整' : '设置'}交付期望：${S.target(t.id)}`,
      now: [e ? `当前期望：${e.text}` : old ? old.text : '尚未设置交付期望', t.plan ? `当前计划：${S.shift(t.plan, 'date')}` : null],
      vals: { shiftId: t.expect ? t.expect.shiftId : null, date: t.expect ? t.expect.date : null, reason: '' },
      opts: { shifts: tryShifts(c, t.id, trainShifts(c, t.trainId), '期望'), ...(again ? { again } : {}) }
    };
  },
  check: (c, p) => {
    const t = TG(c, p);
    return {
      errors: [
        p.shiftId && c.s.shifts[p.shiftId].trainId !== t.trainId ? {
          field: 'shiftId',
          text: '该班次不属于这列火车，请重新选择'
        }
          : p.shiftId && c.s.shifts[p.shiftId].off ? { field: 'shiftId', text: '该班次不发车，请选择其他班次' }
          : null,
        !p.shiftId && !p.date && t.noWish ? { field: 'shiftId', text: '当前已是暂不设置，请选择班次或指定日期' } : null
      ]
    };
  },
  run: x => {
    const t = x.s.targets[x.p.targetId],
      was = x.S.expect(t.id),
      old = t.expect,
      same = (old?.shiftId || null) === (x.p.shiftId || null) && !!(x.p.shiftId || (old?.date || null) === (x.p.date || null)),
      at = (e: { shiftId: Id | null; date: Day | null }) => (e.shiftId ? x.S.no(e.shiftId) : `${x.S.date(e.date)}前`);
    if (t.expect) t.expects.push(Object.assign({}, t.expect, { reason: x.reason }));
    // 期望变了，之前说好的不算数，再排一次计划才算
    t.expect = x.p.shiftId || x.p.date
      ? { shiftId: x.p.shiftId || null, date: x.p.shiftId ? null : x.p.date || null, on: same && old ? old.on : x.today, by: x.by }
      : null;
    if (t.expect) delete t.noWish;
    else t.noWish = true;
    if (!same) t.agreedOn = null;
    if (!old && !t.expect) {
      x.title = `暂不设置交付期望：${x.S.target(t.id)}`;
      x.link = tl(t.id);
      x.line('不再提醒设置交付期望，以后可随时设置');
      x.log('target', t.id, x.title, { demandId: x.c.demandOf(t.id).id });
      return;
    }
    x.after((c, S) => {
      const e = S.expect(t.id), g = S.gap(t.id);
      x.line(`交付期望：${was ? was.text : '未设置'} → ${e ? e.text : '未设置'}`);
      if (g) x.line(`计划${g.plain}`);
    });
    x.title = `已${!t.expect ? '取消' : was ? '调整' : '设置'}交付期望：${x.S.target(t.id)}`;
    x.link = tl(t.id);
    x.log(
      'target', t.id,
      `${!t.expect ? '取消' : was ? '调整' : '设置'}交付期望：${x.S.target(t.id)}${t.expect ? `，${old && !same ? `${at(old)} → ` : ''}${at(t.expect)}` : ''}`,
      { demandId: x.c.demandOf(t.id).id }
    );
    x.tell(mgrs(x.s, [t.trainId]), `交付期望已更新：${x.S.target(t.id)}${t.plan ? '，请核对现有计划' : ''}`, tl(t.id), t.plan ? '核对新期望与现有计划' : '按新期望排期');
  },
});
// 排到这一班会怎样：真的换到这一班重算一遍。排班次不动别人的任务，算一次不到 1 毫秒，后面的班次都试
export interface Tried { fitWord: string; hint: string; lack: string; brief: string; tone: Tone; now: boolean; fits: boolean }
const tried = new WeakMap<Calc, Map<string, Tried>>(),
  SMALL: Partial<Record<string, Tone>> = { 赶不上: 'bad', 有风险: 'warn', 赶得上: 'ok', '没有 RR': 'ok' };
// 有的任务连日子都估不出来：赶不赶得上说不准
const cbBlank = (c: Calc, tid: Id) => c.work(tid).some(t => isOpen(t) && !c.task[t.id].end);
// 分过工、至少有一项已分到组：等回复，不是没依据
export const sent = (c: Calc, tid: Id) => c.split(tid) && c.work(tid).some(t => isOpen(t) && t.groupId);
export const tryShift = (c: Calc, tid: Id, id: Id, how?: '期望'): Tried => {
  const m = tried.get(c) || new Map<string, Tried>(), key = `${tid}|${id}|${how || ''}`, had = m.get(key);
  if (had) return had;
  tried.set(c, m);
  const s = c.s,
    t = s.targets[tid],
    to = s.shifts[id].trainId,
    now = t.plan === id,
    c1 = now ? c : calcWith(c, [], [Object.assign({}, t, { trainId: to, plan: id, ...(to === t.trainId ? carry(s, t, id, c.work(tid)) : { merged: null }) })]);
  const S = sayer(c1),
    f = S.fit(tid).code,
    g = S.gap(tid),
    why = S.why(tid),
    exp = how === '期望',
    est = c1.target[tid].guess === id,
    work = c1.split(tid),
    blank = !est && cbBlank(c1, tid),
    late = !exp && g && g.days > 0 && !(now && g.agreed);
  // fitWord：班次卡片上的短词，页面不从整句里找
  const slow = !work || blank ? '' : est ? '预计按期' : '预计延期',
    word = ['赶得上', '没有 RR'].includes(f) ? (now ? '' : '预计按期') : f === '没定人' ? slow : f === '赶不上' ? '预计延期' : '';
  // 几个班次比着看，和期望差多少写在最前。会延期的那一班不写“符合期望”，只说它是期望班次
  const slip = f === '赶不上' || (f === '没定人' && work && !blank && !est),
    byDay = t.expect && !t.expect.shiftId,
    off = !exp && g && c.live(t)
      ? (
        g.days === 0 || (byDay && g.days < 0)
          ? (slip ? (byDay ? '在期望日期前' : '期望班次') : '符合期望')
          : `${g.days > 0 ? '晚' : '早'} ${g.shifts ? `${Math.abs(g.shifts)} 个班次` : `${Math.abs(g.days)} 天`}`
      )
      : '';
  const cur = exp && t.expect && t.expect.shiftId === id ? '当前期望' : now ? '当前计划' : '', head = cur && off ? `${off}（${cur}）` : cur || off;
  // lack 是还说不准的原因，can 是结论：一排选项里，原因相同就提到上方只写一次。已派给组、等回复的写“能否按期待确认”；都没分工的没有依据，写“暂无法估算”
  const lack = f !== '没定人' ? '' : !work ? S.bare(tid) : blank ? S.ready(tid).lack || '人员待分配' : '人员待分配';
  const can = ['赶得上', '没有 RR'].includes(f) ? '预计按期'
    : f === '没定人' ? (blank && sent(c1, tid) ? '能否按期待确认' : !work || blank ? '暂无法估算' : `初步估算${est ? '可按期' : '将延期'}`)
    : f === '不用看' ? S.step(tid).word
    : `${f === '赶不上' ? '预计延期' : f}${why ? `：${why}` : ''}`;
  const tone: Tone = SMALL[f] || (work && !est && !blank ? 'warn' : 'idle'),
    r: Tried = {
      fitWord: word,
      hint: S.sp([head, lack, can].filter(Boolean).join('，')),
      lack: S.sp(lack),
      brief: S.sp([cur && off ? (/期望/.test(off) ? cur : `当前${off}`) : head, can].filter(Boolean).join('，')),
      tone: tone !== 'bad' && late ? 'warn' : tone,
      now,
      fits: ['赶得上', '没有 RR', '有风险'].includes(f) || (f === '没定人' && work && est)
    };
  m.set(key, r);
  return r;
};
// hint 是完整的一句。一排选项比着看用 brief，一行放得下；说不准的原因提到选项上方，见 same
export const tryShifts = <T extends { id: Id }>(c: Calc, tid: Id, list: T[], how?: '期望') => {
  const l = list.map(k => ({ ...k, ...tryShift(c, tid, k.id, how) })), same = B.uniq(l.map(k => k.lack).filter(Boolean)).join('；');
  return l.map(k => ({ ...k, same }));
};
// 还没有工作的新内容没法试算，说这一班现在排了多少、还剩几天
const shiftBusy = (c: Calc, id: Id) => {
  const S = sayer(c),
    ds = B.uniq(B.list(c.s.targets).filter(t => t.plan === id && c.live(t)).map(t => c.demandOf(t.id).id)).length,
    d = c.shift[id].seal,
    n = c.cal.gap(c.today, d);
  return { hint: S.sp(`${n ? `${S.date(d)}封版，剩余 ${n} 个工作日` : '今日封版'}${ds ? `；已安排 ${ds} 条需求` : ''}`), tone: n <= 5 ? 'warn' : 'idle' };
};
const trainShifts = (c: Calc, trainId: Id) => c.shiftsOf(trainId).filter(k => !k.released && !k.off && c.shift[k.id].seal >= c.today).map(
  k => ({
    id: k.id,
    text: sayer(c).shift(k.id, 'date'),
    short: k.no,
    release: c.shift[k.id].release,
    seal: c.shift[k.id].seal,
    kind: k.kind
  })
);

// 还开着的任务：定了人的才占着人力，没定人的只是还没取消（N-05）
const undone = (ks: Task[], lead = ''): string => {
  const held = ks.filter(t => t.state !== '等分配').length, n = `${lead}${ks.length} 项`;
  return !held ? `${n}任务未取消` : held === ks.length ? `${n}未完成的任务仍占用人力` : `${n}任务未取消，其中 ${held} 项仍占用人力`;
};
const only = (c: Calc, id: Id) => c.work(id).filter(t => isOpen(t) && t.serves.length === 1);
export const withdraw = (x: Run, t: Target, reason: string) => {
  t.withdrawn = { on: x.today, by: x.me!.id, reason };
  const ks = only(x.c, t.id), d = x.c.demandOf(t.id);
  if (ks.length) {
    x.line(`${undone(ks, '仅用于该目标的 ')}，是否取消由组长决定`);
    for (const g of B.uniq(ks.map(k => k.groupId)))
      x.tell(
        B.pick(x.s.groups, g)?.leadId,
        `交付目标已撤出：${x.S.target(t.id)}，请确认是否取消任务：${ks.filter(k => k.groupId === g).map(k => x.S.task(k.id)).join('、')}`,
        { kind: 'task', id: ks[0].id },
        `确认是否取消任务：${ks.filter(k => k.groupId === g).map(k => x.S.task(k.id)).join('、')}`
      );
  }
  x.tell([d.by], `交付目标已撤出：${x.S.target(t.id)}，原因：${reason}`, tl(t.id));
  x.log('target', t.id, `撤出交付目标：${x.S.target(t.id)}`, { demandId: d.id, reason });
};
// 撤出一个目标归谁：没排期的，提出人自己能撤；别的要这一列火车的管理人。撤出、取消整条需求共用
const byAsker = (c: Calc, t: Target, me: Person | null) => !!me && !t.plan && c.demandOf(t.id).by === me.id,
  // 本人撤不了的，返回是哪一列
  cannot = (c: Calc, t: Target, me: Person | null) => (byAsker(c, t, me) || !notMine(c.s, me, t.trainId) ? null : t.trainId);
export const targetWithdraw = def('target.withdraw', {
  in: AT,
  name: '撤出',
  need: 4,
  train: (c, p, me) => [cannot(c, TG(c, p), me)],
  own: (c, p, me) => (byAsker(c, TG(c, p), me) ? { level: 1 } : null),
  ownNote: (c, p, me, S) => (TG(c, p).plan ? '' : `由提出人${S.person(ofT(c, p).by)}处理`),
  gate: (c, p) => {
    const t = TG(c, p);
    return t.released ? '已发布，不能撤出' : t.board ? '已上车，不能撤出' : t.withdrawn ? '该目标已撤出' : null;
  },
  form: (c, p, S) => {
    const t = TG(c, p);
    return {
      title: `撤出：${S.target(t.id)}`,
      now: [t.plan ? `当前计划：${S.shift(t.plan, 'date')}` : '当前未排期', '历史记录保留，其他火车的交付目标不受影响'],
      vals: { reason: '' }
    };
  },
  check: (c, p) => ({ needReason: '请填写撤出原因' }),
  run: x => {
    const t = x.s.targets[x.p.targetId];
    x.title = `已撤出：${x.S.target(t.id)}`;
    x.link = tl(t.id);
    withdraw(x, t, x.reason);
  },
});

export const targetRestore = def('target.restore', {
  in: AT,
  name: '重新纳入',
  need: 4,
  train: (c, p) => [TG(c, p).trainId],
  own: (c, p, me) => (me && ofT(c, p).by === me.id ? { level: 1 } : null),
  ownNote: (c, p, me, S) => (ofT(c, p).by ? `由提出人${S.person(ofT(c, p).by)}处理` : ''),
  gate: (c, p) => {
    const t = TG(c, p);
    return !t.withdrawn ? '该目标未撤出，无需重新纳入'
      : ended(ofT(c, p)) ? ended(ofT(c, p))
      : ofT(c, p).track ? '该需求只跟踪、不排期，不能设置交付目标'
      : c.s.trains[t.trainId].status !== '运行' ? `${c.s.trains[t.trainId].name}已${c.s.trains[t.trainId].status}，不能新增交付目标`
      : null;
  },
  form: (c, p, S) => {
    const t = TG(c, p);
    return {
      title: `重新纳入：${S.target(t.id)}`,
      now: [t.withdrawn && `${S.date(t.withdrawn.on)}撤出，原因：${t.withdrawn.reason}`, '沿用原有期望、首次计划和任务，计划需重新排期'],
      vals: {}
    };
  },
  run: x => {
    const t = x.s.targets[x.p.targetId], had = t.firstPlan;
    restore(x, t);
    x.title = `已重新纳入：${x.S.target(t.id)}`;
    x.link = tl(t.id);
    x.line('当前未排期，需重新排期');
    if (had) x.line(`首次计划仍为${x.S.shift(had.shiftId)}`, 3);
    const ks = x.c.work(t.id).filter(isOpen);
    if (ks.length) x.line(`原有 ${ks.length} 项任务继续执行`, 3);
    x.tell(mgrs(x.s, [t.trainId]), `交付目标待排期：${x.S.target(t.id)}，已重新纳入`, tl(t.id), `为“${x.S.target(t.id)}”排期`);
    x.tell([x.c.demandOf(t.id).by], `交付目标已重新纳入：${x.S.target(t.id)}`, tl(t.id));
  },
});

/* ---------- 需求的收尾：退回、取消、关闭、恢复 ---------- */
// 退回加在“范围未确认”上，不另设状态：提出人改完重新提交就清掉
export const demandBack = def('demand.back', {
  in: ONE,
  name: '退回补充',
  need: 3,
  // 指定由他分工的，看了觉得说不清，自己就能退
  own: (c, p, me) => (me && D(c, p).seId === me.id && seAll(c.s).includes(me.id) ? { level: 1 } : null),
  gate: (c, p) => {
    const d = D(c, p);
    return ended(d) || (
      d.back ? '已退回，待提出人补充'
        : !d.by ? '产品负责人待定，请先指定'
        : c.s.demands[d.id].track ? '该需求只跟踪、不排期，无需退回'
        : B.list(c.s.tasks).some(t => t.demandId === d.id && t.state !== '已取消') ? '该需求已分工，不能退回。需要补充的内容，请直接编辑需求'
        : null
    );
  },
  form: (c, p, S) => ({ title: `退回补充：${D(c, p).name}`, now: [`退回后标为范围待确认，由${S.person(D(c, p).by)}补充并重新提交`], vals: { reason: '' } }),
  check: () => ({ needReason: '请填写需要补充的内容' }),
  run: x => {
    const d = x.s.demands[x.p.demandId];
    d.back = { on: x.today, by: x.by, reason: x.reason };
    d.scopeTBD = true;
    x.title = `已退回补充：${d.name}`;
    x.link = dl(d.id);
    x.log('demand', d.id, `退回补充：${d.name}`, { demandId: d.id });
    x.tell(d.by, `需求已退回补充：${d.name}，原因：${x.reason}`, dl(d.id), `补充“${d.name}”并重新提交`);
  },
});
const openIn = (c: Calc, did: Id) => B.list(c.s.tasks).filter(t => isOpen(t) && t.demandId === did),
  leaving = (c: Calc, did: Id) => c.targetsOfDemand(did).filter(t => !t.withdrawn);
// 谁在等这条需求
const waiters = (c: Calc, d: Demand) => c.links.filter(l => {
  const n = B.pick(c.s.needs, l.needId), t = c.s.targets[l.targetId];
  return n
    && t
    && c.live(t)
    && c.demandOf(l.targetId).id !== d.id
    && ((n.upKind === 'rr' && n.upId === d.rr) || c.upTasks(n).some(t => t.demandId === d.id));
}).map(l => l.targetId);
const END = { ...ONE, kind: fill(word('取消', '关闭'), '请选择取消或关闭') };
const blockers = (c: Calc, p: Args<typeof END>, me: Person | null): Id[] => {
  const ts = p.kind === '关闭' ? [] : leaving(c, p.demandId);
  return ts.some(t => t.board || t.released) ? [] : B.uniq(ts.flatMap(t => cannot(c, t, me) || []));
};
export const demandEnd = def('demand.end', {
  in: END,
  name: (c, p) => (p.kind === '关闭' ? '关闭需求' : '取消需求'),
  need: 4,
  // 还没排期的，提出人自己能取消
  own: (c, p, me) => (
    me && D(c, p).by === me.id && p.kind === '取消' && !c.targetsOfDemand(p.demandId).some(t => t.plan && !t.withdrawn) ? { level: 1 } : null
  ),
  // 取消会撤出全部目标，有一个本人撤不了，整条都不办。已有上车、发布的谁也取消不了，由 gate 说
  train: (c, p, me) => blockers(c, p, me),
  trainNote: (c, p, me, S) => {
    const no = blockers(c, p, me), some = leaving(c, p.demandId).some(t => !no.includes(t.trainId));
    return `取消需求会撤出全部交付目标，其中${no.map(i => `${S.train(i)}的目标须由该火车的管理人（${S.people(mgrs(c.s, [i])) || '暂无'}）撤出`).join('，')}${some ? '。可先撤出由本人管理的目标' : ''}`;
  },
  ownNote: (c, p, me, S) => (
    p.kind === '取消' && D(c, p).by && !c.targetsOfDemand(p.demandId).some(t => t.plan && !t.withdrawn) ? `由提出人${S.person(D(c, p).by)}处理` : ''
  ),
  gate: (c, p) => {
    const d = D(c, p), ts = leaving(c, d.id), open = openIn(c, d.id).length, gone = ts.filter(t => t.board || t.released).length;
    if (d.end) return `该需求${endWord(d)}`;
    if (p.kind !== '关闭') return gone ? `已有 ${gone} 个交付目标上车或发布，不能取消整条需求。可撤出其余目标` : null;
    return open ? `仍有 ${open} 项任务未完成，不能关闭`
      : ts.some(t => !t.released) ? `仍有 ${ts.filter(t => !t.released).length} 个交付目标未发布，不能关闭。请先发布或撤出`
      : null;
  },
  form: (c, p, S) => {
    const d = D(c, p), ts = leaving(c, d.id), open = openIn(c, d.id);
    return p.kind === '关闭'
      ? { title: `关闭需求：${d.name}`, now: ['关闭后默认不显示，记录保留，可恢复'], vals: { kind: '关闭', reason: '' } }
      : {
        title: `取消需求：${d.name}`,
        now: [
          ts.length ? `将撤出 ${ts.length} 个交付目标：${S.join(ts.map(t => S.target(t.id)), 3)}` : '暂无交付目标',
          open.length ? `${undone(open)}，由组长确认是否取消` : null,
          '取消后默认不显示，记录保留，可恢复'
        ],
        vals: { kind: '取消', reason: '' }
      };
  },
  check: (c, p, S) => {
    const w = p.kind === '取消' ? B.uniq(waiters(c, D(c, p))) : [];
    return {
      needReason: p.kind === '取消' ? '请填写取消原因' : '',
      warnings: [w.length ? `${w.length} 个其他需求的交付目标依赖该需求：${S.join(w.map(i => S.target(i)), 3)}` : null]
    };
  },
  run: x => {
    const d = x.s.demands[x.p.demandId],
      cancel = x.p.kind === '取消',
      ts = cancel ? leaving(x.c, d.id) : [],
      ks = cancel ? openIn(x.c, d.id) : [],
      S = x.S;
    d.end = { kind: x.p.kind, on: x.today, by: x.by, reason: x.reason };
    delete d.back;
    for (const t of ts) {
      x.s.targets[t.id].withdrawn = { on: x.today, by: x.me!.id, reason: x.reason };
      x.log('target', t.id, `撤出交付目标：${S.target(t.id)}`, { demandId: d.id });
    }
    x.title = `${endWord(d)}：${d.name}`;
    x.link = dl(d.id);
    if (ts.length) x.line(`已撤出 ${ts.length} 个交付目标：${S.join(ts.map(t => S.target(t.id)), 3)}`);
    if (ks.length) x.line(`${undone(ks)}，是否取消由组长决定`);
    for (const g of B.uniq(ks.flatMap(k => k.groupId || []))) {
      const l = ks.filter(k => k.groupId === g), text = `确认是否取消任务：${S.join(l.map(k => S.task(k.id)), 3)}`;
      x.tell(x.s.groups[g].leadId, `需求已取消：${d.name}，请${text}`, { kind: 'task', id: l[0].id }, text);
    }
    const why = x.reason ? `，原因：${x.reason}` : '', word = `需求${endWord(d)}：${d.name}`;
    x.tell(d.by, `${word}${why}`, dl(d.id));
    x.tell(mgrs(x.s, ts.map(t => t.trainId)), `${word}${why}。已撤出 ${ts.length} 个交付目标`, dl(d.id));
    if (cancel && ks.some(k => !k.groupId)) x.tell(seAll(x.s, d), `${word}，无需继续分工`, dl(d.id));
    for (const i of cancel ? B.uniq(waiters(x.c, x.c.s.demands[d.id])) : [])
      x.tell(x.c.demandOf(i).by, `${word}。${S.target(i)}依赖该需求，请核对`, { kind: 'target', id: i });
    x.log('demand', d.id, `${cancel ? '取消' : '关闭'}需求：${d.name}${ts.length ? `，撤出 ${ts.length} 个交付目标` : ''}`, { demandId: d.id });
  },
});
export const demandReopen = def('demand.reopen', {
  in: ONE,
  name: '恢复需求',
  need: 4,
  gate: (c, p) => (D(c, p).end ? null : '该需求未取消或关闭，无需恢复'),
  form: (c, p, S) => {
    const d = D(c, p);
    return {
      title: `恢复需求：${d.name}`,
      now: [d.end && `${S.date(d.end.on)}${d.end.kind}${d.end.reason ? `，原因：${d.end.reason}` : ''}`, '已撤出的交付目标不会自动恢复，需重新纳入并排期'],
      vals: { reason: '' }
    };
  },
  check: () => ({ needReason: '请填写恢复原因' }),
  run: x => {
    const d = x.s.demands[x.p.demandId], n = x.c.targetsOfDemand(d.id).filter(t => t.withdrawn).length;
    delete d.end;
    x.title = `已恢复需求：${d.name}`;
    x.link = dl(d.id);
    if (n) x.line(`已撤出的 ${n} 个交付目标未恢复，需重新纳入并排期`);
    x.log('demand', d.id, `恢复需求：${d.name}`, { demandId: d.id });
    x.tell([d.by, ...seAll(x.s, d)], `需求已恢复：${d.name}，原因：${x.reason}`, dl(d.id));
  },
});

/* ---------- 依赖和共用 ---------- */
const CONDS = ['设计完成', '接口可联调', '测试通过', '正式发布'] as const;
/** 等谁的什么：RR、SR、AR 号，或者任务编号；要等到哪一步 */
const UP = {
  /** out 是看板以外的工作，upId 写它的名字 */
  upKind: fill(word('rr', 'sr', 'ar', 'task', 'out')),
  upId: fill(text(200), '请选择依赖项'),
  cond: fill(word(...CONDS), '请选择所需阶段'),
  /** 看板以外的工作哪天就绪，可以先空着 */
  readyOn: day
};
// 看板以外的工作只分影响开发还是影响测试，存成已有的两个阶段
const OUT = [{ id: '设计完成', name: '影响开发' }, { id: '接口可联调', name: '影响测试' }] as const;
const affects = (cond: Need['cond']) => OUT.find(o => o.id === cond)?.name || cond;
type Up = { [K in 'upKind' | 'upId' | 'cond' | 'readyOn']?: Need[K] | null };
const upRow = (c: Calc, p: Up) => (
  p.upKind === 'rr' ? B.list(c.s.demands).find(d => d.rr === p.upId)
    : p.upKind === 'sr' ? B.pick(c.s.srs, p.upId)
    : p.upKind === 'ar' ? B.pick(c.s.ars, p.upId)
    : B.pick(c.s.tasks, p.upId)
);
const upTasks = (c: Calc, p: Up) => (
  p.upKind && p.upId && p.upKind !== 'out'
    ? c.upTasks({
      id: '',
      upKind: p.upKind,
      upId: p.upId,
      cond: p.cond && p.cond !== '正式发布' ? p.cond : '接口可联调',
      scope: '',
      downTargetIds: [],
      blockTaskIds: [],
      by: null,
      on: c.today,
      past: []
    })
    : []
);
const reaches = (c: Calc, from: Id[], to: Id[]) => {
  const seen = new Set(),
    go = (id: Id): boolean => {
      if (seen.has(id)) return false;
      seen.add(id);
      if (to.includes(id)) return true;
      const t = c.s.tasks[id];
      return !!t && (
        t.after.some(go) || B.list(c.s.needs).filter(n => n.blockTaskIds.includes(id)).some(n => c.upTasks(n).some(k => go(k.id)))
      );
    };
  return from.some(go);
};
const blocksFor = (c: Calc, ids: Id[], cond: Need['cond'] | null | undefined): Id[] => {
  const phase = cond ? HOLDS[cond] : null;
  return phase ? ids.flatMap(i => c.work(i).filter(t => t.phase === phase && ['等分配', '等开始'].includes(t.state)).map(t => t.id)) : [];
};
// 只能写同一条需求里在做的目标，挡住的也只能是这几个目标自己的任务，不然能把别人的任务标成被卡住
const ADD = {
  ...UP,
  demandId: ref('demands'),
  scope: text(),
  downTargetIds: fill(many(ref('targets')), '请选择受影响的交付目标'),
  /** 不给就照所需阶段自己找 */
  blockTaskIds: many(ref('tasks'))
};
const downErr = (c: Calc, p: Args<typeof ADD>): Err => {
  const ids = p.downTargetIds || [],
    did = p.demandId || (ids.length ? c.demandOf(ids[0]).id : null),
    own = new Set(ids.flatMap(i => c.work(i).map(t => t.id)));
  return ids.some(i => !c.live(c.s.targets[i]) || c.demandOf(i).id !== did) ? {
    field: 'downTargetIds',
    text: '只能选择该需求中尚未上车或撤出的交付目标'
  }
    : (p.blockTaskIds || []).some(i => !own.has(i)) ? { field: 'blockTaskIds', text: '受影响的任务须属于所选交付目标，请重新选择' }
    : null;
};
/** 看板以外的工作：名字、日子、影响哪一步 */
const outErr = (c: Calc, p: Up): Err => {
  const end = c.s.calendar.range.to;
  return V.text(p.upId, 'upId', '请填写依赖的工作名称', 40)
    || (OUT.some(o => o.id === p.cond) ? null : { field: 'cond', text: '请选择影响开发还是影响测试' })
    || (p.readyOn && p.readyOn > end ? { field: 'readyOn', text: `工作日历到 ${say.date(end)}为止，请选择更早的日期` } : null);
};
const needErr = (c: Calc, p: Up, ids: Id[], self: Id | null): Err => {
  const out = p.upKind === 'out', bad = out ? outErr(c, p) : null, name = out ? str(p.upId) : p.upId;
  if (bad) return bad;
  const up = out || upRow(c, p), ks = up ? upTasks(c, p) : [];
  if (!up) return { field: 'upId', text: '请选择依赖项' };
  if (!ids.length) return { field: 'downTargetIds', text: '请选择受影响的交付目标' };
  const same = B.list(c.s.needs).find(
    n => n.id !== self && n.upKind === p.upKind && n.upId === name && n.cond === p.cond && n.downTargetIds.some(i => ids.includes(i))
  );
  if (same) return { field: 'upId', text: '该依赖已存在' };
  if (ks.some(k => k.serves.some(i => ids.includes(i)))) return { field: 'upId', text: '该工作已用于所选交付目标，无需添加依赖' };
  const down = ids.flatMap(i => c.work(i).map(t => t.id));
  return reaches(c, ks.map(k => k.id), down) ? { field: 'upId', text: '所选依赖项也依赖本需求，会形成循环依赖，请先确认先后顺序' } : null;
};
/** 能等的一样东西。demandId：它是哪条需求的 */
interface UpRow { kind: Need['upKind']; id: string; name: string; demandId: Id | null | undefined }
const upstream = (c: Calc): UpRow[] => [
  ...B.list(c.s.demands).flatMap((d): UpRow[] => (d.rr ? [{ kind: 'rr', id: d.rr, name: `${d.rr} ${d.name}`, demandId: d.id }] : [])),
  ...B.list(c.s.srs).filter(r => r.managed).map((r): UpRow => ({ kind: 'sr', id: r.no, name: `${r.no} ${r.name}`, demandId: r.demandId })),
  ...B.list(c.s.ars).filter(r => r.managed).map(
    (r): UpRow => ({ kind: 'ar', id: r.no, name: `${r.no} ${r.name}`, demandId: B.pick(c.s.srs, r.srNo)?.demandId })
  ),
  ...B.list(c.s.tasks).filter(t => isOpen(t) && t.phase !== '配合测试').map(
    (t): UpRow => ({ kind: 'task', id: t.id, name: sayer(c).taskFull(t.id), demandId: t.demandId })
  )
];

/** 看板以外的工作变了要告诉谁：受影响任务的组长，和这几列火车的管理人 */
const outWho = (x: Run, n: Need) => [
  ...n.blockTaskIds.map(i => B.pick(x.s.groups, B.pick(x.s.tasks, i)?.groupId)?.leadId),
  ...mgrs(x.s, B.uniq(n.downTargetIds.map(i => x.s.targets[i].trainId)))
];
const readyText = (S: Say, on: Day | null | undefined) => (on ? `就绪日期为 ${S.date(on)}` : '就绪日期待定');
const tellOut = (x: Run, c: Calc, S: Say, n: Need) => {
  const downs = n.downTargetIds.map(i => S.target(i)).join('、'), on = n.readyOn;
  x.tell(outWho(x, n), S.sp(`${downs}依赖看板以外的工作“${n.upId}”，${readyText(S, on)}，${affects(n.cond)}`), {
    kind: 'target',
    id: n.downTargetIds[0]
  });
  for (const l of c.links.filter(l => l.needId === n.id))
    x.line(`${S.target(l.targetId)}：${l.by ? `须在 ${S.date(l.by)}前就绪，` : ''}${readyText(S, on)}${l.by && on && on > l.by ? '，晚于要求' : ''}`);
};
const tellNeed = (x: Run, c: Calc, n: Need) => {
  const S = sayer(c),
    up = c.upTasks(n),
    ls = c.links.filter(l => l.needId === n.id),
    by = B.min(ls.map(l => l.by)),
    downs = n.downTargetIds.map(i => S.target(i)).join('、');
  if (n.upKind === 'rr')
    x.tell(byRole(x.s, 'SE 组长'), `依赖项待明确：${downs}依赖 ${n.upId}，请确认具体 SR`, dl(c.demandOf(n.downTargetIds[0]).id), `明确所依赖的 ${n.upId} 的具体 SR`);
  else
    x.tell(
      up.flatMap(t => [t.ownerId, B.pick(x.s.groups, t.groupId)?.leadId]),
      `${downs}依赖“${S.upName(n)}”${by ? `，须在 ${S.date(by)}前就绪` : ''}`,
      up[0] ? { kind: 'task', id: up[0].id } : null,
      !ls.some(l => l.planBad || l.runBad || l.state === '对方没安排') ? '' : by ? `确认能否在 ${S.date(by)}前就绪` : '确认预计就绪日'
    );
  for (const l of ls)
    x.line(
      `${S.target(l.targetId)}：${l.by ? `须在 ${S.date(l.by)}前就绪` : '未排期，暂不计算就绪日'}${l.done ? '，已就绪' : l.coarse ? '；依赖项待明确，暂不判断冲突' : `${l.planEnd ? `，依赖项计划 ${S.date(l.planEnd)}完成` : '，依赖项尚无计划'}${l.ready ? `，预计 ${S.date(l.ready)}完成` : ''}${l.planBad ? '，计划晚于要求' : ''}${l.runBad ? '，按当前进度将延期' : ''}`}`
    );
};
export const needAdd = def('need.add', {
  in: ADD,
  name: '添加依赖',
  need: 1,
  form: (c, p) => {
    const did = p.demandId || (p.downTargetIds?.[0] ? c.demandOf(p.downTargetIds[0]).id : null),
      ts = did ? c.targetsOfDemand(did).filter(c.live) : [];
    const base = {
      upKind: 'rr' as const,
      upId: '',
      readyOn: null,
      scope: '',
      downTargetIds: ts.length === 1 ? [ts[0].id] : [],
      cond: '接口可联调' as const
    },
      v = { ...base, ...p };
    return {
      title: did ? `添加依赖：${c.s.demands[did].name}` : '添加依赖',
      vals: { ...v, blockTaskIds: p.blockTaskIds || blocksFor(c, v.downTargetIds || [], v.cond) },
      opts: {
        conds: CONDS,
        outConds: OUT,
        targets: ts.map(t => ({ id: t.id, name: sayer(c).target(t.id) })),
        upstream: upstream(c).filter(u => u.demandId !== did)
      },
      note: '添加后通知相关负责人和组长，无需审批；被依赖需求的计划不会自动调整'
    };
  },
  check: (c, p) => ({
    errors: [p.cond ? null : { field: 'cond', text: '请选择所需阶段' }, downErr(c, p) || needErr(c, p, p.downTargetIds || [], null)],
    warnings: [
      p.upKind === 'out' && !p.readyOn ? '就绪日期待定，暂不推算受影响任务的日期'
        : p.upKind === 'rr' && p.cond !== '正式发布' ? '仅关联到 RR，暂不判断日期冲突。确定具体 SR 或 AR 后，请明确依赖项'
        : null
    ]
  }),
  run: x => {
    const p = x.p,
      id = x.id('N'),
      n = x.s.needs[id] = {
        id,
        upKind: p.upKind,
        upId: p.upKind === 'out' ? str(p.upId) : p.upId,
        ...p.upKind === 'out' ? { readyOn: p.readyOn ?? null } : {},
        scope: str(p.scope),
        downTargetIds: p.downTargetIds,
        cond: p.cond,
        // 看板以外的，影响哪一步就是哪几条，不用表单打开时按别的阶段找出来的
        blockTaskIds: (p.upKind !== 'out' && p.blockTaskIds) || blocksFor(x.c, p.downTargetIds, p.cond),
        by: x.by,
        on: x.today,
        past: []
      };
    const d = x.c.demandOf(p.downTargetIds[0]);
    x.newId = id;
    x.after((c, S) => {
      x.title = `已添加依赖：${S.upName(n)}`;
      if (n.upKind === 'out') tellOut(x, c, S, n);
      else tellNeed(x, c, n);
    });
    x.link = dl(d.id);
    x.log(
      'need', id,
      p.upKind === 'out'
        ? `添加看板以外的依赖：${n.upId}，${readyText(x.S, n.readyOn)}，${affects(n.cond)}`
        : `添加依赖：${p.upKind === 'task' ? x.S.task(p.upId) : p.upId}，所需阶段为${p.cond}`,
      { demandId: d.id }
    );
  },
});
// 从 RR 往下说清的，只能是这条 RR 自己的 SR、AR、任务
const finer = (c: Calc, n: Need) => {
  const d = n.upKind === 'rr' ? B.list(c.s.demands).find(d => d.rr === n.upId) : null;
  return upstream(c).filter(u => u.kind !== 'rr' && (!d || u.demandId === d.id));
};
const NEED = { needId: must(ref('needs')) };
export const needRefine = def('need.refine', {
  in: { ...NEED, ...UP, cond: word(...CONDS) },
  name: (c, p) => {
    const n = B.pick(c.s.needs, p.needId);
    return n?.upKind !== 'out' ? '明确依赖项' : n.readyOn ? '修改就绪日期' : '填写就绪日期';
  },
  need: 2,
  form: (c, p, S) => {
    const n = c.s.needs[p.needId], all = finer(c, n);
    const best = all.filter(u => u.kind === 'sr');
    return {
      title: `明确依赖项：${S.upName(n)}`,
      now: [n.scope ? `所需内容：${n.scope}` : null, `受影响的目标：${n.downTargetIds.map(i => S.target(i)).join('、')}`],
      vals: {
        upKind: n.upKind === 'rr' ? 'sr' : n.upKind,
        upId: n.upKind === 'rr' ? (best.length === 1 ? best[0].id : '') : n.upId,
        cond: n.cond,
        readyOn: n.readyOn ?? null,
        reason: ''
      },
      opts: { conds: CONDS, outConds: OUT, upstream: n.upKind === 'out' ? [] : all },
      note: n.upKind === 'out' ? '修改后重新推算预计日期，计划不变' : '仍为同一条依赖，仅细化范围，不会重复计算'
    };
  },
  check: (c, q, S) => {
    // 没给的照现在的
    const n = c.s.needs[q.needId], p = { ...q, cond: q.cond || n.cond, readyOn: q.readyOn === undefined ? n.readyOn : q.readyOn };
    return {
      errors: [
        (p.upKind === 'out') !== (n.upKind === 'out') ? { field: 'upKind', text: '看板内的依赖和看板以外的依赖不能互相更改，请移除后重新添加' }
          : p.upKind === 'out'
            ? str(p.upId) === n.upId && p.cond === n.cond && (p.readyOn ?? null) === (n.readyOn ?? null)
              ? { field: 'readyOn', text: '内容未变化，无需保存' }
              : null
          : p.upKind === 'rr' ? { field: 'upId', text: '请选择 SR、AR 或具体任务' }
          : (p.upKind !== n.upKind || p.upId !== n.upId) && !finer(c, n).some(u => u.kind === p.upKind && u.id === p.upId) ? {
            field: 'upId',
            text: `请选择${S.upName(n)}范围内的 SR、AR 或任务`
          }
          : null,
        needErr(c, p, n.downTargetIds, n.id)
      ],
      warnings: [p.upKind === 'out' && !p.readyOn ? '就绪日期待定，暂不推算受影响任务的日期' : null]
    };
  },
  run: x => {
    const n = x.s.needs[x.p.needId], was = x.S.upName(x.c.s.needs[n.id]);
    if (n.upKind === 'out') {
      const old = x.c.s.needs[n.id], ch: string[] = [], d = x.c.demandOf(n.downTargetIds[0]);
      n.upId = str(x.p.upId);
      if (x.p.readyOn !== undefined) n.readyOn = x.p.readyOn;
      n.cond = x.p.cond || n.cond;
      if (n.upId !== old.upId) ch.push(`名称改为“${n.upId}”`);
      if (n.readyOn !== (old.readyOn ?? null))
        ch.push(`就绪日期 ${old.readyOn ? x.S.date(old.readyOn) : '待定'} → ${n.readyOn ? x.S.date(n.readyOn) : '待定'}`);
      if (n.cond !== old.cond) {
        n.blockTaskIds = blocksFor(x.c, n.downTargetIds, n.cond);
        ch.push(`改为${affects(n.cond)}`);
      }
      x.title = `已更新依赖：${n.upId}`;
      x.link = dl(d.id);
      x.line(ch.join('，'), 0);
      x.log('need', n.id, `更新看板以外的依赖“${old.upId}”：${ch.join('，')}`, { demandId: d.id });
      x.after((c, S) => tellOut(x, c, S, n));
      return;
    }
    n.past.push({ upKind: n.upKind, upId: n.upId, cond: n.cond, on: x.today, by: x.by });
    n.upKind = x.p.upKind;
    n.upId = x.p.upId;
    n.cond = x.p.cond || n.cond;
    if (!n.blockTaskIds.length) n.blockTaskIds = blocksFor(x.c, n.downTargetIds, n.cond);
    const d = x.c.demandOf(n.downTargetIds[0]);
    x.after((c, S) => {
      x.title = `已明确依赖项：${S.upName(n)}`;
      tellNeed(x, c, n);
    });
    x.link = dl(d.id);
    x.log('need', n.id, `细化依赖：${was} → ${x.p.upKind === 'task' ? x.S.task(x.p.upId) : x.p.upId}`, { demandId: d.id });
  },
});
export const needRemove = def('need.remove', {
  in: NEED,
  name: '移除依赖',
  need: 2,
  form: (c, p, S) => {
    const n = c.s.needs[p.needId];
    return {
      title: `移除依赖：${S.upName(n)}`,
      now: [`${n.downTargetIds.map(i => S.target(i)).join('、')}将不再依赖此项`, '被依赖需求的任务和计划不受影响'],
      vals: { reason: '' }
    };
  },
  check: () => ({ needReason: '请填写移除原因' }),
  run: x => {
    const n = x.s.needs[x.p.needId],
      name = x.S.upName(x.c.s.needs[n.id]),
      d = x.c.demandOf(n.downTargetIds[0]),
      out = n.upKind === 'out',
      up = out ? [] : x.c.upTasks(x.c.s.needs[n.id]);
    delete x.s.needs[n.id];
    x.title = `已移除依赖：${name}`;
    x.link = dl(d.id);
    x.log('need', n.id, `移除依赖：${name}`, { demandId: d.id });
    x.tell(
      out ? outWho(x, n) : up.flatMap(t => [t.ownerId, B.pick(x.s.groups, t.groupId)?.leadId]),
      `${n.downTargetIds.map(i => x.S.target(i)).join('、')}不再依赖“${name}”`,
      up[0] ? { kind: 'task', id: up[0].id } : null
    );
  },
});

export {
  rrLine,
  trains as trainOpts, OWN, D, dl, newTarget, autoTarget, newContent, rrErr, products, cbBlank as blank, trainShifts as shiftOpts,
  upstream as upstreamOpts
};
