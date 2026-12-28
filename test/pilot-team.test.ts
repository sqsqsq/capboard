// 2.1.0 角色交接：全量测试的人力、各角色首页写清在等谁、指定 SE 分工。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { act } from '../src/plan/act.ts';
import { calc } from '../src/plan/calc.ts';
import { within } from '../src/plan/ctx.ts';
import { q } from '../src/plan/query.ts';
import { sayer } from '../src/plan/say.ts';
import type { Id, State } from '../src/plan/types.ts';
import { board, start, type Body } from './support/board.ts';
import { startPages } from './support/pages.ts';

type B = ReturnType<typeof board>;
interface Item { code: string; title: string; why: string; acts: { type: string; label: string; payload: Body }[] }
/** 换一个人接着用同一份数据 */
const as = (b: B, me: Id): B => board(undefined, { me, from: b.state, on: false });
const look = (state: State, me: Id) => within({ state, me: state.people[me] }, () => {
  const h = q.home() as unknown as { todo: Item[]; watch: Item[]; doing: Item[] };
  return { ...h, all: [...h.todo, ...h.watch], boss: Object.values(q.boss()?.rows ?? {}).flat() };
});
const view = (b: B, type: string, payload: Body, set: Body = {}) => within(b.ctx(), () => {
  const r = act.preview(type, { ...act.form(type, payload).vals, ...set });
  return { ...r, errors: (r as { errors: { text: string }[] }).errors.map((e) => e.text) };
});

/** 两列火车各一班，全量测试 6 个工作日、6 人天，错开两天：4 月 6～13 日和 8～15 日，重叠 4 个工作日，都由测试 2 测 */
function twoShifts(first: number, second?: number) {
  const b = board(undefined, { me: 'dm', on: false }), ids: Id[] = [];
  for (const [name, release] of [['试点一', '2027-04-15'], ['试点二', '2027-04-19']] as const) {
    b.save('train.add', {}, undefined, { name, later: true, crowd: false, crowdDays: 0, testDays: 6, testPd: 6 });
    const { id } = Object.values(b.state.trains).at(-1)!;
    b.save('shift.add', { trainId: id }, undefined, { no: '1.0', release });
    ids.push(calc(b.state).shiftsOf(id)[0].id);
  }
  const rows = (ratio: number, pd = 6) => ({ rows: [{ groupId: 'gta', kind: '全量测试', pd, people: [{ id: 't2', ratio }] }] });
  const lead = as(b, 'tl');
  lead.save('full.set', { shiftId: ids[0] }, undefined, rows(first));
  if (second) lead.save('full.set', { shiftId: ids[1] }, undefined, { ...rows(second), reason: '两班同期' });
  return { b: lead, ids, rows };
}

test('P50 两班全量测试共用一人：各 50% 不提醒；改成 100% 加 50%，预览写清哪几天、共几个工作日、从多少到多少', () => {
  const { b, ids, rows } = twoShifts(50, 50), over = (k: B) => calc(k.state).overs('person', 't2');
  assert.deepEqual(over(b), []);
  const said = JSON.stringify(view(b, 'full.set', { shiftId: ids[0] }, rows(100)).changes);
  assert.match(said, /测试 2：4 月 8～13 日（共 4 个工作日）每天投入 100% → 150%，超出上限 50 个百分点/);
});

test('P51 超额以后，测试组长、测试经理、开发经理都看到是哪两班、哪几天，组长和测试经理点开就是全量测试安排', () => {
  const { b, ids } = twoShifts(100, 50), says = /共 4 个工作日，试点一 · 1\.0、试点二 · 1\.0 的全量测试重叠/;
  for (const me of ['tl', 'tm']) {
    const l = look(b.state, me).all.filter((i) => i.title.includes('测试 2') && i.title.includes('150%'));
    assert.equal(l.length, 1, me);
    assert.match(l[0].title, /4 月 8～13 日/);
    assert.match(l[0].why, says);
    assert.deepEqual([l[0].acts[0].type, l[0].acts[0].payload], ['full.set', { shiftId: ids[0] }]);
  }
  const [row, more] = look(b.state, 'dm').boss.filter((r) => r.kind === 'over' && r.title.includes('测试 2'));
  assert.ok(row && !more);
  assert.match(row.why, says);
});

test('P52 降了投入就少 3 人天；补人能补上，直接把总工作量改小要写原因，写进回执和日志；投入比工作量多的提醒', () => {
  const { b, ids, rows } = twoShifts(100), shiftId = ids[0], gap = (k: B) => within(k.ctx(), () => q.shift(shiftId)!.full!.short);
  assert.equal(gap(b), 0);
  b.save('full.set', { shiftId }, undefined, rows(50));
  assert.equal(gap(b), 3);
  const cut = { testPd: 3, ...rows(50, 3) };
  assert.ok(view(b, 'full.set', { shiftId }, cut).errors.some((x) => /6 → 3 人天，请填写下调的原因/.test(x)));
  const done = b.save('full.set', { shiftId }, undefined, { ...cut, reason: '去掉重复用例' });
  assert.ok(done.changes.some((x) => /6 → 3 人天.*下调原因：去掉重复用例/.test(x)), done.changes.join('\n'));
  assert.equal(gap(b), 0);
  assert.ok(view(b, 'full.set', { shiftId }, rows(100, 3)).warnings.some((x) => /测试一组：人员投入合计 6 人天，比本组的 3 人天多 3 人天/.test(x)));

  const k = twoShifts(50).b, two = { rows: [{ groupId: 'gta', kind: '全量测试', pd: 6, people: ['t2', 't3'].map((id) => ({ id, ratio: 50 })) }] };
  k.save('full.set', { shiftId }, undefined, two);
  assert.equal(within(k.ctx(), () => q.shift(shiftId)!.full!.short), 0);
  // 建班、改班次那里也能改总工作量，同一条规矩
  assert.ok(view(as(k, 'dm'), 'shift.edit', { shiftId }, { testPd: 3 }).errors.some((x) => /请填写下调的原因/.test(x)));
});

test('P53 排进全量测试的人，首页写清哪班、哪几天、每天多少、谁安排的；快到了才写', async (t) => {
  const { b, ids } = twoShifts(50), of = (on: string) => look({ ...b.state, today: on } as State, 't2').doing.filter((i) => i.code === 'crew');
  assert.deepEqual(of('2027-03-04'), []);
  const [soon] = of('2027-04-01'), [now] = of('2027-04-08');
  assert.deepEqual([soon.title, now.title], ['试点一 · 1.0 全量测试：即将开始', '试点一 · 1.0 全量测试：进行中']);
  assert.equal(now.why, `4 月 6～13 日，每天 50%，由${b.state.people.tl.name}安排`);
  assert.equal(b.state.shifts[ids[0]].fullBy, 'tl');

  // 2.0 的数据没记谁安排的，写本组组长
  const pages = await startPages(t, { prepare: (s) => { Object.assign(s, structuredClone(b.state), { today: s.today }); s.shifts[ids[0]].base = '2027-03-16'; delete s.shifts[ids[0]].fullBy; } });
  await pages.as('t2');
  assert.match(pages.go('#/home').text, /试点一 · 1\.0 全量测试：即将开始\n3 月 .+，每天 50%，由测试组长甲安排/);
});

const NEW = { name: '消息多端同步', contents: [{ name: '', targets: [{ trainId: 'am', shiftId: 'am-9.4' }] }], scopeTBD: false };
const made = (b: B) => Object.values(b.state.demands).at(-1)!;

test('P54 提需求时可以直接交给一位 SE：只通知他、只有他的首页有这条，SE 组长看得到在等谁，能改派', () => {
  const ses = (s: State) => Object.values(s.people).filter((p) => p.active && p.roles.includes('SE')).map((p) => p.id);
  const from = structuredClone(start);
  from.people.dev8.roles = ['SE'];
  const b = board(undefined, { me: 'pm1', on: false, from });
  assert.ok(ses(b.state).length >= 2);
  const lead = Object.values(b.state.people).find((p) => p.active && p.roles.includes('SE 组长'))!.id;
  const mine = (k: B, me: Id) => look(k.state, me).all.filter((i) => i.title.startsWith('消息多端同步'));

  assert.ok(b.save('demand.create', {}, undefined, NEW).changes.includes('未指定 SE：由 SE 组长安排，或任一 SE 接手分工'));
  assert.equal(made(b).seId, undefined);
  assert.deepEqual(mine(b, lead)[0].acts.map((x) => x.type), ['work.split', 'demand.se']);
  assert.equal(mine(b, 'se1').length, 1, '没指定的，SE 都能分');

  const c = as(b, lead), { id } = made(c);
  assert.deepEqual([c.can('demand.se', { demandId: id }).ok, c.can('demand.se', { demandId: id }, 'pm1').ok, c.can('demand.se', { demandId: id }, 'tl').ok], [true, false, false]);
  assert.deepEqual(view(c, 'demand.se', { demandId: id }, { seId: 'dev1' }).errors, ['请选择名单中的 SE']);
  c.save('demand.se', { demandId: id }, undefined, { seId: 'se1' });
  assert.equal(mine(c, 'se1')[0].acts[0].type, 'work.split');
  assert.deepEqual(mine(c, 'dev8'), []);
  assert.deepEqual([mine(c, lead)[0].title, mine(c, lead)[0].acts[0].type], [`消息多端同步 · 待 ${c.state.people.se1.name} 分工`, 'demand.se']);
  assert.ok(look(c.state, 'dm').boss.some((r) => r.kind === 'split' && r.who.includes(c.state.people.se1.name)), '开发经理看到的也是这一位');

  c.save('demand.se', { demandId: id }, undefined, { seId: 'dev8' });
  assert.deepEqual([mine(c, 'se1').length, mine(c, 'dev8').length], [0, 1]);
  // 指定的人停用了，照没指定的办，不会没人管
  const gone = structuredClone(c.state);
  gone.people.dev8.active = false;
  assert.equal(look(gone, 'se1').all.filter((i) => i.title.startsWith('消息多端同步')).length, 1);
});

test('P55 指定的 SE 说不清可以退回产品，别的 SE 退不了；补充以后还是这条需求、还是他分', () => {
  const b = board(undefined, { me: 'pm1', on: false });
  b.save('demand.create', {}, undefined, { ...NEW, seId: 'se1' });
  const { id } = made(b), n = Object.keys(b.state.demands).length, se = as(b, 'se1'), mine = (k: B, me: Id) => look(k.state, me).all.filter((i) => i.title.startsWith('消息多端同步'));
  const free = structuredClone(b.state);
  delete free.demands[id].seId;
  assert.equal(board(undefined, { me: 'se1', on: false, from: free }).can('demand.back', { demandId: id }).ok, false);
  se.save('demand.back', { demandId: id }, undefined, { reason: '没写哪几端' });
  assert.match(mine(se, 'se1')[0].title, /已退回，待产品甲补充/);
  assert.equal(mine(se, 'se1')[0].acts.length, 0);
  const [back] = mine(se, 'pm1');
  assert.match(back.why, /没写哪几端，最迟 .+（9\.4 封版）/);

  const pm = as(se, 'pm1');
  pm.save('demand.edit', { demandId: id }, undefined, { background: '安卓、iOS、云侧' });
  assert.deepEqual([Object.keys(pm.state.demands).length, pm.state.demands[id].seId, pm.state.demands[id].back], [n, 'se1', undefined]);
  assert.equal(mine(pm, 'se1')[0].acts[0].type, 'work.split');
});

test('P56 等待的都写到人：产品的延期、未排期，开发的前序任务、超额，SE 的共用任务，测试经理的待分配', () => {
  const who = (state: State, me: Id, code: string) => look(state, me)[code === 'wait' ? 'doing' : 'all'].filter((i) => i.code === code).map((i) => `${i.title}｜${i.why}`);
  const s = start;
  const named = [...Object.values(s.people).map((p) => p.name)], has = (l: string[]) => {
    assert.ok(l.length > 0);
    for (const x of l) assert.ok(named.some((n) => x.includes(n)) || /待回复/.test(x), x);
  };
  for (const [me, code] of [['pm1', 'late'], ['pm1', 'unplanned'], ['se1', 'shared'], ['dev3', 'busy'], ['dev3', 'wait'], ['tm', 'un']] as const) has(who(s, me, code));
});

test('P57 本人管的火车没有后续班次：首页一条待办，点开批量新增；归档和新增分开写；准备清单同一个入口，不重复', () => {
  const b = board(undefined, { me: 'dm', on: false });
  b.save('train.add', {}, undefined, { name: '试点线', later: true, managers: ['dm'] });
  const { id } = Object.values(b.state.trains).at(-1)!, h = look(b.state, 'dm');
  const l = h.all.filter((i) => i.title.startsWith('试点线'));
  assert.deepEqual(l.map((i) => [i.title, i.acts[0].type, i.acts[0].payload]), [['试点线：暂无后续班次', 'shift.many', { trainId: id }]]);
  const [row, more] = h.boss.filter((r) => r.title.startsWith('试点线'));
  assert.deepEqual([row.title, row.act!.type, more], ['试点线：暂无后续班次', 'shift.many', undefined]);
  b.save('shift.many', { trainId: id, firstNo: '1.0', count: 2 });
  assert.deepEqual(look(b.state, 'dm').all.filter((i) => i.code === 'noshift'), []);
});

test('P58 没有要办的：自己提的在等谁写出来；什么都没有的照旧是空的', () => {
  const s = structuredClone(start);
  s.people.pm9 = { ...s.people.pm1, id: 'pm9', name: '产品新' };
  assert.deepEqual(look(s, 'pm9').all, []);
  const b = board(undefined, { me: 'pm9', on: false, from: s });
  b.save('demand.create', {}, undefined, { ...NEW, seId: 'se1' });
  const { watch, todo } = look(b.state, 'pm9'), c = calc(b.state), S = sayer(c);
  assert.equal(todo.length, 0);
  assert.equal(watch.length, 1);
  assert.match(watch[0].why, new RegExp(`待 ?${S.person('se1')} ?分工`));
});

test('P59 窄窗口里宽抽屉排成一列；提需求的表单能选由谁分工', async (t: TestContext) => {
  const css = await readFile('src/web/css/base.css', 'utf8'), at = css.indexOf('@media (max-width: 899px)');
  assert.ok(at > css.indexOf('.dw.wide .dw-im {'), '要写在两列的后面才盖得住');
  const pages = await startPages(t);
  await pages.as('pm1');
  assert.match(pages.form('demand.create', {}).text, /不指定，由 SE 组长安排或 SE 接手/);
});
