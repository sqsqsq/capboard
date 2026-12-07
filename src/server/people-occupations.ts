import type { Occupation } from '../core/occupancy.ts';
import type { Item, Person } from '../core/model.ts';
import { savedTrialName } from './saved-trials.ts';
import { leaveNote } from './permissions.ts';
import type { View } from './views.ts';

const key = (row: Occupation) => JSON.stringify([row.pool, row.sourceId, row.person, row.seats]);

export function describePeopleOccupations(view: View, occupations: Occupation[], viewer?: Person,
  overlay?: ReturnType<typeof import('./saved-trials.ts').withSavedTrials>) {
  const workdays = view.calendar.workdays;
  const scheduled = new Map<string, Set<string>>();
  for (const row of occupations) {
    const dates = scheduled.get(key(row)) ?? new Set<string>();
    row.days.forEach((day) => dates.add(day));
    const item = view.state.items.get(row.sourceId)?.value;
    const forecast = item ? view.capacity.forecasts.get(item.id) : overlay?.forecasts.get(row.sourceId);
    const leave = view.state.leaves.get(row.sourceId)?.value;
    const parallel = view.state.parallel.get(row.sourceId)?.value;
    const train = view.calendar.trains.find((entry) => entry.train === row.sourceId);
    if (forecast) {
      const planned = row.pool === '开发' ? [...forecast.dev, ...forecast.test] : forecast.test;
      planned.forEach((day) => dates.add(day));
      const firstDev = forecast.dev[0];
      if (row.pool === '开发' && item?.remainingAsOf && item.startDate && firstDev) {
        workdays.between(item.startDate, firstDev).forEach((day) => dates.add(day));
      }
    } else if (leave || parallel) {
      const range = leave ?? parallel!;
      workdays.between(range.from, range.to).filter((day) => day < view.today).forEach((day) => dates.add(day));
    } else if (train && 'fullTestDays' in train) {
      (row.phase === '全量测试' ? train.fullTestDays : train.devFixDays).forEach((day) => dates.add(day));
    }
    scheduled.set(key(row), dates);
  }
  const starts = new Map([...scheduled].map(([id, days]) => {
    const byDay = new Map<string, string>();
    let previous: string | undefined;
    let start = '';
    for (const day of [...days].sort()) {
      if (!previous || workdays.next(previous) !== day) start = day;
      byDay.set(day, start);
      previous = day;
    }
    return [id, byDay] as const;
  }));
  return (row: Occupation, day: string) => {
    const trial = view.state.savedTrials.get(row.sourceId);
    const item = view.state.items.get(trial?.target.id ?? row.sourceId)?.value;
    const leave = view.state.leaves.get(row.sourceId)?.value;
    const note = leave && leaveNote(viewer, leave.note);
    return { ...row, name: trial ? savedTrialName(view, trial) : row.name, start: starts.get(key(row))?.get(day) ?? day,
      itemType: item?.type ?? (trial ? '需求' as const : undefined),
      trialId: trial ? row.sourceId : undefined, itemId: trial?.target.type === 'item' ? trial.target.id : undefined, leaveNote: note === '不在' ? undefined : note,
      overdue: day === view.today && !!view.capacity.forecasts.get(row.sourceId)?.overdue,
    };
  };
}

