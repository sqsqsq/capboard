// 工作台：先看这个身份今天要办什么，再看手上的任务、接下来的日子、要留意的。数全从 q.home、q.mine 拿。
import { act, store } from '../ui/store.ts';
import { say } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { ANEW } from '../../plan/link.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Day, Id, Link } from '../../plan/types.ts';
import type { Params, Where } from '../ui/kit.tsx';
import { form } from './forms.ts';
import { Boss } from './home-boss.tsx';
import { backOf, firstNote, firstWork, keepOf } from './mine.tsx';
import { given, type BossView, type CoordItem, type HomeTodo, type TaskRow, type WishCard, type WishRow } from './types.ts';

const C = U.C, { h } = U;
const GO: Record<string, string> = {
  target: '查看交付目标',
  demand: '查看需求',
  shift: '查看班次',
  person: '查看明细',
  group: '查看该组',
  task: '查看任务',
  train: '查看火车'
};
const pageName = (p: { page: string; params?: Params }) => {
  const t = U.pages[p.page]?.title;
  return typeof t === 'function' ? t(p.params || {}) : t;
};
const goText = (to: Link | null) => (!to ? '查看详情' : 'kind' in to ? GO[to.kind] || '查看详情' : `查看${pageName(to) || '详情'}`);

// 接下来的日子：手上有任务的只看给哪几班；手上没活、也没有哪一列跟他有关的，只看最近做完还没发布的那几班；别人看自己管的、有关的那几列
interface Near { date: Day; name: string; what: string; to: Where; color: number | null }
function dates(work: TaskRow[], T: { ids: Id[]; base: Id[] }, done: TaskRow[]) {
  const today = store.today(),
    idle = !work.length && !T.base.length && !store.me().roles.some((r) => ['开发经理', '测试经理', '管理员'].includes(r)),
    mine = new Set((idle ? done : work).flatMap((t) => t.serves.flatMap((s) => [s.shiftId, s.next]))),
    ids = T.base.length ? T.base : T.ids,
    out: Near[] = [];
  q.timeline()
    .trains.filter((t) => ids.includes(t.id))
    .forEach((t) => t.shifts.filter((s) => !s.releasedOn && (mine.has(s.id) || (!mine.size && !idle))).forEach(
      (s) => ([[s.seal, '封版'], [s.release, '发布']] as const).forEach(
        ([date, what]) => date >= today && out.push({ date, color: t.color, name: s.name, what, to: ['shift', s.id] })
      )
    ));
  work
    .filter((t) => !t.participant && t.state === '进行中')
    .forEach(({ id, end, name }) => end && end >= today && out.push({ date: end, name, what: '预计完成', to: ['task', id], color: null }));
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(0, 7);
}

// 产品：自己提的哪天能用上。一条需求一块，一列一行，一行一个日子。行多的，已经发布的几行并成一行，日子写最后那天
const wishRows = (x: WishCard): (WishRow & { colors?: number[] })[] => {
  const out = x.rows.filter((r) => r.text === '已发布'), last = out[out.length - 1];
  return x.rows.length < 4 || out.length < 2
    ? x.rows
    : [
      { ...last, short: '', colors: [...new Set(out.map((r) => r.color))], content: '', text: x.full ? '已全部发布' : `${out.length} 项已发布` },
      ...x.rows.filter((r) => !out.includes(r))
    ];
};
const Wish = ({ x }: { x: WishCard }) => h('a', { class: 'wish', href: U.toHref('demand', x.id) },
  h('b', { class: 'cut' }, x.name),
  wishRows(x).map((r, i) => h('span', { key: i, class: 'wish-r' },
    h('span', { class: 'train' },
      (r.colors || (r.trainId ? [r.color] : [])).map((c) => h('i', { key: c, class: 'sw', 'data-t': c })),
      h('span', { class: 'cut' }, r.short)
    ),
    h('span', { class: U.cx('num', !r.date && 'mut') },
      r.dayText.replace(/^最早\s*/, '') !== r.dayText && h('small', null, '最早'),
      r.dayText.replace(/^最早\s*/, '')
    ),
    h('span', { class: ({ bad: 't-bad', warn: 't-warn' } as Record<string, string>)[r.tone] }, r.content && `${r.content}：`, r.text)
  ))
);

// boss：管着火车的人，上面是 Boss，这里只接着摆他别的身份要办的；火车的事、日子、入口上面都有了
function Home({ boss }: { boss: BossView | null }) {
  // 要协调的那几条，和版本页、排期页同一份数据、同一个长相
  const [open, setOpen] = U.useKeep('coord', ''),
    coord: Record<string, CoordItem> = Object.fromEntries(
      q.coord({ mine: true }).rows.flatMap((r) => [[r.id, r], [`coord:${r.taskId}`, r]])
    );
  const H = boss ? q.home(undefined, 'rest') : q.home(),
    M = q.mine(),
    asked = new Set(H.todo.map((t) => t.id)),
    work = [...M.now, ...M.doing, ...M.waiting, ...M.joined];
  const hand = work.filter((t) => !asked.has('task:' + t.id)),
    live = hand.filter((t) => t.participant || t.state === '进行中'),
    later = hand.filter((t) => !live.includes(t)),
    some = [...live, ...later.filter((t) => !live.length || H.notes[t.id])].slice(0, 5), // 可以提前开始的也摆出来
    T = U.useTrains('home'),
    near = dates(work, T, M.done),
    watch = H.watch,
    crew = H.doing.filter((t) => t.code === 'crew'), // 排进全量测试的，和任务摆在一起
    today = store.today();
  // 在做的都摆出来（最多五条），没摆的在右上角写清在干什么：摆的加写的，正好是手上全部
  const off = hand.filter((t) => !some.includes(t)),
    num = (f: (t: TaskRow) => unknown) => off.filter(f).length,
    rest = [
      [num((t) => live.includes(t)), '进行中'],
      [num((t) => !live.includes(t) && t.waits.length), '等待前序任务'],
      [num((t) => !live.includes(t) && !t.waits.length), '待开始']
    ]
      .filter((x) => x[0])
      .map(([n, w]) => `${n} 项${w}`)
      .join('，');
  // 自己提的先摆六条没交完的，今天刚提的一定摆出来
  const roles = store.me().roles,
    wants = roles.includes('产品') ? q.wishes() : [],
    most = 6 + wants.filter((x) => x.full).length,
    wish = wants.filter((x, i) => i < most || x.on === store.today()),
    dot = say.dot;
  // 一屏一个主按钮：点开了“查看协调方案”的，主按钮在那一条里；都没点开，是最上面那一条
  const spread = [...H.todo, ...watch].some((t) => t.id === open && coord[t.id]), pri = (i: number) => i === 0 && !spread && !boss;
  // 什么都没有的时候：标题说了没有要办的，卡片说以后会在哪里看到
  const blank = H.empty && !(H.empty.to && 'page' in H.empty.to && H.empty.to.page === 'demand') ? H.empty.text.split('。')[0]
    : roles.some((r) => ['开发', '测试', 'SE'].includes(r)) ? '分配给我的任务将在此显示'
    : '待处理事项将在此显示';
  // 没有待办、手上有活：标题写几项、晚不晚，下一行写先做哪一条
  const top = !H.todo.length && live.length && !live[0].participant ? firstWork(live) : '';
  const why = (t: TaskRow) => (
    t.participant ? [`进度由${t.owner}更新`, t.datesText, t.lateText].filter(Boolean).join('，')
      : t.waits.length ? t.waits[0].text
      : [[t.leftText, t.overdue ? t.lateText : say.endText(store.state.tasks[t.id])].filter(Boolean).join('，'), H.notes[t.id]].filter(Boolean).join('。')
  );
  const end = (t: HomeTodo) => (/^(任务|需求)：/.test(t.why) ? t.why : dot(t.why)); // 只列名字的，后面不加句号
  const can = (t: TaskRow) => (t.participant ? [] : t.acts.filter((a) => a.ok));
  const row = (t: TaskRow, i: number) => h(C.Todo, {
    key: t.id,
    first: !H.todo.length && i === 0,
    tone: t.late && t.state === '进行中' ? 'warn' : U.markOf(t.stateText, t.tone),
    title: h(C.Name, { to: ['task', t.id] }, t.fullName),
    why: dot(say.sp(why(t))),
    actions: can(t).length
      ? h(C.Acts, { acts: can(t), more: backOf(t), dots: true, keep: can(t).some((a) => a.type === 'test.pass') ? 3 : keepOf(can(t)), pri: !H.todo.length && pri(i) })
      : h('span', { class: 'mut nw' }, t.participant ? '参与中' : t.stateText)
  });
  const count = H.todo.reduce((n, t) => n + 1 + (t.more || 0), 0);
  if (boss && !H.todo.length && !some.length && !crew.length && !watch.length && !wants.length) return h(Boss, { b: boss });
  return [
    boss
      ? [
        h(Boss, { b: boss, more: count }),
        h('h2', { class: 'bs-more', id: 'others', tabIndex: -1 },
          say.sp(
            count ? `${roles.filter((r) => r !== '开发经理').join('、') || '其他'}待办 ${count} 项${H.due ? `，最早 ${say.date(H.due)}截止` : ''}` : '其他事项'
          )
        )
      ]
      : h(C.Head, {
        crumb: '工作台',
        actions: roles.includes('产品') && act.can('demand.create', {}).ok && h(C.Act, { type: 'demand.create', payload: {} }, '提需求'),
        say: top ? [top, watch.length > 0 && ` · 需关注 ${watch.length} 项`] : H.line,
        sub: top && firstNote(live)
      }),
    h('div', { class: U.cx('home-g', wants.length > 0 ? 'wide-r' : boss && 'solo') },
      h('div', { class: 'home-l' },
        H.todo.length > 0 && h('section', { class: 'panel', 'aria-label': '今日待办' },
          H.todo.map((t, i) => (
            coord[t.id]
              ? h(C.CoordRow, {
                key: t.id,
                first: i === 0,
                quiet: spread && t.id !== open,
                lg: true,
                r: coord[t.id],
                more: t.more > 0 && h(C.Go, { href: U.hrefOf(t.moreTo) }, t.moreText),
                open: open === t.id,
                onToggle: () => setOpen(open === t.id ? '' : t.id)
              })
              : h(C.Todo, {
                key: t.id,
                first: i === 0,
                tone: t.tone,
                title: t.isNew ? [t.title, ' ', h(C.Tag, { tone: 'line' }, '今日新增')] : t.title,
                why: t.more > 0 ? [end(t), h(C.Go, { href: U.hrefOf(t.moreTo) }, t.moreText)] : h(C.Clip, { text: end(t) }),
                actions: t.code === 'ask' && t.act && t.act.ok !== false ? (
                  t.act.type === 'work.reply'
                    ? h(
                      C.Btn,
                      {
                        href: U.href('team', {
                          group: store.state.tasks[given(t.act).taskIds![0]].groupId,
                          reply: given(t.act).taskIds![0]
                        }),
                        pri: pri(i)
                      },
                      t.act.label
                    )
                    : h(C.Acts, { acts: t.acts, pri: pri(i) })
                ) // 没定人的改答的日子；定了人的日子是排出来的，要早就调人，早不了就回一句
                  : t.code === 'reply' && t.act && t.act.ok !== false ? h(C.Reply, { taskIds: given(t.act).taskIds!, pri: pri(i) })
                  : t.act ? h(C.Acts, {
                    acts: (t.acts || [t.act]).map((a, k) => ({ ...a, primary: !k })),
                    more: t.act.type === 'task.start' ? backOf(q.task(given(t.act).taskId!)) : [],
                    dots: true,
                    keep: 9,
                    pri: pri(i)
                  })
                  : h(C.Btn, { to: t.to, pri: pri(i) }, goText(t.to))
              })
          ))
        ),
        some.length + crew.length > 0 && h('section', { class: 'panel', 'aria-label': '我的任务' },
          h('div', { class: 'panel-h' },
            h('h3', null, '我的任务'),
            h('span', { class: 'sp' }),
            h(C.Go, { href: U.href('mine', ANEW) }, rest ? `另有 ${rest}` : '查看我的任务')
          ),
          some.map(row),
          crew.map((t) => h(C.Todo, { key: t.id, tone: t.tone, title: t.title, why: h(C.Clip, { text: end(t) }), actions: h(C.Go, { href: U.hrefOf(t.to) }, goText(t.to)) }))
        ),
        watch.length > 0 && h('section', { class: 'panel', 'aria-label': '需关注' },
          h('div', { class: 'panel-h' }, h('h3', null, '需关注')),
          watch.map((w) => (
            coord[w.id]
              ? h(C.CoordRow, {
                key: w.id,
                lg: true,
                r: coord[w.id],
                more: w.more > 0 && h(C.Go, { href: U.hrefOf(w.moreTo) }, w.moreText),
                open: open === w.id,
                onToggle: () => setOpen(open === w.id ? '' : w.id)
              })
              : h(C.Todo, {
                key: w.id,
                tone: w.tone,
                title: w.title,
                why: w.more > 0
                  ? [end(w), w.moreTo ? h(C.Go, { href: U.hrefOf(w.moreTo) }, w.moreText) : h('span', { class: 'cap more-n' }, w.moreText)]
                  : h(C.Clip, { text: end(w) }),
                actions: [
                  w.act && (w.act.type === 'work.ask' ? h(C.Ask, { act: w.act }) : h(C.Act, { act: w.act })),
                  h(C.Go, { href: U.hrefOf(w.to) }, goText(w.to))
                ]
              })
          ))
        ),
        !H.todo.length
          && !some.length
          && !crew.length
          && !watch.length
          && !boss
          && h('section', { class: 'panel' },
            h(
              C.Empty,
              {
                title: blank,
                action: M.done.length
                  ? h(C.Btn, { href: U.href('mine', ANEW) }, '查看我的任务')
                  : H.empty && H.empty.to && h(C.Btn, { to: H.empty.to }, goText(H.empty.to))
              },
              /在此显示$/.test(blank) && '有新事项时，右上角也会显示通知。'
            )
          )
      ),
      h('div', { class: 'home-r' },
        wants.length > 0 && h('section', { class: 'panel wishes', 'aria-label': '我提出的需求，预计发布日期' },
          h('div', { class: 'panel-h' },
            h('h3', null, '我提出的需求 · 预计发布日期'),
            h('span', { class: 'sp' }),
            wants.length > wish.length && h(C.Go, { href: U.href('demand', { mine: '1' }) }, `查看全部 ${wants.length} 条`)
          ),
          wish.map((x) => h(Wish, { key: x.id, x }))
        ),
        near.length > 0
          && !wants.length
          && !boss
          && h('section', { class: 'panel', 'aria-label': '近期关键节点' },
            h('div', { class: 'panel-h' }, h('h3', null, '近期关键节点')),
            h('ol', { class: 'keyd' },
              near.map((k) => h('li', { key: k.date + k.name + k.what, class: k.date === today ? 'now' : null },
                h('span', { class: 'num' }, k.date === today ? '今日' : U.cn(k.date)),
                k.color ? h('i', { class: 'sw', 'data-t': k.color }) : h('i', { class: 'me-d' }),
                h(C.Name, { to: k.to }, h(C.Clip, { text: k.name })),
                h('span', { class: 'mut' }, k.what)
              ))
            )
          ),
        H.links
          && H.links.length > 0
          && !boss
          && h('nav', { class: 'panel', 'aria-label': '常用入口' },
            h('div', { class: 'panel-h' }, h('h3', null, '常用入口')),
            H.links.map((l) => h('a', { key: l.label, class: 'link-r', href: U.hrefOf(l.to) },
              h('span', null, h('b', null, l.label), h('span', { class: 'cap' }, l.note)),
              U.icon('right', 14)
            ))
          )
      )
    ),
  ];
}
// 请负责组提前：日期和说明都带好了，核对后就能发。改了日期，说明里的日期当场跟着换；日期先清掉再填的，换说明里那一个
const reday = (text: string, was: Day | null, d: Day | null) => (
  !d ? text : was ? text.split(say.date(was)).join(say.date(d)) : text.replace(/\d+ 月 \d+ 日/, say.date(d))
);
form('work.ask', {
  noImpact: true,
  told: '发送后通知',
  submit: '发送请求',
  body: (f, v, { opts, set, payload }) => [
    (opts.needs || []).length > 0 && h(C.CoordTable, {
      key: 'cot',
      taskId: payload.taskId || (payload.taskIds || [])[0],
      rows: opts.needs,
      note: false
    }),
    f('wantBy', {
      kind: 'date',
      label: say.wish(store.state.tasks[payload.taskId || payload.taskIds[0]]),
      min: store.today(),
      onChange: (d) => set({ wantBy: d, text: reday(v.text || '', v.wantBy, d) })
    }),
    f('text', { label: '补充说明', hint: opts.helper ? say.sp(`按当前人力估算，${opts.helper.text}。`) : null })
  ]
});
U.page('home', { title: '工作台', render: () => h(Home, { boss: q.boss() }) });
