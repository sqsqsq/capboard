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
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import type { Entry } from '../src/data/store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { config } from './support/d1.ts';
import { peopleWorkbook, startAccounts } from './support/accounts.ts';

const outsider = '你还没加入看板。请先在首页点“加入看板”。';
const loginMode = { kind: 'redirect', url: 'api/v1/auth/callback' };
const item = (baseVersion: number) => ({ baseVersion, name: '统一账号验收事务', totalPersonDays: 5 });

test('F-01 / H-20 ① 统一账号模式的三种状态：没登录、不在名单里、在名单里', async (t) => {
  const { call, version } = await startAccounts(t, { empNos: { '开发 5': 'V105' } });
  const anonymous = await call('/session');
  assert.equal(anonymous.status, 200);
  const { dataVersion, asOf, ...state } = anonymous.body;
  assert.deepEqual(state, { account: null, person: null, level: 0, admin: false, request: null, approveFromLevel: 3, loginMode });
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
  const levels = await call('/role-levels', 'V900', 'PUT', { baseVersion: 76, levels: { 测试组长: 4 }, reason: '试' });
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
  assert.equal(sent.length, 0, '不发通知');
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
  assert.deepEqual([notice.title, notice.body], ['开发 6申请加入：开发', '名单里已有同名的开发 6（没填工号），请确认是不是同一个人']);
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
    status: '待批', submittedAt: '2027-03-04T10:01:00+08:00', note: '附言' });
});