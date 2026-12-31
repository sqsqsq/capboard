// 人力投入汇报的导出：一份 Excel，第一张写明范围、截至日、单位和口径，后面每种看法一张，最后是明细。
import ExcelJS from 'exceljs';
import { calc } from '../plan/calc.ts';
import { amount, basisOf, DIMS, KINDS, linesOf, MEASURES, noFacts, NONE, noPast, pdOf, RULES, spanName, spanState, sums, TYPES, valueOf, wordsOf, workOf, type Cover, type Report, type Sums } from '../plan/report.ts';
import type { State } from '../plan/types.ts';

export interface ReportAbout {
  /** 统计范围：整个部门，或者哪几个组 */
  scope: string;
  /** 能不能看到每个人的 */
  full: boolean;
  fixes: number;
  /** 导出的是更正前的原记录 */
  old: boolean;
}
type Cells = (string | number | null)[];

/** 叫法照这一份 state，要在 within 里调用。 */
export function reportBook(state: State, page: Report, about: ReportAbout): ExcelJS.Workbook {
  const book = new ExcelJS.Workbook(), words = wordsOf(calc(state)), all = sums(state, page), { any = 0, end = 0, work = 0, hand = 0 } = page.heads.all ?? {};
  const add = (name: string, head: string[], rows: Cells[], widths: number[]) => {
    const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.addRow(head).font = { bold: true };
    for (const row of rows) sheet.addRow(row);
    head.forEach((_, i) => { sheet.getColumn(i + 1).width = widths[i] ?? 16; });
    return sheet;
  };
  const types = [...TYPES, ...all.by.无可核实明细 ? ['无可核实明细' as const] : []], { missing, first, cover: { all: whole } } = page, none = noFacts(whole);
  const value = (m: Parameters<typeof valueOf>[0], x: Sums, n: Cover) => valueOf(m, x, n) ?? NONE, typed = (t: typeof types[number]) => ({ past: true as const, of: (x: Sums) => x.by[t] });
  const rule = (label: string) => RULES.find(([name]) => name.split('和').includes(label))?.[1] ?? null;
  const about1: Cells[] = [
    ['统计期间', spanName(page.from, page.to)],
    ['统计范围', about.scope],
    ['数据截至', spanState(page).replace(/^数据截至 /, '')],
    ['单位', '人天（1 人 100% 投入 1 个工作日）'],
    ['历史更正', about.fixes ? `${about.fixes} 次，本文件为${about.old ? '更正前的原记录' : '更正后的数据'}` : '无'],
    ['没有记录的工作日', missing ? `${missing} 天，期间已过 ${whole.past} 个工作日。${first ? `最早的记录为 ${first}` : '看板尚未产生历史记录'}` : '无', missing ? rule('没有记录的工作日') : null],
    ['待核实投入', all.odd ? `${pdOf(all.odd)} 人天，未计入已记录投入` : noPast(whole) ? NONE : '无'],
    ['在职人数', none ? NONE : `期间 ${any} 人（按人去重），期末 ${end} 人，其中 ${work} 人计入产能${hand ? `；另有按人数管理的 ${hand} 人` : ''}${missing ? '。不含没有记录的工作日' : ''}`],
    ...about.full ? [] : [['人员明细', '当前权限仅可查看汇总和本人明细'] as Cells],
    [],
    ...MEASURES.map((m): Cells => [m.label, value(m, all, whole), rule(m.label)]),
    ...types.map((t): Cells => [`投入·${t}`, value(typed(t), all, whole), null]),
    ['工作类型', null, rule('工作类型')]
  ];
  const sheet = add('说明', ['项目', '内容', '统计口径'], about1, [22, 44, 100]);
  for (const i of [2, 3]) sheet.getColumn(i).alignment = { wrapText: true, vertical: 'top', horizontal: 'left' };
  for (const dim of DIMS) {
    if (dim === '按人员' && !about.full) continue;
    const caps = dim !== '按项目' && dim !== '按工作类型', use = MEASURES.filter((m) => caps || !m.caps);
    // 有几天没有记录的，每个月写上缺几天，合计写明不含
    const gap = dim === '按月' && missing > 0;
    const line = (name: string, x: Sums, n: Cover): Cells => [name, ...use.map((m) => value(m, x, n)), ...types.map((t) => value(typed(t), x, n)), ...gap ? [n.past - n.kept] : []];
    add(dim, [dim.slice(1), ...use.map((m) => m.label), ...types.map((t) => `投入·${t}`), ...gap ? ['没有记录的工作日'] : []], [
      ...linesOf(state, page, dim).map((r) => line(words.row(dim, r.id), r.sum, r.cover)), line(missing ? '合计（不含没有记录的工作日）' : '合计', all, whole)
    ], [36]).lastRow!.font = { bold: true };
  }
  add('明细', ['开始日期', '结束日期', '工作日', '组', '人员', '工作', '工作类型', '每天投入（%）', '人天', '状态', '依据'], none ? [[spanState(page)]] : page.facts.map((f): Cells => [
    f[6], f[7], f[8], words.row('按组', f[0] ?? ''), words.who(f), words.work(f[2]), workOf(state, f[2]).type, Math.round(f[5]), pdOf(amount(f)), KINDS[f[3]], basisOf(f)
  ]), [13, 13, 9, 20, 16, 44, 18, 14, 10, 14, 16]);
  return book;
}
