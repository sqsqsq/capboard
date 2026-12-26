import type { ActPayload, FrozenDay as FrozenRow, NewEntry } from '../data/store.ts';
import { calc } from '../plan/calc.ts';
import { diffState } from '../plan/changes.ts';
import { within } from '../plan/ctx.ts';
import { tick } from '../plan/tick.ts';
import type { Day, FrozenDay, Id, Notice, State } from '../plan/types.ts';
import { levelIn } from './people.ts';
import { addDays, DAILY, FILLED, PAST_DAYS, type World } from './world.ts';

const WARN_DAYS = 90;
const daysBetween = (from: Day, to: Day) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const dayText = (day: Day) => `${Number(day.slice(0, 4))} 年 ${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日`;

/** 这一天收工时每个人、每个组排了多少。以后名单、任务怎么改，都看这一份。请假只记“请假”，原因不进来。 */
export function freeze(state: State, date: Day): FrozenDay {
  const that = { ...state, today: date };
  return within({ state: that, me: null }, () => {
    const c = calc(that);
    const items = (list: { taskId?: string; key?: string; id?: string; ratio: number }[]) => list.map(
      (item) => [item.key ?? item.taskId ?? item.id ?? '', item.ratio] as [string, number]
    );
    return {
      v: 2,
      people: Object.fromEntries(
        Object.keys(state.people).map((id) => {
          const { used, cap, leave, items: list } = c.pday(id, date);
          return [id, { used, cap, leave: leave ? '请假' : '', items: items(list) }];
        })
      ),
      groups: Object.fromEntries(
        Object.keys(state.groups).map((id) => {
          const { used, cap } = c.gday(id, date);
          return [id, { used, cap }];
        })
      ),
    };
  });
}

type Row = FrozenDay['people'][Id];
const NOBODY: Row = { used: 0, cap: 0, leave: '', items: [] };

/** 那天的几项工作，加减更正带来的差。没变的一项不动；多出来的照现在算的先后插进去。 */
function itemsAfter(items: Row['items'], from: Row['items'], to: Row['items']): Row['items'] {
  const was = new Map(from), now = new Map(to), kept = new Map(items);
  for (const key of new Set([...was.keys(), ...now.keys()])) {
    const ratio = (kept.get(key) ?? 0) + (now.get(key) ?? 0) - (was.get(key) ?? 0);
    if (ratio > 0) kept.set(key, ratio);
    else kept.delete(key);
  }
  const list = [...kept].filter(([key]) => items.some(([old]) => old === key));
  const order = [...now.keys()];
  for (const [key, ratio] of kept) {
    if (list.some(([one]) => one === key)) continue;
    const before = order.slice(0, order.indexOf(key)).findLast((one) => list.some(([old]) => old === one));
    list.splice(before === undefined ? 0 : list.findIndex(([one]) => one === before) + 1, 0, [key, ratio]);
  }
  return list;
}

/**
 * 更正以后重算一天：以当时冻结的为底，只加减这次更正带来的差（总负责人 12-24 定）。以后才改的上限、换的组不混进那一天，更正错了再改回来和原来一样。
 * `then` 是那天收工时的数据，用来看谁那天在哪个组、不请假能投入多少。`replaced` 是被换掉的几行。
 */
export function refreeze(was: FrozenDay, before: State, after: State, date: Day, then: State): { data: FrozenDay; replaced: FrozenDay } {
  const old = freeze(before, date), now = freeze(after, date);
  const people: FrozenDay['people'] = {}, groups: FrozenDay['groups'] = {};
  const caps = new Map<Id, number>();
  const capThen = (id: Id) => {
    const person = then.people[id];
    return person ? freeze({ ...then, people: { ...then.people, [id]: { ...person, leaves: [] } } }, date).people[id]?.cap ?? 0 : 0;
  };
  for (const [id, to] of Object.entries(now.people)) {
    const from = old.people[id] ?? NOBODY;
    if (JSON.stringify(from) === JSON.stringify(to)) continue;
    const row = was.people[id] ?? NOBODY;
    const next: Row = { ...row, used: row.used + to.used - from.used, items: itemsAfter(row.items, from.items, to.items) };
    if (to.leave !== from.leave) {
      next.leave = to.leave;
      next.cap = to.leave ? 0 : capThen(id);
      const groupId = then.people[id]?.groupId;
      if (groupId && then.groups[groupId]?.mode !== '人数') caps.set(groupId, (caps.get(groupId) ?? 0) + next.cap - row.cap);
    }
    people[id] = next;
  }
  for (const [id, to] of Object.entries(now.groups)) {
    const used = to.used - (old.groups[id]?.used ?? 0), cap = caps.get(id) ?? 0;
    const row = was.groups[id] ?? { used: 0, cap: 0 };
    if (used || cap) groups[id] = { used: row.used + used, cap: row.cap + cap };
  }
  const rows = <T>(all: Record<Id, T>, ids: object) => Object.fromEntries(Object.keys(ids).flatMap((id) => all[id] ? [[id, all[id]]] : []));
  return {
    data: { ...was, people: { ...was.people, ...people }, groups: { ...was.groups, ...groups } },
    replaced: { v: 2, people: rows(was.people, people), groups: rows(was.groups, groups) },
  };
}

/** 写进改动记录：那天的人力记录哪几个数换了，原来是多少。 */
export function replacedLines({ data, replaced }: ReturnType<typeof refreeze>, state: State): string[] {
  const load = ({ used, cap }: { used: number; cap: number }) => `已排 ${used}%、可用 ${cap}%`;
  const line = (name: string, was: { used: number; cap: number }, now: { used: number; cap: number }) =>
    load(was) === load(now) ? [] : [`${name}的人力记录：${load(was)} → ${load(now)}`];
  return [
    ...Object.entries(replaced.people).flatMap(([id, was]) => line(state.people[id]?.name ?? id, was, data.people[id])),
    ...Object.entries(replaced.groups).flatMap(([id, was]) => line(state.groups[id]?.name ?? id, was, data.groups[id])),
  ];
}

/** 日历文件快到头了：到头以后排不了期，要提前换。同一个最后一天只提醒一次。 */
function calendarNotices(state: State): { link: Notice['link']; notices: Notice[] } | undefined {
  const last = state.calendar.range.to;
  const left = daysBetween(state.today, last);
  if (left >= WARN_DAYS) return undefined;
  const link: Notice['link'] = { page: 'settings', params: { tab: 'calendar', ends: last } };
  const head = `工作日历到 ${dayText(last)}为止${left >= 0 ? `，还剩 ${left} 天` : '，已经用完'}`;
  const notices = Object.values(state.people).flatMap((person): Notice[] => {
    const level = levelIn(state, person);
    if (level < 4) return [];
    const text = level >= 5 ? `${head}。请运维更换日历文件并重启服务` : `${head}。之后的日期无法排期，请准备下一年的班次安排`;
    return [{ id: `calendar:${last}`, to: person.id, on: state.today, by: null, text, lines: [text], link, read: false }];
  });
  return { link, notices };
}

const system = (at: string, world: World) => ({
  at,
  by: '系统:每日',
  byName: '系统',
  roles: [],
  level: null,
  client: 'web' as const,
  kind: 'act' as const,
  target: { type: 'day', id: world.state.today },
  baseVersion: world.version,
});

/** 有了看板以后哪几天还没有冻结。升级以前 1.x 停着的那几天也在内。 */
export function gaps({ past, base, state }: World): Day[] {
  const [first = base.day] = Object.keys(past).sort();
  const oldest = addDays(state.today, -PAST_DAYS);
  const days: Day[] = [];
  for (let day = [oldest, first < base.day ? first : base.day].sort()[1]; day < state.today; day = addDays(day, 1))
    if (!past[day]) days.push(day);
  return days;
}

/** 补完那几天记的一条：没有改动，只让开着的网页知道要重新取一次。 */
export const filled = (world: World, at: string): NewEntry & { payload: ActPayload } => ({
  ...system(at, world),
  payload: { type: FILLED, title: '已补记服务停止期间的人力记录', changes: [], logs: [], lines: [] }
});

/**
 * 换日要做的事，做成一条记录：把昨天冻结，跑到点的提醒，看日历够不够用。
 * 服务停过几天的，提醒只按今天的发一次，不把几天的一起倒给人；更早的几天另外补（见 `gaps`），不让人等着。
 */
export async function dayWork(
  world: World, evening: (day: Day) => Promise<State>, calendarNoticed: (link: Notice['link']) => Promise<boolean>, at: string
) {
  const { state } = world;
  const yesterday = addDays(state.today, -1);
  const frozen: [Day, FrozenRow][] = world.past[yesterday]
    ? []
    : [[yesterday, { data: freeze(await evening(yesterday), yesterday), dataVersion: world.version, frozenAt: at }]];
  const ticked = within({ state, me: null, past: world.past, logs: [...world.logs] }, () => tick(state));
  const calendar = calendarNotices(state);
  const notices = [...ticked.notices, ...calendar && !(await calendarNoticed(calendar.link)) ? calendar.notices : []];
  const entry: NewEntry & { payload: ActPayload } = {
    ...system(at, world),
    payload: { type: DAILY, title: '每天的提醒和记录', changes: diffState(state, ticked.state), logs: [], lines: [] },
  };
  return { entry, notices, frozen };
}
