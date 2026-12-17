// 设置 · 日历参数（5.28 节，D-173、D-174、D-180）：页面上的句子都在这里拼，纯函数，方便单测。
// 数据取 GET /calendar、GET /permissions、PUT /calendar/trains/{班次}?preview=true、POST /calendar/confirm 的 409。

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
  fullTestPersonDays: '全量测试人天', fullTestShares: '全量测试分摊', devFixPersonDays: '开发修问题人天', devFixShares: '开发修问题分摊', note: '备注',
};

const weekdays = '日一二三四五六';
export const day = (date: string) => `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`;
export const fullDay = (date: string) => `${date.slice(0, 4)} 年 ${day(date)}`;
/** 和今天不是同一年的写上年份（“2026 年 12 月 15 日”）。 */
export const yearDay = (date: string, today?: string) => today && date.slice(0, 4) === today.slice(0, 4) ? day(date) : fullDay(date);
export const weekDay = (date: string) => `${day(date)} 周${weekdays[new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay()]}`;
export const clock = (at: string) => at.slice(11, 16);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** 几天连着的并成一段：“4 月 9 日、12～14 日”；同一个月后面几段不再写月份。 */
export function daysText(days: readonly string[]): string {
  const runs: string[][] = [];
  for (const date of [...days].sort()) {
    const run = runs.at(-1);
    if (run && addDays(run.at(-1)!, 1) === date) run.push(date); else runs.push([date]);
  }
  let month = '';
  return runs.map((run) => {
    const [first, last] = [run[0], run.at(-1)!];
    const head = first.slice(0, 7) === month ? `${Number(first.slice(8))}` : `${Number(first.slice(5, 7))} 月 ${Number(first.slice(8))}`;
    month = last.slice(0, 7);
    if (first === last) return `${head} 日`;
    return first.slice(0, 7) === last.slice(0, 7) ? `${head}～${Number(last.slice(8))} 日` : `${head} 日～${day(last)}`;
  }).join('、');
}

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
    title: `日历快到头：只到 ${fullDay(to)}，还剩 ${calendar.endsInDays} 天`,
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
/** 2 级以下：班次表和确认卡上方的块头（A-22）。3 级以上不写。 */
export function pageNeedLine(permissions: Data | undefined, level: number): string | undefined {
  const [test, plan] = [threshold(permissions, 'test'), threshold(permissions, 'plan')];
  if (level >= Math.min(test, plan)) return undefined;
  return `改测试和修问题的人天要 ${test} 级：${whoCan(permissions, test)}；改发布计划要 ${plan} 级。你现在 ${level} 级。`;
}
/** 调整班次抽屉里够不着的那组的组头（A-16、A-17）。 */
export const readonlyLine = (permissions: Data | undefined, group: Group, level: number) =>
  `${groupTitle[group]}要 ${threshold(permissions, group)} 级：${whoCan(permissions, threshold(permissions, group))}。你现在 ${level} 级，这几格只能看。`;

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
  if (group === 'test' && !confirmed) notes.push('没确认时照样按这些数算；班次、人力页上用到它的还剩和超载，标“按未确认的全量测试人天算”。');
  const defaultsChanged = (row.defaultsChanged ?? []).map((cell: Data) =>
    `${cell.train} 的${fieldLabel[cell.field] ?? cell.field}：确认时 ${cellValue(cell.field, cell.before)}，现在 ${cellValue(cell.field, cell.after)}（${cell.from === 'file' ? '日历文件' : '内置默认'}）`);
  const allowed = !lookback && (level === undefined || level >= need);
  const again = confirmed && (row.changedCount > 0 || defaultsChanged.length > 0);
  const button = !allowed || (confirmed && !again) ? undefined
    : confirmed ? { label: '重新确认', primary: false } : { label: `确认 ${year} 年度${group === 'plan' ? '发布计划' : '测试和修问题的人天'}`, primary: true };
  const perm = !lookback && level !== undefined && level < need && level >= Math.min(threshold(permissions, 'plan'), threshold(permissions, 'test'))
    ? `确认${groupTitle[group]}要 ${need} 级：${whoCan(permissions, need)}。你现在 ${level} 级，这一组只能看。` : undefined;
  return {
    title: groupTitle[group], need: `${need} 级确认`, status: confirmed ? '已确认' : '未确认',
    by: confirmed ? `${row.byName} ${day(row.at)}确认` : undefined,
    changed: confirmed && row.changedCount > 0 ? `确认后改过 ${row.changedCount} 格 →` : undefined,
    defaultsChanged, notes, button, perm,
  };
}

/** 卡上一句来源概况（原型的写法）：各班一样的导入、手工值写“各班 X（来源）”，各班不一样的列出改过的格子，没人动过的并成“其余是内置默认”。 */
export function groupSummary(calendar: Data, year: number, group: Group): string {
  const trains = (calendar.trains ?? []).filter((train: Data) => trainYear(train.train) === year);
  const builtin = calendar.defaults?.from === 'file' ? '日历文件默认' : '内置默认';
  const parts: string[] = [];
  let untouched = 0;
  for (const field of groupFields[group]) {
    const cells = trains.map((train: Data) => {
      const value = trainValues(train)[field];
      return { train: train.train, value: cellValue(field, value, field === 'releaseDate'), source: sourceText(field, train.source?.[field], calendar, train.train, value), set: sourceSet(train.source?.[field]) };
    });
    const label = fieldLabel[field];
    const set = cells.filter((cell: Data) => cell.set);
    if (field === 'devFixPersonDays' && !set.length && cells.every((cell: Data) => cell.value === '没指定')) parts.push('开发修问题没指定，不扣');
    else if (!set.length) untouched++;
    else if (set.length === cells.length && new Set(cells.map((cell: Data) => `${cell.value}\u0000${cell.source}`)).size === 1) parts.push(`各班${label} ${set[0].value}（${set[0].source}）`);
    else parts.push(...set.map((cell: Data) => `${cell.train} 的${label} ${cell.value}（${cell.source}）`));
  }
  if (!parts.length) return `${trains.length} 班都是${builtin}，还没人改过。`;
  return `${parts.join('；')}${untouched ? `；其余是${builtin}` : ''}。`;
}

// —— 确认抽屉（5.28 节）——

export function confirmDrawerText(calendar: Data, year: number, group: Group) {
  const trains = (calendar.trains ?? []).filter((train: Data) => trainYear(train.train) === year).map((train: Data) => train.train);
  const range = trains.length ? `${trains[0]}～${trains.at(-1)}，${trains.length} 班。` : '';
  const lead = `${range}确认只是标记：记下你、今天、每一格现在的值，不改任何数。`
    + (group === 'test' ? '这一组 3 级就能确认，发布计划另由 4 级确认。' : '')
    + (calendar.calendarSource?.from === 'file' ? '默认值来自运维配的日历文件，不是程序内置的。' : '');
  return {
    title: `确认 ${year} 年度的${groupTitle[group]}`,
    lead,
    button: `确认 ${year} 年度${group === 'plan' ? '发布计划' : '测试人天'}`,
  };
}

/** 确认以后（确认抽屉的说明块）。 */
export function confirmAfterLines(group: Group, who: string, today: string, pastTrains: string[]): string[] {
  const lines = [`标成已确认：${who}，${day(today)}。`, '日子、还剩、超载都不变。'];
  if (pastTrains.length) lines.push(`${pastTrains.join('、')} 已经过去：确认记在今天，回看以前的日子照旧是未确认。`);
  lines.push(`以后有人再改，不撤销确认；那一格写“${who} ${day(today)}确认后，某人某日改为 ……”，这次改动进改动记录。`, '准备清单这一项打勾，管理员那里也打勾。');
  if (group === 'test') lines.push('还剩、超载上“按未确认的全量测试人天算”的标去掉。', '确认不改分摊的结果。',
    '分摊这样算：手工指定了的池按指定的；没手工指定的池，按承诺这一班、已接纳的需求里已确认的相应承接的人天分；这些池的这种人天合计为零时，按这些池在那几天的产能分。'
    + '相应承接：测试池看测试承接，开发池看开发承接。那几天：全量测试人天看全量测试那几天，开发修问题人天看全量测试第一天到发布前一天。'
    + '不是按人数：比例、请假、按人数的池都会让产能和人数不同。');
  return lines;
}

/** 确认抽屉里不发车的班（测试那组）：“不发车，没有全量测试（导入的 9 人天不扣）”。 */
export function offTrainLine(calendar: Data, train: Data): string {
  const source = train.source?.fullTestPersonDays;
  const amount = train.params?.fullTestPersonDays;
  return `不发车，没有全量测试${source?.kind === 'import' && amount != null ? `（导入的 ${amount} 人天不扣）` : ''}`;
}

export const confirmReceipt = (year: number, group: Group, trains: string[]) =>
  `已确认 ${year} 年度的${groupTitle[group]}${trains.length ? `（${trains[0]}～${trains.at(-1)}）` : ''}。确认时的值都记下了，班次的日子和还剩没变。`;

// —— 409（5.23、5.28 节）——

const changeLine = (row: Data, train: string, from: boolean, seen: Data = {}) => {
  const field = row.field as string;
  const label = fieldLabel[field] ?? row.label ?? field;
  const head = `${row.byName} ${clock(row.at)} 把 ${row.train ?? train} 的${label}`;
  if (row.after == null || row.after === '') return `${head}清空了，用默认值`;
  const before = row.before ?? seen[field];
  return `${head}${from && before != null ? `从 ${cellValue(field, before)}` : ''}改成了 ${cellValue(field, row.after)}`;
};

/** 确认抽屉的 409：“没确认上：你打开以后，开发组长甲 10:42 把 27.06 的发布日改成了 6 月 24 日。确认要记下你看过的值，下面已换成新值，看一遍再确认。” */
export function confirmConflictText(conflicts: readonly Data[]): string {
  const lines = [...new Set(conflicts.map((row) => changeLine(row, '', false)))];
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

/** 承诺这一班的需求（W-49）：需求｜做完｜离封版｜预计。 */
export function previewItems(preview: Data, train: string) {
  const rows: { name: string; finish: string; toSeal: string; forecast: string; moved: boolean }[] = (preview.items ?? []).map((item: Data) => {
    const pair = (now: unknown, after: unknown, show: (v: any) => string) => now === after ? show(now) : `${show(now)} → ${show(after)}`;
    const finish = item.finish?.now == null && item.finish?.after == null ? '算不出' : pair(item.finish.now, item.finish.after, (v) => v ? day(v) : '算不出');
    const toSeal = item.toSeal?.now == null && item.toSeal?.after == null ? '算不出'
      : item.toSeal.now === item.toSeal.after ? `${item.toSeal.now} 个工作日` : `${item.toSeal.now ?? '算不出'} → ${item.toSeal.after ?? '算不出'} 个工作日`;
    const moved = item.forecast?.now !== item.forecast?.after;
    const forecast = moved ? `${item.forecast.now ?? '未定'} → ${item.forecast.after ?? '未定'}` : `${item.forecast?.now ?? '未定'}，不变`;
    return { name: item.name as string, finish, toSeal, forecast, moved };
  });
  const own = new Set((preview.items ?? []).map((item: Data) => item.id));
  const others = (preview.impact?.itemTrains ?? []).filter((row: Data) => !own.has(row.item) && row.from !== row.to);
  const notes: string[] = [];
  if (!rows.length) notes.push(`没有承诺 ${train} 的需求。`);
  else if (!rows.some((row: Data) => row.moved) && !(preview.impact?.newDelays ?? []).length) notes.push('没有需求换班或延期。');
  notes.push(others.length ? `别的班次的需求：${others.map((row: Data) => `${row.name ?? row.item} 预计 ${row.from ?? '未定'} → ${row.to ?? '未定'}`).join('；')}。` : '别的班次的需求不受影响。');
  return { rows, notes };
}

const overloadLine = (row: Data) => `${row.poolName ?? row.personName ?? row.pool ?? row.person} ${day(String(row.date ?? row.from))}超载 ${row.shortage} 人`;

/** 人力：各班开发、测试、SE 的还剩怎么变；新的超载。 */
export function previewCapacity(preview: Data): string[] {
  const names: Record<string, string> = { dev: '开发', test: '测试', se: 'SE' };
  const lines = (preview.impact?.trains ?? []).flatMap((row: Data) => Object.entries(names).flatMap(([key, name]) => {
    const [now, after] = row[key]?.remaining ?? [];
    return now != null && now !== after ? [`${row.train} ${name}${/[A-Z]$/.test(name) ? ' ' : ''}还剩 ${now} → ${after} 人天`] : [];
  }));
  return [...lines, ...(preview.impact?.newOverloads ?? []).map(overloadLine)];
}

/** 确认和记录（5.28 节）。 */
export function previewConfirm(preview: Data, actor: string, today: string, body: Data): string[] {
  const changed = Object.keys(body).filter((key) => key !== 'reason' && key !== 'baseVersion');
  return (preview.confirmation ?? []).map((row: Data) => {
    const name = `${row.year} 年度的${groupTitle[row.group as Group]}`;
    if (row.status !== '已确认') return `${name}还没确认，保存以后照样未确认。`;
    const field = changed.find((key) => groupOf(key) === row.group);
    const value = field ? (body[field] == null ? '用默认值' : cellValue(field, body[field])) : '……';
    return `${name}已确认：保存以后不撤销确认，这一格写“${row.byName} ${day(row.at)}确认后，${actor} ${day(today)}改为 ${value}”，这次改动进改动记录，不通知确认人。`;
  });
}

/** 通知块：“通知 · N 人，每人一条”，按人列标题；标题一样的几个人并成一行。没人收的写“不发通知”。 */
export function noticeBlock(notices: readonly Data[] = []) {
  if (!notices.length) return { head: '不发通知', lines: [] as string[] };
  const byTitle = new Map<string, string[]>();
  for (const notice of notices) byTitle.set(notice.title, [...byTitle.get(notice.title) ?? [], notice.to?.name ?? '']);
  return { head: `通知 · ${notices.length} 人，每人一条`, lines: [...byTitle].map(([title, people]) => `${people.join('、')}：${title}`) };
}

/** 回执（5.23、5.28 节）：第一行做了什么、要紧的数；第二行“真改了的：……通知了 N 人，每人一条。” */
export function adjustReceipt(train: string, body: Data, result: Data, defaults: Data = {}): { text: string; second: string } {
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
  return { text, second };
}

/** 调整抽屉的 lead。 */
export const adjustLead = (train: Data) => `${train.seal ? `现在 ${weekDay(train.seal)}封版、${day(train.release)}发布。` : ''}`
  + `这里只改 ${train.train} 的参数；受影响的日子、需求和人力见下方。清空一格就回到默认值；开发修问题人天没有默认值，清空就是“没指定，不扣”。`;

/** 组头右边：“4 级 · 开发经理乙 12 月 17 日确认”或“3 级 · 未确认”。 */
export function groupHead(calendar: Data, train: string, group: Group, permissions?: Data) {
  const row = findConfirmation(calendar, trainYear(train), group);
  const confirmed = row?.status === '已确认';
  return { title: groupTitle[group], confirmed, right: `${threshold(permissions, group)} 级 · ${confirmed ? `${row!.byName} ${day(row!.at)}确认` : '未确认'}` };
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
