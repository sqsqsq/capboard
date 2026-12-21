import { predecessors } from '../core/assignment-forecast.ts';
import { day, daySpan, type Data } from './v2-view.ts';
import { overloadSpans, spaced } from '../core/wording.ts';

/** 换人入口只允许按名单算、已分配且还没做完的非配合测试任务。 */
export function canSwap(row: Data, pool: Data | undefined): boolean {
  return !!row.confirmed && !row.forecast?.finished && !row.actualFinish && !row.finished && !row.cancelledOn
    && row.phase !== '配合测试' && pool?.source === '按成员' && !!row.named?.length;
}

export function swapSupports(item: Data, row: Data, oldPerson: string, newPerson?: string): Data[] {
  const tasks = item.assignments ?? [];
  return tasks.filter((support: Data) => support.phase === '配合测试' && support.confirmed && !support.cancelledOn && !support.forecast?.finished
    && support.poolId === row.poolId && support.named?.includes(oldPerson) && (!newPerson || !support.named.includes(newPerson))
    && (support.supportFor ? support.supportFor === row.id : tasks.some((test: Data) => support.follows?.includes(test.id) && predecessors(test as any, tasks).includes(row.id))));
}

export function swapPayload(row: Data, oldPerson: string, newPerson: string, supports: Data[] = [], remaining?: number) {
  const changed = (task: Data) => ({ id: task.id, named: task.named.map((id: string) => id === oldPerson ? newPerson : id),
    ...(task.owner === oldPerson ? { owner: newPerson } : {}) });
  return { assignments: [{ ...changed(row), ...(remaining == null ? {} : { remaining }) }, ...supports.map(changed)] };
}

export async function previewSwap(post: (path: string, body: Data) => Promise<Data>, path: string, body: Data) {
  try {
    return { value: await post(`${path}?preview=true`, body), force: false };
  } catch (failure) {
    if ((failure as Data).status !== 422) throw failure;
    try { return { value: await post(`${path}/force?preview=true`, body), force: true }; }
    catch (forced) { throw (forced as Data).status === 409 ? forced : failure; }
  }
}

export function swapNeedsReason(preview: { force?: boolean; value?: Data } | undefined, item: string) {
  return !!preview?.force || !!preview?.value?.impact?.itemTrains?.some((change: Data) => change.item === item);
}

export function selectedSwapSupports(supports: Data[], person: string | undefined, selected: string[] | undefined): Data[] {
  const available = supports.filter((support) => !person || !support.named?.includes(person));
  return available.filter((support) => selected == null ? available.length === 1 : selected.includes(support.id));
}

type Placement = { row: Data; dates: string[] };
const pctAt = (day: Data, person: string) => day.persons?.[person]?.occ?.reduce((sum: number, row: Data) => sum + row.pct, 0) ?? 0;

/** 同一套占用算法供候选人和已返回的预览使用。 */
export function projectedPct(day: Data, person: string, placements: Placement[]) {
  const ids = new Set(placements.map(({ row }) => row.id));
  const retained = (day.persons?.[person]?.occ ?? []).filter((entry: Data) => !ids.has(entry.src)).reduce((sum: number, entry: Data) => sum + entry.pct, 0);
  return retained + placements.filter(({ row, dates }) => row.named?.includes(person) && dates.includes(day.date)).reduce((sum, { row }) => sum + row.pct, 0);
}

export function candidates(row: Data, oldPerson: string, people: Data[], capacity: Data, dates: ReadonlyMap<string, string[]>, supports: Data[], today: string, selected?: string[], carried: Placement[] = []) {
  return people.filter((person) => person.poolId === row.poolId && !row.named?.includes(person.id) && person.id !== oldPerson && (!person.leaveDate || person.leaveDate >= today)).map((person, index) => {
    const edits = [row, ...selectedSwapSupports(supports, person.id, selected)];
    const placements = [...edits.map((task) => ({ row: { ...task, named: task.named.map((id: string) => id === oldPerson ? person.id : id) }, dates: dates.get(task.id) ?? task.forecast?.days ?? [] })), ...carried];
    const when = new Set(placements.filter(({ row }) => row.named?.includes(person.id)).flatMap(({ dates }) => dates).filter((date) => date >= today));
    const free = [...when].map((date) => {
      const day = (capacity.days ?? []).find((one: Data) => one.date === date);
      if (!day) return -100;
      const cap = day.persons?.[person.id];
      return (cap?.poolId === row.poolId ? cap.cap : 0) - projectedPct(day, person.id, placements);
    });
    const remaining = free.length ? Math.min(...free) : -100;
    const available = Math.min(...[...when].map((date) => {
      const day = capacity.days?.find((one: Data) => one.date === date);
      return day?.persons?.[person.id]?.poolId === row.poolId ? day.persons[person.id].cap - pctAt(day, person.id) : 0;
    }));
    return { person, remaining, available: Number.isFinite(available) ? available : 0, feasible: remaining >= 0, index };
  }).sort((a, b) => b.remaining - a.remaining || a.index - b.index);
}

export function previewPlacements(preview: Data): Placement[] {
  const rows = new Map<string, Data>((preview.item?.assignments ?? []).map((row: Data) => [row.id, row]));
  return (preview.trial?.assignments ?? []).flatMap((entry: Data) => {
    const row = rows.get(entry.id);
    return row ? [{ row, dates: entry.dates ?? [] }] : [];
  });
}

export function personChanges(capacity: Data, person: Data, preview: Data, today: string, workdays: readonly string[]) {
  const placements = previewPlacements(preview);
  const ids = new Set(placements.map(({ row }) => row.id));
  const spans: { from: string; to: string; before: number; after: number; cap: number }[] = [];
  for (const day of capacity.days ?? []) {
    if (day.date < today) continue;
    const occupied = day.persons?.[person.id]?.occ ?? [];
    if (!occupied.some((one: Data) => ids.has(one.src)) && !placements.some(({ row, dates }) => row.named?.includes(person.id) && dates.includes(day.date))) continue;
    const before = pctAt(day, person.id), after = projectedPct(day, person.id, placements), cap = day.persons?.[person.id]?.cap ?? 0;
    const last = spans.at(-1);
    if (last && last.before === before && last.after === after && last.cap === cap && workdays.indexOf(day.date) === workdays.indexOf(last.to) + 1) last.to = day.date;
    else spans.push({ from: day.date, to: day.date, before, after, cap });
  }
  return spans;
}

export function swapPreviewLines(capacity: Data, before: Data, next: Data, item: Data, row: Data, preview: Data, today: string, workdays: readonly string[]) {
  const line = (person: Data) => `${person.name}：${personChanges(capacity, person, preview, today, workdays).map((span) => `${daySpan(span.from, span.to)}${span.from !== span.to ? '每天' : ''} ${span.before}% → ${span.after}%${span.after > span.cap ? `，超出 ${span.after - span.cap}%` : span.before > span.cap ? '，不再超出' : ''}`).join('；')}。`;
  const task = previewPlacements(preview).find((placement) => placement.row.id === row.id);
  const from = row.forecast?.to;
  const to = task?.dates.at(-1);
  const finish = from === to ? `还是 ${day(to)}做完` : `${day(from)} → ${day(to)}做完`;
  const change = preview.impact?.itemTrains?.find((entry: Data) => entry.item === item.id);
  const train = item.withTrain === false ? '不随火车'
    : change ? `预计 ${change.from ?? '未定'} → ${change.to ?? '未定'}` : `预计 ${item.train ?? '未定'}，不变`;
  const previous = workdays.findLast((date) => date < today);
  const history = row.actualStart && previous && row.actualStart <= previous ? `到 ${day(previous)}为止的还算${before.name}。` : '';
  const detail = `这条任务：${finish}，${train}。${history}`;
  const notices = (preview.notices ?? []).map((note: Data) => note.to.name);
  return { lines: [line(before), line(next), detail, `会通知${notices.length ? notices.join('、') : '0 人'}。`],
    overloads: overloadSpans((preview.impact?.newOverloads ?? []).filter((issue: Data) => issue.person !== before.id && issue.person !== next.id), workdays) };
}

export function swapReceipt(item: Data, row: Data, before: Data, next: Data, preview: Data, capacity: Data, today: string, workdays: readonly string[], force = false) {
  const spans = personChanges(capacity, before, preview, today, workdays);
  const changed = spans[0];
  const nextSpan = personChanges(capacity, next, preview, today, workdays).find((one) => one.after > one.cap);
  const start = row.actualStart ? today : previewPlacements(preview).find((placement) => placement.row.id === row.id)?.dates[0] ?? row.forecast?.from;
  const text = `已把${spaced(item.name, '的')}${row.phase}从${spaced(before.name, '换成')}${next.name}，${day(start)}起。${changed ? `${before.name} 这几天 ${changed.before}% → ${changed.after}%。` : ''}`
    + (force && nextSpan ? `超额安排，${next.name} 在 ${daySpan(nextSpan.from, nextSpan.to)}已排 ${nextSpan.after}%。` : '');
  return { text, notice: `通知了 ${preview.notices?.length ?? 0} 人` };
}
