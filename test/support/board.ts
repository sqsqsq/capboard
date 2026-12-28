// 一个接着来源的看板：查一次、引入、存下来，来源可以换。
import assert from 'node:assert/strict';
import { sceneData } from '../../src/demo/store.ts';
import { act, simulate } from '../../src/plan/act.ts';
import { calc } from '../../src/plan/calc.ts';
import { applyChanges, diffState, type Change } from '../../src/plan/changes.ts';
import { within, type Ctx } from '../../src/plan/ctx.ts';
import { unpackPull, type PullWire } from '../../src/plan/pull.ts';
import { source as X } from '../../src/plan/source.ts';
import type { State } from '../../src/plan/types.ts';
import type { SourceProvider } from '../../src/server/source/contract.ts';
import { asker, fileOf, noDocs, serve } from './source.ts';

export const start = sceneData('m1').state;
export type Body = Record<string, unknown>;

/** 一个看板：查、办、存。存的是 JSON 再读出来的改动，和服务端写入一样。 */
export function board(source: SourceProvider | undefined, { on = true, me: who = 'se1', bare = false, from = start } = {}) {
  let state: State = { ...structuredClone(from), sourceOn: on };
  if (bare) noDocs(state);
  let { service } = serve(source);
  const ctx = (): Ctx => ({ state, me: state.people[who], platform: service.platform, pulls: service.pullsOf(who) });
  const how = () => ({ ctx: ctx(), asker: { ...asker, id: who } });
  const save = (type: string, payload: object, pull?: PullWire, set: object = {}) => within(ctx(), () => {
    const given = { ...payload, ...(pull ? { pullId: pull.id } : {}) };
    const result = simulate(type, { ...act.form(type, given).vals, ...set }, state.people[who], true);
    if (!result.ok) assert.fail(`${type} 没过：${JSON.stringify(result.errors)}`);
    state = applyChanges(state, JSON.parse(JSON.stringify(diffState(state, result.state))) as Change[]);
    logs.push(...result.logs.map(({ text }) => text));
    return result.receipt as { title: string; changes: string[] };
  });
  const logs: string[] = [];
  return {
    get state() { return state; },
    logs, ctx,
    preview: (type: string, payload: object, pull?: PullWire) => within(ctx(), () => {
      const given = { ...payload, ...(pull ? { pullId: pull.id } : {}) };
      return act.preview(type, { ...act.form(type, given).vals });
    }),
    can: (type: string, payload: object = {}, as = who) => within({ ...ctx(), me: state.people[as] }, () => act.can(type, payload)),
    swap(next: SourceProvider) { ({ service } = serve(next)); },
    // 网页拿到的是 JSON 再读出来的
    query: async (kind: string, body: Body): Promise<PullWire> => JSON.parse(JSON.stringify(await service.query(kind, body, how()))),
    file: (list: object[], use: 'import' | 'refresh' = 'import') => service.file('单据.json', fileOf(list), use, how()),
    save,
    async bring(type: string, kind: string, body: Body, set?: object) {
      const pull = await service.query(kind, body, how());
      return save(type, kind === 'rr' ? { rrNo: body.no } : body, pull, set);
    },
    rr: (wire: PullWire) => within(ctx(), () => X.lookupRR(calc(state), unpackPull(wire))),
    versions: (wire: PullWire) => within(ctx(), () => X.lookupVersions(calc(state), unpackPull(wire))),
    /** 需求、SR、AR、没取消的任务各几条。 */
    count: () => [state.demands, state.srs, state.ars]
      .map((table) => Object.keys(table).length)
      .concat(Object.values(state.tasks).filter((task) => task.state !== '已取消').length),
  };
}
