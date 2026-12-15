import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { readAsset } from '../src/assets.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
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
  await start(['V901']);
  const before = await call('/session', 'V900');
  assert.deepEqual([before.body.person.name, before.body.level, before.body.admin], ['管理员甲', 4, false]);
  const levels = await call('/role-levels', 'V900', 'PUT', { baseVersion: 75, levels: { 测试组长: 4 }, reason: '试' });
  assert.equal(levels.status, 403);
  const newcomer = await call('/session', ['V901', '开发 6']);
  assert.deepEqual([newcomer.body.person.id, newcomer.body.person.name, newcomer.body.level, newcomer.body.admin], ['V901', '开发 6（V901）', 5, true]);
  const people = (await call('/people', 'V901')).body.people as Array<{ id: string; name: string }>;
  assert.equal(people.find(({ id }) => id === '姓名:开发 6')?.name, '开发 6', '名单里原来的开发 6 不变');
});

test('F-17 / H-28 示例服务端插件带姓名请求头：解得开的给 name，解不开的不给并记日志', async (t) => {
  const { api, records, version } = await startAccounts(t, { admins: ['V001'], empNos: { 开发经理乙: 'V001' },
    plugin: { gateway: { header: 'x-emp-no', nameHeader: 'x-emp-name', loginUrl: 'https://login.example/' } } });
  const session = async (headers: Record<string, string>) => (await (await fetch(`${api}/session`, { headers })).json()).account;
  assert.deepEqual(await session({ 'x-emp-no': 'V500', 'x-emp-name': '%E5%BC%80%E5%8F%91%E4%B8%81' }), { empNo: 'V500', name: '开发丁' });
  assert.deepEqual(await session({ 'x-emp-no': 'V501' }), { empNo: 'V501' });
  assert.deepEqual(await session({ 'x-emp-no': 'V502', 'x-emp-name': '%E5%BC' }), { empNo: 'V502' });
  assert.equal(records.filter(({ event }) => event === 'gateway-name-error').length, 1);
  assert.equal(records.some(({ event }) => event === 'identity-error'), false);
  assert.equal(await version(), 73);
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
});
