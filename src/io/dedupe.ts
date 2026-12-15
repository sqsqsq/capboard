import type { Snapshot } from '../data/replay.ts';
import type { Body } from '../server/write.ts';
import type { Sheet } from './read-xlsx.ts';

export function lookup(sheet: Sheet, values: Body, state: Snapshot): { id?: string; key: string; current?: Body } {
  const text = (key: string) => String(values[key] ?? '');
  if (sheet === '人员') {
    const people = [...state.people.values()];
    const existing = values.empNo ? people.find(({ value }) => value.empNo === values.empNo)
      ?? people.find(({ value }) => !value.empNo && value.name === values.name) : people.find(({ value }) => value.name === values.name);
    // 同一批判重分两种：认成已有的人按人员 id，新人按工号（没工号按姓名），两种不混着比（D-166）
    return existing
      ? { key: `人员:${existing.value.id}`, id: existing.value.id, current: existing.value as unknown as Body }
      : { key: `新人:${text('empNo') || `姓名:${text('name')}`}` };
  }
  if (sheet === '事务') {
    const existing = values.id ? state.items.get(text('id')) : [...state.items.values()].find(({ value }) => value.name === values.name);
    return existing
      ? { key: existing.value.id, id: existing.value.id, current: existing.value as unknown as Body }
      : { key: text('id') || `名称:${text('name')}` };
  }
  if (sheet === '班次参数') {
    const train = text('train');
    return { key: train, id: train, current: state.trainParams.get(train)?.value as unknown as Body | undefined };
  }
  if (sheet === '请假和借调') {
    const value = [...state.leaves.values()].find(({ value }) => value.person === values.person && value.from === values.from)?.value;
    return { key: JSON.stringify([text('person'), text('from')]), id: value?.id, current: value as unknown as Body | undefined };
  }
  const value = [...state.parallel.values()].find(({ value }) =>
    value.type === values.type && (value.name ?? '') === text('name') && value.pool === values.pool && value.from === values.from)?.value;
  return {
    key: JSON.stringify([text('type'), text('name'), text('pool'), text('from')]), id: value?.id,
    current: value as unknown as Body | undefined,
  };
}

export function similarName(left: string, right: string): boolean {
  const normalize = (name: string) => [...name.replace(/[\p{P}\s]/gu, '')];
  const a = normalize(left);
  const b = normalize(right);
  if (!a.length || !b.length) return false;
  if (a.join('').includes(b.join('')) || b.join('').includes(a.join(''))) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 2) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (const [i, one] of a.entries()) {
    const current = [i + 1];
    for (const [j, another] of b.entries()) {
      current.push(Math.min(current[j] + 1, previous[j + 1] + 1, previous[j] + Number(one !== another)));
    }
    previous = current;
  }
  return previous[b.length] <= 2;
}
