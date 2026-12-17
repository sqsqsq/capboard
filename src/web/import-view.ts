// 导入预览“转换结果”里的两样（5.7 节，W-61、E-29）。纯函数，数取导入预览的 hasPeopleSheet、placements。

type Data = Record<string, any>;

export const keptNote = '文件里没列出的人，档案不会被删除或覆盖。';

const poolText = (pool: Data | null) => !pool ? '不占池' : `${pool.name}${pool.new ? '（新建）' : ''}`;

/** “每个人落到哪个池”：人、现在的池、导入以后的池；新建的池标“新建”，不占池的写“不占池”，名单里还没有的人现在一格空着。 */
export function placementRows(result: Data): string[][] {
  return (result.placements ?? []).map((row: Data) => [row.person.name, row.person.added ? '' : poolText(row.now), poolText(row.after)]);
}
