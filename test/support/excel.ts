// 导入的测试共用：一份填好的表、一套只在内存里的看板。文件怎么读另有测试，这里直接给读好的样子。
import assert from 'node:assert/strict';
import { defaultRoleLevels } from '../../src/core/role-levels.ts';
import { importBook, type Imported, type ImportOptions } from '../../src/io/import.ts';
import type { ExcelValue } from '../../src/io/read-xlsx.ts';
import { columnsOf, openBook, type Book, type SheetName } from '../../src/io/sheets.ts';
import { exportBook } from '../../src/io/write-xlsx.ts';
import { list } from '../../src/plan/base.ts';
import { applyChanges, diffState } from '../../src/plan/changes.ts';
import { markOf, type PastAct } from '../../src/io/past.ts';
import type { Id, Person, State } from '../../src/plan/types.ts';
import { emptyState } from '../../src/server/start.ts';
import { calendar, TODAY } from './server.ts';

/** 一行按表头写：{ 姓名: '开发 1', 组: '开发甲组' }。 */
export type Line = Record<string, ExcelValue>;
export type Sheets = Partial<Record<SheetName, readonly Line[]>>;

/** 表里的行从第 2 行起。 */
export function bookOf(sheets: Sheets, from: Book['from'] = null): Book {
  return {
    from, old: [],
    sheets: Object.fromEntries(Object.entries(sheets).map(([name, lines]) => {
      const columns = columnsOf(name as SheetName), heads = columns.map(({ head }) => head);
      const rows = lines.map((line, index) => {
        for (const head of Object.keys(line)) assert.ok(heads.includes(head), `${name}表没有“${head}”这一列`);
        return { line: index + 2, cells: Object.fromEntries(columns.map(({ key, head }) => [key, line[head] ?? null])) };
      });
      return [name, { heads, rows }];
    })),
  };
}

/** 一份什么都有一点的表：两个名单组、一个人数组、一列火车三班、一条随火车的和一条不随火车的需求。 */
export const OFFICE = {
  组: [
    { 组名: 'SE 组', 类型: 'SE', 组长: 'SE 组长甲' },
    { 组名: '开发甲组', 类型: '开发', 组长: '开发组长甲' },
    { 组名: '测试一组', 类型: '测试', 组长: '测试组长甲' },
    { 组名: '外协组', 类型: '开发', 组长: '开发组长甲', 管理方式: '人数', 总人数: 3 },
  ],
  人员: [
    { 姓名: '管理员甲', 工号: 'E001', 角色: '管理员', 组: '不分组' },
    { 姓名: '开发经理甲', 工号: 'E002', 角色: '开发经理', 组: '不分组' },
    { 姓名: '产品甲', 角色: '产品' },
    { 姓名: 'SE 组长甲', 角色: 'SE 组长、SE', 组: 'SE 组' },
    { 姓名: '开发组长甲', 角色: '开发组长、开发', 组: '开发甲组', '每天最多投入（%）': 50 },
    { 姓名: '开发 1', 工号: 'E011', 组: '开发甲组' },
    { 姓名: '开发 2', 组: '开发甲组' },
    { 姓名: '测试组长甲', 角色: '测试组长、测试', 组: '测试一组' },
    { 姓名: '测试 1', 组: '测试一组' },
  ],
  部件: [
    { 部件: '客户端', 项目: '手机端', 开发负责组: '开发甲组', 测试负责组: '测试一组', 版本号: '5.2、5.3' },
    { 部件: '登录服务', 项目: '云服务', 版本号: '1.8' },
  ],
  火车: [{ 火车: '火车 A', 管理人: '开发经理甲', 发布周期: '每月 25 日', 常用部件: '客户端、登录服务' }],
  班次: [
    { 火车: '火车 A', 班次: '3.0', 发布日: '2027-03-25' },
    { 火车: '火车 A', 班次: '4.0', 发布日: '2027-04-23' },
    { 火车: '火车 A', 班次: '5.0', 发布日: '2027-05-25' },
  ],
  班次部件: [{ 火车: '火车 A', 班次: '3.0', 部件: '客户端', 版本号: '5.2' }],
  需求: [
    { 需求: '扫码登录', 'RR 号': 'RR-1001', 提出人: '产品甲', 提出日期: '2027-02-22', 说明: '支持扫码登录电脑端' },
    { 需求: '整理值班排表', 类型: '临时事务', 提出人: '产品甲', 不随火车: '是', 要求完成日期: '2027-03-31' },
  ],
  交付目标: [{ 需求: '扫码登录', 火车: '火车 A', 期望班次: '3.0', 计划班次: '3.0' }],
  SR和AR: [
    { 类型: 'AR', 单号: 'AR-3001', 名称: '客户端扫码', 上级单号: 'SR-2001', 部件: '客户端', 版本号: '5.2', 开发人员: '开发 1', 工作量: 5 },
    { 类型: 'SR', 单号: 'SR-2001', 名称: '扫码登录', 上级单号: 'RR-1001' },
  ],
  任务: [
    { 需求: '扫码登录', 阶段: '开发', 任务: '客户端开发', 'SR、AR 单号': 'AR-3001', '工作量（人天）': 5, 人员: '开发 1' },
    { 需求: '扫码登录', 阶段: '测试', 任务: '扫码测试', 负责组: '测试一组', '工作量（人天）': 3 },
    {
      需求: '整理值班排表', 阶段: '开发', 任务: '排表', '工作量（人天）': 3, 人员: '开发 2', 实际开始日: '2027-03-02',
      '剩余工作量（人天）': 2, 剩余更新日期: '2027-03-04',
    },
  ],
  请假: [{ 姓名: '开发 1', 开始日期: '2027-04-12', 结束日期: '2027-04-14', 原因: '年假' }],
  需求外工作: [
    { 工作内容: '线上支持', 人员: '测试 1', '每天投入（%）': 50, 开始日期: '2027-03-08', 结束日期: '2027-03-12' },
    { 工作内容: '预留给紧急需求', 类型: '机动人力', 组: '外协组', 人数: 1, 开始日期: '2027-03-08', 结束日期: '2027-03-31' },
  ],
} as const satisfies Sheets;

type More = Partial<Pick<ImportOptions, 'rules' | 'take' | 'reason' | 'level'>>;
/** 内存里的一套看板：导入、存、别人改，都记着。 */
export class Desk {
  state: State;
  version = 0;
  acts: PastAct[] = [];
  /** 起点什么时候建的：两个看板的不一样。 */
  origin = '2027-01-04T09:00:00+08:00';
  constructor(state: State = emptyState({ calendar, roleLevels: defaultRoleLevels }, TODAY)) { this.state = state; }

  person(name: string): Person {
    return list(this.state.people).find((one) => one.name === name) ?? assert.fail(`没有“${name}”`);
  }
  /** 只校验。 */
  check(from: Sheets | Book, as: string | null = '开发经理甲', more: More = {}): Imported {
    const book = 'sheets' in from ? from as Book : bookOf(from), me = as === null ? null : this.person(as);
    return importBook(book, { state: this.state, version: this.version, since: 0, acts: this.acts, origin: this.origin, me, ...more });
  }
  /** 正式导入。 */
  load(from: Sheets | Book, as: string | null = '开发经理甲', more: More = {}): Imported {
    const done = this.check(from, as, more);
    assert.ok(done.canConfirm, JSON.stringify(done.issues));
    if (done.changed) this.keep(done.after, as ?? '初始导入');
    return done;
  }
  /** 有人在网页上改了。 */
  edit(by: string, change: (draft: State) => void, at = `${TODAY}T10:00:00+08:00`): void {
    const draft = structuredClone(this.state);
    change(draft);
    this.keep(draft, by, at);
  }
  keep(next: State, byName: string, at = `${TODAY}T10:00:00+08:00`): void {
    // 存的就是改动清单，套回去要一样
    const changes = JSON.parse(JSON.stringify(diffState(this.state, next)));
    this.acts.push({ seq: ++this.version, at, byName, changes });
    this.state = applyChanges(this.state, changes);
  }
  /** 导出，再照文件读回来。 */
  async export(): Promise<Book> { return openBook(await exportBook(this.state, this.version, markOf(this.origin, this.acts, this.version))); }
}

/** 已经导入过 `OFFICE` 的一套。 */
export function office(): Desk {
  const desk = new Desk();
  desk.load(OFFICE, null);
  return desk;
}

export const named = <T extends { id: Id; name: string }>(table: Record<Id, T>, name: string): T =>
  list(table).find((one) => one.name === name) ?? assert.fail(`没有“${name}”`);
export const none = { added: 0, updated: 0, skipped: 0 };
/** 只有这几句问题。 */
export const says = (done: Imported): string[] =>
  done.issues.map(({ sheet, row, field, level, message }) => `${level} ${sheet}${row ?? ''}${field ? ` ${field}` : ''}：${message}`);
/** 改一格：第几行从 2 数起。 */
export function set(book: Book, sheet: SheetName, line: number, head: string, value: ExcelValue): Book {
  const { key } = columnsOf(sheet).find((column) => column.head === head)!;
  book.sheets[sheet]!.rows.find((row) => row.line === line)!.cells[key] = value;
  return book;
}
/** 哪一行写着这个。 */
export const lineOf = (book: Book, sheet: SheetName, text: string): number =>
  book.sheets[sheet]!.rows.find(({ cells }) => Object.values(cells).includes(text))?.line ?? assert.fail(`${sheet}表里没有“${text}”`);
