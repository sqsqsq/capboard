import { DatabaseSync } from 'node:sqlite';
import { readAsset } from '../../src/assets.ts';
import { calculateCalendar, type CalendarConfig } from '../../src/core/calendar.ts';
import { poolCapacity } from '../../src/core/pool-capacity.ts';
import type { RoleLevels } from '../../src/core/model.ts';
import { defaultRoleLevels } from '../../src/core/role-levels.ts';
import { replay } from '../../src/data/replay.ts';
import { SQLiteStore } from '../../src/data/sqlite-store.ts';
import type { Entry, EntryKind, NewEntry, NewImport } from '../../src/data/store.ts';
import { createClock } from '../../src/server/clock.ts';
import upgraded from '../fixtures/upgrade-120.json' with { type: 'json' };
import sample from '../fixtures/v120-d1.json' with { type: 'json' };

export const config = JSON.parse(readAsset('calendar').toString('utf8')) as CalendarConfig;
export const today = '2027-03-04';
const actor = { by: '系统:初始导入', byName: '初始导入', roles: [], client: 'web' as const };

/** 1.x 的演示数据 D1，从 1.2.0 的程序里取出来固定成样本。 */
const saved = sample as unknown as { entries: NewEntry[]; supplement: NewEntry[]; batch: NewImport };
/** 1.2.0 体验实例里的记录，有组、有人、有任务，算出来的数不是一片 0。 */
export const d1Entries = async (): Promise<Entry[]> => structuredClone((upgraded as unknown as { common: Entry[] }).common);

export function extraEntry(seq: number, kind: EntryKind, target: Entry['target'], payload: Entry['payload'], date = today): Entry {
  return { ...actor, seq, kind, target, payload, at: `${date}T12:00:00+08:00`, baseVersion: seq - 1, importId: null };
}

/** 1.x 的 D1 库：把记录写进去，表也退回当时的样子。1.0.0 是库结构 2，1.1.0、1.2.0 是 3。建库时间 2027-03-03。more 是接在演示数据后面的几条。 */
export async function oldD1(path: string, version: 2 | 3, roleLevels: RoleLevels = defaultRoleLevels, more: NewEntry[] = []): Promise<void> {
  const clock = createClock('2027-03-03', () => new Date('2027-03-03T10:00:00Z'));
  const store = await SQLiteStore.open(path, clock);
  try {
    const levels = Object.fromEntries(Object.entries(roleLevels).flatMap(([role, level]) => {
      const was = defaultRoleLevels[role as keyof RoleLevels];
      return was === level ? [] : [[role, [was, level]]];
    }));
    if (Object.keys(levels).length) await store.commit({ entries: [{ at: clock.now(), by: '系统:建库', byName: '系统:建库', roles: [], level: null, client: 'cli',
      kind: 'rolelevel.set', target: { type: 'rolelevel', id: 'default' }, baseVersion: 0, payload: levels, reason: '新库采用配置的默认等级' }] });
    await store.commit({ entries: saved.entries, batch: saved.batch });
    await store.commit({ entries: [...saved.supplement, ...more] });
  } finally { store.close(); }
  const db = new DatabaseSync(path);
  try {
    db.exec(`ALTER TABLE notifications DROP COLUMN data; UPDATE schema_version SET version = ${version}, app_version = '${version === 2 ? '1.0.0' : '1.2.0'}'`);
  } finally { db.close(); }
}
export const schema2D1 = (path: string, roleLevels?: RoleLevels) => oldD1(path, 2, roleLevels);

export function calculate(entries: Entry[], date = today) {
  const state = replay(entries);
  const calendar = calculateCalendar(config, state.trainParams);
  return { state, calendar, capacity: [...poolCapacity(state, calendar, date).daily] };
}
