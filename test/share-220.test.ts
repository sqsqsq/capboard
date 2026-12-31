// 2.2.0 共享人力核对：设计检视第二稿第 1 节的几个例子，加上和暴力枚举对照。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cover, type Hand } from '../src/plan/share.ts';

const hand = (id: string, free: number, at: Record<string, number>): Hand => ({ id, free, at: new Map(Object.entries(at).map(([g, n]) => [g, Math.min(n, free)])) });
const want = (o: Record<string, number>) => new Map(Object.entries(o));
/** 某人要给别的承诺留多少：有他、没他差多少 */
const need = (hands: Hand[], w: Map<string, number>, id: string) => cover(hands.filter(h => h.id !== id), w).lack - cover(hands, w).lack;

test('G01 张三三个组共用：约定 40/30/30，甲已排 70，还空 30', () => {
  const zhang = hand('张三', 30, { 甲: 0, 乙: 30, 丙: 30 });
  assert.deepEqual([need([zhang], want({ 乙: 20 }), '张三'), cover([zhang], want({ 乙: 20 })).lack], [20, 0], '乙预留 20，只有张三能做');
  const zhao = [zhang, hand('赵六', 100, { 乙: 100 })];
  assert.deepEqual([need(zhao, want({ 乙: 20 }), '张三'), cover(zhao, want({ 乙: 20 })).lack], [0, 0], '乙另有赵六空着，不扣张三');
  const both = cover([zhang], want({ 乙: 30, 丙: 30 }));
  assert.deepEqual([need([zhang], want({ 乙: 30, 丙: 30 }), '张三'), both.lack, both.hit.sort()], [30, 30, ['丙', '乙']], '两边各看都够，一起缺 30，两个组都要知道');
  assert.deepEqual([...both.solo.values()], [0, 0], '单看哪个组都不缺');
  const wang = cover([zhang, hand('王五', 100, { 甲: 100 })], want({ 乙: 30, 丙: 30 }));
  assert.equal(wang.lack, 30, '甲组空着的王五替不了乙、丙，不能相抵');
});

test('G02 三人三组：任意两组都够，三组一起缺 10', () => {
  const hands = [hand('张三', 100, { 甲: 70, 乙: 70 }), hand('李四', 100, { 乙: 70, 丙: 70 })];
  for (const w of [{ 甲: 70, 乙: 70 }, { 乙: 70, 丙: 70 }, { 甲: 70, 丙: 70 }] as Record<string, number>[]) assert.equal(cover(hands, want(w)).lack, 0);
  const all = cover(hands, want({ 甲: 70, 乙: 70, 丙: 70 }));
  assert.deepEqual([all.lack, all.hit.length], [10, 3]);
});

test('G02 随机对照：和逐个子集算的上界一致', () => {
  // 最大流等于最小割：缺口 = max(每个组的子集 S：S 要的合计 − 每人对 S 最多能出的)
  let seed = 20270304;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let k = 0; k < 400; k++) {
    const gs = ['甲', '乙', '丙', '丁'].slice(0, 2 + rnd(3));
    const hands = Array.from({ length: 1 + rnd(5) }, (_, i) => hand(`p${i}`, rnd(11) * 10, Object.fromEntries(gs.map(g => [g, rnd(3) ? rnd(11) * 10 : 0]))));
    const w = want(Object.fromEntries(gs.map(g => [g, rnd(16) * 10])));
    let most = 0;
    for (let bits = 1; bits < 1 << gs.length; bits++) {
      const set = gs.filter((_, i) => bits & (1 << i));
      const can = hands.reduce((n, h) => n + Math.min(h.free, set.reduce((m, g) => m + (h.at.get(g) || 0), 0)), 0);
      most = Math.max(most, set.reduce((n, g) => n + w.get(g)!, 0) - can);
    }
    assert.equal(cover(hands, w).lack, most, JSON.stringify([hands.map(h => [h.free, [...h.at]]), [...w]]));
  }
});
