// 交付矩阵：一行一条需求或一项内容，一列一个班次。跟着页面一起滚，表头停在顶栏下面；列放不下时只横着滚，名字和结论两头不动。
import type { VNode } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { sp } from '../../plan/say.ts';
import type { Day, Id } from '../../plan/types.ts';
import { cn, cx, icon, plain, useFlash, useKeep, type Kids, type Where } from './kit.tsx';
import { Name, Status, Train } from './parts.tsx';
import { textW } from './timeline.tsx';

/** 一个格子两行：能不能赶上（text）、做到哪一步（note）。原因只写在最右一列，格子里只在悬停时出 */
export interface MxTarget {
  id: Id;
  /** 哪列火车 */
  train: Id;
  shift?: Id | null;
  /** 预计改期的：预计哪一班 */
  to?: Id | null;
  /** 已发布 已上车 已排期 预计改期 没排期 已撤出；一列里一个目标都没有就是不涉及，画一个小点 */
  state: string;
  text?: string;
  tone?: string | null;
  note?: string;
  /** note 的全句 */
  full?: string;
  why?: string;
  /** 不在图里的班次时，代替 note 写的 */
  off?: string;
  /** 没排期的：产品期望哪一班，那一格画虚框 */
  want?: Id | null;
  wantNote?: string;
  soft?: boolean;
  fromNote?: string;
}
/** 收起时一班写一句 */
export interface MxBrief {
  train: Id;
  shift?: Id | null;
  state: string;
  text: string;
  tone?: string | null;
  note?: string;
  n?: number;
  want?: Id | null
}
export interface MxRow {
  id: Id;
  name: Kids;
  to?: Where | null;
  sub?: Kids;
  verdict?: { text: Kids; why?: string; tone?: string | null } | null;
  targets?: MxTarget[];
  brief?: MxBrief[];
  children?: MxRow[];
}
export interface MxTrain {
  id: Id;
  name: string;
  short?: string;
  color: number;
  shifts: { id: Id; name: string; date: Day; done?: boolean }[]
}
export interface MatrixProps {
  trains: MxTrain[];
  rows: MxRow[];
  onCell?: (x: MxTarget) => void;
  /** 点开的目标，那一格画粗框 */
  cur?: Id | null | '';
  colW?: number;
  nameW?: number;
  sumW?: number;
  sumLabel?: string;
  name?: string;
  /** 第一列的标题 */
  none?: string;
  legend?: boolean;
}
/** 画在一列火车里的一块：占第几格到第几格（不含），从 0 数 */
interface Piece { from: number; to: number; node: VNode }
/** 一列火车：第一班是全表第几列；a～z 是露出来的几班 */
interface Lane { t: MxTrain; from: number; a: number; z: number }

const SHOW: Record<string, string> = { 没排期: '未排期', 预计改期: '预计延期' };
const KIND: Record<string, string> = { 已发布: 'done', 已上车: 'aboard', 已撤出: 'out', 没排期: 'none', 未排期: 'none' };
const unplanned = (s: string) => /没排期|未排期/.test(s);
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const px = (n: number) => n + 'px';
/** 一列最窄：“预计赶不上”连记号正好放下。状态字任何宽度都不截，放不下就少露一列 */
const LEAST = 112;
let seenW = 0, pen: CanvasRenderingContext2D | null = null;
/** 13px 半粗的字有多宽，表头里决定写全名还是短名 */
const long = (t: string) => {
  pen ??= document.createElement('canvas').getContext('2d')!;
  pen.font = `600 13px ${getComputedStyle(document.documentElement).fontFamily}`;
  return pen.measureText(t).width;
};
const sizeOf = (t: MxTrain) => Math.max(1, t.shifts.length);
const shiftOf = (x: MxTarget | MxBrief) => ('to' in x && x.state === '预计改期' && x.to) || x.shift;
const items = (el: Element) => [...el.querySelectorAll<HTMLElement>('a[href],button')];
// 没露出来的班次写哪一班：发布了的写“已发布”，改期的写“预计”，其余写“计划”；悬停和读屏写火车全名
const FAR: Record<string, string> = { 已发布: '已发布', 已上车: '已上车', 预计改期: '预计' };

export const Matrix = (props: MatrixProps) => {
  const { trains, rows, onCell, cur, colW, nameW, sumW, sumLabel = '按期情况及原因', name = 'mx', none, legend = true } = props;
  const [open, setOpen] = useKeep<Record<Id, boolean>>('mx:' + name, {});
  const box = useRef<HTMLDivElement>(null), top = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);
  const rove = useRef<HTMLElement | null>(null), [got, setW] = useState(0), [at, setAt] = useState(0);
  // 第一次画还没量到宽度：先用上次量的，没有就按窗口估，免得行被撑得很高、量完又缩回去
  const w = got || seenW || Math.max(720, Math.min(1158, document.documentElement.clientWidth - 242));
  if (got) seenW = got;
  useLayoutEffect(() => {
    const f = () => {
      if (box.current) setW(box.current.clientWidth);
    },
      o = new ResizeObserver(f);
    f();
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  // 每列一样宽。放不下时按整列露出来，不露半列；多出来的零头给结论列
  const least = colW || LEAST, ew = sumW ?? (w < 900 ? 196 : 220), n = trains.reduce((k, t) => k + sizeOf(t), 0);
  let nw = nameW ?? (w < 900 ? 176 : w > 1300 ? 280 : 220);
  // 就差几个像素能多露一列：从名字列匀出来
  const lack = least - ((w - nw - ew) % least);
  if (nameW == null && lack <= 16 && (w - nw - ew) / least < n) nw -= lack;
  const room = w - nw - ew, fit = Math.floor(room / n), big = fit < least, show = big ? Math.max(1, Math.floor(room / least)) : n;
  const cw = big ? Math.floor(room / show) : Math.min(colW || 136, fit), end = big ? w - nw - show * cw : ew;
  const cols = {
    gridTemplateColumns: `${px(nw)} ${trains.map((t) => px(sizeOf(t) * cw)).join(' ')} minmax(${px(end)}, 1fr)`,
    minWidth: big ? px(nw + n * cw + end) : undefined,
  };
  // 露出来的是第几列到第几列
  const lo = big ? Math.min(at, n - show) : 0, hi = lo + show - 1;

  // 点了按钮滚过去的：滚到位才重画。半路重画会把点的那个标签画没，浏览器就把滚动断在半路
  const goal = useRef<{ x: number; id?: Id } | null>(null), late = useRef(0);
  const move = () => {
    const b = body.current;
    if (!b) return;
    top.current!.scrollLeft = b.scrollLeft;
    if (goal.current == null) setAt(Math.round(b.scrollLeft / cw));
  };
  const land = () => {
    const g = goal.current, b = body.current;
    clearTimeout(late.current);
    goal.current = null;
    if (!b) return;
    if (g && Math.abs(b.scrollLeft - g.x) > 1) b.scrollLeft = g.x;
    move();
    if (g?.id) setTimeout(() => body.current?.querySelector<HTMLElement>(`[data-id="${g.id}"]`)?.focus({ preventScroll: true }), 0);
  };
  const to = (col: number, id?: Id) => {
    const b = body.current;
    if (!b) return;
    const x = Math.min(Math.max(0, col) * cw, b.scrollWidth - b.clientWidth);
    if (Math.abs(b.scrollLeft - x) < 2) return;
    goal.current = { x, id };
    clearTimeout(late.current);
    late.current = window.setTimeout(land, 700);
    b.scrollTo({ left: x, behavior: calm() ? 'auto' : 'smooth' });
  };
  const rest = () => {
    const b = body.current;
    if (goal.current) return land();
    if (b && big && Math.abs(b.scrollLeft - Math.round(b.scrollLeft / cw) * cw) > 1) to(Math.round(b.scrollLeft / cw));
  };
  useLayoutEffect(() => () => clearTimeout(late.current), []);
  useLayoutEffect(move, [big, cw]);
  // 从别处点过来的那一格在没露出来的班次里：先滚到眼前
  useLayoutEffect(() => {
    if (!big || !cur || !body.current) return;
    const x = rows.flatMap((r) => [r, ...r.children ?? []]).flatMap((r) => r.targets ?? []).find((y) => y.id === cur);
    let c = 0;
    for (const t of trains) {
      const i = x?.train === t.id ? t.shifts.findIndex((s) => s.id === shiftOf(x)) : -1;
      if (i >= 0) {
        c += i;
        if (c < lo || c > hi) body.current.scrollLeft = Math.max(0, c - show + 1) * cw;
        return;
      }
      c += sizeOf(t);
    }
  }, [cur, big]);

  // 键盘：Tab 只进出一次，里面用方向键走
  const keep = (el: HTMLElement | undefined) => {
    rove.current = el ?? null;
    items(body.current!).forEach((e) => { e.tabIndex = e === el ? 0 : -1; });
  };
  useLayoutEffect(() => {
    const l = items(body.current!);
    keep(rove.current && l.includes(rove.current) ? rove.current : l[0]);
  });
  const key = (e: KeyboardEvent) => {
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    const el = (e.target as Element).closest<HTMLElement>('a[href],button');
    if (!d || !el) return;
    const list = [...body.current!.querySelectorAll('.mx-r')], row = list.indexOf(el.closest('.mx-r')!);
    const mid = (x: Element) => {
      const r = x.getBoundingClientRect();
      return r.left + r.width / 2;
    };
    let next: HTMLElement | undefined;
    if (d[0]) {
      const l = items(list[row]);
      next = l[l.indexOf(el) + d[0]];
    } else {
      const x = mid(el);
      for (let i = row + d[1]; !next && list[i]; i += d[1])
        next = items(list[i]).sort((a, b) => Math.abs(mid(a) - x) - Math.abs(mid(b) - x))[0];
    }
    e.preventDefault();
    next?.focus();
  };

  let base = 0;
  const lanes: Lane[] = trains.map((t) => {
    const from = base, size = sizeOf(t);
    base += size;
    return { t, from, a: Math.max(lo - from, 0), z: Math.min(hi - from, size - 1) };
  });
  const seenLanes = lanes.filter((L) => L.a <= L.z), first = seenLanes[0], last = seenLanes[seenLanes.length - 1];
  const track = (t: MxTrain) => ({ gridTemplateColumns: `repeat(${t.shifts.length || 1}, minmax(0, 1fr))` });
  let dots = false, far = false; // 图例里要不要解释“不涉及”和箭头

  /** 点了滚过去的标签：“8.7 →” */
  const arrow = (right: boolean, text: string, hint: string, area: string | number, go: () => void) => {
    far = true;
    return (
      <button type="button" class={cx('mx-far num', right ? 'r' : 'l')} data-tip={hint} aria-label={hint} style={{ gridColumn: area }} onClick={go}>
        {!right && icon('arrow', 12)}<span class="cut">{text}</span>{right && icon('arrow', 12)}
      </button>
    );
  };
  const hint = (x: MxTarget | MxBrief, t: MxTrain, c: number) => sp(`${FAR[x.state] || '计划'} ${t.name} · ${t.shifts[c].name}`);
  const aim = (right: boolean, col: number, id?: Id) => () => to(right ? col - show + 1 : col, id);
  // 整列火车都没露出来的，写在最靠边那一列：“A · 3 月班 →”。free：靠边连着空了几格，字长就占过去
  const away = (r: MxRow, right: boolean, free: number) => {
    const E = right ? last : first, area = right ? `${E.z - free + 2} / ${E.z + 2}` : `${E.a + 1} / ${E.a + free + 1}`;
    const all: (MxTarget | MxBrief)[] = r.brief || r.targets || [];
    const gone = lanes.filter((L) => L.a > L.z && (right ? L.from > hi : L.from < lo));
    for (const L of right ? gone : gone.slice().reverse()) {
      const near = all.filter((x) => x.train === L.t.id)
        .map((x) => ({ x, c: L.t.shifts.findIndex((s) => s.id === shiftOf(x)) }))
        .filter((k) => k.c >= 0)
        .sort((a, b) => a.c - b.c)[0];
      if (!near) continue;
      const { x, c } = near, text = sp(`${L.t.short || L.t.name} · ${L.t.shifts[c].name}`);
      return arrow(right, text, hint(x, L.t, c), area, aim(right, L.from + c, 'id' in x ? x.id : undefined));
    }
    // 没排期的没有自己那一格，写在哪几列：“A、B未排期 →”，写不下就缩短，全名在提示里。点了滚到期望的那一班，没期望就滚到那列火车
    const off = gone
      .map((L) => ({ L, l: all.filter((x) => x.train === L.t.id && unplanned(x.state || x.text || '')) }))
      .filter((k) => k.l.length);
    if (!off.length) return null;
    const { L, l } = right ? off[0] : off[off.length - 1], c = Math.max(0, L.t.shifts.findIndex((s) => s.id === l[0].want));
    const full = sp(`${off.map((k) => k.L.t.short || k.L.t.name).join('、')}未排期`);
    const text = [full, `${off.length} 列火车未排期`].find((s) => textW(s) + 50 <= free * cw) || '未排期';
    return arrow(right, text, full, area, aim(right, L.from + c, 'id' in l[0] ? l[0].id : undefined));
  };

  /** 收起的一行：一班一句，没有自己那一列的合成“另有几个” */
  const briefs = (r: MxRow, L: Lane, list: MxBrief[], hidden: (c: number, x: MxBrief) => Piece[]): Piece[] => {
    const { t, a, z } = L, col = (b: MxBrief) => t.shifts.findIndex((s) => s.id === b.shift);
    const out: Piece[] = [], used = new Set<number>(), count: Record<string, number> = {};
    for (const b of list) if (col(b) < 0) count[b.state || b.text] = (count[b.state || b.text] || 0) + (b.n || 1);
    const sum = Object.entries(count).map(([k, c]) => `${c} 个${SHOW[k] || k}`).join('、');
    const shown = list.filter((b) => col(b) >= a && col(b) <= z);
    shown.forEach((b) => used.add(col(b)));
    // 没有自己那一列的（早发布了、没排期），写在最宽的空档里；没有空档就跟在最后一格下面
    let gap: [from: number, to: number] | null = null;
    for (let i = a, s = -1; i <= z + 1; i++) {
      if (i <= z && !used.has(i)) {
        if (s < 0) s = i;
      } else if (s >= 0) {
        if (!gap || i - s > gap[1] - gap[0]) gap = [s, i];
        s = -1;
      }
    }
    const go = () => setOpen({ ...open, [r.id]: !open[r.id] });
    shown.forEach((b, i) => {
      const more = sum && !gap && i === shown.length - 1 ? `另有 ${sum}` : '', c = col(b);
      out.push({
        from: c,
        to: c + 1,
        node: (
          <button type="button" class="mx-b" style={{ gridColumn: c + 1 }} data-tip={`${[b.note, more].filter(Boolean).join('，')}\n查看明细`} onClick={go}>
            <Status text={b.text} tone={b.tone} />
            <small>{more || b.note}</small>
          </button>
        ),
      });
    });
    for (const b of list)
      if (col(b) >= 0 && !shown.includes(b)) {
        const p = hidden(col(b), b);
        p.forEach((x) => used.add(x.from));
        out.push(...p);
      }
    if (sum && gap) {
      let [s, e] = gap;
      while (s < e - 1 && used.has(e - 1)) e--;
      if (!used.has(s))
        out.push({
          from: s,
          to: e,
          node: (<button type="button" class="mx-b sum" style={{ gridColumn: `${s + 1} / ${e + 1}` }} onClick={go}>
              <small>{`${shown.length ? '另有 ' : ''}${sum}`}</small>
            </button>),
        });
    }
    return out;
  };
  const targets = (r: MxRow, L: Lane, list: MxTarget[], hidden: (c: number, x: MxTarget) => Piece[]): Piece[] => {
    const { t, a, z } = L, seen = a <= z, inside = (c: number) => c >= a && c <= z;
    const col = (id?: Id | null) => t.shifts.findIndex((s) => s.id === id);
    const wide = seen ? `${a + 1} / ${z + 2}` : '1 / -1';
    return list.flatMap((x): Piece[] => {
      const p = col(x.shift), f = x.state === '预计改期' ? col(x.to) : -1, two = p >= 0 && f >= 0 && p !== f, on = !!cur && x.id === cur;
      if (two ? !inside(p) && !inside(f) : p >= 0 && !inside(p)) return hidden(two ? f : p, x);
      const cell = { x, t, onCell, row: plain(r.name) };
      if (two) return [{ from: Math.min(p, f), to: Math.max(p, f) + 1, node: <Moved key={x.id} {...cell} p={p} f={f} on={on} /> }];
      // 没排期、产品写了期望的：“没排期”的虚框照旧横跨整列火车，“期望班次”嵌在里面它自己那一格；只露一列时写在一格里
      const wish = x.want && seen && unplanned(x.state) ? col(x.want) : -1;
      if (inside(wish)) {
        const l = wish - a, right = z - wish, size = z - a + 1, note = ['期望班次', x.wantNote].filter(Boolean).join('，');
        if (size === 1) {
          const fits = textW(note) + 26 <= cw; // 放不下就只写“期望班次”，整句进提示
          const y = { ...x, note: fits ? note : '期望班次', why: fits ? x.why : [note, x.why].filter(Boolean).join('\n') };
          return [{ from: a, to: z + 1, node: <Cell key={x.id} {...cell} x={y} place={wide} on={on} /> }];
        }
        const pad = right >= l ? { padL: (100 * (l + 1)) / size } : { padR: (100 * (right + 1)) / size };
        return [
          { from: a, to: z + 1, node: <Cell key={x.id} {...cell} {...pad} place={wide} on={on} /> },
          { from: wish, to: wish + 1, node: <Wish key={x.id + 'w'} {...cell} at={wish} /> },
        ];
      }
      if (unplanned(x.state)) return [{ from: a, to: z + 1, node: <Cell key={x.id} {...cell} place={wide} on={on} /> }];
      const c = p >= 0 ? p : seen ? a : 0;
      return [{ from: c, to: c + 1, node: <Cell key={x.id} {...cell} at={p} place={c + 1} on={on} /> }];
    });
  };
  const cell = (r: MxRow, L: Lane): Kids => {
    const { t, a, z, from } = L, seen = a <= z, used = new Set<number>();
    // 排在没露出来的班次里：在这列火车最靠边的那一格写“8.7 →”，点了滚过去
    const hidden = (c: number, x: MxTarget | MxBrief): Piece[] => {
      const right = c > z, slot = right ? z : a;
      if (!seen || used.has(slot)) return [];
      used.add(slot);
      const node = arrow(right, sp(t.shifts[c].name), hint(x, t, c), slot + 1, aim(right, from + c, 'id' in x ? x.id : undefined));
      return [{ from: slot, to: slot + 1, node }];
    };
    const brief = r.brief?.filter((b) => b.train === t.id) ?? [], own = r.brief ? [] : (r.targets ?? []).filter((x) => x.train === t.id);
    if (r.brief)
      for (const b of brief) {
        const c = t.shifts.findIndex((s) => s.id === b.shift);
        if (c >= a && c <= z) used.add(c);
      }
    const list = brief.length ? briefs(r, L, brief, hidden) : targets(r, L, own, hidden), blank = !brief.length && !own.length;
    if (blank) dots = true;
    const dot = <i class="mx-na" role="img" aria-label="不涉及" style={{ gridColumn: seen ? `${a + 1} / ${z + 2}` : '1 / -1' }} />;
    if (!big || !seen) return blank ? dot : list.map((p) => p.node);
    const taken = new Set<number>(), out = list.map((p) => p.node);
    for (const p of list) for (let i = p.from; i < p.to; i++) taken.add(i);
    const free = (i: number, d: 1 | -1) => {
      let k = 0;
      for (; i >= a && i <= z && !taken.has(i); i += d) k++;
      return k;
    };
    if (L === last && !taken.has(z)) {
      const k = free(z, -1), some = L === first ? Math.ceil(k / 2) : k, v = away(r, true, some);
      if (v) {
        out.push(v);
        for (let i = 0; i < some; i++) taken.add(z - i);
      }
    }
    if (L === first && !taken.has(a)) {
      const v = away(r, false, free(a, 1));
      if (v) out.push(v);
    }
    return blank && !out.length ? dot : out;
  };

  const row = (r: MxRow, kid: boolean) => {
    let v = r.verdict;
    // 一行状态一行说明：“都赶得上”／“3 月 31 日全好”
    if (v && !v.why && typeof v.text === 'string' && v.text.includes('，')) {
      const i = v.text.indexOf('，');
      v = { ...v, text: v.text.slice(0, i), why: v.text.slice(i + 1) };
    }
    const title = plain(r.name), on = !!open[r.id];
    return (<div class={cx('mx-r', cur && r.targets?.some((x) => x.id === cur) && 'on')} key={r.id} style={cols} role="row">
        <div class={cx('mx-n', kid && 'kid')} role="rowheader">
          {r.children && (
            <button
              type="button"
              class="exp"
              aria-expanded={on}
              aria-label={sp(`${on ? '收起' : '展开'}：${title}`)}
              onClick={() => setOpen({ ...open, [r.id]: !on })}
            >
              {icon('right', 14)}
            </button>
          )}
          <div data-tip={title} data-cut><Name to={r.to} class="l2">{r.name}</Name></div>
          {r.sub && <span class="cap">{r.sub}</span>}
        </div>
        {lanes.map((L) => <div class="mx-t" key={L.t.id} data-t={L.t.color} style={track(L.t)} role="cell">{cell(r, L)}</div>)}
        <div class="mx-e" role="cell">
          {v && (typeof v.text !== 'string' ? v.text : (
            <>
              <span data-tip={v.text} data-cut><Status text={v.text} tone={v.tone} /></span>
              {v.why && <small class="cut" data-tip={v.why} data-cut>{v.why}</small>}
            </>
          ))}
        </div>
      </div>);
  };
  const lines = rows.flatMap((r) => [row(r, false), ...(r.children && open[r.id] ? r.children.map((k) => row(k, true)) : [])]);
  const head = ({ t, from, a, z }: Lane) => {
    const seen = big && a <= z;
    const has = seen ? (z - a + 1) * cw - (from + z === hi && hi < n - 1 ? 16 : 0) : t.shifts.length * cw;
    const cut = t.short && long(t.name) + 42 > has; // 42：色块和两边的空
    return (<div
        class="mx-th"
        key={t.id}
        role="columnheader"
        aria-label={t.name}
        data-tip={t.name}
        data-cut={cut ? undefined : true}
        style={seen ? { '--tw': px(has) } : undefined}
      >
        <Train color={t.color} name={cut ? t.short : t.name} />
        <div class="mx-tr" style={track(t)}>
          {t.shifts.map((s) => <span key={s.id} class={s.done ? 'gone' : ''}><b class="num">{s.name}</b>{`${cn(s.date)}${s.done ? '已发布' : '发布'}`}</span>)}
        </div>
      </div>);
  };
  const edges = ([['l', '左侧', lo, { left: px(nw) }], ['r', '右侧', n - 1 - hi, { right: px(end) }]] as const).filter((e) => big && e[2] > 0);
  return (<div class={cx('mx', big && 'big')} ref={box} role="table" style={{ '--nw': px(nw), '--ew': px(end) }}>
      <div class="mx-top">
        <div class="mx-hs" ref={top}>
          <div class="mx-h" style={cols} role="row">
            <div role="columnheader">{none || '交付内容'}</div>
            {lanes.map(head)}
            <div role="columnheader">{sumLabel}</div>
          </div>
        </div>
        {edges.map(([side, word, left, style]) => (
          <button
            type="button"
            key={side}
            class={'mx-go ' + side}
            style={style}
            aria-label={`${word}还有 ${left} 个班次`}
            data-tip={`${word}还有 ${left} 个班次`}
            onClick={() => to(side === 'l' ? lo - Math.max(1, show - 1) : lo + Math.max(1, show - 1))}
          >
            {icon(side === 'l' ? 'left' : 'right', 14)}
          </button>
        ))}
      </div>
      <div class="mx-w">
        <div
          class="mx-s"
          ref={body}
          onScroll={big ? move : undefined}
          onScrollEnd={big ? rest : undefined}
          onKeyDown={key}
          onFocusIn={(e) => {
            const el = (e.target as Element).closest<HTMLElement>('a[href],button');
            if (el) keep(el);
          }}
        >
          {lines}
        </div>
        {edges.map(([side, , , style]) => <i key={side} class={'mx-fade ' + side} style={style} />)}
      </div>
      {legend && (
        <div class="panel-f legend">
          <span>单元格上行：按期情况；下行：当前进度，回复情况仅统计已派发的组</span>
          {dots && <span><i class="mx-na" />不涉及</span>}
          {far && <span><span class="mx-far num">8.7{icon('arrow', 12)}</span>位于未显示的列，点击可定位</span>}
        </div>
      )}
    </div>);
};

interface BoxProps { x: MxTarget; t: MxTrain; row: string; onCell?: (x: MxTarget) => void }
interface Face {
  cls?: string;
  area: string | number;
  at: number;
  one: string;
  two?: string;
  mark?: { t?: string; tone?: string | null };
  on?: boolean;
  padL?: number;
  padR?: number;
  fixed?: boolean
}
/** 一个格子的样子。fixed：计划那一格、期望那一格，不是目标现在的位置，点了一样，但不拿来认 */
const face = ({ x, t, row, onCell }: BoxProps, flash: string, { cls, area, at, one, two, mark, on, padL, padR, fixed }: Face) => {
  const long = two ? two === x.note && x.full || two : '', shift = t.shifts[at];
  const label = sp(
    `${row}，${t.name}${shift ? ` · ${shift.name}` : ''}，${long.startsWith(one) ? long : [one, long].filter(Boolean).join('，')}`
  );
  const same = {
    class: cx('mx-c', cls, flash),
    'data-id': fixed ? undefined : x.id,
    'data-tip': [two === x.note && x.full !== two && x.full, x.why].filter(Boolean).join('\n') || undefined,
    'aria-label': label,
    style: { gridColumn: area, paddingLeft: padL && `calc(${padL}% + 4px)`, paddingRight: padR && `calc(${padR}% + 4px)` },
  };
  const kids = <>{mark ? <Status text={one} {...mark} /> : <span class="st">{one}</span>}{two && <small>{two}</small>}</>;
  return onCell
    ? <button type="button" {...same} aria-pressed={!!on} onClick={() => onCell(x)}>{kids}</button>
    : <div {...same}>{kids}</div>;
};
const useMoved = (x: MxTarget) => useFlash([x.shift, x.to, x.state]);
function Cell({ at = -1, place, on, padL, padR, ...p }: BoxProps & {
  at?: number;
  place: string | number;
  on: boolean;
  padL?: number;
  padR?: number
}) {
  const { x } = p, flash = useMoved(x);
  return face(p, flash, {
    cls: KIND[x.state],
    area: place,
    at,
    one: x.text || SHOW[x.state] || x.state,
    two: at < 0 && x.off ? x.off : x.note,
    mark: { tone: x.tone },
    on, padL, padR,
  });
}
function Wish({ at, ...p }: BoxProps & { at: number }) {
  return face(p, useMoved(p.x), { cls: 'wish', area: at + 1, at, one: '期望班次', two: p.x.wantNote, fixed: true });
}
/** 预计赶不上：计划这班 → 预计这班 */
function Moved({ p, f, on, ...b }: BoxProps & { p: number; f: number; on: boolean }) {
  const { x } = b, flash = useMoved(x), lo = Math.min(p, f), hi = Math.max(p, f), soft = x.soft && 'soft';
  return (<>
      {face(b, flash, { cls: 'from', area: p + 1, at: p, one: '计划班次', two: x.fromNote || '预计延期', fixed: true })}
      <i class={cx('mx-ar', soft)} aria-hidden="true" style={{ gridColumn: `${lo + 1} / ${hi + 2}`, margin: `0 ${50 / (hi - lo + 1)}%` }} />
      {face(b, flash, { cls: cx('to', soft, f < p && 'back'), area: f + 1, at: f, one: '预计班次', two: x.note, mark: { t: soft ? 'warn' : 'bad' }, on })}
    </>);
}
