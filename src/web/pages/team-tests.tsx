// 测试安排：几班的全量测试撞在哪几天，各班的需求测到哪了。
import { act as cbAct, store } from '../ui/store.ts';
import { say, sp } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Day, Id } from '../../plan/types.ts';
import type { Kids } from '../ui/kit.tsx';
import type { Act, TaskRow, TeamsView, TestsShift, TestsView } from './types.ts';
import { Bar, askWho, assignAll, byCount, crumb, runs, toneSay } from './team.tsx';

const C = U.C, { h, cx } = U;
const SPAN = 25; // 五周，看得到后面几班
/** 要安排全量测试的班次：日子、缺多少、怎么安排都有 */
type Lane = TestsShift & { shift: { testFrom: Day; testTo: Day }; full: Required<TestsShift['full']> & { act: Act } };

// 上半是各测试组每天用掉几成，下半一班一条，日子上下对齐，撞在一起的那几天一眼能看见
function Cal({ d, wide }: { d: TestsView; wide: TeamsView }) {
  const days = wide.days, n = days.length, wk = (i: number) => i > 0 && U.day(days[i]) - U.day(days[i - 1]) > 1, last = days[n - 1];
  const gs = wide.groups.filter((x) => x.kind === '测试'),
    hot = new Set(gs.flatMap((x) => x.bars.filter((b) => b.over > 0).map((b) => b.date)));
  const col = (kids: Kids) => h('div', { class: 'team-c-days', style: { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` } }, kids);
  const back = (k: string) => col(days.map((x, i) => h('i', { key: k + x, class: cx('bg', wk(i) && 'wk', hot.has(x) && 'hot') })));
  const need = d.shifts.filter((s): s is Lane => s.full.need > 0),
    lanes = need.filter((s) => s.shift.testFrom <= last && s.shift.testTo >= days[0]),
    later = need.filter((s) => s.shift.testFrom > last && s.full.short > 0.05).length;
  return h('section', { class: 'panel team-c' },
    h('div', { class: 'team-c-r ax' },
      h('div', null, '测试组'),
      col(
        days.map((x, i) => h(
          'span',
          {
            key: x,
            class: cx(x === store.today() ? 'now' : (wk(i) || i === 0) && !(i > 0 && days[i - 1] === store.today()) ? 'wk' : 'team-d')
          },
          x === store.today() ? '今日' : wk(i) || i === 0 ? U.md(x) : +x.slice(8, 10)
        ))
      ),
      h('div', null)
    ),
    gs.map((x) => {
      const pct = x.bars.map((b) => (b.cap ? Math.round((b.used / b.cap) * 100) : 0)),
        // 连着几天超额的，最高那天（并列取头一天）
        top = (i: number) => {
          let a = i, z = i + 1;
          while (pct[a - 1] > 100) a--;
          while (pct[z] > 100) z++;
          return pct.indexOf(Math.max(...pct.slice(a, z)), a) === i;
        };
      return h('a', { key: x.id, class: 'team-c-r g', href: U.toHref('group', x.id) },
        h('div', null, h('b', null, x.name), h('span', { class: 'cap' }, `${x.headcount} 人`)),
        h('div', { class: 'team-c-b' },
          back('b'),
          h('span', { class: 'full' }),
          col(
            x.bars.map((b, i) => {
              const k = pct[i];
              return h(
                'span',
                {
                  key: b.date,
                  class: 'cell',
                  'data-tip': b.used ? `${U.cn(b.date)} 已占用 ${k}%\n` + b.items.map((t) => t.name).join('\n') : null
                },
                h('i', { style: { height: Math.min(k, 150) * 0.28 + 'px' } }),
                k > 100 && [
                  h('u', { style: { height: Math.max(4, (Math.min(k, 150) - 100) * 0.28) + 'px' } }),
                  h('em', { class: top(i) ? null : 'near' }, k + '%')
                ]
              );
            })
          )
        ),
        h('div', null,
          h(C.Status, {
            text: x.overs.length ? sp(`${say.range(x.overs[0].from, x.overs[0].to)}人力不足`) : '人力充足',
            tone: x.overs.length ? 'bad' : 'ok'
          })
        )
      );
    }),
    h('div', { class: 'team-c-r ax two' }, h('div', null, h(C.Term, { k: '全量测试' })), h('div', null), h('div', null)),
    lanes.map((s) => {
      const a = Math.max(0, days.findIndex((x) => x >= s.shift.testFrom)), e = days.filter((x) => x <= s.shift.testTo).length, f = s.full;
      // 没安排、没定人、定的人出不够，都算还没好：画虚线空框
      const todo = f.short > 0.05;
      return h('div', { key: s.shift.id, class: 'team-c-r l', 'data-t': s.shift.color },
        h('div', null,
          h(C.Name, { to: ['shift', s.shift.id] }, h(C.Train, { color: s.shift.color, name: s.shift.shortName })),
          h('span', { class: 'cap' }, `共需 ${f.need} 人天`)
        ),
        h('div', { class: 'team-c-b' },
          back('l'),
          h('span', {
            class: cx('bar', todo && 'none'),
            'data-tip': f.line,
            style: { left: `${(a / n) * 100}%`, width: `${((e - a) / n) * 100}%` }
          }),
          h(
            'span',
            {
              class: 'dates num',
              style: e / n > 0.8 ? { right: `calc(${(1 - a / n) * 100}% + 6px)` } : { left: `calc(${(e / n) * 100}% + 6px)` }
            },
            f.dates
          )
        ),
        h('div', { class: 'team-c-v' },
          h(C.Status, { text: todo ? say.fullLack(f.short) : '已安排', tone: todo ? 'warn' : 'ok' }),
          runs() && (
            todo
              ? h(C.Act, { act: f.act, sm: true }, !f.arranged ? '安排' : f.noPeople ? '分配人员' : '补充人员')
              : h(C.More, { acts: [{ ...f.act, label: '调整安排' }], sm: true, label: '调整安排' })
          )
        )
      );
    }),
    h('div', { class: 'panel-f legend' },
      h('span', null, h('i', { class: 'lg-b team-lg' }), '已占用产能'),
      h('span', null, h('i', { class: 'lg-d' }), '每日总产能'),
      hot.size > 0 && h('span', null, h('i', { class: 'lg-b over' }), '超出部分'),
      lanes.some((s) => s.full.short > 0.05) && h('span', null, h('i', { class: 'team-lg-n' }), '全量测试尚缺人力'),
      later > 0 && h('span', { class: 'team-lg-r' }, `五周后另有 ${later} 个班次待安排`)
    )
  );
}

// 一班里的需求测试，按“要你办的”先后排
const Part = ({ title, tone, children }: { title: string; tone: string; children?: Kids }) => h('div', { class: 'team-t' },
  h('h4', null, h(C.Mark, { t: tone }), title),
  h('div', null, children)
);
const row = (name: Kids, mid: Kids, end: Kids) => h('div', { class: 'team-t-r' },
  h('div', { class: 'cut', 'data-tip': U.plain(name), 'data-cut': true }, name),
  h('div', { class: 'mut' }, mid),
  h('div', { class: 'r' }, end)
);
const nm = (t: TaskRow) => h(C.Name, { to: ['task', t.id] }, t.fullName);
const act = (t: TaskRow, type: string, label: string) => runs() && h(C.Act, { type, payload: { taskId: t.id }, sm: true }, label);
// 过了截止日就和截止日比（和工作台一个说法），没过、只比计划晚的才写比计划
const late = (t: TaskRow) => (
  !t.overdue && /晚于/.test(t.dueText) ? t.dueText.replace('，封版日', '').replace(/^预计.*?完成，/, '') /* 哪天完成，左边一格已写 */ : t.lateText
);
const Shift = ({ s }: { s: TestsShift }) => h('div', { class: 'team-ts' },
  s.unassigned.length > 0 && h(Part, { title: '待分配', tone: 'open' },
    s.unassigned.map((t) => row(
      nm(t),
      t.hand.code === '等接单'
        ? h('span', { class: 'cap' }, cbAct.can('task.assign', { taskId: t.id }).ok ? '尚未接单，分配时同时完成接单' : '接单后可分配人员')
        : `${t.leftText}，${t.datesText}`,
      cbAct.can('task.assign', { taskId: t.id }).ok
        ? act(t, 'task.assign', byCount(t.groupId) ? '安排人数' : '分配人员')
        : h(C.Clip, { n: 1, class: 'mut', text: t.now ? t.now.text : t.stateText })
    ))
  ),
  s.back.length > 0 && h(Part, { title: '已退回，待返修', tone: 'warn' },
    s.back.map((b) => row(
      nm(b.task),
      b.reason,
      h('span', { class: 'mut' },
        b.fixers.length
          ? b.fixers.map((f) => sp(f.end ? `${f.name}，预计 ${say.date(f.end)}修复` : `${f.name}：${f.stateText}`)).join('；')
          : '已修复，待复测'
      )
    ))
  ),
  s.ready.length > 0 && h(Part, { title: '可开始', tone: 'p1' },
    s.ready.map((t) => row(nm(t), `${t.owner}，${t.datesText}`, t.retest && h(C.Tag, { tip: t.lastReason }, '复测')))
  ),
  s.doing.length > 0 && h(Part, { title: '测试中', tone: 'p2' },
    s.doing.map((t) => row(
      nm(t),
      `${t.owner}，${t.datesText}`,
      late(t) ? h(C.Clip, { class: 't-bad', text: late(t) }) : h('span', { class: 'mut' }, t.leftText)
    ))
  ),
  s.waiting.length > 0 && h(Part, { title: '等待前序任务', tone: 'p0' },
    s.waiting.map(
      (t) => row(nm(t), `${t.owner}，${t.datesText}`, h(C.Clip, { n: 1, class: 'mut', text: t.waits.map((w) => w.text).join('；') }))
    )
  ),
  s.carry.length > 0 && h(Part, { title: '计划本班次，预计延期', tone: 'bad' },
    s.carry.map((c) => row(
      h(C.Name, { to: ['target', c.target.id] },
        c.target.name.startsWith(`${c.target.demand} · `) ? c.target.name : `${c.target.demand} · ${c.target.name}`
      ),
      /待安排/.test(c.to) ? c.to : sp(`预计随${c.to}发布`),
      h('span', { class: 'mut' }, left(c.fixers))
    ))
  )
);
// 只知道有哪些人，不知道每人几项；没定负责人的单独说
const left = (l: string[]) => {
  const who = l.filter((x) => x !== '负责人待定');
  return !l.length ? '' : !who.length ? '未完成任务的负责人待定' : `未完成任务涉及：${who.join('、')}${who.length < l.length ? '，另有任务负责人待定' : ''}`;
};
const any = (s: TestsShift) => s.unassigned.length + s.back.length + s.ready.length + s.doing.length + s.waiting.length + s.carry.length;

type Row = TestsShift & { id: Id; name: string };
export const Tests = ({ teams }: { teams: TeamsView }) => {
  const see = U.useTrains('tests'),
    d = q.tests(),
    wide = q.teams({ days: SPAN }),
    rows = d.shifts.filter((s) => any(s) && see.has(s.shift.trainId)).map((s) => ({ ...s, id: s.shift.id, name: s.shift.shortName }));
  const hot = rows.find((s) => s.unassigned.length || s.back.length || s.ready.length) || rows[0], need = d.noPeople[0];
  U.useFilters('tests', [], { see });
  U.useKeep<Record<Id, boolean>>('open:tests', () => (hot ? { [hot.id]: true } : {}));
  return [
    h(C.Head, {
      crumb: crumb(teams.groups, 'tests', '测试安排'),
      say: toneSay(d.line, ''),
      sub: '各班次的全量测试单独安排',
      actions: runs() && (
        assignAll(d.unassigned, { pri: true }) || (
          need?.act && h(C.Act, { act: need.act, pri: true }, sp(`安排全量测试：${need.name.split('（')[0]}`))
        )
      )
    }),
    h(Bar, { groups: teams.groups, cur: 'tests' }, askWho('测试组长')),
    h(Cal, { d, wide }),
    h(C.Sec, { title: '各班次测试进度', note: '按发布日期排列。筛选火车只影响此处，上方为所有班次的安排', extra: h(C.Scope, { s: see }) },
      h('section', { class: 'panel' },
        h(U.List<Row>, {
          view: 'tests',
          unit: '个班次',
          file: '各班次测试进度',
          label: '各班次测试进度',
          rows,
          expand: (s) => h(Shift, { s }),
          empty: h(C.Empty, { title: '暂无测试任务' }, '需求分工并包含测试任务后，将在此显示。'),
          cols: [
            {
              key: 'n',
              label: '班次',
              width: '214px',
              must: true,
              text: (s) => [s.shift.shortName, s.shift.datesText].join('，'),
              render: (s) => [
                h(C.Name, { to: ['shift', s.id] }, h(C.Train, { color: s.shift.color, name: s.shift.shortName })),
                h('div', { class: 'cap' }, s === rows[0] ? h(C.Terms, { text: s.shift.datesText }) : s.shift.datesText)
              ]
            },
            { key: 'l', label: '需求测试', width: '26%', text: (s) => s.line, render: (s) => s.line },
            {
              key: 'x',
              label: '优先处理',
              text: (s) => s.next?.text,
              render: (s) => (
                s.next ? h(C.Status, { text: s.next.text, tone: s.next.tone, wrap: true }) : h('span', { class: 'mut' }, '暂无待处理事项')
              )
            },
            {
              key: 'a',
              label: '操作',
              act: true,
              width: '136px',
              align: 'right',
              render: (s) => s.next && s.next.act && s.next.act.ok && h(C.Act, { act: s.next.act, sm: true })
            },
          ],
        })
      )
    ),
  ];
};
