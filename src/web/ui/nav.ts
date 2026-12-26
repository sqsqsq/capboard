// 左侧导航有哪几页、谁看得到哪几页，1.x 的地址现在是哪一页。
import type { Role } from '../../plan/types.ts';

/** 主导航：[页名, 名字, 图标] */
export const NAV = [
  ['home', '工作台', 'home'],
  ['mine', '我的任务', 'mine'],
  ['demand', '需求', 'demand'],
  ['version', '版本', 'version'],
  ['plan', '排期', 'plan'],
  ['team', '团队', 'team'],
  ['analysis', '分析', 'analysis'],
  ['settings', '设置', 'settings'],
] as const;

const COMMON: Record<Role, string> = {
  产品: 'home demand version',
  SE: 'home mine demand version',
  开发: 'home mine demand',
  测试: 'home mine demand version',
  'SE 组长': 'home mine demand team',
  测试组长: 'home mine version team',
  开发组长: 'home mine demand version plan team',
  开发经理: 'home demand version plan team analysis',
  测试经理: 'home demand version team analysis',
  管理员: 'home team settings',
};
/** 按角色露出常用的，兼任的合在一起；其余收在“更多”。还没进来、还没有角色的人看后面那几样 */
export const commonOf = (roles: readonly Role[]): Set<string> => (new Set(
  (roles.length ? roles.map((r) => COMMON[r]).join(' ') : 'home demand version team').split(' ')
));

const OLD: Record<string, string> = {
  items: 'demand',
  overview: 'version/shift',
  queue: 'plan',
  people: 'team',
  'people/roster': 'settings/people',
  'people/availability': 'team',
  'my-tasks': 'mine',
  'my-group': 'team',
  'settings/pools': 'settings/groups',
  'settings/levels': 'settings/roles',
  'settings/changes': 'settings/logs',
  'settings/transfer': 'settings/files',
};
/** 存在书签、聊天里的 1.x 链接照样打得开：需求、班次的编号没变。不是 1.x 的原样还回去 */
export const fromOld = (path: string): string => {
  const [page, ...rest] = path.split('/'), whole = OLD[path], head = OLD[page];
  if (whole) return whole === 'version/shift' ? 'version' : whole;
  return head && rest.length ? [head, ...rest].join('/') : path;
};
