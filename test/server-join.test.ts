import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Person, State } from '../src/plan/types.ts';
import { startServer, type As, type Setup, type TestServer } from './support/server.ts';

/** 演示数据，给几个办理的人配上工号；V900 是配置里的管理员。 */
const NOS: Record<string, string> = { dla: 'V701', dlb: 'V702', tl: 'V703', dma: 'V704', pm1: 'V001', dev1: 'V002' };
const joinable = (more: Setup = {}): Setup => ({
  accounts: {},
  ...more,
  prepare: (state: State) => {
    for (const [id, no] of Object.entries(NOS)) state.people[id].empNo = no;
    more.prepare?.(state);
  }
});
const NEW: As = ['V100', '开发 30'];
const join = (s: TestServer, as: As, body: Record<string, unknown>, preview = false) => s.call(
  `/join${preview ? '?preview=true' : ''}`,
  as, body
);
const texts = async (s: TestServer, who: As): Promise<string[]> => (await s.call('/notices', who)).body.notices.map((one: any) => one.text);
const byNo = (state: State, no: string) => Object.values(state.people).find((one) => one.empNo === no);
const applyOf = (state: State, no: string) => Object.values(state.applies).filter((one) => one.empNo === no).at(-1)!;

test('O-09 H-20 A-20 统一账号的三种状态：没登录、还没加入、在名单里', async (t) => {
  const s = await startServer(t, joinable());
  const nobody = (await s.call('/session')).body;
  assert.deepEqual([nobody.account, nobody.me, nobody.level, nobody.loginMode], [
    null, null, 0,
    { kind: 'redirect', url: 'api/v1/auth/callback' }
  ]);
  assert.ok(!nobody.people, '统一账号模式不给选人的名单');
  const outsider = (await s.call('/session', NEW)).body;
  assert.deepEqual([outsider.account, outsider.me, outsider.level, outsider.approveFromLevel], [
    { empNo: 'V100', name: '开发 30' },
    null, 0, 3
  ]);
  assert.ok(outsider.join.roles.some((one: any) => one.role === '开发' && one.level === 2));
  assert.ok(!outsider.join.roles.some((one: any) => one.role === '管理员'));
  assert.equal((await s.call('/session', 'V001')).body.me, 'pm1');
  // 都能看，写的时候各说各的
  for (const as of [undefined, NEW, 'V001'] as const) assert.equal((await s.call('/state', as)).status, 200);
  const edit = { demandId: 'D11', name: '多语言适配', desc: '改' };
  assert.deepEqual([(await s.act('demand.edit', edit)).body.error.message, (await s.act('demand.edit', edit)).status], ['请先登录', 401]);
  const refused = await s.act('demand.edit', edit, NEW);
  assert.deepEqual([refused.status, refused.body.error.message], [403, '尚未加入看板，请先在工作台选择“加入看板”']);
  // 选人模式的登录、自报家门都不算
  assert.equal((await s.call('/login', undefined, { id: 'adm' })).status, 403);
  const forged = await s.call('/session', undefined, undefined, {
    headers: { 'X-Capboard-User': 'V900', Cookie: `capboard_user_${new URL(s.origin).port}=adm` }
  });
  assert.equal(forged.body.me, null);
});

test('H-18 空库：配置里的管理员第一次来自动进名单、5 级；同时来几个请求只加一次', async (t) => {
  const s = await startServer(t, { data: 'empty', accounts: {} });
  await Promise.all([s.state(['V900', '管理员甲']), s.state(['V900', '管理员甲']), s.call('/session', ['V900', '管理员甲'])]);
  const { state, me } = await s.state('V900');
  assert.equal(Object.keys(state.people).length, 1);
  assert.deepEqual([state.people[me].name, state.people[me].roles, (await s.call('/session', 'V900')).body.level], ['管理员甲', ['管理员'], 5]);
  await s.done('group.edit', { name: '客户端组', kind: '开发', mode: '名单', headcount: 0, leadId: me }, 'V900');
});

test('H-26 换了配置里的管理员：原来的按自己的角色算，新管理员重名时名字带工号；存着的“管理员”不算', async (t) => {
  const s = await startServer(t, joinable());
  await s.state(['V900', '管理员甲']);
  let { state } = await s.state('V900');
  assert.equal(state.people.adm.name, '管理员甲');
  assert.deepEqual(state.people.adm.roles, [], '演示数据里存着的“管理员”，统一账号下不算');
  assert.equal(byNo(state as State, 'V900')!.name, '管理员甲（V900）');
  await s.restart({ accounts: { admins: ['V001'], approveFromLevel: 3 } });
  ({ state } = await s.state('V001'));
  assert.equal((await s.call('/session', 'V001')).body.level, 5);
  assert.equal((await s.call('/session', 'V900')).body.level, 0);
  // 网页里给不了“管理员”，其余角色最高 4 级
  const levels = await s.act('level.set', { levels: { 开发经理: 5 }, reason: '试试' }, 'V001');
  assert.match(JSON.stringify(levels.body), /开发经理最高为 4 级/);
  assert.equal((await join(s, NEW, { roles: ['管理员'] })).status, 422);
});

test('H-20 H-36 A-19 只选低等级的角色：马上生效，进名单、通知组长确定分组', async (t) => {
  const s = await startServer(t, joinable());
  const seen = await join(s, NEW, { roles: ['开发'], groupId: 'gcl' }, true);
  assert.equal(seen.status, 200);
  assert.equal(byNo((await s.state('V900')).state, 'V100'), undefined, '预览不生效');
  const { body } = await join(s, NEW, { roles: ['开发'], groupId: 'gcl', reason: '新来的', empNo: 'V900', approveFrom: 9 });
  assert.equal(body.receipt.title, '已加入看板');
  const { state } = await s.state('V900');
  const person = byNo(state as State, 'V100')!;
  assert.deepEqual([person.name, person.roles, person.groupId], ['开发 30', ['开发'], null], '工号、等级只认会话里的');
  assert.deepEqual([applyOf(state as State, 'V100').status, applyOf(state as State, 'V100').pool], ['已批', 'gcl']);
  assert.equal((await s.call('/session', NEW)).body.level, 2);
  assert.ok((await texts(s, 'V701')).some((text) => text.includes('开发 30 已加入看板') && text.includes('希望加入客户端组')));
  assert.ok(!(await texts(s, 'V702')).some((text) => text.includes('开发 30')), '有这个组的组长，就不再告诉别人');
  // 组长看得到这条申请选了哪个组，看不到附言
  const seenBy = Object.values<any>((await s.state('V701')).state.applies);
  assert.deepEqual([seenBy.length, seenBy[0].pool, seenBy[0].note], [1, 'gcl', undefined]);
  // 分到组里以后就不再出现
  await s.done('person.edit', { personId: person.id, groupId: 'gcl', roles: ['开发'], max: 100, active: true }, 'V701');
  assert.deepEqual((await s.state('V701')).state.applies, {});
});

test('H-35 H-37 还没分组的新人拿得到自己那条申请，别的低等级的人拿不到；增量和全量一样；分了组就没有了', async (t) => {
  const s = await startServer(t, joinable());
  const other: As = ['V101', '开发 31'];
  await join(s, NEW, { roles: ['开发'], groupId: 'gcl', reason: '新来的' });
  await join(s, other, { roles: ['开发'], groupId: 'gsv' });
  const seen = async (who: As) =>
    Object.values<any>((await s.state(who)).state.applies).map(({ empNo, pool, note }) => [empNo, pool, note]);
  // 同一版数据挨着取，缓存不能串
  assert.deepEqual(await seen('V002'), []);
  assert.deepEqual(await seen(NEW), [['V100', 'gcl', undefined]]);
  assert.deepEqual(await seen(other), [['V101', 'gsv', undefined]]);
  assert.deepEqual(await seen('V002'), []);

  const { version, state } = await s.state(NEW), me = byNo(state as State, 'V100')!.id;
  const since = async (who: As) => (await s.call(`/state?since=${version}`, who)).body;
  await s.done('person.edit', { personId: byNo(state as State, 'V101')!.id, groupId: 'gsv' }, 'V704');
  assert.equal((await since(NEW)).state, undefined, '别人分了组，和自己无关，照常只给改动');
  assert.deepEqual((await since(other)).state.applies, {});
  await s.done('person.edit', { personId: me, groupId: 'gcl' }, 'V701');
  assert.deepEqual((await since(NEW)).state.applies, {});
  assert.deepEqual(await seen(NEW), []);
});

test('H-35 组长开着页面，新人的离组日改到过去：增量给全量，等待分组里不再有这个人', async (t) => {
  const s = await startServer(t, joinable());
  await join(s, NEW, { roles: ['开发'], groupId: 'gcl' });
  const { version, state } = await s.state('V701');
  assert.equal(Object.keys(state.applies).length, 1);
  await s.done('person.edit', { personId: byNo(state as State, 'V100')!.id, leaveOn: '2027-01-04', reason: '没来' }, 'V704');
  assert.deepEqual((await s.call(`/state?since=${version}`, 'V701')).body.state?.applies, {});
});

test('H-37 H-38 定了不分组：不再催；没选组的找其他能办的人', async (t) => {
  const s = await startServer(t, joinable());
  await join(s, NEW, { roles: ['开发'] });
  assert.ok((await texts(s, 'V702')).some((text) => text.includes('未选择组')));
  const [apply] = Object.values<any>((await s.state('V702')).state.applies);
  const keep = await s.act('apply.keep', { applyId: apply.id }, NEW);
  assert.equal(keep.status, 403, '本人定不了');
  await s.done('apply.keep', { applyId: apply.id }, 'V702');
  assert.equal(byNo((await s.state('V900')).state, 'V100')!.apart, true);
  assert.deepEqual((await s.state('V702')).state.applies, {});
  assert.equal((await s.act('apply.keep', { applyId: apply.id }, 'V702')).status, 422);
});

test('G08 H-35 选的组组长不限等级，都告诉；没配工号的登录不了，换成管这个组的开发经理', async (t) => {
  const want = { roles: ['开发'], groupId: 'gcl' };
  for (const [lead, told] of [['低等级', ['dla']], ['没工号', ['dma']]] as const) {
    const s = await startServer(t, joinable({
      prepare: ({ people }) => {
        if (lead === '低等级') people.dla.roles = ['开发'];
        else people.dla.empNo = '';
      }
    }));
    await join(s, NEW, want);
    const people = Object.values<Person>((await s.state('V900')).state.people);
    const got = await Promise.all(people.map(async ({ id }) =>
      (await s.store.listNotifications(id)).some(({ data }) => data!.text.includes('开发 30')) ? [id] : []));
    assert.deepEqual(got.flat().toSorted(), told, lead);
  }
});

test('H-37 两个人同时办同一个新人：后到的 409，写清谁、什么时候已经办了；本人不能给自己定', async (t) => {
  const s = await startServer(t, joinable({ accounts: { approveFromLevel: 5 } }));
  await join(s, NEW, { roles: ['开发组长'] });
  const { state, version } = await s.state('V702'), person = byNo(state, 'V100')!, applyId = applyOf(state, 'V100').id;
  assert.ok((await s.call('/session', NEW)).body.level >= 3, '等级够，也不能给自己定');
  const own = await s.act('apply.keep', { applyId }, NEW);
  assert.equal(own.status, 403);
  assert.match(own.body.error.message, /^本人不能确定自己的所属组，请联系开发组长甲、/);
  await s.done('person.edit', { personId: person.id, groupId: 'gcl' }, 'V701');
  const late = await s.act('apply.keep', { applyId }, 'V702', version);
  assert.equal(late.status, 409, JSON.stringify(late.body));
  assert.match(late.body.error.message, /^开发组长甲在 3 月 4 日 \d\d:\d\d 改过同一项内容（已更新人员信息：开发 30）/);
  const { lines } = late.body.error.details.conflicts[0];
  assert.ok(lines.some((one: Record<string, string>) => one.label === '所属组' && one.after === '客户端组'), JSON.stringify(lines));
});

test('H-22 A-19 一高一低：低的马上生效，高的等批；等批时不能再申请；批了变 4 级', async (t) => {
  const s = await startServer(t, joinable());
  await s.state('V900');
  const { body } = await join(s, NEW, { roles: ['开发', '开发组长'], groupId: 'gcl' });
  assert.equal(body.receipt.title, '已加入看板，部分角色待批');
  assert.equal((await s.call('/session', NEW)).body.level, 2);
  assert.deepEqual((await s.call('/session', NEW)).body.apply.pending, ['开发组长']);
  assert.match((await join(s, NEW, { roles: ['开发经理'] })).body.error.message, /已有一条待批的申请/);
  assert.ok((await texts(s, 'V900')).some((text) => text.includes('申请加入：开发组长')));
  const applyId = applyOf((await s.state('V900')).state, 'V100').id;
  assert.equal((await s.act('apply.approve', { applyId }, 'V701')).status, 403, '批要 5 级');
  await s.done('apply.approve', { applyId }, 'V900');
  assert.equal((await s.call('/session', NEW)).body.level, 4);
  assert.ok((await texts(s, NEW)).some((text) => text.includes('申请已批准，角色：开发组长')));
  assert.equal((await s.act('apply.approve', { applyId }, 'V900')).status, 422, '办过的不能再办');
});

test('H-21 只申请高等级：等批的时候还不在名单里，自己看得到进度；驳回要写原因，本人看得到', async (t) => {
  const s = await startServer(t, joinable());
  await join(s, NEW, { roles: ['开发经理'] });
  let session = (await s.call('/session', NEW)).body;
  assert.deepEqual([session.me, session.level, session.apply.status], [null, 0, '待批']);
  const applyId = applyOf((await s.state('V900')).state, 'V100').id;
  assert.equal((await s.act('apply.reject', { applyId }, 'V900')).status, 422);
  await s.done('apply.reject', { applyId, reason: '请先找组长' }, 'V900');
  session = (await s.call('/session', NEW)).body;
  assert.deepEqual([session.apply.status, session.apply.reason], ['已驳回', '请先找组长']);
  assert.ok((await s.call('/session', ['V101', '开发 31'])).body.apply === null, '别人的看不到');
  // 驳回以后可以再申请
  assert.equal((await join(s, NEW, { roles: ['开发'] })).status, 200);
  assert.equal((await s.call('/session', NEW)).body.level, 2);
});

test('H-23 名单里的人申请加角色、撤回，再申请低等级的马上加上；批准不新建人', async (t) => {
  const s = await startServer(t, joinable());
  const count = Object.keys((await s.state('V900')).state.people).length;
  await join(s, 'V002', { roles: ['开发组长'] });
  assert.equal((await s.call('/session', 'V002')).body.level, 2);
  assert.equal((await s.call('/join/withdraw', 'V002', {})).status, 200);
  assert.equal((await s.call('/session', 'V002')).body.apply, null);
  assert.equal((await s.call('/join/withdraw', 'V002', {})).status, 422);
  await join(s, 'V002', { roles: ['SE'] });
  assert.deepEqual((await s.state('V900')).state.people.dev1.roles, ['开发', 'SE']);
  assert.ok((await texts(s, 'V701')).some((text) => /^开发 1 ?已加上角色：SE，即时生效$/.test(text)), '组长知道一声，不用办');
  await join(s, 'V002', { roles: ['开发组长'] });
  await s.done('apply.approve', { applyId: applyOf((await s.state('V900')).state, 'V002').id }, 'V900');
  const { state } = await s.state('V900');
  assert.deepEqual([state.people.dev1.roles, Object.keys(state.people).length], [['开发', 'SE', '开发组长'], count]);
  assert.match((await join(s, 'V002', { roles: ['SE'] })).body.error.message, /所选角色均已拥有/);
});

test('H-24 名单里有同名的：一个角色都先不给，由管理员认成此人、换个名字，或驳回', async (t) => {
  const s = await startServer(t, joinable());
  const same: As = ['V110', '开发 2'];
  await s.state('V900');
  const count = Object.keys((await s.state('V900')).state.people).length;
  const { body } = await join(s, same, { roles: ['开发'] });
  assert.equal(body.receipt.title, '申请已提交，等待批准');
  assert.equal((await s.call('/session', same)).body.level, 0);
  let { state } = await s.state('V900');
  const applyId = applyOf(state, 'V110').id;
  assert.equal(applyOf(state, 'V110').sameName, 'dev2');
  assert.equal((await s.act('apply.approve', { applyId }, 'V900')).status, 422, '没说是不是同一个人');
  assert.match(JSON.stringify((await s.act('apply.approve', { applyId, personId: 'dev3' }, 'V900')).body), /只能认作名单中的开发 2/);
  await s.done('apply.approve', { applyId, personId: 'dev2' }, 'V900');
  ({ state } = await s.state('V900'));
  assert.deepEqual([state.people.dev2.empNo, Object.keys(state.people).length], ['V110', count], '补上工号，不新建');
  assert.equal((await s.call('/session', same)).body.me, 'dev2');
  // 换个名字
  const other: As = ['V111', '开发 3'];
  await join(s, other, { roles: ['开发'] });
  const second = applyOf((await s.state('V900')).state, 'V111').id;
  assert.equal((await s.act('apply.approve', { applyId: second, name: '开发 2' }, 'V900')).status, 422);
  await s.done('apply.approve', { applyId: second, name: '开发 3（二组）' }, 'V900');
  assert.equal(byNo((await s.state('V900')).state, 'V111')!.name, '开发 3（二组）');
  // 那人已经有工号，不能再认成此人；驳回以后仍不在名单里
  const third: As = ['V112', '开发 2'];
  await join(s, third, { roles: ['开发'] });
  const again = applyOf((await s.state('V900')).state, 'V112');
  assert.match(JSON.stringify((await s.act('apply.approve', { applyId: again.id, personId: 'dev2' }, 'V900')).body), /已有工号/);
  assert.ok(!again.nameTyped, '公司账号给的姓名');
  await s.done('apply.reject', { applyId: again.id, reason: '请找组长确认' }, 'V900');
  assert.deepEqual([(await s.call('/session', third)).body.me, (await s.call('/session', third)).body.level], [null, 0]);
  // 公司账号没给姓名，本人自己填的：记下来，办的人要核实
  await join(s, 'V113', { roles: ['开发'], name: '开发 2' });
  assert.equal(applyOf((await s.state('V900')).state, 'V113').nameTyped, true);
});

test('H-22 H-25 批准时只给一部分角色：要写原因，告诉本人；没有的角色塞不进来', async (t) => {
  const s = await startServer(t, joinable());
  await join(s, NEW, { roles: ['开发组长', '开发经理'] });
  const applyId = applyOf((await s.state('V900')).state, 'V100').id;
  assert.equal((await s.act('apply.approve', { applyId, roles: ['开发组长', '测试经理'], reason: 'x' }, 'V900')).status, 422);
  assert.equal((await s.act('apply.approve', { applyId, roles: ['开发组长'] }, 'V900')).status, 422);
  await s.done('apply.approve', { applyId, roles: ['开发组长'], reason: '先带一个组', groupId: 'gcl' }, 'V900');
  const { state } = await s.state('V900');
  assert.deepEqual([byNo(state, 'V100')!.roles, byNo(state, 'V100')!.groupId], [['开发组长'], 'gcl']);
  assert.ok((await texts(s, NEW)).some((text) => text.includes('未批准：开发经理，原因：先带一个组')));
});

test('H-25 A-18 改已有的工号要 5 级，不能和别人重复；改过以后旧工号不再认人，新工号认得，旧的能给新来的人', async (t) => {
  const s = await startServer(t, joinable());
  const change = (empNo: string, as: As) => s.act('person.edit', { personId: 'dev1', empNo }, as);
  const me = async (as: As) => (await s.call('/session', as)).body.me;
  const { version } = await s.state('V900');
  for (const [as, level] of [['V701', 4], ['V704', 4]] as const) {
    assert.equal((await s.call('/session', as)).body.level, level);
    const refused = await change('V800', as);
    assert.deepEqual([refused.status, /5 级/.test(refused.body.error.message)], [403, true], JSON.stringify(refused.body));
  }
  const taken = await change('V001', 'V900');
  assert.deepEqual([taken.status, /工号/.test(JSON.stringify(taken.body.error))], [422, true], JSON.stringify(taken.body));
  assert.equal((await s.state('V900')).version, version, '拦下的什么都不改');
  await s.done('person.edit', { personId: 'dev1', empNo: 'V800' }, 'V900');
  assert.deepEqual([await me('V002'), await me('V800')], [null, 'dev1']);
  assert.equal((await join(s, ['V002', '开发 31'], { roles: ['开发'], groupId: 'gcl', reason: '新来的' })).status, 200);
  const fresh = await me('V002');
  assert.ok(fresh && fresh !== 'dev1', '旧工号认的是新来的人');
  await s.restart();
  assert.deepEqual([await me('V002'), await me('V800')], [fresh, 'dev1']);
});

test('H-20 H-35 填得不对的说清楚；公司账号没给姓名的要自己填', async (t) => {
  const s = await startServer(t, joinable());
  const cases: [As, Record<string, unknown>, RegExp][] = [
    [NEW, {}, /请至少选择一个角色/],
    [NEW, { roles: '开发' }, /选项无效/],
    [NEW, { roles: ['站长'] }, /角色无效/],
    [NEW, { roles: ['开发'], groupId: 'nope' }, /所选内容已不存在/],
    ['V102', { roles: ['开发'] }, /请填写姓名/],
    ['V102', { roles: ['开发'], name: 'x'.repeat(41) }, /最多 40 个字/],
  ];
  for (const [as, body, text] of cases) {
    const answer = await join(s, as, body);
    assert.equal(answer.status, 422, JSON.stringify(body));
    assert.match(answer.body.error.message, text);
  }
  assert.equal((await s.call('/join', undefined, { roles: ['开发'] })).status, 401);
  await join(s, 'V102', { roles: ['开发'], name: '开发 32' });
  assert.equal(byNo((await s.state('V900')).state, 'V102')!.name, '开发 32');
  // 配置改成 2 级起要批
  await s.restart({ accounts: { admins: ['V900'], approveFromLevel: 2 } });
  await join(s, ['V103', '开发 33'], { roles: ['开发', '产品'] });
  const apply = applyOf((await s.state('V900')).state, 'V103');
  assert.deepEqual([apply.granted, apply.pending], [['产品'], ['开发']]);
});

test('F-15 加入、批准重启以后还在；选人模式没有加入这回事', async (t) => {
  const s = await startServer(t, joinable());
  await join(s, NEW, { roles: ['开发', '开发组长'], groupId: 'gcl' });
  const before = (await s.state('V900')).state;
  await s.restart();
  assert.deepEqual((await s.state('V900')).state, before);
  const pick = await startServer(t);
  assert.equal((await pick.call('/join', 'pm1', { roles: ['SE'] })).status, 404);
});

test('O-10 H-27 16.17 插件认人出错：当没登录，写明日志，绝不退回选人；返回的不对也一样', async (t) => {
  const s = await startServer(t, joinable());
  const never = () => new Promise(() => {});
  const broken = async () => { throw new Error('网关超时'); };
  for (const resolve of [broken, async () => 'V900', async () => ({ empNo: 900 }), async () => null, never]) {
    await s.restart({ identityMs: 50, identity: { resolve: resolve as never, loginMode: () => ({ kind: 'redirect', url: '/login' }) } });
    const { body } = await s.call('/session', 'V900', undefined, { headers: { 'X-Capboard-User': 'V900' } });
    assert.deepEqual([body.account, body.me, body.level], [null, null, 0]);
    // 抛错、不回答是登录坏了，网页写的不一样；1.2.0 的插件用 null 表示没登录的，照旧能去登录
    assert.equal(body.loginError, resolve === broken || resolve === never ? true : undefined);
    assert.equal((await s.act('demand.edit', { demandId: 'D11', name: 'x' }, 'V900')).status, 401);
  }
  await s.restart({ identity: { resolve: () => undefined, loginMode: () => { throw new Error('没配登录地址'); } } });
  const { body } = await s.call('/session', 'V900');
  assert.deepEqual([body.loginMode, body.loginError, body.people], [{ kind: 'broken' }, undefined, undefined]);
  assert.equal((await s.call('/login', undefined, { id: 'pm1' })).status, 403, '统一账号模式不能选人');
  const lines = s.records.filter(({ event }) => event === 'identity-error');
  assert.ok(lines.length >= 5);
  assert.match(lines[0].details.stack, /网关超时/);
  assert.match(lines.at(-2)!.details.message, /没有给出身份/, '插件一直不回答，不能让请求挂着');
});

test('O-09 登录回跳：地址不变，照旧由插件自己处理；插件没写回跳就是 404', async (t) => {
  const s = await startServer(t, joinable());
  const page = await s.call('/api/v1/auth/callback');
  assert.match(page.body, /模拟公司账号登录/);
  const back = await fetch(`${s.origin}/api/v1/auth/callback?empNo=V001`, { redirect: 'manual' });
  assert.deepEqual([back.status, back.headers.get('location')], [302, '../../../']);
  const cookie = back.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await (await fetch(`${s.origin}/api/v2/session`, { headers: { Cookie: cookie } })).json()).me, 'pm1');
  await s.restart({ identity: { resolve: () => undefined, loginMode: () => ({ kind: 'redirect', url: '/login' }) } });
  assert.equal((await s.call('/api/v1/auth/callback')).status, 404);
});

test('O-11 H-48 外部通知：保存以后才发，慢、出错都不影响保存；给的是工号和能打开的链接', async (t) => {
  const slow = await startServer(t, joinable({ notify: '() => ({ send: () => new Promise(() => {}) })' }));
  const began = Date.now();
  for (const desc of ['一', '二']) await slow.done('demand.edit', { demandId: 'D11', name: '多语言适配', desc }, 'V001');
  assert.ok(Date.now() - began < 1000);
  const bad = await startServer(t, joinable({ notify: "() => ({ async send() { throw new Error('发不出去'); } })" }));
  await join(bad, NEW, { roles: ['开发'], groupId: 'gcl' });
  await bad.waitFor(() => bad.records.some(({ event }) => event === 'notification-error'));
  assert.ok((await texts(bad, 'V701')).some((text) => text.includes('开发 30 已加入看板')), '站内的照样有');
  const s = await startServer(t, joinable({ notify: '() => { const sent = []; return { sent, async send(one) { sent.push(one); } }; }' }));
  await join(s, NEW, { roles: ['开发'], groupId: 'gcl' });
  await s.waitFor(() => s.sent.length > 0);
  const [one] = s.sent;
  assert.deepEqual([one.to[0].empNo, one.kind, typeof one.title, one.link.startsWith('/#/')], ['V701', 'intake', 'string', true]);
  // 分到组以后告诉本人
  const { state } = await s.state('V900');
  const { id } = Object.values<any>(state.people).find(({ name }) => name === '开发 30');
  await s.done('person.edit', { personId: id, groupId: 'gcl', roles: ['开发'], max: 100, active: true }, 'V701');
  const told = () => s.sent.find(({ to }) => to[0].id === id);
  await s.waitFor(() => !!told());
  assert.deepEqual([told()!.kind, /^你已分到/.test(told()!.title)], ['intake-done', true]);
});

test('H-46 H-79 通知：标已读只动自己的，点一条读一条，重启还是已读', async (t) => {
  const s = await startServer(t, joinable());
  await join(s, NEW, { roles: ['开发'], groupId: 'gcl' });
  await join(s, ['V101', '开发 31'], { roles: ['开发'], groupId: 'gcl' });
  const list = (await s.call('/notices', 'V701')).body;
  const mine = list.notices.filter((one: any) => /已加入看板/.test(one.text));
  assert.equal(mine.length, 2);
  await s.call('/notices/read', 'V002', { ids: [Number(mine[0].id)] });
  assert.equal((await s.call('/notices', 'V701')).body.unread, list.unread, '别人标不了');
  await s.call('/notices/read', 'V701', { ids: [Number(mine[0].id)] });
  assert.equal((await s.call('/notices', 'V701')).body.unread, list.unread - 1);
  await s.call('/notices/read', 'V701', {});
  await s.restart();
  assert.equal((await s.call('/notices', 'V701')).body.unread, 0);
  assert.equal((await s.call('/notices/read', 'V701', { ids: 'all' })).status, 400);
});

test('H-49 H-38 叫人去办的事办完了，通知就算看过：批了申请，另一个管理员的也不再是未读；分了组、离开了也一样', async (t) => {
  const s = await startServer(t, joinable({ accounts: { admins: ['V900', 'V901'] } }));
  // 配置里的管理员来过一次才在名单里，收得到通知
  for (const who of ['V900', ['V901', '管理员乙']] as As[]) await s.call('/session', who);
  const unread = async (who: As, words: string) =>
    (await s.call('/notices', who)).body.notices.filter(
      (one: { read: boolean; text: string }) => !one.read && one.text.includes(words)
    ).length;
  await join(s, NEW, { roles: ['开发', '开发组长'], groupId: 'gcl' });
  assert.deepEqual([await unread('V900', '申请加入'), await unread('V901', '申请加入'), await unread('V701', '希望加入客户端组')], [1, 1, 1]);
  await s.done('apply.approve', { applyId: applyOf((await s.state('V900')).state, 'V100').id }, 'V900');
  assert.deepEqual(
    [await unread('V900', '申请加入'), await unread('V901', '申请加入'), await unread('V701', '希望加入客户端组')],
    [0, 0, 0],
    '批的时候按选的组分好了，组长也不用再办'
  );
  const edit = { roles: ['开发'], max: 100 };
  for (const [who, change] of [
    [['V120', '开发 32'], { groupId: 'gcl', active: true }],
    [['V121', '开发 33'], { groupId: null, active: false }]
  ] as [As, object][]) {
    await join(s, who, { roles: ['开发'], groupId: 'gcl' });
    assert.equal(await unread('V701', `${who[1]} 已加入看板`), 1);
    await s.done('person.edit', { personId: byNo((await s.state('V900')).state, who[0])!.id, ...edit, ...change }, 'V900');
    assert.equal(await unread('V701', `${who[1]} 已加入看板`), 0, '分了组、停用了，都不用再办');
  }
  assert.deepEqual((await s.state('V701')).state.applies, {});
});
