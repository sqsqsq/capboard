// 一格：文件里填的怎么读、怎么比、错在哪。
import { isDate } from '../plan/base.ts';
import type { FieldError } from '../plan/types.ts';
import type { ExcelValue } from './read-xlsx.ts';
import type { Column, Kind } from './sheets.ts';

export type Value = string | number | string[];

/** 这一行不能用。`field` 是列名。 */
export class Bad extends Error {
  readonly field?: string;
  constructor(message: string, field?: string) { super(message); this.field = field; }
}
export const bad = (message: string, field?: string): never => { throw new Bad(message, field); };
/** 核心的检查有一条不过就报。`heads` 把核心的字段名换成列名。 */
export function pass(heads: Record<string, string>, ...checks: (FieldError | null | false | undefined)[]): void {
  const first = checks.find((one) => !!one);
  if (first) bad(first.text, heads[first.field ?? '']);
}

/** 给人看的日期：“3 月 4 日”，不是今年的写全年份。 */
export const dayText = (day: string, today: string): string =>
  `${day.slice(0, 4) === today.slice(0, 4) ? '' : `${day.slice(0, 4)} 年 `}${+day.slice(5, 7)} 月 ${+day.slice(8, 10)} 日`;

export const split = (text: string): string[] => text.split('、').map((part) => part.trim()).filter(Boolean);

function numberOf(kind: Kind, value: ExcelValue): number | null {
  const text = typeof value === 'string' ? value.trim() : '';
  const percent = kind === 'percent' && /^\d+(\.\d+)?%$/.test(text);
  const n = typeof value === 'number' ? value : percent ? Number(text.slice(0, -1)) : /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  // 格子设成了百分比格式：填 50% 存的是 0.5
  const real = kind === 'percent' && typeof value === 'number' && n > 0 && n <= 1 ? n * 100 : n;
  return Math.round(real * 100) / 100;
}

/** 拿来比的样子：写法不同、意思一样的算一样。 */
export function textOf(kind: Kind, value: ExcelValue): string | null {
  if (value === null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  if (kind === 'int' || kind === 'num' || kind === 'percent') return String(numberOf(kind, value) ?? value);
  if (kind === 'list' && typeof value === 'string') return split(value).sort().join('、');
  return String(value).trim().replace(/\r\n?/g, '\n');
}

/** 读一格。填得不对就报错，写清怎么改。 */
export function read({ key, kind, head }: Column, value: ExcelValue): Value {
  if (kind === 'date') {
    const day = textOf(kind, value);
    return isDate(day) && day > '2000' && day < '2100' ? day : bad(`${head}不是日期。请写成 2027-01-04`, head);
  }
  if (kind === 'int' || kind === 'num' || kind === 'percent') {
    const n = numberOf(kind, value);
    if (n === null || (kind === 'int' && !Number.isInteger(n))) return bad(`${head}请填${kind === 'int' ? '整数' : '数字'}，不能是负数`, head);
    return kind === 'percent' && n > 100 ? bad(`${head}须在 0～100 之间`, head) : n;
  }
  if (typeof kind !== 'string') {
    const text = textOf(kind, value) ?? '';
    return kind.includes(text) ? text : bad(`${head}只能填${kind.join('、')}`, head);
  }
  if (typeof value === 'number' && key === 'empNo') return bad('工号被 Excel 识别为数字，开头的 0 可能已丢失。请将单元格设为文本格式后重新填写', head);
  if (typeof value === 'number' && kind === 'code') {
    return bad(`${head}可能被 Excel 转为数字（例如 27.10 变为 27.1）。请将单元格设为文本格式后重新填写`, head);
  }
  if (typeof value !== 'string') return bad(`${head}请填写文字`, head);
  return kind === 'list' ? split(value) : value.trim().replace(/\r\n?/g, '\n');
}
