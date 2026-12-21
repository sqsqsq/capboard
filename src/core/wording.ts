// 拼接不重字（W-75，说明书 5.10 节“顺带修”）：网页的预览、通知标题、改动记录共用这一份。

/** 名称以字母、数字结尾、后面接中文的，中间空一格（“大需求 A 预计延期”，不写“大需求 A预计延期”）。 */
export function spaced(name: string, rest: string): string {
  return /[A-Za-z0-9]$/.test(name) && /^[一-鿿]/.test(rest) ? `${name} ${rest}` : `${name}${rest}`;
}

const displayValues: Record<string, string> = {
  待接纳: '等确认排期', 已接纳: '已确认排期', 待分配: '等分配', 待设计: '等设计', 待开发: '等开发', 待测试: '等测试',
  待上车: '等封版', 待发布: '已上车，等发布', 跟踪中: '只跟踪，不排期', 退回: '退回产品补充',
  按人数: '按人数算', 按成员: '按名单算', 不限: '不赶封版', 待批: '等批', 待确认: '等确认',
  缓冲: '预留人手', 公共事务: '公共工作', 不占池: '不分组',
};

export function shown(value: string): string {
  return Object.hasOwn(displayValues, value) ? displayValues[value]! : value;
}

export function shownMark(mark: string): string {
  return mark.replace(/^(.+)待分配(?: (\d+) 组)?$/, (_, phase, count) => `${phase}还有 ${count ?? '1'} 个等分配`)
    .replace(/^(\d+\/\d+) 组完成$/, '$1 个任务做完')
    .replace(/^配置未完成$/, '配置没做完');
}

export function onDays(name: string, days: string): string {
  return `${name}${/[A-Za-z0-9]$/.test(name) ? ' 在 ' : ' '}${days}`;
}

/** “{池}{阶段}”：阶段名和池名相同的只写一次（“测试”，不写“测试测试”）。 */
export function poolPhase(pool: string, phase: string): string {
  return pool === phase ? pool : spaced(pool, phase);
}

/** 申请人看自己的待纳入（7.21 节，2026-12-17 Codex 验收后架构师定）：网页那一句和服务端 403 共用。
 *  办理人按 5.27 节列人规则：不超过 5 人全列，多于 5 人列前 2 人加“等 {总数} 人”。 */
export function ownIntakeText(handlers: readonly { name: string }[]): string {
  const list = handlers.length > 5 ? `${handlers.slice(0, 2).map(({ name }) => name).join('、')} 等 ${handlers.length} 人` : handlers.map(({ name }) => name).join('、');
  // 一个能办理的人都没有的，照新人首页那句（home-view.ts 的 newcomerBlock）
  return list ? `你还没分到组，要别人办理，可以找 ${list}。` : '你还没分到组，要别人办理；还没有能办理的人，管理员登录以后会看到。';
}

// ---- 人力的变化（W-31：按池写还剩几人、超载几人，单位是人；预览、回执、改动记录的“带来的”共用）----

const amount = (value: number) => String(Math.round(value * 100) / 100);
const md = (date: string) => `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`;

/** 一天还剩几人：负的写超载（“还剩 2 人”“超载 1 人”）。 */
export const leftNow = (value: number, show = amount) => value < 0 ? `超出 ${show(-value)} 人` : `还可安排 ${show(value)} 人`;

/** 还剩的变化：“还剩 3 → 2 人”；有一边是负的写超载：“还剩 0 人 → 超载 1 人”（不写负的还剩）。show 是数的写法。 */
export function leftChange(from: number, to: number, show = amount): string {
  return from >= 0 && to >= 0 ? `还可安排 ${show(from)} → ${show(to)} 人` : `${leftNow(from, show)} → ${leftNow(to, show)}`;
}

type PoolPeople = { pool: string; name?: string | null; people: [number | null, number | null] };
/** 各班各池每天至少还剩几人的变化，一班一句：“27.03 开发甲组还剩 3 → 2 人；云组 4.5 人不变”。
 *  also 里的池没变也写“{池} N 人不变”（调池的新池、借调借入的组：用户以为会变）。 */
export function poolLeftLines(trains: readonly { train: string; pools?: readonly PoolPeople[] }[], also: readonly string[] = []): string[] {
  return trains.flatMap(({ train, pools = [] }) => {
    const parts = pools.flatMap(({ pool, name, people: [from, to] }) => {
      if (from == null || to == null) return [];
      if (from !== to) return [spaced(name ?? pool, leftChange(from, to))];
      return also.includes(pool) ? [`${name ?? pool} ${from < 0 ? `超出 ${amount(-from)}` : amount(from)} 人不变`] : [];
    });
    return parts.some((part) => !part.endsWith('不变')) ? [`${train} ${parts.join('；')}`] : [];
  });
}

type Overload = { date: string; shortage: number; was?: number; pool?: string; person?: string; poolName?: string; personName?: string; occupied?: number };
/** 超载按池（人）、按天写：同一个池、同样多的连着几天并成一段，“测试 4 月 12～14 日每天超载 1 人”；
 *  原来就超载的写“测试 4 月 14 日超载 1 → 2 人”。workdays 给了的按工作日判断连着；没给的只把隔着周六、周日的当连着。 */
export function overloadSpans(rows: readonly Overload[], workdays?: readonly string[]): string[] {
  const index = workdays && new Map(workdays.map((date, i) => [date, i]));
  const next = (a: string, b: string) => {
    if (index?.has(a) && index.has(b)) return index.get(b)! - index.get(a)! === 1;
    // ponytail: 没有工作日历时，节假日、调休的周末算不准，最多多分一段
    for (let day = new Date(`${a}T00:00:00Z`); ;) {
      day.setUTCDate(day.getUTCDate() + 1);
      const text = day.toISOString().slice(0, 10);
      if (text === b) return true;
      if (text > b || ![0, 6].includes(day.getUTCDay())) return false;
    }
  };
  const groups = new Map<string, { name: string; shortage: number; was: number; dates: string[]; personal: boolean; occupied?: number }>();
  for (const row of rows) {
    const name = row.person ? row.personName ?? row.person : row.poolName ?? row.pool ?? '';
    const key = JSON.stringify([row.person ? `p:${row.person}` : row.pool, row.shortage, row.was ?? 0, row.occupied]);
    const group = groups.get(key) ?? { name, shortage: row.shortage, was: row.was ?? 0, dates: [], personal: !!row.person, occupied: row.occupied };
    group.dates.push(row.date);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap(({ name, shortage, was, dates, personal, occupied }) => {
    const sorted = [...new Set(dates)].sort();
    const spans: [string, string][] = [];
    for (const date of sorted) {
      const last = spans.at(-1);
      if (last && next(last[1], date)) last[1] = date;
      else spans.push([date, date]);
    }
    return spans.map(([from, to]) => {
      const when = from === to ? md(from) : from.slice(0, 7) === to.slice(0, 7) ? `${md(from).slice(0, -2)}～${Number(to.slice(8, 10))} 日` : `${md(from)}～${md(to)}`;
      const much = personal ? `${from === to ? '' : '每天'}${occupied != null ? `已排 ${amount(occupied)}%，` : ''}超出 ${amount(shortage * 100)}%`
        : was > 0 ? `超出 ${amount(was)} → ${amount(shortage)} 人的工作量` : `${from === to ? '' : '每天'}超出 ${amount(shortage)} 人的工作量`;
      return `${onDays(name, when)}${much}`;
    });
  });
}
