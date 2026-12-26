import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as view from '../src/web/entry-view.ts';

const redirect = { kind: 'redirect', url: 'x' } as const, account = { empNo: 'V201', name: '开发丁' };
const base: any = {
  account: null,
  me: null,
  level: 0,
  admin: false,
  apply: null,
  approveFromLevel: 3,
  loginMode: redirect,
  instance: '正式'
};
const waiting: any = {
  id: 'ap1',
  empNo: 'V201',
  name: '开发丁',
  roles: ['开发', '开发组长'],
  granted: [],
  pending: ['开发组长'],
  listed: false,
  status: '待批',
  submittedAt: '2027-03-04'
};

test('H-08 H-20 H-70 没进来的人分得清：没登录、还没加入、等批、被驳回、在名单里', () => {
  const at = (more: object) => view.stageOf({ ...base, ...more });
  assert.deepEqual(
    [
      at({}),
      at({ account }),
      at({ account, apply: waiting }),
      at({ account, apply: { ...waiting, status: '已驳回' } }),
      at({ account, me: 'dev1' })
    ],
    ['login', 'join', 'waiting', 'refused', 'in']
  );
  assert.equal(at({ loginMode: { kind: 'pick-person' } }), 'pick');
  for (const stage of ['pick', 'login', 'broken', 'join', 'waiting', 'refused'] as const) {
    const head = view.headOf(stage, { ...base, account });
    assert.ok(head.title && head.text && view.TOP[stage], stage);
  }
});

test('H-28 登录插件坏了：明说不可用，不说成没登录，也不退回选人登录', () => {
  assert.equal(view.stageOf({ ...base, loginError: true }), 'broken');
  assert.equal(view.stageOf({ ...base, loginMode: { kind: 'broken' } }), 'broken');
  assert.match(view.headOf('broken', base).text, /各页仍可查看.*请重新登录，或稍后重试，.*联系看板管理员/);
  assert.match(view.headOf('broken', { ...base, loginMode: { kind: 'broken' } }).text, /不能修改；各页仍可查看。请稍后重试/, '连登录地址都没有的，不叫人去登录');
});

test('H-20 H-35 选角色时看得到几级、做什么、要不要批、是不是已有', () => {
  const rows = view.roleRows([{ role: '开发组长', level: 4 }, { role: '开发', level: 2 }], 3, ['开发']);
  assert.deepEqual(rows.map(({ role, ask, owned }) => [role, ask, owned]), [['开发', false, true], ['开发组长', true, false]], '低的在前');
  assert.ok(rows.every((row) => row.does));
  assert.match(view.rolesHint(3), /3 级及以上需管理员批准/);
});

test('H-24 名单里已有同名的人：提交前就告诉本人要管理员确认', () => {
  const state: any = { people: { p1: { name: '开发丁' } } };
  assert.match(view.twin(state, { me: null }, ' 开发丁 '), /由管理员确认是否为本人/);
  assert.equal(view.twin(state, { me: null }, '开发戊'), '');
  assert.equal(view.twin(state, { me: 'p1' }, '开发丁'), '', '已经在名单里的人申请角色，不算重名');
});

test('H-22 等批的那一条：首页说走到哪一步，菜单里能撤回；5 级没有“申请角色”', () => {
  assert.deepEqual(
    (['login', 'join', 'waiting'] as const).map((stage) => view.steps(stage, { account, apply: waiting }).map((x) => x.state)),
    [['now', 'next', 'next'], ['done', 'now', 'next'], ['done', 'now', 'next']]
  );
  const listed = { ...base, account, me: 'dev1', level: 2 };
  assert.deepEqual(view.menuOf(listed), { wait: '', withdraw: false, apply: true, swap: false });
  assert.deepEqual(view.menuOf({ ...listed, apply: waiting }), { wait: '等待批准：开发组长，3 月 4 日提交', withdraw: true, apply: false, swap: false });
  assert.equal(view.menuOf({ ...listed, level: 5 }).apply, false);
  assert.deepEqual(view.refusal({ ...waiting, status: '已驳回', reason: '请先跟组长确认', decidedByName: '管理员甲', decidedAt: '2027-03-05' }), {
    who: '管理员甲于 3 月 5 日驳回',
    roles: '开发组长',
    reason: '请先跟组长确认'
  });
});

test('A-20 只有体验实例能切换身份', () => {
  const pick = { ...base, loginMode: { kind: 'pick-person' }, approveFromLevel: null, me: 'dev1' };
  assert.equal(view.menuOf({ ...pick, instance: '体验' }).swap, true);
  assert.equal(view.menuOf(pick).swap, false);
});

test('H-08 选人：按组排，没分组的在最后；搜姓名、工号、角色、组都行，空格不碍事', () => {
  const people: any = [
    { id: 'a', name: '产品甲', roles: ['产品'], group: null },
    { id: 'b', name: '开发 1', empNo: 'a0042', roles: ['开发'], group: '客户端组' },
    { id: 'c', name: '测试 1', roles: ['测试'], group: '测试一组' }
  ];
  assert.deepEqual(view.pickRows(people, '').map((x) => x.group), ['客户端组', '测试一组', '未分组']);
  assert.deepEqual(view.pickRows(people, '开发1').flatMap((x) => x.rows.map((p) => p.id)), ['b']);
  assert.deepEqual(view.pickRows(people, '测试一组').flatMap((x) => x.rows.map((p) => p.id)), ['c']);
  assert.deepEqual(view.pickRows(people, 'A0042').flatMap((x) => x.rows.map((p) => p.id)), ['b']);
  assert.deepEqual(view.pickRows(people, '没有'), []);
});

test('O-01 A-04 顶上只出最要紧的一条，每条都有下一步', () => {
  const link = { down: false, old: false, lost: null } as const,
    text = (part: object) => view.linkText({ ...link, ...part }, base, '10:21')?.act;
  assert.deepEqual(
    [text({}), text({ down: true, old: true }), text({ lost: 'expired' }), text({ lost: 'other' }), text({ old: true })],
    [undefined, '重试', '重新登录', '刷新页面', '刷新页面']
  );
  assert.match(view.linkText({ ...link, down: true }, base, '10:21')!.text, /10:21/);
  assert.match(view.pastText('2026-11-05', true), /2026 年 11 月 5 日的数据，只能查看.*升级以前的数据，按 2.0.0 的格式显示/);
  assert.doesNotMatch(view.pastText('2027-03-01', false), /升级以前/);
});

test('H-21 别人刚做了什么：最近一次写清，更早的只数一下', () => {
  const one = (seq: number, title: string): any => ({ seq, at: '2027-03-01T10:21:00+08:00', byName: '开发经理甲', title });
  assert.deepEqual(view.newsText([one(9, '已调整顺序'), one(8, '已排期')]), { text: '开发经理甲：已调整顺序', more: '另有 1 次更新', at: '10:21' });
  assert.equal(view.newsText([]), null);
});
