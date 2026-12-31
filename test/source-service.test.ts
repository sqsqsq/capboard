import assert from 'node:assert/strict';
import test from 'node:test';
import { packPull, unpackPull } from '../src/plan/pull.ts';
import type { SourceAnswer, SourceCall, SourceProvider } from '../src/server/source/contract.ts';
import { asker, MARCH, scene, serve, size, vers } from './support/source.ts';

const sr = (no: string, more: object = {}) => ({
  type: 'SR',
  no,
  name: `单据 ${no}`,
  parent: 'RR-1',
  component: { name: 'CloudE' },
  version: { name: '1.0' },
  developers: [],
  testers: [],
  work: null,
  ...more
});
const refs = (list: unknown[]): SourceAnswer => ({ status: 'complete', items: list, total: list.length });

test('按版本往上、按 RR 往下：条数和《内网边界》第 8 节的表一致，共用版本只有一份', async () => {
  const { service } = serve(scene('normal'));
  const [a, b, c] = await Promise.all([MARCH.A, MARCH.B, MARCH.C].map((args) => service.run('按版本', args, asker)));
  assert.deepEqual([size(a), size(b), size(c)], [[2, 5, 5], [2, 3, 3], [3, 5, 6]]);
  assert.deepEqual([a.result, b.result], ['取全了', '取全了']);
  assert.ok(a.sr.has('SR-9001') && b.sr.has('SR-9001'), '两列共用的 CloudE 版本，两边都查得到同一张单子');
  const one = await service.run('RR', { no: 'RR-9001' }, asker);
  assert.deepEqual([one.result, size(one)], ['取全了', [1, 4, 4]]);
  assert.deepEqual(one.ar.get('AR-9002'), a.ar.get('AR-9002'), '两条路取到的是同一份内容');
});

test('同号不同部件：只给部件和版本名也不串', async () => {
  const { service } = serve(scene('normal')),
    nos = async (name: string) => [...(await service.run('按版本', vers([name, '2.0.30.300']), asker)).hit].sort();
  const [b, c, tv] = await Promise.all([nos('AndroidForB'), nos('AndroidForC'), nos('TvForG')]);
  assert.deepEqual([b, c, tv], [['AR-9003', 'AR-9006', 'SR-9003', 'SR-9006'], ['AR-9004', 'SR-9004'], ['AR-9010', 'SR-9010']]);
});

test('多给的字段丢掉：流程状态、日期、评审进不了 pull', async () => {
  const { service } = serve(scene('normal')), q = await service.run('按版本', MARCH.A, asker), text = JSON.stringify(packPull(q));
  assert.doesNotMatch(text, /status|planDate|review|开发进行中|2027-03-20/);
  assert.deepEqual(
    Object.keys(q.ar.get('AR-9005')!).sort(),
    ['comp', 'compId', 'dev', 'id', 'kind', 'name', 'no', 'project', 'test', 'unit', 'up', 'ver', 'verId', 'work']
  );
  assert.deepEqual([q.ar.get('AR-9006')!.dev, q.ar.get('AR-9006')!.work], [[], null], '空的和没给分得开');
});

test('缺权限、缺父项：写明是哪条、为什么，不说成没有', async () => {
  const { service } = serve(scene('denied')), q = await service.run('按版本', MARCH.C, asker);
  assert.deepEqual(q.why, { 'SR-9012': '没权限', 'RR-9009': '没权限' });
  assert.equal(q.ar.get('AR-9012')!.up, 'SR-9012');
  assert.equal(q.sr.get('SR-9014')!.up, null, '平台上没写上级，和看不到是两回事');
  assert.notEqual(q.result, '取全了');
});

test('V16 翻页没取全：先用取到的，接着取只补剩下的', async () => {
  const { service, logs } = serve(scene('partial')), q = await service.run('RR', { no: 'RR-9001' }, asker);
  assert.deepEqual([q.result, q.more, size(q)], ['取到一部分', true, [1, 3, 3]]);
  const calls = logs.at(-1)!.calls as number, all = await service.more(q.id, asker);
  assert.deepEqual([all!.result, all!.more, size(all!), all!.from], ['取全了', false, [1, 4, 4], q.id]);
  assert.ok((logs.at(-1)!.calls as number) < calls, '答全的不再问');
  assert.equal(await service.more(all!.id, asker), undefined, '取全了就没有可接着取的');
});

test('说不清全不全：从头到尾没有“取全了”“确实没有”“共几条”', async () => {
  const { service } = serve(scene('unsure'));
  for (const q of await Promise.all([
    service.run('RR', { no: 'RR-9006' }, asker),
    service.run('RR', { no: 'RR-9999' }, asker),
    service.run('按版本', MARCH.C, asker)
  ])) {
    assert.equal(q.result, '说不准全不全');
    for (const answer of q.said.values()) {
      assert.equal(answer.result, '说不准全不全');
      assert.equal(answer.total, null);
    }
  }
  const sure = await serve(scene('normal')).service.run('RR', { no: 'RR-9006' }, asker);
  assert.equal(sure.said.get('列SR{"no":"RR-9006"}')!.result, '确实没有', '平台明确说没有的才是没有');
});

test('Y22 没接来源、只有部分能力：照常返回结论，不报错', async () => {
  const none = await serve(undefined).service.run('RR', { no: 'RR-9001' }, asker);
  assert.deepEqual([none.result, none.more], ['没有这项能力', false]);
  assert.equal(serve(undefined).service.platform, undefined);
  const { service } = serve(scene('rrOnly')), rr = await service.run('RR', { no: 'RR-9001' }, asker);
  assert.deepEqual([rr.result, size(rr)], ['说不准全不全', [1, 0, 0]], '列不出下级不能说取全了');
  assert.deepEqual(size(await service.run('按版本', MARCH.A, asker)), [2, 5, 5], '另一条路照走');
  assert.ok(!service.platform!.able.includes('列SR') && service.platform!.able.includes('按版本查'));
  const bare = serve(scene('noVersions')).service;
  assert.equal((await bare.run('版本', { comps: [{ id: null, name: 'CloudE' }] }, asker)).result, '没有这项能力');
  assert.deepEqual(size(await bare.run('按版本', vers(['CloudE', '1.0.199.399']), asker)), [2, 2, 2], '手填的版本一样查得到');
});

test('断开：结论是没连上，每条都写原因；日志只记类别，不记报错原文和凭据', async () => {
  const source: SourceProvider = {
    getRR: () => { throw Object.assign(new Error('GET https://内网地址?token=秘密 返回 <html>'), { code: 'ECONNRESET', status: 502 }); },
    listSR: () => refs([])
  };
  const { service, logs } = serve(source), q = await service.run('RR', { no: 'RR-1' }, asker);
  assert.deepEqual([q.result, q.why, q.more], ['没连上', { 'RR-1': '没连上' }, true]);
  assert.deepEqual(logs[0], { event: 'source-error', what: '看RR', fault: '出错', ms: logs[0].ms, code: 'Error ECONNRESET 502' });
  assert.doesNotMatch(JSON.stringify(logs), /秘密|内网地址|html/);
});

test('超时：到点就不等，通知插件停手；整次也有上限，剩下的记成没取到', async () => {
  let stopped = false;
  const hang = (_: unknown, call: SourceCall) => new Promise<SourceAnswer>(
    () => call.signal.addEventListener('abort', () => { stopped = true; })
  );
  const { service, logs } = serve({ limits: { timeoutMs: 50 }, getRR: hang }),
    began = Date.now(),
    q = await service.run('RR', { no: 'RR-1' }, asker);
  assert.ok(Date.now() - began < 1000 && stopped);
  assert.deepEqual([q.result, logs[0].fault], ['没连上', '超时']);
  const late = serve(
    {
      getRR: ({ no }) => refs([{ no, name: '甲' }]),
      listSR: () => new Promise((go) => setTimeout(go, 120, refs([{ no: 'SR-1' }]))),
      listAR: () => refs([]),
      getItems: ({ nos }) => refs(nos.map((no) => sr(no)))
    },
    60
  );
  const part = await late.service.run('RR', { no: 'RR-1' }, asker);
  assert.deepEqual([part.result, part.more, part.rr.size, part.sr.size], ['取到一部分', true, 1, 0]);
});

test('不通的时候不一句句等：开头连着三次不通，后面的直接算没连上', async () => {
  let calls = 0;
  const { service } = serve({
    limits: { parallel: 1 },
    getRR: () => {
      calls++;
      throw new Error('断');
    }
  });
  const q = await service.run('刷新', { scope: 'all', rrs: Array.from({ length: 40 }, (_, index) => `RR-${index}`) }, asker);
  assert.deepEqual([q.result, calls, Object.keys(q.why).length], ['没连上', 3, 40]);
});

test('乱答：不是对象、items 不是数组、编号不能用、状态乱写，都不当真也不抛错', async () => {
  const say = async (raw: unknown) => {
    const q = await serve({ getRR: () => raw as SourceAnswer, listSR: () => ({ status: 'none' }) }).service.run(
      'RR',
      { no: 'RR-1' },
      asker
    );
    return [q.said.get('看RR{"no":"RR-1"}')!.result, q.rr.size];
  };
  const boom = { get items() { throw new Error('一读就炸'); } };
  for (const [raw, want] of [
    [undefined, ['没连上', 0]],
    ['文字', ['没连上', 0]],
    [[], ['没连上', 0]],
    [{ items: {} }, ['没连上', 0]],
    [boom, ['没连上', 0]],
    [{ status: '成功', items: [{ no: 'RR-1', name: '甲' }] }, ['说不准全不全', 1]],
    [{ status: 'constructor', items: [] }, ['说不准全不全', 0]],
    [{ status: 'complete' }, ['说不准全不全', 0]],
    [{ status: 'none', items: [{ no: 'RR-1' }] }, ['说不准全不全', 1]],
    [{ status: 'complete', items: [null, 3, { name: '没编号' }, { no: '__proto__' }, { no: 'RR-1', name: '甲' }] }, ['取到一部分', 1]],
    [{ status: 'complete', items: [{ no: 'RR-2', name: '没问它' }, { no: 'RR-1', name: '甲' }] }, ['取全了', 1]],
  ] as [unknown, unknown][]) assert.deepEqual(await say(raw), want, raw === boom ? '一读就报错' : JSON.stringify(raw));
});

test('总数对不上、记号原地打转、条数不停：都收得住', async () => {
  const list = (listSR: SourceProvider['listSR']) => serve({
    getRR: ({ no }) => refs([{ no, name: '甲' }]),
    listSR,
    getItems: ({ nos }) => refs(nos.map((no) => sr(no)))
  }).service.run('RR', { no: 'RR-1' }, asker);
  const short = await list(() => ({ status: 'complete', items: [{ no: 'SR-1' }], total: 4 }));
  assert.equal(short.said.get('列SR{"no":"RR-1"}')!.result, '取到一部分');
  const loop = await list(() => ({ status: 'complete', items: [{ no: 'SR-1' }], next: '2' }));
  assert.deepEqual([loop.said.get('列SR{"no":"RR-1"}')!.result, loop.sr.size], ['取到一部分', 1]);
  const endless = await list((_, { cursor = '0' }) => ({
    status: 'complete',
    items: Array.from({ length: 200 }, (_, index) => ({ no: `SR-${cursor}-${index}` })),
    next: String(Number(cursor) + 1)
  }));
  assert.equal(endless.said.get('列SR{"no":"RR-1"}')!.result, '取到一部分');
  assert.ok(endless.more && endless.said.get('列SR{"no":"RR-1"}')!.items.length <= 5200);
});

test('分批：按插件说的条数来，一批坏了别的批照用', async () => {
  const asked: number[] = [], known = Array.from({ length: 25 }, (_, index) => `SR-${index}`);
  const { service } = serve({
    limits: { batch: 10 },
    getRR: ({ no }) => refs([{ no, name: '甲' }]),
    getItems: ({ nos }) => {
      asked.push(nos.length);
      if (nos.includes('SR-12')) throw new Error('断');
      return refs(nos.map((no) => sr(no)));
    },
  });
  const q = await service.run('刷新', { scope: 'rr', rrs: ['RR-1'], known: { 'RR-1': known } }, asker);
  assert.deepEqual([asked.sort(), q.sr.size, Object.values(q.why).filter((why) => why === '没连上').length], [[10, 10, 5], 15, 10]);
});

test('单据上没带上级、人员、工作量的，另有接口就补；只给编号的按编号看补', async () => {
  const { service } = serve({
    findByVersion: () => refs([{ type: 'AR', no: 'AR-1' }]),
    getItems: ({ nos }) => refs(
      nos.map((no) => ({ type: no.slice(0, 2), no, name: `名 ${no}`, component: { name: 'CloudE' }, version: null }))
    ),
    getParents: ({ nos }) => refs(nos.map((no) => ({ no, parent: no === 'AR-1' ? 'SR-1' : null }))),
    getPeople: ({ nos }) => refs(nos.map((no) => ({ no, developers: [{ name: '开发 1', empNo: 'V001' }, '开发 2'] }))),
    getWork: ({ nos }) => refs(nos.map((no) => ({ no, work: { value: '3', unit: '人天', kind: '预估' } }))),
  });
  const q = await service.run('按版本', vers(['CloudE', '1.0']), asker), ar = q.ar.get('AR-1')!;
  assert.deepEqual([ar.name, ar.up, ar.dev, ar.work, ar.workKind, ar.ver], [
    '名 AR-1', 'SR-1',
    [{ name: '开发 1', empNo: 'V001' }, { name: '开发 2' }],
    3, '预估', ''
  ]);
  assert.equal(q.sr.get('SR-1')!.up, null, '补出来的上级也补它的上级');
});

test('本人的请求交给插件；别人的 pull 看不到也接不了', async () => {
  let got: SourceCall | undefined;
  const { service } = serve({
    getRR: (_, call) => {
      got = call;
      throw new Error('断');
    }
  }),
    q = await service.run('RR', { no: 'RR-1' }, asker);
  assert.deepEqual([got!.request.headers.cookie, got!.user], ['platform=秘密', { name: 'SE 1', empNo: 'V010' }]);
  assert.deepEqual([service.pullsOf('se1').has(q.id), service.pullsOf('dma').size, service.pullsOf(undefined).size], [true, 0, 0]);
  assert.equal(await service.more(q.id, { ...asker, id: 'dma' }), undefined);
  assert.doesNotMatch(JSON.stringify(service.wire(q)), /秘密/);
});

test('传给网页再还原，内容不变', async () => {
  const q = await serve(scene('normal')).service.run('按版本', MARCH.A, asker);
  assert.deepEqual(unpackPull(JSON.parse(JSON.stringify(packPull(q)))), q);
});

// R23：带总数的分了几页，断在哪一页都一样，接着取完就是取全了；真的不全的照旧说不全
test('V16 分页带总数的断了再接着取：断在头几页、最后一页都能取全；末页说不全、有缺号、总数更多、说不准的不算取全', async () => {
  const run = async (total: number | null, cut: number, last: SourceAnswer['status'] = 'complete', missing?: object[]) => {
    const asked: number[] = [];
    let broken = false;
    const { service } = serve({
      findByVersion: (_, { cursor }) => {
        const from = Number(cursor ?? 0);
        asked.push(from);
        if (from === cut && !broken) {
          broken = true;
          throw new Error('断');
        }
        const end = from === 4;
        return {
          status: end ? last : 'partial', items: [sr(`SR-${from + 1}`), sr(`SR-${from + 2}`)],
          ...total ? { total } : {}, ...end ? {} : { next: String(from + 2) }, ...end && missing ? { missing } : {}
        } as SourceAnswer;
      },
      getRR: ({ no }) => ({ status: 'complete', items: [{ no, name: '需求' }] })
    });
    let one = await service.run('按版本', vers(['CloudE', '1.0']), asker);
    if (one.more) one = (await service.more(one.id, asker))!;
    return [one.result, one.sr.size, asked.join()];
  };
  assert.deepEqual(await run(6, -1), ['取全了', 6, '0,2,4']);
  assert.deepEqual(await run(6, 2), ['取全了', 6, '0,2,2,4']);
  assert.deepEqual(await run(6, 4), ['取全了', 6, '0,2,4,4']);
  assert.deepEqual(await run(null, 2), ['取全了', 6, '0,2,2,4']);
  assert.equal((await run(6, 0))[0], '取全了');
  for (const [total, last, missing] of [[7, 'complete'], [6, 'partial'], [6, 'complete', [{ no: 'SR-9', why: 'denied' }]], [6, 'unknown']] as [number, SourceAnswer['status'], object[]?][])
    assert.notEqual((await run(total, 2, last, missing))[0], '取全了', `${total} ${last} ${missing?.length}`);
});
