import type { Snapshot } from '../data/replay.ts';
import type { Entry } from '../data/store.ts';
import { holders, isConfigAdmin, onRoster } from '../server/permissions.ts';
import { dayText } from './audit.ts';
import { confirmKey, fieldNames, groupFields, trainYear, type ConfirmGroup } from './calendar-confirm.ts';
import type { CalendarResult } from './calendar.ts';
import { intakeStarts, pendingIntakes, type Intake } from './intake.ts';
import type { Level, WorkPool } from './model.ts';
import { poolCap } from './pools.ts';
import { defaultRoleLevels, effectiveLevel, effectiveRoleLevels, toolRoles, type AccountRules } from './role-levels.ts';

/** 准备清单（5.24、7.17 节，D-175）：每次按现有数据算，不存“做完了没有”。纯函数，不碰库。 */

type Scope = { state: Snapshot; today: string; calendar: CalendarResult };
export type ReadinessKey = 'capacity' | 'plan' | 'test' | 'leaders' | 'intake' | 'handover';
export type ReadinessStatus = 'done' | 'todo' | 'na';

/** 各项谁看得到（7.17 节）：第 1 项 3 级，第 2 项 4 级，第 3～5 项 3 级，第 6 项 5 级。 */
const minimumOf: Record<ReadinessKey, Level> = { capacity: 3, plan: 4, test: 3, leaders: 3, intake: 3, handover: 5 };
const requiredKeys: readonly ReadinessKey[] = ['capacity', 'plan', 'test'];

/** 日历里一班的来源（GET /calendar 每一班的 source，calendarDetails 算的）。 */
export interface CalendarRow { train: string; release?: string; depart?: boolean; params?: Record<string, unknown>; source: Record<string, { kind: string; byName?: string; at?: string; importId?: number }> }

/** 一格现在的值：发布日、是否发车在班次上，其余在 params 里；分摊 params 里没有，不给值（R-01）。 */
const cellOf = (row: CalendarRow, field: string): unknown =>
  field === 'releaseDate' ? row.release : field === 'depart' ? row.depart : row.params?.[field];

export interface ReadinessItem {
  key: ReadinessKey;
  required: boolean;
  status: ReadinessStatus;
  title: string;
  /** 现状一句。 */
  text: string;
  /** 小字；没有的是 null。 */
  note: string | null;
  /** 右下角“谁能做”。 */
  who: string;
  minimum: Level;
  [extra: string]: unknown;
}

const names = (rows: readonly { name: string }[]) => rows.map(({ name }) => name).join('、');

/** 涉及的年度（7.17 节，D-175 补定 ①）：这一年度至少有一班的发布日不早于今天；第一班、最后一班是日历里这一年度的。 */
export function readinessYears({ calendar, today }: Pick<Scope, 'calendar' | 'today'>) {
  const years = new Map<number, { year: number; first: string; last: string; involved: boolean }>();
  for (const train of calendar.trains) {
    const year = trainYear(train.train);
    if (!year) continue;
    const row = years.get(year) ?? { year, first: train.train, last: train.train, involved: false };
    row.last = train.train;
    if ('release' in train && train.release >= today) row.involved = true;
    years.set(year, row);
  }
  return [...years.values()].filter(({ involved }) => involved).map(({ year, first, last }) => ({ year, first, last }));
}

/** 第一项意义下有产能的池：不是待确认池，准备期（今天到日历最后一天）里至少有一个工作日产能大于 0。 */
function staffedPools({ state, today, calendar }: Scope) {
  const pools = [...state.pools.values()].map(({ value }) => value).filter((pool) => !pool.pending);
  const people = [...state.people.values()].map(({ value }) => value);
  const leaves = [...state.leaves.values()].map(({ value }) => value);
  const days = calendar.workdays.between(today, calendar.workdays.range.to);
  return { pools, staffed: pools.filter((pool) => days.some((date) => poolCap(pool, date, people, leaves) > 0)) };
}

function requiredStatus(scope: Scope) {
  const { staffed } = staffedPools(scope);
  const years = readinessYears(scope);
  const confirmed = (group: ConfirmGroup): ReadinessStatus => !years.length ? 'na'
    : years.every(({ year }) => scope.state.confirmations.has(confirmKey(year, group))) ? 'done' : 'todo';
  return {
    capacity: (['开发', '测试'] as const).every((category) => staffed.some((pool) => pool.category === category)) ? 'done' as const : 'todo' as const,
    plan: confirmed('plan'), test: confirmed('test'),
  };
}

/** `GET /session` 的 `readinessNeeded`：必要三项有没做完的（对所有人一样，必要项做完清单就收起，5.24 节）。 */
export function readinessNeeded(scope: Scope): boolean {
  return Object.values(requiredStatus(scope)).includes('todo');
}

export interface ReadinessOptions {
  /** 调用的人的等级；不到 3 级是空清单。 */
  level: Level;
  /** 调用的人的人员 id，待纳入那一项标 `mine`。 */
  me?: string;
  rules?: AccountRules;
  /** 从旧版升级来的升级时间（store.upgradedAt），新库是 null。 */
  upgradedAt: string | null;
  /** GET /calendar 的每一班（带 source）；不给的，第 2、3 项不写来源。 */
  calendarRows?: readonly CalendarRow[];
  /** 默认值从哪来：builtin 内置、file 日历文件；和默认的全量测试人天。 */
  defaults?: { from: 'builtin' | 'file'; fullTestPersonDays: number };
}

export function readiness(scope: Scope, entries: readonly Entry[], options: ReadinessOptions) {
  const { state } = scope;
  const { level, rules } = options;
  const years = readinessYears(scope);
  const yearText = years.map(({ year }) => year).join('、');
  const required = requiredStatus(scope);
  const { pools, staffed } = staffedPools(scope);
  const roster = onRoster(scope);
  const defaultName = options.defaults?.from === 'file' ? '日历文件默认' : '内置默认';

  // 第 1 项：开发、测试各有一个有产能的池
  const joinedIds = new Set(intakeStarts(entries).map(({ personId }) => personId));
  const selfJoined = roster.filter((person) => joinedIds.has(person.id) && !person.poolId);
  const count = (category: string) => staffed.filter((pool) => pool.category === category).length;
  const parts = (['开发', '测试'] as const).map((category) => {
    const all = pools.filter((pool) => pool.category === category).length;
    return !all ? `还没有${category}组` : count(category) ? `${category} ${count(category)} 个组有人手` : `${category} ${all} 个组还没有人手`;
  });
  const capacity = {
    status: required.capacity, title: '开发、测试各有一个有人手的组',
    text: required.capacity === 'done' ? `开发 ${count('开发')} 个组、测试 ${count('测试')} 个组有人手；SE 组另算。`
      : `${pools.length ? `${parts.join('；')}。` : '还没有组。'}${selfJoined.length ? `名单里有 ${selfJoined.length} 人自己加入了，都还没分到组。` : ''}`,
    note: required.capacity === 'done' ? null : (() => {
      const [y, m, d] = scope.calendar.workdays.range.to.split('-').map(Number);
      return `从今天到日历最后一天（${y} 年 ${m} 月 ${d} 日）都算。按人数算的组看人数档，按名单算的组看进组离组日和比例；请假不算，还没定组的任务不算。`;
    })(),
    who: level >= 4 ? '建组 3 级 · 导入 4 级' : '建组 3 级',
    pools: { 开发: count('开发'), 测试: count('测试') },
    selfJoined: selfJoined.map(({ id, name }) => ({ id, name })),
  };

  // 第 2、3 项：确认发布计划、确认测试和修问题的人天
  const confirmItem = (group: ConfirmGroup) => {
    const status = required[group];
    const confirmations = years.map(({ year }) => {
      const entry = state.confirmations.get(confirmKey(year, group));
      return entry ? { year, status: '已确认' as const, by: entry.by, byName: entry.byName, at: entry.at,
        trains: Object.keys((entry.payload.values ?? {}) as object).length } : { year, status: '未确认' as const };
    });
    // 标题和确认按钮取涉及的年度里第一个还没确认这一组的；rest 是其余没确认的（5.24 节，2026-12-17 Codex 验收后架构师定）
    const [year, ...rest] = confirmations.filter((row) => row.status === '未确认').map((row) => row.year);
    // 小字的“现在 N 班……”只数标题那一年的班（5.24 节，2026-12-17 Codex 验收后架构师定）；都确认了的不写小字
    const trains = (options.calendarRows ?? []).filter(({ train }) => trainYear(train) === year);
    // 覆盖了默认值的格子（网页改的、导入的）；都是默认值的，小字照 5.24 节写
    const overrides = trains.flatMap((row) => groupFields[group].flatMap((field) => {
      const source = row.source[field];
      return source && (source.kind === 'manual' || source.kind === 'import')
        ? [{ train: row.train, field, name: fieldNames[field], kind: source.kind, byName: source.byName, at: source.at, importId: source.importId, value: cellOf(row, field) }] : [];
    }));
    const allDefault = !!options.calendarRows && !overrides.length;
    const note = !allDefault || !trains.length ? null : group === 'plan' ? `现在 ${trains.length} 班都是${defaultName}。`
      : `现在每班全量测试 ${options.defaults?.fullTestPersonDays ?? ''} 人天，是${defaultName}。测试的人少时，全量测试那几天会超出，要按实际定。`;
    const done = confirmations.flatMap((row) => row.status === '已确认'
      ? [`${years.length > 1 ? `${row.year} 年度：` : ''}${row.byName} ${dayText(row.at.slice(0, 10))}确认，${row.trains} 班的值都记下了。`] : []);
    return {
      status, title: `确认 ${year ?? yearText} 年度的${group === 'plan' ? '发布计划' : '测试和修问题的人天'}`, year, rest,
      text: status === 'done' ? `${done.join('')}以后再改不撤销确认，改的那一格写明是谁改的。`
        : status === 'na' ? '日历里没有要确认的班次。'
          : group === 'plan' ? '发布日、众测天数、云侧提前天数、是否发车。确认只是标记，不改数。' : '全量测试天数、全量测试人天和分摊、开发修问题人天和分摊。',
      note: status === 'done' ? null : note, who: `${minimumOf[group]} 级`, confirmations, overrides,
    };
  };

  // 第 4 项：有产能的池都指定了组长（组长要在册，D-175 补定 ②）
  const leaderless = staffed.filter((pool) => !roster.some((person) => person.id === pool.leader));
  const leaders = {
    status: !staffed.length ? 'na' as const : leaderless.length ? 'todo' as const : 'done' as const,
    title: '有人手的组都指定了组长',
    text: !staffed.length ? '还没有有人手的组，建组以后再看。'
      // 一个有组长的都没有的，不写“N 个池里 0 个有组长”（R-30）
      : leaderless.length === staffed.length ? `${names(leaderless)}${staffed.length > 1 ? '都' : ''}还没有组长。组长本人不算进组里人手也可以。`
      : leaderless.length ? `${staffed.length} 个组里 ${staffed.length - leaderless.length} 个有组长；${names(leaderless)}还没有。组长本人不算进组里人手也可以。`
        : `${staffed.length} 个有人手的组都有组长。`,
    note: null, who: '3 级', missing: leaderless.map(({ id, name }: WorkPool) => ({ id, name })),
  };

  // 第 5 项：等着纳入的人都处理完了（7.21 节）
  const intakes: (Intake & { mine: boolean })[] = pendingIntakes(scope, entries, rules)
    .map((row) => ({ ...row, mine: row.handlers.some(({ id }) => id === options.me) }));
  const chose = intakes.filter(({ pool }) => pool);
  const unsure = intakes.filter(({ pool }) => !pool);
  const intake = {
    status: intakes.length ? 'todo' as const : 'done' as const, title: '新加入、还没分组的人都处理完了',
    text: !intakes.length ? '没有等分组的人。' : [
      // 看的人是申请人本人的，整句用“你”（7.21 节，2026-12-17 Codex 验收后架构师定）
      ...chose.map(({ person, pool }) => person.id === options.me ? `你等着分到${pool!.name}（你自己选的）。` : `${person.name}等着分到${pool!.name}（他自己选的）。`),
      // 选了“不知道”的本人看时写“你”（5.24 节，2026-12-17 架构师定）
    ...(unsure.length ? [`${names(unsure.map(({ person }) => person.id === options.me ? { ...person, name: '你' } : person))}自己加入了，等着分组。`] : []),
      ...(pools.length ? [] : ['还没有组，先建组再分组。']),
    ].join(''),
    note: intakes.length ? '办理时也可以选“不分组”，这一条就结束。' : null,
    who: '能办理分组的人（3 级）', intakes,
  };

  // 第 6 项：除了配置管理员，有人接手日常维护（D-175 补定 ③）
  const loginable = roster.filter((person) => !rules || (person.empNo && !isConfigAdmin(person, rules)))
    .map((person) => ({ id: person.id, name: person.name, level: effectiveLevel(person, state.roleLevels, rules) }));
  const four = loginable.filter((person) => person.level >= 4);
  const three = loginable.filter((person) => person.level === 3);
  const levels = effectiveRoleLevels(state.roleLevels, rules);
  const handover = {
    status: four.length ? 'done' as const : 'todo' as const, title: '除了配置管理员，有人接手日常维护',
    text: four.length ? `发布计划（4 级）：${names(four)}。${three.length ? `测试人天、各组和名单（3 级）：另有 ${names(three)}。` : ''}`
      : `发布计划要 4 级：还没有人。${three.length ? `测试人天、各组和名单（3 级）：${names(three)}。` : '测试人天、各组和名单要 3 级：还没有人。'}`,
    note: rules ? '按能登录的人算：要有工号，配置管理员不算。' : null,
    who: '5 级', four, three,
    // 自己加入的人、在等审批的申请（网页写在现状里，5.24 节）
    joined: loginable.filter((person) => joinedIds.has(person.id) && person.level < 3),
    waiting: [...state.joins.values()].filter((join) => join.status === '待批' && join.pending.length)
      .map((join) => ({ id: join.id, name: join.name, roles: join.pending.map((role) => ({ role, level: levels[role] })) })),
  };

  const all: ReadinessItem[] = ([['capacity', capacity], ['plan', confirmItem('plan')], ['test', confirmItem('test')],
    ['leaders', leaders], ['intake', intake], ['handover', handover]] as const)
    .map(([key, item]) => ({ key, required: requiredKeys.includes(key), minimum: minimumOf[key], ...item }));
  const sees = (item: ReadinessItem) => level >= 3 && level >= item.minimum;
  // 看不到的必要项，清单下写块头（5.24、5.27 节）：“发布计划要 4 级确认：开发经理、开发组长（名单里有 ……）。你现在 3 级。”
  const hidden = level < 3 ? [] : all.filter((item) => item.required && !sees(item)).map((item) => {
    const { people, text } = holders(scope, item.minimum, rules);
    return { key: item.key, title: item.title, minimum: item.minimum,
      roles: toolRoles.filter((role) => (item.minimum === 5 || role !== '管理员') && levels[role] >= item.minimum), holders: people, holdersText: text };
  });
  return {
    level, years, upgradedAt: options.upgradedAt,
    /** 必要三项里没做完的项数（不看等级；涉及两个年度的，各要两个年度都确认了才算做完）。 */
    requiredTodo: all.filter((item) => item.required && item.status === 'todo').length,
    /** 对应表是不是默认的（清单下那一句）。 */
    defaultRoleLevels: JSON.stringify(state.roleLevels) === JSON.stringify(defaultRoleLevels),
    items: all.filter(sees), hidden,
  };
}
