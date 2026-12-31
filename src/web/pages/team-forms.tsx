// 团队和设置的写操作抽屉。只写“填什么”，权限、影响、原因、回执都由抽屉管。
import type { TargetedEvent } from 'preact';
import { act, store } from '../ui/store.ts';
import { groupsFrom } from '../../plan/crew.ts';
import { say, sp } from '../../plan/say.ts';
import { candidates } from '../../plan/act-team.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Payload } from '../../plan/ops.ts';
import type { Day, Id, Preview, ShiftFull } from '../../plan/types.ts';
import type { Group } from '../ui/stack.ts';
import { byCount, cantPick, startHint } from './team.tsx';
import { Fold } from './fold.tsx';
import { form, type CtxOf, type FormCtx, type OptsOf, type Put, type Spec, type ValsOf } from './forms.ts';
import { seatOf, whomText, worldWith } from './team-reply.tsx';

const C = U.C, { h, icon, cx } = U;
const { useState } = U.hooks as typeof import('preact/hooks');
// 分配时填的：核心给的那些，加上页面自己记的两样（人是不是自己挑的、日子是不是自己填的）
type AssignVals = Omit<ValsOf<'task.assign'>, 'support'> & Pick<Payload<'task.assign'>, 'support'> & { picked?: boolean; typed?: boolean };
type ManyRow = NonNullable<CtxOf<'task.assignMany'>['pv']['rows']>[number];
// 分配的预览：逐条结论、别的排法、提醒。核心那边还没写明类型，先在这里写
type AssignView = CtxOf<'task.assign'>['pv'] & { rows?: ManyRow[]; tries?: string; hint?: string };
type AssignCtx = FormCtx<OptsOf<'task.assign'>, AssignView>;
const S = () => store.state, num = (n: number) => Math.round(n * 10) / 10;
const WHY = ['仅该成员熟悉此工作', '短期超出，可以承担', '本班次优先'];
const PCT = [20, 25, 30, 40, 50, 60, 70, 75, 80, 100];
const pcts = (v?: number | null) => [...new Set([...PCT, v || 0].filter(Boolean))].sort((a, b) => a - b).map(
  (x) => ({ v: String(x), label: x + '%' })
);
// 这条工作保存以后排在哪几天：预览里有就用预览的
const span = (pv: AssignView, id: Id) => {
  const r = (pv.rows || [])[0];
  if (r && r.start) return { from: r.start, to: r.end };
  const x = pv.impact && pv.impact.tasks.find((t) => t.id === id), t = q.task(id)!;
  return x ? { from: x.start[1], to: x.end[1] } : { from: t.start, to: t.end };
};
// 影响里先看人，再看交付。人只列这次动到的和因此排多了的，别的跟着挪一两天的不逐个写
export const peopleFirst = <V,>(who?: (v: V) => (Id | null | undefined)[]) => (pv: Pick<Preview, 'impact'>, v: V): Group[] => {
  const im = pv.impact;
  if (!im) return [];
  const ids = who ? who(v) : (v as { people?: Id[] | null }).people || [],
    people = im.people.filter((p) => ids.includes(p.id) || p.over[1] > p.over[0]).sort(
      (a, b) => (ids.indexOf(a.id) + 1 || 99) - (ids.indexOf(b.id) + 1 || 99)
    );
  // 底座的次序是交付、人、组、任务、依赖，第二项提到最前
  return U.impactGroups({ ...im, people, groups: (im.groups || []).filter((x) => x.load[1] > 100) })
    .map((q, i): [number, Group] => [i === 1 ? -1 : i, q])
    .sort((a, b) => a[0] - b[0])
    .map((q) => q[1]);
};
// 名单、组这类：写改了哪几样，再写哪个班次、哪个人受影响
export const listFirst = (pv: Pick<Preview, 'impact' | 'changes'>, v: unknown): Group[] => {
  // 排多了的人下面有红字，这里不重复写
  const rest = peopleFirst(() => [])(pv, v),
    shown = (pv.impact?.people || []).filter((p) => p.over[1] > p.over[0]).map((p) => p.name + '：');
  return [
    { title: '变更内容', rows: (pv.changes || []).filter((t) => !shown.some((n) => sp(t).startsWith(sp(n)))).map((name) => ({ name })) },
    ...rest
  ];
};

// ───── 分人 ─────
const HELP_DAYS: Spec = { kind: 'num', label: '配合天数', unit: '天', min: 1, step: 1, hint: '不填则测试期间全程配合' };
// 分配开发时顺带定下测试期间谁配合：同一个人，跟着那几条测试走
interface SupportProps { f: Put; set: AssignCtx['set']; v: AssignVals; tests: { name: string; dates: string }[] }
const Support = ({ f, set, v, tests }: SupportProps) => h('div', { class: 'team-help' },
  h(C.Check, {
    checked: !!v.support,
    label: '测试期间继续配合',
    sub: tests.map((x) => `${x.name}，${x.dates}`).join('；'),
    onChange: (on) => set({ support: on ? { ratio: v.ratio, span: null } : null })
  }),
  v.support && h('div', { class: 'team-f2' },
    f('support.ratio', {
      kind: 'select',
      label: '配合期间每天投入',
      value: v.support.ratio,
      options: pcts(v.support.ratio),
      onChange: (x: string) => set({ support: { ...v.support, ratio: +x } })
    }),
    f('support.span', { ...HELP_DAYS, value: v.support.span, onChange: (x: number | null) => set({ support: { ...v.support, span: x } }) })
  )
);
// 选了人以后要几人跟着变：先定了人数、名字还没点够的，点一个少一个待分配，总数不变
type CrewVals = { people?: Id[] | null; count?: number | null; ratio?: number | null; each?: { personId?: Id | null; ratio?: number | null }[] | null };
const countFor = (v: CrewVals, ids: Id[]) => ((v.count || 0) > (v.people || []).length ? Math.max(v.count!, ids.length) : ids.length);
/** 一共几人、逐人每天多少：分配和调整参与人员共用 */
const CrewMore = ({ f, v, set }: { f: Put; v: CrewVals; set: (part: CrewVals) => void }) => {
  const people = v.people || [], gap = Math.max(0, (v.count || 0) - people.length), each = v.each || [], own = each.length > 0;
  const of = (i: Id) => each.find((k) => k.personId === i)?.ratio ?? v.ratio ?? 100;
  return h('div', { class: 'team-crew' },
    f('count', {
      kind: 'num', label: '需要人数', unit: '人', step: 1, min: Math.max(1, people.length),
      hint: gap ? sp(`${gap} 人待分配：先占用本组人力，分配到人后再计入个人`) : '可以先填写人数，以后再分配到人'
    }),
    people.length > 1 && h('div', { class: 'team-each' },
      h(C.Check, {
        checked: own,
        label: '逐人设置每天投入',
        onChange: (on) => set({ each: on ? people.map((personId) => ({ personId, ratio: of(personId) })) : [] })
      }),
      own && f('each', {
        label: '各人每天投入',
        render: () => h('div', { class: 'team-each-l' }, people.map((i) => h('label', { key: i },
          h('span', null, say.person(i)),
          h(C.Select, {
            sm: true, value: String(of(i)), options: pcts(of(i)), 'aria-label': `${say.person(i)}，每天投入`,
            onChange: (x) => set({ each: people.map((personId) => ({ personId, ratio: personId === i ? +x : of(personId) })) })
          })
        )))
      })
    )
  );
};
form('task.assign', {
  // 没接单的，组长在这里保存就算接了
  reasons: WHY,
  wait: '填写工作量并选择人员后，将在此显示负载变化和受影响的班次。',
  impact: peopleFirst(),
  submit: (v) => {
    const n = (v.people || []).length, t = q.task(v.taskId)!;
    return n === 1 ? sp(`分配给${say.person(v.people[0])}`)
      : n > 1 ? `分配给 ${n} 人`
      : !byCount(t.groupId) && v.count > 0 ? `预留 ${v.count} 人`
      : byCount(t.groupId) ? (v.count > 0 ? `安排 ${v.count} 人` : '安排人数')
      : t.state === '等分配' ? '分配'
      : act.name('task.assign', { taskId: t.id });
  },
  body: (f, v: AssignVals, { opts, set, pv }: AssignCtx) => {
    const gr = opts.groups.find((x) => x.id === v.groupId),
      byName = !gr || gr.mode === '名单',
      ask = { groupId: v.groupId, ratio: v.ratio, pd: v.pd, startOn: v.startOn, count: Math.max(v.count || 0, (v.people || []).length, 1) };
    const list = byName ? q.candidates(v.taskId, ask) : [], people = v.people || [], when = span(pv, v.taskId);
    // 前面的还没估，日子算不出来：开始日就空着，不替他填
    const stuck = (ids: Id[], pd = v.pd) => {
      const at = act.preview('task.assign', { ...v, pd, people: ids, count: countFor(v, ids), ownerId: ids[0], startOn: null }) as AssignView;
      return !!at.rows?.[0]?.noDate;
    };
    // 换了人，开始日跟着换成他排得下的那天；自己填过日子的不动
    const day = (ids: Id[]) => (!v.typed && v.pd > 0 && ids.length === 1 ? { startOn: seatOf([v], 0, ids[0]) } : {});
    const pick = (ids: Id[]) => set({
      picked: true,
      ...day(ids),
      people: ids,
      count: countFor(v, ids),
      ownerId: ids.includes(v.ownerId!) ? v.ownerId : ids[0] || null
    });
    const fit = byName && people.length === 1 && list.find((p) => p.id === people[0]);
    // 没估过的先填几人天：填了才排得出谁有空、哪天做完。组不能在这里换，换组回分工去办
    const t = q.task(v.taskId)!,
      help = t.phase === '配合测试',
      blank = t.noPd && !help,
      est = (extra?: Spec) => f('pd', { kind: 'num', label: '预估工作量', unit: '人天', step: 0.5, ...extra });
    const fill = (pd: number) => {
      const best = byName && pd > 0 && !v.picked && q.candidates(v.taskId, { ...ask, pd, startOn: null, count: 1 }).find((k) => k.ok);
      set({
        pd,
        ...(best ? { people: [best.id], count: 1, ownerId: best.id, startOn: stuck([best.id], pd) ? null : best.start || null } : {})
      });
    };
    const took = ['等接单', '要协调'].includes(t.hand?.code)
      && t.reply === null
      && h('p', { class: 'cap team-took', key: 'took' }, '此任务尚未接单，保存后同时完成接单。');
    const pickWho = byName
      ? f('people', {
        kind: 'people',
        label: '负责人',
        note: `${opts.by === '按答的' && !v.picked ? `${opts.byText}。` : ''}可选多人，也可以只填写人数，以后再分配。深色为加入此任务后的负载`,
        people: U.as.people(list, { taskId: v.taskId, ratio: v.ratio, ...when }),
        onChange: pick
      })
      : f('count', { kind: 'num', label: '安排人数', unit: '人', note: sp(`${gr!.name}按人数安排，不指定具体人员`) });
    if (blank && !(v.pd > 0))
      return [
        cantPick(t, list, v.ratio),
        est({ value: null, onChange: fill, hint: '请先估算工作量，填写后显示开始日期和完成日期' }),
        pickWho, took
      ];
    const days = f('startOn', {
      kind: 'date',
      label: '开始日期',
      min: store.today(),
      onChange: (x: Day | null) => set({ startOn: x || null, typed: !!x })
    }),
      at = pv.rows?.[0]?.start,
      sn = !help && !v.startOn && !at && opts.startNote && h('p', { class: 'cap team-took', key: 'sn' }, sp(opts.startNote)),
      hint = startHint(t, at),
      each = f('ratio', {
        kind: 'select',
        label: v.each?.length ? '其余人员每天投入' : '每人每天投入',
        options: pcts(v.ratio),
        onChange: (x: string) => set({ ratio: +x })
      }),
      // 配合测试跟着测试走：不问工作量和开始日，只问配合几天
      more = help
        ? h('div', { class: 'team-f2', key: 'n' }, each, f('span', { ...HELP_DAYS }))
        : h('div', { class: 'team-f3', key: 'n' }, !blank && est(), each, !v.startedOn && h('div', hint, days)),
      open = (...names: (keyof AssignVals)[]) => names.some((n) => v[n] || pv.errors.some((e) => e.field === n)),
      // 做到一半才登记的老工作：从今日起按剩余的排，以前的不补
      old = 'startedOn' in v && h(Fold, {
        key: 'old',
        label: '工作已经开始，补填实际开始日',
        open: open('startedOn', 'left'),
        children: [
          h('div', { class: 'team-f2' },
            f('startedOn', {
              kind: 'date',
              label: '实际开始日',
              max: store.today(),
              onChange: (x: Day | null) => set({ startedOn: x || null, left: x ? v.left ?? v.pd : null, ...(x ? { startOn: null } : {}) })
            }),
            f('left', { kind: 'num', label: '今日起剩余工作量', unit: '人天', step: 0.5 })
          ),
          h('p', { class: 'cap' }, '保存后任务直接进入进行中，今日以前的人力记录不变。')
        ]
      });
    return [
      cantPick(t, list, v.ratio),
      blank && est({ onChange: fill }),
      pickWho,
      people.length > 1 && f('ownerId', {
        kind: 'seg',
        label: '进度更新人',
        options: people.map((i) => ({ v: i, label: say.person(i) })),
        hint: '多人共同完成时，进度由一人统一更新。如需分别更新，请在分配后使用“拆分给多人”。'
      }),
      // 按人数算的只问几个人，别的都有数，要改再点开
      byName
        ? more
        : h(
          'details',
          {
            class: 'team-det',
            key: 'd',
            open: pv.errors.some((e) => ['pd', 'ratio', 'startOn', 'span'].includes(e.field ?? '')) || undefined
          },
          h('summary', null, sp(`按${help ? '' : ` ${v.pd} 人天、`}每人每天 ${v.ratio}% 计算，展开可调整`)),
          more, sn
        ),
      byName && !help && h(CrewMore, { key: 'crew', f, v, set }),
      byName && sn,
      pv.hint && h('p', { class: 'cap team-took', key: 'ahead' }, pv.hint),
      fit
        && !fit.ok
        && fit.fitFrom
        && fit.fitFrom !== v.startOn
        && !stuck(people)
        && h('p', { class: 'team-hint' },
          fit.fitText,
          h(C.Btn, { sm: true, onClick: () => set({ startOn: fit.fitFrom }) }, sp(`改为 ${say.date(fit.fitFrom)}开始`))
        ),
      fit
        && !fit.ok
        && !fit.fitFrom
        && v.ratio > S().people[fit.id].max
        && h('p', { class: 'team-hint' },
          fit.fitText,
          h(C.Btn, { sm: true, onClick: () => set({ ratio: S().people[fit.id].max }) }, `调整为每天 ${S().people[fit.id].max}%`)
        ),
      pv.tries && h('p', { class: 'cap team-took', key: 'tries' }, h('b', null, '其他排法的完成日期'), `　${pv.tries}`),
      opts.support && h(Support, { key: 'support', f, set, v, tests: pv.tests || opts.support.tests }),
      old, took,
    ];
  },
});

// ───── 按建议分人，几条一起 ─────
// 一条一格：谁、每天多少、几人天、从哪天；下面写排不排得下。排不下的给一个“换成某某”
type ManyItem = OptsOf<'task.assignMany'>['rows'][number]['item'];
type ManyOpt = OptsOf<'task.assignMany'>['rows'][number];
function Suggest({ v, set, opts, pv }: { v: ValsOf<'task.assignMany'> } & Pick<CtxOf<'task.assignMany'>, 'set' | 'opts' | 'pv'>) {
  const items: ManyItem[] = v.items || [],
    [off, setOff] = useState<Record<Id, ManyItem>>({}),
    [typed, setTyped] = useState<Record<Id, boolean>>({}),
    rows = opts.rows,
    world = worldWith(items.filter((k) => k.pd > 0 && k.ratio > 0));
  const put = (id: Id, part: { [K in keyof ManyItem]?: ManyItem[K] | null }) => set({
    items: items.map((k) => (k.taskId === id ? { ...k, ...part } : k))
  });
  // 换了人，开始日跟着换；自己填过日子的不动
  const pick = (k: ManyItem, id: Id) => put(k.taskId, {
    people: [id],
    ownerId: id,
    count: 1,
    ...(typed[k.taskId] || !(k.pd > 0) ? {} : { startOn: seatOf([k, ...items.filter((x) => x !== k && x.pd > 0)], 0, id) })
  });
  const toggle = (r: ManyOpt, on: boolean) => {
    if (!on) {
      const k = items.find((x) => x.taskId === r.taskId)!;
      setOff({ ...off, [r.taskId]: k });
      return set({ items: items.filter((x) => x.taskId !== r.taskId) });
    }
    const back = off[r.taskId] || r.item, ids = rows.map((x) => x.taskId);
    set({ items: [...items, back].sort((a, b) => ids.indexOf(a.taskId) - ids.indexOf(b.taskId)) });
  };
  return h('div', { class: 'team-sg' },
    h('div', { class: 'team-sg-f th', 'aria-hidden': 'true' },
      [rows.every((r) => byCount(r.item.groupId)) ? '安排人数' : '负责人', '每天投入', '工作量', '开始日期'].map((x) => h('span', { key: x }, x))
    ),
    rows.map((r, i) => {
      const k = items.find((x) => x.taskId === r.taskId),
        x = k || off[r.taskId] || r.item,
        t = q.task(r.taskId)!,
        n = items.indexOf(k!),
        res = k && (pv.rows || []).find((q) => q.taskId === k.taskId),
        err = k && pv.errors.filter((e) => e.field && e.field.startsWith(`items.${n}.`))[0];
      const list = candidates(world, S().tasks[r.taskId], {
        groupId: x.groupId,
        ratio: x.ratio,
        pd: x.pd,
        startOn: x.startOn,
        count: x.people.length || 1
      }),
        stuck = res && !res.ok && !res.noDate,
        other = stuck && list.find((p) => p.ok && !x.people.includes(p.id)),
        me = stuck && list.find((p) => p.id === x.people[0]),
        later = me && me.fitFrom && me.fitFrom !== x.startOn ? me.fitFrom : null;
      return h('div', { key: r.taskId, class: cx('team-sg-r', !k && 'off') },
        h(C.Check, { hide: true, checked: !!k, label: `选择任务：${r.name}`, onChange: (on) => toggle(r, on) }),
        h('div', { class: 'sp' },
          h('div', { class: 'team-sg-t' }, h('b', { class: 'cut' }, r.name), h('span', { class: 'cap' }, t.servesText)),
          h('div', { class: 'cap' },
            r.note && !(r.noDate && k)
              ? h('span', { class: r.noDate ? null : 't-warn' }, r.note)
              : sp(r.by === '平台带的' && r.work ? `${r.byText.replace('，仅供参考', '')}，工作量 ${r.work}，仅供参考` : r.byText)
          ),
          k && h('div', { class: 'team-sg-f' },
            byCount(x.groupId)
              ? h('span', { class: 'unit' },
                h('input', {
                  class: 'in sm num',
                  type: 'number',
                  min: 1,
                  step: 1,
                  value: x.count ?? '',
                  'aria-label': `${r.name}，安排人数`,
                  onInput: (e) => put(r.taskId, { count: e.currentTarget.value === '' ? null : +e.currentTarget.value })
                }),
                '人'
              )
              : h(C.Select, {
                sm: true,
                value: x.people.join(),
                'aria-label': `${r.name}，负责人`,
                onChange: (id) => (
                  r.item.people.length > 1 && id === r.item.people.join()
                    ? put(r.taskId, {
                      people: r.item.people,
                      ownerId: r.item.ownerId,
                      count: r.item.count,
                      ratio: r.item.ratio,
                      startOn: r.item.startOn
                    })
                    : pick(k!, id)
                ),
                options: [
                  ...(
                    r.item.people.length > 1 ? [{ v: r.item.people.join(), label: r.item.people.map((i) => say.person(i)).join('、') }] : []
                  )/* 推荐了两个人的，选了别人还能选回来 */ ,
                  ...whomText(world, x)
                ].map((p) => (
                  'v' in p
                    ? p
                    : ({
                      v: p.id,
                      label: p.id === x.people[0]
                        ? p.name
                        /* 选中的只留名字：格子窄，他排不排得下写在下一行 */ : `${p.name}（${p.ok ? `可投入 ${p.free}%` : p.fitText || p.text}）`
                    })
                ))
              }),
            h(C.Select, {
              sm: true,
              value: String(x.ratio),
              'aria-label': `${r.name}，每天投入`,
              onChange: (p) => put(r.taskId, { ratio: +p }),
              options: pcts(x.ratio)
            }),
            h('span', { class: 'unit' },
              h('input', {
                class: 'in sm num',
                type: 'number',
                min: 0.5,
                step: 0.5,
                value: x.pd ?? '',
                'aria-label': `${r.name}，预估工作量（人天）`,
                onInput: (e) => put(r.taskId, { pd: e.currentTarget.value === '' ? null : +e.currentTarget.value })
              }),
              '人天'
            ),
            h('div', startHint(t, res ? res.start : null),
              h(C.Date, {
                sm: true,
                plain: true,
                min: store.today(),
                value: x.startOn,
                'aria-label': `${r.name}，开始日期`,
                onChange: (d) => {
                  setTyped({ ...typed, [r.taskId]: !!d });
                  put(r.taskId, { startOn: d || null });
                }
              })
            )
          ),
          k && h('div', { class: 'team-sg-s' },
            err ? h(C.Status, { text: err.text, t: 'bad' }) : res && h(C.Status, { text: res.text, t: res.tone, wrap: true }),
            !err && res && res.hint && h('span', { class: 'cap' }, res.hint),
            !err
              && (other || later)
              && h('span', { class: 'r' },
                later && h('button', { type: 'button', class: 'go', onClick: () => put(r.taskId, { startOn: later }) },
                  sp(`改为 ${say.date(later)}开始`)
                ),
                other && h('button', { type: 'button', class: 'go', onClick: () => pick(k, other.id) }, sp(`改由${other.name}负责`))
              )
          )
        )
      );
    })
  );
}
form('task.assignMany', {
  wide: true,
  reasons: WHY,
  wait: '选择任务后，将在此显示各成员的负载变化。',
  impact: peopleFirst((v) => (v.items || []).flatMap((k) => k.people)),
  submit: (v) => `${(v.items || []).length && v.items.every((k) => byCount(k.groupId)) ? '批量安排人数' : '批量分配'}（${(v.items || []).length} 项）`,
  body: (f, v, ctx) => f('items', { label: '待分配任务', note: '可逐项调整', render: () => h(Suggest, { v, ...ctx }) }),
});

// ───── 换人 ─────
// 只换谁更新进度，人、日期、剩余都不动
form('task.owner', {
  noImpact: true,
  body: (f, v, { opts, set }) => f('ownerId', {
    label: '负责人',
    render: (p) => h('div', { class: 'opts', id: p.id, role: 'radiogroup', 'aria-label': '负责人' },
      opts.people.map((x) => h('label', { key: x.id, class: cx('opt', x.now && 'off') },
        h('input', {
          type: 'radio',
          class: 'ck',
          name: 'owner',
          checked: v.ownerId === x.id,
          disabled: x.now,
          onChange: () => set({ ownerId: x.id })
        }),
        h('b', null, x.name),
        x.now && h('span', { class: 'cap' }, '当前负责人')
      ))
    )
  })
});

// 已经开始的：加人、减人、逐人定投入，一共要几人
form('task.crew', {
  reasons: WHY,
  wait: '选择人员后，将在此显示负载变化和预计完成日。',
  impact: peopleFirst(),
  submit: (v) => ((v.people || []).length ? '保存安排' : '保存，等待接手'),
  body: (f, v, { opts, set, pv }) => {
    const t = q.task(v.taskId)!, people = v.people || [], list = q.candidates(v.taskId, { left: v.left, ratio: v.ratio, count: Math.max(v.count || 0, people.length, 1) }) || opts.people;
    return [
      f('people', {
        kind: 'people',
        label: '参与人员',
        note: '可选多人。深色为加入此任务后的负载',
        people: U.as.people(list, { taskId: v.taskId, ratio: v.ratio, from: store.today(), to: t.end }),
        onChange: (ids: Id[]) => set({ people: ids, count: countFor(v, ids), ownerId: ids.includes(v.ownerId!) ? v.ownerId : ids[0] || v.ownerId })
      }),
      people.length > 1 && f('ownerId', { kind: 'seg', label: '进度更新人', options: people.map((i) => ({ v: i, label: say.person(i) })) }),
      h('div', { class: 'team-f2', key: 'n' },
        f('ratio', { kind: 'select', label: v.each?.length ? '其余人员每天投入' : '每人每天投入', options: pcts(v.ratio), onChange: (x: string) => set({ ratio: +x }) }),
        'left' in v && f('left', { kind: 'num', label: '今日起剩余工作量', unit: '人天', step: 0.5 })
      ),
      h(CrewMore, { key: 'crew', f, v, set }),
      pv.spread && h('p', { class: 'team-sum', key: 's', role: 'status' }, pv.spread)
    ];
  }
});

form('task.swap', {
  reasons: WHY,
  wait: '选择接手人员后，将在此显示双方的负载变化。',
  impact: peopleFirst((v) => [v.fromId, v.toId]),
  submit: (v) => (v.toId ? sp(`由${say.person(v.toId)}接手`) : '换人'),
  body: (f, v, { opts, set, pv, payload }) => {
    const t = q.task(v.taskId)!,
      from = say.person(v.fromId),
      mine = payload.fromId ? q.person(payload.fromId as Id)!.tasks.filter((k) => k.more.some((a) => a.type === 'task.swap' && a.ok)) : [];
    const list = q.candidates(v.taskId, { left: v.left, withIds: v.withIds, exclude: t.people.map((p) => p.id) }),
      now = store.today(),
      was = q.person(v.fromId)!.overs[0];
    const off = pv.impact && pv.impact.people.find((p) => p.id === v.fromId && p.load[1] < p.load[0]);
    return [
      mine.length > 1 && f('taskId', {
        kind: 'select',
        label: sp(`需转交的任务（${from}）`),
        options: mine.map((k) => ({ v: k.id, label: `${k.ratio}%　${k.fullName}，${k.datesText}` })),
        onChange: (id: Id) => id !== v.taskId && U.open('task.swap', { taskId: id, fromId: payload.fromId })
      }),
      opts.from.length > 1 && f('fromId', {
        kind: 'seg',
        label: '需替换的人员',
        options: opts.from.map((p) => ({ v: p.id, label: p.name })),
        onChange: (id: Id) => set({ fromId: id, withIds: act.form('task.swap', { taskId: v.taskId, fromId: id }).vals.withIds })
      }),
      cantPick(t, list, t.ratio),
      list.length
        ? f('toId', {
          kind: 'person',
          label: '接手人员',
          note: '深色为加入此任务后的负载',
          people: U.as.people(list, { taskId: v.taskId, ratio: t.ratio, from: t.start! > now ? t.start : now, to: t.end })
        })
        : f('toId', { label: '接手人员', render: () => h(C.Note, { tone: 'warn', title: `${t.group}暂无可接手的成员` }, '请先添加人员，或调整每天投入。') }),
      off && h('p', { class: cx('team-sum', off.over[1] > 0 && 'warn'), key: 's', role: 'status' },
        h(C.Mark, { t: off.over[1] > 0 ? 'warn' : 'ok' }),
        h('span', null,
          sp(`${from}在 ${say.range(off.from, off.to)}的负载　${off.load[0]}% → `),
          h('b', null, `${off.load[1]}%`),
          off.over[1] > 0 ? `，仍超出上限 ${off.over[1]} 个百分点` : '',
          was && was.items.length > 1 ? `，其余 ${was.items.length - 1} 项工作不变` : ''
        )
      ),
      opts.others.length > 0 && h('details', { class: 'team-det', key: 'o' },
        h('summary', null, '需要由其他组接手'),
        opts.others.map((o) => h('p', { key: o.id }, o.text))
      ),
      v.left !== undefined && f('left', { kind: 'num', label: '剩余工作量', unit: '人天', step: 0.5, note: '接手人员需要时间熟悉任务时，可适当增加' }),
      opts.supports.length > 0 && f('withIds', {
        label: '同时转交配合测试',
        render: () => h('div', { class: 'col' },
          opts.supports.map((k) => h(C.Check, {
            key: k.id,
            label: k.name,
            checked: (v.withIds || []).includes(k.id),
            onChange: (on) => set({ withIds: on ? [...(v.withIds || []), k.id] : v.withIds.filter((x) => x !== k.id) })
          }))
        )
      }),
    ];
  },
});

// ───── 拆成几个人分别填 ─────
type Part = { personId: Id | null; pd: number | null; ratio: number; startOn: Day | null };
form('task.split', {
  wide: true,
  wait: '填写完整后，将在此显示各部分的预计完成日。',
  submit: (v) => `拆分为 ${(v.rows || []).length} 项`,
  impact: (pv, v) => [
    {
      title: '预计完成日',
      rows: (pv.rows || []).map((r, i) => {
        const n = (pv.changes || [])[i] || '';
        // 超出多少写在下面“人”那一栏，这里只写日子
        const text = r.ok || !r.end ? r.text : [r.dates, r.lateText].filter(Boolean).join('，'),
          tone = r.ok || !r.end ? r.tone : r.lateText ? 'warn' : 'idle';
        return { name: n.split('：')[0], to: h(C.Status, { text, tone, wrap: true }) };
      })
    },
    ...U.impactGroups(
      pv.impact && { ...pv.impact, targets: [], people: pv.impact.people.filter((p) => p.over[1] > 0), groups: [], tasks: [], needs: [] }
    ),
    {
      title: '其他变化',
      rows: (pv.changes || [])
        .slice((pv.rows || []).length)
        .filter(
          (x) => !x.startsWith('已完成的工作量') && !(v.rows || []).some((r) => r.personId && sp(x).startsWith(sp(say.person(r.personId) + '：')))
        )
        .map((x) => {
          const [a, ...b] = x.split('：');
          return b.length ? { name: a, to: b.join('：') } : { name: x };
        })
    }
  ],
  body: (f, v, { opts, set, pv }) => {
    const t = q.task(v.taskId),
      did = +(/[\d.]+/.exec((t && t.spentText) || '') || [0])[0],
      rows: Part[] = v.rows || [],
      sum = num(rows.reduce((n, r) => n + (+r.pd! || 0), 0)),
      ok = Math.abs(sum - opts.left) < 0.05;
    const put = (i: number, part: Partial<Part>) => set({ rows: rows.map((r, k) => (k === i ? { ...r, ...part } : r)) }),
      rest = opts.people.filter((p) => !rows.some((r) => r.personId === p.id));
    return [
      h('div', { class: 'team-sp', key: 'g' },
        h('div', { class: 'team-sp-r th' },
          h('span', null, '负责人'),
          h('span', null, '人天'),
          h('span', null, '每天投入'),
          h('span', null, '开始日期'),
          h('span', null)
        ),
        rows.map((r, i) => h('div', { class: 'team-sp-r', key: i },
          f(`rows.${i}.personId`, {
            render: () => h(C.Select, {
              value: r.personId,
              'aria-label': `第 ${i + 1} 项，负责人`,
              onChange: (id) => put(i, { personId: id }),
              options: opts.people.map((p) => ({ v: p.id, label: p.name, off: rows.some((q, k) => k !== i && q.personId === p.id) }))
            })
          }),
          f(`rows.${i}.pd`, {
            render: () => h('input', {
              class: 'in num',
              type: 'number',
              min: 0.5,
              step: 0.5,
              value: r.pd ?? '',
              'aria-label': `第 ${i + 1} 项，工作量（人天）`,
              onInput: (e) => put(i, { pd: e.currentTarget.value === '' ? null : +e.currentTarget.value })
            })
          }),
          f(`rows.${i}.ratio`, {
            render: () => h(C.Select, {
              value: String(r.ratio),
              'aria-label': `第 ${i + 1} 项，每天投入`,
              onChange: (x) => put(i, { ratio: +x }),
              options: pcts(r.ratio)
            })
          }),
          f(`rows.${i}.startOn`, {
            render: () => h(C.Date, {
              plain: true,
              min: store.today(),
              value: r.startOn,
              'aria-label': `第 ${i + 1} 项，开始日期`,
              onChange: (d) => put(i, { startOn: d || null })
            })
          }),
          rows.length > 2
            ? h(C.IconBtn, { icon: 'x', sm: true, label: '删除此项', onClick: () => set({ rows: rows.filter((_, k) => k !== i) }) })
            : h('span', null)
        ))
      ),
      h('div', { class: 'team-sp-f', key: 'f' },
        rest.length > 0 && h(
          C.Btn,
          {
            sm: true,
            icon: 'plus',
            onClick: () => set({
              rows: [
                ...rows,
                {
                  personId: rest[0].id,
                  pd: Math.max(0, num(opts.left - sum)) || null,
                  ratio: 50,
                  startOn: rows[0] ? rows[0].startOn : null
                }
              ]
            })
          },
          '添加人员'
        ),
      ),
      h('div', { class: 'team-hint', key: 'sum' },
        h(C.Status, {
          t: ok ? 'ok' : 'warn',
          text: `共需 ${num(opts.left)} 人天，已分配 ${sum} 人天${ok ? '' : `，${sum > opts.left ? '多出' : '还差'} ${num(Math.abs(sum - opts.left))} 人天`}`
        }),
        h('span', { class: 'r wrap' },
          !ok
            && rows.length > 0
            && h(
              C.Btn,
              {
                sm: true,
                onClick: () => put(rows.length - 1, { pd: Math.max(0.5, num((+rows[rows.length - 1].pd! || 0) + opts.left - sum)) })
              },
              '由最后一项补足'
            ),
          // 排不下的人能怎么改：换个开始日，或者换个人。超出多少写在右边
          rows.map((r, i) => {
            const res = (pv.rows || [])[i];
            if (!res || res.ok || !res.start || !r.personId) return null;
            const list = q.candidates(v.taskId, { pd: +r.pd!, left: +r.pd!, ratio: r.ratio, startOn: r.startOn, count: 1 }),
              from = list.find((p) => p.id === r.personId)?.fitFrom,
              o = list.find((p) => p.ok && !rows.some((q) => q.personId === p.id)),
              name = say.person(r.personId);
            return [
              from
                && from !== r.startOn
                && h(C.Btn, { key: 'd' + i, sm: true, onClick: () => put(i, { startOn: from }) }, sp(`${name}改为 ${say.date(from)}开始`)),
              o && h(C.Btn, { key: 'p' + i, sm: true, onClick: () => put(i, { personId: o.id }) }, sp(`${name}换成${o.name}`))
            ];
          })
        )
      ),
      did > 0 && h('p', { class: 'team-did', key: 'd' }, h(C.Mark, { t: 'ok' }), h('span', null, sp(`已完成的 ${did} 人天保留在原任务中，不参与拆分。`))),
      f('rows', { render: () => h('p', { class: 'cap' }, '拆分后各成员分别更新进度；完成后只释放本人的产能。') }),
    ];
  },
});

// ───── 改比例、改计划、不做了 ─────
form('task.ratio', {
  reasons: ['本班次优先', '临时增加其他工作', '已与本人确认'],
  impact: peopleFirst((v) => S().tasks[v.taskId].people),
  submit: (v) => `调整为每天 ${v.ratio}%`,
  body: (f, v, { opts, set }) => [
    f('ratio', {
      label: '每人每天投入',
      render: (p) => h('div', { class: 'team-q', role: 'radiogroup', id: p.id },
        opts.quick.map((q) => h('label', { key: q.ratio, class: 'opt' },
          h('input', {
            type: 'radio',
            class: 'ck',
            name: 'team-ratio',
            checked: v.ratio === q.ratio,
            onChange: () => set({ ratio: q.ratio })
          }),
          h('b', { class: 'num' }, q.ratio + '%'),
          h('span', { class: 'mut' }, q.text.split('：')[1])
        ))
      )
    }),
    f('other', {
      kind: 'num',
      label: '自定义',
      unit: '%',
      step: 5,
      max: 100,
      value: v.ratio,
      onChange: (x: number | null) => set({ ratio: x })
    }),
  ]
});
form('task.replan', {
  reasons: ['等待前序任务', '人力不足', '范围变更'],
  body: (f, v, { opts }) => f('end', {
    kind: 'date',
    label: '计划完成日',
    min: store.today(),
    note: (d: Day) => sp(
      opts.must ? `依赖此任务的交付目标，最早截止日为 ${say.date(opts.must)}${d > opts.must ? '，当前所选日期已超过' : ''}` : `按当前进度，预计 ${say.date(opts.forecast)}完成`
    )
  })
});
form('task.cancel', {
  submit: '取消任务',
  reasons: ['已移出需求范围', '与其他任务重复', '改用其他方案'],
  body: () => null
});

// 名单里有重名的：重名的带上组名，收起来也分得清。在几个组的，每个组下面都有
interface Named { id: Id; name: string }
const teamsOf = (id: Id): (Id | null)[] => (l => (l.length ? l : [null]))(groupsFrom(S().people[id], store.today()));
const who = (all: Named[]) => (p: Named) => {
  const g = S().groups[teamsOf(p.id)[0] ?? ''];
  return { v: p.id, label: g && all.some((x) => x.id !== p.id && x.name === p.name) ? `${p.name}（${g.name}）` : p.name };
};
export const byGroups = (all: Named[]) => [...Object.values(S().groups), null]
  .map((g) => ({ group: g ? g.name : '未分组', items: all.filter((p) => teamsOf(p.id).includes(g && g.id)).map(who(all)) }))
  .filter((x) => x.items.length);
// ───── 全量测试安排 ─────
// 一个组一块：几人天、用哪几个人。有空的人摆出来，排满的和别的组的收着，要用再点开
type FullView = CtxOf<'full.set'>['pv'];
const owe = (pv: FullView) => (pv.full && pv.full.short > 0.05 ? pv.full.short : 0);
type FullRow = NonNullable<FullView['full']>['rows'][number];
type FullMan = OptsOf<'full.set'>['people'][Id][number] & { group?: string };
function Full({ v, set, opts, f, pv }: { v: ValsOf<'full.set'>; f: Put } & Pick<CtxOf<'full.set'>, 'set' | 'opts' | 'pv'>) {
  const [show, setShow] = useState<Record<string, Record<string, boolean>>>({}),
    rows: ShiftFull[] = v.rows || [],
    { need, gap, short, rows: info } = pv.full || { need: 0, gap: 0, short: 0, rows: [] };
  const put = (i: number, part: { pd?: number | null; people?: ShiftFull['people'] }) => set({
    rows: rows.map((r, k) => (k === i ? { ...r, ...part } : r))
  }),
    left = (kind: ShiftFull['kind']) => opts.groups.filter(
      (x) => (kind === '全量测试' ? x.kind === '测试' : x.kind === '开发') && !rows.some((r) => r.kind === kind && r.groupId === x.id)
    );
  const all = (l?: ShiftFull['people']) => (l || []).reduce((n, p) => n + p.ratio, 0);
  // 一次按空闲补齐：只动还差的那几行，别的组借来的人留着
  const fills = rows.map((r, i) => {
    const at = info[i];
    if (!at || at.gap <= 0.05 || !at.fill.length) return r;
    const own = new Set(at.fill.map((p) => p.id)),
      next = [...at.fill, ...(r.people || []).filter((p) => !own.has(p.id) && !(opts.people[r.groupId] || []).some((q) => q.id === p.id))];
    return all(next) > all(r.people) ? { ...r, people: next } : r;
  }),
    canFill = fills.some((r, i) => r !== rows[i]);
  // 这个组的人都用上了还差：差的转给按人数算、那几天还出得起的组
  const pass = (i: number, at: Pick<FullRow, 'got' | 'gap'>) => {
    if (rows[i].kind !== '全量测试' || at.gap <= 0.05 || !(rows[i].people || []).length || fills[i] !== rows[i]) return [];
    return opts
      .groups.filter((x) => x.kind === '测试' && x.mode === '人数' && x.id !== rows[i].groupId)
      .map((x) => {
        const k = rows.findIndex((r) => r.kind === '全量测试' && r.groupId === x.id),
          cut = rows.map((r, n) => (n === i ? { ...r, pd: num(at.got) } : n === k ? { ...r, pd: num((+r.pd || 0) + at.gap) } : r)),
          next: ShiftFull[] = k < 0 ? [...cut, { groupId: x.id, kind: '全量测试', pd: at.gap, people: [] }] : cut;
        const im = act.preview('full.set', { ...v, rows: next }).impact,
          over = (im?.groups || []).some((q) => q.id === x.id && q.over[1] > q.over[0]);
        return { id: x.id, name: x.name, rows: next, over };
      })
      .filter((x) => !x.over);
  };
  const block = (r: ShiftFull, i: number) => {
    const gr = opts.groups.find((x) => x.id === r.groupId)!,
      at = info[i] || { got: 0, gap: 0, fill: [] },
      picked = r.people || [],
      on = (p: { id: Id }) => picked.find((q) => q.id === p.id),
      key = r.kind + r.groupId,
      open = show[key] || {},
      flip = (k: string) => setShow({ ...show, [key]: { ...open, [k]: !open[k] } });
    const own = opts.people[r.groupId] || [],
      away = (opts.others || {})[r.groupId] || [],
      busy = own.filter((p) => p.free <= 0 && !on(p)),
      lend = away.filter((p) => p.free > 0 && !on(p));
    const chip = (p: FullMan) => {
      const q = on(p);
      return h('span', { key: p.id, class: cx('team-chip', q && 'on') },
        h(
          'button',
          {
            type: 'button',
            'aria-pressed': !!q,
            onClick: () => put(i, {
              people: q ? picked.filter((x) => x.id !== p.id) : [...picked, { id: p.id, ratio: p.free > 0 ? p.free : 100 }]
            })
          },
          p.name,
          p.group && h('span', { class: 'cap' }, p.group),
          !q && h('span', { class: 'cap' }, p.free > 0 ? `可投入 ${p.free}%` : '已排满')
        ),
        q && h(
          'select',
          {
            value: q.ratio,
            'aria-label': `${p.name}，每天投入`,
            onChange: (e: TargetedEvent<HTMLSelectElement>) => put(i, {
              people: picked.map((x) => (x.id === p.id ? { ...x, ratio: +e.currentTarget.value } : x))
            })
          },
          pcts(q.ratio).map((o) => h('option', { value: o.v }, o.label))
        )
      );
    };
    const fold = (k: string, n: number, text: string) =>
      n > 0 && h('button', { type: 'button', class: 'team-fold', 'aria-expanded': !!open[k], onClick: () => flip(k) },
        open[k] ? '收起' : text,
        icon('down', 12)
      );
    const to = gr.mode === '名单' ? pass(i, at) : [];
    return h('div', { key, class: 'team-fl' },
      h('div', { class: 'team-fl-h' },
        h('b', null, gr.name),
        f(`rows.${i}.pd`, {
          render: () => h('span', { class: 'unit' },
            h('input', {
              class: 'in sm num',
              type: 'number',
              min: 0,
              step: 0.5,
              value: r.pd ?? '',
              'aria-label': `${gr.name}，工作量（人天）`,
              onInput: (e) => put(i, { pd: e.currentTarget.value === '' ? null : +e.currentTarget.value })
            }),
            '人天'
          )
        }),
        h('span', { class: 'sp' }),
        gr.mode === '人数' ? h('span', { class: 'cap' }, '按人数安排，不指定具体人员')
          : !picked.length ? h(C.Status, { t: 'open', text: '待分配' })
          : at.gap > 0.05 ? h(C.Status, { t: 'warn', text: `已安排 ${at.got} 人天，${say.fullLack(at.gap)}` })
          : h(C.Status, { t: 'ok', text: `已安排 ${at.got} 人天，已满足` }),
        h(C.IconBtn, { icon: 'x', sm: true, label: sp(`移除${gr.name}`), onClick: () => set({ rows: rows.filter((_, k) => k !== i) }) })
      ),
      gr.mode === '名单' && f(`rows.${i}.people`, {
        render: () => h('div', { class: 'team-fl-p' },
          own.filter((p) => p.free > 0 || on(p)).map(chip),
          away.filter(on).map(chip),
          !own.some((p) => p.free > 0) && h('span', { class: 'cap' }, '全量测试期间，组内成员均已排满'),
          open.busy && busy.map(chip),
          fold('busy', busy.length, `已排满 ${busy.length} 人`),
          open.lend && lend.map(chip),
          fold('lend', lend.length, '选择其他组成员')
        )
      }),
      to.map((x) => h('p', { class: 'team-hint', key: x.id },
        `组内可用成员已全部安排，${say.fullLack(at.gap)}`,
        h(C.Btn, { sm: true, onClick: () => set({ rows: x.rows }) }, sp(`将 ${at.gap} 人天转给${x.name}`))
      ))
    );
  };
  const part = (kind: ShiftFull['kind'], title: string) => {
    const more = left(kind);
    return h('section', { class: 'team-fl-s' },
      h('h4', null, title),
      rows.map((r, i) => (r.kind === kind ? block(r, i) : null)),
      more.length > 0 && h('div', { class: 'team-fl-a' },
        more.map((x) => h(
          'button',
          {
            type: 'button',
            key: x.id,
            class: 'pick',
            onClick: () => set({ rows: [...rows, { groupId: x.id, kind, pd: kind === '全量测试' ? Math.max(0, gap) || 1 : 2, people: [] }] })
          },
          `添加${x.name}`
        ))
      )
    );
  };
  // 没填总工作量，够不够还说不上，不打绿勾
  const blank = !(v.testPd! > 0), lack = !blank && short > 0.05, got = num(need - short);
  return h('div', null,
    // 天数和总工作量多半不用改：没填过才展开
    h(Fold, {
      label: `测试 ${v.testDays ?? 0} 天${blank ? '' : `，共需 ${num(v.testPd || 0)} 人天`}`,
      open: !v.testDays || !v.testPd,
      children: h('div', { class: 'team-f2' },
        f('testDays', { kind: 'num', label: '全量测试天数', unit: '天', hint: '调整天数会改变封版日' }),
        f('testPd', { kind: 'num', label: '全量测试总工作量', unit: '人天', step: 0.5 })
      )
    }),
    h('div', { class: cx('team-m', !lack && 'ok'), role: 'status' },
      h('div', { class: 'team-m-t' },
        blank ? h('span', null, h(C.Mark, { t: 'open', size: 20 }), h('b', null, '总工作量待填写'))
          : lack ? h('span', null, '尚缺 ', h('b', { class: 'num' }, short), ' 人天')
          : h('span', null, h(C.Mark, { t: 'ok', size: 20 }), h('b', null, '人力已满足')),
        canFill && h(C.Btn, { sm: true, onClick: () => set({ rows: fills }) }, '按可用产能选人')
      ),
      !blank && h('div', { class: 'team-m-b' }, h('i', { style: { width: Math.min(100, need ? (got / need) * 100 : 0) + '%' } })),
      !blank && h('p', { class: 'cap' },
        lack
          ? say.fullSay({ need, short, gap }).replace(`，${say.fullLack(short)}（`, '；').replace(/）$/, '').replace('；未', '；尚缺部分未')
          /* 还缺多少上面用大字写了 */ : say.fullSay({ need }),
        gap < -0.05 ? `；各组合计超出需求 ${-gap} 人天` : ''
      )
    ),
    part('全量测试', '测试人员'),
    part('开发修复', '问题修复人员')
  );
}
form('full.set', {
  wide: true,
  lent: ['testDays', 'testPd'],
  liveOpts: true,
  reasons: [...WHY, '测试范围缩小'],
  // 哪个组用谁、差的归谁，再写人和组会到多少
  impact: (pv, v) => {
    const who = peopleFirst((x: ValsOf<'full.set'>) => (x.rows || []).flatMap((r) => (r.people || []).map((p) => p.id)))(pv, v),
      im = pv.impact,
      names = [...(im?.people || []), ...(im?.groups || [])].map((p) => sp(p.name + '：'));
    return [
      { title: '后续事项', rows: owe(pv) && pv.full!.owe ? [{ name: pv.full!.owe }] : [] },
      {
        title: '变更内容',
        rows: (pv.changes || []).filter((t) => !names.some((n) => sp(t).startsWith(n)) || /全量测试|开发修复/.test(t)).map((name) => ({ name }))
      },
      ...who
    ];
  },
  submit: (v, { pv }) => (owe(pv) ? `保存（${say.fullLack(owe(pv))}）` : '保存安排'),
  force: (v, { pv }) => (owe(pv) ? pv.forceText.replace('仍然安排（', `仍然保存（${say.fullLack(owe(pv))}，`) : ''),
  body: (f, v, ctx) => [h(Full, { key: 'full', v, f, ...ctx }), f('rows', { render: () => null })]
});

// ───── 组、接入 ─────
type GroupOpts = OptsOf<'group.edit'>;
/** 选人：组里的在前，别处的写上在哪几个组 */
const teamFirst = (l: GroupOpts['people']) => [
  { group: '本组成员', items: l.filter((p) => p.in).map((p) => ({ v: p.id, label: p.name })) },
  { group: '其他人员', items: l.filter((p) => !p.in).map((p) => ({ v: p.id, label: p.groups.length ? `${p.name}（${p.groups.join('、')}）` : p.name })) }
].filter((x) => x.items.length);
form('group.edit', {
  submit: (v) => (v.groupId ? '保存' : '新建组'),
  impact: listFirst,
  body: (f, v, { opts, set }) => {
    const by = new Map(opts.people.map((p) => [p.id, p])), deputies = v.deputyIds || [], heads = v.heads || [], members = v.members || [],
      fresh = [...new Set([v.leadId, ...deputies])].flatMap((i) => (i && by.get(i) && !by.get(i)!.in ? [by.get(i)!] : []));
    const put = (personId: Id, part: Partial<(typeof members)[number]>) => {
      const was = members.find((m) => m.personId === personId) ?? { personId, ratio: by.get(personId)!.ratio, from: null };
      set({ members: [...members.filter((m) => m.personId !== personId), { ...was, ...part }] });
    };
    return [
      f('name', { label: '组名' }),
      h('div', { class: 'team-f2', key: 'k' },
        f('kind', { kind: 'seg', label: '组类别', options: opts.kinds }),
        f('mode', { kind: 'seg', label: '管理方式', options: [{ v: '名单', label: '按名单' }, { v: '人数', label: '按人数' }] })
      ),
      v.mode === '人数' && f('headcount', { kind: 'num', label: '今日起的总人数', unit: '人', step: 0.5 }),
      v.mode === '人数' && f('heads', {
        label: '以后的人数',
        render: () => h('div', { class: 'team-sp' },
          heads.map((x, i) => h('div', { class: 'team-sp-r team-hc', key: i },
            h(C.Date, { plain: true, min: store.today(), value: x.from ?? undefined, 'aria-label': `第 ${i + 1} 次变化，从哪天起`, onChange: (from) => set({ heads: heads.map((k, n) => (n === i ? { ...k, from } : k)) }) }),
            h(C.Num, { value: x.count ?? null, unit: '人', step: 0.5, 'aria-label': `第 ${i + 1} 次变化，总人数`, onChange: (count) => set({ heads: heads.map((k, n) => (n === i ? { ...k, count } : k)) }) }),
            h(C.IconBtn, { icon: 'x', sm: true, label: `删除第 ${i + 1} 次变化`, onClick: () => set({ heads: heads.filter((_, n) => n !== i) }) })
          )),
          h('div', { class: 'team-sp-f' }, h(C.Btn, { sm: true, icon: 'plus', onClick: () => set({ heads: [...heads, { from: null, count: v.headcount ?? 0 }] }) }, '添加人数变化'))
        )
      }),
      opts.mayLead
        ? f('leadId', { kind: 'select', label: '正组长', options: teamFirst(opts.people) })
        : f('leadId', { label: '正组长', render: () => h('p', { class: 'mut r' }, by.get(v.leadId ?? '')?.name || '未指定', h('span', { class: 'cap r' }, U.icon('lock', 12), '更换正组长由开发经理或管理员办理')) }),
      f('deputyIds', {
        label: '副组长',
        note: '选填。副组长可以接单、分配人员、增减成员',
        render: (p) => h(C.TagPick, {
          id: p.id, bad: p.bad,
          value: deputies,
          placeholder: '添加副组长',
          options: opts.people.filter((k) => k.id !== v.leadId).sort((a, b) => +b.in - +a.in).map((k) => ({ id: k.id, name: k.name, note: k.in ? '本组成员' : k.groups.join('、') || '未分组' })),
          onChange: (deputyIds) => set({ deputyIds })
        })
      }),
      fresh.length > 0 && h('div', { class: 'team-new', key: 'fresh' },
        h('p', { class: 'cap' }, sp(`${fresh.map((p) => p.name).join('、')}还不在本组，保存后同时成为本组成员${v.mode === '人数' ? '。按人数管理，不改变总人数' : ''}`)),
        fresh.map((p) => {
          const m = members.find((k) => k.personId === p.id);
          return h('div', { class: 'team-f2', key: p.id },
            v.mode === '人数' ? null : f(`members.${p.id}`, { kind: 'pct', label: `${p.name}在本组每天投入`, hint: p.groups.length ? sp(`其他组的约定不变，最多还能分出 ${p.free}%`) : undefined, value: m?.ratio ?? p.ratio, onChange: (ratio: number | null) => put(p.id, { ratio: ratio ?? 0 }) }),
            f(`from.${p.id}`, { kind: 'date', label: '从哪天起', hint: '不填即今日起', min: store.today(), value: m?.from ?? undefined, onChange: (from: Day) => put(p.id, { from: from || null }) })
          );
        })
      ),
    ];
  }
});
form('group.member', {
  submit: (v) => (v.out ? '移出本组' : '保存'),
  impact: listFirst,
  body: (f, v, { opts, set, payload }) => {
    const p = opts.people.find((k) => k.id === v.personId);
    return [
      payload.personId
        ? f('personId', { label: '成员', render: () => h('b', null, say.person(payload.personId as Id)) })
        : f('personId', {
          kind: 'select',
          label: '人员',
          options: opts.people.map((k) => ({ v: k.id, label: `${k.name}（${k.groups.join('、') || '未分组'}）` })),
          onChange: (personId: Id) => set({ personId, ratio: opts.people.find((k) => k.id === personId)?.ratio ?? 0 })
        }),
      v.out
        ? f('last', { kind: 'date', label: '最后在组日', hint: '计入至当日' })
        : [
          opts.mode === '名单' && f('ratio', {
            kind: 'pct',
            label: '在本组每天投入',
            hint: p ? (p.groups.length ? sp(`其他组的约定不变，最多还能分出 ${p.free}%`) : undefined) : payload.personId ? sp(`本组最多 ${opts.max}%`) : undefined
          }),
          f('from', { kind: 'date', label: '从哪天起', min: store.today() })
        ]
    ];
  }
});
form('group.remove', { submit: '删除组', body: () => null });
form('source.toggle', { submit: (v) => (v.on ? '接入 DevOps' : '断开 DevOps'), body: () => null });
