// 按日子画的图：班次时间轴、站点线、依赖。只管画，数都由查询给。
import type { VNode } from 'preact';
import { sp } from '../../plan/say.ts';
import type { Day, Id } from '../../plan/types.ts';
import { cn, cx, day, dow, icon, iso, md, span as spanText, tip, toHref, useKeep, useWidth, wk, type Kids, type Where } from './kit.tsx';
import { Clip, Name, Status, Term, Train } from './parts.tsx';

const pc = (n: number) => n + '%';
/** 12 号字大约多宽 */
export const textW = (s: string): number => [...s].reduce((m, c) => m + (/[\x00-\xff]/.test(c) ? 6.6 : 12), 0);
/** 左列 13 号粗字大约多宽 */
const boldW = (s: string): number => [...s].reduce(
  (m, c) => m + (/\d/.test(c) ? 7.4 : /[. ]/.test(c) ? 3.3 : /[\x00-\xff]/.test(c) ? 8 : 13),
  0
);

/* ───── 班次时间轴 ───── */

export interface Gap { from: Day; to: Day; text: string; name: string; late: number; kind?: string }
export interface LineShift {
  id: Id;
  name: string;
  patch?: boolean;
  start: Day;
  freeze: Day;
  release: Day;
  /** 实际哪天开始做的、做到哪天；n 是还有几项在做。to 是空的：都做完了，旧数据没记哪天做完 */
  real?: { from: Day; to: Day | null; n: number } | null;
  test?: [Day, Day] | null | '';
  crowd?: [Day, Day] | null | '';
  fix?: [Day, Day] | null | '';
  done?: boolean;
  text?: string;
  tone?: string | null;
  note?: string;
  tip?: string;
  /** 晚的那几段 */
  gaps?: Gap[];
}
export interface LineTrain { id: Id; name: string; color: number; note?: Kids; shifts: LineShift[] }
export interface TimelineProps {
  trains: LineTrain[];
  today: Day;
  from: Day;
  to: Day;
  holidays?: { from: Day; to: Day; name: string }[];
  /** 最右一列的标题 */
  verdict?: string;
  compact?: boolean;
  name?: string;
}
/** 已发布的默认不画，表头写“已发布班次（n）”，点了才出来 */
export const Timeline = ({ trains: all, today, from, to, holidays = [], verdict = '按期情况', compact, name = 'tl' }: TimelineProps) => {
  const [past, setPast] = useKeep('past:' + name, false), [box, wide] = useWidth(700);
  const nPast = all.reduce((n, t) => n + t.shifts.filter((s) => s.done).length, 0);
  const trains = past ? all : all.map((t) => ({ ...t, shifts: t.shifts.filter((s) => !s.done) }));
  const a = day(from), n = day(to) - a + 1, x = (d: Day, mid = 0.5) => ((day(d) - a + mid) / n) * 100, now = day(today);
  const inside = (d: Day) => day(d) >= a && day(d) <= day(to);
  const X = (d: Day, mid?: number) => (x(d, mid) / 100) * wide, into = (l: number, w: number) => Math.max(0, Math.min(wide - w, l));
  const span = (d1: Day, d2: Day, cls: string, mid = 1) => {
    const l = Math.max(0, x(d1, 0)), r = Math.min(100, x(d2, mid));
    return r > l
      ? <i class={cx('tl-l', cls, x(d1, 0) < 0 && 'cutl', x(d2, 1) > 100 && 'cutr')} style={{ left: pc(l), width: pc(r - l) }} />
      : null;
  };

  // 日期这一排按实际字宽摆：先放“今天”，再放节假日，最后放普通的周一。节假日被挡住就往旁边挪一点，挪不开只写节名，还不行就不写（灰条还在）；周一挡住就不写
  const bg: VNode[] = [],
    ticks: VNode[] = [],
    mons: { s: Day; i: number; hol?: string; mo: string }[] = [],
    got: { l: number; r: number }[] = [];
  const free = (l: number, w: number) => got.every((q) => l + w + 6 <= q.l || l >= q.r + 6);
  const put = (s: Day, cls: string, w: number, l: number, kids: Kids) => {
    got.push({ l, r: l + w });
    ticks.push(<span key={s} class={cls} style={{ left: pc(((l + w / 2) / wide) * 100) }}>{kids}</span>);
  };
  const nowW = textW('今日 ' + md(today)) + 16, nowL = X(today) - nowW / 2;
  got.push({ l: nowL, r: nowL + nowW });
  for (let i = 0; i < n; i++) {
    const s = iso(a + i), hol = holidays.find((y) => s >= y.from && s <= y.to), left = pc((i / n) * 100), monday = dow(s) === 1;
    if (hol) bg.push(<i key={s} class="hol" style={{ left, width: pc(100 / n + 0.02) }} />);
    else if (monday) bg.push(<i key={s} style={{ left }} />);
    if (monday) mons.push({ s, i, hol: hol?.name, mo: +s.slice(8) <= 7 ? 'mo' : '' });
  }
  for (const m of mons) {
    if (!m.hol) continue;
    const c = X(m.s);
    for (const full of [true, false]) {
      const w = textW(full ? md(m.s) + m.hol : m.hol) + (full ? 4 : 0);
      const at = [c - w / 2, ...got.map((q) => q.r + 6), ...got.map((q) => q.l - 6 - w)]
        .map((l) => into(l, w))
        .filter((l) => free(l, w) && l <= c + 12 && l + w >= c - 12)
        .sort((p, q) => Math.abs(p + w / 2 - c) - Math.abs(q + w / 2 - c))[0];
      if (at == null) continue;
      put(m.s, full ? m.mo : '', w, at, full ? <>{md(m.s)}<i>{m.hol}</i></> : m.hol);
      break;
    }
  }
  // 一周不到 50px 就隔一周写一个
  let last = -99;
  for (const m of mons) {
    const w = textW(md(m.s)), l = Math.min(wide - w, X(m.s) - w / 2);
    if (m.hol || m.i - last < ((wide / n) * 7 < 50 ? 14 : 7) || !free(l, w)) continue;
    last = m.i;
    put(m.s, m.mo, w, l, md(m.s));
  }

  const row = (t: LineTrain, s: LineShift) => {
    const real = s.real, sealed = iso(day(s.freeze));
    const dates = [
      `计划研发 ${spanText(s.start, sealed)}`,
      !real ? '尚未开始' : `${cn(real.from)}已开始，${real.n ? `${real.n} 项任务进行中` : `${real.to ? cn(real.to) : ''}均已完成`}`,
      `${cn(s.freeze)}封版`,
      s.test && `${spanText(...s.test)}全量测试`,
      s.crowd && `${spanText(...s.crowd)}众测`,
      `${cn(s.release)}${s.done ? '已发布' : '发布'}`,
    ];
    // 线下面的日子也按字宽摆。封版和发布挨得近，两个从正中间往两边让，都不出图；发布在图外面的，“5/31 发布 ›”放不下就不写
    const xf = X(s.freeze), xr = X(s.release), mid = (xf + xr) / 2, fIn = inside(s.freeze), rIn = inside(s.release);
    const tf = md(s.freeze) + ' 封版', tr = md(s.release) + ' 发布', wf = textW(tf) + 4, wr = textW(tr) + 4, w1 = wf + wr + 12;
    const lr = into(fIn ? Math.max(xr - 8, mid + 4, wf + 4) : xr - 8, wr),
      lf = into(Math.min(xf + 8, rIn ? Math.min(mid - 4, lr - 4) : wide) - wf, wf),
      beyond = !rIn && day(s.release) > day(to),
      more = beyond && (!fIn || lf + wf + 4 <= wide - textW(tr + ' ›') - 4);
    // 挨得太近（多半是补丁班）：两个日子写成一句
    const one = fIn && rIn && day(s.release) - day(s.freeze) < n / 18;
    // 晚的那几段：画在线上，上面只写“晚 3 天”，左边对齐红框，让开今天那条线；挨得近放不下的，先写最晚的。是哪件事写在右列和悬停里
    const gaps = (s.gaps ?? []).filter((q) => day(q.to) >= a && day(q.from) <= day(to)), nx = X(today);
    const tags: { t: string; w: number; l: number }[] = [];
    for (const q of gaps.slice().sort((p, q) => q.late - p.late)) {
      for (const t of [q.kind && `${q.kind}晚 ${q.late} 天`, `晚 ${q.late} 天`]) {
        if (!t) continue;
        const w = textW(t), g0 = Math.max(0, X(q.from, 0)), l = into(g0 < nx + 5 && g0 + w > nx - 5 ? nx + 6 : g0, w);
        if (l + w > wide || !tags.every((k) => l + w + 6 <= k.l || l >= k.l + k.w + 6)) continue;
        tags.push({ t, w, l });
        break;
      }
    }
    const tag = s.patch && !s.name.includes('补丁'); // 按月叫的补丁名字里已经有“补丁”，不再标一次
    const say = [...dates, ...gaps.map((q) => q.text), s.tip].filter(Boolean).join('\n');
    return (<a
        key={s.id}
        class={cx('tl-row', s.done && 'past', s.patch && 'patch', gaps.length > 0 && 'late')}
        href={toHref('shift', s.id)}
        data-tip={`${t.name} · ${sp(s.name)}${tag ? '（补丁）' : ''}\n${say}`}
      >
        <b>{sp(s.name)}{tag && <small>补丁</small>}</b>
        <span class="tl-c">
          <span class="tl-bg">{bg}</span>
          {span(s.start, sealed, 'dev')}
          {span(iso(day(s.freeze) + 1), iso(day(s.release) - 1), 'gap')}
          {s.test && span(...s.test, 'full')}
          {s.crowd && span(...s.crowd, 'crowd')}
          {s.fix && span(...s.fix, 'fix')}
          {/* 还在做的，正好画到“今日”那条线 */}
          {real && span(real.from, real.to ?? real.from, 'real', real.n ? 0.5 : 1)}
          {gaps.map((q, i) => {
            const l = Math.max(0, x(q.from, 0));
            return <i key={'g' + i} class="tl-gap" style={{ left: pc(l), width: pc(Math.max(1, Math.min(100, x(q.to, 1)) - l)) }} />;
          })}
          {tags.map((k) => <span key={k.l} class="tl-gl" style={{ left: k.l + 'px' }}>{k.t}</span>)}
          <i class="tl-now" style={{ left: pc(x(today)) }} />
          {fIn && (
            <>
              <i class={cx('tl-s frz', day(s.freeze) < now && 'on')} style={{ left: pc(x(s.freeze)) }} />
              <span class="tl-d" style={{ left: (one ? into(mid - w1 / 2, w1) : lf) + 'px' }}>{one ? `${tf}，${tr}` : tf}</span>
            </>
          )}
          {rIn && (
            <>
              <i class="tl-s rel" style={{ left: pc(x(s.release)) }} />
              {!one && <span class="tl-d" style={{ left: lr + 'px' }}>{tr}</span>}
            </>
          )}
          {more && <span class="tl-more">{tr + ' ›'}</span>}
        </span>
        <span class="tl-v">
          {s.text && <Status text={s.text} tone={s.tone} wrap />}
          {s.note && <span class="cap cut" {...tip(s.note)}>{s.note}</span>}
        </span>
      </a>);
  };
  // 火车名字和头一班的班次号挤在一行：先让名字省略；名字剩不下几个字的，班次号换到名字下面
  const head = (t: LineTrain) => {
    const room = 183 - boldW(t.shifts[0]?.name ?? '');
    return room < 100 && 34 + boldW(t.name) * 1.08 > room ? { drop: true } : { style: { maxWidth: Math.min(156, room) + 'px' } };
  };
  const note = (t: LineTrain) => {
    if (!t.note) return null;
    if (typeof t.note !== 'string') return <span class="cap" data-tip data-self>{t.note}</span>;
    return t.shifts.length !== 1 && <span class="cap">{t.shifts.length ? t.note : '暂无待发布班次'}</span>;
  };
  return (<div class={cx('tl', compact && 'tl-sm')}>
      <div class="tl-ax">
        <div>
          {nPast
            ? (
              <button type="button" class="go" aria-expanded={past} onClick={() => setPast(!past)}>
                {past ? '收起已发布班次' : `已发布班次（${nPast}）`}{icon(past ? 'x' : 'right', 12)}
              </button>
            )
            : '火车、班次'}
        </div>
        <div class="tl-ax-c" ref={box}>{ticks}<span class="now num" style={{ left: pc(x(today)) }}>{'今日 ' + md(today)}</span></div>
        <div>{verdict}</div>
      </div>
      {trains.map((t) => (
        <div class={cx('tl-g', head(t).drop && 'drop')} key={t.id} data-t={t.color}>
          <div class="tl-n">
            <a class="name" href={toHref('train', t.id)} data-tip={t.name} data-cut style={head(t).style}>
              <i class="sw" /><span class="cut">{t.name}</span><span class="tl-to" aria-hidden="true">{icon('right', 12)}</span>
            </a>
            {note(t)}
          </div>
          <div class="tl-rows">{t.shifts.map((s) => row(t, s))}</div>
        </div>
      ))}
    </div>);
};
/** 时间轴和站点线共用一套深浅：研发浅、全量测试深、众测中间、修问题空心 */
export const TimelineLegend = () => (<div class="legend">
    <span><i class="lg-l" />计划研发</span>
    <span><i class="lg-l real" />实际进行</span>
    <span><i class="lg-s" /><Term k="封版" /></span>
    <span><i class="lg-l full" /><Term k="全量测试" /></span>
    <span><i class="lg-l crowd" /><Term k="众测" /></span>
    <span><i class="lg-l fix" />问题修复</span>
    <span><i class="lg-s rel" />发布</span>
    <span><i class="lg-h" />非工作日</span>
  </div>);

/* ───── 站点线：一个班次从研发到发布。各段按好读的宽度排，不按天数比例 ───── */

type Part = 'dev' | 'test' | 'crowd' | 'fix';
export interface StagesProps {
  /** 班次的几个日子，q.shift 的返回直接传 */
  k: {
    start: Day;
    seal?: Day | null;
    release?: Day | null;
    releasedOn?: Day | null;
    testFrom?: Day | null;
    testTo?: Day | null;
    crowdFrom?: Day | null;
    crowdTo?: Day | null;
    fixFrom?: Day | null;
    fixTo?: Day | null;
  };
  color?: number;
  today?: Day;
  /** 抽屉里用的小样子 */
  mini?: boolean;
  /** 写在上面、下面的小字 */
  above?: Partial<Record<Part, Kids>>;
  under?: { dev?: Kids; seal?: Kids; rel?: Kids };
}
interface Seg { key: string; part: Part | null; name: string; w: number; from: Day; to: Day; text: string }
/** “今天”只用竖线，不把走过的涂深 */
export const Stages = ({ k, color, today, mini, under = {}, above = {} }: StagesProps) => {
  const [box, wide] = useWidth(900), { seal, release } = k;
  // 比如手误打成 2020 年
  if (!seal || !release) return <p class="cap">按此日期无法计算封版和测试日期，请选择其他日期。</p>;
  const segs: Seg[] = [{ key: 'dev', part: 'dev', name: '研发', w: 3.3, from: k.start, to: seal, text: mini ? '' : `${cn(k.start)}起` }];
  const add = (key: string, part: Part, name: string, w: number, from?: Day | null, to?: Day | null, quiet = false) => {
    if (from && to) segs.push({ key, part, name, w, from, to, text: quiet ? '' : spanText(from, to) });
  };
  add('full', 'test', '全量测试', 1.9, k.testFrom, k.testTo);
  add('crowd', 'crowd', '众测', 1.9, k.crowdFrom, k.crowdTo);
  add('fix', 'fix', mini ? '' : '问题修复', mini ? 0.7 : 1.1, k.fixFrom, k.fixTo, mini);
  if (segs.length === 1) segs.push({ key: 'gap', part: null, name: '', w: 1.2, from: seal, to: release, text: '' });
  const sum = segs.reduce((n, s) => n + s.w, 0);
  let w = 0;
  const laid = segs.map((s) => ({ ...s, x: w / sum, e: (w += s.w) / sum })), sealAt = laid[0].e;
  const off = k.releasedOn;
  const where = () => {
    if (!today || off || today < k.start || today > release) return null;
    for (const [i, s] of laid.entries()) {
      if (today < s.from) return s.x;
      if (today <= s.to)
        return s.x + ((s.e - s.x) * (day(today) - day(s.from) + (i ? 0.5 : 0))) / Math.max(1, day(s.to) - day(s.from) + (i ? 1 : 0));
    }
    return 1;
  };
  const pos = where();
  const W = (d: Day) => `${cn(d)} ${wk(d)}${d === today && !off ? '，今日' : ''}`, sealW = mini ? cn(seal) : W(seal), rel = off || release;
  // “今天”写在竖线正下方；碰到封版、发布的日期，就用短竖线，贴着它写在左边，不行写右边，只让开“封版”“发布”两个字；还碰到才只留短竖线。正好是那天的不画线，在日期后面写“今天”
  // 封版以后、下一段还没开始（多半是周末）竖线会压在封版的方块上，往后挪一点；发布前的周末往前挪一点
  const nudge = (pos === sealAt ? 1 : pos === 1 ? -1 : 0) * (mini ? 10 : 21), px = (pos ?? 0) * wide + nudge;
  const lw = textW('今日 ' + md(today || seal)) + 16;
  type Seat = [from: number, to: number];
  const dev: Seat[] = under.dev ? [[0, 200]] : [];
  const seat = (half: (t: string) => number): Seat[] => [
    ...dev,
    ...([[sealAt * wide, sealW], [wide, W(rel)]] as const).map(([c, t]): Seat => [c - half(t), c + half(t)]),
  ];
  const full = seat((t) => textW(t) / 2), title = seat(() => 14);
  const ok = (l: number, bs: Seat[]) => l >= -8 && l + lw <= wide + 8 && bs.every(([p, q]) => l + lw + 6 <= p || l >= q + 6);
  const mid = px - lw / 2, low = !ok(mid, full);
  const sides = [
    px + 1 - lw,
    px - 1,
    ...title.map(([p]) => p - 6 - lw).filter((l) => Math.abs(l + lw - px) <= 12),
    ...title.map(([, q]) => q + 6).filter((l) => Math.abs(l - px) <= 12),
  ];
  const tagX = pos == null || mini ? null : !low ? mid : [full, title].map((bs) => sides.find((l) => ok(l, bs))).find((l) => l != null);
  const words = [...laid.filter((s) => s.name && s.text).map((s) => s.name + s.text), `${cn(seal)}封版`, `${cn(rel)}${off ? '已发布' : '发布'}`];
  const now = pos != null && today && today !== seal && today !== release;
  return (<div class={cx('sg', mini && 'sm')} ref={box} data-t={color} role="img" aria-label={sp(words.join('，'))}>
      <div class="sg-up">
        {laid.map((s) => s.name && (
          <div key={s.key} style={{ left: pc(s.x * 100), width: pc((s.e - s.x) * 100) }}>
            <b>{s.name === '研发' || s.name === '问题修复' || mini ? s.name : <Term k={s.name} />}</b>
            {s.text && <span class="num">{s.text}</span>}
            {s.part && above[s.part] && !mini && <div>{above[s.part]}</div>}
          </div>
        ))}
      </div>
      <div class="sg-tk">
        {laid.map((s) => <i key={s.key} class={s.key} style={{ left: pc(s.x * 100), width: `calc(${pc((s.e - s.x) * 100)} - 2px)` }} />)}
        <i class="sg-s frz" style={{ left: pc(sealAt * 100) }} />
        <i class="sg-s rel" style={{ left: '100%' }} />
        {now && (
          <i class={cx('sg-now', low && 'low')} data-tip={`今日 ${cn(today)}`} style={{ left: `calc(${pc(pos * 100)} + ${nudge}px)` }}>
            {tagX != null && (
              <span
                class="num"
                style={!low ? { left: '50%', transform: 'translateX(-50%)' }
                  : tagX < mid ? { right: px - tagX - lw + 'px' }
                  : { left: tagX - px + 'px' }}
              >
                {`今日 ${md(today)}`}
              </span>
            )}
          </i>
        )}
      </div>
      <div class="sg-dn">
        {under.dev && !mini && <div class="a">{under.dev}</div>}
        <div class="b" style={{ left: pc(sealAt * 100) }}>
          <b>{mini ? '封版' : <Term k="封版" />}</b>
          <span class="num">{sealW}</span>
          {!mini && under.seal && <span class="cap">{under.seal}</span>}
        </div>
        <div class="c">
          <b>{off ? '已发布' : '发布'}</b>
          <span class="num">{mini ? cn(release) : W(rel)}</span>
          {!mini && under.rel && <span class="cap">{under.rel}</span>}
        </div>
      </div>
    </div>);
};

/* ───── 依赖：等对方一件事，这边几个目标各要哪天。对方计划晚不晚、按进度晚不晚，分开比 ───── */

export interface NeedRow {
  id: Id;
  name: string;
  to: Where;
  color: number;
  shift: string;
  /** 哪天要 */
  need?: Day | null;
  done?: boolean;
  /** 按对方计划晚不晚 */
  plan?: string;
  /** 按对方进度晚不晚 */
  fore?: string;
}
export interface NeedProps {
  up: { name: string; to: Where; cond: string; who: string };
  plan?: Day | null;
  forecast?: Day | null;
  today?: Day;
  rows: NeedRow[];
  legend?: boolean;
}
export const Need = ({ up, plan, forecast, rows, today, legend = true }: NeedProps) => {
  const all = [plan, forecast, today, ...rows.map((r) => r.need)].filter((d) => !!d).map((d) => day(d!));
  const pad = Math.max(2, Math.round((Math.max(...all) - Math.min(...all)) * 0.12)),
    a = Math.min(...all) - pad,
    n = Math.max(...all) + pad - a;
  const x = (d: Day) => ((day(d) - a) / n) * 100, left = (d: Day) => ({ left: pc(x(d)) });
  const near = plan && forecast && Math.abs(x(plan) - x(forecast)) < 26;
  const late = (d?: Day | null) => rows.some((r) => !r.done && d && r.need && day(d) > day(r.need));
  const ticks: Day[] = [];
  for (let i = a; i <= a + n; i++) {
    const s = iso(i);
    if (dow(s) === 1 && x(s) > 3 && x(s) < 97 && (n < 60 || Math.floor((i - a) / 7) % 2 === 0)) ticks.push(s);
  }
  const gap = (r: NeedRow, d: Day | null | undefined, cls: string) => (
    d && r.need && !r.done && day(d) > day(r.need)
      ? <i class={'nd-gap ' + cls} style={{ ...left(r.need), width: pc(x(d) - x(r.need)) }} />
      : null
  );
  return (<div class="nd">
      <div class="nd-up">
        <span class="sp"><span class="mut">依赖项　</span><Name to={up.to}>{up.name}</Name><span class="mut">{`　就绪条件：${up.cond}`}</span></span>
        <span class="mut">{up.who}</span>
      </div>
      <div class="nd-ax">
        <div />
        <div class="nd-c num">
          {plan && <span class={near ? 'hi' : ''} style={left(plan)}>{`计划 ${cn(plan)}`}</span>}
          {forecast && <span class="fc" style={left(forecast)}>{`预计 ${cn(forecast)}`}</span>}
        </div>
        <div />
      </div>
      {rows.map((r) => (
        <div class="nd-r" key={r.id}>
          <div class="nd-l">
            <Clip tag="div" n={1} text={r.name}><Name to={r.to}>{r.name}</Name></Clip>
            <span class="cap"><Train color={r.color} name={r.shift} /></span>
          </div>
          <div class="nd-c">
            {ticks.map((s) => <i key={s} class="nd-g" style={left(s)} />)}
            {today && <i class="nd-now" style={left(today)} />}
            {plan && <i class="nd-line" style={left(plan)} />}
            {forecast && <i class="nd-line fc" style={left(forecast)} />}
            {gap(r, plan, 'pl')}
            {gap(r, forecast, 'fc')}
            {r.need && <i class={cx('nd-need', x(r.need) < 22 && 'flip')} style={left(r.need)}><span class="num">{`${md(r.need)} 截止`}</span></i>}
          </div>
          <div class="nd-v">{r.plan && <Status text={r.plan} />}{r.fore && <Status text={r.fore} />}</div>
        </div>
      ))}
      <div class="nd-tk num">
        <div />
        <div class="nd-c">
          {ticks.filter((s) => !today || Math.abs(x(s) - x(today)) > 9).map((s) => <span key={s} style={left(s)}>{md(s)}</span>)}
          {today && <span class="now" style={left(today)}>{`今日 ${md(today)}`}</span>}
        </div>
        <div />
      </div>
      {legend && (
        <div class="panel-f legend">
          {plan && <span><i class="lg-v dash" />计划完成日</span>}
          {forecast && <span><i class="lg-v" />预计完成日</span>}
          <span><i class="lg-v need" />截止日</span>
          {late(plan) && <span><i class="lg-g pl" />计划晚于截止日</span>}
          {late(forecast) && <span><i class="lg-g" />预计晚于截止日</span>}
        </div>
      )}
    </div>);
};
