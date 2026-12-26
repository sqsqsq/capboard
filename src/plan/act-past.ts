// 更正已经发生的事：任务的实际开始日、完成日，请假和需求外工作的起止日、人数、投入。5 级，写原因。
// 过去的人力看冻结的数。更正时选一天（refreeze），服务端只重算那一天，别的天不动。
import { err, evenly, spanErr } from './act-base.ts';
import { V } from './act.ts';
import * as B from './base.ts';
import type { Calc } from './calc.ts';
import { day, fill, id as ref, must, num, obj, text as str, word } from './fields.ts';
import { def, type Args } from './registry.ts';
import type { Say } from './say.ts';
import type { Day, FieldError, Id, Leave, Link, Other, Seg, State, Task } from './types.ts';

const VALUES = { startedOn: day, doneOn: day, from: day, to: day, count: num(0, 99), ratio: num(5, 100) };
type Values = Args<typeof VALUES>;
type Key = keyof typeof VALUES;
type Which = { kind: 'task' | 'leave' | 'other'; id: Id; personId?: Id | null };
const FIELDS: Record<Which['kind'], Partial<Record<Key, string>>> = {
  task: { startedOn: '实际开始日', doneOn: '实际完成日' },
  leave: { from: '开始日期', to: '结束日期' },
  other: { from: '开始日期', to: '结束日期', count: '人数', ratio: '每天投入' },
};
type DayKey = Exclude<Key, 'count' | 'ratio'>;
const isDay = (key: Key): key is DayKey => key !== 'count' && key !== 'ratio';
const keysOf = (kind: Which['kind']) => (Object.keys(VALUES) as Key[]).filter((key) => FIELDS[kind][key]);
type Found = { kind: 'task'; it: Task } | { kind: 'leave'; it: Leave } | { kind: 'other'; it: Other };
const find = (s: State, p: Which): Found | null => {
  if (p.kind === 'task') {
    const it = B.pick(s.tasks, p.id);
    return it ? { kind: p.kind, it } : null;
  }
  if (p.kind === 'other') {
    const it = B.pick(s.others, p.id);
    return it ? { kind: p.kind, it } : null;
  }
  const it = B.pick(s.people, p.personId)?.leaves.find((l) => l.id === p.id);
  return it ? { kind: p.kind, it } : null;
};
/** 能更正的那几个数，现在是多少 */
const valuesOf = (q: Found): Values => (
  q.kind === 'task' ? { startedOn: q.it.startedOn, doneOn: q.it.doneOn }
    : q.kind === 'leave' ? { from: q.it.from, to: q.it.to }
    : { from: q.it.from, to: q.it.to, count: q.it.count, ratio: q.it.ratio }
);
const nameOf = (c: Calc, sy: Say, p: Which): string => (
  p.kind === 'task' ? sy.taskFull(p.id) : p.kind === 'other' ? c.s.others[p.id].name : `${sy.person(p.personId)}的请假`
);
const text = (sy: Say, key: Key, v: string | number | null | undefined) => (
  v === null || v === undefined ? '未填写' : key === 'ratio' ? `${v}%` : key === 'count' ? `${v} 人` : sy.date(String(v))
);
/** 填了、和现在不一样的那几个。 */
const changedOf = (kind: Which['kind'], old: Values, to: Values) => keysOf(kind).filter(
  (key) => to[key] !== undefined && to[key] !== old[key]
);
const span = (kind: Which['kind'], v: Values) => (
  kind === 'task' ? [v.startedOn ?? null, v.doneOn ?? null] : [v.from ?? null, v.to ?? null]
);

/** 改了起止日，投入的那几段跟着：超出去的裁掉，不够的把头尾那段接上。 */
function reach(segs: Seg[], from: Day, to: Day | null): Seg[] {
  const kept = segs.filter((g) => !(g.to && g.to < from) && !(to && g.from > to)).map((g) => ({ ...g }));
  const list = kept.length ? kept : segs.slice(-1).map((g) => ({ ...g }));   // 整个挪到另一段日子：人和投入照最后那一段
  if (list.length) {
    list[0].from = from;
    if (to) list[list.length - 1].to = to;
  }
  return list;
}
function fixTask(s: State, t: Task, startedOn: Day, doneOn: Day | null) {
  const was = { startedOn: t.startedOn, doneOn: t.doneOn };
  t.segs = reach(t.segs, startedOn, doneOn);
  // 没更新过剩余的，剩余从开始那天算起；更新过的以更新的为准
  if (t.leftFrom === was.startedOn) t.leftFrom = startedOn;
  t.startedOn = startedOn;
  if (!doneOn || doneOn === was.doneOn) return;
  t.doneOn = doneOn;
  const round = B.list(s.rounds).filter((r) => r.testId === t.id).pop();
  if (round && round.on === was.doneOn) round.on = doneOn;
}

export const pastFix = def('past.fix', {
  in: {
    kind: must(word('task', 'leave', 'other')),
    id: must(str(100)),
    /** 请假是谁的 */
    personId: ref('people'),
    fields: fill(obj(VALUES), '请填写更正后的内容'),
    /** 按更正后的重算哪一天的人力 */
    refreeze: fill(day, '请选择今日以前的一个工作日')
  },
  name: '更正记录',
  need: 5,
  gate: (c, p) => {
    const old = find(c.s, p);
    if (!old) return '要更正的记录已不存在，请刷新页面后重试';
    if (old.kind === 'task') return old.it.startedOn ? null : '任务尚未开始，没有可更正的日期';
    return old.it.from > c.today ? '尚未开始，请直接调整' : null;
  },
  form: (c, p, sy) => {
    const q = find(c.s, p)!,                                       // gate 拦过没有的
      old = valuesOf(q),
      keys = keysOf(p.kind).filter((key) => (old[key] ?? null) !== null && !(key === 'count' && q.kind === 'other' && q.it.personId));
    return {
      title: `更正记录：${nameOf(c, sy, p)}`,
      now: keys.map((key) => `当前${FIELDS[p.kind][key]}：${text(sy, key, old[key])}`),
      vals: {
        kind: p.kind,
        id: p.id,
        ...p.personId ? { personId: p.personId } : {},
        fields: Object.fromEntries(keys.map((key) => [key, old[key]])) as Values,
        refreeze: c.cal.prev(c.today),
        reason: ''
      },
      opts: { fields: keys.map((key) => ({ key, name: FIELDS[p.kind][key] })) },
      note: '所选的那一天按更正后的数据重新计算人力，其他日期的人力记录不变'
    };
  },
  check: (c, p, sy) => {
    const q = find(c.s, p)!, old = valuesOf(q), { fields } = p, onePerson = q.kind === 'other' && !!q.it.personId;
    if (!fields) return { errors: [err('fields', '请填写更正后的内容')] };
    const extra = (Object.keys(fields) as Key[]).find((key) => fields[key] !== undefined && !FIELDS[p.kind][key]);
    if (extra) return { errors: [err('fields', `不能更正“${extra}”`)] };
    const keys = changedOf(p.kind, old, fields), [from, to] = span(p.kind, { ...old, ...fields }), again = p.refreeze;
    const dayErr = (key: DayKey): FieldError | null => {
      const on = fields[key];
      if (p.kind === 'task' && !old[key]) return err(`fields.${key}`, '任务尚未完成，不能更正实际完成日');
      return V.date(on, `fields.${key}`) ?? (on && on > c.today ? err(`fields.${key}`, `${FIELDS[p.kind][key]}不能晚于今日`) : null);
    };
    const errors = [
      ...keys.map((key) => (
        isDay(key) ? dayErr(key)
          : key === 'count' ? onePerson ? err('fields.count', '已选择具体人员，不能更正人数') : V.pos(fields.count, 'fields.count', '请填写人数', 99)
          : V.ratio(fields.ratio, 'fields.ratio')
      )),
      keys.length ? null : err('fields', '内容未变化，请填写更正后的内容'),
      !again || again >= c.today || again < c.s.calendar.range.from || !c.cal.isWork(again) ? err('refreeze', '请选择今日以前的一个工作日') : null,
    ];
    if (errors.some(Boolean) || !again) return { errors };
    const order = p.kind === 'task' ? (to && from && from > to ? err('fields.doneOn', '实际完成日不能早于实际开始日') : null) : spanErr(c, sy, from, to);
    if (order) return { errors: [{ ...order, field: order.field === 'to' ? 'fields.to' : order.field }] };
    // 更正碰到的过去几天：人数、投入变了的是整段，日子变了的是多出来和少掉的几天
    const [a, b] = span(p.kind, old),
      days = (f: Day | null, t: Day | null): Day[] => (f ? c.cal.range(f, B.min(t ?? c.today, B.addDays(c.today, -1))) : []);
    const was = days(a, b),
      will = days(from, to),
      hit = keys.some((key) => !isDay(key))
        ? B.uniq([...was, ...will]).sort()
        : [...was.filter((d) => !will.includes(d)), ...will.filter((d) => !was.includes(d))].sort(),
      other = hit.filter((d) => d !== again);
    return {
      errors,
      needReason: '请填写更正原因',
      warnings: [
        hit.length && !hit.includes(again) ? `更正涉及 ${sy.range(hit[0], hit[hit.length - 1])}，所选的 ${sy.date(again)}不在其中`
          : other.length ? `更正涉及 ${hit.length} 个工作日，只重新计算 ${sy.date(again)}，其他日期的人力记录不变`
          : null
      ]
    };
  },
  run: x => {
    const p = x.p,
      s = x.s,
      q = find(s, p)!,
      old = valuesOf(find(x.c.s, p)!),
      keys = changedOf(p.kind, old, p.fields),
      name = nameOf(x.c, x.S, p),
      next: Values = { ...old, ...p.fields };
    if (q.kind === 'task') {
      const t = q.it, from = next.startedOn!, to = next.doneOn ?? null;   // gate 拦过没开始的，check 拦过清空的
      // 配合测试跟着测试走，日子原来一样的一起改
      for (const k of B.list(s.tasks))
        if (t.phase === '测试' && k.phase === '配合测试' && k.after.includes(t.id) && k.startedOn === old.startedOn)
          fixTask(s, k, from, k.doneOn && k.doneOn === old.doneOn ? to : k.doneOn);
      fixTask(s, t, from, to);
      x.focus = t.people;
      x.link = { kind: 'task', id: t.id };
      x.tell(
        [t.ownerId, ...t.people, t.groupId && s.groups[t.groupId]?.leadId],
        `任务的实际日期已更正：${name}，${keys.filter(isDay).map((key) => `${FIELDS.task[key]}改为 ${x.S.date(next[key])}`).join('，')}`,
        x.link
      );
    } else {
      const { from, to, count, ratio } = p.fields;
      if (from) q.it.from = from;
      if (to) q.it.to = to;
      if (q.kind === 'other') {
        q.it.count = count ?? q.it.count;
        q.it.ratio = ratio ?? q.it.ratio;
        // 按总工作量登记的：只改日子就重新平摊，直接改人数或投入就不再按总数算
        if (keys.includes('count') || keys.includes('ratio')) delete q.it.pd;
        else if (q.it.pd) Object.assign(q.it, evenly(q.it.pd, x.c.cal.range(q.it.from, q.it.to).length));
      }
      const who = q.kind === 'leave' ? p.personId ?? null : q.it.personId,
        groupId = q.kind === 'leave' ? B.pick(s.people, p.personId)?.groupId ?? null : q.it.groupId,
        at: Link | null = who ? { kind: 'person', id: who } : groupId ? { kind: 'group', id: groupId } : null;
      x.focus = who ? [who] : [];
      x.link = at;
      x.tell(
        [who, groupId && s.groups[groupId]?.leadId],
        `${p.kind === 'leave' ? `${name}记录` : `需求外工作“${name}”`}已更正：${x.S.range(q.it.from, q.it.to)}`,
        at
      );
    }
    x.title = `已更正记录：${name}`;
    const lines = keys.map((key) => `${FIELDS[p.kind][key]}：${text(x.S, key, old[key])} → ${text(x.S, key, p.fields[key])}`);
    lines.forEach((line) => x.line(line));
    x.line(`${x.S.date(p.refreeze)}的人力记录按更正后的数据重新计算`, 9);
    x.log(p.kind === 'leave' ? 'person' : p.kind, p.kind === 'leave' && p.personId ? p.personId : p.id, `更正${name}：${lines.join('，')}`, {
      demandId: q.kind === 'task' ? q.it.demandId : null,
      // 变更记录人人看得到，请假的原因不写进去
      ...p.kind === 'leave' ? { reason: '' } : {}
    });
  },
});
