// 分析页的“按火车”“按月份”：目标少时一个一块，多了画成条。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { State } from '../src/plan/types.ts';
import { startPages, type Shown } from './support/pages.ts';

/** 两块面板，每行：右边写的“兑现/总数”，画了几个小块，条说了什么、各段多长 */
const panels = (page: Shown) => page.all('ul', ({ props }) => String(props.class).startsWith('ver-bs')).map((ul) => ul.all('li').map((li) => {
  const [ok, n] = (li.text.match(/(\d+)\/(\d+) 个目标/) ?? []).slice(1).map(Number), [bar] = li.all('span', ({ props }) => props.class === 'ver-pb');
  return {
    ok, n,
    blocks: li.all('span', ({ props }) => props.class === 'ver-pp').flatMap((one) => one.all('i')).length,
    says: bar && [bar.props['aria-label'], bar.props['data-tip']],
    parts: bar?.all('i').map(({ props }) => parseFloat((props.style as { width: string }).width)),
  };
}));

test('S-36 有一行多于 40 个目标时，整块都画成条：兑现、未兑现各一段，长短按个数；不多时照旧一个一块', async (t) => {
  const few = await startPages(t);
  await few.as('dm');
  for (const row of panels(few.go('#/analysis')).flat()) assert.deepEqual([row.blocks, row.says], [row.n, undefined]);

  // 同一列火车再来 60 个，其中 1 个晚了
  const prepare = (s: State) => {
    const kept = Object.values(s.targets).find((k) => k.firstPlan && k.released?.shiftId === k.firstPlan.shiftId)!;
    for (let i = 0; i < 60; i++) s.targets[`N${i}`] = structuredClone({ ...kept, id: `N${i}` });
    Object.assign(s.targets.N0.firstPlan!, { shiftId: 'gone', release: '2027-01-04' });
  };
  const many = await startPages(t, { prepare });
  await many.as('dm');
  const both = panels(many.go('#/analysis'));
  assert.equal(both.length, 2);
  for (const rows of both) {
    const top = Math.max(...rows.map(({ n }) => n));
    assert.ok(top > 40);
    assert.ok(rows.some(({ n }) => n <= 40), '少的那几行也画条，不混着');
    for (const { ok, n, blocks, says, parts } of rows) {
      const text = `兑现 ${ok} 个，未兑现 ${n - ok} 个`;
      assert.deepEqual([blocks, says?.map((one) => String(one).replaceAll('\u2060', '').replaceAll('\u00a0', ' '))], [0, [text, text]]);
      assert.deepEqual(parts, [ok, n - ok].filter(Boolean).map((one) => (one / top) * 100));
    }
  }
  assert.ok(both[0].some(({ ok, n }) => n > 60 && n - ok === 1), '晚了的那 1 个也有一段');
});
