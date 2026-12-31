// 每一页、每种身份都画得出来，字里没有漏出来的内部值；空库里每一页都有下一步。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Act, startPages, type Pages, type Shown } from './support/pages.ts';
import { reads } from './support/reads.ts';

const PAGES = [
  '#/home', '#/mine', '#/demand', '#/demand?view=list', '#/import', '#/version', '#/plan', '#/analysis',
  '#/demand/tasks', '#/version?tab=parts', '#/analysis?tab=people', '#/notices',
  '#/team', '#/team?group=all', '#/team?view=tests',
  ...['', '/people', '/groups', '/comps', '/roles', '/calendar', '/source', '/files', '/logs'].map((tab) => `#/settings${tab}`),
];
/** 产品、SE、SE 组长、开发组长、测试组长、开发、测试、测试经理、开发经理、管理员 */
const PEOPLE = ['pm1', 'se1', 'sel', 'dla', 'tl', 'dev1', 't1', 'tm', 'dm', 'adm'];

/** 漏出来的内部值、画坏了的字 */
const BROKEN = /undefined|\bnull\b|NaN|\[object|Invalid|，，|（）/;
/** 画一块，回它的毛病 */
function faults(at: string, paint: () => Shown): string[] {
  try {
    const { text } = paint(), bad = text.split('\n').filter((line) => BROKEN.test(line));
    return text.length > 10 ? bad.map((line) => `${at}：${line}`) : [`${at}：几乎是空的`];
  } catch (error) {
    return [`${at}：${(error as Error).stack!.split('\n').slice(0, 2).join(' ')}`];
  }
}
const walk = ({ go }: Pages, who: string, pages: string[]) => pages.flatMap((page) => faults(`${who} ${page}`, () => go(page)));
const ids = (state: Record<string, object>, kind: string) => Object.keys(state[kind]);
/** 每个对象自己的那一页 */
const own = (state: Record<string, object>) => [
  ...ids(state, 'demands').flatMap((id) => ['', '/work', '/need', '/log'].map((tab) => `#/demand/${id}${tab}`)),
  ...ids(state, 'shifts').flatMap((id) => ['', '/people', '/versions', '/log'].map((tab) => `#/version/shift/${id}${tab}`)),
  ...ids(state, 'trains').map((id) => `#/version/train/${id}`),
  ...ids(state, 'groups').map((id) => `#/team?group=${id}`),
  ...ids(state, 'people').map((id) => `#/team/person/${id}`),
];

test('H-05 V-19 每种身份把每一页走一遍', async (t) => {
  const pages = await startPages(t);
  const { state } = await pages.server.state();
  const bad: string[] = [];
  // 每个对象的页面，能改的和只能看的各走一遍
  for (const who of PEOPLE) {
    await pages.as(who);
    bad.push(...walk(pages, who, ['dm', 'pm1'].includes(who) ? [...PAGES, ...own(state)] : PAGES));
  }
  assert.deepEqual(bad, []);
});

test('H-31 H-32 空库里每一页都写下一步，不写成 0 或正常', async (t) => {
  const pages = await startPages(t, {
    data: 'empty',
    prepare: (state) => {
      state.people = { a1: { id: 'a1', name: '管理员甲', roles: ['管理员'], groupId: null, max: 0, active: true, leaves: [] } };
    },
  });
  await pages.as('a1');
  assert.deepEqual(walk(pages, '管理员', PAGES), []);
  // 前一步没办、眼下还谈不上的，单列出来说等什么，不催也不算已完成
  reads(pages.go('#/settings'), '尚未建组', '尚未新建火车', '后续步骤', '各组组长', '建组后再指定', '已完成', '工作日历');
  for (const page of PAGES.filter((hash) => !['#/settings/logs', '#/settings/files'].includes(hash))) {
    const shown = pages.go(page), text = shown.text;
    assert.doesNotMatch(text, /(^|进展|进度|人力|情况|负载)正常|人力够|(^|\D)0 (个|条|人|项)/m, `${page}\n${text}`);
    assert.ok(shown.can.length > 0, `${page} 没有下一步`);
  }
});

test('H-30 页面上每个能点的操作，抽屉都打得开、画得出来', async (t) => {
  const pages = await startPages(t), { state } = await pages.server.state(), bad: string[] = [], opened = new Set<string>();
  for (const who of ['dm', 'sel', 'tl', 'pm1', 'adm']) {
    await pages.as(who);
    const some = new Map<string, Act[]>();
    for (const act of [...PAGES, ...own(state)].flatMap((page) => pages.acts(page))) {
      const same = some.get(act.type) ?? [];
      // 同一个操作挑几个不同的对象就够，几百个按钮不用个个打开
      const again = same.some((one) => JSON.stringify(one.payload) === JSON.stringify(act.payload));
      // 有的操作不开抽屉，直接去一页办
      if (same.length < 4 && !again && !pages.U.forms[act.type]?.go && pages.U.can(act.type, act.payload).ok) some.set(act.type, [...same, act]);
    }
    for (const [type, list] of some) {
      opened.add(type);
      bad.push(...list.flatMap(({ payload }) => faults(`${who} ${type} ${JSON.stringify(payload)}`, () => pages.form(type, payload))));
    }
  }
  t.diagnostic(`打开过 ${opened.size} 种：${[...opened].sort().join(' ')}`);
  assert.deepEqual(bad, []);
});

test('V-22 地址里的筛选认不得，照没筛选的画，不坏整页', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  const odd = ['demand?only=x&state=x&view=x', 'team?group=x&show=x&from=2020-01-01', 'team?shift=x', 'team/person/x', 'version/shift/x', 'version/train/x',
    'demand/x', 'demand/D1/x', 'settings/x', 'settings/people?group=x', 'analysis?month=x&kind=x', 'home?x=1', 'plan?shift=x', 'mine?x=1'];
  assert.deepEqual(walk(pages, '开发经理丁', odd.map((hash) => `#/${hash}`)), []);
});

test('需求很多时矩阵一页 20 条，写明第几条到第几条、一共多少条，翻页不重不漏', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      for (let i = 0; i < 70; i++) {
        s.demands[`X${i}`] = { ...s.demands.D1, id: `X${i}`, name: `批量需求 ${i}`, rr: '' };
        s.order.push(`X${i}`);
        s.contents[`XC${i}`] = { ...Object.values(s.contents)[0], id: `XC${i}`, demandId: `X${i}` };
        s.targets[`XT${i}`] = { ...s.targets[Object.keys(s.targets)[0]], id: `XT${i}`, contentId: `XC${i}` };
      }
    },
  });
  await pages.as('dm');
  const shown = pages.go('#/demand');
  assert.match(shown.text, /第 1～20 条，共 \d\d 条/);
  const names = (page: typeof shown) => page.all('a').map((x) => x.text).filter((x) => /^批量需求 \d+$/.test(x)), seen = names(shown);
  for (let i = 2; i <= 5; i++) {
    const [next] = pages.go('#/demand').all('button', (b) => b.props['aria-label'] === `第 ${i} 页`);
    if (!next) break;
    (next.props.onClick as () => void)();
    seen.push(...names(pages.go('#/demand')));
  }
  assert.equal(new Set(seen).size, 70);
  assert.equal(seen.length, new Set(seen).size);
});
