import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyChanges, diffState, type Change } from '../src/plan/changes.ts';
import { now, within, type Ctx } from '../src/plan/ctx.ts';
import type { State } from '../src/plan/types.ts';

const base = () => ({
  v: 2,
  today: '2027-03-04',
  seq: 9000,
  sourceOn: true,
  roleLevels: { 开发经理: 4, 测试经理: 3 },
  order: ['D1', 'D2'],
  calendar: {
    source: '文件',
    range: { from: '2026-12-01', to: '2027-12-31' },
    holidays: [],
    workWeekends: [],
    edits: { '2027-03-13': { work: true, name: '加班' } }
  },
  people: { dev1: { id: 'dev1', name: '开发 1', leaves: [] } },
  groups: {},
  components: {},
  versions: {},
  trains: {},
  shifts: {},
  demands: { D1: { id: 'D1' }, D2: { id: 'D2' } },
  contents: {},
  targets: {},
  srs: {},
  ars: {},
  tasks: {
    K1: { id: 'K1', people: ['dev1'], soon: ['K9'], plan: { start: '2027-03-04', end: null }, suggest: { ar: 'AR-1' } },
    K2: { id: 'K2', people: [] }
  },
  needs: {},
  rounds: {},
  others: {},
  diffs: {},
  applies: {},
  refresh: { last: null, at: {}, runs: [], gaps: [] },
}) as unknown as State;
// 上面那份只写了用得到的几格，还故意留了怪的，不照真的类型查
const edit = (f: (s: any) => void) => {
  const s = structuredClone(base());
  f(s);
  return s as State;
};
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));

// 直接套、存成 JSON 取出来再套，都要和改后的一样
const round = (after: State, want: Change[]) => {
  const before = base(), list = diffState(before, after), stored = plain(list) as Change[];
  assert.deepEqual(list, want);
  assert.deepEqual(stored, want, '存取一圈变了');
  for (const l of [list, stored]) assert.deepEqual(plain(applyChanges(before, l)), plain(after));
  assert.deepEqual(before, base(), '改到了原来那份');
};

test('改字段、删字段、改成空', () => round(
  edit((s) => {
    s.tasks.K1.people = ['dev2'];
    delete s.tasks.K1.soon;
    s.tasks.K1.plan = null;
    s.tasks.K1.nudged = '2027-03-04';
  }),
  [
    { key: 'tasks/K1', field: 'people', before: ['dev1'], after: ['dev2'] },
    { key: 'tasks/K1', field: 'plan', before: { start: '2027-03-04', end: null }, after: null },
    { key: 'tasks/K1', field: 'nudged', after: '2027-03-04' },
    { key: 'tasks/K1', field: 'soon', before: ['K9'] },
  ]
));
test('新增、删除记录', () => round(
  edit((s) => {
    s.tasks.K3 = { id: 'K3', people: [] };
    delete s.demands.D2;
  }),
  [
    { key: 'demands/D2', before: { id: 'D2' } },
    { key: 'tasks/K3', after: { id: 'K3', people: [] } },
  ]
));
test('单值、单个对象、日历改动', () => round(
  edit((s) => {
    s.seq = 9001;
    s.order = ['D2', 'D1'];
    s.sourceOn = false;
    s.roleLevels.开发经理 = 3;
    s.refresh.fail = null;
    s.calendar.edits['2027-03-14'] = { work: true, name: '' };
    delete s.calendar.edits['2027-03-13'];
  }),
  [
    { key: 'calendar/2027-03-13', before: { work: true, name: '加班' } },
    { key: 'calendar/2027-03-14', after: { work: true, name: '' } },
    { key: 'seq', before: 9000, after: 9001 },
    { key: 'sourceOn', before: true, after: false },
    { key: 'order', before: ['D1', 'D2'], after: ['D2', 'D1'] },
    { key: 'roleLevels', field: '开发经理', before: 4, after: 3 },
    { key: 'refresh', field: 'fail', after: null },
  ]
));
test('没变就没有改动；日期、日历文件的内容不算', () => {
  round(edit(() => {}), []);
  assert.deepEqual(
    diffState(
      base(),
      edit((s) => {
        s.today = '2027-03-05';
        s.calendar.holidays.push({ name: '清明', from: '2027-04-03', to: '2027-04-05' });
      })
    ),
    []
  );
});
test('存成 JSON 会变样的值当场报错，藏在里面的也一样', () => {
  for (const v of [undefined, NaN, Infinity, { a: undefined }, [undefined], { a: [{ b: NaN }] }, new Date(0)])
    assert.throws(() => diffState(base(), edit((s) => { s.tasks.K1.plan = v; })), /不能存/);
  assert.throws(() => diffState(base(), edit((s) => { s.tasks.K1.suggest.pad = undefined; })), /tasks\/K1\.suggest\.pad/);
  assert.throws(() => diffState(base(), edit((s) => { s.tasks.K3 = { id: 'K3', by: undefined }; })), /不能存/);
});
test('没变的共用引用', () => {
  const before = base(), after = applyChanges(before, [{ key: 'tasks/K1', field: 'people', before: ['dev1'], after: [] }]);
  assert.notEqual(after, before);
  assert.notEqual(after.tasks, before.tasks);
  assert.notEqual(after.tasks.K1, before.tasks.K1);
  assert.equal(after.tasks.K2, before.tasks.K2);
  assert.equal(after.people, before.people);
  assert.equal(after.calendar, before.calendar);
  assert.equal(applyChanges(before, []), before);
});
test('认不出、对不上的报错', () => {
  for (const c of [
    { key: 'nope/K1', field: 'x', after: 1 },
    { key: 'today', after: '2027-03-05' },
    { key: 'tasks/没有', field: 'people', after: [] },
    { key: 'order', before: [] },
    { key: 'tasks/__proto__', after: { a: 1 } }
  ] as Change[]) assert.throws(() => applyChanges(base(), [c]), JSON.stringify(c));
});
test('within 跑完复原，里面不能等', () => {
  const a = { state: base(), me: null } as Ctx, b = { state: base(), me: null } as Ctx;
  assert.throws(() => now(), /还没有当前数据/);
  within(a, () => {
    assert.throws(
      () => within(b, () => {
        assert.equal(now(), b);
        throw new Error('坏了');
      }),
      /坏了/
    );
    assert.equal(now(), a);
  });
  assert.throws(() => within(a, async () => 1), /同步/);
  assert.throws(() => now(), /还没有当前数据/);
});
