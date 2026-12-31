// 去哪：任何对象点过去是哪一页、网址怎么写。网页和通知共用。
import { stateNow, meNow, within, type Ctx } from './ctx.ts';
import type { Id, Link } from './types.ts';

type Params = Record<string, string | null | undefined>;
const demandOf = (contentId?: Id) => stateNow().contents[contentId!]?.demandId;

/** 从“还有几项要办”去清单页的带着它：按那一页的默认范围打开，不让本人上次的筛选挡住要找的 */
export const ANEW: Record<string, string> = { anew: '1' };
/** 对象 → 页名和参数 */
export const pages: Record<string, (id: Id) => [page: string, params: Params]> = {
  demand: (id) => ['demand', { id }],
  train: (id) => ['version/train', { id }],
  shift: (id) => ['version/shift', { id }],
  person: (id) => ['team/person', { id }],
  group: (id) => ['team', { group: id }],
  hand: (id) => ['team/hand', { id }],
  content: (id) => ['demand', { id: demandOf(id) }],
  target: (id) => ['demand', { id: demandOf(stateNow().targets[id]?.contentId), tab: 'plan', target: id }],
  // 自己的任务去“我的任务”，别人的去它那条需求的“工作安排”
  task: (id) => {
    const t = stateNow().tasks[id], me = meNow()?.id;
    return t && me && (t.ownerId === me || t.people.includes(me))
      ? ['mine', { task: id }]
      : ['demand', { id: t?.demandId, tab: 'work', task: id }];
  },
  sr: (no) => ['demand', { id: stateNow().srs[no]?.demandId, tab: 'work', no }],
  ar: (no) => ['demand', { id: stateNow().srs[stateNow().ars[no]?.srNo!]?.demandId, tab: 'work', no }],
};

/** 网址：#/<页名>/<id>/<页签>?筛选 */
export function hrefTo(page: string, { id, tab, ...q }: Params = {}): string {
  const rest = Object.entries(q).filter((e): e is [string, string] => e[1] != null && e[1] !== '');
  const qs = new URLSearchParams(rest).toString();
  return '#/' + [page, id, tab].filter((x): x is string => !!x).map(encodeURI).join('/') + (qs ? '?' + qs : '');
}

/** '#/demand/D12'。任务、目标落在哪条需求、是不是自己的，要看数据和收的人：不在 within 里用时把 who 带上 */
export function hrefOf(link: Link, who?: Pick<Ctx, 'state' | 'me'>): string {
  if (who) return within(who, () => hrefOf(link));
  return 'page' in link ? hrefTo(link.page, link.params) : hrefTo(...pages[link.kind](link.id));
}
