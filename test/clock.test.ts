import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClock } from '../src/server/clock.ts';

test('1.3 北京时间跨过午夜时，今天和写入时间一起切换', () => {
  let instant = new Date('2027-03-04T15:59:59Z');
  const clock = createClock(undefined, () => instant);
  assert.equal(clock.today(), '2027-03-04');
  assert.equal(clock.now(), '2027-03-04T23:59:59+08:00');

  instant = new Date('2027-03-04T16:00:00Z');
  assert.equal(clock.today(), '2027-03-05');
  assert.equal(clock.now(), '2027-03-05T00:00:00+08:00');
});

test('1.3 体验时钟使用固定日期和当前北京时间', () => {
  const clock = createClock('2027-03-04', () => new Date('2026-12-03T10:30:12Z'));
  assert.equal(clock.today(), '2027-03-04');
  assert.equal(clock.now(), '2027-03-04T18:30:12+08:00');
});
