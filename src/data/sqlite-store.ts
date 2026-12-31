import { closeSync, existsSync, mkdirSync, openSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { readAsset } from '../assets.ts';
import { createClock, type Clock } from '../server/clock.ts';
import { SCHEMA_VERSION, VERSION } from '../version.ts';
import type { Level } from '../core/model.ts';
import type {
  Client, Commit, Entry, EntryKind, EntryQuery, FrozenDay, ImportRecord, NewEntry, MakeBase, NewImport, NewNotification, Notification,
  Start, StorageHealth, StoreProvider,
} from './store.ts';

type Row = Record<string, SQLOutputValue>;

const initialSchema = readAsset('schema').toString('utf8');
const PREFS = 'CREATE TABLE IF NOT EXISTS prefs (person_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (person_id, key))';
/** 冻结过的一天要换掉以前，原样留一份。第一次用到时建。 */
const KEPT = 'CREATE TABLE IF NOT EXISTS frozen_kept (date TEXT PRIMARY KEY, data TEXT NOT NULL, data_version INTEGER NOT NULL, frozen_at TEXT NOT NULL)';
const missingVersion = '数据库缺少库结构版本，请从备份恢复';
export const FIRST_EDITION = '这是第一版的库：请先用 1.2.0 的程序运行 migrate-v1，再升级到 2.0.0';

/** 库结构的增量步骤（6.12 节）：键是升级前的版本，跑完升一级、加一行 schema_version。以后每一级加一段。 */
const migrations: Record<number, (db: DatabaseSync) => void> = {
  2: () => {}, // 2 → 3：不改表，只加一行 schema_version
  3: (db) => db.exec('ALTER TABLE notifications ADD COLUMN data TEXT'),
  // 4 → 5：加个人偏好表。State 里多了分段的投入，旧程序存一次就会丢，靠这一级不让旧程序打开
  4: (db) => db.exec(PREFS),
};

const parse = <T>(value: SQLOutputValue): T => JSON.parse(value as string) as T;
const nullableJson = (value: unknown): string | null => value == null ? null : JSON.stringify(value);

function toEntry(row: Row): Entry {
  return {
    seq: Number(row.seq),
    at: row.at as string,
    by: row.by_id as string,
    byName: row.by_name as string,
    roles: parse(row.roles),
    level: (row.level ?? null) as Level | null,
    client: row.client as Client,
    kind: row.kind as EntryKind,
    target: { type: row.target_type as string, id: row.target_id as string },
    baseVersion: Number(row.base_version),
    payload: parse(row.payload),
    reason: row.reason as string | null,
    effect: row.effect === null ? null : parse(row.effect),
    importId: row.import_id as number | null,
    importRow: row.import_row as string | null,
  };
}

function toImport(row: Row): ImportRecord {
  return {
    id: Number(row.id),
    at: row.at as string,
    by: row.by_id as string,
    byName: row.by_name as string,
    client: row.client as Client,
    reason: row.reason as string,
    fileName: row.file_name as string,
    fileSize: Number(row.file_size),
    fileSha256: row.file_sha256 as string,
    baseVersion: Number(row.base_version),
    firstSeq: row.first_seq as number | null,
    lastSeq: row.last_seq as number | null,
    summary: parse(row.summary),
    issues: parse(row.issues),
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

  /** 这次打开时升级了库结构：升级前的版本和那份备份（serve 打印用，10.8 节）。 */
  upgrade: { from: number; backup: string } | undefined;

  /**
   * 打开库（6.9 节，D-182）：一张表都没有的新建，比程序旧的先备份再逐级跑增量步骤。自检不走这里，走 inspect。
   * `base` 给了就保证库里有起点。
   */
  static async open(path: string, clock: Clock = createClock(), setup: { base?: MakeBase } = {}): Promise<SQLiteStore> {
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
          store.ensureBase(setup.base);
        });
        return store;
      }
      // 升级不重跑建表、不重新初始化角色和等级（D-182）
      const backup = version < SCHEMA_VERSION && !memory
        ? await store.backup(join(dirname(path), 'backups'), `升级前-库结构${version}`)
        : undefined;
      store.transaction(() => {
        for (let step = version; step < SCHEMA_VERSION; step++) {
          migrations[step](store.db);
          store.db.prepare('INSERT INTO schema_version VALUES (?, ?, ?)').run(step + 1, clock.now(), VERSION);
        }
        store.ensureBase(setup.base);
      });
      if (backup) store.upgrade = { from: version, backup };
      return store;
    } catch (error) {
      store.close();
      throw error;
    }
  }

  private ensureBase(make?: MakeBase): void {
    if (!make || this.db.prepare("SELECT 1 FROM entries WHERE kind = 'base' LIMIT 1").get()) return;
    this.saveStart(make({ entries: this.entries(), imports: this.imports() }));
  }

  private saveStart({ base, notices = [], frozen = [] }: Start): number {
    const [{ seq }] = this.saveEntries([base]).entries;
    this.saveNotifications(notices.map((notice) => ({ seq, ...notice })));
    for (const [date, day] of frozen) this.saveFrozen(date, { ...day, dataVersion: seq });
    return seq;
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
    if (version === 1) throw new Error(FIRST_EDITION);
    if (version > SCHEMA_VERSION) throw new Error('数据库是新版本建的，请用新版本，或用升级前的备份恢复');
    for (let step = version; step < SCHEMA_VERSION; step++) if (!Object.hasOwn(migrations, step)) throw new Error(missingVersion);
    return version;
  }

  async schemaHistory(): Promise<{ version: number; at: string; app: string }[]> {
    return this.db.prepare('SELECT * FROM schema_version ORDER BY version').all().map(
      (row) => ({ version: Number(row.version), at: row.applied_at as string, app: row.app_version as string })
    );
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

  async commit(write: Commit): Promise<{ entries: Entry[]; importId?: number }> {
    return this.transaction(() => {
      const saved = this.saveEntries(write.entries ?? [], write.batch);
      this.saveNotifications((write.notices ?? []).map((notice) => ({ ...notice, seq: notice.seq ?? saved.entries[0]?.seq ?? null })));
      const read = this.db.prepare('UPDATE notifications SET read_at = ? WHERE seq = ? AND link = ? AND read_at IS NULL');
      for (const { seq, link } of write.settled ?? []) read.run(this.clock.now(), seq, link);
      for (const [date, day] of write.frozen ?? []) this.saveFrozen(date, day, day.corrected ? saved.entries[0]?.seq : undefined);
      return saved;
    });
  }

  /**
   * 体验实例重新来过：清空，写一条起点。起点接着原来的序号往后排，不从 1 开始：
   * 开着的页面手上是旧的版本号，这样才认得出整库换过，照旧数据填的也存不进来。
   */
  async reset(start: Start): Promise<void> {
    this.transaction(() => {
      this.db.exec(`${KEPT}; DELETE FROM frozen_kept; DELETE FROM frozen; DELETE FROM notifications; DELETE FROM imports;`);
      this.db.prepare('DELETE FROM entries WHERE seq < ?').run(this.saveStart(start));
    });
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
      const payload = JSON.stringify(entry.payload);
      const result = insert.run(
        entry.at, entry.by, entry.byName,
        JSON.stringify(entry.roles),
        entry.level ?? null,
        entry.client, entry.kind, entry.target.type, entry.target.id, entry.baseVersion, payload,
        entry.reason ?? null,
        nullableJson(effect),
        importId ?? null,
        importRow,
      );
      // 还回去的是存成 JSON 再读出来的，和重启以后读到的一样
      return {
        ...entry,
        payload: JSON.parse(payload),
        level: entry.level ?? null,
        seq: Number(result.lastInsertRowid),
        importId: importId ?? null,
        importRow, effect
      };
    });
    if (importId !== undefined && saved.length) {
      this.db.prepare('UPDATE imports SET first_seq = ?, last_seq = ? WHERE id = ?').run(saved[0].seq, saved.at(-1)!.seq, importId);
    }
    return { entries: saved, importId };
  }

  private insertImport(batch: NewImport): number {
    const insert = this.db.prepare(`
      INSERT INTO imports (
        at, by_id, by_name, client, reason, file_name, file_size, file_sha256,
        base_version, summary, issues, effect
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const { at, by, byName, client, reason, fileName, fileSize, fileSha256, baseVersion, summary, issues, effect } = batch;
    const result = insert.run(
      at, by, byName, client, reason, fileName, fileSize, fileSha256,
      baseVersion, JSON.stringify(summary), JSON.stringify(issues), nullableJson(effect),
    );
    return Number(result.lastInsertRowid);
  }

  async listEntries(query: EntryQuery = {}): Promise<Entry[]> {
    return this.entries(query);
  }

  private entries(query: EntryQuery = {}): Entry[] {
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

  async listImports(query: { sinceTime?: string; untilTime?: string } = {}): Promise<ImportRecord[]> {
    return this.imports(query);
  }

  private imports(query: { sinceTime?: string; untilTime?: string } = {}): ImportRecord[] {
    return this.db.prepare('SELECT * FROM imports WHERE at >= ? AND at <= ? ORDER BY id')
      .all(query.sinceTime ?? '', query.untilTime ?? '9999')
      .map(toImport);
  }

  /** 过了的日子不重写，只有更正、补归属的除外；换掉以前，最初的那份留在 frozen_kept 里。 */
  private saveFrozen(date: string, day: FrozenDay, correctedBy?: number): void {
    if (correctedBy !== undefined) {
      this.db.exec(KEPT);
      this.db.prepare('INSERT OR IGNORE INTO frozen_kept SELECT date, data, data_version, frozen_at FROM frozen WHERE date = ?').run(date);
    }
    this.db.prepare(`INSERT ${correctedBy === undefined ? 'OR IGNORE' : 'OR REPLACE'} INTO frozen VALUES (?, ?, ?, ?, ?)`).run(
      date,
      JSON.stringify(day.data),
      day.dataVersion, day.frozenAt,
      correctedBy ?? null
    );
  }

  async listFrozen(from: string, to = '9999'): Promise<{ date: string; data: unknown }[]> {
    return this.db.prepare('SELECT date, data FROM frozen WHERE date >= ? AND date <= ? ORDER BY date').all(from, to).map(
      (row) => ({ date: row.date as string, data: parse(row.data) })
    );
  }

  async firstFrozen(): Promise<string | undefined> {
    return this.db.prepare('SELECT min(date) AS date FROM frozen').get()?.date as string | null ?? undefined;
  }

  async listPrefs(personId: string): Promise<Record<string, unknown>> {
    return Object.fromEntries(
      this.db.prepare('SELECT key, value FROM prefs WHERE person_id = ?').all(personId).map((row) => [row.key as string, parse(row.value)])
    );
  }

  async savePref(personId: string, key: string, value: unknown): Promise<void> {
    if (value === null) this.db.prepare('DELETE FROM prefs WHERE person_id = ? AND key = ?').run(personId, key);
    else this.db.prepare('INSERT OR REPLACE INTO prefs VALUES (?, ?, ?, ?)').run(personId, key, JSON.stringify(value), this.clock.now());
  }

  private saveNotifications(notifications: readonly NewNotification[]): void {
    const insert = this.db.prepare(`
      INSERT INTO notifications (at, to_id, kind, title, body, link, seq, import_id, data, read_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const n of notifications) {
      insert.run(n.at, n.toId, n.kind, n.title, n.body, n.link, n.seq ?? null, n.importId ?? null, nullableJson(n.data), n.readAt ?? null);
    }
  }

  async listNotifications(personId: string): Promise<Notification[]> {
    return this.db.prepare('SELECT * FROM notifications WHERE to_id = ? ORDER BY id DESC').all(personId).map((row) => ({
      id: Number(row.id),
      at: row.at as string,
      toId: row.to_id as string,
      kind: row.kind as string,
      title: row.title as string,
      body: row.body as string,
      link: row.link as string,
      seq: row.seq as number | null,
      importId: row.import_id as number | null,
      readAt: row.read_at as string | null,
      data: row.data == null ? null : parse(row.data),
    }));
  }

  async hasNotification(kind: string, link: string): Promise<boolean> {
    return !!this.db.prepare('SELECT 1 FROM notifications WHERE kind = ? AND link = ? LIMIT 1').get(kind, link);
  }

  async markRead(personId: string, ids?: readonly number[]): Promise<void> {
    const some = ids ? ` AND id IN (${ids.map(() => '?').join(', ')})` : '';
    this.db.prepare(`UPDATE notifications SET read_at = ? WHERE to_id = ? AND read_at IS NULL${some}`).run(
      this.clock.now(),
      personId,
      ...ids ?? []
    );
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
