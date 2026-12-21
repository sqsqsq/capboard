import { daysBetween } from '../core/calendar-confirm.ts';
import { intakeStarts, pendingIntakes } from '../core/intake.ts';
import type { Person } from '../core/model.ts';
import { effectiveLevel, type AccountRules } from '../core/role-levels.ts';
import { spaced } from '../core/wording.ts';
import type { StoreProvider } from '../data/store.ts';
import type { Clock } from './clock.ts';
import { recipients } from './notifications.ts';
import type { Notifier } from './providers.ts';
import type { ViewReader } from './views.ts';
import { ownerOf } from './routes/assignments.ts';

type Log = (event: string, details: Record<string, unknown>) => void;

export function dailyTasks(clock: Clock, reader: ViewReader, notifier: Notifier, log: Log,
  loadDate: () => string, saveDate: (date: string) => void, rules?: AccountRules,
  /** 查通知表给“日历快到头”去重用、给结束了的待纳入标已读；不给的不做这两样。 */
  store?: Pick<StoreProvider, 'listNotifications' | 'listEntries' | 'markReadBySeq'>) {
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
          const title = `${spaced(item.name, `的${row.phase}`)}${status}`;
          const body = overdue ? item.committedTrain === '双月版本' ? '尚未完成，请点完成，或更新剩余天数' : '尚未完成，后续投入待重估。'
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
      const choice = item.committedTrain === '双月版本' ? '请更新剩余天数、登记验收通过，或把状态改成已完成' : '请更新剩余天数或登记验收';
      const title = `${item.name} 到期未验收`;
      const lastWork = forecast.test.at(-1) ?? forecast.dev.at(-1);
      const finish = lastWork ? `${Number(lastWork.slice(5, 7))} 月 ${Number(lastWork.slice(8, 10))} 日` : '计划日期';
      try {
        await notifier.send({ to: unique, kind: 'overdue', title, body: `${title}：预计 ${finish}完成，到今天还没登记验收通过。${choice}`,
          link: `/#items/${encodeURIComponent(id)}` });
        sent += unique.length;
      } catch (error) { log('notification-error', { message: String(error), date: today, item: id }); }
    }
    // 日历快到头（10.8 节，D-180）：最后一天减今天小于 90 天时提醒一次；按日历最后一天去重，换了日历文件、最后一天变了再提醒
    const last = view.calendar.workdays.range.to;
    const link = `/#settings/calendar?ends=${last}`;
    // ponytail: 逐人查收件箱去重（每天一次、几十人）；人多了再给存储加按 kind 和 link 查的方法
    if (store && daysBetween(today, last) < 90 && !(await Promise.all([...view.state.people.keys()].map((id) => store.listNotifications(id))))
      .some((rows) => rows.some((row) => row.kind === 'calendar-ending' && row.link === link))) {
      const level = (person: Person) => effectiveLevel(person, view.state.roleLevels, rules);
      const [year, month, day] = last.split('-').map(Number);
      const lastDay = `${year} 年 ${month} 月 ${day} 日`;
      const notices = [
        { to: to.people.filter((person) => level(person) === 4), title: `日历只剩 90 天：准备 ${year + 1} 年的发布计划`,
          body: `日历到 ${lastDay}。定 ${year + 1} 年哪几班不发车、大概哪天发布，交给运维换日历文件；换好以后在 设置 › 日历参数 调整、确认 ${year + 1} 年度。` },
        { to: to.people.filter((person) => level(person) >= 5), title: '日历只剩 90 天：请运维换日历文件',
          body: `日历到 ${lastDay}。请运维替换服务器上的日历文件（加上 ${year + 1} 年），再重启看板。${year + 1} 年的发布计划由 4 级的人定。` },
      ];
      for (const notice of notices) if (notice.to.length) {
        try {
          await notifier.send({ ...notice, kind: 'calendar-ending', link });
          sent += notice.to.length;
        } catch (error) { log('notification-error', { message: String(error), date: today, kind: 'calendar-ending' }); }
      }
    }
    // 没有写入就结束了的待纳入（离池日到期、不在册了）：所有收件人那条 intake 算已读，同写入以后的口径（W-20）
    if (store && rules) {
      try {
        const entries = await store.listEntries();
        const still = new Set(pendingIntakes(view, entries, rules).map(({ seq }) => seq));
        await store.markReadBySeq('intake', intakeStarts(entries).map(({ seq }) => seq).filter((seq) => !still.has(seq)));
      } catch (error) { log('notification-error', { message: String(error), date: today, kind: 'intake' }); }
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
