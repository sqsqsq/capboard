import { createHash } from 'node:crypto';
import { readAsset } from '../../assets.ts';
import type { CalendarConfig } from '../../core/calendar.ts';
import { replay } from '../../data/replay.ts';
import type { NewEntry, NewImport } from '../../data/store.ts';
import { previewImport } from '../../io/diff.ts';
import { readXlsx } from '../../io/read-xlsx.ts';
import { buildView } from '../views.ts';

export async function demoData(calendar: CalendarConfig): Promise<{ entries: NewEntry[]; batch: NewImport }> {
  const bytes = readAsset('demo');
  const view = buildView(replay([]), calendar, '2027-03-03');
  const preview = previewImport(await readXlsx(bytes), view, calendar);
  const errors = preview.issues.filter((issue) => issue.level === '错误');
  if (errors.length) throw new Error(`D1 导入失败：${errors.map((issue) => issue.message).join('；')}`);
  const by = { at: '2027-03-03T18:30:00+08:00', by: '系统:初始导入', byName: '初始导入',
    client: 'web' as const, baseVersion: 0, reason: '导入演示数据 D1' };
  return {
    entries: preview.drafts.map((draft) => ({ ...by, ...draft, roles: [] })),
    batch: { ...by, fileName: 'd1.xlsx', fileSize: bytes.length, fileSha256: createHash('sha256').update(bytes).digest('hex'),
      summary: preview.counts, issues: preview.issues },
  };
}
