import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { verify } from '../src/server/ops/commands.ts';
import { createLogger } from '../src/server/ops/log.ts';
import { readConfig } from '../src/server/config.ts';
import { selectProviders } from '../src/server/providers.ts';
import { config } from './support/d1.ts';

test('16.6 配置选择已编入的身份、存储和通知适配器，可换监听端口', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-providers-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'capboard.config.json');
  await writeFile(file, JSON.stringify({
    server: { host: '127.0.0.1', port: 0 },
    identity: { provider: 'fixture-identity' }, store: { provider: 'fixture-store' }, notify: { provider: 'fixture-notify' },
  }));
  const selected = readConfig(join(dir, 'capboard-server.cjs'));
  assert.throws(() => selectProviders(selected), /identity\.provider 不支持 fixture-identity/);
  const clock = createClock('2027-03-04');
  const deliveries: string[][] = [];
  const person = { id: 'fixture-person', name: '测试账号', pool: '不占池', roles: ['产品'] } as const;
  const providers = selectProviders(selected, {
    identity: { 'fixture-identity': {
      resolve: async (req) => req.headers['x-fixture-user'] === person.id ? { ...person, roles: [...person.roles] } : undefined,
      loginMode: () => ({ kind: 'redirect', url: '/fixture-login' }),
    } },
    store: { 'fixture-store': async (path) => {
      assert.equal(path, join(dir, 'data', 'capboard.db'));
      return SQLiteStore.open(':memory:', clock);
    } },
    notify: { 'fixture-notify': () => ({ send: async ({ to }) => { deliveries.push(to); } }) },
  });
  const store = await providers.openStore(selected.db, clock);
  const server = createApplication({ store, clock, calendar: config, instance: selected.instance, identity: providers.identity });
  server.listen(selected.port, selected.host);
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    assert.notEqual(address.port, 8360);
    const root = `http://127.0.0.1:${address.port}/api/v1`;
    assert.deepEqual((await (await fetch(`${root}/session`)).json()).loginMode, { kind: 'redirect', url: '/fixture-login' });
    const session = await fetch(`${root}/session`, { headers: { 'X-Fixture-User': person.id } });
    assert.deepEqual((await session.json()).user, person);
    assert.equal((await fetch(`${root}/session`, { method: 'POST' })).status, 403);
    const notice = { to: ['p', 'p', 'q'], kind: 'miss-risk' as const, title: '测试提醒', body: '内容', link: '#overview' };
    await providers.createNotifier(store, clock).send(notice);
    assert.deepEqual(deliveries, [['p', 'p', 'q']]);
    const defaults = selectProviders({ identityProvider: 'self-declared', storeProvider: 'sqlite', notifyProvider: 'in-app' });
    await defaults.createNotifier(store, clock).send(notice);
    assert.equal((await store.listNotifications('p')).length, 1);
    assert.equal((await store.listNotifications('q'))[0].kind, 'miss-risk');
  } finally {
    const ended = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await ended;
    await store.close();
  }
});

test('O-05 自动化测试失败后，发布验证停在第一步', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-stop-on-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = join(dir, 'failing-test.cjs');
  await writeFile(child, 'if (process.argv[2] === "test") process.exit(1);');
  await assert.rejects(verify(child, join(dir, 'missing-config.json')), /自动化测试未通过/);
});

test('16.5 服务端错误可用请求编号在当天的 JSON Lines 日志中查到', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-logs-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const clock = createClock('2027-03-04', () => new Date('2026-12-03T10:00:00Z'));
  const store = await SQLiteStore.open(':memory:', clock);
  store.health = async () => { throw new Error('模拟数据库例外'); };
  const log = createLogger(dir, clock, 90);
  const server = createApplication({
    store, clock, instance: '体验', calendar: config, log,
    logError: (requestId, error) => log('error', { requestId, error: (error as Error).stack }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/health`);
    const requestId = response.headers.get('x-request-id');
    assert.ok(requestId);
    assert.equal(response.status, 500);
    assert.equal((await response.json()).error.details.requestId, requestId);
    const records = (await readFile(join(dir, 'logs/capboard-20270304.log'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.ok(records.some((record) => record.event === 'error' && record.requestId === requestId && /模拟数据库例外/.test(record.error)));
    assert.ok(records.some((record) => record.event === 'request' && record.requestId === requestId && record.status === 500));
  } finally {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
    store.close();
  }
});
