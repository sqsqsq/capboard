import type { CapacityWindow } from './capacity.ts';
import type { DatedTrain, Train } from './calendar.ts';
import type { Pool } from './model.ts';

export function fullTestOverlap(summary: CapacityWindow, train: Partial<Pick<DatedTrain, "seal">>, trains: readonly (Train | Record<string, unknown>)[]) {
  const seal = train.seal;
  if (!seal) return undefined;
  const previous = trains.findLast((line): line is DatedTrain => 'seal' in line && typeof line.seal === 'string' && !!line.depart && line.seal < seal);
  if (!previous?.fullTestSeats) return undefined;
  const days = summary.days.filter((day) => previous.fullTestDays.includes(day.date)).map((day) => day.date);
  return days.length ? { train: previous.train, days, all: summary.days.filter((day) => days.includes(day.date))
    .every((day) => previous.fullTestSeats >= day.inPool.length) } : undefined;
}

export function availableDays(summary: CapacityWindow, pool: Pool, train: Partial<Pick<DatedTrain, "seal">>, trains: readonly (Train | Record<string, unknown>)[]) {
  const skipped = pool === '测试' ? fullTestOverlap(summary, train, trains) : undefined;
  const days = skipped ? summary.days.filter((day) => !skipped.days.includes(day.date)) : summary.days;
  return { days, skipped, minimum: days.length ? Math.min(...days.map((day) => day.free)) : undefined };
}
