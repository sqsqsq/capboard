// 我的任务：现在做的、在等的、参与的、做完的；测试执行也在这里。执行类的几个抽屉都在下面登记。
import { act, store } from '../ui/store.ts';
import { say as cbSay } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { groupsOn } from '../../plan/crew.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Day, Id, Preview } from '../../plan/types.ts';
import type { ListCol } from '../ui/list.tsx';
import type { Kids } from '../ui/kit.tsx';
import { form, type Put } from './forms.ts';
import type { Act, LoadBar, TaskFull, TaskRow } from './types.ts';

const C = U.C, { h } = U, sp = (t: string) => cbSay.sp(t);

// 任务下面那一行：哪个部件的哪个版本，给哪班用；测试写第几轮、上一轮为什么退回；返修写哪里没过
const full = (t: TaskRow): TaskFull => ({ ...q.task(t.id) as TaskFull, ...t }), needs = (t: TaskRow) => full(t).needs || [];
// 两班以内都写出来，三班起写头一班和一共几班，移上去列全
const use = (t: TaskRow) => {
  const n = needs(t).map((x) => x.shift).filter(Boolean),
    l = [...new Set(n.length ? n : t.serves.filter((x) => x.shiftId).map((x) => cbSay.shift(x.shiftId, 'short')))];
  return !l.length ? (t.serves.length ? (t.servesText ? `用于 ${t.servesText}` : '目标班次待定') : t.servesText)
    : l.length < 3 ? `用于 ${l.join('、')}`
    : h('span', U.tip(l.join('、')), sp(`用于 ${l[0]}等 ${l.length} 个班次`));
};
const about = (t: TaskRow): Kids[] => {
  const crew = t.ownerId === store.me().id && !t.people.some((p) => p.id === t.ownerId) && t.people.length + t.count > 0
    ? `执行人：${t.peopleText}，进度由${t.owner}更新`
    : '';
  if (t.phase !== '测试') return [crew, t.lastReason && t.phase === '返修' ? `退回原因：${t.lastReason}` : '', use(t)];
  const done = full(t).rounds, last = done[done.length - 1], no = `第 ${done.length + (t.doneOn ? 0 : 1)} 轮`;
  return [!last || t.doneOn ? no : last.result === '退回' ? `${no}，上一轮退回原因：${last.reason}` : `${no}，上一轮已通过，因共用任务返修须重新测试`, use(t)];
};
const name: ListCol<TaskRow> = {
  key: 'name',
  label: '任务',
  must: true,
  by: (t) => t.fullName,
  render: (t) => [
    h('div', { class: 'nm-l' },
      h(C.Clip, { tag: 'b', class: 'nm', text: t.fullName }),
      t.shared && h(C.Tag, { tip: `该任务由 ${t.serves.length} 个交付目标共用，工作量只计一次。` }, '共用')
    ),
    h('div', { class: 'mine-s' },
      h(C.TaskPart, { id: t.id }),
      h(C.Clip, { class: 'cap' }, about(t).filter(Boolean).flatMap((x, i) => [i > 0 && '　', typeof x === 'string' ? sp(x) : x]))
    )
  ]
};
const state: ListCol<TaskRow> = {
  key: 'state',
  label: '当前进度',
  width: '136px',
  by: (t) => t.stateText,
  render: (t) => h(C.Status, { text: t.stateText, tone: t.tone })
};
const when = (label: string, own: (end: Day, t: TaskRow) => Kids): ListCol<TaskRow> => ({
  key: 'end',
  label,
  width: '168px',
  by: (t) => t.doneOn || t.end,
  render: (t) => [
    h('div', { class: 'num' }, t.doneOn ? U.cn(t.doneOn) : t.end ? own(t.end, t) : '日期待定'),
    t.lateText && !t.doneOn
      ? h('div', { class: 't-warn cap' }, t.lateText)
      : t.leftText && !t.doneOn && t.phase !== '配合测试' && h('div', { class: 'cap' }, t.leftText)
  ]
});
// 哪天要：几处都要的写最早的那处。晚不晚、还差多少写在下面
const mustOf = (t: TaskRow) => (t.phase === '配合测试' ? null : full(t).must || null),
  gap = (t: TaskRow) => {
    const m = mustOf(t);
    return m && t.end ? U.day(m) - U.day(t.end) : 9999;
  };
// 先做最紧的：要的日子减去做完的日子，小的在前。首页和这一页说同一句
export const firstWork = (l: TaskRow[]) => {
  const x = l.filter((t) => !t.participant).slice().sort((a, b) => gap(a) - gap(b)),
    n = x.filter((t) => gap(t) < 0).length,
    most = n && -gap(x[0]);
  return x.length
    ? cbSay.sp(
      `进行中 ${x.length} 项${!n ? '' : x.length === 1 ? ` · 预计晚于截止日 ${most} 天` : n === 1 ? ` · 1 项预计晚于截止日 ${most} 天` : ` · ${n} 项预计晚于截止日，最多晚 ${most} 天`}`
    )
    : '';
};
// 标题下面那一行：先做哪一条，哪天完成，哪天要
export const firstNote = (l: TaskRow[]) => {
  const x = l.filter((t) => !t.participant).slice().sort((a, b) => gap(a) - gap(b)), t = x[0];
  return t ? cbSay.sp(`${x.length > 1 ? '优先处理：' : ''}${t.name}　${(t.dueText || t.leftText || t.stateText).replace('完成，', '完成　')}`) : '';
};
const due: ListCol<TaskRow> = {
  key: 'must',
  label: '最晚就绪日',
  width: 'clamp(168px, 17vw, 228px)',
  by: mustOf,
  render: (t) => {
    const m = mustOf(t), g = gap(t), end = t.end ? sp(`预计 ${U.cn(t.end)}完成`) : '';
    return [
      h('div', { class: 'num' }, m ? sp(`${cbSay.dueName(store.state.tasks[t.id])} ${U.cn(m)}`) : end || '日期待定'),
      m && g < 0
        ? h('div', { class: 't-bad cap' }, h('b', null, `晚于截止日 ${-g} 天`), `，${end}`)
        : h('div', { class: 'cap' }, [t.leftText, m ? end : ''].filter(Boolean).join('，'))
    ];
  }
};
// 同时在几个组的人要看清替哪个组做、每天投多少；只在一个组的默认不占地方，可以在“显示列”里打开
const forGroup = (off: boolean): ListCol<TaskRow> => ({ key: 'group', label: '负责组', width: '120px', off, by: (t) => t.group, render: (t) => t.group }),
  daily = (off: boolean): ListCol<TaskRow> => {
    const mine = (t: TaskRow) => { const task = store.state.tasks[t.id]; return t.participant ? null : task?.ratios?.[store.me().id] ?? t.ratio; };
    return { key: 'ratio', label: '每天投入', width: '96px', num: true, off, by: mine, render: (t) => (mine(t) === null ? '' : `${mine(t)}%`) };
  };
// 做到一半的露两个：提测和更新剩余；测试到了出结论的时候是通过和退回，没到只露更新剩余。还没开始的只露“开始”，点了就办。其余进 ···
export const keepOf = (l: Act[]) => (
  l.length < 2 || l[0].type === 'task.start' || (l[0].type === 'task.left' && l[1].type === 'test.pass') ? 1 : 2
);
// 忘了点、要记成别的日子的，在 ··· 里
export const backOf = (t: TaskRow | null) => ((t && t.more) || []).filter((a) => a.ok && a.type === 'task.start');
const both = (l: Act[]) => keepOf(l) > 1;
const acts = (first: Id | undefined, wide: boolean): ListCol<TaskRow> => ({
  key: 'act',
  label: '操作',
  act: true,
  width: wide ? '216px' : '144px',
  align: 'right',
  render: (t) => {
    const l = t.acts.filter((a) => a.ok);
    return h(C.Acts, { acts: l, more: backOf(t), keep: keepOf(l), pri: t.id === first, sm: true });
  }
});

function Mine({ at }: { at?: string | null }) {
  const M = q.mine(), [past, setPast] = U.useKeep<boolean | null>('past', null), [col] = U.useQuery('train');
  // 每列火车几条。只筛清单，不筛上面的负载：人是同一个人
  const open = [...M.now, ...M.doing, ...M.waiting, ...M.joined],
    colsOf = (t: TaskRow): Id[] => (t.serves.length ? [...new Set(t.serves.map((x) => x.trainId))] : ['none']),
    T = store.state.trains,
    count: Record<Id, number> = {};
  open.forEach((t) => colsOf(t).forEach((c) => { count[c] = (count[c] || 0) + 1; }));
  const tags = [
    ...Object.keys(T).filter((c) => count[c]).map((c) => ({ id: c, name: T[c].name, color: T[c].color, n: count[c] })),
    ...(count.none ? [{ id: null, name: '不随火车', n: count.none }] : [])
  ],
    // 点名要看的那一条不在上次筛的火车里：这一次先看全部，上次的筛选还在，离开再进来照旧
    held = U.lastOf('mine').train ?? '',
    aimed = at ? [...open, ...M.done].find((t) => t.id === at) : undefined,
    aside = !!aimed && !col && !!count[held] && !colsOf(aimed).includes(held),
    nameOf = (id: Id) => (id === 'none' ? '不随火车' : T[id].name),
    setCol = (train: string) => U.setQuery({ train, task: '' }),
    cur = count[col] ? col : '',
    keep = (l: TaskRow[]) => (cur ? l.filter((t) => colsOf(t).includes(cur)) : l);
  U.useFilters('mine', ['train'], { aim: aside });
  // 先做最紧的：要的日子减去做完的日子，小的在前
  const doing = keep(M.doing).slice().sort((a, b) => gap(a) - gap(b)),
    now = [...keep(M.now), ...doing],
    waiting = keep(M.waiting),
    joined = keep(M.joined),
    ended = keep(M.done),
    first = now[0] && now[0].id,
    wide = [...now, ...waiting].some((t) => both(t.acts.filter((a) => a.ok))),
    [head, ...rest] = M.line.split('；'),
    one = groupsOn(store.person(), store.today()).length < 2, plus = [forGroup(one), daily(one)];
  const say = !cur && !M.now.length && doing.length ? firstWork(doing)
    : cur ? cbSay.sp(
      `${nameOf(cur)}：${now.length ? `当前 ${now.length} 项` : '暂无当前任务'}${waiting.length ? `，后续 ${waiting.length} 项` : ''}`
    )
    : head;
  const tbl = (rows: TaskRow[], cols: ListCol<TaskRow>[], key: string) => h(U.List<TaskRow>, {
    view: `mine.${{ 当前任务: 'now', 后续任务: 'wait', 参与中: 'join', 近期完成: 'done' }[key]}`,
    file: key,
    rows, at,
    by: cur,
    cols: [cols[0], ...plus, ...cols.slice(1)],
    label: key,
    expand: (t) => h(C.TaskInfo, { id: t.id, acts: false })
  });
  // 手上没活的，最近做完的直接展开
  const days = M.load.slice(0, 10).map((b) => ({ pct: b.used, cap: b.cap, leave: !!b.leave })),
    none = !open.length,
    done = (past ?? none) || ended.some((t) => t.id === at);
  // 筛到一列时，忙的那一天别的列占多少
  const peak = M.load.slice(0, 10).reduce<Pick<LoadBar, 'used' | 'items'>>((m, b) => (b.used > m.used ? b : m), { used: 0, items: [] }),
    others = cur ? Math.round(peak.items.filter((x) => (x.trainId || 'none') !== cur).reduce((n, x) => n + x.ratio, 0)) : 0;
  return [
    h(C.Head, {
      crumb: '我的任务',
      say: none ? '暂无分配给我的任务' : say,
      sub: !none && [
        !cur && !M.now.length && doing.length > 0 && h('div', { class: 'mine-f' }, firstNote(doing)),
        days.some((d) => d.pct || d.leave) && h('span', { class: 'r mine-l' },
          h(C.Mini, { days }),
          h('span', { class: M.busy.tone === 'bad' ? 't-bad' : null },
            [cur && '全部火车合计', rest[0] || M.busy.text, others > 0 && `其他火车占 ${others}%`].filter(Boolean).join('，')
          ),
          h(C.Go, { to: ['person', M.personId] }, '查看每日安排')
        )
      ]
    }),
    at && !aimed && h(C.TaskAway, { id: at, mine: true }),
    aside && h(C.Note, {
      title: sp(`正在查看“${aimed!.fullName}”`),
      action: h(C.Btn, { sm: true, onClick: () => setCol(held) }, sp(`恢复筛选：${nameOf(held)}`))
    }, sp(`该任务不属于已筛选的${nameOf(held)}，暂时显示全部火车的任务`)),
    none && h('section', { class: 'panel' }, h(C.Empty, { title: '组长分配后会发送通知。', action: h(C.Btn, { href: U.href('demand') }, '查看需求') })),
    tags.length > 1 && h('div', { class: 'bar' }, h(C.TrainTags, { trains: tags, value: cur, onChange: setCol })),
    now.length > 0 && h('section', { class: 'panel', key: 'now' },
      h('div', { class: 'panel-h' }, h('h3', null, '当前任务')),
      tbl(now, [name, state, due, acts(first, wide)], '当前任务')
    ),
    waiting.length > 0 && h('section', { class: 'panel', key: 'wait' },
      h('div', { class: 'panel-h' }, h('h3', null, '后续任务')),
      tbl(
        waiting,
        [
          name,
          {
            key: 'why',
            label: '依赖项',
            width: '28%',
            text: (t) => t.waits.map((w) => w.text).join('；'),
            render: (t) => (
              t.waits.length ? t.waits.map((w) => h(C.Clip, { key: w.id, tag: 'div', class: 'wt', text: w.text }))
                : t.state === '等分配' ? '待组长分配'
                : '无前序任务，可按计划开始'
            )
          },
          when('预计日期', (end, t) => U.span(t.start ?? end, end)),
          acts(first, wide)
        ],
        '后续任务'
      )
    ),
    joined.length > 0 && h('section', { class: 'panel', key: 'join' },
      h('div', { class: 'panel-h' }, h('h3', null, '参与中'), h('span', { class: 'cap' }, '进度由负责人更新，参与人无需操作')),
      tbl(
        joined,
        [name, state, when('预计完成日', (end) => U.cn(end)), { key: 'own', label: '进度更新人', width: '180px', by: (t) => t.owner, render: (t) => t.owner }],
        '参与中'
      )
    ),
    ended.length > 0 && h('section', { class: 'panel', key: 'done' },
      h('button', { type: 'button', class: 'fold', 'aria-expanded': done, onClick: () => setPast(!done) },
        U.icon('right', 14),
        h('b', null, `近期完成 ${ended.length} 项`)
      ),
      done && tbl(ended, [name, state, when('完成日期', () => '')], '近期完成')
    ),
  ];
}
U.page('mine', { title: '我的任务', render: (p) => h(Mine, { at: p.task }) });

// ───── 执行类抽屉 ─────
// 影响只写要紧的：先是哪天做完，再是交付，再是谁超出了、谁不再超出。组的合计、忙闲的小变化不列
const impact = (pv: Preview) => {
  const im = pv.impact, g = U.impactGroups(im && { ...im, groups: [], people: im.people.filter((p) => p.over[0] || p.over[1]) });
  return [...g.filter((x) => x.title === '任务'), ...g.filter((x) => x.title !== '任务')];
};
const today = () => store.today();

form('task.start', { impact, body: (f) => f('on', { kind: 'date', label: '开始日期', max: today() }) });
// 一条任务挂了几张 AR 的，做完哪张勾哪张，不用等整条做完
type ArRow = { no: string; name: string; on: string | null };
const arPick = (f: Put, rows: ArRow[], done: string[] | undefined, set: (v: string[]) => void) => rows.length > 0 && f('arDone', {
  label: '已完成的 AR',
  note: '选填',
  render: (p) => h('div', { class: 'opts', id: p.id, role: 'group' },
    rows.map((a) => {
      const on = (done || []).includes(a.no);
      return h('label', { key: a.no, class: 'opt demand-o' },
        h('input', { type: 'checkbox', class: 'ck', checked: on, onChange: () => set(on ? done!.filter((i) => i !== a.no) : [...(done || []), a.no]) }),
        h('span', null, h('b', { class: 'code' }, a.no), ' ', a.name)
      );
    })
  )
});
// 三个数写在一行：到昨天还剩多少，今天做多少，今天以后还剩多少。只有最后一个要填
form('task.left', {
  impact,
  submit: '更新',
  reasons: ['实际工作量超出预估', '需求有调整', '被其他工作占用'],
  body: (f, v, { opts, set }) => {
    const ars = arPick(f, opts.ars, v.arDone, (arDone) => set({ arDone }));
    // 一次开着好几件时，读屏要听得出是哪一件的
    const s = opts.split, aria = `${q.task(v.taskId)!.fullName}，今日后剩余工作量`;
    if (!s)
      return [f('left', {
        kind: 'num',
        label: '今日后剩余工作量',
        'aria-label': aria,
        unit: '人天',
        step: 0.5,
        hint: opts.perDay ? sp(`每天投入 ${+opts.perDay.toFixed(2)} 人天。不含今日的工作量。`) : '不含今日的工作量。'
      }), ars];
    return [f('left', {
      label: '剩余工作量',
      render: (p) => h('div', { class: 'eq' },
        h('span', null, h('small', null, '截至昨日剩余'), h('b', { class: 'num' }, s.yesterday)),
        h('i', null, '−'),
        h('span', null, h('small', null, `今日按 ${s.ratio}% 投入`), h('b', { class: 'num' }, s.today)),
        h('i', null, '='),
        h('span', null,
          h('small', null, '今日后剩余'),
          h(C.Num, { id: p.id, 'aria-label': aria, value: p.value as number, onChange: p.onChange, unit: '人天', step: 0.5 })
        )
      ),
      hint: '如与实际不符，请修改“今日后剩余”。'
    }), ars];
  }
});
// 这个数只用来看估算准不准，不填不影响完成
const spent = (f: Put, hint: string) => f('actualPd', { kind: 'num', label: '实际工作量', note: '选填', unit: '人天', step: 0.5, hint });
form('task.finish', {
  impact,
  body: (f, v, { opts, set }) => [
    opts.ars.length > 0 && f('allDone', {
      label: '未标为完成的 AR',
      render: () => h('div', { class: 'col' },
        opts.ars.map((a) => h('div', { key: a.no }, h('span', { class: 'code' }, a.no), sp(a.name ? ` ${a.name}` : ''))),
        h(C.Check, { checked: !!v.allDone, label: '以上 AR 已全部完成', onChange: (allDone) => set({ allDone }) })
      )
    }),
    f('on', { kind: 'date', label: '完成日期', max: today() }),
    f('note', { label: '说明', note: '选填', placeholder: '需告知测试人员的信息' }),
    spent(f, opts.spentText)
  ]
});
form('task.actual', { submit: '保存', noImpact: true, body: (f) => f('actualPd', { kind: 'num', label: '实际工作量', unit: '人天', step: 0.5 }) });
form('test.pass', {
  impact,
  body: (f, v, { opts }) => [
    f('report', { label: '报告编号', note: '选填', hint: '用于查找测试报告。', placeholder: 'BG-305' }),
    f('on', { kind: 'date', label: '测试完成日期', max: today() }),
    spent(f, opts.spentText)
  ]
});
form('test.reject', {
  impact,
  wait: '填写退回原因并选择返修任务后，将在此显示影响。',
  body: (f, v, { opts, set }) => {
    const has = (id: Id) => (v.fixIds || []).includes(id);
    return [
      f('reason', { kind: 'area', label: '退回原因', placeholder: '请说明出现问题的条件和现象，供返修人员参考' }),
      f('fixIds', {
        label: '返修任务',
        note: opts.fixes.length > 1 ? '请选择存在问题的任务，可多选' : '',
        render: (p) => h('div', { class: 'opts', id: p.id, role: 'group' },
          opts.fixes.map((x) => h('label', { key: x.id, class: 'opt fixer' },
            h('input', {
              type: 'checkbox',
              class: 'ck',
              checked: has(x.id),
              onChange: () => set({ fixIds: has(x.id) ? v.fixIds.filter((i) => i !== x.id) : [...(v.fixIds || []), x.id] })
            }),
            h('span', null, h('b', null, x.owner), x.note && h('span', { class: 'cap' }, x.note)),
            h('span', { class: 'mut' }, x.name)
          ))
        )
      }),
      h('div', { class: 'two', key: 'two' },
        f('left', { kind: 'num', label: '返修后测试工作量', unit: '人天', step: 0.5 }),
        f('report', { label: '报告编号', note: '选填', placeholder: 'BG-305' })
      ),
    ];
  },
});
// 点了就没了的按钮：焦点交给后面还在的下一格，没有就交给保存。后面的格子也可能跟着没了（“原因”），所以等画完再找
const onward = (el: Element) => {
  const box = el.closest('dialog')!,
    next = [...box.querySelectorAll<HTMLElement>('.dw-b :is(input, select, textarea):not(:disabled)')].filter(
      (x) => el.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING
    );
  setTimeout(() => (next.find((x) => x.isConnected) ?? box.querySelector<HTMLElement>('.dw-f .btn.pri'))?.focus(), 30);
};
// 测过的要另排复测，估几人天就填在那一行
const again = (tests: { id: Id; owner: string; done: boolean }[], v: Record<Id, number> | undefined, set: (v: Record<Id, number>) => void) =>
  tests.filter((k) => k.done).map((k) => h('label', { key: k.id, class: 'r' },
    h('span', { class: 'mut' }, sp(`${k.owner || '测试'}复测`)),
    h('input', {
      class: 'in sm num',
      type: 'number',
      min: 0.5,
      step: 0.5,
      value: (v || {})[k.id] ?? 1,
      onInput: (e) => set({ ...v, [k.id]: +e.currentTarget.value })
    }),
    '人天'
  ));
// 一份代码几班共用，一班退回返修了：别的班逐个选
form('fix.choose', {
  impact,
  submit: '确定',
  wait: '选择后，将在此显示影响。',
  body: (f, v, { opts, set }) => f('items', {
    label: '共用这份代码的班次',
    render: (p) => h('div', { class: 'opts', id: p.id, role: 'group' },
      opts.others.map((o) => {
        const how = (v.items || []).find((i) => i.targetId === o.targetId)?.how;
        return h('div', { key: o.targetId, class: U.cx('opt also', !o.ok && 'off') },
          h('span', null, h('b', null, o.name), h('span', { class: 'cap' }, o.stateText)),
          o.ok && h(C.Seg<string>, {
            label: o.name,
            value: how || '',
            options: [{ v: '沿用', label: '沿用原代码' }, { v: '带修复', label: '带修复再测' }],
            onChange: (x) => set({ items: v.items.map((i) => (i.targetId === o.targetId ? { ...i, how: x as '沿用' | '带修复' } : i)) })
          }),
          how === '带修复' && again(o.tests, v.retest, (retest) => set({ retest }))
        );
      })
    )
  })
});
form('fix.confirm', {
  impact,
  reasons: ['须在本班次封版前修复', '暂停其他任务，优先返修'],
  liveOpts: true,
  // 自己排得下、只是连带让别人超出：按钮照实写是谁，不说成自己超出
  force: (v, { pv }) => {
    const o = (pv.impact && pv.impact.people || []).filter((p) => p.over && p.over[1] && !(p.over[0] >= p.over[1])).map((p) => p.name),
      me = q.task(v.taskId);
    return !o.length || o.some((n) => me && me.peopleText.includes(n)) ? null : sp(`按此安排（${o[0]}${o.length > 1 ? '等人' : ''}将超出上限）`);
  },
  body: (f, v, { opts, set, pv }) => {
    // 手上排满了：写哪天起排得下，点一下就按它填
    const on = (id: Id) => (v.alsoTargetIds || []).includes(id),
      fit = opts.fit || { ok: true },
      soon = fit.soon,
      tip = !fit.ok && !(soon && v.startOn >= soon.startOn && v.ratio <= soon.ratio),
      // 照推荐的办会不会晚一班，点以前就写出来
      risk = tip && soon ? act.preview('fix.confirm', { ...v, ...soon }).lateText!.replaceAll('按此安排，', '') : '',
      planned = q.task(v.taskId)!.serves.some((x) => x.shiftId),
      soonLate = !(tip && soon) ? '' : risk ? sp(`采用后会延期：${risk}`) : planned && '采用后不影响计划班次';
    return [
      pv.lateText && h(C.Note, { key: 'late', tone: 'warn' }, pv.lateText),
      h('div', { class: 'two', key: 'two' },
        f('startOn', { kind: 'date', label: '开始日期', min: today() }),
        f('left', { kind: 'num', label: '返修工作量', unit: '人天', step: 0.5 })
      ),
      opts.cands.length > 0 && f('people', {
        label: '返修人员',
        note: '默认由原执行人返修，可调整',
        render: (p) => h(C.TagPick, { id: p.id, bad: p.bad, value: v.people ?? [], placeholder: '添加人员', options: opts.cands.map((k) => ({ id: k.id, name: k.name, note: k.text })), onChange: (people: Id[]) => set({ people }) })
      }),
      'ratio' in v && f('ratio', { kind: 'pct', label: '每天投入' }),
      tip && h('div', { class: 'fit', key: 'fit' },
        h(C.Mark, { t: 'warn' }),
        h('span', { class: 'sp' }, [fit.text, soonLate].filter(Boolean).join('。')),
        soon && h(
          C.Btn,
          {
            sm: true,
            onClick: (e: MouseEvent) => {
              onward(e.currentTarget as Element);
              set({ ...soon });
            }
          },
          '采用此安排'
        )
      ),
      opts.others.length > 0 && f('alsoTargetIds', {
        label: '同时返修的交付目标',
        note: '以下目标共用该任务。不勾选时，仅返修已退回的目标',
        render: (p) => h('div', { class: 'opts', id: p.id, role: 'group' },
          opts.others.map((o) => h('div', { key: o.targetId, class: U.cx('opt also', !o.ok && 'off') },
            h('label', null,
              h('input', {
                type: 'checkbox',
                class: 'ck',
                checked: on(o.targetId),
                disabled: !o.ok,
                onChange: () => set({
                  alsoTargetIds: on(o.targetId) ? v.alsoTargetIds.filter((i) => i !== o.targetId) : [...(v.alsoTargetIds || []), o.targetId]
                })
              }),
              h('span', null, h('b', null, o.name), h('span', { class: 'cap' }, o.ok ? o.stateText : o.reason))
            ),
            on(o.targetId) && again(o.tests, v.retest, (retest) => set({ retest }))
          ))
        )
      }),
    ];
  },
});
