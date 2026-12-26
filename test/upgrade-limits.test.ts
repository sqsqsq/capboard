// 1.2.0 里能填的数、早就有的长名字，升级过来以后照样存得回去（N-15）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Entry } from '../src/data/store.ts';
import { act } from '../src/plan/act.ts';
import { calcFresh } from '../src/plan/calc.ts';
import { within } from '../src/plan/ctx.ts';
import '../src/plan/ops.ts';
import type { FieldError, Person, State } from '../src/plan/types.ts';
import { upgradeState } from '../src/plan/upgrade.ts';
import { config } from './support/d1.ts';
import { Desk, set, lineOf } from './support/excel.ts';

const old = JSON.parse(readFileSync(new URL('./fixtures/upgrade-120.json', import.meta.url), 'utf8')) as Record<'common' | 'wide', Entry[]>;
const TODAY = '2027-03-15';
/** 升级来的看板，全年默认的全量测试是 120 人天 */
const upgraded = (): State => upgradeState([...old.common, ...old.wide].filter(({ at }) => at.slice(0, 10) <= TODAY), config, TODAY).state;
const boss = (s: State): Person => Object.values(s.people).find(({ roles }) => roles.includes('管理员'))!;
const errorsOf = (s: State, type: string, payload: object): FieldError[] =>
  within({ state: s, me: boss(s) }, () => act.preview(type, payload)).errors;
/** 打开表单，只动这几格，别的原样交回去 */
const resend = (s: State, type: string, on: object, change: object = {}): FieldError[] => {
  const { vals } = within({ state: s, me: boss(s) }, () => act.form(type, on));
  return errorsOf(s, type, { ...on, ...vals, reason: '调整', ...change });
};
const long = (name: string, n = 60) => name.padEnd(n, '长');

test('N-15 升级库全量测试 120 人天：只改别的格能保存，1000 才拦', () => {
  const s = upgraded(), [train] = Object.values(s.trains), shift = Object.values(s.shifts).find(({ released, off }) => !released && !off)!;
  assert.equal(train.rule.testPd, 120);
  assert.deepEqual(resend(s, 'train.edit', { trainId: train.id }, { name: '车机多端消息火车' }), []);
  assert.deepEqual(resend(s, 'shift.edit', { shiftId: shift.id }, { testPd: 130, note: '加测' }), []);
  for (const [type, on] of [['train.edit', { trainId: train.id }], ['shift.edit', { shiftId: shift.id }]] as const) {
    assert.deepEqual(resend(s, type, on, { testPd: 1000 }), [{ field: 'testPd', text: '全量测试工作量须为 0～999 人天' }]);
  }
});

test('N-15 只有一个测试组时，120 人天都落在它头上也能安排', () => {
  const s = upgraded(), [one, ...more] = Object.values(s.groups).filter(({ kind }) => kind === '测试');
  const used = new Set(more.map(({ id }) => id));
  for (const { id } of more) delete s.groups[id];
  for (const person of Object.values(s.people)) if (used.has(person.groupId!)) person.groupId = one.id;
  for (const task of Object.values(s.tasks)) if (used.has(task.groupId!)) task.groupId = one.id;
  for (const component of Object.values(s.components)) component.testGroups = [];
  const shift = Object.values(s.shifts).find(({ released, off }) => !released && !off)!;
  const rows = [{ groupId: one.id, kind: '全量测试', pd: 120, people: [] }], full = { shiftId: shift.id, testDays: 3, reason: '安排全量测试' };
  assert.deepEqual(errorsOf(s, 'full.set', { ...full, testPd: 120, rows }), []);
  assert.deepEqual(errorsOf(s, 'full.set', { ...full, testPd: 1000, rows }), [{ field: 'testPd', text: '全量测试工作量须为 0～999 人天' }]);
});

test('N-15 升级库导出再原样导回：没有变化；1000 才拦', async () => {
  const desk = new Desk(upgraded()), as = boss(desk.state).name, book = await desk.export();
  const same = desk.check(book, as);
  assert.deepEqual([same.canConfirm, same.changed, same.issues.filter(({ level }) => level === '错误')], [true, false, []]);
  const line = lineOf(book, '火车', '版本火车'), head = '全量测试工作量（人天）';
  const errors = (value: number) => desk
    .check(set(book, '火车', line, head, value), as)
    .issues.filter(({ level }) => level === '错误')
    .map(({ message }) => message);
  assert.deepEqual(errors(130), []);
  assert.deepEqual(errors(1000), ['全量测试工作量（人天）须在 0～999 之间']);
});

test('N-15 早就有的长名字，不改就不拦；改了照样限长', () => {
  const s = upgraded(), task = Object.values(s.tasks).find((one) => one.state === '等开始')!, demand = s.demands[task.demandId];
  const content = Object.values(s.contents).find((one) => one.demandId === demand.id)!,
    person = Object.values(s.people).find(({ active, groupId }) => active && groupId)!;
  const group = Object.values(s.groups)[0],
    leave = { id: 'lv-1', from: '2027-04-06', to: '2027-04-07', why: long('年假', 120) },
    other = Object.values(s.others).find((one) => one.to > TODAY)!;
  const shift = Object.values(s.shifts).find(({ released, off }) => !released && !off)!;
  Object.assign(demand, { urgent: '紧急', urgentWhy: long('客户要', 250) });
  Object.assign(person, { empNo: 'E'.repeat(45) });
  person.leaves = [leave];
  shift.note = long('备注', 250);
  for (const one of [demand, content, task, person, group, other]) one.name = long(one.name);
  const cases: [string, object, object, object][] = [
    ['demand.edit', { demandId: demand.id }, { desc: '补充说明' }, { name: long('新名', 41) }],
    ['demand.edit', { demandId: demand.id }, { desc: '补充说明' }, { urgentWhy: long('新理由', 201) }],
    ['content.edit', { contentId: content.id }, { needTest: false }, { name: long('新名', 41) }],
    ['person.edit', { personId: person.id }, { max: 60 }, { name: long('新名', 41) }],
    ['person.edit', { personId: person.id }, { max: 60 }, { empNo: 'F'.repeat(41) }],
    ['group.edit', { groupId: group.id }, {}, { name: long('新名', 41) }],
    ['other.edit', { otherId: other.id }, { to: '2027-05-31' }, { name: long('新名', 41) }],
    ['leave.edit', { personId: person.id, leaveId: leave.id }, { to: '2027-04-08' }, { why: long('新原因', 101) }],
    ['shift.edit', { shiftId: shift.id }, { testPd: 130 }, { note: long('新备注', 201) }],
  ];
  for (const [type, on, fine, bad] of cases) {
    assert.deepEqual(resend(s, type, on, fine), [], `${type} 只改 ${Object.keys(fine)}`);
    assert.deepEqual(resend(s, type, on, { ...fine, ...bad }).map(({ field }) => field), Object.keys(bad), type);
  }
  const rows = (change: object) => within({ state: s, me: boss(s) }, () => {
    const { vals } = act.form('work.split', { demandId: demand.id });
    return act.preview('work.split', {
      ...vals,
      demandId: demand.id,
      rows: vals.rows.map((one: { id: string }) => (one.id === task.id ? { ...one, ...change } : one))
    }).errors;
  });
  assert.deepEqual(rows({ pd: 3 }), []);
  assert.deepEqual(rows({ name: long('新名', 41) }).map(({ text }) => text), ['最多 40 个字，当前 41 个']);
});

test('N-15 1.2.0 的大任务：几百人天能分配、能更新剩余，1000 才拦', () => {
  const s = upgraded(),
    going = Object.values(s.tasks).find((one) => one.state === '进行中')!,
    next = Object.values(s.tasks).find((one) => one.state === '等开始' && one.pd)!;
  Object.assign(going, { pd: 500, left: 450 });
  next.pd = 300;
  assert.ok(calcFresh(s));
  assert.deepEqual(resend(s, 'task.left', { taskId: going.id }, { left: 440 }), []);
  assert.deepEqual(resend(s, 'task.left', { taskId: going.id }, { left: 1000 }).map(({ field }) => field), ['left']);
  assert.deepEqual(resend(s, 'task.assign', { taskId: next.id }), []);
  assert.deepEqual(resend(s, 'task.assign', { taskId: next.id }, { pd: 1000 }).map(({ field }) => field), ['pd']);
});
