import assert from 'node:assert/strict';
import type { Shown } from './pages.ts';

/** 上面的字，照先后都要有 */
export function reads({ text }: Shown, ...words: string[]) {
  let from = 0;
  for (const word of words) {
    const at = text.indexOf(word, from);
    assert.ok(at >= 0, `没有（或次序不对）“${word}”：\n${text}`);
    from = at + word.length;
  }
}
