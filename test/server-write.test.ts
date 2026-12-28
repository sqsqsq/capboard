import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act as plan } from '../src/plan/act.ts';
import { within } from '../src/plan/ctx.ts';
import { def } from '../src/plan/registry.ts';
import type { Group } from '../src/plan/types.ts';
import { VERSION } from '../src/version.ts';
import { board } from './support/keep.ts';
import { startServer } from './support/server.ts';

test('X-01 A19 登录、办一件事、重启后还在；另一个人用旧版本改同一条得到 409', async (t) => {
  const s = await startServer(t);
  const login = await s.call('/login', undefined, { id: 'pm1' });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie')!, /^capboard_user_\d+=pm1; Path=\/; HttpOnly; SameSite=Lax$/);
  const before = await s.state('pm1');
  assert.equal(before.me, 'pm1');
  const id = 'D11';
  const edit = (desc: string) => ({ demandId: id, name: before.state.demands[id].name, desc });
  const saved = await s.done('demand.edit', edit('第一次改'), 'pm1', before.version);
  assert.equal(saved.version, before.version + 1);
  await s.restart();
  const after = await s.state('pm1');
  assert.equal(after.version, saved.version);
  assert.equal(after.state.demands[id].desc, '第一次改');
  const late = await s.act('demand.edit', edit('第二次改'), 'dma', before.version);
  assert.equal(late.status, 409, JSON.stringify(late.body));
  assert.equal(late.body.error.code, 'VERSION_CONFLICT');
  const [conflict] = late.body.error.details.conflicts;
  assert.equal(conflict.byName, '产品甲');
  assert.deepEqual(conflict, {
    seq: saved.version, at: conflict.at, by: 'pm1', byName: '产品甲', title: conflict.title,
    lines: [{ name: `需求：${before.state.demands[id].name}`, label: '说明', before: before.state.demands[id].desc || '空', after: '第一次改' }]
  });
  // 网页套增量时一起拿到是谁做了什么
  const { acts } = (await s.call(`/state?since=${before.version}`, 'dma')).body;
  assert.deepEqual(acts, [{ seq: saved.version, at: conflict.at, by: 'pm1', byName: '产品甲', title: conflict.title }]);
  assert.equal((await s.state('pm1')).state.demands[id].desc, '第一次改');
});

test('R-09 保存时带的编号：本人在改动记录里凭它认出是哪一次，重启以后也在；别人看不到，内容不对的不收', async (t) => {
  const s = await startServer(t);
  const { version, state } = await s.state('pm1');
  const save = (desc: string, saveId: unknown, baseVersion = version) =>
    s.call('/act/demand.edit', 'pm1', { baseVersion, saveId, payload: { demandId: 'D11', name: state.demands.D11.name, desc } });
  for (const bad of [7, 'x'.repeat(41)]) assert.equal((await save('不收', bad)).status, 400);
  assert.equal((await save('第一台设备', 'one')).status, 200);
  assert.equal((await save('第二台设备', undefined, version + 1)).status, 200);
  const ids = async (who: string) => (await s.call('/audit?by=pm1', who)).body.rows.map((row: { saveId?: string }) => row.saveId);
  assert.deepEqual(await ids('pm1'), [undefined, 'one']);
  await s.restart();
  assert.deepEqual([await ids('pm1'), await ids('adm')], [[undefined, 'one'], [undefined, undefined]]);
  assert.doesNotMatch(JSON.stringify((await s.call(`/state?since=${version}`, 'adm')).body), /saveId/);
});

test('R-24 还在存的时候连接断了：本人查自己的操作，等存完再答，不会说没存上；别人的查询不用等', async (t) => {
  const s = await startServer(t);
  const { version, state } = await s.state('pm1');
  let release = () => {}, begin = () => {};
  const held = new Promise<void>((go) => { release = go; }), started = new Promise<void>((go) => { begin = go; });
  const commit = s.store.commit.bind(s.store);
  s.store.commit = async (...args) => {
    begin();
    await held;
    return commit(...args);
  };
  const payload = { demandId: 'D11', name: state.demands.D11.name, desc: '存得慢' };
  const saving = s.call('/act/demand.edit', 'pm1', { baseVersion: version, saveId: 'slow', payload });
  await started;
  const rows = async (who: string) => (await s.call('/audit?by=pm1', who)).body.rows;
  let answered = false;
  const mine = rows('pm1').finally(() => { answered = true; });
  // 别人查的先答完，这时本人的还在等
  const others = await rows('adm');
  assert.deepEqual([others.length, answered], [0, false]);
  release();
  assert.equal((await mine)[0].saveId, 'slow');
  assert.equal((await saving).status, 200);
});

test('A-06 X-01 两个人同时存同一条：只成一个，另一个 409，写清谁改了什么；改不同的都成', async (t) => {
  const s = await startServer(t);
  const { version, state } = await s.state('pm1');
  const name = state.demands.D11.name;
  const both = await Promise.all([
    s.act('demand.edit', { demandId: 'D11', name, desc: '甲写的' }, 'pm1', version),
    s.act('demand.edit', { demandId: 'D11', name, desc: '乙写的' }, 'dma', version),
    s.act('group.edit', { groupId: 'gcl', name: '客户端一组', kind: '开发', mode: '名单', headcount: 0, leadId: 'dla' }, 'adm', version),
  ]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 200, 409]);
  const lost = both.find(({ status }) => status === 409)!;
  assert.equal(lost.body.error.details.conflicts.length, 1);
  assert.match(lost.body.error.message, /改过同一项内容/);
  const after = await s.state('pm1');
  assert.equal(after.version, version + 2);
  assert.equal(after.state.groups.gcl.name, '客户端一组');
});

test('16.17 规则自己出错：说服务端出错、没有保存，给请求编号，日志里有出处；不说成是填得不对', async (t) => {
  def('test.broken', { name: '坏的操作', need: 1, run: () => { throw new Error('算到一半坏了'); } });
  const s = await startServer(t);
  for (const preview of [true, false]) {
    const { status, body, headers } = await s.act('test.broken', {}, 'adm', undefined, preview);
    const requestId = headers.get('x-request-id');
    assert.deepEqual([status, body.error.message], [500, `服务端出现异常，未保存，请提供请求编号 ${requestId}`]);
    assert.doesNotMatch(JSON.stringify(body), /算到一半/);
    const { details } = s.records.find((one) => one.event === 'error' && one.details.requestId === requestId)!;
    assert.match(String(details.error), /算到一半坏了[\s\S]*\n\s+at /);
  }
  assert.equal(await s.store.currentVersion(), 1);
});

test('A-06 版本号比库里的还新、早于起点：请刷新，不当成没有冲突', async (t) => {
  const s = await startServer(t);
  for (const baseVersion of [99, 0]) {
    const { status, body } = await s.act('demand.edit', { demandId: 'D11', name: '改名' }, 'pm1', baseVersion);
    assert.deepEqual([status, body.error.message], [409, '数据已整体更新，请刷新页面后再试']);
  }
  const missing = await s.call('/act/demand.edit', 'pm1', { payload: { demandId: 'D11' } });
  assert.deepEqual([missing.status, missing.body.error.message], [400, '缺少 baseVersion']);
});

test('A-06 新提的需求只是接在后面，不和别人刚排的顺序打架；两个人都排了才拦', async (t) => {
  const s = await startServer(t);
  const { version, state } = await s.state('dma');
  const moved = [...state.order.slice(1), state.order[0]];
  await s.done('plan.order', { order: moved }, 'dma', version);
  await s.done('demand.create', { name: '新提的', kind: '需求' }, 'pm1', version);
  const { order } = (await s.state('pm1')).state;
  assert.deepEqual(order.slice(0, -1), moved);
  const late = await s.act('plan.order', { order: [order.at(-1), ...order.slice(0, -1)] }, 'dmb', version);
  assert.equal(late.status, 409, JSON.stringify(late.body));
});

test('F-58 H-39 预览不落库、不发通知；没填原因的看得到要填什么', async (t) => {
  const s = await startServer(t);
  const before = await s.store.currentVersion();
  const payload = { demandId: 'D11', name: '多语言适配', desc: '先看看' };
  const seen = await s.act('demand.edit', payload, 'pm1', undefined, true);
  assert.equal(seen.status, 200);
  assert.deepEqual(seen.body.changes, [{ key: 'demands/D11', field: 'desc', before: '', after: '先看看' }]);
  const reason = await s.act('level.set', { levels: { 产品: 2 } }, 'adm', undefined, true);
  assert.equal(reason.status, 200);
  assert.equal(reason.body.needReason, '请填写调整原因');
  assert.ok(reason.body.receipt.changes.includes('产品：1 级 → 2 级'));
  assert.equal((await s.act('level.set', { levels: { 产品: 2 } }, 'adm')).status, 422);
  assert.equal(await s.store.currentVersion(), before);
  // 存成一样的：不留空记录
  await s.done('demand.edit', { demandId: 'D11', name: '多语言适配', desc: '' }, 'pm1');
  assert.equal(await s.store.currentVersion(), before);
});

test('H-02 A-01 A-02 A-15 A-23 没选身份、等级不够：都写清要几级、现在几级、找谁', async (t) => {
  const s = await startServer(t);
  const nobody = await s.act('demand.edit', { demandId: 'D11', name: '改' });
  assert.deepEqual([nobody.status, nobody.body.error.message], [401, '尚未选择身份']);
  const low = await s.act('level.set', { levels: { 产品: 5 }, reason: '试试' }, 'pm1');
  assert.equal(low.status, 403);
  assert.match(low.body.error.message, /需 5 级权限.*当前身份为 1 级.*名单里有管理员甲/);
  assert.deepEqual([low.body.error.details.need, low.body.error.details.have, low.body.error.details.holders[0].name], [5, 1, '管理员甲']);
  // 能找谁：正好够的排前面，已经离开的不算，人多了只写头三个
  await s.done('person.edit', { personId: 'dla', leaveOn: '2027-03-03', reason: '补记' }, 'adm');
  const four = (await s.act('train.add', { name: '新火车' }, 'pm1')).body.error;
  const levels: number[] = four.details.holders.map(({ level }: { level: number }) => level);
  assert.deepEqual(levels, levels.toSorted());
  assert.equal(levels[0], 4);
  assert.match(four.message, /名单里有开发组长乙、开发组长丙、.{2,8}等 7 人/);
  // 别人的火车
  const other = await s.act('shift.add', { trainId: 'tc', no: '加一班', release: '2027-08-05' }, 'dma');
  assert.equal(other.status, 403, JSON.stringify(other.body));
  assert.equal((await s.state('pm1')).version, 2);
});

test('A-19 等级表改了马上按新的算；至少留一个 5 级、一个 4 级', async (t) => {
  const s = await startServer(t);
  await s.done('level.set', { levels: { 产品: 5 }, reason: '试用' }, 'adm');
  assert.equal((await s.call('/session', 'pm1')).body.level, 5);
  await s.done('level.set', { levels: { 产品: 1 }, reason: '改回来' }, 'pm1');
  const { body } = await s.act('level.set', { levels: { 管理员: 4 }, reason: '试试' }, 'adm');
  assert.match(JSON.stringify(body), /没有 5 级的人员/);
});

test('X-01 伪造的内容：写入人、等级、编号从请求里来的一律不认，内置的名字、太深、太大的不往里走', async (t) => {
  const s = await startServer(t);
  const { version } = await s.state('pm1');
  await s.done('demand.create', { name: '夹带私货', kind: '需求', by: 'dma', me: 'adm', level: 5, empNo: 'V900' }, 'pm1');
  const [entry] = (await s.store.listEntries({ afterSeq: version }));
  assert.deepEqual([entry.by, entry.byName, entry.level], ['pm1', '产品甲', 1]);
  const bad: [unknown, number, RegExp][] = [
    ['{"baseVersion":1,"payload":{"__proto__":{"level":5}}}', 400, /不能用的名字/],
    [{ baseVersion: 1, payload: { demandId: 'constructor', name: 'x' } }, 400, /不能用的名字/],
    [{ baseVersion: 1, payload: [] }, 400, /payload/],
    [{ baseVersion: '一', payload: {} }, 400, /baseVersion/],
    [{ baseVersion: -1, payload: {} }, 400, /baseVersion/],
    [`{"baseVersion":1,"payload":${'{"a":'.repeat(20)}1${'}'.repeat(20)}}`, 400, /层数太深/],
    [{ baseVersion: 1, payload: { name: 'x'.repeat(20_001) } }, 400, /最多 20000 个字/],
    ['{"baseVersion":1', 400, /不是有效的 JSON/],
    [JSON.stringify({ baseVersion: 1, payload: { name: 'x'.repeat(1024 * 1024) } }), 413, /内容过大，未保存/],
  ];
  for (const [body, status, text] of bad) {
    const answer = await s.call('/act/demand.edit', 'pm1', body);
    assert.equal(answer.status, status, JSON.stringify(body).slice(0, 80));
    assert.match(answer.body.error.message, text);
  }
  const form = await s.call('/act/demand.edit', 'pm1', '{}', { headers: { 'Content-Type': 'text/plain' } });
  assert.deepEqual([form.status, form.body.error.message], [400, '请用 application/json 提交']);
});

test('X-01 只能由服务端发起的、没有的操作：从接口叫不动', async (t) => {
  const s = await startServer(t);
  for (const type of ['apply.submit', 'apply.withdraw', 'apply.enroll', 'day.tick', 'toString', '__proto__', 'no.such']) {
    const { status } = await s.act(type, { empNo: 'V900', name: '冒名', roles: ['开发'], approveFrom: 6 }, 'adm');
    assert.equal(status, 404, type);
  }
  assert.equal(await s.store.currentVersion(), 1);
});

test('H-08 A-20 选人登录：名单里没有的、停用了的选不了；Cookie 失效就是没选过', async (t) => {
  const s = await startServer(t, { prepare: (state) => { state.people.dev2.active = false; } });
  const { body } = await s.call('/session');
  assert.deepEqual([body.me, body.level, body.loginMode], [null, 0, { kind: 'pick-person' }]);
  assert.ok(body.people.some((one: any) => one.id === 'dev1' && one.group === '客户端组'));
  assert.ok(!body.people.some((one: any) => one.id === 'dev2'));
  for (const id of ['dev2', 'nobody']) assert.equal((await s.call('/login', undefined, { id })).status, 404);
  assert.equal((await s.call('/session', 'dev2')).body.me, null);
  // 命令行按姓名
  assert.equal((await s.call('/login', undefined, { user: '产品甲' })).body.me, 'pm1');
  assert.equal(
    (await s.call('/session', undefined, undefined, { headers: { 'X-Capboard-User': encodeURIComponent('产品甲') } })).body.me, 'pm1'
  );
});

test('6.1 F-55 没有的地址 404；1.x 的接口说清已升级，旧命令行还能问版本', async (t) => {
  const s = await startServer(t);
  assert.deepEqual(
    [(await s.call('/nothing')).status, (await s.call('/api/v9/state')).status, (await s.call('/act')).status],
    [404, 404, 404]
  );
  const old = await s.call('/api/v1/items', 'pm1');
  assert.deepEqual([old.status, old.body.error.code], [410, 'UPGRADED']);
  assert.equal((await s.call('/api/v1/version')).body.version, VERSION);
  assert.equal((await s.call('/api/v1/health')).status, 200);
  const health = await s.call('/health');
  assert.deepEqual([health.body.schemaVersion, health.body.writable], [4, true]);
  assert.match(health.headers.get('x-request-id')!, /^[0-9a-f-]{36}$/);
});

test('16.5 服务端错误给请求编号，日志里查得到', async (t) => {
  const s = await startServer(t);
  t.mock.method(s.store, 'listNotifications', async () => { throw new Error('磁盘坏了'); });
  const { status, body, headers } = await s.call('/notices', 'pm1');
  assert.equal(status, 500);
  assert.equal(body.error.details.requestId, headers.get('x-request-id'));
  assert.ok(!JSON.stringify(body).includes('磁盘坏了'));
  const [line] = s.records.filter(({ event }) => event === 'error');
  assert.equal(line.details.requestId, body.error.details.requestId);
  assert.match(line.details.error, /磁盘坏了/);
});

test('A-11 A-15 别人负责的任务：同级改不了，写清负责人是谁、谁能代办；本人和 3 级以上能改', async (t) => {
  const s = await startServer(t);
  const left = (who: string, value: number) => s.act('task.left', { taskId: 'K102', left: value }, who);
  const { status, body } = await left('dev6', 1);
  assert.equal(status, 403);
  assert.match(body.error.message, /^进度由负责人开发 1 更新。.*当前身份为 2 级（开发）。名单里有 SE 组长甲/);
  assert.deepEqual([body.error.details.need, body.error.details.have], [3, 2]);
  assert.equal((await left('dev1', 4)).status, 200);
  assert.equal((await left('dla', 3)).status, 200);
  assert.equal((await s.state('pm1')).state.tasks.K102.left, 3);
});

test('A-09 A-10 开始日、完成日晚于今天：拦住，什么都不改', async (t) => {
  const s = await startServer(t);
  for (const [type, taskId] of [['task.start', 'K902'], ['task.finish', 'K102']]) {
    const { status, body } = await s.act(type, { taskId, on: '2027-03-05' }, 'adm');
    assert.deepEqual([type, status, body.error.message], [type, 422, '日期不能晚于今日']);
  }
  assert.equal(await s.store.currentVersion(), 1);
});

test('A-16 H-03 改等级表：先看到谁的等级会变，改了马上按新的拦', async (t) => {
  const s = await startServer(t);
  const holiday = { date: '2027-04-10', work: true, name: '调休' };
  assert.equal((await s.act('calendar.set', holiday, 'dla', undefined, true)).status, 200);
  const change = { levels: { 开发组长: 3 }, reason: '分工调整' };
  const { body } = await s.act('level.set', change, 'adm', undefined, true);
  assert.deepEqual(body.receipt.changes, ['开发组长：4 级 → 3 级', '3 人的权限等级有变化']);
  // 逐个的清单由页面按预览里的 moved 列，提醒里不再说一遍
  const { state } = await s.state('adm');
  const seen = within({ state, me: state.people.adm }, () => plan.preview('level.set', change)) as { moved?: object[] };
  assert.deepEqual(seen.moved, ['a', 'b', 'c'].map((key, index) => ({ id: `dl${key}`, name: `开发组长${'甲乙丙'[index]}`, from: 4, to: 3 })));
  assert.deepEqual(body.warnings, []);
  assert.deepEqual(body.notices.map((one: { to: string }) => one.to), ['dla', 'dlb', 'dlc']);
  await s.done('level.set', change, 'adm');
  const late = await s.act('calendar.set', holiday, 'dla');
  assert.equal(late.status, 403);
  assert.match(late.body.error.message, /^需 4 级权限（开发经理、管理员），当前身份为 3 级（开发组长）/);
});

test('F-55 R-23 改等级表：组长因此不到 3 级的，预览写清不能再做什么、可以找谁；回执按角色的固定顺序', async (t) => {
  const s = await startServer(t);
  const change = { levels: { 开发组长: 3, 测试组长: 2 }, reason: '分工调整' };
  const { body } = await s.act('level.set', change, 'adm', undefined, true);
  const { state } = await s.state('adm');
  const led = Object.values<Group>(state.groups).filter(({ leadId }) => leadId === 'tl').map(({ name }) => name).join('、');
  assert.ok(
    body.warnings.includes(`测试组长甲仍是${led}的组长，但不能再接单、分配人员和换人，可由测试经理甲处理`),
    JSON.stringify(body.warnings)
  );
  assert.ok(!body.warnings.some((line: string) => /开发组长.*仍是/.test(line)), '还有 3 级的照样能办');
  assert.deepEqual(body.receipt.changes.slice(0, 2), ['测试组长：3 级 → 2 级', '开发组长：4 级 → 3 级']);
  await s.done('level.set', change, 'adm');
  const { type, payload } = { type: 'task.swap', payload: { taskId: Object.keys(state.tasks)[0] } };
  assert.equal((await s.act(type, payload, 'tl')).status, 403);
});

test('H-50 A-07 改动记录：谁、几级、改前改后、原因；重排每条需求一行，删掉的写原来是什么', async (t) => {
  const s = await startServer(t);
  await s.done('task.ratio', { taskId: 'K104', ratio: 100, reason: '赶接口' }, 'dla');
  const { order, demands } = (await s.state('adm')).state;
  await s.done('plan.order', { order: [order[2], order[0], order[1], ...order.slice(3)] }, 'dm');
  await s.done('leave.remove', { personId: 'dev8', leaveId: 'lv1' }, 'dla');
  await s.done('need.remove', { needId: 'N4', reason: '不用了' }, 'adm');
  const { rows: [need, ...rows] } = (await s.call('/audit', 'adm')).body;
  assert.deepEqual(rows.map((row: { byName: string; level: number; reason: string | null }) => [row.byName, row.level, row.reason]), [
    ['开发组长甲', 4, null],
    ['开发经理丁', 4, null],
    ['开发组长甲', 4, '赶接口']
  ]);
  const [leave, moved, ratio] = rows.map(
    (row: { changes: { label: string; before: string; after: string; name: string }[] }) => row.changes
  );
  assert.deepEqual([leave[0].label, leave[0].before, leave[0].after], ['请假', '3 月 18～19 日（年假）', '空']);
  const change = ratio.find((one: { label: string }) => one.label === '每天投入');
  assert.deepEqual([change.before, change.after], ['50%', '100%']);
  for (const id of order.slice(0, 3))
    assert.ok(moved.some((one: { name: string }) => one.name.includes(demands[id].name)), demands[id].name);
  assert.equal(moved.length, 3, '没动的不列');
  assert.deepEqual([moved[1].label, moved[1].before, moved[1].after], ['优先顺序', '第 1', '第 2']);
  assert.equal(need.changes[0].label, '删除');
  assert.ok(
    need.changes.length > 1 && need.changes.slice(1).every((one: { before: string; after: string }) => one.before && one.after === '空'),
    JSON.stringify(need.changes)
  );
});

test('改动记录展开以后用页面上的词：状态、组长的答复、班次全名，同名的任务带上阶段', async (t) => {
  const b = await board(t), { contentId } = b.state.targets.T113;
  const rows = [{ contentId, phase: '开发', groupId: 'gcl', name: '多语言', targetIds: ['T113'], pd: 3 }];
  await b.go('se1', 'work.split', { demandId: 'D11', targetIds: ['T113'] }, { rows });
  const { id } = Object.values(b.state.tasks).at(-1)!;
  await b.go('dla', 'work.reply', { taskIds: [id] });
  await b.go('dm', 'plan.set', { items: [{ targetId: 'T111', shiftId: 'am-9.4' }] });
  const said = (await b.s.call('/audit', 'adm')).body.rows.flatMap((row: { changes: object[] }) => row.changes) as Record<string, string>[];
  const of = (name: RegExp, label: string) => said.find((one) => name.test(one.name) && one.label === label);
  assert.deepEqual(of(/^任务：/, '状态'), { name: '任务：多语言开发', label: '状态', before: '待分配', after: '未开始' });
  assert.match(of(/^任务：多语言开发$/, '组长回复')!.after, /^已接单，3 月 \d+ 日就绪$/);
  assert.equal(of(/^交付目标：/, '计划')!.after, 'Android 主线 · 9.4');
});
