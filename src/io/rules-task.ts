// 任务：分工到组、安排到人。一行一项。先后关系、日子等一整张表读完再一起算。
import { V } from '../plan/act.ts';
import { newTask, work } from '../plan/act-work.ts';
import { cal, list } from '../plan/base.ts';
import { calc, calcFresh, isOpen } from '../plan/calc.ts';
import { same } from '../plan/changes.ts';
import { groupsFrom, headsOf, isHead, linksIn } from '../plan/crew.ts';
import { taken } from '../plan/part.ts';
import { byTrain } from '../plan/say.ts';
import type { Demand, Group, Id, Phase, Reply, Target, Task } from '../plan/types.ts';
import { bad, dayText, pass, split } from './cells.ts';
import type { Done, Job, Row, Saved } from './import.ts';
import { nameOf, names, numb, str } from './rules-base.ts';
import { runs } from './rules-crew.ts';

const KIND = { 设计: 'SE', 开发: '开发', 测试: '测试' } as const;
const HEADS = {
  pd: '工作量（人天）', ratio: '每天投入（%）', left: '剩余工作量（人天）', count: '人数', startOn: '计划开始日期', startedOn: '实际开始日',
  leftFrom: '剩余更新日期',
} as const;

const grouped = <T>(all: readonly T[], key: (one: T) => string): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const one of all) out.get(key(one))?.push(one) ?? out.set(key(one), [one]);
  return out;
};

/** 读任务的时候交付目标不再变，按需求排一次就够。 */
const byDemand = new WeakMap<Job, Map<string, Target[]>>();
function targetsOf(x: Job, demandId: Id): Target[] {
  const all = byDemand.get(x) ?? grouped(list(x.s.targets).filter((one) => !one.withdrawn && !one.released && !one.board),
    (one) => x.s.contents[one.contentId].demandId);
  byDemand.set(x, all);
  return all.get(demandId) ?? [];
}

/** 给哪几个交付目标做：交付内容、火车没写的，就是全部。 */
function servesOf(x: Job, row: Row, was: Task | null, demand: Demand): Id[] {
  if (was && row.give.content === undefined && row.give.trains === undefined) return was.serves;
  const cell = (key: string) => ((row.raw[key] ?? null) === null ? null : split(String(row.raw[key])));
  const contents = cell('content'), trains = cell('trains')?.map((name) => ({ name, id: x.at.need('train', name, '火车') }));
  if (demand.noTrain) return trains ? bad('不随火车的需求没有交付目标，请清空火车', '火车') : [];
  let hits = targetsOf(x, demand.id);
  for (const name of contents ?? []) {
    if (!hits.some((one) => x.s.contents[one.contentId].name === name)) {
      bad(`“${demand.name}”没有进行中的交付内容“${name}”。请先在“交付目标”表中填写`, '交付内容');
    }
  }
  if (contents) hits = hits.filter((one) => contents.includes(x.s.contents[one.contentId].name));
  for (const { name, id } of trains ?? []) {
    if (!hits.some((one) => one.trainId === id)) bad(`“${demand.name}”在${name}上没有进行中的交付目标。请先在“交付目标”表中填写`, '火车');
  }
  if (trains) hits = hits.filter((one) => trains.some(({ id }) => id === one.trainId));
  return byTrain(x.s, hits.map(({ id }) => id));
}

/** 单号分成 SR 和 AR，都要是这条需求的。 */
function docsOf(x: Job, row: Row, demand: Demand): { srNo: string | null; arNos: string[] } | null {
  const given = names(row, 'docs');
  if (!given) return null;
  const { srs, ars } = x.s, head = 'SR、AR 单号';
  for (const no of given) {
    if (!Object.hasOwn(srs, no) && !Object.hasOwn(ars, no)) bad(`未找到 SR 或 AR“${no}”。请先在“SR和AR”表中填写`, head);
    const owner = srs[Object.hasOwn(srs, no) ? no : ars[no].srNo ?? '']?.demandId;
    if (owner && owner !== demand.id) bad(`${no} 属于需求“${x.s.demands[owner].name}”，不属于这条需求`, head);
  }
  const arNos = given.filter((no) => Object.hasOwn(ars, no)), direct = given.filter((no) => Object.hasOwn(srs, no));
  if (direct.length > 1) bad(`一项任务只能填写一个 SR，这里有 ${direct.length} 个`, head);
  return { srNo: direct[0] ?? ars[arNos[0]]?.srNo ?? null, arNos };
}

/** “张三（60%）”：后面写着自己每天投入多少的，和统一的不一样。 */
const whoIn = (x: Job, given: readonly string[]): { id: Id; ratio?: number }[] => given.map((text) => {
  const [, name, n] = /^(.*?)(?:（(\d+(?:\.\d+)?)%）)?$/.exec(text)!;
  if (n) pass({ ratio: '人员' }, V.ratio(+n));
  return { id: x.at.person(name, '人员'), ...n ? { ratio: +n } : {} };
});
/** 没写负责组的，照第一位所在的组；他在几个组的要写明。 */
function homeOf(x: Job, id: Id): Id | null {
  const at = groupsFrom(x.s.people[id], x.today).filter((one) => linksIn(x.s.people[id], one).length);
  return at.length < 2 ? at[0] ?? null
    : bad(`${x.s.people[id].name}同时在${at.map((one) => x.s.groups[one].name).join('、')}，请填写负责组`, '负责组');
}
type Crew = Pick<Task, 'groupId' | 'people' | 'count' | 'ratios'> & { group: Group | null };
function crewOf(x: Job, row: Row, was: Task | null, phase: keyof typeof KIND): Crew {
  const team = str(row, 'group'), given = names(row, 'people'), listed = given && whoIn(x, given);
  const groupId = team ? x.at.need('group', team, '负责组') : was?.groupId ?? (listed?.length ? homeOf(x, listed[0].id) : null);
  const group = groupId ? x.s.groups[groupId] : null, stay = !was || was.groupId === groupId;
  if (group && group.kind !== KIND[phase]) bad(`${phase}任务须由${KIND[phase]}组负责，“${group.name}”是${group.kind}组`, '负责组');
  const heads = numb(row, 'count');
  if (heads !== undefined && heads > 99) bad('人数须在 1～99 之间', HEADS.count);
  if (group?.mode === '人数') {
    if (listed?.length) bad(`${group.name}按人数安排，请填写人数，不要填写人员`, '人员');
    return { group, groupId, people: [], count: heads ?? (stay ? was?.count ?? 0 : 0) };
  }
  const people = listed ? [...new Set(listed.map(({ id }) => id))] : stay ? was?.people ?? [] : [];
  if (people.length && !group) bad(`${x.s.people[people[0]].name}尚未加入组，不能安排任务`, '人员');
  // 今天起在这个组的，临时来支援的也算
  const out = people.filter((id) => !x.s.people[id].active || !linksIn(x.s.people[id], groupId!).some(([, to]) => to >= x.today));
  if (out.length) bad(`只能填写${group!.name}的成员，${out.map((id) => x.s.people[id].name).join('、')}不是该组成员`, '人员');
  // 先约定人数、只点了一部分人的，人数比名字多
  if (heads !== undefined && heads < people.length) bad(`已填写 ${people.length} 人，人数不能比这少`, HEADS.count);
  const ratios = listed ? Object.fromEntries(listed.flatMap(({ id, ratio }) => (ratio === undefined ? [] : [[id, ratio]]))) : stay ? was?.ratios ?? {} : {};
  return {
    group, groupId, people, count: heads ?? (stay && was && was.count > was.people.length ? Math.max(was.count, people.length) : people.length),
    ...Object.keys(ratios).length ? { ratios } : {},
  };
}

/** 工作量、投入、开始日期这几格要对得上。 */
function pace(x: Job, row: Row, was: Task | null, manned: boolean) {
  const { today } = x, startOn = str(row, 'startOn'), startedOn = str(row, 'startedOn'), left = numb(row, 'left');
  const pd = numb(row, 'pd') ?? (was?.pd || (startedOn && left) || 0), ratio = numb(row, 'ratio') ?? was?.ratio ?? 100;
  const early = (['ratio', 'startOn', 'startedOn', 'left', 'leftFrom'] as const).find((key) => row.give[key] !== undefined);
  if (!manned && early) bad(`已填写${HEADS[early]}的，须填写人员或人数`, HEADS[early]);
  if (row.give.pd !== undefined || manned) pass(HEADS, V.pos(pd, 'pd', manned ? '已安排人员的任务，须填写工作量' : '工作量须大于 0，尚未估算的请留空'));
  if (row.give.ratio !== undefined) pass(HEADS, V.ratio(ratio));
  if (startOn && !startedOn && startOn < today) bad('计划开始日期早于今日。已开始的任务，请填写实际开始日和剩余工作量', HEADS.startOn);
  if (!startedOn) {
    if (left !== undefined || row.give.leftFrom !== undefined) bad('已填写剩余工作量的，须填写实际开始日', HEADS.startedOn);
    return { pd, ratio, startOn: startOn ?? was?.startOn ?? null };
  }
  if (startedOn > today) bad('实际开始日不能晚于今日', HEADS.startedOn);
  if (startedOn < x.s.calendar.range.from) bad(`实际开始日不能早于工作日历的第一天（${dayText(x.s.calendar.range.from, today)}）`, HEADS.startedOn);
  pass(HEADS, V.pos(left, 'left', '已开始的任务须填写剩余工作量；已完成的任务不必填写这一行'));
  const leftFrom = str(row, 'leftFrom') ?? today;
  if (row.give.leftFrom === undefined) x.warn(row, '未填写剩余更新日期，按今日计算', HEADS.leftFrom);
  if (leftFrom < startedOn || leftFrom > cal(x.s.calendar).next(today)) bad('剩余更新日期须在实际开始日和今日之间', HEADS.leftFrom);
  return { pd, ratio, startOn: startOn ?? was?.startOn ?? null, startedOn, left: left!, leftFrom };
}

/**
 * 派了活、组长还没接的，只有那个组的正副组长和 5 级能直接安排人，和网页一样。换了组的，原来接没接都一样，要等新的组接单（R-25）。
 * 新写的一行不拦：安排了人就当接了单，会告诉组长核对。
 */
export function trimTask(x: Job, row: Row): void {
  const was = row.ref && x.was.tasks[row.ref.id];
  if (!was || x.top || !x.me) return;
  const team = str(row, 'group'), first = was.groupId || team ? undefined : names(row, 'people')?.[0];
  const to = team ? x.at.need('group', team, '负责组') : first ? homeOf(x, whoIn(x, [first])[0].id) : was.groupId;
  const group = to && (x.was.groups[to] ?? x.s.groups[to]);
  const said = to === was.groupId && was.reply?.how === '接';
  if (!group || isHead(x.was, to, x.me.id) || (said && runs(x, to))) return;
  const seat = ['people', 'count', 'ratio', 'startOn', 'startedOn', 'left', 'leftFrom'].filter((key) => row.give[key] !== undefined);
  if (!seat.length) return;
  for (const key of seat) delete row.give[key];
  const lead = headsOf(x.s, to).map((id) => x.s.people[id].name).join('、') || '组长';
  x.warn(row, said ? `${group.name}的人员安排由${lead}或开发经理调整。人员、人数和日期未采用` : `${group.name}尚未接单，请先由${lead}接单。人员、人数和日期未采用`, seat.includes('people') ? '人员' : undefined);
}
const begun = ({ state }: Task): boolean => state !== '等分配' && state !== '等开始';

export function saveTask(x: Job, row: Row): Saved {
  const was = row.ref ? x.s.tasks[row.ref.id] : null, demand = x.s.demands[was?.demandId ?? x.at.need('demand', str(row, 'demand')!, '需求')];
  if (was && begun(was)) {
    // 已经开工的只改得了名字，别的都在前面挡下了
    x.s.tasks[was.id] = { ...was, name: nameOf(row, was.name, '任务') };
    return { ref: row.ref!, kind: 'task', name: `${demand.name} · ${was.name}`, demandId: demand.id };
  }
  const phase = was?.phase ?? str(row, 'phase') as Phase;
  if (phase === '配合测试' || phase === '返修') return bad(`${phase}任务请在看板中分工或退回修改时新增，不能通过文件导入`, '阶段');
  if (!was && demand.end) bad(`“${demand.name}”已${demand.end.kind}，不能新增任务`, '需求');
  if (!was && demand.track) bad('只跟踪的需求不能安排任务', '需求');
  const name = nameOf(row, was?.name, '任务'), serves = servesOf(x, row, was, demand), docs = docsOf(x, row, demand);
  const { group, ...crew } = crewOf(x, row, was, phase), manned = crew.count > 0, days = pace(x, row, was, manned);
  // 组里已经接单的，换组要对方接收，文件里改不了
  if (was && taken(was) && was.groupId !== crew.groupId) bad(`${x.s.groups[was.groupId!].name}已接单，更换负责组请在看板中“转交其他组”`, '负责组');
  const part = str(row, 'component'), doc = docs && (x.s.ars[docs.arNos[0]] ?? x.s.srs[docs.srNo ?? '']);
  const componentId = part ? x.at.need('component', part, '部件') : was?.componentId ?? doc?.componentId ?? null;
  const target = x.s.targets[serves[0]], shiftId = target?.plan ?? target?.expect?.shiftId ?? null;
  const versionId = componentId === was?.componentId && was.versionId ? was.versionId
    : doc && doc.componentId === componentId && doc.versionId ? doc.versionId : work.verOf(x.s, shiftId, componentId);

  const moved = !!was && was.groupId !== crew.groupId, by = x.by ?? group?.leadId ?? null;
  const said = moved ? null : was?.reply ?? null;
  // 安排了人就是接了单；预计就绪日等整张表算完再填
  const reply: Reply | null = manned && said?.how !== '接' ? { how: '接', readyOn: null, reason: '', on: x.today, by } : said;
  const owner = was && !moved && was.ownerId && (group?.mode === '人数' || crew.people.includes(was.ownerId)) ? was.ownerId : null;
  const { startedOn } = { startedOn: null, ...days };
  const next: Partial<Task> & { demandId: Id } = {
    demandId: demand.id, phase, name, serves, componentId, versionId, ...docs ?? {}, ...crew, ...days, reply,
    ownerId: manned ? owner ?? crew.people[0] ?? group?.leadId ?? null : null,
    state: startedOn ? '进行中' : manned ? '等开始' : '等分配',
    sentOn: crew.groupId && (!was || moved) ? x.today : was?.sentOn ?? null,
    ...moved ? { asks: [], plan: null } : {},
    ...startedOn ? { segs: [{ from: startedOn, to: null, ...crew, ratio: days.ratio }] } : {},
  };
  const id: Id = was?.id ?? newTask(x, next);   // 早先写好的依赖照阶段和目标接上（X-09）
  const { ratios: _ratios, ...rest } = x.s.tasks[id];
  x.s.tasks[id] = { ...rest, ...next };
  return { ref: { table: 'tasks', id }, kind: 'task', name: `${demand.name} · ${name}`, demandId: demand.id };
}

/* ---------- 整张表读完以后 ---------- */

/** 开发等设计、测试等开发，和“分工”里挂的一样。人改过先后的不动。 */
function chain(x: Job, tasks: readonly Done[]): void {
  const fresh = new Map(tasks.map(({ row, saved }) => [saved.ref.id, { row, isNew: !row.ref }]));
  const all = grouped(list(x.s.tasks), ({ demandId }) => demandId);
  for (const demandId of new Set(tasks.map(({ saved }) => saved.demandId!))) {
    const mine = (all.get(demandId) ?? []).map((one) => ({ ...one })), touched = mine.filter(({ id }) => fresh.has(id));
    const meets = (a: Task, b: Task) => (!a.serves.length && !b.serves.length) || a.serves.some((id) => b.serves.includes(id));
    const front = (task: Task, phase: Phase) => mine.filter((one) => one.phase === phase && isOpen(one) && meets(one, task));
    for (const task of touched) {
      const { row, isNew } = fresh.get(task.id)!;
      const before = task.phase === '开发' ? front(task, '设计') : task.phase === '测试' ? front(task, '开发') : [];
      if (task.startedOn && before.length) {
        const what = before.map(({ name }) => `“${name}”`).join('、');
        x.warn(row, `前序${before[0].phase}任务${what}未完成，这项任务已开始，请核对。已完成的任务不必填写`, HEADS.startedOn);
      } else if (isNew) task.after = before.map(({ id }) => id);
    }
    const only = { ...x.s, tasks: Object.fromEntries(mine.map((one) => [one.id, one])) };
    work.relink(only, [...new Set(touched.flatMap(({ serves }) => serves))]);
    for (const one of mine) if (!same(one, x.s.tasks[one.id])) x.s.tasks[one.id] = one;
  }
}

const md = (x: Job, day: string) => dayText(day, x.today);

export function afterTasks(x: Job, saved: readonly Done[]): void {
  const tasks = saved.filter(({ row }) => !row.ref || !begun(x.was.tasks[row.ref.id]));
  if (!tasks.length) return;
  chain(x, tasks);
  const after = calcFresh(x.s), before = calc(x.was);
  const crews = { person: new Map<Id, Row>(), group: new Map<Id, Row>() };
  for (const { row, saved: { ref: { id } } } of tasks) {
    const task = x.s.tasks[id], { start, end } = after.task[id], was = x.was.tasks[id];
    if (task.state === '等分配') continue;
    const plan = start ? { start, end } : null;
    x.s.tasks[id] = {
      ...task, plan, firstPlan: task.firstPlan ?? plan,
      plans: was?.plan && !same(was.plan, plan) ? [...task.plans, { ...was.plan, on: x.today, by: x.by, reason: x.reason }] : task.plans,
      reply: task.reply && !was?.reply ? { ...task.reply, readyOn: end } : task.reply,
    };
    for (const one of task.people) if (!crews.person.has(one)) crews.person.set(one, row);
    if (!task.people.length && task.groupId && !crews.group.has(task.groupId)) crews.group.set(task.groupId, row);
  }
  // 比原来超得更多的，一个人、一个组只说一条
  for (const kind of ['person', 'group'] as const) {
    for (const [id, row] of crews[kind]) {
      const top = (all: { last: { over: number } }[]) => Math.max(0, ...all.map(({ last }) => last.over));
      const over = after.overs(kind, id), table = kind === 'person' ? 'people' : 'groups';
      if (!over.length || top(over) <= (Object.hasOwn(x.was[table], id) ? top(before.overs(kind, id)) : 0)) continue;
      const { from, to, last } = over.find(({ last }) => last.over === top(over))!, name = x.s[table][id].name;
      const much = kind === 'person' ? `每天 ${last.used}%，上限 ${last.cap}%` : `每天需 ${last.used / 100} 人，现有 ${last.cap / 100} 人`;
      x.warn(row, `${name}在 ${md(x, from)}${from === to ? '' : `～${md(x, to)}`}${kind === 'person' ? '负载超限' : '人力不足'}：${much}`, kind === 'person' ? '人员' : HEADS.count);
    }
  }
}
