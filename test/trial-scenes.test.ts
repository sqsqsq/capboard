// 切换演示场景：数据、日子、身份一起换，开着的页面跟着换，重启还在；正式实例没有这回事。
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { test, type TestContext } from 'node:test';
import { sceneData, store as demo } from '../src/demo/store.ts';
import { SQLiteStore } from '../src/data/sqlite-store.ts';
import { readConfig } from '../src/server/config.ts';
import { keepDay, trialOf } from '../src/server/start.ts';
import { startServer, tempDir, TODAY } from './support/server.ts';
import { startPages } from './support/pages.ts';
import { createClock } from '../src/server/clock.ts';

/** 照 serve 接上切换场景。库、时钟和测试服务端是同一份 */
async function withTrial(s: Awaited<ReturnType<typeof startServer>>) {
  let day: string | undefined = TODAY;
  const clock = { ...createClock(TODAY), fix: (to?: string) => { const was = day; day = to; s.setDay(to!); return was; } };
  clock.today = () => day!;
  clock.now = () => createClock(day).now();
  // 换库的那一份开着自己的连接，restart 以后照样能用
  const store = await SQLiteStore.open(s.path, clock);
  await keepDay(store, clock);
  const trial = await trialOf(store, clock, join(s.dir, 'backups'));
  return { trial, close: () => store.close() };
}
/** 手上是哪一份数据，和网页一样写在请求头里 */
const markOf = async (s: Awaited<ReturnType<typeof startServer>>): Promise<string> => (await s.call('/session')).body.mark;
const holding = (mark: string) => ({ headers: { 'X-Capboard-Data': mark } });
const swap = async (s: Awaited<ReturnType<typeof startServer>>, id: string, mark?: string) =>
  s.call('/scene', undefined, { id }, holding(mark ?? await markOf(s)));
const leave = (day: string) => ({ personId: 'dev1', from: day, to: day, why: '年假' });
const setup = async (t: TestContext, s: Awaited<ReturnType<typeof startServer>>) => {
  const { trial, close } = await withTrial(s);
  await s.restart({ instance: '体验', trial });
  t.after(close);
};

test('A34 切换演示场景：六个起点的数据、日子、身份都对，换以前先备份，重启还在', async (t) => {
  const s = await startServer(t);
  await setup(t, s);
  for (const id of ['h1', 'h3', 'h4', 'h2', 'h5', 'h6']) {
    const want = structuredClone(sceneData(id));
    const { status, body, headers } = await swap(s, id);
    assert.deepEqual([status, body], [200, { me: want.me }], id);
    assert.match(headers.get('set-cookie')!, new RegExp(`=${want.me};`));
    const got = await s.state(want.me);
    assert.deepEqual([got.today, got.me], [want.state.today, want.me], id);
    for (const part of ['tasks', 'targets', 'shifts', 'people', 'trains'] as const) assert.deepEqual(got.state[part], JSON.parse(JSON.stringify(want.state[part])), `${id} ${part}`);
    assert.equal((await s.call('/session', want.me)).body.scene, id);
  }
  assert.equal((await readdir(join(s.dir, 'backups'))).length, 6);
  assert.equal((await s.call('/audit', 'dm')).body.upgradedOn, null, '换过起点不算升级');

  // 换到封版日，办一件事再重启：起点、日子、办的事都在
  await swap(s, 'h2');
  const { version, mark } = await s.state('dm');
  assert.equal((await s.call('/act/leave.add', 'dla', { baseVersion: version, payload: leave('2027-03-16') }, holding(mark))).status, 200);
  const before = await s.state('dm');
  s.setDay(TODAY);
  await setup(t, s);
  const after = await s.state('dm');
  assert.deepEqual([after.today, after.mark, after.version, after.state], ['2027-03-15', before.mark, before.version, before.state]);
  assert.equal((await s.call('/session')).body.scene, 'h2');
});

test('A34 换之前打开的存不进新场景：版本号碰巧相同也不行，已经发出还没到的也不行', async (t) => {
  const s = await startServer(t);
  await setup(t, s);
  const { version, mark } = await s.state('dm');
  const save = (baseVersion: number, held?: string) =>
    s.call('/act/leave.add', 'dla', { baseVersion, payload: leave('2027-03-10') }, held ? holding(held) : {});

  // 已经发出、内容还没到齐：版本号写成换完以后的那一个，只有标识认得出
  let finish!: () => void;
  const text = JSON.stringify({ baseVersion: version + 1, payload: leave('2027-03-10') });
  const body = new ReadableStream({
    start(to) {
      to.enqueue(Buffer.from(text.slice(0, 10)));
      finish = () => { to.enqueue(Buffer.from(text.slice(10))); to.close(); };
    }
  });
  const late = fetch(`${s.origin}/api/v2/act/leave.add`, {
    method: 'POST', body, duplex: 'half',
    headers: { ...s.headers('dla'), 'Content-Type': 'application/json', ...holding(mark).headers }
  } as RequestInit);
  await s.waitFor(() => !!finish);
  await new Promise((go) => setTimeout(go, 100));
  assert.equal((await swap(s, 'h5')).status, 200);
  const now = await s.state('dm');
  assert.deepEqual([now.version, now.mark === mark], [version + 1, false]);
  finish();
  const answer = await late;
  assert.deepEqual([answer.status, (await answer.json()).error.code], [409, 'DATA_CHANGED']);

  // 版本号和现在的一样，标识是旧的，或者没带
  for (const held of [mark, undefined]) {
    const { status, body } = await save(now.version, held);
    assert.deepEqual([status, body.error.code], [409, 'DATA_CHANGED']);
    assert.match(body.error.message, /没有保存。请重新打开/);
  }
  for (const [path, sent] of [['/notices/read', {}], ['/scene', { id: 'h1' }], ['/import/apply?name=a.xlsx', {}], ['/source/rr', {}]] as const)
    assert.equal((await s.call(path, 'dla', sent, holding(mark))).body.error.code, 'DATA_CHANGED', path);
  for (const path of ['/logs?kind=task&id=K104', '/audit', '/notices'])
    assert.equal((await s.call(path, 'dla', undefined, holding(mark))).status, 409, path);
  // 增量：版本号对得上也给整份，不把两份数据的改动混在一起
  const more = (held: string) => s.call(`/state?since=${now.version}`, 'dm', undefined, holding(held));
  assert.deepEqual([(await more(mark)).body.mark, (await more(now.mark)).body.state], [now.mark, undefined]);
  assert.deepEqual((await s.state('dm')).state, now.state);

  assert.equal((await save(now.version, now.mark)).status, 200);
});

test('A34 和保存排一个队；两个人同时切换只换一次；没有的场景不换', async (t) => {
  const s = await startServer(t);
  await setup(t, s);
  const { version, mark } = await s.state('dm');
  const [saved, swapped] = await Promise.all([
    s.call('/act/leave.add', 'dla', { baseVersion: version, payload: leave('2027-03-10') }, holding(mark)),
    swap(s, 'h5', mark)
  ]);
  assert.deepEqual([[200, 409].includes(saved.status), swapped.status], [true, 200]);
  const now = await s.state('dm');
  assert.deepEqual(now.state.people.dev1.leaves, sceneData('h5').state.people.dev1.leaves);
  const both = await Promise.all([swap(s, 'h1', now.mark), swap(s, 'h2', now.mark)]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
  assert.equal((await swap(s, 'nope')).status, 404);
});

test('A34 备份没成功就不替换，写明原因，数据和日子都不动', async (t) => {
  const s = await startServer(t);
  await setup(t, s);
  // 备份目录的位置上有一个同名文件，建不了目录
  await writeFile(join(s.dir, 'backups'), '');
  const before = await s.state('dm');
  const { status, body } = await swap(s, 'h2');
  assert.deepEqual([status, body.error.code], [422, 'BACKUP_FAILED']);
  assert.match(body.error.message, /^没有切换，数据保持原样：切换前的备份没有成功（.*backups.*）$/);
  assert.deepEqual(await s.state('dm'), before);
});

test('A34 三样都开着才有：配置写错启动时报错，旧的体验配置不开', async (t) => {
  const file = join(await tempDir(t), 'one.json');
  const read = async (config: object) => {
    await writeFile(file, JSON.stringify(config));
    return readConfig(file, file);
  };
  assert.equal((await read({ instance: '体验', demo: true })).scenes, false);
  assert.equal((await read({ instance: '体验', demo: true, scenes: true })).scenes, true);
  for (const config of [{ scenes: true }, { instance: '体验', scenes: true }, { instance: '体验', demo: false, scenes: true }])
    await assert.rejects(read(config), /scenes（切换演示场景）.*instance 为体验、demo 为 true/);
  await assert.rejects(read({ instance: '体验', demo: true, scenes: 'yes' }), /scenes 请填 true 或 false/);
});

test('A34 切换以后去掉 scenes 重启：日子还跟着数据，没有按钮和接口；reset-demo 以后回到配置的日子', { timeout: 60_000 }, async (t) => {
  let stop = async () => {};
  const dir = await tempDir(t, () => stop()), file = join(dir, 'one.json');
  const command = (name: string) => ['--experimental-strip-types', resolve('src/server/index.ts'), name, '--config', file];
  /** 真的 serve：停掉上一个，照这份配置再起 */
  const serve = async (more: object) => {
    await stop();
    await writeFile(file, JSON.stringify({ instance: '体验', server: { port: 0 }, data: { dir: './data' }, clock: { fixedToday: TODAY }, demo: true, ...more }));
    const child = spawn(process.execPath, command('serve'), { stdio: ['ignore', 'pipe', 'ignore'] }), exit = once(child, 'exit');
    stop = async () => { child.kill(); await exit; };
    let said = '';
    child.stdout.on('data', (part) => { said += part; });
    while (!/已启动：.*\n/.test(said)) await Promise.race([once(child.stdout, 'data'), exit.then(() => { throw new Error(`没有启动：${said}`); })]);
    const root = `${said.match(/http:\S+/)![0]}/api/v2`;
    const get = async (path: string) => (await fetch(`${root}/${path}`)).json();
    const { scenes, mark } = await get('session'), { today } = await get('state');
    const go = async (id: string) => (await fetch(`${root}/scene`, {
      method: 'POST', body: JSON.stringify({ id }), headers: { 'Content-Type': 'application/json', ...holding(mark).headers }
    })).status;
    return { scenes: !!scenes, today, go, said: () => said };
  };
  const on = await serve({ scenes: true });
  assert.deepEqual([on.scenes, on.today, await on.go('h2')], [true, TODAY, 200]);
  const off = await serve({});
  assert.deepEqual([off.scenes, off.today, await off.go('h1')], [false, '2027-03-15', 404]);
  assert.match(off.said(), /数据是演示场景“封版日，五列火车”，今天按 2027-03-15 算/);
  await stop();
  await promisify(execFile)(process.execPath, command('reset-demo'));
  const again = await serve({});
  assert.deepEqual([again.today, /演示场景/.test(again.said())], [TODAY, false]);
});

test('A38 今天的每个名字，从哪个页签、点开着什么都点得开：有安排的打开安排，没有的切到“今天跟进”，那一行连按钮都在', { timeout: 120_000 }, async (t) => {
  const pages = await startPages(t), { server: s } = pages;
  await setup(t, s);
  const home = () => pages.go('#/home'), press = (k: string) => (home().all('button', ({ props }) => props['data-k'] === k || props.id === k)[0]!.props.onClick as () => void)();
  let [opened, shown] = [0, 0];
  for (const { id } of demo.scenes()) {
    await swap(s, id);
    await pages.as('dm');
    const { people } = pages.store.state;
    for (const p of Object.values(people).filter((one) => one.roles.includes('开发经理'))) {
      await pages.as(p.id);
      pages.U.fresh();
      const names = home().all('button', ({ props }) => String(props['data-k']).startsWith('name:')).map((b) => [String(b.props['data-k']), b.all('span')[0]!.text] as const);
      const from = names.length ? home().all('button', ({ props }) => props.role === 'tab' || /^(shift|train|off):/.test(String(props['data-k']))).map(({ props }) => String(props.id ?? props['data-k'])) : [];
      // 页面还没重画就清空了，接着又写一次：不缺东西
      const [tab] = home().all('button', ({ props }) => props.role === 'tab');
      if (tab) {
        pages.U.fresh();
        (tab.props.onClick as () => void)();
        home();
      }
      // 三个页签都走，点开的内容每种走一个
      const some = [...from.filter((k) => k.startsWith('bs-tab')), ...['shift', 'train', 'off'].flatMap((w) => from.find((k) => k.startsWith(`${w}:`)) ?? [])];
      for (const [name, title] of names) for (const k of some) {
        pages.U.fresh();
        press(k);
        press(name);
        const low = home().all('div', ({ props }) => props.class === 'bs-low')[0]!, head = low.all('h2')[0];
        if (head) {
          opened++;
          assert.equal(head.text, title, `${id} ${p.name} ${k}`);
          continue;
        }
        shown++;
        assert.match(low.all('button', ({ props }) => props['aria-selected'] === true)[0]!.text, /^今天跟进/);
        const row = low.all('li', ({ props }) => `name:${props['data-row']}` === name)[0]!;
        assert.ok(row.text.includes(title) && row.can.length > 0, `${id} ${p.name} ${k} ${title}`);
      }
    }
  }
  assert.ok(opened > 20 && shown > 5, String([opened, shown]));
});

test('A34 开着的页面定时取数时发现换过，整份重取，旧的一样不留', async (t) => {
  const pages = await startPages(t), { server: s, client } = pages;
  await setup(t, s);
  await pages.as('dla');
  pages.U.open('leave.add', { personId: 'dev1' });
  await swap(s, 'h2');
  // 换完还没取到新的就保存：没存进去，抽屉留着写明原因
  const tried = await client.commit('leave.add', leave('2027-03-16'));
  assert.deepEqual([tried.ok, tried.trouble?.title], [false, '看板数据已整体更换']);
  assert.equal(pages.U.drawers().length, 1);
  await client.pull();
  const want = sceneData('h2').state;
  assert.deepEqual([client.today(), client.session().me, client.session().scene], [want.today, 'dla', 'h2']);
  assert.deepEqual(pages.store.state.tasks, JSON.parse(JSON.stringify(want.tasks)));
  assert.equal(pages.U.drawers().length, 0, '照旧数据开的抽屉收掉');
  assert.equal(client.news()[0].title, '封版日，五列火车');
  // 换回去再回来，也认得出
  await swap(s, 's0');
  await client.pull();
  assert.equal(client.today(), TODAY);
});

test('A34 切换演示场景的面板：两组起点，标出现在是哪个；正式实例没有接口也没有按钮', async (t) => {
  const pages = await startPages(t), { server: s, client } = pages;
  const top = () => pages.paint(pages.SceneBtn).can;
  await pages.as('dm');
  assert.deepEqual(top(), []);
  assert.equal((await s.call('/scene', 'dm', { id: 'h1' })).status, 404);
  assert.equal(client.session().scenes, undefined);
  // 配错了、给了 trial 也不认
  const { trial, close } = await withTrial(s);
  t.after(close);
  await s.restart({ instance: '正式', trial });
  assert.equal((await s.call('/scene', 'dm', { id: 'h1' })).status, 404);
  await s.restart({ instance: '体验', trial });
  await swap(s, 'h4');
  await pages.as('dm');
  assert.deepEqual(top(), ['切换演示场景']);
  const text = pages.form('scene.pick', {}).text;
  assert.match(text, /^[\s\S]*开发经理首页\n四列火车并行[\s\S]*已请人提前，今天要有结果当前[\s\S]*其他场景（17 个）/);
});
