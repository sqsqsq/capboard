import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { now } from '../src/plan/ctx.ts';
import * as web from '../src/web/client.ts';

/* 假的服务端：只管协议。规则对不对由服务端和核心的测试守 */
type Reply = { status?: number; body: unknown; build?: string } | 'down';
let routes: Record<string, (body: any, query: URLSearchParams) => Reply>,
  seen: { path: string; body: any }[],
  me: string | null,
  version: number,
  tasks: Record<string, any>,
  edits: any[],
  build: string;
const act = (seq: number, by: string, title: string, changes: any[], saveId?: string) => ({
  seq, saveId,
  at: '2027-03-01T10:21:00+08:00',
  by,
  byName: by === 'dm' ? '开发经理甲' : '开发 1',
  title, changes
});
const save = (by: string, title: string, id: string, field: string, after: any, saveId?: string) => {
  const change = { key: `tasks/${id}`, field, before: tasks[id][field], after };
  tasks = { ...tasks, [id]: { ...tasks[id], [field]: after } };
  edits.push(act(++version, by, title, [change], saveId));
  return { version, since: version - 1, receipt: { title, changes: [], next: [], notified: [] }, changes: [change] };
};
const state = () => ({
  v: 2,
  today: '2027-03-01',
  people: { dev1: { id: 'dev1', name: '开发 1', roles: ['开发'] }, dm: { id: 'dm', name: '开发经理甲', roles: ['开发经理'] } },
  tasks
});
const head = () => ({ version, today: '2027-03-01', me, platform: null });
const session = (more = {}) => ({
  account: null,
  me,
  level: 2,
  admin: false,
  apply: null,
  approveFromLevel: null,
  loginMode: { kind: 'pick-person' },
  instance: '正式',
  ...more
});

// 序号不重用，和真的一样
let first = 0;
beforeEach(() => {
  me = 'dev1';
  version = first += 100;
  tasks = { K1: { left: 3, note: '' }, K2: { left: 5 } };
  edits = [];
  seen = [];
  build = '2.0.0 a';
  routes = {
    session: () => ({ body: session() }),
    notices: () => ({ body: { notices: [{ id: String(version), text: '有变化', read: false }] } }),
    state: (_, query) => {
      if (query.get('asOf'))
        return query.get('asOf')! < '2027-02-01'
          ? { status: 422, body: { error: { code: 'VALIDATION_ERROR', message: '这一天还没有升级到 2.0.0', details: {} } } }
          : { body: { ...head(), today: query.get('asOf'), state: { ...state(), today: query.get('asOf') }, past: {} } };
      const since = query.get('since');
      return {
        body: since
          ? { ...head(), changes: edits.filter((x) => x.seq > +since).flatMap((x) => x.changes), acts: edits.filter((x) => x.seq > +since) }
          : { ...head(), state: state(), past: {} }
      };
    },
    'act/task.update': (body) => ({ body: save('dev1', '更新剩余工作量', body.payload.id, 'left', body.payload.left, body.saveId) }),
    audit: () => ({
      body: {
        rows: edits
          .filter((x) => x.by === me)
          .map(
            ({ changes: [one], ...x }) => ({ ...x, effect: ['预计完成日提前'], lines: [], target: { type: 'task', id: one.key.split('/')[1] } })
          )
          .reverse()
      }
    }),
    'notices/read': () => ({ body: { read: true } }),
  };
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const [path, query] = url.replace(/^api\/v2\//, '').split('?'), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    assert.ok(url.startsWith('api/v2/'), '地址必须是相对的，才能放在网关子路径下');
    seen.push({ path, body });
    const got = routes[path](body, new URLSearchParams(query));
    if (got === 'down') throw new TypeError('fetch failed');
    return new Response(typeof got.body === 'string' ? got.body : JSON.stringify(got.body), {
      status: got.status ?? 200,
      headers: { 'X-Capboard-Build': build }
    });
  }) as typeof fetch;
});
afterEach(() => {
  mock.timers.reset();
  web.guard.dirty = () => false;
});
const left = (id = 'K1') => (now().state as any).tasks[id].left;
const error = (status: number, code: string, message: string, details = {}): Reply => ({
  status,
  body: { error: { code, message, details } }
});

test('A-21 H-21 第一次取全量，以后只拿增量；别人改了说得出谁做了什么，自己的不提示', async () => {
  await web.start();
  assert.equal(left(), 3);
  assert.equal(now().me?.name, '开发 1');
  save('dm', '调整剩余工作量', 'K1', 'left', 6);
  await web.pull();
  assert.equal(left(), 6);
  assert.equal(seen.filter((x) => x.path === 'state').length, 2);
  assert.deepEqual(web.news().map((x) => [x.byName, x.title]), [['开发经理甲', '调整剩余工作量']]);
  assert.equal(now().notices?.[0].id, String(version), '版本变了，通知跟着更新');
  web.newsRead();
  assert.deepEqual(web.news(), []);
  const o = await web.commit('task.update', { id: 'K1', left: 2 });
  assert.equal(o.receipt?.title, '更新剩余工作量');
  assert.equal(left(), 2);
  await web.pull();
  assert.deepEqual(web.news(), [], '自己保存的不算别人改了');
});

test('A-06 C-18 E-18 H-37 保存时别人刚改了同一处：先拿最新的，说清谁把什么从几改成几，核对后能再存', async () => {
  await web.start();
  const base = web.version(), other = save('dm', '调整剩余工作量', 'K1', 'left', 6);
  const usual = routes['act/task.update'];
  routes['act/task.update'] = (body) => (
    body.baseVersion < other.version
      ? error(409, 'VERSION_CONFLICT', '改过', {
        conflicts: [{ ...edits[0], lines: [{ name: '任务：接口联调', label: '剩余工作量', before: '3 人天', after: '6 人天' }] }]
      })
      : usual(body, new URLSearchParams())
  );
  const o = await web.commit('task.update', { id: 'K1', left: 2 }, base);
  assert.equal(o.ok, false);
  assert.equal(o.trouble?.code, 'clash');
  assert.deepEqual(o.trouble?.clashes[0].lines, [{ name: '任务：接口联调', label: '剩余工作量', before: '3 人天', after: '6 人天' }]);
  assert.equal(left(), 6, '页面已经是最新的');
  assert.equal((await web.commit('task.update', { id: 'K1', left: 2 })).ok, true);
  assert.equal(left(), 2);
});

test('H-37 只和这一页自己刚保存的撞上：不拿来问人，照最新的再存一次', async () => {
  await web.start();
  const base = web.version(), usual = routes['act/task.update'];
  await web.commit('task.update', { id: 'K1', left: 4 });
  routes['act/task.update'] = (body) => (
    body.baseVersion < version ? error(409, 'VERSION_CONFLICT', '改过', { conflicts: [edits[0]] }) : usual(body, new URLSearchParams())
  );
  assert.equal((await web.commit('task.update', { id: 'K1', left: 1 }, base)).ok, true);
  assert.equal(left(), 1);
});

/** 等核对完：核对每 2 秒问一次，这里把时间拨快 */
const soon = async <T>(p: Promise<T>) => {
  let done = false;
  void p.finally(() => { done = true; });
  while (!done) {
    mock.timers.tick(2_000);
    await new Promise(setImmediate);
  }
  return p;
};
const send = (payload: object) => soon(web.commit('task.update', { ...payload }));

test('连接中断时发出去的保存：连上以后先核对，存上了就给回执，没存上才让人再存，不会存两次', async () => {
  await web.start();
  mock.timers.enable({ apis: ['setTimeout'] });
  const usual = routes['act/task.update'], audit = routes.audit;
  // 其实存上了，只是回答没回来；第一次核对时还没连上
  routes['act/task.update'] = (body, query) => {
    usual(body, query);
    return 'down';
  };
  let tries = 0;
  routes.audit = (body, query) => (tries++ ? audit(body, query) : 'down');
  const saved = await send({ id: 'K1', left: 2 });
  assert.equal(saved.ok, true);
  assert.equal(saved.receipt?.title, '更新剩余工作量');
  assert.deepEqual([left(), tries, web.linkNow().down, web.checking()], [2, 2, false, false]);
  // 没存上
  routes['act/task.update'] = () => 'down';
  const lost = await send({ id: 'K1', left: 1 });
  assert.equal(lost.ok, false);
  assert.match(lost.trouble!.text, /已核对：这次修改没有保存成功/);
  // 查不了：照实说不确定，不说没保存
  routes.audit = () => error(401, 'UNAUTHORIZED', '请先登录');
  assert.equal((await send({ id: 'K1', left: 1 })).trouble?.title, '不确定是否已保存');
});

test('连接中断时，本人正好在另一台设备也保存了：同一条、标题也一样的，也不拿那一次当这一次', async () => {
  await web.start();
  mock.timers.enable({ apis: ['setTimeout'] });
  // 别的任务；同一条任务、别的操作；同一条任务、同一种操作、填的数不一样
  for (const [other, now] of [
    [() => save('dev1', '更新剩余工作量', 'K2', 'left', 1, '另一台-1'), 3],
    [() => save('dev1', '填写说明', 'K1', 'note', '等环境', '另一台-2'), 3],
    [() => save('dev1', '更新剩余工作量', 'K1', 'left', 1, '另一台-3'), 1],
  ] as const) {
    routes['act/task.update'] = () => {
      other();
      return 'down';
    };
    const o = await send({ id: 'K1', left: 9 });
    assert.equal(o.ok, false);
    assert.equal(o.trouble?.title, '不确定是否已保存');
    assert.match(o.trouble!.text, /填写的内容仍保留，请先在“我的操作”中核对/);
    assert.equal(left(), now, '填的 9 没有存上');
  }
});

test('网关给的错误页、断网都算没连上；恢复以后自动消掉', async () => {
  await web.start();
  const usual = routes.state;
  routes.state = () => ({ status: 502, body: '<html>Bad Gateway</html>' });
  await web.pull();
  assert.equal(web.linkNow().down, true);
  assert.equal(left(), 3, '手上的数据还在');
  routes.state = usual;
  await web.pull();
  assert.equal(web.linkNow().down, false);
});

test('H-28 登录过期：填的内容和现在看到的都留着；重新登录同一个人，接着用', async () => {
  await web.start();
  me = null;
  save('dm', '调整剩余工作量', 'K1', 'left', 6);
  await web.pull();
  assert.equal(web.linkNow().lost, 'expired');
  assert.deepEqual([now().me?.id, left()], ['dev1', 3]);
  me = 'dev1';
  await web.pull();
  assert.deepEqual([web.linkNow().lost, left()], [null, 6]);
});

test('E-19 空库还没有人能选；人员导入以后，选身份那里马上有名单，不用刷新页面', async () => {
  me = null;
  let people: object[] = [];
  routes.session = () => ({ body: session({ people }) });
  await web.start();
  assert.deepEqual(web.session().people, []);
  people = [{ id: 'p1', name: '开发 1', roles: ['开发'], group: null }];
  save('', '导入看板数据', 'K1', 'left', 6);
  await web.pull();
  assert.deepEqual(web.session().people, people);
});

test('A-20 别的页面换了身份：有没保存的就停下来说，不拿新身份存旧身份填的；没有就直接换过来', async () => {
  await web.start();
  web.guard.dirty = () => true;
  me = 'dm';
  await web.pull();
  assert.equal(web.linkNow().lost, 'other');
  const o = await web.commit('task.update', { id: 'K1', left: 2 });
  assert.equal(o.trouble?.code, 'old');
  assert.equal(seen.some((x) => x.path.startsWith('act/')), false);
  web.guard.dirty = () => false;
  await web.pull();
  assert.equal(now().me?.id, 'dm');
});

test('O-01 看板升级以后，开着的旧网页知道自己旧了', async () => {
  await web.start();
  assert.equal(web.linkNow().old, false);
  build = '2.0.1 b';
  await web.pull();
  assert.equal(web.linkNow().old, true);
});

test('A-04 A-13 看过去某一天只读：不发保存，回今天还是最新的；看不了的说原因', async () => {
  await web.start();
  await web.goDay('2027-02-20');
  assert.deepEqual([web.pastDay(), (now().state as any).today, (now() as any).asOf], [
    { day: '2027-02-20', old: false },
    '2027-02-20', '2027-02-20'
  ]);
  assert.equal((await web.commit('task.update', { id: 'K1', left: 2 })).trouble?.code, 'past');
  assert.equal(seen.some((x) => x.path.startsWith('act/')), false);
  save('dm', '调整剩余工作量', 'K1', 'left', 6);
  await web.pull();
  assert.equal(web.pastDay()?.day, '2027-02-20', '看过去时来了新数据，不把人拉回今天');
  await web.goDay(null);
  assert.deepEqual([web.pastDay(), left()], [null, 6]);
  await assert.rejects(web.goDay('2027-01-05'), /还没有升级/);
  assert.equal(web.pastDay(), null);
});

test('停用过的那几天还在补记录：说得出是哪几天，补完自动消掉', async () => {
  const usual = routes.state;
  routes.state = (body, query) => {
    const got: any = usual(body, query);
    return { ...got, body: { ...got.body, filling: { from: '2027-02-10', to: '2027-02-26' } } };
  };
  await web.start();
  assert.deepEqual(web.filling(), { from: '2027-02-10', to: '2027-02-26' });
  routes.state = usual;
  version = first += 1;
  await web.pull();
  assert.equal(web.filling(), null);
});

test('H-25 A-20 登录方式和提醒的界线交给核心：只有全量带界线，拿了增量还在', async () => {
  const limits = { freeSoonWorkdays: 10, overload: { windowDays: 28, minDays: 5 } }, full = routes.state;
  routes.state = (body, query) => {
    const reply = full(body, query) as { body: object };
    return query.get('since') ? reply : { body: { ...reply.body, limits } };
  };
  await web.start();
  assert.equal(now().rules, undefined, '选人模式按库里的等级来');
  await web.commit('task.update', { id: 'K1', left: 2 });
  assert.deepEqual((now() as { limits?: object }).limits, limits);
  // 统一账号：谁是管理员由服务配置定，服务端已经把这个角色算进名单
  routes.session = () => ({ body: session({ approveFromLevel: 3 }) });
  routes.state = (body, query) => {
    const reply = full(body, query) as { body: { state: { people: object } } }, { people } = reply.body.state;
    const boss = { id: 'adm', name: '管理员甲', empNo: 'a0001', roles: ['管理员'] };
    return { body: { ...reply.body, state: { ...reply.body.state, people: { ...people, adm: boss } } } };
  };
  await web.start();
  assert.deepEqual(now().rules, { admins: ['a0001'], approveFromLevel: 3 });
});

test('保存没成的每一种都说清出了什么事、下一步怎么办', () => {
  const pick: any = { loginMode: { kind: 'pick-person' } }, unified: any = { loginMode: { kind: 'redirect', url: 'x' }, account: {} };
  const of = (status: number, message: string, details = {}, s = unified) => {
    const t = web.troubleOf(new web.Failed(status, 'X', message, details), s);
    return [t.code, `${t.title}：${t.text}`] as const;
  };
  assert.match(of(401, '请先登录')[1], /^登录已过期：填写的内容仍保留。请重新登录/);
  assert.match(of(401, '请先选身份', {}, pick)[1], /^尚未选择身份/);
  assert.deepEqual(of(403, '需 4 级权限。名单里有开发经理甲'), ['level', '当前身份无法执行此操作：需 4 级权限。名单里有开发经理甲']);
  assert.deepEqual(of(422, '请填写原因'), ['check', '未保存：请填写原因']);
  assert.match(of(410, '已升级')[1], /刷新页面/);
  assert.match(of(404, '没有这条任务')[1], /可能已被移除/);
  assert.match(of(500, '服务端错误，请提供请求编号 R1')[1], /R1.*把请求编号发给管理员/);
  assert.match(of(0, '')[1], /未保存，填写的内容仍保留/);
  assert.equal(of(409, '', { conflicts: [] })[0], 'clash');
});
