import { previousCivilDay } from '../../core/calendar.ts';
import type { Impact } from '../../core/impact.ts';
import { changes as readChanges, replay } from '../../data/replay.ts';
import type { Entry, StoreProvider } from '../../data/store.ts';
import type { View } from '../views.ts';

interface ChangeSource {
  date: string;
  by: string;
  reason: string | null;
  seq?: number;
  importId?: number;
}

interface Change {
  item: string;
  name: string;
  from: string;
  to: string | null;
  cloudToCheck?: [boolean, boolean];
  sources: ChangeSource[];
}

const dateText = (iso: string) => `${Number(iso.slice(5, 7))} 月 ${Number(iso.slice(8, 10))} 日`;

function dateRange(from: string, to: string) {
  if (from === to) return dateText(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${dateText(from).slice(0, -2)}～${Number(to.slice(8, 10))} 日`
    : `${dateText(from)}～${dateText(to)}`;
}

export async function queueSummary(view: View, store: StoreProvider) {
  let start = view.today;
  for (let day = 0; day < 6; day++) start = previousCivilDay(start);
  const query = { sinceTime: `${start}T00:00:00+08:00`, untilTime: `${view.today}T23:59:59+08:00` };
  const [entries, imports] = await Promise.all([store.listEntries(query), store.listImports(query)]);
  const version = view.state.version;
  const writes = entries.filter((entry) => entry.seq <= version && entry.importId === null);
  const events = [
    ...writes.map((entry) => ({
      order: entry.seq, batch: JSON.stringify([entry.at, entry.by, entry.baseVersion]),
      effect: entry.effect, target: entry.target.id,
      source: { date: entry.at.slice(0, 10), by: entry.byName, reason: entry.reason ?? null, seq: entry.seq } satisfies ChangeSource,
    })),
    ...imports.filter((batch) => batch.lastSeq != null && batch.lastSeq <= version).map((batch) => ({
      order: batch.lastSeq!, batch: `导入 ${batch.id}`, effect: batch.effect, target: undefined,
      source: { date: batch.at.slice(0, 10), by: batch.byName, reason: batch.reason, importId: batch.id } satisfies ChangeSource,
    })),
  ].sort((a, b) => a.order - b.order);
  const grouped = new Map<string, { from: string; fromCloud?: boolean; sources: ChangeSource[];
    last: string; lastTargetsItem: boolean }>();
  const itemName = (id: string) => view.state.items.get(id)?.value.name ?? id;
  for (const event of events) {
    const changes = (event.effect?.itemTrains ?? []) as Impact['itemTrains'];
    for (const change of changes) {
      const { item, from, cloudToCheck } = change;
      let group = grouped.get(item);
      if (!group) {
        if (!from) continue;
        group = { from, sources: [], last: '', lastTargetsItem: false };
        grouped.set(item, group);
      }
      if (group.fromCloud === undefined && cloudToCheck) group.fromCloud = cloudToCheck[0];
      // All entries from a compound write carry the same effect. Prefer the entry for this item.
      const key = JSON.stringify([event.batch, change]);
      const targetsItem = event.target === item;
      if (group.last === key) {
        if (targetsItem && !group.lastTargetsItem) group.sources[group.sources.length - 1] = event.source;
        group.lastTargetsItem ||= targetsItem;
      } else {
        group.sources.push(event.source);
        group.last = key;
        group.lastTargetsItem = targetsItem;
      }
    }
  }
  const changes = [...grouped].flatMap(([item, group]): Change[] => {
    const forecast = view.capacity.forecasts.get(item);
    const to = (view.pooled ? view.pooled.items.get(item)?.train : forecast?.train) ?? null;
    const cloud = forecast?.cloudToCheck ?? false;
    const cloudChanged = group.fromCloud !== undefined && group.fromCloud !== cloud;
    return group.from === to && !cloudChanged ? [] : [{
      item, name: itemName(item), from: group.from, to, sources: group.sources,
      ...(cloudChanged ? { cloudToCheck: [group.fromCloud!, cloud] } : {}),
    }];
  });

  const today = writes.filter((entry) => entry.at.startsWith(view.today));
  const histories = new Map<string, Promise<Entry[]>>();
  const conclusions = (await Promise.all(today.map(async (entry): Promise<string | undefined> => {
    const { kind, payload, reason, target: { id } } = entry;
    if (kind === 'item.reject' || kind === 'item.status' && Array.isArray(payload.status) && payload.status[1] === '退回') {
      return `${itemName(id)}：退回产品补充${reason ? `，${reason}` : ''}`;
    }
    if (kind === 'buffer.use') {
      return `动用预留人手：${view.state.pools.get(String(payload.poolId))?.value.name ?? payload.pool ?? '开发'} ${dateRange(String(payload.from), String(payload.to))} ${payload.people} 人${reason ? `，${reason}` : ''}`;
    }
    if (kind !== 'item.accept') return undefined;
    let history = histories.get(id);
    if (!history) {
      history = store.listEntries({ target: entry.target, untilTime: query.untilTime });
      histories.set(id, history);
    }
    const previous = replay((await history).filter((old) => old.seq < entry.seq)).items.get(id)?.value;
    const label = payload.insertItemId ? '让路' : previous?.decision === '已接纳' || previous?.status === '已接纳' ? '重新确认排期' : '确认排期';
    const oldTrain = label !== '确认排期' ? previous?.committedTrain : undefined;
    const fields = readChanges(payload);
    const nextTrain = Object.hasOwn(fields, 'committedTrain') ? fields.committedTrain : previous?.committedTrain;
    const promise = oldTrain && oldTrain !== nextTrain ? `${oldTrain} → ${nextTrain ?? '不随火车'}` : nextTrain;
    return `${itemName(id)}：${label}${promise ? `，承诺 ${promise}` : ''}${fields.preconditions ? '，前提见答复' : ''}`;
  }))).filter((line) => line !== undefined);
  return { changes, conclusions };
}

