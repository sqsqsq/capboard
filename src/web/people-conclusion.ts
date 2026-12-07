export type PeoplePool = '开发' | '测试';
export const peoplePools = ['开发', '测试'] as const;

export interface ConclusionOccupation {
  sourceId: string;
  name: string;
  start: string;
  person?: string;
  seats?: number;
  perDay?: number;
  trialId?: string;
}

export interface ConclusionDay {
  date: string;
  pool: PeoplePool;
  free: number;
  occupations: ConclusionOccupation[];
}

export function peopleDate(date: string) {
  return `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`;
}

export function peopleDateSpan(from: string, to: string) {
  if (from === to) return peopleDate(from);
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${peopleDate(from).slice(0, -2)}～${Number(to.slice(8, 10))} 日`
    : `${peopleDate(from)}～${peopleDate(to)}`;
}

function firstRun(days: ConclusionDay[], match: (day: ConclusionDay) => boolean) {
  const index = days.findIndex(match);
  if (index < 0) return [];
  const next = days.findIndex((day, i) => i > index && !match(day));
  return days.slice(index, next < 0 ? undefined : next);
}

function critical(days: ConclusionDay[]) {
  const shortage = firstRun(days, (day) => day.free < 0);
  return shortage.length ? shortage : firstRun(days, (day) => day.free === 0);
}

function reasonFor(day: ConclusionDay) {
  const work = new Map<string, { start: string; people: number; name: string; trialId?: string }>();
  for (const row of day.occupations) {
    const id = row.trialId ?? row.sourceId;
    const item = work.get(id) ?? { start: row.start, people: 0, name: row.name, trialId: row.trialId };
    item.people += row.seats ?? row.perDay ?? (row.person ? 1 : 0);
    if (row.start > item.start) item.start = row.start;
    work.set(id, item);
  }
  return [...work.values()].sort((a, b) => b.start.localeCompare(a.start) || b.people - a.people)[0];
}

export function peopleConclusion(days: ConclusionDay[], overlay: boolean, overloads: number) {
  const prefix = overlay ? '算上试算，' : '';
  const pools = peoplePools.map((pool) => {
    const rows = days.filter((day) => day.pool === pool).sort((a, b) => a.date.localeCompare(b.date));
    const minimum = rows.length ? Math.min(...rows.map((day) => day.free)) : 0;
    return { pool, minimum, run: critical(rows) };
  });
  const sorted = [...pools].filter(({ run }) => run.length).sort((a, b) =>
    Number(b.minimum < 0) - Number(a.minimum < 0) || a.run[0].date.localeCompare(b.run[0].date));
  const main = sorted[0];
  if (!days.length) return { prefix, heading: '这段日期没有工作日', result: '', tone: '', detail: '', overloads };
  if (!main) return { prefix, heading: '人手够：', result: `开发每天至少空 ${pools[0].minimum} 人，测试至少空 ${pools[1].minimum} 人`, tone: '', detail: '', overloads };
  const dates = (run: ConclusionDay[]) => peopleDateSpan(run[0].date, run.at(-1)!.date);
  const fewest = (run: ConclusionDay[]) => -Math.min(...run.map((day) => day.free));
  const shortage = main.minimum < 0;
  const reason = reasonFor(main.run[0]);
  const other = pools.find(({ pool }) => pool !== main.pool)!;
  const lead = reason ? `${main.run.length === 1 ? '那天' : `那 ${main.run.length} 天`} ${reason.name}${reason.trialId ? '（试算）' : ''}占 ${reason.people} 人。` : '';
  const context = other.run.length ? `${other.pool} ${dates(other.run)}${other.minimum < 0 ? `少 ${fewest(other.run)} 人。` : '也空 0 人。'}`
    : `${other.pool}每天至少空 ${other.minimum} 人。`;
  return { prefix, heading: `${main.pool}${shortage ? '缺人' : '最紧'}：`,
    result: `${dates(main.run)}${shortage ? `少 ${fewest(main.run)} 人` : '一个人都空不出来'}`,
    tone: shortage ? 'negative' : 'warn', detail: lead + context, overloads };
}

