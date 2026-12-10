import { validDate } from '../core/calendar.ts';
import { ApiError, invalid } from '../server/errors.ts';
import type { Body } from '../server/write.ts';
import { columns, headers, type ExcelRow, type ExcelValue, type Sheet } from './read-xlsx.ts';

export interface Issue {
  sheet: Sheet;
  row?: number;
  field?: string;
  level: '错误' | '提醒';
  message: string;
}

const dates = new Set(['joinDate', 'leaveDate', 'from', 'to', 'releaseDate', 'proposedOn',
  'expectedRelease', 'dependencyReady', 'earliestStart', 'remainingAsOf', 'startDate']);
const counts = new Set(['crowdDays', 'fullTestDays', 'cloudAheadDays', 'devPeople', 'devDaysEach',
  'testPeople', 'testDaysEach', 'queueOrder']);
const manDays = new Set(['fullTestPersonDays', 'devFixPersonDays', 'personDays']);
const nameLists = new Set(['roles', 'devNames', 'testNames']);
const positive = new Set(['crowdDays', 'fullTestDays', 'cloudAheadDays', 'devPeople', 'queueOrder', 'personDays']);

export function headerErrors(sheet: Sheet, row: ExcelValue[]): string[] {
  return headers[sheet].filter((header, index) => typeof row[index] !== 'string'
    || (row[index] as string).replace(/^\*\s*/, '').trim() !== header);
}

export function label(sheet: Sheet, key: string): string {
  return headers[sheet][(columns[sheet] as readonly string[]).indexOf(key)] ?? key;
}

export function normalizeRow(sheet: Sheet, row: ExcelRow): Body {
  const out: Body = {};
  for (const [key, value] of Object.entries(row.values)) {
    if (value === null) continue;
    const name = label(sheet, key);
    if (dates.has(key)) {
      const date = value instanceof Date ? value.toISOString().slice(0, 10) : value;
      if (typeof date !== 'string' || !validDate(date)) invalid(`${name}不是日期。请写成 2027-01-04`, { field: key });
      out[key] = date;
    } else if (counts.has(key) || manDays.has(key)) {
      const number = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
      if (typeof number !== 'number' || !Number.isFinite(number) || (counts.has(key) && !Number.isSafeInteger(number))
        || number < 0 || (positive.has(key) && number === 0)) invalid(`${name}输入有误`, { field: key });
      out[key] = number;
    } else if (nameLists.has(key)) {
      if (typeof value !== 'string') invalid(`${name}请填写文字，用“、”分隔`, { field: key });
      out[key] = value.split('、').map((part) => part.trim()).filter(Boolean);
    } else if (key === 'train' && typeof value === 'number') {
      invalid('认不出这一班。可能是 27.10 被 Excel 变成了数字，请把这一列设成文本后重填', { field: key });
    } else {
      if (typeof value !== 'string') invalid(`${name}请填写文字`, { field: key });
      out[key] = value;
    }
  }
  return out;
}

export function issueFromError(sheet: Sheet, error: unknown, row?: number): Issue {
  if (!(error instanceof ApiError)) throw error;
  const key = error.details.field as string | undefined;
  return { sheet, row, field: key ? label(sheet, key) : undefined, level: '错误', message: error.message };
}
