import type { AccountRules } from '../core/role-levels.ts';
import type { Clock } from './clock.ts';
import { recipients } from './notifications.ts';
import type { Notifier } from './providers.ts';
import type { ViewReader } from './views.ts';
import { ownerOf } from './routes/assignments.ts';

type Log = (event: string, details: Record<string, unknown>) => void;

export function dailyTasks(clock: Clock, reader: ViewReader, notifier: Notifier, log: Log,
  loadDate: () => string, saveDate: (date: string) => void, rules?: AccountRules) {
  let active: Promise<void> | undefined;
  async function run(today: string, startup: boolean) {
    const view = await reader.read();
    if (view.today !== today || view.state.people.size === 0) return;
    log('daily-freeze', { date: today, startup });
    log('daily-recalculate', { date: today, startup, version: view.state.version });
    const to = recipients(view, rules);
    let sent = 0;
    if (view.pooled && view.calendar.workdays.idx(today) >= 0) {
      for (const { value: item } of view.state.items.values()) {
        const forecasts = view.pooled.forecasts.get(item.id);
        for (const row of item.assignments ?? []) {
          const next = forecasts?.get(row.id);
          if (!next || next.finished || row.cancelledOn || item.cancelledOn || row.phase === '配合测试') continue;
          if (!next.overdue && (row.actualStart || (!next.late && next.from !== today))) continue;
          const person = to.people.find(({ id }) => id === ownerOf(view, row));
          if (!person) continue;
          const overdue = next.overdue;
          const status = overdue ? '超期' : next.late ? '晚开工' : '到了计划开始日';
          const title = `${item.name}的${row.phase}承接${status}`;
          const body = overdue ? item.committedTrain === '双月版本' ? '尚未完成，请点完成，或改剩余天数' : '尚未完成，后续投入待重估。'
            : '请确认实际开始日。';
          try {
            await notifier.send({ to: [person], kind: overdue ? 'overdue' : 'late-start', title, body,
              link: `/#items/${encodeURIComponent(item.id)}` });
            sent++;
          } catch (error) { log('notification-error', { message: String(error), date: today, assignment: row.id }); }
        }
      }
    }
    for (const [id, forecast] of view.pooled ? [] : view.capacity.forecasts) {
      if (!forecast.overdue) continue;
      const item = view.state.items.get(id)!.value;
      const people = [...to.versions, ...((item.testPeople ?? 0) > 0 ? to.testers : to.lead(item.group))];
      const unique = [...new Map(people.map((person) => [person.id, person])).values()];
      if (!unique.length) continue;
      const choice = item.committedTrain === '双月版本' ? '请改剩余天数、登记验收通过，或把状态改成已完成' : '请改剩余天数或登记验收';
      const title = `${item.name} 到期未验收`;
      const lastWork = forecast.test.at(-1) ?? forecast.dev.at(-1);
      const finish = lastWork ? `${Number(lastWork.slice(5, 7))} 月 ${Number(lastWork.slice(8, 10))} 日` : '计划日期';
      try {
        await notifier.send({ to: unique, kind: 'overdue', title, body: `${title}：预计 ${finish}完成，到今天还没登记验收通过。${choice}`,
          link: `/#items/${encodeURIComponent(id)}` });
        sent += unique.length;
      } catch (error) { log('notification-error', { message: String(error), date: today, item: id }); }
    }
    saveDate(today);
    log('daily-overdue', { date: today, startup, sent });
  }
  return function runPending(startup = false) {
    if (active) return active;
    const today = clock.today();
    if (loadDate() === today) {
      if (startup) log('daily-already-run', { date: today, message: '当天的定时任务已跑过，不补跑' });
      return Promise.resolve();
    }
    if (!startup && clock.now().slice(11, 16) < '00:05') return Promise.resolve();
    active = run(today, startup).finally(() => { active = undefined; });
    return active;
  };
}
