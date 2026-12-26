// 几千行的矩阵：先画一屏多一点，快滚到底再接着画。画到第几行记着，从详情回来还在原处。
import { U } from '../ui/base.tsx';

const { C } = U;
const { useEffect, useRef } = U.hooks as typeof import('preact/hooks');
const STEP = 60;

/** 现在画几行；一共 total 行都画了，more 就是空的 */
export function useRows(name: string, total: number) {
  const [n, setN]: [number, (n: number) => void] = U.useKeep(`rows:${name}`, STEP), end = useRef<HTMLDivElement>(null);
  const grow = () => setN(n + STEP), left = n < total;
  useEffect(() => {
    if (!left) return;
    // 离底还有半屏多就接着画，平时看不到停顿
    const see = new IntersectionObserver(([at]) => { if (at?.isIntersecting) grow(); }, { rootMargin: '600px' });
    see.observe(end.current!);
    return () => see.disconnect();
  }, [n, left]);
  return {
    n,
    more: left && (
      <div class="demand-more" ref={end}>
        <span class="cap">{`已显示 ${n} 条，共 ${total} 条`}</span>
        <C.Btn sm onClick={grow}>继续显示</C.Btn>
      </div>
    ),
  };
}
