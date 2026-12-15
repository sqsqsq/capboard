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
  | 'join.request' | 'join.approve' | 'join.reject' | 'join.withdraw';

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
  currentVersion(): Promise<number>;
  backup(toDir: string): Promise<string>;
  health(): Promise<StorageHealth>;
}
