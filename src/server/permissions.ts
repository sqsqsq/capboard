import type { Identity, Item, Level, Person, RoleLevels } from '../core/model.ts';
import type { Entry } from '../data/store.ts';
import { defaultRoleLevels, effectiveLevel, effectiveRoleLevels, missingRequiredLevels, roleLevel, toolRole, toolRoles, type AccountRules } from '../core/role-levels.ts';
import { SCHEMA_VERSION } from '../version.ts';
import { ApiError, invalid } from './errors.ts';
import type { View } from './views.ts';

export const minimum = {
  create: 1, saveTrial: 1,
  accept: 3, manageItem: 3, person: 3, leave: 3, parallel: 3, trainTesting: 3, trainDevelopment: 3,
  devEstimate: 3, testEstimate: 3, devNames: 3, testNames: 3,
  legacy: 4, queue: 4, buffer: 4, boarding: 4, train: 4, bufferLine: 4, import: 4,
  roles: 5, correction: 5, join: 5, empNo: 5,
} as const;

export const ownMinimum = {
  request: [1, 4], revokeTrial: [1, 4], execute: [2, 3],
  remainingDevelopment: [2, 3], remainingTesting: [2, 3], acceptance: [2, 3],
} as const;

export type Action = keyof typeof minimum | keyof typeof ownMinimum;
type Actor = Person & Partial<Identity>;

function requiredLevel(action: Action, own: boolean): Level {
  if (action in ownMinimum) return ownMinimum[action as keyof typeof ownMinimum][own ? 0 : 1];
  return minimum[action as keyof typeof minimum];
}

export function requirePermission(person: Actor, action: Action, label: string, context: { own?: boolean } = {}): void {
  const levels = person.roleLevels ?? defaultRoleLevels;
  const required = requiredLevel(action, context.own === true);
  const have = roleLevel(person.roles, levels);
  if (have >= required) return;
  const allowed = toolRoles.filter((role) => levels[role] >= required);
  const roles = [...new Set(person.roles.map(toolRole))];
  const suffix = action === 'accept' ? '。可以在接纳框里试算、保存试算，请 3 级以上的人在排序会上接纳。'
    : action === 'import' ? '。可以只校验，把文件交给 4 级的人导入' : '';
  throw new ApiError(403, 'FORBIDDEN', `${label}需要 ${required} 级（${allowed.join('、')}），你现在是 ${have} 级（${roles.join('、') || '无工具角色'}）${suffix}`,
    { required, have, roles });
}

/** 每个操作的中文名，只写这一份（GET /permissions，D-171）。 */
const actionNames: Record<Action, string> = {
  create: '提需求', saveTrial: '保存试算',
  accept: '接纳、退回、仅跟踪、取消，承诺班次，分配和硬派', manageItem: '改事务状态', person: '建池、改池，维护人员',
  leave: '录请假和借调', parallel: '维护并行任务', trainTesting: '改全量测试天数和人天', trainDevelopment: '改开发修问题人天和分摊',
  devEstimate: '填开发估算', testEstimate: '填测试估算', devNames: '改开发人员', testNames: '改测试人员',
  legacy: '录老工作', queue: '排队、插队、让路', buffer: '动用缓冲', boarding: '封版检查、补填发车报告',
  train: '改发布计划（发布日、众测天数、云侧提前天数、是否发车）和备注', bufferLine: '设缓冲', import: '正式导入',
  roles: '改工具角色、改角色和等级的对应表', correction: '更正已发生的数据', join: '批、驳回加入申请', empNo: '改已有人员的工号',
  request: '改需求、重新提交', revokeTrial: '撤销试算', execute: '操作承接（开始、完成、确认实际人天）、改这条承接的剩余天数',
  remainingDevelopment: '老需求改剩余开发天数', remainingTesting: '老需求改剩余测试天数', acceptance: '登记验收',
};

const ownMeans: Record<keyof typeof ownMinimum, string> = {
  request: '提出人', revokeTrial: '保存这次试算的人', execute: '指定的负责人；没指定的是池的组长',
  remainingDevelopment: '不分本人', remainingTesting: '不分本人', acceptance: '在这条需求的测试名单里的人',
};

/** 说明书 5.27 节“每级能做什么”的原文；`legacy`（网页画第一版）时 2、3 级多一句旧接口的事，库结构 3 的程序不会用到。 */
const levelNames = ['只看', '提需求', '执行', '接纳分配', '统筹', '管理'] as const;
function levelCan(level: Level, legacy: boolean): string {
  return [
    '没登录、还不在名单里；在名单里但一个生效的角色都没有。看各页，试算不保存，校验 Excel、下载模板、导出。登录了的人能加入看板、申请角色',
    '自己的：提需求，改自己提的需求、重新提交；保存、撤销自己的试算',
    `自己的：自己负责的承接，开始、完成、改剩余天数、确认实际人天${legacy ? '。没建池时另有：在测试名单里的需求，登记验收' : ''}`,
    `别人的：接纳、退回、仅跟踪、取消；承诺班次、改承诺；分配和改任何承接、硬派；代点开始完成、改剩余天数${legacy ? '（没建池时另有登记验收、老需求改剩余天数）' : ''}。建池、改池、填人数档、指定组长；加人、入池离池、比例；请假借调、并行任务；纳入自己加入的人。全量测试天数和人天、开发修问题人天和分摊`,
    '别人的：排队、插队、让路，设缓冲、动用缓冲；改任何人的需求、撤销任何人的试算。发布日、众测天数、云侧提前天数、是否发车。录老工作，封版检查、发车报告补填，正式导入',
    '别人的：改人员的工具角色、改这张对应表；批、驳回加入申请；改已有人员的工号；更正已开始、已完成的承接的实际开始日、完成日',
  ][level];
}

/** 需求上的旧接口（改状态、老需求改剩余天数、登记验收）只在第一版的库上有：名单里有人、还没有第二版的数据（2.3 节）。 */
export function legacyItemRoutes(view: Pick<View, 'state' | 'pooled'>): boolean {
  return !view.pooled && view.state.people.size > 0;
}

const legacyOnly: readonly Action[] = ['acceptance', 'remainingDevelopment', 'remainingTesting'];

export interface Holder { id: string; name: string; level: Level }

export function isConfigAdmin(person: Person, rules?: AccountRules): boolean {
  return !!rules && !!person.empNo && rules.admins.includes(person.empNo);
}

/** 在册：离池日期空着或不早于今天（D-73）。 */
export function onRoster(view: Pick<View, 'state' | 'today'>): Person[] {
  return [...view.state.people.values()].map(({ value }) => value).filter((person) => !person.leaveDate || person.leaveDate >= view.today);
}

/**
 * 有这一级的人（5.27 节块头的列人规则）：在册、等级不低于 level；配置管理员不列（5 级的事除外）；
 * 先列正好 level 级的，再列更高的，同一级按名单的顺序。`text` 是“名单里有 ……”那一句。
 */
export function holders(view: Pick<View, 'state' | 'today'>, level: Level, rules?: AccountRules): { people: Holder[]; text: string } {
  const people = onRoster(view).filter((person) => level === 5 || !isConfigAdmin(person, rules))
    .map((person) => ({ id: person.id, name: person.name, level: effectiveLevel(person, view.state.roleLevels, rules) }))
    .filter((person) => person.level >= level)
    .sort((a, b) => a.level - b.level);
  const names = people.map(({ name }) => name);
  const text = !names.length ? '名单里还没有'
    : `名单里有 ${names.length > 5 ? `${names.slice(0, 2).join('、')} 等 ${names.length} 人` : names.join('、')}`;
  return { people, text };
}

/** 403 补上有这一级的人：`details.holders`，message 末尾“名单里有 ……”（D-171、D-183）。只认 requirePermission 抛的（带 required）。 */
export function withHolders(error: unknown, view: Pick<View, 'state' | 'today'>, rules?: AccountRules): unknown {
  if (!(error instanceof ApiError) || error.status !== 403 || typeof error.details.required !== 'number') return error;
  const { people, text } = holders(view, error.details.required as Level, rules);
  return new ApiError(403, error.code, `${error.message}${error.message.endsWith('。') ? '' : '。'}${text}。`, { ...error.details, holders: people });
}

/** GET /permissions：权限表原样下发，网页不另写一份（2.3、5.27、8.2 节，D-171）。 */
export function permissionTable(view: View, rules?: AccountRules) {
  // reachable 只看网页画不画第二版（同网页 poolMode：库结构 >= 2），不跟旧接口的池模式判断走（2026-12-17 架构师补定）
  const legacy = SCHEMA_VERSION < 2;
  const roster = onRoster(view);
  return {
    actions: [
      ...Object.entries(minimum).map(([action, level]) => ({ action, name: actionNames[action as Action], minimum: level, reachable: true })),
      ...Object.entries(ownMinimum).map(([action, [own, other]]) => ({
        action, name: actionNames[action as Action], minimum: own, own, other, ownMeans: ownMeans[action as keyof typeof ownMinimum],
        reachable: legacy || !legacyOnly.includes(action as Action),
      })),
    ],
    roleLevels: effectiveRoleLevels(view.state.roleLevels, rules),
    levels: ([0, 1, 2, 3, 4, 5] as const).map((level) => ({
      level, name: levelNames[level], can: levelCan(level, legacy),
      people: roster.flatMap((person) => effectiveLevel(person, view.state.roleLevels, rules) === level
        ? [{ id: person.id, name: person.name, level, configAdmin: isConfigAdmin(person, rules) }] : []),
      holders: holders(view, level, rules),
    })),
  };
}

export function isProposer(actor: Person, item: Item): boolean {
  return item.proposer === actor.name || item.proposer === actor.id || item.proposer === actor.empNo;
}

export function inTestNames(actor: Person, item: Item): boolean {
  return !!item.testNames?.some((name) => name === actor.name || name === actor.id);
}

/** 统一账号模式下 5 级、4 级由配置 admins 满足，不查（D-166）。 */
export function ensureRequiredLevels(people: Iterable<Person>, levels: RoleLevels, rules?: AccountRules): void {
  if (rules) return;
  const missing = missingRequiredLevels(people, levels);
  if (missing.length) invalid(`改了以后库里没有 ${missing[0]} 级的人`, { missing });
}

export function leaveNote(person: Actor | undefined, note?: string): string | undefined {
  return person && roleLevel(person.roles, person.roleLevels) >= 3 ? note : '不在';
}

/**
 * 看写入记录的人能看到什么（2.5、5.29 节）：GET /audit、GET /changes、409 的 conflicts 共用这一套。
 * `leaveNotes`：3 级以上才看得到请假说明和请假写入的原因；`joins`：统一账号模式下 5 级才看得到加入申请的四种记录（D-166）。
 */
export function recordVisibility(actor: Actor | undefined, rules: AccountRules | undefined) {
  return { leaveNotes: leaveNote(actor, '有') !== '不在', joins: !rules || (actor?.level ?? 0) >= 5 };
}

/** 不到 3 级：请假和借调写入的说明、原因都写“不在”（2.5、5.29 节）。 */
export function visibleEntry(entry: Entry, actor?: Actor): Entry {
  if (entry.target.type !== 'leave' || leaveNote(actor, '') !== '不在') return entry;
  if (entry.reason != null) entry = { ...entry, reason: '不在' };
  if (Object.hasOwn(entry.payload, 'note')) return { ...entry, payload: { ...entry.payload, note: ['不在', '不在'] } };
  if (entry.kind === 'correction' && entry.payload.fields && typeof entry.payload.fields === 'object'
    && Object.hasOwn(entry.payload.fields, 'note')) {
    return { ...entry, payload: { ...entry.payload, fields: { ...entry.payload.fields, note: ['不在', '不在'] } } };
  }
  return entry;
}
