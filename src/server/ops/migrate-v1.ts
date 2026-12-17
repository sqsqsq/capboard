import { existsSync, mkdtempSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { forecastsFor } from '../../core/assignment-forecast.ts';
import { calculateCalendar } from '../../core/calendar.ts';
import { itemTiming } from '../../core/occupancy.ts';
import { poolCapacity } from '../../core/pool-capacity.ts';
import { toHundredths } from '../../core/quantities.ts';
import { missingRequiredLevels } from '../../core/role-levels.ts';
import { convertV1, firstLegacyCommits } from '../../core/v1-conversion.ts';
import { replay, type Snapshot } from '../../data/replay.ts';
import { SQLiteStore } from '../../data/sqlite-store.ts';
import type { NewEntry } from '../../data/store.ts';
import { SCHEMA_VERSION } from '../../version.ts';
import { createClock } from '../clock.ts';
import type { Config } from '../config.ts';

function reconcile(old: Snapshot, converted: ReturnType<typeof convertV1>, config: Config, today: string) {
  const calendar = calculateCalendar(config.calendar, old.trainParams);
  const exceptions: string[] = [];
  const differences: { item: string; category: string; date: string; before: number; after: number }[] = [];
  let checks = 0;
  let queueChecks = 0;
  for (const item of converted.items) {
    const prior = old.items.get(item.id)!.value;
    const legacy = itemTiming(prior, calendar.workdays, today);
    const forecast = forecastsFor(item, calendar, today);
    const totals = { 开发: new Map<string, number>(), 测试: new Map<string, number>() };
    for (const row of item.assignments ?? []) {
      const entry = forecast.get(row.id);
      const group = row.phase === '测试' ? totals.测试 : totals.开发;
      for (const date of entry?.days ?? []) group.set(date, (group.get(date) ?? 0) + (row.people ?? 0) * row.pct);
    }
    if (prior.status === '排队' && !totals.开发.size && !totals.测试.size) queueChecks++;
    if ([...forecast.values()].some((row) => row.overdue)) {
      exceptions.push(item.id);
      continue;
    }
    for (const [category, expected, count] of [
      ['开发', new Set([...legacy.occupiedDev, ...legacy.occupiedTest]), prior.devPeople ?? 0],
      ['测试', new Set(legacy.occupiedTest), prior.testPeople ?? 0],
    ] as const) {
      const actual = totals[category];
      for (const date of new Set([...expected, ...actual.keys()])) {
        const before = expected.has(date) ? count * 100 : 0;
        const after = actual.get(date) ?? 0;
        checks++;
        if (before !== after) differences.push({ item: item.id, category, date, before, after });
      }
    }
  }
  const parallel = [...old.parallel.values()].map(({ value }) => {
    const after = converted.drafts.filter(({ kind, target }) => kind === 'parallel.upsert'
      && (target.id === value.id || target.id.startsWith(`${value.id}-P-`)))
      .reduce((sum, { payload }) => sum + Number((payload.personDays as [null, number])[1]), 0);
    return { id: value.id, before: toHundredths(value.personDays), after };
  });
  return { queueChecks, checks, exceptions, differences, parallel };
}

export async function migrateV1(config: Config) {
  const clock = createClock(config.fixedToday);
  const at = clock.now();
  const stamp = at.slice(0, 19).replaceAll(':', '').replaceAll('-', '').replace('T', '-');
  const archived = join(config.dataDir, `capboard-v1-${stamp}.db`);
  if (existsSync(archived)) throw new Error('留档文件同名，请核对后重新运行');
  const entries = SQLiteStore.readLegacyEntries(config.db, clock);
  const old = replay(entries);
  const converted = convertV1(old, config.calendar, clock.today(), undefined, firstLegacyCommits(entries));
  const missing = missingRequiredLevels(converted.people.values(), config.roleLevels);
  if (converted.people.size && missing.length) throw new Error(`迁移后库里没有 ${missing[0]} 级的人，请核对第一版人员和角色等级`);
  const checks = reconcile(old, converted, config, clock.today());
  const temporary = mkdtempSync(join(config.dataDir, '.migrate-v1-'));
  const staged = join(temporary, 'capboard.db');
  let publicWork: { train: string; category: string; budget: number; charged: number; unallocated: number }[] = [];
  try {
    const next = await SQLiteStore.open(staged, clock, config.roleLevels);
    try {
      const base = await next.currentVersion();
      const records = converted.drafts.map(({ importRow, ...entry }, i): NewEntry => ({ ...entry, at, by: '系统:迁移',
        byName: '系统:迁移', roles: [], level: null, client: 'cli', baseVersion: base + i, reason: '从第一版迁移' }));
      await next.appendEntries(records);
      const state = replay(await next.listEntries());
      publicWork = poolCapacity(state, calculateCalendar(config.calendar, state.trainParams, 100), clock.today()).shared
        .filter(({ budget, charged }) => budget !== 0 || charged !== 0).map(({ totals, ...row }) => row);
      const health = await next.health();
      if (!health.readable || !health.writable || health.schemaVersion !== SCHEMA_VERSION) throw new Error('新库自检失败');
    } finally { next.close(); }
    if (existsSync(archived) || existsSync(`${config.db}-wal`) || existsSync(`${config.db}-shm`)) {
      throw new Error('留档文件同名或第一版的库仍在使用，请检查数据目录和实例状态');
    }
    renameSync(config.db, archived);
    try { renameSync(staged, config.db); }
    catch (error) {
      renameSync(archived, config.db);
      throw error;
    }
  } finally {
    for (const path of [staged, `${staged}-wal`, `${staged}-shm`]) if (existsSync(path)) unlinkSync(path);
    rmdirSync(temporary);
  }
  console.log(`已迁移到库结构版本 ${SCHEMA_VERSION}。第一版留档：${archived}`);
  console.log(`核对 1：${checks.queueChecks} 条排队需求的意向不占；已接纳按确认的承接扣减`);
  console.log(`核对 2：${checks.checks} 个需求×类别×工作日，差异 ${checks.differences.length} 个；公共工作按原预算人天核对`);
  console.log(JSON.stringify({ ...checks, publicWork, bufferDifferences: converted.bufferDifferences, unclaimed: converted.unclaimed, issues: converted.issues }, null, 2));
}
