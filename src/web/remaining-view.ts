// 改剩余天数（5.32、7.19 节，W-52、W-53）：抽屉、预览、回执、没开工的说明的字。纯函数，数取 GET /assignments/{id}/prefill 和改剩余天数的预览。
import type { Workdays } from '../core/calendar.ts';
import { leftChange, overloadSpans, poolPhase, spaced } from '../core/wording.ts';
import { day, daySpan } from './v2-view.ts';

type Data = Record<string, any>;

export function remainingEffort(remaining: number, people: number, pct: number): string {
  return `还要 ${remaining} 个工作日（每天 ${pct}%，约 ${Math.round(remaining * people * pct / 10) / 10} 人天）`;
}

/** 抽屉“现在记的”一行（原型）：“还剩 11 天（3 月 3 日，开发 1 记）· 计划 3 月 18 日做完”；who 是记那一笔的人，查不到就不写。
 *  没记过的写“{阶段}：计划 {从哪天到哪天}”。 */
export function remainingNow(row: Data, prefill: Data, who?: string): string {
  const last = prefill.last;
  return last ? `还剩 ${last.remaining} 天（${day(last.date)}${who ? `，${who} ` : ''}记）· 计划 ${day(prefill.plannedEnd)}做完`
    : `${row.phase}：计划 ${daySpan(row.forecast?.from ?? row.actualStart, prefill.plannedEnd)}`;
}

/** 记那一笔剩余天数的人：这条需求的历史里最后一次给这段承接改剩余天数的人。 */
export function remainingBy(history: Data[] = [], id: string): string | undefined {
  return history.filter((entry) => entry.kind === 'assign.remaining' && entry.target?.id === id)
    .sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1)?.byName;
}

/** 剩余天数旁那句（7.19 节）：预填怎么来的；中间隔了周末、节假日的写只少了几天。
 *  原型：按计划推算的前面写“预填 N，是计划推算：”，填的数和预填不一样了写“原来预填 N”。value 是框里现在的数。 */
export function prefillHint(prefill: Data, workdays: Workdays, value?: string): string {
  const { date, last } = prefill;
  if (last?.date === date) return `${day(date)}记的是 ${last.remaining} 天`;
  const lead = `${value != null && value !== String(prefill.prefill) ? '原来预填' : '预填'} ${prefill.prefill}，是计划推算：`;
  const head = `按计划到 ${day(date)}还剩 ${prefill.prefill} 天`;
  if (!last) return `${lead}${head}。`;
  const counted = workdays.between(last.date, date).filter((one) => one > last.date).length;
  const calendarDays = (Date.parse(date) - Date.parse(last.date)) / 86_400_000;
  return `${lead}${head}；${day(last.date)}记的是 ${last.remaining} 天。${calendarDays > counted ? `中间的周六、周日不算，只少了 ${counted} 天。` : ''}`;
}

/** 新的做完日（7.19 节）：剩 0 天是更新日期那天；否则从更新日期的下一个工作日起数第 n 个工作日。 */
export function newFinish(n: number, date: string, workdays: Workdays): string | undefined {
  if (n === 0) return date;
  const start = workdays.next(date);
  return start ? workdays.nth(start, n) : undefined;
}

/** “{日子}是从 {下一个工作日}起数第 {N} 个工作日。” */
export function finishLine(n: number, date: string, workdays: Workdays): string {
  if (!Number.isSafeInteger(n) || n < 0) return '';
  const finish = newFinish(n, date, workdays);
  if (!finish) return '超出日历范围。';
  return n === 0 ? `剩 0 天：${day(date)}就做完。` : `${day(finish)}是从 ${day(workdays.next(date))}起数第 ${n} 个工作日。`;
}

const toSeal = (n?: number | null) => n == null ? '算不出' : n < 0 ? `过 ${-n} 个工作日` : `${n} 个工作日`;
const pair = (now: string, after: string) => now === after ? `${after}，不变` : after;

/** 预览的表（5.32 节）：这一段做完、后面几段的日子、离封版、预计，各写“现在”“改后”。 */
export function remainingTable(preview: Data, row: Data, item: Data, seal?: string) {
  const rows: { name: string; now: string; after: string; tone: '' | 'chg' | 'bad' }[] = [];
  const tone = (changed: boolean, bad = false) => !changed ? '' as const : bad ? 'bad' as const : 'chg' as const;
  const f = preview.finish ?? {};
  rows.push({ name: `${row.phase}做完`, now: day(f.now), after: pair(day(f.now), day(f.after)), tone: tone(f.now !== f.after) });
  for (const next of preview.downstream ?? []) {
    const now = daySpan(next.from.now, next.to.now);
    const after = daySpan(next.from.after, next.to.after);
    rows.push({ name: `${next.phase} · ${who(next, item)}`, now, after: pair(now, after), tone: tone(now !== after) });
  }
  const gap = preview.toFreeze ?? {};
  if (gap.now != null || gap.after != null) rows.push({ name: `离 ${item.committedTrain} 封版${seal ? `（${day(seal)}）` : ''}`,
    now: toSeal(gap.now), after: pair(toSeal(gap.now), toSeal(gap.after)), tone: tone(gap.now !== gap.after, (gap.after ?? 0) < 0) });
  const train = preview.forecast ?? {};
  const late = !!item.committedTrain && !!train.after && train.after > item.committedTrain;
  const moved = train.now !== train.after;
  rows.push({ name: '预计', now: train.now ?? '未定',
    after: moved ? `${train.after ?? '未定'}${late ? `（承诺 ${item.committedTrain}，预计延期）` : ''}` : `${train.now ?? '未定'}，不变`, tone: tone(moved, late) });
  return rows;
}

/** 后面那段是谁的（原型“测试 · 测试 1”）：指定了人的写人名，配合测试和没指定人的写池名。 */
function who(next: Data, item: Data): string {
  const names: string[] = next.phase === '配合测试' ? [] : (item.assignments ?? []).find((row: Data) => row.id === next.id)?.names ?? [];
  return names.length ? names.join('、') : next.poolName ?? '池未定';
}

const moved = (next: Data) => next.from.now !== next.from.after || next.to.now !== next.to.after;

/** 后面几段承接跟着挪（原型）：每段一块，块头“测试 1 的测试”，一句“跟着顺延 3 个工作日：3 月 24 日开始，4 月 14 日测完（原来 3 月 19 日～4 月 9 日）。
 *  配合测试跟着测试走。”配合测试不单列，跟在它跟的测试后面一句带过。 */
export function downstreamShifts(preview: Data, item: Data, workdays: Workdays) {
  const rows: Data[] = preview.downstream ?? [];
  return rows.filter((next) => next.phase !== '配合测试' && moved(next)).map((next) => {
    const [a, b] = [next.from.now, next.from.after].sort();
    const n = workdays.between(a, b).filter((one) => one > a).length;
    const later = next.from.after > next.from.now;
    const follow = next.phase === '测试' && rows.some((one) => one.phase === '配合测试' && moved(one));
    return { head: `${spaced(who(next, item), '的')}${next.phase}`, lead: later ? '跟着顺延' : '跟着提前', amount: `${n} 个工作日`,
      rest: `：${day(next.from.after)}开始，${day(next.to.after)}${next.phase === '测试' ? '测完' : '做完'}（原来 ${daySpan(next.from.now, next.to.now)}）。${follow ? '配合测试跟着测试走。' : ''}`,
      short: `${spaced(who(next, item), '的')}${next.phase}${later ? '顺延' : '提前'} ${n} 个工作日，到 ${daySpan(next.from.after, next.to.after)}${follow ? '，配合测试跟着' : ''}` };
  });
}

/** 后面几段承接跟着挪的一句一段：“测试 1 的测试：3 月 24 日～4 月 14 日（原来 3 月 19 日～4 月 9 日）”。 */
export function downstreamLines(preview: Data): string[] {
  return (preview.downstream ?? []).filter(moved)
    .map((next: Data) => `${poolPhase(next.poolName ?? '', next.phase)}：${daySpan(next.from.after, next.to.after)}（原来 ${daySpan(next.from.now, next.to.now)}）`);
}

/** 保存以后“我的承接”那几行写“原来 ……”：挪了日子的后面几段（配合测试也算），承接编号 → 原来的日子。 */
export const movedSpans = (preview?: Data): Record<string, string> => Object.fromEntries((preview?.downstream ?? []).filter(moved)
  .map((next: Data) => [next.id, daySpan(next.from.now, next.to.now)]));

/** 预览的“人力”块（原型 v11-remaining.html）：各班各池写“每天至少还剩 a → b 人”，同当前班次卡；这一班没超载的接“，没有超载。”。
 *  变成超载的照 R-04 写“还剩 0 人 → 超载 1 人”；新的超载按池按天另列（同调整班次）。只写最先变的两班。 */
export function remainingCapacity(preview: Data, workdays?: readonly string[]): string[] {
  const impact = preview.impact ?? {};
  const left = (impact.trains ?? []).flatMap(({ train, pools = [] }: Data) => {
    const changed = pools.filter(({ people: [a, b] }: Data) => a != null && b != null && a !== b);
    if (!changed.length) return [];
    const parts = changed.map(({ pool, name, people: [a, b] }: Data) => spaced(name ?? pool, leftChange(a, b).replace(/^还可安排 (?=[\d.]+ →)/, '每天至少还可安排 ')));
    return [`${train} ${parts.join('；')}${changed.every(({ people: [, b] }: Data) => b >= 0) ? '，没有超载。' : ''}`];
  });
  return [...left.slice(0, 2), ...left.length > 2 ? [`另有 ${left.length - 2} 班的还剩也变了`] : [], ...overloadSpans((impact.newOverloads ?? []).filter((row: Data) => row.date), workdays)];
}

/** 原因框的标签：预计班次会变的必填（7.14 节）。 */
export const reasonLabel = (preview?: Data) => preview && preview.forecast?.now !== preview.forecast?.after ? '原因（必填：预计班次会变）'
  : preview ? '原因（选填：预计班次不变）' : '原因';

/** 回执（5.32 节）：第一行、第二行的“真改了的”。计划做完日不变的写“计划不变，还是 {日子}做完。” */
export function remainingReceipt(item: Data, row: Data, n: number, preview?: Data, overloads: string[] = [], workdays?: Workdays) {
  const what = `${spaced(item.name, '的')}${row.phase}剩余天数改为 ${n} 天`;
  const f = preview?.finish ?? {};
  const t = preview?.forecast ?? {};
  if (!preview || f.now === f.after) return { text: `已把${what}。计划不变，还是 ${day(f.after ?? row.forecast?.planEnd)}做完。`, actual: overloads.join('；') || undefined };
  const train = t.now === t.after ? `预计还是 ${t.after ?? '未定'}` : `预计 ${t.now ?? '未定'} → ${t.after ?? '未定'}`;
  // 有日历时照原型写“测试 1 的测试顺延 3 个工作日，到 ……，配合测试跟着”
  const later = workdays ? downstreamShifts(preview, item, workdays).map((shift) => shift.short) : downstreamLines(preview);
  const actual = [...later, ...overloads].join('；');
  return { text: `已把${what}。计划 ${day(f.after)}做完，${train}。`, actual: actual || undefined };
}

/** 没开工的承接（5.32 节）：没有“改剩余天数”，状态旁的说明，第一句加粗。who 是能改预估的人：组长够 3 级写组长，不够的按 5.31 节规则取（assignFinder）。
 *  follow 是 v2-view 的 followLine（“日子跟着开发走：……不用你改。”，原型），跟在前面哪段后面的才有。 */
export function notStartedNote(level: number, who?: string, follow = ''): string[] {
  return ['还没开工，没有“改剩余天数”：开工以后才改剩余天数。', '还没开工时，改的是预估人天。改预估要 3 级，自己的承接也一样。',
    ...level < 3 ? [`你现在 ${level} 级：改预估要 3 级，可以找 ${who ?? '池的组长'}。`] : [], ...follow ? [follow] : [], '提前开工：点“开始”，以后就能改剩余天数。'];
}

/** 409（5.32 节）：“没保存上：你打开以后，{人} {时:分} 把剩余天数改成了 12 天。……” */
export function remainingConflict(conflicts: Data[] = []): string {
  const row = conflicts.find((one) => one.field === 'remaining') ?? conflicts[0];
  const what = row?.field === 'remaining' ? `把剩余天数改成了 ${row.after} 天` : row?.text ?? '改了这段承接';
  return `没保存上：你打开以后，${row ? `${row.byName} ${String(row.at).slice(11, 16)} ` : ''}${what}。“现在”已换成新值，你填的还在，看一遍预览再保存。`;
}
