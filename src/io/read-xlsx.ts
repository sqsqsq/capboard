import ExcelJS from 'exceljs';
import JSZip from 'jszip';

export const columns = {
  人员: ['name', 'empNo', 'pool', 'group', 'joinDate', 'leaveDate', 'roles'],
  请假和借调: ['person', 'from', 'to', 'note'],
  并行占用: ['type', 'name', 'pool', 'from', 'to', 'personDays', 'note'],
  班次参数: ['train', 'releaseDate', 'crowdDays', 'fullTestDays', 'cloudAheadDays', 'fullTestPersonDays',
    'devFixPersonDays', 'note', 'depart'],
  事务: ['id', 'name', 'type', 'proposer', 'proposedOn', 'urgency', 'expectedRelease', 'urgencyReason', 'cloud',
    'dependency', 'dependencyReady', 'devPeople', 'devDaysEach', 'earliestStart', 'devNames', 'testPeople',
    'testDaysEach', 'testNames', 'remainingAsOf', 'group', 'status', 'queueOrder', 'startDate', 'committedTrain', 'note'],
} as const;

export type Sheet = keyof typeof columns;
export type ExcelValue = string | number | boolean | Date | null;

export const headers: Record<Sheet, readonly string[]> = {
  人员: ['姓名', '工号', '所在池', '所在组', '入池日期', '离池日期', '工具角色'],
  请假和借调: ['姓名', '开始日期', '结束日期', '说明'],
  并行占用: ['类型', '名称', '所在池', '开始日期', '结束日期', '总人天', '说明'],
  班次参数: ['版本号', '发布日', '众测天数', '全量测试天数', '云侧提前天数', '全量测试总人天', '开发修问题总人天', '备注', '是否发车'],
  事务: ['编号', '名称', '类型', '提出人', '提出日期', '紧急程度', '期望上线日期', '理由', '是否涉及云侧',
    '外部依赖', '依赖就绪日期', '并行开发人数', '每人开发天数', '最早可开工日期', '开发人员', '测试人数',
    '每人测试天数', '测试人员', '剩余天数更新日期', '负责组', '状态', '排队顺序', '开工日期', '承诺班次', '备注'],
};

export interface ExcelRow {
  line: number;
  values: Record<string, ExcelValue>;
}

export interface ReadSheet {
  header: ExcelValue[];
  rows: ExcelRow[];
}

export async function readWorkbook(bytes: Buffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  const normalized = await normalizeNotes(bytes);
  await workbook.xlsx.load(normalized as unknown as ExcelJS.Buffer);
  return workbook;
}

async function normalizeNotes(bytes: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(bytes);
  const renamed = new Map<string, string>();
  let changed = false;
  for (const file of zip.file(/^xl\/worksheets\/_rels\/[^/]+\.xml\.rels$/)) {
    const xml = await file.async('string');
    const pattern = /(\bTarget\s*=\s*)(["'])(\/xl\/(?:comments\/[^/"']+\.xml|comments\d+\.xml|drawings\/[^/"']+\.vml))\2/g;
    let updated = '';
    let offset = 0;
    for (const match of xml.matchAll(pattern)) {
      const [target, attribute, quote, absolute] = match;
      const part = absolute.slice(1);
      let destination = renamed.get(part);
      if (!destination) {
        const source = zip.file(part);
        if (!source) continue;
        destination = part;
        // ExcelJS also indexes comments and VML by their ZIP entry names.
        if (part.startsWith('xl/comments/') || (part.endsWith('.vml') && !/^xl\/drawings\/vmlDrawing\d+\.vml$/.test(part))) {
          const prefix = part.endsWith('.vml') ? 'xl/drawings/vmlDrawing' : 'xl/comments';
          const extension = part.endsWith('.vml') ? '.vml' : '.xml';
          let index = 1;
          while (zip.file(`${prefix}${index}${extension}`)) index++;
          destination = `${prefix}${index}${extension}`;
          zip.file(destination, await source.async('nodebuffer'));
          zip.remove(part);
        }
        renamed.set(part, destination);
      }
      updated += xml.slice(offset, match.index) + `${attribute}${quote}../${destination.slice(3)}${quote}`;
      offset = match.index + target.length;
    }
    if (!offset) continue;
    zip.file(file.name, updated + xml.slice(offset));
    changed = true;
  }
  // Openpyxl writes plain note text; ExcelJS reads only rich-text runs in notes.
  for (const file of zip.file(/^xl\/comments\d+\.xml$/)) {
    const xml = await file.async('string');
    const updated = xml.replace(/<text>(<t(?:\s[^>]*)?>[^<]*<\/t>)<\/text>/g, '<text><r>$1</r></text>');
    if (updated !== xml) {
      zip.file(file.name, updated);
      changed = true;
    }
  }
  if (!changed) return bytes;
  const manifest = zip.file('[Content_Types].xml');
  if (manifest) {
    const xml = await manifest.async('string');
    zip.file(manifest.name, xml.replace(/(\bPartName\s*=\s*)(["'])\/([^"']+)\2/g,
      (original: string, attribute: string, quote: string, part: string) =>
        renamed.has(part) ? `${attribute}${quote}/${renamed.get(part)}${quote}` : original));
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}

export function cellValue(value: ExcelJS.CellValue): ExcelValue {
  if (value == null) return null;
  if (value instanceof Date || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.trim() || null;
  if ('richText' in value) return value.richText.map((part) => part.text).join('').trim() || null;
  if ('text' in value) return value.text.trim() || null;
  if ('error' in value) return value.error;
  if ('result' in value) {
    const result = value.result;
    return result === undefined ? null : cellValue(result);
  }
  return null;
}

export async function readXlsx(bytes: Buffer): Promise<Partial<Record<Sheet, ReadSheet>>> {
  const workbook = await readWorkbook(bytes);
  const sheets: Partial<Record<Sheet, ReadSheet>> = {};
  for (const name of Object.keys(columns) as Sheet[]) {
    const sheet = workbook.getWorksheet(name);
    if (!sheet) continue;
    const fields = columns[name];
    const header = fields.map((_, index) => cellValue(sheet.getRow(1).getCell(index + 1).value));
    const rows: ExcelRow[] = [];
    sheet.eachRow((row, line) => {
      if (line === 1) return;
      const values = Object.fromEntries(fields.map((field, index) => [field, cellValue(row.getCell(index + 1).value)]));
      if (Object.values(values).some((value) => value !== null)) rows.push({ line, values });
    });
    sheets[name] = { header, rows };
  }
  return sheets;
}
