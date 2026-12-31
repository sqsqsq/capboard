// 排期：产品期望、最早能到、现在计划三样摆在一起，挑几条一起排。抽屉（排期、排序）在 version-forms.js。
import { store } from '../ui/store.ts';
import { say, sp } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Id } from '../../plan/types.ts';
import { UrgentText } from './demand-more.tsx';
import { Groups, findAct, ifCan, isMine, managesAny, targetActs, trainOrder } from './version.tsx';
import { given, type PlanTarget } from './types.ts';

const C = U.C, { h, icon, cx } = U;
const VIEWS = [['', '待处理'], ['unplanned', '未排期'], ['dispute', '与期望不符'], ['noexpect', '未设置期望'], ['late', '预计延期'], ['all', '全部目标']];
const warn = (t: PlanTarget) => t.compare.tone === 'warn', late = (t: PlanTarget) => t.fit.code === '赶不上';
// 哪些算哪一类由 core 分；“待处理”是未排期、与期望不符、预计延期三类合起来
const kinds = (trainIds: Id[]) => {
  const ids = (only: string) => q.plan({ only, trainIds }).rows.flatMap((r) => r.targets.map((t) => t.id)),
    k: Record<string, Id[]> = { unplanned: ids('unplanned'), dispute: ids('dispute'), noexpect: ids('noexpect'), late: ids('late') };
  k[''] = [...k.unplanned, ...k.dispute, ...k.late];
  return (v: string) => (t: PlanTarget) => v === 'all' || (k[v] || k['']).includes(t.id);
};

// 这一条现在怎么样：先说赶不赶得上，再说和期望差多少。都对得上就不啰嗦
const cl = (x: string) => x && x.split(/(?<=[，；])/).map((p, i) => h('span', { key: i, class: 'ver-cl' }, U.whole(p)));
const Now = ({ t }: { t: PlanTarget }) => {
  const why = cl(t.fit.text.split('：').slice(1).join('：'));
  if (late(t)) return [h(C.Status, { text: t.fit.word, tone: 'bad' }), h('div', { class: 'cap ver-ind' }, why)];
  if (warn(t)) return h(C.Status, { t: 'warn', wrap: true, text: cl(t.compare.text) });
  if (!t.plan)
    return t.earliest
      ? h('span', { class: 'mut' }, t.oldExpect ? '产品期望待重新确认' : cl(t.compare.text))
      : h('span', { class: 'mut' }, cl(t.fit.text.split('，').slice(1).join('，') || t.compare.text));
  return [
    h(C.Status, { text: t.fit.word, tone: t.fit.tone }),
    (why || t.compare.code === '已说好') && h('div', { class: 'cap ver-ind' }, t.compare.code === '已说好' ? U.whole(t.compare.text) : why)
  ];
};

function Plan() {
  const [view, setView] = U.useQuery('only', ''),
    S = U.useTrains('plan'),
    [text, setText] = U.useQuery('q', '');
  const all = q.plan({ trainIds: S.ids }),
    d = text ? q.plan({ trainIds: S.ids, text }) : all,
    of = kinds(S.ids),
    hit = of(view),
    flat = d.rows.flatMap((r) => r.targets);
  const rows = d.rows.map((r) => ({ ...r, targets: r.targets.filter(hit) })).filter(
    (r) => r.targets.length || (view === 'all' && r.missing)
  );
  const favs = U.useFilters('plan', ['only', 'q'], { see: S });
  const seen = rows.flatMap((r) => r.targets.filter((t) => isMine(t.trainId)).map((t) => t.id)),
    { sel: picked, setSel, note, bulk } = U.useSel({
      view: 'plan', unit: '个目标', rows: seen.map((id) => ({ id })), name: say.target,
      every: Object.values(store.state.targets).filter((t) => !t.withdrawn && !t.released && isMine(t.trainId))
    });
  const some = U.usePages('plan', rows, '条需求', { by: JSON.stringify([view, text, S.ids]) });
  // 一个目标都还没有：不说“均已排期”
  if (!all.rows.length && !Object.keys(store.state.targets).length)
    return [
      h(C.Head, { crumb: '排期', say: '暂无交付目标', sub: '需求选择交付火车后，会成为一个交付目标，在此安排到具体班次。' }),
      h('section', { class: 'panel' },
        Object.keys(store.state.trains).length
          ? h(C.Empty, { title: '先提出需求', action: h(C.Act, { type: 'demand.create', payload: {}, pri: true, icon: 'plus' }, '提需求') },
            '填写需求名称并选择交付火车，RR 可在封版前关联。'
          )
          : h(C.Empty, { title: '先新建一列火车', action: h(C.Act, { type: 'train.add', payload: {}, pri: true, icon: 'plus' }, '新建火车') },
            '有了火车和班次，需求才能排期。'
          )
      )
    ];
  const nth = trainOrder().ids,
    mgr = managesAny(),
    here = some.rows.flatMap((r) => r.targets.filter((t) => isMine(t.trainId)).map((t) => t.id)); // 表头只管这一页
  const order = ifCan(findAct(all.acts, 'plan.order')),
    set = ifCan(findAct(all.acts, 'plan.set')),
    n = all.rows.flatMap((r) => r.targets).filter((t) => !t.plan && t.ready && isMine(t.trainId)).length,
    parts = all.line.split('，');
  const pick = (id: Id, on: boolean) => setSel(on ? [...picked, id] : picked.filter((x) => x !== id));
  return [
    h(C.Head, {
      crumb: '排期',
      say: parts.slice(0, 2).join('，'),
      sub: [parts.slice(2).join('，'), n > 0 && `${n} 个目标可排期`].filter(Boolean).join('；'),
      actions: [
        order && h(C.Act, { act: order, ...U.tip('排在前面的需求优先安排人力') }),
        set
          && given(set).items!.some((i) => isMine(store.state.targets[i.targetId]?.trainId))
          && h(C.Act, { act: set, pri: true, ...U.tip(`${S.text}中由我管理、尚未排期的目标全部列入，不受下方分类和关键词影响`) }, n > 0 ? `排期全部待排目标（${n} 个）` : '排期全部待排目标')
      ],
    }),
    favs.note,
    h('div', { class: 'bar ver-bar' }, h(C.Scope, { s: S }), h('span', { class: 'sp' }), h(C.Search, { value: text, onChange: setText, placeholder: '搜索需求、单号' })),
    h('div', { class: 'bar ver-bar' },
      h(C.Seg<string>, {
        label: '筛选目标',
        value: flat.length ? view : 'all',
        onChange: setView,
        options: (flat.length ? VIEWS : VIEWS.filter(([v]) => v === 'all')).map(
          ([v, label]) => ({ v, label, n: flat.filter(of(v)).length })
        )
      })
    ),
    note,
    h('section', { class: cx('panel ver-plan', !mgr && 'nock') },
      h('div', { class: 'list-h' }, favs.count(rows.reduce((n, r) => n + r.targets.length, 0), all.rows.reduce((n, r) => n + r.targets.length, 0), '个目标'), h('span', { class: 'sp' }), favs.menu),
      rows.length > 0 && h('div', { class: 'ver-pl-h' },
        h('span', null, '需求（按优先顺序）'),
        mgr && !here.length && h('span', null),
        mgr
          && here.length > 0
          && h(C.Check, {
            hide: true,
            label: '选择本页全部',
            checked: here.every((i) => picked.includes(i)),
            some: picked.length > 0,
            onChange: (on) => setSel(on ? [...new Set([...picked, ...here])] : picked.filter((i) => !here.includes(i)))
          }),
        h('span', null, '交付目标'),
        h('span', null, '产品期望'),
        h('span', null, h('span', { class: 'term', ...U.tip('按当前人力和依赖关系估算的最早可交付班次') }, '最早可排')),
        h('span', null, '当前计划'),
        h('span', null, '按期情况'),
        h('span', null, '各组接单情况')
      ),
      some.rows.map((r) => h('div', { key: r.demandId, class: 'ver-pl', role: 'group', 'aria-label': r.name },
        h('div', { class: 'ver-pl-d' },
          h('span', { class: 'num', ...U.tip(`优先顺序第 ${nth.indexOf(r.demandId) + 1} 位`) }, nth.indexOf(r.demandId) + 1),
          h('div', null,
            h(C.Name, { to: ['demand', r.demandId] }, r.name),
            h('div', { class: 'cap' }, h(UrgentText, { id: r.demandId }), r.rrText)
          )
        ),
        h('div', null,
          r.targets.map((t) => {
            const exp = t.expect, best = t.study.shiftId || (t.cand && t.cand.shiftId), same = t.plan && best === t.plan.shiftId;
            return h('div', { key: t.id, class: cx('ver-pl-r', picked.includes(t.id) && 'sel') },
              mgr && (
                isMine(t.trainId)
                  ? h(C.Check, { hide: true, label: `选择：${t.name}`, checked: picked.includes(t.id), onChange: (on) => pick(t.id, on) })
                  : h('span', null)
              ),
              h('div', { class: 'ver-tn', 'data-t': t.color },
                h('i', { class: 'sw' }),
                h('div', null,
                  h(C.Name, { to: ['target', t.id], class: 'ver-plain' }, t.content === t.demand ? t.train : t.content),
                  t.content !== t.demand && h('div', { class: 'cap' }, t.train)
                )
              ),
              h('span', { class: 'num' },
                exp ? exp.short || say.date(exp.date)
                  : t.oldExpect ? h('span', { class: 't-warn', ...U.tip(t.oldExpect.text) }, '待重新确认')
                  : h('span', { class: 'cap' }, '未设置')
              ),
              h('span', { class: cx('num', same && 'cap') }, best ? store.state.shifts[best].no : h('span', { class: 'cap' }, '待估算')),
              h('span', { class: 'num' }, t.plan ? h('b', null, t.plan.short) : h('span', { class: 'ver-un' }, '未排期')),
              h('div', null, h(Now, { t })),
              h('div', { class: 'ver-rg' }, h(Groups, { t })),
              h('div', { class: 'ar' }, targetActs(t))
            );
          }),
          !r.targets.length && h('p', { class: 'mut ver-pl-no' }, '未设置交付目标。', h(C.Go, { to: ['demand', r.demandId] }, '前往设置'))
        )
      )),
      !rows.length && (
        text
          ? h(C.Empty, { title: sp(`没有匹配“${text}”的交付目标`), action: flat.length > 0 && h(C.Btn, { onClick: () => setView('all') }, '在全部目标中查找') }, sp(`查找范围：${S.text}，${VIEWS.find(([v]) => v === view)?.[1] ?? '待处理'}`))
          : h(
            C.Empty,
            {
              title: view === '' ? '暂无待处理的交付目标' : '暂无符合条件的交付目标',
              action: flat.length > 0 && h(C.Btn, { onClick: () => setView('all') }, '查看全部目标')
            },
            '新增的交付目标须排期时，将在此显示。'
          )
      ),
      some.pager
    ),
    view === ''
      && rows.length > 0
      && flat.length > flat.filter(hit).length
      && h('p', { class: 'ver-pl-f' },
        h('button', { type: 'button', class: 'go', onClick: () => setView('all') },
          `其余 ${flat.length - flat.filter(hit).length} 个目标暂无需处理，查看全部`,
          icon('right', 12)
        )
      ),
    h(C.Bulk, bulk,
      h(C.Act, { type: 'plan.set', payload: { items: picked.map((targetId) => ({ targetId })) }, sm: true, pri: true },
        `批量排期（${picked.length} 个）`
      )
    ),
  ];
}
U.page('plan', { title: '排期', render: () => h(Plan, null) });
