// 1.2.0 里“给人看的字”的几条，换成 2.0.0 的每一种操作再守一遍。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Receipt } from '../src/plan/types.ts';
import { bare } from './support/keep.ts';
import { fresh, go, st } from './support/plan-check.ts';
import { EACH } from './support/plan-samples.ts';

type Sample = [open: object | (() => object), set?: unknown];

test('H-54 每一种操作的预览和回执，数后面都有单位', () => {
  assert.equal(bare(st(), ['3 人', '2 → 1 个工作日', '4 月 14～16 日，3 天', '开发 5 共 3 项', '还剩 3', '3 → 1']).join(), '还剩 3,3 → 1');
  const odd: string[] = [];
  for (const [type, [open, set]] of Object.entries(EACH as unknown as Record<string, Sample>)) {
    fresh(undefined, undefined);
    const { title, changes, next, impact } = go('adm', type, typeof open === 'function' ? open() : open, set ?? {}) as Receipt;
    const texts = [impact.targets, impact.tasks, impact.people, impact.groups, impact.needs].flat().map((one) => (one as { text?: string }).text ?? '');
    odd.push(...bare(st(), [title, ...changes, ...next.map(({ say }) => say), ...texts]).map((line) => `${type}：${line}`));
  }
  assert.deepEqual(odd, []);
});
