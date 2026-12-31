// 小组件：记号、按钮、面板、表格、表单里的各种输入。画图的在 charts.tsx，抽屉在 drawer.tsx。
import {
  Fragment, isValidElement, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type InputHTMLAttributes, type SelectHTMLAttributes,
  type TextareaHTMLAttributes
} from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { say, sp } from '../../plan/say.ts';
import type { Day, Id } from '../../plan/types.ts';
import { linkNow, session, type Done, type Trouble as Fault } from '../client.ts';
import {
  back as goBack, can, clauses, cn, cx, from, hrefOf, icon, markOf, names, plain, termOf, tip, to as goto, toRow, useFlash, useKeep, whole, wk,
  type Kids, type Params, type Todo as Todo_, type Where
} from './kit.tsx';
import { NAV } from './nav.ts';
import { open, receipt, signIn, type Group, type GroupRow, type Slip, type Vals } from './stack.ts';
import { act as core, store } from './store.ts';
import { mouse, tipPin, tipShow } from './tips.ts';

type Rest<T> = Omit<T, 'label' | 'icon' | 'value' | 'onChange' | 'options' | 'type'> & { [data: `data-${string}`]: unknown };
type ButtonRest = Rest<ButtonHTMLAttributes<HTMLButtonElement>>;
type InputRest = Rest<InputHTMLAttributes<HTMLInputElement>>;

let uid = 0;
const useId = () => {
  const r = useRef('');
  return r.current ||= 'u' + ++uid;
};

/* ───── 状态：字 + 形状 + 颜色。直接写统一说法的字，记号自己配 ───── */

const line = (d: string, c: string, w = 1.6) => (
  <path d={d} fill="none" stroke={c} stroke-width={w} stroke-linecap="round" stroke-linejoin="round" />
);
const ring = (c: string, r = 5.7, w = 1.5, dash?: string) => (
  <circle cx={7} cy={7} r={r} fill="none" stroke={c} stroke-width={w} stroke-dasharray={dash} />
);
const solid = (d: string, c: string, w: number) => <path d={d} fill={c} stroke={c} stroke-width={w} stroke-linejoin="round" />;
const HALF = 'M7 3.300a3.700 3.700 0 0 1 0 7.400z', MOST = 'M7 3.300a3.700 3.700 0 1 1-3.700 3.700H7z';
const pie = (c: string, d: string) => [ring(c), <path d={d} fill={c} />];
const MARK: Record<string, [color: string, draw: (c: string) => Kids]> = {
  ok: ['--ok-mark', (c) => [ring(c, 5.8, 1.6), line('M4.5 7.2 6.3 9l3.3-3.7', c)]],
  warn: [
    '--warn-mark',
    (c) => [solid('M7 1.700 13 12.300H1z', c, 1.4), line('M7 5.600v3', '#fff', 1.7), line('M7 10.700v.010', '#fff', 1.7)],
  ],
  bad: [
    '--bad-mark',
    (c) => [solid('M7 1 13 7 7 13 1 7z', c, 1.6), line('M7 4.200v3.200', '#fff', 1.7), line('M7 9.700v.010', '#fff', 1.7)],
  ],
  gap: ['--warn-mark', (c) => [line('M1.500 4.500h7', c, 2.4), line('M5.500 9.500h7', c, 2.4)]],
  open: ['--ink-3', (c) => ring(c, 5.6, 1.5, '2.6 2.3')],
  done: ['--navy', (c) => [<circle cx={7} cy={7} r={6.4} fill={c} />, line('M4.400 7.200 6.200 9l3.400-3.800', '#fff', 1.7)]],
  late: ['--ink-2', (c) => line('M1.500 7h8M6.800 4.200 9.600 7l-2.800 2.800M12.300 3v8', c)],
  early: ['--ink-2', (c) => line('M12.500 7h-8M7.200 4.200 4.400 7l2.800 2.800M1.700 3v8', c)],
  same: ['--ink-2', (c) => line('M2.500 5h9M2.500 9h9', c)],
  plan: ['--navy', (c) => [ring(c), <circle cx={7} cy={7} r={2} fill={c} />]],
  back: ['--warn-mark', (c) => line('M5.500 2.200 2.300 5.200l3.200 3M2.600 5.200h5.600a3.300 3.300 0 0 1 0 6.600H4.800', c, 1.7)],
  out: ['--ink-4', (c) => [ring(c), line('M4.500 7h5', c)]],
  p0: ['--ink-3', (c) => ring(c)],
  p1: ['--navy', (c) => pie(c, MOST)],
  p2: ['--navy', (c) => pie(c, HALF)],
  p3: ['--navy', (c) => pie(c, MOST)],
};
export const Mark = ({ t = 'open', size = 14 }: { t?: string; size?: number }) => {
  const [color, draw] = MARK[t] ?? MARK.open;
  return <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden="true">{draw(`var(${color})`)}</svg>;
};
const TONED: Record<string, string> = { bad: 'bad t-bad', warn: 'warn t-warn', gap: 'warn t-warn', back: 'warn t-warn' };
export interface StatusProps {
  /** 多半是字；页面按几段拆开的，要自己给 t */
  text?: Kids;
  t?: string;
  tone?: string | null;
  wrap?: boolean;
  tip?: string | null | false;
  children?: Kids;
}
export const Status = ({ text, t, tone, wrap, children, tip: more }: StatusProps) => {
  const m = t || markOf(String(text), tone);
  return (<span class={cx('st', TONED[m], wrap && 'wrap')} {...tip(more)} tabIndex={more ? 0 : undefined}>
      <Mark t={m} />
      <span>{text}{children}</span>
    </span>);
};
export const Tag = ({ tone, tip: more, children }: { tone?: string; tip?: string | null | false; children?: Kids }) => (
  <span class={cx('tag', tone)} {...tip(more)} tabIndex={more ? 0 : undefined}>{children}</span>
);
export interface TrainProps { color?: number; name: Kids; shift?: string; date?: string }
/** 火车：色块 + 名字。颜色号 1～7 由数据给，0 是不随火车的工作 */
export const Train = ({ color = 0, name, shift, date }: TrainProps) => (<span class="train">
    <i class="sw" data-t={color} />
    <span class="cut">{name}{shift && ' ' + shift}{date && <span class="mut">{`（${date}）`}</span>}</span>
  </span>);
/** 生词就地解释：虚线下划线，悬停、聚焦、点一下都能看。没有解释的词就是普通字 */
export const Term = ({ k, children }: { k: string; children?: Kids }) => {
  const t = termOf(k);
  return t
    ? <span class="term" tabIndex={0} {...tip(t)} onClick={(e) => tipShow(e.currentTarget)}>{children || k}</span>
    : <span>{children || k}</span>;
};
const WORDS = /RR|SR|AR|部件版本|合入|封版|上车|众测|全量测试/g;
/** 一句话里的生词自己标出来，每个词只标第一次 */
export const Terms = ({ text }: { text: string }) => {
  const seen = new Set<string>(), out: Kids[] = [];
  let i = 0;
  for (const { 0: w, index } of text.matchAll(WORDS)) {
    if (seen.has(w)) continue;
    seen.add(w);
    out.push(text.slice(i, index), <Term k={w} />);
    i = index + w.length;
  }
  return <span>{out}{text.slice(i)}</span>;
};
export interface ClipProps { n?: 1 | 2; tag?: 'span' | 'div' | 'p' | 'b' | 'small'; text?: string | null; class?: string; children?: Kids }
/** 最多几行，放不下省略，悬停看全 */
export const Clip = ({ n = 2, tag: Box = 'span', text, class: c, children }: ClipProps) => (
  <Box class={cx(n === 1 ? 'cut' : 'l2', c)} data-tip={text || plain(children)} data-cut>{children ?? whole(text)}</Box>
);
export const Diff = ({ from: was, to: now }: { from?: Kids; to?: Kids }) => (
  was === now || was == null
    ? <span>{now}{was === now && was != null && <span class="cap">　不变</span>}</span>
    : <span class="diff"><del>{was}</del><i aria-label="改为">→</i><ins>{now}</ins></span>
);
/** 数变了亮一下 */
export const Live = ({ v, tag: Box = 'span', class: c, children }: {
  v?: Kids;
  tag?: 'span' | 'b' | 'div';
  class?: string;
  children?: Kids
}) => (<Box class={cx(c, useFlash(v === undefined ? plain(children) : v))}>{children ?? v}</Box>);
export const Progress = ({ done, total, unit = '' }: { done: number; total: number; unit?: string }) => (<span class="prog">
    {total <= 8
      ? <span class="prog-b" aria-hidden="true">{Array.from({ length: total }, (_, i) => <i key={i} class={i < done ? 'on' : ''} />)}</span>
      : <span class="prog-l" aria-hidden="true"><i style={{ width: `${(done / total) * 100}%` }} /></span>}
    <span class="num">{`${done}/${total}`}{unit && ' ' + unit}</span>
  </span>);

/* ───── 按钮、链接 ───── */

export interface BtnProps extends Omit<ButtonRest, 'onClick'> {
  pri?: boolean | null;
  quiet?: boolean;
  sm?: boolean;
  danger?: boolean;
  icon?: string | null | false;
  /** 没权限：写谁能办。有它就按不动，悬停、聚焦、点一下都说原因 */
  why?: string | null | false;
  /** 没填够、没东西可办：也写原因，但不是权限的事，不画锁 */
  off?: string | null | false;
  href?: string;
  to?: Where | null;
  label?: string;
  type?: 'button' | 'submit';
  // 普通链接也用它，事件只当通用的
  onClick?: ((e: MouseEvent & { currentTarget: HTMLElement }) => void) | null | false;
  children?: Kids;
}
export const Btn = (props: BtnProps) => {
  const { pri, quiet, sm, danger, icon: ic, why, off, href, to, onClick, children, label, type = 'button', ...rest } = props;
  const url = href || hrefOf(to), cls = cx('btn', pri && 'pri', quiet && 'quiet', sm && 'sm', danger && 'danger');
  const inner = <>{ic && icon(ic, sm ? 14 : 16)}{children}</>;
  if (why)
    return (
      <button type="button" class={cls} aria-disabled="true" aria-label={label} {...tip(why)} onClick={(e) => tipPin(e.currentTarget)}>
        {icon('lock', 14)}{children}
      </button>
    );
  if (off)
    return (
      <button type="button" class={cls} aria-disabled="true" aria-label={label} {...tip(off)} onClick={(e) => tipShow(e.currentTarget)}>
        {inner}
      </button>
    );
  return url
    ? <a class={cls} href={url} aria-label={label} {...rest as AnchorHTMLAttributes<HTMLAnchorElement>}>{inner}</a>
    : <button type={type} class={cls} onClick={onClick || undefined} aria-label={label} {...rest}>{inner}</button>;
};
export interface ActProps extends Omit<BtnProps, 'type'> {
  /** core 给的按钮，直接传 */
  act?: Todo_;
  /** 没有 act 时写哪个操作、带什么 */
  type?: string;
  payload?: Vals;
  /** 办成了：把已经办的从勾选里去掉 */
  onDone?: (r: Slip) => void;
}
/** 写操作按钮：先问能不能办，能办就开抽屉，不能办就写原因 */
export const Act = ({ act, type = act?.type ?? '', payload = act?.payload, children = act?.label, onDone, ...rest }: ActProps) => {
  // 要填的底座都带好了，点一下就办
  if (act?.once) return <Do sm={false} {...rest} type={type} payload={payload} vals={payload}>{children}</Do>;
  const c = can(type, payload);
  return <Btn {...rest} why={c.ok ? null : c.reason} onClick={() => open(type, payload, null, onDone)}>{children}</Btn>;
};
export interface DoProps extends Omit<BtnProps, 'type'> { type: string; payload?: Vals; vals?: Vals; onDone?: (r: Done) => void }
/** 一下就办的：不开抽屉，直接存，原处出回执。存不了（要填东西、要写原因）就打开抽屉 */
export const Do = ({ type, payload, vals, onDone, children, ...rest }: DoProps) => {
  const c = can(type, payload), [busy, setBusy] = useState(false);
  const go = async (e: MouseEvent) => {
    // 办完这一行就没了，下一行顶上来：双击的第二下不能算到它头上
    if (e.detail > 1 || busy) return;
    if (c.code === 'me') return open(type, payload);
    setBusy(true);
    const r = await core.commit(type, { ...payload, ...core.form(type, payload).vals, ...vals });
    setBusy(false);
    if (r.ok) (onDone ?? receipt)(r.receipt);
    else open(type, payload, r.trouble.code === 'check' ? null : r.trouble);
  };
  return <Btn sm {...rest} aria-busy={busy} why={c.ok ? null : c.reason} onClick={go}>{children}</Btn>;
};
export interface ActsProps { acts?: Todo_[]; more?: Todo_[]; sm?: boolean; dots?: boolean; pri?: boolean; keep?: number }
/** 一组 core 给的按钮。放在行里（sm）只露第一个，其余和 more 一起收进 ···；要多露几个写 keep */
export const Acts = ({ acts = [], more = [], sm, dots = sm, pri = true, keep = dots ? 1 : acts.length }: ActsProps) => {
  const rest = [...acts.slice(keep), ...more];
  return (<span class="acts">
      {acts.slice(0, keep).map((a) => <Act key={a.type + a.label} act={a} sm={sm} pri={pri && a.primary} />)}
      {rest.length > 0 && <More acts={rest} sm={dots} />}
    </span>);
};
// 往回收的，排在最后、隔一条线、字用红的
const LAST = ['train.stop', 'train.archive', 'train.remove', 'shift.remove', 'target.withdraw', 'task.cancel'];
/** 页头上写“更多 ▾”；行里（sm）全站都是同一个 ···，label 只拿来念和悬停 */
export const More = ({ acts: all, sm, label = '更多', boxed }: { acts: (Todo_ & { /** 不是操作，去某一页 */ go?: () => void })[]; sm?: boolean; label?: string; /** 和旁边的按钮一样带框 */ boxed?: boolean }) => {
  const end = all.filter((a) => LAST.includes(a.type)), acts = [...all.filter((a) => !LAST.includes(a.type)), ...end];
  return (<Pop
      width="220px"
      button={(p) => (sm
        ? <button type="button" class="icon-btn sm dots" aria-label={label} data-tip={label} {...p}>{icon('more')}</button>
        : <button type="button" class={boxed ? 'btn sm' : 'btn quiet'} {...p}>{label}{icon('down', 12)}</button>)}
    >
      {(shut) => acts.map((a) => {
        const c = a.go ? { ok: true, reason: '' } : can(a.type, a.payload);
        return (
          <button
            type="button"
            key={a.type + a.label}
            class={cx('mi one', c.ok && end.includes(a) && 'red', end.length < acts.length && a === end[0] && 'cutoff')}
            aria-disabled={c.ok ? undefined : 'true'}
            {...tip(c.ok ? null : c.reason)}
            onClick={(e) => {
              if (!c.ok) return tipPin(e.currentTarget);
              shut();
              if (a.go) a.go();
              else open(a.type, a.payload);
            }}
          >
            {a.label}{!c.ok && icon('lock', 12)}
          </button>
        );
      })}
    </Pop>);
};
export const IconBtn = ({ icon: ic, label, sm, ...rest }: ButtonRest & { icon: string; label: string; sm?: boolean }) => (
  <button type="button" class={cx('icon-btn', sm && 'sm')} aria-label={label} data-tip={label} {...rest}>{icon(ic)}</button>
);
const putText = async (text: string) => {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  // 内网多半用 http 打开，浏览器这时不给 navigator.clipboard，只能选中再复制
  const box = document.createElement('textarea'), was = document.activeElement;
  box.value = text;
  box.style.cssText = 'position:fixed;opacity:0';
  document.body.append(box);
  box.select();
  const done = document.execCommand('copy');
  box.remove();
  if (was instanceof HTMLElement) was.focus();
  if (!done) throw new Error('copy');
};
export interface CopyProps extends Omit<BtnProps, 'onClick'> { /** 点的时候才算 */ text: () => string }
/** 把一段字复制给别人：结果写在按钮上，不另弹提示 */
export const Copy = ({ text, children = '复制', ...rest }: CopyProps) => {
  const [done, set] = useState<string | null>(null);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => set(null), 2400);
    return () => clearTimeout(t);
  }, [done]);
  const go = () => { putText(text()).then(() => set('已复制'), () => set('复制失败，请重试')); };
  return <Btn sm {...rest} icon={done === '已复制' ? 'check' : undefined} onClick={go}><span aria-live="polite">{done ?? children}</span></Btn>;
};
export interface GoProps { to?: Where | null; href?: string; onClick?: (e: MouseEvent) => void; class?: string; children?: Kids }
export const Go = ({ to, href, onClick, children }: GoProps) => (
  onClick
    ? <button type="button" class="go" onClick={onClick}>{children}{icon('right', 12)}</button>
    : <a class="go" href={href || hrefOf(to)}>{children}{icon('right', 12)}</a>
);
export const Name = ({ to, href, onClick, children, class: c }: GoProps) => {
  const url = href || hrefOf(to), cls = cx('name', c);
  if (url) return <a class={cls} href={url}>{children}</a>;
  return onClick ? <button type="button" class={cls} onClick={onClick}>{children}</button> : <span class={cls}>{children}</span>;
};

/* ───── 页头、面板 ───── */

export interface HeadProps {
  /** 跟在面包屑后面的小字。只给 '团队 · 客户端组' 也行，前半截自己变成返回 */
  crumb?: Kids;
  /** 这一页是谁 */
  obj?: Kids;
  /** 结论，页面第一行 */
  say: Kids;
  sub?: Kids;
  /** 最多一个 pri */
  actions?: Kids;
  /** 上一级 */
  back?: { label: string; to: readonly [page: string, params?: Params] };
}
/** 面包屑全站一个样子：“‹ 上一级 · 这一页” */
export const Head = ({ crumb, obj, say: title, sub, actions, back }: HeadProps) => {
  const two = !back && typeof crumb === 'string' ? crumb.split(' · ') : [];
  const up = two.length > 1 && NAV.find(([, name]) => name === two[0]);
  if (up) {
    back = { label: up[1], to: [up[0]] };
    crumb = two.slice(1).join(' · ');
  }
  return (<header class="head">
      <div class="head-t">
        <div class="crumb">
          {back && <button type="button" onClick={() => goBack(...back!.to)}>{icon('left', 14)}{up ? back.label : from() || back.label}</button>}
          {back && <span aria-hidden="true">·</span>}
          {obj && <Clip n={1} class="obj" text={plain(obj)}>{obj}</Clip>}
          {back && !obj && typeof crumb === 'string' ? <span class="obj">{crumb}</span> : crumb}
        </div>
        <h1 class="say">{clauses(title)}</h1>
        {sub && <div class="say-sub">{sub}</div>}
      </div>
      {actions && <div class="head-a">{actions}</div>}
    </header>);
};
export interface SecProps { title?: Kids; note?: Kids; extra?: Kids; children?: Kids }
export const Sec = ({ title, note, extra, children }: SecProps) => (<section class="sec">
    <div class="sec-h"><h2>{title}</h2>{note && <span class="cap">{note}</span>}<span class="sp" />{extra}</div>
    {children}
  </section>);
export const Panel = ({ title, note, extra, foot, pad, children }: SecProps & { foot?: Kids; pad?: boolean }) => (
  <section class={cx('panel', pad && 'pad')}>
    {title && (
      <div class="panel-h" style={pad ? { padding: '0 0 10px' } : undefined}>
        <h3>{title}</h3>{note && <span class="cap">{note}</span>}<span class="sp" />{extra}
      </div>
    )}
    {children}
    {foot && <div class="panel-f">{foot}</div>}
  </section>
);
/** 盖在右边的明细：左边的东西一动不动，点开的格子一定露在外面。side 是 <Side>，没点开就不给 */
export const SideBox = ({ side, children }: { side?: Kids; children?: Kids }) => {
  const box = useRef<HTMLDivElement>(null), [right, setRight] = useState(0), key = side ? isValidElement(side) && side.key || 1 : 0;
  useLayoutEffect(() => {
    if (!key) return;
    // 点开的格子正好在明细底下时，明细挪到格子左边
    const put = () => {
      const b = box.current;
      if (!b) return;
      const r = b.querySelector('.mx-c[aria-pressed=true]')?.getBoundingClientRect(),
        B = b.getBoundingClientRect(),
        w = (b.lastChild as HTMLElement).offsetWidth;
      setRight(r && r.right + 8 > B.right - w && r.left - B.left > w * .8 ? Math.round(B.right - r.left + 10) : 0);
    };
    put();
    const o = new ResizeObserver(put);
    o.observe(box.current!);
    return () => o.disconnect();
  }, [key]);
  return <div class="sd-box" ref={box}>{children}{side && <div class="sd-lane" style={{ right: right + 'px' }}>{side}</div>}</div>;
};
export interface SideProps {
  title: Kids;
  sub?: Kids;
  /** 第一个是主按钮 */
  acts?: Todo_[];
  /** 收进 ··· */
  more?: Todo_[];
  onClose: () => void;
  label?: string;
  children?: Kids;
}
/** 写操作就在明细顶上，不用滚 */
export const Side = ({ title, sub, acts = [], more = [], onClose, label, children }: SideProps) => {
  const shut = () => {
    const el = document.querySelector<HTMLElement>('.mx-c[aria-pressed=true]');
    onClose();
    el?.focus({ preventScroll: true });
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    shut();
  };
  return (<aside class="sd" aria-label={label || sp(`${plain(title)}详情`)} onKeyDown={key}>
      <header class="sd-h">
        <div class="sd-t"><h2>{title}</h2><IconBtn icon="x" label="收起详情" sm onClick={shut} /></div>
        {sub && <div class="sd-s">{sub}</div>}
        {(acts.length > 0 || more.length > 0) && (
          <div class="sd-a">
            {acts.map((a, i) => <Act key={a.type + a.label} act={a} sm pri={i === 0 && core.can(a.type, a.payload).ok} />)}
            {more.length > 0 && <More acts={more} sm />}
          </div>
        )}
      </header>
      {children}
    </aside>);
};
export const SideSec = ({ title, children }: { title?: Kids; children?: Kids }) => (
  <section class="sd-x">{title && <h3>{title}</h3>}{children}</section>
);
/** [['赶得上吗', 内容], …] */
export const SideFacts = ({ items }: { items: (readonly [Kids, Kids] | false | null | undefined | '' | 0)[] }) => (
  <dl class="sd-kv">{items.map((x) => x && <Fragment><dt>{x[0]}</dt><dd>{x[1]}</dd></Fragment>)}</dl>
);
export interface DayPoint { date: Day; short?: string; names: string[]; tone?: string }
/** 几个日子排成一条线，多半来自 as.days(目标卡)。tone：'' bad warn old */
export const DayLine = ({ points }: { points: DayPoint[] }) => (points.length > 0 ? (<ol class="dl">
        {points.map((p) => (
          <li key={p.date + p.short} class={p.tone}>
            <b>{p.short && <span>{p.short}</span>}{points.length > 2 && p.short && <br />}{cn(p.date)}</b>
            {p.names.join('、')}
          </li>
        ))}
      </ol>) : null);
export const Empty = ({ title, children, action }: { title: Kids; children?: Kids; action?: Kids }) => (
  <div class="empty"><b>{title}</b>{children}{action && <div>{action}</div>}</div>
);
export interface NoteProps {
  tone?: string;
  title?: Kids;
  action?: Kids;
  mark?: boolean;
  children?: Kids;
  [data: `data-${string}`]: unknown
}
export const Note = ({ tone, title, children, action, mark, ...rest }: NoteProps) => (
  <div class={cx('note', tone)} role={tone === 'bad' ? 'alert' : 'status'} {...rest}>
    {mark !== false && tone && <Mark t={tone} />}
    <div class="sp">{title && <b>{title}</b>}{children}</div>
    {action}
  </div>
);
const whenOf = (at: string) => `${at.slice(0, 10) === store.today() ? '' : cn(at.slice(0, 10)) + ' '}${at.slice(11, 16)}`;
/** 没存上：出了什么事、谁在什么时候把什么从几改成几、下一步怎么办 */
export const Trouble = ({ t }: { t: Fault }) => {
  if (t.code === 'login' && session().me && !linkNow().lost) return <Note tone="ok" title="已登录。">填写的内容仍保留，请再保存一次。</Note>;
  const l = t.clashes,
    action = t.code === 'login' ? <Btn sm onClick={() => signIn()}>{session().loginMode.kind === 'pick-person' ? '选择身份' : '重新登录'}</Btn>
      : t.code === 'old' ? <Btn sm onClick={() => location.reload()}>刷新页面</Btn>
      : null;
  return (<Note tone={t.code === 'check' ? 'bad' : 'warn'} title={`${t.title}。`} action={action}>
      {t.text}
      {l.length > 0 && (
        <ul class="clash">
          {l.slice(-5).reverse().map((x) => (
            <li key={x.seq}>
              <div><b>{x.byName}</b><span class="num">{whenOf(x.at)}</span>{x.title}</div>
              {(x.lines ?? []).slice(0, 6).map((k, i) => (
                <div key={i} class="clash-l">
                  {typeof k === 'string'
                    ? k
                    : <><span class="mut">{`${k.name}，${k.label}`}</span><Diff from={k.before || '空'} to={k.after || '空'} /></>}
                </div>
              ))}
            </li>
          ))}
          {l.length > 5 && <li class="cap">{`更早的 ${l.length - 5} 次改动可在变更记录中查看`}</li>}
        </ul>
      )}
    </Note>);
};
export interface SourceBarProps {
  mode?: 'down' | 'denied' | 'part' | string | null;
  at?: string | null;
  missing?: string;
  onRetry?: () => void
}
/** 平台连不上、没权限、只取到一部分 */
export const SourceBar = ({ mode, at, missing, onRetry }: SourceBarProps) => {
  const text: Record<string, [title: string, text: string]> = {
    // at 是空：还没取过
    down: ['无法连接 DevOps。', `${at ? `当前显示 ${at}刷新的数据。` : ''}看板中的计划、分配和进度可正常使用。`],
    denied: ['当前账号无权查看该条目的 DevOps 数据。', `仅显示 ${at}之前刷新的部分，如需完整数据，请由有权限的人员刷新。`],
    part: ['本次未取全数据。', `${missing ? `${missing}。` : ''}未取得的内容不会视为删除，已有的人员安排和计划不变。`],
  };
  const t = mode && text[mode];
  return t
    ? <Note tone="warn" data-src={mode} title={t[0]} action={onRetry && <Btn sm icon="refresh" onClick={onRetry}>刷新</Btn>}>{t[1]}</Note>
    : null;
};

/* ───── 分段、页签、勾选 ───── */

export interface SegOption<V> { v: V; label?: Kids; n?: number | null; color?: number | null; why?: string | null | false }
type OneOf<V> = V | SegOption<V>;
export interface SegProps<V> { label?: Kids; value?: V; onChange: (v: V) => void; options: readonly OneOf<V>[] }
const isOption = <V,>(o: OneOf<V>): o is SegOption<V> => typeof o === 'object' && o !== null;
export const Seg = <V extends string | number | boolean | null>({ label, value, onChange, options }: SegProps<V>) => {
  const id = useId();
  return (<fieldset class="seg" aria-label={plain(label)}>
      {options.map((x) => {
        const o: SegOption<V> = isOption(x) ? x : { v: x };
        return (
          <label key={String(o.v)} {...tip(o.why)}>
            <input type="radio" name={id} checked={o.v === value} disabled={!!o.why} onChange={() => onChange(o.v)} />
            <span>{o.color != null && <i class="sw" data-t={o.color} />}{o.label ?? String(o.v)}{o.n != null && <em>{o.n}</em>}</span>
          </label>
        );
      })}
    </fieldset>);
};
export const Tabs = ({ items, cur }: { items: { id: string; href: string; label: Kids; n?: Kids }[]; cur: string }) => (
  <nav class="tabs" aria-label="页签">
    {items.map((t) => (
      <a key={t.id} href={t.href} data-stay aria-current={t.id === cur ? 'page' : undefined}>{t.label}{t.n != null && <em>{t.n}</em>}</a>
    ))}
  </nav>
);
export interface CheckProps {
  checked?: boolean;
  /** 选了一部分 */
  some?: boolean;
  onChange: (on: boolean) => void;
  label: Kids;
  sub?: Kids;
  disabled?: boolean;
  /** 不写字，label 只拿来念 */
  hide?: boolean;
}
export const Check = ({ checked, some, onChange, label, sub, disabled, hide }: CheckProps) => {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!some && !checked;
  });
  const box = (<input
      ref={ref}
      type="checkbox"
      class="ck"
      checked={!!checked}
      disabled={disabled}
      aria-label={hide ? plain(label) : undefined}
      onChange={(e) => onChange(e.currentTarget.checked)}
      onClick={(e) => e.stopPropagation()}
    />);
  return hide ? box : <label class="ckl">{box}<span>{label}{sub && <small>{sub}</small>}</span></label>;
};

/* ───── 表格：能展开、能勾选 ───── */

export interface Col<R> {
  key: string; label: Kids; width?: string; align?: 'right'; num?: boolean; render?: (r: R) => Kids;
  /** 表头上另外的东西：排序的按钮、拖宽度的把手 */
  head?: Kids; sorted?: 'ascending' | 'descending'
}
export interface TableProps<R> {
  cols: Col<R>[];
  rows: R[];
  /** 展开的内容，没有就不给展开 */
  expand?: (r: R) => Kids;
  /** 勾选了哪几行；和 onSel 一起给才有勾选列 */
  sel?: Id[];
  onSel?: (ids: Id[]) => void;
  /** 这一行不能勾的原因 */
  canSel?: (r: R) => string | null | false | undefined;
  /** 点整行去哪 */
  to?: (r: R) => readonly [kind: string, id: Id];
  empty?: Kids;
  name?: string;
  label?: string;
  /** 从别处点过来的那一行（多半是地址里的 ?task=），自己展开、滚到眼前 */
  at?: Id | null;
}
const STEP = 200;
/** 第一列（名字）至少留 160px：窄了先压别的列。几千行一次画会卡：先画 200 行，快滚到底了再接着画 */
export const Table = <R extends { id?: Id | number; name?: Kids }>(props: TableProps<R>) => {
  const idOf = (r: R) => String(r.id);
  const { cols, rows, expand, sel, onSel, to, canSel, empty, name = 'tbl', label, at } = props;
  const [opened, setOpen] = useKeep<Record<Id, boolean>>('open:' + name, {}), box = useRef<HTMLTableElement>(null);
  const [room, setRoom] = useKeep('rows:' + name, STEP), end = useRef<HTMLTableRowElement>(null);
  const n = Math.max(room, rows.findIndex((r) => idOf(r) === at) + 20), left = rows.length - n;
  useEffect(() => {
    if (!end.current) return;
    const o = new IntersectionObserver(([x]) => {
      if (x.isIntersecting) setRoom(n + STEP);
    }, { rootMargin: '1200px' });
    o.observe(end.current);
    return () => o.disconnect();
  }, [n, left > 0]);
  useEffect(() => {
    if (!at || !rows.some((r) => idOf(r) === at)) return;
    if (!opened[at]) setOpen({ ...opened, [at]: true });
    return toRow(() => box.current?.querySelector('.main-tr.at'));
  }, [at]);
  if (!rows.length) return empty || null;
  const able = canSel ? rows.filter((r) => !canSel(r)) : rows, all = able.length > 0 && able.every((r) => sel?.includes(idOf(r)));
  const wide = cols.length + (sel ? 1 : 0) + (expand ? 1 : 0);
  return (<table class={cx('tbl', expand && (sel ? 'ex2' : 'ex1'))} aria-label={label} ref={box}>
      <thead>
        <tr>
          {sel && (
            <th class="ckc">
              <Check hide label="选择本页全部" checked={all} some={sel.length > 0} onChange={(on) => onSel?.(on ? [...new Set([...sel, ...able.map(idOf)])] : sel.filter((x) => !able.some((r) => idOf(r) === x)))} />
            </th>
          )}
          {expand && <th class="exc"><span class="vh">展开</span></th>}
          {cols.map((c, i) => (
            <th key={c.key} class={c.align === 'right' ? 'ar' : ''} aria-sort={c.sorted} style={c.width ? { width: c.width } : i ? undefined : { minWidth: '160px' }}>
              {c.head ?? c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, n).map((r) => {
          const more = expand?.(r), on = !!more && !!opened[idOf(r)], why = canSel?.(r), title = plain(r.name);
          return (
            <Fragment key={r.id}>
              <tr
                class={cx('main-tr', on && 'open', idOf(r) === at && 'at', sel?.includes(idOf(r)) && 'sel')}
                style={to ? { cursor: 'pointer' } : undefined}
                onClick={to && ((e) => { if (!(e.target as Element).closest('a,button,input,label,select')) goto(...to(r)); })}
              >
                {sel && (
                  <td class="ckc">
                    <span {...tip(why)}>
                      <Check
                        hide
                        label={sp(`选择：${title || idOf(r)}`)}
                        disabled={!!why}
                        checked={sel.includes(idOf(r))}
                        onChange={(v) => onSel?.(v ? [...sel, idOf(r)] : sel.filter((x) => x !== idOf(r)))}
                      />
                    </span>
                  </td>
                )}
                {expand && (
                  <td class="exc">
                    {more && (
                      <button
                        type="button"
                        class="exp"
                        aria-expanded={on}
                        aria-label={sp(`${on ? '收起' : '展开'}：${title}`)}
                        onClick={() => setOpen({ ...opened, [idOf(r)]: !on })}
                      >
                        {icon('right', 14)}
                      </button>
                    )}
                  </td>
                )}
                {cols.map((c) => (
                  <td key={c.key} data-k={c.key} class={cx(c.align === 'right' && 'ar', c.num && 'num')}>
                    {c.render ? c.render(r) : (r as Record<string, unknown>)[c.key] as Kids}
                  </td>
                ))}
              </tr>
              {on && <tr class="more-tr"><td colSpan={wide}>{more}</td></tr>}
            </Fragment>
          );
        })}
        {left > 0 && <tr ref={end}><td class="mut" colSpan={wide}>{`正在载入其余 ${left} 行…`}</td></tr>}
      </tbody>
    </table>);
};
export interface BulkProps { n: number; unit?: string; onClear: () => void; children?: Kids; /** 跨页选：筛选结果一共能选几项。已经全选了就不写 */ all?: { n: number; /** 结果里有的不能选 */ some?: boolean; on: () => void } | null; /** 现在还不能办的原因，按钮先不摆；用 useSel 的都带着它 */ wait?: string | null; /** 勾了哪几条，out 是不在当前结果里的 */ look?: { rows: { id: Id; name: Kids; out: boolean }[]; drop: (id: Id) => void } }
export const Bulk = ({ n, unit = '项', onClear, children, all, wait, look }: BulkProps) => (
  n ? (<div class="bulk" role="region" aria-label="批量操作">
        <b class="num">{`已选 ${n} ${unit}`}</b>
        {look && (<Pop left width="380px" button={(p) => <button type="button" class="lnk" {...p}>查看已选</button>}>
          <ul class="bulk-l" aria-label="已选内容">{look.rows.map((r) => (<li key={r.id}><span class="sp">{r.name}{r.out && <span class="cap t-warn">不在当前结果中</span>}</span><button type="button" class="lnk" aria-label={`移除：${plain(r.name)}`} onClick={() => look.drop(r.id)}>移除</button></li>))}</ul>
        </Pop>)}
        {all && (all.n > n || wait !== undefined) && <button type="button" class="lnk" onClick={all.on}>{all.some ? `选择筛选结果中可操作的 ${all.n} ${unit}` : `选择全部 ${all.n} ${unit}筛选结果`}</button>}
        <Btn quiet sm onClick={onClear}>清空</Btn>
        <span class="sp" />
        {wait ? <span class="t-warn" role="status">{wait}</span> : children}
      </div>) : null
);

/* ───── 表单 ───── */

export interface Option { v: string; label: Kids; off?: boolean }
export type Choice = string | Option | { group: string; items: Option[] };
const Choices = ({ options }: { options: readonly Choice[] }) => (<>
    {options.map((o) => {
      if (typeof o === 'string') return <option key={o} value={o}>{o}</option>;
      if ('group' in o) return <optgroup key={o.group} label={o.group}>{o.items.map((i) => <option key={i.v} value={i.v}>{i.label}</option>)}</optgroup>;
      return <option key={o.v} value={o.v} disabled={o.off}>{o.label}</option>;
    })}
  </>);
/** 先统一设，再逐条改。off 是不选的 id */
export interface BatchValue { all?: string | null; by?: Record<Id, string>; off?: Id[] }
export interface BatchProps {
  rows: { id: Id; name: Kids; sub?: Kids; offText?: string }[];
  value: BatchValue;
  onChange: (v: BatchValue) => void;
  options: Choice[];
  label?: string;
  unit?: string;
}
export const Batch = ({ rows, value, onChange, options, label = '全部设为', unit = '项' }: BatchProps) => {
  const off = value.off || [], by = value.by || {}, on = rows.filter((r) => !off.includes(r.id));
  const pick = (v: string | null | undefined, set: (v: string) => void, own: boolean, aria: string) => (
    <select class={cx('in sm', own && 'own')} value={v ?? ''} aria-label={aria} onChange={(e) => set(e.currentTarget.value)}>
      {v == null || v === '' ? <option value="">请选择</option> : null}
      <Choices options={options} />
    </select>
  );
  const plainAgain = (id: Id) => {
    const { [id]: _, ...rest } = by;
    onChange({ ...value, by: rest });
  };
  return (<div class="bt">
      <div class="bt-all">
        <Check
          hide
          label="全选"
          checked={on.length === rows.length}
          some={on.length > 0}
          onChange={(v) => onChange({ ...value, off: v ? [] : rows.map((r) => r.id) })}
        />
        <b class="num">{`${on.length}/${rows.length} ${unit}`}</b>
        <span class="sp" />
        <span class="mut">{label}</span>
        <span style={{ width: '190px' }}>{pick(value.all, (v) => onChange({ ...value, all: v }), true, label)}</span>
      </div>
      {rows.map((r) => {
        const isOff = off.includes(r.id), own = by[r.id] != null, name = plain(r.name);
        return (
          <div key={r.id} class={cx('bt-r', isOff && 'off')}>
            <Check
              hide
              label={sp(`选择：${name}`)}
              checked={!isOff}
              onChange={(v) => onChange({ ...value, off: v ? off.filter((x) => x !== r.id) : [...off, r.id] })}
            />
            <div class="bt-n"><div>{r.name}</div>{r.sub && <span class="cap">{r.sub}</span>}</div>
            {isOff
              ? <span class="cap">{r.offText || '本次不调整'}</span>
              : pick(own ? by[r.id] : value.all, (v) => onChange({ ...value, by: { ...by, [r.id]: v } }), own, `单独设置：${name}`)}
            {own && !isOff ? <Btn quiet sm onClick={() => plainAgain(r.id)}>恢复统一</Btn> : <span />}
          </div>
        );
      })}
    </div>);
};
export interface FieldProps { label?: Kids; note?: Kids; hint?: Kids; error?: Kids; id?: string; children?: Kids }
export const Field = ({ label, note, hint, error, id, children }: FieldProps) => (<div class="fd">
    {label && <label class="fd-l" for={id}>{label}{note && <small>{note}</small>}</label>}
    {children}
    {error ? <div class="fd-e" role="alert"><Mark t="bad" />{error}</div> : hint && <div class="fd-h">{hint}</div>}
  </div>);
/** 每种输入都有的几样 */
interface Input<V> { value?: V | null; onChange: (v: V) => void; bad?: boolean }
const invalid = (bad?: boolean) => (bad ? 'true' as const : undefined);
export const Text = ({ value, onChange, bad, ...p }: Input<string> & InputRest) => (
  <input class="in" type="text" value={value ?? ''} onInput={(e) => onChange(e.currentTarget.value)} aria-invalid={invalid(bad)} {...p} />
);
export type AreaProps = Input<string> & Rest<TextareaHTMLAttributes<HTMLTextAreaElement>> & { picks?: string[] };
export const Area = ({ value, onChange, bad, picks, ...p }: AreaProps) => (<>
    <textarea class="in" rows={2} value={value ?? ''} onInput={(e) => onChange(e.currentTarget.value)} aria-invalid={invalid(bad)} {...p} />
    {picks && (
      <div class="picks">
        {picks.map((x) => <button type="button" key={x} class="pick" aria-pressed={value === x} onClick={() => onChange(x)}>{x}</button>)}
      </div>
    )}
  </>);
export type NumProps = Input<number | null> & InputRest & { unit?: Kids; picks?: number[] };
export const Num = ({ value, onChange, unit, bad, picks, ...p }: NumProps) => (<>
    <span class="unit">
      <input
        class="in w-s num"
        type="number"
        min={0}
        value={value ?? ''}
        onInput={(e) => onChange(e.currentTarget.value === '' ? null : +e.currentTarget.value)}
        aria-invalid={invalid(bad)}
        {...p}
      />
      {unit}
    </span>
    {picks && (
      <div class="picks">
        {picks.map((x) => (
          <button type="button" key={x} class="pick num" aria-pressed={value === x} onClick={() => onChange(x)}>{x + (unit === '%' ? '%' : '')}</button>
        ))}
      </div>
    )}
  </>);
export const Pct = (p: NumProps) => <Num unit="%" max={100} step={10} picks={[20, 30, 50, 100]} {...p} />;
export type SelectProps = Input<string> & Rest<SelectHTMLAttributes<HTMLSelectElement>> & {
  options: readonly Choice[];
  sm?: boolean;
  /** 还没选时写什么 */
  hint?: string;
};
export const Select = ({ value, onChange, options, bad, sm, hint = '请选择', ...p }: SelectProps) => (
  <select class={cx('in', sm && 'sm')} value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value)} aria-invalid={invalid(bad)} {...p}>
    {(value == null || value === '') && <option value="">{hint}</option>}
    <Choices options={options} />
  </select>
);
// 手打到一半，浏览器也会报：年份还是 0202，或者缺月缺日（空，但不是清掉）。没打完的不往外报；没打完就走开，框里回到原来的日子；这时按回车也不保存
const half = (el: HTMLInputElement) => (el.value ? el.value < '2000' : el.validity.badInput);
export type DateProps = Input<Day> & InputRest & {
  /** 后面再补半句 */
  note?: string | ((day: Day) => string);
  sm?: boolean;
  plain?: boolean;
};
/** 旁边照全站的写法再写一遍：“3 月 5 日 周五”；空着不写 */
const DateBox = ({ value, onChange, bad, note, sm, plain: bare, ...p }: DateProps) => {
  const more = value && note && (typeof note === 'function' ? note(value) : note);
  // 一段一段删光的，浏览器只在删第一段时报一次，所以走开、按回车时再对一遍。
  // 不在删完那一下就报：有的表单日子一空就把框收起来，想清掉重打的人没处打
  const tell = (el: HTMLInputElement) => {
    if (!half(el) && el.value !== (value ?? '')) onChange(el.value);
  };
  return (<span class={cx('unit date', !value && 'none', sm && 'sm')}>
      <input
        class={cx('in num', sm && 'sm')}
        type="date"
        max="2099-12-31"
        value={value ?? ''}
        onInput={(e) => tell(e.currentTarget)}
        onBlur={(e) => {
          if (half(e.currentTarget)) e.currentTarget.value = value ?? '';
          else tell(e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          if (half(e.currentTarget)) e.preventDefault();
          else tell(e.currentTarget);
        }}
        aria-invalid={invalid(bad)}
        {...p}
      />
      {value && !bare && <span class="mut num">{`${cn(value)} ${wk(value)}`}{more && `，${more}`}</span>}
    </span>);
};
export { DateBox as Date };
export const Search = ({ value, onChange, placeholder = '搜索需求、单号' }: Input<string> & { placeholder?: string }) => (<span class="search">
    {icon('search', 14)}
    <input class="in" type="search" value={value ?? ''} placeholder={placeholder} aria-label={placeholder} onInput={(e) => onChange(e.currentTarget.value)} />
  </span>);

export interface ShiftOption {
  id: Id;
  name: string;
  freeze: Day;
  release: Day;
  /** 选了会怎样 */
  text?: string | null;
  tone?: string | null;
  /** 不能选的原因 */
  off?: string | null | false;
}
export interface ShiftPickProps extends Input<Id> {
  groups: { train: { name: string; color: number }; shifts: ShiftOption[] }[];
  id?: string
}
/** 班次：按火车分组，带封版和发布日 */
export const ShiftPick = ({ value, onChange, groups, id }: ShiftPickProps) => {
  const name = useId();
  return (<div class="opts" role="radiogroup" id={id}>
      {groups.map((g) => (
        <Fragment key={g.train.name}>
          <div class="opts-g"><Train color={g.train.color} name={g.train.name} /></div>
          {g.shifts.map((s) => (
            <label key={s.id} class={cx('opt shift', s.off && 'off')}>
              <input type="radio" class="ck" name={name} checked={value === s.id} disabled={!!s.off} onChange={() => onChange(s.id)} />
              <b class="num">{s.name}</b>
              <span class="num">{`${cn(s.release)}发布`}<span class="cap">{`${cn(s.freeze)}封版`}</span></span>
              {s.off
                ? <span class="cap" style={{ justifySelf: 'end' }}>{s.off}</span>
                : s.text && <Status text={s.text} tone={s.tone} wrap />}
            </label>
          ))}
        </Fragment>
      ))}
    </div>);
};
export interface MiniDay {
  pct: number;
  /** 这次要加的 */
  add?: number;
  /** 这个人每天最多投多少，不写就是 100 */
  cap?: number;
  leave?: boolean;
}
/** 一小排：这几天每天排到多少，虚线是 100% */
export const Mini = ({ days }: { days: MiniDay[] }) => (
  <span class="mini" role="img" aria-label={`单日最高负载 ${Math.max(...days.map((d) => (d.pct || 0) + (d.add || 0)))}%`}>
    {days.map((d, i) => {
      if (d.leave) return <i key={i} class="lv" />;
      const k = 18 / 100, cap = d.cap ?? 100, t = d.pct + (d.add || 0), over = Math.max(0, t - cap), base = Math.min(d.pct, cap);
      const add = Math.min(t, cap) - base;
      return (
        <span key={i}>
          <i style={{ height: base * k + 'px' }} />
          {add > 0 && <i class="add" style={{ height: add * k + 'px' }} />}
          {over > 0 && <i class="over" style={{ height: Math.min(over, 50) * k + 'px' }} />}
        </span>
      );
    })}
  </span>
);
export interface PersonOption {
  id: Id;
  name: string;
  sub?: string;
  text?: string | null;
  tone?: string | null;
  days?: MiniDay[];
  /** 名字下面整行的说明 */
  note?: string;
  off?: string | null | false
}
export interface PersonPickProps {
  value?: Id | Id[] | null;
  // 单选给一个，多选给一串，由写表单的人标
  onChange: (v: never) => void;
  people: PersonOption[];
  others?: { label: string; people: PersonOption[] } | null;
  multi?: boolean;
  id?: string;
}
/** 人：看得到这几天的负载，加上这次的会到多少 */
export const PersonPick = ({ value, onChange, people, others, multi, id }: PersonPickProps) => {
  const name = useId(), [more, setMore] = useState(false), on = Array.isArray(value) ? value : value ? [value] : [];
  const put = onChange as (v: Id | Id[]) => void;
  // 排不开的只写灰字，选中了才标红
  const no = (p: PersonOption) => ['bad', 'warn'].includes(markOf(p.text ?? '', p.tone));
  const row = (p: PersonOption) => {
    const has = on.includes(p.id);
    return (<label key={p.id} class={cx('opt person', p.off && 'off')} {...tip(p.off !== p.text && p.off)}>
        <input
          type={multi ? 'checkbox' : 'radio'}
          class="ck"
          name={name}
          checked={has}
          disabled={!!p.off}
          onChange={() => put(!multi ? p.id : has ? on.filter((x) => x !== p.id) : [...on, p.id])}
        />
        <span class="cut">{p.name}{p.sub && <span class="cap">{'　' + p.sub}</span>}</span>
        {p.days ? <Mini days={p.days} /> : <span />}
        {p.text && (no(p) && !has ? <span class="pp-no">{p.text}</span> : <Status text={p.text} tone={p.tone} />)}
        {p.note && <span class="cap pp-note">{p.note}</span>}
      </label>);
  };
  return (<div class="opts" role={multi ? 'group' : 'radiogroup'} id={id}>
      {people.map(row)}
      {others && <button type="button" class="opts-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? '收起其他组' : others.label}</button>}
      {more && others?.people.map(row)}
    </div>);
};

/* ───── 待办、浮层 ───── */

export interface TodoProps { first?: boolean; title: Kids; why?: Kids; actions?: Kids; tone?: string }
export const Todo = ({ first, title, why, actions, tone }: TodoProps) => (<div class={cx('todo', first && 'first')}>
    <Mark t={tone || 'open'} />
    <div><div class="todo-t">{whole(title)}</div>{why && <div class="todo-w">{whole(why)}</div>}</div>
    <div class="todo-a">{actions}</div>
  </div>);
export interface PopButton { onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'true' }
export interface PopProps { button: (p: PopButton) => Kids; children?: Kids | ((shut: () => void) => Kids); left?: boolean; width?: string }
export const Pop = ({ button, children, left, width }: PopProps) => {
  const [on, set] = useState(false), ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!on || !box) return;
    box.querySelector('.pop-b')!.scrollIntoView({ block: 'nearest' }); // 靠近屏幕底部时别落在外面
    const out = (e: Event) => {
      if (!box.contains(e.target as Node)) set(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      set(false);
      box.querySelector('button')!.focus();
    };
    document.addEventListener('pointerdown', out);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', out);
      document.removeEventListener('keydown', esc);
    };
  }, [on]);
  return (<span class="pop" ref={ref}>
      {button({ onClick: () => set(!on), 'aria-expanded': on, 'aria-haspopup': 'true' })}
      {on && (
        <div class={cx('pop-b', left && 'left')} style={width ? { width } : undefined}>
          {typeof children === 'function' ? children(() => set(false)) : children}
        </div>
      )}
    </span>);
};

/* ───── 影响、回执、改动记录 ───── */

/** 一组太长时先摆几行（人只摆三行），点开看其余 */
const ImpactRows = ({ rows, keep }: { rows: GroupRow[]; keep: number }) => {
  const [all, setAll] = useState(false), some = all || rows.length <= keep + 1 ? rows : rows.slice(0, keep);
  return (<>
      {some.map((r, i) => {
        const bare = r.from == null && r.to == null && !r.status && !r.note;
        return (
          <div key={i} class={cx('im-r', bare && 'im-1')}>
            <div>{r.name}{r.sub && <span class="cap">{r.sub}</span>}</div>
            {!bare && (
              <div>
                <Diff from={r.from} to={r.to} />
                {r.status && <div><Status text={r.status} wrap /></div>}
                {r.note && String(r.note).split('\n').map((t) => <span class="cap" key={t}>{t}</span>)}
              </div>
            )}
          </div>
        );
      })}
      {some.length < rows.length && (
        <button type="button" class="go im-m" onClick={() => setAll(true)}>{`查看其余 ${rows.length - some.length} 项`}{icon('down', 12)}</button>
      )}
    </>);
};
// 组名是内部名，页面拿来认；显示换成这里的
const IM: Record<string, string> = { 人: '人员', 组: '负责组', 会改: '变更内容', 接下来: '后续事项' };
export interface ImpactProps { groups?: Group[]; warnings?: string[]; errors?: string[]; wait?: string | null }
export const Impact = ({ groups = [], warnings = [], errors = [], wait }: ImpactProps) => {
  const some = groups.filter((x) => x.rows.length);
  return (<div class="im">
      {[...new Set(errors)].map((t) => <div key={t} class="im-w bad"><Mark t="bad" /><span>{t}</span></div>)}
      {!errors.length && warnings.map((t) => <div key={t} class="im-w"><Mark t="warn" /><span>{t}</span></div>)}
      {wait ? <div class="im-wait">{wait}</div>
        : some.length ? some.map((x, i) => (
          <div class="im-g" key={x.title || i}>
            {x.title && <h4>{IM[x.title] || x.title}</h4>}
            <ImpactRows rows={x.rows} keep={x.title === '人' ? 3 : 8} />
          </div>
        ))
        : !errors.length && <div class="im-wait">仅修改当前内容，其他安排不变。</div>}
    </div>);
};
export interface ReceiptProps {
  title: string;
  changes?: string[];
  /** 接下来谁办 */
  next?: string[];
  notified?: string[];
  /** 成批办的，这次没办的几条 */
  left?: Slip['left'];
  /** ok 绿勾；warn 黄（没取全）；idle 灰（没连上、没有变化） */
  tone?: string;
  /** 顺着往下办的一个按钮，比如“在时间轴上看” */
  act?: { label: string; onClick?: () => void } | null;
  act2?: ReceiptProps['act'];
  onClose?: () => void;
  /** 一开始就缩成一行 */
  mini?: boolean;
}
// 默认：标题、接下来谁办（最多折两行，不截断）、最要紧的一条变化（没有“接下来”就两条，core 按要紧程度排好了），其余点开看。高了会压住下面表格头几行的按钮。
// 接下来：轮到你办的只摆这一句；没有你的事，摆前两句，两行放不下就摆一句。没摆的算进“还有 n 条”。
// 不推内容：标题右边空着就放那儿，不然靠右盖在标题下面，左边的筛选露着。点别处、往下滚、或者几秒没人看，就缩成一行，什么都不挡。
// 几秒：带按钮的 8 秒，鼠标在上面、离它 120px 以内、焦点在里面都不收，免得正要点它自己跑了；没有按钮的 4 秒。
// 压住了别的能点的，一律 4 秒，鼠标真的移到它上面才不收
export const Receipt = ({ title, changes: lines = [], next = [], notified = [], left: undone = [], tone = 'ok', act, act2, onClose, mini }: ReceiptProps) => {
  const local: string = say.local, here = lines.includes(local), changes = lines.filter((t) => t !== local); // “不会修改 DevOps”单独一行，不收起
  const [all, setAll] = useState(false), [small, setSmall] = useState(!!mini), box = useRef<HTMLDivElement>(null);
  const room = next.length ? 1 : 2,
    long = (l: string[]) => [...l.join('；')].reduce((n, c) => n + (c.charCodeAt(0) < 256 ? 0.56 : 1), 0),
    mine = next.filter((t) => /^你/.test(t)).slice(0, 1),
    then = all ? next : mine.length ? mine : next.slice(0, long(next.slice(0, 2)) > 48 ? 1 : 2),
    some = all ? changes : changes.slice(0, room),
    told = notified.length > 0 && `已通知：${notified.join('、')}`,
    left = changes.length - some.length + next.length - then.length,
    tell = told && (all || (!left && changes.length < room)),
    full = lines.length + next.length + notified.length + undone.length > 0;
  useEffect(() => {
    if (small) return;
    const y = scrollY, shut = () => setSmall(true), was = mouse.at;
    const out = (e: Event) => {
      if (box.current && !box.current.contains(e.target as Node)) shut();
    };
    const roll = () => {
      if (Math.abs(scrollY - y) > 40) shut();
    };
    // 有没有人看着
    const seen = (b: HTMLElement, over: boolean) => {
      const r = b.getBoundingClientRect(), pad = act && !over ? 120 : 0, [x, y] = mouse.at;
      const near = x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad;
      return b.contains(document.activeElement) || ((!over || mouse.at !== was) && near);
    };
    let n = 0; // 没人看着的秒数
    const t = tone === 'warn'
      ? 0
      : setInterval(() => {
        const b = box.current, over = !!b?.closest('[data-over]');
        if (!b) return;
        n = seen(b, over) ? 0 : n + 1;
        if (n >= (act && !over ? 8 : 4)) shut();
      }, 1000);
    document.addEventListener('pointerdown', out, true);
    addEventListener('scroll', roll, { passive: true });
    return () => {
      clearInterval(t);
      document.removeEventListener('pointerdown', out, true);
      removeEventListener('scroll', roll);
    };
  }, [small]);
  const mark = tone === 'ok' ? <span class="rc-i">{icon('check', 14, 2)}</span> : <Mark t={tone === 'warn' ? 'warn' : 'out'} size={20} />,
    x = onClose && <IconBtn icon="x" label="关闭回执" sm onClick={onClose} />,
    go = act && <>{act2 && <Btn sm onClick={act2.onClick}>{act2.label}</Btn>}<Btn sm onClick={act.onClick}>{act.label}</Btn></>,
    copy = full && <Copy quiet text={() => [title, ...changes, ...next].join('\n')} />;
  if (small) return (<div class={cx('rc small', tone)} role="status">
        {mark}
        <button type="button" class="rc-t" disabled={!full} data-tip={full ? '查看变更内容' : undefined} onClick={() => setSmall(false)}>
          <Clip n={1} text={title} />{full && icon('down', 12)}
        </button>
        {go}{x}
      </div>);
  const shown = some.length || !left ? some : [''];
  return (<div class={cx('rc', tone)} ref={box} role="status">
      {mark}
      <div>
        <div class="rc-h"><h3>{title}</h3>{go}{copy}</div>
        {next.length > 0 && (
          <p class="rc-n">
            <span>后续事项</span>
            <span>{all ? then.map((t) => <span key={t} style={{ display: 'block' }}>{names(t)}</span>) : names(then.join('；'))}</span>
          </p>
        )}
        {undone.length > 0 && (<p class="rc-n">
            <span>{`${undone.length} 项未办理`}</span>
            <span>{(all ? undone : undone.slice(0, 2)).map((k) => <span key={k.id} style={{ display: 'block' }}><Name to={['task', k.id]}>{k.name}</Name>{`，${k.why}`}</span>)}{!all && undone.length > 2 && <button type="button" class="go" onClick={() => setAll(true)}>{`查看其余 ${undone.length - 2} 项`}{icon('down', 12)}</button>}</span>
          </p>)}
        {(some.length > 0 || tell || left > 0 || here) && (
          <ul>
            {shown.map((t, i) => (
              <li key={t}>
                {all ? t : <Clip n={1} text={t} />}
                {!all && i === shown.length - 1 && !tell && (left > 0 || told) && (
                  <button type="button" class="go" onClick={() => setAll(true)}>{left > 0 ? `查看其余 ${left} 项` : '查看通知对象'}{icon('down', 12)}</button>
                )}
              </li>
            ))}
            {tell && <li class="cap">{told}</li>}
            {here && <li class="cap">{local}</li>}
          </ul>
        )}
      </div>
      {x}
    </div>);
};
export interface LogRow {
  at: string;
  who: string;
  text: Kids;
  from?: Kids;
  to?: Kids;
  why?: string;
  /** 平台刷新带来的 */ src?: boolean;
  /** 不是在看板里点的，写从哪来 */ way?: string
}
export const Log = ({ rows }: { rows: LogRow[] }) => (<ol class="log">
    {rows.map((r, i) => (
      <li key={i} class={r.src ? 'src' : ''}>
        <time>{r.at}</time>
        <div>
          <span><b>{r.who}</b> {r.text}{r.to && <>：<Diff from={r.from} to={r.to} /></>}</span>
          {(r.why || r.way) && <span class="cap">{[r.why && `原因：${r.why}`, r.way].filter(Boolean).join('　')}</span>}
        </div>
      </li>
    ))}
  </ol>);
