// 火车、班次、部件版本、排序和排期、合入、上车、发布、停用和迁移。都是 4 级。
import * as B from './base.ts';
import { meNow, stateNow } from './ctx.ts';
import { day, fill, flag, id as ref, list as many, map, must, num, obj, text, word } from './fields.ts';
import { def, type Args, type Source } from './registry.ts';
import { calc, calcFresh, carry, isOpen, keepsMerge, mergeOf, type Calc, type ShiftDates } from './calc.ts';
import { say, sayer, sp, type Say, type Tone } from './say.ts';
import { DRAFT_END, fullNo, linked, readNo, ver, type Read } from './source.ts';
import { V, act, assigner, btn, byRole, headsTold, levelOf, mgrs, notMine, runs, trainShort } from './act.ts';
import { blank, sent, shiftOpts, trainOpts, tryShift, tryShifts, withdraw } from './act-demand.ts';
import { askOf, work } from './act-work.ts';
import type {
  Cycle, Day, Demand, FieldError, Id, Link, Person, Run, Shift, ShiftMap, ShiftRule, State, Target, Task, Train, TrainRule
} from './types.ts';

type Err = FieldError | null;
type Maybe<T> = T | null | undefined;

type OfTrain = { trainId: Id };
type OfShift = { shiftId: Id };
const TR = (c: Calc, p: OfTrain) => c.s.trains[p.trainId],
  SH = (c: Calc, p: OfShift) => c.s.shifts[p.shiftId],
  tl = (id: Id): Link => ({ kind: 'target', id }),
  sl = (id: Id): Link => ({ kind: 'shift', id }),
  rl = (id: Id): Link => ({ kind: 'train', id });
const ONE = { trainId: must(ref('trains')) }, ON = { shiftId: must(ref('shifts')) };
// 一列火车的事归它的管理人办：这件事动到哪几列
const ofTrain = (c: Calc, p: OfTrain) => [p.trainId],
  ofShift = (c: Calc, p: { shiftId?: Id | null }) => [B.pick(c.s.shifts, p.shiftId)?.trainId],
  ofTargets = (c: Calc, ids: Id[]) => ids.map(i => c.s.targets[i].trainId);
// 新加的都得够 4 级、在职；原来就在的，等级后来变了也留着
const mgrErr = (c: Calc, ids: Maybe<Id[]>, was: Id[] = []): Err => (
  !ids ? null
    : !ids.some(i => levelOf(c.s.people[i]) >= 4) ? { field: 'managers', text: '请至少保留一名在职管理人（需 4 级及以上权限）' }
    : ids.some(i => !was.includes(i) && !(levelOf(c.s.people[i]) >= 4)) ? { field: 'managers', text: '管理人须为在职且具备 4 级及以上权限的人员，请重新选择' }
    : null
);
// 能当管理人的：4 级起、在职，开发经理排前面
const bosses = (c: Calc) => B.list(c.s.people)
  .filter(p => levelOf(p) >= 4)
  .map(p => ({ id: p.id, name: p.name, note: p.roles.join('、'), group: p.roles.includes('开发经理') ? '开发经理' : '其他可管理火车的人员' }))
  .sort(B.by(p => (p.group === '开发经理' ? 0 : 1)));
// 迁到别人管的列：到了由谁定班次
export const handOver = (s: State, me: Person | null, id: Id) => (
  notMine(s, me, id) ? sp(`迁移到${s.trains[id].name}后，由${mgrs(s, [id]).map(i => s.people[i].name).join('、') || '管理员指定的管理人'}确定班次`) : ''
);
const compOpts = (c: Calc) => B.list(c.s.components).map(k => ({
  id: k.id,
  name: k.name,
  project: k.project || '',
  usedBy: B.list(c.s.trains).filter(t => t.status !== '归档' && (t.components || []).includes(k.id)).map(t => t.name)
}));
const nextNo = (no: string) => no.replace(/(\d+)(?!.*\d)/, n => String(+n + 1));
const DUR = ['crowd', 'crowdDays', 'fixDays', 'testDays', 'testPd', 'lead'] as const;
const DAYS = { crowd: flag, crowdDays: num(0, 20), fixDays: num(0, 20), testDays: num(0, 20), testPd: num(0, 999), lead: num(0, 20) };
type Days = Args<typeof DAYS>;
const LAB = {
  release: '发布日',
  seal: '封版日',
  crowd: '众测',
  crowdDays: '众测天数',
  fixDays: '问题修复天数',
  testDays: '全量测试天数',
  testPd: '全量测试工作量',
  lead: '封版前就绪天数'
};

// 按周期给出从 from 起的 n 个发布日
const releases = (c: Calc, cycle: Cycle, from: Day, n: number): Day[] => {
  const cal = c.cal, out: Day[] = [];
  let y = +from.slice(0, 4), m = +from.slice(5, 7);
  if (cycle.kind === '手工') return [cal.upto(from)];
  if (cycle.kind === '跟随')
    return c.shiftsOf(cycle.trainId)
      .filter(k => k.kind === '常规')
      .map(k => cal.add(c.shift[k.id].release, cycle.offset || 0))
      .filter(d => d >= from)
      .slice(0, n);
  if (cycle.kind === '每几周') {
    let d = from;
    while (B.weekday(d) !== cycle.weekday) d = B.addDays(d, 1);
    for (; out.length < n; d = B.addDays(d, 7 * cycle.weeks)) out.push(cal.upto(d));
    return out;
  }
  for (let i = 0; i < 60 && out.length < n; i++) {
    const end = B.monthEnd(y, m), d = cal.upto(B.ymd(y, m, cycle.kind === '月底' ? end : Math.min(cycle.day, end)));
    if (d >= from) out.push(d);
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
};

// 接着最后一班往后排，从哪天找起。隔几周一班的要数满间隔：从原定的那个星期几往后数，遇节假日提前过、单独改过日期的都不带偏
const nextFrom = (c: Calc, cycle: Cycle, last: Shift): Day => {
  const release = c.shift[last.id].release;
  if (cycle.kind !== '每几周') return B.addDays(release, 3);
  let d = last.base;
  while (B.weekday(d) !== cycle.weekday) d = B.addDays(d, 1);
  do d = B.addDays(d, 7 * cycle.weeks); while (d <= release);
  return d;
};

// 工作日历以外没有节假日数据，日子算不准：班次不能排到那里去
const beyond = (c: Calc, day: Maybe<Day>) => !!day && day > c.s.calendar.range.to;
const calEnd = (c: Calc) => {
  const [y, m, d] = c.s.calendar.range.to.split('-').map(Number);
  return `工作日历到 ${y} 年 ${m} 月 ${d} 日为止`;
};
// 改了发布周期，还没封版、没单独改过日期的常规班次重新排
const reflow = (c: Calc, t: Train, cycle: Cycle) => {
  const mov = c.shiftsOf(t.id).filter(k => k.kind === '常规' && !k.released && c.shift[k.id].seal > c.today && !k.over.release),
    fixed = c.shiftsOf(t.id).filter(k => k.kind === '常规' && !mov.includes(k)).map(k => c.shift[k.id].release);
  const from = B.max(
    B.addDays(c.cal.add(c.today, 5), 0),
    fixed.filter(d => d <= (mov[0] ? c.shift[mov[0].id].release : c.today)).map(d => B.addDays(d, 1))
  );
  return releases(c, cycle, from!, mov.length).map((base, i) => ({ id: mov[i].id, base }));
};
const CYCLE = obj({
  kind: word('每月', '月底', '每几周', '跟随', '手工'),
  day: num(1, 31),
  weeks: num(1, 12),
  weekday: num(0, 6),
  trainId: ref('trains'),
  offset: num(-60, 60)
});
const RULE = { cycle: CYCLE, ...DAYS };
type Rule = Args<typeof RULE>;
/** 这一种周期要的几样都合用，才给出来；别的种类留下的格子不带 */
const cycleOf = (q: Rule['cycle'], selfId?: Id): Cycle | string => {
  if (!q || !q.kind) return '请选择发布周期';
  if (q.kind === '每月') return B.isNum(q.day, 1, 31) ? { kind: '每月', day: q.day } : '每月发布日须为 1～31';
  if (q.kind === '每几周')
    return B.isNum(q.weeks, 1, 12) && B.isNum(q.weekday, 1, 5)
      ? { kind: '每几周', weeks: q.weeks, weekday: q.weekday }
      : '请填写间隔周数（1～12）和发布日（周一至周五）';
  if (q.kind === '跟随')
    return q.trainId && q.trainId !== selfId
      ? { kind: '跟随', trainId: q.trainId, ...(q.offset === undefined || q.offset === null ? {} : { offset: q.offset }) }
      : '请选择要跟随的火车';
  return { kind: q.kind };
};
/** 周期不合用的是 null */
const goodCycle = (p: Rule, selfId?: Id) => {
  const q = cycleOf(p.cycle, selfId);
  return typeof q === 'string' ? null : q;
};
const ruleOf = (p: Rule, cycle: Cycle): TrainRule => ({
  cycle,
  crowd: !!p.crowd,
  crowdDays: p.crowdDays || 0,
  fixDays: p.fixDays || 0,
  testDays: p.testDays || 0,
  testPd: p.testPd || 0,
  lead: p.lead || 0
});
const ruleErr = (c: Calc, p: Rule, selfId?: Id): Err[] => {
  const q = p.cycle === undefined ? '' : cycleOf(p.cycle, selfId);
  return [q && typeof q === 'string' ? { field: 'cycle', text: q } : null, ...durErr(p)];
};
// 封版以后留的时间：火车和班次用同一套。班次上空着的跟火车走
function durErr(p: Days, may = false): Err[] {
  const out = (k: 'testDays' | 'testPd' | 'fixDays' | 'lead', n: number) => !(may && (p[k] ?? null) === null) && !B.isNum(p[k], 0, n);
  return [
    out('testDays', 20) ? { field: 'testDays', text: '全量测试天数须为 0～20 天' } : null,
    out('testPd', 999) ? { field: 'testPd', text: '全量测试工作量须为 0～999 人天' } : null,
    out('fixDays', 20) ? { field: 'fixDays', text: '问题修复天数须为 0～20 天' } : null,
    p.crowd && !B.isNum(p.crowdDays, 1, 20) ? { field: 'crowdDays', text: '众测天数须为 1～20 天；不安排众测时，请取消勾选' } : null,
    out('lead', 20) ? { field: 'lead', text: '封版前就绪天数须为 0～20 天' } : null
  ];
}
/** 只要这六样，火车规则里还有周期 */
const daysOf = (r: ShiftRule, o: Partial<ShiftRule> = {}): ShiftRule => ({
  crowd: o.crowd ?? r.crowd,
  crowdDays: o.crowdDays ?? r.crowdDays,
  fixDays: o.fixDays ?? r.fixDays,
  testDays: o.testDays ?? r.testDays,
  testPd: o.testPd ?? r.testPd,
  lead: o.lead ?? r.lead
});
const durText = (k: typeof DUR[number], a: number | boolean, b: number | boolean) => (
  k === 'crowd' ? (b ? '增加众测' : '取消众测') : `${LAB[k]} ${a || 0} → ${b || 0}${k === 'testPd' ? ' 人天' : ''}`
);
const CYCLES = [
  { id: '每月', name: '每月固定日期' },
  { id: '月底', name: '每月最后一个工作日' },
  { id: '每几周', name: '每隔数周' },
  { id: '跟随', name: '跟随其他火车' },
  { id: '手工', name: '手工安排' }
];
// 常用部件逐个的默认：要不要自动带进新班次、提前几天就绪
const PART_SET = map(obj({ skip: flag, lead: num(0, 20) }), ref('components'), 200);
type PartSet = Args<typeof SET>['parts'];
const SET = { parts: PART_SET };
/** 只留常用部件里、真的设过的 */
const partsOf = (ids: Id[], p: PartSet): NonNullable<Train['parts']> => Object.fromEntries(ids.flatMap(i => {
  const v = p?.[i], o: NonNullable<Train['parts']>[Id] = {};
  if (v?.skip) o.skip = true;
  if (B.isNum(v?.lead, 0, 20)) o.lead = v!.lead!;
  return Object.keys(o).length ? [[i, o]] : [];
}));
const setParts = (t: Train, p: PartSet) => {
  const o = partsOf(t.components, p);
  if (Object.keys(o).length) t.parts = o;
  else delete t.parts;
};
const partText = (s: State, id: Id, o: NonNullable<Train['parts']>[Id] | undefined) => [
  `${nameOf(s, id)}：${o?.skip ? '不自动带入新班次' : '自动带入新班次'}`,
  o?.lead === undefined ? '' : o.lead ? `封版前 ${o.lead} 个工作日就绪` : '封版当天就绪'
].filter(Boolean).join('，');
/** 新班次自动带出的部件 */
const usual = (t: Train): Id[] => t.components.filter(i => !t.parts?.[i]?.skip);
// 新建的班次照火车通常要的部件带，提前几天就绪先看火车上设的，再照上一班，版本空着
const bringOver = (x: Run, trainId: Id): ShiftMap[] => {
  const c = calcFresh(x.s), last = c.shiftsOf(trainId).filter(k => k.kind === '常规').pop();
  const t = x.s.trains[trainId];
  return usual(t).map(
    i => ({ componentId: i, versionId: null, lead: t.parts?.[i]?.lead ?? last?.maps.find(m => m.componentId === i)?.lead ?? null })
  );
};
const newShift = (x: Run, trainId: Id, no: string, base: Day, o: Partial<Shift> = {}): Id => {
  const id = `${trainId}-${no}`;
  x.s.shifts[id] = {
    id, trainId, no,
    kind: '常规',
    base,
    over: {},
    maps: bringOver(x, trainId),
    repairOf: null,
    full: [],
    released: null,
    ...o
  };
  return id;
};
const sameNo = (c: Calc, trainId: Id, no: string, self?: Id | null) => B.list(c.s.shifts).some(
  k => k.trainId === trainId && k.no === no.trim() && k.id !== self
);

const TRAIN = {
  ...RULE,
  name: fill(text(), '请填写火车名称'),
  cycle: fill(CYCLE, '请选择发布周期'),
  /** 先只建火车，班次以后再加。没带的照旧，一起建 */
  later: flag,
  firstNo: text(),
  firstOn: day,
  count: num(1, 24),
  managers: many(ref('people'), 50),
  components: many(ref('components')),
  parts: PART_SET
};
type NewTrain = Args<typeof TRAIN>;
export const trainAdd = def('train.add', {
  in: TRAIN,
  name: '新建火车',
  need: 4,
  form: (c, p, S, me) => {
    const v = Object.assign(
      {
        name: '',
        cycle: { kind: '每月' as const, day: 25 } as Rule['cycle'],
        later: false,
        firstNo: '1.0',
        firstOn: null as Day | null,
        count: 4,
        crowd: true,
        crowdDays: 3,
        fixDays: 1,
        testDays: 3,
        testPd: 9,
        lead: 0,
        managers: me && levelOf(me) >= 4 ? [me.id] : [],
        components: [],
        parts: {}
      },
      p
    );
    if (!v.firstOn) v.firstOn = c.today;
    return {
      vals: v,
      opts: {
        skipText: v.later ? '' : skipText(c, v),
        people: bosses(c),
        components: compOpts(c),
        cycles: CYCLES,
        trains: B.list(c.s.trains).filter(t => t.status !== '归档').map(t => ({ id: t.id, name: t.name })),
        preview: v.later ? [] : dates(c, v)
      }
    };
  },
  check: (c, p) => ({
    errors: [
      V.text(p.name, 'name', '请填写火车名称', 20),
      B.list(c.s.trains).some(t => t.name === (p.name || '').trim()) ? { field: 'name', text: '已有同名火车，请更换名称' } : null,
      ...(p.later ? [] : [
        V.text(p.firstNo, 'firstNo', '请填写首个班次号，例如 1.0', 20),
        V.date(p.firstOn, 'firstOn', '请选择首个班次的预计发布日期'),
        B.isNum(p.count, 1, 24) ? null : { field: 'count', text: '班次数量须为 1～24 个' },
        countFar(c, p)
      ]),
      mgrErr(c, p.managers),
      ...ruleErr(c, p)
    ]
  }),
  run: x => {
    // 一共七种颜色，用完了轮着来
    const p = x.p, id = x.id('tr'), used = B.list(x.s.trains).map(t => t.color);
    let color = 1;
    while (used.includes(color)) color++;
    if (color > 7) color = used.length % 7 + 1;
    const name = p.name.trim(), by = x.me!.id, cycle = goodCycle(p)!;   // 检查过了，一定合用
    x.s.trains[id] = {
      id, name,
      short: trainShort(x.s, name),
      color,
      status: '运行',
      managers: p.managers && p.managers.length ? p.managers.slice() : [by],
      components: B.uniq(p.components || []),
      rule: ruleOf(p, cycle),
      on: x.today,
      by
    };
    setParts(x.s.trains[id], p.parts);
    let no = (p.firstNo || '').trim();
    if (!p.later) for (const d of inTime(x.c, x.s.trains[id].rule, p.firstOn!, p.count || 1)) {
      newShift(x, id, no, d);
      no = nextNo(no);
    }
    x.newId = id;
    x.link = rl(id);
    x.title = `已新建火车：${name}`;
    if (p.later) {
      x.line('尚无班次。需要时可批量新增，也可逐个新增');
      if (x.s.trains[id].managers.includes(by)) x.act = { label: '批量新增班次', to: { type: 'shift.many', payload: { trainId: id } } };
    }
    if (!p.later) x.after((c, S) => {
      const a = c.shiftsOf(id);
      x.line(`生成 ${a.length} 个班次。首个班次 ${a[0].no} 于 ${S.date(c.shift[a[0].id].seal)}封版、${S.date(c.shift[a[0].id].release)}发布`);
    });
    if (!p.later) x.after((c, S) => {
      const k = c.shiftsOf(id)[0],
        who = x.s.trains[id].managers.includes(by) ? by : x.s.trains[id].managers[0],
        text = S.sp(`为 ${S.shift(k.id)}选择部件版本`);
      x.also.push({ personId: who, name: S.person(who), text, say: S.sp(`${S.person(who)}需${text}`) });
      if (who === by) x.act = { label: '选择部件版本', to: { type: 'version.map', payload: { shiftId: k.id } } };
    });
    x.log('train', id, `新建火车“${name}”`);
    x.tell([...byRole(x.s, '产品'), ...byRole(x.s, '测试经理'), ...byRole(x.s, 'SE 组长')], `已新建火车：${name}`, rl(id));
  },
});
// 从哪天起排：封版日已经过了的那几班来不及，从后面的排起
const inTime = (c: Calc, r: TrainRule, from: Day, n: number) => (
  r.cycle.kind === '手工'
    ? releases(c, r.cycle, from, 1)
    : releases(c, r.cycle, from, n + 3).filter(d => calcDates(c, r, d).seal >= c.today).slice(0, n)
);
const skipText = (c: Calc, v: NewTrain) => {
  const q = goodCycle(v);
  if (!q || !v.firstOn) return '';
  const all = releases(c, q, v.firstOn, 1)[0], on = inTime(c, ruleOf(v, q), v.firstOn, 1)[0];
  return all && on && all !== on ? sp(`${say.date(all)}发布的班次已过封版日，首个班次从 ${say.date(on)}开始`) : '';
};
// 抽屉里边填边看各班日子
const dates = (c: Calc, v: NewTrain) => {
  const q = goodCycle(v);
  if (!q || !v.firstOn || ruleErr(c, v).some(Boolean)) return [];
  let no = v.firstNo || '1.0';
  const rule = ruleOf(v, q);
  return inTime(c, rule, v.firstOn, Math.min(v.count || 4, 12)).map(d => {
    const o = { no, ...calcDates(c, rule, d) };
    no = nextNo(no);
    return o;
  });
};
/** 照这套规则，发布日是 release 的一班各是哪几天。calc 只认存着的火车，所以临时放一列，算完就拿走 */
const calcDates = (c: Calc, rule: TrainRule, release: Day, over: Shift['over'] = {}): ShiftDates => {
  const trainId = '__t', s = c.s;
  s.trains[trainId] = { id: trainId, name: '', short: '', color: 0, status: '运行', managers: [], components: [], rule, on: c.today, by: '' };
  try {
    return c.dates({ id: '', trainId, no: '', kind: '常规', base: release, over, maps: [], repairOf: null, full: [], released: null });
  } finally {
    delete s.trains[trainId];
  }
};

// 和现在一样的不算改
const newCycle = (p: Rule, t: Train) => {
  const q = p.cycle ? goodCycle(p, t.id) : null;
  return q && JSON.stringify(q) !== JSON.stringify(cycleOf(t.rule.cycle)) ? q : null;
};
const cycleFar = (c: Calc, p: Rule & OfTrain): Err => {
  const t = TR(c, p), q = newCycle(p, t);
  if (!q || ruleErr(c, p, t.id).some(Boolean)) return null;
  const n = reflow(c, t, q).filter(k => beyond(c, k.base)).length;
  return n ? { field: 'cycle', text: `按此周期，有 ${n} 个班次超出工作日历。${calEnd(c)}，请先更新工作日历，或调整周期` } : null;
};
// 新建时一次排几班：超出日历的说清最多能排几班
const countFar = (c: Calc, p: NewTrain): Err => {
  const q = goodCycle(p);
  if (!q || !p.firstOn || !B.isNum(p.count, 1, 24) || ruleErr(c, p).some(Boolean)) return null;
  if (beyond(c, p.firstOn)) return { field: 'firstOn', text: `${calEnd(c)}，请先更新工作日历，或选择更早的日期` };
  const l = inTime(c, ruleOf(p, q), p.firstOn, p.count), n = l.filter(d => !beyond(c, d)).length;
  return n === l.length ? null : { field: 'count', text: `${calEnd(c)}，${n ? `最多可生成 ${n} 个班次` : '无法生成班次'}。如需更多，请先更新工作日历` };
};
export const trainEdit = def('train.edit', {
  in: { ...ONE, ...RULE, name: fill(text(), '请填写火车名称'), managers: many(ref('people'), 50) },
  name: '编辑火车',
  need: 4,
  train: ofTrain,
  gate: (c, p) => (TR(c, p).status === '归档' ? '火车已归档，请先恢复再编辑' : null),
  form: (c, p) => {
    const t = TR(c, p);
    return {
      title: `编辑火车：${t.name}`,
      now: ['保存后，尚未封版且未单独调整的班次将同步更新。已有计划保留原日期记录'],
      vals: { name: t.name, managers: t.managers.slice(), ...B.clone(t.rule) },
      opts: {
        people: bosses(c),
        cycles: CYCLES,
        trains: B.list(c.s.trains).filter(k => k.id !== t.id && k.status !== '归档').map(k => ({ id: k.id, name: k.name }))
      }
    };
  },
  check: (c, p) => ({
    errors: [
      cycleFar(c, p),
      V.text(p.name, 'name', '请填写火车名称', 20),
      B.list(c.s.trains).some(t => t.id !== p.trainId && t.name === (p.name || '').trim()) ? { field: 'name', text: '已有同名火车，请更换名称' } : null,
      mgrErr(c, p.managers, TR(c, p).managers),
      ...ruleErr(c, p, p.trainId)
    ]
  }),
  run: x => {
    const t = x.s.trains[x.p.trainId], p = x.p, ch: string[] = [], ids = p.managers;
    if (p.name.trim() !== t.name) {
      ch.push(`名称改为“${p.name.trim()}”`);
      t.name = p.name.trim();
      t.short = trainShort(x.s, t.name, t.id);
    }
    if (ids && JSON.stringify(ids.slice().sort()) !== JSON.stringify(t.managers.slice().sort())) {
      const was = t.managers,
        add = ids.filter(i => !was.includes(i)),
        cut = was.filter(i => !ids.includes(i)),
        nm = (l: Id[]) => x.S.people(l);
      t.managers = B.uniq(ids);
      ch.push([add.length && `新增管理人${nm(add)}`, cut.length && `移除管理人${nm(cut)}`].filter(Boolean).join('，'));
      for (const i of add) {
        const with1 = t.managers.filter(k => k !== i);
        x.tell(i, with1.length ? `管理人已变更：你已成为${t.name}的管理人，与${nm(with1)}共同管理` : `管理人已变更：你已成为${t.name}的管理人`, rl(t.id));
      }
      x.tell(cut, `管理人已变更：你已不再担任${t.name}的管理人`, rl(t.id));
    }
    const old = x.c.shiftsOf(t.id).filter(k => k.released || x.c.shift[k.id].seal <= x.today).map(k => x.s.shifts[k.id]);
    // 封过版、发过的班次照原来的
    for (const k of DUR) {
      const v = p[k];
      if (v === undefined || v === null || v === t.rule[k]) continue;
      for (const h of old) if ((h.over[k] ?? null) === null) put(h.over, k, t.rule[k]);
      ch.push(durText(k, t.rule[k], v));
      put(t.rule, k, v);
    }
    const cycle = newCycle(p, x.c.s.trains[t.id]);
    if (cycle) {
      t.rule.cycle = cycle;
      ch.push('调整发布周期');
      for (const k of reflow(x.c, x.c.s.trains[t.id], cycle)) x.s.shifts[k.id].base = k.base;
    }
    x.title = ch.length ? `已编辑火车：${t.name}` : '内容未变化';
    x.link = rl(t.id);
    if (ch.length) {
      x.line(ch.join('，'));
      x.log('train', t.id, `编辑火车：${ch.join('，')}`);
      shiftLines(x, x.c.shiftsOf(t.id).map(k => k.id));
    }
  },
});
const put = <K extends keyof ShiftRule>(o: Partial<ShiftRule>, k: K, v: ShiftRule[K]) => { o[k] = v; };
export const shiftLines = (x: Run, ids: Id[], more: Id[] = []) => {
  x.after((c, S) => {
    for (const id of ids) {
      const a = x.c.shift[id], b = c.shift[id];
      if (a && (a.seal !== b.seal || a.release !== b.release))
        x.line(
          `${S.no(id)}：${a.seal !== b.seal ? `封版 ${S.date(a.seal)} → ${S.date(b.seal)}` : ''}${a.seal !== b.seal && a.release !== b.release ? '，' : ''}${a.release !== b.release ? `发布 ${S.date(a.release)} → ${S.date(b.release)}` : ''}`
        );
    }
  });
  tellDates(x, ids, more);
};
// 班次的日子变了，被碰到的人都要知道：排进来的目标的提出人、没做完任务的负责人，和原来就参加全量测试的人。more：这个操作另外要告诉谁
export const tellDates = (x: Run, ids: Id[], more: Id[] = []) => x.after((c, S) => {
  for (const id of ids) {
    const a = x.c.shift[id], b = c.shift[id], k = x.s.shifts[id];
    if (!a || !b || k.released || k.off) continue;
    const at = sl(id), ts = B.list(x.s.targets).filter(t => t.plan === id && x.c.live(t));
    if (a.seal !== b.seal || a.release !== b.release)
      x.tell(
        [
          ...ts.map(t => x.c.demandOf(t.id).by),
          ...B.list(x.s.tasks).filter(q => isOpen(q) && q.serves.some(i => ts.some(t => t.id === i))).map(q => q.ownerId),
          ...more
        ],
        `班次日期已调整：${x.S.shift(id)}改为 ${x.S.date(b.seal)}封版、${x.S.date(b.release)}发布`,
        at
      );
    if (a.testFrom !== b.testFrom || a.testTo !== b.testTo) {
      const crew = (l: Shift['full']) => l.flatMap(r => r.people.map(q => q.id)), was = crew(x.c.s.shifts[id].full);
      x.tell(
        crew(k.full).filter(i => was.includes(i)),
        `全量测试日期已调整：${x.S.shift(id)}${b.testFrom ? `，${x.S.range(b.testFrom, b.testTo || b.testFrom)}` : '不再安排全量测试'}`,
        at
      );
    }
  }
});

/* ---------- 关注哪些部件、部件清单 ---------- */
const nameOf = (s: State, id: Id) => B.pick(s.components, id)?.name || id;
// 从这一班去掉一个部件，会碰到谁：这一班的目标里，还有没做完的任务在用它
const usedIn = (c: Calc, shiftId: Id, compId: Id) => {
  const ts = B.list(c.s.targets).filter(t => c.live(t) && c.wantShift(t.id).shiftId === shiftId),
    ks = B.list(c.s.tasks).filter(k => isOpen(k) && k.componentId === compId && k.serves.some(i => ts.some(t => t.id === i)));
  return {
    component: nameOf(c.s, compId),
    works: ks.length,
    targets: B.uniq(ks.flatMap(k => k.serves)).filter(i => ts.some(t => t.id === i)).map(i => sayer(c).target(i))
  };
};
const scopeRow = (c: Calc, S: Say, k: Shift, want: Id[]) => {
  const has = k.maps.map(m => m.componentId),
    add = want.filter(i => !has.includes(i)),
    cut = has.filter(i => !want.includes(i)),
    drop = cut.map(i => usedIn(c, k.id, i));
  return {
    id: k.id,
    name: S.shift(k.id),
    seal: c.shift[k.id].seal,
    add: add.map(i => nameOf(c.s, i)),
    drop,
    text: S.sp(
      [
        add.length && `添加${add.map(i => nameOf(c.s, i)).join('、')}，版本待选择`,
        ...cut.map((i, n) => {
          const v = work.verOf(c.s, k.id, i);
          return `移除${nameOf(c.s, i)}${v ? `（当前版本 ${c.s.versions[v].no}）` : ''}${drop[n].works ? `。相关的 ${drop[n].works} 项任务保留，但不再按该班次计算截止日` : ''}`;
        })
      ]
        .filter(Boolean)
        .join('；')
        || '无变化'
    )
  };
};
/** 同步到一班时带哪些：不自动带入的，这一班已经有的才留着 */
const wantOf = (k: Shift, l: Id[], parts: PartSet): Id[] => l.filter(i => !parts?.[i]?.skip || k.maps.some(m => m.componentId === i));
export const trainScope = def('train.scope', {
  in: { ...ONE, components: fill(many(ref('components')), '请选择部件'), shiftIds: many(ref('shifts')), parts: PART_SET },
  name: '调整常用部件',
  need: 4,
  train: ofTrain,
  gate: (c, p) => (TR(c, p).status === '归档' ? '火车已归档，请先恢复再编辑' : null),
  form: (c, p, S) => {
    const t = TR(c, p), want = p.components || t.components;
    return {
      title: `调整常用部件：${t.name}`,
      now: ['仅影响后续新建的班次。如需同步调整已有班次，请在下方勾选'],
      vals: { components: want.slice(), shiftIds: p.shiftIds || [], parts: p.parts || B.clone(t.parts || {}) },
      opts: { components: compOpts(c), shifts: c.shiftsOf(t.id).filter(k => !k.released).map(k => scopeRow(c, S, k, wantOf(k, want, p.parts || t.parts))) }
    };
  },
  check: (c, p, S) => {
    const t = TR(c, p), l = p.components || [], ks = (p.shiftIds || []).map(i => c.s.shifts[i]), parts = p.parts || t.parts,
      same = JSON.stringify(partsOf(l.toSorted(), parts)) === JSON.stringify(partsOf(t.components.toSorted(), t.parts));
    return {
      errors: [
        !p.components ? { field: 'components', text: '请选择部件' } : null,
        ks.some(k => k.trainId !== t.id || k.released) ? { field: 'shiftIds', text: '仅可选择该火车尚未发布的班次' } : null,
        same && l.slice().sort().join() === t.components.slice().sort().join() && !ks.some(k => scopeRow(c, S, k, wantOf(k, l, parts)).text !== '无变化')
          ? { field: 'components', text: '内容未变化，无需保存' }
          : null
      ],
      warnings: ks.flatMap(k => scopeRow(c, S, k, wantOf(k, l, parts))
        .drop.filter(d => d.works)
        .map(d => `${S.shift(k.id)}移除${d.component}后，相关的 ${d.works} 项任务仍保留（交付目标：${S.join(d.targets, 2)}）`))
    };
  },
  // 哪些不跟着变
  extra: (c, p, S) => {
    const t = TR(c, p),
      want = p.components || [],
      ch = [...t.components.filter(i => !want.includes(i)), ...want.filter(i => !t.components.includes(i))];
    return {
      keep: [
        ...c.shiftsOf(t.id).filter(k => k.released).slice(-1).map(k => `已发布的 ${S.shift(k.id)}`),
        ...c.shiftsOf(t.id)
          .filter(k => !k.released && !(p.shiftIds || []).includes(k.id) && scopeRow(c, S, k, wantOf(k, want, p.parts || t.parts)).text !== '无变化')
          .slice(0, 1)
          .map(() => '未勾选的班次'),
        ...ch.flatMap(i => B.list(c.s.trains)
          .filter(k => k.id !== t.id && k.status !== '归档' && k.components.includes(i))
          .map(k => `${k.name}的常用部件 ${nameOf(c.s, i)}`))
      ].map(S.sp)
    };
  },
  run: x => {
    const p = x.p,
      t = x.s.trains[p.trainId],
      was = t.components,
      add = p.components.filter(i => !was.includes(i)),
      cut = was.filter(i => !p.components.includes(i)),
      nm = (l: Id[]) => l.map(i => nameOf(x.s, i)).join('、');
    const had = t.parts || {};
    t.components = B.uniq(p.components);
    setParts(t, p.parts || had);
    x.title = `已调整常用部件：${t.name}，共 ${t.components.length} 个`;
    x.link = rl(t.id);
    const ch = [add.length && `添加${nm(add)}`, cut.length && `移除${nm(cut)}`].filter(Boolean).join('，');
    if (ch) x.line(ch);
    // 自动带入、提前天数改了的
    const now = t.components.filter(i => JSON.stringify(t.parts?.[i] || {}) !== JSON.stringify(had[i] || {})).map(i => partText(x.s, i, t.parts?.[i]));
    for (const w of now) x.line(w);
    for (const id of p.shiftIds || []) {
      const k = x.s.shifts[id], want = wantOf(k, t.components, t.parts), r = scopeRow(x.c, x.S, x.c.s.shifts[id], want);
      k.maps = want.map(i => k.maps.find(m => m.componentId === i) || { componentId: i, versionId: null, lead: t.parts?.[i]?.lead ?? null });
      x.line(`${x.S.shift(id)}：${r.text}`);
      x.log('shift', id, `调整 ${k.no} 的部件：${r.text}`);
    }
    if (!(p.shiftIds || []).length) x.line('已有班次未作调整', 9);
    const said = [ch, ...now].filter(Boolean).join('；');
    x.log('train', t.id, `调整常用部件${said ? `：${said}` : ''}`);
  },
});

/* ---------- 在途目标：保留、迁移、撤出 ---------- */
const flying = (c: Calc, trainId: Id) => B.list(c.s.targets).filter(t => t.trainId === trainId && !t.released && !t.withdrawn);

// 一批里同一个目标出现两次：后一条会盖掉前一条，迁移还会多建一个
const isTwice = <T extends { targetId: Id }>(items: T[], i: T) => items.find(k => k.targetId === i.targetId) !== i;
const TWICE = '该交付目标重复提交，请刷新页面后重试';
const HOW = word('迁移', '撤出', '保留');
const MOVE = {
  ...ONE,
  toTrainId: ref('trains'),
  /** 大家都迁到这一班；一项里自己写了的照自己的 */
  toShiftId: ref('shifts'),
  items: many(obj({ targetId: must(ref('targets')), how: HOW, shiftId: ref('shifts') }))
};
type Move = Args<typeof MOVE>;
type MoveItem = NonNullable<Move['items']>[number];
const moveErr = (c: Calc, p: Move, S: Say, me: Person | null): Err[] => (p.items || []).map((i, _, all) => {
  const t = c.s.targets[i.targetId], f = `items.${i.targetId}`;
  if (t.trainId !== p.trainId) return { field: f, text: '该交付目标不属于这列火车' };
  if (isTwice(all, i)) return { field: f, text: TWICE };
  if (t.withdrawn) return { field: f, text: `${S.target(t.id)}已撤出，不能再迁移、保留或撤出` };
  if (i.how === '撤出' && t.board) return { field: f, text: `${S.target(t.id)}已上车，只能选择“保留”` };
  if (i.how !== '迁移') return null;
  if (t.board) return { field: f, text: `${S.target(t.id)}已上车，只能选择“保留”` };
  const to = B.pick(c.s.trains, p.toTrainId);
  if (!to || to.id === p.trainId || to.status !== '运行') return { field: 'toTrainId', text: '请选择一列运行中的火车' };
  if (c.targetsOf(t.contentId).some(k => k.trainId === to.id && !k.withdrawn))
    return { field: f, text: `“${S.content(t.contentId)}”在${to.name}已有交付目标，请选择“保留”或“撤出”` };
  const sh = i.shiftId === undefined ? p.toShiftId : i.shiftId;
  if (!sh) return null;
  const other = notMine(c.s, me, to.id);
  if (other) return { field: 'toShiftId', text: `${other}。可先迁移，由该火车的管理人确定班次` };
  const k = c.s.shifts[sh];
  return k.trainId !== to.id ? { field: f, text: `请选择${to.name}的班次` }
    : k.off ? { field: f, text: `${S.shift(sh)}不发车，请选择其他班次` }
    : k.released || c.shift[sh].seal < c.today ? { field: f, text: `${S.shift(sh)}已封版，请选择后续班次` }
    : null;
});
// 停用要逐个定去留：清单里没有的（多半是打开以后别人新加的）拦下来，不然留在停用的火车上没人管。已上车的只能保留，不用选。整个没带清单的不拦，回执里写还剩几个
const stopErr = (c: Calc, p: Move, S: Say, me: Person | null): Err[] => {
  const rest = p.items ? flying(c, p.trainId).filter(t => !t.board && !p.items!.some(i => i.targetId === t.id)) : [];
  return [
    ...moveErr(c, p, S, me),
    rest.length ? {
      field: `items.${rest[0].id}`,
      text: `“${S.join(B.uniq(rest.map(t => S.content(t.contentId))), 2)}”尚未处理，可能是打开本页后新增的，请选择迁移、保留或撤出`
    } : null
  ];
};
const verWarn = (c: Calc, p: Move, S: Say) => (p.items || []).filter(i => i.how === '迁移').flatMap(i => {
  const sh = i.shiftId === undefined ? p.toShiftId : i.shiftId;
  if (!sh) return [];
  const se = byRole(c.s, 'SE')[0];
  return S.stale(i.targetId, sh).map(t => `${t}，请${se ? S.person(se) : ' SE '}在 DevOps 中调整`);
});
// 产品只指定了旧火车的班次：换了车不再有效，连同今天看到的发布日期进历史，等产品重新确认。写的是日期的不动。返回失效的那条
const dropExpect = (x: Run, t: Target): { shiftId: Id } | null => {
  const e = t.expect;
  if (!e || !e.shiftId) return null;
  t.expects.push({ ...e, date: x.c.shift[e.shiftId].release, moved: x.today });
  t.expect = null;
  t.agreedOn = null;
  return { shiftId: e.shiftId };
};
const move = (x: Run<Move>) => {
  const p = x.p, n = { 迁移: 0, 撤出: 0, 保留: 0 }, stale: Id[] = [];
  for (const i of p.items || []) {
    const t = x.s.targets[i.targetId], how = i.how || '保留', name = x.S.target(t.id), d = x.c.demandOf(t.id);
    n[how]++;
    if (how === '撤出') {
      withdraw(x, t, x.reason);
      continue;
    }
    if (how !== '迁移' || !p.toTrainId) continue;
    const sh = i.shiftId === undefined ? p.toShiftId : i.shiftId, was = t.plan;
    (t.moves = t.moves || []).push({ from: t.trainId, to: p.toTrainId, plan: was, on: x.today, by: x.me!.id, reason: x.reason });
    t.trainId = p.toTrainId;
    if (t.merged) {
      t.merged = null;
      x.line(`${name}：代码须重新合入${x.s.trains[p.toTrainId].name}`);
    }
    setOne(x, t, sh || null);
    const old = dropExpect(x, t);
    if (old) stale.push(t.id);
    x.line(`${name}：计划由${was ? x.S.shift(was) : '未排期'}改为${sh ? x.S.shift(sh) : `${x.s.trains[p.toTrainId].name}，班次待定`}`, 1);
    x.log(
      'target', t.id,
      `迁移至${sh ? x.S.shift(sh) : `${x.s.trains[p.toTrainId].name}（班次待定）`}：${name}，${was ? `原计划 ${x.s.shifts[was].no}` : '原未排期'}${old ? `，原期望 ${x.S.shift(old.shiftId, 'date')}待重新确认` : ''}`,
      { demandId: d.id }
    );
    x.tell(
      [d.by],
      `交付目标已迁移：${name}迁移至${sh ? x.S.shift(sh) : x.s.trains[p.toTrainId].name}${old ? `。原期望 ${x.S.shift(old.shiftId, 'date')}不再有效，请重新确认` : ''}`,
      tl(t.id),
      old ? `重新确认“${x.S.content(t.contentId)}”的交付期望` : undefined
    );
    if (!sh) x.tell(mgrs(x.s, [p.toTrainId]), `交付目标待排期：${name}已迁移至${x.s.trains[p.toTrainId].name}`, tl(t.id), `为“${name}”排期`);
    for (const g of B.uniq(x.c.work(t.id).filter(isOpen).map(k => k.groupId)))
      x.tell(headsTold(x.s, g), `交付目标已迁移：${name}迁移至${x.s.trains[p.toTrainId].name}，请核对任务安排`, tl(t.id));
  }
  const left = p.items ? 0 : flying(x.c, p.trainId).length;
  x.line(
    [n.迁移 && `迁移 ${n.迁移} 个`, n.保留 && `保留 ${n.保留} 个`, n.撤出 && `撤出 ${n.撤出} 个`].filter(Boolean).join('，')
      || (left ? `仍有 ${left} 个未发布目标保留在当前火车` : '暂无未发布目标')
  );
  if (stale.length) x.line(`${stale.length} 个目标的原期望为旧火车的班次，迁移后不再有效，须由提出人重新确认`);
  if (n.迁移) x.line('首次计划、调整记录、已投入人力和发布记录均保留', 9);
};
const defItems = (c: Calc, trainId: Id, toTrainId: Maybe<Id>): MoveItem[] => flying(c, trainId).map(t => ({
  targetId: t.id,
  how: t.board || !toTrainId || c.targetsOf(t.contentId).some(k => k.trainId === toTrainId && !k.withdrawn) ? '保留' : '迁移'
}));
// 默认迁到都赶得上的第一班；前面的为什么不行也说一句。还估不出哪天好的不参与，全都估不出就放离原计划最近的一班
const bestShift = (c: Calc, to: Id, items: MoveItem[]): { id?: Id; why?: string } => {
  const S = sayer(c),
    ids = items.filter(i => i.how === '迁移').map(i => i.targetId),
    l = shiftOpts(c, to).filter(k => k.kind === '常规'),
    work = (i: Id) => c.work(i).filter(isOpen),
    sure = ids.filter(i => c.codeIn(c.s.targets[i]) || (c.split(i) && work(i).every(k => c.task[k.id].end))),
    dim = ids.filter(i => !sure.includes(i)),
    names = (a: Id[]) => S.join(B.uniq(a.map(i => S.content(c.s.targets[i].contentId))), 2);
  const dimText = dim.length
    ? `${names(dim)}${S.bare(...dim) || (dim.some(i => work(i).some(k => S.hand(k).code === '等接单')) ? '尚有组未回复' : '完成日期暂无法估算')}`
    : '',
    was = B.max(ids.flatMap(i => c.s.targets[i].plan || []).map(i => c.shift[i].release));
  if (l.length && dim.length && !sure.length) {
    const near = l.find(k => !was || k.release >= was) || l[l.length - 1];
    return { id: near.id, why: S.sp(`${dimText}，暂选${was ? '离原计划最近的' : '最近的'} ${near.short}`) };
  }
  const ok = (k: { id: Id }) => sure.every(i => tryShift(c, i, k.id).fits), hit = l.find(ok) || l[l.length - 1];
  if (!hit) return {};
  const no = l.slice(0, l.indexOf(hit)).pop(), bad = no ? sure.filter(i => !tryShift(c, i, no.id).fits) : [];
  return {
    id: hit.id,
    why: S.sp(
      !ids.length ? ''
        : !l.some(ok) ? `后续班次均无法使全部目标按期，暂选最后一个班次 ${hit.short}`
        : no ? `${no.short} 于 ${S.date(no.seal)}封版，${names(bad)}预计延期，最早可选 ${hit.short}`
        : `最近的班次 ${hit.short} 预计按期`
    )
      + (ids.length && dim.length ? S.sp(`。${dimText}，未计入估算`) : '')
  };
};
const moveForm = (c: Calc, p: Move, stop: boolean, me: Person | null) => {
  const S = sayer(c),
    t = TR(c, p),
    to = p.toTrainId
      || B.list(c.s.trains).filter(k => k.id !== t.id && k.status === '运行').sort(B.by(k => (notMine(c.s, me, k.id) ? 1 : 0)))[0]?.id
      || null,
    its = p.items || defItems(c, t.id, to),
    other = to ? notMine(c.s, me, to) : '',
    best = to && !other ? bestShift(c, to, its) : {},
    toS = other ? null : p.toShiftId || best.id || null,
    f = flying(c, t.id);
  return {
    title: `${stop ? '停用' : '批量迁移'}：${t.name}`,
    now: [
      f.length
        ? `未发布目标 ${f.length} 个：${Object.entries(f.reduce<Record<string, number>>((m, k) => { const w = S.step(k.id).word; m[w] = (m[w] || 0) + 1; return m; }, {})).map(([k, v]) => `${k.replace('已完成，', '')} ${v} 个`).join('、')}`
        : '暂无未发布目标',
      stop ? '停用后不再接收新的交付目标，保留的目标可继续完成' : null
    ],
    vals: { toTrainId: to, toShiftId: toS, items: its, reason: '' },
    opts: {
      why: other ? `${other}。可先迁移，由该火车的管理人确定班次` : !p.toShiftId || p.toShiftId === best.id ? best.why || '' : '',
      trains: trainOpts(c).filter(k => k.id !== t.id).map(
        k => ({ ...k, mine: !notMine(c.s, me, k.id), managersText: S.people(mgrs(c.s, [k.id])) })
      ),
      hand: to ? handOver(c.s, me, to) : '',
      shifts: to && !other ? moveShifts(c, to, p.items || defItems(c, t.id, to)) : []
    }
  };
};

// 迁到哪一班：把要迁的每一个都换过去试一遍，再合成一句
export const moveShifts = (c: Calc, toTrainId: Id, items: MoveItem[]) => {
  const ids = items.filter(i => i.how === '迁移').map(i => i.targetId);
  return shiftOpts(c, toTrainId).map(k => {
    const r = ids.map(id => tryShift(c, id, k.id)),
      n = (t: Tone) => r.filter(q => q.tone === t).length,
      some = (t: Tone, w: string) => ({
        hint: n(t) === r.length ? `${r.length} 个目标${r.length > 1 ? '均' : ''}${w}` : `${r.length} 个目标中 ${n(t)} 个${w}`,
        tone: t
      });
    return Object.assign(
      {},
      k,
      r.length < 2 ? r[0] || { hint: '', tone: 'idle' as const }
        : n('bad') ? some('bad', '预计延期')
        : n('warn') ? some('warn', '需关注')
        : n('idle') ? some('idle', ids.some((i, x) => r[x].tone === 'idle' && sent(c, i)) ? '待确认能否按期' : '暂无法估算')
        : some('ok', '预计按期')
    );
  });
};
export const trainStop = def('train.stop', {
  in: MOVE,
  name: '停用',
  need: 4,
  train: ofTrain,
  gate: (c, p) => (TR(c, p).status === '运行' ? null : `当前状态为“${TR(c, p).status}”，不能停用`),
  form: (c, p, S, me) => moveForm(c, p, true, me),
  check: (c, p, S, me) => ({
    errors: stopErr(c, p, S, me),
    warnings: stopErr(c, p, S, me).some(Boolean) ? [] : verWarn(c, p, S),
    needReason: '请填写停用原因'
  }),
  run: x => {
    const t = x.s.trains[x.p.trainId];
    t.status = '停用';
    t.stoppedOn = x.today;
    x.title = `已停用：${t.name}，不再接收新的交付目标`;
    x.link = rl(t.id);
    x.log('train', t.id, `停用“${t.name}”`);
    move(x);
    x.tell(byRole(x.s, '产品'), `火车已停用：${t.name}，不再接收新的交付目标`, rl(t.id));
  }
});
export const targetMigrate = def('target.migrate', {
  in: MOVE,
  name: '批量迁移',
  need: 4,
  train: ofTrain,
  gate: (c, p) => (flying(c, p.trainId).some(t => !t.board) ? null : '暂无可迁移的交付目标'),
  form: (c, p, S, me) => moveForm(c, p, false, me),
  check: (c, p, S, me) => ({
    errors: [...moveErr(c, p, S, me), (p.items || []).some(i => i.how !== '保留') ? null : { field: 'items', text: '请至少为一个交付目标选择“迁移”或“撤出”' }],
    warnings: moveErr(c, p, S, me).some(Boolean) ? [] : verWarn(c, p, S),
    needReason: '请填写迁移原因'
  }),
  run: x => {
    x.title = `已完成批量迁移：${x.s.trains[x.p.trainId].name}`;
    x.link = rl(x.p.trainId);
    move(x);
  }
});
export const trainResume = def('train.resume', {
  in: ONE,
  name: '恢复',
  need: 4,
  train: ofTrain,
  gate: (c, p) => (TR(c, p).status === '运行' ? '火车正在运行，无需恢复' : null),
  form: (c, p) => ({ title: `恢复：${TR(c, p).name}`, now: ['恢复后可接收新的交付目标'] }),
  run: x => {
    const t = x.s.trains[x.p.trainId];
    t.status = '运行';
    x.title = `已恢复：${t.name}`;
    x.link = rl(t.id);
    x.log('train', t.id, `恢复“${t.name}”`);
  }
});
export const trainArchive = def('train.archive', {
  in: ONE,
  name: '归档',
  need: 4,
  train: ofTrain,
  gate: (c, p) => {
    const t = TR(c, p), n = flying(c, t.id).length;
    return t.status === '归档' ? '火车已归档' : t.status !== '停用' ? '请先停用，再归档' : n ? `仍有 ${n} 个目标未发布，请先处理再归档` : null;
  },
  form: (c, p) => ({ title: `归档：${TR(c, p).name}`, now: ['归档后默认不显示。历史记录仍可查询，也可恢复'] }),
  run: x => {
    const t = x.s.trains[x.p.trainId];
    t.status = '归档';
    x.title = `已归档：${t.name}`;
    x.link = rl(t.id);
    x.log('train', t.id, `归档“${t.name}”`);
  }
});
// 期望过这一班的：现在的，和改掉的、迁走以后失效的，都算
const wished = (t: Target) => [t.expect, ...t.expects].flatMap(e => (e && e.shiftId ? [e.shiftId] : []));
const used = (c: Calc, trainId: Id) => {
  const mine = (i: Id | null) => B.pick(c.s.shifts, i)?.trainId === trainId;
  return B.list(c.s.targets).some(t =>
    t.trainId === trainId
    || t.plans.some(q => mine(q.shiftId))
    || wished(t).some(mine)
    || (t.moves || []).some(m => m.from === trainId || m.to === trainId)
  )
    || B.list(c.s.shifts).some(k => k.trainId === trainId && k.released);
};

export const trainRemove = def('train.remove', {
  in: ONE,
  name: '删除',
  need: 4,
  train: ofTrain,
  gate: (c, p) => (used(c, p.trainId) ? '已有交付记录，不能删除。可停用后归档' : null),
  form: (c, p) => ({ title: `删除：${TR(c, p).name}`, now: ['该火车尚未使用。删除后，火车及其班次不再保留'] }),
  run: x => {
    const t = x.s.trains[x.p.trainId];
    delete x.s.trains[t.id];
    for (const k of B.list(x.s.shifts)) if (k.trainId === t.id) delete x.s.shifts[k.id];
    x.title = `已删除：${t.name}`;
    x.log('train', t.id, `删除“${t.name}”`);
  }
});

/* ---------- 班次 ---------- */
const DATES = { release: fill(day, '请选择发布日'), seal: day, ...DAYS };
type Dates = Args<typeof DATES>;
const SHIFT = { ...DATES, no: fill(text(), '请填写班次号') };
/** 从发布日往回推封版日，用到规则里的这几样 */
const BACK: readonly string[] = ['crowd', 'crowdDays', 'fixDays', 'testDays'];
const byRule = (trainId: Id, cells: readonly string[]): Source[] => (cells.length ? [{ key: `trains/${trainId}`, field: 'rule', cells }] : []);
const byRelease = (k: Shift | null | undefined): Source[] => (
  k ? [{ key: `shifts/${k.id}`, field: 'base' }, { key: `shifts/${k.id}`, field: 'over', cells: ['release'] }] : []
);
/** 单独填的几样；给了 base，和它一样的不算 */
const pickOver = (p: Dates, base?: ShiftRule): Shift['over'] => {
  const o: Shift['over'] = p.seal ? { seal: p.seal } : {};
  for (const k of DUR) {
    const v = p[k];
    if (v !== undefined && v !== null && v !== base?.[k]) put(o, k, v);
  }
  return o;
};
const shErr = (c: Calc, p: Args<typeof SHIFT>, trainId: Id, self: Id | null, over = pickOver(p)): Err[] => {
  const rule = c.s.trains[trainId].rule, bad = p.release ? calcDates(c, rule, p.release, over) : null;
  return [
    V.text(p.no, 'no', '请填写班次号', 20),
    sameNo(c, trainId, p.no || '', self) ? { field: 'no', text: `${c.s.trains[trainId].name}已有班次 ${p.no}，请更换班次号` } : null,
    V.date(p.release, 'release', '请选择发布日'),
    beyond(c, p.release) && !(self && p.release === c.shift[self].release)
      ? { field: 'release', text: `${calEnd(c)}，请先更新工作日历，或选择更早的日期` }
      : null,
    p.seal && bad && p.seal > bad.release ? { field: 'seal', text: '封版日不能晚于发布日' } : null,
    // 没带的照原来的算：只勾上众测的，天数已经有了
    ...durErr({ ...daysOf(rule, over), ...p }, true)
  ];
};
/** 拦不住、但要先看清楚的：落在休息日、封版日已过或者快到了、全量测试和这列火车别的班次重叠。others：同一批里别的几班 */
const shWarn = (c: Calc, p: Args<typeof SHIFT>, trainId: Id, self: Id | null, over = pickOver(p), others: { no: string; d: ShiftDates }[] = []): string[] => {
  if (!p.release) return [];
  const d = calcDates(c, c.s.trains[trainId].rule, p.release, over), was = self ? c.shift[self] : null, no = (p.no || '').trim() || '该班次';
  if (was && was.release === d.release && was.seal === d.seal && was.testFrom === d.testFrom) return [];
  const left = d.seal < c.today ? -1 : c.cal.gap(c.today, d.seal),
    hit = !d.testFrom ? [] : [...c.shiftsOf(trainId).filter(k => k.id !== self && !k.off && !k.released).map(k => ({ no: k.no, d: c.shift[k.id] })), ...others]
      .filter(k => k.d.testFrom && k.d.testFrom <= d.testTo! && k.d.testTo! >= d.testFrom!);
  return [
    c.cal.isWork(d.release) ? '' : `${no} 的发布日 ${say.date(d.release)}不是工作日，将按此日期发布`,
    left < 0 ? `${no} 的封版日 ${say.date(d.seal)}已过，新的交付目标不能再排入该班次`
      : left < 5 ? `${no} 将于 ${say.date(d.seal)}封版，${left ? `仅剩 ${left} 个工作日` : '即今日'}`
      : '',
    hit.length ? `${no} 的全量测试与 ${hit.map(k => k.no).join('、')} 重叠，请核实测试人力` : ''
  ].filter(Boolean).map(sp);
};
export const shiftDates = (trainId: Id, p: Dates) => {
  const c = calc(stateNow());
  return B.isDate(p.release) ? calcDates(c, c.s.trains[trainId].rule, p.release, pickOver(p)) : null;
};
/** 每列火车至少要有一班排在这么多个工作日以后，新需求才排得进去 */
export const AHEAD = 60;
/** 后续班次够不够：has 是还没发布的几班，need 是至少要几班。照发布周期往后数；手工定日期的，照新增时的默认，20 个工作日一班 */
export const runway = (c: Calc, trainId: Id): { has: number; need: number } => {
  const far = c.cal.add(c.today, AHEAD), { cycle } = c.s.trains[trainId].rule,
    on = c.shiftsOf(trainId).filter(k => !k.off),
    has = on.filter(k => !k.released).length;
  if (on.some(k => c.shift[k.id].release > far)) return { has, need: has };
  const last = c.shiftsOf(trainId).filter(k => k.kind === '常规').at(-1),
    next = cycle.kind === '手工' ? [] : releases(c, cycle, last ? nextFrom(c, cycle, last) : c.today, AHEAD).filter(d => d > c.today),
    enough = next.findIndex(d => d > far);
  if (enough >= 0) return { has, need: has + enough + 1 };
  let more = next.length;
  for (let d = B.max(c.today, next.at(-1), last && c.shift[last.id].release)!; d <= far; more++) d = c.cal.add(d, 20);
  return { has, need: has + Math.max(1, more) };
};
export const shiftAdd = def('shift.add', {
  in: { ...ONE, ...SHIFT, /** 插在这一班后面 */ after: ref('shifts') },
  name: '新增班次',
  need: 4,
  train: ofTrain,
  gate: (c, p) => (TR(c, p).status === '运行' ? null : `${TR(c, p).name}已${TR(c, p).status}，不能新增班次`),
  form: (c, p) => {
    const at = p.after && c.s.shifts[p.after];
    if (at) {
      const t = TR(c, p),
        nx = c.shiftsOf(t.id).filter(k => k.kind === '常规' && c.shift[k.id].release > c.shift[at.id].release)[0],
        r0 = c.shift[at.id].release,
        gap = nx ? c.cal.gap(r0, c.shift[nx.id].release) : 10;
      return {
        title: `新增班次：${t.name}`,
        now: [`插入到 ${at.no}${nx ? ` 与 ${nx.no}` : ''}${nx ? '之间' : '之后'}，前后班次不变`],
        vals: { no: '', release: c.cal.add(r0, Math.max(1, Math.round(gap / 2))), seal: null, ...daysOf(t.rule) },
        opts: { noHint: '请自行填写班次号' } as { noHint?: string }
      };
    }
    const t = TR(c, p),
      a = c.shiftsOf(t.id).filter(k => k.kind === '常规'),
      last = a[a.length - 1],
      d = t.rule.cycle.kind === '手工' ? null : releases(c, t.rule.cycle, last ? nextFrom(c, t.rule.cycle, last) : c.today, 1)[0];
    return {
      title: `新增班次：${t.name}`,
      now: [sayer(c).cycle(t.rule), last ? `当前最后一个班次为 ${last.no}` : null],
      vals: {
        no: last ? nextNo(last.no) : '1.0',
        release: d || c.cal.add(last ? c.shift[last.id].release : c.today, 20),
        seal: null,
        ...daysOf(t.rule)
      },
      opts: {} as { noHint?: string }
    };
  },
  check: (c, p) => ({ errors: shErr(c, p, p.trainId, null), warnings: shWarn(c, p, p.trainId, null) }),
  // 发布日是照最后一班（插在中间的照前后两班）和发布周期往后推的
  from: (c, p) => {
    const ks = c.shiftsOf(p.trainId).filter(k => k.kind === '常规'), i = p.after ? ks.findIndex(k => k.id === p.after) : ks.length - 1;
    return [
      ...byRule(p.trainId, [...DUR.filter(f => p[f] !== undefined || BACK.includes(f)), ...(p.after ? [] : ['cycle'])]),
      ...[ks[i], ks[i + 1]].flatMap(byRelease)
    ];
  },
  run: x => {
    const p = x.p, id = newShift(x, p.trainId, p.no.trim(), p.release, { over: pickOver(p, x.s.trains[p.trainId].rule) });
    x.newId = id;
    x.link = sl(id);
    x.after((c, S) => {
      x.title = `已新增班次：${S.shift(id)}`;
      x.line(`${S.date(c.shift[id].seal)}封版，${S.date(c.shift[id].release)}发布`);
      const { has, need } = runway(c, p.trainId);
      if (need <= has) return;
      x.line(`后续有 ${has} 班，至少需 ${need} 班，还需新增 ${need - has} 班`);
      x.act = { label: '继续新增班次', to: { type: 'shift.add', payload: { trainId: p.trainId } } };
    });
    x.log('shift', id, `新增班次 ${p.no}`);
  }
});
// 按周期一次排几班：先看一遍，不要的跳过，逐班能改。改哪一班只动哪一班
const BATCH = {
  ...SHIFT, components: many(ref('components'), 200), skip: flag,
  /** 建班的时候就把版本配上。没写的照原来，版本待选择 */
  vers: many(obj({ componentId: must(ref('components')), no: text(300), versionId: ref('versions'), same: flag, apart: flag }), 200)
};
type Batch = Args<typeof BATCH>;
const batchDates = (c: Calc, trainId: Id, r: Batch) => calcDates(c, c.s.trains[trainId].rule, r.release!, pickOver(r));
/** 这一班填了版本的几个部件，各认成什么 */
const versOf = (s: State, t: Train, r: Batch) => (r.vers || []).filter(v => (r.components || usual(t)).includes(v.componentId) && (v.versionId || /\S/.test(v.no || '')))
  .map(v => ({ v, read: readNo(s, v.componentId, v) }));
export const shiftMany = def('shift.many', {
  in: {
    ...ONE,
    /** 从哪一班、哪一天起，排几班。改了这三样，下面的清单重新排 */
    firstNo: text(), firstOn: day, count: num(1, 24),
    rows: fill(many(obj(BATCH), 24), '请至少保留一个班次')
  },
  name: '批量新增班次',
  need: 4,
  train: ofTrain,
  gate: (c, p) => (TR(c, p).status === '运行' ? null : `${TR(c, p).name}已${TR(c, p).status}，不能新增班次`),
  form: (c, p) => {
    const t = TR(c, p), { cycle } = t.rule,
      last = c.shiftsOf(t.id).filter(k => k.kind === '常规').at(-1),
      firstNo = p.firstNo ?? (last ? nextNo(last.no) : '1.0'),
      firstOn = p.firstOn || B.max(c.today, last ? nextFrom(c, cycle, last) : c.today)!,
      count = p.count ?? 4;
    const plan = () => {
      const n = B.isNum(count, 1, 24) ? count : 0, out: Day[] = cycle.kind === '手工' ? [] : inTime(c, t.rule, firstOn, n);
      // 手工安排的没有周期，照新增一班时的默认，20 个工作日一班
      if (cycle.kind === '手工') for (let d = c.cal.upto(firstOn); out.length < n; d = c.cal.add(d, 20)) out.push(d);
      let no = firstNo;
      return B.uniq(out).map((release): Batch => {
        const r = { no, release, seal: null, ...daysOf(t.rule), components: usual(t), skip: false };
        no = nextNo(no);
        return r;
      });
    };
    const rows = p.rows || plan();
    return {
      title: `批量新增班次：${t.name}`,
      now: [sayer(c).cycle(t.rule), last ? `当前最后一个班次为 ${last.no}，${say.date(c.shift[last.id].release)}发布` : '尚无班次'],
      vals: { firstNo, firstOn, count, rows },
      opts: {
        dates: rows.map(r => (B.isDate(r.release) ? batchDates(c, t.id, r) : null)),
        components: B.uniq([...t.components, ...rows.flatMap(r => r.components || [])]).map(i => ({ id: i, name: nameOf(c.s, i), versions: verPicks(c, i) }))
      }
    };
  },
  check: (c, p) => {
    const rows = (p.rows || []).map((r, i) => ({ r, i })).filter(({ r }) => !r.skip),
      all = rows.flatMap(({ r, i }) => (B.isDate(r.release) ? [{ i, no: (r.no || '').trim(), d: batchDates(c, p.trainId, r) }] : []));
    return {
      errors: [
        rows.length ? null : { field: 'rows', text: '请至少保留一个班次' },
        ...rows.flatMap(({ r, i }) => [
          ...shErr(c, r, p.trainId, null),
          rows.some(q => q.i < i && (q.r.no || '').trim() === (r.no || '').trim()) ? { field: 'no', text: `班次号 ${r.no} 重复，请更换` } : null,
          rows.some(q => q.i < i && q.r.release && q.r.release === r.release) ? { field: 'release', text: '与前面的班次同一天发布，请调整' } : null,
          ...versOf(c.s, TR(c, p), r).map(({ v, read }) => (read.bad ? { field: `vers.${v.componentId}`, text: `${nameOf(c.s, v.componentId)}：${read.bad}` } : null))
        ].map(e => e && { ...e, field: `rows.${i}.${e.field}` }))
      ],
      // 重叠的两班只说一次：只和前面的比
      warnings: rows.flatMap(({ r, i }) => shWarn(c, r, p.trainId, null, pickOver(r), all.filter(k => k.i < i)))
    };
  },
  from: (c, p) => [
    ...byRule(p.trainId, ['cycle', ...DUR]),
    ...byRelease(c.shiftsOf(p.trainId).filter(k => k.kind === '常规').at(-1))
  ],
  run: x => {
    const { trainId } = x.p, t = x.s.trains[trainId], rows = x.p.rows.filter(r => !r.skip), brought = bringOver(x, trainId);
    const ids = rows.map(r => newShift(x, trainId, r.no.trim(), r.release, {
      over: pickOver(r, t.rule),
      maps: B.uniq(r.components || usual(t)).map(i => {
        const got = versOf(x.s, t, r).find(({ v }) => v.componentId === i), m = { ...(brought.find(m => m.componentId === i) || { componentId: i, versionId: null, lead: t.parts?.[i]?.lead ?? null }) };
        return got ? { ...m, versionId: putNo(x, i, got.read) } : m;
      })
    }));
    const set = ids.flatMap(i => ver.of(x.s.shifts[i], x.s));
    if (set.length) {
      x.toCheck = B.uniq(set);
      x.line(`配置 ${set.length} 项部件版本`, 3);
    }
    const off = x.p.rows.length - rows.length;
    x.newId = ids[0];
    x.link = rl(trainId);
    x.title = `已新增 ${ids.length} 个班次：${t.name}`;
    x.after((c, S) => {
      for (const id of ids) x.line(`${S.no(id)}：${S.date(c.shift[id].seal)}封版，${S.date(c.shift[id].release)}发布`);
      const k = ids.find(i => c.shift[i].seal >= c.today && x.s.shifts[i].maps.some(m => !m.versionId));
      if (k) x.act = { label: S.sp(`为 ${S.no(k)} 选择部件版本`), to: { type: 'version.map', payload: { shiftId: k } } };
      if (k && ids.length > 1) x.act2 = { label: '批量配置版本', to: { type: 'shift.vers', payload: { trainId } } };
    });
    if (off) x.line(`跳过 ${off} 个，未创建`);
    x.log('train', trainId, `批量新增班次：${rows.map(r => r.no.trim()).join('、')}`);
  }
});
export const shiftPatch = def('shift.patch', {
  in: { ...ONE, ...SHIFT, repairOf: ref('shifts'), patchFor: word('原班不上车', '原班带缺陷', '发布后追加') },
  name: '新增补丁班次',
  need: 4,
  train: ofTrain,
  gate: (c, p) => (TR(c, p).status === '归档' ? '火车已归档，请先恢复' : null),
  form: (c, p) => {
    const t = TR(c, p),
      a = c.shiftsOf(t.id),
      rel = a.filter(k => k.released),
      from = p.repairOf || rel[rel.length - 1]?.id || null,
      b = from ? c.s.shifts[from] : null,
      root = b ? (b.kind === '补丁' ? b.no.replace(/(\.|补丁)\d+$/, '') : b.no) : (a[0] || { no: '1.0' }).no,
      name = (n: number) => (/\d$/.test(root) ? `${root}.${n}` : `${root}补丁${n}`);
    let i = 1;
    while (sameNo(c, t.id, name(i))) i++;
    return {
      title: `新增补丁班次：${t.name}`,
      now: ['临时增加一个班次，后续常规班次不变'],
      vals: {
        no: name(i),
        release: B.max(c.cal.add(c.today, 4), b && !b.released ? c.cal.add(c.shift[b.id].release, 4) : null),
        repairOf: from,
        patchFor: b?.released ? '发布后追加' : '原班不上车',
        crowd: false,
        crowdDays: 0,
        fixDays: 0,
        testDays: 1,
        testPd: 1,
        seal: null,
        lead: t.rule.lead,
        reason: ''
      },
      opts: {
        bases: a.filter(k => k.released || k.kind === '常规').map(k => ({
          id: k.id,
          released: !!k.released,
          release: k.released ? k.released.on : c.shift[k.id].release,
          name: sp(k.released ? sayer(c).shift(k.id, 'date') : `${say.shiftAt(t, k.no)}（计划 ${say.date(c.shift[k.id].release)}发布）`)
        }))
      }
    };
  },
  check: (c, p) => {
    const b = B.pick(c.s.shifts, p.repairOf);
    return {
      errors: [
        ...shErr(c, p, p.trainId, null),
        b && b.trainId !== p.trainId ? { field: 'repairOf', text: '待修复的班次已不存在，请重新选择' } : null,
        b && !b.released && p.release && p.release <= c.shift[b.id].release
          ? { field: 'release', text: `${b.no} 计划 ${say.date(c.shift[b.id].release)}发布，补丁班次须晚于该日期` }
          : null
      ],
      warnings: shWarn(c, p, p.trainId, null)
    };
  },
  // 补丁的几个天数有自己的默认值，没带的才照规则；提前天数和它反过来
  from: (c, p) => [
    ...byRule(p.trainId, DUR.filter(f => (f === 'lead' ? p.lead !== undefined : p[f] === undefined && BACK.includes(f)))),
    ...byRelease(B.pick(c.s.shifts, p.repairOf))
  ],
  run: x => {
    const p = x.p,
      b = p.repairOf ? x.s.shifts[p.repairOf] : null,
      id = newShift(x, p.trainId, p.no.trim(), p.release, {
        kind: '补丁',
        // 提前天数是照规则预填的，没改过就不单独记
        over: pickOver({ ...p, lead: p.lead === x.s.trains[p.trainId].rule.lead ? null : p.lead }),
        repairOf: p.repairOf || null,
        ...(b && p.patchFor ? { patchFor: p.patchFor } : {}),
        ...(b ? { maps: B.clone(b.maps) } : {})
      });
    x.newId = id;
    x.link = sl(id);
    x.after((c, S) => {
      x.title = `已新增补丁班次：${S.shift(id)}`;
      x.line(`研发拟安排：${S.date(c.shift[id].seal)}封版，${S.date(c.shift[id].release)}发布`);
    });
    x.line('后续常规班次日期不变', 9);
    if (b) {
      x.line(`修复班次：${b.no}${p.patchFor ? `，${p.patchFor}` : ''}`);
      x.line('已有返修由原开发继续。新增工作先添加交付内容并排入本班，分工后由组长安排', 8);
      // 补丁班次只建日期，内容要人接着定：原班没上车的先改排过来，只涉及一条需求的去分工，别的先核对部件版本
      const at = (t: Target) => (t.board || t.released)?.shiftId ?? t.plan,
        ts = B.list(x.s.targets).filter(t => !t.withdrawn && at(t) === b.id),
        left = ts.filter(t => x.c.live(t) && x.c.target[t.id].forecast !== b.id),
        ds = B.uniq(ts.map(t => x.c.demandOf(t.id).id)), no = p.no.trim();
      x.act = p.patchFor === '原班不上车' && left.length ? { label: sp(`将预计延期的目标改排到 ${no}`), to: { type: 'plan.set', payload: { items: left.map(t => ({ targetId: t.id, shiftId: id })) } } }
        : ds.length === 1 ? { label: '添加交付内容', to: { type: 'content.add', payload: { demandId: ds[0], targets: [{ trainId: p.trainId, hint: id }] } } }
        : { label: '核对部件版本', to: { type: 'version.map', payload: { shiftId: id } } };
    }
    x.log('shift', id, `新增补丁班次 ${p.no}${b ? `，修复 ${b.no}` : ''}`);
    x.tell(
      byRole(x.s, '测试经理'),
      `已新增补丁班次：${x.s.trains[p.trainId].name} · ${p.no.trim()}，请安排测试`,
      sl(id),
      `为 ${x.s.trains[p.trainId].name} · ${p.no.trim()} 安排测试`
    );
  }
});
const EDIT = {
  ...ON, ...DATES,
  // 没带的就是没改
  release: day,
  no: text(),
  note: text(),
  /** 去掉单独改过的日子，先填好按火车规则算的（C-22） */
  reset: flag
};
/** 改完以后单独设的几样：没带的保留；带空的、和规则一样的，都是跟着规则走 */
const overOf = (c: Calc, p: Args<typeof EDIT>): Shift['over'] => {
  const k = SH(c, p), rule = c.s.trains[k.trainId].rule, o: Shift['over'] = p.reset ? {} : { ...k.over };
  for (const f of DUR) {
    const v = p[f];
    if (v === undefined) continue;
    if (v === null || v === rule[f]) delete o[f];
    else put(o, f, v);
  }
  if (p.release === k.base) delete o.release;
  else if (p.release) o.release = p.release;
  if (p.seal) o.seal = p.seal;
  else if (p.seal === null) delete o.seal;
  return o;
};
export const shiftEdit = def('shift.edit', {
  in: EDIT,
  name: (c, p) => (p.reset ? '恢复按规则计算' : '编辑班次'),
  need: 4,
  train: ofShift,
  gate: (c, p) => (SH(c, p).released ? '班次已发布，不能编辑' : p.reset && !Object.keys(SH(c, p).over).length ? '该班次的日期未单独调整，无需恢复' : null),
  form: (c, p, S) => {
    const k = SH(c, p), x = c.shift[k.id], r = c.s.trains[k.trainId].rule;
    if (p.reset) {
      const y = calcDates(c, r, k.base, {});
      return {
        title: `恢复按规则计算：${S.shift(k.id)}`,
        now: [`当前 ${S.date(x.seal)}封版，${S.date(x.release)}发布`, `按火车规则 ${S.date(y.seal)}封版，${S.date(y.release)}发布`],
        vals: { no: k.no, release: k.base, seal: null, ...daysOf(r), note: k.note || '', reason: '' },
        opts: { rule: r, own: [] }
      };
    }
    return {
      title: `编辑班次：${S.shift(k.id)}`,
      now: [`${S.date(x.seal)}封版，${S.date(x.release)}发布`, '仅调整当前班次，后续班次不变'],
      vals: { no: k.no, release: x.release, seal: k.over.seal || null, ...daysOf(r, k.over), note: k.note || '', reason: '' },
      opts: { rule: r, own: Object.keys(k.over) }
    };
  },
  check: (c, p) => {
    const k = SH(c, p),
      has = B.list(c.s.targets).some(t => t.plan === k.id && c.live(t)),
      over = overOf(c, p),
      y = p.release === null ? null : calcDates(c, c.s.trains[k.trainId].rule, k.base, over),
      x = c.shift[k.id];
    return {
      errors: [
        ...shErr(c, { ...p, no: p.no === undefined ? k.no : p.no, release: y && y.release }, k.trainId, k.id, over),
        (p.note || '').trim().length > 200 && p.note !== k.note ? { field: 'note', text: '备注最多 200 个字' } : null,
        y && y.seal < c.today && y.seal !== x.seal ? { field: 'release', text: '封版日不能早于今日' } : null
      ],
      warnings: y ? shWarn(c, { ...p, no: p.no ?? k.no, release: y.release }, k.trainId, k.id, over) : [],
      // 总工作量改小和在“安排全量测试”里改小是一回事
      needReason: has && y && (y.seal !== x.seal || y.release !== x.release) ? '该班次已有排期，请填写调整日期的原因'
        : y && k.full.length && y.testPd < x.testPd ? `全量测试总工作量 ${B.num(x.testPd)} → ${B.num(y.testPd)} 人天，请填写下调的原因`
        : ''
    };
  },
  from: (c, p) => {
    const k = SH(c, p),
      moved = (p.release && p.release !== c.shift[k.id].release) || (p.seal !== undefined && (p.seal || undefined) !== k.over.seal);
    // 改回照规则算的，看着按旧规则算的日子点的
    return byRule(k.trainId, DUR.filter(f => p.reset || (k.over[f] === undefined && (p[f] !== undefined || (moved && BACK.includes(f))))));
  },
  run: x => {
    const p = x.p, k = x.s.shifts[p.shiftId], r = x.s.trains[k.trainId].rule;
    const was = daysOf(r, k.over), over = overOf(x.c, p), now = daysOf(r, over);
    k.no = p.no?.trim() || k.no;
    k.over = over;
    const back = p.reset && !Object.keys(k.over).length;
    x.title = `${back ? '已恢复按规则计算' : '已编辑班次'}：${x.s.trains[k.trainId].name} · ${k.no}`;
    x.link = sl(k.id);
    shiftLines(x, [k.id], byRole(x.s, '测试经理'));
    const ch = DUR.flatMap(f => (now[f] === was[f] ? [] : durText(f, was[f], now[f]))),
      note = p.note === undefined ? k.note || '' : (p.note || '').trim();
    if (note !== (k.note || '')) {
      ch.push(note ? `备注：${note}` : '清空备注');
      if (note) k.note = note;
      else delete k.note;
    }
    x.line(ch.join('，'));
    x.log('shift', k.id, `${back ? `${k.no} 恢复按规则计算` : `编辑班次 ${k.no}`}${ch.length ? `：${ch.join('，')}` : ''}`);
    x.after(c => {
      const a = x.c.shift[k.id], b = c.shift[k.id];
      if (a.seal !== b.seal || a.release !== b.release) {
        const ts = B.list(x.s.targets).filter(t => t.plan === k.id && x.c.live(t));
        x.line(ts.length ? `已排入该班次的 ${ts.length} 个交付目标保留原计划日期记录` : '');
      }
    });
  }
});
export const shiftRemove = def('shift.remove', {
  in: ON,
  name: '删除班次',
  need: 4,
  train: ofShift,
  gate: (c, p) => {
    const k = SH(c, p);
    return k.released ? '班次已发布，不能删除'
      : B.list(c.s.targets).some(
        t => t.plan === k.id || (t.board && t.board.shiftId === k.id) || t.plans.some(q => q.shiftId === k.id) || wished(t).includes(k.id)
      )
        ? '已有交付目标计划或期望随该班次发布，不能删除。可改为编辑班次日期'
      : null;
  },
  form: (c, p, S) => ({ title: `删除班次：${S.shift(p.shiftId)}`, now: ['暂无交付目标使用该班次'] }),
  run: x => {
    const k = x.s.shifts[x.p.shiftId];
    delete x.s.shifts[k.id];
    x.title = `已删除班次：${x.s.trains[k.trainId].name} · ${k.no}`;
    x.link = rl(k.trainId);
    x.log('shift', k.id, `删除班次 ${k.no}`);
  }
});
// 这一班不发车：日历上还看得到，不能再排目标。已经排进来的先改计划，免得目标挂在不发的班次上
const heldBy = (c: Calc, id: Id) => B.list(c.s.targets).filter(
  t => !t.released && !t.withdrawn && (t.plan === id || (t.board && t.board.shiftId === id))
);
export const shiftOff = def('shift.off', {
  in: { ...ON, off: fill(flag, '请选择是否发车') },
  name: (c, p) => (p.off === false ? '恢复发车' : '设为不发车'),
  need: 4,
  train: ofShift,
  gate: (c, p) => (SH(c, p).released ? '班次已发布' : null),
  form: (c, p, S) => {
    const k = SH(c, p), off = p.off ?? !k.off;
    return {
      title: `${off ? '设为不发车' : '恢复发车'}：${S.shift(k.id)}`,
      now: [
        k.off
          ? `${S.date(k.off.on)}设为不发车${k.off.reason ? `，原因：${k.off.reason}` : ''}`
          : `${S.date(c.shift[k.id].seal)}封版，${S.date(c.shift[k.id].release)}发布`
      ],
      vals: { off, reason: '' },
      opts: { held: heldBy(c, k.id).map(t => ({ id: t.id, name: S.target(t.id), plan: t.plan })) },
      note: off ? '班次仍显示在日历中，不能再安排交付目标。其他班次不变' : '恢复后可重新安排交付目标'
    };
  },
  check: (c, p, S) => {
    const k = SH(c, p),
      x = c.shift[k.id],
      held = heldBy(c, k.id),
      wish = B.list(c.s.targets).filter(t => c.live(t) && t.expect && t.expect.shiftId === k.id && t.plan !== k.id);
    if (typeof p.off !== 'boolean') return { errors: [{ field: 'off', text: '请选择是否发车' }] };
    if (p.off === !!k.off) return { errors: [{ field: 'off', text: p.off ? '该班次已设为不发车' : '该班次正常发车，无需恢复' }] };
    if (!p.off) return { errors: [x.seal < c.today ? { field: 'off', text: `封版日 ${S.date(x.seal)}已过。请先调整发布日，再恢复发车` } : null] };
    return {
      errors: [
        held.length ? { field: 'off', text: `已有 ${held.length} 个交付目标安排在该班次：${S.join(held.map(t => S.target(t.id)), 3)}。请先调整计划` } : null
      ],
      needReason: '请填写不发车的原因',
      warnings: [
        wish.length ? `${wish.length} 个交付目标期望随该班次发布：${S.join(wish.map(t => S.target(t.id)), 3)}` : null,
        k.full.length ? '已安排的全量测试人力将不再占用' : null
      ]
    };
  },
  run: x => {
    const k = x.s.shifts[x.p.shiftId],
      S = x.S,
      name = S.shift(k.id),
      wish = B.list(x.s.targets).filter(t => x.c.live(t) && t.expect && t.expect.shiftId === k.id);
    if (x.p.off) k.off = { on: x.today, by: x.by, reason: x.reason };
    else delete k.off;
    x.title = x.p.off ? `已设为不发车：${name}` : `已恢复发车：${name}`;
    x.link = sl(k.id);
    if (!x.p.off) x.line(`${S.date(x.c.shift[k.id].seal)}封版，${S.date(x.c.shift[k.id].release)}发布`);
    x.log('shift', k.id, x.p.off ? `将 ${k.no} 设为不发车` : `恢复 ${k.no} 发车`);
    x.focus = x.p.off ? k.full.flatMap(r => r.people.map(q => q.id)) : [];
    x.tell(
      [...mgrs(x.s, [k.trainId]), ...byRole(x.s, '测试经理'), ...x.focus],
      x.p.off ? `班次不发车：${name}，原因：${x.reason}` : `班次已恢复发车：${name}`,
      sl(k.id)
    );
    if (x.p.off)
      for (const t of wish)
        x.tell(x.c.demandOf(t.id).by, `班次不发车：${name}。${S.target(t.id)}期望随该班次发布，请调整期望`, tl(t.id), `调整“${S.target(t.id)}”的交付期望`);
  }
});
// 在 rows 里的就是这一班要带的，版本空着就是还没选
const PARTS = {
  ...ON,
  rows: fill(
    many(obj({
      componentId: ref('components'), versionId: ref('versions'), no: text(200), lead: num(0, 20), srcId: text(200),
      /** 还没有正式号，先建一份规划。名字和预计号都可以空着 */
      draft: obj({ name: text(40), guess: text(100) })
    }), 200),
    '请选择部件'
  ),
  /** 相近的版本号确认过了，就是另一个版本 */
  keep: flag,
  /** 还写着旧版本的任务里，勾了要一起改的 */
  retask: many(ref('tasks'), 1000),
  /** 从某个部件的就绪天数点进来的，先带上 */
  componentId: ref('components'),
  lead: num(0, 20)
};
type Parts = Args<typeof PARTS>;
type Part = NonNullable<Parts['rows']>[number];
const compOf = (s: State, r: Part): Id | undefined => r.componentId || B.pick(s.versions, r.versionId)?.componentId,
  compsFor = (s: State, p: Parts) => B.uniq((p.rows || []).flatMap(r => compOf(s, r) || [])),
  keyOf = (s: State, r: Part) => ({ componentId: compOf(s, r) || null, no: r.srcId ? r.no || '' : fullNo(s, compOf(s, r), r.no).no, srcId: r.srcId });
/** 新的规划叫什么。带着“（未定号）”，不会和平台的号混；没起名的编个序号 */
const draftNo = (s: State, componentId: Id, name: Maybe<string>): string => {
  const has = (no: string) => B.list(s.versions).some(v => v.componentId === componentId && v.no === no), of = (n: string) => `${n}${DRAFT_END}`;
  const own = (name || '').trim();
  if (own) return of(own);
  let i = 1;
  while (has(of(`规划 ${i}`))) i++;
  return of(`规划 ${i}`);
};
const isDraft = (s: State, id: Maybe<Id>): boolean => !!B.pick(s.versions, id)?.draft;
const newDraft = (x: Run, componentId: Id, d: NonNullable<Part['draft']>): Id => {
  const no = draftNo(x.s, componentId, d.name), had = B.list(x.s.versions).find(v => v.componentId === componentId && v.no === no), guess = (d.guess || '').trim();
  if (had) return had.id;
  const id = x.id('V');
  x.s.versions[id] = { id, componentId, no, srcId: null, by: '规划', draft: guess ? { guess } : {} };
  return id;
};
/** 一个部件能选的版本，新的在前 */
export const verPicks = (c: Calc, componentId: Id) => B.list(c.s.versions).filter(v => v.componentId === componentId && !v.off && !v.into).sort((a, b) => B.verDesc(a.no, b.no))
  .map(v => ({ id: v.id, no: v.no, n: ver.shifts(c.s, v.id).length }));
/** 认好的一个版本写进去：已有的用它，没有的登记，“（未定号）”结尾的建一份规划 */
export const putNo = (x: Run, componentId: Id, read: Read): Id => (
  read.to ? ver.put(x, { componentId, no: read.to.no, srcId: read.to.srcId }, '手填')
    : read.no.endsWith(DRAFT_END) ? newDraft(x, componentId, { name: read.no.slice(0, -DRAFT_END.length) })
    : ver.put(x, { componentId, no: read.no }, '手填')
);
const mapParts = (c: Calc, S: Say, p: OfShift, me: Person | null) => {
  const k = c.s.shifts[p.shiftId],
    on = (m: ShiftMap) => c.codeBy(k.id, m.componentId),
    no = (m: ShiftMap) => (m.versionId ? c.s.versions[m.versionId].no : ''),
    others = (m: ShiftMap) => (m.versionId ? ver.shifts(c.s, m.versionId).filter(q => q.id !== k.id && !q.released) : []);
  const ready = k.maps.map(m => ({
    componentId: m.componentId,
    versionId: m.versionId,
    no: no(m),
    on: on(m),
    text: S.sp(`${S.date(on(m))}前就绪${m.versionId ? '' : '，版本待选择'}`)
  })),
    shared = k.maps.filter(m => others(m).length).map(m => {
      const l = others(m), first = B.min([on(m), ...l.map(q => c.codeBy(q.id, m.componentId))]);
      return {
        componentId: m.componentId,
        versionId: m.versionId,
        no: no(m),
        text: S.sp(
          `${l.map(q => `${S.shift(q.id)}同时使用，要求 ${S.date(c.codeBy(q.id, m.componentId))}前就绪`).join('；')}。同一任务的工作量只计一次，按最早的要求须在 ${S.date(first)}前就绪`
        )
      };
    });
  const near = B.uniq(k.maps.flatMap(others).map(q => q.id)), old = c.shiftsOf(k.trainId).filter(q => q.released).pop();
  return {
    ready, shared,
    keep: [
      ...near.map(i => `${S.shift(i)}的部件版本`),
      old && `已发布的 ${S.shift(old.id)}`,
      B.list(c.s.tasks).some(t => t.reply && t.reply.how === '接' && isOpen(t) && t.serves.some(i => c.wantShift(i).shiftId === k.id))
        && '已接单的任务'
    ].flatMap(t => (t ? S.sp(t) : [])),
    next: ver.of(k, c.s).length ? btn(c, me, 'import.version', { shiftId: k.id }, { label: '按部件版本引入' }) : null
  };
};
// 还空着版本的任务，它给的几班选的是同一个版本，就自己写上；选得不一样，留给 SE 选
export const fillVer = (x: Run, k: Shift) => {
  const c = calcFresh(x.s),
    hit = B.list(x.s.tasks)
      .filter(t =>
        isOpen(t)
        && t.componentId
        && !t.versionId
        && t.serves.some(i => x.s.targets[i] && c.live(x.s.targets[i]) && c.wantShift(i).shiftId === k.id)
      )
      .filter(t => {
        const vs = B.uniq(
          t.serves.map(i => x.s.targets[i]).filter(c.live).map(g => work.verOf(x.s, c.wantShift(g.id).shiftId, t.componentId))
        );
        if (vs.length !== 1 || !vs[0]) return false;
        t.versionId = vs[0];
        return true;
      });
  if (hit.length) x.line(`为 ${hit.length} 项任务填写部件版本`, 3);
};
// 给这一班做、版本却和这一班选的不一样的任务。可能是有意留着的，只列出来，勾了才改
export const oddTasks = (c: Calc, S: Say, shiftId: Id, maps: readonly ShiftMap[]) => {
  const now = new Map(maps.flatMap(m => (m.versionId ? [[m.componentId, m.versionId] as const] : [])));
  return B.list(c.s.tasks).flatMap(t => {
    const to = t.componentId ? now.get(t.componentId) : undefined;
    if (!isOpen(t) || !t.versionId || !to || t.versionId === to) return [];
    const at = B.uniq(t.serves.map(i => c.s.targets[i]).filter(g => g && c.live(g)).map(g => c.wantShift(g.id).shiftId));
    if (!at.includes(shiftId)) return [];
    const also = at.filter(i => i && i !== shiftId && work.verOf(c.s, i, t.componentId) === t.versionId);
    return [{
      id: t.id, name: S.taskFull(t.id), to,
      text: S.sp(`${S.who(t)}，${S.taskState(t).word}，当前为 ${c.s.versions[t.versionId].no}${also.length ? `，${also.map(i => S.shift(i, 'short')).join('、')}仍使用该版本` : ''}`)
    }];
  });
};
/** 勾了的，改成这一班现在的版本 */
export const settleTasks = (x: Run, l: { id: Id; to: Id }[]): number => {
  for (const t of l) {
    x.s.tasks[t.id].versionId = t.to;
    x.log('task', t.id, `部件版本改为 ${x.s.versions[t.to].no}`, { demandId: x.s.tasks[t.id].demandId });
  }
  return l.length;
};
// 近 60 个工作日内封版、部件版本还没选全的班次，先封版的在前。首页和准备清单用同一个数、同一句话（N-09）
export const noMapsText = (n: number): string => `近 ${AHEAD} 个工作日内有 ${n} 个班次未选择部件版本`;
export const noMaps = (c: Calc) => B.list(c.s.shifts)
  .filter(k =>
    !k.released
    && !k.off
    && c.s.trains[k.trainId].status === '运行'
    // 未定号的规划先用着；快封版了还没定，和没选一样要办
    && (!k.maps.length || k.maps.some(m => !m.versionId || (isDraft(c.s, m.versionId) && c.shift[k.id].seal <= c.cal.add(c.today, 10))))
    && c.shift[k.id].seal <= c.cal.add(c.today, AHEAD)
  )
  .sort(B.by(k => c.shift[k.id].seal));
const picked = (l: ShiftMap[]) => l.length > 0 && l.every(m => m.versionId);
// 等着关联班次的变化，版本关联到这一班了：目标都在本班的就办完了；还排在别的班的，转成“版本”变化接着等人改计划。
// 别的列的那几条不动，它们等各自的管理人
export const settleDiffs = (x: Run, k: Shift, S: Say) => {
  // 换了版本，按原来版本查到的“还有几项未定”不再算数，等再查一次
  const vers = (l: readonly ShiftMap[] = []) => l.map(m => m.versionId || '').sort().join(), at = B.pick(x.s.refresh.at || {}, `shift:${k.id}`);
  if (at?.left && vers(x.c.s.shifts[k.id]?.maps) !== vers(k.maps)) delete at.left;
  let n = 0;
  for (const q of B.list(x.s.diffs)) {
    if (q.kind !== '没有对应班次' || !['等处理', '稍后'].includes(q.status) || q.trainId !== k.trainId || !k.maps.some(m => m.versionId && m.versionId === q.versionId)) continue;
    const away = q.targetIds.map(i => x.s.targets[i]).filter(t => t && t.trainId === k.trainId && t.plan !== k.id && !t.board && !t.released && !t.withdrawn);
    if (away.length) {
      const plans = B.uniq(away.flatMap(t => t.plan || [])).map(i => S.shift(i, 'short'));
      Object.assign(q, {
        kind: '版本', shiftId: k.id, status: '等处理',
        title: `${x.s.trains[k.trainId].name} · ${q.no} 的部件版本已变更：${q.from === '没写' ? '未填写' : q.from} → ${q.to}`,
        text: S.sp(`${q.to} 对应 ${S.shift(k.id, 'short')}${plans.length ? `，看板计划仍为 ${plans.join('、')}` : ''}`)
      });
      n++;
    } else Object.assign(q, { status: '已处理', how: `已关联 ${S.shift(k.id)}`, by: x.by || undefined, doneOn: x.today });
  }
  if (n) x.line(`${n} 项单据的版本变化已对应本班，看板计划未变，待核对`, 2);
};
export const versionMap = def('version.map', {
  in: PARTS,
  name: (c, p) => (picked(B.pick(c.s.shifts, p.shiftId)?.maps || []) ? '调整部件版本' : '选择部件版本'),
  need: 4,
  train: ofShift,
  gate: (c, p) => (SH(c, p).released ? '班次已发布，不能调整部件版本' : null),
  form: (c, p, S) => {
    const k = SH(c, p);
    return {
      title: `${act.name('version.map', p)}：${S.shift(k.id)}`,
      vals: {
        rows: p.rows || k.maps.map(m => ({
          componentId: m.componentId,
          versionId: m.versionId,
          no: '',
          lead: p.componentId === m.componentId && p.lead !== undefined ? p.lead : m.lead
        })),
        retask: p.retask || []
      },
      opts: {
        comps: k.maps.map(m => m.componentId).map(id => ({
          componentId: id,
          name: nameOf(c.s, id),
          project: B.pick(c.s.components, id)?.project || '',
          versions: B.list(c.s.versions).filter(v => v.componentId === id && !v.off && !v.into).map(v => ({
            versionId: v.id,
            no: v.no,
            by: v.by,
            usedBy: ver.shifts(c.s, v.id).filter(q => q.id !== k.id).map(q => S.shift(q.id, 'short'))
          }))
        })),
        versions: B.list(c.s.versions)
          .filter(v => !v.into)
          .map(v => ({
            id: v.id,
            name: S.version(v.id),
            project: c.s.components[v.componentId].project,
            componentId: v.componentId,
            no: v.no,
            shifts: ver.shifts(c.s, v.id).filter(q => q.id !== k.id).map(q => S.shift(q.id, 'short'))
          }))
          .sort((a, b) => (a.componentId === b.componentId ? B.verDesc(a.no, b.no) : a.name < b.name ? -1 : 1)),
        components: B.list(c.s.components).map(q => ({ id: q.id, name: q.name, project: q.project })),
        defaultLead: c.shift[k.id].lead,
        /** 火车上给这个部件设的提前天数，恢复默认就回到它 */
        partLead: Object.fromEntries(Object.entries(c.s.trains[k.trainId].parts || {}).flatMap(([i, o]) => (o.lead === undefined ? [] : [[i, o.lead]])))
      },
      note: '同一部件版本可用于多个班次，工作量只计一次，代码就绪截止日按班次分别计算'
    };
  },
  check: (c, p, S) => {
    const set = (p.rows || []).filter(r => r.versionId || /\S/.test(r.no || '')),
      ids = (p.rows || []).map(r => compOf(c.s, r)),
      was = c.s.shifts[p.shiftId],
      comps = compsFor(c.s, p),
      out = was.maps.map(m => m.componentId).filter(i => !comps.includes(i)).map(i => usedIn(c, was.id, i)).filter(d => d.works);
    return {
      warnings: [
        ...out.map(d => `移除${d.component}后，相关的 ${d.works} 项任务仍保留（交付目标：${S.join(d.targets, 2)}）`),
        ...(p.rows || []).flatMap(r => {
          const v = B.pick(c.s.versions, r.versionId);
          return v?.miss?.why === '已删除' && !was.maps.some(m => m.versionId === v.id) ? [`${v.no}：DevOps 已删除该版本，仍可用于看板规划`] : [];
        })
      ],
      errors: [
        !p.rows || p.rows.some(r => !compOf(c.s, r)) ? { field: 'rows', text: '请选择部件' } : null,
        set.some(r => r.versionId && c.s.versions[r.versionId].componentId !== compOf(c.s, r))
          ? { field: 'rows', text: '版本与部件不匹配，请重新选择' }
          : null,
        ...(p.rows || []).map((r, i) => {
          const bad = r.versionId ? '' : fullNo(c.s, compOf(c.s, r), r.no).bad;
          if (bad) return { field: `rows.${i}.no`, text: bad };
          const like = !r.versionId && !p.keep && /\S/.test(r.no || '') ? ver.find(c.s, keyOf(c.s, r)) : null;
          return like && !like.hit && like.like ? { field: `rows.${i}.no`, text: `已有相近版本 ${like.like.no}，请确认是否为同一版本` } : null;
        }),
        new Set(ids).size < ids.length ? { field: 'rows', text: '同一部件只能选择一个版本' } : null,
        (p.rows || []).some(r => (r.lead ?? null) !== null && !B.isNum(r.lead, 0, 20)) ? { field: 'rows', text: '封版前就绪天数须为 0～20' } : null
      ]
    };
  },
  // 空着的提前天数照班次的，班次没有单独设的照规则
  from: (c, p) => {
    const k = SH(c, p), was = (r: { componentId?: Id | null }) => k.maps.find(m => m.componentId === r.componentId)?.lead;
    const filled = k.over.lead === undefined && (p.rows || []).some(r => (r.lead ?? null) !== null && r.lead !== was(r));
    return byRule(k.trainId, filled ? ['lead'] : []);
  },
  // parts：右边分段写的。各部件哪天好、和谁共用、哪些不跟着变、下一步去平台查漏
  extra: (c, p, S, r, me) => ({
    parts: r ? mapParts(r.c, r.S, p, me) : null,
    // 空着版本、保存后自动补上的，和写着别的版本、要人勾的
    fill: r ? B.list(r.x.s.tasks).filter(t => t.versionId && !c.s.tasks[t.id]?.versionId).map(
      t => ({ id: t.id, name: S.taskFull(t.id), text: S.sp(`填写为 ${r.x.s.versions[t.versionId!].no}`) })
    ) : [],
    odd: r ? oddTasks(c, S, p.shiftId, r.x.s.shifts[p.shiftId].maps) : [],
    like: Object.fromEntries(
      (p.rows || [])
        .map((r, i) => [
          i,
          !r.versionId && /\S/.test(r.no || '')
            ? [ver.find(c.s, keyOf(c.s, r)).like].flatMap(v => (v ? { versionId: v.id, no: v.no } : []))
            : []
        ] as const)
        .filter(([, l]) => l.length)
    )
  }),
  run: x => {
    const k = x.s.shifts[x.p.shiftId], was = k.maps.map(m => m.versionId), lead0 = k.maps;
    k.maps = x.p.rows.map(r => {
      const componentId = compOf(x.s, r)!;                         // 检查过了，每一行都有部件
      return {
        componentId,
        versionId: r.versionId || (/\S/.test(r.no || '') ? ver.put(x, { ...keyOf(x.s, r), componentId }, '手填') : r.draft ? newDraft(x, componentId, r.draft) : null),
        lead: r.lead ?? null
      };
    });
    const got = k.maps.filter(m => m.versionId), bare = k.maps.filter(m => !m.versionId).map(m => m.componentId);
    x.link = sl(k.id);
    x.title = bare.length
      ? `已保存，${bare.length} 个部件仍未选择版本`
      : `${got.length ? '已选择部件版本' : '已保存部件清单'}：${x.S.shift(k.id)}，共 ${k.maps.length} 个部件`;
    if (bare.length) {
      x.tone = 'warn';
      x.line(`${x.S.shift(k.id)}待选择：${bare.map(i => nameOf(x.s, i)).join('、')}`, 3);
    }
    fillVer(x, k);
    const retask = new Set(x.p.retask || []), odd = oddTasks(x.c, x.S, k.id, k.maps);
    const did = settleTasks(x, odd.filter(t => retask.has(t.id))), stay = odd.length - did;
    if (did) x.line(`${did} 项任务的部件版本改为本班版本，计划和投入不变`, 3);
    if (stay) x.line(`${stay} 项任务仍使用原来的部件版本`, 4);
    x.after((c, S) => {
      const me = x.me,
        more = me && noMaps(c).find(q => q.id !== k.id && runs(x.s, me, q.trainId) && c.shift[q.id].seal >= c.shift[k.id].seal);
      // 这一班还没选齐的，先接着选这一班
      const next = bare.length ? k : more;
      if (next) x.act = { label: `继续选择：${S.shift(next.id, 'short')}`, to: { type: 'version.map', payload: { shiftId: next.id } } };
      // 选了版本就能去查这一班有哪些需求；后面还有班次要选的，两个按钮并排
      if (got.length && ver.of(k, x.s).length && act.can('import.version', { shiftId: k.id }).ok)
        x[next ? 'act2' : 'act'] = { label: '按本班版本查需求', to: { type: 'import.version', payload: { shiftId: k.id, now: true } } };
      for (const m of k.maps) {
        const comp = m.componentId, w0 = lead0.find(z => z.componentId === comp) || { lead: null };
        if (!m.versionId) {
          if (m.lead !== w0.lead) x.line(`${nameOf(x.s, comp)}：${S.date(c.codeBy(k.id, comp))}前就绪`);
          continue;
        }
        const others = B.list(x.s.shifts).filter(q => q.id !== k.id && q.maps.some(z => z.versionId === m.versionId));
        if (!was.includes(m.versionId) || m.lead !== w0.lead)
          x.line(
            `${S.version(m.versionId)}：${S.date(c.codeBy(k.id, comp))}前就绪${others.length ? `，同时用于 ${others.map(q => S.shift(q.id)).join('、')}` : ''}`
          );
      }
      settleDiffs(x, k, S);
    });
    x.log(
      'shift', k.id,
      `调整 ${k.no} 的部件版本：${k.maps.map(m => `${nameOf(x.s, m.componentId)}${m.versionId ? ` ${x.s.versions[m.versionId].no}` : '（版本待选择）'}`).join('、') || '无'}`
    );
  }
});

/* ---------- 规划换成正式版本、更正、解除 ---------- */
const SETTLE = {
  ...ON,
  componentId: must(ref('components')),
  /** 换成哪个。都空着、none 勾了，是解除：部件还带着，版本待选择 */
  versionId: ref('versions'), no: text(200), srcId: text(200),
  none: flag,
  /** 共用同一份的几班一起换；不勾只换本班 */
  all: flag,
  keep: flag
};
type Settle = Args<typeof SETTLE>;
const settleOf = (c: Calc, p: Settle, me: Person | null) => {
  const k = SH(c, p), from = work.verOf(c.s, k.id, p.componentId), draft = isDraft(c.s, from),
    share = ver.shifts(c.s, from).filter(q => q.id === k.id || draft || !q.released).sort(B.by(q => c.shift[q.id].release)),
    all = p.all ?? draft,
    on = all ? share : [k], ids = on.map(q => q.id),
    // 只换本班时，还给别的班做着的任务不动：一份工作只写一个版本
    tasks = from ? B.list(c.s.tasks).filter(t => t.versionId === from && t.state !== '已取消' && (draft || isOpen(t))) : [],
    at = (t: Task) => B.uniq(t.serves.map(i => c.s.targets[i]).filter(Boolean).flatMap(g => g.released?.shiftId || g.board?.shiftId || c.wantShift(g.id).shiftId || [])),
    mine = tasks.filter(t => (all ? draft || !at(t).length || at(t).some(i => ids.includes(i)) : at(t).length > 0 && at(t).every(i => i === k.id))),
    stay = all ? [] : tasks.filter(t => at(t).includes(k.id) && !mine.includes(t)),
    others = share.filter(q => q.id !== k.id),
    // 规划是大家说好共用的，定号一次办完，告诉别的管理人；正式版本要改到别人的火车，得他自己改
    foreign = draft ? [] : B.uniq(on.map(q => q.trainId)).filter(i => notMine(c.s, me, i));
  return { k, from, draft, share, all, on, mine, stay, others, foreign };
};
export const verSettle = def('ver.settle', {
  in: SETTLE,
  name: (c, p) => (p.none ? '解除版本关联' : isDraft(c.s, work.verOf(c.s, p.shiftId ?? null, p.componentId ?? null)) ? '确定正式版本' : '更正部件版本'),
  need: 4,
  train: ofShift,
  gate: (c, p) => {
    const k = SH(c, p);
    return k.released ? '班次已发布，不能调整部件版本' : !work.verOf(c.s, k.id, p.componentId) ? '该部件尚未选择版本' : null;
  },
  form: (c, p, S, me) => {
    const { k, from, draft, share, all, mine, stay } = settleOf(c, p, me), v = c.s.versions[from!];
    return {
      title: `${act.name('ver.settle', p)}：${nameOf(c.s, p.componentId)}`,
      now: [S.sp(`${S.shift(k.id)}当前为 ${v.no}${v.draft?.guess ? `，预计 ${v.draft.guess}` : ''}`)],
      vals: { versionId: p.versionId ?? null, no: p.no ?? null, srcId: p.srcId ?? null, none: !!p.none, all, reason: '' },
      opts: {
        draft,
        guess: v.draft?.guess || '',
        component: nameOf(c.s, p.componentId),
        shared: share.map(q => ({ id: q.id, name: S.shift(q.id), mine: q.id === k.id, text: S.sp(`${S.date(c.codeBy(q.id, p.componentId))}前就绪${q.released ? '，已发布' : ''}`) })),
        tasks: mine.map(t => ({ id: t.id, name: S.taskFull(t.id), text: S.sp(`${S.who(t)}，${S.taskState(t).word}`) })),
        stay: stay.map(t => ({ id: t.id, name: S.taskFull(t.id), text: S.sp(`${S.who(t)}，还用于其他班次`) }))
      }
    };
  },
  check: (c, p, S, me) => {
    const { from, draft, foreign } = settleOf(c, p, me), no = (p.no || '').trim(),
      { no: whole, bad } = p.srcId || p.versionId ? { no, bad: '' } : fullNo(c.s, p.componentId, no),
      key = { componentId: p.componentId, no: whole, srcId: p.srcId }, like = no && !p.versionId && !p.keep ? ver.find(c.s, key) : null,
      to = p.versionId || (no ? ver.find(c.s, key).hit?.id : null), v = B.pick(c.s.versions, p.versionId);
    return {
      errors: [
        !p.none && !p.versionId && !no ? { field: 'versionId', text: draft ? '请选择或填写正式版本号' : '请选择或填写版本号' } : null,
        v && v.componentId !== p.componentId ? { field: 'versionId', text: '版本与部件不匹配，请重新选择' } : null,
        bad ? { field: 'versionId', text: bad } : null,
        !p.none && to && to === from ? { field: 'versionId', text: '与当前版本相同，无需调整' } : null,
        !p.none && draft && (p.all ?? draft) && v?.draft ? { field: 'versionId', text: '请选择正式版本号' } : null,
        like && !like.hit && like.like ? { field: 'versionId', text: `已有相近版本 ${like.like.no}，请确认是否为同一版本` } : null,
        ...foreign.map(i => ({ field: 'all', text: `${notMine(c.s, me, i)}。可仅调整本班次，其他班次请其管理人处理` }))
      ],
      needReason: draft && !p.none ? '' : '请填写调整原因'
    };
  },
  run: x => {
    const p = x.p, { k, from, draft, all, on, mine, stay, others } = settleOf(x.c, p, x.me), was = x.s.versions[from!].no,
      to = p.none ? null : p.versionId || ver.put(x, { componentId: p.componentId, no: (p.no || '').trim(), srcId: p.srcId }, '手填'),
      now = to ? x.s.versions[to].no : '待选择', part = nameOf(x.s, p.componentId);
    for (const { id } of on) for (const m of x.s.shifts[id].maps) if (m.versionId === from) m.versionId = to;
    for (const { id } of mine) {
      const t = x.s.tasks[id];
      t.versionId = to;
      x.log('task', id, `部件版本由 ${was} 改为 ${now}`, { demandId: t.demandId });
    }
    // 规划没人用了就收掉，不留在备选里
    if (draft && !ver.shifts(x.s, from).length && !B.list(x.s.tasks).some(t => t.versionId === from)) delete x.s.versions[from!];
    x.title = p.none ? `已解除版本关联：${part}` : draft ? `已确定正式版本：${part} ${now}` : `已更正部件版本：${part} ${now}`;
    x.link = sl(k.id);
    x.after((c, S) => {
      for (const q of on) x.line(`${S.shift(q.id)}：${was} → ${now}，${S.date(c.codeBy(q.id, p.componentId))}前就绪`);
      for (const q of on) settleDiffs(x, x.s.shifts[q.id], S);
    });
    if (mine.length) x.line(`${mine.length} 项任务的部件版本同步调整，计划、人员和投入不变`, 3);
    if (stay.length) x.line(`${stay.length} 项任务还用于其他班次，部件版本不变`, 4);
    if (!all && others.length) x.line(`${x.S.join(others.map(q => x.S.shift(q.id)), 3)}仍为 ${was}`, 4);
    for (const q of on) {
      x.log('shift', q.id, `${part} 由 ${was} 改为 ${now}${x.reason ? `，原因：${x.reason}` : ''}`);
      if (q.trainId !== k.trainId) x.tell(mgrs(x.s, [q.trainId]), `部件版本已调整：${x.S.shift(q.id)}的${part}由 ${was} 改为 ${now}`, sl(q.id));
    }
    if (to && act.can('import.version', { shiftId: k.id }).ok) x.act = { label: '按本班版本查需求', to: { type: 'import.version', payload: { shiftId: k.id, now: true } } };
  }
});

/* ---------- 排序和排期 ---------- */
// 排的时候别人刚提的需求接在后面，已经没有的去掉，排好的不白排
const orderOf = (c: Calc, order: Id[]) => {
  const got = new Set(order);
  return [...order.filter(i => c.s.demands[i]), ...c.s.order.filter(i => !got.has(i))];
};
export const planOrder = def('plan.order', {
  // 只当文字收：排的时候别人删掉的需求，办的时候再去掉
  in: { order: fill(many(text(100), 20000), '顺序数据无效，请刷新后重试') },
  name: '调整顺序',
  need: 4,
  form: c => ({ vals: { order: c.s.order.slice() } }),
  check: (c, p) => ({
    errors: [
      p.order && new Set(p.order).size === p.order.length ? null : { field: 'order', text: '顺序数据有重复，请刷新后重试' }
    ]
  }),
  run: x => {
    const was = x.s.order.slice(), now = orderOf(x.c, x.p.order), at = new Map(was.map((id, i): [Id, number] => [id, i]));
    x.s.order = now;
    const up = now.filter((id, i) => (at.get(id) ?? -1) > i).slice(0, 2);
    x.title = up.length ? '已调整优先顺序' : '内容未变化';
    for (const id of up) x.line(`“${x.s.demands[id].name}”调整至第 ${now.indexOf(id) + 1} 位`);
    if (up.length) x.line('待分配任务按新顺序重新估算，已分配任务不变', 9);
    x.after((c, S) => {
      const ch = B.list(x.s.tasks).filter(t => isOpen(t) && c.guessy(t) && c.task[t.id].end !== x.c.task[t.id].end),
        ts = B.uniq(ch.flatMap(t => t.serves).map(i => x.s.targets[i]).filter(g => g && c.live(g)).map(g => g.trainId));
      if (ch.length) x.line(`${ts.length ? `${S.join(ts.map(i => S.train(i)), 3)}的 ` : ''}${ch.length} 项任务的预计日期有变化`, 2);
    });
    x.log('plan', 'order', up.length ? `调整顺序：${up.map(id => x.s.demands[id].name).join('、')}` : '保存优先顺序，内容未变化');
  }
});
/** 换到另一班：原来登记的合入不算数，做过的测试要重新核实。改哪里的计划都走这里 */
const leave = (x: Run, t: Target, shiftId: Id): '' | '合入' | '测试' => {
  const { merged, recheck } = carry(x.s, t, shiftId), lost = !!t.merged && !merged, again = recheck !== t.recheck;
  if (lost) x.log('target', t.id, `合入登记不随计划改至 ${x.S.no(shiftId)}，须重新登记`, { demandId: x.s.contents[t.contentId].demandId });
  t.merged = merged;
  if (again) t.recheck = { ...recheck!, by: x.by };
  return lost ? '合入' : again && recheck!.from !== shiftId ? '测试' : '';
};
const setOne = (x: Run, t: Target, shiftId: Id | null) => {
  const lost = shiftId ? leave(x, t, shiftId) : '';
  t.plan = shiftId;
  t.agreedOn = shiftId ? x.today : null;
  if (!shiftId) {
    t.plans.push({ shiftId: null, release: null, on: x.today, by: x.by, reason: x.reason });
    return lost;
  }
  const release = x.c.shift[shiftId] ? x.c.shift[shiftId].release : calcFresh(x.s).shift[shiftId].release;
  t.plans.push({ shiftId, release, on: x.today, by: x.by, reason: x.reason });
  if (!t.firstPlan) t.firstPlan = { shiftId, release, on: x.today, by: x.by };
  return lost;
};
interface PlanItem { targetId: Id; shiftId?: Id | null }
const LOTS = 5;
/** c 是这一步才新建的目标用的：x.c 里还没有它们，传重算过的 */
export const setPlan = (x: Run, items: PlanItem[], c: Calc = x.c) => {
  const S = c === x.c ? x.S : sayer(c);
  // 一次排得多的，同一种改法合成一句，通知也合成一句，不逐个刷
  const many = items.length > LOTS, same = new Map<string, { was: boolean; ids: Id[] }>(), lost: Record<string, Id[]> = { 合入: [], 测试: [] };
  let n = 0;
  for (const i of items) {
    const t = x.s.targets[i.targetId], was = t.plan, d = c.demandOf(t.id);
    if (was === (i.shiftId || null)) continue;
    n++;
    lost[setOne(x, t, i.shiftId || null)]?.push(t.id);
    const nm = S.target(t.id), lab = (k: Maybe<Id>) => (k ? S.no(k) : '未排期');
    if (many) B.ensure(same, `${lab(was)}|${lab(i.shiftId)}`, () => ({ was: !!was, ids: [] })).ids.push(t.id);
    else x.line(`${nm}：计划由${lab(was)}改为 ${lab(i.shiftId)}`);
    x.log('target', t.id, was ? `${i.shiftId ? '调整计划' : '取消排期'}：${nm}，${lab(was)} → ${lab(i.shiftId)}` : `排期：${nm}，${lab(i.shiftId)}`, {
      demandId: d.id
    });
    if (!many) x.tell([d.by], was ? `计划已调整：${nm}，${lab(was)} → ${lab(i.shiftId)}` : `已排期：${nm}，计划 ${lab(i.shiftId)}`, tl(t.id));
    for (const g of B.uniq(c.work(t.id).filter(k => ['等定人', '过期'].includes(S.hand(k).code)).map(k => k.groupId)))
      x.tell(
        assigner(x.s, g, x.by),
        `任务待分配：${nm}已排入 ${lab(i.shiftId)}，请为剩余任务${S.assign(g)}`,
        tl(t.id),
        `为“${nm}”的${S.group(g)}任务${S.assign(g)}`
      );
    if (was) x.tell(c.work(t.id).filter(isOpen).map(k => k.ownerId), `计划已调整：${nm}，${lab(was)} → ${lab(i.shiftId)}`, tl(t.id));
  }
  for (const [k, { was, ids }] of same) {
    const [from, to] = k.split('|'), by = new Map<Id, Id[]>();
    x.line(`${ids.length} 个交付目标的计划由${from}改为 ${to}：${S.join(ids.map(S.target), 3)}`);
    for (const i of ids) for (const p of [c.demandOf(i).by].flatMap(p => p || [])) B.ensure(by, p, () => []).push(i);
    for (const [p, l] of by) x.tell([p], `${was ? '计划已调整' : '已排期'}：${S.join(l.map(S.target), 3)}，${was ? `${from} → ${to}` : `计划 ${to}`}`, tl(l[0]));
  }
  if (lost.合入.length) x.line(`${S.join(lost.合入.map(S.target), 3)}：须重新登记合入，原测试结论待核实`, 1);
  if (lost.测试.length) x.line(`${S.join(lost.测试.map(S.target), 3)}：原测试结论待核实`, 1);
  return n;
};
// 班次不变，只是和产品说好：比期望晚、还没说好的，照原来那班再存一次就算
const agreeOnly = (c: Calc, S: Say, i: PlanItem) => {
  const t = c.s.targets[i.targetId], g = c.live(t) && t.plan && t.plan === i.shiftId ? S.gap(t.id) : null;
  return !!g && g.days > 0 && !g.agreed;
};
// 封版那天已经写过为什么没上，改计划时先带出来，不用再写一遍
const missWhy = (c: Calc, it: PlanItem[]) => {
  const ms = it.map(i => {
    const t = c.s.targets[i.targetId], m = t.misses[t.misses.length - 1];
    return m && m.shiftId === t.plan ? m.reason : '';
  });
  return ms.length && ms.every(Boolean) ? B.uniq(ms).join('；') : '';
};
// 已分到组、等回复的写“能否按期待确认”；任务都没分到组的没有依据，写“暂无法估算”
const unsure = (c: Calc, id: Id) => (sent(c, id) ? '能否按期待确认' : '暂无法估算');
// 没排的默认排到产品期望的那一班；赶不上才往后找最早能到的，并说一句为什么。已经排了的照预计的那班
const pickShift = (c: Calc, S: Say, t: Target): { shiftId: Id | null; why: string; cannot?: boolean; bare?: boolean } => {
  const x = c.target[t.id];
  if (t.plan) return { shiftId: x.forecast || t.plan, why: '' };
  const e = S.expect(t.id),
    l = shiftOpts(c, t.trainId),
    bare = S.bare(t.id),
    want = e
      ? (e.shiftId ? l.find(k => k.id === e.shiftId) : l.filter(k => k.kind === '常规' && k.release <= e.date).pop())
      : l.find(k => k.id === c.wantShift(t.id).shiftId) || null,
    best = x.known,
    ver = !e && want ? `部件版本对应 ${S.shift(want.id)}` : '',
    lack = S.ready(t.id).lack;
  if (want && tryShift(c, t.id, want.id).fits) return { shiftId: want.id, why: S.sp(ver ? `${ver}，预计按期` : `产品期望 ${e?.short}，预计按期`) };
  if (best)
    return {
      shiftId: best,
      why: S.sp(
        e ? (e.shiftId ? `产品期望 ${e.short}，预计延期，最早可排 ${S.no(best)}` : `产品期望 ${e.short}前发布，预计延期，最早可排 ${S.no(best)}`)
          : ver ? `${ver}，预计延期，最早可排 ${S.no(best)}`
          : `${S.noExpect(t.id)}，最早可排 ${S.no(best)}`
      )
    };
  return {
    shiftId: want?.id || t.hint || null,
    why: S.sp([ver, lack ? `${lack}，${unsure(c, t.id)}` : '按当前人力，后续班次均预计延期'].filter(Boolean).join('，')),
    cannot: !(lack && want),
    bare: !!bare
  };
};
const cannotRow = (c: Calc, S: Say, id: Id) => {
  const has = c.split(id), se = byRole(c.s, 'SE');
  return {
    targetId: id,
    name: S.target(id),
    text: has
      ? (S.ready(id).lack ? S.sp(`${S.ready(id).lack}，${unsure(c, id)}`) : '按当前人力，后续班次均预计延期')
      : S.sp(`${S.bare(id)}，请${se.length ? S.person(se[0]) : ' SE '}处理`),
    who: has ? '' : S.person(se[0]),
    act: has ? null : btn(c, meNow(), 'work.split', { demandId: c.demandOf(id).id, contentId: c.s.targets[id].contentId })
  };
};
// 刚请过组里提前、还没回的：排期的时候要看得见。能提前的话赶得上哪一班：给得出的日子够哪一班要的，取最早的
const askedOf = (c: Calc, S: Say, me: Person | null, tid: Id) => c.work(tid)
  .filter(isOpen)
  .flatMap(t => {
    const a = askOf(c, t);
    return a && !a.nudge ? [{ t, a }] : [];
  })
  .map(({ t, a }) => {
    const by = a.wantBy,
      ok = by
        ? c.shiftsOf(c.s.targets[tid].trainId).find(
          k => !k.released && c.codeBy(k.id, t.componentId) >= by && c.shift[k.id].seal >= c.today
        )
        : null;
    return {
      targetId: tid,
      taskId: t.id,
      groupId: t.groupId,
      on: a.on,
      wantBy: a.wantBy || null,
      shiftId: ok ? ok.id : null,
      text: S.sp(
        `${me && a.by === me.id ? '' : S.person(a.by)}已于 ${S.date(a.on)}${S.askWord(a, S.group(t.groupId))}${!a.redo && a.wantBy ? `至 ${S.date(a.wantBy)}` : ''}，尚未回复${ok ? `。如可提前，该任务满足 ${ok.no} 的要求` : ''}`
      )
    };
  });
export const planSet = def('plan.set', {
  in: { items: fill(many(obj({ targetId: must(ref('targets')), shiftId: ref('shifts') })), '请选择交付目标') },
  name: (c, p) => ((p.items || []).some(i => c.s.targets[i.targetId].plan) ? '调整计划' : '排期'),
  need: 4,
  train: (c, p) => ofTargets(c, (p.items || []).map(i => i.targetId)),
  byRow: true,
  form: (c, p, S, me) => {
    const why: Record<Id, string> = {},
      all = (p.items || []).map(i => {
        const t = c.s.targets[i.targetId], k = i.shiftId ? { shiftId: i.shiftId, why: '', cannot: false } : pickShift(c, S, t);
        why[t.id] = k.why;
        // 没分过工的，单独排时不替人选好班次；几个一起排的，放在下面由人勾
        const shiftId = k.bare && p.items?.length === 1 ? null : k.shiftId;
        return { targetId: t.id, shiftId, free: !!k.cannot, other: notMine(c.s, me, t.trainId) };
      }),
      cannot = all.length > 1 ? all.filter(i => i.free || i.other) : [],
      given = new Set((p.items || []).filter(i => i.shiftId !== undefined).map(i => i.targetId)),
      rest = all.length > 1
        ? all.filter(i => !cannot.includes(i) && !given.has(i.targetId) && !c.s.targets[i.targetId].plan && !S.ready(i.targetId).ok)
        : [],
      it = all.filter(i => !cannot.includes(i) && !rest.includes(i)).map(({ free, other, ...i }) => i);
    return {
      title: it.length === 1 ? `${act.name('plan.set', p)}：${S.target(it[0].targetId)}` : it.length ? `排期：${it.length} 个交付目标` : '排期',
      now: it.length === 1 ? [(e => (e ? `产品期望：${e.text}` : S.noExpect(it[0].targetId)))(S.expect(it[0].targetId)), S.fit(it[0].targetId).text] : [],
      vals: { items: it, reason: missWhy(c, it) },
      opts: (() => {
        const of = (id: Id) => shiftOpts(c, id),
          byTarget = Object.fromEntries(
            [...it, ...rest].map(i => [i.targetId, tryShifts(c, i.targetId, of(c.s.targets[i.targetId].trainId))])
          );
        return {
          why,
          rough: [...given].some(i => !S.ready(i).ok),
          asked: it.flatMap(i => askedOf(c, S, me, i.targetId)),
          rest: rest.map(i => ({
            targetId: i.targetId,
            name: S.target(i.targetId),
            shiftId: i.shiftId,
            text: S.sp(
              `${S.ready(i.targetId).lack || unsure(c, i.targetId)}，${c.target[i.targetId].known === i.shiftId ? '初步估算最早可排' : c.wantShift(i.targetId).basis === '版本' ? '部件版本对应' : c.target[i.targetId].known ? '初步估算可满足产品期望，对应' : '产品期望'} ${S.shift(i.shiftId)}`
            )
          })),
          cannot: cannot.map(i => (
            i.other
              ? {
                targetId: i.targetId,
                name: S.target(i.targetId),
                text: i.other,
                who: S.people(mgrs(c.s, [c.s.targets[i.targetId].trainId])),
                act: null
              }
              : cannotRow(c, S, i.targetId)
          )),
          byTarget,
          shifts: it.length === 1
            ? { [c.s.targets[it[0].targetId].trainId]: byTarget[it[0].targetId] as ReturnType<typeof shiftOpts> }
            : Object.fromEntries(B.uniq(it.map(i => c.s.targets[i.targetId].trainId)).map(id => [id, of(id)]))
        };
      })(),
      note: '保存后视为已与产品协商一致，无需另行确认'
    };
  },
  check: (c, p, S, me) => {
    const errs = (p.items || []).map((i, _, l): Err => {
      const t = c.s.targets[i.targetId], f = `items.${i.targetId}`;
      if (isTwice(l, i)) return { field: f, text: TWICE };
      const other = notMine(c.s, me, t.trainId);
      if (other) return { field: f, text: other };
      if (!c.live(t)) return { field: f, text: `${S.target(t.id)}已${t.withdrawn ? '撤出' : t.released ? '发布' : '上车'}，不能调整计划` };
      if (i.shiftId === t.plan || !i.shiftId) return null;
      const k = c.s.shifts[i.shiftId];
      if (k.trainId !== t.trainId) return { field: f, text: '请选择该火车的班次' };
      if (k.released) return { field: f, text: `${S.shift(k.id)}已发布，请选择其他班次` };
      if (k.off) return { field: f, text: `${S.shift(k.id)}不发车，请选择其他班次` };
      if (c.shift[k.id].seal < c.today) return { field: f, text: `${S.shift(k.id)}已封版，请选择后续班次` };
      return c.s.trains[t.trainId].status !== '运行' && !t.plan ? { field: f, text: `${S.train(t.trainId)}已停用，不能安排新的交付目标` } : null;
    });
    const mov = (p.items || []).filter(i => c.s.targets[i.targetId].plan && c.s.targets[i.targetId].plan !== i.shiftId),
      warn: string[] = [],
      no = (id: Id | null) => (id ? S.no(id) : '未排期');
    for (const i of p.items || []) {
      const t = c.s.targets[i.targetId], vague = c.split(t.id) && blank(c, t.id) && (!i.shiftId || c.okIn(t, i.shiftId));
      if (agreeOnly(c, S, i)) warn.push(`${S.target(t.id)}仍计划 ${no(t.plan)}，${S.gap(t.id)?.plain}`);
      if (!i.shiftId || i.shiftId === t.plan) continue;
      const e = S.expect(t.id), r = c.shift[i.shiftId].release;
      if (e && r > e.date) warn.push(`${S.target(t.id)}晚于产品期望 ${B.daysBetween(e.date, r)} 天`);
      if (vague) warn.push(`${S.target(t.id)}：${S.ready(t.id).lack || '人员待分配'}，${sent(c, t.id) ? '能否按期待确认' : '暂无法估算能否按期'}`);
      else if (!c.okIn(t, i.shiftId, true) && c.split(t.id))
        warn.push(
          `${S.target(t.id)}：按当前人力，计划 ${S.no(i.shiftId)}预计延期${c.target[t.id].earliest ? `，最早可排 ${no(c.target[t.id].earliest)}` : ''}`
        );
      if (!c.split(t.id)) warn.push(`${S.target(t.id)}：${S.bare(t.id)}，暂无法估算能否按期`);
      else if (!vague && !t.plan && S.ready(t.id).lack) warn.push(`${S.target(t.id)}：${S.ready(t.id).lack}，当前日期为初步估算`);
      if (t.plan) warn.push(...S.stale(t.id, i.shiftId));
    }
    return {
      errors: [
        (p.items || []).length
          ? (
            (p.items || []).some(i => c.s.targets[i.targetId].plan !== i.shiftId || agreeOnly(c, S, i))
              ? null
              : { field: 'items', text: '计划未变化，无需保存' }
          )
          : { field: 'items', text: '请选择交付目标' },
        ...errs
      ],
      warnings: warn,
      needReason: mov.length ? '计划已确定，请填写调整原因' : ''
    };
  },
  run: x => {
    const no1 = (id: Maybe<Id>) => (id ? x.S.no(id) : '未排期'),
      same = x.p.items.filter(i => agreeOnly(x.c, x.S, i)),
      n = setPlan(x, x.p.items) + same.length;
    for (const i of same) {
      const t = x.s.targets[i.targetId], nm = x.S.target(t.id), no = no1(t.plan);
      t.agreedOn = x.today;
      x.line(`${nm}：计划 ${no} 不变，已与产品协商一致`);
      x.log('target', t.id, `确认计划：${nm}，仍为 ${no}，已与产品协商一致`, { demandId: x.c.demandOf(t.id).id });
      x.tell([x.c.demandOf(t.id).by], `计划已确认：${nm}仍计划 ${no}，${x.S.date(t.plan && x.c.shift[t.plan].release)}发布`, tl(t.id));
    }
    x.title = same.length === x.p.items.length
      ? (same.length === 1 ? `已确认计划：${x.S.target(same[0].targetId)}，仍为 ${no1(same[0].shiftId)}` : `已确认 ${same.length} 个交付目标的计划，班次不变`)
      : x.p.items.length === 1
        ? `${x.p.items[0].shiftId ? (x.c.s.targets[x.p.items[0].targetId].plan ? '已调整计划' : '已排期') : '已取消排期'}：${x.S.target(x.p.items[0].targetId)}${x.p.items[0].shiftId ? `，计划 ${x.S.no(x.p.items[0].shiftId)}` : ''}`
      : `已排期 ${n} 个交付目标`;
    x.link = tl(x.p.items[0].targetId);
  }
});

/* ---------- 合入、上车、发布 ---------- */
const names = (S: Say, ids: Id[]) => ids.map(i => S.target(i)).join('、'),
  openOf = (c: Calc, id: Id) => c.work(id).filter(isOpen),
  openNames = (c: Calc, S: Say, id: Id) => openOf(c, id).map(t => S.task(t.id));
// 登记合入时测试还没做完的：哪天做完；原来算延期的，说明以后不再算
const testsText = (c: Calc, S: Say, id: Id) => {
  const l = c.work(id).filter(t => isOpen(t) && t.phase === '测试'), end = l.every(t => !c.guessy(t)) && B.max(l.map(t => c.task[t.id].end));
  return end ? S.sp(`测试预计 ${S.date(end)}完成${S.fit(id).code === '赶不上' && S.devDone(id) ? '，合入后不再计为预计延期' : ''}`) : '';
};
const unmerged = (c: Calc, shiftId: Id) => list(c, shiftId).filter(t => !c.codeIn(t));
/** 登记合入、确认上车时一起记下：这会儿已经做完的返修都随这次合入。没说为哪一班的算计划那一班，那一班没上车的先空着，跟着下次排的走 */
const mergedNow = (x: { c: Calc; today: Day; me?: Person | null }, id: Id, shiftId?: Id | null, t = x.c.s.targets[id]): Target['merged'] => (
  { on: x.today, by: x.me!.id, shiftId: shiftId || (t.plan && !missed(t, t.plan) ? t.plan : null), fixIds: x.c.work(id).filter(k => k.phase === '返修' && k.state === '已完成').map(k => k.id) }
);
export const targetMerge = def('target.merge', {
  in: { targetIds: fill(many(ref('targets')), '请选择已合入的交付目标'), undo: flag, shiftId: ref('shifts') },
  name: (c, p) => (p.undo ? '撤销合入登记' : '登记合入'),
  need: 4,
  train: (c, p) => (p.targetIds ? ofTargets(c, p.targetIds) : ofShift(c, p)),
  byRow: true,
  gate: (c, p, S) => {
    const ts = (p.targetIds || []).map(i => c.s.targets[i]);
    return p.shiftId && !p.targetIds && !unmerged(c, p.shiftId).length ? `${S.shift(p.shiftId)}暂无待登记合入的交付目标`
      // 登记过以后返修又做完了的，要能再登记一次
      : ts.length === 1 && !p.undo && ts[0].merged && c.unfixed(ts[0]).every(isOpen) ? (c.codeIn(ts[0]) ? '已登记合入' : '返修未完成，完成后再登记合入')
      : ts.length === 1 && !c.live(ts[0]) ? '交付目标已上车或已撤出'
      : null;
  },
  form: (c, p, S) => {
    const word = p.undo ? '撤销合入登记' : '登记合入',
      ids = p.targetIds || [],
      sr = (l: Target[]) => l.some(t => B.list(c.s.srs).some(r => r.demandId === c.demandOf(t.id).id)),
      tip = (l: Target[]) => (
        p.undo
          ? `撤销后，交付目标恢复为${B.uniq(l.map(t => S.mergeWord(t.id))).map(w => `“${w}”`).join('、')}`
          : `请确认交付目标所需的代码已全部合入${sr(l) ? '，包括关联的全部 SR' : ''}`
      ),
      rowsOf = (l: Target[]) => l.map(t => ({
        id: t.id,
        name: S.target(t.id),
        step: S.step(t.id),
        extra: !!p.shiftId && t.plan !== p.shiftId,
        open: openNames(c, S, t.id),
        note: testsText(c, S, t.id)
      }));
    if (p.shiftId) {
      const l = unmerged(c, p.shiftId);
      return {
        title: `${word}：${S.shift(p.shiftId)}`,
        now: [tip(l)],
        vals: { targetIds: p.targetIds || l.filter(t => c.split(t.id) && !openOf(c, t.id).length).map(t => t.id), undo: false },
        opts: { rows: rowsOf(l) }
      };
    }
    const l = ids.map(i => c.s.targets[i]);
    // 一次给几个的，逐个勾选，各自还差什么写在自己那一行（U-10）
    if (l.length > 1 && !p.undo)
      return { title: `${word}：${l.length} 个交付目标`, now: [tip(l)], vals: { targetIds: ids, undo: false }, opts: { rows: rowsOf(l) } };
    return {
      title: `${word}：${ids.length > 2 ? `${ids.length} 个交付目标` : names(S, ids)}`,
      now: [
        tip(l),
        ...ids.flatMap(i => {
          const o = c.work(i).filter(t => isOpen(t)), w = p.undo ? '' : testsText(c, S, i), k = w ? o.filter(t => t.phase !== '测试') : o;
          return [k.length > 0 && `${S.target(i)}仍有未完成任务：${k.map(t => S.task(t.id)).join('、')}`, w && `${S.target(i)}${w}`].filter(Boolean);
        })
      ],
      vals: { targetIds: ids, undo: !!p.undo }
    };
  },
  check: (c, p, S, me) => ({
    errors: [
      (p.targetIds || []).length ? null : { field: 'targetIds', text: '请选择已合入的交付目标' },
      ...(p.targetIds || []).map(i => {
        const t = c.s.targets[i], bad = (text: string): Err => ({ field: 'targetIds', text });
        const other = notMine(c.s, me, t.trainId);
        return other ? bad(`${S.target(i)}：${other}`)
          : !c.live(t) ? bad(`${S.target(i)}已上车或已撤出，请取消选择`)
          : p.shiftId && !list(c, p.shiftId).includes(t) ? bad(`${S.target(i)}不在该班次中，请取消选择`)
          : null;
      })
    ],
    warnings: p.undo
      ? []
      : (p.targetIds || []).flatMap(
        i => c.work(i).filter(t => isOpen(t) && ['开发', '返修'].includes(t.phase)).map(t => `${S.task(t.id)}尚未完成，请确认所需代码已全部合入`)
      )
  }),
  run: x => {
    for (const id of x.p.targetIds) {
      const t = x.s.targets[id];
      t.merged = x.p.undo ? null : mergedNow(x, id, x.p.shiftId);
      x.log('target', id, `${x.p.undo ? '撤销合入登记' : '登记代码已合入'}：${x.S.target(id)}`, { demandId: x.c.demandOf(id).id });
    }
    x.title =
      `${x.p.undo ? '已撤销合入登记' : '已登记合入'}：${x.p.targetIds.length === 1 ? x.S.target(x.p.targetIds[0]) : `${x.p.targetIds.length} 个交付目标`}`;
    x.link = tl(x.p.targetIds[0]);
    const ks = x.p.shiftId ? [x.p.shiftId] : B.uniq(x.p.targetIds.flatMap(i => x.s.targets[i].plan || []));
    if (!x.p.undo)
      x.line(
        ks.some(i => x.c.shift[i].seal <= x.today) ? '班次已封版，请继续确认上车'
          : ks.length === 1 ? `${x.S.no(ks[0])} 于 ${x.S.date(x.c.shift[ks[0]].seal)}封版，届时确认上车`
          : '封版日再确认上车',
        9
      );
    if (linked().on) x.line(x.S.local, 9);
  }
});
// from：已经按火车归好类的，就从那几个里找
const list = (c: Calc, shiftId: Id, from: readonly Target[] = B.list(c.s.targets)): Target[] => from.filter(
  t => c.live(t) && t.trainId === c.s.shifts[shiftId].trainId && (t.plan === shiftId || c.target[t.id].forecast === shiftId)
);

// 权限只按这一班的火车查过，所以每一行都要看目标是不是这列火车的、在不在这一班的清单里：不然能改到别人的火车
const PICK = {
  targetId: must(ref('targets')),
  how: word('上车', '不上', '先不定'),
  /** null 是暂不调整计划 */ nextId: ref('shifts'),
  candId: ref('shifts')
};
type Pick1 = Args<typeof PICK>;
const boardErr = (c: Calc, p: OfShift, S: Say, rows: Pick1[], later: { id: Id }[]): Err[] => rows.map(i => {
  const t = c.s.targets[i.targetId], f = `items.${i.targetId}`;
  if (t.trainId !== SH(c, p).trainId) return { field: f, text: `${S.target(t.id)}不属于该火车` };
  if (isTwice(rows, i)) return { field: f, text: TWICE };
  if (!c.live(t)) return { field: f, text: `${S.target(t.id)}已上车或已撤出` };
  if (!toBoard(c, p.shiftId).includes(t) && !(i.how === '上车' && lateOn(c, p.shiftId).includes(t)))
    return { field: f, text: `${S.target(t.id)}未安排在该班次` };
  if (i.how === '上车') return noRR(c, t.id) ? { field: f, text: `“${c.demandOf(t.id).name}”未关联 RR，请先关联再确认上车` } : null;
  return i.nextId === undefined ? { field: f, text: '请选择后续班次，或选择“暂不调整计划”' }
    : i.nextId && !later.some(k => k.id === i.nextId) ? { field: f, text: '请选择晚于本班的班次' }
    : null;
});
/* ---------- 定上车：封版那天一个面板定完，每个目标三选一 ---------- */
const noRR = (c: Calc, id: Id) => {
  const d = c.demandOf(id);
  return d.kind === '需求' && !d.rr;
},
  missed = (t: Target, id: Id) => t.misses.some(m => m.shiftId === id);
// 要定的：计划在这一班的，和照现在算会落到这一班的。记过没上车的不再问
export const toBoard = (c: Calc, shiftId: Id, from?: readonly Target[]): Target[] => list(c, shiftId, from).filter(
  t => !missed(t, shiftId)
);
// 不在这一班、但也能搭上来的：记过没上车的，和代码已合入、排在后面班次的
const lateOn = (c: Calc, shiftId: Id) => {
  const all = toBoard(c, shiftId);
  return B.list(c.s.targets).filter(t =>
    c.live(t)
    && t.trainId === c.s.shifts[shiftId].trainId
    && !all.includes(t)
    && (missed(t, shiftId) || (c.codeIn(t) && t.plan && c.shift[t.plan].release > c.shift[shiftId].release))
  );
};
const later = (c: Calc, shiftId: Id) => shiftOpts(c, c.s.shifts[shiftId].trainId).filter(k => k.release > c.shift[shiftId].release);
// 不上的下一候选：照现在算能赶上的那一班；都赶不上就最后一班；还没分过工、还没估工作量的算不出来，先放下一班
const nextFor = (c: Calc, t: Target, shiftId: Id): Id | null => {
  const nx = later(c, shiftId), g = c.target[t.id], at = [g.guess, g.forecast].find(id => nx.some(k => k.id === id));
  if (at) return at;
  const usual = nx.filter(k => k.kind === '常规'),
    blind = !c.split(t.id) || c.work(t.id).some(k => isOpen(k) && c.task[k.id].noPd);
  return tryShifts(c, t.id, usual).find(k => k.fits)?.id || usual.at(blind ? 0 : -1)?.id || null;
};
// 不上的先不改计划：正式计划不自己变，只记下一候选，等经理改
const stay = (c: Calc, S: Say, t: Target, cand: Id | null) => S.sp(
  `暂不调整计划，${t.plan ? `当前计划仍为 ${S.no(t.plan)}，待调整` : '当前未排期'}。${cand ? `下一候选班次 ${S.no(cand)}` : '后续暂无可按期的班次，待安排'}`
);
// 代码已合入，而且是为这一班合的
const inFor = (c: Calc, t: Target, shiftId: Id) => c.codeIn(t) && keepsMerge(c.s, t, shiftId);
const boardRow = (c: Calc, S: Say, t: Target, shiftId: Id) => {
  const rr = noRR(c, t.id);
  return {
    id: t.id,
    name: S.target(t.id),
    content: S.content(t.contentId),
    demandId: c.demandOf(t.id).id,
    step: S.step(t.id),
    merged: inFor(c, t, shiftId),
    done: S.devDone(t.id),
    noRR: rr,
    extra: t.plan !== shiftId,
    open: openNames(c, S, t.id),
    can: { ok: !rr, reason: rr ? '未关联 RR，请先关联再确认上车' : '' },
    act: rr ? btn(c, meNow(), 'demand.bindRR', { demandId: c.demandOf(t.id).id }) : null,
    note: rr || inFor(c, t, shiftId) ? ''
      : c.codeIn(t) ? `原合入登记对应 ${S.no(mergeOf(c.s, t)!)}，选择“上车”即同时确认代码已合入本班次` : '选择“上车”即同时确认代码已合入',
    stay: stay(c, S, t, nextFor(c, t, shiftId)),
    nexts: tryShifts(c, t.id, later(c, shiftId))
  };
};
const boardSum = (c: Calc, p: OfShift & { items?: Pick1[] | null }) => {
  const of = (h: Pick1['how']) => (p.items || []).filter(i => i.how === h).length,
    on = of('上车'),
    off = of('不上'),
    rest = toBoard(c, p.shiftId).filter(t => !(p.items || []).some(i => i.targetId === t.id && (i.how === '上车' || i.how === '不上'))).length;
  return {
    on, off,
    later: rest,
    text: sp([on && `上车 ${on} 个`, off && `本班不上车 ${off} 个`, rest && `暂不确定 ${rest} 个`].filter(Boolean).join('，') || '尚未选择')
  };
};
export const shiftBoard = def('shift.board', {
  in: { ...ON, items: fill(many(obj(PICK)), '请至少为一个交付目标选择“上车”或“本班不上车”'), /** 点某一个进来的，先选好它的 */ pick: obj(PICK) },
  name: '确认上车',
  need: 4,
  train: ofShift,
  gate: (c, p, S) => {
    const k = SH(c, p), x = c.shift[k.id];
    return k.released ? '班次已发布' : k.off ? '该班次不发车，请先恢复发车' : c.today < x.seal ? `${S.date(x.seal)}封版，届时可确认上车。代码已合入的，可先登记合入` : null;
  },
  form: (c, p, S) => {
    const all = toBoard(c, p.shiftId),
      no = all.filter(t => !inFor(c, t, p.shiftId)),
      item = (t: Target): Pick1 => Object.assign(
        {
          targetId: t.id,
          how: !p.pick && inFor(c, t, p.shiftId) && !noRR(c, t.id) && !S.added(t.id) && !c.toPick(t.id).length ? '上车' : '先不定',
          nextId: null,
          candId: nextFor(c, t, p.shiftId)
        },
        p.pick && p.pick.targetId === t.id ? p.pick : null
      ),
      off = no.map((t): Pick1 => ({ ...item(t), how: '不上' }));
    const more = lateOn(c, p.shiftId);
    return {
      title: `确认上车：${S.shift(p.shiftId)}`,
      now: ['上车以代码是否合入为准。测试未完成的目标也可上车，未完成的任务仍须完成，并继续占用人力。'],
      vals: { items: all.map(item), reason: '' },
      opts: {
        rows: all.map(t => boardRow(c, S, t, p.shiftId)),
        more: more.map(t => boardRow(c, S, t, p.shiftId)),
        bulk: no.length > 1 ? { items: off, text: `将这 ${no.length} 项标为本班不上车` } : null
      }
    };
  },
  check: (c, p, S) => {
    const its = p.items || [], on = its.filter(i => i.how === '上车'), off = its.filter(i => i.how === '不上'), nx = later(c, p.shiftId);
    return {
      errors: [
        on.length + off.length ? null : { field: 'items', text: '请至少为一个交付目标选择“上车”或“本班不上车”' },
        ...boardErr(c, p, S, [...on, ...off], nx)
      ],
      warnings: on.flatMap(i => {
        const t = c.s.targets[i.targetId], o = openNames(c, S, t.id), pick = S.risks(t.id).find(k => k.code === '待选修复');
        return [
          ...(pick ? [`${S.target(t.id)}：${pick.text}。现在上车即按不带修复发布`] : []),
          ...(!o.length ? [] : [c.codeIn(t) ? `${S.target(t.id)}仍有未完成任务：${o.join('、')}。不影响上车，任务仍须完成` : `${S.target(t.id)}仍有未完成任务：${o.join('、')}。请确认所需代码已全部合入`])
        ];
      }),
      needReason: off.length ? '请填写本班不上车的原因，适用于本次标记的全部目标' : ''
    };
  },
  extra: (c, p) => ({ sum: boardSum(c, p) }),
  run: x => {
    const p = x.p,
      k = x.s.shifts[p.shiftId],
      S = x.S,
      on = p.items.filter(i => i.how === '上车').map(i => i.targetId),
      off = p.items.filter(i => i.how === '不上'),
      sum = boardSum(x.c, p);
    for (const id of on) {
      const t = x.s.targets[id], d = x.c.demandOf(id), by = x.me!.id;
      if (!inFor(x.c, x.c.s.targets[id], k.id)) t.merged = mergedNow(x, id, k.id);
      t.board = { shiftId: k.id, on: x.today, by };
      x.log('target', id, `确认上车：${S.target(id)}，${k.no}${t.plan !== k.id ? `，${t.plan ? `原计划 ${S.no(t.plan)}` : '原未排期'}` : ''}`, {
        demandId: d.id,
        reason: ''
      });
      x.tell([d.by], `已确认上车：${S.target(id)}，计划 ${S.date(x.c.shift[k.id].release)}发布`, tl(id));
    }
    if (on.length) x.line(`上车：${names(S, on)}`);
    for (const i of off) {
      const t = x.s.targets[i.targetId], d = x.c.demandOf(t.id), cand = i.nextId || nextFor(x.c, t, k.id);
      t.misses.push({ shiftId: k.id, on: x.today, by: x.me!.id, reason: x.reason, nextId: i.nextId || null, candId: cand });
      x.log('target', t.id, `确认未上车：${S.target(t.id)}，${k.no}`, { demandId: d.id });
      x.tell(
        [d.by, ...x.c.work(t.id).filter(isOpen).map(q => q.ownerId)],
        `本班未上车：${S.content(t.contentId)}（${S.shift(k.id)}）。原因：${x.reason}${i.nextId || !cand ? '' : `。下一候选班次 ${S.no(cand)}`}`,
        tl(t.id)
      );
      if (!i.nextId) x.line(`${S.target(t.id)}未随 ${k.no} 上车，${stay(x.c, S, t, cand)}`);
    }
    setPlan(x, off.filter(i => i.nextId).map(i => ({ targetId: i.targetId, shiftId: i.nextId })));   // 经理当场选的，首次计划留着
    const open = B.uniq(on.flatMap(i => openOf(x.c, i).map(t => t.id)));
    if (open.length)
      x.line(`${open.length} 项未完成任务继续占用人力：${open.slice(0, 3).map(i => S.task(i)).join('、')}${open.length > 3 ? '等' : ''}`, 9);
    x.title = `${on.length ? '已确认上车' : '已保存上车安排'}：${S.shift(k.id)}，${sum.text}`;
    x.link = sl(k.id);
    if (linked().on) x.line(S.local, 9);
  }
});
// 发布以后才知道的两个数，都选填
const RESULT = [
  { f: 'defects', name: '发布后缺陷', text: (v: number) => `${v} 条` },
  { f: 'testPd', name: '全量测试实际工作量', text: (v: number) => `${B.num(v)} 人天` }
] as const;
const RES = { defects: num(0, 9999), testPd: num(0, 999) };
type Res = { defects?: number | null; testPd?: number | null };
const resultErr = (p: Res): Err[] => [
  (p.defects ?? null) !== null && !(Number.isInteger(p.defects) && B.isNum(p.defects, 0, 9999))
    ? { field: 'defects', text: '发布后缺陷须为 0～9999 的整数' }
    : null,
  (p.testPd ?? null) !== null && !B.isNum(p.testPd, 0, 999) ? { field: 'testPd', text: '全量测试实际工作量须为 0～999 人天' } : null
];
// 发完以后，一条需求交付到哪了：一条需求一句
const sentText = (c: Calc, S: Say, did: Id, on: Target[], day: Day) => {
  const cs = c.contentsOf(did).map(k => c.targetsOf(k.id).filter(t => !t.withdrawn)).filter(a => a.length),
    got = (t: Target) => t.released || on.some(q => q.id === t.id),
    full = cs.filter(a => a.every(got)).length,
    rest = cs.length - full;
  if (!rest) return S.sp(cs.length === 1 ? `随本班次完成交付，发布日期 ${S.date(day)}` : `共 ${cs.length} 项交付内容，全部完成交付，发布日期 ${S.date(day)}`);
  return S.sp(
    cs.length === 1
      ? `共 1 项交付内容，另有 ${cs[0].filter(t => !got(t)).length} 列火车待发布`
      : `共 ${cs.length} 项交付内容：${full ? `${full} 项已在全部火车发布，` : ''}${rest} 项仍有火车待发布`
  );
};
export const shiftRelease = def('shift.release', {
  in: { ...ON, on: fill(day, '请填写实际发布日期'), ...RES },
  name: '确认发布',
  need: 4,
  train: ofShift,
  gate: (c, p, S) => {
    const k = SH(c, p), x = c.shift[k.id];
    return k.released ? '已确认发布' : k.off ? '该班次不发车，请先恢复发车' : c.today < x.seal ? `${S.date(x.seal)}封版，请在实际发布后确认` : null;
  },
  form: (c, p, S) => {
    const k = SH(c, p),
      x = c.shift[k.id],
      on = B.list(c.s.targets).filter(t => t.board && t.board.shiftId === k.id),
      off = list(c, k.id).filter(t => t.plan === k.id);
    return {
      title: `确认发布：${S.shift(k.id)}`,
      now: [`计划 ${S.date(x.release)}发布`],
      vals: { on: x.release <= c.today ? x.release : c.today, defects: null, testPd: null, reason: '' },
      opts: {
        planned: x.release,
        demands: B.uniq(on.map(t => c.demandOf(t.id).id)).map(
          i => ({ id: i, name: c.s.demands[i].name, text: sentText(c, S, i, on, x.release <= c.today ? x.release : c.today) })
        ),
        on: on.map(t => ({ id: t.id, name: S.target(t.id), demand: c.demandOf(t.id).name })),
        off: off.map(t => ({ id: t.id, name: S.target(t.id) })),
        full: B.uniq(on.map(t => t.contentId)).filter(i => c.targetsOf(i).every(t => t.withdrawn || t.released || on.includes(t))).map(
          i => ({ id: i, name: S.content(i), demand: c.s.demands[c.s.contents[i].demandId].name })
        ),
        open: B.uniq(on.flatMap(t => openOf(c, t.id).map(q => q.id))).map(i => ({
          id: i,
          name: S.taskFull(i),
          owner: S.owner(c.s.tasks[i]),
          text: S.sp(c.guessy(c.s.tasks[i]) ? S.taskState(c.s.tasks[i]).word : `${S.owner(c.s.tasks[i])}，预计 ${S.date(c.task[i].end)}完成`)
        }))
      }
    };
  },
  check: (c, p, S) => {
    const x = c.shift[p.shiftId],
      off = list(c, p.shiftId).filter(t => t.plan === p.shiftId && !t.misses.some(m => m.shiftId === p.shiftId));
    return {
      errors: [
        V.date(p.on, 'on', '请填写实际发布日期'),
        p.on && p.on > c.today ? { field: 'on', text: '实际发布日期不能晚于今日' } : null,
        p.on && p.on < x.seal ? { field: 'on', text: `实际发布日期不能早于封版日 ${S.date(x.seal)}` } : null,
        ...resultErr(p)
      ],
      warnings: [off.length ? `${off.length} 个交付目标计划本班发布，尚未确认是否上车：${names(S, off.map(t => t.id))}` : null],
      needReason: p.on && p.on !== x.release ? `与计划发布日 ${S.date(x.release)}不一致，请填写原因` : ''
    };
  },
  run: x => {
    const k = x.s.shifts[x.p.shiftId],
      on = B.list(x.s.targets).filter(t => t.board && t.board.shiftId === k.id),
      was = x.c.shift[k.id].release;
    k.released = { on: x.p.on, by: x.me!.id, reason: x.reason, planned: was };
    for (const q of RESULT) {
      const v = x.p[q.f] ?? null;
      if (v === null) continue;
      k.released[q.f] = v;
      x.line(`${q.name}：${q.text(v)}`, 5);
    }
    for (const t of on) {
      t.released = { shiftId: k.id, on: x.p.on };
      const d = x.c.demandOf(t.id);
      x.log('target', t.id, `确认发布：${x.S.target(t.id)}，${k.no}`, { demandId: d.id });
    }
    x.title = `已确认发布：${x.S.shift(k.id)}，实际发布日期 ${x.S.date(x.p.on)}`;
    x.link = sl(k.id);
    x.line(on.length ? `交付 ${on.length} 个目标：${names(x.S, on.map(t => t.id))}` : '本次发布不含交付目标');
    const off = list(x.c, k.id).filter(t => t.plan === k.id);
    if (off.length) x.line(`未上车的 ${off.length} 个目标不计入本次发布`);
    const open = B.uniq(on.flatMap(t => x.c.work(t.id).filter(isOpen).map(q => q.id)));
    if (open.length) x.line(`未完成的 ${open.length} 项任务仍须完成，并继续占用人力`);
    if (linked().on) x.line(x.S.local, 9);
    x.after((c, S) => {
      for (const id of B.uniq(on.map(t => x.c.demandOf(t.id).id))) {
        const d = x.s.demands[id];
        x.line(S.sp(`${d.name}${sentText(c, S, id, [], x.p.on).replace('：', '，')}`));
        x.tell([d.by], `已发布：${d.name}（${S.shift(k.id)}）。${S.progress(id)}`, { kind: 'demand', id });
      }
    });
    x.log('shift', k.id, `确认发布：${x.S.shift(k.id)}，交付 ${on.length} 个目标`, { reason: x.reason });
    x.tell([...byRole(x.s, '测试经理'), ...byRole(x.s, '开发组长')], `班次已发布：${x.S.shift(k.id)}`, sl(k.id));
  }
});

export const shiftReport = def('shift.report', {
  in: { ...ON, on: day, ...RES },
  name: '补填发布结果',
  need: 4,
  train: ofShift,
  gate: (c, p) => (SH(c, p).released ? null : '班次尚未发布，请先确认发布'),
  form: (c, p, S) => {
    const r = SH(c, p).released!;                                // gate 拦过没发布的
    return {
      title: `补填发布结果：${S.shift(p.shiftId)}`,
      now: [`实际发布日期：${S.date(r.on)}`],
      vals: { on: r.on, defects: r.defects ?? null, testPd: r.testPd ?? null, reason: '' },
      note: '发布后缺陷和全量测试实际工作量均可不填'
    };
  },
  check: (c, p, S) => {
    const r = SH(c, p).released!,
      seal = c.shift[p.shiftId].seal,
      on = p.on === undefined ? r.on : p.on,
      same = on === r.on && RESULT.every(({ f }) => p[f] === undefined || p[f] === (r[f] ?? null));
    return {
      errors: [
        V.date(on, 'on', '请填写实际发布日期'),
        on && on !== r.on && on > c.today ? { field: 'on', text: '实际发布日期不能晚于今日' }
          : on && on !== r.on && on < seal ? { field: 'on', text: `实际发布日期不能早于封版日 ${S.date(seal)}` }
          : null,
        ...resultErr(p),
        same ? { field: null, text: '内容未变化，无需保存' } : null
      ],
      needReason: on !== r.on ? '请填写更改实际发布日期的原因' : ''
    };
  },
  run: x => {
    const k = x.s.shifts[x.p.shiftId], r = k.released!, S = x.S, ch: string[] = [], was = r.on;
    if (x.p.on && x.p.on !== r.on) {
      r.on = x.p.on;
      ch.push(`实际发布日期：${S.date(was)} → ${S.date(r.on)}`);
      const ts = B.list(x.s.targets).filter(t => t.released && t.released.shiftId === k.id);
      for (const t of ts) if (t.released) t.released.on = r.on;
      x.tell([...ts.map(t => x.c.demandOf(t.id).by), ...mgrs(x.s, [k.trainId])], `实际发布日期已更改：${S.shift(k.id)}改为 ${S.date(r.on)}`, sl(k.id));
    }
    for (const { f, name, text } of RESULT) {
      const v = x.p[f], old = r[f] ?? null, say1 = (n: number | null) => (n === null ? '未填写' : text(n));
      if (v === undefined || v === old) continue;
      if (v === null) delete r[f];
      else r[f] = v;
      ch.push(`${name}：${say1(old)} → ${say1(v)}`);
    }
    x.title = `已更新发布结果：${S.shift(k.id)}`;
    x.link = sl(k.id);
    ch.forEach(t => x.line(t));
    x.log('shift', k.id, `更新 ${k.no} 的发布结果：${ch.join('，')}`);
  }
});

export { releases, flying, defItems as moveItems, used as trainUsed, list as boardList };
