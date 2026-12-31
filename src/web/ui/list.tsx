// 长列表：分页、排序、显示列、列宽和常用筛选。每个人、每个视角各记一份，存在服务端，换浏览器也在。
// 先按全体结果搜索、筛选、排序，再分页；次序相同的按编号排定，翻页不重不漏。
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Id } from '../../plan/types.ts';
import { keepPref, prefOf, setPref } from '../client.ts';
import { sp } from '../../plan/say.ts';
import { store } from './store.ts';
import { icon, keepStep, route, setQuery, stepKept, stepNo, tip, useKeep, type Kids, type Params } from './kit.tsx';
import type { useTrains } from './marks.tsx';
import { Btn, Check, Note, Pop, Seg, Table, type Col, type TableProps } from './parts.tsx';

type Rank = string | number | boolean | null | undefined;
export interface ListCol<R> extends Omit<Col<R>, 'head' | 'sorted' | 'label'> {
  label: string;
  /** 能按它排序 */
  by?: (r: R) => Rank;
  /** 认得出是哪一条的列，不能隐藏 */
  must?: boolean;
  /** 默认不显示，在“显示列”里打开 */
  off?: boolean;
  /** 导出时写什么；没写的用 by，两样都没有的不导出 */
  text?: (r: R) => Rank;
  /** 表头上带解释的写法，没写就用 label */
  head?: Kids;
  /** 放按钮的那一列：总在最右，不进“显示列” */
  act?: boolean;
}
export type Filter = Record<string, string>;
interface Saved {
  /** 列的次序，没写到的接在后面 */
  order?: string[];
  /** 和默认不一样的：显示还是隐藏 */
  show?: Record<string, boolean>;
  width?: Record<string, number>;
  sort?: { key: string; desc: boolean } | null;
  size?: number;
  last?: Filter;
}
/** 起了名字的常用筛选。和上面的分开存，改页长、拖列宽碰不到它 */
export type Favs = { name: string; f: Filter }[];
const MOST = 30;
/** 新存一组，或者把 was 改名。重名、满了都说清楚，不悄悄盖掉、丢掉别的 */
export const favWith = (l: Favs, name: string, f: Filter, was?: string): Favs => {
  if (l.some((x) => x.name === name)) throw new Error(`已有“${name}”，请换个名称${was ? '' : '，或直接覆盖它'}`);
  if (was) return l.map((x) => (x.name === was ? { ...x, name } : x));
  if (l.length >= MOST) throw new Error(`最多保存 ${MOST} 组常用筛选，请先删除或覆盖其中一组`);
  return [...l, { name, f }];
};
const SIZES = [20, 50, 100];
const savedOf = (view: string): Saved => {
  const got = prefOf(`list:${view}`);
  return got && typeof got === 'object' ? got as Saved : {};
};
/** 本人在这一页上次的筛选 */
export const lastOf = (view: string): Filter => savedOf(view).last ?? {};
const save = (view: string, part: Partial<Saved>, now = false) => setPref(`list:${view}`, { ...savedOf(view), ...part }, now);

const compare = (a: Rank, b: Rank): number => {
  const none = (x: Rank) => x === null || x === undefined || x === '';
  if (none(a) || none(b)) return +none(a) - +none(b);                 // 空的总在最后
  return typeof a === 'string' && typeof b === 'string' ? a.localeCompare(b, 'zh', { numeric: true }) : a! < b! ? -1 : a! > b! ? 1 : 0;
};
/** 排好的全体。没有指定排序的照原来的次序 */
export function sortRows<R extends { id?: Id | number }>(rows: readonly R[], cols: readonly ListCol<R>[], sort: Saved['sort']): R[] {
  const by = sort && cols.find((c) => c.key === sort.key)?.by;
  if (!by) return [...rows];
  return rows.map((r) => [by(r), r] as const).sort(([a, x], [b, y]) => {
    const n = compare(a, b), empty = a === null || a === undefined || a === '' || b === null || b === undefined || b === '';
    return (sort.desc && !empty ? -n : n) || String(x.id).localeCompare(String(y.id), 'en', { numeric: true });
  }).map(([, r]) => r);
}
/** 换页长、行变少了，还停在原来那一条上。first 是正在看的第一条在全体里的位置 */
export const pageOf = (first: number, size: number, total: number): number => Math.max(0, Math.min(Math.floor(first / size), Math.ceil(total / size) - 1));

export interface ListSet<R> {
  /** 视角：同一批东西在不同页面各记各的，如 team.tasks、mine.tasks */
  view: string;
  rows: R[];
  cols: ListCol<R>[];
  unit?: string;
  /** 从别处点过来要看的那一条，翻到它那一页 */
  at?: Id | null;
  /** 不在地址里的筛选：变了就回到第一页 */
  by?: string;
}
export interface ListOut<R> {
  /** 这一页 */
  rows: R[];
  /** 排好的全体，导出和跨页选择用 */
  all: R[];
  cols: Col<R>[];
  /** “显示列”按钮 */
  setup: Kids;
  /** 页码栏 */
  pager: Kids;
}
export function useList<R extends { id?: Id | number }>({ view, rows, cols, unit = '项', at, by = '' }: ListSet<R>): ListOut<R> {
  const mine = savedOf(view), sort = mine.sort ?? null, all = sortRows(rows, cols, sort);
  const { from, size, pager } = usePager(view, all.length, unit, { at: at ? all.findIndex((r) => String(r.id) === at) : -1, by: JSON.stringify([route().params, sort, by]) }), part = all.slice(from, from + size);
  const free = cols.filter((c) => !c.act), order = [...(mine.order ?? []).flatMap((key) => free.find((c) => c.key === key) ?? []), ...free.filter((c) => !mine.order?.includes(c.key))];
  const shown = (c: ListCol<R>) => c.must || (mine.show?.[c.key] ?? !c.off);
  const turn = (key: string) => save(view, { sort: sort?.key !== key ? { key, desc: false } : sort.desc ? null : { key, desc: true } }, true);
  const out = [...order.filter(shown), ...cols.filter((c) => c.act)].map((c): Col<R> => {
    if (c.act) return { ...c, head: <span class="vh">{c.label}</span> };
    const own = mine.width?.[c.key], on = sort?.key === c.key;
    return {
      ...c,
      width: own ? `${own}px` : c.width,
      ...(on ? { sorted: sort!.desc ? 'descending' as const : 'ascending' as const } : {}),
      head: (<span class="th">
        {c.by
          ? <button type="button" class="th-b" aria-label={`按${c.label}排序`} onClick={() => turn(c.key)}>{c.head ?? c.label}<span class={on ? 'on' : ''} aria-hidden="true">{on ? (sort!.desc ? '↓' : '↑') : '↕'}</span></button>
          : c.head ?? c.label}
        <Grip width={(px) => save(view, { width: { ...savedOf(view).width, [c.key]: px } })} />
      </span>)
    };
  });
  return {
    rows: part, all, cols: out,
    setup: <Setup view={view} cols={order as ListCol<unknown>[]} shown={shown as (c: ListCol<unknown>) => boolean | undefined} />,
    pager
  };
}

/** 表头右边拖宽度的把手 */
const Grip = ({ width }: { width: (px: number) => void }) => {
  const start = (e: PointerEvent) => {
    e.preventDefault();
    const th = (e.currentTarget as Element).closest('th')!, from = th.getBoundingClientRect().width, x = e.clientX;
    let to = from;
    const move = (m: PointerEvent) => {
      to = Math.max(64, Math.min(800, Math.round(from + m.clientX - x)));
      th.style.width = th.style.minWidth = `${to}px`;
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      th.style.minWidth = '';
      if (to !== from) width(to);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };
  return <i class="th-g" aria-hidden="true" onPointerDown={start} />;
};
const Setup = ({ view, cols, shown }: { view: string; cols: ListCol<unknown>[]; shown: (c: ListCol<unknown>) => boolean | undefined }) => {
  const [drag, setDrag] = useState<string | null>(null), keys = cols.map((c) => c.key);
  const put = (key: string, to: number) => {
    const next = keys.filter((k) => k !== key);
    next.splice(to, 0, key);
    save(view, { order: next });
  };
  return (<Pop width="268px" button={(p) => <button type="button" class="btn sm quiet" {...p}>显示列{icon('down', 12)}</button>}>
    <div class="cols-b" role="group" aria-label="显示列">
      <p class="cap">勾选要显示的列，拖动或用箭头调整顺序。仅影响本人的显示</p>
      {cols.map((c, i) => (
        <div
          key={c.key} class={drag === c.key ? 'cols-r on' : 'cols-r'} draggable
          onDragStart={() => setDrag(c.key)}
          onDragEnd={() => setDrag(null)}
          onDragOver={(e) => { e.preventDefault(); if (drag && drag !== c.key) put(drag, i); }}
        >
          <Check checked={!!shown(c)} disabled={c.must} label={c.label} onChange={(on) => save(view, { show: { ...savedOf(view).show, [c.key]: on } }, true)} />
          <span class="sp" />
          <button type="button" class="btn sm quiet" aria-label={`上移：${c.label}`} disabled={!i} onClick={() => put(c.key, i - 1)}>↑</button>
          <button type="button" class="btn sm quiet" aria-label={`下移：${c.label}`} disabled={i === cols.length - 1} onClick={() => put(c.key, i + 1)}>↓</button>
        </div>
      ))}
      <Btn sm onClick={() => save(view, { order: undefined, show: undefined, width: undefined, sort: undefined }, true)}>恢复默认</Btn>
    </div>
  </Pop>);
};
/** 页码栏贴在底部。换平台的下一页不走这里，那是另一个动作 */
export const Pager = ({ total, from, size, unit, go: turn, resize }: { total: number; from: number; size: number; unit: string; go: (page: number) => void; resize: (size: number) => void }) => {
  const last = Math.ceil(total / size) - 1, page = Math.floor(from / size);
  const near = [...new Set([0, page - 1, page, page + 1, last])].filter((n) => n >= 0 && n <= last).sort((a, b) => a - b);
  return (<nav class="pager" aria-label="分页">
    <span class="num">{`第 ${from + 1}～${Math.min(total, from + size)} ${unit}，共 ${total} ${unit}`}</span>
    <span class="sp" />
    <span class="cap">每页</span>
    <Seg<number> label="每页条数" value={size} onChange={resize} options={SIZES} />
    {last > 0 && <span class="pager-n">
      <button type="button" class="btn sm quiet" aria-label="上一页" disabled={!page} onClick={() => turn(page - 1)}>{icon('left', 14)}</button>
      {near.map((n, i) => [
        i > 0 && n - near[i - 1] > 1 && <span key={`g${n}`} class="mut">…</span>,
        <button key={n} type="button" class="pager-p num" aria-current={n === page ? 'page' : undefined} aria-label={`第 ${n + 1} 页`} onClick={() => turn(n)}>{n + 1}</button>
      ])}
      <button type="button" class="btn sm quiet" aria-label="下一页" disabled={page === last} onClick={() => turn(page + 1)}>{icon('right', 14)}</button>
    </span>}
  </nav>);
};

/** 只管翻到第几条：清单在服务端的，照 from、size 去取。at 是要看的那一条在第几；by 变了（换了筛选、排序）回到第一页，没写就看地址里的筛选 */
export function usePager(view: string, total: number, unit = '项', { at = -1, by }: { at?: number; by?: string } = {}): { from: number; size: number; pager: Kids } {
  const mine = savedOf(view), size = SIZES.includes(mine.size!) ? mine.size! : SIZES[0], key = by ?? JSON.stringify(route().params);
  const [spot, setSpot] = useKeep('page:' + view, { first: 0, key }), seen = useRef(-1), first = spot.key === key ? spot.first : 0, go = (n: number) => setSpot({ first: n, key });
  useEffect(() => {
    if (at < 0 || seen.current === at) return;
    seen.current = at;
    go(pageOf(at, size, total) * size);
  }, [at]);
  const from = pageOf(first, size, total) * size;
  return {
    from, size,
    pager: total > SIZES[0] ? <Pager total={total} from={from} size={size} unit={unit} go={(p) => go(p * size)} resize={(n) => { save(view, { size: n }, true); go(pageOf(from, n, total) * n); }} /> : null
  };
}
/** 不是表格的长清单：卡片、矩阵的行、通知。和表格同一条页码栏 */
export function usePages<R>(view: string, all: readonly R[], unit = '项', set: { at?: number; by?: string } = {}): { rows: R[]; from: number; pager: Kids } {
  const { from, size, pager } = usePager(view, all.length, unit, set);
  return { from, rows: all.slice(from, from + size), pager };
}

/* ───── 一张长表：显示列、导出、分页都带着 ───── */

/** 写成 Excel、WPS 直接打得开的文字表。开头像公式的加一撇，打开时不会当成公式算 */
export const csvOf = <R,>(rows: readonly R[], cols: readonly ListCol<R>[]): string => {
  const cell = (x: Rank) => {
    const t = x === null || x === undefined ? '' : typeof x === 'boolean' ? (x ? '是' : '否') : String(x), safe = typeof x === 'string' && /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const use = cols.filter((c) => c.text || c.by);
  return [use.map((c) => cell(c.label)), ...rows.map((r) => use.map((c) => cell((c.text ?? c.by)!(r))))].map((l) => l.join(',')).join('\r\n');
};
const download = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' })), a = document.createElement('a');
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
export interface ListProps<R> extends Omit<TableProps<R>, 'cols' | 'name'> {
  view: string;
  cols: readonly (ListCol<R> | false | null | undefined)[];
  unit?: string;
  by?: string;
  /** 导出的文件名；没写就不给导出 */
  file?: string;
  /** 只取到一部分的，导出时写明 */
  partial?: boolean;
  /** 和“显示列”同一行、靠左的内容 */
  title?: Kids;
  /** 这张表的筛选：左边写符合条件几条，右边放常用筛选。带着它的，筛空了工具也不撤 */
  filter?: Filters;
  /** 不筛的时候一共几条 */
  total?: number;
  /** 和“显示列”放一起的别的按钮 */
  tools?: Kids;
  /** 已选的那几条，含筛选以外的，点导出时才取；还没定留不留的先不给导，写 null。没写就取当前结果里的 */
  picks?: (() => R[]) | null;
}
export function List<R extends { id?: Id | number; name?: Kids }>({ view, cols: given, unit = '项', by, file, partial, title, filter, total, tools: more, picks, rows, sel, ...rest }: ListProps<R>) {
  const cols = given.filter((c): c is ListCol<R> => !!c), list = useList<R>({ view, rows, cols, unit, by, at: rest.at });
  const shown = list.cols.flatMap((c) => cols.find((x) => x.key === c.key) ?? []);
  const out = (some: readonly R[]) => download(file!, csvOf(some, shown)), picked = picks ?? (() => list.all.filter((r) => sel!.includes(String(r.id))));
  const tools = (rows.length > 0 || filter || total) && (cols.length > 3 || file);
  return (<>
    {(title || tools || more) && (<div class="list-h">
      {title}{(filter?.on || (total ?? rows.length) > 0) && filter?.count(rows.length, total, unit)}<span class="sp" />
      {more}{filter?.menu}
      {tools && cols.length > 3 && list.setup}
      {tools && file && !rows.length && <Btn sm quiet off="没有可导出的内容">导出{icon('down', 12)}</Btn>}
      {tools && file && rows.length > 0 && (<Pop width="248px" button={(p) => <button type="button" class="btn sm quiet" {...p}>导出{icon('down', 12)}</button>}>
        {(shut) => ([
          [partial ? `导出已获取范围内的 ${list.all.length} ${unit}` : `全部筛选结果，${list.all.length} ${unit}`, () => list.all],
          ...(list.all.length > list.rows.length ? [[`当前页，${list.rows.length} ${unit}`, () => list.rows]] : []),
          ...(sel?.length && picks !== null ? [[`已选，${sel.length} ${unit}`, picked]] : [])
        ] as [string, () => R[]][]).map(([label, some]) => <button key={label} type="button" class="mi one" onClick={() => { shut(); out(some()); }}>{label}</button>)}
      </Pop>)}
    </div>)}
    <Table<R> {...rest} sel={sel} name={view} rows={list.rows} cols={list.cols} />
    {list.pager}
  </>);
}

/* ───── 按组筛选：组少用标签，多了改成能搜的多选 ───── */

export interface GroupPickProps { label?: string; all?: string; /** 只能选一个：切换去看哪一组 */ one?: boolean; /** 一行有好几个筛选，不摊成标签 */ menu?: boolean; value: readonly string[]; onChange: (ids: string[]) => void; options: readonly { v: string; label: string; n?: number | null }[] }
/** 列表的默认列照哪个角色来：身兼几个的，取排在前面的。只管默认显示什么，不管权限 */
export const myRole = (order: readonly string[]): string => order.find((r) => (store.me().roles as readonly string[]).includes(r)) ?? '';
/** 标签一行大约放得下多少：去掉左侧导航和右边的搜索框，超过就改成下拉 */
const room = () => innerWidth - 560;
export function GroupPick({ label = '组', all = '全部组', one, menu, value, onChange, options }: GroupPickProps) {
  const [q, setQ] = useState(''), on = value.filter((v) => options.some((o) => o.v === v));
  // 可多选的小标签比分段的窄
  const [char, pad, num] = one ? [13, 30, 20] : [12, 26, 14], wide = options.reduce((n, o) => n + [...o.label].length * char + pad + (o.n != null ? num : 0), 90), fits = !menu && wide <= room();
  // 先勾哪个都一样：按选项的次序写进地址
  const flip = (v: string) => onChange(options.map((o) => o.v).filter((x) => (x === v) !== on.includes(x)));
  if (fits && one) return <Seg<string> label={`选择${label}`} value={on[0] ?? ''} onChange={(v) => onChange([v])} options={options} />;
  if (fits) return (<div class="gp-s" role="group" aria-label={`选择${label}，可多选`}>
    <button type="button" class="pick" aria-pressed={!on.length} onClick={() => onChange([])}>{all}</button>
    {options.map((o) => <button key={o.v} type="button" class="pick" aria-pressed={on.includes(o.v)} onClick={() => flip(o.v)}>{o.label}{o.n != null && <em>{o.n}</em>}</button>)}
  </div>);
  const key = q.trim().toLowerCase(), hit = options.filter((o) => o.label.toLowerCase().includes(key));
  const word = !on.length ? all : on.length === 1 ? options.find((o) => o.v === on[0])!.label : `已选 ${on.length} 个${label}`;
  return (<Pop left width="264px" button={(p) => <button type="button" class="btn gp-b" aria-label={`筛选${label}：${word}`} {...p}><span class="cut">{word}</span>{icon('down', 12)}</button>}>
    {(shut) => (<div class="gp">
      <input class="in sm" type="search" value={q} placeholder={`搜索${label}`} aria-label={`搜索${label}`} ref={(el) => { if (el && !el.dataset.on) { el.dataset.on = '1'; el.focus(); } }} onInput={(e) => setQ(e.currentTarget.value)} />
      <div class="gp-l" role="group" aria-label={`选择${label}`}>
        {hit.map((o) => (one
          ? <button key={o.v} type="button" class="mi one" aria-pressed={on.includes(o.v)} onClick={() => { shut(); onChange([o.v]); }}>{o.label}{o.n != null && <em class="cap num"> {o.n}</em>}</button>
          : <Check key={o.v} checked={on.includes(o.v)} label={<>{o.label}{o.n != null && <em class="cap num"> {o.n}</em>}</>} onChange={() => flip(o.v)} />))}
        {!hit.length && <p class="cap">没有匹配的{label}</p>}
      </div>
      {!one && on.length > 0 && <Btn sm quiet onClick={() => onChange([])}>{all}</Btn>}
    </div>)}
  </Pop>);
}

/* ───── 跨页选择 ───── */

/** 勾选跨页留着。筛选改了、有的已经不在结果里，先由本人定留不留，定了才能成批办；同意留下的按编号记，换成别的几条要重新问。已经没了的自动去掉。
 * every 是不筛的时候还在的全部；able 是能勾的，没写就是全部结果；name 给“查看已选”用，筛选以外的也要叫得出名字 */
type Ids = readonly { id?: Id | number }[];
export interface SelSet { view: string; rows: Ids; every: Ids; able?: Ids; unit?: string; name: (id: Id) => Kids }
export function useSel({ view, rows, every, able = rows, unit = '项', name }: SelSet) {
  const [sel, put] = useKeep<Id[]>('sel:' + view, []), [kept, keep] = useKeep<Id[]>('selkeep:' + view, []);
  const ids = new Set(rows.map((r) => String(r.id))), alive = new Set(every.map((r) => String(r.id))), can = able.map((r) => String(r.id));
  const on = sel.filter((id) => alive.has(id)), out = on.filter((id) => !ids.has(id)), ask = out.some((id) => !kept.includes(id));
  const setSel = (l: Id[]) => { put(l); keep(kept.filter((id) => l.includes(id))); };
  const note = ask && (<Note
    title={`筛选条件已改变，已选的 ${on.length} ${unit}中有 ${out.length} ${unit}不在当前结果中。`}
    action={<><Btn sm onClick={() => setSel(on.filter((id) => ids.has(id)))}>只保留当前结果</Btn><Btn sm quiet onClick={() => keep(out)}>全部保留</Btn></>}
  />);
  return {
    sel: on, setSel, note, ask,
    /** 底部的批量操作条 */
    bulk: {
      n: on.length, unit, onClear: () => setSel([]),
      wait: ask ? `请先在上方选择是否保留当前结果以外的 ${out.length} ${unit}` : null,
      all: can.some((id) => !on.includes(id)) ? { n: can.length, some: can.length < rows.length, on: () => setSel([...new Set([...on, ...can])]) } : null,
      look: { rows: on.map((id) => ({ id, name: name(id), out: !ids.has(id) })), drop: (id: Id) => setSel(on.filter((x) => x !== id)) }
    }
  };
}

/* ───── 筛选条件：记住、恢复、清除、常用 ───── */
// 这里只管条件和怎么存，摆在哪由各页定：count 放清单左上，menu 和“显示列、导出”放一起

type Trains = ReturnType<typeof useTrains>;
export interface FilterSet {
  /** 看哪几列火车。不在地址里，跟着条件一起存 */
  see?: Trains;
  /** 属于数据范围的条件，如统计期间、只看我提的：“清除筛选”不动，“恢复默认”才动。火车总是算范围 */
  range?: readonly string[];
  /** 平时进来不恢复的：搜索词、点进去看的那一个。后退、刷新、换页签回来仍在 */
  brief?: readonly string[];
  /** 地址用别的参数指明了要看哪一条，不拿上次的筛选挡住它 */
  aim?: boolean;
  /** 条件指的东西还在不在。不在的提示去掉，不当成没有这个条件 */
  valid?: Record<string, (v: string) => boolean>;
}
export interface Filters {
  /** 有会让结果变少的条件 */
  on: boolean;
  /** 只清会让结果变少的条件，数据范围不动 */
  clear: () => void;
  /** “清除筛选”或“清除搜索”、“恢复默认”两个按钮，用不上的不出 */
  undo: Kids;
  home: Kids;
  /** 符合条件几条、共几条，后面跟着上面两个按钮。没筛又没显示全的，如默认只看待处理的，写“当前显示” */
  count: (n: number, total?: number, unit?: string) => Kids;
  /** “常用筛选”按钮 */
  menu: Kids;
  /** 有条件失效了才有 */
  note: Kids;
}
const split = (v: string) => v.split(',').filter(Boolean);
/** 同一组条件只有一种写法：先勾甲再勾乙，和先勾乙再勾甲是一样的 */
const textOf = (f: Filter) => JSON.stringify(Object.entries(f).filter(([, v]) => v).map(([k, v]) => [k, k === 'q' ? v : split(v).sort().join()]).sort());
const without = (f: Filter, keys: readonly string[]): Filter => Object.fromEntries(Object.entries(f).filter(([k]) => !keys.includes(k)));

/** keys 是这一页写在地址里的条件。先后：这一步自己记着的 > 链接带来的 > 本人上次的。链接带来的不算本人上次的 */
export function useFilters(view: string, keys: readonly string[], { see, range = [], brief = ['q'], aim = false, valid = {} }: FilterSet = {}): Filters {
  const { params } = route(), only = (f: Params): Filter => Object.fromEntries([...keys, ...see ? ['trains'] : []].flatMap((k) => (f[k] ? [[k, f[k]!]] : []))), url = without(only(params), ['trains']), now: Filter = see?.code ? { ...url, trains: see.code } : url, text = textOf(now);
  const me = store.me().id, turn = `${me}|${stepNo()}`, spot = `${me}|${view}`, was = useRef(''), own = useRef(false), [lost, setLost] = useState('');
  const apply = (f: Filter) => {
    const want = see ? split(f.trains ?? '').filter((i) => i !== 'all') : [], gone = want.filter((i) => !see!.known(i)).length;
    setLost(!gone ? '' : gone < want.length ? `${gone} 列火车已停用或归档，未包含在结果中` : '筛选的火车均已停用或归档，已改为默认范围');
    see?.load(f.trains ?? '');
    setQuery({ ...Object.fromEntries(keys.map((k) => [k, f[k] ?? ''])), trains: '', anew: '' });
  };
  useLayoutEffect(() => {
    const settle = (f: Filter) => {
      own.current = textOf(only(see ? { ...f, trains: see.norm(f.trains ?? '') } : f)) !== text;
      if (own.current || params.trains || params.anew) apply(f);
      if (!own.current) keepStep(spot, now);
    };
    if (was.current !== turn) {
      was.current = turn;
      const steps = stepKept(), here = steps[spot] as Filter | undefined, bare = !Object.keys(url).length && !params.trains && !params.anew;
      if (here && (bare || textOf(without(here, ['trains'])) === textOf(url))) return settle(here);
      if (aim) return;
      // 同一步里有别人记的，地址里的条件是上一个身份留下的，不是链接
      return settle(bare || (!here && Object.keys(steps).some((k) => k.endsWith(`|${view}`))) ? without(lastOf(view), brief) : { ...url, trains: params.trains ?? '' });
    }
    keepStep(spot, now);
    if (own.current) own.current = false;
    else if (!aim && textOf(without(now, brief)) !== textOf(lastOf(view))) save(view, { last: without(now, brief) });
  }, [text, turn]);
  const kept: Filter = Object.fromEntries(Object.entries(now).filter(([k]) => k === 'trains' || range.includes(k))), hard = Object.keys(without(now, Object.keys(kept))), on = hard.length > 0;
  const gone = Object.entries(url).filter(([k, v]) => valid[k] && !split(v).every(valid[k])), clear = () => apply(kept);
  const undo = on && <Btn sm quiet onClick={clear}>{hard.join() === 'q' ? '清除搜索' : '清除筛选'}</Btn>;
  const home = Object.keys(kept).length > 0 && <Btn sm quiet {...tip(see ? `回到${see.home}，并清除其他条件` : '回到本页默认的范围，并清除其他条件')} onClick={() => apply({})}>恢复默认</Btn>;
  return {
    on, clear, undo, home,
    count: (n, total = n, unit = '项') => <span class="found"><span class="num" role="status">{on || n < total ? sp(`${on ? '符合条件' : '当前显示'} ${n} ${unit}，共 ${Math.max(n, total)} ${unit}`) : sp(`共 ${n} ${unit}`)}</span>{undo}{home}</span>,
    menu: <Favourites view={view} now={now} apply={apply} />,
    note: (gone.length > 0 || lost) && (<Note
      tone="warn" title={lost || `${gone.length} 个筛选条件已失效，对应的内容已删除或归档，不会有匹配结果`}
      action={lost ? <Btn sm quiet onClick={() => setLost('')}>知道了</Btn> : <Btn sm onClick={() => apply({ ...now, ...Object.fromEntries(gone.map(([k, v]) => [k, split(v).filter(valid[k]).join()])) })}>移除失效条件</Btn>}
    />)
  };
}
/** 点开的一格：保存当前条件，应用、改名、覆盖、删除。存几十组也只占一个按钮 */
const Favourites = ({ view, now, apply }: { view: string; now: Filter; apply: (f: Filter) => void }) => {
  const favs = (prefOf(`favs:${view}`) as Favs | undefined) ?? [], text = textOf(now), any = text !== '[]', at = favs.find((x) => textOf(x.f) === text), full = favs.length >= MOST;
  const [name, setName] = useState(''), [edit, setEdit] = useState<{ was: string; name: string } | null>(null), [wrong, setWrong] = useState(''), [busy, setBusy] = useState(false);
  /** 存住了才算；没存住写明原因，填的名字还在 */
  const put = async (change: (l: Favs) => Favs, then: () => void) => {
    if (busy) return;
    setBusy(true);
    setWrong('');
    try {
      await keepPref<Favs>(`favs:${view}`, (l) => change(l ?? []));
      then();
    } catch (error) {
      setWrong(error instanceof Error ? error.message : '请重试');
    }
    setBusy(false);
  };
  const field = (value: string, label: string, set: (v: string) => void, done: () => void) => (
    <input class="in sm" value={value} maxLength={20} placeholder={label} aria-label={label} onInput={(e) => set(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && value.trim()) done(); }} />
  );
  return (<Pop width="320px" button={(p) => <button type="button" class="btn sm quiet favs-b" {...p}><span class="cut">{at ? `常用筛选：${at.name}` : '常用筛选'}</span>{icon('down', 12)}</button>}>
    {(shut) => {
      const add = () => { void put((l) => favWith(l, name.trim(), now), () => { setName(''); shut(); }); };
      const rename = () => { void (edit!.name.trim() === edit!.was ? setEdit(null) : put((l) => favWith(l, edit!.name.trim(), now, edit!.was), () => setEdit(null))); };
      return (<div class="favs" role="group" aria-label="常用筛选">
        {any && !at && (full
          ? <p class="cap t-warn">{`已有 ${favs.length} 组，达到上限。请先删除，或用当前条件覆盖其中一组`}</p>
          : <div class="cols-r">{field(name, '为当前条件命名', setName, add)}<Btn sm onClick={add} off={name.trim() ? null : '请填写名称'}>{busy ? '正在保存' : '保存'}</Btn></div>)}
        {!any && !favs.length && <p class="cap">设置筛选条件后，可在此保存，下次直接使用</p>}
        {wrong && <p class="cap t-bad" role="alert">{`未保存：${wrong}`}</p>}
        {favs.length > 0 && (<div class="favs-l">{favs.map((x) => (edit?.was === x.name
          ? <div key={x.name} class="cols-r">{field(edit.name, '常用筛选的名称', (v) => setEdit({ ...edit, name: v }), rename)}<Btn sm onClick={rename} off={edit.name.trim() ? null : '请填写名称'}>改名</Btn><Btn sm quiet onClick={() => { setWrong(''); setEdit(null); }}>取消</Btn></div>
          : (<div key={x.name} class="cols-r">
            <button type="button" class="mi one" aria-pressed={x === at} aria-label={`使用常用筛选：${x.name}`} onClick={() => { shut(); apply(x.f); }}><span class="cut">{x.name}</span>{x === at && icon('check', 14)}</button>
            {any && x !== at && <button type="button" class="lnk" aria-label={`用当前条件覆盖：${x.name}`} onClick={() => { void put((l) => l.map((y) => (y.name === x.name ? { ...y, f: now } : y)), () => undefined); }}>覆盖</button>}
            <button type="button" class="lnk" aria-label={`改名：${x.name}`} onClick={() => { setWrong(''); setEdit({ was: x.name, name: x.name }); }}>改名</button>
            <button type="button" class="lnk" aria-label={`删除：${x.name}`} onClick={() => { void put((l) => l.filter((y) => y.name !== x.name), () => undefined); }}>删除</button>
          </div>)))}</div>)}
      </div>);
    }}
  </Pop>);
};
