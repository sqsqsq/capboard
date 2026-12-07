import assert from 'node:assert/strict';
import { test } from 'node:test';
import { peopleConclusion, type ConclusionDay, type ConclusionOccupation } from '../src/web/people-conclusion.ts';

const dates = ['04','05','08','09','10','11','12','15','16','17','18','19'].map((day) => '2027-03-' + day);
const fullTest: ConclusionOccupation = { sourceId: '27.03', name: '27.03 全量测试', start: dates[8], seats: 3 };
const older: ConclusionOccupation = { sourceId: 'SW-0003', name: '需求 B', start: '2027-02-22', person: '开发 5' };
const trial: ConclusionOccupation = { sourceId: 'TR-0001', trialId: 'TR-0001', name: '15 人天的新事务', start: dates[0], seats: 3 };

function fixture() {
  return dates.flatMap((date, index): ConclusionDay[] => [
    { pool: '开发', date, free: index < 5 ? 3 : 4, occupations: index < 5 ? [older] : [] },
    { pool: '测试', date, free: index >= 8 && index <= 10 ? 0 : index >= 2 && index <= 4 || index > 10 ? 2 : 3,
      occupations: index >= 8 && index <= 10 ? [fullTest] : [] },
  ]);
}

test('F-09 / K-09 D1 忙闲结论先说测试全量测试三天空 0 人', () => {
  assert.deepEqual(peopleConclusion(fixture(), false, 0), { prefix: '', heading: '测试最紧：',
    result: '3 月 16～18 日一个人都空不出来', tone: 'warn', detail: '那 3 天 27.03 全量测试占 3 人。开发每天至少空 3 人。', overloads: 0 });
});

test('F-09 / K-02 算上试算优先说开发五天空 0 人', () => {
  const days = fixture().map((day) => day.pool === '开发' && day.date <= dates[4]
    ? { ...day, free: 0, occupations: [...day.occupations, trial] } : day);
  assert.deepEqual(peopleConclusion(days, true, 0), { prefix: '算上试算，', heading: '开发最紧：',
    result: '3 月 4～10 日一个人都空不出来', tone: 'warn',
    detail: '那 5 天 15 人天的新事务（试算）占 3 人。测试 3 月 16～18 日也空 0 人。', overloads: 0 });
});

test('F-09 / X-01 单天缺口先于零空闲，原因取最晚开始的占用', () => {
  const days = fixture().filter((day) => day.date > dates[0]).map((day) => day.pool === '开发' && day.date <= dates[7]
    ? { ...day, free: 0, occupations: [older] }
    : day.pool === '测试' && day.date === dates[8] ? { ...day, free: -1,
      occupations: [{ ...older, start: dates[5], person: '测试 2' }, fullTest] } : day);
  assert.deepEqual(peopleConclusion(days, false, 0), { prefix: '', heading: '测试缺人：', result: '3 月 16 日少 1 人',
    tone: 'negative', detail: '那天 27.03 全量测试占 3 人。开发 3 月 5～15 日也空 0 人。', overloads: 0 });
});

test('F-09 / P-03 一处人超载只补在说明行', () => {
  const days = fixture();
  assert.deepEqual(peopleConclusion(days, false, 1), { ...peopleConclusion(days, false, 0), overloads: 1 });
});

test('F-09 两池同天开始优先开发，跨月范围和人手够的说法', () => {
  const days = ['2027-03-31', '2027-04-01'].flatMap((date): ConclusionDay[] => [
    { date, pool: '测试', free: 0, occupations: [fullTest] },
    { date, pool: '开发', free: 0, occupations: [older] },
  ]);
  const tight = peopleConclusion(days, false, 0);
  assert.equal(tight.heading, '开发最紧：');
  assert.equal(tight.result, '3 月 31 日～4 月 1 日一个人都空不出来');
  assert.equal(peopleConclusion(days.map((day) => ({ ...day, free: 2 })), false, 0).result,
    '开发每天至少空 2 人，测试至少空 2 人');
});

