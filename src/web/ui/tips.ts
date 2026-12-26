// 提示：全站一个，悬停和聚焦都出，抽屉里也在最上面。
let box: HTMLElement | undefined, timer = 0, shown: Element | null = null, pinned = false;

/** 鼠标在哪：回执看它离得近不近 */
export const mouse = { at: [-9999, -9999] as [x: number, y: number] };

export const tipHide = (): void => {
  clearTimeout(timer);
  shown = null;
  pinned = false;
  if (box?.matches(':popover-open')) box.hidePopover();
};
/** 锁住的按钮点一下：提示停住，带一条“查看权限等级说明” */
export const tipPin = (el: Element): void => tipShow(el, undefined, true);
export const tipShow = (el: Element, at?: number, pin = false): void => {
  const self = el.hasAttribute('data-self');
  const text = self ? el.textContent : el.getAttribute('data-tip') ?? (el as HTMLElement).innerText;
  if (!text || (self && el.scrollWidth <= el.clientWidth + 1)) return;
  // 名字没被截断就不用再说一遍
  const cut = (e: Element) => e.scrollWidth > e.clientWidth + 1 || (e.classList.contains('l2') && e.scrollHeight > e.clientHeight + 1);
  if (el.hasAttribute('data-cut') && ![el, ...el.querySelectorAll('.cut,.l2')].some(cut)) return;
  if (!box) {
    box = document.createElement('div');
    box.id = 'tip';
    box.setAttribute('popover', 'manual');
    box.setAttribute('role', 'tooltip');
    document.body.append(box);
  }
  tipHide();
  shown = el;
  box.textContent = text;
  pinned = pin;
  box.classList.toggle('pin', pinned);
  if (pin && !document.querySelector('dialog[open]')) {
    const a = document.createElement('a');
    a.href = '#/settings/roles?see=levels';
    a.textContent = '查看权限等级说明';
    box.append(a);
  }
  box.showPopover();
  const r = el.getBoundingClientRect(), t = box.getBoundingClientRect();
  // 生词的解释往上弹：它多半在表头，往下弹正好盖住它说的那一行
  const up = r.bottom + t.height + 14 > innerHeight || (el.matches('.term') && r.top - t.height - 7 > (el.closest('dialog') ? 4 : 56));
  const mid = at != null && r.width > 320 ? at : r.left + Math.min(r.width, 320) / 2;
  box.style.left = Math.max(8, Math.min(innerWidth - t.width - 8, mid - t.width / 2)) + 'px';
  box.style.top = (up ? r.top - t.height - 7 : r.bottom + 7) + 'px';
};

// 没挂提示、自己又被截了的（一行放不下，或者限了行数放不下）：出它的全文。鼠标常落在里面的链接上，所以往上找最近的一个
const clipped = (e: Element) => {
  const s = getComputedStyle(e);
  return (s.textOverflow === 'ellipsis' && s.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1) || (
    s.webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 1
  );
};
const near = ({ target }: Event): Element | null => {
  if (!(target instanceof Element)) return null;
  const own = target.closest('[data-tip]');
  if (own) return own;
  let t: Element | null = target;
  while (t && t !== document.body && !clipped(t)) t = t.parentElement;
  return t === document.body ? null : t;
};
export const watchTips = (): void => {
  let px = 0;
  const seen = (e: PointerEvent) => {
    px = e.clientX;
    mouse.at = [px, e.clientY];
  };
  document.addEventListener('pointermove', seen, { passive: true, capture: true });
  document.addEventListener(
    'pointerdown',
    (e) => {
      seen(e);
      if (pinned && !box!.contains(e.target as Node)) tipHide();
    },
    { passive: true, capture: true }
  );
  document.addEventListener('pointerover', (e) => {
    const x = near(e);
    if (x === shown || pinned) return;
    tipHide();
    if (x)
      timer = window.setTimeout(() => {
        if (x.isConnected) tipShow(x, px);
      }, 180);
  });
  document.addEventListener('focusin', (e) => {
    const x = near(e);
    if (x?.matches(':focus-visible')) tipShow(x);
  });
  document.addEventListener('focusout', () => {
    if (!pinned) tipHide();
  });
  // 一滚就关；键盘走到屏幕外的一处，浏览器自己会滚一下，这时跟着挪，不关
  document.addEventListener(
    'scroll',
    () => {
      const at = document.activeElement;
      if (shown && !pinned && at?.matches(':focus-visible') && at.contains(shown)) tipShow(shown);
      else tipHide();
    },
    true
  );
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') tipHide();
  });
};
