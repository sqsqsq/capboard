import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { wrapFocus } from './v2-view.ts';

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
  const [retained, setRetained] = useState<ComponentChildren>(null);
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
    const trap = (event: KeyboardEvent) => {
      const box = section.current;
      if (event.key !== 'Tab' || !box) return;
      const items = [...box.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter((element) => element.getClientRects().length);
      const to = wrapFocus(items.indexOf(document.activeElement as HTMLElement), items.length, event.shiftKey);
      if (to === undefined) return;
      event.preventDefault();
      (to < 0 ? box : items[to]).focus();
    };
    document.addEventListener('keydown', trap);
    return () => document.removeEventListener('keydown', trap);
  }, [open]);
  useEffect(() => {
    if (value) { setRetained(value); return; }
    const clear = setTimeout(() => setRetained(null), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160);
    return () => clearTimeout(clear);
  }, [value]);
  if (!value && !retained) return null;
  return <div class={value ? 'overlay' : 'overlay out'} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section ref={section} tabIndex={-1} class="drawer" role="dialog" aria-modal={value ? 'true' : undefined} aria-hidden={value ? undefined : 'true'}>
      <button class="close" onClick={close} aria-label="关闭侧栏">关闭</button>{value || retained}</section></div>;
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

