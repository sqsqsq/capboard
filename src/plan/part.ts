// 一个人要离开某个组，或者已经离开：最后一天是哪天、手上哪些活要交出去、还担着什么职责。只看，不改。
import { mgrs } from './act.ts';
import * as B from './base.ts';
import { isOpen, type Calc } from './calc.ts';
import { END, ledBy, linksIn } from './crew.ts';
import type { Say } from './say.ts';
import type { Day, HandItem, Handover, Id, Link, Person, State, Task } from './types.ts';

/** 还没有结果的：对方没答复，或者说好了还没到日子 */
export const pending = (i: HandItem): boolean => i.state === '待接收' || i.state === '待生效';
export const handsOf = (s: State): Handover[] => B.list(s.hands ?? {});
/** 这项工作在哪张没结束的单子里。同一项只能在一张里 */
export const handFor = (s: State, taskId: Id): { h: Handover; i: HandItem } | null => {
  for (const h of handsOf(s)) for (const i of h.items) if (i.taskId === taskId && pending(i)) return { h, i };
  return null;
};

/** 组里已经接下的：接了单、排了人或者开了工。换组只能走转交；没接单、已退回的由 SE 改派 */
export const taken = (t: Task): boolean => !!t.groupId && isOpen(t) && (t.state !== '等分配' || t.reply?.how === '接');
/** 还没开工、已经排了人数的，留着几个人的位置。没排过的是 0 */
export const heldFor = (t: Pick<Task, 'state' | 'count' | 'people'>): number => (t.state === '等开始' ? Math.max(t.count || 0, t.people.length) : 0);

/** 替这个组干到哪天，临时支援接得上的连着算。没有离开安排的是 null；已经不在、以后也不再来的是昨天 */
export const stayTo = (p: Person | null | undefined, gid: Id, today: Day): Day | null => {
  let to: Day | null = null;
  for (const [a, b] of linksIn(p, gid).filter(([, b]) => b >= today).sort(([a], [b]) => (a < b ? -1 : 1))) if (to === null || a <= B.addDays(to, 1)) to = B.max(to, b)!;
  return to === null ? B.addDays(today, -1) : to < END ? to : null;
};
/** 这个人在这个组还有哪些没做完的 */
export const worksOf = (s: State, who: Id, gid: Id): Task[] => B.list(s.tasks).filter(t => t.groupId === gid && isOpen(t) && t.state !== '等分配' && t.people.includes(who));
/** 照现在的进度，到 last 那天能不能做完 */
export const doneBy = (c: Calc, t: Task, last: Day): boolean => (e => !!e && e >= c.today && e <= last && !c.guessy(t))(c.task[t.id].end);

export interface Part { groupId: Id; last: Day; list: { t: Task; fine: boolean; had: { h: Handover; i: HandItem } | null }[] }
/** 要离开的每个组各有哪些活。p 可以是改了一半、还没存的样子 */
export const partsOf = (c: Calc, p: Person): Part[] => (
  B.uniq(B.list(c.s.tasks).filter(t => isOpen(t) && t.state !== '等分配' && t.people.includes(p.id)).flatMap(t => t.groupId ?? [])).flatMap(groupId => {
    const last = c.s.groups[groupId]?.mode === '人数' ? null : stayTo(p, groupId, c.today);
    return last === null ? [] : [{ groupId, last, list: worksOf(c.s, p.id, groupId).map(t => ({ t, fine: doneBy(c, t, last), had: handFor(c.s, t.id) })) }];
  })
);
/** 还没着落的：到时候做不完，也没说好交给谁 */
export const loose = (k: Part): Part['list'] => k.list.filter(x => !x.fine && !(x.had && (!x.had.h.personId || x.had.i.toId)));
/** 一句话：几项要交接，几项届时能做完 */
export const partSay = (S: Say, k: Part): string => {
  const fine = k.list.filter(x => x.fine).length, n = k.list.length - fine;
  return S.sp([n && `有 ${n} 项工作需要交接`, fine && `${n ? `另 ${fine}` : `${fine}`} 项预计届时完成`].filter(Boolean).join('，'));
};

/** 除了手上的活，还担着哪些职责。gid 有值的只看这个组的 */
export const dutiesOf = (c: Calc, S: Say, p: Person, gid?: Id): { text: string; note: string; to: Link; act: [type: string, payload: object] }[] => {
  const s = c.s, open = B.list(s.tasks).filter(t => isOpen(t) && t.ownerId === p.id && !t.people.includes(p.id) && (!gid || t.groupId === gid));
  return [
    ...ledBy(s, p.id).filter(g => !gid || g.id === gid).map(g => ({
      text: `${g.name}${g.leadId === p.id ? '组长' : '副组长'}`, to: { kind: 'group', id: g.id } as Link, act: ['group.edit', { groupId: g.id }] as [string, object],
      note: (n => (n.length ? `另有${S.join(n.map(S.person), 2)}可继续办理` : '离开后没有其他组长，请先指定'))([g.leadId, ...g.deputyIds ?? []].filter((i): i is Id => !!i && i !== p.id))
    })),
    ...gid ? [] : B.list(s.trains).filter(t => t.status !== '归档' && t.managers.includes(p.id)).map(t => ({
      text: `${t.name}管理人`, to: { kind: 'train', id: t.id } as Link, act: ['train.edit', { trainId: t.id }] as [string, object],
      note: (n => (n.length ? `另有${S.join(n.map(S.person), 2)}可继续办理` : '离开后没有其他管理人，请先指定'))(mgrs(s, [t.id]).filter(i => i !== p.id))
    })),
    ...gid ? [] : B.list(s.demands).filter(d => d.seId === p.id && !d.end && (l => !l.length || l.some(t => !t.withdrawn && !t.released))(c.targetsOfDemand(d.id))).map(d => ({
      text: `“${d.name}”的指定 SE`, to: { kind: 'demand', id: d.id } as Link, act: ['demand.se', { demandId: d.id }] as [string, object], note: '取消指定后由 SE 组长安排'
    })),
    ...open.map(t => ({ text: `${S.taskFull(t.id)}的进度更新人`, to: { kind: 'task', id: t.id } as Link, act: ['task.owner', { taskId: t.id }] as [string, object], note: '' }))
  ];
};
