// 横着的几条：并发、权限和隐私、故障。都从空库开始，走真的服务。
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { within } from '../src/plan/ctx.ts';
import { defs, q } from '../src/plan/registry.ts';
import '../src/plan/act.ts';
import { ADMIN, assign, byName, contentsOf, demand, list, office, openBoard, part, plan1, shiftsOf, startService, targetOf, train, type Json } from './support/accept.ts';

test('并发：两人同时改同一条，只成一个，另一个 409 写明谁改了什么；改不同的都成；连点两次只算一次', async (t) => {
  const b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-25', { managers: [b.id('开发经理甲'), b.id('开发经理乙')] }), [a1, a2] = shiftsOf(b, am);
  const one = await demand(b, '第一条', [[am, a1.id]]), two = await demand(b, '第二条', [[am, a1.id]]), goal = targetOf(b, one.id, am), other = targetOf(b, two.id, am);
  const at = b.version, set = (name: string, targetId: string, shiftId: string) => b.send(name, 'plan.set', { items: [{ targetId, shiftId }], reason: '定一下' }, at);
  const [x, y, z] = await Promise.all([set('开发经理甲', goal.id, a1.id), set('开发经理乙', goal.id, a2.id), set('开发经理乙', other.id, a2.id)]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]);
  assert.equal(z.status, 200, '改另一条的不受影响');
  const lost = x.status === 409 ? x : y, winner = x.status === 200 ? '开发经理甲' : '开发经理乙';
  assert.match(lost.body.error.message, new RegExp(winner));
  const [conflict] = lost.body.error.details.conflicts;
  assert.equal(conflict.byName, winner);
  assert.ok(conflict.lines.some((line: Json) => line.name.includes('第一条') && line.after && line.label), '说得出动了哪一条：' + JSON.stringify(conflict));
  assert.ok(!('changes' in conflict), '不带内部的键');
  await b.refresh();
  assert.equal(b.state.targets[goal.id].plans.length, 1);

  // 连点：同一份内容、同一个版本，前后脚到
  const twice = async (name: string, type: string, payload: Json, set: Json = {}) => { const full = b.fill(name, type, payload, set), got = await Promise.all([b.send(name, type, full), b.send(name, type, full)]); await b.refresh(); return got.map((k) => k.status); };
  const work = await part(b, one.id, '开发', '客户端组', 3);
  await twice('开发组长甲', 'task.assign', { taskId: work.id }, { people: [b.id('开发 1')], count: 1, ownerId: b.id('开发 1'), ratio: 100, startOn: b.today });
  await twice('开发 1', 'task.start', { taskId: work.id });
  assert.equal(b.state.tasks[work.id].segs.length, 1, '开工只记一次');
  const before = list(b.state.demands).length;
  await twice('产品甲', 'demand.create', {}, { name: '连点出来的', contents: [{ name: '', targets: [{ trainId: am, shiftId: a1.id, date: null }] }] });
  assert.equal(list(b.state.demands).length, before + 1, '连点两次提需求，只多一条');
  await b.same();
});

test('权限：每种操作让差一级的人去办，都拦住；批量里夹了没权限的整批不办', async (t) => {
  const b = await office(t);
  const A = await train(b, '火车 A', '2027-03-19'), C = await train(b, '火车 C', '2027-03-31', { cycle: { kind: '月底' } }, '开发经理丙');
  const [a1] = shiftsOf(b, A), [c1] = shiftsOf(b, C);
  const one = await demand(b, '甲的', [[A, a1.id], [C, c1.id]], {}, 'SE 1'), ga = targetOf(b, one.id, A), gc = targetOf(b, one.id, C);
  const work = await part(b, one.id, '开发', '云服务组', 3), up = await demand(b, '另一条', [], { rr: 'RR-9' }, 'SE 1');
  await assign(b, '开发组长乙', work.id, ['开发 10']);
  await b.go('SE 1', 'need.add', { downTargetIds: [ga.id] }, { upKind: 'rr', upId: 'RR-9', scope: '接口', cond: '接口可联调' });
  const [need] = list(b.state.needs);
  await b.go('开发组长乙', 'leave.add', {}, { personId: b.id('开发 11'), from: '2027-03-08', to: '2027-03-08', why: '私事' });
  await b.go('开发组长乙', 'other.add', {}, { name: '值班', personId: b.id('开发 11'), ratio: 20 });
  const span = { from: '2027-03-08', to: '2027-03-12', ratio: 50 };
  await b.go('管理员', 'temp.set', {}, { rows: [{ personId: b.id('开发 11') }], groupId: byName(b.state.groups, '客户端组').id, ...span, reason: '支援' });
  await b.go('管理员', 'loan.add', {}, { fromId: byName(b.state.groups, '云服务组').id, groupId: byName(b.state.groups, '客户端组').id, ...span, count: 1, reason: '支援' });
  await b.go('管理员', 'hand.add', { taskIds: [work.id] }, { toId: byName(b.state.groups, '客户端组').id });
  const joined = await b.call('/join', 'V777', { name: '新人', roles: ['开发经理'], groupId: null });
  assert.equal(joined.status, 200);
  await b.refresh();
  // 每一级找一个和这些对象都不沾边的人
  await b.go('管理员', 'person.add', {}, { name: '旁人 0', roles: [], groupId: null });
  await b.go('SE 1', 'comp.add', {}, { name: '部件甲' });
  await b.go('开发经理甲', 'version.map', { shiftId: a1.id }, { rows: [{ componentId: list(b.state.components)[0].id, versionId: null, no: '1.0.1', lead: null }] });
  const stranger = ['V778', '产品甲', '开发 1', '测试经理甲', '开发经理乙'], pid = b.id('开发 11');
  b.login.set('V778', 'V778');
  const payload: Json = {
    demandId: up.id, demandIds: [up.id], contentId: contentsOf(b, one.id)[0].id, targetId: ga.id, targetIds: [ga.id], trainId: A, shiftId: a1.id, taskId: work.id, taskIds: [work.id], needId: need.id,
    personId: pid, leaveId: b.state.people[pid].leaves[0].id, otherId: list(b.state.others)[0].id, groupId: byName(b.state.groups, '云服务组').id, applyId: list(b.state.applies).find((k) => k.status === '待批')!.id, componentId: list(b.state.components)[0].id, versionId: list(b.state.versions)[0].id, tempId: b.state.people[pid].temps![0].id, loanId: list(b.state.loans!)[0].id, handId: list(b.state.hands!)[0].id,
    kind: '取消', scope: 'all', on: true, levels: { 开发: 5 }, order: [], roles: ['管理员'], items: [{ targetId: ga.id, taskId: work.id, shiftId: a1.id, how: '上车' }], nos: ['SR-1'], reason: '试试', name: '试试', date: '2027-03-06',
  };
  // 更正记录要的 kind、id 和别的不一样，单给一份真的
  const special: Json = { 'past.fix': { kind: 'leave', id: payload.leaveId, personId: pid, fields: {} } };
  const at = b.version, open: string[] = [];
  for (const [type, def] of Object.entries(defs) as [string, Json][]) {
    if (typeof def.need !== 'number' || !def.need) continue;
    const who = stranger[def.need - 1], got = await b.send(who, type, { ...payload, ...special[type] }, at);
    if (![401, 403].includes(got.status)) open.push(`${type}（${def.need} 级，${who}）→ ${got.status} ${JSON.stringify(got.body).slice(0, 160)}`);
  }
  assert.equal(open.join('\n'), '');
  // 4 级，但不管这列火车：带火车的操作一样拦住
  for (const [type, def] of Object.entries(defs) as [string, Json][]) if (def.need === 4 && def.train && type !== 'work.ask') {
    const got = await b.send('开发经理乙', type, type === 'demand.end' ? { ...payload, demandId: one.id } : payload, at);
    if (got.status !== 403) open.push(`${type}（别人的火车）→ ${got.status} ${JSON.stringify(got.body).slice(0, 160)}`);
  }
  assert.deepEqual(open, []);
  await b.refresh();
  assert.equal(b.version, at, '拦住的一条都没写');
  // 甲管 A 不管 C：一批里夹一条 C 的，整批不办
  // 等级够、只是夹了别人的：422，写明是哪一条、归谁
  await b.no(422, /火车 C.*开发经理丙/, '开发经理甲', 'plan.set', { items: [{ targetId: ga.id }, { targetId: gc.id }] }, { items: [{ targetId: ga.id, shiftId: a1.id }, { targetId: gc.id, shiftId: c1.id }] });
  assert.equal(b.state.targets[ga.id].plan, null);
  // 伪造编号、把别人的目标塞进自己的班次
  assert.ok([403, 404, 422].includes((await b.send('开发经理甲', 'shift.board', { shiftId: a1.id, items: [{ targetId: gc.id, how: '上车' }], reason: '' })).status));
  for (const id of ['__proto__', 'constructor', 'T99999', '', '../x']) for (const [type, key] of [['task.start', 'taskId'], ['shift.edit', 'shiftId'], ['demand.edit', 'demandId'], ['person.edit', 'personId'], ['target.withdraw', 'targetId']]) {
    const { status, body } = await b.send('管理员', type, { [key]: id });
    assert.ok([400, 403, 404, 422].includes(status), `${type} ${JSON.stringify(id)} → ${status} ${JSON.stringify(body)}`);
  }
  assert.equal((await b.call('/act/plan.set', undefined, { baseVersion: at, payload })).status, 401);
  await b.refresh();
  assert.equal(b.version, at);
  await b.no(422, /火车 C.*开发经理丙/, '开发经理甲', 'target.merge', { targetIds: [ga.id, gc.id] });
});

test('隐私：请假原因、加入申请的附言、别人的通知，不该看的人从哪儿都看不到', async (t) => {
  const WHY = '去医院复查', NOTE = '原来在别的部门', b = await office(t);
  const am = await train(b, 'Android 主线', '2027-03-25'), one = await demand(b, '某条', [[am, shiftsOf(b, am)[0].id]]), work = await part(b, one.id, '开发', '客户端组', 5), at = b.version;
  await assign(b, '开发组长甲', work.id, ['开发 1']);
  await b.go('开发组长甲', 'leave.add', {}, { personId: b.id('开发 1'), from: '2027-03-02', to: '2027-03-03', why: WHY });
  assert.equal((await b.call('/join', 'V777', { name: '新人', roles: ['开发经理'], groupId: null, reason: NOTE })).status, 200);
  await b.refresh();
  const apply = list(b.state.applies).find((k) => k.status === '待批')!, dev = b.id('开发 1');
  assert.equal(apply.note, NOTE);
  const paths = ['/state', `/state?since=${at}`, `/state?asOf=${b.today}`, `/logs?kind=person&id=${dev}`, `/logs?kind=apply&id=${apply.id}`, '/audit', `/audit?target=person:${dev}`, `/audit?target=apply:${apply.id}`, '/notices'];
  const found = async (name: string | undefined, text: string) => { const hits: string[] = []; for (const path of paths) if (JSON.stringify((await b.call(path, name && b.who(name))).body).includes(text)) hits.push(path); return hits; };
  for (const name of ['开发 1', '开发组长甲', '测试经理甲', '开发经理甲', '管理员']) assert.ok((await found(name, WHY)).includes('/state'), `${name} 该看得到请假原因`);
  for (const name of ['产品甲', '开发 2', 'SE 1', undefined]) assert.deepEqual(await found(name, WHY), [], `${name}`);
  assert.ok((await found('管理员', NOTE)).includes('/state'));
  for (const name of ['产品甲', '开发 2', '开发组长甲', '测试经理甲', '开发经理甲', undefined]) assert.deepEqual([await found(name, NOTE), await found(name, 'V777')], [[], []], `${name}`);
  // 导出的 Excel：谁看得到，和页面一样；加入申请谁导都没有
  const book = async (name?: string): Promise<string> => {
    const got = await fetch(`${b.s.origin}/api/v2/export`, { headers: b.headers(name && b.who(name)) }), excel = new ExcelJS.Workbook(), cells: string[] = [];
    assert.equal(got.status, 200, `${name}`);
    await excel.xlsx.load(await got.arrayBuffer());
    excel.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => { cells.push(cell.text, JSON.stringify(cell.note ?? '')); })));
    return cells.join('\n');
  };
  assert.match(await book('开发经理甲'), new RegExp(WHY));
  for (const name of ['产品甲', '开发 2', 'SE 1', undefined]) assert.ok(!(await book(name)).includes(WHY), `${name} 导出里不该有请假原因`);
  for (const name of ['产品甲', '开发 2', '开发经理甲', undefined]) { const text = await book(name); assert.ok(!text.includes(NOTE) && !text.includes('V777'), `${name} 导出里不该有加入申请`); }
  // 409 和办成以后的回话里也没有：2 级的人碰上别人刚登记的请假
  const lateStart = await b.send('SE 1', 'work.split', { demandId: one.id, rows: [{ id: work.id, contentId: contentsOf(b, one.id)[0].id, phase: '开发', groupId: null, name: '改名', targetIds: [], drop: true }] }, at);
  assert.ok(lateStart.status >= 400 && !JSON.stringify(lateStart.body).includes(WHY));
  const done = await b.send('开发 1', 'task.start', { taskId: work.id });
  assert.ok(!JSON.stringify(done.body).includes(NOTE));
  // 通知只给本人；没登录要不到
  const mine = await b.notices('开发 1');
  assert.ok(mine.length && mine.every((k) => k.to === dev));
  assert.equal((await b.call('/notices')).status, 401);
  assert.equal((await b.call('/notices/read', b.who('开发 2'), { ids: mine.map((k) => Number(k.id)) })).status, 200);
  assert.ok((await b.notices('开发 1')).every((k) => !k.read), '标别人的没用');
});

test('故障：正在一条接一条地写，直接杀进程；起来以后答应过的都在，没答应的不留半条', async (t) => {
  const b = await office(t), am = await train(b, 'Android 主线', '2027-03-25');
  for (let round = 0; round < 3; round += 1) {
    const saved: string[] = [], base = b.version;
    let dead = false;
    // 四个人各自一条接一条地提，直到进程没了
    const lanes = [0, 1, 2, 3].map(async (lane) => {
      for (let index = 0; !dead; index += 1) {
        const name = `第 ${round + 1} 轮 ${lane}-${index}`;
        const got = await b.send('产品甲', 'demand.create', { name, kind: '需求', desc: '', rr: '', noTrain: false, dueOn: null, scopeTBD: false, contents: [{ name: '', targets: [{ trainId: am, shiftId: null, date: null }] }] }, base).catch(() => null);
        if (got?.status === 200) saved.push(name);
      }
    });
    // 按答应了几条来杀，不按时间：电脑忙的时候，头几十毫秒可能一条都没办完
    for (const at = Date.now(); saved.length < [1, 6, 15][round] && Date.now() - at < 20_000;) await new Promise((done) => setTimeout(done, 3));
    await b.kill();
    dead = true;
    await Promise.all(lanes);
    assert.ok(saved.length, '还没存上就杀了，这一轮没验到东西');
    await b.start();
    await b.refresh();
    const there = list(b.state.demands).filter((one) => one.name.startsWith(`第 ${round + 1} 轮`));
    for (const name of saved) assert.ok(there.some((one) => one.name === name), `答应了却没存上：${name}`);
    for (const one of there) {
      assert.equal(contentsOf(b, one.id).length, 1, `${one.name} 只存了一半`);
      assert.ok(targetOf(b, one.id, am));
      assert.equal(b.state.order.filter((id) => id === one.id).length, 1);
    }
    t.diagnostic(`第 ${round + 1} 轮：杀之前答应了 ${saved.length} 条，起来以后有 ${there.length} 条`);
  }
  await b.go('产品甲', 'demand.create', {}, { name: '接着办', contents: [{ name: '', targets: [] }] });
  await b.same();
});

test('故障：登录插件出错、乱回，都不放人进来；来源没有，本地照常', async (t) => {
  const bad = (body: string) => `const mock = require('./mock-account.cjs');
exports.apiVersion = 2; exports.identity = (...args) => { const good = mock.identity(...args); return { ...good, async resolve(request) { if (request.headers['x-mock-emp-no'] === '${ADMIN}') return good.resolve(request); ${body} } }; };`;
  for (const body of ["throw new Error('插件坏了')", "return { empNo: 42 }", "return 'V900'", "return { empNo: '' }"]) {
    const b = await openBoard(t, { plugin: bad(body) });
    const got = await b.call('/session', 'V001');
    assert.ok(!got.body.user && !got.body.person && got.body.level !== 5, `${body}：${JSON.stringify(got.body)}`);
    const act = await b.call('/act/person.add', 'V001', { baseVersion: b.version, payload: { name: '混进来的', roles: ['管理员'], groupId: null } });
    assert.ok([401, 403, 500, 502, 503, 504].includes(act.status), `${body}：${act.status}`);
    await b.go('管理员', 'person.add', {}, { name: '好好的', roles: ['产品'], groupId: null });
    await b.stop();
  }
  // 插件一直不回话：等它的那个人进不来，别人照常
  const stuck = await openBoard(t, { plugin: bad('return new Promise(() => {})') });
  let entered = false;
  void stuck.call('/session', 'V001').then(() => { entered = true; }, () => undefined);
  await stuck.go('管理员', 'person.add', {}, { name: '好好的', roles: ['产品'], groupId: null });
  assert.equal(entered, false);
  await stuck.kill();
  // 插件文件本身就坏：服务起不来，要说清楚
  await assert.rejects(startService(t, { plugin: 'throw new Error("装坏了")' }), /插件|装坏了/);
});

test('隐私：请假的加、改、撤，原因在 409、改动记录、回看里都只给该看的人；申请批过以后回看也一样', async (t) => {
  const SECRET = ['去医院复查', '改成住院', '补登的缘由', '提前出院'], NOTE = '原来在别的部门', b = await office(t), first = b.today;
  const am = await train(b, 'Android 主线', '2027-03-25'), one = await demand(b, '某条', [[am, shiftsOf(b, am)[0].id]]), work = await part(b, one.id, '开发', '客户端组', 5);
  await assign(b, '开发组长甲', work.id, ['开发 1']);
  const dev = b.id('开发 1'), at = b.version, leave = () => b.state.people[dev].leaves[0];
  await b.go('开发组长甲', 'leave.add', {}, { personId: dev, from: '2027-02-26', to: '2027-03-05', why: SECRET[0], reason: SECRET[2] });
  await b.go('开发组长甲', 'leave.edit', { personId: dev, leaveId: leave().id }, { to: '2027-03-08', why: SECRET[1], reason: SECRET[2] });
  assert.equal((await b.call('/join', 'V777', { name: '新人', roles: ['开发经理'], groupId: null, reason: NOTE })).status, 200);
  await b.refresh();
  await b.to('2027-03-02');
  await b.go('开发组长甲', 'leave.remove', { personId: dev, leaveId: leave().id }, { reason: SECRET[3] });
  await b.go('管理员', 'apply.approve', { applyId: list(b.state.applies).find((k) => k.status === '待批')!.id });
  const paths = [`/state?since=${at}`, `/state?asOf=${first}`, ...['', `asOf=${first}&`].flatMap((day) => [`/audit?${day}limit=500`, `/audit?${day}target=person:${dev}`, `/logs?${day}kind=person&id=${dev}`])];
  const seen = async (name: string | undefined, words: string[]) => {
    const hits: string[] = [];
    for (const path of paths) { const got = await b.call(path, name && b.who(name)); assert.equal(got.status, 200, path); for (const word of words) if (JSON.stringify(got.body).includes(word)) hits.push(`${path} ${word}`); }
    // 409：编号指着这个人，版本是请假以前的
    const old = await b.send(name ?? '产品甲', 'task.note', { taskId: work.id, personId: dev }, at), lost = await b.send(name ?? '产品甲', 'task.left', { taskId: work.id, personId: dev, left: 2 }, at);
    for (const word of words) if (JSON.stringify([old.body, lost.body]).includes(word)) hits.push(`办事的回话 ${word}`);
    return hits;
  };
  for (const name of ['产品甲', '开发 2', 'SE 1', undefined]) assert.deepEqual(await seen(name, [...SECRET, NOTE]), [], `${name}`);
  for (const name of ['开发组长甲', '开发经理甲']) { const hits = await seen(name, SECRET); assert.ok(hits.some((hit) => hit.startsWith(`/state?asOf=${first}`)) && hits.some((hit) => hit.startsWith('/audit')), `${name} 该看得到：${hits}`); assert.deepEqual(await seen(name, [NOTE]), [], `${name}`); }
  assert.ok((await seen('开发 1', [SECRET[1]])).some((hit) => hit.startsWith('/state')), '自己的看得到');
  // 真的碰上 409：2 级的人办自己的事、编号里夹着开发 1，回来的冲突里有那几次请假，原因看不到；组长看得到
  const own = await part(b, one.id, '开发', '客户端组', 1);
  await assign(b, '开发组长甲', own.id, ['开发 2']);
  const low = await b.send('开发 2', 'task.left', { taskId: own.id, left: -1, reason: '', personId: dev, by: dev }, at);
  assert.equal(low.status, 409, JSON.stringify(low.body).slice(0, 300));
  assert.ok(JSON.stringify(low.body).includes('不在') && !SECRET.some((word) => JSON.stringify(low.body).includes(word)), JSON.stringify(low.body).slice(0, 600));
  const mine = await b.send('开发组长甲', 'leave.add', { personId: dev, from: '2027-03-10', to: '2027-03-10', why: '私事' }, at);
  assert.equal(mine.status, 409, JSON.stringify(mine.body).slice(0, 300));
  assert.ok(JSON.stringify(mine.body).includes(SECRET[1]), '组长看得到');
});

test('统一账号：名单里存着“管理员”、配置里没有的人不算管理员；改角色以后重启前后一样，换配置只认配置', async (t) => {
  const b = await office(t), id = b.id('开发 2'), boss = b.id('管理员');
  await b.stop();
  // 1.x 或选人模式留下来的：库里的名单写着“管理员”
  const db = new DatabaseSync(b.db), change = (roles: string[]) => {
    const row = db.prepare("SELECT seq, payload FROM entries WHERE kind = 'act' AND payload LIKE '%roles%' ORDER BY seq DESC LIMIT 1").get() as Json, payload = JSON.parse(row.payload);
    payload.changes.push({ key: `people/${id}`, field: 'roles', before: ['开发'], after: roles });
    db.prepare('UPDATE entries SET payload = ? WHERE seq = ?').run(JSON.stringify(payload), row.seq);
  };
  change(['开发', '管理员']);
  db.close();
  await b.start();
  const look = async () => (await b.call('/state', b.who('管理员'))).body.state, session = async (name: string) => { const { level, admin } = (await b.call('/session', b.who(name))).body; return [level, admin]; };
  assert.deepEqual((await look()).people[id].roles, ['开发']);
  assert.deepEqual(await session('开发 2'), [2, false]);
  await b.refresh();
  await b.go('管理员', 'person.edit', { personId: id }, { roles: ['开发', 'SE'] });
  await b.go('管理员', 'person.edit', { personId: boss }, { roles: ['开发经理', '管理员'] });
  const before = await look();
  assert.deepEqual([before.people[id].roles, before.people[boss].roles], [['开发', 'SE'], ['开发经理', '管理员']]);
  await b.stop(); await b.start();
  assert.deepEqual(await look(), before, '重启前后一样');
  // 配置里换一个管理员：原来那位只剩名单里的角色，名单里别人存过的“管理员”也不作数
  await b.stop();
  const config = JSON.parse(readFileSync(b.file, 'utf8'));
  writeFileSync(b.file, JSON.stringify({ ...config, admins: [b.who('开发 3')] }));
  await b.start();
  assert.deepEqual([await session('管理员'), await session('开发 2'), await session('开发 3')], [[4, false], [2, false], [5, true]]);
  assert.deepEqual([(await look()).people[boss].roles, (await look()).people[id].roles], [['开发经理'], ['开发', 'SE']]);
});

test('A21 A22 A23 A25 从分工走到发布：只有设计不算分过工、取消不越权、换火车期望作废、过了发布日没确认的单列', async (t) => {
  const b = await office(t), [A, B] = [await train(b, '火车 A', '2027-03-15'), await train(b, '火车 B', '2027-04-15')];
  const C = await train(b, '火车 C', '2027-03-16', {}, '开发经理丙'), [[a1], [b1], [c1]] = [A, B, C].map((id) => shiftsOf(b, id));
  const one = await demand(b, '跨两列', [[A, a1.id], [C, c1.id]], { rr: 'RR-1' }), ga = targetOf(b, one.id, A), gc = targetOf(b, one.id, C);
  // A23 只加了设计，还是没分过工
  const row = () => within(b.ctx('开发经理甲'), () => q.plan({}).rows.flatMap(({ targets }) => targets).find(({ id }) => id === ga.id)!.fit.text);
  const pick = () => b.fill('开发经理甲', 'plan.set', { items: [{ targetId: ga.id }] }).items[0].shiftId;
  await part(b, one.id, '设计', 'SE 组', 2);
  assert.deepEqual([row(), pick(), b.c.target[ga.id].earliest], ['未排期，开发待分工', null, null]);
  await part(b, one.id, '开发', '客户端组', 2);
  assert.match(row(), /最早可排 9\.1/);
  assert.deepEqual([pick(), b.c.target[ga.id].earliest], [a1.id, a1.id]);
  // A21 有一列归别人管，整条不办，一个都没撤
  await plan1(b, ga.id, a1.id); await plan1(b, gc.id, c1.id, '', '开发经理丙');
  await b.no(403, /火车 C.*开发经理丙/, '开发经理甲', 'demand.end', { demandId: one.id, kind: '取消' }, { reason: '不做了' });
  assert.deepEqual([ga.id, gc.id].map((id) => b.state.targets[id].withdrawn ?? null), [null, null]);
  await b.go('开发经理甲', 'target.withdraw', { targetId: ga.id }, { reason: '不做了' });
  assert.deepEqual([ga.id, gc.id].map((id) => !!b.state.targets[id].withdrawn), [true, false]);
  // A22 换了火车，按班次定的期望作废；不确认也能排
  const two = await demand(b, '换火车', [[A, a1.id]]), goal = targetOf(b, two.id, A);
  await b.go('开发经理甲', 'target.migrate', { trainId: A }, { toTrainId: B, toShiftId: null, items: [{ targetId: goal.id, how: '迁移' }], reason: '并过去' });
  const { expect, expects } = b.state.targets[goal.id], last = expects.at(-1)!;
  assert.deepEqual([expect, last.shiftId, last.date], [null, a1.id, '2027-03-15']);
  const todo = within(b.ctx('产品甲'), () => q.home().todo.find(({ id }) => id === `expect:${goal.id}`));
  assert.match(JSON.stringify(todo), /重新确认期望/);
  await plan1(b, goal.id, b1.id);
  assert.equal(b.state.targets[goal.id].plan, b1.id);
  // A25 当天没确认不算未按期；过了这一天单列，不进分母；补确认以后对得上
  const see = () => within(b.ctx('开发经理甲'), () => { const { rows, shift } = q.analysis(); return [rows.filter(({ targetId }) => targetId === gc.id).map(({ kept }) => kept), shift.text, shift.note]; });
  await b.go('开发经理丙', 'target.merge', { targetIds: [gc.id] });
  await b.to(b.c.shift[c1.id].seal);
  await b.go('开发经理丙', 'shift.board', { shiftId: c1.id }, { items: [{ targetId: gc.id, how: '上车', nextId: null }], reason: '' });
  await b.to('2027-03-15'); await b.go('开发经理甲', 'shift.release', { shiftId: a1.id });
  await b.to('2027-03-16'); assert.deepEqual(see(), [[], '1/1', '已确认发布 1 班，其中按时 1 班']);
  await b.to('2027-03-17');
  assert.deepEqual(see(), [[false], '1/1', '已确认发布 1 班，其中按时 1 班；另有 1 班过期未确认']);
  await b.go('开发经理丙', 'shift.release', { shiftId: c1.id }); // 补确认
  assert.deepEqual(see(), [[true], '2/2', '已确认发布 2 班，其中按时 2 班']);
  await b.same();
});
