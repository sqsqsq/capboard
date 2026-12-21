import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reach } from '../src/web/v2-view.ts';
import { remainingEffort } from '../src/web/remaining-view.ts';
import { remainingField } from '../src/web/intent-view.ts';

test('F-67 / V-26 分配抽屉没改剩余天数就不送', () => {
  assert.deepEqual(remainingField(11, false, false), {});
  assert.deepEqual(remainingField(4, true, false), { remaining: 4 });
  assert.deepEqual(remainingField(5, false, true), { remaining: 5 });
});

test('F-63 剩余天数折人天', () => {
  assert.equal(remainingEffort(4, 1, 50), '还要 4 个工作日（每天 50%，约 2 人天）');
  assert.equal(remainingEffort(3, 1, 20), '还要 3 个工作日（每天 20%，约 0.6 人天）');
});

test('F-63 / H-59 能不能赶上的四种结论及分流', () => {
  const train = { train: '27.03', seal: '2027-03-15', cloudSeal: '2027-03-09' };
  const context = { trains: [train], today: '2027-03-04' };
  const ready = { withTrain: true, decision: '已接纳', status: '开发中', committedTrain: '27.03', train: '27.03',
    assignments: [{ phase: '开发', poolId: 'P-001', side: '端侧', confirmed: true, forecast: { to: '2027-03-12' } }] };
  const missing = { phase: '测试', poolId: 'P-002', side: '端侧', confirmed: false };
  assert.equal(reach(ready, context).text, '预计赶得上 27.03');
  assert.equal(reach({ ...ready, assignments: [{ ...ready.assignments[0], forecast: { to: train.seal } }] }, context).text,
    '有风险：预计赶得上 27.03，做完那天就是封版日');
  assert.equal(reach({ ...ready, overloaded: true }, { ...context, overload: '接入组 3 月 4～9 日每天超出 0.1 人的工作量' }).kind, 'risk');
  const partial = { ...ready, incomplete: true, assignments: [...ready.assignments, missing] };
  assert.equal(reach(partial, context).text, '还没排完：最早 27.03，测试还没定人，可能更晚');
  assert.equal(reach({ ...partial, overloaded: true }, context).kind, 'open');
  assert.equal(reach({ ...partial, train: undefined, assignments: [missing] }, context).text, '还没排完：测试还没定人');
  assert.equal(reach({ ...partial, train: '27.04' }, context).text, '预计赶不上：承诺 27.03，最早 27.04，测试还没定人，可能更晚');
  assert.equal(reach({ ...ready, train: '27.04' }, context).text, '预计赶不上：承诺 27.03，预计 27.04');
  const end = { ...ready, assignments: [{ ...missing, phase: '开发' }], train: undefined, incomplete: true };
  assert.equal(reach(end, { ...context, today: train.seal }).text, '预计赶不上：27.03 今天封版，还没做完，开发还没定人');
  assert.equal(reach(end, { ...context, today: '2027-03-16' }).text, '预计赶不上：27.03 已在 3 月 15 日封版，还没做完，开发还没定人');
  const cloud = { ...end, assignments: [{ ...end.assignments[0], side: '云侧' }] };
  assert.equal(reach(cloud, { ...context, today: train.cloudSeal }).text, '预计赶不上：27.03 的云侧今天封版，还没做完，开发还没定人');
  assert.equal(reach(cloud, { ...context, today: '2027-03-10' }).text, '预计赶不上：27.03 的云侧已在 3 月 9 日封版，还没做完，开发还没定人');
  assert.equal(reach({ ...ready, withTrain: false }, context).text, '不随火车');
  assert.equal(reach({ ...ready, decision: '待接纳' }, context).text, '确认排期时定');
  assert.equal(reach({ ...ready, status: '已发布' }, context).kind, undefined);
});
