import type { Level } from '../core/model.ts';
import type { Change } from '../plan/changes.ts';
import type { LogLine, Notice, Past, State } from '../plan/types.ts';

export type Client = 'web' | 'cli';

export type EntryKind =
  /** 2.0.0：一次操作一条；起点（重放从最后一条起点开始）。下面其余的是 1.x 的，只读。 */
  | 'act'
  | 'base'
  | 'item.create'
  | 'item.update'
  | 'item.status'
  | 'item.accept'
  | 'queue.reorder'
  | 'trial.save'
  | 'remaining.update'
  | 'acceptance.pass'
  | 'train.boarding'
  | 'report.fill'
  | 'train.param'
  | 'person.upsert'
  | 'leave.upsert'
  | 'parallel.upsert'
  | 'leave.delete'
  | 'parallel.delete'
  | 'buffer.use'
  | 'correction'
  | 'entry.revoke'
  | 'rolelevel.set'
  | 'pool.upsert'
  | 'item.reject'
  | 'item.track'
  | 'item.close'
  | 'item.cancel'
  | 'item.resubmit'
  | 'item.recommit'
  | 'assign.save'
  | 'assign.force'
  | 'assign.start'
  | 'assign.finish'
  | 'assign.remaining'
  | 'assign.actual'
  | 'join.request'
  | 'join.approve'
  | 'join.reject'
  | 'join.withdraw'
  | 'train.confirm'
  | 'intake.keep';

/** 日历默认值的来源：内置默认、运维配的日历文件（7.20 节）。 */
export type DefaultFrom = 'builtin' | 'file';
/** `train.param` 的 `defaults`：这次改的每个字段写入时的默认值和来源；没有默认值的记 null（6.12 节）。 */
export type TrainParamDefaults = Record<string, { value: unknown; from: DefaultFrom } | null>;
/** `train.confirm`（target calendar-year）：确认时这一年度每一班这一组每一格的值和来源；from 是覆盖值那条写入的 seq 或默认值的来源。 */
export interface TrainConfirmPayload {
  group: 'plan' | 'test';
  values: Record<string, Record<string, { value: unknown; from: DefaultFrom | number } | null>>;
}
/** `intake.keep`（target person）：待纳入的人保持不占池，pool 是他当时选的池，没选的 null。 */
export interface IntakeKeepPayload { pool: string | null }

export interface Target {
  type: string;
  id: string;
}

/** `act` 的内容：重放只套 changes，不重跑操作，以后规则改了历史不变。 */
export type ActPayload = {
  type: string;
  title: string;
  changes: Change[];
  logs: LogLine[];
  lines: string[];
  /** 更正过去的一天时，人力记录里被换掉的那几行原来是什么。 */
  replaced?: Past;
  /** 网页给这一次保存起的编号，旧记录、命令行没有。 */
  saveId?: string;
};
/** `base` 的内容：完整的起点。logs 是起点以前就有的变更记录（演示数据带着的）。 */
export type BasePayload = {
  state: State;
  logs?: LogLine[];
  scene?: Scene;
};
/** 体验实例现在是哪个起点。today 是在页面上换过来的才有，那以后今天就是这一天；没有的照配置。mark 每放一份数据就换一个。 */
export interface Scene { id: string; name: string; today?: string; mark?: string }

interface Attribution {
  at: string;
  by: string;
  byName: string;
  client: Client;
  baseVersion: number;
}

export interface NewEntry extends Attribution {
  roles: string[];
  level?: Level | null;
  kind: EntryKind;
  target: Target;
  payload: object;
  reason?: string | null;
  effect?: Record<string, unknown> | null;
  importRow?: string | null;
}

export interface Entry extends NewEntry {
  payload: Record<string, unknown>;
  seq: number;
  importId: number | null;
}

export interface NewImport extends Attribution {
  reason: string;
  fileName: string;
  fileSize: number;
  fileSha256: string;
  summary: Record<string, unknown>;
  issues: unknown[];
  effect?: Record<string, unknown> | null;
}

export interface ImportRecord extends NewImport {
  id: number;
  firstSeq: number | null;
  lastSeq: number | null;
}

export interface FrozenDay {
  data: unknown;
  dataVersion: number;
  frozenAt: string;
  /** 更正：这一天重算，换掉原来的那份，记下是哪条写入改的。 */
  corrected?: boolean;
}

export interface NewNotification {
  at: string;
  toId: string;
  kind: string;
  title: string;
  body: string;
  link: string;
  seq?: number | null;
  importId?: number | null;
  /** 2.0.0 的通知原样；1.x 的没有。 */
  data?: Notice | null;
  /** 演示数据里已经看过的。 */
  readAt?: string | null;
}

export interface Notification extends NewNotification {
  id: number;
  readAt: string | null;
}

export interface EntryQuery {
  afterSeq?: number;
  sinceTime?: string;
  untilTime?: string;
  target?: Target;
}

export interface StorageHealth {
  readable: boolean;
  writable: boolean;
  schemaVersion: number;
  detail: string;
}

/** 起点，和起点以前就该有的通知、人力记录（演示数据带着的）。 */
export interface Start { base: NewEntry; notices?: NewNotification[]; frozen?: Commit['frozen'] }
/** 算起点：库里没有 `base` 时在建库、升级的那个事务里调用。抛错就整个回滚，旧程序照样能打开。 */
export type MakeBase = (old: { entries: Entry[]; imports: ImportRecord[] }) => Start;

/** 一个事务里写的东西：录入记录、它们引起的通知、历史冻结，要么都在，要么都不在。 */
export interface Commit {
  entries?: NewEntry[];
  batch?: NewImport;
  /** 没写 seq 的，记成这次第一条录入记录引起的。 */
  notices?: NewNotification[];
  /** 办完了的事：哪条记录发的、指到哪里的通知，算看过。 */
  settled?: readonly { seq: number; link: string }[];
  frozen?: readonly (readonly [string, FrozenDay])[];
}

export interface StoreProvider {
  commit(write: Commit): Promise<{ entries: Entry[]; importId?: number }>;
  listEntries(query?: EntryQuery): Promise<Entry[]>;
  listImports(query?: { sinceTime?: string; untilTime?: string }): Promise<ImportRecord[]>;
  /** 从哪天起、到哪天为止冻结过的，按日期排。 */
  listFrozen(from: string, to?: string): Promise<{ date: string; data: unknown }[]>;
  /** 最早冻结过的那天。 */
  firstFrozen(): Promise<string | undefined>;
  listNotifications(personId: string): Promise<Notification[]>;
  /** 有没有发过这一条（“日历快到头”只提醒一次用）。 */
  hasNotification(kind: string, link: string): Promise<boolean>;
  /** 不给 ids 就是全部。 */
  markRead(personId: string, ids?: readonly number[]): Promise<void>;
  /** 一个人存的页面习惯：列、常用筛选。不进数据版本、改动记录和别人的页面。 */
  listPrefs(personId: string): Promise<Record<string, unknown>>;
  /** value 是 null 就是删掉。 */
  savePref(personId: string, key: string, value: unknown): Promise<void>;
  currentVersion(): Promise<number>;
  /** label 加在时间后面，如升级前的那份 `capboard-<时间>-升级前-库结构2.db`（10.5 节）。 */
  backup(toDir: string, label?: string): Promise<string>;
  health(): Promise<StorageHealth>;
  /** 每一级库结构是什么时候升的；新建的库只有一行。 */
  schemaHistory(): Promise<{ version: number; at: string; app: string }[]>;
}
