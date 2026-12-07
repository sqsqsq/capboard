export type DateString = string;
export type Pool = '开发' | '测试';
export type Role = '产品' | '开发' | '测试' | '开发组长' | '开发经理' | '测试经理' | '版本经理' | '管理员';
export type Phase = '开发' | '测试' | '等测试' | '没有占用';

export interface SourceRef {
  seq: number;
  importId?: number;
  importRow?: string;
}

export interface Person {
  id: string;
  name: string;
  empNo?: string;
  pool: Pool | '不占池';
  group?: string;
  joinDate?: DateString;
  leaveDate?: DateString;
  roles: Role[];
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
}

export interface BufferUse {
  from: DateString;
  to: DateString;
  people: number;
  pool?: Pool;
}

export interface Sourced<T> {
  value: T;
  sourceRef: SourceRef;
  fieldSources: Record<string, SourceRef>;
}
