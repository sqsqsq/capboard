import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { pendingIntakes } from '../src/core/intake.ts';
import { replay } from '../src/data/replay.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import type { NewEntry } from '../src/data/store.ts';
import { createClock } from '../src/server/clock.ts';
import { buildView } from '../src/server/views.ts';
import { startAccounts } from './support/accounts.ts';
import { config } from './support/d1.ts';

// 本组只断言接口和推算；H-35～H-38 里 intake、intake-done、role-added 的通知表和已读由第 7 组（tasks 7.3）补进这几条测试

const names = (rows: { name: string }[]) => rows.map(({ name }) => name);
/** D1 管理员以外能办理入池的人（3 级以上、在册），测试组长改成 2 级以后；顺序同 5.27 节块头：先 3 级，再 4 级，同级按名单。 */
const secondTier = ['测试经理甲', 'SE 组长甲', '开发经理甲', '开发组长甲', '开发经理乙', '组长乙', '接入组长甲'];

test('F-54 / H-35 加入时选组', async (t) => {
  const { call, store, version } = await startAccounts(t, { empNos: { '开发 5': 'V105' } });
  const joined = await call('/join', ['V601', '新同事丙'], 'POST', { baseVersion: await version(), roles: ['开发'], pool: 'P-001' });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  const request = (await store.listEntries()).findLast(({ kind }) => kind === 'join.request')!;
  assert.deepEqual(request.payload.pool, [null, 'P-001'], 'join.request 记下选的池 id');
  for (const pool of ['P-003', 'P-999']) {
    const wrong = await call('/join', ['V602', '新同事甲'], 'POST', { baseVersion: await version(), roles: ['开发'], pool });
    assert.deepEqual([wrong.status, wrong.body.error.message], [422, '选的组不是现有的池，请重新选'], `${pool}：待确认池、没有的池都不行`);
  }
  const listed = await call('/join', 'V105', 'POST', { baseVersion: await version(), roles: ['测试'], pool: 'P-002' });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const role = (await store.listEntries()).findLast(({ kind }) => kind === 'join.request')!;
  assert.equal(Object.hasOwn(role.payload, 'pool'), false, '已在名单里的人申请角色，传了池也不用');
});

test('F-54 / H-35 三档办理人', async (t) => {
  const { call, version } = await startAccounts(t, { empNos: { 开发组长甲: 'V101', 开发经理乙: 'V102' } });
  const join = async (as: [string, string], roles: string[], pool?: string) => {
    const result = await call('/join', as, 'POST', { baseVersion: await version(), roles, ...(pool ? { pool } : {}) });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };
  await join(['V601', '新同事丙'], ['开发'], 'P-001');
  await join(['V612', '新同事戊'], ['开发']);
  await call('/session', ['V900', '管理员甲']);
  const levels = await call('/role-levels', 'V900', 'PUT', { baseVersion: await version(), roleLevels: { 测试组长: 2 }, reason: 'H-35' });
  assert.equal(levels.status, 200, JSON.stringify(levels.body));
  await join(['V611', '新同事丁'], ['测试'], 'P-002');

  const lead = (await call('/intake', 'V101')).body.intakes;
  assert.deepEqual(lead.map(({ person, pool, tier, eligible, mine }: any) => [person.id, pool?.name ?? null, tier, eligible, mine]), [
    ['V601', '开发甲组', 1, 8, true], ['V612', null, 2, 8, true], ['V611', '测试', 2, 8, true],
  ], '能办理的 8 人：管理员以外 7 人，加配置管理员');
  assert.deepEqual(lead[0].handlers, [{ id: '姓名:开发组长甲', name: '开发组长甲', level: 4 }], 'V601 只给开发甲组的组长');
  assert.deepEqual(names(lead[1].handlers), secondTier, 'V612 没选组：从第 2 档找，不含配置管理员');
  assert.deepEqual(names(lead[2].handlers), secondTier, 'V611：测试组长 2 级办理不了，从第 2 档找');
  const manager = (await call('/intake', 'V102')).body.intakes;
  assert.deepEqual(manager.map(({ mine }: any) => mine), [false, true, true]);

  // 4.4 新人首页用的 GET /session 的 intake
  const own = (await call('/session', 'V601')).body.intake;
  assert.deepEqual([own.pool, own.tier, names(own.handlers), own.eligible], [{ id: 'P-001', name: '开发甲组' }, 1, ['开发组长甲'], 8]);
  assert.match(own.since, /^2027-03-04T/);
  assert.equal((await call('/session', 'V612')).body.intake.tier, 2);
  assert.equal((await call('/session', 'V101')).body.intake, null, '不是待纳入的人没有这一项');
  const denied = await call('/intake', 'V601');
  assert.equal(denied.status, 403);
  assert.ok(denied.body.error.details.holders.length > 0, '403 带 holders');
});

test('F-54 / H-36 什么时候产生待纳入', async (t) => {
  const { call, version } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  const empNo = await call(`/pool/people/${encodeURIComponent('姓名:SE 2')}`, 'V900', 'PATCH', { baseVersion: await version(), empNo: 'V302' });
  assert.equal(empNo.status, 200, JSON.stringify(empNo.body));
  const join = async (as: string | [string, string], roles: string[]) => {
    const result = await call('/join', as, 'POST', { baseVersion: await version(), roles });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.id as string;
  };
  const decide = async (id: string, action: 'approve' | 'reject', extra = {}) => {
    const result = await call(`/join/${id}/${action}`, 'V900', 'POST', { baseVersion: await version(), ...extra });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };
  const intakes = async () => ((await call('/intake', 'V900')).body.intakes as any[]).map(({ person, seq }) => [person.id, seq]);
  // ① 开发马上生效、开发组长待批：提交时产生；批了以后还是那一条
  const first = await join(['V620', '新同事一'], ['开发', '开发组长']);
  const submitted = await intakes();
  assert.deepEqual(submitted.map(([id]) => id), ['V620']);
  await decide(first, 'approve');
  assert.deepEqual(await intakes(), submitted, '批了余下的角色，不产生第二条');
  // ② 只有待批的角色：批了、新建人员时产生
  const second = await join(['V621', '新同事二'], ['开发组长']);
  assert.deepEqual((await intakes()).map(([id]) => id), ['V620']);
  await decide(second, 'approve');
  assert.deepEqual((await intakes()).map(([id]) => id), ['V620', 'V621']);
  // ③ 名单里的 SE 2 自己加上测试：不产生（role-added 通知归第 7 组）
  await join('V302', ['测试']);
  // ④ 用名单里没工号的“开发 6”的名字申请，认成开发 6：不产生
  const fourth = await join(['V622', '开发 6'], ['开发']);
  await decide(fourth, 'approve', { resolution: { personId: '姓名:开发 6' } });
  // ⑤ 驳回：不产生
  const fifth = await join(['V623', '新同事五'], ['开发组长']);
  await decide(fifth, 'reject', { reason: '先不加' });
  assert.deepEqual((await intakes()).map(([id]) => id), ['V620', 'V621']);
});

test('F-54 / H-38 还没有能办理的人', async (t) => {
  const { call, version } = await startAccounts(t, { data: 'empty' });
  const join = async (as: [string, string]) => {
    const result = await call('/join', as, 'POST', { baseVersion: await version(), roles: ['开发'] });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };
  const own = async (empNo: string) => {
    const { tier, handlers, eligible, pool } = (await call('/session', empNo)).body.intake;
    return [pool, tier, names(handlers), eligible];
  };
  // ① 空库、没有池：只能“不知道”，没有能办理的人
  await join(['V601', '新同事丙']);
  assert.deepEqual(await own('V601'), [null, null, [], 0]);
  // ② 管理员甲第一次登录进了名单：第 3 档
  await call('/session', ['V900', '管理员甲']);
  assert.deepEqual(await own('V601'), [null, 3, ['管理员甲'], 1]);
  assert.deepEqual(((await call('/intake', 'V900')).body.intakes as any[]).map(({ person, mine }) => [person.id, mine]), [['V601', true]]);
  // ③ 再给一个人 3 级：按新权限重算，从第 2 档找到他；他自己的待纳入不因改角色结束，也不算他自己
  await join(['V602', '新同事甲']);
  const promoted = await call('/pool/people/V602', 'V900', 'PATCH', { baseVersion: await version(), roles: ['测试经理'] });
  assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
  assert.deepEqual(await own('V601'), [null, 2, ['新同事甲'], 2]);
  assert.deepEqual(await own('V602'), [null, 3, ['管理员甲'], 1]);
});

test('F-54 / H-38 ④ / O-16 1.0.0 自己加入还不占池的人，升级以后补出待纳入', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-intake-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'capboard.db');
  const clock = createClock('2027-03-04');
  const old = await SQLiteStore.open(path, clock);
  // 1.0.0 的 POST /join 写的两条：同一次写入，join.request 没有 pool
  const common = { at: '2027-03-01T09:12:00+08:00', by: '账号:V601', byName: '新同事丙', roles: [] as string[], level: 0 as const,
    client: 'web' as const, baseVersion: 0, reason: null };
  await old.appendEntries([
    { ...common, kind: 'join.request', target: { type: 'join', id: 'J-0001' },
      payload: { empNo: [null, 'V601'], name: [null, '新同事丙'], roles: [null, ['开发']], granted: [null, ['开发']], pending: [null, []] } },
    { ...common, kind: 'person.upsert', target: { type: 'person', id: 'V601' }, reason: '加入申请 J-0001 马上生效',
      payload: { id: [null, 'V601'], name: [null, '新同事丙'], empNo: [null, 'V601'], pct: [null, 100], roles: [null, ['开发']] } },
  ] satisfies NewEntry[]);
  old.close();
  const db = new DatabaseSync(path);
  try { db.exec("UPDATE schema_version SET version = 2, app_version = '1.0.0'"); } finally { db.close(); }
  const store = await SQLiteStore.open(path, clock);
  try {
    assert.ok(await store.upgradedAt(), '升级来的库');
    const entries = await store.listEntries();
    const [intake, ...rest] = pendingIntakes(buildView(replay(entries), config, '2027-03-04'), entries, { admins: ['V900'], approveFromLevel: 3 });
    assert.deepEqual([intake.person.id, intake.pool, intake.since, intake.tier, rest.length], ['V601', null, common.at, null, 0]);
    assert.deepEqual(await store.listNotifications('V601'), [], '补出待纳入不发通知');
  } finally { store.close(); }
});

test('F-54 / H-37 同时办理和保持不占池', async (t) => {
  const { call, version, store } = await startAccounts(t, { empNos: { 开发组长甲: 'V101', 开发经理乙: 'V102' } });
  for (const [as, pool] of [[['V601', '新同事丙'], 'P-001'], [['V612', '新同事戊'], undefined]] as const) {
    const result = await call('/join', [...as], 'POST', { baseVersion: await version(), roles: ['开发'], ...(pool ? { pool } : {}) });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  }
  // ① 开发组长甲打开纳入抽屉（记下数据版本号），开发经理乙先纳入
  const opened = await version();
  const first = await call('/pool/people/V601', 'V102', 'PATCH', { baseVersion: opened, poolId: 'P-001', pct: 100, joinDate: '2027-03-04' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const late = await call('/pool/people/V601', 'V101', 'PATCH', { baseVersion: opened, poolId: 'P-001', pct: 100, joinDate: '2027-03-04' });
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'VERSION_CONFLICT');
  const moved = late.body.error.details.conflicts.find(({ field }: { field: string }) => field === 'poolId');
  assert.deepEqual([moved.seq, moved.by, moved.byName, moved.kind, moved.before, moved.after], [opened + 1, '姓名:开发经理乙', '开发经理乙', 'person.upsert', null, 'P-001']);
  assert.match(moved.at, /^2027-03-04T/);
  assert.deepEqual(((await call('/intake', 'V101')).body.intakes as any[]).map(({ person }) => person.id), ['V612'], '纳入以后从各人那里消失');
  assert.equal((await call('/session', 'V601')).body.intake, null);
  // 已经纳入了的再“保持不占池”：409，conflicts 写谁、几点、怎么办的
  const again = await call('/intake/V601/keep', 'V101', 'POST', { baseVersion: await version() });
  assert.equal(again.status, 409);
  assert.deepEqual(again.body.error.details.conflicts.find(({ field }: { field: string }) => field === 'poolId')?.byName, '开发经理乙');
  // 改前改后取改动记录的重放（tasks 6.2）：所在池 空 → 开发甲组，每条带 kind
  const done = again.body.error.details.conflicts.find(({ field }: { field: string }) => field === 'poolId');
  assert.deepEqual([done.seq, done.kind, done.before, done.after, done.label], [opened + 1, 'person.upsert', null, 'P-001', '池']);
  assert.match(done.text, /开发甲组/);
  // ② 对 V612 保持不占池：写一条 intake.keep，待办结束，他照旧不占池
  const base = await version();
  const preview = await call('/intake/V612/keep?preview=true', 'V101', 'POST', { baseVersion: base });
  assert.deepEqual([preview.status, await version()], [200, base], '预览不写');
  const kept = await call('/intake/V612/keep', 'V101', 'POST', { baseVersion: base, reason: '先留着' });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  const entry = (await store.listEntries()).at(-1)!;
  assert.deepEqual([entry.kind, entry.target, entry.payload, entry.reason], ['intake.keep', { type: 'person', id: 'V612' }, { pool: null }, '先留着']);
  assert.deepEqual((await call('/intake', 'V101')).body.intakes, []);
  assert.equal((await call('/people', 'V101')).body.people.find(({ id }: { id: string }) => id === 'V612').poolId, undefined);
  const twice = await call('/intake/V612/keep', 'V102', 'POST', { baseVersion: base });
  assert.equal(twice.status, 409, '两人同时办理，后到的 409');
  assert.equal(twice.body.error.details.conflicts[0].kind, 'intake.keep');
  assert.equal((await call('/intake/姓名:开发 1/keep', 'V101', 'POST', { baseVersion: await version() })).status, 422, '不是自己加入的人');
  assert.equal((await call('/intake/V612/keep', 'V612', 'POST', { baseVersion: await version() })).status, 403, '要 3 级');
});
