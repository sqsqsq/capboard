// 核心测试的公共部分：拼一个和原型同样写法的 CB，和办事、核对的小工具。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as actDemand from '../../src/plan/act-demand.ts';
import * as actExec from '../../src/plan/act-exec.ts';
import * as actImport from '../../src/plan/act-import.ts';
import * as actTeam from '../../src/plan/act-team.ts';
import * as actVersion from '../../src/plan/act-version.ts';
import * as actWork from '../../src/plan/act-work.ts';
import * as actBase from '../../src/plan/act.ts';
import * as base from '../../src/plan/base.ts';
import * as calcs from '../../src/plan/calc.ts';
import { applyChanges, diffState } from '../../src/plan/changes.ts';
import * as boss from '../../src/plan/home-boss.ts';
import * as home from '../../src/plan/home.ts';
import * as query from '../../src/plan/query.ts';
import type { FormFor, OpName, Payload, TypedAct } from '../../src/plan/ops.ts';
import { def } from '../../src/plan/registry.ts';
import * as says from '../../src/plan/say.ts';
import * as source from '../../src/plan/source.ts';
import type {
  Act, Can, Day, FieldError, Form, Id, LogLine, Notice, Preview, Receipt, State
} from '../../src/plan/types.ts';
import { data, type Demo } from '../../src/demo/data.ts';
import { act as act0, start, store } from '../../src/demo/store.ts';

start();
// 变更记录和通知不在 State 里，断言里还照 st().logs、st().notices 看；算的时候换回原来那份
export type Seen = State & { logs: LogLine[]; notices: Notice[] };
const views = new WeakMap<State, Seen>(), raws = new WeakMap<State, State>();
const view = (state: State, logs: LogLine[], notices: Notice[]): Seen => {
  const had = views.get(state);
  if (had && had.logs === logs && had.notices === notices) return had;
  const v = { ...state, logs, notices };
  views.set(state, v);
  raws.set(v, state);
  return v;
};
const raw = (s: State) => raws.get(s) || s;

type Vals = Form['vals'];
export interface Outcome { ok: boolean; errors: FieldError[]; receipt: Receipt | null }
/** 填了字段表的操作：在抽屉预填的基础上改哪几样，或者照预填算出改什么 */
export type Change<K extends OpName> = Partial<Payload<K>> | ((vals: FormFor<K>['vals']) => Partial<Payload<K>>);
/** 几种操作列成一张表挨个试，每一行按那种操作的参数查 */
export type Case = { [K in OpName]: [type: K, p?: Payload<K>, set?: Partial<Payload<K>>] }[OpName];
/** 名字是变量的，照宽的来；填了表的写错参数，不会从这里漏过去 */
type Rest<K> = K & (K extends OpName ? never : K);
type Loose = object | ((vals: Vals) => object);
interface KnownAct extends TypedAct { commit<K extends OpName>(type: K, payload: Payload<K>): Outcome }
interface LooseAct {
  types: Act['types'];
  name<K extends string>(type: Rest<K>, payload?: object): string;
  can<K extends string>(type: Rest<K>, payload?: object): Can;
  form<K extends string>(type: Rest<K>, payload?: object): Form;
  preview<K extends string>(type: Rest<K>, payload?: object): Preview;
  commit<K extends string>(type: Rest<K>, payload?: object): Outcome;
}
export const CB = {
  ...calcs,
  ...says,
  ...source,
  ...actBase,
  ...actDemand,
  ...actImport,
  ...actVersion,
  ...actTeam,
  ...actExec,
  ...actWork,
  ...query,
  ...home,
  ...boss,
  base, def,
  act: act0 as KnownAct & LooseAct,
  data: Object.create(data, {
    seed: {
      value: () => {
        const { state, logs, notices } = data.seed();
        return view(state, logs, notices);
      }
    },
    platform: { get: () => data.platform, set: (f: Demo['platform']) => { data.platform = f; } }
  }) as Omit<Demo, 'seed'> & { seed(): Seen },
  store: Object.create(store, {
    state: { get: () => view(store.state, store.logs(), store.notices()) }
  }) as Omit<typeof store, 'state'> & { readonly state: Seen },
  calc: (s: State) => calcs.calc(raw(s)),
  calcFresh: (s: State) => calcs.calcFresh(raw(s))
};

/* ---------- 小工具 ---------- */
// 前后几条共用准备好的数据，所以当场跑，再把结果报给 node:test
export const t = (name: string, f: () => void) => {
  let bad: unknown = null;
  try {
    f();
  } catch (e) {
    bad = e;
  }
  test(name, () => {
    if (bad) throw bad;
  });
};
export const st = () => CB.store.state,
  C = () => CB.calc(st()),
  S = () => CB.sayer(C()),
  list = <X>(o: Record<string, X>): X[] => Object.values(o),
  J = (x: unknown): string => JSON.stringify(x);
export const eq = (a: unknown, b: unknown, m?: string): void => assert.deepEqual(a, b, m),
  ok: (v: unknown, m?: string) => asserts v = (v, m) => assert.ok(v, m),
  has = (text: unknown, w: string, m = ''): void => ok(String(text).includes(w), `${m && `${m}：`}“${text}”里没有“${w}”`);
// 改动清单存成 JSON 再读出来，套在原来那份上，要和办完的一模一样，先后顺序也一样
const replays = (before: State, after: State, type: string) => ok(
  J(applyChanges(before, JSON.parse(J(diffState(before, after))))) === J(after),
  `${type} 的改动清单套回去不一样`
);
export const D = (m: number, d: number): Day => `2027-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export const end = (id: Id) => C().task[id].end,
  fc = (id: Id) => C().target[id].forecast,
  used = (p: Id, d: Day) => C().pday(p, d).used,
  fit = (id: Id) => S().fit(id).code,
  T = (id: Id) => st().tasks[id],
  G = (id: Id) => st().targets[id];
export const F = () => CB.data.pick;
// 查一次，对着看板看
const looked = (...a: Parameters<typeof CB.q.lookup>) => {
  const L = CB.q.lookup(...a);
  ok(L, '没有这一次查询');
  return L;
};
export const lookRR = (no: string, o?: Parameters<typeof CB.pull.rr>[1]): source.LookupRR => {
  const L = looked(CB.pull.rr(no, o).id, o);
  ok(!('versions' in L), '查的是 RR，给的却是按版本查的结果');
  return L;
};
export const lookVer = (o: Parameters<typeof CB.pull.versions>[0], m?: Record<string, Id>): source.LookupVersions => {
  const L = looked(CB.pull.versions(o).id, { match: m });
  ok('versions' in L, '按版本查，给的却是 RR 的结果');
  return L;
};

/* ---------- 每次办事都顺带核对：预览不改数据，预览和保存说的一样 ---------- */
export const BAD =
  /undefined|NaN|\bnull\b|\[object|池|承接|意向|硬派|满额|窗口|超载|依据不完整|管道|关键人力|开发代表|排序决策人|待上车|前置|并行占用|并行任务|缓冲|接纳|截止侧|仅跟踪|入池|离池|(?<!临时)事务|评审|开发进行中|已转测|DOR1|有条件通过|还没排期|还没排完|拆工作|拆出工作|等分析|填期望|提期望|内容块|下游|上游|计划未对齐|执行可能延期|最晚要|最早要的日子|没有接入来源|连不上来源|条类似的|(^|[^0-9.\-])(1[3-9]|[2-9]\d) 月| {2}|[，。、：]{2}|^[，、；：]|[，、：]$|预计 ?[，。）]|，（|从 ?(?:开始|接着)做|还是做完|分给还没定组|现在一起做完|(?:^|，)做完$|→ ?$|关联部件版本|不绑|火车 [A-Z] \d+(?: 月班|\.\d)/;
// 口语写法，2.0.0 文案返修后不再用。只查给人看的字：内部值按字段名跳过，用户自己填的（名称、原因、备注）先从句子里去掉再看
export const TALK =
  /哪天(?:能好|要|能给|开始|前|好)|说个日子|说日子|日子|看怎么办|排多了|排不开|排得下|来得及|来不及|赶得上(?!.{0,8}联调截止日)|赶不上|没定|定人|接了|答了|回了|答齐|说好|你管的|归你管|要办|要留意|人手|没排期|没分工|没合入|还没合入|未合入|定上车|对不上|没给期望|平台|占人|手上|等(?:分工|接单|定人|分人|合入|封版|测试|复测|发布)|不用管|看看|说不准|挤|一共|几人天|还差|做完|到日子|没上车|(?<!本班|原班)不上车|先不定|等确认|试算|未作修改|未作改动/;
export const CODE =
  /^(id|key|code|codes|state|kind|phase|how|status|mode|result|cell|cells|basis|type|tone|mark|roles?|cond|fit|upKind|part|why0|by|field|as|no|versionId|legend)$/;
export const own = () => {
  const l = new Set<string>(),
    put = (v: unknown) => {
      if (typeof v === 'string' && /[\u4e00-\u9fff]/.test(v)) l.add(v);
    },
    s = st();
  for (const table of Object.values(s))
    if (table && typeof table === 'object')
      for (const x of Object.values(table) as unknown[])
        if (x && typeof x === 'object')
          for (const f of ['name', 'desc', 'reason', 'note', 'why', 'report', 'move', 'upName', 'lastReason'])
            put((x as Record<string, unknown>)[f]);
  for (const x of list(s.targets)) for (const p of [...(x.plans || []), ...(x.misses || [])]) put(p.reason);
  return [...l].sort((a, b) => b.length - a.length);
};
export const talk = (v: string): boolean => TALK.test(v) && TALK.test(own().reduce((q, w) => q.split(w).join('〇'), v));
export const badText = new Map<string, number>(), done = new Set<string>();
export const scan = (v: unknown, where: string, key = ''): void => {
  if (typeof v === 'string') {
    if (
      !/^(versionId|id|key|payload)$/.test(key) && (
        BAD.test(v) || (!CODE.test(key) && !(key === "stateWord" && /^等(确认)?发布$/.test(v)) && talk(v))
      )
    ) badText.set(`${where} ${key}：${v.slice(0, 120)}`, 1);
  } else if (typeof v === 'number') {
    if (!Number.isFinite(v)) badText.set(`${where} ${key}：${v}`, 1);
  } else if (Array.isArray(v)) v.forEach(x => scan(x, where, key));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'payload' && k !== 'vals') scan(x, where, k);
};
// 场景重放走的是主线那几步，主线已经逐条核对过，重放时不再核一遍
let replay = false;
export const wrap = () => {
  const commit = act0.commit, load = CB.store.loadScene;
  CB.store.loadScene = (id) => {
    replay = true;
    try {
      load(id);
    } finally {
      replay = false;
    }
  };
  CB.act.commit = (type: string, p?: object) => {
    if (replay) return commit(type, p);
    const was = J(st()), nn = st().notices.length, pv = CB.act.preview(type, p);
    eq(J(st()), was, `${type} 的预览改了数据`);
    const before = store.state, r = commit(type, p);
    scan(pv, `${type} 预览`);
    if (!r.ok) {
      eq(J(st()), was, `${type} 没办成却改了数据`);
      return r;
    }
    replays(before, store.state, type);
    done.add(type);
    ok(r.receipt, `${type} 办成了却没有回执`);
    scan(r.receipt, `${type} 回执`);
    scan(st().notices.slice(nn), `${type} 通知`);
    eq(r.receipt.title, pv.title, `${type} 预览和回执的标题`);
    eq(r.receipt.changes, pv.changes, `${type} 预览和回执的变化`);
    eq(r.receipt.impact, pv.impact, `${type} 预览和回执的影响`);
    eq(r.receipt.notified, pv.notify.map(n => n.id), `${type} 预览和回执的通知`);
    for (const n of r.receipt.next)
      ok(
        n.text && n.say.includes(n.name) && !(n.personId === CB.store.me().id ? /你.*你|true/ : /你|true/).test(n.say),
        `${type} 的“接下来”要用第三人称：${n.say}`
      );
    return r;
  };
};
wrap();
// 用某人的身份办一件事。set 是在抽屉预填的基础上改的
type Other<K extends string> = [as: Id, type: Rest<K>, p?: object, set?: Loose];
export interface Doing<R> {
  <K extends OpName>(as: Id, type: K, p?: Payload<K>, set?: Change<K>): R;
  <K extends string>(...a: Other<K>): R;
}
export type Any = [as: Id, type: string, p?: object, set?: object | ((vals: never) => object)];
export const act: Doing<Outcome> = (...[as, type, given = {}, set = {}]: Any): Outcome => {
  // 要先去平台查的，先查一次
  CB.store.setMe(as);
  const put = typeof set === 'function' ? {} : set,
    q = !('pullId' in given) && CB.pull.start(type, { ...given, ...put }),
    p = q ? { ...given, ...put, pullId: q.id } : given;
  const can = CB.act.can(type, p);
  if (!can.ok) return { ok: false, errors: [{ text: can.reason }], receipt: null };
  const f = CB.act.form(type, p);
  scan(f, `${type} 抽屉`);
  return CB.act.commit(type, { ...f.vals, ...typeof set === 'function' ? set(f.vals as never) : set });   // 预填是这种操作自己的，Doing 那里已经对过
};
const errors = (r: Outcome): string => r.errors.map(e => e.text).join('；');
export const go: Doing<Receipt> = (...a: Any): Receipt => {
  const r = (act as (...a: Any) => Outcome)(...a);
  ok(r.ok && r.receipt, `${a[1]} 没办成：${errors(r)}`);
  return r.receipt;
};
/** 回执上的按钮接着办哪件事；去某一页的是 null */
export const more = ({ act }: Receipt) => (act && 'payload' in act.to ? act.to as { type: string; payload: { shiftId: Id } } : null);
// 定上车：点到的上，别的先不定
export const aboard = (...ids: Id[]) => (v: FormFor<'shift.board'>['vals']) => ({
  items: v.items.map(i => ({ ...i, how: ids.includes(i.targetId) ? '上车' as const : '先不定' as const }))
});
interface Refusing {
  <K extends OpName>(word: string, as: Id, type: K, p?: Payload<K>, set?: Change<K>): void;
  <K extends string>(word: string, ...a: Other<K>): void;
}
export const no: Refusing = (word: string, ...a: Any): void => {
  const r = (act as (...a: Any) => Outcome)(...a);
  ok(!r.ok, `${a[1]} 应该办不成`);
  has(errors(r), word);
};
export const fresh = (mode?: string | null, day?: Day) => {
  CB.store.reset();
  if (mode) CB.store.setSourceMode(mode);
  if (day) CB.store.advanceTo(day);
};
// 分工里加一行，返回新任务的编号
type Row = NonNullable<Payload<'work.split'>['rows']>[number];
export const part = (as: Id, d: Id, phase: Parameters<typeof data.pick.row>[1], pd: number, o: Partial<Row> = {}): Id => {
  const r = go(as, 'work.split', { demandId: d }, v => ({
    rows: [...v.rows.filter(q => q.id), F().row(d, phase, phase === '测试' ? 'gta' : 'gcl', pd, o)]
  }));
  ok(/^已向\S+派发 1 项任务，(等待组长回复|待)/.test(r.title), r.title);
  return newest('tasks', () => true).id;
};
/** 有编号的几张表 */
type Tables = Pick<
  State,
  'tasks'
    | 'targets'
    | 'contents'
    | 'demands'
    | 'needs'
    | 'shifts'
    | 'trains'
    | 'people'
    | 'groups'
    | 'applies'
    | 'diffs'
    | 'components'
    | 'versions'
    | 'others'
    | 'rounds'
>;
export const newest = <K extends keyof Tables>(o: K, f: (x: Tables[K][string]) => boolean): Tables[K][string] => {
  const x = (Object.values(st()[o]) as Tables[K][string][]).filter(f).pop();
  ok(x, `${o} 里没找到`);
  return x;
};
// 谁都不重复算：一个人一天里同一条任务只出现一次，合计等于各笔相加；组也一样
export const once = () => {
  const c = C();
  for (const [who, f] of [[st().people, c.pday], [st().groups, c.gday]] as const)
    for (const id in who)
      for (const d of c.cal.range(st().today, CB.base.addDays(st().today, 60))) {
        const x = f(id, d), ids = x.items.flatMap(i => i.taskId || []), sum = x.items.reduce((n, i) => n + i.ratio, 0);
        eq(new Set(ids).size, ids.length, `${id} ${d} 同一条任务算了两次`);
        eq(x.used, who === st().people ? sum : Math.round(sum), `${id} ${d} 合计不对`);   // 组的合计取整
      }
};
export const plans = () => J([
  list(st().targets).map(x => [x.id, x.plan, x.firstPlan, x.plans, x.merged, x.board, x.released]),
  list(st().tasks).map(x => [x.id, x.people, x.count, x.ratio, x.left, x.plan, x.state, x.segs]),
  st().calendar,
  list(st().people)
]);
/** 照主线重放一段，不逐条核对 */
export const quietly = (f: () => void): void => {
  replay = true;
  try {
    f();
  } finally {
    replay = false;
  }
};

/** 放在每份最后：这一份出现过的字没有坏句子 */
export const noBadText = () => t('这一份出现过的抽屉、预览、回执没有坏句子', () => eq([...badText.keys()].slice(0, 20), []));
