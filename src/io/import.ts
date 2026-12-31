// 导入：读好的文件和现在的数据比一遍，算出导入以后是什么样、每一行怎么处理的。不碰库、不碰网络。
// 三条底线：有错的行整行不采用，别的行照常；文件比库里旧的，逐条提醒，默认不采用；已经开工、上车、发布的不接受改动。
import { headsTold, levelOf, mgrs } from '../plan/act.ts';
import { isDate, list } from '../plan/base.ts';
import { isOpen, type Calc } from '../plan/calc.ts';
import { diffState, same } from '../plan/changes.ts';
import { groupsFrom, headIds, joinsOf } from '../plan/crew.ts';
import { within, type Ctx } from '../plan/ctx.ts';
import { sp, taskWord } from '../plan/say.ts';
import { ver } from '../plan/source.ts';
import type { Day, Id, Link, LogLine, Notice, Person, State } from '../plan/types.ts';
import { Bad, bad, dayText, read, split, textOf, type Value } from './cells.ts';
import { finder, pair, type Finder } from './find.ts';
import { KEYS, locator } from './locate.ts';
import { asOf, goneOf, markOf, recOf, stepsOf, undo, type PastAct, type Step } from './past.ts';
import type { ExcelValue } from './read-xlsx.ts';
import {
  saveComponent, saveGroup, saveLeave, saveMap, saveOther, savePerson, saveShift, saveTrain, shiftCalc, shiftLock, trainLock, trimPerson,
} from './rules-base.ts';
import { checkCrew, saveHeads, saveShare, trimGroup } from './rules-crew.ts';
import { addContents, checkUrgent, saveDemand, saveDoc, saveTarget, trimDemand, trimTarget } from './rules-demand.ts';
import { afterTasks, saveTask, trimTask } from './rules-task.ts';
import {
  cellsOf, columnsOf, keyOf, look, refsOf, segOf, sheetNames, type Book, type Cell, type Column, type Look, type Ref, type SheetName,
} from './sheets.ts';

export type AccountRules = NonNullable<Ctx['rules']>;
export interface ImportOptions {
  /** 现在的数据和它的版本。 */
  state: State;
  version: number;
  /** `acts` 从哪一版以后开始有。比它早导出的文件，说不清谁改过。 */
  since: number;
  acts: readonly PastAct[];
  /** 起点是哪天哪刻建的，和 `acts` 一起认文件是不是这个看板导出的。不写就不认。 */
  origin?: string;
  /** 没登录的、空库首次导入的是 null。 */
  me: Person | null;
  /** 办事的人几级。不写就按 `me` 算；名单里还没有、配置里是管理员的，要写。 */
  level?: number;
  /** 统一账号模式的规则；选人模式没有。 */
  rules?: AccountRules;
  reason?: string;
  /** 看过提醒，仍然用文件里的：`Issue.take` 的值。 */
  take?: readonly string[];
}

export interface Issue {
  sheet: string;
  row?: number;
  /** 列名。 */
  field?: string;
  /** 错误：这一行没有采用。 */
  level: '错误' | '提醒';
  message: string;
  /** 文件比库里旧、默认没采用的：把它放进 `take` 再来一次，就用文件里的。 */
  take?: string;
}
type Kind = 'added' | 'updated' | 'unchanged' | 'skipped';
/** unread：缺了必填的列，整张没读。这时别的数说明不了问题，不能当成没有变化 */
export type Counts = Record<Kind, number> & { unread?: true };
const COUNTED: [Kind, string][] = [['added', '新增'], ['updated', '更新'], ['unchanged', '不变'], ['skipped', '未采用']];
export interface RowChange {
  sheet: SheetName;
  row: number;
  kind: '新增' | '更新';
  name: string;
  fields: { field: string; from: Cell; to: Cell }[];
}
export interface Imported {
  /** 没有“错误”。 */
  ok: boolean;
  /** 导入以后和现在不一样。 */
  changed: boolean;
  canConfirm: boolean;
  /** 文件里有的表才有。 */
  counts: Partial<Record<SheetName, Counts>>;
  errors: number;
  warnings: number;
  issues: Issue[];
  rows: RowChange[];
  /** 导入以后的数据；没有改动、不能导入的，就是原来那一份。 */
  after: State;
  logs: LogLine[];
  notices: Notice[];
  title: string;
  lines: string[];
}

/* 没登录也能校验，所以文件再怎么写，算的时间和回答的大小都要有上限（R-20）。 */
/** 没有身份的，一次最多校验几行新加的和改过的。和看板一样的不算：自己导出的文件多大都要能验，命令行的冒烟靠它。空库第一次导入不限。 */
const GUEST_ROWS = 1000;
class TooMany extends Error {}
/** 一条需求一次最多新增几项任务：先后关系互相牵着，多了要算很久。没有身份的更少。 */
const TASKS = 100, GUEST_TASKS = 30;
/** 一句提示最多几个字：里面会引用格子里的原文。 */
const LONG = 300;
/** 回答里最多列几条，其余的看问题清单文件。 */
const SHOWN = 1000;
const clip = (text: string, most = LONG): string => (text.length > most ? `${text.slice(0, most)}…` : text);

/** 给网页的回答：问题和改动只列前面一些，`more` 是没列出来的各有几条。数都在 counts、errors、warnings 里，是全的。 */
export function brief<T extends Pick<Imported, 'issues' | 'rows'>>(all: T): T & { more: { issues: number; rows: number } } {
  const cell = (value: Cell): Cell => (typeof value === 'string' ? clip(value) : value);
  return {
    ...all,
    issues: all.issues.slice(0, SHOWN),
    rows: all.rows.slice(0, SHOWN).map((row) => ({
      ...row, name: clip(row.name), fields: row.fields.map(({ field, from, to }) => ({ field, from: cell(from), to: cell(to) }))
    })),
    more: { issues: Math.max(0, all.issues.length - SHOWN), rows: Math.max(0, all.rows.length - SHOWN) },
  };
}

/** 文件里的一行。 */
export interface Row {
  sheet: SheetName;
  line: number;
  raw: Record<string, ExcelValue>;
  /** 对上了哪条已有的；null 是新增。 */
  ref: Ref | null;
  /** 靠编号对上的。 */
  byId: boolean;
  /** 要采用的几格。 */
  give: Record<string, Value>;
}
/** 存好的一条。 */
export interface Saved { ref: Ref; kind: string; name: string; demandId?: Id | null }
/** 各张表的规则手里的东西：在 `s` 上改。 */
export interface Job {
  /** 导入以后的，每张表已经复制过一层；记录要换新的，不能在原来那条上改。 */
  s: State;
  was: State;
  me: Person | null;
  /** 记谁的名。 */
  by: Id | null;
  today: Day;
  reason: string;
  /** 空库首次导入。 */
  first: boolean;
  /** 5 级或首次导入：能改角色、工号。 */
  top: boolean;
  rules?: AccountRules;
  at: Finder;
  id(kind: string): Id;
  warn(row: Row, message: string, field?: string): void;
  /** 这一班的日子。 */
  dates(shiftId: Id): Calc['shift'][Id];
}

const TABLES = [
  'people', 'groups', 'components', 'versions', 'trains', 'shifts', 'demands', 'contents', 'targets', 'srs', 'ars', 'tasks', 'others',
] as const satisfies readonly (keyof State)[];

/** 读好的几格里，本人没有权限改的先拿掉、写明由谁改。别的格子照常。 */
const TRIM: Partial<Record<SheetName, (x: Job, row: Row) => void>> = {
  组: trimGroup, 人员: trimPerson, 需求: trimDemand, 交付目标: trimTarget, 任务: trimTask,
};

const OLD_SHEETS: Record<string, string> = {
  人员: '表中的“所在池”“所在组”“工具角色”已改为“组”“角色”，组单独填写一张表',
  事务: '表已改为“需求”“交付目标”“任务”三张表',
  请假和借调: '表已改为“请假”，借调请在看板中通过“安排借调”登记',
  并行占用: '表已改为“需求外工作”',
  班次参数: '表已改为“火车”“班次”“班次部件”三张表',
};

/** 导入以后不能重的几样：哪一列、库里的一条是什么、文件里的一行会变成什么。 */
type Only = readonly [head: string, text: (cells: Partial<Record<string, string | null>>) => string | null, say: (value: string) => string];
const taken = (what: string) => (value: string) => `导入后${what}“${value}”会重复，涉及的行均未采用`;
const ONLY: Partial<Record<SheetName, readonly Only[]>> = {
  人员: [
    ['姓名', ({ name }) => name ?? null, (value) => `名单中已有同名人员“${value}”，涉及的行均未采用。请在姓名中加以区分`],
    ['工号', ({ empNo }) => empNo ?? null, (value) => `导入后工号 ${value} 会重复，涉及的行均未采用`],
  ],
  组: [['组名', ({ name }) => name ?? null, taken('组名')]],
  部件: [['部件', ({ name, project }) => (name ? pair(name, project) : null), taken('部件')]],
  火车: [['火车', ({ name }) => name ?? null, taken('火车名')]],
  班次: [['班次', ({ train, no }) => (no ? pair(train, no) : null), taken('班次')]],
  需求: [
    ['需求', ({ name }) => name ?? null, taken('需求名')],
    ['RR 号', ({ rr }) => rr ?? null, taken('RR 号')],
  ],
};

/** 中英文之间补空格。引号里是人填的原文，一个字都不动。 */
const tidy = (text: string) => text.split(/(“[^”]*”)/).map((part, index) => (index % 2 ? part : sp(part))).join('');
const quoted = (value: string | null) => (value === null ? '空' : `“${value}”`);

export function importBook(book: Book, options: ImportOptions): Imported {
  const { state, me, rules } = options;
  return within({ state, me, ...rules ? { rules } : {} }, () => {
    try { return new Import(book, options).run(); } catch (error) {
      if (!(error instanceof TooMany)) throw error;
      return new Import(book, options).refuse();   // 重新来一个：读到一半的数和问题都不要
    }
  });
}

type Fate = '采用' | '不变' | '不采用';
/** 存好的一行。 */
export interface Done { row: Row; saved: Saved }

class Import {
  readonly x: Job;
  readonly now: Look;
  /** 导出那一版的样子；手填的、太早的文件是 null。 */
  readonly base: Look | null = null;
  readonly steps: Map<string, Step[]>;
  readonly gone: Map<string, PastAct>;
  readonly take: ReadonlySet<string>;
  /** 从别的看板导出来的：编号、版本都不能信。 */
  readonly foreign: boolean;
  readonly level: number;
  readonly issues: Issue[] = [];
  readonly counts: Partial<Record<SheetName, Counts>> = {};
  readonly done: Done[] = [];
  /** 到现在为止，和看板不一样的有几行。 */
  changed = 0;
  readonly book: Book;
  readonly opt: ImportOptions;

  constructor(book: Book, opt: ImportOptions) {
    const { state, me, rules, acts, since, version } = opt, { from } = book;
    this.book = book;
    this.opt = opt;
    this.level = opt.level ?? (me ? levelOf(me, state.roleLevels) : 0);
    const first = !Object.keys(state.people).length, s: State = { ...state, order: [...state.order] };
    for (const table of TABLES) Object.assign(s, { [table]: { ...state[table] } });
    let calc: Calc | undefined;
    this.x = {
      s, was: state, me, by: me?.id ?? null, today: state.today, reason: opt.reason ?? '', first, top: this.level >= 5 || (first && !rules),
      ...rules ? { rules } : {}, at: finder(s, state),
      id: (kind) => `${kind}${++s.seq}`,
      warn: (row, message, field) => this.say(row, '提醒', message, field),
      // 只在排交付目标的时候用，那时班次都存好了，算一次就够
      dates: (id) => (calc ??= shiftCalc(this.x)).shift[id],
    };
    this.now = look(state);
    this.foreign = !first && !!from?.mark && !!opt.origin && from.mark !== markOf(opt.origin, acts, from.version);
    if (this.foreign) this.say(null, '提醒', '此文件由其他看板导出，编号不适用，将按姓名、名称等匹配；本看板中修改过的内容默认保留');
    if (!first && !this.foreign && from && from.version >= since && from.version <= version) {
      const old = asOf(state, acts, from.version);
      this.base = old && look(old);
    }
    this.steps = stepsOf(this.base ? acts.filter(({ seq }) => seq > from!.version) : acts);
    this.gone = first ? new Map() : goneOf(state, this.steps);
    this.take = new Set(opt.take);
  }

  /** 记一条问题。`row` 是 null 的，说的是整张表或整份文件。 */
  say(row: Row | null, level: Issue['level'], message: string, field?: string, more: Partial<Issue> = {}): void {
    const at = { sheet: row?.sheet ?? '文件', ...row ? { row: row.line } : {}, ...field ? { field } : {} };
    this.issues.push({ ...at, level, message: clip(tidy(clip(message, 2 * LONG))), ...more });
  }
  /** 填错的记下来，这一行不采用。 */
  attempt<T>(row: Row, run: () => T): T | undefined {
    try { return run(); } catch (error) {
      if (!(error instanceof Bad)) throw error;
      this.say(row, '错误', error.message, error.field);
      return undefined;
    }
  }
  skip(row: Row): void { this.counts[row.sheet]!.skipped++; }
  /** 已经存了、合起来看又不行的一行：退回去。 */
  drop(row: Row, message: string, field: string): void {
    this.done.splice(this.done.findIndex((one) => one.row === row), 1);
    this.say(row, '错误', message, field);
    this.skip(row);
  }

  run(): Imported {
    if (this.book.old.length) return this.oldBook();
    // 就算看板里的每一行都原样在里面，多出来的也超了，不用往下比
    this.odd(sheetNames.reduce((n, sheet) => n + (this.book.sheets[sheet]?.rows.length ?? 0) - refsOf(this.now, sheet).length, 0));
    const { x } = this, rows = this.rows();
    // 组要先有，人才进得去；各组投入接着人读；正副组长要等人和投入都有了再找
    const groups = this.sheet(rows, '组', saveGroup), people = this.sheet(rows, '人员', savePerson), mid = { ...x.s.people };
    // 长期的先存，临时支援是在它上面调的
    rows.成员与投入?.sort((a, b) => Number(a.raw.kind === '临时支援') - Number(b.raw.kind === '临时支援'));
    for (const { row, text, field } of checkCrew(x, people, this.sheet(rows, '成员与投入', saveShare), mid)) this.drop(row, text, field);
    x.at = finder(x.s, x.was);
    for (const only of ['lead', 'deputies'] as const) for (const { row, saved } of groups) {
      // 组已经收下了，只是组长认不出
      try { saveHeads(x, row, saved.ref.id, only); } catch (error) {
        if (!(error instanceof Bad)) throw error;
        this.say(row, '提醒', `${error.message}。${error.field ?? '组长'}未采用`, error.field ?? '组长');
      }
    }
    this.sheet(rows, '请假', saveLeave);
    this.sheet(rows, '需求外工作', saveOther);
    this.sheet(rows, '部件', saveComponent);
    this.sheet(rows, '火车', saveTrain);
    this.sheet(rows, '班次', saveShift);
    this.sheet(rows, '班次部件', saveMap);
    const demands = this.sheet(rows, '需求', saveDemand);
    this.sheet(rows, '交付目标', saveTarget);
    addContents(x, demands);
    checkUrgent(x, demands);
    // AR 要找上级 SR，SR 先存
    rows.SR和AR?.sort((a, b) => Number(a.raw.kind === 'AR') - Number(b.raw.kind === 'AR'));
    this.sheet(rows, 'SR和AR', saveDoc);
    if (rows.任务) rows.任务 = this.few(rows.任务);
    afterTasks(x, this.sheet(rows, '任务', saveTask));
    return this.finish();
  }

  rows(): Partial<Record<SheetName, Row[]>> {
    const out: Partial<Record<SheetName, Row[]>> = {};
    for (const sheet of sheetNames) {
      const given = this.book.sheets[sheet];
      if (!given) continue;
      const count: Counts = this.counts[sheet] = { added: 0, updated: 0, unchanged: 0, skipped: 0 };
      const heads = columnsOf(sheet).map(({ head }) => head), odd = given.heads.filter((head) => !heads.includes(head));
      const lost = columnsOf(sheet).filter(({ must, head }) => must && !given.heads.includes(head));
      if (odd.length) this.say(null, '提醒', `以下列无法识别，未读取：${odd.join('、')}。请按模板填写表头`, undefined, { sheet });
      if (lost.length) {
        count.unread = true;
        count.skipped = given.rows.length;
        this.say(null, '错误', `缺少列：${lost.map(({ head }) => head).join('、')}。这张表未导入，请下载新模板重新填写`, undefined, { sheet });
      } else out[sheet] = given.rows.map(({ line, cells }) => ({ sheet, line, raw: cells, ref: null, byId: false, give: {} }));
    }
    if (!Object.keys(this.counts).length) this.say(null, '错误', '未找到看板模板中的表。请下载模板填写，不要修改表名和表头');
    return out;
  }

  /** 没有身份的人，只校验。 */
  get guest(): boolean { return !this.x.me && !this.x.first && this.level < 1; }
  odd(rows: number): void { if (this.guest && rows > GUEST_ROWS) throw new TooMany(); }
  refuse(): Imported {
    this.say(null, '错误', `未登录或未选择身份时，新增和修改的行一次最多校验 ${GUEST_ROWS} 行，此文件已超出。请先进入看板再校验`);
    return this.result(this.x.was, [], false);
  }
  /** 同一条需求新写的任务太多的，那几行都不收。 */
  few(rows: Row[]): Row[] {
    const most = this.guest ? GUEST_TASKS : TASKS, by = new Map<string, Row[]>();
    for (const row of rows) {
      const name = textOf('text', row.raw.demand ?? null);
      if (name && (row.raw.id ?? null) === null) by.get(name)?.push(row) ?? by.set(name, [row]);
    }
    const out = new Set<Row>();
    for (const [name, all] of by) {
      if (all.length <= most) continue;
      this.say(all[0], '错误', `“${name}”新增了 ${all.length} 项任务，每条需求一次最多新增 ${most} 项，这些行均未采用`, '需求');
      for (const row of all) { out.add(row); this.skip(row); }
    }
    return out.size ? rows.filter((row) => !out.has(row)) : rows;
  }

  /** 一张表：认行、逐格比、查重、存。回存好的几行。 */
  sheet(rows: Partial<Record<SheetName, Row[]>>, sheet: SheetName, save: (x: Job, row: Row) => Saved): Done[] {
    const { x } = this, all = rows[sheet];
    if (!all?.length) return [];
    x.at = finder(x.s, x.was);
    const locate = locator(x, sheet, this.base?.s ?? null, !x.first && !this.foreign), places = new Map<string, { row: Row; gone?: string }[]>();
    for (const row of all) {
      const place = this.attempt(row, () => locate(row));
      if (!place) {
        const { field } = this.issues.at(-1)!;
        this.readAll(row, columnsOf(sheet).filter(({ head, kind, key }) => head !== field && kind !== 'info' && key !== 'id'));
        this.skip(row);
        continue;
      }
      row.ref = place.ref;
      row.byId = place.byId;
      const one = { row, ...place.gone ? { gone: place.gone } : {} };
      places.get(place.key)?.push(one) ?? places.set(place.key, [one]);
    }
    const ready: Row[] = [];
    for (const same of places.values()) {
      const [{ row, gone }] = same;
      if (same.length > 1) this.twins(same.map((one) => one.row));
      else {
        const fate = this.attempt(row, () => this.compare(row, gone)) ?? '不采用';
        if (fate === '采用') ready.push(row);
        else if (fate === '不变') this.counts[sheet]!.unchanged++;
        else this.skip(row);
      }
    }
    this.changed += all.length - this.counts[sheet]!.unchanged;
    this.odd(this.changed);
    const done: Done[] = [];
    for (const row of this.unique(sheet, ready)) {
      const saved = this.attempt(row, () => save(x, row));
      if (saved) done.push({ row, saved });
      else this.skip(row);
    }
    this.done.push(...done);
    return done;
  }
  twins(rows: readonly Row[]): void {
    // 只写前几行的行号：重复几千行的，每行都写全会大得回答不了
    const some = rows.slice(0, 4), n = rows.length - 1;
    for (const row of rows) {
      const rest = some.filter((one) => one !== row).slice(0, 3).map(({ line }) => line).join('、') + (n > 3 ? ` 等 ${n}` : '');
      const why = row.sheet === '人员' && !row.ref ? '同名，均未采用。如为同一人，请只保留一行；否则请在姓名中加以区分' : '指向同一条记录，均未采用。请只保留一行';
      this.say(row, '错误', `与第 ${rest} 行${why}`);
      this.skip(row);
    }
  }

  /* ----- 逐格比 ----- */

  compare(row: Row, gone?: string): Fate {
    const { ref, sheet, raw } = row, now = ref && cellsOf(this.now, sheet, ref);
    const columns = columnsOf(sheet).filter(({ kind, key }) => kind !== 'info' && key !== 'id');
    if (!now) return this.fresh(row, columns, gone);
    const { why: lock, free } = this.lock(row), before = this.base && cellsOf(this.base, sheet, ref);
    const changed: Column[] = [], refused: Column[] = [];
    let held = false;
    for (const column of columns) {
      const { key, kind, head, fixed } = column, text = textOf(kind, raw[key] ?? null), is = textOf(kind, now[key]);
      // 空格子不改已有的
      if (text === null || text === is || this.silent(row, column, text, is)) continue;
      const old = this.newer(row.sheet, ref, column, text, is, before ? textOf(kind, before[key]) : undefined);
      if (old === '没动过') continue;
      const take = `${sheet}!${row.line}!${head}`;
      const stuck = !!lock && !free?.includes(key);
      if (old && (stuck || !this.take.has(take))) {
        const show = (value: string | null) => quoted(value !== null && kind === 'date' && isDate(value) ? dayText(value, this.x.today) : value);
        this.say(row, '提醒', `${old.byName}已于 ${dayText(old.at, this.x.today)}修改“${head}”：${is === null ? '看板中未填写' : `看板中为${show(is)}`}，文件中为${show(text)}，未采用`, head, stuck ? {} : { take });
        held = true;
      } else if (key === 'rr' ? is !== null : fixed && !(sheet === 'SR和AR' && is === null)) {
        if (KEYS[sheet]?.includes(key)) bad(`编号对应的${head}是${quoted(is)}，与这一行填写的${quoted(text)}不一致。新增的行请不要填写编号`, head);
        this.say(row, '提醒', `“${head}”确定后不能通过文件修改，未采用`, head);
        held = true;
      } else (stuck ? refused : changed).push(column);
    }
    if (refused.length) {
      const [why, ...next] = lock.split('。'), heads = refused.map(({ head }) => `“${head}”`).join('、');
      this.say(row, '提醒', [`${why}，${heads}未采用`, ...next].join('。'), refused.length === 1 ? refused[0].head : undefined);
      held = true;
    }
    if (!this.readAll(row, changed)) return '不采用';
    TRIM[sheet]?.(this.x, row);
    return Object.keys(row.give).length ? '采用' : held || changed.length ? '不采用' : '不变';
  }
  /** 新的一行：必填的都要有。以前有过、后来删掉或改了名的，先问一句。 */
  fresh(row: Row, columns: readonly Column[], gone?: string): Fate {
    const { x } = this, act = gone === undefined ? undefined : this.gone.get(gone), take = `${row.sheet}!${row.line}`;
    if (act && !this.take.has(take)) {
      this.say(row, '提醒', `这一条曾存在，${act.byName}已于 ${dayText(act.at, x.today)}修改或删除，未采用。确需新增，请勾选“采用文件内容”`, undefined, { take });
      return '不采用';
    }
    if (!this.readAll(row, columns, true)) return '不采用';
    TRIM[row.sheet]?.(x, row);
    return '采用';
  }
  /** 逐格读。填错几处就报几处，不用改一处再传一次。 */
  readAll(row: Row, columns: readonly Column[], fresh = false): boolean {
    const wrong = columns.filter((column) => !this.attempt(row, () => {
      const value = row.raw[column.key] ?? null;
      if (value !== null) row.give[column.key] = read(column, value);
      else if (fresh && column.must) bad(`请填写${column.head}`, column.head);
      return true;
    }));
    return !wrong.length;
  }
  /** 看着不一样、其实不用管的。 */
  silent(row: Row, { key }: Column, text: string, is: string | null): boolean {
    // 靠名字认出来的，名字的写法不同不算改
    if (!row.byId && KEYS[row.sheet]?.includes(key)) return true;
    if (row.sheet === '请假' && key === 'why') return text === '不在' || (this.level < 3 && !this.x.top);
    // 版本号只看有没有新的，表里没写的不删
    return row.sheet === '部件' && key === 'versions' && split(text).every((no) => split(is ?? '').includes(no));
  }

  /**
   * 这一格库里比文件新，是谁改的；'没动过'：文件里是导出时的原样，库里只是引用的名字变了；null：照文件的改。
   * 有版本的文件比三份：导出时的、文件里的、现在的。没有版本的往回查，文件里的值以前是不是有过。
   */
  newer(
    sheet: SheetName, ref: Ref, column: Column, text: string, is: string | null, before: string | null | undefined,
  ): PastAct | '没动过' | null {
    const places = [ref], content = ref.table === 'targets' && this.x.was.targets[ref.id]?.contentId;
    if (content) places.push({ table: 'contents', id: content });
    const hit = ({ change: { field } }: Step) => field !== undefined && column.of.includes(field);
    if (before !== undefined) {
      const act = is === before ? undefined : places.flatMap((one) => this.steps.get(keyOf(one)) ?? []).find(hit)?.act;
      return act ?? (text === before ? '没动过' : null);
    }
    for (const place of places) {
      let rec = recOf(this.x.was, place);
      for (const step of this.steps.get(keyOf(place)) ?? []) {
        rec = undo(rec, step.change);
        if (!rec) break;
        if (hit(step) && textOf(column.kind, cellsOf(this.now, sheet, place, rec)?.[column.key] ?? null) === text) return step.act;
      }
    }
    return null;
  }

  /** 已经定了的事，文件里改不了：为什么，哪几列除外。空串是都能改。 */
  lock(row: Row): { why: string; free?: readonly string[] } {
    const why = this.fixed(row), task = row.sheet === '任务' ? this.x.was.tasks[row.ref!.id] : null;
    // 改个名字不影响已经发生的事
    return task && isOpen(task) ? { why, free: ['name'] } : { why };
  }
  fixed({ sheet, ref }: Row): string {
    const { was: s, today } = this.x, { id, sub } = ref!;
    switch (sheet) {
      case '成员与投入': {
        const temp = s.people[id].temps?.find((one) => one.id === sub), to = temp?.to ?? joinsOf(s.people[id]).find((one) => segOf(one) === sub)?.to;
        return temp?.loanId ? '这段支援属于组间借调。请在看板中调整' : to && to < today ? '这段安排已结束。登记有误的，由有权限的人员更正' : '';
      }
      case '请假': return s.people[id].leaves.some((one) => one.id === sub && one.to < today) ? '这段请假已结束。登记有误的，由管理员更正' : '';
      case '需求外工作': return s.others[id].to < today ? '这项工作已结束。登记有误的，由管理员更正' : '';
      case '火车': return s.trains[id].status === '归档' ? '火车已归档' : trainLock(this.x, id);
      case '班次': return s.shifts[id].released ? '这一班已发布' : shiftLock(this.x, id);
      case '班次部件': return shiftLock(this.x, id);
      case '需求': return s.demands[id].end ? `需求已${s.demands[id].end.kind}` : '';
      case '交付目标': {
        const content = s.contents[ref!.table === 'contents' ? id : s.targets[id].contentId], end = s.demands[content.demandId]?.end;
        const { withdrawn = null, released = null, board = null } = ref!.table === 'targets' ? s.targets[id] : {};
        return end ? `需求已${end.kind}` : withdrawn ? '这个交付目标已撤出' : released ? '这个交付目标已发布' : board ? '这个交付目标已上车' : '';
      }
      case 'SR和AR': {
        const doc = ref!.table === 'srs' ? s.srs[id] : s.ars[id];
        return s.sourceOn && (doc.got.pull || doc.srcId) ? '这一条来自 DevOps。请在 DevOps 中修改，看板刷新后更新' : '';
      }
      case '任务': {
        const { state, phase } = s.tasks[id];
        if (state === '进行中') return '任务已开始。请在看板中修改；开始日期登记有误的，由管理员更正';
        if (state !== '等分配' && state !== '等开始') return `任务${taskWord[state]}。请在看板中修改`;
        return phase === '返修' || phase === '配合测试' ? `${phase}任务不能通过文件修改。请在看板中修改` : '';
      }
      default: return '';
    }
  }

  /** 名字、工号这些导入以后不能重。和名单里不在这批的一起比，和行的先后无关；只拦这批里改出来的。 */
  unique(sheet: SheetName, rows: Row[]): Row[] {
    const only = ONLY[sheet];
    if (!only || !rows.length) return rows;
    const texts = (cells: Record<string, Cell | Value>) => Object.fromEntries(
      Object.entries(cells).map(([key, value]) => [key, Array.isArray(value) ? value.join('、') : textOf('text', value)]),
    );
    const was = (ref: Ref | null) => texts((ref && cellsOf(this.now, sheet, ref)) ?? {});
    const all = refsOf(this.now, sheet).map((ref) => ({ key: keyOf(ref), cells: was(ref) }));
    const mine = new Map(rows.map((row) => [row, { ...was(row.ref), ...texts(row.give) }]));
    for (;;) {
      const refs = new Set([...mine.keys()].flatMap(({ ref }) => (ref ? [keyOf(ref)] : []))), out = new Set<Row>();
      const rest = all.filter(({ key }) => !refs.has(key)).map(({ cells }) => cells);
      for (const [head, text, say] of only) {
        const count = new Map<string, number>();
        for (const cells of [...rest, ...mine.values()]) {
          const value = text(cells);
          if (value) count.set(value, (count.get(value) ?? 0) + 1);
        }
        for (const [row, cells] of mine) {
          const value = text(cells);
          if (!value || count.get(value)! < 2 || (row.ref && text(was(row.ref)) === value)) continue;
          this.say(row, '错误', say(value.split('\n').filter(Boolean).join(' ')), head);
          out.add(row);
        }
      }
      if (!out.size) return [...mine.keys()];
      for (const row of out) { mine.delete(row); this.skip(row); }
    }
  }

  /* ----- 收尾 ----- */

  oldBook(): Imported {
    for (const sheet of this.book.old) {
      this.say(null, '错误', `此文件使用 1.x 的模板：“${sheet}”${OLD_SHEETS[sheet]}。请下载新模板填写，此文件未导入`, undefined, { sheet });
    }
    return this.result(this.x.was, [], false);
  }

  finish(): Imported {
    const { x } = this, after = look(x.s), rows: RowChange[] = [];
    for (const { row, saved } of this.done) {
      const count = this.counts[row.sheet]!, fresh = !(row.ref && cellsOf(this.now, row.sheet, row.ref));
      const from = (row.ref && cellsOf(this.now, row.sheet, row.ref)) ?? {}, to = cellsOf(after, row.sheet, saved.ref) ?? {};
      if (!fresh && !this.moved(saved.ref, row)) { count.unchanged++; continue; }
      const fields = columnsOf(row.sheet)
        .filter(({ key, kind }) => row.give[key] !== undefined && (fresh || textOf(kind, from[key]) !== textOf(kind, to[key])))
        .map(({ key, head }) => ({ field: head, from: from[key] ?? null, to: to[key] ?? null }));
      if (fresh && row.sheet === '人员' && row.give.group === undefined) fields.push({ field: '组', from: null, to: '不分组' });
      if (fresh) count.added++;
      else count.updated++;
      rows.push({ sheet: row.sheet, row: row.line, kind: fresh ? '新增' : '更新', name: saved.name, fields });
    }
    this.check();
    ver.keep(x.was, x.s);
    return this.result(x.s, rows, !this.stop);
  }
  /** 存过以后真的不一样了没有。 */
  moved(ref: Ref, row: Row): boolean {
    const { s, was } = this.x, contentOf = (one: State) => one.contents[one.targets[ref.id]?.contentId];
    if (row.give.versions !== undefined && Object.keys(s.versions).length > Object.keys(was.versions).length) return true;
    // 一个人好几行的，只看这一行说的那一段
    if (row.sheet === '成员与投入') return !same(cellsOf(this.now, row.sheet, row.ref!), cellsOf(look(s), row.sheet, ref));
    return !same(recOf(was, ref), recOf(s, ref)) || (ref.table === 'targets' && !same(contentOf(was), contentOf(s)));
  }

  /** 导入以后的名单还能不能用。 */
  stop = false;
  check(): void {
    const { x } = this, { people, roleLevels, trains } = x.s;
    const high = Math.max(0, ...list(people).map((one) => (one.leaveOn ? 0 : levelOf(one, roleLevels))));
    const refuse = (message: string, field?: string) => {
      this.stop = true;
      this.say(null, '错误', message, field, { sheet: '人员' });
    };
    if (x.first && (!this.counts.人员 || this.counts.人员.unread)) refuse('看板中暂无人员，首次导入须包含“人员”表');
    // 统一账号模式的管理员只看配置，不在名单里查
    else if (this.counts.人员 && !x.rules && high < 5) {
      const lost = high < 4 ? '管理员（5 级），以及开发经理或开发组长（4 级），可由同一人兼任' : '管理员（5 级）';
      refuse(x.first ? `文件中须有${lost}。请补充后重新选择文件` : `导入后名单中仍须有${lost}。请修改后重新选择文件`, '角色');
    }
    const run = (s: State, id: Id) => s.trains[id]?.managers.some((one) => levelOf(s.people[one], s.roleLevels) >= 4);
    for (const { id, name, status } of list(trains)) {
      if (status !== '归档' && run(x.was, id) && !run(x.s, id)) {
        this.say(null, '提醒', `导入后${name}没有在职的管理人，请另行指定`, '管理人', { sheet: '火车' });
      }
    }
  }

  result(after: State, rows: RowChange[], can: boolean): Imported {
    const { x } = this, changed = can && diffState(x.was, after).some(({ key }) => key !== 'seq');
    const at = (sheet: string) => sheetNames.findIndex((name) => name === sheet);
    const issues = [...this.issues].sort((a, b) => at(a.sheet) - at(b.sheet) || (a.row ?? 0) - (b.row ?? 0));
    const sum = (kind: Kind) => list(this.counts).reduce((n, one) => n + one[kind], 0);
    const added = sum('added'), updated = sum('updated');
    const errors = issues.filter(({ level }) => level === '错误').length;
    // 只写有动静的表和不是 0 的数，改了一条的时候才找得到。全部的数在 counts 里
    const lines = sheetNames.flatMap((sheet) => {
      const one = this.counts[sheet];
      if (one?.unread) return [`${sheet}：缺少列，未导入`];
      if (!one || !(one.added || one.updated || one.skipped)) return [];
      return [`${sheet}：${COUNTED.filter(([kind]) => one[kind]).map(([kind, word]) => `${word} ${one[kind]} 条`).join('，')}`];
    });
    const { 人员 } = this.counts;
    if (人员 && !人员.unread && Object.keys(x.was.people).length > 人员.updated + 人员.unchanged + 人员.skipped) {
      lines.push('文件中未列出的人员不受影响');
    }
    return {
      ok: !errors, changed, canConfirm: can, counts: this.counts, errors, warnings: issues.length - errors, issues, rows,
      after: changed ? after : x.was, logs: changed ? this.logs(rows) : [], notices: changed ? this.notices() : [],
      title: added || updated ? `Excel 导入：新增 ${added} 条，更新 ${updated} 条` : 'Excel 导入：没有变化', lines,
    };
  }

  /** 每条一句。请假原因不写进来：看记录的人不一定能看。 */
  logs(rows: readonly RowChange[]): LogLine[] {
    const of = new Map(this.done.map(({ row, saved }) => [`${row.sheet}!${row.line}`, saved]));
    return rows.map(({ sheet, row, kind, name, fields }, index) => {
      const { ref, kind: what, demandId } = of.get(`${sheet}!${row}`)!, heads = fields.map(({ field }) => field).join('、');
      return {
        id: `L${this.opt.version + 1}-${index + 1}`, on: this.x.today, by: this.x.by, type: 'import.data', kind: what, objId: ref.id,
        demandId: demandId ?? null, text: `从 Excel ${kind}${sheet}“${name}”${kind === '更新' && heads ? `，修改了${heads}` : ''}（第 ${row} 行）`,
        reason: this.x.reason, from: '看板',
      };
    });
  }

  /** 一个人一条：等组长接单的、派到人的、需求排上了班次的。本人导入的不用告诉本人。 */
  notices(): Notice[] {
    const { s, was, me, today } = this.x, tell = new Map<Id, { lines: string[]; link: Link | null }>();
    const add = (to: Id | null | undefined, text: string, link: Link) => {
      if (!to || to === me?.id || !s.people[to]?.active || this.x.first) return;
      tell.get(to)?.lines.push(text) ?? tell.set(to, { lines: [text], link });
    };
    for (const { row: { sheet }, saved: { ref, name } } of this.done) {
      if (sheet === '任务' && !same(was.tasks[ref.id], s.tasks[ref.id])) {
        const { groupId, people, reply } = s.tasks[ref.id], link: Link = { kind: 'task', id: ref.id };
        const news = !groupId ? '' : !reply ? '新任务待接单' : !was.tasks[ref.id] ? '新任务已安排人员，请核对' : '';
        if (news) for (const head of headsTold(s, groupId)) add(head, `${news}：${name}`, link);
        for (const id of people) if (!was.tasks[ref.id]?.people.includes(id)) add(id, `新任务：${name}`, link);
      }
      if (sheet === '班次' && was.shifts[ref.id] && !same(was.shifts[ref.id].over, s.shifts[ref.id].over)) {
        const planned = list(s.targets).filter((one) => one.plan === ref.id && !one.withdrawn && !one.released).map(({ id }) => id);
        const owners = planned.map((id) => s.demands[s.contents[s.targets[id].contentId].demandId].by);
        const busy = list(was.tasks)
          .filter((task) => isOpen(task) && task.serves.some((id) => planned.includes(id)))
          .map(({ ownerId }) => ownerId);
        for (const to of new Set([...owners, ...busy])) add(to, `班次安排已调整：${name}`, { kind: 'shift', id: ref.id });
      }
      const old = sheet === '交付目标' && was.targets[ref.id];
      if (old && !same(old.expect, s.targets[ref.id].expect)) {
        const text = `交付期望已更新：${name}${s.targets[ref.id].plan ? '，请核对现有计划' : ''}`;
        for (const to of mgrs(s, [old.trainId])) add(to, text, { kind: 'target', id: ref.id });
      }
      if (sheet === '交付目标' && ref.table === 'targets' && s.targets[ref.id].plan !== (was.targets[ref.id]?.plan ?? null)) {
        const target = s.targets[ref.id], demand = s.demands[s.contents[target.contentId].demandId];
        add(demand.by, `已排期：${name}，计划 ${s.shifts[target.plan!].no}`, { kind: 'target', id: ref.id });
      }
    }
    this.crewNews(add);
    const left = list(this.counts).reduce((n, one) => n + one.skipped, 0);
    if (me && (left || this.issues.length)) {
      const what = left ? `${left} 行未采用，` : '', where = '各表数量见改动记录，重新校验该文件可查看逐条说明';
      tell.set(me.id, {
        lines: [`Excel 导入完成：${what}共 ${this.issues.length} 条提示。${where}`],
        link: { page: 'settings', params: { tab: 'logs', type: '导入' } },
      });
    }
    return [...tell].map(([to, { lines, link }]) => ({
      id: this.x.id('M'), to, on: today, by: this.x.by, link, read: false, lines,
      text: lines.length === 1 ? lines[0] : `Excel 导入中有 ${lines.length} 项安排与你有关，包括“${lines[0]}”`,
    }));
  }
  /** 换了组、改了投入、任免了组长：和网页上改一样，告诉本人和相关的组。 */
  crewNews(add: (to: Id | null | undefined, text: string, link: Link) => void): void {
    const { s, was, today } = this.x;
    for (const id of new Set(this.done.flatMap(({ row: { sheet }, saved: { ref } }) => (sheet === '人员' || sheet === '成员与投入' ? [ref.id] : [])))) {
      const now = s.people[id], old = was.people[id] as Person | undefined, link: Link = { kind: 'person', id };
      const [a, b] = [old, now].map((one) => (one ? groupsFrom(one, today) : []));
      const moved = [...a.filter((one) => !b.includes(one)), ...b.filter((one) => !a.includes(one))], where = b.map((one) => s.groups[one].name).join('、') || '未分组';
      if (old && !moved.length && same([old.joins, old.temps], [now.joins, now.temps])) continue;
      add(id, moved.length ? `你的所属组已调整：${where}` : '你在各组的投入已调整', link);
      for (const head of new Set((moved.length ? moved : b).flatMap((one) => headsTold(s, one)))) {
        if (head !== id) add(head, moved.length ? `${now.name}的所属组已调整：${where}` : `${now.name}在各组的投入已调整`, link);
      }
    }
    for (const { row: { sheet }, saved: { ref } } of this.done) {
      if (sheet !== '组') continue;
      const now = s.groups[ref.id], old = was.groups[ref.id] as State['groups'][Id] | undefined, link: Link = { kind: 'group', id: ref.id };
      for (const id of headIds(now)) if (!headIds(old).includes(id) || (id === now.leadId) !== (id === old?.leadId)) add(id, `你已成为${now.name}的${id === now.leadId ? '组长' : '副组长'}`, link);
      for (const id of headIds(old)) if (!headIds(now).includes(id)) add(id, `你不再担任${now.name}的${id === old!.leadId ? '组长' : '副组长'}`, link);
    }
  }
}
