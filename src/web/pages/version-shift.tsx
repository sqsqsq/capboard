// 一个班次：站点线、交付内容、人和测试、部件版本、改动记录。
import { store } from '../ui/store.ts';
import * as B from '../../plan/base.ts';
import { say } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Id } from '../../plan/types.ts';
import type { Kids, Todo } from '../ui/kit.tsx';
import {
  Groups, NotFound, badText, findAct, ifCan, inHand, isMine, lackOf, mapOf, mayRun, myLevel, relabel, targetActs, warnText
} from './version.tsx';
import { offText, releaseResult, shiftActs, ShipList, shiftedText } from './version-more.tsx';
import type { ShiftPage, TargetRow } from './types.ts';

const C = U.C, { h, cx } = U;
type Full = ShiftPage['full'];
type Comp = ShiftPage['comps'][number];
type Worker = ShiftPage['people'][number];

// 封版以后、发布以前：还没定上不上车的
export const todoOf = (d: ShiftPage): TargetRow[] | null => (
  !d.releasedOn && store.today() >= d.seal
    ? d.groups.filter((x) => ['late', 'dev', 'open', 'merged'].includes(x.key)).flatMap((x) => x.items)
    : null
);
const live = (t: TargetRow) => !t.boarded && !t.actual && !t.withdrawn;
// 几段怎么分：赶不上、有风险、开发没做完、做完了没登记合入、已合入、已上车……空的不出现
type Part = [key: string, title: string, items: TargetRow[]];
const split = (d: ShiftPage): Part[] => {
  const G = (k: string) => (d.groups.find((x) => x.key === k) || { items: [] }).items,
    open = [...G('dev'), ...G('open')],
    risk = open.filter((t) => t.fit.code === '有风险'),
    rest = (k: string) => G(k).filter((t) => !risk.includes(t));
  // 这两组分几种情况，叫法由核心给
  const said = (k: string): Part => [k, d.groups.find((x) => x.key === k)?.title || '', G(k)];
  const todo = todoOf(d), wish = said('wish'), moved = said('moved');
  if (todo)
    return ([
      wish,
      ['todo', '待确认上车', todo],
      ['missed', '未上车，后续班次待定', G('missed')],
      ['board', '已上车', G('board')],
      moved,
      ['early', '可提前至本班次', G('early')]
    ] as Part[]).filter((x) => x[2].length);
  return ([
    wish,
    ['late', '预计延期', G('late')],
    ['risk', '有风险', risk],
    ['dev', '开发未完成', rest('dev')],
    ['open', '合入待确认', rest('open')],
    ['merged', '代码已合入，待确认上车', G('merged')],
    ['missed', '未上车，后续班次待定', G('missed')],
    ['board', '已上车', G('board')],
    ['done', '本班次已交付', G('done')],
    moved,
    ['carry', '预计由更早班次延期至本班次', G('carry')],
    ['early', '可提前至本班次', G('early')],
  ] as Part[]).filter((x) => x[2].length);
};
const reason = (t: TargetRow) => {
  const r = t.risks.find((x) => x.tone === 'bad') || t.risks[0], s = t.fit.text.split('：').slice(1).join('：');
  return t.missed && live(t) ? t.missed.text : s || (r ? `${r.title}：${r.text}` : '');
};
// 各组那一列已经写了谁没回、晚几天，这里不再说一遍
const rrRisk = (t: TargetRow) => (t.fit.code === '没有 RR' ? t.risks.find((r) => r.code === '没有 RR') : null);
// 冒号后面又说了一遍同一个状态，前面那个不写
const why = (t: TargetRow) => {
  const s = rrRisk(t)?.text || reason(t) || t.step.word;
  return /^((设计|开发|测试)(、|待接单，?))+$/.test(s) && (t.groups || []).length
    ? ''
    : s.replace(/，晚 \d+ 天$/, '').replace(/^(待[^，：]+)：(?=.*\1)/, '').replace(/^(测试已退回，待确认返修)，/, '$1：');
};
// 说明只露两行，截止日的日期放悬停，免得截掉“晚几天”
const Why = ({ s }: { s: string }) => {
  const x = s.replace(/截止日（[^）]*）(?=\s?\d+ 天)/g, '截止日 ');
  return x === s ? h(C.Clip, { class: 'mut ver-why' }, s) : h('span', { class: 'l2 mut ver-why', ...U.tip(s) }, x);
};
function Contents({ d }: { d: ShiftPage }) {
  const [sel, setSel] = U.useKeep<Id[]>('sel', []),
    groups = split(d),
    mgr = isMine(d.trainId),
    ids = groups.filter((x) => x[0] !== 'wish').flatMap((x) => x[2]).filter(live).map((t) => t.id),
    picked = sel.filter((i) => ids.includes(i));
  const flat = d.releasedOn || groups.every((x) => ['todo', 'missed', 'done', 'board', 'moved'].includes(x[0])); // 封版以后只剩上不上车，不摆各组那一列
  if (!groups.length && store.state.shifts[d.id].off)
    return h('section', { class: 'panel' }, h(C.Empty, { title: '本班次不发车，不安排交付内容' }, mgr && '需要发布时，在“更多”中选择恢复发车，再安排交付目标。'));
  if (!groups.length)
    return h('section', { class: 'panel' },
      h(C.Empty, { title: '暂无交付计划', action: d.releasedOn || !mgr || d.state === '不再发版' ? null : h(C.Btn, { href: '#/plan' }, '排期') },
        d.releasedOn ? '本次发布不含交付内容。' : d.state === '不再发版' ? '火车已归档，不再发布。如需使用，请先恢复。' : mgr ? '可安排未排期的目标，或调整其他班次的计划。' : '完成排期后，将在此显示交付内容。'
      )
    );
  return [
    h('section', { class: 'panel ver-g' },
      h('div', { class: cx('ver-r ver-rh', !mgr && 'nock', flat && 'nog'), 'aria-hidden': 'true' },
        mgr && h('span', null),
        h('span', null, '需求'),
        h('span', null, '状态'),
        h('span', null, '说明'),
        !flat && h('span', null, '各组接单情况'),
        h('span', null)
      ),
      groups.map(([key, title, items]) => h('div', { key, role: 'group', 'aria-label': title },
        h('h3', null,
          key === 'merged' ? h(C.Terms, { text: title }) : title,
          h('span', { class: 'cap num' }, `${items.length} 个目标`),
          ['board', 'done'].includes(key) && h(ShipList, { id: d.id }),
          key === 'early' && h('span', { class: 'cap' }, '计划不会自动提前'),
          key === 'wish' && h('span', { class: 'cap' }, d.groups.find((x) => x.key === 'wish')!.note)
        ),
        items.map((t) => {
          const risk = t.risks.find((r) => r.act),
            can = mgr && live(t) && !['moved', 'wish'].includes(key),
            done = ['done', 'board', 'moved'].includes(key),
            end = d.settle && d.settle[t.id];
          return h('div', { key: t.id, class: cx('ver-r', !mgr && 'nock', flat && 'nog', picked.includes(t.id) && 'sel') },
            mgr && (
              can
                ? h(C.Check, {
                  hide: true,
                  label: `选择：${t.name}`,
                  checked: picked.includes(t.id),
                  onChange: (on) => setSel(on ? [...picked, t.id] : picked.filter((x) => x !== t.id))
                })
                : h('span', null)
            ),
            h('div', { class: 'ver-rn' },
              h(C.Name, { to: ['target', t.id] }, t.content),
              h('span', { class: 'cap' },
                t.demand === t.content ? t.rr || (t.kind !== '需求' ? t.kind : rrRisk(t) ? '' : '未关联 RR') : t.demand
              )
            ),
            key === 'wish' ? h(C.Status, { text: '未排期', t: 'open' })
              : key === 'done' ? h(C.Status, { text: '已发布' })
              : key === 'moved' ? h(C.Status, { text: end ? end.text.replace('未上车，', '') : '未上车', t: 'late' })
              : key === 'board' ? h(C.Status, { text: '已上车' })
              : key === 'missed' ? h(C.Status, { text: '未上车', t: 'late' })
              : key === 'todo' ? h('span', null, h(C.Status, t.merged ? { text: '代码已合入', t: 'ok' } : { text: t.mergeText, t: 'open' }))
              : h('span', null,
                h(C.Status, { text: t.fit.word, tone: t.fit.tone }),
                key === 'carry' && t.plan && h('span', { class: 'cap ver-ind' }, `计划 ${t.plan.short}`)
              ),
            h(Why, {
              s: key === 'wish' ? (t.ready ? '已派发的组均已接单，可排期' : '')
                : key === 'moved' ? (t.missed ? t.missed.reason || t.missed.text : '')
                : done ? [
                  key === 'done' && shiftedText(t.id),
                  t.openTasks ? `仍有 ${t.openTasks} 项任务未完成，继续占用人力` : t.gap && t.gap.days > 0 && t.gap.text
                ]
                  .filter(Boolean)
                  .join('；')
                : key === 'todo' ? reason(t) || t.step.word
                : why(t)
            }),
            !flat && (done || key === 'todo' ? h('span', null) : h('div', { class: 'ver-rg' }, h(Groups, { t }))),
            h('span', { class: 'ar' },
              live(t) && !['moved', 'done', 'board'].includes(key) && targetActs(t, risk && risk.act, !!rrRisk(t) || key === 'missed')
            )
          );
        })
      ))
    ),
    h(C.Bulk, { n: picked.length, unit: '个目标', onClear: () => setSel([]) },
      h(C.Act, { type: 'plan.set', payload: { items: picked.map((targetId) => ({ targetId })) }, sm: true }, '调整计划'),
      h(C.Act, { type: 'target.merge', payload: { targetIds: picked.filter((i) => !groups.some((g) => g[2].some((t) => t.id === i && t.merged))) }, sm: true, pri: true },
        '登记合入'
      )
    ),
  ];
}

// 全量测试还差什么：底座给现成的字，页面不自己算；空的就是都安排好了
const owe = (f: Full) => (f.short! > 0.05 ? say.sp(`尚缺${say.fullSay(f).split('，尚缺')[1]}`) : f.noPeople ? '负责组已确定，待分配人员' : '');
function People({ d }: { d: ShiftPage }) {
  const f = d.full, today = store.today(), act = f.act;
  const now = d.people.map((p) => ({ ...p, cur: p.items.filter((i) => i.to >= today) })),
    busy = now.filter((p) => p.cur.length),
    rest = now.length - busy.length;
  return [
    f.need > 0 || f.rows.length > 0 ? h('section', { class: 'panel ver-full' },
      h('div', { class: 'ver-full-h' },
        h('div', { class: 'sp' },
          h('h3', null, h(C.Term, { k: '全量测试' }), '，', f.dates),
          !f.past && h(C.Status, { text: owe(f) || '已全部安排', t: owe(f) ? (f.soon === false ? 'open' : 'warn') : 'ok' })
        ),
        act && !d.releasedOn && h(C.Act, { act })
      ),
      h('div', { class: 'ver-full-n' },
        h('span', null, '共需', h('b', { class: 'num' }, f.need), '人天'),
        h('span', null, f.past ? '已分到组' : '已安排', h('b', { class: 'num' }, f.short! > 0.05 ? B.num(f.need - f.short!) : f.arranged), '人天')
      ),
      h('ul', { class: 'ver-ul' },
        f.rows.map((r) => h('li', { key: r.groupId + r.kind }, h('span', { class: 'mut' }, r.kind), h('span', null, r.text)))
      ),
      f.clash.length > 0 && h('div', { class: 'panel-f' }, f.clash.map((x) => h('div', { key: x.id }, x.text)))
    )
      : d.testDays > 0 ? h('section', { class: 'panel pad ver-full-0' },
        h('p', { class: 'sp mut' },
          h(C.Term, { k: '全量测试' }),
          ` ${f.dates}，${d.testDays} 天。${d.releasedOn ? '未填写测试工作量。' : '测试工作量未填写，暂不需要安排人员。'}`
        ),
        !d.releasedOn && isMine(d.trainId) && h(C.Act, { type: 'shift.edit', payload: { shiftId: d.id }, sm: true }, '编辑班次')
      )
      : h('section', { class: 'panel pad mut' }, '本班次不安排全量测试。'),
    h(C.Sec, { title: '本班次投入人员', note: rest > 0 ? `另有 ${rest} 人的任务已完成` : '' },
      h('section', { class: 'panel' },
        h(U.List<Worker & { cur: Worker['items'] }>, {
          view: 'shift.people',
          unit: '人',
          file: '本班次投入人员',
          label: '本班次投入人员',
          rows: busy,
          to: (p) => ['person', p.id],
          empty: h(C.Empty, { title: '暂无投入人员' }, d.count.total ? '任务待分配，或均已完成。' : '本班次暂无交付计划。'),
          cols: [
            {
              key: 'name',
              label: '人员',
              width: '150px',
              must: true,
              by: (p) => p.name,
              text: (p) => `${p.name}（${p.group}）`,
              render: (p) => [h(C.Name, { to: ['person', p.id] }, p.name), h('div', { class: 'cap' }, p.group)]
            },
            {
              key: 'w',
              label: '本班次的任务',
              text: (p) => p.cur.map((i) => `${i.name}，每天 ${i.ratio}%，${say.range(i.from, i.to)}`).join('；'),
              render: (p) => h('ul', { class: 'ver-ws' },
                p.cur.map((i) => h('li', { key: i.id },
                  h('span', { class: 'cut' }, i.demand && !i.name.includes(i.demand) ? `${i.demand} · ${i.name}` : i.name),
                  i.shared && h(C.Tag, { tip: `同时用于 ${i.shift}，人力只计一次` }, '共用'),
                  h('span', { class: 'cap num' }, `每天 ${i.ratio}%，${say.range(i.from, i.to)}`)
                ))
              )
            },
            {
              key: 'busy',
              label: '全部任务合计负载',
              width: '230px',
              text: (p) => p.busy.text,
              render: (p) => h(C.Status, {
                text: p.busy.text,
                t: ({ bad: 'bad', warn: 'same', ok: 'ok', idle: 'open' } as Record<string, string | undefined>)[p.busy.tone],
                wrap: true
              })
            },
          ],
        })
      )
    ),
  ];
}

// 一个部件一行：选了哪个版本、和哪几班是同一份、代码最晚哪天好。没选版本的也列着
function Versions({ d }: { d: ShiftPage }) {
  const map = ifCan(findAct(d.acts, 'version.map')),
    no = NotFound(),
    imp = no !== null && inHand(d.trainId) && ifCan(findAct(d.acts, 'import.version')),
    n = d.comps.length,
    none = d.comps.filter((x) => !x.chosen).length,
    // 未定号的规划拿去 DevOps 查不出来
    real = d.comps.some((x) => x.chosen && !x.draft),
    srs = (x: Comp) => ((d.versions || []).find((v) => v.versionId === x.versionId) || { srs: [] }).srs;
  return h('section', { class: 'panel ver-vers' },
    n > 0 && h('div', { class: 'panel-h' },
      h('h3', null, `本班次共 ${n} 个部件`),
      h('span', { class: 'cap' }, none === n ? `版本${n > 1 ? '均' : ''}待选择，不影响分工和接单` : none ? `${none} 个部件的版本待选择` : '版本均已选择'),
      h('span', { class: 'sp' }),
      imp && real && (no ? h(C.Btn, { sm: true, why: no }, '按部件版本引入') : h(C.Act, { act: imp, sm: true }, '按部件版本引入')),
      map && h(C.Act, { act: map, sm: true })
    ),
    h(U.List<Comp & { id: Id }>, {
      view: 'shift.vers',
      unit: '个部件',
      file: '部件版本',
      label: '部件版本',
      rows: d.comps.map((x) => ({ ...x, id: x.componentId })),
      empty: h(C.Empty, { title: '暂未选择部件', action: map && h(C.Act, { act: map }, '选择部件版本') },
        no === '' ? '未选择时也可排期。选择版本后，可查询 DevOps，核对是否有遗漏的需求。' : '未选择时也可排期。选择版本后，可查看与其他班次的共用情况。'
      ),
      expand: (x) =>
        srs(x).length > 0 && h('ul', { class: 'ver-ul' },
          srs(x).map((r) => h('li', { key: r.no },
            h('span', { class: 'code' }, r.no),
            h('span', null,
              h(C.Name, { to: ['sr', r.no], class: 'ver-plain' }, r.name),
              r.demand && r.demand !== r.name && h('span', { class: 'cap' }, `　${r.demand}`)
            )
          ))
        ),
      cols: [
        {
          key: 'name',
          label: '部件版本',
          must: true,
          by: (x) => x.name,
          text: (x) => [x.name, store.state.versions[x.versionId ?? '']?.no ?? '未选择'].join(' '),
          render: (x) => [
            h(C.Part, { id: x.componentId, versionId: x.versionId }),
            h('div', { class: 'cap' }, [x.project, x.guess && `预计 ${x.guess}`, x.was && `发布时为 ${x.was}`].filter(Boolean).join('，')),
            x.check && !x.draft && h('div', { class: 'cap', ...U.tip(x.check.text) }, h(C.Status, { text: x.check.word, tone: x.check.tone })),
            ifCan(x.settle) && h(C.Act, { act: x.settle!, sm: true, quiet: !x.draft }),
            h(C.TwinNote, { componentId: x.componentId, versionId: x.versionId })
          ]
        },
        {
          key: 'o',
          label: '共用班次',
          width: '250px',
          text: (x) => x.others.map((o) => say.shift(o.shiftId, 'short')).join('、'),
          render: (x) => (
            x.others.length
              ? h('div', null,
                h('div', { class: 'ver-tags' }, x.others.map((o) => h(C.ShiftTag, { key: o.shiftId, id: o.shiftId, to: true }))),
                h('div', { class: 'cap' }, '工作量只计一次')
              )
              : h('span', { class: 'mut' }, x.chosen ? '仅本班次使用' : '')
          )
        },
        {
          key: 'by',
          label: '代码就绪截止日',
          width: '200px',
          by: (x) => x.codeBy,
          render: (x) => [
            h('span', { class: 'nw' }, say.dateW(x.codeBy)),
            h('div', { class: 'cap' }, x.lead ? `封版前 ${x.lead} 个工作日` : '封版当天')
          ]
        },
        {
          key: 'n',
          label: '已管理 SR',
          head: h('span', null, '已管理 ', h(C.Term, { k: 'SR' })),
          width: '120px',
          by: (x) => srs(x).length,
          align: 'right',
          render: (x) => (srs(x).length ? `${srs(x).length} 个` : h('span', { class: 'mut' }, '无'))
        },
      ],
    }),
    (d.undecided > 0 || d.outs.length > 0) && h('div', { class: 'panel-f r' },
      h('span', null, [
        d.undecided > 0 && `按部件版本查得的 SR 中，还有 ${d.undecided} 项未定`,
        d.outs.length > 0 && `${d.outs.length} 项不计入本班次`
      ].filter(Boolean).join('；')),
      h('span', { class: 'sp' }),
      imp && !no && h(C.Act, { act: { ...imp, payload: { ...imp.payload, now: true } }, sm: true }, d.undecided > 0 ? '继续处理' : '调整')
    ),
    d.outs.length > 0 && h('details', { class: 'panel-f' },
      h('summary', null, '查看不计入本班次的 SR'),
      h('ul', { class: 'ver-ul' },
        d.outs.map((r) => h('li', { key: r.no },
          h('span', { class: 'code' }, r.no),
          h('span', null, r.name, h('span', { class: r.stale ? 't-warn' : 'cap' }, `　${r.rrNo}，${r.text}`))
        ))
      )
    ),
    no
      && imp
      && real
      && h('div', { class: 'panel-f r' }, h('span', null, no), h('span', { class: 'sp' }), h(C.Go, { href: '#/import' }, '前往引入'))
  );
}

// 主按钮跟着这一班走到哪：版本没选齐先选版本，研发中记合入，封版当天起定上车，到发布日确认发布。到了发布日还没定完的，“确认发布”也露在旁边
const mergeAct = (d: ShiftPage): Todo | null => (
  d.board.rows.some((r) => !r.merged) ? { type: 'target.merge', label: '登记合入', payload: { shiftId: d.id } } : null
);
const mainAct = (d: ShiftPage): Todo | null | undefined => {
  const today = store.today(), lv = myLevel(), f = d.full, a = (t: string) => findAct(d.acts, t);
  if (d.releasedOn) return null;
  if (lv === 3 && f.act && f.short! > 0.05) return f.act;
  if (!mayRun(d.trainId)) return null;
  if (today >= d.release && !todoOf(d)!.length) return a('shift.release');
  if (today >= d.seal) return todoOf(d)!.length ? a('shift.board') : null;
  return (lackOf(d) && mapOf(d)) || mergeAct(d);
};

function Shift({ id, tab = '' }: { id: Id; tab?: string }) {
  U.useLogs('shift', id);
  const d = q.shift(id), today = store.today();
  if (!d) return h(C.Empty, { title: '班次不存在', action: h(C.Btn, { href: '#/version' }, '查看全部班次') }, '该班次可能已被删除。');
  const n = d.count,
    main = store.state.shifts[id].off ? null : mainAct(d),
    also = main && (
      main.type === 'version.map' ? mergeAct(d) : main.type === 'shift.board' && today >= d.release && findAct(d.acts, 'shift.release')
    ),
    lack = lackOf(d),
    mgr = mayRun(d.trainId),
    rows = d.groups.filter((x) => !['wish', 'carry', 'early', 'moved'].includes(x.key)).flatMap((x) => x.items),
    // 一个目标都没有、又过了发布日：多半是没发，和“确认发布”并排摆
    skip = main && main.type === 'shift.release' && !rows.length ? findAct(shiftActs(id), 'shift.off') : null,
    wish = (d.groups.find((x) => x.key === 'wish') || { items: [] }).items,
    merged = rows.filter((t) => t.merged || t.boarded || t.actual).length;
  const rest = d.acts.filter((a) => ![main, also].some((x) => x && x.type === a.type)),
    order = (
      mgr ? ['shift.edit', 'version.map', 'import.version', 'source.refresh', 'full.set', 'shift.board', 'shift.release', 'shift.remove']
        : myLevel() === 3 ? ['full.set']
        : []
    )
      .map((t): Todo | undefined => findAct(rest, t))
      .filter((a): a is Todo =>
        !!a
        && !(a.type === 'import.version' && NotFound() !== '')
        && (U.can(a.type, a.payload).ok || (mgr && ['shift.remove', 'shift.release'].includes(a.type)))
      )
      .concat(mgr ? shiftActs(id).filter((a) => a.type !== skip?.type) : []),
    off = offText(id),
    { note } = store.state.shifts[id];
  const G = (k: string) => (d.groups.find((x) => x.key === k) || { items: [] }).items.length,
    up = G('board'),
    gone = G('missed'),
    moved = G('moved'),
    left = (todoOf(d) || []).length,
    after = d.state === '等确认发布' ? say.sp(`待确认发布，计划发布日 ${say.date(d.release)}`) : d.stateText;
  // 封版以前说赶不赶得上，封版以后说上了几项
  const lead: Kids = off ? '本班次不发车'
    : d.releasedOn ? [
      G('done') > 0 && `已交付 ${G('done')} 个目标`,
      d.released!.text,
      // 页签上的数含这些，页头要说得出差在哪
      rows.length > G('done') && `${rows.length - G('done')} 个目标未随本班次发布`,
      moved > 0 && `${moved} 个目标已改至其他班次`,
      !rows.length && !moved && '不含交付内容'
    ].filter(Boolean).join('，')
    : today >= d.seal && n.total + moved ? [
      [
        left > 0 && warnText(`${left} 个目标待确认上车`),
        up > 0 && `${up} 个已上车`,
        moved > 0 && `${moved} 个已改至其他班次`,
        gone > 0 && `${gone} 个未上车且后续班次待定`
      ]
        .filter(Boolean)
        .map((x, i) => [i > 0 && '，', x]),
      `；${after}`
    ]
    : [
      d.take && d.take.tone === 'bad' ? badText(d.take.text)
        : n.bad ? badText(`${n.bad} 个目标预计延期`)
        : n.risk ? warnText(`${n.risk} 个目标有风险`)
        : !n.total && wish.length ? `${wish.length} 个目标待排期`
        : d.line,
      `，${after}`
    ];
  const f = d.full, missT = !d.releasedOn && f.need > 0 && today <= d.testTo!;
  const tabs: [key: string, label: string, n: Kids][] = [
    ['', '交付内容', rows.length],
    ['people', '人员与测试', null],
    [
      'versions', '部件版本',
      lack
        ? h('span', { class: 'ver-lk', ...U.tip(lack) },
          h(C.Mark, { t: 'open', size: 12 }),
          d.comps.length ? `${d.comps.filter((x) => !x.chosen).length} 个待选择` : '待选择'
        )
        : d.comps.length
    ],
    ['log', '变更记录', d.logs.length]
  ];
  return [
    h(C.Head, {
      back: { label: '版本', to: ['version'] },
      obj: h('span', { class: 'ver-obj' }, h(C.Train, { color: d.color, name: d.train, shift: `· ${d.no}` })),
      crumb: [
        h(C.ByWhom, { id: d.trainId }),
        d.patch && h(C.Tag, { tone: 'dash' }, d.repairOf ? `补丁，修复 ${d.repairOf.name}${d.patchFor ? `，${d.patchFor}` : ''}` : '补丁'),
        d.custom && !d.patch && h(C.Tag, { tone: 'line' }, '日期单独设置')
      ],
      say: lead,
      sub: [off, d.releasedOn && releaseResult(id), note && `备注：${note}`].filter(Boolean).join(' · '),
      actions: [
        order.length > 0 && h(C.More, { acts: order.map(relabel) }),
        also && h(C.Act, { act: also }),
        skip && h(C.Act, { act: skip }),
        main && h(C.Act, {
          act: main,
          pri: main.type !== 'target.merge' || rows.some((t) => (t.acts || [])[0] && t.acts[0].type === 'target.merge')
        })
      ],
    }),
    h('section', { class: 'panel ver-top' },
      h(C.Stages, {
        k: d,
        color: d.color,
        today,
        above: {
          dev: n.total > 0 && h('span', { class: 'r' }, '已合入', h(C.Progress, { done: merged, total: rows.length, unit: '个目标' })),
          test: f.need > 0 && (
            missT
              ? f.past ? h('span', { class: 'cap' }, say.sp(`已分到组 ${B.num(f.arranged)} 人天`))
                : f.soon === false && owe(f) ? h('span', { class: 'cap', ...U.tip(owe(f)) },
                  `共需 ${f.need} 人天，${say.fullLack(f.short!) || '待分配人员'}`
                )
                : h(C.Status, {
                  text: !owe(f) ? `${f.need} 人天，已全部安排` : `共需 ${f.need} 人天，${say.fullLack(f.short!) || '待分配人员'}`,
                  t: owe(f) ? 'warn' : 'ok',
                  tip: owe(f)
                })
              : null
          )
        },
        under: { rel: d.released && d.released.text.includes('，') ? d.released.text.split('，').pop() : '' },
      })
    ),
    h(C.Tabs, {
      cur: tab,
      items: tabs.map(([k, label, c]) => ({ id: k, label, n: c || null, href: U.href('version/shift', { id, tab: k }) }))
    }),
    tab === 'people' ? h(People, { d })
      : tab === 'versions' ? h(Versions, { d })
      : tab === 'log' ? h('section', { class: 'panel pad' },
        d.logs.length ? h(C.Log, { rows: U.as.log(d.logs) }) : h(C.Empty, { title: '暂无变更记录' }, '排期、合入、上车和日期调整将记录在此。')
      )
      : h(Contents, { d }),
  ];
}
U.page('version/shift', {
  title: (p) => (p.id && store.state.shifts[p.id] ? say.shift(p.id) : '班次'),
  render: (p) => h(Shift, { id: p.id || '', tab: p.tab || '' })
});
