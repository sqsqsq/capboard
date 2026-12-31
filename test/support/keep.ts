// 旧用例补测用的看板：真库、真 HTTP、演示数据。人按编号叫，表单和网页一样先在本机填好再提交。
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { Entry } from '../../src/data/store.ts';
import { act as plan } from '../../src/plan/act.ts';
import { calc } from '../../src/plan/calc.ts';
import { within, type Ctx } from '../../src/plan/ctx.ts';
import { q } from '../../src/plan/query.ts';
import { upgradeState } from '../../src/plan/upgrade.ts';
import type { Calc, Day, Id, Receipt, State } from '../../src/plan/types.ts';
import saved from '../fixtures/upgrade-120.json' with { type: 'json' };
import { config } from './d1.ts';
import type { Pages, Shown } from './pages.ts';
import { BAD, talk } from './plan-check.ts';
import { startServer, type Setup } from './server.ts';

type Json = Record<string, any>;
export type Fill = Json | ((vals: any) => Json);

/** 后面没有单位的数。名称、单号、第几、日期、版本号里的数先去掉。 */
export function bare(state: State, lines: string[]): string[] {
  const names = Object.values(state).flatMap((all) => all && typeof all === 'object' ? Object.values(all).map((one: any) => one?.name ?? one?.no) : [])
    .filter((name) => typeof name === 'string' && /\d/.test(name)).toSorted((a, b) => b.length - a.length);
  return lines.filter((line) => /(?<![\d.])\d+(?:\.\d+)?(?![\d.])(?!\s*(?:→|人|天|个|项|条|班|级|次|%|年|月))/.test(names.reduce((text, name) => text.replaceAll(name, (hit: string, at: number) => (/^\d/.test(hit) && /[\d.]/.test(text[at - 1] ?? '') ? hit : '·')), line)
    .replace(/[A-Z]+-\d+|第 \d+/g, '·').replace(/\d+ 月 \d+(?:[、～]\d+)* 日/g, '·').replace(/\d+(?:[、～]\d+)* 日/g, '·').replace(/\d+\.\d+(?:\.\d+)?(?= →|；|，|。|$)/g, '·')));
}

export async function board(t: TestContext, setup: Setup = {}) {
  const s = await startServer(t, setup);
  let world: Json = {};
  const refresh = async () => { world = (await s.call('/state')).body; };
  const ctx = (who: Id | null) => ({ state: world.state, me: who ? world.state.people[who] : null, past: world.past, logs: [] }) as unknown as Ctx;
  /** 以某人的身份看：页面要的内容都从 q 出。 */
  const see = <T>(who: Id | null, look: (query: any) => T): T => within(ctx(who), () => look(q));
  const form = (who: Id, type: string, payload: Json): Json => within(ctx(who), () => structuredClone(plan.form(type, payload)) as Json);
  const fill = (who: Id, type: string, payload: Json, set: Fill): Json => {
    if (within(ctx(who), () => plan.can(type, payload)).code) return { ...payload, ...typeof set === 'function' ? {} : set };
    const { vals } = form(who, type, payload);
    return { ...payload, ...vals, ...typeof set === 'function' ? set(vals) : set };
  };
  await refresh();
  return {
    s, see, form, fill, refresh,
    get state(): State { return world.state; },
    get c(): Calc { return within(ctx(null), () => calc(world.state)); },
    /** 某人某天排了多少。 */
    used(who: Id, day: Day): number { return this.c.pday(who, day).used; },
    async go(who: Id, type: string, payload: Json = {}, set: Fill = {}): Promise<Receipt & { notices: Json[] }> {
      const body = await s.done(type, fill(who, type, payload, set), who);
      await refresh();
      const { changes, impact } = body.receipt as Receipt;
      assert.deepEqual(bare(world.state, [...changes, ...[impact.tasks, impact.people, impact.targets].flat().map((one) => (one as Json).text ?? '')]), [], '数后面要有单位');
      return { ...body.receipt, notices: body.notices };
    },
    async preview(who: Id, type: string, payload: Json = {}, set: Fill = {}): Promise<Json> {
      const { status, body } = await s.act(type, fill(who, type, payload, set), who, undefined, true);
      assert.equal(status, 200, JSON.stringify(body));
      return body;
    },
    /** 办不成，说得出为什么（也用 2.0.0 的叫法），什么都没写进去。 */
    async no(word: RegExp, who: Id, type: string, payload: Json = {}, set: Fill = {}, status = 422): Promise<Json> {
      const before = await s.store.currentVersion(), got = await s.act(type, fill(who, type, payload, set), who);
      assert.equal(got.status, status, `${type}：${JSON.stringify(got.body)}`);
      const said = JSON.stringify(got.body.error);
      assert.match(said, word);
      const { message, details = {} } = got.body.error, words = [message, ...(details.errors ?? []).map(({ text }: Json) => text), ...details.warnings ?? []].join('；');
      assert.ok(!BAD.test(words) && !talk(words), `用词：${words}`);
      assert.equal(await s.store.currentVersion(), before);
      return got.body.error;
    },
    async to(day: Day): Promise<void> { s.setDay(day); await refresh(); },
    async logs(kind: string, id: Id): Promise<Json[]> { return (await s.call(`/logs?kind=${kind}&id=${id}`)).body.logs; },
    async notices(who: Id): Promise<string[]> { return (await s.call('/notices', who)).body.notices.map((one: Json) => one.text); },
  };
}
export type Board = Awaited<ReturnType<typeof board>>;

/** 1.2.0 的演示数据 D1，升级以后的样子，3 月 4 日。旧用例写死的数大多按它算。人的编号是“姓名:…”。 */
export const d1 = (t: TestContext, day: Day = '2027-03-04') => board(t, {
  data: 'empty', today: day,
  prepare: (state) => Object.assign(state, upgradeState((saved as unknown as { common: Entry[] }).common, config, day).state),
});

/** 画整页外壳：顶栏、提示条、回执和当前这一页。外壳没有单独导出，从 Preact 开始画时记下的那一层接过来。 */
export function shellOf({ U, paint }: Pages): () => Shown {
  type VNode = { type: any; props: any };
  let shell!: VNode;
  assert.throws(() => U.start({ set __k(top: VNode) { shell = top.props.children[0].props.children(); throw new Error('接到了'); } } as object as HTMLElement), /接到了/);
  // 出错时兜底的那一层是类组件，换成直接画里面的
  const plain = (node: any): unknown => {
    if (Array.isArray(node)) return node.map(plain);
    if (node?.type?.prototype?.render) node.type = ({ children }: VNode['props']) => children;
    if (typeof node?.props?.children === 'object') plain(node.props.children);
    return node;
  };
  return () => paint(() => plain(shell.type({})));
}
