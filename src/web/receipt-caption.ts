import { peopleDate } from './people-conclusion.ts';

export function calendarCaption(train: string | undefined, fields: Record<string, string | number>) {
  const labels = {
    releaseDate: '发布日', crowdDays: '众测天数', cloudAheadDays: '云侧提前天数', depart: '是否发车',
    fullTestDays: '全量测试天数', fullTestPersonDays: '全量测试总人天', devFixPersonDays: '开发修问题总人天', note: '备注',
  };
  const changed = Object.keys(labels).filter((key) => Object.hasOwn(fields, key)) as (keyof typeof labels)[];
  const format = (key: keyof typeof labels) => key === 'releaseDate' ? peopleDate(String(fields[key]))
    : key.endsWith('PersonDays') ? fields[key] + ' 人天' : key.endsWith('Days') ? fields[key] + ' 天' : fields[key];
  return '已把 ' + train + ' 的' + changed.map((key) => labels[key] + '改为 ' + format(key)).join('、');
}

export function trialCaption(value: {
  name?: string | null;
  trial?: { feasible?: boolean; train?: string; reasons?: string[] };
}) {
  const trial = value.trial;
  const reasons = trial?.reasons ?? [];
  const limit = reasons.map((reason) => reason.match(/^到 (\d{4}-\d{2}-\d{2}) 还排不下$/)?.[1]).find(Boolean);
  const text = trial?.feasible ? trial.train && trial.train !== '超出日历范围' ? '预计赶得上 ' + trial.train : '算出的日期超出日历范围'
    : limit ? '到 ' + Number(limit.slice(0, 4)) + ' 年 ' + peopleDate(limit) + '还排不下'
      : '排不下' + (reasons.length ? '：' + reasons.join('；') : '');
  return '已保存这次结果：' + (value.name ?? '未命名结果') + '，' + text + '。';
}

/** 改人员的回执：工具角色真改了才写那一句，同时改了的工号、入池离池日期接在后面（5.8、5.12 节，D-168 ②）；末尾的句号由回执加。 */
export function personCaption(person: string, body: Record<string, any>, before: Record<string, any> = {}) {
  const changes = ([['进组日期', 'joinDate'], ['离组日期', 'leaveDate'], ['工号', 'empNo']] as const)
    .filter(([, key]) => Object.hasOwn(body, key) && (before[key] ?? '') !== (body[key] ?? ''))
    .map(([label, key]) => label + '改为 ' + (body[key] ? key === 'empNo' ? body[key] : peopleDate(body[key]) : '空'));
  if (Array.isArray(body.roles)) {
    return (body.roles.length ? '已把 ' + person + ' 的工具角色改为' + body.roles.join('、') : '已清空 ' + person + ' 的工具角色')
      + (changes.length ? '，' + changes.join('、') : '') + '。' + person + '刷新页面以后按新角色看';
  }
  return changes.length ? '已把' + person + (/[A-Za-z0-9]$/.test(person) ? ' ' : '') + '的' + changes.join('、') : '已保存 ' + person + ' 的人员信息';
}

/**
 * 回执什么时候收起（5.23 节，W-37）：点“关闭”、做下一件写操作（换成新的回执）、打开别的抽屉、换页（含切页签）。
 * 不再按时间收起（原为 5 秒，规矩 i ②），`tick` 不动它。
 */
export type ReceiptEvent<T> = { type: 'write'; receipt?: T } | { type: 'close' | 'drawer' | 'page' | 'tick' };
export function receiptAfter<T>(current: T | undefined, event: ReceiptEvent<T>): T | undefined {
  if (event.type === 'write') return event.receipt;
  return event.type === 'tick' ? current : undefined;
}

type Clicked = { closest(selector: string): { getAttribute(name: string): string | null } | null } | null | undefined;
/**
 * 回执放哪一块（5.23 节）：在抽屉里做的，放打开抽屉的那一块（opener）；在块里做的，放那一块（带 data-receipt 的最近一层）；
 * 都不是的返回 undefined，放页面顶部。clicked 是最近一次点的元素。打开抽屉时也用它记 opener（从抽屉里再开抽屉的，opener 不变）。
 */
export function receiptSpot(clicked: Clicked, opener?: string): string | undefined {
  if (clicked?.closest('.drawer')) return opener;
  return clicked?.closest('[data-receipt]')?.getAttribute('data-receipt') ?? undefined;
}

/** 统一账号模式下 3 级加人，默认角色达到门槛没给（2.3、5.12 节，D-166）；末尾的句号由回执加。 */
export function withheldCaption(withheld: readonly { role: string; level: number }[] | undefined, person: string) {
  return (withheld ?? []).map(({ role, level }) => role + '现在是 ' + level + ' 级，要管理员批，没有给' + person + '：请他登录以后申请，或由管理员给').join('。');
}
