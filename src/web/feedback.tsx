import { createContext, Fragment, type ComponentChildren } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { isTabStop, wrapFocus } from './v2-view.ts';
import { noticeLine, receiptSecondLine } from './roster-view.ts';

export interface Receipt {
  text: string;
  /** 写入返回的 notices（按人一条，8.2 节）：第二行和“看谁收到什么 →”用。 */
  notices?: { to?: { id: string; name: string }; title: string }[];
  /** 第二行的“真改了的：……”（这次写入实际改了什么：日子、超载、预计），不带前缀和句号；各页按需要填。 */
  actual?: string;
  href?: string;
  destination?: string;
  /** href 后面再跟的链接（如调整班次的“看 27.04 →”）。 */
  links?: { href: string; label: string }[];
  /** 不出“看谁收到什么 →”（接纳的回执照原型只链“看这条需求 →”）。 */
  hideWho?: boolean;
  /** 改剩余天数以后挪了日子的承接：承接编号 → 原来的日子，“我的承接”那一行写“原来 ……”。 */
  moved?: Record<string, string>;
  item?: string;
  accepted?: { name: string; train: string };
  people?: { train: string; pool: string };
  /** 放在哪一块下面（5.23 节）：页面上带 data-receipt 的那一块；没有的放页面顶部。由 App 在写入时按点的地方填。 */
  anchor?: string;
}

/** 当前的回执，给各块的 ReceiptSlot 用。 */
export const ReceiptContext = createContext<{ receipt?: Receipt; impact: boolean; id: number; close: () => void } | undefined>(undefined);

/** 块里放回执的地方：回执的 anchor 是这一块的才画。块的根元素要带同名的 data-receipt。 */
export function ReceiptSlot({ anchor }: { anchor: string }) {
  const current = useContext(ReceiptContext);
  return current?.receipt?.anchor === anchor ? <ReceiptBar key={current.id} receipt={current.receipt} hasImpact={current.impact} onClose={current.close}/> : null;
}

export function HoverTip() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; above: boolean }>();
  useEffect(() => {
    let current: Element | null;
    const show = (event: Event) => {
      const element = (event.target as Element | null)?.closest?.('[data-help]');
      if (!element || element === current) return;
      const message = element.getAttribute('data-help');
      if (!message) return;
      current = element;
      const box = element.getBoundingClientRect();
      const above = box.bottom > innerHeight - 125;
      const width = Math.min(360, innerWidth - 24);
      setTip({ text: message, x: Math.max(12, Math.min(box.left, innerWidth - width - 12)),
        y: above ? innerHeight - box.top + 8 : box.bottom + 8, above });
    };
    const hide = () => { current = null; setTip(undefined); };
    const leave = (event: MouseEvent | FocusEvent) => {
      if (current && event.target instanceof Node && current.contains(event.target)
        && !(event.relatedTarget instanceof Node && current.contains(event.relatedTarget))) hide();
    };
    document.addEventListener('pointerover', show);
    document.addEventListener('pointerout', leave);
    document.addEventListener('focusin', show);
    document.addEventListener('focusout', leave);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    window.addEventListener('hashchange', hide);
    return () => {
      document.removeEventListener('pointerover', show); document.removeEventListener('pointerout', leave);
      document.removeEventListener('focusin', show); document.removeEventListener('focusout', leave);
      window.removeEventListener('scroll', hide, true); window.removeEventListener('resize', hide); window.removeEventListener('hashchange', hide);
    };
  }, []);
  return tip && <div key={tip.text} class="tip" role="tooltip" style={{ left: tip.x, [tip.above ? 'bottom' : 'top']: tip.y }}>{tip.text}</div>;
}

export function DrawerLayer({ value, close }: { value: ComponentChildren; close: () => void }) {
  // 每来一份新内容换一个 key：收起动画里留着的旧内容用原来的 key，新内容不会复用旧组件的状态（7.3）
  const serial = useRef<{ value: ComponentChildren; key: number }>({ value: null, key: 0 });
  if (value && value !== serial.current.value) serial.current = { value, key: serial.current.key + 1 };
  const [retained, setRetained] = useState<{ node: ComponentChildren; key: number } | null>(null);
  // 打开时焦点进侧栏，关上时回到打开它的入口（复检 3 第 3 条）；入口已不在页面上就不动。
  const section = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const open = !!value;
  useEffect(() => {
    if (open) {
      if (!section.current?.contains(document.activeElement)) { opener.current = document.activeElement as HTMLElement | null; section.current?.focus(); }
    } else if (opener.current) { if (opener.current.isConnected) opener.current.focus(); opener.current = null; }
    if (!open) return;
    // 开着时 Tab、Shift+Tab 都留在侧栏里，碰不到遮罩后面的页面（复检 4 第 3 条）。
    let back = false;
    const tabStops = (box: HTMLElement) => {
      // 收起的 details 里，只有它自己的 summary 能 Tab 到。
      const folded = (element: HTMLElement) => { for (let up = element.parentElement?.closest('details'); up && box.contains(up); up = up.parentElement?.closest('details')) {
        if (!up.open && element.closest('summary')?.parentElement !== up) return true; } return false; };
      return [...box.querySelectorAll<HTMLElement>('*')].filter((element) => isTabStop({ tabIndex: element.tabIndex, disabled: (element as HTMLButtonElement).disabled,
        type: (element as HTMLInputElement).type, rendered: element.getClientRects().length > 0, folded: folded(element) }));
    };
    const pull = (event: FocusEvent) => {
      const box = section.current;
      if (!box || box.contains(event.target as Node)) return;
      const items = tabStops(box);
      (items.length ? items[back ? items.length - 1 : 0] : box).focus();
    };
    const trap = (event: KeyboardEvent) => {
      const box = section.current;
      if (event.key !== 'Tab' || !box) return;
      const items = tabStops(box);
      // 焦点丢了（点掉的按钮没了，落到 body）：让浏览器从丢的地方接着走，走出侧栏再由 focusin 拉回来。
      if (document.activeElement === document.body || !document.activeElement) { back = event.shiftKey; return; }
      const at = items.indexOf(document.activeElement as HTMLElement);
      // 焦点在侧栏里、却不在名单上（少见），交给浏览器自己走。
      if (at < 0 && document.activeElement !== box && box.contains(document.activeElement)) return;
      const to = wrapFocus(at, items.length, event.shiftKey);
      if (to === undefined) return;
      event.preventDefault();
      (to < 0 ? box : items[to]).focus();
    };
    document.addEventListener('keydown', trap);
    document.addEventListener('focusin', pull);
    return () => { document.removeEventListener('keydown', trap); document.removeEventListener('focusin', pull); };
  }, [open]);
  useEffect(() => {
    if (value) { setRetained({ node: value, key: serial.current.key }); return; }
    const clear = setTimeout(() => setRetained(null), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160);
    return () => clearTimeout(clear);
  }, [value]);
  if (!value && !retained) return null;
  return <div class={value ? 'overlay' : 'overlay out'} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section ref={section} tabIndex={-1} class="drawer" role="dialog" aria-modal={value ? 'true' : undefined} aria-hidden={value ? undefined : 'true'}>
      <button class="close" onClick={close} aria-label="关闭侧栏">关闭</button>{value ? <Fragment key={serial.current.key}>{value}</Fragment>
        : retained && <Fragment key={retained.key}>{retained.node}</Fragment>}</section></div>;
}

/**
 * 回执（5.23 节，W-37）：留在页面上，不再自己收起；什么时候收起由页面按 receiptAfter 管（点“关闭”、下一件写操作、打开别的抽屉、换页）。
 * 两行：第一行做了什么；第二行“真改了的：……”和“通知了 N 人，每人一条”，“看谁收到什么 →”展开按人列的标题；没有第二行内容的只写一行。
 */
export function ReceiptBar({ receipt, hasImpact, onClose }: { receipt: Receipt; hasImpact: boolean; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const notices = receipt.notices ?? [];
  const second = receiptSecondLine(receipt.actual, noticeLine(notices));
  return <div class="rcpt" role="status"><div><span>{receipt.text}{hasImpact && '影响见页面顶部。'}</span>
    {second && <div class="sub">{second}</div>}
    {open && <ul class="rcpt-notices">{notices.map((notice, index) => <li key={index}>{notice.to?.name}：{notice.title}</li>)}</ul>}</div>
    <span class="acts">{notices.length > 0 && !receipt.hideWho && <button type="button" class="link" aria-expanded={open} onClick={() => setOpen((value) => !value)}>看谁收到什么 →</button>}
      {receipt.href && <a class="link" href={receipt.href}>{receipt.destination ?? '查看详情'} →</a>}
      {receipt.links?.map((link) => <a key={link.href} class="link" href={link.href}>{link.label} →</a>)}
      <button type="button" class="text x" onClick={onClose}>关闭</button></span></div>;
}

