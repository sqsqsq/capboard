// 统一说法：日期、名字、三种意思（能不能赶上、做到哪一步、和期望比）、风险。
// sayer(c) 用指定的计算结果说话（预览里用改过的数据）；say.* 用当前数据。
import * as B from './base.ts';
import { started, stateNow } from './ctx.ts';
import { calc, isOpen } from './calc.ts';
import { ver } from './source.ts';
import { assigners, byRole, headsTold, mgrs, seAll } from './act.ts';
import { dutyOf, groupsOn, headsOf } from './crew.ts';
import { exec } from './act-exec.ts';
import type { BusyItem, Calc, DayLoad, DepLink, Stretch, TaskDates, Want } from './calc.ts';
import type { Ar, Ask, Day, Demand, Id, Link, Need, Other, Person, Reply, ShiftRule, Sr, State, Target, Task, Train, TrainRule } from './types.ts';

/** 颜色的意思：ok 绿、bad 红、warn 黄、idle 灰、done 已过去、back 退回 */
export type Tone = 'ok' | 'bad' | 'warn' | 'idle' | 'done' | 'back' | '';
export interface Word { word: string; tone: Tone }
/** 可以夹着空的，拼句子时去掉 */
type Bits = readonly (string | false | 0 | null | undefined)[];

/** 任务现在在谁手上 */
export interface Hand {
  /** 内部值，只给判断用 */
  code: '' | '等分工' | '退回' | '等接单' | '待核实' | '等定人' | '过期';
  word: string;
  tone: Tone;
  /** 前面的记号：dash 虚线圈、ok 绿勾、bad 红菱、back 退回 */
  mark: 'ok' | 'bad' | 'back' | 'dash' | 'warn';
  sub: string;
  late: boolean;
  who: Id[];
  whoText: string;
  /** 自己答的日子来得及，是被哪条拖晚的 */
  held?: Id;
  /** 短的一句 */
  brief?: string;
}

/** 赶不上是因为什么 */
export interface Cause {
  code: '未上车' | '对方晚' | '做不完' | '已封版';
  text: string;
  linkId?: string;
  taskIds?: Id[];
  late?: number;
}

export type RiskCode = '赶不上'
  | '合入后新增'
  | '待选修复'
  | '还没说清依赖'
  | '对方没安排'
  | '对方计划晚'
  | '按进度晚'
  | '等返修'
  | '该做完了'
  | '人排多了'
  | '测试晚于封版'
  | '没有余量'
  | '没有 RR'
  | '没定人'
  | '测试待核实'
  | '版本未改挂';
/** 点一下能办的事 */
export interface Todo { type: string; payload: Record<string, unknown> }
/** 一条风险 */
export interface Risk {
  code: RiskCode;
  title: string;
  text: string;
  tone: Tone;
  /** 谁能处理 */
  who: Id[];
  to: Link;
  act: Todo | null;
  targetId: Id;
  linkId: string | null;
}

/** 能不能赶上 */
export interface Fit {
  code: '不用看' | '没排期' | '赶不上' | '有风险' | '赶得上' | '没定人' | '没有 RR';
  word: string;
  text: string;
  tone: Tone;
}
export interface Verdict { text: string; why: string; tone: Tone }

/** 全量测试的人天：need 要多少，short 总共还缺，gap 其中没分到组的 */
export interface FullNeed { need: number; short?: number; gap?: number; from?: Day | null; to?: Day | null; days?: number }

/** 只管怎么写的几句，不看数据 */
interface Words {
  sp(t: unknown): string;
  date(d: Day | null | undefined | false | ''): string;
  dateW(d: Day | null | undefined): string;
  month(d: Day): string;
  range(a: Day | null | undefined, b?: Day | null): string;
  pct(n: number): string;
  pd(n: number): string;
  shiftAt(train: Pick<Train, 'name'>, no: string): string;
  local: string;
  waitFor(names: string[]): string;
  dot(t: string | null | undefined): string;
  fullLack(short: number): string;
  fullSay(o: FullNeed): string;
  join(a: Bits, n?: number): string;
  term(w: string): string;
}

/** 照一份推算结果说话 */
export interface Say extends Words {
  s: State;
  person(id: Id | null | undefined): string;
  people(ids: Id[]): string;
  asker(d: Pick<Demand, 'by'>): string;
  group(id: Id | null | undefined): string;
  train(id: Id): string;
  no(id: Id): string;
  shift(id: Id | null | undefined, how?: 'short' | 'date' | 'seal'): string;
  plan(tid: Id): string;
  at(tid: Id): string;
  version(id: Id): string;
  content(id: Id): string;
  target(id: Id): string;
  targetShort(id: Id): string;

  nameParts(t: Task): { head: string; tail: string };
  nameOf(t: Task): string;
  task(id: Id): string;
  taskFull(id: Id): string;
  subject(t: Task): string;
  who(t: Task): string;
  /** 差人的时候说清楚：剩余的几份各是多少，补齐了哪天做完。不差人是空的 */
  spread(t: Task): string;
  /** 每天投入多少；逐人不一样的分别写 */
  pace(t: Task): string;
  owner(t: Task): string;

  shared(id: Id): boolean;
  point(t: Task): '设计' | '测试' | '联调' | '提测';
  can(t: Task): string;
  dueName(t: Task): string;
  reach(t: Task): string;
  keepPlan(t: Task, end: Day): string;
  keepFine(t: Task, l: Want[]): string;
  lateTitle(t: Task, n: number, said?: boolean): string;
  byLead(t: Task): boolean;
  dayOf(t: Task, on?: Day | null): string;
  lateWhy(tid: Id): string;
  /** 内部值，只给判断用；显示用 assign、toAssign */
  man(gid: Id | null): '定人数' | '定人';
  keep(gid: Id | null): string;
  assign(gid: Id | null): string;
  toAssign(gid: Id | null): string;
  /** 这个组找谁：在岗的正副组长，正组长在前；都请假了就是正组长 */
  leadOf(gid: Id | null): Person | null;
  /** 这个人今天在哪几个组，写在一起 */
  homes(id: Id): string;
  /** 组长的名字，几位都写 */
  leadNames(gid: Id | null): string;
  /** 这项工作现在找谁：负责人，没定人的是组长，没分工的是 SE */
  whose(t: Task): string;
  /** 这条需求的分工等谁：指定的 SE，没指定的是 SE 组长 */
  seOf(did: Id): Id[];
  /** 几班的全量测试（开发修复）、需求外工作凑到一起超的：是哪几件。手上有任务的是空串 */
  clash(items: readonly BusyItem[]): string;
  leadAway(gid: Id | null): string;
  late(w: Pick<Want, 'shiftId' | 'late'>, t?: Task | null): string;
  askWord(a: Pick<Ask, 'nudge' | 'redo'>, g: string): string;
  handling(q: { t?: Task | null; ask?: Ask | null }, who: Id[]): string;
  front(t: Task): string;
  wish(t: Task): string;
  hand(t: Task, tid?: Id | null): Hand;
  unsplit(ts: Task[], brief?: boolean): string;
  added(tid: Id): string;
  unsized(id: Id): string;
  now(t: Task): { text: string; sub: string; tone: Tone; mark: Hand['mark'] | '' };
  replyText(r: Reply | null | undefined, t?: Task | null): string;

  basis(w: Pick<Want, 'basis'>): string;
  wantLine(ws: Want[], from?: boolean, name?: string): string;
  leadSay(was: number, now: number, on: Day, name?: string | null): string;
  wantAt(w: Pick<Want, 'shiftId'>): string;
  basisNote(ws: Pick<Want, 'basis'>[]): string;
  goneText(tid: Id): string;
  wantWhy(w: Want): string;
  wantText(w: Want, full?: boolean): string;
  pdBy(t: Pick<Task, 'pd' | 'refPd' | 'reply'>): string;
  ready(tid: Id): { ok: boolean; lack: string };
  saidLate(t: Task): string;
  stuck(t: Task): Id | null;
  noDate(t: Task): Id | null;
  endWord(t: Task): '完成测试' | '标记可联调' | '提测' | '完成';
  endNow(t: Task): string;
  dueText(t: Task): string;
  endText(t: Task): string;
  ahead(t: Task): string;
  waitDay(t: Task): string;
  days(t: Task): string;
  doneBy(t: Task): string;
  waitOn(t: Task): string;

  taskState(t: Task): Word;
  devDone(tid: Id): boolean;
  mergeWord(tid: Id): string;
  /** 这几个目标都没分过工时怎么说：都只有设计的是“开发待分工”；有一个分过的是空串 */
  bare(...tids: Id[]): '' | '待分工' | '开发待分工';
  step(tid: Id): Word;
  codeWord(codes: Hand['code'][]): '待分工' | '已退回' | '待接单' | '待分配';
  lackWord(tid: Id): string;
  causes(tid: Id, shiftId: Id): Cause[];
  linkName(l: Pick<DepLink, 'needId' | 'taskIds'>, short?: boolean): string;
  linkDue(l: DepLink): string;
  linkDay(l: DepLink): string;
  linkSay(l: DepLink): { text: string; tone: Tone };
  riskShort(r: Risk): string;
  lateWork(id: Id): { title: string; why: string };
  upName(n: Need): string;
  saidText(tid: Id): string;
  lack(tid: Id): string[];
  risks(tid: Id): Risk[];
  /** 看板改了班、DevOps 里还写着别的版本的单据。给 shiftId 就按改到那一班看，no 里的是正在处理的，不算 */
  stale(tid: Id, shiftId?: Id | null, no?: readonly string[]): string[];
  busyText(ids: Id[]): string;
  /** 需求外工作有多少：谁、几个人、每天多少；按总人天填的写总数 */
  otherSize(o: Other): string;
  overText(pid: Id, o: { from: Day; to: Day; last: Pick<DayLoad, 'used' | 'cap' | 'over' | 'leave'> & { items: readonly unknown[] } }): string;
  /** 人力不足的一段；没有 last 的直接给 over */
  gOver(o: { from: Day; to: Day; last?: { over: number }; over?: number }): string;
  gOverText(gid: Id, o: { from: Day; to: Day; last?: { over: number }; over?: number }): string;

  fit(tid: Id): Fit;
  why(tid: Id): string;
  /** 从 a 到 b 差几班 */
  apart(a: Id | null, b: Id | null): number;
  expect(tid: Id): { shiftId: Id | null; date: Day; text: string; short: string } | null;
  /** 换了火车、原来指定的班次不再有效，还没重新确认的 */
  oldExpect(tid: Id): { shiftId: Id | null; date: Day; text: string } | null;
  /** 没有期望时怎么说：迁移以后还没重新确认的写原期望，其余“产品未设置期望” */
  noExpect(tid: Id): string;
  gap(tid: Id): { days: number; shifts: number; agreed: boolean; tone: Tone; plain: string; text: string } | null;

  progress(did: Id): string;
  /** 收尾的需求：“已取消”“已关闭”；没收尾的是空的 */
  ended(d: Demand): string;
  /** 已全部发布、还有任务没做完：“，尚有 1 项任务未完成” */
  leftOpen(did: Id): string;
  /** 这几个目标最晚什么时候得有 RR：“须在 4 月 13 日封版前关联”。都没排期的是空的 */
  rrBy(ts: readonly Target[]): string;
  allOn(did: Id): string;
  contentProgress(cid: Id): string;
  contentExpect(cid: Id): string;
  contentState(cid: Id): { line: string; tone: Tone };
  contentVerdict(cid: Id): Verdict;
  lackWords(ids: Id[]): string;
  demandVerdict(did: Id): Verdict;

  /** word 是内部值，有几处拿它判断；显示用 show、text */
  shiftState(id: Id): Word & { text: string; show: string };
  shiftNow(id: Id): Word & { text: string };
  cycle(r: Pick<TrainRule, 'cycle'>): string;
  rule(r: ShiftRule): string;
}

// 中文和字母数字之间空一格
const sp = (t: unknown): string => String(t)
  .replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1 $2')
  .replace(/([A-Za-z0-9%])([\u4e00-\u9fff])/g, '$1 $2')
  .replace(/([\u4e00-\u9fff])“([^”]*)”/g, '$1“$2”')
  .replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g, '$1');
const md = (d: Day | null | undefined | false | ''): string => (d ? `${+d.slice(5, 7)} 月 ${+d.slice(8, 10)} 日` : '');
const WEEK = '日一二三四五六';
const F = { sp } as Words;                                     // 下面一个个补齐
// 任务的默认名字：列 + 内容名；内容名里已经带了这一列就不重复
// 交付目标按火车的先后排
// 不分部件的测试一列一条：同一项内容的按火车的先后摆，别的行不动
type Row = Pick<Task, 'phase' | 'componentId' | 'serves'>;
export const testOrder = <T extends Row>(s: State, ts: T[]): T[] => {
  const own = (t: T) => t.phase === '测试' && !t.componentId && t.serves.length > 0,
    cs = Object.keys(s.contents),
    at = Object.keys(s.trains),
    n = (t: T) => {
      const g = s.targets[t.serves[0]];
      return g ? cs.indexOf(g.contentId) * 1000 + at.indexOf(g.trainId) : -1001;
    },
    l = ts.filter(own).sort((a, b) => n(a) - n(b));
  let i = 0;
  return ts.map(t => (own(t) ? l[i++] : t));
};
export const byTrain = (s: State, ids: Id[]): Id[] => {
  const at = Object.keys(s.trains), n = (i: Id) => at.indexOf(s.targets[i]?.trainId);
  return ids.slice().sort((a, b) => n(a) - n(b));
};
export const taskName = (s: State, targetId: Id): string => {
  const g = s.targets[targetId], a = s.trains[g.trainId].short, b = s.contents[g.contentId].name;
  return b.includes(a) ? b : `${a} ${b}`;
};
F.date = md;
F.dateW = d => (d ? `${md(d)}（周${WEEK[B.weekday(d)]}）` : '');
F.month = d => `${+d.slice(0, 4)} 年 ${+d.slice(5, 7)} 月`;
F.range = (a, b) => (
  !a ? ''
    : !b || a === b ? md(a)
    : a.slice(0, 7) === b.slice(0, 7) ? `${+a.slice(5, 7)} 月 ${+a.slice(8, 10)}～${+b.slice(8, 10)} 日`
    : `${md(a)}～${md(b)}`
);
F.pct = n => `${Math.round(n)}%`;
F.pd = n => `${B.num(n)} 人天`;
F.shiftAt = (train, no) => `${train.name} · ${no}`;   // 全名“火车 A · 3 月班”；窄处用 S.shift(id, 'short')：“A · 3 月班”
F.local = '仅记录在看板中，不会修改 DevOps';   // 合入、上车、发布：抽屉底部和回执各说一次
F.waitFor = names => (names.length > 1 ? `待 ${names.length} 个组回复` : `待${names[0]}回复`);
F.dot = t => (!t || /[。？！；：]$/.test(t) ? t || '' : `${t}。`);     // 完整的一句，补上句号
// 全量测试的人力缺口：全站只从这两个函数取。short 是总共还缺的（没分到组的，加上分了组没落到人的），gap 是其中没分到组的；给了 from、to、days 就把日子写在前面
F.fullLack = short => (short > 0.05 ? `尚缺 ${B.num(short)} 人天` : '');
F.fullSay = ({ need, short = 0, gap = 0, from, to, days }) => {
  const un = Math.min(Math.max(0, gap), short),
    left = Math.round((short - un) * 10) / 10,
    day = from && to ? `${F.range(from, to)}${days ? `（${days} 天）` : ''}` : '';
  if (!(need > 0)) return F.sp(`${day}${day ? '，' : ''}总工作量待填写`);
  const where = un > 0.05 && left > 0.05 ? `${B.num(un)} 人天未分到组，${B.num(left)} 人天未分配人员` : un > 0.05 ? '未分到组' : '未分配人员';
  return F.sp(
    `${day}共需 ${B.num(need)} 人天，${short > 0.05 ? `已安排 ${B.num(Math.round((need - short) * 10) / 10)} 人天，${F.fullLack(short)}（${where}）` : '已全部安排'}`
  );
};
F.join = (list, n) => {
  const a = list.filter(Boolean);
  return n && a.length > n ? `${a.slice(0, n).join('、')}等 ${a.length} 个` : a.join('、');
};

const TERMS: Record<string, string> = {
  RR: '产品需求在 DevOps 中的正式单号。一个 RR 可以分多次、在多列火车上交付',
  SR: 'RR 下的系统需求，对应具体的部件和版本',
  AR: 'SR 下的具体开发工作',
  合入: '代码已合并到该班次发布的版本。一项交付内容所需的代码全部合并后，才算合入',
  封版: '班次的代码截止日。当日下班前未合入的内容，不能随该班次发布',
  上车: '确认随该班次发布。代码合入后即可上车，测试可以继续进行',
  全量测试: '封版后，对整个版本进行的完整测试',
  众测: '正式发布前，由一批内部用户试用',
  发布: '正式向用户发布。发布后才算交付',
  交付内容: '需求中可以独立描述、独立交付的一部分功能',
  交付目标: '一项交付内容在一列火车上的一次交付',
  期望: '产品希望交付的班次或日期',
  计划: '产品与研发确认的班次，确认后即为承诺',
  预计: '按当前人力和进度估算的班次。通常与计划一致，无法按期时才会延后',
  共用: '一项工作同时用于多个交付目标，工作量只计一次',
  补丁: '在两个常规班次之间临时增加的班次',
  部件版本: '部件的版本号，例如 CloudE 1.0.199.399',
  封版前就绪天数: '该部件的代码须在封版前多少个工作日合入',
  最晚就绪日: '按目标班次倒推得出。测试工作量未估算时，开发暂按封版日计算，估算后可能提前',
  联调截止日: '多个交付目标共用的开发工作，最晚达到联调条件的日期，按目标班次倒推得出',
  提测截止日: '只用于一个交付目标的开发工作，最晚交付测试的日期，按目标班次倒推得出',
};
F.term = w => B.pick(TERMS, w) || '';

/** 只看状态、不算日期的叫法，导出的文件用；页面要看能不能开始、有没有到期，用 S.taskState */
export const taskWord: Record<Task['state'], string> = {
  等分配: '待分配', 等开始: '未开始', 进行中: '进行中', 等修复: '待返修', 等确认返修: '待确认返修', 已完成: '已完成', 已取消: '已取消'
};

/** 登记合入以后返修又做完了，还要再登记一次 */
const FIXED = '修复待合入';
/** 计划的那一班已经发布，却没登记它上车：确认上车的入口关了，只能另排 */
export const LEFT = '计划班次已发布，待重新安排';
const BARE = ['待分工', '开发待分工'], said = new WeakMap<Calc, Say>();
export const sayer = (c: Calc): Say => {
  const had = said.get(c);
  if (had) return had;
  const s = c.s, S = { ...F, s } as Say;                       // 方法在下面一个个补齐，返回时是全的
  said.set(c, S);
  const NONE: Partial<TaskDates> = {};
  const datesOf = (t: Task): Partial<TaskDates> => c.task[t.id] || NONE;
  // 同一句话一份数据只算一次，每个 once 自己一张表
  const once = <R>(f: (id: Id) => R): ((id: Id) => R) => {
    const memo = new Map<Id, R>();
    return id => {
      const was = memo.get(id);
      if (was !== undefined) return was;
      const r = f(id);
      memo.set(id, r);
      return r;
    };
  };
  // 导入、升级、每天自动做的，经手人是“系统:…”，不在名单里
  S.person = id => B.pick(s.people, id)?.name || (id?.startsWith('系统:') ? '系统' : '待分配');
  S.people = ids => F.join(ids.map(S.person));
  S.asker = d => (d.by ? S.person(d.by) : '产品负责人待定');
  S.group = id => B.pick(s.groups, id)?.name || '待指定负责组';
  S.train = id => s.trains[id].name;
  S.no = id => s.shifts[id].no;
  S.shift = (id, how) => {
    const sh = B.pick(s.shifts, id);
    if (!sh) return '未排期';
    const t = s.trains[sh.trainId], x = c.shift[sh.id];
    if (how === 'short') return `${t.short} · ${sh.no}`;
    const name = F.shiftAt(t, sh.no);
    if (how === 'date') return `${name}（${md(sh.released ? sh.released.on : x.release)}${sh.released ? '已发布' : '发布'}）`;
    if (how === 'seal') return `${name}（${md(x.seal)}封版）`;
    return name;
  };
  // 计划和预计一样只写一个，不一样两个都写。at 前面带上哪列火车
  S.plan = tid => {
    const t = s.targets[tid], f = c.target[tid].forecast;
    return t.withdrawn ? '已撤出'
      : t.released ? S.no(t.released.shiftId)
      : t.board ? S.no(t.board.shiftId)
      : !t.plan ? '未排期'
      : f === t.plan ? S.no(t.plan)
      : sp(`计划 ${S.no(t.plan)}，${f ? `预计 ${S.no(f)}` : '后续班次待安排'}`);
  };
  S.at = tid => {
    const t = s.targets[tid], w = S.plan(tid);
    return t.withdrawn || !(t.released || t.board || t.plan) ? w : `${s.trains[t.trainId].short} · ${w}`;
  };
  S.version = id => {
    const v = B.pick(s.versions, id);
    return v ? B.verName(s.components[v.componentId].name, v.no) : id;
  };
  S.content = id => s.contents[id].name;
  S.target = id => {
    const t = s.targets[id];
    return `${s.contents[t.contentId].name} · ${s.trains[t.trainId].name}`;
  };
  S.targetShort = id => {
    const t = s.targets[id];
    return `${s.contents[t.contentId].name} · ${s.trains[t.trainId].short}`;
  };
  // 任务名：“消息同步 · CloudE 开发”。存着的名字是“内容 部件”，显示时拆开；内容在几列火车上、测试只给一列的，写明是哪列火车
  S.nameParts = B.memo(t => {
    const g = s.targets[t.serves[0]],
      k = g && s.contents[g.contentId],
      n = sp(t.name),
      a = k ? sp(k.name) : '',
      part = t.componentId && s.components[t.componentId]?.name,
      m = /^(.*?)（(?:给 |火车 )?([^（）]+)）$/.exec(n),
      // 几列各测各的，任务名后面自动带着“（给 B）”，存的是当时的简称：照它测的那一列写，火车改了名也对得上
      auto = t.phase === '测试' && t.componentId && t.serves.length === 1 && n.includes('（给 '),
      lane = m && (auto ? s.trains[g.trainId] : B.list(s.trains).find(r => r.short === m[2])),
      own = m && lane ? m[1].trim() : n;
    const rest = a && own.startsWith(a) && own !== a ? own.slice(a.length).trim() : '', tail = lane ? `（${lane.name}）` : '';
    if (rest && part && rest === part) return { head: `${a} · ${part}`, tail };
    // 引入时一个 AR 拆到几个部件，任务名存成“AR 名 部件”
    if (part && (t.arNos || []).length && own.endsWith(` ${part}`))
      return { head: `${own.slice(0, -part.length).replace(/[\s·]+$/, '')} · ${part}`, tail };
    const many = own === a
      && t.phase === '测试'
      && !t.componentId
      && t.serves.length === 1
      && c.targetsOf(g.contentId).filter(x => !x.withdrawn).length > 1;
    return { head: many ? `${a} · ${s.trains[g.trainId].name}` : own, tail };
  });
  // 用户自己把“开发”写进任务名的，不再重复
  S.nameOf = t => {
    const q = S.nameParts(t);
    return sp(`${q.head}${q.head.endsWith(t.phase) ? '' : ` ${t.phase}`}${q.tail}`);
  };
  S.task = id => S.nameOf(s.tasks[id]);
  // 任务名里已经带着需求名，就不再说一遍
  S.taskFull = id => {
    const d = s.demands[s.tasks[id].demandId].name, w = S.task(id);
    return w.includes(sp(d)) ? w : sp(`${d} · ${w}`);
  };
  // 不带阶段的任务名，后面接“联调计划晚 3 天”“预计晚 3 天提测”
  S.subject = t => {
    const q = S.nameParts(t);
    return sp(`${q.head}${q.tail}`);
  };
  S.who = t => {
    // 按名单的组先定了几个人、还没点够名的，差几个写出来
    const more = t.state !== '等分配' && S.man(t.groupId) === '定人' ? Math.max(0, (t.count || 0) - t.people.length) : 0, lack = more ? `${B.num(more)} 人待分配` : '';
    return t.people.length ? [S.people(t.people), lack].filter(Boolean).join('、')
      : lack ? lack
      : t.groupId ? (t.state === '等分配' ? S.toAssign(t.groupId) : `${S.group(t.groupId)} ${c.size(t)} 人`)
      : '待指定负责组';
  };
  S.pace = t => {
    const own = t.people.filter(i => t.ratios?.[i] !== undefined);
    return !own.length ? `每天投入 ${t.ratio}%`
      : `每天投入${t.people.map(i => `${S.person(i)} ${t.ratios![i] ?? t.ratio}%`).join('、')}${(t.count || 0) > t.people.length ? `，待分配的每人 ${t.ratio}%` : ''}`;
  };
  S.spread = t => {
    const k = c.spread(t), n = c.crew(t).gap, end = c.fillEnd(t);
    return !n || !(k.gap + k.later) ? '' : sp([
      `剩余 ${B.num(c.leftNow(t))} 人天：${[k.doing && `已安排 ${B.num(k.doing)} 人天`, k.gap && `待分配 ${B.num(k.gap)} 人天`, k.later && `待重排 ${B.num(k.later)} 人天（已过原计划）`].filter(Boolean).join('、')}`,
      end && `补齐 ${B.num(n)} 人后预计 ${md(end)}完成`
    ].filter(Boolean).join('；'));
  };
  S.owner = t => (t.ownerId ? S.person(t.ownerId) : '负责人待定');

  /* ---- 没定人的任务现在怎样、在谁手上：字和记号都从这里取，页面不自己拼 ---- */
  // 日期节点跟着任务说：多列火车共用的是联调，只给一列的是提测
  S.shared = once(id => B.list(s.versions).some(v => v.componentId === id && B.uniq(ver.shifts(s, v.id).map(k => k.trainId)).length > 1));
  S.point = t => (
    t.phase === '设计' ? '设计'
      : t.phase === '测试' || t.phase === '配合测试' ? '测试'
      : B.uniq(t.serves.map(i => s.targets[i]?.trainId)).length > 1 ? '联调'
      : '提测'
  );
  // 配合测试跟着测试走，没有提测这一步
  S.can = t => (t.phase === '配合测试' ? '随测试完成' : { 设计: '可完成设计', 测试: '可完成测试', 联调: '可联调', 提测: '可提测' }[S.point(t)]);
  S.dueName = t => `${S.point(t)}截止日`;
  // 晚几天的标题。组长回复的叫计划，系统按进度算的叫预计
  S.reach = t => ({ 设计: '完成设计', 测试: '完成测试', 联调: '达到联调条件', 提测: '提测' }[S.point(t)]);   // 只用在问句里：“能否在 3 月 9 日前达到联调条件？”
  // 按 end 这个日子，要它的几个目标怎样：排了的说计划不变，没排的只说赶不赶得上截止日，不说能不能发布
  const goal = (w: Want) => B.pick(s.targets, w.targetId),
    trainOf = (w: Want) => B.pick(s.trains, goal(w)?.trainId)?.name,
    planned = (w: Want) => !!goal(w)?.plan,
    names = (l: Want[]) => S.join(B.uniq(l.map(trainOf)), 2),
    kept = (l: Want[]) => `${S.join(B.uniq(l.map(w => S.shift(goal(w)?.plan))), 2)}计划不变`;
  S.keepPlan = (t, end) => {
    const l = c.needsOf(t).flatMap(w => (w.targetId && w.by && c.live(s.targets[w.targetId]) ? [{ ...w, by: w.by }] : [])),
      ok = l.filter(w => end <= w.by),
      set = ok.filter(planned),
      free = ok.filter(w => !planned(w)),
      late = l.filter(w => end > w.by);
    if (set.length === l.length) return '交付计划不变';
    return sp(
      [
        set.length && kept(set),
        free.length && `${names(free)}${B.uniq(free.map(trainOf)).length > 1 ? '均' : ''}赶得上${S.dueName(t)}`,
        late.length && `${names(late)}仍晚 ${Math.max(...late.map(w => B.daysBetween(w.by, end)))} 天`
      ]
        .filter(Boolean)
        .join('，')
    );
  };
  // 别的目标改班次，这几个本来就赶得上的怎样
  S.keepFine = (t, l) => {
    const set = l.filter(planned), free = l.filter(w => !planned(w)), at = B.uniq(free.map(w => w.shiftId && S.no(w.shiftId)));
    return sp(
      [set.length && kept(set), free.length && `${names(free)}仍赶得上${at.length === 1 && at[0] ? `${at[0]}的` : ''}${S.dueName(t)}`]
        .filter(Boolean)
        .join('，')
    );
  };
  S.lateTitle = (t, n, said) => sp(`${S.subject(t)} ${S.point(t)}${said ? '计划' : '预计'}晚 ${n} 天`);
  // 现在这个日子是组长回复的，不是系统算的
  S.byLead = t => !!c.said(t) && c.said(t) === c.task[t.id]?.end;
  // 这份工作哪天就绪：组长回复的写谁回复，算出来的写预计
  S.dayOf = (t, on = c.task[t.id]?.end) => sp(
    !on ? '日期待定' : c.said(t) === on ? `${S.group(t.groupId)}回复 ${md(on)}${S.can(t)}` : `预计 ${md(on)}${S.can(t)}`
  );
  // 按人数安排的组不分配到个人。man、manDo 是内部值，只给判断用；显示用 assign、toAssign
  // 计划要延期的：计划哪班、预计哪班，因为什么
  // 首页说明最多 58 个字：预计哪天、晚几天都写了，截止日那天就不再写
  S.lateWhy = tid => {
    const { plan } = s.targets[tid], k = plan && S.causes(tid, plan)[0];
    return sp(`${S.plan(tid)}${k && k.text ? `。${k.text.replace(/（\d+ 月 \d+ 日）(?=\s*\d+ 天$)/, ' ')}` : ''}`).replace(/ {2,}/g, ' ');
  };
  const groupOf = (gid: Id | null) => B.pick(s.groups, gid);
  S.man = gid => (groupOf(gid)?.mode === '人数' ? '定人数' : '定人');
  S.keep = gid => `接单后暂不占用产能，确认${S.man(gid) === '定人' ? '分配' : '人数'}后生效`;
  S.assign = gid => (S.man(gid) === '定人' ? '分配人员' : '安排人数');
  S.toAssign = gid => (S.man(gid) === '定人' ? '待分配' : '待安排人数');
  S.leadOf = gid => {
    const id = dutyOf(s, gid)[0] || headsOf(s, gid)[0];
    return id ? s.people[id] : null;
  };
  S.homes = id => F.join(groupsOn(s.people[id], s.today).map(S.group), 4);
  S.leadNames = gid => {
    const l = dutyOf(s, gid);
    return F.join((l.length ? l : headsOf(s, gid)).map(S.person), 3);
  };
  S.seOf = did => {
    const l = seAll(s, s.demands[did]), lead = byRole(s, 'SE 组长');
    return l.length > 1 && lead.length ? lead : l;
  };
  S.whose = t => (
    t.ownerId ? S.person(t.ownerId)
      : !t.groupId || S.hand(t).code === '退回' ? F.join(S.seOf(t.demandId).map(S.person), 2)
      : S.leadOf(t.groupId) ? S.person(S.leadOf(t.groupId)!.id) : S.group(t.groupId)
  );
  S.clash = items => {
    if (items.some(i => i.taskId) || !items.some(i => i.shiftId)) return '';
    const at = (kind: string) => B.uniq(items.filter(i => i.shiftId && i.kind === kind).map(i => S.shift(i.shiftId!, 'short')));
    return sp(`${[
      ...['全量测试', '开发修复'].flatMap(k => (at(k).length ? `${at(k).join('、')} 的${k}` : [])),
      ...(items.some(i => !i.shiftId) ? ['需求外工作'] : [])
    ].join('和')}重叠`);
  };
  // 组长不在：请假到哪天，或者没有组长
  S.leadAway = gid => {
    const p = S.leadOf(gid), l = p && c.leave(p.id, s.today);
    return !p ? sp(`${S.group(gid)}暂无组长`) : l ? sp(headsOf(s, gid).length > 1 ? '正副组长今日均请假' : `组长请假至 ${md(l.to)}`) : '';
  };
  // 晚几天：给了任务的，写明晚的是联调、提测还是测试，不和版本延期混
  S.late = (w, t) => sp(`${t && t.phase ? S.point(t) : ''}晚 ${w.late} 天${S.wantAt(w) ? `（${S.wantAt(w)}）` : ''}`);
  // 前面还有没回复的：他答的日子先不进预计
  // 对不上日子的，办到哪一步：请过的写待哪个组回复，没请过的写待谁协调
  S.askWord = (a, g) => (a.nudge ? `提醒${g}` : a.redo ? `请${g}重新确认` : `请${g}提前`);
  S.handling = (q, who) => sp(q.t && q.ask ? `已${S.askWord(q.ask, S.group(q.t.groupId))}，待回复` : who.length ? `待${S.people(who)}协调` : '');
  S.front = t => {
    const k = t.after.map(i => s.tasks[i]).find(k => k && isOpen(k) && c.guessy(k));
    if (!k) return '';
    const q = S.point(k), day = `${q}${['联调', '提测'].includes(q) ? '' : '完成'}日期`, part = B.pick(s.components, k.componentId);
    return sp(k.groupId ? `${S.group(k.groupId)}尚未确认${part ? `${part.name} 的` : `“${S.task(k.id)}”的`}${day}` : `等待前序${k.phase}确认${day}`);
  };
  // 请人提前时，要他答的那个日子叫什么
  S.wish = t => (S.point(t) === '联调' ? '期望联调日期' : '期望就绪日期');
  // 设计、配合测试由组长直接定人，不用接单；开发、测试先由组长接。mark：dash 虚线圈、ok 绿勾、bad 红菱、back 退回
  // tid：只看给这一个目标的，别的目标晚了不算到它头上
  S.hand = (t, tid) => {
    const r = (code: Hand['code'], word: string, tone: Tone, who: (Id | null | undefined)[], o?: Partial<Hand>): Hand => {
      const l = B.uniq(who.filter(i => !!i)) as Id[];
      return {
        code,
        word: sp(word),
        tone,
        mark: tone === 'ok' || tone === 'bad' ? tone : tone === 'warn' ? 'back' : 'dash',
        sub: '',
        late: false,
        who: l,
        whoText: F.join(l.map(S.person)),
        ...o
      };
    };
    if (t.state !== '等分配') return r('', '', '', []);
    const p = S.leadOf(t.groupId),
      // 正副组长都能接单、分人；都不在岗的，找代办的人
      lead = assigners(s, t.groupId),
      a = t.reply,
      se = () => {
        const [own] = seAll(s, s.demands[t.demandId]);
        if (own && own === s.demands[t.demandId]?.seId) return [own];
        const q = B.pick(s.people, t.by);
        return q && q.active && q.roles.some(k => ['SE', 'SE 组长'].includes(k)) ? [q.id] : byRole(s, 'SE');
      };
    if (!t.groupId) {
      const l = seAll(s, s.demands[t.demandId]), own = !!l[0] && l[0] === s.demands[t.demandId]?.seId;
      return r('等分工', '待分工', 'idle', own ? l : byRole(s, 'SE'), own ? {} : { whoText: 'SE' });
    }
    if (a && a.how === '退回') return r('退回', `已退回：${a.reason}`, 'warn', se());
    if (a === null && t.had) return r('待核实', '已登记，待核实投入', 'idle', lead);
    if (a === null && ['开发', '测试'].includes(t.phase))
      return r('等接单', p ? '待接单' : `待接单，${S.leadAway(t.groupId)}`, 'idle', lead, { sub: p ? S.leadAway(t.groupId) : '' });
    if (!a) return r('等定人', S.toAssign(t.groupId), 'idle', lead);
    const { readyOn } = a, front = S.noDate(t);
    if (!readyOn) return r('等定人', front ? `已接单，待 ${S.task(front)} 确定就绪日` : '已接单，就绪日待定', 'idle', lead);
    if (c.stale(t)) return r('过期', `回复的就绪日 ${md(readyOn)}已过，仍${S.toAssign(t.groupId)}`, 'bad', lead);
    const w = c.needsOf(t).filter(k => !tid || k.targetId === tid),
      bad = w.filter(k => k.ok === false),
      end = md(c.endOf(t) || readyOn),
      sub = S.front(t);
    // 自己答的那天来得及，是前面的拖晚了
    const held = bad.length
      && c.task[t.id].held
      && bad.every(k => k.by && readyOn <= k.by)
      && t.after.map(i => s.tasks[i]).filter(k => k && isOpen(k)).sort(B.by(k => c.task[k.id].end || '')).pop();
    if (held)
      return r('等定人', `已按期接单，${S.toAssign(t.groupId)}`, 'warn', lead, {
        late: true,
        held: held.id,
        mark: 'warn',
        sub: sp(`受前序任务“${S.task(held.id)}”影响，预计 ${end}完成`)
      });
    if (bad.length)
      return r('等定人', `已接单，${end}${S.can(t)}`, 'bad', lead, {
        late: true,
        sub: sp([S.join(bad.map(k => S.late(k, t)), 2), sub].filter(Boolean).join('，'))
      });
    if (!w.some(k => k.by)) return r('等定人', `已接单，最早 ${end}${S.can(t)}`, 'idle', lead, { sub });
    const unsure = w.find(k => k.ok && k.unsure)?.unsure;
    if (unsure) {
      const soft = S.unsized(unsure);
      return r('等定人', `已接单，${end}${S.can(t)}`, 'idle', lead, {
        sub: [soft, sub].filter(Boolean).join('，'),
        brief: sp(`${end}${S.can(t)}，${soft}`)
      });
    }
    return r('等定人', `已按期接单，${S.toAssign(t.groupId)}`, 'ok', lead, { sub });
  };
  // 没人做的任务，全站只用这一句：两项以内写部件名，再多写几项；退回来的在前，brief 是短的一句。没有就是空串
  S.unsplit = (ts, brief) => {
    const say = (l: Task[], word: string) => {
      const ids = B.uniq(l.map(t => t.componentId)).filter(i => i !== null);
      const part = (i: Id) => {
        const test = l.length === ids.length && l.find(t => t.componentId === i)?.phase === '测试';
        return `${s.components[i].name}${test ? '测试' : ''}`;
      };
      return l.length && `${l.length < 3 && l.every(t => t.componentId) ? ids.map(part).join('、') : `${l.length} 项任务`}${word}`;
    };
    const un = ts.filter(c.loose);
    return sp(
      [say(un.filter(t => t.groupId), brief ? '已退回' : '已退回，待重新分工'), say(un.filter(t => !t.groupId), '待分工')]
        .filter(Boolean)
        .join(brief ? '，' : '；')
    );
  };
  // 登记合入以后又加了开发任务、又有返修的：合入记录还在，但要说清还差什么。没有就是空串
  S.added = tid => {
    const g = s.targets[tid],
      l = g.merged && !g.released ? c.work(tid).filter(k => isOpen(k) && ['设计', '开发'].includes(k.phase)) : [],
      un = l.filter(c.loose);
    if (l.length) return sp(`已合入，新增 ${(un.length ? un : l).length} 项开发${un.length ? '待分工' : '未完成'}`);
    const fix = c.unfixed(g);
    return !fix.length ? '' : fix.some(isOpen) ? '已合入，返修未完成' : FIXED;
  };
  S.unsized = id => `${s.tasks[id].phase}工作量待估`;
  // “现在怎样”那一列：全站只从这里取。自己答的来得及、被前面拖晚的，不算他晚
  S.now = t => {
    const h = S.hand(t);
    if (!h.word) {
      const k = S.taskState(t), i = c.task[t.id];
      return {
        text: k.word,
        sub: S.saidLate(t) && c.needsOf(t).some(w => w.ok === false) ? S.saidLate(t)
          : isOpen(t) && !i.guess && i.end ? `预计 ${md(i.end)}完成`
          : S.waitOn(t),
        tone: k.tone,
        mark: ''
      };
    }
    return { text: h.word, sub: h.sub, tone: h.mark === 'back' && h.code === '退回' ? 'back' : h.tone, mark: h.mark };
  };
  S.replyText = (r, t) => (
    !r
      ? ''
      : sp(
        `${S.person(r.by)}于 ${md(r.on)}回复：`
          + `${r.how === '退回' ? '退回' : r.readyOn ? `${md(r.readyOn)}${t ? S.can(t) : '就绪'}` : '已接单，就绪日待定'}`
          + `${r.reason ? `，${r.reason}` : ''}`
      )
  );
  // 每个交付目标哪天要。full：带上晚几天、为什么是这天
  S.basis = w => (w.basis === '期望' ? '（产品期望）' : w.basis === '版本' ? '（按部件版本推算）' : '');
  // 几班各自的截止日写在一行：“火车 A · 3 月班的提测截止日为 3 月 15 日”；两班以上“提测截止日：火车 A · 3 月班（3 月 15 日），火车 B · 3 月班（3 月 19 日）”。from：后面注明按什么计算；name：截止日叫什么
  S.wantLine = (ws, from, name = '最晚就绪日') => {
    const l: Want[] = [];
    for (const w of ws.filter(w => w.shiftId && w.by).sort(B.by('by'))) if (!l.some(k => k.shiftId === w.shiftId)) l.push(w);
    if (!l.length) return '';
    const how = l.every(w => w.basis === l[0].basis) ? B.pick({ 期望: '，按产品期望计算', 版本: '，按部件版本计算' }, l[0].basis) : '';
    const days = l.length === 1
      ? `${S.shift(l[0].shiftId)}的${name}为 ${S.date(l[0].by)}`
      : `${name}：${l.slice(0, 2).map(w => `${S.shift(w.shiftId)}（${S.date(w.by)}）`).join('、')}`;
    return sp(`${days}${l.length > 2 ? `，共 ${l.length} 个班次` : ''}${(from && how) || ''}`);
  };
  // 协调方案里“推后截止日”那一条：was、now 是封版前几个工作日，on 是能就绪的日子；几列火车都晚的，name 写明改的是哪一列
  S.leadSay = (was, now, on, name) => sp(`${name ? `${name}的` : ''}就绪要求由封版前 ${was} 个工作日改为${now ? ` ${now} 个工作日` : '封版当日'}，${md(on)}即可满足`);
  S.wantAt = w => (w.shiftId ? S.shift(w.shiftId, 'short') : '');
  // 截止日是照哪一班算的：已经排期的不用说
  S.basisNote = ws => {
    const b = B.uniq(ws.map(w => w.basis)),
      one: Record<string, string> = { 期望: '按产品期望的班次计算，尚未正式排期', 版本: '按部件版本对应的班次计算，尚未正式排期', 写的: '按 SE 指定的日期计算' };
    return !b.some(k => one[k]) ? '' : b.length === 1 ? one[b[0]] : '未排期的目标按产品期望或部件版本对应的班次计算';
  };
  S.goneText = tid => {
    const e = S.expect(tid);
    return e ? sp(`产品期望 ${e.shiftId ? S.shift(e.shiftId, 'short') : md(e.date)}，此前已无可用班次`) : '';
  };
  S.wantWhy = w => {
    const k = B.pick(s.tasks, w.push);
    return k ? sp(`${S.group(k.groupId)}的${k.phase}需 ${B.num(k.pd)} 人天`) : w.unsure ? `${S.unsized(w.unsure)}，截止日可能提前` : '';
  };
  S.wantText = (w, full) => sp(
    w.gone && w.targetId
      ? S.goneText(w.targetId)
      : [
        w.shiftId ? `${S.wantAt(w)}${S.basis(w)}` : w.by ? '' : '班次待定',
        w.by ? `截止日 ${md(w.by)}` : '',
        full && w.late ? `晚 ${w.late} 天` : ''
      ]
        .filter(Boolean)
        .join('，')
  );
  // 人天是谁估的
  S.pdBy = t => (t.pd ? (t.reply ? '组长预估' : 'SE 预估') : t.refPd ? 'DevOps 参考值' : '');
  S.bare = (...tids) => (tids.some(c.split) ? '' : tids.every(i => c.work(i).length) ? '开发待分工' : '待分工');
  // 没排计划的：每条工作都答了日子或者定了人，最早那一班才算数；不然写还差谁
  S.ready = once(tid => {
    const open = c.work(tid).filter(k => isOpen(k) && c.guessy(k)),
      of = (code: Hand['code']) => open.filter(k => S.hand(k).code === code),
      un = open.filter(c.loose),
      gs = (l: Task[]) => {
        const g = B.uniq(l.map(k => S.group(k.groupId)));
        return S.join(g, 2) + (g.length > 2 ? '组' : '');
      },
      ask = of('等接单'),
      had = of('待核实'),
      rest = open.filter(k => k.state === '等分配' && ['等定人', '过期'].includes(S.hand(k).code) && !c.said(k)),
      first = [ask.length && `${gs(ask)}尚未回复`, had.length && `${gs(had)}的投入待核实`, S.unsplit(un), !ask.length && !un.length && rest.length && `${gs(rest)}的就绪日待定`].filter(
        Boolean
      );
    const lack = S.bare(tid) || first.join('，');
    return { ok: c.split(tid) && !open.length && !!c.target[tid].earliest, lack: sp(lack) };
  });
  // 定了人以后，比接单时说的晚
  S.saidLate = t => {
    const a = t.reply, e = c.task[t.id]?.end;
    return a && a.how === '接' && a.readyOn && t.state !== '等分配' && isOpen(t) && e && e > a.readyOn
      ? sp(`比接单时回复的 ${md(a.readyOn)}晚 ${B.daysBetween(a.readyOn, e)} 天`)
      : '';
  };
  // 前面的还没估，这条先不算日子
  // 前面的还没估、没答，这条算不出日子：等的是哪一条。noDate 只认自己已经估了人天的；days 是哪几天，没有就写在等谁
  S.stuck = t => (isOpen(t) && c.waitOn(t.id)) || null;
  S.noDate = t => (t.pd > 0 || t.phase === '配合测试' ? S.stuck(t) : null);
  // 收尾叫什么：后面有测试的叫提测（几列火车共用的是可联调，和组长答的同一个词），测试叫完成测试，别的叫完成
  S.endWord = t => (
    t.phase === '测试' ? '完成测试' : ['开发', '返修'].includes(t.phase) && exec.awaited(c).has(t.id) ? (S.point(t) === '联调' ? '标记可联调' : '提测') : '完成'
  );
  S.endNow = t => {
    const w = S.endWord(t);
    return `请${w === '完成测试' ? '填写测试结论' : w === '完成' ? '标记完成' : w}；尚未完成的，请更新剩余工作量`;
  };
  // 预计哪天完成、截止日哪天：“预计 3 月 5 日完成，提测截止日 3 月 9 日”
  // 晚了的，写清晚于哪个截止日：“预计 3 月 17 日完成，晚于测试截止日（3 月 15 日，封版日）2 天”
  interface Due { by: Day; seal: boolean }
  const dueAt = (t: Task): Due | null => {
    const w = c.needsOf(t).filter(k => k.by).sort(B.by('by'))[0];
    return w && w.by ? { by: w.by, seal: !!w.shiftId && c.shift[w.shiftId].seal === w.by } : null;
  };
  const dueDay = (t: Task, w: Due) => `${S.dueName(t)} ${md(w.by)}${w.seal ? '（封版日）' : ''}`;
  S.dueText = t => {
    const i = datesOf(t), w = dueAt(t), end = !i.guess && i.end;
    return sp(
      [
        c.stalled(t) ? '等待接手，预计完成日待定' : end ? `预计 ${md(end)}完成` : '',
        !w ? ''
          : end === w.by ? `当日即${S.dueName(t)}`
          : end && end > w.by ? `晚于${S.dueName(t)}（${md(w.by)}${w.seal ? '，封版日' : ''}）${B.daysBetween(w.by, end)} 天`
          : dueDay(t, w)
      ]
        .filter(Boolean)
        .join('，')
    );
  };
  // 手上在做的一条：晚于计划、计划又不是截止日当天的，写和计划比；别的同 dueText
  // 首页的说明不超过 58 字，“封版日”不写
  S.endText = t => {
    const i = datesOf(t), w = dueAt(t), end = !i.guess && i.end, plan = t.plan && t.plan.end;
    return !end || !plan || end <= plan || (w && w.by === plan)
      ? S.dueText(t)
      : sp(`预计 ${md(end)}完成，比计划（${md(plan)}）晚 ${B.daysBetween(plan, end)} 天${w ? `；${S.dueName(t)} ${md(w.by)}` : ''}`);
  };
  // 在等谁：别的阶段写阶段，同一阶段写哪个组，同一个组、别的需求写哪一条
  S.ahead = t => {
    const k = B.pick(s.tasks, S.stuck(t));
    return !k ? ''
      : k.demandId !== t.demandId ? S.taskFull(k.id)
      : k.phase !== t.phase ? k.phase
      : k.groupId && k.groupId !== t.groupId ? S.group(k.groupId)
      : S.task(k.id);
  };
  S.waitDay = t => {
    const k = S.stuck(t);
    return k ? sp(`日期待定，须先估算“${S.task(k)}”的工作量`) : '';
  };
  S.days = t => {
    const i = datesOf(t);
    return S.range(i.start, i.end) || S.waitDay(t);
  };
  S.doneBy = t => {
    const e = datesOf(t).end;
    return e ? sp(`预计 ${S.date(e)}完成`) : S.waitDay(t);
  };
  S.waitOn = t => {
    const i = datesOf(t);
    return i.waitOn ? sp(`前序任务“${S.task(i.waitOn)}”的工作量待估，暂无法计算日期`) : '';
  };

  /* ---- 任务状态 ---- */
  S.taskState = t => {
    const i = c.task[t.id];
    if (t.state === '已完成') return { word: taskWord.已完成, tone: 'done' };
    if (t.state === '已取消') return { word: taskWord.已取消, tone: 'idle' };
    if (t.state === '等分配') {
      const h = S.hand(t);
      return { word: h.word, tone: h.tone };
    }
    if (t.state === '等确认返修') return { word: taskWord.等确认返修, tone: 'warn' };
    if (t.state === '等修复') return { word: taskWord.等修复, tone: 'warn' };
    if (t.state === '进行中')
      return c.stalled(t) ? { word: '等待接手', tone: 'bad' } : i.overdue ? { word: '已到期', tone: 'bad' } : { word: t.phase === '测试' ? (t.retest ? '复测中' : '测试中') : `${t.phase}中`, tone: 'ok' };
    const w = t.after.map(id => s.tasks[id]).filter(x => x && isOpen(x));
    if (w.length) return { word: '等待前序任务', tone: 'idle' };
    return { word: t.retest ? '待复测' : '可开始', tone: 'ok' };
  };

  /* ---- 做到哪一步 ---- */
  // “合入待确认”全站一个意思：开发已完成，还没登记合入。没做完的设计、开发、返修，或者一条任务都没有，都算开发未完成；测试没做完不影响
  S.devDone = tid => c.split(tid) && !c.work(tid).some(k => isOpen(k) && k.phase !== '测试');
  // 还没登记合入的目标现在怎样：没分工、没接单的照原来的说法
  S.mergeWord = tid => {
    const fix = c.unfixed(s.targets[tid]);
    if (fix.length) return fix.some(isOpen) ? '返修未完成' : FIXED;
    if (S.devDone(tid)) return '合入待确认';
    if (!c.split(tid)) return S.bare(tid);
    const l = c.work(tid).filter(k => k.phase !== '测试'), w = l.every(k => k.state === '等分配') ? S.codeWord(l.map(k => S.hand(k).code)) : '';
    return w === '待分工' || w === '待接单' ? w : '开发未完成';
  };
  S.step = once(tid => {
    const t = s.targets[tid],
      w = c.work(tid),
      open = w.filter(isOpen),
      has = (ph: Task['phase'], ...st: Task['state'][]) => open.some(k => k.phase === ph && st.includes(k.state));
    const r = (word: string, tone: Tone): Word => ({ word, tone });
    const ripe = () => (!t.plan || c.shift[t.plan].seal > s.today ? r('待封版', 'ok') : s.shifts[t.plan].released ? r(LEFT, 'warn') : r('待确认上车', 'ok'));
    if (t.withdrawn) return r('已撤出', 'idle');
    if (t.released) return r('已发布', 'done');
    if (t.board) return r('已上车，待发布', 'done');
    if (!t.merged && !c.split(tid)) return r(S.bare(tid), 'idle');
    if (!w.length) return ripe();
    if (has('返修', '等确认返修')) return r('待返修', 'warn');
    if (has('返修', '进行中', '等开始')) return r('返修中', 'warn');
    if (has('测试', '进行中')) return r(open.some(k => k.phase === '测试' && k.retest && k.state === '进行中') ? '复测中' : '测试中', 'ok');
    if (!open.length) return !t.merged ? r('已完成，合入待确认', 'ok') : c.codeIn(t) ? ripe() : r(FIXED, 'warn');
    const front = ['设计', '开发'].map(p => open.filter(k => k.phase === p)).find(a => a.length);
    // 还没定人的，说卡在哪一步。只剩测试没定的，前面带上“测试”
    const stuck = (l: Task[], ph = '') => {
      const at = l.filter(k => k.state === '等分配').map(k => S.hand(k).code);
      return !at.length ? null : at.includes('退回') ? r(`${ph}已退回，待分工`, 'warn') : r(ph + S.codeWord(at), 'idle');
    };
    if (!front) return stuck(open.filter(k => k.phase === '测试'), '测试') || r('待测试', 'ok');
    const p = front[0].phase;
    if (front.some(k => k.state === '进行中') || (p === '开发' && w.some(k => k.phase === '开发' && k.state === '已完成'))) return r(`${p}中`, 'ok');
    return stuck(front) || r(`待${p}`, 'idle');
  });
  // 几条没安排好的任务合起来叫什么：先说最靠前的一步。codes 是 S.hand 的 code
  S.codeWord = codes => (codes.includes('等分工') ? '待分工' : codes.includes('退回') ? '已退回' : codes.includes('等接单') ? '待接单' : '待分配');
  const lackCodes = (tid: Id) => c.work(tid).filter(k => k.state === '等分配').map(k => S.hand(k).code);
  S.lackWord = tid => S.bare(tid) || S.codeWord(lackCodes(tid));

  const lateBy = (due: Day | null, on: Day | null) => (due && on ? B.daysBetween(due, on) : 0);
  const planLate = (l: DepLink) => lateBy(l.by, l.planEnd);

  /* ---- 赶不上是因为什么 ---- */
  S.causes = (tid, shiftId) => {
    const t = s.targets[tid], x = c.shift[shiftId], no = S.no(shiftId), out: Cause[] = [];
    const miss = t.misses.find(m => m.shiftId === shiftId);
    if (miss) return [{ code: '未上车', text: sp(`未随 ${no}上车：${miss.reason}`) }];
    if (c.codeIn(t)) return s.shifts[shiftId].released ? [{ code: '未上车', text: sp(`${no}已发布，没有登记上车，待重新安排`) }] : [];
    const links = c.linksOfTarget(tid).filter(
      l => l.runBad && l.ready && l.by && l.ready > (l.needId ? l.by : c.codeBy(shiftId, B.pick(s.tasks, l.taskIds[0])?.componentId))
    );
    for (const l of links)
      out.push({
        code: '对方晚',
        linkId: l.id,
        taskIds: l.taskIds,
        late: l.lateDays,
        text: sp(`${S.linkName(l)}${S.linkDay(l)}，晚于${S.linkDue(l)}（${md(l.by)}）${l.lateDays} 天`)
      });
    const ORDER = ['设计', '返修', '开发', '测试'];
    for (const k of c.work(tid).filter(k => isOpen(k) && !c.guessy(k)).sort(B.by(k => ORDER.indexOf(k.phase)))) {
      const end = c.task[k.id].end, test = k.phase === '测试', own = !test || B.pick(s.components, k.componentId)?.testToo;
      const by = own ? c.codeBy(shiftId, k.componentId) : x.seal;
      if (end && end > by && !links.some(l => l.taskIds.includes(k.id)))
        out.push({
          code: '做不完',
          taskIds: [k.id],
          late: B.daysBetween(by, end),
          text: sp(
            `${S.task(k.id)}${c.said(k) === end ? `，${S.dayOf(k, end)}` : `预计 ${md(end)}完成`}`
              + `，晚于${by === x.seal ? '封版日' : test ? '测试截止日' : '代码就绪截止日'}（${md(by)}）${B.daysBetween(by, end)} 天`
          )
        });
    }
    if (x.seal < s.today) out.unshift({ code: '已封版', text: sp(`${no}已于 ${md(x.seal)}封版，${t.merged ? S.mergeWord(tid) : S.devDone(tid) ? '代码合入待确认' : '开发未完成'}`) });
    return out;
  };
  // 共用工作或依赖的上游叫什么
  S.linkName = (l, short) => {
    const nm = (id: Id) => (short ? s.tasks[id].name : S.task(id));
    if (!l.needId) return nm(l.taskIds[0]);
    const n = s.needs[l.needId];
    if (n.upKind === 'task') return nm(n.upId);
    if (n.upKind === 'out') return n.upId;
    const r = n.upKind === 'sr' ? s.srs[n.upId] : n.upKind === 'ar' ? s.ars[n.upId] : B.list(s.demands).find(d => d.rr === n.upId);
    return r ? (short ? r.name : `${r.name}（${n.upId}）`) : n.upId;
  };
  // 依赖哪天做完：只等一份工作、日子是组长回复的，写回复；系统算的叫预计完成，组长回复的才叫就绪。等正式发布的写发布
  const waitsShip = (l: DepLink) => B.pick(s.needs, l.needId)?.cond === '正式发布', linkDo = (l: DepLink) => (waitsShip(l) ? '发布' : '完成');
  // 看板以外的工作：日子是对方给的，只有一个，不分计划和预计
  const outside = (l: DepLink) => B.pick(s.needs, l.needId)?.upKind === 'out';
  S.linkDue = l => {
    const k = !waitsShip(l) && s.tasks[l.taskIds[0]];
    return k ? S.dueName(k) : '截止日';
  };
  S.linkDay = l => {
    if (outside(l)) return `，${md(l.ready)}就绪`;
    const up = l.taskIds.map(i => s.tasks[i]).filter(isOpen), k = up.length === 1 ? up[0] : null;
    return k && c.said(k) === l.ready ? `，${S.dayOf(k, l.ready)}` : `预计 ${md(l.ready)}${linkDo(l)}`;
  };
  // 依赖一句结论：计划哪天完成、晚几天；按当前进度能否按期；需要谁做什么
  S.linkSay = l => {
    const lead = (k: Task) => S.leadNames(k.groupId) || '待分配',
      up = l.taskIds.map(id => s.tasks[id]),
      k = up.find(isOpen) || up[0] as Task | undefined,
      by = md(l.by);
    if (l.done) return { text: '已满足', tone: 'done' };
    if (l.coarse) return { text: sp(`仅关联到 ${B.pick(s.needs, l.needId)?.upId}，明确具体的 SR 或 AR 后才能计算日期`), tone: 'warn' };
    if (outside(l)) {
      const due = by ? `，${l.runBad ? '晚于' : ''}截止日${l.runBad ? `（${by}）${l.lateDays} 天` : `为 ${by}`}` : '';
      return { text: sp(`${l.ready ? `${md(l.ready)}就绪` : '就绪日期待定'}${due}`), tone: l.runBad ? 'bad' : l.ready ? 'ok' : 'warn' };
    }
    if (!l.planEnd && !l.ready)
      return { text: sp(`尚未分配人员${by ? `，截止日为 ${by}` : ''}${k && k.groupId ? `。请${lead(k)}安排` : ''}`), tone: 'warn' };
    const plan = l.planEnd ? `计划 ${md(l.planEnd)}${linkDo(l)}` : '计划待定',
      head = !by ? `${plan}，当前目标未排期，暂不计算日期` : l.planBad ? `${plan}，晚于截止日（${by}）${planLate(l)} 天` : `${plan}，截止日为 ${by}`;
    const day = l.ready ? S.linkDay(l).replace(/^，/, '') : '',
      run = !by || !l.ready || (l.ready === l.planEnd && l.planBad)
        ? ''
        : `${day.startsWith('预计') ? `按当前进度${day}` : day}，${l.runBad ? `晚于截止日 ${l.lateDays} 天` : '可按期'}`;
    const ask = l.planBad && k ? `需${lead(k)}将计划完成日提前至 ${by}` : l.runBad && k ? `需${k.ownerId ? S.owner(k) : lead(k)}确认能否在 ${by}前完成` : '';
    return {
      text: sp([[head, run].filter(Boolean).join('；'), ask].filter(Boolean).join('。')),
      tone: l.runBad ? 'bad' : l.planBad ? 'warn' : 'ok'
    };
  };
  // 工作台上只写一句：哪天给、晚几天、来不来得及；请谁改留在明细和依赖图里
  S.riskShort = r => {
    const l = c.link(r.linkId);
    if (!l || r.code !== '对方计划晚')
      return r.code === '人排多了' ? r.text
        : !r.text || r.text === r.title ? r.title
        : ['没定人', '对方没安排'].includes(r.code) ? r.text
        : `${r.title}：${r.text}`;
    return sp(
      `${S.linkName(l).replace(/（[\w-]+）$/, '')}计划 ${md(l.planEnd)}${linkDo(l)}`
        + `，晚于截止日（${md(l.by)}）${planLate(l)} 天`
        + `${l.ready && !l.runBad ? `；预计 ${md(l.ready)}${linkDo(l)}，可按期` : l.ready && l.ready !== l.planEnd ? `；预计 ${md(l.ready)}${linkDo(l)}` : ''}`
    );
  };
  // 一份工作对不上等它的那些：标题和说明，SE、组长的工作台同一个说法
  S.lateWork = id => {
    const t = s.tasks[id],
      ls = c.linksOfTask(id).filter(l => l.runBad || l.planBad),
      must = c.must(id),
      i = c.task[id],
      bad = ls.filter(l => l.runBad),
      hit = B.uniq((bad.length ? bad : ls).map(l => S.target(l.targetId)));
    const by = `${S.dueName(t)}为 ${md(must)}`, said = c.said(t) === i.end, planEnd = t.plan && t.plan.end;
    return bad.length
      ? {
        title: S.lateTitle(t, lateBy(must, i.end), said),
        why: sp(`${by}，${said ? '' : '按当前进度'}${S.dayOf(t, i.end)}。影响：${F.join(hit, 1)}`)
      }
      : {
        title: S.lateTitle(t, lateBy(must, planEnd), true),
        why: sp(`${by}，计划 ${md(planEnd)}完成；按当前进度预计 ${md(i.end)}完成，可按期`)
      };
  };
  S.upName = n => S.linkName({ needId: n.id, taskIds: [] });
  // 都回复了日子、只是没分配：写哪个组回复哪天就绪。被前序任务拖晚的不是原来回复的日子，写预计
  S.saidText = tid => {
    const m = c.work(tid).filter(k => k.state === '等分配');
    if (!m.length || !m.every(k => c.said(k) && !c.guessy(k))) return '';
    const end = B.max(m.map(k => c.task[k.id].end)), at = m.filter(k => c.task[k.id].end === end), k = at.find(k => c.said(k) === end);
    return sp(
      `${k ? `${S.group(k.groupId)}回复 ${md(end)}就绪` : `预计 ${md(end)}完成`}`
        + `，${B.uniq(m.map(q => S.toAssign(q.groupId))).length > 1 ? '待分配' : S.toAssign(m[0].groupId)}`
    );
  };
  S.lack = tid => {                                            // 缺什么：按阶段说，卡在同一步的合成一句，“设计、开发、测试待分配”
    const un = S.unsplit(c.work(tid)), m = c.work(tid).filter(k => k.state === '等分配' && !c.loose(k)), at = new Map<string, string[]>();
    for (const p of ['设计', '开发', '测试']) {
      const a = m.filter(k => k.phase === p);
      if (!a.length) continue;
      const w0 = S.codeWord(a.map(k => S.hand(k).code)), w = w0 === '待分配' && a.every(k => S.man(k.groupId) === '定人数') ? '待安排人数' : w0;
      at.set(w, [...(at.get(w) || []), p]);
    }
    return [un, ...[...at].map(([w, ps]) => ps.join('、') + w)].filter(Boolean);
  };

  /* ---- 看板改了班，DevOps 单据还挂着旧版本 ---- */
  let srsOf: Map<Id, Sr[]> | undefined;
  S.stale = (tid, to, skip = []) => {
    const t = s.targets[tid], at = to || t.plan;
    // 只说改过班的：一直排在这一班的，不算“还没改过来”
    if (!at || !(to ? t.plan !== to : t.moves?.length || t.plans.some(p => p.shiftId && p.shiftId !== at))) return [];
    if (!srsOf) {
      srsOf = new Map();
      for (const r of B.list(s.srs)) if (r.managed) for (const i of r.serve) srsOf.set(i, [...(srsOf.get(i) || []), r]);
    }
    const maps = s.shifts[at].maps, want = (d: Sr | Ar) => maps.find(m => m.componentId === d.componentId && m.versionId && !s.versions[m.versionId].draft)?.versionId;   // 同部件才比；规划版本还没有号，没法比
    // 这个版本正给它的另一个目标用着，单据就没有挂错
    const used = (d: Sr | Ar, ids: Id[]) => ids.some(i => {
      const o = B.pick(s.targets, i);
      return !!o && i !== tid && c.live(o) && !!o.plan && s.shifts[o.plan].maps.some(m => m.versionId === d.versionId);
    });
    const odd = (d: Sr | Ar, ids: Id[]) => !!d.versionId && !skip.includes(d.no) && !!want(d) && want(d) !== d.versionId && !used(d, ids);
    const srs = (srsOf.get(tid) || []).filter(r => odd(r, r.serve)),
      // AR 和上级 SR 一起没改的，只写 SR
      ars = c.work(tid).flatMap(k => k.arNos.map(no => ({ ar: B.pick(s.ars, no), k })))
        .filter(({ ar, k }) => ar?.managed && !srs.some(r => r.no === ar.srNo && r.versionId === ar.versionId) && odd(ar, k.serves)).map(({ ar }) => ar!);
    return B.uniq([...srs, ...ars]).map(d => sp(`${d.no} 在 DevOps 中仍为 ${d.verText}，${S.shift(at, 'short')}的版本为 ${s.versions[want(d)!].no}`));
  };

  /* ---- 风险：一条一件事，写清晚在哪、谁能处理 ---- */
  S.risks = once(tid => {
    const t = s.targets[tid], out: Risk[] = [], d = c.demandOf(tid);
    if (!c.live(t)) return out;
    const w = c.work(tid), open = w.filter(isOpen), x = c.target[tid];
    const add = (
      code: RiskCode,
      title: string,
      text: string,
      tone: Tone,
      ids: (Id | null | undefined)[],
      to: Link,
      act?: Todo | null,
      linkId?: string
    ) => out.push({
      code,
      title: sp(title),
      text: sp(text),
      tone,
      who: B.uniq(ids.filter(i => !!i)) as Id[],
      to,
      act: act || null,
      targetId: tid,
      linkId: linkId || null
    });
    const doers = (k: Task) => [k.ownerId, ...headsTold(s, k.groupId)];
    if (t.plan && x.forecast !== t.plan) {
      const k = S.causes(tid, t.plan)[0] as Cause | undefined, up = (k?.taskIds || []).map(id => s.tasks[id]);
      add(
        '赶不上',
        S.plan(tid),
        k?.text || '',
        'bad',
        up.length ? up.flatMap(doers) : mgrs(s, [t.trainId]),
        up[0] ? { kind: 'task', id: up[0].id } : { kind: 'target', id: tid },
        up[0] && up[0].people.length
          ? { type: 'task.ratio', payload: { taskId: up[0].id } }
          : { type: 'plan.set', payload: { items: [{ targetId: tid, shiftId: x.forecast }] } }
      );
    }
    const fresh = S.added(tid) ? open.filter(k => ['设计', '开发'].includes(k.phase)).slice(0, 1) : [];
    for (const k of fresh)
      add(
        '合入后新增', '有新增开发',
        S.added(tid),
        'warn',
        c.loose(k) ? byRole(s, 'SE') : doers(k),
        { kind: 'task', id: k.id },
        c.loose(k) ? { type: 'work.split', payload: { demandId: d.id, taskId: k.id } } : null
      );
    const pick = c.toPick(tid)[0];
    if (pick)
      add(
        '待选修复', '待选择是否带修复',
        `${S.task(pick.fixOf || pick.id)}已在其他班次退回返修，本班共用这份代码，待 SE 选择是否带修复`,
        'warn', byRole(s, 'SE'), { kind: 'task', id: pick.id }, { type: 'fix.choose', payload: { taskId: pick.id } }
      );
    if (S.added(tid) === FIXED)
      add('合入后新增', FIXED, '返修已完成，还没随合入登记', 'warn', mgrs(s, [t.trainId]), { kind: 'target', id: tid }, { type: 'target.merge', payload: { targetIds: [tid] } });
    if (!c.codeIn(t))
      for (const l of c.linksOfTarget(tid)) {
        const n = B.pick(s.needs, l.needId),
          up = l.taskIds.map(id => s.tasks[id]),
          k = up.find(isOpen) || up[0] as Task | undefined,
          name = S.linkName(l),
          to: Link = k ? { kind: 'task', id: k.id } : { kind: 'demand', id: d.id };   // 等对方正式发布的，没有具体任务可看
        if (n && l.state === '还没说清是哪块')
          add(
            '还没说清依赖', '依赖项待明确',
            `仅关联到 ${n.upId}${n.scope ? `（${n.scope}）` : ''}`,
            'warn',
            byRole(s, 'SE').slice(0, 1),
            { kind: 'demand', id: d.id },
            { type: 'need.refine', payload: { needId: n.id } }
          );
        if (l.state === '对方没安排')
          add(
            '对方没安排', '依赖项尚未分配人员',
            `${name}尚未分配人员${l.by ? `，截止日为 ${md(l.by)}` : ''}`,
            'warn',
            k ? headsTold(s, k.groupId) : [],
            to,
            k ? { type: 'task.assign', payload: { taskId: k.id } } : null,
            l.id
          );
        if (l.state === '就绪日期待定')
          add(
            '对方没安排', '依赖项就绪日期待定',
            `${name}就绪日期待定${l.by ? `，截止日为 ${md(l.by)}` : ''}`,
            'warn',
            byRole(s, 'SE').slice(0, 1),
            { kind: 'demand', id: d.id },
            n ? { type: 'need.refine', payload: { needId: n.id } } : null,
            l.id
          );
        if (l.planBad && !outside(l))
          add(
            '对方计划晚',
            `依赖项计划晚 ${planLate(l)} 天`,
            `${name}：${S.linkSay(l).text}`,
            'warn',
            k ? headsTold(s, k.groupId) : [],
            to,
            k ? { type: 'task.replan', payload: { taskId: k.id } } : null,
            l.id
          );
        if (l.runBad && !(t.plan && out[0]?.code === '赶不上' && S.causes(tid, t.plan)[0]?.linkId === l.id))
          add(
            '按进度晚',
            `依赖项预计晚 ${l.lateDays} 天`,
            `${name}${S.linkDay(l)}，截止日为 ${md(l.by)}`,
            'bad',
            k ? doers(k) : [],
            to,
            k ? { type: 'task.ratio', payload: { taskId: k.id } } : null,
            l.id
          );
      }
    for (const k of open) {
      const i = c.task[k.id];
      if (k.state === '等确认返修')
        add('等返修', '测试已退回，待确认返修', `${S.owner(k)}尚未确认返修安排。退回原因：${k.reason}`, 'warn', doers(k), { kind: 'task', id: k.id }, {
          type: 'fix.confirm',
          payload: { taskId: k.id }
        });
      if (i.overdue)
        add(
          '该做完了',
          `已到期，尚未${S.endWord(k)}`,
          `${S.task(k.id)}${k.ownerId ? `，由${S.owner(k)}负责` : '，负责人待定'}`,
          'bad',
          doers(k),
          { kind: 'task', id: k.id },
          { type: 'task.left', payload: { taskId: k.id } }
        );
    }
    const seen = new Set<Id>();
    for (const k of open)
      if (c.task[k.id].days.length && !c.guessy(k))
        for (const p of k.people) {
          if (seen.has(p)) continue;
          const { start, end } = c.task[k.id];
          const o = c.overs('person', p).find(
            o => end && o.from <= end && o.to >= B.max(s.today, start) && o.last.items.some(z => z.taskId === k.id)
          );
          if (o) {
            seen.add(p);
            add(
              '人排多了',
              o.last.leave ? '请假与工作冲突' : '人员负载超限',
              S.overText(p, o),
              'warn',
              groupsOn(s.people[p], s.today).flatMap(g => headsTold(s, g)),
              { kind: 'person', id: p },
              { type: 'task.swap', payload: { taskId: k.id, fromId: p } }
            );
          }
        }
    if (t.recheck && !t.merged && (t.recheck.ver || t.plan !== t.recheck.from)) {
      const leads = w.filter(k => k.phase === '测试').flatMap(k => headsTold(s, k.groupId));
      add(
        '测试待核实', '原测试结论待核实',
        t.recheck.ver ? `部件版本由 ${t.recheck.ver} 更正，请重新登记合入，并核实原测试结论是否仍有效` : `已由 ${S.no(t.recheck.from)}改至当前班次，请核实原测试结论是否仍有效`,
        'warn',
        leads.length ? leads : byRole(s, '测试经理').slice(0, 1),
        { kind: 'target', id: tid }
      );
    }
    if (t.plan) {
      const sh = c.shift[t.plan], sureOpen = open.filter(k => !c.guessy(k)), last = B.max(sureOpen.map(k => c.task[k.id].end));
      const latest = sureOpen.find(k => c.task[k.id].end === last);
      if (c.codeIn(t) && latest && last && last > sh.seal)
        add('测试晚于封版', '代码已合入，测试未完成', `测试预计 ${md(last)}完成，封版日为 ${md(sh.seal)}。不影响上车`, 'warn', byRole(s, '测试经理'), {
          kind: 'task',
          id: latest.id
        });
      else if (
        !c.codeIn(t) && x.forecast === t.plan && sureOpen.length && sureOpen.some(k => c.task[k.id].end === sh.seal && k.phase === '测试')
      ) add('没有余量', '时间无余量', `预计于封版当日（${md(sh.seal)}）完成`, 'warn', sureOpen.map(k => k.ownerId).slice(0, 1), { kind: 'target', id: tid });
      if (d.kind === '需求' && !d.rr)
        add(
          '没有 RR', '未关联 RR',
          sh.seal < s.today ? `${d.by ? `请${S.person(d.by)}关联 RR` : '产品负责人待定'}，${S.rrBy([t])}`
            : d.by ? `请${S.person(d.by)}在 ${md(sh.seal)}封版前关联 RR`
            : `产品负责人待定，须在 ${md(sh.seal)}封版前关联`,
          c.cal.gap(s.today, sh.seal) <= 3 ? 'warn' : 'idle',
          [d.by],
          { kind: 'demand', id: d.id },
          { type: 'demand.bindRR', payload: { demandId: d.id } }
        );
    }
    if (!t.merged && !c.split(tid)) {
      const why = w.length ? '仅有设计任务' : '尚未关联 SR，也没有任务';
      add('没定人', S.bare(tid), why, 'idle', byRole(s, 'SE').slice(0, 1), { kind: 'demand', id: d.id });
    } else {
      const k = open.find(k => k.state === '等分配');
      if (k)
        add('没定人', S.lackWord(tid), S.lack(tid).join('，'), 'idle', headsTold(s, k.groupId), { kind: 'task', id: k.id }, {
          type: 'task.assign',
          payload: { taskId: k.id }
        });
    }
    // 只是单据没跟上，不影响能不能按期：排最后，下面判断按不按期时不看它
    const old = S.stale(tid);
    if (old.length) add('版本未改挂', 'DevOps 中的版本未改', `${F.join(old, 2)}，请在 DevOps 中调整`, 'idle', byRole(s, 'SE').slice(0, 1), { kind: 'target', id: tid });
    return out;
  });
  const topRisk = (tid: Id) => S.risks(tid).find(k => k.code !== '版本未改挂');
  // 一组人里谁有问题：排多了的说名字，请假那几天还排着活的带上日子
  S.busyText = ids => {
    const all = ids.map(id => ({ name: S.person(id), overs: c.overs('person', id) })),
      split = (away: boolean) => all.map(p => ({ ...p, overs: p.overs.filter(o => !!o.last.leave === away) })).filter(p => p.overs.length),
      much = split(false),
      off = split(true),
      days = (l: Stretch[]) => l.map(o => F.range(o.from, o.to)).join('、');
    const muchText = (p: { name: string; overs: Stretch[] }) => {
      const l = p.overs, top = Math.max(...l.map(o => o.last.used));
      return `${p.name}在 ${days(l.slice(0, 2))}${l.length > 2 ? '等时段' : ''}${l.length > 1 ? '最高' : ''}已排 ${top}%`;
    };
    return sp(
      [
        much.length === 1 ? muchText(much[0]) : much.length ? `${F.join(much.map(p => p.name), 3)}负载超限` : '',
        off.length === 1 ? `${off[0].name}在 ${days(off[0].overs)}请假，${B.sum(off[0].overs, o => o.n) === 1 ? '当日' : '期间'}仍安排了工作`
          : off.length ? `${F.join(off.map(p => p.name), 3)}请假期间仍安排了工作`
          : ''
      ]
        .filter(Boolean)
        .join('；')
    );
  };
  S.otherSize = o => sp(
    o.pd
      ? `共 ${B.num(o.pd)} 人天，约每天 ${B.num((o.count * o.ratio) / 100)} 人`
      : `${o.personId ? S.person(o.personId) : `${o.count} 人`}，每天 ${o.ratio}%`
  );
  S.overText = (pid, o) => sp(
    o.last.leave
      ? `${S.person(pid)}在 ${F.range(o.from, o.to)}请假，${o.from === o.to ? '当日' : '期间'}仍安排了 ${o.last.items.length} 项工作`
      : `${S.person(pid)}在 ${F.range(o.from, o.to)}已排 ${o.last.used}%，超出${o.last.cap === 100 ? '' : ` ${o.last.cap}% 的`}上限 ${o.last.over} 个百分点`
  );
  // 短的一句，前后已经写了是哪个组。组说人力不足，个人说负载超限
  S.gOver = o => sp(`${F.range(o.from, o.to)}人力不足，${o.from === o.to ? '' : '每天'}约缺 ${B.num((o.last ? o.last.over : o.over || 0) / 100)} 人`);
  S.gOverText = (gid, o) => sp(`${S.group(gid)} ${S.gOver(o)}`);

  /* ---- 能不能赶上 ---- */
  S.fit = once(tid => {
    const t = s.targets[tid], x = c.target[tid];
    const r = (code: Fit['code'], word: string, text: string, tone: Tone): Fit => ({ code, word, text: sp(text), tone });
    if (!c.live(t)) {
      const st = S.step(tid);
      return r('不用看', st.word, st.word, st.tone);
    }
    const bare = t.merged ? '' : S.bare(tid),
      lack = bare ? [bare] : S.lack(tid),
      told = bare ? '' : S.saidText(tid),
      ask = B.uniq(c.work(tid).filter(k => S.hand(k).code === '等接单').map(k => S.group(k.groupId)));
    if (!t.plan)
      return r(
        '没排期', '未排期',
        x.known
          ? (
            ask.length ? `未排期，${S.join(ask, 2)}尚未回复，初步估算最早可排 ${S.no(x.known)}` : `未排期，${told ? `${told}，` : '按当前人力，'}最早可排 ${S.no(x.known)}`
          )
          : S.unsplit(c.work(tid)) ? `未排期，${S.ready(tid).lack}`
          : lack.length ? `未排期，${lack.join('，')}`
          : '未排期',
        'idle'
      );
    const no = S.no(t.plan);
    if (x.forecast !== t.plan) {
      const k = S.causes(tid, t.plan)[0];
      return r(
        '赶不上', '预计延期',
        `预计延期，${S.plan(tid)}${k ? `：${k.text}` : ''}${told ? '，人员待分配' : lack.length ? `；${lack.join('，')}，可能更晚` : ''}`,
        'bad'
      );
    }
    if (S.added(tid)) return r('有风险', '有风险', `有风险：${S.added(tid)}`, 'warn');
    if (t.merged && c.shift[t.plan].seal < s.today) return r('有风险', '待确认上车', `${no}已于 ${md(c.shift[t.plan].seal)}封版，代码已合入，待确认上车`, 'warn');
    const pick = S.risks(tid).find(k => k.code === '待选修复');
    if (t.merged && pick) return r('有风险', '有风险', `有风险：${pick.text}`, 'warn');
    if (t.merged && !S.risks(tid).some(k => k.code === '没有 RR'))
      return r('赶得上', '预计按期', `预计按期，随 ${no}发布，代码已合入${c.work(tid).some(k => k.phase === '测试' && isOpen(k)) ? '，测试未完成' : ''}`, 'ok');
    const last = c.shift[t.plan].seal === s.today && !t.merged;
    if (lack.length && !t.merged) {
      const today = last ? `${no}今日封版，` : '';
      return r(
        '没定人',
        bare || (told ? '已接单，待分配' : S.lackWord(tid)),
        today + (bare ? `${bare}，暂无法估算` : told || `${lack.join('，')}${x.guess && x.guess !== t.plan ? `。按当前人力最早可排 ${S.no(x.guess)}` : ''}`),
        last ? 'warn' : 'idle'
      );
    }
    if (last) return r('有风险', '有风险', `有风险：${no}今日封版，${S.devDone(tid) ? '代码合入待确认' : '开发未完成'}`, 'warn');
    const k = topRisk(tid);
    if (k && k.code === '没有 RR') return r('没有 RR', k.title, `${k.title}，${k.text}`, k.tone);
    if (!k) return r('赶得上', '预计按期', `预计按期，随 ${no}发布`, 'ok');
    const l = c.link(k.linkId);
    const why = k.code === '人排多了' ? k.text
      : k.code === '没有余量' ? `${k.text}，时间无余量`
      : k.code === '对方计划晚' && l ? `${S.linkName(l)}计划晚 ${planLate(l)} 天`
      : `${k.title}，${k.text}`;
    return r('有风险', '有风险', `有风险：${why}`, 'warn');
  });

  /* ---- 原因短句：十个字以内，格子和行里用；没有要说的是空串 ---- */
  S.why = once(tid => {
    const t = s.targets[tid],
      f = S.fit(tid).code,
      fit10 = (a: string, b: string) => (sp(a).length <= 10 ? sp(a) : b),
      up = (l: DepLink) => S.linkName(l, true);
    // 名字放不下就说等哪个组
    const give = (l: DepLink | undefined) => {
      const k = l && l.taskIds.map(i => s.tasks[i]).find(q => isOpen(q) && q.groupId);
      return !l ? '等待依赖项完成' : fit10(`等待${up(l)}`, k ? fit10(`等待${S.group(k.groupId)}完成`, '等待依赖项完成') : '等待依赖项完成');
    };
    if (f === '不用看' || f === '赶得上') return '';
    if (f === '没有 RR') {
      const d = c.demandOf(tid);
      return d.by ? fit10(`待${S.person(d.by)}关联`, '待产品关联') : '产品负责人待定';
    }
    if (!t.merged && !c.split(tid)) return S.bare(tid);
    if (f === '赶不上') {
      const k = t.plan && S.causes(tid, t.plan)[0];
      if (!k || !t.plan) return '';
      if (k.code === '对方晚') return give(c.link(k.linkId));
      return k.code === '未上车' ? fit10(`未随 ${S.no(t.plan)}上车`, '上一班未上车')
        : k.code === '已封版' ? S.mergeWord(tid)
        : `${B.pick(s.tasks, k.taskIds?.[0])?.phase}晚 ${k.late} 天`;
    }
    const wait = c.work(tid).filter(k => k.state === '等分配');
    const ask = B.uniq(wait.filter(k => S.hand(k).code === '等接单').map(k => k.groupId)).length;
    if (f !== '有风险' && ask) return `待 ${ask} 个组接单`;
    // 数的是任务，不是人数；卡在不同步骤的，写最靠前的那一步有几项
    if (f !== '有风险') {
      const top = S.codeWord(wait.map(k => S.hand(k).code));
      return wait.length ? `${wait.filter(k => S.codeWord([S.hand(k).code]) === top).length} 项任务${top}` : '';
    }
    if (S.fit(tid).word === '待确认上车') return '待确认上车';
    const k = topRisk(tid);
    if (!k) return `今日封版，${S.mergeWord(tid)}`;
    const l = c.link(k.linkId), away = k.title === '请假与工作冲突';
    const word: Partial<Record<RiskCode, string | false | undefined>> = {
      还没说清依赖: '依赖项待明确',
      对方没安排: l && (outside(l) ? '依赖项日期待定' : fit10(`${up(l)}待分配人员`, '依赖项待分配人员')),
      对方计划晚: l && fit10(`${up(l)}计划延后`, '依赖项计划延后'),
      按进度晚: l && give(l),
      等返修: '待确认返修',
      该做完了: '任务已到期',
      人排多了: 'id' in k.to && fit10(`${S.person(k.to.id)}${away ? '请假' : '负载超限'}`, away ? '请假与工作冲突' : '人员负载超限'),
      测试晚于封版: '测试未完成',
      没有余量: '时间无余量',
      '没有 RR': '未关联 RR',
      测试待核实: '测试待核实'
    };
    return word[k.code] || k.title;
  });

  /* ---- 和产品期望比：自然日 ---- */
  // 从 a 到 b 差几班
  S.apart = (a, b) => {
    const list = c.shiftsOf(B.pick(s.shifts, b)?.trainId || '').filter(k => k.kind === '常规'),
      at = (id: Id | null) => list.findIndex(k => k.id === id);
    return at(a) < 0 || at(b) < 0 ? 0 : at(b) - at(a);
  };
  S.expect = tid => {
    const e = s.targets[tid].expect, date = e && (e.shiftId ? c.shift[e.shiftId].release : e.date);
    return !e || !date
      ? null
      : {
        shiftId: e.shiftId,
        date,
        text: e.shiftId ? S.shift(e.shiftId, 'date') : `${md(date)}前`,
        short: e.shiftId ? S.no(e.shiftId) : md(date)
      };
  };
  S.oldExpect = tid => {
    const t = s.targets[tid], e = t.expects[t.expects.length - 1] as Target['expects'][number] | undefined;
    if (t.expect || t.noWish || !e?.moved || !e.date) return null;
    return {
      shiftId: e.shiftId,
      date: e.date,
      text: sp(`原期望 ${B.pick(s.shifts, e.shiftId) ? S.shift(e.shiftId) : '原班次'}（${md(e.date)}发布），待重新确认`)
    };
  };
  // 已经发布的改不了期望，不说待确认
  S.noExpect = tid => (!s.targets[tid].released && S.oldExpect(tid)?.text) || '产品未设置期望';
  S.gap = tid => {
    const t = s.targets[tid],
      e = S.expect(tid),
      on = t.released ? t.released.on : t.board ? c.shift[t.board.shiftId].release : t.plan ? c.shift[t.plan].release : null;
    if (!e || !on || t.withdrawn) return null;
    const n = B.daysBetween(e.date, on), agreed = !!t.agreedOn && !!t.expect && t.agreedOn >= t.expect.on;
    const k = e.shiftId && t.plan ? S.apart(e.shiftId, t.plan) : 0;
    const plain = n === 0 ? '符合期望' : n < 0 ? `早于期望 ${-n} 天` : `晚于期望 ${n} 天${k > 0 ? `（晚 ${k} 个班次）` : ''}${agreed ? '，已协商一致' : ''}`;
    // 预计和计划不一样时，两个都和期望比；“对不上”只看计划，那个判断不变
    const f = c.live(t) && t.plan ? c.target[tid].forecast : null,
      off = c.live(t) && t.plan && f !== t.plan,
      m = f ? B.daysBetween(e.date, c.shift[f].release) : 0,
      q = f && e.shiftId ? S.apart(e.shiftId, f) : 0;
    const then = !off ? '' : !f ? '，后续班次待安排' : m > 0 ? `，预计晚 ${q > 0 ? `${q} 个班次` : `${m} 天`}` : m < 0 ? `，预计早 ${-m} 天` : '，预计符合期望';
    return {
      days: n,
      shifts: k,
      agreed,
      tone: (n > 0 && !agreed) || (off && (!f || m > 0)) ? 'warn' : 'idle',
      plain,
      text: off ? sp(`计划${plain}${then}`) : plain
    };
  };

  /* ---- 进度的说法 ---- */
  // 发布了、还有任务没做完的，照旧占人，得让人看见
  S.leftOpen = did => {
    const n = B.uniq(c.targetsOfDemand(did).flatMap(t => c.work(t.id))).filter(isOpen).length;
    return n ? `，尚有 ${n} 项任务未完成` : '';
  };
  S.rrBy = ts => {
    const on = ts.filter(t => t.plan && c.live(t));
    if (!on.length) return '';
    // 计划那一班已经封版的，看按进度能上的下一班
    const day = B.min(
      on.map(t => {
        const { seal } = c.shift[t.plan!], next = c.target[t.id].forecast;
        return seal >= s.today ? seal : next && c.shift[next].seal >= s.today ? c.shift[next].seal : null;
      })
    );
    return day ? sp(`须在 ${md(day)}封版前关联`) : '计划班次已封版，请尽快关联';
  };
  S.ended = d => (d.end ? `已${d.end.kind}` : '');
  S.progress = did => {
    const p = c.demandProgress(did), d = s.demands[did];
    if (d.end) return `${S.ended(d)}（${md(d.end.on)}）`;
    if (d.track) return '只跟踪，不排期';
    if (d.noTrain) return d.dueOn ? `不随火车发布，要求 ${md(d.dueOn)}前完成` : '不随火车发布';
    if (!p.total) return p.withdrawn ? '已全部撤出' : '范围待定';
    if (p.full) return `当前范围已全部交付，于 ${md(p.fullOn)}完成${S.leftOpen(did)}`;
    const un = p.unplanned ? `，另有 ${p.unplanned} 个未排期` : '';
    if (p.contents === 1)
      return p.total === 1 ? (p.unplanned ? '未排期' : '未发布')
        : p.released ? `${p.total} 个交付目标中 ${p.released} 个已发布${un}`
        : `${p.total} 个交付目标均未发布${p.unplanned ? `，${p.unplanned} 个未排期` : ''}`;
    if (!p.released) return `${p.contents} 项交付内容、${p.total} 个交付目标均未发布${p.unplanned ? `，${p.unplanned} 个未排期` : ''}`;
    return `${p.contents} 项交付内容中 ${p.contentsFull} 项已完整交付，${p.total} 个交付目标中 ${p.released} 个已发布${un}`;
  };
  S.allOn = did => {
    const p = c.demandProgress(did);
    return p.full || !p.total ? '' : p.unplanned ? '有目标未排期，暂无法确定全部发布日期' : p.allOn ? `预计 ${md(p.allOn)}全部发布` : '后续班次待安排，暂无法确定全部发布日期';
  };
  S.contentProgress = cid => {
    const p = c.progress(c.targetsOf(cid));
    return !p.total ? (p.withdrawn ? '已撤出' : '火车待定') : p.full ? `已交付（${md(p.fullOn)}）` : `已发布 ${p.released}/${p.total}`;
  };

  /* ---- 一项交付内容：产品什么时候要，现在到哪 ---- */
  S.contentExpect = cid => {
    const k = s.contents[cid],
      ts = c.targetsOf(cid).filter(t => !t.withdrawn),
      es = ts.map(t => S.expect(t.id)),
      on = B.uniq(es.flatMap(e => (e ? [e.date] : []))),
      mo = B.uniq(on.map(d => d.slice(0, 7))),
      short = (t: Target) => s.trains[t.trainId].short;
    if (!ts.length) return '';
    const no = ts.filter((t, i) => !es[i]), set = ts.filter((t, i) => es[i]), again = no.filter(t => !t.released && S.oldExpect(t.id));
    if (again.length && again.length === no.length)
      return sp(ts.length === 1 ? S.noExpect(ts[0].id) : `${set.length ? again.map(short).join('、') : ''}原期望待重新确认`);
    if (!on.length) return k.by === s.demands[k.demandId].by ? '产品未设置期望' : '研发添加，产品未设置期望';
    if (no.length) return sp(ts.length === 2 ? `产品仅设置了 ${short(set[0])} 的期望` : `${ts.length} 列火车中 ${no.length} 列未设置期望`);
    return sp(
      on.length === 1 ? `产品期望 ${md(on[0])}`
        : mo.length === 1 ? `产品期望 ${+mo[0].slice(5)} 月`
        : `${['', '', '两', '三', '四', '五'][ts.length] || `${ts.length} `}列火车的期望不同`
    );
  };
  S.contentState = once(cid => {
    const ts = c.targetsOf(cid).filter(t => !t.withdrawn),
      p = c.progress(ts),
      live = ts.filter(t => c.live(t)),
      short = (t: Target) => s.trains[t.trainId].short,
      code = (t: Target) => S.fit(t.id).code,
      r = (line: string, tone: Tone) => ({ line: sp(line), tone });
    if (!ts.length) return r(c.targetsOf(cid).length ? '已全部撤出' : '交付目标待定', 'idle');
    if (p.full) return r(ts.length > 1 ? `已全部发布，于 ${md(p.fullOn)}完成` : `已发布，${md(p.fullOn)}`, 'done');
    if (!live.length) return r(ts.length > 1 ? `已全部上车，预计 ${md(p.allOn)}全部发布` : `已上车，预计 ${md(p.allOn)}发布`, 'done');
    const late = live.filter(t => code(t) === '赶不上'),
      un = live.filter(t => !t.plan),
      lack = live.filter(t => code(t) === '没定人'),
      risk = live.filter(t => code(t) === '有风险'),
      far = live.flatMap(t => {
        const g = ['赶得上', '没有 RR'].includes(code(t)) ? S.gap(t.id) : null;
        return g && g.days > 0 && !g.agreed ? [`${short(t)} 晚于期望 ${g.shifts > 0 ? `${g.shifts} 个班次` : `${g.days} 天`}`] : [];
      }),
      rr = live.filter(t => code(t) === '没有 RR'),
      soon = rr.some(t => S.fit(t.id).tone === 'warn');
    const bits = [
      ...late.map(t => {
        const v = c.target[t.id].forecast, n = v ? S.apart(t.plan, v) : 0;
        return `${short(t)} ${!v ? '后续班次待安排' : n > 0 ? `预计晚 ${n} 个班次` : `预计 ${S.no(v)}`}${S.why(t.id) ? `，${S.why(t.id)}` : ''}`;
      }),
      un.length && `${un.map(short).join('、')} 未排期，${ts.length > 1 ? '全部发布' : '发布'}日期待定`,
      ...risk.map(t => `${short(t)} 有风险，${S.why(t.id)}`),
      ...lack.map(t => `${short(t)}：${S.why(t.id)}`),
      ...far
    ].filter(Boolean);
    if (!bits.length)
      return r(
        `${ts.length > 1 ? `均预计按期${p.allOn ? `，预计 ${md(p.allOn)}全部发布` : ''}` : `预计按期，预计 ${md(p.allOn)}发布`}${rr.length ? '，未关联 RR' : ''}`,
        soon ? 'warn' : rr.length ? 'idle' : 'ok'
      );
    return r(
      [...bits, rr.length && '未关联 RR'].filter(Boolean).slice(0, 2).join('；'),
      late.length ? 'bad' : risk.length || far.length || soon ? 'warn' : 'idle'
    );
  });

  // 矩阵右边的结论：状态一句、原因一句
  S.contentVerdict = cid => {
    const st = S.contentState(cid),
      live = c.targetsOf(cid).filter(t => !t.withdrawn && c.live(t)),
      short = (t: Target) => s.trains[t.trainId].short,
      code = (t: Target) => S.fit(t.id).code,
      W: Fit['code'][] = ['赶不上', '有风险', '没定人', '没排期', '没有 RR'];
    // 有的已经能用了，先说能用的
    const first = W.find(w => live.some(t => code(t) === w)), a = live.filter(t => code(t) === first);
    const rel = c.targetsOf(cid).filter(t => t.released && !t.withdrawn),
      pre = rel.length && live.length ? `${rel.length > 2 ? `${rel.length} 列` : rel.map(short).join('、')}已发布，` : '';
    if (!a.length)
      return {
        text: sp(pre && st.tone === 'ok' ? `${pre}${live.length > 2 ? '其余' : live.map(short).join('、')} 预计按期` : pre + st.line),
        why: '',
        tone: st.tone
      };
    const k = code(a[0]),
      n = (t: Target) => {
        const v = c.target[t.id].forecast, d = v ? S.apart(t.plan, v) : 0;
        return !v ? '预计延期' : d > 0 ? `预计晚 ${d} 个班次` : `预计 ${S.no(v)}`;
      };
    const text = k === '没有 RR' ? '未关联 RR'
      : k === '赶不上' ? S.join(a.map(t => `${short(t)} ${n(t)}`), 2)
      : `${a.length > 2 ? `${a.length} 列` : a.map(short).join('、')} ${k === '没定人' ? S.lackWords(a.map(t => t.id)) : k === '没排期' ? '未排期' : k}`;
    return {
      text: sp(pre + text),
      why: k === '没排期'
        ? (a.some(t => t.merged) ? '' : S.bare(...a.map(t => t.id)))
        : B.uniq(a.map(t => S.why(t.id)).filter(w => w && !BARE.includes(w))).slice(0, 1).join(''),
      tone: st.tone
    };
  };
  // 几个目标卡在不同的步骤：“有任务待接单、待分配”
  S.lackWords = ids => {
    const l = B.uniq(ids.map(i => S.lackWord(i)));
    return (l.length > 1 ? '有任务' : '') + [...BARE, '已退回', '待接单', '待分配'].filter(w => l.includes(w)).join('、');
  };
  S.demandVerdict = did => {
    const { end, track } = s.demands[did];
    if (end || track) return { text: end ? S.ended(s.demands[did]) : S.progress(did), why: '', tone: end ? 'done' : 'idle' };
    const cs = c.contentsOf(did);
    if (cs.length === 1) return S.contentVerdict(cs[0].id);
    const ts = c.targetsOfDemand(did).filter(t => !t.withdrawn),
      p = c.demandProgress(did),
      n = (w: Fit['code']) => ts.filter(t => c.live(t) && S.fit(t.id).code === w).length;
    const pre = p.released && !p.full ? `${p.released} 个已发布，` : '',
      ORDER: Fit['code'][] = ['赶不上', '有风险', '没排期', '没定人', '没有 RR'],
      w = ORDER.find(n);
    if (!w)
      return p.full ? { text: '当前范围已全部交付', why: '', tone: 'done' }
        : ts.length ? {
          text: sp(pre ? `${pre}其余预计按期` : ts.length > 1 ? '均预计按期' : '预计按期'),
          why: p.allOn ? sp(`预计 ${md(p.allOn)}${ts.length > 1 ? '全部' : ''}发布`) : '',
          tone: 'ok'
        }
        : { text: '范围待定', why: '', tone: 'idle' };
    const worst = ts.filter(t => c.live(t) && S.fit(t.id).code === w), lack = w === '没定人' ? S.lackWords(worst.map(t => t.id)) : '';
    return {
      text: sp(
        w === '没有 RR' ? `${pre}未关联 RR`
          : lack ? `${pre}${n(w)} 个目标${BARE.includes(lack) || lack.startsWith('有任务') ? '' : '有任务'}${lack}`
          : `${pre}${n(w)} 个${w === '赶不上' ? '预计延期' : w === '没排期' ? '未排期' : w}`
      ),
      why: ['赶不上', '有风险', '没有 RR'].includes(w) ? S.why(worst[0].id) : '',
      tone: w === '没有 RR' ? S.fit(worst[0].id).tone : w === '赶不上' ? 'bad' : w === '有风险' ? 'warn' : 'idle'
    };
  };

  /* ---- 班次现在到哪 ---- */
  // word 是内部值，有几处拿它判断；显示用 show、text
  S.shiftState = id => {
    const r = S.shiftNow(id);
    return { ...r, show: B.pick({ 今天封版: '今日封版', 等确认发布: '待确认发布', 今天发布: '今日发布', 等发布: '待发布' }, r.word) || r.word };
  };
  S.shiftNow = id => {
    const sh = s.shifts[id], x = c.shift[id], d = s.today;
    if (sh.released) return { word: '已发布', tone: 'done', text: `${md(sh.released.on)}已发布` };
    if (sh.off) return { word: '不发车', tone: 'idle', text: '该班次不发车' };
    if (s.trains[sh.trainId].status === '归档') return { word: '不再发版', tone: 'idle', text: '火车已归档，该班次不再发布' };
    if (d < x.seal) return { word: '研发中', tone: 'ok', text: `${md(x.seal)}封版，剩余 ${c.cal.gap(d, x.seal)} 个工作日` };
    if (d === x.seal) return { word: '今天封版', tone: 'warn', text: '今日封版' };
    if (d > x.release) return { word: '等确认发布', tone: 'bad', text: `原定 ${md(x.release)}发布，待确认实际发布日期` };
    if (d === x.release) return { word: '今天发布', tone: 'warn', text: '今日待确认发布' };
    if (x.testTo && d <= x.testTo) return { word: '全量测试中', tone: 'ok', text: `全量测试至 ${md(x.testTo)}，${md(x.release)}发布` };
    if (x.crowdTo && d <= x.crowdTo) return { word: '众测中', tone: 'ok', text: `众测至 ${md(x.crowdTo)}，${md(x.release)}发布` };
    return { word: '等发布', tone: 'ok', text: `${md(x.release)}发布` };
  };
  S.cycle = r => {
    const k = r.cycle;
    return k.kind === '每月' ? `每月 ${k.day} 日发布，遇非工作日提前`
      : k.kind === '月底' ? '每月最后一个工作日发布'
      : k.kind === '每几周' ? `每${k.weeks === 1 ? '周' : ` ${k.weeks} 周的周`}${WEEK[k.weekday]}发布`
      : k.kind === '跟随'
        ? `跟随${B.pick(s.trains, k.trainId)?.name || '另一列火车'}发布${k.offset ? `，${k.offset < 0 ? '早' : '晚'} ${Math.abs(k.offset)} 个工作日` : ''}`
      : '手工安排';
  };
  S.rule = r => sp(
    `全量测试 ${r.testDays} 天，${r.crowd ? `众测 ${r.crowdDays} 天` : '无众测'}`
      + `${r.fixDays ? `，问题修复 ${r.fixDays} 天` : ''}${r.lead ? `，封版前 ${r.lead} 个工作日代码就绪` : ''}`
  );
  return S;
};
// 载入模块的时候还没有数据，只有 Words 那几句能用
export const say = new Proxy(F as Say, { get: (f, k) => Reflect.get(started() ? sayer(calc(stateNow())) : f, k) });

export { sp };
