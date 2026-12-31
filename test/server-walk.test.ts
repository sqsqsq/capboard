import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { data } from '../src/demo/data.ts';
import { act as demo, start, store as demoStore } from '../src/demo/store.ts';
import { act } from '../src/plan/act.ts';
import { applyChanges, type Change } from '../src/plan/changes.ts';
import { now, within, type Ctx } from '../src/plan/ctx.ts';
import { defs } from '../src/plan/registry.ts';
import type { State } from '../src/plan/types.ts';
import { freeze } from '../src/server/daily.ts';
import type { AppOptions } from '../src/server/http.ts';
import { startWith } from '../src/server/world.ts';
import { BAD, fresh, go, talk } from './support/plan-check.ts';
import { EACH } from './support/plan-samples.ts';
import { startServer, type TestServer } from './support/server.ts';

type Values = Record<string, any>;
/** 当时接的来源和查到的结果。来源本身怎么查另有测试，这里照用人看过的那一份。 */
type Seen = Pick<Ctx, 'pulls' | 'platform'>;
interface Step { as?: string; type?: string; payload?: Values; to?: string; seen?: Seen }

/** 演示主线走一遍，记下谁、办了什么、交上去的是什么。 */
function record(): Step[] {
  start();
  const steps: Step[] = [];
  const { commit } = demo;
  const { advanceTo } = demoStore;
  demo.commit = (type, payload) => {
    const { pulls, platform } = now();
    const step: Step = { as: demoStore.person().id, type, payload: structuredClone(payload), seen: { pulls, platform } };
    const result = commit(type, payload);
    if (result.ok) steps.push(step);
    return result;
  };
  demoStore.advanceTo = (to) => {
    steps.push({ to });
    return advanceTo(to);
  };
  try {
    demoStore.loadScene('end');
  } finally {
    demo.commit = commit;
    demoStore.advanceTo = advanceTo;
  }
  return steps;
}

/** 给人看的字里不该露出来的：没换写法的日子、没填上的格子。 */
const ODD = /\d{4}-\d{2}-\d{2}|undefined|null|NaN|\[object|（）|“”|。。|，，/;
/** H-58：旧叫法、口语写法也不行，用户自己填的字除外。 */
const wrong = (text: string) => ODD.test(text) || BAD.test(text) || talk(text);
/** 走过的通知都是哪些种类，各留一条。 */
const kinds = new Map<string, string>();
/** H-47：同一次改动，一个人只收一条，自己改的不通知自己。H-54：回执和通知的字写得全。 */
async function told(
  s: TestServer,
  type: string,
  as: string,
  { notices, receipt }: { notices: { to: string }[]; receipt: { title: string; changes?: string[] } }
) {
  const to = notices.map((one) => one.to);
  assert.deepEqual([type, to], [type, [...new Set(to)].filter((id) => id !== as)]);
  const inbox = await Promise.all(to.map(async (id) => (await s.store.listNotifications(id))[0]));
  for (const { kind, title } of inbox) kinds.set(kind, title);
  const texts = [receipt.title, ...receipt.changes ?? [], ...inbox.flatMap(({ title, body }) => [title, body])];
  assert.deepEqual([type, texts.filter(wrong)], [type, []]);
}

/** 起一个服务、一个一路套增量的网页，最后比四份：服务端内存里的、重启后重放的、网页增量套出来的、网页重新全量取的。 */
async function lane(t: TestContext, scene: string) {
  let seen: Seen = {};
  const source = { get platform() { return seen.platform; }, pullsOf: () => seen.pulls } as unknown as AppOptions['source'];
  const s = await startServer(t, {
    scene,
    today: scene === 's0' ? undefined : (demoStore.loadScene(scene), demoStore.today()),
    options: { source }
  });
  // 看的人一直是管理员：什么都看得到，才能和内存里的逐字比
  const first = await s.state('adm');
  let mine: State = first.state, version: number = first.version;
  /** 网页隔一会儿拉一次。 */
  async function follow(): Promise<Change[] | undefined> {
    const { body } = await s.call(`/state?since=${version}`, 'adm');
    mine = body.state ?? { ...applyChanges(mine, body.changes), today: body.today };
    version = body.version;
    return body.changes;
  }
  return {
    s, follow,
    get state() { return mine; },
    set seen(value: Seen) { seen = value; },
    async run(as: string, type: string, payload: Values) {
      const body = await s.done(type, payload, as, version);
      const changes = await follow();
      await told(s, type, as, body);
      // 办事的人当场拿到的，和别人随后拉到的是同一份
      if (as === 'adm' && changes) assert.deepEqual(body.changes, changes);
      return body;
    },
    async compare() {
      const memory = JSON.stringify((await s.app.worlds.now()).state);
      assert.equal(JSON.stringify((await s.state('adm')).state), memory, '网页重新全量取的');
      assert.equal(JSON.stringify(mine), memory, '网页一路增量套出来的');
      await s.restart();
      assert.equal(JSON.stringify((await s.app.worlds.now()).state), memory, '重启后重放的');
    },
  };
}

const steps = record();

test('L2 L3 H-58 A-19 X-01 H-47 H-54 演示主线从接口办一遍，从提需求到上车发布：内存、重启重放、网页增量、网页全量四份一样', async (t) => {
  const web = await lane(t, 's0');
  // 用词检查要认得出哪些是用户自己填的，从走完的演示数据里找
  demoStore.loadScene('end');
  for (const { to, as, type, payload, seen } of steps) {
    if (to) {
      // 演示里一天一天推，服务端也一天一天来
      for (let day = web.state.today; day < to;) {
        day = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
        web.s.setDay(day);
        await web.follow();
      }
    } else if (type) {
      web.seen = seen!;
      await web.run(as!, type, payload!);
    }
  }
  await web.compare();
  const { rows, total } = (await web.s.call('/audit?limit=200', 'adm')).body;
  assert.equal(rows.length, total);
  // 改前改后是用户填的内容，只看是哪个对象、哪一格
  const lines = rows.flatMap((row: any) => [row.title, ...row.effect, ...row.changes.flatMap((one: any) => [one.name, one.label])]);
  assert.deepEqual([...new Set<string>(lines)].filter((text) => text && wrong(text)), []);
  // 一路办下来真的有这几步：提需求、拆任务、接单、排期、分配、开始、提测、退回、测试通过、上车、发布
  const done = new Set(steps.map(({ type }) => type));
  for (const type of [
    'demand.create', 'work.split', 'work.reply', 'plan.set', 'task.assign', 'task.start', 'task.finish',
    'test.reject', 'fix.confirm', 'test.pass', 'shift.board', 'shift.release'
  ]) assert.ok(done.has(type), type);
  const { targets } = web.state;
  assert.deepEqual([targets.T9.released?.shiftId, targets.T31.board?.shiftId], ['am-9.3', 'im-9.1']);
});

/** 核心测试里每种操作有一行样例。照样例在演示里办一遍，记下办之前的数据、交上去的内容、办完的样子。 */
const samples = EACH as unknown as Record<string, [open: Values | (() => Values), set?: Values | ((form: Values) => Values)]>;
interface Sample { before: State; payload: Values; seen: Seen; after: State }
function sample(type: string): Sample {
  fresh(undefined, undefined);
  let last: Sample | undefined;
  const { commit } = demo;
  demo.commit = (kind, payload) => {
    const { pulls, platform } = now();
    const before = structuredClone(demoStore.state);
    const result = commit(kind, payload);
    if (kind === type)
      last = { before, payload: structuredClone(payload) as Values, seen: { pulls, platform }, after: structuredClone(demoStore.state) };
    return result;
  };
  try {
    const [open, set = {}] = samples[type];
    go('adm', type, typeof open === 'function' ? open() : open, set);
  } finally {
    demo.commit = commit;
  }
  return last!;
}

/** 等级不够、不归他管的人从接口办：页面上怎么说，接口就怎么拦，什么都不存。返回试了几个人。 */
async function refused(s: TestServer, type: string, { before, payload }: Sample, version: number) {
  const seen = new Set<string>();
  for (const me of Object.values(before.people)) {
    const can = within({ state: before, me }, () => act.can(type, payload));
    if (can.ok || !['level', 'role', 'train', 'group'].includes(can.code ?? '') || seen.has(can.code!)) continue;
    seen.add(can.code!);
    const { status, body } = await s.act(type, payload, me.id, version);
    assert.deepEqual([type, me.id, status, body.error?.details.need], [type, me.id, 403, can.need]);
    assert.ok(body.error.message.startsWith(can.reason) && !wrong(body.error.message), `${type}：${body.error.message}`);
  }
  // 演示里每个人至少 1 级，要 1 级的都办得了
  const { need } = within({ state: before, me: before.people.adm }, () => act.can(type, payload));
  assert.ok(seen.size || need <= 1, `${type}：要 ${need} 级，却没有人被拦`);
  assert.equal(await s.store.currentVersion(), version);
}

test('F-58 A-19 A-15 A-23 H-54 每种操作从接口各办一遍：等级不够的拦下，够的先预览再存、和核心自己办的一样，四份也一样', async (t) => {
  // 工号要从会话里认，只能走 /join 的三种，不收网页直接传的
  const joins = ['apply.submit', 'apply.withdraw', 'apply.enroll'];
  let seen: Seen = {};
  const source = { get platform() { return seen.platform; }, pullsOf: () => seen.pulls } as unknown as AppOptions['source'];
  const s = await startServer(t, { options: { source } });
  const memory = async () => JSON.stringify((await s.app.worlds.now()).state);
  const failed: string[] = [], blank: string[] = [];
  for (const type of Object.keys(defs)) {
    const one = sample(type);
    seen = one.seen;
    const at = `${one.before.today}T10:00:00+08:00`;
    await s.store.reset(startWith(one.before, at, '样例'));
    // 更正过去的事要重算那几天的冻结，先得有
    if (type.startsWith('past.')) {
      const days = ['2027-02-22', '2027-02-23', '2027-02-24', '2027-02-25', '2027-02-26', '2027-03-01', '2027-03-02', '2027-03-03'];
      await s.store.commit({ frozen: days.map((day) => [day, { data: freeze(one.before, day), dataVersion: 1, frozenAt: at }]) });
    }
    s.app.worlds.forget();
    s.setDay(one.before.today);
    // 重来以后版本号接着往后排
    const { state, version } = await s.state('adm');
    if (!joins.includes(type)) await refused(s, type, one, version);
    const tried = joins.includes(type) ? null : await s.act(type, one.payload, 'adm', version, true);
    const { status, body } = await s.act(type, one.payload, 'adm', version);
    if (joins.includes(type)) {
      assert.deepEqual([type, status, await s.store.currentVersion()], [type, 404, version]);
      continue;
    }
    if (status === 200) {
      await told(s, type, 'adm', body);
      // 改动记录里每条都说得出做了什么，不留只有标题的
      const [row] = (await s.call('/audit?limit=1', 'adm')).body.rows;
      if (row && !row.lines.length && !row.changes.length && !row.effect.length) blank.push(type);
    }
    else {
      failed.push(`${type}：${status} ${JSON.stringify(body).slice(0, 400)}`);
      continue;
    }
    // 预览过的和存下来的是同一份，预览时什么都没存（存了的话上面那次会 409）
    const same = ({ changes, receipt, notices }: typeof body) => [type, changes, receipt, notices];
    assert.deepEqual(same(tried!.body), same(body));
    const now_ = await memory();
    assert.equal(JSON.stringify(applyChanges(one.before, body.changes)), JSON.stringify(one.after), `${type}：和核心自己办的`);
    // 能看到什么变了的（改等级、改角色），增量说不清，给的是全量
    const more = (await s.call(`/state?since=${version}`, 'adm')).body;
    assert.equal(JSON.stringify(more.state ?? applyChanges(state, more.changes)), now_, `${type}：网页增量套出来的`);
    assert.equal(JSON.stringify((await s.state('adm')).state), now_, `${type}：网页重新全量取的`);
    await s.restart();
    assert.equal(await memory(), now_, `${type}：重启后重放的`);
  }
  assert.deepEqual([failed, blank], [[], []]);
});

test('O-11 通知的种类：1.2.0 有的词照旧用，不是操作的名字；每一种都有操作真的发出来', () => {
  assert.deepEqual(
    [...kinds.keys()].sort(),
    [
      'assign-changed', 'boarded', 'card-changed', 'delay', 'item-accepted', 'item-closed', 'item-new', 'join-result', 'not-boarded',
      'notice', 'overload', 'ready', 'released', 'returned', 'rework', 'source-changed', 'to-board', 'train-changed', 'train-dates',
      'work-reply'
    ]
  );
  // 同一次操作带出来的几件事，各是各的种类
  const { boarded, 'not-boarded': missed, 'train-changed': moved } = Object.fromEntries(kinds);
  assert.match(boarded, /上车/);
  assert.match(missed, /^本班未上车/);
  assert.match(moved, /^预计班次变化|^计划已调整|^交付目标已/);
});
