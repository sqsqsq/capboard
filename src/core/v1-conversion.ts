import { forecastsFor, maxDate } from './assignment-forecast.ts';
import { calculateCalendar, type CalendarConfig } from './calendar.ts';
import { planItem } from './occupancy.ts';
import { nextPoolId, poolCap } from './pools.ts';
import { largestRemainder, splitDays, toHundredths } from './quantities.ts';
import { toolRole } from './role-levels.ts';
import type { Assignment, FirstCommit, Item, Person, Pool, PoolCategory, WorkPool } from './model.ts';
import { changes, type Snapshot } from '../data/replay.ts';
import type { Entry } from '../data/store.ts';
import { fieldChanges, type Draft } from '../server/write.ts';

export function firstLegacyCommits(entries: readonly Entry[]) {
  const commits = new Map<string, FirstCommit>();
  for (const entry of entries) {
    if (!['item.create', 'item.update', 'item.accept'].includes(entry.kind) || commits.has(entry.target.id)) continue;
    const train = changes(entry.payload).committedTrain;
    if (typeof train === 'string' && train) commits.set(entry.target.id, { train, at: entry.at, by: entry.by, importId: entry.importId });
  }
  return commits;
}

/** 转换建池的池名（6.6 节，W-17）：组名以类别名开头的就是组名；否则“类别 + 组名”；组名空着叫类别名。 */
const poolName = (category: string, group?: string) => !group ? category : group.startsWith(category) ? group : category + group;

const draft = (kind: Draft['kind'], type: string, id: string, value: object, importRow?: string): Draft => ({
  kind, target: { type, id }, payload: Object.fromEntries(Object.entries(value)
    .filter(([field, data]) => field !== 'id' && data != null).map(([field, data]) => [field, [null, data]])), importRow,
});

export function convertV1(old: Snapshot, config: CalendarConfig, today: string, existing?: Snapshot,
  firstCommits?: ReturnType<typeof firstLegacyCommits>,
) {
  const calendar = calculateCalendar(config, old.trainParams);
  const wd = calendar.workdays;
  const pools = new Map(existing?.pools);
  const poolDrafts: Draft[] = [];
  const peopleDrafts: Draft[] = [];
  const otherDrafts: Draft[] = [];
  const items: Item[] = [];
  const issues: { item: string; message: string }[] = [];
  const unclaimed: { item: string; assignment: string; pool: string; people: number; confirmed: boolean }[] = [];
  const overdue: { item: string; name: string; assignment: string; pool?: string; people: number }[] = [];
  const people = new Map<string, Person>();
  const byName = new Map<string, Person>();
  const findPool = (name: string) => [...pools.values()].find(({ value }) => value.name === name)?.value;

  function addPool(name: string, category: PoolCategory, pending?: boolean): WorkPool {
    const known = findPool(name);
    if (known) return known;
    const id = nextPoolId(pools);
    const pool = { id, name, category, source: '按成员', side: '端侧', pending } as const;
    pools.set(id, { value: pool, sourceRef: { seq: 0 }, fieldSources: {} });
    poolDrafts.push(draft('pool.upsert', 'pool', id, pool));
    return pool;
  }
  const pendingPool = (category: Pool) => addPool(`${category}（待确认）`, category, true);

  for (const { value, sourceRef } of old.people.values()) {
    const previous = existing?.people.get(value.id)?.value;
    const pool = value.pool === '不占池' ? undefined
      : (value.group ? findPool(value.group) : undefined) ?? addPool(poolName(value.pool, value.group), value.pool);
    const person = { ...value, poolId: pool?.id, pct: previous?.pct ?? value.pct ?? 100, roles: [...new Set(value.roles.map(toolRole))] };
    people.set(value.id, person);
    byName.set(value.name, person);
    const { pool: legacyPool, group: legacyGroup, ...fields } = person;
    if (!previous) peopleDrafts.push(draft('person.upsert', 'person', value.id, fields, sourceRef.importRow));
    else {
      const payload = fieldChanges({ ...previous }, fields);
      if (Object.keys(payload).length) peopleDrafts.push({ kind: 'person.upsert', target: { type: 'person', id: value.id },
        payload, importRow: sourceRef.importRow });
    }
  }

  function splitPeople(item: Item, category: Pool, count: number, names: string[]) {
    const byPool = new Map<string, { named: string[]; people: number }>();
    const get = (pool: WorkPool) => {
      const group = byPool.get(pool.id) ?? { named: [], people: 0 };
      byPool.set(pool.id, group);
      return group;
    };
    let firstPool: WorkPool | undefined;
    for (const name of names) {
      const person = people.get(name) ?? byName.get(name);
      const found = person?.poolId ? pools.get(person.poolId)?.value : undefined;
      const pool = found?.category === category ? found : pendingPool(category);
      if (!firstPool) firstPool = pool;
      const group = get(pool);
      if (person && found === pool) group.named.push(person.id);
      group.people++;
    }
    if (count > names.length) {
      const pool = category === '开发' && item.group
        ? findPool(poolName(category, item.group)) ?? findPool(item.group) ?? pendingPool(category)
        : firstPool ?? pendingPool(category);
      get(pool).people += count - names.length;
    }
    return [...byPool].map(([poolId, group]) => ({ poolId, ...group, owner: group.named[0] }));
  }

  for (const { value: item, sourceRef } of old.items.values()) {
    if (existing?.items.has(item.id)) continue;
    const { id, status, devPeople = 0, devDaysEach = 0, devNames = [], testPeople = 0, testDaysEach = 0, testNames = [],
      remainingAsOf, plannedTestStart, startDate, group, cloud, cloudDoneDate, acceptance, todayPhase, todayPhaseDate, ...card } = item;
    const assignments: Assignment[] = [];
    const decision = status === '排队' ? '待接纳' : status === '退回' ? '退回' : status === '已取消' ? '已取消' : '已接纳';
    const confirmed = decision === '已接纳';
    const finished = status === '已完成';
    const started = status === '进行中' || confirmed && !!remainingAsOf;
    const withTrain = item.type === '需求';
    const legacyPlan = planItem(item, wd);
    const startedOn = started && startDate && startDate <= today ? startDate : undefined;
    if (started && startDate && startDate > today) issues.push({ item: id, message: `实际开始日不能晚于今天（${today}）` });
    if (acceptance?.date && acceptance.date > today) issues.push({ item: id, message: `实际完成日不能晚于今天（${today}）` });
    const finishedOn = acceptance && acceptance.date <= today ? acceptance.date : undefined;
    const development = devDaysEach > 0 || testDaysEach > 0 && testPeople > 0 ? splitPeople(item, '开发', devPeople, devNames) : [];
    const testGroups = testDaysEach > 0 && testPeople > 0 ? splitPeople(item, '测试', testPeople, testNames) : [];
    let manualStart = plannedTestStart ? wd.atOrAfter(plannedTestStart) ?? plannedTestStart : undefined;
    if (devDaysEach === 0 && remainingAsOf && testGroups.length) manualStart = maxDate([manualStart, wd.next(remainingAsOf)]);
    function add(fields: Pick<Assignment, 'phase' | 'poolId' | 'people' | 'named' | 'owner'> & Partial<Assignment>) {
      const row: Assignment = { id: `${id}-${assignments.length + 1}`, itemId: id, confirmed, pct: 100,
        side: withTrain ? '端侧' : '不限', trialStart: confirmed ? startDate ?? legacyPlan.start : undefined,
        finished: finished || undefined, ...fields };
      assignments.push(row);
      if (row.poolId && pools.get(row.poolId)?.value.pending) unclaimed.push({ item: id, assignment: row.id,
        pool: row.poolId, people: row.people ?? 0, confirmed });
    }
    if (devDaysEach > 0) for (const people of development) add({ ...people, phase: '开发', personDays: people.people * devDaysEach * 100,
      actualStart: !finished ? startedOn : undefined, remaining: remainingAsOf && !finished ? devDaysEach : undefined,
      remainingAsOf: !finished ? remainingAsOf : undefined });
    for (const people of testGroups) add({ ...people, phase: '测试', personDays: people.people * testDaysEach * 100,
      manualStart, actualFinish: finishedOn, reportNo: acceptance?.reportNo, finished: finished || !!finishedOn || undefined });
    const tests = assignments.filter(({ phase }) => phase === '测试').map(({ id }) => id);
    if (tests.length) for (const people of development) add({ ...people, phase: '配合测试', follows: tests, span: '全程', side: '不限',
      actualFinish: finishedOn, finished: finished || !!finishedOn || undefined });
    if (cloud === '是' || cloudDoneDate) issues.push({ item: id, message: '请给云侧的工作加一条云侧组的任务' });
    const result: Item = { ...card, id, status, decision, withTrain, closed: finished && !item.boardedTrain || undefined,
      totalPersonDays: (devPeople * devDaysEach + testPeople * testDaysEach) * 100, assignments };
    if (confirmed) {
      const atPlan = forecastsFor(result, calendar, wd.range.from);
      for (const row of assignments) {
        const plan = atPlan.get(row.id);
        if (plan?.from && plan.planEnd) row.planned = { from: plan.from, to: plan.planEnd };
      }
      const current = forecastsFor(result, calendar, today);
      for (const row of assignments) {
        if (current.get(row.id)?.overdue) {
          overdue.push({ item: id, name: item.name, assignment: row.id, pool: row.poolId, people: (row.people ?? 0) * row.pct / 100 });
        }
      }
    }
    items.push(result);
    const { status: legacyStatus, ...stored } = result;
    const converted = draft('item.create', 'item', id, stored, sourceRef.importRow);
    const first = firstCommits?.get(id);
    if (first) converted.payload.firstCommit = first;
    otherDrafts.push(converted);
    const boarding = old.boarding.get(id);
    if (withTrain && !item.boardedTrain && typeof boarding?.payload.train === 'string') {
      otherDrafts.push({ kind: 'train.boarding', target: { type: 'item', id }, payload: {
        train: boarding.payload.train, nextTrain: boarding.payload.nextTrain ?? null,
      } });
    }
  }

  for (const { value, sourceRef } of old.trainParams.values()) {
    if (!existing?.trainParams.has(value.train)) otherDrafts.push(draft('train.param', 'train', value.train, { ...value,
      fullTestPersonDays: value.fullTestPersonDays == null ? undefined : toHundredths(value.fullTestPersonDays),
      devFixPersonDays: value.devFixPersonDays == null ? undefined : toHundredths(value.devFixPersonDays) }, sourceRef.importRow));
  }
  const leaves = [...old.leaves.values()].map(({ value }) => value);
  for (const { value, sourceRef } of old.leaves.values()) {
    if (!existing?.leaves.has(value.id)) otherDrafts.push(draft('leave.upsert', 'leave', value.id, value, sourceRef.importRow));
  }
  const newParallelIds = new Set(existing?.parallel.keys());
  const buffers = new Map<string, { poolIds: string[]; weights: number[]; available: number }[]>();
  const bufferGross = new Map<string, Map<string, number>>();
  const bufferUsed = new Map<string, Map<string, number>>();
  for (const { value, sourceRef } of old.parallel.values()) {
    if (existing?.parallel.has(value.id)) continue;
    const dates = wd.between(value.from, value.to);
    const eligible = [...pools.values()].map(({ value: pool }) => pool).filter(({ category }) => category === value.pool);
    const weights = eligible.map((pool) => dates.reduce((sum, date) => sum + poolCap(pool, date, [...people.values()], leaves), 0));
    const hundredths = toHundredths(value.personDays);
    if (hundredths === undefined) throw new Error(`需求外的工作 ${value.id} 的人天超过两位小数`);
    const candidates = weights.some(Boolean) ? eligible : [pendingPool(value.pool)];
    const proportions = weights.some(Boolean) ? weights : [1];
    const pieces = largestRemainder(hundredths, proportions);
    if (value.type === '缓冲') {
      for (const date of dates) {
        const key = `${value.pool}:${date}`;
        const rows = buffers.get(key) ?? [];
        rows.push({ poolIds: candidates.map((pool) => pool.id), weights: proportions, available: Math.ceil(value.personDays / dates.length) * 100 });
        buffers.set(key, rows);
      }
    }
    candidates.forEach((pool, index) => {
      const amount = pieces[index];
      if (!amount) return;
      const id = newParallelIds.has(value.id) ? `${value.id}-${pool.id}` : value.id;
      newParallelIds.add(id);
      otherDrafts.push(draft('parallel.upsert', 'parallel', id, { ...value, poolId: pool.id, personDays: amount }, sourceRef.importRow));
      if (value.type === '缓冲') splitDays(amount, dates.length).forEach((gross, day) => {
        const key = `${value.pool}:${dates[day]}`;
        const daily = bufferGross.get(key) ?? new Map<string, number>();
        daily.set(pool.id, (daily.get(pool.id) ?? 0) + gross);
        bufferGross.set(key, daily);
      });
    });
  }
  for (const { value, sourceRef } of old.bufferUses) {
    const pool = value.pool ?? '开发';
    const people = toHundredths(value.people);
    if (people === undefined) throw new Error(`动用预留人手 BU-${sourceRef.seq} 的人数超过两位小数`);
    for (const date of wd.between(value.from, value.to)) {
      const key = `${pool}:${date}`;
      const matching = buffers.get(key);
      if (!matching?.length) {
        issues.push({ item: `BU-${sourceRef.seq}`, message: `${date} ${pool}没有预留人手，动用不产生扣减` });
        continue;
      }
      const portions = new Map<string, number>();
      let left = people;
      // 第一版依次抵扣当天的缓冲行。每一段动用沿用对应缓冲行的拆分权重。
      for (const [index, line] of matching.entries()) {
        if (!left) break;
        const debit = index === matching.length - 1 ? left : Math.min(left, line.available);
        line.available = Math.max(0, line.available - debit);
        left -= debit;
        largestRemainder(debit, line.weights).forEach((part, i) => {
          const id = line.poolIds[i];
          portions.set(id, (portions.get(id) ?? 0) + part);
        });
      }
      const used = bufferUsed.get(key) ?? new Map<string, number>();
      for (const [poolId, part] of portions) {
        if (!part) continue;
        otherDrafts.push({ kind: 'buffer.use', target: { type: 'buffer', id: `BU-${sourceRef.seq}-${date}-${poolId}` },
          payload: { from: date, to: date, pool, poolId, people: part / 100 } });
        used.set(poolId, (used.get(poolId) ?? 0) + part);
      }
      bufferUsed.set(key, used);
    }
  }
  const bufferDifferences = [...bufferUsed].flatMap(([key, used]) => {
    const [category, date] = key.split(':');
    const before = buffers.get(key)!.reduce((sum, line) => sum + line.available, 0);
    const after = [...bufferGross.get(key) ?? []].reduce((sum, [id, amount]) => sum + Math.max(0, amount - (used.get(id) ?? 0)), 0);
    return before === after ? [] : [{ category, date, before: before / 100, after: after / 100, difference: (after - before) / 100 }];
  });

  const order = ['train', 'leave', 'parallel', 'item', 'buffer'];
  otherDrafts.sort((a, b) => order.indexOf(a.target.type) - order.indexOf(b.target.type));
  return { drafts: [...poolDrafts, ...peopleDrafts, ...otherDrafts], pools, people, items, unclaimed, overdue, issues, bufferDifferences };
}
