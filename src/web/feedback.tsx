import { Fragment, type ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { isTabStop, wrapFocus } from './v2-view.ts';

export interface Receipt {
  text: string;
  href?: string;
  destination?: string;
  item?: string;
  accepted?: { name: string; train: string };
  people?: { train: string; pool: string };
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

export function Toast({ receipt, hasImpact }: { receipt: Receipt; hasImpact: boolean }) {
  const [out, setOut] = useState(false);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const fade = setTimeout(() => setOut(true), 5000);
    const remove = setTimeout(() => setGone(true), 5200);
    return () => { clearTimeout(fade); clearTimeout(remove); };
  }, []);
  if (gone) return null;
  return <div class={out ? 'toast out' : 'toast'} role="status"><span>{receipt.text}{hasImpact && '影响见页面顶部。'}</span>
    {receipt.href && <a href={receipt.href}>{receipt.destination ?? '查看详情'} →</a>}</div>;
}

