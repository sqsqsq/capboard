// 人力投入页取数的先后：和 report-220 分开放，那一份要随包带走，这一份要源码才能跑。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startPages } from './support/pages.ts';

test('Y09 R25 换月份、换组、看原值、失败重试：标题、范围、导出和数一直是同一个条件的，迟到的旧结果不算', async (t) => {
  const p = await startPages(t, { today: '2027-03-04' });
  await p.as('dm');
  const go = globalThis.fetch, held: { url: string; free: (fail?: boolean) => void }[] = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('api/v2/report?')) return go(url, init);
    // 不理会取消，照样送到：最坏的先后
    const got = await go(url, { ...init, signal: undefined });
    return new Promise((done) => {
      held.push({ url: String(url), free: (fail) => done(fail ? new Response(JSON.stringify({ error: { code: 'X', message: '服务繁忙' } }), { status: 500, headers: { 'content-type': 'application/json' } }) : got) });
    });
  };
  t.after(() => { globalThis.fetch = go; });
  const until = async (ok: () => boolean) => {
    for (let i = 0; !ok(); i++) {
      assert.ok(i < 400, '一直没等到');
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const live = p.live(), at = (month: string, more = '') => live.go(`#/analysis/people?at=${month}${more}`), last = () => live.shown().at(-1)!.text;
  const arrive = async (n: number, fail = false) => {
    await until(() => held.length > n);
    held[n].free(fail);
    await new Promise((r) => setTimeout(r, 30));
  };
  at('2027-03');
  await arrive(0);
  const march = last().match(/2027 年 3 月剩余期间预计投入 ([\d.,]+ 人天)/)?.[1] ?? '';
  assert.ok(march);

  // 5 月的压着，切 4 月，4 月先到，5 月再到
  at('2027-05');
  assert.match(last(), /正在汇总人力投入…/);
  assert.ok(!last().includes(march) && !last().includes('导出 Excel'));
  await until(() => held.length > 1);
  at('2027-04');
  await arrive(2);
  assert.match(last(), /2027 年 4 月预计投入/);
  await arrive(1);
  assert.match(last(), /2027 年 4 月预计投入/);

  // 换组、看原值也一样
  at('2027-04', '&groups=gse');
  assert.match(last(), /正在汇总人力投入…/);
  await arrive(3);
  at('2027-04', '&groups=gse&old=1');
  assert.match(last(), /正在汇总人力投入…/);

  // 没取到的只写没取到；换到别的月份不带过去，重试还是这个条件
  await arrive(4, true);
  assert.match(last(), /未能读取人力投入.*服务繁忙/s);
  assert.doesNotMatch(last(), /人天|导出 Excel/);
  at('2027-03');
  assert.match(last(), /正在汇总人力投入…/);
  assert.doesNotMatch(last(), /服务繁忙/);
  await arrive(5);
  assert.ok(last().includes(`2027 年 3 月剩余期间预计投入 ${march}`));

  // 每画一遍都对：写了数的，标题、副标题、导出是同一个月
  for (const shown of live.shown()) {
    const month = shown.text.match(/2027 年 (\d) 月(?:已记录|预计|剩余)/)?.[1];
    if (!month) continue;
    assert.match(shown.text, new RegExp(`整个部门，2027 年 ${month} 月 1 日|SE 组，2027 年 ${month} 月 1 日`));
    assert.ok(shown.all('a', ({ props }) => String(props.href).includes(`from=2027-0${month}-01`)).length, `导出不是 ${month} 月的`);
  }
});
