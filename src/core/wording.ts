// 拼接不重字（W-75，说明书 5.10 节“顺带修”）：网页的预览、通知标题、改动记录共用这一份。

/** 名称以字母、数字结尾、后面接中文的，中间空一格（“大需求 A 预计延期”，不写“大需求 A预计延期”）。 */
export function spaced(name: string, rest: string): string {
  return /[A-Za-z0-9]$/.test(name) && /^[一-鿿]/.test(rest) ? `${name} ${rest}` : `${name}${rest}`;
}

/** “{池}{阶段}”：阶段名和池名相同的只写一次（“测试”，不写“测试测试”）。 */
export function poolPhase(pool: string, phase: string): string {
  return pool === phase ? pool : spaced(pool, phase);
}
