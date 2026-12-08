import type { Clock } from './clock.ts';
import { recipients } from './notifications.ts';
import type { Notifier } from './providers.ts';
import type { ViewReader } from './views.ts';

type Log = (event: string, details: Record<string, unknown>) => void;

export function dailyTasks(clock: Clock, reader: ViewReader, notifier: Notifier, log: Log,
  loadDate: () => string, saveDate: (date: string) => void) {
  let active: Promise<void> | undefined;
  async function run(today: string, startup: boolean) {
    const view = await reader.read();
    if (view.today !== today || view.state.people.size === 0) return;
    log('daily-freeze', { date: today, startup });
    log('daily-recalculate', { date: today, startup, version: view.state.version });
    const to = recipients(view);
    let sent = 0;
    for (const [id, forecast] of view.capacity.forecasts) {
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
