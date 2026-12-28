// 2.1.0 最终检视的七项反例：各自留一条，改回去就会失败。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, simulate } from '../src/plan/act.ts';
import { calc } from '../src/plan/calc.ts';
import { within } from '../src/plan/ctx.ts';
import { q } from '../src/plan/query.ts';
import type { Diff, Id, Need, State, Task } from '../src/plan/types.ts';
import { board, start, type Body } from './support/board.ts';
import { flat, type Paper } from './support/source.ts';

type B = ReturnType<typeof board>;
const L = <V>(o: Record<string, V>): V[] => Object.values(o);
const form = (b: B, type: string, payload: Body) => within(b.ctx(), () => act.form(type, payload)) as unknown as { vals: any; opts: any; now: string[] };
const look = (b: B, type: string, payload: Body, set: Body = {}) => within(b.ctx(), () => {
  const { errors, warnings } = act.preview(type, { ...act.form(type, payload).vals, ...set }) as { errors: { text: string }[]; warnings: string[] };
  return { errors: errors.map((e) => e.text).join('；'), warnings: warnings.join('；') };
});
/** 换个人接着办：存下来再读出来的那一份 */
const as = (b: B | State, me: Id) => board(undefined, { me, from: JSON.parse(JSON.stringify('state' in b ? b.state : b)) });
const made = (change: (s: State) => void): State => { const s = structuredClone(start); change(s); return s; };

test('P67 换班的几个入口都一样：原班的合入不算数、做过的测试重新核实；先取消再排、封版当场改班也算，排回原班的不误清', () => {
  const at = (b: B) => { const { plan, merged, recheck } = b.state.targets.T5; return [plan, !!merged, recheck?.from]; };
  const how = (b: B) => form(as(b, 'dm'), 'shift.board', { shiftId: 'am-9.4' }).vals.items.find((i: { targetId: Id }) => i.targetId === 'T5')?.how;
  const put = (b: B, shiftId: Id | null) => b.save('plan.set', { items: [{ targetId: 'T5', shiftId }] }, undefined, { items: [{ targetId: 'T5', shiftId }], reason: '试' });
  const moved = ['am-9.4', false, 'am-9.3'];

  // 直接改
  let b = board(undefined, { me: 'dm' });
  assert.match(put(b, 'am-9.4').changes.join(), /须重新登记合入，原测试结论待核实/);
  assert.deepEqual([at(b), how(b)], [moved, '先不定']);
  // 先取消排期，再排
  b = board(undefined, { me: 'dm' });
  put(b, null);
  assert.equal(at(b)[1], true, '只是取消，还不知道去哪班');
  const back = as(b, 'dm');
  put(back, 'am-9.3');
  assert.deepEqual(at(back), ['am-9.3', true, undefined], '排回原来那班，登记和结论都还算');
  put(b, 'am-9.4');
  assert.deepEqual(at(b), moved);
  // 没登记过合入、只做过测试的
  b = as(made((s) => { s.targets.T5.merged = null; }), 'dm');
  put(b, 'am-9.4');
  assert.deepEqual(at(b), moved);
  // 封版时不上车，当场改到后一班
  const s = structuredClone(start);
  s.today = calc(s).shift['am-9.3'].seal;
  b = board(undefined, { me: 'dm', from: s });
  const { vals } = form(b, 'shift.board', { shiftId: 'am-9.3' });
  b.save('shift.board', { shiftId: 'am-9.3' }, undefined, {
    reason: '试', items: vals.items.map((i: { targetId: Id }) => ({ ...i, how: i.targetId === 'T5' ? '不上' : '先不定', nextId: i.targetId === 'T5' ? 'am-9.4' : null }))
  });
  assert.deepEqual(at(b), moved);
  // 重新登记以后才算
  b.save('target.merge', { targetIds: ['T5'] });
  assert.deepEqual([b.state.targets.T5.merged?.shiftId, how(b)], ['am-9.4', '上车']);
});

test('P67 没上车、先不改计划的，后来为后一班登记的合入算后一班的；升级前换过班的旧登记，按登记那天排在哪班算', () => {
  const how = (b: B) => form(as(b, 'dm'), 'shift.board', { shiftId: 'am-9.4' }).vals.items.find((i: { targetId: Id }) => i.targetId === 'T5')?.how;
  const put = (b: B, shiftId: Id) => b.save('plan.set', { items: [{ targetId: 'T5', shiftId }] }, undefined, { items: [{ targetId: 'T5', shiftId }], reason: '试' });
  const day = calc(start).shift['am-9.3'].seal, late = made((s) => {
    s.today = day;
    s.targets.T5.merged = null;
    s.targets.T5.misses = [{ shiftId: 'am-9.3', on: day, by: 'dm', reason: '没做完', nextId: null, candId: 'am-9.4' }];
    for (const k of L(s.tasks)) if (k.serves.includes('T5') && k.state !== '已取消') Object.assign(k, { state: '已完成', doneOn: s.today });
  });
  for (const [payload, at] of [[{ shiftId: 'am-9.4' }, 'am-9.4'], [{ targetIds: ['T5'] }, null]] as const) {
    const b = as(late, 'dm');
    b.save('target.merge', payload, undefined, { targetIds: ['T5'] });
    assert.deepEqual([b.state.targets.T5.merged?.shiftId, how(b)], [at, '上车']);
    put(b, 'am-9.4');
    assert.deepEqual([b.state.targets.T5.merged?.shiftId, b.state.targets.T5.recheck?.from, how(b)], ['am-9.4', undefined, '上车']);
  }
  const old = (on: string) => as(made((s) => {
    const step = { release: null, by: 'dm', reason: '' };
    Object.assign(s.targets.T5, { plan: 'am-9.4', merged: { on, by: 'dm' }, plans: [{ ...step, shiftId: 'am-9.3', on: '2027-02-01' }, { ...step, shiftId: 'am-9.4', on: '2027-03-01' }] });
  }), 'dm');
  assert.deepEqual([how(old('2027-02-20')), how(old('2027-03-01')), how(old('2027-03-02'))], ['先不定', '先不定', '上车']);
  const back = old('2027-02-20');
  put(back, 'am-9.3');
  assert.equal(back.state.targets.T5.merged?.shiftId, 'am-9.3', '换回登记时那一班，登记还算');
});

/** K9 是引入时又带出来的一条，和 K104 其实是同一件事；X 等着它 */
const twin = (need: Partial<Need> = {}, more?: (s: State) => void) => made((s) => {
  s.tasks.K9 = {
    ...structuredClone(s.tasks.K104), id: 'K9', name: '又带出来的同步接口', arNos: ['AR-9X'], groupId: 'gsv', people: [], count: 0, ownerId: null, state: '等分配', reply: null, asks: [], segs: [],
    plan: null, firstPlan: null, plans: [], startOn: null, startedOn: null, leftFrom: null, after: [], had: { by: 'se1', on: s.today }
  } as Task;
  s.ars['AR-9X'] = { ...structuredClone(s.ars['AR-5117']), no: 'AR-9X' };
  s.needs.X = { id: 'X', upKind: 'task', upId: 'K9', cond: '接口可联调', scope: '', downTargetIds: ['T111'], blockTaskIds: ['K1103'], by: 'se1', on: s.today, past: [], ...need } as Need;
  more?.(s);
});
const ENTRY = {
  接管关联: (s: State) => ({ b: as(s, 'dlb'), type: 'work.check', payload: { taskIds: ['K9'] }, set: { items: [{ taskId: 'K9', how: '关联', sameId: 'K104' }] } }),
  分工关联: (s: State) => {
    delete s.tasks.K9.had;
    s.tasks.K9.groupId = null;
    const b = as(s, 'se1'), { rows } = form(b, 'work.split', { demandId: 'D1' }).vals;
    return { b, type: 'work.split', payload: { demandId: 'D1' }, set: { rows: rows.filter((r: Task) => r.id === 'K9').map((r: Task) => ({ ...r, same: 'K104' })) } };
  }
};

test('P68 关联到已有任务：等着它的依赖跟着改过去，两个入口一样；已有同一条的合并，会绕成一圈的不让存', () => {
  for (const [name, open] of Object.entries(ENTRY)) {
    const { b, type, payload, set } = open(twin());
    assert.match(look(b, type, payload, set).warnings, /关联后改为等待/, name);
    b.save(type, payload, undefined, set);
    const again = as(b, 'dev4'), up = () => { const c = calc(again.state); return c.links.filter((l) => l.needId === 'X').map((l) => [l.taskIds, l.done]); };
    assert.deepEqual([again.state.needs.X.upId, again.state.needs.X.past.map((p) => p.upId), up()], ['K104', ['K9'], [[['K104'], false]]], name);
    again.save('task.finish', { taskId: 'K104' }, undefined, { allDone: true });
    assert.deepEqual(up(), [[['K104'], true]], `${name}：做完以后下游才放行`);

    // 按 AR 写的依赖本来就跟着 AR 走
    const ar = open(twin({ upKind: 'ar', upId: 'AR-9X' }));
    ar.b.save(ar.type, ar.payload, undefined, ar.set);
    assert.deepEqual(calc(ar.b.state).upTasks(ar.b.state.needs.X).map((k) => k.id), ['K104'], name);

    // N1 已经写着 T31 等 K104
    const dup = open(twin({ downTargetIds: ['T31'], blockTaskIds: ['K302'], scope: '补拉' }));
    dup.b.save(dup.type, dup.payload, undefined, dup.set);
    assert.deepEqual([dup.b.state.needs.X, dup.b.state.needs.N1.blockTaskIds, dup.b.state.needs.N1.scope], [undefined, ['K302'], '补拉'], name);

    // K104 自己就在等 K1103，K1103 又等着 K9
    const loop = open(twin({}, (s) => { s.needs.Y = { ...structuredClone(s.needs.X), id: 'Y', upId: 'K1103', downTargetIds: ['T3'], blockTaskIds: ['K104'] }; }));
    assert.match(look(loop.b, loop.type, loop.payload, loop.set).errors, /形成循环依赖/, name);
  }
});

const four = ['SR-2203', 'SR-8221', 'SR-8222', 'SR-8223'];
/** T3、T4 都挂着 four 里的几张，其中 nos 改到下一班；另有一张 SR-2204 留在原班 */
const split = () => made((s) => {
  s.diffs = {};
  s.trains.im.managers = ['dm'];
  for (const no of four) s.srs[no] = { ...structuredClone(s.srs['SR-2203']), no, serve: ['T3', 'T4'] };
  s.srs['SR-2204'].serve = ['T3', 'T4'];
  for (const a of L(s.ars)) if (a.srNo === 'SR-2203') delete s.ars[a.no];
});
const turn = (b: B, trainId: Id, targetId: Id, shiftId: Id, nos: string[]) => {
  for (const no of nos) {
    const id = `${trainId}-${no}`;
    b.state.diffs[id] = {
      id, key: id, kind: '版本', on: b.state.today, status: '等处理', how: '', no, title: no, text: no, from: '', to: '', demandId: 'D1', targetIds: [targetId], taskIds: [], trainId, shiftId, versionId: 'v-and-9.4'
    } as Diff;
  }
  const ids = nos.map((no) => ({ diffId: `${trainId}-${no}` }));
  return { type: 'diff.handle', payload: { diffId: ids[0].diffId, moves: ids }, set: { how: '改计划', reason: '改版', shiftId, moves: ids, also: [] } };
};

test('P69 两列先后拆同一项内容：照编号认同一批 SR，换了次序也是同一项；差一张就分成两项，名称也分得清', () => {
  for (const [nos, n] of [[[...four].reverse(), 1], [four.filter((no) => no !== 'SR-8222'), 2]] as const) {
    const b = as(split(), 'dm'), old = new Set(Object.keys(b.state.contents));
    const go = (...a: [Id, Id, Id, string[]]) => { const { type, payload, set } = turn(b, ...a); b.save(type, payload, undefined, set); };
    go('am', 'T3', 'am-9.4', n === 1 ? four : four.slice(0, 3));
    go('im', 'T4', 'im-9.3', [...nos]);
    const cs = L(b.state.contents).filter((k) => !old.has(k.id)), gs = L(b.state.targets).filter((g) => cs.some((k) => k.id === g.contentId));
    assert.deepEqual([cs.length, new Set(cs.map((k) => k.name)).size, gs.map((g) => g.plan)], [n, n, ['am-9.4', 'im-9.3']], cs.map((k) => k.name).join('；'));
    // 每张单据在哪班，和各列自己改的一致
    for (const no of four) {
      const plans = b.state.srs[no].serve.map((i) => b.state.targets[i].plan).sort();
      assert.deepEqual(plans, [n === 1 || no !== 'SR-8223' ? 'am-9.4' : 'am-9.3', nos.includes(no) ? 'im-9.3' : 'im-9.2'], no);
    }
  }
});

test('P70 SR 自己也改了版，照样看它下面全部的 AR：有没改的、这次没查到的都不拆，写明是哪几张；整体迁移还能办，别的项照办', () => {
  const at = { by: 'dm', on: start.today, pull: 'p2' }, old = { ...at, pull: 'p1' };
  const b = as(made((s) => {
    split();
    Object.assign(s, { diffs: {} });
    s.srs['SR-2204'].got = at;
    const ar = s.ars['AR-5119'];
    s.ars['AR-5119'] = { ...ar, versionId: 'v-and-9.4', got: at };
    s.ars['AR-X2'] = { ...structuredClone(ar), no: 'AR-X2', got: at };
    s.ars['AR-X3'] = { ...structuredClone(ar), no: 'AR-X3', got: old };
  }), 'dm'), { type, payload, set } = turn(b, 'am', 'T3', 'am-9.4', ['SR-2204']);
  assert.match(look(b, type, payload, set).errors, /SR-2204 下的 AR-X2 未改至 [^，]*，AR-X3 未查询到新版本，待核实，同一 SR 不能分到两个班次/);
  const whole = as(b, 'dm');
  whole.save(type, payload, undefined, { ...set, moves: [{ diffId: 'am-SR-2204', whole: true }] });
  assert.equal(whole.state.targets.T3.plan, 'am-9.4');
  for (const no of ['AR-X2', 'AR-X3']) b.state.ars[no].versionId = 'v-and-9.4';
  b.save(type, payload, undefined, set);
  assert.deepEqual([b.state.targets.T3.plan, b.state.srs['SR-2204'].serve.map((i) => b.state.targets[i].plan)], ['am-9.3', ['am-9.4']]);
});

test('P70 同一目标两张 SR 一起改班，一张下面还有旧的 AR：完整的那张单独改，另一张留在原班继续待处理；都改好了才整体过去', () => {
  for (const [left, ids, split] of [['v-and-9.3', ['A', 'B'], true], ['v-and-9.3', ['B'], true], ['v-and-9.4', ['A', 'B'], false], ['v-and-9.4', ['B'], false]] as const) {
    const s = made((x) => {
      x.diffs = {};
      for (const r of L(x.srs)) r.serve = r.serve.filter((i) => i !== 'T3');
      for (const k of L(x.tasks)) k.serves = k.serves.filter((i) => i !== 'T3');
      for (const n of ['A', 'B']) {
        x.srs[`SR-${n}`] = { ...structuredClone(x.srs['SR-2204']), no: `SR-${n}`, versionId: 'v-and-9.4', serve: ['T3'] };
        x.ars[`AR-${n}`] = { ...structuredClone(x.ars['AR-5119']), no: `AR-${n}`, srNo: `SR-${n}`, versionId: 'v-and-9.4' };
        x.tasks[`K${n}`] = { ...structuredClone(x.tasks.K102), id: `K${n}`, srNo: `SR-${n}`, arNos: [`AR-${n}`], serves: ['T3'], versionId: 'v-and-9.3' };
      }
      x.ars['AR-A2'] = { ...structuredClone(x.ars['AR-A']), no: 'AR-A2', versionId: left };
    });
    const b = as(s, 'dm'), { type, payload, set } = turn(b, 'am', 'T3', 'am-9.4', ['SR-B']);
    turn(b, 'am', 'T3', 'am-9.4', ['SR-A']);
    const pick = { ...set, moves: ids.map((n) => ({ diffId: `am-SR-${n}` })) }, told = look(b, type, payload, pick).warnings.includes('SR-A 已是新版本，将一并改至');
    assert.equal(told, !split && ids.length === 1, '没选、但会一起过去的，保存前写明');
    b.save(type, payload, undefined, pick);
    const now = as(b, 'dm').state, got = ['A', 'B'].map((n) => [now.srs[`SR-${n}`].serve.map((i) => now.targets[i].plan), now.diffs[`am-SR-${n}`].status, now.tasks[`K${n}`].versionId]);
    const on = [['am-9.4'], '已处理', 'v-and-9.4'];
    assert.deepEqual(got, [split ? [['am-9.3'], '等处理', 'v-and-9.3'] : on, on], `${left} 选了 ${ids.join('、')}`);
  }
});

test('P71 从来源批量引入 200 条：SE 首页合成一件；自动带出的测试也算在内，分批登记、退回以后都还是一件', async () => {
  const own = { component: { name: 'IOSForA' }, version: { name: '1.0.10.300' } };
  const docs: Paper[] = Array.from({ length: 200 }, (_, i) => 3001 + i).flatMap((i) => [
    { type: 'RR', no: `RR-${i}`, name: `批量需求 ${i}` },
    { type: 'SR', no: `SR-${i}`, name: `批量需求 ${i}`, parent: `RR-${i}`, ...own },
    { type: 'AR', no: `AR-${i}`, name: `批量需求 ${i}`, parent: `SR-${i}`, ...own, work: { value: 2, unit: '人天' } }
  ]);
  const first = board(flat(docs), { me: 'dma', from: made((s) => { for (const t of L(s.tasks)) if (calc(s).loose(t)) t.state = '已取消'; }) });
  await first.bring('import.version', 'versions', { shiftId: 'ta-3' }, { byId: 'pm1', keepPlan: true });
  const b = as(first, 'se1'), free = () => L(b.state.tasks).filter((t) => calc(b.state).loose(t) && ['开发', '测试'].includes(t.phase));
  const mine = () => within(b.ctx(), () => q.home('se1', 'all')!.todo.filter((i) => i.id.startsWith('split:') && /批量需求|引入/.test(i.title))) as { title: string; why: string }[];
  const [devs, tests] = (['开发', '测试'] as const).map((p) => free().filter((t) => t.phase === p));
  assert.deepEqual([devs.length, tests.length, mine().map((i) => i.title)], [200, 200, ['400 项引入的工作待确认负责组']]);
  assert.match(mine()[0].why, /200 条需求，开发 200 项，测试 200 项/);
  const items = (l: Task[], groupId: Id) => l.map((t) => ({ taskId: t.id, groupId, how: '登记' }));
  assert.match(b.save('work.hand', {}, undefined, { items: items(devs.slice(0, 20), 'gcl') }).changes.join(), /其余 380 项归属待定（开发 180 项，测试 200 项）/);
  assert.deepEqual(mine().map((i) => i.title), ['380 项引入的工作待确认负责组']);
  assert.match(mine()[0].why, /另有 20 项已登记，待组长核实投入/);
  // 开发都登记完，只剩测试，也还是一件
  b.save('work.hand', {}, undefined, { items: items(devs.slice(20), 'gcl') });
  assert.deepEqual(mine().map((i) => i.title), ['200 项引入的工作待确认负责组']);
  b.save('work.hand', {}, undefined, { items: items(tests, 'gta') });
  assert.deepEqual(mine(), []);
  // 组长退回的几十项测试，回到同一件里
  for (const t of tests.slice(0, 30)) Object.assign(b.state.tasks[t.id], { reply: { how: '退回', readyOn: null, reason: '不是本组的', on: b.state.today, by: 'tl' }, had: undefined });
  assert.deepEqual(mine().map((i) => i.title), ['30 项引入的工作待确认负责组']);
  assert.match(mine()[0].why, /其中 30 项由组长退回/);
});

test('P72 核实投入只有本组能办：别的组长、测试经理打不开，夹带别组的整次不存；没有组长时由上面的人办，管理员代办通知组长', () => {
  const s = twin(), set = { items: [{ taskId: 'K9', how: '退回', reason: '不是本组的' }] }, payload = { taskIds: ['K9'] };
  for (const me of ['dla', 'tl', 'tm', 'dm']) {
    const b = as(s, me);
    assert.match(b.can('work.check', payload).reason, /由云服务组.*核实投入/, me);
    assert.match(look(b, 'work.check', payload, set).errors, /由云服务组.*核实投入/, `${me} 直接发也不行`);
    assert.match(b.can('task.assign', { taskId: 'K9' }).reason, /由云服务组.*核实投入/, `${me} 也不能绕去分配人员`);
  }
  // 自己组的一项，夹带别组的一项
  const both = structuredClone(s);
  both.tasks.K8 = { ...structuredClone(both.tasks.K9), id: 'K8', groupId: 'gcl' };
  const mix = as(both, 'dla');
  assert.deepEqual(form(mix, 'work.check', { taskIds: ['K8', 'K9'] }).opts.rows.map((r: { id: Id }) => r.id), ['K8']);
  assert.match(look(mix, 'work.check', payload, { items: [...set.items, { ...set.items[0], taskId: 'K8' }] }).errors, /^“[^”]+”由云服务组/);

  const own = as(s, 'dlb');
  assert.equal(own.can('work.check', payload).ok, true);
  const adm = as(s, 'adm'), ctx = adm.ctx(), end = { items: [{ taskId: 'K9', how: '做完', on: s.today }] };
  assert.match(form(adm, 'work.check', payload).now.join(), /代云服务组核实/);
  assert.match(adm.save('work.check', payload, undefined, end).changes.join(), /代云服务组核实 1 项/);
  const done = within(ctx, () => simulate('work.check', { ...payload, ...end }, ctx.me, true));
  assert.ok(done.ok, JSON.stringify(done));
  assert.match(done.notices.filter((n) => n.to === 'dlb').map((n) => n.text).join(), /已代云服务组核实 1 项/);
  // 组里没有组长：开发经理首页有这一件，能办
  const none = as(made((x) => { Object.assign(x, structuredClone(s)); x.groups.gsv.leadId = null; }), 'dm');
  assert.equal(none.can('work.check', payload).ok, true);
  assert.ok(within(none.ctx(), () => q.home('dm', 'all')!.todo).some((i: { title: string }) => /投入待核实/.test(i.title)));
  assert.equal(as(none, 'tm').can('work.check', payload).ok, false);
});

test('P73 部件一个组都没关联：SE 不能改派给任意组，可以先存成待分工、请求关联；补上关联后接着分', () => {
  const s = made((x) => { x.components['c-msg'].devGroups = []; x.tasks.K9 = { ...structuredClone(twin().tasks.K9), groupId: null, had: undefined }; });
  const b = as(s, 'se1'), row = (groupId: Id | null, id: Id | null = null) => ({
    rows: [{ id, contentId: 'C2', phase: '开发', componentId: 'c-msg', groupId, name: '新加的一块', scope: '一块', targetIds: ['T3'], pd: 2 }]
  });
  assert.match(look(b, 'work.split', { demandId: 'D1' }, row('gsv')).errors, /消息服务尚未关联开发组。请先保存为待分工，并请求关联负责组/);
  const hand = form(b, 'work.hand', { taskIds: ['K9'] });
  assert.deepEqual([hand.opts.rows[0].groups, hand.vals.items[0].groupId], [[], null]);
  assert.match(look(b, 'work.hand', { taskIds: ['K9'] }, { items: [{ taskId: 'K9', groupId: 'gsv', how: '登记' }] }).errors, /消息服务尚未关联开发组/);

  const loose = as(s, 'se1');
  loose.save('work.split', { demandId: 'D1' }, undefined, { rows: [{ ...row('gsv').rows[0], componentId: null }] });
  assert.match(look(loose, 'work.split', { demandId: 'D1' }, row('gsv', L(loose.state.tasks).find((t) => t.name === '新加的一块')!.id)).errors, /消息服务尚未关联开发组/, '先不写部件、再补上，也绕不过去');

  const saved = b.save('work.split', { demandId: 'D1' }, undefined, row(null)) as unknown as { changes: string[]; act: { label: string; to: Body } };
  assert.match(saved.changes.join(), /消息服务尚未关联开发组，关联后可继续分工/);
  assert.deepEqual([saved.act.label, saved.act.to], ['请求关联负责组', { type: 'comp.ask', payload: { componentId: 'c-msg' } }]);
  b.save('comp.ask', { componentId: 'c-msg' }, undefined, { groupId: 'gsv', reason: '由云服务组做' });
  const boss = as(b, 'dm'), id = L(b.state.tasks).find((t) => t.name === '新加的一块')!.id;
  assert.deepEqual(look(boss, 'work.split', { demandId: 'D1' }, row('gsv', id)).errors, '', '能管关联的人不受限');
  boss.save('comp.edit', { componentId: 'c-msg' }, undefined, { devGroups: ['gsv'] });
  const se = as(boss, 'se1');
  se.save('work.split', { demandId: 'D1' }, undefined, row('gsv', id));
  assert.equal(se.state.tasks[id].groupId, 'gsv');
  assert.deepEqual(form(se, 'work.hand', { taskIds: ['K9'] }).opts.rows[0].groups, ['gsv']);
});
