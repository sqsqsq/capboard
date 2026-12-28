// 真的 HTTP、真的库：从网页的查询请求一直走到存进库里。来源再怎么出错，看板别的事照办。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { readAsset } from '../src/assets.ts';
import { META, sheetNames } from '../src/io/sheets.ts';
import { act } from '../src/plan/act.ts';
import { within } from '../src/plan/ctx.ts';
import { unpackPull } from '../src/plan/pull.ts';
import type { Diff, State } from '../src/plan/types.ts';
import type { SourceProvider } from '../src/server/source/contract.ts';
import sample from '../plugins/example-source.json' with { type: 'json' };
import { startServer, type TestServer } from './support/server.ts';
import { flat, noDash, noDocs, papers, scene, serve } from './support/source.ts';

const bytes = (list: object[]) => JSON.stringify({ items: list, versions: sample.versions });
const upload = (s: TestServer, use: string, body: string) => s.call(
  `/source/file?use=${use}&name=${encodeURIComponent('单据.json')}`,
  'se1', body,
  { headers: { 'Content-Type': 'application/octet-stream' } }
);

test('查平台 → 引入 → 重启后还在；重启前的查询作废，要重新查', async (t) => {
  const { service, logs } = serve(scene('normal')),
    s = await startServer(t, { scene: 'm1', prepare: (state) => { state.sourceOn = true; }, options: { source: service } });
  assert.equal((await s.state('se1')).platform.key, '模拟来源');
  const { status, body: pull } = await s.call('/source/rr', 'se1', { no: 'RR-9001' });
  assert.equal(status, 200, JSON.stringify(pull));
  assert.equal(pull.result, '取全了');
  const payload = { rrNo: 'RR-9001', pullId: pull.id, isNew: true }, preview = await s.act('import.rr', payload, 'se1', undefined, true);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  await s.done('import.rr', payload, 'se1');
  const other = await s.act('import.rr', { ...payload, rrNo: 'RR-9002' }, 'dma');
  assert.equal(other.status, 422, '别人取的用不了');
  await s.restart({ source: serve(scene('normal')).service });
  const { state } = await s.state('se1');
  assert.ok(state.srs['SR-9001'] && state.ars['AR-9001']);
  assert.ok(Object.values((state as State).demands).some((demand) => demand.rr === 'RR-9001'));
  assert.equal((await s.act('import.rr', payload, 'se1')).status, 422);
  assert.equal((await s.call('/source/more', 'se1', { pullId: pull.id })).status, 404);
  assert.ok(!/秘密|capboard_user|同步接口/.test(JSON.stringify([logs, s.records])), '日志里不能有凭据和返回的内容');
});

test('没接来源：查平台 404，上传文件照样能引入', async (t) => {
  const s = await startServer(t, { scene: 'm1', options: { source: serve(undefined).service } });
  assert.equal((await s.call('/source/rr', 'se1', { no: 'RR-9001' })).status, 404);
  const { status, body: pull } = await upload(s, 'import', bytes(sample.items));
  assert.equal(status, 200, JSON.stringify(pull));
  await s.done('import.version', { pullId: pull.id, manage: ['SR-9001', 'AR-9001'] }, 'se1');
  assert.ok((await s.state('se1')).state.srs['SR-9001']);
  assert.equal((await upload(s, 'import', '不是 JSON')).status, 400);
});

test('同一份文件引入两次，第二次一条不多；重启以后还在', async (t) => {
  const s = await startServer(t, { scene: 'm1', options: { source: serve(undefined).service } }), body = bytes(sample.items);
  const count = async () => {
    const { state } = await s.state('se1');
    return ['demands', 'contents', 'targets', 'srs', 'ars', 'tasks', 'components', 'versions'].map(
      (table) => Object.keys(state[table]).length
    );
  };
  const manage = sample.items.filter(({ type }) => type !== 'RR').map(({ no }) => no);
  const bring = async () => s.done('import.version', { file: true, pullId: (await upload(s, 'import', body)).body.id, manage }, 'se1');
  const was = await count();
  await bring();
  const once = await count();
  assert.ok(once[3] > was[3] && once[4] > was[4]);
  await bring();
  assert.deepEqual(await count(), once);
  const check = await upload(s, 'refresh', body);
  await s.done('source.refresh', { scope: 'file', pullId: check.body.id }, 'se1');
  assert.deepEqual(await count(), once);
  await s.restart();
  assert.deepEqual(await count(), once);
});

test('文件里写着的一条都不少：几千行的、没写上级和版本的都在', async (t) => {
  const s = await startServer(t, { scene: 'm1', options: { source: serve(undefined).service } });
  const big = Array.from({ length: 4800 }, (_, index) => {
    const type = index % 4 ? 'AR' : 'SR', top = index - index % 4;
    return { type, no: `${type}-${70_000 + index}`, name: `第 ${index} 条`, parent: index % 4 ? `SR-${70_000 + top}` : `RR-${top % 80}` };
  });
  const lone = [{ type: 'SR', no: 'SR-1', name: '没写上级' }, { type: 'AR', no: 'AR-1', name: '没写上级', parent: null }];
  for (const use of ['import', 'refresh']) {
    // 核对只看看板上已经有的；都没有就一条也不核对
    const { status, body: pull } = await upload(s, use, bytes([...big, ...lone]));
    assert.equal(status, 200, JSON.stringify(pull).slice(0, 300));
    assert.equal(pull.sr.length + pull.ar.length, use === 'import' ? 4802 : 0);
    assert.deepEqual([pull.args.read.SR, pull.args.read.AR, pull.more], [1201, 3601, false]);
  }
});

test('写操作只认服务端自己给这个人读到的那一份；库的版本号不动', async (t) => {
  const s = await startServer(t, { scene: 'm1', options: { source: serve(undefined).service } }), body = bytes(sample.items);
  const { body: mine } = await upload(s, 'import', body), manage = ['SR-9001'], version = await s.store.currentVersion();
  const no = async (type: string, payload: object, as: string, status = 422) => {
    const got = await s.act(type, payload as Record<string, unknown>, as);
    assert.equal(got.status, status, JSON.stringify(got.body));
    assert.equal(await s.store.currentVersion(), version);
    return JSON.stringify(got.body);
  };
  // 没读过文件、编一个、别人读的、把内容直接塞进来的
  for (const pullId of [undefined, null, 'f-1', { id: mine.id }]) await no('import.version', { file: true, pullId, manage }, 'se1');
  await no('import.version', { file: true, pullId: mine.id, manage }, 'dma');
  await no('import.version', { file: true, manage, pull: mine, rows: sample.items }, 'se1');
  // 核对用的不能拿来引入，反过来也不行
  await no('source.refresh', { scope: 'file', pullId: mine.id }, 'se1');
  await no('import.version', { file: true, pullId: (await upload(s, 'refresh', body)).body.id, manage }, 'se1');
  // 1.x 那种“从文件导入”去掉了，不留后门
  assert.match(await no('import.file', {}, 'dma', 404), /NOT_FOUND.*import\.file/);
  // 重启以后，原来读的那一份就过期了
  await s.restart({ source: serve(undefined).service });
  assert.match(await no('import.version', { file: true, pullId: mine.id, manage }, 'se1'), /请重新选择文件/);
});

test('空白清单能下载、照着填能读回来；拿错成看板的模板，说清楚该去哪里', async (t) => {
  const s = await startServer(t, { scene: 'm1', options: { source: serve(undefined).service } });
  const get = async (path: string) => Buffer.from(await (await fetch(`${s.origin}/api/v2/${path}`)).arrayBuffer());
  const send = (file: Buffer) => s.call('/source/file?use=import&name=a.xlsx', 'se1', undefined, {
    method: 'POST',
    body: new Uint8Array(file),
    headers: { 'Content-Type': 'application/octet-stream' }
  });
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await get('source/blank') as unknown as ExcelJS.Buffer); // exceljs 自带的 Buffer 类型和 Node 的对不上
  const page = book.getWorksheet('单据')!, heads = (page.getRow(1).values as string[]).slice(1);
  assert.deepEqual(heads.filter((head) => head.includes('必填')), ['类型（必填）', '编号（必填）']);
  page.getRow(2).values = ['SR', 'SR-9701', '照着填的', 'RR-9701', '', 'CloudE', '9.30'];
  const { status, body } = await send(Buffer.from(await book.xlsx.writeBuffer()));
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.args.read, { RR: 0, SR: 1, AR: 0 });

  const board = new ExcelJS.Workbook();
  for (const name of [...sheetNames, META]) board.addWorksheet(name);
  for (const file of [readAsset('template'), Buffer.from(await board.xlsx.writeBuffer())]) {
    const wrong = await send(file);
    assert.equal(wrong.status, 400);
    assert.deepEqual([wrong.body.error.code, wrong.body.error.details], ['WRONG_FILE', { use: 'board' }], JSON.stringify(wrong.body));
  }
});

test('来源连不上、超时、报错、乱返回：查询照样有回答，别的事照办', async (t) => {
  const s = await startServer(t, { scene: 'm1', prepare: (state) => { state.sourceOn = true; } });
  const bad: [SourceProvider, string][] = [
    [scene('offline'), '没连上'],
    [{ name: '乱返回', getRR: () => '<html>请登录</html>' as never }, '没连上'],
    [{ name: '一直不回', limits: { batch: 20, parallel: 4, timeoutMs: 1000 }, getRR: () => new Promise(() => {}) }, '没连上'],
    [{ name: '抛错', getRR: () => { throw null; } }, '没连上']
  ];
  for (const [source, result] of bad) {
    await s.restart({ source: serve(source).service });
    const { status, body } = await s.call('/source/rr', 'se1', { no: 'RR-9001' });
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.result, result, source.name);
    await s.done('demand.edit', { demandId: 'D11', name: (await s.state('pm1')).state.demands.D11.name, desc: source.name }, 'pm1');
  }
});

/** 三列都用着同一个 SR：A、B 归开发经理甲，C 归开发经理丙。新版本关联了 A、B 的 4 月班，C 的还没关联 */
const threeTrains = ({ targets, srs, versions, shifts }: State) => {
  const { T211 } = targets;
  for (const [id, trainId, plan] of [['T212', 'tb', 'tb-3'], ['T213', 'tc', 'tc-3']])
    targets[id] = { ...structuredClone(T211), id, trainId, plan };
  srs['SR-9005'].serve = ['T211', 'T212', 'T213'];
  versions['v-new'] = { id: 'v-new', componentId: 'c-cle', no: '1.0.200.500', srcId: null, by: '手填' };
  for (const id of ['ta-4', 'tb-4']) shifts[id].maps.find(({ componentId }) => componentId === 'c-cle')!.versionId = 'v-new';
};
const moved = JSON.stringify({
  items: [
    { type: 'SR', no: 'SR-9005', name: '通知设置接口', parent: 'RR-9002', component: 'CloudE', version: '1.0.200.500' },
    { type: 'AR', no: 'AR-9005', name: '通知设置接口', parent: 'SR-9005', component: 'CloudE', version: '1.0.200.500' }
  ]
});
const deal = (s: TestServer, as: string, diffId: string, how: string, more = {}) => s.act(
  'diff.handle',
  { diffId, how, reason: '试', ...more },
  as
);

test('A20 一张单据的版本变了，牵涉几列就各记一条，各等各的管理人；一个人管几列的可以一起办', async (t) => {
  const s = await startServer(t, { prepare: threeTrains, options: { source: serve(undefined).service } });
  const { body: pull } = await upload(s, 'refresh', moved);
  await s.done('source.refresh', { scope: 'file', pullId: pull.id }, 'se1');
  const look = async () => {
    const { diffs, targets } = (await s.state('adm')).state as State;
    return {
      list: Object.values(diffs).filter(({ no }) => no === 'SR-9005'),
      plans: ['T211', 'T212', 'T213'].map((id) => targets[id].plan)
    };
  };
  const { list, plans } = await look(), [a, b, c] = ['ta', 'tb', 'tc'].map((id) => list.find(({ trainId }) => trainId === id)!);
  assert.deepEqual(list.map(({ kind, shiftId, targetIds, status }) => [kind, shiftId, targetIds, status]), [
    ['版本', 'ta-4', ['T211'], '等处理'],
    ['版本', 'tb-4', ['T212'], '等处理'],
    ['没有对应班次', null, ['T213'], '等处理']
  ]);
  for (const [one, name] of [[a, '火车 A'], [b, '火车 B'], [c, '火车 C']] as const) assert.ok(one.title.startsWith(name), one.title);

  // 打开甲的那一条：归自己管的 B 默认一起办，C 写明等谁、不能选；管理员能代办，但不替别人默认勾上
  const { state } = await s.state('adm');
  const form = (as: string) => within({ state, me: state.people[as] }, () => {
    const { vals, opts } = act.form('diff.handle', { diffId: a.id });
    return [vals.also, opts.also.map(({ id, who, hows }: { id: string; who: string; hows: string[] }) => [id, who, hows])];
  });
  assert.deepEqual(form('dma'), [[b.id], [[b.id, '', ['不影响', '改计划', '稍后']], [c.id, '由开发经理丙处理', []]]]);
  assert.deepEqual(form('adm'), [[], [[b.id, '', ['不影响', '改计划', '稍后']], [c.id, '', ['不影响', '稍后']]]]);

  // 夹带别人那一列的，整件不办；别人那一列自己也动不了
  const version = await s.store.currentVersion();
  const no = async (as: string, id: string, how: string, more: object, status: number, want: RegExp) => {
    const got = await deal(s, as, id, how, more);
    assert.equal(got.status, status, JSON.stringify(got.body));
    assert.match(got.body.error.message, want);
    assert.equal(await s.store.currentVersion(), version);
  };
  await no('dma', a.id, '改计划', { also: [b.id, c.id] }, 422, /火车 C.*管理人/);
  await no('dma', a.id, '不影响', { also: [c.id] }, 422, /火车 C.*管理人/);
  await no('dma', c.id, '不影响', {}, 403, /火车 C 的管理人/);
  await no('dmc', a.id, '稍后', {}, 403, /火车 A 的管理人/);
  await no('dmb', b.id, '改计划', { also: [a.id] }, 422, /火车 A.*管理人/);
  await no('adm', a.id, '改计划', { also: [c.id] }, 422, /火车 C.*处理方式/);
  assert.deepEqual((await look()).plans, plans);

  const both = await deal(s, 'dma', a.id, '改计划', { also: [b.id] });
  assert.equal(both.status, 200, JSON.stringify(both.body));
  const half = await look();
  // 甲的目标里还有一张没改版的 SR-9006：留在原来那班，改了版的拆出来单独改班
  assert.deepEqual(half.plans, ['ta-3', 'tb-4', 'tc-3']);
  const { targets, srs } = (await s.state('adm')).state as State, out = srs['SR-9005'].serve.map((id) => targets[id]).find(({ trainId }) => trainId === 'ta')!;
  assert.deepEqual([out.id === 'T211', out.plan, out.firstPlan!.shiftId, srs['SR-9006'].serve], [false, 'ta-4', 'ta-3', ['T211']]);
  assert.deepEqual(half.list.map(({ status, by }) => [status, by]), [['已处理', 'dma'], ['已处理', 'dma'], ['等处理', undefined]]);
  assert.equal((await deal(s, 'dmc', c.id, '不影响')).status, 200);
  assert.deepEqual((await look()).list.map(({ status }) => status), ['已处理', '已处理', '已处理']);
});

test('处理变化：只能改到这列火车还能排的班次，动哪几个目标由那条变化定，网页传别的不认；改归属的要求和“归入需求”一样', async (t) => {
  const s = await startServer(t, {
    prepare: (state) => {
      threeTrains(state);
      const { diffs, srs } = state;
      const add = (id: string, trainId: string | null, targetIds: string[], shiftId: string | null, more: Partial<Diff> = {}) => {
        diffs[id] = {
          id,
          key: id,
          kind: '版本',
          on: '2027-03-04',
          status: '等处理',
          how: '',
          title: id,
          text: id,
          no: id,
          from: '',
          to: '',
          demandId: 'D21',
          targetIds,
          taskIds: [],
          trainId, shiftId,
          ...more
        };
      };
      add('一列', 'ta', ['T211'], 'ta-4');
      add('已发布', 'am', ['T9'], 'am-9.2');
      add('迁走了', 'tb', ['T211', 'T212'], 'tb-4');
      add('没记火车', null, ['T211'], 'ta-4');
      for (const trainId of ['ta', 'tc']) add(`没班次${trainId}`, trainId, [], null, { kind: '没有对应班次', versionId: 'v-clf-2.3.4.5' });
      for (const id of ['归属一', '归属二', '归属三']) add(id, null, [], null, { kind: '归属', no: 'SR-9005', from: 'RR-9002', to: 'RR-1' });
      Object.assign(srs['SR-2200'], { contentId: null, serve: [] });
      add('新增', null, [], null, { kind: '新增 SR', no: 'SR-2200', demandId: 'D1' });
    }
  });
  const now = async () => (await s.state('adm')).state as State;
  const plans = async () => {
    const { targets } = await now();
    return ['T211', 'T212', 'T9'].map((id) => targets[id].plan);
  };
  const was = await plans(), version = await s.store.currentVersion();
  for (const [as, diffId, how, more, status] of [
    ['dma', '一列', '改计划', { shiftId: 'tb-4' }, 422],
    ['dma', '一列', '改计划', { shiftId: 'ta-2' }, 422],         // 已经发布的班
    ['dma', '一列', '改计划', { moves: [{ diffId: '一列', shiftId: 'tb-4' }] }, 422],
    ['dma', '一列', '改计划', { moves: [{ diffId: '一列', shiftId: 'ta-5' }, { diffId: '迁走了', shiftId: 'tb-4' }] }, 422],   // 夹带别的火车的
    ['dma', '一列', '不影响', { moves: [{ diffId: '一列' }, { diffId: '迁走了' }] }, 422],
    ['dma', '一列', '改计划', { also: ['迁走了'] }, 422],       // 不是同一张单据
    ['dm', '已发布', '改计划', {}, 422],
    ['dm', '没记火车', '不影响', {}, 403],
    ['se1', '新增', '放进内容', { contentId: 'C21' }, 422],
    ['dev1', '归属一', '保持', {}, 403],
    ['t1', '归属一', '按新的', {}, 403],
    ['pm1', '归属一', '按新的', {}, 403]
  ] as const) {
    const got = await deal(s, as, diffId, how, more);
    assert.equal(got.status, status, `${as} ${diffId}：${JSON.stringify(got.body)}`);
  }
  assert.deepEqual([await plans(), await s.store.currentVersion()], [was, version]);
  // 目标后来迁到别的火车去了，这条变化就不带它；组长、SE 能改归属
  for (const [as, diffId, how, more] of [
    ['dmb', '迁走了', '改计划', { moves: [{ diffId: '迁走了', whole: true }] }], ['se1', '归属一', '保持'], ['sel', '归属二', '保持'], ['dla', '归属三', '保持']
  ] as [string, string, string, object?][]) {
    const got = await deal(s, as, diffId, how, more);
    assert.equal(got.status, 200, `${as} ${diffId}：${JSON.stringify(got.body)}`);
  }
  assert.deepEqual(await plans(), [was[0], 'tb-4', was[2]]);
  // 丙给自己那一列关联上版本，只清自己那一列的
  const rows = (await now()).shifts['tc-4'].maps.map(
    ({ componentId, lead }) => ({ componentId, lead, versionId: componentId === 'c-clf' ? 'v-clf-2.3.4.5' : null })
  );
  await s.done('version.map', { shiftId: 'tc-4', rows }, 'dmc');
  const { diffs } = await now();
  assert.deepEqual([diffs['没班次tc'].status, diffs['没班次ta'].status], ['已处理', '等处理']);
});

test('引入：别的需求的内容和任务挂不过来，负责人只能是产品', async (t) => {
  const s = await startServer(t, { scene: 'm1', options: { source: serve(undefined).service } });
  const { state } = await s.state('se1') as { state: State };
  const { body: pull } = await upload(s, 'import', bytes(sample.items)), version = await s.store.currentVersion();
  const task = Object.values(state.tasks).find(({ arNos }) => !arNos.length)!, content = Object.keys(state.contents)[0];
  const plan = Object.values(state.demands).find(({ kind }) => kind !== '需求')!;
  const given = { file: true, pullId: pull.id, manage: ['SR-9001', 'AR-9001'] };
  for (const [more, want] of [
    [{ content: { 'SR-9001': content } }, /所选交付内容不属于该需求/],
    [{ bind: { 'AR-9001': task.id } }, /不能关联所选任务/],
    [{ byId: 'dev1' }, /请选择产品作为负责人/],
    [{ match: { 'RR-9001': plan.id } }, /该需求已关联 RR/]
  ] as [object, RegExp][]) {
    const got = await s.act('import.version', { ...given, ...more }, 'se1');
    assert.equal(got.status, 422, JSON.stringify([more, got.body]));
    assert.match(got.body.error.message, want);
  }
  assert.equal(await s.store.currentVersion(), version);
});

test('部件勾上“测试也须在就绪日前完成”：回执写出哪几条测试的截止日变了；没传这一项的照旧；取消就改回来', async (t) => {
  const s = await startServer(t, {
    scene: 'm1',
    prepare: ({ tasks, shifts }) => {
      tasks.K2103.componentId = 'c-cle';
      shifts['ta-3'].maps.find((map) => map.componentId === 'c-cle')!.lead = 3;
    }
  });
  const edit = async (more: object, componentId = 'c-cle') => {
    const { receipt } = await s.done('comp.edit', { componentId, name: componentId === 'c-cle' ? 'CloudE' : 'CloudF', ...more }, 'se1');
    const { state } = await s.state('se1');
    return { due: receipt.changes.filter((row: string) => row.includes('截止日')), kept: state.components[componentId].testToo };
  };
  const row = (from: string, to: string) => [`通知设置测试：A · 3 月班的测试截止日 3 月 ${from} 日 → 3 月 ${to} 日`];
  assert.deepEqual(await edit({ testToo: true }), { due: row('15', '10'), kept: true });
  assert.deepEqual(await edit({}), { due: [], kept: true });
  assert.deepEqual(await edit({ testToo: false }), { due: row('10', '15'), kept: undefined });
  // 没有测试任务的部件：勾了也不写截止日
  assert.deepEqual(await edit({ testToo: true }, 'c-clf'), { due: [], kept: true });
});

test('Q-5 平台的 RR 号没有横线、插件没给例子：按填的号去问，取得到，引入以后重启还在', async (t) => {
  const asked: string[] = [], far = flat(noDash(papers()));
  const source: SourceProvider = { ...far, getRR: (query, call) => { asked.push(query.no); return far.getRR!(query, call); } };
  assert.equal(source.example, undefined);
  const s = await startServer(t, {
    scene: 'm1',
    prepare: (state) => { noDocs(state); state.sourceOn = true; },
    options: { source: serve(source).service }
  });
  // 先登记、写法不一样的，引入以后就是它
  await s.done('demand.create', { name: '先登记的', rr: 'RR-9001', contents: [] }, 'se1');
  const { status, body: pull } = await s.call('/source/rr', 'se1', { no: 'RR9001' });
  assert.deepEqual([status, asked, pull.args.no, pull.result], [200, ['RR9001', 'RR-9001'], 'RR9001', '取全了'], JSON.stringify(pull));
  await s.done('import.rr', { rrNo: 'RR9001', pullId: pull.id }, 'se1');
  await s.restart();
  const { demands, srs } = (await s.state('se1')).state as State;
  const [mine, ...more] = Object.values(demands).filter(({ rr }) => /9001/.test(rr ?? ''));
  assert.deepEqual([mine.name, mine.rr, more], ['先登记的', 'RR9001', []]);
  assert.deepEqual([srs['SR-9001'].demandId, srs['SR-9001'].rrNo], [mine.id, 'RR9001']);
});

test('B11 两条只差写法的 RR 分两次按部件版本引入，中间重启：各是各的，预览不写库，再引入不增项', async (t) => {
  const list = papers((paper) => (/-900[12]$/.test(paper.no) ? paper : null)).filter(({ type, no }) => type !== 'RR' || no === 'RR-9001').map(
    (paper) => (paper.no === 'SR-9002' ? { ...paper, parent: 'RR9001' } : paper)
  );
  list.push({ type: 'RR', no: 'RR9001', name: '另一条独立需求', id: 'ID-OTHER-RR', project: '项目甲' });
  const source = () => ({ source: serve(flat(list)).service });
  const s = await startServer(t, {
    scene: 'm1',
    prepare: (state) => {
      noDocs(state);
      state.sourceOn = true;
    },
    options: source()
  });
  const bring = async (compText: string, no: string) => {
    const refs = [{ compText, no }], { body: pull } = await s.call('/source/versions', 'se1', { refs }), { state, platform } = await s.state('se1');
    const vals = within(
      { state, me: state.people.se1, platform, pulls: new Map([[pull.id, unpackPull(pull)]]) },
      () => act.form('import.version', { refs, pullId: pull.id }).vals
    );
    const version = await s.store.currentVersion(), preview = await s.act('import.version', vals, 'se1', undefined, true);
    assert.deepEqual([preview.status, await s.store.currentVersion()], [200, version], JSON.stringify(preview.body));
    await s.done('import.version', vals, 'se1');
  };
  const now = async () => {
    const { demands, srs } = (await s.state('se1')).state as State;
    return Object.values(srs).map(({ no, rrNo, demandId }) => [no, rrNo, demands[demandId!]?.name]).sort();
  };
  const want = [['SR-9001', 'RR-9001', '消息同步'], ['SR-9002', 'RR9001', '另一条独立需求']];
  await bring('CloudE', '1.0.199.399');
  await s.restart(source());
  await bring('IOSForA', '1.0.10.300');
  assert.deepEqual(await now(), want);
  await s.restart(source());
  await bring('CloudE', '1.0.199.399');
  assert.deepEqual(await now(), want);
});

test('B13 说不准是不是同一条：没选的提交 422、不写库，选了才存', async (t) => {
  const list = papers((paper) => (/^(RR|SR|AR)-9001$/.test(paper.no) ? { type: paper.type, no: paper.no, name: paper.name, parent: paper.parent } : null));
  list.push({ type: 'RR', no: 'RR9001', name: '另一条独立需求' });
  let hide = false;
  const far = flat(list), source: SourceProvider = { ...far, getRR: (query, call) => (hide && query.no === 'RR-9001' ? { status: 'denied' } : far.getRR!(query, call)) };
  const s = await startServer(t, { scene: 'm1', prepare: (state) => { noDocs(state); state.sourceOn = true; }, options: { source: serve(source).service } });
  const pull = async (no: string) => ({ rrNo: no, pullId: (await s.call('/source/rr', 'se1', { no })).body.id });
  await s.done('import.rr', { ...await pull('RR-9001'), manage: [] }, 'se1');
  hide = true;
  const payload = { ...await pull('RR9001'), manage: [] }, was = await s.store.currentVersion(), { status, body } = await s.act('import.rr', payload, 'se1');
  assert.deepEqual([status, await s.store.currentVersion()], [422, was]);
  assert.match(body.error.message, /与 RR9001 只差写法，请确认是否为同一需求/);
  await s.done('import.rr', { ...payload, isNew: true }, 'se1');
  const { demands } = (await s.state('se1')).state as State;
  assert.deepEqual(Object.values(demands).flatMap(({ rr }) => (/9001/.test(rr ?? '') ? rr : [])).sort(), ['RR-9001', 'RR9001']);
});
