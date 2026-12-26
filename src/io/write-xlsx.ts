// 写文件：导出当前数据、问题清单。
import ExcelJS from 'exceljs';
import { readAsset } from '../assets.ts';
import type { State } from '../plan/types.ts';
import type { Issue } from './import.ts';
import { readWorkbook } from './read-xlsx.ts';
import { cellsOf, columnsOf, look, META, refsOf, sheetNames, type Cell, type Column } from './sheets.ts';

const dated = ({ kind }: Column, value: Cell): ExcelJS.CellValue =>
  (kind === 'date' && typeof value === 'string' ? new Date(`${value}T00:00:00.000Z`) : value);

/** 类型定义里没有写，实际一直有：格子或一段格子 → 下拉和检查。 */
type WithChecks = { dataValidations: { model: Record<string, ExcelJS.DataValidation> } };
/** 下拉和检查一列写成一段。读进来是一格一条，原样写出去会叠在一起，Excel 当成文件坏了。 */
function spread(sheet: ExcelJS.Worksheet, columns: number, rows: number): void {
  const checks = (sheet as unknown as WithChecks).dataValidations, last = Math.max(rows + 1, 2000);
  checks.model = Object.fromEntries(Array.from({ length: columns }, (_, index) => sheet.getColumn(index + 1).letter).flatMap((letter) => {
    const check = checks.model[`${letter}2`];
    return check ? [[`${letter}2:${letter}${last}`, check]] : [];
  }));
}

/**
 * 导出。以模板为底，下拉和说明都在，改完能直接导回来。看不到的内容由调用的人先从 `state` 里拿掉。
 * `version` 是数据的版本，记在藏起来的表里，导回来的时候才分得清哪些是人改的、哪些是文件旧了。
 * `mark` 是 `markOf` 算的，认得出文件是不是这个看板导出的。
 */
export async function exportBook(state: State, version: number, mark?: string): Promise<Buffer> {
  const workbook = await readWorkbook(readAsset('template')), v = look(state);
  for (const name of sheetNames) {
    const sheet = workbook.getWorksheet(name)!, columns = columnsOf(name);
    // 模板里的示例行清掉，格式照整列的。不用 spliceRows：数据比示例少的时候删不干净
    for (let line = 2; line <= sheet.rowCount; line++) {
      columns.forEach((_, index) => {
        const cell = sheet.getRow(line).getCell(index + 1);
        cell.value = null;
        cell.style = sheet.getColumn(index + 1).style;
      });
    }
    const rows = refsOf(v, name).map((ref) => cellsOf(v, name, ref)).filter((cells) => cells !== null);
    rows.forEach((cells, index) => { sheet.getRow(index + 2).values = columns.map((column) => dated(column, cells[column.key])); });
    spread(sheet, columns.length, rows.length);
  }
  // 跳到各表的链接 ExcelJS 读的时候丢了；它自己写的链接 Excel 又当成外部文件，所以用公式
  workbook.worksheets[0].getColumn(2).eachCell((cell) => {
    const name = sheetNames.find((one) => one === cell.value);
    if (name) cell.value = { formula: `HYPERLINK("#'${name}'!A1","${name}")`, result: name };
  });
  const meta = workbook.getWorksheet(META) ?? workbook.addWorksheet(META);
  meta.state = 'veryHidden';
  meta.getCell('A1').value = '数据版本';
  meta.getCell('B1').value = version;
  meta.getCell('A2').value = '导出日期';
  meta.getCell('B2').value = state.today;
  meta.getCell('A3').value = '看板记号';
  meta.getCell('B3').value = mark ?? null;
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function exportIssues(issues: readonly Issue[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('问题清单', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.addRow(['工作表', 'Excel 行', '列', '级别', '问题']).font = { bold: true };
  for (const { sheet: name, row, field, level, message } of issues) sheet.addRow([name, row ?? null, field ?? null, level, message]);
  [14, 10, 22, 10, 90].forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  sheet.getColumn(5).alignment = { wrapText: true, vertical: 'top' };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
