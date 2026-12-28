// 2.0.0 的数据：State 和每种记录。服务端、网页、升级、Excel 都认这一份。
// 日子一律是 '2027-03-04'；比例是整数百分比（40 = 40%）；人天是数字。
// 记录都按编号放在表里，编号不解析、不拼接，只当标识用。带 ? 的字段可以没有，没有和 null 是两回事时在注释里写明。

import type { Calc } from './calc.ts';
import type { Fit, Say } from './say.ts';

/** '2027-03-04' */
export type Day = string;
export type Id = string;
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json | undefined };

export type Role = '产品' | '开发' | 'SE' | '测试' | 'SE 组长' | '测试组长' | '开发组长' | '测试经理' | '开发经理' | '管理员';
export type Level = 0 | 1 | 2 | 3 | 4 | 5;
export type RoleLevels = Record<Role, Level>;

/* ---------- 人和组 ---------- */

export interface Leave { id: Id; from: Day; to: Day; /** 请假原因：3 级以上和本人才看得到 */ why: string }

export interface Person {
  id: Id;
  name: string;
  /** 工号，没有的可以不写 */
  empNo?: string;
  roles: Role[];
  /** 所在的组；不进任何组的是 null */
  groupId: Id | null;
  /** 每天最多投入，百分比。1.2.0 的成员比例。只管理、不做事的是 0 */
  max: number;
  leaves: Leave[];
  /** 在用。离开、停用的是 false，记录还在 */
  active: boolean;
  joinOn?: Day | null;
  leaveOn?: Day | null;
  /** 明确不分组，groupId 是 null */
  apart?: true;
  /** 只读来源那边的人员标识，来源给了才有 */
  srcId?: string | null;
}

export interface Group {
  id: Id;
  name: string;
  kind: 'SE' | '开发' | '测试';
  /** 名单：按组里的人算；人数：只按 headcount 算，不点名 */
  mode: '名单' | '人数';
  /** 几个人，可以是小数（1.2.0 人数档折算）。名单方式的是 0 */
  headcount: number;
  leadId: Id | null;
}

/** 加入申请，字段照 1.2.0 的 JoinRequest */
export interface Apply {
  id: Id;
  empNo: string;
  name: string;
  roles: Role[];
  /** 马上生效的角色 */
  granted: Role[];
  /** 待批的角色；重名的整条在这里 */
  pending: Role[];
  /** 名单里同名的人 */
  sameName?: Id;
  /** 提交时已经在名单里（“申请角色”，否则是“申请加入”） */
  listed: boolean;
  /** 姓名是本人填的 */
  nameTyped?: boolean;
  status: '待批' | '已批' | '已驳回' | '已撤回';
  /** 提交时间，ISO */
  submittedAt: string;
  note?: string;
  /** 申请时选的组 */
  pool?: Id;
  decidedBy?: Id;
  decidedByName?: string;
  decidedAt?: string;
  reason?: string;
  resolution?: { personId?: Id; name?: string };
}

/* ---------- 部件、版本、火车、班次 ---------- */

/** 部件 */
export interface Component {
  id: Id;
  name: string;
  project: string;
  /** 只读来源那边的标识，可以没有。认部件只用 source.ts 的 comp.find */
  srcId: string | null;
  /** 从哪来：'平台' '手填' '文件'，或者谁加的（人员编号） */
  by: string;
  /** 默认负责的组，只是建议 */
  devGroups: Id[];
  testGroups: Id[];
  /** 测试也须在就绪日前完成，例如云侧先于客户端封版。没有就按封版日。comp.add、comp.edit 写，calc.ts 的 dead 用 */
  testToo?: true;
}

/** 部件版本。no 是来源上的原文，不解析。认版本只用 source.ts 的 ver.find */
export interface Version {
  id: Id;
  componentId: Id;
  no: string;
  srcId: string | null;
  by: string;
  /** 移出备选：选版本时不再列出来，用着它的班次、单据、任务都不变。没有就是能选 */
  off?: { by: Id | null; on: Day };
  /** 还没有正式号，先照它安排：no 是规划名加“（未定号）”，guess 是预计的号，只作提示，不拿去查平台。确定正式版本以后这一条就没了 */
  draft?: { guess?: string };
}

export type Cycle =
  | { kind: '每月'; day: number }
  | { kind: '月底' }
  | { kind: '每几周'; weeks: number; /** 0 周日 … 6 周六 */ weekday: number }
  /** 跟着另一列火车，早几个或晚几个工作日 */
  | { kind: '跟随'; trainId: Id; offset?: number }
  | { kind: '手工' };

/** 一班的几个日子怎么往回推，都是工作日 */
export interface ShiftRule {
  crowd: boolean;
  crowdDays: number;
  fixDays: number;
  testDays: number;
  /** 全量测试一共几人天 */
  testPd: number;
  /** 部件默认提前几个工作日就绪 */
  lead: number;
}
export interface TrainRule extends ShiftRule { cycle: Cycle }

export interface Train {
  id: Id;
  name: string;
  short: string;
  /** 第几个颜色，1 起 */
  color: number;
  status: '运行' | '停用' | '归档';
  /** 管理人，平级，一个人办了就行 */
  managers: Id[];
  /** 以后新建的班次带哪些部件 */
  components: Id[];
  /** 逐个部件的默认：skip 新班次不自动带出，lead 提前几个工作日就绪。只影响以后建的班次，没写的照旧 */
  parts?: Record<Id, { skip?: true; lead?: number }>;
  rule: TrainRule;
  on: Day;
  by: Id;
  stoppedOn?: Day;
  /** 每年两组确认，键是年份 '2027' */
  confirms?: Record<string, { dates?: Confirm; tests?: Confirm }>;
}
/** 确认时的数：班次 → 哪一格 → 值 */
export interface Confirm { on: Day; by: Id | null; was: Record<Id, Record<string, Json>> }

export interface ShiftMap {
  componentId: Id;
  /** null：这一班带这个部件，版本还没选 */
  versionId: Id | null;
  /** 提前几个工作日就绪；null 照班次的 */
  lead: number | null;
}
export interface ShiftFull { groupId: Id; kind: '全量测试' | '开发修复'; pd: number; people: { id: Id; ratio: number }[] }

export interface Shift {
  id: Id;
  trainId: Id;
  /** 班次名，如 '9.3'、'3 月班' */
  no: string;
  kind: '常规' | '补丁';
  /** 按周期排的发布日；实际用的看 over.release */
  base: Day;
  /** 这一班单独改的，没写的照火车规则 */
  over: Partial<ShiftRule> & { release?: Day; seal?: Day };
  maps: ShiftMap[];
  /** 补丁班次修的是哪一班 */
  repairOf: Id | null;
  /** 补丁班次是为哪种情况建的，旧数据没有 */
  patchFor?: '原班不上车' | '原班带缺陷' | '发布后追加';
  full: ShiftFull[];
  /** 全量测试最近一次是谁安排的 */
  fullBy?: Id;
  /** planned：确认发布时原定的发布日；defects：发布后缺陷条数；testPd：全量测试实际人天 */
  released: { on: Day; by: Id; reason: string; planned?: Day; defects?: number; testPd?: number } | null;
  /** 不发车：不能排目标，日历上还看得到 */
  off?: { on: Day; by: Id | null; reason: string };
  note?: string;
  /** 按部件版本查得到、但说过不计入这一班的 SR。rrNo、verText 是当时的归属和版本，变了要重新确认；stale 是已经发现变了 */
  outs?: Record<string, { rrNo: string; verText: string; name: string; on: Day; by: Id | null; stale?: true }>;
}

/* ---------- 需求、交付内容、交付目标 ---------- */

export interface Demand {
  id: Id;
  name: string;
  desc: string;
  kind: '需求' | '专项' | '临时事务';
  /** RR 号，没有的是 null */
  rr: string | null;
  /** 提出人；产品负责人还没定的是 null */
  by: Id | null;
  on: Day;
  /** 不随火车，只看 dueOn */
  noTrain: boolean;
  dueOn: Day | null;
  /** 范围还没定 */
  scopeTBD: boolean;
  /** 从 1.x 迁入的 */
  legacy?: boolean;
  /** 哪天提醒过提出人关联 RR，一天只提醒一次 */
  rrAsk?: Day;
  /** 紧急程度，只供筛选和排期时参考，不参与计算 */
  urgent?: '紧急' | '固定日期' | '普通' | '技术改进';
  urgentWhy?: string;
  /** 只跟踪，不排期 */
  track?: true;
  end?: { kind: '取消' | '关闭'; on: Day; by: Id | null; reason: string };
  /** 退回补充；重新提交就去掉这个字段 */
  back?: { on: Day; by: Id | null; reason: string };
  /** 指定由哪位 SE 分工；没有就是请 SE 组长安排 */
  seId?: Id;
  /** 整体预估人天，只核对、不占人 */
  pd?: number;
}

export interface Content { id: Id; demandId: Id; name: string; by: Id | null; on: Day; /** 要不要安排测试 */ needTest: boolean; /** 改班时从哪项内容拆出来的、拆的是哪几个 SR（排过序）。另一列火车再拆同一批时认它，不认名字 */ cut?: { from: Id; srs: string[] } }

/** 期望：选了班次就没有 date，反过来也一样 */
export interface Expect {
  shiftId: Id | null;
  date: Day | null;
  on: Day;
  by: Id | null;
  reason?: string;
  /** 只在 expects 里有：因为换了火车不再有效的那天。这时 shiftId 照旧，date 是当时那一班的发布日 */
  moved?: Day;
}
/** 排过的一次计划。shiftId 是 null 的是取消排期。release 是当时那一班的发布日 */
export interface PlanStep { shiftId: Id | null; release: Day | null; on: Day; by: Id | null; reason: string }

/** 交付目标：一项交付内容在一列火车上只有一个 */
export interface Target {
  id: Id;
  contentId: Id;
  trainId: Id;
  expect: Expect | null;
  /** 产品说了先不指定期望：首页不再催，设置以后就没有这一格 */
  noWish?: true;
  /** 改掉的旧期望，先后顺序 */
  expects: Expect[];
  /** 现在计划的班次 */
  plan: Id | null;
  /** 首次计划，定了就不改 */
  firstPlan: { shiftId: Id; release: Day; on: Day; by: Id | null } | null;
  plans: PlanStep[];
  /** 哪天和产品说定的 */
  agreedOn: Day | null;
  /** 代码已合入。fixIds：登记的时候已经做完、随这次合入的返修；旧数据没有，按日期认。shiftId：登记时排在哪一班，旧数据没有，按排过的计划认 */
  merged: { on: Day; by: Id; fixIds?: Id[]; shiftId?: Id | null } | null;
  /** 已确认上车 */
  board: { shiftId: Id; on: Day; by: Id } | null;
  /** 没上的那几班。candId 当时建议的下一班，nextId 选定的下一班 */
  misses: { shiftId: Id; on: Day; by: Id; reason: string; nextId: Id | null; candId: Id | null }[];
  released: { shiftId: Id; on: Day } | null;
  withdrawn: { on: Day; by: Id; reason: string } | null;
  /** 引入时照版本带出来的班次，只是提示，不算有人提过 */
  hint?: Id | null;
  /** 从别的火车迁过来的 */
  moves?: { from: Id; to: Id; plan: Id | null; on: Day; by: Id; reason: string }[];
  /** 换了班，原来的测试结论要在新班核实。from 是原来那班；登记合入以后不再提示 */
  recheck?: { from: Id; on: Day; by: Id | null };
  /** 撤出过又加回来的 */
  outs?: { on: Day; by: Id; reason: string; back: Day; backBy: Id }[];
}

/* ---------- 正式单据（只读来源） ---------- */

/** 谁、哪天、在哪一次查询里取到的。file 是从文件来的，不是平台给的 */
export interface Got { by: Id | null; on: Day; pull: string | null; file?: true }
/** 怎么查到的。RR 顺着 RR 往下；版本 按部件版本查到；补 由下级补出来的上级 */
export type Hit = { how: 'RR'; no: string } | { how: '版本'; versionId: Id | null } | { how: '补'; from: string };
/** 上级查得怎么样。只有'有'才算认清了 */
export type Up = '有' | '没写' | '没权限' | '没取到';

interface Doc {
  no: string;
  up: Up;
  name: string;
  componentId: Id | null;
  /** 来源上写的部件原文 */
  compText: string;
  versionId: Id | null;
  verText: string;
  /** 在看板里管（会生成任务）；false 只供查漏 */
  managed: boolean;
  hits: Hit[];
  /** 最近一次没取到它的原因，取到了是空串 */
  missing: string;
  got: Got;
  project?: string;
  srcId?: string | null;
}

export interface Sr extends Doc {
  rrNo: string | null;
  /** null：上级待核实，不属于任何需求 */
  demandId: Id | null;
  contentId: Id | null;
  /** 给哪几个交付目标用 */
  serve: Id[];
  /** up 这个结论是谁、哪天查的。no 是平台写的上级原文，不跟着需求的号变；文件里的可能是手写的，不记 */
  upGot?: Got & { no?: string | null };
  /** 上级 RR 的名称（看得到、还没归到需求的） */
  upName?: string;
  /** 只有编号的占位：先查到了它下面的 AR */
  stub?: boolean;
  /** 占位的原因 */
  why?: string;
  /** 来源确认它下面没有 AR */
  arNone?: boolean;
  /** 人工归到这条需求的 */
  bound?: { by: Id; on: Day };
}

export interface Ar extends Doc {
  srNo: string | null;
  /** 来源上写的人名，原文 */
  dev: string[];
  test: string[];
  /** 来源上写的工作量；unit 是单位原文，空串是没写 */
  work: number | null;
  unit: string;
  workKind?: string;
}

/* ---------- 任务 ---------- */

export type Phase = '设计' | '开发' | '测试' | '配合测试' | '返修';
export type TaskState = '等分配' | '等开始' | '进行中' | '等修复' | '等确认返修' | '已完成' | '已取消';
export interface Span { start: Day | null; end: Day | null }

/** 做过的一段，历史占用按它算。to 是 null 的还在做 */
export interface Seg { from: Day; to: Day | null; people: Id[]; count: number; ratio: number; groupId: Id | null }

/** 组长的回复 */
export interface Reply {
  how: '接' | '退回';
  /** 预计就绪日；还没说的是 null */
  readyOn: Day | null;
  reason: string;
  on: Day;
  by: Id | null;
  /** 回复时按前面哪几条、哪天好算的 */
  fronts?: Record<Id, Day>;
}

/** 开发经理请组里提前、催回复 */
export interface Ask {
  by: Id;
  on: Day;
  wantBy: Day | null;
  /** true 只是提醒回复 */
  nudge: boolean;
  text: string;
  /** 组里回复了 */
  done: { on: Day; by: Id } | null;
  /** 请重新确认就绪日 */
  redo?: boolean;
}

/** 来源带来的建议安排，不占人 */
export interface Suggest {
  names: string[];
  ratio: number;
  pd: number;
  /** AR 号 */
  ar: string;
  /** 来源上写的工作量，显示用；没写的是 '没写' */
  work: string;
  groupId?: Id | null;
  /** 只有共用部件时垫的一条测试 */
  pad?: boolean;
  /** 可能和哪几条任务是同一件事 */
  maybe?: Id[];
}

export interface Task {
  id: Id;
  demandId: Id;
  phase: Phase;
  name: string;
  /** 负责组；还没分工的是 null */
  groupId: Id | null;
  people: Id[];
  /** 几个人做；按人数安排的组只有它 */
  count: number;
  /** 每人每天投入 */
  ratio: number;
  ownerId: Id | null;
  /** 工作量，人天，0 是待估 */
  pd: number;
  /** 剩余人天，截至 leftFrom 那天开始时 */
  left: number;
  leftFrom: Day | null;
  startOn: Day | null;
  startedOn: Day | null;
  doneOn: Day | null;
  state: TaskState;
  /** 前面的任务 */
  after: Id[];
  /** 给哪几个交付目标做；不随火车的是空 */
  serves: Id[];
  componentId: Id | null;
  versionId: Id | null;
  srNo: string | null;
  arNos: string[];
  plan: Span | null;
  firstPlan: Span | null;
  /** 改掉的旧计划 */
  plans: { start: Day | null; end: Day | null; on: Day; by: Id | null; reason: string }[];
  segs: Seg[];
  suggest: Suggest | null;
  /** 返修：修的是哪条任务 */
  fixOf: Id | null;
  /** 返修：共用这份代码的其他目标怎么办，按目标编号记。test.reject 建的返修都有它，没写到的就是还没选 */
  choices?: Record<Id, { how: '沿用' | '带修复'; on: Day; by: Id }>;
  /** 一条任务挂几张 AR 的，哪张哪天做完；整条做完以后以 state 为准 */
  arDone?: Record<string, Day>;
  /** 退回、取消的原因 */
  reason: string;
  by: Id | null;
  on: Day;
  /** 分工时写的范围 */
  scope: string;
  /** SE 写的希望就绪日，没排期、没期望时才用 */
  needBy: Day | null;
  /** 来源上写的人天，只供参考 */
  refPd: number | null;
  /** null：还没接单 */
  reply: Reply | null;
  /** 只有早期数据有，现在从变更记录里取 */
  replies?: Reply[];
  asks: Ask[];
  /** 哪天派给组长的 */
  sentOn?: Day | null;
  /** 接管时登记的：本来就是这个组在做，不用接单，剩余投入等组长核实 */
  had?: { by: Id | null; on: Day };
  /** 先后是人改过的，重新对先后时不动 */
  afterBy?: boolean;
  /** 新来的、还没估的前序：先不挂进 after，估了再挂 */
  soon?: Id[];
  splitTo?: Id[];
  splitFrom?: Id;
  /** 配合测试：配合的是哪条开发 */
  supportFor?: Id;
  /** 复测 */
  retest?: boolean;
  retestOf?: Id;
  /** 实际人天，选填 */
  actualPd?: number;
  /** 配合测试只配合前几个工作日，没有就是全程 */
  span?: number;
  /** 系统记的：提醒过“今日应开始”，按哪个开始日提醒的 */
  called?: Day;
  /** 系统记的：哪天提醒过到期 */
  nudged?: Day;
  /** 系统记的：哪天告诉过组长可以分配了 */
  canOn?: Day;
}

/* ---------- 依赖、测试轮次、需求外工作 ---------- */

/** 'out' 是看板以外的工作 */
export type UpKind = 'rr' | 'sr' | 'ar' | 'task' | 'out';
export type NeedCond = '设计完成' | '接口可联调' | '测试通过' | '正式发布';

export interface Need {
  id: Id;
  upKind: UpKind;
  /** RR、SR、AR 号，或者任务编号；看板以外的是它的名字 */
  upId: string;
  /** 只有看板以外的才有：对方哪天就绪。空着是还没定 */
  readyOn?: Day | null;
  scope: string;
  downTargetIds: Id[];
  cond: NeedCond;
  /** 挡住下游的哪几条任务 */
  blockTaskIds: Id[];
  by: Id | null;
  on: Day;
  /** 说清楚之前的旧写法 */
  past: { upKind: UpKind; upId: string; cond: NeedCond; on: Day; by: Id | null }[];
}

export interface Round {
  id: Id;
  testId: Id;
  /** 第几轮，1 起 */
  no: number;
  result: '通过' | '退回';
  on: Day;
  by: Id | null;
  targetIds: Id[];
  /** 测试报告号 */
  report: string;
  reason: string;
  scope: string;
  /** 退回时生成的返修任务 */
  fixIds: Id[];
}

/** 需求外工作 */
export interface Other {
  id: Id;
  name: string;
  personId: Id | null;
  groupId: Id | null;
  count: number;
  ratio: number;
  from: Day;
  to: Day;
  /** 没有就是普通的需求外工作 */
  kind?: '预留';
  /** 只有挂在组上、按总人天填的才有：一共几人天。count、ratio 由它和起止日算出来，改了起止日跟着重算 */
  pd?: number;
}

/* ---------- 刷新和差异 ---------- */

export type DiffKind = '名称' | '新增 SR' | '新增 AR' | '版本' | '没有对应班次' | '人员' | '工作量' | '没取到' | '归属' | '等引入';

/** 来源上变了、要人看一眼的 */
export interface Diff {
  id: Id;
  /** 同一件事的标识，没过去之前只提一次 */
  key: string;
  kind: DiffKind;
  on: Day;
  status: '等处理' | '稍后' | '只记录' | '已处理';
  /** 怎么处理的 */
  how: string;
  no: string;
  demandId?: Id | null;
  title: string;
  text: string;
  from: string;
  to: string;
  targetIds: Id[];
  taskIds: Id[];
  shiftId: Id | null;
  /** 版本、没有对应班次的变化才有：归哪一列火车。一张单据牵涉几列，一列一条，各等各的管理人 */
  trainId?: Id | null;
  versionId?: Id | null;
  groupId?: Id | null;
  by?: Id;
  doneOn?: Day;
  /** 这件事已经过去，再发生算新的 */
  over?: boolean;
}

/** 一次查询的结论。只有'确实没有'才能说没有 */
export type PullResult = '取全了' | '取到一部分' | '说不准全不全' | '确实没有' | '没权限' | '没连上' | '没有这项能力';

/** 一个范围最近一次取数 */
export interface RefreshAt {
  run?: Id | null;
  pull: string | null;
  by: Id | null;
  on: Day;
  /** 范围，显示用 */
  scope: string;
  result: PullResult;
  part: '全部' | '部分' | '没连上';
  /** 还能接着取 */
  more: boolean;
  text: string;
  /** 来源确认这条 RR 下没有 SR */
  none?: boolean;
  /** '版本'：没单独取过，只是按部件版本顺带查到 */
  via?: string;
  /** 没查到它的说法 */
  miss?: string;
  /** 只有按班次取的才有：算这一班、当时还没纳入管理也没说不计入的 SR 号 */
  left?: string[];
}
export interface RefreshRun extends Partial<RefreshAt> {
  id: Id;
  /** 几项变化 */
  n: number;
  by: Id | null;
  on: Day;
  scope: string;
  text: string;
}
export interface RefreshGap {
  run: Id;
  /** 哪个范围，同 at 的键 */
  key: string;
  demandId: Id | null;
  no: string | null;
  under: string | null;
  /** 少几条，说不出编号时才有 */
  n?: number;
  why: string;
  text: string;
}

/** 来源给出过这个 RR 自己。from 是哪个来源；file 是只在文件里见过。平台没给标识的，没有 id */
export interface RrSeen { id?: string; project?: string; from?: string; file?: true }
export interface Refresh {
  /** 最近一次全部刷新 */
  last: RefreshAt | null;
  /** 看板上的 RR 号 → 来源给过的 RR 自己。只差写法的两条靠它分清；后来查不到了也不动它。以前的库没有 */
  rrs?: Record<string, RrSeen>;
  /** 'all'、'rr:RR-1042'、'shift:am-9.3' → 最近一次 */
  at: Record<string, RefreshAt>;
  /** 最近 20 次，新的在前 */
  runs: RefreshRun[];
  gaps: RefreshGap[];
  fail?: { on: Day; scope: string; text: string } | null;
}

/* ---------- 日历 ---------- */

/** 除了 edits，都来自日历文件（配置），不落库 */
export interface Calendar {
  source: string;
  range: { from: Day; to: Day };
  holidays: { name: string; from: Day; to: Day }[];
  /** 调休上班的周末 */
  workWeekends: Day[];
  /** 人单独改的：哪天、是不是工作日、叫什么。落库 */
  edits: Record<Day, CalendarEdit>;
}
export interface CalendarEdit { work: boolean; name: string }

/* ---------- 合起来 ---------- */

export type Table<T> = Record<Id, T>;

export interface State {
  v: 2;
  /** 服务端时钟给，不落库 */
  today: Day;
  /** 编号用的计数，只增不减 */
  seq: number;
  /** 接入了只读来源 */
  sourceOn: boolean;
  roleLevels: RoleLevels;
  calendar: Calendar;
  people: Table<Person>;
  groups: Table<Group>;
  components: Table<Component>;
  versions: Table<Version>;
  trains: Table<Train>;
  shifts: Table<Shift>;
  demands: Table<Demand>;
  /** 需求的先后，编号 */
  order: Id[];
  contents: Table<Content>;
  targets: Table<Target>;
  /** 键是 SR 号、AR 号 */
  srs: Table<Sr>;
  ars: Table<Ar>;
  tasks: Table<Task>;
  needs: Table<Need>;
  rounds: Table<Round>;
  others: Table<Other>;
  diffs: Table<Diff>;
  applies: Table<Apply>;
  refresh: Refresh;
}

/* ---------- 不在 State 里的 ---------- */

/** 去哪：某个对象，或者某一页。网址由 link.ts 拼 */
export type Link =
  | { kind: 'demand' | 'target' | 'task' | 'shift' | 'train' | 'person' | 'group' | 'content' | 'sr' | 'ar'; id: Id }
  | { page: string; params?: Record<string, string> };

/** 变更记录的一句话 */
export interface LogLine {
  id: string;
  on: Day;
  /** null：系统 */
  by: Id | null;
  /** 哪个操作 */
  type: string;
  /** 哪个对象，和 objId 一起看 */
  kind: string;
  objId: string;
  demandId?: Id | null;
  text: string;
  reason: string;
  /** '看板' 或 'DevOps 刷新' */
  from: string;
  /** 这句就是组长的回复，“以前回复过什么”要用 */
  said?: boolean;
}

export interface Notice {
  id: string;
  to: Id;
  on: Day;
  /** null：系统 */
  by: Id | null;
  text: string;
  /** 全部内容，第一句不一定就是 text */
  lines?: string[];
  link: Link | null;
  /** 对应他工作台上的哪一条（'code|id'）；那条没了就算看过 */
  todo?: string | null;
  /** 说的是哪条任务晚了；不晚了就算看过 */
  late?: Id | null;
  read: boolean;
}

/** 冻结的一天。任务的投入是当天实际记下的 */
export interface FrozenDay {
  v: 2;
  people: Record<Id, { used: number; cap: number; leave: string; items: [key: string, ratio: number][] }>;
  groups: Record<Id, { used: number; cap: number }>;
}
export type Past = Record<Day, FrozenDay>;

/* ---------- 操作的回答 ---------- */

/**
 * 能不能办。code：me 没有身份（没登录、没加入），past 正在看过去的一天，type 没有这种操作，gone 东西没了，
 * train 不归本人管，role 限定了角色，level 等级不够，input 参数不对（field 是哪一格），gate 眼下不该办
 */
export interface Can {
  ok: boolean;
  reason: string;
  need: number;
  code?: 'me' | 'past' | 'type' | 'gone' | 'train' | 'role' | 'level' | 'input' | 'gate';
  field?: string;
}
/** field 是 null 或没有的，不属于哪一格 */
export interface FieldError { field?: string | null; text: string }

/** 抽屉打开时的样子。各种操作的预填和选项都不一样，这里只能是 any；要准的用 ops.ts 的 FormFor */
export interface Form { title: string; now: string[]; vals: Record<string, any>; opts: Record<string, any>; note: string }

/** 改之前、改之后 */
type Two<T> = [T, T];
/** 一个交付目标变了什么。原来没有这个目标的，前一个是 null */
export interface TargetMove {
  id: Id;
  name: string;
  plan: Two<Id | null>;
  forecast: Two<Id | null>;
  fit: [Fit['code'] | null, Fit['code']];
  /** 没变的是空串 */
  planText: string;
  forecastText: string;
  isNew: boolean;
  better: boolean;
  fitText: Two<string>;
}
export interface TaskMove {
  id: Id;
  name: string;
  start: Two<Day | null>;
  end: Two<Day | null>;
  isNew: boolean;
  guess: boolean;
  text: string;
}
/** 一个人或一个组连着几天的投入变了。load 是百分比 */
export interface LoadMove { id: Id; name: string; from: Day; to: Day; load: Two<number>; over: Two<number>; /** 几个工作日 */ n: number; leave: boolean; text: string }
/** 一份工作：哪天要、哪天好变了 */
export interface NeedMove {
  id: Id;
  name: string;
  /** 截止日叫什么 */
  due: string;
  /** 不含截止日那一句 */
  note: string;
  must: Two<Day | null>;
  plan: Two<Day | null>;
  forecast: Two<Day | null>;
  planBad: Two<boolean>;
  runBad: Two<boolean>;
  text: string;
}
/** 办了以后哪些交付目标、任务、人、组、依赖变了，前后各是什么 */
export interface Impact {
  targets: TargetMove[];
  tasks: TaskMove[];
  people: LoadMove[];
  groups: LoadMove[];
  needs: NeedMove[];
  shifts: Id[];
  empty: boolean;
  line: string;
}

export interface Preview {
  ok: boolean;
  errors: FieldError[];
  warnings: string[];
  /** 不是空串就要写原因 */
  needReason: string;
  /** 有人或组超得更多，要点“仍然安排” */
  force: boolean;
  forceText: string;
  impact: Impact | null;
  changes: string[];
  /** 办完以后自己还要接着办的几句，不在 changes 里；检查没过的没有这一格 */
  own?: string[];
  notify: { id: Id; name: string }[];
  title: string;
  /** 各操作自己的结论：逐条排不排得下、还差几人天。要准的用 ops.ts 的 PreviewFor */
  [extra: string]: any;
}

/** 接下来谁办什么。personId 是 null 的，还没定归谁 */
export interface Next { personId: Id | null; personIds?: Id[]; name: string; text: string; say: string }
export interface Receipt {
  id: string;
  type: string;
  title: string;
  tone: 'ok' | 'warn' | string;
  /** 回执上的一个按钮 */
  act: { label: string; to: Link | { type: string; payload: object } } | null;
  /** 还能接着办的另一件，按钮放在前面那个的旁边 */
  act2?: Receipt['act'];
  /** 带来的变化 */
  changes: string[];
  /** 接下来谁办什么 */
  next: Next[];
  notified: Id[];
  notifiedText: string;
  impact: Impact;
  on: Day;
  link: Link | null;
}

/** 试办一次的结果。ok 是能算；errors 里还可能差一条原因，那样不能保存 */
export type Sim =
  | { ok: false; errors: FieldError[]; warnings: string[]; needReason: string; extra?: object }
  | {
    ok: true;
    errors: FieldError[];
    warnings: string[];
    needReason: string;
    extra: object;
    force: boolean;
    forceText: string;
    impact: Impact;
    changes: string[];
    notify: { id: Id; name: string }[];
    state: State;
    calc: Calc;
    logs: LogLine[];
    notices: Notice[];
    receipt: Receipt;
  };

/** 推算好的数据。每个方法见 calc.ts */
export type { Calc, Say };

/** 操作执行时手里的东西：在 s 上改，用下面几个方法说改了什么、告诉谁 */
export interface Run<P = unknown> {
  /** 操作的名字 */
  type: string;
  /** 复制出来的一份，直接改 */
  s: State;
  /** 改之前的推算和说法 */
  c: Calc;
  S: Say;
  /** 整理过的参数 */
  p: P;
  me: Person | null;
  /** 办的人的编号，记在改的东西上；系统办的是 null */
  by: Id | null;
  today: Day;
  reason: string;
  /** 回执标题 */
  title: string;
  link: Link | null;
  /** 回执里要带上这几个人的负载 */
  focus: Id[];
  /** 新建的那个对象；一次建几个的，newId 是第一个 */
  newId?: Id;
  newIds?: Id[];
  /** idle：什么都没变，如没连上来源 */
  tone?: 'ok' | 'warn' | 'idle';
  /** 新编号，如 'K9012' */
  id(kind: string): Id;
  /** 回执的一句“带来的变化”。rank 越小越靠前：0 这次改的，3 顺带改的，9 说明 */
  line(text: string | false | null | undefined, rank?: number): void;
  /** 通知。next 是对方接下来要办的事，前面会加上名字 */
  tell(ids: Id | readonly (Id | null | undefined | false)[] | null | undefined, text: string, link?: Link | null, next?: string): void;
  log(kind: string, objId: Id, text: string, more?: Partial<LogLine>): void;
  /** 改完重算以后再跑 */
  after(f: (c: Calc, S: Say) => void): void;
  /** 已经逐条说过的任务，后面不再说一遍 */
  told: Id[];
  act: Receipt['act'];
  act2?: Receipt['act'];
  /** 回执“接下来”里不发给某个人、只说明归谁的话 */
  also: Next[];
}

/** 都按当前数据、当前身份算，不改数据 */
export interface Act {
  types: Record<string, { name: string; need: unknown } | undefined>;
  name(type: string, payload?: unknown): string;
  can(type: string, payload?: unknown): Can;
  form(type: string, payload?: unknown): Form;
  preview(type: string, payload?: unknown): Preview;
}
