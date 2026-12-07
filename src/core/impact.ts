import { availableDays } from './availability.ts';
import type { Train } from './calendar.ts';
import type { Capacity, Conflict } from './capacity.ts';

export interface Impact {
  trains: { train: string; devFree: [number, number]; testFree: [number, number]; devPeople: [number | null, number | null]; testPeople: [number | null, number | null] }[];
  itemTrains: { item: string; from: string | null; to: string | null; cloudToCheck?: [boolean, boolean] }[];
  newRisks: string[];
  newOverloads: Conflict[];
}

export function compareCapacity(before: Capacity, after: Capacity, oldTrains: Train[], newTrains = oldTrains): Impact {
  const trains: Impact['trains'] = [];
  const previousWindows = new Map(before.windows.map((line) => [line.train.train, line]));
  for (const newWindow of after.windows) {
    const oldWindow = previousWindows.get(newWindow.train.train);
    if (!oldWindow) continue;
    const devPeople: [number | null, number | null] = [
      availableDays(oldWindow.开发, '开发', oldWindow.train, oldTrains).minimum ?? null,
      availableDays(newWindow.开发, '开发', newWindow.train, newTrains).minimum ?? null,
    ];
    const testPeople: [number | null, number | null] = [
      availableDays(oldWindow.测试, '测试', oldWindow.train, oldTrains).minimum ?? null,
      availableDays(newWindow.测试, '测试', newWindow.train, newTrains).minimum ?? null,
    ];
    if (devPeople[0] !== devPeople[1] || testPeople[0] !== testPeople[1] || oldWindow.开发.free !== newWindow.开发.free || oldWindow.测试.free !== newWindow.测试.free) {
      trains.push({
        train: newWindow.train.train,
        devFree: [oldWindow.开发.free, newWindow.开发.free],
        testFree: [oldWindow.测试.free, newWindow.测试.free], devPeople, testPeople,
      });
    }
  }
  const itemTrains: Impact['itemTrains'] = [];
  const newRisks: string[] = [];
  for (const [item, next] of after.forecasts) {
    const previous = before.forecasts.get(item);
    if (previous && (previous.train !== next.train || previous.cloudToCheck !== next.cloudToCheck)) {
      itemTrains.push({
        item, from: previous.train ?? null, to: next.train ?? null,
        ...(previous.cloudToCheck !== next.cloudToCheck ? { cloudToCheck: [previous.cloudToCheck, next.cloudToCheck] } : {}),
      });
    }
    if (next.risk && !previous?.risk) newRisks.push(item);
  }
  function covered(before: Conflict, after: Conflict): boolean {
    return before.type === after.type && before.pool === after.pool && before.person === after.person
      && before.from <= after.from && before.to >= after.to
      && (before.shortage ?? 0) >= (after.shortage ?? 0)
      && after.sources.every((entry) => before.sources.some((old) => old.sourceId === entry.sourceId));
  }
  const newOverloads = after.conflicts.filter((next) => !before.conflicts.some((previous) => covered(previous, next)));
  return { trains, itemTrains, newRisks, newOverloads };
}
