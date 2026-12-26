// 把一段字复制给别人：结果写在按钮上，不另弹提示。
import type { ComponentChildren } from 'preact';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';

const { C } = U;
const { useEffect, useState } = U.hooks as typeof import('preact/hooks');

async function put(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  // 内网多半用 http 打开，浏览器这时不给 navigator.clipboard，只能选中再复制
  const box = document.createElement('textarea'), was = document.activeElement as HTMLElement | null;
  box.value = text;
  box.style.cssText = 'position:fixed;opacity:0';
  document.body.append(box);
  box.select();
  const done = document.execCommand('copy');
  box.remove();
  was?.focus();
  if (!done) throw new Error('copy');
}

/** text 点的时候才算 */
export function Copy({ text, children, ...rest }: { text: () => string; children: ComponentChildren; [prop: string]: unknown }) {
  const [state, setState] = useState<'' | 'ok' | 'bad'>('');
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(''), 2400);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <C.Btn
      sm
      {...rest}
      icon={state === 'ok' ? 'check' : undefined}
      onClick={() => put(text()).then(() => setState('ok'), () => setState('bad'))}
    >
      <span aria-live="polite">{state === 'ok' ? '已复制' : state === 'bad' ? '复制失败，请重试' : children}</span>
    </C.Btn>
  );
}

// 前面的标记让记事本、Excel 认出是 UTF-8
export const saveText = (name: string, text: string) => saveBlob(name, new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' }));

export function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url));
}
