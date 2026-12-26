// 登录、加入、连接、看过去某一天时给人看的话。只判断走到哪一步、说什么，规则在服务端和核心。
import type { Did, Link, Session } from './client.ts';
import type { Apply, Id, Level, Person, Role, State } from '../plan/types.ts';

/** 走到哪一步：in 能用了，pick 选身份，login 去登录，broken 登录服务坏了，join 还没加入，waiting 等批，refused 被驳回 */
export type Stage = 'in' | 'pick' | 'login' | 'broken' | 'join' | 'waiting' | 'refused';
export function stageOf(s: Pick<Session, 'me' | 'account' | 'apply' | 'loginMode' | 'loginError'>): Stage {
  if (s.me) return 'in';
  if (s.loginMode.kind === 'pick-person') return 'pick';
  // 插件认不出人：说清楚坏了，不说成没登录，也不改成选人
  if (s.loginMode.kind === 'broken' || s.loginError) return 'broken';
  if (!s.account) return 'login';
  return s.apply?.status === '待批' ? 'waiting' : s.apply?.status === '已驳回' ? 'refused' : 'join';
}

const md = (day = '') => (day ? `${+day.slice(5, 7)} 月 ${+day.slice(8, 10)} 日` : '');
const and = (list: readonly string[]) => list.join('、');
export const accountText = ({ account }: Pick<Session, 'account'>) => (
  account ? `${account.name ? `${account.name}，` : ''}工号 ${account.empNo}` : ''
);

/** 顶栏身份按钮上的字 */
export const TOP: Record<Exclude<Stage, 'in'>, string> = {
  pick: '选择身份',
  login: '登录',
  broken: '登录暂不可用',
  join: '加入看板',
  waiting: '等待批准',
  refused: '申请未通过'
};

/** 首页和抽屉里的一段：现在是什么情况、下一步做什么 */
export function headOf(stage: Stage, s: Session): { title: string; text: string } {
  const trial = s.instance === '体验';
  switch (stage) {
    case 'pick':
      if (!s.people?.length) return { title: '开始使用：先导入人员', text: '看板中暂无人员。导入后，每个人选择本人姓名即可使用。' };
      return { title: '选择身份，开始使用', text: trial ? '当前为体验实例，使用演示数据。身份可随时切换，用来查看不同角色看到的内容。' : '请选择本人姓名。看板会记住本次选择，每次修改都会记录是谁做的。' };
    case 'login': return { title: '登录后开始使用', text: '使用公司账号登录。不登录也可以查看各页，登录后才能修改。' };
    case 'broken':
      return {
        title: '登录服务暂不可用',
        text: `暂时无法确认当前账号，因此不能修改；各页仍可查看。请${s.loginMode.kind === 'redirect' ? '重新登录，或' : ''}稍后重试，仍无法解决时请联系看板管理员。`
      };
    case 'join': return { title: '还差一步：加入看板', text: '加入后才能修改；多数角色提交后立即生效。' };
    case 'waiting': return { title: '申请已提交，等待批准', text: '批准后会自动进入，不需要重新登录。等待期间可以查看各页。' };
    case 'refused': return { title: '申请未通过', text: '请查看原因，修改后可以重新申请。' };
    default: return { title: '', text: '' };
  }
}

/** 第一次来的人不知道该选哪个：一句话说这个角色在看板上做什么 */
const DOES: Partial<Record<Role, string>> = {
  产品: '提需求，查看预计交付时间',
  SE: '拆分需求，关联 SR、AR',
  开发: '更新自己的开发任务',
  测试: '更新自己的测试任务',
  'SE 组长': '安排 SE，管理需求分工',
  测试组长: '接单、安排测试人员',
  开发组长: '接单、安排开发人员',
  测试经理: '管理测试人力和全量测试',
  开发经理: '管理火车和班次，协调人力',
};
const ORDER = Object.keys(DOES);
/** 能申请的角色：几级、要不要批、是不是已经有了 */
export const roleRows = (roles: readonly { role: Role; level: Level }[], from: number, owned: readonly Role[] = []) => roles
  .map(({ role, level }) => ({ role, level, does: DOES[role] ?? '', ask: level >= from, owned: owned.includes(role) }))
  .sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role));
export const rolesHint = (from: number) => `可以多选。${from} 级及以上需管理员批准，其余提交后立即生效`;

/** 名单里已有同名的人：可能就是本人（名单先导入、人后登录），要管理员认一下 */
export const twin = (state: Pick<State, 'people'>, s: Pick<Session, 'me'>, name: string | undefined) =>
  !s.me && !!name?.trim() && Object.values(state.people).some((p) => p.name === name.trim())
    ? `人员名单中已有“${name.trim()}”。提交后由管理员确认是否为本人，确认前角色暂不生效。`
    : '';

/** 从登录到能用一共几步，现在在哪一步 */
export function steps(stage: 'login' | 'join' | 'waiting', s: Pick<Session, 'account' | 'apply'>): {
  text: string;
  note: string;
  state: 'done' | 'now' | 'next'
}[] {
  const a = s.apply;
  if (stage === 'waiting' && a)
    return [
      { text: '提交申请', note: `${md(a.submittedAt.slice(0, 10))}，申请角色：${and(a.pending)}`, state: 'done' },
      { text: '管理员批准', note: a.sameName ? '名单中已有同名人员，由管理员确认是否为本人' : '等待处理', state: 'now' },
      { text: '开始使用', note: '批准后自动进入', state: 'next' },
    ];
  const login = stage === 'login';
  return [
    { text: '登录公司账号', note: login ? '看板按公司账号记录每次修改是谁做的' : accountText(s), state: login ? 'now' : 'done' },
    { text: '加入看板', note: login ? '首次使用时选择角色和所在的组，已加入的直接进入' : '选择角色和所在的组，约需一分钟', state: login ? 'next' : 'now' },
    { text: '开始使用', note: '工作台会列出需要本人处理的事项', state: 'next' },
  ];
}
/** 找谁批 */
export const approvers = (people: readonly Person[], levelOf: (p: Person) => number): string[] => people
  .filter((p) => p.active && levelOf(p) >= 5)
  .map((p) => p.name);
export const refusal = (a: Apply) => ({
  who: `${a.decidedByName ? `${a.decidedByName}于 ` : ''}${md(a.decidedAt?.slice(0, 10))}驳回`,
  roles: and(a.pending),
  reason: a.reason || '未填写原因'
});

/** 身份菜单：名单里的人能申请别的角色；有等批的，换成那一条和撤回 */
export function menuOf(s: Session): { wait: string; withdraw: boolean; apply: boolean; swap: boolean } {
  const open = s.apply?.status === '待批' ? s.apply : null, unified = s.approveFromLevel != null;
  return {
    wait: open ? `等待批准：${and(open.pending)}，${md(open.submittedAt.slice(0, 10))}提交` : '',
    withdraw: !!open,
    apply: unified && !!s.me && !open && s.level < 5,
    swap: s.instance === '体验' && s.loginMode.kind === 'pick-person'
  };
}

/** 页面顶上的一条：连不上、登录过期、身份换了、版本旧了。最要紧的一条，act 是按钮上的字 */
export function linkText(link: Link, s: Pick<Session, 'loginMode'>, at: string): {
    title: string;
    text: string;
    act: '重试' | '重新登录' | '选择身份' | '刷新页面'
  }
  | null {
  if (link.down) return { title: '暂时无法取得最新数据，正在自动重试。', text: `当前显示的是 ${at} 的数据。`, act: '重试' };
  if (link.lost === 'expired')
    return s.loginMode.kind === 'pick-person'
      ? { title: '身份已失效。', text: '重新选择后才能保存，填写的内容仍保留。', act: '选择身份' }
      : { title: '登录已过期。', text: '重新登录后才能保存，填写的内容仍保留。', act: '重新登录' };
  if (link.lost === 'other') return { title: '身份已在其他页面切换。', text: '刷新后按新的身份显示；尚未保存的内容不会保留。', act: '刷新页面' };
  if (link.old) return { title: '看板已更新。', text: '请先保存正在填写的内容，再刷新页面使用新版本。', act: '刷新页面' };
  return null;
}
/** 正在看过去某一天 */
export const pastText = (day: string, old: boolean) =>
  `正在查看 ${+day.slice(0, 4)} 年 ${md(day)}的数据，只能查看，不能修改。${old ? '这是升级以前的数据，按 2.0.0 的格式显示。' : ''}`;
/** 别人刚做了什么：最近一次写清，更早的只数一下 */
export const newsText = (did: readonly Did[]) => (
  did.length
    ? { text: `${did[0].byName}：${did[0].title}`, more: did.length > 1 ? `另有 ${did.length - 1} 次更新` : '', at: did[0].at.slice(11, 16) }
    : null
);

/** 选人：按组排，没分组的在最后；搜姓名、工号、角色、组 */
export function pickRows(people: readonly (NonNullable<Session['people']>[number] & { empNo?: string })[], search: string): {
  group: string;
  rows: { id: Id; name: string; roles: string }[]
}[] {
  const key = search.trim().toLowerCase().replace(/\s/g, ''), hit = (text: string) => text.toLowerCase().replace(/\s/g, '').includes(key);
  const by = new Map<string, { id: Id; name: string; roles: string }[]>();
  for (const { id, name, roles, group, empNo } of people)
    if (!key || [name, empNo ?? '', group ?? '', ...roles].some(hit))
      by.set(group ?? '', [...by.get(group ?? '') ?? [], { id, name, roles: and(roles) }]);
  return [...by].map(([group, rows]) => ({ group: group || '未分组', rows })).sort((a, b) => +(a.group === '未分组') - +(b.group === '未分组'));
}
