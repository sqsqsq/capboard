// 外壳：顶栏、提示条、左侧导航、通知、回执。
import { Component, render } from 'preact';
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { q } from '../../plan/query.ts';
import { say } from '../../plan/say.ts';
import type { Day, Id, Role } from '../../plan/types.ts';
import { door, linkNow, mark, myActs, pastDay, session, version, watch } from '../client.ts';
import { linkText } from '../entry-view.ts';
import { backFromLogin, MeMenu, SceneBtn, Welcome } from '../entry.tsx';
import { Boot, DayPick, LeaveAsk, LinkBar, News, PastBar } from '../link.tsx';
import { Drawer } from './drawer.tsx';
import { Find } from './find.tsx';
import {
  afterRender, cn, cx, fresh, go, href, hrefOf, icon, Logo, onRoute, pages, route, tip, to, toMap, visit, type Kids, type PageDef, type Params,
  type Where
} from './kit.tsx';
import { commonOf, NAV } from './nav.ts';
import { Btn, Empty, Mark, Pop, Receipt } from './parts.tsx';
import { close, drawers, open, receipt, type Slip } from './stack.ts';
import { store } from './store.ts';
import { watchTips } from './tips.ts';

/* ───── 左侧导航 ───── */

function Nav({ roles, cur }: { roles: Role[]; cur: string }) {
  const mine = commonOf(roles);
  const page = cur.split('/')[0], top = page === 'import' ? 'demand' : page, [more, setMore] = useState(false);
  const item = ([k, label, ic]: typeof NAV[number]) => (
    <a key={k} href={'#/' + k} aria-current={top === k ? 'page' : undefined}>{icon(ic)}{label}</a>
  );
  const rest = NAV.filter(([k]) => !mine.has(k)), all = more || rest.some(([k]) => k === top);
  return (<nav class="nav" aria-label="主导航">
      {NAV.filter(([k]) => mine.has(k)).map(item)}
      {rest.length > 0 && (
        <button type="button" class="nav-more" aria-expanded={all} onClick={() => setMore(!all)}>{icon('more')}更多{icon('down', 12)}</button>
      )}
      {all && <div class="nav-sub">{rest.map(item)}</div>}
    </nav>);
}

/* ───── 通知、我的操作 ───── */

interface Notices {
  unread: number;
  rows: { id: string; title: string; text: string; read?: boolean; done?: boolean; when?: string; on?: Day; to?: Where | null }[]
}
const TABS = [['n', '通知'], ['c', '我的操作']] as const;
function Bell() {
  const [tab, setTab] = useState<'n' | 'c'>('n'), n: Notices = q.notices();
  const list = (shut: () => void) => (<>
      {n.rows.length > 0 && (
        <div class="pop-h r">
          <span class="sp">{n.unread ? `${n.unread} 条未读` : '全部已读'}</span>
          {n.unread > 0 && <button type="button" class="go" onClick={() => store.read()}>全部标为已读</button>}
        </div>
      )}
      {!n.rows.length && <div class="empty">暂无通知。与当前身份相关的变化将显示在此处。</div>}
      {n.rows.slice(0, 12).map((r) => (
        <button
          type="button" key={r.id} class={cx('nt', (r.read || r.done) && 'read')}
          onClick={() => {
            shut();
            store.read([r.id]);
            const url = hrefOf(r.to);
            if (url) visit(url);
          }}
        >
          <b>{r.title}</b>
          <span class="mut">{r.text}</span>
          <span class="cap">{r.done && <span class="nt-ok"><Mark t="done" size={12} />已处理</span>}{r.when || (r.on && cn(r.on))}</span>
        </button>
      ))}
    </>);
  return (<Pop
      width="360px"
      button={(p) => (
        <button type="button" class="icon-btn" aria-label={n.unread ? `通知，${n.unread} 条未读` : '通知'} {...p}>
          {icon('bell', 18)}{n.unread > 0 && <span class="count">{n.unread > 9 ? '9+' : n.unread}</span>}
        </button>
      )}
    >
      {(shut) => (
        <>
          <div class="nt-tabs" role="tablist">
            {TABS.map(([k, t]) => <button type="button" key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{t}</button>)}
          </div>
          {tab === 'c' ? <Changes shut={shut} /> : list(shut)}
          <a class="nt-all go" href={tab === 'c' ? '#/notices/mine' : '#/notices'} onClick={shut}>{tab === 'c' ? '查看全部操作' : `查看全部通知${n.rows.length > 12 ? `（${n.rows.length} 条）` : ''}`}{icon('right', 12)}</a>
        </>
      )}
    </Pop>);
}
/** 办的是哪一条。标题里写过的不再写，已经没了的不写 */
const objOf: Record<string, (id: Id) => string | undefined> = {
  demand: (id) => store.state.demands[id]?.name,
  target: (id) => (store.state.targets[id] ? say.target(id) : undefined),
  task: (id) => (store.state.tasks[id] ? say.taskFull(id) : undefined),
  shift: (id) => (store.state.shifts[id] ? say.shift(id) : undefined),
  train: (id) => store.state.trains[id]?.name,
  person: (id) => store.state.people[id]?.name,
  group: (id) => store.state.groups[id]?.name
};
/** 我的操作：打开才去取。取不到写原因 */
const Changes = ({ shut }: { shut: () => void }) => {
  const [l, set] = useState<Awaited<ReturnType<typeof myActs>> | 'wait' | 'fail'>('wait'), v = version();
  useEffect(() => { myActs(10).then(set, () => set('fail')); }, [v]);
  if (l === 'wait') return <div class="empty">正在取得操作记录…</div>;
  if (l === 'fail') return <div class="empty">暂时无法取得操作记录，请稍后重试。</div>;
  if (!l.length) return <div class="empty">暂无操作记录。保存修改后，将在此显示修改内容和时间。</div>;
  return (<>
      {l.map((r) => {
        const { type, id } = r.target, on = say.sp(objOf[type]?.(id) ?? '');
        return (
          <button
            type="button" key={r.seq} class="nt op"
            onClick={() => {
              shut();
              if (toMap[type]) to(type, id);
            }}
          >
            <b>{r.title}</b>
            <span class="cap">{`${cn(r.at.slice(0, 10))} ${r.at.slice(11, 16)}`}{on && !r.title.includes(on) && <span class="cut">{on}</span>}</span>
          </button>
        );
      })}
    </>);
};

door.swapped = fresh;

/* ───── 哪一页画坏了只坏那一页 ───── */

class Guard extends Component<{ at?: string; drawer?: boolean; children: Kids }, { e: unknown }> {
  state = { e: null as unknown };
  componentDidCatch(e: unknown) {
    console.error(e);
    this.setState({ e });
    if (!this.props.drawer) return;
    close();
    receipt({ title: '该操作未能打开，数据没有变化', changes: ['请刷新页面后重试，或从其他入口进入'], tone: 'warn' });
  }
  componentWillReceiveProps(p: { at?: string }) {
    if (p.at !== this.props.at) this.setState({ e: null });
  }
  render() {
    const { e } = this.state;
    if (!e) return this.props.children;
    if (this.props.drawer) return null;
    return (<div class="panel">
        <Empty title="页面显示异常" action={<Btn onClick={() => this.setState({ e: null })}>重试</Btn>}>{e instanceof Error ? e.message : String(e)}</Empty>
      </div>);
  }
}
const Page = ({ def, params }: { def: PageDef; params: Params }) => <>{def.render(params)}</>;

/* ───── 回执 ───── */

const SEE: Record<string, string> = { demand: '需求', target: '需求', task: '任务', shift: '班次', train: '火车', person: '人员', group: '组' };
/** 没有下一步要办的，给个地方看刚办的那一条；已经在那一页的不给 */
const seeIt = (to: Slip['link']): Slip['act'] => (
  to && 'kind' in to && SEE[to.kind] && hrefOf(to)?.split('?')[0] !== href(route().path) ? { label: `查看${SEE[to.kind]}`, to } : null
);
/** 回执上“接着去办”的按钮：页面自己给了 onClick 的照用；核心给的 to 是去处或者一个动作。点了回执就收起 */
const slipAct = ({ act, link }: Slip) => {
  const a = act ?? seeIt(link);
  if (!a || a.onClick || !a.to) return a;
  const { type, payload, page, params, kind, id, ...more } = a.to;
  return {
    label: a.label,
    onClick: () => {
      receipt(null);
      if (type) return open(type, payload || {});
      const [name, p] = page ? [page, params] : toMap[kind!](id!)!;
      go(name, { ...p, ...more });
    }
  };
};
/** 能点的东西，回执压住了就早点缩。行里的链接不算 */
const HITS = '.btn,.dots,select,.in,.seg label,.tts .tg,.tabs a,.scp-b,.tg-x';
/** 盖在标题下面，不推内容。标题没写到右边就放标题右边（页头有按钮的，放在按钮左边），不压下面第一行的按钮 */
const placeSlip = (lane: HTMLElement, page: HTMLElement) => {
  const el = page.querySelector<HTMLElement>('.head'),
    btns = el?.querySelector<HTMLElement>('.head-a'),
    side = btns ? btns.offsetWidth + 16 : 0;
  let up = !!el;
  if (el) {
    const edge = page.getBoundingClientRect().right - 492 - side, t = document.createRange();
    const w = document.createTreeWalker(el.querySelector('.head-t') || el, NodeFilter.SHOW_TEXT);
    while (up && w.nextNode()) {
      t.selectNodeContents(w.currentNode);
      up = t.getBoundingClientRect().right < edge;
    }
  }
  const top = !el ? 0 : up ? el.offsetTop - 8 : el.offsetTop + el.offsetHeight + 6;
  lane.style.top = top + 'px';
  lane.style.setProperty('--up', (el ? top - el.offsetTop + 12 : 0) + 'px');
  lane.style.setProperty('--side', (up ? side : 0) + 'px');
  lane.classList.toggle('up', up);
  const c = lane.querySelector('.rc:not(.small)'), b = c?.getBoundingClientRect();
  if (!c || !b) return;
  lane.toggleAttribute(
    'data-over',
    [...page.querySelectorAll(HITS)].some((x) => {
      const r = x.getBoundingClientRect();
      return !c.contains(x) && r.width > 0 && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
    })
  );
};
const personName = (n: Id | { name: string }): string => (typeof n === 'string' ? say.person(n) : n.name);
/** “你……”开头的在前 */
const steps = (slip: Slip) => (slip.next ?? [])
  .map((n) => (typeof n === 'string' ? n : n.say || n.text))
  .sort((a, b) => +b.startsWith('你') - +a.startsWith('你'));

/* ───── 整个页面 ───── */

const Brand = () => (<a class="brand" href="#/home">
    <Logo />
    产能看板
    {session().instance === '体验' && <span class="tag trial" {...tip('使用演示数据，可以随意修改，不影响正式数据')}>体验实例</span>}
  </a>);
function Shell() {
  const [, tick] = useReducer((n: number, _: void) => n + 1, 0), page = useRef<HTMLDivElement>(null), lane = useRef<HTMLDivElement>(null);
  const path = useRef<string | null>(null), last = useRef('');
  useEffect(() => {
    const off = [store.on(tick), onRoute(tick)];
    return () => off.forEach((f) => f());
  }, []);
  const r = route(), def = pages[r.name], me = store.me(), slip = receipt();
  // 管火车的人的首页顶上写着几班怎样、今天哪几件，盖住哪儿都不行：回执自己占一行，滚下去跟着顶栏
  const bar = r.name === 'home' && !!q.boss();
  const named = typeof def?.title === 'function' ? def.title(r.params) : def?.title;
  const title = named ?? NAV.find(([k]) => k === r.name)?.[1] ?? '页面不存在';
  useLayoutEffect(() => {
    document.title = `${title} · 产能看板`;
    afterRender();
    // 换了一页；或者刚选好身份，点过的那个名字已经不在了
    const moved = path.current != null && path.current !== r.path,
      came = last.current !== me.id && document.activeElement === document.body;
    if (moved || came) page.current?.focus({ preventScroll: true });
    path.current = r.path;
    last.current = me.id;
  });
  useLayoutEffect(() => {
    if (!slip || !lane.current || !page.current) return;
    // 平台连不上时页面上已经有黄条和“再试一次”，不再叠一张
    if (/没连上|无法连接|未能连接|未连接/.test(slip.title) && page.current.querySelector('[data-src=down]')) return void receipt(null);
    if (!bar) placeSlip(lane.current, page.current);
  });
  // 保存以后，点过的那个按钮可能已经不在了：焦点落到回执上，不丢回页首
  useEffect(() => {
    if (!slip) return;
    const t = setTimeout(() => {
      if (document.activeElement === document.body) document.querySelector<HTMLElement>('.rc-wrap')?.focus({ preventScroll: true });
    }, 320);
    return () => clearTimeout(t);
  }, [slip?.key]);
  // 工作台和我的任务都是本人的：没进来的先说怎么进来；看过去时，那一天的名单里也可能没有本人
  const past = !!pastDay(), nobody = !me.id && ['home', 'mine'].includes(r.name);
  const bars = +!!linkText(linkNow(), session(), '') + +past;
  const home = <Btn href="#/home">返回工作台</Btn>;
  return (<div style={{ '--bars': bars }}>
      <a
        class="skip" href="#"
        onClick={(e) => {
          e.preventDefault();
          page.current?.focus();
        }}
      >
        跳到正文
      </a>
      <div class="tops">
        <header class="top"><Brand /><SceneBtn /><Find /><span class="sp" /><DayPick />{me.id && !past && <Bell />}<MeMenu /></header>
        <LinkBar />
        <PastBar />
      </div>
      <div class="shell">
        <Nav roles={me.roles} cur={r.name} />
        <main class="main">
          <div class={cx('page', def?.wide && 'wide')} ref={page} tabIndex={-1} key={`${r.path}|${mark()}`}>
            {slip && (
              <div class={cx('rc-lane', bar && 'bar')} ref={lane} key={slip.key}>
                <div class="rc-wrap" tabIndex={-1}>
                  <Receipt
                    title={slip.title} tone={slip.tone} act={slipAct(slip)} act2={slip.act2 && slipAct({ ...slip, act: slip.act2 })} changes={slip.changes} next={steps(slip)} left={slip.left}
                    notified={slip.notified?.map(personName)} onClose={() => receipt(null)} mini={bar}
                  />
                </div>
              </div>
            )}
            <Guard at={r.path}>
              {nobody && past ? <Empty title="这里显示本人的工作">
                    {`${session().me ? '本人不在这一天的名单中' : '尚未选择身份或登录'}。可以查看需求、版本和团队，或返回今天。`}
                  </Empty>
                : nobody ? <Welcome />
                : def ? <Page def={def} params={r.params} />
                : <Empty title="页面不存在" action={home}>地址可能有误，或该内容已被移除。</Empty>}
            </Guard>
          </div>
        </main>
      </div>
      <News />
      <LeaveAsk />
      {drawers().map((d) => <Guard key={d.key} drawer><Drawer at={d} /></Guard>)}
    </div>);
}
const ready = () => {
  backFromLogin();
  watch();
};
export const start = (el: HTMLElement): void => {
  watchTips();
  render(<Boot ready={ready}>{() => <Shell />}</Boot>, el);
};
