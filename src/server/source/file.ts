// 文件当来源：把一份 .xlsx 或 .json 读成一个 SourceProvider，后面和内网插件走同一条路。
// 文件只能说明它自己写了什么，说不出平台上还有没有，所以一律答 unknown。
import ExcelJS from 'exceljs';
import { extname } from 'node:path';
import { headers as oldSheets, readUpload } from '../../io/read-xlsx.ts';
import { META, sheetNames } from '../../io/sheets.ts';
import type { PullArgs, Row } from '../../plan/pull.ts';
import { ApiError, badRequest } from '../errors.ts';
import { rowOf, type SourceAnswer, type SourceProvider } from './contract.ts';

const MAX_BYTES = 10 * 1024 * 1024, MAX_ROWS = 5000;
type Raw = Record<string, unknown> & { type?: unknown; no?: unknown };
interface Line { at: string; raw: Raw }

const SHEET = '单据', TYPES = ['RR', 'SR', 'AR', '部件版本'];
/** 单据清单有哪几列。读文件认表头的字，不认第几列，认不得的列不看；空白表也照这张表生成。 */
const HEAD: Record<string, { field: string; must?: true; wide?: number; say: string }> = {
  类型: { field: 'type', must: true, say: 'RR、SR、AR。写“部件版本”的一行只用来登记部件和版本，不是单据' },
  编号: { field: 'no', must: true, wide: 16, say: '单据编号，例如 SR-1001。一份文件里不能重复' },
  名称: { field: 'name', wide: 36, say: '单据名称' },
  上级编号: { field: 'parent', wide: 16, say: 'SR 填所属 RR 的编号，AR 填所属 SR 的编号。不填的记为“上级待核实”' },
  项目: { field: 'project', wide: 16, say: '部件所属项目。部件重名时用来区分' },
  部件: { field: 'component', wide: 20, say: '部件名称，须与看板部件清单中的一致。清单中没有的，引入时逐个勾选是否新增' },
  版本: { field: 'version', wide: 16, say: '部件的版本号。这一列已设为文本，避免 9.30 变成 9.3' },
  开发人员: { field: 'developers', wide: 20, say: '几个人用“、”隔开，仅作分工参考' },
  测试人员: { field: 'testers', wide: 20, say: '几个人用“、”隔开，仅作分工参考' },
  工作量: { field: 'work', say: '数字，仅供组长参考' },
  单位: { field: 'unit', say: '工作量的单位，例如人天' },
  单据标识: { field: 'id', say: '平台内部标识，没有就不填' },
  部件标识: { field: 'componentId', say: '平台内部标识，没有就不填' },
  版本标识: { field: 'versionId', say: '平台内部标识，没有就不填' },
};
const headOf = (text: string) => text.replace(/\s|（必填）/g, '');

/** 空白的单据清单，给人下载了照着填。 */
export async function blankFile(): Promise<Buffer> {
  const book = new ExcelJS.Workbook(), page = book.addWorksheet(SHEET, { views: [{ state: 'frozen', ySplit: 1 }] });
  const help = book.addWorksheet('填写说明');
  page.columns = Object.entries(HEAD).map(([head, { must, wide = 12 }]) => ({
    header: must ? `${head}（必填）` : head,
    width: wide,
    // 编号、版本这些设成文本，Excel 才不会改写
    style: { numFmt: head === '工作量' ? 'General' : '@' },
  }));
  Object.values(HEAD).forEach(({ must }, index) => {
    const cell = page.getRow(1).getCell(index + 1);
    cell.font = { bold: true, color: { argb: must ? 'FFB42318' : 'FF1F2937' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: must ? 'FFFEF3F2' : 'FFF3F4F6' } };
  });
  for (let row = 2; row <= 500; row++) {
    page.getCell(row, 1).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${TYPES.join(',')}"`] };
  }
  help.columns = [{ header: '列', width: 14 }, { header: '要不要填', width: 12 }, { header: '怎么填', width: 72 }];
  help.getRow(1).font = { bold: true };
  for (const [head, { must, say }] of Object.entries(HEAD)) help.addRow([head, must ? '必填' : '选填', say]);
  help.addRow([]);
  help.addRow(['说明', '', `一行一条单据，填在“${SHEET}”表里。一次最多 ${MAX_ROWS} 行，文件不超过 10 MB`]);
  help.addRow(['', '', '在看板 需求 → 引入与刷新 中选“从文件引入”，或用这份文件核对看板上已有的单据']);
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** 看板自己的 Excel 模板也是 .xlsx，常被拿错：认得出来就说清楚该去哪里。 */
const BOARD: ReadonlySet<string> = new Set([...sheetNames, ...Object.keys(oldSheets), META]);
const isBoard = (book: ExcelJS.Workbook) => (
  !book.getWorksheet(SHEET) && book.worksheets.filter(({ name }) => BOARD.has(name)).length > 1
);
const people = (text: string) => text.split(/[、,，;；\n]/).map((name) => name.trim()).filter(Boolean);

function cellOf(value: ExcelJS.CellValue): string | number | Date | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || value instanceof Date) return value;
  if (typeof value !== 'object') return String(value).trim() || null;
  if ('richText' in value) return value.richText.map((part) => part.text).join('').trim() || null;
  if ('text' in value) return cellOf(value.text as ExcelJS.CellValue);
  if ('result' in value) return cellOf(value.result as ExcelJS.CellValue);
  return null;
}

async function readSheet(bytes: Buffer, skipped: string[]): Promise<Line[]> {
  let workbook: ExcelJS.Workbook;
  try {
    // 和读看板模板走同一个办法：先看解开以后多大，别的工具写的批注也读得了
    workbook = await readUpload(bytes);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    return badRequest('打不开这个文件，请确认是 .xlsx 格式');
  }
  if (isBoard(workbook)) {
    throw new ApiError(
      400, 'WRONG_FILE', '这是看板的 Excel 模板，用来批量修改看板数据，不是单据清单。请到 设置 → 导入导出 中使用', { use: 'board' }
    );
  }
  const sheet = workbook.getWorksheet(SHEET) ?? workbook.worksheets[0];
  if (!sheet) return badRequest('文件里没有工作表');
  if (sheet.rowCount > MAX_ROWS + 1) return badRequest(`一次最多读取 ${MAX_ROWS} 行，请分成几份`);
  const cols = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, index) => {
    const head = headOf(String(cellOf(cell.value) ?? '')), field = Object.hasOwn(HEAD, head) ? HEAD[head].field : undefined;
    if (field && !cols.has(field)) cols.set(field, index);
  });
  if (!cols.has('type') || !cols.has('no')) return badRequest(`“${sheet.name}”表的第一行须为表头，至少有“类型”和“编号”两列。可下载空白表照着填`);
  const lines: Line[] = [];
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    const at = `第 ${index} 行`,
      cell = (field: string) => (cols.has(field) ? cellOf(row.getCell(cols.get(field)!).value) : undefined),
      text = (field: string) => {
        const value = cell(field);
        return value === undefined ? undefined : value === null ? '' : String(value);
      };
    if (![...cols.keys()].some((field) => cell(field) !== null)) return;
    // Excel 会把 9.30 变成 9.3、把 9.3 变成日期，原文已经丢了，猜不得
    if (typeof cell('version') === 'number' || cell('version') instanceof Date) {
      skipped.push(`${at}：版本号是数字或日期格式，原文可能已改变，请把这一列设为文本后重新填写`);
      return;
    }
    const work = cell('work'), comp = text('component'), version = text('version');
    lines.push({
      at,
      raw: {
        type: text('type'),
        no: cell('no') ?? undefined,
        name: text('name'),
        parent: cols.has('parent') ? text('parent') || null : undefined,
        project: text('project'),
        id: text('id') || undefined,
        component: comp ? { id: text('componentId') || null, name: comp } : undefined,
        version: version === undefined ? undefined : version ? { id: text('versionId') || null, name: version } : null,
        developers: text('developers') === undefined ? undefined : people(text('developers')!),
        testers: text('testers') === undefined ? undefined : people(text('testers')!),
        work: work === undefined ? undefined : work === null ? null : { value: work, unit: text('unit') ?? '' },
      }
    });
  });
  return lines;
}

function readList(bytes: Buffer): Line[] {
  let body: unknown;
  try {
    body = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    return badRequest('打不开这个文件，请确认是有效的 JSON');
  }
  const items = Array.isArray(body) ? body : (body as { items?: unknown } | null)?.items,
    versions = Array.isArray(body) ? [] : (body as { versions?: unknown } | null)?.versions ?? [];
  if (!Array.isArray(items) || !Array.isArray(versions)) return badRequest('JSON 里要有 items 数组；部件和版本目录写在 versions 数组里，可以没有');
  if (items.length + versions.length > MAX_ROWS) return badRequest(`一次最多读取 ${MAX_ROWS} 条，请分成几份`);
  const raw = (value: unknown, type?: string): Raw => (
    typeof value === 'object' && value !== null ? { ...value, ...(type ? { type } : {}) } : { type }
  );
  return [
    ...items.map((value, index) => ({ at: `items 第 ${index + 1} 条`, raw: raw(value) })),
    ...versions.map((value, index) => ({ at: `versions 第 ${index + 1} 条`, raw: raw(value, '部件版本') }))
  ];
}

type Given = { raw: Raw; row: Row };
const same = (row: Row, comp: { id: string | null; name: string }) => (
  comp.id && row.compId ? row.compId === comp.id : row.comp === comp.name
);

export async function fileSource(fileName: string, bytes: Buffer): Promise<{ source: SourceProvider; args: PullArgs; rows: Row[] }> {
  if (bytes.length > MAX_BYTES) return badRequest('文件太大，最大 10 MB');
  const kind = extname(fileName).toLowerCase(), skipped: string[] = [];
  if (kind !== '.xlsx' && kind !== '.json') return badRequest('只支持 .xlsx 和 .json 文件');
  const all: Given[] = [], dir: Given[] = [], at = new Map<string, string>();
  for (const line of kind === '.xlsx' ? await readSheet(bytes, skipped) : readList(bytes)) {
    const skip = (why: string) => { skipped.push(`${line.at}：${why}`); }, type = String(line.raw.type ?? '').trim().toUpperCase();
    // 类型写“部件版本”的一行只是目录：给选版本用，不是单据
    if (type === '部件版本') {
      const row = rowOf({ ...line.raw, no: line.at }, undefined, skip);
      if (row?.comp && row.ver) dir.push({ raw: line.raw, row });
      else if (row) skip('部件和版本都要填');
      continue;
    }
    if (!['RR', 'SR', 'AR'].includes(type)) {
      skip('类型要写 RR、SR、AR 或部件版本');
      continue;
    }
    const notes: string[] = [], row = rowOf({ ...line.raw, type }, undefined, (text) => notes.push(text));
    if (!row) {
      skip('没有编号，或者编号不能用');
      continue;
    }
    if (at.has(row.no)) {
      skip(`编号 ${row.no} 和${at.get(row.no)}重复`);
      continue;
    }
    at.set(row.no, line.at);
    all.push({ raw: { ...line.raw, type }, row });
    notes.forEach(skip);
  }
  if (!all.length && !dir.length) return badRequest(skipped.length ? `文件里没有能用的内容。${skipped.slice(0, 3).join('；')}` : '文件里没有内容');
  const rows = all.map((one) => one.row),
    give = (list: Given[]): SourceAnswer => ({ status: 'unknown', items: list.map((one) => one.raw) });
  const listed = [...all, ...dir].filter(({ row }) => row.comp), vers = listed.filter(({ row }) => row.ver);
  const uniq = <T>(list: T[], key: (one: T) => string) => [...new Map(list.map((one) => [key(one), one])).values()];
  const source: SourceProvider = {
    name: fileName,
    limits: { batch: 200, parallel: 16 },
    findComponents: ({ text }) => ({
      status: 'unknown',
      items: uniq(
        listed.filter(({ row }) => `${row.comp} ${row.project ?? ''}`.toLowerCase().includes(text.toLowerCase())).map(
          ({ row }) => ({ id: row.compId, name: row.comp, project: row.project })
        ),
        (comp) => `${comp.id ?? comp.name}|${comp.project ?? ''}`
      )
    }),
    listVersions: ({ component }) => ({
      status: 'unknown',
      items: uniq(vers.filter(({ row }) => same(row, component)).map(({ row }) => ({ id: row.verId, name: row.ver })), (ver) =>
        `${ver.name}`
      )
    }),
    getRR: ({ no }) => give(all.filter(({ row }) => row.kind === 'RR' && row.no === no)),
    listSR: ({ rr }) => give(all.filter(({ row }) => row.kind === 'SR' && row.up === rr)),
    listAR: ({ sr }) => give(all.filter(({ row }) => row.kind === 'AR' && row.up === sr)),
    getItems: ({ nos }) => give(all.filter(({ row }) => row.kind !== 'RR' && nos.includes(row.no))),
    findByVersion: ({ component, version }) => give(
      all.filter(({ row }) =>
        row.kind !== 'RR' && same(row, component) && (version.id && row.verId ? row.verId === version.id : row.ver === version.name)
      )
    ),
  };
  const work = rows.filter((row) => row.kind !== 'RR'), count = (kind: Row['kind']) => rows.filter((row) => row.kind === kind).length;
  return {
    source, rows,
    args: {
      file: fileName,
      skipped,
      read: { RR: count('RR'), SR: count('SR'), AR: count('AR') },
      loose: work.map((row) => row.no),
      rrs: [...new Set(rows.flatMap((row) => (row.kind === 'RR' ? [row.no] : row.kind === 'SR' && row.up ? [row.up] : [])))],
      vers: uniq(
        work.filter((row) => row.comp && row.ver).map((row) => ({
          comp: { id: row.compId ?? null, name: row.comp! },
          ver: { id: row.verId ?? null, no: row.ver! },
          text: `${row.comp} ${row.ver}`
        })),
        (ver) => `${ver.comp.id ?? ver.comp.name}|${ver.ver.id ?? ver.ver.no}`
      ),
    },
  };
}
