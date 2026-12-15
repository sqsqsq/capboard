import type { Assignment, Item, Person, TrainParam, Parallel } from '../core/model.ts';
import type { Snapshot } from '../data/replay.ts';

export function legacyPerson(person: Person, state: Snapshot): Person {
  if (!person.poolId && person.pct == null) return person;
  const pool = person.poolId ? state.pools.get(person.poolId)?.value : undefined;
  return { ...person, pool: pool?.category ?? '不占池', group: pool && pool.name !== pool.category ? pool.name : undefined };
}

export function legacyTrainParam(param: TrainParam, state: Snapshot): TrainParam {
  return !state.pooled ? param : { ...param, fullTestPersonDays: param.fullTestPersonDays == null ? undefined : param.fullTestPersonDays / 100,
    devFixPersonDays: param.devFixPersonDays == null ? undefined : param.devFixPersonDays / 100 };
}

export function legacyParallel(row: Parallel): Parallel {
  return row.poolId ? { ...row, personDays: row.personDays / 100 } : row;
}

export function legacyParallelKey(row: Partial<Parallel> | Record<string, unknown>): string {
  return JSON.stringify([row.type, row.name ?? '', row.pool, row.from]);
}

export function legacyParallelGroups(state: Snapshot) {
  const groups = new Map<string, { rows: Parallel[]; projected?: Parallel }>();
  for (const { value } of state.parallel.values()) {
    if (value.personId || (value.pool !== '开发' && value.pool !== '测试')) continue;
    const key = legacyParallelKey(value);
    const group = groups.get(key) ?? { rows: [] };
    group.rows.push(value);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const [first] = group.rows;
    if (group.rows.every((row) => row.to === first.to && (row.note ?? '') === (first.note ?? ''))) {
      const total = group.rows.reduce((amount, row) => amount + (row.poolId ? row.personDays : Math.round(row.personDays * 100)), 0);
      group.projected = { ...first, personDays: total / 100 };
    }
  }
  return groups;
}

export function legacyItem(item: Item, state: Snapshot): Item {
  if (!item.decision) return item;
  const rows = item.assignments ?? [];
  const dev = rows.filter((row) => row.phase === '开发');
  const test = rows.filter((row) => row.phase === '测试');
  const people = (rows: Assignment[]) => rows.reduce((sum, row) => sum + (row.people ?? 0), 0);
  const days = (rows: Assignment[]) => rows.reduce((max, row) => Math.max(max, row.remaining
    ?? Math.ceil((row.personDays ?? 0) / ((row.people || 1) * row.pct))), 0);
  const names = (rows: Assignment[]) => rows.flatMap((row) => (row.named ?? []).map((id) => state.people.get(id)?.value.name ?? id));
  const status = item.decision === '待接纳' ? '排队' : item.decision === '跟踪中' ? item.closed ? '已完成' : '已接纳'
    : item.decision === '已接纳' ? item.closed || item.boardedTrain || (rows.length > 0 && rows.every((row) => row.finished)) ? '已完成'
      : rows.some((row) => row.actualStart) ? '进行中' : '已接纳' : item.decision;
  const devPeople = people(dev);
  // 开发人数是 0 的（没有开发承接，或只有没填人数的意向），开发那几列写空：导入不收 0（D-167）
  const staffed = devPeople > 0;
  return { ...item, status, cloud: rows.some((row) => row.side === '云侧') ? '是' : '否',
    devPeople: staffed ? devPeople : undefined, devDaysEach: staffed ? days(dev) : undefined, devNames: staffed ? names(dev) : undefined,
    testPeople: people(test), testDaysEach: days(test), testNames: names(test),
    remainingAsOf: staffed ? dev.find((row) => row.remainingAsOf)?.remainingAsOf : undefined,
    startDate: dev[0]?.actualStart ?? dev[0]?.trialStart ?? test[0]?.actualStart ?? test[0]?.trialStart,
  };
}
