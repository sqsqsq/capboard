// 1.1.0 检视返修：网页入口、按钮和文案（检视报告第一节 R-08～R-32 里分到网页的几条），和“测试的缺口”里 A-18、A-19、H-35 的页面断言。
// 页面上的字由 *-view.ts 拼，这里拿接口真返回的数测；只能看源码的（位置、顺序）做源码检查，发布包里没有源码时跳过。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import { createApplication } from '../src/server/http.ts';
import { demoData } from '../src/server/ops/demo.ts';
import { confirmText } from '../src/web/audit-view.ts';
import { signInStep } from '../src/web/accounts.ts';
import { adjustHint, confirmCard, groupHead } from '../src/web/calendar-view.ts';
import { beijingClock, heads, levelRows, personPreview, roleBoxes, roleLevelReceipt, rosterGroups, type Permissions } from '../src/web/roster-view.ts';
import { itemDetail } from '../src/web/v2-view.ts';
import { startAccounts } from './support/accounts.ts';
import { config } from './support/d1.ts';

const web = join(process.cwd(), 'src', 'web');
const source = { skip: !existsSync(web) && '没有源码' };
const read = (file: string) => readFileSync(join(web, file), 'utf8');

/** 选人模式的 D1（今天 3 月 4 日）。 */
async function d1(t: TestContext) {
  const clock = createClock(undefined, () => new Date('2027-03-04T02:00:00Z'));
  const store = await SQLiteStore.open(':memory:', clock);
  const { entries, batch, supplement } = await demoData(config);
  await store.resetDemo(entries, batch, supplement);
  const server = createApplication({ store, clock, calendar: config, instance: '体验', logError: (_, error) => t.diagnostic(String(error)) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.close(); server.closeAllConnections(); await once(server, 'close'); store.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return { store, ok: async (path: string, user?: string, method = 'GET', body?: object) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1${path}`, { method,
      body: body && JSON.stringify({ baseVersion: await store.currentVersion(), ...body }),
      headers: { ...user ? { 'X-Capboard-User': encodeURIComponent(user) } : {}, ...body ? { 'Content-Type': 'application/json' } : {} } });
    const json = await response.json() as any;
    assert.equal(response.status, 200, `${method} ${path} ${JSON.stringify(json.error)}`);
    return json;
  } };
}

// 2026-12-17 架构师定，撤回 R-08 的改法：原来断言统一账号模式没登录按 0 级、不给“确认”“调整班次”；日历参数页改成和别的页一样走 D-85。
test('F-56 / R-08 / D-85 日历参数页没身份、没登录：按钮照样给，点了选人模式弹选身份框、统一账号模式跳登录', async (t) => {
  const { call } = await startAccounts(t);
  const [calendar, permissions, session] = await Promise.all([call('/calendar'), call('/permissions'), call('/session')]).then((rows) => rows.map(({ body }) => body));
  // 没登录：没有身份，level 给 undefined，两张确认卡都有按钮
  assert.equal(session.person ?? undefined, undefined);
  assert.equal(confirmCard(calendar, 2027, 'plan', { level: undefined, permissions }).button?.label, '确认 2027 年度发布计划');
  assert.ok(confirmCard(calendar, 2027, 'test', { level: undefined, permissions }).button);
  // 点了去哪：统一账号模式没登录的跳登录，登录了还没加入的开加入框；选人模式开选身份框
  assert.equal(signInStep(session), 'login');
  assert.equal(signInStep({ ...session, account: { empNo: 'V777' }, person: null }), 'join');
  const { ok } = await d1(t);
  assert.equal(signInStep(await ok('/session')), 'pick');
  if (!source.skip) {
    const page = read('calendar-page.tsx');
    assert.match(page, /const level: number \| undefined = env\.actor\?\.level;/);
    assert.doesNotMatch(page, /pageLevel/);
    // “调整班次”只看等级够不够（没身份算够），点了走 env.runLevel；确认卡的按钮也走 env.runLevel
    assert.match(page, /const canAdjust = !lookback && \(level === undefined \|\| level >= /);
    assert.match(page, /onClick=\{\(\) => openAdjust\(train\)\}>调整班次</);
    assert.match(page.split('const openAdjust = ')[1].split('\n  };')[0], /env\.runLevel\(/);
    assert.match(page.split('function ConfirmGroup(')[1].split('\nfunction ')[0], /const open = \(\) => env\.runLevel\(/);
    // env.runLevel 没身份时走 choose：login 跳登录地址，join 开加入框，pick 开选身份框
    const index = read('index.tsx');
    assert.match(index, /runLevel: \(level, action\) => \{[\s\S]*?if \(live\.actor\) action\(live\);\s*else choose\(\{ level, action \}\);/);
    const choose = index.split('function choose(')[1].split('\n  }\n')[0];
    assert.match(choose, /const step = signInStep\(identity\.value\);/);
    assert.match(choose, /if \(step === 'join'\) openJoin\(intent\);\s*else location\.assign\(identity\.value!\.loginMode\.url\);/);
    assert.match(choose, /showDrawer\(<Identity /);
  }
});

test('F-56 / R-09 调整班次的回执放页顶、日历来源卡下面', source, () => {
  const page = read('calendar-page.tsx').split('function Ending(')[0];
  const slot = page.indexOf('<ReceiptSlot anchor="trains"/>');
  assert.ok(slot > page.indexOf('card calinfo'), '在日历来源卡后面');
  assert.ok(slot < page.indexOf('data-receipt="trains"'), '在班次表前面');
  assert.equal(page.split('<ReceiptSlot anchor="trains"/>').length, 2, '只有一处');
});

test('F-56 / R-25 日历参数页和调整班次抽屉的几处写法', async (t) => {
  const { ok } = await d1(t);
  const [calendar, permissions] = await Promise.all([ok('/calendar'), ok('/permissions')]);
  const row = calendar.trains.find((one: any) => one.train === '27.04');
  // 组头：没确认的右边只写“4 级”，左边的标记已写“未确认”，不写两次
  assert.deepEqual(groupHead(calendar, '27.04', 'plan', permissions), { title: '发布计划', confirmed: false, right: '4 级' });
  await ok('/calendar/confirm', '开发经理乙', 'POST', { year: 2027, group: 'plan' });
  assert.equal(groupHead(await ok('/calendar'), '27.04', 'plan', permissions).right, '4 级 · 开发经理乙 3 月 4 日确认');
  // 备注没人写过：不写“内置默认”
  assert.equal(adjustHint('note', calendar, row), '');
  assert.equal(adjustHint('crowdDays', calendar, row), '内置默认', '别的格子照旧写来源');
  // 测试卡：先写管哪几格，再写来源概况，“没确认时照样按这些数算”放最后（原型 v11-calendar.html）
  const card = confirmCard(calendar, 2027, 'test', { level: 3, permissions });
  assert.deepEqual(card.notes, ['全量测试天数、全量测试人天和分摊、开发修问题人天和分摊。', '没确认时照样按这些数算；班次、各组人手上用到它的可安排人手和超出情况，标“按未确认的全量测试人天算”。']);
  if (!source.skip) {
    const page = read('calendar-page.tsx');
    assert.match(page, /<th>开发修问题人天<\/th><th><\/th><\/tr><\/thead>/, '表头最后一列不写“调整”');
    assert.doesNotMatch(page, /sr-only">调整</);
    const group = page.split('function ConfirmGroup(')[1].split('\nfunction ')[0];
    const at = (text: string) => group.indexOf(text);
    assert.ok(at('card.notes[0]') > 0 && at('card.notes[0]') < at('groupSummary(') && at('groupSummary(') < at('card.notes.slice(1)'));
  }
});

test('F-58 / R-21 改动记录：确认那条不重字，箭头两边空格，“别处的改动”写需求名', async (t) => {
  assert.equal(confirmText('确认 2027 年度的发布计划。记下 27.04：发布日 4 月 23 日'), '2027 年度的发布计划。记下 27.04：发布日 4 月 23 日');
  assert.equal(confirmText('新建：承诺 27.04'), '新建：承诺 27.04');
  if (!source.skip) {
    const history = read('history.tsx');
    assert.match(history, /<span class="arr"> → <\/span>/);
    assert.match(history, /<span class="cf yes">确认<\/span> \{confirmText\(line\)\}/);
  }
  // 需求历史的“别处的改动”：只在超载里提到这条需求的，也写需求名，不写编号
  const { ok } = await d1(t);
  // 测试 1 请假：大需求 A 的测试那几天他个人超载，预计没变，带来的里只有超载
  await ok('/pool/leaves', '测试经理甲', 'POST', { person: '测试 1', from: '2027-03-22', to: '2027-03-26', note: '请假' });
  const audit = await ok(`/audit?target=${encodeURIComponent('item:SW-0001')}`, '开发经理乙');
  const leave = audit.elsewhere.find((row: any) => row.kind === 'leave.upsert');
  assert.ok(leave, JSON.stringify(audit.elsewhere));
  // 超载的写法以 R-04 / R-10 为准：同池同数连着的日子并成一段，写“每天超载”
  assert.equal(leave.for, '给大需求 A 带来的：测试 1 在 3 月 22～26 日每天超出 1 人的工作量');
});

test('F-35 / R-22 需求详情的配合测试：没到日子写“未开始”，不写“{日子}开始”', async (t) => {
  const { ok } = await d1(t);
  const { item, history } = await ok('/items/SW-0001', '开发经理乙');
  const co = (today?: string) => itemDetail(item, history, [], { today }).lines.find((line) => line.row.phase === '配合测试' && !line.intent)!;
  const before = co('2027-03-04');
  assert.ok(before, '大需求 A 有已确认的配合测试');
  assert.equal(before.status, '未开始');
  assert.match(before.sub, /\d+ 月 \d+ 日/, '日子写在下一行');
  assert.equal(co(before.row.forecast.from).status, '进行中', '到了那天算进行中');
  assert.equal(before.action, '', '配合测试不用点开始');
});

test('F-55 / R-23 改对应表：预览写不再够级的组长不能做什么，回执按对应表的顺序', async (t) => {
  const { call } = await startAccounts(t);
  await call('/session', ['V900', '管理员甲']);
  const before = (await call('/role-levels', 'V900')).body.roleLevels;
  const preview = await call('/role-levels?preview=true', 'V900', 'PUT', { baseVersion: 74, roleLevels: { 测试组长: 2, 开发组长: 3 } });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.ok(preview.body.consequences.includes('测试组长甲不能再确认排期、分配、换人、维护各组和名单、改测试人天；测试、测试二组的组长照旧是他。'
    + '他首页还看得到需要关注的任务；卡上会写“分配要 3 级，可以找 测试经理甲”。'), JSON.stringify(preview.body.consequences));
  // 抽屉里的顺序是对应表（GET /role-levels）的顺序：测试组长在开发组长前面；接口返回的顺序不算
  const reordered = { 开发组长: 3, ...Object.fromEntries(Object.entries(before).filter(([role]) => role !== '开发组长')), 测试组长: 2 };
  assert.equal(roleLevelReceipt(before, reordered, []), '已改对应表：测试组长 3 级 → 2 级，开发组长 4 级 → 3 级。没有人的等级变。');
  if (!source.skip) assert.match(read('index.tsx'), /<select aria-label=\{`\$\{role\}的等级`\}/, '下拉框的读屏名称带角色名');
});

test('F-55 / R-26 “你的等级变了”的时刻按北京时间写', () => {
  assert.equal(beijingClock(new Date('2027-03-04T02:40:00Z')), '10:40');
  assert.equal(beijingClock(new Date('2027-03-04T17:05:00Z')), '01:05', '跨天也按北京时间');
  if (!source.skip) assert.match(read('index.tsx'), /lastPush\.current = \{ by, at: beijingClock\(new Date\(\)\) \}/);
});

test('F-55 / R-29 角色和等级表：“名单里有”空着的写“名单里还没有”', () => {
  const roleLevels = { 产品: 1, 开发: 2, SE: 2, 测试: 2, 'SE 组长': 3, 测试经理: 3, 测试组长: 3, 开发经理: 4, 开发组长: 4, 管理员: 5 };
  const levels = [0, 1, 2, 3, 4, 5].map((level) => ({ level, people: level === 2 ? [{ name: '开发 5' }] : [] }));
  const rows = levelRows({ roleLevels, levels } as unknown as Permissions, false);
  assert.deepEqual(rows.map((row) => `${row.level}｜${row.people}`), ['1｜名单里还没有', '2｜开发 5', '3｜名单里还没有', '4｜名单里还没有', '5｜名单里还没有']);
});

test('F-55 / R-30 几处小文案：409 不多空格，“0 级 只看”不折行', source, () => {
  assert.match(read('intake-drawer.tsx'), /\{taken\}要改他的组、比例或进组日，去名单编辑他。/);
  assert.match(read('index.tsx'), /<span class="nowrap"><span class="lvtag">\{row\.level\} 级<\/span> \{row\.name\}/);
});

test('F-54 / R-32 名单上自己那张卡不出“纳入”', () => {
  const people = [{ id: 'V605', name: '经理丁', roles: ['开发经理'], level: 4 }, { id: 'V606', name: '新同事戊', roles: ['开发'], level: 2 }];
  const intakes = people.map((person) => ({ person: { id: person.id }, pool: null }));
  const cards = (me?: string) => rosterGroups({ people, pools: [], intakes, today: '2027-03-04', level: 4, unified: true, me })
    .flatMap((group) => group.cards).map((card) => `${card.name}｜${card.buttons.map(({ label }) => label).join('、')}`);
  assert.deepEqual(cards('V605'), ['经理丁｜编辑', '新同事戊｜编辑、分到组']);
  assert.deepEqual(cards(), ['经理丁｜编辑、分到组', '新同事戊｜编辑、分到组']);
  if (!source.skip) assert.match(read('index.tsx'), /rosterGroups\(\{[^}]*me: env\.actor\?\.id \}\)/);
});

test('F-54 / H-35 名单上的“纳入”（页面）：能办理的人都看得到，不到 3 级的看不到', async (t) => {
  const { call, version } = await startAccounts(t, { empNos: { 开发组长甲: 'V401', 测试经理甲: 'V301', '开发 5': 'V105' } });
  assert.equal((await call('/join', ['V601', '新同事丙'], 'POST', { baseVersion: await version(), roles: ['开发'], pool: 'P-001' })).status, 200);
  const cardOf = async (as: string, level: number) => {
    const [roster, pools, intakes] = await Promise.all([call('/pool', as), call('/pools', as), call('/intake', as)]);
    const me = roster.body.people.find((person: any) => person.empNo === as)?.id;
    return rosterGroups({ people: roster.body.people, pools: pools.body.pools, intakes: intakes.body.intakes, today: '2027-03-04', level, unified: true, me })
      .flatMap((group) => group.cards).find((card) => card.name === '新同事丙')!;
  };
  const leader = await cardOf('V401', 4);
  assert.deepEqual(leader.buttons.map(({ label, aria }) => `${label}｜${aria}`), ['编辑｜编辑 新同事丙', '分到组｜把 新同事丙 分到组']);
  assert.equal(leader.warn, '新加入、还没分组 · 他选了开发甲组');
  assert.ok((await cardOf('V301', 3)).buttons.some(({ label }) => label === '分到组'), '不是这个池的组长、3 级也看得到');
  const dev = (await call('/pool', 'V105')).body.people;
  const card = rosterGroups({ people: dev, pools: (await call('/pools', 'V105')).body.pools, today: '2027-03-04', level: 2, unified: true })
    .flatMap((group) => group.cards).find((one) => one.name === '新同事丙')!;
  assert.deepEqual(card.buttons.map(({ label }) => label), ['看详情'], '2 级没有“纳入”');
});

test('F-55 / A-18 改工号的预览（页面）：② 会变成配置管理员，③ 不再是', async (t) => {
  const { call, version } = await startAccounts(t, { admins: ['V900', 'V901'] });
  await call('/session', ['V900', '管理员甲']);
  const path = `/pool/people/${encodeURIComponent('姓名:开发 3')}`;
  const row = () => call('/pool', 'V900').then(({ body }) => body.people.find((person: any) => person.id === '姓名:开发 3'));
  const becomes = await call(`${path}?preview=true`, 'V900', 'PATCH', { baseVersion: await version(), empNo: 'V901' });
  assert.ok(personPreview(becomes.body, { empNo: 'V901' }, await row(), '2027-03-04', true).lines
    .includes('他会变成配置管理员：工号 V901 在服务器配置的 admins 里。要撤，找运维改配置。'));
  assert.equal((await call(path, 'V900', 'PATCH', { baseVersion: await version(), empNo: 'V901' })).status, 200);
  const stops = await call(`${path}?preview=true`, 'V900', 'PATCH', { baseVersion: await version(), empNo: 'V333' });
  assert.ok(personPreview(stops.body, { empNo: 'V333' }, await row(), '2027-03-04', true).lines.includes('改了以后，他不再是配置管理员，只剩工具角色的等级。'));
});

test('F-55 / A-19 ④ 库里存着旧角色（页面）：开发经理一格勾上、写“库里存的是旧的……”，“排期员”只读标出', async (t) => {
  const { ok, store } = await d1(t);
  await store.appendEntries([{ at: '2027-03-04T09:00:00+08:00', by: 'test', byName: '测试准备', roles: [], level: 5, client: 'web', baseVersion: await store.currentVersion(),
    kind: 'person.upsert', target: { type: 'person', id: '姓名:开发 6' }, payload: { roles: [['开发'], ['版本经理', '排期员']] } } as any]);
  const [pool, permissions] = await Promise.all([ok('/pool', '开发经理乙'), ok('/permissions')]);
  const boxes = roleBoxes(pool.people.find((person: any) => person.id === '姓名:开发 6'), false, permissions.roleLevels);
  assert.deepEqual(boxes.boxes.filter(({ checked }) => checked).map(({ role }) => role), ['开发经理']);
  assert.deepEqual([boxes.legacy, boxes.unknown], [true, ['排期员']]);
  if (!source.skip) {
    const drawer = read('index.tsx').split('function V2PersonDrawer(')[1].split('\nfunction ')[0];
    assert.match(drawer, /\{boxes\.legacy && <small>库里存的是旧的“版本经理”，按开发经理显示和算。<\/small>\}/);
    assert.match(drawer, /\{boxes\.unknown\.map\(\(role\) => <div key=\{role\} class="cfg"><span class="lbl dash">\{role\}<\/span><span>库里还存着这个值，看板不认识，不算等级。只读标在这里，保存不会删掉。/);
  }
});
test('F-57 / H-45 接纳回执链“看谁收到什么 →”“看这条需求 →”，不出“看 27.04 →”（5.23 节回执的规矩）', source, () => {
  // 2026-12-17 架构师定：第二行和“看谁收到什么 →”照 5.23 节留着（有人收通知时才出），对象链接写“看这条需求 →”，不出“看 27.04 →”
  const drawer = read('index.tsx').split('// 接纳时留成意向的，回执接一句（W-72）')[1].split('\n      }\n')[0];
  assert.match(drawer, /\.\.\.accept \? \{ href: itemLinkV2\(id\), destination: '看这条需求' \}/);
  assert.doesNotMatch(drawer, /hideWho/);
  const bar = read('feedback.tsx').split('export function ReceiptBar(')[1];
  assert.match(bar, /\{notices\.length > 0 && <button type="button" class="link" aria-expanded=\{open\}/);
  assert.match(bar, /\{receipt\.href && <a class="link" href=\{receipt\.href\}>\{receipt\.destination \?\? '查看详情'\} →<\/a>\}/);
});

test('F-57 / C-24 / H-43 先预览、后填原因：预览块和“保存”还在（N-01，原因不进预览的判断）', source, () => {
  // 预览块和“保存”按钮都看 fresh（preview.key === key）；原因进了 key，填原因就把它们一起收掉
  for (const [file, key] of [['calendar-page.tsx', 'const key = JSON.stringify(changes);'], ['remaining-drawer.tsx', 'const key = JSON.stringify([n, date]);']] as const) {
    const text = read(file);
    assert.ok(text.includes(key), file);
    const line = text.split('\n').find((row) => /const key = JSON\.stringify/.test(row))!;
    assert.doesNotMatch(line, /reason/, file);
    assert.match(text, /\{fresh \? <button type="button" class="primary"[^>]*onClick=\{\(\) => void run\(true\)\}>保存<\/button>/, file);
  }
});
