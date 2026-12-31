// 公共检查守的底：不归自己管的火车动不了；记完成不会把投入记录弄丢
import { CB, D, G, T, act, eq, fresh, go, has, list, no, noBadText, ok, st, t } from './support/plan-check.ts';
import { defs } from '../src/plan/registry.ts';
import { EACH } from './support/plan-samples.ts';
import type { Payload } from '../src/plan/ops.ts';
import type { Id } from '../src/plan/types.ts';

const me = (id: Id) => st().people[id];
const foreignOf = (train: Id) => list(st().targets).find(x => x.trainId === train && !x.withdrawn && !x.released && !x.board)!.id;

t('带火车的操作，夹带一条别人火车的就整件不办', () => {
  const many: string[] = [], bad: string[] = [];
  for (const type of Object.keys(defs).filter(k => defs[k].train)) {
    fresh();
    const [start] = EACH[type], p = typeof start === 'function' ? start() : start!;
    const own = defs[type].train!(CB.calc(st()), p, null).flat().flatMap(i => i || []);
    if (!own.length) continue;
    // 只管这件事里第一列火车的人
    const who = CB.base.clone(me('dma')), other = list(st().trains).find(k => !own.includes(k.id) && k.status === '运行')!.id;
    for (const k of list(st().trains)) k.managers = k.id === own[0] ? ['dma'] : ['dm'];
    const extra = foreignOf(other), q = CB.base.clone(p);
    if (q.targetIds) q.targetIds.push(extra);
    else if (Array.isArray(q.items)) q.items.push({ targetId: extra, shiftId: null });
    else if (type === 'diff.handle') st().diffs[q.diffId].targetIds.push(extra);
    else continue;
    many.push(type);
    const r = CB.canBy(CB.calc(st()), type, q, who);
    if (defs[type].byRow) {
      const s = CB.simulate(type, { ...q, reason: '试' }, who);
      if (s.ok || !s.errors.some(e => e.text.includes('开发经理'))) bad.push(`${type}：没有逐行拦下`);
    } else if (r.ok || r.code !== 'train') bad.push(`${type}：夹带的没拦下`);
  }
  eq(bad, []);
  has(many.join(), 'target.merge');
  has(many.join(), 'plan.set');
});

t('测试通过、完成任务都不能早于开始那天', () => {
  fresh();
  CB.store.advanceTo(D(3, 9));
  no('不能早于开始日期', 't1', 'test.pass', { taskId: 'K604' }, { on: D(3, 1) });
  eq(T('K604').segs.length > 0, true);
  go('t1', 'test.pass', { taskId: 'K604' }, { on: D(3, 8) });
  eq(T('K604').segs.at(-1)!.to, D(3, 8));
});

t('中途改过投入的，完成日往前记，前面几段跟着收，投入不会空', () => {
  fresh();
  const k = T('K604');
  CB.exec.close(CB.calc(st()), Object.assign(k, { segs: [{ from: D(3, 3), to: D(3, 5), ratio: 50 }, { from: D(3, 8), to: null, ratio: 100 }] }), D(3, 4));
  eq(k.segs, [{ from: D(3, 3), to: D(3, 4), ratio: 50 }]);
});
t('分工：已开始的不改工作量，别的需求的任务和目标不收，已取消的需求不能分工', () => {
  fresh();
  type Rows = NonNullable<Payload<'work.split'>['rows']>;
  const rows = (f: Rows[number]) => (v: { rows: Rows }) => ({ rows: v.rows.map(r => (r.id === 'K1001' ? { ...r, ...f } : r)) });
  no('已开始执行', 'se1', 'work.split', { demandId: 'D10' }, rows({ pd: 42 }));
  no('未找到该任务', 'se1', 'work.split', { demandId: 'D10' }, rows({ id: 'K604' }));
  no('只能选择本需求的交付目标', 'se1', 'work.split', { demandId: 'D10' }, rows({ targetIds: ['T113'] }));
  go('adm', 'demand.end', { demandId: 'D11', kind: '取消' }, { reason: '不做了' });
  no('请先恢复', 'se1', 'work.split', { demandId: 'D11' });
});
noBadText();
