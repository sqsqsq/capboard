// 旧用例补测：统一账号下的加入、审批、分组提醒：该给谁办、提醒几次、谁能看能改，办完说得清。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { State } from '../src/plan/types.ts';
import { within } from '../src/plan/ctx.ts';
import { q } from '../src/plan/query.ts';
import { board, type Board } from './support/keep.ts';
import type { As, Setup } from './support/server.ts';

/** 统一账号，演示数据里每个人的工号就写编号，adm 是配置里的管理员。 */
const unified = (prepare?: (state: State) => void): Setup => ({
  accounts: { admins: ['adm'] },
  prepare: (state) => { for (const one of Object.values(state.people)) one.empNo = one.id; prepare?.(state); },
});
/** 加入申请只有管理员看得到，编号从管理员那里拿。 */
const seen = async (b: Board): Promise<State> => (await b.s.state('adm')).state;
async function join(b: Board, as: As, roles: string[], groupId: string | null = null) {
  const { status, body } = await b.s.call('/join', as, { roles, groupId });
  return { status, body, id: Object.keys((await seen(b)).applies).at(-1)! };
}
/** 管理员办一条申请，返回回执和通知了谁。 */
async function decide(b: Board, how: 'approve' | 'reject', applyId: string, more: object = {}) {
  const { receipt, notices } = await b.s.done(`apply.${how}`, { applyId, ...more }, 'adm');
  return [receipt.title, receipt.changes, notices.map(({ name }: { name: string }) => name)];
}
/** 每人照自己从服务端拿到的那份看首页：低等级的拿不到别人的申请。 */
async function homeOf(b: Board, empNo: string) {
  const { state } = await b.s.state(empNo), me = Object.values((state as State).people).find((one) => one.empNo === empNo)!;
  return within({ state, me, past: {}, logs: [] } as unknown as Parameters<typeof within>[0], () => q.home());
}
const session = async (b: Board, as?: As) => (await b.s.call('/session', as)).body;
const about = async (b: Board, who: string, text: string) => (await b.notices(who)).filter((one) => one.includes(text)).length;

test('H-22 H-36 该提醒分组时只提醒一次：低等级马上生效时提醒，批了余下的不再提醒；全要批的批了才提醒；认成名单里的人、驳回都不提醒。驳回以后低的还在', async (t) => {
  const b = await board(t, unified(({ people }) => { delete people.dev6.empNo; }));
  const asked = (name: string) => about(b, 'dla', `${name}已加入看板`), later = { groupId: null };
  const one = await join(b, ['V600', '新人甲'], ['开发', '开发组长'], 'gcl');
  assert.deepEqual([one.status, await asked('新人甲')], [200, 1]);
  assert.deepEqual(await decide(b, 'approve', one.id, later), ['已批准新人甲的申请', ['角色：开发、开发组长，权限等级 4 级', '未分组，不计入组的产能'], ['新人甲']]);
  assert.equal(await asked('新人甲'), 1);

  const two = await join(b, ['V601', '新人乙'], ['开发组长'], 'gcl');
  assert.equal(await asked('新人乙'), 0);
  await decide(b, 'approve', two.id, later);
  assert.equal(await asked('新人乙'), 1);

  const same = await join(b, ['V602', '开发 6'], ['开发组长'], 'gcl');
  await decide(b, 'approve', same.id, { personId: 'dev6' });
  const { dev6 } = (await seen(b)).people;
  assert.deepEqual([dev6.empNo, dev6.groupId, await about(b, 'dla', '已加入看板')], ['V602', 'gcl', 2]);

  const no = await join(b, ['V603', '新人丙'], ['开发组长'], 'gcl');
  await decide(b, 'reject', no.id, { reason: '先熟悉一段时间' });
  assert.deepEqual([(await session(b, 'V603')).me, await asked('新人丙')], [null, 0]);

  const half = await join(b, ['V604', '新人丁'], ['开发', '开发组长'], 'gcl');
  assert.deepEqual(await decide(b, 'reject', half.id, { reason: '先熟悉一段时间' }), ['已驳回新人丁的申请', [], ['新人丁']]);
  const { me, level } = await session(b, 'V604');
  assert.deepEqual([level, (await seen(b)).people[me].roles, await asked('新人丁')], [2, ['开发'], 1]);
  assert.ok((await b.s.call('/notices', 'V604')).body.notices.some(({ text }: { text: string }) => text === '角色申请已驳回：开发组长，原因：先熟悉一段时间'));
  assert.equal((await b.s.act('demand.create', { name: '试一条', kind: '需求' }, 'V604')).status, 200);
});

test('H-23 H-35 名单里的人申请加角色：带了组也不换组；撤回以后待批里没有了、不另发通知；马上生效的那条不写是谁批的', async (t) => {
  const b = await board(t, unified()), count = async () => [(await b.notices('adm')).length, (await b.notices('dla')).length, (await b.notices('dlb')).length];
  const high = await join(b, 'dev1', ['测试组长'], 'gsv');
  assert.equal(high.status, 200);
  const before = await count(), waiting = async () => Object.values((await seen(b)).applies).filter(({ status, empNo }) => status === '待批' && empNo === 'dev1').length;
  assert.equal(await waiting(), 1);
  assert.equal((await b.s.call('/join/withdraw', 'dev1', {})).status, 200);
  assert.deepEqual([await waiting(), await count()], [0, before]);

  const low = await join(b, 'dev1', ['测试'], 'gsv');
  const state = await seen(b), apply = state.applies[low.id];
  assert.deepEqual([low.status, apply.status, apply.decidedBy, apply.decidedByName, state.people.dev1.groupId], [200, '已批', undefined, undefined, 'gcl']);
  assert.equal(await about(b, 'dlb', '希望加入'), 0);
});

test('H-26 “管理员”只由配置定：5 级不走加入申请，等级也改不动；换了配置重启，换下来的人批不了申请、改不了等级，等批的那条还在，新管理员接着批', async (t) => {
  const b = await board(t, unified()), wait = await join(b, ['V600', '新人甲'], ['开发组长']);
  const mine = await b.s.call('/join', 'adm', { roles: ['开发'], groupId: null });
  assert.deepEqual([mine.status, mine.body.error.message], [422, '当前已是 5 级，可直接在“设置”中修改角色']);
  const levels = (set: object, who: string) => b.s.act('level.set', { levels: set, reason: '试试' }, who);
  for (const [set, word] of [[{ 管理员: 4 }, /管理员固定为 5 级/], [{ 开发经理: 5 }, /开发经理最高为 4 级/]] as const) {
    const { status, body } = await levels(set, 'adm');
    assert.equal(status, 422);
    assert.match(JSON.stringify(body), word);
  }
  await b.s.restart({ accounts: { admins: ['V901'], approveFromLevel: 3 } });
  const approve = (who: string) => b.s.act('apply.approve', { applyId: wait.id }, who);
  assert.deepEqual([(await approve('adm')).status, (await levels({ 产品: 2 }, 'adm')).status], [403, 403]);
  const { me, level } = await session(b, ['V901', '管理员乙']);
  assert.deepEqual([level, (await b.s.state('V901')).state.applies[wait.id].status], [5, '待批']);
  assert.equal((await approve('V901')).status, 200);
  assert.equal((await b.s.state('V901')).state.applies[wait.id].decidedBy, me);
});

test('H-35 没工号的登不上，不算能办分组的人：组长没工号就找别的 3 级以上，都没工号才找管理员', async (t) => {
  for (const [able, told] of [[['dma', 'dev5'], ['开发经理甲']], [['dev5'], ['管理员甲']]]) {
    const b = await board(t, unified(({ people }) => { for (const one of Object.values(people)) if (![...able, 'adm'].includes(one.id)) delete one.empNo; }));
    const { body } = await join(b, ['V600', '新人甲'], ['开发'], 'gcl');
    assert.deepEqual(body.notices?.map(({ name }: { name: string }) => name) ?? body, told);
  }
});

test('H-38 新人离组日过了，没人动过，分组那条通知也算看过；离组当天还算没看', async (t) => {
  const b = await board(t, unified());
  await join(b, ['V600', '新人甲'], ['开发'], 'gcl');
  const { me } = await session(b, 'V600');
  await b.s.done('person.edit', { personId: me, leaveOn: '2027-03-05' }, 'dma');
  const unread = async () => (await b.s.call('/notices', 'dla')).body.notices.filter(({ text, read }: { text: string; read: boolean }) => text.includes('新人甲已加入看板') && !read).length;
  await b.to('2027-03-05');
  assert.equal(await unread(), 1);
  await b.to('2027-03-08');
  assert.equal(await unread(), 0);
});

test('H-38 A-23 空库还没有能办的人：加入照样成功、谁也不通知，被拦时写名单里还没有这一级；管理员来了不补发，准备清单里看得到', async (t) => {
  const b = await board(t, { data: 'empty', accounts: { admins: ['V900'] } }), who: As = ['V600', '新人甲'];
  assert.equal((await b.s.call('/join', who, { roles: ['开发'], groupId: null })).status, 200);
  assert.deepEqual(b.s.sent, []);
  const { text } = (await homeOf(b, 'V600')).empty!;
  assert.match(text, /暂无.*办理.*管理员/);
  assert.doesNotMatch(text, /联系组长/, '还没有组长');
  const { status, body } = await b.s.act('calendar.set', { date: '2027-03-10', work: false, reason: '停电' }, who);
  assert.equal(status, 403);
  assert.match(body.error.message, /需 4 级权限.*当前身份为 2 级（开发）.*名单里还没有这一级的人/);
  const { me } = await session(b, ['V900', '管理员甲']);
  assert.deepEqual((await b.s.call('/notices', 'V900')).body.notices, []);
  await b.refresh();
  const list: { ok: boolean; text: string }[] = b.see(me, (q) => q.settings().checklist);
  assert.ok(list.some(({ ok, text }) => !ok && text === '新人甲未分组，无法安排工作'), JSON.stringify(list));
});

test('H-35 H-37 H-38 还没分组的新人：选的组的组长首页有这一条，点了预填那个组；本人首页写在等哪个组、谁能办；没选组的写哪些人能办；定了不分组就都没有了', async (t) => {
  const b = await board(t, unified());
  const home = (who: string) => homeOf(b, who);
  const waits = async (who: string) => (await home(who)).todo.filter(({ title }) => title.endsWith('等待分组')).map(({ title, why, acts }) => [title, why, acts[0].payload]);
  await join(b, ['V600', '新人甲'], ['开发'], 'gcl');
  const { me } = await session(b, 'V600');
  assert.deepEqual([await waits('dla'), await waits('dlb')], [[['新人甲等待分组', '角色：开发，希望加入客户端组', { personId: me, groupId: 'gcl' }]], []]);
  assert.match((await home('V600')).empty!.text, /^等待加入客户端组，由开发组长甲办理/);

  await join(b, ['V601', '新人乙'], ['测试']);
  assert.match((await home('V601')).empty!.text, /^等待分组，由.+等 \d+ 人办理/);

  await b.s.done('person.edit', { personId: me, apart: true }, 'dla');
  assert.deepEqual((await waits('dla')).map(([title]) => title), ['新人乙等待分组']);
  assert.doesNotMatch((await home('V600')).empty!.text, /分组|尚未加入/);
  assert.ok(!(await home('adm')).todo.some(({ title }) => title.includes('新人甲')));
});

test('H-37 自己的分组要别人办：本人已经 4 级，也不能给自己定不分组、不能把自己放进组；别的 4 级办得了', async (t) => {
  const b = await board(t, unified()), { id } = await join(b, ['V600', '新人甲'], ['开发组长'], 'gcl');
  await decide(b, 'approve', id, { groupId: null });
  const { me, level } = await session(b, 'V600');
  assert.equal(level, 4);
  const self = [await b.s.act('apply.keep', { applyId: id }, 'V600'), await b.s.act('person.edit', { personId: me, groupId: 'gcl' }, 'V600')];
  const { groupId, apart } = (await seen(b)).people[me];
  assert.deepEqual([self.map(({ status }) => status), groupId, apart], [[403, 403], null, undefined]);
  await b.s.done('person.edit', { personId: me, groupId: 'gcl' }, 'dma');
});

test('H-24 重名的：已经有工号的人不能再被认，说清工号是谁的；驳回以后这个人还不在名单里、没有权限，名单上那位不变', async (t) => {
  const b = await board(t, unified());
  const { id, body } = await join(b, ['V701', '开发 2'], ['开发']);
  assert.equal(body.receipt.title, '申请已提交，等待批准');
  const { status, body: taken } = await b.s.act('apply.approve', { applyId: id, personId: 'dev2' }, 'adm');
  assert.equal(status, 422);
  assert.match(taken.error.message, /开发 2.*工号/);
  await decide(b, 'reject', id, { reason: '不是本组的开发 2' });
  const { applies, people } = await seen(b), me = await session(b, ['V701', '开发 2']);
  assert.deepEqual([applies[id].status, people.dev2.empNo, Object.values(people).filter(({ empNo }) => empNo === 'V701')], ['已驳回', 'dev2', []]);
  assert.deepEqual([me.level, me.apply.reason], [0, '不是本组的开发 2']);
});
