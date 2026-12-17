// 导入预览“转换结果”里的一句和“每个人落到哪个池”的表（5.7 节，W-61）。字在 import-view.ts。
import { Table } from './index.tsx';
import { keptNote, placementRows } from './import-view.ts';

type Data = Record<string, any>;

export function ImportPlacements({ result }: { result: Data }) {
  if (!result.hasPeopleSheet) return null;
  const rows = placementRows(result);
  return <><p>{keptNote}</p>
    {rows.length > 0 && <><h3>每个人落到哪个池</h3><Table headings={['人', '现在的池', '导入以后的池']} rows={rows}/></>}</>;
}
