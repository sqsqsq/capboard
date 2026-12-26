// 旧用例补测：导入从接口走到底。填得对不对、旧文件怎么办在 import-*，接口本身在 server-import。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { client, smoke } from '../src/cli/client.ts';
import { exportBook } from '../src/io/write-xlsx.ts';
import type { State } from '../src/plan/types.ts';
import { office } from './support/excel.ts';
import { startServer, tempDir, type As, type TestServer } from './support/server.ts';

const send = (s: TestServer, path: string, file: Uint8Array, as?: As) => s.call(path, as, '', { body: new Uint8Array(file), headers: { 'Content-Type': 'application/octet-stream' } });
const check = (s: TestServer, file: Uint8Array, as?: As) => send(s, '/import/check?name=a.xlsx', file, as);
const apply = async (s: TestServer, file: Uint8Array, as?: As) => send(s, `/import/apply?name=a.xlsx&baseVersion=${await s.store.currentVersion()}&reason=${encodeURIComponent('批量维护')}`, file, as);
/** 把这几样改掉以后导出来的一份文件。 */
const fileOf = (state: State, change: (draft: State) => void, version = 0) => { const draft = structuredClone(state); change(draft); return exportBook(draft, version); };
const noAdmin = (draft: State) => { for (const one of Object.values(draft.people)) one.roles = one.roles.map((role) => role === '管理员' ? '产品' : role); };

test('A-12 E-27 文件里没有管理员：校验看得到问题，直接调正式导入也拦，什么都没写；补上就成', async (t) => {
  const s = await startServer(t, { data: 'empty' }), { state } = office(), version = await s.store.currentVersion();
  const wrong = await fileOf(state, (draft) => { noAdmin(draft); for (const one of Object.values(draft.people)) one.empNo = undefined; });
  const seen = await check(s, wrong);
  assert.deepEqual([seen.status, seen.body.canConfirm], [200, false]);
  const tried = await apply(s, wrong);
  assert.equal(tried.status, 422, JSON.stringify(tried.body));
  assert.match(JSON.stringify(tried.body.error), /文件中须有管理员（5 级）/);
  assert.deepEqual([await s.store.currentVersion(), await s.store.listImports()], [version, []]);
  const right = await apply(s, await fileOf(state, () => {}));
  assert.deepEqual([right.status, right.body.importId], [200, 1], JSON.stringify(right.body));
});

test('H-18 统一账号空库：登录了、还没加入的人也不能做第一次导入，要管理员来', async (t) => {
  const s = await startServer(t, { data: 'empty', accounts: { admins: ['V900'] } }), file = await fileOf(office().state, () => {});
  const other = await apply(s, file, ['V101', '开发 1']);
  assert.equal(other.status, 403, JSON.stringify(other.body));
  assert.deepEqual(await s.store.listImports(), []);
  await s.call('/session', ['V900', '管理员甲']); // 管理员第一次来，自动进名单
  assert.equal((await apply(s, file, ['V900', '管理员甲'])).status, 200);
});

test('H-25 A-18 统一账号改工号：3、4 级从接口改也拦；改过以后旧号不再认人，新号认得是原来那个人，旧号能给新人', async (t) => {
  const s = await startServer(t, { accounts: { admins: ['adm'] }, prepare: ({ people }) => { for (const one of Object.values(people)) one.empNo = one.id; } });
  const who = async (empNo: string) => (await s.call('/session', empNo)).body.me;
  for (const as of ['tl', 'dma']) assert.equal((await s.act('person.edit', { personId: 'dev1', empNo: 'V777' }, as)).status, 403, as);
  assert.deepEqual([await who('dev1'), await who('V777')], ['dev1', null]);
  await s.done('person.edit', { personId: 'dev1', empNo: 'V777' }, 'adm');
  assert.deepEqual([await who('dev1'), await who('V777')], [null, 'dev1']);
  await s.done('person.add', { name: '新人甲', empNo: 'dev1', roles: ['开发'], groupId: 'gcl' }, 'adm');
  const id = await who('dev1'), { state } = await s.state('adm');
  assert.deepEqual([state.people[id].name, id === 'dev1', Object.values<any>(state.tasks).some(({ people }) => people.includes(id))], ['新人甲', false, false]);
});

test('E-31 F-59 导入改两班：每人只收一条，两班都有关的一条里两班都写；导入的人不收班次的', async (t) => {
  const s = await startServer(t), { state, version } = await s.state('dm'), ids = ['am-9.3', 'am-9.4'];
  const file = await fileOf(state, (draft) => { for (const id of ids) draft.shifts[id]!.over = { ...draft.shifts[id]!.over, testDays: 4 }; }, version);
  const done = await apply(s, file, 'dm');
  assert.deepEqual([done.status, done.body.counts.班次.updated], [200, 2], JSON.stringify(done.body.issues));
  const got: Record<string, string[]> = {};
  for (const id of Object.keys(state.people)) {
    const all = (await s.call('/notices', id)).body.notices.filter(({ lines }: { lines: string[] }) => /班次安排已调整/.test(JSON.stringify(lines)));
    if (!all.length) continue;
    assert.equal(all.length, 1, id);
    got[id] = all[0].lines;
  }
  assert.deepEqual([got.pm1, got.pm2, got.dm], [['班次安排已调整：Android 主线 · 9.3', '班次安排已调整：Android 主线 · 9.4'], ['班次安排已调整：Android 主线 · 9.3'], undefined], JSON.stringify(got));
});

test('O-02 命令行试导入：给出预览和问题清单；有错的退出 2；都不写数据', { timeout: 60_000 }, async (t) => {
  // 打成包以后，命令行程序就在测试程序旁边
  const cli = process.argv[2] === 'test' ? [join(dirname(process.argv[1]!), 'capboard.cjs')] : ['--no-warnings', '--experimental-strip-types', resolve('src/cli/index.ts')];
  const run = (...args: string[]) => new Promise<{ code: number; out: any; err: string }>((done) => {
    execFile(process.execPath, [...cli, 'import', '--server', s.origin, '--as', state.people.dm!.name, '--json', ...args], (error, stdout, err) => done({ code: Number(error?.code ?? 0), out: stdout && JSON.parse(stdout), err }));
  });
  const s = await startServer(t), dir = await tempDir(t), { state, version } = await s.state('dm');
  const good = join(dir, 'good.xlsx'), bad = join(dir, 'bad.xlsx');
  await writeFile(good, await fileOf(state, (draft) => { draft.shifts['am-9.4']!.over = { testDays: 4 }; }, version));
  await writeFile(bad, await fileOf(state, (draft) => { Object.assign(draft.shifts['am-9.4']!, { base: '2027 年春天' }); }, version));
  const seen = await run('--file', good, '--dry-run');
  assert.deepEqual([seen.code, seen.out.errors, seen.out.counts.班次.updated], [0, 0, 1], seen.err);
  const wrong = await run('--file', bad, '--dry-run');
  assert.deepEqual([wrong.code, wrong.out.errors > 0, wrong.out.issues.some(({ sheet, message }: Record<string, string>) => sheet === '班次' && /不是日期/.test(message!))], [2, true, true], JSON.stringify(wrong));
  // 四张表都缺列，一张也没读：试导入、正式导入都不能算成功
  const poor = new ExcelJS.Workbook(), lost = join(dir, 'lost.xlsx');
  for (const name of ['组', '人员', '部件', '火车']) poor.addWorksheet(name).addRows([['示意列'], ['一行文字']]);
  await poor.xlsx.writeFile(lost);
  const none = await run('--file', lost, '--dry-run'), tried = await run('--file', lost, '--yes', '--reason', '批量维护');
  assert.deepEqual([none.code, none.out.changed, none.out.counts.组.unread, tried.code], [2, false, true, 2], tried.err);
  assert.match(tried.err, /没有写入任何内容/);
  assert.deepEqual([await s.store.currentVersion(), await s.store.listImports()], [version, []]);
});

test('U-03 按总人天填的需求外工作：表里有总人天；在 Excel 里改结束日期，和网页一样总数不变、每天的人数重算', async (t) => {
  const s = await startServer(t);
  await s.done('other.add', { groupId: 'gcl', name: '年度审计配合', pd: 24, from: '2027-03-08', to: '2027-03-19', reason: '必须做' }, 'dma');
  const { state, version } = await s.state('dma'), { id } = Object.values((state as State).others).find(({ pd }) => pd)!;
  const done = await apply(s, await fileOf(state, (draft) => { draft.others[id]!.to = '2027-03-12'; }, version), 'dma');
  assert.equal(done.status, 200, JSON.stringify(done.body.issues));
  const { pd, count, ratio } = (await s.state('dma')).state.others[id]!;
  assert.deepEqual({ pd, count, ratio }, { pd: 24, count: 5, ratio: 96 });
});

test('R-19 真服务：4 级借导入改不了别人火车的期望，和网页一样；那列火车的管理人改得了', async (t) => {
  const s = await startServer(t), { state } = await s.state('dma'), was = (state as State).targets.T221!, next = 'tc-5';
  assert.equal((await s.act('target.expect', { targetId: 'T221', shiftId: next }, 'dma')).status, 403);
  const file = await fileOf(state, (draft) => { draft.targets.T221!.expect = { shiftId: next, date: null, on: '2027-03-04', by: 'dma' }; });
  const tried = await apply(s, file, 'dma');
  assert.match(JSON.stringify(tried.body.issues), /仅火车 C 的管理人（开发经理丙）可执行此操作，提出人产品乙也可以修改期望。未采用/);
  assert.deepEqual((await s.state('dma')).state.targets.T221, was);
  const done = await apply(s, file, 'dmc');
  assert.equal((await s.state('dmc')).state.targets.T221.expect.shiftId, next, JSON.stringify(done.body));
});

test('R-26 真服务：已发布的班、归档火车的班，新写一行也加不了部件，和网页同一句话；没发布的照常', async (t) => {
  const s = await startServer(t, { prepare: (draft) => { draft.trains.tb!.status = '归档'; } }), state = (await s.state('dmc')).state as State;
  const old = Object.values(state.shifts).find(({ trainId, released }) => trainId === 'tb' && !released)!.id;
  for (const [shiftId, as, why] of [
    ['tc-2', 'dmc', '班次已发布，不能调整部件版本'], [old, 'dma', '火车已归档，不再发版。如需使用，请先恢复'], ['tc-5', 'dmc', ''],
  ] as const) {
    const { maps } = state.shifts[shiftId]!, one = { componentId: 'c-and', versionId: null, lead: null };
    assert.ok(maps.every(({ componentId }) => componentId !== 'c-and'), shiftId);
    if (why) {
      const web = await s.act('version.map', { shiftId, maps: [...maps, one], reason: '补上' }, as);
      assert.deepEqual([web.status, web.body.error.message], [422, why]);
    }
    const file = await fileOf(state, (draft) => { draft.shifts[shiftId]!.maps.push(one); }), done = await apply(s, file, as);
    const now = (await s.state(as)).state.shifts[shiftId].maps.length;
    assert.deepEqual([now - maps.length, done.body.issues.some(({ message }: { message: string }) => message === why)], why ? [0, true] : [1, false], JSON.stringify(done.body));
  }
});

test('R-20 真服务：没有身份的人传几千行重复的，回答很小；有身份的只回前一千条，问题清单文件是全的', async (t) => {
  const s = await startServer(t), { state } = office();
  const file = await fileOf(state, (draft) => {
    const one = Object.values(draft.people)[0]!;
    draft.people = Object.fromEntries(Array.from({ length: 3000 }, (_, n) => [`x${n}`, { ...one, id: '', name: '同一个人' }]));
  });
  const guest = await check(s, file);
  assert.deepEqual([guest.status, guest.body.canConfirm, guest.body.issues.length], [200, false, 1]);
  const { body } = await check(s, file, 'dma');
  assert.deepEqual([body.issues.length, body.more.issues, body.errors > 3000], [1000, body.errors + body.warnings - 1000, true]);
  assert.ok(JSON.stringify(body).length < 400_000, `${JSON.stringify(body).length}`);
});

test('R-20 真服务：数据超过一千行的正式实例，命令行不带身份也能跑完只读冒烟', async (t) => {
  const s = await startServer(t), { state } = office(), [part] = Object.values(state.components);
  const more = Array.from({ length: 1200 }, (_, n) => ({ ...part!, id: `x${n}`, name: `部件 ${n}` }));
  const file = await fileOf((await s.state('dma')).state, (draft) => {
    for (const one of more) draft.components[one.id] = { ...one, id: '', devGroups: [], testGroups: [] };
  });
  const done = await apply(s, file, 'dma');
  assert.equal(done.body.counts?.部件.added, 1200, JSON.stringify(done.body).slice(0, 500));
  const cli = client({ server: s.origin });
  assert.deepEqual(await smoke(cli, await cli.compatible()), { passed: 4, instance: '正式' });
});

test('R-23 真服务：两个看板各自导出的文件互相认得出来，自己的不提醒', async (t) => {
  const [a, b] = [await startServer(t), await startServer(t)];
  const file = async (s: TestServer) => new Uint8Array(await (await fetch(`${s.origin}/api/v2/export`, { headers: s.headers('dma') })).arrayBuffer());
  await a.done('person.edit', { personId: 'dev2', max: 60 }, 'dla');
  await b.done('person.edit', { personId: 'dev1', max: 70 }, 'dla');
  const own = await check(b, await file(b), 'dma');
  assert.deepEqual([own.body.changed, own.body.issues], [false, []]);
  const other = await check(b, await file(a), 'dma');
  assert.match(other.body.issues[0].message, /此文件由其他看板导出/);
  assert.ok(!other.body.rows.some(({ name }: { name: string }) => name === '开发 1'), JSON.stringify(other.body.rows));
});
