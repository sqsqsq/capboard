// 2.1.0 转版和引入：一批单据改挂新版以后分到几个班次、目标拆分、版本对应关系；按部件版本引入时的不计入本班、回执和计划。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, simulate } from '../src/plan/act.ts';
import { calc } from '../src/plan/calc.ts';
import { within } from '../src/plan/ctx.ts';
import { q } from '../src/plan/query.ts';
import { sayer } from '../src/plan/say.ts';
import { narrow, type RrGroup } from '../src/plan/source.ts';
import type { Diff, Id } from '../src/plan/types.ts';
import { board, type Body } from './support/board.ts';
import { flat, type Paper } from './support/source.ts';

type B = ReturnType<typeof board>;
type Form = { vals: Body; opts: Record<string, any> };
const form = (b: B, type: string, payload: Body): Form => within(b.ctx(), () => act.form(type, payload)) as unknown as Form;
const look = (b: B, type: string, payload: Body, set: Body = {}) => within(b.ctx(), () => {
  const { errors, warnings } = act.preview(type, { ...act.form(type, payload).vals, ...set }) as { errors: { text: string }[]; warnings: string[] };
  return { errors: errors.map((e) => e.text), warnings };
});
const OLD = '1.0.10.300', NEW = '1.0.10.400';
const no = (i: number) => `SR-77${String(i).padStart(2, '0')}`;
/** n 个需求各一个 SR、一个 AR，都挂在 IOSForA 的 OLD 上；moved 里的改挂 NEW */
const docs = (n: number, moved: number[] = [], ver = NEW): Paper[] => Array.from({ length: n }, (_, k) => k + 1).flatMap((i) => {
  const own = { component: { name: 'IOSForA' }, version: { name: moved.includes(i) ? ver : OLD } };
  return [
    { type: 'RR', no: `RR-77${String(i).padStart(2, '0')}`, name: `试点需求 ${i}` },
    { type: 'SR', no: no(i), name: `试点需求 ${i}`, parent: `RR-77${String(i).padStart(2, '0')}`, ...own },
    { type: 'AR', no: no(i).replace('SR', 'AR'), name: `试点需求 ${i}`, parent: no(i), ...own, work: { value: 2, unit: '人天' } }
  ];
});
const refresh = async (b: B, list: Paper[]) => b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(list, 'refresh'));
const targetOf = (b: B, i: number) => b.state.targets[b.state.srs[no(i)].serve[0]];
const left = (b: B): Diff[] => Object.values(b.state.diffs).filter((d) => d.status === '等处理' && d.no.startsWith('SR-77'));
/** 本班选上部件版本 */
const mapTo = (b: B, shiftId: Id, no: string) => {
  const { vals } = form(b, 'version.map', { shiftId }), rows = vals.rows as { componentId: Id }[], comp = Object.values(b.state.components).find((k) => k.name === 'IOSForA')!.id;
  return b.save('version.map', { shiftId }, undefined, { rows: [...rows.filter((r) => r.componentId !== comp), { componentId: comp, no, lead: null }] });
};
/** n 项已经引入、排在 ta-3 */
const ready = async (n: number) => {
  const b = board(flat(docs(n)), { me: 'dma' });
  await b.bring('import.version', 'versions', { shiftId: 'ta-3' }, { manage: docs(n).filter((d) => d.type !== 'RR').map((d) => d.no) });
  const items = Array.from({ length: n }, (_, k) => ({ targetId: targetOf(b, k + 1).id, shiftId: 'ta-3' }));
  b.save('plan.set', { items });
  return b;
};

test('P40 10 项里 4 项改挂新版：先整批、再逐项改到下一班和再下一班，最终 6、3、1，每班每部件一个版本，原班有记录', async () => {
  const b = await ready(10), before = Object.keys(b.state.tasks).length;
  mapTo(b, 'ta-4', NEW);
  await refresh(b, docs(10, [2, 4, 6, 8]));
  const l = left(b);
  assert.deepEqual(l.map((d) => [d.kind, d.shiftId]), Array(4).fill(['版本', 'ta-4']));
  const maps = structuredClone([b.state.shifts['ta-4'].maps, b.state.shifts['ta-5'].maps]);

  const f = form(b, 'diff.handle', { diffId: l[0].id });
  assert.deepEqual([f.opts.batch.map((r: Body) => r.no), f.opts.shifts[0].id], [[2, 4, 6, 8].map(no), 'ta-3']);
  const moves = l.map((d, i) => ({ diffId: d.id, shiftId: i === 3 ? 'ta-5' : 'ta-4' })), set = { how: '改计划', moves, reason: '第一轮调整' };
  assert.ok(look(b, 'diff.handle', { diffId: l[0].id }, set).warnings.some((w) => /^SR-7708 的部件版本已改为 1\.0\.10\.400，.*尚未选择该部件版本。班次版本不变/.test(w)));
  const got = b.save('diff.handle', { diffId: l[0].id }, undefined, set);
  assert.match(got.title, /^已处理 4 项版本变化：3 项改至 .*、1 项改至 /);

  const at = Object.fromEntries(['ta-3', 'ta-4', 'ta-5'].map((k) => [k, Array.from({ length: 10 }, (_, i) => targetOf(b, i + 1)).filter((t) => t.plan === k).length]));
  assert.deepEqual(at, { 'ta-3': 6, 'ta-4': 3, 'ta-5': 1 });
  assert.deepEqual([b.state.shifts['ta-4'].maps, b.state.shifts['ta-5'].maps], maps, '班次的版本不动');
  const t = targetOf(b, 8);
  assert.deepEqual([t.firstPlan!.shiftId, t.plans.map((p) => p.shiftId), left(b).length], ['ta-3', ['ta-3', 'ta-5'], 0]);
  // 只给它做的任务换成新版本，不多出任务
  const vers = Object.values(b.state.tasks).filter((k) => k.serves.includes(t.id) && k.componentId).map((k) => b.state.versions[k.versionId!].no);
  assert.deepEqual([[...new Set(vers)], Object.keys(b.state.tasks).length], [[NEW], before]);
});

test('P41 整批改班要拦的：同一目标选两个班、别的火车的班、重复和已处理的；没选进来的照旧等处理', async () => {
  const b = await ready(3);
  mapTo(b, 'ta-4', NEW);
  await refresh(b, docs(3, [1, 2, 3]));
  const l = left(b), one = { diffId: l[0].id, shiftId: 'ta-4' }, say = (moves: Body[]) => look(b, 'diff.handle', { diffId: l[0].id }, { how: '改计划', moves, reason: '试' }).errors;
  assert.match(say([one, one])[0], /SR-7701 重复选择/);
  assert.match(say([])[0], /请至少选择一项/);
  assert.match(say([one, { diffId: l[1].id, shiftId: 'tb-4' }])[0], /请选择该火车的班次/);
  b.save('diff.handle', { diffId: l[0].id }, undefined, { how: '改计划', moves: [{ diffId: l[1].id, shiftId: 'ta-5' }], reason: '试' });
  assert.deepEqual([1, 2, 3].map((i) => targetOf(b, i).plan), ['ta-3', 'ta-5', 'ta-3']);
  assert.deepEqual(left(b).map((d) => d.no), [no(1), no(3)]);
  assert.match(say([one, { diffId: l[1].id, shiftId: 'ta-4' }])[0], /SR-7702：该变化已处理/);
});

test('P42 新版本先没有对应班次，之后才关联：计划没改的转成“版本”变化接着等处理', async () => {
  const b = await ready(2);
  await refresh(b, docs(2, [1]));
  assert.deepEqual(left(b).map((d) => [d.kind, d.shiftId]), [['没有对应班次', null]]);
  mapTo(b, 'ta-4', NEW);
  assert.deepEqual(left(b).map((d) => [d.kind, d.shiftId]), [['版本', 'ta-4']]);
  assert.equal(targetOf(b, 1).plan, 'ta-3');
  // 再取一次不会多出一条
  await refresh(b, docs(2, [1]));
  assert.equal(left(b).length, 1);
  b.save('diff.handle', { diffId: left(b)[0].id }, undefined, { how: '改计划', reason: '随版本调整' });
  assert.equal(targetOf(b, 1).plan, 'ta-4');
});

test('P43 换班后原来的合入不算数，做过测试的提示重新核实，登记合入后不再提示；看板先改、DevOps 没改的一直提示', async () => {
  const b = await ready(2), say = (i: number) => { const c = calc(b.state); return sayer(c).risks(targetOf(b, i).id).map((r) => r.title); };
  mapTo(b, 'ta-4', NEW);
  b.save('target.merge', { targetIds: [targetOf(b, 1).id] });
  await refresh(b, docs(2, [1]));
  b.save('diff.handle', { diffId: left(b)[0].id }, undefined, { how: '改计划', reason: '随版本调整' });
  const t = targetOf(b, 1);
  assert.deepEqual([t.merged, t.recheck?.from, say(1).includes('原测试结论待核实')], [null, 'ta-3', true]);
  b.save('target.merge', { targetIds: [t.id] });
  assert.equal(say(1).includes('原测试结论待核实'), false);
  // 登记错了撤销，还要核实
  b.save('target.merge', { targetIds: [t.id], undo: true }, undefined, { reason: '点错了' });
  assert.equal(say(1).includes('原测试结论待核实'), true);
  b.save('target.merge', { targetIds: [t.id] });

  // 第 2 项只在看板上改班，单据还挂着旧版
  const items = [{ targetId: targetOf(b, 2).id, shiftId: 'ta-4' }];
  assert.ok(!say(2).includes('DevOps 中的版本未改'));
  assert.ok(look(b, 'plan.set', { items }).warnings.some((w) => /^SR-7702 在 DevOps 中仍为 1\.0\.10\.300/.test(w)));
  b.save('plan.set', { items }, undefined, { items, reason: '先转' });
  assert.ok(say(2).includes('DevOps 中的版本未改'));
  await refresh(b, docs(2, [1, 2]));
  assert.ok(!say(2).includes('DevOps 中的版本未改'));
});

test('P44 一个目标挂着几张单据、只改了一部分的拆开：任务跟着单据走，共用的两边都算；同一 SR 只有部分 AR 改版的不拆', async () => {
  const mk = () => {
    const b = board(undefined, { me: 'dm' }), s = b.state;
    s.versions['v-x'] = { id: 'v-x', componentId: s.srs['SR-2204'].componentId!, no: 'V9.4x', srcId: null, by: '手填' };
    // SR 改挂了，它下面的 AR 也改挂了
    Object.values(s.ars).filter((a) => a.srNo === 'SR-2204').forEach((a) => { a.versionId = 'v-and-9.4'; });
    return b;
  };
  const diff = (b: B, no: string): Id => {
    const s = b.state, id = `X-${no}`;
    s.diffs[id] = {
      id, key: id, kind: '版本', on: s.today, status: '等处理', how: '', no, title: no, text: no, from: '', to: 'V9.4', demandId: 'D3',
      targetIds: ['T3'], taskIds: [], trainId: 'am', shiftId: 'am-9.4', versionId: 'v-and-9.4'
    };
    return id;
  };
  let b = mk();
  const ks = Object.values(b.state.tasks).filter((k) => k.serves.includes('T3')).map((k) => k.id), id = diff(b, 'SR-2204');
  assert.match(look(b, 'diff.handle', { diffId: id }, { how: '改计划' }).warnings.join(), /SR-2203 的版本未全部变更：SR-2204 拆为单独的交付内容/);
  b.save('diff.handle', { diffId: id }, undefined, { how: '改计划', reason: '试' });
  const s = b.state, t = s.targets[s.srs['SR-2204'].serve[0]];
  assert.deepEqual([t.plan, t.firstPlan, s.targets.T3.plan, s.srs['SR-2203'].serve.includes('T3')], ['am-9.4', s.targets.T3.firstPlan, 'am-9.3', true]);
  for (const k of ks.map((i) => s.tasks[i])) {
    const own = [k.srNo, ...k.arNos.map((n) => s.ars[n].srNo)].filter(Boolean), out = own.includes('SR-2204'), stay = own.includes('SR-2203');
    assert.deepEqual([k.serves.includes(t.id), k.serves.includes('T3')], [out || !own.length, stay || !own.length], k.id);
  }
  assert.equal(Object.values(s.tasks).filter((k) => k.demandId === 'D3' && k.serves.length).length, Object.values(mk().state.tasks).filter((k) => k.demandId === 'D3' && k.serves.length).length);

  // 勾了整体迁移的不拆
  b = mk();
  const whole = diff(b, 'SR-2204');
  b.save('diff.handle', { diffId: whole }, undefined, { how: '改计划', reason: '试', moves: [{ diffId: whole, whole: true }] });
  assert.deepEqual([b.state.targets.T3.plan, b.state.srs['SR-2204'].serve], ['am-9.4', ['T3']]);

  b = mk();
  const ar = Object.values(b.state.ars).find((a) => a.srNo === 'SR-2204')!, more = { ...structuredClone(ar), no: 'AR-X2', versionId: 'v-and-9.3' };
  b.state.ars['AR-X2'] = more;
  const part = diff(b, ar.no);
  assert.match(look(b, 'diff.handle', { diffId: part }, { how: '改计划' }).errors.join(), /SR-2204 下的 AR-X2 未改至 [^，]*，同一 SR 不能分到两个班次/);
});

const nosOf = (is: number[]) => is.flatMap((i) => [no(i), no(i).replace('SR', 'AR')]);
const pageOf = (b: B, id: Id) => within(b.ctx(), () => q.shift(id))!;

test('P45 按班次引入：没勾的是待定，明确选了才不计入本班次；归属或版本变了重新确认；别的班次不受影响', async () => {
  const b = board(flat(docs(4)), { me: 'dma' }), ask = { shiftId: 'ta-3' };
  let pull = await b.query('versions', ask);
  const got = b.save('import.version', ask, pull, { manage: nosOf([1]), outs: [no(2)] });
  assert.ok(got.changes.some((t) => /1 个 SR 不计入.*SR-7702/.test(t)) && got.changes.some((t) => /还有 2 个 SR 未定/.test(t)), got.changes.join('；'));
  assert.deepEqual([pageOf(b, 'ta-3').undecided, pageOf(b, 'ta-3').outs.map((o) => o.no), b.state.srs[no(2)]], [2, [no(2)], undefined]);

  // 再打开：不计入的默认不勾，待定的照旧勾上；刷新也不再提它
  const f = form(b, 'import.version', { ...ask, pullId: (await b.query('versions', ask)).id });
  assert.deepEqual([(f.vals.manage as string[]).includes(no(2)), (f.vals.manage as string[]).includes(no(3)), f.vals.outs], [false, true, [no(2)]]);
  await b.bring('source.refresh', 'refresh', { scope: 'shift', id: 'ta-3' });
  assert.deepEqual(Object.values(b.state.diffs).filter((d) => d.kind === '等引入' && d.no.startsWith('RR-77')).map((d) => d.no).sort(), ['RR-7703', 'RR-7704']);

  // 换了上级 RR：说过的不算数，又回到待定
  b.swap(flat(docs(4).map((d) => (d.no === no(2) ? { ...d, parent: 'RR-7701' } : d))));
  await b.bring('source.refresh', 'refresh', { scope: 'shift', id: 'ta-3' });
  assert.deepEqual([pageOf(b, 'ta-3').undecided, pageOf(b, 'ta-3').outs[0].stale], [3, true]);

  // 只改“不计入”也能保存；和勾选冲突、没查过的、不归自己管的拦住
  pull = await b.query('versions', ask);
  b.save('import.version', ask, pull, { manage: nosOf([1]), outs: [no(2), no(3), no(4)] });
  assert.equal(pageOf(b, 'ta-3').undecided, 0);
  pull = await b.query('versions', ask);
  b.save('import.version', ask, pull, { manage: nosOf([1]), outs: [] });
  assert.deepEqual([pageOf(b, 'ta-3').undecided, b.state.shifts['ta-3'].outs], [3, undefined]);
  const say = (set: Body) => look(b, 'import.version', { ...ask, pullId: pull.id }, set).errors.join();
  assert.match(say({ manage: nosOf([3]), outs: [no(3)] }), /SR-7703 已勾选引入，不能同时标为不计入/);
  assert.match(say({ manage: [], outs: ['SR-别的'] }), /不在本次查询中/);
  const c = board(flat(docs(2)), { me: 'dmc' }), own = await c.query('versions', ask);
  assert.match(look(c, 'import.version', { ...ask, pullId: own.id }, { manage: [], outs: [no(1)] }).errors.join(), /管理人/);
});

test('P46 引入时确认属于原计划的直接排到本班次，不勾的待评估；别班已有的计划不动；回执写清新增、沿用和占人', async () => {
  const b = board(flat(docs(3)), { me: 'dma' }), ask = { shiftId: 'ta-3' };
  const first = b.save('import.version', ask, await b.query('versions', ask), { manage: nosOf([1, 2]) }).changes.join('；');
  assert.match(first, /未确认为原计划，新增内容待评估后再排期.*本次未新增人力占用/);
  assert.equal(targetOf(b, 1).plan, null);
  b.save('plan.set', { items: [{ targetId: targetOf(b, 2).id, shiftId: 'ta-4' }] });
  const got = b.save('import.version', ask, await b.query('versions', ask), { keepPlan: true });
  assert.match(got.title, /^已引入 1 条需求（1 个 SR、1 个 AR）/);
  assert.match(got.changes.join('；'), /另有 2 个 SR、2 个 AR 此前已纳入管理，不计入本次引入/);
  assert.deepEqual([1, 2, 3].map((i) => [targetOf(b, i).plan, targetOf(b, i).firstPlan?.shiftId]), [['ta-3', 'ta-3'], ['ta-4', 'ta-4'], ['ta-3', 'ta-3']]);
  assert.match(got.changes.join('；'), /1 个交付目标已排在其他班次，计划不变/);
  assert.match(look(board(flat(docs(1)), { me: 'dma' }), 'import.version', ask, { keepPlan: true }).errors.join(), /查询/);
});

test('P47 一次引入两百条：变更、通知和“接下来”按问题合成几句，不逐条刷', async () => {
  const n = 200, b = board(flat(docs(n)), { me: 'dma' }), ask = { shiftId: 'ta-3' }, pull = await b.query('versions', ask);
  const from = performance.now();
  const r = within(b.ctx(), () => simulate('import.version', { ...act.form('import.version', { ...ask, pullId: pull.id }).vals, byId: 'pm1', keepPlan: true }, b.state.people.dma, true));
  assert.ok(r.ok && performance.now() - from < 8000, `用了 ${Math.round(performance.now() - from)} 毫秒`);
  assert.ok(r.receipt.changes.length <= 12, r.receipt.changes.join('\n'));
  assert.match(r.receipt.changes.join('；'), /新增 200 条需求：试点需求 1、试点需求 2、试点需求 3 等 200 个.*200 个交付目标的计划由未排期改为/);
  const pm = r.notices.filter((k) => k.to === 'pm1');
  assert.deepEqual([pm.length, pm[0].text.length < 200], [1, true], JSON.stringify(pm));
});

// 一条 RR 跨两个部件：按部件挑的只算那个部件的，别的部件看得到、不跟着引入
test('V30 按部件筛选引入同一条 RR 的一部分：上下级一起认，别的部件另列；分两次引入仍是一条需求，任务和人力不重复', async () => {
  const at = (part: string, no: string) => ({ component: { name: part }, version: { name: no } }), ios = at('IOSForA', OLD), cloud = at('CloudE', '1.0.199.399');
  const list: Paper[] = [
    { type: 'RR', no: 'RR-7801', name: '端云协作' },
    { type: 'SR', no: 'SR-7811', name: '终端交互', parent: 'RR-7801', ...ios }, { type: 'AR', no: 'AR-7811', name: '终端实现', parent: 'SR-7811', ...ios, work: { value: 2, unit: '人天' } },
    { type: 'SR', no: 'SR-7812', name: '云侧接口', parent: 'RR-7801', ...cloud }, { type: 'AR', no: 'AR-7812', name: '云侧实现', parent: 'SR-7812', ...cloud, work: { value: 3, unit: '人天' } }
  ];
  const b = board(flat(list), { me: 'se1' }), first = await b.file(list), groups = (b.versions(first) as { rrs: RrGroup[] }).rrs;
  assert.equal(groups.length, 1, 'RR 是归集单位，不拆');
  const nos = (l: RrGroup['srs']) => l.flatMap((sr) => [sr.no, ...sr.ars.map((ar) => ar.no)]), see = (ask: Parameters<typeof narrow>[1]) => { const { rows, rest } = narrow(groups[0], ask); return [nos(rows), nos(rest)]; };
  const own = ['SR-7811', 'AR-7811'], other = ['SR-7812', 'AR-7812'];
  assert.deepEqual(see({ part: 'IOSForA' }), [own, other]);
  assert.deepEqual(see({ part: 'CloudE', text: 'rr-7801' }), [other, own], '搜到 RR 的，部件照样要对得上');
  assert.deepEqual(see({ text: '端云' }), [[...own, ...other], []]);
  assert.deepEqual(see({ text: 'AR-7812' }), [other, own], '搜到 AR 的，带上它的上级 SR');
  assert.deepEqual(see({ part: 'IOSForA', text: '云侧' }), [[], [...own, ...other]]);

  const before = b.count(), added = () => b.count().map((n, i) => n - before[i]), tasks = () => Object.values(b.state.tasks).filter((k) => k.demandId === demand().id && k.state !== '已取消'), demand = () => Object.values(b.state.demands).find((d) => d.rr === 'RR-7801')!;
  b.save('import.version', { file: true }, first, { manage: see({ part: 'IOSForA' })[0] });
  assert.equal(added()[0], 1);
  assert.deepEqual([b.state.srs['SR-7811'].managed, b.state.srs['SR-7812']?.managed ?? false], [true, false], '没选的不纳入');
  assert.ok(!tasks().some((k) => k.srNo === 'SR-7812'));
  const one = tasks().map((k) => k.id), receipt = b.save('import.version', { file: true }, await b.file(list), { manage: other });
  assert.equal(receipt.title, '已引入 1 条需求（1 个 SR、1 个 AR），均为补充已有需求');
  assert.ok(receipt.changes.some((l) => l.endsWith('新增 1 项开发，待 SE 分工')), receipt.changes.join('；'));
  assert.ok(!['终端', ...one].some((x) => JSON.stringify(receipt).includes(x)), '改动、待办和通知都只说这一次的');
  assert.deepEqual([added()[0], b.state.srs['SR-7812'].managed, b.state.srs['SR-7812'].demandId], [1, true, demand().id]);
  const now = tasks();
  assert.ok(one.every((id) => now.some((k) => k.id === id)), '第一次的任务还在');
  assert.deepEqual(['AR-7811', 'AR-7812'].map((no) => now.filter((k) => k.arNos.includes(no)).length), [1, 1], '每个 AR 只有一项任务');
});
