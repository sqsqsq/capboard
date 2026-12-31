// 正式版核心和原型不一样的几处：State 里有什么、等级可改、每天到点的事、去处、为什么办不了、日历范围。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sceneData } from '../src/demo/store.ts';
import { act as plan, levelOf, simulate } from '../src/plan/act.ts';
import { addDays } from '../src/plan/base.ts';
import { diffState } from '../src/plan/changes.ts';
import { within } from '../src/plan/ctx.ts';
import { hrefOf } from '../src/plan/link.ts';
import { q } from '../src/plan/query.ts';
import { tick } from '../src/plan/tick.ts';
import type { Id, State } from '../src/plan/types.ts';

const scene = (id: string) => sceneData(id).state;
const as = <T>(state: State, me: Id | null, f: () => T) => within({ state, me: me ? state.people[me]! : null }, f);

test('State 里没有变更记录、通知和模拟情况；场景取两次是两份，改一份不影响另一份', () => {
  const s = scene('s0');
  assert.deepEqual(
    Object.keys(s).sort(),
    [
      'applies', 'ars', 'calendar', 'components', 'contents', 'demands', 'diffs', 'groups', 'hands', 'loans', 'needs', 'order', 'others', 'people', 'refresh',
      'roleLevels', 'rounds', 'seq', 'shifts', 'sourceOn', 'srs', 'targets', 'tasks', 'today', 'trains', 'v', 'versions'
    ]
  );
  s.demands.D1!.name = '改过';
  assert.notEqual(scene('s0').demands.D1!.name, '改过');
  assert.ok(sceneData('m8').logs.length && sceneData('m8').notices.length);
  assert.throws(() => sceneData('没有的'), /没有这个场景/);
});

test('角色对应几级看数据里的：改了马上按新的判断', () => {
  const s = scene('s0'), low: State = { ...s, roleLevels: { ...s.roleLevels, 开发经理: 2 } };
  const can = (state: State) => as(state, 'dm', () => [levelOf(state.people.dm), plan.can('plan.order').ok]);
  assert.deepEqual([can(s), can(low)], [[4, true], [2, false]]);
});

test('办不了的都带原因的类别，服务端照它给错误码', () => {
  const s = scene('s0');
  const code = (me: Id, type: string, payload = {}) => {
    const { ok, code, reason } = as(s, me, () => plan.can(type, payload));
    assert.ok(!ok && reason, type);
    return code;
  };
  assert.equal(code('adm', '没有的操作'), 'type');
  assert.equal(code('adm', 'task.finish', { taskId: 'K0' }), 'gone');
  assert.equal(code('pm1', 'person.add'), 'level');
  assert.equal(code('dmc', 'plan.set', { items: [{ targetId: 'T3' }] }), 'train');
  assert.equal(code('dm', 'train.archive', { trainId: 'am' }), 'gate');
});

test('试办不改传进来的数据；变更记录和通知单独给出，不在新的 State 里', () => {
  const s = scene('s0'), was = JSON.stringify(s), me = s.people.dla!;
  const r = as(s, 'dla', () => simulate(
    'task.swap',
    { ...plan.form('task.swap', { taskId: 'K105', fromId: 'dev3' }).vals, taskId: 'K105', fromId: 'dev3', toId: 'dev6' },
    me, true
  ));
  assert.ok(r.ok);
  assert.equal(JSON.stringify(s), was);
  assert.ok(r.logs.length && r.notices.length && !('logs' in r.state) && !('notices' in r.state));
  assert.deepEqual(r.state.tasks.K105!.people, ['dev6']);
  assert.equal(r.receipt.title, as(s, 'dla', () => plan.preview('task.swap', { taskId: 'K105', fromId: 'dev3', toId: 'dev6' })).title);
});

test('每天到点的事：不改传进来的数据，只记系统标记，同一天再跑不重复提醒到期', () => {
  let s = scene('m4'), nudged = 0;
  for (let n = 0; n < 12; n++) {
    s = { ...s, today: addDays(s.today, 1) };
    const was = JSON.stringify(s), { state, notices, events } = tick(s);
    assert.equal(JSON.stringify(s), was);
    assert.equal(notices.length > 0, events.length > 0);
    for (const c of diffState(s, state)) assert.ok(c.key === 'seq' || ['called', 'nudged'].includes(c.field!), JSON.stringify(c));
    const again = tick(state).notices.filter((x) => /已到期|应开始/.test(x.text));
    assert.deepEqual(again, []);
    nudged += notices.filter((x) => /已到期|应开始/.test(x.text)).length;
    s = state;
  }
  assert.ok(nudged > 0);
});

test('每天到点的事：不发车的班次不再提醒封版、上车、发布', () => {
  const s = scene('m4'),
    told = (off: boolean) => {
      const t = structuredClone(s);
      if (off) for (const k of Object.values(t.shifts)) if (!k.released) k.off = { on: s.today, by: null, reason: '不发车' };
      return Array.from({ length: 60 }, (_, n) => tick({ ...t, today: addDays(s.today, n + 1) }).notices)
        .flat()
        .filter(({ link }) => link && 'kind' in link && link.kind === 'shift');
    };
  assert.ok(told(false).length > 0);
  assert.deepEqual(told(true), []);
});

test('去处：任务是自己的去“我的任务”，别人的去那条需求；页面和参数照写，空的不写', () => {
  const s = scene('s0'),
    t = s.tasks.K104!,
    of = (me: Id | null) => hrefOf({ kind: 'task', id: 'K104' }, { state: s, me: me ? s.people[me]! : null });
  assert.equal(of(t.ownerId), '#/mine?task=K104');
  assert.equal(of('pm1'), `#/demand/${t.demandId}/work?task=K104`);
  assert.equal(of(null), of('pm1'));
  assert.equal(
    as(s, 'pm1', () => hrefOf({ kind: 'target', id: 'T3' })),
    `#/demand/${s.contents[s.targets.T3!.contentId]!.demandId}/plan?target=T3`
  );
  assert.equal(hrefOf({ kind: 'shift', id: 'am-9.3' }), '#/version/shift/am-9.3');
  assert.equal(hrefOf({ page: 'team', params: { group: 'gcl', work: '' } }), '#/team?group=gcl');
});

test('日历到哪年用日历文件的，不写死 2027 年', () => {
  const s = scene('s0'), next: State = { ...s, calendar: { ...s.calendar, range: { from: '2026-12-01', to: '2028-12-31' } } };
  const line = (state: State) => JSON.stringify(as(state, 'adm', () => q.settings()));
  assert.match(line(s), /已维护 2027 年节假日/);
  assert.match(line(next), /已维护 2028 年节假日/);
});
