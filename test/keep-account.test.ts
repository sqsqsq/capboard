// 旧用例补测：等级和角色怎么管人，等级变了页面怎么跟；改人员、加入、审批的抽屉里各写什么。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { State } from '../src/plan/types.ts';
import { board } from './support/keep.ts';
import { pickRows } from '../src/web/entry-view.ts';
import { startPages, type Shown } from './support/pages.ts';
import { startServer, type Setup } from './support/server.ts';

/** 统一账号，演示数据里每个人的工号就写编号，adm 是配置里的管理员。 */
const unified = (prepare?: (state: State) => void): Setup => ({
  accounts: { admins: ['adm'] },
  prepare: (state) => { for (const one of Object.values(state.people)) one.empNo = one.id; prepare?.(state); },
});
/** 抽屉里能勾的角色：写的字、是不是勾不动。 */
const boxes = (form: Shown) => form.all('div', ({ props }) => props.class === 'team-roles').flatMap((box) => box.all('label')).map((one) => [one.text, !!one.all('input')[0].props.disabled] as const);

test('A-15 同一级里分本人和别人：产品只改得了自己提的需求；任务没指定负责人时，组长降到 2 级也能开始，同组别人不行', async (t) => {
  const open = (state: State) => { for (const id of ['K1002', 'K1103']) Object.assign(state.tasks[id], { state: '等开始', people: ['t1'], count: 1, ratio: 100, after: [], startOn: '2027-03-04' }); };
  const b = await board(t, { prepare: open });
  await b.no(/由提出人产品乙处理.*当前身份为 1 级/, 'pm1', 'demand.edit', { demandId: 'D9' }, { desc: '改' }, 403);
  await b.go('pm2', 'demand.edit', { demandId: 'D9' }, { desc: '改' });
  await b.go('adm', 'level.set', {}, ({ levels }) => ({ levels: { ...levels, 测试组长: 2 }, reason: '试' }));
  assert.equal(b.state.tasks.K1002.ownerId, null);
  await b.no(/也可由测试一组的组长办理（测试组长甲）/, 't3', 'task.start', { taskId: 'K1002' }, {}, 403);
  await b.go('tl', 'task.start', { taskId: 'K1002' });
  assert.equal(b.state.tasks.K1002.state, '进行中');
});

test('A-19 H-26 角色只有 5 级能改，3、4 级从接口改也拦；清空以后马上是 0 级、什么都写不了；两种登录一样', async (t) => {
  for (const setup of [{}, unified()]) {
    const b = await board(t, setup);
    for (const who of ['tl', 'dma']) {
      const { status, body } = await b.s.act('person.edit', { personId: 'dev5', roles: ['开发', '开发经理'] }, who);
      assert.deepEqual([status, body.error.details.need], [403, 5]);
    }
    await b.s.done('person.edit', { personId: 'dla', roles: [] }, 'adm');
    await b.refresh();
    assert.deepEqual([b.state.people.dla.roles, (await b.s.call('/session', 'dla')).body.level], [[], 0]);
    assert.equal((await b.s.act('demand.create', { name: '试一条', kind: '需求' }, 'dla')).status, 403);
  }
});

test('A-19 没有角色的人被拦时，写得出现在是 0 级，不留一对空括号', async (t) => {
  const b = await board(t, { prepare: ({ people }) => { people.dev5.roles = []; } });
  const { message } = (await b.s.act('demand.create', { name: '试一条', kind: '需求' }, 'dev5')).body.error;
  assert.match(message, /当前身份为 0 级/);
  assert.doesNotMatch(message, /（\s*）/);
});

test('T-05 最后一班没上车、后面再没有班次：存得进，候选留空，需求页写后续班次待安排', async (t) => {
  const b = await board(t), last = 'a8-8.10';
  await b.go('dm', 'plan.set', {}, { items: [{ targetId: 'T5a', shiftId: last }], reason: '晚两班' });
  const page = () => JSON.stringify(b.see('pm2', (q) => q.demand('D5'))), word = /后续班次待安排/;
  assert.doesNotMatch(page(), word);
  await b.to(b.c.shift[last].seal);
  await b.go('dm', 'shift.board', { shiftId: last }, ({ items }: { items: { targetId: string }[] }) => ({ items: items.map((one) => ({ ...one, how: one.targetId === 'T5a' ? '不上' : '先不定' })), reason: '没合入' }));
  const miss = b.state.targets.T5a.misses.at(-1)!;
  assert.deepEqual([miss.shiftId, miss.nextId, miss.candId], [last, null, null]);
  assert.match(page(), word);
});

test('K-14 急的排进这一班、原来的让到后一班，一次存：预览不写，两条同一个原因，提出人只收一条，让的那条预计跟着变', async (t) => {
  const b = await board(t), set = { items: [{ targetId: 'T6', shiftId: 'im-9.1' }, { targetId: 'T31', shiftId: 'im-9.2' }], reason: '急的先做' };
  const at = await b.s.store.currentVersion(), had = (await b.notices('pm1')).length;
  await b.preview('dm', 'plan.set', {}, set);
  assert.equal(await b.s.store.currentVersion(), at);
  await b.go('dm', 'plan.set', {}, set);
  assert.equal(await b.s.store.currentVersion(), at + 1);
  assert.deepEqual(['T6', 'T31'].map((id) => { const { plan, plans } = b.state.targets[id]; return [plan, plans.at(-1)!.reason, b.c.target[id].forecast]; }), [['im-9.1', '急的先做', 'im-9.1'], ['im-9.2', '急的先做', 'im-9.2']]);
  assert.equal((await b.notices('pm1')).length, had + 1);
});

test('A-20 选人模式改人员：5 级能勾十个角色、每个写几级；不到 5 级角色只看，工号照样能填', async (t) => {
  const pages = await startPages(t), edit = { personId: 'dev5' };
  await pages.as('adm');
  const all = boxes(pages.form('person.edit', edit));
  assert.deepEqual([all.length, all.every(([, off]) => !off)], [10, true]);
  for (const text of ['产品1 级', '开发2 级', '测试经理3 级', '开发经理4 级', '管理员5 级']) assert.ok(all.some(([one]) => one === text), text);
  await pages.as('dma');
  const low = pages.form('person.edit', edit);
  assert.deepEqual(boxes(low), []);
  assert.match(low.text, /调整角色请联系管理员/);
  assert.doesNotMatch(low.text, /调整工号请联系管理员/);
});

test('A-20 H-25 统一账号改人员：“管理员”勾不动，写明由服务配置指定；不到 5 级工号、角色都只看，加人时工号照样能填', async (t) => {
  const pages = await startPages(t, unified()), edit = { personId: 'dev5' };
  await pages.as('adm');
  assert.deepEqual(boxes(pages.form('person.edit', edit)).filter(([, off]) => off), [['管理员由服务配置指定', true]]);
  assert.doesNotMatch(pages.form('person.edit', edit).text, /调整工号请联系管理员/);
  await pages.as('dma');
  const low = pages.form('person.edit', edit);
  assert.deepEqual(boxes(low), []);
  assert.match(low.text, /调整角色请联系管理员/);
  assert.match(low.text, /dev5\s*调整工号请联系管理员/);
  assert.doesNotMatch(pages.form('person.add', {}).text, /调整工号请联系管理员/);
});

test('A-21 开着的页面上等级被改低：没刷新就存，被拒绝并写现在几级；页面一拉到新数据按钮就收起来，本人收到通知', async (t) => {
  const pages = await startPages(t), { act, client, server } = pages, off = { date: '2027-03-10', work: false, reason: '停电' };
  await pages.as('dla');
  assert.equal(act.can('calendar.set', {}).ok, true);
  await server.done('level.set', { levels: { 开发组长: 3 }, reason: '试' }, 'adm');
  const late = await client.commit('calendar.set', off);
  assert.ok(!late.ok);
  assert.match(`${late.trouble.title}${late.trouble.text}`, /需 4 级权限.*当前身份为 3 级/);
  await client.pull();
  assert.equal(act.can('calendar.set', {}).ok, false);
  const { notices } = (await server.call('/notices', 'dla')).body;
  assert.equal(notices.filter(({ text }: { text: string }) => text === '你的权限等级已由 4 级调整为 3 级').length, 1);
});

test('H-29 请假改的入口在这个人的页面上：已经开始的写“提前结束”，没开始的写“撤销”；回执过一会儿只收成一行，点关闭才走', async (t) => {
  const pages = await startPages(t, { prepare: ({ people }) => { people.dev7.leaves = [{ id: 'lv9', from: '2027-03-03', to: '2027-03-08', why: '' }]; } });
  await pages.as('dla');
  const ways = (id: string) => (pages.acts(`#/team/person/${id}`) as { type: string; label?: string }[]).filter(({ type, label }) => /^leave\.(edit|remove)$/.test(type) && label).map(({ label }) => label);
  assert.deepEqual([ways('dev7'), ways('dev8')], [['调整', '提前结束'], ['调整', '撤销']]);
  let shut = 0;
  const slip = pages.paint(pages.U.C.Receipt, { title: '已登记请假', changes: ['每天减少 100% 的单人投入'], onClose: () => { shut += 1; }, mini: true });
  assert.match(slip.text, /已登记请假/);
  const [close] = slip.all('button', ({ props }) => props['aria-label'] === '关闭回执');
  (close.props.onClick as () => void)();
  assert.equal(shut, 1);
});

test('H-35 H-21 加入看板的框：现有的组都能选、也能先不定；选了角色就写哪个立即生效、哪个要批、提交后通知谁；被驳回过的写明原因', async (t) => {
  const pages = await startPages(t, unified()), { server, client, act } = pages, who: [string, string] = ['V600', '新人甲'];
  // 还没加入的人名单里没有，as 会说找不到，账号已经换过去了
  await assert.rejects(pages.as(who as never));
  assert.equal(client.session().account?.name, '新人甲');
  assert.match(pages.form('apply.submit', {}).text, /所在的组\n不确定，加入后再安排\nSE 组\n客户端组\n云服务组/);
  const seen = act.preview('apply.submit', { empNo: 'V600', name: '新人甲', roles: ['开发', '开发组长'], groupId: 'gcl', approveFrom: 3 });
  assert.deepEqual([seen.changes, seen.notify.map(({ name }: { name: string }) => name)], [['已生效的角色：开发', '待批的角色：开发组长'], ['开发组长甲', '管理员甲']]);

  assert.equal((await server.call('/join', who, { roles: ['开发组长'], groupId: 'gcl' })).status, 200);
  const { state } = await server.state('adm');
  await server.done('apply.reject', { applyId: Object.keys(state.applies).at(-1), reason: '先熟悉一段时间' }, 'adm');
  await client.start();
  const { text } = pages.form('apply.submit', {});
  assert.match(text, /上次申请未通过：先熟悉一段时间/);
  assert.match(text, /待批的角色：开发组长\n提交后通知：管理员甲/, '角色照上次的填好了');
});

test('H-24 H-35 管理员看待批的申请：写已生效的角色、想进哪个组、附言，重名的提醒核对；批准抽屉默认进申请时选的组，写明批完几级；先不分组的通知组长', async (t) => {
  const pages = await startPages(t, unified()), { server } = pages;
  for (const [as, roles, reason] of [[['V600', '新人甲'], ['开发', '开发组长'], '从别的部门调来'], [['V601', '开发 6'], ['开发组长'], ''], [['V602', '新人乙'], ['开发组长'], '']] as const)
    assert.equal((await server.call('/join', as as [string, string], { roles, groupId: 'gsv', reason })).status, 200);
  await pages.as('adm');
  const { text } = pages.go('#/settings/roles');
  assert.match(text, /新人甲申请加入\n3 月 4 日申请，角色：开发组长。已生效：开发。希望加入云服务组。附言：从别的部门调来/);
  assert.match(text, /开发 6 申请加入\n.+\n名单中已有同名人员，批准时请核对是否为同一个人/);
  const { state } = await server.state('adm');
  const applyId = Object.keys(state.applies).at(-1)!, drawer = pages.form('apply.approve', { applyId }).text;
  assert.match(drawer, /^批准申请：新人乙\n申请角色：开发组长\n批准后权限等级为 4 级/);
  assert.match(drawer, /角色：开发组长，权限等级 4 级\n所属组：云服务组\n保存后通知：新人乙\n/);
  const later = pages.act.preview('apply.approve', { applyId, roles: ['开发组长'], groupId: null });
  assert.deepEqual(later.notify.map(({ name }: { name: string }) => name).toSorted(), ['开发组长乙', '新人乙'].toSorted(), '先不分组的，叫所选组的组长来分');
});

test('H-08 选身份时工号也能搜：没选身份也拿得到名单上的工号', async (t) => {
  const s = await startServer(t, { prepare: ({ people }) => { people.dev1.empNo = 'T101'; } });
  const { people } = (await s.call('/session')).body, { state } = (await s.call('/state')).body;
  const found = pickRows(people.map((one: { id: string }) => ({ ...one, empNo: state.people[one.id]?.empNo })), 't101');
  assert.deepEqual(found.flatMap(({ rows }) => rows.map(({ id }) => id)), ['dev1']);
});
