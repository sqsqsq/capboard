import { departingTrains, OUTSIDE_CALENDAR, type CalendarResult, type Workdays } from './calendar.ts';
import type { BufferUse, DateString, Item, Leave, Parallel, Person, Phase, Pool, Sourced, SourceRef } from './model.ts';
import type { Entry } from '../data/store.ts';

export interface OccupancyInput {
  items: ReadonlyMap<string, Sourced<Item>>;
  people: ReadonlyMap<string, Sourced<Person>>;
  leaves: ReadonlyMap<string, Sourced<Leave>>;
  parallel: ReadonlyMap<string, Sourced<Parallel>>;
  bufferUses: readonly Sourced<BufferUse>[];
  boarding?: ReadonlyMap<string, Entry>;
}

export interface Occupation {
  sourceId: string;
  name: string;
  pool: Pool;
  mode: '独占' | '并行';
  phase: '开发' | '测试' | '全量测试' | '请假' | '开发修问题' | '并行';
  person?: string;
  seats?: number;
  perDay?: number;
  days: DateString[];
  sourceRef: SourceRef | { calendarTrain: string };
  buffer?: boolean;
}

export interface Plan {
  start?: DateString;
  dev: DateString[];
  wait: DateString[];
  test: DateString[];
  finish?: DateString;
  outside: boolean;
}

export interface ItemTiming extends Plan {
  occupiedDev: DateString[];
  occupiedTest: DateString[];
  phaseToday: Phase;
  overdue: boolean;
}

export interface Forecast extends ItemTiming {
  train?: string;
  cloudTrain?: string;
  cloudToCheck: boolean;
  margin?: number;
  risk: boolean;
}

export function planItem(item: Item, wd: Workdays): Plan {
  let target = item.startDate ?? item.earliestStart;
  if (!target) return { dev: [], wait: [], test: [], outside: false };
  if (item.status === '已接纳' && !item.remainingAsOf && item.dependencyReady && item.dependencyReady > target) {
    target = item.dependencyReady;
  }
  let start = wd.atOrAfter(target);
  if (start && item.remainingAsOf && item.remainingAsOf >= start) start = wd.next(item.remainingAsOf);
  const devLength = item.devDaysEach ?? 0;
  const testLength = item.testDaysEach ?? 0;
  if (!devLength && !testLength) return { start, dev: [], wait: [], test: [], finish: item.remainingAsOf, outside: false };
  if (!start) return { dev: [], wait: [], test: [], outside: true };

  const dev = wd.span(start, devLength);
  if (!dev) return { start, dev: wd.between(start, wd.range.to), wait: [], test: [], outside: true };
  const devEnd = dev.at(-1);
  if (!testLength) return { start, dev, wait: [], test: [], finish: devEnd, outside: false };

  const earliestTest = devEnd ? wd.next(devEnd) : start;
  if (!earliestTest) return { start, dev, wait: [], test: [], outside: true };
  const planned = item.plannedTestStart;
  const testStart = planned && planned > earliestTest ? wd.atOrAfter(planned) : earliestTest;
  const wait = testStart ? wd.days.slice(wd.idx(earliestTest), wd.idx(testStart)) : wd.between(earliestTest, wd.range.to);
  if (!testStart) return { start, dev, wait, test: [], outside: true };
  const test = wd.span(testStart, testLength);
  if (!test) return { start, dev, wait, test: wd.between(testStart, wd.range.to), outside: true };
  return { start, dev, wait, test, finish: test.at(-1), outside: false };
}

export function itemTiming(item: Item, wd: Workdays, today: DateString): ItemTiming {
  const plan = planItem(item, wd);
  const active = item.status === '已接纳' || item.status === '进行中';
  const closed = item.status === '已完成' || item.status === '已取消';
  const todayWorks = wd.idx(today) >= 0;
  let occupiedDev = active ? plan.dev.slice() : [];
  let occupiedTest = active ? plan.test.slice() : [];
  let phaseToday: Phase = active && plan.test.includes(today) ? '测试'
    : active && plan.dev.includes(today) ? '开发'
      : active && plan.wait.includes(today) ? '等测试' : '没有占用';
  if (todayWorks && item.todayPhase && item.todayPhaseDate === today && (closed || (active && item.remainingAsOf === today))) {
    phaseToday = item.todayPhase;
    if (phaseToday === '开发') occupiedDev.unshift(today);
    if (phaseToday === '测试') occupiedTest.unshift(today);
  }
  const passedPlan = active && todayWorks && item.type === '需求' && !!plan.finish && plan.finish < today;
  const overdue = passedPlan && !item.acceptance;
  const acceptedToday = passedPlan && item.acceptance?.date === today;
  if (overdue || acceptedToday) {
    phaseToday = (item.testPeople ?? 0) > 0 ? '测试' : '开发';
    if (phaseToday === '测试') occupiedTest.push(today);
    else occupiedDev.push(today);
  }
  occupiedDev = [...new Set(occupiedDev.filter((day) => day >= today))];
  occupiedTest = [...new Set(occupiedTest.filter((day) => day >= today))];
  return { ...plan, finish: overdue ? today : plan.finish, occupiedDev, occupiedTest, phaseToday, overdue };
}

export function phaseForRemaining(item: Item | undefined, next: Item, wd: Workdays, today: DateString): Phase {
  if (item) return itemTiming(item, wd, today).phaseToday;
  return (next.devDaysEach ?? 0) > 0 || !next.testPeople ? '开发' : '测试';
}

export function forecast(item: Item, calendar: CalendarResult, today: DateString, boarding?: Entry): Forecast {
  const timing = itemTiming(item, calendar.workdays, today);
  if (item.committedTrain === '双月版本') {
    return { ...timing, train: '双月版本', cloudToCheck: false, risk: false };
  }
  const trains = departingTrains(calendar);
  const { finish, outside } = timing;
  const endTrain = finish ? trains.find((train) => train.seal >= finish) : undefined;
  const cloudTrain = item.cloud === '是' && item.cloudDoneDate
    ? trains.find((train) => train.cloudSeal >= item.cloudDoneDate!)
    : undefined;
  const cloudOutside = item.cloud === '是' && !!item.cloudDoneDate && !cloudTrain;
  let chosen = endTrain && cloudTrain && cloudTrain.seal > endTrain.seal ? cloudTrain : endTrain;
  let outsideCalendar = outside || (!!finish && (!chosen || cloudOutside));
  if (!item.boardedTrain && boarding && !boarding.payload.boardedTrain) {
    const missed = calendar.trains.findIndex((train) => train.train === boarding.payload.train);
    const next = boarding.payload.nextTrain ? trains.find((train) => train.train === boarding.payload.nextTrain)
      : missed < 0 ? undefined : calendar.trains.slice(missed + 1).find((train) => train.depart && !('problem' in train));
    outsideCalendar ||= !next;
    if (next && !('problem' in next) && (!chosen || next.seal > chosen.seal)) chosen = next;
  }
  const train = item.boardedTrain ?? (outsideCalendar ? OUTSIDE_CALENDAR : chosen?.train);
  const committed = trains.find((train) => train.train === item.committedTrain);
  const live = item.status === '已接纳' || item.status === '进行中';
  const risk = item.type === '需求' && live && !item.boardedTrain && !!committed
    && (train === OUTSIDE_CALENDAR || (!!chosen && chosen.seal > committed.seal));
  const margin = finish && chosen && train !== OUTSIDE_CALENDAR
    ? calendar.workdays.idx(chosen.seal) - calendar.workdays.idx(finish)
    : undefined;
  return { ...timing, train, cloudTrain: cloudTrain?.train, cloudToCheck: item.cloud === '是' && !item.cloudDoneDate, margin, risk };
}

export function inPool(person: Person, pool: Pool, date: DateString): boolean {
  return person.pool === pool && (!person.joinDate || person.joinDate <= date) && (!person.leaveDate || date <= person.leaveDate);
}

function exclusive(
  output: Occupation[], base: Omit<Occupation, 'person' | 'seats'>, count: number, names: string[],
): void {
  if (!base.days.length || !count) return;
  for (const person of names) output.push({ ...base, person });
  if (count > names.length) output.push({ ...base, seats: count - names.length });
}

export function generateOccupations(state: OccupancyInput, calendar: CalendarResult, today: DateString): {
  occupations: Occupation[];
  forecasts: Map<string, Forecast>;
} {
  const occupations: Occupation[] = [];
  const forecasts = new Map<string, Forecast>();
  const { workdays: wd } = calendar;
  for (const { value: item, sourceRef, fieldSources } of state.items.values()) {
    const result = forecast(item, calendar, today, state.boarding?.get(item.id));
    forecasts.set(item.id, result);
    const schedulingFields = [
      'devDaysEach', 'devPeople', 'devNames', 'testDaysEach', 'testPeople', 'testNames',
      'remainingAsOf', 'startDate', 'status', 'dependencyReady', 'plannedTestStart', 'acceptance',
    ];
    const refs = schedulingFields.flatMap((field) => fieldSources[field] ? [fieldSources[field]] : []);
    const reference = refs.reduce((latest, current) => current.seq > latest.seq ? current : latest, refs[0] ?? sourceRef);
    const base = { sourceId: item.id, name: item.name, mode: '独占' as const, sourceRef: reference };
    exclusive(occupations, { ...base, pool: '开发', phase: '开发', days: result.occupiedDev }, item.devPeople ?? 0, item.devNames ?? []);
    exclusive(occupations, { ...base, pool: '开发', phase: '测试', days: result.occupiedTest }, item.devPeople ?? 0, item.devNames ?? []);
    exclusive(occupations, { ...base, pool: '测试', phase: '测试', days: result.occupiedTest }, item.testPeople ?? 0, item.testNames ?? []);
  }
  const people = new Map([...state.people.values()].map(({ value }) => [value.name, value]));
  for (const { value, sourceRef } of state.leaves.values()) {
    const person = people.get(value.person);
    if (!person || (person.pool !== '开发' && person.pool !== '测试')) continue;
    const days = wd.between(value.from, value.to).filter((date) => date >= today);
    if (days.length) occupations.push({
      sourceId: value.id, name: '请假和借调', pool: person.pool, mode: '独占',
      phase: '请假', person: person.name, days, sourceRef,
    });
  }
  const usedBuffer = new Map<string, number>();
  for (const { value: use } of state.bufferUses) {
    for (const day of wd.between(use.from, use.to)) {
      const key = `${use.pool ?? '开发'}:${day}`;
      usedBuffer.set(key, (usedBuffer.get(key) ?? 0) + use.people);
    }
  }
  for (const { value, sourceRef } of state.parallel.values()) {
    if (value.poolId || value.personId) continue;
    const days = wd.between(value.from, value.to);
    if (!days.length) continue;
    const count = Math.ceil(value.personDays / days.length);
    const buffer = value.type === '缓冲';
    const byCount = new Map<number, DateString[]>();
    for (const day of days) {
      if (day < today) continue;
      const key = `${value.pool}:${day}`;
      const reduction = buffer ? Math.min(count, usedBuffer.get(key) ?? 0) : 0;
      if (reduction) usedBuffer.set(key, usedBuffer.get(key)! - reduction);
      const remaining = count - reduction;
      if (!remaining) continue;
      const group = byCount.get(remaining) ?? [];
      group.push(day);
      byCount.set(remaining, group);
    }
    for (const [perDay, group] of byCount) occupations.push({
      sourceId: value.id, name: value.name || value.type, pool: value.pool, mode: '并行',
      phase: '并行', days: group, perDay, sourceRef, buffer,
    });
  }
  for (const train of departingTrains(calendar)) {
    const days = train.fullTestDays.filter((day) => day >= today);
    if (days.length && train.fullTestSeats) occupations.push({
      sourceId: train.train, name: `${train.train} 全量测试`, pool: '测试', mode: '独占',
      phase: '全量测试', days, seats: train.fullTestSeats,
      sourceRef: train.sources.fullTestPersonDays ?? train.sources.fullTestDays ?? { calendarTrain: train.train },
    });
    const fixDays = train.devFixDays.filter((day) => day >= today);
    if (fixDays.length && train.params.devFixPersonDays) occupations.push({
      sourceId: train.train, name: `${train.train} 开发修问题`, pool: '开发', mode: '并行',
      phase: '开发修问题', days: fixDays, perDay: Math.ceil(train.params.devFixPersonDays / train.devFixDays.length),
      sourceRef: train.sources.devFixPersonDays ?? { calendarTrain: train.train },
    });
  }
  return { occupations, forecasts };
}
