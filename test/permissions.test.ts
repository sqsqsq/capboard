import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import type { Person } from '../src/core/model.ts';
import { defaultRoleLevels } from '../src/core/role-levels.ts';
import { replay } from '../src/data/replay.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { holders, minimum, ownMinimum, requirePermission, type Action } from '../src/server/permissions.ts';
import { config, d1Entries } from './support/d1.ts';
import { peopleWorkbook, startAccounts } from './support/accounts.ts';
import { levelCanRows, ownOtherRows } from '../src/web/roster-view.ts';
import { oldWordMatches } from './support/plain-language.ts';

test('F-63 / H-58 403 的句子和权限表使用新叫法', async (t) => {
  const { call } = await pickD1(t);
  const denied = await call('/items/SW-0006/accept', '产品甲', 'POST', {});
  assert.equal(denied.status, 403);
  assert.match(denied.body.error.message, /^确认排期要 3 级：.+（名单里有 .+）。你现在 1 级。$/);
  assert.equal(denied.body.error.details.required, 3);
  const table = (await call('/permissions')).body;
  assert.equal(table.levels[3].name, '排期分配');
  const actor: Person = { id: 'none', name: '未授权的人', pool: '不占池', roles: [] };
  for (const row of table.actions) {
    assert.deepEqual(oldWordMatches(row.name), []);
    const contexts = row.own == null ? [false] : [true, false];
    for (const own of contexts) assert.throws(() => requirePermission(actor, row.action as Action, row.name, { own }), (error: any) => {
      assert.equal(error.status, 403);
      assert.equal(error.details.required, own ? row.own : row.other ?? row.minimum);
      assert.deepEqual(oldWordMatches(error.message), []);
      return true;
    });
  }
});

const path = (id: string) => `/pool/people/${encodeURIComponent(id)}`;
const legacyOnly = ['acceptance', 'remainingDevelopment', 'remainingTesting'];

/** 设置 · 角色和等级页上的两张表（“每级能做什么”“分自己的和别人的”）：不列 reachable 为 false 的三项（9.4）。 */
function pageTables(table: any) {
  const can = levelCanRows(table, true).map((row) => `${row.tag}${row.can}`).join('\n');
  const own = ownOtherRows(table);
  const legacy = table.actions.filter((row: any) => legacyOnly.includes(row.action)).map((row: any) => row.name);
  assert.equal(legacy.length, 3);
  assert.ok(!/登记验收|老需求改剩余天数/.test(can), can);
  assert.ok(own.every(({ what }) => !legacy.includes(what)), JSON.stringify(own));
  assert.deepEqual(own.map(({ what }) => what), table.actions.filter((row: any) => row.own != null && row.reachable).map((row: any) => row.name));
  return { can, own };
}

/** 选人模式的 D1（seq 1～73），今天 3 月 4 日。 */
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
  const api = `http://127.0.0.1:${address.port}/api/v1`;
  async function call(url: string, user?: string, method = 'GET', body?: object) {
    const response = await fetch(api + url, { method, body: body ? JSON.stringify({ baseVersion: await store.currentVersion(), ...body }) : undefined,
      headers: { ...(user ? { 'X-Capboard-User': encodeURIComponent(user) } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) } });
    return { status: response.status, body: await response.json() as any };
  }
  return { call, store };
}

test('F-55 / A-14 权限表逐项一致', async (t) => {
  const { call } = await startAccounts(t, { data: 'empty' });
  const first = (await call('/permissions')).body;
  const byAction = new Map(first.actions.map((row: any) => [row.action, row]));
  assert.deepEqual([...byAction.keys()].sort(), [...Object.keys(minimum), ...Object.keys(ownMinimum)].sort());
  for (const [action, level] of Object.entries(minimum)) {
    const row: any = byAction.get(action);
    assert.deepEqual([row.minimum, row.own, row.other, typeof row.name], [level, undefined, undefined, 'string'], action);
  }
  for (const [action, [own, other]] of Object.entries(ownMinimum)) {
    const row: any = byAction.get(action);
    assert.deepEqual([row.minimum, row.own, row.other, typeof row.ownMeans], [own, own, other, 'string'], action);
  }
  for (const row of first.actions) assert.equal(row.reachable, !legacyOnly.includes(row.action), `${row.action} 空库`);
  assert.equal((byAction.get('remainingDevelopment') as any).ownMeans, '不分本人');
  assert.deepEqual(first.levels.map(({ level, name }: any) => `${level} ${name}`), ['0 只看', '1 提需求', '2 执行', '3 排期分配', '4 统筹', '5 管理']);
  assert.ok(first.levels.every(({ can }: any) => !can.includes('登记验收') && !can.includes('老需求改剩余天数')));
  assert.ok(first.levels.every(({ people }: any) => !people.length));
  // 管理员加一个开发组长，再把开发组长改成 3 级：对应表和每一级的人变，门槛不变
  await call('/session', ['V900', '管理员甲']);
  const loggedIn = (await call('/permissions')).body;
  const added = await call('/pool/people', 'V900', 'POST', { baseVersion: 1, name: '开发组长丙', empNo: 'V301', pool: '不占池', roles: ['开发组长'] });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const before = (await call('/permissions')).body;
  const names = (body: any, level: number) => body.levels[level].people.map(({ name }: any) => name);
  assert.deepEqual([names(before, 5), names(before, 4), names(before, 3)], [['管理员甲'], ['开发组长丙'], []]);
  assert.deepEqual(before.levels[5].people[0].configAdmin, true);
  const changed = await call('/role-levels', 'V900', 'PUT', { baseVersion: 2, roleLevels: { 开发组长: 3 }, reason: '试' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const after = (await call('/permissions')).body;
  assert.deepEqual([before.roleLevels.开发组长, after.roleLevels.开发组长], [4, 3]);
  assert.deepEqual([names(after, 4), names(after, 3)], [[], ['开发组长丙']]);
  const thresholds = (body: any) => body.actions.map(({ action, minimum, own, other }: any) => [action, minimum, own, other]);
  assert.deepEqual(thresholds(after), thresholds(first));
  // 名单里有了人、还没建池：两个旧接口照 1.0.0 可用，但网页画第二版，三项照旧 false、说明表不列（2026-12-17 架构师补定）
  for (const body of [loggedIn, before, after]) {
    for (const row of body.actions) assert.equal(row.reachable, !legacyOnly.includes(row.action), `${row.action} 管理员登录以后`);
    assert.ok(body.levels.every(({ can }: any) => !can.includes('登记验收') && !can.includes('老需求改剩余天数')));
    pageTables(body);
  }
  // 页面“每级能做什么”：六级都列，“自己的：”“别人的：”拆成小标题
  const rows = levelCanRows(after, true, 4);
  assert.deepEqual(rows.map(({ level, tag, me }) => [level, tag, me]), [[0, '', false], [1, '自己的', false], [2, '自己的', false], [3, '别人的', false], [4, '别人的', true], [5, '别人的', false]]);
  assert.equal(rows[5].roles, '管理员（配置）');
  // 5 级那一行补在哪做（原型 v11-levels.html，页面对照 P4 第 22 条）
  assert.match(rows[5].can, /完成日（在需求详情的任务行上）。$/);
});

test('F-55 / A-15 ③ 旧接口 404 且 reachable 为 false', async (t) => {
  const { call } = await pickD1(t);
  const acceptance = await call('/items/SW-0003/acceptance', '测试 2', 'POST', { date: '2027-03-04', reportNo: 'YS-1' });
  const remaining = await call('/items/SW-0001/remaining', '开发经理甲', 'POST', { remainingAsOf: '2027-03-04', devDaysEach: 1, testDaysEach: 1 });
  assert.deepEqual([acceptance.status, remaining.status], [404, 404]);
  const table = (await call('/permissions')).body;
  for (const row of table.actions) assert.equal(row.reachable, !legacyOnly.includes(row.action), row.action);
  assert.ok(table.levels.every(({ can }: any) => !can.includes('登记验收') && !can.includes('老需求改剩余天数')));
  // 还没建池、名单里有人（第一版的 D1 灌进库结构 3）：旧接口照 1.0.0 可用，网页照样画第二版，三项照旧 false（2026-12-17 架构师补定）
  const clock = createClock('2027-03-04');
  const store = await SQLiteStore.open(':memory:', clock);
  const initial = await d1Entries();
  await store.appendEntries(initial, { at: initial[0].at, client: 'web', by: initial[0].by, byName: initial[0].byName, reason: '导入演示数据 D1',
    fileName: 'd1.xlsx', fileSize: 0, fileSha256: 'test', baseVersion: 0, issues: [], summary: {} });
  const server = createApplication({ store, clock, calendar: config, instance: '体验' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  const api = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  const legacy = await fetch(`${api}/items/SW-0001/remaining`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Capboard-User': encodeURIComponent('版本经理甲') },
    body: JSON.stringify({ baseVersion: initial.length, remainingAsOf: '2027-03-04', devDaysEach: 1, testDaysEach: 1, reason: 'A-15' }) });
  assert.notEqual(legacy.status, 404, '没建池时旧接口照旧');
  const first = await (await fetch(`${api}/permissions`)).json() as any;
  for (const row of first.actions) assert.equal(row.reachable, !legacyOnly.includes(row.action), `${row.action} 没建池`);
  assert.ok(first.levels.every(({ can }: any) => !can.includes('登记验收') && !can.includes('老需求改剩余天数')));
  // 页面上两张表也不列（9.4）
  pageTables(table);
  pageTables(first);
});

test('F-55 / A-15 同级的本人和别人', async (t) => {
  const { call } = await pickD1(t);
  // ① 1 级的产品甲改自己提的需求卡，再改别人提的
  assert.equal((await call('/items/SW-0003', '产品甲', 'PATCH', { name: '需求 B（改）' })).status, 200);
  const other = (await call('/items', '测试组长甲', 'POST', { name: '测试组长提的', totalPersonDays: 2 })).body.item.id;
  assert.equal((await call(`/items/${other}`, '产品甲', 'PATCH', { name: '改别人的' })).status, 403);
  // ④ 开发经理甲（4 级）改别人提的需求卡
  assert.equal((await call(`/items/${other}`, '开发经理甲', 'PATCH', { name: '开发经理改' })).status, 200);
  // ② 开发 5 改他负责的需求 B 开发承接的剩余天数，再改开发 4 负责的已开工承接
  const own = await call('/assignments/SW-0003-1/remaining', '开发 5', 'POST', { remaining: 4, reason: '联调' });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  const denied = await call('/assignments/SW-0002-1/remaining', '开发 5', 'POST', { remaining: 4, reason: '联调' });
  assert.equal(denied.status, 403);
  assert.match(denied.body.error.message, /要 3 级.*你现在 2 级/);
  // ⑤ 两条已确认、没指定负责人的测试池承接；测试组长改成 2 级
  const item = (await call('/items', '产品甲', 'POST', { name: '没指定负责人', totalPersonDays: 2 })).body.item.id;
  const row = { phase: '测试', pool: 'P-008', people: 1, pct: 100, personDays: 1, manualStart: '2027-03-05', confirmed: true };
  const accepted = await call(`/items/${item}/accept`, '开发经理乙', 'POST', { withTrain: false, reason: '验收 A-15',
    assignments: [row, row] });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.ok(accepted.body.item.assignments.every((entry: any) => !entry.owner));
  assert.equal((await call('/role-levels', '开发经理乙', 'PUT', { roleLevels: { 测试组长: 2 }, reason: '验收 A-15' })).status, 200);
  const lead = await call(`/assignments/${item}-1/start`, '测试组长甲', 'POST', {});
  assert.equal(lead.status, 200, JSON.stringify(lead.body));
  const tester = await call(`/assignments/${item}-2/start`, '测试 3', 'POST', {});
  assert.equal(tester.status, 403);
  assert.match(tester.body.error.message, /要 3 级.*你现在 2 级/);
});

test('F-55 / A-23 2 级改发布日', async (t) => {
  const { call } = await startAccounts(t, { empNos: { '开发 5': 'V105' } });
  await call('/session', ['V900', '管理员甲']);
  const denied = await call('/calendar/trains/27.04', 'V105', 'PUT', { baseVersion: 74, releaseDate: '2027-04-23' });
  assert.equal(denied.status, 403);
  const { message, details } = denied.body.error;
  assert.match(message, /要 4 级：开发经理、开发组长、管理员（名单里有 .+）。你现在 2 级。$/);
  assert.deepEqual([details.required, details.have, details.roles], [4, 2, ['开发']]);
  assert.ok(details.holders.length);
  assert.ok(details.holders.every((person: { id: string; level: number }) => person.level >= 4 && person.id !== 'V900'));
  assert.deepEqual(details.holders.map(({ name }: { name: string }) => name), ['开发经理甲', '开发组长甲', '开发经理乙', '组长乙', '接入组长甲']);
});

test('F-55 / A-23 holders 列人：0 人、3 人、6 人、正好 N 级排前面、配置管理员只在 5 级列', () => {
  const view = (people: Person[]) => ({ today: '2027-03-04', state: { roleLevels: defaultRoleLevels,
    people: new Map(people.map((value) => [value.id, { value, fieldSources: {} }])) } }) as unknown as Parameters<typeof holders>[0];
  const person = (name: string, roles: Person['roles'], extra: Partial<Person> = {}): Person => ({ id: name, name, pool: '不占池', roles, ...extra });
  assert.deepEqual(holders(view([person('产品甲', ['产品'])]), 3), { people: [], text: '名单里还没有' });
  const three = [person('开发经理甲', ['开发经理']), person('测试经理甲', ['测试经理']), person('SE 组长甲', ['SE 组长']), person('开发 1', ['开发'])];
  assert.deepEqual(holders(view(three), 3).text, '名单里有 测试经理甲、SE 组长甲、开发经理甲');
  assert.deepEqual(holders(view(three), 3).people.map(({ level }) => level), [3, 3, 4]);
  const six = [...three, person('组长乙', ['开发组长']), person('测试组长甲', ['测试组长']), person('离开的', ['开发经理'], { leaveDate: '2027-03-03' }),
    person('管理员甲', [], { empNo: 'V900' })];
  assert.equal(holders(view(six), 3, { admins: ['V900'], approveFromLevel: 3 }).text, '名单里有 测试经理甲、SE 组长甲、测试组长甲、开发经理甲、组长乙');
  assert.equal(holders(view([...six, person('测试经理乙', ['测试经理'])]), 3).text, '名单里有 测试经理甲、SE 组长甲 等 6 人');
  assert.equal(holders(view(six), 5, { admins: ['V900'], approveFromLevel: 3 }).text, '名单里有 管理员甲');
});

test('F-55 / A-16 改对应表的预览和之后的 403', async (t) => {
  const { call } = await startAccounts(t, { empNos: { 开发组长甲: 'V104' } });
  await call('/session', ['V900', '管理员甲']);
  const body = { baseVersion: 74, roleLevels: { 开发组长: 3 }, reason: '试' };
  const preview = await call('/role-levels?preview=true', 'V900', 'PUT', body);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.deepEqual(preview.body.levelChanges.map(({ name, roles, now, after }: any) => [name, roles.join('、'), now, after]),
    [['开发组长甲', '开发组长', 4, 3], ['组长乙', '开发组长', 4, 3], ['接入组长甲', '开发组长', 4, 3]]);
  assert.ok(preview.body.consequences.some((line: string) => line.startsWith('4 级的事')));
  assert.ok(preview.body.consequences.some((line: string) => line.includes('这 3 个人打开着的页面会提示刷新')));
  // 组长降到 3 级以下：待办上写“确认承接要 3 级，可以找 {人}”，开发池先找开发经理（5.26 节，页面对照 P4 第 17 条）
  const tester = await call('/role-levels?preview=true', 'V900', 'PUT', { ...body, roleLevels: { 测试组长: 2 } });
  // R-23 改：原断言“测试组长甲还是……的组长；……（确认承接要 3 级，可以找 测试经理甲）。”缺原型 v11-levels.html 那句“不能再接纳、分配、建池、改测试人天”
  assert.ok(tester.body.consequences.includes('测试组长甲不能再确认排期、分配、换人、维护各组和名单、改测试人天；测试、测试二组的组长照旧是他。'
    + '他首页还看得到需要关注的任务；卡上会写“分配要 3 级，可以找 测试经理甲”。'), JSON.stringify(tester.body.consequences));
  // 2026-12-17 架构师补定：原因必填（D-110），看预览不要求先填，保存时才要
  const { reason: _, ...bare } = body;
  assert.equal((await call('/role-levels?preview=true', 'V900', 'PUT', bare)).status, 200, '预览不要原因');
  assert.equal((await call('/role-levels', 'V900', 'PUT', bare)).status, 422, '保存要原因');
  assert.equal((await call('/role-levels', 'V900', 'PUT', body)).status, 200);
  const denied = await call('/calendar/trains/27.04', 'V104', 'PUT', { baseVersion: 75, releaseDate: '2027-04-23' });
  assert.equal(denied.status, 403);
  assert.match(denied.body.error.message, /要 4 级.*名单里有.*你现在 3 级/);
});

test('F-55 / A-18 改工号的五种情形', async (t) => {
  const { call, upload, store } = await startAccounts(t, { admins: ['V900', 'V901'], empNos: { 开发经理甲: 'V102', 测试经理甲: 'V310' } });
  await call('/session', ['V900', '管理员甲']);
  // ① 4 级改开发 3 的工号
  const denied = await call(path('姓名:开发 3'), 'V102', 'PATCH', { baseVersion: 74, empNo: 'V303' });
  assert.equal(denied.status, 403);
  assert.match(denied.body.error.message, /^改已有人员的工号要 5 级：管理员（名单里有 管理员甲）。你现在 4 级。$/);
  // ② 改成 V901：会变成配置管理员；③ 再改成 V333：不再是
  const becomes = await call(`${path('姓名:开发 3')}?preview=true`, 'V900', 'PATCH', { baseVersion: 74, empNo: 'V901' });
  assert.equal(becomes.body.configAdmin, 'becomes', JSON.stringify(becomes.body));
  assert.equal((await call(path('姓名:开发 3'), 'V900', 'PATCH', { baseVersion: 74, empNo: 'V901' })).status, 200);
  const stops = await call(`${path('姓名:开发 3')}?preview=true`, 'V900', 'PATCH', { baseVersion: 75, empNo: 'V333' });
  assert.equal(stops.body.configAdmin, 'stops');
  assert.equal((await call(`${path('姓名:开发 4')}?preview=true`, 'V900', 'PATCH', { baseVersion: 75, empNo: 'V444' })).body.configAdmin, 'no');
  // ④ 3 级加带工号的新人
  const added = await call('/pool/people', 'V310', 'POST', { baseVersion: 75, name: '新人', empNo: 'V902', poolId: 'P-001' });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.configAdmin, undefined);
  // ⑤ 4 级正式导入，按姓名给开发 6 补工号：这一格不采用
  const imported = await upload(await peopleWorkbook([['开发 6', 'V906']]), 'V102', '补工号');
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  assert.deepEqual(imported.body.issues.map(({ message }: { message: string }) => message), ['改工号要 5 级']);
  assert.equal(replay(await store.listEntries()).people.get('姓名:开发 6')!.value.empNo, undefined);
});

test('F-55 / A-19 清空、只改比例、不认识的角色', async (t) => {
  const { call, store } = await pickD1(t);
  const manager = '开发经理乙';
  const stored = async (id: string) => replay(await store.listEntries()).people.get(id)!.value.roles;
  // ① 清空开发 3 的工具角色，变 0 级
  assert.equal((await call(path('姓名:开发 3'), manager, 'PATCH', { roles: [] })).status, 200);
  assert.deepEqual(await stored('姓名:开发 3'), []);
  assert.equal((await call('/session', '开发 3')).body.level, 0);
  // ② 3 级只改开发 4 的比例：记录里没有角色
  assert.equal((await call(path('姓名:开发 4'), '测试组长甲', 'PATCH', { pct: 50 })).status, 200);
  assert.deepEqual(Object.keys((await store.listEntries()).at(-1)!.payload), ['pct']);
  // ③ 写不认识的角色 422
  assert.equal((await call(path('姓名:开发 5'), manager, 'PATCH', { roles: ['排期员'] })).status, 422);
  // ④ 库里给开发 6 存“版本经理”“排期员”：按开发经理算，只改比例、改角色都留着“排期员”
  const seq = await store.currentVersion();
  await store.appendEntries([{ at: '2027-03-04T09:00:00+08:00', by: 'test', byName: '测试准备', roles: [], level: 5, client: 'web', baseVersion: seq,
    kind: 'person.upsert', target: { type: 'person', id: '姓名:开发 6' }, payload: { roles: [['开发'], ['版本经理', '排期员']] } } as any]);
  assert.equal((await call(path('姓名:开发 6'), manager, 'PATCH', { pct: 50 })).status, 200);
  assert.deepEqual(await stored('姓名:开发 6'), ['版本经理', '排期员']);
  const listed = (await call('/pool', manager)).body.people.find(({ id }: { id: string }) => id === '姓名:开发 6');
  assert.deepEqual([listed.level, listed.unknownRoles, listed.configAdmin], [4, ['排期员'], false]);
  const version = await store.currentVersion();
  assert.equal((await call(path('姓名:开发 6'), manager, 'PATCH', { roles: ['开发经理'] })).status, 200);
  assert.equal(await store.currentVersion(), version, '“版本经理”按开发经理比，没改不写');
  assert.equal((await call(path('姓名:开发 6'), manager, 'PATCH', { roles: ['开发'] })).status, 200);
  assert.deepEqual(await stored('姓名:开发 6'), ['开发', '排期员']);
});

// A-21 的网页部分在第 9 组，带编号的测试也在那里；这里只测接口
test('F-55 GET /session 顶层带 roles，改了对应表以后返回新等级', async (t) => {
  const { call } = await startAccounts(t, { empNos: { 开发组长甲: 'V104' } });
  await call('/session', ['V900', '管理员甲']);
  const before = (await call('/session', 'V104')).body;
  assert.deepEqual([before.level, before.roles], [4, ['开发组长']]);
  assert.equal((await call('/role-levels', 'V900', 'PUT', { baseVersion: 74, roleLevels: { 开发组长: 3 }, reason: '试' })).status, 200);
  assert.deepEqual((await call('/session', 'V104')).body.level, 3);
});
