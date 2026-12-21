import { predecessors } from '../core/assignment-forecast.ts';
import { onDays, shown, spaced } from '../core/wording.ts';
import { assignFinder } from './home-view.ts';
import { canSwap } from './swap-view.ts';
import { cotestLine, day, daySpan, expectedComparison, overloadTip, partsText, people, reach, rideSummary, tightest, type Data } from './v2-view.ts';
export { cotestLine } from './v2-view.ts';

export type CardAction = { label: string; kind?: 'assign' | 'swap' | 'start' | 'finish' | 'actual' | 'remaining' | 'intake' | 'join' | 'readiness' | 'edit' | 'new' | 'estimate' | 'choose'; item?: string; row?: string; person?: string; href?: string };
export type Card = { key: string; title: string; body?: string; primary?: CardAction; secondary?: CardAction; href?: string; link?: string; rows?: { id: string; name: string; status: string; text: string; expected?: string }[]; more?: number; note?: string };
type Input = { actor?: Data; roles: string[]; level: number; people: Data[]; items: Data[]; mine: Data[]; pools: Data[]; today: string;
  queue?: Data; capacity?: Data; load?: Data; personCapacity?: Data; overview?: Data; readiness?: Data; permissions?: Data; intake?: Data; joins?: Data; workdays?: readonly string[] };

const url = (item: string) => `#items/${encodeURIComponent(item)}`;
const taskName = (row: Data) => spaced(row.itemName, `的${row.phase}`);
export function homeCardTitle(title: string, items: Data[]): string {
  if (title.replaceAll(' ', '').length <= 25) return title;
  const name = items.map((item) => item.name as string).filter((name) => title.includes(name)).sort((a, b) => b.length - a.length)[0];
  if (!name) return title;
  const room = 24 - title.replace(name, '').replaceAll(' ', '').length;
  if (room < 1) return title;
  let shortened = '';
  for (const char of name) {
    if (shortened.replaceAll(' ', '').length >= room) break;
    shortened += char;
  }
  return title.replace(name, `${shortened.trimEnd()}…`);
}
const groupText = (row: Data) => `${row.poolName ?? '还没定组'} · 每天 ${row.pct}%`;
const live = (row: Data) => row.confirmed && !row.cancelledOn && !row.forecast?.finished;
const sorted = (rows: Data[], key: 'from' | 'planEnd') => [...rows].sort((a, b) => (a.forecast?.[key] ?? '').localeCompare(b.forecast?.[key] ?? '') || a.id.localeCompare(b.id));

export function allTasks(items: Data[]): Data[] {
  return items.flatMap((item) => (item.assignments ?? []).map((row: Data) => ({ ...row, itemName: item.name, committedTrain: item.committedTrain, itemId: item.id })));
}

export function joined(items: Data[], me?: string): Data[] {
  return me ? allTasks(items).filter((row) => live(row) && row.named?.includes(me) && row.owner !== me) : [];
}

export function waitingTasks(items: Data[], pools: Data[]): Data[] {
  return allTasks(items.filter((item) => item.decision === '已接纳' && !item.closed && !item.boardedTrain && item.status !== '已完成'))
    .filter((row) => row.phase !== '配合测试' && !row.confirmed && !row.cancelledOn)
    .map((row) => ({ ...row, poolName: pools.find((pool) => pool.id === row.poolId && !pool.pending)?.name }));
}

export function waitingCard(row: Data): Card {
  const size = row.people && row.personDays ? `${row.people} 人，${people(row.personDays)} 人天。` : '还没填人数和人天。';
  return { key: `assign-${row.id}`, title: `${taskName(row)}还没定${row.poolName ? '人' : '组'}`,
    body: `${row.poolName ? `${row.poolName}，` : ''}${size}还没分配，不占人。`,
    primary: { label: '分配', kind: 'assign', item: row.itemId, row: row.id }, secondary: { label: '看需求', href: url(row.itemId) }, href: url(row.itemId) };
}

export function pickSwap(rows: Data[], pools: Data[], person: string, shortage: number): Data | undefined {
  return rows.filter((row) => row.named?.includes(person) && canSwap(row, pools.find((pool) => pool.id === row.poolId)))
    .sort((a, b) => Number(a.pct < shortage) - Number(b.pct < shortage)
      || (a.pct >= shortage ? a.pct - b.pct : b.pct - a.pct)
      || String(b.committedTrain ?? '').localeCompare(String(a.committedTrain ?? '')) || a.id.localeCompare(b.id))[0];
}

const links = (entries: [string, string][]): CardAction[] => entries.map(([label, href]) => ({ label, href }));
function commonLinks(roles: string[], leader: boolean): CardAction[] {
  if (roles.includes('产品')) return [{ label: '提需求', kind: 'new' }, { label: '先算一下', kind: 'estimate' }, ...links([['看全部需求', '#items']])];
  if (roles.some((role) => ['开发', 'SE', '测试'].includes(role))) return links([['我的任务', '#my-tasks'], ['我的组', '#my-group']]);
  if (leader) return links([['我的组', '#my-group'], ['名单和请假', '#people/roster'], ['各组设置', '#settings/pools']]);
  if (roles.includes('测试经理')) return links([['各组人手', '#people'], ['日历参数', '#settings/calendar']]);
  if (roles.includes('开发经理')) return links([['排序会', '#queue'], ['日历参数', '#settings/calendar'], ['导入和导出', '#settings/transfer']]);
  if (roles.includes('管理员')) return links([['名单和请假', '#people/roster'], ['角色和等级', '#settings/levels'], ['改动记录', '#settings/changes']]);
  return [];
}

function taskCard(row: Data, today: string, workdays: readonly string[]): Card | undefined {
  const f = row.forecast ?? {};
  const title = taskName(row);
  const link = url(row.itemId);
  if (row.phase === '配合测试') {
    if (!f.finished || row.actualPersonDays != null) return undefined;
    const n = (row.people ?? 1) * row.pct / 100 * workdays.filter((date) => date >= f.from && date <= f.to).length;
    return { key: row.id, title: `${title}做完了，实际人天等你确认`, body: `按计划是 ${people(n)} 人天，对就确认，不对改一下。`, primary: { label: '确认实际人天', kind: 'actual', item: row.itemId, row: row.id } };
  }
  if (!live(row)) return undefined;
  if (!row.actualStart) {
    if (!f.from || f.from > today) return undefined;
    return { key: row.id, title: `${title}${f.late ? '该开始了，还没点开始' : '今天该开始'}`, body: `${groupText(row)} · 计划 ${day(f.from)}开始。`,
      primary: { label: '开始', kind: 'start', item: row.itemId, row: row.id }, secondary: { label: '看需求', href: link } };
  }
  const due = f.planEnd ?? f.to;
  const late = f.overdue || due < today;
  const dueNow = late || due === today;
  return { key: row.id, title: late ? `${title}过了预计完成日` : dueNow ? `${title}预计今天做完` : `正在做${title}，预计 ${day(due)}做完`,
    body: dueNow ? `${late ? `计划 ${day(due)}做完，还没点完成。` : ''}做完了点完成；没做完，更新剩余天数。` : `${groupText(row)} · ${day(row.actualStart)}开始。`,
    primary: { label: '完成', kind: 'finish', item: row.itemId, row: row.id }, secondary: { label: '更新剩余天数', kind: 'remaining', item: row.itemId, row: row.id } };
}

function period(incidents: Data[], days: readonly string[]) {
  const dates = [...new Set(incidents.map((incident) => incident.date as string))].sort();
  let end = 0;
  while (end + 1 < dates.length && days.indexOf(dates[end + 1]) === days.indexOf(dates[end]) + 1) end++;
  return `${daySpan(dates[0], dates[end])}${end + 1 < dates.length ? '等' : ''}`;
}

function overloadedCard(incidents: Data[], input: Input, rows: Data[], self = false): Card {
  const issue = incidents[0];
  const group = input.pools.find((pool) => pool.id === issue.pool);
  const dates = period(incidents, input.load?.days ?? []);
  const shortage = Math.max(...incidents.map((one) => one.shortage));
  const ids = new Set(incidents.flatMap((one) => one.assignments));
  const affected = rows.filter((row) => ids.has(row.id));
  const sources = affected.map((row) => `${row.itemName} ${row.pct}%`).join('、');
  const href = `#people?pool=${encodeURIComponent(issue.pool)}${issue.person ? `&person=${encodeURIComponent(issue.person)}` : ''}`;
  if (issue.person) {
    const person = issue.personName ?? issue.person;
    const leave = incidents.some((row) => row.cause === '请假和已有安排冲突');
    const pct = Math.max(...incidents.map((row) => input.personCapacity?.days.find((one: Data) => one.date === row.date)?.persons?.[issue.person]?.occupied ?? 0));
    const swap = pickSwap(affected, input.pools, issue.person, shortage * 100);
    const support = affected.find((row) => row.phase === '配合测试');
    const name = self ? '你' : person;
    const when = self && issue.date === input.today && incidents.length === 1 ? '你今天' : onDays(name, dates);
    const why = leave ? affected.map((row) => `${taskName(row)}，每天 ${row.pct}%。`).join('') : `${sources || '需求外的工作'}${affected.length > 1 ? ' 叠在一起' : ''}，超出 ${people(shortage * 100)}%。`;
    return { key: `person-${issue.person}`, title: `${when}${leave ? '请假，还排着任务' : `已排 ${pct} %`.replace(' %', '%')}`,
      body: `${why}${self ? `要${leave ? '改安排' : '换人'}，找${group?.leaderName ?? '组长'}。` : ''}`, href: self ? '#my-tasks' : href,
      primary: self ? undefined : swap ? { label: '换人', kind: 'swap', item: swap.itemId, row: swap.id, person: issue.person }
        : support ? { label: '改分配', kind: 'assign', item: support.itemId, row: support.id } : { label: '看本组安排', href },
      secondary: self ? undefined : { label: '看这个人', href }, link: self ? '看我的任务' : undefined };
  }
  const forced = affected.filter((row) => row.forced).map((row) => `${row.itemName} 是${row.forcedBy ? input.people.find((person) => person.id === row.forcedBy)?.name ?? row.forcedBy : '组长'}超额安排的。`).join('');
  return { key: `pool-${issue.pool}`, title: `${onDays(group?.name ?? issue.poolName, dates)}每天超出 ${people(shortage)} 人的工作量`,
    body: `${sources ? `${sources} 叠在一起。` : ''}${forced}${group?.source === '按人数' && !self && !input.roles.includes('开发经理') ? `${group.name}按人数算，没有指定的人，不能换人。` : ''}`,
    href, primary: { label: '看本组安排', href: input.roles.includes('测试经理') ? href : '#my-group' }, link: '看各组人手' };
}

export function homeCards(input: Input) {
  const { actor, roles, level, people: roster, items, mine, pools, today, workdays = [], load, capacity, overview } = input;
  const me = actor?.id;
  const todayCards: Card[] = [], watch: Card[] = [];
  const add = (card: Card, need: number, reason?: string) => {
    if (level >= need) todayCards.push(card);
    else watch.push({ ...card, body: `${card.body ?? ''}${reason ?? ''}`, primary: undefined, secondary: undefined });
  };
  const ownedPools = pools.filter((pool) => pool.leader === me && !pool.pending);
  const ownIds = new Set(ownedPools.map((pool) => pool.id));
  const managed = new Set([...ownIds, ...roles.includes('测试经理') ? pools.filter((pool) => pool.category === '测试').map((pool) => pool.id) : []]);
  const isManager = roles.includes('开发经理');
  const all = allTasks(items);
  const related = joined(items, me);
  const involved = [...mine, ...related];
  const current = capacity?.windows?.[0]?.train;
  const trains: Data[] = overview?.trains ?? capacity?.trains ?? [];
  const dated = trains.find((one) => one.train === current);
  const context = { trains, today, pools };
  if (dated && (ownedPools.length || isManager || roles.includes('测试经理') || !actor)) {
    watch.push({ key: 'current', title: partsText(rideSummary(undefined, items, context, current)),
      body: `${day(dated.seal)}封版，还有 ${capacity?.windows?.[0]?.days?.length ?? 0} 个工作日；${day(dated.release)}发布。`, href: `#overview/${current}`, link: `看 ${current}` });
  }
  if (!actor) return { today: todayCards, watch, links: [], empty: '选身份以后，这里显示要你做的事' };
  const newcomer = input.intake?.intakes?.find((entry: Data) => entry.person.id === me);
  if (newcomer) watch.unshift({ key: 'newcomer', title: '你还没分到组', body: newcomer.handlers?.length ? `可以找 ${newcomer.handlers.map((one: Data) => one.name).join('、')}。` : '还没有能办理的人，管理员登录以后会看到。', href: '#my-group', link: '看我的组' });
  const requested = items.filter((item) => item.proposer === actor.name || item.proposer === me);
  if (roles.includes('产品')) for (const item of requested.filter((row) => row.decision === '退回')) add({ key: `edit-${item.id}`, title: spaced(item.name, '退回来了，要你补充'),
    body: `退回原因：${item.rejectReason ?? item.reason ?? '未填写'}。`, primary: { label: '补充需求', kind: 'edit', item: item.id } }, 1);
  const finder = assignFinder(input.permissions, roster);
  for (const row of waitingTasks(items, pools).filter((row) => ownIds.has(row.poolId) || roles.includes('测试经理') && row.phase === '测试' && !row.poolName)) {
    const group = pools.find((pool) => pool.id === row.poolId);
    add(waitingCard(row), 3, `分配要 3 级，可以找 ${finder(group?.category ?? '测试', group?.leader === me && level < 3 ? undefined : group?.leader)}。`);
  }
  const incidents: Data[] = (load?.overloads ?? []).filter((row: Data) => load?.days?.includes(row.date) && row.date >= today);
  const assignmentGate = (poolId: string) => {
    const group = pools.find((pool) => pool.id === poolId);
    return `分配要 3 级，可以找 ${finder(group?.category ?? '开发', group?.leader === me ? undefined : group?.leader)}。`;
  };
  const personGroups = new Map<string, Data[]>(), poolGroups = new Map<string, Data[]>();
  for (const issue of incidents) {
    const target = issue.person ? personGroups : poolGroups;
    const id = issue.person ?? issue.pool;
    target.set(id, [...target.get(id) ?? [], issue]);
  }
  for (const group of personGroups.values()) if (managed.has(group[0].pool)) add(overloadedCard(group, input, all), 3, assignmentGate(group[0].pool));
  const personPools = new Set([...personGroups.values()].flat().map((row) => row.pool));
  for (const [id, group] of poolGroups) if (managed.has(id) && !personPools.has(id)) add(overloadedCard(group, input, all), 3, assignmentGate(id));
  for (const row of all.filter((row) => ownIds.has(row.poolId) && row.forecast?.overdue && row.owner !== me)) add({ key: `overdue-${row.id}`,
    title: `${taskName(row)}过了预计完成日`, body: `计划 ${day(row.forecast.planEnd)}做完，${spaced(row.ownerName ?? '负责人', '还没点完成')}。`,
    primary: { label: '看任务', href: url(row.itemId) } }, 3);
  for (const entry of input.intake?.intakes ?? []) if (entry.handlers?.some((who: Data) => who.id === me) && entry.person.id !== me) add({ key: `intake-${entry.person.id}`,
    title: spaced(entry.person.name, '新加入，还没分组'), body: `${entry.since.slice(11, 16)}自己加入，${entry.pool ? `选了${entry.pool.name}` : '没选组'}。分到组以前不算进组里人手。`,
    primary: { label: '分到组', kind: 'intake', person: entry.person.id }, secondary: { label: '不分组', kind: 'intake', person: entry.person.id } }, 3);
  if (isManager) {
    const waiting = input.queue?.waiting ?? items.filter((item) => item.decision === '待接纳');
    if (waiting.length) add({ key: 'queue', title: waiting.length === 1 ? spaced(waiting[0].name, '等确认排期') : `${waiting.length} 条需求等确认排期`,
      body: waiting.length === 1 ? `${waiting[0].proposer ?? items.find((item) => item.id === waiting[0].id)?.proposer}提；${waiting[0].trial?.train ? `预计赶得上 ${waiting[0].trial.train}。` : '还没定哪个组做，确认排期时选组。'}` : `${waiting.slice(0, 3).map((row: Data) => row.name).join('、')}${waiting.length > 3 ? ` 等 ${waiting.length} 条` : ''}`,
      primary: { label: '去排序会', href: '#queue' } }, 3);
    for (const train of trains) {
      const waitingSeal = items.filter((item) => item.withTrain && item.decision === '已接纳' && !item.boardedTrain && !item.closed && (item.committedTrain === train.train || item.train === train.train));
      if (train.seal && today >= train.seal && waitingSeal.length) add({ key: `seal-${train.train}`, title: `${train.train} ${today === train.seal ? '今天封版' : '过了封版日'}，还有 ${waitingSeal.length} 条没定`, body: '逐条定上车还是没赶上。',
        primary: { label: '去封版检查', href: `#overview/${train.train}?check=1` } }, 4);
      const boarded = items.filter((item) => item.boardedTrain === train.train && item.status === '待发布');
      if (train.awaitingRelease && boarded.length) add({ key: `release-${train.train}`, title: `${train.train} 等确认发布`, body: `${boarded.length} 条需求已上车。计划 ${day(train.release)}发布，还没填实际发布日。`, primary: { label: '填实际发布日', href: `#overview/${train.train}` } }, 4);
    }
  }
  if (roles.includes('管理员')) {
    const pending: Data[] = (input.joins?.requests ?? []).filter((row: Data) => row.status === '待批');
    if (pending.length) add({ key: 'join', title: pending.length === 1 ? `${pending[0].name}申请加入，角色是${pending[0].pending.join('、')}` : `${pending.length} 条加入申请等你批`,
      body: pending.slice(0, 3).map((row) => `${row.name}：${row.pending.join('、')}`).join('；'), primary: pending.length === 1 ? { label: '审批', kind: 'join', row: pending[0].id } : { label: '审批', href: '#settings/levels' } }, 5);
  }
  const dueOrder = (row: Data) => row.forecast?.late ? 0 : !row.actualStart && row.phase !== '配合测试' ? 1 : row.forecast?.overdue || row.forecast?.planEnd === today ? 2 : row.phase === '配合测试' ? 3 : 4;
  for (const row of sorted(mine, 'planEnd').sort((a, b) => dueOrder(a) - dueOrder(b))) {
    const card = taskCard(row, today, workdays);
    if (card) add(card, 2);
  }
  const pending: Data[] = (input.readiness?.items ?? []).filter((item: Data) => item.status === 'todo');
  const required = pending.filter((row) => row.required);
  if (pending.length) add({ key: 'readiness', title: required.length ? `准备清单还差 ${required.length} 项` : `准备清单还有 ${pending.length} 项可以补`,
    body: `${(required.length ? required : pending).map((row) => row.title.replace(/^确认 \d+ 年度的/, '')).join('、')}还没确认。`, primary: { label: '打开清单', kind: 'readiness' } }, 3);
  if (personGroups.has(me)) watch.push(overloadedCard(personGroups.get(me)!, input, all, true));
  const working = involved.filter((row) => live(row) && (row.phase === '配合测试' ? !!row.forecast?.from && row.forecast.from <= today : row.owner !== me && row.actualStart));
  for (const row of sorted(working, 'planEnd')) watch.push({ key: `watch-${row.id}`, title: row.phase === '配合测试' ? `你在跟${taskName(row)}，到 ${day(row.forecast.to)}` : `你在做${taskName(row)}，预计 ${day(row.forecast.planEnd)}做完`,
    body: `${groupText(row)}。${row.phase === '配合测试' ? cotestLine(row, all) : `负责人是${row.ownerName}，开始、完成由负责人点。`}`, href: url(row.itemId), link: `看${row.itemName}` });
  const upcoming = sorted(involved.filter((row) => live(row) && !row.actualStart && row.forecast?.from && !working.includes(row)
    && (row.forecast.from > today || row.owner !== me)), 'from');
  upcoming.slice(0, 3).forEach((row, index) => {
    const siblings = all.filter((entry) => entry.itemId === row.itemId);
    const previous = siblings.filter((entry) => predecessors(row as any, siblings as any).includes(entry.id));
    const early = row.owner === me && row.phase !== '配合测试' && previous.length > 0 && previous.every((entry) => entry.forecast?.finished);
    const title = row.owner !== me && row.forecast.from <= today ? `${taskName(row)}计划 ${day(row.forecast.from)}开始，等${row.ownerName}点开始`
      : early ? `${taskName(row)}可以提前开始` : `接下来：${onDays(taskName(row), day(row.forecast.from))}开始`;
    const pre = previous.filter((entry) => !entry.forecast?.finished);
    const extra = row.phase === '配合测试' ? cotestLine(row, siblings) : pre.length ? `要先等${[...new Set(pre.map((entry) => entry.phase))].join('、')}做完（${day(pre.map((entry) => entry.forecast?.to).filter(Boolean).sort().at(-1))}）。` : '';
    const active = involved.filter((entry) => entry.id !== row.id && live(entry) && entry.actualStart && entry.forecast?.days?.includes(today));
    const earlyBody = `计划 ${day(row.forecast.from)}开始，要先做完的都做完了。${active.length ? `你今天手里还有${active.map((entry) => `${entry.itemName}（${entry.pct}%）`).join('、')}，提前开始会叠在一起。` : '你今天手里没有别的事。'}`;
    watch.push({ key: `next-${row.id}`, title, body: early ? earlyBody : `${groupText(row)} · 到 ${day(row.forecast.to)}。${extra}`, href: '#my-tasks', link: '看我的任务', more: index === 2 ? Math.max(0, upcoming.length - 3) : undefined });
  });
  for (const row of mine.filter((row) => row.phase === '设计' && live(row))) {
    const devs = all.filter((entry) => entry.itemId === row.itemId && entry.phase === '开发' && !entry.actualStart && !entry.cancelledOn);
    if (devs.length) watch.push({ key: `design-${row.id}`, title: `${devs.length} 个开发任务在等你的设计`, body: `${row.itemName}：${devs.map((one) => one.poolName).join('、')}的开发。你的设计预计 ${day(row.forecast.planEnd)}做完。`, href: url(row.itemId), link: `看${row.itemName}` });
  }
  const fullTests = (capacity?.trains ?? []).filter((train: Data) => train.fullTestDays?.some((date: string) => load?.days?.includes(date)));
  const skipped = new Set(fullTests.flatMap((train: Data) => train.fullTestDays));
  const freeGroups = ownedPools.filter((pool) => !poolGroups.has(pool.id) && !personPools.has(pool.id)).flatMap((pool) => {
    const dates = (input.personCapacity?.days ?? capacity?.days ?? []).filter((row: Data) => load?.days?.includes(row.date)
      && !(pool.category === '测试' && skipped.has(row.date)));
    const values = dates.map((row: Data) => row.pools[pool.id]?.remaining ?? null);
    const valid = values.filter((value: number | null): value is number => value != null);
    return valid.length ? [{ pool, minimum: Math.min(...valid), note: tightest(values, dates.map((row: Data) => row.date)), varied: valid.some((value: number) => value !== valid[0]) }] : [];
  });
  const freeNotes = freeGroups.filter(({ varied }) => varied).map(({ pool, note }) => `${freeGroups.length > 1 ? `${pool.name} ` : ''}${note}`);
  const skipNote = fullTests.length && freeGroups.some(({ pool }) => pool.category === '测试') ? `，不算 ${fullTests.map((train: Data) => train.train).join('、')} 全量测试的日子` : '';
  if (freeGroups.length) watch.push({ key: 'free', title: freeGroups.length === 1 ? `${freeGroups[0].pool.name}每天还可安排 ${people(freeGroups[0].minimum)} 人的工作量` : freeGroups.map(({ pool, minimum }, index) => `${pool.name}${index === 0 ? '每天还可安排' : ''} ${people(minimum)} 人`).join('，'),
    body: `接下来 10 个工作日${skipNote}${skipNote ? '。' : freeNotes.length ? '，' : ''}${freeNotes.length ? `${freeNotes.join('；')}。` : skipNote ? '' : '每天一样。'}`, href: '#my-group', link: '看我的组' });
  for (const train of fullTests) {
    const full: string[] = train.fullTestDays;
    const totals = capacity?.shared?.find((one: Data) => one.train === train.train && one.category === '测试')?.totals ?? {};
    const groups = ownedPools.filter((pool) => pool.category === '测试' && totals[pool.id] > 0);
    if (groups.length) watch.push({ key: `full-test-${train.train}`, title: `${train.train} 全量测试 ${daySpan(full[0], full.at(-1))}，不能挪`,
      body: groups.map((pool) => `${pool.name}这 ${full.length} 天每天 ${people(totals[pool.id] / 100 / full.length)} 人，共 ${people(totals[pool.id] / 100)} 人天。`).join(''), href: '#my-group', link: '看我的组' });
    if (!roles.includes('测试经理')) continue;
    const days: Data[] = (input.personCapacity?.days ?? []).filter((date: Data) => full.includes(date.date));
    const shortages = days.flatMap((date: Data) => Object.keys(totals).flatMap((id) => {
      const need = (date.sources?.[id]?.find((source: Data) => source.id === `${train.train}-全量测试`)?.amount ?? 0) / 100;
      const arrived = date.pools?.[id]?.capacity ?? 0;
      return arrived < need ? [{ date: date.date, id, need, arrived, persons: date.persons }] : [];
    }));
    if (shortages.length) {
      const dates = [...new Set<string>(shortages.map((one) => one.date))];
      const ids = [...new Set(shortages.map((one) => one.id))];
      const notes = ids.map((id) => {
        const missing = shortages.filter((one) => one.id === id);
        const absent = roster.filter((person) => person.poolId === id).flatMap((person) => {
          const away = missing.filter((one) => one.persons?.[person.id]?.unavailable).length;
          return away ? [`${person.name} 那 ${away} 天请假`] : [];
        });
        const need = Math.max(...missing.map((one) => one.need)), arrived = Math.min(...missing.map((one) => one.arrived));
        return `${ids.length > 1 ? `${pools.find((pool) => pool.id === id)?.name}：` : ''}每天要 ${people(need)} 人，只到 ${people(arrived)} 人${absent.length ? `：${absent.join('、')}` : ''}。`;
      });
      watch.push({ key: `full-test-short-${train.train}`, title: `${train.train} 全量测试 ${daySpan(dates[0], dates.at(-1))}人手不够`,
        body: notes.join(''), href: '#people', link: '看各组人手' });
    }
  }
  if (roles.includes('测试经理') && current) {
    const tests = items.filter((item) => item.committedTrain === current || item.train === current).flatMap((item) => (item.assignments ?? []).filter((row: Data) => row.phase === '测试' && !row.forecast?.finished).map((row: Data) => ({ item, row })));
    if (tests.length) watch.push({ key: 'tests', title: `${current} 有 ${new Set(tests.map(({ item }) => item.id)).size} 条需求测试没做完`, body: tests.map(({ item, row }) => `${item.name}：${row.confirmed ? `${row.names?.join('、') || row.poolName}，${daySpan(row.forecast?.from, row.forecast?.to)}` : `测试还没定${row.poolId && !pools.find((pool) => pool.id === row.poolId)?.pending ? '人' : '组'}`}`).join('；') + '。', href: '#items', link: '看需求' });
  }
  if (isManager) {
    const nextTrain = trains.find((train) => current && train.train > current && train.depart !== false)?.train;
    const late = items.filter((item) => [current, nextTrain].includes(item.committedTrain) && item.committedTrain && reach(item, context).kind === 'late');
    if (late.length) watch.push({ key: 'late', title: late.length === 1 ? spaced(late[0].name, '预计赶不上') : `${late.length} 条需求预计赶不上`, body: late.map((item) => `${item.name}：${reach(item, context).short}`).join('；'), href: '#items', link: '看需求' });
    const overs = [...poolGroups.values()].map((rows) => overloadedCard(rows, input, all));
    if (overs.length) watch.push({ key: 'manager-overload', title: overs.length === 1 ? overs[0].title : `${overs.length} 个组有几天超出`, body: overs.map((card) => overs.length === 1 ? card.body : card.title).join('；'), href: '#people', link: '看各组人手' });
  }
  if (roles.includes('产品')) {
    const own = requested.filter((item) => item.type === '需求');
    const scored = own.map((item) => ({ item, conclusion: reach(item, { ...context, overload: overloadTip(item, input.personCapacity?.overloads, input.personCapacity?.windows) }) }));
    const order = (entry: typeof scored[number]) => entry.conclusion.kind === 'late' ? 0 : entry.conclusion.kind === 'risk' ? 1 : expectedComparison(entry.item, trains)?.startsWith('比期望晚') ? 2 : 3;
    const stages = ['待接纳', '待分配', '待设计', '设计中', '待开发', '开发中', '待测试', '测试中', '待上车', '待发布', '已发布'];
    const stage = (item: Data) => stages.includes(item.status) ? stages.indexOf(item.status) : stages.length;
    const reasons = new Map<string, string>();
    const rows = scored.sort((a, b) => order(a) - order(b) || stage(a.item) - stage(b.item)).slice(0, 6).map(({ item, conclusion }) => {
      const train = trains.find((one) => one.train === item.train);
      const expected = expectedComparison(item, trains);
      let text = item.decision === '待接纳' ? '确认排期时定。还没定哪个组做' : item.withTrain === false ? conclusion.text
        : conclusion.kind === 'ok' && train?.release ? `${day(train.release)}发布，${conclusion.text}`
        : conclusion.kind === 'risk' && train?.release ? `有风险：${day(train.release)}发布（${item.train}）。${conclusion.short.split('，').slice(1).join('，')}`
        : conclusion.kind === 'open' && train?.release ? conclusion.short.replace(`最早 ${item.train}`, `最早 ${day(train.release)}发布（${item.train}）`) : conclusion.text;
      const reason = conclusion.kind === 'risk' ? conclusion.short.split('，').slice(1).join('，') : conclusion.short.match(/，([^，]+)，可能更晚$/)?.[1];
      if (reason && text.includes(reason)) {
        const previous = reasons.get(reason);
        if (previous) text = text.replace(reason, `原因同${previous}`);
        else reasons.set(reason, item.name);
      }
      return { id: item.id, name: item.name, status: shown(item.status), text: text || shown(item.status), expected };
    });
    watch.unshift({ key: 'product', title: `我提的需求 · ${own.length} 条`, rows, more: Math.max(0, own.length - 6), href: '#items', note: own.every((item) => !item.expectedRelease) ? `${own.length} 条都没填期望日期，不比早晚。` : undefined });
  }
  return { today: todayCards, watch, links: commonLinks(roles, ownedPools.length > 0), empty: working.length ? '今天没有要你在看板上点的，手里的活见下面。' : '今天没有要你做的事。' };
}
