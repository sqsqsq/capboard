// 只读来源的测试共用：示例插件、起一个服务、数一数取到什么。
import example from '../../plugins/example-source.cjs';
import sample from '../../plugins/example-source.json' with { type: 'json' };
import type { Pull, PullArgs } from '../../src/plan/pull.ts';
import type { State } from '../../src/plan/types.ts';
import type { SourceAnswer, SourceProvider } from '../../src/server/source/contract.ts';
import { loadSource } from '../../src/server/source/load.ts';
import { createSourceService, type Asker } from '../../src/server/source/service.ts';

export const plugin = example;
export const asker: Asker = { id: 'se1', name: 'SE 1', empNo: 'V010', request: { headers: { cookie: 'platform=秘密' } } };
export const quiet = {
  log() {
    /* 不看日志 */
  }
};
export const scene = (name: string, more: object = {}): SourceProvider => loadSource(plugin, { scene: name, ...more }, quiet).source!;

/** 演示数据去掉全部单据：还没从来源取到过东西，不知道平台的 RR 号怎么写。改传进来的这一份。 */
export function noDocs(state: State) {
  for (const table of [state.srs, state.ars, state.needs, state.diffs]) for (const no of Object.keys(table)) delete table[no];
  for (const task of Object.values(state.tasks)) Object.assign(task, { srNo: null, arNos: [] });
  Object.assign(state.refresh, { last: null, at: {}, runs: [], gaps: [] });
}

type LogRow = { event: string } & Record<string, unknown>;
export function serve(source: SourceProvider | undefined, totalMs?: number) {
  const logs: LogRow[] = [];
  const service = createSourceService({
    source, totalMs,
    now: () => '2027-03-04T09:00:00+08:00',
    today: () => '2027-03-04',
    log: (event, details) => logs.push({ event, ...details })
  });
  return { service, logs };
}
export const vers = (...list: [string, string][]): PullArgs => ({
  vers: list.map(([name, no]) => ({ comp: { id: null, name }, ver: { id: null, no }, text: `${name} ${no}` }))
});
export const size = (q: Pull) => [q.rr.size, q.sr.size, q.ar.size];
export const MARCH = {
  A: vers(['IOSForA', '1.0.10.300'], ['AndroidForB', '2.0.30.300'], ['CloudE', '1.0.199.399']),
  B: vers(['AndroidForC', '2.0.30.300'], ['CloudE', '1.0.199.399']),
  C: vers(['WearForD', '3.0.30.300'], ['CloudF', '2.3.4.5']),
};

/** 平台上的一条单据，写法照契约第 5 节。 */
export interface Paper {
  type: string;
  no: string;
  name?: string;
  parent?: string | null;
  id?: string;
  project?: string;
  component?: { id?: string | null; name: string };
  version?: { id?: string | null; name: string } | null;
  developers?: { name: string; empNo?: string }[];
  testers?: { name: string; empNo?: string }[];
  work?: { value: number; unit?: string; kind?: string };
  planDate?: string;
}
/** 样例改几处再当来源：平台上变了、少给字段，都从这里来。 */
export const papers = (edit: (paper: Paper) => Paper | null = (paper) => paper): Paper[] => structuredClone(
  sample.items as Paper[]
).flatMap((paper) => edit(paper) ?? []);
/** 平台的 RR 号没有横线，如 RR9001。 */
export const noDash = (list: Paper[]): Paper[] => list.map((paper) => ({
  ...paper,
  no: paper.type === 'RR' ? paper.no.replace('-', '') : paper.no,
  ...(paper.type === 'SR' && paper.parent ? { parent: paper.parent.replace('-', '') } : {})
}));
export const fileOf = (items: readonly object[]) => Buffer.from(JSON.stringify({ items, versions: sample.versions }));
/** 一次给全的来源，不翻页。 */
export function flat(list: Paper[]): SourceProvider {
  const give = (items: Paper[]): SourceAnswer => (items.length ? { status: 'complete', items } : { status: 'unknown' });
  const under = (type: string, parent: string) => give(list.filter((paper) => paper.type === type && paper.parent === parent));
  const docs = list.filter((paper) => paper.type !== 'RR');
  return {
    name: '一次给全',
    getRR: ({ no }) => give(list.filter((paper) => paper.no === no)),
    listSR: ({ rr }) => under('SR', rr),
    listAR: ({ sr }) => under('AR', sr),
    getItems: ({ nos }) => give(docs.filter((paper) => nos.includes(paper.no))),
    findByVersion: ({ component, version }) => give(
      docs.filter((paper) => paper.component?.name === component.name && paper.version?.name === version.name)
    ),
  };
}
