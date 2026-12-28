// 2.1.0 内网适配：选版本、登记版本、关联部件、AR 挂已有任务；原来的插件一字不改照样能用。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verDesc, verName } from '../src/plan/base.ts';
import { act } from '../src/plan/act.ts';
import { within } from '../src/plan/ctx.ts';
import type { PullWire } from '../src/plan/pull.ts';
import { q as Q } from '../src/plan/query.ts';
import { source as X } from '../src/plan/source.ts';
import { read, type SourceAnswer, type SourceProvider } from '../src/server/source/contract.ts';
import { board } from './support/board.ts';
import { startPages } from './support/pages.ts';
import { flat, papers, scene } from './support/source.ts';

type Ver = { id?: string; name: string };
type Part = { id?: string; name: string; project?: string };
/** 列得出部件和版本的来源，回答由测试定 */
const dir = (vers: (name: string) => SourceAnswer, parts: Part[] = [], more: object = {}): SourceProvider => ({
  ...flat(papers()), ...more,
  listVersions: ({ component }) => vers(component.name),
  findComponents: ({ text }) => ({ status: 'complete', items: parts.filter(({ name }) => name.includes(text)) })
});
const all = (...items: Ver[]): SourceAnswer => ({ status: 'complete', items });
const CLE = 'c-cle';
type Rows = { key: string; no: string; state: string }[];
const rowsOf = (b: ReturnType<typeof board>, pull: PullWire): Rows => within(b.ctx(), () => (
  act.form('dir.refresh', { pullId: pull.id }).opts as { rows: Rows }).rows
);
const noOf = (b: ReturnType<typeof board>, id: string) => Object.values(b.state.versions).filter((v) => v.componentId === id).map((v) => v.no);

test('C02 版本从新到旧：按段比数，缺段的更旧，位数再多不丢精度；没有版本号的放最后、次序不变', () => {
  const list = ['1.0.9.1', 'CloudE 1.0.10.2', '内部预览', '1.0.10', '1.0.10.2 SP1', '1.0.99999999999999999999.1', '1.0.99999999999999999998.9', '候选', '2.0'];
  assert.deepEqual(list.sort(verDesc), [
    '2.0', '1.0.99999999999999999999.1', '1.0.99999999999999999998.9', 'CloudE 1.0.10.2', '1.0.10.2 SP1', '1.0.10', '1.0.9.1', '内部预览', '候选'
  ]);
  // 版本原文里已经带着部件名的不再写一遍，只是开头几个字一样的照写
  assert.deepEqual([verName('CloudE', 'CloudE 1.0.1'), verName('CloudE', '1.0.1'), verName('CloudE', 'CloudE2 1.0')], ['CloudE 1.0.1', 'CloudE 1.0.1', 'CloudE CloudE2 1.0']);
});

test('C01 C03 选版本框里写字只是搜索：走开、清空都不改已经选好的；手动填写另有入口', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  const { VersionPick } = pages.U.C as unknown as { VersionPick: unknown };
  const got: unknown[] = [], shown = pages.paint(VersionPick, { componentId: CLE, value: { versionId: 'v-cle-1.0.199.399' }, onChange: (v: unknown) => got.push(v) });
  const [input] = shown.all('input'), on = input.props as Record<string, (e?: object) => void>;
  assert.equal(input.props.value, '1.0.199.399');
  for (const value of ['1.0', '1.0.199.399', '不存在的', '', '   ']) {
    on.onInput({ currentTarget: { value } });
    on.onBlur();
  }
  assert.deepEqual(got, []);
});

test('C04 改本班版本：空着的自动补，写着别的版本的列出来，勾了才改；不扫别的班次', () => {
  const b = board(scene('normal'), { me: 'adm' }), shiftId = 'am-9.3', comp = 'c-and', { maps } = b.state.shifts[shiftId], ver = (id: string) => b.state.tasks[id].versionId;
  const rows = maps.map((m) => (m.componentId === comp ? { componentId: comp, versionId: null, no: '9.3.1', lead: m.lead } : { ...m }));
  const see = within(b.ctx(), () => act.preview('version.map', { shiftId, rows })) as unknown as { fill: { id: string }[]; odd: { id: string; text: string }[] };
  const odd = ['K102', 'K1101', 'K803', 'K902'];
  assert.deepEqual([see.fill.map((x) => x.id).sort(), see.odd.map((x) => x.id).sort()], [['K1001', 'K1601'], odd]);
  const was = odd.map(ver), others = Object.values(b.state.shifts).filter((k) => k.id !== shiftId).map((k) => k.maps);
  // 勾了一条、又夹带一条别的部件的：只改列出来的
  const r = b.save('version.map', { shiftId }, undefined, { rows, retask: ['K102', 'K105'] }) as unknown as { act?: { label: string }; act2?: { label: string } };
  const now = b.state.shifts[shiftId].maps.find((m) => m.componentId === comp)!.versionId;
  assert.deepEqual(['K1001', 'K1601', ...odd].map(ver), [now, now, now, ...was.slice(1)]);
  assert.equal(ver('K105'), 'v-ios-9.2');
  assert.ok([r.act?.label, r.act2?.label].includes('按本班版本查需求'));
  assert.deepEqual(Object.values(b.state.shifts).filter((k) => k.id !== shiftId).map((k) => k.maps), others, '别的班次不跟着变');
});

test('C05 登记可选版本：默认一个都不勾，不勾不存；勾了哪个登记哪个，两个部件同号不串', async () => {
  const b = board(dir((name) => all({ id: `${name}-9`, name: '9.9.9' }, { id: `${name}-8`, name: '9.9.8' })));
  const pull = await b.query('component-versions', { components: [CLE, 'c-clf'] }), rows = rowsOf(b, pull);
  assert.equal(new Set(rows.map((r) => r.key)).size, 4);
  assert.throws(() => b.save('dir.refresh', {}, pull), /请勾选要登记的版本/);
  const before = [noOf(b, CLE).length, noOf(b, 'c-clf').length];
  b.save('dir.refresh', {}, pull, { picks: [rows.find((r) => r.no === '9.9.9')!.key] });
  assert.deepEqual([noOf(b, CLE).length - before[0], noOf(b, 'c-clf').length - before[1], noOf(b, CLE).includes('9.9.8')], [1, 0, false]);
});

test('C05 同一个标识改了名：只写出来，不改看板的，也不多登记一个；清单取全了才说哪些没查到', async () => {
  const mine = 'v-cle-1.0.199.399', from = board(undefined).state, id = from.versions[mine].srcId!;
  const b = board(dir(() => all({ id, name: '1.0.199.400' }, { id: 'x-1', name: '9.9.9' }))), pull = await b.query('component-versions', { components: [CLE] });
  assert.deepEqual(rowsOf(b, pull).map((r) => [r.no, r.state]), [['9.9.9', '新的'], ['1.0.199.400', '改名']]);
  b.save('dir.refresh', {}, pull, { picks: rowsOf(b, pull).map((r) => r.key) });
  assert.equal(b.state.versions[mine].no, '1.0.199.399');
  assert.ok(!noOf(b, CLE).includes('1.0.199.400'));
  assert.equal(within(b.ctx(), () => (act.form('dir.refresh', { pullId: pull.id }).opts as { comps: { say: { text: string } }[] }).comps[0].say.text), '共 2 个版本');
  const unseen = (pulled: PullWire) => within(b.ctx(), () => (act.form('dir.refresh', { pullId: pulled.id }).opts as { comps: { unseen: string[] }[] }).comps[0].unseen);
  assert.ok(unseen(pull).length > 0 && !unseen(pull).includes('1.0.199.399'));
  b.swap(dir(() => ({ status: 'unknown', items: [{ id: 'x-1', name: '9.9.9' }] })));
  assert.deepEqual(unseen(await b.query('component-versions', { components: [CLE] })), []);
});

test('C06 移出备选：班次、任务、单据照旧指着它，再获取也不自己回来；可以恢复，又被手填就恢复', () => {
  const b = board(scene('normal'), { me: 'dma' }), id = 'v-cle-1.0.199.399', { maps } = b.state.shifts['ta-3'];
  b.save('ver.off', { versionId: id });
  const list = () => within(b.ctx(), () => Q.options('partVersions', CLE)).find((v) => v.id === id)!;
  assert.ok(list().off && /用于.*班次/.test(list().use));
  assert.deepEqual(b.state.shifts['ta-3'].maps, maps);
  assert.equal(b.can('ver.off', { versionId: id }).ok, false);
  b.save('ver.off', { versionId: id, back: true });
  assert.equal(b.state.versions[id].off, undefined);
  b.save('ver.off', { versionId: id });
  b.save('version.map', { shiftId: 'ta-3' }, undefined, { rows: maps.map((m) => ({ ...m, versionId: m.componentId === CLE ? null : m.versionId, no: m.componentId === CLE ? '1.0.199.399' : '' })) });
  assert.equal(b.state.versions[id].off, undefined);
});

test('C07 关联 DevOps 部件：只补标识和空着的项目，不改名称、不覆盖项目；已经是别的部件的不能选', async () => {
  const parts = [{ id: 'p1', name: 'CloudX', project: '甲' }, { id: 'p2', name: 'CloudX', project: '乙' }];
  const b = board(dir(() => all(), parts)), add = (name: string, project = '') => {
    b.save('comp.add', {}, undefined, { name, project });
    return Object.values(b.state.components).find((k) => k.name === name && k.project === project)!.id;
  };
  const one = add('CloudX'), pull = await b.query('components', { text: 'CloudX' }), key = (n: number) => `p${n}|CloudX|${parts[n - 1].project}`;
  assert.throws(() => b.save('comp.link', { componentId: one }, pull), /请选择对应的 DevOps 部件/, '同名的有两个，不替人选');
  b.save('comp.link', { componentId: one }, pull, { key: key(2) });
  assert.deepEqual([b.state.components[one].srcId, b.state.components[one].project, b.state.components[one].name], ['p2', '乙', 'CloudX']);
  assert.match(b.can('comp.link', { componentId: one }).reason, /已关联/);
  const two = add('CloudX', '丙');
  assert.throws(() => b.save('comp.link', { componentId: two }, pull, { key: key(2) }), /已关联看板中的“CloudX”/);
  b.save('comp.link', { componentId: two }, pull, { key: key(1) });
  assert.deepEqual([b.state.components[two].srcId, b.state.components[two].project], ['p1', '丙'], '写着的项目不覆盖');
  // 两边都没有标识，不算同一个
  assert.equal(X.twinOf(b.state, { id: null, name: '没有的部件', project: '' }).linked, null);
});

test('C08 清单的结论：没有、说不准、没权限、没连上、没生成、过期、更新失败、没有这项能力，各说各的，都给下一步', async () => {
  const say = async (answer: SourceAnswer | null) => {
    const { listVersions, ...rest } = dir(() => answer ?? all());
    const b = board(answer ? { ...rest, listVersions } : rest), pull = await b.query('component-versions', { components: [CLE] });
    return within(b.ctx(), () => X.listSay('版本', pull.said[0][1], pull.items.length));
  };
  const items = [{ id: '1', name: '1.0.1' }], said = await Promise.all([
    { status: 'complete', items }, { status: 'none' }, { status: 'unknown' }, { status: 'denied' }, { status: 'offline' }, { status: 'partial', items },
    { status: 'unknown', reason: 'notReady' }, { status: 'complete', items, reason: 'stale', asOf: '2027-03-01T08:00:00' }, { status: 'unknown', items, reason: 'updateFailed' },
    { status: 'complete', items, reason: '插件自己写的一句话' }
  ].map((answer) => say(answer as SourceAnswer)));
  assert.deepEqual(said.map((k) => k.text), [
    '共 1 个版本', 'DevOps 确认没有匹配的版本', 'DevOps 未返回版本，不能确定是没有还是看不到', '当前账号无权查看版本清单', '暂时无法连接 DevOps', '已取得 1 个版本，清单不完整',
    '版本清单尚未生成', '共 1 个版本，清单生成于 2027-03-01 08:00。清单可能不是最新的', '已取得 1 个版本。清单上次更新失败，可能缺少新版本', '共 1 个版本'
  ]);
  for (const one of said) assert.equal(one.t === 'ok' ? '' : /手动填写/.exec(one.next)?.[0] ?? '没写下一步', one.t === 'ok' ? '' : '手动填写', one.text);
  assert.doesNotMatch(JSON.stringify(said), /插件自己写的/);
});

test('C09 AR 可以挂到测试任务，几张 AR 可以挂到同一条开发任务；不替人猜，别的需求的任务挂不上', async () => {
  const b = board(scene('normal'));
  await b.bring('import.rr', 'rr', { no: 'RR-9001' }, { manage: ['SR-9001'] });
  const d = Object.values(b.state.demands).find((k) => k.rr === 'RR-9001')!;
  const ars = Object.values(b.state.ars).filter((a) => a.srNo === 'SR-9001' && !a.managed), more = Object.values(b.state.ars).filter((a) => !a.managed && b.state.srs[a.srNo!]?.demandId === d.id);
  assert.ok(ars.length && more.length >= 2);
  const seed = Object.values(b.state.tasks)[0], content = Object.values(b.state.contents).find((k) => k.demandId === d.id)!;
  const put = (id: string, phase: '开发' | '测试') => {
    b.state.tasks[id] = { ...structuredClone(seed), id, demandId: d.id, phase, name: `手工${phase}`, componentId: null, versionId: null, srNo: null, arNos: [], serves: [], state: '等分配', people: [], reply: null, after: [] };
  };
  put('T-dev', '开发');
  put('T-test', '测试');
  assert.ok(content);
  const pull = await b.query('rr', { no: 'RR-9001' });
  const { opts } = within(b.ctx(), () => act.form('import.rr', { rrNo: 'RR-9001', pullId: pull.id })) as unknown as { opts: { ars: { no: string; pick: string | null; candidates: { id: string; also?: string }[] }[] } };
  const [x, y, z] = opts.ars.map(({ no }) => no);
  assert.ok(opts.ars.every(({ candidates }) => candidates.some((k) => k.id === 'T-test' && k.also === '测试任务')));
  assert.ok(opts.ars.every(({ pick }) => pick !== 'T-test'), '测试任务只列出来，不自动对上');
  const bind = { [x]: 'T-dev', [y]: 'T-dev', ...(z ? { [z]: 'T-test' } : {}) }, n = Object.keys(b.state.tasks).length;
  b.save('import.rr', { rrNo: 'RR-9001' }, pull, { manage: Object.keys(bind), bind });
  assert.deepEqual(b.state.tasks['T-dev'].arNos.toSorted(), [x, y].sort());
  if (z) assert.deepEqual(b.state.tasks['T-test'].arNos, [z]);
  assert.equal(Object.keys(b.state.tasks).length, n, '挂上已有任务，不另外加人力');
});

test('C10 原来的插件不用改：没写新字段的回答和 2.0.0 一样，写了不认得的也不影响结论', () => {
  const raw = { status: 'complete', items: [{ id: '1', name: '1.0.1' }], total: 1 };
  const old = read('列版本', raw, 100), odd = read('列版本', { ...raw, reason: 'later', asOf: '昨天', message: '内部地址' }, 100);
  assert.deepEqual(old, { result: '取全了', items: [{ id: '1', no: '1.0.1' }], missing: [], total: 1, more: false });
  assert.deepEqual(odd, old);
});
