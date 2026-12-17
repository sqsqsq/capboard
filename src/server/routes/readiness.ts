import { calendarDetails } from '../../core/calendar-confirm.ts';
import type { CalendarConfig } from '../../core/calendar.ts';
import { readiness } from '../../core/readiness.ts';
import type { RequestContext } from '../http.ts';

/** `GET /readiness`（5.24、7.17、8.2 节，D-175）：0 级能调，不到 3 级返回空清单；“今天”是服务端的今天（回看时那天）。 */
export async function readinessRoute(ctx: RequestContext, config: CalendarConfig) {
  if (ctx.request.method !== 'GET' || ctx.path[0] !== 'readiness' || ctx.path[1]) return undefined;
  const until = { untilTime: `${ctx.view.today}T23:59:59+08:00` };
  const entries = await ctx.store.listEntries(until);
  const level = ctx.who?.level ?? 0;
  // 第 2、3 项的小字要每一格的来源，同 GET /calendar；不到 4 级、3 级的看不到这两项，不用算
  const calendarRows = level >= 3 ? calendarDetails(config, ctx.view.calendar, ctx.view.state.trainParams, entries,
    await ctx.store.listImports(until), ctx.view.today, ctx.view.pooled ? 100 : 1).trains : undefined;
  return readiness(ctx.view, entries, { level, me: ctx.who?.id, rules: ctx.accounts, upgradedAt: await ctx.store.upgradedAt(),
    calendarRows, defaults: { from: config.from ?? 'builtin', fullTestPersonDays: config.defaults.fullTestPersonDays } });
}
