import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { barDot, WHEEL, wheel, type BarBlock } from './v2-view.ts';

const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 班次条（说明书 5.2 节“班次条”，D-159；照原型 shell.js 改成部件）：日历里所有班排成一排，像选日期的滚轮。
 *  选中的永远在正中、最大；两边按离中线的远近连续变小、变淡、往中间靠。只用 scroll-snap、平滑滚动、transform、opacity，
 *  滚动时用 requestAnimationFrame 算每块的样子，不动布局，不引入轮播库。selected 为空时条上不选任何一班（人力页按日子看）。 */
export function TrainBar({ blocks, selected, note, onSelect }: { blocks: BarBlock[]; selected?: string; note?: string; onSelect: (train: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLAnchorElement>(null);
  const [sel, setSel] = useState(selected);
  const [far, setFar] = useState(false);   // “回到当前”出不出；不出的时候不渲染，不进 Tab 顺序（D-162）
  // 滚动、拖动的状态放在 ref 里，不为每一帧重画。
  const live = useRef({ blocks, sel, onSelect, far: false, down: false, moved: false, armed: false, x0: 0, s0: 0, raf: 0, quiet: undefined as ReturnType<typeof setTimeout> | undefined });
  Object.assign(live.current, { blocks, sel, onSelect });
  const current = blocks.find((block) => block.current);
  const index = (train?: string) => live.current.blocks.findIndex((block) => block.train === train);
  const ok = (i: number) => !!live.current.blocks[i] && !live.current.blocks[i].off;
  const how = (): ScrollBehavior => still() ? 'auto' : 'smooth';

  function draw() {
    const sc = scroller.current;
    if (!sc) return;
    const m = sc.scrollLeft / WHEEL.step;
    sc.querySelectorAll<HTMLElement>('.tb').forEach((element, i) => {
      const look = wheel(i - m, element.classList.contains('off'));
      element.style.transform = `translateX(${look.shift.toFixed(1)}px) scale(${look.scale.toFixed(3)})`;
      element.style.opacity = look.alpha.toFixed(3);
      element.style.zIndex = String(20 - Math.round(Math.abs(i - m)));
      element.style.setProperty('--kd', look.kd.toFixed(3));
      element.style.setProperty('--kn', look.kn.toFixed(3));
      element.style.setProperty('--c', look.c.toFixed(3));
    });
    const at = live.current.blocks.findIndex((block) => block.current);
    const away = at >= 0 && Math.abs(at - m) > 2.5;
    back.current?.classList.toggle('on', away);
    if (away !== live.current.far) { live.current.far = away; setFar(away); }
  }
  const paint = () => { if (!live.current.raf) live.current.raf = requestAnimationFrame(() => { live.current.raf = 0; draw(); }); };
  /** 打开时、别处带来另一班时：选中的直接在正中，不播动画。 */
  const place = (train?: string) => {
    const sc = scroller.current;
    const i = index(train ?? live.current.blocks.find((block) => block.current)?.train);
    if (sc && i >= 0) sc.scrollLeft = i * WHEEL.step;
    live.current.armed = false;
    draw();
  };
  function commit(i: number) {
    const train = live.current.blocks[i]?.train;
    if (!ok(i) || train === live.current.sel) return;
    live.current.sel = train;
    setSel(train);
    live.current.onSelect(train);
  }
  function go(i: number) {
    if (!ok(i)) { const at = index(live.current.sel); if (at >= 0) scroller.current?.scrollTo({ left: at * WHEEL.step, behavior: how() }); return; }   // 点不了的不换班，条回到选中的那班
    scroller.current?.scrollTo({ left: i * WHEEL.step, behavior: how() });
    commit(i);
  }
  const nearest = (i: number) => live.current.blocks.map((_, j) => j).filter(ok).sort((a, b) => Math.abs(a - i) - Math.abs(b - i))[0];
  /** 滑停了：中线上的那块就是选中的班；停在点不了的班上，滑回最近一个能选的。 */
  function settle() {
    const sc = scroller.current;
    if (!sc || live.current.down || !live.current.armed) return;
    live.current.armed = false;
    const i = Math.round(sc.scrollLeft / WHEEL.step);
    if (ok(i)) commit(i);
    else go(nearest(i));
  }
  const center = () => live.current.sel ? index(live.current.sel) : Math.round((scroller.current?.scrollLeft ?? 0) / WHEEL.step);
  const step = (k: number) => {
    const on = live.current.blocks.map((_, j) => j).filter(ok);
    const from = center();
    go(k > 0 ? on.find((j) => j > from) ?? -1 : on.findLast((j) => j < from) ?? -1);
  };

  // 别处带来另一班才挪；自己刚换的班（地址跟着变回来）不挪，免得打断平滑滚动。按日子看时条停在原处。
  const first = useRef(true);
  useLayoutEffect(() => {
    const initial = first.current;
    first.current = false;
    if (!initial && selected === live.current.sel) return;
    live.current.sel = selected;
    setSel(selected);
    if (selected || initial) place(selected); else draw();
  }, [selected]);
  useLayoutEffect(() => draw());
  useEffect(() => {
    const sc = scroller.current!;
    const ended = () => { clearTimeout(live.current.quiet); settle(); };
    const resize = () => { if (!live.current.down) place(live.current.sel); };
    const move = (event: PointerEvent) => {
      const state = live.current;
      if (!state.down || (!state.moved && Math.abs(event.clientX - state.x0) < 5)) return;
      state.moved = true;
      sc.classList.add('drag');
      sc.scrollLeft = state.s0 - (event.clientX - state.x0);
    };
    const up = () => {
      const state = live.current;
      if (!state.down) return;
      state.down = false;
      if (!state.moved) return;
      const i = Math.min(state.blocks.length - 1, Math.max(0, Math.round(sc.scrollLeft / WHEEL.step)));
      const done = () => sc.classList.remove('drag');
      // 已经停在格子上（比如拖到头了）就不会再有 scrollend，直接按停下处理。
      if (still() || Math.abs(sc.scrollLeft - i * WHEEL.step) < 1) { sc.scrollLeft = i * WHEEL.step; done(); settle(); return; }
      sc.scrollTo({ left: i * WHEEL.step, behavior: how() });
      sc.addEventListener('scrollend', done, { once: true });
      setTimeout(done, 600);
    };
    sc.addEventListener('scrollend', ended);
    addEventListener('resize', resize);
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    return () => { sc.removeEventListener('scrollend', ended); removeEventListener('resize', resize); removeEventListener('pointermove', move); removeEventListener('pointerup', up); cancelAnimationFrame(live.current.raf); };
  }, []);

  const at = sel ? blocks.findIndex((block) => block.train === sel) : -1;
  const left = at >= 0 && !blocks.some((block, i) => i < at && !block.off);
  const right = at >= 0 && !blocks.some((block, i) => i > at && !block.off);
  return <nav class={`tbar${sel ? '' : ' none'}`} aria-label="班次条">
    {note && <div class="tbar-note">{note}</div>}
    {current && far && <a ref={back} class="tbar-back link on" href="#" onClick={(event) => { event.preventDefault(); go(index(current.train)); }}>回到当前 {current.train}</a>}
    <div ref={scroller} class="tbar-sc" tabIndex={0} aria-label="班次条：← → 换班"
      onScroll={() => { paint(); clearTimeout(live.current.quiet); live.current.quiet = setTimeout(settle, 160); }}
      onWheel={() => { live.current.armed = true; }} onTouchStart={() => { live.current.armed = true; }}
      onPointerDown={(event) => {
        live.current.armed = true;
        if (event.pointerType !== 'mouse' || event.button !== 0) return;
        Object.assign(live.current, { down: true, moved: false, x0: event.clientX, s0: scroller.current?.scrollLeft ?? 0 });
      }}
      onKeyDown={(event) => { if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return; event.preventDefault(); step(event.key === 'ArrowRight' ? 1 : -1); }}
      onClick={(event) => {
        if (live.current.moved) { live.current.moved = false; return; }   // 拖完松手不算点
        const block = (event.target as HTMLElement).closest<HTMLElement>('.tb');
        if (block) go(Number(block.dataset.i));
      }}>
      {blocks.map((block, i) => <div key={block.train} class="tslot"><div class={`tb${block.off ? ' off' : ''}${block.train === sel ? ' sel' : ''}`} data-i={i}
        data-help={block.tip} role="button" aria-current={block.train === sel ? 'true' : undefined}
        aria-disabled={block.off ? 'true' : undefined} aria-label={block.off ? block.why : undefined}>
        <div class="n num">{block.train}<i class={`tdot ${barDot(block)}`}/>{block.current && <span class="tag">当前</span>}</div>
        <div class="d num">{block.date}</div>
        <div class="s num">{block.status.map((part, j) => <span key={j} class={part.tone || undefined}>{part.text}</span>)}</div></div></div>)}
    </div>
    <button type="button" class={`tbar-arr l${left || at < 0 ? ' no' : ''}`} disabled={left || at < 0} aria-label="前一班" onClick={() => step(-1)}>‹</button>
    <button type="button" class={`tbar-arr r${right || at < 0 ? ' no' : ''}`} disabled={right || at < 0} aria-label="后一班" onClick={() => step(1)}>›</button>
  </nav>;
}
