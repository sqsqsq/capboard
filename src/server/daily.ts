import type { ActPayload, FrozenDay as FrozenRow, NewEntry } from '../data/store.ts';
import { calc } from '../plan/calc.ts';
import { diffState } from '../plan/changes.ts';
import { within } from '../plan/ctx.ts';
import { sp } from '../plan/say.ts';
import { ver } from '../plan/source.ts';
import { tick } from '../plan/tick.ts';
import { dayOf, thatDay } from '../plan/report.ts';
import { linkedOn, linksIn, onJob, sharesOn, within as inSpans } from '../plan/crew.ts';
import { amend, capMoves, NOBODY, type DayFix, type Edits } from '../plan/past.ts';
import type { Day, FrozenDay, FrozenItem, Id, LogLine, Notice, State } from '../plan/types.ts';
import { levelIn } from './people.ts';
import { ApiError } from './errors.ts';
import { addDays, CARRIED, DAILY, FILLED, PAST_DAYS, type World, type Worlds } from './world.ts';

const WARN_DAYS = 90;
const daysBetween = (from: Day, to: Day) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const dayText = (day: Day) => `${Number(day.slice(0, 4))} 年 ${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日`;

/** 这一天收工时每个人、每个组排了多少。以后名单、任务怎么改，都看这一份。 */
export function freeze(state: State, date: Day): FrozenDay {
  const that = thatDay(state, date);
  return within({ state: that, me: null }, () => dayOf(calc(that), that, date));
}

/** 认不出是哪项工作的一份：只有组里的总数。 */
const UNKNOWN = '?';
/**
 * 2.2.0 以前冻结的一天，补上每项算在哪个组、开没开工。占用和产能照旧，一个数不改。`then` 是那天收工时的数据，重放不出来的没有。
 * 对不上的那部分留着总数，写明没有明细，不拿今天的分配倒填。
 */
export function traced(was: FrozenDay, date: Day, then?: State): FrozenDay {
  const now = then && freeze(then, date), known = new Map<Id, number>();
  const people = Object.fromEntries(Object.entries(was.people).map(([id, row]): [Id, Row] => {
    const at = now?.people[id], by = new Map(at?.items.map((item) => [item[0], item]));
    const items = row.items.map((item) => item.length > 2 ? item : [item[0], item[1], ...by.get(item[0])?.slice(2) ?? []] as FrozenItem);
    for (const [, ratio, groupId] of items) if (groupId) known.set(groupId, (known.get(groupId) ?? 0) + ratio);
    const { share = at?.share, home = at?.home } = row;
    return [id, { ...row, items, ...share ? { share } : {}, ...home ? { home } : {} }];
  }));
  const groups = Object.fromEntries(Object.entries(was.groups).map(([id, row]) => {
    const at = now?.groups[id], own = row.own ?? at?.own, some = at?.items ?? [];
    const rest = Math.round((row.used - (own === undefined ? known.get(id) ?? 0 : 0)) * 100) / 100, same = Math.abs(rest - some.reduce((sum, [, ratio]) => sum + ratio, 0)) <= 1;
    const items = row.items ?? (same ? some : rest > 0 ? [[UNKNOWN, rest, id] as FrozenItem] : []);
    return [id, { ...row, ...items.length ? { items } : {}, ...own === undefined ? {} : { own } }];
  }));
  return { ...was, full: 1, people, groups };
}

type Row = FrozenDay['people'][Id];

/** 那天的几项工作，加减更正带来的差。没变的一项不动；多出来的照现在算的先后插进去。 */
function itemsAfter(items: Row['items'], from: Row['items'], to: Row['items']): Row['items'] {
  const by = (l: Row['items']) => new Map(l.map((item) => [item[0], item])), was = by(from), now = by(to), kept = by(items);
  for (const key of new Set([...was.keys(), ...now.keys()])) {
    if (JSON.stringify(was.get(key)) === JSON.stringify(now.get(key))) continue;
    const ratio = (kept.get(key)?.[1] ?? 0) + (now.get(key)?.[1] ?? 0) - (was.get(key)?.[1] ?? 0);
    if (ratio > 0) kept.set(key, [key, ratio, ...(now.get(key) ?? kept.get(key)!).slice(2)] as FrozenItem);
    else kept.delete(key);
  }
  const list = [...kept.values()].filter(([key]) => items.some(([old]) => old === key));
  const order = [...now.keys()];
  for (const item of kept.values()) {
    const [key] = item;
    if (list.some(([one]) => one === key)) continue;
    const before = order.slice(0, order.indexOf(key)).findLast((one) => list.some(([old]) => old === one));
    list.splice(before === undefined ? 0 : list.findIndex(([one]) => one === before) + 1, 0, item);
  }
  return list;
}

/**
 * 更正以后重算过去的几天：以当时冻结的为底，只加减这次更正带来的差（总负责人 12-24 定）。以后才改的上限、换的组不混进那几天，更正错了再改回来和原来一样。
 * `then` 是那天收工时的数据，用来看谁那天在哪个组、不请假能投入多少。前后各算一次，几天一起用。
 */
export function recount(before: State, after: State): (was: FrozenDay, date: Day, then: State) => DayFix | null {
  const [c0, c1] = [before, after].map((state) => within({ state, me: null }, () => calc(state)));
  return (was, date, then) => {
    const old = within({ state: before, me: null }, () => dayOf(c0, before, date)), now = within({ state: after, me: null }, () => dayOf(c1, after, date));
    const people: FrozenDay['people'] = {}, groups: FrozenDay['groups'] = {};
    for (const [id, to] of Object.entries(now.people)) {
      const from = old.people[id] ?? NOBODY;
      if (JSON.stringify(from) === JSON.stringify(to)) continue;
      const row = was.people[id] ?? NOBODY, person = then.people[id];
      const items = itemsAfter(row.items, from.items, to.items), next: Row = { ...row, used: row.used + to.used - from.used, items };
      if (to.leave !== from.leave) Object.assign(next, { leave: to.leave, cap: !to.leave && onJob(person, date) && c1.cal.isWork(date) ? person.max : 0 });
      people[id] = next;
    }
    const caps = capMoves(was, people, (id) => (then.people[id] ? Object.fromEntries(sharesOn(then.people[id], date)) : {}));
    for (const [id, to] of Object.entries(now.groups)) {
      const used = to.used - (old.groups[id]?.used ?? 0), row = was.groups[id] ?? { used: 0, cap: 0 };
      const items = to.items || row.items ? { items: itemsAfter(row.items ?? [], old.groups[id]?.items ?? [], to.items ?? []) } : {};
      if (used || caps.get(id) || to.items || row.items) groups[id] = { ...row, used: row.used + used, cap: row.cap + (caps.get(id) ?? 0), ...items };
    }
    return amend(was, people, groups);
  };
}

/** 写进改动记录：人力记录哪几个数换了，原来是多少。几天一样的写一句；换掉的原记录整份另存，这里只列前面几句。 */
export function replacedLines(fixes: Edits, state: State, most = 20): string[] {
  const load = ({ used, cap }: { used: number; cap: number }) => `已排 ${used}%、可用 ${cap}%`, lines = new Map<string, number>();
  const put = (name: string, was: { used: number; cap: number }, now: { used: number; cap: number }) => {
    const text = `${name}的人力记录：${load(was)} → ${load(now)}`;
    if (load(was) !== load(now)) lines.set(text, (lines.get(text) ?? 0) + 1);
  };
  for (const { data, replaced } of Object.values(fixes)) {
    for (const [id, was] of Object.entries(replaced.people)) put(state.people[id]?.name ?? id, was, data.people[id]);
    for (const [id, was] of Object.entries(replaced.groups)) put(state.groups[id]?.name ?? id, was, data.groups[id]);
  }
  const all = [...lines].map(([text, n]) => (n > 1 ? `${text}，共 ${n} 天` : text));
  return all.length > most ? [...all.slice(0, most), `另有 ${all.length - most} 项变化`] : all;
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

/**
 * 有了看板以后哪几天还没有冻结。升级以前 1.x 停着的那几天也在内。
 * 体验数据带着起点以前的样例记录，那时候没有数据可以重放，中间空着的（周末）不补。
 */
export function gaps({ past, base, state }: World): Day[] {
  const [first = base.day] = Object.keys(past).sort(), had = first < base.day ? first : base.day;
  const oldest = addDays(state.today, -PAST_DAYS);
  const days: Day[] = [];
  for (let day = [oldest, had, base.from].sort()[2]; day < state.today; day = addDays(day, 1))
    if (!past[day]) days.push(day);
  return days;
}

/**
 * 2.1.0 只看点了几个人，人离职、停用、调走以后任务照样往前推。2.2.0 起人还在负责组的那几天才算。
 * 升级时逐天看当时的名单：能证明在组的日子才扣，离开以后没有继续做的留着，等待接手。
 * 起点以前离开、又没记日子的说不清：按能证明的算，标上待核实，两个数都留下。原来的值在这条记录的改动里，历史一条不改。
 */
export async function carried(world: World, { at: stateAt, each }: Pick<Worlds, 'at' | 'each'>, at: string): Promise<NewEntry & { payload: ActPayload }> {
  const { state, acts, base } = world, people = { ...state.people }, tasks = { ...state.tasks }, yesterday = addDays(state.today, -1);
  // 停用的那天，2.1.0 只在改动记录里有
  for (const p of Object.values(state.people)) {
    if (p.active || p.offOn) continue;
    const act = acts.findLast(({ changes }) => changes.some((one) => one.key === `people/${p.id}` && one.field === 'active' && one.after === false));
    if (act) people[p.id] = { ...p, offOn: act.at.slice(0, 10) };
  }
  const next = { ...state, people }, c = calc(next);
  const rows = Object.values(state.tasks).flatMap((t) => {
    if (t.state !== '进行中' || t.phase === '配合测试' || !t.groupId || state.groups[t.groupId]?.mode === '人数' || !t.leftFrom || t.leftFrom > yesterday) return [];
    const days = c.cal.range(t.leftFrom, yesterday);
    return t.people.length && t.people.every((id) => { const spans = linksIn(people[id], t.groupId!); return days.every((day) => inSpans(spans, day)); }) ? [] : [{ t, days }];
  });
  const wanted = [...new Set(rows.flatMap(({ days }) => days))].sort(), then = new Map<Day, State['people']>();
  for await (const one of each(wanted.filter((day) => day >= base.day))) then.set(one.day, one.state.people);
  // 起点以前的：1.x 升上来的能重放出来，别的没有记录
  for (const day of wanted) if (day < base.day) try { then.set(day, (await stateAt(day)).state.people); } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    break;
  }
  // 用过又换掉的部件版本：改动记录里还能查到的，和一开始就在、说不清以前用没用过的，留个记号，不能当错误登记删掉
  const versions = { ...state.versions }, now = ver.uses(state), idle = Object.keys(versions).filter((id) => !now.has(id));
  if (idle.length) {
    const all = acts.flatMap(({ changes }) => changes), fresh = new Set(all.filter(({ key, field, before }) => key.startsWith('versions/') && !field && !before).map(({ key }) => key.slice(9)));
    const told = JSON.stringify(all.filter(({ key }) => !key.startsWith('versions/')));
    for (const id of idle) if (!fresh.has(id) || told.includes(`"${id}"`)) versions[id] = { ...versions[id], used: state.today };
  }
  const lines: string[] = [], logs: LogLine[] = [];
  for (const { t, days } of rows) {
    let known = 0, all = 0, unsure = 0;
    for (const day of days) for (const id of t.people) {
      if (c.leave(id, day)) continue;
      const now = people[id], was = then.get(day)?.[id], ratio = t.ratios?.[id] ?? t.ratio;
      all += ratio;
      if ((now?.leaveOn && day > now.leaveOn) || (now?.offOn && day >= now.offOn)) continue;
      if (linkedOn(was ?? now, t.groupId, day)) known += ratio;
      else if (!was) unsure += ratio;
    }
    // 只写了人数、一个名字都没有的：谁做的没有记录
    if (!t.people.length) all = unsure = days.length * Math.max(t.count || 0, 1) * t.ratio;
    const rest = (spent: number) => Math.max(0, Math.round(t.left * 100) - spent) / 100;
    const old = rest(all), left = rest(known);
    if (old === left && !unsure) continue;
    tasks[t.id] = {
      ...t,
      ...c.leftNow(t) === left ? {} : { left, leftFrom: state.today },
      ...unsure ? { doubt: { old, now: left } } : {}
    };
    const gone = t.people.filter((id) => !linkedOn(people[id], t.groupId, state.today)).map((id) => people[id]?.name ?? id).join('、');
    const text = sp(`升级核对：升级前记为剩余 ${old} 人天，按在组日期重新核算为 ${left} 人天`
      + (!unsure ? '' : t.people.length ? '。更早的在组日期没有记录，待核实' : '。原来只有人数、没有具体人员，待核实') + (gone ? `。${gone}已不在负责组，等待接手` : ''));
    logs.push({ id: '', on: state.today, by: null, type: CARRIED, kind: 'task', objId: t.id, demandId: t.demandId, reason: '', from: '看板', text });
    lines.push(`${state.demands[t.demandId]?.name ?? ''} · ${t.name}：${text.replace('升级核对：', '')}`);
  }
  return {
    ...system(at, world),
    payload: { type: CARRIED, title: logs.length ? `升级到 2.2.0：重新核算了 ${logs.length} 项任务的剩余工作量` : '升级到 2.2.0', changes: diffState(state, { ...next, tasks, versions }), lines, logs }
  };
}

/** 补完那几天记的一条：没有改动，只让开着的网页知道要重新取一次。 */
export const filled = (world: World, at: string, title = '已补记服务停止期间的人力记录'): NewEntry & { payload: ActPayload } => ({
  ...system(at, world),
  payload: { type: FILLED, title, changes: [], logs: [], lines: [] }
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
    payload: { type: DAILY, title: '每天的提醒和记录', changes: diffState(state, ticked.state), logs: ticked.logs, lines: [] },
  };
  return { entry, notices, frozen };
}
