// 统一账号模式网页上的字（5.10、5.11、5.12、5.22 节，D-166）。只拼字，不算规则：规则在服务端。
type Data = Record<string, any>;

const md = (value?: string) => value ? `${Number(value.slice(5, 7))} 月 ${Number(value.slice(8, 10))} 日` : '';
const list = (roles: readonly string[]) => roles.join('、');
/** 名字以字母或数字结尾的，后面接汉字时空一格（同 v2-view 的 spaced）。 */
const spaced = (name: string) => /[A-Za-z0-9]$/.test(name) ? name + ' ' : name;

/** 统一账号模式：GET /session 带了门槛。 */
export const unified = (session?: Data) => session?.approveFromLevel != null;

/** 没身份时点写操作去哪（D-85）：统一账号模式没登录的跳登录（login），登录了还没加入的开加入框（join）；选人模式开选身份框（pick）。 */
export const signInStep = (session?: Data): 'login' | 'join' | 'pick' => session?.loginMode?.kind !== 'redirect' ? 'pick'
  : unified(session) && session!.account && !session!.person ? 'join' : 'login';

/** 顶栏身份按钮的字：没登录“登录”；不在名单里“{姓名} · 还没加入”；在名单里写姓名。 */
export function topLabel(session: Data): string {
  if (!session.account) return '登录';
  if (!session.person) return `${session.account.name ?? session.account.empNo} · 还没加入`;
  // 姓名后带等级（5.27 节“显示等级”，原型顶栏“管理员甲 · 5 级”）
  return `${session.person.name} · ${session.level ?? session.person.level ?? 0} 级`;
}

/** 身份菜单第一行，如“开发经理乙 · 开发经理 · 4 级”；没有工具角色的省掉中间一段。 */
export const identityLine = (person: Data) => [person.name, list(person.roles), `${person.level} 级`].filter(Boolean).join(' · ');

/** 身份菜单里待批的一行，如“待批：开发组长 · 3 月 4 日提交”。 */
export const pendingLine = (request: Data) => `等批：${list(request.pending)} · ${md(request.submittedAt)}提交`;

/** 身份菜单的项：申请角色（5 级没有），有待批的换成待批一行和撤回。 */
export function menuItems(session: Data): { pending?: string; apply: boolean; withdraw: boolean; join: boolean } {
  const open = session.request?.status === '待批' ? session.request : undefined;
  if (!session.person) return { pending: open && pendingLine(open), apply: false, withdraw: !!open, join: !open };
  return { pending: open && pendingLine(open), apply: !open && session.level < 5, withdraw: !!open, join: false };
}

export const joinIntro = (threshold: number) => `选你在团队里的角色。${threshold} 级以上的要管理员批，其余提交就生效。`;
export const sameNameLine = (name: string) => `名单里已有一位${name}。提交以后由管理员确认是不是你，确认前什么都不生效。`;

/** 加入看板框、申请角色框的九个角色（去掉管理员）：等级、要不要批、是否已有。 */
export function joinRoleRows(levels: Record<string, number>, threshold: number, owned: readonly string[] = []) {
  return Object.entries(levels).filter(([role]) => role !== '管理员')
    .map(([role, level]) => ({ role, level, approval: level >= threshold, owned: owned.includes(role) }));
}

/** 加入、申请角色的回执（5.12 节）。apply 是申请角色（已在名单里）。 */
export function joinReceipt(result: Data, levels: Record<string, number>, apply = false): string {
  if (result.sameName) return '已提交，等管理员确认。';
  const pending = result.pending.length ? `${list(result.pending)}等管理员批，批了会通知你。` : '';
  if (!result.granted.length) return `已提交：${pending}`;
  return `${apply ? '已加上' : '已加入看板'}：${result.granted.map((role: string) => `${role}（${levels[role]} 级）`).join('、')}。${pending}`;
}

export const withdrawReceipt = (pending: readonly string[]) => `已撤回申请：${list(pending)}。`;

/** 首页“加入看板”一块（5.11 节）：登录了、不在名单里的人。sameName 是名单里有没有同名的人。 */
export function homeJoin(session: Data, sameName: boolean): { text: string; lines: string[]; amber?: string; join: boolean } {
  const request = session.request;
  if (request?.status === '待批') {
    return { text: `你申请的${list(request.pending)}等管理员批（${md(request.submittedAt)}提交）`, join: false,
      lines: request.sameName ? ['等管理员确认'] : [] };
  }
  return { text: '你还没加入看板。加入以后才能提需求、点开始和完成；看各页不用加入。', join: true,
    lines: request?.status === '已驳回' ? [`上次的申请被驳回：${request.reason ?? ''}`] : [],
    amber: sameName ? sameNameLine(session.account?.name ?? '') : undefined };
}

/** 首页“要你处理的”里管理员的加入申请一行（5.11 节）；没有待批的不出。
 *  只有一条时带上 request：“审批”直接打开设置页同一个审批抽屉（5.23 节入口表，R-12）；几条时链到设置页那一块。 */
export function joinTodo(requests: Data[], levels: Record<string, number> = {}): { key: string; title: string; sub?: string; label: string; href: string; request?: Data } | undefined {
  if (!requests.length) return;
  const line = (row: Data) => row.sameAs ? `${row.name}：重名，等你确认` : `${row.name}：${list(row.pending)}`;
  const one = requests[0];
  // 按钮写“审批”（5.22、5.24 节，原型 v11-init.html 的 S3）
  const base = { key: 'join', label: '审批', href: '#settings/levels?focus=join' };
  if (requests.length === 1) {
    // 第二行：“开发组长是 4 级，要你批 · 12 月 17 日提交 · 附言：……”；部分生效的先写已生效的
    const need = one.pending.map((role: string) => levels[role] != null ? `${role}是 ${levels[role]} 级` : role).join('、');
    const sub = [`${one.granted?.length ? `${list(one.granted)}已生效；` : ''}${need}，要你批`, ...one.submittedAt ? [`${md(one.submittedAt)}提交`] : [],
      ...one.note ? [`附言：${one.note}`] : []].join(' · ');
    return { ...base, title: `${spaced(one.name)}申请${one.listed ? '角色' : '加入'}：${list(one.pending)}`, sub: one.sameAs ? `${line(one)} · ${sub}` : sub, request: one };
  }
  return { ...base, title: `${requests.length} 条加入申请等你批`, sub: requests.slice(0, 5).map(line).join('；') };
}

/** 设置页“待批的申请”一行（5.22 节）。 */
export function pendingRow(row: Data, levels: Record<string, number>) {
  return {
    title: `${row.name} · ${row.empNo}`,
    sub: `申请 ${row.pending.map((role: string) => `${role}（${levels[role]} 级）`).join('、')}· ${md(row.submittedAt)}提交`,
    granted: row.granted.length ? `${list(row.granted)}已生效` : undefined,
    note: row.note ?? undefined,
    sameName: !!row.sameAs,
  };
}

/** “看已处理的”一行：申请人、申请的角色、谁批的或驳回的（提交就全部生效的写“马上生效”）、什么时候、原因；附言单起一行。 */
export function doneRow(row: Data) {
  const verb = row.status === '已批' ? '批' : row.status === '已驳回' ? '驳回' : '撤回';
  const who = row.status === '已撤回' ? row.name : row.decidedByName ?? '';
  const state = row.status === '已批' && !row.decidedBy ? '马上生效' : `${row.status}${who ? `（${who}${verb}）` : ''}`;
  return {
    title: `${row.name} · ${row.empNo} · ${list(row.roles ?? [...row.granted, ...row.pending])}`,
    sub: [state, md(row.decidedAt ?? row.submittedAt), row.reason].filter(Boolean).join(' · ').replace(/） · /g, '）· '),
    note: row.note ? `附言：${row.note}` : undefined,
  };
}

/** 重名的抽屉里“认成名单里的{姓名}”：那人有工号的不能选；姓名是本人填的多一行提醒（5.22 节）。 */
export function sameChoice(sameAs: Data, nameTyped = false) {
  return { label: `认成名单里的${sameAs.name}`, disabled: !!sameAs.empNo, hint: sameAs.empNo ? `他已有工号 ${sameAs.empNo}` : undefined,
    head: `名单里已有${sameAs.name}（${sameAs.empNo ? `工号 ${sameAs.empNo}` : '没填工号'}）`,
    ...(nameTyped ? { typed: '姓名是本人填的（公司账号没给），请先核实' } : {}) };
}

/** 设置页角色和等级的“管理员”一行（5.22 节）：admins 里在名单里的写“姓名（工号）”，还没登录过的写工号。 */
export const adminsLine = (admins: Data[]) => admins.map((admin) => admin.name ? `${admin.name}（${admin.empNo}）` : admin.empNo).join('、');

/** 人力 · 名单抽屉（5.8 节）：统一账号模式下不到 5 级工号只读；工具角色里没有“管理员”；admins 里的人标“管理员（配置）”。 */
export function rosterFields({ session, level, person, admins }: { session?: Data; level: number; person?: Data; admins: readonly string[] }) {
  const accounts = unified(session);
  const isAdmin = accounts && !!person?.empNo && admins.includes(person.empNo);
  const roles = (person?.roles ?? []).filter((role: string) => !accounts || role !== '管理员');
  return {
    empNoReadOnly: accounts && !!person && level < 5,
    rolesEditable: level === 5,
    roles: list(roles),
    adminTag: isAdmin ? { text: '管理员（配置）', help: '由配置 admins 给' } : undefined,
  };
}

/** 名单抽屉的工具角色一格：和打开时显示的一样（按“、”拆开、去掉空项，不看顺序）不提交；改了交改后的，清空交空数组（5.8 节，D-168 ②）。 */
export function rosterRoles(text: string, shown: string): string[] | undefined {
  const split = (value: string) => value.split('、').map((role) => role.trim()).filter(Boolean);
  const [now, was] = [split(text), split(shown)];
  return new Set(now).size === new Set(was).size && now.every((role) => was.includes(role)) ? undefined : now;
}

/** 批、驳回加入申请的回执（5.12 节）。 */
export function decisionReceipt(row: Data, action: 'approve' | 'reject', result: Data = {}, resolution?: { personId?: string; name?: string }, personName?: string): string {
  // 名字夹在汉字中间按 W-75 空格（原型 v11-join.html“已批新同事丁的申请”）；批了的末尾写按几级看（5.27 节回执，R-30）
  const name = around(row.name);
  if (action === 'reject') return `已驳回${name}的申请，${spaced(row.name)}会收到通知。`;
  const who = resolution?.personId ? personName ?? row.name : resolution?.name ?? row.name;
  const tail = resolution?.personId ? `已把工号 ${row.empNo} 补给${around(who)}。`.replace(' 。', '。') : resolution?.name ? `已用“${resolution.name}”加入。` : '';
  return `已批${name}的申请：${list(row.pending)}，${spaced(who)}现在是 ${result.level} 级。${tail}他刷新页面以后按 ${result.level} 级看。`;
}

// ---- 1.1.0 加入时选组、审批抽屉（5.25 节，D-176，原型 v11-join.html）----

export const UNKNOWN_POOL = '不知道';
export const poolPickHint = '由能办理的人把你分到这个组。可投入比例、从哪天起算由他定，默认 100%、他办理那天起。';

/** 加入框“我在哪个组”的选项：现有的池（待确认池不列），最后“不知道”。还不在名单里的人才有这一项。 */
export function poolPicks(pools: Data[] = []): { id: string; name: string }[] {
  return [...pools.filter((pool) => !pool.pending).map((pool) => ({ id: pool.id, name: pool.name })), { id: '', name: UNKNOWN_POOL }];
}

export const approveLead = '批是整条批；要少给，驳回让他重新申请。';

/** 审批抽屉“他选的组”：池名；没选的写“不知道”。 */
export const chosenPool = (row: Data, pools: Data[] = []) => row.pool ? pools.find((pool) => pool.id === row.pool)?.name ?? row.pool : UNKNOWN_POOL;

/** 加入看板框各格下面的提示（原型 v11-join.html）。 */
export const joinHints = { account: '取公司账号', note: '只有管理员看得到。', notePlaceholder: '可以空着' };

/**
 * 加入看板框、申请角色框的“提交以后”（原型 v11-join.html）：哪些角色马上生效、哪些等批；加入的还写先不占池、待纳入给谁。
 * preview 是 POST /join?preview=true 的结果（granted、pending、notices），还没取到时按门槛先写。same 是名单里有同名的人。
 */
export function joinAfterLines({ roles, levels, threshold, apply, same, pool, pools = [], preview }:
  { roles: string[]; levels: Record<string, number>; threshold: number; apply: boolean; same: boolean; pool?: string; pools?: Data[]; preview?: Data }): string[] {
  if (!roles.length) return [];
  if (same) return ['整条等管理员确认是不是你，确认前什么都不生效。'];
  const granted: string[] = preview?.granted ?? roles.filter((role) => (levels[role] ?? 0) < threshold);
  const pending: string[] = preview?.pending ?? roles.filter((role) => !granted.includes(role));
  const named = (rows: string[]) => list(rows.map((role) => levels[role] != null ? `${role}（${levels[role]} 级）` : role));
  const lines: string[] = [];
  if (granted.length) lines.push(`${named(granted)}马上生效。`);
  if (pending.length) lines.push(`${named(pending)}等管理员批，批了会通知你${granted.length ? '；等批期间按已生效的角色算' : ''}。`);
  if (apply || !granted.length) return lines;
  // 待纳入给谁：预览的 intake，找到的那一档办理人（5.25、7.21 节）；预览没到时只写第一句
  const intake: Data | undefined = preview?.intake;
  const names: string[] = (intake?.handlers ?? []).map((row: Data) => row.name);
  const chosen = pool ? pools.find((row) => row.id === pool) : undefined;
  const who = intake?.tier === 1 ? `${chosen?.name ?? ''}的组长${around(names[0])}会收到，由他把你分到组里；名单里能办理分组的人也都看得到。`
    : intake?.tier === 2 ? `管理员以外能办理分组的${names.length > 3 ? ` ${names.length} 个人会收到（${list(names.slice(0, 3))} 等）` : `${around(list(names))}会收到`}，${names.length > 1 ? '谁先办都行' : '由他把你分到组里'}。`
      : intake?.tier === 3 ? `现在只有管理员能办理分组：${spaced(list(names))}会收到，${names.length > 1 ? '谁先办都行' : '由他把你分到组里'}。`
        : intake ? noHandler : '';
  lines.push(`你暂时还没分组，不算进组里人手。${who}`);
  return lines;
}

/** 一个能办理的人都没有（5.25 节新人首页的兜底）。 */
const noHandler = '还没有能办理的人；管理员登录以后会看到。';
/** 夹在汉字中间的名字：以字母、数字开头或结尾的，那一边空一格（W-75，同 wording.ts 的 spaced）。 */
const around = (name: string) => `${/^[A-Za-z0-9]/.test(name) ? ' ' : ''}${spaced(name)}`;

/** 审批抽屉“批了以后”的“首页和通知给谁”：找到的那一档（7.21 节）。 */
function approveWhom(intake: Data): string {
  const names: string[] = (intake.handlers ?? []).map((row: Data) => row.name);
  if (intake.tier === 2) return `首页和通知给管理员以外能办理的${names.length > 3 ? ` ${names.length} 个人（${list(names.slice(0, 3))} 等）` : around(list(names)).trimEnd()}`;
  if (intake.tier === 3) return `现在只有管理员能办理分组，首页和通知给${around(list(names)).trimEnd()}`;
  return names.length ? `首页和通知给${around(list(names)).trimEnd()}` : noHandler.slice(0, -1);
}

/** 审批抽屉“批了以后”（5.25 节）：会不会产生待纳入、首页和通知给谁；其余通知一人一行。preview 是批的预览（POST /join/{id}/approve?preview=true）。 */
export function approveAfter(row: Data, preview: Data | undefined, pools: Data[] = []): string[] {
  const notices: Data[] = preview?.notices ?? [];
  // 预览的通知一人一条，几种合在 kinds 里（5.10 节）
  const isIntake = (notice: Data) => (notice.kinds ?? [notice.kind]).includes('intake');
  const intake: Data | undefined = preview?.intake;
  const lines: string[] = [];
  if (intake) lines.push(row.pool ? `他新加入，还没分组。他选了${chosenPool(row, pools)}：${approveWhom(intake)}。`
    : `他新加入，还没分组。他选了“${UNKNOWN_POOL}”：名单里能办理分组的人都看得到；${approveWhom(intake)}。`);
  else if (row.granted?.length) lines.push(`他加入时${list(row.granted)}就生效了，已有一条分组待办。批了以后还是那一条。`);
  for (const notice of notices.filter((one) => !isIntake(one))) lines.push(`${spaced(notice.to?.name ?? '')}会收到通知“${notice.title}”。`);
  return lines;
}
