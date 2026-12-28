// 人员、组、请假、需求外工作、部件、火车、班次：表里的一行怎么变成一条记录。检查用核心里的同一套话。
import { V, levelOf, notMine, trainShort } from '../plan/act.ts';
import { evenly } from '../plan/act-base.ts';
import { notOwn } from '../plan/act-join.ts';
import { addDays, cal, list } from '../plan/base.ts';
import { calcFresh, isOpen, type Calc } from '../plan/calc.ts';
import { ver } from '../plan/source.ts';
import type { Component, Day, Group, Id, Leave, Other, Person, Role, Shift, ShiftRule, State, Train } from '../plan/types.ts';
import { bad, dayText, pass, textOf } from './cells.ts';
import { pair } from './find.ts';
import type { Job, Row, Saved } from './import.ts';
import { readCycle } from './sheets.ts';

export const str = (row: Row, key: string): string | undefined => row.give[key] as string | undefined;
export const numb = (row: Row, key: string): number | undefined => row.give[key] as number | undefined;
export const names = (row: Row, key: string): string[] | undefined => row.give[key] as string[] | undefined;
/** 可选字段：没有就不写这个字段，不写 undefined。 */
export const some = <K extends string, T>(key: K, value: T | undefined): { [k in K]?: T } =>
  (value === undefined ? {} : { [key]: value } as { [k in K]?: T });
/** 名字：填了、改了才查长短；库里早就有的长名字不拦。 */
export function nameOf(row: Row, was: string | undefined, head: string, max = 40): string {
  const given = str(row, 'name');
  if (given === undefined) return was ?? bad(`请填写${head}`, head);
  pass({ name: head }, V.text(given, 'name', `请填写${head}`, max));
  return given;
}

/* ---------- 人员 ---------- */

const ROLE_OF: Record<Group['kind'], Role> = { SE: 'SE', 开发: '开发', 测试: '测试' };

/** 从几级起的角色，要管理员才能给。 */
const limitOf = (x: Job): number => Math.min(3, x.rules?.approveFromLevel ?? 3);
/** 角色和工号先按权限筛一遍：不能改的这一格不采用，这一行别的照常。 */
export function trimPerson(x: Job, row: Row): void {
  const was = row.ref ? x.s.people[row.ref.id] : null, levels = x.s.roleLevels;
  const own = was && row.give.group !== undefined ? notOwn(x.was, x.me, was.id) : null;
  if (own) {
    delete row.give.group;
    x.warn(row, `${own}。未采用`, '组');
  }
  // 选人模式没有账号，工号只是个标记，和网页一样不限
  if (was && row.give.empNo !== undefined && !x.top && x.rules) {
    delete row.give.empNo;
    x.warn(row, '修改工号需 5 级权限，未采用', '工号');
  }
  const given = names(row, 'roles');
  if (!given) return;
  const known = given.filter((role): role is Role => Object.hasOwn(levels, role));
  if (known.length !== given.length) {
    x.warn(row, `角色${given.filter((role) => !Object.hasOwn(levels, role)).map((role) => `“${role}”`).join('、')}无法识别，未采用`, '角色');
  }
  let roles = known;
  if (x.rules) {
    // 统一账号模式下“管理员”只看配置：表里写了不算，表里没写也不去掉
    const admin = !!was?.roles.includes('管理员');
    if (known.includes('管理员') && !admin) x.warn(row, '管理员由服务配置指定，不能通过文件修改，未采用', '角色');
    roles = [...known.filter((role) => role !== '管理员'), ...admin ? ['管理员' as const] : []];
  }
  delete row.give.roles;
  if (!known.length) return;
  if (was) {
    if (roles.length === was.roles.length && roles.every((role) => was.roles.includes(role))) return;
    if (x.top) row.give.roles = roles;
    else x.warn(row, '修改角色需 5 级权限，未采用', '角色');
    return;
  }
  const held = x.top ? [] : roles.filter((role) => levels[role] >= limitOf(x));
  for (const role of held) x.warn(row, `${role}为 ${levels[role]} 级角色，须由管理员指定，未采用。导入后请由管理员在看板中添加`, '角色');
  row.give.roles = roles.filter((role) => !held.includes(role));
}

export function savePerson(x: Job, row: Row): Saved {
  const was = row.ref ? x.s.people[row.ref.id] : null;
  const name = nameOf(row, was?.name, '姓名'), group = str(row, 'group');
  const apart = group === undefined ? was?.apart : group === '不分组' ? true : undefined;
  const groupId = group === undefined ? was?.groupId ?? null : apart ? null : x.at.need('group', group, '组');
  const kind = groupId ? x.s.groups[groupId].kind : null;
  const roles = names(row, 'roles') as Role[] | undefined;
  if (!was && !roles && !kind) bad('未加入组的人员须填写角色；已加入组的可不填写，按组的类型确定', '角色');
  const joinOn = str(row, 'joinOn') ?? was?.joinOn, leaveOn = str(row, 'leaveOn') ?? was?.leaveOn;
  if (joinOn && leaveOn && joinOn > leaveOn) bad('离组日不能早于进组日', '离组日');
  const empNo = str(row, 'empNo') ?? was?.empNo;
  if (row.give.empNo !== undefined && (empNo!.length > 40 || /\s/.test(empNo!))) bad('工号无效，请重新填写', '工号');
  if (was?.empNo && x.rules?.admins.includes(was.empNo) && ((was.active && row.give.active === '否') || (!was.leaveOn && leaveOn))) {
    bad('该人员是服务配置指定的管理员，请先在服务配置中移除', row.give.active === '否' ? '在名单中' : '离组日');
  }
  if (was && was.empNo && !row.byId && was.empNo === textOf('code', row.raw.empNo ?? null) && was.name !== name) {
    x.warn(row, `工号 ${was.empNo} 在名单中对应${was.name}，导入后姓名将改为${name}。如不是同一人，请更正工号后重新导入`, '姓名');
  }
  const usual = kind && !roles && !was ? ROLE_OF[kind] : null, over = usual && !x.top && x.s.roleLevels[usual] >= limitOf(x);
  if (over) x.warn(row, `${usual}为 ${x.s.roleLevels[usual]} 级角色，须由管理员指定，本次导入暂不设置角色`, '角色');
  const { apart: _apart, ...rest } = was ?? { apart: undefined };
  const next: Person = {
    leaves: [], ...rest, id: was?.id ?? x.id('p'), name, ...some('empNo', empNo),
    roles: roles ?? was?.roles ?? (usual && !over ? [usual] : []), groupId, max: numb(row, 'max') ?? was?.max ?? 100,
    active: row.give.active === undefined ? was?.active ?? true : row.give.active === '是',
    ...some('joinOn', joinOn), ...some('leaveOn', leaveOn), ...some('apart', apart),
  };
  x.s.people[next.id] = next;
  if (was && (was.active && !next.active || was.groupId !== next.groupId)) {
    const busy = list(x.s.tasks).filter((task) => isOpen(task) && task.people.includes(was.id)).length;
    if (busy) x.warn(row, `${name}仍有 ${busy} 项未完成的任务，导入后须更换人员`);
  }
  return { ref: { table: 'people', id: next.id }, kind: 'person', name };
}

/* ---------- 组 ---------- */

/** 组长要等人员表读完再找，见 saveLead。 */
export function saveGroup(x: Job, row: Row): Saved {
  const was = row.ref ? x.s.groups[row.ref.id] : null;
  const name = nameOf(row, was?.name, '组名'), kind = (str(row, 'kind') ?? was!.kind) as Group['kind'];
  const headcount = numb(row, 'headcount') ?? was?.headcount ?? 0;
  const mode = (str(row, 'mode') ?? was?.mode ?? '名单') as Group['mode'];
  if (mode === '人数' && !(headcount > 0)) bad('按人数管理的组须填写总人数', '总人数');
  if (was && kind !== was.kind && list(x.s.tasks).some((task) => task.groupId === was.id && isOpen(task))) {
    bad('组内仍有未结束的任务，不能更改类别', '类型');
  }
  const next: Group = { leadId: null, ...was, id: was?.id ?? x.id('g'), name, kind, mode, headcount: mode === '人数' ? headcount : 0 };
  x.s.groups[next.id] = next;
  return { ref: { table: 'groups', id: next.id }, kind: 'group', name };
}
export function saveLead(x: Job, row: Row, id: Id): void {
  const lead = str(row, 'lead');
  if (!lead) return;
  const leadId = x.at.person(lead, '组长');
  if (levelOf(x.s.people[leadId], x.s.roleLevels) < 3) bad(`${x.s.people[leadId].name}的角色低于 3 级，不能担任组长。请先由管理员调整角色`, '组长');
  x.s.groups[id] = { ...x.s.groups[id], leadId };
}

/* ---------- 请假、需求外工作 ---------- */

/** 已经开始的，只能改结束日期，最早到昨天：以前的占用已经记下了。 */
function span(x: Job, row: Row, was: { from: Day; to: Day } | null | undefined): { from: Day; to: Day } {
  const from = str(row, 'from') ?? was!.from, to = str(row, 'to') ?? was!.to;
  if (was && was.from < x.today) {
    if (from !== was.from) bad('已开始，只能修改结束日期。开始日期登记有误的，由管理员更正', '开始日期');
    if (to < addDays(x.today, -1)) bad(`已开始，结束日期最早可填写 ${dayText(addDays(x.today, -1), x.today)}`, '结束日期');
  }
  return from > to ? bad('结束日期不能早于开始日期', '结束日期') : { from, to };
}
const lateNote = (x: Job, row: Row, from: Day) => {
  if (row.give.from !== undefined && from < x.today) x.warn(row, '开始日期早于今日，仅影响今日及以后', '开始日期');
};
const crossing = (all: readonly { id: Id; from: Day; to: Day }[], one: { id: Id; from: Day; to: Day }) =>
  all.find((other) => other.id !== one.id && other.from <= one.to && other.to >= one.from);
const crossText = (x: Job, hit: { from: Day; to: Day }) =>
  `与已有的一条（${dayText(hit.from, x.today)}～${dayText(hit.to, x.today)}）日期重叠，导入后会新增一条。如需修改原有的一条，请从看板导出后按编号修改`;

export function saveLeave(x: Job, row: Row): Saved {
  const person = x.s.people[row.ref?.id ?? x.at.person(str(row, 'person')!, '姓名')];
  const was = person.leaves.find(({ id }) => id === row.ref?.sub);
  const day = span(x, row, was), why = str(row, 'why');
  if ((why?.length ?? 0) > 100) bad('原因最多 100 个字', '原因');
  const next: Leave = { id: was?.id ?? x.id('lv'), ...day, why: why && why !== '不在' ? why : was?.why ?? '请假' };
  const hit = was ? undefined : crossing(person.leaves, next);
  if (hit) x.warn(row, crossText(x, hit), '开始日期');
  lateNote(x, row, day.from);
  const leaves = was ? person.leaves.map((one) => (one === was ? next : one)) : [...person.leaves, next];
  x.s.people[person.id] = { ...person, leaves };
  return { ref: { table: 'people', id: person.id, sub: next.id }, kind: 'person', name: `${person.name}的请假` };
}

/** 占多少：写人数和每天投入，或者只写总人天、平摊到这几天。原来按总人天的，改了起止日总数不变；改写人数的，以后按人数算。 */
function effort(x: Job, row: Row, was: Other | null, personId: Id | null, day: { from: Day; to: Day }): Pick<Other, 'count' | 'ratio' | 'pd'> {
  const given = numb(row, 'pd'), byHead = row.give.count !== undefined || row.give.ratio !== undefined;
  if (given !== undefined && personId) bad('已填写人员的，请填写每天投入，不要填写总人天', '总人天');
  if (given !== undefined && byHead) bad('总人天不能与人数、每天投入同时填写', '总人天');
  const pd = given ?? (byHead || personId ? undefined : was?.pd);
  if (pd === undefined) {
    if (was?.pd) x.warn(row, `改为按人数和每天投入计算，原总人天 ${was.pd} 不再使用`, '总人天');
    const ratio = numb(row, 'ratio') ?? was?.ratio ?? 100, count = personId ? 1 : numb(row, 'count') ?? was?.count ?? 1;
    pass({ ratio: '每天投入（%）', count: '人数' }, V.ratio(ratio), V.pos(count, 'count', '人数须大于 0', 99));
    return { count, ratio, pd: undefined };
  }
  pass({ pd: '总人天' }, V.pos(pd, 'pd', '总人天须大于 0', 9999));
  const days = cal(x.s.calendar).range(day.from, day.to).length, each = evenly(pd, days);
  if (!days) bad('所选日期内没有工作日', '结束日期');
  if (each.count > 99) bad('平均每天超过 99 人，请核对总人天和起止日期', '总人天');
  return { ...each, pd };
}

export function saveOther(x: Job, row: Row): Saved {
  const was = row.ref ? x.s.others[row.ref.id] : null;
  const name = nameOf(row, was?.name, '工作内容'), keep = (str(row, 'kind') ?? was?.kind) === '预留';
  const person = str(row, 'person'), group = str(row, 'group');
  const personId = person ? x.at.person(person, '人员') : was?.personId ?? null;
  const groupId = personId ? x.s.people[personId].groupId : group ? x.at.need('group', group, '组') : was?.groupId ?? null;
  if (keep && personId) bad('预留人力只能填写组，不能填写人员', '人员');
  if (!personId && !groupId) bad('人员和组至少填写一项', '组');
  const day = span(x, row, was);
  const next: Other = {
    ...was, id: was?.id ?? x.id('O'), name, personId, groupId, ...effort(x, row, was, personId, day), ...day,
    ...keep ? { kind: '预留' as const } : {},
  };
  if (!next.pd) delete next.pd;
  const hit = was ? undefined : crossing(list(x.s.others)
    .filter((one) => one.name === name && one.personId === personId && one.groupId === groupId), next);
  if (hit) x.warn(row, crossText(x, hit), '开始日期');
  lateNote(x, row, day.from);
  x.s.others[next.id] = next;
  return { ref: { table: 'others', id: next.id }, kind: 'other', name };
}

/* ---------- 部件和版本 ---------- */

/** 版本：有就用，没有就加上。只差大小写、空格的当成同一个，提醒一句。 */
export function versionOf(x: Job, row: Row, componentId: Id, no: string): Id {
  const key = pair(componentId, no), known = x.at.has.version.get(key);
  if (known) return known;
  const { hit, like } = ver.find(x.s, { componentId, no }), found = hit ?? like;
  if (found) {
    if (!hit) x.warn(row, `“${no}”与已有版本“${found.no}”仅大小写或空格不同，按同一版本处理`, '版本号');
    return found.id;
  }
  const id = x.id('V');
  // 导出时还没定号的规划版本，导回来仍是规划，不能当成真版本号去查
  x.s.versions[id] = /（未定号）$/.test(no) ? { id, componentId, no, srcId: null, by: '规划', draft: {} } : { id, componentId, no, srcId: null, by: '文件' };
  x.at.has.version.set(key, id);
  return id;
}
const groupsOf = (x: Job, row: Row, key: string, kind: Group['kind'], head: string): Id[] | undefined => names(row, key)?.map((name) => {
  const id = x.at.need('group', name, head);
  return x.s.groups[id].kind === kind ? id : bad(`“${name}”不是${kind}组`, head);
});
export function saveComponent(x: Job, row: Row): Saved {
  const was = row.ref ? x.s.components[row.ref.id] : null;
  const name = nameOf(row, was?.name, '部件');
  const next: Component = {
    srcId: null, by: '文件', ...was, id: was?.id ?? '', name, project: str(row, 'project') ?? was?.project ?? '',
    devGroups: groupsOf(x, row, 'devGroups', '开发', '开发负责组') ?? was?.devGroups ?? [],
    testGroups: groupsOf(x, row, 'testGroups', '测试', '测试负责组') ?? was?.testGroups ?? [],
  };
  if (row.give.testToo === '是') next.testToo = true;
  if (row.give.testToo === '否') delete next.testToo;
  next.id ||= x.id('c');
  x.s.components[next.id] = next;
  for (const no of names(row, 'versions') ?? []) versionOf(x, row, next.id, no);
  return { ref: { table: 'components', id: next.id }, kind: 'comp', name };
}

/* ---------- 火车和班次 ---------- */

type Rule = Omit<ShiftRule, 'crowd' | 'crowdDays'>;
const RULE = {
  fixDays: ['问题修复天数', 20], testDays: ['全量测试天数', 20], testPd: ['全量测试工作量（人天）', 999], lead: ['封版前就绪天数', 20],
} as const;
const ruleKeys = Object.keys(RULE) as (keyof Rule)[];
/** 表里填了的几项。众测写 0 天就是不安排众测。 */
function ruleOf(row: Row): Partial<ShiftRule> {
  const out: Partial<ShiftRule> = {};
  for (const key of ruleKeys) {
    const value = numb(row, key), [head, top] = RULE[key];
    if (value === undefined) continue;
    if (value > top) bad(`${head}须在 0～${top} 之间`, head);
    out[key] = value;
  }
  const crowd = numb(row, 'crowdDays');
  if (crowd === undefined) return out;
  if (crowd > 20) bad('众测天数须在 0～20 之间，0 表示不安排众测', '众测天数');
  return { ...out, crowd: crowd > 0, crowdDays: crowd };
}
const COLORS = 7;
function nextColor(used: readonly number[]): number {
  for (let color = 1; color <= COLORS; color++) if (!used.includes(color)) return color;
  return used.length % COLORS + 1;
}
/** 不归本人管的火车，导入也不能改。 */
export const trainLock = (x: Job, trainId: Id): string => (x.first || !x.me || !x.was.trains[trainId] ? '' : notMine(x.was, x.me, trainId));

/** 这一班的部件还能不能调整：已发布、火车已归档、不归自己管的不行。话和网页一样；新写的行和已有的行都照它。 */
export function shiftLock(x: Job, id: Id): string {
  const { released, trainId } = x.s.shifts[id];
  if (released) return '班次已发布，不能调整部件版本';
  return x.s.trains[trainId].status === '归档' ? '火车已归档，不再发版。如需使用，请先恢复' : trainLock(x, trainId);
}

/** 只算班次的日子：把别的都拿掉，一次不到 1 毫秒。shifts：只用得上哪几班；一行一算的要给，不然行数一多就很慢。 */
export const shiftCalc = (x: Job, shifts: State['shifts'] = x.s.shifts): Calc => calcFresh({
  ...x.s, shifts, tasks: {}, targets: {}, contents: {}, demands: {}, others: {}, needs: {}, srs: {}, ars: {},
});

export function saveTrain(x: Job, row: Row): Saved {
  const was = row.ref ? x.s.trains[row.ref.id] : null;
  const name = nameOf(row, was?.name, '火车', 20), cycle = str(row, 'cycle');
  const given = names(row, 'managers'), managers = given ? x.at.people(given, '管理人') : was!.managers;
  if (given && !managers.some((id) => levelOf(x.s.people[id], x.s.roleLevels) >= 4)) bad('请至少保留一名在职管理人（需 4 级及以上权限）', '管理人');
  const read = cycle === undefined ? was!.rule.cycle : readCycle(cycle);
  if (!read) return bad('发布周期请写成“每月 25 日”“每月月底”“每周五”“每 2 周的周五”或“手工安排”', '发布周期');
  const rule = ruleOf(row), components = names(row, 'components')?.map((one) => x.at.need('component', one, '常用部件'));
  if (was && row.give.cycle !== undefined) x.warn(row, '已有班次的日期不随发布周期变化。如需调整，请在“班次”表中修改发布日', '发布周期');
  if (was && Object.keys(rule).length) keepOld(x, was, rule);
  const next: Train = {
    on: x.today, by: x.by ?? managers[0], color: nextColor(list(x.s.trains).map(({ color }) => color)), status: '运行', short: '', ...was,
    id: was?.id ?? x.id('tr'), name, managers, components: components ?? was?.components ?? [],
    rule: { ...was?.rule ?? { crowd: true, crowdDays: 3, fixDays: 1, testDays: 3, testPd: 9, lead: 0 }, ...rule, cycle: read },
  };
  if (!next.short || was?.name !== name) next.short = trainShort(x.s, name, was?.id);
  x.s.trains[next.id] = next;
  return { ref: { table: 'trains', id: next.id }, kind: 'train', name };
}
/** 封过版、发过的班次照原来的天数，不跟着火车变。 */
function keepOld(x: Job, train: Train, rule: Partial<ShiftRule>): void {
  const c = shiftCalc(x);
  for (const shift of list(x.s.shifts).filter((one) => one.trainId === train.id && (one.released || c.shift[one.id].seal <= x.today))) {
    const kept = Object.fromEntries(Object.keys(rule).map((key) => [key, train.rule[key as keyof ShiftRule]]));
    x.s.shifts[shift.id] = { ...shift, over: { ...kept, ...shift.over } };
  }
}

export function saveShift(x: Job, row: Row): Saved {
  const was = row.ref ? x.s.shifts[row.ref.id] : null;
  const trainId = was?.trainId ?? x.at.need('train', str(row, 'train')!, '火车'), train = x.s.trains[trainId];
  const no = str(row, 'no') ?? was!.no, kind = was?.kind ?? (str(row, 'kind') === '补丁' ? '补丁' : '常规');
  if (row.give.no !== undefined) pass({ no: '班次' }, V.text(no, 'no', '请填写班次号', 20));
  const lock = was ? '' : trainLock(x, trainId);
  if (lock) bad(lock, '火车');
  if (!was && train.status !== '运行') bad(`${train.name}已${train.status}，不能新增班次`, '火车');
  const release = str(row, 'release') ?? was!.over.release ?? was!.base, seal = str(row, 'seal') ?? was?.over.seal;
  if (row.give.release !== undefined && !cal(x.s.calendar).isWork(release)) bad('发布日不是工作日，请改为工作日', '发布日');
  const over: Shift['over'] = { ...was?.over, ...ruleOf(row), ...some('seal', seal) };
  // 和火车的规则一样的不单独记，以后跟着火车走
  for (const key of ['crowd', 'crowdDays', ...ruleKeys] as const) {
    const given = row.give[key === 'crowd' ? 'crowdDays' : key] !== undefined;
    if (given && kind === '常规' && over[key] === train.rule[key]) delete over[key];
  }
  const base = was?.base ?? release;
  if (release === base) delete over.release;
  else over.release = release;
  const from = str(row, 'repairOf'), repairOf = was ? was.repairOf : from ? x.at.has.shift.get(pair(trainId, from)) ?? null : null;
  if (!was && from && !repairOf) bad(`${train.name}没有班次 ${from}。如已填写，请先查看该行未采用的原因`, '修复班次');
  const next: Shift = {
    maps: kind === '补丁' && repairOf
      ? x.s.shifts[repairOf].maps
      : train.components.map((componentId) => ({ componentId, versionId: null, lead: null })),
    full: [], released: null, ...was,
    id: was?.id ?? '', trainId, no, kind, base, over, repairOf, ...some('note', str(row, 'note') ?? was?.note),
  };
  const c = shiftCalc(x, was ? { [was.id]: was } : {}), dates = c.dates(next), old = was && c.shift[was.id];
  if (dates.seal > dates.release) bad('封版日不能晚于发布日', '封版日');
  if (dates.seal < x.today && (!old || old.seal !== dates.seal)) {
    bad(`按此发布日推算，封版日 ${dayText(dates.seal, x.today)}已过。请推迟发布日或减少测试天数`, '发布日');
  }
  const off = str(row, 'off');
  const planned = was ? list(x.s.targets).filter((one) => one.plan === was.id && !one.board && !one.released && !one.withdrawn).length : 0;
  if (off) {
    if (planned) bad(`仍有 ${planned} 个交付目标计划在这一班发布，请先调整计划，再改为不发车`, '不发车原因');
    next.off = { on: x.today, by: x.by, reason: off };
  }
  if (planned && old && (old.seal !== dates.seal || old.release !== dates.release)) {
    const moved = ([['封版日', old.seal, dates.seal], ['发布日', old.release, dates.release]] as const)
      .flatMap(([what, from, to]) => (from === to ? [] : [`${what} ${dayText(from, x.today)} → ${dayText(to, x.today)}`]));
    x.warn(row, `已有 ${planned} 个交付目标计划在这一班发布，${moved.join('，')}`, '发布日');
  }
  // 班次改过名字以后，旧名字还占着编号
  next.id ||= Object.hasOwn(x.s.shifts, `${trainId}-${no}`) ? x.id(`${trainId}-${no}-`) : `${trainId}-${no}`;
  x.s.shifts[next.id] = next;
  x.at.has.shift.set(pair(trainId, no), next.id);
  return { ref: { table: 'shifts', id: next.id }, kind: 'shift', name: `${train.name} · ${no}` };
}

export function shiftOf(x: Job, trainId: Id, no: string, head: string): Id {
  return x.at.has.shift.get(pair(trainId, no)) ?? bad(`${x.s.trains[trainId].name}没有班次 ${no}。请先在“班次”表中填写；如已填写，请先查看该行未采用的原因`, head);
}
export function saveMap(x: Job, row: Row): Saved {
  const id = row.ref?.id ?? shiftOf(x, x.at.need('train', str(row, 'train')!, '火车'), str(row, 'no')!, '班次');
  const lock = shiftLock(x, id), shift = x.s.shifts[id];
  if (lock) bad(lock, shift.released ? '班次' : '火车');
  const componentId = row.ref?.sub ?? x.at.need('component', str(row, 'component')!, '部件');
  const was = shift.maps.find((map) => map.componentId === componentId), no = str(row, 'version'), lead = numb(row, 'lead');
  if (lead !== undefined && lead > 20) bad('封版前就绪天数须在 0～20 之间', '封版前就绪天数');
  const versionId = no ? versionOf(x, row, componentId, no) : was?.versionId ?? null;
  const next = { componentId, versionId, lead: lead ?? was?.lead ?? null };
  x.s.shifts[id] = { ...shift, maps: was ? shift.maps.map((map) => (map === was ? next : map)) : [...shift.maps, next] };
  const name = `${x.s.trains[shift.trainId].name} · ${shift.no} 的${x.s.components[componentId].name}`;
  return { ref: { table: 'shifts', id, sub: componentId }, kind: 'shift', name };
}
