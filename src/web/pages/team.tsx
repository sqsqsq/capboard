// 团队：一个组谁忙谁闲、什么还没定人；经理看各组；测试安排在 team-tests.js，一个人在 team-person.js。
import { act, store } from '../ui/store.ts';
import { calc, isOpen } from '../../plan/calc.ts';
import { ledBy } from '../../plan/crew.ts';
import { now } from '../../plan/ctx.ts';
import { say, sayer, sp } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Day, Id } from '../../plan/types.ts';
import type { LoadPart } from '../ui/charts.tsx';
import type { Kids, Params } from '../ui/kit.tsx';
import type { ActProps, Col, SegOption } from '../ui/parts.tsx';
import type { GroupCard, PersonCard, TaskRow, TeamsView } from './types.ts';
import { Ended, leaveActs, otherActs } from './team-people.tsx';
import { Lend } from './team-lend.tsx';
import './past-forms.tsx';
import { Hands } from './team-hand.tsx';
import { Tests } from './team-tests.tsx';
import { holdsOf, useReplies } from './team-reply.tsx';

const C = U.C, { h, icon } = U;
const DAYS = 10;

// 一次看两周，能往前、往后翻。from 空着就是从今日起
export const useSpan = () => {
  const [from, setFrom] = U.useQuery('from', ''), { cal } = calc(store.state), today = cal.from(store.today());
  const { range } = store.state.calendar, kept = Object.keys(now().past || {}).sort()[0] || today; // 冻结从哪天开始有
  const at = !from || !cal.isWork(from) || from < kept || from > range.to ? today : from, end = cal.add(at, DAYS - 1);
  const go = (n: number) => {
    const to = cal.add(at, n * DAYS), day = to < kept ? kept : to;
    setFrom(day === today ? '' : day);
  };
  return {
    past: at < today,
    from: at === today ? undefined : at,
    title: at === today ? '近两周' : say.range(at, end),
    note: at < today && '今日以前为当天的记录，不随后来的调整变化',
    pick: h('span', { class: 'team-span' },
      at !== today && h(C.Btn, { sm: true, onClick: () => setFrom('') }, '回到今日'),
      h(C.IconBtn, { icon: 'left', sm: true, label: '前两周', disabled: at <= kept, onClick: () => go(-1) }),
      h(C.IconBtn, { icon: 'right', sm: true, label: '后两周', disabled: end >= range.to, onClick: () => go(1) })
    )
  };
};

// ───── 这一组页面共用的 ─────
export const myLevel = () => store.me().level;
/** 带人的：3 级以上，或者哪个组的正副组长（不看等级） */
export const runs = () => myLevel() >= 3 || ledBy(store.state, store.me().id).length > 0;
// 结论里出事的那半句标红，后面照常
export const toneSay = (line: string, tone?: string | null | false) => {
  const [, a, b] = /^([^，；]*)([\s\S]*)$/.exec(line || '')!;
  return tone === 'bad' ? [h('span', { class: 't-bad' }, a), b] : line;
};
// 别的组带的人办不了的，说清楚找谁，不摆一排灰按钮
export const askWho = (lead: string, what = '分配人员、换人') =>
  !runs() && h('span', { class: 'cap r team-ask' },
    icon('lock', 12),
    sp(`${what}请联系${lead || '组长'}`),
    h('a', { class: 'go', href: U.href('settings', { tab: 'roles', see: 'levels' }) }, '权限等级说明')
  );
// 按人数算的组不排到个人，只定用几个人
export const byCount = (gid?: Id | null) => store.state.groups[gid ?? '']?.mode === '人数';
// 分了人、还没做完的一堆，不等于都在做
export const placedWord = (gid?: Id | null) => (gid && byCount(gid) ? '已安排' : '已分配');
// 组里谁都排不开：给一条回话的路，不逼着硬排。list 是候选的人
export const cantPick = (t: { id: Id }, list: readonly { ok: boolean; clear?: number }[], ratio = 0) =>
  // 有人排得开，但都要动别的组留着用的：先商量，不当作人力不足
  list.some((p) => p.ok) && list.every((p) => !p.ok || (p.clear ?? ratio) < ratio) ? h('p', { class: 'team-hint', key: 'cant' }, '组内没有不影响其他组的人选，需要协调。可调低投入、更改日期，或与相关组长商定后安排')
  : list.length > 0
  && list.every((p) => !p.ok)
  && act.can('work.reply', { taskIds: [t.id] }).ok
  && h('p', { class: 'team-hint', key: 'cant' },
    '组内暂无可用产能，可反馈人力不足',
    h(
      C.Btn,
      {
        sm: true,
        onClick: () => {
          U.close();
          U.open('work.reply', { taskIds: [t.id], say: true });
        }
      },
      '反馈人力不足'
    )
  );
// 开始日空着：框里写清会从哪天开始，不写“选日子”
export const startHint = (t: { id: Id }, start?: Day | null) => {
  const s = store.state, front = s.tasks[t.id].after.some((i) => s.tasks[i] && isOpen(s.tasks[i])), day = start && say.date(start);
  return { style: { '--ph': JSON.stringify(sp(front ? `前序完成后${day ? `，${day}` : ''}` : day ? `最早 ${day}` : '选择日期')) }, class: 'team-ph' };
};
// 等定人里能一次办的：填好按钮。前面还没估、日子算不出来的不算在内，要定就单条分。core 按空闲把人和日子都挑好，打开以后还能逐条改
export const assignAll = (all: TaskRow[], props: Omit<ActProps, 'act' | 'type' | 'payload'>) => {
  const list = all.filter((t) =>
    t.state === '等分配'
    && !t.noDate
    && t.hand.code !== '等接单'
    && !(t.asks || []).some((a) => !a.done)
    && act.can('task.assign', { taskId: t.id }).ok
  );
  return list.length > 0 && (
    list.length === 1
      ? h(C.Act, { type: 'task.assign', payload: { taskId: list[0].id }, ...props }, byCount(list[0].groupId) ? '安排人数' : '分配人员')
      : h(C.Act, { type: 'task.assignMany', payload: { taskIds: list.map((t) => t.id) }, ...props },
        list.every((t) => byCount(t.groupId)) ? `批量安排人数（${list.length} 项）` : `按建议分配（${list.length} 项）`
      )
  );
};

// 负载图里每一笔右边那个按钮：任务换人，全量测试改安排，需求外的去掉
const swapKind = (id: Id) => {
  const t = store.state.tasks[id];
  return t && t.phase !== '配合测试' && t.people.length;
};
export const itemAct = (personId: Id | null, id: Id) => {
  if (!runs()) return null;
  const s = store.state;
  if (s.tasks[id])
    return swapKind(id)
      ? h(C.Act, { type: 'task.swap', payload: { taskId: id, fromId: personId }, sm: true }, '换人')
      : h('span', { class: 'cap' }, '随开发任务调整');
  if (s.shifts[id]) return h(C.Act, { type: 'full.set', payload: { shiftId: id }, sm: true }, '调整安排');
  return s.others[id] ? h(C.Acts, { acts: otherActs(id), sm: true }) : null;
};
const RANK: Record<string, number> = { bad: 0, warn: 1, ok: 2, idle: 3 };
// 一个组的人（各组的人合起来看时写明是哪个组），或者只有一个人
type Seat = PersonCard & { group?: string };
/* 临时来支援的、快要加入的，名字下面写到哪天 */
interface Seats { days?: Day[]; groups?: undefined; people?: Seat[]; tasks?: TaskRow[] }
// past：看的是以前那几天，只看不改
interface PanelOpts { foot?: (p: Seat) => Kids; solo?: boolean; past?: boolean }
export const loadPanel = (d: Seats | (Seat & Seats), { foot, solo, past }: PanelOpts = {}) => {
  const src = d.people || [d as Seat], x = U.as.load(d, { tasks: d.tasks || src.flatMap((p) => q.person(p.id, { days: 1 })!.tasks) });
  x.people.forEach((p, i) => {
    if (!past) p.tasks.forEach((t) => { t.action = itemAct(p.id, t.id); });
    if (!solo) p.to = ['person', p.id];
    p.foot = foot && foot(src[i]);
    const tag = (src[i] as { tag?: string }).tag;
    if (!solo && (src[i].group || tag)) p.sub = [src[i].group, tag].filter(Boolean).join('，');
  });
  return x;
};
// 一个组一行：几十笔按火车合起来才看得清，每一笔也折成占组里几成
export const groupCards = (teams: { groups: GroupCard[] }, tasks?: TaskRow[]) => {
  const x = U.as.load(teams, { tasks }), train = Object.fromEntries(Object.values(store.state.trains).map((t) => [t.color, t.name]));
  x.people.forEach((p, i) => {
    const cap = Math.max(...teams.groups[i].bars.map((b) => b.cap)) || 100;
    p.to = ['group', p.id];
    p.tasks.forEach((t) => { t.pct = Math.round((t.pct * 100) / cap); });
    p.days.forEach((d) => {
      const by: Record<number, LoadPart> = {};
      d.parts.forEach((q) => {
        const c = q.color || 0;
        (by[c] = by[c] || { name: train[c] || '不随火车', color: c, pct: 0 }).pct += q.pct;
      });
      d.parts = Object.values(by).sort((a, b) => a.color - b.color).map((q) => ({ ...q, pct: Math.round(q.pct) }));
    });
  });
  return x;
};
export const leaveText = (p: Pick<PersonCard, 'leaves'>) =>
  p.leaves.length > 0 && h('span', { class: 'cap r' }, icon('cal', 12), p.leaves.map((l) => l.text).join('，'));

// 近几天手上做完、后面没有安排的人。每组一行，点名字看这个人的安排
export const Free = ({ groups }: { groups: Pick<GroupCard, 'id' | 'name' | 'freeSoon'>[] }) => {
  const some = groups.filter((x) => x.freeSoon?.length);
  return some.length > 0 && h('section', { class: 'panel team-free' },
    some.map((x) => h('p', { key: x.id },
      h('span', { class: 'mut' }, `${groups.length > 1 ? x.name : '即将空出'}`),
      x.freeSoon!.map((p) => h('span', { key: p.personId, class: 'r' },
        h(C.Name, { to: ['person', p.personId], class: 'ver-plain' }, p.name),
        h('span', { class: 'cap num' }, sp(`${say.date(p.on)}起`))
      ))
    ))
  );
};

// 退回等确认的、到日子还没做完的，一条一行
const Wait = ({ t }: { t: TaskRow }) => h('div', { class: 'team-w' },
  h(C.Mark, { t: 'warn' }),
  h('div', { class: 'team-w-n' },
    h(C.Name, { to: ['task', t.id] }, sp(t.fullName)),
    h(C.Clip, { n: 1, tag: 'div', class: 'cap', text: t.servesText })
  ),
  h('div', { class: 'team-w-s' },
    [
      h('div', null, t.overdue ? t.lateText : sp(`待${t.owner}确认返修安排`)),
      // 起止日期右边那一格已经写了
      t.lastReason && h(C.Clip, { n: 1, tag: 'div', class: 'cap', text: t.lastReason })
    ]
  ),
  h('div', { class: 'team-w-d num' }, t.datesText),
  t.acts.length ? h(C.Act, { act: t.acts[0], sm: true }) : h('span', null)
);

export const Waits = ({ list, keep = 3 }: { list: TaskRow[]; keep?: number }) => {
  const [all, setAll] = U.useKeep('waits', false), some = all ? list : list.slice(0, keep);
  return h('section', { class: 'panel team-ws' },
    some.map((t) => h(Wait, { key: t.id, t })),
    list.length > keep && h('button', { type: 'button', class: 'team-more', 'aria-expanded': all, onClick: () => setAll(!all) },
      all ? '收起' : `展开其余 ${list.length - keep} 项`,
      icon('down', 12)
    )
  );
};

// 组里正在做的，一行一条；要改比例、拆开、换人都在“调整”里
interface TasksProps<T> { rows: T[]; view?: string; who?: boolean; shift?: (t: T) => Kids; gid?: Id | null }
export const Tasks = <T extends TaskRow,>({ rows, view = 'team.tasks', who = true, shift, gid }: TasksProps<T>) => h(
  'section',
  { class: 'panel' },
  h(U.List<T>, {
    view, rows,
    file: '任务',
    label: '任务',
    expand: C.TaskInfo ? (t) => h(C.TaskInfo, { id: t.id, acts: !runs() || t.acts.some((a) => a.ok) }) : undefined,
    empty: h(C.Empty, { title: `暂无${placedWord(gid)}的任务` }, `${gid && byCount(gid) ? '安排人数' : '分配人员'}后，任务将在此显示。`),
    cols: [
      shift && { key: 'v', label: '班次', width: '150px', render: shift },
      {
        key: 'n',
        label: '任务',
        must: true,
        by: (t) => t.fullName,
        render: (t) => [
          h(C.Name, { to: ['task', t.id] }, sp(t.fullName)),
          (!shift || t.shared) && h('div', { class: 'cap r team-sv' },
            h(C.Clip, { n: 1, text: t.servesText }),
            t.shared && h(C.Tag, { tip: '多个目标共用，工作量只计一次' }, '共用')
          )
        ]
      },
      who && {
        key: 'w',
        label: '负责人',
        width: '150px',
        by: (t) => t.peopleText,
        render: (t) => [
          h('div', null, t.people.length > 1 ? t.people.map((p) => p.name).join('、') : t.peopleText),
          h('div', { class: 'cap' }, t.ratioText),
          t.gapText && h('div', { class: 'cap t-warn' }, t.gapText)
        ]
      },
      { key: 'left', label: '剩余人天', width: '96px', num: true, off: true, by: (t) => t.left, render: (t) => Math.round(t.left * 10) / 10 },
      { key: 'to', label: '交付目标', width: '200px', off: true, by: (t) => t.servesText, render: (t) => h(C.Clip, { n: 2, text: t.servesText }) },
      { key: 's', label: '当前进度', width: '130px', by: (t) => t.stateText, render: (t) => h(C.Status, { text: t.stateText, tone: t.tone }) },
      {
        key: 'd',
        label: '起止日期',
        width: '192px',
        num: true,
        by: (t) => t.end,
        text: (t) => [t.datesText, t.lateText || t.leftText].filter(Boolean).join('，'),
        render: (t) => [
          h('div', { style: { whiteSpace: 'nowrap' } }, t.datesText),
          t.lateText
            ? h('div', { class: 'cap t-bad' }, t.lateText)
            : h('div', { class: 'cap' }, [who ? null : t.ratioText, t.leftText].filter(Boolean).join('，'))
        ]
      },
      runs() && {
        key: 'a',
        label: '调整',
        act: true,
        width: '84px',
        align: 'right',
        render: (t) => (t.more.length ? h(C.More, { acts: t.more, sm: true, label: '调整' }) : null)
      },
    ],
  })
);

// ───── 顶上那一行：看哪个组、哪种看法 ─────
// 组长只看自己的组：带一个组的不摆页签，带几个的页签只列自己的，别的组都在面包屑后面的下拉里。不带组的人照旧全列
const led = (groups: GroupCard[]) => groups.filter((x) => x.mine),
  jump = (v: string) => {
    U.receipt(null);
    go(v);
  };
const every = (groups: GroupCard[]): SegOption<string>[] => [
  { v: 'all', label: '全部组' },
  ...groups.map((x) => ({ v: x.id, label: x.name, n: (x.mine && q.replies({ groupId: x.id })!.piles[0].n) || null })),
  { v: 'tests', label: '测试安排' }
];
export const Bar = ({ groups, cur, children }: { groups: GroupCard[]; cur: string; children?: Kids }) => {
  const my = led(groups), tabs = my.length > 1 ? every(my).slice(1, -1) : my.length ? [] : every(groups);
  return (tabs.length > 0 || children) && h('div', { class: 'bar team-bar' },
    tabs.length > 0 && h(U.GroupPick, { one: true, value: [cur], onChange: ([v]) => jump(v), options: tabs.map((x) => ({ v: x.v, label: String(x.label), n: x.n as number | null })) }),
    h('span', { class: 'sp' }),
    children
  );
};
export const crumb = (groups: GroupCard[], cur: string, name: string) => {
  const my = led(groups);
  if (!my.length) return cur === 'all' ? '团队' : `团队 · ${name}`;
  const mine = my.map((x) => x.id),
    rest = every(groups)
      .filter((x) => x.v !== cur && (my.length < 2 || !mine.includes(x.v)))
      .sort((a, b) => +mine.includes(b.v) - +mine.includes(a.v));
  return [
    h('button', { type: 'button', onClick: () => U.back('team') }, icon('left', 14), '团队'),
    h('span', { 'aria-hidden': 'true' }, '·'),
    h('span', { class: 'obj' }, name),
    h('span', { class: 'team-else' },
      h(C.Pop, {
        left: true,
        width: '168px',
        button: (p) => h('button', { type: 'button', ...p }, '切换组', icon('down', 12)),
        children: (shut) => rest.map((x) => h(
          'button',
          {
            type: 'button',
            key: x.v,
            class: 'mi one',
            onClick: () => {
              shut();
              jump(x.v);
            }
          },
          x.label,
          mine.includes(x.v) && h('span', { class: 'cap' }, '我的组')
        ))
      })
    )
  ];
};
const go = (v: string) => {
  history.replaceState(history.state, '', v === 'tests' ? U.href('team', { view: 'tests' }) : U.href('team', { group: v }));
  U.refresh();
};

// 同一天先估着的几笔并成一段斜纹，不摞到线上面去
const hold = (parts: LoadPart[], k: LoadPart) => {
  const e = parts.find((p) => p.est);
  return e ? parts.map((p) => (p === e ? { ...e, pct: e.pct + k.pct, name: `${e.name}、${k.name}` } : p)) : [...parts, k];
};

// ───── 一个组 ─────
const SHOW: Record<string, (p: PersonCard) => boolean> = {
  all: () => true,
  over: (p) => p.tone === 'bad',
  free: (p) => p.tone === 'ok' || p.tone === 'idle'
};
// 这三件常办，直接摆在外面，不收进“更多”
const ENTRY = ['leave.add', 'loan.add', 'other.add'];
function Group({ id, teams }: { id: Id; teams: TeamsView }) {
  const span = useSpan(),
    d = q.group(id, { days: DAYS, from: span.from }),
    rp = useReplies(id),
    [show, setShow] = U.useQuery('show', 'all');
  if (!d) return h(C.Empty, { title: '未找到该组', action: h(C.Btn, { href: U.href('team', { group: 'all' }) }, '查看全部组') });
  const byName = d.mode === '名单',
    wait = [...d.todo.fixes, ...d.todo.overdue],
    idle = !rp.wait.length && !rp.staff.length && !rp.early.length,
    // 要转给别的组的往往是一批：去任务清单，已按本组筛好，挑完再办
    goHand = d.canHand && (() => U.go('demand/tasks', { group: id, pick: 'hand', trains: 'all' })),
    over = d.people.filter(SHOW.over),
    free = d.people.filter(SHOW.free);
  const people = d.people.filter(SHOW[show] || SHOW.all), away = d.people.filter((p) => p.leaves.length);
  const more = [
    ...d.acts.filter((a) => !['task.assignMany', ...ENTRY].includes(a.type)),
    d.add,
    { ...d.lend, label: '临时调整投入' },
    ...goHand ? [{ type: 'hand.add', payload: {}, label: '转交其他组', go: goHand }] : [],
    ...(
      act.can('other.add', { groupId: id, kind: '预留' }).ok
        ? [{ type: 'other.add', payload: { groupId: id, kind: '预留' }, label: '登记机动人力' }]
        : []
    )
  ];
  const whole = groupCards({ ...teams, groups: teams.groups.filter((x) => x.id === id) }, d.tasks),
    load = byName ? loadPanel({ ...d, people }, { foot: leaveText, past: span.past }) : whole;
  // 接了还没定人的先画斜纹
  for (const k of holdsOf(rp.staff).flatMap((x) => (x && load.days.some((d) => d >= x.from && d <= x.to) ? [x] : []))) {
    if (k.train && !load.legend!.some((x) => x.color === k.train!.color)) load.legend!.push({ color: k.train.color, name: k.train.name });
    for (const p of load.people)
      if (!byName || k.ids.includes(p.id))
        p.days = p.days.map((x, i) => (
          load.days[i] >= k.from && load.days[i] <= k.to && !x.leave
            ? { ...x, parts: hold(x.parts, byName ? k.part : { ...k.part, pct: (k.part.pct * k.n) / Math.max(1, d.headcount) }) }
            : x
        ));
  }
  // 每个人都没超、合起来超了：多半是全量测试还没定人。把整个组放在最上面，点开就是没定人的那几笔
  const sum = byName && show === 'all' && !over.length && d.tone === 'bad' && whole.people[0];
  if (sum) {
    load.days = whole.days; // 组里还没有人的，成员那边没有日子
    load.people = [
      {
        ...sum,
        to: null,
        id: 'sum',
        name: '全组合计',
        sub: '按组内总产能折算',
        text: sum.text!.split(/[，；]/)[0],
        tasks: sum.tasks.filter((t) => store.state.shifts[t.id]).map((t) => ({ ...t, action: !span.past && itemAct(null, t.id) }))
      },
      ...load.people
    ];
  }
  return [
    h(C.Head, {
      crumb: crumb(teams.groups, id, d.name),
      say: idle ? toneSay(d.line, d.tone) : rp.say(d.tone === 'bad' && d.line.split(/[，；]/)[0]),
      sub:
        `${d.kind} · ${d.headcount} 人${byName ? '' : ' · 按人数安排，不指定具体人员'} · ${rp.wait.length && rp.seg === 'wait' ? `接单后暂不占用产能，确认${byName ? '分配' : '人数'}后生效` : sp('组长：' + d.lead)}`,
      actions: runs() && [h(C.More, { acts: more, label: '更多' }), !idle && rp.main],
    }),
    h(Bar, { groups: teams.groups, cur: id }, askWho(d.ask), runs() && d.acts.some((a) => ENTRY.includes(a.type) && a.ok) && h('span', { class: 'acts' },
      h(C.Act, { type: 'leave.add', payload: {}, sm: true }, '登记请假'),
      h(C.More, {
        label: '安排借调',
        boxed: true,
        acts: [
          { ...d.borrow, label: '从其他组借入' },
          ...d.acts.filter((a) => a.type === 'loan.add').map((a) => ({ ...a, label: '借出给其他组' })),
          ...d.acts.filter((a) => a.type === 'other.add').map((a) => ({ ...a, label: '支援看板外工作' }))
        ]
      }),
      h(C.Act, { type: 'other.add', payload: { groupId: id }, sm: true }, '登记工作占用')
    )),
    idle && wait.length > 0 && h(Waits, { list: wait }),
    !idle && rp.view,
    !idle && wait.length > 0 && h(C.Sec, { title: '返修与到期任务' }, h(Waits, { list: wait })),
    h(
      C.Sec,
      {
        title: `${byName ? '成员负载' : '组内负载'} · ${span.title}`,
        note: span.note ? span.note
          : rp.train ? U.wholeNote
          : sum ? '成员均未超限，但全组人力不足：全量测试尚未分配人员'
          : byName ? '展开成员可查看工作明细'
          : `全组 ${d.headcount} 人的总产能计为 100%`,
        extra: h('span', { class: 'acts' },
          span.pick,
          byName && h(C.Seg<string>, {
            label: '筛选人员',
            value: show,
            onChange: setShow,
            options: [
              { v: 'all', label: '全部', n: d.people.length },
              { v: 'over', label: '负载超限', n: over.length },
              { v: 'free', label: '有余量', n: free.length }
            ]
          })
        )
      },
      h('section', { class: 'panel team-ld' },
        load.people.length
          ? h(C.Load, { key: id + !!sum, name: 'g-' + id, first: sum ? 'sum' : over[0]?.id, ...load })
          : h(C.Empty, {
            title: show === 'over' ? '暂无负载超限的成员' : '暂无有余量的成员',
            action: h(C.Btn, { sm: true, onClick: () => setShow('all') }, '查看全部成员')
          })
      ),
      !span.from && h(Free, { groups: [d] })
    ),
    idle
      && (d.tasks.length > 0 || !wait.length)
      && h(C.Sec, { title: `${placedWord(id)}的任务`, note: `${d.tasks.length} 项，按完成日期排列`, extra: goHand && h(C.Btn, { sm: true, onClick: goHand }, '转交其他组') }, h(Tasks, { gid: id, rows: d.tasks })),
    h(C.Sec, { title: '成员', note: byName ? `${d.members.length} 人` : `${d.members.length} 人，按人数管理，不影响总人力`, extra: d.add.ok && h(C.Act, { act: d.add, sm: true, icon: 'plus' }, '添加成员') },
      h('section', { class: 'panel' }, h(Members, { rows: d.members, byName }))
    ),
    h(Lend, { d }),
    h(Hands, { d }),
    (d.others.length > 0 || away.length > 0 || d.ended.length > 0) && h(C.Sec, { title: '请假与需求外工作' },
      h('section', { class: 'panel' },
        away.flatMap((p) => p.leaves.map((l) => h(Line, {
          key: l.id,
          name: h(C.Name, { to: ['person', p.id] }, p.name),
          text: l.text,
          act: h(C.Acts, { acts: leaveActs(p.id, l), sm: true })
        }))),
        d.others.map((o) => h(Line, { key: o.id, name: o.name, text: o.text, act: h(C.Acts, { acts: otherActs(o.id), sm: true }) })),
        h(Ended, { rows: d.ended, line: Line })
      )
    ),
  ];
}
export const Line = ({ name, text, act }: { name: Kids; text: Kids; act?: Kids }) => h('div', { class: 'team-l' },
  h('div', { class: 'cut' }, name),
  h('div', { class: 'mut num' }, text),
  runs() ? act : null
);

// 组里有谁：正副组长、分给这个组多少、其余在哪
type Member = NonNullable<ReturnType<typeof q.group>>['members'][number];
const Members = ({ rows, byName }: { rows: Member[]; byName: boolean }) => h(U.List<Member>, {
  view: 'team.members',
  unit: '人',
  file: '成员',
  label: '成员',
  rows,
  empty: h(C.Empty, { title: '还没有成员' }),
  cols: [
    { key: 'n', label: '姓名', width: '180px', must: true, by: (p) => p.name, text: (p) => [p.name, p.head].filter(Boolean).join('，'), render: (p) => [h(C.Name, { to: ['person', p.id] }, p.name), p.head && h(C.Tag, null, p.head), p.note && h('div', { class: 'cap' }, sp(p.note))] },
    byName && { key: 'r', label: '本组投入', width: '220px', num: true, by: (p) => p.ratio, render: (p) => sp(p.ratio) },
    { key: 'o', label: '其他组', by: (p) => p.rest, render: (p) => h('span', { class: 'mut' }, sp(p.rest || '无')) },
    rows.some((p) => p.acts.some((a) => a.ok)) && {
      key: 'a',
      label: '调整',
      act: true,
      width: '84px',
      align: 'right',
      render: (p) => h(C.More, { acts: p.acts, sm: true, label: sp(`调整：${p.name}`) })
    }
  ]
});

// ───── 各组 ─────
function All({ teams, span }: { teams: TeamsView; span: ReturnType<typeof useSpan> }) {
  const me = store.me(), [shift, setShift] = U.useQuery('shift', '');
  const people = teams.groups.flatMap((x) => x.people.map((p) => ({ ...p, group: x.name }))), over = people.filter((p) => p.tone === 'bad');
  const on = shift && q.teams({ days: DAYS, from: span.from, shiftId: shift }),
    onPeople = on ? on.groups.flatMap((x) => x.people.map((p) => ({ ...p, group: x.name }))) : [];
  // 先帮哪个组：自己这条线上的优先，排多了的在等定人的前面
  const kind = me.roles.includes('测试经理') ? '测试' : me.roles.includes('开发经理') ? '开发' : '',
    first = teams
      .groups.filter((x) => x.tone !== 'ok')
      .sort((a, b) => +(b.kind === kind) - +(a.kind === kind) || RANK[a.tone] - RANK[b.tone])[0];
  const load = groupCards(teams);
  // 一行放得下的说法；细的进组里看
  load.people.forEach((p, i) => {
    const x = teams.groups[i], who = x.people.filter((k) => k.tone === 'bad').map((k) => k.name), n = x.unassigned, o = x.overs[0];
    // 超了的分两行：红字只写哪天超多少，待办写成下面的灰字
    if (who.length) {
      p.text = sp(`${who.slice(0, 2).join('、')}${who.length > 2 ? `等 ${who.length} 人` : ''}负载超限`);
      p.note = n ? `${n} 项待接单或待分配` : '';
    } else if (o) {
      p.text = sayer(calc(store.state)).gOver(o).replace('人力不足，', '').replace('每天约缺', '每\u2060天\u2060约\u2060缺');
      /* 栏窄，红字只留哪天、缺多少；要折行就在日期后面折 */ p.note = x.line.split('，').filter((k) => /^\d+ 项/.test(k)).join('，');
    }
  });
  return [
    h(C.Head, {
      crumb: crumb(teams.groups, 'all', '全部组'),
      say: toneSay(teams.line, over.length ? 'bad' : ''),
      sub: `共 ${teams.groups.length} 个组，统计范围为${span.title}`,
      actions: first && h(C.Btn, { pri: runs(), to: ['group', first.id] }, sp(`查看${first.name}`))
    }),
    h(Bar, { groups: teams.groups, cur: 'all' },
      h('span', { class: 'team-pick' },
        h(C.Select, {
          sm: true,
          value: shift || '',
          hint: '按班次查看成员',
          'aria-label': '按班次查看成员',
          onChange: setShift,
          options: [...(shift ? [{ v: '', label: '全部班次' }] : []), ...teams.shifts.map((s) => ({ v: s.id, label: s.name }))]
        })
      )
    ),
    shift
      ? h(
        C.Sec,
        {
          title: `参与成员：${(on as TeamsView).shift}`,
          note: onPeople.length ? `${onPeople.length} 人，负载包含其他任务` : ''
        },
        h('section', { class: 'panel team-ld' },
          onPeople.length
            ? h(C.Load, { name: 'on', ...loadPanel({ ...teams, groups: undefined, people: onPeople }, { past: span.past }) })
            : h(C.Empty, { title: `${span.title}暂无成员参与该班次`, action: h(C.Btn, { sm: true, onClick: () => setShift('') }, '查看全部班次') })
        )
      )
      : [
        over.length > 0 && h('section', { class: 'panel team-ld' },
          h(C.Load, {
            name: 'over',
            first: over[0].id,
            ...loadPanel({ ...teams, groups: undefined, people: over }, { past: span.past }),
            label: '负载超限人员',
            legend: null
          })
        ),
        h(C.Sec, { title: `各组可用产能 · ${span.title}`, note: span.note, extra: span.pick },
          h('section', { class: 'panel team-ld' }, h(C.Load, { name: 'all', ...load }))
        ),
        !span.from
          && teams.groups.some((x) => x.freeSoon?.length)
          && h(C.Sec, { title: '即将空出的人员', note: '近期任务完成后，暂无后续安排' }, h(Free, { groups: teams.groups }))
      ],
  ];
}

function Team({ p }: { p: Params }) {
  const span = useSpan(), teams = q.teams({ days: DAYS, from: span.from }), me = store.me();
  if (!teams.groups.length)
    return [
      h(C.Head, { crumb: '团队', say: '尚未建组', sub: '建组并分配成员后，在此查看各组的负载和可用产能。' }),
      h('section', { class: 'panel' },
        h(
          C.Empty,
          {
            title: '先建组，再分配成员',
            action: h('span', { class: 'acts' },
              h(C.Act, { type: 'group.edit', payload: {}, pri: true, icon: 'plus' }, '新建组'),
              h(C.Btn, { href: '#/settings/people' }, '查看人员名单')
            )
          },
          '开发、SE、测试分别建组。每组指定一位组长，由组长接单和分配人员。'
        )
      )
    ];
  if (p.view === 'tests') return h(Tests, { teams });
  // 组长、组员先看自己的组；经理没有组，先看各组
  const cur = p.group || (teams.groups.some((x) => x.id === teams.mine) ? teams.mine! : 'all');
  return cur === 'all' ? h(All, { teams, span }) : h(Group, { key: cur + me.id, id: cur, teams });
}
U.page('team', { title: (p) => (p.view === 'tests' ? '测试安排' : '团队'), render: (p) => h(Team, { p }) });
