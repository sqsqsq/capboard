// 平台来源的各种情况，每种该写什么、不该写什么
import {
  C, CB, D, J, T, eq, fresh, go, has, list, lookRR, lookVer, no, noBadText, ok, plans, st, t, type Change, type Seen
} from './support/plan-check.ts';
import { newVers } from './support/plan-samples.ts';
import { objs } from './support/plan-line.ts';
import type { Row, Ver } from '../src/plan/pull.ts';
import type { Id, Receipt, State } from '../src/plan/types.ts';

CB.store.reset();
fresh();
go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
type LookVer = ReturnType<typeof lookVer>;
type Look = ReturnType<typeof lookRR> | LookVer;
type Scope = { scope: 'all' | 'rr' | 'shift'; id?: Id };
const ask = <P extends Parameters<typeof CB.pull.start>[1]>(type: string, p: P) => ({ ...p, pullId: CB.pull.start(type, p)!.id }),
  orphans = () => CB.q.orphans().map(r => r.no).sort(),
  dem = (rr: string) => list(st().demands).find(d => d.rr === rr),
  cnt = (L: LookVer) => [L.counts.rr, L.counts.sr, L.counts.ar, L.orphans.length],
  ref = (compText: string, no: string) => ({ refs: [{ compText, no }] });
// 平台这会儿改了一个字段，或者少给一个。一条都没改到，后面说的“没有变化”就不算数
const twist = <X>(f: (r: Row) => void, body: () => X): X => {
  const real = CB.data.platform;
  let hit = 0;
  CB.data.platform = (...a) => {
    const r = real(...a);
    r.items = r.items.map(x => {
      const k = { ...x } as Row;
      f(k);
      if (J(k) !== J(x)) hit++;
      return k;
    });
    return r;
  };
  try {
    const x = body();
    ok(hit, '一条都没改到');
    return x;
  } finally {
    CB.data.platform = real;
  }
};
const deaf = (body: () => void): void => {
  const real = CB.data.platform;
  CB.data.platform = () => { throw new Error('不该再去问平台'); };
  try {
    body();
  } finally {
    CB.data.platform = real;
  }
};
const bring = (rr: string, set: Change<'import.rr'> = {}) => go('se1', 'import.rr', { rrNo: rr }, set);
t('N2 同一个版本号，部件不同就是两个版本；共用的那份只有一条', () => {
  fresh();
  const v = (name: string, no: string) => list(st().versions).filter(x => st().components[x.componentId].name === name && x.no === no);
  eq([v('AndroidForB', '2.0.30.300').length, v('AndroidForC', '2.0.30.300').length, v('CloudE', '1.0.199.399').length], [1, 1, 1]);
  ok(v('AndroidForB', '2.0.30.300')[0].id !== v('AndroidForC', '2.0.30.300')[0].id);
  const use = (id: Id) => list(st().shifts).filter(k => k.maps.some(m => m.versionId === id)).map(k => k.id).sort();
  eq(use(v('CloudE', '1.0.199.399')[0].id), ['ta-3', 'tb-3']);
  for (const shiftId of ['ta-3', 'tb-3']) go('se1', 'import.version', { shiftId });
  eq([v('AndroidForB', '2.0.30.300').length, v('CloudE', '1.0.199.399').length], [1, 1]);
  eq(st().srs['SR-9003'].versionId, v('AndroidForB', '2.0.30.300')[0].id);
  const id = (n: string) => list(st().components).find(k => k.name === n)!.id,
    far = (n: string) => (CB.pull.vers([id(n)]).items as Ver[]).find(k => k.no === '2.0.30.300')!.id;
  ok(far('AndroidForB') !== far('AndroidForC'), '分别列两个部件的版本，看得出是两个');
  eq(CB.pull.comps('2.0.30.300').items, [], '平台不能按版本号横着搜所有部件');
});
t('N11 都给得了：几条路都通，确实没有才写没有', () => {
  fresh();
  ok(Object.values(CB.source.caps()).every(Boolean));
  eq(cnt(lookVer({ shiftId: 'ta-3' })), [2, 5, 5, 0]);
  eq(cnt(lookVer({ shiftId: 'tb-3' })), [2, 3, 3, 0]);
  eq(cnt(lookVer({ shiftId: 'tc-3' })), [3, 5, 6, 1]);
  const L = lookRR('RR-9006');
  eq([L.ok, L.srs.length, L.none], [true, 0, true]);
  has(L.line, 'DevOps 确认暂无下级 SR');
  has(go('pm1', 'import.rr', { rrNo: 'RR-9006' }, { isNew: true }).changes.join(), 'DevOps 确认暂无下级 SR');
  has(CB.q.demand(dem('RR-9006')!.id)!.tree.line, 'RR-9006 下暂无 SR（DevOps 已确认）');
  has(go('dm', 'source.refresh', { scope: 'all' }).title, '未发现变化');
  has(st().refresh.last!.text, '已取得全部数据，已核对');
});
t('N11 列不出版本：手填部件和版本照样查得到，A、B 共用一份，两个 Android 不串', () => {
  fresh('nover');
  eq([CB.source.caps().搜部件, CB.source.caps().列版本, CB.source.caps().按版本查], [false, false, true]);
  eq(CB.pull.comps('Android').result, '没有这项能力');
  eq(CB.pull.vers(['c-and']).result, '没有这项能力');
  eq(lookVer(ref('CloudE', '1.0.199.399')).rrs.map(g => g.no).sort(), ['RR-9001', 'RR-9002']);
  const b = lookVer(ref('AndroidForB', '2.0.30.300')),
    c = lookVer(ref('AndroidForC', '2.0.30.300')),
    sr = (L: LookVer) => L.rrs.flatMap(g => g.srs.map(r => r.no)).sort();
  ok(sr(b).includes('SR-9003') && !sr(b).includes('SR-9004'));
  ok(sr(c).includes('SR-9004') && !sr(c).includes('SR-9003'));
  has(go('se1', 'import.version', ref('WearForD', '3.0.31.100'), { manage: ['SR-9018'] }).changes.join(), '表盘');
  const mine = () => list(st().versions).filter(v => v.no === '3.0.31.100').map(v => v.id), was = mine();
  eq(was.length, 1);
  CB.store.setSourceMode('normal');
  st().versions[was[0]].srcId = null;
  const pullId = CB.pull.vers([st().versions[was[0]].componentId]).id;
  go('se1', 'dir.refresh', { pullId, picks: newVers(pullId) });
  eq(mine(), was, '以后对上平台的，不多出一条');
  ok(st().versions[was[0]].srcId);
});
t('N11 只看得到 RR 自己：写还没核实，不写没有；同一条按版本查得到，归进同一条', () => {
  fresh('rronly');
  const L = lookRR('RR-9001');
  eq([L.ok, L.srs.length, L.none], [true, 0, false]);
  has(L.line, '待核实');
  ok(!/没有 SR|暂无下级|确认/.test(L.line));
  bring('RR-9001');
  const id = dem('RR-9001')!.id;
  has(CB.q.demand(id)!.tree.line, '待核实');
  go('se1', 'import.version', { shiftId: 'ta-3' });
  eq(list(st().demands).filter(d => d.rr === 'RR-9001').length, 1);
  eq(st().srs['SR-9002'].demandId, id);
  const r = go('dm', 'source.refresh', { scope: 'all' });
  eq(r.tone, 'ok');
  has(r.changes.join(), '待核实');
  ok(!/取全|取得全部|全部数据/.test(st().refresh.last!.text));
});
t('N11 上级有的看不到：三种原因分开写，都先记着；看得到了就归进去，不重复', () => {
  fresh('noauth');
  const L = lookVer({ shiftId: 'tc-3' });
  eq(cnt(L), [1, 4, 6, 3]);
  const w = Object.fromEntries(L.orphans.map(o => [o.no, o.text]));
  has(w['AR-9012'], '当前账号无权查看上级 SR-9012');
  has(w['SR-9013'], '当前账号无权查看上级 RR-9009');
  has(w['SR-9014'], '未填写上级');
  const n = list(st().demands).length;
  go('se1', 'import.version', { shiftId: 'tc-3' });
  eq(list(st().demands).length, n, '看不到上级的不建需求');
  eq(orphans(), ['SR-9012', 'SR-9013', 'SR-9014']);
  eq(list(st().tasks).filter(k => k.arNos.some(a => ['AR-9012', 'AR-9013', 'AR-9014'].includes(a))), [], '不进待办和排期');
  CB.store.setSourceMode('normal');
  go('se1', 'import.version', { shiftId: 'tc-3' });
  eq(orphans(), ['SR-9014']);
  eq(
    [st().srs['SR-9012'].name, st().demands[st().srs['SR-9012'].demandId!].rr, st().srs['SR-9013'].demandId === dem('RR-9009')!.id],
    ['断网续传接口', 'RR-9008', true]
  );
  const k = objs();
  go('se1', 'source.refresh', { scope: 'shift', id: 'tc-3' });
  eq([objs().sr, objs().ar], [k.sr, k.ar]);
  // 人指过的，以后平台给了别的上级，不自动搬
  go('se1', 'up.bind', { nos: ['SR-9014'] }, { demandId: 'D1' });
  eq([orphans(), st().srs['SR-9014'].demandId], [[], 'D1']);
  twist(
    r => {
      if (r.no === 'SR-9014') r.up = 'RR-9001';
    },
    () => go('se1', 'source.refresh', { scope: 'all' })
  );
  eq(st().srs['SR-9014'].demandId, 'D1');
  ok(list(st().diffs).some(q => q.kind === '归属' && q.no === 'SR-9014' && q.status === '等处理'));
});
t('N11 引入过的，看不到了再引入、再刷新：不丢、不当删了', () => {
  fresh();
  go('se1', 'import.version', { shiftId: 'tc-3' });
  const k = objs(), d = st().srs['SR-9012'].demandId;
  CB.store.setSourceMode('noauth');
  eq(lookVer({ shiftId: 'tc-3' }).orphans.map(o => o.no), ['SR-9014'], '看板上记过上级的，用看板的');
  go('se1', 'source.refresh', { scope: 'all' });
  ok(k.sr.every(n => st().srs[n]) && k.ar.every(n => st().ars[n]));
  eq([objs().k, st().srs['SR-9012'].demandId], [k.k, d]);
  eq(st().srs['SR-9012'].missing, '无权查看', '记下来的话别人也会看到，不说“你”');
});
t('B1 查不到的写没查到，不写没有；同一句话只说一次', () => {
  for (const m of [undefined, 'noauth', 'unsure']) {
    fresh(m);
    CB.store.setMe('se1');
    const L = lookRR('RR-9999');
    eq([L.ok, L.none, L.counts.sr, L.counts.ar], [false, undefined, null, null]);
    eq(L.reason, '未查到 RR-9999，可能是编号有误，也可能是当前账号无权查看。可仅登记 RR 号');
    const pv = CB.act.preview('import.rr', CB.act.form('import.rr', ask('import.rr', { rrNo: 'RR-9999' })).vals);
    eq(pv.errors, [{ field: 'name', text: '仅登记编号时，请填写需求名称' }]);
    const pb = CB.act.preview(
      'demand.bindRR', CB.act.form('demand.bindRR', ask('demand.bindRR', { demandId: 'D10', rrNo: 'RR-9999' })).vals
    );
    eq([pb.warnings, pb.changes.filter(x => x === '本次仅登记 RR 号，后续刷新时再获取 SR、AR').length], [[], 1], '预览里只说一次');
    const V = lookVer(ref('CloudE', '9.9.9'));
    eq([V.line, V.gaps, V.counts.ar], ['按“CloudE 9.9.9”未查到匹配记录，请核对 DevOps 中的部件名称和版本号', [], null]);
    eq([CB.pull.comps('谁也不叫这个').result, CB.pull.vers([{ id: null, name: '谁也不叫这个' }]).result], ['说不准全不全', '说不准全不全']);
  }
  fresh();
  const V = lookVer({ refs: [{ compText: 'CloudE', no: '9.9.9' }, { compText: 'CloudF', no: '2.3.4.5' }] });
  ok(V.rrs.length);
  eq(V.gaps, ['按“CloudE 9.9.9”未查到匹配记录，请核对 DevOps 中的部件名称和版本号'], '一部分没查到的也要说');
  ok(!/取全|取得全部|全部数据/.test(V.result));
});
t('G1、G2 上级待核实的：写清谁查的；看得到了刷新就认出来，还是看不到的留着原因，没连上的不改；补上以后标题照实写', () => {
  fresh('noauth');
  go('se1', 'import.version', { shiftId: 'tc-3' });
  const r = (no: string) => st().srs[no], who = (no: string) => [r(no).up, r(no).upGot!.by, r(no).why];
  eq([who('SR-9013'), who('SR-9012')], [['没权限', 'se1', undefined], ['没取到', 'se1', '没权限']]);
  eq(r('SR-9012').name, '无权查看的 SR（断网续传接口的上级）');
  CB.store.setSourceMode('down');
  go('se2', 'source.refresh', { scope: 'all' });
  eq([who('SR-9013'), who('SR-9012')], [['没权限', 'se1', undefined], ['没取到', 'se1', '没权限']], '没连上的不改');
  CB.store.setSourceMode('noauth');
  go('se2', 'source.refresh', { scope: 'all' });
  eq([who('SR-9013'), who('SR-9012')], [['没权限', 'se2', undefined], ['没取到', 'se2', '没权限']], '别人也看不到，原因一样，记最近这次');
  CB.store.setSourceMode('normal');
  const k = go('se2', 'source.refresh', { scope: 'all' });
  has(k.title, '2 条的上级已可查看');
  has(k.changes.join(), 'RR-9009 接口限流');
  eq([[r('SR-9013').up, r('SR-9013').upName, r('SR-9013').upGot!.by], [r('SR-9012').up, r('SR-9012').upName, r('SR-9012').name]], [
    ['有', '接口限流', 'se2'],
    ['有', '断网续传', '断网续传接口']
  ]);
  eq(orphans(), ['SR-9012', 'SR-9013', 'SR-9014'], '只认出来，不替人引入');
  has(go('se2', 'source.refresh', { scope: 'all' }).title, '未发现变化');
  const kept = () => ['SR-9012', 'SR-9013'].map((no) => !!st().srs[no].managed);
  eq(kept(), [false, false]);
  const got = go('se1', 'import.version', { shiftId: 'tc-3' });
  eq([got.title, kept()], ['已引入 2 条需求（2 个 SR、2 个 AR），2 个 SR 已归入需求', [true, true]]);
  has(got.changes.join('；'), '此前已记录、本次纳入管理：');
});
t('G3 看过的每条 RR 各记一笔；没连上的、没看到的不算；只按版本查到的写明', () => {
  fresh();
  const at = (no: string) => st().refresh.at[`rr:${no}`];
  go('dm', 'source.refresh', { scope: 'all' });
  eq([at('RR-1042').on, at('RR-1042').by, at('RR-1042').part], [st().today, 'dm', '全部']);
  go('se1', 'import.version', { shiftId: 'ta-3' });
  eq([at('RR-9001').via, at('RR-9001').none], ['版本', false]);
  go('se1', 'source.refresh', { scope: 'rr', id: dem('RR-9001')!.id });
  eq([at('RR-9001').via, at('RR-9001').part], [undefined, '全部']);
  go('se1', 'import.version', { shiftId: 'tb-3' });
  eq(at('RR-9001').via, undefined, '取得更全的那一笔不被盖掉');
  fresh('missing');
  go('dm', 'source.refresh', { scope: 'all' });
  eq([at('RR-9003').on, at('RR-1042').on, at('RR-1042').part], [D(3, 1), st().today, '部分']);
  fresh('down');
  go('dm', 'source.refresh', { scope: 'rr', id: 'D1' });
  eq(at('RR-1042').on, D(3, 1), '没连上的不算取过');
  fresh();
  go('pm1', 'import.rr', { rrNo: 'RR-7777' }, { name: '离线试走' });
  eq(
    [at('RR-7777').on, at('RR-7777').by, at('RR-7777').miss, CB.q.demand(dem('RR-7777')!.id)!.tree.last.miss],
    [st().today, 'pm1', '未查到', '未查到'],
    '查过、没查到，也记哪天查的'
  );
  go('dm', 'source.refresh', { scope: 'all' });
  eq([at('RR-7777').by, at('RR-7777').miss], ['dm', '未查到']);
  has(CB.act.form('source.refresh', { scope: 'rr', id: dem('RR-7777')!.id }).now[0], '结果：未查到');
  fresh('noauth');
  go('se1', 'import.rr', { rrNo: 'RR-9009' }, { name: '接口限流' });
  eq(at('RR-9009').miss, '无权查看 RR 本身');
  CB.store.setSourceMode('normal');
  go('se1', 'source.refresh', { scope: 'all' });
  eq([at('RR-9009').miss, at('RR-9009').part], [undefined, '全部']);
  fresh('down');
  go('se1', 'import.rr', { rrNo: 'RR-9009' }, { name: '接口限流' });
  eq(at('RR-9009'), undefined, '没连上的不算查过');
});
t('R39 先记成上级待核实、看得到以后再引入，和直接引入是同一份；再刷新不重复', () => {
  const all = (no: string) => {
    const s = st(), d = dem(no)!, at = (l: Id[]) => l.map(i => s.targets[i]).map(g => [g.trainId, CB.calc(s).wantShift(g.id).shiftId]);
    return J({
      task: list(s.tasks).filter(k => k.demandId === d.id).map(k => [
        k.phase, k.name, s.versions[k.versionId!]?.no, k.arNos, k.srNo, k.refPd, k.suggest,
        at(k.serves),
        CB.q.task(k.id)!.dueText
      ]),
      sr: list(s.srs).filter(r => r.demandId === d.id).map(r => [r.no, r.managed, r.up, at(r.serve)]),
      ar: list(s.ars).filter(a => s.srs[a.srNo!]?.demandId === d.id).map(a => [a.no, a.managed, a.up])
    });
  };
  const wait = () => {
    fresh('noauth');
    go('se1', 'import.version', { shiftId: 'tc-3' });
    eq(list(st().srs).filter(r => ['SR-9013', 'SR-9012'].includes(r.no)).map(r => r.demandId), [null, null]);
    CB.store.setSourceMode('normal');
  },
    byRr = (no: string) => go('se1', 'import.rr', { rrNo: no }, { isNew: true }),
    byVer = () => go('se1', 'import.version', { shiftId: 'tc-3' });
  for (const no of ['RR-9009', 'RR-9008'])
    for (const bring1 of [byRr, byVer])
      for (const again of [true, false]) {
        fresh();
        bring1(no);
        const a = all(no), k = JSON.parse(a);
        eq(
          [
            k.task.length,
            k.task[0][2],
            k.task[0][3].length,
            k.task[0][5] > 0,
            /^提测截止日 3 月 \d+ 日/.test(k.task[0][8]),
            k.ar.every((r: unknown[]) => r[1])
          ],
          [2, '2.3.4.5', 1, true, true, true]
        );
        wait();
        if (again) go('se1', 'source.refresh', { scope: 'all' });
        if (bring1 === byRr) eq(lookRR(no).srs.map(r => [r.manage, r.ars.every(k => k.manage)]), [[true, true]], '默认都勾上');
        bring1(no);
        eq(all(no), a, no);
        const n = list(st().tasks).length, r = go('dm', 'source.refresh', { scope: 'all' });
        if (again) has(r.title, '未发现变化');
        eq([all(no), list(st().tasks).length], [a, n], '再刷新不重复');
      }
  // 刷新时自动归进已有需求：都等 SE 放进内容，放进去以后也一样
  const put = () => {
    go('se1', 'source.refresh', { scope: 'all' });
    go('se1', 'diff.handle', { diffId: list(st().diffs).find(q => q.kind === '新增 SR' && q.no === 'SR-9013')!.id }, { how: '放进内容' });
    return all('RR-9009');
  };
  fresh('noauth');
  go('se1', 'import.rr', { rrNo: 'RR-9009' }, { name: '接口限流' });
  CB.store.setSourceMode('normal');
  const a = put();
  eq(JSON.parse(a).task.map((k: unknown[]) => k[2]), ['2.3.4.5', '2.3.4.5']);
  wait();
  CB.store.setSourceMode('unsure');
  go('se1', 'import.rr', { rrNo: 'RR-9009' }, { name: '接口限流' });
  CB.store.setSourceMode('normal');
  eq(put(), a);
});
t('R40 引入的和只记下的分开说；刷新一个班次，预览和记录是同一个数', () => {
  fresh();
  CB.store.setMe('se1');
  const off = lookVer({ shiftId: 'tb-3' })
    .rrs.flatMap(g => g.srs)
    .flatMap(r => [r.no, ...r.ars.map(a => a.no)])
    .filter(k => !['SR-9004', 'AR-9004'].includes(k)),
    r = go('se1', 'import.version', { shiftId: 'tb-3' }, { manage: off });
  eq(r.title, '已引入 1 条需求（1 个 SR、1 个 AR）');
  has(r.changes.join('；'), '引入，暂不纳入管理：1 个 SR、1 个 AR');
  eq([st().srs['SR-9004'].managed, st().ars['AR-9004'].managed], [false, false]);
  fresh();
  const n = go('se1', 'import.rr', { rrNo: 'RR-9001' }, { isNew: true, manage: ['SR-9001', 'AR-9001'] }).changes.join('；');
  has(n, '引入并纳入管理：1 个 SR、1 个 AR');
  has(n, '引入，暂不纳入管理：3 个 SR');
  ok(!/暂不纳入管理/.test(go('se1', 'import.rr', { rrNo: 'RR-9009' }, { isNew: true }).changes.join()));
  const scopes: [mode: string, p: Scope][] = [
    ['newAr', { scope: 'shift', id: 'am-9.3' }],
    ['normal', { scope: 'all' }],
    ['missing', { scope: 'all' }],
    ['newAr', { scope: 'rr', id: 'D1' }]
  ];
  for (const [m, p] of scopes) {
    fresh(m);
    CB.store.setMe('dm');
    const q = CB.pull.refresh(p)!, k = CB.act.form('source.refresh', { ...p, pullId: q.id }).opts.pull!.seen;
    ok(CB.act.commit('source.refresh', { ...p, pullId: q.id }).ok);
    has(st().refresh.runs[0].text, `已核对 ${k} 条记录`);
  }
});
t('G5 列不出 AR：不报个数，写下面的 AR 还没核实；平台明说没有的才不写', () => {
  const m = CB.data.sourceModes.find(k => k.id === 'normal')!;
  m.no = ['列AR'];
  try {
    fresh();
    const L = lookRR('RR-9001');
    eq([L.counts.sr, L.counts.ar], [4, null]);
    eq(L.line, 'RR-9001 消息同步：已取得 4 个 SR。下级 AR 待核实');
    eq(L.srs.map(r => r.arNote), Array(4).fill('下级 AR 待核实'));
    bring('RR-9001', { isNew: true });
    eq([CB.source.arNote(st(), 'SR-9001', st().srs['SR-9001'].arNone), st().srs['SR-9001'].arNone], ['下级 AR 待核实', false]);
  } finally {
    delete m.no;
  }
  fresh();
  const L = lookRR('RR-9007');
  eq([L.counts.ar, L.srs[0].arNote], [0, '']);
  bring('RR-9007');
  eq(st().srs['SR-9011'].arNone, true);
});
t('工作量的单位：“人·天”“人天”都写人天，认不出的照原样，没写的注明；只是写法变了不算变化', () => {
  fresh();
  const w = (no: string) => lookRR(no).srs.flatMap(r => r.ars).map(a => a.workText);
  eq(w('RR-9001').sort(), ['2 人天', '2 人天', '3 人天', '7 人天']);
  has(w('RR-9002').join(), '12（单位未注明）');
  eq([['人 天'], ['人・天'], ['人时'], ['']].map(([unit]) => CB.source.workText({ work: 5, unit })), ['5 人天', '5 人天', '5 人时', '5（单位未注明）']);
  eq(CB.source.workText({}), '没写');
  bring('RR-9001', { isNew: true });
  twist(
    r => {
      if (r.no === 'AR-9002') r.unit = '人天';
    },
    () => has(go('dm', 'source.refresh', { scope: 'all' }).title, '未发现变化')
  );
});
t('G7 AR 上写了几个人：各认各的，分开写；都在一个组就先选它，不在一个组的空着', () => {
  const people = (l: string[]) => (body: () => void) => twist(r => {
    if (r.no === 'AR-9012') r.dev = l.map(name => ({ name }));
  }, body),
    row = () => lookRR('RR-9008').srs[0].ars[0],
    sug = () => list(st().tasks).find(k => k.arNos.includes('AR-9012') && k.phase === '开发')!.suggest;
  fresh();
  eq([row().peopleText, row().dev.map(k => k.id)], ['开发 5、开发 7', ['dev5', 'dev7']]);
  bring('RR-9008', { isNew: true });
  eq([sug()!.names, sug()!.groupId], [['开发 5', '开发 7'], 'gsv']);
  has(go('dm', 'source.refresh', { scope: 'all' }).title, '未发现变化');
  people(['开发 7', '开发 5'])(() => has(go('dm', 'source.refresh', { scope: 'all' }).title, '未发现变化'));
  people(['开发 5', '开发 1'])(() => { ok(!/未发现变化/.test(go('dm', 'source.refresh', { scope: 'all' }).title)); });
  eq(sug()!.groupId, null, '不在一个组，空着请 SE 选');
  eq(list(st().diffs).find(q => q.no === 'AR-9012' && q.kind === '人员')!.to, '开发 1、开发 5');
  fresh();
  people(['开发 5', '开发 12', '外部 B'])(() => {
    eq(row().peopleText, '开发 5、开发 12（2 人同名，由组长分配时确认）、外部 B（不在名单中）');
    bring('RR-9008', { isNew: true });
    eq(sug()!.groupId, 'gsv', '认上的只有一个组');
  });
});
t('X2 说不清全不全：引入、关联、刷新、选版本走一遍，没有一句说死', () => {
  fresh('unsure');
  const said: string[] = [],
    note = (r: Receipt): Receipt => {
      said.push(r.title, ...r.changes);
      return r;
    },
    look = (L: Look) => said.push(L.line, ...L.gaps, ...('orphans' in L ? L.orphans : []).map(o => o.text));
  for (const n of ['RR-9001', 'RR-9006', 'RR-9007', 'RR-9009', 'RR-9999']) look(lookRR(n));
  for (const shiftId of ['ta-3', 'tc-3', 'am-9.3']) look(lookVer({ shiftId }));
  note(go('se1', 'import.rr', { rrNo: 'RR-9001' }, { isNew: true }));
  note(go('se1', 'import.rr', { rrNo: 'RR-9006' }, { isNew: true }));
  note(go('pm1', 'demand.bindRR', { demandId: 'D10', rrNo: 'RR-1103' }));
  note(go('se1', 'import.version', { shiftId: 'tc-3' }));
  const was = J([plans(), objs()]), r = note(go('dm', 'source.refresh', { scope: 'all' }));
  eq(J([plans(), objs()]), was);
  has(r.title, '未发现变化');
  has(r.changes.join(), 'DevOps 是否还有其他新增项待核实');
  eq(st().refresh.gaps, [], '看不到的上级已经在待核实里，不再算少回来');
  note(go('se1', 'source.refresh', { scope: 'shift', id: 'am-9.4' }));
  note(go('dm', 'source.refresh', { scope: 'rr', id: 'D1' }));
  said.push(
    CB.q.demand(dem('RR-9006')!.id)!.tree.line, CB.q.source().line,
    ...st().refresh.runs.filter(k => k.id !== 'Q0').map(k => k.text)
  );
  eq(said.filter(t => /确实|确认暂无|暂无下级|DevOps [上中]?没有|取全了|都取到|取得全部|全部数据|没返回|未返回|少回来|(^|[^0-9])0 [个条项]/.test(t)), []);
  ok(said.includes('SR-9013：未查到上级 RR-9009，待核实'));
  fresh('unsure');
  note(go('se1', 'import.rr', { rrNo: 'RR-9009' }, { name: '接口限流' }));
  const n = go('se1', 'source.refresh', { scope: 'rr', id: dem('RR-9009')!.id });
  has(n.changes.join(), '未查到 RR-9009。看板中的记录均保留');
  has(n.title, '1 条未查到');
  ok(!/没返回|未返回|未取得|少回来/.test(J([n, st().refresh.gaps, st().refresh.runs])));
  fresh();
  has(lookVer({ shiftId: 'am-9.3' }).orphans.map(o => o.text).join(), '未取得上级 SR-2299', '平台明说少给了哪条的，照旧');
  fresh('noauth');
  eq(lookVer({ shiftId: 'tc-3' }).orphans.find(o => o.no === 'SR-9013')!.text, 'SR-9013：当前账号无权查看上级 RR-9009');
  fresh('unsure');
  CB.store.setMe('dma');
  const q = CB.pull.vers(['c-cle']);
  eq([q.result, q.items.length], ['说不准全不全', 3]);
  eq(CB.pull.comps('Cloud').result, '说不准全不全');
  ok(go('se1', 'dir.refresh', { pullId: q.id, picks: newVers(q.id).slice(0, 1) }));
});
t('第 12 节第 2 行 看不到 RR 自己，也列一次下级；先登记号，刷新带得进来', () => {
  for (const [m, w] of [['noauth', '当前账号无权查看'], ['unsure', '未查到']]) {
    fresh(m);
    eq(lookRR('RR-9009').reason, `${w} RR-9009 本身，但已取得其下级 1 个 SR。请先登记 RR 号并填写需求名称，刷新后可引入这些 SR`);
    go('se1', 'import.rr', { rrNo: 'RR-9009' }, { name: '接口限流' });
    const id = dem('RR-9009')!.id;
    has(lookRR('RR-9009').reason, '看板中已有“接口限流”，刷新后可引入这些 SR');
    go('se1', 'source.refresh', { scope: 'rr', id });
    eq([st().srs['SR-9013'].demandId, !!st().ars['AR-9013']], [id, true], m);
  }
});
t('N11 这次没取全：少回来的和没连上的分开写，能接着取', () => {
  fresh('missing');
  const seen = (id: Id) => {
    const L = CB.q.lookup(id);
    ok(L && 'srs' in L, '查的是 RR');
    return L;
  };
  const q = CB.pull.rr('RR-9001'), L = seen(q.id);
  eq([L.srs.length, L.more], [3, true]);
  eq(L.gaps, ['RR-9001 下有 1 条未取得']);
  has(L.line, '仅取得部分数据');
  const L3 = lookRR('RR-9003');
  eq(L3.ok, false);
  has(L3.reason, '无法连接 DevOps');
  const m = CB.pull.more(q.id)!;
  eq([seen(m.id).srs.length, seen(m.id).gaps.length], [4, 0]);
  fresh();
  for (const r of ['RR-9001', 'RR-9003']) bring(r, { isNew: true });
  CB.store.setSourceMode('missing');
  const p = plans(), k = objs().k, r = go('se1', 'source.refresh', { scope: 'all' }), at = st().refresh.last!;
  eq([plans(), objs().k], [p, k]);
  for (const w of ['2 条未取得', '1 条因连接中断未取得']) has(at.text, w);
  ok(!/取全了|取得全部|全部数据/.test(at.text + r.title));
  ok(at.more);
  ok(CB.q.demand(dem('RR-9001')!.id)!.tree.gaps.length > 0, '哪条需求缺的，说得出');
  CB.store.setMe('se1');
  const go2 = CB.pull.refresh({ scope: 'all' }, true)!;
  eq(CB.act.commit('source.refresh', { scope: 'all', id: null, pullId: go2.id }).ok, true);
  eq([st().refresh.gaps, st().refresh.last!.result], [[], '取全了']);
});
t('N11 连不上：不算取过，留着上次的；版本用看板记过的', () => {
  fresh('down');
  has(lookRR('RR-1042').reason, '无法连接 DevOps');
  has(lookVer({ shiftId: 'am-9.3' }).reason, '无法连接 DevOps');
  const was = J(st().refresh.last), r = go('dm', 'source.refresh', { scope: 'all' });
  has(r.title, '无法连接 DevOps');
  eq(J(st().refresh.last), was);
  ok(CB.q.source().fail && CB.q.sourceVersions().length > 0);
  no('无法连接 DevOps', 'se1', 'import.version', { shiftId: 'am-9.3' });
  go('pm1', 'import.rr', { rrNo: 'RR-9001' }, { name: '消息同步' });
  eq(dem('RR-9001')!.name, '消息同步', '只登记编号也行');
});
t('N11 多了 SR、AR：新的进来，已有的不重建；AR 先给 SE，不直接派给组长', () => {
  fresh();
  const k = objs();
  CB.store.setSourceMode('newAr');
  const r = go('se1', 'source.refresh', { scope: 'all' });
  ok(st().srs['SR-2230'] && st().ars['AR-5131']);
  const a = list(st().tasks).filter(q => q.arNos.includes('AR-5131'));
  eq(a.map(q => [q.groupId, q.reply, q.suggest!.groupId]), [[null, null, 'gcl']]);
  const lead = st().groups.gcl.leadId!;
  ok(!r.notified.includes(lead) && r.notified.includes('se2'));
  eq(objs().k, k.k + list(st().tasks).filter(q => !q.groupId).length);
});
t('B2 刷新带进新 AR：已有任务的日子、人、等谁先做完，一个都不变；预览里也不写谁的人数变了', () => {
  const scopes: Scope[] = [{ scope: 'all' }, { scope: 'rr', id: 'D1' }];
  for (const scope of scopes) {
    fresh('newAr');
    const s0 = st(),
      old = list(s0.tasks).map(k => k.id),
      look = (s: Seen) => {
        const c = CB.calc(s);
        return old.map(i => [i, c.task[i]?.end, s.tasks[i].people, s.tasks[i].count, s.tasks[i].after, s.tasks[i].plan, s.tasks[i].state]);
      },
      was = look(s0);
    const v = CB.act.form('source.refresh', { ...ask('source.refresh', scope), pullId: CB.pull.refresh(scope)!.id }).vals,
      pv = CB.act.preview('source.refresh', v);
    eq(pv.changes.filter(t => /→|超出/.test(t)), []);
    has(pv.changes.join(), '看板中的计划、分配和进度不变');
    go('se1', 'source.refresh', scope);
    ok(list(st().tasks).length > old.length, '新 AR 的任务进来了');
    eq(look(st()), was);
  }
});
t('N11 版本、人员、归属变了：写原来和现在，计划和分配不动；AR 换上级也提出来', () => {
  fresh('version');
  const p = plans();
  go('dm', 'source.refresh', { scope: 'all' });
  eq(plans(), p);
  ok(list(st().diffs).some(q => q.no === 'SR-2204' && q.from === 'V9.3' && q.to === 'V9.4'));
  fresh('people');
  const who = J(T('K102'));
  go('dla', 'source.refresh', { scope: 'all' });
  eq(J(T('K102')), who);
  ok(list(st().diffs).some(q => q.kind === '工作量') && list(st().diffs).some(q => q.kind === '人员'));
  fresh();
  bring('RR-9002', { isNew: true });
  bring('RR-9001', { isNew: true });
  CB.store.setSourceMode('parent');
  go('se1', 'source.refresh', { scope: 'all' });
  const q = (n: string) => list(st().diffs).find(x => x.kind === '归属' && x.no === n);
  eq([q('AR-9006')!.from, q('AR-9006')!.to, q('SR-2207')!.to], ['SR-9006', 'SR-9003', 'RR-1125']);
  eq(st().ars['AR-9006'].srNo, 'SR-9006', '没人点以前不动');
  go('se1', 'diff.handle', { diffId: q('AR-9006')!.id }, { how: '按新的' });
  eq(st().ars['AR-9006'].srNo, 'SR-9003');
});
t('平台带来的工作先到 SE 手上：带着建议的组，SE 发下去组长才有待办，不说“不用你们做了”', () => {
  fresh();
  bring('RR-9001', { isNew: true });
  const d = dem('RR-9001')!,
    home = (who: Id, code: string) => CB.homeFor(C(), who).filter(i => i.code === code && J(i).includes(d.id)).length,
    dev = () => list(st().tasks).filter(k => k.demandId === d.id && k.phase === '开发');
  eq(dev().map(k => k.groupId), [null, null, null, null]);
  eq([home('se1', 'split'), home('dla', 'reply')], [1, 0]);
  eq(dev().map(k => k.name).sort(), ['同步接口', '同步界面 AndroidForB', '同步界面 AndroidForC', '同步界面 IOSForA'].sort(), '同名的带上部件');
  const n = st().notices.length, r = go('se1', 'work.split', { demandId: d.id });
  ok(dev().every(k => k.groupId));
  ok(!/任务已取消|取消任务|不再分配/.test(J(st().notices.slice(n))));
  ok(r.notified.includes('dla') && r.notified.includes('dlb'));
  eq(home('se1', 'split'), 0);
});
t('N3 从 B 按版本查：只给 A 用的看得到，默认不勾、不算 B 的；从 A 查就勾上', () => {
  // 样例里已经登记了 RR-9002，这里当它还没引入
  const forget = () => {
    const s = st();
    s.demands.D21.rr = 'RR-0002';
    for (const n of ['SR-9005', 'SR-9017']) delete s.srs[n];
    for (const n of ['AR-9005', 'AR-9017']) delete s.ars[n];
    Object.assign(s.tasks.K2101, { srNo: null, arNos: [] });
  };
  fresh();
  forget();
  CB.store.setMe('se1');
  const f = (shiftId: Id) => {
    const p = { shiftId };
    return CB.act.form('import.version', { ...p, pullId: CB.pull.versions(p).id });
  },
    b = f('tb-3'),
    g = (no: string) => b.opts.lookup!.rrs.find(r => r.no === no);
  eq([g('RR-9002')!.here, g('RR-9001')!.here], [false, true]);
  has(g('RR-9002')!.hereText, '该需求仅用于 A');
  has(g('RR-9002')!.hereText, 'B · 3 月班');
  ok(!b.vals.manage.includes('SR-9005') && !b.vals.manage.includes('AR-9005') && b.vals.manage.includes('SR-9004'));
  eq(b.vals.serveTrains['SR-9001'], ['ta', 'tb']);
  eq(b.opts.lookup!.result, '取全了');
  go('se1', 'import.version', { shiftId: 'tb-3' });
  ok(!dem('RR-9002') && !st().srs['SR-9005']);
  go('se1', 'source.refresh', { scope: 'shift', id: 'tb-3' });
  ok(!list(st().diffs).some(q => q.kind === '等引入' && q.no === 'RR-9002'), '刷新 B 也不催着引入它');
  ok(f('ta-3').vals.manage.includes('SR-9005'));
  go('se1', 'import.version', { shiftId: 'ta-3' });
  eq(f('tb-3').opts.lookup!.rrs.find(r => r.no === 'RR-9001')!.demand!.where, '交付至 A · 3 月班、B · 3 月班');
  fresh('rronly');
  forget();
  ok(f('tb-3').opts.lookup!.rrs.every(r => r.here), '列不出别的 SR，看不出来的照旧勾');
});
t('2.4 共用的给哪几列：没取全、有的没写版本，都不推；目标定过的，只从定过的里面选', () => {
  const sv = (o = {}) => {
    CB.store.setMe('se1');
    const f = CB.act.form('import.rr', { ...o, pullId: CB.pull.rr('RR-9001').id });
    return f.vals.serveTrains['SR-9001'];
  };
  fresh();
  eq(sv(), ['ta', 'tb']);
  CB.store.setSourceMode('missing');
  eq(sv(), [], '少回来一条，不许只勾 A');
  fresh();
  twist(
    r => {
      if (r.no === 'SR-9004') r.ver = r.verId = '';
    },
    () => eq(sv(), [])
  );
  fresh();
  go('pm1', 'demand.create', {}, {
    name: '两列都要',
    contents: [{ name: '两列都要', targets: ['ta', 'tb'].map(trainId => ({ trainId, shiftId: null, date: null })) }]
  });
  const d = list(st().demands).find(k => k.name === '两列都要')!,
    s = st(),
    cid = C().contentsOf(d.id)[0].id,
    [cle, and] = ['1.0.199.399', '2.0.30.300'].map(no => list(s.versions).find(v => v.no === no)!);
  eq(CB.serveFor(s, { versionId: cle.id, componentId: cle.componentId, contentId: cid }).trains, ['ta', 'tb'], '定过的两列都带这个部件，都勾上');
  eq(CB.serveFor(s, { versionId: and.id, componentId: and.componentId, contentId: cid }).trains, ['ta']);
  eq([['人天'], ['人·天'], ['人 天'], ['']].map(([unit]) => CB.source.refPd({ work: 3, unit })), [3, 3, 3, null]);
});
t('N13 先按版本再按 RR，和反过来，得到的一样；再来一次不多出一条', () => {
  const all = () => [
    list(st().demands).map(d => d.rr).filter(r => /^RR-90/.test(r || '')).sort(),
    Object.keys(st().srs).sort(),
    Object.keys(st().ars).sort(),
    list(st().tasks)
      .filter(k => k.arNos.some(a => /^AR-90/.test(a)) || /^RR-90/.test(st().demands[k.demandId]?.rr || ''))
      .map(k => [k.phase, k.componentId, st().versions[k.versionId!]?.no, k.serves.length].join())
      .sort()
  ];
  const V = (id: Id) => () => go('se1', 'import.version', { shiftId: id }),
    R = (no: string) => () => {
      const old = dem(no);
      go('se1', 'import.rr', { rrNo: no }, old ? {} : { isNew: true });
    };
  const run = (l: (() => void)[]) => {
    fresh();
    l.forEach(k => k());
    return all();
  };
  const a = run([V('ta-3'), V('tb-3'), R('RR-9001'), R('RR-9002')]),
    b = run([R('RR-9001'), R('RR-9002'), V('ta-3'), V('tb-3')]),
    c = run([V('tb-3'), R('RR-9002'), R('RR-9001'), V('ta-3')]);
  eq(b, a);
  eq(c, a);
  eq(run([V('ta-3'), V('tb-3'), R('RR-9001'), R('RR-9002'), V('ta-3'), R('RR-9001')]), a);
});
t('N12 J-01 没写上级的 SR：先待核实，不挂到别的需求上', () => {
  fresh();
  const old = J(list(st().demands).map(d => [d.id, d.rr]));
  go('se1', 'import.version', ref('CloudF', '2.3.4.5'));
  eq(st().srs['SR-9014'].demandId, null);
  eq(J(list(st().demands).filter(d => JSON.parse(old).some((o: unknown[]) => o[0] === d.id)).map(d => [d.id, d.rr])), old);
});
t('N12 J-02 取不到 RR 名称：不建“取不到名称”的需求', () => {
  fresh('noauth');
  const n = list(st().demands).length;
  go('se1', 'import.version', ref('CloudF', '2.3.4.5'));
  ok(!list(st().demands).some(d => /取不到|未取得|未查到|undefined/.test(d.name) || d.rr === 'RR-9009'));
  ok(list(st().demands).length <= n + 2);
});
t('N12 J-03 空列表加别的结论：写还没核实，不写没有', () => {
  for (const m of ['rronly', 'noauth']) {
    fresh(m);
    const L = lookRR('RR-9006');
    ok(!L.none && /待核实/.test(L.line), `${m}：${L.line}`);
  }
});
t('N12 J-04 不说全部取到、没有漏的：只写看过几条；取全了才写取全了', () => {
  fresh();
  ok(!/全部取到|一致|没有漏|无遗漏/.test(J(CB.q.source())));
  go('dm', 'source.refresh', { scope: 'rr', id: 'D1' });
  has(st().refresh.runs[0].text, '已取得全部数据，已核对');
  CB.store.setSourceMode('noauth');
  go('dm', 'source.refresh', { scope: 'rr', id: 'D3' });
  ok(!/取全了|取得全部|全部数据/.test(st().refresh.runs[0].text));
});
t('N12 J-05 看板没登记过的部件：不报错，照原文显示，引入时顺手登记', () => {
  fresh();
  const L = lookRR('RR-9005');
  eq(L.srs.map(r => [r.component, r.newComp, r.componentId]), [['TvForG', true, null]]);
  has(bring('RR-9005').changes.join(), 'TvForG');
  ok(list(st().components).some(k => k.name === 'TvForG' && k.srcId));
  go('se1', 'comp.add', {}, { name: 'WebForZ' });
  no('部件清单中已有“WebForZ”', 'se1', 'comp.add', {}, { name: 'WebForZ' });
  no('3 级', 'pm1', 'comp.add', {}, { name: 'WebForY' });
});
t('N12 J-06 平台没给的字段：不比、不动', () => {
  fresh();
  const a = J(st().ars);
  twist(
    r => {
      delete r.dev;
      delete r.test;
      delete r.work;
      delete r.unit;
      delete r.ver;
    },
    () => has(go('dm', 'source.refresh', { scope: 'all' }).title, '未发现变化')
  );
  const pick = (o: State['ars']) => Object.values(o).map(k => [k.no, k.dev, k.test, k.work, k.unit, k.verText]);
  eq(pick(st().ars), pick(JSON.parse(a)));
});
t('N12 J-07 AR 换了上级 SR：提出来交人核对', () => {
  fresh();
  const r = twist(
    k => {
      if (k.no === 'AR-5121') k.up = 'SR-2204';
    },
    () => go('dm', 'source.refresh', { scope: 'all' })
  );
  ok(!/未发现变化/.test(r.title));
  ok(list(st().diffs).some(q => q.kind === '归属' && q.no === 'AR-5121' && q.to === 'SR-2204'));
});
t('N12 J-08 按班次刷新：需求没排在这一班，它在这一版新增的也要进来', () => {
  fresh('rronly');
  bring('RR-9001', { isNew: true });
  eq(list(st().srs).filter(r => r.rrNo === 'RR-9001').length, 0);
  go('se1', 'source.refresh', { scope: 'shift', id: 'ta-3' });
  ok(st().srs['SR-9002'] && st().srs['SR-9002'].demandId === dem('RR-9001')!.id);
  go('se1', 'source.refresh', { scope: 'shift', id: 'tc-3' });
  ok(list(st().diffs).some(q => q.kind === '等引入' && q.no === 'RR-9008'));
});
t('N12 J-09 查一次：预填、预览、保存都用这一份，不再去问；没有了要重查', () => {
  fresh();
  CB.store.setMe('se1');
  const p = ask('import.rr', { rrNo: 'RR-9001' });
  deaf(() => {
    const f = CB.act.form('import.rr', p);
    ok(CB.act.preview('import.rr', f.vals).ok);
    ok(CB.act.commit('import.rr', f.vals).ok);
  });
  eq(st().srs['SR-9001'].got, { by: 'se1', on: st().today, pull: p.pullId });
  const q = ask('import.version', { shiftId: 'ta-3' });
  CB.store.advanceTo(D(3, 5));
  has(CB.act.form('import.version', q).opts.lookup!.stale, '查询于 3 月 4 日');
  ok(CB.act.preview('import.version', CB.act.form('import.version', q).vals).ok, '过了一天不拦');
  CB.store.setSourceMode('missing');
  has(CB.act.preview('import.version', { ...q, manage: ['SR-9001'] }).errors.map(e => e.text).join(), '查询结果已失效，请重新查询');
  has(CB.act.preview('source.refresh', { scope: 'all' }).errors.map(e => e.text).join(), '请先从 DevOps 获取数据');
});
t('N12 J-10 名单里有两个同名的：算没对上，不替人认', () => {
  fresh();
  bring('RR-9001', { isNew: true });
  const k = list(st().tasks).find(q => q.arNos.includes('AR-9003'))!;
  eq(k.suggest!.names, ['开发 12']);
  eq(CB.q.task(k.id)!.suggest!.people, []);
  eq([k.groupId, k.pd], [null, 0]);
  has(J(lookRR('RR-9001').srs), '2 人同名，由组长分配时确认');
});
t('J-14～J-16、J-23、J-24、J-26 手填的认得回来，编号不挑格式，对不上的不硬放', () => {
  fresh('nover');
  const cs = list(st().components).find(k => k.name === 'CloudE')!.id;
  go('dma', 'version.map', { shiftId: 'ta-3' }, v => ({
    rows: v.rows.map(r => (st().versions[r.versionId!].componentId === cs ? { componentId: cs, no: ' 1.0.777.1 ', lead: r.lead } : r))
  }));
  const mine = list(st().versions).filter(v => v.componentId === cs && v.no === '1.0.777.1');
  eq([mine.length, mine[0].srcId], [1, null], '手填的只去头尾空格，没有平台标识');
  fresh();
  st().versions['v-cle-1.0.199.399'].srcId = null;
  st().versions['v-cle-1.0.199.399'].no = '1.0.199.399 ';
  CB.store.setMe('se1');
  const p = { pullId: CB.pull.vers([cs]).id }, like = CB.act.form('dir.refresh', p).opts.rows.find(r => r.no === '1.0.199.399')!;
  eq([like.state, like.like!.id], ['像', 'v-cle-1.0.199.399']);
  const n = list(st().versions).length, add = CB.act.form('dir.refresh', p).opts.rows.filter(r => r.state === '新的').length;
  go('se1', 'dir.refresh', { ...p, picks: newVers(p.pullId) }, { same: { [like.key]: true } });
  eq(list(st().versions).length, n + add, '点了是同一个的不多一条');
  ok(st().versions['v-cle-1.0.199.399'].srcId && st().shifts['ta-3'].maps.some(m => m.versionId === 'v-cle-1.0.199.399'), '班次还指着它');
  fresh();
  go('pm1', 'demand.bindRR', { demandId: 'D10', rrNo: ' REQ2027000123 ' });
  eq(st().demands.D10.rr, 'REQ2027000123');
  go('pm1', 'demand.create', {}, { name: '语音转文字' });
  CB.store.setMe('pm1');
  eq(CB.act.form('demand.bindRR', { demandId: list(st().demands).find(d => d.name === '语音转文字')!.id }).vals.rrNo, '', '不按名字替人填号');
  fresh();
  twist(
    r => {
      if (r.no === 'SR-2250') r.ver = r.verId = '';
    },
    () => {
      const r = lookRR('RR-1103').srs[0];
      eq(r.versionId, null);
      has(r.versionText, '未填写版本');
      ok(!CB.q.sourceVersions().some(v => !v.no));
    }
  );
  go('pm1', 'demand.bindRR', { demandId: 'D10', rrNo: 'RR-1103' });
  eq(CB.q.demand('D10')!.tree.srs[0].basis, '直接命中');
  fresh();
  go('se1', 'content.add', { demandId: 'D10' }, { name: '另一项内容', targets: [{ trainId: 'am', shiftId: null, date: null }] });
  const k = CB.q.demand('D10')!.contents.length;
  twist(
    r => {
      if (r.no === 'SR-2250') r.name = '完全不同的需求名称';
    },
    () => go('pm1', 'demand.bindRR', { demandId: 'D10', rrNo: 'RR-1103' })
  );
  eq([CB.q.demand('D10')!.contents.length, st().srs['SR-2250'].contentId], [k, null], '不自动新建交付内容');
  ok(list(st().diffs).some(q => q.no === 'SR-2250' && q.status === '等处理'), '等 SE 选');
});
t('J-19 平台的工作量只作参考；J-25 刷新按范围记；J-28 又少了算新的一次', () => {
  fresh();
  bring('RR-9001', { isNew: true });
  const k = (no: string) => list(st().tasks).find(q => q.arNos.includes(no));
  eq([k('AR-9001')!.pd, k('AR-9001')!.refPd, k('AR-9002')!.refPd], [0, 7, 2]);
  eq(k('AR-9005')!.refPd, null, '没写单位的不给参考数');
  const was = J(st().refresh.last);
  go('dm', 'source.refresh', { scope: 'rr', id: 'D1' });
  eq(J(st().refresh.last), was);
  eq(st().refresh.at['rr:RR-1042'].on, st().today);
  const lost = () => list(st().diffs).filter(q => q.kind === '没取到' && q.no === 'AR-5121');
  for (const m of ['missing', 'normal', 'missing']) {
    CB.store.setSourceMode(m);
    go('dm', 'source.refresh', { scope: 'all' });
  }
  eq(lost().map(q => q.how), ['又取到了', '']);
  go('dm', 'source.refresh', { scope: 'all' });
  eq(lost().length, 2, '还是没取到，不重复提');
});

noBadText();
