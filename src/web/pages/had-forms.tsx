// 接管已有工作的两个抽屉：SE 登记原来是哪个组在做，组长核实剩余投入。
import { store } from '../ui/store.ts';
import { sp } from '../../plan/say.ts';
import type { Id } from '../../plan/types.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import { form, type OptsOf, type ValsOf } from './forms.ts';

const C = U.C, { h, cx } = U;
const { useState } = U.hooks as typeof import('preact/hooks');
/** 一次先画多少行，其余的点“再显示” */
const STEP = 30;

type HandRow = OptsOf<'work.hand'>['rows'][number];
type HandItem = NonNullable<ValsOf<'work.hand'>['items']>[number];
interface BucketProps { rows: HandRow[]; items: Map<Id, HandItem>; groups: OptsOf<'work.hand'>['groups']; put: (ids: Id[], part: Partial<HandItem>) => void; bad?: boolean }
/** 同一个部件、同一类工作放在一起：先整批定，再展开逐项改 */
function Bucket({ rows, items, groups, put, bad }: BucketProps) {
  const [open, setOpen] = useState(rows.length === 1), [n, setN] = useState(STEP);
  const [one] = rows, name = (one.componentId && store.state.components[one.componentId]?.name) || '部件待定';
  const all = rows.map((r) => items.get(r.id)!), same = <K extends keyof HandItem>(k: K) => (all.every((i) => i[k] === all[0][k]) ? all[0][k] : null);
  const choices = one.groups.map((id) => groups.find((g) => g.id === id)!).map((g) => ({ v: g.id, label: sp(g.lead ? `${g.name}（${g.lead}）` : g.name) }));
  const how = (ids: Id[], value: HandItem['how'], label: string) => h(C.Seg<string>, {
    label,
    value: value ?? '',
    onChange: (v) => put(ids, { how: (v || null) as HandItem['how'] }),
    options: [{ v: '', label: '暂不处理' }, { v: '登记', label: '原组已在做' }, { v: '派发', label: '派发新工作' }]
  });
  const group = (ids: Id[], value: Id | null | undefined, label: string, err = false) => h(C.Select, {
    sm: true, bad: err, value: value ?? undefined, hint: '选择负责组', 'aria-label': label, onChange: (v: string) => put(ids, { groupId: v || null }), options: choices
  });
  // 部件还没关联这一类的组：先待定，请人补上关联
  const none = !choices.length && one.componentId && [
    h('span', { class: 'cap' }, `尚未关联${one.phase}组，可先保留为待定`),
    h('button', { type: 'button', class: 'go', onClick: () => U.open('comp.ask', { componentId: one.componentId! }) }, '请求关联负责组')
  ];
  const ids = rows.map((r) => r.id), title = `${name}，${one.phase}`, left = all.filter((i) => !i.how).length;
  return h('section', { class: 'had-b' },
    h('div', { class: 'r wrap' },
      h('b', null, title),
      h('span', { class: 'cap' }, sp(`${rows.length} 项${left && left < rows.length ? `，其中 ${left} 项暂不处理` : ''}`)),
      h('span', { class: 'sp' }),
      none || [
        group(ids, same('groupId'), `${title}，负责组`, bad && !same('groupId')),
        how(ids, all.every((i) => i.how === all[0].how) ? all[0].how : undefined, `${title}，处理方式`)
      ]
    ),
    rows.length > 1 && h('button', { type: 'button', class: 'lnk', 'aria-expanded': open, onClick: () => setOpen(!open) }, open ? '收起明细' : '逐项调整'),
    open && rows.slice(0, n).map((r) => {
      const i = items.get(r.id)!;
      return h('div', { key: r.id, class: cx('had-r', !i.how && 'off') },
        h('div', null,
          h('div', null, r.name),
          h('div', { class: 'cap' }, sp([r.demand, r.rr, ...r.ars.slice(0, 3), r.ars.length > 3 && `等 ${r.ars.length} 张 AR`, r.refPd && `${r.refPd} 人天`].filter(Boolean).join('，'))),
          r.back && h('div', { class: 'cap t-warn' }, r.back)
        ),
        rows.length > 1 && !none && h('div', { class: 'r wrap' }, group([r.id], i.groupId, `${r.name}，负责组`, bad && !!i.how && !i.groupId), how([r.id], i.how, `${r.name}，处理方式`))
      );
    }),
    open && rows.length > n && h(C.Btn, { sm: true, onClick: () => setN(n + STEP) }, sp(`再显示 ${Math.min(STEP, rows.length - n)} 项，共 ${rows.length} 项`))
  );
}
form('work.hand', {
  wide: true,
  wait: '选择处理方式后，将在此显示登记和派发的数量。',
  submit: (v) => {
    const n = (how: string) => (v.items || []).filter((i) => i.how === how).length;
    return [n('登记') && `登记 ${n('登记')} 项`, n('派发') && `派发 ${n('派发')} 项`].filter(Boolean).join('，') || '登记';
  },
  body: (f, v, { opts, set, pv }) => {
    const items = new Map((v.items || []).map((i) => [i.taskId, i])), by = new Map<string, HandRow[]>();
    for (const r of opts.rows) if (items.has(r.id)) {
      const key = `${r.componentId}|${r.phase}`;
      by.set(key, [...(by.get(key) || []), r]);
    }
    const put = (ids: Id[], part: Partial<HandItem>) => set({ items: (v.items || []).map((i) => (ids.includes(i.taskId) ? { ...i, ...part } : i)) });
    return f('items', {
      label: '待确认负责组的工作',
      note: '同一部件的工作可一起选择，也可逐项调整。未处理的保留在待办中',
      render: () => h('div', null, by.size > 1 && h('div', { class: 'r wrap had-b' },
        h('span', { class: 'cap' }, '全部设为'),
        h(C.Select, {
          sm: true, 'aria-label': '全部设为', hint: '选择处理方式', onChange: (x: string) => put(opts.rows.filter((r) => r.groups.length).map((r) => r.id), { how: (x || null) as HandItem['how'] }),
          options: [{ v: '', label: '暂不处理' }, { v: '登记', label: '原组已在做' }, { v: '派发', label: '派发新工作' }]
        })
      ), [...by].map(([key, rows]) => h(Bucket, {
        key, rows, items, groups: opts.groups, put,
        bad: pv.errors.some((e) => rows.some((r) => e.field === `items.${r.id}.groupId`))
      })))
    });
  },
  impact: (pv) => {
    const n = pv.count;
    return n ? [
      { title: '登记原有工作', rows: n.had ? [{ name: sp(`${n.had} 项，无需接单，由组长核实剩余投入`) }] : [] },
      { title: '派发新工作', rows: n.sent ? [{ name: sp(`${n.sent} 项，通知组长接单`) }] : [] },
      { title: '保留', rows: n.left ? [{ name: sp(`${n.left} 项，归属待定`) }] : [] }
    ] : [];
  }
});

type CheckRow = OptsOf<'work.check'>['rows'][number];
type CheckItem = NonNullable<ValsOf<'work.check'>['items']>[number];
const HOWS = [{ v: '', label: '暂不处理' }, { v: '安排', label: '安排剩余工作' }, { v: '做完', label: '已完成' }, { v: '关联', label: '与已有任务相同' }, { v: '退回', label: '退回 SE' }];
function One({ r, i, people, put, errs }: { r: CheckRow; i: CheckItem; people: { id: Id; name: string }[]; put: (part: Partial<CheckItem>) => void; errs: string[] }) {
  const q = (label: string, el: unknown) => h('label', { class: 'had-q' }, h('span', { class: 'cap' }, label), el as never);
  return h('div', { class: cx('had-r', !i.how && 'off') },
    h('div', { class: 'r wrap' },
      h('div', { class: 'had-n' },
        h('div', null, r.name),
        h('div', { class: 'cap' }, sp([r.ars.join('、'), r.need].filter(Boolean).join('，'))),
        r.ref && h('div', { class: 'cap' }, r.ref)
      ),
      h('span', { class: 'sp' }),
      h(C.Select, {
        sm: true, value: i.how ?? '', 'aria-label': `${r.name}，处理方式`, onChange: (v: string) => put({ how: (v || null) as CheckItem['how'] }),
        options: HOWS.filter((x) => x.v !== '关联' || r.twins.length)
      })
    ),
    i.how === '安排' && h('div', { class: 'r wrap' },
      r.mode === '人数'
        ? q('安排人数', h(C.Num, { value: i.count, unit: '人', onChange: (x) => put({ count: x }), 'aria-label': `${r.name}，安排人数` }))
        : q('负责人', h(C.Select, {
          sm: true, value: i.people?.[0], hint: '选择人员', 'aria-label': `${r.name}，负责人`,
          onChange: (id: string) => put({ people: id ? [id] : [], ownerId: id || null, count: 1 }),
          options: people.map((p) => ({ v: p.id, label: p.name }))
        })),
      q('今日起剩余', h(C.Num, { value: i.left, unit: '人天', onChange: (x) => put({ left: x }), 'aria-label': `${r.name}，剩余工作量` })),
      q('每天投入', h(C.Num, { value: i.ratio, unit: '%', onChange: (x) => put({ ratio: x }), 'aria-label': `${r.name}，每天投入` })),
      q('实际开始日，未开始可不填', h(C.Date, { value: i.startedOn, onChange: (x) => put({ startedOn: x || null }), 'aria-label': `${r.name}，实际开始日` }))
    ),
    i.how === '做完' && q('完成日期', h(C.Date, { value: i.on, onChange: (x) => put({ on: x || null }), 'aria-label': `${r.name}，完成日期` })),
    i.how === '关联' && q('已有任务', h(C.Select, {
      sm: true, value: i.sameId ?? undefined, hint: '选择任务', 'aria-label': `${r.name}，已有任务`, onChange: (id: string) => put({ sameId: id || null }),
      options: r.twins.map((t) => ({ v: t.id, label: sp(`${t.name}：${t.text}`) }))
    })),
    i.how === '退回' && q('退回原因', h('input', {
      class: 'in', type: 'text', maxLength: 200, value: i.reason ?? '', 'aria-label': `${r.name}，退回原因`, onInput: (e) => put({ reason: e.currentTarget.value })
    })),
    errs.map((e) => h('p', { key: e, class: 'cap t-bad' }, e))
  );
}
function Checks({ v, set, opts, errors }: { v: ValsOf<'work.check'>; set: (part: Partial<ValsOf<'work.check'>>) => void; opts: OptsOf<'work.check'>; errors: { field?: string | null; text: string }[] }) {
  const [n, setN] = useState(STEP), items = v.items || [], rows = opts.rows.filter((r) => items.some((i) => i.taskId === r.id));
  return h('div', null,
    rows.length > 1 && h('div', { class: 'r wrap had-b' },
      h('span', { class: 'cap' }, '全部设为'),
      h(C.Select, {
        sm: true, 'aria-label': '全部设为', hint: '选择处理方式', onChange: (x: string) => set({ items: items.map((i) => ({ ...i, how: (x || null) as CheckItem['how'] })) }),
        options: HOWS.filter((x) => x.v !== '关联')
      })
    ),
    rows.slice(0, n).map((r) => h(One, {
      key: r.id, r, i: items.find((i) => i.taskId === r.id)!, people: opts.people[r.groupId] || [],
      put: (part) => set({ items: items.map((i) => (i.taskId === r.id ? { ...i, ...part } : i)) }),
      errs: errors.filter((e) => e.field?.startsWith(`items.${r.id}.`)).map((e) => e.text)
    })),
    rows.length > n && h(C.Btn, { sm: true, onClick: () => setN(n + STEP) }, sp(`再显示 ${Math.min(STEP, rows.length - n)} 项，共 ${rows.length} 项`))
  );
}
form('work.check', {
  wide: true,
  wait: '选择处理方式后，将在此显示人力和日期的变化。',
  submit: (v) => {
    const n = (v.items || []).filter((i) => i.how).length;
    return n ? `保存 ${n} 项` : '保存';
  },
  reasons: ['短期超出，可以承担', '本班次优先'],
  body: (f, v, { opts, set, pv }) => f('items', { label: '已登记给本组的工作', render: () => h(Checks, { v, set, opts, errors: pv.errors }) })
});
