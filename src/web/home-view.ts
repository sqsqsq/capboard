// 首页 1.1.0 的几块（5.24、5.25、5.30 节）：准备清单、交给你维护的、新人那一块、待纳入一行、纳入抽屉的字、没有池时的当前班次卡、建池的预览和回执。
// 只放纯函数，测试直接引。

import { bySource, cellValue, findConfirmation, sourceText, trainYear } from './calendar-view.ts';
import { ownIntakeText } from '../core/wording.ts';
import { day, people, sealDay } from './v2-view.ts';

type Data = Record<string, any>;

/** 列人（5.27 节，同 permissions.ts 的 holders）：不超过 5 人全列，多于 5 人列前 2 人加“等 {总数} 人”。 */
const names = (rows: readonly Data[]) => rows.length > 5 ? `${rows.slice(0, 2).map(({ name }) => name).join('、')} 等 ${rows.length} 人`
  : rows.map(({ name }) => name as string).join('、');
const clock = (at: string) => at.slice(11, 16);

// ---- 准备清单（5.24、7.17 节）----

/** year：第 2、3 项“确认”打开的年度（同标题那一年）。 */
export interface ReadyAction { label: string; href?: string; open?: 'plan' | 'test' | 'intake'; year?: number; link?: boolean; primary?: boolean }
export interface ReadyItem { key: string; status: string; title: string; cf?: '未确认' | '已确认'; text: string; note: string | null; who: string; actions: ReadyAction[]; lead?: string }

/** 第 2、3 项的小字：服务端只给全是默认值的那句；有改过、导入过的格子，按 overrides 拼（5.24 节的例）。total 是这一年度的班数。 */
export function sourceNote(item: Data, total: number, builtin = '内置默认'): string | null {
  if (item.note || item.status === 'done') return item.note ?? null;
  const rows: Data[] = item.overrides ?? [];
  if (!rows.length) return null;
  const from = (row: Data) => row.kind === 'import' ? `第 ${row.importId} 批导入的` : `${row.byName} ${day(row.at)}改的`;
  const parts: string[] = [];
  for (const field of [...new Set(rows.map((row) => row.field as string))]) {
    const value = (row: Data) => cellValue(field, row.value);
    // 同一来源的几班并成一句（R-11）；分摊之类没给值的不写值
    for (const cells of bySource(rows.filter((row) => row.field === field), from)) {
      const [row] = cells;
      if (cells.length === 1) parts.push(row.value == null ? `${row.train} 的${row.name}是${from(row)}`
        : row.kind === 'import' ? `${row.train} 的${row.name}是${from(row)}（${value(row)}）` : `${row.train} 的${row.name}，${row.byName} ${day(row.at)}改成了 ${value(row)}`);
      else {
        const head = cells.length === total ? '每班' : `${cells.length} 班`;
        parts.push(row.value != null && new Set(cells.map(value)).size === 1 ? `${head}${String(row.name).replace(/人天$/, '')} ${value(row)}，是${from(row)}`
          : `${head}的${row.name}是${from(row)}`);
      }
    }
  }
  const untouched = total - new Set(rows.map((row) => row.train)).size;
  if (item.key === 'plan' && untouched > 0) parts.unshift(`${untouched} 班是${builtin}`);
  if (item.key === 'test' && !rows.some((row) => row.field === 'devFixPersonDays')) parts.push('开发修问题人天没指定');
  const text = parts.join('；');
  // “现在”后面接数字、字母的空一格（R-16，W-75）：“现在 11 班……”“现在 27.04 的……”“现在每班……”
  return `现在${/^[0-9A-Za-z]/.test(text) ? ' ' : ''}${text}。`;
}

/** 这一年度有几班：班次号是“年.月”，第一班到最后一班。 */
const trainCount = (years: Data[]) => years.reduce((n, { first, last }) => n + Number(last.slice(3)) - Number(first.slice(3)) + 1, 0);

const testUnconfirmed = '没确认时照样按这些数算；班次、人力页上用到它的还剩和超载，标“按未确认的全量测试人天算”。';

/**
 * 第 6 项没做完时，现状前面那一句（5.24 节“自己加入的人、在等审批的申请写在现状里”，原型 v11-init.html 的 S2、S3）。
 * 名单里只有看的人自己（没做完说明他不算能登录的人，就是配置给的管理员）写“名单里只有你”；另有人自己加入、有人在等审批的，照实写。
 */
export function handoverLine(item: Data, roster: Data[], me?: string): string {
  const joined: Data[] = item.joined ?? [];
  const waiting: Data[] = item.waiting ?? [];
  const parts: string[] = [];
  if (joined.length) {
    const roles = [...new Set(joined.flatMap((row) => roster.find(({ id }) => id === row.id)?.roles ?? []))];
    const levels = [...new Set(joined.map((row) => row.level))];
    const what = roles.length && levels.length === 1 ? `，${joined.length > 1 ? '都是' : '是'}${roles.join('、')}（${levels[0]} 级）` : '';
    parts.push(`名单里另有 ${joined.length} 人自己加入${what}`);
  }
  if (waiting.length) parts.push(`${waiting.map((row) => `${row.name}申请了${row.roles.map(({ role, level }: Data) => level != null ? `${role}（${level} 级）` : role).join('、')}`).join('、')}，在等你审批`);
  if (parts.length) return `${parts.join('；')}。`;
  return roster.length === 1 && roster[0].id === me ? '名单里只有你（配置给的管理员）。' : '';
}

/** 待纳入一项按看的人补一句（5.24、5.25 节的例）；只有一条、选了池的才补。me 是看的人的人员 id。 */
export function intakeLine(intake: Data, me: string | undefined, pools: Data[], roster: Data[]): string {
  const pool = intake.pool;
  if (!pool) return '';
  const leader = roster.find((person) => person.id === pools.find((row) => row.id === pool.id)?.leader);
  if (intake.tier === 1) return intake.mine ? `你是${pool.name}的组长，由你办理；名单里能办理的人也都看得到，谁先办都行。`
    : `${pool.name}的组长${leader?.name ?? ''}能办理，他首页有这一条；你也能办理。`;
  if (!leader) return '';
  const handlers: Data[] = [...intake.handlers].sort((a, b) => Number(b.id === me) - Number(a.id === me));
  return `${pool.name}的组长${leader.name}现在 ${leader.level} 级，不能办理入池；这一条给能办理的 ${handlers.length} 个人：`
    + `${handlers.map((row) => row.id === me ? '你' : row.name).join('、')}。谁先办都行，办了别人那里就消失。`;
}

export interface ReadinessOptions {
  /** 原有的待办一行都没有（主按钮给清单里第一个有按钮的项）。 */
  primary: boolean;
  /** 现在有几个池（不算待确认池以外的也算，第 5 项“还没有池”时按钮换成“去名单”）。 */
  pools: Data[];
  roster?: Data[];
  me?: string;
  builtin?: string;
}

/** 准备清单写什么。返回 undefined 的不显示（不到 3 级、必要项和建议项都做完了）。 */
export function readinessView(data: Data | undefined, { primary, pools, roster = [], me, builtin }: ReadinessOptions) {
  const items: Data[] = data?.items ?? [];
  if (!items.length) return undefined;
  const todo = (item: Data) => item.status === 'todo';
  const suggested = items.filter((item) => !item.required && todo(item));
  if (!data!.requiredTodo && !suggested.length) return undefined;
  // 第 2、3 项小字只数标题那一年的班（5.24 节，2026-12-17 Codex 验收后架构师定）
  const total = (year?: number) => trainCount((data!.years ?? []).filter((row: Data) => row.year === year));
  const pending: Data[] = items.find((item) => item.key === 'intake')?.intakes ?? [];
  // 申请人自己那一条不给他办：只有这一条的不出按钮，写找谁（7.21 节，2026-12-17 Codex 验收后架构师定）
  const own = pending.find((row) => row.person?.id === me);
  const view = (item: Data): ReadyItem => {
    const confirm = item.key === 'plan' || item.key === 'test';
    const done = item.status === 'done';
    const actions: ReadyAction[] = [];
    if (item.key === 'capacity') {
      if (done) actions.push({ label: '看池管理 →', href: '#settings/pools', link: true });
      else actions.push({ label: '建池', href: '#settings/pools' }, ...data!.level >= 4 ? [{ label: '导入人员表', href: '#settings/transfer' }] : []);
    } else if (confirm) actions.push(done ? { label: '看日历参数 →', href: '#settings/calendar', link: true } : { label: '确认', open: item.key, year: item.year });
    else if (item.key === 'leaders' && todo(item)) actions.push({ label: '指定组长', href: '#settings/pools' });
    else if (item.key === 'intake' && todo(item)) {
      if (!own || pending.length > 1) actions.push(pools.some((pool) => !pool.pending) ? { label: '纳入', open: 'intake' } : { label: '去名单', href: '#people/roster' });
    } else if (item.key === 'handover') actions.push(done ? { label: '看名单 →', href: '#people/roster', link: true } : { label: '给角色', href: '#people/roster' });
    const extra = item.key !== 'intake' ? '' : own ? ownIntakeText(own.handlers ?? []) : pending.length === 1 ? intakeLine(pending[0], me, pools, roster) : '';
    // 发布计划确认了、测试人天还没确认：小字再接一句没确认时怎么算（原型 v11-init.html 的“确认以后”，句子用 5.28 节确认卡上的）
    const unconfirmed = item.key === 'test' && todo(item) && items.find((row) => row.key === 'plan')?.status === 'done' ? testUnconfirmed : '';
    // 还有别的年度没确认这一组的，小字末尾加一句（5.24 节，2026-12-17 Codex 验收后架构师定）
    const rest = confirm && todo(item) && item.rest?.length ? `确认完还要确认 ${item.rest.join('、')} 年度。` : '';
    const note = confirm ? [sourceNote(item, total(item.year), builtin), unconfirmed, rest].filter(Boolean).join('') || null : item.note;
    return { key: item.key, status: item.status, title: confirm && done ? `${String(item.title).replace(/^确认 /, '')}已确认` : item.title,
      cf: confirm && item.status !== 'na' ? done ? '已确认' : '未确认' : undefined, text: item.text + extra,
      note, who: item.who, actions, ...item.key === 'handover' && todo(item) && handoverLine(item, roster, me) ? { lead: handoverLine(item, roster, me) } : {} };
  };
  if (!data!.requiredTodo) {
    return { collapsed: true as const, line: '准备清单：必要的 3 项都做完了', next: `建议还有 ${suggested.length} 项没做：${suggested[0].text}`,
      groups: [{ name: '建议', items: items.filter((item) => !item.required).map(view) }] };
  }
  const groups = [{ name: '必要', items: items.filter((item) => item.required).map(view) }, { name: '建议', items: items.filter((item) => !item.required).map(view) }]
    .filter((group) => group.items.length);
  // 一页一个主按钮：原有的待办一行都没有时，清单里第一个有按钮的项，取它的主动作（最后一个按钮）。
  if (primary) {
    const first = groups.flatMap((group) => group.items).find((item) => item.actions.some((action) => !action.link));
    if (first) first.actions[first.actions.length - 1].primary = true;
  }
  const required = items.filter((item) => item.required);
  const left = required.filter(todo).length;
  const count = data!.hidden?.length ? `你能做的必要项还差 ${left} 项` : left === 3 ? '必要 3 项都还没做' : `必要 3 项还差 ${left} 项`;
  const sub = [`要准备 ${(data!.years ?? []).map((row: Data) => `${row.year} 年度（${row.first}～${row.last}）`).join('、')}。每一项按现在的数据算，做完自动打勾。`,
    ...data!.upgradedAt ? ['这个看板是从 1.0.0 升级来的：日历都标成未确认，数和升级前一样。'] : []];
  // 看不到的必要项写块头（5.27 节）：“发布计划要 4 级确认：开发经理、开发组长（名单里有 ……）。你现在 3 级。”
  const perm: string[] = (data!.hidden ?? []).map((row: Data) => `${row.key === 'plan' ? '发布计划' : row.key === 'test' ? '测试和修问题的人天' : row.title}要 ${row.minimum} 级确认：`
    + `${row.roles.join('、')}（${row.holdersText}）。你现在 ${data!.level} 级。`);
  const roleLine = data!.defaultRoleLevels ? '角色和等级用的是默认的对应表。' : '角色和等级的对应表改过。';
  return { collapsed: false as const, title: '准备清单', sub, count, groups, perm, roleLine };
}

/** “要你处理的”块头的数和块下一句：N 只数原有的待办行；只有清单的也写“其余没有要处理的。”（5.24 节）。empty 是 todoRows 给的没有行时那句。 */
export function todoHead(rows: number, ready: boolean, empty: string) {
  return { title: `要你处理的${rows ? ` · ${rows}` : ''}`, note: rows || ready ? '其余没有要处理的。' : '', empty: rows || ready ? '' : empty };
}

/** 5 级的人（找谁改工具角色）：GET /permissions 第 5 级的人，配置管理员也算。 */
export const fiveNames = (permissions: Data | undefined) => names(permissions?.levels?.find((row: Data) => row.level === 5)?.people ?? []);

/** 交给你维护的（5.24 节）：3 级、4 级在清单没收起时有。five 是 5 级的人（找谁改工具角色）。 */
export function maintainRows(level: number, five: string) {
  if (level !== 3 && level !== 4) return undefined;
  const rows = [
    { title: '每一班的日子和人天', sub: level === 4 ? '发布计划（4 级）、测试和修问题的人天（3 级），都在“调整班次”里改；改完要确认的，在这里确认。'
      : '测试和修问题的人天（3 级）。发布计划要 4 级，你那里只读。', label: '调整班次', href: '#settings/calendar' },
    { title: '池和组长', sub: '建池、改池、填人数档、指定组长（3 级）。', label: '去池管理', href: '#settings/pools' },
    { title: '人员、请假借调、并行任务', sub: `加人、调池、比例、请假借调（3 级）。改工具角色要 5 级${five ? `，找 ${five}` : ''}。`, label: '去名单', href: '#people/roster' },
    ...level === 4 ? [{ title: '正式导入 Excel', sub: '批量改人员、班次参数、需求（4 级）。', label: '导入', href: '#settings/transfer' }] : [],
  ];
  const note = level === 4 ? '日历离到头不到 90 天时，你和管理员会收到提醒。准备明年：先由运维替换服务器上的日历文件并重启；明年的班次出来以后，你再在这里调整、确认。' : '';
  return { rows, note };
}

/** 不到 3 级的人，意向行上写“确认承接要 3 级，可以找 {人}”（5.26、5.31 节）：池的组长够级就写组长（leader，看的人自己是组长的不传）；
 *  不然第 2 档里先列这一类池的经理，没有的列第 2 档，第 2 档没人的写配置管理员。permissions 是 GET /permissions，roster 是 GET /people（要角色）。 */
export function assignFinder(permissions: Data | undefined, roster: Data[]) {
  const levels: Data[] = permissions?.levels ?? [];
  const second: Data[] = levels.find((row) => row.level === 3)?.holders?.people ?? [];
  const admins: Data[] = levels.flatMap((row) => row.people ?? []).filter((person: Data) => person.configAdmin);
  return (category: string, leader?: string) => {
    const enough = leader && second.find((holder) => holder.id === leader);
    if (enough) return enough.name as string;
    const role = category === '测试' ? '测试经理' : '开发经理';
    const managers = second.filter((holder) => roster.find((person) => person.id === holder.id)?.roles?.includes(role));
    return names(managers.length ? managers : second.length ? second : admins);
  };
}

// ---- 自助加入和纳入（5.25 节）----

/** 新人首页最上面那一块。intake 是 GET /session 的 intake，person 是本人。 */
export function newcomerBlock(intake: Data | null | undefined, person: Data | undefined) {
  if (!intake) return undefined;
  const handlers: Data[] = intake.handlers ?? [];
  const where = intake.pool ? intake.pool.name : '人力池';
  const list = (cut: number) => `${handlers.slice(0, cut).map((row) => row.name).join('、')}${handlers.length > cut ? ` 等 ${handlers.length} 人` : ''}`;
  // 选了池、组长办不了的（从第 2 档起找）：按 5.27 节块头的列人规则，不超过 5 人全列，多于 5 人列前 2 人加“等 N 人”
  const title = !handlers.length ? `你在等着纳入${where}。还没有能办理的人；管理员登录以后会看到。`
    : intake.pool && intake.tier === 1 ? `你在等着纳入${where}，${handlers[0].name}（${where}组长）可以办理。`
      : `你在等着纳入${where}，${intake.pool && handlers.length <= 5 ? list(5) : list(2)}可以办理。`;
  const roles = (person?.roles ?? []).join('、');
  // 有办理人的，第一句已写“等着纳入”，下一行不再重复“你已加入看板……”（原型 v11-join.html 的 joined，R-24）；没有办理人的照原型 nobody 写全
  const stay = '确认之前，你不占池，不算产能。';
  return { title, sub: handlers.length ? stay : `你已加入看板：${roles || '没有工具角色'}（${person?.level ?? 0} 级），等着纳入人力池。${stay}` };
}

/** 纳入抽屉“所在池”旁边那句（5.25 节）：noPoolsThen 是 GET /intake 的。 */
export const intakePoolHint = (intake: Data) => intake.pool ? '他加入时选的'
  : intake.noPoolsThen ? '他加入时选了“不知道”：那时还没有池可选。' : '他加入时选了“不知道”';

/** 清单收起以后，办理人首页单独一行（5.25 节）。只给找到的那一档（mine）。 */
export function intakeRows(intakes: Data[] = [], pools: Data[], roster: Data[], me?: string) {
  return intakes.filter((row) => row.mine).map((row) => {
    const where = row.pool?.name ?? '人力池';
    const chose = row.pool ? `选了${row.pool.name}` : '没选组';
    return { key: `intake:${row.person.id}`, id: row.person.id as string, title: `${row.person.name}等着纳入${where}`,
      sub: `他 ${clock(row.since)} 自己加入，${chose}。${intakeLine(row, me, pools, roster) || '名单里能办理的人也都看得到，谁先办都行。'}` };
  });
}

/** 纳入抽屉的头一句。 */
export const intakeLead = (person: Data, intake: Data) => `${[person.empNo, `${day(intake.since)} ${clock(intake.since)} 自己加入`,
  `${(person.roles ?? []).join('、') || '没有工具角色'}（${person.level ?? 0} 级，已生效）`].filter(Boolean).join(' · ')}。纳入就是定他从哪天起、按多少比例算进哪个池。`;

/** 预览、回执里的“{班次}{池}还剩 原 → 新 人；{类}合计 原 → 新 人”：取影响里第一个这个池变了的班。 */
export function intakeChange(impact: Data | undefined, poolId: string, category?: string) {
  for (const train of impact?.trains ?? []) {
    const pool = (train.pools ?? []).find((row: Data) => row.pool === poolId);
    if (!pool || pool.people[0] === pool.people[1]) continue;
    const total = category && train[({ SE: 'se', 开发: 'dev', 测试: 'test' } as Data)[category]];
    return `${train.train} ${pool.name}还剩 ${people(pool.people[0])} → ${people(pool.people[1])} 人`
      + (total ? `；${category}合计 ${people(total.people[0])} → ${people(total.people[1])} 人` : '');
  }
  return '';
}

/** 纳入抽屉的“纳入以后”（5.25 节，原型 v11-join.html）。 */
export function intakePreview(value: Data, body: Data, person: Data, pool: Data, today: string) {
  const from = body.joinDate && body.joinDate > today ? body.joinDate : today;
  const change = intakeChange(value.impact, pool.id, pool.category);
  return [
    `${person.name} ${day(from)}起算进${pool.name}，每天 ${people(body.pct / 100)} 人（${body.pct}%）。`,
    ...change ? [`${change}。`] : [],
    ...body.pct === 100 && !body.joinDate ? ['比例、入池日是系统默认，不是他填的；不对就在上面改。'] : [],
    `${person.name}会收到一条站内通知：已纳入${pool.name}，${day(from)}起。他首页那句“等着纳入”去掉。`,
    '这一条从所有能办理的人那里消失。',
    ...body.roles ? [] : [`工具角色、等级不变：${(person.roles ?? []).join('、') || '没有工具角色'}，${person.level ?? 0} 级。`],
  ];
}

/** 纳入的回执：已把{姓名}纳入{池}：{日子}起，可投入比例 {N}%。{班次}{池}还剩 原 → 新 人。已通知{姓名}。 */
export function intakeReceipt(value: Data, body: Data, person: Data, pool: Data, today: string) {
  const from = body.joinDate && body.joinDate > today ? body.joinDate : today;
  const change = intakeChange(value.impact, pool.id);
  return `已把${person.name}纳入${pool.name}：${day(from)}起，可投入比例 ${body.pct}%。${change ? `${change}。` : ''}已通知${person.name}。`;
}

/** 纳入抽屉还没有池时的“保持不占池”说明块（原型 v11-join.html 的 nopool）。 */
export const keepLines = (person: Data) => [`这一条待纳入就结束。他还在名单里（${(person.roles ?? []).join('、') || '没有工具角色'}，${person.level ?? 0} 级），不算产能。`,
  '以后建了池，在名单里编辑他，改所在池就行。'];

/** 纳入抽屉各格下面的提示（原型 v11-join.html）。 */
export const intakeHints = {
  pool: '名单里能办理入池的人都看得到这一条，谁先办都行。',
  pct: '不是他填的。兼着别的事的，改小。',
  joinDate: '填将来的日子，到那天才算进池，在那之前他不算任何池。',
};

export const keepReceipt = (name: string) =>`已把${name}留在不占池：这一条待办结束了。以后要调池，去名单编辑他。`;

/** 别人已经办了（409，原型 v11-join.html 的 err）：“没纳入上：你打开以后，{人} {时:分} 已经把{姓名}纳入了{池}（{日子}起，可投入比例 {N}%）。这一条已经办完，从你的待办里去掉了。”
 *  日子、比例取 conflicts 里同一次写入的 joinDate、pct；没改到的（比例本来就是这个数、入池日空着=办理那天）取 pct（他现在的比例）和办理那天。 */
export function intakeConflict(error: Data, name: string, pools: Data[], pct?: number): string | undefined {
  if (error?.status !== 409) return undefined;
  const rows: Data[] = error.details?.conflicts ?? [];
  const moved = rows.find((row) => row.field === 'poolId' || row.field === 'pool') ?? rows.find((row) => row.kind === 'intake.keep');
  if (!moved) return undefined;
  if (moved.kind === 'intake.keep') return `没纳入上：你打开以后，${moved.byName} ${clock(moved.at)} 已经把${name}留在不占池。这一条已经办完，从你的待办里去掉了。`;
  const pool = pools.find((row) => row.id === moved.after || row.name === moved.after)?.name ?? moved.after;
  const same = (field: string) => rows.find((row) => row.field === field && row.seq === moved.seq)?.after;
  const from = same('joinDate') ?? String(moved.at ?? '').slice(0, 10);
  const ratio = same('pct') ?? pct ?? 100;
  return `没纳入上：你打开以后，${moved.byName} ${clock(moved.at)} 已经把${name}纳入了${pool}（${day(from)}起，可投入比例 ${ratio}%）。这一条已经办完，从你的待办里去掉了。`;
}

// ---- 当前班次卡的空和零（5.24、5.30 节）----

/** 卡脚：今天早于起排日、或有还没到的不发车的班；从 1.0.0 升级来的、这一年度两组没都确认的，换成升级那句。 */
export function cardFoot(calendar: Data | undefined, today: string, train: string | undefined, upgradedAt?: string | null) {
  if (!calendar) return '';
  const year = trainYear(train ?? '');
  const confirmed = (['plan', 'test'] as const).every((group) => findConfirmation(calendar, year, group)?.status === '已确认');
  if (upgradedAt && !confirmed) return '从 1.0.0 升级来的：日历的数没变，只是都标成未确认，升级前后算出的还剩一样。';
  const from: string | undefined = calendar.config?.scheduleFrom;
  const off = (calendar.trains ?? []).filter((row: Data) => row.depart === false && row.release >= today).map((row: Data) => row.train);
  if (!(from && today < from) && !off.length) return '';
  return [...from ? [`排期从 ${day(from)}起`] : [], ...off.length ? [`${off.join('、')} 不发车`] : []].join(' · ');
}

/** 一个池都没有、只有待确认池时的当前班次卡（5.24、5.30 节）。sees：看得到准备清单。 */
export function emptyCard(window: Data, calendar: Data | undefined, pools: Data[], sees: boolean, today: string, upgradedAt?: string | null) {
  const kind = window?.zero?.kind;
  if (kind !== 'no-pools' && kind !== 'pending-only') return undefined;
  const train = (calendar?.trains ?? []).find((row: Data) => row.train === window.train);
  const confirm = calendar && findConfirmation(calendar, trainYear(window.train), 'plan');
  const pending = pools.filter((pool) => pool.pending).length;
  return {
    train: window.train as string,
    dates: train ? `${sealDay(train.seal)}封版 · ${day(train.release)}发布` : '',
    source: train ? sourceText('releaseDate', train.source?.releaseDate, calendar!, train.train, train.release) : '',
    confirmed: confirm?.status === '已确认',
    value: kind === 'no-pools' ? '还没有池' : '还没有开发池、测试池',
    lines: [...kind === 'pending-only' ? [`现在只有${pending === 2 ? '两' : ` ${pending} `}个待确认池。待确认池只放还没定给哪个池的意向，不算产能。`] : [],
      sees ? '准备清单第一项还没做：开发、测试各要有一个有产能的池。建池或导入人员表以后，这里才算每天还剩几人。' : '看板还在准备。管理员登录以后会看到准备清单。'],
    buttons: sees,
    foot: cardFoot(calendar, today, window.train, upgradedAt),
  };
}

// ---- 池管理：建池的预览和回执（5.30 节）----

/** 建池预览“建好以后”：产能 0 的写四条；有产能的照旧写每天产能。 */
export function poolCreateLines(value: Data, body: Data): string[] {
  const after = Array.isArray(value.capacityChange) ? value.capacityChange[1] : value.capacityChange;
  if (after) return [`每天产能 ${people(after)} 人`];
  return ['产能 0：加人或填人数档以后才算。', '“没有产能”不算排满，也不算人手够。', '别的池、班次不变。',
    ...body.leader ? [] : ['还没定组长不影响准备清单的必要项。']];
}

/** 建池的回执：已建开发丙组（开发，按成员）。产能 0：加人或填人数档以后才算，别的池和日子都没变。 */
export function poolCreateReceipt(value: Data, body: Data) {
  const after = Array.isArray(value.capacityChange) ? value.capacityChange[1] : value.pool?.capacity;
  // 有产能的照旧（1.0.0 的写法）；产能 0 的照 5.30 节
  return after ? { text: `已建池 ${body.name}（${body.source}）`, zero: false }
    : { text: `已建${String(body.name).trim()}（${body.category}，${body.source}）。产能 0：加人或填人数档以后才算，别的池和日子都没变`, zero: true };
}
