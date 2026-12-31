// 谁在哪个组、各投入多少、谁带组：成员与投入表、正副组长，以及导入的人管不管得到。规则和网页用同一套。
import { isChief, mayRun } from '../plan/act.ts';
import { isMain, joinErrs, lackText } from '../plan/act-base.ts';
import { addDays, isDate, list } from '../plan/base.ts';
import { same } from '../plan/changes.ts';
import {
  END, groupsFrom, headIds, homesOn, isHead, joinsOf, lacks, moves, onJob, relay, rowsFrom, settle, sharesOn, shorted, stop, stretches, temper, term,
} from '../plan/crew.ts';
import type { Day, Id, Join, Person, Temp } from '../plan/types.ts';
import { bad, dayText } from './cells.ts';
import type { Done, Job, Row, Saved } from './import.ts';
import { names, numb, str } from './rules-base.ts';
import { SEG, segOf } from './sheets.ts';

/** 句子里的组名和日子。 */
const sayOf = (x: Job) => {
  const date = (day: Day | null | undefined) => (day ? dayText(day, x.today) : '');
  return { date, group: (id: Id | null | undefined) => x.s.groups[id ?? '']?.name ?? '', range: (a: Day, b: Day) => (a === b ? date(a) : `${date(a)}～${b === END ? '以后' : date(b)}`) };
};

/* ---------- 管不管得到 ---------- */
/** 这个组日常的事归不归导入的人办。文件里新建的组，看能不能建组。 */
export const runs = (x: Job, gid: Id | null | undefined): boolean => (
  !x.me || x.top || (!!gid && (Object.hasOwn(x.was.groups, gid) ? mayRun(x.was, gid, x.me) : isChief(x.me)))
);
/** 建组、换正组长、跨组调整。 */
const chief = (x: Job, gid: Id | null): boolean => !x.me || x.top || isChief(x.me, gid && Object.hasOwn(x.was.groups, gid) ? gid : null);
const drop = (x: Job, row: Row, keys: readonly string[], why: string, head?: string): void => {
  const hit = keys.filter((key) => row.give[key] !== undefined);
  if (!hit.length) return;
  for (const key of hit) delete row.give[key];
  x.warn(row, why, head);
};
const homesOf = (x: Job, id: Id): Id[] => groupsFrom(x.was.people[id], x.today);

/** 组：组名、管理方式、人数和副组长由正组长、开发经理或管理员调整；换正组长、建组由开发经理或管理员办。 */
export function trimGroup(x: Job, row: Row): void {
  const id = row.ref?.id ?? null;
  if (!x.me || x.top) return;
  if (!id) { if (!isChief(x.me)) bad('新建组由开发经理或管理员办理'); return; }
  if (!chief(x, id)) drop(x, row, ['lead'], '更换正组长由开发经理或管理员办理，未采用', '组长');
  if (!chief(x, id) && !isMain(x.was, id, x.me)) {
    drop(x, row, ['name', 'kind', 'mode', 'headcount', 'heads', 'deputies'], `${x.was.groups[id].name}的信息由该组正组长、开发经理或管理员调整，未采用`);
  }
}
/** 人员：本人的资料要管得到他所在的每个组；换组两头都要归他管。 */
export function trimCrew(x: Job, row: Row): void {
  if (!x.me || x.top) return;
  const team = str(row, 'group'), to = team && team !== '不分组' ? x.at.find('group', team, '组') : undefined;
  if (!row.ref) { if (to && !runs(x, to)) bad(`${team}的成员由该组组长或开发经理添加`, '组'); return; }
  const at = homesOf(x, row.ref.id), who = x.was.people[row.ref.id].name;
  if (!at.every((id) => runs(x, id))) {
    drop(x, row, ['name', 'max', 'active', 'joinOn', 'leaveOn'], `${who}的资料由所在组的组长或开发经理维护，未采用`);
  }
  if (team === undefined) return;
  const both = [...at.filter((id) => id !== to), ...to && !at.includes(to) ? [to] : []];
  if (both.length > 1 ? !both.every((id) => chief(x, id)) : !both.every((id) => runs(x, id))) {
    drop(x, row, ['group'], both.length > 1 ? '跨组调整由开发经理或管理员办理，未采用' : `${x.s.groups[both[0]].name}的成员由该组组长或开发经理调整，未采用`, '组');
  }
}
/** 请假、需求外工作：挂在人身上的，管得到他任一个组就行；挂在组上的看那个组。 */
export function mayTouch(x: Job, personId: Id | null | undefined, groupId?: Id | null): void {
  if (!x.me || x.top || personId === x.me.id) return;
  if (personId) {
    const at = Object.hasOwn(x.was.people, personId) ? homesOf(x, personId) : [];
    if (at.length && !at.some((id) => runs(x, id))) bad(`${x.s.people[personId].name}的安排由所在组的组长或开发经理办理`, '姓名');
  } else if (groupId && !runs(x, groupId)) bad(`${x.s.groups[groupId].name}的安排由该组组长或开发经理办理`, '组');
}

/* ---------- 成员与投入 ---------- */
/** 要从哪些组调出：“甲组（40%）、乙组”。没写数的按需要调。 */
const outsOf = (x: Job, row: Row, gid: Id): { groupId: Id; ratio?: number }[] | undefined => names(row, 'outs')?.map((text) => {
  const [, name, n] = /^(.*?)(?:（(\d+(?:\.\d+)?)%）)?$/.exec(text)!, groupId = x.at.need('group', name, '从哪些组调出');
  if (groupId === gid) bad('不能从支援的组自己调出', '从哪些组调出');
  return { groupId, ...n ? { ratio: +n } : {} };
});
const done = (x: Job, p: Person, sub: Id): Saved => (
  { ref: { table: 'people', id: p.id, sub }, kind: 'person', name: `${p.name}在${x.s.groups[(p.temps?.find(({ id }) => id === sub)?.groupId) ?? sub.split('@')[0]].name}的投入` }
);

/** 一行是一段。已经开始的，今天以前的不动。 */
export function saveShare(x: Job, row: Row): Saved {
  const id = row.ref?.id ?? x.at.person(str(row, 'person')!, '姓名'), p: Person = { ...x.s.people[id] }, isNew = !Object.hasOwn(x.was.people, id);
  const sub = isNew ? undefined : row.ref?.sub, temp = p.temps?.find((one) => one.id === sub);
  const seg = sub && !temp ? joinsOf(p).find((one) => segOf(one) === sub) : undefined, was = temp ?? seg;
  const gid = was?.groupId ?? x.at.need('group', str(row, 'group')!, '组'), ratio = numb(row, 'ratio') ?? was!.ratio;
  const begun = !!was && (was.from ?? '') < x.today, given = str(row, 'from');
  if (begun && given !== undefined && given !== was.from) bad('已开始，不能修改开始日期。投入从今日起按新的计算', '开始日期');
  // 新加进名单的人没有以前，照文件写的来
  if (!begun && !isNew && given !== undefined && given < x.today) bad('最早从今日起。以前的投入有误，由有权限的人员更正', '开始日期');
  const from = given ?? was?.from ?? undefined, to = str(row, 'to') ?? was?.to ?? undefined;
  if (begun && to && to < addDays(x.today, -1)) bad(`已开始，结束日期最早可填写 ${dayText(addDays(x.today, -1), x.today)}`, '结束日期');
  if (to && !begun && to < (from ?? (isNew ? '' : x.today))) bad('结束日期不能早于开始日期', '结束日期');

  if (temp || str(row, 'kind') === '临时支援') {
    const made = saveTemp(x, row, p, temp, { gid, ratio, from, to }, isNew);
    x.s.people[id] = p;
    return done(x, p, made);
  }
  if (!runs(x, gid)) bad(`${x.s.groups[gid].name}的成员由该组组长或开发经理调整`, '组');
  if (names(row, 'outs')) bad('长期安排不用填写从哪些组调出', '从哪些组调出');
  const next: Join = { groupId: gid, ...from ? { from } : {}, ...to ? { to } : {}, ratio };
  if (isNew) {
    // 人员表里写的那个组，只是还没写投入
    p.joins = [...p.joins ?? [], next];
    x.s.people[id] = p;
    return done(x, p, segOf(next));
  }
  relay(p, seg ? rowsFrom(p, x.today).map((one) => (segOf(one) === sub ? next : one)) : [...rowsFrom(p, x.today), next], x.today);
  x.s.people[id] = p;
  const day = (from ?? '') > x.today ? from! : x.today;
  return done(x, p, segOf(joinsOf(p).findLast((one) => one.groupId === gid && (one.from ?? '') <= day) ?? next));
}

type Want = { gid: Id; ratio: number; from: Day | undefined; to: Day | undefined };
function saveTemp(x: Job, row: Row, p: Person, was: Temp | undefined, { gid, ratio, from, to }: Want, isNew: boolean): Id {
  if (!from || !to) return bad(`临时支援须填写${from ? '结束日期' : '开始日期'}`, from ? '结束日期' : '开始日期');
  if (!(ratio > 0)) bad('临时支援的每天投入须大于 0', '每天投入（%）');
  const given = outsOf(x, row, gid), outs = given ?? was?.outs ?? [];
  const may = (groups: readonly Id[]) => {
    if (!runs(x, gid) && !(groups.length && groups.every((id) => runs(x, id)))) bad('只能登记调入本组或从本组调出的投入', '组');
  };
  const short = (one: Person) => lacks(one, x.today).filter(({ t }) => t.id === was?.id);
  if (was && ratio === was.ratio && (!given || same(given, was.outs))) {
    // 只改日子
    may(was.outs.map(({ groupId }) => groupId));
    const before = short(p);
    if (from === was.from && to < was.from) return bad('结束日期不能早于开始日期', '结束日期');
    p.temps = p.temps!.map((one) => (one === was ? { ...one, from, to } : one));
    if ((to > was.to || from < was.from) && short(p).length && !same(short(p), before)) bad('延长的日期内来源不足，请在看板中重新安排', '结束日期');
    return was.id;
  }
  if (was) stop(p, [was.id], addDays(x.today, -1));
  const start = !isNew && from < x.today ? x.today : from;
  const off = stretches(p, start, to).find(([a, b]) => !onJob(p, a) || !onJob(p, b));
  if (off && !isNew) bad(`${p.name}在此期间不全在职`, '开始日期');
  // 没写从哪调的：别的组只有一个就是它，有几个的要写明
  const others = [...new Set(stretches(p, start, to).flatMap(([day]) => [...sharesOn(p, day)].flatMap(([id, n]) => (id !== gid && n > 0 ? [id] : []))))];
  const take = outs.length ? outs : others.length === 1 ? [{ groupId: others[0] }] : [];
  const plan = moves(p, gid, { add: ratio }, [start, to], take, { lend: outs.some((one) => 'ratio' in one) }), less = plan.find((one) => one.short > 0);
  if (less) {
    bad(!take.length && others.length > 1 ? `${p.name}同时在${others.map((id) => x.s.groups[id].name).join('、')}，请填写从哪个组调出`
      : `${p.name}在 ${sayOf(x).range(less.from, less.to)}还差 ${less.short}%，请增加调出的组，或调低投入`, '从哪些组调出');
  }
  may([...new Set(plan.flatMap((one) => one.outs.map(({ groupId }) => groupId)))]);
  const set = was && was.from < x.today ? was.setId ?? was.id : undefined;
  const made = temper(plan, gid, { on: x.today, by: x.by }, () => x.id('tm')).map((one) => (set ? { ...one, setId: set } : one));
  p.temps = [...p.temps ?? [], ...made];
  return made[0].id;
}

/* ---------- 人和组都存好以后 ---------- */

/**
 * 逐个人核对：分出去的合计不能超过上限，别的支援不能没了来源。对不上的，他在“成员与投入”里的几行都不采用；
 * 人员表那一行自己就对不上的，也不采用。`mid` 是存完人员表时的样子。返回不采用的几行。
 */
export function checkCrew(x: Job, people: readonly Done[], shares: readonly Done[], mid: Readonly<Record<Id, Person>>): { row: Row; text: string; field: string }[] {
  const out: { row: Row; text: string; field: string }[] = [], say = sayOf(x), rows = (all: readonly Done[], id: Id) => all.filter(({ saved }) => saved.ref.id === id).map(({ row }) => row);
  const wrong = (id: Id): string | undefined => {
    const now = x.s.people[id], was = Object.hasOwn(x.was.people, id) ? x.was.people[id] : null;
    return was && ['joins', 'groupId', 'max', 'temps', 'joinOn', 'leaveOn', 'active'].every((key) => same(was[key as keyof Person], now[key as keyof Person])) ? undefined
      : joinErrs(say, now, x.today, '', was)?.text;
  };
  for (const id of new Set([...people, ...shares].map(({ saved }) => saved.ref.id))) {
    const mine = rows(shares, id), own = rows(people, id), isNew = !Object.hasOwn(x.was.people, id);
    if (isNew) {
      x.s.people[id] = { ...x.s.people[id] };
      settle(x.s.people[id], x.today);
      if (joinsOf(x.s.people[id]).length) delete x.s.people[id].apart;
    }
    const text = wrong(id);
    if (text && mine.length) {
      out.push(...mine.map((row) => ({ row, text: `${x.s.people[id].name}的安排未采用：${text}`, field: '每天投入（%）' })));
      x.s.people[id] = mid[id];
    }
    const still = text && wrong(id);
    if (still && !isNew) {
      out.push(...own.map((row) => ({ row, text: still, field: '每天最多投入（%）' })));
      x.s.people[id] = x.was.people[id];
    }
    const now = x.s.people[id], [row] = own, given = row && isNew ? str(row, 'group')?.split('、') ?? [] : [];
    if (given.length > 1 && !joinsOf(now).length) x.warn(row, '同时在几个组的，请在“成员与投入”表中逐组填写。目前未加入任何组', '组');
    seats(x, now, own[0] ?? mine[0]);
  }
  return out;
}
/** 离了组的不再是副组长；预约离组的，职务到那天为止。支援没了来源的写明。 */
function seats(x: Job, now: Person, row: Row): void {
  const was = Object.hasOwn(x.was.people, now.id) ? x.was.people[now.id] : null;
  if (!was || now === was) return;
  const at = now.active ? groupsFrom(now, x.today) : [], led = list(x.s.groups).filter((group) => headIds(group).includes(now.id));
  for (const one of led) x.s.groups[one.id] = { ...one };
  term(x.s, now, x.today);
  for (const { id, name, leadId } of led) {
    const group = x.s.groups[id], left = !at.includes(id) && (!now.active || groupsFrom(was, x.today).includes(id));
    // 早就不算数的职务，再进组时不跟着回来
    const stale = Object.hasOwn(x.was.groups, id) && !isHead(x.was, id, now.id) && !groupsFrom(was, x.today).includes(id) && at.includes(id);
    if (!left && !stale) continue;
    if (leadId === now.id) { if (stale) group.leadId = null; else x.warn(row, `${now.name}离开后，${name}需要补任组长`); }
    if (!group.deputyIds?.includes(now.id)) continue;
    const { deputyIds, headTo, ...rest } = group, ids = deputyIds.filter((one) => one !== now.id), { [now.id]: _off, ...dates } = headTo ?? {};
    x.s.groups[id] = { ...rest, ...ids.length ? { deputyIds: ids } : {}, ...Object.keys(dates).length ? { headTo: dates } : {} };
    if (left) x.warn(row, `${now.name}不再是${name}副组长`);
  }
  const lost = shorted(was, now, x.today);
  for (const gid of new Set(lost.map(({ t }) => t.groupId))) {
    x.warn(row, `${now.name}对${x.s.groups[gid].name}的支援来源不足：${lackText(sayOf(x), lost.filter(({ t }) => t.groupId === gid))}`);
  }
}

/** 正副组长：等人员和投入都读完再找。一次只存一格，一格写错不影响另一格；先存组长。 */
export function saveHeads(x: Job, row: Row, id: Id, only: 'lead' | 'deputies'): void {
  const both = names(row, 'deputies'), lead = only === 'lead' ? str(row, 'lead') : undefined, given = only === 'deputies' ? both : undefined;
  if (!lead && !given) return;
  const old = x.s.groups[id], leadId = lead ? x.at.person(lead, '组长') : old.leadId, ids = given ? x.at.people(given, '副组长')
    : (old.deputyIds ?? []).filter((one) => !both || one !== leadId); // 副组长那一格也填了：正副对调的先让出来
  const fresh = [...leadId && leadId !== old.leadId ? [[leadId, '组长'] as const] : [], ...ids.filter((one) => !old.deputyIds?.includes(one)).map((one) => [one, '副组长'] as const)];
  for (const [one, head] of fresh) {
    const p = x.s.people[one];
    if (!p.active || (p.leaveOn && p.leaveOn < x.today)) bad(`${p.name}不在职，不能担任${head}`, head);
    if (x.first || homesOn(p, x.today).includes(id)) continue;
    x.warn(row, `${p.name}不在${old.name}，任命已登记。请在“成员与投入”表中填写，或在看板中加入本组`, head);
  }
  if (leadId && ids.includes(leadId)) bad(`${x.s.people[leadId].name}已是正组长，不能同时担任副组长`, '副组长');
  const { deputyIds: _was, headTo, ...rest } = old, dates = Object.fromEntries(Object.entries(headTo ?? {}).filter(([one]) => !fresh.some(([key]) => key === one)));
  x.s.groups[id] = { ...rest, leadId, ...ids.length ? { deputyIds: ids } : {}, ...Object.keys(dates).length ? { headTo: dates } : {} };
  for (const one of new Set(fresh.map(([key]) => key))) {
    for (const group of list(x.s.groups).filter((g) => headIds(g).includes(one))) x.s.groups[group.id] = { ...group };
    term(x.s, x.s.people[one], x.today);
  }
}

/** 以后的人数：“2027-04-01 起 4.5 人”，几段用“、”隔开。 */
export const headsIn = (x: Job, row: Row): { from: Day; count: number }[] | null => names(row, 'heads')?.map((text) => {
  const [, from, n] = /^(\d{4}-\d{2}-\d{2}) *起 *(\d+(?:\.\d)?) *人$/.exec(text) ?? [];
  if (!isDate(from) || +n > 999) return bad(`“${text}”无法识别。请写成“2027-04-01 起 4.5 人”，几段用“、”隔开`, '以后的人数');
  return from > x.today ? { from, count: +n } : bad('以后的人数须从明日起，今日的人数请填写“总人数”', '以后的人数');
}) ?? null;

/** 编号“人|段”。 */
export const splitId = (id: Id): { personId: Id; sub: Id } | null => (at => (at < 0 ? null : { personId: id.slice(0, at), sub: id.slice(at + 1) }))(id.indexOf(SEG));
