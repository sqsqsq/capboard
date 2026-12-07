import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAsset } from '../src/assets.ts';
import { calculateCalendar, departingTrains, trainWindows, type CalendarConfig, type DatedTrain } from '../src/core/calendar.ts';
import type { Sourced, TrainParam } from '../src/core/model.ts';

const config = JSON.parse(readAsset('calendar').toString('utf8')) as CalendarConfig;
const defaults = calculateCalendar(config);

function adjustments(...trains: TrainParam[]): Map<string, Sourced<TrainParam>> {
  return new Map(trains.map((train, index) => [train.train, { value: train, sourceRef: { seq: index + 1 }, fieldSources: {} }]));
}

function getTrain(id: string, calendar = defaults): DatedTrain {
  const train = calendar.trains.find((train) => train.train === id);
  assert.ok(train && !('problem' in train), `班次 ${id} 缺少日期`);
  return train;
}

test('C-01 内置日历有 271 个工作日，2027 年有 248 个', () => {
  const { workdays: wd } = defaults;
  assert.equal(wd.days.length, 271);
  assert.equal(wd.between('2027-01-01', '2027-12-31').length, 248);
  for (const date of config.workWeekends) assert.ok(wd.idx(date) >= 0, date);
  assert.deepEqual(wd.between('2027-02-05', '2027-02-13'), []);
  assert.equal(wd.idx('2027-02-05'), -1);
  assert.equal(wd.next('2027-02-04'), '2027-02-14');
  assert.equal(wd.atOrAfter('2027-01-02'), '2027-01-04');
  assert.equal(wd.nth('2027-01-04', 1), '2027-01-04');
  assert.deepEqual(wd.span('2027-01-04', 2), ['2027-01-04', '2027-01-05']);
  assert.equal(wd.next('2027-12-31'), undefined);
  assert.equal(wd.span('2027-12-31', 2), undefined);
});

test('C-02 12 班端侧和云侧日期与第四版日历一致', () => {
  const byMonth = [
    [13, 14, 18, 19, 25, 7], [15, 16, 18, 19, 25, 2], [15, 16, 18, 19, 25, 9],
    [13, 14, 16, 19, 23, 7], [13, 14, 18, 19, 25, 8], [15, 16, 18, 21, 25, 8],
    [13, 14, 16, 19, 23, 7], [13, 16, 18, 19, 25, 9], [13, 14, 17, 20, 24, 7],
    [13, 14, 18, 19, 25, 8], [15, 16, 18, 19, 25, 9], [14, 15, 17, 20, 24, 8],
  ];
  assert.equal(defaults.trains.length, 12);
  assert.deepEqual(defaults.problems, []);
  byMonth.forEach(([seal, testFirst, testLast, crowd, release, cloudSeal], index) => {
    const month = String(index + 1).padStart(2, '0');
    const date = (day: number) => `2027-${month}-${String(day).padStart(2, '0')}`;
    const train = getTrain(`27.${month}`);
    assert.equal(train.seal, date(seal));
    assert.equal(train.crowd, date(crowd));
    assert.equal(train.release, date(release));
    assert.equal(train.cloudSeal, date(cloudSeal));
    assert.equal(train.cloudCrowd, date(seal));
    assert.equal(train.cloudRelease, date(crowd));
    assert.deepEqual(train.fullTestDays, defaults.workdays.between(date(testFirst), date(testLast)));
  });
});

test('C-03 27.03 改全量测试为 4 天，封版 3 月 12 日，回归 30 人', () => {
  const calendar = calculateCalendar(config, adjustments({ train: '27.03', fullTestDays: 4 }));
  const train = getTrain('27.03', calendar);
  assert.equal(train.seal, '2027-03-12');
  assert.deepEqual(train.fullTestDays, ['2027-03-15', '2027-03-16', '2027-03-17', '2027-03-18']);
  assert.equal(train.fullTestSeats, 30);
});

test('3.4 日历告警区分缺发布日、范围不足、非工作日及交叉', () => {
  const calendar = calculateCalendar(config, adjustments(
    { train: '维护班' }, { train: '27.01', releaseDate: '2026-12-02' },
    { train: '27.02', releaseDate: '2027-04-02' }, { train: '27.04', releaseDate: '2027-04-03' },
  ));
  assert.ok(calendar.problems.some((p) => p.train === '维护班' && /请填发布日/.test(p.message)));
  assert.ok(calendar.problems.some((p) => p.train === '27.01' && /日历范围不够/.test(p.message)));
  assert.ok(calendar.problems.some((p) => p.train === '27.04' && /发布日必须是工作日/.test(p.message)));
  assert.ok(calendar.problems.some((p) => /27.02 和 27.03 的班次日期交叉/.test(p.message)));
  const custom = calculateCalendar(config, adjustments({ train: '维护班', releaseDate: '2027-04-30' }));
  assert.equal(getTrain('维护班', custom).release, '2027-04-30');
});

test('C-04 120 人天除以 3 天得到 40 人', () => {
  assert.equal(getTrain('27.03').fullTestSeats, 40);
});

test('C-05 27.03 云侧三个节点', () => {
  const train = getTrain('27.03');
  assert.deepEqual([train.cloudSeal, train.cloudCrowd, train.cloudRelease], ['2027-03-09', '2027-03-15', '2027-03-19']);
});

test('C-06 27.05 云侧封版使用调休工作日，27.09 全量测试跳过中秋节', () => {
  assert.equal(getTrain('27.05').cloudSeal, '2027-05-08');
  assert.deepEqual(getTrain('27.09').fullTestDays, ['2027-09-14', '2027-09-16', '2027-09-17']);
});

test('C-07 27.03 开发修问题的日期从全量测试第一天算到发布前', () => {
  assert.deepEqual(getTrain('27.03').devFixDays, [
    '2027-03-16', '2027-03-17', '2027-03-18', '2027-03-19', '2027-03-22', '2027-03-23', '2027-03-24',
  ]);
});

test('C-08 空着采用预置不发车，班次参数可改成发车', () => {
  const jan = getTrain('27.01');
  assert.equal(jan.seal, '2027-01-13');
  assert.equal(jan.release, '2027-01-25');
  assert.equal(jan.depart, false);
  assert.equal(departingTrains(defaults).length, 11);
  const changed = calculateCalendar(config, adjustments({ train: '27.01', depart: '是' }));
  assert.equal(getTrain('27.01', changed).depart, true);
  assert.equal(departingTrains(changed).length, 12);
});

test('C-10 窗口取今天和起排日中较晚的日期', () => {
  const [dec] = trainWindows(defaults, '2026-12-15');
  assert.equal(dec.train.train, '27.02');
  assert.equal(dec.days[0], '2027-01-04');
  assert.equal(dec.days.at(-1), '2027-02-15');
  assert.equal(dec.days.length, 27);
  const [jan] = trainWindows(defaults, '2027-01-20');
  assert.equal(jan.days[0], '2027-01-20');
  assert.equal(jan.days.length, 15);
});
