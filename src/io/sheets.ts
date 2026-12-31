// Excel 模板有哪几张表、每张表哪几列，库里的一条记录写进表里是什么样。
// 导出照这里写，导入照这里比：一格和“现在导出会写的”一样，就是没改。所以导出再导入一定没有变化。
import type { Workbook, Worksheet } from 'exceljs';
import { list } from '../plan/base.ts';
import { rateOf } from '../plan/calc.ts';
import { END, headcountOn, joinsOf, rowsFrom, simple } from '../plan/crew.ts';
import { taskWord } from '../plan/say.ts';
import type {
  Ar, Component, Content, Cycle, Day, Demand, Group, Id, Join, Leave, Other, Person, Shift, ShiftMap, Sr, State, Target, Task, Train,
} from '../plan/types.ts';
import { ApiError } from '../server/errors.ts';
import { dayText } from './cells.ts';
import { cellValue, readUpload, type ExcelValue } from './read-xlsx.ts';

export type Cell = string | number | null;
export type Cells = Record<string, Cell>;

/** code：单号、版本号一类，Excel 容易当成数字；list：几个用“、”隔开；info：给人看的，导入时不读。 */
export type Kind = 'text' | 'code' | 'list' | 'date' | 'int' | 'num' | 'percent' | 'info' | readonly string[];
export interface Column {
  key: string;
  head: string;
  kind: Kind;
  /** 新加一行必须填。 */
  must?: true;
  /** 归在哪一条下面、是什么：有编号的行不能靠它挪地方。 */
  fixed?: true;
  /** 对应记录的哪几个字段，查“谁改过这一格”用。 */
  of: readonly string[];
  /** 2.2.0 以前的表头，照样认。 */
  old?: string;
  /** 以前的叫法 → 现在的叫法。 */
  was?: Readonly<Record<string, string>>;
}

const col = (
  key: string, head: string, kind: Kind, of: string | readonly string[] = key, more: Pick<Column, 'must' | 'fixed' | 'old' | 'was'> = {},
): Column =>
  ({ key, head, kind, of: typeof of === 'string' ? [of] : of, ...more });
const must = { must: true } as const;
const fixed = { fixed: true } as const;
const both = { must: true, fixed: true } as const;
const YES = ['是', '否'] as const;
const info = col('info', '当前情况', 'info', []);
const id = col('id', '编号', 'code', []);
const rule = (over?: 'over'): Column[] => [
  col('crowdDays', '众测天数', 'int', over ?? 'rule'),
  col('fixDays', '问题修复天数', 'int', over ?? 'rule'),
  col('testDays', '全量测试天数', 'int', over ?? 'rule'),
  col('testPd', '全量测试工作量（人天）', 'num', over ?? 'rule'),
  col('lead', '封版前就绪天数', 'int', over ?? 'rule'),
];

export const SHEETS = {
  人员: [
    col('name', '姓名', 'text', 'name', must),
    col('empNo', '工号', 'code'),
    col('roles', '角色', 'list'),
    col('group', '组', 'text', ['groupId', 'apart', 'joins']),
    col('max', '每天最多投入（%）', 'percent'),
    col('joinOn', '到岗日', 'date', 'joinOn', { old: '进组日' }),
    col('leaveOn', '最后在职日', 'date', 'leaveOn', { old: '离组日' }),
    col('active', '在名单中', YES),
    id,
  ],
  组: [
    col('name', '组名', 'text', 'name', must),
    col('kind', '类型', ['SE', '开发', '测试'], 'kind', must),
    col('lead', '组长', 'text', 'leadId'),
    col('deputies', '副组长', 'list', ['deputyIds', 'headTo']),
    col('mode', '管理方式', ['名单', '人数']),
    col('headcount', '总人数', 'num', ['headcount', 'heads']),
    col('heads', '以后的人数', 'list'),
    id,
  ],
  成员与投入: [
    col('person', '姓名', 'text', [], both),
    col('group', '组', 'text', [], both),
    col('kind', '类型', ['长期', '临时支援'], [], both),
    col('ratio', '每天投入（%）', 'percent', ['joins', 'temps', 'max'], must),
    col('from', '开始日期', 'date', ['joins', 'temps']),
    col('to', '结束日期', 'date', ['joins', 'temps']),
    col('outs', '从哪些组调出', 'list', 'temps'),
    id,
  ],
  请假: [
    col('person', '姓名', 'text', [], both),
    col('from', '开始日期', 'date', 'leaves', must),
    col('to', '结束日期', 'date', 'leaves', must),
    col('why', '原因', 'text', 'leaves'),
    id,
  ],
  需求外工作: [
    col('name', '工作内容', 'text', 'name', must),
    col('kind', '类型', ['需求外工作', '机动人力'], 'kind', { fixed: true, was: { 预留: '机动人力' } }),
    col('person', '人员', 'text', 'personId'),
    col('group', '组', 'text', 'groupId'),
    col('count', '人数', 'num'),
    col('ratio', '每天投入（%）', 'percent'),
    col('pd', '总人天', 'num'),
    col('from', '开始日期', 'date', 'from', must),
    col('to', '结束日期', 'date', 'to', must),
    id,
  ],
  部件: [
    col('name', '部件', 'text', 'name', must),
    col('project', '项目', 'text'),
    col('devGroups', '开发负责组', 'list'),
    col('testGroups', '测试负责组', 'list'),
    col('testToo', '测试也须在就绪日前完成', YES),
    col('versions', '版本号', 'list', []),
    id,
  ],
  火车: [
    col('name', '火车', 'text', 'name', must),
    col('managers', '管理人', 'list', 'managers', must),
    col('cycle', '发布周期', 'text', 'rule', must),
    col('components', '常用部件', 'list'),
    ...rule(),
    info,
    id,
  ],
  班次: [
    col('train', '火车', 'text', [], both),
    col('no', '班次', 'code', 'no', must),
    col('release', '发布日', 'date', ['base', 'over'], must),
    col('kind', '类型', ['常规', '补丁'], 'kind', fixed),
    col('repairOf', '修复班次', 'code', 'repairOf', fixed),
    col('seal', '封版日', 'date', 'over'),
    ...rule('over'),
    col('off', '不发车原因', 'text'),
    col('note', '备注', 'text'),
    info,
    id,
  ],
  班次部件: [
    col('train', '火车', 'text', [], both),
    col('no', '班次', 'code', [], both),
    col('component', '部件', 'text', [], both),
    col('version', '版本号', 'code', 'maps'),
    col('lead', '封版前就绪天数', 'int', 'maps'),
  ],
  需求: [
    col('name', '需求', 'text', 'name', must),
    col('rr', 'RR 号', 'code'),
    col('kind', '类型', ['需求', '专项', '临时事务']),
    col('by', '提出人', 'text'),
    col('on', '提出日期', 'date'),
    col('urgent', '紧急程度', ['紧急', '固定日期', '普通', '技术改进']),
    col('urgentWhy', '紧急理由', 'text'),
    col('noTrain', '不随火车', YES),
    col('dueOn', '要求完成日期', 'date'),
    col('desc', '说明', 'text'),
    info,
    id,
  ],
  交付目标: [
    col('demand', '需求', 'text', [], both),
    col('content', '交付内容', 'text', [], fixed),
    col('train', '火车', 'text', [], fixed),
    col('wantShift', '期望班次', 'code', 'expect'),
    col('wantDate', '期望日期', 'date', 'expect'),
    col('plan', '计划班次', 'code'),
    col('needTest', '需要测试', YES),
    info,
    id,
  ],
  SR和AR: [
    col('kind', '类型', ['SR', 'AR'], [], both),
    col('no', '单号', 'code', [], both),
    col('name', '名称', 'text', 'name', must),
    col('up', '上级单号', 'code', ['rrNo', 'srNo'], fixed),
    col('demand', '需求', 'text', 'demandId', fixed),
    col('content', '交付内容', 'text', 'contentId', fixed),
    col('component', '部件', 'text', ['componentId', 'compText']),
    col('version', '版本号', 'code', ['versionId', 'verText']),
    col('dev', '开发人员', 'list'),
    col('test', '测试人员', 'list'),
    col('work', '工作量', 'num'),
    col('unit', '单位', 'text'),
  ],
  任务: [
    col('demand', '需求', 'text', [], both),
    col('content', '交付内容', 'list', 'serves'),
    col('trains', '火车', 'list', 'serves'),
    col('phase', '阶段', ['设计', '开发', '测试', '配合测试', '返修'], [], both),
    col('name', '任务', 'text', 'name', must),
    col('component', '部件', 'text', 'componentId'),
    col('docs', 'SR、AR 单号', 'list', ['srNo', 'arNos']),
    col('group', '负责组', 'text', 'groupId'),
    col('pd', '工作量（人天）', 'num'),
    col('people', '人员', 'list', ['people', 'ratios', 'ratio']),
    col('count', '人数', 'int'),
    col('ratio', '每天投入（%）', 'percent'),
    col('startOn', '计划开始日期', 'date'),
    col('startedOn', '实际开始日', 'date'),
    col('left', '剩余工作量（人天）', 'num'),
    col('leftFrom', '剩余更新日期', 'date'),
    info,
    id,
  ],
} as const satisfies Record<string, readonly Column[]>;

export type SheetName = keyof typeof SHEETS;
export const sheetNames = Object.keys(SHEETS) as SheetName[];
export const columnsOf = (sheet: SheetName): readonly Column[] => SHEETS[sheet];
/** 记着从哪一版导出的，藏起来的一张表。 */
export const META = '导出信息';
export const EXAMPLE = '【示例】';

/* ---------- 编号换成名字 ---------- */

const WEEK = '日一二三四五六';

/** 同名的带上工号或编号，写进表里也分得清。 */
const named = (all: readonly { id: Id; name: string; mark?: string }[]): ((id: Id | null | undefined) => string | null) => {
  const count = new Map<string, number>();
  for (const { name } of all) count.set(name, (count.get(name) ?? 0) + 1);
  const text = new Map(all.map((one) => [one.id, count.get(one.name)! > 1 ? `${one.name}（${one.mark || one.id}）` : one.name]));
  return (key) => (key ? text.get(key) ?? null : null);
};

/** 看一份数据：名字、所属关系都先排好，几万行也只查表。 */
export interface Look {
  s: State;
  person(id: Id | null | undefined): string | null;
  component(id: Id | null | undefined): string | null;
  versions(componentId: Id): string[];
  contents(demandId: Id): Content[];
  targets(contentId: Id): Target[];
}
const grouped = <T>(all: readonly T[], key: (one: T) => string): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const one of all) out.get(key(one))?.push(one) ?? out.set(key(one), [one]);
  return out;
};
const once = <T>(make: () => T): (() => T) => { let made: { value: T } | undefined; return () => (made ??= { value: make() }).value; };

export function look(s: State): Look {
  const person = once(() => named(list(s.people).map((one) => ({ ...one, mark: one.empNo }))));
  const component = once(() => named(list(s.components).map((one) => ({ ...one, mark: one.project }))));
  const versions = once(() => grouped(list(s.versions), (one) => one.componentId));
  const contents = once(() => grouped(list(s.contents), (one) => one.demandId));
  const targets = once(() => grouped(list(s.targets), (one) => one.contentId));
  return {
    s,
    person: (key) => person()(key),
    component: (key) => component()(key),
    versions: (key) => (versions().get(key) ?? []).map(({ no }) => no),
    contents: (key) => contents().get(key) ?? [],
    targets: (key) => targets().get(key) ?? [],
  };
}

export const join = (names: readonly (string | null | undefined)[]): string | null => names.filter(Boolean).join('、') || null;
const yes = (value: boolean): string => (value ? '是' : '否');

function cycleText(s: State, cycle: Cycle): string {
  switch (cycle.kind) {
    case '每月': return `每月 ${cycle.day} 日`;
    case '月底': return '每月月底';
    case '每几周': return cycle.weeks === 1 ? `每周${WEEK[cycle.weekday]}` : `每 ${cycle.weeks} 周的周${WEEK[cycle.weekday]}`;
    case '手工': return '手工安排';
    case '跟随': return `跟随 ${s.trains[cycle.trainId]?.name ?? '另一列火车'}${cycle.offset ? `，差 ${cycle.offset} 个工作日` : ''}`;
  }
}
/** 认不出的是 null。 */
export function readCycle(text: string): Cycle | null {
  const line = text.replace(/\s+/g, '');
  const day = /^每月(\d{1,2})[日号]?$/.exec(line);
  if (day) return +day[1] >= 1 && +day[1] <= 31 ? { kind: '每月', day: +day[1] } : null;
  if (/^(每月)?月[底末]$/.test(line)) return { kind: '月底' };
  const week = /^每(\d{1,2})?周(?:的?(?:周|星期))?([一二三四五])$/.exec(line), weeks = +(week?.[1] ?? 1);
  if (week) return weeks >= 1 && weeks <= 12 ? { kind: '每几周', weeks, weekday: WEEK.indexOf(week[2]) } : null;
  return /^手工(安排)?$/.test(line) ? { kind: '手工' } : null;
}

/* ---------- 一条记录写成一行 ---------- */

/** 表里的一行说的是哪条记录：`rec` 是它所在的那条，`sub` 是里面的哪一条（请假、班次里的部件）。 */
export interface Ref { table: keyof State; id: Id; sub?: Id }
export const keyOf = ({ table, id: key }: Ref): string => `${table}/${key}`;

const groupNames = (v: Look, ids: readonly Id[]) => join(ids.map((key) => v.s.groups[key]?.name));
const personCells = (v: Look, one: Person): Cells => ({
  name: one.name, empNo: one.empNo ?? null, roles: join(one.roles), max: one.max,
  // 在几个组、分几段的，各组投入写在“成员与投入”表，这里只写名字
  group: groupNames(v, [...new Set(rowsFrom(one, v.s.today).map(({ groupId }) => groupId))]) ?? (one.apart ? '不分组' : null),
  joinOn: one.joinOn ?? null, leaveOn: one.leaveOn ?? null, active: yes(one.active), id: one.id,
});
const groupCells = (v: Look, one: Group): Cells => ({
  name: one.name, kind: one.kind, lead: v.person(one.leadId), mode: one.mode,
  deputies: join((one.deputyIds ?? []).filter((key) => (one.headTo?.[key] ?? END) >= v.s.today).map(v.person)),
  headcount: one.mode === '人数' ? headcountOn(one, v.s.today) : null,
  heads: join((one.heads ?? []).filter(({ from }) => from > v.s.today).map(({ from, count }) => `${from} 起 ${count} 人`)), id: one.id,
});
/** 长期的一段靠组和起始日认，临时支援靠自己的编号。 */
export const segOf = ({ groupId, from }: Pick<Join, 'groupId' | 'from'>): Id => `${groupId}@${from ?? ''}`;
/** “成员与投入”的编号：人和段写在一起。 */
export const SEG = '|';
function shareCells(v: Look, one: Person, sub: Id): Cells | null {
  const temp = one.temps?.find(({ id: key }) => key === sub), seg = temp ?? joinsOf(one).find((join) => segOf(join) === sub);
  return seg ? {
    person: v.person(one.id) ?? one.name, group: v.s.groups[seg.groupId]?.name ?? null, kind: temp ? '临时支援' : '长期', ratio: seg.ratio,
    from: seg.from ?? null, to: seg.to ?? null,
    outs: temp ? join(temp.outs.map(({ groupId, ratio }) => `${v.s.groups[groupId]?.name ?? ''}（${ratio}%）`)) : null, id: `${one.id}${SEG}${sub}`,
  } : null;
}
const leaveCells = (v: Look, person: Person, one: Leave): Cells =>
  ({ person: v.person(person.id) ?? person.name, from: one.from, to: one.to, why: one.why || null, id: one.id });
const otherCells = (v: Look, one: Other): Cells => ({
  name: one.name, kind: one.kind === '预留' ? '机动人力' : '需求外工作', person: v.person(one.personId),
  group: one.groupId ? v.s.groups[one.groupId]?.name ?? null : null,
  // 按总人天登记的，人数和每天投入是算出来的，不写
  count: one.personId || one.pd ? null : one.count, ratio: one.pd ? null : one.ratio, pd: one.pd ?? null,
  from: one.from, to: one.to, id: one.id,
});
const componentCells = (v: Look, one: Component): Cells => ({
  name: one.name, project: one.project || null, devGroups: groupNames(v, one.devGroups), testGroups: groupNames(v, one.testGroups),
  testToo: one.testToo ? '是' : null, versions: join(v.versions(one.id)), id: one.id,
});
const trainCells = (v: Look, one: Train): Cells => ({
  name: one.name, managers: join(one.managers.map(v.person)), cycle: cycleText(v.s, one.rule.cycle),
  components: join(one.components.map(v.component)), crowdDays: one.rule.crowd ? one.rule.crowdDays : 0,
  fixDays: one.rule.fixDays, testDays: one.rule.testDays, testPd: one.rule.testPd, lead: one.rule.lead, info: one.status, id: one.id,
});
function shiftCells(v: Look, one: Shift): Cells {
  const { over, released, off } = one, train = v.s.trains[one.trainId];
  const crowd = over.crowd === undefined && over.crowdDays === undefined ? null
    : over.crowd ?? train?.rule.crowd ? over.crowdDays ?? train?.rule.crowdDays ?? 0 : 0;
  return {
    train: train?.name ?? null, no: one.no, release: over.release ?? one.base, kind: one.kind,
    repairOf: one.repairOf ? v.s.shifts[one.repairOf]?.no ?? null : null, seal: over.seal ?? null,
    crowdDays: crowd, fixDays: over.fixDays ?? null, testDays: over.testDays ?? null, testPd: over.testPd ?? null, lead: over.lead ?? null,
    off: off?.reason || (off ? '不发车' : null), note: one.note ?? null, id: one.id,
    info: released ? `已于 ${dayText(released.on, v.s.today)}发布` : off ? '不发车' : null,
  };
}
const mapCells = (v: Look, shift: Shift, one: ShiftMap): Cells => ({
  train: v.s.trains[shift.trainId]?.name ?? null, no: shift.no, component: v.component(one.componentId),
  version: one.versionId ? v.s.versions[one.versionId]?.no ?? null : null, lead: one.lead,
});
const demandCells = (v: Look, one: Demand): Cells => ({
  name: one.name, rr: one.rr, kind: one.kind, by: v.person(one.by), on: one.on,
  urgent: one.urgent ?? null, urgentWhy: one.urgentWhy || null,
  noTrain: yes(one.noTrain), dueOn: one.dueOn, desc: one.desc || null, id: one.id,
  info: one.end ? `已${one.end.kind}（${dayText(one.end.on, v.s.today)}）` : one.back ? '已退回，待补充' : one.track ? '只跟踪' : one.scopeTBD ? '范围待确认' : null,
});
function targetInfo(v: Look, one: Target): string {
  const at = (key: Id) => v.s.shifts[key]?.no ?? '';
  if (one.withdrawn) return `已撤出（${dayText(one.withdrawn.on, v.s.today)}）`;
  if (one.released) return `已随 ${at(one.released.shiftId)} 发布（${dayText(one.released.on, v.s.today)}）`;
  if (one.board) return `已上车 ${at(one.board.shiftId)}`;
  return one.merged ? '代码已合入' : one.plan ? '已排期' : '未排期';
}
function targetCells(v: Look, content: Content, one: Target | null): Cells {
  const no = (key: Id | null | undefined) => (key ? v.s.shifts[key]?.no ?? null : null);
  return {
    demand: v.s.demands[content.demandId]?.name ?? null, content: content.name, train: one ? v.s.trains[one.trainId]?.name ?? null : null,
    wantShift: no(one?.expect?.shiftId), wantDate: one?.expect?.date ?? null, plan: no(one?.plan), needTest: yes(content.needTest),
    info: one ? targetInfo(v, one) : '交付火车待定', id: one ? one.id : content.id,
  };
}
const docCells = (v: Look, one: Sr | Ar): Cells => ({
  no: one.no, name: one.name, component: v.component(one.componentId) ?? (one.compText || null),
  version: (one.versionId && v.s.versions[one.versionId]?.no) || one.verText || null,
});
const srCells = (v: Look, one: Sr): Cells => ({
  ...docCells(v, one), kind: 'SR', up: one.rrNo, demand: one.demandId ? v.s.demands[one.demandId]?.name ?? null : null,
  content: one.contentId ? v.s.contents[one.contentId]?.name ?? null : null,
});
const arCells = (v: Look, one: Ar): Cells => ({
  ...docCells(v, one), kind: 'AR', up: one.srNo, dev: join(one.dev), test: join(one.test), work: one.work, unit: one.unit || null,
});
function taskCells(v: Look, one: Task): Cells {
  const targets = one.serves.flatMap((key) => v.s.targets[key] ?? []);
  const uniq = (names: (string | undefined)[]) => join([...new Set(names)]);
  return {
    demand: v.s.demands[one.demandId]?.name ?? null, content: uniq(targets.map((target) => v.s.contents[target.contentId]?.name)),
    trains: uniq(targets.map((target) => v.s.trains[target.trainId]?.name)), phase: one.phase, name: one.name,
    component: v.component(one.componentId), docs: join([one.srNo, ...one.arNos]),
    group: one.groupId ? v.s.groups[one.groupId]?.name ?? null : null,
    pd: one.pd || null, // 和统一的投入不一样的人，后面写上自己的
    people: join(one.people.map((key) => `${v.person(key)}${one.ratios?.[key] !== undefined && rateOf(one, key) !== one.ratio ? `（${rateOf(one, key)}%）` : ''}`)),
    // 点了名的正好是这几个人，就不用再写
    count: one.people.length === one.count ? null : one.count || null,
    ratio: one.state === '等分配' ? null : one.ratio, startOn: one.startOn, startedOn: one.startedOn,
    left: one.startedOn && !one.doneOn ? one.left : null, leftFrom: one.startedOn && !one.doneOn ? one.leftFrom : null,
    info: one.doneOn ? `${taskWord[one.state]}（${dayText(one.doneOn, v.s.today)}）` : taskWord[one.state], id: one.id,
  };
}

/** 这一行现在写出来是什么；`rec` 可以换成它以前的样子。没有这一条是 null。 */
export function cellsOf(v: Look, sheet: SheetName, ref: Ref, rec?: unknown): Cells | null {
  const table = v.s[ref.table] as Record<Id, unknown>;
  const one = rec ?? (Object.hasOwn(table, ref.id) ? table[ref.id] : undefined);
  if (!one) return null;
  switch (sheet) {
    case '人员': return personCells(v, one as Person);
    case '组': return groupCells(v, one as Group);
    case '成员与投入': return shareCells(v, one as Person, ref.sub ?? '');
    case '请假': {
      const leave = (one as Person).leaves.find((leave) => leave.id === ref.sub);
      return leave ? leaveCells(v, one as Person, leave) : null;
    }
    case '需求外工作': return otherCells(v, one as Other);
    case '部件': return componentCells(v, one as Component);
    case '火车': return trainCells(v, one as Train);
    case '班次': return shiftCells(v, one as Shift);
    case '班次部件': {
      const map = (one as Shift).maps.find((map) => map.componentId === ref.sub);
      return map ? mapCells(v, one as Shift, map) : null;
    }
    case '需求': return demandCells(v, one as Demand);
    case '交付目标': {
      if (ref.table === 'contents') return targetCells(v, one as Content, null);
      const content = v.s.contents[(one as Target).contentId];
      return content ? targetCells(v, content, one as Target) : null;
    }
    case 'SR和AR': return ref.table === 'srs' ? srCells(v, one as Sr) : arCells(v, one as Ar);
    case '任务': return taskCells(v, one as Task);
  }
}

/** 这张表现在有哪几行，按看着顺的先后。 */
export function refsOf(v: Look, sheet: SheetName): Ref[] {
  const { s } = v;
  const all = (table: keyof State): Ref[] => Object.keys(s[table] as object).map((key) => ({ table, id: key }));
  const demands = [...new Set([...s.order, ...Object.keys(s.demands)])].filter((key) => s.demands[key]);
  const release = ({ over, base }: Shift) => over.release ?? base;
  const trains = Object.keys(s.trains);
  const shifts = list(s.shifts).sort((a, b) => trains.indexOf(a.trainId) - trains.indexOf(b.trainId) || (release(a) < release(b) ? -1 : 1));
  switch (sheet) {
    case '人员': return all('people');
    case '组': return all('groups');
    // 一个组名说不清的才列：在几个组、只投一部分、分时段、有临时支援
    case '成员与投入': return list(s.people).filter((one) => !simple(one, s.today)).flatMap((one) => [
      ...rowsFrom(one, s.today).map(segOf), ...(one.temps ?? []).filter(({ to }) => to >= s.today).map(({ id: key }) => key),
    ].map((sub) => ({ table: 'people', id: one.id, sub } as const)));
    case '请假': return list(s.people).flatMap((one) => one.leaves.map((leave) => ({ table: 'people', id: one.id, sub: leave.id } as const)));
    case '需求外工作': return all('others');
    case '部件': return all('components');
    case '火车': return all('trains');
    case '班次': return shifts.map((one) => ({ table: 'shifts', id: one.id }));
    case '班次部件': return shifts.flatMap((one) => one.maps.map((map) => ({ table: 'shifts', id: one.id, sub: map.componentId } as const)));
    case '需求': return demands.map((key) => ({ table: 'demands', id: key }));
    case '交付目标': return demands.flatMap((key) => v.contents(key)).flatMap((content): Ref[] => {
      const targets = v.targets(content.id);
      return targets.length ? targets.map((one) => ({ table: 'targets', id: one.id })) : [{ table: 'contents', id: content.id }];
    });
    case 'SR和AR': return [...all('srs'), ...all('ars')];
    case '任务': {
      const at = new Map(demands.map((key, index) => [key, index]));
      const place = (one: Task) => at.get(one.demandId) ?? 0;
      return list(s.tasks).sort((a, b) => place(a) - place(b)).map((one) => ({ table: 'tasks', id: one.id }));
    }
  }
}

/* ---------- 读文件 ---------- */

export interface BookRow { line: number; cells: Record<string, ExcelValue> }
export interface BookSheet { heads: string[]; rows: BookRow[] }
export interface Book {
  sheets: Partial<Record<SheetName, BookSheet>>;
  /** 从看板导出的：哪一版、哪一天。手填的是 null。 */
  from: { version: number; today: Day; mark?: string } | null;
  /** 1.x 旧模板的表；不是旧模板就是空的。 */
  old: string[];
}

const oldSheets = ['事务', '请假和借调', '并行占用', '班次参数'];
const headOf = (value: ExcelValue): string => String(value ?? '').replace(/^\*\s*/, '').trim();

function readSheet(name: SheetName, sheet: Worksheet): BookSheet {
  const at = new Map<string, number>();
  const heads: string[] = [], now = new Map(columnsOf(name).flatMap(({ old, head }) => (old ? [[old, head] as const] : [])));
  sheet.getRow(1).eachCell((cell, index) => {
    const read = headOf(cellValue(cell.value)), head = now.get(read) ?? read;
    if (head) { heads.push(head); if (!at.has(head)) at.set(head, index); }
  });
  const columns = columnsOf(name).filter(({ kind, head }) => kind !== 'info' && at.has(head));
  const rows: BookRow[] = [];
  sheet.eachRow((row, line) => {
    if (line === 1) return;
    const cells = Object.fromEntries(columns.map(({ key, head, was }) => {
      const value = cellValue(row.getCell(at.get(head)!).value);
      return [key, (typeof value === 'string' && was?.[value.trim()]) || value];
    }));
    const filled = Object.values(cells).filter((value) => value !== null);
    if (filled.length && !filled.some((value) => typeof value === 'string' && value.startsWith(EXAMPLE))) rows.push({ line, cells });
  });
  return { heads, rows };
}

/** 三万行安排解开约 23 MB，留出余量。 */
const MAX_BOOK = 64 * 1024 * 1024;

/** 引入用的单据清单，常被拿到这里来。只看表名和表头：空的、内容写错的也认得，不叫人去下载看板模板重填。 */
function isSourceList({ worksheets }: Workbook): boolean {
  if (worksheets.some(({ name }) => name === '单据')) return true;
  const heads: string[] = [];
  worksheets[0]?.getRow(1).eachCell(({ value }) => { heads.push(String(cellValue(value) ?? '').replace(/\s|（必填）/g, '')); });
  return heads.includes('类型') && heads.includes('编号');
}

/** 读上传的文件。不是 .xlsx、打不开、太大、拿错了的抛错。 */
export async function openBook(bytes: Buffer): Promise<Book> {
  const workbook = await readUpload(bytes, MAX_BOOK);
  const sheets: Book['sheets'] = {};
  for (const name of sheetNames) {
    const sheet = workbook.getWorksheet(name);
    if (sheet) sheets[name] = readSheet(name, sheet);
  }
  const old = oldSheets.filter((name) => workbook.getWorksheet(name));
  if (sheets.人员?.heads.some((head) => head === '所在池' || head === '工具角色')) old.unshift('人员');
  if (!Object.keys(sheets).length && !old.length && isSourceList(workbook)) {
    const message = '这是单据清单，用来引入或核对 SR、AR，不是看板数据的模板。请到 需求 → 引入与刷新 中使用';
    throw new ApiError(400, 'WRONG_FILE', message, { use: 'source' });
  }
  const meta = workbook.getWorksheet(META);
  const [version, today, mark] = ['B1', 'B2', 'B3'].map((at) => meta && cellValue(meta.getCell(at).value));
  const from = Number.isSafeInteger(version) && Number(version) > 0 && typeof today === 'string'
    ? { version: Number(version), today, ...typeof mark === 'string' ? { mark } : {} } : null;
  return { sheets, old, from };
}
