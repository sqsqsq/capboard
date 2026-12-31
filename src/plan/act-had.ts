// 接管已经在做的工作：SE 登记原来是哪个组在做，组长再核实还剩多少。登记不是派工，不要求接单，也不占人力。
import * as B from './base.ts';
import { day, fill, id, list, must, num, obj, text, word } from './fields.ts';
import { def } from './registry.ts';
import { isOpen } from './calc.ts';
import { V, act, headsTold, mgrs, seAll, standsFor } from './act.ts';
import { headsOf, isHead, ledBy, linkedOn } from './crew.ts';
import { begin, checkBy, kit, sugIds } from './act-team.ts';
import { handOver } from './act-exec.ts';
import { KIND, linkable, unlinked, unsure, work } from './act-work.ts';
import type { Args } from './registry.ts';
import type { Calc, Demand, FieldError, Id, Link, Person, Say, State, Task } from './types.ts';

const link = (id: Id): Link => ({ kind: 'task', id });
const MANY = 1000;

/* ---------- SE：这些工作原来是谁在做 ---------- */
const HAND = {
  /** 从哪条需求、哪几项任务点进来的；都不给就是全部没分工的 */
  demandId: id('demands'),
  taskIds: list(id('tasks'), MANY),
  items: fill(list(obj({ taskId: must(id('tasks')), groupId: id('groups'), how: word('登记', '派发') }), MANY))
};
type Hand = Args<typeof HAND>;
/** 归不归我一起定：等产品补充的、指定了别人分工的不算 */
export const canTake = (s: State, d: Demand, me: Person | null) => !d.back && (l => l.length !== 1 || l[0] !== d.seId || l[0] === me?.id)(seAll(s, d));
const openTo = (c: Calc, p: Hand, me: Person | null): Task[] => B.list(c.s.tasks).filter(t =>
  c.loose(t) && ['开发', '测试'].includes(t.phase) && (p.demandId ? t.demandId === p.demandId : p.taskIds ? p.taskIds.includes(t.id) : canTake(c.s, c.s.demands[t.demandId], me)));
/** 这条能给哪几个组，关联过的排在前面 */
const groupsFor = (c: Calc, t: Task, me: Person | null): Id[] => {
  const kind = KIND[t.phase], can = linkable(c.s, t.componentId, kind, me);
  return t.componentId ? B.uniq([...work.groupsOf(c.s, t.componentId, kind), ...can]) : can;
};
/** 开发几项、测试几项 */
export const mix = (l: Task[]): string => (['开发', '测试'] as const).flatMap(p => (n => (n ? `${p} ${n} 项` : []))(l.filter(t => t.phase === p).length)).join('，');
// 别人刚分过的跳过，不挡住其余的
const todo = (c: Calc, p: Hand) => (p.items || []).filter(i => i.how && B.pick(c.s.tasks, i.taskId) && c.loose(c.s.tasks[i.taskId]));
export const workHand = def('work.hand', {
  // 和 act-work.ts 的 SE_OK 一样。这个文件可能先载入，不能在外面就取它
  own: (_c, _p, me) => (me?.roles.includes('SE') ? { level: 1 } : null),
  ownNote: '由 SE 处理',
  in: HAND,
  name: '登记已有分工',
  need: 3,
  gate: (c, p, _S, me) => (openTo(c, p, me).length || p.items?.length ? null : '暂无待分工的任务'),
  form: (c, p, S, me) => {
    const ts = openTo(c, p, me);
    return {
      title: p.demandId ? `登记已有分工：${c.s.demands[p.demandId].name}` : '登记已有分工',
      vals: {
        items: p.items || ts.map(t => {
          const own = t.componentId ? work.groupsOf(c.s, t.componentId, KIND[t.phase]) : [];
          return { taskId: t.id, groupId: own.length === 1 ? own[0] : null, how: null as '登记' | '派发' | null };
        })
      },
      opts: {
        rows: ts.map(t => ({
          id: t.id,
          name: S.task(t.id),
          demand: c.s.demands[t.demandId].name,
          rr: c.s.demands[t.demandId].rr || '',
          sr: t.srNo || '',
          ars: t.arNos,
          phase: t.phase,
          componentId: t.componentId,
          back: t.reply?.how === '退回' ? S.sp(`${S.group(t.groupId)}已退回：${t.reply.reason}`) : '',
          refPd: t.refPd || t.pd || null,
          groups: groupsFor(c, t, me)
        })),
        groups: B.list(c.s.groups).map(g => ({ id: g.id, name: g.name, lead: S.leadNames(g.id) }))
      },
      note: '登记后由原组核实剩余投入，不需要接单。新增的工作请选择派发'
    };
  },
  check: (c, p, S, me) => {
    const l = todo(c, p), gone = (p.items || []).filter(i => i.how).length - l.length;
    return {
      errors: [
        l.length ? null : { field: 'items', text: '请至少登记或派发一项' },
        ...l.map((i): FieldError | null => {
          const t = c.s.tasks[i.taskId], g = B.pick(c.s.groups, i.groupId), field = `items.${i.taskId}.groupId`;
          return !g ? { field, text: S.sp(`请为“${S.task(t.id)}”选择负责组`) }
            : groupsFor(c, t, me).includes(g.id) ? null
            : g.kind !== KIND[t.phase] ? { field, text: S.sp(`${t.phase}任务请选择${KIND[t.phase]}类的组`) }
            : { field, text: unlinked(c.s, t.componentId!, g) };
        })
      ],
      warnings: [gone ? `${gone} 项已由他人处理，本次跳过` : null]
    };
  },
  // 右边写这次会登记几项、派几项、还剩几项
  extra: (c, p, _S, _r, me) => {
    const l = todo(c, p), n = (how: string) => l.filter(i => i.how === how).length;
    return { count: { had: n('登记'), sent: n('派发'), left: openTo(c, { demandId: p.demandId }, me).length - l.length } };
  },
  run: x => {
    const { s, S } = x, l = todo(x.c, x.p), had = l.filter(i => i.how === '登记'), sent = l.filter(i => i.how === '派发');
    for (const { taskId, groupId, how } of l) {
      const t = s.tasks[taskId];
      Object.assign(t, { groupId, reply: null, asks: [], people: [], count: 0, ownerId: null });
      if (how === '登记') t.had = { by: x.by, on: x.today };
      else {
        delete t.had;
        t.sentOn = x.today;
      }
      x.log('task', t.id, how === '登记' ? `登记已有分工：由${S.group(groupId!)}负责，投入待核实` : `分工：${S.nameOf(t)}，负责组为${S.group(groupId!)}`, { demandId: t.demandId });
    }
    work.relink(s, B.uniq(l.flatMap(i => s.tasks[i.taskId].serves)));
    // 一个组只说一次；只有派发的才请他接单
    for (const g of B.uniq(l.flatMap(i => i.groupId || []))) {
      const own = had.filter(i => i.groupId === g), fresh = sent.filter(i => i.groupId === g), to = headsTold(s, g);
      x.line(`${S.group(g)}：${[own.length && `登记 ${own.length} 项`, fresh.length && `派发 ${fresh.length} 项`].filter(Boolean).join('，')}`);
      if (own.length) x.tell(to, `已登记${S.group(g)}原有的 ${own.length} 项工作，无需接单，请核实剩余投入`, own.length === 1 ? link(own[0].taskId) : { kind: 'group', id: g }, '核实投入');
      if (fresh.length)
        x.tell(to, `新任务待接单：${fresh.length === 1 ? S.taskFull(fresh[0].taskId) : `共 ${fresh.length} 项`}，请回复预计就绪日`, link(fresh[0].taskId), '接单并回复预计就绪日');
    }
    x.title = [had.length && `已登记 ${had.length} 项原有工作`, sent.length && `已派发 ${sent.length} 项新工作`].filter(Boolean).join('，');
    x.after(c => {
      const left = openTo(c, { demandId: x.p.demandId }, x.me);
      if (left.length) x.line(`其余 ${left.length} 项归属待定（${mix(left)}），可继续登记`, 3);
    });
    if (had.length) x.line('登记的工作待组长核实投入，核实前不计入人力占用', 2);
    x.link = x.p.demandId ? { kind: 'demand', id: x.p.demandId } : { page: 'home', params: {} };
    if (act.can('work.hand', x.p.demandId ? { demandId: x.p.demandId } : {}).ok && openTo(x.c, x.p, x.me).length > l.length)
      x.act = { label: '继续登记', to: { type: 'work.hand', payload: x.p.demandId ? { demandId: x.p.demandId } : {} } };
  }
});

/* ---------- 组长：登记给本组的，还剩多少、谁在做 ---------- */
const ROW = {
  taskId: must(id('tasks')),
  how: word('安排', '做完', '关联', '退回'),
  people: list(id('people'), 100), count: num(0, 999), ownerId: id('people'), ratio: num(5, 100),
  /** 今天起还剩几人天 */
  left: num(0, 999),
  /** 实际哪天开始的；没开始的空着 */
  startedOn: day,
  /** 哪天做完的 */
  on: day,
  /** 和哪条已有任务是同一件事 */
  sameId: id('tasks'),
  reason: text(200)
};
const CHECK = { groupId: id('groups'), taskIds: list(id('tasks'), MANY), items: fill(list(obj(ROW), MANY)) };
type Check = Args<typeof CHECK>;
type Row = NonNullable<Check['items']>[number];
// 只有本组组长、替没有组长的组办事的人、代办的管理员能核实
const asked = (c: Calc, p: Check, me: Person | null): Task[] => B.list(c.s.tasks).filter(t => unsure(t) && (
  p.taskIds ? p.taskIds.includes(t.id) : p.groupId ? t.groupId === p.groupId : !!me && isHead(c.s, t.groupId, me.id)));
const mine = (c: Calc, p: Check, me: Person | null): Task[] => asked(c, p, me).filter(t => standsFor(c.s, t.groupId, me));
/** 代哪几个组办的 */
const proxied = (c: Calc, ids: (Id | null)[], me: Person | null): Id[] => B.uniq(ids.flatMap(g => (g && !isHead(c.s, g, me?.id) ? g : [])));
const twins = (c: Calc, t: Task) => (t.arNos.length
  ? B.list(c.s.tasks).filter(k => k.id !== t.id && k.demandId === t.demandId && k.phase === t.phase && k.groupId === t.groupId && (!k.componentId || !t.componentId || k.componentId === t.componentId) && k.state !== '已取消' && !unsure(k))
  : []);
/** 测试的前序还在做的。同样待核实的不算：多半早做完了，只是还没登记，提醒一句 */
const undone = (c: Calc, t: Task) => (t.phase === '测试' ? t.after.map(i => c.s.tasks[i]).filter(k => k && isOpen(k) && !unsure(k)) : []);
const done = (c: Calc, p: Check) => (p.items || []).filter(i => i.how && B.pick(c.s.tasks, i.taskId) && unsure(c.s.tasks[i.taskId]));
const seatOf = (c: Calc, i: Row) => {
  const t = c.s.tasks[i.taskId], people = i.people || [];
  return { taskId: t.id, groupId: t.groupId!, people, count: people.length || i.count || 0, ownerId: i.ownerId || people[0] || null, ratio: i.ratio ?? 100, pd: i.left ?? null, startOn: null };
};
export const workCheck = def('work.check', {
  in: CHECK,
  name: '核实投入',
  need: 3,
  groups: (c, p, me) => (p.items ? p.items.map(i => B.pick(c.s.tasks, i.taskId)?.groupId)
    : p.taskIds ? p.taskIds.map(i => B.pick(c.s.tasks, i)?.groupId) : p.groupId ? [p.groupId] : ledBy(c.s, me?.id).map(g => g.id)),
  load: true,
  why: p => B.uniq((p.items || []).map(i => (i.reason || '').trim()).filter(Boolean)).join('；'),
  gate: (c, p, S, me) => {
    if (p.items?.length || mine(c, p, me).length) return null;
    const [t] = asked(c, p, me);
    return t ? checkBy(c, S, t.groupId) : '暂无待核实的工作';
  },
  form: (c, p, S, me) => {
    const ts = mine(c, p, me), by = proxied(c, ts.map(t => t.groupId), me);
    return {
      title: ts.length === 1 ? `核实投入：${S.taskFull(ts[0].id)}` : `核实投入：${ts.length} 项已登记的工作`,
      vals: {
        reason: '',
        items: p.items || ts.map((t): Row => {
          const people = sugIds(c, t).filter(i => linkedOn(c.s.people[i], t.groupId, c.today));
          return { taskId: t.id, how: null, people, count: people.length || 1, ownerId: people[0] || null, ratio: t.ratio || 100, left: t.pd || null, startedOn: null, on: c.today, sameId: null, reason: '' };
        })
      },
      opts: {
        rows: ts.map(t => ({
          id: t.id, name: S.taskFull(t.id), ars: t.arNos, phase: t.phase, groupId: t.groupId!,
          mode: c.s.groups[t.groupId!].mode,
          ref: t.suggest ? S.sp(`DevOps 参考值：${t.suggest.names.join('、') || '人员未填写'}，工作量 ${t.suggest.work && t.suggest.work !== '没写' ? t.suggest.work : '未填写'}`) : '',
          need: S.wantLine(c.needsOf(t)) || '',
          twins: twins(c, t).map(k => ({ id: k.id, name: S.task(k.id), text: S.sp(`${S.who(k)}，${S.taskState(k).word}`) }))
        })),
        people: Object.fromEntries(B.uniq(ts.map(t => t.groupId!)).map(g => [g, c.members(g).map(q => ({ id: q.id, name: q.name }))]))
      },
      now: by.length ? [`代${by.map(g => S.group(g)).join('、')}核实${by.some(g => headsOf(c.s, g).length) ? '，保存后通知组长' : ''}`] : [],
      note: '安排剩余工作后占用人力。未处理的保留，可继续核实'
    };
  },
  check: (c, p, S, me) => {
    const l = done(c, p), gone = (p.items || []).filter(i => i.how).length - l.length,
      join = kit.joined(c, S, new Map(l.flatMap(i => (i.how === '关联' && i.sameId && c.s.tasks[i.sameId] ? [[i.taskId, i.sameId]] : []))));
    return {
      errors: [
        l.length ? null : { field: 'items', text: '请至少核实一项' },
        ...l.flatMap((i): (FieldError | null)[] => {
          const t = c.s.tasks[i.taskId], f = (k: string) => `items.${t.id}.${k}`, before = i.how === '做完' || i.startedOn ? undone(c, t) : [];
          if (!standsFor(c.s, t.groupId, me)) return [{ field: f('how'), text: S.sp(`“${S.task(t.id)}”${checkBy(c, S, t.groupId)}`) }];
          if (i.how === '退回') return [i.reason?.trim() ? null : { field: f('reason'), text: '请填写退回原因，供 SE 重新分工' }];
          if (i.how === '做完') return [
            V.date(i.on, f('on'), '请填写完成日期') || (i.on! > c.today ? { field: f('on'), text: '完成日期不能晚于今日' } : null),
            before.length ? { field: f('on'), text: S.sp(`前序任务尚未完成：${before.map(k => S.task(k.id)).join('、')}，测试不能登记为已完成`) } : null
          ];
          if (i.how === '关联') return [
            !i.sameId ? { field: f('sameId'), text: '请选择已有任务' }
              : twins(c, t).some(k => k.id === i.sameId) ? (w => (w ? { field: f('sameId'), text: w } : null))(join.errs.get(t.id)) : { field: f('sameId'), text: '请选择本需求中同类型、同部件、同组的任务' }
          ];
          return [
            ...(i.startedOn
              ? [
                before.length ? { field: f('startedOn'), text: S.sp(`前序任务尚未完成：${before.map(k => S.task(k.id)).join('、')}`) } : null,
                i.startedOn > c.today ? { field: f('startedOn'), text: '实际开始日不能晚于今日' } : null,
                i.startedOn < c.s.calendar.range.from ? { field: f('startedOn'), text: `实际开始日不能早于工作日历的起始日 ${S.date(c.s.calendar.range.from)}` } : null
              ]
              : []),
            V.pos(i.left, f('left'), '请填写今日起剩余工作量'),
            ...(kit.asErr(c, seatOf(c, i), S, f('')) as (FieldError | null)[]).filter(e => e?.field !== f('pd'))
          ];
        })
      ],
      warnings: [
        gone ? `${gone} 项已由他人处理，本次跳过` : null,
        ...join.notes,
        ...l.filter(i => i.how === '做完' || i.startedOn).map(i => {
          const t = c.s.tasks[i.taskId], w = t.phase === '测试' ? t.after.map(k => c.s.tasks[k]).filter(k => k && unsure(k)) : [];
          return w.length ? S.sp(`${S.task(t.id)}的前序开发尚未核实投入：${w.map(k => S.task(k.id)).join('、')}。请确认所测代码已完成`) : null;
        })
      ]
    };
  },
  loadOf: x => {
    const ts = (x.p.items || []).map(i => x.c.s.tasks[i.taskId]).filter(Boolean), g = B.uniq(ts.flatMap(t => t.groupId || []));
    return [...g, ...(x.p.items || []).flatMap(i => i.people || [])];
  },
  extra: (c, p) => {
    const l = done(c, p), n = (how: string) => l.filter(i => i.how === how).length;
    return { count: { plan: n('安排'), done: n('做完'), same: n('关联'), back: n('退回') } };
  },
  run: x => {
    const { s, S, today: on } = x, l = done(x.c, x.p), of = (how: string) => l.filter(i => i.how === how), back = of('退回'), by = proxied(x.c, l.map(i => s.tasks[i.taskId].groupId), x.me);
    for (const i of l) {
      const t = s.tasks[i.taskId], log = (word: string) => x.log('task', t.id, `核实投入${by.includes(t.groupId!) ? `（代${S.group(t.groupId)}）` : ''}：${word}`, { demandId: t.demandId });
      if (i.how === '关联') kit.same(x, t.id, i.sameId!);
      else if (i.how === '退回') {
        t.reply = { how: '退回', readyOn: null, reason: i.reason!.trim(), on, by: x.by };
        delete t.had;
        log(`退回 SE，原因：${t.reply.reason}`);
      } else if (i.how === '做完') {
        Object.assign(t, { state: '已完成', doneOn: i.on, startedOn: t.startedOn || i.on, left: 0 });
        // 测试做完要有结论，合入和发布都看它
        if (t.phase === '测试') {
          const id = x.id('R');
          s.rounds[id] = { id, testId: t.id, no: 1, result: '通过', on: i.on!, by: x.by, targetIds: t.serves.slice(), report: '', scope: '全部', reason: '', fixIds: [] };
        }
        log(`${S.date(i.on!)}已完成`);
        handOver(x, t);
      } else {
        kit.assign(x, seatOf(x.c, i), true);
        if (i.startedOn) begin(x, t, i.startedOn, i.left!);
        log(`${S.who(t)}，今日起剩余 ${B.num(i.left!)} 人天${i.startedOn ? `，${S.date(i.startedOn)}开始` : ''}`);
      }
    }
    for (const g of by) {
      const n = l.filter(i => x.c.s.tasks[i.taskId].groupId === g).length;
      x.line(`代${S.group(g)}核实 ${n} 项`, 1);
      x.tell(headsOf(s, g), `${S.person(x.by)}已代${S.group(g)}核实 ${n} 项工作的投入，请核对`, { kind: 'group', id: g });
    }
    if (back.length) {
      const to = B.uniq(back.flatMap(i => S.hand(s.tasks[i.taskId]).who)), g = B.uniq(back.map(i => S.group(s.tasks[i.taskId].groupId))).join('、');
      x.tell(to, `${g}退回 ${back.length} 项已登记的工作，原因：${B.uniq(back.map(i => i.reason!.trim())).join('；')}`, link(back[0].taskId), '重新确认负责组');
    }
    // 晚了的写进回执，告诉管理人一次
    x.after((c, S1) => {
      const late = of('安排').map(i => s.tasks[i.taskId]).flatMap(t => c.needsOf(t).filter(w => w.ok === false).slice(0, 1).map(w => ({ t, w })));
      for (const { t, w } of late.slice(0, 5)) x.line(`${S1.task(t.id)}：${S1.late(w, t)}`, 1);
      const own = mgrs(s, B.uniq(late.flatMap(({ t }) => t.serves.map(i => s.targets[i].trainId))));
      if (late.length) x.tell(own, `已核实的工作中，${late.length} 项晚于截止日`, link(late[0].t.id), '协调就绪日');
    });
    const word = ([['安排', '安排'], ['做完', '确认完成'], ['关联', '关联'], ['退回', '退回']] as const).flatMap(([how, w]) => (of(how).length ? `${w} ${of(how).length} 项` : []));
    x.title = `已核实投入：${word.join('，')}`;
    x.link = l.length === 1 ? link(l[0].taskId) : { kind: 'group', id: s.tasks[l[0].taskId].groupId! };
    x.after(c => {
      const left = B.list(c.s.tasks).filter(t => unsure(t) && t.groupId === s.tasks[l[0].taskId].groupId).length;
      if (left) x.line(`其余 ${left} 项待核实`, 3);
    });
  }
});
