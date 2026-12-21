import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { remainingPrefill } from '../src/core/assignment-forecast.ts';
import { calculateCalendar } from '../src/core/calendar.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { leavePreview, overloadSentence, personPreview, personReceipt, personReceiptParts } from '../src/web/roster-view.ts';
import { config } from './support/d1.ts';

/** 选人模式灌 D1；setNow 换钟（ISO 时间，UTC），默认 3 月 4 日 10:00（北京时间）。 */
async function start(t: TestContext) {
  let now = '2027-03-04T02:00:00Z';
  const clock = createClock(undefined, () => new Date(now));
  const store = await SQLiteStore.open(':memory:', clock);
  t.after(() => store.close());
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar: config, instance: '体验', logError: (_, error) => t.diagnostic(String(error)) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const api = `http://127.0.0.1:${address.port}/api/v1`;
  async function call(url: string, user?: string, method = 'GET', body?: object) {
    const response = await fetch(api + url, { method, body: body ? JSON.stringify({ baseVersion: await store.currentVersion(), ...body }) : undefined,
      headers: { ...(user ? { 'X-Capboard-User': encodeURIComponent(user) } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) } });
    return { status: response.status, body: await response.json() as any };
  }
  async function ok(url: string, user?: string, method = 'GET', body?: object) {
    const result = await call(url, user, method, body);
    assert.equal(result.status, 200, `${method} ${url} ${JSON.stringify(result.body.error)}`);
    return result.body;
  }
  return { call, ok, store, setNow: (value: string) => { now = value; } };
}

const person = (name: string) => `/pool/people/${encodeURIComponent(`姓名:${name}`)}`;

test('F-57 / H-39 加开发经理角色的预览', async (t) => {
  const { ok, store } = await start(t);
  const version = await store.currentVersion();
  // 5 级（开发经理乙带管理员）给开发组长甲加上开发经理，同一次再改比例
  const preview = await ok(`${person('开发组长甲')}?preview=true`, '开发经理乙', 'PATCH', { roles: ['开发组长', '开发经理'], pct: 80, reason: '验收 H-39' });
  assert.equal(await store.currentVersion(), version, '预览不写');
  const diff = preview.roleDiff;
  assert.deepEqual(diff.level, { now: 4, after: 4 }, '等级没变');
  assert.deepEqual(diff.leaderOf, [{ id: 'P-001', name: '开发甲组' }], '他还是开发甲组的组长');
  // 2026-12-17 架构师补定（5.26 节）：另给改前改后都有的几类（kept），预览写“首页不变的”“通知不变的”
  assert.deepEqual(diff.home, { added: ['等你接纳的', '等分配的', '预计延期', '所有池的超载', '长期超载'], removed: [],
    kept: ['准备清单', '交给你维护的（准备清单没做完时）'] });
  const fourKinds = ['intake', 'item-new', 'card-changed', 'train-changed', 'delay', 'boarded', 'not-boarded', 'to-board', 'calendar-ending', 'overload'];
  assert.deepEqual(diff.notices, { added: ['train-dates'], removed: [], kept: fourKinds }, '通知多了“班次的日子变了”，不列“需求分到某组”');
  // 页面：抽屉预览每项都列，回执两项都写（9.2）
  const row = ((await ok('/pool')).people as any[]).find(({ name }) => name === '开发组长甲');
  const body = { roles: ['开发组长', '开发经理'], pct: 80 };
  assert.deepEqual(personPreview(preview, body, row, '2027-03-04', false).lines, ['可投入比例：100% → 80%。', '工具角色：开发组长 → 开发组长、开发经理。', '等级没变（4 级）。',
    '他还是开发甲组的组长。', '首页多了：等你接纳的、等分配的、预计延期、所有池的超载、长期超载。',
    '首页不变的：准备清单、交给你维护的（准备清单没做完时）、开发甲组组长那几类；组长那几类按“是不是某个池的组长”给，不看角色。',
    '通知多了：“班次的日子变了”。', '通知不变的：“等着纳入的人（3 级以上，按办理人顺序找到你时）”“新提的需求”“产品改了退回的需求”“预计改班次”“延期”“上车”“没赶上”“待上车”“日历快到头”“没有组长的池超载”。', '开发组长甲刷新页面以后按新角色看。']);
  // 2026-12-17 架构师补定：回执结尾按等级变没变分，等级没变的写“{人}刷新页面以后按新角色看。”（原为“按 4 级看”）
  assert.equal(personReceipt({ row, body, pools: [], today: '2027-03-04', preview, unified: false }),
    '已保存开发组长甲的 2 项改动：可投入比例 100% → 80%；工具角色 开发组长 → 开发组长、开发经理，等级没变（4 级）。开发组长甲刷新页面以后按新角色看。');
  assert.equal(personReceipt({ row, body: { roles: body.roles }, pools: [], today: '2027-03-04', preview, unified: false }),
    '已把开发组长甲的工具角色改为开发组长、开发经理。等级没变（4 级）；他还是开发甲组的组长；首页多了等你接纳的、等分配的、预计延期、所有池的超载、长期超载；以后会收到“班次的日子变了”的通知。开发组长甲刷新页面以后按新角色看。');
  // 回执两项都写：保存以后角色、比例都改了
  const real = await ok(person('开发组长甲'), '开发经理乙', 'PATCH', { roles: ['开发组长', '开发经理'], pct: 80, reason: '验收 H-39' });
  // 1.1.0 页面对照 P3 第 9 条：没点“预览影响”直接保存的，真改的结果也带 roleDiff，回执照样每项都写
  assert.deepEqual(real.roleDiff.level, { now: 4, after: 4 });
  assert.equal(personReceipt({ row, body, pools: [], today: '2027-03-04', preview: real, unified: false }),
    '已保存开发组长甲的 2 项改动：可投入比例 100% → 80%；工具角色 开发组长 → 开发组长、开发经理，等级没变（4 级）。开发组长甲刷新页面以后按新角色看。');
  const saved = (await store.listEntries()).at(-1)!;
  assert.deepEqual([saved.payload.roles, saved.payload.pct], [[['开发组长'], ['开发组长', '开发经理']], [100, 80]]);
  // 只改比例的没有 roleDiff；去掉开发经理，首页、通知那几类少回去
  assert.equal((await ok(`${person('开发组长甲')}?preview=true`, '开发经理乙', 'PATCH', { pct: 100 })).roleDiff, undefined);
  const back = await ok(`${person('开发组长甲')}?preview=true`, '开发经理乙', 'PATCH', { roles: ['开发组长'] });
  assert.deepEqual([back.roleDiff.home.removed.length, back.roleDiff.notices], [5, { added: [], removed: ['train-dates'], kept: fourKinds }]);
  // 不变的几类里也有带条件的，notes 一并写明（原为“没有带条件的种类”，2026-12-17 加了 kept）
  assert.deepEqual(diff.notes, { intake: '等着纳入的人（3 级以上，按办理人顺序找到你时）', overload: '没有组长的池超载' });
  // 开发 3（2 级）加上开发组长：等级 2 → 4，多了 4 级的那几类通知；他不是哪个池的组长
  // 2026-12-17 架构师补：“交给你维护的”只给 3、4 级，准备清单没收起时才有；等着纳入的人（3 级以上）、没有组长的池超载（4 级以上）带条件列
  const lead = await ok(`${person('开发 3')}?preview=true`, '开发经理乙', 'PATCH', { roles: ['开发', '开发组长'] });
  assert.deepEqual([lead.roleDiff.level, lead.roleDiff.leaderOf, lead.roleDiff.home], [{ now: 2, after: 4 }, [],
    { added: ['准备清单', '交给你维护的（准备清单没做完时）'], removed: [], kept: ['我的承接'] }]);
  assert.deepEqual(lead.roleDiff.notices.added, ['intake', 'item-new', 'card-changed', 'train-changed', 'delay', 'boarded', 'not-boarded', 'to-board', 'calendar-ending', 'overload']);
  assert.ok(!lead.roleDiff.notices.added.includes('role-added'));
  assert.deepEqual(lead.roleDiff.notes, { intake: '等着纳入的人（3 级以上，按办理人顺序找到你时）', overload: '没有组长的池超载' });
  // 等级变了的回执结尾写“他刷新页面以后按 {N} 级看。”（2026-12-17 架构师补定）
  const three = ((await ok('/pool')).people as any[]).find(({ name }) => name === '开发 3');
  assert.match(personReceipt({ row: three, body: { roles: ['开发', '开发组长'] }, pools: [], today: '2027-03-04', preview: lead, unified: false }),
    /^已把开发 3 的工具角色改为开发、开发组长。等级 2 级 → 4 级；.*。他刷新页面以后按 4 级看。$/);
  assert.match(personReceipt({ row: three, body: { roles: ['开发', '开发组长'], pct: 50 }, pools: [], today: '2027-03-04', preview: lead, unified: false }),
    /，2 级 → 4 级。他刷新页面以后按 4 级看。$/);
  // 不是组长的：首页不变的只列改前改后都有的，不写组长那句
  assert.ok(personPreview(lead, { roles: ['开发', '开发组长'] }, three, '2027-03-04', false).lines.includes('首页不变的：我的承接。'));
  // 回执顺序照原型 adminrc（2026-12-17 架构师补定）：先做了什么（待纳入结束了），页面在中间接要紧的数，最后“已通知{人}；他刷新页面以后……”
  const notices = [{ to: { id: three.id, name: '开发 3' }, kinds: ['intake-done'] }];
  assert.deepEqual(personReceiptParts({ row: three, body: { roles: ['开发', '开发组长'], pct: 50 }, pools: [], today: '2027-03-04', preview: lead, unified: false, notices }),
    { head: '已保存开发 3 的 2 项改动：可投入比例 100% → 50%；工具角色 开发 → 开发、开发组长，2 级 → 4 级。他的待纳入结束了。', tail: '已通知开发 3；他刷新页面以后按 4 级看。' });
  assert.match(personReceipt({ row, body: { roles: body.roles }, pools: [], today: '2027-03-04', preview, unified: false, notices: [{ to: { id: row.id }, kinds: ['role-added'] }] }),
    /的通知。已通知开发组长甲；他刷新页面以后按新角色看。$/);
  // 5 级没有“交给你维护的”
  const admin = await ok(`${person('开发 3')}?preview=true`, '开发经理乙', 'PATCH', { roles: ['开发', '管理员'] });
  assert.deepEqual([admin.roleDiff.level.after, admin.roleDiff.home.added], [5, ['准备清单']]);
});

test('F-57 / H-40 / R-05 调池有空档', async (t) => {
  const { ok, store } = await start(t);
  const change = { poolId: 'P-006', joinDate: '2027-03-08', reason: '调到云组做接入项目' };
  const preview = await ok(`${person('开发 5')}?preview=true`, '开发组长甲', 'PATCH', change);
  const { assignments, ...move } = preview.move;
  // 今天（3 月 4 日）起不算开发甲组，3 月 8 日起算进云组，3 月 4～7 日他不算任何池（其中 4、5 日是工作日）
  assert.deepEqual(move, { from: { id: 'P-001', name: '开发甲组' }, to: { id: 'P-006', name: '云组' }, leaveFrom: '2027-03-04', joinFrom: '2027-03-08',
    gap: { from: '2027-03-04', to: '2027-03-07', workdays: ['2027-03-04', '2027-03-05'] } });
  // 没做完的承接：需求 B 的开发（已开始，不能换人）、配合测试，还算在开发甲组，个人超载 1 人
  assert.deepEqual(assignments.map(({ id, kind, item, phase, pool, started, from, to, overload }: any) => [id, kind, item.name, phase, pool.name, started, from, to, overload]), [
    ['SW-0003-1', 'assignment', '需求 B', '开发', '开发甲组', true, '2027-03-04', '2027-03-05', 1],
    ['SW-0003-3', 'assignment', '需求 B', '配合测试', '开发甲组', false, '2027-03-08', '2027-03-10', 1],
  ]);
  // 页面：预览写实际的日子和空档，列他的承接；回执写实际的日子，加个人超载一句（9.2）
  const row = ((await ok('/pool')).people as any[]).find(({ name }) => name === '开发 5');
  const page = personPreview(preview, change, row, '2027-03-04', false);
  // R-05：照原型 v11-roster.html 的 move 按人写：空档里哪几天是工作日、各池还剩几人（新池没变也写），不再接 1.0.0 的余量表；个人超载另起小标题
  assert.deepEqual(page.lines, ['今天（3 月 4 日）起不算开发甲组，3 月 8 日起算进云组，3 月 4～7 日他不算任何池，其中 3 月 4、5 日是工作日。',
    // 2026-12-17 架构师定（原型 v11-roster.html 的 move）：调池有空档的，“人不变”后面括号写哪几天他还没算进新池；原来断言不带括号
    '27.03 开发甲组还可安排 3 → 2 人；云组 4.5 人不变（3 月 4、5 日他还没算进云组）。', '27.04 开发甲组还可安排 4 → 3 人；云组还可安排 4.5 → 5.5 人。', '另有 8 班的还剩也变了。',
    '不想要空档：入池日空着，3 月 8 日当天再改。']);
  assert.equal(page.loadHead, '开发 5 个人超载');
  assert.ok(!page.lines.some((line) => /开发 4 3 月 \d+ 日 超载/.test(line)), '不逐日重复“开发 4 3 月 X 日 超载 1 人”');
  assert.deepEqual(page.load.map(({ what, started, days, overload }) => [what, started, days, overload]),
    [['需求 B 的开发', true, '3 月 4、5 日', '1 人'], ['需求 B 的配合测试', false, '3 月 8～10 日', '1 人']]);
  assert.equal(page.loadNote.at(-1), '入池日往后填不管用：今天就离开开发甲组。');
  const pools = (await ok('/pools')).pools;
  assert.equal(personReceipt({ row, body: change, pools, today: '2027-03-04', preview, unified: false }),
    '已把开发 5 调到云组：今天（3 月 4 日）起不算开发甲组，3 月 8 日起算进云组，3 月 4～7 日他不算任何池。');
  assert.equal(overloadSentence(row.name, preview), '开发 5 个人超载 1 人：需求 B 的开发（3 月 4、5 日）、需求 B 的配合测试（3 月 8～10 日）还指定给他，还算在开发甲组。');
  // 入池日空着的：今天起算进云组，没有空档
  const today = await ok(`${person('开发 5')}?preview=true`, '开发组长甲', 'PATCH', { poolId: 'P-006' });
  assert.deepEqual([today.move.leaveFrom, today.move.joinFrom, today.move.gap], ['2027-03-04', '2027-03-04', null]);
  // 保存以后入池日是实际填的 3 月 8 日（回执写实际的日子，W-46）
  await ok(person('开发 5'), '开发组长甲', 'PATCH', change);
  const saved = (await store.listEntries()).at(-1)!;
  assert.deepEqual([saved.payload.poolId, saved.payload.joinDate], [['P-001', 'P-006'], [null, '2027-03-08']]);
});

test('F-57 / H-41 / R-05 登记借调', async (t) => {
  const { ok } = await start(t);
  const leave = { person: '开发 4', from: '2027-03-08', to: '2027-03-19', note: '借调到云组', reason: '云组接入项目缺人两周' };
  const preview = await ok('/pool/leaves?preview=true', '开发组长甲', 'POST', leave);
  // 只从开发甲组扣人；这几天他已分配的承接（年度专项）不转走，个人超载 1 人
  assert.deepEqual(preview.deductFrom, { id: 'P-001', name: '开发甲组' });
  assert.deepEqual(preview.assignments.map(({ id, item, phase, from, to, days, overload }: any) => [id, item.name, phase, from, to, days.length, overload]),
    [['SW-0002-1', '年度专项', '开发', '2027-03-08', '2027-03-19', 10, 1]]);
  // 页面：只从哪个池扣人；说明里有“借调”的写借入的组不会多出人力；这几天的承接（9.2）
  assert.deepEqual(preview.away, { workdays: 10, people: 1 });
  const page = leavePreview(preview, leave);
  // 补截图时照原型 v11-roster.html 的 lend 改（原来断言各班一行、个人超载另起小标题列表）：“这 10 个工作日开发甲组每天少 1 人”，
  // 各班还剩接在同一句；个人超载连成一句“3 月 8～19 日他会显示超载 1 人”，不再列表。
  // N-02（2026-12-17 架构师定）：不再从“说明”里认池名（原来断言“云组还是 4.5 人”），借入的组固定两句
  const fixed = ['借入的组不会多出人力。“说明”里写的去向只给人看，不算进任何池。',
    '要让借入的组算上他：调池当天改所在池（调池是替代登记借调的做法，不是两样都做）。'];
  assert.deepEqual(page.lines, ['开发 4 3 月 8～19 日不在，只从开发甲组扣人：这 10 个工作日开发甲组每天少 1 人。27.03 开发甲组还可安排 3 → 2 人，27.04 4 → 3 人。',
    ...fixed,
    '已分配给他的承接不会自动转给别人：年度专项的开发还写着他，还算在开发甲组；3 月 8～19 日他会显示超载 1 人（请假和已有安排冲突）。']);
  assert.deepEqual(leavePreview(preview, { ...leave, note: '年假' }).lines, [page.lines[0], page.lines[3]]);
  // 说明里碰巧有池名（“借调去帮忙搭测试环境”）也不认成测试池
  assert.deepEqual(leavePreview(preview, { ...leave, note: '借调去帮忙搭测试环境' }).lines.slice(1, 3), fixed);
  await ok('/pool/leaves', '开发组长甲', 'POST', leave);
  // 2 级的人看这条只看到“不在”
  const notes = async (user: string) => ((await ok('/pool', user)).leaves as any[]).filter(({ person }) => person === '开发 4').map(({ note }) => note);
  assert.deepEqual([await notes('开发 5'), await notes('开发组长甲')], [['不在'], ['借调到云组']]);
});

test('F-57 / H-42 / R-05 改回原来的比例', async (t) => {
  const { ok, setNow } = await start(t);
  // 造数据：3 月 3 日晚上（D1 的导入以后）把开发 5 改成 80%
  setNow('2027-03-03T14:00:00Z');
  await ok(person('开发 5'), '开发组长甲', 'PATCH', { pct: 80, reason: '造数据' });
  setNow('2027-03-04T02:00:00Z');
  const preview = await ok(`${person('开发 5')}?preview=true`, '开发组长甲', 'PATCH', { pct: 100, reason: '改回' });
  // 只改以后：今天（3 月 4 日）起；过去的日子不重写，回看 3 月 3 日不变
  assert.deepEqual(preview.revert, { fields: ['pct'], from: '2027-03-04', pastUnchanged: '2027-03-03' });
  // 页面（9.2）
  const row = ((await ok('/pool')).people as any[]).find(({ name }) => name === '开发 5');
  // R-05：比例改了的接各池还剩几人（原型 v11-roster.html 的 pv：“27.03 开发甲组还剩 3 → 3.5 人”），后面的班一句带过
  // 2026-12-17 架构师定（原型 pv）：比例变了的，各班合成一句接在比例后面，第二班起不重写池名和“还剩”；原来断言一班一行
  assert.deepEqual(personPreview(preview, { pct: 100 }, row, '2027-03-04', false).lines,
    ['可投入比例：80% → 100%。27.03 开发甲组还可安排 2.8 → 3 人；27.04 3.8 → 4 人；另有 8 班的还剩也变了。',
      '只改以后：今天（3 月 4 日）起可投入比例改回原来的值。', '过去的日子不重写：3 月 3 日以前的快照照旧，回看 3 月 3 日不变。']);
  await ok(person('开发 5'), '开发组长甲', 'PATCH', { pct: 100, reason: '改回' });
  const pct = async (query: string) => ((await ok(`/pool${query}`)).people as any[]).find(({ name }) => name === '开发 5').pct;
  assert.deepEqual([await pct('?asOf=2027-03-03'), await pct('')], [80, 100]);
  // 不是改回的（改成别的值）不写这一块
  assert.equal((await ok(`${person('开发 5')}?preview=true`, '开发组长甲', 'PATCH', { pct: 50 })).revert, undefined);
});

test('F-61 / H-43 预填和跨周末', async (t) => {
  // 纯函数：大需求 A 的开发计划 3 月 18 日做完（3 月 3 日记剩 11 天；3 月 5 日记剩 9 天也是 3 月 18 日）
  const { workdays } = calculateCalendar(config);
  assert.deepEqual(['2027-03-04', '2027-03-05', '2027-03-08'].map((date) => remainingPrefill('2027-03-18', date, workdays)), [10, 9, 8]);
  assert.deepEqual([remainingPrefill('2027-03-18', '2027-03-18', workdays), remainingPrefill('2027-03-18', '2027-03-19', workdays)], [0, 0]);
  // 接口：返回同样的数
  const { ok, call, setNow } = await start(t);
  const prefill = async (query = '') => {
    const { date, prefill, plannedEnd, last } = await ok(`/assignments/SW-0001-1/prefill${query}`);
    return { date, prefill, plannedEnd, last };
  };
  // ① 今天 3 月 4 日打开：预填 10
  assert.deepEqual(await prefill(), { date: '2027-03-04', prefill: 10, plannedEnd: '2027-03-18', last: { date: '2027-03-03', remaining: 11 } });
  assert.equal((await call('/assignments/SW-0001-1/prefill?date=2027-03-05', '开发 1')).status, 422, '更新日期不晚于今天');
  // 填 13：新的做完日 3 月 23 日，后面的测试、配合测试跟着推，离封版少 3 个工作日
  const preview = await ok('/assignments/SW-0001-1/remaining?preview=true', '开发 1', 'POST', { remaining: 13, reason: '验收 H-43' });
  assert.deepEqual(preview.finish, { now: '2027-03-18', after: '2027-03-23' });
  assert.equal(preview.toFreeze.after, preview.toFreeze.now - 3);
  assert.equal(preview.forecast.now, '27.04');
  assert.deepEqual(preview.downstream.map(({ id, phase, from }: any) => [id, phase, from.now, from.after]),
    [['SW-0001-2', '测试', '2027-03-19', '2027-03-24'], ['SW-0001-3', '配合测试', '2027-03-19', '2027-03-24']]);
  assert.ok(Array.isArray(preview.notices));
  // 2026-12-17 架构师补定：预计班次会变时，看预览不要求原因，保存时才要
  const far = await ok('/assignments/SW-0001-1/remaining?preview=true', '开发 1', 'POST', { remaining: 30 });
  assert.notEqual(far.forecast.after, far.forecast.now, '这一下预计班次会变');
  assert.equal((await call('/assignments/SW-0001-1/remaining', '开发 1', 'POST', { remaining: 30 })).status, 422, '保存没原因不行');
  // ② 3 月 5 日记剩 9 天；今天 3 月 8 日（周一）打开：预填 8（中间的周末不算），填 8 保存，计划还是 3 月 18 日，不发通知
  setNow('2027-03-05T02:00:00Z');
  assert.deepEqual((await ok('/assignments/SW-0001-1/remaining', '开发 1', 'POST', { remaining: 9 })).notices, []);
  setNow('2027-03-08T02:00:00Z');
  assert.deepEqual(await prefill(), { date: '2027-03-08', prefill: 8, plannedEnd: '2027-03-18', last: { date: '2027-03-05', remaining: 9 } });
  // ③ 同 ②，更新日期改成 3 月 5 日：预填 9
  assert.equal((await prefill('?date=2027-03-05')).prefill, 9);
  assert.deepEqual((await ok('/assignments/SW-0001-1/remaining', '开发 1', 'POST', { remaining: 8 })).notices, []);
  assert.equal((await prefill()).plannedEnd, '2027-03-18');
});

test('F-61 / H-44 没开工的不改剩余天数', async (t) => {
  const { call } = await start(t);
  for (const result of [await call('/assignments/SW-0001-2/prefill', '测试 1'),
    await call('/assignments/SW-0001-2/remaining', '测试 1', 'POST', { remaining: 5 })]) {
    assert.equal(result.status, 422);
    assert.equal(result.body.error.message, '还没开工：开工以后才更新剩余天数');
  }
});
