// 几份核心测试共用的走法：十步主线走到第几步，在“消息同步”这条需求上接着办。
import type { Payload } from '../../src/plan/ops.ts';
import type { Day, Id, Receipt } from '../../src/plan/types.ts';
import { CB, D, G, act, go, list, ok, st, type Outcome } from './plan-check.ts';

/** 几个场景各看一遍，都用开发经理的身份 */
export const SCENES = (f: (scene: string) => void): void => {
  for (const k of ['s0', 's4', 's6', 's7', 's8', 's9', 's10']) {
    CB.store.loadScene(k);
    CB.store.setMe('dm');
    f(k);
  }
};

/** 重走十步主线的第 n 步，a、b 是其中第几条到第几条。推日子的那几条没有结果 */
export const run = (n: number, a?: number, b?: number) => CB.data.walk.filter(k => k.n === n)
  .slice(a, b)
  .flatMap(w => CB.data.play(w) || []);

/* ---------- 从主线某一步办完接着：m2 提了需求，m3 分好工 ---------- */
export const MAIN = () => CB.data.pickMain, ONE = 'dev10', TWO = 'dev11', SYNC_NAME = '消息同步';
export const m = (k: string): void => CB.store.loadScene(k),
  sync = (comp: Id) => MAIN().dev(MAIN().d(), comp),
  syncTest = (train: Id) => MAIN().test(MAIN().d(), train),
  syncTests = (train: Id) => MAIN().tests(MAIN().d(), train),
  tg = (train: Id) => MAIN().target(train),
  testOf = (comp: Id) => list(st().tasks).find(k => k.demandId === MAIN().d() && k.phase === '测试' && k.componentId === comp)!.id;

type Item = Partial<NonNullable<Payload<'work.reply'>['items']>[number]>;
/** 只答一条：默认只接单；给了 assign 就是接并分人 */
export const reply = (as: Id, id: Id, x: Item): Outcome => act(as, 'work.reply', { taskIds: [id] }, v => ({
  onlyReply: !x.assign,
  items: [{ ...v.items[0], assign: null, ...x }]
}));
export const errText = (r: Outcome): string => r.errors.map(e => e.text).join('；');
export const said = (as: Id, id: Id, x: Item): Receipt => {
  const r = reply(as, id, x);
  ok(r.ok && r.receipt, `答复没存上：${errText(r)}`);
  return r.receipt;
};
export const CLOUD = (readyOn: Day) => said('dlb', sync('c-cle'), { pd: 7, readyOn });
/** 云服务组以外的几个组都答好，都来得及 */
export const others = (): void => {
  for (const [k, pd, readyOn] of [['c-ifa', 2, D(3, 9)], ['c-afb', 2, D(3, 9)], ['c-afc', 3, D(3, 15)]] as const)
    said('dla', sync(k), { pd, readyOn });
  for (const i of syncTests('ta')) said('tl', i, { pd: 3, readyOn: D(3, 15) });
  said('tlb', syncTest('tb'), { pd: 3, readyOn: D(3, 18) });
};
export const both = (shift: string | number) => go('dma', 'plan.set', {
  items: ['ta', 'tb'].map(k => ({ targetId: tg(k), shiftId: `${k}-${shift}` }))
});

/* ---------- 看各页 ---------- */
export const need = (id: Id, targetId: Id) => CB.q.task(id)!.needs.find(n => n.targetId === targetId);
export const coord = (as: Id) => {
  CB.store.setMe(as);
  return CB.q.coord({}).rows;
},
  missing = (as: Id, targetId: Id) => coord(as).filter(r => r.miss.some(x => x.targetId === targetId));
export const home = (as: Id) => {
  const h = CB.q.home(as);
  return [...h.todo, ...h.watch];
};
/** 工作台上的一件事 */
export type Todo = ReturnType<typeof CB.q.home>['todo'][number];
/** 现在各样东西的编号，看多没多、少没少 */
export const objs = () => ({
  d: Object.keys(st().demands).length,
  sr: Object.keys(st().srs).sort(),
  ar: Object.keys(st().ars).sort(),
  k: Object.keys(st().tasks).length,
  n: st().notices.length
});
