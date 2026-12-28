// 方案第 12 章 B 组和 A02：只读来源。来源是照契约另写的模拟插件，数据放在文件里随时能改；没有连过真实的 DevOps。
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { within } from '../src/plan/ctx.ts';
import { act } from '../src/plan/act.ts';
import { assign, byName, contentsOf, demand, list, office, part, plan1, targetOf, used, shiftsOf, train, type Json } from './support/accept.ts';

type Got = Awaited<ReturnType<typeof pair>>;
/** 每次查询都现读 source.json。多给日期、流程状态和评审，看板不该收。 */
const PLUGIN = `const { readFileSync } = require('node:fs'), { join } = require('node:path');
const mock = require('./mock-account.cjs');
const data = () => { const d = JSON.parse(readFileSync(join(__dirname, 'source.json'), 'utf8')); if (d.down) throw Object.assign(new Error('连不上'), { code: 'ECONNREFUSED' }); return d; };
const same = (one, asked) => one && (one.id && asked.id ? one.id === asked.id : one.name === asked.name);
const all = (items) => items.length ? { status: 'complete', items, total: items.length } : { status: 'none' };
const see = (d, list) => { const seen = list.filter((k) => !(d.hidden || []).includes(k.no)); return seen.length < list.length ? { status: 'partial', items: seen, total: list.length } : all(seen); };
module.exports = { apiVersion: 2, identity: mock.identity, source: () => ({
  name: '验收来源', limits: { batch: 20, parallel: 4, timeoutMs: 3000 },
  async findComponents({ text }) { const d = data(), m = new Map(); for (const k of d.items) if (k.component && k.component.name.includes(text)) m.set(k.component.id, { ...k.component, project: k.project }); return all([...m.values()]); },
  async listVersions({ component }) { const d = data(), m = new Map(); for (const k of d.items) if (same(k.component, component) && k.version) m.set(k.version.id, k.version); return all([...m.values()]); },
  async getRR({ no }) { const d = data(), k = d.items.find((i) => i.type === 'RR' && i.no === no); return k ? all([k]) : { status: 'none' }; },
  async listSR({ rr }) { const d = data(); return see(d, d.items.filter((k) => k.type === 'SR' && k.parent === rr)); },
  async listAR({ sr }) { const d = data(); return see(d, d.items.filter((k) => k.type === 'AR' && k.parent === sr)); },
  async getItems({ nos }) { const d = data(), got = d.items.filter((k) => nos.includes(k.no) && !(d.hidden || []).includes(k.no)), lost = nos.filter((no) => !got.some((k) => k.no === no)); return { status: lost.length ? 'partial' : 'complete', items: got, missing: lost.map((no) => ({ no, why: 'denied' })) }; },
  async findByVersion({ component, version }) { const d = data(); return see(d, d.items.filter((k) => k.type !== 'RR' && same(k.component, component) && same(k.version, version))); },
}) };`;

const COMP: Json = { IOS: 'PC-1', AND: 'PC-2', CloudE: 'PC-3' };
const at = (comp: string, no: string) => ({ component: { id: COMP[comp], name: comp }, version: { id: `${COMP[comp]}/${no}`, name: no } });
const junk = { status: '开发进行中', planDate: '2027-09-09', review: '评审通过' };
const RR = (no: string, name: string) => ({ type: 'RR', no, name, id: `ID-${no}`, project: '项目甲', ...junk });
const SR = (no: string, parent: string, name: string, comp: string, ver: string) => ({ type: 'SR', no, name, parent, id: `ID-${no}`, project: '项目甲', ...at(comp, ver), ...junk });
const AR = (no: string, parent: string, name: string, comp: string, ver: string, more: Json = {}) => ({ type: 'AR', no, name, parent, id: `ID-${no}`, project: '项目甲', ...at(comp, ver), developers: [], testers: [], work: null, ...junk, ...more });

async function board(t: TestContext, items: Json[]) {
  const b = await office(t, { plugin: PLUGIN });
  const data: Json = { items };
  const save = () => writeFileSync(join(b.dir, 'source.json'), JSON.stringify(data));
  save();
  await b.go('管理员', 'source.toggle', {}, { on: true });
  return { b, data, save };
}

/** 两列火车、三个部件：A 用 IOS 1.0，B 用 AND 1.0（和 IOS 同号），两列都用 CloudE 1.0。 */
async function pair(t: TestContext, items: Json[]) {
  const one = await board(t, items), { b } = one, group = (name: string) => byName(b.state.groups, name).id;
  const A = await train(b, '火车 A', '2027-03-19'), B = await train(b, '火车 B', '2027-03-25'), [a1] = shiftsOf(b, A), [b1] = shiftsOf(b, B), comp: Json = {};
  for (const [name, dev] of [['IOS', '客户端组'], ['AND', '客户端组'], ['CloudE', '云服务组']]) {
    await b.go('开发经理甲', 'comp.add', {}, { name, project: '项目甲', srcId: COMP[name], devGroups: [group(dev)], testGroups: [group('测试一组')] });
    comp[name] = byName(b.state.components, name).id;
  }
  const maps = (names: string[]) => ({ rows: names.map((name) => ({ componentId: comp[name], no: '1.0', lead: null })) });
  await b.go('开发经理甲', 'version.map', { shiftId: a1.id }, maps(['IOS', 'CloudE']));
  await b.go('开发经理甲', 'version.map', { shiftId: b1.id }, maps(['AND', 'CloudE']));
  return { ...one, A, B, a1, b1, comp };
}
/** RR-1 三条 SR（两端各一、云侧一条共用）；RR-2 的 SR 是老版本，只有 AR 是 1.0；RR-3 的云侧版本两列都在用、其实只给 A；RR-9 是历史。 */
const items = () => [
  RR('RR-1', '消息同步'), SR('SR-1', 'RR-1', '同步 IOS', 'IOS', '1.0'), AR('AR-1', 'SR-1', '界面', 'IOS', '1.0', { developers: [{ name: '开发 1' }], work: { value: 2, unit: '人天' } }),
  SR('SR-2', 'RR-1', '同步 AND', 'AND', '1.0'), AR('AR-2', 'SR-2', '界面', 'AND', '1.0'),
  SR('SR-3', 'RR-1', '同步接口', 'CloudE', '1.0'), AR('AR-3', 'SR-3', '接口', 'CloudE', '1.0', { developers: [{ name: '开发 10' }], work: { value: 7, unit: '' } }),
  RR('RR-2', '通知设置'), SR('SR-4', 'RR-2', '通知 IOS', 'IOS', '0.9'), AR('AR-4', 'SR-4', '开关', 'IOS', '1.0'),
  RR('RR-3', '只给 A 的'), SR('SR-5', 'RR-3', 'A 界面', 'IOS', '1.0'), AR('AR-5', 'SR-5', '界面', 'IOS', '1.0'), SR('SR-6', 'RR-3', 'A 接口', 'CloudE', '1.0'), AR('AR-6', 'SR-6', '接口', 'CloudE', '1.0'),
  RR('RR-9', '老需求'), SR('SR-9', 'RR-9', '老接口', 'CloudE', '0.8'), AR('AR-9', 'SR-9', '老接口', 'CloudE', '0.8'),
];
const taskOf = ({ b }: Got, ar: string) => list(b.state.tasks).filter((one) => one.arNos.includes(ar));
const byVersion = async ({ b }: Got, shiftId: string, set: Json = {}) => { const pull = await b.pull('SE 1', 'versions', { shiftId }); return b.go('SE 1', 'import.version', { shiftId, pullId: pull.id }, set); };
const byRR = async ({ b }: Got, no: string, set: Json = {}) => { const pull = await b.pull('SE 1', 'rr', { no }); return b.go('SE 1', 'import.rr', { rrNo: no, pullId: pull.id }, set); };
const refresh = async ({ b }: Got, body: Json = { scope: 'all' }, name = 'SE 1') => { const pull = await b.pull(name, 'refresh', body); return b.go(name, 'source.refresh', { ...body, pullId: pull.id }); };
/** 人定下来的东西：计划、分工、人、投入。刷新不许动它们。 */
const settled = ({ b }: Got) => JSON.stringify([b.state.trains, b.state.shifts, b.state.calendar, Object.values(b.state.targets).map(({ id, plan, plans, firstPlan, released, board }) => [id, plan, plans, firstPlan, released, board]),
  list(b.state.tasks).filter((one) => one.people.length).map(({ id, people, ownerId, ratio, pd, left, segs, state, serves, plan, groupId }) => [id, people, ownerId, ratio, pd, left, segs, state, serves, plan, groupId])]);

test('A02 先规划、已开工，再绑 RR 补 AR：安排和投入都在，不多一条任务，还是同一条需求', async (t) => {
  const got = await pair(t, items()), { b, A, a1 } = got, one = await demand(b, '消息同步（先提的）', [[A, a1.id]]);
  const work = await part(b, one.id, '开发', '客户端组', 4, { componentId: got.comp.IOS });
  await assign(b, '开发组长甲', work.id, ['开发 1']);
  await b.go('开发 1', 'task.start', { taskId: work.id });
  await plan1(b, targetOf(b, one.id, A).id, a1.id);
  await b.to('2027-03-02');
  const before = settled(got), kept = b.state.tasks[work.id];
  const pull = await b.pull('产品甲', 'rr', { no: 'RR-3', demandId: one.id });
  // 只纳入 IOS 那条，AR-5 就是已经开工的这条工作
  await b.go('产品甲', 'demand.bindRR', { demandId: one.id, rrNo: 'RR-3', pullId: pull.id }, { manage: ['SR-5', 'AR-5'], bind: { 'AR-5': work.id }, content: { 'SR-5': contentsOf(b, one.id)[0].id } });
  assert.equal(b.state.demands[one.id].rr, 'RR-3');
  assert.deepEqual(taskOf(got, 'AR-5').map((k) => k.id), [work.id]);
  assert.equal(list(b.state.tasks).filter((k) => k.phase === '开发').length, 1);
  assert.equal(settled(got), before);
  assert.deepEqual(b.state.tasks[work.id].segs, kept.segs);
  assert.equal(list(b.state.demands).length, 1);
  assert.equal(used(b, '开发 1', '2027-03-02'), 100);
  await b.same();
});

test('B01 新 RR 还没有 SR 也能先规划；后来有了 SR、AR 再刷新：范围内的自动进来，不重复', async (t) => {
  const got = await pair(t, [RR('RR-1', '消息同步')]), { b, data, save, A, a1 } = got;
  await byRR(got, 'RR-1');
  const [one] = list(b.state.demands);
  await b.go('SE 1', 'content.edit', { contentId: contentsOf(b, one.id)[0].id }, { name: '主体', addTrains: [{ trainId: A, shiftId: null, date: null }] });
  await plan1(b, targetOf(b, one.id, A).id, a1.id);
  data.items = items(); save();
  await refresh(got, { scope: 'rr', id: one.id });
  const waiting = list(b.state.diffs).filter((k) => k.kind === '新增 SR' && k.status === '等处理');
  assert.deepEqual(waiting.map((k) => k.no).sort(), ['SR-1', 'SR-2', 'SR-3'], '归到哪项内容还没定的，先请 SE 看');
  await b.go('SE 1', 'diff.handle', { diffId: waiting.find((k) => k.no === 'SR-1')!.id }, { how: '放进内容', contentId: contentsOf(b, one.id)[0].id });
  assert.equal(taskOf(got, 'AR-1').length, 1);
  // SR-1 已经在范围内：它下面再多一条 AR，刷新就自动带进来
  data.items.push(AR('AR-1b', 'SR-1', '再加一处', 'IOS', '1.0')); save();
  await refresh(got, { scope: 'rr', id: one.id });
  assert.deepEqual([taskOf(got, 'AR-1b').length, taskOf(got, 'AR-1').length], [1, 1]);
  const before = JSON.stringify([b.state.tasks, b.state.diffs, b.state.targets, b.state.srs, b.state.ars].map((k) => Object.keys(k)));
  const again = await refresh(got, { scope: 'rr', id: one.id });
  assert.equal(JSON.stringify([b.state.tasks, b.state.diffs, b.state.targets, b.state.srs, b.state.ars].map((k) => Object.keys(k))), before);
  assert.deepEqual(again.sent, [], '一样的数据再刷一遍，不再提醒');
  await b.same();
});

test('B02 从班次按版本查：直接查到的和只是补出来的父项分得清，RR 不带版本', async (t) => {
  const got = await pair(t, items()), { b, a1 } = got, pull = await b.pull('SE 1', 'versions', { shiftId: a1.id });
  const { lookup } = within(b.ctx('SE 1'), () => act.form('import.version', { shiftId: a1.id, pullId: pull.id }).opts) as Json;
  assert.deepEqual(list(lookup.rrs as Json).sort((x: Json, y: Json) => x.no < y.no ? -1 : 1).map((k: Json) => [k.no, k.srs.map((sr: Json) => [sr.no, sr.basis, sr.ars.map((ar: Json) => ar.no)])]),
    [['RR-1', [['SR-1', '直接命中', ['AR-1']], ['SR-3', '直接命中', ['AR-3']]]], ['RR-2', [['SR-4', '补出来的父项', ['AR-4']]]], ['RR-3', [['SR-5', '直接命中', ['AR-5']], ['SR-6', '直接命中', ['AR-6']]]]]);
  assert.match(lookup.rrs.find((k: Json) => k.no === 'RR-2').srs[0].mismatch, /0\.9/, '父项自己的版本不一样，要写明');
  await byVersion(got, a1.id);
  assert.deepEqual(list(b.state.demands).map((k) => k.rr).sort(), ['RR-1', 'RR-2', 'RR-3']);
  assert.ok(!('versionId' in b.state.demands[list(b.state.demands)[0].id]));
});

test('B03 同一条 RR 先按版本、再按 RR 引入，反过来也一样：都是同一份，不重复建、不重复通知', async (t) => {
  const shape = (got: Got) => ({ demands: list(got.b.state.demands).map((k) => k.rr).sort(), srs: Object.keys(got.b.state.srs).filter((no) => got.b.state.srs[no].managed).sort(), ars: Object.keys(got.b.state.ars).filter((no) => got.b.state.ars[no].managed).sort(), works: ['AR-1', 'AR-2', 'AR-3'].map((no) => taskOf(got, no).length) });
  const x = await pair(t, items());
  await byVersion(x, x.a1.id, { manage: ['SR-1', 'AR-1', 'SR-3', 'AR-3'] });
  await byRR(x, 'RR-1');
  const y = await pair(t, items());
  await byRR(y, 'RR-1');
  const told = await byVersion(y, y.a1.id, { manage: ['SR-1', 'AR-1', 'SR-3', 'AR-3'] }).catch((error: Error) => { assert.match(error.message, /已|勾选|变化/); return null; });
  assert.ok(!told || !told.sent.length, '已经在的不再通知');
  assert.deepEqual(shape(x), shape(y));
  assert.deepEqual(shape(x), { demands: ['RR-1'], srs: ['SR-1', 'SR-2', 'SR-3'], ars: ['AR-1', 'AR-2', 'AR-3'], works: [1, 1, 1] });
  await x.b.same();
});

test('B04 B09 共用版本：只给 A 的不算到 B 头上，历史的不进待办；两个部件同号不串；共用的只扣一次', async (t) => {
  const got = await pair(t, items()), { b, A, B, a1, b1, data, save, comp } = got;
  await byVersion(got, a1.id);
  const trainsOf = (ar: string) => taskOf(got, ar)[0].serves.map((id) => b.state.targets[id].trainId).sort();
  assert.deepEqual(trainsOf('AR-6'), [A], 'RR-3 只有 A 端的工作，云侧那条不该算给 B');
  assert.deepEqual(trainsOf('AR-3'), [A, B].sort(), 'RR-1 两端都有，云侧这条两列共用');
  const three = list(b.state.demands).find((k) => k.rr === 'RR-3')!;
  assert.ok(!b.c.targetsOfDemand(three.id).some((k) => k.trainId === B));
  // AND 1.0 和 IOS 1.0 同号：从 A 引入的里面没有 AND 的
  assert.equal(taskOf(got, 'AR-2').length, 0);
  // 老版本多一条 AR，刷新这一班：不进待办
  data.items.push(AR('AR-9b', 'SR-9', '又一条老的', 'CloudE', '0.8')); save();
  const count = list(b.state.tasks).length;
  await refresh(got, { scope: 'shift', id: a1.id });
  assert.equal(list(b.state.tasks).length, count);
  assert.ok(!list(b.state.demands).some((k) => k.rr === 'RR-9'));
  // 共用的分下去、排人：只扣一次
  const share = taskOf(got, 'AR-3')[0], one = b.state.demands[share.demandId];
  await b.go('SE 1', 'work.split', { demandId: one.id });
  await assign(b, '开发组长乙', share.id, ['开发 10'], { pd: 3, ratio: 60 });
  assert.equal(used(b, '开发 10', '2027-03-01'), 60);
  await byVersion(got, b1.id);
  assert.equal(taskOf(got, 'AR-3').length, 1);
  assert.equal(taskOf(got, 'AR-2').length, 1);
  assert.equal(used(b, '开发 10', '2027-03-01'), 60);
  // 从目录里挑：列得出部件的版本，两个部件各是各的
  const dir = await b.pull('SE 1', 'component-versions', { components: [comp.IOS, comp.AND] });
  assert.ok(JSON.stringify([...dir.said.values()]).includes('PC-2/1.0') && JSON.stringify([...dir.said.values()]).includes('PC-1/0.9'));
  await b.same();
});

test('B05 B07 平台带来人和工作量：先只当建议，组长确认以前不占人；日期、流程状态、评审不进看板', async (t) => {
  const got = await pair(t, items()), { b, a1 } = got;
  await byVersion(got, a1.id);
  const work = taskOf(got, 'AR-3')[0];
  assert.deepEqual([work.people, work.pd, used(b, '开发 10', '2027-03-01')], [[], 0, 0]);
  assert.deepEqual([work.suggest!.names, work.suggest!.work], [['开发 10'], '7（单位未注明）'], '单位没写，原样留着');
  await b.go('SE 1', 'work.split', { demandId: work.demandId });
  const reply = within(b.ctx('开发组长乙'), () => act.form('work.reply', { taskIds: [work.id] })) as Json;
  assert.equal(reply.opts.rows[0].people[0].id ?? reply.opts.rows[0].suggest.names[0], b.id('开发 10'), '建议的人排在最前');
  assert.equal(reply.vals.items[0].pd ?? null, null, '工作量不替组长填');
  assert.equal(used(b, '开发 10', '2027-03-01'), 0);
  await b.go('开发组长乙', 'work.reply', { taskIds: [work.id] }, ({ items: [item] }) => ({ items: [{ ...item, pd: 5, readyOn: null, assign: { people: [b.id('开发 10')], count: 1, ownerId: b.id('开发 10'), ratio: 100, startOn: b.today } }] }));
  assert.equal(used(b, '开发 10', '2027-03-01'), 100);
  const everything = JSON.stringify([b.state, [...b.pulls.get('SE 1')!.values()].map((k: any) => [...k.rr.values(), ...k.sr.values(), ...k.ar.values()])]);
  for (const word of ['2027-09-09', '评审通过', '开发进行中']) assert.ok(!everything.includes(word), `带进来了：${word}`);
});

test('B06 平台上换了版本、负责人、工作量：参考信息更新、提醒去看，计划、日历、人和投入一样不动', async (t) => {
  const got = await pair(t, items()), { b, a1, data, save } = got;
  await byVersion(got, a1.id);
  const work = taskOf(got, 'AR-1')[0], goal = work.serves[0];
  await b.go('SE 1', 'work.split', { demandId: work.demandId });
  await assign(b, '开发组长甲', work.id, ['开发 2'], { pd: 4 });
  await b.go('开发 2', 'task.start', { taskId: work.id });
  await plan1(b, goal, a1.id);
  await b.to('2027-03-02');
  const before = settled(got), row = data.items.find((k: Json) => k.no === 'AR-1');
  Object.assign(row, at('IOS', '1.1'), { developers: [{ name: '开发 3' }], work: { value: 9, unit: '人天' }, name: '界面（改名）' });
  Object.assign(data.items.find((k: Json) => k.no === 'SR-1'), at('IOS', '1.1'));
  save();
  await refresh(got);
  assert.equal(settled(got), before);
  assert.deepEqual([b.state.ars['AR-1'].dev, b.state.ars['AR-1'].work, b.state.ars['AR-1'].verText, b.state.ars['AR-1'].name], [['开发 3'], 9, '1.1', '界面（改名）']);
  const open = list(b.state.diffs).filter((k) => k.status === '等处理').map((k) => k.kind);
  assert.ok(open.some((kind) => ['版本', '没有对应班次'].includes(kind)), `版本变了要提醒：${open}`);
  assert.ok(list(b.state.diffs).some((k) => k.kind === '人员') && list(b.state.diffs).some((k) => k.kind === '工作量'), `人和工作量变了要提醒：${open}`);
  const size = list(b.state.diffs).length;
  await refresh(got);
  assert.equal(list(b.state.diffs).length, size, '再刷一遍不重复提醒');
});

test('B08 少了一条、没权限、连不上：不删、不放人、不说全部同步；断开以后本地照常', async (t) => {
  const got = await pair(t, items()), { b, A, a1, data, save } = got;
  await byVersion(got, a1.id);
  const work = taskOf(got, 'AR-3')[0];
  await b.go('SE 1', 'work.split', { demandId: work.demandId });
  await assign(b, '开发组长乙', work.id, ['开发 10'], { pd: 10 });
  const before = settled(got), had = [b.state.tasks, b.state.srs, b.state.ars].flatMap((k) => Object.keys(k)), lost = () => had.filter((id) => !(b.state.tasks[id] ? b.state.tasks[id].state !== '已取消' : b.state.srs[id] ?? b.state.ars[id]));
  data.hidden = ['SR-3', 'AR-3']; save();
  const part1 = await refresh(got);
  assert.equal(settled(got), before);
  assert.deepEqual(lost(), [], '一条都不能少');
  assert.ok(!/全部|取全/.test(part1.title + part1.changes.join()), part1.title);
  assert.match(part1.title + part1.changes.join(), /SR-3|AR-3|未取|没取|部分|权限/);
  assert.equal(used(b, '开发 10', '2027-03-05'), 100);
  data.down = true; save();
  const down = await refresh(got);
  assert.match(down.title + down.changes.join(), /连接|连不上|没连上/);
  assert.equal(settled(got), before);
  // 平台不通，本地照常；断开以后也照常
  await b.go('开发 10', 'task.start', { taskId: work.id });
  await b.go('管理员', 'source.toggle', {}, { on: false });
  await demand(b, '断开以后提的', [[A, a1.id]]);
  await b.no(422, /尚未接入/, 'SE 1', 'source.refresh', { scope: 'all' });
  assert.equal(b.state.tasks[work.id].state, '进行中');
  await b.same();
});

test('B10 改 A 的常用部件，再调已经建好的班，重刷：先看差异，已发布的、B 的、接过单的和投入都不动', async (t) => {
  const got = await pair(t, items()), { b, A, B, a1, b1, comp, data, save } = got, [, a2] = shiftsOf(b, A);
  await byVersion(got, a1.id);
  const work = taskOf(got, 'AR-3')[0];
  await b.go('SE 1', 'work.split', { demandId: work.demandId });
  await assign(b, '开发组长乙', work.id, ['开发 10'], { pd: 5 });
  await b.go('开发 10', 'task.start', { taskId: work.id });
  const ofB = JSON.stringify([b.state.trains[B], b.state.shifts[b1.id]]), mine = JSON.stringify(b.state.tasks[work.id]), count = list(b.state.tasks).length;
  const seen = await b.preview('开发经理甲', 'train.scope', { trainId: A }, { components: [comp.IOS], shiftIds: [a1.id, a2.id] });
  assert.ok(seen.warnings.length || JSON.stringify(seen).includes('CloudE'), '去掉 CloudE 以前要看得到影响');
  assert.ok(b.state.shifts[a1.id].maps.some((k) => k.componentId === comp.CloudE), '预览不改');
  await b.go('开发经理甲', 'train.scope', { trainId: A }, { components: [comp.IOS], shiftIds: [a1.id, a2.id] });
  assert.deepEqual(b.state.shifts[a1.id].maps.map((k) => k.componentId), [comp.IOS]);
  assert.equal(JSON.stringify([b.state.trains[B], b.state.shifts[b1.id]]), ofB);
  assert.equal(JSON.stringify(b.state.tasks[work.id]), mine);
  save();
  await refresh(got); await refresh(got);
  assert.equal(list(b.state.tasks).length, count, '没有重复的待办');
  assert.equal(JSON.stringify(b.state.tasks[work.id]), mine);
  void data;
});
