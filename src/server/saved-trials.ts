import { calculateCapacity } from '../core/capacity.ts';
import type { BufferUse, Item, Sourced } from '../core/model.ts';
import type { FeasibleTrial } from '../core/trial.ts';
import type { Entry } from '../data/store.ts';
import type { View } from './views.ts';

export function savedTrialName(view: View, entry: Entry): string | null {
  if (entry.target.type === 'item') return view.state.items.get(entry.target.id)?.value.name ?? null;
  return typeof entry.payload.name === 'string' ? entry.payload.name : null;
}

export function withSavedTrials(view: View) {
  const items = new Map(view.state.items);
  const bufferUses = [...view.state.bufferUses];
  for (const [trialId, entry] of view.state.savedTrials) {
    if (entry.payload.feasible !== true) continue;
    const trial = entry.payload as unknown as FeasibleTrial;
    const original = entry.target.type === 'item' ? items.get(entry.target.id)?.value : undefined;
    if (original?.status === '已接纳' || original?.status === '进行中') continue;
    const sourceRef = { seq: entry.seq };
    const devDays = trial.dev.from && trial.dev.to ? view.calendar.workdays.between(trial.dev.from, trial.dev.to).length : 0;
    const testDays = trial.test.from && trial.test.to ? view.calendar.workdays.between(trial.test.from, trial.test.to).length : 0;
    const value: Item = {
      id: trialId, name: savedTrialName(view, entry) ?? '未命名试算', type: '需求', status: '已接纳',
      proposer: entry.byName, startDate: trial.start, committedTrain: trial.train,
      devPeople: trial.dev.people, devDaysEach: devDays, testPeople: trial.test.people, testDaysEach: testDays,
      plannedTestStart: trial.testWait ? trial.test.from ?? undefined : undefined,
    };
    if (trial.finish < view.today) continue;
    items.set(trialId, { value, sourceRef, fieldSources: {} });
    bufferUses.push(...trial.bufferUses.map((use): Sourced<BufferUse> => ({ value: use, sourceRef, fieldSources: {} })));
  }
  return calculateCapacity({ ...view.state, items, bufferUses }, view.calendar, view.today);
}
