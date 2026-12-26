// 1.2.0 的运维用例里，2.0.0 还没有测试守着的几条。都走真的命令、真的库文件、真的 HTTP。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { readAsset } from '../src/assets.ts';
import { calendar, startServer, tempDir } from './support/server.ts';
import { createClock } from '../src/server/clock.ts';
import { updateRoleLevels } from '../src/core/role-levels.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { makeBase } from '../src/server/start.ts';
import { SCHEMA_VERSION } from '../src/version.ts';

const entry = process.argv[2] === 'test' ? [process.argv[1]] : ['--experimental-strip-types', resolve('src/server/index.ts')];
const run = promisify(execFile);

test('H-27 F-17 admins 和 join.approveFromLevel 配错时 serve 和 selfcheck 都拒绝，写明原因；配对了不打印工号', { timeout: 60_000 }, async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, 'mock-account.cjs'), readAsset('mockPlugin'));
  await writeFile(join(dir, 'notify.cjs'), 'module.exports = { apiVersion: 2, notify: () => ({ send() {} }) };');
  const mock = { file: 'mock-account.cjs' };
  const configFile = async (name: string, settings: Record<string, unknown>) => {
    const file = join(dir, `${name}.json`);
    await writeFile(file, JSON.stringify({ instance: '正式', server: { port: 0 }, data: { dir: join(dir, name) }, ...settings }));
    return file;
  };
  const refused: [Record<string, unknown>, RegExp][] = [
    [{ plugin: mock }, /接了统一账号必须配 admins（管理员的工号）/],
    [{ admins: ['V900'] }, /配了 admins，却没有服务端插件提供身份/],
    [{ admins: ['V900'], plugin: { file: 'notify.cjs' } }, /配了 admins，却没有服务端插件提供身份/],
    [{ admins: ['V900', 'V900'], plugin: mock }, /admins 里有重复的工号：V900/],
    [{ admins: ['V900'], plugin: mock, join: { approveFromLevel: 6 } }, /join\.approveFromLevel 须为 1～5 的整数/],
    [{ join: { approveFromLevel: 0 } }, /join\.approveFromLevel 须为 1～5 的整数/],
    [{ admins: ['V900', ' V901'], plugin: mock }, /admins 里第 2 个工号“ V901”前后带空格/],
    [{ admins: ['V900', '  '], plugin: mock }, /admins 里第 2 个工号是空的/],
  ];
  await Promise.all(refused.map(async ([settings, message], index) => {
    const file = await configFile(`refused-${index + 1}`, settings);
    for (const command of ['serve', 'selfcheck']) {
      await assert.rejects(run(process.execPath, [...entry, command, '--config', file], { timeout: 30_000 }),
        (error: { code: number; stdout: string; stderr: string }) => {
          assert.equal(error.code, 2, `${command} ${index + 1}`);
          assert.doesNotMatch(error.stdout, /已启动|自检通过/);
          assert.match(error.stderr, message);
          return true;
        });
    }
  }));
  const file = await configFile('accepted', { admins: ['V900'], plugin: mock });
  const { stdout } = await run(process.execPath, [...entry, 'selfcheck', '--config', file], { timeout: 30_000 });
  assert.match(stdout, /服务端插件：.*mock-account\.cjs，契约版本 2，身份：有，通知：有\n管理员（admins）：1 个/);
  assert.match(stdout, /自检通过/);
  assert.doesNotMatch(stdout, /V900/);
});

test('O-12 建新库时用配置里的角色等级；库只有当前这一版结构，写着程序版本', async (t) => {
  const path = join(await tempDir(t), 'capboard.db');
  const clock = createClock('2027-03-04');
  const open = (levels: Record<string, number>) => SQLiteStore.open(path, clock, { base: makeBase({ calendar, roleLevels: updateRoleLevels(levels) }, clock) });
  const first = await open({ 开发: 3 });
  const levelsOf = async (store: SQLiteStore) => ((await store.listEntries())[0].payload as { state: { roleLevels: Record<string, number> } }).state.roleLevels;
  assert.equal((await levelsOf(first)).开发, 3);
  assert.deepEqual((await first.schemaHistory()).map(({ version }) => version), [SCHEMA_VERSION]);
  first.close();
  const again = await open({ 开发: 1 });
  assert.equal((await levelsOf(again)).开发, 3, '建好以后，配置里再改不影响库里的');
  assert.equal(await again.currentVersion(), 1);
  again.close();
});

test('16.17 登录回跳出错：返回请求编号，日志里有原文和出处；别的页面照常', async (t) => {
  const s = await startServer(t, { accounts: {} });
  await s.restart({ identity: { resolve: () => undefined, loginMode: () => ({ kind: 'redirect', url: '/login' }),
    callback() { throw new Error('回调没有带 ticket'); } } });
  const { status, body, headers } = await s.call('/api/v1/auth/callback');
  const requestId = headers.get('x-request-id');
  assert.deepEqual([status, body.error.details.requestId], [500, requestId]);
  assert.doesNotMatch(JSON.stringify(body), /ticket/, '原文只进日志，不给页面');
  const logged = s.records.find(({ event, details }) => event === 'error' && details.requestId === requestId)!.details;
  assert.match(String(logged.error), /服务端插件身份回调失败[\s\S]*回调没有带 ticket[\s\S]*\n\s+at /);
  assert.equal((await s.call('/session')).status, 200);
  // 人在浏览器里等着登录：回到看板再提示，日志照写
  const asked = { headers: { Accept: 'text/html,application/xhtml+xml' }, redirect: 'manual' } as const;
  const back = await fetch(`${s.origin}/api/v1/auth/callback`, asked);
  assert.deepEqual([back.status, back.headers.get('location')], [302, '../../../?login=failed']);
  assert.ok(s.records.some(({ event, details }) => event === 'error' && details.requestId === back.headers.get('x-request-id')));
});

test('O-11 每天到点的提醒也发外部通知，带工号', async (t) => {
  const s = await startServer(t, {
    notify: '() => { const sent = []; return { sent, async send(one) { sent.push(one); } }; }',
    prepare: (state) => { for (const [index, person] of Object.values(state.people).entries()) person.empNo = `V${100 + index}`; },
  });
  await s.state('dma');
  s.setDay('2027-03-19');
  const { state } = await s.state('dma');
  await s.waitFor(() => s.sent.some(({ title }) => String(title).startsWith('任务已到期')));
  const one = s.sent.find(({ title }) => String(title).startsWith('任务已到期'))!;
  const owner = one.to[0].id;
  assert.equal(one.to[0].empNo, state.people[owner].empNo);
  assert.ok((await s.store.listNotifications(owner)).some(({ title }) => title === one.title), '站内同时有一份');
});
