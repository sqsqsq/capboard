import type { Notice } from '../plan/types.ts';

/** 每天的事记成一条 `act`，写进去就是这一天做过了。 */
export const DAILY = 'day.tick';
/** 从 Excel 导入，一份文件记一条。 */
export const IMPORTED = 'import.data';

/**
 * 通知的种类：给通知插件分渠道用的契约。1.2.0 有的词照旧用，后面几个是 2.0.0 新加的；表里没有的操作一律 `notice`。
 * 写给二次开发的人看的那张表在《二次开发说明书》5.1 节，这里加了词要一起改。
 */
const KINDS: Record<string, readonly string[]> = {
  'item-new': ['demand.create', 'content.add'],
  returned: ['demand.back'],
  'card-changed': ['demand.edit', 'demand.owner', 'demand.se', 'demand.bindRR', 'content.edit', 'target.expect'],
  'train-changed': ['plan.set', 'target.migrate', 'target.withdraw', 'target.restore', 'train.stop'],
  'assign-changed': [
    'task.assign', 'task.assignMany', 'task.ratio', 'task.swap', 'task.crew', 'task.split', 'task.replan', 'task.cancel', 'full.set', 'other.add',
    'other.edit', 'other.remove', 'temp.set', 'temp.end', 'loan.add', 'loan.name', 'loan.wish', 'loan.edit', 'loan.end', 'leave.turn',
    'hand.add', 'hand.reply', 'hand.seat', 'hand.edit', 'hand.cancel', 'hand.crew', 'task.owner', 'task.start', 'past.fix', 'past.plan', 'past.real', IMPORTED
  ],
  delay: ['task.left'],
  overload: ['leave.add', 'leave.edit', 'leave.remove'],
  boarded: ['shift.board'],
  'train-dates': [
    'shift.add', 'shift.many', 'shift.patch', 'shift.edit', 'shift.off', 'shift.remove', 'train.edit', 'train.scope', 'version.map', 'ver.settle', 'calendar.set',
    'calendar.unset'
  ],
  'join-result': ['apply.approve', 'apply.reject'],
  // 2.0.0 新的
  'item-closed': ['demand.end', 'demand.reopen'],
  released: ['shift.release', 'shift.report'],
  'work-reply': ['work.split', 'work.hand', 'work.check', 'work.ask', 'work.reply'],
  ready: ['task.finish', 'test.pass'],
  rework: ['test.reject', 'fix.confirm', 'fix.choose'],
  'source-changed': ['import.rr', 'import.version', 'source.refresh', 'scope.set', 'up.bind', 'diff.handle'],
};
const byType = new Map(Object.entries(KINDS).flatMap(([kind, types]) => types.map((type) => [type, kind])));
/** 每天自动发的。没列的是火车到了日子：封版前一天、封版日、开始全量测试、计划发布日。转交到了约好的日子不是火车的事，照转交算。 */
const daily: Record<string, string> = { overdue: 'overdue', start: 'late-start' };

/** 看写的是什么事：哪种操作都可能带出来的后果，和同一种操作分给不同人的两件事。先看这里，再看是哪种操作。 */
const EFFECTS: [RegExp, string][] = [
  [/^预计班次变化/, 'train-changed'],
  // 一条依赖从来得及变成来不及
  [/：.*晚于[^，；\d]+(，|$)/, 'delay'],
  // 一个目标的任务全做完了，不管最后一步是点完成还是测试通过
  [/^(登记合入|合入待确认)：/, 'to-board'],
  [/超出上限 \d+ 个百分点$/, 'overload'],
  [/^本班未上车/, 'not-boarded'],
  [/^已排期/, 'item-accepted'],
  [/^你已分到/, 'intake-done'],
  [/已加上角色：/, 'role-added'],
  // 导入一次带出来的几种事，别的都是派到人的任务
  [/^Excel 导入完成：/, 'import-errors'],
  [/^班次安排已调整/, 'train-dates'],
];

export function kindOf(type: string, { text, link, todo }: Notice): string {
  const found = EFFECTS.find(([words]) => words.test(text));
  if (found) return found[1];
  const page = link && 'page' in link ? link.page : '';
  if (type === DAILY && link && 'kind' in link && link.kind === 'hand') return 'assign-changed';
  if (type === DAILY) return page === 'settings' ? 'calendar-ending' : daily[todo?.split('|')[0] ?? ''] ?? 'train-day';
  if (type === 'apply.submit') return page === 'settings' ? 'join-request' : 'intake';
  return byType.get(type) ?? 'notice';
}
