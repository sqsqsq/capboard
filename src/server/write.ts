import type { AccountRules } from '../core/role-levels.ts';
import type { Client, FrozenDay as FrozenRow, NewImport, StoreProvider } from '../data/store.ts';
import { act as plan, diff, simulate } from '../plan/act.ts';
import { notOwn } from '../plan/act-join.ts';
import { needOf } from '../plan/act-past.ts';
import { calc } from '../plan/calc.ts';
import { applyChanges, diffState, MARKS, same, type Change } from '../plan/changes.ts';
import { within, type Ctx } from '../plan/ctx.ts';
import { readAll } from '../plan/fields.ts';
import type { Edits } from '../plan/past.ts';
import { defs } from '../plan/registry.ts';
import { say } from '../plan/say.ts';
import type { Day, FrozenDay, Id, Level, LogLine, Notice, Person, State } from '../plan/types.ts';
import { setImmediate as breathe } from 'node:timers/promises';
import type { Clock } from './clock.ts';
import { carried, dayWork, filled, freeze, gaps, recount, replacedLines, traced } from './daily.ts';
import { ApiError, invalid, swapped } from './errors.ts';
import { IMPORTED } from './notice-kind.ts';
import type { SendNotices } from './providers.ts';
import { holders } from './people.ts';
import { addDays, CARRIED, hrefText, settled, toNotification, type Act, type World, type Worlds } from './world.ts';

/** 办事的人：名单里的有 `id`；统一账号模式下还没加入的只有账号。写进记录的都从这里来，不看请求内容。 */
export interface Actor { person: Person | null; key: string; name: string; level: Level }
export interface ActRequest {
  type: string;
  payload: Record<string, unknown>;
  baseVersion: number;
  /** 看的是哪一份数据，World.base.mark。 */
  mark: string;
  actor: Actor;
  client: Client;
  preview: boolean;
  /** 网页给这一次保存起的编号：断线没等到回答时，本人凭它在改动记录里认出存没存上。 */
  saveId?: string;
  /** 本人查过的来源结果、接的是什么来源。 */
  source?: Pick<Ctx, 'pulls' | 'platform'>;
}
/** 从 Excel 来的一份：导入以后的样子，和要一起记下的批次。 */
export interface Loaded {
  after: State;
  title: string;
  lines: string[];
  logs: LogLine[];
  notices: Notice[];
  /** 会写进去什么，给人看的那几样。校验时和确认时不一样，就要重看。 */
  shown: unknown;
  batch: Omit<NewImport, 'at' | 'by' | 'byName' | 'client' | 'baseVersion' | 'reason'>;
}
export interface LoadRequest<T extends Loaded> extends Pick<ActRequest, 'actor' | 'client' | 'baseVersion' | 'mark'> {
  reason: string;
  /** 轮到这一次的时候再算，用的是当时的数据；不能导入就抛错。 */
  make: (world: World) => T;
}
export interface Conflict { seq: number; at: string; by: string; byName: string; title: string; act: Act }

/** 出错以后再试每天的事，隔这么久。 */
const RETRY_MS = 30_000;

/** 排需求顺序的那种改动；新提的需求只是接在后面，不算动了别人排的顺序。 */
const reordered = ({ before, after }: Change) => {
  if (!Array.isArray(before) || !Array.isArray(after)) return true;
  const kept = after.filter((id) => before.includes(id));
  return before.filter((id) => after.includes(id)).some((id, index) => id !== kept[index]);
};
/** 会不会把别人改的盖掉。系统记的标记、编号计数、刷新记录不算。 */
const counts = (change: Change) =>
  change.key !== 'seq'
  && change.key !== 'refresh'
  && !(change.field !== undefined && MARKS.has(change.field))
  && (change.key !== 'order' || reordered(change));

/** 只换每天的人力记录、别的都不动的两种更正。 */
const REWRITES = new Set(['past.plan', 'past.real']);

type Touched = (change: Change) => boolean;
/** 这几处在 `since` 以后被谁改过。 */
function changedSince(world: World, since: number, touched: Touched): Act[] {
  return world
    .acts.filter((act) => act.seq > since)
    .map((act) => ({ ...act, changes: act.changes.filter((change) => counts(change) && touched(change)) }))
    .filter((act) => act.changes.length);
}

/** 这次带来的数是照哪几处填的。写的不是那几条记录，只比写到的查不出来：照旧规则填的天数会把新规则盖掉（N-03）。 */
function borrowed(state: State, type: string, payload: unknown): Touched {
  const { in: fields = {}, from } = defs[type];
  const sources = from?.(calc(state), readAll(fields, payload, state).p) ?? [];
  const cell = (value: unknown, name: string) => (value as Record<string, unknown> | undefined)?.[name];
  return ({ key, field, before, after }) => sources.some((one) =>
    one.key === key
    // 整条新加、删掉的，哪一格都算
    && (field === undefined || one.field === undefined || one.field === field
      && (!one.cells || one.cells.some((name) => !same(cell(before, name), cell(after, name))))));
}

/** 倒回到 `version` 那时的数据：把后来的改动反着套一遍。 */
function rewind(world: World, version: number): World {
  const later = world.acts.flatMap(({ seq, changes }) => seq > version ? changes : []);
  const back = later.toReversed().map(({ key, field, ...values }): Change => ({
    key,
    ...field === undefined ? {} : { field },
    ...'before' in values ? { after: values.before } : {},
  }));
  return { ...world, version, state: applyChanges(world.state, back), acts: world.acts.filter(({ seq }) => seq <= version) };
}

/** payload 里点了名的编号。 */
function named(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === 'string') found.add(value);
  else if (value && typeof value === 'object') for (const one of Object.values(value)) named(one, found);
  return found;
}

/** 改动记录里这几句已经写在“带来的变化”里，不再列一遍。 */
export const ELSEWHERE = '因别处的改动：';
/** 改的不是这条需求，它的预计却变了：在它的变更记录里也留一句，写明是谁的什么改动带来的。 */
interface Moved { id: Id; name: string; forecast: [Id | null, Id | null]; forecastText: string; isNew: boolean }
function ripples(targets: readonly Moved[], state: State, logs: readonly LogLine[], what: string): LogLine[] {
  const own = new Set(logs.map(({ demandId }) => demandId)), [first] = logs;
  return targets.flatMap(({ id, name, forecast: [was, now], forecastText, isNew }): LogLine[] => {
    const { demandId } = state.contents[state.targets[id].contentId];
    return isNew || was === now || own.has(demandId) || !first ? [] : [{
      ...first, kind: 'target', objId: id, demandId, reason: '', text: `${name}：预计班次 ${forecastText}，${ELSEWHERE}${what}`
    }];
  });
}

const clockText = (at: string) => `${Number(at.slice(5, 7))} 月 ${Number(at.slice(8, 10))} 日 ${at.slice(11, 16)}`;

/** 409 的 details：谁、什么时候、改了哪几样。发出去以前要按看的人过滤。 */
export interface Conflicts { conflicts: Act[] }

function conflict(acts: Act[], lent: Touched = () => false): ApiError {
  const last = acts.at(-1)!;
  const what = last.changes.every(lent) ? '这里沿用的内容' : '同一项内容';
  const more = acts.length > 1 ? `，另有 ${acts.length - 1} 次改动` : '';
  return new ApiError(
    409, 'VERSION_CONFLICT',
    `${last.byName}在 ${clockText(last.at)} 改过${what}（${last.title}）${more}。请核对最新内容后再保存`,
    { conflicts: acts } satisfies Conflicts
  );
}
/** 等级不够：差几级，名单里找谁。 */
export function tooLow(state: State, reason: string, need: number, have: number): ApiError {
  const found = holders(state, need);
  const names = found.slice(0, 3).map(({ name }) => name).join('、');
  const who = found.length ? `名单里有${names}${found.length > 3 ? `等 ${found.length} 人` : ''}` : '名单里还没有这一级的人';
  return new ApiError(403, 'FORBIDDEN', say.sp(`${reason}。${who}`), { need, have, holders: found });
}
const outdated = () => new ApiError(409, 'VERSION_CONFLICT', '数据已整体更新，请刷新页面后再试', { conflicts: [] });

export function createWriter({ worlds, store, clock, rules, send, log }: {
  worlds: Worlds;
  store: StoreProvider;
  clock: Clock;
  rules?: AccountRules;
  send?: SendNotices;
  log?: (event: string, details: Record<string, unknown>) => void;
}) {
  // 写入一次一个：查冲突和落库之间不会插进别的写入
  let tail: Promise<unknown> = Promise.resolve();
  const queue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work, work);
    tail = next.catch(() => undefined);
    return next;
  };

  /**
   * 更正了任务、请假的日子，动到的每一天都重算。没有记录的那几天没什么可换。
   * 体验实例带着起点以前的人力记录，那几天没有当时的数据可看，按现在的算。
   */
  async function redo(world: World, next: State, days: readonly Day[]): Promise<Edits> {
    const had = await worlds.frozen(world, days[0], days.at(-1)!), some = days.filter((day) => had[day]), then = new Map<Day, State>();
    for (const day of some) if (day < world.base.day) then.set(day, await worlds.at(day).then(({ state }) => state, (error) => {
      if (error instanceof ApiError) return world.state;
      throw error;
    }));
    for await (const { day, state } of worlds.each(some.filter((day) => day >= world.base.day))) then.set(day, state);
    const again = recount(world.state, next);
    return Object.fromEntries(some.flatMap((day) => {
      const fix = again(had[day], day, then.get(day)!);
      return fix ? [[day, fix]] : [];
    }));
  }

  let retryAt = 0;
  /** 旧库第一次用 2.2.0 打开，赶在每天的事前面做一次；写进库就是做过了。 */
  let carriedOver = false;
  async function carryOver(): Promise<void> {
    if (carriedOver) return;
    const world = await worlds.now();
    const old = (await store.schemaHistory()).some(({ version }) => version < 5);
    if (old && !world.acts.some(({ type }) => type === CARRIED)) {
      const entry = await carried(world, worlds, clock.now());
      await worlds.commit(entry);
      log?.('upgrade-tasks', { tasks: entry.payload.logs.length });
    }
    carriedOver = true;
  }
  /** 新的一天第一次有人用、或者定时器到点时做一次。写进库就是做过了，重启、同时来几个请求都不会再做。 */
  async function newDay(): Promise<void> {
    await carryOver();
    const world = await worlds.now();
    if (world.day >= world.state.today || Date.now() < retryAt) return;
    try {
      const { entry, notices, frozen } = await dayWork(
        world,
        // 平时先换日再存今天的改动。上一次换日没成、又存过东西的，昨天要单独读，不把今天的混进去
        async (day) => (world.acts.at(-1)?.at.slice(0, 10) ?? '') > day ? (await worlds.at(day)).state : world.state,
        (link) => store.hasNotification('calendar-ending', hrefText(link, world.state)),
        clock.now()
      );
      const { act, world: after } = await worlds.commit(entry, {
        frozen,
        settled: settled(world.acts, { ...world.state, today: world.day }, world.state),
        notices: notices.map((notice) => toNotification(notice, entry.payload.type, entry.at, world.state))
      });
      send?.(after.state, notices, act.type);
      log?.('daily', { date: act.target.id, from: world.day, frozen: frozen.length, notices: notices.length });
    } catch (error) {
      // 每天的事坏了不能连累别的：照常能看能写，过一会儿再试
      retryAt = Date.now() + RETRY_MS;
      log?.('daily-error', { date: world.state.today, message: error instanceof Error ? error.stack ?? error.message : String(error) });
    }
  }
  /** 停过几天的：先让人能用，再接着补那几天的冻结。算一天让一步，别的请求不用等；算完一起存。 */
  async function fill(): Promise<void> {
    try {
      const rows: [Day, FrozenRow][] = [];
      const world = await worlds.now();
      const days = gaps(world);
      if (!days.length) return;
      const at = clock.now();
      for await (const { day, state } of worlds.each(days)) {
        rows.push([day, { data: freeze(state, day), dataVersion: world.version, frozenAt: at }]);
        await breathe();
      }
      await queue(async () => worlds.commit(filled(await worlds.now(), clock.now()), { frozen: rows }));
      log?.('daily-filled', { from: days[0], to: days.at(-1), days: days.length });
    } catch (error) {
      filledOn = '';
      retryAt = Date.now() + RETRY_MS;
      log?.('daily-error', { message: error instanceof Error ? error.stack ?? error.message : String(error) });
    }
  }
  /** 旧版冻结的那些天补上归属，汇报才说得清哪天算哪个组。逐天看当时的数据，算一天让一步；补过的不再补。 */
  async function trace(): Promise<void> {
    try {
      const world = await worlds.now(), all = await worlds.frozen(world, '', addDays(world.state.today, -1));
      const days = Object.keys(all).filter((day) => !all[day].full).sort();
      if (!days.length) return;
      const rows = new Map<Day, FrozenDay>(), at = clock.now(), since = days.filter((day) => day >= world.base.day);
      for await (const { day, state } of worlds.each(since)) {
        rows.set(day, traced(all[day], day, state));
        await breathe();
      }
      // 起点以前的：1.x 升上来的能重放，别的没有当天的数据
      for (const day of days) if (day < world.base.day) {
        rows.set(day, traced(all[day], day, await worlds.at(day).then(({ state }) => state, (error) => {
          if (error instanceof ApiError) return undefined;
          throw error;
        })));
        await breathe();
      }
      await queue(async () => {
        const now = await worlds.now();
        // 算的这会儿有人更正过的那几天，下次再补
        const again = new Set(now.acts.flatMap(({ seq, days: hit }) => seq > world.version ? hit ?? [] : []));
        const frozen = [...rows].filter(([day]) => !again.has(day)).map(([day, data]): [Day, FrozenRow] => [day, { data, dataVersion: world.version, frozenAt: at, corrected: true }]);
        return worlds.commit(filled(now, clock.now(), '已补齐以前人力记录的归属'), { frozen });
      });
      log?.('daily-traced', { from: days[0], to: days.at(-1), days: days.length });
    } catch (error) {
      log?.('daily-error', { message: error instanceof Error ? error.stack ?? error.message : String(error) });
    }
  }
  let filledOn: Day = '';
  let filling = Promise.resolve();

  /** 当天的数据。换日的事没做的先做。 */
  async function today(): Promise<World> {
    if (!carriedOver) await queue(carryOver);
    let world = await worlds.now();
    if (Date.now() < retryAt) return world;
    if (world.day < world.state.today) {
      await queue(newDay);
      world = await worlds.now();
    }
    if (filledOn !== world.state.today && world.day >= world.state.today) {
      filledOn = world.state.today;
      filling = fill().then(trace);
    }
    return world;
  }

  // 先认是不是同一份数据：整库换过以后，版本号可能碰巧也对得上
  const known = (world: World, baseVersion: number, mark: string) => {
    if (mark !== world.base.mark) throw swapped();
    if (baseVersion > world.version || baseVersion < world.base.seq) throw outdated();
  };
  /** 要改的这几条、填的时候照着的那几处，打开以后有没有别人改过。 */
  function unchanged(world: World, baseVersion: number, changes: readonly Change[], lent?: Touched): void {
    const keys = new Set(changes.filter(counts).map(({ key }) => key));
    const acts = changedSince(world, baseVersion, (change) => keys.has(change.key) || !!lent?.(change));
    if (acts.length) throw conflict(acts, lent);
  }
  // 排队的时候名单可能刚被改过，按现在的算
  const meIn = (state: State, { person }: Actor) => person ? state.people[person.id] ?? null : null;

  /** 从 Excel 导入：和别的写入排一个队，一份文件一条记录，批次一起写。 */
  async function load<T extends Loaded>({ actor, client, baseVersion, mark, reason, make }: LoadRequest<T>) {
    const world = await worlds.now();
    const { state } = world;
    known(world, baseVersion, mark);
    const result = make(world);
    const { title, lines, logs, notices } = result;
    const next = worlds.dress(result.after);
    const changes = diffState(state, next);
    // 校验以后有人保存过：照校验时的数据再算一遍，那时要改的、现在要改的，都不能是别人刚改过的
    if (baseVersion < world.version) {
      const then = rewind(world, baseVersion);
      const seen = make(then);
      // 那时要新加的不算：编号是当时排的，现在可能是别人刚加的另一条
      const planned = diffState(then.state, worlds.dress(seen.after)).filter((change) => change.field !== undefined || 'before' in change);
      unchanged(world, baseVersion, [...planned, ...changes]);
      // 别处的改动也会让要写的几行变，比如同名的人刚被别人加进来了
      if (JSON.stringify(seen.shown) !== JSON.stringify(result.shown)) {
        throw new ApiError(409, 'VERSION_CONFLICT', '校验以后看板数据有变化，会写入的内容和刚才看到的不一样，请重新核对', { conflicts: [] });
      }
    }
    const me = meIn(state, actor);
    const at = clock.now();
    const by = { at, by: actor.key, byName: me?.name ?? actor.name, client, baseVersion };
    const batch = { ...by, reason, ...result.batch };
    const impact = within({ state: next, me }, () => diff(calc(state), calc(next)));
    // 内容和现在一样：只记这一批，不写改动记录，版本不动
    if (!changes.some(({ key }) => key !== 'seq'))
      return { result, version: world.version, importId: (await store.commit({ batch })).importId };
    const committed = await worlds.commit(
      {
        ...by,
        roles: me?.roles ?? [],
        level: actor.level,
        kind: 'act',
        target: { type: 'import', id: '' },
        reason,
        payload: { type: IMPORTED, title, changes, logs: [...logs, ...ripples(impact.targets, next, logs, title)], lines },
      },
      { notices: notices.map((notice) => toNotification(notice, IMPORTED, at, next)), settled: settled(world.acts, state, next), batch }
    );
    send?.(committed.world.state, notices, IMPORTED);
    return { result, version: committed.world.version, importId: committed.importId };
  }

  async function act({ type, payload, baseVersion, mark, actor, client, preview, saveId, source }: ActRequest) {
    const world = await worlds.now();
    const { state } = world;
    known(world, baseVersion, mark);
    const me = meIn(state, actor);
    // 更正每天的人力记录：手上只有近一段，更早的照选的日子到库里取，整段一起算
    const need = REWRITES.has(type) && actor.level >= 4 ? needOf({ from: payload.from as Day, to: payload.to as Day }) : null;
    const older = need && await worlds.frozen(world, need.from, need.to);
    const ctx: Ctx = { state, me, past: world.past, first: world.first, ...older ? { older } : {}, logs: [...world.logs], ...rules ? { rules } : {}, ...source };
    const pointed = named(payload);
    // 说的是一条加入申请：那个人被别人办过了，也要说得出是谁、什么时候
    const asked = state.applies[String(payload.applyId)]?.empNo;
    for (const { id, empNo } of Object.values(state.people)) if (asked && empNo === asked) pointed.add(id);
    // 刚加入的人进哪个组由别人定，等级够也不能自己办（1.2.0 照旧）
    const { personId, groupId, joins, apart } = payload;
    const own = type === 'apply.keep' ? asked && asked === me?.empNo
      : personId === me?.id && (type === 'group.member'
        || type === 'person.edit' && (groupId !== undefined && groupId !== me?.groupId || Array.isArray(joins) && joins.length > 0 || apart));
    if (me && own) {
      const why = within(ctx, () => notOwn(state, me, me.id));
      if (why) throw new ApiError(403, 'FORBIDDEN', why);
    }
    const late: Touched = ({ key }) => pointed.has(key.slice(key.indexOf('/') + 1));

    const can = within(ctx, () => plan.can(type, payload));
    if (!can.ok) {
      if (can.code === 'type') throw new ApiError(404, 'NOT_FOUND', can.reason);
      if (can.code === 'level') throw tooLow(state, can.reason, can.need, actor.level);
      if (can.code === 'me') throw new ApiError(403, 'FORBIDDEN', can.reason);
      if (can.code === 'train' || can.code === 'role' || can.code === 'group')
        throw new ApiError(403, 'FORBIDDEN', can.reason, { need: can.need, have: actor.level });
      const acts = changedSince(world, baseVersion, late);
      if (acts.length) throw conflict(acts);
      if (can.code === 'gone') throw new ApiError(404, 'NOT_FOUND', can.reason);
      return invalid(can.reason, { errors: [{ field: can.field ?? null, text: can.reason }] });
    }

    const lent = baseVersion < world.version ? within(ctx, () => borrowed(state, type, payload)) : undefined;
    let result: ReturnType<typeof simulate>;
    let next = state;
    let changes: Change[] = [];
    try {
      result = within(ctx, () => simulate(type, payload, me, !preview));
      if (result.ok) {
        next = worlds.dress(result.state);
        changes = diffState(state, next);
      }
    } catch (error) {
      // 填得不对的，上面按字段表和各操作的检查都拦下了。到这里是规则自己出错，写成“填写有误”会把毛病藏起来
      log?.('act-error', { type });
      throw new ApiError(500, 'INTERNAL_ERROR', '服务端出现异常，未保存', {}, { cause: error });
    }
    const { errors, warnings, needReason } = result;
    const checks = { errors, warnings, needReason, force: result.ok && result.force, forceText: result.ok ? result.forceText : '' };
    const onlyReason = result.ok && errors.length > 0 && errors.every(({ field }) => field === 'reason') && !!needReason;
    if (!result.ok || errors.length && !(preview && onlyReason)) {
      // 缺的只是原因，也可能是别人改了规则、照旧数填的才显得动了日期
      const acts = changedSince(world, baseVersion, (change) => !!lent?.(change) || !onlyReason && late(change));
      if (acts.length) throw conflict(acts, lent);
      return invalid(errors.map(({ text }) => text).join('；') || '检查没有通过', checks);
    }

    unchanged(world, baseVersion, changes, lent);
    const { receipt, logs, notices } = result;
    // 更正过去的事：动到的每一天都换，别的天不动。只改每日记录的自己算好了；改了任务、请假的，以当天的记录为底加减
    const fixes = result.edits ?? (result.again?.length ? await redo(world, next, result.again) : {});
    // 人力记录不在改动里：打开以后别人更正过同几天的，也要先看过再存
    if (result.edits) {
      const who = (lines: readonly LogLine[]) => lines.filter(({ kind }) => kind === 'person').map(({ objId }) => objId), mine = who(logs);
      const acts = world.acts.filter((act) => {
        const theirs = who(act.logs);
        return act.seq > baseVersion && act.days?.some((day) => fixes[day]) && (!mine.length || !theirs.length || theirs.some((id) => mine.includes(id)));
      });
      if (acts.length) throw conflict(acts);
    }
    const past = result.edits || result.again ? Object.fromEntries(Object.entries(fixes).map(([date, { data }]) => [date, data])) : undefined;
    const told = notices.map(({ to }) => ({ to, name: next.people[to]?.name ?? to }));
    const same = {
      version: world.version,
      since: world.version,
      receipt,
      changes: [] as Change[],
      notices: told,
      ...checks,
      ...past ? { past } : {}
    };
    if (preview) return { ...same, changes };
    // 什么都没变：不留一条空记录，版本不动
    if (!changes.some(({ key }) => key !== 'seq') && !logs.length && !Object.keys(fixes).length) return { ...same, notices: [] };

    const at = clock.now();
    const by = { at, by: actor.key, byName: me?.name ?? actor.name, client, baseVersion };
    const committed = await worlds.commit(
      {
        ...by,
        roles: me?.roles ?? [],
        level: actor.level,
        kind: 'act',
        target: targetOf(logs, receipt.link),
        reason: logs.find(({ reason }) => reason)?.reason ?? (typeof payload.reason === 'string' && payload.reason.trim() || null),
        payload: {
          type,
          title: receipt.title,
          changes,
          logs: [...logs, ...ripples(result.impact.targets, next, logs, logs[0]?.text ?? '')],
          lines: [...receipt.changes ?? [], ...result.again ? replacedLines(fixes, next) : []],
          ...Object.keys(fixes).length ? { replaced: Object.fromEntries(Object.entries(fixes).map(([date, { replaced }]) => [date, replaced])) } : {},
          ...saveId ? { saveId } : {}
        },
      },
      {
        notices: notices.map((notice) => toNotification(notice, type, at, next)),
        settled: settled(world.acts, state, next),
        frozen: Object.entries(past ?? {}).map(
          ([date, data]) => [date, { data, dataVersion: world.version, frozenAt: at, corrected: true }]
        )
      }
    );
    send?.(committed.world.state, notices, type);
    return { ...same, version: committed.world.version, changes: committed.act.changes };
  }

  return {
    today,
    act: (request: ActRequest) => queue(async () => {
      await newDay();
      return act(request);
    }),
    load: <T extends Loaded>(request: LoadRequest<T>) => queue(async () => {
      await newDay();
      return load(request);
    }),
    filled: () => filling,
    /** 整库换掉：和保存排一个队，换完以后都从新的读。排队的时候别人先换了的，不再换。 */
    swap: async <T>(mark: string, load: () => Promise<T>): Promise<T> => {
      await filling;
      return queue(async () => {
        if (mark !== (await worlds.now()).base.mark) throw swapped();
        try { return await load(); } finally { worlds.forget(); }
      });
    },
    /** 现在排着的都存完了。 */
    saved: () => tail,
  };
}
export type Writer = ReturnType<typeof createWriter>;

/** 这次操作说的是哪个对象，改动记录按它写。 */
function targetOf(logs: readonly LogLine[], link: unknown): { type: string; id: Id } {
  if (logs.length) return { type: logs[0].kind, id: logs[0].objId };
  const { kind, id, page } = (link ?? {}) as { kind?: string; id?: string; page?: string };
  return kind && id ? { type: kind, id } : { type: 'page', id: page ?? '' };
}
