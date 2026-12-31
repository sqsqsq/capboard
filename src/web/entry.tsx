// 登录、加入、身份：首页上没进来的人看到的那一块，右上角的身份菜单，两个抽屉（选身份、加入看板）。
import { useEffect, useRef, useState } from 'preact/hooks';
import { act, levelOf } from '../plan/act.ts';
import { groupsFrom } from '../plan/crew.ts';
import { stateNow } from '../plan/ctx.ts';
import type { Id, Role } from '../plan/types.ts';
import { Failed, guard, join, linkNow, login, session, start, swapScene, troubleOf, withdrawJoin, type Joining, type Outcome } from './client.ts';
import {
  accountText, approvers, headOf, menuOf, pickRows, refusal, roleRows, rolesHint, stageOf, steps, TOP, twin, type Stage
} from './entry-view.ts';
import { Fold } from './pages/fold.tsx';
import { cn, cx, fresh, go, icon } from './ui/kit.tsx';
import { Btn, Empty, Head, Mark, Note, Pop, Search, Select, Tag } from './ui/parts.tsx';
import { door, form, leave, open, receipt, signIn } from './ui/stack.ts';

const said = (o: Outcome) => receipt(o.ok ? o.receipt : { title: o.trouble.title, changes: [o.trouble.text], tone: 'warn' });

/* ───── 去登录 ───── */

const BACK = 'capboard-back';
/** 填着东西的在新页面登录，这一页留着；没有的直接去，回来还在原来那一页 */
export function goLogin(): void {
  const mode = session().loginMode;
  if (mode.kind !== 'redirect') return open('sign.in');
  if (guard.dirty()) return void window.open(mode.url, '_blank');
  sessionStorage.setItem(BACK, location.hash);
  location.assign(mode.url);
}
/** 登录回来，回到去登录以前的那一页。没登上的，服务端在地址里带一句 login=failed：说一声就去掉，刷新时不再说 */
export function backFromLogin(): void {
  const url = new URL(location.href), failed = url.searchParams.get('login') === 'failed';
  url.searchParams.delete('login');
  url.hash ||= sessionStorage.getItem(BACK) ?? '';
  sessionStorage.removeItem(BACK);
  if (url.href !== location.href) history.replaceState(history.state, '', url);
  if (failed && !session().me) receipt({ title: '登录未成功', changes: ['公司账号登录没有完成，请重新登录。仍无法解决时，请联系看板管理员。'], tone: 'warn' });
}

/** 进来以后接着办的那件事：没选身份时点了“提需求”，选完就打开它 */
let then: (() => void) | null = null;
const carryOn = () => {
  const f = then;
  then = null;
  if (f && session().me) f();
};
door.signIn = (next) => {
  then = next ?? null;
  const stage = stageOf(session());
  if (stage === 'login' || linkNow().lost) goLogin();
  else if (stage === 'join' || stage === 'refused') open('apply.submit');
  else open('sign.in');
};

/* ───── 选身份 ───── */

function Picker({ done }: { done?: () => void }) {
  const s = session(), people = s.people ?? [], trial = s.instance === '体验';
  const [search, setSearch] = useState(''), [who, setWho] = useState<{ id: Id; name: string } | null>(null);
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState('');
  const enter = async (id: Id) => {
    setBusy(true);
    setWrong('');
    try {
      await login(id);
      done?.();
      carryOn();
    } catch (error) {
      const t = troubleOf(error);
      setWrong(t.code === 'down' ? '无法连接看板服务，请稍后重试。' : `${t.title}：${t.text}`);
    } finally {
      setBusy(false);
    }
  };
  if (!people.length)
    return (
      <Empty title="下载模板，填写后导入" action={<><Btn pri href="#/settings/files">导入人员</Btn> <a class="btn" href="api/v2/template" download>下载模板</a></>}>
        导入人员不需要选择身份；组、火车和班次也可以一起填写。
      </Empty>
    );
  const groups = pickRows(people.map((p) => ({ ...p, empNo: stateNow().people[p.id]?.empNo })), search);
  // 体验实例随便换，点了就进；正式的选了不能自己改，再确认一次
  const pick = (p: { id: Id; name: string }) => (p.id === s.me || (trial && !guard.dirty()) ? enter(p.id) : setWho(p));
  return (<div class="en-pick">
      {people.length > 12 && <Search value={search} onChange={setSearch} placeholder="搜索姓名、工号、角色或组" />}
      <div class="en-who">
        {groups.map((g) => (
          <section key={g.group}>
            <h3>{g.group}</h3>
            {g.rows.map((p) => (
              <button
                type="button" key={p.id} class="en-p" aria-pressed={who ? who.id === p.id : p.id === s.me} disabled={busy}
                onClick={() => pick(p)}
              >
                <i class="face">{face(p.name)}</i><b class="cut">{p.name}</b><span class="cap cut">{p.roles || '暂无角色'}</span>
              </button>
            ))}
          </section>
        ))}
        {!groups.length && (
          <p class="mut">{`未找到“${search.trim()}”。可以换个姓名、工号、角色或组名再试；名单中没有本人时，请联系看板管理员添加。`}</p>
        )}
      </div>
      {wrong && <Note tone="bad">{wrong}</Note>}
      {who && (
        <div class="en-ok" role="status">
          <span class="sp">
            {guard.dirty() && who.id !== s.me
              ? `未保存的内容不会带到“${who.name}”的身份下，确认进入？`
              : `确认以“${who.name}”的身份进入？选择后不能自行更改。`}
          </span>
          <Btn quiet onClick={() => setWho(null)}>重新选择</Btn>
          <Btn pri autoFocus onClick={() => { if (!busy) enter(who.id); }}>{busy ? '正在进入…' : '确认进入'}</Btn>
        </div>
      )}
    </div>);
}

/* ───── 各种情况下的那一段 ───── */

function Withdraw() {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    const o = await withdrawJoin();
    setBusy(false);
    said(o);
  };
  return <Btn onClick={go}>{busy ? '正在撤回…' : '撤回申请'}</Btn>;
}
function Again({ pri }: { pri?: boolean }) {
  const [text, set] = useState('重试');
  const go = async () => {
    set('正在重试…');
    await start().catch(() => undefined);
    set('重试');
  };
  return <Btn pri={pri} icon="refresh" onClick={go}>{text}</Btn>;
}
const MARK = { done: 'done', now: 'p0', next: 'open' };
function Step({ stage, done }: { stage: Stage; done?: () => void }) {
  const s = session();
  if (stage === 'in' || stage === 'pick') return <Picker done={done} />;
  // 插件认不出人，多半是登录信息过期或者坏了：重新登录一次就好，所以有登录地址就给
  if (stage === 'broken')
    return s.loginMode.kind === 'redirect' ? <div class="r"><Btn pri onClick={goLogin}>重新登录</Btn><Again /></div> : <Again pri />;
  if (stage === 'refused') {
    const r = refusal(s.apply!);
    return (<>
        <dl class="en-kv"><dt>驳回原因</dt><dd>{r.reason}</dd><dt>申请角色</dt><dd>{r.roles}</dd><dt>处理情况</dt><dd>{r.who}</dd></dl>
        <Btn pri onClick={() => open('apply.submit')}>重新申请</Btn>
      </>);
  }
  const who = approvers(Object.values(stateNow().people), levelOf);
  const button = stage === 'login' ? <Btn pri onClick={goLogin}>登录</Btn>
    : stage === 'join' ? <Btn pri onClick={() => open('apply.submit')}>加入看板</Btn>
    : null;
  return (<>
      <ol class="en-steps">
        {steps(stage, s).map((x) => (
          <li key={x.text} class={x.state} aria-current={x.state === 'now' ? 'step' : undefined}>
            <Mark t={MARK[x.state]} /><b>{x.text}</b><span class="mut">{x.note}</span>{x.state === 'now' && button}
          </li>
        ))}
      </ol>
      {stage === 'waiting' && who.length > 0 && <p class="mut">{`可以联系：${who.join('、')}`}</p>}
      {stage === 'waiting' && <Withdraw />}
    </>);
}

const LOOK = [
  ['demand', '需求', '每条需求的进度、排期和预计交付时间'],
  ['version', '版本', '各列火车的班次、封版日和发布日'],
  ['team', '团队', '各组的人力和当前安排'],
] as const;
/** 首页：没选身份、没登录、没加入的人看到的 */
export function Welcome() {
  const s = session(), stage = stageOf(s), head = headOf(stage, s);
  return (<>
      <Head say={head.title} sub={head.text} actions={stage === 'pick' && session().scenes && <SceneBtn />} />
      <div class="en">
        <section class={cx('panel pad en-main', stage === 'pick' && 'list')}><Step stage={stage} /></section>
        <section class="panel pad en-look">
          <h2>可以先查看</h2>
          {LOOK.map(([page, name, text]) => (
            <a key={page} href={'#/' + page}>{icon(page)}<span><b>{name}</b><span class="cap">{text}</span></span>{icon('right', 12)}</a>
          ))}
        </section>
      </div>
    </>);
}

form('sign.in', {
  // 没选就关了，原来要办的那件事也不接着办：不然过后在首页选了人，它会突然弹出来
  left: () => { then = null; },
  look: () => {
    const s = session(), stage = stageOf(s), { title, text: note } = headOf(stage, s);
    return stage !== 'in' ? { title, note }
      : linkNow().lost ? { title: '重新选择身份', note: '选择本人后可以继续，填写的内容仍保留' }
      : { title: '切换身份', note: '各身份共用同一份数据' };
  },
  body: (_f, _v, { shut }) => <Step stage={stageOf(session())} done={shut} />,
});

/* ───── 切换演示场景 ───── */

export const SceneBtn = () => (session().scenes
  ? <Btn sm icon="swap" onClick={() => leave(() => open('scene.pick'))}>切换演示场景</Btn>
  : null);
type Scene = NonNullable<ReturnType<typeof session>['scenes']>[number];
function Scenes({ shut }: { shut: () => void }) {
  const { scenes = [], scene } = session(), [to, setTo] = useState<Scene | null>(null), [busy, setBusy] = useState(false), [wrong, setWrong] = useState('');
  // 选好了接着就是确认，键盘不用再走完整张单子
  const ask = useRef<HTMLDivElement>(null);
  useEffect(() => { ask.current?.querySelector<HTMLElement>('.btn.pri')?.focus({ preventScroll: true }); }, [to]);
  const swap = async () => {
    if (!to || busy) return;
    setBusy(true);
    setWrong('');
    try {
      await swapScene(to.id);
      shut();
      go('home');
      fresh();
      receipt({ title: `已切换到“${to.name}”。今天是 ${cn(stateNow().today)}，身份：${stateNow().people[session().me!].name}` });
    } catch (error) {
      const t = troubleOf(error);
      setWrong(t.code === 'down' ? '无法连接看板服务，请稍后查看是否已切换。'
        : error instanceof Failed && error.code === 'DATA_CHANGED' ? '没有切换：刚才已有人切换了演示场景。请重新打开后再选。'
        : error instanceof Failed ? error.message : t.text);
      setBusy(false);
    }
  };
  const list = (rows: Scene[]) => (<div class="scenes">
      {rows.map((x) => (
        <button type="button" key={x.id} class="en-p" aria-pressed={to?.id === x.id} disabled={busy} onClick={() => setTo(x)}>
          <span class="r"><b>{x.name}</b>{x.id === scene && <Tag>当前</Tag>}</span><span class="cap">{x.note}</span>
        </button>
      ))}
    </div>);
  const first = scenes[0]?.group, rest = scenes.filter((x) => x.group !== first), other = rest.find((x) => x.id === scene);
  return (<div class="en-pick">
      <h3>{first}</h3>
      {list(scenes.filter((x) => x.group === first))}
      {rest.length > 0 && <Fold label={`其他场景（${rest.length} 个${other ? `，当前为“${other.name}”` : ''}）`} open={false}>{list(rest)}</Fold>}
      {wrong && <Note tone="bad">{wrong}</Note>}
      {to && (
        <div class="en-ok" role="status" ref={ask}>
          <span class="sp">
            {`${to.id === scene ? '重新开始' : '切换到'}“${to.name}”？会替换整份演示数据，所有打开这个实例的人都会一起切换。切换前先自动备份。`}
          </span>
          <Btn quiet onClick={() => setTo(null)}>取消</Btn>
          <Btn pri onClick={swap}>{busy ? '正在切换…' : '确认切换'}</Btn>
        </div>
      )}
    </div>);
}
form('scene.pick', {
  look: () => ({ title: '切换演示场景', note: '今天的日期和当前身份会跟着场景一起切换' }),
  body: (_f, _v, { shut }) => <Scenes shut={shut} />,
});

/* ───── 加入看板、申请角色 ───── */

type JoinVals = Joining & { name: string };
const full = (v: JoinVals) => {
  const s = session(), { empNo, name } = s.account!;
  return {
    empNo,
    name: name ?? v.name,
    nameTyped: !name,
    roles: v.roles,
    groupId: v.groupId,
    reason: v.reason,
    approveFrom: s.approveFromLevel
  };
};
form<JoinVals>('apply.submit', {
  // 这件事不走 act：账号由服务端认，存的地址也不一样
  own: {
    can: () => ({ ok: !!session().account, reason: '请先登录' }),
    name: () => (session().me ? '申请角色' : '加入看板'),
    form: () => {
      const s = session(), last = s.apply?.status === '已驳回' ? s.apply : null;
      return {
        title: s.me ? '申请角色' : '加入看板',
        note: s.me ? '新角色会加在现有角色上' : accountText(s),
        now: last ? [`上次申请未通过：${last.reason || '未填写原因'}`] : [],
        vals: { name: '', roles: last?.pending ?? [], groupId: last?.pool ?? null, reason: '' },
        opts: {}
      };
    },
    preview: (_type, v) => act.preview('apply.submit', full(v as JoinVals)),
    commit: (_type, v) => {
      const { name, ...rest } = v as JoinVals;
      return join({ ...rest, name: name || undefined });
    },
  },
  // 还在等批的，页面标题已经写了，不再出一张回执
  after: () => {
    if (!session().me) receipt(null);
    carryOn();
  },
  submit: '提交',
  told: '提交后通知',
  heading: '提交后的结果',
  wait: '选择角色后，将在此显示哪些角色立即生效、哪些需要批准。',
  body: (f, v, { set }) => {
    const s = session(), state = stateNow(), me = s.me ? state.people[s.me] : null, from = s.approveFromLevel ?? 6, known = s.account?.name;
    const every = Object.entries(state.roleLevels).map(([role, level]) => ({ role: role as Role, level })).filter((r) => r.role !== '管理员');
    const rows = roleRows(s.join?.roles ?? every, from, me?.roles), same = twin(state, s, known ?? v.name);
    const flip = (role: Role) => set({ roles: v.roles.includes(role) ? v.roles.filter((x) => x !== role) : [...v.roles, role] });
    const role = (r: typeof rows[number]) => (<label key={r.role} class={cx('opt en-r', r.owned && 'off')}>
        <input type="checkbox" class="ck" checked={r.owned || v.roles.includes(r.role)} disabled={r.owned} onChange={() => flip(r.role)} />
        <b>{r.role}</b><span class="mut">{r.does}</span><span class="cap">{r.owned ? '已有' : r.ask ? '需批准' : '立即生效'}</span>
      </label>);
    const groups = [{ v: 'none', label: '不确定，加入后再安排' }, ...(s.join?.groups ?? []).map((g) => ({ v: g.id, label: g.name }))];
    return (<>
        {!known && !me && f('name', { label: '姓名', hint: '公司账号未提供姓名，请填写真实姓名', autocomplete: 'name' })}
        {same && <Note tone="warn">{same}</Note>}
        {f('roles', {
          label: '角色',
          note: rolesHint(from),
          render: ({ id }) => <div class="en-roles" role="group" aria-label="角色" id={id}>{rows.map(role)}</div>
        })}
        {!me && f('groupId', {
          label: '所在的组',
          hint: v.groupId && '由该组组长确认后正式进组',
          render: ({ id }) => (
            <Select id={id} value={v.groupId ?? 'none'} onChange={(x) => set({ groupId: x === 'none' ? null : x })} options={groups} />
          )
        })}
        {f('reason', { kind: 'area', label: '附言', note: '选填，处理申请的人可见', placeholder: '例如：本月起负责测试一组' })}
      </>);
  },
});

/* ───── 右上角 ───── */

const face = (name: string) => (name.match(/[甲乙丙丁戊]$|\d+$/) || [name.slice(-1)])[0];
export function MeMenu() {
  const s = session(), stage = stageOf(s);
  if (stage !== 'in')
    return <Btn sm pri={stage === 'pick' || stage === 'login' || stage === 'join'} onClick={() => signIn()}>{TOP[stage]}</Btn>;
  const { people, groups, today } = stateNow(), me = people[s.me!], m = menuOf(s), roles = me.roles.join('、') || '暂无角色';
  const facts = [roles, `${s.level} 级`, groupsFrom(me, today).map((g) => groups[g].name).join('、')].filter(Boolean).join(' · ');
  const item = (name: string, ic: string, go: () => void) => (
    <button type="button" class="mi one" onClick={go}>{icon(ic, 14)}<span>{name}</span></button>
  );
  return (<Pop
      width="260px"
      button={(p) => (
        <button type="button" class="me" aria-label={`当前身份：${me.name}`} {...p}>
          <span class="face">{face(me.name)}</span><span class="me-t"><b>{me.name}</b><span>{roles}</span></span>{icon('down', 12)}
        </button>
      )}
    >
      {(shut) => {
        const then = (f: () => void) => () => {
          shut();
          f();
        };
        return (
          <>
            <div class="en-me"><b>{me.name}</b><span class="cap">{facts}</span>{m.wait && <span class="cap">{m.wait}</span>}</div>
            <a class="mi one" href="#/mine" onClick={shut}>{icon('mine', 14)}<span>我的任务</span></a>
            {m.withdraw && item('撤回申请', 'x', then(() => { withdrawJoin().then(said); }))}
            {m.apply && item('申请角色', 'plus', then(() => open('apply.submit')))}
            {m.swap && item('切换身份', 'swap', then(() => leave(() => open('sign.in'))))}
            <a class="mi one" href="#/settings/roles?see=levels" onClick={shut}>{icon('lock', 14)}<span>权限等级说明</span></a>
          </>
        );
      }}
    </Pop>);
}
