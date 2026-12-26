import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmOf } from '../src/plan/act-base.ts';
import '../src/plan/act.ts';
import { calc } from '../src/plan/calc.ts';
import { within } from '../src/plan/ctx.ts';
import { sayer } from '../src/plan/say.ts';
import { calendar, startServer, type TestServer } from './support/server.ts';

const ticks = async (s: TestServer) => (await s.store.listEntries())
  .filter(({ payload }) => payload.type === 'day.tick')
  .map(({ target }) => target.id);
/** 过到这一天，漏掉的几天也补完。 */
const pass = async (s: TestServer, day: string) => {
  s.setDay(day);
  await s.app.today();
  await s.app.filled();
};
const texts = async (s: TestServer, who: string): Promise<string[]> => (await s.call('/notices', who)).body.notices.map(
  (one: any) => one.text
);

test('X-06 D-93 A06 换日只做一次：同时来几个请求、重启、定时器再叫，都不重复', async (t) => {
  const s = await startServer(t);
  assert.deepEqual(await ticks(s), [], '起点那天不用做');
  s.setDay('2027-03-05');
  await Promise.all([
    s.state('dma'),
    s.state('pm1'),
    s.app.today(),
    s.act('demand.edit', { demandId: 'D11', name: '多语言适配', desc: '换日的时候存' }, 'pm1', 1)
  ]);
  assert.deepEqual(await ticks(s), ['2027-03-05']);
  const told = await texts(s, 'dla');
  await s.restart();
  await s.app.today();
  assert.deepEqual(await ticks(s), ['2027-03-05']);
  assert.deepEqual(await texts(s, 'dla'), told);
});

test('X-06 L5 停了几天再起来：先能打开，再把中间每天的冻结补上，网页自己跟上；提醒只发今天的一份', async (t) => {
  const s = await startServer(t);
  await s.stop();
  s.setDay('2027-03-10');
  await s.start();
  const first = await s.state('dla');
  assert.deepEqual([Object.keys(first.past), first.filling], [['2027-03-09'], { from: '2027-03-04', to: '2027-03-08' }], '不等补完就能看');
  await s.app.filled();
  assert.deepEqual(await ticks(s), ['2027-03-10']);
  const next = (await s.call(`/state?since=${first.version}`, 'dla')).body;
  assert.deepEqual([Object.keys(next.past).length, next.filling], [6, undefined]);
  assert.equal((await s.call('/audit', 'dla')).body.total, 0, '补冻结不算谁改了什么');
  const frozen = await s.store.listFrozen('2027-01-01');
  assert.deepEqual(frozen.map(({ date }) => date), ['2027-03-04', '2027-03-05', '2027-03-06', '2027-03-07', '2027-03-08', '2027-03-09']);
  for (const who of ['dla', 'dev1', 't1', 'dma']) {
    const today = (await s.call('/notices', who)).body.notices.filter((one: any) => one.on > '2027-03-04');
    assert.equal(new Set(today.map((one: any) => one.text)).size, today.length, `${who} 收到重样的`);
    assert.ok(today.every((one: any) => one.on === '2027-03-10'));
  }
});

test('A-04 T-03 H-07 冻结的过去不变：改名单、改投入、加请假，已经过了的日子还是当天的数', async (t) => {
  const s = await startServer(t);
  await s.done('leave.add', { personId: 'dev1', from: '2027-03-04', to: '2027-03-04', why: '看牙' }, 'dla');
  const { state } = await s.state('dma');
  const ending: any = Object.values<any>(state.tasks).find(
    (one) => one.phase === '开发' && one.startedOn && !one.doneOn && one.ownerId && one.ownerId !== 'dev1'
  );
  await s.done('task.finish', { taskId: ending.id, on: '2027-03-04' }, 'dma');
  s.setDay('2027-03-05');
  const { past } = await s.state('dma');
  const that = past['2027-03-04'];
  assert.equal(that.v, 2);
  assert.equal(that.people.dev1.leave, '请假');
  assert.ok(!JSON.stringify(past).includes('看牙'), '冻结的人人都看得到，不写原因');
  assert.ok(that.people[ending.ownerId].items.some(([id]: [string, number]) => id === ending.id), '当天做完的，当天照样占着人');
  const busy = Object.keys(that.people).find((id) => that.people[id].used > 0 && id !== 'dev1')!;
  assert.ok(that.people[busy].items.length);
  await s.done('person.edit', { personId: busy, groupId: null, roles: ['开发'], max: 50, active: true }, 'adm');
  await s.done('leave.add', { personId: busy, from: '2027-03-04', to: '2027-03-08', why: '补登', reason: '当天忘了登记' }, 'dla');
  await pass(s, '2027-03-08');
  const after = await s.state('dma');
  assert.deepEqual(after.past['2027-03-04'], that);
  await s.restart();
  assert.deepEqual((await s.state('dma')).past['2027-03-04'], that);
  assert.deepEqual(Object.keys(after.past), ['2027-03-04', '2027-03-05', '2027-03-06', '2027-03-07']);
});

test('A-04 A-13 H-15 看过去某一天：是那天收工时的样子，只能看不能改；未来的不给看', async (t) => {
  const s = await startServer(t);
  await s.done('demand.edit', { demandId: 'D11', name: '多语言适配', desc: '四号写的' }, 'pm1');
  s.setDay('2027-03-05');
  await s.done('demand.edit', { demandId: 'D11', name: '多语言适配', desc: '五号写的' }, 'pm1');
  const back = await s.call('/state?asOf=2027-03-04', 'pm1');
  assert.deepEqual([back.body.today, back.body.state.today, back.body.state.demands.D11.desc], ['2027-03-04', '2027-03-04', '四号写的']);
  assert.equal((await s.call('/state', 'pm1')).body.state.demands.D11.desc, '五号写的');
  assert.equal(
    (await s.call('/logs?kind=demand&id=D11&asOf=2027-03-04', 'pm1')).body.logs.filter((one: any) => one.on === '2027-03-05').length, 0
  );
  assert.equal((await s.call('/audit?asOf=2027-03-04', 'pm1')).body.total, 1);
  const write = await s.call('/act/demand.edit?asOf=2027-03-04', 'pm1', { baseVersion: 1, payload: { demandId: 'D11', name: 'x' } });
  assert.deepEqual([write.status, write.body.error.message], [422, '正在查看过去的数据，只能查看，不能修改']);
  assert.equal((await s.call('/state?asOf=2027-03-06', 'pm1')).status, 422);
  assert.equal((await s.call('/state?asOf=3-4', 'pm1')).status, 400);
});

test('X-06 每天的事出错：照常能看能写，过一会儿再试', async (t) => {
  const s = await startServer(t);
  const commit = s.store.commit.bind(s.store);
  t.mock.method(s.store, 'commit', async (write: Parameters<typeof commit>[0]) => {
    if (write.frozen?.length) throw new Error('磁盘满了');
    return commit(write);
  });
  s.setDay('2027-03-05');
  assert.equal((await s.state('pm1')).today, '2027-03-05');
  await s.done('demand.edit', { demandId: 'D11', name: '多语言适配', desc: '照样能存' }, 'pm1');
  await s.done('person.edit', { personId: 'dev1', max: 40 }, 'adm');
  assert.equal(s.records.filter(({ event }) => event === 'daily-error').length, 1);
  await s.restart();
  await s.app.today();
  assert.equal((await s.state('pm1')).past['2027-03-04'].people.dev1.cap, 100, '五号改的不混进四号那天');
  assert.deepEqual(await ticks(s), ['2027-03-05']);
});

test('C-25 日历快到头：90 天以内提醒 4 级以上一次，同一个最后一天不再提醒', async (t) => {
  const s = await startServer(t, {
    data: 'empty',
    today: '2027-10-01',
    prepare: (state) => {
      for (const [id, name, role] of [['a', '管理员甲', '管理员'], ['b', '开发经理甲', '开发经理'], ['c', '开发 1', '开发']] as const) {
        state.people[id] = { id, name, roles: [role], groupId: null, max: 100, leaves: [], active: true };
      }
    }
  });
  const { state } = await s.state('a');
  const last: string = state.calendar.range.to;
  const before = (days: number) => new Date(Date.parse(last) - days * 86400000).toISOString().slice(0, 10);
  s.setDay(before(90));
  await s.state('a');
  assert.deepEqual(await texts(s, 'a'), []);
  s.setDay(before(89));
  await s.state('a');
  const own = { a: await texts(s, 'a'), b: await texts(s, 'b'), c: await texts(s, 'c') };
  assert.match(own.a[0], /还剩 89 天。请运维更换日历文件/);
  assert.match(own.b[0], /还剩 89 天。.*请准备下一年的班次安排/);
  assert.deepEqual(own.c, []);
  assert.deepEqual((await s.store.listNotifications('a')).map(({ kind }) => kind), ['calendar-ending']);
  s.setDay(before(88));
  await s.state('a');
  assert.equal((await texts(s, 'a')).length, 1);
});

test('A-05 X-03 X-10 更正过去的事：只重算选的那一天、只换碰到的人和组，留痕，重启后不变', async (t) => {
  const s = await startServer(t);
  const { state } = await s.state('adm');
  const task: any = Object.values<any>(state.tasks).find((one) => one.startedOn && !one.doneOn && one.people.length === 1);
  const personId: string = task.people[0];
  const other = Object.keys(state.people).find(
    (id) => id !== personId && state.people[id].roles.includes('开发') && state.people[id].groupId
  )!;
  await pass(s, '2027-03-09');
  const { past } = await s.state('adm');
  assert.ok(past['2027-03-05'].people[personId].items.some(([id]: [string, number]) => id === task.id));
  // 冻结以后别人的上限改了，更正这一条任务时不能混进那天
  await s.done('person.edit', { personId: other, groupId: state.people[other].groupId, roles: ['开发'], max: 50, active: true }, 'adm');
  const fix = { kind: 'task', id: task.id, fields: { startedOn: '2027-03-08' }, refreeze: '2027-03-05', reason: '那天还没开工' };
  assert.equal((await s.act('past.fix', fix, 'dma')).status, 403, '要 5 级');
  const seen = await s.act('past.fix', fix, 'adm', undefined, true);
  assert.equal(seen.status, 200, JSON.stringify(seen.body));
  assert.deepEqual((await s.state('adm')).past, past, '预览不重算');
  const done = await s.done('past.fix', fix, 'adm');
  const after = (await s.state('adm')).past;
  assert.deepEqual(done.past['2027-03-05'], after['2027-03-05'], '网页当场拿到重算的那一天');
  assert.ok(!after['2027-03-05'].people[personId].items.some(([id]: [string, number]) => id === task.id));
  for (const date of Object.keys(past)) {
    const change = Object.keys(past[date].people).filter(
      (id) => JSON.stringify(past[date].people[id]) !== JSON.stringify(after[date].people[id])
    );
    assert.deepEqual(change, date === '2027-03-05' ? [personId] : [], date);
  }
  await s.restart();
  assert.deepEqual((await s.state('adm')).past, after);
  assert.match((await s.call('/audit', 'adm')).body.rows[0].reason, /那天还没开工/);
  const none = await s.act('past.fix', { ...fix, fields: { startedOn: '2027-03-04' }, refreeze: '2027-02-26' }, 'adm');
  assert.deepEqual([none.status, none.body.error.message], [422, '这一天没有人力记录，请另选一天']);
});

test('A-05 X-10 更正以当时的人力记录为底：以后改的上限、换的组不混进去，被换掉的原数留痕，更正回来逐字相同', async (t) => {
  const s = await startServer(t);
  const { state } = await s.state('adm');
  const running: any[] = Object.values<any>(state.tasks).filter((one) => one.startedOn && !one.doneOn && one.people.length);
  // 同时做着几件事的人，更正其中一件
  const task = running.find((one) => one.people.length === 1 && running.filter(({ people }) => people.includes(one.people[0])).length > 1);
  const personId: string = task.people[0], groupId: string = state.people[personId].groupId;
  const mate = Object.keys(state.people).find(
    (id) => id !== personId && state.people[id].groupId === groupId && state.people[id].max === 100
  )!;
  await s.done('leave.add', { personId: mate, from: '2027-03-08', to: '2027-03-09', why: '去医院' }, 'adm');
  await pass(s, '2027-03-10');
  const day = '2027-03-04';
  const was = (await s.state('adm')).past[day];
  // 冻结以后：本人和同事的上限改了，同事换了组
  const other = Object.keys(state.groups).find((id) => id !== groupId && state.groups[id].kind === state.groups[groupId].kind)!;
  await s.done('person.edit', { personId, max: 50 }, 'adm');
  await s.done('person.edit', { personId: mate, max: 50, groupId: other }, 'adm');
  const fix = async (payload: Record<string, unknown>) =>
    (await s.done('past.fix', { refreeze: day, reason: '记错了', ...payload }, 'adm')).past[day];

  const moved = await fix({ kind: 'task', id: task.id, fields: { startedOn: '2027-03-05' } });
  const mine = was.people[personId], items = mine.items.filter(([id]: [string]) => id !== task.id);
  const less = mine.used - items.reduce((sum: number, [, ratio]: [string, number]) => sum + ratio, 0);
  assert.ok(less > 0);
  assert.deepEqual(moved, {
    ...was,
    people: { ...was.people, [personId]: { ...mine, used: mine.used - less, items } },
    groups: { ...was.groups, [task.groupId]: { ...was.groups[task.groupId], used: was.groups[task.groupId].used - less } },
  });
  const [row] = (await s.call('/audit', 'adm')).body.rows;
  const said = `已排 ${mine.used}%、可用 ${mine.cap}% → 已排 ${mine.used - less}%、可用 ${mine.cap}%`;
  assert.ok(row.effect.some((line: string) => line.includes(said)), row.effect.join('；'));
  const act = (await s.store.listEntries()).at(-1)!.payload as any;
  assert.deepEqual(act.replaced[day].people, { [personId]: mine });
  assert.equal(JSON.stringify(await fix({ kind: 'task', id: task.id, fields: { startedOn: task.startedOn } })), JSON.stringify(was));

  const { id } = (await s.state('adm')).state.people[mate].leaves.at(-1);
  const leave = { kind: 'leave', id, personId: mate };
  const away = await fix({ ...leave, fields: { from: day } });
  assert.deepEqual([away.people[mate].leave, away.people[mate].cap], ['请假', 0]);
  assert.equal(away.groups[groupId].cap, was.groups[groupId].cap - 100, '当时在哪个组、能投入多少，就减哪里、减多少');
  assert.deepEqual(away.groups[other], was.groups[other]);
  assert.equal(JSON.stringify(await fix({ ...leave, fields: { from: '2027-03-08' } })), JSON.stringify(was));
  await s.restart();
  assert.equal(JSON.stringify((await s.state('adm')).past[day]), JSON.stringify(was));
});

test('A-05 X-10 那天本来在请假：更正成没请，能投入多少按当时的上限算；更正回来逐字相同', async (t) => {
  const s = await startServer(t);
  const { state } = await s.state('adm');
  const personId = 'dev5', { groupId } = state.people[personId];
  await s.done('leave.add', { personId, from: '2027-03-04', to: '2027-03-08', why: '去医院' }, 'adm');
  await pass(s, '2027-03-10');
  const day = '2027-03-04', now = await s.state('adm'), was = now.past[day];
  assert.equal(was.people[personId].cap, 0);
  await s.done('person.edit', { personId, max: 50 }, 'adm');
  const { id } = now.state.people[personId].leaves.at(-1);
  const from = async (on: string) => (await s.done('past.fix', {
    kind: 'leave', id, personId, fields: { from: on }, refreeze: day, reason: '记错了'
  }, 'adm')).past[day];
  const back = await from('2027-03-05');
  assert.deepEqual([back.people[personId].cap, back.people[personId].leave], [state.people[personId].max, '']);
  assert.equal(back.groups[groupId].cap, was.groups[groupId].cap + state.people[personId].max);
  assert.equal(JSON.stringify(await from(day)), JSON.stringify(was));
});

test('V-05 V-06 X-07 该开始没开始、超期没完成：到那天提醒负责人；隔几天再打开也只提醒一次', async (t) => {
  const s = await startServer(t);
  const got = async (who: string, words: string) => (await s.call('/notices', who))
    .body.notices.filter((one: any) => one.text.includes(words))
    .map((one: any) => one.on);
  for (const day of ['2027-03-05', '2027-03-08', '2027-03-09', '2027-03-10', '2027-03-11']) {
    s.setDay(day);
    await s.state('adm');
  }
  assert.deepEqual(await got('dev6', '今日应开始：登录安全升级'), ['2027-03-05']);
  assert.deepEqual(await got('dev13', '今日应开始：表盘消息'), ['2027-03-09']);
  assert.deepEqual(await got('t1', '任务已到期：消息搜索'), ['2027-03-08']);
  assert.deepEqual(await got('dev2', '任务已到期：离线消息补拉'), ['2027-03-10']);
  assert.deepEqual(await got('dla', '任务已到期'), [], '只提醒负责人');
  // 插件按种类分渠道，每天自动发的也要分得开
  const kinds = new Map(
    (await Promise.all(['dev6', 't1', 'dma', 'tm'].map((id) => s.store.listNotifications(id))))
      .flat()
      .filter(({ at }) => at > '2027-03-05')
      .map(({ kind, title }) => [kind, title])
  );
  assert.deepEqual(
    [...kinds.keys()].filter((kind) => kind !== 'demo').sort(),
    ['late-start', 'overdue', 'train-day'],
    JSON.stringify([...kinds])
  );
});

test('C-15 C-21 C-26 换一份日历文件：来源写得清；年度确认过的仍算确认，说得出哪几处变了；回看确认以前是没确认', async (t) => {
  const s = await startServer(t, { options: { calendar: { ...calendar, source: '运维配的日历文件' } } });
  s.setDay('2027-03-05');
  assert.equal((await s.state('dm')).state.calendar.source, '运维配的日历文件');
  await s.done('train.confirm', { trainId: 'am', year: '2027', part: 'dates' }, 'dm');
  await s.done('train.confirm', { trainId: 'am', year: '2027', part: 'tests' }, 'tm');
  const confirmed = async (path = '/state') => {
    const { state } = (await s.call(path, 'dm')).body;
    return within({ state, me: null }, () => {
      const c = calc(state);
      return (['dates', 'tests'] as const).map((part) => {
        const { done, changed } = confirmOf(c, sayer(c), 'am', '2027', part);
        return [done, changed.length];
      });
    });
  };
  assert.deepEqual(await confirmed(), [[true, 0], [true, 0]]);
  const more = { name: '另加的假', from: '2027-05-06', to: '2027-05-07' };
  await s.restart({ calendar: { ...calendar, source: '新的日历文件', holidays: [...calendar.holidays, more] } });
  assert.equal((await s.state('dm')).state.calendar.source, '新的日历文件');
  assert.ok((await confirmed()).every(([done]) => done), '换了文件不要求重新确认');
  assert.deepEqual(await confirmed('/state?asOf=2027-03-04'), [[false, 0], [false, 0]]);
});
