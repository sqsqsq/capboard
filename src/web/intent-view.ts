// 意向和确认承接（5.31 节，W-66、W-72）：接纳框、分配抽屉的提示、回执，组长首页的意向行，需求详情的写法，确认承接抽屉的预览和回执。纯函数。
import { spaced } from '../core/wording.ts';
import { day, daySpan, people as amount, type TodoRow } from './v2-view.ts';

type Data = Record<string, any>;

export const intentRule = '还没分配，不占人';
const list = (values: readonly string[]) => values.join('、');
/** 名字以字母或数字开头的，前面接汉字时空一格（结尾那边用 spaced）。 */
const lead = (name: string) => (/^[A-Za-z0-9]/.test(name) ? ' ' : '') + name;
const unique = (values: (string | undefined | null)[]) => [...new Set(values.filter(Boolean) as string[])];

/** 还算意向的行：没确认、没取消、没开工。rows 是抽屉里的行（池在 pool）或接口的承接（池在 poolId）。 */
export const intentsOf = (rows: Data[]) => rows.filter((row) => !row.confirmed && !row.cancelledOn && !row.actualStart && !row.forecast?.finished);
const poolId = (row: Data) => row.pool ?? row.poolId;

/** finder(类别, 负责人或组长的 id)：够 3 级的返回他的名字，不够的按 5.31 节“看的人不到 3 级”那一行取能确认的人（home-view 的 assignFinder）。 */
export type Finder = (category: string, leader?: string) => string;

/** 意向的池（待确认池、没选的不算）和等谁确认：指定了负责人的是负责人，没指定的是池的组长（5.31 节）。pools 是 GET /pools 的。
 *  给了 finder 的，负责人（组长）不到 3 级就换成能确认的人（2026-12-17 检视后架构师定）。 */
function who(intents: Data[], pools: Data[], people: Data[] = [], finder?: Finder) {
  const pool = (row: Data) => pools.find((entry) => entry.id === poolId(row) && !entry.pending);
  const name = (id?: string) => id && (people.find((person) => person.id === id)?.name ?? id);
  const leader = (row: Data) => {
    const id = row.owner ?? pool(row)?.leader;
    if (finder && id) return finder(pool(row)?.category ?? (row.phase === '测试' ? '测试' : '开发'), id);
    return row.owner ? row.ownerName ?? name(row.owner) : pool(row)?.leaderName ?? name(pool(row)?.leader);
  };
  return {
    pools: unique(intents.map((row) => pool(row)?.name)),
    ids: unique(intents.map((row) => pool(row)?.id)),
    leaders: unique(intents.map(leader)),
  };
}

/** 等谁确认：里面有看的人自己（me 是人员编号）的，写“你”排第一，“你和测试组长甲”，代词“你们”；只有自己写“你”（5.31 节，2026-12-17 架构师定）。
 *  接纳框、分配抽屉的提示块和接纳回执共用。 */
function confirmers(leaders: string[], people: Data[], me?: string): { text: string; they: string } {
  const myName = me && (people.find((person) => person.id === me)?.name ?? me);
  const others = leaders.filter((name) => name !== myName);
  if (others.length === leaders.length) return { text: list(leaders), they: leaders.length > 1 ? '他们' : '他' };
  return others.length ? { text: `你和${list(others)}`, they: '你们' } : { text: '你', they: '你' };
}

/** 接纳框、分配抽屉的意向提示块（W-66）。verb 是“接纳”“分配”。没有意向的返回空。 */
export function intentHint(rows: Data[], pools: Data[], verb: string, people: Data[] = [], finder?: Finder, me?: string): string {
  const intents = intentsOf(rows);
  if (!intents.length) return '';
  const all = intents.length === rows.filter((row) => !row.cancelledOn && !row.forecast?.finished).length;
  const { pools: names, leaders } = who(intents, pools, people, finder);
  return `${intents.length} 个任务${all ? '都' : ''}等分配。${intentRule}：现在${verb}，${names.length ? `${list(names)}的` : ''}可安排人手不变${all ? '，预计还没排完' : ''}。`
    + `要现在就占人，把那一段切到“分配”；不切也行，${leaders.length ? `${confirmers(leaders, people, me).text}以后在首页分配` : '以后再分配'}。`;
}

/** 某个池在这一班窗口里每天至少还剩几人。capacity 是 GET /capacity?level=pool（windows、days[].pools[id].remaining）。
 *  给了班次而 capacity 里没有这一班的，不拿别的班顶（R-20：承诺 27.04 不能写 27.03 的数）；逐日的数取不到时用窗口的 pools[id].people。 */
export function poolLeft(capacity: Data | undefined, id: string, train?: string): number | undefined {
  const window = train ? capacity?.windows?.find((row: Data) => row.train === train) : capacity?.windows?.[0];
  if (!window) return undefined;
  const values = (capacity?.days ?? []).filter((row: Data) => window.days?.includes(row.date)).map((row: Data) => row.pools?.[id]?.remaining)
    .filter((value: unknown) => typeof value === 'number') as number[];
  const fallback = window.pools?.[id]?.people;
  return values.length ? Math.round(Math.min(...values) * 10) / 10 : typeof fallback === 'number' ? Math.round(fallback * 10) / 10 : undefined;
}

/** 变化块里给意向的池补的格子：还剩不变，下一行“不变：意向不占人”（第一格）或“不变”。已有格子的池不补。 */
export function intentCells(rows: Data[], pools: Data[], capacity: Data | undefined, { verb, train, shown = [] }: { verb: string; train?: string; shown?: string[] }) {
  const { ids } = who(intentsOf(rows), pools);
  const window = train ?? capacity?.windows?.[0]?.train;
  return ids.filter((id) => !shown.some((label) => label.includes(pools.find((pool) => pool.id === id)?.name))).flatMap((id, index) => {
    const left = poolLeft(capacity, id, window);
    if (left === undefined) return [];
    const name = pools.find((pool) => pool.id === id)!.name;
    return [{ label: index === 0 && !shown.length ? `${verb} ${window} ${name}还可安排` : `${name}还可安排`, before: left, after: left,
      tone: left < 0 ? 'bad' : left === 0 ? 'warn' : '', note: index === 0 ? '不变：还没分配，不占人' : '不变', tip: '' }];
  });
}

/** 接纳回执里意向的一句（W-72）：“3 段承接已记为意向，不占人力：开发甲组、测试的还剩不变（3 人、2 人），预计还没排定。……” */
export function intentReceipt(rows: Data[], pools: Data[], capacity?: Data, people: Data[] = [], { train, finder, me }: { train?: string; finder?: Finder; me?: string } = {}): string {
  const intents = intentsOf(rows);
  if (!intents.length) return '';
  const all = intents.length === rows.filter((row) => !row.cancelledOn && !row.forecast?.finished).length;
  const { pools: names, ids, leaders } = who(intents, pools, people, finder);
  // 括号里的还剩取承诺那一班（R-20）
  const left = ids.map((id) => poolLeft(capacity, id, train));
  const counts = left.every((value) => value !== undefined) && left.length ? `（${list(left.map((value) => `${amount(value)} 人`))}）` : '';
  // 要确认的人里有接纳的人自己的，写“你”，排第一（5.31 节，2026-12-17 架构师定）
  const { text, they } = confirmers(leaders, people, me);
  return `${intents.length} 个任务等分配，不占人：${names.length ? `${list(names)}的` : ''}可安排人手不变${counts}${all ? '，预计还没排完' : ''}。`
    + (leaders.length ? `${text}分配以后才占人，${they}首页“今天要做”里有${intents.length > 1 ? '这几条' : '这一条'}。` : '');
}

/** 排序会“本次结论”一行的小标签“{N} 段意向”：按行首的需求名找需求。 */
export function conclusionIntents(line: string, items: Data[]): string {
  const item = items.find((entry) => line.startsWith(`${entry.name}：`));
  const n = item && item.decision === '已接纳' ? intentsOf(item.assignments ?? []).length : 0;
  return n ? `${n} 个任务等分配` : '';
}

/** 组长首页的意向行（5.31 节）：负责人是你的（没指定人的意向算池的组长），一段一行，按钮“确认”。items 是 /board 的，pools 是 /capacity 或 /pools 的。
 *  看的人不到 3 级：行照列，gate 写“确认承接要 3 级，可以找 {人}”（H-39），页面把“确认”灰掉；finder(类别, 够级的组长) 见 home-view 的 assignFinder。 */
export function intentRows(actor: Data, items: Data[], roles: readonly string[] = [], pools: Data[] = [],
  finder?: (category: string, leader?: string) => string): TodoRow[] {
  const pool = (row: Data) => pools.find((entry) => entry.id === row.poolId && !entry.pending);
  // 负责人没给的（接口一般已按池的组长补上）按池的组长算；没有负责人、没指定人的测试意向（池未定、池没有组长）给测试经理
  const owner = (row: Data) => row.owner ?? pool(row)?.leader;
  const mine = (row: Data) => owner(row) === actor.id || !owner(row) && !row.named?.length && row.phase === '测试' && roles.includes('测试经理');
  const short = (actor.level ?? 3) < 3 && finder;
  return items.filter((item) => item.decision === '已接纳' && !['已完成', '已取消', '已发布'].includes(item.status))
    .flatMap((item) => intentsOf(item.assignments ?? []).filter(mine).map((row) => {
      // 原型那一行后半句“开发经理乙 3 月 4 日 09:22 接纳时记的”，/board 不带接纳的人和时间，没写
      // 没定池的测试意向（给测试经理）：标题写“还没定池”，副行不再写池；确认抽屉里先选池（5.31 节）
      const placed = !!pool(row);
      const facts = [placed && pool(row)!.name, row.people && `${row.people} 人`, row.phase === '配合测试' ? '跟测试的日子走' : row.personDays != null && `${amount(row.personDays)} 人天`];
      // 不到 3 级：照列，“确认”灰掉，旁边写找谁；池的组长够级就找组长（自己是组长的不算），不然从第 2 档起先列这一类池的经理（5.31、5.26 节）
      const leader = pool(row)?.leader;
      const gate = short ? `确认承接要 3 级，可以找 ${finder(pool(row)?.category ?? (row.phase === '测试' ? '测试' : '开发'), leader === actor.id ? undefined : leader)}` : undefined;
      const lead = facts.filter(Boolean).join(' · ');
      return { key: `confirm:${row.id}`, title: `${spaced(item.name, '的')}${row.phase}：意向，${placed ? '' : '还没定池，'}等你确认`,
        sub: `${lead ? `${lead}。` : ''}${intentRule}。`, label: '确认', assign: item.id, confirm: row.id, gate } as TodoRow;
    }));
}

/** 意向行下面那句：“只列你名下的：负责人是你，或者一个人都没指定、池是你当组长的{池}。” */
export function intentNote(actor: Data, pools: Data[]): string {
  const led = pools.filter((pool) => pool.leader === actor.id && !pool.pending).map((pool) => pool.name);
  return `只列你名下的：负责人是你${led.length ? `，或者一个人都没指定、池是你当组长的${list(led)}` : ''}。`;
}

/** 需求详情承接行的状态：等你确认、等{组长}确认；池未定的“确认时选池”。 */
export const intentStatus = (row: Data, me?: string) => !row.poolId || /待确认/.test(row.poolName ?? '') ? '还没定组'
  : row.owner && row.owner === me ? '等你分配' : `等${spaced(row.ownerName ?? '组长', '分配')}`;

/** 不到 3 级的块头（5.31 节）：插进“下面 N 段意向一个人都没指定，算池的组长的。” gate 是 roster-view 的 gateLine 拼好的一句。 */
export function intentHead(gate: string, rows: Data[]): string {
  const n = intentsOf(rows).filter((row) => !row.named?.length).length;
  return n ? gate.replace(/你现在 (\d+) 级/, `下面 ${n} 个任务还没定人，由各组组长分配。你现在 $1 级`) : gate;
}

/** 抽屉一行展开后出不出“指定的人”“负责人”：配合测试跟着测试走，不出“指定的人”；确认承接抽屉里的配合测试两样都不出（H-45）。 */
export const rowFields = (phase: string, focus: boolean, source?: string, started = false) => ({
  named: phase !== '配合测试' && source !== '按人数', owner: !(focus && phase === '配合测试'),
  side: phase !== '配合测试', manualStart: phase !== '配合测试' && !started,
});

/** 未编辑的剩余天数不可随改负责人或指定的人一起提交。旧工作录入仍提交填写值。 */
export const remainingField = (remaining: number | undefined, edited: boolean, legacy: boolean) => legacy || edited ? { remaining } : {};

export const focusTitle = (item: Data, row: Data) => `分配 · ${spaced(item.name, '的')}${row.phase}`;

/** 确认承接抽屉的意向提示：“这一段现在是意向。意向不算数，确认以后才占人力：现在它不占{池}的人，也不算进{需求}的预计。” */
export const focusHint = (item: Data, pool?: string) => `${intentRule}：现在它不占${pool ? `${pool}的人` : '人'}，也不算进${spaced(lead(item.name), '的预计')}。`;

/** 确认承接抽屉“指定的人”“负责人”下面的小字（5.31 节）。 */
export const seatHint = (people?: number | null) => `只列这几天空着的。不选也行：先占 ${people ?? 0} 个待定席位，以后再派人。`;
export const ownerHint = '负责人要在指定的人里；不填就是指定的第一个人；一个人都没指定的，由组长负责。';

/** “最早开始”下面那句（原型）：“设计 3 月 8 日做完，开发从 3 月 9 日起。”前面已确认、排上了的段里取最晚做完的；
 *  没有的写需求卡上的可开工日。before 是 core 的 predecessors 算出的前置编号，start 是试算排的开始日。 */
export function startHint(row: Data, rows: Data[], before: string[], start?: string, earliest?: string): string {
  const done = rows.filter((one) => before.includes(one.id) && one.confirmed && one.forecast?.to).sort((a, b) => a.forecast.to.localeCompare(b.forecast.to)).at(-1);
  if (done) return `${done.phase} ${day(done.forecast.to)}做完${start ? `，${row.phase}从 ${day(start)}起` : ''}。`;
  return earliest ? `需求卡上写 ${day(earliest)}起可开工${start ? `，试算从 ${day(start)}起` : ''}。` : '';
}

/** 确认承接撞上 409（5.31 节）：“没确认上：你打开以后，开发经理乙 10:12 把这段意向改成了 3 人、15 人天。下面已换成新值，看一遍再确认。” */
export function focusConflict(conflicts: Data[] = []): string {
  const changes = conflicts.filter((row) => ['people', 'personDays'].includes(row.field));
  const first = conflicts[0];
  const what = changes.length ? `把这个任务改成了 ${changes.map((row) => `${row.after} ${row.field === 'people' ? '人' : '人天'}`).join('、')}` : first?.text ?? '改了这个任务';
  return `没保存上：你打开以后，${first ? `${first.byName} ${String(first.at).slice(11, 16)} ` : ''}${what}。下面已换成新值，看一遍再分配。`;
}

/** 确认承接抽屉“负责人”下拉的初值：接口给的 owner 是算出来的负责人（没填的是池的组长），不在指定的人里的当“不填”，
 *  下拉才选得中“不填（……）”那一项（原来值对不上任何一项，下拉显示空白）。 */
export const ownerIn = (row: Data): string | null => row.named?.includes(row.owner) ? row.owner : null;

/** 谁的“我的承接”多一条：负责人；没填的是指定的第一个人；一个人都没指定的是池的组长。 */
function taker(row: Data, names: (id: string) => string, leader?: string) {
  return row.owner ? names(row.owner) : row.named?.length ? names(row.named[0]) : leader;
}

/** 确认承接的预览“确认以后”（5.31 节，原型 v11-intent.html）：这一段排在哪几天、占几人（排上了才写）；{班次}{池}还剩变化，接“；{下一班} 不变（N 人）”
 *  和“{类别}合计 a → b 人”；谁的“我的承接”多一条；首页“要你处理的”里这一条没了；这条需求还有几段意向。
 *  impact 是 POST /items/{id}/assignments?preview=true 的影响（各班类别合计），capacity 是 GET /capacity?level=pool（windows 里各班各池还剩几人）。
 *  viewer 是看的人的 id，waitingOn 是这一段等谁确认（打开时的负责人，没有的是池的组长）：是看的人写“你首页”，不是的写那个人的名字。 */
export function focusPreview({ item, row, cells, names, leader, pool, placed, impact, capacity, viewer, waitingOn }: {
  item: Data; row: Data; cells: { label: string; before: number; after: number }[]; names: (id: string) => string; leader?: string; pool?: string; placed?: { from: string; to: string };
  impact?: Data; capacity?: Data; viewer?: string; waitingOn?: string;
}) {
  const rest = intentsOf((item.assignments ?? []).filter((one: Data) => one.id !== row.id)).length;
  const owner = taker(row, names, leader);
  const named = (row.named ?? []).map(names);
  // 指定的人少于人数的，另几人先占待定席位（原型“开发 6、开发 7 和 1 个待定席位”）
  const seats = Math.max(0, Math.ceil(row.people ?? 0) - named.length);
  const who = named.length ? `（${seats ? `${list(named)} 和 ${seats} 个待定席位` : spaced(list(named), named.length > 1 ? '各一人' : '一人')}${owner ? `，${spaced(owner, '负责')}` : ''}）` : '';
  // 下一班不变、类别合计（原型“27.04 不变（4 人）。开发合计 7.4 → 5.4 人。”）
  const key = row.phase === '设计' ? 'se' : row.phase === '测试' ? 'test' : 'dev';
  const changed = (train: Data) => train.pools?.some((one: Data) => one.pool === row.pool && one.people?.[0] !== one.people?.[1]);
  const moved: Data | undefined = (impact?.trains ?? []).find(changed);
  const windows: Data[] = capacity?.windows ?? [];
  const next = moved && windows[windows.findIndex((window) => window.train === moved.train) + 1];
  const nextLeft = next && !(impact?.trains ?? []).some((train: Data) => train.train === next.train && changed(train)) ? next.pools?.[row.pool]?.people : undefined;
  const total = moved?.[key]?.people as [number | null, number | null] | undefined;
  const tail = [typeof nextLeft === 'number' ? `；${next!.train} 不变（${amount(nextLeft)} 人）` : '',
    total && total[0] != null && total[1] != null && total[0] !== total[1] ? `。${({ se: 'SE ', dev: '开发', test: '测试' } as Data)[key]}合计 ${amount(total[0])} → ${amount(total[1])} 人` : ''].join('');
  // 等谁确认：打开时的负责人；没指定负责人的是池的组长（5.31 节）。那个人首页“要你处理的”里这一条没了
  const waiting = viewer ? waitingOn : undefined;
  return [
    ...placed && row.people ? [`这一段算数了：${pool ? `${pool} ` : ''}${daySpan(placed.from, placed.to)}每天占 ${amount(row.people * (row.pct ?? 100) / 100)} 人${who}`
      + `${row.phase !== '配合测试' && row.personDays ? `，${amount(row.personDays)} 人天` : ''}。`] : [],
    ...cells.map((cell, index) => `${cell.label.replace(/^\S+以后 /, '')} ${amount(cell.before)} → ${amount(cell.after)} 人${index === 0 ? tail : ''}。`),
    // 看预览的人就是负责人的写“你的”（原型 v11-intent.html 是组长在看、负责人是开发 6）
    ...owner ? [viewer && owner === names(viewer) ? '你的“我的任务”多一条。' : `${spaced(owner, '的“我的任务”多一条。')}`] : [],
    ...waiting ? [waiting === viewer ? '你首页“今天要做”里这一条没了。' : `${spaced(names(waiting), '首页“今天要做”里这一条没了。')}`] : [],
    rest ? `${spaced(item.name, '还有')} ${rest} 个任务等分配。` : `${spaced(item.name, '的任务都分配了。')}`,
  ];
}

/** 确认承接的回执（5.31 节）：“已确认需求 C 在开发甲组的开发：开发 6、开发 7 各占一人，开发 6 负责，2 人 × 100%，10 人天，3 月 9～15 日，开始占人。……” */
export function focusReceipt({ item, row, pool, placed, cells, names, leader }: {
  item: Data; row: Data; pool?: string; placed?: { from: string; to: string }; cells: { label: string; before: number; after: number }[]; names: (id: string) => string; leader?: string;
}): string {
  const named = (row.named ?? []).map(names);
  const owner = taker(row, names, leader);
  const parts = [named.length ? `${spaced(list(named), named.length > 1 ? '各占一人' : '占一人')}${owner ? `，${spaced(owner, '负责')}` : ''}` : '',
    row.people && `${row.people} 人 × ${row.pct ?? 100}%`, row.phase !== '配合测试' && row.personDays && `${amount(row.personDays)} 人天`,
    placed && daySpan(placed.from, placed.to), '开始占人'].filter(Boolean);
  return `已分配${spaced(lead(item.name), '在')}${pool ? `${pool}的` : ''}${row.phase}：${parts.join('，')}。${focusPreview({ item, row, cells, names, leader }).join('')}`;
}
