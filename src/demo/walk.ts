// 十步主线：每一条都是真实操作（谁、办什么、填什么），场景起点就是把前面几步重放一遍。check.mjs 走的也是这一份。
// 一条：{as, act, p: 打开抽屉时带的, set: 在预填的基础上改哪几样} 或 {to: 推到哪天} 或 {mode: 换平台的情况}。
import * as B from '../plan/base.ts';
import { act, store } from './store.ts';
import type { FormFor, OpName, Payload } from '../plan/ops.ts';
import { q } from '../plan/registry.ts';
import { data as DATA } from './data.ts';
import { calc, isOpen } from '../plan/calc.ts';
import { taskName } from '../plan/say.ts';
import { pull } from '../plan/source.ts';
import { toBoard } from '../plan/act-version.ts';
import type { Day, Id, Phase, Task } from '../plan/types.ts';

/** 值，或者走到这一步时现算 */
type Late<T> = T | (() => T);
/** 办一件：谁、办什么、打开抽屉时带的、在预填的基础上改哪几样 */
interface Do { act: OpName; as: Late<Id>; p: Late<object>; set: object | ((vals: never) => object) }
/** 不是办事的：推到哪天，换来源的情况，别的需求照常往前走 */
interface Move { act?: undefined; as?: undefined; to?: Day; mode?: string; rest?: () => void }
export type Step = (Do | Move) & { n?: number; title?: string };
export interface Scene {
  id: string;
  group: string;
  name: string;
  note: string;
  /** 哪一串步骤的前几步，不写就是十步 */
  walk?: Step[];
  upto: number;
  me: Id;
}

type SplitRow = NonNullable<Payload<'work.split'>['rows']>[number];

const st = () => store.state;
const got = <T>(x: T | undefined, what: string): T => {
  if (!x) throw new Error(`演示数据里没找到：${what}`);
  return x;
};
// 按名字找，操作里新建的对象不写死编号
export const pick = {
  demand: (name: string): Id => got(B.list(st().demands).find(d => d.name === name), name).id,
  content: (d: Id, name?: string): Id =>
    got(B.list(st().contents).find(k => k.demandId === d && (!name || k.name === name)), `${d} ${name || ''}`).id,
  target: (d: Id, name: string, trainId: Id): Id =>
    got(
      B.list(st().targets).find(t =>
        st().contents[t.contentId].demandId === d
        && (!name || st().contents[t.contentId].name === name)
        && t.trainId === trainId
        && !t.withdrawn
      ),
      `${d} ${name} ${trainId}`
    ).id,
  task: (d: Id, phase: Phase, has = '', open = true): Id =>
    got(
      B.list(st().tasks)
        .filter(t => t.demandId === d && t.phase === phase && t.name.includes(has) && t.state !== '已取消' && (!open || isOpen(t)))
        .pop(),
      `${d} ${phase} ${has}`
    ).id,
  train: (name: string): Id => got(B.list(st().trains).find(t => t.name === name), name).id,
  shift: (trainId: Id, no: string): Id => got(B.list(st().shifts).find(k => k.trainId === trainId && k.no === no), `${trainId} ${no}`).id,
  // 分工里手填的一行：给这条需求还没撤的目标用。more 是另外要改的几格
  row: (d: Id, phase: '设计' | '开发' | '测试', groupId: Id, pd: number, more: Partial<SplitRow> = {}): SplitRow => {
    const k = got(B.list(st().contents).find(q => q.demandId === d), d),
      ts = B.list(st().targets).filter(t => t.contentId === k.id && !t.withdrawn).map(t => t.id);
    return {
      contentId: k.id,
      phase,
      componentId: null,
      versionId: null,
      no: '',
      groupId,
      name: ts.length === 1 ? taskName(st(), ts[0]) : k.name,
      scope: '',
      targetIds: ts,
      needBy: null,
      pd,
      ...more
    };
  },
  diff: (has: string): Id => got(B.list(st().diffs).find(q => q.title.includes(has) && ['等处理', '稍后'].includes(q.status)), has).id,
};
const F = DATA.pick = pick;
const V2T = '语音转文字', DESK = '桌面端主线';
const step = (n: number, title: string, list: Step[]): Step[] => list.map(w => ({ n, title, ...w }));
const A = <K extends OpName>(
  as: Late<Id>, act: K, p: Late<Payload<K>>, set: Partial<Payload<K>> | ((vals: FormFor<K>['vals']) => Partial<Payload<K>>) = {}
): Step => ({ as, act, p, set });
const TO = (to: Day): Step => ({ to }), M = (mode: string): Step => ({ mode });

// 定上车：点到的上，别的都不上，当场点“改到”下一候选那一班
const on = (...ids: Id[]) => (v: FormFor<'shift.board'>['vals']) => ({
  items: v.items.map(i => Object.assign(i, ids.includes(i.targetId) ? { how: '上车' } : { how: '不上', nextId: i.candId }))
});

DATA.walk = [
  ...step(1, '开发经理建版本', [
    A('dm', 'train.add', {}, {
      name: DESK,
      cycle: { kind: '每月', day: 28 },
      firstNo: '1.0',
      firstOn: '2027-04-20',
      count: 4,
      crowd: false,
      crowdDays: 0,
      fixDays: 1,
      testDays: 2,
      testPd: 4,
      lead: 0
    }),
    A(
      'dm', 'version.map',
      () => ({ shiftId: F.shift(F.train(DESK), '1.0') }),
      { rows: [{ componentId: 'c-desk', no: 'V1.0', lead: null }, { componentId: 'c-msg', no: 'V3.4', lead: 4 }] }
    ),
    A('dm', 'shift.patch', { trainId: 'im' }, { no: '9.1.1', release: '2027-04-09', repairOf: null, testDays: 1, testPd: 1 }),
    A('dm', 'train.edit', { trainId: 'am' }, { testPd: 10 }),
  ]),
  ...step(2, '产品提需求，没有 RR 号也开工', [
    A('pm1', 'demand.create', {}, {
      name: V2T,
      desc: '语音消息长按转成文字',
      contents: [{ name: V2T, targets: [{ trainId: 'am', shiftId: 'am-9.4', date: null }] }]
    }),
    A(
      'se1', 'work.split',
      () => ({ demandId: F.demand(V2T) }),
      () => ({ rows: [F.row(F.demand(V2T), '开发', 'gcl', 4), F.row(F.demand(V2T), '测试', 'gta', 2)] })
    ),
    A('dla', 'task.assign', () => ({ taskId: F.task(F.demand(V2T), '开发') }), { people: ['dev2'], ownerId: 'dev2', ratio: 50 }),
    A('dev2', 'task.start', () => ({ taskId: F.task(F.demand(V2T), '开发') })),
    A('se1', 'content.add', { demandId: 'D11' }, { name: '语言切换入口', targets: [{ trainId: 'am', shiftId: null, date: null }] }),
  ]),
  ...step(3, '关联正式 RR，两条路引入', [
    A('pm1', 'demand.bindRR', () => ({ demandId: F.demand(V2T), rrNo: 'RR-1120' })),
    A('pm1', 'demand.bindRR', { demandId: 'D10', rrNo: 'RR-1103' }),
    A('dm', 'import.version', () => ({ shiftId: F.shift(F.train(DESK), '1.0') })),
    // 平台带来的工作先到 SE 手上：照建议的组分下去，组长接了才有估算
    A('se1', 'work.split', { demandId: 'D10' }),
    A(
      'dla', 'work.reply',
      () => ({ taskIds: [F.task('D10', '开发', '补拉开关')] }),
      v => ({ items: v.items.map(i => Object.assign(i, { pd: 1 })) })
    ),
  ]),
  ...step(4, 'SE 说清依赖，两边对日子', [
    A('se1', 'need.refine', { needId: 'N4' }, { upKind: 'sr', upId: 'SR-2241' }),
    A('dlb', 'task.replan', { taskId: 'K1301' }, { end: '2027-03-09', reason: '登录安全 3 月 9 日就要联调，先把计划提前' }),
    A('dm', 'plan.set', { items: [{ targetId: 'T3' }] }, {
      items: [{ targetId: 'T3', shiftId: 'am-9.4' }],
      reason: '同步接口 3 月 12 日就绪，已与产品协商延后'
    }),
  ]),
  ...step(5, '排顺序，先排一部分', [
    A('pm1', 'target.expect', { targetId: 'T6' }, { shiftId: 'im-9.2' }),
    A('dm', 'plan.order', {}, v => ({
      order: [...['D1', 'D9', F.demand(V2T)], ...v.order.filter(i => !['D1', 'D9', F.demand(V2T)].includes(i))]
    })),
    A('dm', 'plan.set', () => ({ items: ['T111', F.target(F.demand(V2T), '', 'am')].map(targetId => ({ targetId, shiftId: 'am-9.4' })) })),
    A('dm', 'plan.set', { items: [{ targetId: 'T6', shiftId: 'im-9.2' }] }),
  ]),
  ...step(6, '组长分配、换人，成员更新', [
    A('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6', withIds: ['K112'] }),
    A('dla', 'task.assign', { taskId: 'K109' }, { startOn: '2027-03-22' }),
    A('dlb', 'task.assign', { taskId: 'K1302' }, { startOn: '2027-03-15' }),
    A('tl', 'task.assign', { taskId: 'K1002' }, { people: ['t3'], ownerId: 't3', startOn: '2027-03-11' }),
    A('tl', 'task.assign', () => ({ taskId: F.task(F.demand(V2T), '测试') }), { people: ['t3'], ownerId: 't3', startOn: '2027-03-19' }),
    A('dla', 'task.split', { taskId: 'K1001' }, v => ({ rows: v.rows.map((r, i) => Object.assign(r, { ratio: [50, 100][i] })) })),
    A('dev4', 'task.left', { taskId: 'K104' }, { left: 6 }),
    A('dev6', 'task.start', { taskId: 'K902' }),
  ]),
  ...step(7, '提测、退回、返修、复测', [
    A('dev3', 'fix.confirm', { taskId: 'K803' }, { startOn: '2027-03-05', left: 0.5, reason: '修完就能复测，挤一天' }),
    TO('2027-03-05'),
    A('dm', 'shift.release', { shiftId: 'a8-8.5.1' }),
    A('dev3', 'task.start', { taskId: 'K803' }),
    A('t1', 'test.pass', { taskId: 'K604' }, { report: 'BG-311' }),
    A('dev3', 'task.finish', { taskId: 'K803' }),
    A('t2', 'task.start', { taskId: 'K802' }),
    TO('2027-03-09'),
    A('t2', 'test.pass', { taskId: 'K802' }, { report: 'BG-318' }),
    A('dev7', 'task.finish', { taskId: 'K1301' }),
    A('dev6', 'task.finish', { taskId: 'K902' }),
    A('dev3', 'task.finish', { taskId: 'K501' }),
    ...['dev2', 'dev8'].map(who => A(who, 'task.finish', () => ({
      taskId: got(B.list(st().tasks).find(t => t.splitFrom === 'K1001' && t.ownerId === who), `K1001 ${who}`).id
    }))),
    TO('2027-03-10'),
    A('t2', 'task.start', { taskId: 'K903' }),
    A('t3', 'task.start', { taskId: 'K502' }),
    A('t3', 'test.pass', { taskId: 'K502' }, { report: 'BG-320' }),
    A('dm', 'shift.board', { shiftId: 'a8-8.6' }, on('T5a')),
    A('dev1', 'task.finish', { taskId: 'K102' }),
    TO('2027-03-11'),
    A('t2', 'test.reject', { taskId: 'K903' }, { reason: '换设备登录后旧票据还能用', report: 'BG-322' }),
    A('dev6', 'fix.confirm', () => ({ taskId: F.task('D9', '返修') }), { left: 0.5, ratio: 100, reason: '封版前要修掉' }),
    TO('2027-03-12'),
    A('dev6', 'task.finish', () => ({ taskId: F.task('D9', '返修') })),
    A('dev4', 'task.finish', { taskId: 'K104' }),
    A('t2', 'task.start', { taskId: 'K903' }),
    TO('2027-03-15'),
    A('t2', 'test.pass', { taskId: 'K903' }, { report: 'BG-325' }),
    A('t1', 'task.start', { taskId: 'K103' }),
    A('dev5', 'task.start', { taskId: 'K1302' }),
  ]),
  ...step(8, '封版、定上车、发布', [
    A('dm', 'shift.board', { shiftId: 'am-9.3' }, v => ({ ...on('T5', 'T71', 'T62', 'T8', 'T9')(v), reason: '代码未合入' })),
    TO('2027-03-16'),
    A('dm', 'shift.release', { shiftId: 'a8-8.6' }),
    A('t4', 'test.pass', { taskId: 'K702' }, { report: 'BG-327' }),
    A('dev2', 'task.finish', () => ({ taskId: F.task(F.demand(V2T), '开发') })),
    A('dev3', 'task.finish', { taskId: 'K301' }),
    A('dev3', 'task.left', { taskId: 'K401' }, { left: 2.5, reason: '老机型上还有两处要改' }),
    TO('2027-03-17'),
    A('t2', 'task.start', { taskId: 'K302' }),
    A('t1', 'test.pass', { taskId: 'K103' }, { report: 'BG-330' }),
    TO('2027-03-18'),
    A('t2', 'test.pass', { taskId: 'K302' }, { report: 'BG-331' }),
    A('dm', 'target.merge', { targetIds: ['T31', 'T63', 'T3'] }),
    TO('2027-03-19'),
    A('dm', 'shift.board', { shiftId: 'im-9.1' }, on('T31', 'T63')),
    A('t3', 'task.start', () => ({ taskId: F.task(F.demand(V2T), '测试') })),
    A('dev5', 'task.finish', { taskId: 'K1302' }),
    TO('2027-03-22'),
    A('t3', 'test.pass', () => ({ taskId: F.task(F.demand(V2T), '测试') }), { report: 'BG-334' }),
    A('dev8', 'task.start', { taskId: 'K109' }),
    TO('2027-03-24'),
    A('dev8', 'task.finish', { taskId: 'K109' }),
    A('dev6', 'task.finish', { taskId: 'K105' }),
    A('dlc', 'task.finish', { taskId: 'K1401' }),
    TO('2027-03-25'),
    A('dm', 'shift.release', { shiftId: 'am-9.3' }),
    A('pm1', 'content.add', { demandId: 'D1' }, {
      name: '消息漫游',
      targets: [{ trainId: 'am', shiftId: 'am-9.5', date: null }, { trainId: 'im', shiftId: null, date: null }]
    }),
  ]),
  ...step(9, '停用维护线，迁移未发布目标', [
    A('dm', 'train.stop', { trainId: 'a8', toTrainId: 'am', toShiftId: 'am-9.4' }, v => ({
      reason: '8.x 用户量减少，合并至主线',
      items: v.items.map(i => (
        i.targetId === 'T113' ? { targetId: 'T113', how: '撤出' }
          : i.targetId === 'T4a' ? { targetId: 'T4a', how: '迁移', shiftId: 'am-9.5' }
          : i
      ))
    })),
    A('dm', 'train.archive', { trainId: 'a8' }),
  ]),
  ...step(10, '刷新平台，核对变化', [
    M('newAr'),
    A('se1', 'source.refresh', { scope: 'all' }),
    A('se1', 'source.refresh', { scope: 'all' }),
    A('se1', 'diff.handle', () => ({ diffId: F.diff('SR-2230') }), () => ({ how: '放进内容' as const, contentId: F.content('D1', '消息漫游') })),
    M('version'),
    A('dm', 'source.refresh', { scope: 'all' }),
    A('dm', 'diff.handle', () => ({ diffId: F.diff('V9.8') })),
    M('people'),
    A('dla', 'source.refresh', { scope: 'all' }),
    M('down'),
    A('adm', 'source.refresh', { scope: 'all' }),
    M('normal'),
    A('adm', 'apply.approve', { applyId: 'ap1' }, { groupId: 'gcl' }),
  ]),
];

/* ---------- 主线：一条需求从提出来，一直走到火车 A、B 都发布 ----------
   手算（2027 年 3 月 4 日周四）
   A 3 月班  3/25 发布，封版 3/15 一。CloudE 提前 4 个工作日：12、11、10、9 → 3/9 前要
   B 3 月班  3/31 发布，封版 3/19 五。往回 18、17、16、15 → 3/15 前要
   同步接口  7 人天。一个人整天：3/4、5、8、9、10、11、12 → 3/12，对 A 晚 3 天；两个人 3.5 天，占 4 天：3/4、5、8、9 → 3/9，正好
   客户端组  开发 2、6 手上的活到 3/9，从 3/10 起各 2 人天 → 3/11；开发 8 从 3/10 起 3 人天 → 3/12
   测试      各 2 人天。A 从 3/12 起：12、15 → 3/15，正好封版那天；B 3/19 前测完 */
const SYNC = '消息同步',
  sync = () => F.demand(SYNC),
  content = () => F.content(sync()),
  target = (train: Id) => F.target(sync(), '', train),
  work = (phase: Phase, at: Id, d = sync()): Id =>
    got(
      B.list(st().tasks).find(t =>
        t.demandId === d
        && t.phase === phase
        && t.state !== '已取消'
        && (phase === '测试' ? t.serves.some(i => st().targets[i].trainId === at) : t.componentId === at)
      ),
      `${d} ${phase} ${at}`
    ).id;
const tests = (train: Id, d = sync()): Id[] => B.list(st().tasks)
  .filter(t => t.demandId === d && t.phase === '测试' && t.state !== '已取消' && t.serves.some(i => st().targets[i].trainId === train))
  .map(t => t.id);
export const pickMain = {
  tests: (d: Id, train: Id) => tests(train, d),
  d: sync,
  content, target,
  dev: (d: Id, comp: Id) => work('开发', comp, d),
  test: (d: Id, train: Id) => work('测试', train, d)
};
DATA.pickMain = pickMain;
const own = (i: number): Id => st().tasks[tests('ta')[i]].ownerId || '';   // A 有两条测试，各是谁在测
// 组长只填人天，人和日子照默认
const est = (pds: Record<Id, number>) => ({ items: Object.entries(pds).map(([taskId, pd]) => ({ taskId, pd })) });
// 别的需求照常往前走：到日子的点开始、点完成，到点的封版、发布。都是本人在办，只是不一条条写
const rest = () => {
  const S = store,
    go = <K extends OpName>(...a: Parameters<typeof A<K>>): boolean => {
      try {
        play(A(...a));   // 办不了的就算了，不是每件都到时候
        return true;
      } catch {
        return false;
      }
    };
  for (let n = 0, more = true; more && n < 4; n++) {
    more = false;
    const s = S.state, c = calc(s);
    for (const t of B.list(s.tasks).filter(t => isOpen(t) && t.phase !== '配合测试' && s.demands[t.demandId].name !== SYNC)) {
      const i = c.task[t.id], p = { taskId: t.id }, who = t.ownerId;
      if (!who) continue;
      if (t.state === '等确认返修') more = go(who, 'fix.confirm', p, { reason: '修完就能复测' }) || more;
      else if (t.state === '等开始' && i.start && i.start <= s.today && !t.after.some(k => isOpen(s.tasks[k])))
        more = go(who, 'task.start', p) || more;
      else if (t.state === '进行中' && i.end && i.end <= s.today)
        more = (t.phase === '测试' ? go(who, 'test.pass', p, { report: 'BG-500' }) : go(who, 'task.finish', p)) || more;
    }
  }
  for (const k of B.list(S.state.shifts).filter(k => !k.released && !['ta', 'tb'].includes(k.trainId))) {
    const s = S.state, c = calc(s), x = c.shift[k.id], as = s.trains[k.trainId].managers[0];
    if (x.seal > s.today) continue;
    const ids = toBoard(c, k.id).filter(t => !t.merged && c.split(t.id) && !c.work(t.id).some(isOpen)).map(t => t.id);
    if (ids.length) go(as, 'target.merge', { targetIds: ids });
    if (toBoard(calc(S.state), k.id).length)
      go(as, 'shift.board', { shiftId: k.id }, v => ({
        items: v.items.map(i => Object.assign(i, i.how === '上车' ? {} : { how: '不上', nextId: i.candId })),
        reason: '代码未合入'
      }));
    if (x.release <= s.today) go(as, 'shift.release', { shiftId: k.id });
  }
};
const ON = (to: Day): Step[] => [TO(to), { rest }],
  // 选“上车”就是确认代码合齐了，不另记合入
  all = (v: FormFor<'shift.board'>['vals']) => ({ items: v.items.map(i => Object.assign(i, { how: '上车' as const })) });
/** 火车 A 4 月班用的版本 */
const NEXT: Record<Id, string> = { 'c-ifa': '1.0.11.100', 'c-afb': '2.0.31.100', 'c-cle': '1.0.200.100' };
DATA.main = [
  ...step(1, '开发经理定好这一班用什么版本，建一列新的', [
    A('dma', 'version.map', { shiftId: 'ta-4' }, v => ({
      rows: v.rows.map(r => Object.assign(r, {
        versionId: null,
        no: NEXT[r.componentId!]
      }))
    })),
    A('dma', 'train.add', {}, {
      name: '火车 D',
      cycle: { kind: '每月', day: 20 },
      firstNo: '4 月班',
      firstOn: '2027-04-20',
      count: 2,
      crowd: false,
      crowdDays: 0,
      fixDays: 1,
      testDays: 2,
      testPd: 0,
      lead: 0,
      components: ['c-afb', 'c-cle']
    }),
  ]),
  ...step(2, '产品提需求', [
    A('pm1', 'demand.create', {}, {
      name: SYNC,
      desc: '手机上看过的消息，换一台设备也是看过的。',
      contents: [{ name: SYNC, targets: [{ trainId: 'ta', shiftId: 'ta-3', date: null }, { trainId: 'tb', shiftId: 'tb-3', date: null }] }]
    }),
  ]),
  // 勾上四个部件，行就带出来了。CloudE 默认有两个开发组，这次只要云服务组
  ...step(3, 'SE 分工', [
    A(
      'se1', 'work.split',
      () => ({ demandId: sync() }),
      v => ({
        rows: [
          ...v.rows,
          ...q.splitAdd({ demandId: sync(), contentId: content(), componentId: ['c-ifa', 'c-afb', 'c-afc', 'c-cle'], rows: v.rows })
        ].map(r => (r.groupId ? r : Object.assign(r, { groupId: r.picks?.includes('gsv') ? 'gsv' : r.picks?.[0] })))
      })
    ),
  ]),
  ...step(4, '组里各答各的', [
    A('dla', 'work.reply', () => est({ [work('开发', 'c-ifa')]: 2, [work('开发', 'c-afb')]: 2, [work('开发', 'c-afc')]: 3, K2102: 1 })),
    A('dlb', 'work.reply', () => est({ [work('开发', 'c-cle')]: 7 }), { onlyReply: true }),
  ]),
  ...step(5, '开发经理请云服务组提前，加了人来得及，排上计划', [
    A('dma', 'work.ask', () => ({ taskId: work('开发', 'c-cle') })),
    A(
      'dlb', 'work.reply',
      () => est({ [work('开发', 'c-cle')]: 7 }),
      v => ({
        items: v.items.map(i => Object.assign(i, {
          readyOn: '2027-03-09',
          assign: { people: ['dev10', 'dev11'], count: 2, ownerId: 'dev10', ratio: 100, startOn: '2027-03-04' }
        }))
      })
    ),
    A('tl', 'work.reply', () => est(Object.fromEntries([...tests('ta').map(i => [i, 2]), ['K2103', 1]]))),
    A('tlb', 'work.reply', () => est({ [work('测试', 'tb')]: 2 })),
    A('dma', 'plan.set', () => ({ items: ['ta', 'tb'].map(t => ({ targetId: target(t), shiftId: `${t}-3` })) })),
  ]),
  ...step(6, '做起来，关联正式 RR', [
    A('dev10', 'task.start', () => ({ taskId: work('开发', 'c-cle') })),
    ...ON('2027-03-05'),
    A('pm1', 'demand.bindRR', () => ({ demandId: sync(), rrNo: 'RR-9001' })),
    ...ON('2027-03-09'),
    A('dev10', 'task.finish', () => ({ taskId: work('开发', 'c-cle') })),
    ...ON('2027-03-10'),
    A('dev2', 'task.start', () => ({ taskId: work('开发', 'c-ifa') })),
    A('dev6', 'task.start', () => ({ taskId: work('开发', 'c-afb') })),
    A('dev8', 'task.start', () => ({ taskId: work('开发', 'c-afc') })),
    ...ON('2027-03-11'),
    A('dev2', 'task.finish', () => ({ taskId: work('开发', 'c-ifa') })),
    A('dev6', 'task.finish', () => ({ taskId: work('开发', 'c-afb') })),
    ...ON('2027-03-12'),
    ...[0, 1].map(i => A(() => own(i), 'task.start', () => ({ taskId: tests('ta')[i] }))),
  ]),
  ...step(7, '测完，等 A 封版', [
    A('dev8', 'task.finish', () => ({ taskId: work('开发', 'c-afc') })),
    ...ON('2027-03-15'),
    ...[0, 1].map(i => A(() => own(i), 'test.pass', () => ({ taskId: tests('ta')[i] }), { report: ['BG-901', 'BG-903'][i] })),
  ]),
  ...step(8, '定上车，两列先后发布', [
    A('dma', 'shift.board', { shiftId: 'ta-3' }, all),
    ...ON('2027-03-17'),
    A('tlb', 'task.start', () => ({ taskId: work('测试', 'tb') })),
    ...ON('2027-03-18'),
    A('tlb', 'test.pass', () => ({ taskId: work('测试', 'tb') }), { report: 'BG-902' }),
    ...ON('2027-03-19'),
    A('dmb', 'shift.board', { shiftId: 'tb-3' }, all),
    ...ON('2027-03-25'),
    A('dma', 'shift.release', { shiftId: 'ta-3' }),
    ...ON('2027-03-31'),
    A('dmb', 'shift.release', { shiftId: 'tb-3' }),
  ]),
];
// 办一条。预填 + 改动 = 抽屉里实际提交的那一份
export const play = (w: Step) => {
  if (!w.act) {
    if (w.rest) w.rest();
    if (w.to) store.advanceTo(w.to);
    if (w.mode) store.setSourceMode(w.mode);
    return;
  }
  store._as(typeof w.as === 'function' ? w.as() : w.as);
  // 要先查的，先查一次
  let p: object = typeof w.p === 'function' ? w.p() : w.p;
  const q = pull.start(w.act, p);
  if (q) p = { ...p, pullId: q.id };
  const f = act.form(w.act, p).vals,
    v = { ...f, ...(typeof w.set === 'function' ? w.set(f as never) : w.set) },   // 各步的预填不一样，A 那里已经对过
    r = act.commit(w.act, v);
  if (!r.ok) throw new Error(`第 ${w.n} 步 ${w.act} 没办成：${r.errors.map(e => e.text).join('；')}`);
  return { payload: v, ...r };
};
DATA.play = play;
const before = (n: number) => {
  const i = DATA.walk.findIndex(w => w.n === n);
  return i < 0 ? DATA.walk.length : i;
};
// 开发经理首页的起点：都从现成的起点接着办。前两行：由开发经理甲把丁加为火车 A 的管理人；iOS 9.1 的消息服务提前 7 个工作日就绪
const JOIN = A('dma', 'train.edit', { trainId: 'ta' }, v => ({ managers: [...v.managers, 'dm'] })),
  EARLY = A('dm', 'version.map', { shiftId: 'im-9.1' }, v => ({ rows: v.rows.map(r => (r.componentId === 'c-msg' ? { ...r, lead: 7 } : r)) }));
const upto = (n: number) => DATA.main.findIndex(w => w.n === n + 1),
  M1 = (n: number, name: string, note: string, me: Id): Scene => (
    { id: `m${n}`, group: '主线', name, note, walk: DATA.main, upto: n === 8 ? DATA.main.length : upto(n), me }
  );
const FOUR = [...DATA.main.slice(0, upto(4)), JOIN],
  BOSS = (id: string, name: string, note: string, walk: Step[]): Scene => (
    { id, group: '开发经理首页', name, note, walk, upto: walk.length, me: 'dm' }
  );
DATA.scenes = [
  BOSS('h1', '四列火车并行', '3 月 4 日，平日，部分目标预计延期', FOUR),
  BOSS('h3', '一项接口影响两列火车', '3 月 4 日，同步接口同时影响 Android 主线 · 9.3 和 iOS 主线 · 9.1', [...FOUR, EARLY]),
  BOSS('h4', '已请人提前，今天要有结果', '3 月 9 日，同步接口今日联调截止，已请云服务组提前，对方尚未回复', [
    ...FOUR,
    ...ON('2027-03-05'),
    ...ON('2027-03-08'),
    ...ON('2027-03-09'),
    A('dm', 'work.ask', { taskId: 'K104' }),
  ]),
  BOSS('h2', '封版日，五列火车', '3 月 15 日，Android 主线 · 9.3 和火车 A · 3 月班今日封版', [...DATA.walk.slice(0, before(8)), JOIN]),
  BOSS('h5', '今天没有要跟进的事', '3 月 4 日，仍有稍后处理和等待他人的事项', DATA.walk.slice(0, before(7))),
  BOSS('h6', '客户端组四人请假', '3 月 4 日，开发 1、开发 2、开发 6、开发 8 在 3 月 8 日至 16 日请假', ['dev1', 'dev2', 'dev6', 'dev8'].map(
    personId => A('dla', 'leave.add', { personId }, { from: '2027-03-08', to: '2027-03-16' })
  )),
  M1(1, '已选定班次的部件版本', '3 月 4 日，火车 A · 4 月班已选定部件版本，火车 D 已新建', 'dma'),
  M1(2, '产品已提需求', '3 月 4 日，“消息同步”待分工', 'se1'),
  M1(3, 'SE 已分工', '3 月 4 日，四位组长均有待接单任务', 'dlb'),
  M1(4, '云服务组已回复，火车 A 联调计划晚 3 天', '3 月 4 日，云服务组回复 3 月 12 日可联调，晚于火车 A 的联调截止日', 'dma'),
  M1(5, '协调已完成', '3 月 4 日，云服务组增加 1 人，火车 A 可按期联调', 'dma'),
  M1(6, '执行中', '3 月 12 日，火车 A 测试中，火车 B 有 1 项开发任务进行中', 'dma'),
  M1(7, '火车 A 封版日', '3 月 15 日，待登记合入、确认上车', 'dma'),
  M1(8, '已发布', '3 月 31 日，火车 A、火车 B 均已发布', 'pm1'),
  { id: 's0', name: '从头开始', note: '3 月 4 日，初始数据，未执行任何操作', upto: 0, me: 'dm' },
  { id: 's3', name: '需求已提出并开工', note: '3 月 4 日，待关联 RR、按部件版本引入', upto: before(3), me: 'pm1' },
  { id: 's4', name: '云侧联调延期', note: '3 月 4 日，同步接口晚于最早的联调截止日', upto: before(4), me: 'dlb' },
  { id: 's6', name: '已排期，待分配', note: '3 月 4 日，开发 3 同时承担 4 个班次的任务，已排 120%', upto: before(6), me: 'dla' },
  { id: 's7', name: '有一项测试退回', note: '3 月 4 日，待开发 3 确认返修安排', upto: before(7), me: 'dev3' },
  { id: 's8', name: '今日封版', note: '3 月 15 日，Android 主线 · 9.3 待确认上车', upto: before(8), me: 'dm' },
  { id: 's9', name: '发布之后', note: '3 月 25 日，Android 主线 · 9.3 已发布，待停用维护线', upto: before(9), me: 'dm' },
  { id: 's10', name: '核对 DevOps 变化', note: '3 月 25 日，待刷新 DevOps 并核对变化', upto: before(10), me: 'se1' },
  { id: 'end', name: '全流程完成', note: '10 个步骤均已完成', upto: DATA.walk.length, me: 'pm1' },
].map(k => ({ group: '更多情形', ...k }));
