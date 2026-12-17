import { closeSync, existsSync, mkdirSync, openSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { readAsset } from '../assets.ts';
import { createClock, type Clock } from '../server/clock.ts';
import { SCHEMA_VERSION, VERSION } from '../version.ts';
import type { Level, RoleLevels } from '../core/model.ts';
import { defaultRoleLevels, toolRoles } from '../core/role-levels.ts';
import type {
  Client, Entry, EntryKind, EntryQuery, FrozenDay, ImportRecord, NewEntry,
  NewImport, NewNotification, Notification, StorageHealth, StoreProvider,
} from './store.ts';

type Row = Record<string, SQLOutputValue>;

const initialSchema = readAsset('schema').toString('utf8');
const missingVersion = '数据库缺少库结构版本，请从备份恢复';

/** 库结构的增量步骤（6.12 节）：键是升级前的版本，跑完升一级、加一行 schema_version。以后每一级加一段。 */
const migrations: Record<number, (db: DatabaseSync) => void> = {
  2: () => {}, // 2 → 3：不改表，只加一行 schema_version
};

const parse = <T>(value: SQLOutputValue): T => JSON.parse(value as string) as T;
const nullableJson = (value: unknown): string | null => value == null ? null : JSON.stringify(value);

function toEntry(row: Row): Entry {
  return {
    seq: Number(row.seq), at: row.at as string, by: row.by_id as string,
    byName: row.by_name as string, roles: parse(row.roles), level: (row.level ?? null) as Level | null, client: row.client as Client,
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

  static rejectLegacy(path: string): void {
    if (!existsSync(path)) return;
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const version = db.prepare("SELECT name FROM sqlite_schema WHERE name = 'schema_version'").get()
        && db.prepare('SELECT max(version) AS version FROM schema_version').get()?.version;
      if (version === 1) throw new Error('这是第一版的库，请先跑 migrate-v1');
    } finally { db.close(); }
  }

  static readLegacyEntries(path: string, clock: Clock): Entry[] {
    if (!existsSync(path)) throw new Error('数据目录里没有第一版的 capboard.db');
    const store = new SQLiteStore(new DatabaseSync(path), clock);
    try {
      store.db.exec('PRAGMA busy_timeout = 5000');
      store.checkIntegrity();
      if (store.schemaVersion() !== 1) throw new Error('migrate-v1 只接受库结构版本 1');
      const checkpoint = store.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      if (checkpoint?.busy) throw new Error('第一版的库仍在使用，请先停掉第一版服务');
      return store.db.prepare('SELECT * FROM entries ORDER BY seq').all().map(toEntry);
    } finally { store.close(); }
  }

  /** 这次打开时升级了库结构：升级前的版本和那份备份（serve 打印用，10.8 节）。 */
  upgrade: { from: number; backup: string } | undefined;

  /** 打开库（6.9 节，D-182）：一张表都没有的新建，比程序旧的先备份再逐级跑增量步骤。自检不走这里，走 inspect。 */
  static async open(path: string, clock: Clock = createClock(), roleLevels = defaultRoleLevels): Promise<SQLiteStore> {
    const memory = path === ':memory:';
    if (!memory) mkdirSync(dirname(path), { recursive: true });
    const store = new SQLiteStore(new DatabaseSync(path), clock);
    try {
      const version = store.existingVersion();
      if (!memory) store.db.exec('PRAGMA journal_mode = WAL');
      store.db.exec('PRAGMA synchronous = FULL');
      if (version === undefined) {
        store.transaction(() => {
          store.db.exec(initialSchema);
          store.db.prepare('INSERT INTO schema_version VALUES (?, ?, ?)').run(SCHEMA_VERSION, clock.now(), VERSION);
          store.initializeRoleLevels(roleLevels);
        });
      } else if (version < SCHEMA_VERSION) {
        // 升级不重跑建表、不重新初始化角色和等级（D-182）
        const backup = await store.backup(join(dirname(path), 'backups'), `升级前-库结构${version}`);
        store.transaction(() => {
          for (let step = version; step < SCHEMA_VERSION; step++) {
            migrations[step](store.db);
            store.db.prepare('INSERT INTO schema_version VALUES (?, ?, ?)').run(step + 1, clock.now(), VERSION);
          }
        });
        store.upgrade = { from: version, backup };
      }
      return store;
    } catch (error) {
      store.close();
      throw error;
    }
  }

  /** 自检用（10.4 节，D-182）：只检查，不建库、不升级。库文件不存在或一张表都没有的返回 undefined；
   *  比程序旧、有增量步骤的照样打开，库结构不动。 */
  static inspect(path: string, clock: Clock): { store: SQLiteStore; version: number } | undefined {
    if (!existsSync(path)) return undefined;
    const store = new SQLiteStore(new DatabaseSync(path), clock);
    try {
      const version = store.existingVersion();
      if (version !== undefined) return { store, version };
    } catch (error) {
      store.close();
      throw error;
    }
    store.close();
    return undefined;
  }

  /** 按库结构版本放行或拒绝（6.9、6.12 节）；一张表都没有的返回 undefined。 */
  private existingVersion(): number | undefined {
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.checkIntegrity();
    const tables = this.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
    if (!tables.length) return undefined;
    if (!tables.some((row) => row.name === 'schema_version')) throw new Error(missingVersion);
    const version = this.schemaVersion();
    if (version === 1) throw new Error('这是第一版的库，请先跑 migrate-v1');
    if (version > SCHEMA_VERSION) throw new Error('数据库是新版本建的，请用新版本，或用升级前的备份恢复');
    for (let step = version; step < SCHEMA_VERSION; step++) if (!Object.hasOwn(migrations, step)) throw new Error(missingVersion);
    return version;
  }

  /** 从旧版升级来的：schema_version 里有 3，又有比 3 小的；返回升级到 3 的时间，不是的返回 null（6.12 节）。 */
  async upgradedAt(): Promise<string | null> {
    const rows = this.db.prepare('SELECT version, applied_at FROM schema_version').all();
    const three = rows.find((row) => Number(row.version) === 3);
    return three && rows.some((row) => Number(row.version) < 3) ? three.applied_at as string : null;
  }

  private initializeRoleLevels(levels: RoleLevels): void {
    const changes = Object.fromEntries(toolRoles.filter((role) => levels[role] !== defaultRoleLevels[role])
      .map((role) => [role, [defaultRoleLevels[role], levels[role]]]));
    if (Object.keys(changes).length) this.saveEntries([{
      at: this.clock.now(), by: '系统:建库', byName: '系统:建库', roles: [], level: null,
      client: 'cli', kind: 'rolelevel.set', target: { type: 'rolelevel', id: 'default' },
      baseVersion: 0, payload: changes, reason: '新库采用配置的默认等级',
    }]);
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

  async resetDemo(entries: NewEntry[], batch: NewImport, supplement: NewEntry[] = []): Promise<void> {
    this.transaction(() => {
      this.db.exec(`DELETE FROM frozen; DELETE FROM notifications; DELETE FROM imports;
        DELETE FROM entries WHERE by_id <> '系统:建库';`);
      this.saveEntries(entries, batch);
      if (supplement.length) this.saveEntries(supplement.map((entry) => ({ ...entry, baseVersion: this.schemaBootstrapCount() + entry.baseVersion })));
    });
  }

  private schemaBootstrapCount(): number {
    return this.db.prepare("SELECT seq FROM entries WHERE by_id = '系统:建库'").get()?.seq ? 1 : 0;
  }

  async isFresh(): Promise<boolean> {
    return !this.db.prepare("SELECT 1 FROM entries WHERE by_id <> '系统:建库' LIMIT 1").get();
  }

  private saveEntries(entries: NewEntry[], batch?: NewImport): { entries: Entry[]; importId?: number } {
      const importId = batch ? this.insertImport(batch) : undefined;
      const insert = this.db.prepare(`
        INSERT INTO entries (
          at, by_id, by_name, roles, level, client, kind, target_type, target_id, base_version,
          payload, reason, effect, import_id, import_row
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const saved = entries.map((entry): Entry => {
        const effect = importId === undefined ? entry.effect ?? null : null;
        const importRow = importId === undefined ? null : entry.importRow ?? null;
        const result = insert.run(
          entry.at, entry.by, entry.byName, JSON.stringify(entry.roles), entry.level ?? null, entry.client, entry.kind,
          entry.target.type, entry.target.id, entry.baseVersion, JSON.stringify(entry.payload),
          entry.reason ?? null, nullableJson(effect), importId ?? null, importRow,
        );
        return { ...entry, level: entry.level ?? null, seq: Number(result.lastInsertRowid), importId: importId ?? null, importRow, effect };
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

  async markReadBySeq(kind: string, seqs: readonly number[]): Promise<void> {
    if (!seqs.length) return;
    this.db.prepare(`UPDATE notifications SET read_at = ? WHERE kind = ? AND seq IN (${seqs.map(() => '?').join(', ')}) AND read_at IS NULL`)
      .run(this.clock.now(), kind, ...seqs);
  }

  async currentVersion(): Promise<number> {
    const row = this.db.prepare('SELECT max(seq) AS version FROM entries').get();
    return Number(row?.version ?? 0);
  }

  async backup(toDir: string, label?: string): Promise<string> {
    mkdirSync(toDir, { recursive: true });
    const timestamp = this.clock.now().slice(0, 19).replace(/-/g, '').replace('T', '-').replace(/:/g, '');
    let suffix = 0;
    let destination: string;
    for (;;) {
      destination = join(toDir, `capboard-${timestamp}${label ? `-${label}` : ''}${suffix ? `-${suffix}` : ''}.db`);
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
