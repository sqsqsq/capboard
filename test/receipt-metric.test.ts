import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Impact } from '../src/core/impact.ts';
import { receiptMetric } from '../src/web/receipt-metric.ts';

const empty: Impact = { trains: [], itemTrains: [], newRisks: [], newOverloads: [] };
const line = (train: string, devPeople: [number, number], testPeople: [number, number] = [2, 2]): Impact['trains'][number] =>
  ({ train, devPeople, testPeople, devFree: [86, 80], testFree: [36, 31] });

test('K-07 D-99 接纳略过首次预计班次，只写已提到这一班的还空人数', () => {
  assert.equal(receiptMetric({ ...empty, itemTrains: [{ item: 'new', from: null, to: '27.03' }],
    trains: [line('27.03', [3, 0])] }, { item: 'new', train: '27.03' }), '开发还空 3 → 0 人');
});

test('X-01 D-99 改剩余天数优先写预计变化', () => {
  assert.equal(receiptMetric({ ...empty, itemTrains: [{ item: 'B', from: '27.03', to: '27.04' }],
    trains: [line('27.03', [3, 0])] }, { item: 'B' }), '预计 27.03 → 27.04');
});

test('P-02 D-99 请假回执写后续班次开发还空人数', () => {
  assert.equal(receiptMetric({ ...empty, trains: [line('27.04', [4, 3])] }), '27.04 开发还空 4 → 3 人');
});

test('P-03 D-99 人身上的超载合计工作日', () => {
  const occupation = (sourceId: string) => ({ sourceId, name: sourceId, person: '开发 5', pool: '开发' as const,
    mode: '独占' as const, phase: '开发' as const, days: ['2027-03-08', '2027-03-09'], sourceRef: {seq: 1} });
  assert.equal(receiptMetric({ ...empty, newOverloads: [{
    type: '人超载', pool: '开发', person: '开发 5', from: '2027-03-08', to: '2027-03-09',
    sources: [occupation('需求 B'), occupation('请假')],
  }] }), '开发 5 有 2 天超载');
});

test('P-04 D-99 离池取还空人数改变的最早一班', () => {
  assert.equal(receiptMetric({ ...empty, trains: [line('27.05', [7, 6]), line('27.04', [4, 3])] }), '27.04 开发还空 4 → 3 人');
});

test('P-05 D-99 并行占用写开发 3 → 1 人，不写人天', () => {
  assert.equal(receiptMetric({ ...empty, trains: [line('27.03', [3, 1]), line('27.04', [4, 2])] }), '27.03 开发还空 3 → 1 人');
});

test('X-02 D-99 日历调整优先写唯一受影响事务的名字和预计班次', () => {
  assert.equal(receiptMetric({ ...empty, itemTrains: [{ item: 'new', from: '27.03', to: '27.04' }],
    trains: [line('27.03', [1, 0], [2, 1])] }, { train: '27.03', names: { new: '15 人天的新事务' } }),
  '15 人天的新事务预计 27.03 → 27.04');
});

test('D-99 测试人数较小时优先测试，同值选开发，让路两条从第 2 项取', () => {
  const impact = { ...empty, itemTrains: [{ item: 'one', from: '27.03', to: '27.04' }] };
  assert.equal(receiptMetric({ ...impact, trains: [line('27.03', [4, 2], [3, 1])] }, { exclude: ['one'] }), '27.03 测试还空 3 → 1 人');
  assert.equal(receiptMetric({ ...impact, trains: [line('27.03', [4, 1], [3, 1])] }, { exclude: ['one'] }), '27.03 开发还空 4 → 1 人');
  assert.equal(receiptMetric({ ...empty, trains: [line('27.03', [4, 4], [3, 3])] }), undefined);
});

