import { joined, waitingTasks } from './cards.ts';
import { defaultRoleLevels } from '../core/role-levels.ts';
import { destination, whatLines } from './audit-view.ts';
import { day, daySpan, people, reach, shortageSpans, stamp, type Data, type ReachContext } from './v2-view.ts';

export function boardConclusion(items: Data[], context: ReachContext = {}) {
  const active = items.filter((item) => !item.closed && !['已完成', '已取消', '跟踪中'].includes(item.status));
  const main = active.filter((item) => item.type === '需求');
  const counts = [
    { key: 'waiting', label: '等确认排期', n: main.filter((item) => item.decision === '待接纳').length },
    ...(['open', 'risk', 'late'] as const).map((key, index) => ({ key, label: ['还没排完', '有风险', '预计赶不上'][index], n: main.filter((item) => reach(item, context).kind === key).length })),
  ].filter((row) => row.n > 0);
  const allOk = main.length > 0 && main.every((item) => reach(item, context).kind === 'ok');
  const extras = active.length - main.length;
  return { total: main.length, counts, allOk, extras,
    text: `共 ${main.length} 条需求${counts.length ? `：${counts.map((row) => `${row.n} 条${row.label}`).join('，')}` : allOk ? '，都预计赶得上' : ''}。${extras ? `另有专项、穿刺 ${extras} 条。` : ''}` };
}

export function queueConclusion(items: Data[], waiting: Data[], pools: Data[], context: ReachContext = {}) {
  const tasks = waitingTasks(items, pools);
  const late = items.filter((item) => reach(item, context).kind === 'late').length;
  const parts = [waiting.length ? `${waiting.length} 条等确认排期` : '', tasks.length ? `${new Set(tasks.map((row) => row.itemId)).size} 条需求还有 ${tasks.length} 个任务等分配` : '', late ? `${late} 条预计赶不上` : ''].filter(Boolean);
  return { tasks, text: parts.length ? `${parts.join('，')}。` : '这周没有要排的。' };
}

export function myTaskConclusion(mine: Data[], items: Data[], me: string, today: string) {
  const live = mine.filter((row) => !row.forecast?.finished);
  const involved = joined(items, me);
  const pending = mine.filter((row) => row.forecast?.finished && row.phase === '配合测试' && row.actualPersonDays == null).length;
  const tasks = [...live, ...involved];
  if (!tasks.length) return pending ? `你手里没有要做的任务，${pending} 个配合测试等你确认实际人天。` : '你手里没有任务。';
  const doing = tasks.filter((row) => row.actualStart || row.phase === '配合测试' && row.forecast?.from && row.forecast.from <= today).length;
  const due = live.filter((row) => row.phase !== '配合测试' && (row.actualStart ? row.forecast?.overdue || row.forecast?.planEnd === today
    : row.forecast?.from && row.forecast.from <= today)).length;
  return `你手里有 ${tasks.length} 个任务：${doing} 个在做，${tasks.length - doing} 个还没开始。${due ? `${due} 个今天该开始或该完成。` : ''}${pending ? `${pending} 个配合测试等你确认实际人天。` : ''}`;
}

export function rosterConclusion(peopleRows: Data[], pools: Data[], intakes: Data[], leaves: Data[], today: string) {
  const staffed = pools.filter((pool) => !pool.pending && pool.capacity > 0);
  const away = new Set(leaves.filter((leave) => leave.from <= today && today <= leave.to).map((leave) => leave.personId ?? leave.person));
  return `${peopleRows.filter((person) => !person.leaveDate || person.leaveDate >= today).length} 人，${staffed.length} 个组有人手。${intakes.length ? `${intakes.length} 人新加入，还没分组。` : ''}${away.size ? `今天 ${away.size} 人不在。` : ''}`;
}

export function poolsConclusion(pools: Data[]) {
  const staffed = pools.filter((pool) => !pool.pending && pool.capacity > 0);
  const missing = staffed.filter((pool) => !pool.leaderName);
  return !staffed.length ? '还没有有人手的组。' : `${staffed.length} 个组有人手，${missing.length ? `${missing.map((pool) => pool.name).join('、')}还没有组长` : '都有组长'}。`;
}

export function calendarConclusion(year: number, confirmations: Data[]) {
  const missing = ['plan', 'test'].filter((group) => !confirmations.some((record) => record.year === year && record.group === group && record.status === '已确认'));
  return missing.length ? `${year} 年度：${missing.map((group) => group === 'plan' ? '发布计划' : '测试和修问题的人天').join('、')}${missing.length > 1 ? '都' : ''}还没确认。` : `${year} 年度都确认过了。`;
}

export function importConclusion(batch: Data | undefined) {
  if (!batch) return '还没导入过。';
  const warnings = (batch.issues ?? []).filter((issue: Data) => issue.level !== '错误').length;
  return `上次导入 ${stamp(batch.at)}，${batch.byName}导的，${warnings ? `${warnings} 条提醒` : '没有问题'}。`;
}

export function roleLevelsConclusion(levels: Data, level: number) {
  const defaults = Object.entries(defaultRoleLevels).every(([role, value]) => levels[role] === value);
  return `${defaults ? '用的是默认的对应表。' : '对应表改过。'}你现在 ${level} 级。`;
}

export function auditConclusion(data: Data, filtered: boolean) {
  if (filtered) return { prefix: `筛出 ${data.total} 条。`, suffix: '' };
  const recent = data.rows?.[0];
  if (!recent) return { prefix: `共 ${data.total} 条改动。`, suffix: '' };
  const target = ['item', 'assignment', 'pool'].includes(recent.target?.type) ? destination(recent) : undefined;
  const detail = whatLines(recent)[0] ?? '更新了数据';
  return { prefix: `共 ${data.total} 条改动，最近一次 ${recent.at?.slice(0, 16).replace('T', ' ')}，${recent.byName} ${target ? '改了' : ''}`,
    link: target ? { href: target.href, name: recent.target.name } : undefined, suffix: `${target ? '，' : ''}${detail}。` };
}

export function myGroupConclusion(pools: Data[], capacity: Data, pending: number, dates: string[]) {
  const fullTest = new Set<string>((capacity?.trains ?? []).flatMap((train: Data) => train.fullTestDays ?? []));
  const rows = pools.map((pool) => {
    const days: Data[] = (capacity?.days ?? []).filter((one: Data) => dates.includes(one.date));
    const affected = days.filter((one) => one.pools?.[pool.id]?.remaining < 0);
    if (affected.length) return `${pool.name} ${daySpan(affected[0].date, affected.at(-1)?.date)}每天超出 ${people(-Math.min(...affected.map((one) => one.pools[pool.id].remaining)))} 人的工作量`;
    if (!pool.capacity) return `${pool.name}还没有人手`;
    const values = days.filter((one) => pool.category !== '测试' || !fullTest.has(one.date)).map((one) => one.pools?.[pool.id]?.remaining).filter((n: unknown): n is number => typeof n === 'number');
    return values.length ? `${pool.name}没有超出，每天还可安排 ${people(Math.min(...values))} 人的工作量`
      : pool.category === '测试' && days.length && days.every((one) => fullTest.has(one.date)) ? `${pool.name}这几天都是全量测试` : `${pool.name}还没有这段日子的数据`;
  });
  return `接下来 10 个工作日，${rows.join('；')}${pending ? `；${pending} 个任务等分配` : ''}。`;
}

export function capacityConclusion(capacity: Data, load: Data | undefined, prefix: string) {
  const real = (capacity.pools ?? []).filter((pool: Data) => !pool.pending);
  const empty = real.filter((pool: Data) => capacity.poolTotals?.[pool.id]?.noCapacity).map((pool: Data) => pool.name);
  if (!real.length) return '还没有组。';
  const spans = shortageSpans((load?.overloads ?? []).filter((issue: Data) => !issue.person), load?.days ?? []);
  const parts = spans.map((span) => `${span.name} ${daySpan(span.from, span.to)}${span.from === span.to ? '' : '每天'}超出 ${people(span.shortage)} 人的工作量`);
  if (!parts.length) parts.push(empty.length ? '' : '各组都够');
  else if (!empty.length && new Set(spans.map((span) => span.pool)).size < real.length) parts.push('其他组够');
  parts.push(...empty.map((name: string) => `${name}还没有人手`));
  return `${prefix}，${parts.filter(Boolean).join('，')}。`;
}
