import type { Impact } from '../core/impact.ts';
import { peopleDateSpan } from './people-conclusion.ts';

interface Context {
  item?: string;
  train?: string;
  exclude?: string[];
  names?: Readonly<Record<string, string>>;
}

export function receiptMetric(impact: Impact | undefined, { item, train, exclude = [], names = {} }: Context = {}): string | undefined {
  if (!impact) return;
  const shifts = impact.itemTrains.filter(({ item: id, from, to }) =>
    from && from !== to && !exclude.includes(id) && (!item || item === id));
  const shift = shifts[0];
  if (shift) {
    if (!item && shifts.length > 1) return `${shifts.length} 条事务预计班次变了`;
    return `${item ? '' : names[shift.item] ?? '该事务'}预计 ${shift.from} → ${shift.to ?? '没有预计班次'}`;
  }
  for (const row of [...impact.trains].sort((a, b) => a.train.localeCompare(b.train))) {
    const pairs = [{ pool: '开发', pair: row.devPeople }, { pool: '测试', pair: row.testPeople }]
      .filter(({ pair }) => pair && pair[0] != null && pair[1] != null && pair[0] !== pair[1])
      .sort((a, b) => a.pair[1]! - b.pair[1]!);
    if (pairs.length) {
      const { pool, pair } = pairs[0];
      return `${train === row.train ? '' : row.train + ' '}${pool}还空 ${pair[0]} → ${pair[1]} 人`;
    }
  }
  const risk = impact.newRisks[0];
  if (risk) return `${names[risk] ?? '该事务'}有误车风险`;
  const shortage = impact.newOverloads.find((entry) => entry.type === '池缺口' && entry.shortage);
  if (shortage) return `${shortage.pool} ${peopleDateSpan(shortage.from, shortage.to)}少 ${shortage.shortage} 人`;
  const people = new Map<string, Set<string>>();
  for (const entry of impact.newOverloads) {
    if (entry.type !== '人超载' || !entry.person) continue;
    const days = people.get(entry.person) ?? new Set<string>();
    const counts = new Map<string, number>();
    for (const row of entry.sources) for (const day of row.days) {
      if (day >= entry.from && day <= entry.to) counts.set(day, (counts.get(day) ?? 0) + 1);
    }
    for (const [day, count] of counts) if (count >= 2) days.add(day);
    if (entry.from === entry.to) days.add(entry.from);
    people.set(entry.person, days);
  }
  const first = people.entries().next().value;
  if (first) return people.size > 1 ? `${first[0]} 等 ${people.size} 人超载` : `${first[0]} 有 ${first[1].size} 天超载`;
}


/** 第二版的影响（按池，带 newDelays）不进第一版的取数。 */
export function writeMetric(impact: Record<string, any> | undefined, context: Context = {}): string | undefined {
  if (!impact || 'newDelays' in impact) return;
  return receiptMetric(impact as Impact, context);
}
