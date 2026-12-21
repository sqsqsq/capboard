// 第二版页面上要写的字和数。只放纯函数，测试直接引。

import { predecessors } from '../core/assignment-forecast.ts';
import { onDays, poolPhase, shown, shownMark } from '../core/wording.ts';
import { intentRows, intentRule, intentStatus } from './intent-view.ts';

type Data = Record<string, any>;

/** 角色和等级页每一行：角色、显示的等级。顺序同接口。 */
export function roleLevelRows(roleLevels: Record<string, number>): { role: string; level: number; text: string }[] {
  return Object.entries(roleLevels).map(([role, level]) => ({ role, level, text: `${level} 级` }));
}

export type { Data };

/** 按第二版（池）画页面：第二版以后的程序打不开库结构 1，库结构 2 以后的都是（1.1.0 起库结构 3）。 */
export const poolMode = (schemaVersion?: number) => (schemaVersion ?? 0) >= 2;

/** 人数：一位小数，整数不写 .0，负号用“−”。 */
export function people(value?: number | null): string {
  if (value == null) return '';
  const text = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(Math.abs(value));
  return value < 0 && text !== '0' ? `−${text}` : text;
}

/** 3 月 4 日 */
export function day(value?: string | null): string {
  return value ? `${Number(value.slice(5, 7))} 月 ${Number(value.slice(8, 10))} 日` : '';
}

/** 3 月 4 日、3 月 4～8 日、3 月 30 日～4 月 2 日 */
export function daySpan(from?: string | null, to?: string | null): string {
  if (!from) return '';
  if (!to || from === to) return day(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${day(from).slice(0, -2)}～${Number(to.slice(8, 10))} 日` : `${day(from)}～${day(to)}`;
}

/** 表头和格子：3/4 */
export function slash(value: string): string {
  return `${Number(value.slice(5, 7))}/${Number(value.slice(8, 10))}`;
}

/** 3/4～3/8 */
export function slashSpan(from: string, to: string): string {
  return from === to ? slash(from) : `${slash(from)}～${slash(to)}`;
}

/** 表格和变更记录的时间：3 月 4 日 09:23 */
export function stamp(value?: string | null): string {
  return value ? `${day(value.slice(0, 10))} ${value.slice(11, 16)}`.trim() : '';
}

const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
/** 3 月 15 日（周一） */
export function sealDay(value?: string | null): string {
  return value ? `${day(value)}（${weekdays[new Date(value + 'T00:00:00Z').getUTCDay()]}）` : '';
}

const chineseCount = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];
const categories = ['SE', '开发', '测试'] as const;
const ended = ['已完成', '已取消', '已发布'];

type Shortage = { date: string; shortage: number; pool?: string; poolId?: string; poolName?: string; name?: string; person?: string };
/** 同一个池连续几天超载同样多的合成一段（同 mergePoolShortages），给出每段的字。 */
export function shortageSpans(rows: readonly Shortage[] = [], workdays: readonly string[] = []) {
  const byDay = new Map<string, Shortage[]>();
  for (const row of rows) if (!row.person) byDay.set(row.date, [...byDay.get(row.date) ?? [], row]);
  const spans: { pool: string; name: string; from: string; to: string; shortage: number; text: string }[] = [];
  let previous = new Map<string, typeof spans[number]>();
  for (const date of workdays) {
    const current = new Map<string, typeof spans[number]>();
    for (const row of byDay.get(date) ?? []) {
      const pool = row.pool ?? row.poolId ?? '';
      const last = previous.get(pool);
      if (last?.shortage === row.shortage) { last.to = date; current.set(pool, last); continue; }
      const span = { pool, name: row.poolName ?? row.name ?? pool, from: date, to: date, shortage: row.shortage, text: '' };
      spans.push(span); current.set(pool, span);
    }
    previous = current;
  }
  for (const span of spans) span.text = `${onDays(span.name, daySpan(span.from, span.to))}超出 ${people(span.shortage)} 人的工作量`;
  return spans;
}

/** 超载红字的悬停（D-164 ⑦）：7.4 人是三个开发池的合计，别的池不能替接入组接活。 */
export const poolTip = (value: number | null, count: number, category: string, pool: string) =>
  `${people(value)} 人是${chineseCount[count] ?? count}个${category}组的合计，别的组不能替${pool}接活。`;

/** 一类每天还剩几人，按 dates 对齐：这一类各池（待确认池不算）的 remaining 相加；没有记录的日子、测试类的全量测试日是 null（7.4 节）。
 *  人力页的“每天至少还剩”和当前班次卡的“最紧的日子”共用。capacity 是 GET /capacity。 */
export function categoryLeft(capacity: Data, category: string, dates: readonly string[]): (number | null)[] {
  const byDate = new Map<string, Data>((capacity.days as Data[]).filter((row) => Object.keys(row.pools ?? {}).length).map((row) => [row.date, row]));
  const skipped = new Set<string>(category === '测试' ? (capacity.trains ?? []).filter((row: Data) => row.depart !== false).flatMap((row: Data) => row.fullTestDays ?? []) : []);
  const ids = (capacity.pools as Data[]).filter((pool) => !pool.pending && pool.category === category).map((pool) => pool.id);
  return dates.map((date) => { const row = byDate.get(date);
    return !row || skipped.has(date) ? null : round(ids.reduce((n, id) => n + (row.pools[id]?.remaining ?? 0), 0)); });
}

/** 最紧的日子（5.2 节）：还剩最少的那几天，相邻的连成段，写第一段；每天一样写“到封版前每天一样”；一天能算的都没有写空。 */
export function tightest(values: readonly (number | null)[], dates: readonly string[]): string {
  const known = values.map((value, i) => ({ value, i })).filter((row): row is { value: number; i: number } => row.value !== null);
  if (!known.length) return '';
  const least = Math.min(...known.map((row) => row.value));
  if (known.every((row) => row.value === least)) return '到封版前每天一样';
  const first = known.find((row) => row.value === least)!.i;
  let last = first;
  while (last + 1 < values.length && values[last + 1] === least) last++;
  return `${daySpan(dates[first], dates[last])}最紧`;
}

/** text：数的位置换成一句（“还没有测试池”“没有 SE 池”，5.30 节）；mark：未确认的全量测试人天的标记（7.20 节）。 */
export interface TrainColumn { label: string; value: number | null; tone: '' | 'zero' | 'neg'; note: string; bad: boolean; tip?: string; pool?: string; text?: string; mark?: string }
export const UNCONFIRMED = '按未确认的全量测试人天算';
/** 首页当前班次卡：卡外一行、三栏的数和每栏下面那句（5.2 节）。空和零照 5.30 节：缺一类写“还没有{类}池”，没有产能的池不算在内。 */
export function trainCard(window: Data, pools: Data[], overloads: Shortage[], seal?: string) {
  const columns: TrainColumn[] = categories.map((category) => {
    const value = window.categories[category]?.people ?? null;
    const label = `${category === 'SE' ? 'SE ' : category}还可安排`;
    const real = pools.filter((pool) => pool.category === category && !pool.pending);
    const mark = category === '测试' && window.categories[category]?.unconfirmedFullTest ? UNCONFIRMED : undefined;
    if (!real.length && category === 'SE') return { label, value: null, tone: '', note: '', bad: false, text: '没有 SE 组' };
    if (!real.length) return { label, value: null, tone: 'zero', note: `${category}的人手情况还算不出`, bad: false, text: `还没有${category}组` };
    const ids = new Set(real.map((pool) => pool.id));
    const span = shortageSpans(overloads.filter((row) => ids.has(row.pool ?? row.poolId ?? '')), window.days)[0];
    const idle = real.filter((pool) => window.pools?.[pool.id]?.noCapacity).map((pool) => pool.name);
    // 这一类的池都没有产能：不算排满（7.18 节），不写“0 人，有的日子一个都不剩”
    if (!span && idle.length === real.length) return { label, value: null, tone: '', note: `${idle.join('、')}还没有人，也没有填人数档`, bad: false, text: '还没有人手' };
    const note = (span ? span.text : value == null ? '没有可比较的工作日' : value > 0 ? '到封版前每天都有'
      : value === 0 ? '有的日子一个都排不下' : `有的日子缺 ${people(-value)} 人`) + (!span && idle.length ? `；${idle.join('、')}还没有人手，不算在内` : '');
    return { label, value, tone: value == null ? '' : value < 0 ? 'neg' : value === 0 ? 'zero' : '', note, bad: !!span, pool: span?.pool,
      tip: span && poolTip(value, ids.size, category, span.name), mark };
  });
  return { kicker: `${window.train} 班 · ${sealDay(seal)}封版 · 还有 ${window.days.length} 个工作日`, columns, link: `看各组人手（${window.train}） →` };
}

export interface SummaryCell { label: string; value: string; unit?: string; tone?: '' | 'warn' | 'bad' | 'ok' | 'faint'; sub: string; bold?: string; after?: string; subTone?: '' | 'bad'; href?: string; tip?: string; mark?: string }
/** 当前班次卡（概况卡，5.2 节）：四格和卡脚。capacity 是默认的 GET /capacity（当前班），detail 是 GET /trains/{当前班}，items 是 /board 的需求。 */
/** 人力三格（概况卡）：SE、开发、测试还剩几人，补充写最紧的日子，有瓶颈池的换成能点的红字（5.2 节）。
 *  window 是 GET /capacity 的 windows 里这一班的，capacity 的 days、overloads 要盖住这一班（当前班用默认的，别的班用 ?train=）。 */
export function peopleCells(capacity: Data, window: Data): SummaryCell[] {
  const card = trainCard(window, capacity.pools, capacity.overloads);
  const to = (pool: string) => `#people?${new URLSearchParams({ train: window.train, pool })}`;
  return card.columns.map((column, i) => column.text ? { label: categories[i], value: column.text, tone: column.tone === 'zero' ? 'warn' as const : 'faint' as const, sub: column.note } : {
    label: categories[i], value: column.value == null ? '—' : people(column.value), unit: column.value == null ? undefined : '人',
    tone: column.tone === 'neg' ? 'bad' as const : column.tone === 'zero' ? 'warn' as const : '' as const, mark: column.mark,
    ...column.pool ? { sub: `${column.note} →`, subTone: 'bad' as const, href: to(column.pool), tip: column.tip }
      : { sub: [tightest(categoryLeft(capacity, categories[i], window.days), window.days), column.note.split('；')[1]].filter(Boolean).join('；') } });
}

export function summaryCard(capacity: Data, detail: Data | undefined, items: Data[], today: string) {
  const window = capacity.windows[0];
  const train: string = window.train;
  const seal: string | undefined = capacity.trains?.find((row: Data) => row.train === train)?.seal;
  const card = trainCard(window, capacity.pools, capacity.overloads, seal);
  const to = (pool?: string) => `#people?${new URLSearchParams({ train, ...pool ? { pool } : {} })}`;
  const first: SummaryCell = seal === today ? { label: '班次', value: train, sub: `${sealDay(seal)}封版 · 今天封版` }
    : { label: '班次', value: train, sub: `${sealDay(seal)}封版 · 还有 `, bold: String(window.days.length), after: ' 个工作日' };
  const cells: SummaryCell[] = [first, ...peopleCells(capacity, window)];
  const rows = items.filter((item) => item.committedTrain === train);
  const groups = openGroups(rows, new Map(items.map((item) => [item.id, item])), { trains: capacity.trains, today });
  const chips = ([['预计赶得上', groups.ok.length, 'ok'], ['有风险', groups.risk.length, 'warn'], ['预计赶不上', groups.delayed.length, 'bad'], ['还没排完', groups.incomplete.length, 'warn']] as const)
    .filter(([, n]) => n > 0).map(([text, n, tone]) => ({ text: `${text} ${n}`, tone }));
  return { title: '当前班次 · 到封版前每天至少还可安排', cells, foot: { text: `需求 ${rows.length} 条`, chips, href: `#overview/${encodeURIComponent(train)}` },
    link: { text: card.link, href: to() } };
}

export interface TodoRow { key: string; title: string; sub?: string; label?: string; href?: string; assign?: string; /** 意向行：打开确认承接抽屉的那一段（5.31 节） */ confirm?: string;
  /** 意向行看的人不到 3 级：“确认”灰掉，旁边写这句“确认承接要 3 级，可以找 {人}”（5.31 节） */ gate?: string }

/** 名字以字母或数字结尾的，后面接汉字时空一格。 */
export const spaced = (name: string) => /[A-Za-z0-9]$/.test(name) ? name + ' ' : name;

const hasRole = (roles: readonly string[], ...names: string[]) => roles.some((role) => names.includes(role));

/** “会超载”：一个池写哪几天、叠在一起的是哪几条，几个池写池名和日子。 */
function overloadRow(key: string, scope: Data[], load: Data, items: Data[]): TodoRow | undefined {
  const soon = (load.pools ?? []).filter((pool: Data) => pool.soon && scope.some((entry) => entry.id === pool.id));
  if (!soon.length) return;
  const spans = shortageSpans((load.overloads ?? []).filter((row: Data) => soon.some((pool: Data) => pool.id === row.pool)), load.days);
  const assignment = (id: string) => items.flatMap((item) => item.assignments.map((row: Data) => ({ item, row }))).find(({ row }) => row.id === id);
  if (soon.length === 1) {
    const span = spans[0];
    const ids: string[] = [...new Set<string>((load.overloads ?? []).filter((row: Data) => row.pool === soon[0].id && !row.person).flatMap((row: Data) => row.assignments))];
    const parts = ids.map(assignment).filter(Boolean) as { item: Data; row: Data }[];
    const forced = parts.filter(({ row }) => row.forced).map(({ item, row }) => `${spaced(item.name)}是${row.forcedBy}硬派的`);
    const detail = span && `${daySpan(span.from, span.to)}${span.from === span.to ? '' : '每天'}超载 ${people(span.shortage)} 人`;
    const stacked = parts.length > 1 ? `：${parts.map(({ item, row }) => `${item.name} ${row.pct}%`).join('、')} 叠在一起` : '';
    return { key, title: `${soon[0].name}未来 10 个工作日会超载`, sub: [detail && detail + stacked, ...forced].filter(Boolean).join('，'), label: '看人力', href: `#people?pool=${encodeURIComponent(soon[0].id)}` };
  }
  return { key, title: `${soon.length} 个池未来 10 个工作日会超载`, sub: spans.map((span) => `${span.name} ${daySpan(span.from, span.to)}`).join('；'), label: '看人力', href: '#people' };
}

/** 预计延期一条的细节：需求 R 承诺 27.03，预计至少 27.04（首页开发经理那行、排序会“本周要处理”共用）。 */
export const delayLine = (item: Data) => `${item.name} ${forecastWords(forecastInput(item)).late}`;

/** 首页“要你处理的”有哪几行（5.11 节）。返回 undefined 表示这个人没有这一块。
 *  组长那几类按“是不是某个池的组长”给（W-03，5.26 节），测试经理照旧；finder 给不到 3 级的人在意向行上写“确认承接要 3 级，可以找 {人}”（intentRows）。 */
export function todoRows({ roles, actor, pools, items, queue, load, finder }: {
  roles: readonly string[]; actor: Data; pools: Data[]; items: Data[]; queue?: Data; load?: Data; finder?: (category: string, leader?: string) => string;
}): { rows: TodoRow[]; empty: string } | undefined {
  const manager = roles.includes('开发经理');
  const leader = roles.includes('测试经理') || pools.some((pool) => !pool.pending && pool.leader === actor.id);
  const product = roles.includes('产品');
  // 意向一段一行，等负责人确认；负责人是不当组长的人也给（5.31 节“看的人不到 3 级”）
  const intents = intentRows(actor, items, roles, pools, finder);
  if (!manager && !leader && !product && !intents.length && !(roles.length === 1 && roles[0] === '管理员')) return;
  const rows: TodoRow[] = [];
  const add = (row?: TodoRow) => { if (row && !rows.some((entry) => entry.key === row.key)) rows.push(row); };
  const byId = new Map(items.map((item) => [item.id, item]));
  if (manager) {
    const waiting: Data[] = queue?.waiting ?? [];
    if (waiting.length === 1) {
      const row = waiting[0];
      const item = byId.get(row.id);
      const pending = (item?.assignments ?? []).every((entry: Data) => pools.find((pool) => pool.id === entry.poolId)?.pending);
      add({ key: 'waiting', title: `${row.name}等你接纳`, label: '去排序会', href: '#queue',
        sub: `${item?.proposer ?? ''}提 · ${pending || !row.trial?.feasible ? '还没定哪个组接，接纳时选池' : `试算能上 ${row.trial.train ?? '不随火车'}，${day(row.trial.finish)}完成`}` });
    } else if (waiting.length) add({ key: 'waiting', title: `${waiting.length} 条需求等你接纳`, label: '去排序会', href: '#queue',
      sub: waiting.slice(0, 5).map((row) => `${row.name}${row.trial?.train ? ` ${row.trial.train}` : ''}`).join('、') });
    const unassigned: Data[] = queue?.unassigned ?? [];
    if (unassigned.length) add({ key: 'unassigned', title: `${unassigned.length} 条需求等分配`, label: '去排序会', href: '#queue',
      sub: unassigned.slice(0, 5).map((row) => `${row.name}：${(row.marks ?? []).join('、')}`).join('；') });
    const delayed = items.filter((item) => item.delayed);
    if (delayed.length) add({ key: 'delayed', title: `${delayed.length} 条预计延期`, label: '去需求看板', href: '#items?marked=预计延期',
      sub: delayed.slice(0, 5).map(delayLine).join('；') });
    if (load) add(overloadRow('overload', pools, load, items));
    const longTerm = load?.longTerm;
    if (longTerm && (longTerm.people.length || longTerm.pools.length)) add({ key: 'long', title: `长期超载：${longTerm.people.length} 人、${longTerm.pools.length} 个池`,
      sub: `最近 ${longTerm.windowDays} 个工作日里超载日不少于 ${longTerm.minDays} 天的人和池`, label: '看人力', href: '#people?focus=longterm' });
  }
  for (const row of intents) add(row);
  if (leader) {
    const scope = pools.filter((pool) => pool.leader === actor.id || roles.includes('测试经理') && pool.category === '测试');
    const mine = (row: Data) => scope.some((pool) => pool.id === row.poolId) || roles.includes('测试经理') && !row.poolId && row.phase === '测试';
    for (const item of items) {
      if (item.decision !== '已接纳' || ended.includes(item.status)) continue;
      for (const row of item.assignments) if (row.forecast?.overdue && mine(row)) add({ key: `overdue:${row.id}`, title: `${item.name}的${row.phase}：超期`,
        sub: `计划 ${day(row.forecast.planEnd ?? row.forecast.to)}做完，${row.ownerName ?? '负责人'}还没点完成`, label: '看需求', href: `#items/${encodeURIComponent(item.id)}` });
    }
    if (load) add(overloadRow('overload', scope, load, items));
  }
  if (product) {
    const own = items.filter((item) => item.proposer === actor.name || item.proposer === actor.id);
    for (const item of own) {
      const href = `#items/${encodeURIComponent(item.id)}`;
      if (item.delayed) { const words = forecastWords(forecastInput(item));
        add({ key: `late:${item.id}`, title: `${item.name}：预计延期，${words.late}`, label: '看详情', href,
          sub: item.incomplete ? `${words.missing}，可能更晚` : item.finish ? `预计 ${day(item.finish)}做完` : undefined }); }
      for (const row of item.assignments) if (row.forecast?.overdue) add({ key: `over:${row.id}`, title: `${item.name}：${row.phase}超期`,
        sub: `计划 ${day(row.forecast.planEnd ?? row.forecast.to)}做完，还没点完成`, label: '看详情', href });
      if (item.decision === '退回') add({ key: `back:${item.id}`, title: `${item.name}：被退回`, sub: item.returnReason ?? item.reason, label: '改需求卡', href });
    }
  }
  return { rows, empty: product && !manager && !leader ? '没有。你提的需求要延期、超期或被退回时，会出现在这里。' : '没有要你处理的。' };
}

export type HomeBlock = 'train' | 'todo' | 'mine' | 'product' | 'card';
/** 首页从上到下（5.11 节“各角色首页从上到下”）：train 是三栏大数字的当前班次卡，card 是概况卡那张。
 *  can 是各块有没有能点的动作（todo 有行、mine 有能点的按钮、product 能提需求），主按钮给从上到下第一个能点的块。 */
export function homeLayout(roles: readonly string[], can: { todo: boolean; mine: boolean; product: boolean }) {
  const leader = hasRole(roles, '开发经理', '测试经理', '开发组长', 'SE 组长', '测试组长');
  const worker = hasRole(roles, '开发', 'SE', '测试');
  const product = roles.includes('产品');
  let blocks: HomeBlock[];
  if (leader) blocks = ['train', 'todo', 'mine', ...product ? ['product' as const] : []];
  // 开发、SE、测试当某个池的组长、或者有准备清单的（W-03、5.24 节），有行时“要你处理的”放最上面，同产品。
  else if (worker || product) blocks = [...can.todo ? ['todo' as const] : [], ...worker ? ['mine' as const] : [], ...product ? ['product' as const] : [], 'card'];
  else blocks = ['train', 'todo'];
  const primary = blocks.find((block) => block !== 'train' && block !== 'card' && can[block]);
  return { blocks, primary };
}

/** 首页“我的承接”给不给（5.11 节）：开发、SE、测试总给；组长、经理有承接才给。 */
export function showsMine(roles: readonly string[], count: number): boolean {
  return hasRole(roles, '开发', 'SE', '测试') || count > 0 && hasRole(roles, '开发组长', 'SE 组长', '测试组长', '开发经理', '测试经理');
}

const compactNames = (names: string[]) => {
  const prefix = names[0]?.match(/^(.*?)\s*\d+$/)?.[1];
  return prefix && names.length > 1 && names.every((name) => new RegExp(`^${prefix}\\s*\\d+$`).test(name))
    ? `${names[0]}、${names.slice(1).map((name) => name.slice(prefix.length).trim()).join('、')}` : names.join('、');
};

/** 没开工的承接跟在哪段后面（原型 v11-remaining）：前置里最晚做完的那段。rows 是这条需求的全部承接。 */
function leading(row: Data, rows: Data[]): Data | undefined {
  const before = predecessors(row as never, rows as never);
  return rows.filter((one) => before.includes(one.id) && one.forecast?.to).sort((a, b) => a.forecast.to.localeCompare(b.forecast.to)).at(-1);
}
const crowd = (one: Data) => one.names?.length ? one.names.length > 1 ? `${one.names[0]} 等 ${one.names.length} 人` : one.names[0] : one.poolName ?? '';

/** “跟在开发后面：开发 1 等 3 人计划 3 月 18 日做完”。 */
export function afterLine(row: Data, rows: Data[]): string {
  const lead = leading(row, rows);
  return lead && !lead.forecast.finished ? `跟在${lead.phase}后面：${spaced(crowd(lead))}计划 ${day(lead.forecast.to)}做完` : '';
}

/** 没开工的说明里那句（原型）：“日子跟着开发走：开发 1 他们改了剩余天数，你的测试自动顺延，不用你改。” */
export function followLine(row: Data, rows: Data[]): string {
  const lead = leading(row, rows);
  if (!lead || lead.forecast.finished) return '';
  const who = lead.names?.length ? `${lead.names[0]}${lead.names.length > 1 ? ' 他们' : ''}` : lead.poolName ?? lead.phase;
  return `日子跟着${lead.phase}走：${spaced(who)}改了剩余天数，你的${row.phase}自动顺延，不用你改。`;
}

/** 我的承接一行：两行字、状态、标记、该出哪个按钮（5.18 节）。
 *  seal 是这条需求承诺那班的封版，没开工的行右边写“离 27.04 封版 N 个工作日”（原型）；moved 是改剩余天数以后这段原来的日子。 */
export function mineRow(row: Data, items: Data[] = [], today = '', { seal, moved }: { seal?: string; moved?: string } = {}) {
  const forecast = row.forecast ?? {};
  const followed = row.phase === '配合测试';
  const siblings: Data[] = items.find((item) => item.id === row.itemId)?.assignments ?? [];
  const after = !followed && !row.actualStart && !forecast.finished ? afterLine(row, siblings) : '';
  const sub = followed
    ? cotestLine(row, siblings)
    : [row.poolName, row.people != null && `${row.people} 人 × ${row.pct}%`, row.actualStart ? `${day(row.actualStart)}开始` : '', after].filter(Boolean).join(' · ');
  // 右边单列（D-164）：做完日一行，下一行进行中写还剩、没开始写几号开始；配合测试写日子。
  // 1.1.0 页面对照（原型 v11-remaining）：记过剩余天数的写“还剩 4 天（3 月 4 日记）”；没记过的写接口按计划推算的“还剩 {N} 天”（planRemaining），不再折成人天（2026-12-17 架构师补定）。
  // 没开工的写“{从}～{到}”和“离 {班} 封版 N 个工作日”；改剩余天数挪了日子的写“原来 ……”。
  const recorded = row.remaining != null && row.remainingAsOf ? `还剩 ${row.remaining} 天（${day(row.remainingAsOf)}记）` : '';
  const key = followed ? { main: daySpan(forecast.from, forecast.to), sub: moved ? `原来 ${moved}` : '' }
    : forecast.finished ? { main: row.actualFinish ? `${day(row.actualFinish)}做完` : '已做完', sub: '' }
    : !row.actualStart && seal ? { main: daySpan(forecast.from, forecast.to), sub: moved ? `原来 ${moved}` : seal }
    : { main: `计划 ${day(forecast.to)}做完`, sub: row.actualStart ? recorded || (row.planRemaining != null ? `还剩 ${row.planRemaining} 天` : '') : moved ? `原来 ${moved}` : `${day(forecast.from)}开始` };
  const pendingActual = followed && forecast.finished && row.actualPersonDays == null;
  const status = forecast.finished ? '已完成' : followed ? (today && forecast.from && today >= forecast.from ? '进行中' : '还没开始') : row.actualStart ? '进行中' : '未开始';
  const tags: { text: string; tone: 'warn' | 'bad' }[] = [
    ...forecast.overdue ? [{ text: '超期', tone: 'bad' as const }] : [], ...forecast.late ? [{ text: '晚开工', tone: 'warn' as const }] : [],
    ...pendingActual ? [{ text: '等确认', tone: 'warn' as const }] : []];
  const action = pendingActual ? 'actual' : followed || forecast.finished ? undefined : row.actualStart ? 'finish' : 'start';
  // 进行中的行“改剩余天数”是看得见的次按钮（5.32 节，D-170），不在“更多 ▾”里
  return { title: `${row.itemName} · ${row.phase}`, sub, key, status, tone: status === '进行中' ? 'run' : '', tags, action, remaining: !followed && !forecast.finished && !!row.actualStart,
    first: forecast.overdue || forecast.late || pendingActual ? 0 : 1, start: forecast.from ?? '' };
}

export function cotestLine(row: Data, rows: Data[]): string {
  const names = [...new Set(rows.filter((test) => row.follows?.includes(test.id)).flatMap((test) => test.names?.length ? test.names : test.ownerName ? [test.ownerName] : []))].join('、');
  return `${names ? `${spaced(names)}测的时候` : '测试的时候'}，你跟着改问题；测试做完自动结束，不用点。`;
}

/** 没开工的那行右边的“离 27.04 封版 N 个工作日”：拿这一段的做完日比它承诺那班的封版（截止侧不限、随不随火车不算的不写）。 */
export function mineSeal(row: Data, items: Data[], trains: Data[] = [], workdays: readonly string[] = []): string | undefined {
  const item = items.find((one) => one.id === row.itemId);
  if (!item?.withTrain || !item.committedTrain || row.actualStart) return undefined;
  const train = trains.find((one) => one.train === item.committedTrain);
  return sealText(sealGap([{ ...row, to: row.forecast?.to, confirmed: true }], train, workdays), item.committedTrain)?.text;
}

export function mineRows(rows: Data[], items: Data[] = [], today = '', extra: { trains?: Data[]; workdays?: readonly string[]; moved?: Record<string, string> } = {}) {
  return rows.map((row) => ({ row, view: mineRow(row, items, today, { seal: extra.trains && mineSeal(row, items, extra.trains, extra.workdays), moved: extra.moved?.[row.id] }) }))
    .sort((a, b) => a.view.first - b.view.first || a.view.start.localeCompare(b.view.start));
}

/** 我的承接一行的“更多 ▾”（5.18 节；1.1.0 起“改剩余天数”放到行上，D-170）：先按等级滤，一项都没有不出。level 是这一行要的等级（本人 2 级，代别人 3 级），can 判断够不够。 */
export function mineMenu(row: Data, level: number, can: (level: number) => boolean) {
  return [
    { action: 'correct', label: '更正', title: '更正实际日期', level: 5, show: !!(row.actualStart || row.actualFinish) },
  ].filter((entry) => entry.show && can(entry.level)).map(({ show, ...entry }) => entry);
}

// ---- 预计写法（D-165，说明书 7.6 节“依据不完整的写法”）和离封版写法（7.6 节“离封版的写法”）----

export const OUTSIDE = '超出日历范围';   // 同 src/core/calendar.ts 的 OUTSIDE_CALENDAR
const stageOrder = ['设计', '开发', '测试'];
/** 上车承接：随火车的需求上，配合测试、截止侧不限、已取消的不算（同 boardingRows）。 */
export const boards = (row: Data) => row.phase !== '配合测试' && row.side !== '不限' && !row.cancelledOn;
/** 没分配的上车承接的阶段：按设计、开发、测试排，去重。 */
export const idlePhases = (rows: Data[]) => stageOrder.filter((phase) => rows.some((row) => boards(row) && !row.confirmed && row.phase === phase));

export interface ReachContext { trains?: readonly Data[]; today?: string; overload?: string; pools?: readonly Data[] }
export interface ReachConclusion { kind?: 'ok' | 'risk' | 'late' | 'open'; text: string; short: string; tone: '' | 'ok' | 'bad' | 'warn' | 'faint' }

/** 同一条需求的结论，首页、看板、详情、班次和排序会共用。 */
export function reach(item: Data, { trains = [], today = '', overload = '', pools = [] }: ReachContext = {}): ReachConclusion {
  const neutral = (text: string): ReachConclusion => ({ text, short: text, tone: 'faint' });
  const result = (kind: NonNullable<ReachConclusion['kind']>, text: string, short = text): ReachConclusion => ({ kind, text, short,
    tone: kind === 'late' ? 'bad' : kind === 'ok' ? 'ok' : 'warn' });
  if (item.decision === '退回' || item.decision === '跟踪中' || item.closed || item.boardedTrain
    || ['已发布', '已完成', '已取消', '待发布', '退回', '跟踪中'].includes(item.status) || item.committedTrain === '双月版本') return neutral('');
  if (item.decision === '待接纳') return neutral('确认排期时定');
  if (item.withTrain === false) return neutral('不随火车');
  const committed = item.committedTrain;
  const train = item.train;
  const rows: Data[] = (item.assignments ?? []).filter(boards);
  const missing = [...new Set(rows.filter((row) => !row.confirmed).map((row) => `${row.phase}还没定${row.poolId && !pools.some((pool) => pool.id === row.poolId && pool.pending) && !/待确认/.test(row.poolName ?? '') ? '人' : '组'}`))].join('、');
  const open = item.incomplete || !!missing;
  const lack = missing || (open ? '还有任务没分配' : '');
  const late = !!train && (train === OUTSIDE || !!committed && train > committed || item.delayed);
  if (late) {
    const suffix = train === OUTSIDE ? '预计超出日历范围' : open ? `最早 ${train}，${lack}，可能更晚` : `预计 ${train}`;
    const short = `${committed ? `承诺 ${committed}，` : ''}${suffix}`;
    return result('late', `预计赶不上：${short}`, short);
  }
  const promise = trains.find((one) => one.train === committed);
  const expired = rows.filter((row) => !row.forecast?.finished && !row.finished && !row.actualFinish)
    .map((row) => ({ cloud: row.side === '云侧', date: row.side === '云侧' ? promise?.cloudSeal : promise?.seal }))
    .filter((row) => row.date && today >= row.date).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (expired) {
    const short = `${committed}${expired.cloud ? ' 的云侧' : ' '}${today === expired.date ? '今天封版' : `已在 ${day(expired.date)}封版`}，还没做完${lack ? `，${lack}` : ''}`;
    return result('late', `预计赶不上：${short}`, short);
  }
  if (open || !train) {
    const short = train ? `最早 ${train}，${lack}，可能更晚` : lack || '日子还没定';
    return result('open', `还没排完：${short}`, short);
  }
  const estimated = `预计赶得上 ${train}`;
  const target = trains.find((one) => one.train === train);
  const zero = rows.some((row) => row.confirmed && row.forecast?.to && row.forecast.to === (row.side === '云侧' ? target?.cloudSeal : target?.seal));
  if (zero || item.overloaded) {
    const why = zero ? '做完那天就是封版日' : overload || '有几天人手排多了';
    return result('risk', `有风险：${estimated}，${why}`, `${estimated}，${why}`);
  }
  return result('ok', estimated);
}

export function expectedComparison(item: Data, trains: readonly Data[]): string | undefined {
  const release = trains.find((one) => one.train === item.train)?.release;
  if (!item.expectedRelease || item.incomplete || item.withTrain === false || !release) return undefined;
  const diff = Math.round((Date.parse(release) - Date.parse(item.expectedRelease)) / 86400000);
  return diff === 0 ? '和期望一样' : `比期望${diff < 0 ? '早' : '晚'} ${Math.abs(diff)} 天`;
}

export interface ForecastInput { committed?: string; train?: string; delayed: boolean; incomplete: boolean; unassigned: number; phases: string[]; item?: Data; context?: ReachContext }
export type ForecastCase = 'floor' | 'intents' | 'lateFloor' | 'delayed' | 'outside' | 'ok' | 'early' | 'none';
/** /board 的一条随火车、已接纳的需求，取预计写法要的几项。 */
export function forecastInput(item: Data, context?: ReachContext): ForecastInput {
  return { committed: item.committedTrain ?? undefined, train: item.train ?? undefined, delayed: !!item.delayed, incomplete: !!item.incomplete,
    unassigned: Math.max(0, (item.assigned?.[1] ?? 0) - (item.assigned?.[0] ?? 0)), phases: idlePhases(item.assignments ?? []), item, context };
}
/** 预计写法：属于哪种情况、下限班次、各处要的字。不随火车、待接纳的不进来；“本班”由班次页自己比。 */
export function forecastWords({ committed = '', train, delayed, incomplete, unassigned, phases, item, context }: ForecastInput) {
  const result = reach(item ?? { committedTrain: committed, train, delayed, incomplete, withTrain: true, decision: '已接纳',
    assignments: phases.map((phase) => ({ phase, poolId: 'chosen', side: '端侧', confirmed: false })) }, context);
  const kind: ForecastCase = result.kind === 'late' ? train === OUTSIDE ? 'outside' : incomplete ? 'lateFloor' : 'delayed'
    : result.kind === 'open' ? incomplete ? train ? 'floor' : 'intents' : 'none' : result.kind ? !committed || train === committed ? 'ok' : 'early' : 'none';
  const floor = train && train !== OUTSIDE ? train : '';
  const missing = `${phases.join('、') || '任务'}还没定人`;
  const gap = `还有 ${unassigned} 个任务没分配`;
  const estimate = { floor: `最早 ${floor}`, lateFloor: `最早 ${floor}`, delayed: `预计 ${floor}`, outside: `预计${OUTSIDE}`,
    ok: `预计 ${floor}`, early: `预计 ${floor}`, intents: '', none: '' }[kind];
  const late = result.kind === 'late' ? result.short : '';
  const promise = committed ? `承诺 ${committed}` : '';
  const detail = result.text;
  const card = { text: result.text, tone: result.tone };
  const product = { text: result.kind === 'open' ? result.short : result.text, tone: result.tone, sub: '' };
  const ride = { ...product };
  const done = kind === 'floor' || kind === 'intents' ? { text: '算不出', sub: gap, subTone: 'warn' as Tone }
    : kind === 'lateFloor' ? { text: '算不出', sub: missing, subTone: 'warn' as Tone } : undefined;
  return { kind, conclusion: result, floor, unassigned, phases, missing, estimate, late, delay: late && result.text, detail, card, product, ride, done,
    gap: incomplete ? gap : '' };
}

/** /board 一条需求的承接写成离封版写法要的表：结束日取 forecast.to。 */
export const sealRows = (rows: Data[] = []): SealRow[] => rows.map((row) => ({ side: row.side, to: row.forecast?.to, confirmed: row.confirmed, phase: row.phase, cancelledOn: row.cancelledOn }));
export interface SealRow { side?: string; to?: string; confirmed?: boolean; phase?: string; cancelledOn?: string }
/** 离封版写法：已确认的上车承接里最紧的那条，各比自己截止侧的封版日（云侧比 cloudSeal，端侧比 seal）；一样紧的按端侧。
 *  workdays 是完整的工作日日历（Workdays），不是从今天起的格子。没有已确认的上车承接返回 undefined。 */
export function sealGap(rows: SealRow[], train: { seal?: string; cloudSeal?: string } | undefined, workdays: readonly string[]) {
  if (!train?.seal) return undefined;
  const between = (from: string, to: string) => workdays.filter((date) => date > from && date <= to).length;
  let best: { n: number; cloud: boolean } | undefined;
  for (const row of rows) {
    if (!row.confirmed || !boards(row) || !row.to) continue;
    const cloud = row.side === '云侧';
    const seal = (cloud ? train.cloudSeal : train.seal) ?? train.seal;
    const n = row.to <= seal ? between(row.to, seal) : -between(seal, row.to);
    if (!best || n < best.n || n === best.n && !cloud) best = { n, cloud };
  }
  return best;
}
/** 离封版那句：离云侧封版 1 个工作日；过了的“过封版 N 个工作日”（bad）。label 是需求详情带的班次。 */
export function sealText(gap: { n: number; cloud: boolean } | undefined, label = '') {
  if (!gap) return undefined;
  const where = `${label ? ` ${label} ` : ''}${gap.cloud ? '云侧' : ''}封版`;
  return gap.n >= 0 ? { text: `离${where} ${gap.n} 个工作日`, bad: false } : { text: `过${where} ${-gap.n} 个工作日`, bad: true };
}

/** 产品“我提的”一行：需求下一行、现在、上车两行（5.11 节）。 */
export function productRow(item: Data, rank?: number, overload = '', context: ReachContext = {}) {
  const rows: Data[] = item.assignments ?? [];
  const pending = (row: Data) => !row.confirmed;
  let who: string;
  if (item.decision === '待接纳') who = rows.filter((row) => row.phase !== '配合测试' && row.people)
    .map((row) => `${row.phase} ${row.people} 人 × ${people(row.personDays / row.people)} 天`).join('，');
  else {
    const doing = rows.filter((row) => row.confirmed && row.phase !== '配合测试' && !row.forecast?.finished);
    const idle = [...new Set(rows.filter((row) => pending(row) && row.phase !== '配合测试').map((row) => row.phase))];
    const named = (phase: string) => compactNames(doing.filter((row) => row.phase === phase).flatMap((row) => row.names?.length ? row.names : [row.ownerName ?? row.poolName]));
    const phases = [...new Set(doing.map((row) => row.phase))];
    const active = phases.filter((phase) => doing.some((row) => row.phase === phase && row.actualStart));
    who = idle.length && active.length === 1 && phases.length === 1
      ? `${named(phases[0])} 在做${phases[0]} · ${idle.join('、')}还没排`
      : phases.map(named).join(' · ');
  }
  const now = item.decision === '待接纳' ? `排第 ${rank ?? item.queueOrder}，等确认排期` : shown(item.status ?? '');
  let board: { text: string; tone: ReachConclusion['tone']; sub: string };
  const pendingPool = rows.length > 0 && rows.every((row) => pending(row) && /待确认/.test(row.poolName ?? ''));
  if (item.decision === '待接纳') board = { text: '确认排期时定', tone: '', sub: pendingPool ? '还没定哪个组接' : '' };
  else if (!item.withTrain) board = { text: '不随火车', tone: 'faint', sub: item.finish ? `${day(item.finish)}做完` : '' };
  else board = forecastWords(forecastInput(item, { ...context, overload })).product;
  // “依据不完整”不写在上车下一行，是“现在”一列的琥珀标签（画在 2.6）。
  const tags: { text: string; tone: 'warn' | 'bad'; tip: string }[] = [];
  if (!item.withTrain && item.overloaded) tags.push({ text: '超出', tone: 'bad', tip: overload });
  return { who, now, tone: statusTone(item.status), board, tags, href: item.decision === '待接纳' ? '#queue' : `#items/${encodeURIComponent(item.id)}` };
}

/** 状态圆点：设计中、开发中、测试中、进行中深蓝；晚开工、依据不完整琥珀；超期、预计延期红；其余灰。 */
export function statusTone(status?: string): '' | 'run' | 'warn' | 'bad' {
  if (!status) return '';
  if (['设计中', '开发中', '测试中', '进行中'].includes(status)) return 'run';
  if (['晚开工', '依据不完整'].includes(status)) return 'warn';
  if (['超期', '预计延期'].includes(status)) return 'bad';
  return '';
}

export interface GridRow { name: string; cells: { fill: number; tip: string; away?: boolean }[]; tail: string }
const itemOf = (name: string) => name.split(' · ')[0];
const round = (value: number) => Math.round(value * 100) / 100;
const href = (id: string) => `#items/${encodeURIComponent(id)}`;

/** 产能来源：按成员 8 人、按人数 2 人 × 50%、待确认。 */
export function poolSource(pool: Data, members: number): string {
  if (pool.pending) return '还没定组';
  return pool.source === '按人数' ? `按人数算 ${(pool.tiers ?? []).map((tier: Data) => `${tier.people} 人 × ${tier.pct}%`).join('、')}` : `按名单算 ${members} 人`;
}

// ---- 班次条（D-159，说明书 5.2 节“班次条”，原型 shell.js）----

/** 班次条的常数：块宽 200、格子宽 198、看上去的间距 12；隔 0、1、2、3 块及更远的缩放和不透明度。 */
export const WHEEL = { width: 200, step: 198, gap: 12, scale: [1, 0.86, 0.74, 0.66], alpha: [1, 0.9, 0.7, 0.5] } as const;
const lerp = (list: readonly number[], a: number) => {
  const i = Math.floor(a);
  return i >= list.length - 1 ? list[list.length - 1] : list[i] + (list[i + 1] - list[i]) * (a - i);
};
/** 离中线 a 块的那块，中心看上去离中线多远：一路把缩过的块宽和间距加过去。 */
function wheelReach(a: number) {
  let x = 0; let k = 0;
  for (; k + 1 <= a; k++) x += WHEEL.width * (lerp(WHEEL.scale, k) + lerp(WHEEL.scale, k + 1)) / 2 + WHEEL.gap;
  const f = a - k;
  return x + (WHEEL.width * (lerp(WHEEL.scale, k) + lerp(WHEEL.scale, k + f)) / 2 + WHEEL.gap) * f;
}
/** 离中线 d 块（左负右正，可带小数）的那块怎么画：缩放、不透明度（点不了的再乘 0.55）、往中间挪多少像素；
 *  kd 是日子和状态露多少，kn 是班次号还在顶上的程度（缩到 0.86 → 0.78 之间先淡出日子和状态，再把班次号挪到正中），c 是描深色边的程度。 */
export function wheel(d: number, off = false) {
  const a = Math.abs(d);
  const scale = lerp(WHEEL.scale, a);
  const k = Math.min(1, Math.max(0, (scale - 0.78) / 0.08));
  return { scale, alpha: lerp(WHEEL.alpha, a) * (off ? 0.55 : 1), shift: (Math.sign(d) * wheelReach(a) - d * WHEEL.step) || 0,
    kd: Math.max(0, 2 * k - 1), kn: Math.min(1, 2 * k), c: Math.max(0, 1 - a * 1.6) };
}

export type Tone = '' | 'bad' | 'warn' | 'ok' | 'faint';
/** 一句话里的一段：有的红、有的琥珀；term 是要挂名词解释的词。 */
export interface Part { text: string; tone?: Tone; term?: boolean }
export const partsText = (parts: readonly Part[]) => parts.map((part) => part.text).join('');
/** 班次条的一块。off 是点不了（不发车、日历没配全），gap 是日历没配全，why 是读屏读的原因（“27.01 不发车”）。 */
export interface BarBlock { train: string; date: string; status: Part[]; off: boolean; current: boolean; tip?: string; gap?: boolean; why?: string }

/** 班次条上放在 ref 里的状态（TrainBar 用）。armed 是用户自己在滑（滚轮、触摸、按下鼠标），滑停时按中线选班；down 是鼠标还按着。 */
export interface BarState { blocks: BarBlock[]; sel?: string; armed: boolean; down: boolean; onSelect: (train: string) => void }
interface BarScroller { scrollLeft: number; scrollTo: (options: ScrollToOptions) => void }
/** 班次条换班的几步：点一班（go）、按键（step）、滑停（settle）。抽出来好测。
 *  点一班、按键是直接选那一班，之前按下鼠标记的“在滑”作废：随后的平滑滚动途中页面忙（慢机器上换班重画），
 *  滚动事件隔了 160 毫秒以上，也不当成滑停按半路的位置把班选回去（W-47，H-55）。 */
export function barMoves(state: BarState, scroller: () => BarScroller | null | undefined, how: () => ScrollBehavior, setSel: (train: string) => void) {
  const index = (train?: string) => state.blocks.findIndex((block) => block.train === train);
  const ok = (i: number) => !!state.blocks[i] && !state.blocks[i].off;
  function commit(i: number) {
    const train = state.blocks[i]?.train;
    if (!ok(i) || train === state.sel) return;
    state.sel = train;
    setSel(train);
    state.onSelect(train);
  }
  function go(i: number) {
    state.armed = false;
    if (!ok(i)) { const at = index(state.sel); if (at >= 0) scroller()?.scrollTo({ left: at * WHEEL.step, behavior: how() }); return; }   // 点不了的不换班，条回到选中的那班
    scroller()?.scrollTo({ left: i * WHEEL.step, behavior: how() });
    commit(i);
  }
  const nearest = (i: number) => state.blocks.map((_, j) => j).filter(ok).sort((a, b) => Math.abs(a - i) - Math.abs(b - i))[0];
  /** 滑停了：中线上的那块就是选中的班；停在点不了的班上，滑回最近一个能选的。 */
  function settle() {
    const sc = scroller();
    if (!sc || state.down || !state.armed) return;
    state.armed = false;
    const i = Math.round(sc.scrollLeft / WHEEL.step);
    if (ok(i)) commit(i);
    else go(nearest(i));
  }
  const center = () => state.sel ? index(state.sel) : Math.round((scroller()?.scrollLeft ?? 0) / WHEEL.step);
  const step = (k: number) => {
    const on = state.blocks.map((_, j) => j).filter(ok);
    const from = center();
    go(k > 0 ? on.find((j) => j > from) ?? -1 : on.findLast((j) => j < from) ?? -1);
  };
  return { index, go, settle, step };
}

/** 两页一样的两种点不了的块：不发车、日历没配全（D-48、D-162）。 */
function offBlock(train: Data, current: string | undefined): BarBlock | undefined {
  const base = { train: train.train, current: train.train === current, off: true };
  if (train.problem) return { ...base, date: '日历没配全', status: [], tip: train.problem, gap: true, why: `${train.train} 日历没配全` };
  if (!train.depart) return { ...base, date: blockDate(train), status: [{ text: '不发车' }], tip: `${train.train} 不发车`, why: `${train.train} 不发车` };
  return undefined;
}

/** 地址里带的班能不能选：不能选的（没有这一班、日历没配全、不发车）选当前班，条上方写原因（D-162）。以前的班能选。 */
export function pickTrain(blocks: BarBlock[], wanted: string | undefined, current: string | undefined): { selected?: string; note?: string } {
  // 日历里的班都过了封版日、没有当前班：落在最后一个发车的班，并写明（D-162，复检第 5 条）。
  const fallback = current ?? blocks.findLast((block) => !block.off)?.train;
  const none = current || !fallback ? '' : `日历里已经没有当前班，显示最后一班 ${fallback}。`;
  if (!wanted) return none ? { selected: fallback, note: none } : { selected: fallback };
  const block = blocks.find((row) => row.train === wanted);
  if (block && !block.off) return { selected: wanted };
  const why = !block ? `没有 ${wanted} 这一班` : block.gap ? `${wanted} 的日历没配全` : `${wanted} 不发车`;
  return { selected: fallback, note: none ? `${why}；${none}` : `${why}，显示当前班 ${fallback}。` };
}

/** 条上方那句兜底的提示（D-162，复检第 5 条）：只在兜底那一下出。held 是上次兜底记下的 {落到的班, 那句话}；
 *  地址还停在落到的班上就照出，用户自己换到别的班就清掉，切回来也不再出。返回这一次的 held 和要出的那句。 */
export function fallbackNote(held: { train: string; text: string } | undefined, wanted: string | undefined, pick: { selected?: string; note?: string }) {
  if (pick.note && pick.selected && pick.selected !== wanted) return { held: { train: pick.selected, text: pick.note }, note: pick.note };
  if (held && wanted === held.train) return { held, note: held.text };
  return { held: undefined, note: pick.note };
}
/** 每页记着的兜底提示，放在组件外，换页再回来还在。 */
const fallbacks: Record<string, { train: string; text: string } | undefined> = {};
export function pageNote(page: string, wanted: string | undefined, pick: { selected?: string; note?: string }) {
  const next = fallbackNote(fallbacks[page], wanted, pick);
  fallbacks[page] = next.held;
  return next;
}
/** 自己在班次条上换了班，两页的兜底提示一起结束（复检 3 第 4 条）。 */
export function endFallbacks() { for (const page in fallbacks) fallbacks[page] = undefined; }

/** 班次号旁边的状态圆点：有红字的红，有琥珀字的琥珀，其余灰，点不了的也灰。 */
export function barDot(block: BarBlock): Tone {
  if (block.off) return '';
  return block.status.some((part) => part.tone === 'bad') ? 'bad' : block.status.some((part) => part.tone === 'warn') ? 'warn' : '';
}

/** 当前班：今天还没过封版的第一个发车的班。 */
export function currentTrain(trains: Data[], today: string): string | undefined {
  return trains.find((train) => train.depart && train.seal >= today)?.train;
}

export type Stage = 'off' | 'open' | 'sealed' | 'awaiting' | 'departed';
/** 这一班在哪一步：不发车、没封版、封版日到发车前、待确认发车、已发车。detail 是 GET /trains/{班次}，没有时按日子推。 */
export function trainStage(train: Data, detail: Data | undefined, today: string): Stage {
  if (!train.depart) return 'off';
  if (detail?.releasedOn) return 'departed';
  if (detail?.awaitingRelease ?? train.awaitingRelease) return 'awaiting';
  if (!detail && today > train.release) return 'departed';
  return today >= train.seal ? 'sealed' : 'open';
}

/** 块上的日子：没发车的写封版日，已发车的写发布日，待确认发车的写计划发布日。 */
/** 条上每块第二行一律写封版日（两页一样；哪天发布写在班次页的日子一行）。 */
const blockDate = (train: Data) => `${day(train.seal)}封版`;

type Rows = Data[];
/** 没封版的分组：延期、依据不完整、能上（按需求编号对 /board 的 delayed、incomplete）。 */
function openGroups(rows: Rows, byId: Map<string, Data>, context: ReachContext = {}) {
  const groups = { delayed: [] as Rows, incomplete: [] as Rows, ok: [] as Rows, risk: [] as Rows };
  for (const row of rows) {
    const kind = reach(byId.get(row.id) ?? row, context).kind;
    if (kind) groups[kind === 'late' ? 'delayed' : kind === 'open' ? 'incomplete' : kind].push(row);
  }
  return groups;
}
/** 封版日到发车前的分组：还没定、已上车、本班未上车、没承诺本班（没承诺本班、又不是待上车的，不用定）。 */
function sealedGroups(detail: Data, train: string) {
  const rows: Rows = detail.boarding ?? [];
  const settle = (row: Data) => row.committedTrain === train || row.ready;
  return { undecided: rows.filter((row) => !row.missed && settle(row)), boarded: (detail.boarded ?? []) as Rows,
    missed: rows.filter((row) => row.missed), other: rows.filter((row) => !row.missed && !settle(row)) };
}
/** 已发车的分组：顺延、撤出、按时、提前，最后是上了本班、又不在本班四类里的，按承诺班次分承诺以前的班、承诺以后的班（D-162）。
 *  承诺班次取 GET /board 的 committedTrain（byId），和本班比早晚。 */
function departedGroups(detail: Data, report: Data | undefined, train: string, byId: Map<string, Data>) {
  const four = ['deferred', 'withdrawn', 'onTime', 'early'].map((key) => (report?.[key] ?? []) as Rows);
  const listed = new Set(four.flat().map((row) => row.id));
  const rest = ((detail.boarded ?? []) as Rows).filter((row) => !listed.has(row.id));
  const committed = (row: Data) => String(byId.get(row.id)?.committedTrain ?? row.committedTrain ?? '');
  return { deferred: four[0], withdrawn: four[1], onTime: four[2], early: four[3],
    earlier: rest.filter((row) => committed(row) && committed(row) < train), later: rest.filter((row) => !(committed(row) && committed(row) < train)) };
}

/** 班次页的班次条：每块的日子和一句状态（web-shell“班次条”的“块上的状态”）。details、reports 按班次号放 GET /trains/{班次}、GET /trains/{班次}/report。 */
export function rideBar(trains: Data[], details: Record<string, Data | undefined>, reports: Record<string, Data | undefined>, items: Data[], today: string): BarBlock[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const current = currentTrain(trains, today);
  return trains.map((train) => {
    const off = offBlock(train, current);
    if (off) return off;
    const detail = details[train.train];
    const stage = trainStage(train, detail ?? {}, today);
    const base = { train: train.train, current: train.train === current, off: false, date: blockDate(train) };
    if (stage === 'awaiting') return { ...base, status: [{ text: '待确认发车', tone: 'warn' }], tip: '过了计划发布日，还没人填实际发布日' };
    if (stage === 'departed') {
      const deferred = reports[train.train]?.deferred?.length ?? 0;
      return { ...base, status: [{ text: `上了 ${detail?.boarded?.length ?? 0} · ` }, { text: `顺延 ${deferred}`, tone: deferred ? 'bad' : '' }] };
    }
    if (stage === 'sealed') {
      const groups = sealedGroups(detail ?? {}, train.train);
      return { ...base, status: [{ text: `已上车 ${groups.boarded.length} · ` }, { text: `没定 ${groups.undecided.length}`, tone: groups.undecided.length ? 'warn' : '' }] };
    }
    const rows = items.filter((item) => item.committedTrain === train.train);
    const groups = openGroups(rows, byId, { trains, today });
    const status: Part[] = !rows.length ? [{ text: '没有需求' }]
      : groups.delayed.length ? [{ text: `${rows.length} 条 · ` }, { text: `预计赶不上 ${groups.delayed.length}`, tone: 'bad' }]
      : groups.incomplete.length ? [{ text: `${rows.length} 条 · ` }, { text: `${groups.incomplete.length} 条还没排完`, tone: 'warn' }]
      : groups.risk.length ? [{ text: `${rows.length} 条 · ` }, { text: `有风险 ${groups.risk.length}`, tone: 'warn' }]
      : [{ text: `${rows.length} 条 · 预计赶得上` }];
    return { ...base, status };
  });
}

/** 人力页的班次条：GET /capacity 的 windows 里每一班、每个池的 people 和 shortageDays；几个池超载的，extra 里放这一班的 GET /capacity?train= 数超载的日子。
 *  windows 里没有的发车的班是以前的班（含待确认发车的），写“已过去”，能选，不另取接口（D-160）。 */
export function peopleBar(trains: Data[], capacity: Data, extra: Record<string, Data | undefined>, today: string): BarBlock[] {
  const current = currentTrain(trains, today);
  const pending = new Set(capacity.pools.filter((pool: Data) => pool.pending).map((pool: Data) => pool.id));
  return trains.map((train) => {
    const off = offBlock(train, current);
    if (off) return off;
    const base = { train: train.train, current: train.train === current, date: blockDate(train) };
    const window = capacity.windows.find((row: Data) => row.train === train.train);
    if (!window) return { ...base, off: false, status: [{ text: '已过去', tone: 'faint' as Tone }] };
    const pools = Object.entries(window.pools as Record<string, Data>).filter(([id]) => !pending.has(id)).map(([, pool]) => pool);
    // 同结论一句的先后（7.18 节）：没有池 → 只有待确认池 → 缺一类 → 超载 → 排满 → 没有产能 → 人手够
    const zero: Data = window.zero ?? {};
    if (zero.kind === 'no-pools') return { ...base, off: false, status: [{ text: '还没有组', tone: 'faint' as Tone }] };
    if (zero.kind === 'pending-only') return { ...base, off: false, status: [{ text: '还没有开发组、测试组', tone: 'faint' as Tone }] };
    if (zero.kind === 'missing') return { ...base, off: false, status: [{ text: `还没有${(zero.missing as string[]).join('组、')}组`, tone: 'warn' as Tone }] };
    const over = pools.filter((pool) => pool.shortageDays > 0);
    if (over.length) {
      const days = over.length === 1 ? over[0].shortageDays
        : new Set((extra[train.train]?.overloads ?? []).filter((row: Data) => !row.person).map((row: Data) => row.date)).size;
      return { ...base, off: false, status: [{ text: `超出 ${days} 天`, tone: 'bad' }] };
    }
    // 没有产能的池每天还剩 0，不算排满
    if (pools.some((pool) => pool.people === 0 && !pool.noCapacity)) return { ...base, off: false, status: [{ text: '有排满的日子', tone: 'warn' }] };
    if (pools.some((pool) => pool.noCapacity)) return { ...base, off: false, status: [{ text: '有组还没有人手' }] };
    return { ...base, off: false, status: [{ text: '人手够' }] };
  });
}

/** 人力页的班次条上，有几个池超载、要再取一次 GET /capacity?train= 的班。 */
export function overloadedTrains(capacity: Data): string[] {
  const pending = new Set(capacity.pools.filter((pool: Data) => pool.pending).map((pool: Data) => pool.id));
  return capacity.windows.filter((row: Data) => Object.entries(row.pools as Record<string, Data>)
    .filter(([id, pool]) => !pending.has(id) && pool.shortageDays > 0).length > 1).map((row: Data) => row.train);
}

// ---- 班次页（D-159，说明书 5.2 节“班次页”“上车一块”“发车报告”）----

export interface RideCell { text: string; tone?: Tone; sub?: string; subTone?: Tone }
export interface RideRow { id: string; name: string; proposer: string; status: string; dot: string; over?: string; now: string; done: RideCell; board: RideCell; decide?: boolean }
export interface RideGroup { title: string; rows: RideRow[]; folded: boolean; more: number }

/** 下一行谁在做什么、做到哪天：开发 5 开发到 3/5，测试 2 3/8～3/10；没排的写“开发、测试还没排”，没有测试的写“不测试”。 */
export function whoLine(item: Data, pools: Data[] = []): string {
  const rows: Data[] = (item.assignments ?? []).filter((row: Data) => row.phase !== '配合测试');
  const parts = rows.filter((row) => row.confirmed && row.forecast?.from && !row.forecast.finished).map((row) => {
    const byCount = pools.find((pool) => pool.id === row.poolId)?.source === '按人数';
    const who = byCount ? `${row.poolName} ${(row.people ?? 1) > 1 ? `${row.people} 人 × ` : ''}${row.pct}%` : compactNames(row.names?.length ? row.names : [row.ownerName ?? row.poolName]);
    const phase = byCount ? '' : row.phase;
    const begun = !!row.actualStart;
    return begun ? `${who} ${phase}到 ${slash(row.forecast.to)}` : `${who}${!phase || who.startsWith(phase) ? '' : ` ${phase}`} ${slashSpan(row.forecast.from, row.forecast.to)}`;
  });
  const idle = [...new Set(rows.filter((row) => !row.confirmed).map((row) => row.phase as string))];
  if (idle.length) parts.push(`${idle.join('、')}还没排`);
  if (!rows.some((row) => row.phase === '测试')) parts.push('不测试');
  return parts.join('，');
}

/** 测试做完的日子和报告编号：测试 2 测完 · 报告 YS-B1；不测试的写“不测试”。 */
function testLine(assignments: Data[] = []): string {
  const tests = assignments.filter((row) => row.phase === '测试');
  if (!tests.length) return '不测试';
  return tests.map((row) => {
    const who = compactNames(row.names?.length ? row.names : [row.ownerName ?? row.poolName ?? '测试']);
    if (row.reportNo) return `${who} 测完 · 报告 ${row.reportNo}`;
    if (row.forecast?.finished || row.actualFinish) return `${who} 测完`;
    return row.forecast?.from ? `${who} ${slashSpan(row.forecast.from, row.forecast.to)}` : `${who} 还没排`;
  }).join('，');
}

/** 各侧截止和封版日：端侧 · 3 月 15 日封版；端侧 3 月 15 日、云侧 3 月 9 日封版。 */
function sideLine(assignments: Data[] = [], train: Data): string {
  const sides = new Map<string, string>();
  for (const row of assignments) if (row.side) sides.set(row.side, row.side === '云侧' ? train.cloudSeal : train.seal);
  const list = [...sides];
  if (!list.length) return '';
  return list.length === 1 ? `${list[0][0]} · ${day(list[0][1])}封版` : `${list.map(([side, date]) => `${side} ${day(date)}`).join('、')}封版`;
}

const quiet = ['能上', '预计赶得上', '已上车', '按时'];
/** 没问题的组（能上、已上车、按时）一班超过 10 条默认收起；一组超过 10 条只露前 10 条；空组不列。 */
export function foldGroups(groups: { title: string; rows: RideRow[] }[]): RideGroup[] {
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
  return groups.filter((group) => group.rows.length).map((group) => ({ ...group, folded: quiet.includes(group.title) && total > 10, more: Math.max(0, group.rows.length - 10) }));
}

const count = (parts: [string, number, Tone?][]) => parts.filter(([, n]) => n > 0).flatMap(([label, n, tone], i) =>
  [...i > 0 ? [{ text: ' · ' }] : [], { text: `${label} ${n}`, tone: tone ?? '' }] as Part[]);
/** 没封版的结论：上车 N 条：能上 N · 延期 N · 依据不完整 N（为 0 的类不写）。首页当前班次卡左边的链接是同一句。 */
export function rideSummary(detail: Data | undefined, items: Data[], context: ReachContext = {}, trainId?: string): Part[] {
  const train = trainId ?? (typeof detail?.train === 'string' ? detail.train : detail?.train?.train);
  const rows: Rows = train ? items.filter((item) => item.committedTrain === train) : detail?.boarding ?? [];
  if (!rows.length) return [{ text: `${train ? `${train} ` : ''}还没有承诺的需求` }];
  const groups = openGroups(rows, new Map(items.map((item) => [item.id, item])), context);
  const counts: [string, number, Tone][] = [['预计赶得上', groups.ok.length, 'ok'], ['有风险', groups.risk.length, 'warn'], ['预计赶不上', groups.delayed.length, 'bad'], ['还没排完', groups.incomplete.length, 'warn']];
  return [{ text: train ? `${train} ` : '' }, ...counts.filter(([, n]) => n).flatMap(([label, n, tone], index): Part[] => [
    ...index ? [{ text: '，' }] : [], { text: `${label} ${n} 条`, tone },
  ])];
}

/** 班次页选中的那一班：日子一行、结论一行、上车一块的标题、分组、每行四列、块下一行小字。
 *  train 是 /overview 的这一班，detail 是 GET /trains/{班次}，report 是 GET /trains/{班次}/report，items 是 /board 的需求，
 *  workdays 是从今天起的工作日，changes 是 GET /changes 的写入记录（取谁哪天记的上车），check 是封版检查的状态。 */
export function ridePage({ train, detail, report, items, pools = [], today, workdays = [], calendarDays = workdays, changes = [], overloads = [], windows = [], check = false, trains = [train] }: {
  train: Data; detail: Data; report?: Data; items: Data[]; pools?: Data[]; today: string; workdays?: string[]; calendarDays?: readonly string[]; changes?: Data[]; overloads?: Data[]; windows?: Data[]; check?: boolean; trains?: Data[];
}) {
  const id: string = train.train;
  const stage = trainStage(train, detail, today);
  // 封版前也能做封版检查：检查时按封版以后的分组和写法列（还没定、已上车、本班未上车、没承诺本班）。
  const mode = check && stage === 'open' ? 'sealed' : stage;
  const byId = new Map(items.map((item) => [item.id, item]));
  const date: Part[] = [{ text: sealDay(train.seal) }, { text: '封版', term: true }];
  if (stage === 'awaiting') date.push({ text: ` · ${day(train.release)}计划发布 · ` }, { text: '等确认发布', tone: 'warn' });
  else date.push({ text: ` · ${day(stage === 'departed' ? detail.releasedOn : train.release)}发布 · ${stage === 'departed' ? '已发车'
    : stage === 'sealed' ? today === train.seal ? '今天封版' : '已封版' : `还有 ${workdays.filter((date) => date >= today && date <= train.seal).length} 个工作日`}` });

  const row = (entry: Data, board: RideCell, now?: string, done?: RideCell): RideRow => {
    const item = byId.get(entry.id) ?? {};
    const status = String(item.status ?? entry.status ?? entry.stage ?? '');
    // 依据不完整的写“算不出”（预计写法）；能算的主数写完成日，下一行按截止侧写离封版（离封版写法，比本班）。
    const words = item.withTrain && item.decision === '已接纳' ? forecastWords(forecastInput(item, { trains, today, pools })) : undefined;
    const gap = sealText(sealGap(sealRows(item.assignments), train, calendarDays));
    const finish: RideCell = words?.done ?? (!item.finish ? { text: '—' } : mode === 'open'
      ? { text: day(item.finish), sub: gap?.text ?? '', subTone: gap?.bad ? 'bad' : undefined }
      : { text: day(item.finish), sub: testLine(entry.assignments ?? item.assignments) });
    return { id: entry.id, name: entry.name ?? item.name, proposer: item.proposer ? `${item.proposer}提` : '', status: shown(status), dot: statusTone(status),
      over: stage !== 'departed' && item.overloaded ? overloadTip(item, overloads, windows, workdays) || '超出' : undefined,
      now: now ?? (mode === 'open' ? whoLine(item, pools) : sideLine(entry.assignments ?? item.assignments, train)), done: done ?? finish, board };
  };

  let groups: { title: string; rows: RideRow[] }[];
  let conclusion: Part[];
  let rowsCount: number;
  if (mode === 'open') {
    const rows: Rows = detail.boarding ?? [];
    const context = { trains, today, pools };
    const split = openGroups(rows, byId, context);
    rowsCount = rows.length;
    conclusion = rideSummary(detail, items, context, id);
    const groupRows = (entries: Rows) => entries.map((entry) => {
      const item = byId.get(entry.id) ?? entry;
      return row(entry, forecastWords(forecastInput(item, { ...context, overload: overloadTip(item, overloads, windows, workdays) })).ride);
    });
    groups = [{ title: '预计赶不上', rows: groupRows(split.delayed) }, { title: '还没排完', rows: groupRows(split.incomplete) },
      { title: '有风险', rows: groupRows(split.risk) }, { title: '预计赶得上', rows: groupRows(split.ok) }];
  } else if (mode === 'departed') {
    const split = departedGroups(detail, report, id, byId);
    const released = `${day(detail.releasedOn)}发布`;
    rowsCount = Object.values(split).reduce((sum, rows) => sum + rows.length, 0);
    groups = [
      { title: '顺延', rows: split.deferred.map((entry) => { const next = byId.get(entry.id)?.train;
        return row(entry, { text: '本班未上车', tone: 'bad', sub: `承诺 ${id} · 承诺未兑现` }, next ? `下一候选 ${next}` : ''); }) },
      { title: '撤出', rows: split.withdrawn.map((entry) => row(entry, { text: '撤出', tone: 'faint', sub: entry.reason ? `“${entry.reason}”` : '' }, '')) },
      { title: '按时', rows: split.onTime.map((entry) => row(entry, { text: '✓ 按时', tone: 'ok', sub: `承诺 ${id}` }, released)) },
      { title: '提前', rows: split.early.map((entry) => row(entry, { text: '✓ 提前', tone: 'ok', sub: `上了 ${entry.boardedTrain} · 承诺 ${id}` }, entry.boardedTrain ? `${entry.boardedTrain} 上车` : '')) },
      { title: '承诺以前的班', rows: split.earlier.map((entry) => row(entry, { text: `顺延上车 · 承诺 ${byId.get(entry.id)?.committedTrain}`, tone: 'warn' }, released)) },
      { title: '承诺以后的班', rows: split.later.map((entry) => row(entry, { text: `提前上车 · 承诺 ${byId.get(entry.id)?.committedTrain ?? '以后的班'}`, tone: 'ok' }, released)) }];
    const tail: Part[] = [];
    const ride = [['按时', split.onTime.length], ['提前', split.early.length]].filter(([, n]) => n).map(([label, n]) => `${label} ${n}`).join('、');
    const segments: Part[][] = [...ride ? [[{ text: ride }]] : [], ...split.deferred.length ? [[{ text: `顺延 ${split.deferred.length}（承诺未兑现）`, tone: 'bad' as Tone }]] : [],
      ...split.withdrawn.length ? [[{ text: `撤出 ${split.withdrawn.length}` }]] : []];
    segments.forEach((segment, i) => tail.push(...i ? [{ text: '；' }] : [], ...segment));
    conclusion = [{ text: `${day(detail.releasedOn)}发车：上了 ${detail.boarded?.length ?? 0} 条${segments.length ? '，' : ''}` }, ...tail, { text: '。' },
      ...split.earlier.length ? [{ text: `另有 ${split.earlier.length} 条承诺以前的班，顺延上了本班。` }] : [],
      ...split.later.length ? [{ text: `另有 ${split.later.length} 条承诺以后的班，提前上了本班。` }] : []];
  } else {
    const split = sealedGroups(detail, id);
    rowsCount = split.undecided.length + split.boarded.length + split.missed.length + split.other.length;
    const recorded = (itemId: string) => {
      const entry = [...changes].reverse().find((row) => row.kind === 'train.boarding' && row.target?.id === itemId && row.payload?.train === id && row.payload?.boardedTrain);
      return entry ? `${entry.byName ?? ''} ${day(entry.at.slice(0, 10))} ${entry.at.slice(11, 16)} 记` : '';
    };
    groups = [
      { title: '还没定', rows: split.undecided.map((entry) => ({ ...row(entry, { text: entry.ready ? '待上车' : '还没做完', tone: entry.ready ? '' : 'faint' }), decide: true })) },
      { title: '已上车', rows: split.boarded.map((entry) => row(entry, { text: '✓ 已上车', tone: 'ok', sub: recorded(entry.id) })) },
      { title: '本班未上车', rows: split.missed.map((entry) => row(entry, { text: `本班未上车 · 下一班 ${entry.missed.nextTrain}`, tone: 'bad', sub: entry.missed.reason ? `“${entry.missed.reason}”` : '' })) },
      { title: '没承诺本班', rows: split.other.map((entry) => row(entry, { text: '没承诺本班，不用定', tone: 'faint', sub: entry.committedTrain ? `承诺 ${entry.committedTrain}` : '' })) }];
    conclusion = stage === 'open' ? rideSummary(detail, items) : [{ text: `已记上车 ${split.boarded.length} 条，${split.missed.length ? `本班未上车 ${split.missed.length} 条，` : ''}${split.undecided.length ? `还有 ${split.undecided.length} 条没定。` : '都定了。'}` }];
  }
  if (!rowsCount) conclusion = [{ text: '没有需求。' }];
  const undecided = mode === 'sealed' || mode === 'awaiting' ? sealedGroups(detail, id).undecided.length : 0;
  // 班次概况（5.2 节，D-164）：没封版的班和封版日当天用三格取代日子一行和结论一行。
  const overview = stage === 'open' || stage === 'sealed' && today === train.seal ? rideOverview(train, detail, byId, stage, today, workdays) : undefined;
  return { stage, date: overview ? [] : date, conclusion, overview, groups: foldGroups(groups), count: rowsCount,
    title: check ? `封版检查 · 还有 ${undecided} 条没定` : `上车 · ${rowsCount} 条`,
    empty: '没有。承诺或预计这一班的需求，会出现在这里。',
    note: check ? `上车要先勾“已按各侧截止合入主干”。没承诺本班、又不是待上车的只列出来，不用定；它提前做完了，照样能点“上车”。记完以后，这一块就是 ${id} 的上车清单。`
      : stage === 'departed' ? '列承诺过本班或上了本班的需求，按上车分组，有问题的组在前。'
      : '列承诺本班或预计本班的随火车需求，按上车分组，有问题的组在前。点一行看需求详情。' };
}

const weekday = (value?: string) => value ? weekdays[new Date(value + 'T00:00:00Z').getUTCDay()] : '';
/** 班次概况三格：封版、发布、上车（5.2 节“班次概况”）。上车一格的数同上车一块的分组。 */
function rideOverview(train: Data, detail: Data, byId: Map<string, Data>, stage: Stage, today: string, workdays: readonly string[]): SummaryCell[] {
  const sealToday = today === train.seal;
  const full: string[] = train.fullTestDays ?? [];
  const seal: SummaryCell = { label: '封版', value: day(train.seal), unit: weekday(train.seal),
    ...sealToday ? { sub: '今天封版' } : { sub: '还有 ', bold: String(workdays.filter((date) => date >= today && date <= train.seal).length), after: ' 个工作日' } };
  const release: SummaryCell = { label: '发布', value: day(train.release), unit: weekday(train.release), sub: full.length ? `封版后 ${daySpan(full[0], full.at(-1))}全量测试` : '' };
  const others = (list: [string, number][]) => list.filter(([, n]) => n > 0).map(([label, n]) => `${label} ${n} 条`).join(' · ');
  if (stage !== 'open') {
    const split = sealedGroups(detail, train.train);
    const count = split.undecided.length + split.boarded.length + split.missed.length + split.other.length;
    return [seal, release, { label: `上车 ${count} 条`, ...split.undecided.length ? { value: `${split.undecided.length} 条还没定`, tone: 'warn' as const } : { value: '都定了', tone: 'ok' as const },
      sub: others([['已上车', split.boarded.length], ['本班未上车', split.missed.length], ['没承诺本班', split.other.length]]) }];
  }
  const rows: Rows = [...byId.values()].filter((item) => item.committedTrain === train.train);
  const split = openGroups(rows, byId, { trains: [train], today });
  const main: SummaryCell = split.delayed.length ? { label: '', value: `${split.delayed.length} 条预计赶不上`, tone: 'bad', sub: others([['预计赶得上', split.ok.length], ['有风险', split.risk.length], ['还没排完', split.incomplete.length]]) }
    : split.incomplete.length ? { label: '', value: `${split.incomplete.length} 条还没排完`, tone: 'warn', sub: others([['预计赶得上', split.ok.length], ['有风险', split.risk.length]]) }
    : split.risk.length ? { label: '', value: `${split.risk.length} 条有风险`, tone: 'warn', sub: others([['预计赶得上', split.ok.length]]) }
    : split.ok.length ? { label: '', value: `${split.ok.length} 条预计赶得上`, tone: 'ok', sub: '' } : { label: '', value: '没有需求', tone: 'faint', sub: '' };
  return [seal, release, { ...main, label: `需求 ${rows.length} 条` }];
}

/** 发车报告一块：四类、顺延的原因、提出到上线、同时进行、实际发布日（谁哪天填的）、补填的三项。changes 是 GET /changes 的写入记录。 */
export function releaseReport(report: Data, changes: Data[] = []) {
  const n = (key: string) => report[key]?.length ?? 0;
  const lead: Data[] = report.leadTimes ?? [];
  const longest = [...lead].sort((a, b) => b.workdays - a.workdays)[0];
  const average = lead.length ? lead.reduce((sum, row) => sum + row.workdays, 0) / lead.length : 0;
  const fill = [...changes].reverse().find((entry) => entry.kind === 'report.fill' && entry.target?.id === report.train);
  const value = report.fill ?? {};
  const missing: Part = { text: '没填', tone: 'faint' };
  const rows: { label: string; parts: Part[]; lines?: string[]; sub?: string }[] = [
    { label: '四类', parts: [{ text: `按时 ${n('onTime')} · 提前 ${n('early')} · ` }, { text: `顺延 ${n('deferred')}`, tone: n('deferred') ? 'bad' : '' }, { text: ` · 撤出 ${n('withdrawn')}` }] },
    ...n('deferred') ? [{ label: '顺延的原因', parts: [], lines: report.deferred.map((row: Data) => `${row.name}：“${row.reason ?? '没写原因'}”`) }] : [],
    { label: '提出到上线', parts: [lead.length ? { text: `平均 ${people(Math.round(average * 10) / 10)} 个工作日 · 最长 ${longest.workdays} 个工作日（${longest.name}）` } : { text: '还没有上线的需求', tone: 'faint' }] },
    { label: '同时进行', parts: [{ text: `最多 ${report.maximumConcurrent ?? 0} 条需求` }] },
    { label: '实际发布日', parts: [report.releasedOn ? { text: day(report.releasedOn) } : missing], sub: fill ? `${fill.byName ?? ''} ${day(fill.at.slice(0, 10))}填` : '' },
    { label: '补填的', parts: [{ text: '是否按时发车：' }, value.onTime == null ? missing : { text: value.onTime ? '是' : '否' },
      { text: ' · 全量测试实际人天：' }, value.fullTestPersonDays == null ? missing : { text: people(value.fullTestPersonDays) },
      { text: ' · 发布后缺陷：' }, value.defects == null ? missing : { text: String(value.defects) }] }];
  return rows;
}

/** 待确认发车的班，发车报告一块只写这一行。 */
export const awaitingLine = (train: Data) => `过了计划发布日 ${day(train.release)}，还没人填实际发布日。4 级的人点“补填”填上以后，这一班记了上车的需求一起进“已发布”。`;

/** 从今天起的工作日：/overview 每个发车班次的 workdays 接起来。 */
export function upcomingWorkdays(trains: Data[]): string[] {
  return [...new Set(trains.flatMap((train) => train.workdays ?? []) as string[])].sort();
}

// ---- 人力页顶部（D-159，说明书 5.17 节）----

/** 总人力一行：全团队每天满额 SE 2.5、开发 13.5、测试 5 人 · 6 个池 · 名单上 28 人（6 人不占池）。list 是 GET /people。
 *  名单数全部人，所在池为空或是待确认池的算不占池，有才加括号（5.17 节，2026-12-17 架构师补定）。 */
export function teamLine(list: Data[], pools: Data[]) {
  const real = pools.filter((pool) => !pool.pending);
  const full = (category: string) => round(real.filter((pool) => pool.category === category).reduce((sum, pool) => sum + (pool.source === '按人数'
    ? (pool.tiers ?? []).reduce((n: number, tier: Data) => n + tier.people * tier.pct / 100, 0)
    : list.filter((person) => person.poolId === pool.id).reduce((n, person) => n + (person.pct ?? 100) / 100, 0)), 0));
  const outside = list.filter((person) => !real.some((pool) => pool.id === person.poolId)).length;
  return { full: `全团队每天可投入 ${categories.map((category) => `${category} ${people(full(category))}`).join('、')} 人`,
    rest: ` · ${real.length} 个组 · 名单上 ${list.length} 人${outside ? `（${outside} 人还没分组）` : ''}` };
}

/** 窗口一行：3 月 4～15 日（从今天算到封版）；3 月 16 日～4 月 13 日（27.03 封版第二天到 27.04 封版）。windows 是 GET /capacity 的 windows。 */
/** 今天早于起排日时（年底上线），第一个窗口从起排日算（W-32）。 */
export function windowLine(windows: Data[], train: string, today = ''): string {
  const index = windows.findIndex((row) => row.train === train);
  const window = windows[index];
  if (!window) return '';
  const span = daySpan(window.days[0], window.days.at(-1));
  if (index === 0 && today && window.days[0] && today < window.days[0]) return `${span}（从起排日算到封版；今天 ${day(today)}，排期从 ${day(window.days[0])}起）`;
  return index === 0 ? `${span}（从今天算到封版）` : `${span}（${windows[index - 1].train} 封版第二天到 ${train} 封版）`;
}

/** 条上选中的不是当前班时，窗口一行下面的那句。 */
export const laterNote = (train: string | undefined, current: string | undefined) =>
  train && current && train !== current ? '以后的班还会排进新的事，还剩的人数只是上限。' : '';

/** 需求的超载怎么写（5.14 节，D-164）：只取这条需求的承接占着的超载行；先按第一个相关的日子定是哪一班的窗口，只留那一班的日子再合段。
 *  池超载（没有 person）按池合段：“接入组 3 月 4～9 日每天超载 0.1 人”；个人超载按人合段：“小王 3 月 4～15 日每天超载 0.1 人”。
 *  返回超载段的字、那一班、去处（池超载展开那个池；个人超载展开那个人所在的池，带上人）、相关的承接编号。叠在一起、谁硬派由调用处补。 */
export function itemOverload(ids: readonly string[], overloads: Data[] = [], windows: Data[] = [], workdays: readonly string[] = []) {
  const own = new Set(ids);
  const rows = overloads.filter((row) => (row.assignments ?? []).some((id: string) => own.has(id)));
  if (!rows.length) return undefined;
  const first = rows.map((row) => row.date as string).sort()[0];
  const window = windows.find((row) => (row.days ?? []).includes(first));
  const days: readonly string[] = window?.days ?? workdays;
  const kept = rows.filter((row) => days.includes(row.date));
  const pools = shortageSpans(kept.filter((row) => !row.person) as Shortage[], days).map((span) => ({ ...span, pool: span.pool, person: '' }));
  const persons = shortageSpans(kept.filter((row) => row.person).map((row) => ({ date: row.date, shortage: row.shortage, pool: row.person, poolName: row.personName ?? row.person })), days)
    .map((span) => ({ ...span, person: span.pool, pool: kept.find((row) => row.person === span.pool)?.pool ?? '' }));
  const spans = [...pools, ...persons].map((span) => ({ ...span, text: `${onDays(span.name, daySpan(span.from, span.to))}${span.from === span.to ? '' : '每天'}${span.person ? `超出 ${people(span.shortage * 100)}%` : `超出 ${people(span.shortage)} 人的工作量`}` }));
  const lead = spans[0];
  const href = lead && `#people?${new URLSearchParams({ ...window ? { train: window.train } : {}, pool: lead.pool, ...lead.person ? { person: lead.person } : {} })}`;
  return { text: spans.map((span) => span.text).join('；'), spans, train: window?.train as string | undefined, href,
    assignments: [...new Set(kept.flatMap((row) => row.assignments as string[]))] };
}

/** 产品首页“超载”标签的悬停（5.11 节）：池超载写那一段加叠在一起的需求和比例，有硬派的括号里写谁是硬派的；个人超载只写人。
 *  列出来的需求只取那几天超载行里的承接编号，比例取 /board 承接的 pct。
 *  overloads、windows 是 GET /capacity 的（取到看板上最晚的做完日，同看板），items 是 /board 的需求。 */
export function productOverload(item: Data, overloads: Data[] = [], windows: Data[] = [], items: Data[] = []): string {
  const over = itemOverload((item.assignments ?? []).map((row: Data) => row.id), overloads, windows);
  if (!over) return '';
  const rows = new Map<string, { item: Data; row: Data }>(items.flatMap((entry) => (entry.assignments ?? []).map((row: Data) => [row.id as string, { item: entry, row }])));
  return over.spans.map((span) => {
    if (span.person) return span.text;
    const ids = [...new Set(overloads.filter((row) => !row.person && row.pool === span.pool && row.date >= span.from && row.date <= span.to).flatMap((row) => row.assignments as string[]))];
    const found = ids.map((id) => rows.get(id)).filter(Boolean) as { item: Data; row: Data }[];
    const forced = found.filter(({ row }) => row.forced).map(({ item }) => item.name);
    const tail = forced.length ? `（${spaced(forced.join('、'))}是超额安排的）` : '';
    return (found.length > 1 ? `${span.text}：${found.map(({ item, row }) => `${item.name} ${row.pct}%`).join('、')} 叠在一起` : span.text) + tail;
  }).join('；');
}

/** 看板取超载的日子：今天到看板上承接 forecast.to 的最大值。 */
export function boardRange(items: Data[], today: string): { from: string; to: string } {
  const last = items.flatMap((item) => (item.assignments ?? []).map((row: Data) => row.forecast?.to as string | undefined)).filter(Boolean).sort().at(-1);
  return { from: today, to: last && last > today ? last : today };
}

/** 超载悬停：需求的超载怎么写的那几段。overloads、windows 是 GET /capacity 的。 */
export function overloadTip(item: Data, overloads: Data[] = [], windows: Data[] = [], workdays: readonly string[] = []): string {
  return itemOverload((item.assignments ?? []).map((row: Data) => row.id), overloads, windows, workdays)?.text ?? '';
}

/** 需求看板的一张卡，固定四层（5.14 节）。pools 是 /pools 的池，用来认按人数的池和待确认池。 */
export function boardCard(item: Data, pools: Data[], overload = '', context: ReachContext = {}) {
  const pool = (id?: string) => pools.find((row) => row.id === id);
  const rows: Data[] = item.assignments ?? [];
  const waiting = item.decision === '待接纳';
  const unconfirmed = rows.filter((row) => !row.confirmed);
  const marks: { text: string; tone: 'warn' | 'bad'; tip?: string }[] = [
    ...rows.some((row) => row.forecast?.late) ? [{ text: '晚开工', tone: 'warn' as const }] : [],
    ...rows.some((row) => row.forecast?.overdue) ? [{ text: '超期', tone: 'bad' as const }] : [],
    ...(item.marks ?? []).filter((mark: string) => mark.includes('配置未完成')).map((text: string) => ({ text: shownMark(text), tone: 'warn' as const })),
    ...!item.withTrain && item.overloaded ? [{ text: '超出', tone: 'bad' as const, tip: overload || undefined }] : []];
  const status = waiting ? `排第 ${item.queueOrder ?? '—'} · ${item.proposer ?? ''} ${day(item.proposedOn)}提`
    : String(item.status ?? '').split(' · ').filter((part, _, all) => all.length === 1 || !part.includes('待分配')).map(shown).join(' · ');
  // 排了日子的承接一条一小行，配合测试跟在它跟的测试后面。
  const scheduled = rows.filter((row) => row.confirmed && row.forecast?.from);
  const ordered = scheduled.filter((row) => row.phase !== '配合测试').flatMap((row) => [row,
    ...scheduled.filter((child) => child.phase === '配合测试' && child.follows?.includes(row.id))]);
  ordered.push(...scheduled.filter((row) => !ordered.includes(row)));
  const line = (row: Data) => {
    const names: string[] = row.names ?? [];
    const who = pool(row.poolId)?.source === '按人数' ? `${(row.people ?? 1) > 1 ? `${row.people} 人 × ` : ''}${row.pct}%`
      : names.length > 1 ? row.phase === '配合测试' ? '' : `${spaced(names[0])}等 ${names.length} 人` : names[0] ?? '';
    // 今天以前就开始了的只写到哪天。
    const begun = row.actualStart && row.forecast.days?.length && row.forecast.from < row.forecast.days[0];
    const when = row.forecast.finished ? '已完成' : begun ? `到 ${slash(row.forecast.to)}` : slashSpan(row.forecast.from, row.forecast.to);
    return [row.phase, row.poolName, who, when, row.forced ? '超额安排' : ''].filter(Boolean).join(' · ');
  };
  const lines = ordered.map(line);
  const intents = unconfirmed.map((row) => {
    const pending = !row.poolId || pool(row.poolId)?.pending;
    if (waiting) return `${row.phase}${row.people && row.phase !== '配合测试' ? ` ${row.people} 人` : ''} · ${pending ? '还没定组' : row.poolName}`;
    return pending ? `${row.phase} · 还没定组` : `${row.poolName} 等分配`;
  });
  const conclusion = reach(item, { ...context, pools, overload });
  const train = { text: conclusion.text, tone: conclusion.tone };
  return { kind: item.type !== '需求' ? item.type as string : '', status, dot: waiting ? '' : statusTone(item.status), marks,
    lines: lines.slice(0, 4), more: Math.max(0, lines.length - 4), intents, train,
    groups: waiting ? '' : `已分配 ${item.assigned?.[0] ?? 0}/${item.assigned?.[1] ?? 0} 个任务`, accept: waiting };
}

/** 记上车结论的一句（变更记录、预计一格的延期原因同一种说法）：记了 27.03 本班未上车：原因；下一候选 27.04。 */
function boardingLine(entry: Data, lead = '记了 ') {
  const p = entry.payload ?? {};
  if (p.boardedTrain) return `${lead}${p.boardedTrain} 上车`;
  const reason = p.reason ?? entry.reason;
  const next = p.nextTrain ? `下一候选 ${p.nextTrain}` : `下一候选${OUTSIDE}`;
  return `${lead}${p.train} 本班未上车${reason ? `：${reason}；` : '，'}${next}`;
}

/** 一条变更记录写成一句：3 月 4 日 09:23 SE 1 点了开始设计。 */
export function historyLine(entry: Data, rows: Data[] = []): string {
  const phase = rows.find((row) => row.id === entry.target?.id)?.phase ?? '';
  const after = (key: string) => entry.payload?.[key]?.[1];
  const what: Record<string, string> = {
    'item.create': entry.byName === '初始导入' ? '导入了这条需求' : '提了这条需求',
    'item.accept': `接纳${after('committedTrain') ? `，承诺 ${after('committedTrain')}` : ''}`,
    // 只有改承诺的 committedTrain 是 [前, 后]；记上车结论的是一个班次，这里整张表都会算一遍。
    'item.recommit': `改承诺 ${[entry.payload?.committedTrain ?? []].flat().filter(Boolean).join(' → ')}`,
    'train.boarding': boardingLine(entry),
    'assign.save': '分配了承接', 'assign.force': '硬派了承接', 'assign.start': `点了开始${phase}`, 'assign.finish': `点了完成${phase}`,
    'assign.remaining': `改了${phase}的剩余天数`, 'item.update': '改了需求卡', 'item.reject': '退回', 'item.cancel': '取消了这条需求',
  };
  return `${stamp(entry.at)} ${entry.byName} ${what[entry.kind] ?? entry.kind}`;
}

/** 需求详情（5.14 节）：顶部一行、结论两句和琥珀行、格子、承接一行一条、这条需求、变更记录。dates 是从今天到预计班次封版日的工作日。 */
export function itemDetail(item: Data, history: Data[], dates: string[], { trains = [], workdays = [], me, today, overload }: { trains?: Data[]; workdays?: readonly string[]; me?: string; today?: string; overload?: string } = {}) {
  const rows: Data[] = item.assignments ?? [];
  const known = (row: Data) => row.poolId && !/待确认/.test(row.poolName ?? '');
  const waiting = item.decision === '待接纳';
  // 第一句用预计写法（7.6 节“依据不完整的写法”）。
  const conclusion = reach(item, { trains, today, overload });
  const words = conclusion.kind ? forecastWords(forecastInput(item, { trains, today, overload })) : undefined;
  const release = trains.find((one) => one.train === item.train)?.release;
  const comparison = expectedComparison(item, trains);
  const verdict = waiting ? `等确认排期，排第 ${item.queueOrder ?? '—'}` : !item.withTrain && item.finish ? `${conclusion.text}，预计 ${day(item.finish)}做完`
    : [conclusion.text || shown(item.status ?? ''), (conclusion.kind === 'ok' || conclusion.kind === 'risk') && release ? `${day(release)}发布` : '', comparison].filter(Boolean).join('，');
  // 做完一格、预计一格的离封版（离封版写法，比预计班次）。
  const target = trains.find((train) => train.train === item.train);
  const gapToSeal = item.withTrain && target ? sealGap(sealRows(rows), target, workdays) : undefined;
  const seal = gapToSeal && sealText(gapToSeal, item.train);
  const who = (row: Data) => (row.names ?? []).join('、');
  // 已分配一格只数上车承接（boards），同看板卡片的“1/4 组”（7.15 节）；不随火车的数配合测试以外没取消的。
  const counted = item.withTrain ? rows.filter(boards) : rows.filter((row) => !row.cancelledOn && row.phase !== '配合测试');
  const idle = counted.filter((row) => !row.confirmed);
  const sure = counted.filter((row) => row.confirmed);
  const last = sure.filter((row) => row.forecast?.to).sort((a, b) => a.forecast.to.localeCompare(b.forecast.to)).at(-1);
  // 琥珀条（5.14 节“结论卡（2026-12-12）”）：第一句已写“还有 N 条承接没分配”的只列池，第一句是预计延期的连条数一起写。
  // 1.1.0（5.31 节，W-66）：写成“意向：{池}的{阶段}、……。意向不算数，确认以后才占人力，也才算进预计。”
  const pools = [...new Set(idle.map((row) => known(row) ? row.poolName === row.phase ? row.poolName : `${row.poolName}的${row.phase}` : `${row.phase}（还没定组）`))].join('、');
  const gap = !waiting && idle.length && item.decision === '已接纳' && item.withTrain
    ? `还没分配，不占人。` : '';
  const cells = waiting ? [] : conclusionCells(item, history, { words, rows, sure, idle, last, seal, gapToSeal, trains, workdays });
  // 页面对照（12.5，原型 v11-intent）：同一阶段分在几个池的，行名写池名（“开发甲组”“云组”），确认前后一样；
  // 别的写阶段名，配合测试的意向不再写成它所在的池名。名字照原型缩写（“开发 6、7”）
  const label = (row: Data) => known(row) && rows.some((other) => other !== row && other.phase === row.phase && other.poolId !== row.poolId) ? row.poolName : row.phase;
  const grid: GridRow[] = rows.map((row) => {
    if (!row.confirmed) return { name: label(row), cells: dates.map(() => ({ fill: -1, tip: '还没分配' })),
      tail: known(row) ? `等分配${row.people ? ` ${row.people} 人` : ''}` : '还没定组' };
    const on = new Set<string>(row.forecast?.days ?? []);
    const to = row.forecast?.to;
    const range = !to ? '' : (row.forecast.from <= dates[0] ? `到 ${slash(to)}` : slashSpan(row.forecast.from, to));
    return { name: label(row), cells: dates.map((date) => ({ fill: on.has(date) ? Math.min(100, (row.people ?? 1) * row.pct) : 0, tip: on.has(date) ? `${row.phase} ${who(row)}`.trim() : '空着' })),
      tail: [compactNames(row.names ?? []) || row.poolName, range].filter(Boolean).join('，') };
  });
  const lines = rows.map((row) => {
    if (!row.confirmed) {
      const size = [row.people && `${row.people} 人`, row.personDays && `${people(row.personDays)} 人天`].filter(Boolean).join(' · ') || '人数和人天没写';
      return { row, title: `${row.phase} · ${known(row) ? row.poolName : '还没定组'}`, intent: true, sub: known(row) ? `${size} · 还没排日子` : size,
        status: intentStatus(row, me), tone: '', action: '' };
    }
    const f = row.forecast ?? {};
    const sub = [row.people != null && `${row.people} 人 × ${row.pct}%`, row.personDays != null && `${people(row.personDays)} 人天`,
      f.from && daySpan(f.from, f.to), row.actualStart && `${day(row.actualStart)}开始`].filter(Boolean).join(' · ');
    // 配合测试不用点开始，跟着测试的日子：到了那天算进行中，没到写未开始（日子在 sub 里；原写“{日子}开始”看着像已开始，R-22）
    const status = f.finished ? '已完成' : row.actualStart || (row.phase === '配合测试' && today && f.from && today >= f.from) ? '进行中' : '未开始';
    return { row, title: [row.phase, row.poolName, who(row)].filter(Boolean).join(' · '), intent: false, sub, status, tone: statusTone(status),
      action: f.finished || row.phase === '配合测试' ? '' : row.actualStart ? 'finish' : 'start',
      tags: [...f.late ? ['晚开工'] : [], ...f.overdue ? ['超期'] : [], ...row.forced ? ['超额安排'] : []] };
  });
  const promise = history.filter((entry) => entry.kind === 'item.accept' || entry.kind === 'item.recommit').at(-1);
  const card = [item.urgency, item.earliestStart && `${day(item.earliestStart)}起可开工`, item.withTrain ? '随火车发布' : '不随火车',
    item.totalPersonDays != null && `估 ${people(item.totalPersonDays)} 人天`].filter(Boolean).join(' · ');
  const commitment = item.committedTrain ? `${item.committedTrain}${promise ? ` · ${promise.byName} ${stamp(promise.at)} ${promise.kind === 'item.accept' ? '确认排期时定' : '改承诺时定'}` : ''}` : '还没定';
  return { head: `${item.id} · ${item.type} · ${item.proposer ?? ''} ${day(item.proposedOn)}提`, verdict,
    tone: conclusion.tone === 'faint' ? '' : conclusion.tone,
    tag: '', seal, cells, gap, grid, lines, card, commitment,
    history: history.map((entry) => ({ entry, text: historyLine(entry, rows) })).reverse() };
}

/** 结论卡的小号概况卡（5.14 节“结论卡（2026-12-12）”）：随火车、已接纳的三格 承诺｜预计｜已分配；能上的、不随火车的两格 做完｜已分配。 */
function conclusionCells(item: Data, history: Data[], { words, rows, sure, idle, last, seal, gapToSeal, trains, workdays }: {
  words?: ReturnType<typeof forecastWords>; rows: Data[]; sure: Data[]; idle: Data[]; last?: Data; seal?: { text: string; bad: boolean }; gapToSeal?: { n: number; cloud: boolean };
  trains: Data[]; workdays: readonly string[];
}): SummaryCell[] {
  const takers = () => {
    const names = [...new Set(sure.map((row) => row.names?.length ? row.names.join('、') : `${row.poolName} ${row.pct}%`))].join('、');
    const forced = [...new Set(sure.filter((row) => row.forced).map((row) => `${row.forcedBy ?? ''}超额安排`))];
    return [names, ...forced].join('，');
  };
  const sub = !idle.length ? takers()
    : words?.kind === 'lateFloor' ? ''
    : !sure.length ? rows.some((row) => row.phase === '配合测试' && !row.cancelledOn) ? '配合测试不算，它跟着测试走' : ''
    : last ? `${last.names?.length ? last.names.join('、') : last.poolName} ${last.phase}，${day(last.forecast.to)}做完` : '';
  // 1.1.0 页面对照（5.31 节原型）：“已确认 1 / 4 段”；预计一格“只按已确认的设计、开发甲组的开发算”（同阶段有几个池的带上池名）
  const assigned: SummaryCell = { label: '已分配', value: String(sure.length), unit: `/ ${sure.length + idle.length} 个`, sub };
  const counted = [...sure, ...idle];
  const basis = [...new Set(stageOrder.flatMap((phase) => sure.filter((row) => row.phase === phase).map((row) =>
    counted.some((other) => other.phase === phase && other.poolId !== row.poolId) && row.poolName ? `${row.poolName}的${phase}` : phase)))].join('、');
  const done: SummaryCell = { label: '做完', value: item.finish ? day(item.finish) : '—', sub: item.withTrain ? seal?.text ?? '' : '', subTone: seal?.bad ? 'bad' : '' };
  if (!words || words.kind === 'ok') return [done, assigned];
  const promise = history.filter((entry) => entry.kind === 'item.accept' || entry.kind === 'item.recommit').at(-1);
  const commit: SummaryCell = { label: '承诺', value: item.committedTrain ?? '—', sub: promise?.kind === 'item.recommit' ? '改承诺时定的' : '排序会确认排期时定的' };
  const late = () => delayReason(item, history, sure, trains, workdays);
  const estimate: SummaryCell = {
    floor: { label: '预计', value: `最早 ${words.floor}`, tone: 'warn' as const, sub: '' },
    intents: { label: '预计', value: '—', sub: '还没有已分配的任务' },
    lateFloor: { label: '预计', value: `最早 ${words.floor}`, tone: 'bad' as const, sub: '' },
    delayed: { label: '预计', value: words.floor, tone: 'bad' as const, sub: '' },
    outside: { label: '预计', value: OUTSIDE, tone: 'bad' as const, sub: '' },
    early: { label: '预计', value: words.floor, sub: sealText(gapToSeal)?.text ?? '' },
    none: { label: '预计', value: '—', sub: '' },
    ok: { label: '预计', value: words.floor, sub: '' } }[words.kind];
  return [commit, estimate, assigned];
}

/** 预计一格的延期原因（5.14 节“延期原因”）：① 已确认的上车承接过了承诺那一班自己截止侧的封版日，取过得最多的（一样多取端侧）；
 *  ② 承诺那一班记了本班未上车（history 里最后一条 train.boarding）；③ 不写。 */
function delayReason(item: Data, history: Data[], sure: Data[], trains: Data[], workdays: readonly string[]): string {
  const committed = trains.find((train) => train.train === item.committedTrain);
  if (committed) {
    const late = sure.map((row) => {
      const cloud = row.side === '云侧';
      const seal: string | undefined = cloud ? committed.cloudSeal ?? committed.seal : committed.seal;
      const to: string | undefined = row.forecast?.to;
      return seal && to && to > seal ? { row, cloud, seal, to, n: workdays.filter((date) => date > seal && date <= to).length } : undefined;
    }).filter((entry): entry is { row: Data; cloud: boolean; seal: string; to: string; n: number } => !!entry).sort((a, b) => b.n - a.n || Number(a.cloud) - Number(b.cloud))[0];
    if (late) return `${late.cloud ? '云侧' : '端侧'} ${day(late.seal)}封版，${poolPhase(late.row.poolName ?? '', late.row.phase)} ${day(late.to)}才做完`;
  }
  const missed = history.filter((entry) => entry.kind === 'train.boarding').at(-1);
  if (missed && missed.payload?.train === item.committedTrain && !missed.payload?.boardedTrain) {
    return boardingLine(missed, '').replace(' 本班未上车', ' 记了本班未上车');
  }
  return '';
}

/** 需求详情的红条（5.14 节“需求的超载怎么写”）：字同产品首页的悬停，去处是超载那一班的人力页。 */
export function itemRedBar(item: Data, overloads: Data[] = [], windows: Data[] = [], items: Data[] = []) {
  const over = itemOverload((item.assignments ?? []).map((row: Data) => row.id), overloads, windows);
  return over ? { text: productOverload(item, overloads, windows, items), href: over.href } : undefined;
}

/** 需求详情格子的日子：从今天画到预计班次的封版日；不随火车的画到做完那天。trains 是 /overview 的班次。 */
export function itemDates(item: Data, trains: Data[], today: string): string[] {
  const all = [...new Set(trains.flatMap((train) => train.workdays ?? []) as string[])].filter((date) => date >= today).sort();
  const target = trains.find((train) => train.train === (item.train ?? item.committedTrain));
  const end = item.withTrain && target ? target.seal : item.finish ?? trains.find((train) => train.depart)?.seal;
  const shown = all.filter((date) => !end || date <= end);
  return shown.length ? shown : all.slice(0, 8);
}

/** 接口给的原因里的日子写成“3 月 4 日”。 */
export const readable = (text = '') => text.replace(/\d{4}-\d{2}-\d{2}/g, (date) => day(date));

/** 试算的一行结果：3/4～3/10；配合测试加“ · 跟测试”；放不下的写原因。 */
export function trialCell(row: Data, response?: Data): { text: string; bad: boolean } {
  const trial = response?.result ?? response?.trial;
  const key = row.key ?? row.id;
  const problem = trial?.problems?.find((entry: Data) => (entry.key ?? entry.id) === key);
  if (problem) return { text: readable(problem.message), bad: true };
  const placed = trial?.assignments?.find((entry: Data) => (entry.key ?? entry.id) === key);
  if (placed) return { text: `${slashSpan(placed.from, placed.to)}${row.phase === '配合测试' ? ' · 跟测试' : ''}`, bad: false };
  if (trial?.waitingPool?.some((entry: Data) => entry.key === key)) return { text: '池未定，不占人', bad: false };
  if (row.confirmed && row.forecast?.from) return { text: row.forecast.finished ? '已完成' : slashSpan(row.forecast.from, row.forecast.to), bad: false };
  return { text: row.confirmed ? '' : '还没分配，不占人', bad: false };
}

/** 排序会“待分配”一行的小字：承诺 27.04 · 开发待分配 · 测试待分配（原型 v11-intent.html onlyrc）。 */
export const unassignedSub = (row: { committedTrain?: string; marks?: string[] }): string =>
  [row.committedTrain && `承诺 ${row.committedTrain}`, ...(row.marks ?? []).map(shownMark)].filter(Boolean).join(' · ');

/** 接纳框、分配抽屉的结果块（5.15 节）：变了的池各一格，下一行，再下面做完那一句。capacity 是 /capacity?train=…（这一班的每天还剩）。 */
/** 分配抽屉标题下一行：沿用已保存的需求（不跟试算变），待分配 · 承诺 27.03 · 预计至少 27.04。 */
export function drawerFacts(item: Data): string {
  const conclusion = reach(item);
  return [shown(item.status ?? ''), conclusion.text].filter(Boolean).join(' · ');
}

/** 改承诺框顶上那句：预计延期 · 承诺 27.03 · 预计至少 27.04；依据不完整的接“依据不完整：还有 N 条承接没分配”。 */
export function promiseLine(item: Data) {
  const conclusion = reach(item);
  return { heading: conclusion.text, bad: conclusion.kind === 'late', gap: '' };
}

/** 接纳框、分配抽屉里还没分配的上车承接：抽屉里现在的行（删掉的不在里面），配合测试、截止侧不限、已取消的不算；
 *  确认了但池、人数、人天没填全的，试算照意向算（同网页发的请求）。截止侧没写的取池的默认侧。 */
export function trialIdle(rows: Data[], pools: Data[] = []) {
  const side = (row: Data) => row.side ?? pools.find((pool) => pool.id === row.pool)?.side;
  const ready = (row: Data) => !!row.confirmed && !!row.pool && !!row.people && row.personDays > 0;
  const boarding = rows.filter((row) => boards({ ...row, side: side(row) }));
  const idle = boarding.filter((row) => !ready(row));
  // all：上车承接一条已确认的都没有（7.6 节“全是意向”）
  return { count: idle.length, phases: stageOrder.filter((phase) => idle.some((row) => row.phase === phase)), all: idle.length > 0 && idle.length === boarding.length };
}

/** 承诺选择器的预填和下面那行提示（5.15 节“随火车、承诺”）：没分配的上车承接为 0 才预填。options 是能选的发车班次号。 */
export function promiseHint(trial: Data | undefined, idle: number, options: string[], prefill: boolean) {
  const train: string | undefined = trial?.train;
  const suggested = prefill && trial?.feasible && !idle && train && options.includes(train) ? train : '';
  const next = train && options.find((option) => option > train);
  const hint = !train ? '' : train === OUTSIDE ? `算出来${OUTSIDE}` : idle ? `最早 ${train}；还有任务没分配，要自己选承诺班次`
    : `预计赶得上 ${train}${next ? `；想多留几天就承诺 ${next}` : ''}`;
  return { suggested, hint };
}

/** 试算结论的离封版定侧（7.6 节“试算结论怎么定侧”）：请求里已确认的行按 key ?? id 对返回的那条取 to，侧取请求的 side，
 *  没写的取同池旧行的侧，再取池默认侧；没在请求里、没删掉的已确认上车承接取 /board 的 forecast.to、side。对着返回的 train 那一班算；
 *  算出来的最小值和 margin 对不上的不写侧。 */
export interface TrialSeal { request: Data[]; saved?: Data[]; removed?: string[]; pools?: Data[]; trains?: Data[]; workdays?: readonly string[] }
export function trialCloud(trial: Data, { request, saved = [], removed = [], pools = [], trains = [], workdays = [] }: TrialSeal): boolean {
  const sent = new Set(request.map((row) => row.key ?? row.id));
  const table: SealRow[] = request.filter((row) => row.confirmed).map((row) => {
    const spot = trial.assignments?.find((entry: Data) => (entry.key ?? entry.id) === (row.key ?? row.id));
    const old = saved.find((entry) => entry.id && entry.id === row.id && entry.poolId === row.pool);
    return { side: row.side ?? old?.side ?? pools.find((pool) => pool.id === row.pool)?.side, to: spot?.to, confirmed: true, phase: row.phase };
  });
  table.push(...sealRows(saved.filter((row) => !sent.has(row.id) && !removed.includes(row.id))));
  const gap = sealGap(table, trains.find((train) => train.train === trial.train), workdays);
  return !!gap && gap.n === trial.margin && gap.cloud;
}

/** 接纳框、分配抽屉的结果块（5.15 节）：变了的池各一格，下一行，再下面做完那一句。capacity 是 /capacity?train=…（这一班的每天还剩）。
 *  预计、预计延期用预计写法，依据不完整取这次试算（trialIdle），不取已保存的需求；seal 给了的按截止侧写离封版。 */
export function trialBlock(response: Data | undefined, rows: Data[], capacity: Data | undefined,
  { verb, committed, pools, seal, withTrain = true }: { verb: string; committed?: string; pools?: Data[]; seal?: TrialSeal; withTrain?: boolean }) {
  const trial = response?.result ?? response?.trial;
  if (!response || !trial) return undefined;
  const impact = response.ifAccepted ?? response.impact;
  const train = impact?.trains?.find((row: Data) => row.train === trial.train) ?? impact?.trains?.[0];
  const window = capacity?.windows?.find((row: Data) => row.train === train?.train);
  const dates: string[] = window?.days ?? [];
  const placed = (row: Data) => trial.assignments?.find((entry: Data) => (entry.key ?? entry.id) === (row.key ?? row.id));
  const cells: { label: string; before: number; after: number; tone: string; note: string; tip: string }[] = (train?.pools ?? []).filter((pool: Data) => pool.remaining[0] !== pool.remaining[1]).map((pool: Data, index: number) => {
    const before = capacity?.days?.filter((row: Data) => dates.includes(row.date)).map((row: Data) => row.pools[pool.pool]?.remaining ?? 0) ?? [];
    const taken = dates.map((date) => rows.filter((row) => row.confirmed && row.pool === pool.pool).reduce((sum, row) => {
      const spot = placed(row);
      return spot && spot.from <= date && date <= spot.to ? sum + (row.people ?? 1) * (row.pct ?? 100) / 100 : sum;
    }, 0));
    const after = before.map((n: number, i: number) => Math.round((n - taken[i]) * 10) / 10);
    let note = '';
    if (pool.people[0] === pool.people[1]) {
      const busy = dates.filter((_, i) => taken[i] > 0);
      if (busy.length) note = `${daySpan(busy[0], busy.at(-1))}占 ${people(Math.max(...taken))} 人`;
    } else {
      const last = after.findLastIndex((n: number) => n === pool.people[1]);
      const runs: { from: string; to: string; value: number }[] = [];
      for (let i = last + 1; i < after.length; i++) {
        if (runs.at(-1)?.value === after[i]) runs.at(-1)!.to = dates[i];
        else runs.push({ from: dates[i], to: dates[i], value: after[i] });
      }
      note = runs.map((run, i) => i === runs.length - 1 ? `${day(run.from)}起 ${people(run.value)} 人` : `${daySpan(run.from, run.to)} ${people(run.value)} 人`).join('，');
    }
    return { label: index === 0 ? `${verb} ${train.train} ${pool.name}还可安排` : `${pool.name}还可安排`, before: pool.people[0], after: pool.people[1],
      tone: pool.people[1] < 0 ? 'bad' : pool.people[1] === 0 ? 'warn' : '', note, tip: `余量 ${people(pool.remaining[0])} → ${people(pool.remaining[1])} 人天` };
  });
  const idle = trialIdle(rows, pools ?? seal?.pools);
  const late = (to?: string) => !!committed && !!to && (to === OUTSIDE || to > committed);
  const words = forecastWords({ committed, train: trial.train, delayed: late(trial.train), incomplete: idle.count > 0, unassigned: idle.count, phases: idle.phases });
  const estimate = (to?: string) => !to ? '预计排不上' : to === OUTSIDE ? OUTSIDE : `${idle.count ? '最早' : '预计'} ${to}`;
  const gap = trial.train && trial.train !== OUTSIDE && trial.margin != null
    ? sealText({ n: trial.margin, cloud: seal ? trialCloud(trial, seal) : false }) : undefined;
  // 随火车、上车承接全是意向的（7.6 节“全是意向”，原型 v11-intent.html 的 only）：顶上写琥珀“还没排定　还没有已确认的上车承接”，
  // 不另挂“依据不完整：还有 N 条承接没分配”——下面“N 段都是意向”的提示块已经说了
  const intentsOnly = withTrain && idle.all && trial.feasible && !trial.finish;
  const done = trial.feasible && trial.finish
    ? { text: `${day(trial.finish)}做完 · ${estimate(trial.train)}${gap ? ` · ${gap.text}` : ''}`, warn: trial.train && trial.margin === 0 ? '晚一天就赶不上' : '' }
    : { text: intentsOnly ? '还没有已分配的任务' : trial.feasible ? '还没有分配的任务，不占人' : (trial.problems ?? []).map((entry: Data) => readable(entry.message)).join('；'), warn: '' };
  // 抽屉顶上固定的那条（5.15 节“结果”，D-164）：试算　预计 27.03　3 月 15 日做完 · 离封版 0 个工作日：晚一天就赶不上。
  const head = trial.feasible && trial.finish ? { estimate: estimate(trial.train), rest: `${day(trial.finish)}做完${gap ? ` · ${gap.text}` : ''}`, warn: done.warn, tone: '' }
    : { estimate: intentsOnly ? '还没排完' : '', rest: done.text, warn: '', tone: intentsOnly ? 'warn' : '' };
  return { cells, done, head, bad: !trial.feasible,
    incomplete: idle.count && !intentsOnly ? `还有 ${idle.count} 个任务没分配` : '',
    delay: words.delay, idle: idle.count,
    train: trial.train as string | undefined, variants: ((response.variants ?? []) as Data[]).map((row) => `${row.label}：${day(row.finish)}做完，${estimate(row.train)}`) };
}

/** 抽屉顶上的试算结论（5.15 节，D-164）：改了任何一格、新的试算还没回来时写灰字“正在重算……”。 */
export function trialHead(block: ReturnType<typeof trialBlock>, pending: boolean) {
  if (pending || !block) return { pending: true, estimate: '', rest: '正在重算……', warn: '', bad: false, tone: '', text: '正在重算……' };
  const { estimate, rest, warn, tone } = block.head;
  return { pending: false, estimate, rest, warn, bad: block.bad, tone, text: `算出来　${estimate ? `${estimate}　` : ''}${rest}${warn ? `：${warn}` : ''}` };
}

/** 排序会“本周要处理”（5.6 节，D-164）：变更、超载（只看当前班的窗口，一个池一行，个人超载一个人一行）、预计延期。 */
export function queueWork({ changes = [], items, capacity }: { changes?: Data[]; items: Data[]; capacity?: Data }) {
  const rows: { key: string; kind: string; tone: Tone; text: string; href?: string; link?: string }[] = [];
  if (changes.length) rows.push({ key: 'changes', kind: '变更', tone: '', text: changes.map((row) => `${row.name} ${row.from} → ${row.to || '—'}`).join('；') });
  const window = capacity?.windows?.[0];
  const days: string[] = window?.days ?? [];
  const inside: Data[] = (capacity?.overloads ?? []).filter((row: Data) => days.includes(row.date));
  const owner = new Map<string, string>(items.flatMap((item) => (item.assignments ?? []).map((row: Data) => [row.id, item.name] as [string, string])));
  // 涉及的需求：那几天超载里占着的承接所属的需求；并行任务不是承接，不列。
  const involved = (list: Data[]) => { const names = [...new Set(list.flatMap((row) => row.assignments ?? []).map((id: string) => owner.get(id)).filter(Boolean))];
    return names.length ? `，涉及${names.join('、')}` : ''; };
  const text = (span: { from: string; to: string; shortage: number }) => `${daySpan(span.from, span.to)}${span.from === span.to ? '' : '每天'}超出 ${people(span.shortage)} 人的工作量`;
  const to = (pool: string, person?: string) => `#people?${new URLSearchParams({ ...window ? { train: window.train } : {}, pool, ...person ? { person } : {} })}`;
  for (const pool of [...new Set(inside.filter((row) => !row.person).map((row) => row.pool as string))]) {
    const list = inside.filter((row) => !row.person && row.pool === pool);
    const spans = shortageSpans(list as Shortage[], days);
    rows.push({ key: `pool:${pool}`, kind: '超出', tone: 'bad', text: onDays(spans[0].name, spans.map(text).join('、')) + involved(list), href: to(pool), link: '看各组人手 →' });
  }
  for (const person of [...new Set(inside.filter((row) => row.person).map((row) => row.person as string))]) {
    const list = inside.filter((row) => row.person === person);
    const spans = shortageSpans(list.map((row) => ({ date: row.date, shortage: row.shortage, pool: person, poolName: row.personName ?? person })), days);
    rows.push({ key: `person:${person}`, kind: '超出', tone: 'bad', text: onDays(spans[0].name, spans.map((span) => `${daySpan(span.from, span.to)}每天超出 ${people(span.shortage * 100)}%`).join('、')) + involved(list), href: to(list[0].pool, person), link: '看各组人手 →' });
  }
  const delayed = items.filter((item) => reach(item, { trains: capacity?.trains, today: capacity?.asOf?.today }).kind === 'late');
  if (delayed.length) rows.push({ key: 'delayed', kind: '预计赶不上', tone: 'bad', text: delayed.map(delayLine).join('；') });
  return rows;
}

/** 排序会排队的一行（5.6 节）：下一行各段的估计，试算那格两行。trains 是发车的班次号，按先后。 */
export function queueRow(row: Data, item: Data | undefined, trains: string[] = []) {
  const parts = (item?.assignments ?? []).filter((entry: Data) => entry.phase !== '配合测试' && entry.people && entry.personDays)
    .map((entry: Data) => `${entry.phase} ${entry.people} 人 × ${people(entry.personDays / entry.people)} 天`);
  const sub = [item?.proposer, parts.join('，') || (item?.totalPersonDays != null ? `估 ${people(item.totalPersonDays)} 人天` : '')].filter(Boolean).join(' · ');
  const all = (item?.assignments ?? []).length;
  let trial: { text: string; tone: '' | 'warn' | 'bad'; sub: string };
  if (row.waitingPool?.length && row.waitingPool.length >= all) trial = { text: '还没定哪个组接', tone: 'warn', sub: '确认排期时选组' };
  else if (row.trial?.feasible && row.trial.finish) {
    const next = trains[trains.indexOf(row.trial.train) + 1];
    trial = { text: `上 ${row.trial.train ?? '不随火车'} · ${day(row.trial.finish)}完成`, tone: '',
      sub: row.trial.train && row.trial.margin === 0 ? `没有余量：晚一天开工就到 ${next ?? '下一班'}` : row.waitingPool?.length ? '还有段没定哪个组接' : '' };
  } else if (row.trial) trial = { text: '排不下', tone: 'bad', sub: readable((row.trial.problems ?? [])[0]?.message ?? '') };
  else trial = { text: '没填任务', tone: '', sub: '' };
  return { sub, trial };
}

/** 合并安排一样的人的名字：开发 1、开发 2、开发 3 → 开发 1～3。 */
export function mergeNames(names: string[]): string {
  const parts = names.map((name) => name.match(/^(.*?)(\d+)$/));
  const consecutive = parts.every((m, i) => m && m[1] === parts[0]![1] && (i === 0 || Number(m[2]) === Number(parts[i - 1]![2]) + 1));
  return names.length > 1 && consecutive ? `${names[0]}～${parts.at(-1)![2]}` : names.join('、');
}

/** 时间条一段点开看来源时取哪些：persons 是这一段的人（合成一行的几个人），srcs 是这一段的占用；
 *  loose 是不分到人的那几行（whole 整池按人数的承接，unassigned 承接里没指定人的部分）。请假那段没有占用，不给。 */
export interface SegmentPick { persons?: string[]; srcs: string[]; loose?: 'whole' | 'unassigned'; dates?: string[] }
/** parts：条上的字按块分开，试算标记是单独一块（mark），不靠在字里找“（试算）”（复检 6 第 2 条）；text 是各块连起来。 */
export type BarPart = { text: string; mark?: boolean };
export interface PersonBar { from: number; span: number; text: string; cut: boolean; over: boolean; tip: string; pick?: SegmentPick; trial?: boolean; parts?: BarPart[] }

/** 人力页（5.17 节第二版，D-159、D-160、D-161）。capacity 是 /capacity?…&level=person，load 是 /capacity/load，label 是窗口的叫法（如“27.03 窗口”），
 *  seal 是选中那一班的封版日（按日子看的不传），workdays 是窗口里的工作日（今天以前的日子取每天的快照，days 里没有的就是没有记录，D-160）。
 *  全量测试日（D-161）：超载照算；还剩几人、排满、最紧的日子不算；柱图照实画；一天能算的都没有时测试不写人数。 */
/** 人力页每天一根柱子（D-163）：画已占，高度 = 1 − 还剩 ÷ 那天的满额。那天有没有人也看那天的满额（快照里还没建的池不算人），不看窗口里最大的满额。
 *  ok 绿色填已占；full 那天有人、还剩 0，琥珀；over 还剩 < 0，淡红加红线；none 那天这一类没有人，只画浅底。 */
export function barCell(n: number, cap: number, name: string) {
  const state = n < 0 ? 'over' : cap <= 0 ? 'none' : n === 0 ? 'full' : 'ok';
  return { n, state, h: state === 'ok' ? Math.min(100, Math.max(0, (1 - n / cap) * 100)) : 0,
    help: `${name}每天可投入 ${people(cap)} 人，已占 ${people(round(cap - n))} 人，${n < 0 ? `超出 ${people(-n)} 人的工作量` : `还可安排 ${people(n)} 人`}` };
}

/** 柱格上写的数：满额 0、已占 0 的日子写“—”（5.30 节，原为灰色“0”）。 */
export const cellText = (cell: { n: number; state: string }) => cell.state === 'none' && cell.n === 0 ? '—' : people(cell.n);

/** 池展开里人多时（5.17 节“大池、长窗口”）：先露超载的人和前 limit 行，其余收起，“还有 N 人”按人数算（合成一行的几个人照人数，承接一行算 1）。 */
export function foldLines<T extends { over: boolean; count?: number }>(lines: readonly T[], all = false, limit = 8) {
  const shown = all ? [...lines] : lines.filter((line, i) => line.over || i < limit);
  const hidden = lines.filter((line) => !shown.includes(line)).reduce((n, line) => n + (line.count ?? 1), 0);
  return { shown, hidden, more: hidden ? `还有 ${hidden} 人 ▾` : '' };
}

/** 柱格区的一格：行的 key（类别 cat:开发，池是池编号）和第几列。 */
export type CellAt = { key: string; i: number };
type CellRows = readonly { key: string; cells: readonly unknown[] }[];
const has = (rows: CellRows, at?: CellAt) => !!at && rows.some((row) => row.key === at.key && row.cells[at.i] != null);

/** 默认选中（5.17 节）：展开的池有超载的，选中它第一个超载的日子；从个人超载过来的（带人）不选；地址带了日子的选那一天。 */
export function defaultCell(rows: readonly { key: string; values: readonly (number | null)[] }[], open?: string, { person, date, dates = [] }: { person?: string; date?: string; dates?: readonly string[] } = {}): CellAt | undefined {
  const row = open && !person ? rows.find((line) => line.key === open) : undefined;
  if (!row) return undefined;
  if (date) { const i = dates.indexOf(date); return i >= 0 && row.values[i] != null ? { key: row.key, i } : undefined; }
  const i = row.values.findIndex((n) => n !== null && n < 0);
  return i >= 0 ? { key: row.key, i } : undefined;
}

/** Tab 进柱格区落在哪一格：选中的格；没有的落在第一行第一格有柱子的格（前面没记录的跳过）。 */
export function tabCell(rows: CellRows, selected?: CellAt): CellAt | undefined {
  if (has(rows, selected)) return selected;
  for (const row of rows) { const i = row.cells.findIndex((cell) => cell != null); if (i >= 0) return { key: row.key, i }; }
  return undefined;
}

/** 方向键在柱格区里走：←→ 换日子、↑↓ 换行，跳过没画柱子的格，到边不动。 */
export function moveCell(rows: CellRows, at: CellAt, key: string): CellAt {
  const r = rows.findIndex((row) => row.key === at.key);
  if (r < 0) return at;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const step = key === 'ArrowLeft' ? -1 : 1;
    for (let i = at.i + step; i >= 0 && i < rows[r].cells.length; i += step) if (rows[r].cells[i] != null) return { key: at.key, i };
    return at;
  }
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const step = key === 'ArrowUp' ? -1 : 1;
    for (let j = r + step; j >= 0 && j < rows.length; j += step) if (rows[j].cells[at.i] != null) return { key: rows[j].key, i: at.i };
  }
  return at;
}

export function peopleView(capacity: Data, load: Data | undefined, items: Data[], label: string, today: string, seal?: string, workdays?: readonly string[]) {
  const byDate = new Map<string, Data>((capacity.days as Data[]).filter((row) => Object.keys(row.pools ?? {}).length).map((row) => [row.date, row]));
  const dates: string[] = workdays?.length ? [...workdays] : [...byDate.keys()];
  // 每一列那天的数：undefined 是没有记录（工具上线以前），周末、节假日不在列里。
  const rec = dates.map((date) => byDate.get(date));
  const known = (i: number) => !!rec[i];
  const days = rec.filter(Boolean) as Data[];
  const pools: Data[] = capacity.pools.filter((pool: Data) => !pool.pending);
  const series = (id: string) => rec.map((row) => row?.pools[id] ? row.pools[id].remaining as number : null);
  const name = (id: string) => capacity.people.find((row: Data) => row.id === id)?.name ?? '';
  const person = (id: string) => capacity.people.find((row: Data) => row.id === id);
  const train = !!seal;
  const all = dates.map((_, i) => i).filter(known);
  const before = all.filter((i) => dates[i] < today);
  const after = all.filter((i) => dates[i] >= today);
  const past = !after.length;   // 以前的班，或按日子只有今天以前的日子
  const none = !all.length;     // 整段没有记录
  // 空和零（5.30、7.18 节）：zero 是 GET /capacity 顶层这一段的；将来的日子没有池不写“那时工具里还没有数据”（W-32）。
  const zero: Data = capacity.zero ?? {};
  const noCap = new Set<string>(zero.noCapacity ?? []);
  const upcoming = dates.some((date) => date >= today);
  const empty = upcoming && (zero.kind === 'no-pools' || zero.kind === 'pending-only');
  const caps = (id: string) => rec.map((row) => row?.pools[id]?.capacity ?? 0);
  // 全量测试那几天按未确认的全量测试人天算的（7.20 节，C-23）：days[].pools 里带 unconfirmedFullTest 的。
  const flagged = (ids: string[], i: number) => ids.some((id) => rec[i]?.pools[id]?.unconfirmedFullTest);

  // 全量测试日：窗口里各班的 fullTestDays（按班次看只有窗口开头前一班的）。
  const fullTests = (capacity.trains ?? []).filter((row: Data) => row.depart !== false)
    .map((row: Data) => ({ train: row.train as string, days: (row.fullTestDays ?? []).filter((date: string) => byDate.has(date) && dates.includes(date)) as string[] }))
    .filter((row: Data) => row.days.length) as { train: string; days: string[] }[];
  const skipped = new Set(fullTests.flatMap((row) => row.days));
  const counted = (category: string, at = all) => at.filter((i) => category !== '测试' || !skipped.has(dates[i]));
  const lowest = (values: (number | null)[], at: number[]) => { const list = at.map((i) => values[i]).filter((n): n is number => n !== null); return list.length ? round(Math.min(...list)) : null; };
  const minimum = (pool: Data, at = all) => lowest(series(pool.id), counted(pool.category, at));
  const sum = (ids: string[], key: 'remaining' | 'capacity') => rec.map((row) => row ? round(ids.reduce((n, id) => n + (row.pools[id]?.[key] ?? 0), 0)) : null);
  const ofCategory = (category: string) => pools.filter((pool) => pool.category === category).map((pool) => pool.id);
  const categoryMinimum = (category: string, at = all) => lowest(categoryLeft(capacity, category, dates), at);
  const fullNames = fullTests.map((row) => row.train).join('、');
  const skipTip = fullTests.length ? `不算 ${fullTests.map((row) => daySpan(row.days[0], row.days.at(-1))).join('、')}的全量测试` : '';
  const skipAll = `这几天都是 ${fullNames} 的全量测试，不算`;

  // 池的顺序：有超载或还剩 0 的排这一类最前，其余按池管理里的顺序。
  const overloads = ((capacity.overloads ?? []) as Shortage[]).filter((row) => !row.person);
  const overDays = (pool: Data) => series(pool.id).filter((n) => n !== null && n < 0).length;
  const tight = (pool: Data) => overDays(pool) > 0 || !noCap.has(pool.id) && (minimum(pool) ?? 1) <= 0;
  // 有超载的在前，再是还剩 0 的（原型 v2-people.html 以前的 27.03：接入组、开发甲组）。
  const ordered = (category: string) => { const list = pools.filter((pool) => pool.category === category);
    return [...list.filter((pool) => overDays(pool) > 0), ...list.filter((pool) => tight(pool) && !(overDays(pool) > 0)), ...list.filter((pool) => !tight(pool))]; };

  /** 今天起的结论句三种：有池超载；没有超载、有池某天还剩 0；都没有。 */
  const ahead = (at: number[]): Part[] => {
    const span = shortageSpans(overloads, at.map((i) => dates[i]))[0];
    if (span) return [{ text: `${span.name}最紧：` }, { text: `${daySpan(span.from, span.to)}${span.from === span.to ? '' : '每天'}超载 ${people(span.shortage)} 人`, tone: 'bad' }];
    // 满额 0 的日子不算排满（5.30 节：“没有产能”不算排满）。
    const full = categories.flatMap(ordered).map((pool) => {
      const values = series(pool.id); const cap = caps(pool.id); const list = counted(pool.category, at).filter((i) => cap[i] > 0);
      const first = list.findIndex((i) => values[i] === 0);
      if (first < 0) return undefined;
      let last = first;
      while (last + 1 < list.length && list[last + 1] === list[last] + 1 && values[list[last + 1]] === 0) last++;
      return { pool, from: dates[list[first]], to: dates[list[last]] };
    }).find(Boolean);
    if (full) return [{ text: `${full.pool.name}最紧：` }, { text: `${daySpan(full.from, full.to)}一个人都空不出来`, tone: 'warn' }];
    if (noCap.size) return [{ text: '没有池超载，也没有排满的日子' }];
    return [{ text: '人手够：没有池超载，也没有排满的日子' }];
  };
  /** 今天以前的结论句（过去时）：{池}超载 N 天，最多 N 人；有 N 天排满；都没有。 */
  const behind = (at: number[], enough: string): Part[] => {
    const on = new Set(at.map((i) => dates[i]));
    const worst = pools.map((pool) => {
      const rows = overloads.filter((row) => (row.pool ?? row.poolId) === pool.id && on.has(row.date));
      return { pool, days: new Set(rows.map((row) => row.date)).size, most: Math.max(0, ...rows.map((row) => row.shortage)) };
    }).filter((row) => row.days).sort((a, b) => b.days - a.days)[0];
    if (worst) return [{ text: worst.pool.name }, { text: `超载 ${worst.days} 天，最多 ${people(worst.most)} 人`, tone: 'bad' }];
    const full = at.filter((i) => pools.some((pool) => counted(pool.category, [i]).length && (series(pool.id)[i] ?? 1) <= 0)).length;
    if (full) return [{ text: `有 ${full} 天排满`, tone: 'warn' }];
    return [{ text: enough }];
  };
  /** {时段}每天至少还剩 SE N、开发 N、测试 N 人；测试一天能算的都没有时不写人数。 */
  const leftLine = (prefix: string, at: number[]) => {
    const list = categories.map((category) => ({ category, value: categoryMinimum(category, at) }));
    const shown = list.filter((row) => row.value !== null).map((row) => `${row.category} ${people(row.value)}`).join('、');
    const gone = list.filter((row) => row.value === null).map((row) => `；${row.category}${skipAll}。`).join('');
    return `${prefix}每天至少还剩 ${shown} 人${gone || '。'}`;
  };
  // 负载一句：这段时间开发用了 N%，测试 N%（按类别把池的已占、产能相加，待确认池不算）。
  const used = (category: string) => {
    const rows = (load?.pools ?? []).filter((row: Data) => pools.some((pool) => pool.id === row.id && pool.category === category));
    const capacitySum = rows.reduce((n: number, row: Data) => n + row.capacity, 0);
    return `${people(capacitySum ? rows.reduce((n: number, row: Data) => n + row.occupied, 0) / capacitySum * 100 : 0)}%`;
  };
  const loadLine = `这段时间开发用了 ${used('开发')}，测试 ${used('测试')}。`;

  let verdict: Part[]; let summary: string; let earlier: Part[] | undefined;
  // 空和零的结论（5.30 节）按这个先后取第一个：没有池、只有待确认池、缺一类，然后才是超载、排满、没有产能、人手够。
  const missing: string[] = zero.kind === 'missing' ? zero.missing ?? [] : [];
  // “照常算”只说有产能的那几类：一类的池全都没有产能（如只有一个空开发池）的不算照常（5.30 节，1.1.0 页面复查）
  const present = categories.filter((category) => !missing.includes(category) && pools.some((pool) => pool.category === category && !noCap.has(pool.id)));
  const idleNames = pools.filter((pool) => noCap.has(pool.id)).map((pool) => pool.name as string);
  if (empty && zero.kind === 'no-pools') { verdict = [{ text: '还没有池' }]; summary = '建池或导入人员表以后，这里才画每天还剩几人。现在没有池，不说哪天剩几人。'; }
  else if (empty) { verdict = [{ text: '还没有开发池、测试池' }]; summary = '待确认池不算产能。建开发池、测试池或导入人员表以后才算。'; }
  else if (none) { verdict = [{ text: train ? '这一班的日子里没有记录，那时工具里还没有数据。' : '这几天没有记录，那时工具里还没有数据。' }]; summary = ''; }
  else if (!past && missing.length) {
    verdict = [{ text: `还没有${missing.join('池、')}池`, tone: 'warn' }];
    summary = `${present.length ? `${present.join('、')}照常算；` : ''}${missing.join('、')}先空着。建${missing.join('池、')}池或导入人员表以后才算。`;
    if (idleNames.length) summary += `${idleNames.join('、')}没有产能：还没有人，也没有填人数档；加人或填人数档以后才算。`;
  }
  else if (past) { verdict = behind(all, train ? '人手够：这一班的日子里没有池超载' : '人手够：这几天没有池超载'); summary = loadLine; }
  else if (dates.some((date) => date < today)) {
    // 窗口跨今天：已过去一句，今天起一句（D-160）。
    earlier = before.length ? [{ text: `已过去（有记录的 ${before.length} 个工作日）：` }, ...behind(before, '没有池超载'), { text: '。' }]
      : [{ text: '已过去的日子没有记录，那时工具里还没有数据。' }];
    verdict = [{ text: '今天起，' }, ...ahead(after)];
    summary = leftLine('今天起', after);
  } else { verdict = ahead(after); summary = leftLine(label, after); }
  // 没有产能（5.30 节，W-60）：结论下一行写那几个池为什么不算；没有产能但已经有占用的照算超载，下一行写缺口是真的。
  if (!past && !none && !missing.length && verdict.at(-1)?.text === '没有池超载，也没有排满的日子' && idleNames.length) {
    summary = `${idleNames.join('、')}没有产能：还没有人，也没有填人数档。它不算排满，也不算人手够；加人或填人数档以后才算。`;
  }
  const span = !past && !none && !missing.length ? shortageSpans(overloads, after.map((i) => dates[i]))[0] : undefined;
  if (span && (zero.zeroCapacity ?? []).includes(span.pool)) {
    const ids = new Set<string>(overloads.filter((row) => (row.pool ?? row.poolId) === span.pool).flatMap((row) => (row as Data).assignments ?? []));
    const hit = items.flatMap((item) => (item.assignments ?? []).filter((row: Data) => ids.has(row.id)).map((row: Data) => ({ item, row })));
    const what = [...new Set(hit.map(({ item, row }) => `${item.name}的${row.phase}`))].join('、') || '需求';
    const names = [...new Set(hit.map(({ item }) => item.name))].join('、') || '需求';
    summary = `${span.name}没有产能，但已经分了${what}：缺口是真的，照算超载。加人、填人数档，或把${names}换到别的池。`;
  }
  // 柱图下的过去时短写法（班次页以前的班的人力一行，D-160）：{池}超载 N 天、有 N 天排满、没有池超载。
  const brief: Part[] = none ? [] : behind(all, '没有池超载').map((part) => ({ ...part, text: part.text.replace(/，最多.*$/, '') }));

  const head = dates.map((date, i) => `${slash(date)}${date === today ? ' 今天' : i === dates.length - 1 && date === seal ? ' 封版' : ''}`);
  const gone = dates.map((date) => date < today);
  // 柱图的行：类别一行，有超载的池在它那一类下面“其中{池}”一行；展开的池图里本来没有的，插在这一类最后（5.17 节“池展开”，D-164）。
  const chartFor = (open?: string) => categories.flatMap((category) => {
    const ids = ofCategory(category);
    const full = (list: string[]) => Math.max(0, ...sum(list, 'capacity').filter((n): n is number => n !== null));
    const row = { key: `cat:${category}`, id: category as string, pool: false, name: category as string, values: sum(ids, 'remaining'), full: full(ids), caps: sum(ids, 'capacity'), gap: '' };
    const shown = pools.filter((pool) => pool.category === category && overDays(pool) > 0);
    const extra = pools.find((pool) => pool.id === open && pool.category === category && !shown.includes(pool) && !noCap.has(pool.id));
    const under = [...shown, ...extra ? [extra] : []]
      .map((pool) => ({ key: pool.id as string, id: pool.id as string, pool: true, name: `其中${pool.name}`, values: series(pool.id), full: full([pool.id]), caps: sum([pool.id], 'capacity'), gap: '' }));
    // 没有产能的池整行写一句（5.30 节），不画柱子。
    const blank = pools.filter((pool) => pool.category === category && noCap.has(pool.id))
      .map((pool) => ({ key: pool.id as string, id: pool.id as string, pool: true, name: `其中${pool.name}`, values: dates.map(() => null), full: 0, caps: [] as (number | null)[],
        gap: '没有产能（还没有人，也没有人数档）' }));
    return [row, ...under, ...blank].map(({ caps, ...line }) => {
      const marks = line.pool ? [line.id] : ids;
      return { ...line, tail: `每天可投入 ${people(line.full)} 人`,
        cells: line.values.map((n, i) => n === null ? null : { ...barCell(n, caps[i] ?? 0, `${day(dates[i])} ${line.name.replace('其中', '')}`), mark: flagged(marks, i) }) };
    });
  });
  const chart = chartFor();

  /** 点一格看那天怎么算（5.17 节，D-164）：算式、类别下一行各池的数、下一天那句。数取那天的 pools 和 sources。 */
  const formula = (key: string, i: number) => {
    const row = rec[i];
    if (!row) return undefined;
    const date = dates[i];
    const left = (n: number): Part => n < 0 ? { text: `超载 ${people(-n)} 人`, tone: 'bad' } : { text: `还剩 ${people(n)} 人` };
    if (key.startsWith('cat:')) {
      const category = key.slice(4);
      const list = pools.filter((pool) => pool.category === category && row.pools[pool.id]);
      const full = round(list.reduce((n, pool) => n + row.pools[pool.id].capacity, 0));
      const rest = round(list.reduce((n, pool) => n + row.pools[pool.id].remaining, 0));
      const lead = `${day(date)} · ${category}　满额 ${people(full)} − 已占 ${people(round(full - rest))} ＝ `;
      return { lead, result: left(rest), text: lead + left(rest).text, next: '',
        pools: list.map((pool) => ({ id: pool.id as string, name: pool.name as string, value: row.pools[pool.id].remaining as number })) };
    }
    const pool = pools.find((entry) => entry.id === key);
    const at = row.pools[key];
    if (!pool || !at) return undefined;
    // 减项按那天 sources 的顺序；同一条需求合成一项，放在第一次出现的位置；没有需求的（全量测试）按来源各列一项。
    const terms = new Map<string, { name: string; n: number }>();
    for (const source of (row.sources?.[key] ?? []) as Data[]) {
      if (!source.amount) continue;
      const id = source.itemId ? `item:${source.itemId}` : `src:${source.id}`;
      const term = terms.get(id) ?? { name: source.itemId ? itemOf(source.name) : source.name, n: 0 };
      term.n += source.amount / 100;
      terms.set(id, term);
    }
    const lead = `${day(date)} · ${pool.name}　满额 ${people(at.capacity)}${terms.size ? [...terms.values()].map((term) => ` − ${term.name} ${people(round(term.n))}`).join('') : '，这天没人占'} ＝ `;
    // 下一天那句：下一个工作日的还剩不一样才写；按 itemId 比做完、开始，换段不算，没有 itemId 的不算。
    const next = rec[i + 1]?.pools[key];
    let line = '';
    if (next && round(next.remaining) !== round(at.remaining)) {
      const ids = (day: Data) => new Map<string, string>(((day.sources?.[key] ?? []) as Data[]).filter((source) => source.amount && source.itemId).map((source) => [source.itemId, itemOf(source.name)]));
      const now = ids(row); const then = ids(rec[i + 1]!);
      const done = [...now].filter(([id]) => !then.has(id)).map(([, name]) => name);
      const start = [...then].filter(([id]) => !now.has(id)).map(([, name]) => name);
      line = `${done.length ? `${done.join('、')} ${day(date)}做完，` : ''}${start.length ? `${start.join('、')} ${day(dates[i + 1])}开始，` : ''}${day(dates[i + 1])}起还剩 ${people(next.remaining)} 人。`;
    }
    return { lead, result: left(at.remaining), text: lead + left(at.remaining).text, next: line, pools: undefined };
  };
  const first = all[0] === undefined ? undefined : dates[all[0]];
  const chartNote = (first && first > dates[0] ? `${day(first)}以前没有记录。` : '')
    + fullTests.map((row) => `${daySpan(row.days[0], row.days.at(-1))}是 ${row.train} 的全量测试，测试全员在测。`).join('');

  const table = categories.map((category) => {
    const total = capacity.categories[category] ?? {};
    const least = categoryMinimum(category);
    return { category, tip: `产能 ${people(total.capacity)} · 已占 ${people(total.occupied)} · 剩余 ${people(total.remaining)} 人天${least === null ? '' : ` · 每天至少还剩 ${people(least)} 人`}`,
      pools: ordered(category).map((pool) => {
        const totals = capacity.poolTotals[pool.id] ?? {};
        const values = series(pool.id);
        const value = minimum(pool);
        const on = counted(category).filter((i) => values[i] === value).map((i) => dates[i]);
        const members = capacity.people.filter((row: Data) => row.poolId === pool.id).length;
        const overdue = Math.max(0, ...days.map((row) => row.pools[pool.id]?.overdue ?? 0));
        const over = overDays(pool);
        const intents = past ? [] : items.filter((item) => item.decision === '已接纳' && !ended.includes(item.status)
          && (item.assignments ?? []).some((row: Data) => !row.confirmed && row.poolId === pool.id)).map((item) => `${item.name} 意向`);
        // 没有产能的池写“没有产能”（5.30 节）；测试池全量测试那几天按未确认的人天算的标出来（7.20 节）。
        const noCapacity = noCap.has(pool.id);
        return { id: pool.id, name: pool.name, sub: `${poolSource(pool, members)} · 组长 ${name(pool.leader) || '未定'}`, value, idle: noCapacity, mark: totals.unconfirmedFullTest ? UNCONFIRMED : '',
          tight: noCapacity ? '—' : value === null ? '' : totals.occupied ? slashSpan(on[0], on.at(-1)!) : '都空着', over: over ? `${over} 天` : '', byCount: pool.source === '按人数', intents,
          overdue: overdue ? `含 ${overdue} 条超期未完成，余量可能偏多` : '', skip: category === '测试' ? value === null ? skipAll : skipTip : '',
          tip: `每天产能 ${people(days[0]?.pools[pool.id]?.capacity)} 人 · 产能 ${people(totals.capacity)} · 已占 ${people(totals.occupied)} · 剩余 ${people(totals.remaining)} 人天` };
      }) };
  });
  // 默认展开：有超载或还剩 0 的池里，表里排第一个的。
  const open = table.flatMap((group) => group.pools).find((row) => row.over || (row.value !== null && row.value <= 0))?.id;

  // 待确认池：一个一行，“{类别}（待确认池）有 N 条意向等认领：{需求}的{阶段}”。以前的班不放（D-160）。
  const rows = items.flatMap((item) => (item.assignments ?? []).map((row: Data) => ({ item, row })));
  const pending = past ? [] : categories.flatMap((category) => {
    const waiting = rows.filter(({ item, row }) => !ended.includes(item.status)
      && capacity.pools.some((pool: Data) => pool.pending && pool.category === category && pool.id === row.poolId));
    if (!waiting.length) return [];
    const named = [...new Map(waiting.map(({ item }) => [item.id, item])).values()]
      .map((item) => `${item.name}的${waiting.filter((entry) => entry.item === item).map(({ row }) => row.phase).join('、')}`);
    return [`${category}（待确认池）有 ${waiting.length} 条意向等认领：${named.join('；')}。`];
  });

  const loadRows = (load?.pools ?? []).filter((row: Data) => row.load !== null && pools.some((pool) => pool.id === row.id));
  type LoadRow = { name: string; load: string; amount: string; faint?: boolean; id?: string };
  const busy: LoadRow[] = loadRows.filter((row: Data) => row.occupied > 0).sort((a: Data, b: Data) => b.load - a.load)
    .map((row: Data) => ({ id: row.id, name: row.name, load: `${people(row.load * 100)}%`, amount: `${people(row.occupied / 100)} / ${people(row.capacity / 100)} 人天` }));
  const idle = loadRows.filter((row: Data) => !row.occupied).map((row: Data) => row.name);
  const overPeople: LoadRow[] = (load?.people ?? []).filter((row: Data) => row.overloadDays.length).sort((a: Data, b: Data) => b.overloadDays.length - a.overloadDays.length || b.load - a.load)
    .map((row: Data) => ({ name: row.name, load: `${people(row.load * 100)}%`, amount: `超载 ${row.overloadDays.length} 天` }));
  const soon = past ? [] : [...(load?.pools ?? []), ...(load?.people ?? [])].filter((row: Data) => row.soon).map((row: Data) => row.name);
  const loads = { rows: [...busy, ...idle.length ? [{ name: idle.join('、'), load: '0%', amount: '', faint: true } as LoadRow] : []], people: overPeople,
    soon: soon.length ? `未来 10 个工作日会超载：${soon.join('、')}` : '' };

  // 时间条：按成员的池一人一行，连续几天占用一样的合成一条，安排一样的人合成一行；没指定人的承接、按人数的池一条承接一行。
  // 以前的日子按每天的快照画（persons 的 occ 对 sources 的名称）；以前的班不写“到 3/10”这类按现在预计的行尾。
  const assignments = new Map<string, Data>(items.flatMap((item) => (item.assignments ?? []).map((row: Data) => [row.id, row] as [string, Data])));
  const share = (row?: Data) => row ? `${(row.people ?? 1) > 1 ? `${row.people} 人 × ` : ''}${row.pct}%${row.forced ? ' · 超额安排' : ''}` : '';
  const sourcesOf = (poolId: string) => days.flatMap((row) => row.sources?.[poolId] ?? []) as Data[];
  // 勾了“显示试算”，试算的占用在时间条上也标“试算”（D-162）。
  const trialIds = new Set<string>((capacity.trialOccupations ?? []).map((row: Data) => row.id));
  const trialMark = (poolId: string, src: string) => trialIds.has(sourcesOf(poolId).find((entry) => entry.id === src)?.itemId) ? '（试算）' : '';
  const looseLines = (poolId: string, whole: boolean) => {
    const ids = [...new Set(sourcesOf(poolId).filter((entry) => whole ? entry.amount : entry.unassigned > 0).map((entry) => entry.id as string))];
    const named = (id: string) => sourcesOf(poolId).find((entry) => entry.id === id)?.name ?? id;
    // 同一条需求在池里有两条整池承接（如开发、配合测试）时，行名带上阶段，免得两行同名。
    const twice = (id: string) => ids.filter((other) => itemOf(named(other)) === itemOf(named(id))).length > 1;
    return ids.map((id) => {
      const segments: PersonBar[] = [];
      const source = sourcesOf(poolId).find((entry) => entry.id === id);
      const text = share(assignments.get(id)) || `${people((source?.amount ?? 0) / 100)} 人`;
      rec.forEach((row, i) => {
        const entry = (row?.sources?.[poolId] ?? []).find((line: Data) => line.id === id);
        if (!(whole ? entry?.amount : entry?.unassigned > 0)) return;
        const over = false;   // 整池的承接不分到人，超载只在“每天还剩”那一行标红（原型 v2-people.html）
        const last = segments.at(-1);
        if (last && last.over === over && last.from + last.span === i) { last.span++; return; }
        const next = !!last && last.from + last.span === i;
        const parts: BarPart[] = next ? [] : [...trialMark(poolId, id) ? [{ text: trialMark(poolId, id), mark: true }] : [], { text }];
        segments.push({ from: i, span: 1, text: parts.map((part) => part.text).join(''), parts, cut: false, over, tip: `${itemOf(source?.name ?? id)}${trialMark(poolId, id)} · ${text}`, pick: { srcs: [id], loose: whole ? 'whole' : 'unassigned' } });
      });
      const end = segments.at(-1);
      const to = past ? undefined : assignments.get(id)?.forecast?.to ?? (end ? dates[end.from + end.span - 1] : undefined);
      if (end && to && to > dates.at(-1)!) end.cut = true;
      return { name: twice(id) ? `${itemOf(named(id))} ${assignments.get(id)?.phase ?? ''}`.trim() : itemOf(named(id)), segments, tail: to ? `到 ${slash(to)}` : '', over: segments.some((bar) => bar.over) };
    });
  };
  // 点开一段只算这一段覆盖的日子（复检 3 第 2 条）：同一条占用被并行事项切成几段时，各段各算各的。
  const bars = (poolId: string) => lineBars(poolId).map((line) => ({ ...line,
    segments: line.segments.map((bar) => ({ ...bar, pick: bar.pick && { ...bar.pick, dates: dates.slice(bar.from, bar.from + bar.span) },
      // 整段都是试算的，用试算的样式（白底、深蓝虚线框，复检 3 第 5 条）。
      ...bar.pick?.srcs.every((src) => trialMark(poolId, src)) ? { trial: true } : {} })) }));
  const lineBars = (poolId: string) => {
    if (capacity.pools.find((pool: Data) => pool.id === poolId)?.source === '按人数') return looseLines(poolId, true);
    const lines: { name: string; person: string; segments: PersonBar[]; tail: string; over: boolean; sign: string }[] = capacity.people.filter((row: Data) => row.poolId === poolId).map((member: Data) => {
      const sources = (src: string) => sourcesOf(poolId).find((entry) => entry.id === src)?.name ?? src;
      const keyOf = (row?: Data) => { const line = row?.persons?.[member.id]; return line?.unavailable ? 'away' : (line?.occ ?? []).map((entry: Data) => `${entry.src}:${entry.pct}`).join('|'); };
      const used = new Set(days.flatMap((row) => (row.persons?.[member.id]?.occ ?? []).map((entry: Data) => itemOf(sources(entry.src)))));
      const segments: PersonBar[] = [];
      rec.forEach((row, i) => {
        const key = keyOf(row);
        if (!key) return;
        const last = segments.at(-1) as (PersonBar & { key?: string }) | undefined;
        if (last && last.key === key && last.from + last.span === i) { last.span++; return; }
        const occ: Data[] = row!.persons[member.id]?.occ ?? [];
        // 一段只放一个试算标记（复检 7）。全是试算：只有一条，标记跟在名称后面；两条以上，标记放最前，名称用“、”连起来。
        // 正式占用和试算混在一段（复检 8）：正式的在前，用“｜”隔开，再写“（试算）”和试算的名称；放不下照常从尾部截断。
        const piece = (entry: Data): BarPart[] => {
          const full = sources(entry.src); const phase = full.split(' · ')[1] ?? '';
          const rest = used.size === occ.length && segments.length === 0 && days.every((d) => !keyOf(d) || keyOf(d) === key) ? ` · ${entry.pct}%` : phase ? ` ${phase}` : '';
          return [{ text: itemOf(full) }, ...rest ? [{ text: rest }] : []];
        };
        const joined = (list: Data[]) => list.flatMap((entry, n): BarPart[] => [...n ? [{ text: '、' }] : [], ...piece(entry)]);
        const formal = occ.filter((entry) => !trialMark(poolId, entry.src));
        const trialOcc = occ.filter((entry) => trialMark(poolId, entry.src));
        const mark: BarPart = { text: '（试算）', mark: true };
        const parts: BarPart[] = key === 'away' ? [{ text: '请假' }]
          : !trialOcc.length ? joined(formal)
          : formal.length ? [...joined(formal), { text: '｜' }, mark, ...joined(trialOcc)]
          : trialOcc.length === 1 ? (([name, ...rest]) => [name, mark, ...rest])(piece(trialOcc[0]))
          : [mark, ...joined(trialOcc)];
        const text = parts.map((part) => part.text).join('');
        // 悬停和按钮名逐条列全：每条试算各带自己的标记。
        const full = key === 'away' ? text : [...formal, ...trialOcc].map((entry) => { const name = sources(entry.src); const phase = name.split(' · ')[1] ?? '';
          const rest = used.size === occ.length && segments.length === 0 && days.every((d) => !keyOf(d) || keyOf(d) === key) ? ` · ${entry.pct}%` : phase ? ` ${phase}` : '';
          return `${itemOf(name)}${trialMark(poolId, entry.src)}${rest}`; }).join('、');
        const pct = occ.reduce((n, entry) => n + entry.pct, 0);
        segments.push(Object.assign({ from: i, span: 1, text, parts, cut: false, over: pct > (member.pct ?? 100), tip: `${member.name} · ${full}${pct > 100 ? ` · ${pct}%` : ''}`,
          pick: key === 'away' ? undefined : { persons: [member.id as string], srcs: occ.map((entry) => entry.src as string) } }, { key }));
      });
      const end = segments.at(-1);
      const tail: string[] = [];
      if (end && end.from + end.span < dates.length) tail.push(`${slash(dates[end.from + end.span])} 起空`);
      else if (end && !past) {
        const to = (days.at(-1)!.persons?.[member.id]?.occ ?? []).map((entry: Data) => assignments.get(entry.src)?.forecast?.to).filter(Boolean).sort().at(-1);
        if (to && to > dates.at(-1)!) { tail.push(`到 ${slash(to)}`); end.cut = true; }
      }
      if ((member.pct ?? 100) < 100) tail.push(`只投入 ${member.pct}%`);
      const clean = segments.map(({ from, span, text, parts, cut, over, tip, pick }) => ({ from, span, text, parts, cut, over, tip, pick }));
      return { name: member.name, person: member.id as string, segments: clean, tail: tail.join('，'), over: clean.some((bar) => bar.over),
        sign: JSON.stringify([clean.map(({ tip, pick, ...rest }) => ({ ...rest, srcs: pick?.srcs, tip: tip.split(' · ').slice(1).join() })), tail]) };
    });
    type Line = (typeof lines)[number];
    const merged: Line[][] = [];
    for (const line of lines) {
      const group = merged.find((entry) => entry[0].sign === line.sign && entry.at(-1) === lines[lines.indexOf(line) - 1]);
      if (group) group.push(line); else merged.push([line]);
    }
    // 合成一行的几个人，点开一段列每个人的那一份。
    // 悬停那句写合成以后的名字（“开发 1～3 · 大需求 A · 100%”），不只写第一个人。
    return [...merged.map((group) => { const name = mergeNames(group.map((line: Line) => line.name));
      return { name, count: group.length, tail: group[0].tail, over: group[0].over, segments: group[0].segments.map((bar) => ({ ...bar,
        tip: group.length > 1 ? `${name}${bar.tip.slice(group[0].name.length)}` : bar.tip,
        pick: bar.pick && { ...bar.pick, persons: group.map((line: Line) => line.person) } })) }; }),
      ...looseLines(poolId, false)];
  };

  // 点开一个池：变化点、容量条（人天在悬停）、每天还剩、意向、按人数的池和硬派的那句（原班次详情每个池那一段）。
  const detail = (poolId: string) => {
    const pool: Data = pools.find((row) => row.id === poolId) ?? {};
    const values = series(poolId);
    const value = minimum(pool);
    const totals = capacity.poolTotals[poolId] ?? { capacity: 0, occupied: 0, remaining: 0 };
    const at = counted(pool.category);
    // 以前的班从第一天有记录起写；往后看的从最紧的那天以后写。
    const last = past || value === null ? -1 : at.findLast((i) => values[i] === value) ?? -1;
    const runs: { from: string; to: string; value: number }[] = [];
    for (let i = last + 1; i < values.length; i++) {
      const n = values[i];
      if (n === null) continue;
      if (runs.at(-1)?.value === n) runs.at(-1)!.to = dates[i];
      else runs.push({ from: dates[i], to: dates[i], value: n });
    }
    const verb = pool.category === 'SE' ? (row: Data) => `${row.name} 设计做完` : pool.category === '测试'
      ? (row: Data) => `${row.name} 测完${row.item}` : (row: Data) => `${row.name} 忙完${row.item}`;
    const freed = (from: string) => past ? '' : (capacity.freeSoon ?? []).filter((row: Data) => row.from === from && person(row.id)?.poolId === poolId).map(verb).join('、');
    const loose = days.some((row) => (row.sources?.[poolId] ?? []).some((entry: Data) => entry.unassigned > 0));
    const change = !totals.occupied && !loose ? seal && !past ? '到封版前都空着' : '这段日子都空着'
      : runs.map((run, i) => !past && i === runs.length - 1 && run.to === dates.at(-1)
        ? `${day(run.from)}起 ${people(run.value)} 人${freed(run.from) ? `：${freed(run.from)}` : ''}` : `${daySpan(run.from, run.to)} ${people(run.value)} 人`).join('，');
    // 容量条：按事务合并，人天从多到少，最多四段，多的合成“其他”。
    // 勾了“显示试算”，capacity 是叠加后的数，trialOccupations 列出试算的编号，那几段标“试算”。
    const trials = new Set<string>((capacity.trialOccupations ?? []).map((row: Data) => row.id));
    const parts = new Map<string, { name: string; personDays: number; phases: Map<string, number>; ids: Set<string>; trial?: boolean }>();
    for (const source of sourcesOf(poolId)) {
      const key = source.itemId ?? source.name;
      const part = parts.get(key) ?? { name: itemOf(source.name), personDays: 0, phases: new Map(), ids: new Set<string>(), trial: trials.has(source.itemId) };
      const phase = source.name.split(' · ')[1] ?? '';
      part.personDays += source.amount / 100;
      part.phases.set(phase, (part.phases.get(phase) ?? 0) + source.amount / 100);
      part.ids.add(source.id);
      parts.set(key, part);
    }
    const sorted = [...parts.values()].filter((part) => part.personDays > 0).sort((a, b) => b.personDays - a.personDays);
    const shown = sorted.length <= 4 ? sorted : [...sorted.slice(0, 3), { name: sorted.slice(3).some((part) => part.trial) ? '其他（含试算）' : '其他', personDays: sorted.slice(3).reduce((n, part) => n + part.personDays, 0), phases: new Map(), trial: false,
      ids: new Set(sorted.slice(3).flatMap((part) => [...part.ids])) }];
    const bar = { total: totals.capacity, remaining: totals.remaining, tip: `已占 ${people(totals.occupied)} / 共 ${people(totals.capacity)} · ${totals.remaining < 0 ? `超 ${people(-totals.remaining)}` : `空 ${people(totals.remaining)}`} 人天`,
      parts: shown.map((part) => ({ name: part.name, personDays: round(part.personDays), ids: [...part.ids], trial: !!part.trial,
        tip: `${part.name}${part.trial ? '（试算）' : ''}：${people(part.personDays)} 人天${part.phases.size > 1 ? `（${[...part.phases].map(([phase, n]) => `${phase} ${people(n)}`).join('，')}）` : ''}` })) };
    const forced = [...new Set(sourcesOf(poolId).map((entry) => entry.id as string))]
      .map((id) => ({ id, row: assignments.get(id), item: items.find((entry) => (entry.assignments ?? []).some((row: Data) => row.id === id)) }))
      .filter(({ row }) => row?.forced).map(({ row, item }) => `${spaced(item?.name ?? '')}是${row!.forcedBy}超额安排的${row!.forceReason ? `，原因“${row!.forceReason}”` : ''}。`);
    const note = (pool.source === '按人数' ? '按人数算的组没有指定的人：一个任务一行。' : '') + forced.join('') + (past ? '人的时间条按每天的快照画。' : '');
    const intents = past ? [] : rows.filter(({ item, row }) => item.decision === '已接纳' && !ended.includes(item.status) && !row.confirmed && row.poolId === poolId)
      .map(({ item, row }) => ({ tag: `${item.name} 等分配`, href: href(item.id),
        text: `${[row.people && `${row.people} 人`, row.personDays && `${people(row.personDays)} 人天`].filter(Boolean).join('、') || '人数和人天没写'}，${row.ownerName ?? (name(pool.leader) || '组长')}还没分配，不占人。` }));
    return { change, bar, note, intents, counts: values, lines: bars(poolId) };
  };
  const marked = dates.filter((_, i) => flagged(ofCategory('测试'), i));
  const spans = fullTests.map((row) => row.days.filter((date) => marked.includes(date))).filter((list) => list.length).map((list) => daySpan(list[0], list.at(-1)));
  const unconfirmed = spans.length ? `${spans.join('、')}测试的可安排人手、超出情况${UNCONFIRMED}。` : '';
  return { verdict, earlier, lead: verdict[0]?.text ?? '', bad: verdict.find((part) => part.tone === 'bad')?.text ?? '', summary, head, gone, chart, chartFor, formula, chartNote,
    table, open, pending, loads, bars, detail, dates, past, none: none || empty, empty, unconfirmed, brief, rec, use: { dev: used('开发'), test: used('测试') } };
}

/** 以前的班的窗口（D-160）：上一个发车的班封版日的下一个工作日～这一班封版日，第一班从起排日起；不从今天截。workdays 是日历的全部工作日。 */
export function pastWindow(trains: Data[], code: string, workdays: readonly string[], scheduleFrom: string) {
  const list = trains.filter((train) => train.depart && !train.problem);
  const index = list.findIndex((train) => train.train === code);
  if (index < 0) return undefined;
  const to: string = list[index].seal;
  const after: string = index ? list[index - 1].seal : '';
  const days = workdays.filter((date) => (index ? date > after : date >= scheduleFrom) && date <= to);
  return { from: days[0] ?? to, to, days, head: `${daySpan(days[0] ?? to, to)} · 已过去，数取每天的快照` };
}

/** 长期超载一块（D-162，F-49）：右上的统计范围，下面一个一行，按超载天数排。longTerm 是 GET /capacity/load 的 longTerm。 */
export function longTermBlock(longTerm: Data | undefined) {
  if (!longTerm) return undefined;
  const range = `最近 ${longTerm.windowDays} 个工作日${longTerm.observedDays >= longTerm.windowDays ? '' : ` · 已有记录 ${longTerm.observedDays} 天`}`;
  const rows = [...(longTerm.people ?? []).map((row: Data) => ({ ...row, kind: '人' })), ...(longTerm.pools ?? []).map((row: Data) => ({ ...row, kind: '池' }))]
    .sort((a, b) => b.days - a.days).map((row) => ({ name: row.name as string, kind: row.kind as string, days: `超载 ${row.days} 天` }));
  return { range, rows, empty: rows.length ? '' : `没有经常排多的人和组（超出不少于 ${longTerm.minDays} 天才算）。` };
}

/** 班次页以前的班的人力一行（D-160）：这一班的日子里：{池}超载 N 天 · 开发用了 N%、测试 N% · 看 {班次} 的人力 →。view 是 peopleView 的结果。 */
export function pastPeopleLine(view: { none: boolean; brief: Part[]; use: { dev: string; test: string } }, train: string): { parts: Part[]; link: string } {
  return view.none ? { parts: [{ text: '这一班的日子里没有记录，那时工具里还没有数据。' }], link: '' }
    : { parts: [{ text: '这一班的日子里：' }, ...view.brief, { text: ` · 开发用了 ${view.use.dev}、测试 ${view.use.test}` }], link: `看 ${train} 的人力 →` };
}

type SourceHit = { date: string; id: string; name: string; itemId?: string; amount: number; key?: string; who?: string };
/** 把每天的占用按事务合成来源抽屉的行：人天相加，几个阶段写在括号里；sources 是这一行的来源对象和它在这几天里的最后一天。 */
function sourceRows(hits: SourceHit[], capacity: Data) {
  type Row = { name: string; itemId?: string; trial: boolean; personDays: number; days: string[]; phases: Map<string, number>; sources: Map<string, { id: string; phase: string; last: string }> };
  const trials = new Set<string>((capacity.trialOccupations ?? []).map((row: Data) => row.id));
  const rows = new Map<string, Row>();
  for (const hit of hits) {
    if (!hit.amount) continue;
    const key = hit.key ?? hit.itemId ?? hit.id;
    const entry = rows.get(key) ?? { name: `${hit.who ? `${hit.who} · ` : ''}${itemOf(hit.name)}`, itemId: hit.itemId, trial: !!hit.itemId && trials.has(hit.itemId), personDays: 0, days: [] as string[], phases: new Map(), sources: new Map() };
    const phase = hit.itemId ? hit.name.split(' · ')[1] ?? '' : '';
    entry.personDays = round(entry.personDays + hit.amount / 100);
    entry.phases.set(phase, round((entry.phases.get(phase) ?? 0) + hit.amount / 100));
    entry.sources.set(hit.id, { id: hit.id, phase, last: hit.date });
    if (!entry.days.includes(hit.date)) entry.days.push(hit.date);
    rows.set(key, entry);
  }
  return [...rows.values()].sort((a, b) => b.personDays - a.personDays).map(({ phases, sources, ...row }) => ({ ...row, sources: [...sources.values()],
    name: phases.size > 1 ? `${row.name}（${[...phases].map(([phase, n]) => `${phase} ${people(n)}`).join('、')}）` : `${row.name}${[...phases.keys()][0] ? ` · ${[...phases.keys()][0]}` : ''}` }));
}

/** 一个池在窗口里那几天的占用，给“来源”抽屉（D-162）：一条需求一行（同容量条按事务合并，几个阶段写在括号里），人天按选的日子相加。
 *  only 是只看的承接编号（容量条的一段），date 是只看那一天。勾了“显示试算”传叠加后的 capacity，试算那几行 trial 为真。 */
export function poolSources(capacity: Data, poolId: string, { only, date }: { only?: readonly string[]; date?: string } = {}) {
  const hits = (capacity.days as Data[]).filter((row) => !date || row.date === date).flatMap((row) => (row.sources?.[poolId] ?? [] as Data[])
    .filter((source: Data) => !only || only.includes(source.id))
    .map((source: Data): SourceHit => ({ date: String(row.date), id: source.id, name: String(source.name), itemId: source.itemId, amount: source.amount })));
  return sourceRows(hits, capacity);
}

/** 时间条一段的来源（D-162）：只列这一段的人、这几条占用在当前窗口里的部分，一人一条占用一行（名称前带人名）。
 *  按人数的池、承接里没指定人的部分，列那条承接在窗口里的整池或没指定人的人天。 */
export function segmentSources(capacity: Data, poolId: string, pick: SegmentPick) {
  const named = (row: Data, src: string) => (row.sources?.[poolId] ?? []).find((source: Data) => source.id === src) as Data | undefined;
  const names = new Map<string, string>((capacity.people ?? []).map((row: Data) => [row.id, row.name]));
  const hits = (capacity.days as Data[]).filter((row) => !pick.dates || pick.dates.includes(row.date)).flatMap((row): SourceHit[] => {
    if (pick.loose) return pick.srcs.flatMap((src) => { const source = named(row, src);
      return source ? [{ date: String(row.date), id: src, name: String(source.name), itemId: source.itemId, amount: pick.loose === 'whole' ? source.amount : source.unassigned }] : []; });
    return (pick.persons ?? []).flatMap((person) => (row.persons?.[person]?.occ ?? [] as Data[])
      .filter((occ: Data) => occ.poolId === poolId && pick.srcs.includes(occ.src))
      .map((occ: Data) => { const source = named(row, occ.src);
        const who = names.get(person) ?? person.replace(/^姓名:/, '');
        return { date: String(row.date), id: occ.src, name: String(source?.name ?? occ.src), itemId: source?.itemId, amount: occ.pct, key: `${person}|${source?.itemId ?? occ.src}`,
          who: pick.persons!.length > 1 ? who : undefined }; }));
  });
  return sourceRows(hits, capacity);
}

/** 班次参数里全量测试、开发修问题各用到哪几个字段（D-162，复检第 1 条）。 */
const paramFields: Record<string, string[]> = { 全量测试: ['fullTestPersonDays', 'fullTestDays', 'fullTestShares'], 开发修问题: ['devFixPersonDays', 'devFixShares'] };

/** 这条写入动没动过这个来源对象（D-162）：
 *  承接——目标是这条承接，或写入内容的承接里带它的编号；新建承接的 item.create、item.accept 按需求对；
 *  试算——保存这次试算的 trial.save；其余（并行占用的 parallel.upsert、请假借调的 leave.upsert……）——目标是这一条的写入。
 *  不带编号的写入（改剩余天数等）不算。全量测试、开发修问题按字段对，见 paramWrite。 */
function touches(entry: Data, source: { id: string; itemId?: string }, trial: boolean): boolean {
  const { id, itemId } = source;
  if (trial) return entry.kind === 'trial.save' && entry.payload?.trialId === itemId;
  if (!itemId) return entry.target?.id === id && entry.target?.type !== 'item';
  if (entry.target?.type === 'assignment') return entry.target.id === id;
  if (['item.create', 'item.accept'].includes(entry.kind) && entry.target?.id === itemId) return true;
  const listed = (value: unknown): boolean => Array.isArray(value) ? value.some(listed) : !!value && typeof value === 'object' && (value as Data).id === id;
  return listed(entry.payload?.assignments);
}

/** 写入的写法：“第 N 条写入”，导入的带批次和行号“第 N 条写入（第 M 次导入 · 表!行）”。 */
const writeText = (entry: Data) =>
  `第 ${entry.seq} 条写入${entry.importId ? `（第 ${entry.importId} 次导入${entry.importRow ? ` · ${entry.importRow}` : ''}）` : entry.kind === 'trial.save' ? '（保存试算）' : ''}`;

/** 全量测试、开发修问题“来自哪一条写入”：用到的字段里那天有值的，各取最后一次设它的写入，再取最新的一条；都没设过（全用默认值）写“内置日历配置”。
 *  until 给了（今天以前）按 train.param 的 payload 算到那天结束；没给（今天起）有 GET /calendar 的班就用它逐字段的 sources，两边结果一样。 */
/** 这条写入把字段设成了有值：null、空串、空对象 {}（设置页清空分摊写的）都算清空（复检 4 第 1 条）。两条路共用。 */
export const setsField = (entry: Data, field: string) => {
  const value = (entry.payload?.[field] as unknown[] | undefined)?.[1];
  return value != null && value !== '' && !(typeof value === 'object' && !Array.isArray(value) && !Object.keys(value as object).length);
};
function paramWrite(train: string, label: string, changes: Data[], until?: string, calendarTrain?: Data): string {
  const fields = paramFields[label];
  if (!until && calendarTrain) {
    // 字段“有值”看写入有没有设过它：日历 sources 记的最后一条写入把它清空了，就算默认；params 里代入的默认值也不算。
    const setBy = (field: string, source: Data) => { const entry = changes.find((row) => row.seq === source.seq);
      return !entry || setsField(entry, field); };
    const set = fields.map((field) => [field, calendarTrain.sources?.[field]] as const).filter(([field, source]) => source && setBy(field, source)).map(([, source]) => source) as Data[];
    return set.length ? writeText(set.reduce((a, b) => b.seq > a.seq ? b : a)) : '内置日历配置';
  }
  const latest = fields.map((field) => [...changes].reverse().find((row) => row.kind === 'train.param' && row.target?.id === train
    && (!until || String(row.at).slice(0, 10) <= until) && Object.hasOwn(row.payload ?? {}, field)))
    .filter((row, i) => row && setsField(row, fields[i])) as Data[];
  return latest.length ? writeText(latest.reduce((a, b) => b.seq > a.seq ? b : a)) : '内置日历配置';
}

/** 一个来源对象“来自哪一条写入”：until 给了（今天以前的日子）取那天结束以前最后一条动过它的写入，没给取最新的；对不上的回空串，不猜。
 *  changes 是 GET /changes 的 entries，calendar 是 GET /calendar 的 trains（今天起的班次参数用）。 */
export function sourceWrite(source: { id: string; itemId?: string; trial?: boolean }, changes: Data[] = [], until?: string, calendar?: Data[]): string {
  const shared = !source.itemId && source.id.match(/^(.+)-(全量测试|开发修问题)$/);
  if (shared) return paramWrite(shared[1], shared[2], changes, until, calendar?.find((row) => row.train === shared[1]));
  const entry = [...changes].reverse().find((row) => (!until || String(row.at).slice(0, 10) <= until) && touches(row, source, !!source.trial));
  return entry ? writeText(entry) : '';
}

/** 来源一行的“来自哪一条写入”：每个来源对象按它在这几天里的最后一天取（今天以前的按那天，今天起的取最新）；
 *  几个写入一样的写一次，不一样的按阶段分开写；对不上的不写。 */
export function sourceWrites(row: { itemId?: string; trial?: boolean; sources: readonly { id: string; phase: string; last: string }[] }, changes: Data[], today: string, calendar?: Data[]): string {
  const found = row.sources.map((a) => ({ phase: a.phase, write: sourceWrite({ id: a.id, itemId: row.itemId, trial: row.trial }, changes, a.last < today ? a.last : undefined, calendar) })).filter((a) => a.write);
  if (!found.length) return '';
  if (found.length === row.sources.length && new Set(found.map((a) => a.write)).size === 1) return found[0].write;
  return found.map((a) => `${a.phase}：${a.write}`).join('；');
}

/** 选身份框的候选（5.10 节）：按姓名或工号就地筛，按池分组，不占池的放最后。 */
export function identityGroups(list: Data[], query: string) {
  const q = query.trim().toLowerCase();
  const groups = new Map<string, Data[]>();
  for (const person of list) {
    if (q && ![person.name, person.empNo].some((value) => String(value ?? '').toLowerCase().includes(q))) continue;
    const name = person.poolName || person.group || '还没分组';
    groups.set(name, [...groups.get(name) ?? [], person]);
  }
  return [...groups].map(([name, rows]) => ({ name, rows })).sort((a, b) => Number(a.name === '还没分组') - Number(b.name === '还没分组'));
}

/** 看板列内的顺序（5.14 节）：先按承诺班次，再按预计做完；没有承诺班次（不随火车）、没有预计的排在后面。 */
export function boardOrder(a: Data, b: Data): number {
  const key = (value?: string | null) => value || '\uffff';
  return key(a.committedTrain).localeCompare(key(b.committedTrain)) || key(a.finish).localeCompare(key(b.finish));
}

/** 浏览器 Tab 能停的元素（复检 5 第 1 条）：tabIndex ≥ 0（原生的 a[href]、button、input、select、textarea、summary 都是 0），
 *  没禁用，不是隐藏输入，画出来了，也不在收起的 details 里（收起的 details 只有它的 summary 能停）。 */
export function isTabStop(element: { tabIndex: number; disabled?: boolean; type?: string; rendered: boolean; folded: boolean }): boolean {
  return element.tabIndex >= 0 && !element.disabled && element.type !== 'hidden' && element.rendered && !element.folded;
}
/** 侧栏开着时 Tab 绕圈（复检 4 第 3 条）：at 是焦点在侧栏可聚焦元素里的位置（-1 是侧栏本身或侧栏外），
 *  返回要跳到的位置；不用拦（在中间正常走）返回 undefined。 */
export function wrapFocus(at: number, count: number, back: boolean): number | undefined {
  if (!count) return -1;
  if (at < 0) return back ? count - 1 : 0;
  if (back && at === 0) return count - 1;
  if (!back && at === count - 1) return 0;
  return undefined;
}

/** 提需求、改需求卡的表（5.14 节，D-164）：按紧急程度定露哪些项；改需求卡时“更多”里有一项有旧值，“更多”就展开。 */
const moreFields = ['expectedRelease', 'earliestStart', 'dependency', 'dependencyReady', 'note'];
export function cardForm(urgency: string, item?: Data) {
  const fixed = urgency === '固定日期';
  return { fixed, reason: urgency === '紧急' || fixed, reasonHint: fixed ? '为什么必须在这天上线' : '为什么急',
    more: `最早可开工、依赖和就绪日期、备注${fixed ? '' : '、期望上线日'}`,
    open: moreFields.some((key) => !(fixed && key === 'expectedRelease') && item?.[key] != null && item[key] !== '') };
}

/** 提交带哪些：藏着的理由不带（PATCH 只改带了的字段，原来的理由照旧留着）；期望上线日不管在哪都带。 */
export function cardBody(values: Data, urgency: string): Data {
  const { urgencyReason, ...rest } = values;
  return { ...rest, urgency, ...cardForm(urgency).reason ? { urgencyReason } : {} };
}

/** 接口回的校验错误落在哪一项：展开它、滚过去。 */
export function cardErrorField(message: string): string | undefined {
  const keys: [string, RegExp][] = [['expectedRelease', /期望上线|expectedRelease/], ['earliestStart', /最早|earliestStart/], ['dependencyReady', /就绪|dependencyReady/],
    ['urgencyReason', /理由/], ['totalPersonDays', /总工作量/], ['name', /名称/], ['dependency', /依赖|dependency/], ['note', /备注|note/]];
  return keys.find(([, pattern]) => pattern.test(message))?.[0];
}
export const cardMoreField = (field?: string) => !!field && moreFields.includes(field);

/** 需求看板的筛选和地址互转（5.14 节“回看板”）：marked=预计延期 从首页来、接口按它筛；flagged=1 是“只看有标记的”，两个分开。 */
export type BoardFilters = { pool: string; owner: string; train: string; marked: string; flagged: boolean; extras: boolean; ended: boolean; q: string };
export function boardFilters(query: string): BoardFilters {
  const p = new URLSearchParams(query);
  return { pool: p.get('pool') ?? '', owner: p.get('owner') ?? '', train: p.get('train') ?? '', marked: p.get('marked') ?? '',
    flagged: p.get('flagged') === '1', extras: p.get('extras') === '1', ended: p.get('ended') === '1', q: p.get('q') ?? '' };
}
export function boardQuery(filters: BoardFilters): string {
  return new URLSearchParams(Object.entries(filters).filter(([, value]) => value).map(([key, value]) => [key, value === true ? '1' : String(value)])).toString();
}
/** 卡片留不留：搜索、只看有标记的；承诺班次只留承诺是这一班的（/board?train= 回的是承诺或预计本班的并集）。 */
export const boardMatch = (item: Data, filters: BoardFilters, marked: boolean) =>
  (!filters.q || item.name.includes(filters.q) || item.id.includes(filters.q)) && (!filters.flagged || marked)
  && (!filters.train || item.committedTrain === filters.train);
