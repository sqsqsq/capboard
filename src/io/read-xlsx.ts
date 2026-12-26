import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { Readable } from 'node:stream';
import { badRequest } from '../server/errors.ts';

export type ExcelValue = string | number | boolean | Date | null;

/** 1.x 模板有哪几张表、什么表头：只用来认旧文件。 */
export const headers = {
  人员: ['姓名', '工号', '所在池', '所在组', '入池日期', '离池日期', '工具角色'],
  请假和借调: ['姓名', '开始日期', '结束日期', '说明'],
  并行占用: ['类型', '名称', '所在池', '开始日期', '结束日期', '总人天', '说明'],
  班次参数: ['版本号', '发布日', '众测天数', '全量测试天数', '云侧提前天数', '全量测试总人天', '开发修问题总人天', '备注', '是否发车'],
  事务: ['编号', '名称', '类型', '提出人', '提出日期', '紧急程度', '期望上线日期', '理由', '是否涉及云侧',
    '外部依赖', '依赖就绪日期', '并行开发人数', '每人开发天数', '最早可开工日期', '开发人员', '测试人数',
    '每人测试天数', '测试人员', '剩余天数更新日期', '负责组', '状态', '排队顺序', '开工日期', '承诺班次', '备注'],
};

export async function readWorkbook(bytes: Buffer, options?: Partial<ExcelJS.XlsxReadOptions>): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  const normalized = await normalizeNotes(bytes);
  await workbook.xlsx.load(normalized as unknown as ExcelJS.Buffer, options);
  return workbook;
}

/** 上传的文件解开以后最多多大、里面最多几个部件、合并最多多少格。几 KB 的文件解开能有上百 MB，只看上传大小不够。 */
const MAX_OPEN = 20 * 1024 * 1024, MAX_PARTS = 1000, MAX_MERGED = 100_000;
/** 只要格子里的字。列宽、数据验证这些写一个很大的范围，ExcelJS 会逐格展开，几 KB 就能把内存撑满。 */
const SKIP = [
  'sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'autoFilter', 'rowBreaks', 'hyperlinks', 'pageMargins',
  'dataValidations', 'pageSetup', 'headerFooter', 'printOptions', 'picture', 'drawing', 'sheetProtection', 'tableParts',
  'conditionalFormatting', 'extLst'
];

let reading: Promise<unknown> = Promise.resolve();
/** 读别人上传的文件：过大的不往下读，几个人一起传就一份一份来。读包里自带的模板用 readWorkbook。 */
export function readUpload(bytes: Buffer, most = MAX_OPEN): Promise<ExcelJS.Workbook> {
  const mine = reading.then(() => open(bytes, most));
  reading = mine.catch(() => undefined);
  return mine;
}

async function open(bytes: Buffer, most: number): Promise<ExcelJS.Workbook> {
  const zip = await JSZip.loadAsync(bytes), parts = Object.values(zip.files).filter((file) => !file.dir);
  let size = 0, merged = 0, clean = bytes;
  if (parts.length > MAX_PARTS) badRequest('文件内容过多，请只保留需要的工作表后重试');
  for (const file of parts) {
    const chunks: Buffer[] = [], keep = /worksheets\/|workbook\.xml/.test(file.name);
    // 目录里写的大小可以是假的，按真的解出来的字节数算。JSZip 给的是老式的流，要包一层才能停在半路
    for await (const chunk of new Readable().wrap(file.nodeStream())) {
      size += chunk.length;
      if (size > most) badRequest(`文件过大，解压后超过 ${most >> 20} MB。请分成几份，或只保留需要的工作表和行`);
      if (keep) chunks.push(chunk as Buffer);
    }
    const xml = Buffer.concat(chunks).toString('utf8');
    for (const [, , range] of xml.matchAll(/<mergeCell\b[^>]*?\bref\s*=\s*(["'])(.*?)\1/g)) merged += cellsIn(range);
    // 看不懂的范围得到 NaN，也算过大
    if (!(merged <= MAX_MERGED)) badRequest('合并单元格的范围过大，请取消合并后重试');
    // 名称里的范围也会逐格展开，读数据用不到
    if (/<definedName\b/.test(xml)) {
      zip.file(file.name, xml.replace(/<definedNames\b[\s\S]*<\/definedNames\s*>/, ''));
      clean = await zip.generateAsync({ type: 'nodebuffer' });
    }
  }
  return readWorkbook(clean, { ignoreNodes: SKIP });
}

function cellsIn(range: string): number {
  const [, left, top, right, bottom] = /^([A-Z]{1,3})(\d+):([A-Z]{1,3})(\d+)$/.exec(range) ?? [];
  const column = (name: string) => [...name].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
  return left ? (Math.abs(column(right) - column(left)) + 1) * (Math.abs(Number(bottom) - Number(top)) + 1) : NaN;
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
