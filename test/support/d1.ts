import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readAsset } from '../../src/assets.ts';
import { calculateCalendar, type CalendarConfig } from '../../src/core/calendar.ts';
import { calculateCapacity } from '../../src/core/capacity.ts';
import type { RoleLevels } from '../../src/core/model.ts';
import { defaultRoleLevels } from '../../src/core/role-levels.ts';
import { replay } from '../../src/data/replay.ts';
import { SQLiteStore } from '../../src/data/sqlite-store.ts';
import type { Entry, EntryKind } from '../../src/data/store.ts';
import { readXlsx, type ExcelRow } from '../../src/io/read-xlsx.ts';
import { createClock } from '../../src/server/clock.ts';
import { demoData } from '../../src/server/ops/demo.ts';

export const config = JSON.parse(readAsset('calendar').toString('utf8')) as CalendarConfig;
export const today = '2027-03-04';
const actor = { by: '系统:初始导入', byName: '初始导入', roles: [], client: 'web' as const };

const d1 = readXlsx(readAsset('demo'));

function clean(row: ExcelRow): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row.values).flatMap<[string, unknown]>(([key, value]) => {
    if (value === null) return [];
    if (value instanceof Date) return [[key, value.toISOString().slice(0, 10)]];
    if (typeof value === 'string' && ['roles', 'devNames', 'testNames'].includes(key)) return [[key, value.split('、')]];
    return [[key, value]];
  }));
}

export async function d1Entries(): Promise<Entry[]> {
  const sheets = await d1;
  const entries: Entry[] = [];
  function append(sheet: '人员' | '班次参数' | '事务', row: ExcelRow, kind: EntryKind, type: string, id: string, data: Record<string, unknown>) {
    entries.push({
      ...actor, seq: entries.length + 1, at: '2027-03-03T18:30:00+08:00', kind, target: { type, id },
      baseVersion: 0, payload: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, [null, value]])),
      reason: '导入演示数据 D1', effect: null, importId: 1, importRow: `${sheet}!${row.line}`,
    });
  }
  assert.ok(sheets.人员 && sheets.班次参数 && sheets.事务);
  assert.equal(sheets.人员.rows.length, 16);
  assert.equal(sheets.班次参数.rows.length, 12);
  assert.equal(sheets.事务.rows.length, 6);
  for (const row of sheets.人员.rows) {
    const data = clean(row);
    data.roles ??= [data.pool];
    append('人员', row, 'person.upsert', 'person', `姓名:${data.name}`, data);
  }
  for (const row of sheets.班次参数.rows) {
    const data = clean(row);
    append('班次参数', row, 'train.param', 'train', String(data.train), data);
  }
  for (const [index, row] of sheets.事务.rows.entries()) {
    const data = clean(row);
    if (data.remainingAsOf === '2027-03-03') data.todayPhase = '开发';
    append('事务', row, 'item.create', 'item', `SW-${String(index + 1).padStart(4, '0')}`, data);
  }
  return entries;
}

export function extraEntry(seq: number, kind: EntryKind, target: Entry['target'], payload: Entry['payload'], date = today): Entry {
  return { ...actor, seq, kind, target, payload, at: `${date}T12:00:00+08:00`, baseVersion: seq - 1, importId: null };
}

export const accepted = extraEntry(35, 'item.accept', { type: 'item', id: 'SW-0006' }, {
  startDate: '2027-03-04', committedTrain: '27.03', dev: { people: 3, names: [] }, test: { people: 1, names: [] },
});

/** 1.0.0 的 D1 库（库结构 2）：建库、灌 D1，再把 schema_version 改回只有 2 那一行（tasks 1.2）。建库时间 2027-03-03。 */
export async function schema2D1(path: string, roleLevels: RoleLevels = defaultRoleLevels): Promise<void> {
  const store = await SQLiteStore.open(path, createClock('2027-03-03', () => new Date('2027-03-03T10:00:00Z')), roleLevels);
  try {
    const { entries, batch, supplement } = await demoData(config, roleLevels);
    await store.resetDemo(entries, batch, supplement);
  } finally { store.close(); }
  const db = new DatabaseSync(path);
  try { db.exec("UPDATE schema_version SET version = 2, app_version = '1.0.0'"); } finally { db.close(); }
}

export function calculate(entries: Entry[], date = today) {
  const state = replay(entries);
  const calendar = calculateCalendar(config, state.trainParams);
  return { state, calendar, capacity: calculateCapacity(state, calendar, date) };
}
