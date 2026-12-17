import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { readAsset } from '../src/assets.ts';
import { replay } from '../src/data/replay.ts';
import { doneRow } from '../src/web/accounts.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import type { Entry } from '../src/data/store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { config } from './support/d1.ts';
import { peopleWorkbook, renamedD1, startAccounts } from './support/accounts.ts';

const outsider = '你还没加入看板。请先在首页点“加入看板”。';
const loginMode = { kind: 'redirect', url: 'api/v1/auth/callback' };
const item = (baseVersion: number) => ({ baseVersion, name: '统一账号验收事务', totalPersonDays: 5 });

test('F-01 / H-20 ① 统一账号模式的三种状态：没登录、不在名单里、在名单里', async (t) => {
  const { call, version } = await startAccounts(t, { empNos: { '开发 5': 'V105' } });
  const anonymous = await call('/session');
  assert.equal(anonymous.status, 200);
  const { dataVersion, asOf, ...state } = anonymous.body;
  // 1.1.0 起 GET /session 顶层加 roles（F-55，D-171）、intake（F-54，D-176；不是待纳入的是 null）、
  // readinessNeeded（F-52，D-175；D1 没有日历的确认记录，必要项没做完，是 true）
  assert.deepEqual(state, { account: null, person: null, level: 0, roles: [], admin: false, request: null, approveFromLevel: 3, loginMode, intake: null,
    readinessNeeded: true });
  const stranger = await call('/session', ['V201', '开发丁']);
  assert.deepEqual([stranger.body.account, stranger.body.person, stranger.body.level, stranger.body.admin], [{ empNo: 'V201', name: '开发丁' }, null, 0, false]);
  const member = await call('/session', 'V105');
  assert.deepEqual([member.body.account, member.body.person.id, member.body.person.name, member.body.level], [{ empNo: 'V105' }, '姓名:开发 5', '开发 5', 2]);
  assert.equal((await call('/board', ['V201', '开发丁'])).status, 200);
  const denied = await call('/items', ['V201', '开发丁'], 'POST', item(73));
  assert.deepEqual([denied.status, denied.body.error.message], [403, outsider]);
  const anonymousWrite = await call('/items', undefined, 'POST', item(73));
  assert.deepEqual([anonymousWrite.status, anonymousWrite.body.error.message], [401, '请先登录']);
  const written = await call('/items', 'V105', 'POST', item(73));
  assert.equal(written.status, 200, JSON.stringify(written.body));
  assert.equal(await version(), 74);
});

test('F-01 / H-18 ① ② 空库：没登录只能看，admins 里的人第一次来自动加入名单', async (t) => {
  const { call, store } = await startAccounts(t, { data: 'empty' });
  const anonymous = await call('/session');
  assert.deepEqual([anonymous.body.account, anonymous.body.person, anonymous.body.request, anonymous.body.level], [null, null, null, 0]);
  assert.deepEqual(anonymous.body.loginMode, loginMode);
  assert.equal(await store.currentVersion(), 0);
  const [first, second] = await Promise.all([call('/session', ['V900', '管理员甲']), call('/session', ['V900', '管理员甲'])]);
  for (const session of [first, second]) {
    assert.deepEqual([session.body.person?.id, session.body.level, session.body.admin], ['V900', 5, true]);
  }
  const entries = await store.listEntries();
  assert.equal(entries.length, 1, '同时到的两个请求只加一行');
  const [entry] = entries;
  assert.deepEqual([entry.seq, entry.kind, entry.target, entry.by, entry.byName, entry.level, entry.reason],
    [1, 'person.upsert', { type: 'person', id: 'V900' }, 'V900', '管理员甲', 5, '按配置 admins 自动加入名单']);
  assert.deepEqual(entry.payload, { id: [null, 'V900'], name: [null, '管理员甲'], empNo: [null, 'V900'], pct: [null, 100], roles: [null, []] }, '不占池：没有 poolId，工具角色空着');
  await call('/session', ['V900', '管理员甲']);
  assert.equal(await store.currentVersion(), 1);
});

test('F-01 / H-26 ③ admins 改了重启：原来的管理员按工具角色算，新管理员重名时姓名带工号', async (t) => {
  const { call, start } = await startAccounts(t);
  const me = (await call('/session', ['V900', '管理员甲'])).body.person;
  const added = await call(`/pool/people/${encodeURIComponent(me.id)}`, 'V900', 'PATCH', { baseVersion: 74, roles: ['开发经理'], reason: '兼开发经理' });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal((await call('/session', 'V900')).body.level, 5);
  assert.equal((await call('/join', ['V202', '测试丙'], 'POST', { baseVersion: 75, roles: ['测试经理'] })).status, 200);
  const pending = (await call('/join', 'V900')).body.requests;
  assert.deepEqual(pending.map(({ id, status }: { id: string; status: string }) => [id, status]), [['J-0001', '待批']]);
  await start(['V901']);
  const before = await call('/session', 'V900');
  assert.deepEqual([before.body.person.name, before.body.level, before.body.admin], ['管理员甲', 4, false]);
  assert.equal((await call('/join', 'V900')).status, 403);
  assert.equal((await call('/join/J-0001/approve', 'V900', 'POST', { baseVersion: 76 })).status, 403);
  const levels = await call('/role-levels', 'V900', 'PUT', { baseVersion: 76, roleLevels: { 测试组长: 4 }, reason: '试' });
  assert.equal(levels.status, 403);
  const newcomer = await call('/session', ['V901', '开发 6']);
  assert.deepEqual((await call('/join', 'V901')).body.requests, pending, '重启后待批的申请还在，内容不变');
  assert.deepEqual([newcomer.body.person.id, newcomer.body.person.name, newcomer.body.level, newcomer.body.admin], ['V901', '开发 6（V901）', 5, true]);
  const people = (await call('/people', 'V901')).body.people as Array<{ id: string; name: string }>;
  assert.equal(people.find(({ id }) => id === '姓名:开发 6')?.name, '开发 6', '名单里原来的开发 6 不变');
});

test('F-17 / H-28 示例服务端插件带姓名请求头：解得开的给 name，解不开的不给并记日志', async (t) => {
  const { api, call, records, version } = await startAccounts(t, { admins: ['V001'], empNos: { 开发经理乙: 'V001' },
    plugin: { gateway: { header: 'x-emp-no', nameHeader: 'x-emp-name', loginUrl: 'https://login.example/' } } });
  const session = async (headers: Record<string, string>) => (await (await fetch(`${api}/session`, { headers })).json()).account;
  assert.deepEqual(await session({ 'x-emp-no': 'V500', 'x-emp-name': '%E5%BC%80%E5%8F%91%E4%B8%81' }), { empNo: 'V500', name: '开发丁' });
  assert.deepEqual(await session({ 'x-emp-no': 'V501' }), { empNo: 'V501' });
  assert.deepEqual(await session({ 'x-emp-no': 'V502', 'x-emp-name': '%E5%BC' }), { empNo: 'V502' });
  assert.equal(records.filter(({ event }) => event === 'gateway-name-error').length, 1);
  assert.equal(records.some(({ event }) => event === 'identity-error'), false);
  assert.equal(await version(), 73);
  const joined = await call('/join', ['V500', '开发丁'], 'POST', { baseVersion: 73, roles: ['开发'] });
  assert.deepEqual([joined.status, joined.body.granted, joined.body.level], [200, ['开发'], 2]);
  assert.deepEqual([(await call('/session', 'V500')).body.person?.id, (await call('/session', 'V500')).body.person?.name], ['V500', '开发丁']);
  const unnamed = await call('/join', 'V501', 'POST', { baseVersion: 75, roles: ['开发'] });
  assert.deepEqual([unnamed.status, unnamed.body.error.message], [422, '公司账号没有给出姓名，请填写姓名']);
  assert.equal((await call('/join', 'V501', 'POST', { baseVersion: 75, roles: ['开发'], name: '开发戊' })).status, 200);
  assert.deepEqual([(await call('/session', 'V501')).body.person?.name, (await call('/session', 'V501')).body.person?.id], ['开发戊', 'V501']);
});

test('F-17 / H-27 admins 和 join.approveFromLevel 配错时 serve 和 selfcheck 都拒绝', { timeout: 60_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-admins-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'mock-account.cjs'), readAsset('mockPlugin'));
  await writeFile(join(dir, 'notify.cjs'), 'module.exports = { apiVersion: 2, notify: () => ({ send() {} }) };');
  const entry = process.argv[2] === 'test'
    ? [process.argv[1]] : ['--experimental-strip-types', resolve('src/server/index.ts')];
  const run = promisify(execFile);
  const mock = { file: 'mock-account.cjs' };
  async function configFile(name: string, settings: Record<string, unknown>) {
    const file = join(dir, `${name}.json`);
    await writeFile(file, JSON.stringify({ instance: '正式', server: { port: 0 }, data: { dir: join(dir, name) }, ...settings }));
    return file;
  }
  const refused = [
    [{ plugin: mock }, /接了统一账号必须配 admins（管理员的工号）/],
    [{ admins: ['V900'] }, /配了 admins，却没有服务端插件提供身份/],
    [{ admins: ['V900'], plugin: { file: 'notify.cjs' } }, /配了 admins，却没有服务端插件提供身份/],
    [{ admins: ['V900', 'V900'], plugin: mock }, /admins 里有重复的工号：V900/],
    [{ admins: ['V900'], plugin: mock, join: { approveFromLevel: 6 } }, /join\.approveFromLevel 要是 1～5 的整数/],
    // ⑦ 选人模式也查门槛；⑧ 前后带空格的工号登录时永远认不出
    [{ join: { approveFromLevel: 0 } }, /join\.approveFromLevel 要是 1～5 的整数/],
    [{ admins: ['V900', ' V901'], plugin: mock }, /admins 里第 2 个工号“ V901”前后带空格/],
    [{ admins: ['V900', '  '], plugin: mock }, /admins 里第 2 个工号是空的/],
  ] as const;
  for (const [index, [settings, message]] of refused.entries()) {
    const file = await configFile(`refused-${index + 1}`, settings);
    await Promise.all(['serve', 'selfcheck'].map(async (command) => {
      await assert.rejects(run(process.execPath, [...entry, command, '--config', file], { timeout: 10_000 }),
        (error: { code: number; stdout: string; stderr: string }) => {
          assert.notEqual(error.code, 0);
          assert.doesNotMatch(error.stdout, /已启动|自检通过/);
          assert.match(error.stderr, message);
          return true;
        });
    }));
  }
  const file = await configFile('accepted', { admins: ['V900'], plugin: mock });
  const { stdout } = await run(process.execPath, [...entry, 'selfcheck', '--config', file], { timeout: 10_000 });
  assert.match(stdout, /服务端插件：.*mock-account\.cjs，契约版本 2，身份：有，通知：有\n管理员（admins）：1 个/);
  assert.match(stdout, /自检通过/);
  assert.doesNotMatch(stdout, /V900/);
});

async function pickPerson(t: TestContext) {
  const clock = createClock('2027-03-04');
  const store = await SQLiteStore.open(':memory:', clock);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar: config, instance: '体验' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  const api = `http://127.0.0.1:${address.port}/api/v1`;
  async function call(path: string, user?: string, method = 'GET', body?: unknown) {
    const response = await fetch(api + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(user ? { 'X-Capboard-User': encodeURIComponent(user) } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) } });
    return { status: response.status, body: await response.json() as any };
  }
  return { api, store, call };
}

test('F-07 / H-25 选人模式：人员 id 不复用，改过工号的人留着旧 id，导入的新人用旧工号取“{工号}-2”', async (t) => {
  const { api, store, call } = await pickPerson(t);
  const manager = '开发经理乙';
  const added = await call('/pool/people', manager, 'POST', { baseVersion: 73, name: '开发 10', empNo: 'V110', poolId: 'P-001', roles: ['开发'], reason: '新人' });
  assert.equal(added.body.id, 'V110', JSON.stringify(added.body));
  assert.equal((await call('/pool/people/V110', manager, 'PATCH', { baseVersion: 74, empNo: 'V111', reason: '换工号' })).status, 200);
  const form = new FormData();
  form.set('file', new File([new Uint8Array(await peopleWorkbook([['开发 11', 'V110', '开发', '甲组', undefined, undefined, '开发']]))], 'people.xlsx'));
  form.set('baseVersion', '75');
  form.set('reason', '补新人');
  const imported = await fetch(`${api}/imports`, { method: 'POST', body: form, headers: { 'X-Capboard-User': encodeURIComponent(manager) } });
  const result = await imported.json() as any;
  assert.equal(imported.status, 200, JSON.stringify(result));
  assert.equal(result.counts.人员.added, 1);
  const people = (await call('/people', manager)).body.people as Array<{ id: string; name: string; empNo?: string }>;
  assert.deepEqual(people.filter(({ name }) => ['开发 10', '开发 11'].includes(name)).map(({ id, name, empNo }) => [id, name, empNo]),
    [['V110', '开发 10', 'V111'], ['V110-2', '开发 11', 'V110']]);
  assert.equal((await call('/session', 'V110')).body.person.name, '开发 11', '--as 按当前工号认人，不按 id');
  const chosen = await fetch(`${api}/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'V110' }) });
  assert.equal(chosen.status, 200);
  const cookie = chosen.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await (await fetch(`${api}/session`, { headers: { cookie } })).json()).person.name, '开发 10', '网页按人员 id 选，Cookie 记人员 id');
  assert.ok(await store.currentVersion() > 75);
  // H-25 ③ 选人模式照旧：3 级能改工号
  assert.equal((await call(path('姓名:开发 5'), '测试组长甲', 'PATCH', { baseVersion: await store.currentVersion(), empNo: 'V105' })).status, 200);
  // 选人模式没有 /join（http-api“统一账号模式的接口”）
  assert.equal((await call('/join', manager, 'POST', { baseVersion: 76, roles: ['开发'] })).status, 404);
  assert.equal((await call('/join', manager)).status, 404);
  assert.equal((await call('/session', manager)).body.account, null);
});

/** 读 /events 的推送。 */
async function listen(t: TestContext, api: string) {
  const frames: Array<Record<string, unknown>> = [];
  const controller = new AbortController();
  const response = await fetch(`${api}/events`, { signal: controller.signal });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => controller.abort());
  void (async () => {
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += value;
        for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (frame.startsWith('data: ')) frames.push(JSON.parse(frame.slice(6)));
        }
      }
    } catch { /* 测试结束时断开 */ }
  })();
  return frames;
}

const seqs = (body: { entries: Array<{ seq: number }> }) => body.entries.map(({ seq }) => seq);

test('F-01 / H-20 ② ③ 只选低等级的角色马上生效：同一次写入记申请和名单', async (t) => {
  const { call, store, sent } = await startAccounts(t);
  const capacity = async () => (await call('/capacity?train=27.03')).body.windows;
  const before = await capacity();
  const joined = await call('/join', ['V201', '开发丁'], 'POST', { baseVersion: 73, roles: ['开发'] });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  assert.deepEqual([joined.body.id, joined.body.granted, joined.body.pending, joined.body.level], ['J-0001', ['开发'], [], 2]);
  const [request, person] = await store.listEntries({ afterSeq: 73 });
  assert.deepEqual([request.seq, request.kind, request.target, request.by, request.byName, request.level, request.reason],
    [74, 'join.request', { type: 'join', id: 'J-0001' }, '账号:V201', '开发丁', 0, null]);
  assert.deepEqual([request.payload.granted, request.payload.pending], [[null, ['开发']], [null, []]]);
  assert.deepEqual([person.seq, person.kind, person.target.id, person.reason], [75, 'person.upsert', 'V201', '加入申请 J-0001 马上生效']);
  assert.deepEqual(person.payload, { id: [null, 'V201'], name: [null, '开发丁'], empNo: [null, 'V201'], pct: [null, 100], roles: [null, ['开发']] });
  const session = await call('/session', 'V201');
  assert.deepEqual([session.body.person.name, session.body.level, session.body.request], ['开发丁', 2, null]);
  assert.deepEqual(await capacity(), before, '自己加入的人不占池，不改产能');
  assert.equal((await store.listNotifications('V900')).length, 0);
  // 1.1.0 改（H-35，D-176）：产生待纳入，给找到的那一档发 intake；没有别的通知
  assert.ok(sent.every(({ kind }) => kind === 'intake'), '不发 intake 以外的通知');
  assert.equal((await call('/items', 'V201', 'POST', item(75))).status, 200);
});

test('F-01 / H-22 一高一低：低的马上生效，高的一条待批；再提交 422；批了 4 级，驳回仍 2 级', async (t) => {
  for (const decision of ['approve', 'reject'] as const) {
    const { call, store } = await startAccounts(t);
    await call('/session', ['V900', '管理员甲']);
    const joined = await call('/join', ['V204', '开发己'], 'POST', { baseVersion: 74, roles: ['开发', '开发组长'] });
    assert.deepEqual([joined.body.granted, joined.body.pending, joined.body.level], [['开发'], ['开发组长'], 2]);
    assert.equal((await call('/items', 'V204', 'POST', item(76))).status, 200, '马上能提需求');
    const [notice] = (await store.listNotifications('V900')).filter(({ kind }) => kind === 'join-request');
    assert.deepEqual([notice.title, notice.body], ['开发己申请加入：开发组长', '开发已生效；开发组长等你批。工号 V204']);
    const [row] = (await call('/join', 'V900')).body.requests;
    assert.equal(row.listed, false, '提交时不在名单里：开发已生效以后仍写“申请加入”，和通知一个口径');
    const again = await call('/join', 'V204', 'POST', { baseVersion: 77, roles: ['测试'] });
    assert.deepEqual([again.status, again.body.error.message], [422, '你已有一条待批的申请（开发组长），批完或撤回以后再申请']);
    const decided = await call(`/join/J-0001/${decision}`, 'V900', 'POST', { baseVersion: 77, ...(decision === 'reject' ? { reason: '组长按名单预置' } : {}) });
    assert.equal(decided.status, 200, JSON.stringify(decided.body));
    const session = (await call('/session', 'V204')).body;
    assert.deepEqual([session.level, session.person.roles], decision === 'approve' ? [4, ['开发', '开发组长']] : [2, ['开发']]);
  }
});

test('F-01 / H-21 只申请高等级：批和驳回、通知、写入记录和推送只给该看的人', async (t) => {
  const { api, call, store, sent, waitFor } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  const frames = await listen(t, api);
  await waitFor(() => frames.length === 1);
  assert.equal(frames[0].dataVersion, 74);
  // ① 测试丙只申请测试经理，管理员甲批
  const asked = await call('/join', ['V202', '测试丙'], 'POST', { baseVersion: 74, roles: ['测试经理'] });
  assert.deepEqual([asked.body.granted, asked.body.pending, asked.body.level, asked.body.dataVersion], [[], ['测试经理'], 0, 75]);
  const waiting = (await call('/session', ['V202', '测试丙'])).body;
  assert.deepEqual([waiting.person, waiting.level, waiting.request.status, waiting.request.pending], [null, 0, '待批', ['测试经理']]);
  const [request] = (await store.listNotifications('V900')).filter(({ kind }) => kind === 'join-request');
  assert.equal(request.title, '测试丙申请加入：测试经理');
  await waitFor(() => sent.some(({ kind }) => kind === 'join-request'));
  assert.deepEqual(sent.filter(({ kind }) => kind === 'join-request').map(({ to }) => to.map(({ empNo }) => empNo)), [['V900']]);
  assert.equal((await call('/join/J-0001/approve', 'V900', 'POST', { baseVersion: 75 })).status, 200);
  const approved = await store.listEntries({ afterSeq: 75 });
  assert.deepEqual(approved.map(({ seq, kind, target, reason }) => [seq, kind, target.id, reason]),
    [[76, 'join.approve', 'J-0001', null], [77, 'person.upsert', 'V202', '批了加入申请 J-0001']]);
  assert.deepEqual(approved[1].payload.roles, [null, ['测试经理']]);
  assert.equal((await call('/session', 'V202')).body.level, 3);
  const [result] = await store.listNotifications('V202');
  assert.deepEqual([result.kind, result.title, result.body], ['join-result', '测试经理已批', '你现在是 3 级']);
  await waitFor(() => sent.some(({ kind, to }) => kind === 'join-result' && to[0].empNo === 'V202'));
  // ② 开发戊只申请开发经理，管理员甲驳回
  assert.equal((await call('/join', ['V203', '开发戊'], 'POST', { baseVersion: 77, roles: ['开发经理'], reason: '原来在二组带开发' })).status, 200);
  const unexplained = await call('/join/J-0002/reject', 'V900', 'POST', { baseVersion: 78 });
  assert.equal(unexplained.status, 422);
  assert.equal((await call('/join/J-0002/reject', 'V900', 'POST', { baseVersion: 78, reason: '开发经理按名单预置' })).status, 200);
  const rejected = (await call('/session', ['V203', '开发戊'])).body;
  assert.deepEqual([rejected.person, rejected.level, rejected.request.status, rejected.request.reason], [null, 0, '已驳回', '开发经理按名单预置']);
  const inbox = (await call('/notifications', ['V203', '开发戊'])).body.notifications;
  assert.deepEqual(inbox.map(({ toId, kind, title, body }: Record<string, string>) => [toId, kind, title, body]),
    [['账号:V203', 'join-result', '开发经理的申请被驳回', '开发经理按名单预置']]);
  assert.equal((await call(`/notifications/${inbox[0].id}/read`, 'V203', 'POST', {})).status, 200);
  assert.ok((await call('/notifications', 'V203')).body.notifications[0].readAt);
  assert.equal(sent.some(({ to }) => to.some(({ id }) => id.startsWith('账号:'))), false, '名单外的人的通知不交给插件');
  // ③ 管理员甲给开发经理乙补工号，各人看写入记录
  assert.equal((await call(`/pool/people/${encodeURIComponent('姓名:开发经理乙')}`, 'V900', 'PATCH', { baseVersion: 79, empNo: 'V320' })).status, 200);
  for (const as of [undefined, 'V299', 'V202', 'V320']) {
    const changes = await call('/changes?since=73', as);
    assert.deepEqual([seqs(changes.body), changes.body.dataVersion], [[74, 77, 80], 80], String(as));
    assert.doesNotMatch(JSON.stringify(changes.body), /原来在二组带开发|开发经理按名单预置/);
    assert.equal(changes.body.entries[1].reason, '批了加入申请 J-0001');
  }
  const all = (await call('/changes?since=73', 'V900')).body.entries as Array<{ seq: number; kind: string; reason: string | null }>;
  assert.deepEqual(all.map(({ seq }) => seq), [74, 75, 76, 77, 78, 79, 80]);
  assert.deepEqual(all.filter(({ kind }) => kind.startsWith('join.')).map(({ seq, kind }) => [seq, kind]),
    [[75, 'join.request'], [76, 'join.approve'], [78, 'join.request'], [79, 'join.reject']]);
  assert.deepEqual([all[4].reason, all[5].reason], ['原来在二组带开发', '开发经理按名单预置']);
  const done = (await call('/join?status=done', 'V900')).body.requests as Array<{ id: string; note?: string; reason?: string }>;
  assert.deepEqual(done.map(({ id, note, reason }) => [id, note, reason]), [['J-0002', '原来在二组带开发', '开发经理按名单预置'], ['J-0001', undefined, undefined]]);
  // /events：申请相关的四次写入只推版本号
  await waitFor(() => frames.length === 6);
  assert.deepEqual(frames.slice(1, 5), [75, 77, 78, 79].map((dataVersion) => ({ dataVersion })));
  assert.doesNotMatch(JSON.stringify(frames.slice(1, 5)), /测试丙|开发戊|账号:/);
  assert.deepEqual([frames[5].dataVersion, frames[5].by, typeof frames[5].text], [80, 'V900', 'string']);
});

test('F-01 / H-23 名单里的人申请角色、撤回，再申请低等级的马上加上', async (t) => {
  const { call, store } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  assert.equal((await call(`/pool/people/${encodeURIComponent('姓名:测试 1')}`, 'V900', 'PATCH', { baseVersion: 74, empNo: 'V301' })).status, 200);
  assert.deepEqual([(await call('/session', 'V301')).body.person.name, (await call('/session', 'V301')).body.level], ['测试 1', 2]);
  const asked = await call('/join', 'V301', 'POST', { baseVersion: 75, roles: ['测试组长'] });
  assert.deepEqual([asked.body.granted, asked.body.pending, asked.body.level], [[], ['测试组长'], 2]);
  assert.equal((await call('/join/J-0001/withdraw', 'V301', 'POST', { baseVersion: 76 })).status, 200);
  assert.equal((await store.listNotifications('V900')).length, 1, '撤回不通知管理员');
  assert.deepEqual((await call('/join', 'V900')).body.requests, []);
  const added = await call('/join', 'V301', 'POST', { baseVersion: 77, roles: ['产品'] });
  assert.deepEqual([added.body.granted, added.body.level, added.body.dataVersion], [['产品'], 2, 79]);
  assert.deepEqual((await call('/session', 'V301')).body.person.roles, ['测试', '产品']);
  const done = (await call('/join?status=done', 'V900')).body.requests;
  // 6.1：提交就全部生效的产品那条照旧记已批、没有批的人；“看已处理的”写“马上生效”
  assert.deepEqual(done.map(({ id, status, decidedBy }: Record<string, unknown>) => [id, status, decidedBy]),
    [['J-0002', '已批', undefined], ['J-0001', '已撤回', '姓名:测试 1']]);
  assert.match(doneRow(done[0]).sub, /^马上生效 · 3 月 4 日$/);
  assert.doesNotMatch(doneRow(done[0]).sub, /已批/);
  const mine = await call('/changes?since=73', 'V301');
  assert.deepEqual([seqs(mine.body), mine.body.dataVersion], [[74, 75, 79], 79]);
  const admin = (await call('/changes?since=73', 'V900')).body.entries as Array<{ seq: number; kind: string }>;
  assert.deepEqual(admin.map(({ seq, kind }) => [seq, kind]), [[74, 'person.upsert'], [75, 'person.upsert'], [76, 'join.request'],
    [77, 'join.withdraw'], [78, 'join.request'], [79, 'person.upsert']]);
});

test('F-01 / H-24 重名整条转管理员：认成名单里的人、另起显示名、驳回', async (t) => {
  const { call, store } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  let version = 74;
  const join = async (empNo: string, name: string) => {
    const response = await call('/join', [empNo, name], 'POST', { baseVersion: version, roles: ['开发'] });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    version = response.body.dataVersion;
    return response.body;
  };
  const approve = (id: string, resolution?: object) => call(`/join/${id}/approve`, 'V900', 'POST', { baseVersion: version, resolution });
  // ① 认成名单里的开发 6
  const first = await join('V401', '开发 6');
  assert.deepEqual([first.granted, first.pending, first.sameName, first.level], [[], ['开发'], '姓名:开发 6', 0]);
  const [notice] = (await store.listNotifications('V900')).filter(({ kind }) => kind === 'join-request');
  // 1.1.0 改（W-75）：名字以数字结尾、后面接中文的空一格
  assert.deepEqual([notice.title, notice.body], ['开发 6 申请加入：开发', '名单里已有同名的开发 6（没填工号），请确认是不是同一个人']);
  assert.deepEqual((await call('/join', 'V900')).body.requests[0].sameAs, { id: '姓名:开发 6', name: '开发 6', empNo: null });
  assert.equal((await approve('J-0001')).status, 422);
  const linked = await approve('J-0001', { personId: '姓名:开发 6' });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  version = linked.body.dataVersion;
  const six = (await call('/session', 'V401')).body;
  assert.deepEqual([six.person.id, six.person.roles, six.level], ['姓名:开发 6', ['开发'], 2]);
  // ② 另起显示名
  await join('V402', '开发 7');
  assert.equal((await approve('J-0002', { name: '开发 6' })).status, 422);
  const renamed = await approve('J-0002', { name: '开发 7（测试二组）' });
  assert.equal(renamed.status, 200);
  version = renamed.body.dataVersion;
  const seven = (await call('/session', 'V402')).body;
  assert.deepEqual([seven.person.id, seven.person.name, seven.person.roles, seven.level], ['V402', '开发 7（测试二组）', ['开发'], 2]);
  assert.equal((await call('/people')).body.people.find(({ id }: { id: string }) => id === '姓名:开发 7').empNo, undefined);
  // ③ 驳回
  await join('V403', '开发 8');
  const rejected = await call('/join/J-0003/reject', 'V900', 'POST', { baseVersion: version, reason: '不是本组的开发 8，请找组长确认' });
  assert.equal(rejected.status, 200);
  version = rejected.body.dataVersion;
  assert.equal((await call('/session', 'V403')).body.level, 0);
  // ④ 那人已有工号，不能再认成他
  await join('V404', '开发 6');
  const taken = await approve('J-0004', { personId: '姓名:开发 6' });
  assert.deepEqual([taken.status, taken.body.error.message], [422, '他已有工号 V401']);
  assert.equal((await call('/join/J-0004/reject', 'V900', 'POST', { baseVersion: version, reason: '另找' })).status, 200);
  version = await store.currentVersion();
  // ⑤ 公司账号没给姓名，本人填了“开发 7”：记下 nameTyped；认成别人 422，仍待批
  const typed = await call('/join', 'V405', 'POST', { baseVersion: version, roles: ['开发'], name: '开发 7' });
  assert.deepEqual([typed.status, typed.body.sameName], [200, '姓名:开发 7'], JSON.stringify(typed.body));
  version = typed.body.dataVersion;
  const fifth = (await call('/join', 'V900')).body.requests.find(({ id }: { id: string }) => id === 'J-0005');
  assert.deepEqual([fifth.nameTyped, fifth.listed, fifth.sameAs?.id], [true, false, '姓名:开发 7']);
  assert.equal(((await call('/join', 'V900')).body.requests as Array<{ nameTyped?: boolean }>).filter(({ nameTyped }) => nameTyped).length, 1, '①～④ 账号给了姓名，不带');
  const wrong = await approve('J-0005', { personId: '姓名:开发 8' });
  assert.deepEqual([wrong.status, wrong.body.error.message], [422, '只能认成名单里的开发 7']);
  assert.equal(await store.currentVersion(), version);
  assert.equal((await call('/join', 'V900')).body.requests.find(({ id }: { id: string }) => id === 'J-0005').status, '待批');
});
test('F-15 加入申请按 join.* 记录重放，不建表', () => {
  const entry = (seq: number, kind: Entry['kind'], id: string, payload: Entry['payload'], by: string, reason: string | null = null): Entry => ({
    seq, at: `2027-03-04T10:0${seq}:00+08:00`, by, byName: by, roles: [], level: 0, client: 'web', kind, target: { type: 'join', id },
    baseVersion: seq - 1, payload, reason, effect: null, importId: null, importRow: null,
  });
  const request = (seq: number, id: string, empNo: string, pending: string[]) => entry(seq, 'join.request', id,
    { empNo: [null, empNo], name: [null, empNo], roles: [null, ['开发', ...pending]], granted: [null, ['开发']], pending: [null, pending] }, `账号:${empNo}`, '附言');
  const { joins } = replay([
    request(1, 'J-0001', 'V1', ['开发组长']), request(2, 'J-0002', 'V2', ['开发组长']), request(3, 'J-0003', 'V3', ['开发组长']),
    request(4, 'J-0004', 'V4', []), request(5, 'J-0005', 'V5', ['开发组长']),
    entry(6, 'join.approve', 'J-0002', { status: ['待批', '已批'], roles: [null, ['开发组长']] }, 'V900'),
    entry(7, 'join.reject', 'J-0003', { status: ['待批', '已驳回'] }, 'V900', '按名单预置'),
    entry(8, 'join.withdraw', 'J-0005', { status: ['待批', '已撤回'] }, '账号:V5'),
  ]);
  assert.deepEqual([...joins.values()].map(({ id, status, decidedBy, reason }) => [id, status, decidedBy, reason]), [
    ['J-0001', '待批', undefined, undefined], ['J-0002', '已批', 'V900', undefined], ['J-0003', '已驳回', 'V900', '按名单预置'],
    ['J-0004', '已批', undefined, undefined], ['J-0005', '已撤回', '账号:V5', undefined],
  ]);
  assert.deepEqual(joins.get('J-0001'), { id: 'J-0001', empNo: 'V1', name: 'V1', roles: ['开发', '开发组长'], granted: ['开发'], pending: ['开发组长'],
    listed: false, status: '待批', submittedAt: '2027-03-04T10:01:00+08:00', note: '附言' });
});
const path = (id: string) => `/pool/people/${encodeURIComponent(id)}`;
type Row = { id: string; name: string; empNo?: string; poolId?: string; poolName?: string; roles: string[]; level: number };

test('F-04 / H-18 ③ ④ 统一账号模式下第一次导入也要登录、4 级；“管理员”不采用，不查 5 级和 4 级', async (t) => {
  const { call, upload, store } = await startAccounts(t, { data: 'empty' });
  const d1 = await renamedD1();
  const preview = await upload(d1);
  assert.equal(preview.status, 200, '只校验照常（0 级）');
  assert.equal((await upload(d1, undefined, '导入演示数据 D1')).status, 401, '统一账号模式下 D-59 不适用');
  await call('/session', ['V900', '管理员甲']);
  const checked = await upload(d1, 'V900');
  assert.deepEqual([checked.body.errors, checked.body.warnings, checked.body.counts.人员.added], [0, 12, 16], JSON.stringify(checked.body.issues));
  assert.equal(checked.body.issues.filter(({ message }: { message: string }) => message === '管理员只由配置 admins 给').length, 1);
  const imported = await upload(d1, 'V900', '导入演示数据 D1');
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  assert.equal(imported.body.importId, 1);
  const entries = await store.listEntries({ afterSeq: 1 });
  assert.deepEqual([entries.length, entries[0].seq, entries.at(-1)!.seq], [38, 2, 39]);
  assert.ok(entries.every(({ by, importId }) => by === 'V900' && importId === 1));
  const manager = ((await call('/people')).body.people as Row[]).find(({ name }) => name === '开发经理乙')!;
  assert.deepEqual([manager.roles, manager.level], [['开发经理'], 4]);
  assert.equal((await upload(d1, undefined, '导入演示数据 D1')).status, 401);
});

test('F-04 / H-19 只填了人员表的文件：所在池空着按不占池导入，按工号登录就是名单里的人', async (t) => {
  const { api, call, upload, store, headers } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  const capacity = async () => (await call('/capacity?train=27.03')).body.windows;
  const before = await capacity();
  const bytes = await peopleWorkbook([
    ['产品乙', 'V101', undefined, undefined, undefined, undefined, '产品'],
    ['开发组长丙', 'V102', undefined, undefined, undefined, undefined, '开发组长'],
    ['开发 9', 'V103', undefined, '甲组', undefined, undefined, '开发'],
    ['开发 5', 'V105'],
  ]);
  const result = await upload(bytes, 'V900', '预置人员');
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual([result.body.counts.人员.added, result.body.counts.人员.updated, result.body.errors], [3, 1, 0]);
  assert.deepEqual(result.body.issues.map(({ row, message }: { row: number; message: string }) => [row, message]),
    [2, 3, 4].map((row) => [row, '所在池空着，按不占池导入。要占池，在表里填所在池，或导入以后在“人力 · 名单”里调进池']));
  assert.deepEqual(await capacity(), before, '三个新人不占池，产能不变');
  const level = async (as: string) => { const { person, level } = (await call('/session', as)).body; return [person?.name ?? null, person?.id ?? null, level]; };
  assert.deepEqual(await level('V101'), ['产品乙', 'V101', 1]);
  assert.deepEqual(await level('V102'), ['开发组长丙', 'V102', 4]);
  assert.deepEqual(await level('V105'), ['开发 5', '姓名:开发 5', 2]);
  assert.deepEqual(await level('V199'), [null, null, 0]);
  const added = ((await call('/people')).body.people as Row[]).filter(({ empNo }) => ['V101', 'V102', 'V103'].includes(empNo!));
  assert.ok(added.every(({ poolId }) => poolId === undefined));
  // 6.3 导出再原样导入：两边都不看“管理员”，各表 0 条更新，库里存着的“管理员”不动
  const storedRoles = async () => replay(await store.listEntries({ afterSeq: 0 })).people.get('姓名:开发经理乙')!.value.roles;
  assert.deepEqual(await storedRoles(), ['开发经理', '管理员']);
  const exported = Buffer.from(await (await fetch(`${api}/downloads/export`, { headers: headers('V900') })).arrayBuffer());
  const version = await store.currentVersion();
  for (const reason of [undefined, '原样导回']) {
    const again = await upload(exported, 'V900', reason);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.ok(Object.values(again.body.counts as Record<string, { added: number; updated: number }>).every(({ added, updated }) => added === 0 && updated === 0), JSON.stringify(again.body.counts));
    const manager = (again.body.issues as Array<{ message: string; key?: string; row: number }>).filter(({ message }) => /管理员|工具角色/.test(message));
    assert.deepEqual(manager.map(({ message }) => message), ['管理员只由配置 admins 给']);
  }
  assert.equal(await store.currentVersion(), version);
  assert.deepEqual(await storedRoles(), ['开发经理', '管理员']);
  // 别的角色有变化的照常写入，把“管理员”加回去
  const changed = await upload(await peopleWorkbook([['开发经理乙', undefined, undefined, undefined, undefined, undefined, '开发经理、开发组长']]), 'V900', '加开发组长');
  assert.deepEqual([changed.status, changed.body.counts.人员.updated], [200, 1], JSON.stringify(changed.body));
  assert.deepEqual(await storedRoles(), ['开发经理', '开发组长', '管理员']);
});

test('F-02 / H-26 ① ② 统一账号模式下“管理员”只由配置给，其余角色最高 4 级', async (t) => {
  const { call, store } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  const self = await call('/join', 'V900', 'POST', { baseVersion: 74, roles: ['开发'] });
  assert.deepEqual([self.status, self.body.error.message], [422, '你是 5 级，直接在“人力 · 名单”里改工具角色']);
  assert.equal(await store.currentVersion(), 74, '5 级不走加入申请，不写入');
  const lead = await call(path('姓名:开发组长甲'), 'V900', 'PATCH', { baseVersion: 74, roles: ['开发组长', '管理员'] });
  assert.deepEqual([lead.status, lead.body.error.message], [422, '管理员只由配置 admins 给']);
  const five = await call('/role-levels', 'V900', 'PUT', { baseVersion: 74, roleLevels: { 测试组长: 5 }, reason: '试' });
  assert.deepEqual([five.status, five.body.error.message], [422, '管理员以外的角色最高 4 级']);
  const admin = await call('/role-levels', 'V900', 'PUT', { baseVersion: 74, roleLevels: { 管理员: 4 }, reason: '试' });
  assert.deepEqual([admin.status, admin.body.error.message], [422, '管理员由配置 admins 给，固定 5 级']);
  const levels = (await call('/role-levels')).body;
  assert.deepEqual([levels.roleLevels.管理员, levels.admins], [5, [{ empNo: 'V900', name: '管理员甲' }]]);
});

test('F-07 / F-04 / H-25 统一账号模式下改工号要 5 级，人员 id 不复用，默认角色绕不过门槛', async (t) => {
  const { call, upload, store } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  let version = 74;
  const write = async (url: string, as: string, method: string, body: object) => {
    const response = await call(url, as, method, { baseVersion: version, ...body });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    version = response.body.dataVersion;
    return response.body;
  };
  const people = async () => (await call('/people')).body.people as Row[];
  const find = async (name: string) => (await people()).find((row) => row.name === name)!;
  await write(path('姓名:测试组长甲'), 'V900', 'PATCH', { empNo: 'V310' });
  await write(path('姓名:开发经理乙'), 'V900', 'PATCH', { empNo: 'V320' });
  // ① 3 级改工号 403；加带工号的人照旧可以
  const denied = await call(path('姓名:开发 5'), 'V310', 'PATCH', { baseVersion: version, empNo: 'V105' });
  // 1.1.0 起 403 末尾加“名单里有 ……”（D-171、D-183）
  assert.deepEqual([denied.status, denied.body.error.message], [403, '改已有人员的工号需要 5 级（管理员），你现在是 3 级（测试组长）。名单里有 管理员甲。']);
  const { poolId } = await find('开发 5');
  assert.equal((await write('/pool/people', 'V310', 'POST', { name: '开发 10', empNo: 'V110', poolId })).id, 'V110');
  const ten = (await call('/session', 'V110')).body;
  assert.deepEqual([ten.person.name, ten.level], ['开发 10', 2]);
  // ② 4 级导入补工号，这一格不采用；5 级导入照常
  const five = await peopleWorkbook([['开发 5', 'V105']]);
  const managerImport = await upload(five, 'V320', '补工号');
  assert.equal(managerImport.status, 200, JSON.stringify(managerImport.body));
  assert.deepEqual([managerImport.body.counts.人员.updated, managerImport.body.issues.map(({ message }: { message: string }) => message)], [0, ['改工号要 5 级']]);
  assert.equal(await store.currentVersion(), version, '人员没有写入');
  const adminImport = await upload(five, 'V900', '补工号');
  assert.equal(adminImport.body.counts.人员.updated, 1);
  version = await store.currentVersion();
  assert.equal((await find('开发 5')).empNo, 'V105');
  // ④ 改过工号的人留着旧 id，同批两行的新人取“V110-2”
  await write(path('V110'), 'V900', 'PATCH', { empNo: 'V111' });
  const rows = [['开发 10', 'V111'], ['开发 11', 'V110', undefined, undefined, undefined, undefined, '开发']];
  for (const order of [rows, [...rows].reverse()]) {
    const checked = await upload(await peopleWorkbook(order), 'V900');
    const { added, updated, unchanged } = checked.body.counts.人员;
    assert.deepEqual([added, updated, unchanged, checked.body.errors], [1, 0, 1, 0], JSON.stringify(checked.body.issues));
    assert.deepEqual(checked.body.issues.map(({ message }: { message: string }) => message),
      ['所在池空着，按不占池导入。要占池，在表里填所在池，或导入以后在“人力 · 名单”里调进池']);
  }
  assert.equal((await upload(await peopleWorkbook(rows), 'V900', '加开发 11')).status, 200);
  version = await store.currentVersion();
  const eleven = await find('开发 11');
  assert.deepEqual([eleven.id, eleven.empNo, eleven.poolId, eleven.roles], ['V110-2', 'V110', undefined, ['开发']]);
  // ⑤ 名单外的 V110：通知记“账号:V110”，再加入取“V110-3”
  await write(path('V110-2'), 'V900', 'PATCH', { empNo: 'V112' });
  assert.deepEqual([(await call('/session', 'V110')).body.person, (await call('/session', 'V110')).body.level], [null, 0]);
  await write('/join', 'V110', 'POST', { roles: ['开发组长'], name: '开发 12' });
  await write('/join/J-0001/reject', 'V900', 'POST', { reason: '开发组长按名单预置' });
  const titles = async (as: string) => ((await call('/notifications', as)).body.notifications as Array<{ title: string }>).map(({ title }) => title);
  assert.deepEqual(await titles('V110'), ['开发组长的申请被驳回']);
  assert.deepEqual(await titles('V111'), []);
  const joined = await write('/join', ['V110', '开发 12'] as unknown as string, 'POST', { roles: ['开发'] });
  assert.deepEqual([joined.granted, joined.level], [['开发'], 2]);
  const twelve = await find('开发 12');
  assert.deepEqual([twelve.id, twelve.empNo, twelve.roles], ['V110-3', 'V110', ['开发']]);
  assert.deepEqual([(await find('开发 10')).empNo, (await find('开发 11')).empNo], ['V111', 'V112']);
  assert.equal((await call('/session', 'V111')).body.person.name, '开发 10');
  assert.equal((await call('/session', 'V112')).body.person.name, '开发 11');
});

test('F-07 / H-25 ⑥ 开发改成 3 级以后，3 级、4 级加的人不给默认角色', async (t) => {
  const { call, upload, store, sent, waitFor } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  let version = 74;
  const write = async (url: string, as: string, method: string, body: object) => {
    const response = await call(url, as, method, { baseVersion: version, ...body });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    version = response.body.dataVersion;
    return response.body;
  };
  const find = async (name: string) => ((await call('/people')).body.people as Row[]).find((row) => row.name === name)!;
  await write(path('姓名:测试组长甲'), 'V900', 'PATCH', { empNo: 'V310' });
  await write(path('姓名:开发经理乙'), 'V900', 'PATCH', { empNo: 'V320' });
  await write('/role-levels', 'V900', 'PUT', { roleLevels: { 开发: 3 }, reason: '试门槛' });
  const { poolId } = await find('开发 5');
  const thirteen = await write('/pool/people', 'V310', 'POST', { name: '开发 13', empNo: 'V113', poolId });
  assert.deepEqual(thirteen.withheld, [{ role: '开发', level: 3 }]);
  const imported = await upload(await peopleWorkbook([['开发 14', 'V114', '开发', '甲组']]), 'V320', '加开发 14');
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  assert.deepEqual([imported.body.counts.人员.added, imported.body.issues.map(({ message }: { message: string }) => message)],
    [1, ['开发是 3 级，要管理员批，没有给：请本人登录以后申请，或由管理员给']]);
  version = await store.currentVersion();
  for (const name of ['开发 13', '开发 14']) {
    const row = await find(name);
    assert.deepEqual([row.poolId, row.roles, row.level], [poolId, [], 0], name);
  }
  const me = (await call('/session', 'V113')).body;
  assert.deepEqual([me.person.name, me.level], ['开发 13', 0]);
  const asked = await write('/join', 'V113', 'POST', { roles: ['开发'] });
  assert.deepEqual([asked.granted, asked.pending], [[], ['开发']]);
  await waitFor(() => sent.some(({ kind }) => kind === 'join-request'));
});

const clash = '导入以后会有两个人的工号都是 V010，涉及的行都不采用';
const fileA: (string | undefined)[][] = [['开发经理乙', 'V010'], ['新增甲', 'V010', undefined, undefined, undefined, undefined, '产品']];
const fileB: (string | undefined)[][] = [['产品甲', 'V010'], ['开发经理乙', 'V010']];

test('F-04 / H-25 ⑧ 导入以后一个工号只属于一个人：补工号和新人同号、两人补同一个号，涉及的行都不采用', async (t) => {
  const { call, upload, store } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  for (const rows of [fileA, fileB]) {
    for (const [order, reason] of [[rows], [[...rows].reverse()], [rows, '补工号']] as [typeof rows, string?][]) {
      const imported = await upload(await peopleWorkbook(order), 'V900', reason);
      assert.equal(imported.status, 200, JSON.stringify(imported.body));
      const { added, updated, unchanged } = imported.body.counts.人员;
      assert.deepEqual([added, updated, unchanged, imported.body.errors], [0, 0, 0, 2], JSON.stringify(imported.body.issues));
      assert.deepEqual(imported.body.issues.map(({ field, level, message }: { field: string; level: string; message: string }) => [field, level, message]),
        [['工号', '错误', clash], ['工号', '错误', clash]]);
      assert.equal(await store.currentVersion(), 74);
    }
  }
  const nobody = (await call('/session', 'V010')).body;
  assert.deepEqual([nobody.person, nobody.level], [null, 0]);
  const people = (await call('/people')).body.people as Row[];
  assert.deepEqual(people.filter(({ name }) => ['开发经理乙', '产品甲'].includes(name)).map(({ empNo }) => empNo), [undefined, undefined]);
  // 对照：4 级导入，开发经理乙一行工号这一格不采用，不按 V010 算，新增甲照常新增
  assert.equal((await call(path('姓名:开发组长甲'), 'V900', 'PATCH', { baseVersion: 74, empNo: 'V330' })).body.dataVersion, 75);
  const lead = await upload(await peopleWorkbook(fileA), 'V330', '补工号');
  assert.equal(lead.status, 200, JSON.stringify(lead.body));
  const { added, updated, unchanged } = lead.body.counts.人员;
  assert.deepEqual([added, updated, unchanged, lead.body.errors], [1, 0, 1, 0], JSON.stringify(lead.body.issues));
  assert.deepEqual(lead.body.issues.map(({ message }: { message: string }) => message),
    ['改工号要 5 级', '所在池空着，按不占池导入。要占池，在表里填所在池，或导入以后在“人力 · 名单”里调进池', '改工具角色要 5 级']);
  assert.equal(await store.currentVersion(), 76);
  const added1 = (await call('/session', 'V010')).body;
  assert.deepEqual([added1.person.name, added1.person.id, added1.level], ['新增甲', 'V010', 0]);
  // 对照：选人模式照样查
  const { api } = await pickPerson(t);
  const form = new FormData();
  form.set('file', new File([new Uint8Array(await peopleWorkbook(fileA))], 'people.xlsx'));
  const picked = await fetch(`${api}/imports?dryRun=true`, { method: 'POST', body: form, headers: { 'X-Capboard-User': encodeURIComponent('开发经理乙') } });
  const checked = await picked.json() as any;
  assert.equal(picked.status, 200, JSON.stringify(checked));
  assert.deepEqual([checked.errors, checked.issues.map(({ message }: { message: string }) => message)], [2, [clash, clash]]);
});

test('F-02 / F-07 / H-26 ④ ⑤ 统一账号模式下改工具角色两边不看“管理员”，清空以后 0 级', async (t) => {
  const { call, store } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  const entries = async () => await store.listEntries({ afterSeq: 0 });
  const stored = async (id: string) => replay(await entries()).people.get(id)!.value.roles;
  const patch = async (id: string, body: object, version: number) => {
    const response = await call(path(id), 'V900', 'PATCH', { baseVersion: await store.currentVersion(), ...body });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.dataVersion, version);
    const last = (await entries()).at(-1)!;
    return last.seq === version ? [last.kind, last.payload] : undefined;
  };
  // ④ 只补工号不带 roles；改成“开发经理、开发组长”，存着的“管理员”接在最后；同样的值、换了顺序都不写入
  assert.deepEqual(await patch('姓名:开发经理乙', { empNo: 'V320' }, 75), ['person.upsert', { empNo: [null, 'V320'] }]);
  assert.deepEqual(await stored('姓名:开发经理乙'), ['开发经理', '管理员']);
  assert.deepEqual(await patch('姓名:开发经理乙', { empNo: 'V320', roles: ['开发经理', '开发组长'] }, 76),
    ['person.upsert', { roles: [['开发经理', '管理员'], ['开发经理', '开发组长', '管理员']] }]);
  assert.equal((await call('/session', 'V320')).body.level, 4);
  await patch('姓名:开发经理乙', { roles: ['开发经理', '开发组长'] }, 76);
  await patch('姓名:开发经理乙', { roles: ['开发组长', '开发经理'] }, 76);
  assert.deepEqual(await stored('姓名:开发经理乙'), ['开发经理', '开发组长', '管理员']);
  // ⑤ 清空开发组长甲：0 级，调排队顺序 403
  assert.deepEqual(await patch('姓名:开发组长甲', { empNo: 'V330' }, 77), ['person.upsert', { empNo: [null, 'V330'] }]);
  assert.deepEqual(await patch('姓名:开发组长甲', { roles: [] }, 78), ['person.upsert', { roles: [['开发组长'], []] }]);
  const lead = (await call('/session', 'V330')).body;
  assert.deepEqual([lead.person.name, lead.level], ['开发组长甲', 0]);
  const order = await call('/queue/order', 'V330', 'POST', { baseVersion: 78, ids: ['SW-0006'] });
  // 1.1.0 起 403 末尾加“名单里有 ……”，不列配置管理员（D-171、D-183）
  assert.deepEqual([order.status, order.body.error.message],
    [403, '调排队顺序需要 4 级（开发经理、开发组长、管理员），你现在是 0 级（无工具角色）。名单里有 开发经理甲、开发经理乙、组长乙、接入组长甲。']);
  // 管理员甲给自己加、再清空业务角色，仍是 5 级
  assert.deepEqual(await patch('V900', { roles: ['开发经理'] }, 79), ['person.upsert', { roles: [[], ['开发经理']] }]);
  assert.deepEqual(await patch('V900', { roles: [] }, 80), ['person.upsert', { roles: [['开发经理'], []] }]);
  const admin = (await call('/session', 'V900')).body;
  assert.deepEqual([admin.level, admin.admin], [5, true]);
});

test('F-07 / H-26 ⑥ 选人模式：不带“管理员”就是要去掉它，库里没有 5 级的人 422；清空开发组长甲以后 0 级', async (t) => {
  const { call, store } = await pickPerson(t);
  const manager = '开发经理乙';
  const empNo = await call(path('姓名:开发组长甲'), manager, 'PATCH', { baseVersion: 73, empNo: 'V330' });
  assert.equal(empNo.status, 200, JSON.stringify(empNo.body));
  assert.deepEqual((await store.listEntries({ afterSeq: 73 })).map(({ payload }) => payload), [{ empNo: [null, 'V330'] }]);
  const self = await call(path('姓名:开发经理乙'), manager, 'PATCH', { baseVersion: 74, roles: ['开发经理'] });
  assert.deepEqual([self.status, self.body.error.message], [422, '改了以后库里没有 5 级的人']);
  assert.equal(await store.currentVersion(), 74);
  const cleared = await call(path('姓名:开发组长甲'), manager, 'PATCH', { baseVersion: 74, roles: [] });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.deepEqual((await store.listEntries({ afterSeq: 74 })).map(({ payload }) => payload), [{ roles: [['开发组长'], []] }]);
  assert.equal((await call('/session', '开发组长甲')).body.level, 0);
});

const renamed = '工号 V320 是名单里的开发经理乙，这一行会把姓名改为新增乙。不是同一个人的，改正工号再导入';

test('F-04 / H-25 ⑧ 按工号认成名单里的人、姓名不同：给提醒，照常导入', async (t) => {
  const { api, call, upload, store, headers } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  assert.equal((await call(path('姓名:开发经理乙'), 'V900', 'PATCH', { baseVersion: 74, empNo: 'V320' })).body.dataVersion, 75);
  const fileC = await peopleWorkbook([['新增乙', 'V320']]);
  const issues = (body: any) => body.issues.map(({ field, level, message }: { field: string; level: string; message: string }) => [field, level, message]);
  for (const reason of [undefined, '改名']) {
    const result = await upload(fileC, 'V900', reason);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const { added, updated, unchanged } = result.body.counts.人员;
    assert.deepEqual([added, updated, unchanged, result.body.errors], [0, 1, 0, 0]);
    assert.deepEqual(issues(result.body), [['姓名', '提醒', renamed]]);
    if (!reason) {
      assert.deepEqual(result.body.changes.map(({ fields }: { fields: { field: string; from: unknown; to: unknown }[] }) =>
        fields.map(({ field, from, to }) => [field, from, to])), [[['姓名', '开发经理乙', '新增乙']]]);
      assert.equal(result.body.canConfirm, true);
      continue;
    }
    assert.equal(result.body.dataVersion, 76);
    const last = (await store.listEntries({ afterSeq: 75 }));
    assert.deepEqual(last.map(({ kind, target, payload }) => [kind, target.id, payload]), [['person.upsert', '姓名:开发经理乙', { name: ['开发经理乙', '新增乙'] }]]);
    const batch = (await call(`/imports/${result.body.importId}`, 'V900')).body.batch;
    assert.deepEqual(issues(batch), [['姓名', '提醒', renamed]]);
  }
  assert.deepEqual(replay(await store.listEntries({ afterSeq: 0 })).people.get('姓名:开发经理乙')!.value.roles, ['开发经理', '管理员']);
  const me = (await call('/session', 'V320')).body;
  assert.deepEqual([me.person.name, me.person.id, me.level], ['新增乙', '姓名:开发经理乙', 4]);
  // 导出再导入姓名一样，不出这条
  const exported = Buffer.from(await (await fetch(`${api}/downloads/export`, { headers: headers('V900') })).arrayBuffer());
  const again = await upload(exported, 'V900');
  assert.ok(Object.values(again.body.counts as Record<string, { added: number; updated: number }>).every(({ added, updated }) => added === 0 && updated === 0), JSON.stringify(again.body.counts));
  assert.deepEqual(again.body.issues.filter(({ sheet }: { sheet: string }) => sheet === '人员').map(({ message }: { message: string }) => message), ['管理员只由配置 admins 给']);
  assert.equal(await store.currentVersion(), 76);
  // 整行不采用的不出
  const clashing = await upload(await peopleWorkbook([['产品甲', 'V320']]), 'V900');
  assert.deepEqual([clashing.body.errors, clashing.body.issues.map(({ message }: { message: string }) => message)], [1, ['人员姓名不能重名']]);
  // 选人模式也出
  const picked = await pickPerson(t);
  assert.equal((await picked.call(path('姓名:开发经理乙'), '开发经理乙', 'PATCH', { baseVersion: 73, empNo: 'V320' })).status, 200);
  const form = new FormData();
  form.set('file', new File([new Uint8Array(fileC)], 'people.xlsx'));
  const response = await fetch(`${picked.api}/imports?dryRun=true`, { method: 'POST', body: form, headers: { 'X-Capboard-User': encodeURIComponent('开发经理乙') } });
  const checked = await response.json() as any;
  assert.equal(response.status, 200, JSON.stringify(checked));
  assert.deepEqual([checked.counts.人员.updated, checked.errors, issues(checked)], [1, 0, [['姓名', '提醒', renamed]]]);
});
