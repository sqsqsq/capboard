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

export function identify(person: Person, roleLevels: RoleLevels): Identity {
  const roles = [...new Set(person.roles.map(toolRole))];
  return { ...person, roles, roleLevels, level: roleLevel(roles, roleLevels) };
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
