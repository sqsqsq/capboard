import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { identityLine } from '../src/web/accounts.ts';
import { receiptAfter, receiptSpot } from '../src/web/receipt-caption.ts';
import { heads, historyNote, levelChange, noticeBlock, noticeLine, opsLine, peopleQuery, receiptSecondLine, poolActions, recordActions, roleBoxes, roleLevelReceipt, rosterFilter, rosterGroups, type Permissions } from '../src/web/roster-view.ts';
import { startAccounts } from './support/accounts.ts';
import { config } from './support/d1.ts';

// 第 9 组网页（9.1 入口和回执、9.2 名单卡片和人员抽屉、9.4 权限说明）：页面上的字和按钮由 roster-view.ts 拼，这里拿接口的真数据测。
const web = join(process.cwd(), 'src', 'web');
const source = { skip: !existsSync(web) && '没有源码' };

/** 选人模式的 D1，今天 3 月 4 日。 */
async function pickD1(t: TestContext) {
  const clock = createClock('2027-03-04');
  const store = await SQLiteStore.open(':memory:', clock);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar: config, instance: '体验', logError: (_, error) => t.diagnostic(String(error)) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return async (path: string, user?: string, method = 'GET', body?: object) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1${path}`, { method,
      body: body && JSON.stringify({ baseVersion: await store.currentVersion(), ...body }),
      headers: { ...user ? { 'X-Capboard-User': encodeURIComponent(user) } : {}, ...body ? { 'Content-Type': 'application/json' } : {} } });
    const json = await response.json() as any;
    assert.equal(response.status, 200, `${method} ${path} ${JSON.stringify(json.error)}`);
    return json;
  };
}

const groupsOf = async (get: Awaited<ReturnType<typeof pickD1>>, user: string, level: number, unified = false) => {
  const [roster, { pools }] = await Promise.all([get('/pool', user), get('/pools', user)]);
  return rosterGroups({ people: roster.people, pools, leaves: roster.leaves, today: '2027-03-04', level, unified });
};

test('F-51 / H-29 逐页看入口', async (t) => {
  const get = await pickD1(t);
  // 名单：3 级以上“编辑”，不到 3 级“看详情”，按钮名称带人名
  const lead = (await groupsOf(get, '开发组长甲', 4)).flatMap((group) => group.cards);
  assert.ok(lead.every((card) => card.buttons.length === 1 && card.buttons[0].label === '编辑' && card.buttons[0].aria === `编辑 ${card.name}`));
  const dev = (await groupsOf(get, '开发 5', 2)).flatMap((group) => group.cards);
  assert.ok(dev.every((card) => card.buttons.map(({ label }) => label).join() === '看详情'));
  // 池管理：“编辑”（3 级）、“成员”；待确认池不放“编辑”，写“不算产能”
  const { pools } = await get('/pools');
  assert.deepEqual(poolActions(pools[0], 3), { buttons: ['编辑', '成员'] });
  assert.deepEqual(poolActions(pools[0], 2), { buttons: ['成员'] });
  assert.deepEqual(poolActions({ ...pools[0], pending: true }, 4), { buttons: [], note: '不算产能' });
  // 请假借调、并行任务：还没开始的“修改”“取消”；已开始的只有“修改”，写怎么提前结束；不到 3 级没有按钮
  await get('/pool/leaves', '开发组长甲', 'POST', { person: '开发 4', from: '2027-03-08', to: '2027-03-19', note: '借调到云组' });
  await get('/pool/leaves', '开发组长甲', 'POST', { person: 'SE 2', from: '2027-03-01', to: '2027-03-05', note: '年假', reason: '补登' });
  await get('/pool/parallel', '开发组长甲', 'POST', { type: '问题处理', personId: '姓名:SE 2', pct: 50, from: '2027-03-01', to: '2027-03-12', reason: '补登' });
  const roster = await get('/pool', '开发组长甲');
  const leave = (name: string) => roster.leaves.find(({ person }: any) => person === name);
  assert.deepEqual(recordActions(leave('开发 4'), '2027-03-04', 4), { buttons: ['修改', '取消'] });
  const started = { buttons: ['修改'], note: '已开始，不能取消；要提前结束，改结束日期' };
  assert.deepEqual(recordActions(leave('SE 2'), '2027-03-04', 4), started);
  assert.deepEqual(recordActions(roster.parallel[0], '2027-03-04', 3), started);
  assert.deepEqual(recordActions(leave('开发 4'), '2027-03-04', 2), { buttons: [] });
  assert.deepEqual(recordActions({ ...roster.parallel[0], type: '缓冲', from: '2027-03-08' }, '2027-03-04', 3), { buttons: [] }, '缓冲要 4 级');
  // 待批的申请：行上“审批”（D1 是选人模式，没有这一块，看源码）
  if (!source.skip) assert.match(readFileSync(join(web, 'index.tsx'), 'utf8'), /aria-label=\{`审批 \$\{row\.name\}`\}.*>审批<\/button>/);
});

test('F-51 / H-29 回执 10 秒后还在', async (t) => {
  // 回执在那一块下面，10 秒后还在，打开别的抽屉以后收起（5.23 节）
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const get = await pickD1(t);
  // 改一次开发 5 的可投入比例：回执第二行写通知了几个人，“看谁收到什么”按人列
  const saved = await get('/pool/people/' + encodeURIComponent('姓名:开发 5'), '开发组长甲', 'PATCH', { pct: 50, reason: 'H-29' });
  const receipt = { text: '已把开发 5 的可投入比例改为 50%。', notices: saved.notices };
  assert.equal(noticeLine(saved.notices), saved.notices.length ? `通知了 ${saved.notices.length} 人，每人一条` : '');
  assert.equal(noticeLine([]), '', '没有通知的不写人数');
  assert.equal(receiptSecondLine(undefined, noticeLine([])), '', '没有第二行内容的只写一行');
  assert.equal(receiptSecondLine('27.04 封版 4 月 9 日 → 4 月 8 日', '通知了 11 人，每人一条'), '真改了的：27.04 封版 4 月 9 日 → 4 月 8 日。通知了 11 人，每人一条。');
  assert.deepEqual(noticeBlock([{ to: { id: 'a', name: '开发组长甲' }, title: '开发甲组超载' }]), { head: '通知 · 1 人，每人一条', lines: ['开发组长甲：开发甲组超载'] });
  let shown = receiptAfter(undefined, { type: 'write', receipt });
  t.mock.timers.tick(10_000);
  shown = receiptAfter(shown, { type: 'tick' });
  assert.equal(shown, receipt, '10 秒后还在');
  assert.equal(receiptAfter(shown, { type: 'drawer' }), undefined, '打开别的抽屉以后收起');
  assert.equal(receiptAfter(shown, { type: 'close' }), undefined, '点“关闭”收起');
  assert.equal(receiptAfter(shown, { type: 'page' }), undefined, '换页收起');
  const next = { text: '下一件' };
  assert.equal(receiptAfter<object>(shown, { type: 'write', receipt: next }), next, '做下一件写操作，换成新的');
  // 回执在做这件事的那一块下面（5.23 节）：在块里点的放那一块；在抽屉里保存的放打开抽屉的那一块；从抽屉里再开抽屉的不换；都没有的放页面顶部
  const at = (drawer: boolean, anchor?: string) => ({ closest: (selector: string) => selector === '.drawer' ? drawer ? { getAttribute: () => null } : null
    : anchor ? { getAttribute: () => anchor } : null });
  const opener = receiptSpot(at(false, 'group:P-001'));
  assert.equal(opener, 'group:P-001', '名单那一组里点“编辑”打开抽屉');
  assert.equal(receiptSpot(at(true), opener), 'group:P-001', '抽屉里保存，回执在那一组下面');
  assert.equal(receiptSpot(at(false, 'leaves')), 'leaves', '请假借调表里点的');
  assert.equal(receiptSpot(at(false)), undefined, '不在哪一块里的，放页面顶部');
  // 回执组件不再按时间收起
  if (!source.skip) {
    const feedback = readFileSync(join(web, 'feedback.tsx'), 'utf8');
    const bar = feedback.slice(feedback.indexOf('export function ReceiptBar'));
    assert.doesNotMatch(bar, /setTimeout/);
    assert.match(bar, />关闭<\/button>/);
    assert.match(bar, /看谁收到什么 →/);
    // 页面上：块带 data-receipt，块下面放 ReceiptSlot；页面顶部只放没有那一块的（兜底）
    const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
    assert.match(tsx, /<section class="sec" data-receipt=\{receipt\}>.*\{receipt && <ReceiptSlot anchor=\{receipt\}\/>\}<\/section>/s);
    assert.match(tsx, /\{feedback && \(!feedback\.receipt\.anchor \|\| orphan\) && <ReceiptBar /);
    assert.match(tsx, /receipt = \{ \.\.\.receipt, anchor: receiptSpot\(lastClick\.current, opener\.current\) \}/);
    assert.match(tsx, /data-receipt=\{`group:\$\{group\.id\}`\}/);
    assert.match(tsx, /<ReceiptSlot anchor=\{`group:\$\{group\.id\}`\}\/><\/section>/);
    for (const block of ['todo', 'mine', 'leaves', 'parallel', 'pools', 'assignments']) assert.match(tsx, new RegExp(`receipt="${block}"`), block);
    const calendar = readFileSync(join(web, 'calendar-page.tsx'), 'utf8');
    assert.match(calendar, /data-receipt="confirm"[\s\S]*<ReceiptSlot anchor="confirm"\/>/);
    // R-09 改：原断言调整班次的回执也在班次表下面，整张表太长，回执看不到；照原型 v11-calendar.html 放页顶、日历来源卡下面
    assert.match(calendar, /card calinfo[\s\S]*<ReceiptSlot anchor="trains"\/>[\s\S]*data-receipt="trains"/);
  }
});

test('F-51 / H-30 宽屏、窄屏和键盘', async (t) => {
  const get = await pickD1(t);
  const groups = await groupsOf(get, '开发组长甲', 4);
  const { pools } = await get('/pools');
  // 按池分组，顺序同池管理；“不占池”一组在最后
  assert.deepEqual(groups.map(({ id }) => id), [...pools.filter((pool: any) => !pool.pending).map(({ id }: any) => id), 'none']);
  const last = groups.at(-1)!;
  assert.equal(last.head, `${last.cards.length} 人 · 不算进组里人手`);
  const devPool = groups[0];
  assert.equal(devPool.name, '开发甲组');
  assert.equal(devPool.head, `按名单算 · ${devPool.cards.length} 人 · 组长 开发组长甲`);
  // 每组是一个带组名的列表；按钮名称带人名
  assert.equal(devPool.label, `开发甲组，${devPool.cards.length} 人`);
  const five = devPool.cards.find(({ name }) => name === '开发 5')!;
  assert.deepEqual([five.empNo, five.roles, five.buttons[0].aria], ['没填工号', '开发 · 2 级', '编辑 开发 5']);
  assert.ok(last.cards.find(({ name }) => name === '开发组长甲')!.marks.includes('开发甲组的组长'));
  // 1.1.0 页面对照 P3 第 10 条：名单顶上“按姓名或工号找”，只留对得上的卡片和组；空着照旧全列
  const found = rosterFilter(groups, ' 开发 5 ');
  assert.deepEqual(found.map((group) => group.cards.map(({ name }) => name)), [['开发 5']]);
  const withNo = groups.flatMap((group) => group.cards).find((card) => card.empNo !== '没填工号');
  if (withNo) assert.ok(rosterFilter(groups, withNo.empNo.toLowerCase()).some((group) => group.cards.some(({ id }) => id === withNo.id)), '按工号也找得到');
  assert.deepEqual(rosterFilter(groups, '没有这个人'), []);
  assert.equal(rosterFilter(groups, ''), groups);
  // P3 第 14 条：历史页签页脚的说明（2 级看不到原因；加入申请的内容只给 5 级）
  assert.equal(historyNote(2, false), '请假和借调的说明、原因只给 3 级以上看，你看到的是“不在”。');
  assert.equal(historyNote(2, true), '请假和借调的说明、原因只给 3 级以上看，你看到的是“不在”；加入申请的内容只给 5 级看。');
  assert.equal(historyNote(4, false), '');
  assert.equal(historyNote(5, true), '加入申请的内容（附言、驳回的原因）只给 5 级看。');
  if (source.skip) return;
  // P3 第 16 条：加人、加请假借调、加并行任务并排放在名单顶上
  const top = readFileSync(join(web, 'index.tsx'), 'utf8').split('function V2Roster(')[1].split('\nfunction ')[0];
  assert.match(top, /<div class="roster-tools"><input type="search" placeholder="按姓名或工号找"[\s\S]*>加人<\/LevelButton>[\s\S]*>加请假借调<\/LevelButton>[\s\S]*>加需求外的工作<\/LevelButton><\/span><\/div>/);
  // 卡片是 ul.cards 里的 li，按钮是真按钮（Tab 依次聚焦）；宽不到 600 一列
  const tsx = readFileSync(join(web, 'index.tsx'), 'utf8');
  assert.match(tsx, /<ul class="cards" aria-label=\{group\.label\}>/);
  assert.match(tsx, /<button key=\{button\.action\} type="button"[^>]*aria-label=\{button\.aria\}/);
  const css = readFileSync(join(web, 'style.css'), 'utf8');
  assert.match(css, /@media \(max-width: 600px\) \{\s*\.cards \{ grid-template-columns: minmax\(0, 1fr\); \}/);
});

test('F-55 / A-20 两种模式的复选框', async (t) => {
  // 统一账号模式：admins 里的人九个复选框，另有只读“管理员（配置）”
  const { call } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  const table = (await call('/permissions')).body as Permissions;
  const admin = (await call('/pool', 'V900')).body.people.find(({ empNo }: any) => empNo === 'V900');
  const unified = roleBoxes(admin, true, table.roleLevels);
  assert.deepEqual(unified.boxes.map(({ role, level }) => `${role} ${level} 级`),
    ['产品 1 级', '开发 2 级', 'SE 2 级', '测试 2 级', 'SE 组长 3 级', '测试经理 3 级', '测试组长 3 级', '开发经理 4 级', '开发组长 4 级']);
  assert.equal(unified.configAdmin, true);
  if (!source.skip) assert.match(readFileSync(join(web, 'index.tsx'), 'utf8'), /<span class="lbl">管理员（配置）<\/span><span>由服务器配置给，找运维改<\/span>/);
  // 选人模式：带管理员角色的人十个复选框，管理员勾上
  const get = await pickD1(t);
  const manager = (await get('/pool')).people.find(({ name }: any) => name === '开发经理乙');
  const pick = roleBoxes(manager, false, (await get('/permissions')).roleLevels);
  assert.equal(pick.boxes.length, 10);
  assert.deepEqual(pick.boxes.filter(({ checked }) => checked).map(({ role }) => role), ['开发经理', '管理员']);
  assert.equal(pick.boxes.at(-1)!.level, 5);
  assert.equal(pick.configAdmin, false);
  // 设置 › 角色和等级“找运维的事”：两种模式都出；选人模式没有配置管理员，去掉那半句（5.27 节）
  assert.equal(opsLine(true), '换日历文件；改服务器配置，包括谁是配置管理员；升级和备份。这些都在服务器上做，5 级也不能在网页上改，找运维。');
  assert.equal(opsLine(false), '换日历文件；改服务器配置；升级和备份。这些都在服务器上做，5 级也不能在网页上改，找运维。');
  if (!source.skip) assert.match(readFileSync(join(web, 'index.tsx'), 'utf8'), /<Section title="找运维的事"[^\n]*\{opsLine\(accounts\)\}/);
});

test('F-55 / A-21 等级降了，不刷新就被拒', async (t) => {
  const { call, version } = await startAccounts(t, { empNos: { 开发组长甲: 'V104', '开发 5': 'V105' } });
  await call('/session', ['V900', '管理员甲']);
  // 开发组长甲开着页面（画的时候 4 级）；管理员把开发组长改到 3 级
  const drawn = (await call('/session', 'V104')).body.person;
  const before = (await call('/permissions')).body.roleLevels;
  const changed = await call('/role-levels', 'V900', 'PUT', { baseVersion: await version(), roleLevels: { 开发组长: 3 }, reason: 'A-21' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(roleLevelReceipt(before, changed.body.roleLevels, changed.body.levelChanges),
    `已改对应表：开发组长 4 级 → 3 级。${changed.body.levelChanges.length} 个人的等级变了，他们打开着的页面会提示刷新。`);
  // 收到推送重取 GET /session：页顶提示，不自动刷新
  const fresh = (await call('/session', 'V104')).body.person;
  const stale = levelChange(drawn, fresh, { name: '管理员甲', at: '10:40' })!;
  assert.equal(stale.title, '你的等级变了：4 级 → 3 级');
  // 原断言是占位的“改了对应表或你的工具角色。”：5.27 节要写具体改了什么，页面对照 P4 第 18 条改（角色没变的是改了对应表）
  assert.equal(stale.sub, '管理员甲 10:40 改了对应表：开发组长从 4 级改成 3 级。这一页还是按 4 级画的；现在再做 4 级的事（排队、改发布日、正式导入）会被拒绝。');
  if (!source.skip) assert.match(readFileSync(join(web, 'index.tsx'), 'utf8'), /onClick=\{\(\) => location\.reload\(\)\}>刷新页面<\/button>/);
  // 不刷新就改发布日：403；GET /session 已是 3 级（刷新以后按 3 级画）
  const denied = await call('/calendar/trains/27.04', 'V104', 'PUT', { baseVersion: await version(), releaseDate: '2027-04-23' });
  assert.equal(denied.status, 403);
  assert.match(denied.body.error.message, /你现在 3 级/);
  assert.equal(levelChange(fresh, fresh), undefined, '刷新以后不再提示');
  // 另两次：管理员改开发 5 的工具角色；批了一条加入申请
  const five = (await call('/session', 'V105')).body.person;
  assert.equal((await call('/pool/people/' + encodeURIComponent(five.id), 'V900', 'PATCH', { baseVersion: await version(), roles: ['开发', '测试经理'] })).status, 200);
  const fiveNow = (await call('/session', 'V105')).body.person;
  assert.equal(levelChange(five, fiveNow)!.title, '你的等级变了：2 级 → 3 级');
  assert.equal(levelChange(five, fiveNow, { name: '管理员甲', at: '10:45' })!.sub, '管理员甲 10:45 改了你的工具角色：开发 → 开发、测试经理。这一页还是按 2 级画的；刷新以后按 3 级看。');
  const joined = await call('/join', ['V601', '新同事丙'], 'POST', { baseVersion: await version(), roles: ['开发', '开发组长'] });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  const applicant = (await call('/session', 'V601')).body.person;
  assert.equal((await call(`/join/${joined.body.id}/approve`, 'V900', 'POST', { baseVersion: await version() })).status, 200);
  assert.equal(levelChange(applicant, (await call('/session', 'V601')).body.person)!.title, '你的等级变了：2 级 → 3 级');
});

test('F-55 / A-22 2 级看到的块头和等级', async (t) => {
  const { call } = await startAccounts(t, { empNos: { '开发 5': 'V105' } });
  await call('/session', ['V900', '管理员甲']);
  const table = (await call('/permissions')).body as Permissions;
  const three = table.levels[3].holders.text;
  assert.match(three, /^名单里有 \S+、\S+ 等 \d+ 人$/, '多于 5 人列前 2 人加“等 N 人”');
  assert.ok(!three.includes('管理员甲'), '不列配置管理员');
  const roles = 'SE 组长、测试经理、测试组长、开发经理、开发组长';
  // 日历参数、池管理、名单的块头
  assert.equal(heads.calendar(table, 2, true), `改测试和修问题的人天要 3 级：${roles}（${three}）；改发布计划要 4 级。你现在 2 级。`);
  assert.equal(heads.pools(table, 2, true), `建组、改组、填人数档、指定组长要 3 级：${roles}（${three}）。你现在 2 级。`);
  assert.equal(heads.roster(table, 2, true), `改人员、请假借调、需求外的工作要 3 级：${roles}（${three}）；改工具角色、改已有人员的工号要 5 级：管理员（配置给的，名单里有 管理员甲）。你现在 2 级。`);
  assert.equal(heads.calendar(table, 3, true), '', '3 级看得到入口，不写块头');
  assert.equal(heads.releasePlan(table, 3, true), `发布计划要 4 级：开发经理、开发组长（${table.levels[4].holders.text}）。你现在 3 级，这几格只能看。`);
  assert.equal(heads.roleLevels(table, 2, true), '改对应表要 5 级：管理员（配置给的，名单里有 管理员甲）。你现在 2 级。');
  // 名单卡片写“{角色} · {N} 级”，按钮是“看详情”；身份菜单写等级
  const [roster, { body: { pools } }] = await Promise.all([call('/pool', 'V105'), call('/pools', 'V105')]);
  const card = rosterGroups({ people: roster.body.people, pools, today: '2027-03-04', level: 2, unified: true })
    .flatMap(({ cards }) => cards).find(({ name }) => name === '开发 5')!;
  assert.deepEqual([card.roles, card.empNo, card.buttons.map(({ label, aria }) => `${label}｜${aria}`)], ['开发 · 2 级', 'V105', ['看详情｜看 开发 5 的详情']]);
  const admin = rosterGroups({ people: roster.body.people, pools, today: '2027-03-04', level: 2, unified: true })
    .flatMap(({ cards }) => cards).find(({ name }) => name === '管理员甲')!;
  assert.equal(admin.roles, '管理员（配置） · 5 级');
  assert.equal(identityLine((await call('/session', 'V105')).body.person), '开发 5 · 开发 · 2 级');
});

test('F-61 / H-49 点超载通知的链接定位到那一班那一天', async (t) => {
  const { call, store, version } = await startAccounts(t, { empNos: { 开发组长甲: 'V101' } });
  const added = await call('/pool/parallel', 'V101', 'POST', { baseVersion: await version(), type: '公共事务', poolId: 'P-001',
    from: '2027-03-08', to: '2027-03-09', personDays: 20 });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const [notice] = await store.listNotifications('姓名:开发组长甲');
  const [route, search] = notice.link.replace('/#', '').split('?');
  assert.equal(route, 'people');
  assert.deepEqual([peopleQuery(search).train, peopleQuery(search).date], ['27.03', '2027-03-08']);
  // 原来的 date 照样认；两个都有的以 day 为准
  assert.equal(peopleQuery('train=27.03&date=2027-03-09').date, '2027-03-09');
  assert.equal(peopleQuery('date=2027-03-09&day=2027-03-08').date, '2027-03-08');
});
