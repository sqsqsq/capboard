// 2.2.0 部件版本：先登记后核实，没有依据的不算核实过；解除、更正、合并，和一列火车整年一次配好。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pasteGrid, pasteVers } from '../src/plan/act-ver.ts';
import { act } from '../src/plan/act.ts';
import { within } from '../src/plan/ctx.ts';
import { sayer } from '../src/plan/say.ts';
import { calc } from '../src/plan/calc.ts';
import { source as X, ver } from '../src/plan/source.ts';
import type { Id, Version } from '../src/plan/types.ts';
import type { SourceAnswer, SourceProvider } from '../src/server/source/contract.ts';
import { board } from './support/board.ts';
import { flat, papers } from './support/source.ts';

const CLE = 'c-cle', OLD = 'v-cle-1.0.199.399';
type Reg = { id?: string; name: string; deleted?: boolean };
/** 有版本库的平台：核实一个号，回答由测试定 */
const registry = (answer: (no: string) => SourceAnswer, more: object = {}): SourceProvider => ({ ...flat(papers()), checkVersion: ({ version }: { version: { name: string } }) => answer(version.name), ...more } as SourceProvider);
const have = (...items: Reg[]): SourceAnswer => ({ status: 'complete', items });
type Board = ReturnType<typeof board>;
const byNo = (b: Board, no: string, comp = CLE) => Object.values(b.state.versions).filter((v) => v.componentId === comp && v.no === no);
const word = (b: Board, v: Version) => within(b.ctx(), () => X.verSay(b.state, sayer(calc(b.state)), v, false));
const check = async (b: Board, ...versionIds: Id[]) => b.save('ver.check', {}, await b.query('check', { versionIds }));
const cells = (b: Board, trainId: Id, list: object[]) => b.preview('shift.vers', { trainId, cells: list }) as unknown as { ok: boolean; cells: { state: string; text: string; add: boolean }[]; sum: Record<string, number> };

test('V01 登记：粘贴 20 行，17 行先成，3 行留着改；同一个版本写三次只登记一次', () => {
  const b = board(registry(() => ({ status: 'unknown' }), { versionFormat: { CloudE: '{component} {version}' } }), { me: 'dm' });
  const good = Array.from({ length: 17 }, (_, i) => `CloudE\t1.0.${300 + i}.300`), bad = ['没有的部件\t1.0', 'CloudE\tAndroidForB 1.0.5', '\t2.0.1'];
  const rows = pasteVers(b.state, ['部件\t版本号', ...good, ...bad].join('\r\n'));
  assert.equal(rows.length, 20);
  const done = b.save('ver.add', {}, undefined, { rows }) as { title: string; act?: { to: { payload: { rows: { no: string }[] } } } };
  assert.equal(done.title, '已登记 17 个版本');
  assert.deepEqual(done.act!.to.payload.rows.map((r) => r.no), ['1.0', 'AndroidForB 1.0.5', '2.0.1'], '没成的带着原来填的，接着改');
  assert.equal(byNo(b, 'CloudE 1.0.300.300').length, 1, '只填号的补成完整写法');
  // 完整写法不再拼一遍，大小写照平台的，重复的只算一次
  const again = pasteVers(b.state, 'CloudE 1.0.900.1\ncloude 1.0.900.1\n1.0.900.1', CLE), n = Object.keys(b.state.versions).length;
  b.save('ver.add', {}, undefined, { rows: again });
  assert.deepEqual([Object.keys(b.state.versions).length - n, byNo(b, 'CloudE 1.0.900.1').length], [1, 1]);
});

test('V02 登记：短号和带部件名的写法相近，请人确认；说是另一个才新登记', () => {
  const b = board(undefined, { me: 'dm' }), row = { componentId: CLE, no: 'CloudE 1.0.199.399' };
  assert.deepEqual((b.preview('ver.add', { rows: [row] }) as unknown as { rows: { state: string }[] }).rows[0].state, '待确认');
  b.save('ver.add', {}, undefined, { rows: [{ ...row, same: true }] });
  assert.equal(byNo(b, 'CloudE 1.0.199.399').length, 0);
  b.save('ver.add', {}, undefined, { rows: [{ ...row, apart: true }] });
  assert.equal(byNo(b, 'CloudE 1.0.199.399').length, 1);
});

test('V03 核实：有依据才算匹配；查不到计划、需求里出现过、无权、断线都不算不存在，也不抹掉上次的', async () => {
  let say: SourceAnswer | Error = have({ id: 'PV-1', name: '1.0.700.1' });
  const b = board(registry(() => { if (say instanceof Error) throw say; return say; }), { me: 'dm' });
  b.save('ver.add', {}, undefined, { rows: [{ componentId: CLE, no: '1.0.700.1' }] });
  const [{ id }] = byNo(b, '1.0.700.1'), v = () => b.state.versions[id];
  assert.equal(word(b, v()).word, '待核实');
  say = { status: 'unknown' };
  await check(b, id);
  assert.deepEqual([v().miss?.why, v().seen, word(b, v()).text], ['没查到', undefined, '未查到版本计划，暂时无法确认版本是否已创建']);
  say = { status: 'none' };
  await check(b, id);
  assert.match(word(b, v()).text, /^看板已登记，可用于班次和分工。DevOps 尚未创建该版本$/);
  say = have({ name: '1.0.700.1' });
  await check(b, id);
  assert.deepEqual([word(b, v()).word, v().srcId], ['已匹配 DevOps', null], '平台没给标识也能算核实过');
  say = have({ id: 'PV-1', name: '1.0.700.1' });
  await check(b, id);
  assert.equal(v().srcId, 'PV-1');
  const { seen } = v();
  for (const bad of [new Error('断了'), { status: 'denied' } as SourceAnswer, { status: 'unknown' } as SourceAnswer]) {
    say = bad;
    await check(b, id);
    assert.deepEqual([v().seen, v().srcId, word(b, v()).word], [seen, 'PV-1', '已匹配 DevOps']);
  }
  say = have({ id: 'PV-1', name: '1.0.700.1', deleted: true });
  await check(b, id);
  assert.equal(word(b, v()).word, 'DevOps 已删除');
  assert.equal(b.can('version.map', { shiftId: 'tb-4' }, 'dma').ok, true, '安排照旧');
});

test('V05 旧插件只有从需求收集来的版本清单：同名也不算核实过；写明出自版本库的才算', async () => {
  for (const [basis, want] of [[undefined, '待核实'], ['reference', '待核实'], ['registry', '已匹配 DevOps']] as const) {
    const b = board({ ...flat(papers()), listVersions: () => ({ ...have({ id: 'X1', name: '1.0.701.1' }), ...(basis ? { basis } : {}) }) } as SourceProvider, { me: 'dm' });
    b.save('ver.add', {}, undefined, { rows: [{ componentId: CLE, no: '1.0.701.1' }] });
    const [{ id }] = byNo(b, '1.0.701.1');
    await check(b, id);
    assert.equal(word(b, b.state.versions[id]).word, want, String(basis));
  }
});

test('V06 V07 解除以后不自动绑回；同名新标识和改名要人确认，确认以后同步并留下原名', async () => {
  let items: Reg[] = [{ id: 'PV-1', name: '1.0.702.1' }];
  const b = board(registry(() => have(...items)), { me: 'dm' });
  b.save('ver.add', {}, undefined, { rows: [{ componentId: CLE, no: '1.0.702.1' }] });
  const [{ id }] = byNo(b, '1.0.702.1'), v = () => b.state.versions[id];
  await check(b, id);
  b.save('ver.unlink', { versionId: id }, undefined, { reason: '关联错了' });
  await check(b, id);
  assert.deepEqual([v().srcId, v().seen, v().miss?.why, v().cut], [null, undefined, '已解除', ['PV-1']]);
  // 引入单据时带着同一个标识，也不绑回去
  assert.equal(ver.find(b.state, { componentId: CLE, no: '1.0.702.1', srcId: 'PV-1' }).hit?.id, id);
  items = [{ id: 'PV-1', name: '1.0.702.1' }, { id: 'PV-2', name: '1.0.702.1' }];
  await check(b, id);
  assert.deepEqual([v().miss?.why, v().miss?.list?.length], ['多个', 2], '解除过的和另一个同名的，都列出来由人选');
  b.save('ver.match', { versionId: id }, undefined, { key: 'PV-2|1.0.702.1' });
  assert.deepEqual([v().seen?.no, v().srcId, v().cut], ['1.0.702.1', 'PV-2', ['PV-1']]);
  items = [{ id: 'PV-3', name: '1.0.702.1' }];
  await check(b, id);
  assert.deepEqual([v().miss?.why, v().srcId], ['新标识', 'PV-2']);
  items = [{ id: 'PV-2', name: '1.0.702.2' }];
  await check(b, id);
  assert.equal(v().miss?.why, '改名');
  b.save('ver.match', { versionId: id });
  assert.deepEqual([v().no, v().was?.at(-1)?.no, v().miss], ['1.0.702.2', '1.0.702.1', undefined]);
  assert.equal(ver.find(b.state, { componentId: CLE, no: '1.0.702.1' }).hit?.id, id, '旧表格里的原名还认得');
});

test('V08 更正：只改写法的合入照旧，内容变了的重新登记；已发布的班次留住原文；别的管理人收到通知', () => {
  for (const same of ['只改写法', '内容有变'] as const) {
    const b = board(undefined, { me: 'adm' }), old = 'v-cle-1.0.198.120', live = Object.values(b.state.targets).find((t) => t.plan && !t.board && !t.released && !t.withdrawn && t.merged && Object.values(b.state.tasks).some((k) => k.serves.includes(t.id) && k.state !== '已取消'))!;
    const task = Object.values(b.state.tasks).find((k) => k.serves.includes(live.id) && k.state !== '已取消')!;
    Object.assign(task, { componentId: CLE, versionId: old });
    assert.match(b.save('ver.fix', { versionId: old }, undefined, { no: '1.0.198.121', same, reason: '登记时写错' }).changes.join('；'), /已通知开发经理/);
    assert.equal(b.state.versions[old].no, '1.0.198.121');
    assert.deepEqual([!!b.state.targets[live.id].merged, b.state.targets[live.id].recheck?.ver], same === '只改写法' ? [true, undefined] : [false, '1.0.198.120']);
    assert.equal(b.state.shifts['tb-2'].released!.nos![CLE], '1.0.198.120');
  }
});

test('V09 合并：8 条和 6 条需求里 2 条重合，合起来 12 条；旧写法照去向认；两个平台标识的不能合', () => {
  const b = board(undefined, { me: 'dm' }), s = b.state;
  s.versions[OLD].srcId = null;
  s.versions.VX = { id: 'VX', componentId: CLE, no: 'CloudE 1.0.199.399', srcId: 'PV-X', by: '手填' };
  for (const r of [...Object.values(s.srs), ...Object.values(s.ars)]) if ([OLD, 'VX'].includes(r.versionId!)) r.versionId = null;
  const srs = Object.values(s.srs).slice(0, 14), sample = srs[0];
  assert.ok(sample);
  const make = (no: string, versionId: Id, demandId: Id) => { s.srs[no] = { ...structuredClone(sample), no, versionId, demandId, componentId: CLE }; };
  const ds = Object.keys(s.demands).slice(0, 12);
  ds.slice(0, 8).forEach((d, i) => make(`SRX-${i}`, OLD, d));
  ds.slice(6, 12).forEach((d, i) => make(`SRY-${i}`, 'VX', d));
  const form = within(b.ctx(), () => act.form('ver.merge', { versionId: OLD, toId: 'VX' })) as unknown as { opts: { demands: number } };
  assert.equal(form.opts.demands, 12);
  b.save('ver.merge', { versionId: OLD, toId: 'VX' }, undefined, { reason: '重复登记' });
  assert.deepEqual([b.state.versions[OLD].into, b.state.shifts['tb-3'].maps.find((m) => m.componentId === CLE)!.versionId], ['VX', 'VX']);
  assert.equal(ver.find(b.state, { componentId: CLE, no: '1.0.199.399' }).hit?.id, 'VX');
  b.state.versions.VY = { id: 'VY', componentId: CLE, no: '1.0.199.400', srcId: 'PV-Y', by: '平台' };
  assert.match((b.preview('ver.merge', { versionId: 'VY', toId: 'VX', reason: '试试' }).errors[0]).text, /DevOps 中的两个版本，不能合并/);
});

test('V12 批量配置：同一个版本用在三班只登记一次；空白不动，清空要单独说；同事改过的那一格不覆盖', () => {
  const b = board(undefined, { me: 'dma' }), T = 'tb', at = (id: Id, comp = CLE) => b.state.shifts[id].maps.find((m) => m.componentId === comp)?.versionId ?? null;
  const list = [
    ...['tb-4', 'tb-5', 'tb-6'].map((shiftId) => ({ shiftId, componentId: CLE, no: '1.0.300.300', was: '' })),
    { shiftId: 'tb-3', componentId: CLE, no: '', was: OLD },
    { shiftId: 'tb-2', componentId: CLE, no: '1.0.1.1' },
    { shiftId: 'tb-4', componentId: 'c-afc', no: 'CloudE 1.0.5.5', was: '' },
    { shiftId: 'tb-5', componentId: 'c-and', no: '9.9.0', was: '' }
  ];
  const see = cells(b, T, list);
  assert.deepEqual(see.cells.map((x) => x.state), ['新增', '新增', '新增', '未变', '有误', '有误', '待确认']);
  assert.deepEqual([see.cells[6].add, see.sum.add, see.sum.set, see.sum.left], [true, 1, 3, 3]);
  const task = Object.values(b.state.tasks).map((t) => t.versionId);
  b.save('shift.vers', { trainId: T }, undefined, { cells: list });
  assert.equal(byNo(b, '1.0.300.300').length, 1);
  assert.deepEqual([at('tb-4'), at('tb-6'), at('tb-3'), b.state.shifts['tb-5'].maps.some((m) => m.componentId === 'c-and')], [byNo(b, '1.0.300.300')[0].id, byNo(b, '1.0.300.300')[0].id, OLD, false]);
  assert.deepEqual(Object.values(b.state.tasks).map((t) => t.versionId).filter((v, i) => v !== task[i] && task[i]), [], '写着别的版本的任务不动');
  // 打开以后同事把 tb-6 改了：旧草稿不盖掉
  b.save('version.map', { shiftId: 'tb-6' }, undefined, { rows: [{ componentId: CLE, versionId: null, no: '1.0.301.300', lead: null }] });
  const late = cells(b, T, [{ shiftId: 'tb-6', componentId: CLE, no: '1.0.302.300', was: byNo(b, '1.0.300.300')[0].id }]);
  assert.match(late.cells[0].text, /已由他人改为 1\.0\.301\.300/);
  b.save('shift.vers', { trainId: T }, undefined, { cells: [{ shiftId: 'tb-5', componentId: CLE, clear: true }] });
  assert.equal(at('tb-5'), null);
});

test('V13 批量建班时一起配上版本；版本留空的照旧待选', () => {
  const b = board(undefined, { me: 'dma' });
  const form = within(b.ctx(), () => act.form('shift.many', { trainId: 'tb', count: 2 })).vals as { rows: Record<string, unknown>[] };
  form.rows[0].vers = [{ componentId: CLE, no: '1.0.400.1' }];
  const had = new Set(Object.keys(b.state.shifts));
  b.save('shift.many', { trainId: 'tb', count: 2 }, undefined, { rows: form.rows });
  const made = Object.values(b.state.shifts).filter((k) => !had.has(k.id)).map((k) => k.maps.find((m) => m.componentId === CLE)!.versionId);
  assert.deepEqual(made, [byNo(b, '1.0.400.1')[0].id, null]);
});

test('V11 谁能办：登记、核实归 SE 或 3 级以上，更正、合并要 4 级；用过的不能删', () => {
  const b = board(registry(() => ({ status: 'unknown' })), { me: 'dm' });
  assert.deepEqual([b.can('ver.add', {}, 'se1').ok, b.can('ver.check', {}, 'se1').ok, b.can('ver.fix', { versionId: OLD }, 'se1').ok, b.can('ver.add', {}, 'pm1').ok], [true, true, false, false]);
  assert.match(b.can('ver.remove', { versionId: OLD }).reason, /不能删除，可移出备选/);
});

/* ---------- 独立复验 R1～R5 ---------- */
const add = (b: Board, no: string, comp = CLE) => { b.save('ver.add', {}, undefined, { rows: [{ componentId: comp, no }] }); return byNo(b, no, comp)[0].id; };

test('V04 R1 精确核实：不完整、不确定、几条候选都不自动匹配，请人确认；完整且只有一条的照常匹配，匹配过的不丢', async () => {
  const one = { id: 'PV-1', name: '1.0.710.1' };
  for (const [say, why, asked] of [
    [{ status: 'partial', total: 2, items: [one] }, '不完整', ['PV-1']],
    [{ status: 'unknown', items: [one] }, '不完整', ['PV-1']],
    [have(one, { id: 'PV-2', name: '1.0.710.10' }), '多个', ['PV-1', 'PV-2']],
  ] as [SourceAnswer, string, string[]][]) {
    let now = say;
    const b = board(registry(() => now), { me: 'dm' }), id = add(b, '1.0.710.1'), v = () => b.state.versions[id];
    await check(b, id);
    assert.deepEqual([v().seen, v().srcId, v().miss?.why, v().miss?.list?.map((r) => r.id), word(b, v()).word], [undefined, null, why, asked, '待确认']);
    now = have(one);
    await check(b, id);
    assert.deepEqual([v().seen?.no, v().srcId, word(b, v()).word], ['1.0.710.1', 'PV-1', '已匹配 DevOps'], '完整、只有一条');
    // 已经可靠匹配的，后来这几种回答都不抹掉
    now = say;
    await check(b, id);
    assert.deepEqual([v().seen?.no, v().srcId, word(b, v()).word], ['1.0.710.1', 'PV-1', '已匹配 DevOps']);
  }
  // 人可以从候选里选
  const b = board(registry(() => ({ status: 'partial', total: 2, items: [one] })), { me: 'dm' }), id = add(b, '1.0.710.1');
  await check(b, id);
  b.save('ver.match', { versionId: id });
  assert.deepEqual([b.state.versions[id].srcId, word(b, b.state.versions[id]).word], ['PV-1', '已匹配 DevOps']);
  // 整份版本库清单里有许多不相干的，照样认得出唯一一条
  const c = board({ ...flat(papers()), listVersions: () => ({ ...have({ id: 'X0', name: '9.9.9.1' }, { id: 'X1', name: '1.0.710.1' }, { id: 'X2', name: '9.9.9.2' }), basis: 'registry' }) } as SourceProvider, { me: 'dm' }), at = add(c, '1.0.710.1');
  await check(c, at);
  assert.deepEqual([c.state.versions[at].srcId, word(c, c.state.versions[at]).word], ['X1', '已匹配 DevOps']);
});

test('V05 R2 从清单勾选登记：没写依据、或者只是单据引用的，有标识也不算核实过；出自版本库、又取全了的才算', async () => {
  for (const [more, want] of [[{}, '待核实'], [{ basis: 'reference' }, '待核实'], [{ basis: 'registry' }, '已匹配 DevOps'], [{ basis: 'registry', status: 'partial', total: 9 }, '待核实']] as [object, string][]) {
    const b = board({ ...flat(papers()), listVersions: () => ({ ...have({ id: 'X1', name: '1.0.711.1' }), ...more }) } as SourceProvider, { me: 'dm' });
    const pull = await b.query('component-versions', { components: [CLE] }), form = within(b.ctx(), () => act.form('dir.refresh', { pullId: pull.id })) as unknown as { opts: { rows: { key: string }[]; sure: boolean } };
    b.save('dir.refresh', {}, pull, { picks: form.opts.rows.map((r) => r.key) });
    const v = () => byNo(b, '1.0.711.1')[0];
    assert.deepEqual([v().srcId, word(b, v()).word, form.opts.sure], ['X1', want, 'basis' in more && more.basis === 'registry'], JSON.stringify(more));
    if (want === '待核实') {
      await check(b, v().id);
      assert.notEqual(word(b, v()).word, '已匹配 DevOps', '再核实也一样');
      assert.equal(v().srcId, 'X1', '来源给的标识留着');
    }
  }
  // 2.1.0 留下的、只有标识的，也不冒充核实过
  const b = board(registry(() => have({ id: 'OLD-1', name: '1.0.199.399' })), { me: 'dm' });
  Object.assign(b.state.versions[OLD], { srcId: 'OLD-1' });
  assert.equal(word(b, b.state.versions[OLD]).word, '待核实');
  await check(b, OLD);
  assert.equal(word(b, b.state.versions[OLD]).word, '已匹配 DevOps');
});

test('V06 R3 平台不给标识的，解除以后再核实也不自动绑回；人重新确认以后照常核实', async () => {
  const b = board(registry(() => have({ name: '1.0.712.1' })), { me: 'dm' }), id = add(b, '1.0.712.1'), v = () => b.state.versions[id];
  await check(b, id);
  assert.equal(word(b, v()).word, '已匹配 DevOps');
  b.save('ver.unlink', { versionId: id }, undefined, { reason: '不是同一个版本' });
  for (const _ of [1, 2]) {
    await check(b, id);
    assert.deepEqual([v().seen, v().miss?.why, word(b, v()).word], [undefined, '已解除', '待确认']);
  }
  // 单据里带着标识来，也不绑
  within(b.ctx(), () => ver.put({ s: b.state, id: () => 'none' } as never, { componentId: CLE, no: '1.0.712.1', srcId: 'PV-9' }, '平台'));
  assert.equal(v().srcId, null);
  b.save('ver.match', { versionId: id });
  assert.deepEqual([v().seen?.no, v().cutNos], ['1.0.712.1', undefined]);
  await check(b, id);
  assert.equal(word(b, v()).word, '已匹配 DevOps', '重新关联以后不再拦着');
});

test('V11 R4 挂过班次又换下来的不能删，只能移出备选；从没用过的照样能删', () => {
  const b = board(undefined, { me: 'dma' }), used = add(b, '1.0.713.303'), never = add(b, '1.0.713.304'), was = b.state.shifts['tb-4'].maps.find((m) => m.componentId === CLE)?.versionId ?? null;
  const set = (versionId: Id | null) => b.save('shift.vers', {}, undefined, { trainId: 'tb', cells: [versionId ? { shiftId: 'tb-4', componentId: CLE, versionId } : { shiftId: 'tb-4', componentId: CLE, clear: true }] });
  set(used);
  set(was);
  assert.equal(b.state.versions[used].used, b.state.today);
  const no = b.can('ver.remove', { versionId: used }, 'dma');
  assert.deepEqual([no.ok, /不能删除，可移出备选/.test(no.reason), b.can('ver.off', { versionId: used }, 'dma').ok], [false, true, true]);
  b.save('ver.remove', { versionId: never });
  assert.equal(b.state.versions[never], undefined);
});

test('V10 R5 两个部件里标识一样的版本各算各的，不说重复；同一部件里才说', async () => {
  const b = board(registry((no) => have({ id: '100', name: no })), { me: 'dm' }), a = add(b, '1.0.714.1'), other = add(b, '1.0.714.1', 'c-afb'), again = add(b, '1.0.714.2');
  await check(b, a);
  await check(b, other);
  await check(b, again);
  assert.deepEqual([a, other, again].map((id) => [b.state.versions[id].srcId, b.state.versions[id].miss?.why]), [['100', undefined], ['100', undefined], [null, '重复']]);
});

test('V14 整块粘贴：有表头按部件名对列，第一列是班次号按号对行；空白不动，多出来的说清楚', () => {
  const rows = ['9.1', '9.2', '9.3'].map((no) => ({ id: `s${no}`, no })), comps = [{ id: 'a', name: '云接口' }, { id: 'b', name: '消息', project: '甲' }, { id: 'c', name: '消息', project: '乙' }];
  const put = (text: string, at?: { row: number; col: number }) => { const { cells, odd } = pasteGrid(text, rows, comps, at); return [cells.map((x) => `${x.shiftId}/${x.componentId}=${x.no}`), odd]; };
  assert.deepEqual(put('班次\t消息（乙）\t云接口\n9.2\t2.0\t1.0\n9.1\t\t1.1\n'), [['s9.2/c=2.0', 's9.2/a=1.0', 's9.1/a=1.1'], []]);
  assert.deepEqual(put('1.0\t2.0\n1.1\t2.1', { row: 1, col: 0 }), [['s9.2/a=1.0', 's9.2/b=2.0', 's9.3/a=1.1', 's9.3/b=2.1'], []]);
  assert.deepEqual(put('1\n2\n3\n4'), [['s9.1/a=1', 's9.2/a=2', 's9.3/a=3'], ['粘贴的内容多出 1 行，未填入']]);
  const [cells, odd] = put('班次\t消息\t别的\n9.9\t1\t2\n9.1\t1\t2');
  assert.deepEqual([cells, odd.length], [[], 3], String(odd));
});
