// 旧用例补测：改动记录、通知、名单和回执里写的话，办完以后照实、说得清，不该看的人看不到。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Entry, NewEntry } from '../src/data/store.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { createClock } from '../src/server/clock.ts';
import saved from './fixtures/upgrade-120.json' with { type: 'json' };
import { extraEntry, oldD1 } from './support/d1.ts';
import { board, shellOf } from './support/keep.ts';
import { startPages } from './support/pages.ts';
import { startServer, type As, type TestServer } from './support/server.ts';

type Row = { target: { name: string }; title: string; reason: string | null; old: boolean; type: string; lines: string[]; changes: { name: string; label: string; before: string; after: string }[] };
interface VNode { type: (props: object) => unknown; props: { children: any } } // Preact 的节点，内部结构没有类型
const WHY = '去看牙', wide = saved.wide as unknown as Entry[];
const has = (value: unknown, text: string) => JSON.stringify(value).includes(text);
const audit = async (s: TestServer, who?: As, query = ''): Promise<{ rows: Row[]; upgradedOn: string | null }> => (await s.call(`/audit${query}`, who)).body;

/** 1.2.0 的 D1 库，后来又办了 wide 那些事，再加几条；4 月 26 日升级。 */
const upgraded = (more: Omit<NewEntry, 'at' | 'by' | 'byName' | 'client' | 'baseVersion' | 'roles'>[]) => async (path: string) => {
  await oldD1(path, 3);
  const store = await SQLiteStore.open(path, createClock('2027-04-26')), next = wide.at(-1)!.seq + 1;
  const extra = more.map(({ kind, target, payload, reason }, n) => ({ ...extraEntry(next + n, kind, target, payload as Entry['payload'], '2027-04-26'), reason }));
  try { await store.commit({ entries: [...wide, ...extra] }); } finally { store.close(); }
};

test('H-51 升级来的旧记录：保存过的试算、后来撤销的都在；升级那天标出来，新库没有这一行', async (t) => {
  const revoke = { kind: 'entry.revoke' as const, target: { type: 'trial', id: 'TR-0114' }, payload: { seq: 114 }, reason: '范围还没对过' };
  const s = await startServer(t, { file: upgraded([revoke]), today: '2027-04-26' });
  const { rows, upgradedOn } = await audit(s, '姓名:开发经理乙', '?limit=500');
  const trials = rows.filter(({ target, lines }) => target.name === '存过试算' && lines.some((line: string) => line.includes('试算结果')));
  assert.deepEqual(trials.map(({ lines, reason }) => [...lines, reason]), [
    ['撤销 产品甲 10:00 保存的试算结果（当时预计 27.03）', '范围还没对过'],
    ['试算结果：预计 27.03', null],
  ]);
  assert.equal(upgradedOn, '2027-04-26');
  assert.equal((await audit(await startServer(t, { data: 'empty' }))).upgradedOn, null);
});

test('H-51 升级来的日历记录：几天、几人天带单位，原来没指定的写出当时默认几天', async (t) => {
  const s = await startServer(t, { file: upgraded([]), today: '2027-04-26' });
  const { rows } = await audit(s, '姓名:开发经理乙', '?type=班次&limit=500');
  const said = (no: string, label: string) => { const { before, after } = rows.find(({ target, changes }) => target.name === no && changes.some((one) => one.label === label))!.changes.find((one) => one.label === label)!; return `${before} → ${after}`; };
  assert.equal(said('27.10', '全量测试工作量'), '9 人天 → 10 人天');
  assert.match(said('27.05', '全量测试天数'), /默认 3 天.* → 4 天$/);
});

test('H-52 请假登记、更正、删掉以后，2 级在改动记录里只看到“不在”，3 级看得到原因；升级来的旧请假、旧申请也一样', async (t) => {
  const b = await board(t);
  await b.go('dla', 'leave.add', { personId: 'dev6' }, { from: '2027-04-08', to: '2027-04-09', why: WHY });
  const leave = { personId: 'dev6', leaveId: b.state.people.dev6.leaves.at(-1)!.id };
  await b.go('dla', 'leave.edit', leave, { to: '2027-04-12', why: `${WHY}复诊` });
  await b.go('dla', 'leave.remove', leave);
  const low = (await audit(b.s, 'dev7')).rows;
  assert.ok(!has(low, WHY));
  assert.deepEqual(low.map(({ changes }) => (changes[0].before + changes[0].after).match(/（.+?）/g)), [['（不在）'], ['（不在）', '（不在）'], ['（不在）']]);
  for (const who of ['tl', 'dev6']) assert.ok(has((await audit(b.s, who)).rows[0], `${WHY}复诊`), who);

  const join = { id: 'J-0001', empNo: 'V900', name: '新人庚', roles: ['开发组长'], granted: [], pending: ['开发组长'], listed: false, status: '待批', submittedAt: '2027-04-26T12:00:00+08:00' };
  const old = await startServer(t, { file: upgraded([
    { kind: 'leave.upsert', target: { type: 'leave', id: 'LE-900' }, payload: { person: [null, '开发 6'], from: [null, '2027-05-20'], to: [null, '2027-05-21'], note: [null, WHY] }, reason: WHY },
    { kind: 'leave.delete', target: { type: 'leave', id: 'LE-900' }, payload: {}, reason: WHY },
    { kind: 'join.request', target: { type: 'join', id: 'J-0001' }, payload: join },
  ]), today: '2027-04-26' });
  const sees = async (who: string) => { const all = await audit(old, `姓名:${who}`, '?limit=500'); return [WHY, '新人庚'].filter((word) => has(all, word)); };
  assert.deepEqual([await sees('开发 1'), await sees('测试组长甲'), await sees('开发经理乙')], [[], [WHY], [WHY, '新人庚']]);
});

test('A-06 H-52 409 里也不露请假原因：2 级的人提交时夹带了请假那个人的编号，只看到“不在”；本组组长看得到', async (t) => {
  const b = await board(t), at = await b.s.store.currentVersion();
  await b.go('dla', 'leave.add', { personId: 'dev6' }, { from: '2027-04-08', to: '2027-04-09', why: WHY });
  const late = async (who: string, type: string, payload: object) => {
    const { status, body } = await b.s.act(type, payload, who, at);
    assert.equal(status, 409, `${who} ${JSON.stringify(body)}`);
    assert.equal(body.error.details.conflicts.length, 1);
    return body;
  };
  const low = await late('pm1', 'demand.create', { name: '', by: 'dev6' });
  assert.ok(has(low, '不在') && !has(low, WHY));
  assert.ok(has(await late('dla', 'person.edit', { personId: 'dev6', max: 80 }), WHY));
});

test('H-50 改动记录写人看的名字：调组写两个组名，改等级写哪个角色从几到几；钟往回拨，后办的照样在上面', async (t) => {
  const b = await board(t);
  await b.go('dm', 'person.edit', { personId: 'dev6' }, { groupId: 'gsv', joinOn: '2027-03-08' });
  await b.go('adm', 'level.set', {}, (vals) => ({ levels: { ...vals.levels, 开发: 3 }, reason: '试行' }));
  await b.to('2027-03-03');
  await b.go('pm1', 'demand.edit', { demandId: 'D11' }, { desc: '钟往回拨以后改的' });
  const { rows } = await audit(b.s, 'adm');
  assert.deepEqual(rows.map(({ title }) => title.split('：')[0]), ['已更新需求', '已调整角色等级', '已更新人员信息']);
  assert.deepEqual(rows[1].changes, [{ name: '角色等级', label: '开发', before: '2', after: '3' }]);
  assert.deepEqual(rows[2].changes.find(({ label }) => label === '所属组'), { name: '人员：开发 6', label: '所属组', before: '客户端组', after: '云服务组' });
  assert.doesNotMatch(JSON.stringify(rows.map(({ title, lines, changes }) => [title, lines, changes])), /\b(gcl|gsv|dev6|default|levels)\b/);
});

test('H-34 组名前后带空格也算重名：建不成，也不能改成别的组的名字', async (t) => {
  const b = await board(t), names = () => Object.values(b.state.groups).map(({ name }) => name);
  const was = names();
  await b.no(/已有同名的组/, 'dma', 'group.edit', {}, { name: ' 客户端组 ', kind: '开发' });
  await b.no(/已有同名的组/, 'dma', 'group.edit', { groupId: 'gsv' }, { name: ' 客户端组 ' });
  await b.refresh();
  assert.deepEqual(names(), was);
});

test('H-49 自己撤回申请以后，管理员那条不再是未读', async (t) => {
  const s = await startServer(t, { data: 'empty', accounts: { admins: ['V900'] } }), who: As = ['V100', '新人甲'];
  await s.call('/session', ['V900', '管理员甲']);
  const { version } = (await s.call('/state', who)).body;
  assert.equal((await s.call('/join', who, { baseVersion: version, roles: ['开发经理'], groupId: null })).status, 200);
  const asked = async () => (await s.call('/notices', 'V900')).body.notices.filter(({ text }: { text: string }) => text.includes('新人甲申请加入')).map(({ read }: { read: boolean }) => read);
  assert.deepEqual(await asked(), [false]);
  assert.equal((await s.call('/join/withdraw', who, { baseVersion: await s.store.currentVersion() })).status, 200);
  assert.deepEqual(await asked(), [true]);
});

test('第一次分配给两个人：负责人和参与的人各收到一条，写清谁更新进度', async (t) => {
  const b = await board(t);
  await b.go('dla', 'task.assign', { taskId: 'K109' }, { people: ['dev8', 'dev12'], ownerId: 'dev8', pd: 6, reason: '试' });
  const [owner, other] = [await b.notices('dev8'), await b.notices('dev12')];
  assert.deepEqual([owner.length, other.length], [1, 1]);
  assert.match(owner[0], /^新任务：统一消息能力 · iOS 消息撤回开发，3 月 \d+/);
  assert.match(other[0], /^参与任务：统一消息能力 · iOS 消息撤回开发，进度由开发 8 更新$/);
});

test('H-25 H-26 加人带高等级角色要找管理员给，说得出是谁；改人的回执只写真改了的几项', async (t) => {
  const b = await board(t), same = { name: '开发 13', groupId: 'gcl' };
  await b.no(/需 5 级权限（管理员）.*名单里有管理员甲/, 'dla', 'person.add', {}, { ...same, roles: ['开发经理'] }, 403);
  await b.no(/由客户端组的组长办理（开发组长甲）/, 'tl', 'person.add', {}, { ...same, roles: ['开发'] }, 403);
  await b.go('dla', 'person.add', {}, { ...same, roles: ['开发'] });
  const edit = async (set: object) => {
    const { receipt } = await b.s.done('person.edit', b.fill('adm', 'person.edit', { personId: 'dev6' }, set), 'adm');
    await b.refresh();
    return receipt.changes;
  };
  assert.deepEqual(await edit({ empNo: 'V777' }), ['工号：未填写 → V777']);
  assert.deepEqual(await edit({ roles: ['开发', '开发组长'] }), ['角色：开发 → 开发、开发组长', '权限等级：2 级 → 4 级']);
  assert.deepEqual(await edit({ empNo: 'V778', roles: ['开发'] }), ['工号：V777 → V778', '角色：开发、开发组长 → 开发', '权限等级：4 级 → 2 级']);
});

test('P-02 P-05 X-02 回执写清人力少多少：请假写每天少几成，按人数的组写几人到几人、约缺几人，改休息日写哪个目标换到哪一班', async (t) => {
  const b = await board(t);
  const leave = await b.go('dla', 'leave.add', { personId: 'dev6' }, { from: '2027-04-08', to: '2027-04-09' });
  assert.ok(leave.changes.includes('客户端组在此期间每天减少 100% 的单人投入'), leave.changes.join('\n'));
  const holiday = await b.go('dma', 'calendar.set', { date: '2027-03-10' }, { work: false, reason: '停电' });
  await b.go('dma', 'calendar.set', { date: '2027-03-20' }, { work: true, name: '补班' });
  await b.go('dma', 'calendar.unset', { date: '2027-03-20' });
  const { rows } = (await b.s.call(`/audit?type=${encodeURIComponent('日历')}`, 'dma')).body;
  assert.deepEqual(rows.map((row: { changes: unknown }) => row.changes), [
    [{ name: '工作日历：3 月 20 日（周六）', label: '日期类型', before: '工作日（补班）', after: '休息日' }],
    [{ name: '工作日历：3 月 20 日（周六）', label: '日期类型', before: '休息日', after: '工作日（补班）' }],
    [{ name: '工作日历：3 月 10 日（周三）', label: '日期类型', before: '工作日', after: '休息日' }],
  ]);
  assert.ok(holiday.changes.some((line) => /^弱网重连优化 · .+：预计 8\.6 → 8\.7/.test(line)), holiday.changes.join('\n'));
  const other = await b.go('dma', 'other.add', {}, { name: '救火', groupId: 'gin', count: 3, people: [], from: '2027-03-15', to: '2027-03-17', ratio: 100, reason: '赶' });
  assert.ok(other.changes.includes('接入组：3 月 15～17 日每天投入 1 人 → 4 人，约缺 1 人'), other.changes.join('\n'));
  for (const { changes } of [leave, holiday, other]) assert.doesNotMatch(changes.join('\n'), /[-−]\d/, '不写负数');
});

test('X-01 组缺人时，结论先写哪天约缺几人，再写待办', async (t) => {
  const b = await board(t), { groups } = b.see('tm', (q) => q.teams({}));
  assert.match(groups.find(({ id }: { id: string }) => id === 'gta').line, /^3 月 16 日人力不足，约缺 0\.5 人，.*待分配/);
});

test('H-76 在首页换人以后，那张卡片没了，回执还留在页面上，点关闭才走', async (t) => {
  const pages = await startPages(t), { U, client, act } = pages;
  const shell = shellOf(pages);
  await pages.as('dla');
  const look = () => { pages.go('#/home'); return shell(); };
  assert.match(look().text, /开发 3 在 3 月 4～9 日已排 120%/);
  const task = { taskId: 'K105', fromId: 'dev3' }, done = await client.commit('task.swap', { ...act.form('task.swap', task).vals, ...task });
  assert.ok(done.ok);
  U.receipt(done.receipt);
  for (let turn = 0; turn < 2; turn++) {
    const { text } = look();
    assert.doesNotMatch(text, /开发 3 在 3 月 4～9 日已排 120%/);
    assert.match(text, /已换人：.+开发 3 → /);
  }
  const [close] = look().all('button', (one) => one.props['aria-label'] === '关闭回执');
  (close.props.onClick as () => void)();
  assert.doesNotMatch(look().text, /已换人/);
});
