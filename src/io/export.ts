import ExcelJS from 'exceljs';
import { readAsset } from '../assets.ts';
import type { Person } from '../core/model.ts';
import type { Snapshot } from '../data/replay.ts';
import { leaveNote } from '../server/permissions.ts';
import { columns, readWorkbook, type Sheet } from './read-xlsx.ts';
import type { Issue } from './validate.ts';

const dateFields = new Set(['joinDate', 'leaveDate', 'from', 'to', 'releaseDate', 'proposedOn',
  'expectedRelease', 'dependencyReady', 'earliestStart', 'remainingAsOf', 'startDate']);

export async function exportData(state: Snapshot, who: Person | undefined, trainCodes: string[]): Promise<Buffer> {
  const workbook = await readWorkbook(readAsset('template'));
  const records: Record<Sheet, object[]> = {
    人员: [...state.people.values()].map(({ value }) => value),
    班次参数: [...state.trainParams.values()].map(({ value }) => value),
    请假和借调: [...state.leaves.values()].map(({ value }) => ({ ...value, note: leaveNote(who, value.note) })),
    并行占用: [...state.parallel.values()].map(({ value }) => value),
    事务: [...state.items.values()].map(({ value }) => value),
  };
  for (const name of Object.keys(columns) as Sheet[]) {
    const sheet = workbook.getWorksheet(name)!;
    const fields = columns[name];
    const rows = records[name] as Record<string, unknown>[];
    const rowCount = Math.max(sheet.rowCount - 1, rows.length);
    for (let offset = 0; offset < rowCount; offset++) {
      const row = sheet.getRow(offset + 2);
      for (const [index, field] of fields.entries()) {
        const value = rows[offset]?.[field];
        const cell = row.getCell(index + 1);
        cell.value = value == null ? null
          : Array.isArray(value) ? value.join('、')
            : dateFields.has(field) && typeof value === 'string' ? new Date(`${value}T00:00:00.000Z`)
              : value as ExcelJS.CellValue;
      }
    }
  }
  const list = [...new Set([...trainCodes, '双月版本'])].join(',');
  if (list.length > 253) throw new Error('承诺班次的下拉列表超出 Excel 长度限制');
  const items = workbook.getWorksheet('事务')!;
  for (let i = 2; i <= Math.max(300, records.事务.length + 1); i++) {
    items.getCell(`X${i}`).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${list}"`] };
  }
  workbook.calcProperties.fullCalcOnLoad = true;
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function exportIssues(issues: Issue[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('问题清单');
  sheet.addRow(['工作表', 'Excel 行', '列', '级别', '问题']);
  for (const issue of issues) sheet.addRow([issue.sheet, issue.row ?? null, issue.field ?? null, issue.level, issue.message]);
  sheet.columns = [{ width: 14 }, { width: 10 }, { width: 22 }, { width: 10 }, { width: 90 }];
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
