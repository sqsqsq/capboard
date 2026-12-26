// 界面底子：导航、1.x 的旧地址、各种身份看得见的字、矩阵的格子、协调表。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Role } from '../src/plan/types.ts';
import { cell, firstDay, stepDay } from '../src/web/ui/from.ts';
import { commonOf, fromOld, NAV } from '../src/web/ui/nav.ts';
import { startPages } from './support/pages.ts';
import { fresh, talk } from './support/plan-check.ts';

const navOf = (...roles: Role[]) => NAV.filter(([page]) => commonOf(roles).has(page)).map(([, name]) => name).join(' ');

test('H-72 按角色给导航，兼任取并集；没选身份、没有角色的也有可看的', () => {
  assert.equal(navOf('产品'), '工作台 需求 版本');
  assert.equal(navOf('SE'), '工作台 我的任务 需求 版本');
  assert.equal(navOf('开发'), '工作台 我的任务 需求');
  assert.equal(navOf('测试'), '工作台 我的任务 需求 版本');
  assert.equal(navOf('SE 组长'), '工作台 我的任务 需求 团队');
  assert.equal(navOf('测试组长'), '工作台 我的任务 版本 团队');
  assert.equal(navOf('开发组长'), '工作台 我的任务 需求 版本 排期 团队');
  assert.equal(navOf('开发经理'), '工作台 需求 版本 排期 团队 分析');
  assert.equal(navOf('测试经理'), '工作台 需求 版本 团队 分析');
  assert.equal(navOf('管理员'), '工作台 团队 设置');
  assert.equal(navOf('开发经理', '管理员'), '工作台 需求 版本 排期 团队 分析 设置');
  assert.equal(navOf(), '工作台 需求 版本 团队');
});

test('H-72 书签和聊天里的 1.x 地址还打得开，编号照旧；2.0.0 的地址不动', async (t) => {
  const now = {
    'people/roster': 'settings/people',
    'people/availability': 'team',
    people: 'team',
    'my-group': 'team',
    'my-tasks': 'mine',
    queue: 'plan',
    items: 'demand',
    'items/D1': 'demand/D1',
    overview: 'version',
    'overview/am-9.2': 'version/shift/am-9.2',
    'settings/pools': 'settings/groups',
    'settings/levels': 'settings/roles',
    'settings/changes': 'settings/logs',
    'settings/transfer': 'settings/files',
    'settings/calendar': 'settings/calendar',
    settings: 'settings',
    home: 'home',
    '': '',
    'demand/D1/work': 'demand/D1/work',
    'team/person/dev1': 'team/person/dev1',
    'version/train/A': 'version/train/A',
  };
  for (const [old, to] of Object.entries(now)) assert.equal(fromOld(old), to, old);
  // 真打开一遍：和新地址画出来的一样
  const pages = await startPages(t);
  await pages.as('dm');
  for (const [old, to] of [['items/D1', 'demand/D1'], ['overview/am-9.2', 'version/shift/am-9.2'], ['settings/pools', 'settings/groups']])
    assert.equal(pages.go(`#${old}`).text, pages.go(`#/${to}`).text, old);
});

test('H-56 十种角色和没进来的人，每一页看得见的字没有口语和旧叫法', async (t) => {
  const pages = await startPages(t), bad: string[] = [];
  fresh(undefined, undefined); // talk 从演示数据里认出哪些是用户填的字
  for (const who of ['', 'pm1', 'dev1', 'se1', 't1', 'dla', 'tl', 'sel', 'tm', 'dm', 'adm']) {
    if (who) await pages.as(who); // 刚起来时谁都没登录
    // 没进来的人，工作台和我的任务写的是怎么进来，在 web2-entry 里查
    for (const [page] of NAV.filter(([name]) => who || !['home', 'mine'].includes(name)))
      bad.push(...pages.go(`#/${page}`).text.split('\n').filter((line) => talk(line)).map((line) => `${who || '没进来'} ${page}：${line}`));
  }
  assert.deepEqual(bad, []);
});

test('抽屉里点了去别的页的链接，抽屉跟着收起；重新登录以后，抽屉里不再写登录过期', async (t) => {
  const pages = await startPages(t), { U } = pages;
  await pages.as('dm');
  pages.go('#/demand');
  Object.assign(globalThis, { scrollY: 0 }); // 换页时记滚到了哪里
  U.open('leave.add', {});
  assert.equal(U.drawers().length, 1);
  U.visit('#/settings/files');
  assert.equal(U.drawers().length, 0);
  const said = pages.paint(U.C.Trouble, { t: { code: 'login', title: '登录已过期', text: '请重新登录', clashes: [] } });
  assert.equal(said.text, '已登录。填写的内容仍保留，请再保存一次。');
});

test('H-55 连着换班次，停在最后点的那班；上一班勾的不带过去，回来还在', async (t) => {
  const pages = await startPages(t), { U } = pages;
  await pages.as('dm');
  Object.assign(globalThis, { scrollY: 0 });
  let tick = (_ids: string[]): void => {};
  const sel = () =>
    pages.paint(() => {
      const [ids, set] = U.useKeep<string[]>('sel', []);
      tick = set;
      return U.h('i', { children: ids.join() });
    }).text;
  U.visit('#/version/shift/am-9.3');
  assert.equal(sel(), '');
  tick(['T1']);
  assert.equal(sel(), 'T1');
  U.visit('#/version/shift/am-9.4');
  U.visit('#/version/shift/im-9.2');
  assert.equal(U.route().path, 'version/shift/im-9.2');
  assert.equal(sel(), '');
  U.visit('#/version/shift/am-9.3');
  assert.equal(sel(), 'T1');
});

test('团队页直接接单没存上：标题写“回复未保存”，不写“接单未保存”，下面写原因', async (t) => {
  const pages = await startPages(t), { U } = pages, next = globalThis.fetch;
  globalThis.fetch = async (url, init) => (
    String(url).includes('act/work.reply')
      ? Response.json({ error: { code: 'VALIDATION_ERROR', message: '请填写原因', details: {} } }, { status: 422 })
      : next(url, init)
  );
  for (const id of ['dla', 'dlb', 'dlc', 'dld', 'tla', 'tlb']) {
    await pages.as(id);
    const [take] = pages.go('#/team').all('button', (b) => /^(按期)?接单$/.test(b.text) && b.props['aria-disabled'] !== 'true');
    if (!take) continue;
    await (take.props.onClick as () => unknown)();
    const until = Date.now() + 5000;
    while (!U.receipt() && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
    const { title, changes } = U.receipt()!;
    assert.deepEqual([title, changes], ['回复未保存', ['请填写原因']]);
    return;
  }
  assert.fail('演示数据里没有组长能直接接单的任务');
});

test('没排期的格子，期望班次下面那行：派给组了写“待评估”，还没分工写“暂无法估算”', () => {
  const at = (date: string) => ({ shiftId: 'am-9.2', date });
  const note = (more: object) =>
    cell(
      { id: 'T1', trainId: 'A', cell: '没排期', cellText: '未排期', expect: at('2027-03-25'), ...more } as Parameters<typeof cell>[0]
    ).wantNote;
  assert.equal(note({ groups: ['g1'] }), '待评估');
  assert.equal(note({ groups: [] }), '暂无法估算');
  assert.equal(note({}), '暂无法估算');
  assert.equal(note({ earliest: at('2027-04-23') }), '晚于期望');
  assert.equal(note({ earliest: at('2027-03-25') }), '可按期');
  assert.equal(note({ expect: null }), '');
});

test('协调表：后一步工作量待估的写“暂可按期”，赶不上的写晚几天；没有交付目标、只有截止日的也画得出来', async (t) => {
  const pages = await startPages(t), { state } = await pages.server.state();
  await pages.as('dm');
  const task = (Object.values(state.tasks) as { id: string; serves: string[] }[]).find((one) => one.serves.length > 0)!,
    targetId = task.serves[0];
  const { trainId } = state.targets[targetId];
  const cells = (more: object) => pages
    .paint(pages.U.C.CoordTable, {
      taskId: task.id,
      note: false,
      rows: [{ basis: '计划', targetId, trainId, by: '2027-03-15', readyOn: '2027-03-12', ...more }]
    })
    .all('td')
    .map((td) => td.text);
  const hit = (more: object) => cells(more).at(-1)!;
  assert.match(hit({ ok: true, unsure: true }), /^暂可按期/);
  assert.match(hit({ ok: true }), /^可按期/);
  assert.equal(hit({ ok: false, late: 3 }), '晚 3 天');
  const alone = { targetId: null, trainId: null, shiftId: null, ok: true };
  assert.equal(cells({ ...alone, basis: '写的' })[0], 'SE 指定');
  assert.equal(cells({ ...alone, basis: '完成日' })[0], '不随火车发布');
});

test('F-42 V-20 人力页每天的明细，键盘也走得到：方向键跳过没安排的日子，到边不动；一天都没有安排就停在今天', () => {
  const none = { pct: 0, parts: [] },
    work = { pct: 60, parts: [{ color: 1, pct: 60, name: '统一消息能力' }] },
    leave = { pct: 0, leave: true, parts: [] };
  const days = [none, work, none, none, leave, none];
  assert.deepEqual([firstDay(days, 0), firstDay(days, 2), firstDay(days, -1)], [1, 4, 1]);
  assert.deepEqual([stepDay(days, 1, 1), stepDay(days, 4, -1)], [4, 1]);
  assert.deepEqual([stepDay(days, 4, 1), stepDay(days, 1, -1)], [4, 1]);
  assert.deepEqual([firstDay([none, none], 1), stepDay([none, none], 1, -1)], [1, 1]);
});

test('H-45 保存以前就写出办完以后自己还要接着办的，摆在“保存后的变化”最前面', async (t) => {
  const pages = await startPages(t, {
    prepare: (state) => {
      state.people.dla.roles = ['开发组长', '开发经理'];
      for (const k of Object.values(state.trains)) k.managers = [...(k.managers ?? []), 'dla'];
    }
  });
  await pages.as('dla');
  const payload = { items: [{ targetId: 'T6', shiftId: 'im-9.2' }] }, { own } = pages.act.preview('plan.set', payload);
  assert.equal(own?.length, 1);
  const lines = pages.form('plan.set', payload).text.split('\n'), at = lines.indexOf('保存后的变化');
  assert.deepEqual(lines.slice(at + 1, lines.length).filter((x) => x === '后续事项' || x === own![0]).slice(0, 2), ['后续事项', own![0]]);
  assert.ok(lines.indexOf('后续事项') < lines.indexOf('交付'), lines.join('｜'));
});

test('U-15 没选身份点了要写的事，又把选身份关掉：过后在首页选了人，不再接着打开', async (t) => {
  const pages = await startPages(t, { options: { instance: '体验' } }), { U } = pages;
  U.open('demand.create');
  const [at] = U.drawers();
  assert.equal(at.type, 'sign.in');
  const [x] = pages.paint(U.C.Drawer, { type: at.type, payload: at.payload, at }).all('button', (b) => b.props['aria-label'] === '关闭');
  (x.props.onClick as () => void)();
  await new Promise((go) => setTimeout(go, 200));
  const plain = globalThis.fetch;
  let me = '';
  globalThis.fetch = (url, init) => {
    if (String(url).endsWith('/login')) me = JSON.parse(String(init!.body)).id;
    return plain(url, { ...init, headers: { ...init?.headers as Record<string, string>, ...me ? pages.server.headers(me) : {} } });
  };
  U.open('sign.in');
  const [again] = U.drawers(),
    [pick] = pages
      .paint(U.C.Drawer, { type: again.type, payload: again.payload, at: again })
      .all('button', ({ text }) => text.includes('产品甲'));
  (pick.props.onClick as () => void)();
  for (let turn = 0; turn < 100 && !pages.client.session().me; turn++) await new Promise((go) => setTimeout(go, 20));
  await new Promise((go) => setTimeout(go, 50));
  assert.deepEqual([pages.client.session().me, U.drawers().map(({ type }) => type)], ['pm1', []]);
});

test('N-04 变更记录写明从哪来：看板里点的不写，升级来的写 1.2.0，刷新来的才标 DevOps；过去没有记录的那天写“没有记录”', async (t) => {
  const { U, paint } = await startPages(t), row = { when: '3 月 4 日', by: '产品甲', text: '提出需求' };
  const rows = U.as.log([row, { ...row, from: '看板' }, { ...row, from: '1.2.0' }, { ...row, from: 'DevOps' }, { ...row, from: '文件核对' }]);
  assert.deepEqual(rows.map((r) => [r.src, r.way]), [
    [false, undefined],
    [false, undefined],
    [false, '1.2.0 的记录'],
    [true, '来自 DevOps 刷新'],
    [false, '来自文件核对']
  ]);
  const day = { pct: 0, parts: [] }, leave = { pct: 50, leave: true, parts: [{ name: '证书更换', pct: 50 }] };
  const load = paint(U.C.Load, {
    days: ['2027-03-03', '2027-03-04', '2027-03-05'],
    today: '2027-03-04',
    people: [{ id: 'dev1', name: '开发 1', days: [{ ...day, none: true }, day, leave], tasks: [] }]
  });
  assert.deepEqual(
    load.all('span', (x) => 'data-tip' in x.props && String(x.props.class).startsWith('ld-d')).map((x) => x.props['data-tip']),
    [
      '3 月 3 日 没有记录', '3 月 4 日 未安排工作', '3 月 5 日 请假，仍安排 50%\n证书更换 50%'
    ]
  );
});
