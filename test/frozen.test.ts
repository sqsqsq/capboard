import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { PoolDay } from '../src/core/capacity.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createViewReader } from '../src/server/views.ts';
import { accepted, config, d1Entries, extraEntry } from './support/d1.ts';

test('2.4 / K-01 持久库重启，重放后 27.03 开发空余还是 27', async (t) => {
  const location = await mkdtemp(join(tmpdir(), 'capboard-replay-'));
  t.after(() => rm(location, { recursive: true, force: true }));
  const path = join(location, 'capboard.db');
  const clock = createClock('2027-03-04');
  const first = await SQLiteStore.open(path, clock);
  await first.appendEntries(await d1Entries());
  const before = await createViewReader(first, config, clock).read();
  first.close();
  const second = await SQLiteStore.open(path, clock);
  try {
    const after = await createViewReader(second, config, clock).read();
    assert.equal(before.capacity.windows[0].开发.free, 27);
    assert.equal(after.capacity.windows[0].开发.free, 27);
    assert.equal(after.state.version, 34);
  } finally { second.close(); }
});

test('12.1 / A-04 / X-01 / T-03 漏掉的日期补冻，完结当天占用进入冻结记录', async (t) => {
  let day = '2027-03-16';
  const clock = createClock(undefined, () => new Date(`${day}T10:00:00Z`));
  const store = await SQLiteStore.open(':memory:', clock);
  t.after(() => store.close());
  const updated = extraEntry(36, 'remaining.update', { type: 'item', id: 'SW-0003' },
    { devDaysEach: [2, 4], remainingAsOf: ['2027-03-03', '2027-03-05'], todayPhase: ['开发', '开发'] }, '2027-03-05');
  const finished = extraEntry(37, 'item.status', { type: 'item', id: 'SW-0006' },
    { status: ['已接纳', '已完成'], todayPhase: [null, '测试'] }, '2027-03-15');
  await store.appendEntries([...(await d1Entries()), accepted, updated, finished]);
  const reader = createViewReader(store, config, clock);
  await reader.read();
  const march5 = (await store.readFrozen('2027-03-05'))?.data as Record<'开发' | '测试', PoolDay>;
  assert.ok(march5.开发.occupations.some((row) => row.sourceId === 'SW-0003' && row.person === '开发 5'));
  const march15 = (await store.readFrozen('2027-03-15'))?.data as Record<'开发' | '测试', PoolDay>;
  assert.ok(march15.开发.occupations.some((row) => row.sourceId === 'SW-0006' && row.seats === 3));
  assert.ok(march15.测试.occupations.some((row) => row.sourceId === 'SW-0006' && row.seats === 1));
  const history = await reader.read('2027-03-04');
  assert.deepEqual([history.capacity.windows[0].开发.free, history.capacity.windows[0].测试.free], [3, 18]);
  day = '2027-03-17';
  await store.appendEntries([extraEntry(38, 'item.update', { type: 'item', id: 'SW-0003' }, { devDaysEach: [4, 8] }, day)]);
  await reader.read();
  assert.deepEqual((await store.readFrozen('2027-03-05'))?.data, march5);
});
