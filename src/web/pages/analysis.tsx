// 分析：按首次计划看说到做到了没有。先列没兑现的和为什么，再是按火车、按月、改计划的原因。
import { store } from '../ui/store.ts';
import { say } from '../../plan/say.ts';
import { q as cbQ } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Id } from '../../plan/types.ts';
import { AnalysisTabs, People } from './analysis-people.tsx';
import { isMine } from './version.tsx';
import type { AnalysisView } from './types.ts';

const C = U.C, { h, icon, cx } = U;
type Row = AnalysisView['rows'][number];
type Rate = AnalysisView['current'];
type Month = AnalysisView['months'][number];
// 一格就是一项，数得清；悬停看是哪一项
interface Pip { id: Id; ok: boolean; name: string; text: string }
const Pips = ({ rows }: { rows: Pip[] }) => h('span', { class: 'ver-pp', 'aria-hidden': 'true' },
  rows.map((r) => h('i', { key: r.id, class: cx(!r.ok && 'no'), ...U.tip(`${r.name}：${r.text}`), tabIndex: -1 }))
);
// 多了就数不清了，改画一根条：兑现的一段、没兑现的一段，长短按这一块里最多的一行算
const MANY = 40;
const Bar = ({ ok, no, top }: { ok: number; no: number; top: number }) => {
  const text = say.sp(`兑现 ${ok} 个，未兑现 ${no} 个`),
    part = (n: number, bad?: boolean) => n > 0 && h('i', { class: cx(bad && 'no'), style: { width: `${(n / top) * 100}%` } });
  return h('span', { class: 'ver-pb', role: 'img', 'aria-label': text, 'data-tip': text }, part(ok), part(no, true));
};
const pips = (rows: Row[]) => rows.slice().sort((a, b) => +b.kept - +a.kept).map(
  (r) => ({ id: r.targetId, ok: r.kept, name: r.name, text: r.text })
);

// 一行一条：名字、一根条、几天。条长按这一块里最多的算
interface DaysRow { to: readonly [kind: string, id?: Id | null]; name: string; days: number }
const Days = ({ rows, tone }: { rows: DaysRow[]; tone?: string }) => {
  const top = Math.max(1, ...rows.map((r) => r.days));
  return h('ul', { class: 'ver-dy' },
    rows.map((r) => h('li', { key: r.to.join() },
      h(C.Name, { to: r.to, class: 'ver-plain cut' }, r.name),
      h('span', { class: 'bar1', 'aria-hidden': 'true' }, h('i', { class: tone, style: { width: `${(r.days / top) * 100}%` } })),
      h('span', { class: 'num' }, say.sp(`${r.days} 天`))
    ))
  );
};
const Lead = ({ lead }: { lead: NonNullable<AnalysisView['lead']> }) => h(C.Panel, { title: '从提出到发布', note: '按已发布的目标统计，提出日到发布日的自然日天数' },
  lead.rows.length
    ? [
      h('p', { class: 'ver-dn' }, '一半的目标在 ', h('b', { class: 'num' }, lead.mid), ' 天内发布。', lead.rows.length > 5 && '用时最长的 5 个：'),
      h(Days, { rows: lead.rows.slice(0, 5).map((r): DaysRow => ({ to: ['target', r.targetId], name: r.name, days: r.days })) })
    ]
    : h(C.Empty, { title: '所选范围内暂无已发布的目标' })
);
// 不挑时间：口径是最近一段工作日，和上面选的月份无关
const Often = ({ often }: { often: NonNullable<AnalysisView['often']> }) => h(
  C.Panel,
  {
    title: '经常负载超限的人员和组',
    note: say.sp(
      `最近 ${often.window} 个工作日中，负载超限不少于 ${often.min} 天${often.seen && often.seen < often.window ? `；目前有 ${often.seen} 天记录` : ''}`
    )
  },
  often.rows.length
    ? h(Days, {
      tone: 'bad',
      rows: often.rows.map((r): DaysRow => ({ to: r.personId ? ['person', r.personId] : ['group', r.groupId], name: r.name, days: r.days }))
    })
    : often.seen ? h(C.Empty, { title: '暂无经常负载超限的人员或组' })
    : h(C.Empty, { title: '暂无历史负载记录' }, '每个工作日的负载在次日自动记录，积累后在此显示。')
);

function Analysis() {
  const [month, setMonth] = U.useQuery('month', ''),
    S = U.useTrains('analysis'),
    [kind, setKind] = U.useQuery('kind', ''),
    [more, setMore] = U.useKeep('more', ''),
    favs = U.useFilters('analysis', ['month', 'kind'], { see: S, range: ['month'] });
  if (!Object.keys(store.state.shifts).length)
    return [
      h(C.Head, { crumb: '分析', say: '暂无可统计的数据', sub: '第一个班次发布后，将在此统计首次计划兑现和按时发布情况。' }),
      h(AnalysisTabs, { cur: '' }),
      h('section', { class: 'panel' }, h(C.Empty, { title: '尚无班次', action: h(C.Btn, { href: '#/version' }, '前往版本') }, '先新建火车、安排班次，再按计划发布。'))
    ];
  const today = store.today(),
    base = cbQ.analysis({ trainIds: S.ids }),
    months = base.months.filter((m) => m.from <= today),
    at = months.find((m) => m.id === month),
    f = { trainIds: S.ids, shiftKind: kind || undefined };
  const q = (m?: Month) => cbQ.analysis({ ...f, ...(m ? { from: m.from, to: m.to < today ? m.to : today } : {}) }),
    d = q(at),
    miss = d.rows.filter((r) => !r.kept);
  const whyOf = (r: Row) => d.changes.concat(q().changes).find((c) => c.targetId === r.targetId),
    byMonth = months.map((m) => ({ ...m, rows: q(m).rows }));
  const big: [x: Rate, label: string, note: string, unit: string][] = [
    [d.target, '首次计划兑现', '按首次确定的班次发布', '个目标'],
    [d.content, '完整内容兑现', '交付内容在各列火车均按首次计划发布', '项内容'],
    [d.shift, '班次按时发布', `实际发布日不晚于计划发布日。${d.shift.note}`, '个班次']
  ];
  const rest = [d.current, d.expect].filter((x) => x.d || ('note' in x && x.note));
  const span = at ? at.name : '今年以来';
  // 一块里只用一种画法，各行的长短才好比
  const bars = (rows: { id: string; name: string; color?: number; rows: Row[] }[]) => {
    const top = Math.max(...rows.map((r) => r.rows.length)), many = top > MANY;
    return h('ul', { class: cx('ver-bs', many && 'many') },
      rows.map((r) => {
        const n = r.rows.length, ok = r.rows.filter((x) => x.kept).length;
        return h('li', { key: r.id },
          h('span', { class: 'r' }, r.color && h('i', { class: 'sw', 'data-t': r.color }), h('span', { class: 'cut' }, r.name)),
          !n ? h('span', { class: 'cap' }, '暂无到期目标') : many ? h(Bar, { ok, no: n - ok, top }) : h(Pips, { rows: pips(r.rows) }),
          h('b', { class: 'num' }, n ? `${ok}/${n} 个目标` : '')
        );
      })
    );
  };
  const fold = (id: string, label: string) => h(
    'button',
    { type: 'button', class: 'go', 'aria-expanded': more === id, onClick: () => setMore(more === id ? '' : id) },
    label,
    icon('down', 12)
  );
  return [
    h(C.Head, {
      crumb: '分析',
      say: miss.length && d.rows.length
        ? [
          say.sp(`${span}：${d.target.d} 个目标中 ${d.target.n} 个按首次计划发布（${d.target.pct}%），`),
          h('span', { class: 't-warn' }, `${miss.length} 个未按期`)
        ]
        : d.line,
      sub: `按首次计划统计，后续调整不影响统计结果。${d.pending ? `另有 ${d.pending} 个目标未到期，未计入统计。` : ''}`
    }),
    h(AnalysisTabs, { cur: '' }),
    favs.note,
    h('div', { class: 'bar ver-bar' }, h(C.Scope, { s: S }), h('span', { class: 'sp' }), favs.undo, favs.home, favs.menu),
    h('div', { class: 'bar ver-bar' },
      h(C.Seg<string>, {
        label: '时间范围',
        value: at ? month : '',
        onChange: setMonth,
        options: [{ v: '', label: '今年以来' }, ...months.slice(-6).map((m) => ({ v: m.id, label: m.name }))]
      }),
      h('span', { class: 'sp' }),
      h(C.Seg<string>, {
        label: '班次类型',
        value: kind,
        onChange: setKind,
        options: [{ v: '', label: '全部类型' }, ...d.kinds.map((k) => ({ v: k, label: k }))]
      })
    ),
    h('section', { class: 'panel ver-big' },
      big.map(([x, label, note, unit]) => h('div', { key: label },
        h('h3', null, label),
        h('div', { class: 'ver-bn num' },
          x.d ? [h('b', null, x.n), h('span', null, `/${x.d} ${unit}`), h('em', null, `${x.pct}%`)] : h('span', { class: 'none' }, '暂无数据')
        ),
        h('p', { class: 'cap' }, note)
      ))
    ),
    rest.length > 0 && h('p', { class: 'ver-rest mut' },
      rest.map((x) => h('span', { key: x.label },
        x.label,
        x.d > 0 && h('b', { class: 'num' }, `${x.n}/${x.d} 个目标，${x.pct}%`),
        'note' in x && x.note ? (x.d ? `（${x.note}）` : h('span', null, x.note)) : ''
      ))
    ),
    d.unconfirmed.length > 0 && h(
      C.Note,
      {
        tone: 'warn',
        action: h(C.Btn, { sm: true, to: ['shift', d.unconfirmed[0].id] },
          `${isMine((store.state.shifts[d.unconfirmed[0].id] || {}).trainId) ? '前往确认' : '查看'} ${d.unconfirmed[0].name}`
        )
      },
      d.unconfirmedText
    ),
    h(C.Sec, { title: miss.length ? `未按首次计划发布的目标（${miss.length} 个）` : '未按首次计划发布的目标' },
      h('section', { class: 'panel' },
        miss.length
          ? miss.map((r) => {
            const c = whyOf(r), lost = store.state.targets[r.targetId].misses.slice(-1)[0];
            return h('div', { key: r.targetId, class: 'ver-mi' },
              h('div', null,
                h(C.Name, { to: ['target', r.targetId] }, r.name),
                !r.name.startsWith(r.demand) && h('div', { class: 'cap' }, r.demand)
              ),
              h(C.Diff, { from: r.first, to: r.actual }),
              h(C.Status, {
                text: r.text.replace('比首次计划', ''),
                tip: r.text.startsWith('比首次计划') ? r.text : '',
                t: !store.state.targets[r.targetId].released ? 'bad' : 'late'
              }),
              h('div', { class: 'mut' }, c ? c.reason : lost ? lost.reason : '未调整过计划')
            );
          })
          : h(C.Empty, { title: d.rows.length ? '到期目标均已按首次计划发布' : '所选范围内暂无到期目标' }, d.rows.length ? '' : '请调整时间范围，或筛选其他火车。')
      )
    ),
    d.rows.length > 0 && h('div', { class: 'grid2 ver-two' },
      h(C.Panel, { title: '按火车' },
        bars(d.byTrain.map((t) => ({ ...t, rows: d.rows.filter((r) => store.state.targets[r.targetId].trainId === t.id) })))
      ),
      h(C.Panel, { title: '按月份', note: '按首次计划发布日所在的月份统计' }, bars(byMonth))
    ),
    (d.lead || d.often) && h('div', { class: 'grid2 ver-two' },
      d.lead && h(Lead, { lead: d.lead }),
      d.often && h(Often, { often: d.often })
    ),
    d.reasons.length > 0 && h(C.Sec, { title: '计划调整原因', note: `共调整 ${d.changes.length} 次` },
      h('section', { class: 'panel' },
        h('ul', { class: 'ver-rs' },
          d.reasons.map((r) => h('li', { key: r.reason },
            h('b', { class: 'num' }, `${r.n} 次`),
            h('span', null, r.reason),
            h('span', { class: 'cap' }, [...new Set(d.changes.filter((c) => c.reason === r.reason).map((c) => c.demand))].join('、'))
          ))
        ),
        d.repeat.some((x) => x.n > 1) && h('div', { class: 'panel-f' },
          '多次延后的需求：',
          d.repeat.filter((x) => x.n > 1).map(
            (x, i) => [i > 0 && '、', h(C.Name, { to: ['demand', x.demandId], class: 'ver-plain' }, x.name), ` ${x.n} 次`]
          )
        )
      )
    ),
    h(C.Sec, { title: '明细' },
      h('div', { class: 'r gap4 ver-fo' },
        fold('rows', `到期目标 ${d.rows.length} 个`),
        fold('shifts', `已发布班次 ${d.shifts.length} 个`),
        d.changes.length > 0 && fold('moves', `计划调整 ${d.changes.length} 次`),
        d.withdrawn.length > 0 && fold('gone', `已撤出目标 ${d.withdrawn.length} 个`)
      ),
      more === 'rows' && h('section', { class: 'panel' },
        h(U.List<Row & { id: Id }>, {
          view: 'analysis.rows',
          unit: '个目标',
          file: '到期目标',
          label: '到期目标',
          rows: d.rows.map((r) => ({ ...r, id: r.targetId })),
          to: (r) => ['target', r.id],
          empty: h(C.Empty, { title: '暂无到期目标' }),
          cols: [
            { key: 'name', label: '交付目标', must: true, by: (r) => r.name, render: (r) => h(C.Name, { to: ['target', r.id] }, r.name) },
            { key: 'first', label: '首次计划', width: '200px', text: (r) => r.first },
            { key: 'actual', label: '实际发布', width: '200px', text: (r) => r.actual },
            { key: 'text', label: '兑现情况', width: '190px', by: (r) => r.text, render: (r) => h(C.Status, { text: r.text, t: r.kept ? 'ok' : 'bad' }) }
          ]
        })
      ),
      more === 'shifts' && h('section', { class: 'panel' },
        h(U.List<AnalysisView['shifts'][number]>, {
          view: 'analysis.shs',
          unit: '个班次',
          file: '已发布班次',
          label: '已发布班次',
          rows: d.shifts,
          to: (k) => ['shift', k.id],
          empty: h(C.Empty, { title: '暂无已发布班次' }),
          cols: [
            { key: 'name', label: '班次', must: true, by: (k) => k.name, render: (k) => h(C.Name, { to: ['shift', k.id] }, k.name) },
            { key: 'planned', label: '计划发布日', width: '170px', by: (k) => k.planned, render: (k) => say.dateW(k.planned) },
            { key: 'on', label: '实际发布日', width: '170px', by: (k) => k.on, render: (k) => say.dateW(k.on) },
            { key: 'n', label: '交付目标数', width: '124px', align: 'right', num: true, by: (k) => k.n },
            {
              key: 'ok',
              label: '发布情况',
              width: '120px',
              by: (k) => (k.ok ? '按时发布' : '延后发布'),
              render: (k) => h(C.Status, { t: k.ok ? 'ok' : 'late', text: k.ok ? '按时发布' : '延后发布' })
            }
          ]
        })
      ),
      more === 'gone' && h('section', { class: 'panel' },
        h(U.List<AnalysisView['withdrawn'][number]>, {
          view: 'analysis.gone',
          unit: '个目标',
          file: '已撤出目标',
          label: '已撤出目标',
          rows: d.withdrawn,
          to: (r) => ['target', r.id],
          cols: [
            { key: 'name', label: '交付目标', must: true, by: (r) => r.name, render: (r) => h(C.Name, { to: ['target', r.id] }, r.name) },
            { key: 'reason', label: '撤出原因', width: '360px', text: (r) => r.reason }
          ]
        })
      ),
      more === 'moves' && h('section', { class: 'panel' },
        h(U.List<AnalysisView['changes'][number] & { id: string }>, {
          view: 'analysis.mvs',
          unit: '次',
          file: '计划调整',
          label: '计划调整',
          rows: d.changes.map((c, i) => ({ ...c, id: i + c.targetId })),
          to: (c) => ['target', c.targetId],
          cols: [
            { key: 'target', label: '交付目标', must: true, by: (c) => c.target, render: (c) => h(C.Name, { to: ['target', c.targetId] }, c.target) },
            { key: 'text', label: '计划变化', width: '200px', text: (c) => `${c.from} → ${c.to}`, render: (c) => h(C.Diff, { from: c.from, to: c.to }) },
            { key: 'reason', label: '原因', width: '260px', text: (c) => c.reason },
            { key: 'on', label: '调整日期', width: '110px', by: (c) => c.on, render: (c) => say.date(c.on) },
            { key: 'by', label: '调整人', width: '140px', by: (c) => c.by }
          ]
        })
      )
    ),
  ];
}
U.page('analysis', { title: '分析', wide: false, render: () => (U.route().params.id === 'people' ? h(People, { key: 'people' }) : h(Analysis, null)) });
