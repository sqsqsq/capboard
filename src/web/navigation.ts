export const navigation = [['home', '首页'], ['my-tasks', '我的任务'], ['my-group', '我的组'], ['items', '需求'], ['overview', '班次'],
  ['people', '各组人手'], ['queue', '排序会'], ['settings', '设置']] as const;

const roleNav: Record<string, string[]> = {
  产品: ['home', 'items', 'overview'],
  开发: ['home', 'my-tasks', 'my-group', 'items'], SE: ['home', 'my-tasks', 'my-group', 'items'], 测试: ['home', 'my-tasks', 'my-group', 'items'],
  开发组长: ['home', 'my-tasks', 'my-group', 'items', 'overview'], 'SE 组长': ['home', 'my-tasks', 'my-group', 'items', 'overview'], 测试组长: ['home', 'my-tasks', 'my-group', 'items', 'overview'],
  测试经理: ['home', 'items', 'overview', 'people'], 开发经理: ['home', 'items', 'overview', 'people', 'queue', 'settings'],
  管理员: ['home', 'people', 'settings'],
};

export function navigationFor(roles: readonly string[]) {
  const allowed = new Set(roles.flatMap((role) => roleNav[role] ?? []));
  if (!allowed.size) return { direct: navigation.filter(([id]) => id !== 'my-tasks' && id !== 'my-group'), more: [] };
  return { direct: navigation.filter(([id]) => allowed.has(id)), more: navigation.filter(([id]) => !allowed.has(id)) };
}

export function myGroups(pools: Record<string, any>[], actor?: Record<string, any>) {
  if (!actor) return [];
  const managed = pools.filter((pool) => pool.leader === actor.id && !pool.pending);
  return managed.length ? managed : pools.filter((pool) => pool.id === actor.poolId && !pool.pending);
}
