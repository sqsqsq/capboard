import { changes } from '../data/replay.ts';
import type { DefaultFrom, Entry, ImportRecord, TrainConfirmPayload } from '../data/store.ts';
import { trainParamDefaults, type CalendarConfig, type CalendarResult } from './calendar.ts';
import type { DateString, Sourced, TrainParam } from './model.ts';

/** 日历确认的两组（7.20 节）：发布计划 4 级，测试和修问题的人天 3 级。备注不在任何一组里。 */
export type ConfirmGroup = 'plan' | 'test';
export const groupFields: Record<ConfirmGroup, readonly string[]> = {
  plan: ['releaseDate', 'crowdDays', 'cloudAheadDays', 'depart'],
  test: ['fullTestDays', 'fullTestPersonDays', 'fullTestShares', 'devFixPersonDays', 'devFixShares'],
};
export const groupOf = (field: string): ConfirmGroup | undefined =>
  groupFields.plan.includes(field) ? 'plan' : groupFields.test.includes(field) ? 'test' : undefined;
export const fieldNames: Record<string, string> = {
  releaseDate: '发布日', crowdDays: '众测天数', cloudAheadDays: '云侧提前天数', depart: '是否发车', fullTestDays: '全量测试天数',
  fullTestPersonDays: '全量测试人天', fullTestShares: '各测试组分担的全量测试', devFixPersonDays: '开发修问题人天', devFixShares: '开发修问题分摊', note: '备注',
};

/** 班次年度：班次号的前两位，27.04 → 2027（7.20 节）。不是“年.月”的班次不属于任何年度。 */
export function trainYear(train: string): number | undefined {
  const match = /^(\d{2}|\d{4})\.(0[1-9]|1[0-2])$/.exec(train);
  return match ? Number(match[1].length === 2 ? `20${match[1]}` : match[1]) : undefined;
}
export const confirmKey = (year: number | string, group: ConfirmGroup | string) => `${year}:${group}`;

/** 清空：null、空串、空对象（网页清空分摊写的 {}），同网页的 setsField。 */
const empty = (value: unknown) => value == null || value === ''
  || (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value as object).length);

type Cell = { value: unknown; from: DefaultFrom | number } | null;

/** 确认时这几班这一组每一格的值和来源（6.12 节）：有覆盖值的记值和写它的那条记录的 seq；没有的记默认值和来源；
 *  没有默认值的（开发修问题人天、分摊）记 null。单位同存储（同 train.param，人天按 scale；是否发车记“是”“否”）。 */
export function confirmValues(config: CalendarConfig, params: ReadonlyMap<string, Sourced<TrainParam>>,
  trains: readonly string[], group: ConfirmGroup, scale = 1): TrainConfirmPayload['values'] {
  return Object.fromEntries(trains.map((train) => {
    const sourced = params.get(train);
    const defaults = trainParamDefaults(config, train, groupFields[group], scale);
    return [train, Object.fromEntries(groupFields[group].map((field) => {
      const value = (sourced?.value as Record<string, unknown> | undefined)?.[field];
      const cell: Cell = empty(value) ? defaults[field] : { value, from: sourced!.fieldSources[field]?.seq ?? sourced!.sourceRef.seq };
      return [field, cell];
    }))];
  }));
}

/** 每个年度每一组最新的一条确认（7.20 节：再确认以最新一条为准）。 */
export function latestConfirmations(entries: readonly Entry[]): Map<string, Entry> {
  const latest = new Map<string, Entry>();
  for (const entry of entries) if (entry.kind === 'train.confirm') latest.set(confirmKey(entry.target.id, String(entry.payload.group)), entry);
  return latest;
}

const paramFields = (entry: Entry) => Object.keys(entry.payload).filter((field) => field !== 'defaults' && field !== 'train');

/** GET /calendar 新加的字段（7.20 节，8.2 节）：按 seq 重放到今天（回看时到那天）逐格算来源、确认状态，不存。
 *  entries、imports 是到 today 那天结束的写入；trainParams 是同一天的重放结果。 */
export function calendarDetails(config: CalendarConfig, calendar: CalendarResult, trainParams: ReadonlyMap<string, Sourced<TrainParam>>,
  entries: readonly Entry[], imports: readonly ImportRecord[], today: DateString, scale = 1) {
  const revoked = new Set(entries.filter((entry) => entry.kind === 'entry.revoke').map((entry) => entry.payload.seq));
  const live = [...entries].filter((entry) => !revoked.has(entry.seq)).sort((a, b) => a.seq - b.seq);
  const from = config.from ?? 'builtin';
  const writes = new Map<string, Entry[]>();
  for (const entry of live) if (entry.kind === 'train.param') for (const field of paramFields(entry)) {
    const key = `${entry.target.id}/${field}`;
    writes.set(key, [...writes.get(key) ?? [], entry]);
  }
  const confirms = latestConfirmations(live);
  const confirmOf = (train: string, field: string) => {
    const year = trainYear(train);
    const group = groupOf(field);
    return year && group ? confirms.get(confirmKey(year, group)) : undefined;
  };
  const trains = calendar.trains.map((train) => ({ ...train, source: Object.fromEntries([...groupFields.plan, ...groupFields.test, 'note'].map((field) => {
    const last = writes.get(`${train.train}/${field}`)?.at(-1);
    if (!last) return [field, { kind: from }];
    const confirm = confirmOf(train.train, field);
    const after = confirm && last.seq > confirm.seq ? { afterConfirm: true } : {};
    const who = { by: last.by, byName: last.byName, at: last.at };
    if (empty(changes(last.payload)[field])) return [field, { kind: from, cleared: who, ...after }];
    return [field, { kind: last.importId == null ? 'manual' : 'import', seq: last.seq,
      ...(last.importId == null ? {} : { importId: last.importId, importRow: last.importRow }), ...who, ...after }];
  })) }));
  const years = [...new Set(calendar.trains.flatMap((train) => trainYear(train.train) ?? []))].sort();
  const confirmations = years.flatMap((year) => (['plan', 'test'] as const).map((group) => {
    const confirm = confirms.get(confirmKey(year, group));
    if (!confirm) return { year, group, status: '未确认' as const };
    const yearTrains = calendar.trains.map(({ train }) => train).filter((train) => trainYear(train) === year);
    const changed = new Set(yearTrains.flatMap((train) => groupFields[group]
      .filter((field) => writes.get(`${train}/${field}`)?.some((entry) => entry.seq > confirm.seq)).map((field) => `${train}/${field}`)));
    const recorded = (confirm.payload as unknown as TrainConfirmPayload).values;
    const now = confirmValues(config, trainParams, yearTrains, group, scale);
    // 默认值变了的格子：没有覆盖值、确认时记的也是默认值，现在的默认值和确认时不同（换了日历文件），不算进 N
    const defaultsChanged = yearTrains.flatMap((train) => groupFields[group].flatMap((field) => {
      const was = recorded[train]?.[field];
      const current = now[train]?.[field];
      return !changed.has(`${train}/${field}`) && was && current && typeof was.from === 'string' && typeof current.from === 'string'
        && JSON.stringify(was.value) !== JSON.stringify(current.value)
        ? [{ train, field, before: was.value, beforeFrom: was.from, after: current.value, from: current.from }] : [];
    }));
    return { year, group, status: '已确认' as const, seq: confirm.seq, by: confirm.by, byName: confirm.byName, at: confirm.at,
      changedCount: changed.size, defaultsChanged };
  }));
  const batch = imports.at(-1);
  const lastImport = batch ? { id: batch.id, at: batch.at, by: batch.by, byName: batch.byName,
    trainParams: live.filter((entry) => entry.importId === batch.id && entry.kind === 'train.param')
      .map((entry) => ({ train: entry.target.id, fields: paramFields(entry) })) } : null;
  const { releaseDay, crowdDays, cloudAheadDays, fullTestDays, fullTestPersonDays } = config.defaults;
  return {
    trains,
    calendarSource: { from, range: config.range, scheduleFrom: config.scheduleFrom, basis: config.source },
    defaults: { from, releaseDay, crowdDays, cloudAheadDays, fullTestDays, fullTestPersonDays, devFixPersonDays: null, noDepartTrains: config.noDepartTrains },
    confirmations, lastImport, endsInDays: daysBetween(today, config.range.to),
  };
}

/** 两个日子相差的日历天数（to − from）。 */
export function daysBetween(from: DateString, to: DateString): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** 未确认的标记（7.20 节，D-174）：这一天这个池的数里有全量测试人天的分摊，而那一班所在年度测试那组没确认。
 *  daily 是 poolCapacity 的每天每池（sources 里全量测试的来源 id 是“{班次}-全量测试”），confirmations 是重放记下的最新确认。 */
export function fullTestMark(daily: ReadonlyMap<DateString, { sources?: Record<string, { id: string; amount: number }[]> }>,
  confirmations: ReadonlyMap<string, unknown>) {
  return (date: DateString, poolId: string) => (daily.get(date)?.sources?.[poolId] ?? []).some(({ id, amount }) => {
    const year = trainYear(/^(.+)-全量测试$/.exec(id)?.[1] ?? '');
    return !!amount && !!year && !confirmations.has(confirmKey(year, 'test'));
  });
}
