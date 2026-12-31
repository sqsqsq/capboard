// 跨组转交、组内交接到了日子怎么换责任。只看单子和任务自己的记录、按哪天生效算，和程序哪天跑没有关系：
// 每天换日、补记停机那几天、回看某一天、当场接收都走 settleHands，结果一样。
import * as B from './base.ts';
import { calcFresh, type Calc } from './calc.ts';
import { exec } from './act-exec.ts';
import { headsOf, relaySeat } from './crew.ts';
import { handFor, handsOf, pending } from './part.ts';
import type { Day, HandItem, Handover, Id, State, Task } from './types.ts';

export { handFor, handsOf, pending };
/** 以后的返修归哪个组 */
export const fixGroup = (t: Pick<Task, 'fixGroupId' | 'groupId'>): Id | null => t.fixGroupId ?? t.groupId;

/** 这项工作现在归哪个组：转的是返修就看以后的返修归谁 */
export const handFrom = (t: Task, repair: boolean): Id | null => (repair ? fixGroup(t) : t.groupId);
/** 这项为什么转不成了：任务自己先有了结果，或者已经改由别的组负责。还能转是空串 */
export const handGone = (s: State, h: Handover, i: HandItem): string => {
  const t = B.pick(s.tasks, i.taskId);
  if (!t) return '任务已不存在';
  if (i.repair) return t.state !== '已完成' ? '任务不是已完成状态' : fixGroup(t) !== h.fromId ? '后续返修已改由其他组负责' : '';
  if (t.state === '已取消') return t.splitTo ? '任务已拆分，拆出的任务仍归原组' : '任务已取消';
  if (h.personId && t.state !== '已完成' && t.groupId === h.fromId && !t.people.includes(h.personId)) return '人员已另行调整';
  return t.state === '已完成' ? h.personId ? '任务已由原人员完成' : '任务已由原组完成' : t.groupId !== h.fromId ? '任务已改由其他组负责' : '';
};
/** 一项从 on 那天起归接收组。c 是按 on 那天算的，剩余、投入都读那天的 */
export const turn = (s: State, c: Calc, h: Handover, i: HandItem, on: Day) => {
  const t = s.tasks[i.taskId], same = !!h.personId, relayed = h.personId ? relaySeat(t, h.personId, i.toId) : null, seat = relayed ?? i.seat, byName = s.groups[h.toId]?.mode !== '人数', why = handGone(s, h, i);
  if (why) return void Object.assign(i, { state: '不再转交', why });
  if (i.repair) {
    if (h.toId === t.groupId) delete t.fixGroupId;
    else t.fixGroupId = h.toId;
    return void Object.assign(i, { state: '已生效', done: { on, left: 0 } });
  }
  const left = c.leftNow(t), was = Math.max(t.count || 0, t.people.length) || 1;
  if (t.state === '进行中') {
    exec.close(c, t, c.cal.prev(on));
    t.left = left;
    t.leftFrom = on;
  }
  t.groupId = h.toId;
  t.people = seat?.people.slice() ?? [];
  t.count = seat?.count ?? was;
  t.ratio = seat?.ratio ?? t.ratio;
  if (relayed?.ratios) t.ratios = relayed.ratios;
  else delete t.ratios;
  t.ownerId = seat?.ownerId ?? t.people[0] ?? (!same && t.state === '等开始' ? headsOf(s, h.toId)[0] ?? null : null);
  if (t.state === '进行中') t.segs.push(exec.seg(t, on));
  // 还没开工的仍是没开工。原来排过的，人数、开始日和计划都留着，人由接收组定；没排过的，接收组定了才算排。开了工没人接的停在当时的剩余，等待接手
  else if (t.state === '等开始' || t.state === '等分配') {
    const put = same || (t.phase === '配合测试' ? t.people.length > 0 : t.pd > 0 && (t.state === '等开始' || t.people.length > 0 || (!byName && !!seat)));
    if (!put && t.plan) {
      t.plans.push({ ...t.plan, on, by: i.took?.by ?? h.by, reason: '跨组转交' });
      t.plan = null;
    }
    if (!put) Object.assign(t, { people: [], count: 0, ownerId: null, startOn: null });
    t.state = put ? '等开始' : '等分配';
    // 接收就是接单。原组答过的原样留着，写的还是当时谁答的，接收组可以重新答
    if (t.phase !== '配合测试' && !same) t.reply ??= { how: '接', readyOn: null, reason: '', on: i.took?.on ?? on, by: i.took?.by ?? h.by };
  }
  if (!same) delete t.fixGroupId;
  delete t.called;
  delete t.canOn;
  Object.assign(i, { state: '已生效', done: { on, left } });
};

/** 说好了的，到 day 为止该生效的都换过去。直接改 s；交出来的是这次换了哪几张单子 */
export const settleHands = (s: State, day: Day): Handover[] => {
  const due = handsOf(s).filter(h => h.day && h.day <= day && h.items.some(i => i.state === '待生效')), out: Handover[] = [];
  // 按生效日从早到晚，每个日子算一次当天的剩余。单子的先后按编号，和存的次序无关
  for (const on of B.uniq(due.map(h => h.day!)).sort()) {
    const c = calcFresh({ ...B.clone(s), today: on });
    for (const h of due.filter(k => k.day === on).sort(B.by(k => +k.id.replace(/\D/g, '')))) {
      for (const i of h.items) if (i.state === '待生效') turn(s, c, h, i, on);
      out.push(h);
    }
  }
  return out;
};
/** 那天的样子：到日子的转交都已生效。没有要换的还是原来那份 */
export const handed = (s: State, day: Day): State => {
  if (!handsOf(s).some(h => h.day && h.day <= day && h.items.some(i => i.state === '待生效'))) return s;
  const next = B.clone(s);
  settleHands(next, day);
  return next;
};
