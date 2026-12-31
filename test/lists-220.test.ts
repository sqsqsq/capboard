// 2.2.0 长列表：先排再分页、换页长不丢位置、筛选变了回第一页、只导出要的范围；每个人的列表设置只归本人。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ListCol } from '../src/web/ui/list.tsx';
import { sceneData } from '../src/demo/store.ts';
import { calc } from '../src/plan/calc.ts';
import { within, type Ctx } from '../src/plan/ctx.ts';
import { q } from '../src/plan/query.ts';
import type { Id, State, Version } from '../src/plan/types.ts';
import type { SourceProvider } from '../src/server/source/contract.ts';
import { startPages, type Shown } from './support/pages.ts';
import { flat, papers, serve } from './support/source.ts';

const press = (page: Shown, label: string) => {
  const [button] = page.all('button', (b) => b.props['aria-label'] === label || b.text === label);
  assert.ok(button, `没有“${label}”：${page.can.join('、')}`);
  (button.props.onClick as () => void)();
};
const many = (n: number) => (s: State) => {
  for (let i = 0; i < n; i++) s.people[`x${i}`] = { id: `x${i}`, name: `新人 ${i}`, empNo: `X${i}`, roles: ['开发'], groupId: i % 2 ? 'gcl' : null, max: 100, active: true, leaves: [] };
};
const names = (page: Shown) => page.all('tr', (r) => /main-tr/.test(String(r.props.class))).map((r) => r.all('a')[0].text);

test('V20 排序和分页：同值按编号排定，空的总在最后，换页长停在原来那一条', async (t) => {
  const { list: { sortRows, pageOf, csvOf } } = await startPages(t);
  type Row = { id: string; n: number | null };
  const rows: Row[] = [{ id: 'b', n: 1 }, { id: 'c', n: null }, { id: 'a', n: 1 }, { id: 'd', n: 2 }], cols: ListCol<Row>[] = [{ key: 'n', label: '数', by: (r) => r.n }];
  assert.deepEqual(sortRows(rows, cols, { key: 'n', desc: false }).map((r) => r.id), ['a', 'b', 'd', 'c']);
  assert.deepEqual(sortRows(rows, cols, { key: 'n', desc: true }).map((r) => r.id), ['d', 'a', 'b', 'c']);
  assert.deepEqual(sortRows(rows, cols, null).map((r) => r.id), ['b', 'c', 'a', 'd'], '没点排序的照原来的次序');
  assert.deepEqual([pageOf(60, 50, 86), pageOf(60, 20, 86), pageOf(80, 20, 45), pageOf(0, 20, 0)], [1, 3, 2, 0]);
  const words: ListCol<{ id: string; t: string }>[] = [{ key: 't', label: '名称', by: (r) => r.t }, { key: 'x', label: '操作', act: true }];
  assert.equal(csvOf([{ id: '1', t: '=1+1' }, { id: '2', t: '甲,"乙"\n丙' }], words), `名称\r\n'=1+1\r\n"甲,""乙""\n丙"`);
});

test('V21 人员名单：第 4 页第一条是第 61 条，换成每页 50 条到第 2 页；改了筛选回第一页；从别处回来还在原来那页', async (t) => {
  const pages = await startPages(t, { prepare: many(80) }), at = '#/settings/people';
  await pages.as('adm');
  assert.match(pages.go(at).text, /第 1～20 人，共 \d+ 人/);
  for (let i = 0; i < 3; i++) press(pages.go(at), '下一页');
  const [first] = names(pages.go(at));
  assert.match(pages.go(at).text, /第 61～80 人/);
  pages.go('#/home');
  assert.match(pages.go(at).text, /第 61～80 人/);
  const [fifty] = pages.go(at).all('fieldset', (f) => f.props['aria-label'] === '每页条数')[0].all('input').slice(1);
  (fifty.props.onChange as () => void)();
  const shown = pages.go(at);
  assert.match(shown.text, /第 51～100 人/);
  assert.ok(names(shown).includes(first), '原来第一条还看得到');
  assert.match(pages.go(`${at}?q=新人`).text, /第 1～50 人，共 80 人/);
  // 筛出来不到一页的不摆页码
  assert.doesNotMatch(pages.go(`${at}?q=X7`).text, /每页/);
  // 排序对全体，不只对这一页
  press(pages.go(`${at}?q=新人`), '按姓名排序');
  assert.deepEqual(names(pages.go(`${at}?q=新人`)).slice(0, 3), ['新人 0', '新人 1', '新人 2']);
});

test('V22 按组筛选：组少用标签，25 个组换成能搜的多选；未分组和不分组分开', async (t) => {
  const pages = await startPages(t, { prepare: (s) => {
    many(4)(s);
    s.people.x2.apart = true;
    for (let i = 0; i < 25; i++) {
      s.groups[`k${i}`] = { ...s.groups.gcl, id: `k${i}`, name: `云侧第 ${i} 组` };
      s.people[`k${i}`] = { ...s.people.x1, id: `k${i}`, name: `云侧 ${i}`, empNo: `K${i}`, groupId: `k${i}` };
    }
  } });
  await pages.as('adm');
  const page = pages.go('#/settings/people');
  assert.ok(page.can.includes('全部组'), page.can.slice(0, 20).join('、'));
  assert.deepEqual(names(pages.go('#/settings/people?group=k1,k2')).sort(), ['云侧 1', '云侧 2']);
  assert.ok(pages.go('#/settings/people?group=k1,k2').can.includes('已选 2 个组'));
  assert.ok(names(pages.go('#/settings/people?group=none&q=新人')).includes('新人 0'));
  assert.deepEqual(names(pages.go('#/settings/people?group=apart&q=新人')), ['新人 2']);
});

test('V23 列表设置只归本人：换浏览器还在，别人看不到，不进操作记录；没有身份不能存', async (t) => {
  const pages = await startPages(t), { server, client } = pages;
  const post = (who: string, body: object) => fetch(`${server.origin}/api/v2/prefs`, { method: 'POST', headers: { 'content-type': 'application/json', ...server.headers(who) }, body: JSON.stringify(body) });
  const before = (await server.state()).seq, value = { size: 50, show: { e: true }, favs: [{ name: '云侧', f: { group: 'gsv' } }] };
  assert.equal((await post('dm', { key: 'list:set.people', value })).status, 200);
  await pages.as('dm');
  assert.deepEqual(client.prefOf('list:set.people'), value);
  assert.ok(pages.go('#/settings/people').all('th').some((x) => x.text.includes('工号')), '打开过的列还在');
  await pages.as('tm');
  assert.equal(client.prefOf('list:set.people'), undefined);
  assert.ok(!pages.go('#/settings/people').all('th').some((x) => x.text.includes('工号')));
  assert.equal((await server.state()).seq, before);
  assert.equal((await post('dm', { key: '../x y', value: 1 })).status, 400);
  assert.equal((await post('dm', { key: 'a', value: 'x'.repeat(50_000) })).status, 400);
  assert.equal((await post('dm', { key: 'list:set.people', value: null })).status, 200);
  await pages.as('dm');
  assert.equal(client.prefOf('list:set.people'), undefined);
});

test('V15 核实队列：20 个分三批，同时最多查两个；关掉页面前已经查完的都存下', async (t) => {
  let now = 0, most = 0, asked = 0;
  const provider = { ...flat(papers()), async checkVersion({ version }: { version: { name: string } }) {
    asked++;
    most = Math.max(most, ++now);
    await new Promise((go) => setTimeout(go, 5));
    now--;
    return { status: 'complete', items: [{ id: `PV-${version.name}`, name: version.name }] };
  } } as SourceProvider;
  const pages = await startPages(t, { options: { source: serve(provider).service }, prepare: (s) => {
    for (let i = 0; i < 20; i++) s.versions[`z${i}`] = { id: `z${i}`, componentId: 'c-cle', no: `3.0.${i}`, srcId: null, by: '手填' } as Version;
  } });
  await pages.as('dm');
  await pages.checks.add(Array.from({ length: 20 }, (_, i) => `z${i}`));
  assert.deepEqual([asked, most <= 2, pages.checks.now, pages.checks.lost], [20, true, null, []]);
  const { state } = await pages.server.state() as { state: State };
  assert.equal(Array.from({ length: 20 }, (_, i) => state.versions[`z${i}`]).filter((v) => v.seen && v.srcId === `PV-${v.no}`).length, 20);
});

test('V28 改动记录：核实、多组投入、组长、管理范围都写成看得懂的字，没有内部字段名', async (t) => {
  const pages = await startPages(t, { options: { source: serve({ ...flat(papers()), checkVersion: () => ({ status: 'complete', items: [{ id: 'PV-9', name: '3.0.9' }] }) } as SourceProvider).service }, prepare: (s) => {
    s.versions.z9 = { id: 'z9', componentId: 'c-cle', no: '3.0.9', srcId: null, by: '手填' } as Version;
  } });
  const { client, act, server } = pages, save = async (type: string, payload: object, set: object = {}) => {
    const done = await client.commit(type, { ...act.form(type as never, payload).vals, ...payload, ...set });
    assert.ok(done.ok, `${type}：${JSON.stringify([done.trouble, done.errors])}`);
  };
  await pages.as('adm');
  await pages.checks.add(['z9']);
  await save('ver.unlink', { versionId: 'z9' }, { reason: '不是同一份' });
  await save('person.edit', { personId: 'dev1' }, { joins: [{ groupId: 'gcl', ratio: 60 }, { groupId: 'gsv', ratio: 40 }] });
  await save('group.edit', { groupId: 'gcl' }, { deputyIds: ['dev2'] });
  await save('person.edit', { personId: 'dma' }, { scope: ['gcl', 'gsv'] });
  const { body } = await server.call('/audit?limit=20', 'adm'), lines = body.rows.flatMap((r: { changes?: { label: string; before: string; after: string }[] }) => r.changes ?? []).map((l: { label: string; before: string; after: string }) => `${l.label}：${l.before} → ${l.after}`), all = lines.join('\n');
  for (const want of [/DevOps 核实：空 → 3\.0\.9（.+核实）/, /解除过的 DevOps 标识：空 → PV-9/, /各组投入：.*客户端组 60%.*云服务组 40%/, /副组长：空 → 开发 2/, /管理的组：空 → 客户端组、云服务组/]) assert.match(all, want);
  assert.doesNotMatch(all, /\[object|undefined|已填写|\bg(cl|sv)\b/);
});

test('V24 列表设置存得住：页长点了就送到；常用筛选存住才算，另一个标签页的不被盖掉，满 30 组不丢旧的', async (t) => {
  const pages = await startPages(t), { server, client, list: { favWith } } = pages, at = '#/settings/people';
  const kept = async () => (await server.call('/prefs', 'adm')).body.prefs as Record<string, any>;
  await pages.as('adm');
  // 点一下就定的不等：不停留也已经存了
  client.setPref('list:set.people', { size: 50 }, true);
  await new Promise((go) => setTimeout(go, 60));
  assert.equal((await kept())['list:set.people'].size, 50);
  // 攒着没存的，换身份以前送出去，记在原来的人名下
  client.setPref('list:set.people', { size: 100 });
  await client.login('adm').catch(() => undefined);
  assert.equal((await kept())['list:set.people'].size, 100);
  // 别的标签页刚存了一组，这边再存一组，两组都在；改页长也碰不到
  const post = (value: unknown) => server.call('/prefs', 'adm', { key: 'favs:set.people', value });
  await post([{ name: '云侧', f: { group: 'gsv' } }]);
  await client.keepPref<any>('favs:set.people', (l) => favWith(l ?? [], '端侧', { group: 'gcl' }));
  client.setPref('list:set.people', { size: 20 }, true);
  assert.deepEqual((await kept())['favs:set.people'].map((x: { name: string }) => x.name), ['云侧', '端侧']);
  // 存过的收在“常用筛选”里：平时只占一个按钮，条件正好是哪一组就写哪一组
  assert.match(pages.go(at).text, /常用筛选/);
  assert.doesNotMatch(pages.go(at).text, /端侧常用|常用筛选：/);
  assert.match(pages.go(`${at}?group=gcl`).text, /常用筛选：端侧/);
  // 重名、满了都不动原来的
  const full = Array.from({ length: 30 }, (_, i) => ({ name: `第 ${i} 组`, f: { q: `${i}` } }));
  await post(full);
  await assert.rejects(client.keepPref<any>('favs:set.people', (l) => favWith(l, '再来一组', { q: 'x' })), /最多保存 30 组/);
  await assert.rejects(client.keepPref<any>('favs:set.people', (l) => favWith(l, '第 3 组', { q: 'x' })), /已有“第 3 组”/);
  assert.deepEqual((await kept())['favs:set.people'], full);
  assert.deepEqual(favWith(full, '改过名', {}, '第 0 组')[0], { name: '改过名', f: { q: '0' } });
  // 没存住要让人知道，页面上也不当成存了
  const real = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new Error('断网'));
  await assert.rejects(client.keepPref<any>('favs:set.people', () => []), /无法连接/).finally(() => { globalThis.fetch = real; });
  assert.equal((client.prefOf('favs:set.people') as unknown[]).length, 2);
});

test('V25 全部任务：按火车、班次、组、风险、近几天筛选；默认列随角色；失效的条件能去掉', async (t) => {
  const pages = await startPages(t), { client } = pages, at = '#/demand/tasks';
  await pages.as('tm');
  const rows = (hash = at) => pages.go(hash).all('tr', (r) => /main-tr/.test(String(r.props.class))), heads = () => pages.go(at).all('th').map((x) => x.text.replace(/[↕↑↓]/g, '').trim()).filter(Boolean);
  const { state } = await pages.server.state() as { state: State };
  assert.equal(rows().length, 20, '先出一页');
  const open = Object.values(state.tasks).filter((k) => !['已完成', '已取消'].includes(k.state));
  assert.match(pages.go(at).text, new RegExp(`未完成 ${open.length} 项任务`));
  assert.match(pages.go(`${at}?group=gcl`).text, new RegExp(`未完成 ${open.filter((k) => k.groupId === 'gcl').length} 项任务`));
  assert.match(pages.go(`${at}?phase=测试&state=done`).text, new RegExp(`已完成 ${Object.values(state.tasks).filter((k) => k.state === '已完成' && k.phase === '测试').length} 项任务`));
  const near = +/未完成 (\d+) 项/.exec(pages.go(`${at}?near=7`).text)![1], far = +/未完成 (\d+) 项/.exec(pages.go(`${at}?near=60`).text)![1];
  assert.ok(near > 0 && near < far && far <= open.length, `${near} ${far}`);
  assert.match(pages.go(`${at}?group=gcl,没了`).text, /1 个筛选条件已失效/);
  await pages.as('dma');
  assert.match(pages.go(at).text, /我管理的2/, '经理默认只看自己管的几列火车');
  assert.ok(heads().includes('最晚就绪日') && !heads().includes('核实情况'));
  await pages.as('se1');
  assert.ok(heads().includes('核实情况') && heads().includes('前序任务') && !heads().includes('最晚就绪日'));
  assert.equal(client.prefOf('list:tasks'), undefined, '默认列不当成本人改过的');
});

// R20：同一批工作，预计赶不上的正是最要协调的，按计划的班次选要选得出来
test('V26 按班次选任务看计划：预计改到下一班的仍在原班次，写明两个班次；上了车、发布了的按实际，撤出的不算；共用的只列一次', async (t) => {
  const { state } = sceneData('s0'), [one, two] = ['am-9.3', 'am-9.4'], c = calc(state);
  const see = (s: State, shiftId: Id) => within({ state: s, me: s.people.dm } as Ctx, () => q.tasks({ state: 'all', shiftIds: [shiftId] }).rows);
  const live = Object.values(state.targets).filter((g) => c.live(g)), duty = Object.values(state.tasks).filter((k) => k.state !== '已取消' && k.serves.some((i) => state.targets[i].plan === one && c.live(state.targets[i])));
  const late = live.find((g) => g.plan === one && c.target[g.id].forecast === two && duty.some((k) => k.serves.includes(g.id)))!, task = duty.find((k) => k.serves.includes(late.id))!;
  const rows = see(state, one), row = rows.find((r) => r.id === task.id)!;
  assert.deepEqual(duty.filter((k) => !rows.some((r) => r.id === k.id)).map((k) => k.id), [], '计划这一班的一项不漏');
  assert.match(row.shift, /计划 9\.3，预计 9\.4/);
  assert.ok(!see(state, two).some((r) => r.id === task.id && !r.shiftIds.includes(two)));
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  const other = structuredClone(state), g = other.targets[late.id];
  g.board = { shiftId: two, on: other.today, by: 'dm' } as typeof g.board;
  assert.deepEqual([one, two].map((k) => see(other, k).some((r) => r.id === task.id)), [task.serves.some((i) => i !== g.id && other.targets[i].plan === one), true], '上了车按实际的班次');
  const gone = structuredClone(state);
  for (const i of task.serves) gone.targets[i].withdrawn = { on: gone.today, by: 'dm', reason: '不做了' } as (typeof g)['withdrawn'];
  assert.ok(!see(gone, one).some((r) => r.id === task.id), '撤出的不算');
});

// R21：勾选是本人这一次挑的
test('V27 跨页勾选：换身份就清掉，切回来也不恢复；不在当前结果里的先定留不留，换成别的几条要重新问；导出已选的含留下的', async (t) => {
  const pages = await startPages(t), at = '#/demand/tasks';
  await pages.as('dla');
  const { state } = await pages.server.state() as { state: State }, mine = Object.values(state.tasks).filter((k) => k.groupId === 'gcl' && !['已完成', '已取消'].includes(k.state)).map((k) => k.id);
  const see = (q = '') => pages.go(`${at}${q}`), bulk = (p: Shown) => p.all('div', (d) => d.props.class === 'bulk')[0]?.text.replace(/\s+/g, ' ') ?? '';
  const tick = (id: Id, q: string) => {
    const [row] = see(q).all('tr', (r) => /main-tr/.test(String(r.props.class)) && r.all('a').some((a) => String(a.props.href).includes(id)));
    assert.ok(row, id);
    (row.all('input')[0].props.onChange as (e: object) => void)({ currentTarget: { checked: true } });
  };
  tick(mine[0], '?group=gcl');
  press(see('?group=gcl'), `选择全部 ${mine.length} 项筛选结果`);
  assert.match(bulk(see('?group=gcl')), new RegExp(`已选 ${mine.length} 项.*转交`));
  // 乙来了：一项都没勾；甲再回来，也不接着上次那一批
  await pages.as('dlb');
  assert.equal(bulk(see()), '');
  await pages.as('dla');
  assert.equal(bulk(see()), '');

  // 筛选以外的先定留不留，定了才能办、才能导出
  const [a, b] = mine, find = (id: Id) => `?q=${encodeURIComponent(state.tasks[id].name)}`;
  const apart = (x: Id, y: Id) => !see(find(y)).all('a').some((l) => String(l.props.href).includes(x));
  assert.ok(apart(a, b) && apart(b, a), '两次搜索互不包含');
  tick(a, find(a));
  tick(b, find(b));
  assert.match(see(find(b)).text, /已选的 2 项中有 1 项不在当前结果中/);
  assert.match(bulk(see(find(b))), /请先在上方选择是否保留当前结果以外的 1 项/);
  assert.doesNotMatch(bulk(see(find(b))), /转交/);
  press(see(find(b)), '全部保留');
  assert.match(bulk(see(find(b))), /已选 2 项.*转交/);
  // 同样是一项在外面，换成了没问过的那一项
  assert.match(bulk(see(find(a))), /请先在上方选择/);
  press(see(find(a)), '只保留当前结果');
  assert.match(bulk(see(find(a))), /已选 1 项.*转交/);
});
