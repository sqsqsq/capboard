import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Impact } from '../src/core/impact.ts';
import { poolReceiptMetric, receiptMetric } from '../src/web/receipt-metric.ts';

const empty: Impact = { trains: [], itemTrains: [], newRisks: [], newOverloads: [] };
const line = (train: string, devPeople: [number, number], testPeople: [number, number] = [2, 2]): Impact['trains'][number] =>
  ({ train, devPeople, testPeople, devFree: [86, 80], testFree: [36, 31] });

test('K-07 D-99 接纳略过首次预计班次，只写已提到这一班的还空人数', () => {
  assert.equal(receiptMetric({ ...empty, itemTrains: [{ item: 'new', from: null, to: '27.03' }],
    trains: [line('27.03', [3, 0])] }, { item: 'new', train: '27.03' }), '开发还可安排 3 → 0 人');
});

test('X-01 D-99 改剩余天数优先写预计变化', () => {
  assert.equal(receiptMetric({ ...empty, itemTrains: [{ item: 'B', from: '27.03', to: '27.04' }],
    trains: [line('27.03', [3, 0])] }, { item: 'B' }), '预计 27.03 → 27.04');
});

test('P-02 D-99 请假回执写后续班次开发还空人数', () => {
  assert.equal(receiptMetric({ ...empty, trains: [line('27.04', [4, 3])] }), '27.04 开发还可安排 4 → 3 人');
});

test('P-03 D-99 人身上的超载合计工作日', () => {
  const occupation = (sourceId: string) => ({ sourceId, name: sourceId, person: '开发 5', pool: '开发' as const,
    mode: '独占' as const, phase: '开发' as const, days: ['2027-03-08', '2027-03-09'], sourceRef: {seq: 1} });
  assert.equal(receiptMetric({ ...empty, newOverloads: [{
    type: '人超载', pool: '开发', person: '开发 5', from: '2027-03-08', to: '2027-03-09',
    sources: [occupation('需求 B'), occupation('请假')],
  }] }), '开发 5 有 2 天超出');
});

test('P-04 D-99 离池取还空人数改变的最早一班', () => {
  assert.equal(receiptMetric({ ...empty, trains: [line('27.05', [7, 6]), line('27.04', [4, 3])] }), '27.04 开发还可安排 4 → 3 人');
});

test('P-05 D-99 并行占用写开发 3 → 1 人，不写人天', () => {
  assert.equal(receiptMetric({ ...empty, trains: [line('27.03', [3, 1]), line('27.04', [4, 2])] }), '27.03 开发还可安排 3 → 1 人');
});

test('X-02 D-99 日历调整优先写唯一受影响事务的名字和预计班次', () => {
  assert.equal(receiptMetric({ ...empty, itemTrains: [{ item: 'new', from: '27.03', to: '27.04' }],
    trains: [line('27.03', [1, 0], [2, 1])] }, { train: '27.03', names: { new: '15 人天的新事务' } }),
  '15 人天的新事务预计 27.03 → 27.04');
});

test('D-99 测试人数较小时优先测试，同值选开发，让路两条从第 2 项取', () => {
  const impact = { ...empty, itemTrains: [{ item: 'one', from: '27.03', to: '27.04' }] };
  assert.equal(receiptMetric({ ...impact, trains: [line('27.03', [4, 2], [3, 1])] }, { exclude: ['one'] }), '27.03 测试还可安排 3 → 1 人');
  assert.equal(receiptMetric({ ...impact, trains: [line('27.03', [4, 1], [3, 1])] }, { exclude: ['one'] }), '27.03 开发还可安排 4 → 1 人');
  assert.equal(receiptMetric({ ...empty, trains: [line('27.03', [4, 4], [3, 3])] }), undefined);
});


// 第二版：要紧的数按池取（5.12 节“第二版写操作的回执”）
const pools = [{ id: 'se', category: 'SE' }, { id: 'dev-a', category: '开发' }, { id: 'cloud', category: '开发' }, { id: 'access', category: '开发' }, { id: 'test', category: '测试' }];
const none = { trains: [], itemTrains: [], newDelays: [], newOverloads: [] };
const pool = (id: string, name: string, from: number, to: number) => ({ pool: id, name, people: [from, to] as [number, number] });

test('F-13 / K-02 第二版接纳：取变了的池，测试没变不取', () => {
  assert.equal(poolReceiptMetric({ ...none, itemTrains: [], trains: [{ train: '27.03', pools: [pool('dev-a', '开发甲组', 3, 0), pool('test', '测试', 2, 2)] }] },
    { item: 'new', train: '27.03', pools }), '开发甲组还可安排 3 → 0 人');
});

test('F-13 第二版：两个池都变取新值小的，一样小按 SE、开发、测试', () => {
  const metric = (rows: ReturnType<typeof pool>[]) => poolReceiptMetric({ ...none, trains: [{ train: '27.04', pools: rows }] }, { pools });
  assert.equal(metric([pool('test', '测试', 4, 1), pool('dev-a', '开发甲组', 5, 2)]), '27.04 测试还可安排 4 → 1 人');
  assert.equal(metric([pool('test', '测试', 4, 2), pool('dev-a', '开发甲组', 5, 2), pool('se', 'SE 组', 3, 2)]), '27.04 SE 组还可安排 3 → 2 人');
});

// R-19：原来的断言把负的还剩“还剩 0.4 → −0.1 人”当对的；检视定负的写成超载（W-31）
test('F-13 第二版 / R-19：新值是负数写超载', () => {
  assert.equal(poolReceiptMetric({ ...none, trains: [{ train: '27.03', pools: [pool('access', '接入组', 0.4, -0.1)] }] }, { train: '27.03', pools }),
    '接入组还可安排 0.4 人 → 超出 0.1 人');
  assert.equal(poolReceiptMetric({ ...none, trains: [{ train: '27.03', pools: [pool('dev-a', '开发甲组', 0, -1)] }] }, { pools }),
    '27.03 开发甲组还可安排 0 人 → 超出 1 人', '借调回执原来写“还剩 0 → −1 人”');
});

test('F-13 第二版：只有池超载写哪个池哪几天超载多少', () => {
  const rows = ['2027-03-04', '2027-03-05', '2027-03-08', '2027-03-09'].map((date) => ({ date, pool: 'access', poolName: '接入组', shortage: 0.1 }));
  assert.equal(poolReceiptMetric({ ...none, newOverloads: rows }, { pools }), '接入组 3 月 4～9 日超出 0.1 人的工作量');
});

test('F-13 第二版：都没有不写数', () => {
  assert.equal(poolReceiptMetric(none, { pools }), undefined);
});
