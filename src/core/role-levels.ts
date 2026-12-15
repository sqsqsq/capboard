import type { Identity, Level, Person, Role, RoleLevels, ToolRole } from './model.ts';

export const defaultRoleLevels: Readonly<RoleLevels> = Object.freeze({
  产品: 1, 开发: 2, SE: 2, 测试: 2, 'SE 组长': 3, 测试经理: 3, 测试组长: 3,
  开发经理: 4, 开发组长: 4, 管理员: 5,
});

export const toolRoles = Object.keys(defaultRoleLevels) as ToolRole[];

export function toolRole(role: Role): ToolRole {
  return role === '版本经理' ? '开发经理' : role;
}

export function roleLevel(roles: readonly Role[], levels: RoleLevels = defaultRoleLevels): Level {
  return roles.reduce<Level>((highest, role) => {
    const level = levels[toolRole(role)] ?? 0;
    return level > highest ? level : highest;
  }, 0);
}

/** 统一账号模式的规则（D-166）；选人模式没有，传 undefined。 */
export interface AccountRules {
  admins: readonly string[];
  approveFromLevel: Level;
}

/** 统一账号模式下“管理员”固定 5，其余角色最高 4（2.3 节）；选人模式原样。 */
export function effectiveRoleLevels(levels: RoleLevels, rules?: AccountRules): RoleLevels {
  if (!rules) return levels;
  const capped = Object.fromEntries(Object.entries(levels).map(([role, level]) => [role, Math.min(level, 4)])) as RoleLevels;
  return { ...capped, 管理员: 5 };
}

/** 统一账号模式下存着的“管理员”不算，`admins` 里的人加上“管理员”。 */
export function effectiveRoles(person: Person, rules?: AccountRules): ToolRole[] {
  const roles = [...new Set(person.roles.map(toolRole))];
  if (!rules) return roles;
  const kept = roles.filter((role) => role !== '管理员');
  return person.empNo && rules.admins.includes(person.empNo) ? [...kept, '管理员'] : kept;
}

/** 有效等级：请求鉴权、写入复核、名单显示、通知找人都用它（D-166）。 */
export function identify(person: Person, roleLevels: RoleLevels, rules?: AccountRules): Identity {
  const roles = effectiveRoles(person, rules);
  const levels = effectiveRoleLevels(roleLevels, rules);
  return { ...person, roles, roleLevels: levels, level: roleLevel(roles, levels) };
}

export function effectiveLevel(person: Person, roleLevels: RoleLevels, rules?: AccountRules): Level {
  return identify(person, roleLevels, rules).level;
}

/** 新加人员的 id：先按 D-28 取，被占用的依次加“-2”“-3”（6.2 节，D-166）。 */
export function newPersonId(taken: (id: string) => boolean, empNo: string | undefined, name: string): string {
  const base = empNo || `姓名:${name}`;
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}

export function updateRoleLevels(value: unknown, previous: RoleLevels = defaultRoleLevels): RoleLevels {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('角色和等级必须是对应表');
  const next = { ...previous };
  for (const [role, level] of Object.entries(value)) {
    if (!Object.hasOwn(defaultRoleLevels, role)) throw new Error(`未知的工具角色：${role}`);
    if (!Number.isInteger(level) || level < 0 || level > 5) throw new Error(`${role}的等级必须是 0～5 的整数`);
    next[role as ToolRole] = level as Level;
  }
  return next;
}

export function missingRequiredLevels(people: Iterable<Person>, levels: RoleLevels): Level[] {
  const highest = [...people].reduce((max, person) => person.leaveDate ? max : Math.max(max, roleLevel(person.roles, levels)), 0);
  return ([5, 4] as const).filter((level) => highest < level);
}
