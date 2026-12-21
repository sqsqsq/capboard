import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClock } from '../src/server/clock.ts';
import { dailyTasks } from '../src/server/daily-tasks.ts';
import { headline, type Note } from '../src/server/notifications.ts';
import { createViewReader } from '../src/server/views.ts';
import { poolPhase, spaced } from '../src/core/wording.ts';
import { startAccounts } from './support/accounts.ts';
import { config } from './support/d1.ts';

test('F-67 第一次分配，指定的人都收到，同阶段用组名', async (t) => {
  const { call, version } = await startAccounts(t, { empNos: { 开发经理乙: 'V201' } });
  const response = await call('/items/SW-0007/assignments?preview=true', 'V201', 'POST', {
    baseVersion: await version(), assignments: [{ id: 'SW-0007-2', confirmed: true, named: ['姓名:开发 6', '姓名:开发 7'] }],
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const notices = response.body.notices.filter((note: any) => note.kinds.includes('assign-changed'));
  assert.deepEqual(notices.map((note: any) => [note.to.name, note.title]), [
    ['开发 6', '需求 C 的开发（开发甲组）安排给你了'], ['开发 7', '需求 C 的开发（开发甲组）安排给你了'],
  ]);
});

// 1.1.0 的通知（说明书 5.10 节“1.1.0 的通知”、11.4 节；D-179、D-181）。H-46、H-47 在 calendar-confirm.test.ts，E-31 在 audit.test.ts，
// 待纳入的三种（H-35～H-38）在 intake.test.ts。

const note = (kind: Note['kind'], title: string, commit?: boolean): Note => ({ kind, title, link: `/#${title}`, ...commit ? { commit } : {} });

test('F-59 / D-179 ⑤ 合成一条的标题先后', () => {
  const delay = note('delay', '大需求 A 预计延期');
  const overload = note('overload', '测试 4 月 9 日超载：已分配的承接');
  const commit = note('train-changed', '需求 C 承诺班次改为 27.05', true);
  const dates = note('train-dates', '27.04 的日子变了：封版提前到 4 月 12 日');
  const ranked = [delay, overload, commit, dates];
  // 四种两两组合，不管先加进去的是哪一种，都取前面的那种
  for (const [i, first] of ranked.entries()) for (const second of ranked.slice(i + 1)) {
    assert.equal(headline([second, first]), first, `${first.kind} 先于 ${second.title}`);
    assert.equal(headline([first, second]), first);
  }
  // 第一版的新增误车风险就是预计延期
  assert.equal(headline([overload, note('miss-risk', '需求 B 新增误车风险')]).kind, 'miss-risk');
  // 预计换班（也是 train-changed）归“其余”，排在日子变了后面
  const moved = note('train-changed', '大需求 A 预计改上 27.05');
  assert.equal(headline([moved, dates]), dates);
  // 只有“其余”：照现有顺序，取先加进去的
  const others = [note('not-boarded', '需求 B 没赶上 27.03'), moved, note('assign-changed', '需求 B 的开发承接已安排')];
  assert.equal(headline(others), others[0]);
});

test('F-61 / H-54 ② 拼接不重字', async (t) => {
  // 纯函数：阶段名和池名相同不重字；名称以字母、数字结尾接中文的空一格
  assert.equal(`${poolPhase('测试', '测试')} 4 月 15 日才做完`, '测试 4 月 15 日才做完');
  assert.equal(poolPhase('云组', '开发'), '云组开发');
  assert.equal(poolPhase('Team A', '开发'), 'Team A 开发');
  assert.equal(spaced('大需求 A', '预计延期'), '大需求 A 预计延期');
  assert.equal(spaced('需求 C', '，请决定'), '需求 C，请决定', '后面是标点的不空');
  assert.equal(spaced('开发甲组', '超载'), '开发甲组超载');
  // D1 看预计延期的通知标题：27.04 封版提前 5 个工作日，大需求 A 预计延期
  const { call, version } = await startAccounts(t, { empNos: { 开发经理乙: 'V201' } });
  const saved = await call('/calendar/trains/27.04', 'V201', 'PUT', { baseVersion: await version(), fullTestDays: 8, reason: '验收 H-54' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const product = saved.body.notices.find(({ to }: any) => to.name === '产品甲');
  // 2026-12-17 架构师定（5.10 节）：换了预计班次的延期，标题写“预计改上 {班}”（原来断言“大需求 A 预计延期（”）
  assert.match(product.title, /^大需求 A 预计赶不上：承诺 27\.04，预计 27\.05（/);
  assert.ok(!/[A-Za-z0-9][一-鿿]/.test(product.body), product.body);
});

test('F-61 / H-49 ① 超载通知写池名、链到那一天', async (t) => {
  const { call, store, version } = await startAccounts(t, { empNos: { 开发组长甲: 'V101' } });
  // 开发甲组 8 人；3 月 8 日、9 日挂一个 20 人天的公共事务，开发甲组那两天新超载
  const added = await call('/pool/parallel', 'V101', 'POST', { baseVersion: await version(), type: '公共事务', poolId: 'P-001',
    from: '2027-03-08', to: '2027-03-09', personDays: 20 });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const [notice] = await store.listNotifications('姓名:开发组长甲');
  assert.equal(notice.kind, 'overload');
  // 检视 R-17 改：原来断言“开发甲组超载 2027-03-08 …”，把 ISO 写法当成了对的；日子写全（5.23 节）
  assert.match(notice.title, /^开发甲组 3 月 8 日超出 7 人的工作量：/, '标题写组名');
  assert.ok(!/P-00\d/.test(notice.body), `不写池编号：${notice.body}`);
  assert.ok(!notice.body.includes('已有安排'), `“已有安排”写明是什么：${notice.body}`);
  assert.match(notice.title, /需求外的工作/);
  assert.equal(notice.link, '/#people?train=27.03&day=2027-03-08', '链接带班次和日子');
});

test('F-61 / H-54 R-17 通知标题和预览里的日子写全，不写 ISO', async (t) => {
  const { call, version } = await startAccounts(t, { empNos: { 开发组长甲: 'V101' } });
  const body = { type: '公共事务', poolId: 'P-001', from: '2027-03-08', to: '2027-03-09', personDays: 20 };
  const preview = await call('/pool/parallel?preview=true', 'V101', 'POST', { baseVersion: await version(), ...body });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const titles = preview.body.notices.map(({ title }: any) => title);
  assert.deepEqual(titles, ['开发甲组 3 月 8 日超出 7 人的工作量：已分配的任务、需求外的工作']);
  for (const { title, body: text } of preview.body.notices) assert.doesNotMatch(`${title}\n${text}`, /\d{4}-\d\d-\d\d/, '不写 ISO 日子');
});

test('F-59 / H-47 知会类不发给改的人自己，改的人照旧收超载', async (t) => {
  const { call, store, version } = await startAccounts(t, { empNos: { 开发组长甲: 'V101', 开发经理乙: 'V201' } });
  // 需求 C 的开发意向（开发甲组，一个人都没指定）：确认以后负责人取池的组长 = 开发组长甲
  const confirm = { id: 'SW-0007-2', pool: 'P-001', confirmed: true };
  const post = async (path: string, empNo: string, body: object) => {
    const result = await call(path, empNo, 'POST', { baseVersion: await version(), ...body });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
  const arranged = (notices: any[]) => notices.filter(({ to }) => to.name === '开发组长甲').map(({ kinds, title }) => [kinds, title]);
  // 对照：别人（开发经理乙）替他确认，他收“需求 C 的开发承接已安排”
  const other = await post('/items/SW-0007/assignments?preview=true', 'V201', { assignments: [confirm] });
  assert.ok(arranged(other.notices).some(([kinds, title]) => kinds.includes('assign-changed') && title.startsWith('需求 C 的开发（开发甲组）安排给你了')), JSON.stringify(other.notices));
  // 2026-12-17 架构师定（5.10 节）：开发组长甲自己确认、负责人是他自己，不收这一条；预览、保存的返回、通知表三处一致。预览不填原因（5.23 节）
  const preview = await post('/items/SW-0007/assignments?preview=true', 'V101', { assignments: [confirm] });
  const saved = await post('/items/SW-0007/assignments', 'V101', { assignments: [confirm], reason: '验收 H-47' });
  assert.deepEqual(saved.notices, preview.notices);
  assert.deepEqual(arranged(saved.notices), [], JSON.stringify(saved.notices));
  assert.ok(!(await store.listNotifications('姓名:开发组长甲')).some(({ kind }) => kind === 'assign-changed'));
  // 同一次写入里，改的人照旧收超载：开发组长甲把需求 C 的开发硬派成 8 人（开发甲组 8 人，已有安排），
  // 负责人是他自己，“已硬派”不发给他，开发甲组的超载照旧给组长（他自己）
  const force = { id: 'SW-0007-2', pool: 'P-001', people: 8, pct: 100, personDays: 80, confirmed: true };
  const forcedPreview = await post('/items/SW-0007/assignments/force?preview=true', 'V101', { assignments: [force], reason: '验收 H-47' });
  const forced = await post('/items/SW-0007/assignments/force', 'V101', { assignments: [force], reason: '验收 H-47' });
  assert.deepEqual(forced.notices, forcedPreview.notices);
  const mine = forced.notices.filter(({ to }: any) => to.name === '开发组长甲');
  assert.equal(mine.length, 1, JSON.stringify(forced.notices));
  assert.ok(mine[0].kinds.includes('overload') && !mine[0].kinds.includes('forced'), JSON.stringify(mine[0]));
  assert.match(mine[0].title, /^开发甲组 \d+ 月 \d+ 日超出 [\d.]+ 人的工作量：/);
  assert.ok(!mine[0].body.includes('安排给你了（超额安排）'), mine[0].body);
  const stored = await store.listNotifications('姓名:开发组长甲');
  assert.deepEqual([stored[0].kind, stored[0].title], ['overload', mine[0].title]);
});

test('F-61 / H-49 ② 批了以后 join-request 算已读', async (t) => {
  const { call, store, version } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  const join = async (as: [string, string]) => {
    const result = await call('/join', as, 'POST', { baseVersion: await version(), roles: ['开发组长'] });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.id as string;
  };
  const requests = async () => (await store.listNotifications('V900')).filter(({ kind }) => kind === 'join-request');
  const approved = await join(['V203', '开发戊']);
  const withdrawn = await join(['V204', '开发己']);
  assert.deepEqual((await requests()).map(({ readAt }) => readAt), [null, null]);
  assert.equal((await call(`/join/${approved}/approve`, 'V900', 'POST', { baseVersion: await version() })).status, 200);
  assert.deepEqual((await requests()).map(({ title, readAt }) => [title, !!readAt]), [['开发己申请加入：开发组长', false], ['开发戊申请加入：开发组长', true]]);
  // 本人撤回：不通知管理员，他那条也算已读（W-20）
  assert.equal((await call(`/join/${withdrawn}/withdraw`, 'V204', 'POST', { baseVersion: await version() })).status, 200);
  assert.deepEqual((await requests()).map(({ readAt }) => !!readAt), [true, true]);
});

test('F-58 / H-52 / Codex-1 请假原因不进通知', async (t) => {
  // Codex 验收报告第 1 项：测试组长降到 2 级、仍是测试池的组长，管理员登记请假带出的超载通知原来把原因拼进标题
  const { call, version, sent, waitFor } = await startAccounts(t, { empNos: { 测试组长甲: 'V706' } });
  await call('/session', ['V900', '管理员甲']);
  const lowered = await call('/role-levels', 'V900', 'PUT', { baseVersion: await version(), roleLevels: { 测试组长: 2 }, reason: 'Codex-1' });
  assert.equal(lowered.status, 200, JSON.stringify(lowered.body));
  const note = '说明标识-Q7NOTE';
  const reason = '原因标识-Q7REASON';
  const body = { person: '测试 1', from: '2027-03-08', to: '2027-04-15', note, reason };
  const leaked = (value: unknown) => /Q7NOTE|Q7REASON/.test(JSON.stringify(value));
  const preview = await call('/pool/leaves?preview=true', 'V900', 'POST', { baseVersion: await version(), ...body });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const saved = await call('/pool/leaves', 'V900', 'POST', { baseVersion: await version(), ...body });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const lead = saved.body.notices.find(({ to }: any) => to.name === '测试组长甲');
  assert.ok(lead?.kinds.includes('overload'), JSON.stringify(saved.body.notices));
  assert.ok(lead.body.includes('（管理员甲 3 月 4 日登记了请假或借调）'), lead.body);
  assert.ok(!leaked(preview.body.notices), '预览的 notices 不带原因和说明');
  assert.ok(!leaked(saved.body.notices), '保存返回的 notices 不带原因和说明');
  const inbox = await call('/notifications', 'V706');
  assert.ok(inbox.body.notifications.length && !leaked(inbox.body), '站内标题、合并正文不带');
  await waitFor(() => sent.some(({ title }) => title === lead.title));
  assert.ok(!leaked(sent), '插件收到的消息不带');
  // 改动记录照旧：3 级以上看得到原文，2 级的组长看不到
  assert.ok(JSON.stringify((await call('/audit', 'V900')).body).includes(reason));
  assert.ok(!leaked((await call('/audit', 'V706')).body));
});

test('F-59 / H-48 插件遇到新种类', async (t) => {
  // 契约第 2 版的测试插件：只认 1.0.0 已有的 kind，没见过的按普通消息记下；标题带“新同事丁”的同步抛错，“新同事戊”的返回被拒的 Promise
  const notify = `(_options, ctx) => {
    const known = new Set(['item-new', 'assigned', 'item-accepted', 'returned', 'train-changed', 'miss-risk', 'overload', 'free-soon', 'overdue',
      'import-errors', 'proposal', 'boarded', 'not-boarded', 'card-changed', 'trial-revoked', 'assign-changed', 'forced', 'late-start', 'delay',
      'cotest-actual', 'to-board', 'join-request', 'join-result']);
    return { send(notice) {
      if (notice.title.includes('新同事丁')) throw new Error('模拟同步发送失败');
      if (notice.title.includes('新同事戊')) return Promise.reject(new Error('模拟异步发送失败'));
      ctx.log(known.has(notice.kind) ? 'plugin-channel' : 'plugin-plain', { kind: notice.kind });
      return Promise.resolve();
    } };
  }`;
  const { call, store, version, records, waitFor, notifier } = await startAccounts(t, { notify, empNos: { 开发经理乙: 'V201' } });
  const plain = () => new Set(records.filter(({ event }) => event === 'plugin-plain').map(({ details }) => details.kind));
  // train-dates
  assert.equal((await call('/calendar/trains/27.04', 'V201', 'PUT', { baseVersion: await version(), fullTestDays: 4, reason: '验收 H-48' })).status, 200);
  // intake
  assert.equal((await call('/join', ['V601', '新同事丙'], 'POST', { baseVersion: await version(), roles: ['开发'], pool: 'P-001' })).status, 200);
  // calendar-ending：10 月 3 日的定时任务
  const later = createClock('2027-10-03', () => new Date('2027-10-03T02:00:00Z'));
  await dailyTasks(later, createViewReader(store, config, later), notifier, () => {}, () => '', () => {}, undefined, store)(true);
  await waitFor(() => ['train-dates', 'intake', 'calendar-ending'].every((kind) => plain().has(kind)));
  assert.ok(!records.some(({ event }) => event === 'notification-error'), '插件按普通消息记下，不报错');
  // 再让 send 抛错：日志记 notification-error（带调用栈），写入成功，站内通知照常
  for (const [empNo, name, message] of [['V602', '新同事丁', '模拟同步发送失败'], ['V603', '新同事戊', '模拟异步发送失败']]) {
    const before = await version();
    const joined = await call('/join', [empNo, name], 'POST', { baseVersion: before, roles: ['开发'] });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    assert.equal(await version(), before + 2, '写入不回滚');
    await waitFor(() => records.some(({ event, details }) => event === 'notification-error' && details.message === message));
    const error = records.find(({ event, details }) => event === 'notification-error' && details.message === message)!;
    assert.match(String(error.details.stack), /custom-notify\.cjs/);
    assert.ok((await store.listNotifications('姓名:开发经理乙')).some(({ kind, title }) => kind === 'intake' && title.startsWith(name)), '站内通知照常');
  }
});
