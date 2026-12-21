// 设置 · 日历参数（5.28 节，D-173、D-174、D-180）：页面上的句子都在这里拼，纯函数，方便单测。
// 数据取 GET /calendar、GET /permissions、PUT /calendar/trains/{班次}?preview=true、POST /calendar/confirm 的 409。

import { Workdays } from '../core/calendar.ts';
import { overloadSpans, poolLeftLines, spaced } from '../core/wording.ts';

type Data = Record<string, any>;
export type Group = 'plan' | 'test';

export const groupTitle: Record<Group, string> = { plan: '发布计划', test: '测试和修问题的人天' };
/** 门槛只取服务端权限表（5.27 节）：发布计划用 `train`，测试那组用 `trainTesting`（8.2 节）。取不到时按 2.3 节的默认。 */
const groupAction: Record<Group, [string, number]> = { plan: ['train', 4], test: ['trainTesting', 3] };
export const groupFields: Record<Group, string[]> = {
  plan: ['releaseDate', 'crowdDays', 'cloudAheadDays', 'depart'],
  test: ['fullTestDays', 'fullTestPersonDays', 'devFixPersonDays'],
};
export const fieldLabel: Record<string, string> = {
  releaseDate: '发布日', crowdDays: '众测天数', cloudAheadDays: '云侧提前天数', depart: '是否发车', fullTestDays: '全量测试天数',
  fullTestPersonDays: '全量测试人天', fullTestShares: '各测试组分担的全量测试', devFixPersonDays: '开发修问题人天', devFixShares: '开发修问题分摊', note: '备注',
};

const weekdays = '日一二三四五六';
export const day = (date: string) => `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`;
export const fullDay = (date: string) => `${date.slice(0, 4)} 年 ${day(date)}`;
/** 和今天不是同一年的写上年份（“2026 年 12 月 15 日”）。 */
export const yearDay = (date: string, today?: string) => today && date.slice(0, 4) === today.slice(0, 4) ? day(date) : fullDay(date);
export const weekDay = (date: string) => `${day(date)} 周${weekdays[new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay()]}`;
export const clock = (at: string) => at.slice(11, 16);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** 连着三天以上的并成一段，单天挨着写（原型）：“4 月 9 日、12～14 日”“5 月 14、17、18 日”；同一个月后面几段不再写月份。 */
export function daysText(days: readonly string[]): string {
  const runs: string[][] = [];
  for (const date of [...days].sort()) {
    const run = runs.at(-1);
    if (run && addDays(run.at(-1)!, 1) === date) run.push(date); else runs.push([date]);
  }
  // 只连两天的拆成单天；同一个月挨着的单天并成“14、17、18 日”
  const parts: string[][] = runs.flatMap((run) => run.length < 3 ? run.map((date) => [date]) : [run]);
  const groups: { singles: string[]; range?: string[] }[] = [];
  for (const part of parts) {
    const last = groups.at(-1);
    if (part.length === 1 && last && !last.range && last.singles[0].slice(0, 7) === part[0].slice(0, 7)) last.singles.push(part[0]);
    else groups.push(part.length === 1 ? { singles: [part[0]] } : { singles: [], range: part });
  }
  let month = '';
  const num = (date: string) => `${Number(date.slice(8))}`;
  return groups.map(({ singles, range }) => {
    const first = range?.[0] ?? singles[0];
    const last = range?.at(-1) ?? singles.at(-1)!;
    const head = first.slice(0, 7) === month ? '' : `${Number(first.slice(5, 7))} 月 `;
    month = last.slice(0, 7);
    if (!range) return `${head}${singles.map(num).join('、')} 日`;
    return first.slice(0, 7) === last.slice(0, 7) ? `${head}${num(first)}～${num(last)} 日` : `${head}${num(first)} 日～${day(last)}`;
  }).join('、');
}

/** 周六、周日的工作日是调休上班（日子都是工作日，落在周末的只能是调休）：“5 月 8 日（调休上班）”。 */
export const workDay = (date: string) => `${day(date)}${[0, 6].includes(new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay()) ? '（调休上班）' : ''}`;

/** 一格的值，带单位（W-31）。人天是接口的单位（9 = 9 人天）。没有值的写“没指定”。 */
export function cellValue(field: string, value: unknown, week = false): string {
  if (value == null || value === '') return '没指定';
  if (field === 'depart') return value === true || value === '是' ? '发车' : '不发车';
  if (field === 'releaseDate') return week ? weekDay(String(value)) : day(String(value));
  if (/PersonDays$/.test(field)) return `${value} 人天`;
  if (/Days$/.test(field)) return `${value} 天`;
  return String(value);
}

/** GET /calendar 一班的各格现在的值。 */
export function trainValues(train: Data): Record<string, unknown> {
  const params = train.params ?? {};
  return {
    releaseDate: train.release, crowdDays: params.crowdDays, cloudAheadDays: params.cloudAheadDays, depart: train.depart,
    fullTestDays: params.fullTestDays, fullTestPersonDays: params.fullTestPersonDays, devFixPersonDays: params.devFixPersonDays, note: params.note,
  };
}

const groupOf = (field: string): Group | undefined => groupFields.plan.includes(field) ? 'plan' : /^(fullTest|devFix)/.test(field) ? 'test' : undefined;
export const trainYear = (train: string) => /^\d{2}\.\d{2}$/.test(train) ? 2000 + Number(train.slice(0, 2)) : undefined;
export const findConfirmation = (calendar: Data, year: number | undefined, group: Group): Data | undefined =>
  calendar.confirmations?.find((row: Data) => row.year === year && row.group === group);

/** 每一格的来源（7.20 节的表）。value 是这一格现在的值，“确认以后又改过”的写法要用。 */
export function sourceText(field: string, source: Data | undefined, calendar: Data, train: string, value?: unknown): string {
  const builtin = (source?.kind ?? calendar.defaults?.from) === 'file' ? '日历文件默认' : '内置默认';
  if (!source) return field === 'devFixPersonDays' ? '不扣' : builtin;
  const who = (one: Data) => `${one.byName} ${day(one.at)}`;
  if (source.afterConfirm) {
    const confirm = findConfirmation(calendar, trainYear(train), groupOf(field) ?? 'plan');
    const head = confirm?.byName ? `${confirm.byName} ${day(confirm.at)}确认后，` : '确认后，';
    return source.cleared ? `${head}${who(source.cleared)}清空，用默认值` : `${head}${who(source)}改为 ${cellValue(field, value)}`;
  }
  if (source.cleared) return `用默认值（${who(source.cleared)}清空）`;
  if (source.kind === 'import') return `第 ${source.importId} 批导入`;
  if (source.kind === 'manual') return `${who(source)}改`;
  // 开发修问题人天没有默认值：没指定就不扣
  return field === 'devFixPersonDays' ? '不扣' : builtin;
}

/** 手工改过（导入、网页、CLI、清空）的来源字深一档。 */
export const sourceSet = (source?: Data) => !!source && (source.kind === 'import' || source.kind === 'manual' || !!source.cleared);

/** 日历来源块（5.28 节）。 */
export function sourceLines(calendar: Data, today?: string) {
  const src = calendar.calendarSource ?? {};
  const file = src.from === 'file';
  const range = src.range ? `${fullDay(src.range.from)}～${fullDay(src.range.to)}` : '';
  const head = [file ? '运维配的日历文件' : '程序内置的日历', range, file ? '节假日、调休按日历文件' : `节假日按 ${src.basis ?? '国务院办公厅的放假通知'}`,
    src.scheduleFrom && `起排日 ${fullDay(src.scheduleFrom)}`].filter(Boolean).join(' · ');
  const d = calendar.defaults ?? {};
  const off: string[] = d.noDepartTrains ?? [];
  const defaults = [`每月 ${d.releaseDay} 日发布，遇周末、节假日提前`, `众测 ${d.crowdDays} 天`, `云侧提前 ${d.cloudAheadDays} 天`,
    `全量测试 ${d.fullTestDays} 天、${d.fullTestPersonDays} 人天`, d.devFixPersonDays == null ? '开发修问题不扣' : `开发修问题 ${d.devFixPersonDays} 人天`,
    off.length ? `${off.join('、')} 不发车` : ''].filter(Boolean).join(' · ');
  const last = calendar.lastImport;
  const imported = last ? `第 ${last.id} 批 · ${yearDay(last.at, today)} ${clock(last.at)} · ${last.byName} · ${last.trainParams?.length
    ? `改了 ${last.trainParams.length} 班的班次参数` : '班次参数没动'}` : '还没有正式导入过';
  return { head, defaults, imported, importId: last?.id as number | undefined };
}

/** 准备明年（日历来源块的最后一句，一直显示）。 */
export const prepareLine = '准备新一年要两种人：能维护发布计划的人（4 级）定发布计划；运维替换服务器上的日历文件，再重启看板。日历只剩 90 天时，4 级的人和管理员会收到提醒。';

/** 日历快到头（D-180，10.8 节）：离日历最后一天不到 90 天时页顶写；不到就返回 undefined。 */
export function endingBlock(calendar: Data) {
  const to: string | undefined = calendar.calendarSource?.range?.to;
  if (!to || calendar.endsInDays == null || calendar.endsInDays >= 90) return undefined;
  const next = Number(to.slice(0, 4)) + 1;
  return {
    title: `日历快到头：只到 ${fullDay(to)}，还有 ${calendar.endsInDays} 天`,
    planner: `4 级的人：定明年（${next} 年）哪几班不发车、大概哪天发布，交给运维`,
    ops: `运维：替换服务器上的日历文件，加上 ${next} 年，再重启看板`,
    // 第一次进入最后 90 天那天：最后一天减 89 天（2027-12-31 → 10 月 3 日）
    sent: `${day(addDays(to, -89))}进入最后 90 天时，已经提醒过 4 级的人和管理员，各一条，只提醒这一次；重启看板不会再提醒。`,
  };
}

/** 回看（5.28 节）。 */
export const lookbackLine = (asOf: string) => `你在回看 ${day(asOf)}。下面是那天的日历、来源和确认状态，那天以后的改动和确认都不算进来。回看时不能改。`;

/** 日子怎么推（表下一句），几个数取默认值。 */
export function deriveLine(defaults: Data = {}): string {
  return `日子从发布日往前推：发布日前 ${defaults.crowdDays ?? 4} 个工作日开始众测，众测前 ${defaults.fullTestDays ?? 3} 个工作日全量测试，`
    + `全量测试前一个工作日封版；云侧封版比封版早 ${defaults.cloudAheadDays ?? 4} 个工作日。全量测试多一天，封版就提前一天。`;
}

// —— 权限：块头一句、只读原因（5.27 节）——

export function threshold(permissions: Data | undefined, group: Group): number {
  const [action, fallback] = groupAction[group];
  return permissions?.actions?.find((row: Data) => row.action === action)?.minimum ?? fallback;
}
/** “{角色}（名单里有 {人}）”：等级不低于 N 的角色，不列管理员；人取服务端的 holders.text。 */
export function whoCan(permissions: Data | undefined, level: number): string {
  const roles = Object.entries(permissions?.roleLevels ?? {}).filter(([role, n]) => role !== '管理员' && (n as number) >= level).map(([role]) => role).join('、');
  const holders = permissions?.levels?.find((row: Data) => row.level === level)?.holders?.text;
  return `${roles}${holders ? `（${holders}）` : ''}`;
}
// 没身份、没登录的照 D-85（2026-12-17 架构师定，撤回 R-08 的“统一账号模式按 0 级藏按钮”）：level 给 undefined，按钮照样给，
// 点了选人模式先选身份、统一账号模式跳登录（env.runLevel → choose）。
// 页面块头、调整抽屉里只读那组的原因用 roster-view.ts 的 heads.calendar、heads.releasePlan、heads.testDays（A-22）。

// —— 确认卡（5.28 节）——

export interface ConfirmCard {
  title: string;
  need: string;
  status: '未确认' | '已确认';
  /** 已确认的：“开发经理乙 3 月 4 日确认”。 */
  by?: string;
  /** “确认后改过 N 格 →”，到改动记录。 */
  changed?: string;
  /** 默认值变了的格子：“27.04 的全量测试天数：确认时 3 天，现在 4 天（日历文件）”。 */
  defaultsChanged: string[];
  notes: string[];
  /** 按钮：未确认的“确认 2027 年度发布计划”（主按钮）；确认后改过、默认值变了的“重新确认”（次按钮）。没权限、回看时不给。 */
  button?: { label: string; primary: boolean };
  /** 够不着的写一句（2 级以下的写在页面块头，这里不重复）。 */
  perm?: string;
}

/**
 * 一年度一组的确认卡。level 是当前身份的等级，没选身份的（选人模式）传 undefined：按钮照样给，点了先选身份。
 */
export function confirmCard(calendar: Data, year: number, group: Group, { level, lookback = false, permissions }: {
  level?: number; lookback?: boolean; permissions?: Data;
}): ConfirmCard {
  const row = findConfirmation(calendar, year, group) ?? { status: '未确认' };
  const need = threshold(permissions, group);
  const confirmed = row.status === '已确认';
  const notes = [group === 'plan' ? '发布日、众测天数、云侧提前天数、是否发车。确认只是标记，记下谁、哪天、每一格的值，不改数。'
    : '全量测试天数、全量测试人天和分摊、开发修问题人天和分摊。'];
  if (group === 'test' && !confirmed) notes.push('没确认时照样按这些数算；班次、各组人手上用到它的可安排人手和超出情况，标“按未确认的全量测试人天算”。');
  const defaultsChanged = (row.defaultsChanged ?? []).map((cell: Data) =>
    `${cell.train} 的${fieldLabel[cell.field] ?? cell.field}：确认时 ${cellValue(cell.field, cell.before)}，现在 ${cellValue(cell.field, cell.after)}（${cell.from === 'file' ? '日历文件' : '内置默认'}）`);
  const allowed = !lookback && (level === undefined || level >= need);
  const again = confirmed && (row.changedCount > 0 || defaultsChanged.length > 0);
  const button = !allowed || (confirmed && !again) ? undefined
    : confirmed ? { label: '重新确认', primary: false } : { label: `确认 ${year} 年度${groupTitle[group]}`, primary: true };
  const perm = !lookback && level !== undefined && level < need && level >= Math.min(threshold(permissions, 'plan'), threshold(permissions, 'test'))
    ? `确认${groupTitle[group]}要 ${need} 级：${whoCan(permissions, need)}。你现在 ${level} 级，这一组只能看。` : undefined;
  return {
    title: groupTitle[group], need: `${need} 级确认`, status: confirmed ? '已确认' : '未确认',
    by: confirmed ? `${row.byName} ${day(row.at)}确认` : undefined,
    changed: confirmed && row.changedCount > 0 ? `确认后改过 ${row.changedCount} 格 →` : undefined,
    defaultsChanged, notes, button, perm,
  };
}

/** 改过的格子按来源并成几组（R-11）：同一来源的一组，组的先后按第一次出现，不逐班列。 */
export function bySource<T>(cells: readonly T[], key: (cell: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const cell of cells) groups.set(key(cell), [...groups.get(key(cell)) ?? [], cell]);
  return [...groups.values()];
}

/** 卡上一句来源概况（原型的写法）：各班一样的导入、手工值写“各班 X（来源）”；同一来源的几班并成“N 班 X（来源）”，
 *  只有一班的写“{班次} 的 X（来源）”；没人动过的并成“其余是内置默认”。 */
export function groupSummary(calendar: Data, year: number, group: Group): string {
  const trains = (calendar.trains ?? []).filter((train: Data) => trainYear(train.train) === year);
  const builtin = calendar.defaults?.from === 'file' ? '日历文件默认' : '内置默认';
  const parts: string[] = [];
  let untouched = 0;
  for (const field of groupFields[group]) {
    const cells = trains.map((train: Data) => {
      const value = trainValues(train)[field];
      const raw = train.source?.[field];
      // 只有一班、手工改的照准备清单的写法（5.24 节）：“27.04 的发布日，开发经理乙 12 月 16 日改成了 4 月 21 日”
      const manual = raw?.kind === 'manual' && !raw.afterConfirm && !raw.cleared ? `，${raw.byName} ${day(raw.at)}改成了 ${cellValue(field, value)}` : undefined;
      return { train: train.train, value: cellValue(field, value, field === 'releaseDate'), source: sourceText(field, raw, calendar, train.train, value), set: sourceSet(raw), manual };
    });
    const label = fieldLabel[field];
    const set = cells.filter((cell: Data) => cell.set);
    if (field === 'devFixPersonDays' && !set.length && cells.every((cell: Data) => cell.value === '没指定')) parts.push('开发修问题没指定，不扣');
    else if (!set.length) untouched++;
    else for (const group of bySource(set, (cell: Data) => cell.source)) {
      const [first] = group;
      const head = group.length === cells.length ? '各班' : `${group.length} 班`;
      parts.push(group.length === 1 ? `${first.train} 的${label}${first.manual ?? ` ${first.value}（${first.source}）`}`
        : new Set(group.map((cell: Data) => cell.value)).size === 1 ? `${head}${label} ${first.value}（${first.source}）` : `${head}的${label}（${first.source}）`);
    }
  }
  if (!parts.length) return `${trains.length} 班都是${builtin}，还没人改过。`;
  return `${parts.join('；')}${untouched ? `；其余是${builtin}` : ''}。`;
}

// —— 确认抽屉（5.28 节）——

export function confirmDrawerText(calendar: Data, year: number, group: Group) {
  const rows: Data[] = (calendar.trains ?? []).filter((train: Data) => trainYear(train.train) === year);
  const trains = rows.map((train: Data) => train.train);
  const span = trains.length ? `${trains[0]}～${trains.at(-1)}` : '';
  // 测试那组照原型 cft：说清确认就是说这些数对；各班全量测试人天一样的，点明是哪来的
  const amounts = [...new Set(rows.filter((train) => train.depart).map((train) =>
    `${cellValue('fullTestPersonDays', train.params?.fullTestPersonDays)}是${sourceText('fullTestPersonDays', train.source?.fullTestPersonDays, calendar, train.train)}`))];
  const lead = (group === 'test'
    ? `${span ? `${span}。` : ''}这一组 3 级就能确认，发布计划另由 4 级确认。确认就是说这些数对${amounts.length === 1 ? `：各班 ${amounts[0]}的` : ''}，不对先去调整班次。`
    : `${span ? `${span}，${trains.length} 班。` : ''}确认只是标记：记下你、今天、每一格现在的值，不改任何数。`)
    + (calendar.calendarSource?.from === 'file' ? '默认值来自运维配的日历文件，不是程序内置的。' : '');
  return {
    title: `确认 ${year} 年度的${groupTitle[group]}`,
    lead,
    button: `确认 ${year} 年度${groupTitle[group]}`,
  };
}

/** 分摊的实际算法（7.16 节），确认抽屉、调整抽屉共用。 */
export const shareRule = '没手工指定的组，按承诺这一班、已确认排期的需求里已分配的相应任务的人天分；这些组的这种人天合计为零时，按这些组在那几天可投入的人手分。';

/** 准备清单涉及的年度（至少有一班的发布日不早于今天）里，除了 year 还没确认这一组的（5.24、5.28 节）。 */
export function confirmWaiting(calendar: Data, group: Group, today: string, year: number): number[] {
  const involved = new Set<number>((calendar.trains ?? []).filter((train: Data) => train.release && train.release >= today).map((train: Data) => trainYear(train.train)).filter(Boolean));
  return [...involved].filter((one) => one !== year && findConfirmation(calendar, one, group)?.status !== '已确认').sort();
}

/** 确认以后（确认抽屉的说明块），条目和写法照原型 cfm、cft。from 是第一个没过去的班（测试那组“27.03 起各班”用）。
 *  waiting 是 confirmWaiting 给的别的还没确认这一组的年度：有的话准备清单这一项还打不了勾（2026-12-17 Codex 验收后架构师定）。 */
export function confirmAfterLines(group: Group, who: string, today: string, pastTrains: string[], year: number, from?: string, waiting: number[] = []): string[] {
  const past = pastTrains.length ? [`${pastTrains.join('、')} 已经过去：确认记在今天，回看那几天照旧是未确认。`] : [];
  const ready = waiting.length ? `准备清单这一项还要等 ${waiting.join('、')} 年度确认。` : '准备清单这一项打勾，管理员那里也打勾。';
  const head = `${year} 年度的${groupTitle[group]}标成已确认：${who}，${day(today)}。`;
  if (group === 'plan') return [head, '班次的日子、可安排人手和超出的数都不变。', ...past,
    `以后有人再改，不撤销确认；那一格写“${who} ${day(today)}确认后，某人某日改为 …”，这次改动进改动记录。`, ready];
  return [head, `数都不变。${pastTrains.length && from ? `${from} 起` : ''}各班测试的可安排人手和超出的数，去掉“按未确认的全量测试人天算”。`, ...past,
    '确认不改分摊的结果，各组分到多少不变。',
    `分摊照旧这样算：手工指定了的组按指定的；${shareRule}`
    + '任务：测试组看测试任务，开发组看开发任务。那几天：全量测试人天看全量测试那几天，开发修问题人天看全量测试第一天到发布前一天。'
    + '按可投入人手算，比例、请假和各组的计算方式都会影响可投入人手。',
    '以后有人再改，不撤销确认；改的那一格写明是谁、哪天改的。', ready];
}

/** 调整抽屉里一格下面的小字（原型 pv）：来源；手工改过的接“默认 {值}”；全量测试人天、开发修问题人天写现在怎么分摊。
 *  shared 是 GET /calendar 的 shared 里这一班这一类的那行，poolName 取池名。 */
export function adjustHint(field: string, calendar: Data, train: Data, { shared, poolName }: { shared?: Data; poolName?: (id: string) => string } = {}): string {
  const value = trainValues(train)[field];
  const source = train.source?.[field];
  const text = sourceText(field, source, calendar, train.train, value);
  if (field === 'devFixPersonDays' && value == null) return '没指定，不扣';
  // 备注没有默认值，没人写过的不写来源（R-25）
  if (field === 'note' && !sourceSet(source)) return '';
  if (/PersonDays$/.test(field)) {
    const parts = Object.entries((shared?.totals ?? {}) as Record<string, number>).filter(([, n]) => n)
      .map(([id, n]) => ({ name: poolName?.(id) ?? id, n: Math.round(n) / 100 }));
    const now = parts.length === 1 ? `现在都给${parts[0].name}` : parts.length ? `现在${parts.map(({ name, n }) => `${name} ${n} 人天`).join('、')}` : '';
    return `${text}${now ? ` · ${now}` : ''}。${shareRule}`;
  }
  if (!sourceSet(source)) return text;
  const fallback = field === 'releaseDate' ? defaultRelease(calendar, train.train) : field === 'depart' ? !(calendar.defaults?.noDepartTrains ?? []).includes(train.train) : calendar.defaults?.[field];
  return fallback == null ? text : `${text} · 默认 ${cellValue(field, fallback)}`;
}

/** 这一班的默认发布日：每月的默认发布日，遇周末、节假日提前（7.2 节）。 */
export function defaultRelease(calendar: Data, train: string): string | undefined {
  const year = trainYear(train);
  if (!year || !calendar.config || calendar.defaults?.releaseDay == null) return undefined;
  return new Workdays(calendar.config).atOrBefore(`${year}-${train.slice(3)}-${String(calendar.defaults.releaseDay).padStart(2, '0')}`);
}

/** 确认抽屉里不发车的班（测试那组）：“不发车，没有全量测试（导入的 9 人天不扣）”。 */
export function offTrainLine(calendar: Data, train: Data): string {
  const source = train.source?.fullTestPersonDays;
  const amount = train.params?.fullTestPersonDays;
  return `不发车，没有全量测试${source?.kind === 'import' && amount != null ? `（导入的 ${amount} 人天不扣）` : ''}`;
}

/** 分摊写成“测试 20、测试二组 10”；value 是接口存的百分之一人天，没指定（null、{}）的写“自动”。 */
export const shareValue = (value: unknown, poolName: (id: string) => string = (id) => id) => {
  const parts = Object.entries((value ?? {}) as Record<string, number>).map(([id, n]) => `${poolName(id)} ${Math.round(n) / 100}`);
  return parts.length ? parts.join('、') : '自动';
};

/** 确认抽屉测试那组人天格下面的分摊（5.28 节，2026-12-17 Codex 验收后架构师定）：手工指定的写“分摊：测试 20、测试二组 10”，
 *  下一行“{人} {日}指定”；没指定的写“分摊：自动”；总人天没指定、不扣的不出分摊行（lines 为空）。
 *  手工分摊合计比总数多的（7.16 节，D-136）：total 是要写进人天格的合计，分摊行后面标“比填的总数多 {X} 人天”；合计取 GET /calendar 的 shared（实际扣的）。
 *  key 是分摊的字段，409 时按“{班次}:{key}”标出来。 */
export function shareCell(calendar: Data, train: Data, field: string, poolName?: (id: string) => string) {
  const key = field === 'fullTestPersonDays' ? 'fullTestShares' : 'devFixShares';
  if (!trainValues(train)[field]) return { key, lines: [] as string[], set: false };
  const value = calendar.shares?.[train.train]?.[key];
  const source = train.source?.[key];
  const text = shareValue(value, poolName);
  if (text === '自动') return { key, lines: ['分摊：自动'], set: false };
  const by = source?.kind === 'import' ? `第 ${source.importId} 批导入` : source?.byName ? `${source.byName} ${day(source.at)}指定` : '';
  const category = field === 'fullTestPersonDays' ? '测试' : '开发';
  const shared = (calendar.shared ?? []).find((row: Data) => row.train === train.train && row.category === category);
  const over = shared && shared.charged > shared.budget ? shared.charged - shared.budget : 0;
  // 各池都手工指定、合计不够的标“少”，人天格写实际扣的数（7.16 节，D-136）
  const allManual = !!shared && !!value && Object.keys(shared.totals ?? {}).every((id) => Object.hasOwn(value, id));
  const under = allManual && shared.charged < shared.budget ? shared.budget - shared.charged : 0;
  const mark = over ? `，比填的总数多 ${Math.round(over) / 100} 人天` : under ? `，比填的总数少 ${Math.round(under) / 100} 人天` : '';
  return { key, lines: [`分摊：${text}${mark}`, ...by ? [by] : []], set: true,
    ...over || under ? { total: Math.round(shared.charged) / 100 } : {} };
}

export const confirmReceipt = (year: number, group: Group, trains: string[]) =>
  `已确认 ${year} 年度的${groupTitle[group]}${trains.length ? `（${trains[0]}～${trains.at(-1)}）` : ''}。确认时的值都记下了，班次的日子和可安排人手没变。`;

// —— 409（5.23、5.28 节）——

const changeLine = (row: Data, train: string, from: boolean, seen: Data = {}, poolName?: (id: string) => string) => {
  const field = row.field as string;
  const label = fieldLabel[field] ?? row.label ?? field;
  const head = `${row.byName} ${clock(row.at)} 把 ${row.train ?? train} 的${label}`;
  // 分摊是一组池的值，不能按一格的值写
  if (/Shares$/.test(field)) return `${head}改成了 ${shareValue(row.after, poolName)}`;
  if (row.after == null || row.after === '') return `${head}清空了，用默认值`;
  const before = row.before ?? seen[field];
  return `${head}${from && before != null ? `从 ${cellValue(field, before)}` : ''}改成了 ${cellValue(field, row.after)}`;
};

/** 确认抽屉的 409：“没确认上：你打开以后，开发组长甲 10:42 把 27.06 的发布日改成了 6 月 24 日。确认要记下你看过的值，下面已换成新值，看一遍再确认。”
 *  poolName 给分摊写池名。 */
export function confirmConflictText(conflicts: readonly Data[], poolName?: (id: string) => string): string {
  const lines = [...new Set(conflicts.map((row) => changeLine(row, '', false, {}, poolName)))];
  return `没确认上：你打开以后，${lines.join('；')}。确认要记下你看过的值，下面已换成新值，看一遍再确认。`;
}

/** 调整班次的 409：别人改的写出来；你改了、没被别人改的写“还在”。mine 是你改的字段和值（已是给人看的写法）；
 *  seen 是你打开时看到的各格的值（没有覆盖值的格子 409 的 before 是空的，改前取它）。 */
export function saveConflictText(conflicts: readonly Data[], train: string, mine: readonly { field: string; value: string }[], seen: Data = {}): string {
  const lines = [...new Set(conflicts.filter((row) => row.field).map((row) => changeLine(row, train, true, seen)))];
  const taken = new Set(conflicts.map((row) => row.field));
  const kept = mine.filter(({ field }) => !taken.has(field)).map(({ field, value }) => `${fieldLabel[field] ?? field}（${value}）`);
  return `没保存上：你打开以后，${lines.join('；') || `${conflicts[0]?.byName ?? '别人'} 改过 ${train}`}。下面已换成新值${kept.length ? `，你改的${kept.join('、')}还在` : ''}。看一遍预览再保存。`;
}

// —— 调整班次的预览和回执（5.28 节，W-48～W-50）——

const dateValue = (field: string, value: unknown): string => {
  if (value == null) return '—';
  if (Array.isArray(value)) return `${daysText(value)}，${value.length} 天`;
  if (field === 'crowd' || field === 'cloudCrowd') return `${day(String(value))}起`;
  return ['seal', 'cloudSeal', 'release'].includes(field) ? weekDay(String(value)) : day(String(value));
};

export function previewDates(preview: Data) {
  const rows: { name: string; now: string; after: string }[] = (preview.dates ?? []).map((row: Data) => ({ name: row.name as string, now: dateValue(row.field, row.now), after: dateValue(row.field, row.after) }));
  const unchanged = (preview.unchanged ?? []).map((row: Data) => `${row.name} ${dateValue(row.field, row.value)}`);
  return { rows, unchanged: unchanged.length && rows.length ? `不变：${unchanged.join('、')}。` : '' };
}

/** 一句解释（只改了人天、备注的不写）。 */
export function explainLine(body: Data, preview: Data): string {
  const has = (key: string) => Object.hasOwn(body, key);
  const before = preview.oldTrain?.params ?? {};
  if (has('releaseDate') && body.releaseDate == null) return '清空发布日就回到默认：每月的默认发布日，遇周末、节假日提前；由它推出的日子跟着变。';
  if (has('fullTestDays')) {
    const diff = (body.fullTestDays ?? preview.train?.params?.fullTestDays ?? 0) - (before.fullTestDays ?? 0);
    if (diff) return `全量测试${diff > 0 ? '多' : '少'} ${Math.abs(diff)} 天，封版就${diff > 0 ? '提前' : '推后'} ${Math.abs(diff)} 个工作日；发布和众测不动。`;
  }
  if (has('crowdDays')) return '众测天数变了，全量测试和封版跟着挪；发布日不动。';
  if (has('releaseDate')) return '发布日变了，众测、全量测试、封版、云侧封版都从它往前推。';
  if (has('cloudAheadDays')) return '云侧提前天数只动云侧封版。';
  if (has('depart')) return body.depart === '否' ? '不发车的班没有全量测试和众测。' : '';
  return '';
}

/** 承诺这一班的需求（W-49）：需求｜做完｜离封版｜预计。依据不完整的照 7.6 节的写法（D-165）：做完、离封版都写“算不出”，
 *  做完下面小字“{阶段}还没分配”；预计写“至少 {班次}”，排不出的写“还没排定”；离封版过了的写“过 N 个工作日”（同需求详情）。
 *  算得出的做完下面小字写谁最后做完（原型“测试 1 测完”）。 */
export function previewItems(preview: Data, train: string) {
  const rows: { name: string; finish: string; finishBy: string; toSeal: string; forecast: string; moved: boolean }[] = (preview.items ?? []).map((item: Data) => {
    const pair = (now: unknown, after: unknown, show: (v: any) => string) => now === after ? show(now) : `${show(now)} → ${show(after)}`;
    const incomplete = item.incomplete ?? {};
    const unknown = !!incomplete.now && !!incomplete.after;
    const missing = `${(item.missing ?? []).join('、') || '任务'}还没分配`;
    const finish = unknown || item.finish?.now == null && item.finish?.after == null ? '算不出' : pair(item.finish.now, item.finish.after, (v) => v ? day(v) : '算不出');
    const last = item.last;
    const finishBy = unknown ? missing : finish !== '算不出' && last
      ? `${last.names?.length ? last.names.join('、') : last.poolName ?? last.phase} ${last.phase === '测试' ? '测完' : '做完'}` : '';
    const gap = (n?: number | null) => n == null ? '算不出' : n < 0 ? `过 ${-n} 个工作日` : `${n} 个工作日`;
    const toSeal = unknown || item.toSeal?.now == null && item.toSeal?.after == null ? '算不出'
      : item.toSeal.now === item.toSeal.after ? gap(item.toSeal.now)
        : item.toSeal.now != null && item.toSeal.after != null && item.toSeal.now >= 0 && item.toSeal.after >= 0 ? `${item.toSeal.now} → ${item.toSeal.after} 个工作日`
          : `${gap(item.toSeal.now)} → ${gap(item.toSeal.after)}`;
    const show = (value: string | null | undefined, floor: boolean) => !value ? floor ? '还没排定' : '未定' : floor ? `至少 ${value}` : value;
    const [now, after] = [show(item.forecast?.now, !!incomplete.now), show(item.forecast?.after, !!incomplete.after)];
    const moved = item.forecast?.now !== item.forecast?.after;
    const forecast = now === after ? `${now}，不变` : `${now} → ${after}`;
    return { name: item.name as string, finish, finishBy, toSeal, forecast, moved };
  });
  const own = new Set((preview.items ?? []).map((item: Data) => item.id));
  const others = (preview.impact?.itemTrains ?? []).filter((row: Data) => !own.has(row.item) && row.from !== row.to);
  const notes: string[] = [];
  if (!rows.length) notes.push(`没有承诺 ${train} 的需求。`);
  else if (!rows.some((row: Data) => row.moved) && !(preview.impact?.newDelays ?? []).length) notes.push('没有需求换班或延期。');
  notes.push(others.length ? `别的班次的需求：${others.map((row: Data) => `${row.name ?? row.item} 预计 ${row.from ?? '未定'} → ${row.to ?? '未定'}`).join('；')}。` : '别的班次的需求不受影响。');
  return { rows, notes };
}

const overloadLine = (row: Data) => `${row.personName ?? row.poolName ?? row.person ?? row.pool} ${day(String(row.date ?? row.from))}${row.person ? `超出 ${row.shortage * 100}%` : `超出 ${row.shortage} 人的工作量`}`;

/** 人力（W-31，5.23 节“会变的”）：按池、按天写，单位是人——各班各池每天至少还剩几人怎么变，新的超载按池（人）并成几段。
 *  people: false 的不列个人超载（人员抽屉、请假借调的预览另有承接和个人超载的表）。workdays 是完整的工作日日历，给了的按它并段。 */
export function previewCapacity(preview: Data, { workdays, people = true, also = [] }: { workdays?: readonly string[]; people?: boolean; also?: string[] } = {}): string[] {
  const impact = preview.impact ?? {};
  const overloads = (impact.newOverloads ?? []).filter((row: Data) => row.date && (people || !row.person));
  // 原型只写最先变的两班；后面的班一句带过（同改动记录的“带来的”）
  const left = poolLeftLines(impact.trains ?? [], also);
  return [...left.slice(0, 2), ...left.length > 2 ? [`另有 ${left.length - 2} 班可安排的人手也变了`] : [], ...overloadSpans(overloads, workdays)];
}

const shareWord: Record<string, string> = { 测试: '全量测试', 开发: '开发修问题' };
const num = (value: number) => String(Math.round(value * 100) / 100);
const arrow = (from: number | undefined, to: number) => from == null || from === to ? num(to) : `${num(from)} → ${num(to)}`;

/** 调整班次的人力块（原型 v11-calendar.html 的 pv、err、clear）：全量测试、开发修问题摊到各池每天几人怎么变
 *  （“全量测试 9 人天摊到 4 天：测试每天 3 → 2.25 人”；只是挪了日子的写“全量测试挪到 4 月 14～16 日，测试每天 3 人”），
 *  再接各班还剩、新的超载（previewCapacity）；没有新的超载也写一句“没有超载”。preview.shared 是服务端给的这一班改前改后的分摊。 */
export function adjustCapacity(preview: Data): string[] {
  const shared = preview.shared ?? {};
  const moved = (preview.dates ?? []).find((row: Data) => row.field === 'fullTestDays');
  const shares: string[] = (shared.after ?? []).flatMap((after: Data) => {
    const now = (shared.now ?? []).find((row: Data) => row.category === after.category);
    const perDay = (row: Data | undefined, pool: string) => {
      const one = row?.pools?.find((entry: Data) => entry.pool === pool);
      return one && row!.days ? one.personDays / row!.days : 0;
    };
    const pools = (after.pools ?? []).map((one: Data) => ({ name: one.name, from: perDay(now, one.pool), to: perDay(after, one.pool) }))
      .filter((one: Data) => one.from || one.to);
    if (!pools.length) return [];
    const each = pools.map((one: Data) => spaced(one.name, `每天 ${arrow(one.from, one.to)} 人`)).join('，');
    if (!now || now.budget !== after.budget || now.days !== after.days || pools.some((one: Data) => one.from !== one.to)) {
      // 天数变了的“会变的日子”已写，这里只写改后摊到几天（原型“9 人天摊到 4 天”）
      return [`${shareWord[after.category]} ${arrow(now?.budget, after.budget)} 人天摊到 ${num(after.days)} 天：${each}`];
    }
    return after.category === '测试' && Array.isArray(moved?.after) ? [`全量测试挪到 ${daysText(moved.after)}，${each}`] : [];
  });
  const lines = [...shares, ...previewCapacity(preview)];
  const calm = !(preview.impact?.newOverloads ?? []).some((row: Data) => row.date);
  if (!lines.length) return ['各组可安排人手不变，没有超出。'];
  return lines.map((line, index) => index === lines.length - 1 && calm ? `${line}，没有超出。` : `${line}。`);
}

/** 确认和记录（5.28 节）：确认状态，再一句“这次改动进改动记录：全量测试天数 3 天（默认）→ 4 天，原因照你填的。”
 *  train 是 GET /calendar 里的这一班（改前的值和来源）。 */
export function previewConfirm(preview: Data, actor: string, today: string, body: Data, train?: Data): string[] {
  const changed = Object.keys(body).filter((key) => key !== 'reason' && key !== 'baseVersion');
  const confirm = (preview.confirmation ?? []).map((row: Data) => {
    const name = `${row.year} 年度的${groupTitle[row.group as Group]}`;
    if (row.status !== '已确认') return `${name}还没确认，保存以后照样未确认。`;
    const field = changed.find((key) => groupOf(key) === row.group);
    const value = field ? (body[field] == null ? '用默认值' : cellValue(field, body[field])) : '……';
    return `${name}已确认：保存以后不撤销确认，这一格写“${row.byName} ${day(row.at)}确认后，${actor} ${day(today)}改为 ${value}”，不通知确认人。`;
  });
  const fields = changed.filter((key) => fieldLabel[key] && !/Shares$/.test(key));
  if (!train || !fields.length) return confirm;
  const values = trainValues(train);
  const was = (key: string) => `${cellValue(key, values[key])}${values[key] != null && !sourceSet(train.source?.[key]) && key !== 'devFixPersonDays' ? '（默认）' : ''}`;
  // 原型“全量测试天数 3 天（默认）→ 4 天”：括号后面不空格
  const record = fields.map((key) => `${fieldLabel[key]} ${was(key).replace(/([^）])$/, '$1 ')}→ ${body[key] == null ? '用默认值' : cellValue(key, body[key])}`).join('，');
  return [...confirm, `这次改动进改动记录：${record}，原因照你填的。`];
}

/** 通知块：“通知 · N 人，每人一条”，按人列标题；标题一样的几个人并成一行。没人收的写“不发通知”。 */
export function noticeBlock(notices: readonly Data[] = []) {
  if (!notices.length) return { head: '不发通知', lines: [] as string[] };
  const byTitle = new Map<string, string[]>();
  for (const notice of notices) byTitle.set(notice.title, [...byTitle.get(notice.title) ?? [], notice.to?.name ?? '']);
  return { head: `通知 · ${notices.length} 人，每人一条`, lines: [...byTitle].map(([title, people]) => `${people.join('、')}：${title}`) };
}

/**
 * 回执（5.23、5.28 节）：第一行做了什么、要紧的数；第二行“真改了的：……通知了 N 人，每人一条。”
 * actual 交给 ReceiptBar 拼第二行（不带“真改了的：”和末尾句号）；没有真改了的日子、超载时，“没有需求换班或延期。”接在第一行后面。
 */
export function adjustReceipt(train: string, body: Data, result: Data, defaults: Data = {}): { text: string; second: string; actual?: string; line: string } {
  const fields = Object.keys(body).filter((key) => key !== 'reason' && key !== 'baseVersion' && !/Shares$/.test(key));
  const cleared = fields.filter((key) => body[key] == null);
  const set = fields.filter((key) => body[key] != null);
  const defaultOf = (key: string) => key === 'releaseDate' ? (result.train?.release ? `，用默认值 ${day(result.train.release)}` : '')
    : key === 'devFixPersonDays' ? '，不扣' : defaults[key] != null ? `，用默认值 ${cellValue(key, defaults[key])}` : '';
  const parts = [
    ...(set.length ? [`已把 ${train} 的${set.map((key) => `${fieldLabel[key] ?? key}改为 ${cellValue(key, body[key])}`).join('、')}`] : []),
    ...cleared.map((key) => `已清空 ${train} 的${fieldLabel[key] ?? key}${defaultOf(key)}`),
  ];
  if (!parts.length && Object.keys(body).some((key) => /Shares$/.test(key))) parts.push(`已改 ${train} 的分摊`);
  const moved = (result.items ?? []).filter((item: Data) => item.forecast?.now !== item.forecast?.after)
    .map((item: Data) => `${item.name} 预计 ${item.forecast.now ?? '未定'} → ${item.forecast.after ?? '未定'}`);
  const text = `${parts.join('；')}。${moved.length ? `${moved.join('；')}。` : ''}`;
  const dates = (result.dates ?? []).map((row: Data) => Array.isArray(row.after) ? `${row.name}改成 ${daysText(row.after)}`
    : `${row.name} ${dateValue(row.field, row.now)} → ${dateValue(row.field, row.after)}`);
  const overloads = (result.impact?.newOverloads ?? []).map(overloadLine);
  const real = [dates.length ? `${train} ${dates.join('，')}` : '', overloads.join('，')].filter(Boolean).join('；');
  const steady = (result.items ?? []).length && !moved.length ? '没有需求换班或延期。' : '';
  const told = (result.notices ?? []).length ? `通知了 ${result.notices.length} 人，每人一条。` : '';
  const second = `${real ? `真改了的：${real}。` : ''}${steady}${told}`;
  return { text, second, actual: real ? `${real}。${steady}`.replace(/。$/, '') : undefined, line: real ? text : `${text}${steady}` };
}

/** 调整抽屉的 lead。 */
export const adjustLead = (train: Data) => `${train.seal ? `现在 ${weekDay(train.seal)}封版、${day(train.release)}发布。` : ''}`
  + `这里只改 ${train.train} 的参数；受影响的日子、需求和人力见下方。清空一格就回到默认值；开发修问题人天没有默认值，清空就是“没指定，不扣”。`;

/** 组头右边：“4 级 · 开发经理乙 12 月 17 日确认”；没确认的只写“3 级”（左边的标记已写“未确认”，R-25）。 */
export function groupHead(calendar: Data, train: string, group: Group, permissions?: Data) {
  const row = findConfirmation(calendar, trainYear(train), group);
  const confirmed = row?.status === '已确认';
  return { title: groupTitle[group], confirmed, right: `${threshold(permissions, group)} 级${confirmed ? ` · ${row!.byName} ${day(row!.at)}确认` : ''}` };
}

/** 跨年度：明年测试那组还是默认的人天时，卡下写真话（5.28 节“跨年度”）。 */
export function defaultYearLine(calendar: Data, year: number): string | undefined {
  const trains = (calendar.trains ?? []).filter((train: Data) => trainYear(train.train) === year && train.depart);
  const all = trains.length && trains.every((train: Data) => ['builtin', 'file'].includes(train.source?.fullTestPersonDays?.kind) && !train.source?.fullTestPersonDays?.cleared);
  const unconfirmed = findConfirmation(calendar, year, 'test')?.status !== '已确认';
  const d = calendar.defaults ?? {};
  if (!all || !unconfirmed || !d.fullTestPersonDays || !d.fullTestDays) return undefined;
  // ponytail: 只写每天要几人，没写测试池现在共几人（要另取人力），需要时从 GET /capacity 补
  return `${year} 年度各班还是默认的 ${d.fullTestPersonDays} 人天：全量测试那几天每天要 ${Math.round(d.fullTestPersonDays / d.fullTestDays * 100) / 100} 人。确认前按实际改。`;
}
