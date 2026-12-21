import type { Impact } from '../core/impact.ts';
import { leftChange, spaced } from '../core/wording.ts';
import { peopleDateSpan } from './people-conclusion.ts';
import { people as amount } from './v2-view.ts';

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
    if (!item && shifts.length > 1) return `${shifts.length} 条需求预计班次变了`;
    return `${item ? '' : names[shift.item] ?? '该需求'}预计 ${shift.from} → ${shift.to ?? '没有预计班次'}`;
  }
  for (const row of [...impact.trains].sort((a, b) => a.train.localeCompare(b.train))) {
    const pairs = [{ pool: '开发', pair: row.devPeople }, { pool: '测试', pair: row.testPeople }]
      .filter(({ pair }) => pair && pair[0] != null && pair[1] != null && pair[0] !== pair[1])
      .sort((a, b) => a.pair[1]! - b.pair[1]!);
    if (pairs.length) {
      const { pool, pair } = pairs[0];
      return `${train === row.train ? '' : row.train + ' '}${pool}还可安排 ${pair[0]} → ${pair[1]} 人`;
    }
  }
  const risk = impact.newRisks[0];
  if (risk) return `${names[risk] ?? '该需求'}有误车风险`;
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
  if (first) return people.size > 1 ? `${first[0]} 等 ${people.size} 人排多了` : `${first[0]} 有 ${first[1].size} 天超出`;
}


type Pair = [number | null, number | null];
export interface PoolImpactLike {
  trains: { train: string; pools: { pool: string; name?: string; people: Pair }[] }[];
  itemTrains: { item: string; from: string | null; to: string | null }[];
  newDelays: string[];
  newOverloads: { date: string; pool: string; poolName?: string; person?: string; personName?: string; shortage: number }[];
}

/** 第二版回执“要紧的数”（5.12 节“第二版写操作的回执”）。pools 是池管理里的顺序，带类别。 */
export function poolReceiptMetric(impact: PoolImpactLike | undefined, { item, train, exclude = [], names = {}, pools = [] }:
  Context & { pools?: readonly { id: string; category: string }[] } = {}): string | undefined {
  if (!impact) return;
  const shifts = impact.itemTrains.filter(({ item: id, from, to }) => from && from !== to && !exclude.includes(id) && (!item || item === id));
  if (shifts.length) {
    if (!item && shifts.length > 1) return `${shifts.length} 条需求预计班次变了`;
    return `${item ? '' : names[shifts[0].item] ?? '该需求'}预计 ${shifts[0].from} → ${shifts[0].to ?? '没有预计班次'}`;
  }
  const categories = ['SE', '开发', '测试'];
  const rank = (id: string) => {
    const index = pools.findIndex((pool) => pool.id === id);
    return index < 0 ? [categories.length, pools.length] : [categories.indexOf(pools[index].category), index];
  };
  for (const row of [...impact.trains].sort((a, b) => a.train.localeCompare(b.train))) {
    const changed = row.pools.filter(({ people: [from, to] }) => from != null && to != null && from !== to)
      .sort((a, b) => a.people[1]! - b.people[1]! || rank(a.pool)[0] - rank(b.pool)[0] || rank(a.pool)[1] - rank(b.pool)[1]);
    if (changed.length) {
      const { name, pool, people: [from, to] } = changed[0];
      // 负的还剩写超载（W-31）：“还剩 0 人 → 超载 1 人”，不写“还剩 0 → −1 人”
      return `${train === row.train ? '' : row.train + ' '}${spaced(name ?? pool, leftChange(from!, to!, amount))}`;
    }
  }
  const delay = impact.newDelays.find((id) => !exclude.includes(id));
  if (delay) return `${names[delay] ?? '该需求'}预计赶不上`;
  const poolRows = impact.newOverloads.filter((row) => !row.person);
  if (poolRows.length) {
    // ponytail: 不知道工作日，“第一段”按这个池所有超载日的头尾算。
    const first = [...poolRows].sort((a, b) => a.date.localeCompare(b.date))[0];
    const rows = poolRows.filter((row) => row.pool === first.pool);
    const dates = rows.map((row) => row.date).sort();
    return `${first.poolName ?? first.pool} ${peopleDateSpan(dates[0], dates.at(-1)!)}超出 ${amount(Math.max(...rows.map((row) => row.shortage)))} 人的工作量`;
  }
  const persons = new Map<string, Set<string>>();
  for (const row of impact.newOverloads) {
    const key = row.personName ?? row.person!;
    persons.set(key, (persons.get(key) ?? new Set()).add(row.date));
  }
  const [person, days] = persons.entries().next().value ?? [];
  if (person) return persons.size > 1 ? `${person} 等 ${persons.size} 人排多了` : `${person}有 ${days!.size} 天超出`;
}

/** 写入回执的数：第二版的影响（按池，带 newDelays）按池取，第一版的照旧。 */
export function writeMetric(impact: Record<string, any> | undefined, context: Context & { pools?: readonly { id: string; category: string }[] } = {}): string | undefined {
  if (!impact) return;
  return 'newDelays' in impact ? poolReceiptMetric(impact as PoolImpactLike, context) : receiptMetric(impact as Impact, context);
}
