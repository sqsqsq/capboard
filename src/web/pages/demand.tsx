// 需求：全部需求的交付矩阵和清单。一条需求在 demand-one.js，抽屉在 demand-forms.js，引入页在 demand-import.js。
import { act, store } from '../ui/store.ts';
import { say } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { TargetedMouseEvent } from 'preact';
import type { Demand, Id } from '../../plan/types.ts';
import { UrgentTag, urgentWord } from './demand-more.tsx';
import { One } from './demand-one.tsx';
import { DemandTabs, Tasks } from './demand-tasks.tsx';
import type { DemandCard, TargetRow } from './types.ts';

const C = U.C, { h, cx, icon } = U;

const S = () => store.state, sp = (t: string) => say.sp(t);

// 引入：三条路，点开选。能不能办、为什么，都由 act.can 说
const WAYS: [type: string, payload: { file?: boolean }, label: string, note: string][] = [
  ['import.rr', {}, '按 RR 引入', '获取该 RR 下的 SR 和 AR'],
  ['import.version', {}, '按部件版本引入', '获取该版本的 SR、AR 及所属 RR'],
  ['import.version', { file: true }, '从文件引入', '读取 SR、AR 清单（.xlsx 或 .json）']
];
// 没接平台：只剩从文件引入，能引入的人才看得到
export const ImportMenu = () => (
  !q.source().on
    ? act.can('import.version', { file: true }).ok && h(C.Act, { type: 'import.version', payload: { file: true } }, '从文件引入')
    : h(C.Pop, { width: '330px', button: (p) => h('button', { type: 'button', class: 'btn', ...p }, '引入', icon('down', 12)) },
      (shut: () => void) => [
        WAYS.map(([type, payload, label, note]) => {
          const c = act.can(type, payload);
          return h(
            'button',
            {
              type: 'button',
              key: label,
              class: 'mi',
              'aria-disabled': c.ok ? null : 'true',
              ...U.tip(c.ok ? null : c.reason),
              onClick: (e: TargetedMouseEvent<HTMLElement>) => {
                if (!c.ok) return U.tipShow(e.currentTarget);
                shut();
                U.open(type, payload);
              }
            },
            // 平台没有这项能力的，入口上直接写，不让人点了才知道
            h('span', { class: 'sp' }, h('b', null, label), h('span', { class: 'cap' }, c.code === 'gate' ? c.reason : note)),
            !c.ok && icon('lock', 14)
          );
        }),
        h('div', { class: 'demand-mi-sep' }),
        h('a', { class: 'mi one', href: U.href('import'), onClick: shut }, '查看引入与刷新', icon('right', 12))
      ]
    )
);

// 没有计划班次的目标。看字段，不看写法
export const noPlan = (t: TargetRow) => !t.plan && !t.actual && !t.withdrawn && t.cell !== '已撤出';
const worst = (r: DemandCard) => r.targets.find((t) => t.shortName === r.fit.target);
// 能不能赶上，后面跟一句原因
const whyOf = (r: DemandCard) => {
  const t = worst(r);
  return t && t.why && !r.fit.word.includes(t.why) ? `${r.trains.length > 1 ? store.state.trains[t.trainId].short + ' ' : ''}${t.why}` : '';
};
const RANK: Record<string, number> = { 赶不上: 0, 有风险: 1, 没排期: 2, 没排完: 3, 没定人: 3, '没有 RR': 4, 赶得上: 4, 不用看: 5 };
// 一条需求在看得到的这几列里怎样。标题、页签、排序都从这里来：数的都是需求，看的都是这几列
const here = (r: DemandCard, ids?: Id[]) => {
  const ts = r.targets.filter((t) => !ids || ids.includes(t.trainId)),
    has = (code: TargetRow['fit']['code']) => ts.some((t) => t.fit.code === code),
    late = has('赶不上');
  return {
    late,
    risk: !late && (has('有风险') || (r.noTrain && r.fit.code === '有风险')),
    un: ts.some(noPlan),
    loose: !r.noTrain && !r.targets.length,
    done: r.state === 'done'
  };
};
type Here = ReturnType<typeof here>;
const rank = (r: DemandCard, a: Here) => (a.done ? 9 : r.fit.code === '不用看' ? 6 : a.un && RANK[r.fit.code] > 2 ? 2 : RANK[r.fit.code] ?? 5);
// 少用的几种筛选收在一个下拉里。收尾的默认不出，要看再选
const ONLY: Record<string, { label: string; test: (d: Demand) => boolean }> = {
  '': { label: '全部类型', test: (d) => !d.end },
  紧急: { label: '仅紧急', test: (d) => d.urgent === '紧急' },
  固定日期: { label: '仅固定日期', test: (d) => d.urgent === '固定日期' },
  技术改进: { label: '仅技术改进', test: (d) => d.urgent === '技术改进' },
  track: { label: '仅不排期', test: (d) => !!d.track },
  ended: { label: '已取消、已关闭', test: (d) => !!d.end }
};
const PICK: Record<string, (a: Here) => boolean> = {
  all: () => true,
  todo: (a) => a.late || a.risk || a.un || a.loose,
  unplanned: (a) => a.un,
  done: (a) => a.done
};

// 没排期的，写各组回了没有
// 不止一个目标的，写明说的是哪一个，不然和需求页上整条的数对不上
const heard = (r: DemandCard) => {
  const t = r.targets.filter(noPlan).find((x) => x.groupsText);
  return !t ? '' : r.targets.length > 1 ? sp(`${t.train}：${t.groupsText}`) : t.groupsText;
};
// 清单里的“计划”：每列火车一段，写排到哪几班、还有几项没排
const Plan = ({ r }: { r: DemandCard }) => (
  r.noTrain ? h('span', { class: 'mut' }, r.dueOn ? `${U.cn(r.dueOn)}前` : '仅安排人力')
    : !r.trains.length ? h('span', { class: 'cap' }, '交付火车待定')
    : h('div', { class: 'demand-plan' },
      r.trains.map((t) => {
        const ts = r.targets.filter((x) => x.trainId === t.id && x.cell !== '已撤出'),
          live = ts.filter((x) => x.cell !== '已发布'),
          no = live.filter((x) => !x.plan),
          at = [...new Set(live.filter((x) => x.plan).map((x) => x.plan!.short))];
        return h('span', { key: t.id, class: 'r' },
          h(C.Train, { color: t.color, name: t.short }),
          h('span', { class: 'num' },
            !live.length
              ? h('span', { class: 'cap' }, '已发布')
              : [
                at.join('、'),
                at.length > 0 && no.length > 0 && '，',
                no.length > 0 && h('span', { class: 'cap' }, at.length ? `${no.length} 个目标未排期` : '未排期')
              ]
          )
        );
      })
    )
);
const Fit = ({ r, plain }: { r: DemandCard; plain?: boolean }) => [
  h(C.Status, { text: r.fit.word, tone: r.fit.tone }),
  !plain && whyOf(r) && h('div', { class: 'cap demand-why' }, whyOf(r))
];

function List() {
  const me = store.person()!, role = U.myRole(['开发经理', 'SE 组长', 'SE', '产品']), product = me.roles.includes('产品') && me.roles.length === 1;
  const [mine, setMine] = U.useQuery('mine', product ? '1' : '0'),
    [state, setState] = U.useQuery('state', 'all'),
    [text, setText] = U.useQuery('q', ''),
    [asked, setOnly] = U.useQuery('only', ''),
    only = ONLY[asked] ? asked : '', // 地址是人发来的，不认识的当没选
    [view, setView] = U.useQuery('view', 'matrix');
  const see = U.useTrains('demand'),
    trainIds = see.all ? undefined : see.ids,
    arg = { mine: mine === '1', trainIds, text, ...(only === 'ended' ? { ended: true } : {}) },
    all0 = q.demands(arg),
    base = { ...all0, rows: all0.rows.filter((r) => ONLY[only].test(S().demands[r.id])) },
    at = new Map(base.rows.map((r) => [r, here(r, trainIds)]));
  const rows = base
    .rows.filter((r) => (PICK[state] || PICK.all)(at.get(r)!))
    .map((r, i) => [r, i] as const)
    .sort((a, b) => rank(a[0], at.get(a[0])!) - rank(b[0], at.get(b[0])!) || a[1] - b[1])
    .map((x) => x[0]);
  const count = (f: (a: Here) => boolean) => base.rows.filter((r) => f(at.get(r)!)).length, n = (k: string) => count(PICK[k]);

  const late = count((a) => a.late), risk = count((a) => a.risk), loose = count((a) => a.loose), all = n('all');
  // 标题写和页签“待处理”一样的总数，再点最要紧的一样；其余几样放副标题
  const top = late ? h('span', { class: 't-bad' }, sp(`预计延期 ${late} 条`))
    : risk ? h('span', { class: 't-warn' }, sp(`有风险 ${risk} 条`))
    : null,
    where = text ? '搜索结果 · ' : arg.mine ? '我提出的需求 · ' : trainIds ? sp(`${see.text} · `) : '';
  const rest0 = [late > 0 && risk > 0 && `有风险 ${risk} 条`, n('unplanned') > 0 && `未排期 ${n('unplanned')} 条`, loose > 0 && `交付火车待定 ${loose} 条`]
    .filter(Boolean)
    .join('，'),
    sum = `共 ${all} 条，已交付 ${n('done')} 条`;
  // 不随火车的没有排期，不能说成“已排期”
  const alone = base.rows.filter((r) => r.noTrain).length,
    calm = alone === base.rows.length ? `${all > 1 ? '均' : ''}不随火车发布` : `${alone ? '随火车发布的均' : all > 1 ? '均' : ''}已排期，暂无延期风险`;
  const say = only === 'ended' ? `已取消、已关闭的需求：${all} 条`
    : !all && text ? '未找到符合条件的需求'
    : !all ? '暂无需求'
    : top ? [`${where}${sp(`待处理 ${n('todo')} 条 · `)}`, top]
    : `${where}${rest0 || calm}`;
  // “我提出的”对产品是默认的范围，对别的人是筛选
  const favs = U.useFilters('demand', ['mine', 'state', 'only', 'q'], { see, range: product ? ['mine'] : [] });
  const total = favs.on ? q.demands({ mine: product && arg.mine, trainIds, ...(only === 'ended' ? { ended: true } : {}) }).rows.filter((r) => only === 'ended' || !S().demands[r.id].end).length : rows.length;

  const inMx = rows.filter((r) => !r.noTrain && r.targets.length), rest = rows.filter((r) => r.noTrain || !r.targets.length);
  const mx = q.matrix(arg),
    by = Object.fromEntries(mx.rows.map((r) => [r.demandId, r])),
    byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  const inMxRows = inMx.map((r) => by[r.id]).filter(Boolean),
    seen = U.usePages('demand.matrix', view === 'matrix' ? inMxRows : [], '条', { by: JSON.stringify([state, text, only, mine, trainIds]) }),
    data = view === 'matrix' && inMx.length ? U.as.matrix({ ...mx, rows: seen.rows }) : null;
  // 只看自己提的：没涉及的列不出；最新提的那条涉及的列排最前，提完回来一眼看得到
  if (data && arg.mine) {
    const on = (r?: DemandCard): Id[] => (r ? r.targets.map((t) => t.trainId) : []),
      used = new Set(inMx.flatMap(on)),
      last = on(inMx.filter((r) => !at.get(r)!.done).sort((a, b) => +b.id.slice(1) - +a.id.slice(1))[0]);
    data.trains = data.trains.filter((t) => used.has(t.id)).sort((a, b) => +last.includes(b.id) - +last.includes(a.id));
  }
  const lines = data && data.rows.map(
    (r) => ({ ...r, sub: [urgentWord(r.id), r.sub, !arg.mine && byId[r.id].by].filter(Boolean).join('　') })
  );

  // 矩阵和清单同一行工具：左边几条，右边常用筛选。零结果也在原处
  const tools = h('div', { class: 'list-h' }, favs.count(rows.length, total, '条需求'), h('span', { class: 'sp' }), favs.menu);
  const none = h('section', { class: 'panel' }, tools,
    h(
      C.Empty,
      {
        title: favs.on ? '未找到符合条件的需求' : arg.mine ? '尚未提出需求' : trainIds ? '所选火车暂无需求' : '暂无需求',
        // 清除筛选在上面工具行里，这里只给放宽范围的
        action: arg.mine ? h(C.Btn, { onClick: () => setMine('0') }, favs.on ? '在全部需求中查找' : '查看全部需求')
          : favs.on ? null
          : trainIds ? h(C.Btn, { onClick: () => see.load('all') }, '查看全部火车的需求')
          : h(C.Act, { type: 'demand.create' }, '提需求')
      },
      favs.on ? sp(`查找范围：${arg.mine ? '我提出的需求，' : ''}${see.text}`) : arg.mine || trainIds ? '' : '填写需求名称即可提交，RR 可在封版前关联。'
    )
  );
  // 一条需求都还没有：不摆筛选，不写一排 0
  if (!Object.keys(S().demands).length)
    return [
      h(C.Head, {
        crumb: '需求',
        say: '暂无需求',
        sub: '提出需求后，在此查看进度、排期和预计交付时间。',
        actions: h(ImportMenu, null)
      }),
      h('section', { class: 'panel' },
        h(C.Empty, { title: '提出第一条需求', action: h(C.Act, { type: 'demand.create', payload: {}, pri: true, icon: 'plus' }, '提需求') },
          '填写需求名称即可提交，RR 可在封版前关联。'
        )
      )
    ];
  return [
    h(C.Head, {
      crumb: '需求',
      say,
      sub: only === 'ended' ? '默认不显示在需求列表中，可在需求页恢复' : sp(top && rest0 ? `${rest0}。${sum}` : sum),
      actions: [h(ImportMenu, null), h(C.Act, { type: 'demand.create', payload: {}, pri: true, icon: 'plus' }, '提需求')]
    }),
    h(DemandTabs, { cur: 'list' }),
    favs.note,
    h('div', { class: 'bar demand-bar' },
      // 收了尾的不再分待处理、未排期
      only !== 'ended' && h(C.Seg<string>, {
        label: '显示范围',
        value: state,
        onChange: setState,
        options: [
          { v: 'all', label: '全部状态', n: n('all') },
          { v: 'todo', label: '待处理', n: n('todo') },
          { v: 'unplanned', label: '未排期', n: n('unplanned') },
          { v: 'done', label: '已交付', n: n('done') }
        ]
      }),
      h(C.Scope, { s: see }),
      h(C.Check, { label: '我提出的', checked: mine === '1', onChange: (v) => setMine(v ? '1' : '0') }),
      h(
        C.Pop,
        {
          width: '168px',
          button: (p) => h('button', { type: 'button', class: cx('btn sm', !only && 'quiet'), 'aria-label': '按紧急程度和状态筛选', ...p },
            ONLY[only].label,
            icon('down', 12)
          )
        },
        (shut: () => void) => Object.entries(ONLY).map(([v, x]) => h(
          'button',
          {
            type: 'button',
            key: v,
            class: 'mi one',
            'aria-pressed': v === only,
            onClick: () => {
              shut();
              setOnly(v);
            }
          },
          x.label,
          v === only && icon('check', 14)
        ))
      ),
      h('span', { class: 'sp' }),
      // 包成一组：放不下时一起掉到第二行、一起靠右
      h('div', { class: 'demand-view' },
        h(C.Search, { value: text, onChange: setText, placeholder: '搜索需求、单号' }),
        h(C.Seg<string>, {
          label: '显示方式',
          value: view,
          onChange: setView,
          options: [{ v: 'matrix', label: '矩阵' }, { v: 'list', label: '清单' }]
        })
      )
    ),
    !rows.length ? none
      : view === 'matrix' ? [
        lines
          ? h('section', { class: 'panel' }, tools, h(C.Matrix, { ...data!, rows: lines, name: 'all', onCell: (x) => U.to('target', x.id) }), seen.pager)
          : h('section', { class: 'panel' }, tools, h('p', { class: 'mut list-0' }, '符合条件的需求均未列入矩阵，见下方清单')),
        rest.length > 0 && h(
          C.Sec,
          {
            title: rest.every((r) => r.noTrain) ? '仅安排人力的工作' : '未列入矩阵的需求',
            note: rest.every((r) => r.noTrain) ? '不随火车发布，占用人力' : '不随火车发布，或交付火车待定'
          },
          h('section', { class: 'panel' }, h(Rest, { rows: rest }))
        )
      ]
      : h('section', { class: 'panel' },
        h(U.List<DemandCard>, {
          view: 'demand.list',
          unit: '条需求',
          file: '需求清单',
          label: '需求清单',
          by: JSON.stringify(trainIds),
          rows,
          filter: favs,
          total,
          to: (r) => ['demand', r.id],
          cols: [
            {
              key: 'name',
              label: '需求',
              must: true,
              by: (r) => r.name,
              render: (r) => [
                h(C.Name, { to: ['demand', r.id] }, r.name),
                ' ',
                h(UrgentTag, { id: r.id }),
                h('div', { class: 'cap' }, r.rrText)
              ]
            },
            { key: 'rr', label: 'RR', width: '150px', off: true, by: (r) => S().demands[r.id]?.rr, render: (r) => S().demands[r.id]?.rr || '' },
            { key: 'fit', label: '按期情况', width: '212px', by: (r) => r.fit.word, text: (r) => [r.fit.word, whyOf(r)].filter(Boolean).join('：'), render: (r) => h(Fit, { r }) },
            { key: 'plan', label: '计划', width: '212px', text: (r) => r.targets.map((t) => `${t.train}：${t.plan ? t.plan.short : '未排期'}`).join('；'), render: (r) => h(Plan, { r }) },
            {
              key: 'prog',
              label: '进度',
              width: '168px',
              by: (r) => (r.counts.total ? r.counts.released / r.counts.total : null),
              text: (r) => (r.counts.total ? `已发布 ${r.counts.released} / ${r.counts.total}` : ''),
              render: (r) => (
                r.counts.total
                  ? [h(C.Progress, { done: r.counts.released, total: r.counts.total }), heard(r) && h('div', { class: 'cap' }, heard(r))]
                  : h('span', { class: 'cap' }, r.openTasks ? `${r.openTasks} 项任务未完成` : '未开始')
              )
            },
            { key: 'by', label: '提出人', width: '116px', off: role === 'SE 组长', by: (r) => r.by, render: (r) => r.by },
            { key: 'want', label: '产品期望', width: '148px', off: role !== '产品', by: (r) => r.want, render: (r) => r.want },
            { key: 'wait', label: '等待谁处理', width: '132px', off: role !== '产品', by: (r) => r.wait, render: (r) => r.wait },
            { key: 'se', label: '分工 SE', width: '104px', off: role !== 'SE 组长', by: (r) => r.se, render: (r) => r.se || h('span', { class: 'mut' }, '未指定') },
            { key: 'todo', label: '待分工', width: '88px', num: true, off: role !== 'SE 组长' && role !== 'SE', by: (r) => r.todo, render: (r) => r.todo || '' },
            { key: 'back', label: '被退回', width: '88px', num: true, off: role !== 'SE 组长', by: (r) => r.back, render: (r) => r.back || '' },
            { key: 'need', label: '最早需要日', width: '116px', off: role !== 'SE 组长', by: (r) => r.need, render: (r) => (r.need ? U.cn(r.need) : '') }
          ]
        })
      ),
  ];
}
const Rest = ({ rows }: { rows: DemandCard[] }) => h(U.List<DemandCard>, {
  view: 'demand.rest',
  unit: '条需求',
  file: '未列入矩阵的需求',
  label: '未列入矩阵的需求',
  rows,
  to: (r) => ['demand', r.id],
  cols: [
    {
      key: 'name',
      label: '需求',
      must: true,
      by: (r) => r.name,
      render: (r) => [
        h(C.Name, { to: ['demand', r.id] }, r.name),
        ' ',
        h(UrgentTag, { id: r.id }),
        h('div', { class: 'cap' }, `${r.rrText}　${r.by}`)
      ]
    },
    {
      key: 'fit',
      label: '当前状态',
      width: '340px',
      by: (r) => r.fit.text,
      render: (r) => [
        h(C.Status, { text: r.fit.word, tone: r.fit.tone }),
        r.fit.text !== r.fit.word && h('div', { class: 'cap demand-why' }, r.fit.text)
      ]
    },
    {
      key: 'due',
      label: '要求完成日期',
      width: '168px',
      by: (r) => r.dueOn,
      render: (r) => (r.dueOn ? U.cn(r.dueOn) : r.noTrain ? '未设置' : h('span', { class: 'cap' }, '交付火车待定'))
    },
  ]
});

U.page('demand/tasks', { title: '任务', render: () => h(Tasks, null) });
U.page('demand', {
  title: (p) => (p.id && S().demands[p.id] ? S().demands[p.id].name : '需求'),
  render: (p) => (p.id ? h(One, { key: p.id, id: p.id, ...p }) : h(List, null))
});
