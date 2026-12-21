import { dailyCapacity, type Capacity, type PoolDay } from './capacity.ts';
import { departingTrains, nextCivilDay, OUTSIDE_CALENDAR, validDate, type CalendarResult } from './calendar.ts';
import type { DateString, Pool } from './model.ts';

export interface TrialInput {
  name?: string;
  itemId?: string;
  dev: { people: number; daysEach: number };
  test: { people: number; daysEach: number };
  earliestStart?: DateString | null;
  dependency?: string | null;
  dependencyReady?: DateString | null;
  cloud?: boolean;
  cloudDoneDate?: DateString | null;
  useBuffer?: boolean;
  targetTrain?: string;
  variants?: boolean;
}

interface TrialStage {
  people: number;
  from: DateString | null;
  to: DateString | null;
  candidates: string[];
}

export interface FeasibleTrial {
  feasible: true;
  start: DateString;
  dev: TrialStage;
  test: TrialStage;
  testWait: number;
  finish: DateString;
  train: string;
  seal?: DateString;
  release?: DateString;
  margin?: number;
  latestStart?: DateString;
  occupancy: { devPersonDays: number; testPersonDays: number };
  reasons: string[];
  cloudToCheck: boolean;
  bufferUses: { from: DateString; to: DateString; people: number; pool: Pool }[];
}

export interface ImpossibleTrial {
  feasible: false;
  reasons: string[];
}

export type TrialResult = FeasibleTrial | ImpossibleTrial;

export function trialErrors(input: TrialInput): string[] {
  const errors: string[] = [];
  const values = [
    ['开发人数', input.dev.people, 1], ['每人开发天数', input.dev.daysEach, 0],
    ['测试人数', input.test.people, input.test.daysEach > 0 ? 1 : 0], ['每人测试天数', input.test.daysEach, 0],
  ] as const;
  for (const [label, value, min] of values) {
    if (!Number.isInteger(value) || value < min) errors.push(`${label}必须是大于或等于 ${min} 的整数`);
  }
  if (input.dev.daysEach === 0 && input.test.daysEach === 0) errors.push('开发和测试至少安排一天');
  for (const [label, date] of [
    ['最早可开工日期', input.earliestStart], ['依赖就绪日期', input.dependencyReady], ['云侧完成日', input.cloudDoneDate],
  ]) if (date && !validDate(date)) errors.push(`${label}不是有效日期`);
  return errors;
}

const formatDate = (date: string) => `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`;
const briefRange = (from: string, to: string) => from === to ? formatDate(from)
  : from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(5, 7))} 月 ${Number(from.slice(8, 10))}～${Number(to.slice(8, 10))} 日`
    : `${formatDate(from)}～${formatDate(to)}`;

function dependencyWarning(input: TrialInput): string | undefined {
  return input.dependency && !input.dependencyReady ? `依赖${input.dependency}的就绪日期未定` : undefined;
}

function stage(people: number, days: readonly DateString[], candidates: string[]): TrialStage {
  return { people, from: days[0] ?? null, to: days.at(-1) ?? null, candidates };
}

interface TrialSchedule {
  start: DateString;
  development: DateString[];
  testing: DateString[];
  wait: DateString[];
  candidatesDev: string[];
  candidatesTest: string[];
}

export function createTrialEngine(capacity: Capacity, calendar: CalendarResult, input: TrialInput) {
  const wd = calendar.workdays;
  const { today, people } = capacity;
  const { people: k, daysEach: d } = input.dev;
  const { daysEach: t } = input.test;
  const m = t ? input.test.people : 0;
  const trains = departingTrains(calendar);
  const stripped = input.itemId ? capacity.occupations.filter((occupation) => occupation.sourceId !== input.itemId) : capacity.occupations;
  const original = input.itemId ? dailyCapacity(people, [...capacity.daily.keys()], stripped) : capacity.daily;
  const daily = input.useBuffer
    ? dailyCapacity(people, [...capacity.daily.keys()], stripped.filter((occupation) => !occupation.buffer))
    : original;
  const byPool = {
    开发: people.filter((person) => person.pool === '开发' && (!person.leaveDate || person.leaveDate >= today)
      && (!person.joinDate || person.joinDate <= wd.range.to)).map((person) => person.name),
    测试: people.filter((person) => person.pool === '测试' && (!person.leaveDate || person.leaveDate >= today)
      && (!person.joinDate || person.joinDate <= wd.range.to)).map((person) => person.name),
  };
  const eligible = new Map<string, string[] | null>();

  function block(days: string[], pool: Pool, minimum: number): string[] | null {
    if (!days.length) return byPool[pool];
    const key = `${pool}:${minimum}:${days[0]}:${days.length}`;
    if (eligible.has(key)) return eligible.get(key)!;
    let names = byPool[pool];
    for (const date of days) {
      const view = daily.get(date)?.[pool];
      if (!view || view.free < minimum) { names = []; break; }
      const free = new Set(view.freePersons);
      names = names.filter((name) => free.has(name));
      if (names.length < minimum) break;
    }
    const result = names.length >= minimum ? names : null;
    eligible.set(key, result);
    return result;
  }

  function firstDay(earliest?: string | null): string | undefined {
    const maximum = [earliest ?? '', input.dependencyReady ?? '', today, calendar.scheduleFrom].sort().at(-1)!;
    return maximum < wd.range.from ? wd.atOrAfter(wd.range.from) : wd.atOrAfter(maximum);
  }

  function schedule(earliest: string): TrialSchedule | undefined {
    const end = wd.days.length - d - t;
    for (let startIndex = wd.idx(earliest); startIndex >= 0 && startIndex <= end; startIndex++) {
      const start = wd.days[startIndex];
      const development = wd.days.slice(startIndex, startIndex + d);
      const devNames = block(development, '开发', k);
      if (!devNames) continue;
      if (t === 0) {
        return { start, development, testing: [], wait: [], candidatesDev: devNames, candidatesTest: [] };
      }
      const earliestTest = startIndex + d;
      const lastTest = d === 0 ? earliestTest : wd.days.length - t;
      for (let next = earliestTest; next <= lastTest; next++) {
        const testing = wd.days.slice(next, next + t);
        const testNames = block(testing, '测试', m);
        if (!testNames) continue;
        const devForTest = block(testing, '开发', k);
        if (!devForTest) continue;
        const participants = new Set(devForTest);
        const candidatesDev = devNames.filter((name) => participants.has(name));
        if (candidatesDev.length < k) continue;
        return {
          start, development, testing, wait: wd.days.slice(earliestTest, next),
          candidatesDev, candidatesTest: testNames,
        };
      }
    }
    return undefined;
  }

  function destination(finish: string) {
    const end = trains.findIndex((train) => train.seal >= finish);
    const cloud = input.cloud && input.cloudDoneDate
      ? trains.findIndex((train) => train.cloudSeal >= input.cloudDoneDate!)
      : end;
    return end < 0 || cloud < 0 ? undefined : trains[Math.max(end, cloud)];
  }

  function groupedReasons(days: readonly string[], pool: Pool, required: number, prefix = ''): string[] {
    const groups: { first: string; last: string; free: number; sources: string }[] = [];
    for (const date of days) {
      const view = daily.get(date)?.[pool];
      if (!view || view.free >= required) continue;
      const names = [...new Set(view.occupations.filter((op) => op.seats || op.perDay)
        .map((op) => `${op.name}占 ${op.seats ?? op.perDay} 人`))].join('、');
      const last = groups.at(-1);
      if (last && last.free === view.free && last.sources === names && wd.next(last.last) === date) last.last = date;
      else groups.push({ first: date, last: date, free: view.free, sources: names });
    }
    return groups.map((group) => `${prefix}${briefRange(group.first, group.last)}${pool}还可安排 ${group.free} 人${group.sources ? `（${group.sources}）` : ''}`);
  }

  function bufferUsage(result: TrialSchedule): FeasibleTrial['bufferUses'] {
    if (!input.useBuffer) return [];
    const uses: FeasibleTrial['bufferUses'] = [];
    function poolUses(pool: Pool, days: readonly string[], needed: number): void {
      for (const date of days) {
        const old = original.get(date)?.[pool];
        if (!old || old.free >= needed) continue;
        const count = needed - old.free;
        const previous = uses.at(-1);
        if (previous?.pool === pool && previous.people === count && wd.next(previous.to) === date) previous.to = date;
        else uses.push({ from: date, to: date, people: count, pool });
      }
    }
    poolUses('开发', [...result.development, ...result.testing], k);
    poolUses('测试', result.testing, m);
    return uses;
  }

  function run(withLatest = true): TrialResult {
    const bad = trialErrors(input);
    if (bad.length) return { feasible: false, reasons: bad };
    for (const [pool, required] of [['开发', k], ['测试', m]] as const) {
      if (required > byPool[pool].length) {
        return { feasible: false, reasons: [`${pool}组只有 ${byPool[pool].length} 人`] };
      }
    }
    const first = firstDay(input.earliestStart);
    const result = first ? schedule(first) : undefined;
    if (!first || !result) return { feasible: false, reasons: [`到 ${wd.range.to} 还排不下`] };
    const finish = result.testing.at(-1) ?? result.development.at(-1)!;
    const train = destination(finish);
    const reasons: string[] = [];
    const withoutStaff = wd.nth(first, d + t);
    const requested = input.targetTrain ? trains.find((entry) => entry.train === input.targetTrain) : undefined;
    if (requested && (!withoutStaff || withoutStaff > requested.seal)) {
      reasons.push(`工期本身赶不上：从 ${formatDate(first)} 起不受人力限制，也要到 ${withoutStaff ? formatDate(withoutStaff) : OUTSIDE_CALENDAR} 才能完成`);
    }
    if (input.dependencyReady && input.dependencyReady > (input.earliestStart ?? today)) {
      reasons.push(`依赖就绪日期是 ${formatDate(input.dependencyReady)}，开工不能早于它`);
    }
    const warning = dependencyWarning(input);
    if (warning) reasons.push(warning);
    if (result.start > first) {
      const delayed = wd.days.slice(wd.idx(first), wd.idx(result.start));
      const reasonsWithCount = groupedReasons(delayed, '开发', k).map((reason) => `${reason}，凑不齐 ${k} 人`);
      reasons.push(...(reasonsWithCount.length ? reasonsWithCount : [`${briefRange(first, delayed.at(-1)!)}凑不齐连续空闲的人员`]));
    }
    if (result.wait.length) {
      const waitStart = wd.idx(result.wait[0]);
      const checked = wd.days.slice(waitStart, wd.idx(result.testing[0]) + t - 1);
      const causes = [...groupedReasons(checked, '测试', m), ...groupedReasons(checked, '开发', k)];
      reasons.push(causes.length ? `等测试 ${result.wait.length} 个工作日：${causes.join('；')}`
        : `等测试 ${result.wait.length} 个工作日：等到同一批开发和测试人员可以全程到位`);
    }
    let latestStart = result.start;
    if (withLatest && train) {
      for (let i = wd.idx(result.start) + 1; wd.days[i] && wd.days[i] <= train.seal; i++) {
        const alternative = schedule(wd.days[i]);
        if (!alternative) break;
        const newFinish = alternative.testing.at(-1) ?? alternative.development.at(-1)!;
        if (destination(newFinish)?.train !== train.train) break;
        latestStart = wd.days[i];
      }
    }
    return {
      feasible: true, start: result.start, dev: stage(k, result.development, result.candidatesDev),
      test: stage(m, result.testing, result.candidatesTest), testWait: result.wait.length, finish,
      train: train?.train ?? OUTSIDE_CALENDAR, seal: train?.seal, release: train?.release,
      margin: train ? wd.idx(train.seal) - wd.idx(finish) : undefined, latestStart: train ? latestStart : undefined,
      occupancy: { devPersonDays: k * (d + t), testPersonDays: m * t },
      reasons, cloudToCheck: !!input.cloud && !input.cloudDoneDate, bufferUses: bufferUsage(result),
    };
  }
  return { run };
}

export function trialVariants(input: TrialInput, result: FeasibleTrial, capacity: Capacity, calendar: CalendarResult) {
  const { people, daysEach } = input.dev;
  const total = people * daysEach;
  const variants: { label: string; input: TrialInput }[] = [
    { label: '晚一天开工', input: { ...input, earliestStart: nextCivilDay(result.start) } },
  ];
  if (people > 1) variants.push({
    label: '少一个人',
    input: { ...input, dev: { people: people - 1, daysEach: Math.ceil(total / (people - 1)) } },
  });
  variants.push({
    label: '多一个人',
    input: { ...input, dev: { people: people + 1, daysEach: Math.ceil(total / (people + 1)) } },
  });
  if (people > 1) variants.push({ label: '只能 1 个人做', input: { ...input, dev: { people: 1, daysEach: total } } });
  return variants.map(({ label, input: scenario }) => {
    const next = createTrialEngine(capacity, calendar, scenario).run(false);
    return next.feasible
      ? { label, dev: scenario.dev, start: next.start, testWait: next.testWait, finish: next.finish, train: next.train, release: next.release, reasons: next.reasons }
      : { label, dev: scenario.dev, feasible: false as const, reasons: next.reasons };
  });
}

export function trialReply(input: TrialInput, result: TrialResult, variants: ReturnType<typeof trialVariants>): string {
  const name = input.name ?? '这条需求';
  const warning = dependencyWarning(input);
  if (!result.feasible) return `${name}：${result.reasons.join('；')}。${warning ? `${warning}。` : ''}`;
  const test = result.test.people ? `、测试 ${result.test.people} 人` : '';
  const v = variants[0];
  const oneFewer = variants.find((item) => item.label === '少一个人');
  const shift = v && 'train' in v && v.train !== result.train && v.release
    ? `这一班没有余量，晚一天开工${oneFewer && 'train' in oneFewer && oneFewer.train === v.train ? `或只抽得出 ${oneFewer.dev.people} 人` : ''}，就改上 ${v.train}，${formatDate(v.release)}上线。`
    : '';
  const condition = input.dependencyReady && result.latestStart
    ? `依赖就绪日期不晚于 ${formatDate(result.latestStart)}。`
    : warning ? `${warning}。` : '';
  const train = result.release ? `预计赶上 ${result.train}，${formatDate(result.release)}上线` : OUTSIDE_CALENDAR;
  return `${name}：${train}${result.cloudToCheck ? '（云侧另核）' : ''}。前提：${formatDate(result.start)}开工，开发 ${result.dev.people} 人${test}按时到位，估算不变。${condition}${shift}这是按现有安排算出的结果，确认排期后才算承诺。`;
}
