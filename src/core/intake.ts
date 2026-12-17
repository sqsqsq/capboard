import { replay, type Snapshot } from '../data/replay.ts';
import type { Entry } from '../data/store.ts';
import { holders, isConfigAdmin, minimum, onRoster, type Holder } from '../server/permissions.ts';
import { effectiveLevel, type AccountRules } from './role-levels.ts';

/** 待纳入（7.21 节，D-176）：算出来的，不存表。 */
export interface Intake {
  person: { id: string; name: string };
  /** 产生这条待纳入的加入申请。 */
  joinId: string;
  /** 他选的池；选了“不知道”的、池后来没了的是 null（待确认池照旧算选了）。 */
  pool: { id: string; name: string } | null;
  /** 产生的那次写入的时间和人员记录的 seq。 */
  since: string;
  seq: number;
  /** 找到的那一档：1 选的池的组长，2 其余能办理的人，3 配置管理员；一个都没有是 null。 */
  tier: 1 | 2 | 3 | null;
  handlers: Holder[];
  /** 能办理的全部人数（三档合起来）。 */
  eligible: number;
}

/** GET /intake 的 noPoolsThen：重放到那条 join.request 时一个已确认的池都没有（纳入抽屉写“那时还没有池可选”，5.25 节）。
 *  要整个重放一遍，只在 GET /intake 里算，不放进 pendingIntakes（每次写入的通知都调它）。 */
export function withNoPoolsThen(entries: readonly Entry[], intakes: Intake[]) {
  const joinIds = new Set(intakes.map(({ joinId }) => joinId));
  const result = new Map<string, boolean>();
  if (joinIds.size) replay(entries, (entry, state, run) => {
    if (entry.kind === 'join.request' && joinIds.has(entry.target.id) && !result.has(entry.target.id)) {
      result.set(entry.target.id, ![...state.pools.values()].some(({ value }) => !value.pending));
    }
    run();
  });
  return intakes.map((intake) => ({ ...intake, noPoolsThen: result.get(intake.joinId) ?? false }));
}

type Scope = { state: Snapshot; today: string };

/** 待纳入从哪次写入起：join.request（部分或全部马上生效）、join.approve 同一次写入里新建了人员（重名认领、给已有的人加角色都不是新建）。 */
export function intakeStarts(entries: readonly Entry[]) {
  const ordered = [...entries].sort((a, b) => a.seq - b.seq);
  return ordered.flatMap((entry, index) => {
    const next = ordered[index + 1];
    const id = next?.payload.id;
    return (entry.kind === 'join.request' || entry.kind === 'join.approve') && next?.kind === 'person.upsert'
      && next.at === entry.at && next.by === entry.by && Array.isArray(id) && id[0] === null
      ? [{ joinId: entry.target.id, personId: next.target.id, seq: next.seq, at: next.at }] : [];
  });
}

/** 结束待纳入的写入：所在池改了（网页、CLI、导入都算）、保持不占池。 */
function ends(entry: Entry, personId: string, seq: number): boolean {
  return entry.seq > seq && entry.target.type === 'person' && entry.target.id === personId
    && (entry.kind === 'intake.keep' || entry.kind === 'person.upsert' && (Object.hasOwn(entry.payload, 'poolId') || Object.hasOwn(entry.payload, 'pool')));
}

/**
 * 办理人（7.21 节）：3 级以上、在册（统一账号模式下还要有工号），不算他自己；按档找，找到就停：① 池的组长（他能办理时）；② 其余能办理的人，
 * 不含配置管理员（顺序同 5.27 节块头）；③ 配置管理员。`poolId` 空着的从第 2 档起（role-added 不占池的人也这样找）。
 */
export function intakeHandlers(scope: Scope, poolId: string | undefined, exclude: string, rules?: AccountRules) {
  // 统一账号模式下还要有工号：没工号的登不上、收不到，跳过（同 7.18 节“能登录的人”，R-13）；配置管理员都有工号
  const second = holders(scope, minimum.person, rules).people
    .filter(({ id }) => id !== exclude && (!rules || !!scope.state.people.get(id)?.value.empNo));
  const third = onRoster(scope).filter((person) => person.id !== exclude && isConfigAdmin(person, rules))
    .map((person) => ({ id: person.id, name: person.name, level: effectiveLevel(person, scope.state.roleLevels, rules) }))
    .filter(({ level }) => level >= minimum.person);
  const leader = poolId ? scope.state.pools.get(poolId)?.value.leader : undefined;
  const first = [...second, ...third].filter(({ id }) => id === leader);
  const [tier, handlers]: [Intake['tier'], Holder[]] = first.length ? [1, first] : second.length ? [2, second] : third.length ? [3, third] : [null, []];
  return { tier, handlers, eligible: second.length + third.length };
}

/** 现在还等着纳入的人；办理人按现在的权限算（权限变了就重算）。 */
export function pendingIntakes(scope: Scope, entries: readonly Entry[], rules?: AccountRules): Intake[] {
  return intakeStarts(entries).flatMap(({ joinId, personId, seq, at }) => {
    const person = scope.state.people.get(personId)?.value;
    if (!person || (person.leaveDate && person.leaveDate < scope.today) || entries.some((entry) => ends(entry, personId, seq))) return [];
    const chosen = scope.state.joins.get(joinId)?.pool;
    const pool = chosen ? scope.state.pools.get(chosen)?.value : undefined;
    return [{ person: { id: person.id, name: person.name }, joinId, pool: pool ? { id: pool.id, name: pool.name } : null, since: at, seq,
      ...intakeHandlers(scope, pool?.id, personId, rules) }];
  });
}
