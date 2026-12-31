// 参数里的编号归不归本人管：照每个操作的表单取一份能办成的参数，把里面的编号逐个换成别人的、或者多夹一条别人的，
// 由只管其中几列火车的人去办。办成了的，改动清单里不能有别人的火车、班次、目标。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, canBy, levelOf, simulate } from '../src/plan/act.ts';
import { calcFresh } from '../src/plan/calc.ts';
import { diffState, MARKS } from '../src/plan/changes.ts';
import { within } from '../src/plan/ctx.ts';
import { defs } from '../src/plan/registry.ts';
import { sceneData } from '../src/demo/store.ts';
import type { Id, Person, State, Target, TaskState } from '../src/plan/types.ts';

type Json = Record<string, unknown>;
/** 开发经理甲，管火车 A、B，不管别的 */
const ME = 'dma';

/** 演示数据里再补几种状态：撤出过的目标、自己和别人的火车都有的需求、停用的火车、等处理的变化 */
function board(day: string): State {
  const s = structuredClone(sceneData('s0').state);
  s.today = day;
  s.contents.X1 = { ...s.contents.C210, id: 'X1', name: '撤出过的' };
  s.demands.XD = { ...structuredClone(s.demands[s.contents.C210.demandId]), id: 'XD', name: '两边都有的' };
  s.contents.X2 = { ...s.contents.C210, id: 'X2', demandId: 'XD' };
  const goal = (id: Id, contentId: Id, trainId: Id, withdrawn: Target['withdrawn'] = null) => {
    s.targets[id] = {
      ...structuredClone(s.targets.T211), id, contentId, trainId, plan: null, plans: [], firstPlan: null, expect: null, withdrawn
    };
  };
  goal('X-out', 'X1', 'ta', { on: day, by: 'dma', reason: '先不做' });
  goal('X-out-other', 'X1', 'tc', { on: day, by: 'dmc', reason: '先不做' });
  goal('X-near', 'X2', 'ta');
  goal('X-far', 'X2', 'tc');
  s.trains.xs = { ...structuredClone(s.trains.ta), id: 'xs', name: '停用的', status: '停用' };
  s.trains.xo = { ...structuredClone(s.trains.tc), id: 'xo', name: '别人停用的', status: '停用' };
  for (const [id, trainId, targetIds, shiftId] of [
    ['X-q', 'ta', ['T211', 'T221'], 'ta-4'],
    ['X-q1', 'ta', ['T211'], 'ta-4'],
    ['X-qo', 'tc', ['T221'], 'tc-4']
  ] as [Id, Id, Id[], Id][])
    s.diffs[id] = {
      id, key: id, kind: '版本', on: day, status: '等处理', how: '', title: '版本变了', text: '', no: 'SR-2200', from: 'a', to: 'b',
      demandId: 'D9', targetIds, taskIds: [], shiftId, trainId
    };
  return s;
}
const TABLES = ['trains', 'shifts', 'targets', 'contents', 'demands', 'tasks', 'diffs'] as const;
const as = <T>(state: State, me: Person, f: () => T): T => within({ state, me, past: {}, logs: [] }, f);
const trainOf = (s: State, key: string): Id | undefined => {
  const [table, id] = key.split('/') as [string, Id];
  // 任务只认给一列火车做的；给几列一起做的，管其中一列就能催
  if (table === 'tasks') {
    const trains = new Set(s.tasks[id]?.serves.map((one) => s.targets[one].trainId));
    return trains.size === 1 ? [...trains][0] : undefined;
  }
  return table === 'trains' ? id : table === 'shifts' || table === 'targets' ? s[table][id]?.trainId : undefined;
};

/** 换成别的编号：火车、班次、目标每种各挑几个别人的和两个自己的，别的表挑两个 */
function others(s: State, id: string, foreign: (key: string) => boolean): string[] {
  const table = TABLES.find((name) => Object.hasOwn(s[name], id));
  if (!table) return [];
  const all = Object.keys(s[table]).filter((one) => one !== id), far = all.filter((one) => foreign(`${table}/${one}`));
  const live = (one: string) => table !== 'targets' || !(s.targets[one].withdrawn || s.targets[one].board);
  return [...new Set([
    ...far.filter(live).slice(-3),
    ...far.slice(0, 2),
    ...far.filter((one) => trainOf(s, `${table}/${one}`) === 'tc').slice(0, 4),
    ...all.filter((one) => !far.includes(one)).slice(0, 2)
  ])];
}
/** 参数里每一处编号：换一个；是列表的，再多夹一条 */
function* swaps(value: unknown, pick: (id: string) => string[]): Generator<unknown> {
  if (typeof value === 'string') yield* pick(value);
  else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++)
      for (const one of swaps(value[i], pick)) {
        yield value.map((old, at) => (at === i ? one : old));
        yield [...value, one];
      }
  } else if (value && typeof value === 'object')
    for (const [key, old] of Object.entries(value)) for (const one of swaps(old, pick)) yield { ...value, [key]: one };
}

/** 表单给的默认值以外，有几种选法的各来一份 */
const VARIANTS: Record<string, Json[]> = {
  'shift.board': ['上车', '不上'].map((how) => ({ items: [{ targetId: 'T211', how, nextId: how === '不上' ? 'ta-4' : null }] })),
  'target.migrate': ['迁移', '撤出'].map((how) => ({ toTrainId: 'tb', toShiftId: 'tb-4', items: [{ targetId: 'T211', how }] })),
  'train.stop': ['迁移', '撤出'].map((how) => ({ toTrainId: 'tb', toShiftId: 'tb-4', items: [{ targetId: 'T211', how }] })),
  'demand.end': ['取消', '关闭'].map((kind) => ({ kind })),
  'diff.handle': ['不影响', '改计划', '稍后'].flatMap((how) => [[], ['X-q1'], ['X-q1', 'X-qo']].map((also) => ({ how, also, shiftId: 'ta-4' }))),
  'plan.set': [{ targetId: 'T211', shiftId: 'ta-4' }, { targetId: 'X-far', shiftId: 'tc-4' }]
    .map((one, n, all) => ({ items: all.slice(0, n + 1) })),
  'shift.report': [{ defects: 3 }],
  // 自己的一班照常改；班次换成别人的、版本换成别的火车在用的，都由 swaps 去换
  'shift.vers': ['ta-3', 'ta-4'].map((shiftId) => ({ trainId: 'ta', cells: [{ shiftId, componentId: 'c-cle', no: '9.9.9', add: true }] })),
  'target.merge': [{ targetIds: ['T211'] }],
  'ver.settle': [true, false].map((all) => ({ no: '9.9.9', all })),
  'work.ask': [{ taskIds: ['K2101'] }]
};
/** 从哪里点开：每种对象各来几个 */
const opens = (s: State): Json[] => [
  ...['ta', 'xs'].map((trainId) => ({ trainId })),
  ...['ta-2', 'ta-3', 'ta-4', 'ta-6'].map((shiftId) => ({ shiftId })),
  ...['T211', 'X-out'].flatMap((id) => [{ targetId: id }, { targetIds: [id] }]),
  { trainId: 'ta', year: 2027 },
  { trainId: 'ta', year: 2027, group: 'dates' },
  { diffId: 'X-q' },
  { diffId: 'X-q1' },
  { demandId: s.contents[s.targets.T211.contentId].demandId },
  { demandId: 'XD' },
  ...Object.values(s.shifts).filter((k) => !k.released && ['ta', 'tb'].includes(k.trainId)).flatMap((k) => k.maps.filter((m) => m.versionId).slice(0, 1)
    .map(({ componentId }) => ({ shiftId: k.id, componentId }))).slice(0, 3),
  { taskId: Object.values(s.tasks).find((t) => t.serves.includes('T211'))!.id }
];
const byTrain = Object.entries(defs).filter(([, def]) => def.train).map(([type]) => type), done = new Set<string>();

for (const day of ['2027-03-04', '2027-03-22'])
  test(`${day}：管火车 A、B 的人办带火车的操作，换进别人的编号，动不到别人的火车、班次、目标`, () => {
    const s = board(day), me = s.people[ME], bad = new Map<string, string>();
    const mine = new Set(Object.values(s.trains).filter((t) => t.managers.includes(ME)).map((t) => t.id));
    const foreign = (key: string) => {
      const id = trainOf(s, key);
      return !!id && !mine.has(id);
    };
    for (const type of byTrain) {
      const tried = new Set<string>();
      const go = (payload: unknown) => {
        const text = JSON.stringify(payload);
        if (tried.has(text) || tried.size > 260) return;
        tried.add(text);
        const result = as(s, me, () => simulate(type, payload, me, true));
        if (!result.ok || result.errors.length) return;
        done.add(type);
        const hit = diffState(s, result.state).filter(({ key, field }) => foreign(key) && !(field && MARKS.has(field)));
        if (!hit.length || bad.has(type)) return;
        const what = [...new Set(hit.map(({ key, field }) => `${key}.${field ?? ''}`))].slice(0, 4).join('、');
        bad.set(type, `${type} 改了 ${what}：${text.slice(0, 300)}`);
      };
      for (const open of opens(s)) {
        if (!as(s, me, () => act.can(type, open)).ok) continue;
        const form: Json = { ...as(s, me, () => act.form(type, open)).vals, reason: '试试' };
        for (const payload of [form, ...(VARIANTS[type] ?? []).map((more) => ({ ...form, ...more }))]) {
          go(payload);
          for (const one of swaps(payload, (id) => others(s, id, foreign))) go(one);
        }
      }
    }
    assert.deepEqual([...bad.values()], []);
  });
// 一次都没办成的等于没查：要补一种点开的办法
test('上面每个带火车的操作都至少办成过一次，不是因为别的原因没通过', () => {
  assert.deepEqual(byTrain.filter((type) => !done.has(type)), []);
});

test('2 级的人只能报自己的任务；接单只有本组组长；请假、换人、改人要 3 级', () => {
  const s = board('2027-03-04'), people = Object.values(s.people).filter((p) => p.active), wrong: string[] = [];
  const low = people.filter((p) => levelOf(p, s.roleLevels) <= 2), notTop = people.filter((p) => levelOf(p, s.roleLevels) < 5);
  let yes = 0;
  // 换一种状态就另算一份
  const asker = (state: State) => {
    const c = calcFresh(state);
    return (type: string, p: Person, payload: Json) => as(state, p, () => canBy(c, type, payload, p)).ok;
  };
  const OWN: [TaskState, string[]][] = [
    ['等开始', ['task.start']],
    ['进行中', ['task.left', 'task.finish', 'test.pass', 'test.reject']],
    ['等确认返修', ['fix.confirm']],
    ['已完成', ['task.actual']]
  ];
  for (const [state, types] of OWN) {
    const can = asker({ ...s, tasks: Object.fromEntries(Object.values(s.tasks).map((t) => [t.id, { ...t, state }])) });
    for (const t of Object.values(s.tasks)) {
      const owner = t.ownerId ?? (t.groupId && s.groups[t.groupId].leadId);
      for (const p of low)
        for (const type of types) {
          if (!can(type, p, { taskId: t.id })) continue;
          yes++;
          if (p.id !== owner) wrong.push(`${type} ${t.id}（负责人 ${owner}）${p.id} 能办`);
        }
    }
  }
  const can = asker(s);
  for (const t of Object.values(s.tasks)) {
    const lead = t.groupId && s.groups[t.groupId].leadId;
    for (const p of notTop)
      if (p.id !== lead && can('work.reply', p, { items: [{ taskId: t.id, how: '接' }] }))
        wrong.push(`work.reply ${t.id}（组长 ${lead}）${p.id} 能办`);
    for (const p of low)
      for (const type of ['task.assign', 'task.ratio', 'task.swap', 'task.split', 'task.replan', 'task.cancel'])
        if (can(type, p, { taskId: t.id })) wrong.push(`${type} ${t.id} ${p.id}（2 级）能办`);
  }
  for (const p of low)
    for (const q of people)
      for (const type of ['person.edit', 'leave.add', 'leave.edit', 'leave.remove'])
        if (can(type, p, { personId: q.id, leaveId: q.leaves[0]?.id })) wrong.push(`${type} ${q.id} ${p.id}（2 级）能办`);
  assert.ok(yes > 100, `本人自己的任务应当能办，只办成 ${yes} 次`);
  assert.deepEqual([...new Set(wrong)].slice(0, 20), []);
});
