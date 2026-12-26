// A23 需求只加了设计任务不算分过工：首页、排期、需求页都写“开发待分工”，不给最早可排，不替人选好班次。专项、临时事务有任务就算
import {
  C, CB, G, J, S, act, eq, fresh, go, has, list, newest, noBadText, ok, st, t
} from './support/plan-check.ts';
import { preview } from './support/plan-rules.ts';
import type { Id, Phase } from '../src/plan/types.ts';

// “多语言适配”三个目标里，只有 Android 8.x 维护线开始时一条任务都没有
const DEMAND = 'D11', GOAL = 'T113', NAME = '多语言适配 · Android 8.x 维护线', OWN = { 设计: 'gse', 开发: 'gcl', 测试: 'gta' };
const add = (phases: (keyof typeof OWN & Phase)[], targetIds: Id[] = [GOAL], demandId = DEMAND) => go('se1', 'work.split', { demandId }, v => ({
  rows: [
    ...v.rows.filter(row => row.id),
    ...phases.map(phase => ({ ...CB.data.pick.row(demandId, phase, OWN[phase], 2, {}), contentId: G(targetIds[0]).contentId, targetIds }))
  ]
}));
const design = () => list(st().tasks).find(k => k.phase === '设计' && k.demandId === DEMAND)!;
const boss = () => list(st().people).find(p => p.name === '开发经理丁')!.id;

/** 首页、排期页、排期抽屉、需求页各怎么写 */
const seen = () => {
  CB.store.setMe('se1');
  const home = CB.q.home().todo.find(q => q.title.startsWith('多语言适配'))?.title ?? '';
  const page = CB.q.demand(DEMAND)!, goal = page.contents.flatMap(c => c.targets).find(x => x.id === GOAL)!;
  CB.store.setMe(boss());
  const { vals, opts } = CB.act.form('plan.set', { items: [{ targetId: GOAL }] });
  return {
    home,
    plan: CB.q.plan({}).rows.flatMap(row => row.targets).find(x => x.id === GOAL)!.fit.text,
    pick: vals.items[0].shiftId,
    why: opts.why[GOAL],
    demand: [goal.why, page.missing.find(m => m.code === '没加任务')?.text ?? '']
  };
};
const bare = (word: string) => ({
  home: `多语言适配 · ${word}`, plan: `未排期，${word}`, pick: null, why: `${word}，暂无法估算`, demand: [word, `${NAME}${word}`]
});

t('A23 照原样走一遍：SE 加一项设计、三个目标都勾着，分给人、做完，这个目标一直是“开发待分工”', () => {
  fresh();
  eq(seen(), bare('待分工'));
  add(['设计'], ['T111', 'T112', GOAL]);
  eq(seen(), bare('开发待分工'), '刚发出');
  go(st().groups[design().groupId!].leadId!, 'task.assign', { taskId: design().id }, { people: ['se2'], ownerId: 'se2', count: 1 });
  eq(seen(), bare('开发待分工'), '分给 SE 2');
  go('se2', 'task.start', { taskId: design().id });
  go('se2', 'task.finish', { taskId: design().id });
  eq(seen(), bare('开发待分工'), '设计做完');
  eq([S().step(GOAL).word, S().mergeWord(GOAL), S().devDone(GOAL)], ['开发待分工', '开发待分工', false], '不写“合入待确认”');
  eq([C().target[GOAL].earliest, C().target[GOAL].known], [null, null]);
});

t('A23 需求加了开发、只加测试都算分过工：首页那条消掉，给最早可排，默认选好那一班', () => {
  const cases = [[['设计', '开发'], '客户端组', '8.7'], [['测试'], '测试一组', '8.6']] as const;
  for (const [phases, group, shift] of cases) {
    fresh();
    add([...phases]);
    eq(seen(), {
      home: '',
      plan: `未排期，${group}尚未回复，初步估算最早可排 ${shift}`,
      pick: `a8-${shift}`,
      why: `产品未设置期望，最早可排 ${shift}`,
      demand: ['待 1 个组接单', '']
    }, phases.join('、'));
  }
});

t('A23 产品写了期望也一样：没分过工的不写“预计按期”，不默认选产品期望的那一班', () => {
  for (const [phases, word] of [[[], '待分工'], [['设计'], '开发待分工']] as const) {
    fresh();
    go(st().demands[DEMAND].by!, 'target.expect', { targetId: GOAL }, { shiftId: 'a8-8.7' });
    if (phases.length) add([...phases]);
    eq(seen(), bare(word));
    const { opts } = CB.act.form('plan.set', { items: [{ targetId: GOAL }, { targetId: 'T112' }] });
    ok(opts.rest.some(row => row.targetId === GOAL), '几个一起排时放在下面，由人勾');
  }
});

t('A23 硬要排的照旧能排，提醒写明开发待分工；没上车时下一候选是下一班', () => {
  fresh();
  add(['设计']);
  const items = [{ targetId: GOAL, shiftId: 'a8-8.6' }];
  CB.store.setMe(boss());
  eq(CB.act.preview('plan.set', { items }).warnings, [`${NAME}：开发待分工，暂无法估算能否按期`]);
  ok(act(boss(), 'plan.set', { items }).ok);
  eq([G(GOAL).plan, S().fit(GOAL).text], ['a8-8.6', '开发待分工，暂无法估算']);
  const row = CB.act.form('shift.board', { shiftId: 'a8-8.6' }).opts.rows.find(r => r.id === GOAL)!;
  eq(row.stay, '暂不调整计划，当前计划仍为 8.6，待调整。下一候选班次 8.7');
  // 改班次日期的预览也照实写还缺什么
  const release = C().cal.next(C().shift['a8-8.6'].release);
  has(preview(boss(), 'shift.edit', { shiftId: 'a8-8.6' }, { release, reason: '推迟' }).impact!.line, `${NAME}开发待分工，暂无法计算预计班次`);
});

t('A23 专项、临时事务有任何一项任务就算分过工，只有设计也行；不随火车的不提分工', () => {
  for (const kind of ['专项', '临时事务'] as const) {
    fresh();
    const name = `${kind}甲`, trainId = G(GOAL).trainId;
    go('se1', 'demand.create', {}, { name, kind, contents: [{ name, targets: [{ trainId }] }] });
    const demandId = newest('demands', d => d.name === name).id, goal = newest('targets', () => true).id;
    eq([C().split(goal), S().bare(goal), S().fit(goal).text], [false, '待分工', '未排期，待分工'], '一项任务都没有的照旧');
    add(['设计'], [goal], demandId);
    eq([C().split(goal), S().bare(goal), S().fit(goal).text], [true, '', '未排期，按当前人力，最早可排 8.6'], kind);
    CB.store.setMe(boss());
    eq(CB.act.form('plan.set', { items: [{ targetId: goal }] }).vals.items[0].shiftId, 'a8-8.6');
    CB.store.setMe('se1');
    eq(CB.q.demand(demandId)!.missing.filter(m => m.code === '没加任务'), []);
  }
  fresh();
  const [alone] = list(st().demands).filter(d => d.noTrain);
  eq([list(st().targets).filter(x => C().demandOf(x.id).id === alone.id), /开发待分工/.test(J(CB.q.demand(alone.id)))], [[], false]);
});

noBadText();
