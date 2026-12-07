import { closeSync, mkdirSync, openSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { readAsset } from '../assets.ts';
import { createClock, type Clock } from '../server/clock.ts';
import { SCHEMA_VERSION, VERSION } from '../version.ts';
import type {
  Client, Entry, EntryKind, EntryQuery, FrozenDay, ImportRecord, NewEntry,
  NewImport, NewNotification, Notification, StorageHealth, StoreProvider,
} from './store.ts';

type Row = Record<string, SQLOutputValue>;

const initialSchema = readAsset('schema').toString('utf8');

const parse = <T>(value: SQLOutputValue): T => JSON.parse(value as string) as T;
const nullableJson = (value: unknown): string | null => value == null ? null : JSON.stringify(value);

function toEntry(row: Row): Entry {
  return {
    seq: Number(row.seq), at: row.at as string, by: row.by_id as string,
    byName: row.by_name as string, roles: parse(row.roles), client: row.client as Client,
    kind: row.kind as EntryKind, target: { type: row.target_type as string, id: row.target_id as string },
    baseVersion: Number(row.base_version), payload: parse(row.payload), reason: row.reason as string | null,
    effect: row.effect === null ? null : parse(row.effect),
    importId: row.import_id as number | null, importRow: row.import_row as string | null,
  };
}

function toImport(row: Row): ImportRecord {
  return {
    id: Number(row.id), at: row.at as string, by: row.by_id as string, byName: row.by_name as string,
    client: row.client as Client, reason: row.reason as string, fileName: row.file_name as string,
    fileSize: Number(row.file_size), fileSha256: row.file_sha256 as string,
    baseVersion: Number(row.base_version), firstSeq: row.first_seq as number | null,
    lastSeq: row.last_seq as number | null, summary: parse(row.summary), issues: parse(row.issues),
    effect: row.effect === null ? null : parse(row.effect),
  };
}

export class SQLiteStore implements StoreProvider {
  private readonly db: DatabaseSync;
  private readonly clock: Clock;

  private constructor(db: DatabaseSync, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  static async open(path: string, clock: Clock = createClock()): Promise<SQLiteStore> {
    const memory = path === ':memory:';
    if (!memory) mkdirSync(dirname(path), { recursive: true });
    const store = new SQLiteStore(new DatabaseSync(path), clock);
    try {
      store.db.exec('PRAGMA busy_timeout = 5000');
      store.checkIntegrity();
      const tables = store.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
      const initialized = tables.some((row) => row.name === 'schema_version');
      if (!initialized && tables.length) throw new Error('数据库缺少库结构版本，请从备份恢复');
      const version = initialized ? store.schemaVersion() : 0;
      if (version > SCHEMA_VERSION) {
        throw new Error('数据库是新版本建的，请用新版本，或用升级前的备份恢复');
      }
      if (!memory) store.db.exec('PRAGMA journal_mode = WAL');
      store.db.exec('PRAGMA synchronous = FULL');
      if (version < SCHEMA_VERSION) {
        if (initialized && !memory) await store.backup(join(dirname(path), 'backups'));
        store.transaction(() => {
          store.db.exec(initialSchema);
          store.db.prepare('INSERT INTO schema_version VALUES (?, ?, ?)')
            .run(SCHEMA_VERSION, clock.now(), VERSION);
        });
      }
      return store;
    } catch (error) {
      store.close();
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  private checkIntegrity(): void {
    try {
      const results = this.db.prepare('PRAGMA quick_check').all();
      if (results.length !== 1 || results[0].quick_check !== 'ok') {
        throw new Error(results.map((row) => row.quick_check).join('；'));
      }
    } catch (error) {
      throw new Error('数据库完整性检查失败，请从备份恢复', { cause: error });
    }
  }

  private schemaVersion(): number {
    return Number(this.db.prepare('SELECT max(version) AS version FROM schema_version').get()?.version ?? 0);
  }

  private transaction<T>(execute: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = execute();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async appendEntries(entries: NewEntry[], batch?: NewImport): Promise<{ entries: Entry[]; importId?: number }> {
    return this.transaction(() => this.saveEntries(entries, batch));
  }

  async resetDemo(entries: NewEntry[], batch: NewImport): Promise<void> {
    this.transaction(() => {
      this.db.exec('DELETE FROM frozen; DELETE FROM notifications; DELETE FROM entries; DELETE FROM imports;');
      this.saveEntries(entries, batch);
    });
  }

  private saveEntries(entries: NewEntry[], batch?: NewImport): { entries: Entry[]; importId?: number } {
      const importId = batch ? this.insertImport(batch) : undefined;
      const insert = this.db.prepare(`
        INSERT INTO entries (
          at, by_id, by_name, roles, client, kind, target_type, target_id, base_version,
          payload, reason, effect, import_id, import_row
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const saved = entries.map((entry): Entry => {
        const effect = importId === undefined ? entry.effect ?? null : null;
        const importRow = importId === undefined ? null : entry.importRow ?? null;
        const result = insert.run(
          entry.at, entry.by, entry.byName, JSON.stringify(entry.roles), entry.client, entry.kind,
          entry.target.type, entry.target.id, entry.baseVersion, JSON.stringify(entry.payload),
          entry.reason ?? null, nullableJson(effect), importId ?? null, importRow,
        );
        return { ...entry, seq: Number(result.lastInsertRowid), importId: importId ?? null, importRow, effect };
      });
      if (importId !== undefined && saved.length) {
        this.db.prepare('UPDATE imports SET first_seq = ?, last_seq = ? WHERE id = ?')
          .run(saved[0].seq, saved.at(-1)!.seq, importId);
      }
      return { entries: saved, importId };
  }

  private insertImport(batch: NewImport): number {
    const result = this.db.prepare(`
      INSERT INTO imports (
        at, by_id, by_name, client, reason, file_name, file_size, file_sha256,
        base_version, summary, issues, effect
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      batch.at, batch.by, batch.byName, batch.client, batch.reason, batch.fileName, batch.fileSize,
      batch.fileSha256, batch.baseVersion, JSON.stringify(batch.summary), JSON.stringify(batch.issues),
      nullableJson(batch.effect),
    );
    return Number(result.lastInsertRowid);
  }

  async listEntries(query: EntryQuery = {}): Promise<Entry[]> {
    const where = ['seq > ?'];
    const args: (string | number)[] = [query.afterSeq ?? 0];
    if (query.sinceTime !== undefined) {
      where.push('at >= ?');
      args.push(query.sinceTime);
    }
    if (query.untilTime !== undefined) {
      where.push('at <= ?');
      args.push(query.untilTime);
    }
    if (query.target) {
      where.push('target_type = ? AND target_id = ?');
      args.push(query.target.type, query.target.id);
    }
    return this.db.prepare(`SELECT * FROM entries WHERE ${where.join(' AND ')} ORDER BY seq`).all(...args).map(toEntry);
  }

  async getImport(id: number): Promise<ImportRecord | null> {
    const row = this.db.prepare('SELECT * FROM imports WHERE id = ?').get(id);
    return row ? toImport(row) : null;
  }

  async listImports(query: { sinceTime?: string; untilTime?: string } = {}): Promise<ImportRecord[]> {
    const where: string[] = [];
    const args: string[] = [];
    if (query.sinceTime !== undefined) {
      where.push('at >= ?');
      args.push(query.sinceTime);
    }
    if (query.untilTime !== undefined) {
      where.push('at <= ?');
      args.push(query.untilTime);
    }
    const filter = where.length ? ' WHERE ' + where.join(' AND ') : '';
    return this.db.prepare('SELECT * FROM imports' + filter + ' ORDER BY id').all(...args).map(toImport);
  }

  async writeFrozen(date: string, day: FrozenDay): Promise<void> {
    this.db.prepare(`
      INSERT INTO frozen VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET data = excluded.data, data_version = excluded.data_version,
        frozen_at = excluded.frozen_at, corrected_by = excluded.corrected_by
      WHERE excluded.corrected_by IS NOT NULL
    `).run(date, JSON.stringify(day.data), day.dataVersion, day.frozenAt, day.correctedBy ?? null);
  }

  async readFrozen(date: string): Promise<FrozenDay | null> {
    const row = this.db.prepare('SELECT * FROM frozen WHERE date = ?').get(date);
    if (!row) return null;
    return {
      data: parse(row.data), dataVersion: Number(row.data_version),
      frozenAt: row.frozen_at as string, correctedBy: row.corrected_by as number | null,
    };
  }

  async appendNotifications(notifications: NewNotification[]): Promise<void> {
    this.transaction(() => {
      const insert = this.db.prepare(`
        INSERT INTO notifications (at, to_id, kind, title, body, link, seq, import_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const n of notifications) {
        insert.run(n.at, n.toId, n.kind, n.title, n.body, n.link, n.seq ?? null, n.importId ?? null);
      }
    });
  }

  async listNotifications(personId: string, query: { unreadOnly?: boolean } = {}): Promise<Notification[]> {
    const unread = query.unreadOnly ? ' AND read_at IS NULL' : '';
    return this.db.prepare(`SELECT * FROM notifications WHERE to_id = ?${unread} ORDER BY id DESC`)
      .all(personId).map((row) => ({
        id: Number(row.id), at: row.at as string, toId: row.to_id as string, kind: row.kind as string,
        title: row.title as string, body: row.body as string, link: row.link as string,
        seq: row.seq as number | null, importId: row.import_id as number | null, readAt: row.read_at as string | null,
      }));
  }

  async markRead(personId: string, id: number): Promise<void> {
    this.db.prepare('UPDATE notifications SET read_at = ? WHERE to_id = ? AND id = ? AND read_at IS NULL')
      .run(this.clock.now(), personId, id);
  }

  async currentVersion(): Promise<number> {
    const row = this.db.prepare('SELECT max(seq) AS version FROM entries').get();
    return Number(row?.version ?? 0);
  }

  async backup(toDir: string): Promise<string> {
    mkdirSync(toDir, { recursive: true });
    const timestamp = this.clock.now().slice(0, 19).replace(/-/g, '').replace('T', '-').replace(/:/g, '');
    let suffix = 0;
    let destination: string;
    for (;;) {
      destination = join(toDir, `capboard-${timestamp}${suffix ? `-${suffix}` : ''}.db`);
      try {
        closeSync(openSync(destination, 'wx'));
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        suffix += 1;
      }
    }
    try {
      await backup(this.db, destination);
      return destination;
    } catch (error) {
      unlinkSync(destination);
      throw error;
    }
  }

  async health(): Promise<StorageHealth> {
    let schemaVersion = 0;
    try {
      schemaVersion = this.schemaVersion();
      await this.currentVersion();
    } catch (error) {
      return { readable: false, writable: false, schemaVersion, detail: String(error) };
    }
    try {
      this.transaction(() => {});
      return { readable: true, writable: true, schemaVersion, detail: '数据库可读写' };
    } catch (error) {
      return { readable: true, writable: false, schemaVersion, detail: String(error) };
    }
  }
}
