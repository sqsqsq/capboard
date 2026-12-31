// 1.2.0 的旧用例，换成 2.0.0 的页面再守一遍：名单上该催谁分组、谁能办；先看变化、后填原因。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shellOf } from './support/keep.ts';
import { startPages } from './support/pages.ts';

test('H-35 没分组的只催干活的人：产品、开发经理写“无需分组”，本人看也一样；3 级能在名单上办，2 级看不到按钮', async (t) => {
  const pages = await startPages(t, { prepare: (state) => {
    state.people.n1 = { id: 'n1', name: '新人甲', empNo: 'T801', roles: ['开发'], groupId: null, max: 100, active: true, leaves: [] };
    state.applies.ap9 = { ...state.applies.ap1, id: 'ap9', name: '新人甲', empNo: 'T801', status: '已批', pending: [], granted: ['开发'], pool: 'gsv' };
  } });
  const row = (name: string) => pages.go(`#/settings/people?q=${name}`).all('tr').find(({ text }) => text.includes(name))!;
  const can = (name: string) => [...row(name).can, ...row(name).all('button').map(({ props }) => String(props['aria-label'] ?? ''))].join('、');
  for (const who of ['dm', 'tm']) {
    await pages.as(who);
    assert.match(row('新人甲').text, /未分组/, who);
    assert.match(can('新人甲'), /编辑|更多/, who);
    for (const name of ['产品甲', '开发经理丁']) {
      assert.match(row(name).text, /无需分组/, `${who} 看 ${name}`);
      assert.doesNotMatch(row(name).text, /未分组/);
      assert.doesNotMatch(can(name), /不分组/);
    }
  }
  await pages.as('dev5');
  assert.match(row('新人甲').text, /未分组/);
  assert.doesNotMatch(can('新人甲'), /编辑|不分组|更多/);
});

test('H-43 C-24 先看变化、后填原因：没填时变化已经列出来，填了以后还是那几条，这时才能保存', async (t) => {
  const pages = await startPages(t), payload = { items: [{ targetId: 'T3', shiftId: 'am-9.4' }] };
  await pages.as('dm');
  const look = (reason: string) => pages.act.preview('plan.set', { ...pages.act.form('plan.set', payload).vals, ...payload, reason });
  const before = look(''), after = look('让给更急的'), save = (reason: string) => pages.client.commit('plan.set', { ...payload, reason });
  assert.ok(before.changes.length > 0);
  assert.deepEqual(after.changes, before.changes);
  assert.equal((await save('')).ok, false);
  const { text } = pages.form('plan.set', payload);
  for (const word of ['晚于产品期望 29 天', '保存后的变化', '预计按期']) assert.ok(text.includes(word), `抽屉里没有“${word}”：\n${text}`);
  assert.equal((await save('让给更急的')).ok, true);
});

test('H-43 更新剩余：抽屉里列出跟着推的后面几项，各写原来哪天、改成哪天', async (t) => {
  const pages = await startPages(t);
  await pages.as('dev3');
  const { impact } = pages.act.preview('task.left', { taskId: 'K105', left: 14, reason: '工作量比估的多' });
  const { rows } = pages.U.impactGroups(impact).find(({ title }) => title === '任务')!, after = impact!.tasks.filter(({ id }) => id !== 'K105');
  assert.deepEqual(after.map(({ id }) => id), ['K106', 'K112']);
  for (const { name, end: [was, now] } of after) assert.deepEqual(rows.find((row) => row.name === name), { name, sub: '预计完成日', from: pages.U.cn(was!), to: pages.U.cn(now!) });
});

test('H-45 办完以后回执就在当前这一页的最上面，只有一处', async (t) => {
  const pages = await startPages(t), shell = shellOf(pages), payload = { items: [{ targetId: 'T6', shiftId: 'im-9.2' }] };
  await pages.as('dm');
  pages.go('#/plan');
  const done = await pages.client.commit('plan.set', payload);
  assert.ok(done.ok);
  pages.U.receipt(done.receipt);
  const [main] = shell().all('main'), slips = main.all('div', ({ props }) => props.class === 'rc-lane');
  assert.equal(slips.length, 1);
  assert.ok(main.text.startsWith(slips[0].text), main.text.slice(0, 200));
  assert.match(slips[0].text, /后续事项开发组长甲需为“消息撤回 · iOS 主线”的客户端组任务分配人员/);
});

test('H-45 没选身份时点了要写的事：先选人，选完接着打开那件事，按选的这个人办', async (t) => {
  const pages = await startPages(t, { options: { instance: '体验' } }), { U } = pages, payload = { items: [{ targetId: 'T6', shiftId: 'im-9.2' }] };
  U.open('plan.set', payload);
  assert.deepEqual(U.drawers().map(({ type }: { type: string }) => type), ['sign.in']);
  const [at] = U.drawers(), [pick] = pages.paint(U.C.Drawer, { type: at.type, payload: at.payload, at }).all('button', ({ text }) => text.includes('开发经理丁'));
  // 浏览器登录以后自己带上 Cookie，这里替它带
  const plain = globalThis.fetch;
  let me = '';
  globalThis.fetch = (url, init) => {
    if (String(url).endsWith('/login')) me = JSON.parse(String(init!.body)).id;
    return plain(url, { ...init, headers: { ...init?.headers as Record<string, string>, ...me ? pages.server.headers(me) : {} } });
  };
  (pick.props.onClick as () => void)();
  for (let turn = 0; turn < 100 && U.drawers().at(-1)!.type === 'sign.in'; turn++) await new Promise((go) => setTimeout(go, 20));
  const next = U.drawers().at(-1)!;
  assert.deepEqual([next.type, next.payload, pages.client.session().me], ['plan.set', payload, 'dm']);
});

test('F-56 R-08 统一账号：没登录点了要写的事去登录；登录了还没加入的先去加入', async (t) => {
  const pages = await startPages(t, { accounts: { admins: ['V900'] } }), { U } = pages, payload = { items: [{ targetId: 'T6', shiftId: 'im-9.2' }] };
  const gone: string[] = [], mode = pages.client.session().loginMode;
  assert.ok(mode.kind === 'redirect');
  location.assign = (url) => { gone.push(String(url)); };
  pages.go('#/plan');
  U.open('plan.set', payload);
  assert.deepEqual([gone, U.drawers()], [[mode.url], []]);
  // 登录插件认出了人，名单里还没有
  const plain = globalThis.fetch;
  globalThis.fetch = (url, init) => plain(url, { ...init, headers: { ...init?.headers as Record<string, string>, ...pages.server.headers(['V777', '新人甲']) } });
  await pages.client.start();
  U.open('plan.set', payload);
  assert.deepEqual([gone.length, U.drawers().map(({ type }: { type: string }) => type)], [1, ['apply.submit']]);
});

test('断线的提示写“看到的是几点的数据”，按北京时间，不看电脑的时区', async (t) => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/New_York';
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  const pages = await startPages(t), shell = shellOf(pages);
  await pages.as('dm');
  await pages.server.stop();
  await pages.client.pull();
  pages.go('#/home');
  const now = new Date().toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' });
  assert.ok(shell().text.includes(`当前显示的是 ${now} 的数据`), now);
});
