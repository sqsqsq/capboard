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
  const text = trial?.feasible ? trial.train && trial.train !== '超出日历范围' ? '试算能上 ' + trial.train : '试算超出日历范围'
    : limit ? '试算到 ' + Number(limit.slice(0, 4)) + ' 年 ' + peopleDate(limit) + '还排不下'
      : '试算不可行' + (reasons.length ? '：' + reasons.join('；') : '');
  return '已保存试算：' + (value.name ?? '未命名试算') + '，' + text + '。';
}

/** 统一账号模式下 3 级加人，默认角色达到门槛没给（2.3、5.12 节，D-166）；末尾的句号由回执加。 */
export function withheldCaption(withheld: readonly { role: string; level: number }[] | undefined, person: string) {
  return (withheld ?? []).map(({ role, level }) => role + '现在是 ' + level + ' 级，要管理员批，没有给' + person + '：请他登录以后申请，或由管理员给').join('。');
}