// 第二版页面上要写的字和数。只放纯函数，测试直接引。

type Data = Record<string, any>;

/** 角色和等级页每一行：角色、显示的等级。顺序同接口。 */
export function roleLevelRows(roleLevels: Record<string, number>): { role: string; level: number; text: string }[] {
  return Object.entries(roleLevels).map(([role, level]) => ({ role, level, text: `${level} 级` }));
}

export type { Data };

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
  for (const span of spans) span.text = `${span.name} ${daySpan(span.from, span.to)}超载 ${people(span.shortage)} 人`;
  return spans;
}

export interface TrainColumn { label: string; value: number | null; tone: '' | 'zero' | 'neg'; note: string; bad: boolean; tip?: string }
/** 首页当前班次卡：卡外一行、三栏的数和每栏下面那句（5.2 节）。 */
export function trainCard(window: Data, pools: Data[], overloads: Shortage[], seal?: string) {
  const columns: TrainColumn[] = categories.map((category) => {
    const value = window.categories[category]?.people ?? null;
    const ids = new Set(pools.filter((pool) => pool.category === category && !pool.pending).map((pool) => pool.id));
    const span = shortageSpans(overloads.filter((row) => ids.has(row.pool ?? row.poolId ?? '')), window.days)[0];
    const note = span ? span.text : value == null ? '没有可比较的工作日' : value > 0 ? '到封版前每天都有'
      : value === 0 ? '有的日子一个都不剩' : `有的日子缺 ${people(-value)} 人`;
    return { label: `${category}还剩`.replace('SE还', 'SE 还'), value, tone: value == null ? '' : value < 0 ? 'neg' : value === 0 ? 'zero' : '', note, bad: !!span,
      tip: span && `${people(value)} 是${chineseCount[ids.size] ?? ids.size}个${category}池加起来的。${span.name}自己不够，别的池的人不能顶。` };
  });
  return { kicker: `${window.train} 班 · ${sealDay(seal)}封版 · 还有 ${window.days.length} 个工作日`, columns, link: `看 ${window.train} 每个池哪天空 →` };
}

export interface TodoRow { key: string; title: string; sub?: string; label?: string; href?: string; assign?: string }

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
    return { key, title: `${soon[0].name}未来 10 个工作日会超载`, sub: [detail && detail + stacked, ...forced].filter(Boolean).join('，'), label: '看人力', href: '#people' };
  }
  return { key, title: `${soon.length} 个池未来 10 个工作日会超载`, sub: spans.map((span) => `${span.name} ${daySpan(span.from, span.to)}`).join('；'), label: '看人力', href: '#people' };
}

/** 首页“要你处理的”有哪几行（5.11 节）。返回 undefined 表示这个人没有这一块。 */
export function todoRows({ roles, actor, pools, items, queue, load }: {
  roles: readonly string[]; actor: Data; pools: Data[]; items: Data[]; queue?: Data; load?: Data;
}): { rows: TodoRow[]; empty: string } | undefined {
  const manager = roles.includes('开发经理');
  const leader = hasRole(roles, '开发组长', 'SE 组长', '测试组长', '测试经理');
  const product = roles.includes('产品');
  if (!manager && !leader && !product && !(roles.length === 1 && roles[0] === '管理员')) return;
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
      sub: delayed.slice(0, 5).map((item) => `${item.name} 承诺 ${item.committedTrain}，预计 ${item.train ?? '排不上'}`).join('；') });
    if (load) add(overloadRow('overload', pools, load, items));
    const longTerm = load?.longTerm;
    if (longTerm && (longTerm.people.length || longTerm.pools.length)) add({ key: 'long', title: `长期超载：${longTerm.people.length} 人、${longTerm.pools.length} 个池`,
      sub: `最近 ${longTerm.windowDays} 个工作日里超载日不少于 ${longTerm.minDays} 天的人和池`, label: '看人力', href: '#people' });
  }
  if (leader) {
    const scope = pools.filter((pool) => pool.leader === actor.id || roles.includes('测试经理') && pool.category === '测试');
    const mine = (row: Data) => scope.some((pool) => pool.id === row.poolId) || roles.includes('测试经理') && !row.poolId && row.phase === '测试';
    for (const item of items) {
      if (item.decision !== '已接纳' || ended.includes(item.status)) continue;
      const seen = new Set<string>();
      for (const row of item.assignments) {
        if (row.confirmed || !mine(row) || seen.has(row.poolId ?? '')) continue;
        seen.add(row.poolId ?? '');
        const pool = scope.find((entry) => entry.id === row.poolId);
        add({ key: `assign:${item.id}:${row.poolId ?? ''}`, title: pool && !pool.pending ? `${item.name}：${pool.name}的意向等你分配` : `${item.name}：${row.phase}的意向还没定池，等你分配`,
          sub: item.withTrain && item.committedTrain ? `承诺 ${item.committedTrain}` : '不随火车', label: '分配', assign: item.id });
      }
      for (const row of item.assignments) if (row.forecast?.overdue && mine(row)) add({ key: `overdue:${row.id}`, title: `${item.name}的${row.phase}：超期`,
        sub: `计划 ${day(row.forecast.planEnd ?? row.forecast.to)}做完，${row.ownerName ?? '负责人'}还没点完成`, label: '看需求', href: `#items/${encodeURIComponent(item.id)}` });
    }
    if (load) add(overloadRow('overload', scope, load, items));
  }
  if (product) {
    const own = items.filter((item) => item.proposer === actor.name || item.proposer === actor.id);
    for (const item of own) {
      const href = `#items/${encodeURIComponent(item.id)}`;
      if (item.delayed) add({ key: `late:${item.id}`, title: `${item.name}：预计延期，承诺 ${item.committedTrain}，预计 ${item.train ?? '排不上'}`, sub: item.finish ? `预计 ${day(item.finish)}做完` : undefined, label: '看详情', href });
      for (const row of item.assignments) if (row.forecast?.overdue) add({ key: `over:${row.id}`, title: `${item.name}：${row.phase}超期`,
        sub: `计划 ${day(row.forecast.planEnd ?? row.forecast.to)}做完，还没点完成`, label: '看详情', href });
      if (item.decision === '退回') add({ key: `back:${item.id}`, title: `${item.name}：被退回`, sub: item.returnReason ?? item.reason, label: '改需求卡', href });
    }
  }
  return { rows, empty: product && !manager && !leader ? '没有。你提的需求要延期、超期或被退回时，会出现在这里。' : '没有要你处理的。' };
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

/** 我的承接一行：两行字、状态、标记、该出哪个按钮（5.18 节）。 */
export function mineRow(row: Data, items: Data[] = []) {
  const forecast = row.forecast ?? {};
  const followed = row.phase === '配合测试';
  const test = followed && items.flatMap((item) => item.assignments ?? []).find((entry: Data) => row.follows?.includes(entry.id));
  const left = row.remaining != null ? row.remaining * (row.people ?? 1) * (row.pct ?? 100) / 100 : row.personDays;
  const sub = followed
    ? `跟${spaced(test?.names?.length ? compactNames(test.names) : '测试')}测${row.itemName} · ${daySpan(forecast.from, forecast.to)} · 测试结束它就结束，不用单独点`
    : [row.poolName, row.people != null && `${row.people} 人 × ${row.pct}%`,
      row.actualStart ? `${day(row.actualStart)}开始` : '', row.actualStart ? `计划 ${day(forecast.to)}做完` : `计划 ${day(forecast.from)}开始、${day(forecast.to)}做完`,
      row.actualStart && left != null && !forecast.finished ? `还剩 ${people(left)} 人天` : ''].filter(Boolean).join(' · ');
  const pendingActual = followed && forecast.finished && row.actualPersonDays == null;
  const status = forecast.finished ? '已完成' : followed ? `${day(forecast.from)}开始` : row.actualStart ? '进行中' : '未开始';
  const tags: { text: string; tone: 'warn' | 'bad' }[] = [
    ...forecast.overdue ? [{ text: '超期', tone: 'bad' as const }] : [], ...forecast.late ? [{ text: '晚开工', tone: 'warn' as const }] : [],
    ...pendingActual ? [{ text: '待确认', tone: 'warn' as const }] : []];
  const action = pendingActual ? 'actual' : followed || forecast.finished ? undefined : row.actualStart ? 'finish' : 'start';
  return { title: `${row.itemName} · ${row.phase}`, sub, status, tone: status === '进行中' ? 'run' : '', tags, action,
    first: forecast.overdue || forecast.late || pendingActual ? 0 : 1, start: forecast.from ?? '' };
}

export function mineRows(rows: Data[], items: Data[] = []) {
  return rows.map((row) => ({ row, view: mineRow(row, items) }))
    .sort((a, b) => a.view.first - b.view.first || a.view.start.localeCompare(b.view.start));
}

/** 产品“我提的”一行：需求下一行、现在、上车两行（5.11 节）。 */
export function productRow(item: Data, rank?: number) {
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
  const now = item.decision === '待接纳' ? `排第 ${rank ?? item.queueOrder}，等接纳` : item.status;
  let board: { text: string; tone: '' | 'ok' | 'bad' | 'faint'; sub: string; warn?: boolean };
  const pendingPool = rows.length > 0 && rows.every((row) => pending(row) && /待确认/.test(row.poolName ?? ''));
  if (item.decision === '待接纳') board = { text: '接纳时定', tone: '', sub: pendingPool ? '还没定哪个组接' : '' };
  else if (!item.withTrain) board = { text: '不随火车', tone: 'faint', sub: item.finish ? `${day(item.finish)}做完` : '' };
  else if (item.delayed) board = { text: `预计 ${item.train ?? '排不上'}`, tone: 'bad', sub: `承诺 ${item.committedTrain} · 预计延期` };
  else if (item.incomplete) board = { text: `预计至少 ${item.train}`, tone: '', sub: `承诺 ${item.committedTrain} · `, warn: true };
  else if (item.train && item.train === item.committedTrain) board = { text: `✓ 能上 ${item.train}`, tone: 'ok', sub: '和承诺一致' };
  else board = { text: item.train ? `能上 ${item.train}` : '还没排到班次', tone: '', sub: item.committedTrain ? `承诺 ${item.committedTrain}` : '' };
  return { who, now, tone: statusTone(item.status), board };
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
export interface PoolView {
  id: string; name: string; source: string; value: number; change: string; mini: boolean; intents: { tag: string; text: string; href: string }[];
  bar: { tip: string; parts: { name: string; personDays: number; tip: string }[]; total: number }; rows: GridRow[]; counts: number[]; note: string;
}

const itemOf = (name: string) => name.split(' · ')[0];
const round = (value: number) => Math.round(value * 100) / 100;
const href = (id: string) => `#items/${encodeURIComponent(id)}`;

/** 产能来源：按成员 8 人、按人数 2 人 × 50%、待确认。 */
export function poolSource(pool: Data, members: number): string {
  if (pool.pending) return '待确认';
  return pool.source === '按人数' ? `按人数 ${(pool.tiers ?? []).map((tier: Data) => `${tier.people} 人 × ${tier.pct}%`).join('、')}` : `按成员 ${members} 人`;
}

/** 一段日子在窗口里的写法：盖满写空，从头开始写“到 3/8”，其余写“3/8～3/10”。 */
function windowRange(dates: string[], window: string[]): string {
  const from = dates[0]; const to = dates.at(-1)!;
  if (to === window.at(-1)) return from === window[0] ? '' : `${slash(from)} 起`;
  return from === window[0] ? `到 ${slash(to)}` : slashSpan(from, to);
}

/** 班次详情（5.2 节第二版）：结论、三块、每池一段、上车。capacity 是 /capacity?train=…&level=person，train 是 /overview 的这一班。 */
export function trainDetail(capacity: Data, train: Data, items: Data[]) {
  const window = capacity.windows.find((row: Data) => row.train === train.train) ?? capacity.windows[0];
  const dates: string[] = window.days;
  const days: Data[] = capacity.days.filter((row: Data) => dates.includes(row.date));
  const rows = items.flatMap((item) => (item.assignments ?? []).map((row: Data) => ({ item, row })));
  const byId = new Map(rows.map((entry) => [entry.row.id, entry]));
  const person = (id: string) => capacity.people.find((row: Data) => row.id === id);
  const spans = shortageSpans(capacity.overloads.filter((row: Data) => dates.includes(row.date)), dates);
  const open = (item: Data) => !ended.includes(item.status);

  const view = (pool: Data): PoolView => {
    const members = capacity.people.filter((row: Data) => row.poolId === pool.id);
    const series = days.map((row) => row.pools[pool.id]?.remaining ?? 0);
    const value = window.pools[pool.id]?.people ?? 0;
    const totals = capacity.poolTotals[pool.id] ?? { capacity: 0, occupied: 0, remaining: 0 };
    // 变化点：最后一个最紧的日子以后，每一段写一次；最后一段写“起”。
    const last = series.findLastIndex((n) => n === value);
    const runs: { from: string; to: string; value: number }[] = [];
    for (let i = last + 1; i < series.length; i++) {
      if (runs.at(-1)?.value === series[i]) runs.at(-1)!.to = dates[i];
      else runs.push({ from: dates[i], to: dates[i], value: series[i] });
    }
    const verb = pool.category === 'SE' ? (row: Data) => `${row.name} 设计做完` : pool.category === '测试'
      ? (row: Data) => `${row.name} 测完${row.item}` : (row: Data) => `${row.name} 忙完${row.item}`;
    const freed = (from: string) => (capacity.freeSoon ?? []).filter((row: Data) => row.from === from && person(row.id)?.poolId === pool.id).map(verb).join('、');
    const change = runs.map((run, i) => i === runs.length - 1 && run.to === dates.at(-1)
      ? `${day(run.from)}起 ${people(run.value)} 人${freed(run.from) ? `：${freed(run.from)}` : ''}` : `${daySpan(run.from, run.to)} ${people(run.value)} 人`).join('，');
    // 容量条：按事务合并，最多三段加“其他”。
    const parts = new Map<string, { name: string; personDays: number; phases: Map<string, number> }>();
    for (const row of days) for (const source of row.sources?.[pool.id] ?? []) {
      const key = source.itemId ?? source.name;
      const part = parts.get(key) ?? { name: itemOf(source.name), personDays: 0, phases: new Map() };
      const phase = source.name.split(' · ')[1] ?? '';
      part.personDays += source.amount / 100;
      part.phases.set(phase, (part.phases.get(phase) ?? 0) + source.amount / 100);
      parts.set(key, part);
    }
    const sorted = [...parts.values()].filter((part) => part.personDays > 0).sort((a, b) => b.personDays - a.personDays);
    const shown = sorted.length <= 4 ? sorted : [...sorted.slice(0, 3), { name: '其他', personDays: sorted.slice(3).reduce((sum, part) => sum + part.personDays, 0), phases: new Map() }];
    const bar = { total: totals.capacity, tip: `已占 ${people(totals.occupied)} / 共 ${people(totals.capacity)} · 空 ${people(totals.remaining)} 人天`,
      parts: shown.map((part) => ({ name: part.name, personDays: round(part.personDays),
        tip: `${part.name}：${people(part.personDays)} 人天${part.phases.size > 1 ? `（${[...part.phases].map(([phase, n]) => `${phase} ${people(n)}`).join('，')}）` : ''}` })) };
    // 格子：按成员一人一行；池里没分到人的占用（含按人数的池）一条一行。
    const grid: GridRow[] = [];
    if (pool.source !== '按人数') for (const member of members) {
      const seen = new Map<string, { name: string; dates: string[] }>();
      const cells = days.map((row) => {
        const line = row.persons?.[member.id];
        const occ = (line?.occ ?? []).filter((entry: Data) => entry.poolId === pool.id);
        for (const entry of occ) {
          const name = row.sources?.[pool.id]?.find((source: Data) => source.id === entry.src)?.name ?? entry.src;
          seen.set(entry.src, { name, dates: [...seen.get(entry.src)?.dates ?? [], row.date] });
        }
        const fill = occ.reduce((sum: number, entry: Data) => sum + entry.pct, 0);
        const tip = occ.map((entry: Data) => `${itemOf(seen.get(entry.src)!.name)} ${entry.pct}%`).join('、');
        return { fill: Math.min(100, fill), tip: line?.unavailable ? '不在' : tip || '空着', away: !!line?.unavailable };
      });
      const byItem = new Map<string, { phase: string; dates: string[] }[]>();
      for (const { name, dates: on } of seen.values()) byItem.set(itemOf(name), [...byItem.get(itemOf(name)) ?? [], { phase: name.split(' · ')[1] ?? '', dates: on }]);
      const tail = [...byItem].map(([item, phases]) => phases.length > 1
        ? `${item} ${phases.map(({ phase, dates: on }) => `${phase}${/^到/.test(windowRange(on, dates)) ? '' : ' '}${windowRange(on, dates)}`.trim()).join('，')}`
        : `${item}${phases[0].phase && phases[0].phase !== pool.category ? ` ${phases[0].phase}` : ''}${windowRange(phases[0].dates, dates) ? `，${windowRange(phases[0].dates, dates)}` : ''}`);
      if ((member.pct ?? 100) < 100) tail.push(`只投入 ${member.pct}%`);
      grid.push({ name: member.name, cells, tail: tail.join('；') });
    }
    const loose = new Map<string, Data>();
    for (const row of days) for (const source of row.sources?.[pool.id] ?? []) if ((source.unassigned ?? 0) > 0) loose.set(source.id, source);
    const forced: string[] = [];
    for (const [id, source] of loose) {
      const on = days.filter((row) => row.sources?.[pool.id]?.some((entry: Data) => entry.id === id && entry.unassigned > 0)).map((row) => row.date);
      const assignment = byId.get(id)?.row;
      const share = assignment ? (assignment.people ?? 1) > 1 ? `${assignment.people} 人 × ${assignment.pct}%` : `${assignment.pct}%` : '';
      const range = windowRange(on, dates);
      if (assignment?.forced) forced.push(`${spaced(itemOf(source.name))}是${assignment.forcedBy}硬派的${assignment.forceReason ? `，原因“${assignment.forceReason}”` : ''}`);
      grid.push({ name: itemOf(source.name), tail: [share, range].filter(Boolean).join('，') + (assignment?.forced ? ' · 硬派' : ''),
        cells: days.map((row) => {
          const amount = row.sources?.[pool.id]?.find((entry: Data) => entry.id === id)?.unassigned ?? 0;
          return { fill: Math.min(100, amount), tip: amount ? `${itemOf(source.name)} ${amount}%` : '空着' };
        }) });
    }
    const note = pool.source === '按人数' ? `按人数的池不分到人：一条承接一行，格子按比例填。${forced.map((text) => text + '。').join('')}` : forced.map((text) => text + '。').join('');
    const intents = rows.filter(({ item, row }) => item.decision === '已接纳' && open(item) && !row.confirmed && row.poolId === pool.id)
      .map(({ item, row }) => ({ tag: `${item.name} 意向`, href: href(item.id),
        text: `${[row.people && `${row.people} 人`, row.personDays && `${people(row.personDays)} 人天`].filter(Boolean).join('、')}${row.people || row.personDays ? '，' : ''}${row.ownerName ?? person(pool.leader)?.name ?? '组长'}还没分配，不占人。` }));
    return { id: pool.id, name: pool.name, source: poolSource(pool, members.length), value, change, mini: totals.occupied === 0 && !loose.size,
      intents, bar, rows: grid, counts: series, note };
  };

  const blocks = categories.map((category) => {
    const pools: Data[] = capacity.pools.filter((pool: Data) => pool.category === category);
    const real = pools.filter((pool) => !pool.pending);
    const tight = (pool: Data) => spans.some((span) => span.pool === pool.id) || (window.pools[pool.id]?.people ?? 0) <= 0;
    const views = [...real.filter(tight), ...real.filter((pool) => !tight(pool))].map(view);
    const waiting = rows.filter(({ item, row }) => open(item) && pools.some((pool) => pool.pending && pool.id === row.poolId));
    const named = [...new Map(waiting.map(({ item }) => [item.id, item])).values()]
      .map((item) => `${item.name}的${waiting.filter((entry) => entry.item === item).map(({ row }) => row.phase).join('、')}`);
    return { category, head: `${real.length} 个池 · 还剩 ${people(window.categories[category]?.people)} 人`, pools: views,
      pending: waiting.length ? `${category}（待确认池）有 ${waiting.length} 条意向等认领：${named.join('；')}` : '' };
  });

  const bad = spans[0] ? `${daySpan(spans[0].from, spans[0].to)}${spans[0].from === spans[0].to ? '' : '每天'}超载 ${people(spans[0].shortage)} 人` : '';
  const tightest = spans[0] ? `最紧的是${spans[0].name}：${bad}。` : (() => {
    const pool = capacity.pools.filter((row: Data) => !row.pending).sort((a: Data, b: Data) => (window.pools[a.id]?.people ?? 0) - (window.pools[b.id]?.people ?? 0))[0];
    return pool ? `最紧的是${pool.name}：还剩 ${people(window.pools[pool.id]?.people)} 人。` : '';
  })();
  const conclusion = `还剩 ${categories.map((category) => `${category} ${people(window.categories[category]?.people)} 人`).join('、')}。${tightest}`;

  const previous = capacity.trains.filter((row: Data) => row.train < train.train && row.depart !== false).at(-1);
  const skipped: string[] = previous?.fullTestDays?.filter((date: string) => dates.includes(date)) ?? [];
  const fullTest = [train.fullTestDays?.length ? `封版以后 ${daySpan(train.fullTestDays[0], train.fullTestDays.at(-1))}是 ${train.train} 的全量测试，测试全员在测。` : '',
    skipped.length ? `${daySpan(skipped[0], skipped.at(-1))}是 ${previous.train} 的全量测试，还剩几人不算这 ${skipped.length} 天。` : ''].filter(Boolean).join('');

  const expected: Data[] = [...train.expectedBoarding ?? []].sort((a, b) => Number(!!a.incomplete) - Number(!!b.incomplete))
    .map((row) => ({ ...items.find((item) => item.id === row.id), ...row }));
  const latest = expected.filter((row) => !row.incomplete && row.finish).map((row) => row.finish as string).sort().at(-1);
  const boarding = { names: expected.map((row) => ({ id: row.id, name: row.name, warn: !!row.incomplete })),
    delayed: train.riskCount ?? 0,
    sub: [latest && `最晚 ${day(latest)}做完，离封版还有 ${dates.filter((date) => date > latest).length} 个工作日`,
      ...expected.filter((row) => row.incomplete).map((row) => `${spaced(row.name)}还有组没排定${row.committedTrain ? `，承诺的是 ${row.committedTrain}` : ''}`)].filter(Boolean).join(' · ') };
  return { conclusion, bad, blocks, fullTest, boarding, dates };
}

/** 班次页（5.2 节第二版）：接下来四个发车的班次，不发车的灰显夹在中间；每类还剩几人和瓶颈池。 */
export function trainRows(trains: Data[], pools: Data[], today: string) {
  let count = 0;
  const shown = trains.filter((train) => {
    if (train.seal < today || count >= 4) return false;
    if (train.depart) count++;
    return true;
  });
  const current = shown.find((train) => train.depart)?.train;
  const keys = { SE: 'se', 开发: 'dev', 测试: 'test' } as const;
  const rows = shown.map((train) => {
    const columns = categories.map((category) => {
      const value: number | undefined = train.capacity?.[keys[category]]?.people;
      const after: number | undefined = train.hypothetical?.[keys[category]]?.people;
      const ids = new Set(pools.filter((pool) => pool.category === category && !pool.pending).map((pool) => pool.id));
      const span = shortageSpans((train.bottlenecks ?? []).filter((row: Data) => ids.has(row.poolId)), train.workdays ?? [])[0];
      return { value, after: after !== undefined && after !== value ? after : undefined, bottleneck: span?.text ?? '',
        tip: span ? `${people(value)} 是各${category}池加起来的；${span.name}自己不够，别的池的人不能顶` : '' };
    });
    const boarding: Data[] = [...train.expectedBoarding ?? []].sort((a, b) => Number(!!a.incomplete) - Number(!!b.incomplete));
    return { train: train.train, depart: !!train.depart, current: train.train === current,
      sub: `${day(train.seal)}封版${train.train === current && train.workdays ? ` · 还有 ${train.workdays.length} 个工作日` : !train.depart ? ` · ${day(train.release)}发布` : ''}`,
      tip: `${day(train.release)}发布`, columns, boarding: boarding.map((row) => ({ id: row.id, name: row.name, incomplete: !!row.incomplete })), delayed: train.riskCount ?? 0 };
  });
  const empty = rows.find((row) => row.depart && !row.current && !row.boarding.length)?.train;
  return { rows, note: `测试人数不算前一班全量测试的日子。${empty ? `${empty} 起还没有需求排进去，人数只是上限。` : ''}` };
}

/** 超载悬停：接入组 3 月 4～9 日每天超载 0.1 人。只取这条需求的承接占着的超载日子。 */
export function overloadTip(item: Data, overloads: Shortage[] = [], workdays: string[] = []): string {
  const ids = new Set((item.assignments ?? []).map((row: Data) => row.id));
  const rows = overloads.filter((row: Data) => !row.person && (row.assignments ?? []).some((id: string) => ids.has(id)));
  return shortageSpans(rows, workdays).map((span) => `${span.name} ${daySpan(span.from, span.to)}${span.from === span.to ? '' : '每天'}超载 ${people(span.shortage)} 人`).join('；');
}

/** 需求看板的一张卡，固定四层（5.14 节）。pools 是 /pools 的池，用来认按人数的池和待确认池。 */
export function boardCard(item: Data, pools: Data[], overload = '') {
  const pool = (id?: string) => pools.find((row) => row.id === id);
  const rows: Data[] = item.assignments ?? [];
  const waiting = item.decision === '待接纳';
  const unconfirmed = rows.filter((row) => !row.confirmed);
  const marks: { text: string; tone: 'warn' | 'bad'; tip?: string }[] = [
    ...rows.some((row) => row.forecast?.late) ? [{ text: '晚开工', tone: 'warn' as const }] : [],
    ...rows.some((row) => row.forecast?.overdue) ? [{ text: '超期', tone: 'bad' as const }] : [],
    ...item.delayed ? [{ text: '预计延期', tone: 'bad' as const }] : [],
    ...item.incomplete && !waiting ? [{ text: '依据不完整', tone: 'warn' as const, tip: `还有 ${unconfirmed.length} 条承接没分配` }] : [],
    ...(item.marks ?? []).filter((mark: string) => mark.includes('配置未完成')).map((text: string) => ({ text, tone: 'warn' as const })),
    ...item.overloaded ? [{ text: '超载', tone: 'bad' as const, tip: overload || undefined }] : []];
  const status = waiting ? `排第 ${item.queueOrder ?? '—'} · ${item.proposer ?? ''} ${day(item.proposedOn)}提`
    : String(item.status ?? '').split(' · ').filter((part) => !part.includes('待分配')).join(' · ');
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
    return [row.phase, row.poolName, who, when, row.forced ? '硬派' : ''].filter(Boolean).join(' · ');
  };
  const lines = ordered.map(line);
  const intents = unconfirmed.map((row) => {
    const pending = !row.poolId || pool(row.poolId)?.pending;
    if (waiting) return `${row.phase}${row.people && row.phase !== '配合测试' ? ` ${row.people} 人` : ''} · ${pending ? '池未定' : row.poolName}`;
    return pending ? `${row.phase} · 池未定` : `${row.poolName} 意向`;
  });
  const train = waiting ? { text: '接纳时定班次', tone: 'muted' } : !item.withTrain ? { text: '不随火车', tone: 'faint' }
    : item.delayed ? { text: `承诺 ${item.committedTrain} · 预计 ${item.train ?? '排不上'}`, tone: 'bad' }
    : item.incomplete ? { text: `承诺 ${item.committedTrain} · 预计至少 ${item.train}`, tone: '' }
    : item.train && item.train === item.committedTrain ? { text: `✓ ${item.train}`, tone: 'ok' }
    : { text: [item.committedTrain && `承诺 ${item.committedTrain}`, item.train && `预计 ${item.train}`].filter(Boolean).join(' · '), tone: '' };
  return { kind: item.type !== '需求' ? item.type as string : '', status, dot: waiting ? '' : statusTone(item.status), marks,
    lines: lines.slice(0, 4), more: Math.max(0, lines.length - 4), intents, train,
    groups: waiting ? '' : `${item.assigned?.[0] ?? 0}/${item.assigned?.[1] ?? 0} 组`, accept: waiting };
}

/** 一条变更记录写成一句：3 月 4 日 09:23 SE 1 点了开始设计。 */
export function historyLine(entry: Data, rows: Data[] = []): string {
  const phase = rows.find((row) => row.id === entry.target?.id)?.phase ?? '';
  const after = (key: string) => entry.payload?.[key]?.[1];
  const what: Record<string, string> = {
    'item.create': entry.byName === '初始导入' ? '导入了这条需求' : '提了这条需求',
    'item.accept': `接纳${after('committedTrain') ? `，承诺 ${after('committedTrain')}` : ''}`,
    'item.recommit': `改承诺 ${(entry.payload?.committedTrain ?? []).filter(Boolean).join(' → ')}`,
    'assign.save': '分配了承接', 'assign.force': '硬派了承接', 'assign.start': `点了开始${phase}`, 'assign.finish': `点了完成${phase}`,
    'assign.remaining': `改了${phase}的剩余天数`, 'item.update': '改了需求卡', 'item.reject': '退回', 'item.cancel': '取消了这条需求',
  };
  return `${stamp(entry.at)} ${entry.byName} ${what[entry.kind] ?? entry.kind}`;
}

/** 需求详情（5.14 节）：顶部一行、结论两句和琥珀行、格子、承接一行一条、这条需求、变更记录。dates 是从今天到预计班次封版日的工作日。 */
export function itemDetail(item: Data, history: Data[], dates: string[]) {
  const rows: Data[] = item.assignments ?? [];
  const confirmed = rows.filter((row) => row.confirmed);
  const intents = rows.filter((row) => !row.confirmed);
  const known = (row: Data) => row.poolId && !/待确认/.test(row.poolName ?? '');
  const waiting = item.decision === '待接纳';
  const verdict = waiting ? `还没接纳，排第 ${item.queueOrder ?? '—'}` : !item.withTrain ? `不随火车，预计 ${day(item.finish)}做完`
    : item.incomplete ? `预计至少 ${item.train}，承诺 ${item.committedTrain}`
    : item.delayed ? `预计 ${item.train ?? '排不上'}，承诺 ${item.committedTrain}，预计延期`
    : item.train === item.committedTrain ? `能上 ${item.train}，和承诺一致` : `预计 ${item.train ?? '还没排'}，承诺 ${item.committedTrain ?? '还没定'}`;
  const last = confirmed.filter((row) => row.forecast?.to).sort((a, b) => a.forecast.to.localeCompare(b.forecast.to)).at(-1);
  const who = (row: Data) => (row.names ?? []).join('、');
  const missing = [...new Set(intents.map((row) => row.phase))].join('、');
  const reason = waiting ? '接纳以后才排日子。' : item.incomplete && last
    ? `现在只排了${[...new Set(confirmed.map((row) => row.phase))].join('、')}：${spaced(who(last) || last.poolName)}${day(last.forecast.to)}做完。${missing}排定以后，预计才算得准。`
    : item.finish ? `预计 ${day(item.finish)}做完。` : '';
  const gap = !waiting && intents.length && item.decision === '已接纳'
    ? `还有 ${intents.length} 条承接没分配——${intents.map((row) => known(row) ? row.poolName : row.phase).join('、')}` : '';
  const grid: GridRow[] = rows.map((row) => {
    if (!row.confirmed) return { name: known(row) ? row.poolName : row.phase, cells: dates.map(() => ({ fill: -1, tip: '意向，还没排' })),
      tail: known(row) ? `意向${row.people ? ` ${row.people} 人` : ''}，还没排` : '意向，池未定' };
    const on = new Set<string>(row.forecast?.days ?? []);
    const to = row.forecast?.to;
    const range = !to ? '' : (row.forecast.from <= dates[0] ? `到 ${slash(to)}` : slashSpan(row.forecast.from, to));
    return { name: row.phase, cells: dates.map((date) => ({ fill: on.has(date) ? Math.min(100, (row.people ?? 1) * row.pct) : 0, tip: on.has(date) ? `${row.phase} ${who(row)}`.trim() : '空着' })),
      tail: [who(row) || row.poolName, range].filter(Boolean).join('，') };
  });
  const lines = rows.map((row) => {
    if (!row.confirmed) {
      const size = [row.people && `${row.people} 人`, row.personDays && `${people(row.personDays)} 人天`].filter(Boolean).join(' · ') || '人数和人天没写';
      return { row, title: `${row.phase} · ${known(row) ? row.poolName : '池未定'}`, intent: true, sub: known(row) ? `${size} · 还没排日子` : size,
        status: known(row) ? `等${row.ownerName ?? '组长'}分配` : '分配时选池', tone: '', action: '' };
    }
    const f = row.forecast ?? {};
    const sub = [row.people != null && `${row.people} 人 × ${row.pct}%`, row.personDays != null && `${people(row.personDays)} 人天`,
      f.from && daySpan(f.from, f.to), row.actualStart && `${day(row.actualStart)}开始`].filter(Boolean).join(' · ');
    const status = f.finished ? '已完成' : row.actualStart ? '进行中' : row.phase === '配合测试' ? `${day(f.from)}开始` : '未开始';
    return { row, title: [row.phase, row.poolName, who(row)].filter(Boolean).join(' · '), intent: false, sub, status, tone: statusTone(status),
      action: f.finished || row.phase === '配合测试' ? '' : row.actualStart ? 'finish' : 'start',
      tags: [...f.late ? ['晚开工'] : [], ...f.overdue ? ['超期'] : [], ...row.forced ? ['硬派'] : []] };
  });
  const promise = history.filter((entry) => entry.kind === 'item.accept' || entry.kind === 'item.recommit').at(-1);
  const card = [item.urgency, item.earliestStart && `${day(item.earliestStart)}起可开工`, item.withTrain ? '随火车发布' : '不随火车',
    item.totalPersonDays != null && `估 ${people(item.totalPersonDays)} 人天`].filter(Boolean).join(' · ');
  const commitment = item.committedTrain ? `${item.committedTrain}${promise ? ` · ${promise.byName} ${stamp(promise.at)} ${promise.kind === 'item.accept' ? '接纳时定' : '改承诺时定'}` : ''}` : '还没定';
  return { head: `${item.id} · ${item.type} · ${item.proposer ?? ''} ${day(item.proposedOn)}提`, verdict, reason, gap, grid, lines, card, commitment,
    history: history.map((entry) => ({ entry, text: historyLine(entry, rows) })).reverse() };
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
  return { text: row.confirmed ? '' : '意向，不占人', bad: false };
}

/** 接纳框、分配抽屉的结果块（5.15 节）：变了的池各一格，下一行，再下面做完那一句。capacity 是 /capacity?train=…（这一班的每天还剩）。 */
export function trialBlock(response: Data | undefined, rows: Data[], capacity: Data | undefined, { verb, committed }: { verb: string; committed?: string }) {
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
    return { label: index === 0 ? `${verb} ${train.train} ${pool.name}还剩` : `${pool.name}还剩`, before: pool.people[0], after: pool.people[1],
      tone: pool.people[1] < 0 ? 'bad' : pool.people[1] === 0 ? 'warn' : '', note, tip: `余量 ${people(pool.remaining[0])} → ${people(pool.remaining[1])} 人天` };
  });
  const incomplete = rows.filter((row) => row.phase !== '配合测试' && !row.confirmed).length;
  const done = trial.feasible && trial.finish
    ? { text: `${day(trial.finish)}做完 · 预计${incomplete ? '至少' : ''} ${trial.train ?? '排不上'}${trial.train ? ` · 离封版 ${trial.margin} 个工作日` : ''}`, warn: trial.train && trial.margin === 0 ? '晚一天就赶不上' : '' }
    : { text: trial.feasible ? '还没有确认的承接，不占人' : (trial.problems ?? []).map((entry: Data) => readable(entry.message)).join('；'), warn: '' };
  return { cells, done, bad: !trial.feasible,
    incomplete: incomplete ? `依据不完整：还有 ${incomplete} 条承接没分配` : '',
    delay: committed && trial.train && trial.train > committed ? `预计延期：承诺 ${committed}，预计 ${trial.train}` : '',
    train: trial.train as string | undefined, variants: ((response.variants ?? []) as Data[]).map((row) => `${row.label}：${day(row.finish)}做完，预计 ${row.train ?? '排不上'}`) };
}

/** 排序会排队的一行（5.6 节）：下一行各段的估计，试算那格两行。trains 是发车的班次号，按先后。 */
export function queueRow(row: Data, item: Data | undefined, trains: string[] = []) {
  const parts = (item?.assignments ?? []).filter((entry: Data) => entry.phase !== '配合测试' && entry.people && entry.personDays)
    .map((entry: Data) => `${entry.phase} ${entry.people} 人 × ${people(entry.personDays / entry.people)} 天`);
  const sub = [item?.proposer, parts.join('，') || (item?.totalPersonDays != null ? `估 ${people(item.totalPersonDays)} 人天` : '')].filter(Boolean).join(' · ');
  const all = (item?.assignments ?? []).length;
  let trial: { text: string; tone: '' | 'warn' | 'bad'; sub: string };
  if (row.waitingPool?.length && row.waitingPool.length >= all) trial = { text: '还没定哪个组接', tone: 'warn', sub: '接纳时选池' };
  else if (row.trial?.feasible && row.trial.finish) {
    const next = trains[trains.indexOf(row.trial.train) + 1];
    trial = { text: `上 ${row.trial.train ?? '不随火车'} · ${day(row.trial.finish)}完成`, tone: '',
      sub: row.trial.train && row.trial.margin === 0 ? `没有余量：晚一天开工就到 ${next ?? '下一班'}` : row.waitingPool?.length ? '还有段没定哪个组接' : '' };
  } else if (row.trial) trial = { text: '排不下', tone: 'bad', sub: readable((row.trial.problems ?? [])[0]?.message ?? '') };
  else trial = { text: '没填承接', tone: '', sub: '' };
  return { sub, trial };
}

/** 合并安排一样的人的名字：开发 1、开发 2、开发 3 → 开发 1～3。 */
export function mergeNames(names: string[]): string {
  const parts = names.map((name) => name.match(/^(.*?)(\d+)$/));
  const consecutive = parts.every((m, i) => m && m[1] === parts[0]![1] && (i === 0 || Number(m[2]) === Number(parts[i - 1]![2]) + 1));
  return names.length > 1 && consecutive ? `${names[0]}～${parts.at(-1)![2]}` : names.join('、');
}

export interface PersonBar { from: number; span: number; text: string; cut: boolean; over: boolean; tip: string }

/** 人力页（5.17 节第二版）。capacity 是 /capacity?level=person，load 是 /capacity/load，label 是窗口的叫法（如“27.03 窗口”）。 */
export function peopleView(capacity: Data, load: Data | undefined, items: Data[], label: string, today: string, seal?: string) {
  const days: Data[] = capacity.days;
  const dates: string[] = days.map((row) => row.date);
  const pools: Data[] = capacity.pools.filter((pool: Data) => !pool.pending);
  const series = (id: string) => days.map((row) => row.pools[id]?.remaining ?? 0);
  const spans = shortageSpans(capacity.overloads ?? [], dates);
  const name = (id: string) => capacity.people.find((row: Data) => row.id === id)?.name ?? '';

  let lead: string; let bad = '';
  if (spans[0]) { lead = `${spans[0].name}最紧：`; bad = `${daySpan(spans[0].from, spans[0].to)}${spans[0].from === spans[0].to ? '' : '每天'}超载 ${people(spans[0].shortage)} 人`; }
  else {
    const pool = [...pools].sort((a, b) => (capacity.poolTotals[a.id]?.minimum ?? 0) - (capacity.poolTotals[b.id]?.minimum ?? 0))[0];
    const min = capacity.poolTotals[pool?.id]?.minimum ?? 0;
    const on = dates.filter((_, i) => series(pool?.id)[i] === min);
    lead = pool ? `${pool.name}最紧：${daySpan(on[0], on.at(-1))}只剩 ${people(min)} 人` : '';
  }
  const summary = `${label}每天至少还剩 ${categories.map((category) => `${category} ${people(capacity.categories[category]?.minimum)}`).join('、')} 人。`;

  const head = dates.map((date, i) => `${slash(date)}${date === today ? ' 今天' : i === dates.length - 1 && date === seal ? ' 封版' : ''}`);
  const sum = (ids: string[], key: 'remaining' | 'capacity') => days.map((row) => round(ids.reduce((n, id) => n + (row.pools[id]?.[key] ?? 0), 0)));
  const chart = categories.flatMap((category) => {
    const ids = pools.filter((pool) => pool.category === category).map((pool) => pool.id);
    const row = { name: category, values: sum(ids, 'remaining'), full: Math.max(0, ...sum(ids, 'capacity')) };
    const under = pools.filter((pool) => pool.category === category && series(pool.id).some((n) => n < 0))
      .map((pool) => ({ name: `其中${pool.name}`, values: series(pool.id), full: Math.max(0, ...sum([pool.id], 'capacity')) }));
    return [row, ...under].map((line) => ({ ...line, tail: `满额 ${people(line.full)} 人` }));
  });

  const table = categories.map((category) => {
    const total = capacity.categories[category] ?? {};
    return { category, tip: `产能 ${people(total.capacity)} · 已占 ${people(total.occupied)} · 剩余 ${people(total.remaining)} 人天 · 每天至少还剩 ${people(total.minimum)} 人`,
      pools: pools.filter((pool) => pool.category === category)
        .sort((a, b) => (capacity.poolTotals[a.id]?.minimum ?? 0) - (capacity.poolTotals[b.id]?.minimum ?? 0)).map((pool) => {
        const totals = capacity.poolTotals[pool.id] ?? {};
        const values = series(pool.id);
        const on = dates.filter((_, i) => values[i] === totals.minimum);
        const members = capacity.people.filter((row: Data) => row.poolId === pool.id).length;
        const overdue = Math.max(0, ...days.map((row) => row.pools[pool.id]?.overdue ?? 0));
        const over = values.filter((n) => n < 0).length;
        return { id: pool.id, name: pool.name, sub: `${poolSource(pool, members)} · 组长 ${name(pool.leader) || '未定'}`, value: totals.minimum ?? 0,
          tight: totals.occupied ? slashSpan(on[0], on.at(-1)!) : '都空着', over: over ? `${over} 天` : '', byCount: pool.source === '按人数',
          overdue: overdue ? `含 ${overdue} 条超期未完成，余量可能偏多` : '',
          tip: `每天产能 ${people(days[0]?.pools[pool.id]?.capacity)} 人 · 产能 ${people(totals.capacity)} · 已占 ${people(totals.occupied)} · 剩余 ${people(totals.remaining)} 人天` };
      }) };
  });

  const loadRows = (load?.pools ?? []).filter((row: Data) => row.load !== null && pools.some((pool) => pool.id === row.id));
  type LoadRow = { name: string; load: string; amount: string; faint?: boolean };
  const busy: LoadRow[] = loadRows.filter((row: Data) => row.occupied > 0).sort((a: Data, b: Data) => b.load - a.load)
    .map((row: Data) => ({ name: row.name, load: `${people(row.load * 100)}%`, amount: `${people(row.occupied / 100)} / ${people(row.capacity / 100)} 人天` }));
  const idle = loadRows.filter((row: Data) => !row.occupied).map((row: Data) => row.name);
  const overPeople: LoadRow[] = (load?.people ?? []).filter((row: Data) => row.overloadDays.length).sort((a: Data, b: Data) => b.overloadDays.length - a.overloadDays.length || b.load - a.load)
    .map((row: Data) => ({ name: row.name, load: `${people(row.load * 100)}%`, amount: `超载 ${row.overloadDays.length} 天` }));
  const soon = [...(load?.pools ?? []), ...(load?.people ?? [])].filter((row: Data) => row.soon).map((row: Data) => row.name);
  const loads = { rows: [...busy, ...idle.length ? [{ name: idle.join('、'), load: '0%', amount: '', faint: true } as LoadRow] : []], people: overPeople,
    soon: soon.length ? `未来 10 个工作日会超载：${soon.join('、')}` : '' };

  // 展开到人：一人一行，连续几天占用一样的合成一条；安排一样的人合成一行。
  const assignments = new Map<string, Data>(items.flatMap((item) => (item.assignments ?? []).map((row: Data) => [row.id, row] as [string, Data])));
  const bars = (poolId: string) => {
    if (capacity.pools.find((pool: Data) => pool.id === poolId)?.source === '按人数') {
      const ids = [...new Set(days.flatMap((row) => (row.sources?.[poolId] ?? []).map((entry: Data) => entry.id as string)))];
      return ids.map((id) => {
        const segments: PersonBar[] = [];
        days.forEach((row, i) => {
          const source = (row.sources?.[poolId] ?? []).find((entry: Data) => entry.id === id);
          if (!source?.amount) return;
          const text = `${itemOf(source.name)} · ${people(source.amount / 100)} 人`;
          const over = (row.pools[poolId]?.remaining ?? 0) < 0;
          const last = segments.at(-1);
          if (last && last.text === text && last.over === over && last.from + last.span === i) last.span++;
          else segments.push({ from: i, span: 1, text, cut: false, over, tip: `${text}${over ? ' · 这天池超载' : ''}` });
        });
        const name = days.flatMap((row) => row.sources?.[poolId] ?? []).find((entry: Data) => entry.id === id)?.name ?? id;
        const to = assignments.get(id)?.forecast?.to;
        const end = segments.at(-1);
        const tail = end && end.from + end.span < dates.length ? `${slash(dates[end.from + end.span])} 起空` : to && to > dates.at(-1)! ? `到 ${slash(to)}` : '';
        if (end && tail.startsWith('到')) end.cut = true;
        return { name: itemOf(name), segments, tail, over: segments.some((bar) => bar.over) };
      });
    }
    const lines: { name: string; segments: PersonBar[]; tail: string; over: boolean; sign: string }[] = capacity.people.filter((row: Data) => row.poolId === poolId).map((member: Data) => {
      const sources = (src: string) => days.flatMap((row) => row.sources?.[poolId] ?? []).find((entry: Data) => entry.id === src)?.name ?? src;
      const keyOf = (row: Data) => { const line = row.persons?.[member.id]; return line?.unavailable ? 'away' : (line?.occ ?? []).map((entry: Data) => `${entry.src}:${entry.pct}`).join('|'); };
      const used = new Set(days.flatMap((row) => (row.persons?.[member.id]?.occ ?? []).map((entry: Data) => itemOf(sources(entry.src)))));
      const segments: PersonBar[] = [];
      days.forEach((row, i) => {
        const key = keyOf(row);
        if (!key) return;
        const last = segments.at(-1) as (PersonBar & { key?: string }) | undefined;
        if (last && last.key === key && last.from + last.span === i) { last.span++; return; }
        const occ: Data[] = row.persons[member.id]?.occ ?? [];
        const text = key === 'away' ? '请假' : occ.map((entry) => {
          const full = sources(entry.src); const phase = full.split(' · ')[1] ?? '';
          return used.size === occ.length && segments.length === 0 && days.every((d) => !keyOf(d) || keyOf(d) === key) ? `${itemOf(full)} · ${entry.pct}%` : `${itemOf(full)}${phase ? ` ${phase}` : ''}`;
        }).join('、');
        const pct = occ.reduce((n, entry) => n + entry.pct, 0);
        segments.push(Object.assign({ from: i, span: 1, text, cut: false, over: pct > (member.pct ?? 100), tip: `${member.name} · ${text}${pct > 100 ? ` · ${pct}%` : ''}` }, { key }));
      });
      const end = segments.at(-1);
      let tail = '';
      if (end && end.from + end.span < dates.length) tail = `${slash(dates[end.from + end.span])} 起空`;
      else if (end) {
        const to = (days.at(-1)!.persons?.[member.id]?.occ ?? []).map((entry: Data) => assignments.get(entry.src)?.forecast?.to).filter(Boolean).sort().at(-1);
        if (to && to > dates.at(-1)!) { tail = `到 ${slash(to)}`; end.cut = true; }
      }
      const clean = segments.map(({ from, span, text, cut, over, tip }) => ({ from, span, text, cut, over, tip }));
      return { name: member.name, segments: clean, tail, over: clean.some((bar) => bar.over), sign: JSON.stringify([clean.map(({ tip, ...rest }) => ({ ...rest, tip: tip.split(' · ').slice(1).join() })), tail]) };
    });
    type Line = (typeof lines)[number];
    const merged: Line[][] = [];
    for (const line of lines) {
      const group = merged.find((entry) => entry[0].sign === line.sign && entry.at(-1) === lines[lines.indexOf(line) - 1]);
      if (group) group.push(line); else merged.push([line]);
    }
    return merged.map((group) => ({ name: mergeNames(group.map((line: Line) => line.name)), segments: group[0].segments, tail: group[0].tail, over: group[0].over }));
  };
  return { lead, bad, summary, head, chart, table, loads, bars, dates };
}

/** 选身份框的候选（5.10 节）：按姓名或工号就地筛，按池分组，不占池的放最后。 */
export function identityGroups(list: Data[], query: string) {
  const q = query.trim().toLowerCase();
  const groups = new Map<string, Data[]>();
  for (const person of list) {
    if (q && ![person.name, person.empNo].some((value) => String(value ?? '').toLowerCase().includes(q))) continue;
    const name = person.poolName || person.group || '不占池';
    groups.set(name, [...groups.get(name) ?? [], person]);
  }
  return [...groups].map(([name, rows]) => ({ name, rows })).sort((a, b) => Number(a.name === '不占池') - Number(b.name === '不占池'));
}

/** 看板列内的顺序（5.14 节）：先按承诺班次，再按预计做完；没有承诺班次（不随火车）、没有预计的排在后面。 */
export function boardOrder(a: Data, b: Data): number {
  const key = (value?: string | null) => value || '\uffff';
  return key(a.committedTrain).localeCompare(key(b.committedTrain)) || key(a.finish).localeCompare(key(b.finish));
}
