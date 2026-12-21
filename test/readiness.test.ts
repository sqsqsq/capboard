import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readiness, readinessYears } from '../src/core/readiness.ts';
import type { AccountRules } from '../src/core/role-levels.ts';
import { replay } from '../src/data/replay.ts';
import type { Entry, EntryKind } from '../src/data/store.ts';
import { buildView } from '../src/server/views.ts';
import { startAccounts } from './support/accounts.ts';
import { config } from './support/d1.ts';

const today = '2026-12-17';
const rules: AccountRules = { admins: ['V900'], approveFromLevel: 3 };

/** 空库上按顺序写的记录（upsert 的 payload 写成 [改前, 改后]）。 */
function entries(...rows: [EntryKind, string, string, Record<string, unknown>][]): Entry[] {
  return rows.map(([kind, type, id, fields], i) => ({ seq: i + 1, at: `${today}T09:00:00+08:00`, by: '系统:测试', byName: '测试', roles: [],
    client: 'web', baseVersion: i, kind, target: { type, id }, reason: null, importId: null,
    payload: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, [null, value]])) }));
}
const pool = (id: string, name: string, category: string, extra: Record<string, unknown> = {}): [EntryKind, string, string, Record<string, unknown>] =>
  ['pool.upsert', 'pool', id, { name, category, side: '端侧', source: '按成员', ...extra }];
const person = (id: string, name: string, extra: Record<string, unknown> = {}): [EntryKind, string, string, Record<string, unknown>] =>
  ['person.upsert', 'person', id, { id, name, pct: 100, roles: [], ...extra }];
const check = (rows: Entry[], options: { rules?: AccountRules; level?: 0 | 1 | 2 | 3 | 4 | 5 } = {}) =>
  readiness(buildView(replay(rows), config, today), rows, { level: options.level ?? 5, rules: options.rules, upgradedAt: null });
const item = (result: ReturnType<typeof check>, key: string) => result.items.find((row) => row.key === key)!;

test('F-52 / H-32 有产能的边界', () => {
  const dev = pool('P-001', '开发甲组', '开发', { source: '按人数', tiers: [{ people: 1, pct: 100 }] });
  const test = (extra: Record<string, unknown>) => pool('P-002', '测试一组', '测试', extra);
  const cases: [string, Entry[], 'done' | 'todo'][] = [
    ['① 只建了开发池、测试池，没人没人数档', entries(pool('P-001', '开发甲组', '开发'), test({})), 'todo'],
    ['② 测试池按人数 2 人 × 50%', entries(dev, test({ source: '按人数', tiers: [{ people: 2, pct: 50 }] })), 'done'],
    ['③ 唯一的人入池日 2028 年 1 月 3 日', entries(dev, test({}), person('V301', '测试甲', { poolId: 'P-002', joinDate: '2028-01-03' })), 'todo'],
    ['④ 唯一的人从今天到 2027 年 12 月 31 日都请假', entries(dev, test({}), person('V301', '测试甲', { poolId: 'P-002' }),
      ['leave.upsert', 'leave', 'LE-1', { person: '测试甲', from: today, to: '2027-12-31' }]), 'todo'],
    ['⑤ 测试只有“测试（待确认）”', entries(dev, test({ name: '测试（待确认）', source: '按人数', tiers: [{ people: 2, pct: 100 }], pending: true })), 'todo'],
    ['⑥ 只有 SE 池、开发池', entries(dev, pool('P-003', 'SE 组', 'SE', { source: '按人数', tiers: [{ people: 1, pct: 100 }] })), 'todo'],
  ];
  for (const [name, rows, status] of cases) assert.equal(item(check(rows), 'capacity').status, status, name);
  // ③ 入池以后就有：同一个人入池日改成今天
  assert.equal(item(check(entries(dev, test({}), person('V301', '测试甲', { poolId: 'P-002', joinDate: today }))), 'capacity').status, 'done');
  assert.equal(item(check(cases[5][1]), 'capacity').text, '开发 1 个组有人手；还没有测试组。', '⑥ 现状写缺测试');
  assert.equal(item(check(cases[0][1]), 'capacity').text, '开发 1 个组还没有人手；测试 1 个组还没有人手。');
  assert.equal(item(check(cases[1][1]), 'capacity').text, '开发 1 个组、测试 1 个组有人手；SE 组另算。');
  assert.equal(item(check(cases[1][1]), 'capacity').note, null, '做完了不写小字');
  assert.equal(item(check(cases[0][1]), 'capacity').note,
    '从今天到日历最后一天（2027 年 12 月 31 日）都算。按人数算的组看人数档，按名单算的组看进组离组日和比例；请假不算，还没定组的任务不算。');
  // 第 4 项按第 1 项的“有产能”：没有有产能的池灰显；有了要组长在册
  assert.deepEqual([item(check(cases[0][1]), 'leaders').status, item(check(cases[0][1]), 'leaders').text], ['na', '还没有有人手的组，建组以后再看。']);
  const led = entries(person('V401', '开发组长甲'), dev, test({ source: '按人数', tiers: [{ people: 2, pct: 50 }], leader: 'V401' }));
  assert.deepEqual([item(check(led), 'leaders').status, item(check(led), 'leaders').text],
    ['todo', '2 个组里 1 个有组长；开发甲组还没有。组长本人不算进组里人手也可以。']);
  const gone = entries(person('V401', '开发组长甲', { leaveDate: '2026-12-01' }), test({ source: '按人数', tiers: [{ people: 2, pct: 50 }], leader: 'V401' }));
  assert.equal(item(check(gone), 'leaders').status, 'todo', '组长不在册不算');
});

test('F-52 / R-30 一个有组长的池都没有：不写“N 个池里 0 个有组长”', () => {
  const dev = pool('P-001', '开发甲组', '开发', { source: '按人数', tiers: [{ people: 1, pct: 100 }] });
  const test = pool('P-002', '测试一组', '测试', { source: '按人数', tiers: [{ people: 2, pct: 50 }] });
  assert.equal(item(check(entries(dev, test)), 'leaders').text, '开发甲组、测试一组都还没有组长。组长本人不算进组里人手也可以。');
  assert.equal(item(check(entries(test)), 'leaders').text, '测试一组还没有组长。组长本人不算进组里人手也可以。');
});

test('F-52 / H-33 交接一项', () => {
  const admin = person('V900', '管理员甲', { empNo: 'V900' });
  const handover = (rows: Entry[], mode?: AccountRules) => item(check(rows, { rules: mode }), 'handover');
  // ① 名单只有管理员甲
  const first = handover(entries(admin), rules);
  assert.deepEqual([first.status, first.text, first.note], ['todo', '发布计划要 4 级：还没有人。测试人天、各组和名单要 3 级：还没有人。', '按能登录的人算：要有工号，配置管理员不算。']);
  // ② 加一个有工号的开发经理
  const second = handover(entries(admin, person('V201', '开发经理甲', { empNo: 'V201', roles: ['开发经理'] })), rules);
  assert.deepEqual([second.status, second.text], ['done', '发布计划（4 级）：开发经理甲。']);
  assert.deepEqual(second.four, [{ id: 'V201', name: '开发经理甲', level: 4 }]);
  // ③ 换成一个没工号的开发经理：统一账号模式要工号
  assert.equal(handover(entries(admin, person('姓名:开发经理甲', '开发经理甲', { roles: ['开发经理'] })), rules).status, 'todo');
  // ④ 选人模式：在册的都算，不要工号
  const fourth = handover(entries(person('姓名:开发经理甲', '开发经理甲', { roles: ['开发经理'] })));
  assert.deepEqual([fourth.status, fourth.note], ['done', null]);
  // ⑤ 只有一个有工号的测试经理（3 级）：没做，3 级那半句列出他
  const fifth = handover(entries(admin, person('V301', '测试经理甲', { empNo: 'V301', roles: ['测试经理'] })), rules);
  assert.deepEqual([fifth.status, fifth.text], ['todo', '发布计划要 4 级：还没有人。测试人天、各组和名单（3 级）：测试经理甲。']);
  // 有 4 级又有 3 级：“另有”只写到 3 级的人
  const both = handover(entries(admin, person('V201', '开发经理甲', { empNo: 'V201', roles: ['开发经理'] }),
    person('V301', '测试经理甲', { empNo: 'V301', roles: ['测试经理'] })), rules);
  assert.equal(both.text, '发布计划（4 级）：开发经理甲。测试人天、各组和名单（3 级）：另有 测试经理甲。');
});

test('F-52 / C-14 年底上线只涉及明年', () => {
  const view = buildView(replay([]), config, today);
  assert.deepEqual(readinessYears(view), [{ year: 2027, first: '27.01', last: '27.12' }], '日历里没有 2026 年度的班次');
  const result = check([]);
  assert.deepEqual(result.years, [{ year: 2027, first: '27.01', last: '27.12' }]);
  assert.deepEqual([item(result, 'plan').title, item(result, 'test').title], ['确认 2027 年度的发布计划', '确认 2027 年度的测试和修问题的人天']);
  // 27.12 发布以后就不再涉及 2027 年度
  assert.deepEqual(readinessYears(buildView(replay([]), config, '2027-12-27')), []);
});

test('F-52 / H-31 空库的四个阶段', async (t) => {
  const { call, version } = await startAccounts(t, { data: 'empty', today });
  const ready = async (as?: string) => {
    const result = await call('/readiness', as);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
  const keys = (body: any) => body.items.map(({ key }: any) => key);
  const statuses = (body: any) => body.items.map(({ status }: any) => status);
  const write = async (path: string, as: string, method: string, body: object) => {
    const result = await call(path, as, method, { baseVersion: await version(), ...body });
    assert.equal(result.status, 200, `${method} ${path} ${JSON.stringify(result.body)}`);
    return result.body;
  };
  // S1 没登录：0 级，空清单；必要项没做完
  const s1 = await ready();
  assert.deepEqual([s1.items, s1.hidden, s1.years, s1.upgradedAt, s1.requiredTodo],
    [[], [], [{ year: 2027, first: '27.01', last: '27.12' }], null, 3]);
  assert.equal((await call('/session')).body.readinessNeeded, true);
  // S2 只有管理员：6 项，必要 3 项都没做
  await call('/session', ['V900', '管理员甲']);
  const s2 = await ready('V900');
  assert.deepEqual(keys(s2), ['capacity', 'plan', 'test', 'leaders', 'intake', 'handover']);
  assert.deepEqual(statuses(s2), ['todo', 'todo', 'todo', 'na', 'done', 'todo']);
  assert.deepEqual([s2.requiredTodo, s2.hidden, s2.defaultRoleLevels], [3, [], true]);
  assert.deepEqual(s2.items.map(({ required }: any) => required), [true, true, true, false, false, false]);
  assert.equal(s2.items[0].text, '还没有组。');
  assert.equal(s2.items[1].note, '现在 12 班都是内置默认。');
  assert.equal(s2.items[2].note, '现在每班全量测试 120 人天，是内置默认。测试的人少时，全量测试那几天会超出，要按实际定。');
  assert.equal(s2.items[4].text, '没有等分组的人。');
  // S3 有 2 人自己加入（勾的是开发），一人申请开发组长在等审批
  for (const [as, roles] of [[['V601', '新同事丙'], ['开发']], [['V612', '新同事戊'], ['开发']], [['V613', '新同事丁'], ['开发组长']]] as const) {
    const joined = await call('/join', [...as], 'POST', { baseVersion: await version(), roles });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
  }
  const s3 = await ready('V900');
  assert.deepEqual(statuses(s3), ['todo', 'todo', 'todo', 'na', 'todo', 'todo']);
  assert.equal(s3.items[0].text, '还没有组。名单里有 2 人自己加入了，都还没分到组。');
  assert.equal(s3.items[4].text, '新同事丙、新同事戊自己加入了，等着分组。还没有组，先建组再分组。');
  assert.deepEqual(s3.items[4].intakes.map(({ person, mine }: any) => [person.name, mine]), [['新同事丙', true], ['新同事戊', true]]);
  assert.deepEqual(s3.items[5].joined.map(({ name, level }: any) => [name, level]), [['新同事丙', 2], ['新同事戊', 2]]);
  assert.deepEqual(s3.items[5].waiting.map(({ name, roles }: any) => [name, roles]), [['新同事丁', [{ role: '开发组长', level: 4 }]]]);
  // 自己加入的开发（2 级）：空清单（http-api 的“准备清单接口”）
  assert.deepEqual((await ready('V601')).items, []);
  // S4 建了池（开发、测试各有产能）、确认了发布计划：前两项打勾，必要项还差 1 项
  await write('/pools', 'V900', 'POST', { name: '开发甲组', category: '开发', side: '端侧', source: '按人数', tiers: [{ people: 3, pct: 100 }] });
  await write('/pools', 'V900', 'POST', { name: '测试一组', category: '测试', side: '端侧', source: '按人数', tiers: [{ people: 2, pct: 100 }] });
  await write('/calendar/confirm', 'V900', 'POST', { year: 2027, group: 'plan' });
  const s4 = await ready('V900');
  assert.deepEqual(statuses(s4).slice(0, 3), ['done', 'done', 'todo']);
  assert.equal(s4.requiredTodo, 1, '必要 3 项还差 1 项（C-19：只确认了一组，少一项没做）');
  assert.equal(s4.items[0].text, '开发 1 个组、测试 1 个组有人手；SE 组另算。');
  assert.equal(s4.items[1].text, '管理员甲 12 月 17 日确认，12 班的值都记下了。以后再改不撤销确认，改的那一格写明是谁改的。');
  assert.deepEqual(s4.items[1].confirmations.map(({ year, status, byName }: any) => [year, status, byName]), [[2027, '已确认', '管理员甲']]);
  assert.equal(s4.items[3].status, 'todo', '两个池都没有组长');
  // 3 级、4 级的人只看到自己能做的项；看不到的必要项有块头
  await write('/pool/people', 'V900', 'POST', { name: '测试经理甲', empNo: 'V301', roles: ['测试经理'] });
  await write('/pool/people', 'V900', 'POST', { name: '开发经理甲', empNo: 'V201', roles: ['开发经理'] });
  const three = await ready('V301');
  assert.deepEqual([three.level, keys(three)], [3, ['capacity', 'test', 'leaders', 'intake']]);
  assert.equal(three.items[0].who, '建组 3 级', '3 级第一项的按钮只有建组');
  assert.deepEqual(three.hidden.map(({ key, minimum, roles, holdersText }: any) => [key, minimum, roles, holdersText]),
    [['plan', 4, ['开发经理', '开发组长'], '名单里有 开发经理甲']]);
  const four = await ready('V201');
  assert.deepEqual([keys(four), four.hidden, four.items[0].who], [['capacity', 'plan', 'test', 'leaders', 'intake'], [], '建组 3 级 · 导入 4 级']);
  assert.equal((await ready('V900')).items[5].status, 'done', '有了 4 级的人，交接一项做完');
  // 必要项做完：requiredTodo 0，GET /session 的 readinessNeeded 变 false
  await write('/calendar/confirm', 'V201', 'POST', { year: 2027, group: 'test' });
  const done = await ready('V900');
  assert.deepEqual([statuses(done).slice(0, 3), done.requiredTodo], [['done', 'done', 'done'], 0]);
  assert.equal((await call('/session', 'V601')).body.readinessNeeded, false, '对所有人一样');
});

test('F-53 / H-34 空库一步步建池', async (t) => {
  const { call, version, store } = await startAccounts(t, { data: 'empty', today });
  await call('/session', ['V900', '管理员甲']);
  const write = async (path: string, method: string, body: object) => {
    const result = await call(path, 'V900', method, { baseVersion: await version(), ...body });
    assert.equal(result.status, 200, `${method} ${path} ${JSON.stringify(result.body)}`);
    return result.body;
  };
  const capacity = async () => (await call('/capacity?train=27.02', 'V900')).body;
  const overview = async () => (await call('/overview', 'V900')).body.trains.find(({ train }: any) => train === '27.02').capacity;
  const zero = (body: any) => [body.zero.kind, body.zero.missing, body.zero.noCapacity, body.zero.enoughAllowed];
  // ① 一个池都没有
  const first = await capacity();
  assert.deepEqual(zero(first), ['no-pools', ['开发', '测试'], [], false]);
  assert.equal(first.windows.find(({ train }: any) => train === '27.02').zero.kind, 'no-pools');
  // 班次条每一班照各自窗口的 zero 写（P7 对照：一个池都没有时不写“人手够”）
  assert.ok(first.windows.length > 1 && first.windows.every((window: any) => window.zero.kind === 'no-pools'), '每一班的窗口都是“还没有池”');
  // ② 只有两个待确认池
  const pending = (id: string, category: string) => ({ at: `${today}T09:00:00+08:00`, by: '系统:测试', byName: '测试', roles: [], client: 'web' as const,
    baseVersion: 0, reason: null, kind: 'pool.upsert' as const, target: { type: 'pool', id },
    payload: { name: [null, `${category}（待确认）`], category: [null, category], side: [null, '端侧'], source: [null, '按成员'], pending: [null, true] } });
  await store.appendEntries([pending('P-001', '开发'), pending('P-002', '测试')]);
  assert.deepEqual(zero(await capacity()), ['pending-only', ['开发', '测试'], [], false]);
  assert.equal((await overview()).zero.kind, 'pending-only');
  // ③ 只有开发池：缺测试，开发照算
  await write('/pools', 'POST', { name: '开发甲组', category: '开发', side: '端侧', source: '按人数', tiers: [{ people: 3, pct: 100 }] });
  const third = await capacity();
  assert.deepEqual(zero(third), ['missing', ['测试'], [], false]);
  assert.equal(third.categories.开发.minimum, 3, '有的那类照算');
  // ④ 加一个按人数的测试池（2 人 × 50%），没人名：照常，不提示
  await write('/pools', 'POST', { name: '测试一组', category: '测试', side: '端侧', source: '按人数', tiers: [{ people: 2, pct: 50 }] });
  assert.deepEqual(zero(await capacity()), [null, [], [], true]);
  // ⑤ 再加开发丙组，没人、没人数档、没占用：“没有产能”，不写“人手够”
  const made = await write('/pools', 'POST', { name: '开发丙组', category: '开发', side: '端侧', source: '按成员' });
  const idle = made.pool.id;
  const fifth = await capacity();
  assert.deepEqual(zero(fifth), ['no-capacity', [], [idle], false]);
  assert.equal(fifth.poolTotals[idle].noCapacity, true);
  assert.equal(fifth.poolTotals['P-003'].noCapacity, undefined, '有产能的池不带');
  assert.equal(fifth.windows.find(({ train }: any) => train === '27.02').pools[idle].noCapacity, true);
  assert.ok(fifth.days.every((day: any) => day.pools[idle].capacity === 0 && day.pools[idle].occupied === 0), '满额 0、已占 0（网页写“—”）');
  const card = await overview();
  assert.deepEqual([card.zero.kind, card.pools.find(({ id }: any) => id === idle).noCapacity], ['no-capacity', true]);
  // ⑥ 提一条需求，接纳，硬派 2 人 × 100% 到开发丙组：照算超载，不再是“没有产能”，超载通知照发。
  // 产能一天都没有的池，现有规则（7.5 节第 17 条，D-155）连硬派也拒（“待选池”），所以先让开发丙组 3 月起有一个人：
  // 27.02 窗口里照样每天产能 0（要架构师定，见第 5 组回报）
  await write('/pool/people', 'POST', { name: '开发 9', poolId: idle, joinDate: '2027-03-01' });
  assert.deepEqual(zero(await capacity()), ['no-capacity', [], [idle], false], '窗口里还是没有产能');
  const item = (await write('/items', 'POST', { name: '需求 C', totalPersonDays: 10 })).item.id;
  const row = { phase: '开发', pool: idle, people: 2, pct: 100, personDays: 10, manualStart: '2027-01-04' };
  await write(`/items/${item}/accept`, 'POST', { assignments: [{ ...row, confirmed: false }], committedTrain: '27.02', reason: 'H-34' });
  await write(`/items/${item}/assignments/force`, 'POST', { assignments: [{ ...row, id: `${item}-1`, confirmed: true }], reason: 'H-34' });
  const sixth = await capacity();
  assert.deepEqual([sixth.zero.kind, sixth.zero.noCapacity, sixth.zero.zeroCapacity], [null, [], [idle]]);
  assert.equal(sixth.poolTotals[idle].noCapacity, undefined);
  assert.deepEqual(sixth.overloads.filter(({ pool }: any) => pool === idle).map(({ date, shortage }: any) => [date, shortage]),
    ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08'].map((date) => [date, 2]));
  const notices = await store.listNotifications('V900');
  // 检视 R-17 改：标题里的日子原来是 ISO 写法（“2027-01-04”），现在写全
  assert.ok(notices.some(({ kind, title }) => kind === 'overload' && title.startsWith('开发丙组 1 月 4 日超出 2 人的工作量：')), JSON.stringify(notices));
});

test('F-53 / H-34 ⑧ 只有一个没产能的开发池', async (t) => {
  // P7 对照：先后是 没有池 → 只有待确认池 → 缺一类 → 超载 → 排满 → 没有产能 → 人手够，取第一种（7.18 节）
  const { call, version } = await startAccounts(t, { data: 'empty', today });
  await call('/session', ['V900', '管理员甲']);
  const made = await call('/pools', 'V900', 'POST', { baseVersion: await version(), name: '开发丙组', category: '开发', side: '端侧', source: '按成员' });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const idle = made.body.pool.id;
  const capacity = (await call('/capacity?train=27.02', 'V900')).body;
  // 缺测试排在没有产能前面；开发丙组照样标“没有产能”，不算人手够
  assert.deepEqual([capacity.zero.kind, capacity.zero.missing, capacity.zero.noCapacity, capacity.zero.enoughAllowed], ['missing', ['测试'], [idle], false]);
  for (const window of capacity.windows) {
    assert.deepEqual([window.zero.kind, window.zero.missing, window.zero.noCapacity], ['missing', ['测试'], [idle]], window.train);
    assert.equal(window.pools[idle].noCapacity, true, `${window.train} 开发丙组没有产能`);
    assert.equal(window.pools[idle].people, 0, '每天还剩 0：网页不能拿它当排满');
  }
  const card = (await call('/overview', 'V900')).body.trains.find(({ train }: any) => train === '27.02').capacity;
  assert.deepEqual([card.zero.kind, card.pools.find(({ id }: any) => id === idle).noCapacity], ['missing', true]);
});

test('F-53 / H-34 ⑦ 池名前后带空格也算重名', async (t) => {
  const { call, version } = await startAccounts(t, { data: 'empty', today, now: '2026-12-17T02:20:00Z' });
  await call('/session', ['V900', '管理员甲']);
  const create = async (name: string) => call('/pools', 'V900', 'POST', { baseVersion: await version(), name, category: '开发', side: '端侧', source: '按成员' });
  assert.equal((await create('开发丙组')).status, 200);
  const count = await version();
  const message = '没建上：已经有一个组叫“开发丙组”（管理员甲 10:20 建的）。换个名字，或者去编辑那个组。你填的都还在。';
  const again = await create(' 开发丙组 ');
  assert.deepEqual([again.status, again.body.error.message, again.body.error.details.pool], [422, message, { id: 'P-001', name: '开发丙组' }]);
  assert.equal(await version(), count, '不建');
  // 改名也查；存的池名去掉首尾空格
  const other = await create('  开发丁组  ');
  assert.equal(other.status, 200);
  assert.equal((await call('/pools/P-002', 'V900')).body.pool.name, '开发丁组');
  const renamed = await call('/pools/P-002', 'V900', 'PATCH', { baseVersion: await version(), name: '开发丙组 ' });
  assert.deepEqual([renamed.status, renamed.body.error.message], [422, message]);
});
