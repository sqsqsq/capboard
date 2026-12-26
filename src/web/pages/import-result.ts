// 导入导出页和服务端打交道的几行，加上从回答里取的几句话。不碰界面，能直接测。
// 回答的样子只写一份，在 src/io/import.ts；这里只引类型，读 Excel 的包不会打进网页。
import type { Counts, Imported, Issue, RowChange } from '../../io/import.ts';
import { call, stamped } from '../client.ts';

export type { Counts as Count, Issue, RowChange } from '../../io/import.ts';
/** `POST import/check`、`import/apply` 的回答 */
export type Preview = Omit<Imported, 'after' | 'logs' | 'notices'> & {
  dataVersion: number;
  /** 问题和改动只回前面一些，这里是没列出来的各有几条 */
  more?: { issues: number; rows: number };
  /** 写进去了才有 */
  importId?: number;
};

export const API = 'api/v2/';
const path = (way: 'check' | 'apply', file: File, take: string[], extra: Record<string, string> = {}) =>
  `import/${way}?${new URLSearchParams({ name: file.name, take: JSON.stringify(take), ...extra })}`;
export const checkFile = (file: File, take: string[] = []): Promise<Preview> => call(path('check', file, take), file, { ms: 60_000 });
/** reason：首次导入不用填 */
export const applyFile = (file: File, take: string[], got: Preview, reason?: string): Promise<Preview> =>
  call(path('apply', file, take, { baseVersion: String(got.dataVersion), ...reason && { reason } }), file, { ms: 60_000 });
/** 问题清单文件，里面是全的 */
export async function issuesFile(file: File, take: string[]): Promise<Blob> {
  const reply = await fetch(API + path('check', file, take, { as: 'xlsx' }), {
    method: 'POST',
    headers: { ...stamped(), 'Content-Type': 'application/octet-stream' },
    body: file,
  });
  if (!reply.ok) throw new Error(String(reply.status));
  return reply.blob();
}

const sum = (got: Preview, key: Exclude<keyof Counts, 'unread'>) => Object.values(got.counts).reduce((n, count) => n + count[key], 0);
const wrote = (added: number, updated: number): string =>
  [added && `新增 ${added} 条`, updated && `更新 ${updated} 条`].filter(Boolean).join('、');
/** 这一次会写入多少：“新增 12 条、更新 3 条” */
export const willWrite = (got: Preview): string => wrote(sum(got, 'added'), sum(got, 'updated'));
/** 写到了哪几张表，没动的表不提：“人员 新增 2 条；需求 更新 1 条” */
export const wroteWhere = (got: Preview): string =>
  Object.entries(got.counts).filter(([, c]) => c.added || c.updated).map(([sheet, c]) => `${sheet} ${wrote(c.added, c.updated)}`).join('；');
/** 没采用的行。整张没读的表另说，它的行不算在这里 */
export const skipped = (got: Preview): number => Object.values(got.counts).reduce((n, one) => n + (one.unread ? 0 : one.skipped), 0);
/** 会写入的一共几条。rows 只回前面一些，不能拿它的长度当总数 */
export const written = (got: Preview): number => sum(got, 'added') + sum(got, 'updated');

/** 缺了必填的列、整张没读的表 */
export const lostSheets = (got: Preview): string[] => Object.entries(got.counts).filter(([, one]) => one.unread).map(([sheet]) => sheet);
/** 文件里一行数据也没有：空白模板原样传上来 */
export const noData = (got: Preview): boolean => !got.errors && !written(got) && !skipped(got) && !sum(got, 'unchanged');
/** 先列错误，再列提醒；只看错误时不要提醒 */
export const issuesIn = (got: Preview, only: boolean): Issue[] => {
  const bad = got.issues.filter((one) => one.level === '错误');
  return only ? bad : [...bad, ...got.issues.filter((one) => one.level !== '错误')];
};
/** 改动里的一格怎么写：新增的只写内容；原来是空的写“填入”；其余写从什么改成什么 */
export function change(kind: RowChange['kind'], { from, to }: RowChange['fields'][number]) {
  const none = (value: typeof from) => value === null || value === '';
  if (kind === '新增') return { to };
  return none(from) ? { fill: true, to: none(to) ? '空' : to } : { from, to: none(to) ? '空' : to };
}

/** 问题清单上面那句：几个错误、几个提醒。整份都不能导入的，不说“其他行照常导入” */
export const issuesNote = (got: Preview): string => {
  const words = [got.errors && `${got.errors} 个错误`, got.warnings && `${got.warnings} 个提醒`].filter(Boolean).join('，');
  return `${words}。${got.canConfirm ? '有错误的行不会导入，其他行照常导入。' : ''}`;
};

/** 结论一句话：能不能导入，写入多少，有几条未采用。只有真的和看板一致才打勾 */
export function verdict(got: Preview): { tone: 'ok' | 'warn' | 'bad'; text: string } {
  const skip = skipped(got), lost = lostSheets(got).length;
  const left = [lost && `${lost} 张表无法导入`, skip && `${skip} 条未采用`].filter(Boolean).join('，'), rest = left && `，${left}`;
  if (!got.canConfirm) return { tone: 'bad', text: '这份文件不能导入，请按下面的说明修改后重新选择' };
  if (!got.changed && got.errors) return { tone: 'bad', text: `${left || `有 ${got.errors} 个错误`}，没有写入任何内容` };
  if (noData(got)) return { tone: 'warn', text: '文件里没有数据' };
  if (!got.changed) return { tone: rest ? 'warn' : 'ok', text: `没有要写入的内容${rest || '，文件与看板一致'}` };
  return { tone: rest ? 'warn' : 'ok', text: `将${willWrite(got)}${rest}` };
}
