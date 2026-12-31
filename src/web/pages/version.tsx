// 版本：班次时间轴、管理火车、一列火车。一个班次在 version-shift.js，抽屉在 version-forms.js。
import { act, store } from '../ui/store.ts';
import { say as cbSay } from '../../plan/say.ts';
import { q as cbQ } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Day, Id, State } from '../../plan/types.ts';
import type { Done } from '../client.ts';
import type { CoordItem as Way } from '../ui/coord.tsx';
import type { Kids } from '../ui/kit.tsx';
import type { HeadProps } from '../ui/parts.tsx';
import type { LineShift, TimelineProps } from '../ui/timeline.tsx';
import { Confirms } from './version-more.tsx';
import { Parts, VersionTabs } from './version-parts.tsx';
import { todoOf } from './version-shift.tsx';
import type { Act, CoordView, ShiftCard, TargetRow, TrainCard, TrainLine, TrainPage } from './types.ts';

const C = U.C, { h, icon, cx } = U;
type Seen = ReturnType<typeof U.useTrains>;
const add = (d: Day, n: number) => U.iso(U.day(d) + n);
export const findAct = <A extends { type: string }>(list: readonly A[] | null | undefined, type: string): A | undefined =>
  (list || []).find((a) => a.type === type);
export const myLevel = () => store.me().level;
export const badText = (text: Kids) => h('span', { class: 't-bad' }, text);
export const warnText = (text: Kids) => h('span', { class: 't-warn' }, text);
// 排序里的第几：都交付完的、不随火车的不占号。排期页和排序抽屉用同一份
export const trainOrder = () => {
  const by = Object.fromEntries(cbQ.demands({}).rows.map((r) => [r.id, r]));
  return { by, ids: store.state.order.filter((id) => by[id] && by[id].state !== 'done' && !by[id].noTrain) };
};
// 这一列归不归我管：管理人和管理员。别的列只能看，写的按钮一个都不摆
export const isMine = (trainId: Id | null | undefined) => {
  const t = store.state.trains[trainId ?? ''], me = store.me();
  return !!t && (me.level >= 5 || (me.level >= 4 && (t.managers || []).includes(me.id)));
};
// 看别人管的列，开发经理一个写的按钮都不摆；组长、测试照样能办自己那一段（分人、安排全量测试）
export const inHand = (trainId: Id) => isMine(trainId) || !store.me().roles.includes('开发经理');
// 没进来的人也摆出来：点了先选身份，进来以后接着办。有没有权限进来以后再看
export const mayRun = (trainId: Id) => isMine(trainId) || !store.me().id;
export const managesAny = () => Object.keys(store.state.trains).some(isMine);
// 能办才摆出来：行里、面板角上用；页头和抽屉里不能办的照样显示、写原因
// 菜单里的说法和页面上一致
const SAY: Record<string, string> = { 'import.version': '按部件版本引入', 'train.scope': '调整常用部件' };
// 能不能按版本到平台查：'' 能查；没接平台是 null，入口不出；接了但平台没这项能力，写走哪条路
export const NotFound = () => {
  const p = cbQ.source();
  return !p.on ? null : p.caps['按版本查'] ? '' : 'DevOps 暂不支持按部件版本查询，请按 RR 引入或从文件引入';
};
export const relabel = <A extends { type: string; label: string }>(a: A): A => (SAY[a.type] ? { ...a, label: SAY[a.type] } : a);
export const ifCan = <A extends { type: string; payload: object }>(a: A | null | undefined | false): A | null =>
  (a && act.can(a.type, a.payload).ok ? a : null);
// 部件版本选齐没有：齐了是空的，没齐说还差什么。火车页、班次页共用
const offOf = (k: { id: Id }) => store.state.shifts[k.id].off; // 不发车的不催选版本、不催排期
export const lackOf = (k: ShiftCard) => {
  if (offOf(k)) return '';
  const n = k.comps.filter((x) => !x.chosen).length;
  return k.releasedOn ? '' : !k.comps.length ? '未选择部件' : n ? `${n} 个部件待选择版本` : '';
};
export const mapOf = (k: ShiftCard) =>
  isMine(k.trainId) && ifCan({ type: 'version.map', label: act.name('version.map', { shiftId: k.id }), payload: { shiftId: k.id } });
// 一个交付目标的操作：露出第一个办得了的，其余进 ···。和需求页同一个次序（core 排的）
export const targetActs = (t: TargetRow, extra?: Act | null | false, first?: boolean) => {
  if (!inHand(t.trainId)) return null;
  const ok = (t.acts || []).filter((a) => a.ok);
  if (first && extra && extra.ok && ifCan(extra)) ok.splice(0, ok.length, extra, ...ok.filter((a) => a.type !== extra.type));
  const rest = ok.slice(1);
  if (extra && extra.ok !== false && ifCan(extra) && !ok.some((a) => a.type === extra.type)) rest.unshift(extra);
  return ok.length ? h(C.Acts, { acts: ok.slice(0, 1), more: rest, sm: true, pri: false })
    : extra && ifCan(extra) ? h(C.Act, { act: extra, sm: true })
    : null;
};
export const nothingIn = (k: ShiftCard) => [
  h('b', { class: 'num' }, k.no),
  k.patch && !k.no.includes('补丁') && h(C.Tag, { tone: 'dash', tip: k.repairOf ? `修复 ${k.repairOf.name}` : '临时增加的班次，不影响后续常规班次' }, '补丁'),
  k.custom && !k.patch && h(C.Tag, { tone: 'line', tip: '该班次的日期单独设置，与火车规则不一致' }, '单独设置')
];

// 一个目标各组接得怎么样：一句合起来的，点开一组一行。班次页、排期页共用
const worst = (l: TargetRow['groups']) =>
  l.find((x) => x.tone === 'bad') || l.find((x) => x.tone === 'warn') || l.find((x) => x.tone !== 'ok' && x.tone !== 'done');
// 要协调的几条是按整个看板算的，排期页几百行都来问；数据和看的人没变就用上一次的
let asked: { state: State; me: Id; got: CoordView } | null = null;
const myCoord = (): CoordView => {
  const { state } = store, me = store.me().id;
  if (asked?.state !== state || asked.me !== me) asked = { state, me, got: cbQ.coord({ mine: true }) };
  return asked.got;
};
// 这个目标要协调的几条：归你管的火车才有。没有对不上的，就给“提醒谁”，只提醒这个目标的
export const waysOf = (t: TargetRow): (Way & { taskIds: Id[] })[] => {
  if (!isMine(t.trainId)) return [];
  const q = myCoord(), rows = q.rows.filter((r) => r.targetIds.includes(t.id));
  if (rows.length) return rows;
  return q.waiting.filter((w) => w.act && w.act.ok !== false)
    .map((w) => {
      const gs = w.groups.filter((x) => x.targetIds.includes(t.id)),
        taskIds = gs.flatMap((x) => x.taskIds),
        leads = t.groups.filter((x) => gs.some((y) => y.groupId === x.groupId)).map((x) => x.lead);
      return {
        id: 'wait:' + w.demandId,
        title: `${w.name}：${w.text}`,
        why: '',
        taskIds,
        leadText: [...new Set(leads)].join('、'),
        ask: { act: { ...w.act, payload: { taskIds } }, text: '' }
      };
    })
    .filter((r) => r.taskIds.length && ifCan(r.ask.act));
};
// “联调晚 3 天”整段不折；别的照常折，免得整段被省略号吃掉
const whole = (s: string) => s.split(/(?<=，)/).map((x) => (/晚 ?\d+ 天/.test(x) && x.length < 12 ? h('span', { class: 'nw' }, x) : x));
export const Groups = ({ t }: { t: TargetRow }) => {
  const btn = U.hooks.useRef<HTMLElement>(null), l = t.groups || [];
  if (!l.length) return h('span', { class: 'cap' }, t.unsplit || '待分工');
  const w = worst(l),
    tone = !w ? (t.unsplit ? 'idle' : 'ok') : w.tone === 'idle' ? 'idle' : w.tone,
    all = w ? waysOf(t) : [],
    got = (r: Way) => r.asked && !r.asked.answer,
    sent = w && all.find((r) => got(r) && r.taskIds.some((i) => w.taskIds.includes(i)));
  const ways = all.filter((r) => !(got(r) && !r.staff && !r.later && !r.plan)); // 提醒过、又没有别的办法的，不留空
  // 点了办法：焦点先回到这一行（抽屉关了还落在这里），再收小窗
  const on = (fn: () => void) => (e: MouseEvent) => {
    if ((e.target as Element).closest('button, a')) fn();
  };
  return h(
    C.Pop,
    {
      left: true,
      width: ways.length ? '460px' : '320px',
      button: (p) => h('button', { type: 'button', class: 'ver-gb', ref: btn, 'aria-label': `各组接单情况：${t.name}`, ...p },
        h('span', { class: 'r' }, h(C.Mark, { t: tone === 'idle' ? 'open' : tone }), t.groupsText.replace(`，${t.unsplit}`, '')),
        t.unsplit && h('span', { class: 'cap l2' }, t.unsplit),
        w && h('span', { class: cx('cap l2', w.tone === 'bad' && 't-bad') }, w.name + '：', whole(w.sub || w.word)),
        sent && h('span', { class: 'cap l2' }, sent.kind === '没回复' ? '已提醒，待回复' : sent.kind === '过期' ? '已请重新确认，待回复' : '已请求提前，待回复')
      )
    },
    (close: () => void) => [
      h('ul', { class: 'ver-gl' },
        l.map((x) => h('li', { key: x.groupId },
          h('b', null, x.name),
          h('div', null,
            h(C.Now, { text: x.word, tone: x.tone }),
            x.sub && h('div', { class: cx('cap ver-ind', x.tone === 'bad' && 't-bad') }, x.sub)
          )
        )),
        t.unsplit && h('li', null, h('b', null, '负责组待定'), h('div', null, h(C.Now, { text: t.unsplit, tone: 'idle' })))
      ),
      ways.length > 0 && h(
        'div',
        { class: cx('ver-gw', ways.length > 1 && 'many'), onClickCapture: on(() => btn.current!.focus()), onClick: on(close) },
        ways.map((r) => h(C.CoordRow, { key: r.id, r, open: true, quiet: true }))
      )
    ]
  );
};

// 最该管的是哪一班：今天封版、今天发布的在前，再是逾期没确认的、赶不上的、有风险的，同样急的看谁先封版
const NOW = ['今天封版', '今天发布', '等确认发布'];
const rank = (k: ShiftCard) =>
  (NOW.includes(k.state) ? NOW.indexOf(k.state) / 10 : k.count.bad ? 1 : k.count.risk ? 2 : k.count.idle ? 3 : 4);
const urgent = (list: ShiftCard[]): ShiftCard | undefined =>
  list.slice().sort((a, b) => rank(a) - rank(b) || (a.seal < b.seal ? -1 : 1))[0];
const sealText = (k: ShiftCard) => k.stateText.split('，')[0],
  nextSeal = (k: ShiftCard) => (/封版$/.test(sealText(k)) ? `下一次封版：${k.name}，${sealText(k).replace(/封版$/, '')}` : `${k.name}：${k.stateText}`);
// 说清是几列“火车”；班次名后面接结论，用冒号隔开
const trainsOf = (S: Seen) => S.text.replace(/(\d+) 列(?!火车)/, '$1 列火车');
const lead = (x: string) => `${x}${x.includes('：') ? '；' : '：'}`;   // 筛选过的那句自己带“：”，后面改用“；”，不连着两个
// 在走的班次都还没排上需求：说清是哪一班。有产品想上、还没排的，说等着排
const empty = (run: ShiftCard[]) => {
  if (!run.length) return '暂无交付计划';
  const k = run.slice().sort((a, b) => (a.seal < b.seal ? -1 : 1))[0],
    w = run.filter((x) => x.nums.expected > 0).sort((a, b) => (a.seal < b.seal ? -1 : 1))[0];
  return cbSay.sp(
    w ? `${w.name}：${w.nums.expected} 个目标待排期，${sealText(w)}`
      : run.length === 1 ? `${k.name}：暂无交付计划，${sealText(k)}`
      : `${run.length} 个班次均暂无交付计划，${nextSeal(k)}`
  );
};
const headline = (k: ShiftCard | undefined, run: ShiftCard[], own?: boolean): Kids => {
  if (!k) return empty(run);
  if (k.state === '今天封版') {
    const n = todoOf(cbQ.shift(k.id)!)!.length;
    return [lead(k.name), warnText('今日封版'), n ? `，${n} 个目标待确认上车` : k.count.total ? '，上车安排均已确认' : '，暂无交付内容'];
  }
  if (NOW.includes(k.state)) return [lead(k.name), warnText(k.state === '今天发布' ? '今日待确认发布' : '待确认发布')];
  if (k.count.bad) return [lead(k.name), badText(k.line), `，${sealText(k)}`];
  if (k.count.risk) return [lead(k.name), warnText(k.line), `，${sealText(k)}`];
  return cbSay.sp(
    k.count.idle ? `${lead(k.name)}${k.line}，${sealText(k)}` : `${k.count.total ? (own ? '我管理的班次均预计按期，' : '各班次均预计按期，') : ''}${nextSeal(k)}`
  );
};

// 这次打开页面以后新加的班次：没排需求也画在时间轴上
export const freshShifts = new Set<Id>();
// 建好以后，接着去选部件版本；想省事可以一直不选
export const showRow = (r: Done) => ({
  ...r,
  act: {
    label: '选择部件版本',
    onClick: () => {
      U.receipt(null);
      // 只用在新增班次的回执上，去处一定是班次
      U.open('version.map', { shiftId: (r.link as { id: Id }).id });
    }
  }
});
// 加班次、加补丁：选了一列就直接加，没选先挑哪一列
const AddShift = ({ trains }: { trains: TrainLine[] }) => {
  const on = trains.filter((t) => t.status === '运行' && isMine(t.id));
  if (!on.length) return null;
  return h(
    C.Pop,
    {
      width: '352px',
      button: (p) => h('button', { type: 'button', class: 'btn sm', ...p }, icon('plus', 14), '新增班次', icon('down', 12))
    },
    (shut: () => void) => h('div', { class: 'ver-addm' },
      on.map((t) => h('div', { key: t.id, class: 'ver-addr', role: 'group', 'aria-label': t.name },
        h('span', { class: 'r', 'data-t': t.color }, h('i', { class: 'sw' }), h('span', { class: 'cut', ...U.tip(t.name) }, t.name)),
        [['shift.add', '常规班次'], ['shift.many', '批量新增'], ['shift.patch', '补丁班次'], ['shift.vers', '配置版本']].map(([type, label]) => h(
          'button',
          {
            key: type,
            type: 'button',
            class: 'btn quiet sm',
            'aria-label': cbSay.sp(`为${t.name}${type === 'shift.vers' ? '' : '新增'}${label}`),
            onClick: () => {
              shut();
              U.open(type, { trainId: t.id });
            }
          },
          label
        ))
      ))
    )
  );
};

// 一列火车都没有：不画空时间轴，不说“均按期”，只写下一步
export const NoTrain = ({ crumb, back }: Pick<HeadProps, 'crumb' | 'back'>) => [
  h(C.Head, { crumb, back, say: '尚未新建火车', sub: '每列火车是一条独立的发布线，按各自的周期发布班次。' }),
  h('section', { class: 'panel' },
    h(C.Empty, { title: '先新建一列火车', action: h(C.Act, { type: 'train.add', payload: {}, pri: true, icon: 'plus' }, '新建火车') },
      '设置发布周期和第一个发布日后，系统自动排出后续班次的封版、测试和发布日期。'
    )
  )
];

function Version() {
  const S = U.useTrains('version'),
    [weeks, setWeeks] = U.useQuery('weeks', '10'),
    [past, setPast] = U.useQuery('past', ''),
    [rest, setRest] = U.useQuery('rest', '');
  U.useFilters('version', [], { see: S });
  const today = store.today(),
    was =
      cbQ.timeline({ trainIds: S.ids, from: add(today, -45), to: today })
        .trains.flatMap((t) => t.shifts)
        .filter((k) => k.releasedOn)
        .length;
  if (!Object.keys(store.state.trains).length) return h(NoTrain, { crumb: '版本' });
  const d = cbQ.timeline({ trainIds: S.ids, from: add(today, past ? -45 : -10), to: add(today, weeks === '16' ? 102 : 60) }),
    mine = d.trains.filter((t) => isMine(t.id)),
    mgr = mine.length > 0;
  const open = d.trains.flatMap((t) => t.shifts).filter((k) => !k.releasedOn),
    ours = mgr ? open.filter((k) => isMine(k.trainId)) : open,
    top = urgent(ours.filter((k) => k.count.total || NOW.includes(k.state)));
  const co = cbQ.coord({ trainIds: S.ids });
  // 后面还没排需求的空班次收起来，不把“待协调”挤到第二屏：两列以内各露两班，再多各露一班
  const live = d.trains.map((t) => ({ ...t, shifts: past ? t.shifts : t.shifts.filter((k) => !k.releasedOn) })),
    idle = (t: TrainLine, k: ShiftCard) =>
      !freshShifts.has(k.id)
      && !k.releasedOn
      && !k.count.total
      && k.start > today
      && t.shifts.filter((x) => !x.releasedOn).indexOf(k) >= (live.length > 2 ? 1 : 2);
  const slim = live.map((t) => ({ ...t, shifts: t.shifts.filter((k) => !idle(t, k)) })), trains = rest ? live : slim;
  // 图最右边刚开头的空班画图时不画，所以按画得出来的数，和展开以后多出来的一样
  const drawn = (l: TrainLine[]) => U.as.timeline({ ...d, trains: l }).trains.flatMap((t) => t.shifts).length,
    nIdle = drawn(live) - drawn(slim);
  const lv = myLevel(),
    test = lv === 3 && open
      .filter((k) => k.testPd && k.count.total)
      .map((k) => cbQ.shift(k.id)!.full)
      .find((f) => f.soon !== false && f.short! > 0.05);
  // big：页头已经有主按钮，下面的一律次要
  const due = ours.filter((k) => k !== top && k.state === '等确认发布'),
    run = ours.filter((k) => k.start <= today),
    due1 = top && NOW.includes(top.state),
    soon = !due1 && run.filter((k) => k.count.total && k.seal > today).sort((a, b) => (a.seal < b.seal ? -1 : 1))[0],
    late = lateOf(S.ids, trains),
    big = !!test || (due1 && isMine(top.trainId)),
    calm = !co.rows.length && !co.waiting.length;
  return [
    h(C.Head, {
      crumb: '版本',
      say: say(S, top, co, run, late, mgr, mgr && mine.length < d.trains.length),
      sub: !top && !late.length && !co.rows.length && !co.waiting.length
        ? `${S.text}；${d.run}`
        : [
          due1 && late.length > 0 && `另有 ${lateText(late).join('')}`,
          due.length > 0 && `待确认发布：${due.map((k) => k.name).join('、')}`,
          d.run,
          soon && (late.length > 0 || (mgr && co.rows.length > 0)) && nextSeal(soon)
        ]
          .filter(Boolean)
          .join('；'),
      actions: [
        h(C.Btn, { href: '#/version/train' }, managesAny() ? '管理火车' : '查看火车'),
        test
          ? h(C.Act, { act: test.act!, pri: true })
          : top
            && NOW.includes(top.state)
            && h(C.Btn, { pri: isMine(top.trainId), to: ['shift', top.id] },
              !isMine(top.trainId) || (top.state === '今天封版' && !todoOf(cbQ.shift(top.id)!)!.length) ? `查看 ${top.shortName}`
                : top.state === '今天封版' ? '前往确认上车'
                : '前往确认发布'
            )
      ],
    }),
    h(VersionTabs, { cur: 'trains' }),
    h('div', { class: 'bar ver-bar' },
      h(C.Scope, { s: S }),
      h('span', { class: 'sp' }),
      h(AddShift, { trains: d.trains }),
      h(C.Seg<string>, {
        label: '时间范围',
        value: weeks,
        onChange: setWeeks,
        options: [{ v: '10', label: '10 周' }, { v: '16', label: '16 周' }]
      })
    ),
    h('section', { class: 'panel' },
      d.trains.length
        ? h(C.Timeline, { ...line(U.as.timeline({ ...d, trains }), past), verdict: '各组接单情况' })
        : h(
          C.Empty,
          {
            title: '暂无火车',
            action: ifCan({ type: 'train.add', payload: {} }) && h(C.Act, { type: 'train.add', payload: {}, pri: true }, '新建火车')
          },
          '新建火车后，将在此显示班次时间轴。'
        ),
      h('div', { class: 'panel-f r' },
        h(C.TimelineLegend, null),
        h('span', { class: 'sp' }),
        nIdle > 0 && h('button', { type: 'button', class: 'go', 'aria-expanded': !!rest, onClick: () => setRest(rest ? '' : '1') },
          rest ? '收起无交付计划的班次' : `另有 ${nIdle} 个班次暂无交付计划`,
          icon('down', 12)
        ),
        was > 0 && h('button', { type: 'button', class: 'go', 'aria-expanded': !!past, onClick: () => setPast(past ? '' : '1') },
          past ? '收起已发布班次' : `查看 ${was} 个已发布班次`,
          icon('down', 12)
        )
      )
    ),
    // 今天封版、发布的，到点要办的在前；平时先看对不上的。没有要协调的只留一行，也排在后面
    due1 || calm
      ? [
        h(Todos, { key: 't', ids: S.ids, co, mgr, pri: !big && !(mgr && co.rows.length) }),
        mgr && h(Coord, { key: 'c', S, co, quiet: big, calm })
      ]
      : [mgr && h(Coord, { key: 'c', S, co, quiet: big }), h(Todos, { key: 't', ids: S.ids, co, mgr, pri: !big && !co.rows.length })],
  ];
}
// 当前范围里晚的有几处：和时间轴右边那列一个数法，一条任务耽误两班算两处。封了版的不算，那时看上不上车
interface Late { late: number; mine: boolean; who: string }
const lateOf = (ids: Id[], trains: TrainLine[]): Late[] => {
  const at = Object.fromEntries(
    trains.flatMap((t) => t.shifts.filter((k) => !k.releasedOn && k.seal > store.today()).map((k) => [k.id, t.id]))
  );
  return cbQ.coord({ trainIds: ids, mine: false })
    .rows.flatMap((r) => r.miss.filter((m) => m.shiftId && at[m.shiftId]).map((m) => ({
      late: m.late,
      mine: isMine(at[m.shiftId!]),
      who: r.taskId ? cbSay.task(r.taskId) : r.title.split('：')[0].replace(/ ?(联调)?(计划|预计)晚 \d+ 天.*$/, '')
    })))
    .sort((a, b) => b.late - a.late);
};
// 一条任务只耽误一班时说“项”；耽误了两班，数的是处，仍说“处”，免得和“待协调几项”对不上
const unitOf = (l: Late[]) => (new Set(l.map((x) => x.who)).size === l.length ? '项' : '处');
const lateText = (l: Late[]) => {
  const max = l[0].late, same = l.every((x) => x.late === max);
  return [`${l.length} ${unitOf(l)}${max > 0 && same ? `晚 ${max} 天` : '延期'}`, same ? '' : `，最多晚 ${max} 天`];
};
// 第一行：今天到点的最先说；再说看的这几列里有几项晚，其中几项归自己协调；都对得上就说最近的一班
const say = (
  S: Seen, top: ShiftCard | undefined, { rows, waiting }: CoordView, run: ShiftCard[], late: Late[], mgr: boolean, own: boolean
): Kids => {
  if (top && NOW.includes(top.state)) return headline(top, run);
  if (late.length) {
    // 几件要协调，和下面“待协调”同一个数；几处晚，和图上红的同一个数
    const [a, b] = lateText(late),
      text = lead(trainsOf(S)),
      u = unitOf(late),
      n = mgr ? late.filter((x) => x.mine).length : late.length,
      R = mgr ? rows.length : 0,
      who = [...new Set(late.map((x) => x.who))];
    if (R > 1 && n === late.length) return [text, badText(cbSay.sp(`${R} 项待协调`)), cbSay.sp(`，其中 ${a}${b}`)];
    if (late.length === 1 && n === 1) return [text, badText(cbSay.sp(`${late[0].who}${a.replace(/^1 项/, '')}`)), b];
    return [
      text,
      badText(a),
      b,
      cbSay.sp(
        n < late.length ? (!R ? '，由其他管理人协调' : !n ? `；另有 ${R} 项待协调` : R === n ? `，其中 ${n} ${u}待协调` : `；待协调 ${R} 项，其中 ${n} ${u}延期`)
          : who.length === 1 ? `，均为 ${who[0]}`
          : `，包括 ${who[0]}`
      )
    ];
  }
  if (rows.length)
    return [
      S.text.includes('：') ? lead(S.text) : `${trainsOf(S)}有 `,
      warnText(`${rows.length} 项待协调`),
      rows.length > 1 ? `，优先处理：${rows[0].title.replace('：', '，')}` : `：${rows[0].title.replace('：', '，')}`
    ];
  if (!top && waiting.length) return `${waiting[0].name}：${waiting[0].text}`;
  return headline(top, run, own);
};
// 火车名下面写归谁管；翻看已发布的，已发布的也画出来
// 右边一格窄，和哪几班共用放不下，留给单列页和部件版本页
// 共用那段在最后，里面的班次名也带“·”；没有目标的班次，整句就这一段
const bare = (s: string) => s.replace(/(^| · )[^·]*与.*共用$/, ''),
  short = (k: LineShift): LineShift => (k.note ? { ...k, note: bare(k.note) } : k);
// 火车详情里：部件和别的班次共用的，只写几个班次，是哪几班放悬停；“·”跟着前一段，折行后不落在行首
const noteOf = (k: ShiftCard, note: string): Kids => {
  const q = k.comps.find((x) => x.others.length);
  return q
    ? [
      bare(note).split(' · ').filter(Boolean).map((x) => [h('span', { class: 'nw' }, `${x}\u00a0·`), ' ']),
      h('span', U.tip(q.others.map((o) => o.name).join('、')), cbSay.sp(`${q.name}与 ${q.others.length} 个班次共用`))
    ]
    : note;
};
const line = (x: TimelineProps, past: string): TimelineProps => ({
  ...x,
  trains: x.trains.map((t) => ({
    ...t,
    note: h(C.ByWhom, { id: t.id }),
    shifts: past
      ? t.shifts.map(
        (k) => ({ ...short(k), done: false, ...(k.done && cbQ.shift(k.id)!.count.total === 0 ? { text: '无交付内容', tone: 'done' } : {}) })
      )
      : t.shifts.map(short)
  }))
});

// 到点要办的（封版、发布、合入这些）。各组日子对不上的在下面“待协调”里，这里不重复
function Todos({ ids, co, mgr, pri }: { ids: Id[]; co: CoordView; mgr: boolean; pri: boolean }) {
  const [more, setMore] = U.useKeep('todos', false),
    had = new Set(co.rows.flatMap((r) => [...r.targetIds, ...r.miss.map((m) => m.targetId)]));
  const list = cbQ.versionTodo({ trainIds: ids }).filter((x) => !(x.targets || []).length || !x.targets.every((t) => had.has(t))),
    some = more ? list : list.slice(0, 5),
    title = '优先处理';
  if (!list.length)
    return mgr ? null : h(C.Sec, { title }, h('section', { class: 'panel' }, h(C.Empty, { title: '暂无需优先处理的事项' }, '各班次均预计按期，且无待确认事项。')));
  return h(C.Sec, { title, note: '按封版日排序' },
    h('section', { class: 'panel' },
      some.map((x, i) => {
        const at = (x.targets || []).map((i) => (store.state.targets[i] || {}).trainId).filter(Boolean),
          a = (!at.length || at.some(inHand)) && ifCan(x.act);
        return h(C.Todo, {
          key: x.id,
          first: i === 0,
          tone: x.tone,
          title: x.title,
          why: x.why,
          actions: a
            ? h(C.Act, { act: a, pri: pri && i === 0 })
            : [x.whoText && h('span', { class: 'cap' }, cbSay.sp(`由${x.whoText}处理`)), h(C.Go, { to: x.to }, '查看详情')]
        });
      }),
      list.length > 5 && h('div', { class: 'panel-f' },
        h('button', { type: 'button', class: 'go', 'aria-expanded': more, onClick: () => setMore(!more) },
          more ? '收起' : `查看其余 ${list.length - 5} 项`,
          icon('down', 12)
        )
      )
    )
  );
}
function Coord({ S, co, quiet, calm }: { S: Seen; co: CoordView; quiet?: boolean; calm?: boolean }) {
  const n = cbQ.plan({ trainIds: S.ids }).rows.flatMap((r) => r.targets).filter((t) => !t.plan && t.ready && isMine(t.trainId)).length;
  const none = '暂无待协调事项，已回复的就绪日均符合要求，且无长时间未回复的任务';
  if (calm)
    return h('p', { class: 'ver-calm' },
      h(C.Status, { t: 'ok', text: none, wrap: true }),
      n > 0 && h(C.Go, { href: '#/plan' }, `${n} 个目标可排期`)
    );
  return h(
    C.Sec,
    {
      title: '待协调',
      note: co.rows.length > 0 && `${co.rows.length} 项 · 共用任务只计一次`,
      extra: n > 0 && h(C.Go, { href: '#/plan' }, `${co.rows.length ? '另有 ' : ''}${n} 个目标可排期`)
    },
    h(C.Coord, { rows: co.rows, waiting: co.waiting, quiet, name: `version:${store.me().id}`, none })
  );
}
U.page('version', { title: '版本', render: () => h(Version, null) });
U.page('version/parts', { title: '部件版本', render: () => h(Parts, null) });

// ───── 管理火车 ─────
function Trains() {
  const S = U.useTrains('trains'),
    [arch, setArch] = U.useQuery('archived', ''),
    d = cbQ.trains({ archived: true }),
    has = (t: TrainCard) => (t.status === '归档' ? S.all || isMine(t.id) : S.has(t.id));
  U.useFilters('trains', [], { see: S });
  if (!d.rows.length) return h(NoTrain, { crumb: '查看火车', back: { label: '版本', to: ['version'] } });
  const inn = d.rows.filter(has), nArch = inn.filter((t) => t.status === '归档').length; // 归档的几列也按现在的范围数
  // 归档的不算在“都在运行”里
  const rows = inn.filter((t) => arch || t.status !== '归档').sort(
    (a, b) => ['运行', '停用', '归档'].indexOf(a.status) - ['运行', '停用', '归档'].indexOf(b.status)
  ),
    live = rows.filter((t) => t.status !== '归档'),
    on = live.filter((t) => t.status === '运行').length;
  return [
    h(C.Head, {
      back: { label: '版本', to: ['version'] },
      crumb: managesAny() ? '管理火车' : '查看火车',
      say: S.all ? d.line : `${trainsOf(S)}，${on === live.length ? (on > 1 ? '均在运行' : '运行中') : `${on} 列运行中`}`,
      sub: '每列火车为一条独立的发布线，按各自的发布周期安排班次。',
      actions: d.acts.filter(ifCan).map((a) => h(C.Act, { key: a.type, act: a, pri: true, icon: 'plus' }))
    }),
    h('div', { class: 'bar ver-bar' }, h(C.Scope, { s: S })),
    h('section', { class: 'panel ver-trains' },
      h(U.List<TrainCard>, {
        view: 'trains',
        unit: '列火车',
        file: '火车',
        label: '火车',
        rows,
        to: (t) => ['train', t.id],
        empty: h(
          C.Empty,
          { title: '暂无火车', action: ifCan({ type: 'train.add', payload: {} }) && h(C.Act, { type: 'train.add', payload: {} }, '新建火车') },
          '新建火车并设置发布周期后，将在此显示。'
        ),
        cols: [
          {
            key: 'name',
            label: '火车',
            must: true,
            by: (t) => t.name,
            render: (t) => h('div', { class: 'ver-tn', 'data-t': t.color },
              h('i', { class: 'sw' }),
              h('div', null, h(C.Name, { to: ['train', t.id] }, t.name), h('div', { class: 'sub' }, t.cycleText))
            )
          },
          { key: 'who', label: '管理人', width: '164px', text: (t) => store.state.trains[t.id].managers.map(cbSay.person).join('、'), render: (t) => h(C.ByWhom, { id: t.id }) },
          {
            key: 'comps',
            label: '常用部件',
            width: '180px',
            text: (t) => t.components.map((x) => x.name).join('、'),
            render: (t) => (
              t.components.length
                ? h('span', { class: 'ver-cs', ...U.tip(t.components.map((x) => x.name).join('、')) },
                  t.components.map((x) => x.name).join('、')
                )
                : h('span', { class: 'mut' }, '未设置')
            )
          },
          {
            key: 'next',
            label: '下一班次',
            width: '256px',
            text: (t) => (t.next ? `${t.next.name}，${t.next.text}` : ''),
            render: (t) => (
              t.status === '归档' ? h('span', { class: 'mut' }, '不再发版')
                : t.next ? [
                  h(C.Name, { to: ['shift', t.next.id], class: 'ver-plain' }, t.next.name.replace(t.name + ' · ', '')),
                  h('div', { class: 'sub' }, t.next.text)
                ]
                : h('span', { class: 'mut' }, '暂无后续班次')
            )
          },
          {
            key: 'fly',
            label: '未发布目标',
            width: '112px',
            by: (t) => t.counts.flying,
            render: (t) => (t.counts.flying ? `${t.counts.flying} 个` : h('span', { class: 'mut' }, '暂无'))
          },
          {
            key: 'st',
            label: '状态',
            width: '104px',
            by: (t) => t.status,
            render: (t) => h(C.Status, {
              t: { 运行: 'ok', 停用: 'out', 归档: 'out' }[t.status],
              text: { 运行: '运行中', 停用: '已停用', 归档: '已归档' }[t.status]
            })
          },
          {
            key: 'a',
            label: '操作',
            act: true,
            width: '64px',
            align: 'right',
            render: (t) => (isMine(t.id) ? h(C.More, { sm: true, acts: t.acts.map(relabel) }) : null)
          },
        ],
      }),
      nArch > 0 && h('div', { class: 'panel-f' },
        h('button', { type: 'button', class: 'go', 'aria-expanded': !!arch, onClick: () => setArch(arch ? '' : '1') },
          arch ? '收起已归档火车' : `查看 ${nArch} 列已归档火车`,
          icon('down', 12)
        )
      )
    ),
  ];
}

// ───── 一列火车 ─────
function Train({ id }: { id: Id }) {
  U.useLogs('train', id);
  const t = cbQ.train(id), [past, setPast] = U.useKeep('past', false);
  if (!t) return h(C.Empty, { title: '火车不存在', action: h(C.Btn, { href: '#/version/train' }, '查看全部火车') }, '该火车可能已被删除。');
  // 归档的不再发版，只列发布过的
  const mine = mayRun(t.id),
    on = t.status === '运行',
    arch = t.status === '归档',
    done = t.shifts.filter((k) => k.releasedOn),
    next = t.shifts.filter((k) => !k.releasedOn),
    shown = arch ? done : past ? t.shifts : next;
  // 最近一班还没选版本：先选版本，加班次退成次要的
  const pick = on && next[0] && lackOf(next[0]) && mapOf(next[0]);
  const main = pick ? []
    : on && !next.length ? ['shift.many']
    : on ? ['shift.add']
    : t.status === '停用' ? [t.counts.flying && findAct(t.acts, 'target.migrate') ? 'target.migrate' : 'train.archive']
    : ['train.resume'],
    side = pick || (on && !next.length) ? ['shift.add'] : on ? ['shift.patch'] : t.status === '停用' ? ['train.resume'] : [];
  const rest = t.acts.filter((a) => ![...main, ...side, 'train.scope', 'shift.vers'].includes(a.type));
  const say = on ? (next.length ? `${t.cycleText.split('，')[0]}，后续 ${next.length} 个班次` : `${t.cycleText.split('，')[0]}，暂无后续班次`) : t.line;
  const w = (name: string, a: Day | null, b: Day | null) => h('div', { class: 'nw' },
    h('span', { class: 'cap' }, name),
    a ? cbSay.range(a, b!) : h('span', { class: 'cap' }, '无')
  );
  const dw = (d: Day) => {
    const [a, b] = cbSay.dateW(d).split('（');
    return h('div', { class: 'nw' }, a, b && h('div', { class: 'cap' }, b.replace('）', '')));
  };
  return [
    h(C.Head, {
      back: { label: '管理火车', to: ['version/train'] },
      obj: h('span', { class: 'ver-obj', ...U.tip(t.name) }, h(C.Train, { color: t.color, name: t.name })),
      say,
      sub: t.ruleText,
      crumb: h(C.ByWhom, { id: t.id }),
      actions: mine && [
        rest.length > 0 && h(C.More, { acts: rest }),
        side.map((k) => h(C.Act, { key: k, act: findAct(t.acts, k) })),
        main.map((k) => findAct(t.acts, k)).filter((a) => a !== undefined).map(
          (a) => h(C.Act, { key: a.type, act: a, pri: true, icon: a.type === 'shift.add' ? 'plus' : null })
        ),
        pick && h(C.Act, { act: pick, pri: true }, cbSay.sp(`为 ${next[0].no}${pick.label}`))
      ],
    }),
    !t.managers.length && h(
      C.Note,
      { tone: 'warn', action: ifCan(findAct(t.acts, 'train.edit')) && h(C.Act, { act: findAct(t.acts, 'train.edit'), sm: true }, '指定管理人') },
      '该火车暂无管理人，请管理员指定。'
    ),
    h('section', { class: 'panel ver-own' },
      h('dl', null,
        h('dt', null, '管理人'),
        h('dd', null,
          t.managers.length ? t.managers.map((p) => p.name).join('、') : h('span', { class: 't-warn' }, '暂无管理人'),
          t.managers.length > 1 && h('span', { class: 'cap' }, '各管理人权限相同，任一人处理即可')
        ),
        h('dd', null, mine && h(C.Act, { act: findAct(t.acts, 'train.edit'), sm: true, quiet: true }, '编辑'))
      ),
      h('dl', null,
        h('dt', null, '常用部件'),
        h('dd', null,
          t.components.length
            ? t.components.map((x) => h('span', { key: x.id, class: 'tag line', ...U.tip(x.project) },
              cbSay.sp([x.name, [x.skip && '不自动带入', x.lead !== null && `提前 ${x.lead} 天`].filter(Boolean).join('，')].filter(Boolean).join('：'))))
            : h('span', { class: 'mut' }, '未设置，可后续按班次选择'),
          !arch && t.components.some((x) => !x.skip) && h('span', { class: 'cap' }, '新建班次时自动带出')
        ),
        h('dd', null, mine && [h(C.Act, { type: 'train.scope', payload: { trainId: t.id }, sm: true, quiet: true }, '调整'), !arch && next.length > 0 && h(C.Act, { type: 'shift.vers', payload: { trainId: t.id }, sm: true }, '批量配置版本')])
      )
    ),
    h('section', { class: 'panel ver-shifts', 'data-t': t.color },
      h(U.List<ShiftCard>, {
        view: arch ? 'shifts.past' : 'shifts',
        unit: '个班次',
        file: `${t.name}的班次`,
        label: '班次',
        by: String(past),
        rows: shown,
        to: (k) => ['shift', k.id],
        empty: h(
          C.Empty,
          { title: arch ? '暂无已发布班次' : '暂无后续班次', action: on && mine && h(C.Act, { act: findAct(t.acts, 'shift.many'), pri: false }) },
          on ? '可按发布周期新增班次。' : arch ? '火车已归档，不再发布。' : '火车已停用，不能新增班次。'
        ),
        cols: [
          {
            key: 'no',
            label: '班次',
            must: true,
            text: (k) => k.no,
            render: (k) => h('div', { class: cx('ver-no', k.releasedOn && 'gone') },
              h('span', { class: 'r' }, h(C.Name, { to: ['shift', k.id] }, k.no), nothingIn(k).slice(1)),
              h('div', { class: 'sub' }, k.releasedOn ? '已发布' : offOf(k) ? '不发车' : k.stateText.split('，').slice(-1)[0])
            )
          },
          { key: 'seal', label: '封版', head: h(C.Term, { k: '封版' }), width: '120px', text: (k) => k.seal, render: (k) => dw(k.seal) },
          {
            key: 'test',
            label: '全量测试、众测',
            head: h('span', null, h(C.Term, { k: '全量测试' }), '、', h(C.Term, { k: '众测' })),
            text: (k) => [k.testFrom && `全量测试 ${k.testFrom}～${k.testTo}`, k.crowdFrom && `众测 ${k.crowdFrom}～${k.crowdTo}`].filter(Boolean).join('；'),
            width: '196px',
            render: (k) => h('div', { class: 'ver-tw' }, w('全量测试', k.testFrom, k.testTo), w('众测', k.crowdFrom, k.crowdTo))
          },
          { key: 'rel', label: '发布', width: '120px', text: (k) => k.releasedOn || k.release, render: (k) => dw(k.releasedOn || k.release) },
          {
            key: 'ver',
            label: '部件版本',
            width: '180px',
            text: (k) => lackOf(k) || (k.comps.length ? `${k.comps.length} 个部件` : ''),
            render: (k) => {
              const x = lackOf(k), a = x && mapOf(k);
              return !x ? (k.comps.length ? `${k.comps.length} 个部件` : h('span', { class: 'mut' }, '无'))
                : a ? h(
                  'button',
                  { type: 'button', class: 'go', 'aria-label': `${k.no}：${x}，前往选择`, onClick: () => U.open(a.type, a.payload) },
                  x,
                  icon('right', 12)
                )
                : h('span', { class: 'mut' }, x);
            }
          },
          {
            key: 'n',
            label: '各组接单情况',
            width: '240px',
            text: (k) => (offOf(k) ? '不发车' : k.take ? k.take.text : k.line),
            render: (k) => {
              if (offOf(k)) return [h(C.Status, { text: '不发车', tone: 'done' }), h('div', { class: 'cap ver-ind' }, offOf(k)!.reason)];
              const x = !k.releasedOn && k.take;
              return x
                ? [h(C.Status, { text: x.text, tone: x.tone }), x.note && h('div', { class: 'cap ver-ind' }, noteOf(k, x.note))]
                : h(C.Status, { text: k.count.total ? k.line : '无交付内容', tone: 'done' });
            }
          },
        ],
      }),
      arch && next.length > 0 && h('div', { class: 'panel-f' }, h('span', { class: 'cap' }, `另有 ${next.length} 个班次未发布，归档后不再发布`)),
      !arch
        && done.length > 0
        && h('div', { class: 'panel-f' },
          h('button', { type: 'button', class: 'go', 'aria-expanded': past, onClick: () => setPast(!past) },
            past ? '收起已发布班次' : `查看 ${done.length} 个已发布班次`,
            icon('down', 12)
          )
        )
    ),
    h(Confirms, { id: t.id }),
    t.flying.length > 0 && h(C.Sec, { title: '未发布目标', note: `${t.flying.length} 个` },
      h('section', { class: 'panel' },
        h(U.List<TargetRow>, {
          view: 'train.flying',
          unit: '个目标',
          file: '未发布目标',
          label: '未发布目标',
          rows: t.flying,
          to: (x) => ['target', x.id],
          cols: [
            {
              key: 'name',
              label: '交付内容',
              must: true,
              by: (x) => x.content,
              text: (x) => (x.demand === x.content ? x.content : `${x.demand} · ${x.content}`),
              render: (x) => [
                h(C.Name, { to: ['target', x.id] }, x.content),
                x.demand !== x.content && h('div', { class: 'cap' }, x.demand)
              ]
            },
            {
              key: 'plan',
              label: '计划班次',
              width: '130px',
              text: (x) => (x.boarded ? cbSay.no(x.boarded) : x.plan ? x.plan.short : '未排期'),
              render: (x) => (x.boarded ? cbSay.no(x.boarded) : x.plan ? x.plan.short : h('span', { class: 'mut' }, '未排期'))
            },
            { key: 'fit', label: '按期情况', width: '170px', by: (x) => x.fit.word, render: (x) => h(C.Status, { text: x.fit.word, tone: x.fit.tone }) },
            { key: 'step', label: '当前进度', width: '160px', by: (x) => x.step.word, render: (x) => x.step.word },
            { key: 'spent', label: '已投入', width: '110px', align: 'right', num: true, by: (x) => x.spent, render: (x) => `${x.spent} 人天` },
          ],
        })
      )
    ),
    t.moved.length > 0 && h(C.Sec, { title: '已迁移的目标', note: '原计划和已投入人力均保留' },
      h('section', { class: 'panel' },
        h(U.List<TrainPage['moved'][number] & { id: Id }>, {
          view: 'train.moved',
          file: '已迁移的目标',
          label: '已迁移的目标',
          rows: t.moved.map((m) => ({ ...m, id: m.targetId })),
          to: (m) => ['target', m.targetId],
          cols: [
            {
              key: 'text',
              label: '交付内容',
              must: true,
              by: (m) => m.name,
              render: (m) => [
                h(C.Name, { to: ['target', m.targetId] }, m.name),
                m.demand !== m.name && h('div', { class: 'cap' }, m.demand)
              ]
            },
            { key: 'to', label: '迁移去向', width: '300px', text: (m) => m.text, render: (m) => m.text.replace(m.name, '') },
            { key: 'why', label: '原因', width: '260px', text: (m) => m.reason, render: (m) => m.reason },
            { key: 'on', label: '迁移日期', width: '110px', by: (m) => m.on, render: (m) => cbSay.date(m.on) }
          ],
        })
      )
    ),
    t.logs.length > 0 && h(C.Sec, { title: '变更记录' },
      h('section', { class: 'panel pad' }, h(C.Log, { rows: U.as.log(t.logs.slice(0, 12)) }))
    ),
  ];
}
U.page('version/train', {
  title: (p) => (p.id && store.state.trains[p.id] ? store.state.trains[p.id].name : '管理火车'),
  render: (p) => (p.id ? h(Train, { id: p.id }) : h(Trains, null))
});
