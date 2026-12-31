import { calc } from '../plan/calc.ts';
import { within } from '../plan/ctx.ts';
import { reportBook } from '../io/write-report.ts';
import { dayOf, report, spanName, sums, type Report, type Sums } from '../plan/report.ts';
import type { Day, FrozenDay, Id } from '../plan/types.ts';
import type { Call } from './api.ts';
import { dateValue, textValue } from './body.ts';
import { badRequest, invalid } from './errors.ts';
import { Reply } from './http.ts';
import type { Visible } from './visible.ts';
import { addDays, type Act, type World, type Worlds } from './world.ts';

/** 更正过这段日子的几次操作。 */
export interface Fix { seq: number; at: string; byName: string; title: string; reason: string | null; lines: string[]; days: Day[] }
export interface ReportPage extends Report { fixes: Fix[]; /** 有更正的才有：按更正前的原记录算是多少 */ before?: Sums; groups: Id[] | null }
/** 做过这几样，那天以前的投入就是组长核实过的。 */
const TOLD = new Set(['task.left', 'task.finish', 'test.pass', 'test.reject', 'work.check']);
/** 一次最多看两年：再长的分开看。 */
const MOST = 731;
/** 按人员汇总给 3 级以上。单个人的明细看 `visible.sees`，和请假原因一样；别人只看得到汇总。 */
const FULL = 3;

/** 更正的是看不到明细的人。 */
const HIDDEN = '涉及人员明细，仅本人、所在组的组长和 3 级及以上人员可查看';

const original = (day: FrozenDay): FrozenDay => ({
  ...day,
  people: Object.fromEntries(Object.entries(day.people).map(([id, row]) => [id, row.was ?? row])),
  groups: Object.fromEntries(Object.entries(day.groups).map(([id, row]) => [id, row.was ?? row]))
});

/** 人力投入：按日期到库里取数，网页手上有几天的记录都不影响。 */
export function reports(worlds: Worlds) {
  const kept = new Map<string, ReportPage>();

  async function make(world: World, ask: { from: Day; to: Day; groups: Id[] | null; old: boolean }, sees: Visible['sees'], acts: readonly Act[]): Promise<ReportPage> {
    const { state } = world, { from, to, groups, old } = ask, today = state.today;
    const past = from < today ? await worlds.frozen(world, from, [to, addDays(today, -1)].sort()[0]) : {};
    const { first = null } = world, told = new Map<Id, Day>();
    for (const line of world.logs) if (line.kind === 'task' && TOLD.has(line.type) && line.on > (told.get(line.objId) ?? '')) told.set(line.objId, line.on);
    return within({ state, me: null }, () => {
      const c = calc(state), dates = c.cal.range(from, to);
      const days = (seen: (day: FrozenDay) => FrozenDay) => dates.map((date) => ({
        date, day: date >= today ? dayOf(c, state, date) : past[date] && seen(past[date])
      }));
      const of = { s: state, today, from, to, groups, sees, told, first }, now = days((day) => day);
      const fixed = Object.values(past).some((day) => [...Object.values(day.people), ...Object.values(day.groups)].some((row) => row.was));
      const page = report({ ...of, days: old ? days(original) : now });
      const fixes = acts.flatMap(({ seq, at, byName, title, reason, lines, logs, days: hit = [] }): Fix[] => {
        const some = hit.filter((day) => day >= from && day <= to), all = logs.every(({ kind, objId }) => kind !== 'person' || sees(objId));
        return some.length ? [{ seq, at, byName, title: all ? title : title.split('：')[0], reason, lines: all ? [...lines ?? []] : [HIDDEN], days: some }] : [];
      }).reverse();
      return { ...page, groups, fixes, ...fixed ? { before: sums(state, report({ ...of, days: old ? now : days(original) })) } : {} };
    });
  }

  const read = async ({ world, url, level, person, visible }: Call): Promise<{ page: ReportPage; old: boolean }> => {
    const query = url.searchParams, { state } = world, { range } = state.calendar;
    const from = dateValue(query.get('from'), '开始日期') ?? badRequest('缺少开始日期'), to = dateValue(query.get('to'), '结束日期') ?? badRequest('缺少结束日期');
    if (from > to) return invalid('结束日期不能早于开始日期');
    if (addDays(from, MOST) < to) return invalid('一次最多统计两年，请缩短日期范围');
    if (to < range.from || from > range.to) return invalid('所选日期不在工作日历范围内');
    const groups = textValue(query.get('groups'), 'groups')?.split(',') ?? null;
    if (groups?.some((id) => !Object.hasOwn(state.groups, id))) return badRequest('没有这个组');
    const all = level >= FULL, old = query.get('old') === '1';
    const key = [world.base.mark, world.version, state.today, from, to, groups, old, all ? '' : person?.id ?? '-', visible.key(state)].join('|');
    const page = kept.get(key) ?? await make(world, { from, to, groups, old }, visible.sees, world.acts.filter((act) => act.days).flatMap((act) => visible.act(act) ?? []));
    kept.delete(key);
    kept.set(key, page);
    if (kept.size > 8) kept.delete(kept.keys().next().value!);
    return { page, old };
  };
  return {
    report: async (call: Call) => (await read(call)).page,
    /** 和页面上同样的条件、同样能看到的内容，写成一份 Excel。 */
    async export(call: Call) {
      const { page, old } = await read(call), { state } = call.world;
      const scope = page.groups?.map((id) => state.groups[id].name).join('、') ?? '整个部门';
      const book = within({ state, me: null }, () => reportBook(state, page, { scope, old, full: call.level >= FULL, fixes: page.fixes.length }));
      return new Reply(Buffer.from(await book.xlsx.writeBuffer()), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `人力投入 ${spanName(page.from, page.to)}.xlsx`);
    }
  };
}
