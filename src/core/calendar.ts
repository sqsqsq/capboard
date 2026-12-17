import type { TrainParamDefaults } from '../data/store.ts';
import type { DateString, SourceRef, Sourced, TrainParam } from './model.ts';

export interface CalendarConfig {
  source: string;
  range: { from: DateString; to: DateString };
  defaults: { releaseDay: number; crowdDays: number; fullTestDays: number; cloudAheadDays: number; fullTestPersonDays: number };
  holidays: { name: string; from: DateString; to: DateString }[];
  workWeekends: DateString[];
  trainYears: number[];
  noDepartTrains: string[];
  scheduleFrom: DateString;
  /** 默认值从哪来：配了 calendar.file 的是 file，内置的是 builtin（readConfig 填；没填按 builtin，7.20 节）。 */
  from?: 'builtin' | 'file';
}

export const OUTSIDE_CALENDAR = '超出日历范围';

const pad = (value: number) => String(value).padStart(2, '0');
const monthDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const weekdayOffsets = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];

function daysInMonth(year: number, month: number): number {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return month === 2 && leap ? 29 : monthDays[month - 1];
}

export function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split('-').map(Number);
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function nextCivilDay(date: DateString): DateString {
  const [year, month, day] = date.split('-').map(Number);
  if (day < daysInMonth(year, month)) return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day + 1)}`;
  return month < 12 ? `${String(year).padStart(4, '0')}-${pad(month + 1)}-01` : `${String(year + 1).padStart(4, '0')}-01-01`;
}

export function previousCivilDay(date: DateString): DateString {
  const [year, month, day] = date.split('-').map(Number);
  const y = day === 1 && month === 1 ? year - 1 : year;
  const m = day > 1 ? month : month === 1 ? 12 : month - 1;
  const d = day > 1 ? day - 1 : daysInMonth(y, m);
  return `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
}

function weekday(date: DateString): number {
  let [year, month, day] = date.split('-').map(Number);
  if (month < 3) year -= 1;
  return (year + Math.floor(year / 4) - Math.floor(year / 100) + Math.floor(year / 400) + weekdayOffsets[month - 1] + day) % 7;
}

function lowerBound(days: readonly DateString[], date: DateString): number {
  let first = 0;
  let end = days.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (days[middle] < date) first = middle + 1;
    else end = middle;
  }
  return first;
}

export class Workdays {
  readonly days: readonly DateString[];
  readonly range: CalendarConfig['range'];
  private readonly indexes: ReadonlyMap<DateString, number>;

  constructor(config: CalendarConfig) {
    this.range = config.range;
    const { from, to } = this.range;
    if (!validDate(from) || !validDate(to) || from > to) throw new Error('日历的起止日期无效');
    const weekends = new Set(config.workWeekends);
    const days: DateString[] = [];
    for (let date = from; date <= to; date = nextCivilDay(date)) {
      const dow = weekday(date);
      const holiday = config.holidays.some((entry) => entry.from <= date && date <= entry.to);
      if (weekends.has(date) || (dow >= 1 && dow <= 5 && !holiday)) days.push(date);
      if (date === to) break;
    }
    this.days = days;
    this.indexes = new Map(days.map((date, index) => [date, index]));
  }

  contains(date: DateString): boolean {
    return this.range.from <= date && date <= this.range.to;
  }

  idx(date: DateString): number {
    return this.indexes.get(date) ?? -1;
  }

  atOrAfter(date: DateString): DateString | undefined {
    return this.contains(date) ? this.days[lowerBound(this.days, date)] : undefined;
  }

  atOrBefore(date: DateString): DateString | undefined {
    if (!this.contains(date)) return undefined;
    const index = lowerBound(this.days, date);
    return this.days[this.days[index] === date ? index : index - 1];
  }

  next(date: DateString): DateString | undefined {
    return this.atOrAfter(nextCivilDay(date));
  }

  nth(start: DateString, count: number): DateString | undefined {
    const index = this.idx(start);
    return index < 0 || count < 1 ? undefined : this.days[index + count - 1];
  }

  span(start: DateString, count: number): DateString[] | undefined {
    const index = this.idx(start);
    if (index < 0 || count < 0 || index + count > this.days.length) return undefined;
    return this.days.slice(index, index + count);
  }

  between(from: DateString, to: DateString): DateString[] {
    if (from > to) return [];
    const start = lowerBound(this.days, from);
    const end = lowerBound(this.days, to);
    return this.days.slice(start, this.days[end] === to ? end + 1 : end);
  }
}

interface TrainBase {
  train: string;
  depart: boolean;
  params: {
    crowdDays: number;
    fullTestDays: number;
    cloudAheadDays: number;
    fullTestPersonDays: number;
    devFixPersonDays?: number;
    note?: string;
  };
  sources: Record<string, SourceRef>;
}

export interface DatedTrain extends TrainBase {
  release: DateString;
  crowd: DateString;
  seal: DateString;
  cloudSeal: DateString;
  cloudCrowd: DateString;
  cloudRelease: DateString;
  fullTestDays: DateString[];
  fullTestSeats: number;
  devFixDays: DateString[];
}

export type Train = DatedTrain | (TrainBase & { problem: string });

export interface CalendarResult {
  workdays: Workdays;
  trains: Train[];
  problems: { train: string; message: string }[];
  scheduleFrom: DateString;
}

function defaultRelease(config: CalendarConfig, train: string): DateString | undefined {
  const match = /^(\d{2}|\d{4})\.(0[1-9]|1[0-2])$/.exec(train);
  if (!match) return undefined;
  const year = match[1].length === 2 ? `20${match[1]}` : match[1];
  return `${year}-${match[2]}-${pad(config.defaults.releaseDay)}`;
}

/** `train.param` 的 `defaults`（6.12 节）：fields 里每个字段写入时的默认值和来源，单位同存的覆盖值（scale 同 calculateCalendar）；
 *  没有默认值的（开发修问题人天、分摊、备注）记 null。 */
export function trainParamDefaults(config: CalendarConfig, train: string, fields: readonly string[], scale = 1) {
  const nominal = defaultRelease(config, train);
  const { crowdDays, fullTestDays, cloudAheadDays, fullTestPersonDays } = config.defaults;
  const values: Record<string, unknown> = {
    releaseDate: nominal && new Workdays(config).atOrBefore(nominal), crowdDays, fullTestDays, cloudAheadDays,
    fullTestPersonDays: scale === 1 ? fullTestPersonDays : Math.round(fullTestPersonDays * scale),
    depart: config.noDepartTrains.includes(train) ? '否' : '是',
  };
  const from = config.from ?? 'builtin';
  return Object.fromEntries(fields.filter((field) => field !== 'train')
    .map((field) => [field, values[field] == null ? null : { value: values[field], from }])) as TrainParamDefaults;
}

function calculateTrain(config: CalendarConfig, wd: Workdays, key: string, source: Sourced<TrainParam> | undefined, scale: number): Train {
  const overrides = source?.value;
  const params = {
    crowdDays: overrides?.crowdDays ?? config.defaults.crowdDays,
    fullTestDays: overrides?.fullTestDays ?? config.defaults.fullTestDays,
    cloudAheadDays: overrides?.cloudAheadDays ?? config.defaults.cloudAheadDays,
    fullTestPersonDays: overrides?.fullTestPersonDays == null ? config.defaults.fullTestPersonDays : overrides.fullTestPersonDays / scale,
    devFixPersonDays: overrides?.devFixPersonDays == null ? undefined : overrides.devFixPersonDays / scale,
    note: overrides?.note,
  };
  const base = {
    train: key,
    depart: overrides?.depart ? overrides.depart === '是' : !config.noDepartTrains.includes(key),
    params,
    sources: source?.fieldSources ?? {},
  };
  const { crowdDays, fullTestDays, cloudAheadDays, fullTestPersonDays, devFixPersonDays } = params;
  if ([crowdDays, fullTestDays, cloudAheadDays].some((n) => !Number.isInteger(n) || n < 1)) {
    return { ...base, problem: '天数必须是正整数' };
  }
  if ([fullTestPersonDays, devFixPersonDays ?? 0].some((n) => !Number.isFinite(n) || n < 0)) {
    return { ...base, problem: '总人天不能小于 0' };
  }
  const nominalRelease = defaultRelease(config, key);
  if (!nominalRelease && !overrides?.releaseDate) return { ...base, problem: '版本号不是“年.月”，请填发布日' };
  const release = overrides?.releaseDate ?? wd.atOrBefore(nominalRelease!);
  if (release && wd.contains(release) && wd.idx(release) < 0) {
    return { ...base, problem: '发布日必须是工作日' };
  }
  const releaseIndex = release ? wd.idx(release) : -1;
  const crowdIndex = releaseIndex - crowdDays;
  const testIndex = crowdIndex - fullTestDays;
  const sealIndex = testIndex - 1;
  const cloudSeal = wd.days[sealIndex - cloudAheadDays];
  if (!release || !cloudSeal) return { ...base, problem: `日历范围不够（到 ${wd.range.to}）` };
  return {
    ...base, release, cloudSeal, crowd: wd.days[crowdIndex], seal: wd.days[sealIndex],
    cloudCrowd: wd.days[crowdIndex - cloudAheadDays], cloudRelease: wd.days[releaseIndex - cloudAheadDays],
    fullTestDays: wd.days.slice(testIndex, crowdIndex),
    fullTestSeats: Math.ceil(fullTestPersonDays / fullTestDays),
    devFixDays: wd.days.slice(testIndex, releaseIndex),
  };
}

export function calculateCalendar(config: CalendarConfig, params: ReadonlyMap<string, Sourced<TrainParam>> = new Map(), scale = 1): CalendarResult {
  const workdays = new Workdays(config);
  const keys = new Set(config.trainYears.flatMap((year) =>
    Array.from({ length: 12 }, (_, i) => `${pad(year % 100)}.${pad(i + 1)}`)));
  for (const train of params.keys()) keys.add(train);
  const nominal = (key: string) => defaultRelease(config, key) ?? params.get(key)?.value.releaseDate ?? '';
  const trains = [...keys].sort((a, b) => nominal(a).localeCompare(nominal(b)) || a.localeCompare(b))
    .map((key) => calculateTrain(config, workdays, key, params.get(key), scale));
  const problems = trains.flatMap((train) => 'problem' in train ? [{ train: train.train, message: train.problem }] : []);
  const dated = trains.filter((train): train is DatedTrain => !('problem' in train));
  const fields = ['seal', 'cloudSeal', 'crowd', 'cloudCrowd', 'release', 'cloudRelease'] as const;
  for (let i = 1; i < dated.length; i++) {
    const previous = dated[i - 1];
    const current = dated[i];
    if (fields.some((field) => previous[field] > current[field])) {
      problems.push({ train: current.train, message: `${previous.train} 和 ${current.train} 的班次日期交叉` });
    }
  }
  return { workdays, trains, scheduleFrom: config.scheduleFrom, problems };
}

export function departingTrains(calendar: CalendarResult): DatedTrain[] {
  return calendar.trains.filter((train): train is DatedTrain => train.depart && !('problem' in train));
}

export function trainWindows(calendar: CalendarResult, today: DateString): { train: DatedTrain; days: DateString[] }[] {
  return departingTrains(calendar).filter((train) => train.seal >= today).map((train, index, future) => {
    const from = index === 0
      ? (today < calendar.scheduleFrom ? calendar.scheduleFrom : today)
      : nextCivilDay(future[index - 1].seal);
    return { train, days: calendar.workdays.between(from, train.seal) };
  });
}
