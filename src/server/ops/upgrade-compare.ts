// 升级前后逐项对照。旧数用 1.x 的代码算，新数用 2.0.0 的核心算；对不上的都要说得出原因，说不出的单独列。
import { departingTrains, type DatedTrain } from '../../core/calendar.ts';
import type { Assignment, Item } from '../../core/model.ts';
import type { Snapshot } from '../../data/replay.ts';
import type { Day, Id, State, Target, Task } from '../../plan/types.ts';
import type { Upgraded } from '../../plan/upgrade.ts';

/** 新核心算出来的东西里，对照用到的几样。 */
export interface Calc {
  shift: Record<Id, { release: Day; seal: Day; testFrom: Day | null; crowdFrom: Day | null }>;
  codeBy(shiftId: Id, componentId: Id | null): Day;
  pday(personId: Id, date: Day): Load;
  gday(groupId: Id, date: Day): Load;
  leave(personId: Id, date: Day): object | null | undefined;
  stalled(task: Task): boolean;
}
interface Load { cap: number; used: number; items: { key: string; ratio: number }[] }

export interface Total { label: string; before: string; after: string; why?: string }
export interface Difference { id: string; name: string; before: string; after: string; why: string }
export interface Comparison {
  totals: Total[];
  /** 比了几个班次、几个人日、几个组日，其中几个一样 */
  shifts: { n: number; same: number }; people: { n: number; same: number }; groups: { n: number; same: number };
  differences: Difference[];
  /** 说不出原因的有几条：不是 0 就先别升级 */
  unexplained: number;
}

export const UNKNOWN = '原因不明，请暂缓升级';
const short = (date: Day) => `${+date.slice(5, 7)} 月 ${+date.slice(8, 10)} 日`;

/** 连着的工作日合成一段。 */
function ranges(days: readonly Day[], all: readonly Day[]): string {
  const at = new Map(all.map((date, index) => [date, index])), out: [Day, Day][] = [];
  for (const date of [...days].sort()) {
    const tail = out[out.length - 1];
    if (tail && at.get(date) === at.get(tail[1])! + 1) tail[1] = date;
    else out.push([date, date]);
  }
  return out.length ? out.map(([from, to]) => from === to ? short(from) : `${short(from)}～${short(to)}`).join('、') : '不占';
}

export function compare({ old, calendar, capacity, commits, state }: Upgraded, calc: Calc): Comparison {
  const { today } = state, differences: Difference[] = [];
  const add = (id: string, name: string, before: string, after: string, why: string) => { differences.push({ id, name, before, after, why }); };
  const days = calendar.workdays.between(today, calendar.workdays.range.to);

  /* ---------- 班次的日子 ---------- */
  const cloud = Object.keys(state.components)[0] ?? null, shifts = { n: 0, same: 0 };
  for (const one of calendar.trains) {
    if ('problem' in one) continue;
    const next = calc.shift[one.train];
    if (!next) { add(one.train, `班次 ${one.train}`, one.release, '没有', UNKNOWN); continue; }
    const pairs: [string, Day, Day | null][] = [['发布日', one.release, next.release], ['众测', one.crowd, next.crowdFrom], ['全量测试', one.fullTestDays[0], next.testFrom], ['封版日', one.seal, next.seal],
      ...cloud ? [['云侧封版日', one.cloudSeal, calc.codeBy(one.train, cloud)] as [string, Day, Day]] : []];
    for (const [label, before, after] of pairs) {
      shifts.n++;
      if (before === after) shifts.same++;
      else add(one.train, `班次 ${one.train} ${label}`, before, after ?? '没有', UNKNOWN);
    }
  }

  /** 开工了、点了名的还不够数 */
  const short = (task: Task | undefined) => !!task && task.state === '进行中' && task.people.length > 0 && task.people.length < task.count;
  /* ---------- 每人、每组、每天 ---------- */
  const rows = new Map<string, { item: Item; row: Assignment }>();
  for (const { value: item } of old.items.values()) for (const row of item.assignments ?? []) rows.set(row.id, { item, row });
  // 同一件事两边的叫法：全量测试按“班次 + 哪一种”，预留动用过的拆成了几段，合回原来那条
  const oldKey = (key: string) => key.replace(/-全量测试$/, ':全量测试').replace(/-开发修问题$/, ':开发修复');
  const newKey = (key: string) => {
    const share = /^(.*):(全量测试|开发修复):.*$/.exec(key);
    return share ? `${share[1]}:${share[2]}` : state.tasks[key] || old.parallel.has(key) ? key : key.replace(/-\d+$/, '');
  };
  const sources = new Map<string, { before: Set<Day>; after: Set<Day>; uneven: boolean }>();
  const people = { n: 0, same: 0 }, groups = { n: 0, same: 0 }, caps = new Map<string, Day[]>();
  // 全量测试和按人天均摊的，1.2.0 每天取整到 1%、多出来的给前几天，2.0.0 不取整或按人数取整
  const loose = (key: string) => !rows.has(key);
  let drift = 0;
  function check(count: { n: number; same: number }, id: string, name: string, date: Day, before: { cap: number; items: [string, number][] }, after: Load) {
    count.n++;
    const was = new Map<string, number>(), now = new Map<string, number>();
    for (const [key, amount] of before.items) if (amount) was.set(oldKey(key), (was.get(oldKey(key)) ?? 0) + amount);
    for (const { key, ratio } of after.items) if (ratio) now.set(newKey(key), (now.get(newKey(key)) ?? 0) + ratio);
    let same = before.cap === after.cap;
    if (!same) {
      const key = JSON.stringify([id, name, before.cap, after.cap]);
      caps.set(key, [...caps.get(key) ?? [], date]);
    }
    for (const key of new Set([...was.keys(), ...now.keys()])) {
      const a = was.get(key) ?? 0, b = now.get(key) ?? 0;
      if (a === b) continue;
      same = false;
      if (count === groups && loose(key)) drift += b - a;
      const seen = sources.get(key) ?? { before: new Set(), after: new Set(), uneven: false };
      if (a) seen.before.add(date);
      if (b) seen.after.add(date);
      // 请假那天不占，不算说不清
      const off = short(state.tasks[key]) || state.tasks[key]?.people.some((person) => calc.leave(person, date));
      if (a && b && !off && !(loose(key) && Math.abs(a - b) <= Math.max(1, a * 0.01))) seen.uneven = true;
      sources.set(key, seen);
    }
    if (same) count.same++;
  }
  for (const date of days) {
    const day = capacity.daily.get(date)!;
    for (const [id, { cap, occ }] of Object.entries(day.persons)) check(people, id, old.people.get(id)!.value.name, date, { cap, items: occ.map(({ src, pct }) => [src, pct]) }, calc.pday(id, date));
    for (const [id, { cap }] of Object.entries(day.pools)) check(groups, id, old.pools.get(id)!.value.name, date, { cap, items: (day.sources?.[id] ?? []).map((one) => [one.id, one.amount]) }, calc.gday(id, date));
  }

  for (const [key, dates] of caps) {
    const [id, name, before, after] = JSON.parse(key);
    add(id, `${name}的产能，${ranges(dates, days)}`, `${before}%`, `${after}%`, UNKNOWN);
  }

  /** 这条任务的日子为什么和旧版不一样；前面的任务变了，后面的跟着变。 */
  function reason(id: string, seen = new Set<string>()): string {
    const found = rows.get(id), task = state.tasks[id];
    if (!found || !task || seen.has(id)) return '';
    seen.add(id);
    const forecast = capacity.forecasts.get(found.item.id)?.get(id), change = sources.get(id), why: string[] = [];
    const before = task.after.map((key) => state.tasks[key]).filter((one) => one && one.state !== '已取消');
    const span = [...change?.before ?? [], ...change?.after ?? []].sort();
    if (task.phase === '配合测试') return before.some(({ id: key }) => sources.has(key) || reason(key, seen)) ? '对应的测试日期有变' : '';
    if (task.state === '等开始' && forecast?.late) why.push('计划开始日已过、任务未开始：1.2.0 仍按原日期计算，2.0.0 从今天起重排');
    if (before.some((one) => one.state === '等分配')) why.push('前序任务尚未分配：1.2.0 不等待，2.0.0 按预估排在其后');
    if (before.some((one) => sources.has(one.id) || reason(one.id, seen))) why.push('前序任务的日期有变，随之调整');
    if (found.row.manualStart && before.some((one) => (capacity.forecasts.get(found.item.id)?.get(one.id)?.to ?? '') >= found.row.manualStart!)) why.push('指定的开始日早于前序任务的完成日：2.0.0 待前序任务完成后开始');
    if (span.length && task.people.some((person) => state.people[person]?.leaves.some(({ from, to }) => from <= span[span.length - 1] && to >= (task.leftFrom ?? today)))) {
      why.push('有人请假：1.2.0 照常占用、不调整完成日，2.2.0 中请假当天不占用、不计进度，完成日顺延');
    }
    if (short(task)) why.push(`还有 ${task.count - task.people.length} 人未安排到具体人员：1.2.0 按总人数推进，2.2.0 只按已安排的人员推进`);
    if (task.state === '进行中' && calc.stalled(task)) why.push(task.people.length ? '参与人员已不在负责组：1.2.0 照常推进，2.2.0 保留剩余工作量，等待接手' : '只有人数、没有具体人员：1.2.0 按人数推进，2.2.0 须安排到具体人员后继续，剩余工作量待核实');
    if (forecast?.outside) why.push('排至日历最后一天仍未完成');
    return why.join('；');
  }
  for (const [key, { before, after, uneven }] of sources) {
    const found = rows.get(key);
    if (!found) {
      if (!uneven && ranges([...before], days) === ranges([...after], days)) continue; // 只差取整，最后合成一句
      add(key, key, ranges([...before], days), ranges([...after], days), UNKNOWN);
      continue;
    }
    add(key, `${found.item.name} · ${found.row.phase}`, ranges(only(key, 'before'), days), ranges(only(key, 'after'), days), uneven ? UNKNOWN : reason(key) || UNKNOWN);
  }
  /** 写整段日子，不只写差的那几天。 */
  function only(key: string, side: 'before' | 'after'): Day[] {
    const { row } = rows.get(key)!;
    if (!row.poolId) return [...sources.get(key)![side]];
    return days.filter((date) => side === 'before' ? capacity.daily.get(date)!.sources?.[row.poolId!]?.some(({ id }) => id === key) : calc.gday(row.poolId!, date).items.some((item) => item.key === key));
  }
  if ([...sources].some(([key, { uneven }]) => loose(key) && !uneven)) {
    add('取整', '全量测试、开发修复、按人天均摊的工作', '每天取整到 1%，余数计入前几天', '不取整，或按每人投入取整', `同一天相差不到 1%，合计相差 ${Math.round(Math.abs(drift)) / 100} 人天`);
  }

  return { totals: totals(old, state, calendar.trains.filter((one): one is DatedTrain => 'release' in one), commits, capacity.forecasts), shifts, people, groups,
    differences, unexplained: differences.filter(({ why }) => why === UNKNOWN).length };

  /* ---------- 总数 ---------- */
  function totals(old: Snapshot, state: State, dated: DatedTrain[], commits: Upgraded['commits'], forecasts: Upgraded['capacity']['forecasts']): Total[] {
    const items = [...old.items.values()].map(({ value }) => value), targets = Object.values(state.targets), tasks = Object.values(state.tasks);
    const released = (train: string | undefined) => train ? old.reports.get(train)?.payload.releasedOn as Day | undefined : undefined;
    const order = departingTrains(calendar).map(({ train }) => train);
    // 1.2.0 的四类结果（交付复盘、发车报告同一口径）
    const outcome = (item: Item, train: string) => !item.withTrain || item.decision === '已取消' || item.closed && !item.boardedTrain ? '撤出'
      : item.boardedTrain === train ? '按计划' : item.boardedTrain && order.indexOf(item.boardedTrain) >= 0 && order.indexOf(item.boardedTrain) < order.indexOf(train) ? '提前' : '延后';
    const landed = (target: Target, train: Id) => target.withdrawn ? '撤出' : target.board?.shiftId === train ? '按计划'
      : target.board && calc.shift[target.board.shiftId].release < calc.shift[train].release ? '提前' : '延后';
    const firsts = items.flatMap((item) => { const train = old.firstCommits.get(item.id)?.train; return train && released(train) ? [outcome(item, train)] : []; }).filter((one) => one !== '撤出');
    const firstTargets = targets.filter(({ firstPlan }) => firstPlan && state.shifts[firstPlan.shiftId].released).map((one) => landed(one, one.firstPlan!.shiftId)).filter((one) => one !== '撤出');
    const kept = (list: string[]) => `${list.filter((one) => one !== '延后').length}/${list.length}`;
    const count = (list: string[]) => ['按计划', '提前', '延后', '撤出'].map((one) => `${one} ${list.filter((x) => x === one).length}`).join('，');
    const due = targets.filter(({ firstPlan, withdrawn, released: out }) => firstPlan && !withdrawn && (firstPlan.release <= today || out));
    const hit = due.filter(({ released: out, firstPlan }) => out && (out.shiftId === firstPlan!.shiftId || out.on <= firstPlan!.release));
    const real = (train: string | null | undefined) => !!train && !!state.shifts[train];
    // 从第一版迁移来的，首次承诺另记了一份，可能比记录里第一次写的班次还早
    const moves = items.reduce((sum, { id }) => {
      const list = (commits.get(id) ?? []).filter(({ train }) => real(train)), first = old.firstCommits.get(id)?.train;
      return sum + Math.max(0, list.length - (real(first) && list[0]?.train !== first ? 0 : 1));
    }, 0);
    const pd = (n: number) => String(Math.round(n * 100) / 100), sum = (list: number[]) => pd(list.reduce((a, b) => a + b, 0));
    const open = (item: Item, row: Assignment) => !row.cancelledOn && !item.cancelledOn && !row.finished && !forecasts.get(item.id)?.get(row.id)?.finished;
    const scale = old.pooled ? 100 : 1, each = items.flatMap((item) => (item.assignments ?? []).map((row) => ({ item, row })));
    // 逾期的任务剩多少，日子上看不出来（两边都是占到今天），单独比
    const remains = (row: Assignment) => row.phase === '配合测试' ? 0
      : row.actualStart && row.remainingAsOf && row.remaining != null ? Math.round(row.remaining * (row.people ?? 0) * row.pct) / 100 : (row.personDays ?? 0) / scale;
    const live = (task: Task) => task.state !== '已完成' && task.state !== '已取消';
    const list: Total[] = [
      { label: '人', before: String(old.people.size), after: String(Object.keys(state.people).length) },
      { label: '组', before: String(old.pools.size), after: String(Object.keys(state.groups).length) },
      { label: '班次', before: String(calendar.trains.length), after: String(Object.keys(state.shifts).length) },
      { label: '不发车的班次', before: String(calendar.trains.filter(({ depart }) => !depart).length), after: String(Object.values(state.shifts).filter((one) => one.off).length) },
      { label: '已发布的班次', before: String(dated.filter(({ train }) => released(train)).length), after: String(Object.values(state.shifts).filter((one) => one.released).length) },
      { label: '需求', before: String(items.length), after: String(Object.keys(state.demands).length) },
      { label: '整体工作量（人天）', before: sum(items.map(({ totalPersonDays }) => (totalPersonDays ?? 0) / scale)), after: sum(Object.values(state.demands).map((one) => one.pd ?? 0)) },
      { label: '已发布的需求', before: String(items.filter(({ boardedTrain }) => released(boardedTrain)).length), after: String(targets.filter((one) => one.released).length) },
      { label: '已上车、待发布的需求', before: String(items.filter(({ boardedTrain }) => boardedTrain && !released(boardedTrain)).length), after: String(targets.filter((one) => one.board && !one.released).length) },
      { label: '有首次承诺的需求', before: String(items.filter(({ id }) => real(old.firstCommits.get(id)?.train)).length), after: String(targets.filter((one) => one.firstPlan).length) },
      { label: '改过承诺的次数', before: String(moves), after: String(targets.reduce((n, one) => n + Math.max(0, one.plans.filter(({ shiftId }) => shiftId).length - 1), 0)) },
      { label: '首次承诺兑现（1.2.0 的口径）', before: kept(firsts), after: kept(firstTargets) },
      { label: '任务', before: String(each.length), after: String(tasks.length) },
      { label: '未完成的任务', before: String(each.filter(({ item, row }) => open(item, row)).length), after: String(tasks.filter(live).length) },
      { label: '任务的人天', before: sum(each.map(({ row }) => (row.personDays ?? 0) / scale)), after: sum(tasks.map((one) => one.pd)) },
      { label: '未完成的人天', before: sum(each.filter(({ item, row }) => open(item, row)).map(({ row }) => remains(row))), after: sum(tasks.filter(live).map((one) => one.left)) },
      { label: '请假、借调', before: String(old.leaves.size), after: String(Object.values(state.people).reduce((n, one) => n + one.leaves.length, 0)) },
      { label: '加入申请', before: String(old.joins.size), after: String(Object.keys(state.applies).length) },
    ];
    for (const { train } of dated) {
      if (!released(train)) continue;
      const mine = items.filter((item) => old.firstCommits.get(item.id)?.train === train || item.committedTrain === train || commits.get(item.id)?.some((step) => step.train === train));
      const now = targets.filter((one) => one.firstPlan?.shiftId === train || one.plan === train || one.plans.some((step) => step.shiftId === train));
      list.push({ label: `${train} 发布结果`, before: count(mine.map((item) => outcome(item, train))), after: count(now.map((one) => landed(one, train))) });
    }
    for (const one of list) if (one.before !== one.after) {
      one.why = one.label === '请假、借调' ? '名单中没有的人，其请假未保留，见“无处存放”' : one.label === '班次' ? '无法算出发布日的班次未建立，见“无处存放”' : UNKNOWN;
      add(one.label, one.label, one.before, one.after, one.why);
    }
    // 2.0.0 的分析页把“首次计划的发布日到了、还没确认发布”的也算到期，所以数会比 1.2.0 大。单列，不算对不上
    list.push({ label: '首次计划兑现（2.0.0 分析页的口径）', before: kept(firsts), after: `${hit.length}/${due.length}`, why: '2.0.0 将发布日已到、尚未确认发布的也计为到期；1.2.0 在确认发布后才计入' });
    return list;
  }
}
