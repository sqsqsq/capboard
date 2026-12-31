// 2.2.0 全站筛选：点名要看的不被上次的筛选挡住；筛选以外的已选先说清；没有的对象不写成 0。用到页面源码，不随包。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Id, State } from '../src/plan/types.ts';
import type { FormCtx } from '../src/web/ui/stack.ts';
import { heard, startPages, type Shown } from './support/pages.ts';
import { fileOf, flat, scene, serve, type Paper } from './support/source.ts';

const press = (page: Shown, label: string) => {
  const [button] = page.all('button', (b) => b.text === label);
  assert.ok(button, `没有“${label}”：${page.can.join('、')}`);
  (button.props.onClick as (e: object) => void)({ currentTarget: null });
};

test('V31 引入时换了筛选：筛选以外的已选先确认，确认以前、没有匹配时都不能引入；换成别的几张要重新确认', async (t) => {
  const pages = await startPages(t, { options: { source: serve(undefined).service } }), { act, forms, pull } = pages;
  await pages.as('se1');
  const at = (name: string, no: string) => ({ component: { name }, version: { name: no } }), ios = at('IOSForA', '1.0.10.300'), cloud = at('CloudE', '1.0.199.399');
  const list: Paper[] = [
    { type: 'RR', no: 'RR-7801', name: '端云协作' },
    { type: 'SR', no: 'SR-7811', name: '终端交互', parent: 'RR-7801', ...ios }, { type: 'AR', no: 'AR-7811', name: '终端实现', parent: 'SR-7811', ...ios },
    { type: 'SR', no: 'SR-7812', name: '云侧接口', parent: 'RR-7801', ...cloud }, { type: 'AR', no: 'AR-7812', name: '云侧实现', parent: 'SR-7812', ...cloud }
  ];
  const { id: pullId } = await pull.file(new File([new Uint8Array(fileOf(list))], '单据.json')), first = act.form('import.version', { file: true, pullId });
  const own = ['SR-7811', 'AR-7811'], other = ['SR-7812', 'AR-7812'];
  const main = (manage: string[], find?: object) => {
    const vals = { ...first.vals, manage, find }, ctx = { opts: act.form('import.version', vals).opts, pv: act.preview('import.version', vals), set() {}, payload: {} } as unknown as FormCtx, { main: of, submit } = forms['import.version'];
    return (of!(vals, ctx) || undefined)?.off ?? (typeof submit === 'function' ? submit(vals, ctx) : submit);
  };
  assert.equal(main([...own, ...other]), '引入 1 条需求（2 个 SR、2 个 AR）');
  assert.equal(main([...own, ...other], { part: 'IOSForA' }), '请先确认是否引入筛选以外的 2 个单据');
  assert.equal(main(own, { part: 'IOSForA' }), '引入 1 条需求（1 个 SR、1 个 AR）');
  assert.equal(main([...own, ...other], { part: 'IOSForA', keep: other }), '引入 1 条需求（2 个 SR、2 个 AR）', '确认过保留的照原样引入');
  assert.equal(main([...own, ...other], { part: 'CloudE', keep: other }), '请先确认是否引入筛选以外的 2 个单据', '换了部件，外面的是另外几张');
  assert.equal(main(own, { text: '没有这一条', keep: own }), '当前筛选没有匹配的单据，请先清除筛选');
});

const at = (name: string, no: string) => ({ component: { name }, version: { name: no } }), IOS = at('IOSForA', '1.0.10.300'), CLOUD = at('CloudE', '1.0.199.399');
/** 7 条需求：第 1 条两个部件都有，2～4 只有 IOSForA，5～7 只有 CloudE */
const seven: Paper[] = ['端云协作', '端内展示', '本地通知', '端内联调', '接入云服务', '云端索引', '云端搜索'].flatMap((name, i) => [
  { type: 'RR', no: `RR-780${i + 1}`, name },
  ...[i < 4 && { k: 1, on: IOS, side: '终端' }, (!i || i > 3) && { k: 2, on: CLOUD, side: '云侧' }].filter((one) => !!one).flatMap(({ k, on, side }) => [
    { type: 'SR', no: `SR-78${i + 1}${k}`, name: `${side}设计 ${i + 1}`, parent: `RR-780${i + 1}`, ...on },
    { type: 'AR', no: `AR-78${i + 1}${k}`, name: `${side}实现 ${i + 1}`, parent: `SR-78${i + 1}${k}`, ...on }
  ])
] as Paper[]);
const both = (...nos: number[]) => nos.flatMap((no) => [`AR-78${no}`, `SR-78${no}`]).sort(), ios = both(11, 21, 31, 41), cloud = both(12, 52, 62, 72);
/** 真页面里的“引入”：一步步点，每一步都在上一步的结果上画出来再点，和人用的时候先后一样 */
function intake({ act, forms, paint }: Awaited<ReturnType<typeof startPages>>, payload: object) {
  const type = 'import.version', { body, main, submit } = forms[type];
  let vals = act.form(type, payload).vals;
  const draw = () => {
    const ctx = { opts: act.form(type, vals).opts, pv: act.preview(type, vals), set: (to: object) => { vals = { ...vals, ...to }; }, payload } as unknown as FormCtx;
    const put = (key: string, set?: { render?: (at: object) => unknown }) => (key === 'manage' ? set?.render?.({ id: 'x' }) : null), off = (main!(vals, ctx) || undefined)?.off;
    return { ui: paint(() => body!(put as never, vals, ctx)), off, label: off ?? (typeof submit === 'function' ? submit(vals, ctx) : submit) };
  };
  const check = (el: Shown | undefined, yes: boolean) => {
    assert.ok(el && !el.props.disabled, '没有这个能点的勾选框');
    (el.props.onChange as (e: object) => void)({ currentTarget: { checked: yes } });
  };
  return {
    get label() { return draw().label; },
    get off() { return draw().off; },
    get asks() { return draw().ui.can.includes('保留全部已选'); },
    get picked() { return (vals.manage as string[]).toSorted(); },
    get brief() { return Object.fromEntries((act.preview(type, vals) as { brief?: { name: string; text: string }[] }).brief!.map(({ name, text }) => [name, text])); },
    press: (label: string) => press(draw().ui, label),
    part(name: string) { (draw().ui.all('select', (el) => el.props['aria-label'] === '按部件筛选')[0].props.onChange as (e: object) => void)({ currentTarget: { value: name } }); },
    tick: (no: string, yes: boolean) => check(draw().ui.all('input', (el) => String(el.props['aria-label']).startsWith(`将 ${no} `))[0], yes),
    all: (yes: boolean) => check(draw().ui.all('label', (el) => el.text.startsWith('选择全部'))[0]?.all('input')[0], yes),
    set: (to: object) => { vals = { ...vals, ...to }; },
    async save() {
      const done = await act.commit(type, vals) as { ok: boolean; receipt: { title: string; changes: string[] } };
      assert.ok(done.ok, JSON.stringify(done));
      return done.receipt;
    }
  };
}
const fromFile = async ({ pull }: Awaited<ReturnType<typeof startPages>>, list = seven) => ({ file: true, pullId: (await pull.file(new File([new Uint8Array(fileOf(list))], '单据.json'))).id });

test('V31 取消勾选以后，说过的“保留”跟着作废：再勾回来、又落在筛选以外，要重新确认；从文件、按部件版本都一样', async (t) => {
  const pages = await startPages(t, { prepare: (s) => { s.sourceOn = true; }, options: { source: serve(flat(seven)).service } });
  await pages.as('dm');
  const refs = [{ compText: 'IOSForA', no: '1.0.10.300' }, { compText: 'CloudE', no: '1.0.199.399' }], ways = [await fromFile(pages), { refs, pullId: (await pages.pull.versions({ refs })).id }], slipped: string[] = [];
  for (const payload of ways) {
    const say = 'refs' in payload ? '按部件版本' : '从文件', start = () => {
      const f = intake(pages, payload);
      f.part('IOSForA');
      assert.deepEqual([f.asks, f.off], [true, '请先确认是否引入筛选以外的 8 个单据'], say);
      f.press('保留全部已选');
      assert.deepEqual([f.asks, f.off, f.picked], [false, undefined, [...ios, ...cloud].sort()], say);
      return f;
    };
    // 每一种取消，都是先说了保留，再取消，清掉筛选勾回来，再筛一次
    const undo: Record<string, (f: ReturnType<typeof intake>) => void> = {
      只保留当前匹配: (f) => { f.press('只保留当前匹配'); assert.deepEqual(f.picked, ios); f.press('清除筛选'); },
      单独取消一个SR: (f) => { f.press('清除筛选'); f.tick('SR-7852', false); },
      单独取消一个AR: (f) => { f.press('清除筛选'); f.tick('AR-7852', false); },
      批量取消匹配的: (f) => { f.part('CloudE'); f.all(false); f.press('清除筛选'); },
      取消全选: (f) => { f.press('清除筛选'); f.all(false); assert.deepEqual(f.picked, []); }
    };
    for (const [how, go] of Object.entries(undo)) {
      const f = start();
      go(f);
      assert.ok(!f.picked.includes('AR-7852'), how);
      f.tick(how === '单独取消一个AR' ? 'AR-7852' : 'SR-7852', true);
      assert.ok(['SR-7852', 'AR-7852'].every((no) => f.picked.includes(no)), how);
      f.part('IOSForA');
      if (!f.asks || !/^请先确认是否引入筛选以外的 \d 个单据$/.test(f.off ?? '')) slipped.push(`${say}，${how}：没有再问，${f.label}`);
      f.press('只保留当前匹配');
      assert.deepEqual([f.asks, f.off, f.picked], how === '取消全选' ? [false, '请至少勾选一条未引入的条目', []] : [false, undefined, ios], how);
    }
    // 没改过选择的不反复问；整条需求都要的是明确选的，也不问
    const f = start();
    for (const part of ['all', 'IOSForA']) f.part(part);
    assert.deepEqual([f.asks, f.off], [false, undefined], `${say}：说过保留、没再动过`);
    f.press('只保留当前匹配');
    f.press('选择整条需求的全部单据');
    assert.deepEqual([f.asks, f.off, f.picked], [false, undefined, [...ios, ...both(12)].sort()], `${say}：整条需求`);
  }
  assert.deepEqual(slipped, []);
});

test('V30 分两次引入同一份文件：按钮、预览、回执是同一个数，新增和补充的需求分开写，此前记录过的写明是哪几张；再引入一次没有新增', async (t) => {
  const pages = await startPages(t, { options: { source: serve(undefined).service } }), { store } = pages;
  await pages.as('dm');
  const mine = () => ({
    rrs: Object.values(store.state.demands).filter((d) => d.rr?.startsWith('RR-78')).map((d) => d.rr).sort(),
    managed: [...Object.values(store.state.srs), ...Object.values(store.state.ars)].filter((one) => one.managed && /-78\d\d$/.test(one.no)).map((one) => one.no).sort(),
    dev: Object.values(store.state.tasks).filter((k) => k.phase === '开发' && k.arNos.some((no) => /^AR-78\d\d$/.test(no))).map((k) => [k.id, ...k.arNos])
  });
  let f = intake(pages, await fromFile(pages));
  f.part('IOSForA');
  f.press('只保留当前匹配');
  const says: object[] = [], one = async () => {
    const 按钮 = f.label, 预览 = f.brief.本次选择, got = await f.save();
    says.push({ 按钮, 预览, 回执: got.title });
    return got;
  };
  assert.deepEqual([f.brief.新增需求, f.brief.补充已有需求, f.brief.此前已记录], ['4 条', undefined, undefined]);
  const first = await one(), was = mine();
  assert.ok(first.changes.includes('引入，暂不纳入管理：1 个 SR、1 个 AR'), first.changes.join('；'));
  assert.deepEqual([was.rrs.length, was.managed, was.dev.length], [4, ios, 4]);

  f = intake(pages, await fromFile(pages));
  f.part('CloudE');
  f.all(true);
  const { brief } = f, { changes } = await one(), now = mine();
  assert.deepEqual(says, [
    { 按钮: '引入 4 条需求（4 个 SR、4 个 AR）', 预览: '4 条需求，含 4 个 SR、4 个 AR', 回执: '已引入 4 条需求（4 个 SR、4 个 AR）' },
    { 按钮: '引入 4 条需求（4 个 SR、4 个 AR）', 预览: '4 条需求，含 4 个 SR、4 个 AR', 回执: '已引入 4 条需求（4 个 SR、4 个 AR），其中新增 3 条，补充 1 条' }
  ]);
  assert.deepEqual([brief.新增需求, brief.补充已有需求, brief.此前已记录, brief.新增任务], ['3 条', '1 条，含 1 个 SR、1 个 AR', '1 个 SR、1 个 AR，本次纳入管理', '4 项开发']);
  for (const line of ['新增 4 项开发，待 SE 分工', '补充 1 条已有需求：端云协作', '此前已记录、本次纳入管理：SR-7812、AR-7812', '另有 4 个 SR、4 个 AR 此前已纳入管理，不计入本次引入']) assert.ok(changes.includes(line), `没有“${line}”：${changes.join('；')}`);
  // 和存下来的对得上：多 3 条需求、4 个 SR、4 个 AR、4 项开发，原来的任务还是那几项
  assert.deepEqual([now.rrs.length, now.managed, now.dev.length], [7, [...ios, ...cloud].sort(), 8]);
  assert.deepEqual(now.dev.filter(([id]) => was.dev.some(([old]) => old === id)), was.dev);
  assert.equal(new Set(now.dev.map(([, no]) => no)).size, 8, '每个 AR 只有一项开发任务');
  assert.equal(intake(pages, await fromFile(pages)).off, '文件中的单据均已在看板中');
  assert.deepEqual(mine(), now);
});

test('V30 有同名需求的：没确认是不是同一条，不算进按钮、预览和回执；确认是同一条，算补充已有需求', async (t) => {
  const pages = await startPages(t, { prepare: (s) => { const d = s.demands[s.order.find((id) => !s.demands[id].rr && s.demands[id].kind === '需求')!]; d.name = '端内展示'; }, options: { source: serve(undefined).service } });
  await pages.as('dm');
  const { id } = Object.values(pages.store.state.demands).find(({ name }) => name === '端内展示')!, f = intake(pages, await fromFile(pages));
  assert.deepEqual([f.label, f.brief.本次选择, f.brief.新增需求, f.brief['待确认，本次不引入']], ['引入 6 条需求（7 个 SR、7 个 AR）', '6 条需求，含 7 个 SR、7 个 AR', '6 条', '1 条需求']);
  f.set({ match: { 'RR-7802': id } });
  assert.deepEqual([f.label, f.brief.本次选择, f.brief.新增需求, f.brief.补充已有需求], ['引入 7 条需求（8 个 SR、8 个 AR）', '7 条需求，含 8 个 SR、8 个 AR', '6 条', '1 条，含 1 个 SR、1 个 AR']);
  const had = Object.keys(pages.store.state.demands).length, { title, changes } = await f.save();
  assert.equal(title, '已引入 7 条需求（8 个 SR、8 个 AR），其中新增 6 条，补充 1 条');
  assert.ok(changes.includes('补充 1 条已有需求：端内展示'), changes.join('；'));
  assert.deepEqual([Object.keys(pages.store.state.demands).length - had, pages.store.state.demands[id].rr], [6, 'RR-7802']);
});

test('V30 补充的单据还没定放哪项交付内容：预览写暂不纳入管理，回执不说成已引入', async (t) => {
  const pages = await startPages(t, { options: { source: serve(undefined).service }, prepare: (s) => {
    const d = s.demands[s.order.find((id) => s.demands[id].kind === '需求' && Object.values(s.contents).filter((one) => one.demandId === id).length > 1)!];
    d.name = '端内展示'; d.rr = null;
  } });
  await pages.as('dm');
  const { id } = Object.values(pages.store.state.demands).find(({ name }) => name === '端内展示')!, f = intake(pages, await fromFile(pages));
  f.set({ match: { 'RR-7802': id }, manage: [...both(21, 31)] });
  assert.deepEqual([f.label, f.brief.本次选择, f.brief.暂不纳入管理], ['引入 2 条需求（2 个 SR、2 个 AR）', '2 条需求，含 2 个 SR、2 个 AR', '1 个 SR、1 个 AR，所属交付内容待选择']);
  const { title, changes } = await f.save(), { srs, ars } = pages.store.state;
  assert.equal(title, '已引入 1 条需求（1 个 SR、1 个 AR）');
  assert.ok(changes.includes('引入，暂不纳入管理：1 个 SR、1 个 AR'), changes.join('；'));
  assert.deepEqual([srs['SR-7821'], ars['AR-7821'], srs['SR-7831'], ars['AR-7831']].map((one) => !!one.managed), [false, false, true, true]);
});

test('V32 从首页、通知点名看一项任务：上次筛的火车挡不住；不归自己、已取消、没有的写明去了哪', async (t) => {
  const pages = await startPages(t), { client } = pages, rows = (p: Shown) => p.all('tr', (r) => /main-tr/.test(String(r.props.class)));
  await pages.as('dev3');
  const { state } = await pages.server.state('dev3') as { state: State }, task = state.tasks.K105, on = state.targets[task.serves[0]].trainId;
  const far = Object.values(state.tasks).find((k) => k.ownerId === 'dev3' && !['已完成', '已取消'].includes(k.state) && k.serves.length && k.serves.every((i) => state.targets[i].trainId !== on))!, held = state.targets[far.serves[0]].trainId;
  client.setPref('list:mine', { last: { train: held } }, true);
  const page = pages.go('#/mine?task=K105');
  assert.deepEqual(rows(page).filter((r) => /\bat\b/.test(String(r.props.class))).map((r) => /iOS 多端同步开发/.test(r.text)), [true], '定位到那一项');
  assert.ok(rows(page).length > rows(pages.go(`#/mine?train=${held}`)).length, '这一次看全部火车');
  assert.match(page.text, /正在查看“.*iOS 多端同步/);
  assert.ok(page.can.some((l) => l === `恢复筛选：${state.trains[held].name}`), page.can.join('、'));
  assert.deepEqual((client.prefOf('list:mine') as { last: object }).last, { train: held }, '本人上次的筛选不动');
  // 近期完成的也跟着火车筛；点名要看的是它，照样看得到
  const [done] = Object.values(state.tasks).filter((k) => k.ownerId === 'dev3' && k.state === '已完成' && k.serves.length && k.serves.every((i) => state.targets[i].trainId !== held));
  assert.doesNotMatch(pages.go(`#/mine?train=${held}`).text, /近期完成/);
  const past = pages.go(`#/mine?task=${done.id}`);
  assert.deepEqual([/正在查看/.test(past.text), rows(past).some((r) => /\bat\b/.test(String(r.props.class)))], [true, true]);
  // 不在自己名下的、没有的
  const others = Object.values(state.tasks).find((k) => k.ownerId && k.ownerId !== 'dev3' && !k.people.includes('dev3') && k.state !== '已完成' && k.state !== '已取消' && !k.splitTo?.length)!;
  assert.match(pages.go(`#/mine?task=${others.id}`).text, new RegExp(`不在我的任务中：现由${state.people[others.ownerId!].name} ?负责`));
  assert.match(pages.go('#/mine?task=K不存在').text, /未找到要查看的任务/);
  assert.match(pages.go(`#/demand/${task.demandId}/work?task=${others.demandId === task.demandId ? 'K不存在' : others.id}`).text, /未找到要查看的任务|不在当前分工中/);
});

test('V32 新点进来的页面滚到点名那一项就停在那；后退才盯着滚回原处', async (t) => {
  const { U } = await startPages(t), frames: (() => void)[] = [], g = globalThis as unknown as Record<string, unknown>;
  const kept = Object.fromEntries(['history', 'scrollTo', 'scrollY', 'requestAnimationFrame'].map((k) => [k, g[k]]));
  t.after(() => { Object.assign(g, kept); });
  const history = { state: { n: 0, y: 0 } as object, pushState: (s: object, _: string, url: string) => { history.state = s; location.hash = url; }, replaceState: (s: object) => { history.state = s; } };
  Object.assign(g, { history, scrollY: 0, scrollTo: (_: number, y: number) => { g.scrollY = y; }, requestAnimationFrame: (f: () => void) => frames.push(f) });
  const draw = () => { for (let i = 0; i < 20; i++) frames.splice(0).forEach((f) => f()); };
  location.hash = '#/home';
  g.scrollY = 300;
  const home = { ...history.state, y: 300 };
  U.visit('#/mine?task=K105');
  U.afterRender();
  assert.equal(g.scrollY, 0, '换了页先回到页首');
  g.scrollY = 557; // 页面自己滚到了目标
  draw();
  assert.equal(g.scrollY, 557, '不会又被拉回页首');
  history.state = home;
  heard.popstate();
  U.afterRender();
  assert.equal(g.scrollY, 300);
  g.scrollY = 40; // 页面还在变高，被挤偏了
  draw();
  assert.equal(g.scrollY, 300, '后退回来，偏了也滚回原处');
});

test('V33 每种角色首页上的链接都有这一页，带的条件都用得上', async (t) => {
  const pages = await startPages(t), { state } = await pages.server.state() as { state: State }, seen = new Set<string>();
  for (const me of ['dm', 'dma', 'dev1', 'dev3', 'dla', 'dlb', 'se1', 'sel', 'tl', 'tm', 'pm1', 'adm'].filter((id) => state.people[id])) {
    await pages.as(me);
    const links = pages.go('#/home').all('a').map((a) => String(a.props.href)).filter((l) => l.startsWith('#/'));
    assert.ok(links.length, me);
    for (const link of new Set(links)) {
      const page = pages.go(link);
      assert.doesNotMatch(page.text, /筛选条件已失效|未找到(?:该|这)|页面不存在/, `${me} ${link}`);
      seen.add(link.split(/[?/]/)[1]);
    }
  }
  assert.ok(seen.size > 3, [...seen].join());
});

test('V34 人力投入：存下来的对象和查看方式对不上、看不了的，写明原因，不写成 0，也不拿别的数顶上', async (t) => {
  const pages = await startPages(t), live = pages.live();
  await pages.as('tm');
  const see = async (query: string) => {
    live.go(`#/analysis/people?${query}`);
    const text = () => live.shown().at(-1)!.text;
    for (let i = 0; /正在汇总/.test(text()); i++) {
      assert.ok(i < 300, '一直没取到');
      await new Promise((r) => setTimeout(r, 10));
    }
    return text();
  };
  const right = await see('at=2027-03&dim=按项目&pick=demand/D1');
  assert.match(right, /返回按项目/);
  assert.match(right, /条/);
  const wrong = await see('at=2027-03&dim=按组&pick=demand/D1');
  assert.match(wrong, /未找到要查看的组.*这里不表示投入为 0/s);
  assert.doesNotMatch(wrong, /待指定|返回按组|符合条件/);
  assert.match(await see('at=2027-03&dim=按项目&pick=demand/D不存在'), /未找到要查看的项目/);
  // 有明细、只是没有匹配的，和真的没有投入分开
  assert.match(await see('at=2027-03&dim=按项目&pick=demand/D1&q=没有这个人'), /没有符合条件的明细.*条明细，均不符合/s);
});

test('V35 筛选结果带进后面的操作：更新可选版本列出筛到的部件；排期勾选换了筛选要先定留不留', async (t) => {
  const pages = await startPages(t, { options: { source: serve(scene('normal')).service }, prepare: (s) => { s.sourceOn = true; } });
  await pages.as('dm');
  const { state } = await pages.server.state() as { state: State };
  const [ask] = pages.acts('#/settings/comps?q=CloudE').filter(({ type }) => type === 'dir.refresh');
  assert.equal(ask, undefined, '按钮自己打开抽屉，不经过操作部件');
  press(pages.go('#/settings/comps?q=CloudE'), '更新这 1 个部件的可选版本');
  const [at] = pages.U.drawers(), names = (p: Shown) => Object.values(state.components).filter((k) => p.text.split('\n').includes(k.name)).map((k) => k.name);
  assert.deepEqual([at.type, (at.payload as { compIds: Id[] }).compIds.map((i) => state.components[i].name)], ['dir.refresh', ['CloudE']]);
  const shown = pages.paint(pages.U.C.Drawer, { type: at.type, payload: at.payload, at });
  assert.deepEqual(names(shown), ['CloudE']);
  assert.doesNotMatch(shown.text, /请先选择部件/);
  pages.U.close();

  const mine = Object.values(state.targets).filter((g) => !g.withdrawn && !g.released && state.trains[g.trainId].managers.includes('dm')), [a] = mine, demand = state.demands[state.contents[a.contentId].demandId];
  const plan = (q = '') => pages.go(`#/plan${q && `?q=${encodeURIComponent(q)}`}`), bulk = (p: Shown) => p.all('div', (d) => d.props.class === 'bulk')[0]?.text.replace(/\s+/g, ' ') ?? '';
  const [box] = plan(demand.name).all('input', (i) => i.props.type === 'checkbox' && /^选择/.test(String(i.props['aria-label'])));
  assert.ok(box, '没有可勾的目标');
  (box.props.onChange as (e: object) => void)({ currentTarget: { checked: true } });
  const none = plan('没有这条需求');
  assert.match(none.text, /个目标不在当前结果中/);
  assert.match(bulk(none), /请先在上方选择是否保留当前结果以外的/);
  assert.doesNotMatch(bulk(none), /安排到|排入|移出/);
});
