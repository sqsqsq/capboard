// 分析页和版本页的几个数：哪天算到期、今年从哪天起、班次按时怎么写全、期望加入和可能加入分开。日期用看板的“今天”拨。
import { C, CB, D, eq, fresh, has, list, ok, S, st, t } from './support/plan-check.ts';
import type { Day } from '../src/plan/types.ts';

const see = (o: Parameters<typeof CB.q.analysis>[0] = {}) => CB.q.analysis(o);
const on = (day: Day) => {
  fresh(null, day);
  CB.store.setMe('dm');
};

t('A25 发布日当天还没确认发布的，不算到期；过了这一天才算没按期；当天确认了的当天就算', () => {
  const day = D(4, 23);
  on(day);
  const due = list(st().targets).filter(g => !g.withdrawn && !g.released && g.firstPlan?.release === day).map(g => g.id),
    rows = () => see().rows.filter(r => due.includes(r.targetId));
  ok(due.length > 0, '这一天要有首次计划发布的目标');
  const { target, pending } = see();
  eq(rows(), [], '当天还没到点，不能算未按期');
  // 同一天，其中一个已经发布了
  const [id] = due, g = st().targets[id];
  g.released = { shiftId: g.firstPlan!.shiftId, on: day, planned: day } as NonNullable<typeof g.released>;
  st().targets = { ...st().targets };
  eq(rows().map(r => [r.targetId, r.kept]), [[id, true]], '已经发布的当天就算');
  eq([see().target.d, see().target.n, see().pending], [target.d + 1, target.n + 1, pending - 1]);
  on(D(4, 24));
  eq(rows().map(r => r.targetId).sort(), due.toSorted(), '过了发布日就算到期');
  ok(rows().every(r => !r.kept));
});

t('今年以来从看板当天那一年的 1 月 1 日算起；月份不在今年的写明是哪一年', () => {
  on(D(12, 31));
  eq([see().from, see().months[0].name], ['2027-01-01', '1 月']);
  const all = see().target.d;
  on('2028-01-10');
  eq([see().from, see().to, see().target.d], ['2028-01-01', '2028-01-10', 0], '去年的不算进今年');
  eq(see().months[0].name, '2027 年 1 月');
  has(see({ from: '2027-04-01', to: '2027-04-30' }).line, '2027 年 4 月');
  ok(all > 0 && see({ from: '2027-01-01', to: '2027-12-31' }).target.d === all, '挑去年照样看得到');
});

t('A25 班次按时只数已确认发布的，过期没确认的在同一格里写明', () => {
  on(D(4, 23));
  const { shift, shifts, unconfirmed } = see();
  ok(unconfirmed.length > 0 && shift.d === shifts.length, '分母只有已确认发布的');
  eq(shift.note, `已确认发布 ${shift.d} 班，其中按时 ${shift.n} 班；另有 ${unconfirmed.length} 班过期未确认`);
  const [k] = shifts, day = { from: k.on, to: k.on };
  eq([see(day).shift.note, see(day).unconfirmed], [`已确认发布 ${see(day).shift.d} 班，其中按时 ${see(day).shift.n} 班`, []], '没有过期的不写后半句');
  has(see({ from: unconfirmed[0].release, to: unconfirmed[0].release }).shift.note, '所选时段暂无已确认发布的班次；另有');
});

t('有产品期望的才叫期望加入，按部件版本推出来的叫可能加入；版本页、班次页、排期页一样', () => {
  on(D(3, 4));
  const id = 'im-9.2',
    wish = list(st().targets).filter(g => C().live(g) && !g.plan && C().wantShift(g.id).shiftId === id),
    maybe = wish.filter(g => !g.expect);
  eq([wish.length, maybe.length], [2, 1], '要一个有期望、一个只是版本对得上');
  const page = CB.q.shift(id)!;
  has(page.take.note, '另有 1 个期望加入、1 个可能加入');
  const part = page.groups.find(k => k.key === 'wish')!;
  eq(part.items.length, 2);
  eq(part.note, '1 个产品期望随本班次发布；1 个按部件版本可能加入。排期后才计入本班次');
  const row = CB.q.plan({}).rows.flatMap(r => r.targets).find(r => r.id === maybe[0].id)!;
  has(row.compare.text, `未设置期望，按部件版本可能加入 ${S().no(id)}`);
  // 全有期望的照旧，不多写
  has(CB.q.shift('am-9.3')!.take.note, '另有 1 个期望加入 ·');
});
