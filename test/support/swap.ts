import assert from 'node:assert/strict';
import { advanceD1ToMarch9 } from './d1-dates.ts';

type Instance = Parameters<typeof advanceD1ToMarch9>[0];
export const manager = '开发经理乙';
export const leader = '开发组长甲';
export const personId = (name: string) => `姓名:${name}`;

export function swapApi(instance: Instance) {
  async function get(path: string) {
    const result = await instance.call(path);
    assert.equal(result.status, 200, path);
    return result.json();
  }
  async function post(path: string, fields: object, user = leader, expected = 200) {
    const response = await instance.call(path, 'POST', { baseVersion: await instance.store.currentVersion(), ...fields }, user);
    const result = await response.json();
    assert.equal(response.status, expected, `${path} ${JSON.stringify(result)}`);
    return result;
  }
  async function add(name: string, assignments: object[], totalPersonDays = 10, committedTrain = '27.03') {
    const result = await post('/items', { name, totalPersonDays }, '产品甲');
    const id: string = result.item.id;
    await post(`/items/${id}/accept`, { committedTrain, assignments, reason: '换人用例' }, manager);
    return id;
  }
  const row = async (id: string) => (await get(`/items/${id.slice(0, id.lastIndexOf('-'))}`)).item.assignments.find((one: any) => one.id === id);
  return { get, post, add, row };
}

export function task(name: string, pct: number, personDays: number, fields: object = {}) {
  return { phase: '开发', pool: 'P-001', people: 1, named: [personId(name)], owner: personId(name), pct, personDays, side: '端侧', confirmed: true, ...fields };
}

export async function swapData(instance: Instance, march9 = true) {
  const api = swapApi(instance);
  const rows = [['G', '27.03', 40, 2], ['H', '27.03', 30, 1.5], ['J', '27.04', 30, 1.5], ['K', '27.04', 20, 1]] as const;
  const ids: string[] = [];
  for (const [letter, train, pct, personDays] of rows) {
    const force = letter === 'K';
    const item = await api.add(`需求 ${letter}`, [task('开发 6', pct, personDays, { manualStart: '2027-03-08', confirmed: !force })], personDays, train);
    const id = `${item}-1`;
    if (force) await api.post(`/items/${item}/assignments/force`, { assignments: [{ id, confirmed: true }], reason: '四条要一起开始' });
    const row = await api.row(id);
    assert.deepEqual([row.forecast.from, row.forecast.to], ['2027-03-08', '2027-03-12']);
    ids.push(id);
  }
  assert.deepEqual(ids, ['SW-0010-1', 'SW-0011-1', 'SW-0012-1', 'SW-0013-1']);
  if (march9) await advanceD1ToMarch9(instance, async () => {
    for (const id of ids) await api.post(`/assignments/${id}/start`, {}, '开发 6');
  });
  const capacity = await api.get('/capacity?from=2027-03-08&to=2027-03-12&level=person');
  assert.ok(capacity.days.every((day: any) => day.persons[personId('开发 6')].occ.reduce((sum: number, row: any) => sum + row.pct, 0) === 120));
  return { ...api, ids, k: ids[3] };
}
