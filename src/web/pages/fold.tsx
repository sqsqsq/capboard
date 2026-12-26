// 抽屉里选填的几格：先收着，填过的、填错的自己展开。
import type { ComponentChildren } from 'preact';

/** open：里面有填过的或者有错；人自己点开、收起的照人的 */
export function Fold({ label, open, children }: { label: string; open: boolean; children: ComponentChildren }) {
  return (
    <details class="more-f" open={open || undefined}>
      <summary>{label}</summary>
      <div>{children}</div>
    </details>
  );
}
