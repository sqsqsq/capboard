import { waitingTasks } from './cards.ts';
import { day, daySpan, people, reach, stamp, type Data, type ReachContext } from './v2-view.ts';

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

export function myGroupConclusion(pools: Data[], capacity: Data, pending: number, dates: string[]) {
  const rows = pools.map((pool) => {
    const values = (capacity?.days ?? []).filter((one: Data) => dates.includes(one.date)).map((one: Data) => one.pools?.[pool.id]?.remaining).filter((n: unknown): n is number => typeof n === 'number');
    const minimum = Math.min(...values);
    if (!values.length || !pool.capacity) return `${pool.name}还没有人手`;
    const affected = (capacity?.days ?? []).filter((one: Data) => dates.includes(one.date) && one.pools?.[pool.id]?.remaining < 0);
    return minimum < 0 ? `${pool.name} ${daySpan(affected[0]?.date, affected.at(-1)?.date)}每天超出 ${people(-minimum)} 人的工作量`
      : `${pool.name}没有超出，每天还可安排 ${people(minimum)} 人的工作量`;
  });
  return `接下来 10 个工作日，${rows.join('；')}${pending ? `；${pending} 个任务等分配` : ''}。`;
}
