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
import { dailyTasks } from '../src/server/daily-tasks.ts';
import { buildView, createViewReader } from '../src/server/views.ts';
import { leaderEmpNos, startAccounts } from './support/accounts.ts';
import { approveAfter, approveLead, chosenPool, poolPickHint, poolPicks } from '../src/web/accounts.ts';
import { intakeConflict, readinessView } from '../src/web/home-view.ts';
import { config } from './support/d1.ts';

// 第 4 组断言接口和推算；H-35～H-38 里 intake、intake-done、role-added 的通知表和已读是第 7 组（tasks 7.3）补的

const names = (rows: { name: string }[]) => rows.map(({ name }) => name);
/** 通知表里这一种、标题含 text 的每一条，带收件人姓名（收件人按名单找）。 */
async function received(store: SQLiteStore, people: { id: string; name: string }[], kind: string, text: string) {
  const rows = await Promise.all(people.map(async ({ id, name }) => (await store.listNotifications(id))
    .filter((row) => row.kind === kind && row.title.includes(text)).map((row) => ({ ...row, name }))));
  return rows.flat();
}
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
    assert.deepEqual([wrong.status, wrong.body.error.message], [422, '选的组不存在，请重新选'], `${pool}：待确认池、没有的池都不行`);
  }
  const listed = await call('/join', 'V105', 'POST', { baseVersion: await version(), roles: ['测试'], pool: 'P-002' });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const role = (await store.listEntries()).findLast(({ kind }) => kind === 'join.request')!;
  assert.equal(Object.hasOwn(role.payload, 'pool'), false, '已在名单里的人申请角色，传了池也不用');
});

test('F-54 / H-35 三档办理人', async (t) => {
  // 检视 R-13 改：统一账号模式下办理人要有工号，第 2 档的人都配上工号（原来只配了两人，没工号的也算进了第 2 档）
  const { call, version, store } = await startAccounts(t, { empNos: { ...leaderEmpNos, 开发组长甲: 'V101', 开发经理乙: 'V102' } });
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

  // 7.3 的通知（第 7 组补）：intake 只给找到的那一档
  const people = (await call('/people', 'V101')).body.people as { id: string; name: string }[];
  const got = async (text: string) => (await received(store, people, 'intake', text)).map(({ name }) => name).sort();
  assert.deepEqual(await got('新同事丙'), ['开发组长甲'], 'V601 只有开发组长甲收到');
  assert.deepEqual(await got('新同事戊'), [...secondTier, '测试组长甲'].sort(), 'V612：第 2 档（那时测试组长还是 3 级），不含配置管理员');
  assert.deepEqual(await got('新同事丁'), [...secondTier].sort(), 'V611：测试组长 2 级办理不了，第 2 档');
  const [chosen] = await received(store, people, 'intake', '新同事丙');
  assert.deepEqual([chosen.title, chosen.link], ['新同事丙新加入，等分到组（开发甲组）', '/#people/roster']);
  assert.match(chosen.body, /^他 \d\d:\d\d 自己加入，选了开发甲组。确认之前他不算进组里人手。$/);
  const [unknown] = await received(store, people, 'intake', '新同事戊');
  assert.deepEqual([unknown.title, unknown.body.includes('自己加入，没选组。')], ['新同事戊新加入，等分到组', true]);
  const [tested] = await received(store, people, 'intake', '新同事丁');
  assert.match(tested.body, /测试的组长现在不能办理分组，这一条给能办理的 7 个人。$/);

  const lead = (await call('/intake', 'V101')).body.intakes;
  assert.deepEqual(lead.map(({ person, pool, tier, eligible, mine }: any) => [person.id, pool?.name ?? null, tier, eligible, mine]), [
    ['V601', '开发甲组', 1, 8, true], ['V612', null, 2, 8, true], ['V611', '测试', 2, 8, true],
  ], '能办理的 8 人：管理员以外 7 人，加配置管理员');
  assert.deepEqual(lead.map(({ noPoolsThen }: any) => noPoolsThen), [false, false, false], 'D1 加入时已经有池：V612 选“不知道”也不是没有池可选');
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

test('F-54 / H-35 R-13 统一账号模式下没工号的不算办理人', async (t) => {
  // 从 1.0.0 升级来的库，D1 导入的人都没工号，登不上、收不到：只有开发经理乙配了工号
  const { call, version, store } = await startAccounts(t, { empNos: { 开发经理乙: 'V102' } });
  await call('/session', ['V900', '管理员甲']);
  const joined = await call('/join', ['V601', '新同事丙'], 'POST', { baseVersion: await version(), roles: ['开发'], pool: 'P-001' });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  // 开发甲组的组长开发组长甲没工号：第 1 档跳过；第 2 档只有开发经理乙；配置管理员算进能办理的人数
  const [intake] = (await call('/intake', 'V900')).body.intakes;
  assert.deepEqual([intake.tier, names(intake.handlers), intake.eligible], [2, ['开发经理乙'], 2]);
  const people = (await call('/people', 'V900')).body.people as { id: string; name: string }[];
  assert.deepEqual((await received(store, people, 'intake', '新同事丙')).map(({ name }) => name), ['开发经理乙']);
  // 谁都没工号：到第 3 档，配置管理员
  const bare = await startAccounts(t);
  await bare.call('/session', ['V900', '管理员甲']);
  assert.equal((await bare.call('/join', ['V601', '新同事丙'], 'POST', { baseVersion: await bare.version(), roles: ['开发'], pool: 'P-001' })).status, 200);
  const [only] = (await bare.call('/intake', 'V900')).body.intakes;
  assert.deepEqual([only.tier, names(only.handlers)], [3, ['管理员甲']]);
});

test('F-54 / H-36 什么时候产生待纳入', async (t) => {
  // 检视 R-13 改：办理人要有工号，D1 的组长、经理配上工号（不配的话第 2 档只剩新同事一，收件人不在下面的名单里）
  const { call, version, store } = await startAccounts(t, { empNos: { ...leaderEmpNos, 开发组长甲: 'V101', 开发经理乙: 'V102' } });
  await call('/session', ['V900', '管理员甲']);
  const people = (await call('/people', 'V900')).body.people as { id: string; name: string }[];
  const count = async (kind: string, text: string) => (await received(store, people, kind, text)).length;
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
  const sent = await count('intake', '新同事一');
  assert.ok(sent > 0, '提交时发 intake');
  await decide(first, 'approve');
  assert.deepEqual(await intakes(), submitted, '批了余下的角色，不产生第二条');
  assert.equal(await count('intake', '新同事一'), sent, '批了以后不再发');
  // ② 只有待批的角色：批了、新建人员时产生
  const second = await join(['V621', '新同事二'], ['开发组长']);
  assert.deepEqual((await intakes()).map(([id]) => id), ['V620']);
  assert.equal(await count('intake', '新同事二'), 0);
  await decide(second, 'approve');
  assert.deepEqual((await intakes()).map(([id]) => id), ['V620', 'V621']);
  assert.ok(await count('intake', '新同事二') > 0, '批了、新建人员时发');
  // ③ 名单里的 SE 2 自己加上测试：不产生，按 SE 2 现在的池（SE 组）找接收人，发 role-added（第 7 组补）
  await join('V302', ['测试']);
  const added = await received(store, people, 'role-added', 'SE 2');
  assert.deepEqual(added.map(({ name, title, body, link }) => [name, title, body, link]), [['SE 组长甲', 'SE 2 自己加上了测试角色',
    '测试是 2 级，提交就生效。他还在 SE 组，所在组、比例都没变，不用你办理。要调组，去名单编辑他。', '/#people/roster']]);
  // ④ 用名单里没工号的“开发 6”的名字申请，认成开发 6：不产生
  const fourth = await join(['V622', '开发 6'], ['开发']);
  await decide(fourth, 'approve', { resolution: { personId: '姓名:开发 6' } });
  // ⑤ 驳回：不产生
  const fifth = await join(['V623', '新同事五'], ['开发组长']);
  await decide(fifth, 'reject', { reason: '先不加' });
  assert.deepEqual((await intakes()).map(([id]) => id), ['V620', 'V621']);
  assert.deepEqual([await count('intake', '开发 6'), await count('intake', '新同事五'), await count('role-added', '开发 6')], [0, 0, 0]);
});

test('F-54 / H-38 还没有能办理的人', async (t) => {
  const { call, version, store } = await startAccounts(t, { data: 'empty' });
  const inbox = async (id: string) => (await store.listNotifications(id)).map(({ kind, title }) => [kind, title]);
  const join = async (as: [string, string]) => {
    const result = await call('/join', as, 'POST', { baseVersion: await version(), roles: ['开发'] });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };
  const own = async (empNo: string) => {
    const { tier, handlers, eligible, pool } = (await call('/session', empNo)).body.intake;
    return [pool, tier, names(handlers), eligible];
  };
  // 加入框“提交以后”用的预览 intake：找到的那一档（1.1.0 页面复查补）
  const peek = async (as: [string, string]) => {
    const { tier, handlers } = (await call('/join?preview=true', as, 'POST', { baseVersion: await version(), roles: ['开发'] })).body.intake;
    return [tier, names(handlers)];
  };
  assert.deepEqual(await peek(['V601', '新同事丙']), [null, []]);
  // ① 空库、没有池：只能“不知道”，没有能办理的人
  await join(['V601', '新同事丙']);
  assert.deepEqual(await own('V601'), [null, null, [], 0]);
  // ② 管理员甲第一次登录进了名单：第 3 档
  await call('/session', ['V900', '管理员甲']);
  assert.deepEqual(await own('V601'), [null, 3, ['管理员甲'], 1]);
  assert.deepEqual(((await call('/intake', 'V900')).body.intakes as any[]).map(({ person, mine, noPoolsThen }) => [person.id, mine, noPoolsThen]), [['V601', true, true]],
    '① 他加入那时一个池都没有：noPoolsThen（纳入抽屉写“那时还没有池可选”）');
  assert.deepEqual(await inbox('V900'), [], '① 没有能办理的人，不发；② 管理员登录以后也不补发');
  // ③ 再给一个人 3 级：按新权限重算，从第 2 档找到他；他自己的待纳入不因改角色结束，也不算他自己
  assert.deepEqual(await peek(['V602', '新同事甲']), [3, ['管理员甲']], '只有配置管理员能办理：第 3 档');
  await join(['V602', '新同事甲']);
  const promoted = await call('/pool/people/V602', 'V900', 'PATCH', { baseVersion: await version(), roles: ['测试经理'] });
  assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
  assert.deepEqual(await own('V601'), [null, 2, ['新同事甲'], 2]);
  assert.deepEqual(await own('V602'), [null, 3, ['管理员甲'], 1]);
  // ③ 重算办理人不补发：新同事甲收不到新同事丙的；管理员甲只收到新同事甲加入时那一条
  assert.deepEqual(await inbox('V602'), []);
  assert.deepEqual(await inbox('V900'), [['intake', '新同事甲新加入，等分到组']]);
});

test('F-54 / H-38 待纳入到期不在册，定时任务把 intake 标已读', async (t) => {
  const { call, version, store, notifier } = await startAccounts(t, { empNos: { 开发组长甲: 'V101' } });
  const joined = await call('/join', ['V601', '新同事丙'], 'POST', { baseVersion: await version(), roles: ['开发'], pool: 'P-001' });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  const unread = async () => (await store.listNotifications('姓名:开发组长甲')).filter(({ kind, readAt }) => kind === 'intake' && !readAt).length;
  assert.equal(await unread(), 1);
  // 离池日 3 月 5 日：到 3 月 8 日他不在册了，待纳入结束，中间没有写入
  await store.appendEntries([{ at: '2027-03-04T10:00:00+08:00', by: '姓名:开发经理乙', byName: '开发经理乙', roles: ['开发经理'], level: 4,
    client: 'web', baseVersion: await version(), kind: 'person.upsert', target: { type: 'person', id: 'V601' }, payload: { leaveDate: [null, '2027-03-05'] }, reason: null }]);
  const rules = { admins: ['V900'], approveFromLevel: 3 as const };
  const run = (day: string) => {
    const clock = createClock(day, () => new Date(`${day}T02:00:00Z`));
    return dailyTasks(clock, createViewReader(store, config, clock), notifier, () => {}, () => '', () => {}, rules, store)(true);
  };
  await run('2027-03-05');
  assert.equal(await unread(), 1, '3 月 5 日还在册，还等着纳入');
  await run('2027-03-08');
  assert.equal(await unread(), 0, '不在册了：所有收件人那条 intake 算已读（同 W-20）');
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
  // 测试缺口：纳入抽屉 409 的原文用接口真返回的 conflicts 拼（原型 v11-join.html 的 err）
  const pools = (await call('/pools', 'V101')).body.pools;
  assert.match(intakeConflict({ status: 409, details: late.body.error.details }, '新同事丙', pools, 100)!,
    /^没纳入上：你打开以后，开发经理乙 \d\d:\d\d 已经把新同事丙纳入了开发甲组（3 月 4 日起，可投入比例 100%）。这一条已经办完，从你的待办里去掉了。$/);
  assert.deepEqual(((await call('/intake', 'V101')).body.intakes as any[]).map(({ person }) => person.id), ['V612'], '纳入以后从各人那里消失');
  assert.equal((await call('/session', 'V601')).body.intake, null);
  // 7.3（第 7 组补）：V601 收到 intake-done；所有收件人那条 intake 算已读，V612 的还没读
  assert.deepEqual((await store.listNotifications('V601')).map(({ kind, title, body, link }) => [kind, title, body, link]),
    [['intake-done', '你已分到开发甲组', '3 月 4 日起，可投入比例 100%。', '/#']]);
  const people = (await call('/people', 'V101')).body.people as { id: string; name: string }[];
  assert.deepEqual((await received(store, people, 'intake', '新同事丙')).map(({ name, readAt }) => [name, !!readAt]), [['开发组长甲', true]]);
  const waiting = await received(store, people, 'intake', '新同事戊');
  assert.ok(waiting.length > 1 && waiting.every(({ readAt }) => !readAt));
  // 已经纳入了的再“保持不占池”：409，conflicts 写谁、几点、怎么办的
  const again = await call('/intake/V601/keep', 'V101', 'POST', { baseVersion: await version() });
  assert.equal(again.status, 409);
  assert.deepEqual(again.body.error.details.conflicts.find(({ field }: { field: string }) => field === 'poolId')?.byName, '开发经理乙');
  // 改前改后取改动记录的重放（tasks 6.2）：所在池 空 → 开发甲组，每条带 kind
  const done = again.body.error.details.conflicts.find(({ field }: { field: string }) => field === 'poolId');
  assert.deepEqual([done.seq, done.kind, done.before, done.after, done.label], [opened + 1, 'person.upsert', null, 'P-001', '组']);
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
  // 保持不占池不通知本人；V612 的 intake 在所有收件人那里算已读
  assert.deepEqual(await store.listNotifications('V612'), []);
  assert.ok((await received(store, people, 'intake', '新同事戊')).every(({ readAt }) => !!readAt));
  const twice = await call('/intake/V612/keep', 'V102', 'POST', { baseVersion: base });
  assert.equal(twice.status, 409, '两人同时办理，后到的 409');
  assert.equal(twice.body.error.details.conflicts[0].kind, 'intake.keep');
  assert.equal((await call('/intake/姓名:开发 1/keep', 'V101', 'POST', { baseVersion: await version() })).status, 422, '不是自己加入的人');
  assert.equal((await call('/intake/V612/keep', 'V612', 'POST', { baseVersion: await version() })).status, 403, '要 3 级');
});

test('F-54 / H-37 / Codex-3 申请人不能办自己的待纳入', async (t) => {
  const { call, version } = await startAccounts(t, { empNos: { ...leaderEmpNos, 开发组长甲: 'V101', 开发经理乙: 'V102' } });
  // Codex 报告第 3 项的复现：V620 申请开发组长（4 级，要批）并选开发甲组，管理员批准，只有这一条待纳入
  const joined = await call('/join', ['V620', '新同事一'], 'POST', { baseVersion: await version(), roles: ['开发组长'], pool: 'P-001' });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  await call('/session', ['V900', '管理员甲']);
  const approved = await call(`/join/${joined.body.id}/approve`, 'V900', 'POST', { baseVersion: await version() });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const pending = async () => ((await call('/intake', 'V900')).body.intakes as any[]).map(({ person }) => person.id);
  assert.deepEqual(await pending(), ['V620']);

  // 准备清单：他自己那一条不出“纳入”，写找谁
  const [pools, people] = await Promise.all([call('/pools', 'V620'), call('/people', 'V620')]);
  const ready = readinessView((await call('/readiness', 'V620')).body, { primary: true, pools: pools.body.pools, roster: people.body.people, me: 'V620' })!;
  const item = ready.groups.flatMap((group) => group.items).find((row) => row.key === 'intake')!;
  assert.deepEqual(item.actions, [], '不出“纳入”');
  // 本人看自己那一条整句用“你”（f25eaa1 架构师定；原来断言前半句写“新同事一……（他自己选的）”）
  assert.equal(item.text, '你等着分到开发甲组（你自己选的）。你还没分到组，要别人办理，可以找 开发组长甲。');

  // 服务端：保持不占池、纳入（预览也算）、人员编辑里给自己改所在池，都是 403，带能办理的人
  const refused = async (path: string, method: string, body: Record<string, unknown>) => {
    const result = await call(path, 'V620', method, { baseVersion: await version(), ...body });
    assert.equal(result.status, 403, `${path} ${JSON.stringify(result.body)}`);
    assert.equal(result.body.error.message, '你还没分到组，要别人办理，可以找 开发组长甲。');
    assert.deepEqual(names(result.body.error.details.holders), ['开发组长甲']);
  };
  await refused('/intake/V620/keep', 'POST', {});
  await refused('/intake/V620/keep?preview=true', 'POST', {});
  await refused('/pool/people/V620', 'PATCH', { poolId: 'P-001', pct: 100, joinDate: '2027-03-04' });
  await refused('/pool/people/V620?preview=true', 'PATCH', { poolId: 'P-001', pct: 100 });
  await refused('/pool/people/V620', 'PATCH', { poolId: 'P-002' });
  assert.deepEqual(await pending(), ['V620'], '待纳入还在');

  // 只限制办自己的待纳入：本人改比例照旧，待纳入也不因此结束
  const pct = await call('/pool/people/V620', 'V620', 'PATCH', { baseVersion: await version(), pct: 80 });
  assert.equal(pct.status, 200, JSON.stringify(pct.body));
  assert.deepEqual(await pending(), ['V620']);

  // 别人哪怕不是首档办理人（开发经理乙在第 2 档）也照样能办
  const other = await call('/intake', 'V102');
  assert.deepEqual(other.body.intakes.map(({ mine }: any) => mine), [false]);
  const preview = await call('/intake/V620/keep?preview=true', 'V102', 'POST', { baseVersion: await version() });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const done = await call('/pool/people/V620', 'V102', 'PATCH', { baseVersion: await version(), poolId: 'P-001', pct: 100 });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(await pending(), []);
});

test('F-54 / H-37 / Codex-3 本人看自己的待纳入整句用“你”，别人看照旧', async (t) => {
  const { call, version } = await startAccounts(t, { empNos: { ...leaderEmpNos, 开发组长甲: 'V101', 开发经理乙: 'V102' } });
  const joined = await call('/join', ['V620', '新同事一'], 'POST', { baseVersion: await version(), roles: ['开发组长'], pool: 'P-001' });
  await call('/session', ['V900', '管理员甲']);
  await call(`/join/${joined.body.id}/approve`, 'V900', 'POST', { baseVersion: await version() });
  const text = async (me: string, strip = false) => {
    const [pools, people, data] = await Promise.all([call('/pools', me), call('/people', me), call('/readiness', me)]);
    // 一个能办理的人都没有的情形：把这一条的办理人清掉（接口给的现状一句不看办理人）
    if (strip) for (const row of data.body.items.find((one: any) => one.key === 'intake').intakes) row.handlers = [];
    const ready = readinessView(data.body, { primary: true, pools: pools.body.pools, roster: people.body.people, me })!;
    return ready.groups.flatMap((group) => group.items).find((row) => row.key === 'intake')!.text;
  };
  assert.equal(await text('V620'), '你等着分到开发甲组（你自己选的）。你还没分到组，要别人办理，可以找 开发组长甲。');
  assert.equal(await text('V620', true), '你等着分到开发甲组（你自己选的）。你还没分到组，要别人办理；还没有能办理的人，管理员登录以后会看到。');
  // 别人看：照旧写名字和“他自己选的”
  assert.match(await text('V102'), /^新同事一等着分到开发甲组（他自己选的）。/);
});

test('F-54 / H-37 / Codex-3 选了“不知道”的本人看自己的待纳入写“你自己加入了”', async (t) => {
  const { call, version } = await startAccounts(t, { empNos: { ...leaderEmpNos, 开发组长甲: 'V101', 开发经理乙: 'V102' } });
  const joined = await call('/join', ['V621', '新同事二'], 'POST', { baseVersion: await version(), roles: ['开发组长'] });
  await call('/session', ['V900', '管理员甲']);
  await call(`/join/${joined.body.id}/approve`, 'V900', 'POST', { baseVersion: await version() });
  const line = async (me: string) => (await call('/readiness', me)).body.items.find((one: any) => one.key === 'intake').text as string;
  assert.match(await line('V621'), /^你自己加入了，等着分组。/);
  // 别人看照旧写名字
  assert.match(await line('V900'), /^新同事二自己加入了，等着分组。/);
});

test('F-54 / H-35 加入框“我在哪个组”，审批抽屉“他选的组”“批了以后”（5.25 节）', async (t) => {
  // 检视 R-13 改：办理人要有工号，D1 的组长、经理配上工号
  const { call, version } = await startAccounts(t, { empNos: { ...leaderEmpNos, 开发组长甲: 'V101', 开发经理乙: 'V102' } });
  // 加入框：现有的池一个一个列，待确认池不列，最后“不知道”
  const pools = (await call('/pools', ['V601', '新同事丙'])).body.pools;
  const picks = poolPicks(pools);
  assert.deepEqual(picks.map(({ name }) => name), ['开发甲组', '测试', 'SE 组', '云组', '接入组', '测试二组', '不知道']);
  assert.ok(!picks.some(({ name }) => /待确认/.test(name)));
  assert.equal(poolPickHint, '由能办理的人把你纳入这个组。可投入比例、从哪天起算由他定，默认 100%、他办理那天起。');
  const pick = picks.find(({ name }) => name === '开发甲组')!;
  const join = async (as: [string, string], roles: string[], pool?: string) => {
    const result = await call('/join', as, 'POST', { baseVersion: await version(), roles, ...pool ? { pool } : {} });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };
  await join(['V630', '新同事甲'], ['开发组长'], pick.id);
  await join(['V631', '新同事乙'], ['开发组长']);
  await join(['V632', '新同事丁'], ['开发', '开发组长']);
  const rows = (await call('/join', 'V900')).body.requests as any[];
  const row = (name: string) => rows.find((one) => one.name === name);
  const after = async (name: string) => {
    const preview = await call(`/join/${row(name).id}/approve?preview=true`, 'V900', 'POST', { baseVersion: await version() });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    return approveAfter(row(name), preview.body, pools);
  };
  assert.equal(approveLead, '批是整条批；要少给，驳回让他重新申请。');
  assert.deepEqual([chosenPool(row('新同事甲'), pools), chosenPool(row('新同事乙'), pools)], ['开发甲组', '不知道']);
  assert.equal((await after('新同事甲'))[0], '产生一条待纳入。他选了开发甲组：首页和通知给开发组长甲。');
  assert.match((await after('新同事乙'))[0], /^产生一条待纳入。他选了“不知道”：名单里能办理入池的人都看得到；首页和通知给管理员以外能办理的 \d+ 个人（.+ 等）。$/);
  assert.equal((await after('新同事丁'))[0], '不再产生待纳入：他加入时开发就生效了，那时已有一条。批了以后还是那一条。');
});
