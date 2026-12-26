// 别的几样图：人员负载、关系树、测试轮次。时间轴、站点线、依赖在 timeline.tsx，交付矩阵在 matrix.tsx。
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { sp } from '../../plan/say.ts';
import type { Day, Id } from '../../plan/types.ts';
import { firstDay, stepDay } from './from.ts';
import { cn, cx, day, hrefOf, icon, markOf, md, plain, termOf, useKeep, wk, type Kids, type Where } from './kit.tsx';
import { Go, Mark, Name, Status, Tag, Train } from './parts.tsx';
import { store } from './store.ts';
import { tipShow } from './tips.ts';

const pc = (n: number) => n + '%';
const dayOf = (row: Element, i: number) => row.querySelectorAll<HTMLElement>('.ld-d')[i];

/* ───── 人员负载 ───── */

export interface LoadPart {
  /** 哪列火车的颜色，0 是不随火车 */
  color: number;
  pct: number;
  name: string;
  /** 接了单还没定人，按预估算的 */
  est?: boolean;
}
export interface LoadDay { pct: number; limit?: number; leave?: boolean; /** 过去那天没有留下记录：不是没安排 */ none?: boolean; parts: LoadPart[] }
export interface LoadTask {
  id: Id;
  name: string;
  /** 哪个班次 */
  ver?: string | null;
  color?: number;
  pct: number;
  from: Day;
  to: Day;
  /** 日子还会变 */
  soft?: boolean;
  /** 几个目标共用 */
  shared?: boolean;
  go?: Where | null;
  action?: Kids;
}
export interface LoadRow {
  id: Id;
  name: string;
  sub?: Kids;
  text?: string | null;
  tone?: string | null;
  note?: Kids;
  max?: number;
  days: LoadDay[];
  tasks: LoadTask[];
  /** 能进的人或组 */
  to?: Where | null;
  /** 展开区最下面一行 */
  foot?: Kids;
}
export interface LoadProps {
  days: Day[];
  today: Day;
  people: LoadRow[];
  /** 一行多高 */
  h?: number;
  name?: string;
  /** 一开始就展开谁 */
  first?: Id | null;
  label?: string;
  legend?: { color: number; name: string }[] | null;
}
export const Load = ({ days, today, people, h: high = 40, name = 'load', first, label = '人员', legend }: LoadProps) => {
  const every = people.flatMap((p) => p.days),
    any = (f: (d: LoadDay) => boolean) => every.some(f),
    est = (d: LoadDay) => d.parts.some((q) => q.est);
  // 按人数算的组不排到个人
  const none = (p: LoadRow) => (store.state.groups[p.id]?.mode === '人数' ? '待安排人数' : '待分配');
  const [open, setOpen] = useKeep<Record<Id, boolean>>('ld:' + name, () => (first ? { [first]: true } : {}));
  // 键盘看某一天：停在哪个人的第几天
  const [cur, setCur] = useState<{ id: Id; i: number; text?: string } | null>(null);
  const turn = (e: JSX.TargetedKeyboardEvent<HTMLButtonElement>, p: LoadRow) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = cur?.id === p.id ? stepDay(p.days, cur.i, step) : firstDay(p.days, days.indexOf(today)), el = dayOf(e.currentTarget, i);
    setCur({ id: p.id, i, text: el.dataset.tip });
    tipShow(el);
  };
  // Tab 一到这一行就摆出一天，看得见的人才知道还能用方向键往两边看；鼠标点的不算
  const land = (row: HTMLButtonElement, p: LoadRow) => {
    if (!row.matches(':focus-visible')) return;
    const i = firstDay(p.days, days.indexOf(today));
    setCur({ id: p.id, i });
    tipShow(dayOf(row, i));
  };
  // 触屏没有悬停：点到哪天就看哪天，要展开这一行点名字
  const press = (e: JSX.TargetedMouseEvent<HTMLButtonElement>, p: LoadRow) => {
    const el = e instanceof PointerEvent && e.pointerType === 'touch' && e.target instanceof Element && e.target.closest('.ld-d');
    if (el) tipShow(el);
    else setOpen({ ...open, [p.id]: !open[p.id] });
  };
  const wkOf = (i: number) => i > 0 && day(days[i]) - day(days[i - 1]) > 1;
  const bar = (p: LoadRow, d: LoadDay, i: number) => {
    // 高过 130% 就按比例压矮，不盖到上一行；数字照写。矮得看不见的画到 4px
    const lim = d.limit ?? 100, real = d.parts.filter((q) => !q.est), over = d.pct > lim, k = Math.min(1, 130 / d.pct) * high / 100;
    // 一天十几项，每项都画到 4px 又会顶出去：再按总高压回来
    const tall0 = (n: number) => Math.max(4, n * k - 1) + 1, fit = Math.min(1, high * 1.3 / real.reduce((m, q) => m + tall0(q.pct), 0));
    const tall = (n: number) => tall0(n) * fit - 1, stack = (n: number) => real.reduce((m, q) => m + tall(q.pct) + 1, n);
    const each = d.parts.map((q) => `${q.name} ${Math.round(q.pct)}%${q.est ? `，${none(p)}，按预估工作量计算` : ''}`);
    const on = cur?.id === p.id && cur.i === i;
    const tip = d.none ? `${cn(days[i])} 没有记录`
      : d.leave ? [`${cn(days[i])} 请假${d.pct ? `，仍安排 ${d.pct}%` : ''}`, ...each].join('\n')
      : d.parts.length ? [`${cn(days[i])} ${d.pct ? `共 ${d.pct}%` : '未安排工作'}`, ...each].join('\n')
      : `${cn(days[i])} 未安排工作`;
    return (<span key={i} class={cx('ld-d', d.leave && 'leave', wkOf(i) && 'wk', over && 'over', on && 'cur')} data-tip={tip}>
        {d.leave && !d.pct && <span class="ld-lv">请假</span>}
        {[...real, ...d.parts.filter((q) => q.est)].map((q, j) => (
          <i
            key={j}
            class={q.est ? 'est' : q.color ? '' : 'out'}
            data-t={q.color || 0}
            style={{ height: Math.min(tall(q.pct), q.est ? Math.max(4, lim * k - d.pct * k) : 999) + 'px' }}
          />
        ))}
        {over && <u style={{ bottom: lim * k + 'px', height: Math.max(4, stack(-1) - lim * k) + 'px' }} />}
        {over && <em style={{ bottom: stack(3) + 'px' }}>{d.pct + '%'}</em>}
      </span>);
  };
  const task = (t: LoadTask) => {
    const i = Math.max(0, days.findIndex((d) => d >= t.from)), after = days.findIndex((d) => d > t.to), e = after < 0 ? days.length : after;
    const url = hrefOf(t.go), hint = [`${t.name}　${t.pct}%`, t.soft && '日期为估算值，可能调整', t.shared && '多个交付目标共用，工作量只计一次'];
    const same = {
      // far：条在右半边，名字放不下时往左放
      class: cx('ld-b', t.soft && 'soft', i + e > days.length && 'far'),
      'data-tip': hint.filter(Boolean).join('\n'),
      style: { left: pc((i / days.length) * 100), width: `calc(${pc(((e - i) / days.length) * 100)} - 6px)` },
    };
    const kids = <span><b class="num">{t.pct + '%'}</b>{t.shared && <i class="ld-sh">共用</i>}{'　' + t.name}</span>;
    return (<div class="ld-t" key={t.id} data-t={t.color || 0}>
        <span class="cut" data-tip={plain(t.ver) || '不随火车'} data-cut><Train color={t.color} name={t.ver || '不随火车'} /></span>
        <span class="ld-t-c">{url ? <a href={url} {...same}>{kids}</a> : <span {...same}>{kids}</span>}</span>
        <span><span class="cap num">{t.from === t.to ? md(t.from) : `${md(t.from)}～${md(t.to)}`}</span>{t.action}</span>
      </div>);
  };
  const someEst = people.find((p) => p.days.some(est));
  return (<div class="ld" style={{ '--h': high + 'px' }}>
      <div class="ld-ax">
        <div>{label}</div>
        <div class="ld-days">
          {days.map((d, i) => <span key={d} class={cx(d === today && 'now', wkOf(i) && 'wk')}>{d === today ? '今日' : md(d)}<i>{wk(d)}</i></span>)}
        </div>
        <div />
      </div>
      {people.map((p) => {
        const on = !!open[p.id];
        return (
          <div key={p.id} class={cx('ld-p', on && 'open')}>
            <button
              type="button" class="ld-r" aria-expanded={on} aria-description="按左右方向键查看每天的安排"
              onClick={(e) => press(e, p)} onKeyDown={(e) => turn(e, p)}
              onFocus={(e) => land(e.currentTarget, p)} onBlur={() => setCur(null)}
            >
              <span class="ld-n">{icon('right', 14)}<span class="cut"><b>{p.name}</b>{p.sub && <span class="cap cut">{p.sub}</span>}</span></span>
              <span class="ld-c">
                <span class="ld-100" style={p.max ? { bottom: (p.max / 100) * high + 'px' } : undefined} />
                <div class="ld-days">{p.days.map((d, i) => bar(p, d, i))}</div>
              </span>
              <span class="ld-v">
                {p.text && <Status text={p.text} tone={p.tone} wrap />}
                {p.note && <span class="cap" style={{ display: 'block' }}>{p.note}</span>}
              </span>
            </button>
            {on && (
              <div class="ld-x">
                {p.tasks.length ? p.tasks.map(task) : <div class="ld-t"><span /><span class="cap">该时段暂无任务。</span><span /></div>}
                {(p.to || p.foot) && <div class="ld-f">{p.to && <Go to={p.to}>{sp(`查看${p.name}`)}</Go>}{p.foot}</div>}
              </div>
            )}
          </div>
        );
      })}
      <p class="sr" aria-live="polite">{cur?.text}</p>
      {legend && (
        <div class="panel-f legend">
          {legend.map((t) => <span key={t.color}><i class="lg-b" data-t={t.color} />{t.name}</span>)}
          {any((d) => d.parts.some((q) => !q.color)) && <span><i class="lg-b out" />不随火车</span>}
          {someEst && <span><i class="lg-b est" />{`已接单，${none(someEst)}（按预估工作量计算）`}</span>}
          <span><i class="lg-d" />每天最多投入</span>
          {any((d) => d.pct > (d.limit ?? 100)) && <span><i class="lg-b over" />超出上限部分</span>}
          {any((d) => !!d.leave) && <span><i class="lg-b leave" />请假</span>}
        </div>
      )}
    </div>);
};

/* ───── RR → SR → AR 关系树 ───── */

export const Kind = ({ k }: { k: string }) => (
  <span class={'kind ' + k} style={k.length > 2 || /[^A-Z]/.test(k) ? { width: 'auto', padding: '0 6px' } : undefined} data-tip={termOf(k) || undefined}>{k}</span>
);
export interface TreeNode { id: Id; kind: string; no?: string; name: Kids; to?: Where | null; dim?: boolean; children?: this[] }
export interface TreeProps<N> { nodes: N[]; cols: { label: Kids; render: (n: N) => Kids }[]; widths?: string }
export const Tree = <N extends TreeNode>({ nodes, cols, widths = '150px 200px 92px' }: TreeProps<N>) => {
  const grid = { gridTemplateColumns: `minmax(0, 1fr) ${widths}` };
  // rail：左边那几根竖线，哪一层后面还有
  const walk = (list: N[], rail: boolean[]): Kids[] => list.flatMap((n, i) => {
    const last = i === list.length - 1;
    return [
      <div key={n.id} class={cx('tree-r', n.dim && 'dim')} style={grid}>
        <div class="tree-n">
          {rail.map((on, j) => <i key={j} class={cx('elb', j === rail.length - 1 ? cx('end', !last && 'on') : on ? 'on' : 'no')} />)}
          <Kind k={n.kind} />
          <span class="code">{n.no || n.id}</span>
          <Name to={n.to} class="cut">{n.name}</Name>
        </div>
        {cols.map((c, j) => <div key={j} class="cut">{c.render(n)}</div>)}
      </div>,
      ...(n.children ? walk(n.children as N[], [...rail.slice(0, -1), ...(rail.length ? [!last] : []), true]) : []),
    ];
  });
  return (<div class="tree">
      <div class="tree-r th" style={grid}><div>单据</div>{cols.map((c, j) => <div key={j}>{c.label}</div>)}</div>
      {walk(nodes, [])}
    </div>);
};
/** 怎么查到的 */
export const Hit = ({ hit, by }: { hit?: string | null; by?: string | null }) => {
  if (hit === 'direct') return <Tag tone="navy" tip={by && sp(`按${by} 查到`)}>按版本直接查到</Tag>;
  if (hit === 'parent') return <Tag tone="dash" tip="由命中的下级向上关联得到，其本身不一定属于该版本">自动补充的上级</Tag>;
  if (hit === 'other') return <Tag tip="同一需求的其他部分，仅供查阅">仅供查阅</Tag>;
  return hit ? <Tag>{hit}</Tag> : null;
};

/* ───── 测试轮次 ───── */

export interface RoundRow { id: Id; title: string; text: string; who?: string; at?: string; note?: string }
export const Rounds = ({ rows }: { rows: RoundRow[] }) => (<ol class="rd">
    {rows.map((r) => (
      <li key={r.id}>
        <Mark t={markOf(r.text)} />
        <div>
          <div class="r wrap"><b>{r.title}</b><span>{r.text}</span><span class="cap">{[r.who, r.at].filter(Boolean).join('　')}</span></div>
          {r.note && <p>{r.note}</p>}
        </div>
      </li>
    ))}
  </ol>);
