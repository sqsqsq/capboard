import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateCalendar } from '../src/core/calendar.ts';
import { freeSoon, usedSources } from '../src/core/capacity.ts';
import type { Item } from '../src/core/model.ts';
import { forecast, phaseForRemaining } from '../src/core/occupancy.ts';
import { createTrialEngine, trialReply, trialVariants, type TrialInput } from '../src/core/trial.ts';
import { accepted, calculate, config, d1Entries, extraEntry, today } from './support/d1.ts';

const routeCase: TrialInput = {
  name: '15 人天的新事务', dev: { people: 3, daysEach: 5 }, test: { people: 1, daysEach: 3 },
  earliestStart: today,
};

const item: Item = {
  id: 'SW-0001', name: '需求', proposer: '产品甲', status: '进行中', type: '需求',
  startDate: '2027-01-04', devPeople: 1, devDaysEach: 8, testPeople: 1, testDaysEach: 3,
};

const calendar = calculateCalendar(config);
const expected = [
  ['S-01', {}, '2027-01-04', '2027-01-13', '2027-01-18', '27.02'],
  ['S-02', { startDate: '2027-03-04', devPeople: 3, devDaysEach: 5 }, '2027-03-04', '2027-03-10', '2027-03-15', '27.03'],
  ['S-03', { devDaysEach: 50, testDaysEach: 17 }, '2027-01-04', '2027-03-18', '2027-04-13', '27.04'],
  ['S-04', { devDaysEach: 50, testDaysEach: 18 }, '2027-01-04', '2027-03-18', '2027-04-14', '27.05'],
  ['S-04', { devDaysEach: 50, testDaysEach: 37 }, '2027-01-04', '2027-03-18', '2027-05-13', '27.05'],
  ['S-05', { remainingAsOf: '2027-02-26', devDaysEach: 14, testDaysEach: 17 }, '2027-03-01', '2027-03-18', '2027-04-13', '27.04'],
  ['S-06', { startDate: '2027-01-19', devDaysEach: 10 }, '2027-01-19', '2027-01-31', '2027-02-03', '27.02'],
  ['S-07', { startDate: '2027-01-02' }, '2027-01-04', '2027-01-13', '2027-01-18', '27.02'],
  ['S-08', { remainingAsOf: '2026-12-10' }, '2027-01-04', '2027-01-13', '2027-01-18', '27.02'],
  ['S-09', { devDaysEach: 248, testDaysEach: 0 }, '2027-01-04', '2027-12-31', '2027-12-31', '超出日历范围'],
  ['S-10', { status: '进行中' as const, startDate: '2027-03-04', devPeople: 3, devDaysEach: 5 }, '2027-03-04', '2027-03-10', '2027-03-15', '27.03'],
] as const;
for (const [id, overrides, start, devEnd, finish, train] of expected) {
  test(`${id} ${start} 起算，${finish} 完成，预计 ${train}`, () => {
    const result = forecast({ ...item, ...overrides }, calendar, '2026-12-15');
    assert.deepEqual([result.start, result.dev.at(-1), result.finish, result.train], [start, devEnd, finish, train]);
  });
}

test('C-09 预计班次跳过不发车的 27.01', () => {
  const demand = { ...item, devDaysEach: 5, testDaysEach: 1 };
  const enabled = calculateCalendar({ ...config, noDepartTrains: [] });
  assert.equal(forecast(demand, calendar, '2026-12-15').train, '27.02');
  assert.equal(forecast(demand, enabled, '2026-12-15').train, '27.01');
});

test('4.2 云侧完成日单独核算，双月版本正常占用', () => {
  const demand = { ...item, startDate: today, devDaysEach: 5, cloud: '是' as const };
  assert.equal(forecast(demand, calendar, today).cloudToCheck, true);
  const later = forecast({ ...demand, cloudDoneDate: '2027-03-10' }, calendar, today);
  assert.equal(later.cloudTrain, '27.04');
  assert.equal(later.train, '27.04');
  const former = forecast({ ...demand, committedTrain: '双月版本' }, calendar, today);
  assert.equal(former.train, '双月版本');
  assert.equal(former.risk, false);
  assert.equal(former.occupiedDev.length + former.occupiedTest.length, 8);
});

test('K-01 / F-08 27.03 的总量、已占和空余及来源', async () => {
  const { capacity } = calculate(await d1Entries());
  const [{ 开发: development }] = capacity.windows;
  assert.deepEqual([development.days.length, development.total, development.used, development.free], [8, 64, 37, 27]);
  assert.equal(development.minimum, 3);
  assert.deepEqual(development.alwaysFree, ['开发 6', '开发 7', '开发 8']);
  const sums = new Map<string, number>();
  for (const { occupation, personDays } of usedSources(development.days)) {
    assert.ok('importRow' in occupation.sourceRef);
    sums.set(occupation.name, (sums.get(occupation.name) ?? 0) + personDays);
  }
  assert.deepEqual(Object.fromEntries(sums), { '大需求 A': 24, 年度专项: 8, '需求 B': 5 });
});

test('K-07 / K-08 接纳待定席位，空余变化且具名全程空闲名单不变', async () => {
  const { capacity } = calculate([...(await d1Entries()), accepted]);
  assert.deepEqual(capacity.windows.slice(0, 3).map((line) => [line.开发.free, line.测试.free]), [[3, 18], [86, 36], [140, 51]]);
  const [{ 开发: development }] = capacity.windows;
  assert.equal(development.minimum, 0);
  assert.deepEqual(development.alwaysFree, ['开发 6', '开发 7', '开发 8']);
  assert.deepEqual(development.segments.map((s) => [s.from, s.free]), [['2027-03-04', 0], ['2027-03-11', 1]]);
});

test('K-09 / U-06 每天空闲人数和全量测试待定席位', async () => {
  const { capacity } = calculate(await d1Entries());
  const samples = [
    ['2027-03-04', 3, 3], ['2027-03-08', 3, 2], ['2027-03-11', 4, 3],
    ['2027-03-16', 4, 0], ['2027-03-19', 4, 2], ['2027-04-09', 4, 2], ['2027-04-12', 7, 3],
  ] as const;
  for (const [date, dev, qa] of samples) {
    assert.equal(capacity.daily.get(date)?.开发.free, dev);
    assert.equal(capacity.daily.get(date)?.测试.free, qa);
  }
  for (const day of ['2027-03-16', '2027-03-17', '2027-03-18']) assert.equal(capacity.daily.get(day)?.测试.seats, 3);
});

test('K-13 月度总量与空余取自然月切片', async () => {
  const { capacity } = calculate(await d1Entries());
  assert.deepEqual(capacity.months.get('2027-03'), {
    开发: { total: 160, free: 75, used: 85 }, 测试: { total: 60, free: 39, used: 21 },
  });
  assert.deepEqual(capacity.months.get('2027-04'), {
    开发: { total: 168, free: 129, used: 39 }, 测试: { total: 63, free: 48, used: 15 },
  });
});

test('4.8 D1 即将空出的开发 5、测试 2 在 3 月 11 日起空闲', async () => {
  const { capacity, calendar: localCalendar } = calculate(await d1Entries());
  const result = freeSoon(capacity.occupations, localCalendar.workdays, today);
  assert.deepEqual(result.map((e) => [e.person, e.freeFrom, e.name]).sort(), [
    ['开发 5', '2027-03-11', '需求 B'], ['测试 2', '2027-03-11', '需求 B'],
  ]);
});

test('U-01 / U-02 开发占用含全职测试配合', () => {
  const small = forecast({ ...item, devPeople: 3, devDaysEach: 5 }, calendar, '2027-01-04');
  assert.deepEqual([3 * small.dev.length, 3 * (small.occupiedDev.length + small.occupiedTest.length), small.occupiedTest.length], [15, 24, 3]);
  const large = forecast({ ...item, devPeople: 3, devDaysEach: 50, testDaysEach: 17 }, calendar, '2027-01-04');
  assert.deepEqual([3 * large.dev.length, 3 * (large.occupiedDev.length + large.occupiedTest.length), large.occupiedTest.length], [150, 201, 17]);
});

test('U-03 / U-04 / P-05 并行占用各行分别向上取整', async () => {
  const data = await d1Entries();
  const parallel = (seq: number, id: string, type: string, from: string, to: string, pd: number) =>
    extraEntry(seq, 'parallel.upsert', { type: 'parallel', id }, { type, from, to, pool: '开发', personDays: pd });
  const { capacity } = calculate([
    ...data,
    parallel(35, 'jan', '问题处理', '2027-01-01', '2027-01-31', 50),
    parallel(36, 'feb', '问题处理', '2027-02-01', '2027-02-28', 50),
    parallel(37, 'buffer', '缓冲', '2027-01-04', '2027-02-15', 135),
    parallel(38, 'mar', '问题处理', '2027-03-01', '2027-03-31', 46),
  ], '2027-01-01');
  assert.deepEqual(['jan', 'feb', 'buffer', 'mar'].map((id) => {
    const row = capacity.occupations.find((source) => source.sourceId === id);
    return [row?.perDay, row?.days.length];
  }), [[3, 21], [4, 15], [5, 27], [2, 23]]);
  const withMarch = calculate([...data, parallel(35, 'mar', '问题处理', '2027-03-01', '2027-03-31', 46)]);
  assert.equal(withMarch.capacity.windows[0].开发.free, 11);
});

test('U-05 年度专项在 27.03、27.04 各扣 20 人天', async () => {
  const data = await d1Entries();
  const today = '2027-02-16';
  const withAnnual = calculate(data, today).capacity.windows;
  const withoutAnnual = calculate(data.filter((entry) => entry.target.id !== 'SW-0002'), today).capacity.windows;
  assert.deepEqual(withAnnual.slice(0, 2).map((line, i) => [
    line.train.train, line.开发.days.length, withoutAnnual[i].开发.free - line.开发.free,
  ]), [['27.03', 20, 20], ['27.04', 20, 20]]);
});

test('C-10 / 5.2 试算起点、纯开发或测试、依赖就绪、日历末尾', async () => {
  const { capacity, calendar: cd } = calculate((await d1Entries()).filter((entry) =>
    entry.target.type !== 'item' && (entry.target.type !== 'train' || entry.target.id === '27.01')), '2026-12-15');
  const trial = (extra: Partial<TrialInput>) => createTrialEngine(capacity, cd, {
    dev: { people: 1, daysEach: 5 }, test: { people: 1, daysEach: 1 }, earliestStart: '2026-12-16', ...extra,
  }).run();
  const initial = trial({});
  assert.ok(initial.feasible);
  assert.deepEqual([initial.start, initial.finish, initial.train], ['2027-01-04', '2027-01-11', '27.02']);
  const development = trial({ test: { people: 0, daysEach: 0 }, dependencyReady: '2027-01-05' });
  assert.ok(development.feasible);
  assert.deepEqual([development.start, development.finish, development.test.from], ['2027-01-05', '2027-01-11', null]);
  const testing = trial({ dev: { people: 1, daysEach: 0 } });
  assert.ok(testing.feasible);
  assert.deepEqual([testing.start, testing.finish, testing.dev.from, testing.test.from], ['2027-01-04', '2027-01-04', null, '2027-01-04']);
  assert.equal(trial({ earliestStart: '2027-12-31' }).feasible, false);
  assert.equal(trial({ dev: { people: 100, daysEach: 1 } }).feasible, false);
});

test('P-01 / P-04 入池和离池日期对窗口生效', async () => {
  const data = await d1Entries();
  const join = extraEntry(35, 'person.upsert', { type: 'person', id: '姓名:开发 9' }, {
    name: '开发 9', pool: '开发', roles: ['开发'], joinDate: '2027-04-01',
  });
  const leave = extraEntry(35, 'person.upsert', { type: 'person', id: '姓名:开发 8' }, { leaveDate: '2027-03-31' });
  assert.equal(calculate([...data, join]).capacity.windows[1].开发.free, 94);
  assert.equal(calculate([...data, leave]).capacity.windows[1].开发.free, 78);
});

test('P-03 两天独占重叠合为一段人超载', async () => {
  const data = await d1Entries();
  const leave = extraEntry(35, 'leave.upsert', { type: 'leave', id: 'LE-1' }, { person: '开发 5', from: '2027-03-08', to: '2027-03-09' });
  const { capacity } = calculate([...data, leave]);
  assert.deepEqual(capacity.conflicts.filter((e) => e.type === '人超载').map((e) => [e.person, e.from, e.to]), [['开发 5', '2027-03-08', '2027-03-09']]);
});

test('X-01 / X-05 / X-10 已有事务保留写入前的当天阶段', async () => {
  const data = await d1Entries();
  const old = calculate([...data, accepted], '2027-03-05').state.items.get('SW-0003')!.value;
  const next = { ...old, devDaysEach: 0, remainingAsOf: '2027-03-05' };
  assert.equal(phaseForRemaining(old, next, calendar.workdays, '2027-03-05'), '开发');
  const refresh = (dev: number) => extraEntry(36, 'remaining.update', { type: 'item', id: 'SW-0003' }, {
    devDaysEach: [2, dev], remainingAsOf: ['2027-03-03', '2027-03-05'], todayPhase: [null, '开发'],
  }, '2027-03-05');
  const changed = calculate([...data, accepted, refresh(4)], '2027-03-05').capacity;
  assert.equal(changed.windows[0].开发.free, 0);
  assert.equal(changed.forecasts.get('SW-0003')?.train, '27.04');
  assert.ok(changed.conflicts.some((entry) => entry.pool === '测试' && entry.from === '2027-03-16' && entry.shortage === 1));
  const zero = calculate([...data, accepted, refresh(0)], '2027-03-05').capacity;
  assert.equal(zero.windows[0].测试.free, 15);
  assert.equal(zero.forecasts.get('SW-0003')?.phaseToday, '开发');
});

test('X-06 同一天登记验收按验收日期决定当天占用', async () => {
  const data = [...(await d1Entries()), accepted];
  const date = '2027-03-11';
  const never = calculate(data, date).capacity;
  const pass = (reported: string) => extraEntry(36, 'acceptance.pass', { type: 'item', id: 'SW-0003' }, { date: reported }, date);
  const same = calculate([...data, pass(date)], date).capacity;
  const prior = calculate([...data, pass('2027-03-10')], date).capacity;
  assert.equal(never.forecasts.get('SW-0003')?.overdue, true);
  assert.equal(same.forecasts.get('SW-0003')?.overdue, false);
  assert.deepEqual([never.windows[0].开发.free, same.windows[0].开发.free, prior.windows[0].开发.free], [2, 2, 3]);
  assert.deepEqual([never.windows[0].测试.free, same.windows[0].测试.free, prior.windows[0].测试.free], [5, 5, 6]);
});

test('X-07 / X-08 到期未验收只占今天，即使状态还是已接纳', async () => {
  const data = [...(await d1Entries()), accepted];
  const date = '2027-03-16';
  const two = calculate(data, date).capacity;
  const pass = extraEntry(36, 'acceptance.pass', { type: 'item', id: 'SW-0003' }, { date: '2027-03-10' }, '2027-03-10');
  const one = calculate([...data, pass], date).capacity;
  assert.deepEqual([two.windows[0].开发.free, two.windows[0].测试.free], [82, 34]);
  assert.deepEqual([one.windows[0].开发.free, one.windows[0].测试.free], [83, 35]);
  assert.equal(two.daily.get(date)?.测试.free, -2);
  assert.equal(one.daily.get(date)?.测试.free, -1);
  assert.deepEqual(one.forecasts.get('SW-0006')?.occupiedTest, [date]);
});

const trialCases = [
  ['K-02', 3, 5, '2027-03-04', '2027-03-04', '2027-03-10', 0, '2027-03-11', '2027-03-15', '27.03'],
  ['K-03', 3, 5, '2027-03-05', '2027-03-05', '2027-03-11', 5, '2027-03-19', '2027-03-23', '27.04'],
  ['K-04', 2, 8, '2027-03-04', '2027-03-04', '2027-03-15', 3, '2027-03-19', '2027-03-23', '27.04'],
  ['K-05', 1, 15, '2027-03-04', '2027-03-04', '2027-03-24', 0, '2027-03-25', '2027-03-29', '27.04'],
  ['K-06', 4, 4, '2027-03-04', '2027-03-11', '2027-03-16', 2, '2027-03-19', '2027-03-23', '27.04'],
] as const;
for (const [id, people, daysEach, earliestStart, start, devEnd, wait, testStart, finish, train] of trialCases) {
  test(`${id} 试算开发、等测试、测试和预计班次`, async () => {
    const { capacity, calendar: localCalendar } = calculate(await d1Entries());
    const result = createTrialEngine(capacity, localCalendar, { ...routeCase, dev: { people, daysEach }, earliestStart }).run();
    assert.ok(result.feasible);
    assert.deepEqual([result.start, result.dev.to, result.testWait, result.test.from, result.finish, result.train],
      [start, devEnd, wait, testStart, finish, train]);
    if (id === 'K-03') assert.ok(result.reasons.some((reason) => reason.includes('3 月 16～18 日测试还可安排 0 人（27.03 全量测试占 3 人）')));
  });
}

test('K-10 余量、最晚开工、“如果”四行和生成答复', async () => {
  const { capacity, calendar: localCalendar } = calculate(await d1Entries());
  const result = createTrialEngine(capacity, localCalendar, routeCase).run();
  assert.ok(result.feasible);
  assert.equal(result.margin, 0);
  assert.equal(result.latestStart, today);
  const variants = trialVariants(routeCase, result, capacity, localCalendar);
  assert.deepEqual(variants.map((item) => 'finish' in item ? item.finish : null), [
    '2027-03-23', '2027-03-23', '2027-03-23', '2027-03-29',
  ]);
  assert.equal(trialReply(routeCase, result, variants), '15 人天的新事务：预计赶上 27.03，3 月 25 日上线。前提：3 月 4 日开工，开发 3 人、测试 1 人按时到位，估算不变。这一班没有余量，晚一天开工或只抽得出 2 人，就改上 27.04，4 月 23 日上线。这是按现有安排算出的结果，确认排期后才算承诺。');
});

test('K-11 / K-12 前一项已接纳的待定席位参与后续试算', async () => {
  const { capacity, calendar: cd } = calculate([...(await d1Entries()), accepted]);
  const same = createTrialEngine(capacity, cd, routeCase).run();
  const next = createTrialEngine(capacity, cd, { ...routeCase, dev: { people: 2, daysEach: 4 }, test: { people: 1, daysEach: 2 } }).run();
  assert.ok(same.feasible && next.feasible);
  assert.deepEqual([same.start, same.finish, same.train], ['2027-03-16', '2027-03-25', '27.04']);
  assert.deepEqual([next.start, next.dev.to, next.test.from, next.finish, next.train], [
    '2027-03-16', '2027-03-19', '2027-03-22', '2027-03-23', '27.04',
  ]);
});

test('16.7 十倍 D1 的重算和试算各低于一秒', async () => {
  const base = await d1Entries();
  const large = [...base];
  for (let i = 1; i < 10; i++) {
    for (const source of base.filter((entry) => entry.target.type !== 'train')) {
      const payload = { ...source.payload };
      for (const field of ['name', 'proposer', 'devNames', 'testNames']) {
        if (!Array.isArray(payload[field])) continue;
        const value = (payload[field] as unknown[])[1];
        if (typeof value === 'string') payload[field] = [null, `${value}（${i + 1}）`];
        if (Array.isArray(value)) payload[field] = [null, value.map((name) => `${name}（${i + 1}）`)];
      }
      large.push({ ...source, seq: large.length + 1, payload, target: { ...source.target, id: `${source.target.id}-${i + 1}` } });
    }
  }
  const start = performance.now();
  const { capacity, calendar: cd } = calculate(large);
  const calcMs = performance.now() - start;
  const trialStarted = performance.now();
  const result = createTrialEngine(capacity, cd, routeCase).run();
  const trialMs = performance.now() - trialStarted;
  assert.ok(result.feasible);
  assert.equal(capacity.people.length, 160);
  assert.ok(calcMs < 1000 && trialMs < 1000, `重算 ${calcMs.toFixed(1)}ms，试算 ${trialMs.toFixed(1)}ms`);
});
