// 端到端验收的驱动：起交付的那个 capboard-server.cjs（单独的进程、真的库文件），只从 HTTP 办事。
// 每次保存以后，把服务端给的改动套到手里这一份上；same() 再拿它和重新全量取的、重启以后的比。
import assert from 'node:assert/strict';
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TestContext } from 'node:test';
import { readAsset } from '../../src/assets.ts';
import { act as plan } from '../../src/plan/act.ts';
import { calc } from '../../src/plan/calc.ts';
import { applyChanges } from '../../src/plan/changes.ts';
import { within, type Ctx } from '../../src/plan/ctx.ts';
import { unpackPull } from '../../src/plan/pull.ts';
import type { Calc, Day, Id, Receipt, State } from '../../src/plan/types.ts';

export type Json = Record<string, any>;
/** 管理员的工号，写在服务配置里。 */
export const ADMIN = 'V900';

/** 交付的服务文件。发布包里跑就是它自己；在源码里跑先构建到临时目录，源码没变就不重复构建。 */
export function serverFile(): string {
  if (process.env.ACCEPT_ENTRY) return resolve(process.env.ACCEPT_ENTRY);
  if (process.argv[1]?.endsWith('capboard-server.cjs')) return resolve(process.argv[1]);
  const hash = createHash('sha1');
  const walk = (path: string): void => {
    const stat = statSync(path);
    if (stat.isDirectory()) for (const name of readdirSync(path).sort()) walk(join(path, name));
    else hash.update(`${path}|${stat.mtimeMs}|${stat.size}\n`);
  };
  for (const path of ['src', 'assets', 'plugins', 'scripts/build.mjs', 'package.json']) walk(path);
  const dir = join(tmpdir(), `capboard-accept-${hash.digest('hex').slice(0, 12)}`);
  if (!existsSync(dir)) {
    const work = `${dir}.${process.pid}`;
    execFileSync(process.execPath, ['scripts/build.mjs', work], { stdio: 'pipe' });
    // 几个测试文件同时来的，先好的那份留下
    try { renameSync(work, dir); } catch { rmSync(work, { recursive: true, force: true }); }
  }
  return join(dir, 'capboard-server.cjs');
}

/** 预加载：把进程里的时钟拨到指定的日子；收到消息再拨，或者照正常停服务的路走。 */
const CLOCK = `const Real = Date; let shift = Number(process.env.ACCEPT_SHIFT);
globalThis.Date = class Date extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); } static now() { return Real.now() + shift; } };
process.on('message', (m) => { if (m.shift !== undefined) { shift = m.shift; process.send('ok'); } if (m.stop) process.emit('SIGTERM'); });
process.channel.unref();
`;
/** 北京时间这一天上午 10 点，和现在差多少毫秒。 */
const shiftTo = (day: Day) => Date.parse(`${day}T10:00:00+08:00`) - Date.now();

export interface Options {
  today?: Day;
  /** 统一账号，用模拟插件认工号头。false 是选人模式。 */
  accounts?: boolean;
  /** 换掉默认插件：CommonJS 源码，里面能 require('./mock-account.cjs')。 */
  plugin?: string;
  pluginOptions?: unknown;
  config?: Json;
  /** 用现成的数据目录。 */
  dir?: string;
}

/** 起一个服务。只管进程、时钟和请求，不管业务。 */
export async function startService(t: TestContext, { today = '2027-03-01', accounts = true, plugin, pluginOptions, config = {}, dir: given }: Options = {}) {
  const dir = given ?? await mkdtemp(join(tmpdir(), 'capboard-accept-run-'));
  await writeFile(join(dir, 'clock.cjs'), CLOCK);
  await writeFile(join(dir, 'mock-account.cjs'), readAsset('mockPlugin'));
  if (plugin) await writeFile(join(dir, 'plugin.cjs'), plugin);
  const file = join(dir, 'config.json');
  const useAccounts = accounts && config.instance !== '体验';
  await writeFile(file, JSON.stringify({
    instance: '正式', server: { host: '127.0.0.1', port: 0 }, data: { dir: './data' },
    ...useAccounts ? { admins: [ADMIN] } : {},
    ...useAccounts || plugin ? { plugin: { file: plugin ? './plugin.cjs' : './mock-account.cjs', options: pluginOptions } } : {}, ...config,
  }));

  let child: ChildProcess | undefined, origin = '', day = today, output = '';
  async function start(): Promise<void> {
    output = '';
    child = fork(serverFile(), ['serve', '--config', file], { execArgv: ['-r', join(dir, 'clock.cjs')], env: { ...process.env, ACCEPT_SHIFT: String(shiftTo(day)) }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], cwd: dir });
    const one = child;
    await new Promise<void>((done, fail) => {
      const hear = (data: Buffer) => { output += data; const found = /已启动：\S+ (http:\S+)/.exec(output); if (found) { origin = found[1]; done(); } };
      one.stdout!.on('data', hear);
      one.stderr!.on('data', hear);
      one.once('exit', (code) => fail(new Error(`服务没起来（${code}）：${output}`)));
      setTimeout(() => fail(new Error(`服务 60 秒没起来：${output}`)), 60_000).unref();
    });
  }
  const gone = (one: ChildProcess) => one.exitCode !== null || one.signalCode !== null ? Promise.resolve() : new Promise<void>((done) => { one.once('exit', () => done()); });
  /** 正常停。 */
  async function stop(): Promise<void> {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const one = child, timer = setTimeout(() => one.kill('SIGKILL'), 10_000);
    one.send({ stop: true });
    await gone(one);
    clearTimeout(timer);
  }
  /** 直接杀掉，不给收尾的机会。 */
  async function kill(): Promise<void> { child!.kill('SIGKILL'); await gone(child!); }
  /** 停着的时候拨，起来就是那一天；开着的时候拨，进程里马上变。 */
  async function setDay(next: Day): Promise<void> {
    day = next;
    const one = child!;
    if (one.exitCode !== null || one.signalCode !== null) return;
    await new Promise<void>((done) => { one.once('message', () => done()); one.send({ shift: shiftTo(next) }); });
  }
  const headers = (who?: string): Record<string, string> => !who ? {} : useAccounts || plugin ? { 'x-mock-emp-no': who }
    : { Cookie: `capboard_user_${new URL(origin).port}=${encodeURIComponent(who)}` };
  async function call(path: string, who?: string, body?: unknown, extra: Record<string, string> = {}): Promise<{ status: number; body: any; headers: Headers }> {
    const raw = typeof body === 'string' || body instanceof Uint8Array;
    const response = await fetch(`${origin}${path.startsWith('/api/') ? path : `/api/v2${path}`}`, {
      ...body === undefined ? {} : { method: 'POST', body: raw ? body as string : JSON.stringify(body) },
      headers: { ...body === undefined ? {} : { 'Content-Type': 'application/json' }, ...headers(who), ...extra },
    });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text.startsWith('{') ? JSON.parse(text) : text };
  }
  t.after(async () => { await stop(); if (!given) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  await start();
  return {
    dir, file, start, stop, kill, setDay, call, headers,
    db: join(dir, 'data', 'capboard.db'),
    get origin() { return origin; }, get today() { return day; }, get pid() { return child!.pid!; }, get output() { return output; },
    async restart() { await stop(); await start(); },
  };
}
export type Service = Awaited<ReturnType<typeof startService>>;

export type Set = Json | ((vals: any) => Json);
const list = <T>(table: Record<string, T>): T[] => Object.values(table);
export { list };

/** 一个能办事的看板。人按显示名叫；表单像网页一样先在本机按当时的数据算好，再提交。 */
export async function openBoard(t: TestContext, options: Options = {}) {
  const s = await startService(t, options);
  /** 名字 → 登录用的：统一账号是工号，选人模式是人员编号。 */
  const login = new Map<string, string>([['管理员', ADMIN]]);
  let version = -1, state!: State, past: Json = {}, platform: Json | null = null;
  const pulls = new Map<string, Map<string, unknown>>();

  const take = (body: Json): void => {
    if (body.state) { state = body.state; past = body.past ?? {}; } else state = applyChanges(state.today === body.today ? state : { ...state, today: body.today }, body.changes);
    version = body.version;
    if ('platform' in body) platform = body.platform;
  };
  /** 以管理员的身份拉增量：和网页一样，一路套上去。 */
  async function pullState(): Promise<void> {
    const { status, body } = await s.call(version < 0 ? '/state' : `/state?since=${version}`, login.get('管理员'));
    assert.equal(status, 200, JSON.stringify(body));
    take(body);
  }
  const who = (name: string): string => login.get(name) ?? assert.fail(`还没有这个人：${name}`);
  const person = (name: string) => {
    const no = who(name);
    return state.people[no] ?? list(state.people).find((one) => one.empNo === no) ?? null;
  };
  const ctx = (name: string): Ctx => ({ state, me: person(name), past, logs: [], platform, pulls: pulls.get(name) }) as unknown as Ctx;

  /** 打开抽屉，在预填的基础上改几样。 */
  const fill = (name: string, type: string, payload: Json, set: Set = {}): Json => within(ctx(name), () => {
    const vals = plan.can(type, payload).code ? {} : structuredClone(plan.form(type, payload).vals);
    return { ...payload, ...vals, ...typeof set === 'function' ? set(vals) : set };
  });
  const send = (name: string, type: string, payload: Json, baseVersion = version, preview = false) =>
    s.call(`/act/${type}${preview ? '?preview=true' : ''}`, who(name), { baseVersion, payload });

  const board = {
    ...s, s, login, who, person, ctx, fill, send, pulls,
    get state() { return state; }, get version() { return version; }, get today() { return s.today; }, get platform() { return platform; },
    get c(): Calc { return within({ state, me: null }, () => calc(state)); },
    refresh: pullState,
    id: (name: string): Id => person(name)!.id,
    /** 办成一件事。预览和保存说的要一样，预览不能改数据。 */
    async go(name: string, type: string, payload: Json = {}, set: Set = {}): Promise<Receipt & Json> {
      const full = fill(name, type, payload, set);
      const saved = await send(name, type, full);
      assert.equal(saved.status, 200, `${name} ${type} 没办成：${JSON.stringify(saved.body.error ?? saved.body)}`);
      await pullState();
      return { ...saved.body.receipt, sent: saved.body.notices.map((one: Json) => one.to), saved: saved.body };
    },
    /** 办不成，而且说得出为什么。数据不动。 */
    async no(status: number, word: RegExp, name: string, type: string, payload: Json = {}, set: Set = {}): Promise<Json> {
      const before = version, got = await send(name, type, fill(name, type, payload, set));
      assert.equal(got.status, status, `${name} ${type}：${JSON.stringify(got.body)}`);
      assert.match(got.body.error.message, word);
      await pullState();
      assert.equal(version, before, `${type} 没办成却写了一条`);
      return got.body.error;
    },
    /** 去来源查一次，结果留在这个人手里，后面的表单照它填。 */
    async pull(name: string, what: string, body: unknown): Promise<any> {
      const got = await s.call(`/source/${what}`, who(name), body);
      assert.equal(got.status, 200, JSON.stringify(got.body));
      const one = unpackPull(got.body.pull ?? got.body) as Json;
      pulls.set(name, (pulls.get(name) ?? new Map()).set(one.id, one));
      return one;
    },
    async preview(name: string, type: string, payload: Json = {}, set: Set = {}): Promise<Json> {
      const got = await send(name, type, fill(name, type, payload, set), version, true);
      assert.equal(got.status, 200, `${name} 预览 ${type}：${JSON.stringify(got.body)}`);
      return got.body;
    },
    /** 一天一天过到这一天，每天都有人打开看板。 */
    async to(day: Day): Promise<void> {
      while (s.today < day) {
        await s.setDay(new Date(Date.parse(s.today) + 86400000).toISOString().slice(0, 10));
        await pullState();
      }
    },
    async notices(name: string): Promise<Json[]> { return (await s.call('/notices', who(name))).body.notices; },
    /** 一路增量套出来的、重新全量取的、重启后重放的，逐字相同。 */
    async same(): Promise<void> {
      const text = JSON.stringify(state), whole = async () => { const { body } = await s.call('/state', who('管理员')); assert.equal(body.version, version); return JSON.stringify(body.state); };
      assert.equal(await whole(), text, '一路增量得到的和重新全量取的不一样');
      await s.restart();
      assert.equal(await whole(), text, '重启以后重放的不一样');
    },
  };
  await pullState();
  return board;
}
export type Board = Awaited<ReturnType<typeof openBoard>>;

/* ---------- 空库里搭一个部门 ---------- */

const ORG: [name: string, roles: string[], group: string | null][] = [
  ['产品甲', ['产品'], null], ['开发经理甲', ['开发经理'], null], ['开发经理乙', ['开发经理'], null], ['开发经理丙', ['开发经理'], null], ['测试经理甲', ['测试经理'], null],
  ['SE 1', ['SE'], 'SE 组'], ['SE 组长甲', ['SE 组长'], 'SE 组'],
  ['开发组长甲', ['开发组长'], '客户端组'], ['开发 1', ['开发'], '客户端组'], ['开发 2', ['开发'], '客户端组'], ['开发 3', ['开发'], '客户端组'], ['开发 4', ['开发'], '客户端组'],
  ['开发组长乙', ['开发组长'], '云服务组'], ['开发 10', ['开发'], '云服务组'], ['开发 11', ['开发'], '云服务组'],
  ['测试组长甲', ['测试组长'], '测试一组'], ['测试 1', ['测试'], '测试一组'], ['测试 2', ['测试'], '测试一组'],
  ['测试组长乙', ['测试组长'], '测试二组'], ['测试 3', ['测试'], '测试二组'], ['测试 4', ['测试'], '测试二组'],
];

export const byName = <T extends { name: string }>(table: Record<Id, T>, name: string): T => list(table).find((one) => one.name === name) ?? assert.fail(`没有“${name}”`);

/** 从空库走到能用：管理员建组、大家自己申请加入、批准、指定组长。全走接口。 */
export async function office(t: TestContext, options: Options = {}): Promise<Board> {
  const b = await openBoard(t, options);
  assert.deepEqual([list(b.state.people).length, list(b.state.trains).length, list(b.state.demands).length], [1, 0, 0], '空库里只有配置的管理员');
  for (const [name, kind] of [['SE 组', 'SE'], ['客户端组', '开发'], ['云服务组', '开发'], ['测试一组', '测试'], ['测试二组', '测试']]) await b.go('管理员', 'group.edit', {}, { name, kind });
  for (const [index, [name, roles, group]] of ORG.entries()) {
    const no = `V${String(index + 1).padStart(3, '0')}`;
    b.login.set(name, no);
    const joined = await b.call('/join', no, { name, roles, groupId: group && byName(b.state.groups, group).id });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
  }
  await b.refresh();
  for (const apply of list(b.state.applies).filter((one) => one.status === '待批')) await b.go('管理员', 'apply.approve', { applyId: apply.id });
  // 1、2 级的马上进了名单，但还没分组：组长分
  for (const [name, , group] of ORG) if (group && !b.person(name)!.groupId) await b.go('管理员', 'person.edit', { personId: b.id(name) }, { groupId: byName(b.state.groups, group).id, max: 100 });
  for (const [group, lead] of [['SE 组', 'SE 组长甲'], ['客户端组', '开发组长甲'], ['云服务组', '开发组长乙'], ['测试一组', '测试组长甲'], ['测试二组', '测试组长乙']]) {
    await b.go('管理员', 'group.edit', { groupId: byName(b.state.groups, group).id }, { leadId: b.id(lead) });
  }
  return b;
}

/** 接一列火车。日子按工作日从发布日往回推，见方案 §4.2。 */
export async function train(b: Board, name: string, firstOn: Day, set: Json = {}, as = '开发经理甲'): Promise<Id> {
  await b.go(as, 'train.add', {}, { name, cycle: { kind: '每月', day: Number(firstOn.slice(8)) }, firstNo: '9.1', firstOn, count: 4, crowd: false, crowdDays: 0, fixDays: 1, testDays: 2, testPd: 4, lead: 0, managers: [b.id(as)], components: [], ...set });
  return byName(b.state.trains, name).id;
}
/** 这列火车第几班，按发布日排。 */
export const shiftsOf = (b: Board, trainId: Id) => list(b.state.shifts).filter((one) => one.trainId === trainId).sort((x, y) => b.c.shift[x.id].release < b.c.shift[y.id].release ? -1 : 1);
export const shiftNo = (b: Board, trainId: Id, no: string) => shiftsOf(b, trainId).find((one) => one.no === no) ?? assert.fail(`没有班次 ${no}`);

/** 提一条需求。at 是 [火车, 期望班次]。 */
export async function demand(b: Board, name: string, at: [Id, Id | null][] = [], set: Json = {}, as = '产品甲') {
  await b.go(as, 'demand.create', {}, { name, contents: [{ name: '', targets: at.map(([trainId, shiftId]) => ({ trainId, shiftId, date: null })) }], ...set });
  return byName(b.state.demands, name);
}
export const contentsOf = (b: Board, demandId: Id) => list(b.state.contents).filter((one) => one.demandId === demandId);
export const targetOf = (b: Board, demandId: Id, trainId: Id, content?: string) => {
  const ids = contentsOf(b, demandId).filter((one) => !content || one.name === content).map((one) => one.id);
  return list(b.state.targets).find((one) => ids.includes(one.contentId) && one.trainId === trainId && !one.withdrawn) ?? assert.fail(`${demandId} 在 ${trainId} 没有交付目标`);
};

/** SE 分一条工作给一个组，返回任务。 */
export async function part(b: Board, demandId: Id, phase: string, group: string, pd: number | null, more: Json = {}, as = 'SE 1') {
  const content = more.contentId ?? contentsOf(b, demandId)[0].id;
  const targetIds = more.targetIds ?? list(b.state.targets).filter((one) => one.contentId === content && !one.withdrawn).map((one) => one.id);
  const had = new Set(Object.keys(b.state.tasks));
  await b.go(as, 'work.split', { demandId }, (vals) => ({ rows: [...vals.rows.filter((row: Json) => row.id), {
    contentId: content, phase, componentId: null, versionId: null, no: '', groupId: byName(b.state.groups, group).id, name: `${b.state.demands[demandId].name}${phase}`, scope: '', needBy: null, pd, ...more, targetIds,
  }] }));
  const made = list(b.state.tasks).filter((one) => !had.has(one.id));
  assert.equal(made.length, 1, '一行分工只出一条任务');
  return made[0];
}

/** 组长分给几个人，第一个是负责人。 */
export const assign = (b: Board, lead: string, taskId: Id, names: string[], set: Json = {}) =>
  b.go(lead, 'task.assign', { taskId }, { people: names.map(b.id), count: names.length, ownerId: b.id(names[0]), ratio: 100, startOn: b.today, ...set });
/** 某人某天排了多少。 */
export const used = (b: Board, name: string, day: Day): number => b.c.pday(b.id(name), day).used;
export const forecast = (b: Board, targetId: Id): Id | null => b.c.target[targetId].forecast;
/** 经理排计划。 */
export const plan1 = (b: Board, targetId: Id, shiftId: Id | null, reason = '', as = '开发经理甲') =>
  b.go(as, 'plan.set', { items: [{ targetId }] }, { items: [{ targetId, shiftId }], reason });
/** 开发 1 做开发，测试 1 接着测，都排到指定的班。 */
export async function chain(b: Board, name: string, trainId: Id, shiftId: Id, dev: number, check: number) {
  const one = await demand(b, name, [[trainId, shiftId]], { rr: `RR-${name}` }), goal = targetOf(b, one.id, trainId);
  const d = await part(b, one.id, '开发', '客户端组', dev), q = await part(b, one.id, '测试', '测试一组', check);
  await assign(b, '开发组长甲', d.id, ['开发 1']);
  await assign(b, '测试组长甲', q.id, ['测试 1']);
  await plan1(b, goal.id, shiftId);
  return { one, goal, dev: d, check: q };
}
