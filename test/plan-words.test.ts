// 用词和句子
import { CB, D, J, badText, eq, fresh, go, lookRR, lookVer, noBadText, scan, st, t } from './support/plan-check.ts';
import { EACH } from './support/plan-samples.ts';

CB.store.reset();
fresh();
go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
const sweep = (sc: string) => {
  // 每个查询的参数不一样，这里按名字挨个调
  const all = CB.q as Record<string, (...a: unknown[]) => unknown>;
  const s = st(),
    ids = (o: object) => Object.keys(o),
    q = (n: string, ...a: unknown[]) => scan(all[n](...a), `${sc} ${n}(${a.map(x => J(x)).join()})`);
  q('timeline', {});
  q('trains');
  q('demands', {});
  q('matrix', {});
  q('plan', {});
  q('sourceVersions');
  q('source');
  q('diffs', {});
  q('teams', {});
  q('tests');
  q('settings');
  q('logs', {});
  q('analysis', { from: D(2, 1), to: D(2, 28) });
  q('analysis', { from: D(3, 1), to: D(3, 31) });
  for (const w of ['消息', 'AR-51', '开发', '9.3']) q('find', w);
  for (const k of ['trains', 'shifts', 'groups', 'people', 'components', 'versions', 'phases', 'conds', 'targets', 'tasks', 'upstream'])
    q('options', k);
  ids(s.trains).forEach(i => {
    q('train', i);
    q('migration', { trainId: i });
  });
  ids(s.shifts).forEach(i => {
    q('shift', i);
    lookVer({ shiftId: i });
  });
  ids(s.demands).forEach(i => q('demand', i));
  ids(s.tasks).forEach(i => {
    q('task', i);
    q('shared', i);
  });
  ids(s.groups).forEach(i => q('group', i, {}));
  ids(s.people).forEach(i => q('person', i, {}));
  ['RR-1042', 'RR-1103', 'RR-1120', 'RR-1125', 'RR-1126', 'RR-1130', 'RR-0975', 'RR-9999', ''].forEach(i => scan(lookRR(i), `lookRR ${i}`));
  for (const p of CB.store.identities()) {
    CB.store.setMe(p.id);
    q('home');
    q('mine');
    q('notices');
    for (const type in EACH) if (typeof EACH[type][0] !== 'function') scan(CB.act.can(type, EACH[type][0]), `${p.name} ${type}`);
  }
};
t('所有页面、抽屉、回执、通知里没有禁用词、没有拼坏的句子', () => {
  for (const k of CB.store.scenes()) {
    CB.store.loadScene(k.id);
    sweep(k.id);
  }
  for (const m of ['newAr', 'version', 'people', 'parent', 'missing', 'noauth', 'down', 'nover', 'rronly']) {
    fresh(m);
    go('adm', 'source.refresh', { scope: 'all' });
    sweep(m);
  }
  scan([CB.store.scenes(), CB.store.identities(), CB.store.sourceModes(), CB.store.keyDates(8)], '演示工具');
  for (const k in CB.act.types) scan(CB.act.types[k]!.name, k);
  eq([...badText.keys()].slice(0, 20), []);
});

noBadText();
