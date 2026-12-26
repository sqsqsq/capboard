// 查一次、引入、核对，从服务端的查询入口一直走到看板的数据。三种来源走的是同一段代码。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sceneData } from '../src/demo/store.ts';
import { act, simulate } from '../src/plan/act.ts';
import { diffHow } from '../src/plan/act-import.ts';
import { calc } from '../src/plan/calc.ts';
import { applyChanges, diffState, type Change } from '../src/plan/changes.ts';
import { within, type Ctx } from '../src/plan/ctx.ts';
import { unpackPull, type Comp, type PullWire, type Ver } from '../src/plan/pull.ts';
import { q as Q } from '../src/plan/query.ts';
import { rrExample, rrNo, source as X } from '../src/plan/source.ts';
import type { Ar, Sr, State } from '../src/plan/types.ts';
import type { SourceProvider } from '../src/server/source/contract.ts';
import { bookOf, named, office } from './support/excel.ts';
import { asker, fileOf, flat, noDash, noDocs, papers, scene, serve, type Paper } from './support/source.ts';

const start = sceneData('m1').state;
type Body = Record<string, unknown>;
const NEW = { isNew: true };

/** 一个看板：查、办、存。存的是 JSON 再读出来的改动，和服务端写入一样。 */
function board(source: SourceProvider | undefined, { on = true, me: who = 'se1', bare = false, from = start } = {}) {
  let state: State = { ...structuredClone(from), sourceOn: on };
  if (bare) noDocs(state);
  let { service } = serve(source);
  const ctx = (): Ctx => ({ state, me: state.people[who], platform: service.platform, pulls: service.pullsOf(who) });
  const how = () => ({ ctx: ctx(), asker: { ...asker, id: who } });
  const save = (type: string, payload: object, pull?: PullWire, set: object = {}) => within(ctx(), () => {
    const given = { ...payload, ...(pull ? { pullId: pull.id } : {}) };
    const result = simulate(type, { ...act.form(type, given).vals, ...set }, state.people[who], true);
    if (!result.ok) assert.fail(`${type} 没过：${JSON.stringify(result.errors)}`);
    state = applyChanges(state, JSON.parse(JSON.stringify(diffState(state, result.state))) as Change[]);
    logs.push(...result.logs.map(({ text }) => text));
    return result.receipt as { title: string; changes: string[] };
  });
  const logs: string[] = [];
  return {
    get state() { return state; },
    logs, ctx,
    preview: (type: string, payload: object, pull?: PullWire) => within(ctx(), () => {
      const given = { ...payload, ...(pull ? { pullId: pull.id } : {}) };
      return act.preview(type, { ...act.form(type, given).vals });
    }),
    can: (type: string, payload: object = {}, as = who) => within({ ...ctx(), me: state.people[as] }, () => act.can(type, payload)),
    swap(next: SourceProvider) { ({ service } = serve(next)); },
    query: (kind: string, body: Body) => service.query(kind, body, how()),
    file: (list: object[], use: 'import' | 'refresh' = 'import') => service.file('单据.json', fileOf(list), use, how()),
    save,
    async bring(type: string, kind: string, body: Body, set?: object) {
      const pull = await service.query(kind, body, how());
      return save(type, kind === 'rr' ? { rrNo: body.no } : body, pull, set);
    },
    rr: (wire: PullWire) => within(ctx(), () => X.lookupRR(calc(state), unpackPull(wire))),
    versions: (wire: PullWire) => within(ctx(), () => X.lookupVersions(calc(state), unpackPull(wire))),
    /** 需求、SR、AR、没取消的任务各几条。 */
    count: () => [state.demands, state.srs, state.ars]
      .map((table) => Object.keys(table).length)
      .concat(Object.values(state.tasks).filter((task) => task.state !== '已取消').length),
  };
}
/** 样例带进来的单据本身的样子，不管谁、哪天、哪一份取的。 */
const docs = (state: State) => {
  const mine = <T extends Sr | Ar>(table: Record<string, T>) => Object.values(table)
    .filter(({ no }) => /-9\d{3}$/.test(no))
    .sort((a, b) => a.no.localeCompare(b.no));
  return [
    mine(state.srs).map(({ no, name, rrNo, up, compText, verText }) => ({ no, name, rrNo, up, compText, verText })),
    mine(state.ars).map(({ no, name, srNo, up, compText, verText, dev, test: testers, work, unit }) => ({
      no, name, srNo, up, compText, verText, dev, testers, work, unit
    })),
  ];
};

const FIRST = { no: 'RR-9001' };
const RR = { scope: 'rr', id: 'RR-9001' };
/** 改样例里的一条。 */
const change = (no: string, more: Partial<Paper>) => papers((paper) => (paper.no === no ? { ...paper, ...more } : paper));

test('B02 先按版本、再按 RR，和反过来：单据都只有一份，任务不重复', async () => {
  const [one, two] = [board(scene('normal')), board(scene('normal'))];
  await one.bring('import.version', 'versions', { shiftId: 'ta-3' });
  await one.bring('import.version', 'versions', { shiftId: 'tb-3' });
  await one.bring('import.rr', 'rr', FIRST);
  await two.bring('import.rr', 'rr', FIRST, NEW);
  await two.bring('import.version', 'versions', { shiftId: 'tb-3' });
  await two.bring('import.version', 'versions', { shiftId: 'ta-3' });
  assert.deepEqual(docs(one.state), docs(two.state));
  assert.deepEqual(one.count(), two.count());
  assert.equal(Object.values(one.state.demands).filter((demand) => demand.rr === 'RR-9001').length, 1);

  const was = one.count();
  const again = await one.bring('import.version', 'versions', { shiftId: 'ta-3' });
  assert.match(again.title, /未发现新增项/);
  assert.deepEqual(one.count(), was);
});

test('B03 同号不同部件、共用版本：版本各是各的，共用的单据只有一份，两列火车都认得', async () => {
  const b = board(scene('normal'));
  for (const shiftId of ['ta-3', 'tb-3']) await b.bring('import.version', 'versions', { shiftId });
  const { srs, versions, components } = b.state;
  const at = (no: string) => {
    const version = versions[srs[no].versionId!];
    return `${components[version.componentId].name} ${version.no}`;
  };
  assert.deepEqual(
    [at('SR-9003'), at('SR-9004'), at('SR-9001')],
    ['AndroidForB 2.0.30.300', 'AndroidForC 2.0.30.300', 'CloudE 1.0.199.399']
  );
  assert.notEqual(srs['SR-9003'].versionId, srs['SR-9004'].versionId);
  const shared = Object.values(versions).filter(({ no, componentId }) => no === '1.0.199.399' && components[componentId].name === 'CloudE');
  assert.equal(shared.length, 1);
});

test('同一份刷新两次：第二次没有变化，不重复提醒，计划和投入不动', async () => {
  const b = board(flat(papers()));
  await b.bring('import.rr', 'rr', FIRST, NEW);
  b.swap(flat(change('AR-9001', { work: { value: 9, unit: '人天' } })));
  const work = () => JSON.stringify([b.state.targets, Object.values(b.state.tasks).map(({ people, pd, plan }) => [people, pd, plan])]);
  const was = work();
  const first = await b.bring('source.refresh', 'refresh', RR);
  const diffs = Object.keys(b.state.diffs).length;
  assert.match(first.title, /1 项变化/);
  assert.equal(work(), was);

  const second = await b.bring('source.refresh', 'refresh', RR);
  assert.match(second.title, /未发现变化/);
  assert.equal(Object.keys(b.state.diffs).length, diffs);
});

test('缺页：先用取到的，接着取补进来，不多出需求和任务', async () => {
  const b = board(scene('partial'));
  const first = await b.query('rr', FIRST);
  assert.equal(first.more, true);
  b.save('import.rr', { rrNo: 'RR-9001' }, first, NEW);
  const [demands] = b.count();
  const rest = await b.query('more', { pullId: first.id });
  b.save('import.rr', { rrNo: 'RR-9001' }, rest);

  const whole = board(scene('normal'));
  await whole.bring('import.rr', 'rr', FIRST, NEW);
  assert.deepEqual(docs(b.state), docs(whole.state));
  assert.deepEqual(b.count(), whole.count());
  assert.equal(b.count()[0], demands);
});

test('断开：引入过的一条不少，任务不变；没引入的只登记编号也能往下走', async () => {
  const b = board(scene('normal'));
  await b.bring('import.rr', 'rr', FIRST, NEW);
  const all = () => JSON.stringify([b.state.srs, b.state.ars, b.state.tasks]), was = all();
  b.swap(scene('offline'));
  const done = await b.bring('source.refresh', 'refresh', { scope: 'all' });
  assert.match(done.title, /无法连接/);
  assert.equal(all(), was);
  await b.bring('import.rr', 'rr', { no: 'RR-9008' }, { name: '断网续传' });
  assert.ok(Object.values(b.state.demands).some((demand) => demand.rr === 'RR-9008'));
});

test('没接来源：查平台回 404，看板照用；文件引入和核对都不受影响', async () => {
  for (const b of [board(undefined), board(scene('normal'), { on: false })]) {
    await assert.rejects(b.query('rr', FIRST), { status: 404 });
    // 按 RR 引入要平台；没有平台时提需求照样能写 RR 号
    assert.match(b.can('import.rr').reason, /DevOps/);
    b.save('demand.create', {}, undefined, { name: '消息同步', rr: 'RR-9001', kind: '需求' });
    assert.ok(Object.values(b.state.demands).some((demand) => demand.rr === 'RR-9001'));
    b.save('import.version', {}, await b.file(papers()), NEW);
    assert.ok(b.state.srs['SR-9001'] && b.state.ars['AR-9001']);
    const again = b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(papers(), 'refresh'));
    assert.match(again.title, /未发现变化/);
  }
});

test('接没接上只看实际能用的：没加载上的说清楚，每个按钮只看它要的那项能力', () => {
  const ask = (b: ReturnType<typeof board>, type: string, payload = {}, as?: string) => b.can(type, payload, as).reason;
  const all = [
    ['import.rr'],
    ['import.version'],
    ['source.refresh', { scope: 'all' }],
    ['source.refresh', { scope: 'shift', id: 'am-9.3' }],
    ['dir.refresh']
  ] as const;
  const file = [['import.version', { file: true }], ['source.refresh', { scope: 'file' }]] as const;
  const lost = board(undefined), off = board(scene('normal'), { on: false }), none = board(undefined, { on: false });
  for (const [type, payload] of all) {
    assert.match(ask(lost, type, payload), /没有加载成功，请管理员查看 selfcheck/, type);
    for (const b of [off, none]) assert.match(ask(b, type, payload), /尚未接入 DevOps/, type);
    assert.equal(ask(board(scene('normal')), type, payload), '', type);
  }
  for (const b of [lost, off, none, board({ name: '什么都不会' })])
    for (const [type, payload] of file) assert.equal(ask(b, type, payload), '', type);

  // 开关：没有加载好的来源不能打开，断开随时可以
  assert.match(ask(none, 'source.toggle', {}, 'adm'), /plugin/);
  assert.equal(ask(off, 'source.toggle', {}, 'adm'), '');
  assert.equal(ask(lost, 'source.toggle', {}, 'adm'), '');

  const { getRR, listSR } = scene('normal'), rrOnly = board({ name: '只有 RR', getRR, listSR });
  assert.equal(ask(rrOnly, 'import.rr'), '');
  assert.match(ask(rrOnly, 'import.version'), /不提供按部件版本查询，可从文件引入/);
  assert.match(ask(rrOnly, 'source.refresh', { scope: 'all' }), /不提供按编号查询，可用文件核对/);
  assert.match(ask(rrOnly, 'dir.refresh'), /不提供版本列表，可手动填写版本号/);
});

test('文件和插件引入以后，看板里的单据一模一样', async () => {
  const rrs = ['RR-9001', 'RR-9008'], srs = papers().filter((paper) => paper.type === 'SR' && rrs.includes(paper.parent!));
  const mine = [...rrs, ...srs.map(({ no }) => no)];
  const some = papers((paper) => (mine.includes(paper.no) || mine.includes(paper.parent!) ? paper : null));
  const one = board(undefined, { on: false });
  one.save('import.version', {}, await one.file(some));
  const two = board(flat(papers()));
  for (const no of rrs) await two.bring('import.rr', 'rr', { no }, NEW);
  assert.deepEqual(docs(one.state), docs(two.state));
  assert.deepEqual(one.count(), two.count());
});

test('用文件核对：改了的提出来，新增的带进来，文件没写的不当成没有，也不算平台刷新过', async () => {
  const b = board(flat(papers()));
  await b.bring('import.rr', 'rr', FIRST, NEW);
  const platform = () => JSON.stringify([b.state.refresh.at, b.state.refresh.gaps]),
    at = platform(),
    count = Object.keys(b.state.ars).length;
  const list = [
    ...change('AR-9001', { developers: [{ name: '开发 4' }] }).filter(({ no }) => ['RR-9001', 'SR-9001', 'AR-9001'].includes(no)),
    {
      type: 'AR',
      no: 'AR-9101',
      name: '同步补发',
      parent: 'SR-9001',
      component: { id: 'PC-904', name: 'CloudE' },
      version: { id: 'PV-9041', name: '1.0.199.399' },
    },
    { type: 'AR', name: '没写编号' },
  ];
  const done = b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(list, 'refresh'));
  const news = Object.values(b.state.diffs).filter(({ no }) => /AR-9[01]01|AR-9002|SR-900/.test(no)).map(({ no, kind }) => [no, kind]);
  assert.deepEqual(news.sort(), [['AR-9001', '人员'], ['AR-9101', '新增 AR']]);
  assert.ok(done.changes.some((line) => line.includes('没有编号')), '用不了的行要写出来');
  assert.equal(Object.keys(b.state.ars).length, count + 1);
  assert.equal(platform(), at);
  assert.equal(b.state.refresh.runs[0].scope, '文件“单据.json”');

  // 上级变了：DevOps 里归谁、看板里现在归谁，两头都写明，不写成已经改过去了
  const moved = change('SR-9001', { parent: 'RR-9002' }).filter(({ no }) => ['RR-9002', 'SR-9001'].includes(no));
  b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(moved, 'refresh'));
  const { text } = Object.values(b.state.diffs).find(({ no, kind }) => no === 'SR-9001' && kind === '归属')!;
  assert.match(text, /^“同步接口”在 DevOps 中已归入“通知设置”，看板中仍属于“消息同步”。/);
});

test('字段少给：没给的不写进看板，刷新也不当成清空；给了空的才算', async () => {
  const bare = flat(papers((paper) => (paper.no === 'AR-9001' ? { type: 'AR', no: paper.no, parent: paper.parent } : paper)));
  const b = board(bare), one = () => b.state.ars['AR-9001'];
  await b.bring('import.rr', 'rr', FIRST, NEW);
  assert.deepEqual([one().name, one().dev, one().work, one().componentId], ['AR-9001', [], null, null]);

  b.swap(flat(papers()));
  await b.bring('source.refresh', 'refresh', RR);
  assert.deepEqual([one().name, one().work], ['同步接口', 7]);

  const kept = docs(b.state);
  b.swap(bare);
  const same = await b.bring('source.refresh', 'refresh', RR);
  assert.match(same.title, /未发现变化/);
  assert.deepEqual(docs(b.state), kept);

  b.swap(flat(change('AR-9001', { developers: [] })));
  const cleared = await b.bring('source.refresh', 'refresh', RR);
  assert.match(cleared.title, /1 项变化/);
});

test('RR 没给名称、单据没给部件：写编号、写未填写，页面上不出现 undefined', async () => {
  const b = board(flat(papers(({ type, no, parent, name }) => (type === 'RR' ? { type, no } : { type, no, parent, name }))));
  const lookup = b.rr(await b.query('rr', FIRST));
  assert.equal(lookup.rr?.name, 'RR-9001');
  assert.ok(lookup.srs.length && lookup.srs.every((sr) => sr.versionText === '未填写部件版本' && sr.component === '' && !sr.newComp));
  assert.doesNotMatch(JSON.stringify(lookup), /undefined|NaN/);
  await b.bring('import.rr', 'rr', FIRST, NEW);
  assert.doesNotMatch(JSON.stringify(b.state.srs), /undefined/);
});

test('单据没给上级：列在谁下面算谁的；只按版本查到的写“来源未提供”，不说没填', async () => {
  const full = flat(papers()), bare = flat(papers(({ parent, ...rest }) => rest));
  const b = board({
    ...full,
    getItems: bare.getItems,
    findByVersion: bare.findByVersion,
    listSR: ({ rr }) => ({
      status: 'complete',
      items: papers().filter(({ type, parent }) => type === 'SR' && parent === rr).map(({ no }) => ({ no }))
    }),
  });
  await b.bring('import.rr', 'rr', FIRST, NEW);
  assert.equal(b.state.srs['SR-9001'].rrNo, 'RR-9001');
  const { orphans } = b.versions(await b.query('versions', { refs: [{ compText: 'CloudF', no: '2.3.4.5' }] }));
  assert.ok(orphans.length);
  for (const { text } of orphans) assert.match(text, /来源未提供上级信息/);
});

test('没写上级的和没写编号的一起来：两样都写出来，不能因为有前一样就漏了后一样', async () => {
  const b = board(undefined, { on: false });
  const component = { id: 'PC-905', name: 'CloudF' }, version = { id: 'PV-9051', name: '2.3.4.5' };
  const list = [
    { type: 'SR', no: 'SR-9101', name: '没写上级', parent: null, component, version },
    { type: 'AR', name: '没写编号', component, version }
  ];
  const { orphans, gaps } = b.versions(await b.file(list));
  assert.deepEqual(orphans.map(({ no }) => no), ['SR-9101']);
  assert.ok(gaps.some((text) => text.includes('没有编号')), gaps.join('；'));
});

test('列表和单据对不上：列在 RR 下、上级写着别的，写出来，不替人选', async () => {
  const b = board({
    ...flat(change('SR-9002', { parent: 'RR-9002' })),
    listSR: ({ rr }) => ({
      status: 'complete',
      items: papers().filter(({ type, parent }) => type === 'SR' && parent === rr).map(({ no }) => ({ no }))
    }),
  });
  const { srs, gaps } = b.rr(await b.query('rr', FIRST));
  assert.ok(!srs.some(({ no }) => no === 'SR-9002'));
  assert.ok(gaps.some((text) => text.includes('SR-9002 列在 RR-9001 下，单据上的上级为 RR-9002')), gaps.join('；'));
});

test('某一张单子没列完、又没说总数：写明是哪一张，不说“共”', async () => {
  const full = flat(papers());
  const b = board({
    ...full,
    listAR(query, call) {
      if (query.sr === 'SR-9001') throw new Error('断了');
      return full.listAR!(query, call);
    },
  });
  const { gaps, line } = b.rr(await b.query('rr', FIRST));
  assert.ok(gaps.includes('SR-9001 的下级因连接中断未取得'), gaps.join('；'));
  assert.match(line, /已取得/);
});

test('有工号按工号认人：同名不同人不认错，改了名单也不当成换了人', async () => {
  const developers: Record<string, Paper['developers']> = {
    'AR-9001': [{ name: '开发 4', empNo: 'W999' }],
    'AR-9002': [{ name: '开发 12', empNo: 'W012' }],
  };
  const b = board(flat(papers((paper) => (developers[paper.no] ? { ...paper, developers: developers[paper.no] } : paper))));
  b.state.people.dev4.empNo = 'W004';
  b.state.people.dev12.empNo = 'W012';
  const pull = await b.query('rr', FIRST), ars = b.rr(pull).srs.flatMap((sr) => sr.ars);
  const idOf = (no: string) => ars.find((ar) => ar.no === no)?.dev[0].id;
  assert.deepEqual([idOf('AR-9001'), idOf('AR-9002')], [null, 'dev12']);

  b.save('import.rr', { rrNo: 'RR-9001' }, pull, NEW);
  assert.deepEqual(b.state.ars['AR-9001'].dev, ['开发 4（工号 W999）']);
  b.state.people.dev4.empNo = 'W999';
  const again = await b.bring('source.refresh', 'refresh', RR);
  assert.match(again.title, /未发现变化/);
});

test('权限和乱填：等级不够 403，编号不存在、类型不对 400，别人取的用不了', async () => {
  await assert.rejects(board(scene('normal'), { me: 'pm1' }).query('refresh', { scope: 'all' }), { status: 403 });
  const b = board(scene('normal'));
  const bad: [string, Body][] = [
    ['rr', {}],
    ['rr', { no: { a: 1 } }],
    ['versions', { shiftId: '没有的' }],
    ['versions', { versionIds: 'x' }],
    ['versions', { versionIds: ['__proto__'] }],
    ['versions', { refs: [null] }],
    ['refresh', { scope: 'x' }],
    ['refresh', { scope: 'shift', id: 'constructor' }],
    ['components', { text: '' }],
    ['component-versions', { components: [1] }],
  ];
  for (const [how, body] of bad) await assert.rejects(b.query(how, body), { status: 400 }, `${how} ${JSON.stringify(body)}`);
  for (const how of ['没有的', 'constructor']) await assert.rejects(b.query(how, {}), { status: 404 });
  await assert.rejects(b.query('more', { pullId: 'P1' }), { status: 404 });

  const pull = await b.query('rr', FIRST);
  const payload = { rrNo: 'RR-9001', pullId: pull.id, isNew: true }, me = b.state.people.se1;
  const mine = within(b.ctx(), () => simulate('import.rr', payload, me, true));
  const other = within({ ...b.ctx(), pulls: new Map() }, () => simulate('import.rr', payload, me, true));
  assert.deepEqual([mine.errors.length > 0, other.errors.length > 0], [false, true]);
});

test('搜部件、列版本：看板里的部件给编号，还没登记的给名字；取回来的版本带着是谁的', async () => {
  const b = board(scene('normal')), id = Object.values(b.state.components).find(({ name }) => name === 'CloudE')!.id;
  const found = (await b.query('components', { text: 'cloud' })).items as Comp[];
  assert.deepEqual(found.map(({ name }) => name), ['CloudE', 'CloudF', 'CloudH']);
  const components = [id, { id: 'PC-905', name: 'CloudF', project: '项目甲' }];
  const versions = (await b.query('component-versions', { components })).items as Ver[];
  assert.deepEqual([...new Set(versions.map(({ comp }) => comp?.name))], ['CloudE', 'CloudF']);
  assert.ok(versions.some(({ no }) => no === '1.0.199.399'));
});

test('刷新没取完：接着取从断的地方往下，不从头再问；取完以后再点就是新的一次', async () => {
  const b = board(scene('normal'));
  await b.bring('import.rr', 'rr', FIRST, NEW);
  const source = scene('partial');
  let asked = 0;
  b.swap({
    ...source,
    getRR(query, call) {
      asked++;
      return source.getRR!(query, call);
    },
  });
  const first = await b.query('refresh', RR);
  assert.equal(first.more, true);
  b.save('source.refresh', RR, first);

  const rest = await b.query('refresh', { ...RR, resume: true });
  assert.deepEqual([rest.result, rest.more, rest.sr.length], ['取全了', false, 4]);
  b.save('source.refresh', RR, rest);
  assert.deepEqual(b.state.refresh.gaps, []);
  assert.equal(asked, 1, '取全过的 RR 不再问');
  await b.query('refresh', { ...RR, resume: true });
  assert.equal(asked, 2);
});

/** 单据、内容、目标、任务、还没办的变化，都要在同一条需求里。串了的写出来。 */
const stray = ({ srs, tasks, diffs, targets, contents }: State): string[] => {
  const home = (targetId: string) => contents[targets[targetId].contentId].demandId;
  return [
    ...Object.values(srs).filter((sr) => sr.serve.some((id) => home(id) !== sr.demandId)
      || (sr.contentId && contents[sr.contentId].demandId !== sr.demandId)).map(({ no }) => no),
    ...Object.values(tasks).filter((task) => task.serves.some((id) => home(id) !== task.demandId)).map(({ name }) => `任务 ${name}`),
    ...Object.values(diffs).filter((diff) => ['等处理', '稍后'].includes(diff.status) && diff.targetIds.some((id) => home(id) !== diff.demandId))
      .map(({ title }) => title),
  ];
};
const OTHER = { version: { id: 'PV-9042', name: '9.9.9.9' } };

test('R-22 单据换到另一条需求：不再连着原需求的目标，以后变版本也不会去改原需求的计划', async () => {
  const b = board(flat(papers())), sr = () => b.state.srs['SR-9001'], ALL = { scope: 'all' };
  const left = (no: string) => Object.values(b.state.diffs).filter((diff) => diff.no === no && ['等处理', '稍后'].includes(diff.status));
  const refresh = (list: Paper[]) => { b.swap(flat(list)); return b.bring('source.refresh', 'refresh', ALL); };
  const deal = (no: string, kind: string, how: string) => {
    const { id: diffId } = left(no).find((diff) => diff.kind === kind)!;
    return b.save('diff.handle', { diffId }, undefined, { how });
  };
  for (const no of ['RR-9001', 'RR-9002']) await b.bring('import.rr', 'rr', { no }, NEW);
  const from = b.state.demands[sr().demandId!], to = Object.values(b.state.demands).find(({ rr }) => rr === 'RR-9002')!, was = sr().serve;
  const plans = () => [
    was.map((id) => b.state.targets[id].plan),
    Object.values(b.state.tasks).filter((task) => task.demandId === from.id).length
  ];
  const before = plans();

  // 上级和版本一起变：改了归属，原来那几条版本变化也不用再办
  await refresh(change('SR-9001', { parent: 'RR-9002', ...OTHER }));
  assert.deepEqual(left('SR-9001').map(({ kind }) => kind).sort(), ['归属', '版本', '版本'].sort());
  assert.ok(deal('SR-9001', '归属', '按新的').changes.includes('所属交付内容待 SE 选择'));
  assert.deepEqual([sr().demandId, sr().contentId, sr().serve, sr().managed], [to.id, null, [], false]);
  assert.deepEqual(left('SR-9001').map(({ kind, demandId }) => [kind, demandId]), [['新增 SR', to.id]]);
  // 选好内容以后，连着的是新需求的目标；再变版本，说的也是新需求
  deal('SR-9001', '新增 SR', '放进内容');
  assert.ok(sr().managed && sr().serve.length > 0);
  await refresh(change('SR-9001', { parent: 'RR-9002' }));
  assert.ok(left('SR-9001').every(({ demandId }) => demandId === to.id));
  assert.deepEqual([stray(b.state), plans()], [[], before], '原需求的计划和任务不变');

  // 换来换去：第二次换也要再提一次“选交付内容”
  await refresh(change('SR-9001', { parent: 'RR-9001' }));
  deal('SR-9001', '归属', '按新的');
  assert.deepEqual([left('SR-9001').map(({ kind, demandId }) => [kind, demandId]), stray(b.state)], [[['新增 SR', from.id]], []]);

  // AR 换了上级，任务还在原需求：以后的变化记在任务那条需求下
  const moved = change('AR-9002', { parent: 'SR-9006' });
  await refresh(moved);
  deal('AR-9002', '归属', '按新的');
  await refresh(moved.map((paper) => (paper.no === 'AR-9002' ? { ...paper, ...OTHER } : paper)));
  assert.ok(left('AR-9002').length > 0 && left('AR-9002').every(({ demandId }) => demandId === from.id));
  assert.deepEqual(stray(b.state), []);
});

test('R-22 新上级后来才引入：选过“按新的上级”的归过去，选“保留原归属”的不动；SR 下新来的 AR 跟着 SR 走', async () => {
  const fresh = { ...papers().find(({ no }) => no === 'AR-9001')!, no: 'AR-9101', name: '翻译补发' };
  const more = [...change('SR-9001', { parent: 'RR-9006' }), fresh];
  for (const how of ['按新的', '保持']) {
    const b = board(flat(papers())), sr = () => b.state.srs['SR-9001'];
    await b.bring('import.rr', 'rr', FIRST, NEW);
    const from = sr().demandId, { contentId, serve } = sr();
    b.swap(flat(more.slice(0, -1)));
    await b.bring('source.refresh', 'refresh', { scope: 'all' });
    const [diff] = Object.values(b.state.diffs).filter(({ no, kind }) => no === 'SR-9001' && kind === '归属');
    b.save('diff.handle', { diffId: diff.id }, undefined, { how });
    assert.deepEqual([sr().demandId, sr().serve], [from, serve], '新上级还没引入，先不搬');
    b.swap(flat(more));
    // 网页传来原需求的内容，也不收
    await b.bring('import.rr', 'rr', { no: 'RR-9006' }, { ...NEW, manage: ['SR-9001', 'AR-9101'], content: { 'SR-9001': contentId } });
    const to = Object.values(b.state.demands).find(({ rr }) => rr === 'RR-9006')!.id, home = how === '保持' ? from : to;
    const task = Object.values(b.state.tasks).find(({ arNos }) => arNos.includes('AR-9101'))!;
    assert.deepEqual([sr().demandId, task.demandId, stray(b.state)], [home, home, []], how);
  }
});

const line = (type: string, no: string, name: string, parent: string | null, comp?: string, version?: string): Paper => ({
  type, no, name, parent, ...(comp ? { component: { name: comp }, version: version ? { name: version } : null } : {})
}) as Paper;
/** 一条没写部件的 SR，下面几个 AR 各是一个部件的 */
const wall = (odd = 'Andriod 客户端') => [
  line('RR', 'RR-9100', '聊天背景自定义', null),
  line('SR', 'SR-9100', '背景选择页', 'RR-9100'),
  line('AR', 'AR-9111', '背景选择页安卓', 'SR-9100', 'Android 客户端', 'V9.4'),
  line('AR', 'AR-9112', '背景选择页苹果', 'SR-9100', 'iOS 客户端', 'V9.2'),
  line('AR', 'AR-9113', '背景存储', 'SR-9100', odd, 'V1'),
];
const byAr = (state: State, no: string) => Object.values(state.tasks).find(({ arNos }) => arNos.includes(no))!;
const names = (state: State) => Object.values(state.components).map(({ name }) => name);

test('U-21 从文件引入：开发任务只跟着用它那个部件的火车，认不出的跟着 SR；预览写清几项开发、几项测试', async () => {
  const b = board(undefined, { on: false }), done = b.save('import.version', {}, await b.file(wall()));
  const trains = (no: string) => byAr(b.state, no).serves.map((id) => b.state.targets[id].trainId);
  assert.deepEqual(['AR-9111', 'AR-9112', 'AR-9113'].map(trains), [['am'], ['im'], ['am', 'im']]);
  assert.ok(done.changes.some((text) => text.endsWith('新增 3 项开发、2 项测试，待 SE 分工')), done.changes.join('\n'));
  const tests = Object.values(b.state.tasks).filter((task) => task.demandId === byAr(b.state, 'AR-9111').demandId && task.phase === '测试');
  assert.deepEqual(tests.map(({ componentId, serves }) => [componentId, b.state.targets[serves[0]].trainId]), [['c-and', 'am'], ['c-ios', 'im']]);
});

test('U-13 文件里的新部件：预览单独列出、写名称相近的，勾了才加进部件清单；没勾的单据照样引入，只留部件名称', async () => {
  const b = board(undefined, { on: false }), had = names(b.state), pull = await b.file(wall());
  const { vals, opts } = within(b.ctx(), () => act.form('import.version', { file: true, pullId: pull.id }));
  assert.deepEqual([vals.newComps, opts.file.comps], [[], [{ name: 'Andriod 客户端', n: 1, like: ['Android 客户端'] }]]);
  const done = b.save('import.version', {}, pull);
  assert.deepEqual(names(b.state), had);
  assert.ok(done.changes.some((text) => text.startsWith('未加入部件清单：Andriod 客户端。1 条单据')), done.changes.join('\n'));
  const { componentId, versionId, compText, verText } = b.state.ars['AR-9113'];
  assert.deepEqual([componentId, versionId, compText, verText], [null, null, 'Andriod 客户端', 'V1']);

  // 看过了，确实是新部件：再用同一份文件核对，勾上，单据补上关联
  b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(wall(), 'refresh'), { newComps: ['Andriod 客户端'] });
  assert.deepEqual(names(b.state), [...had, 'Andriod 客户端']);
  const now = b.state.ars['AR-9113'];
  assert.deepEqual([b.state.components[now.componentId!].name, b.state.versions[now.versionId!].no], ['Andriod 客户端', 'V1']);
});

test('U-13 用文件核对时部件写错：没勾选就保留单据原来的部件，版本照常更新', async () => {
  const b = board(undefined, { on: false });
  b.save('import.version', {}, await b.file(wall('消息服务')));
  const had = names(b.state), typo = wall('消息服物').map((paper) => (paper.no === 'AR-9113' ? { ...paper, version: { name: 'V2' } } : paper));
  b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(typo as Paper[], 'refresh'));
  const { componentId, versionId, compText } = b.state.ars['AR-9113'];
  assert.deepEqual([names(b.state), componentId, compText, b.state.versions[versionId!].no], [had, 'c-msg', '消息服务', 'V2']);
});

/* ---------- Q-5：RR 号以来源写的为准 ---------- */

const byRR = (state: State, no: string) => Object.values(state.demands)
  .filter(({ rr }) => rr && rr.replace(/\W/g, '').toUpperCase() === no);
/** 先在看板登记一条 RR-9001：有内容、有目标，另一条需求依赖它，依赖以前的写法里也有这个号；按这个号查过、没查到。 */
function wrote(source: SourceProvider | undefined, rr = 'RR-9001') {
  const b = board(source, { bare: true }), contents = [{ name: '', targets: [{ trainId: start.shifts['ta-3'].trainId, shiftId: 'ta-3' }] }];
  b.save('demand.create', {}, undefined, { name: '先登记的', rr, contents });
  b.save('demand.create', {}, undefined, { name: '依赖它的', contents });
  const [mine, other] = ['先登记的', '依赖它的'].map((name) => Object.values(b.state.demands).find((demand) => demand.name === name)!.id);
  b.save('need.add', { demandId: other }, undefined, { upKind: 'rr', upId: rr });
  const [need] = Object.values(b.state.needs), { upKind, upId, cond, on, by } = need;
  need.past.push({ upKind, upId, cond, on, by });
  const { refresh, today } = b.state, text = `未查到 ${rr}`;
  refresh.at[`rr:${rr}`] = { pull: null, by, on: today, scope: '', result: '说不准全不全', part: '部分', more: false, text, miss: '未查到' };
  refresh.gaps = [{ run: 'Q0', key: `rr:${rr}`, demandId: mine, no: rr, under: null, why: '没查到', text }];
  return { b, mine };
}
/** 需求下原有的内容和目标，和需求本身（不算号）。 */
const kept = (state: State, id: string) => {
  const contents = Object.values(state.contents).filter(({ demandId }) => demandId === id);
  const targets = Object.values(state.targets).filter(({ contentId }) => contents.some((content) => content.id === contentId));
  return structuredClone([{ ...state.demands[id], rr: '', scopeTBD: false }, contents, targets.map((target) => target.id)] as const);
};
const SAID = 'RR 号改为 RR9001，原登记为 RR-9001';

test('Q-5 登记过 RR-9001、平台写 RR9001：按 RR、按部件版本引入都归到原来那条，号改成平台的，依赖还指得到', async () => {
  const list = noDash(papers());
  const ways: Record<string, [type: string, payload: object, ask: (b: ReturnType<typeof board>) => Promise<PullWire>]> = {
    '按 RR': ['import.rr', { rrNo: 'RR9001' }, (b) => b.query('rr', { no: 'RR9001' })],
    '按部件版本': ['import.version', { shiftId: 'ta-3' }, (b) => b.query('versions', { shiftId: 'ta-3' })],
  };
  for (const [way, [type, payload, ask]] of Object.entries(ways)) {
    const { b, mine } = wrote(flat(list)), was = kept(b.state, mine), pull = await ask(b);
    const preview = b.preview(type, payload, pull);
    assert.ok(preview.changes.some((text) => text.includes(SAID)), `${way}预览：${preview.changes.join('｜')}`);
    const done = b.save(type, payload, pull);
    assert.ok(done.changes.some((text) => text.includes(SAID)), `${way}回执：${done.changes.join('｜')}`);
    assert.ok(b.logs.includes(SAID), `${way}变更记录`);

    const { state } = b, [need] = Object.values(state.needs);
    assert.deepEqual(byRR(state, 'RR9001').map(({ id, rr }) => [id, rr]), [[mine, 'RR9001']], way);
    assert.deepEqual([need.upId, need.past[0].upId], ['RR9001', 'RR9001'], way);
    assert.ok(state.refresh.at['rr:RR9001'] && !state.refresh.at['rr:RR-9001'], way);
    assert.deepEqual(state.refresh.gaps.filter(({ no }) => no === 'RR-9001'), [], way);
    const now = kept(state, mine);
    assert.deepEqual(now.slice(0, 2), was.slice(0, 2), way);
    assert.ok(was[2].length && was[2].every((id) => now[2].includes(id)), way);
    const srs = Object.values(state.srs).filter(({ demandId }) => demandId === mine);
    assert.ok(srs.length && srs.every(({ rrNo }) => rrNo === 'RR9001'), way);
  }
});

test('R-34 登记过 RR-9001、文件写 RR9001：归到原来那条，号不照文件改；接上平台刷新一次才改，依赖一起改', async () => {
  for (const rows of [NODASH, NODASH.filter(({ type }) => type !== 'RR')]) {
    const { b, mine } = wrote(undefined), was = kept(b.state, mine);
    const all = () => {
      const { state } = b, [need] = Object.values(state.needs), srs = Object.values(state.srs).filter(({ demandId }) => demandId === mine);
      return [byRR(state, 'RR9001').map(({ id }) => id), srs.length, [...new Set([
        state.demands[mine].rr, need.upId, need.past[0].upId, ...srs.map(({ rrNo }) => rrNo)
      ])], Object.values(state.diffs).filter(({ kind }) => kind === '归属').length];
    };
    const pull = await b.file(rows), preview = b.preview('import.version', { file: true }, pull);
    const done = b.save('import.version', { file: true }, pull), said = [...preview.changes, ...done.changes, ...b.logs];
    assert.ok(!said.some((text) => text.includes('RR 号改为')), said.join('｜'));
    assert.deepEqual(all(), [[mine], 4, ['RR-9001'], 0]);
    assert.deepEqual(kept(b.state, mine).slice(0, 2), was.slice(0, 2));

    b.swap(flat(NODASH));
    const { changes } = await b.bring('source.refresh', 'refresh', { scope: 'rr', id: mine });
    assert.ok(changes.some((text) => text.includes(SAID)), changes.join('｜'));
    assert.deepEqual(all(), [[mine], 4, ['RR9001'], 0]);
  }
  // 知道平台怎么写了，文件带来同一个号时一样改过来，改成平台的写法，不是文件的
  const { b, mine } = wrote(undefined);
  b.swap({ ...flat(NODASH), example: 'RR9009' });
  b.save('import.version', { file: true }, await b.file(sloppy('SR-9001', 'rr 9001')));
  assert.deepEqual([b.state.demands[mine].rr, b.state.srs['SR-9001'].rrNo, b.state.srs['SR-9001'].demandId], ['RR9001', 'RR9001', mine]);
});

test('R-34 没给例子、还没从平台取到过：文件写 RR-9100，填 RR9002 照样问 RR9002；登记过的 RR9002 也不被文件改掉', async () => {
  const first = plain(NODASH);
  assert.equal(first.example(), 'RR-1103');
  await first.file([line('RR', 'REQ-7', '文件里的', null), line('SR', 'SR-9101', '文件里的 SR', 'REQ-7', 'CloudE', '1.0.199.399')]);
  assert.equal(first.example(), 'REQ-7', '只当提示的例子');
  await first.file(OTHER_RR);
  const pull = await first.b.query('rr', { no: 'RR9002' });
  assert.equal(pull.args.no, 'RR9002');
  first.b.save('import.rr', { rrNo: 'RR9002' }, pull, NEW);
  assert.equal(first.b.state.srs['SR-9005'].rrNo, 'RR9002');
  assert.deepEqual(first.rrs(), ['REQ-7', 'RR-9100', 'RR9002']);

  const { b, add, refresh, rrs } = plain(NODASH);
  add('RR9002');
  b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(papers(), 'refresh'));
  assert.deepEqual(rrs(), ['RR9002']);
  assert.deepEqual((await refresh()).asked, ['RR9002']);
  assert.deepEqual([rrs(), Object.keys(b.state.srs).sort()], [['RR9002'], ['SR-9005', 'SR-9006', 'SR-9017']]);
});

test('Q-5 先登记 rr 9001、后接平台：刷新按平台的写法去问，SR、AR 带进来，号改过来，没有假的变化', async () => {
  for (const byId of [true, false]) {
    const { b, mine } = wrote(undefined, 'rr 9001'), asked: string[] = [], far = flat(noDash(papers()));
    b.swap({ ...far, example: 'RR9001', getRR: (query, call) => { asked.push(query.no); return far.getRR!(query, call); } });
    const done = await b.bring('source.refresh', 'refresh', { scope: 'rr', id: byId ? mine : 'rr 9001' }), { state } = b;
    assert.deepEqual(asked, ['RR9001']);
    assert.ok(done.changes.some((text) => text.includes('RR 号改为 RR9001，原登记为 rr 9001')), done.changes.join('｜'));
    assert.deepEqual(byRR(state, 'RR9001').map(({ id, rr }) => [id, rr]), [[mine, 'RR9001']]);
    const srs = Object.values(state.srs).filter(({ demandId }) => demandId === mine).map(({ no }) => no).sort();
    assert.deepEqual(srs, ['SR-9001', 'SR-9002', 'SR-9003', 'SR-9004']);
    assert.deepEqual(Object.values(state.ars).map(({ srNo }) => srNo).sort(), srs);
    assert.deepEqual(Object.values(state.diffs).filter(({ kind }) => kind === '归属'), []);
    assert.deepEqual([Object.keys(state.refresh.at), state.refresh.at['rr:RR9001'].miss], [['rr:RR9001'], undefined]);
  }
});

test('Q-5 接上平台、没查到这个 RR：号不改，查过的结果记在原来登记的号下面，页面看得到', async () => {
  const { b, mine } = wrote(undefined, 'rr 7001');
  assert.equal(b.state.demands[mine].rr, 'rr 7001');
  b.swap({ ...flat(noDash(papers())), example: 'RR9001' });
  await b.bring('source.refresh', 'refresh', { scope: 'rr', id: mine });
  assert.equal(b.state.demands[mine].rr, 'rr 7001');
  assert.deepEqual(Object.keys(b.state.refresh.at), ['rr:rr 7001']);
  assert.equal(b.state.refresh.at['rr:rr 7001'].miss, '未查到');
  b.save('import.rr', { rrNo: 'RR7001', demandId: mine }, await b.query('rr', { no: 'RR7001' }));
  assert.deepEqual([b.state.demands[mine].rr, Object.keys(b.state.refresh.at)], ['rr 7001', ['rr:rr 7001']]);
});

test('Q-5 先从文件引入、写法和平台不一样：刷新以后存着旧号的地方都改了，不当成换了上级', async () => {
  const b = board(undefined, { bare: true });
  b.save('import.version', {}, await b.file(papers()));
  b.state.sourceOn = true;
  b.swap({ ...flat(papers()), example: 'RR-9001' });
  await b.bring('import.rr', 'rr', FIRST);
  await b.bring('source.refresh', 'refresh', { scope: 'all' });
  const was = b.count(), diffs = Object.keys(b.state.diffs);
  const { hits } = b.state.srs['SR-9001'];
  assert.ok(hits.some((hit) => hit.how === 'RR' && hit.no === 'RR-9001') && b.state.refresh.at['rr:RR-9001']);

  b.swap({ ...flat(noDash(papers())), example: 'RR9001' });
  const done = await b.bring('source.refresh', 'refresh', { scope: 'all' });
  assert.deepEqual([b.count(), Object.keys(b.state.diffs)], [was, diffs]);
  const { demands, srs, ars, needs, refresh } = b.state;
  const left = JSON.stringify([Object.values(demands).map(({ rr }) => rr), srs, ars, needs, refresh.at, refresh.gaps]);
  assert.deepEqual(left.match(/RR-9\d{3}/g), null);
  const lines = done.changes.filter((text) => /RR 号(也)?改为/.test(text));
  assert.equal(lines.length, 4, `条数多的只列前三条：${lines.join('｜')}`);
  // 再刷新一次，不会改来改去
  const again = await b.bring('source.refresh', 'refresh', { scope: 'all' });
  assert.ok(!again.changes.some((text) => text.includes('RR 号')), again.changes.join('｜'));
});

test('Q-5 从 Excel 导入的上级单号是人填的，不当成平台的写法；来源也这么写以后才算', async () => {
  const desk = office(), me = named(desk.state.people, 'SE 组长甲').id;
  // 再来一条看板上没有需求的，上级待核实
  desk.load(bookOf({ SR和AR: [{ 类型: 'SR', 单号: 'SR-2003', 名称: '别的', 上级单号: 'RR-7777' }] }));
  const at = (source?: SourceProvider) => board(source, { from: desk.state, me, on: !!source });
  const add = (b: ReturnType<typeof board>, rr: string) => {
    b.save('demand.create', {}, undefined, { name: `需求 ${rr}`, rr });
    return Object.values(b.state.demands).at(-1)!.rr;
  };
  assert.equal(desk.state.srs['SR-2001'].rrNo, 'RR-1001');
  const none = at();
  assert.deepEqual(['RR9001', 'rr 9002'].map((rr) => add(none, rr)), ['RR9001', 'rr 9002']);

  // 来源核对过这个 SR，但没给上级，或者给的是别的：看板里那个号还是人填的
  const doc = line('SR', 'SR-2001', '扫码登录', null);
  const ups: [parent: string | undefined, want: string][] = [[undefined, 'rr 9001'], ['RR9006', 'rr 9001'], ['RR1001', 'RR9001']];
  for (const [parent, want] of ups) {
    const loose = { ...line('SR', 'SR-2003', '别的', null), parent: undefined };
    const b = at(flat([line('RR', 'RR1001', '扫码登录', null), { ...doc, parent }, loose]));
    await b.bring('source.refresh', 'refresh', { scope: 'all' });
    assert.ok(b.state.srs['SR-2001'].got.pull && b.state.srs['SR-2003'].got.pull, '核对过了');
    assert.equal(add(b, 'rr 9001'), want, `来源写的上级是 ${parent}`);
  }
  // 按 RR 引入，也是来源确认过
  const b = at(flat([line('RR', 'RR1001', '扫码登录', null), { ...doc, parent: 'RR1001' }]));
  await b.bring('import.rr', 'rr', { no: 'RR1001' });
  assert.equal(add(b, 'rr 9001'), 'RR9001');
});

test('Q-5 Excel 里同一个号写成两样：刷新时单据归到那条需求，需求的号不照人填的改', async () => {
  const desk = office(), me = named(desk.state.people, 'SE 组长甲').id;
  desk.load(bookOf({ SR和AR: [{ 类型: 'SR', 单号: 'SR-2003', 名称: '扫码登录提示', 上级单号: 'rr1001' }] }));
  const mine = named(desk.state.demands, '扫码登录').id, b = board(flat(papers()), { from: desk.state, me });
  assert.equal(b.state.srs['SR-2003'].demandId, null);
  await b.bring('source.refresh', 'refresh', { scope: 'all' });
  const { demandId, rrNo: up } = b.state.srs['SR-2003'];
  assert.deepEqual([b.state.demands[mine].rr, demandId, up], ['RR-1001', mine, 'RR-1001']);
});

test('Q-5 来源没给上级、由人在 Excel 里补填的，也不当成平台的写法', async () => {
  const desk = office(), me = named(desk.state.people, 'SE 组长甲').id, doc = { ...line('SR', 'SR-2002', '登录提醒', null), parent: undefined };
  const b = board(undefined, { from: desk.state, me, on: false });
  b.save('import.version', {}, await b.file([doc]));
  assert.deepEqual([b.state.srs['SR-2002'].rrNo, !!b.state.srs['SR-2002'].upGot], [null, true]);
  desk.keep(b.state, 'SE 组长甲');
  desk.load(bookOf({ SR和AR: [{ 类型: 'SR', 单号: 'SR-2002', 名称: '登录提醒', 上级单号: 'RR-1002' }] }));
  const { rrNo: up } = desk.state.srs['SR-2002'];
  assert.equal(up, 'RR-1002');
  assert.equal(within({ ...b.ctx(), state: desk.state }, () => rrNo('RR9001').no), 'RR9001');
});

/** 没有别的单据和 RR 号的看板；asked 是刷新时问平台看过的 RR 号。 */
function plain(list?: Paper[], example?: string) {
  const b = board(undefined, { bare: true }), asked: string[] = [];
  for (const demand of Object.values(b.state.demands)) demand.rr = null;
  const link = (papers: Paper[]) => {
    const far = flat(papers);
    b.swap({ ...far, example, getRR: (query, call) => { asked.push(query.no); return far.getRR!(query, call); } });
  };
  if (list) link(list);
  const add = (rr: string) => {
    b.save('demand.create', {}, undefined, { name: `需求 ${rr}`, rr });
    return Object.values(b.state.demands).at(-1)!.rr;
  };
  return {
    b, link, add, example: () => within(b.ctx(), rrExample),
    file: async (docs: Paper[]) => b.save('import.version', { file: true }, await b.file(docs)),
    rrs: () => Object.values(b.state.demands).flatMap(({ rr }) => rr ?? []),
    ups: () => Object.values(b.state.diffs).filter(({ kind }) => kind === '归属'),
    /** 刷新一条，或者全部；给出问了哪些 RR 号 */
    async refresh(rr?: string) {
      asked.length = 0;
      const id = Object.values(b.state.demands).find((demand) => demand.rr === rr)?.id;
      const done = await b.bring('source.refresh', 'refresh', rr ? { scope: 'rr', id } : { scope: 'all' });
      return { ...done, asked: [...asked] };
    },
  };
}
const NODASH = noDash(papers()), LATER = ['SR-9017', 'AR-9017'], EARLY = NODASH.filter(({ no }) => !LATER.includes(no));
const only = (...nos: string[]) => NODASH.filter(({ no }) => nos.includes(no));
const sloppy = (no: string, parent: string) => only(no).map((paper) => ({ ...paper, parent }));
const DASHED = papers((paper) => (['RR-9001', 'SR-9001', 'SR-9002'].includes(paper.no) ? paper : null));
const OTHER_RR = [line('RR', 'RR-9100', '文件里的', null), line('SR', 'SR-9100', '文件里的 SR', 'RR-9100', 'CloudE', '1.0.199.399')];

test('R-31 平台给过 RR9002，文件里有一条 RR-9100：照样拿 RR9002 去问，新增的 SR 带进来；手填 RR9105 原样存', async () => {
  const { b, link, add, file, refresh } = plain(EARLY);
  for (const no of ['RR9001', 'RR9002']) await b.bring('import.rr', 'rr', { no }, NEW);
  await file(OTHER_RR);
  link(NODASH);
  assert.deepEqual((await refresh('RR9002')).asked, ['RR9002']);
  assert.equal(b.state.srs['SR-9017'].rrNo, 'RR9002');
  const { asked } = await refresh();
  assert.ok(asked.includes('RR9001') && asked.includes('RR9002') && !asked.some((no) => /^RR-900/.test(no)), asked.join());
  assert.deepEqual([add('RR9105'), add('RR-9106')], ['RR9105', 'RR9106']);
});

test('R-31 平台两种写法并存：引入过的照原样去问，给不给例子都一样；RR 下面还没有 SR 的也是', async () => {
  const mix = papers().map((paper, i) => ([paper.no, paper.parent].includes('RR-9001') ? NODASH[i] : paper));
  const list = [...mix, line('RR', 'RR9200', '还没有 SR 的', null)], match = { RR9001: 'new', 'RR-9002': 'new', 'RR-9003': 'new' };
  for (const example of ['RR-9002', undefined]) {
    const { b, link, refresh } = plain(list.filter(({ no }) => no !== 'SR-9004'), example);
    await b.bring('import.version', 'versions', { shiftId: 'ta-3' }, { match });
    link(list);
    assert.deepEqual((await refresh('RR9001')).asked, ['RR9001']);
    assert.ok(b.state.srs['SR-9004'], `例子 ${example}`);
    // 看板上另有一条 RR-9001，平台没有：两条各是各的，没查到的照样写出来
    Object.values(b.state.demands).find(({ rr }) => !rr)!.rr = 'RR-9001';
    await refresh();
    assert.ok(b.state.refresh.gaps.some(({ no, why }) => no === 'RR-9001' && why === '没查到'));
  }
  // 只有一条 RR、没有 SR：靠查到过的记录认写法
  const { b, add, refresh, file } = plain(list);
  await b.bring('import.rr', 'rr', { no: 'RR9200' }, NEW);
  await file(OTHER_RR);
  assert.deepEqual((await refresh('RR9200')).asked, ['RR9200']);
  assert.equal(add('rr 9105'), 'RR9105');
});

test('R-32 平台给过 RR9001、文件写 rr 9001：归到这条需求，号不变；以后手填、按 RR 查、刷新都照平台的写法', async () => {
  const { b, add, file, refresh, rrs } = plain(NODASH);
  await b.bring('import.rr', 'rr', { no: 'RR9001' }, NEW);
  const mine = byRR(b.state, 'RR9001')[0].id;
  await file([line('SR', 'SR-9100', '文件里的 SR', 'rr 9001', 'CloudE', '1.0.199.399')]);
  assert.deepEqual([rrs(), b.state.srs['SR-9100'].demandId, b.state.srs['SR-9100'].rrNo], [['RR9001'], mine, 'RR9001']);
  assert.equal(add('RR9105'), 'RR9105');
  assert.equal((await b.query('rr', { no: 'RR9005' })).args.no, 'RR9005');
  // 用文件核对，新的 SR 上级写得不规范，一样归过来，不改号、不提换了上级
  b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file([
    ...only('RR9001'), ...sloppy('SR-9001', 'rr 9001'), line('SR', 'SR-9101', '又一个', 'rr 9001')
  ], 'refresh'));
  const { demandId, rrNo: up, hits } = b.state.srs['SR-9101'];
  assert.deepEqual([demandId, up, hits], [mine, 'RR9001', [{ how: 'RR', no: 'RR9001' }]]);
  assert.ok((await refresh('RR9001')).asked.every((no) => no === 'RR9001'));
  assert.ok(rrs().includes('RR9001') && !rrs().includes('rr 9001'));
});

test('R-32 待核实的 SR 上是文件写的 rr 9001，只刷新 RR9002：RR9001 不动', async () => {
  for (const example of ['RR9001', undefined]) {
    const { b, file, refresh, rrs, add } = plain(NODASH, example);
    await b.bring('import.rr', 'rr', { no: 'RR9002' }, NEW);
    await file([...only('RR9001', 'SR-9001'), ...sloppy('SR-9002', 'rr 9001')]);
    assert.deepEqual([b.state.srs['SR-9002'].demandId, b.state.srs['SR-9002'].rrNo], [null, 'rr 9001']);
    const done = await refresh('RR9002');
    assert.ok(!done.changes.some((text) => text.includes('RR 号')), done.changes.join('｜'));
    assert.deepEqual(rrs().sort(), ['RR9001', 'RR9002']);
    assert.equal(add('rr 9105'), 'RR9105', '文件写的不算平台的写法');
  }
});

test('R-32 没有平台，文件给过 RR-9001，再用写 rr9001 的文件核对：号不变，不提换了上级', async () => {
  const { b, file, rrs, ups } = plain();
  await file(DASHED);
  assert.deepEqual(rrs(), ['RR-9001']);
  const done = b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(sloppy('SR-9001', 'rr9001'), 'refresh'));
  assert.ok(!done.changes.some((text) => text.includes('RR 号')), done.changes.join('｜'));
  assert.deepEqual([rrs(), b.state.srs['SR-9001'].rrNo, ups()], [['RR-9001'], 'RR-9001', []]);
});

test('R-32 文件里的上级都写得不规范：引入的结果和写得规范的一样', async () => {
  const RRS = NODASH.filter(({ type }) => type === 'RR').map(({ no }) => no), srs = NODASH.filter(({ parent }) => RRS.includes(parent!));
  const docs = [...srs, ...NODASH.filter(({ parent }) => srs.some(({ no }) => no === parent))];
  const odd = docs.map((paper) => ({ ...paper, parent: paper.parent!.replace('RR', 'rr ') }));
  const [good, bad] = await Promise.all([docs, odd].map(async (list) => {
    const { b, file } = plain(NODASH.filter(({ type }) => type === 'RR'));
    for (const no of RRS) await b.bring('import.rr', 'rr', { no }, NEW);
    await file(list);
    const { demands, contents, targets, tasks, srs: mine, ars } = b.state;
    return JSON.parse(JSON.stringify([demands, contents, targets, tasks, mine, ars]).replace(/"pull":"[^"]*"/g, '"pull":""')) as object;
  }));
  assert.deepEqual(bad, good);
});

test('R-32 文件写着换到 rr 9006、选了“按新的上级”：不当成平台的写法；以后引入 RR9006，照样归过去', async () => {
  const { b, link, add, ups } = plain(NODASH);
  await b.bring('import.rr', 'rr', { no: 'RR9001' }, NEW);
  b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(sloppy('SR-9001', 'rr 9006'), 'refresh'));
  b.save('diff.handle', { diffId: ups()[0].id }, undefined, { how: '按新的' });
  assert.equal(b.state.srs['SR-9001'].rrNo, 'rr 9006');
  assert.equal(add('rr 9105'), 'RR9105');
  link(NODASH.map((paper) => (paper.no === 'SR-9001' ? { ...paper, parent: 'RR9006' } : paper)));
  await b.bring('import.rr', 'rr', { no: 'RR9006' }, NEW);
  const { demandId, rrNo: up } = b.state.srs['SR-9001'];
  assert.deepEqual([b.state.demands[demandId!].rr, up], ['RR9006', 'RR9006']);
});

test('R-32 上级是平台给的还是文件给的，记得准：文件不盖掉平台的，平台确认过就算平台的', async () => {
  const lone = { ...only('SR-9001')[0], parent: 'RR9001' }, bare = only('SR-9001'), ar = only('AR-9001');
  const from = (b: ReturnType<typeof board>) => {
    const { upGot } = b.state.srs['SR-9001'];
    return !upGot ? '人' : upGot.file ? '文件' : '平台';
  };
  const check = async (b: ReturnType<typeof board>, docs: Paper[]) => b.save(
    'source.refresh', { scope: 'file', id: '单据.json' }, await b.file(docs, 'refresh')
  );
  // 平台给过，文件里也有
  const one = plain([lone]);
  await one.b.bring('import.version', 'versions', { shiftId: 'ta-3' });
  assert.equal(one.b.state.srs['SR-9001'].demandId, null);
  await check(one.b, only('RR9001', 'SR-9001'));
  await check(one.b, sloppy('SR-9001', 'rr 9001'));
  assert.deepEqual([one.b.state.srs['SR-9001'].rrNo, from(one.b)], ['RR9001', '平台']);
  // 文件给过，平台又给了
  const two = plain(only('RR9001', 'SR-9001'));
  await two.file(only('RR9001', 'SR-9001'));
  assert.ok(two.b.state.srs['SR-9001'].demandId);
  assert.equal(from(two.b), '文件');
  await two.refresh();
  assert.equal(from(two.b), '平台');
  // 平台没写上级、人归入的，文件里写了。号是人登记的那种写法，不算谁给的
  const three = plain(bare.map((paper) => ({ ...paper, parent: null })));
  three.add('RR-9001');
  await three.b.bring('import.version', 'versions', { shiftId: 'ta-3' });
  three.b.save('up.bind', { nos: ['SR-9001'], demandId: byRR(three.b.state, 'RR9001')[0].id });
  await check(three.b, sloppy('SR-9001', 'rr9001'));
  assert.deepEqual([three.b.state.srs['SR-9001'].bound, from(three.b)], [undefined, '人']);
  // 平台只给了 AR，它的上级是从文件里看到的
  const four = plain(ar);
  await four.b.bring('import.version', 'versions', { shiftId: 'ta-3' });
  assert.equal(four.b.state.srs['SR-9001'].stub, true);
  await check(four.b, bare);
  assert.deepEqual([four.b.state.srs['SR-9001'].rrNo, from(four.b)], ['RR9001', '文件']);
});

test('Q-5 看板上 RR-9001、RR9001 各是一条，文件写 rr 9001：谁排在前面都不改号，不会变成两条同号', async () => {
  for (const nos of [['RR-9001', 'RR9001'], ['RR9001', 'RR-9001']]) {
    const { b, file, rrs } = plain(NODASH);
    await b.bring('import.rr', 'rr', { no: 'RR9002' }, NEW);
    // 以前就有的两条；现在已经登记不出这样的
    Object.values(b.state.demands).slice(0, 2).forEach((demand, i) => { demand.rr = nos[i]; });
    await file(sloppy('SR-9001', 'rr 9001'));
    assert.deepEqual(rrs(), [...nos, 'RR9002']);
  }
});

test('Q-5 同一份文件再引入一次：号和看板一样，不改，回执也不提改号', async () => {
  const { b, file, rrs } = plain(NODASH);
  await b.bring('import.rr', 'rr', { no: 'RR9002' }, NEW);
  await file(OTHER_RR);
  const done = await file(OTHER_RR);
  assert.ok(!done.changes.some((text) => text.includes('RR 号')), done.changes.join('｜'));
  assert.deepEqual(rrs(), ['RR9002', 'RR-9100']);
});

test('R-33 SR、需求、平台三种写法：刷新以后都是平台的，没有“上级已变更”', async () => {
  const { b, add, link, file, refresh, rrs, ups } = plain(undefined, 'RR9001');
  add('RR-9001');
  await file([...sloppy('SR-9001', 'RR-9001'), ...sloppy('SR-9002', 'rr9001')]);
  assert.equal(b.state.srs['SR-9002'].rrNo, 'RR-9001', '跟着需求现在的号');
  b.state.srs['SR-9002'].rrNo = 'rr9001';   // 以前存下的，SR 上还是文件的写法
  link(NODASH);
  await refresh();
  assert.deepEqual([rrs(), ups()], [['RR9001'], []]);
  assert.deepEqual(['SR-9001', 'SR-9002'].map((no) => b.state.srs[no].rrNo), ['RR9001', 'RR9001']);
});

test('Q-5 先从文件引入 RR-9001、后接写 RR9001 的平台，没给例子：刷新一次就改号，新增的 SR 也带进来', async () => {
  const { b, link, file, refresh, rrs } = plain();
  await file(DASHED);
  link(NODASH);
  const done = await refresh('RR-9001');
  assert.deepEqual([rrs(), done.asked], [['RR9001'], ['RR-9001', 'RR9001']]);
  assert.ok(b.state.srs['SR-9003'] && b.state.srs['SR-9004'], '平台上还有的两个');
  assert.ok(!/未查到|未取得/.test([done.title, ...done.changes].join()), [done.title, ...done.changes].join('｜'));
  const { part, none } = b.state.refresh.at['rr:RR9001'];
  assert.deepEqual([b.state.refresh.gaps, part, none], [[], '全部', false]);
});

test('Q-5 写法变了的同时，SR 真的换了上级：照样提出来；换到的新上级只是写法不同，不再提一次', async () => {
  const moved = change('SR-9001', { parent: 'RR-9006' }), b = board(flat(papers()), { bare: true });
  await b.bring('import.rr', 'rr', FIRST);
  const [mine] = byRR(b.state, 'RR9001'), ups = () => Object.values(b.state.diffs).filter(({ kind }) => kind === '归属');
  b.swap({ ...flat(noDash(moved)), example: 'RR9001' });
  // 平台上已经不在这条 RR 下面，靠看板登记过的号去问，才知道它换了
  await b.bring('source.refresh', 'refresh', { scope: 'rr', id: mine.id });
  assert.deepEqual(ups().map(({ no, from, to }) => [no, from, to]), [['SR-9001', 'RR9001', 'RR9006']]);

  b.save('diff.handle', { diffId: ups()[0].id }, undefined, { how: '按新的' });
  b.swap({ ...flat(moved), example: 'RR-9001' });
  await b.bring('source.refresh', 'refresh', { scope: 'all' });
  assert.deepEqual([ups().length, b.state.srs['SR-9001'].rrNo], [1, 'RR-9006']);
});

test('Q-5 来源里两种写法都有：各有各的 RR 就是两条；只有上级写得不一致的，号不改来改去', async () => {
  const other = line('SR', 'SR-9101', '另一条的 SR', 'RR-9001', 'CloudE', '1.0.199.399');
  const two = wrote(undefined);
  two.b.save('import.version', { file: true }, await two.b.file([
    ...noDash(papers()), line('RR', 'RR-9001', '写法相近的另一条', null), other
  ]));
  assert.deepEqual(byRR(two.b.state, 'RR9001').map(({ rr }) => rr).sort(), ['RR-9001', 'RR9001']);
  assert.equal(two.b.state.demands[two.mine].rr, 'RR-9001');

  const { b, mine } = wrote(undefined), loose = [...noDash(papers()).filter(({ type }) => type !== 'RR'), other];
  const done = b.save('import.version', { file: true }, await b.file(loose));
  assert.ok(!done.changes.some((text) => text.includes('RR 号改为 RR9001')), done.changes.join('｜'));
  assert.deepEqual(byRR(b.state, 'RR9001').map(({ id, rr }) => [id, rr]), [[mine, 'RR-9001']]);
  assert.deepEqual(['SR-9001', 'SR-9101'].map((no) => b.state.srs[no].demandId), [mine, mine]);

  // 平台的下级两种写法都有、没给 RR 那一行，也一样不改
  const both = wrote(flat(loose));
  await both.b.bring('import.version', 'versions', { shiftId: 'ta-3' });
  assert.equal(both.b.state.demands[both.mine].rr, 'RR-9001');

  // 平台有 RR9001，个别下级写得不一样：照 RR 自己的写法
  const far = wrote(flat(NODASH.map((paper) => (['SR-9001', 'SR-9002'].includes(paper.no) ? { ...paper, parent: 'rr 9001' } : paper))));
  await far.b.bring('import.version', 'versions', { shiftId: 'ta-3' });
  assert.equal(far.b.state.demands[far.mine].rr, 'RR9001');
});

test('Q-5 看板上已经有写法完全一样的另一条：只认那一条，写法相近的不动', async () => {
  const { b, mine } = wrote(flat(noDash(papers())));
  b.save('demand.create', {}, undefined, { name: '写法一样的' });
  const same = Object.values(b.state.demands).find(({ name }) => name === '写法一样的')!;
  same.rr = 'RR9001';   // 以前就有的两条；现在已经登记不出这样的
  await b.bring('import.rr', 'rr', { no: 'RR9001' });
  assert.equal(b.state.demands[mine].rr, 'RR-9001');
  assert.deepEqual([...new Set(Object.values(b.state.srs).map(({ demandId }) => demandId))], [same.id]);
  assert.equal(Object.values(b.state.needs)[0].upId, 'RR-9001');
});

/* ---------- 只差写法的两条 RR：分批来的也分得清 ---------- */

/** 平台上确实各有一条：RR-9001 消息同步（CloudE），RR9001 另一条（IOSForA）。 */
const FAR = [
  ...papers(({ no }) => /^(RR|SR|AR)-9001$/.test(no) ? papers().find((paper) => paper.no === no)! : null),
  { type: 'RR', no: 'RR9001', name: '另一条独立需求', id: 'ID-OTHER-RR', project: '项目甲' },
  ...papers((paper) => (/^(SR|AR)-9002$/.test(paper.no) ? { ...paper, ...(paper.type === 'SR' ? { parent: 'RR9001' } : {}) } : null)),
];
const noIds = (list: Paper[]) => list.map(({ id, project, ...paper }): Paper => paper);
const TWO = { 'RR-9001': ['消息同步', 'SR-9001', 'AR-9001'], RR9001: ['另一条独立需求', 'SR-9002', 'AR-9002'] };
type Twin = keyof typeof TWO;
const REF: Record<Twin, object> = {
  'RR-9001': { compText: 'CloudE', no: '1.0.199.399' }, RR9001: { compText: 'IOSForA', no: '1.0.10.300' }
};
const MORE = ['SR-9003', 'SR-9004'].map((no) => ({ ...papers().find((paper) => paper.no === no)!, parent: 'RR9001' }));
/** 平台把 RR-9001 改写成 RR9001，别的不变。 */
const respell = (list: Paper[]) => list.map((paper): Paper => ({
  ...paper, ...(paper.type === 'RR' ? { no: 'RR9001' } : paper.type === 'SR' ? { parent: 'RR9001' } : {})
}));
interface Far { example?: string; /** 看这几个 RR 时无权 */ hide?: string[]; /** 看这几个 RR 时查不到，也不说是没有还是看不到 */ dim?: string[]; /** 看 RR 一律这么答 */ rr?: 'denied' | 'unknown' | 'offline'; blind?: boolean; deny?: string[]; /** 列这几个 RR 的下级时这么答 */ list?: Record<string, 'denied' | 'offline' | 'partial'>; /** 这几个 RR 连同列它的下级，都这么答 */ say?: Record<string, 'denied' | 'offline' | 'unknown' | undefined> }
/** 空看板。link 换平台（也就是重启），asked 是看 RR 问过的号，listed 是列 SR 问过的号。预览都先看一遍，不许动数据。 */
function twins(list?: Paper[], set: Far = {}) {
  const b = board(undefined, { bare: true }), asked: string[] = [], listed: string[] = [];
  for (const demand of Object.values(b.state.demands)) demand.rr = null;
  const link = (papers: Paper[], { example, hide = [], dim = [], rr, blind, deny = [], list = {}, say = {} }: Far = {}) => {
    const far = flat(papers.filter(({ no }) => !deny.includes(no)));
    b.swap({
      ...far, example,
      getRR: blind ? undefined : (query, call) => {
        asked.push(query.no);
        const said = say[query.no];
        if (said) return { status: said };
        return rr || [...hide, ...dim].includes(query.no) ? { status: rr ?? (dim.includes(query.no) ? 'unknown' : 'denied') } : far.getRR!(query, call);
      },
      listSR: (query, call) => { listed.push(query.rr); const said = say[query.rr] ?? list[query.rr]; return said ? { status: said, items: [] } : far.listSR!(query, call); },
      getItems: (query, call) => {
        const lost = query.nos.filter((no) => deny.includes(no)), got = papers.filter(({ no, type }) => type !== 'RR' && query.nos.includes(no) && !lost.includes(no));
        return lost.length ? { status: got.length ? 'partial' : 'denied', items: got, missing: lost.map((no) => ({ no, why: 'denied' })) } : far.getItems!(query, call);
      },
    });
  };
  if (list) link(list, set);
  const go = async (type: string, payload: object, pull: PullWire, more: object = {}) => {
    const was = JSON.stringify(b.state);
    b.preview(type, payload, pull);
    assert.equal(JSON.stringify(b.state), was, '预览动了数据');
    return b.save(type, payload, pull, more);
  };
  const of = (rr: string) => Object.values(b.state.demands).find((demand) => demand.rr === rr);
  return {
    b, link, asked, listed, of,
    ver: async (...nos: Twin[]) => {
      const refs = nos.map((no) => REF[no]);
      return go('import.version', { refs }, await b.query('versions', { refs }));
    },
    rr: async (no: string) => go('import.rr', { rrNo: no }, await b.query('rr', { no }), NEW),
    file: async (docs: Paper[]) => go('import.version', { file: true }, await b.file(docs)),
    add(rr: string) {
      b.save('demand.create', {}, undefined, { name: `需求 ${rr}`, rr });
      return Object.values(b.state.demands).at(-1)!;
    },
    refresh: async (id?: string) => {
      asked.length = listed.length = 0;
      const body = id ? { scope: 'rr', id } : { scope: 'all' };
      return go('source.refresh', body, await b.query('refresh', body));
    },
    rrs: () => Object.values(b.state.demands).flatMap(({ rr }) => rr ?? []),
    ups: () => Object.values(b.state.diffs).filter(({ kind }) => kind === '归属'),
    /** 各条需求的名称、SR、AR、任务是不是自己的。 */
    right(nos = Object.keys(TWO) as Twin[], say = '') {
      const { srs, ars, tasks } = b.state;
      assert.deepEqual(this.rrs().sort(), [...nos].sort(), say);
      for (const no of nos) {
        const { id, name } = of(no)!, [, sr, ar] = TWO[no];
        assert.deepEqual(
          [name, Object.values(srs).filter(({ demandId }) => demandId === id).map((one) => [one.no, one.rrNo]), ars[ar].srNo,
            Object.values(tasks).filter(({ arNos }) => arNos.includes(ar)).map(({ demandId }) => demandId)],
          [TWO[no][0], [[sr, no]], sr, [id]], `${say} ${no}`
        );
      }
    },
  };
}
/** 以前的库：没有存过来源给的 RR 自己，也没有平台写的上级原文。 */
const old = ({ refresh, srs }: State) => {
  delete refresh.rrs;
  for (const { upGot } of Object.values(srs)) delete upGot?.no;
};
const ASK = '看板中“消息同步”的 RR 号为 RR-9001，与 RR9001 只差写法，请确认是否为同一需求';
const ORDER: Twin[][] = [['RR-9001', 'RR9001'], ['RR9001', 'RR-9001']];

test('B11 两条只差写法的 RR 按版本、按 RR、从文件分批引入：各是各的，再引入一遍不增项；给不给标识、以前的库都一样', async () => {
  const pick = (no: Twin, list: Paper[]) => list.filter((paper) => [no, ...TWO[no].slice(1)].includes(paper.no));
  type Way = (one: ReturnType<typeof twins>, no: Twin, list: Paper[]) => Promise<unknown>;
  const ver: Way = (one, no) => one.ver(no), rr: Way = (one, no) => one.rr(no), file: Way = (one, no, list) => one.file(pick(no, list));
  const ways: [string, Way, Way][] = [['按版本', ver, ver], ['按 RR', rr, rr], ['从文件', file, file], ['先文件后版本', file, ver], ['先版本后文件', ver, file]];
  for (const nos of ORDER)
    for (const [way, first, second] of ways)
      for (const [kind, list] of [['给标识', FAR], ['不给标识', noIds(FAR)], ['以前的库', FAR]] as const) {
        // 文件没写标识，就只能照人填的算
        if (kind !== '给标识' && second === file) continue;
        const one = twins(list), say = `${way}，先 ${nos[0]}，${kind}`;
        await first(one, nos[0], list);
        const { id } = one.of(nos[0])!, was = kept(one.b.state, id);
        if (kind === '以前的库') old(one.b.state);
        one.link(list);
        await second(one, nos[1], list);
        one.right(undefined, say);
        assert.equal(one.of(nos[0])!.id, id, say);
        assert.deepEqual(kept(one.b.state, id), was, say);
        const count = one.b.count();
        for (const no of nos) await second(one, no, list);
        if (second !== file) await one.ver(...nos);
        one.right(undefined, say);
        assert.deepEqual(one.b.count(), count, say);
      }
});

test('B11 分不清才顺便再问一次看板上的号，人手登记的也问；有标识的不多问', async () => {
  for (const [list, more] of [[FAR, []], [noIds(FAR), ['RR-9001']]] as const) {
    const one = twins([...list]);
    await one.ver('RR-9001');
    one.asked.length = 0;
    await one.ver('RR9001');
    // 预览和保存用的是同一份
    assert.deepEqual(one.asked, ['RR9001', ...more]);
  }
  const hand = twins(noIds(FAR));
  hand.add('RR-9001');
  await hand.ver('RR9001');
  assert.deepEqual([hand.asked, hand.rrs()], [['RR9001', 'RR-9001'], ['RR-9001', 'RR9001']], '平台上两条都在，各是各的');
});

test('B11 同一条 RR 平台只换了写法：按版本、按 RR、单条刷新、刷新全部，都还是原来那条，号改过来，不提换了上级', async () => {
  const mine = FAR.slice(0, 3);
  const again: Record<string, (one: ReturnType<typeof twins>, id: string) => Promise<unknown>> = {
    按版本: (one) => one.ver('RR-9001'), '按 RR': (one) => one.rr('RR9001'), 单条刷新: (one, id) => one.refresh(id), 刷新全部: (one) => one.refresh()
  };
  for (const [way, bring] of Object.entries(again))
    for (const list of [mine, noIds(mine)])
      for (const [blind, was0] of [[false, false], [false, true], [true, false]]) {
        if (blind && way === '按 RR') continue;                  // 平台不能看 RR 的，没有 RR 可引入
        const one = twins(list), say = `${way}，${list === mine ? '给' : '不给'}标识，${blind ? '后来不能看 RR' : ''}${was0 ? '以前的库' : ''}`;
        await one.ver('RR-9001');
        const { id } = one.of('RR-9001')!, was = kept(one.b.state, id), tasks = JSON.stringify(one.b.state.tasks);
        if (was0) old(one.b.state);
        one.link(respell(list), { blind });
        await bring(one, id);
        assert.deepEqual([one.rrs(), one.of('RR9001')?.id, one.b.state.srs['SR-9001'].rrNo, one.ups()], [['RR9001'], id, 'RR9001', []], say);
        assert.deepEqual([kept(one.b.state, id), JSON.stringify(one.b.state.tasks)], [was, tasks], say);
        assert.ok(!JSON.stringify([Object.keys(one.b.state.refresh.rrs!), one.b.state.srs]).includes('"RR-9001"'), `${say}：旧写法没留下`);
      }
});

test('B13 另一条 RR 无权查看、或者平台不能看 RR：不并进只差写法的那条，SR 记在上级待核实，写明和谁分不清；看得到了再引入', async () => {
  for (const [first, then] of [[{}, { hide: ['RR9001'] }], [{}, { blind: true }]] as [Far, Far][])
    for (const list of [FAR, noIds(FAR)]) {
      const one = twins(list, first);
      await one.ver('RR-9001');
      one.link(list, then);
      const pull = await one.b.query('versions', { refs: [REF.RR9001] });
      const { orphans } = one.b.versions(pull);
      assert.deepEqual(orphans.map(({ no, why }) => [no, why]), [['SR-9002', '分不清']]);
      assert.match(orphans[0].text, /RR9001.*“消息同步”.*RR-9001/);
      await one.ver('RR9001');
      const { srs } = one.b.state;
      assert.deepEqual([one.rrs(), srs['SR-9002'].demandId, srs['SR-9002'].rrNo], [['RR-9001'], null, 'RR9001']);
      // 刷新原来那条、刷新全部，也不归进去
      for (const id of [one.of('RR-9001')!.id, undefined]) {
        await one.refresh(id);
        assert.deepEqual([one.rrs(), one.b.state.srs['SR-9002'].demandId], [['RR-9001'], null]);
      }
      // 只登记号的，也要先认是不是同一条；提需求时填的，请到“按 RR 引入”去认
      const errors = (type: string) => within(one.b.ctx(), () => act.preview(type, { rrNo: 'RR9001', rr: 'RR9001', name: '另一条' })).errors;
      assert.ok(errors('import.rr').some(({ text }) => text === ASK), JSON.stringify(errors('import.rr')));
      assert.ok(errors('demand.create').some(({ text }) => /只差写法.*按 RR 引入/.test(text)), JSON.stringify(errors('demand.create')));
      one.link(list);
      await one.rr('RR9001');
      one.right();
    }
});

test('B12 单条刷新只动选中的那条：平台上两条都在，刷新 RR-9001 不会去取 RR9001 的，也不往里写；刷新 RR9001 才带进来', async () => {
  for (const example of ['RR9009', undefined, 'RR-9009'])
    for (const list of [FAR, noIds(FAR)]) {
      const one = twins([...list, ...(list === FAR ? MORE : noIds(MORE))], { example }), say = `例子 ${example}`;
      await one.file(list);
      one.right(undefined, say);
      const [a, b] = ['RR-9001', 'RR9001'].map((no) => one.of(no)!.id);
      const other = () => {
        const { demands, srs, tasks, diffs } = one.b.state;
        return JSON.stringify([demands[b], ...[srs, tasks, diffs].map((table) => Object.values(table).filter(({ demandId }) => demandId === b))]);
      };
      const was = other();
      await one.refresh(a);
      assert.deepEqual([one.asked, one.listed, other()], [['RR-9001'], ['RR-9001'], was], say);
      one.right(undefined, say);
      await one.refresh(b);
      assert.deepEqual([one.asked, one.listed], [['RR9001'], ['RR9001']], say);
      const mine = () => Object.values(one.b.state.srs).filter(({ demandId }) => demandId === b).map(({ no, rrNo: up }) => `${no} ${up}`).sort();
      assert.deepEqual(mine(), ['SR-9002 RR9001', 'SR-9003 RR9001', 'SR-9004 RR9001'], say);
      const count = one.b.count(), diffs = Object.keys(one.b.state.diffs).length;
      for (const id of [b, a, undefined]) await one.refresh(id);
      assert.deepEqual([one.b.count(), Object.keys(one.b.state.diffs).length, one.rrs().sort()], [count, diffs, ['RR-9001', 'RR9001']], say);
    }
});

test('B12 只有一条、文件写 RR-9001、平台写 RR9001：单条刷新先照文件的问，没有再换写法，新的 SR 带得进来', async () => {
  for (const example of ['RR9009', undefined])
    for (const list of [respell(FAR.slice(0, 3)), noIds(respell(FAR.slice(0, 3)))]) {
      const one = twins([...list, ...MORE], { example });
      await one.file(noIds(FAR.slice(0, 3)));
      const { id } = one.of('RR-9001')!, done = await one.refresh(id);
      assert.deepEqual([one.asked, one.rrs(), one.of('RR9001')?.id, one.ups()], [['RR-9001', 'RR9001'], ['RR9001'], id, []]);
      assert.equal(Object.values(one.b.state.srs).filter(({ demandId, rrNo: up }) => demandId === id && up === 'RR9001').length, 3);
      assert.ok(!/未查到/.test([done.title, ...done.changes].join()), done.title);
    }
  // 平台那条的标识和看板记的不一样：是另一条，照实写没查到
  const one = twins(FAR);
  await one.ver('RR-9001');
  one.link([...FAR.slice(2), { ...FAR[1], parent: 'RR9001' }]);
  await one.refresh(one.of('RR-9001')!.id);
  assert.deepEqual([one.rrs(), one.ups().map(({ from, to }) => [from, to]), one.b.state.refresh.gaps.map(({ no }) => no)],
    [['RR-9001'], [['RR-9001', 'RR9001']], ['RR-9001']]);
});

const LONE = [line('RR', 'RR9105', '新需求', null), line('SR', 'SR-9105', '独立下级', 'RR9105', 'CloudF', '2.3.4.5'), line('AR', 'AR-9105', '待拆分', 'SR-9105', 'CloudF', '2.3.4.5')];

test('B14 文件的写法不当成平台的：文件写 RR 9001，新需求照平台的写法登记、去问，旧单无权看也不影响', async () => {
  const mine = respell(FAR.slice(0, 3)), list = [...mine, ...LONE];
  const asFile = (rr: string) => mine.map((paper) => ({ ...paper, ...(paper.type === 'RR' ? { no: rr } : paper.type === 'SR' ? { parent: rr } : {}) }));
  for (const [example, file, typed, was0] of [
    ['RR9009', 'RR 9001', 'RR 9105', false], [undefined, 'RR 9001', 'RR9105', false], [undefined, 'RR-9001', 'RR9105', false],
    [undefined, 'RR 9001', 'rr 9105', false], [undefined, 'RR 9001', 'rr 9105', true]
  ] as const)
    for (const deny of [[], ['SR-9001', 'AR-9001']]) {
      const one = twins(list, { example, blind: true }), say = `例子 ${example}，文件 ${file}，填 ${typed}`;
      await one.ver('RR-9001');
      if (was0) old(one.b.state);
      await one.file(asFile(file));
      const { srs } = one.b.state;
      assert.ok(srs['SR-9001'].demandId, say);
      one.link(list, { example, blind: true, deny });
      const { id, rr } = one.add(typed);
      await one.refresh(id);
      assert.deepEqual([rr, one.listed, one.b.state.srs['SR-9105']?.demandId, one.b.state.ars['AR-9105']?.srNo], ['RR9105', ['RR9105'], id, 'SR-9105'], say);
    }
});

test('B14 查失败一次不忘平台的写法：还没有 SR 的 RR，无权、说不准、断线以后，手填的照样改对；从没查到过的不算', async () => {
  const top = [line('RR', 'RR9001', '消息同步', null)];
  for (const rr of ['denied', 'unknown', 'offline'] as const)
    for (const was0 of [false, true]) {
      const one = twins(top), say = `${rr}${was0 ? '，以前的库' : ''}`;
      await one.rr('RR9001');
      if (was0) old(one.b.state);
      one.link(top, { rr });
      await one.refresh(one.of('RR9001')!.id);
      if (rr !== 'offline') assert.equal(one.b.state.refresh.at['rr:RR9001'].miss, rr === 'denied' ? '无权查看' : '未查到', say);
      one.link([...top, ...LONE]);
      const { id, rr: no } = one.add('rr 9105');
      await one.refresh(id);
      assert.deepEqual([no, one.asked, one.b.state.srs['SR-9105']?.demandId], ['RR9105', ['RR9105'], id], say);

      const never = twins(top, { rr });
      never.b.save('import.rr', { rrNo: 'RR9001' }, await never.b.query('rr', { no: 'RR9001' }), { name: '先登记的' });
      assert.equal(never.add('rr 9105').rr, 'rr 9105', `${say}，从没查到过`);
    }
});

test('关联 RR：看板上另有只差写法的一条，平台上确实是两条，能关联；查到的就是填的那个号', async () => {
  for (const list of [FAR, noIds(FAR)]) {
    const one = twins(list);
    await one.rr('RR-9001');
    one.b.save('demand.create', {}, undefined, { name: '另一条独立需求' });
    const { id } = Object.values(one.b.state.demands).at(-1)!, pull = await one.b.query('rr', { no: 'RR9001', demandId: id });
    assert.equal(pull.args.no, 'RR9001');
    one.b.save('demand.bindRR', { demandId: id, rrNo: 'RR9001' }, pull);
    assert.equal(one.of('RR9001')?.id, id);
    one.right();
  }
});

test('以前合错的：刷新不自动拆，挂错的 SR 提“上级已变更”；选“按新的上级”不会又归回来，按 RR 引入以后分开', async () => {
  for (const list of [FAR, noIds(FAR)]) {
    const one = twins(respell(FAR.slice(0, 3)));
    await one.ver('RR-9001');
    old(one.b.state);
    const { id } = one.of('RR9001')!;
    one.link(list);
    await one.refresh();
    assert.deepEqual([one.rrs(), one.b.state.srs['SR-9001'].demandId, one.ups().map(({ from, to }) => [from, to])], [['RR9001'], id, [['RR9001', 'RR-9001']]]);
    one.b.save('diff.handle', { diffId: one.ups()[0].id }, undefined, { how: '按新的' });
    assert.deepEqual([one.rrs(), one.b.state.srs['SR-9001'].rrNo], [['RR9001'], 'RR-9001']);
    await one.refresh();
    assert.deepEqual([one.rrs(), one.ups().length], [['RR9001'], 1], '不再提一次');
    await one.rr('RR-9001');
    const { srs } = one.b.state;
    assert.deepEqual([one.rrs(), srs['SR-9001'].demandId, srs['SR-9001'].rrNo], [['RR9001', 'RR-9001'], one.of('RR-9001')!.id, 'RR-9001']);
    assert.ok(one.of('RR9001')!.id === id);
  }
});

test('SR 真的换到了另一条 RR，看板上有一条只差写法的：选“按新的上级”不归到那条，那条的号也不改；引入以后才归过去', async () => {
  const other = [line('RR', 'RR-9006', '写法相近的', null), line('SR', 'SR-9106', '它的 SR', 'RR-9006', 'CloudF', '2.3.4.5')];
  const list = noIds([...FAR.slice(0, 3), ...other, line('RR', 'RR9006', '换到的这条', null)]);
  const one = twins(list);
  for (const no of ['RR-9001', 'RR-9006']) await one.rr(no);
  const from = one.of('RR-9001')!.id;
  one.link(list.map((paper) => (paper.no === 'SR-9001' ? { ...paper, parent: 'RR9006' } : paper)));
  await one.refresh();
  one.b.save('diff.handle', { diffId: one.ups()[0].id }, undefined, { how: '按新的' });
  const sr = () => one.b.state.srs['SR-9001'];
  assert.deepEqual([one.rrs(), sr().demandId, sr().rrNo], [['RR-9001', 'RR-9006'], from, 'RR9006']);
  await one.rr('RR9006');
  assert.deepEqual([one.rrs(), sr().demandId], [['RR-9001', 'RR-9006', 'RR9006'], one.of('RR9006')!.id]);
});

test('B14 平台上个别 SR 的上级写得随手、查不到这条 RR：归到平台给过的那条，号不跟着改，也不当成平台的写法', async () => {
  const odd = line('SR', 'SR-9010', '上级写得随手', 'rr 9001', 'CloudF', '2.3.4.5'), refs = [{ compText: 'CloudF', no: '2.3.4.5' }];
  for (const list of [[...FAR.slice(0, 3), odd], noIds([...FAR.slice(0, 3), odd]), [...FAR, odd]])
    for (const was0 of [false, true]) {
      const one = twins(list), both = list.length > 4, sr = () => one.b.state.srs['SR-9010'];
      await (both ? one.ver('RR-9001', 'RR9001') : one.ver('RR-9001'));
      if (was0) old(one.b.state);
      const { id } = one.of('RR-9001')!, was = one.rrs();
      one.b.save('import.version', { refs }, await one.b.query('versions', { refs }));
      for (const again of [false, true]) {
        // 看板上两条都像的，不替人选
        assert.deepEqual([one.rrs(), sr().demandId, one.ups()], [was, both ? null : id, []]);
        if (!again) await one.refresh();
      }
      const got = JSON.stringify(sr().upGot);
      await one.refresh();
      if (!both) assert.equal(JSON.stringify(sr().upGot), got, '没有变化的，不重写');
      if (!both) assert.equal(one.add('rr 9105').rr, 'RR-9105');
      else assert.notEqual(one.add('rr 9105').rr, 'rr 9105');
    }
});

test('B13 两条都在，其中一条查不到、平台也没说是没有还是看不到：不合并；看得到了各归各的', async () => {
  for (const list of [FAR, noIds(FAR)])
    for (const [a, b] of ORDER)
      for (const dim of [a, b]) {
        const one = twins(list), say = `先 ${a}，查不到 ${dim}`, sr = TWO[b][1];
        await one.ver(a);
        one.link(list, { dim: [dim] });
        await one.ver(b);
        // 有标识的分得清；分不清的先放着
        const sure = dim === a && list === FAR;
        assert.deepEqual([one.rrs(), one.b.state.srs[sr].demandId, one.b.state.srs[sr].rrNo], [sure ? [a, b] : [a], sure ? one.of(b)!.id : null, b], say);
        await one.refresh();
        assert.deepEqual([one.rrs(), one.ups()], [sure ? [a, b] : [a], []], say);
        one.link(list);
        await one.rr(b);
        one.right(undefined, say);
      }
});

test('B12 人填的号平台没有，待核实的 SR 上写着平台的写法：刷新它换那种写法问，SR 归进来，号改过来', async () => {
  const list = [...FAR.slice(0, 3), line('RR', 'RR9200', '第三条', null), line('SR', 'SR-9200', '第三条的 SR', 'RR9200', 'CloudF', '2.3.4.5')];
  const one = twins(list), refs = [{ compText: 'CloudF', no: '2.3.4.5' }];
  await one.ver('RR-9001');
  one.link(list, { hide: ['RR9200'] });
  one.b.save('import.version', { refs }, await one.b.query('versions', { refs }));
  const { id } = one.add('RR-9200');
  one.link(list);
  await one.refresh(one.of('RR-9001')!.id);
  assert.deepEqual([one.rrs(), one.b.state.srs['SR-9200'].demandId], [['RR-9001', 'RR-9200'], null]);
  await one.refresh(id);
  assert.deepEqual([one.asked, one.of('RR9200')?.id, one.b.state.srs['SR-9200'].demandId], [['RR-9200', 'RR9200'], id, id]);
});

test('B11 看板上的号只有文件写过、平台不让看：两种写法都不让看的照旧归到那条；看得到 RR9001 的不改号，提一条由人确认，平台说没有了再自动改', async () => {
  const list = respell(FAR.slice(0, 3)), start = async (hide: string[]) => {
    const one = twins(list, { hide });
    await one.file(noIds(FAR.slice(0, 3)));
    const { id } = one.of('RR-9001')!;
    await one.refresh(id);
    return { ...one, id, now: () => [one.rrs(), one.b.state.srs['SR-9001'].rrNo, ...upState(one)] };
  };
  const both = await start(['RR-9001', 'RR9001']);
  assert.deepEqual([both.of('RR9001')?.id, both.now()], [both.id, [['RR9001'], 'RR9001', 0, []]]);
  for (const how of ['选“是”', '平台答没查到']) {
    const one = await start(['RR-9001']), { b, id } = one;
    assert.deepEqual([one.of('RR-9001')?.id, one.now()], [id, [['RR-9001'], 'RR-9001', 1, []]], how);
    if (how === '选“是”') b.save('import.rr', { rrNo: 'RR9001' }, await b.query('rr', { no: 'RR9001' }), { demandId: id });
    else {
      one.link(list, { dim: ['RR-9001'] });
      await one.refresh();
    }
    assert.deepEqual([one.of('RR9001')?.id, one.now()], [id, [['RR9001'], 'RR9001', 0, [AGREED]]], how);
  }
});

/** 说不准的样子：平台不给标识，RR-9001 排了计划、有人依赖它，现在看不到了。查 RR9001 分不清是不是它。 */
async function unsure(list = noIds(FAR), set: Far = { hide: ['RR-9001'] }) {
  const one = twins(noIds(FAR)), { b } = one;
  await one.ver('RR-9001');
  const { id } = one.of('RR-9001')!, content = Object.values(b.state.contents).find(({ demandId }) => demandId === id)!;
  const plan = [{ trainId: b.state.shifts['ta-3'].trainId, shiftId: 'ta-3', date: null }];
  b.save('content.edit', { contentId: content.id }, undefined, { name: content.name, addTrains: plan });
  b.save('demand.create', {}, undefined, { name: '依赖它的', contents: [{ name: '', targets: plan }] });
  b.save('need.add', { demandId: Object.values(b.state.demands).at(-1)!.id }, undefined, { upKind: 'rr', upId: 'RR-9001' });
  one.link(list, set);
  const tasks = () => Object.values(b.state.tasks).filter(({ arNos }) => arNos.includes('AR-9001')), need = () => Object.values(b.state.needs)[0].upId;
  return { ...one, id, was: JSON.stringify([kept(b.state, id), tasks()]), now: () => JSON.stringify([kept(b.state, id), tasks()]), need, pull: () => b.query('rr', { no: 'RR9001' }) };
}
const NAME = { name: '另一条独立需求' };

test('B13 说不准的由人定：没选不能存；选“否”各是各的，刷新全部不合、不提变化', async () => {
  const one = await unsure(), { b } = one, pull = await one.pull(), { errors, toPick } = b.preview('import.rr', { rrNo: 'RR9001' }, pull);
  assert.deepEqual([toPick?.text, errors.map(({ field, text }) => [field, text])], ['还有 1 项待选择', [['demandId', ASK]]]);
  assert.throws(() => b.save('import.rr', { rrNo: 'RR9001' }, pull), /只差写法/);
  const L = b.rr(pull);
  assert.deepEqual([L.ok, L.demand, L.srs.map(({ no }) => no)], [true, null, ['SR-9002']], 'SR、AR 照常列出来');
  assert.ok(b.save('import.rr', { rrNo: 'RR9001' }, pull, NEW).changes.includes('新增需求“另一条独立需求”（RR9001）'));
  for (const _ of [1, 2]) {
    one.right();
    assert.deepEqual([one.ups(), one.need(), one.now()], [[], 'RR-9001', one.was]);
    await one.refresh();
  }
});

test('B13 说不准的由人定：选“是”就是那一条，号和依赖上的号都改过来，SR 归进来，计划和投入不变', async () => {
  const one = await unsure(), { b } = one, pull = await one.pull();
  const { changes } = b.save('import.rr', { rrNo: 'RR9001', demandId: one.id }, pull);
  const mine = () => Object.values(b.state.srs).map(({ no, rrNo: up, demandId }) => [no, up, demandId]);
  assert.ok(changes.some((text) => text.includes('RR 号改为 RR9001，原登记为 RR-9001')) && !changes.some((text) => text.startsWith('新增需求“')), changes.join());
  assert.deepEqual([one.rrs(), one.of('RR9001')?.id, one.need(), one.now()], [['RR9001'], one.id, 'RR9001', one.was]);
  assert.deepEqual(mine(), [['SR-9001', 'RR9001', one.id], ['SR-9002', 'RR9001', one.id]]);
});

test('B13 说不准、又查不到它自己：选“否”填了名称能登记，刷新后 SR 归过去', async () => {
  // 平台不能看 RR，两个号都是平台写在 SR 上的；或者能看，就是查不到、没权限
  for (const [say, set] of [['不能看 RR', { blind: true }], ['没权限', { hide: ['RR9001'] }], ['查不到', { dim: ['RR9001', 'RR-9001'] }]] as [string, Far][])
    for (const asked of [true, false]) {
      const one = await unsure(noIds(FAR), set), { b } = one;
      await one.ver('RR9001');
      assert.deepEqual([one.rrs(), b.state.srs['SR-9002'].demandId], [['RR-9001'], null], say);
      // 没先查就登记的，也要认
      const pull = asked ? await one.pull() : undefined, errors = (more: object) => within(b.ctx(), () => (
        act.preview('import.rr', { ...act.form('import.rr', { rrNo: 'RR9001', pullId: pull?.id }).vals, ...more }).errors.map(({ field }) => field)
      ));
      assert.deepEqual([errors(NAME), errors({ demandId: one.id }), errors(NEW)], [['demandId'], [], [asked ? 'name' : 'rrNo']], say);
      b.save('import.rr', { rrNo: 'RR9001' }, pull, { ...NEW, ...NAME });
      await one.refresh();
      // SR 归过去了；放进哪项内容照旧由 SE 选
      const home = Object.values(b.state.srs).map(({ no, demandId }) => [no, b.state.demands[demandId!]?.rr]);
      assert.deepEqual([one.rrs(), home], [['RR-9001', 'RR9001'], [['SR-9001', 'RR-9001'], ['SR-9002', 'RR9001']]], say);
      assert.deepEqual([one.ups(), one.need(), one.now()], [[], 'RR-9001', one.was], say);
    }
});

test('B13 平台只换了写法，查不到它自己，原来的 SR 也看不到：选“是”改号，刷新全部以后新的 SR 归过去，还是一条，计划和投入不变', async () => {
  const list = respell(noIds(FAR).filter(({ no }) => no !== 'RR9001')), deny = ['SR-9001', 'AR-9001'];
  for (const [say, set] of [['不能看 RR', { blind: true }], ['没权限', { hide: ['RR9001'] }], ['查不到', { dim: ['RR9001', 'RR-9001'] }]] as [string, Far][])
    for (const asked of [true, false]) {
      const one = await unsure(list, { ...set, deny }), { b } = one;
      await one.ver('RR9001');
      assert.deepEqual([one.rrs(), b.state.srs['SR-9002'].demandId], [['RR-9001'], null], say);
      const { title, changes } = b.save('import.rr', { rrNo: 'RR9001', demandId: one.id }, asked ? await one.pull() : undefined);
      assert.deepEqual([title, changes.filter((text) => /RR 号|后续/.test(text))], ['已更新 RR 号：消息同步（RR9001）', ['“消息同步”的 RR 号改为 RR9001，原登记为 RR-9001', '后续刷新时再获取 SR、AR']], say);
      for (const _ of [1, 2]) {
        assert.deepEqual([one.rrs(), one.of('RR9001')?.id, one.need(), one.now(), one.ups()], [['RR9001'], one.id, 'RR9001', one.was, []], say);
        await one.refresh();
        assert.deepEqual(Object.values(b.state.srs).map(({ no, rrNo: up, demandId }) => [no, up, demandId]), [['SR-9001', 'RR9001', one.id], ['SR-9002', 'RR9001', one.id]], say);
      }
    }
});

test('B13 关联 RR 说不准：没勾“不是同一需求”拦下，勾了能关联', async () => {
  const one = await unsure(), { b } = one;
  b.save('demand.create', {}, undefined, NAME);
  const { id } = Object.values(b.state.demands).at(-1)!, pull = await b.query('rr', { no: 'RR9001', demandId: id }), given = { demandId: id, rrNo: 'RR9001' };
  const { errors, toPick } = b.preview('demand.bindRR', given, pull);
  assert.deepEqual([toPick?.text, errors.map(({ field, text }) => [field, text])], ['还有 1 项待选择', [['isNew', '请先确认 RR9001 与“消息同步”的 RR-9001 不是同一需求']]]);
  b.save('demand.bindRR', given, pull, NEW);
  one.right();
  assert.deepEqual([one.of('RR9001')?.id, one.now()], [id, one.was]);
});

test('B13 上级待核实那一行写明和哪条分不清，给“引入”；分得清的照旧', async () => {
  const one = await unsure(noIds(FAR), { hide: ['RR-9001', 'RR9001'] }), { b } = one;
  await one.ver('RR9001');
  const row = () => within(b.ctx(), () => Q.orphans()).map(({ no, text, act: go }) => [no, text, go?.type, go?.payload]);
  assert.deepEqual(row(), [['SR-9002', 'SR-9002：上级 RR9001 与“消息同步”的 RR-9001 只差写法，待确认是否为同一需求', 'import.rr', { rrNo: 'RR9001' }]]);
  b.state.srs['SR-9002'].rrNo = b.state.srs['SR-9002'].upGot!.no = 'RR9009';
  assert.match(String(row()[0][1]), /无权查看上级 RR9009/);
});

test('B13 带着号打开抽屉、还没查的，照填的留着去查，不先改成看板上那条的号', async () => {
  const one = await unsure(), { b } = one;
  b.save('demand.create', {}, undefined, NAME);
  const { id } = Object.values(b.state.demands).at(-1)!;
  for (const [type, given] of [['import.rr', {}], ['demand.bindRR', { demandId: id }]] as const) {
    const { rrNo: no } = within(b.ctx(), () => act.form(type, { ...given, rrNo: 'RR9001' }).vals) as { rrNo: string };
    const pull = await b.query('rr', { ...given, no });
    assert.deepEqual([no, pull.args.no, b.rr(pull).srs.map((sr) => sr.no)], ['RR9001', 'RR9001', ['SR-9002']], type);
  }
});

test('B13 看板上几条都分不清：说有几条，每条都能选', async () => {
  const one = await unsure(), { b } = one;
  b.save('demand.create', {}, undefined, { name: '第三条', rr: null });
  const third = Object.values(b.state.demands).at(-1)!;
  third.rr = 'RR_9001';
  b.state.refresh.rrs = { ...b.state.refresh.rrs, RR_9001: { from: b.ctx().platform!.key! } };
  one.link(noIds(FAR), { hide: ['RR-9001', 'RR_9001'] });
  const pull = await one.pull(), { errors } = b.preview('import.rr', { rrNo: 'RR9001' }, pull);
  assert.deepEqual(errors.map(({ text }) => text), ['看板中有 2 条需求的 RR 号与 RR9001 只差写法，请确认是否为同一需求']);
  b.save('import.rr', { rrNo: 'RR9001', demandId: one.id }, pull);
  assert.deepEqual([one.rrs().sort(), one.of('RR9001')?.id], [['RR9001', 'RR_9001'], one.id]);
});

/** 人手填的 RR-9001：排了计划、有人依赖它，还没从平台取过。 */
function typed(list: Paper[], set?: Far) {
  const one = twins(list, set), { b } = one, contents = [{ name: '', targets: [{ trainId: b.state.shifts['ta-3'].trainId, shiftId: 'ta-3' }] }];
  b.save('demand.create', {}, undefined, { name: '消息同步', rr: 'RR-9001', contents });
  const { id } = one.of('RR-9001')!, need = () => Object.values(b.state.needs)[0].upId, home = (no: string) => b.state.srs[no] && (b.state.srs[no].demandId ?? null);
  b.save('demand.create', {}, undefined, { name: '依赖它的', contents });
  b.save('need.add', { demandId: Object.values(b.state.demands).at(-1)!.id }, undefined, { upKind: 'rr', upId: 'RR-9001' });
  const was = JSON.stringify(kept(b.state, id));
  /** 手填的这条没被动过 */
  const still = (say: string) => assert.deepEqual([one.of('RR-9001')?.id, need(), JSON.stringify(kept(b.state, id))], [id, 'RR-9001', was], say);
  return { ...one, id, need, home, still };
}
const REST = [line('RR', 'RR-9007', '不相干的', null), line('SR', 'SR-9107', '不相干的 SR', 'RR-9007', 'CloudF', '2.3.4.5')];

test('B11 手填 RR-9001，平台上两条都在：按版本、按 RR 引入 RR9001，各是各的，手填的号和依赖不变', async () => {
  for (const [kind, list] of [['给标识', FAR], ['不给标识', noIds(FAR)]] as const)
    for (const way of ['ver', 'rr'] as const) {
      const one = typed(list), say = `${way}，${kind}`;
      await one[way]('RR9001');
      one.still(say);
      assert.deepEqual([one.rrs(), one.home('SR-9002')], [['RR-9001', 'RR9001'], one.of('RR9001')!.id], say);
      await one[way]('RR-9001');
      one.right(undefined, say);
      assert.deepEqual([one.of('RR-9001')!.id, one.need()], [one.id, 'RR-9001'], say);
    }
});

test('Q-5 手填 RR-9001，有个 SR 的上级写成 rr 9001：SR 归进来，手填的号不改成随手写的', async () => {
  for (const papers of [FAR.slice(0, 3), FAR.slice(1, 3)]) {      // 平台有 RR-9001、没有它
    const one = typed(noIds(papers).map((paper) => (paper.type === 'SR' ? { ...paper, parent: 'rr 9001' } : paper)));
    await one.ver('RR-9001');
    one.still('按版本引入');
    await one.refresh();
    one.still('刷新全部');
    assert.deepEqual([one.home('SR-9001'), one.b.state.srs['SR-9001'].rrNo, one.ups()], [one.id, 'RR-9001', []]);
  }
});

test('B13 手填的 RR-9001 无权看、没连上：引入 RR9001、刷新都不合并，请人确认', async () => {
  for (const why of ['denied', 'offline'] as const) {
    const one = typed(noIds([...FAR, ...REST])), { b } = one, far = flat(noIds([...FAR, ...REST]));
    b.swap({ ...far, getRR: (query, call) => (query.no === 'RR-9001' ? { status: why } : far.getRR!(query, call)) });
    const pull = await b.query('rr', { no: 'RR9001' }), shown = within(b.ctx(), () => act.form('import.rr', { rrNo: 'RR9001', pullId: pull.id }).opts) as { near: { id: string }[]; nearWhy: string };
    assert.deepEqual([shown.near.map(({ id }) => id), shown.nearWhy], [[one.id], why === 'denied' ? '当前账号无权查看 RR-9001' : '暂时无法连接 DevOps，请稍后再查'], why);
    assert.deepEqual(b.preview('import.rr', { rrNo: 'RR9001' }, pull).errors.map(({ text }) => text), [ASK], why);
    await one.ver('RR9001');
    one.still(why);
    assert.equal(one.home('SR-9002'), null, why);
    // 刷新时直接拿这个号去问，也是一样
    for (const id of [one.id, undefined]) {
      if (why === 'denied' || !id) await one.refresh(id);
      one.still(`${why} 刷新`);
      assert.equal(one.home('SR-9002'), null, `${why} 刷新`);
    }
  }
});

test('B13 上级待核实的 SR，遇上不相干的文件核对、单条刷新、版本引入：不归到手填的那条，也不改号', async () => {
  const all = noIds([...FAR, ...REST]);
  for (const how of ['文件核对', '单条刷新', '版本引入']) {
    const one = twins(all, { hide: ['RR9001'] }), { b } = one, refs = [{ compText: 'CloudF', no: '2.3.4.5' }], bring = () => b.bring('import.version', 'versions', { refs });
    await bring();
    await one.ver('RR9001');
    one.link(all);
    const mine = one.add('RR-9001');
    if (how === '文件核对') b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(REST.slice(1), 'refresh'));
    else if (how === '单条刷新') await one.refresh(one.of('RR-9007')!.id);
    else await bring();
    assert.deepEqual([one.of('RR-9001')?.id, b.state.srs['SR-9002'].demandId], [mine.id, null], how);
    // 取到它自己，就分得清了
    await one.rr('RR9001');
    assert.deepEqual([one.of('RR-9001')?.id, b.state.srs['SR-9002'].demandId], [mine.id, one.of('RR9001')!.id], how);
  }
});

test('B13 三条只差写法，其中一条已经分清：只列还分不清的，写明为什么分不清', async () => {
  const third = [line('RR', 'RR_9001', '第三条', null), line('SR', 'SR-9103', '第三条的 SR', 'RR_9001', 'CloudF', '2.3.4.5')], list = noIds([...FAR, ...third]);
  const one = twins(list), { b } = one;
  await one.rr('RR-9001');
  await one.rr('RR_9001');
  for (const [set, why] of [[{ hide: ['RR-9001'] }, '当前账号无权查看 RR-9001'], [{ dim: ['RR-9001'] }, 'DevOps 中未查到 RR-9001']] as [Far, string][]) {
    one.link(list, set);
    const pull = await b.query('rr', { no: 'RR9001' }), { near, nearWhy } = within(b.ctx(), () => act.form('import.rr', { rrNo: 'RR9001', pullId: pull.id }).opts) as { near: { rr: string }[]; nearWhy: string };
    assert.deepEqual([near.map(({ rr }) => rr), nearWhy], [['RR-9001'], why]);
  }
});

test('B13 两个人先后查、先后保存：查的时候看板上还没有那条，请重新查询；重查就分得清', async () => {
  const one = twins(noIds(FAR)), { b } = one, early = await b.query('rr', { no: 'RR9001' });
  await one.rr('RR-9001');
  const opts = (pull: PullWire) => within(b.ctx(), () => act.form('import.rr', { rrNo: 'RR9001', pullId: pull.id }).opts) as { near: object[]; nearWhy: string };
  assert.deepEqual([opts(early).near.length, opts(early).nearWhy], [1, '看板已更新，请重新查询']);
  const again = opts(await b.query('rr', { no: 'RR9001' }));
  assert.deepEqual([again.near, again.nearWhy], [[], '']);
});

test('B13 要引入的号无权看，看板上有平台给过的 RR-9001：拦下问人，不说成已关联', async () => {
  const one = await unsure(noIds(FAR), { hide: ['RR9001'] }), { b } = one, pull = await one.pull();
  assert.deepEqual(b.preview('import.rr', { rrNo: 'RR9001' }, pull).errors.map(({ text }) => text), [ASK]);
  one.link(noIds(FAR).filter(({ no }) => !/900[12]$/.test(no) || no === 'RR-9001'), { hide: ['RR9001'] });
  const { errors } = b.preview('import.rr', { rrNo: 'RR9001' }, await one.pull());
  assert.deepEqual(errors.map(({ text }) => text), [ASK], '下面什么都没查到的也是');
});

test('B11 两个 SR 一个改到 RR9001、一个改到别处：不算换了写法，原需求的号不变', async () => {
  const more = ['SR-9011', 'AR-9011'].map((no, at) => ({ ...FAR[at + 1], no, ...(at ? { parent: 'SR-9011' } : {}) })), list = noIds([...FAR.slice(0, 3), ...more]);
  const one = twins(list);
  await one.ver('RR-9001');
  const { id } = one.of('RR-9001')!, to: Record<string, string> = { 'SR-9001': 'RR9001', 'SR-9011': 'RR-9777' };
  one.link(list.filter(({ type }) => type !== 'RR').map((paper) => (to[paper.no] ? { ...paper, parent: to[paper.no] } : paper)));
  await one.refresh();
  assert.deepEqual([one.rrs(), one.of('RR-9001')?.id, one.ups().map(({ to: up }) => up).sort()], [['RR-9001'], id, ['RR-9777', 'RR9001']]);
});

test('B13 RR-9001 无权看，SR 都挂到看得到的 RR9001：提“上级已变更”，写明可能只是改了写法，处理方式不预选；写法不同的照旧', async () => {
  const one = await unsure(noIds(FAR).map((paper) => (paper.no === 'SR-9001' ? { ...paper, parent: 'RR9001' } : paper))), { b } = one;
  // 按 RR 引入的也一样，不悄悄改号
  assert.deepEqual(b.preview('import.rr', { rrNo: 'RR9001' }, await one.pull()).errors.map(({ text }) => text), [ASK]);
  await one.refresh();
  const [diff] = one.ups(), form = () => within(b.ctx(), () => act.form('diff.handle', { diffId: diff.id })), hint = '两个号只差写法，也可能是 DevOps 改了写法。如为同一需求，请用“按 RR 引入”查询 RR9001 并确认';
  assert.deepEqual([one.rrs(), diff.from, diff.to, form().vals.how, form().now.includes(hint)], [['RR-9001'], 'RR-9001', 'RR9001', null, true]);
  assert.deepEqual(b.preview('diff.handle', { diffId: diff.id }).errors.map(({ field, text }) => [field, text]), [['how', '请选择处理方式']]);
  Object.assign(diff, { to: 'RR-9777' });
  assert.deepEqual([form().vals.how, form().now.includes(hint)], ['按新的', false]);
});

test('B13 按版本引入有分不清的：右边只说几个，列表里逐条写', async () => {
  const one = await unsure(noIds(FAR), { hide: ['RR-9001', 'RR9001'] }), { b } = one, refs = [REF.RR9001], pull = await b.query('versions', { refs });
  const { warnings } = b.preview('import.version', { refs }, pull);
  assert.ok(warnings.includes('1 个 SR 的上级待确认') && !warnings.some((text) => text.includes('只差写法')), warnings.join());
  assert.match(b.versions(pull).orphans[0].text, /只差写法/);
});

test('Q-5 引入页、关联 RR 带号打开抽屉：看板上的号都是另一种写法，也照填的去查，引入的是填的那条', async () => {
  const like = [line('RR', 'RR-8000', '早就有的', null), line('SR', 'SR-8000', '早就有的 SR', 'RR-8000', 'CloudF', '2.3.4.5')], list = noIds([...FAR, ...like]);
  for (const [example, no] of [[undefined, 'RR9001'], ['RR9009', 'RR-9001']] as [string | undefined, Twin][])
    for (const type of ['import.rr', 'demand.bindRR']) {
      const one = twins(list, { example }), { b } = one;
      await b.bring('import.version', 'versions', { refs: [{ compText: 'CloudF', no: '2.3.4.5' }] });
      const demandId = type === 'demand.bindRR' ? one.add('').id : undefined;
      const { rrNo } = within(b.ctx(), () => act.form(type, { demandId, rrNo: no }).vals) as { rrNo: string };
      b.save(type, { demandId, rrNo }, await b.query('rr', { no: rrNo, demandId }), demandId ? {} : NEW);
      assert.deepEqual([rrNo, one.rrs().sort(), b.state.srs[TWO[no][1]]?.demandId], [no, ['RR-8000', no].sort(), one.of(no)!.id], `${type} ${no}`);
    }
});

test('B13 查不到它自己、又和看板上的分不清：黄条请人先确认是不是同一需求；没有分不清的照旧请登记', async () => {
  const one = await unsure(noIds(FAR), { hide: ['RR-9001', 'RR9001'] }), reason = async () => one.b.rr(await one.pull()).reason;
  assert.equal(await reason(), '当前账号无权查看 RR9001 本身，但已取得其下级 1 个 SR。请先确认是否为同一需求');
  one.of('RR-9001')!.rr = 'RR-9009';
  assert.equal(await reason(), '当前账号无权查看 RR9001 本身，但已取得其下级 1 个 SR。请先登记 RR 号并填写需求名称，刷新后可引入这些 SR');
});

test('Q-5 提需求手填的号和看板上那条只差写法：拦下时写明怎么查另一条，照着走能引入；写法一样的照旧', async () => {
  const one = twins(FAR), { b } = one;
  await one.ver('RR9001');
  const said = (rr: string) => within(b.ctx(), () => act.preview('demand.create', { ...act.form('demand.create', {}).vals, name: '消息同步', rr })).errors.map(({ text }) => text);
  const had = 'RR9001 已关联“另一条独立需求”，请在该需求中添加交付内容';
  assert.deepEqual([said('RR9001'), said(' RR9001 ')], [[had], [had]]);
  assert.deepEqual(said('RR-9001'), [`${had}。填的 RR-9001 与它只差写法，如为另一需求，请用“按 RR 引入”查询`]);
  await one.rr('RR-9001');
  one.right();
});

/** “上级已变更”：还没处理的有几条，收掉的写的是什么 */
const upState = (one: ReturnType<typeof twins>) => {
  const open = one.ups().filter(({ over }) => !over);
  return [open.length, one.ups().filter(({ over }) => over).map(({ status, how }) => [status, diffHow(how)])];
};
const AGREED = ['已处理', 'DevOps 中的上级已与看板一致'];

test('B13 RR-9001 没连上（RR9001 看得到，或者也没连上），或者它无权看、RR9001 没连上，SR 都挂到 RR9001：刷新全部、单条刷新、按 RR、按版本都不改号；恢复以后两条都在的仍是两条，只改了写法的自动改号', async () => {
  const both = noIds(FAR).map((paper) => (paper.no === 'SR-9001' ? { ...paper, parent: 'RR9001' } : paper)), respelt = both.filter(({ no }) => no !== 'RR-9001');
  for (const [what, list] of [['两条都在', both], ['只改了写法', respelt]] as const)
    for (const [off, way] of ([{ 'RR-9001': 'offline' }, { 'RR-9001': 'offline', RR9001: 'offline' }, { 'RR-9001': 'denied', RR9001: 'offline' }] as Record<string, 'denied' | 'offline'>[])
      .flatMap((nos) => ['刷新全部', '单条刷新', '按 RR', '按版本'].map((one) => [nos, one] as const))) {
      const one = await unsure(list, {}), { b, id } = one, far = flat(list), say = `${what}，${JSON.stringify(off)}，${way}`;
      b.swap({ ...far, getRR: (query, call) => (off[query.no] ? { status: off[query.no] } : far.getRR!(query, call)) });
      if (way === '按 RR') assert.deepEqual(b.preview('import.rr', { rrNo: 'RR9001' }, await one.pull()).errors.map(({ text }) => text), [ASK], say);
      else if (way === '按版本') await one.ver('RR-9001', 'RR9001');
      else await one.refresh(way === '单条刷新' ? id : undefined);
      assert.deepEqual([one.rrs(), one.of('RR-9001')?.id, one.need(), b.state.srs['SR-9002']?.demandId ?? null], [['RR-9001'], id, 'RR-9001', null], say);
      assert.deepEqual(upState(one), [way.includes('刷新') ? 1 : 0, []], say);

      one.link(list);
      await one.refresh();
      if (list === both) {
        await one.rr('RR9001');
        assert.deepEqual([one.rrs().sort(), one.of('RR-9001')?.id, one.need(), one.now()], [['RR-9001', 'RR9001'], id, 'RR-9001', one.was], say);
        assert.deepEqual([b.state.srs['SR-9001'].demandId, b.state.srs['SR-9002'].demandId, upState(one)], [id, one.of('RR9001')!.id, [1, []]], say);
      } else {
        assert.deepEqual([one.rrs(), one.of('RR9001')?.id, one.need(), one.now()], [['RR9001'], id, 'RR9001', one.was], say);
        assert.deepEqual(['SR-9001', 'SR-9002'].map((no) => [b.state.srs[no].rrNo, b.state.srs[no].demandId]), [['RR9001', id], ['RR9001', id]], say);
        assert.deepEqual(upState(one), [0, way.includes('刷新') ? [AGREED] : []], say);
      }
    }
});

test('B11 平台把 SR 的上级改挂，又改回来：原来提的那条收掉，写明原因；再改挂，重新提一条', async () => {
  const list = [...FAR.slice(0, 3), line('RR', 'RR-9777', '另一条', null)], away = list.map((paper) => (paper.no === 'SR-9001' ? { ...paper, parent: 'RR-9777' } : paper));
  const one = twins(list);
  await one.ver('RR-9001');
  for (const [now, open, done] of [[away, 1, []], [list, 0, [AGREED]], [away, 1, [AGREED]]] as const) {
    one.link([...now]);
    // 再刷新一遍，不重复提，也不重复收
    for (const _ of [1, 2]) {
      await one.refresh();
      assert.deepEqual([...upState(one), one.b.state.srs['SR-9001'].rrNo], [open, done, 'RR-9001']);
    }
  }
});

test('B13 提了“上级已变更”，再按 RR 引入 RR9001：选“是”，那条马上收掉，写明原因；选“否”的还留着', async () => {
  const list = noIds(FAR).map((paper) => (paper.no === 'SR-9001' ? { ...paper, parent: 'RR9001' } : paper));
  for (const yes of [true, false]) {
    const one = await unsure(list), { b, id } = one;
    await one.refresh();
    assert.deepEqual(upState(one), [1, []]);
    b.save('import.rr', { rrNo: 'RR9001' }, await one.pull(), yes ? { demandId: id } : NEW);
    assert.deepEqual(upState(one), yes ? [0, [AGREED]] : [1, []], `选${yes ? '是' : '否'}`);
    assert.deepEqual([one.rrs().sort(), one.of(yes ? 'RR9001' : 'RR-9001')?.id, one.now()], [yes ? ['RR9001'] : ['RR-9001', 'RR9001'], id, one.was]);
    // 再刷新，不又提一条，也不收错
    await one.refresh();
    assert.deepEqual(upState(one), yes ? [0, [AGREED]] : [1, []], '再刷新');
  }
});

test('B13 按 RR 引入 RR9001 时没连上：写明没连上，请人确认，不说成已关联，不改数据；连上以后再查，两条都在的是两条', async () => {
  const list = noIds(FAR), far = flat(list);
  for (const from of ['平台给过', '人填的'])
    for (const off of [['RR-9001', 'RR9001'], ['RR9001']]) {
      const one = from === '人填的' ? typed(list) : await unsure(list, {}), { b, id } = one, say = `${from}，${off}没连上`;
      b.swap({
        ...far,
        getRR: (query, call) => (off.includes(query.no) ? { status: 'offline' } : far.getRR!(query, call)),
        listSR: (query, call) => (off.includes(query.rr) ? { status: 'offline' } : far.listSR!(query, call))
      });
      const was = JSON.stringify(b.state), pull = await one.b.query('rr', { no: 'RR9001' });
      const { near, nearWhy } = within(b.ctx(), () => act.form('import.rr', { rrNo: 'RR9001', pullId: pull.id }).opts) as { near: { id: string }[]; nearWhy: string };
      assert.deepEqual([near.map((demand) => demand.id), nearWhy], [[id], '暂时无法连接 DevOps，请稍后再查'], say);
      assert.deepEqual(b.preview('import.rr', { rrNo: 'RR9001' }, pull).errors.map(({ text }) => text), [ASK], say);
      assert.throws(() => b.save('import.rr', { rrNo: 'RR9001' }, pull), /只差写法/, say);
      assert.equal(JSON.stringify(b.state), was, say);

      one.link(list);
      await one.rr('RR9001');
      assert.deepEqual([one.rrs().sort(), one.of('RR-9001')?.id, one.need(), b.state.srs['SR-9002'].demandId], [['RR-9001', 'RR9001'], id, 'RR-9001', one.of('RR9001')!.id], say);
    }
});

/** RR-9001 和它的 SR 都看不到，RR9001 看得到：先按版本引入 RR9001，再刷新全部两次，都不合并 */
async function apart(one: ReturnType<typeof twins>, id: string, list: Paper[], why: 'denied' | 'offline', say: string) {
  one.link(list, { say: { 'RR-9001': why }, deny: ['SR-9001', 'AR-9001'] });
  await one.ver('RR9001');
  for (const step of ['按版本引入', '刷新全部', '再刷新']) {
    if (step !== '按版本引入') await one.refresh();
    const { no, rrNo: up, demandId } = one.b.state.srs['SR-9002'];
    assert.deepEqual([one.rrs(), one.of('RR-9001')?.id, [no, up, demandId]], [['RR-9001'], id, ['SR-9002', 'RR9001', null]], `${say}，${why}，${step}`);
    assert.deepEqual(within(one.b.ctx(), () => Q.orphans()).map((row) => row.no), ['SR-9002'], '还在上级待核实');
  }
}

test('B13 从文件引入 RR-9001，平台上它和它的 SR 无权看、没连上：刷新全部不合并，SR-9002 留在上级待核实', async () => {
  const list = noIds(FAR);
  for (const why of ['denied', 'offline'] as const) {
    const one = twins(list);
    await one.file(list.slice(0, 3));
    await apart(one, one.of('RR-9001')!.id, list, why, '从文件引入');
  }
});

test('B13 手填 RR-9001，把没写上级的 SR 人工归进来，它无权看、没连上：刷新全部不合并，SR-9002 留在上级待核实', async () => {
  const bare = line('SR', 'SR-9108', '没写上级的 SR', null, 'CloudF', '2.3.4.5');
  for (const [kind, twin] of [['给标识', FAR], ['不给标识', noIds(FAR)]] as const)
    for (const why of ['denied', 'offline'] as const) {
      const list = [...twin, bare], one = typed(list), { b, id } = one;
      await b.bring('import.version', 'versions', { refs: [{ compText: 'CloudF', no: '2.3.4.5' }] });
      b.save('up.bind', { nos: ['SR-9108'] }, undefined, { demandId: id });
      await apart(one, id, list, why, `手填，${kind}`);
      assert.deepEqual([one.home('SR-9108'), one.need()], [id, 'RR-9001']);
    }
});

test('B11 平台提的“上级已变更”，用上级没变的旧文件核对：待处理、稍后的都还在；平台自己改回来的才收掉', async () => {
  const list = [...FAR.slice(0, 3), line('RR', 'RR-9777', '另一条', null)], away = list.map((paper) => (paper.no === 'SR-9001' ? { ...paper, parent: 'RR-9777' } : paper));
  for (const later of [false, true]) {
    const one = twins(list), { b } = one, state = () => one.ups().map(({ status, over, to }) => [status, !!over, to]);
    await one.ver('RR-9001');
    one.link(away);
    await one.refresh();
    if (later) b.save('diff.handle', { diffId: one.ups()[0].id }, undefined, { how: '稍后' });
    const was = state();
    assert.deepEqual(was, [[later ? '稍后' : '等处理', false, 'RR-9777']]);
    b.save('source.refresh', { scope: 'file', id: '单据.json' }, await b.file(noIds(FAR.slice(0, 3)), 'refresh'));
    assert.deepEqual(state(), was, '旧文件核对');
    one.link(list);
    await one.refresh();
    assert.deepEqual(upState(one), [0, [AGREED]], '平台改回来');
  }
});

test('B13 选“是”时，平台没给过填的那个号，或者只有文件写过：留看板原来的号，恢复以后刷新一次就取到；平台写过的照旧改号', async () => {
  const list = noIds(FAR.slice(0, 3)), near = (b: ReturnType<typeof twins>['b'], no: string, pull: PullWire) => (
    within(b.ctx(), () => act.form('import.rr', { rrNo: no, pullId: pull.id }).opts) as { near: { id: string; to: string }[] }
  ).near.map(({ id, to }) => [id, to]);
  for (const no of ['RR9001', 'RR_9001', 'rr 9001'])
    for (const why of ['offline', 'denied'] as const) {
      const one = typed(list, { say: { [no]: why } }), { b, id } = one, pull = await b.query('rr', { no }), say = `${no} ${why}`;
      assert.deepEqual(near(b, no, pull), [[id, 'RR-9001']], say);
      const { title, changes } = b.save('import.rr', { rrNo: no }, pull, { demandId: id });
      one.still(say);
      assert.deepEqual([one.rrs(), title.includes(no), changes.includes('RR 号保持 RR-9001，待 DevOps 核实')], [['RR-9001'], false, true], `${say} ${title} ${changes.join()}`);
      one.link(list);
      await one.refresh();
      assert.deepEqual([one.home('SR-9001'), one.rrs()], [id, ['RR-9001']], say);
    }
  // 先从文件引入上级写着 RR9001 的 SR，留在待核实，再手填 RR-9001
  const docs = noIds(FAR.slice(4)), all = [...list, ...docs.map((paper) => (paper.type === 'SR' ? { ...paper, parent: 'RR-9001' } : paper))];
  const held = twins(all, { say: { RR9001: 'offline' } });
  await held.file(docs);
  const { id: mine } = held.add('RR-9001'), asked = await held.b.query('rr', { no: 'RR9001' });
  assert.deepEqual([held.b.state.srs['SR-9002'].rrNo, near(held.b, 'RR9001', asked)], ['RR9001', [[mine, 'RR-9001']]]);
  held.b.save('import.rr', { rrNo: 'RR9001' }, asked, { demandId: mine });
  assert.deepEqual([held.rrs(), held.of('RR-9001')?.id], [['RR-9001'], mine]);
  held.link(all);
  await held.refresh();
  assert.deepEqual([held.rrs(), ['SR-9001', 'SR-9002'].map((no) => held.b.state.srs[no].demandId)], [['RR-9001'], [mine, mine]]);

  const one = typed(noIds(FAR), { hide: ['RR-9001', 'RR9001'] }), { b, id } = one;
  await one.ver('RR9001');
  const pull = await b.query('rr', { no: 'RR9001' });
  assert.deepEqual([one.home('SR-9002'), near(b, 'RR9001', pull)], [null, [[id, 'RR9001']]]);
  b.save('import.rr', { rrNo: 'RR9001' }, pull, { demandId: id });
  assert.deepEqual([one.rrs(), one.need()], [['RR9001'], 'RR9001']);
  await one.refresh();
  assert.deepEqual([one.rrs(), one.home('SR-9002')], [['RR9001'], id]);
});

test('B13 RR-9001 的 SR 改写成 RR9001：不问人就合并的只有约定的两种；真有两条的恢复以后还是两条，只换了写法的自动改好', async () => {
  const two = ['SR-9001', 'SR-9011'], more = ['SR-9011', 'AR-9011'].map((no, at) => ({ ...FAR[at + 1], no, ...(at ? { parent: 'SR-9011' } : {}) })), all = noIds([...FAR, ...more]);
  const put = (nos: string[], parent: string | null) => all.map((paper): Paper => (nos.includes(paper.no) ? { ...paper, parent } : paper));
  const SAY = { 看得到: undefined, 没查到: 'unknown', 无权看: 'denied', 没连上: 'offline' } as const, says = Object.keys(SAY) as (keyof typeof SAY)[];
  for (const from of ['平台给过', '手填', '文件带来'])
    for (const [what, nos] of [['真有两条', two], ['真有两条，只改挂一个', two.slice(0, 1)], ['只换了写法', two]] as const)
      for (const old of says.slice(1))
        for (const fresh of nos.length === 2 ? says : ['看得到', '无权看'] as const) {   // 只改挂一个的，和新号怎么答无关，走两种
          const one = twins(put(two, from === '平台给过' ? 'RR-9001' : null)), { b } = one, say = `${what}，RR-9001 ${from}、${old}，RR9001 ${fresh}`;
          if (from === '手填') one.add('RR-9001');
          if (from === '文件带来') await one.file(all.filter(({ no }) => /^(RR-9001|[SA]R-90[01]1)$/.test(no)));
          else await b.bring('import.version', 'versions', { refs: [REF['RR-9001']] });
          const { id } = one.of('RR-9001')!, refresh = () => b.bring('source.refresh', 'refresh', { scope: 'all' });
          if (from === '手填') b.save('up.bind', { nos: two }, undefined, { demandId: id });
          const now = put([...nos], 'RR9001').map((paper) => (paper.no === 'SR-9011' && nos.length === 1 ? { ...paper, parent: 'RR-9001' } : paper)).filter(({ no }) => what !== '只换了写法' || no !== 'RR-9001');
          one.link(now, { say: { 'RR-9001': SAY[old], RR9001: SAY[fresh] } });
          await refresh();
          // 平台还有 SR 写着 RR-9001 的，它就还在
          const merge = nos.length === 2 && (old === '没查到' || (old === '无权看' && fresh === '无权看'));
          assert.deepEqual(
            [one.rrs(), one.of(merge ? 'RR9001' : 'RR-9001')?.id, upState(one)[0]], [[merge ? 'RR9001' : 'RR-9001'], id, merge ? 0 : nos.length], say
          );
          if (!merge) assert.equal(b.state.srs['SR-9002']?.demandId ?? null, null, say);
          if (merge && what !== '只换了写法') continue;             // 约定的取舍，拆不回来

          one.link(now);
          await refresh();
          if (what === '只换了写法') {
            assert.deepEqual([one.rrs(), one.of('RR9001')?.id, upState(one)[0]], [['RR9001'], id, 0], `${say}，恢复以后`);
            continue;
          }
          await b.bring('import.rr', 'rr', { no: 'RR9001' }, NEW);
          assert.deepEqual(
            [one.rrs().sort(), one.of('RR-9001')?.id, two.map((no) => b.state.srs[no].demandId), b.state.srs['SR-9002'].demandId],
            [['RR-9001', 'RR9001'], id, [id, id], one.of('RR9001')!.id], `${say}，恢复以后`
          );
        }
});

/** 平台上把这几张 SR 挂到哪个号下 */
const under = (ups: Record<string, string>) => noIds(FAR).map((paper): Paper => (ups[paper.no] ? { ...paper, parent: ups[paper.no] } : paper));
/** RR9001 下新增的一张 */
const added = noIds(FAR.slice(1, 3)).map((paper): Paper => ({ ...paper, no: paper.no.replace('9001', '9010'), parent: paper.type === 'SR' ? 'RR9001' : 'SR-9010' }));
/** 开头只有 RR-9001，SR-9001（CloudE）、SR-9002（IOSForA）都在它下面 */
const first = under({ 'SR-9002': 'RR-9001' }).filter(({ no }) => no !== 'RR9001'), cloud = { refs: [REF['RR-9001']] }, both = { refs: Object.values(REF) };

test('B13 RR-9001 下面两张 SR，只带回来改挂的那张：不算换了写法，号、SR、依赖都不动；恢复以后各归各的。真只换了写法的，全带回来才自动改', async () => {
  const start = async () => {
    const one = typed(first), { b, id, need } = one;
    await b.bring('import.version', 'versions', both);
    /** 需求的号、两张 SR 归谁、写着哪个号、依赖指着哪个号 */
    const now = () => [one.of('RR-9001')?.id ?? one.of('RR9001')?.id, one.rrs(), ...['SR-9001', 'SR-9002'].flatMap((no) => [b.state.srs[no].demandId, b.state.srs[no].rrNo]), need()];
    const all = (no: string) => [id, [no], id, no, id, no, no];
    assert.deepEqual(now(), all('RR-9001'));
    return { ...one, now, all, open: () => one.ups().filter(({ over }) => !over).map(({ no }) => no), refresh: () => b.bring('source.refresh', 'refresh', { scope: 'all' }) };
  };
  const WHY: [string, Far][] = [['旧号没查到', { dim: ['RR-9001'] }], ['两个号都无权看', { hide: ['RR-9001', 'RR9001'] }]];
  const moved = [...under({ 'SR-9001': 'RR9001', 'SR-9002': 'RR-9001' }), ...added];
  for (const [why, set] of WHY)
    for (const deny of [[], ['SR-9002', 'AR-9002']])
      for (const way of ['只查 CloudE、只勾新增的', '两个版本都查', '按 RR 引入']) {
        const one = await start(), { b } = one, say = `${why}，SR-9002 ${deny.length ? '无权读' : '看得到'}，${way}`;
        one.link(moved, { ...set, deny });
        if (way === '按 RR 引入') {
          const pull = await b.query('rr', { no: 'RR9001' });
          assert.throws(() => b.save('import.rr', { rrNo: 'RR9001' }, pull), /只差写法/, say);
        } else {
          if (way === '两个版本都查') await b.bring('import.version', 'versions', both);
          else await b.bring('import.version', 'versions', cloud, { manage: ['SR-9010'] });
          assert.deepEqual([b.state.srs['SR-9010'].rrNo, b.state.srs['SR-9010'].demandId], ['RR9001', null], `${say}：新增的留在上级待核实`);
        }
        assert.deepEqual(one.now(), one.all('RR-9001'), say);
        await one.refresh();
        assert.deepEqual(one.now(), one.all('RR-9001'), `${say}，刷新全部`);

        one.link(moved);
        await one.refresh();
        assert.deepEqual([one.now(), one.open()], [one.all('RR-9001'), ['SR-9001']], `${say}，恢复以后只有改挂的那张要处理`);
        await b.bring('import.rr', 'rr', { no: 'RR9001' }, NEW);
        assert.deepEqual([one.rrs().sort(), one.home('SR-9001'), one.home('SR-9002'), one.home('SR-9010'), one.need()], [['RR-9001', 'RR9001'], one.id, one.id, one.of('RR9001')!.id, 'RR-9001'], `${say}，是两条`);
      }
  const respelt = [...under({ 'SR-9001': 'RR9001', 'SR-9002': 'RR9001' }), ...added].filter(({ no }) => no !== 'RR-9001');
  for (const [why, set] of WHY) {
    const one = await start();
    one.link(respelt, set);
    await one.b.bring('import.version', 'versions', cloud, { manage: ['SR-9010'] });
    assert.deepEqual(one.now(), one.all('RR-9001'), `只换了写法，${why}：只查一个版本，还说不准`);
    await one.refresh();
    assert.deepEqual([one.now(), one.open()], [one.all('RR9001'), []], `只换了写法，${why}：刷新全部`);
  }
});

test('B13 看板已是 RR-9001、RR9001 两条，SR 都改挂到 RR9001：没处理、选了保持或稍后的，再按 RR、按版本引入都不搬走；选了按新的才归过去', async () => {
  const start = async (more: Paper[]) => {
    const one = typed(first), { b } = one;
    await b.bring('import.version', 'versions', both);
    one.link(more);
    return one;
  };
  const again = (b: ReturnType<typeof typed>['b'], way: string, set?: object) => (
    way === '按 RR' ? b.bring('import.rr', 'rr', { no: 'RR9001' }, set) : b.bring('import.version', 'versions', both)
  );
  for (const how of ['没处理', '保持', '稍后'])
    for (const way of ['按 RR', '按版本']) {
      const one = await start([...under({ 'SR-9002': 'RR-9001' }), ...added]), { b, id } = one, say = `${how}，${way}`;
      await again(b, '按 RR', NEW);
      one.link([...under({ 'SR-9001': 'RR9001', 'SR-9002': 'RR9001' }), ...added]);
      await b.bring('source.refresh', 'refresh', { scope: 'all' });
      const ups = one.ups();
      assert.deepEqual([one.rrs().sort(), ups.map(({ no }) => no).sort()], [['RR-9001', 'RR9001'], ['SR-9001', 'SR-9002']], say);
      if (how !== '没处理') for (const { id: diffId } of ups) b.save('diff.handle', { diffId }, undefined, { how });
      const now = () => ['SR-9001', 'SR-9002'].map((no) => b.state.srs[no]).map(({ demandId, rrNo: up, contentId, serve, managed }) => ({ demandId, up, contentId, serve, managed })), was = now();
      assert.ok(was.every((sr) => sr.demandId === id && sr.contentId && sr.serve.length && sr.managed), JSON.stringify(was));
      await again(b, way);
      assert.deepEqual([now(), one.rrs().sort()], [was, ['RR-9001', 'RR9001']], say);
    }
  const one = await start([...under({ 'SR-9001': 'RR9001', 'SR-9002': 'RR-9001' }), ...added]), { b, id } = one;
  await b.bring('source.refresh', 'refresh', { scope: 'all' });
  b.save('diff.handle', { diffId: one.ups()[0].id }, undefined, { how: '按新的' });
  await again(b, '按 RR', NEW);
  assert.deepEqual([one.home('SR-9001'), one.home('SR-9002')], [one.of('RR9001')!.id, id], '按新的');

  // 选了按新的以后，平台又把那个号改了写法
  const to = (no: string) => [...under({ 'SR-9001': no, 'SR-9002': 'RR-9001' }).filter((paper) => paper.no !== 'RR9001'), line('RR', no, '又一条', null)];
  const two = await start(to('RR-9777')), { b: board } = two, refresh = { scope: 'all' };
  await board.bring('source.refresh', 'refresh', refresh);
  board.save('diff.handle', { diffId: two.ups()[0].id }, undefined, { how: '按新的' });
  assert.deepEqual([two.home('SR-9001'), board.state.srs['SR-9001'].rrNo], [two.id, 'RR-9777']);
  two.link(to('RR9777'));
  await board.bring('import.rr', 'rr', { no: 'RR9777' }, NEW);
  assert.deepEqual([two.home('SR-9001'), two.home('SR-9002')], [two.of('RR9777')!.id, two.id], '按新的，平台又改了写法');
});

test('B13 平台没有看 RR、两个号列下级都无权：只换了写法的，刷新一次就自动改号，不留要处理的', async () => {
  const one = typed(first), { b, id } = one;
  one.link(first, { blind: true });
  await b.bring('import.version', 'versions', both);
  one.link(under({ 'SR-9001': 'RR9001', 'SR-9002': 'RR9001' }).filter(({ no }) => no !== 'RR-9001'), { blind: true, list: { 'RR-9001': 'denied', RR9001: 'denied' } });
  await b.bring('source.refresh', 'refresh', { scope: 'all' });
  assert.deepEqual([one.rrs(), one.of('RR9001')?.id, one.need(), one.home('SR-9001'), one.home('SR-9002'), upState(one)[0]], [['RR9001'], id, 'RR9001', id, id, 0]);

  // 只有旧号列下级无权，新号看得到：照新号再列一次，新增的也取到，不说没取全
  const two = typed(first), { b: board } = two;
  await board.bring('import.version', 'versions', both);
  two.link([...under({ 'SR-9001': 'RR9001', 'SR-9002': 'RR9001' }), ...added].filter(({ no }) => no !== 'RR-9001'), { list: { 'RR-9001': 'denied' } });
  await board.bring('source.refresh', 'refresh', { scope: 'all' });
  assert.deepEqual([two.rrs(), two.of('RR9001')?.id, two.home('SR-9010'), board.state.refresh.gaps], [['RR9001'], two.id, two.id, []]);
});

test('B13 RR-9001 没查到、下级又没列全：它的 SR 改写成 RR9001 也不改号，写明没取全；恢复以后两条都在的是两条，只换了写法的自动改', async () => {
  const gone = under({ 'SR-9001': 'RR9001', 'SR-9002': 'RR-9001' });
  for (const [what, list] of [['真有两条', gone], ['只换了写法', gone.filter(({ no }) => !/^RR-9001$|9002$/.test(no))]] as const)
    for (const say of ['offline', 'partial'] as const)
      for (const scope of ['全部', '单条']) {
        const one = twins(first.filter(({ no }) => !no.endsWith('9002'))), { b } = one, note = `${what}，${say}，刷新${scope}`;
        await one.ver('RR-9001');
        const { id } = one.of('RR-9001')!, refresh = () => b.bring('source.refresh', 'refresh', scope === '全部' ? { scope: 'all' } : { scope: 'rr', id });
        const now = () => [one.rrs(), one.of(one.rrs()[0])?.id, b.state.srs['SR-9001'].rrNo, upState(one)[0]];
        one.link(list, { dim: ['RR-9001'], list: { 'RR-9001': say } });
        const { changes } = await refresh();
        assert.deepEqual(now(), [['RR-9001'], id, 'RR-9001', 1], note);
        assert.ok(b.state.refresh.gaps.some(({ text }) => text.includes('RR-9001')) && changes.some((text) => text.includes('RR-9001') && !text.includes('RR9001')), `${note} ${JSON.stringify([b.state.refresh.gaps, changes])}`);
        one.link(list);
        await refresh();
        assert.deepEqual(now(), what === '真有两条' ? [['RR-9001'], id, 'RR-9001', 1] : [['RR9001'], id, 'RR9001', 0], `${note}，恢复以后`);
        if (what !== '真有两条') continue;
        await b.bring('import.rr', 'rr', { no: 'RR9001' }, NEW);
        assert.deepEqual([one.rrs().sort(), one.of('RR-9001')?.id, b.state.srs['SR-9001'].demandId], [['RR-9001', 'RR9001'], id, id], `${note}，是两条`);
      }
});

/** 甲 RR-9001、乙 RR9001 是两条，SR-9001（CloudE）归甲。CloudE 的版本 A、B 两列共用，IOSForA 只有 A 用，AndroidForC 只有 B 用 */
const YI = { iOS: ['9002', 'ta', REF.RR9001], 安卓: ['9004', 'tb', { compText: 'AndroidForC', no: '2.0.30.300' }] } as const;
type Side = keyof typeof YI;
const pair = (side: Side, up = 'RR-9001', name = 'RR9001') => [
  line('RR', 'RR-9001', '消息同步', null), line('RR', name, '另一条独立需求', null),
  ...noIds(papers()).filter(({ no }) => ['9001', YI[side][0]].includes(no.slice(3)) && !no.startsWith('RR'))
    .map((paper): Paper => (paper.type === 'SR' ? { ...paper, parent: paper.no === 'SR-9001' ? up : name } : paper)),
];
/** 一条需求整份：内容、目标、SR、任务 */
const full = ({ contents, targets, srs, tasks }: State, id: string) => {
  const mine = Object.values(contents).filter(({ demandId }) => demandId === id);
  return structuredClone({
    contents: mine, targets: Object.values(targets).filter(({ contentId }) => mine.some((one) => one.id === contentId)),
    srs: Object.values(srs).filter(({ demandId }) => demandId === id).map(({ no, rrNo: up, contentId, serve, managed }) => ({ no, up, contentId, serve, managed })),
    tasks: Object.values(tasks).filter(({ demandId }) => demandId === id),
  });
};
const homeOf = ({ srs, demands }: State, no: string) => demands[srs[no].demandId ?? '']?.rr;
const on = ({ srs, targets }: State, no: string) => srs[no].serve.map((id) => targets[id].trainId);
const askOf = (b: ReturnType<typeof board>, type: string, payload: object, pull: PullWire) => (
  within(b.ctx(), () => act.form(type, { ...payload, pullId: pull.id })) as unknown as { vals: { serveTrains: Record<string, string[]> }; opts: { serveOf: object; ars: { no: string; candidates: { id: string }[] }[] } }
);
/** 引入甲，再引入乙，SR 改挂到乙，照 how 处理。serve 是甲的 SR 引入时定的火车 */
const split = async (one: ReturnType<typeof twins>, from: Paper[], to: Paper[], sr: string, how: string, serve: object, name = 'RR9001') => {
  const { b, link } = one;
  link(from);
  await b.bring('import.rr', 'rr', { no: 'RR-9001' }, { ...NEW, serveTrains: serve });
  if (how !== '按新的') await b.bring('import.rr', 'rr', { no: name }, { ...NEW, serveTrains: serve });
  link(to);
  await b.bring('source.refresh', 'refresh', { scope: 'all' });
  const [{ id: diffId, no }] = one.ups();
  assert.equal(no, sr);
  if (how !== '没处理') b.save('diff.handle', { diffId }, undefined, { how });
  return one.of('RR-9001')!.id;
};
/** 查一次，看表单，再引入 */
const bringYi = async (b: ReturnType<typeof board>, way: string, side: Side, set: object = {}, name = 'RR9001') => {
  const refs = [REF['RR-9001'], YI[side][2]], [type, payload] = way === '按 RR' ? ['import.rr', { rrNo: name }] : ['import.version', { refs }];
  const pull = await (way === '按 RR' ? b.query('rr', { no: name }) : b.query('versions', { refs })), form = askOf(b, type, payload, pull);
  return { form, save: (more: object = {}) => b.save(type, payload, pull, { ...set, ...more }) };
};

test('B13 SR 仍归甲，引入乙时不替甲定火车：没定的还没定，定过的不变，表单也不问；乙自己的新 SR 照常定', async () => {
  const sets = [{}, { manage: ['SR-9010', 'AR-9010'], serveTrains: {} }, { serveTrains: { 'SR-9001': ['ta'] } }];   // 照默认、只勾新的、网页上留着旧的勾选
  for (const [i, how] of ['没处理', '保持', '稍后'].entries())
    for (const [j, way] of ['按 RR', '按版本'].entries())
      for (const serve of [[], ['tb']]) {
        const side: Side = (i + j) % 2 ? '安卓' : 'iOS', say = `${how}，${way}，乙涉及${side}，第 ${(i + j) % 3 + 1} 种勾选，甲原来${serve.length ? '定了 B' : '没定'}`;
        const one = twins(), { b } = one, id = await split(one, pair(side), pair(side, 'RR9001'), 'SR-9001', how, { 'SR-9001': serve });
        const was = full(b.state, id);
        assert.deepEqual(on(b.state, 'SR-9001'), serve, say);
        const more = [...pair(side, 'RR9001'), ...added.map((paper) => ({ ...paper, name: '新增的接口' }))];
        one.link(more);
        const { form, save } = await bringYi(b, way, side, sets[(i + j) % 3]);
        assert.deepEqual([form.vals.serveTrains, form.opts.serveOf].map((all) => 'SR-9001' in all), [false, false], say);
        const { changes } = save();
        assert.deepEqual(full(b.state, id), was, say);
        assert.ok(!changes.some((text) => text.includes('同步接口：适用')), changes.join('\n'));
        assert.deepEqual([homeOf(b.state, 'SR-9010'), on(b.state, 'SR-9010')], ['RR9001', [YI[side][1]]], `${say}：乙的新 SR`);
        one.link(more);
        await b.bring('source.refresh', 'refresh', { scope: 'all' });
        assert.deepEqual(full(b.state, id), was, `${say}：重连再刷新`);
      }
});

test('B13 仍归甲的 SR 下新来的 AR 只对甲的任务：不挂到乙的任务，也不照挂上的任务替 SR 定火车', async () => {
  for (const way of ['按 RR', '按版本'])
    for (const own of [false, true]) {
      const one = typed([]), { b } = one, id = await split(one, pair('iOS'), pair('iOS', 'RR9001'), 'SR-9001', '保持', { 'SR-9001': [] }), say = `${way}，甲${own ? '有' : '没有'}对得上的任务`;
      const yi = one.of('RR9001')!.id, { tasks, targets, contents } = b.state, like = byAr(b.state, 'AR-9002');
      const hand = (key: string, demandId: string) => {
        const serves = Object.values(targets).filter(({ contentId }) => contents[contentId].demandId === demandId).map((target) => target.id);
        assert.equal(serves.length, 1);
        tasks[key] = { ...structuredClone(like), id: key, demandId, serves, arNos: [], srNo: null, name: '云侧手工任务', componentId: b.state.srs['SR-9001'].componentId };
      };
      hand('T-yi', yi);
      if (own) hand('T-jia', id);
      one.link([...pair('iOS', 'RR9001'), { ...noIds(FAR)[2], no: 'AR-9020' }]);
      const { form, save } = await bringYi(b, way, 'iOS'), was = full(b.state, id);
      assert.deepEqual(form.opts.ars.find(({ no }) => no === 'AR-9020')?.candidates.map((task) => task.id), own ? ['T-jia'] : [], say);
      assert.throws(() => save({ bind: { 'AR-9020': 'T-yi' } }), /不能关联所选任务/, say);
      save();
      const task = byAr(b.state, 'AR-9020');
      assert.deepEqual([task.demandId, task.id === 'T-jia', b.state.tasks['T-yi'].arNos], [id, own, []], say);
      const { contents: all, targets: at, srs } = full(b.state, id);
      assert.deepEqual([all, at, srs, on(b.state, 'SR-9001')], [was.contents, was.targets, was.srs, []], say);
    }
});

test('B13 仍归甲的 SR 不决定乙的新 SR 上哪列；选了按新的、乙后引入的照常归过去、照常问、照常定', async () => {
  // SR-9002（IOSForA）归甲，SR-9001（CloudE）归乙：和上面反过来
  const back = (up: string, name = 'RR9001') => pair('iOS', name, name).map((paper): Paper => (paper.no === 'SR-9002' ? { ...paper, parent: up } : paper));
  for (const how of ['没处理', '保持'])
    for (const way of ['按 RR', '按版本']) {
      const one = twins(), { b } = one, say = `${how}，${way}`, id = await split(one, back('RR-9001'), back('RR9001'), 'SR-9002', how, { 'SR-9001': [] });
      const was = full(b.state, id);
      one.link([...back('RR9001'), ...added]);
      const { form, save } = await bringYi(b, way, 'iOS');
      assert.deepEqual(form.vals.serveTrains['SR-9010'], [], say);
      save();
      assert.deepEqual([on(b.state, 'SR-9010'), on(b.state, 'SR-9001'), full(b.state, id)], [[], [], was], say);
    }
  // 选了按新的以后，平台又改了那个号的写法的也一样
  for (const [name, then] of [['RR9001', 'RR9001'], ['RR-9777', 'RR9777']])
    for (const way of ['按 RR', '按版本']) {
      const say = `按新的，${name}，后来写成 ${then}，${way}`;
      const one = twins(), { b } = one;
      await split(one, pair('iOS', undefined, name), pair('iOS', name, name), 'SR-9001', '按新的', { 'SR-9001': [] }, name);
      one.link(pair('iOS', then, then));
      const { form, save } = await bringYi(b, way, 'iOS', way === '按 RR' ? NEW : {}, then);
      assert.deepEqual([form.vals.serveTrains['SR-9001'], 'SR-9001' in form.opts.serveOf], [['ta'], true], say);
      save();
      assert.deepEqual([homeOf(b.state, 'SR-9001'), on(b.state, 'SR-9001')], [then, ['ta']], say);

      const two = twins(), { b: next } = two;
      await split(two, back('RR-9001', name), back(name, name), 'SR-9002', '按新的', {}, name);
      two.link(back(then, then));
      const yi = await bringYi(next, way, 'iOS', way === '按 RR' ? NEW : {}, then);
      assert.deepEqual(yi.form.vals.serveTrains['SR-9001'], ['ta'], `${say}：归过来的 SR 照常算乙的`);
      yi.save();
      assert.deepEqual([homeOf(next.state, 'SR-9002'), on(next.state, 'SR-9001')], [then, ['ta']], say);
    }
});
