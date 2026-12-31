import assert from 'node:assert/strict';
import { test } from 'node:test';
import { within, type Ctx } from '../src/plan/ctx.ts';
import { q } from '../src/plan/query.ts';
import { visibleTo } from '../src/server/visible.ts';
import { startServer, type TestServer } from './support/server.ts';

const WHY = '去医院复查', NOTE = '原来在别的部门';
/** 一份回答里有没有这几个字，不管在哪一层。 */
const has = (body: unknown, text: string) => JSON.stringify(body).includes(text);
/** 只换副组长，别的照旧。 */
const deputies = async (s: TestServer, deputyIds: string[]) => {
  const { name, kind, mode, headcount, leadId } = (await s.state('dm')).state.groups.gcl;
  return s.done('group.edit', { groupId: 'gcl', name, kind, mode, headcount, leadId, deputyIds }, 'dm');
};

test('H-52 A-08 A01 请假原因：3 级以上和本人看得到，别人在全量、增量、变更记录、改动记录、409 里都只看到“不在”', async (t) => {
  const s = await startServer(t);
  const { version } = await s.state('dev1');
  const leave = { personId: 'dev1', from: '2027-03-08', to: '2027-03-09', why: WHY };
  await s.done('leave.add', leave, 'dla');
  const paths = ['/state', `/state?since=${version}`, '/logs?kind=person&id=dev1', '/audit', '/audit?target=person:dev1'];
  for (const who of ['dla', 'tl', 'adm', 'dev1']) assert.ok(has((await s.call('/state', who)).body, WHY), who);
  for (const who of ['dev2', 'pm1', undefined]) {
    for (const path of paths) {
      const { status, body } = await s.call(path, who);
      assert.equal(status, 200, path);
      assert.ok(!has(body, WHY), `${who} ${path}`);
    }
    assert.ok(has((await s.call('/state', who)).body, '"why":"不在"'));
  }
  // 409 里也是同一个过滤：5 级的看得到原因
  const late = await s.act('person.edit', { personId: 'dev1', groupId: 'gcl', roles: ['开发'], max: 80, active: true }, 'adm', version);
  assert.equal(late.status, 409);
  assert.ok(has(late.body, WHY));
  await s.done('level.set', { levels: { 产品: 5, 测试: 2 }, reason: '试用' }, 'adm');
  assert.ok(has((await s.call('/state', 'pm1')).body, WHY), '等级变了马上按新的给');
});

test('H-52 A-05 更正别人的请假，填的原因也只有 3 级以上和本人看得到', async (t) => {
  const s = await startServer(t);
  await s.done('leave.add', { personId: 'dev1', from: '2027-03-04', to: '2027-03-05', why: WHY }, 'dla');
  s.setDay('2027-03-09');
  await s.state('adm');
  await s.app.filled();
  const { state, version } = (await s.state('adm'));
  const { id } = state.people.dev1.leaves.find((one: { from: string }) => one.from === '2027-03-04');
  await s.done(
    'past.fix',
    { kind: 'leave', id, personId: 'dev1', fields: { to: '2027-03-04' }, reason: `${WHY}，补记` },
    'adm'
  );
  const paths = [`/state?since=${version}`, '/logs?kind=person&id=dev1', '/audit', '/audit?target=person:dev1'];
  for (const who of ['dla', 'dev1']) assert.ok(has((await s.call('/audit', who)).body, '补记'), who);
  for (const who of ['dev2', undefined]) for (const path of paths) assert.ok(!has((await s.call(path, who)).body, WHY), `${who} ${path}`);
});

test('G07 2.2.0 不到 3 级的副组长：看得到本组成员的请假原因和等着进本组的新人，别的组的看不到；撤了职务马上收回', async (t) => {
  const s = await startServer(t), OTHER = '搬家办手续';
  await s.done('leave.add', { personId: 'dev1', from: '2027-03-08', to: '2027-03-09', why: WHY }, 'dla');
  const out = Object.values<any>((await s.state('adm')).state.people).find((p) => p.active && p.groupId === 'gsv' && !p.leaves.length).id;
  await s.done('leave.add', { personId: out, from: '2027-03-08', to: '2027-03-09', why: OTHER }, 'dlb');
  const sees = async (who: string, path = '/state') => { const { body } = await s.call(path, who); return [has(body, WHY), has(body, OTHER)]; };
  assert.deepEqual(await sees('dev2'), [false, false]);
  const { version } = await s.state('dev2');
  await deputies(s, ['dev2']);
  assert.deepEqual([await sees('dev2'), await sees('dev2', `/state?since=${version}`), await sees('dev2', '/audit')], [[true, false], [true, false], [true, false]]);
  const as = (await s.state('dev2')).version;
  await deputies(s, []);
  assert.deepEqual([await sees('dev2'), await sees('dev2', `/state?since=${as}`)], [[false, false], [false, false]]);
  assert.ok((await s.call(`/state?since=${as}`, 'dev2')).body.state, '原来看得到的要收回，给全量');

  // 自己加入的新人：选了本组的、没选组的，副组长都能接；选了别的组的看不到
  const state = structuredClone((await s.state('adm')).state);
  state.groups.gcl.deputyIds = ['dev2'];
  for (const [id, pool] of [['甲', 'gcl'], ['乙', 'gsv'], ['丙', null]] as const) {
    state.people[id] = { id, name: `新人${id}`, empNo: `V${id}`, roles: ['开发'], groupId: null, max: 100, leaves: [], active: true };
    state.applies[id] = { id, name: `新人${id}`, empNo: `V${id}`, roles: ['开发'], pool, note: NOTE, status: '已通过', submittedAt: '2027-03-04T09:00:00+08:00', pending: [] };
  }
  const shown = (id: string) => Object.keys(visibleTo({ id, level: 2 }, state).state(state).applies).filter((one) => '甲乙丙'.includes(one));
  assert.deepEqual([shown('dev2'), shown('dev3')], [['甲', '丙'], []]);
  const todo = within({ state, me: state.people.dev2 } as Ctx, () => q.home(undefined, 'all').todo.filter(({ title }) => title.includes('等待分组')).map(({ title, act }) => [title.replaceAll('\u00a0', ''), act?.ok]));
  assert.deepEqual(todo, [['新人甲等待分组', true], ['新人丙等待分组', true]]);
});

test('Y15 2.2.0 更正过去的安排和投入：别人只看得到汇总变了，是谁、怎么改、为什么改只给 3 级以上、本人和本组组长', async (t) => {
  const s = await startServer(t, { prepare: (state) => { state.people.dmc.scope = '全部'; } });
  s.setDay('2027-03-09');
  await s.state('adm');
  await s.app.filled();
  await s.done('past.plan', { what: '请假', personIds: ['dev1'], from: '2027-03-05', to: '2027-03-05', reason: WHY }, 'dmc');
  await deputies(s, ['dev3']);
  const at = '/report?from=2027-03-04&to=2027-03-08', { body: { fixes: [full] } } = await s.call(at, 'tl');
  assert.ok(full.title.includes('开发 1') && full.reason === WHY && full.lines.length > 1);
  for (const who of ['dev1', 'dev3']) assert.deepEqual((await s.call(at, who)).body.fixes, [full], who);
  const { body } = await s.call(at, 'dev2');
  assert.deepEqual([body.fixes[0].title, body.fixes[0].reason, body.fixes[0].lines.length, !!body.before], ['已更正历史安排', null, 1, true]);
  assert.ok(!has(body.fixes, '开发 1'));
  for (const path of ['/state', '/audit', '/logs?kind=person&id=dev1']) assert.ok(!has((await s.call(path, 'dev2')).body, WHY), path);
});

test('A-08 别的网站发不进来：写操作一律要 application/json，空内容也一样', async (t) => {
  const s = await startServer(t);
  for (const path of ['/notices/read', '/join/withdraw', '/act/demand.edit', '/login']) {
    for (const [body, type] of [['', undefined], ['', 'text/plain'], ['{}', 'application/x-www-form-urlencoded']] as const) {
      const response = await fetch(`${s.origin}/api/v2${path}`, {
        method: 'POST', body, headers: { ...s.headers('pm1'), ...type ? { 'Content-Type': type } : {} }
      });
      assert.ok([400, 404].includes(response.status), `${path} ${type} ${response.status}`);
    }
  }
  assert.equal((await s.call('/notices/read', 'pm1', {})).status, 200);
});

test('H-52 通知只给本人，请假原因不进通知和插件', async (t) => {
  const s = await startServer(t, { notify: '() => { const sent = []; return { sent, async send(one) { sent.push(one); } }; }' });
  await s.done('leave.add', { personId: 'dev1', from: '2027-03-05', to: '2027-03-12', why: WHY }, 'dla');
  const own = (await s.call('/notices', 'dev1')).body;
  assert.ok(own.notices.every((one: any) => one.to === 'dev1'));
  assert.ok(!has((await s.call('/notices', 'dev2')).body, '"to":"dev1"'));
  assert.equal((await s.call('/notices')).status, 401);
  await new Promise((resolve) => setTimeout(resolve, 20));
  for (const who of ['dev1', 'dla', 'tl', 'dma']) assert.ok(!has((await s.call('/notices', who)).body, WHY), who);
  assert.ok(!has(s.sent, WHY));
});

async function withApply(s: TestServer) {
  // 演示数据里有一条等批的，附言补上
  assert.equal((await s.state('adm')).state.applies.ap1.note, NOTE);
}
test('H-52 H-21 加入申请只有 5 级看得到，别人在哪儿都看不到', async (t) => {
  const s = await startServer(t, { prepare: (state) => { state.applies.ap1.note = NOTE; } });
  await withApply(s);
  const { version } = await s.state('dla');
  await s.done('apply.reject', { applyId: 'ap1', reason: '先和组长确认' }, 'adm');
  for (const who of ['dla', 'tl', 'pm1', undefined]) {
    for (const path of ['/state', `/state?since=${version}`, '/logs?kind=apply&id=ap1', '/audit', '/audit?target=apply:ap1']) {
      const { body } = await s.call(path, who);
      for (const text of [NOTE, 'demo09', '先和组长确认']) assert.ok(!has(body, text), `${who} ${path} ${text}`);
    }
  }
  assert.ok(has((await s.call('/audit?target=apply:ap1', 'adm')).body, '先和组长确认'));
});

test('A01 全量压缩以后再发；同一版、看得到的一样的人用同一份，看得到的不一样就不会串', async (t) => {
  const s = await startServer(t);
  await s.done('leave.add', { personId: 'dev1', from: '2027-03-08', to: '2027-03-09', why: WHY }, 'dla');
  const bodies = await Promise.all(['dev2', 'dla', 'pm1', 'dev1', 'adm', 'dev3'].map((who) => s.call('/state', who)));
  assert.deepEqual(bodies.map(({ body }) => has(body, WHY)), [false, true, false, true, true, false]);
  assert.deepEqual(bodies.map(({ body }) => body.me), ['dev2', 'dla', 'pm1', 'dev1', 'adm', 'dev3']);
  assert.equal(bodies[0].headers.get('content-encoding'), 'gzip');
  assert.equal(bodies[0].headers.get('cache-control'), 'no-store');
});

test('增量：没变化给空的；版本太新、太旧给全量', async (t) => {
  const s = await startServer(t);
  const { version } = await s.state('pm1');
  assert.deepEqual((await s.call(`/state?since=${version}`, 'pm1')).body.changes, []);
  for (const since of [0, version + 5]) assert.ok((await s.call(`/state?since=${since}`, 'pm1')).body.state, String(since));
  assert.equal((await s.call('/state?since=abc', 'pm1')).status, 400);
});
