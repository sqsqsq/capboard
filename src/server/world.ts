import { randomUUID } from 'node:crypto';
import type { CalendarConfig } from '../core/calendar.ts';
import { effectiveRoleLevels, effectiveRoles, type AccountRules } from '../core/role-levels.ts';
import type { ActPayload, BasePayload, Client, Commit, Entry, NewEntry, NewNotification, Scene, Start, StoreProvider } from '../data/store.ts';
import { dayText } from '../io/cells.ts';
import { applyChanges, type Change } from '../plan/changes.ts';
import { APPROVALS, settledIn } from '../plan/act-join.ts';
import { hrefOf } from '../plan/link.ts';
import type { Day, FrozenDay, LogLine, Notice, Past, Person, State } from '../plan/types.ts';
import { pastOf, upgradeState } from '../plan/upgrade.ts';
import type { Clock } from './clock.ts';
import { invalid } from './errors.ts';
import { DAILY, kindOf } from './notice-kind.ts';

/** 重放出来的一次操作。1.x 的记录不在这里，看旧记录时另读。 */
export interface Act extends ActPayload {
  seq: number;
  at: string;
  by: string;
  byName: string;
  level: number | null;
  client: Client;
  target: { type: string; id: string };
  reason: string | null;
  importId: number | null;
}

export interface World {
  version: number;
  /** 起点那条的序号、日子和时间：比它早的只有 1.x 的记录。scene 是体验实例的起点。mark 认的是哪一份数据，整库换过就不同。 */
  base: { seq: number; day: Day; at: string; mark: string; scene?: Scene };
  /** 看的是升级以前的某一天：由 1.x 的记录换过来的，没有逐条的操作。 */
  old?: true;
  state: State;
  acts: readonly Act[];
  logs: readonly LogLine[];
  past: Past;
  /** 每天的事做到了哪一天。 */
  day: Day;
}

export { DAILY };
/** 停过几天的，后来把那几天的冻结补上，记成这一条。 */
export const FILLED = 'day.fill';
/** 历史冻结给网页多少天的：再早的不显示。 */
export const PAST_DAYS = 400;

export const addDays = (date: Day, days: number): Day => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000)
  .toISOString()
  .slice(0, 10);

/** 落库的样子：没有今天，日历只有人改过的那几天。少的两样读出来马上由 dress 填上，所以类型照旧写 State。 */
export function bare({ today: _today, calendar, ...rest }: State): State {
  return { ...rest, calendar: { edits: calendar?.edits ?? {} } } as unknown as State;
}

/**
 * 核心和网页看到的样子：今天、日历文件填进来。统一账号模式下角色和等级换成生效以后的（管理员只看配置，其余最高 4 级），
 * 这样核心里判断等级只有一种办法。做两遍和做一遍一样。
 */
export function dress(raw: State, config: CalendarConfig, today: Day, rules?: AccountRules): State {
  const { source, range, holidays, workWeekends } = config;
  const state: State = { ...raw, today, calendar: { source, range, holidays, workWeekends, edits: raw.calendar.edits } };
  if (!rules) return state;
  const person = (value: Person): Person => {
    const roles = effectiveRoles(value, rules);
    return JSON.stringify(roles) === JSON.stringify(value.roles) ? value : { ...value, roles };
  };
  return {
    ...state,
    roleLevels: effectiveRoleLevels(raw.roleLevels, rules),
    people: Object.fromEntries(Object.entries(raw.people).map(([id, value]) => [id, person(value)]))
  };
}

function toAct({ seq, at, by, byName, level = null, client, target, reason = null, importId, payload }: Entry): Act {
  const { type, title, changes, logs, lines, saveId } = payload as ActPayload;
  return { seq, at, by, byName, level, client, target, reason, importId, type, title, changes, logs, lines, ...saveId ? { saveId } : {} };
}
// 编号按记录的序号来，同一条在内存里、重启以后都一样
const logRows = (act: Act): LogLine[] => act.logs.map((line, index) => ({ ...line, id: `${act.seq}.${index + 1}` }));

/** 冻结的一天。1.x 的只换写法，数照旧；再早的第一版没有逐人的数，不显示。 */
const frozenDay = (data: unknown): FrozenDay | null => (data as FrozenDay).v === 2 ? data as FrozenDay : pastOf(data);

export function createWorld(store: StoreProvider, config: CalendarConfig, clock: Clock, rules?: AccountRules) {
  let world: World | undefined;
  const dated = new Map<string, World>();

  async function frozenTo(today: Day): Promise<Past> {
    return Object.fromEntries(
      (await store.listFrozen(addDays(today, -PAST_DAYS))).flatMap(({ date, data }) => {
        const day = date < today && frozenDay(data);
        return day ? [[date, day]] : [];
      })
    );
  }

  /** 升级以前的某一天：把那天为止的 1.x 记录换成现在的样子，和升级那天用的是同一个转换。 */
  async function before(day: Day, { base }: World): Promise<World> {
    const old = async (until: string) => (await store.listEntries({ untilTime: until })).filter((entry) => entry.seq < base.seq);
    const entries = await old(`${day}T23:59:59+08:00`);
    if (!entries.length) {
      // 写出最早能看哪一天，不用一天天去试（U-26）
      const from = (await old(base.at))[0]?.at.slice(0, 10) ?? base.day;
      return invalid(`这一天看板还没有数据，最早可查看 ${dayText(from, clock.today())}`, { from });
    }
    const { state, logs } = upgradeState(entries, config, day);
    return {
      version: entries.at(-1)!.seq,
      base,
      old: true,
      state: dress(state, config, day, rules),
      acts: [],
      logs,
      past: await frozenTo(day),
      day
    };
  }

  /** 从最后一条起点开始套改动。只有这里和 `commit` 会产生新的状态，套的都是存成 JSON 再读出来的改动。 */
  async function load(until?: Day): Promise<World> {
    const entries = await store.listEntries(until ? { untilTime: `${until}T23:59:59+08:00` } : {});
    const start = entries.findLast((entry) => entry.kind === 'base');
    if (!start) throw new Error('库里没有起点，服务没有正常建库或升级');
    const base = start.payload as BasePayload;
    const acts = entries.filter((entry) => entry.kind === 'act' && entry.seq > start.seq).map(toAct);
    const today = until ?? clock.today();
    const past = await frozenTo(today);
    return {
      version: entries.at(-1)!.seq,
      base: { seq: start.seq, day: start.at.slice(0, 10), at: start.at, mark: base.scene?.mark ?? start.at, ...base.scene ? { scene: base.scene } : {} },
      // 攒在一起只套一次：一条一次的话，每次都要复制整张任务表，两万条要一分钟
      state: dress(applyChanges(base.state, acts.flatMap(({ changes }) => changes)), config, today, rules),
      acts, past,
      logs: [...base.logs ?? [], ...acts.flatMap(logRows)],
      day: acts.findLast((act) => act.type === DAILY)?.target.id ?? start.at.slice(0, 10),
    };
  }

  async function now(): Promise<World> {
    world ??= await load();
    const today = clock.today();
    if (world.state.today !== today) world = { ...world, state: { ...world.state, today } };
    return world;
  }

  async function at(day: Day): Promise<World> {
    const current = await now();
    const key = `${current.version}:${day}`;
    const found = dated.get(key) ?? await (day < current.base.day ? before(day, current) : load(day));
    dated.delete(key);
    dated.set(key, found);
    if (dated.size > 4) dated.delete(dated.keys().next().value!);
    return found;
  }

  return {
    now,
    dress: (state: State) => dress(state, config, clock.today(), rules),
    /** 某天收工时的样子，只读。 */
    at,
    /** 从早到晚的几天，每天收工时的样子。只套前后两天之间的改动，不每天从头重放。 */
    async *each(days: readonly Day[]): AsyncGenerator<{ day: Day; state: State }> {
      const { acts, base } = await now();
      let last: { day: Day; state: State } | undefined;
      for (const day of days) {
        const since = last?.day ?? '';
        const more = acts.filter((act) => act.at.slice(0, 10) > since && act.at.slice(0, 10) <= day).flatMap(({ changes }) => changes);
        last = {
          day,
          state: last && since >= base.day ? dress(applyChanges(last.state, more), config, day, rules) : (await at(day)).state
        };
        yield last;
      }
    },
    /** 落库，再从落库的那份改动算出新的状态。 */
    async commit(entry: NewEntry & { payload: ActPayload }, extra: Pick<Commit, 'notices' | 'settled' | 'frozen' | 'batch'> = {}) {
      const before = await now();
      const { entries: [saved], importId } = await store.commit({ entries: [entry], ...extra });
      const act = toAct(saved);
      const frozen = (extra.frozen ?? []).map(([date, day]): [Day, FrozenDay] => [date, JSON.parse(JSON.stringify(day.data)) as FrozenDay]);
      // 从早到晚排，和重新读出来的一样
      const past = frozen.length
        ? Object.fromEntries(Object.entries({ ...before.past, ...Object.fromEntries(frozen) }).sort(([a], [b]) => a < b ? -1 : 1))
        : before.past;
      world = {
        ...before,
        version: act.seq,
        state: dress(applyChanges(before.state, act.changes), config, before.state.today, rules),
        acts: [...before.acts, act],
        logs: [...before.logs, ...logRows(act)],
        past,
        day: act.type === DAILY ? act.target.id : before.day,
      };
      return { act, world, importId };
    },
    /** 库被整个换掉以后（体验实例重来）重新读。 */
    forget() {
      world = undefined;
      dated.clear();
    },
  };
}
export type Worlds = ReturnType<typeof createWorld>;

/** 通知里的链接照 1.x 以 / 开头，插件前面接上看板的地址。同一条任务，自己的和别人的去的地方不同，所以要知道给谁。 */
export const hrefText = (link: Notice['link'], state: State, to?: string) =>
  link ? `/${hrefOf(link, { state, me: state.people[to ?? ''] ?? null })}` : '';

/** 通知表的一行。插件看的种类、title、body、link 也填上。`type` 是哪种操作引起的。 */
export function toNotification(notice: Notice, type: string, at: string, state: State): NewNotification {
  return {
    at,
    toId: notice.to,
    kind: kindOf(type, notice),
    title: notice.text,
    body: (notice.lines ?? [notice.text]).join('\n'),
    link: hrefText(notice.link, state, notice.to),
    data: notice
  };
}

/** 叫人去办的事办完了，当时的通知就算看过，不留着红点：申请有了结果，新来的定了去哪个组。 */
export function settled(acts: readonly Act[], before: State, after: State): { seq: number; link: string }[] {
  const waits = (state: State, id: string) => state.applies[id]?.status === '待批';
  return acts
    .filter(({ type }) => type.startsWith('apply.'))
    .flatMap(({ seq, changes }) => changes.flatMap(({ key }) => {
      const [table, id] = key.split('/');
      if (table === 'applies' && waits(before, id) && !waits(after, id)) return [{ seq, link: hrefText(APPROVALS, after) }];
      if (table !== 'people' || settledIn(before.people[id], before.today) || !settledIn(after.people[id], after.today)) return [];
      return [{ seq, link: hrefText({ kind: 'person', id }, after) }];
    }));
}

/** 库里没有起点时写的那一条。 */
export function startWith(
  state: State, at: string, reason: string, more: { logs?: readonly LogLine[]; notices?: readonly Notice[]; scene?: Scene } = {}
): Start {
  const payload: BasePayload = { state: bare(state), ...more.logs ? { logs: [...more.logs] } : {}, ...more.scene ? { scene: { ...more.scene, mark: randomUUID() } } : {} };
  return {
    base: {
      at,
      by: '系统:建库',
      byName: '系统:建库',
      roles: [],
      level: null,
      client: 'cli',
      kind: 'base',
      target: { type: 'base', id: at.slice(0, 10) },
      baseVersion: 0,
      payload,
      reason
    },
    notices: more.notices?.map((notice) => ({ ...toNotification(notice, 'demo', at, state), readAt: notice.read ? at : null })),
  };
}
