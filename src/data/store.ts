import type { Level } from '../core/model.ts';

export type Client = 'web' | 'cli';

export type EntryKind =
  | 'item.create' | 'item.update' | 'item.status' | 'item.accept'
  | 'queue.reorder' | 'trial.save' | 'remaining.update' | 'acceptance.pass'
  | 'train.boarding' | 'report.fill' | 'train.param'
  | 'person.upsert' | 'leave.upsert' | 'parallel.upsert'
  | 'leave.delete' | 'parallel.delete' | 'buffer.use' | 'correction' | 'entry.revoke'
  | 'rolelevel.set' | 'pool.upsert' | 'item.reject' | 'item.track' | 'item.close' | 'item.cancel' | 'item.resubmit'
  | 'item.recommit' | 'assign.save' | 'assign.force' | 'assign.start' | 'assign.finish' | 'assign.remaining' | 'assign.actual'
  | 'join.request' | 'join.approve' | 'join.reject' | 'join.withdraw'
  | 'train.confirm' | 'intake.keep';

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
  payload: Record<string, unknown>;
  reason?: string | null;
  effect?: Record<string, unknown> | null;
  importRow?: string | null;
}

export interface Entry extends NewEntry {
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
  correctedBy?: number | null;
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

export interface StoreProvider {
  appendEntries(entries: NewEntry[], batch?: NewImport): Promise<{ entries: Entry[]; importId?: number }>;
  listEntries(query?: EntryQuery): Promise<Entry[]>;
  getImport(id: number): Promise<ImportRecord | null>;
  listImports(query?: { sinceTime?: string; untilTime?: string }): Promise<ImportRecord[]>;
  writeFrozen(date: string, day: FrozenDay): Promise<void>;
  readFrozen(date: string): Promise<FrozenDay | null>;
  appendNotifications(notifications: NewNotification[]): Promise<void>;
  listNotifications(personId: string, query?: { unreadOnly?: boolean }): Promise<Notification[]>;
  markRead(personId: string, id: number): Promise<void>;
  /** 所有收件人那条这一种、由这几条写入引起的通知算已读（W-20：待纳入结束、加入申请处理完）。 */
  markReadBySeq(kind: string, seqs: readonly number[]): Promise<void>;
  currentVersion(): Promise<number>;
  /** label 加在时间后面，如升级前的那份 `capboard-<时间>-升级前-库结构2.db`（10.5 节）。 */
  backup(toDir: string, label?: string): Promise<string>;
  health(): Promise<StorageHealth>;
  /** 从旧版升级到库结构 3 的时间；新建的库是 null（6.12 节）。 */
  upgradedAt(): Promise<string | null>;
}
