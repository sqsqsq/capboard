// 1.1.0 名单、人员抽屉、权限说明的字（5.23、5.26、5.27 节，D-170～D-172、D-177）。只拼字，门槛和规则都从接口来。
import { leftChange, poolLeftLines, spaced } from '../core/wording.ts';
import { previewCapacity } from './calendar-view.ts';
import { defaultRoleLevels, toolRoles } from '../core/role-levels.ts';

type Data = Record<string, any>;

const md = (value?: string | null) => value ? `${Number(value.slice(5, 7))} 月 ${Number(value.slice(8, 10))} 日` : '';
const span = (from: string, to: string) => from === to ? md(from)
  : from.slice(0, 7) === to.slice(0, 7) ? `${md(from).slice(0, -2)}～${Number(to.slice(8, 10))} 日` : `${md(from)}～${md(to)}`;
/** 几天：连着的合成一段，“3 月 4、5 日”“3 月 8～10 日”。 */
export function dayList(days: readonly string[]): string {
  if (!days.length) return '';
  if (days.length <= 2 && days[0].slice(0, 7) === days.at(-1)!.slice(0, 7)) return days.length === 1 ? md(days[0]) : `${md(days[0]).slice(0, -2)}、${Number(days[1].slice(8, 10))} 日`;
  return span(days[0], days.at(-1)!);
}
const list = (values: readonly string[]) => values.join('、');
const pct = (value?: number | null) => `${value ?? 100}%`;

// ---- 块头一句、只读的原因（5.27 节）----

export interface Permissions { roleLevels: Record<string, number>; levels: { level: number; name: string; can: string; people: Data[]; holders: { text: string } }[]; actions: Data[] }
export interface Gate { what: string; level: number; brief?: boolean }

/** 一段：“{事}要 {N} 级：{角色}（名单里有 {人}）”；brief 只写到“要 N 级”。 */
function gateText(table: Permissions, gate: Gate, unified: boolean): string {
  const head = `${gate.what}要 ${gate.level} 级`;
  if (gate.brief) return head;
  const holders = table.levels[gate.level]?.holders.text ?? '名单里还没有';
  if (gate.level >= 5) return `${head}：管理员（${unified ? '配置给的，' : ''}${holders}）`;
  const roles = Object.entries(table.roleLevels).filter(([role, level]) => role !== '管理员' && level >= gate.level).map(([role]) => role);
  return `${head}：${list(roles)}（${holders}）`;
}

/** 入口藏起来的地方、只读的格子：“{事}要 {N} 级：{角色}（名单里有 {人}）[；…]。你现在 {M} 级。” */
export function gateLine(table: Permissions, gates: Gate[], me: number, unified: boolean, tail = ''): string {
  return `${gates.map((gate) => gateText(table, gate, unified)).join('；')}。你现在 ${me} 级${tail}。`;
}

/** 各页的块头（5.27 节）；等级够的返回空。 */
export const heads = {
  roster: (table: Permissions, me: number, unified: boolean) => me >= 3 ? ''
    : gateLine(table, [{ what: '改人员、请假借调、并行任务', level: 3 }, { what: unified ? '改工具角色、改已有人员的工号' : '改工具角色', level: 5 }], me, unified),
  pools: (table: Permissions, me: number, unified: boolean) => me >= 3 ? '' : gateLine(table, [{ what: '建池、改池、填人数档、指定组长', level: 3 }], me, unified),
  calendar: (table: Permissions, me: number, unified: boolean) => me >= 3 ? ''
    : gateLine(table, [{ what: '改测试和修问题的人天', level: 3 }, { what: '改发布计划', level: 4, brief: true }], me, unified),
  /** 调整班次抽屉里发布计划那一组，3 级只读（5.27 节“只读的格子”）。 */
  releasePlan: (table: Permissions, me: number, unified: boolean) => me >= 4 ? '' : gateLine(table, [{ what: '发布计划', level: 4 }], me, unified, '，这几格只能看'),
  testDays: (table: Permissions, me: number, unified: boolean) => me >= 3 ? '' : gateLine(table, [{ what: '测试和修问题的人天', level: 3 }], me, unified, '，这几格只能看'),
  roleLevels: (table: Permissions, me: number, unified: boolean) => me >= 5 ? '' : gateLine(table, [{ what: '改对应表', level: 5 }], me, unified),
  empNo: (table: Permissions, me: number, unified: boolean) => gateLine(table, [{ what: '改已有人员的工号', level: 5 }], me, unified),
  roles: (table: Permissions, me: number, unified: boolean) => gateLine(table, [{ what: '改工具角色', level: 5 }], me, unified),
};

// ---- 名单卡片（5.26 节）----

/** 卡片、抽屉上写的工具角色：“版本经理”按开发经理；统一账号模式库里存的“管理员”不写，配置管理员写“管理员（配置）”；不认识的不写。 */
export function shownRoles(person: Data, unified: boolean): string[] {
  const roles = [...new Set((person.roles ?? []).map((role: string) => role === '版本经理' ? '开发经理' : role) as string[])]
    .filter((role) => toolRoles.includes(role as never) && !(unified && role === '管理员'));
  return person.configAdmin ? [...roles, '管理员（配置）'] : roles;
}

/** “{角色} · {N} 级”（W-73）。 */
export const roleLine = (person: Data, unified: boolean) => `${list(shownRoles(person, unified)) || '没有工具角色'} · ${person.level ?? 0} 级`;

export interface Card { id: string; name: string; empNo: string; roles: string; marks: string[]; warn?: string; buttons: { action: 'edit' | 'view' | 'intake'; label: string; aria: string }[] }
export interface Group { id: string; name: string; head: string; label: string; cards: Card[] }

/** 名单按池分组（顺序同池管理），不占池的一组放最后；待确认池不列。intakes 只给能办理的人（3 级）传。
 *  me 是看的人：自己那张卡不出“纳入”（7.21 节办理人不算申请人自己，R-32）。 */
export function rosterGroups({ people, pools, leaves = [], intakes = [], today, level, unified, me }: {
  people: Data[]; pools: Data[]; leaves?: Data[]; intakes?: Data[]; today: string; level: number; unified: boolean; me?: string;
}): Group[] {
  const shown = pools.filter((pool) => !pool.pending);
  const card = (person: Data): Card => {
    const led = shown.filter((pool) => pool.leader === person.id);
    const intake = intakes.find((row) => row.person?.id === person.id);
    const marks = [
      ...(person.pct ?? 100) !== 100 ? [`可投入 ${pct(person.pct)}`] : [],
      ...person.joinDate && person.joinDate > today ? [`${md(person.joinDate)}起`] : [],
      ...person.leaveDate && person.leaveDate > today ? [`${md(person.leaveDate)}离开`] : [],
      ...leaves.some((leave) => leave.person === person.name && leave.from <= today && leave.to >= today) ? ['不在'] : [],
      ...led.length ? [led.length === 1 && led[0].id === person.poolId ? '组长' : `${list(led.map((pool) => pool.name))}的组长`] : [],
    ];
    const buttons: Card['buttons'] = level >= 3 ? [{ action: 'edit', label: '编辑', aria: `编辑 ${person.name}` }]
      : [{ action: 'view', label: '看详情', aria: `看 ${person.name} 的详情` }];
    if (intake && level >= 3 && person.id !== me) buttons.push({ action: 'intake', label: '纳入', aria: `纳入 ${person.name}` });
    return { id: person.id, name: person.name, empNo: person.empNo || '没填工号', roles: roleLine(person, unified), marks,
      warn: intake ? `等着纳入 · 他选了${intake.pool ? intake.pool.name : '“不知道”'}` : undefined, buttons };
  };
  const groups: Group[] = shown.map((pool) => {
    const members = people.filter((person) => person.poolId === pool.id);
    const source = pool.source === '按人数' ? `按人数 ${(pool.tiers ?? []).map((tier: Data) => `${tier.people} 人 × ${tier.pct}%`).join('、')} · 名单里` : '按成员 ·';
    return { id: pool.id, name: pool.name, head: `${source} ${members.length} 人 · 组长 ${pool.leaderName ?? '未定'}`,
      label: `${pool.name}，${members.length} 人`, cards: members.map(card) };
  });
  const loose = people.filter((person) => !shown.some((pool) => pool.id === person.poolId));
  if (loose.length) groups.push({ id: 'none', name: '不占池', head: `${loose.length} 人 · 不算产能`, label: `不占池，${loose.length} 人`, cards: loose.map(card) });
  return groups;
}

// ---- 行上的按钮（5.23 节入口表）----

/** 请假借调、并行任务一行：3 级（缓冲 4 级）“修改”；还没开始的另有“取消”；已开始的写怎么提前结束。 */
export function recordActions(row: Data, today: string, level: number): { buttons: ('修改' | '取消')[]; note?: string } {
  if (level < (row.type === '缓冲' ? 4 : 3)) return { buttons: [] };
  return row.from > today ? { buttons: ['修改', '取消'] } : { buttons: ['修改'], note: '已开始，不能取消；要提前结束，改结束日期' };
}

/** 池管理一行：“编辑”（3 级）、“成员”；待确认池不放“编辑”，写“不算产能”。 */
export function poolActions(pool: Data, level: number): { buttons: ('编辑' | '成员')[]; note?: string } {
  if (pool.pending) return { buttons: [], note: '不算产能' };
  return { buttons: [...level >= 3 ? ['编辑' as const] : [], '成员'] };
}

// ---- 工具角色复选框（D-172）----

/** 统一账号模式九个（去掉管理员），选人模式十个；“版本经理”按开发经理勾上；不认识的值只读标出。 */
export function roleBoxes(person: Data | undefined, unified: boolean, levels: Record<string, number>) {
  const stored: string[] = person?.roles ?? [];
  const legacy = stored.includes('版本经理');
  const checked = new Set(stored.map((role) => role === '版本经理' ? '开发经理' : role));
  const boxes = toolRoles.filter((role) => !unified || role !== '管理员')
    .map((role) => ({ role, level: levels[role] ?? defaultRoleLevels[role], checked: checked.has(role) }));
  return { boxes, legacy, unknown: stored.filter((role) => role !== '版本经理' && !toolRoles.includes(role as never)),
    configAdmin: unified && !!person?.configAdmin };
}

/** 只在角色改了时提交：两边按集合比，一样的返回 undefined；清空返回 []（D-168 ②）。 */
export function changedRoles(was: readonly string[], now: readonly string[]): string[] | undefined {
  return was.length === now.length && now.every((role) => was.includes(role)) ? undefined : [...now];
}

// ---- 预览（5.23、5.26 节）----

const noticeNames: Record<string, string> = {
  'item-new': '新提的需求', 'card-changed': '产品改了退回的需求', 'train-changed': '预计改班次', delay: '延期', boarded: '上车',
  'not-boarded': '没赶上', 'to-board': '待上车', 'calendar-ending': '日历快到头', 'train-dates': '班次的日子变了',
  'join-request': '加入申请', assigned: '需求分到某组',
};
/** notes 是 roleDiff.notes：带条件的几种（等着纳入的人、没有组长的池超载）用接口写好的名字。 */
const quoted = (kinds: readonly string[], notes?: Record<string, string>) => kinds.map((kind) => `“${notes?.[kind] ?? noticeNames[kind] ?? kind}”`).join('');

/** 预览的“通知”块：“通知 · {N} 人，每人一条”，按人列标题；没人收的写“不发通知”。 */
export function noticeBlock(notices: Data[] | undefined): { head: string; lines: string[] } {
  if (!notices?.length) return { head: '不发通知', lines: [] };
  return { head: `通知 · ${notices.length} 人，每人一条`, lines: notices.map((notice) => `${notice.to?.name ?? ''}：${notice.title}`) };
}

/** 回执的第二行：“通知了 {N} 人，每人一条”；没人收的不写。 */
export const noticeLine = (notices: Data[] | undefined) => notices?.length ? `通知了 ${notices.length} 人，每人一条` : '';

/** 回执第二行：“真改了的：{actual}。通知了 N 人，每人一条。”；两样都没有的返回空（只写一行）。 */
export function receiptSecondLine(actual?: string, notices = ''): string {
  return [actual && `真改了的：${actual}`, notices].filter(Boolean).map((part) => `${part}。`).join('');
}

export interface LoadRow { what: string; started: boolean; days: string; overload: string }
/** 他没做完的承接、挂人的并行任务（personLoad）。 */
export function loadRows(rows: Data[] | undefined): LoadRow[] {
  return (rows ?? []).map((row) => ({
    what: row.kind === 'parallel' ? row.name : `${spaced(row.item?.name ?? row.id, '的')}${row.phase ?? ''}`, started: !!row.started,
    days: dayList(row.days ?? []), overload: row.overload ? `${row.overload} 人` : '',
  }));
}

const fieldNames: Record<string, string> = { poolId: '所在池', pct: '可投入比例', joinDate: '入池日', leaveDate: '离池日', roles: '工具角色', empNo: '工号', name: '姓名' };

/** 人员抽屉的预览：工具角色（roleDiff）、工号（configAdmin）、调池（move）、改回（revert）、比例，每项都列。 */
export function personPreview(result: Data, body: Data, row: Data, today: string, unified: boolean) {
  const lines: string[] = [];
  /** 等级那一行在第几行：页面在这一行后面接“每级能做什么 →”（原型 v11-roster.html）。 */
  let levelAt: number | undefined;
  const name = row.name;
  if (Object.hasOwn(body, 'poolId') && (body.poolId ?? null) !== (row.poolId ?? null) && result.move) {
    const move = result.move;
    const from = move.from?.name;
    const to = move.to?.name;
    const joinFrom = move.joinFrom;
    const now = `今天（${md(today)}）`;
    // 空档里有几天是工作日（原型 v11-roster.html 的 move：“其中 3 月 4、5 日是工作日”）
    const workdays: string[] = move.gap?.workdays ?? [];
    const gapDays = move.gap ? Math.round((Date.parse(move.gap.to) - Date.parse(move.gap.from)) / 86_400_000) + 1 : 0;
    const which = !move.gap || workdays.length === gapDays ? '' : workdays.length ? `，其中 ${dayList(workdays)}是工作日` : '，这几天都不是工作日';
    if (from && to) {
      lines.push(move.gap ? `${now}起不算${from}，${md(joinFrom)}起算进${to}，${span(move.gap.from, move.gap.to)}他不算任何池${which}。`
        : `${now}起不算${from}，算进${to}。`);
    } else if (to) lines.push(`${joinFrom === today ? now : md(joinFrom)}起算进${to}。`);
    else lines.push(`${now}起不算${from}，不占池。`);
  }
  const ratio = Object.hasOwn(body, 'pct') && body.pct !== (row.pct ?? 100);
  if (ratio) lines.push(`可投入比例：${pct(row.pct)} → ${pct(body.pct)}。`);
  // 按人写各班各池还剩几人（W-31，原型 v11-roster.html 的 pv、move）；调池的新池没变也写“{池} N 人不变”，有空档的括号写哪几天他还没算进去。个人超载另列在下面的表里
  if (ratio && !result.move?.gap) {
    // 比例变了的：各班合成一句接在比例后面（原型 pv：“27.03 开发甲组还剩 3 → 3.5 人；27.04 4 → 4.5 人”）。调池有空档的照下面一班一句写（原型 move）
    const parts = leftParts(result.impact);
    if (parts.length) lines[lines.length - 1] += `${parts.join('；')}。`;
    lines.push(...previewCapacity({ impact: { newOverloads: result.impact?.newOverloads } }, { people: false }).map((line) => `${line}。`));
  } else {
    // ponytail: 括号只看有没有空档的工作日，不看这一班的窗口和空档重不重叠；“人不变”只会是调池的新池（also 只给它）
    const gap: string[] = result.move?.gap?.workdays ?? [];
    const moveTo = result.move?.to;
    lines.push(...previewCapacity(result, { people: false, also: moveTo?.id ? [moveTo.id] : [] })
      .map((line) => `${gap.length ? line.replace('人不变', `人不变（${dayList(gap)}他还没算进${moveTo.name}）`) : line}。`));
  }
  if (result.move?.gap) lines.push(`不想要空档：入池日空着，${md(result.move.joinFrom)}当天再改。`);
  if (body.roles) {
    const diff = result.roleDiff;
    const was = list(shownRoles({ roles: row.roles }, unified)) || '没有';
    lines.push(`工具角色：${was} → ${list(body.roles) || '清空'}。`);
    if (diff) {
      levelAt = lines.push(diff.level.now === diff.level.after ? `等级没变（${diff.level.now} 级）。` : `等级 ${diff.level.now} 级 → ${diff.level.after} 级。`) - 1;
      const leader = list(diff.leaderOf.map((pool: Data) => pool.name));
      lines.push(leader ? `他还是${leader}的组长。` : '他不是哪个池的组长，首页没有组长那几类待办。');
      if (diff.home.added.length) lines.push(`首页多了：${list(diff.home.added)}。`);
      if (diff.home.removed.length) lines.push(`首页少了：${list(diff.home.removed)}。`);
      // 不变的只列改前改后都有的几类（kept）；组长那几类按是不是某个池的组长给，不看角色（W-03，2026-12-17 架构师补定）
      const kept = [...diff.home.kept ?? [], ...leader ? [`${leader}组长那几类`] : []];
      if (kept.length) lines.push(`首页不变的：${list(kept)}${leader ? '；组长那几类按“是不是某个池的组长”给，不看角色' : ''}。`);
      if (diff.notices.added.length) lines.push(`通知多了：${quoted(diff.notices.added, diff.notes)}。`);
      if (diff.notices.removed.length) lines.push(`通知少了：${quoted(diff.notices.removed, diff.notes)}。`);
      if (diff.notices.kept?.length) lines.push(`通知不变的：${quoted(diff.notices.kept, diff.notes)}。`);
    }
    lines.push(`${spaced(name, '刷新页面以后按新角色看。')}`);
  }
  if (result.configAdmin) {
    lines.push({
      becomes: `他会变成配置管理员：工号 ${body.empNo} 在服务器配置的 admins 里。要撤，找运维改配置。`,
      stays: `他还是配置管理员：工号 ${body.empNo} 在服务器配置的 admins 里。`,
      stops: '改了以后，他不再是配置管理员，只剩工具角色的等级。',
      no: '不会因此变成配置管理员。',
    }[result.configAdmin as string] ?? '');
  }
  if (result.revert) {
    const fields = list(result.revert.fields.map((field: string) => fieldNames[field] ?? field));
    lines.push(`只改以后：今天（${md(result.revert.from)}）起${fields}改回原来的值。`);
    lines.push(`过去的日子不重写：${md(result.revert.pastUnchanged)}以前的快照照旧，回看 ${md(result.revert.pastUnchanged)}不变。`);
  }
  const load = result.move ? loadRows(result.move.assignments) : [];
  const from = result.move?.from?.name;
  const loadNote = load.length ? [
    `已分配给他的承接不会自动转给别人：下面这几段还指定给他，还算在${from}、算他个人超载。`,
    `这是他一个人超载，和上面${from}整池还剩几人分开算。没开始的承接可以先在分配抽屉改指定的人；已开始的不能换人；配合测试沿用开发指定的人。最稳的是等做完再调；调早了可以调回，只改以后。`,
    ...result.move.gap ? [`入池日往后填不管用：今天就离开${from}。`] : [],
  ] : [];
  // 个人超载单独一块，小标题“{人} 个人超载”（原型 v11-roster.html 的 move）
  return { lines, load, loadNote, levelAt, loadHead: load.some((row) => row.overload) ? spaced(name, '个人超载') : undefined };
}

/** 名单顶上“按姓名或工号找”（原型 v11-roster.html）：只留对得上的卡片，一张都没有的组不列；空着照旧全列。 */
export function rosterFilter(groups: Group[], query: string): Group[] {
  const text = query.trim().toLowerCase();
  if (!text) return groups;
  return groups.map((group) => ({ ...group, cards: group.cards.filter((card) => card.name.toLowerCase().includes(text) || card.empNo.toLowerCase().includes(text)) }))
    .filter((group) => group.cards.length);
}

/** 人员抽屉各格下面的提示（原型 v11-roster.html）。比例那句只在不占池时写。 */
export const rosterHints = {
  pool: '不占池的人不算产能。组长、经理不占池也可以。',
  leaveDate: '离开的人填这一天；人员不删。',
  pct: '不占池的人，这一格不起作用。',
};

/** 人员“历史”页签下的小字（5.29 节可见性，原型 v11-roster.html 的 hist）：加入申请的内容只给 5 级看（选人模式没有加入申请）；请假说明、原因 3 级以上才看得到。 */
export function historyNote(level: number, unified: boolean): string {
  const join = unified ? level >= 5 ? '加入申请的内容（附言、驳回的原因）只给 5 级看。' : '加入申请的内容只给 5 级看。' : '';
  if (level >= 3) return join;
  return `请假和借调的说明、原因只给 3 级以上看，你看到的是“不在”${join ? `；${join}` : '。'}`;
}

/** 各班还剩几人合成几段：同一个池第二班起不重写池名和“还剩”（“27.03 开发甲组还剩 3 → 2 人”“27.04 4 → 3 人”），最多两班，后面的一句带过。 */
function leftParts(impact: Data | undefined): string[] {
  const trains = (impact?.trains ?? []).map(({ train, pools = [] }: Data) => ({ train,
    pools: pools.filter(({ people: [a, b] }: Data) => a != null && b != null && a !== b) })).filter(({ pools }: Data) => pools.length);
  let last = '';
  const parts: string[] = trains.slice(0, 2).map(({ train, pools }: Data) => {
    const [one] = pools;
    const same = pools.length === 1 && one.pool === last && one.people.every((n: number) => n >= 0);
    last = pools.length === 1 ? one.pool : '';
    return same ? `${train} ${leftChange(one.people[0], one.people[1]).replace(/^还剩 /, '')}` : poolLeftLines([{ train, pools }])[0];
  });
  if (trains.length > 2) parts.push(`另有 ${trains.length - 2} 班的还剩也变了`);
  return parts;
}

const num = (value: number) => String(Math.round(value * 100) / 100);

/** 请假借调的预览（W-31，原型 v11-roster.html 的 lend）：只从所在池扣人、这几个工作日每天少几人、各班还剩；
 *  说明里有“借调”的写借入的组不会多出人力（D-177 ②），说明里写了哪个池就写那个池“还是 N 人”；
 *  已分配给他的承接不转走，个人超载连成一句“3 月 8～19 日他会显示超载 1 人”。pools 是池的列表（认说明里的池名）。 */
export function leavePreview(result: Data, body: Data, pools: Data[] = []) {
  const lines: string[] = [];
  const who = body.person && body.from && body.to ? `${body.person} ${body.from === body.to ? md(body.from) : span(body.from, body.to)}不在，` : '';
  const from = result.deductFrom?.name;
  const away = result.away;
  if (from) {
    const less = away?.workdays ? `：这 ${away.workdays} 个工作日${spaced(from, `每天少 ${num(away.people)} 人`)}` : '';
    const parts = leftParts(result.impact);
    lines.push(`${who}只从${from}扣人${less}。${parts.length ? `${parts.join('，')}。` : ''}`);
  } else lines.push(...previewCapacity(result, { people: false }).map((line) => `${line}。`));
  // 池超载另列（个人超载在最后一句）
  if (from) lines.push(...previewCapacity({ impact: { newOverloads: result.impact?.newOverloads } }, { people: false }).map((line) => `${line}。`));
  const note = String(body.note ?? '');
  if (note.includes('借调')) {
    // 说明里写的池（名字长的先认，“测试二组”不认成“测试”）
    const to = [...pools].sort((a, b) => b.name.length - a.name.length).find((pool) => pool.id !== result.deductFrom?.id && note.includes(pool.name));
    const left = to && (result.impact?.trains ?? []).map((train: Data) => train.pools?.find((one: Data) => one.pool === to.id)?.people?.[0]).find((n: unknown) => typeof n === 'number');
    lines.push(to ? `借入的组不会多出人力：${spaced(to.name, typeof left === 'number' ? `还是 ${num(left)} 人` : '不会因此多人')}。“说明”里写的去向只给人看，不算进${to.name}。` : '借入的组不会多出人力。');
    lines.push(`要让${to?.name ?? '借入的组'}算上他：调池当天改所在池（调池是替代登记借调的做法，不是两样都做）。`);
  }
  const load = loadRows(result.assignments);
  if (load.length) {
    const over: Data[] = (result.assignments ?? []).filter((row: Data) => row.overload);
    const days = [...new Set(over.flatMap((row) => row.days ?? []))].sort() as string[];
    const most = over.length ? Math.max(...over.map((row) => row.overload)) : 0;
    lines.push(`已分配给他的承接不会自动转给别人：${list(load.map((row) => row.what))}还写着他${from ? `，还算在${from}` : ''}`
      + `${most ? `；${dayList(days)}他会显示超载 ${num(most)} 人（请假和已有安排冲突）` : ''}。`);
  }
  return { lines };
}

// ---- 回执（5.23、5.26 节）----

type PersonReceiptArgs = { row: Data; body: Data; pools: Data[]; today: string; preview?: Data; unified: boolean; level?: number; notices?: Data[] };

/** 改人员的回执（整句）：head + tail，没有要紧的数时用。 */
export function personReceipt(args: PersonReceiptArgs): string {
  const { head, tail } = personReceiptParts(args);
  return head + tail;
}

/** 改人员的回执：改了几项每项都写（W-06、W-07）；调池写实际的日子（W-46）；只改了工具角色的照 5.26 节“改工具角色的回执”。
 *  head 是做了什么（待纳入结束了也在这里），页面在它后面接要紧的数；tail 是“已通知{人}；他刷新页面以后……”，放最后
 *  （原型 v11-roster.html 的 adminrc，2026-12-17 架构师补定）。notices 是保存返回的，发给本人的才写“已通知”。 */
export function personReceiptParts({ row, body, pools, today, preview, unified, level, notices = [] }: PersonReceiptArgs): { head: string; tail: string } {
  const name = row.name;
  const poolName = (id?: string | null) => id ? pools.find((pool) => pool.id === id)?.name ?? id : '不占池';
  const items: { key: string; text: string }[] = [];
  const moved = Object.hasOwn(body, 'poolId') && (body.poolId ?? null) !== (row.poolId ?? null);
  const joinFrom = body.joinDate && body.joinDate > today ? body.joinDate : today;
  if (moved) items.push({ key: 'poolId', text: `所在池 ${poolName(row.poolId)} → ${poolName(body.poolId)}，${md(joinFrom)}起` });
  if (Object.hasOwn(body, 'pct') && body.pct !== (row.pct ?? 100)) items.push({ key: 'pct', text: `可投入比例 ${pct(row.pct)} → ${pct(body.pct)}` });
  const diff = preview?.roleDiff;
  const after = diff?.level.after ?? level;
  if (body.roles) {
    const was = list(shownRoles({ roles: row.roles }, unified)) || '没有';
    const levels = after == null ? '' : after === row.level ? `，等级没变（${after} 级）` : `，${row.level} 级 → ${after} 级`;
    items.push({ key: 'roles', text: `工具角色 ${was} → ${list(body.roles) || '清空'}${levels}` });
  }
  for (const key of ['empNo', 'joinDate', 'leaveDate', 'name'] as const) {
    if (!Object.hasOwn(body, key) || (body[key] ?? '') === (row[key] ?? '') || (key === 'joinDate' && moved)) continue;
    const show = (value?: string | null) => !value ? '没填' : key.endsWith('Date') ? md(value) : value;
    items.push({ key, text: `${fieldNames[key]} ${show(row[key])} → ${show(body[key])}` });
  }
  // 结尾按等级变没变分（5.25 节，2026-12-17 架构师补定，原型 v11-roster.html 的 rc、adminrc）；前面有“已通知{人}；”的主语写“他”
  const mine = notices.find((notice) => notice.to?.id === row.id);
  const changed = after != null && after !== row.level;
  const refresh = !body.roles ? '' : spaced(changed || mine ? '他' : name, `刷新页面以后按${changed ? ` ${after} 级` : '新角色'}看。`);
  const tail = mine ? `已通知${name}${refresh ? `；${refresh}` : '。'}` : refresh;
  const ended = mine?.kinds?.includes('intake-done') ? '他的待纳入结束了。' : '';
  const parts = (head: string) => ({ head: head + ended, tail });
  if (!items.length) return parts(`已保存 ${name} 的人员信息。`);
  if (items.length === 1 && items[0].key === 'roles') {
    const notes = [after == null ? '' : after === row.level ? `等级没变（${after} 级）` : `等级 ${row.level} 级 → ${after} 级`,
      ...diff?.leaderOf.length ? [`他还是${list(diff.leaderOf.map((pool: Data) => pool.name))}的组长`] : [],
      ...diff?.home.added.length ? [`首页多了${list(diff.home.added)}`] : [],
      ...diff?.home.removed.length ? [`首页少了${list(diff.home.removed)}`] : [],
      ...diff?.notices.added.length ? [`以后会收到${quoted(diff.notices.added, diff.notes)}的通知`] : [],
      ...diff?.notices.removed.length ? [`以后不再收到${quoted(diff.notices.removed, diff.notes)}的通知`] : []].filter(Boolean);
    const set = body.roles.length ? `已把${spaced(name, '的工具角色改为')}${list(body.roles)}` : `已清空${spaced(name, '的工具角色')}`;
    return parts(`${set}。${notes.length ? notes.join('；') + '。' : ''}`);
  }
  if (items.length === 1 && items[0].key === 'poolId') {
    const from = poolName(row.poolId);
    const to = poolName(body.poolId);
    if (row.poolId && body.poolId) {
      const gap = joinFrom > today ? `，${md(joinFrom)}起算进${to}，${span(today, prevDay(joinFrom))}他不算任何池` : `，算进${to}`;
      return parts(`已把${spaced(name, '调到')}${to}：今天（${md(today)}）起不算${from}${gap}。`);
    }
    return parts(`已把${spaced(name, '调到')}${to}，${md(joinFrom)}起。`);
  }
  return parts(`已保存${spaced(name, '的')} ${items.length} 项改动：${items.map((item) => item.text).join('；')}。`);
}

function prevDay(date: string): string {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

/** 调池以后个人超载的一句：“开发 5 个人超载 1 人：需求 B 的开发（3 月 4、5 日）…还算在开发甲组。” */
export function overloadSentence(name: string, preview: Data | undefined): string {
  const rows = (preview?.move?.assignments ?? []).filter((row: Data) => row.overload);
  if (!rows.length) return '';
  const most = Math.max(...rows.map((row: Data) => row.overload));
  return `${spaced(name, '个人超载')} ${most} 人：${loadRows(rows).map((row) => `${row.what}（${row.days}）`).join('、')}还指定给他，还算在${preview!.move.from?.name}。`;
}

/** 改对应表的回执：“已改对应表：开发组长 4 级 → 3 级。3 个人的等级变了，他们打开着的页面会提示刷新。” */
export function roleLevelReceipt(before: Record<string, number>, after: Record<string, number>, changes: Data[] = []): string {
  // 按对应表（抽屉里）的顺序写，不按接口返回的顺序（R-23）
  const changed = Object.keys(before).filter((role) => role in after && before[role] !== after[role]).map((role) => `${role} ${before[role]} 级 → ${after[role]} 级`);
  return `已改对应表：${list(changed).replaceAll('、', '，') || '没有改动'}。${changes.length ? `${changes.length} 个人的等级变了，他们打开着的页面会提示刷新。` : '没有人的等级变。'}`;
}

// ---- 设置 · 角色和等级（5.27 节）----

/** 角色和等级表：同一级的角色合成一行，“名单里有”列这一级的人（多于 5 人列前 3 人加“等”）。统一账号模式管理员一行写配置给的人。 */
export function levelRows(table: Permissions, unified: boolean, admins: Data[] = []) {
  const byLevel = new Map<number, string[]>();
  for (const role of toolRoles) {
    if (unified && role === '管理员') continue;
    const level = table.roleLevels[role];
    byLevel.set(level, [...byLevel.get(level) ?? [], role]);
  }
  const names = (level: number) => {
    const people = (table.levels[level]?.people ?? []).filter((person) => !person.configAdmin).map((person) => person.name);
    // 一个人都没有的写“名单里还没有”，不留空（同块头的写法，R-29）
    return people.length > 5 ? `${list(people.slice(0, 3))} 等 ${people.length} 人` : list(people) || '名单里还没有';
  };
  const rows = [...byLevel].sort(([a], [b]) => a - b).map(([level, roles]) => ({ roles: list(roles), level, people: names(level) }));
  if (unified) {
    // 只列在册的（有姓名的）；还没登录、不在名单里的配置管理员不列（5.27 节列人规则）
    const named = admins.filter((admin) => admin.name).map((admin) => admin.name);
    rows.push({ roles: '管理员（配置）', level: 5, people: `${named.length ? list(named) + ' · ' : ''}由服务器配置给，找运维改` });
  }
  return rows;
}

/** 表下小字：选人模式只写第一句。 */
export const levelNote = (unified: boolean, threshold?: number | null) => unified
  ? `一个人有几个角色，取最高的那一级。管理员以外的角色最高 4 级。加入看板时，申请 ${threshold} 级以上的角色要管理员批，低于 ${threshold} 级的提交就生效。`
  : '一个人有几个角色，取最高的那一级。';

/** 每级能做什么：等级、名称、角色、能做什么（“自己的：”“别人的：”拆成小标题）；me 那一级标“你”。 */
export function levelCanRows(table: Permissions, unified: boolean, me?: number) {
  return table.levels.map(({ level, name, can }) => {
    const roles = level === 0 ? '没登录、还不在名单里；在名单里但一个生效的角色都没有'
      : list([...toolRoles.filter((role) => table.roleLevels[role] === level && !(unified && role === '管理员')),
        ...level === 5 && unified ? ['管理员（配置）'] : []]);
    const [, tag, rest] = can.match(/^(自己的|别人的)：(.*)$/) ?? [null, '', level === 0 ? can.replace(/^没登录、还不在名单里；在名单里但一个生效的角色都没有。/, '') : can];
    // 5 级的“更正实际开始日、完成日”补一句在哪做（原型 v11-levels.html）
    const text = level === 5 && rest.includes('完成日') && !rest.includes('承接行上') ? rest.replace(/完成日。?$/, '完成日（在需求详情的承接行上）') : rest;
    return { level, name, roles, tag, can: text.endsWith('。') ? text : text + '。', me: level === me };
  });
}

/** 分自己的和别人的：权限表里带本人一档的操作；reachable 为 false 的不列（2.3 节，A-14、A-15 ③）。 */
export function ownOtherRows(table: Permissions) {
  return table.actions.filter((action) => action.own != null && action.reachable).map((action) => action.ownMeans === '不分本人'
    ? { what: action.name, own: `不分自己的，${action.other} 级`, other: '', means: '—' }
    : { what: action.name, own: `${action.own} 级`, other: `${action.other} 级`, means: action.ownMeans });
}

/** 找运维的事（5.27 节）：选人模式没有配置管理员，去掉“，包括谁是配置管理员”。 */
export const opsLine = (accounts: boolean) => `换日历文件；改服务器配置${accounts ? '，包括谁是配置管理员' : ''}；升级和备份。这些都在服务器上做，5 级也不能在网页上改，找运维。`;

// ---- 权限变了（5.27 节，A-21）----

const levelExamples: Record<number, string> = { 3: '接纳、分配、建池', 4: '排队、改发布日、正式导入', 5: '改工具角色、改对应表' };

/** “{人} {时:分} 改了……”的时刻：按北京时间写，不看浏览器所在的时区（R-26）。 */
export const beijingClock = (date: Date) => new Date(date.getTime() + 8 * 3600_000).toISOString().slice(11, 16);

/** 画这一页时的人和现在 GET /session 的人比：等级或工具角色不一样，页顶提示刷新。 */
export function levelChange(drawn: Data | undefined, fresh: Data | undefined, who?: { name?: string; at?: string }) {
  if (!drawn || !fresh || drawn.id !== fresh.id) return undefined;
  const same = drawn.level === fresh.level && changedRoles(drawn.roles ?? [], fresh.roles ?? []) === undefined;
  if (same) return undefined;
  const title = drawn.level === fresh.level ? `你的工具角色变了：${list(drawn.roles) || '没有'} → ${list(fresh.roles) || '没有'}（还是 ${fresh.level} 级）`
    : `你的等级变了：${drawn.level} 级 → ${fresh.level} 级`;
  // 写具体改了什么（5.27 节“{人} {时:分} 改了{对应表或你的工具角色}：……”）：角色没变的是改了对应表，变了的是改了你的工具角色（批加入申请也算这一种）
  const roles = list(fresh.roles) || '没有';
  const what = changedRoles(drawn.roles ?? [], fresh.roles ?? []) === undefined
    ? `改了对应表：${roles}${(fresh.roles ?? []).length > 1 ? '里最高的' : ''}从 ${drawn.level} 级改成 ${fresh.level} 级。`
    : `改了你的工具角色：${list(drawn.roles) || '没有'} → ${roles}。`;
  const by = who?.name ? `${who.name}${who.at ? ' ' + who.at : ''} ${what}` : '';
  const tail = fresh.level < drawn.level
    ? `这一页还是按 ${drawn.level} 级画的；现在再做 ${drawn.level} 级的事${levelExamples[drawn.level] ? `（${levelExamples[drawn.level]}）` : ''}会被拒绝。`
    : `这一页还是按 ${drawn.level} 级画的；刷新以后按 ${fresh.level} 级看。`;
  return { title, sub: by + tail };
}

// ---- 链接 ----

/** 人力页的链接参数：超载通知的链接写 `day`，原来的写 `date`，两个都认，以 `day` 为准（W-19）。 */
export function peopleQuery(search: string) {
  const query = new URLSearchParams(search);
  const value = (key: string) => query.get(key) ?? undefined;
  return { train: value('train'), pool: value('pool'), focus: value('focus'), person: value('person'), date: value('day') ?? value('date') };
}
