// 准备清单和“每级能做什么”。空库的四个阶段走真服务，其余在演示数据上改几样再算。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { sceneData } from '../src/demo/store.ts';
import { act as plan, rolesFrom } from '../src/plan/act.ts';
import { noMaps } from '../src/plan/act-version.ts';
import { calc } from '../src/plan/calc.ts';
import { within, type Ctx } from '../src/plan/ctx.ts';
import { DOES, levelRows, ready, type Ready } from '../src/plan/ready.ts';
import { defs } from '../src/plan/registry.ts';
import type { Cycle, Group, Id, Level, Person, Role, State } from '../src/plan/types.ts';
import { board, type Board } from './support/keep.ts';
import { BAD, talk } from './support/plan-check.ts';

const TODAY = '2027-03-04', LEVELS = [1, 2, 3, 4, 5] as const;
const rules = { admins: ['V900'], approveFromLevel: 3 as Level };
type Rules = Ctx['rules'];

/** 演示数据的一份副本，先改几样。 */
function demo(change: (s: State) => void = () => undefined): State {
  const state = structuredClone(sceneData('s0').state);
  change(state);
  return state;
}
/** 某人看到的清单；每句都过一遍用词。 */
function look(state: State, who: Id, mode?: Rules): Ready {
  const got = within({ state, me: state.people[who], rules: mode }, () => ready(calc(state), state.people[who], '来源正常'));
  for (const text of [got.line, ...got.checklist.flatMap((k) => [k.title, k.why, k.text]), ...got.later.flatMap((k) => [k.title, k.text])])
    assert.ok(!BAD.test(text) && !talk(text), `用词：${text}`);
  for (const k of got.checklist) assert.ok(!k.why.includes(k.title), `${k.title}：说明里不重复标题`);
  return got;
}
const item = (got: Ready, key: string) => got.checklist.find((k) => k.key === key);
const said = (got: Ready, key: string) => { const k = item(got, key); return k && `${k.ok ? '好' : '缺'}｜${k.text}`; };
const undone = (got: Ready) => got.checklist.filter((k) => !k.ok && k.key !== 'source').map((k) => k.key);
const keys = (got: Ready) => got.checklist.map((k) => k.key);
const person = (id: Id, name: string, more: Partial<Person> = {}): Person => (
  { id, name, roles: [], groupId: null, max: 100, leaves: [], active: true, ...more }
);
const group = (id: Id, name: string, kind: Group['kind'], more: Partial<Group> = {}): Group => (
  { id, name, kind, mode: '名单', headcount: 0, leadId: null, ...more }
);

/* ---------- 空库 ---------- */
test('H-31 空库四个阶段：没建组、没建火车的不写成已就绪；照清单从上往下办，办一项少一项；按等级只给能做的', async (t) => {
  const b: Board = await board(t, { data: 'empty', accounts: { admins: ['V900'] } });
  await b.s.call('/session', ['V900', '管理员甲']);
  await b.refresh();
  const idOf = (name: string) => Object.values(b.state.people).find((p) => p.name === name)!.id;
  const adm = idOf('管理员甲'), see = (who = adm) => look(b.state, who, rules);
  const later = (got: Ready) => got.later.map((k) => k.key);
  // 统一账号按工号认人，表单按名单里的编号填，所以不用 b.go
  const send = async (type: string, payload: object, set: Record<string, unknown>) => {
    const vals = within({ state: b.state, me: b.state.people[adm], rules }, () => structuredClone(plan.form(type, payload).vals));
    await b.s.done(type, { ...payload, ...vals, ...set }, 'V900');
    await b.refresh();
  };
  const go = async (key: string, set: Record<string, unknown>) => {
    const act = item(see(), key)?.act;
    assert.ok(act?.ok, `${key} 当场能办：${act?.reason}`);
    await send(act.type, act.payload, set);
  };
  // 只有管理员
  let got = see();
  assert.deepEqual(undone(got), ['people', 'capacity', 'handover', 'roles', 'comps', 'trains']);
  assert.deepEqual(later(got), ['groups', 'leads', 'managers', 'shifts', 'maps', 'dates', 'tests', 'demand'], '前面没办的另放，不写成已就绪');
  assert.deepEqual([said(got, 'calendar'), said(got, 'capacity'), said(got, 'trains')],
    ['好｜已维护 2027 年节假日和调休', '缺｜尚未建组，任务无法分配', '缺｜尚未新建火车']);
  assert.deepEqual([got.line, said(got, 'people')], ['6 项配置待完善', '缺｜名单中只有管理员']);
  // 有人加入：多出“分组”，还没有组，先给建组
  assert.equal((await b.s.call('/join', ['V601', '开发 1'], { roles: ['开发'], groupId: null })).status, 200);
  await b.refresh();
  got = see();
  assert.equal(said(got, 'groups'), '缺｜开发 1 未分组，无法安排工作');
  assert.deepEqual([item(got, 'groups')?.act?.type, item(got, 'groups')?.act?.label], ['group.edit', '新建组']);
  assert.deepEqual(see(idOf('开发 1')).checklist, [], '2 级没有清单');
  assert.equal(see(idOf('开发 1')).line, '6 项配置由更高等级的人员处理', '也不写成都好了');
  assert.equal(said(see(), 'people'), '好｜名单中有 2 人');
  // 建组、分组、指定组长
  await go('capacity', { name: '开发甲组', kind: '开发' });
  assert.equal(said(see(), 'capacity'), '缺｜尚无测试组，开发甲组暂无可用人员');
  assert.equal(said(see(), 'leads'), '缺｜开发甲组暂无组长');
  await go('groups', { groupId: Object.keys(b.state.groups)[0] });
  assert.equal(said(see(), 'groups'), '好｜开发、SE、测试均已分组');
  await go('capacity', { name: '测试一组', kind: '测试', mode: '人数', headcount: 2 });
  assert.equal(said(see(), 'capacity'), '好｜有可用人员的开发组 1 个、测试组 1 个');
  await go('handover', { name: '开发经理甲', empNo: 'V201', roles: ['开发经理'] });
  assert.equal(said(see(), 'handover'), '好｜开发经理甲可管理班次、排期和发布');
  for (const { id } of Object.values(b.state.groups)) {
    assert.equal(item(see(), 'leads')?.act?.payload && (item(see(), 'leads')!.act!.payload as { groupId: Id }).groupId, id);
    await go('leads', { leadId: idOf('开发经理甲') });
  }
  assert.equal(said(see(), 'leads'), '好｜各组均已指定组长');
  // 建火车：管火车的几项都出来了
  await go('trains', { name: '安卓主线', managers: [idOf('开发经理甲')], firstOn: '2027-04-01', count: 2 });
  got = see();
  assert.deepEqual([later(got), said(got, 'trains'), said(got, 'managers')], [['maps'], '好｜1 列火车运行中', '好｜各列火车均已指定管理人']);
  assert.deepEqual(undone(got), ['roles', 'comps', 'shifts', 'dates', 'tests', 'demand']);
  assert.equal(said(got, 'dates'), '缺｜2027 年发布安排未确认：安卓主线');
  // 3 级、4 级只看到自己能做的
  await send('person.add', {}, { name: '测试经理甲', empNo: 'V301', roles: ['测试经理'] });
  assert.deepEqual(keys(see(idOf('测试经理甲'))), ['people', 'capacity', 'groups', 'leads', 'comps', 'tests', 'demand']);
  assert.deepEqual(keys(see(idOf('开发经理甲'))), ['calendar', 'people', 'capacity', 'groups', 'leads', 'comps', 'trains', 'shifts', 'dates', 'tests', 'demand']);
  assert.match(see(idOf('测试经理甲')).line, /^3 项配置待完善，另有 \d 项配置由更高等级的人员处理$/);
  // 班次补够、两组确认完就没有
  for (let n = 0; n < 6 && !item(see(), 'shifts')!.ok; n++) await go('shifts', { reason: '补后面的班次' });
  await go('dates', {});
  await go('tests', {});
  await go('comps', { name: '客户端', project: '手机端' });
  await go('demand', { name: '第一条需求' });
  assert.deepEqual([undone(see()), later(see())], [['roles', 'maps'], []]);
});

/* ---------- 组和人 ---------- */
test('H-32 开发、测试各要有一个有可用人员的组：没人、还没进组、一直请假、投入 0% 都不算；按人数的看人数', () => {
  const dev = group('g1', '开发甲组', '开发', { mode: '人数', headcount: 1 }), qa = group('g2', '测试一组', '测试');
  const at = (groups: Group[], people: Person[] = []) => {
    const state = demo((s) => {
      s.groups = Object.fromEntries(groups.map((g) => [g.id, g]));
      s.tasks = {};
      for (const p of Object.values(s.people)) p.groupId = null;
      for (const p of people) s.people[p.id] = p;
    });
    return said(look(state, 'adm'), 'capacity');
  };
  const one = (more: Partial<Person>) => at([dev, qa], [person('x1', '测试甲', { roles: ['测试'], groupId: 'g2', ...more })]);
  const good = '好｜有可用人员的开发组 1 个、测试组 1 个', none = '缺｜测试一组暂无可用人员';
  assert.equal(at([dev, qa]), none);
  assert.equal(at([dev, { ...qa, mode: '人数', headcount: 0.5 }]), good);
  assert.equal(one({}), good);
  assert.equal(one({ joinOn: '2027-06-01' }), good, '以后才来的也算');
  assert.equal(one({ joinOn: '2028-06-01' }), none);
  assert.equal(one({ leaves: [{ id: 'l1', from: TODAY, to: '2028-01-31', why: '长假' }] }), none);
  assert.equal(one({ max: 0 }), none);
  assert.equal(at([dev, group('g3', 'SE 组', 'SE', { mode: '人数', headcount: 1 })]), '缺｜尚无测试组', 'H-34 没有测试组不能算人力够');
});

test('H-33 交接：名单里有能登录的 4 级人员才算；管理员不算；统一账号要有工号；有人在申请就给审批', () => {
  const at = (people: Person[], mode?: Rules, change: (s: State) => void = () => undefined) => {
    const state = demo((s) => {
      s.people = Object.fromEntries([person('adm', '管理员甲', { empNo: 'V900', roles: ['管理员'] }), ...people].map((p) => [p.id, p]));
      s.applies = {};
      change(s);
    });
    return item(look(state, 'adm', mode), 'handover')!;
  };
  const boss = person('x1', '开发经理甲', { roles: ['开发经理'] });
  const none = at([], rules);
  assert.deepEqual([none.ok, none.text, none.act?.type], [false, '暂无 4 级人员（开发组长、开发经理）', 'person.add']);
  assert.equal(at([person('x2', '测试经理甲', { empNo: 'V301', roles: ['测试经理'] })], rules).ok, false, '3 级管不了发布');
  assert.equal(at([{ ...boss, empNo: 'V201' }], rules).ok, true);
  const noNo = at([boss], rules);
  assert.deepEqual([noNo.ok, noNo.text, noNo.act?.type], [false, '开发经理甲未填写工号，无法登录', 'person.edit']);
  assert.equal(at([boss]).ok, true, '选人模式不看工号');
  assert.equal(at([{ ...boss, leaveOn: '2027-03-01' }]).ok, false, '已经离开的不算');
  const roles: Role[] = ['开发经理'];
  const asked = at([], rules, (s) => {
    s.applies.a1 = {
      id: 'a1', empNo: 'V201', name: '开发经理乙', roles, granted: [], pending: roles, listed: false,
      status: '待批', submittedAt: `${TODAY}T09:00:00+08:00`
    };
  });
  assert.deepEqual([asked.text, asked.act?.type, asked.act?.ok], ['开发经理乙申请开发经理，尚未审批', 'apply.approve', true]);
});

/* ---------- 火车 ---------- */
test('C-19 发布安排、测试安排分两项：只确认一组，另一组还在清单里；都确认了两项都好', async (t) => {
  const b = await board(t), see = (who = 'adm') => look(b.state, who);
  assert.match(said(see(), 'dates')!, /^缺｜2027 年发布安排未确认：.+等 \d 列火车$/);
  const clear = async (key: 'dates' | 'tests') => {
    for (let n = 0; n < 12 && !item(see(), key)!.ok; n++) {
      const { type, payload } = item(see(), key)!.act!;
      await b.go('adm', type, payload);
    }
  };
  await clear('dates');
  assert.deepEqual([said(see(), 'dates'), item(see(), 'tests')?.ok], ['好｜2027 年发布安排均已确认', false]);
  assert.match(said(see('tm'), 'tests')!, /^缺｜2027 年测试安排未确认/);
  await clear('tests');
  assert.equal(said(see(), 'tests'), '好｜2027 年测试安排均已确认');
});

test('C-14 C-19 跨两年：只提还没确认的最早一年，班次也只数那一年的；4 级的先给他管的那一列', () => {
  const train = 'am', state = demo((s) => {
    for (const t of Object.values(s.trains)) if (t.id !== train) t.status = '归档';
    const own = Object.values(s.shifts).filter((k) => k.trainId === train && !k.released && k.kind === '常规');
    own.at(-1)!.over = { ...own.at(-1)!.over, release: '2028-01-12', seal: '2028-01-06' };
  });
  const name = state.trains[train].name, count = (year: string) => within({ state, me: null }, () => {
    const c = calc(state);
    return c.shiftsOf(train).filter((k) => k.kind === '常规' && c.shift[k.id].release.startsWith(year)).length;
  });
  const both = (s: State) => { const k = item(look(s, 'adm'), 'dates')!; return `${k.text}｜${k.why.split('，')[0]}`; };
  assert.equal(both(state), `2027 年发布安排未确认：${name}｜共 ${count('2027')} 个班次`);
  state.trains[train].confirms = { 2027: { dates: { on: TODAY, by: 'adm', was: {} } } };
  const next = structuredClone(state);
  assert.equal(both(next), `2028 年发布安排未确认：${name}｜共 ${count('2028')} 个班次`);
  assert.match(said(look(next, 'adm'), 'tests')!, /^缺｜2027 年测试安排未确认/, '两组各看各的');
  // 几列都没确认：给开发经理的是他管的那一列
  const all = demo(), mine = Object.values(all.trains).find((t) => t.status === '运行' && !t.managers.includes('dm'))!;
  const act = item(look(all, mine.managers[0]), 'dates')!.act!;
  assert.deepEqual([act.ok, all.trains[(act.payload as { trainId: Id }).trainId].managers.includes(mine.managers[0])], [true, true]);
});

test('C-14 H-71 一列火车还没有班次不算就绪；补了班次、确认了，这几项就没有；2 级没有清单', async (t) => {
  const bare = demo((s) => {
    const [first, ...rest] = Object.values(s.trains).filter((k) => k.status === '运行');
    for (const k of rest) k.status = '归档';
    for (const k of Object.values(s.shifts)) if (k.trainId === first.id) delete s.shifts[k.id];
    s.targets = {};
    s.tasks = {};
  });
  const got = look(bare, 'adm');
  assert.match(said(got, 'shifts')!, /^缺｜.+尚无班次$/);
  assert.deepEqual(got.later.map((k) => k.key), ['maps', 'dates', 'tests']);
  const b = await board(t), see = (who = 'adm') => look(b.state, who);
  assert.equal(said(see(), 'shifts'), '缺｜Android 8.x 维护线后续班次不足');
  for (let n = 0; n < 6 && !item(see(), 'shifts')!.ok; n++) {
    const { type, payload } = item(see(), 'shifts')!.act!;
    await b.go('adm', type, payload, (vals) => ({ ...vals, reason: '后面排不了' }));
  }
  assert.equal(said(see(), 'shifts'), '好｜各列火车均已安排 60 个工作日后的班次');
  assert.deepEqual([keys(see('dev5')), keys(see('pm1'))], [[], []]);
});

test('C-14 后续班次不足写清还有几班、至少要几班；照着加正好够，每种发布周期都一样；加完一班不够的，回执写还需几班', async (t) => {
  const cycles: Cycle[] = [{ kind: '每月', day: 25 }, { kind: '月底' }, { kind: '每几周', weeks: 3, weekday: 5 }, { kind: '跟随', trainId: 'ta', offset: 2 }, { kind: '手工' }];
  for (const cycle of cycles) {
    const b = await board(t, { prepare: (s) => { s.trains.a8.rule.cycle = cycle; } }), see = () => item(look(b.state, 'adm'), 'shifts')!;
    const words = /^(?:还有 (\d+) 班，)?至少需 (\d+) 班，才能排到 60 个工作日以后。数量不足时，新需求无法排期$/;
    const [, has = '0', need] = words.exec(see().why)!;
    assert.equal(+has, b.c.shiftsOf('a8').filter((k) => !k.released && !k.off).length);
    let left = +need - +has;
    for (assert.ok(left > 0); left > 0;) {
      const { type, payload } = see().act!, got = await b.go('adm', type, payload, { reason: '后面排不了' });
      left--;
      const line = got.changes.find((k) => /至少需/.test(k));
      assert.equal(line, left ? `后续有 ${+need - left} 班，至少需 ${need} 班，还需新增 ${left} 班` : undefined, cycle.kind);
      assert.equal(got.act?.to && 'type' in got.act.to ? got.act.to.type : null, left ? 'shift.add' : null);
      assert.equal(see().ok, !left, cycle.kind);
    }
  }
  // 几列都不足：先说看的人办得了的那一列，说明里写的也是它
  const two = demo((s) => {
    const last = Object.values(s.shifts).filter((k) => k.trainId === 'tb' && !k.released);
    for (const k of last.slice(1)) delete s.shifts[k.id];
  });
  const got = item(look(two, 'dmb'), 'shifts')!;
  assert.match(got.text, /^火车 B等 2 列火车后续班次不足$|^火车 B 等 2 列火车后续班次不足$/);
  assert.match(got.why, /^火车 B ?还有 1 班，至少需 \d 班/);
  assert.deepEqual([got.act!.ok, got.act!.payload], [true, { trainId: 'tb' }]);
});

test('C-19 角色没有人：按钮去名单，不去权限等级说明；N-09 没选部件版本的班次写明只数近 60 个工作日，和首页同一个数', () => {
  const state = demo((s) => { for (const p of Object.values(s.people)) p.roles = p.roles.filter((r) => r !== '测试经理'); });
  const roles = item(look(state, 'adm'), 'roles')!;
  assert.deepEqual([roles.text, roles.to, roles.toText, roles.act], ['测试经理暂无人员', { page: 'settings', params: { tab: 'people' } }, '去名单加角色', null]);
  const maps = item(look(state, 'adm'), 'maps')!, n = within({ state, me: null }, () => noMaps(calc(state)).length);
  assert.equal(maps.text, `近 60 个工作日内有 ${n} 个班次未选择部件版本`);
});

/* ---------- 每级能做什么 ---------- */
test('A-14 每级能做什么和登记表逐项对得上：等级一致，归本人的确实放宽到这一级，没有漏写的操作', () => {
  const state = demo(), c = within({ state, me: null }, () => calc(state));
  const kind = (is: boolean) => Object.values(state.others).find((o) => (o.kind === '预留') === is)!.id;
  // 等级看参数的：没在说明里带参数的，用这几个去问
  const sample: Record<string, object> = {
    'other.edit': { otherId: kind(false) }, 'other.remove': { otherId: kind(false) }, 'person.edit': { personId: 'dev1' }
  };
  const written = new Set<string>();
  within({ state, me: state.people.adm }, () => {
    for (const level of LEVELS) for (const { say, ops, own } of DOES[level]) for (const op of ops) {
      const [type, payload] = typeof op === 'string' ? [op, sample[op] ?? {}] as const : op;
      written.add(type);
      const d = defs[type];
      assert.ok(d, `没有这个操作：${type}`);
      if (type === 'diff.handle') continue;                      // 等级看是哪种变化，最低 2 级，见下
      const need = typeof d.need === 'function' ? d.need(c, payload) : d.need;
      if (!own) {
        assert.equal(need, level, `${say}（${type}）`);
        continue;
      }
      const at = Number(/level: (\d)/.exec(String(d.own))?.[1]);
      assert.ok(at <= level && level < need, `${say}（${type}）：归本人的 ${at} 级，别人的 ${need} 级`);
    }
  });
  // 导入不在登记表里，等级写在导入接口上
  const excel = LEVELS.find((level) => DOES[level].some((k) => k.say === '从 Excel 导入'));
  assert.equal(Number(/const NEED = (\d);/.exec(readFileSync('src/server/imports.ts', 'utf8'))?.[1]), excel);
  // 加入看板的三件没有等级，谁都能办
  assert.deepEqual(Object.keys(defs).filter((type) => !written.has(type)), ['apply.submit', 'apply.withdraw', 'apply.enroll'],
    '新加的操作请写进 src/plan/ready.ts 的 DOES：角色页的权限说明就是它');
});

test('A-14 每一级现在有谁：前三个名字，没有人的写暂无人员；改了等级表，角色和人都跟着变', () => {
  const rows = (state: State) => within({ state, me: null }, () => levelRows(calc(state)));
  const state = demo(), was = rows(state);
  const at = (state: State, level: number) => rows(state)[level - 1];
  assert.deepEqual(was.map((k) => k.level), [1, 2, 3, 4, 5]);
  assert.match(was[1].who, /^.+、.+、.+等 \d+ 人$/);
  assert.equal(was.reduce((n, k) => n + k.n, 0), Object.values(state.people).filter((p) => p.active && p.roles.length).length);
  const next = structuredClone(state);
  next.roleLevels = { ...next.roleLevels, 测试: 3 };
  assert.ok(!was[2].roles.includes('测试') && at(next, 3).roles.includes('测试'));
  assert.ok(at(next, 3).n > was[2].n && at(next, 2).n < was[1].n);
  within({ state: next, me: null }, () => assert.ok(rolesFrom(3).includes('测试')));
  const empty = structuredClone(state);
  for (const p of Object.values(empty.people)) if (p.roles.includes('管理员')) p.active = false;
  assert.deepEqual([at(empty, 5).n, at(empty, 5).who], [0, '暂无人员']);
  for (const { can, who } of was) assert.ok(!BAD.test(can) && !talk(can) && !BAD.test(who), `${can}｜${who}`);
});

test('W-06 空库一个人都没有：写导入人员后才能配置，不说交给更高等级的人', () => {
  const { line } = within({ state: demo((s) => { s.people = {}; }), me: null }, () => ready(calc(demo((s) => { s.people = {}; })), null, ''));
  assert.equal(line, '导入人员后才能配置');
});
