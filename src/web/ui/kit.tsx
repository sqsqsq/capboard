// 界面的底：写到页面上的字、日期、图标、路由（返回时还在原处）、记得住的状态。
import { Fragment, options, type ComponentChildren, type VNode } from 'preact';
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { hrefTo, pages as links } from '../../plan/link.ts';
import { say } from '../../plan/say.ts';
import type { Day, Form, Id } from '../../plan/types.ts';
import { fromOld } from './nav.ts';
import { act as core, stopped, store } from './store.ts';
import { askClose, close, drawer, leave, unsaved } from './stack.ts';
import { tipHide } from './tips.ts';

export type Kids = ComponentChildren;
export type Params = Record<string, string | null | undefined>;
/** 去处的三种写法：['shift', 'a93']、{ kind, id }、{ page, params } */
export type Where = readonly [kind: string, id?: Id | null] | { kind: string; id: Id } | { page: string; params?: Params };
/** 去处带着一句话的事：core 给的按钮 */
export interface Todo { type: string; label: string; payload: Form['vals']; primary?: boolean; once?: boolean; ok?: boolean }

/* ───── 写到页面上的字 ───── */

// 数字和单位不拆成两行。只换原生标签里的空格：数据、判断、悬停、读屏都还是原来的字
const glue = (t: string) => (
  t.includes(' ')
    ? t.replace(/(\d) (?=个|项|条|天|人|列|班|次|轮|周|月|日|处|组|位|份|级|步|年|小时|分钟|百分点|工作日)/g, '$1\u00a0')
      .replace(/月 (?=\d{1,2}(?:\u00a0日|～))/g, '月\u00a0')
      .replace(/(晚|早|第|开发|测试|SE) (?=\d)/g, '$1\u00a0')
      .replace(/ → /g, '\u00a0→\u00a0')
      .replace(/火车 (?=[A-Z](?![A-Za-z]))/g, '火车\u00a0')
    : t
);
const glueAll = (c: Kids): Kids => (typeof c === 'string' ? glue(c) : Array.isArray(c) ? c.map(glueAll) : c);
const RAW = new Set(['option', 'textarea', 'title', 'code', 'pre', 'script', 'style']);
const before = options.vnode;
options.vnode = (v) => {
  const props = v.props as { children?: Kids };
  if ((typeof v.type === 'string' ? !RAW.has(v.type) : v.type === Fragment) && props.children != null)
    props.children = glueAll(props.children);
  before?.(v);
};

export const cx = (...a: unknown[]): string => a.filter(Boolean).join(' ');
/** 大部分名词在 say.ts 的 TERMS 里，这里只放那边没有的 */
const TERMS: Record<string, string> = {
  火车: '一条独立发布的产品线，按日历分班次发布',
  班次: '一列火车的一次发布',
};
export const termOf = (k: string): string => say.term(k) || TERMS[k] || '';
/** 悬停或聚焦出一句话 */
export const tip = (text: unknown): { 'data-tip'?: string; 'aria-description'?: string } => (
  text ? { 'data-tip': String(text), 'aria-description': String(text) } : {}
);
/** 节点里的字 */
export const plain = (v: unknown): string => (
  v == null || v === false || v === true ? ''
    : Array.isArray(v) ? v.map(plain).join('')
    : typeof v === 'object' ? plain((v as VNode<{ children?: Kids }>).props?.children)
    : String(v)
);
// 折行时日期、班次、几人天不从中间断开。只包一层，字不变
const DATES = /((?:[A-Z] )?\d+ 月(?: \d+(?:～\d+(?: 月 \d+)?)? 日前?|班)|[\d.]+ 人天)/;
export const whole = (t: Kids): Kids => (
  Array.isArray(t) ? t.map(whole)
    : typeof t !== 'string' || !DATES.test(t) ? t
    : <span>{t.split(DATES).map((x, i) => (i % 2 ? <span key={i} class="nw">{x}</span> : x))}</span>
);
/** 大标题：一个分句这一行放不下，就整句换到下一行，不从词中间断开。头尾的空格留在外面，包进去会被吃掉 */
export const clauses = (t: Kids): Kids => (
  Array.isArray(t) ? t.map(clauses)
    : typeof t !== 'string' ? t
    : <>{t.split(/(?<=[，；：])|(?<=^\s+)|(?=\s+$)/).map((x, i) => (x.trim() ? <span key={i} class="cl">{whole(x)}</span> : x))}</>
);
/** 一句里有好几个人名的，名字不从中间断开 */
export const names = (t: string): Kids => {
  const l = Object.values(store.state.people).map((p) => p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length);
  if (!l.length) return t;
  return t.split(new RegExp(`(${l.join('|')})`)).map((x, i) => (i % 2 ? <span key={i} class="nw">{x}</span> : x));
};

/** 产品的标志 */
export const Logo = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width={2} aria-hidden="true">
    <path d="M2 7h5M11.5 7H20M2 15h9M15.5 15H20" stroke-linecap="round" />
    <circle cx={9.2} cy={7} r={2.2} />
    <circle cx={13.2} cy={15} r={2.2} fill="currentColor" />
  </svg>
);

/* ───── 状态的记号 ───── */

const RULES: [RegExp, string][] = [
  // 前半是现在的说法，后半是内部码（有的页面直接拿内部码来认记号）
  [/^(预计延期|已退回|超出|将超出|已超出|负载超限|负载将超|会超出|预计赶不上|赶不上|退回)/, 'bad'],
  [/^(计划延期|上游计划晚|计划晚|计划未对齐|对方计划晚)/, 'gap'],
  [/^(有风险|执行可能延期|未上车|按当前进度晚|按当前进度将|晚于需要|按进度晚|没上车)/, 'warn'],
  [/^(预计按期|可按期|计划可按期|符合要求|按当前进度可|不再超限|人力充足|有余量|预计赶得上|赶得上|对得上|计划对得上|执行赶得上|对方计划|按进度|来得及|够|已通过|通过|已合入|每天还有|每天可)/, 'ok'],
  [/^(待分工|待接单|待分配|待安排|待定|未排期|尚未|暂无|暂未|未分工|未关联|还没|没定|没排|没对上|先不定)/, 'open'],
  [/^已上车/, 'p3'],
  [/^已排期/, 'plan'],
  [/^已排满/, 'same'],
  [/^(已发布|已交付|已完整|已全部|已完成|已做完|已满足)/, 'done'],
  [/^(已撤出|已停用|已归档|已取消|不涉及)/, 'out'],
  [/^(晚于期望|比期望晚)/, 'late'],
  [/^(早于期望|比期望早)/, 'early'],
  [/^(符合期望|和期望一样)/, 'same'],
  [/^[待等]确认返修/, 'warn'],
  [/^(待封版|待确认上车|等封版|等确认上车|做完了)/, 'p3'],
  [/^[待等]/, 'p0'],
  [/(中|^在做)$/, 'p2'],
];
/** 先按字认；认不出再看 core 给的 tone（ok warn bad idle done） */
export const markOf = (text: string, tone?: string | null): string =>
  RULES.find(([re]) => re.test(text))?.[1] ?? (tone === 'idle' ? 'open' : tone || 'open');

/* ───── 日期 ───── */

/** 画图用：'YYYY-MM-DD' ↔ 天数，按 UTC 算。页面里写给人看的日期用 say */
export const day = (s: Day): number => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
export const iso = (n: number): Day => new Date(n * 864e5).toISOString().slice(0, 10);
export const md = (s: Day): string => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
export const cn = (s: Day): string => `${+s.slice(5, 7)} 月 ${+s.slice(8, 10)} 日`;
export const span = (a: Day, b: Day): string => (
  a === b ? cn(a) : a.slice(0, 7) === b.slice(0, 7) ? `${+a.slice(5, 7)} 月 ${+a.slice(8, 10)}～${+b.slice(8, 10)} 日` : `${cn(a)}～${cn(b)}`
);
/** 0 周日 */
export const dow = (s: Day): number => (day(s) + 4) % 7;
export const wk = (s: Day): string => '周' + '日一二三四五六'[dow(s)];

/* ───── 图标（16 格，1.5 线） ───── */

const P: Record<string, string> = {
  home: 'M2.5 7 8 2.5 13.5 7v6.5h-4V9.7h-3v3.8h-4z',
  mine: 'M2.5 4.4l1.2 1.2 2.2-2.4M8.5 4.5h5M2.5 10.9l1.2 1.2 2.2-2.4M8.5 11h5',
  demand: 'M8 2.2 14 5.2 8 8.2 2 5.2zM2 8.2l6 3 6-3M2 11.2l6 3 6-3',
  version: 'M1.5 8h2M7.5 8h1M12.5 8h2M5.5 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM10.5 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  plan: 'M2.5 4h7M2.5 8h5M2.5 12h3M12 3.5v9M9.8 10.4 12 12.6l2.2-2.2',
  team:
    'M6 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM1.5 13.3C1.5 11 3.6 9.8 6 9.8s4.5 1.2 4.5 3.5M10.6 3.2a2.4 2.4 0 0 1 0 4.6M12.2 10c1.4.5 2.3 1.6 2.3 3.3',
  analysis: 'M3 13.2V8.5M8 13.2v-10M13 13.2V6',
  settings: 'M2 5h5M11 5h3M9 3.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM2 11h2M8 11h6M6 9.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  bell: 'M4 7a4 4 0 0 1 8 0c0 3.2 1.5 4.2 1.5 4.2h-11S4 10.2 4 7zM6.6 13.4a1.6 1.6 0 0 0 2.8 0',
  eye: 'M1.5 8S4 3.7 8 3.7 14.5 8 14.5 8 12 12.3 8 12.3 1.5 8 1.5 8zM8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z',
  x: 'M4 4l8 8M12 4l-8 8',
  right: 'M6 3.5 10.5 8 6 12.5',
  left: 'M10 3.5 5.5 8 10 12.5',
  down: 'M3.5 6 8 10.5 12.5 6',
  arrow: 'M2.5 8h10.5M9.5 4.5 13 8l-3.5 3.5',
  check: 'M3 8.5 6.5 12 13 4.5',
  plus: 'M8 3v10M3 8h10',
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5 14 14',
  lock: 'M4 7.2h8v6H4zM5.5 7.2V5a2.5 2.5 0 0 1 5 0v2.2',
  link: 'M6.5 9.5l3-3M7.5 4.5l1.3-1.3a2.8 2.8 0 0 1 4 4L11.5 8.5M8.5 11.5l-1.3 1.3a2.8 2.8 0 0 1-4-4L4.5 7.5',
  refresh: 'M13.2 6.5A5.5 5.5 0 0 0 3 5.5M2.8 2.5v3h3M2.8 9.5A5.5 5.5 0 0 0 13 10.5M13.2 13.5v-3h-3',
  cal: 'M2.5 4h11v9.5h-11zM2.5 7h11M5.5 2.2V5M10.5 2.2V5',
  swap: 'M2.5 5.5h10M10 3l2.5 2.5L10 8M13.5 10.5h-10M6 8l-2.5 2.5L6 13',
  edit: 'M3 13l.6-2.8L10.8 3l2.2 2.2-7.2 7.2zM9.3 4.5l2.2 2.2',
  wrench: 'M10.8 2.3a3.6 3.6 0 0 0-3.9 5l-4.7 4.7 1.8 1.8 4.7-4.7a3.6 3.6 0 0 0 5-3.9l-2.3 2.3-2.1-.8-.8-2.1z',
  tool: 'M2.5 12.5h11M4 12.5l1.5-8h5l1.5 8M6.5 7.5h3',
  cloud: 'M4.5 12.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.7.7 2.7 2.7 0 0 1-.4 5.3z',
};
export const icon = (n: string, size = 16, w = 1.5): VNode => (<svg
    width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width={n === 'more' ? 2 : w}
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
  >
    <path d={P[n]} />
  </svg>);

/* ───── 能不能办 ───── */

/** 还没进来的人，按钮照常能点：点了先选身份、登录或加入，进来以后接着办 */
export const can = (type: string, payload?: object): { ok: boolean; reason: string; code?: string } => {
  const s = stopped();
  return s?.code === 'me' ? { ...s, ok: true } : core.can(type, payload);
};

/* ───── 路由：#/<页名>/<id>/<页签>?筛选 ───── */

export interface PageDef { title: string | ((p: Params) => string); render: (p: Params) => Kids; wide?: boolean }
export interface Route { name: string; path: string; params: Params }
export const pages: Record<string, PageDef> = {};
export const page = (name: string, def: PageDef): void => {
  pages[name] = def;
  refresh();
};
export const route = (): Route => {
  const [p, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const seg = fromOld(decodeURI(p)).split('/').filter(Boolean);
  let n = seg.length;
  while (n && !pages[seg.slice(0, n).join('/')]) n--;
  const q = Object.fromEntries(new URLSearchParams(qs || ''));
  return { name: seg.slice(0, n).join('/') || seg[0] || 'home', path: p, params: { ...q, id: seg[n], tab: seg[n + 1] } };
};
export const href = hrefTo;
const listeners = new Set<() => void>();
export const refresh = (): void => listeners.forEach((f) => f());
export const onRoute = (f: () => void): (() => void) => {
  listeners.add(f);
  return () => { listeners.delete(f); };
};

// 每一条历史记着自己的滚动位置和从哪一页来；筛选、展开用 useKeep 记，回来都在
interface Step { n?: number; y?: number; from?: string; kept?: Record<string, unknown> }
const st = (): Step => history.state || {};
if (st().n == null) history.replaceState({ ...st(), n: 0 }, '');
/** 现在是第几页 */
let depth = st().n ?? 0;
/** 抽屉开着时按了后退，正在退回原来那一页 */
let bounce = 0;
let wish = 0;
const titleOf = (r: Route) => {
  const title = pages[r.name]?.title ?? '';
  return typeof title === 'function' ? title(r.params) : title;
};
let restore: number | null = null, watch = 0, leaving = 0;
/** kept：退回来的，要盯着滚回原处。新点进来的只归一次顶，不然页面刚滚到点名的那一项又被拉回去 */
const moved = (y: number, kept = true) => {
  restore = y;
  watch = kept ? 12 : 0;
  tipHide();
  refresh();
};
const goTo = (url: string) => {
  clearTimeout(leaving);
  history.replaceState({ ...st(), y: scrollY }, '');
  const from = titleOf(route());
  history.pushState({ n: ++depth, from, y: 0 }, '', url);
  if (drawer()) close(); // 抽屉里点了去别的页
  moved(0, false);
};
/** 历史里的第几步。同一页再点进来，步数也不一样 */
export const stepNo = (): number => st().n ?? 0;
/** 这一步自己记着的：后退、刷新、换页签回来照旧；新点进来的没有 */
export const stepKept = (): Record<string, unknown> => st().kept ?? {};
export const keepStep = (key: string, v: unknown): void => history.replaceState({ ...st(), kept: { ...stepKept(), [key]: v } }, '');
/** 去一个 '#/…' 地址 */
export const visit = (url: string): void => {
  if (url !== location.hash) leave(() => goTo(url));
};
export const go = (name: string, params?: Params): void => visit(href(name, params));
export const back = (name = 'home', params?: Params): void => ('from' in st() ? history.back() : go(name, params));
/** 从哪一页来的 */
export const from = (): string => (st().n ? st().from ?? '' : '');

// 回到原处：有的页要量完宽度，高矮才定下来，所以滚到了也再盯几帧，偏了就滚回来；人自己动了就不抢
let again = 0;
export const afterRender = (): void => {
  if (restore == null) return;
  const y = restore, turn = ++again, stop = () => { again++; };
  let left = watch;
  restore = null;
  const roll = () => {
    if (turn !== again) return;
    if (Math.abs(scrollY - y) > 1) scrollTo(0, y);
    if (left--) requestAnimationFrame(roll);
  };
  ['wheel', 'pointerdown', 'keydown'].forEach((k) => addEventListener(k, stop, { once: true, passive: true }));
  roll();
};
/** 点名要看的那一行：等它展开、画完再滚过去，已经看得到就不动 */
export const toRow = (find: () => Element | null | undefined): (() => void) => {
  const t = setTimeout(() => {
    const y = find()?.getBoundingClientRect();
    if (y && (y.top < 60 || y.top > innerHeight - 260)) scrollTo({ top: scrollY + y.top - 140 });
  }, 60);
  return () => clearTimeout(t);
};
history.scrollRestoration = 'manual';
addEventListener(
  'scroll',
  () => {
    clearTimeout(leaving);
    leaving = window.setTimeout(() => history.replaceState({ ...st(), y: scrollY }, ''), 120);
  },
  { passive: true }
);
addEventListener('popstate', () => {
  clearTimeout(leaving);
  const n = st().n;
  const stay = () => {
    clearTimeout(bounce);
    bounce = window.setTimeout(() => {
      bounce = 0;
      close();
      depth = st().n || 0;
      moved(st().y || 0);
    }, 500);
    history.go(depth - n!);
  };
  if (bounce) {
    if (n !== depth && n != null) return stay();
    clearTimeout(bounce);
    bounce = 0;
    const by = wish;
    return drawer() ? askClose() : leave(() => history.go(by));
  }
  // 抽屉开着时按后退（或前进）：人留在原来那一页，照点叉的规矩关抽屉，填过东西的先问一句
  if (drawer() || unsaved()) {
    if (n != null && n !== depth) {
      wish = n - depth;
      return stay();
    }
    close();
  }
  if (n == null) history.replaceState({ ...st(), n: ++depth }, ''); // 自己改地址来的
  depth = st().n!;
  moved(st().y || 0, n != null);
});
addEventListener('hashchange', () => {
  if (!bounce) refresh();
});
// 普通 <a href="#/…"> 也走 go，这样滚动位置和“从哪来”都记得住
document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest?.('a[href^="#/"]');
  if (!a || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  e.preventDefault();
  const url = a.getAttribute('href')!;
  if (url === location.hash) return;
  // 同一个对象里换页签，不多记一步
  leave(
    a.hasAttribute('data-stay')
      ? () => {
        history.replaceState(st(), '', url);
        refresh();
      }
      : () => goTo(url)
  );
});

/** 对象 → 页名和参数 */
export const toMap = links;
export const toHref = (kind: string, id?: Id | null): string | undefined => {
  const r = id != null && toMap[kind]?.(id);
  return r ? href(...r) : undefined;
};
export const hrefOf = (to?: Where | null | false): string | undefined => {
  if (!to) return undefined;
  if ('page' in to) return href(to.page, to.params);
  return 'kind' in to ? toHref(to.kind, to.id) : toHref(to[0], to[1]);
};
export const to = (kind: string, id: Id): void => {
  const r = toMap[kind]?.(id);
  if (r) go(...r);
};

/* ───── 记得住的状态 ───── */

const kept: Record<string, unknown> = {};
/** 离开再回来还在。key 在本页里不重就行 */
export const useKeep = <T,>(key: string, init: T | (() => T)): [T, (v: T | ((was: T) => T)) => void] => {
  const k = route().path + '|' + key;
  const [, draw] = useReducer((n: number, _: void) => n + 1, 0);
  const now = () => (k in kept ? kept[k] : kept[k] = typeof init === 'function' ? (init as () => T)() : init) as T;
  return [
    now(),
    (v) => {
      // 画完到这时可能刚清空过（fresh），从头写起
      kept[k] = typeof v === 'function' ? (v as (was: T) => T)(now()) : v;
      draw();
    },
  ];
};
/** 整份数据换掉以后：各页记住的筛选、展开都不算了，回到页首 */
export const fresh = (): void => {
  for (const k in kept) delete kept[k];
  moved(0);
};
/** 写进地址里的筛选（? 后面），刷新和发链接都在 */
export const useQuery = (key: string, init = ''): [string, (v: string) => void] => [
  route().params[key] ?? init,
  (v) => setQuery({ [key]: v === init ? '' : v }),
];
/** 一次改几个筛选。现读地址：连着改两个，后一次不会把前一次冲掉 */
export const setQuery = (part: Params): void => {
  const { name, params } = route();
  history.replaceState(st(), '', href(name, { ...params, ...part }));
  refresh();
};
/** 数变了亮一下：className 里加 useFlash(值) */
export const useFlash = (v: unknown): string => {
  const key = JSON.stringify(v), prev = useRef(key), [on, set] = useState(0);
  useLayoutEffect(() => {
    if (prev.current === key) return;
    prev.current = key;
    set((n) => n + 1);
  }, [key]);
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => set(0), 1900);
    return () => clearTimeout(t);
  }, [on]);
  return on ? 'flash' : '';
};
/** 量一个元素有多宽，变了重画 */
export const useWidth = (init: number) => {
  const box = useRef<HTMLDivElement>(null), [wide, set] = useState(init);
  useLayoutEffect(() => {
    const f = () => {
      if (box.current) set(box.current.clientWidth);
    };
    const o = new ResizeObserver(f);
    f();
    if (box.current) o.observe(box.current);
    return () => o.disconnect();
  }, []);
  return [box, wide] as const;
};
