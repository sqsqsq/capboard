// 分析 · 人力投入：一段日子里人力用在哪、还剩多少。数由服务端按日期取（GET /report），这里换着看法排。
import { calc } from '../../plan/calc.ts';
import {
  amount, BASES, basisOf, DIMS, KINDS, linesOf, MEASURES, noFacts, NONE, noPast, pdOf, pivot, rowOf, RULES, spanName, spanState, sums, TYPES, valueOf, wordsOf, workOf,
  type Basis, type Cover, type Dim, type Fact, type FactKind, type Sums, type WorkType
} from '../../plan/report.ts';
import { say, sp } from '../../plan/say.ts';
import type { Day, Group, Id } from '../../plan/types.ts';
import type { ReportPage } from '../../server/report.ts';
import { API, pastDay } from '../client.ts';
import { U } from '../ui/base.tsx';
import type { ListCol } from '../ui/list.tsx';
import { act, store, useAsk } from '../ui/store.ts';
import '../ui/shell.tsx';
import { Fold } from './fold.tsx';
import './past-forms.tsx';
import { actsOf } from './team-people.tsx';

const { C, icon } = U;

/** 分析的两页共用的页签 */
export const AnalysisTabs = ({ cur }: { cur: '' | 'people' }) => (
  <C.Tabs cur={cur} items={[{ id: '', href: U.href('analysis'), label: '版本达成' }, { id: 'people', href: U.href('analysis', { tab: 'people' }), label: '人力投入' }]} />
);

/* ───── 统计期间 ───── */

type Unit = '' | 'q' | 'y';
interface Span { id: string; name: string; from: Day; to: Day }
const UNITS: { v: Unit; label: string }[] = [{ v: '', label: '月份' }, { v: 'q', label: '季度' }, { v: 'y', label: '年度' }];
const idOf = (unit: Unit, d: Day) => (unit === 'y' ? d.slice(0, 4) : unit === 'q' ? `${d.slice(0, 4)}Q${Math.ceil(+d.slice(5, 7) / 3)}` : d.slice(0, 7));
/** 工作日历里有的月份、季度、年度，从早到晚 */
export function spansOf(unit: Unit, range: { from: Day; to: Day }): Span[] {
  const out: Span[] = [];
  for (let d = `${range.from.slice(0, 7)}-01`; d <= range.to;) {
    const next = U.iso(U.day(d) + 32).slice(0, 7) + '-01', id = idOf(unit, d), end = [U.iso(U.day(next) - 1), range.to].sort()[0], was = out.at(-1), year = `${d.slice(0, 4)} 年`;
    if (was?.id === id) was.to = end;
    else out.push({ id, from: [d, range.from].sort()[1], to: end, name: unit === 'y' ? year : unit === 'q' ? `${year}第 ${id.slice(-1)} 季度` : `${year} ${+d.slice(5, 7)} 月` });
    d = next;
  }
  return out;
}

/* ───── 图 ───── */

const TONE: Record<WorkType, number> = { 研发: 1, 测试: 5, 返修: 4, 专项及临时事务: 3, 看板外支援: 7, 无可核实明细: 0 };
const ALL: WorkType[] = [...TYPES, '无可核实明细'];
const pd = (n: number) => pdOf(n).toLocaleString('zh-CN');
const has = (x: Sums) => ALL.filter((t) => pdOf(x.by[t]));
/** 一根条：各类投入占多长。top 是同一张图里最多的一行 */
const Mix = ({ x, top, none }: { x: Sums; top: number; none: boolean }) => {
  const on = has(x), text = on.map((t) => sp(`${t} ${pd(x.by[t])} 人天`)).join('，') || (none ? '今天以前无人力记录' : '没有已记录投入');
  return (<span class="rp-mix" role="img" aria-label={text} data-tip={text}>{on.map((t) => <i key={t} data-t={TONE[t]} style={{ width: `${(x.by[t] / top) * 100}%` }} />)}</span>);
};
const Legend = ({ types }: { types: WorkType[] }) => (<div class="rp-lg">{types.map((t) => <span key={t}><i class="sw" data-t={TONE[t]} />{t}</span>)}</div>);
/** 按月的趋势。每一段悬停、聚焦都能看到是多少，下面“按月”有同样的表。没有记录的月份写明，不画成 0 */
const Trend = ({ rows }: { rows: { id: string; name: string; sum: Sums; cover?: Cover }[] }) => {
  const top = Math.max(1, ...rows.map((r) => r.sum.done));
  return (<ul class="rp-tr">
    {rows.map((r) => (<li key={r.id}>
      <b class="num">{!r.cover?.past ? '' : noPast(r.cover) ? <span class="mut">{NONE}</span> : pd(r.sum.done)}</b>
      <div style={{ height: `${(r.sum.done / top) * 100}%` }}>
        {has(r.sum).reverse().map((t) => { const text = sp(`${r.name}${t} ${pd(r.sum.by[t])} 人天`); return <i key={t} data-t={TONE[t]} style={{ flexGrow: r.sum.by[t] }} role="img" aria-label={text} data-tip={text} />; })}
      </div>
      <span class="cap">{r.name.replace(/^.* 年 /, '')}</span>
    </li>))}
  </ul>);
};

/* ───── 页面 ───── */

/** 列设置各记各的 */
const VIEW: Record<Dim, string> = { 按组: 'group', 按项目: 'work', 按人员: 'person', 按工作类型: 'type', 按月: 'month' };
const WHAT: { v: string; label: string; test: (f: Fact) => boolean }[] = [
  { v: '', label: '全部状态', test: () => true },
  ...(['done', 'next', 'plan', 'odd'] as FactKind[]).map((k) => ({ v: k, label: KINDS[k], test: (f: Fact) => f[3] === k })),
  ...(['group', 'fixed'] as Basis[]).map((b) => ({ v: b, label: BASES[b], test: (f: Fact) => f[3] === 'done' && f[4] === b }))
];
const KEYS = ['unit', 'at', 'kind', 'groups', 'dim', 'pick', 'what', 'q', 'old'] as const;
const FACTS = '明细';
type Row = { id: string; name: string; sum: Sums; cover: Cover; at?: string };
type Line = { id: string; f: Fact; name: string; who: string; group: string; type: string; basis: string };

export function People() {
  const [unit, setUnit] = U.useQuery('unit'), [at] = U.useQuery('at'), [kind, setKind] = U.useQuery('kind'), [groupIds, setGroups] = U.useQuery('groups'), [dim] = U.useQuery('dim'), [pick] = U.useQuery('pick'), [what, setWhat] = U.useQuery('what'), [q, setQ] = U.useQuery('q'), [old, setOld] = U.useQuery('old');
  const s = store.state, today = store.today(), full = store.me().level >= 3;
  const spans = spansOf(unit as Unit, s.calendar.range), span = spans.find((x) => x.id === at) ?? spans.find((x) => x.id === idOf(unit as Unit, today)) ?? spans.at(-1)!;
  const groups = Object.values(s.groups), inKind = groups.filter((g) => !kind || g.kind === kind), chosen = groupIds.split(',').filter((id) => inKind.some((g) => g.id === id));
  const scope = chosen.length ? chosen : kind ? inKind.map((g) => g.id) : null;
  // 统计哪段日子、哪些组、按什么看、点进了哪一项，都是数据范围；明细的状态和关键词才是筛选。常用筛选整套存，少一样就还原不出同一个数
  const favs = U.useFilters('analysis.people', KEYS, { range: ['unit', 'at', 'kind', 'groups', 'dim', 'pick', 'old'], brief: ['pick', 'what', 'q'], valid: { groups: (id) => !!s.groups[id] } });
  const query = new URLSearchParams({ from: span.from, to: span.to, ...scope ? { groups: scope.join(',') } : {}, ...old ? { old } : {}, ...pastDay() ? { asOf: pastDay()!.day } : {} }).toString();
  const { page, wrong, retry } = useAsk<ReportPage>(`report?${query}`, true);
  const w = wordsOf(calc(s)), all = page && sums(s, page), scoped = scope ? (chosen.length ? say.join(chosen.map((id) => s.groups[id].name), 3) : `全部${kind}组`) : '整个部门';
  const { past = 0, kept = 0 } = page?.cover.all ?? {}, lost = !!page && noPast(page.cover.all), none = !!page && noFacts(page.cover.all);
  // 选中了一个人的，直接带过去；日子是当前期间里今天以前的
  const last = U.iso(U.day(today) - 1), on = { ...dim === '按人员' && pick && pick !== '-' ? { personIds: [pick] } : {}, ...page?.first && span.from < today ? { from: [span.from, page.first].sort()[1], to: [span.to, last].sort()[0] } : {} };
  const fixes = actsOf([['past.plan', on, '更正历史安排'], ['past.real', on, '更正实际投入']]).filter((a) => a.ok && !lost);
  const gap = store.filling(), wait = gap && gap.from <= span.to && gap.to >= span.from ? '部分记录正在整理，完成后自动更新。' : '';
  const since = wait + (page?.first ? sp(`最早的记录为 ${spanName(page.first, page.first).split('至')[0]}。`) : '看板尚未产生历史记录，记录从次日起自动生成。');
  const head = [
    <C.Head
      crumb="分析"
      say={!all ? '人力投入' : none ? sp(`${span.name}无可核实的人力记录`) : [sp(`${span.name}${kept ? `已记录投入 ${pd(all.done)}` : `${past ? '剩余期间' : ''}预计投入 ${pd(all.next)}`} 人天，`), sp(`可供部门使用 ${pd(all.cap - all.out)} 人天`)]}
      sub={sp(`${scoped}，${spanName(span.from, span.to)}${page && !none ? `。${spanState(page, say.date)}` : ''}`)}
      actions={page && [fixes.length > 0 && <C.More boxed label="更正历史" acts={fixes} />, <a class="btn" href={`${API}report/export?${query}`} download {...U.tip(sp(`${span.name}、${scoped}的整份报表，含各种查看方式和全部明细，不受下方状态、关键词影响`))}>导出本期报表</a>]}
    />,
    <AnalysisTabs cur="people" />,
    favs.note,
    <div class="bar">
      <C.Seg<string> label="统计周期" value={unit} onChange={(v) => { setUnit(v); U.setQuery({ at: '' }); }} options={UNITS} />
      <C.Select sm value={span.id} aria-label="统计期间" onChange={(v: string) => U.setQuery({ at: v === idOf(unit as Unit, today) ? '' : v })} options={spans.map((x) => ({ v: x.id, label: x.name }))} />
      <C.Seg<string> label="组类型" value={kind} onChange={(v) => { setKind(v); setGroups(''); }} options={[{ v: '', label: '全部类型' }, ...(['SE', '开发', '测试'] as Group['kind'][]).filter((k) => groups.some((g) => g.kind === k)).map((k) => ({ v: k, label: k }))]} />
      <U.GroupPick menu value={chosen} onChange={(l) => setGroups(l.join(','))} options={inKind.map((g) => ({ v: g.id, label: g.name }))} />
      <span class="sp" />
      {favs.home}
      {favs.menu}
    </div>
  ];
  if (wrong) return [...head, <C.Note tone="warn" title="未能读取人力投入" action={<C.Btn sm icon="refresh" onClick={retry}>重新读取</C.Btn>}>{wrong}</C.Note>];
  if (!page || !all) return [...head, <section class="panel"><p class="set-wait mut" role="status">正在汇总人力投入…</p></section>];
  const months = linesOf(s, page, '按月');
  const rules = <Fold label="统计口径" open={false}><dl class="rp-ru">{RULES.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Fold>;
  if (none) {
    return [...head, <section class="panel"><C.Empty title="当期无可核实的人力记录">{sp(`期间 ${past} 个工作日均无人力记录，无法统计当时的人数、产能和投入，不表示数值为 0。${since}`)}</C.Empty></section>, rules];
  }
  return [
    ...head,
    page.missing > 0 && <C.Note tone="warn" title={sp(`本期有 ${page.missing} 个工作日没有人力记录`)}>{sp(`${since}这些工作日未计入以下人数和各项合计`)}</C.Note>,
    <Fixes page={page} all={all} old={!!old} setOld={(on) => setOld(on ? '1' : '')} />,
    <Tiles page={page} all={all} scoped={!!scope} />,
    <div class="grid2 rp-two">
      <C.Panel title="已记录投入" note={page.until ? sp(`截至 ${say.date(page.until)}`) : undefined} foot={all.next > 0 && sp(`今天起另有预计投入 ${pd(all.next)} 人天`)}>
        {lost ? <C.Empty title="没有可供统计的投入记录">{sp(`${say.date(page.today)} 以前无人力记录，不表示投入为 0`)}</C.Empty> : <ul class="rp-ty">
          {ALL.filter((t) => t !== '无可核实明细' || all.by[t]).map((t) => (<li key={t}>
            <span><i class="sw" data-t={TONE[t]} />{t}</span>
            <span class="rp-mix" aria-hidden="true">{all.by[t] > 0 && <i data-t={TONE[t]} style={{ width: `${(all.by[t] / Math.max(...ALL.map((k) => all.by[k]))) * 100}%` }} />}</span>
            <b class="num">{pd(all.by[t])}</b>
            <span class="cap num">{all.done ? `${Math.round((all.by[t] / all.done) * 100)}%` : ''}</span>
          </li>))}
        </ul>}
      </C.Panel>
      <Notes page={page} all={all} full={full} />
    </div>,
    unit !== '' && page.until && (<C.Panel title="按月趋势" note="已记录投入，单位为人天" extra={<Legend types={has(all)} />}>
      <Trend rows={spansOf('', { from: span.from, to: span.to }).map((m) => ({ sum: sums(s, { facts: [], caps: [] }), ...months.find((r) => r.id === m.id), id: m.id, name: m.name }))} />
    </C.Panel>),
    <Table page={page} all={all} full={full} dim={dim} pick={pick} what={what} setWhat={setWhat} q={q} setQ={setQ} file={`人力投入 ${span.name} ${scoped}`} w={w} span={span.name} favs={favs} />,
    rules
  ];
}

const Tiles = ({ page, all, scoped }: { page: ReportPage; all: Sums; scoped: boolean }) => {
  const { any = 0, end = 0, work = 0, hand = 0 } = page.heads.all ?? {}, mine = all.cap - all.out;
  const tiles: [string, string, string, string][] = [
    ['在职人数', String(any), '人', [any !== end && `期末 ${end} 人`, work < any && `其中 ${work} 人计入产能`, hand > 0 && `另有按人数管理的 ${hand} 人`].filter(Boolean).join('；') || '期间按人去重'],
    ['总产能', pd(all.cap), '人天', scoped && pdOf(all.due) ? `含预计${all.due > 0 ? '借入' : '借出'} ${pd(Math.abs(all.due))} 人天` : '已扣除请假和非工作日'],
    ['对外支援占用', pd(all.out), '人天', all.cap ? `占总产能的 ${all.out > 0 && all.out / all.cap < 0.005 ? '不到 1' : Math.round((all.out / all.cap) * 100)}%` : '看板外的工作占用'],
    ['可供部门使用', pd(mine), '人天', page.until && page.cover.all.ahead > 0 && pdOf(mine) !== pdOf(all.gone) ? `截至 ${say.date(page.until)}为 ${pd(all.gone)} 人天` : `余量 ${pd(all.free)} 人天，缺口 ${pd(all.lack)} 人天`]
  ];
  return (<section class="panel ver-big rp-big">
    {tiles.map(([label, n, unit, note]) => (<div key={label}><h3>{label}</h3><div class="ver-bn num"><b>{n}</b><span>{` ${unit}`}</span></div><p class="cap">{sp(note)}</p></div>))}
  </section>);
};

/** 更正过的：前后各是多少，能换着看 */
const Fixes = ({ page, all, old, setOld }: { page: ReportPage; all: Sums; old: boolean; setOld: (on: boolean) => void }) => {
  if (!page.fixes.length) return null;
  const { before } = page, was = before && !old ? before : all, now = before && old ? before : all, moved = (['done', 'cap', 'out'] as const).filter((k) => pdOf(was[k]) !== pdOf(now[k]));
  const name = { done: '已记录投入', cap: '总产能', out: '对外支援占用' };
  return (<C.Note
    title={sp(`本期有 ${page.fixes.length} 次历史更正${old ? '，当前显示更正前的原记录' : ''}`)}
    action={before && <C.Btn sm onClick={() => setOld(!old)}>{old ? '查看更正后' : '查看更正前'}</C.Btn>}
  >
    {moved.length ? moved.map((k) => sp(`${name[k]}由 ${pd(was[k])} 人天更正为 ${pd(now[k])} 人天`)).join('；') : '合计未变，仅调整了归属或明细'}
    <Fold label="查看更正记录" open={false}>
      <ul class="rp-fx">{page.fixes.map((x) => (<li key={x.seq}><b>{x.title}</b><span class="cap num">{sp(`${x.byName}，${U.cn(x.at.slice(0, 10))} ${x.at.slice(11, 16)}`)}</span>{x.reason && <div class="mut">{`原因：${x.reason}`}</div>}{x.lines.map((l) => <div key={l} class="cap">{l}</div>)}</li>))}</ul>
    </Fold>
  </C.Note>);
};

/** 看数以前要知道的几件事，一项都没有就说没有 */
const Notes = ({ page, all, full }: { page: ReportPage; all: Sums; full: boolean }) => {
  const s = store.state, w = wordsOf(calc(s)), by = full ? pivot(s, page, '按人员').filter((r) => r.id) : [];
  const names = (of: (x: Sums) => number) => {
    const on = by.filter((r) => pdOf(of(r.sum))).sort((a, b) => of(b.sum) - of(a.sum)), rest = of(all) - on.reduce((n, r) => n + of(r.sum), 0);
    return on.length ? sp(`${on.slice(0, 3).map((r) => `${w.row('按人员', r.id)}（${pd(of(r.sum))} 人天）`).join('、')}${on.length > 3 ? `等 ${on.length} 人` : ''}${pdOf(rest) > 0 ? `，另有 ${pd(rest)} 人天为组内未落实到人的安排` : ''}`) : '';
  };
  const see = (what: string) => <C.Btn sm quiet onClick={() => U.setQuery({ dim: FACTS, what, pick: '', q: '' })}>查看明细</C.Btn>;
  const rows: [boolean, string, number, string, unknown?][] = [
    [true, '待核实', all.odd, '剩余工作量已用完但未确认完成，未计入已记录投入', see('odd')],
    [true, '计划未执行', all.plan, '到了日期仍未开工、未落实到人，或请假当天的安排', see('plan')],
    [true, '仅有组级总量', all.group, '按人数管理的组，未落实到人', see('group')],
    [false, '超出上限', all.over, names((x) => x.over) || '每天的投入超过个人上限的部分'],
    [false, '请假当天仍有投入', all.clash, names((x) => x.clash) || '需核实请假或投入记录'],
    [false, '缺口', all.lack, names((x) => x.lack) || '每天分别计算，不与余量抵消'],
    [false, '机动人力', all.hold, '已预留、尚未使用'],
    [false, '余量', all.free, '尚未安排工作的人力，已扣除机动人力']
  ];
  const on = rows.filter(([, , n]) => pdOf(n));
  return (<C.Panel title="需要说明">
    {on.length ? <ul class="rp-no">{on.map(([, label, n, text, button]) => (<li key={label}><div><b>{label}</b><div class="cap">{text}</div></div><span class="num">{sp(`${pd(n)} 人天`)}</span>{button as never}</li>))}</ul> : <C.Empty title={page.missing ? '除缺少记录的工作日外，没有其他需要说明的事项' : '本期没有需要说明的事项'} />}
  </C.Panel>);
};

const num = (n: number | null) => (n === null ? <span class="mut">{NONE}</span> : n ? n.toLocaleString('zh-CN') : <span class="mut">0</span>);
interface TableSet { page: ReportPage; all: Sums; full: boolean; dim: string; pick: string; what: string; setWhat: (v: string) => void; q: string; setQ: (v: string) => void; file: string; w: ReturnType<typeof wordsOf>; span: string; favs: ReturnType<typeof U.useFilters> }
/** 点进去看的那一项还在不在：编号要和维度对得上，项目的编号不能当成组的 */
const there = (dim: Dim, id: string): boolean => {
  const s = store.state, [kind, key] = id.split('/');
  return id === '-' || (dim === '按组' ? !!s.groups[id] : dim === '按人员' ? !!s.people[id] : dim === '按月' ? /^\d{4}-\d\d$/.test(id) : dim === '按工作类型' ? (ALL as string[]).includes(id) : !!({ demand: s.demands, other: s.others, shift: s.shifts } as Record<string, Record<Id, unknown>>)[kind]?.[key]);
};
const Table = ({ page, all, full, dim: asked, pick: aimed, what, setWhat, q, setQ, file, w, span, favs }: TableSet) => {
  const s = store.state, dims = DIMS.filter((d) => full || d !== '按人员'), known = dims.find((d) => d === asked), dim: Dim = known ?? '按组';
  // 条件是存下来的、别人发来的：看不了的维度、已经没有的对象写明，不拿别的数顶上
  const barred = !!asked && asked !== FACTS && !known, lost = !!aimed && !barred && !there(dim, aimed), pick = barred || lost ? '' : aimed, facts = asked === FACTS || !!pick;
  const bar = (<div class="bar rp-bar">
    <C.Seg<string> label="查看方式" value={asked === FACTS ? FACTS : dim} onChange={(v) => U.setQuery({ dim: v === '按组' ? '' : v, pick: '', what: '', q: '' })} options={[...dims, FACTS].map((v) => ({ v }))} />
    <span class="sp" />
    {facts && <C.Search value={q} onChange={setQ} placeholder="搜索工作、人员、组" />}
  </div>);
  if (barred || lost) return (<>{bar}<section class="panel">
    <C.Empty title={barred ? (asked === '按人员' ? '当前权限等级不能按人员查看' : '不支持这种查看方式') : `未找到要查看的${dim.slice(1)}`} action={<C.Btn sm onClick={() => U.setQuery({ dim: barred ? '' : dim, pick: '', what: '', q: '' })}>{`查看${dim}汇总`}</C.Btn>}>
      {barred ? '其他查看方式不受影响。上方的合计仍为所选期间和部门范围' : '可能已删除或停用，或保存的条件与查看方式不一致。这里不表示投入为 0'}
    </C.Empty>
  </section></>);
  if (facts) return <>{bar}<Facts page={page} dim={dim} pick={pick} what={what} setWhat={setWhat} q={q} file={file} w={w} span={span} favs={favs} back={asked !== FACTS} /></>;
  const caps = dim !== '按项目' && dim !== '按工作类型', rows: Row[] = linesOf(s, page, dim).filter(({ sum }) => dim === '按月' || MEASURES.some((m) => pdOf(m.of(sum)))).map(({ id, ...x }) => ({ id: id || '-', name: w.row(dim, id), ...x }));
  if (dim === '按人员') {
    const at = new Map<string, Set<Id>>();
    for (const [, g, p] of page.caps) if (g && p) at.set(p, (at.get(p) ?? new Set()).add(g));
    for (const r of rows) r.at = say.join([...at.get(r.id) ?? []].map((g) => w.row('按组', g)));
  }
  if (dim !== '按月') rows.sort((a, b) => b.sum.done - a.sum.done || b.sum.next - a.sum.next || a.name.localeCompare(b.name, 'zh'));
  const top = Math.max(1, ...rows.map((r) => r.sum.done)), shown = new Set(['done', 'mine', 'free', 'lack', ...caps ? [] : ['next', 'plan', 'odd']]);
  /** 没有记录可依的写“无记录”，排在最后，导出也这样写 */
  const cell = (m: Parameters<typeof valueOf>[0]) => { const by = (r: Row) => valueOf(m, r.sum, r.cover); return { width: '108px', align: 'right' as const, num: true, by, text: (r: Row) => by(r) ?? NONE, render: (r: Row) => num(by(r)) }; };
  return (<>{bar}<section class="panel">
    <U.List<Row>
      key={dim} view={`people.${VIEW[dim]}`} unit={dim === '按人员' ? '人' : dim === '按组' ? '个组' : dim === '按月' ? '个月' : '项'} file={`${file} ${dim}`} label={`人力投入${dim}`} rows={rows}
      title={<Legend types={has(all)} />}
      empty={<C.Empty title="本期没有人力记录和安排">可更换统计期间或部门范围</C.Empty>}
      cols={[
        { key: 'name', label: dim.slice(1), must: true, by: (r) => (dim === '按月' ? r.id : r.name), text: (r) => r.name, render: (r) => <button type="button" class="nm-b" onClick={() => U.setQuery({ pick: r.id, what: '', q: '' })}>{r.name}</button> },
        ...dim === '按人员' ? [{ key: 'at', label: '组', width: '180px', by: (r) => r.at } satisfies ListCol<Row>] : [],
        { key: 'mix', label: '投入构成', width: '200px', render: (r) => <Mix x={r.sum} top={top} none={noPast(r.cover)} /> },
        ...MEASURES.filter((m) => caps || !m.caps).map((m): ListCol<Row> => ({ key: m.key, label: `${m.label}（人天）`, head: m.label, off: !shown.has(m.key), ...cell(m) })),
        ...dim === '按月' && page.missing ? [{ key: 'lost', label: '没有记录的工作日（天）', head: '无记录工作日', width: '108px', align: 'right', num: true, by: (r) => r.cover.past - r.cover.kept, render: (r) => num(r.cover.past - r.cover.kept) } satisfies ListCol<Row>] : [],
        ...!caps ? [{ key: 'rate', label: '占比（%）', head: '占比', width: '80px', align: 'right', num: true, by: (r) => (all.done ? Math.round((r.sum.done / all.done) * 100) : 0), render: (r) => (all.done ? `${Math.round((r.sum.done / all.done) * 100)}%` : '') } satisfies ListCol<Row>] : [],
        ...ALL.filter((t) => pdOf(all.by[t])).map((t): ListCol<Row> => ({ key: `t:${t}`, label: `投入·${t}（人天）`, head: t, off: true, ...cell({ past: true, of: (x) => x.by[t] }) }))
      ]}
    />
  </section></>);
};

const Facts = ({ page, dim, pick, what, setWhat, q, file, w, span, favs, back }: Pick<TableSet, 'page' | 'pick' | 'what' | 'setWhat' | 'q' | 'file' | 'w' | 'span' | 'favs'> & { dim: Dim; back: boolean }) => {
  const s = store.state, id = pick === '-' ? '' : pick, key = q.trim().toLowerCase(), me = store.me().id;
  const mine = pick ? page.facts.filter((f) => rowOf(s, dim, f) === id) : page.facts, kinds = WHAT.filter((x) => !x.v || x.v === what || mine.some(x.test)), test = (WHAT.find((x) => x.v === what) ?? WHAT[0]).test;
  const rows = mine.filter(test).map((f): Line => ({ id: f.slice(0, 7).join('|'), f, name: w.work(f[2]), who: w.who(f), group: w.row('按组', f[0] ?? ''), type: workOf(s, f[2]).type, basis: basisOf(f) })).filter((r) => !key || `${r.name} ${r.who} ${r.group}`.toLowerCase().includes(key));
  const total = rows.reduce((n, r) => n + amount(r.f), 0), to = (r: Line) => { const { of } = workOf(s, r.f[2]); return of && of.kind !== 'other' ? [of.kind, of.id] as const : null; };
  const mend = act.can('past.real', {}).ok, today = store.today(), name = pick ? w.row(dim, id) : '';
  return (<section class="panel">
    <div class="rp-fh">
      {back && <button type="button" class="go" onClick={() => U.setQuery({ pick: '', what: '', q: '' })}>{icon('left', 14)}{`返回${dim}`}</button>}
      <h3>{name || '全部明细'}</h3>
      <span class="cap">{sp(`合计 ${pd(total)} 人天`)}</span>
      <span class="sp" />
      <C.Seg<string> label="记录状态" value={what} onChange={setWhat} options={kinds.map(({ v, label }) => ({ v, label }))} />
    </div>
    <U.List<Line>
      view="people.facts" unit="条" file={[file, name, '明细'].filter(Boolean).join(' ')} label="人力投入明细" rows={rows} total={mine.length}
      title={<span class="found"><span class="num" role="status">{sp(favs.on ? `符合条件 ${rows.length} 条，共 ${mine.length} 条` : `共 ${rows.length} 条`)}</span>{favs.undo}</span>}
      empty={mine.length
        ? <C.Empty title="没有符合条件的明细">{sp(`${name || span}共有 ${mine.length} 条明细，均不符合所选状态或关键词`)}</C.Empty>
        : <C.Empty title={sp(`${span}${name ? `“${name}”` : ''}没有投入记录和安排`)}>{page.missing ? sp(`另有 ${page.missing} 个工作日没有人力记录，未计入统计`) : ''}</C.Empty>}
      cols={[
        { key: 'name', label: '工作', must: true, by: (r) => r.name, render: (r) => { const at = to(r); return at ? <C.Name to={at}>{r.name}</C.Name> : r.name; } },
        { key: 'type', label: '工作类型', width: '128px', by: (r) => r.type },
        { key: 'who', label: '人员', width: '120px', by: (r) => r.who, render: (r) => (r.f[1] ? <C.Name to={['person', r.f[1]]}>{r.f[1] === me ? `${r.who}（我）` : r.who}</C.Name> : <span class="mut">{r.who || '仅汇总'}</span>) },
        { key: 'group', label: '组', width: '132px', by: (r) => r.group },
        { key: 'from', label: '日期', width: '148px', by: (r) => r.f[6], text: (r) => `${r.f[6]} 至 ${r.f[7]}`, render: (r) => say.range(r.f[6], r.f[7]) },
        { key: 'ratio', label: '每天投入（%）', head: '每天投入', width: '92px', align: 'right', num: true, by: (r) => Math.round(r.f[5]), render: (r) => `${Math.round(r.f[5])}%` },
        { key: 'pd', label: '人天', width: '76px', align: 'right', num: true, by: (r) => pdOf(amount(r.f)), render: (r) => num(pdOf(amount(r.f))) },
        { key: 'kind', label: '状态', width: '108px', by: (r) => KINDS[r.f[3]], render: (r) => <C.Status text={KINDS[r.f[3]]} t={({ done: 'ok', next: 'open', plan: 'late', odd: 'warn' } as const)[r.f[3]]} /> },
        { key: 'basis', label: '依据', width: '120px', by: (r) => r.basis },
        ...mend ? [{ key: 'fix', label: '操作', width: '72px', render: (r) => { const [, p, key, kind, , , from, to] = r.f; return p && kind !== 'next' && to < today && workOf(s, key).of && <C.Act type="past.real" payload={{ personIds: [p], from, to }} sm quiet>更正</C.Act>; } } satisfies ListCol<Line>] : []
      ]}
    />
  </section>);
};
