// 第二版页面上要写的字和数。只放纯函数，测试直接引。

type Data = Record<string, any>;

/** 角色和等级页每一行：角色、显示的等级。顺序同接口。 */
export function roleLevelRows(roleLevels: Record<string, number>): { role: string; level: number; text: string }[] {
  return Object.entries(roleLevels).map(([role, level]) => ({ role, level, text: `${level} 级` }));
}

export type { Data };
