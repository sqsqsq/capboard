import type { DateString, Leave, Person, PoolCategory, Sourced, WorkPool } from './model.ts';

export const categories: readonly PoolCategory[] = ['SE', '开发', '测试'];

export function enrolled(person: Person, date: DateString): boolean {
  return (!person.joinDate || person.joinDate <= date) && (!person.leaveDate || date <= person.leaveDate);
}

export function memberCap(person: Person, date: DateString, leaves: readonly Leave[]): number {
  if (!person.poolId || !enrolled(person, date)) return 0;
  return leaves.some((leave) => (leave.person === person.id || leave.person === person.name) && leave.from <= date && date <= leave.to)
    ? 0 : person.pct ?? 100;
}

export function poolCap(pool: WorkPool, date: DateString, people: readonly Person[], leaves: readonly Leave[]): number {
  if (pool.pending) return 0;
  if (pool.source === '按人数') return (pool.tiers ?? []).reduce((total, tier) => total + tier.people * tier.pct, 0);
  return people.reduce((total, person) => total + (person.poolId === pool.id ? memberCap(person, date, leaves) : 0), 0);
}

export function nextPoolId(pools: ReadonlyMap<string, Sourced<WorkPool>>): string {
  const number = [...pools.keys()].reduce((max, key) => Math.max(max, Number(key.slice(2))), 0) + 1;
  return `P-${String(number).padStart(3, '0')}`;
}
