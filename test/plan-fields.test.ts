// 坏参数：照每种操作的字段表自动生成。新加的操作写了字段表就自动包括在内。
// 只能是说得清的拒绝，或者照样算得出来；不能抛异常，不能改到原来的数据，不能算出 NaN。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../src/plan/query.ts';
import { simulate } from '../src/plan/act.ts';
import type { Fields, Kind, Mark } from '../src/plan/fields.ts';
import { defs } from '../src/plan/registry.ts';
import { act, start, store } from '../src/demo/store.ts';
import { EACH } from './support/plan-samples.ts';

start();
type Json = Record<string, unknown>;
const own = JSON.parse('{"__proto__":{"x":1}}') as Json;       // 直接写对象字面量不会多出这个键
/** 每一类字段取两三种坏值：类型不对、超出范围、会取到对象自带东西的名字 */
const BAD: Record<Kind<unknown>['is'], unknown[]> = {
  id: ['没有这条', 'constructor', 7],
  text: [7, ['甲'], '长'.repeat(20001)],
  word: ['没有这个词', 7],
  day: ['2027-02-30', 20270301, '9999-12-31'],
  num: [NaN, -1e9, '3', 1e9],
  flag: ['是', 0],
  list: ['甲', { 0: '甲' }, [null], Array(1001).fill('甲')],
  map: ['甲', [], own, { constructor: 1 }],
  obj: ['甲', [], null],
  or: [{ a: 1 }, 7]
};
/** 照字段表往下走，每一格给出“把它换成坏的”以后的整份参数 */
function* spoil(fields: Fields, p: Json, at = ''): Generator<[where: string, p: Json]> {
  for (const [k, f] of Object.entries(fields)) {
    const where = at + k;
    for (const v of BAD[f.is]) yield [`${where} = ${String(JSON.stringify(v)).slice(0, 40)}`, { ...p, [k]: v }];
    const { [k]: had, ...rest } = p;
    yield [`${where} 没给`, rest];
    if (f.is === 'list' && Array.isArray(had) && had.length) {
      const one = f.inside?.[0] as Kind<unknown, unknown, Mark>;
      for (const [w, q] of spoil({ 0: one }, { 0: had[0] }, `${where}.`)) yield [w, { ...p, [k]: [q[0], ...had.slice(1)] }];
    } else if (f.is === 'obj' && had && typeof had === 'object')
      for (const [w, q] of spoil(f.inside as Fields, had as Json, `${where}.`)) yield [w, { ...p, [k]: q }];
  }
}
const nan = (v: unknown): boolean => (
  typeof v === 'number' ? !Number.isFinite(v) : v === undefined || (!!v && typeof v === 'object' && Object.values(v).some(nan))
);

const some = Object.keys(defs).filter((type) => defs[type].in);
test(`坏参数：${some.length} 种操作逐格换成坏的，只能说清楚地拒绝`, () => {
  const wrong: string[] = [];
  let n = 0;
  for (const type of some) {
    store.reset();
    const [begin, set = {}] = EACH[type], p0 = (typeof begin === 'function' ? begin() : begin) as Json;
    store.setMe('adm');
    const { vals } = act.form(type, p0), good: Json = { ...vals, ...(typeof set === 'function' ? set(vals) : set) };
    // 预览和保存走同一段，回执一个字都不能差（“接下来”以前预览会多一句）
    const [seen, saved] = [false, true].map((final) => simulate(type, good, store.person(), final));
    assert.deepEqual(seen!.ok && seen!.receipt, saved!.ok && saved!.receipt, `${type} 预览和保存的回执`);
    const was = JSON.stringify(store.state);
    for (const [where, p] of spoil(defs[type].in as Fields, good)) {
      n++;
      try {
        const r = simulate(type, p, store.person());
        if (r.errors.some((e) => !e.text || /undefined|null|NaN|\[object/.test(e.text)))
          wrong.push(`${type} ${where}：说不清 ${JSON.stringify(r.errors)}`);
        if (r.ok && nan(r.state)) wrong.push(`${type} ${where}：写进了 NaN 或 undefined`);
        act.form(type, p);
      } catch (e) {
        wrong.push(`${type} ${where}：抛异常 ${(e as Error).message.split('\n')[0]}`);
      }
    }
    if (JSON.stringify(store.state) !== was) wrong.push(`${type}：改到了原来的数据`);
  }
  assert.ok(n > some.length * 10, `只试了 ${n} 次`);
  assert.deepEqual(wrong, []);
});
test('参数不是一个对象：说清楚，不抛异常', () => {
  store.reset();
  for (const type of some)
    for (const p of [7, '甲', [], [null]]) assert.equal(simulate(type, p, store.person()).ok, false, `${type} ${JSON.stringify(p)}`);
});
