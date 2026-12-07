import type { Item, Person, Pool, Role } from '../core/model.ts';
import type { Entry } from '../data/store.ts';
import { ApiError, invalid } from './errors.ts';

type Scope = 'all' | 'own' | 'pool';
type Rule = Partial<Record<Role, Scope>>;
const own = 'own';
const pool = 'pool';
const all = 'all';

export const permissions = {
  create: { 产品: all, 版本经理: all },
  legacy: { 版本经理: all },
  request: { 产品: own, 版本经理: all },
  saveTrial: { 产品: all, 版本经理: all, 开发经理: all, 开发组长: all, 测试经理: all },
  devEstimate: { 开发组长: all },
  testEstimate: { 测试经理: all },
  devNames: { 开发组长: all },
  testNames: { 测试经理: all },
  remainingDevelopment: { 开发组长: all },
  remainingTesting: { 测试经理: all },
  acceptance: { 测试经理: all, 测试: own },
  manageItem: { 版本经理: all },
  accept: { 版本经理: all },
  queue: { 版本经理: all },
  buffer: { 版本经理: all },
  boarding: { 版本经理: all },
  train: { 版本经理: all },
  trainTesting: { 测试经理: all },
  trainDevelopment: { 开发经理: all },
  person: { 开发经理: pool, 测试经理: pool, 管理员: pool },
  roles: { 管理员: all },
  leave: { 开发经理: pool, 测试经理: pool },
  parallel: { 开发经理: pool, 测试经理: pool },
  bufferLine: { 版本经理: all },
  import: { 版本经理: all, 管理员: all },
  revokeTrial: { 产品: own, 版本经理: all, 开发经理: own, 开发组长: own, 测试经理: own },
  correction: { 管理员: all },
} satisfies Record<string, Rule>;

export type Action = keyof typeof permissions;
const manager: Record<Person['pool'], Role> = { 开发: '开发经理', 测试: '测试经理', 不占池: '管理员' };

interface Context {
  own?: boolean;
  pool?: Pool | '不占池';
}

export function can(person: Person, action: Action, context: Context = {}): boolean {
  const rule: Rule = permissions[action];
  return person.roles.some((role) => {
    const scope = rule[role];
    return scope === all || (scope === own && context.own === true)
      || (scope === pool && context.pool !== undefined && manager[context.pool] === role);
  });
}

export function requirePermission(person: Person, action: Action, label: string, context: Context = {}): void {
  if (can(person, action, context)) return;
  const required = Object.keys(permissions[action]).filter((role) =>
    !context.pool || (permissions[action] as Rule)[role as Role] !== pool || manager[context.pool] === role);
  const suffix = action === 'accept' ? '可以保存试算，请版本经理在排序会上接纳。'
    : action === 'import' ? '可以只校验，把文件交给版本经理导入。' : '';
  throw new ApiError(403, 'FORBIDDEN', `${label}需要${required.map((role) => `“${role}”`).join('或')}角色。你当前的身份是${person.name}（${person.roles.join('、')}）。${suffix}`,
    { required, have: person.roles });
}

export function isProposer(actor: Person, item: Item): boolean {
  return item.proposer === actor.name || item.proposer === actor.id || item.proposer === actor.empNo;
}

export function inTestNames(actor: Person, item: Item): boolean {
  return !!item.testNames?.some((name) => name === actor.name || name === actor.id);
}

export function missingRequiredRoles(people: Iterable<Person>): Role[] {
  const roles = new Set([...people].flatMap((person) => person.leaveDate ? [] : person.roles));
  return (['管理员', '版本经理'] as const).filter((role) => !roles.has(role));
}

export function ensureRequiredRoles(people: Iterable<Person>): void {
  const missing = missingRequiredRoles(people);
  if (missing.length) invalid(`人员表缺少${missing.join('、')}，请先保留相应角色`, { missing });
}

export function leaveNote(person: Person | undefined, note?: string): string | undefined {
  return person?.roles.some((role) => role === '开发经理' || role === '测试经理' || role === '版本经理' || role === '管理员')
    ? note : '不在';
}

export function visibleEntry(entry: Entry, actor?: Person): Entry {
  if (entry.target.type !== 'leave' || leaveNote(actor, '') !== '不在') return entry;
  if (Object.hasOwn(entry.payload, 'note')) return { ...entry, payload: { ...entry.payload, note: ['不在', '不在'] } };
  return entry;
}
