// L7 大数据：十列火车。两份数据：平时（500 条需求、近 3000 条任务）和一年以后（2000 条、一万多条）。
// 平时跑测试只跑轻的：平时那份，算一遍、打开最慢的三页、保存两次，门槛是底线的 3 倍，稍超的再量一次。只为抓住“又慢回十倍”。
// ACCEPT_PERF=1：两份都跑，每一页、两万条操作启动、整份导出再导入都量，照底线卡。整台机器只留它一个再跑。
// ACCEPT_SIZE=平时 或 一年 只跑一份，ACCEPT_PART=服务 或 网页 只跑一半。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { calc } from '../src/plan/calc.ts';
import { applyChanges } from '../src/plan/changes.ts';
import { within } from '../src/plan/ctx.ts';
import { q } from '../src/plan/registry.ts';
import '../src/plan/act.ts';
import { freeze } from '../src/server/daily.ts';
import { list, office, shiftsOf, train, type Json } from './support/accept.ts';

const TODAY = '2027-07-01', STRICT = process.env.ACCEPT_PERF === '1', PART = process.env.ACCEPT_PART;
const add = (day: string, days: number) => new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);
const cap = (day: string) => day < TODAY ? day : TODAY;
const mb = (bytes: number) => `${Math.round(bytes / 1048576 * 10) / 10} MB`;

/** 往现成的数据里灌：人、组、需求、任务。日子铺满一年，今天以前的都发布了。 */
function grow(SIZE: number, state: Json, trains: string[], shifts: Record<string, Json[]>, relOf: (id: string) => string): void {
  const proto = structuredClone(list(state.people).find((one: any) => one.name === '开发 3')) as Json, teams: Record<string, string[][]> = { 开发: [], 测试: [] }, any = Object.keys(state.people)[1];
  for (let g = 0; g < 16; g += 1) {
    const kind = g < 10 ? '开发' : '测试', id = `gx${g}`, members = Array.from({ length: 11 }, (_, index) => `px${g}-${index}`);
    state.groups[id] = { id, name: `${kind}组 ${g}`, kind, mode: '名单', headcount: 0, leadId: members[0] };
    for (const [index, person] of members.entries()) state.people[person] = { ...proto, id: person, name: `成员 ${g}-${index}`, empNo: `X${g}${index}`, roles: [index ? kind : `${kind}组长`], groupId: id, leaves: index % 4 ? [] : [{ id: `lv${person}`, from: '2027-07-12', to: '2027-07-13', why: '年假' }] };
    teams[kind].push(members);
  }
  let n = 0;
  for (let i = 0; i < SIZE; i += 1) {
    const d = `Dx${i}`, c = `Cx${i}`, month = Math.floor(i / SIZE * 12), on = `2026-12-28`, name = `需求 ${i}`, two = [trains[i % 10], trains[(i * 7 + 3) % 10]].filter((id, index, all) => all.indexOf(id) === index), goals: string[] = [];
    state.demands[d] = { id: d, name, desc: '一段说明，写清背景和范围。'.repeat(4), kind: '需求', rr: `RR-X${i}`, by: any, on, noTrain: false, dueOn: null, scopeTBD: false };
    state.order.push(d);
    state.contents[c] = { id: c, demandId: d, name, by: any, on, needTest: true };
    for (const trainId of two) {
      const shift = shifts[trainId][month], release = relOf(shift.id), id = `Tx${n += 1}`, done = release < TODAY, step = { shiftId: shift.id, release, on, by: any, reason: '' };
      goals.push(id);
      if (done) shift.released ??= { on: release, by: any, reason: '', planned: release };
      state.targets[id] = { id, contentId: c, trainId, expect: { shiftId: shift.id, date: null, on, by: any }, expects: [], plan: month < 11 ? shift.id : null, firstPlan: month < 11 ? step : null, plans: month < 11 ? [step] : [], agreedOn: month < 11 ? on : null,
        merged: done ? { on: release, by: any } : null, board: done ? { shiftId: shift.id, on: release, by: any } : null, misses: [], released: done ? { shiftId: shift.id, on: release } : null, withdrawn: null, hint: null };
    }
    const devs: string[] = [], begin = add('2027-01-04', month * 29 + i % 9);
    const work = (phase: '开发' | '测试', k: number, serves: string[], start: string, after: string[]) => {
      const id = `Kx${n += 1}`, team = teams[phase][(i + k) % teams[phase].length], who = team[1 + (i * 3 + k) % 10], end = add(start, 3), state1 = end < TODAY ? '已完成' : start <= TODAY ? '进行中' : month < 10 ? '等开始' : '等分配', manned = state1 !== '等分配', groupId = `gx${phase === '开发' ? (i + k) % 10 : 10 + (i + k) % 6}`;
      state.tasks[id] = { id, demandId: d, phase, name: `${name} ${phase} ${k}`, groupId, people: manned ? [who] : [], count: manned ? 1 : 0, ratio: 50, ownerId: manned ? who : null, pd: 2, left: state1 === '已完成' ? 0 : 2, leftFrom: cap(start), startOn: manned ? start : null, startedOn: ['已完成', '进行中'].includes(state1) ? start : null, doneOn: state1 === '已完成' ? end : null,
        state: state1, after, serves, componentId: null, versionId: null, scope: '', needBy: null, refPd: null, reply: manned ? { how: '接', readyOn: end, reason: '', on, by: team[0] } : null, asks: [], sentOn: on, srNo: null, arNos: [], plan: manned ? { start, end } : null, firstPlan: manned ? { start, end } : null, plans: [],
        segs: ['已完成', '进行中'].includes(state1) ? [{ from: start, to: state1 === '已完成' ? end : null, people: [who], count: 1, ratio: 50, groupId }] : [], suggest: null, fixOf: null, reason: '', by: any, on };
      return id;
    };
    devs.push(work('开发', 0, goals, begin, []));
    goals.forEach((goal, index) => { const own = work('开发', index + 1, [goal], add(begin, 1), []); devs.push(own); work('测试', index, [goal], add(begin, 6), [devs[0], own]); });
    if (i % 4 === 0) work('开发', 9, [goals[0]], add(begin, 2), []);
    if (i % 4 === 1) work('测试', 9, [goals[0]], add(begin, 10), [devs[0]]);
  }
}

for (const [size, SMALL] of [['平时', true], ['一年', false]] as const) test(`L7 大数据：${size}那份都在门槛以内`, { skip: !existsSync('src/plan/calc.ts') ? '太重，只在开发目录跑' : !SMALL && !STRICT ? '太重，设 ACCEPT_PERF=1 才跑' : ![undefined, size].includes(process.env.ACCEPT_SIZE as never), timeout: 600_000 }, async (t) => {
  const b = await office(t, { today: '2026-12-28' }), trains: string[] = [];
  const note = (what: string, value: string) => console.log(`${what}：${value}`);
  const slow: string[] = [];
  /** 量一项。底线两个数：平时、一年以后。超了先记着，最后一起报。 */
  const keep = async (what: string, small: number, big: number, run: () => unknown): Promise<void> => {
    const line = SMALL ? small : big, most = STRICT ? line : line * 3;
    let [ms] = await time(run);
    if (ms > most && ms < most * 3 && !STRICT) ms = Math.min(ms, (await time(run))[0]);
    console.log(`${what}：${ms} ms（底线 ${line}）`);
    if (ms > most) slow.push(`${what}：${ms} ms，门槛 ${most}`);
  };
  const time = async <T>(work: () => Promise<T> | T): Promise<[number, T]> => { const at = performance.now(), got = await work(); return [Math.round(performance.now() - at), got]; };
  const many = async (times: number, work: (index: number) => Promise<unknown>): Promise<string> => { const all: number[] = []; for (let i = 0; i < times; i += 1) all.push((await time(() => work(i)))[0]); all.sort((x, y) => x - y); return `中位 ${all[times >> 1]} ms，最慢 ${all.at(-1)} ms（${times} 次）`; };
  const memory = () => { const row = execFileSync('tasklist', ['/fi', `PID eq ${b.s.pid}`, '/fo', 'csv', '/nh'], { encoding: 'utf8' }); return mb(Number(/"([\d,.]+) K"/.exec(row)![1].replace(/\D/g, '')) * 1024); };
  for (let i = 0; i < 10; i += 1) trains.push(await train(b, `火车 ${i}`, `2027-01-${String([4, 5, 6, 7, 8, 11, 12, 13, 14, 15][i]).padStart(2, '0')}`, { count: 12 }));
  const shifts = Object.fromEntries(trains.map((id) => [id, shiftsOf(b, id)])), { c } = b;
  await b.stop();

  // 直接写库：起点换成大的，后面接两万条“改剩余”的操作和通知
  const db = new DatabaseSync(b.db), HISTORY = Number(process.env.ACCEPT_HISTORY ?? (STRICT ? 20000 : 200));
  const base = db.prepare("SELECT seq, payload FROM entries WHERE kind = 'base'").get() as Json, state = structuredClone(b.state) as Json;
  for (const id of trains) for (const one of shifts[id]) state.shifts[one.id] = structuredClone(one);
  grow(SMALL ? 500 : 2000, state, trains, Object.fromEntries(trains.map((id) => [id, shifts[id].map((one) => state.shifts[one.id])])), (id) => c.shift[id].release);
  if (process.env.ACCEPT_DUMP) writeFileSync(process.env.ACCEPT_DUMP, JSON.stringify({ ...state, today: TODAY }));
  delete state.today; state.calendar = { edits: {} };
  db.exec("DELETE FROM entries WHERE kind = 'act'; DELETE FROM notifications; DELETE FROM frozen;");
  db.prepare('UPDATE entries SET payload = ? WHERE seq = ?').run(JSON.stringify({ state, logs: [] }), base.seq);
  const tasks = Object.keys(state.tasks), columns = 'at, by_id, by_name, roles, level, client, kind, target_type, target_id, base_version, payload, reason';
  const put = db.prepare(`INSERT INTO entries (${columns}) VALUES (?, 'px1-1', '成员 1-1', '["开发"]', 2, 'web', 'act', 'task', ?, 0, ?, NULL)`), told = db.prepare("INSERT INTO notifications (at, to_id, kind, title, body, link, read_at, data) VALUES (?, ?, 'task.left', '已更新进展', '正文', '/', ?, NULL)");
  db.exec('BEGIN');
  for (let i = 0; i < HISTORY; i += 1) {
    const id = tasks[i * 13 % tasks.length], day = add('2026-12-29', Math.floor(i / HISTORY * 183)), at = `${day}T10:00:00+08:00`;
    put.run(at, id, JSON.stringify({ type: 'task.left', title: '已更新进展', lines: ['还剩 2 天'], changes: [{ key: `tasks/${id}`, field: 'reason', before: i ? `第 ${i - 1} 次` : '', after: i === HISTORY - 1 ? '' : `第 ${i} 次` }], logs: [{ on: day, by: 'px1-1', type: 'task.left', kind: 'task', objId: id, demandId: state.tasks[id].demandId, text: '更新进展，还剩 2 天', reason: '', from: '看板' }] }));
    told.run(at, `px${i % 16}-${i % 11}`, i % 3 ? at : null);
  }
  // 平时每天都冻结过，只差最近几天。ACCEPT_GAP=184 是半年没人开过
  const GAP = Number(process.env.ACCEPT_GAP ?? 3), row = JSON.stringify(freeze({ ...state, today: '2027-06-01', calendar: b.state.calendar } as never, '2027-06-01'));
  const kept = db.prepare('INSERT INTO frozen (date, data, data_version, frozen_at) VALUES (?, ?, 1, ?)');
  for (let day = '2026-12-28'; day < add('2027-06-30', -GAP); day = add(day, 1)) kept.run(day, row, `${day}T23:59:59+08:00`);
  db.exec('COMMIT');
  db.close();
  note('数据', `${Object.keys(state.people).length} 人，${trains.length} 列火车 ${Object.keys(state.shifts).length} 班，${Object.keys(state.demands).length} 条需求，${Object.keys(state.targets).length} 个目标，${tasks.length} 条任务，${HISTORY} 条操作`);

  const admin = b.who('管理员');
  if (STRICT && PART !== '网页') {
    await b.setDay('2027-06-30');
    note(`${GAP} 天没人开过：起服务`, `${(await time(() => b.start()))[0]} ms`);
    note(`${GAP} 天没人开过：头两个请求`, `${(await time(() => b.call('/version')))[0]} + ${(await time(() => b.call('/state', admin)))[0]} ms`);
    await b.stop();
  }
  await b.setDay(TODAY);
  await b.start();
  if (STRICT) await keep('起服务（重放两万条）', 5000, 5000, async () => { await b.stop(); await b.start(); });
  const [open, whole] = await time(() => b.call('/state', admin));
  assert.equal(whole.status, 200, JSON.stringify(whole.body).slice(0, 300));
  note('当天第一次打开（全量，含当天的事）', `${open} ms，内容 ${mb(JSON.stringify(whole.body).length)}`);
  // 冻结在后台补，补完再量，不然量到的是两件事
  for (let i = 0; i < 600 && (await b.call('/state', admin)).body.filling; i += 1) await new Promise((done) => setTimeout(done, 200));
  let { state: mine, version } = (await b.call('/state', admin)).body as Json;
  const all = q as unknown as Record<string, (...args: unknown[]) => unknown>, ctx = (state: Json, me: unknown) => ({ state, me, past: whole.body.past, logs: [] }) as never;
  const doing = list(mine.tasks).filter((one: any) => one.state === '进行中') as Json[], free = list(mine.tasks).find((one: any) => one.state === '等分配') as Json;
  assert.ok(doing.length > 20 && free, `进行中的只有 ${doing.length} 条`);

  if (PART !== '网页') {
    const post = (type: string, payload: Json, preview = false) => b.call(`/act/${type}${preview ? '?preview=true' : ''}`, admin, { baseVersion: version, payload });
    const good = async (got: Promise<{ status: number; body: any }>) => { const { status, body } = await got; assert.equal(status, 200, JSON.stringify(body).slice(0, 400)); return body; };
    let turn = 0;
    if (STRICT) note('预览一次', await many(5, () => good(post('task.left', { taskId: doing[turn += 1].id, left: 3 }, true))));
    await keep('保存一次：改剩余', 400, 1500, () => good(post('task.left', { taskId: doing[turn += 1].id, left: 3, reason: '实测' })));
    await keep('保存一次：提需求', 400, 1500, () => good(post('demand.create', { name: `新的 ${turn += 1}` })));
    if (STRICT) await keep('保存一次：插队', 400, 1500, async () => { const { body } = await b.call('/state', admin), { order } = body.state; await good(b.call('/act/plan.order', admin, { baseVersion: body.version, payload: { order: [order.at(-1), ...order.slice(0, -1)], reason: '插队' } })); });
    const more = await good(b.call(`/state?since=${version}`, admin));
    assert.equal(more.changes.length > 0, true);
    mine = applyChanges(mine as never, more.changes); version = more.version;
    assert.equal(JSON.stringify((await good(b.call('/state', admin))).state), JSON.stringify(mine), '增量和全量一样');
    if (STRICT) {
      // 整份导出，原样再校验一遍：一条都不变
      let book: Buffer<ArrayBuffer> | undefined, seen: Json = {};
      await keep('整份导出', 5000, 20000, async () => { book = Buffer.from(await (await fetch(`${b.s.origin}/api/v2/export`, { headers: b.headers(admin) })).arrayBuffer()); });
      await keep('整份再导入：校验', 5000, 20000, async () => { seen = await good(b.call('/import/check?name=a.xlsx', admin, book, { 'Content-Type': 'application/octet-stream' })); });
      assert.deepEqual([seen.changed, seen.rows.length], [false, 0], JSON.stringify([seen.counts, seen.issues.slice(0, 5)]));
      note('文件', `${mb(book!.length)}`);
      note('没有变化时拉一次', await many(20, () => b.call(`/state?since=${version}`, admin)));
      note('五十个人同时重新打开', `${(await time(() => Promise.all(Array.from({ length: 50 }, () => b.call('/state', admin)))))[0]} ms`);
      note('改动记录第一页', `${(await time(() => b.call('/audit', admin)))[0]} ms`);
      note('看过去某一天', `${(await time(() => b.call('/state?asOf=2027-03-15', admin)))[0]} ms`);
      note('服务占的内存', memory());
    }
  }

  // 页面放在后面：算的时候这个进程腾不出手，服务会把空着的连接关掉
  if (PART !== '服务') {
    const boss = mine.people[mine.trains[trains[0]].managers[0]], one = doing[0], shift = mine.targets[one.serves[0]].plan;
    within(ctx(mine, boss), () => calc(mine));
    // calc 是用到才算，把每条任务、每个目标、每一班都取出来才是真的算了一遍
    await keep('算一遍（calc，全取出来）', 100, 300, () => { const fresh = { ...mine }; within(ctx(fresh, boss), () => {
      const c = calc(fresh as never), got = [...Object.keys(fresh.tasks).map((id) => c.task[id].end), ...Object.keys(fresh.targets).map((id) => c.target[id].forecast), ...Object.keys(fresh.shifts).map((id) => c.shift[id].release)];
      assert.ok(got.filter(Boolean).length > 1000);
    }); });
    // 每一页都从刚算好、还没打开过别的页开始量
    const open1 = (who: Json, page: string, ...args: unknown[]) => { const fresh = { ...mine }, at = ctx(fresh, who); within(at, () => calc(fresh as never)); return keep(`${who.roles[0]}打开 ${page}`, 300, 1000, () => within(at, () => all[page](...args))); };
    const pages: [string, ...unknown[]][] = [['home'], ['boss'], ['demands', {}], ['teams', { days: 30 }], ['trains', {}], ['coord', { mine: true }], ['analysis', {}], ['timeline'], ['matrix', {}], ['plan', {}], ['mine'], ['tests'], ['settings'], ['source'], ['notices'],
      ['demand', one.demandId], ['task', one.id], ['split', one.demandId], ['shift', shift], ['train', trains[0]], ['person', one.people[0], { days: 30 }], ['group', one.groupId, { days: 30 }], ['candidates', free.id, { pd: 2, count: 1, startOn: null }]];
    const slowest = ['boss', 'coord', 'tests'];
    for (const [page, ...args] of pages) if (STRICT || slowest.includes(page)) await open1(boss, page, ...args);
    if (STRICT) for (const role of ['管理员', '产品', 'SE', '开发组长', '测试组长', '测试经理', '开发', '测试']) { const who = list(mine.people as Json).findLast((k: any) => k.roles[0] === role) as Json; await open1(who, 'home'); await open1(who, 'mine'); }
  }
  assert.deepEqual(slow, []);
});
