// 更正已经发生的事；和所有基础操作对乱传内容的防呆。名字开头是它守的 1.2.0 用例编号
import { C, CB, D, J, act, eq, fresh, go, has, list, no, noBadText, ok, st, t } from './support/plan-check.ts';
import type { Id } from '../src/plan/types.ts';

const K = (id: Id) => st().tasks[id],
  // 有的故意写错，照宽的来
  fix = (o: { kind?: string; id?: string; personId?: Id } = {}, set: { fields?: object; refreeze?: unknown; reason?: string } = {}): [
    type: string,
    p: object,
    set: object
  ] => ['past.fix', { kind: 'task', id: 'K801', ...o }, { refreeze: D(3, 3), reason: '登记有误', ...set }];

t('A-05 X-03 X-10 更正任务的实际日子：5 级、写原因、选一天；投入的那几段跟着改', () => {
  fresh();
  no('需 5 级权限', 'dma', ...fix({}, { fields: { startedOn: D(2, 23) } }));
  no('请填写更正原因', 'adm', ...fix({}, { fields: { startedOn: D(2, 23) }, reason: '' }));
  no('内容未变化', 'adm', ...fix());
  const n = st().notices.length;
  go('adm', ...fix({}, { fields: { startedOn: D(2, 23), doneOn: D(3, 1) }, refreeze: D(3, 1) }));
  const k = K('K801');
  eq([k.startedOn, k.doneOn, k.segs[0].from, k.segs.at(-1)!.to], [D(2, 23), D(3, 1), D(2, 23), D(3, 1)]);
  ok(st().notices.slice(n).some(x => x.to === 'dev3'));
  has(st().logs.at(-1)!.text, '实际开始日：2 月 22 日 → 2 月 23 日');
  no('实际完成日不能早于实际开始日', 'adm', ...fix({}, { fields: { startedOn: D(3, 2) } }));
  no('不能晚于今日', 'adm', ...fix({}, { fields: { doneOn: D(3, 9) } }));
  no('任务尚未开始', 'adm', ...fix({ id: 'K103' }, { fields: { startedOn: D(3, 1) } }));
  no('尚未完成', 'adm', ...fix({ id: 'K102' }, { fields: { doneOn: D(3, 1) } }));
});
t('A-05 正在做的任务改实际开始日：没更新过剩余的，剩余从新的开始日算', () => {
  fresh();
  go('dev8', 'task.start', { taskId: 'K1601' });
  const left = C().leftNow(K('K1601'), D(3, 5));
  go('adm', ...fix({ id: 'K1601' }, { fields: { startedOn: D(3, 3) } }));
  eq([K('K1601').startedOn, K('K1601').leftFrom, K('K1601').segs[0].from], [D(3, 3), D(3, 3), D(3, 3)]);
  ok(C().leftNow(K('K1601'), D(3, 5)) <= left);
});
t('X-10 选的那天要是今天以前的工作日；更正不止一天的，说清只重算哪天', () => {
  fresh();
  for (const refreeze of [D(3, 4), D(2, 27), '2026-11-02', null])
    no('请选择今日以前的一个工作日', 'adm', ...fix({}, { fields: { startedOn: D(2, 24) }, refreeze }));
  no('日期无效', 'adm', ...fix({}, { fields: { startedOn: D(2, 24) }, refreeze: 5 }));
  const pv = (set: { fields: object; refreeze: string }) => {
    CB.store.setMe('adm');
    return CB.act.preview('past.fix', { kind: 'task', id: 'K801', reason: '甲', ...set }).warnings.join();
  };
  has(pv({ fields: { startedOn: D(2, 24) }, refreeze: D(2, 22) }), '更正涉及 2 个工作日，只重新计算 2 月 22 日');
  has(pv({ fields: { startedOn: D(2, 24) }, refreeze: D(3, 3) }), '不在其中');
});
t('X-03 更正请假和需求外工作：已经开始、已经结束的才走这里', () => {
  fresh();
  go('dla', 'leave.add', { personId: 'dev1' }, { from: D(3, 1), to: D(3, 2), reason: '补登记' });
  const id = st().people.dev1.leaves[0].id;
  go('adm', ...fix({ kind: 'leave', personId: 'dev1', id }, { fields: { from: D(3, 2), to: D(3, 3) } }));
  eq([st().people.dev1.leaves[0].from, st().people.dev1.leaves[0].to], [D(3, 2), D(3, 3)]);
  no('尚未开始，请直接调整', 'adm', ...fix({ kind: 'leave', personId: 'dev8', id: 'lv1' }, { fields: { to: D(3, 18) } }));
  no('尚未开始', 'adm', ...fix({ kind: 'other', id: 'O1' }));
  CB.store.advanceTo(D(4, 2));
  go('adm', ...fix({ kind: 'other', id: 'O1' }, { fields: { to: D(3, 30), ratio: 30 }, refreeze: D(3, 30) }));
  eq([st().others.O1.to, st().others.O1.ratio], [D(3, 30), 30]);
  no('不能更正人数', 'adm', ...fix({ kind: 'other', id: 'O1' }, { fields: { count: 2 } }));
  no('选项无效', 'adm', ...fix({ kind: 'toString', id: 'x' }));
  no('已不存在', 'adm', ...fix({ id: 'x' }));
  no('不能更正“from”', 'adm', ...fix({}, { fields: { from: D(3, 1) } }));
  no('内容未变化', 'adm', ...fix({}, { fields: { demandId: 'D1' } }));
  no('日期无效', 'adm', ...fix({}, { fields: { startedOn: null } }));
});

t('H-41 更正请假：原因不进人人看得到的变更记录和通知', () => {
  fresh();
  go('dla', 'leave.add', { personId: 'dev1' }, { from: D(3, 1), to: D(3, 2), reason: '补登记' });
  const id = st().people.dev1.leaves[0].id, n = st().logs.length, m = st().notices.length;
  go('adm', ...fix({ kind: 'leave', personId: 'dev1', id }, { fields: { to: D(3, 3) }, reason: '私事原因' }));
  ok(st().logs.length > n);
  ok(!J([st().logs.slice(n), st().notices.slice(m)]).includes('私事'));
});

/* ---------- 乱传 ---------- */
// 只打自己这几份文件里的操作，每类字段两三种坏值。类型整个不对的，由核心照字段表自动生成的那份测
const MINE =
  /^(person|group|leave|other|calendar|train|shift|full|plan|target|demand|content|need|past)\.|^task\.(assign|assignMany|ratio|swap|split|replan|cancel)$|^version\.map$/;
const REAL = {
  personId: 'dev8',
  groupId: 'gcl',
  leaveId: 'lv1',
  otherId: 'O1',
  trainId: 'am',
  shiftId: 'am-9.5',
  targetId: 'T111',
  demandId: 'D11',
  taskId: 'K1302',
  date: D(3, 9),
  kind: '取消',
  part: 'dates',
  year: '2027'
};
const PAST = { ...REAL, taskId: 'K102', targetId: 'T3', shiftId: 'am-9.2', kind: 'task', id: 'K801' };
const badOf = (key: string, v: unknown): unknown[] => (
  Array.isArray(v) ? [[], ['x']]
    : /Id$|^id$/.test(key) ? ['x', '']
    : /^(from|to|date|release|seal|on|refreeze)$|On$/.test(key) ? ['2027-02-30', '1999-01-01']
    : typeof v === 'number' ? [-1, 1e9]
    : typeof v === 'string' ? ['', '长'.repeat(5000)]
    : []
);
t('A-15 乱传编号、日期、数字、列表：都拦住并说清，不抛异常，也不把坏东西存进去', () => {
  fresh();
  CB.store.setMe('adm');
  const wrong: string[] = [], why = (e: unknown) => (e instanceof Error ? e.message : String(e));
  let n = 0;
  for (const type of Object.keys(CB.act.types).filter(k => MINE.test(k))) {
    const was = J(st());
    for (const real of [{ ...REAL, contentId: st().targets.T111.contentId }, PAST]) {
      let vals = real;
      try {
        if (CB.act.can(type, real).ok) vals = { ...real, ...CB.act.form(type, real).vals };
      } catch (e) {
        wrong.push(`${type} 抽屉：${why(e)}`);
        continue;
      }
      for (const [key, v] of Object.entries(vals))
        for (const junk of badOf(key, v)) {
          n++;
          try {
            const pv = CB.act.preview(type, { reason: '甲', ...vals, [key]: junk });
            if (pv.ok && !pv.errors.length && /NaN|undefined|\[object/.test(J([pv.changes, pv.title])))
              wrong.push(`${type}.${key}：${J(pv.changes)}`);
          } catch (e) {
            wrong.push(`${type}.${key}=${J(junk).slice(0, 20)}：${why(e).split('\n')[0]}`);
          }
        }
    }
    if (J(st()) !== was) {
      wrong.push(`${type} 预览改了数据`);
      fresh();
      CB.store.setMe('adm');
    }
  }
  ok(n > 500, `只试了 ${n} 次`);
  eq(wrong, []);
});
noBadText();
