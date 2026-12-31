// 组长接单：一条活哪天能给。按期还是晚几天都是比出来的，不让组长先选是哪一种。
// 团队页最上面那张清单、接单抽屉，都用这里的 Answer。
import * as B from '../../plan/base.ts';
import { act, store } from '../ui/store.ts';
import { calc, calcFresh } from '../../plan/calc.ts';
import { say as cbSay, sayer, sp } from '../../plan/say.ts';
import { candidates } from '../../plan/act-team.ts';
import { isHead } from '../../plan/crew.ts';
import { askOf } from '../../plan/act-work.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Calc } from '../../plan/calc.ts';
import type { Payload } from '../../plan/ops.ts';
import type { Day, Id, Task as PlanTask, Train } from '../../plan/types.ts';
import type { LoadPart } from '../ui/charts.tsx';
import type { Kids } from '../ui/kit.tsx';
import type { CtxOf, OptsOf, ValsOf } from './forms.ts';
import type { Pile, PileRow, TaskRow } from './types.ts';
import { Tasks, assignAll, byCount, placedWord } from './team.tsx';

const C = U.C, { h, icon, cx } = U, { useMemo, useEffect } = U.hooks as typeof import('preact/hooks');
type Need = TaskRow['needs'][number];
/** 接单抽屉给的一条：照现在的人手哪天能给、谁来做、再加谁能提前 */
type Tip = OptsOf<'work.reply'>['rows'][number];
type Help = NonNullable<Tip['help']>;
type Crew = NonNullable<Tip['as']>;
type Said = NonNullable<CtxOf<'work.reply'>['pv']['rows']>[number];
/** 照填的试出来的样子；还没填够、没试的是空的 */
type Tryout = Partial<Pick<Said, 'readyOn' | 'assign' | 'ok'>> & { needs?: Need[] };
/** 交上去的一条 */
type Sent = NonNullable<Payload<'work.reply'>['items']>[number];
/** 一条任务正在填的。way：空是接单，hard 是反馈人力不足，back 是退回 */
export interface Fill { pd?: number | null; readyOn?: Day | null; reason?: string | null; way?: '' | 'hard' | 'back' }
/** 试算出来的一条。late：赶不上，而且不是在等前面的 */
interface Try { row: Tip; item: Sent; res: Tryout; on: Day | null; help: Help | null; why: string; front: string; late: boolean }
/** 组长在表里改过的人天，没改过的没有 */
type Pds = Record<Id, number | null | undefined>;
const S = () => store.state,
  today = () => store.today(),
  verb = (t: TaskRow) => cbSay.can(S().tasks[t.id]),
  dueName = (t: TaskRow) => cbSay.dueName(S().tasks[t.id]);
const HARD = ['近两周人力已排满', '有成员请假', '正在支持其他班次'], BACK = ['不属于本组职责', '任务范围不明确', '与其他任务重复'];
// 这条活涉及哪几列火车；没有对应班次的算“还没定班次”
const at = (t: TaskRow): string[] => {
  const l = [...new Set(t.serves.map((x) => S().targets[x.id]?.trainId).filter(Boolean))];
  return l.length && t.needs.some((n) => n.shift) ? l : ['none'];
};
// 有要的日子、没有班次：不随火车的（和 C.Needs 一个说法）。两样都没有，才是还没定班
const alone = (n: Need) => (n.shift || !n.by ? '' : n.basis === '写的' ? 'SE 填写' : '不随火车');
// 前面那条还没人答：这条照样能先接
const front = (t: TaskRow) => cbSay.front(S().tasks[t.id]);
const lateSay = (n: Need, t: TaskRow) => sp(`${cbSay.point(S().tasks[t.id])}晚 ${n.late} 天（${n.shift || `截止日 ${cbSay.date(n.by)}`}）`);
// 试算下面那行：哪班晚几天，别的能不能按期，后面一步估了没有
const facts = (res: Tryout, t: TaskRow) => {
  const w = (res.needs || []).filter((n) => n.by),
    bad = w.filter((n) => n.ok === false),
    good = w.filter((n) => n.ok),
    sure = good.filter((n) => !n.unsure),
    soft = good.filter((n) => n.unsure),
    at = (l: Need[]) => l.map((n) => n.shift).filter(Boolean).join('、') || '其他目标';
  return [
    ...bad.map((n) => lateSay(n, t)),
    ...(
      !bad.length
        ? [soft.length ? '暂可按期就绪' : sure.length > 0 && '可按期就绪']
        : [sure.length > 0 && `${at(sure)}可按期就绪`, soft.length > 0 && `${at(soft)}暂可按期就绪`]
    )
  ].flatMap((x) => (x ? [x] : []));
};
const onTime = (res: Tryout, wait: string) =>
  !wait && res.ok === true && (res.needs || []).some((n) => n.by) && !(res.needs || []).some((n) => n.unsure);
// 几人天：组长填过的听他的（清空了就是空），没填过的用 SE 估的，再没有就用平台写的
const pdOf = (t: TaskRow, x?: number | null) => (x !== undefined ? x : t.pd || t.refPd || null);
// ───── 试算：照组里现在的人手，每条哪天能给。一条接一条算，前面几条用掉的人后面看得见 ─────
export const useTry = (tasks: TaskRow[], on: boolean, pds: Pds) => useMemo((): Record<Id, Try> => {
  if (!on || !tasks.length) return {};
  const fm = act.form('work.reply', { items: tasks.map((t) => ({ taskId: t.id, pd: pdOf(t, pds[t.id]) })) }), rows = fm.opts.rows;
  const pv = act.preview('work.reply', {
    items: fm.vals.items.map((k, i) => ({ ...k, assign: null, readyOn: rows[i].autoOn })),
    onlyReply: true,
    reason: ''
  });
  // 存的就是行里写的那天，不是要的日子。前面还没人答的，这个日子只是估的，不算晚
  return Object.fromEntries(
    rows.map((r, i) => {
      const res: Tryout = (pv.rows || [])[i] || {}, ft = front(tasks[i]);
      return [
        r.taskId,
        {
          row: r,
          item: { ...fm.vals.items[i], assign: null, readyOn: r.autoOn },
          res,
          on: r.autoOn,
          help: r.help || null,
          why: r.why || '',
          front: ft,
          late: res.ok === false && !ft
        }
      ];
    })
  );
}, [S(), store.me().id, on, tasks.map((t) => t.id).join(), JSON.stringify(pds)]);
const look = (item: Sent): Tryout =>
  (act.preview('work.reply', { items: [{ ...item, how: '接', assign: null }], onlyReply: true, reason: '' }).rows || [])[0] || {};
// 直接保存，回执留在原处；没存上也在原处说
let sending = false;
const send = async (items: Sent[]) => {
  if (sending) return false;
  sending = true;
  U.refresh();
  const r = await act.commit('work.reply', { items, onlyReply: true, reason: '' });
  sending = false;
  // 填的不对时写清没存上的是回复；断线、别人先改了，照连接层的标题
  const { ok, receipt, trouble, errors } = r;
  U.receipt(
    ok
      ? receipt
      : {
        title: trouble.code === 'check' ? '回复未保存' : trouble.title,
        changes: errors.length ? errors.map((e) => e.text) : [trouble.text],
        tone: 'warn'
      }
  );
  return ok;
};
// ───── 哪天能给：左边填日子，右边一个目标一行，当场变 ─────
// v：见 Fill；auto：照现在的人手算出来的那天
const trainOf = (n: Need): Train | undefined => S().trains[S().targets[n.targetId || '']?.trainId];
const mgr = (n: Need) => {
  const l = (trainOf(n)?.managers || []).map((i) => cbSay.person(i));
  return l.join('、') || '管理员';
};
// 照现在的人手赶不上、再加上谁就赶得上的那一天。选了那天，分人时把这几个人带出来；没选就照旧
const plus = (help: Help | null | undefined, d: Day | null | undefined, auto: Day | null | undefined) => (
  help && d && auto && d < auto && d >= help.readyOn! ? help : null
);
const toAssign = (t: TaskRow, v: Fill, help: Help | null, auto: Day | null) => {
  const p = !v.way && plus(help, v.readyOn, auto);
  return { taskId: t.id, ...((v.pd || 0) > 0 && v.pd !== t.pd ? { pd: v.pd } : {}), ...(p ? { people: p.people, ratio: p.ratio } : {}) };
};
// 接过单、又被请提前、还没答的：没改早就得写明为什么，改早了那一格收起来
const req = (t: TaskRow) => {
  const x = S().tasks[t.id], a = took(t) && x.state === '等分配' && askOf(calc(S()), x);
  return a && !a.nudge ? a : null;
};
// 原来答的那天。已经过了的不算数：不预填，也谈不上维持
const kept = (t: TaskRow) => (t.reply && t.reply.readyOn && t.reply.readyOn >= today() ? t.reply.readyOn : null);
const stay = (t: TaskRow, v: Fill) => !v.way && !!v.readyOn && !!kept(t) && v.readyOn >= kept(t)! && !!req(t);
export interface AnswerProps {
  t: TaskRow;
  v: Fill;
  set: (part: Fill) => void;
  auto?: Day | null;
  help?: Help | null;
  why?: string | null;
  /** 在表里直接办的，分人时把人带出来 */
  direct?: boolean;
  /** 人天在表里填，这里不再给一格 */
  noPd?: boolean;
  children?: Kids;
}
export const Answer = ({ t, v, set: put, auto, children, noPd, help, direct, why }: AnswerProps) => {
  const r = req(t),
    want = r && r.wantBy,
    set = (part: Fill) => put(
      part.readyOn && t.reply && t.reply.readyOn && part.readyOn < t.reply.readyOn ? { ...part, reason: '' } : part
    );
  const wait = front(t),
    hard = v.way === 'hard',
    back = v.way === 'back',
    res: Tryout = !back && (v.pd || 0) > 0 && v.readyOn ? look({ taskId: t.id, pd: v.pd, readyOn: v.readyOn, reason: v.reason || '' }) : {},
    needs = (res.needs || t.needs),
    seen = new Set<Day>(),
    rush = !hard && !!v.readyOn && (auto ? v.readyOn < auto && !plus(help, v.readyOn, auto) : !!wait);
  const quick = ([
    auto && [auto, '按当前人力'],
    want && want >= today() && [want, cbSay.wish(S().tasks[t.id])],
    ...t.needs.filter((n) => n.by && n.by >= today()).map((n) => [n.by, `${n.shift || ''}${n.shift ? ' ' : ''}截止日`])
  ] as ([on: Day, name: string] | '' | false | null | undefined)[]).flatMap((x) => (x && !seen.has(x[0]) && seen.add(x[0]) ? [x] : []));
  const say = (picks: string[], ph: string) => h('div', { class: 'team-a-w' },
    h('input', {
      class: 'in',
      value: v.reason || '',
      placeholder: ph,
      'aria-label': ph,
      onInput: (e) => set({ reason: e.currentTarget.value })
    }),
    h('div', { class: 'picks' },
      picks.map((p) => h(
        'button',
        { type: 'button', key: p, class: 'pick', 'aria-pressed': v.reason === p ? 'true' : 'false', onClick: () => set({ reason: p }) },
        p
      ))
    )
  );
  if (back)
    return h('div', { class: 'team-a' },
      h('div', { class: 'team-a-l' }, h('b', null, '退回 SE 调整分工'), say(BACK, '请填写退回原因')),
      h('div', { class: 'mut team-a-s' }, `退回后由 SE 重新分工，${t.serves.some((x) => S().targets[x.id]?.plan) ? '正式计划和' : ''}其他组的任务不变。`),
      children
    );
  return h('div', { class: 'team-a' },
    h('div', { class: 'team-a-l' },
      h('div', { class: 'team-a-d' },
        !noPd && h('label', null,
          h('span', { class: 'mut' }, '预估工作量'),
          h('span', { class: 'unit' },
            h('input', {
              class: 'in sm num team-pd',
              type: 'number',
              min: 0.5,
              step: 0.5,
              value: v.pd ?? '',
              'aria-label': '预估工作量（人天）',
              onInput: (e) => set({ pd: e.currentTarget.value === '' ? null : +e.currentTarget.value })
            }),
            '人天'
          )
        ),
        h('label', null,
          h('span', { class: 'mut' }, hard ? '最早就绪日' : '预计就绪日'),
          h(C.Date, {
            sm: true,
            min: today(),
            value: v.readyOn,
            'aria-label': hard ? '最早就绪日' : '预计就绪日',
            onChange: (d) => set({ readyOn: d || null })
          })
        )
      ),
      hard
        ? [say(HARD, '请填写人力不足的原因，供开发经理协调'), !((v.pd || 0) > 0) && h('p', { class: 'cap t-warn' }, '请先填写预估工作量')]
        : quick.length > 0 && h('div', { class: 'picks' },
          quick.map(([d, name]) => h(
            'button',
            {
              type: 'button',
              key: d,
              class: 'pick',
              'aria-pressed': v.readyOn === d ? 'true' : 'false',
              onClick: () => set({ readyOn: d })
            },
            sp(`${name} ${U.md(d)}${plus(help, d, auto) ? `，需${help!.act}` : ''}`)
          ))
        ),
      stay(t, v) && [h('b', null, '无法提前的原因'), say(HARD, '请填写无法提前的原因，供开发经理协调')],
      !hard && why && v.readyOn === auto && h('p', { class: 'cap' }, sp(why)),
      rush && !auto && h('p', { class: 'cap t-warn' }, sp(`${wait}，请确认能否在 ${cbSay.date(v.readyOn)}前就绪。`)),
      res.readyOn
        && v.readyOn
        && res.readyOn !== v.readyOn
        && h('p', { class: 'cap t-warn' }, sp(`${cbSay.date(v.readyOn)}为休息日，将按 ${cbSay.date(res.readyOn)}记录。`)),
      !hard
        && auto
        && v.readyOn
        && v.readyOn < auto
        && h('p', { class: 'cap t-warn' },
          sp(
            plus(help, v.readyOn, auto)
              ? `按当前人力，${cbSay.date(auto)}${verb(t)}；${help!.text}。${direct ? `选择“接单并${byCount(t.groupId) ? '安排人数' : '分配'}”时将自动带入。` : ''}`
              : `${why || `按当前人力，最早 ${cbSay.date(auto)}${verb(t)}`}。所填日期更早，请确认能否完成。`
          )
        )
    ),
    h('div', { class: 'team-a-r', role: 'status' },
      h(Cmp, { t, needs, on: res.readyOn, tip: (v.pd || 0) > 0 ? '待填写就绪日' : '待填写工作量', wait, rush })
    ),
    children
  );
};
// 几个目标对着看：截止日、这次填的日子、影响。延期交给谁协调写在表下面，一处说一遍
export interface CmpProps {
  t: TaskRow;
  needs: Need[];
  on?: Day | null;
  onName?: string;
  tip?: string;
  /** 在等前面的谁 */
  wait?: string;
  /** 填的比照人手算的早 */
  rush?: boolean;
}
export const Cmp = ({ t, needs, on, onName = '预计就绪日', tip = '待填写就绪日', wait, rush }: CmpProps) => {
  const blank = !on && onName === '预计就绪日'; // 就绪日还没填，先不下结论。预计完成日是算出来的，不在此列
  const bad = wait || blank ? [] : needs.filter((n) => n.ok === false),
    who = [...new Set(bad.flatMap((n) => mgr(n).split('、')))].join('、'),
    one = oneBasis(needs);
  const notes = [wait, who && `延期部分由${who}协调`, needs.some((n) => !n.by) && on && '未设置截止日的目标，记为本组建议'].filter(Boolean);
  if (!needs.length) return h('p', { class: 'mut' }, '暂无交付目标');
  return [
    h('div', { class: 'team-a-n th' }, ['交付目标', dueName(t), onName, '影响'].map((x) => h('span', { key: x }, x))),
    needs.map((n) => h('div', { key: n.targetId || n.shift, class: 'team-a-n' },
      alone(n)
        ? h('span', { class: 'mut' }, alone(n))
        : h(C.ShiftTag, {
          name: n.shift || null,
          trainId: n.trainId,
          color: trainOf(n)?.color || 0
        }),
      h('span', { class: cx('num', !n.by && 'mut') },
        n.by ? [cbSay.date(n.by), !one && cbSay.basis(n) && h('span', { class: 'cap' }, cbSay.basis(n))] : '未设置'
      ),
      h('span', { class: cx('num', !on && 'mut') }, on ? cbSay.date(on) : '待定'),
      !n.by ? h('span', { class: 'mut' }, '—')
        : n.ok == null || (blank && !wait) ? h('span', { class: 'mut' }, tip)
        : n.ok ? h(C.Status, { t: rush ? 'warn' : n.unsure ? 'open' : 'ok', text: rush ? '需提前完成' : n.unsure ? '暂可按期就绪' : '可按期就绪' })
        : wait ? h('span', { class: 'mut' }, '待前序任务确定')
        : h('b', { class: 'st t-bad' }, h(C.Mark, { t: 'bad' }), `晚 ${n.late} 天`)
    )),
    notes.length > 0 && h('p', { class: 'cap team-a-t' }, sp(notes.join('；') + '。'))
  ];
};
// 几条任务都要说的（后续工作量没估、按哪个班次算的），表下面各说一次；只有几条是这样的，写清是哪几条。rows: [{name, needs}]
const oneBasis = (needs: Need[]) => (
  needs.length && needs.every((n) => cbSay.basis(n) && n.basis === needs[0].basis)
    ? ({ 期望: '按产品期望的班次计算，尚未正式排期', 版本: '按部件版本对应的班次计算，尚未正式排期' } as Record<string, string>)[needs[0].basis]
    : ''
);
interface FootRow { name: string; needs: Need[] }
export const Foot = ({ rows }: { rows: FootRow[] }) => {
  const some = (hit: FootRow[]) => (
    hit.length === rows.length ? '' : hit.length > 2 ? `${hit.length} 项任务` : hit.map((r) => `“${r.name}”`).join('')
  ),
    key = (hit: FootRow[]) => hit.map((r) => r.name).join('|');
  const say = (hit: FootRow[], text: string, of = '') => hit.length > 0 && { key: key(hit), who: some(hit) && some(hit) + of, text };
  const softs = [...new Set(rows.flatMap((r) => r.needs.filter((n) => n.by && n.unsure).map((n) => n.unsure)))],
    bases = [...new Set(rows.map((r) => oneBasis(r.needs)).filter(Boolean))];
  const all = [
    ...softs.map((p) => say(rows.filter((r) => r.needs.some((n) => n.by && n.unsure === p)), `${p}工作量待估，截止日可能提前`, '的')),
    ...bases.map((b) => say(rows.filter((r) => oneBasis(r.needs) === b), b))
  ].flatMap((x) => (x ? [x] : []));
  // 接着说的还是那几条任务，名字不再写一遍
  return all.length > 0 && h('p', { class: 'cap team-foot' },
    sp(all.map((x, i) => (!i ? x.who : x.key === all[i - 1].key ? '' : x.who || '全部任务') + x.text).join('；') + '。')
  );
};
// 三种说法合成要交的那一条。排不开也是接，只是一定要写最早哪天和难在哪
export const answerItem = (t: TaskRow, v: Fill): Sent => ({
  taskId: t.id,
  how: v.way === 'back' ? '退回' : '接',
  readyOn: v.way === 'back' ? null : v.readyOn || null,
  reason: (v.reason || '').trim(),
  pd: v.pd || null,
  assign: null
});
export const answerOff = (t: TaskRow, v: Fill) => (
  v.way === 'back' ? ((v.reason || '').trim() ? '' : '请填写退回原因')
    : !((v.pd || 0) > 0) ? '请先填写预估工作量'
    : !v.readyOn && (v.way || !front(t)) ? '请选择预计就绪日'
    : v.way === 'hard' && !(v.reason || '').trim() ? '请填写人力不足的原因'
    : stay(t, v) && !(v.reason || '').trim() ? '请填写无法提前的原因'
    : ''
);
// 按钮上写真记下来的那天：填了周末会顺到下一个工作日
const onOf = (t: TaskRow, v: Fill) => v.readyOn && (look({ taskId: t.id, pd: v.pd, readyOn: v.readyOn, reason: '' }).readyOn || v.readyOn);
// 已经接过的是改日子，不再说“接”
const took = (t: TaskRow) => !!t.reply && t.reply.how !== '退回';
export const answerWord = (t: TaskRow, v: Fill) => {
  if (v.way === 'back') return '退回 SE';
  if (took(t)) return !v.readyOn ? '调整就绪日' : sp(`${kept(t) !== onOf(t, v) ? '调整为' : req(t) ? '确认维持' : '保持'} ${cbSay.date(onOf(t, v))}`);
  const res: Tryout = (v.pd || 0) > 0 && v.readyOn ? look({ taskId: t.id, pd: v.pd, readyOn: v.readyOn, reason: '' }) : {}, wait = front(t);
  return v.way === 'hard' || (res.ok === false && !wait) ? '接单并反馈延期' : onTime(res, wait) ? '按期接单' : '接单';
};
/** sent：已经接过的 */
export interface WaysProps { t: TaskRow; v: Fill; set: (part: Fill) => void; auto?: Day | null; sent?: boolean }
export const Ways = ({ t, v, set, auto, sent }: WaysProps) => (
  v.way
    ? h('button', { type: 'button', class: 'go', onClick: () => set({ way: '', reason: '', readyOn: v.readyOn || auto || null }) },
      sent ? '返回' : '返回接单'
    )
    : [
      !req(t) && h('button', { type: 'button', class: 'go', onClick: () => set({ way: 'hard', reason: '', readyOn: null }) }, '反馈人力不足'),
      h('button', { type: 'button', class: 'go', onClick: () => set({ way: 'back', reason: '' }) }, '退回 SE 调整分工')
    ]
);
// ───── 答晚了的：已经交到经理那边，组长不用再追。只有要协调的那位经理看到红的 ─────
// 该组长自己办的：没答、答的过期了、被请再看看
const lates = (t: TaskRow) => t.needs.filter((n) => n.ok === false),
  own = (t: TaskRow) => (t.asks || []).some((a) => !a.done) || t.hand?.code === '过期' || t.reply === null && t.state === '等分配';
// 谁在协调：底座给了就用底座的；跟着别的任务晚的那种它不单列，按班次的管理人算
const bosses = (ts: TaskRow[]): Id[] => [
  ...new Set(
    ts.flatMap((t) => (
      t.coord
        ? t.coord.by
        : lates(t).flatMap((n) => {
          const m = trainOf(n)?.managers || [];
          return m.length ? m : [''];
        })
    ))
  )
];
const onMe = (l: TaskRow[]) => bosses(l).includes(store.me().id),
  fixing = (l: TaskRow[]) => {
    const b = bosses(l).map((i) => (i ? cbSay.person(i) : '管理员'));
    return onMe(l) ? '待协调' : sp(`待${b.length > 2 ? `${b[0]}等 ${b.length} 人` : b.join('、')}协调`);
  };
// 接了还没定人的，“现在怎样”：晚几天只在这里说一遍，后面跟谁在协调
// 一行放不下就在逗号那里断开
const subOf = (l: (string | false | null | undefined)[], by: string) => {
  const s = l.filter(Boolean).join('，');
  return [s && `${sp(s)}，`, h('span', { class: 'team-by' }, by)];
};
const lateAt = (t: TaskRow) => lates(t).map((n) => lateSay(n, t));
const Now = ({ t }: { t: TaskRow }) => {
  const l = lates(t), n: Partial<TaskRow['now']> = t.now || {};
  if (!l.length || own(t)) return h(C.Now, { t });
  const late = lateAt(t), said = /晚 \d+ 天/.test(n.sub || '');
  return h(C.Now, {
    text: n.text,
    tone: onMe([t]) ? 'bad' : 'idle',
    sub: subOf([n.sub, !said && late.slice(0, 2).join('，')], fixing([t]))
  });
};
// 赶得上，但后面那一步还没估：不给绿勾，也不说“按期”
const soft = (needs?: Need[]) => (needs || []).some((n) => n.unsure && n.ok !== false);
// 看板上的一条：任务、给谁用、几人天、照现在的人手、一个按钮
// 几列的经理都请过的，各要哪天都摆出来，要得早的在前；一次答复全部关掉
const openAsks = (t: TaskRow) => (t.asks || []).filter((a) => !a.done).sort((a, b) => (a.wantBy || '9').localeCompare(b.wantBy || '9'));
const askLines = (asks: { text: string; wantBy: Day | null; by: string }[], on: Day | null | undefined) => asks.map((a, i) => h('p', { key: i, class: 'team-hint' },
  sp(`${a.by}：${a.text}${on && a.wantBy && on > a.wantBy ? `。按 ${cbSay.date(on)}回复，晚 ${B.daysBetween(a.wantBy, on)} 天` : ''}`)));
const Task = ({ t }: { t: TaskRow }) => h('div', { class: 'team-r-n' },
  h(C.Name, { to: ['task', t.id] }, sp(t.fullName)),
  h('div', { class: 'cap team-r-p' },
    t.componentId && h(C.Part, { id: t.componentId, versionId: t.version && t.version.id }),
    t.scope && h('span', { class: 'cut' }, t.scope),
    t.shared && h('span', { class: 'nw' }, '多个目标共用，工作量只计一次')
  )
);
interface RowProps {
  t: PileRow;
  /** 试算的结果：等接单的都有，已经接了的展开才有 */
  tr?: Try | null;
  can: boolean;
  wait: boolean;
  open: boolean;
  onOpen: () => void;
  pd?: number | null;
  onPd: (pd?: number | null) => void;
  /** 展开以后填了、还没交的 */
  ans?: Fill;
  onAns: (v: Fill) => void;
  pick: { can: boolean; on: boolean; set: (on: boolean) => void };
}
function Row({ t, tr, can, pick, open, onOpen, pd, onPd, ans, onAns, wait }: RowProps) {
  const asks = openAsks(t), ask = asks[0],
    est = pdOf(t, pd),
    res: Tryout = tr ? tr.res : {},
    need = !!tr && !((est || 0) > 0),
    dated = t.needs.some((n) => n.by);
  const v: Fill = {
    pd: est || null,
    readyOn: tr ? tr.on : null,
    reason: '',
    way: '',
    ...(t.reply && !wait ? { readyOn: kept(t) || (tr && tr.on) || null } : {}),
    ...ans
  },
    set = (part: Fill) => {
      if ('pd' in part) onPd(part.pd);
      const { pd: _, ...rest } = part;
      onAns({ ...ans, ...('pd' in part ? { readyOn: undefined } : {}), ...rest });
    };
  if (ans && ans.readyOn === undefined && tr) v.readyOn = tr.on;
  const box = !!tr && wait && !(t.pd > 0 && pd === undefined),
    b = facts(res, t),
    head = res.readyOn ? sp(`${cbSay.date(res.readyOn)}${verb(t)}`) : '',
    off = answerOff(t, v),
    pri = !can && wait ? null
      : open ? h(C.Btn, { sm: true, onClick: onOpen, 'aria-expanded': true }, '收起')
      : !wait
        ? (
          ask && can
            ? h(C.Btn, { sm: true, onClick: onOpen }, ask.redo ? '重新确认就绪日' : '回复提前请求')
            : act.can('task.assign', { taskId: t.id }).ok && h(C.Act, { type: 'task.assign', payload: { taskId: t.id }, sm: true },
              byCount(t.groupId) ? '安排人数' : '分配人员'
            )
        )
      : need ? h(C.Btn, { sm: true, off: '请先填写预估工作量' }, '接单')
      // 等接单、轮到我接的，一定试算过
      : tr!.late ? h(C.Btn, { sm: true, onClick: onOpen }, '查看延期影响')
      : h(C.Btn, { sm: true, 'aria-busy': sending, onClick: () => send([tr!.item]) },
        dated && tr!.on && !tr!.front && !soft(res.needs) ? '按期接单' : '接单'
      );
  // 要的日子为什么是这天、会不会更早，只说一句。后续工作量没估的写在整张表下面；下面有灰字的并成一行，写着前面哪天才好的只留那句
  const y = (tr && wait && !tr.front && !open && tr.why) || '',
    by = (wait && t.needs.find((n) => n.why && !/待估/.test(n.why))?.why) || '',
    under = !y || /^前/.test(y) ? y : [by, y].filter(Boolean).join('；');
  return h('div', { class: cx('team-r', open && 'open'), id: 'rp-' + t.id },
    h('div', { class: 'team-r-g' },
      // 一行只有一个记号，没人催的写在“现在怎样”里
      wait && can ? h('input', {
        type: 'checkbox',
        class: 'ck',
        checked: pick.on,
        disabled: !pick.can,
        'aria-label': sp(`选择接单：${t.fullName}`),
        ...U.tip(pick.can ? null : need ? '请先填写预估工作量' : '预计延期，需单独确认'),
        onChange: (e) => pick.set(e.currentTarget.checked)
      })
        : ask ? h(C.Mark, { t: 'warn' })
        : h('span', null),
      h(Task, { t }),
      h('div', { class: 'team-r-n' },
        h(C.Needs, { t, max: 3, done: !wait && !!ask }),
        by && !y && !open && h('div', { class: 'cap' }, sp(by))
      ),
      h('div', { class: 'team-r-e' },
        box
          ? h('span', { class: 'unit' },
            h('input', {
              class: 'in sm num team-pd',
              type: 'number',
              min: 0.5,
              step: 0.5,
              placeholder: '待估',
              value: est || '',
              'aria-label': sp(`${t.fullName}，预估工作量（人天）`),
              onInput: (e) => onPd(e.currentTarget.value === '' ? null : +e.currentTarget.value)
            }),
            '人天'
          )
          : h('div', null, !(t.pd > 0 || (t.refPd || 0) > 0) ? h('span', { class: 'mut' }, '工作量待估') : sp(`${t.pd || t.refPd} 人天`)),
        box && t.refPd
          ? h('div', { class: 'cap' }, est === t.refPd ? 'DevOps 参考值，可修改' : sp(`DevOps 参考值 ${t.refPd} 人天`))
          // 写不下的截断，停上去看全文
          : h(C.Clip, {
            n: 1,
            tag: 'div',
            class: 'cap',
            text: (t.suggest?.peopleText && t.suggest.people.length ? sp(`DevOps 负责人：${t.suggest.peopleText}，仅供参考`) : t.pdBy)
              || tr?.row.refText
              || ''
          })
      ),
      h('div', { class: cx('team-r-v', open && v.way && 'off') },
        ask ? asks.map((a, i) => h('div', { key: i }, a.line))
          : tr && wait ? (
            need ? h('span', { class: 'mut' }, '填写工作量后估算')
              : tr.front ? [h(C.Status, { t: 'open', text: tr.on ? head : '就绪日待定' }), h('div', { class: 'cap' }, tr.front)]
              : [
                h(C.Status, {
                  t: open && v.way ? 'open' : res.ok === false ? 'bad' : dated && tr.on && !soft(res.needs) ? 'ok' : 'open',
                  text: head || '就绪日待定'
                }),
                h('div', { class: 'cap' },
                  !head ? '近两周没有可安排的成员'
                    : open ? ''
                    : b.length ? b.map((x, i) => h('span', { key: x, class: 'team-by' }, x + (i < b.length - 1 ? '，' : '')))
                    : '未设置截止日，记为本组建议'
                )
              ]
          )
          : h(Now, { t })
      ),
      h('div', { class: 'team-r-b' },
        pri,
        can
          && !open
          && !(wait && tr && tr.late)
          && !need
          && !ask
          && h(C.IconBtn, { icon: 'down', sm: true, label: wait ? '调整就绪日或退回' : '调整就绪日', onClick: onOpen }),
        can && need && !open && h(C.IconBtn, { icon: 'down', sm: true, label: '反馈人力不足或退回', onClick: onOpen })
      ),
      under && h('div', { class: 'cap team-r-y' }, sp(under))
    ),
    open
      && can
      && h(Answer, { t, v, set, auto: tr && tr.on, help: tr && tr.help, why: tr && tr.why, direct: wait, noPd: box },
        h('div', { class: 'team-a-f' },
          h(
            C.Btn,
            {
              pri: true,
              off: off || null,
              'aria-busy': sending,
              onClick: async () => {
                if (await send([answerItem(t, v)])) onOpen();
              }
            },
            answerWord(t, v)
          ),
          !v.way && h(C.Act, { type: 'task.assign', payload: toAssign(t, v, tr ? tr.help : null, tr ? tr.on : null) },
            `${wait ? '接单并' : ''}${byCount(t.groupId) ? '安排人数' : wait ? '分配' : '分配人员'}`
          ),
          h('span', { class: 'sp' }),
          h(Ways, { t, v, set, auto: tr && tr.on, sent: !wait })
        )
      )
  );
}
const swapAct = (t: TaskRow) => {
  const who = t.people[0] && t.people[0].id;
  const l: [type: string, payload: Record<string, unknown>][] = [
    ['task.assign', { taskId: t.id }],
    ['task.swap', { taskId: t.id, fromId: who }],
    ['task.ratio', { taskId: t.id }]
  ];
  return l.slice(t.state === '等开始' ? 0 : 1).find(([a, p]) => act.can(a, p).ok);
};
const lateBy = (t: TaskRow) => Math.max(0, ...t.needs.map((n) => n.late || 0)),
  due = (t: TaskRow) => sp(
    `${t.end ? `预计 ${cbSay.date(t.end)}完成` : '完成日期待定'}${lateBy(t) ? `，晚 ${lateBy(t)} 天` : !t.end ? '' : t.needs.some((n) => n.by && n.unsure) ? '，暂可按期就绪' : '，可按期就绪'}`
  ),
  Due = ({ t }: { t: TaskRow }) => h(C.Status, { t: lateBy(t) ? 'bad' : 'ok', text: due(t), wrap: true });
// 已经定了人的：日子是排出来的，要早几天就调人；做不到，回一句原因
function Placed({ t, lead, at0 }: { t: TaskRow; lead: boolean; at0: string }) {
  const asks = openAsks(t), ask = asks[0], [say, setSay] = U.useKeep<string | null>(`${at0}say:${t.id}`, null);
  const act = swapAct(t), can = lead && !!ask, open = can && say !== null;
  return h('div', { class: cx('team-r', open && 'open'), id: 'rp-' + t.id },
    h('div', { class: 'team-r-g' },
      ask ? h(C.Mark, { t: 'warn' }) : h('span', null),
      h(Task, { t }),
      h(C.Needs, { t, max: 3, done: false }),
      h('div', { class: 'team-r-e' }, t.peopleText, h('div', { class: 'cap' }, t.leftText)),
      h('div', { class: 'team-r-v' },
        ask
          ? [h('b', { class: lateBy(t) ? 't-bad' : null }, due(t)), asks.map((a, i) => h('div', { key: i, class: 'cap team-r-l' }, a.line))]
          : h(C.Now, {
            text: sp(`预计 ${cbSay.date(t.end)}完成`),
            tone: onMe([t]) ? 'bad' : 'idle',
            sub: subOf(lateAt(t).slice(0, 2), fixing([t]))
          })
      ),
      h('div', { class: 'team-r-b' },
        can && !open && h('button', { type: 'button', class: 'go', onClick: () => setSay('') }, '说明原因'),
        act && h(C.Act, { type: act[0], payload: act[1], sm: true }, byCount(t.groupId) ? '调整人数' : '调整人员')
      )
    ),
    open && h('div', { class: 'team-a' },
      h('div', { class: 'team-a-f team-a-1' },
        h('input', {
          class: 'in',
          value: say,
          placeholder: '请填写无法提前的原因',
          'aria-label': '无法提前的原因',
          onInput: (e) => setSay(e.currentTarget.value)
        }),
        h(
          C.Btn,
          {
            pri: true,
            off: say.trim() ? null : '请填写原因',
            'aria-busy': sending,
            onClick: async () => {
              if (await send([{ taskId: t.id, how: '接', readyOn: null, reason: say.trim(), pd: null, assign: null }])) setSay(null);
            }
          },
          sp(`回复${ask.byName || cbSay.person(ask.by)}`)
        ),
        h('button', { type: 'button', class: 'go', onClick: () => setSay(null) }, '取消')
      )
    )
  );
}
// ───── 团队页最上面那张清单。返回标题、主按钮和清单，数据只算一遍 ─────
export const useReplies = (gid: Id) => {
  const at0 = `${gid}:`;
  const d = q.replies({ groupId: gid }),
    [seg0, setSeg] = U.useQuery('work', ''),
    [train0, setTrain] = U.useQuery('train', ''),
    [to, setTo] = U.useQuery('reply', ''),
    [off, setOff] = U.useKeep<Record<Id, boolean>>(at0 + 'off', {}),
    [pds, setPds] = U.useKeep<Pds>(at0 + 'pd', {}),
    [ans, setAns] = U.useKeep<Record<Id, Fill | undefined>>(at0 + 'ans', {}),
    [open0, setOpen] = U.useKeep<Id | null>(at0 + 'open', null);
  // 带着几条进来的，只看、只办这几条；这一段里一条都没有，就当没带
  const ids = to.split(',').filter(Boolean), mine = (l: PileRow[]) => l.filter((t) => ids.includes(t.id)), many = ids.length > 1;
  const pile = (k: Pile['key']): PileRow[] => ((d && d.piles.find((p) => p.key === k)) || { rows: [] }).rows,
    wait = pile('wait'),
    staff = pile('staff'),
    doing = pile('set'),
    can = wait.length > 0 && act.can('work.reply', { groupId: gid }).ok,
    ansOk = (t?: TaskRow) => !!t && act.can('work.reply', { taskIds: [t.id] }).ok;
  const cut = (l: PileRow[]) => {
    const m = many ? mine(l) : [];
    return m.length ? m : l;
  },
    rows: Record<string, PileRow[]> = { wait, staff, doing },
    W = cut(wait),
    F = cut(staff),
    G = cut(doing);
  const tries = useTry(W, can, pds);
  // 早就定了人的，日子是排出来的
  const lead = !!d && isHead(S(), gid, store.me().id),
    openAsk = (t: TaskRow) => (t.asks || []).some((a) => !a.done),
    asked = lead ? [...staff, ...doing].filter(openAsk) : [],
    early = doing.filter((t) => openAsk(t) || t.needs.some((n) => n.ok === false));
  const goal = Object.keys(rows).find((k) => mine(rows[k]).length);
  useEffect(() => {
    if (!goal || many) return;
    setOpen(to);
    setTimeout(() => {
      const el = document.getElementById('rp-' + to);
      if (el) {
        el.scrollIntoView({ block: 'center' });
        const box = el.querySelector<HTMLInputElement>('.team-pd');
        if (box && !box.value) box.focus();
      }
    }, 80);
  }, [to, gid]);
  const seg = !rows[seg0] && goal ? goal
    : rows[seg0] && (rows[seg0].length || seg0 === 'doing') ? seg0
    : wait.length ? 'wait'
    : staff.length && !(asked.length && doing.includes(asked[0])) ? 'staff'
    : 'doing',
    all = ({ wait: W, staff: F, doing: G } as Record<string, PileRow[]>)[seg],
    only = many && all.length < rows[seg].length,
    n = (id: string) => all.filter((t) => at(t).includes(id)).length;
  const tags = d
    ? d.trains.map((t) => ({
      ...t,
      ...(!t.id && all.filter((k) => at(k).includes('none')).every((k) => k.needs.length && k.needs.every(alone)) ? { name: '不随火车' } : {}),
      n: n(t.id || 'none')
    })).filter((t) => t.n)
    : [],
    train = tags.some((t) => (t.id || 'none') === train0) ? train0 : '',
    list = train ? all.filter((t) => at(t).includes(train)) : all;
  const pages = U.usePages<PileRow>(`team.${seg}`, seg === 'doing' ? list.filter((t) => early.includes(t)) : list, '项', { at: list.findIndex((t) => t.id === to), by: `${seg}${train}` });
  // 只有一条、又赶不上的，直接摊开
  const open = open0 ?? (W.length === 1 && tries[W[0].id] && tries[W[0].id].late ? W[0].id : ''),
    one = useTryOne(staff.find((t) => t.id === open && ansOk(t)), pds);
  const est = (t: TaskRow) => tries[t.id] && (tries[t.id].item.pd || 0) > 0,
    good = (t: TaskRow) => est(t) && !tries[t.id].late,
    ready = W.filter(good),
    late = W.filter((t) => tries[t.id] && tries[t.id].late),
    blank = W.filter((t) => tries[t.id] && !est(t));
  // 带着一条进来的，先只勾那一条，别的要自己勾
  const lone = !many && mine(W)[0],
    ticked = (t: TaskRow) => good(t) && !(off[t.id] ?? (!!lone && t !== lone)),
    go = ready.filter((t) => ticked(t) && (!train || at(t).includes(train)));
  const worst = late[0] && tries[late[0].id].res.needs!.filter((k) => k.ok === false).sort((x, y) => y.late - x.late)[0];
  // 已经接了的，展开改日子时才试算那一条
  const row = (t: PileRow) => h(Row, {
    key: t.id,
    t,
    can: seg === 'wait' ? can : ansOk(t),
    wait: seg === 'wait',
    tr: seg === 'wait' ? tries[t.id] : t.id === open ? one : null,
    open: open === t.id,
    onOpen: () => {
      setOpen(open === t.id ? '' : t.id);
      setAns({ ...ans, [t.id]: undefined });
    },
    pd: pds[t.id],
    onPd: (x) => setPds({ ...pds, [t.id]: x }),
    ans: ans[t.id],
    onAns: (x) => setAns({ ...ans, [t.id]: x }),
    pick: { can: good(t), on: ticked(t), set: (x) => setOff({ ...off, [t.id]: !x }) }
  });
  const bits = [ready.length > 0 && `${ready.length} 项可直接接单`, blank.length > 0 && `${blank.length} 项工作量待估`].filter(Boolean).join('，'),
    bad = worst && sp(
      late.length > 1 ? `${late.length} 项预计延期，最多晚 ${Math.max(...late.flatMap((t) => tries[t.id].res.needs!.map((k) => k.late || 0)))} 天`
        : W.length === 1 ? lateSay(worst, late[0])
        : `1 项${lateSay(worst, late[0])}`
    );
  const miss = (l: PileRow[]) => l.filter((t) => !openAsk(t) && own(t) && lates(t).length),
    missSay = (l: PileRow[]) => {
      const k = l.length === 1 && l[0].needs.filter((x) => x.ok === false).sort((x, y) => y.late - x.late)[0];
      return l.length > 0 && h('span', { class: 't-bad' }, sp(k ? `1 项${lateSay(k, l[0])}` : `${l.length} 项预计延期`));
    };
  const askSay = (l: PileRow[]) => {
    const n = l.filter(openAsk).length;
    return lead && n > 0 && h('span', { class: 't-warn' }, `${n} 项请求待回复`);
  },
    join = (l: Kids[]) => l.filter(Boolean).flatMap((x, i): Kids[] => (i ? ['，', x] : [x])),
    busy = list.some((t) => open === t.id && (seg === 'wait' ? can : ansOk(t)));
  // 交到经理那边的，放在最后轻轻说一句
  const tail = (l: PileRow[]) => {
    const m = l.filter((t) => lates(t).length && !own(t)), n = m.flatMap(lates), d = Math.max(0, ...n.map((k) => k.late));
    return m.length > 0 && [
      '；',
      h('span', { class: onMe(m) ? 't-bad' : 'team-soft' }, sp(`${m.length} 项${m.length > 1 ? '延期，最多' : ''}晚 ${d} 天，${fixing(m)}`))
    ];
  };
  // 等定人的分两种：现在就能定的；前面的还没估、日子算不出来的，写在等谁
  const free = F.filter((t) => !openAsk(t)),
    held = free.filter((t) => t.noDate),
    whom = [...new Set(held.map((t) => S().tasks[cbSay.noDate(S().tasks[t.id]) || '']?.phase))];
  const staffSay = [
    free.length > held.length && `${free.length - held.length} 项${byCount(gid) ? '待安排人数' : '待分配人员'}`,
    held.length > 0 && `${held.length} 项待${whom.length === 1 && whom[0] ? whom[0] : '前序任务'}确定就绪日`
  ];
  return {
    d, wait, staff, doing, early, seg, train,
    // over：组里谁排多了的那句
    say: (over?: string | false): Kids =>
      seg === 'staff' ? [...join([askSay(F), missSay(miss(F)), ...staffSay]), tail(F)]
        : seg === 'doing'
          ? (([a, b, c]: Kids[]) => (
            a || b || over ? [...join([a, b, over && h('span', { class: 't-bad' }, over)]), c]
              : c ? [`${G.length} 项${placedWord(gid)}`, c]
              : G.length ? `${G.length} 项${placedWord(gid)}，均未延期`
              : `暂无${placedWord(gid)}的任务`
          ))([askSay(G), missSay(miss(G)), tail(G)])
        : (
          can
            ? ready.length === W.length || blank.length === W.length ? `${W.length} 项待接单，${blank.length ? '工作量待估' : '可直接接单'}`
              : late.length === W.length && late.length > 1 ? [`${W.length} 项待接单，`, h('span', { class: 't-bad' }, '均预计延期')]
              : [`${W.length} 项待接单${W.length === 1 ? '，' : '：'}`, bits, bad && [bits && '，', h('span', { class: 't-bad' }, bad)]]
            : sp(`${W.length} 项待${cbSay.leadNames(gid) || '组长'}接单`)
        ),
    main: seg === 'staff' ? assignAll(!many && mine(list).length ? mine(list) : list, { pri: !busy })
      : seg === 'doing' ? null
      : can && go.length > 0 ? h(
        C.Btn,
        {
          pri: !busy,
          'aria-busy': sending,
          onClick: async () => {
            if (await send(go.map((t) => tries[t.id].item))) setOff({});
          }
        },
        go.length > 1 ? `批量接单（${go.length} 项）` : '接单'
      )
      : null,
    view: d && h('div', { class: 'team-rs' },
      h('div', { class: 'bar' },
        h(C.Seg<string>, {
          label: '任务阶段',
          value: seg,
          onChange: (v) => {
            setSeg(v === goal ? '' : v);
            setTrain('');
          },
          options: [
            { v: 'wait', label: '待接单', n: wait.length },
            { v: 'staff', label: S().groups[gid].kind === 'SE' ? '待分配' : `已接单，${byCount(gid) ? '待安排人数' : '待分配'}`, n: staff.length },
            { v: 'doing', label: placedWord(gid), n: doing.length }
          ].filter((o) => o.n || o.v === 'doing')
        }),
        only && h('span', { class: 'tg cut-x' },
          `仅显示 ${all.length} 项`,
          h(
            'button',
            {
              type: 'button',
              class: 'tg-x',
              'aria-label': '显示全部',
              'data-tip': '显示全部',
              onClick: () => {
                setSeg(seg);
                setTo('');
              }
            },
            icon('x', 10)
          )
        ),
        h('span', { class: 'sp' }),
        train && h('span', { class: 'cap' }, sp(`当前 ${list.length} 项，全组 ${all.length} 项`)),
        h(C.TrainTags, { trains: tags, value: train, onChange: setTrain })
      ),
      seg === 'doing'
        ? [
          list.some((t) => early.includes(t)) && h('section', { class: 'panel team-rl team-re' },
            pages.rows.map((t) => h(Placed, { key: t.id, t, lead, at0 })),
            pages.pager
          ),
          list.some((t) => !early.includes(t)) || !list.length
            ? h(Tasks<PileRow>, { gid, rows: list.filter((t) => !early.includes(t)) })
            : null
        ]
        : h('section', { class: 'panel team-rl' },
          h('div', { class: 'team-r-g th', 'aria-hidden': 'true' },
            h('span', null),
            h('span', null, '任务'),
            h('span', null, '交付目标、最晚就绪日'),
            h('span', null, '预估工作量'),
            h('span', null, seg === 'wait' && can ? '按当前人力估算' : '当前进度'),
            h('span', null)
          ),
          pages.rows.map(row),
          h(Foot, { rows: list.map((t) => ({ name: sp(t.fullName), needs: t.needs })) }),
          pages.pager
        )
    ),
  };
};
// 接了还没定人的，照组里现在的空闲先估在谁身上、哪几天：负载图上画斜纹，不算进“排到多少”
export interface Hold { ids: Id[]; n: number; from: Day; to: Day; part: LoadPart; train?: Train }
export const holdsOf = (list: TaskRow[]): Hold[] => {
  // 没写哪天开始的（要等前面做完），从做完那天往回数，不从今天画起
  const back = (end: Day | null, pd: number, a: Crew) => {
    const d = end && calc(S()).cal.add(end, 1 - Math.max(1, Math.ceil((pd * 100) / ((a.count || 1) * (a.ratio || 100)))));
    return d && d > today() ? d : today();
  };
  // 日子算不出来的不画
  const l = list.filter((t) => t.pd > 0 && !t.noDate);
  if (!l.length) return [];
  const f = act.form('work.reply', { taskIds: l.map((t) => t.id) });
  return f.vals.items.map((k, i): Hold | null => {
    const t = l[i], a = f.opts.rows[i].as, tr = S().trains[S().targets[t.serves[0]?.id]?.trainId];
    return a && {
      ids: a.people,
      n: a.count || 1,
      from: a.startOn || back(f.opts.rows[i].autoOn, k.pd!, a),
      to: f.opts.rows[i].autoOn || today(),
      part: { est: true, pct: a.ratio, name: t.fullName, color: tr ? tr.color : 0 },
      train: tr
    };
  }).filter((x) => x !== null);
};
// ───── 换个人，开始日跟着换。接单、改日子、分人、按建议分人都用这几个 ─────
// 这几条都照填的定下来以后的样子：几条一起分，互相占的人手看得见
/** 一条任务定给谁、每天投入多少、从哪天开始 */
export interface Seat {
  taskId: Id;
  groupId?: Id | null;
  pd?: number | null;
  people?: Id[] | null;
  ownerId?: Id | null;
  count?: number | null;
  ratio: number;
  startOn?: Day | null;
}
export const worldWith = (items: Seat[]) => calcFresh({
  ...S(),
  tasks: {
    ...S().tasks,
    ...Object.fromEntries(
      items.map((k): [Id, PlanTask] => {
        const t = S().tasks[k.taskId], pd = k.pd ?? t.pd;
        return [
          t.id,
          {
            ...t,
            groupId: k.groupId || t.groupId,
            people: k.people || [],
            count: k.count || 1,
            ratio: k.ratio,
            ownerId: k.ownerId || null,
            pd,
            left: t.retest ? pd : t.left,
            startOn: k.startOn || null,
            state: '等开始'
          }
        ];
      })
    )
  }
});
const cands = (c: Calc, k: Seat, startOn?: Day | null) => candidates(c, S().tasks[k.taskId], {
  groupId: k.groupId,
  pd: k.pd ?? undefined,
  ratio: k.ratio,
  startOn,
  count: 1
});
// 第 i 条换成 id，从哪天开始：排得下就用他的开始日，排不下就从他排得下的那天起。前面的还没估、日子算不出来的空着
export const seatOf = (items: Seat[], i: number, id: Id) => {
  const k = { ...items[i], people: [id], ownerId: id, count: 1, startOn: null },
    c = worldWith(items.map((x, n) => (n === i ? k : x))),
    p = cands(c, k, null).find((x) => x.id === id);
  return !p || sayer(c).stuck(c.s.tasks[k.taskId]) ? null : p.ok ? p.start || null : p.fitFrom || null;
};
// 下拉里的人：没选的说他最早哪天排得下；选中的照这条现在的开始日说，和“排得下”那句对得上
export const whomText = (c: Calc, k: Seat) => {
  const me = (k.people || [])[0], now = me && cands(c, k, k.startOn).find((p) => p.id === me);
  return cands(c, k, null).map((p) => (now && p.id === me ? now : p));
};
const useTryOne = (t: TaskRow | undefined, pds: Pds) => {
  const m = useTry(t ? [t] : [], !!t, pds);
  return t ? m[t.id] : null;
};
// 从“排不出来就回一句”进来的，直接停在写原因那里
const Cant = ({ go }: { go: () => void }) => {
  useEffect(() => {
    go();
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>('dialog[open] .team-ad .team-a-w input, dialog[open] .team-ad input[aria-label="原因"]');
      if (el) el.focus();
    }, 60);
  }, []);
  return null;
};
// ───── 接单抽屉：从工作台、任务明细里开。同一套填法，还能顺手把人定了 ─────
const isFixed = (i: { taskId: Id }) => S().tasks[i.taskId].state !== '等分配';
/** 抽屉里的一条：交上去的那几样，加上只在页面上用的。picked：人是自己挑的 */
type Item = Omit<Sent, 'assign'> & Fill & { assign?: Crew | null; autoOn?: Day | null; help?: Help | null; why?: string; picked?: boolean };
type Vals = Omit<ValsOf<'work.reply'>, 'items'> & { items: Item[] };
// 每一条多记了几样页面自己用的，核心的 vals 里没有，所以不用 forms.ts 的 form，自己把几种类型写上
U.form<Vals, OptsOf<'work.reply'>, CtxOf<'work.reply'>['pv']>('work.reply', {
  wide: (v) => (v.items || []).length > 1,
  main: (v) => {
    const bad = v.items.map((i) => (
      isFixed(i) ? ((i.reason || '').trim() ? '' : '请填写原因')
        : i.assign && !v.onlyReply && !i.way ? ((i.pd || 0) > 0 ? '' : '请先填写预估工作量')
        : answerOff(q.task(i.taskId)!, i)
    )).find(Boolean);
    return bad
      ? {
        label: v.items.every((i) => isFixed(i) && i.way !== 'back') ? '提交说明'
          : v.items.every((i) => i.way === 'back') ? '退回 SE'
          : v.items.every((i) => took(q.task(i.taskId)!))
            ? v.items.length > 1 ? '调整就绪日' : answerWord(q.task(v.items[0].taskId)!, v.items[0])
          : v.items.length === 1 && v.items[0].way === 'hard' ? '接单并反馈延期'
          : '接单',
        off: bad
      }
      : null;
  },
  submit: (v) => (
    isFixed(v.items[0]) && v.items.length === 1 && v.items[0].way !== 'back' ? '提交说明'
      : v.items.length > 1
        ? `${v.items.every((i) => !isFixed(i) && i.way !== 'back' && !took(q.task(i.taskId)!)) ? '批量接单' : '提交回复'}（${v.items.length} 项）`
      : v.items[0].way === 'back' ? '退回 SE'
      : v.items[0].assign && !v.onlyReply && !v.items[0].way ? sp(
        `${took(q.task(v.items[0].taskId)!) ? '' : '接单并'}${v.items[0].assign.people.length ? `分配给${v.items[0].assign.people.map((i) => cbSay.person(i)).join('、')}` : `安排 ${v.items[0].assign.count} 人`}`
      )
      : answerWord(q.task(v.items[0].taskId)!, v.items[0])
  ),
  impact: (pv) => [
    { title: '变更内容', rows: (pv.changes || []).map((name) => ({ name })) },
    ...U.impactGroups(pv.impact && { ...pv.impact, targets: [], tasks: [] })
  ],
  body: (f, v, { opts, set, pv, payload }) => {
    // 这条排第一，后面跟着一起定人的别的几条
    const sat = (k: Item): Seat[] => [
      k,
      ...v.items.filter((x) => x.taskId !== k.taskId && x.assign && !x.way && (x.pd || 0) > 0 && !v.onlyReply)
    ].map((x) => ({ ratio: 100, ...x.assign, taskId: x.taskId, pd: x.pd, groupId: S().tasks[x.taskId].groupId }));
    const put = (i: number, part: Partial<Item>) => set({ items: v.items.map((k, n) => (n === i ? { ...k, ...part } : k)) }),
      again = (i: number, pd?: number | null) => {
        const k = v.items[i], x = pd && pd > 0 ? act.form('work.reply', { items: [{ taskId: k.taskId, pd }] }) : null;
        put(i, {
          pd,
          ...(
            x
              ? {
                readyOn: x.vals.items[0].readyOn,
                assign: x.vals.items[0].assign,
                autoOn: x.opts.rows[0].autoOn,
                ...(k.picked && k.assign ? { assign: { ...k.assign, startOn: seatOf(sat({ ...k, pd }), 0, k.assign.people[0]) } } : {}),
                help: x.opts.rows[0].help || null,
                why: x.opts.rows[0].why || ''
              }
              : {}
          )
        });
      };
    return [
      payload.say && h(Cant, {
        key: 'cant',
        go: () => {
          if (v.items.length !== 1 || opts.rows[0].fixed || req(q.task(v.items[0].taskId)!)) return;
          const to: Partial<Item> = { way: 'hard', reason: '', readyOn: opts.rows[0].autoOn || null };
          Object.assign(v.items[0], to);
          put(0, to);
          /* 刚打开，v 就是抽屉比“改没改过”的底：一起改，什么都没写就点取消，不弹关闭确认 */
        }
      }),
      v.items.map((k, i) => {
        const r = opts.rows[i],
          t = q.task(k.taskId)!,
          who = !v.onlyReply && !k.way && k.assign,
          res: Tryout = (pv.rows || [])[i] || {},
          list = !v.onlyReply && !k.way && (k.pd || 0) > 0 && r.mode === '名单'
            ? ((l) => whomText(worldWith(l.slice(k.assign ? 0 : 1)), l[0]))(sat(k))
            : [];
        const change = (part: Fill) => (
          'pd' in part ? again(i, part.pd) : put(i, { ...part, how: (part.way ?? k.way) === 'back' ? '退回' : '接' })
        );
        if (r.fixed)
          return f(`items.${k.taskId}.reason`, {
            label: v.items.length > 1 ? sp(t.fullName) : null,
            render: (p) => h('div', { class: 'team-ad' },
              askLines(r.asks, k.readyOn),
              h('div', { class: 'team-a' },
                h('div', null,
                  h(Due, { t }),
                  h('div', { class: 'cap' },
                    k.way === 'back' ? '退回后释放已分配的人力，由 SE 重新分工。'
                      : byCount(t.groupId) ? '人数已安排，完成日期由系统估算。如需提前，请调整人数。'
                      : '人员已分配，完成日期由系统估算。如需提前，请调整人员。'
                  )
                ),
                h(Cmp, { t, needs: t.needs, on: t.end, onName: '预计完成日' }),
                h('input', {
                  class: 'in',
                  id: p.id,
                  value: k.reason || '',
                  placeholder: k.way === 'back' ? '请填写退回原因' : '无法提前时，请填写原因',
                  'aria-label': '原因',
                  onInput: (e) => put(i, { reason: e.currentTarget.value })
                })
              ),
              h('div', { class: 'team-ad-w' },
                swapAct(t) && h('button', { type: 'button', class: 'go', onClick: () => U.open(...swapAct(t)!) },
                  byCount(t.groupId) ? '调整人数' : '调整人员'
                ),
                r.canBack && h(
                  'button',
                  {
                    type: 'button',
                    class: 'go',
                    onClick: () => put(i, k.way === 'back' ? { way: '', how: '接' } : { way: 'back', how: '退回' })
                  },
                  k.way === 'back' ? '取消退回' : '退回 SE 调整分工'
                )
              )
            )
          });
        return f(`items.${k.taskId}`, {
          label: v.items.length > 1 ? sp(t.fullName) : null,
          render: () => h('div', { class: 'team-ad' },
            askLines(r.asks, k.readyOn),
            who
              ? h('div', { class: 'team-a' },
                h('div', { class: 'team-a-l' },
                  h('div', { class: 'team-a-d' },
                    h('label', null,
                      h('span', { class: 'mut' }, '预估工作量'),
                      h('span', { class: 'unit' },
                        h('input', {
                          class: 'in sm num team-pd',
                          type: 'number',
                          min: 0.5,
                          step: 0.5,
                          value: k.pd ?? '',
                          'aria-label': '预估工作量（人天）',
                          onInput: (e) => again(i, +e.currentTarget.value || null)
                        }),
                        '人天'
                      )
                    )
                  )
                ),
                h('div', { class: 'team-a-r' }, h(Cmp, { t, needs: res.needs || t.needs, on: res.readyOn, onName: '预计完成日' })),
                res.assign && h(
                  'p',
                  { class: 'team-ad-s' },
                  h(C.Status, { t: res.assign.ok ? 'ok' : 'warn', text: res.assign.text.replace(/，晚于.*$/, ''), wrap: true })
                  /* 晚几天上面的表里有 */
                )
              )
              : h(Answer, {
                t,
                v: k,
                set: change,
                auto: k.autoOn || r.autoOn,
                help: k.help === undefined ? r.help : k.help,
                why: k.why === undefined ? r.why : k.why
              }),
            list.length > 0 && h('label', { class: 'team-ad-p' },
              h('span', { class: 'mut' }, '负责人'),
              h(C.Select, {
                sm: true,
                value: k.assign ? k.assign.people[0] : '',
                'aria-label': '负责人',
                onChange: (id) => put(i, {
                  picked: !!id,
                  assign: id ? { people: [id], ownerId: id, count: 1, ratio: k.assign?.ratio || 100, startOn: seatOf(sat(k), 0, id) } : null
                }),
                options: [
                  { v: '', label: '暂不分配' },
                  ...list.map((p) => ({ v: p.id, label: `${p.name}（${p.ok ? p.text : p.fitText || p.text}）` }))
                ]
              })
            ),
            h('div', { class: 'team-ad-w' }, h(Ways, { t, v: k, set: change, auto: k.autoOn || r.autoOn, sent: took(t) }))
          )
        });
      }),
      h(Foot, {
        key: 'ft',
        rows: v.items.map((k, i) => {
          const t = q.task(k.taskId)!;
          return { name: sp(t.fullName), needs: (pv.rows || [])[i]?.needs || t.needs };
        })
      }),
      v.items.length > 1 && f('onlyReply', { kind: 'check', text: '仅接单，稍后分配人员' }),
    ];
  },
});
