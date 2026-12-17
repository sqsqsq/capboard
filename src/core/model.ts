export type DateString = string;
export type Pool = '开发' | '测试';
export type ToolRole = '产品' | '开发' | 'SE' | '测试' | 'SE 组长' | '测试经理' | '测试组长' | '开发经理' | '开发组长' | '管理员';
export type Role = ToolRole | '版本经理'; // 第一版模板和库仍用旧角色名
export type Level = 0 | 1 | 2 | 3 | 4 | 5;
export type RoleLevels = Record<ToolRole, Level>;
export type Phase = '开发' | '测试' | '等测试' | '没有占用';
export type PoolCategory = 'SE' | Pool;
export type AssignmentPhase = '设计' | '开发' | '测试' | '配合测试';
export type Side = '端侧' | '云侧';
export type Decision = '待接纳' | '退回' | '已接纳' | '跟踪中' | '已取消';

export interface WorkPool {
  id: string;
  name: string;
  category: PoolCategory;
  side: Side;
  leader?: string;
  source: '按人数' | '按成员';
  tiers?: { people: number; pct: number }[];
  pending?: boolean;
}

export interface Assignment {
  id: string;
  itemId: string;
  phase: AssignmentPhase;
  poolId?: string;
  people?: number;
  pct: number;
  personDays?: number;
  named?: string[];
  owner?: string;
  side: Side | '不限';
  confirmed: boolean;
  predecessors?: string[];
  follows?: string[];
  supportFor?: string;
  span?: '全程' | number;
  manualStart?: DateString;
  trialStart?: DateString;
  planned?: { from: DateString; to: DateString };
  forced?: boolean;
  forceReason?: string;
  forcedBy?: string;
  actualStart?: DateString;
  finished?: boolean;
  actualFinish?: DateString;
  actualPersonDays?: number;
  reportNo?: string;
  remaining?: number;
  remainingAsOf?: DateString;
  cancelledOn?: DateString;
}

export interface FirstCommit {
  train: string;
  at: string;
  by: string;
  importId: number | null;
}

export interface SourceRef {
  seq: number;
  importId?: number;
  importRow?: string;
}

export interface Person {
  id: string;
  name: string;
  empNo?: string;
  pool: PoolCategory | '不占池';
  group?: string;
  joinDate?: DateString;
  leaveDate?: DateString;
  roles: Role[];
  poolId?: string;
  pct?: number;
}

export interface Identity extends Person {
  level: Level;
  roleLevels: RoleLevels;
}

/** 统一账号模式的加入申请，按 join.* 记录重放（6.2 节，D-166）。 */
export interface JoinRequest {
  id: string;
  empNo: string;
  name: string;
  roles: ToolRole[];
  /** 马上生效的角色。 */
  granted: ToolRole[];
  /** 待批的角色；重名的整条在这里。 */
  pending: ToolRole[];
  /** 名单里同名的人的人员 id。 */
  sameName?: string;
  /** 提交时申请人已在名单里（网页写“申请角色”，否则“申请加入”）。 */
  listed: boolean;
  /** 姓名是本人填的（公司账号没给）。 */
  nameTyped?: boolean;
  status: '待批' | '已批' | '已驳回' | '已撤回';
  submittedAt: string;
  /** 附言（join.request 的原因）。 */
  note?: string;
  /** 加入时选的池（池 id，1.1.0 起）；选了“不知道”的、1.0.0 的申请没有。 */
  pool?: string;
  /** 处理人的人员 id；只有马上生效的没有。 */
  decidedBy?: string;
  decidedByName?: string;
  decidedAt?: string;
  /** 批或驳回的原因。 */
  reason?: string;
  resolution?: { personId?: string; name?: string };
}

export interface Item {
  id: string;
  name: string;
  type: '需求' | '专项' | '穿刺';
  proposer: string;
  proposedOn?: DateString;
  urgency?: '紧急' | '固定日期' | '普通' | '技术改进';
  expectedRelease?: DateString;
  urgencyReason?: string;
  cloud?: '是' | '否';
  dependency?: string;
  dependencyReady?: DateString;
  devPeople?: number;
  devDaysEach?: number;
  earliestStart?: DateString;
  devNames?: string[];
  testPeople?: number;
  testDaysEach?: number;
  testNames?: string[];
  remainingAsOf?: DateString;
  group?: string;
  status: '排队' | '退回' | '已接纳' | '进行中' | '已完成' | '已取消';
  queueOrder?: number;
  startDate?: DateString;
  committedTrain?: string;
  note?: string;
  plannedTestStart?: DateString;
  preconditions?: string;
  cloudDoneDate?: DateString;
  acceptance?: { date: DateString; reportNo?: string; by: string; recordedOn: DateString };
  boardedTrain?: string;
  todayPhase?: Phase;
  todayPhaseDate?: DateString;
  decision?: Decision;
  withTrain?: boolean;
  totalPersonDays?: number;
  closed?: boolean;
  cancelledOn?: DateString;
  assignments?: Assignment[];
  assignmentSeq?: number;
}

export interface Leave {
  id: string;
  person: string;
  from: DateString;
  to: DateString;
  note?: string;
}

export interface Parallel {
  id: string;
  type: '问题处理' | '公共事务' | '缓冲' | '专项' | '穿刺';
  name?: string;
  pool: Pool;
  from: DateString;
  to: DateString;
  personDays: number;
  note?: string;
  poolId?: string;
  personId?: string;
  pct?: number;
}

export interface TrainParam {
  train: string;
  releaseDate?: DateString;
  crowdDays?: number;
  fullTestDays?: number;
  cloudAheadDays?: number;
  fullTestPersonDays?: number;
  devFixPersonDays?: number;
  note?: string;
  depart?: '是' | '否';
  fullTestShares?: Record<string, number>;
  devFixShares?: Record<string, number>;
}

export interface BufferUse {
  from: DateString;
  to: DateString;
  people: number;
  pool?: Pool;
  poolId?: string;
}

export interface Sourced<T> {
  value: T;
  sourceRef: SourceRef;
  fieldSources: Record<string, SourceRef>;
}
