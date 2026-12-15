import type { Identity, Item, Level, Person, RoleLevels } from '../core/model.ts';
import type { Entry } from '../data/store.ts';
import { defaultRoleLevels, missingRequiredLevels, roleLevel, toolRole, toolRoles, type AccountRules } from '../core/role-levels.ts';
import { ApiError, invalid } from './errors.ts';

const minimum = {
  create: 1, saveTrial: 1,
  accept: 3, manageItem: 3, person: 3, leave: 3, parallel: 3, trainTesting: 3, trainDevelopment: 3,
  devEstimate: 3, testEstimate: 3, devNames: 3, testNames: 3,
  legacy: 4, queue: 4, buffer: 4, boarding: 4, train: 4, bufferLine: 4, import: 4,
  roles: 5, correction: 5, join: 5, empNo: 5,
} as const;

const ownMinimum = {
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

export function visibleEntry(entry: Entry, actor?: Actor): Entry {
  if (entry.target.type !== 'leave' || leaveNote(actor, '') !== '不在') return entry;
  if (Object.hasOwn(entry.payload, 'note')) return { ...entry, payload: { ...entry.payload, note: ['不在', '不在'] } };
  if (entry.kind === 'correction' && entry.payload.fields && typeof entry.payload.fields === 'object'
    && Object.hasOwn(entry.payload.fields, 'note')) {
    return { ...entry, payload: { ...entry.payload, fields: { ...entry.payload.fields, note: ['不在', '不在'] } } };
  }
  return entry;
}
