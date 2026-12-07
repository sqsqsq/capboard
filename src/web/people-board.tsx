import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { Conflict, PoolDay } from '../core/capacity.ts';
import type { Occupation } from '../core/occupancy.ts';
import { peopleConclusion, peopleDate, peopleDateSpan, peoplePools, type PeoplePool } from './people-conclusion.ts';
import { terms } from './terms.ts';

type Segment = Occupation & { start: string; itemType?: string; trialId?: string; itemId?: string; overdue?: boolean; leaveNote?: string };
export type PeopleDay = Omit<PoolDay, 'occupations'> & { occupations: Segment[]; hypotheticalFree?: number; trialOccupations?: (Omit<Segment, "name"> & { name: string | null })[];
  waiting: { name: string; people: string[]; seats: number }[] };
type Row = { label: string; cells: Segment[][]; waits: string[]; trial?: boolean; pending?: boolean };
const short = (day: string) => day.slice(5).split('-').map(Number).join('/');
const minus = (count: number) => count < 0 ? '−' + (-count) : String(count);
const when = new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'UTC' });
const businessKey = (segment: Segment) => segment.trialId ?? segment.sourceId;

function combineNames(names: string[]) {
  const first = names[0];
  if (!first) return '';
  const prefix = first.replace(/\d+$/, '');
  return first !== prefix && names.every((name) => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
    ? prefix + names.map((name) => name.slice(prefix.length)).join('、') : names.join('、');
}

function schedule(days: PeopleDay[], names: string[], showTrial: boolean) {
  const named = new Map<string, { names: string[]; row: Row }>();
  for (const name of names) {
    const cells = days.map((day) => day.occupations.filter((row) => row.person === name));
    const waits = days.map((day) => day.waiting.filter((entry) => entry.people.includes(name)).map((entry) => entry.name).join('、'));
    const overlaps = cells.some((parts) => new Set(parts.map(businessKey)).size > 1);
    const id = JSON.stringify([overlaps ? name : null, cells.map((parts) => parts.map(({ sourceId, phase, days, overdue, leaveNote }) =>
      [sourceId, phase, days, overdue, leaveNote])), waits]);
    const current = named.get(id) ?? { names: [], row: { label: '', cells, waits } };
    current.names.push(name);
    named.set(id, current);
  }
  const unassigned = new Map<string, Row>();
  days.forEach((day, i) => {
    for (const part of [...day.occupations, ...(showTrial ? day.trialOccupations?.map((part) => ({ ...part, name: part.name ?? '未命名试算' })) ?? [] : [])]) {
      if (part.person || part.mode === '并行' || !part.seats) continue;
      const id = businessKey(part);
      const current = unassigned.get(id) ?? { label: `待定 ${part.seats} 人`, pending: !part.trialId, trial: !!part.trialId,
        cells: days.map(() => []), waits: day.pool === '开发' ? days.map((other) => other.waiting.find((wait) =>
          wait.seats && wait.name === part.name)?.name ?? '') : [] };
      current.cells[i].push(part);
      unassigned.set(id, current);
    }
  });
  return [...[...named.values()].map(({ row, names }) => ({ ...row, label: combineNames(names) })),
    ...[...unassigned.values()].sort((a, b) => Number(a.trial) - Number(b.trial))];
}

interface BusyBar {
  from: number;
  to: number;
  lane: number;
  total: number;
  overdue?: boolean;
  parts: Segment[];
  overlaps: { from: number; to: number }[];
}

function bars(row: Row): BusyBar[] {
  const latest = new Map<string, BusyBar>();
  const result: BusyBar[] = [];
  row.cells.forEach((parts, index) => {
    for (const part of parts) {
      const id = businessKey(part);
      const last = latest.get(id);
      if (last && last.to >= index - 1) {
        last.to = index;
        last.parts.push(part);
        last.overdue ||= part.overdue;
      } else {
        const next = { from: index, to: index, lane: 0, total: 1, overdue: part.overdue, parts: [part], overlaps: [] };
        latest.set(id, next); result.push(next);
      }
    }
  });
  result.sort((a, b) => a.parts[0].start.localeCompare(b.parts[0].start)
    || Number(a.parts[0].phase === '请假') - Number(b.parts[0].phase === '请假') || a.from - b.from);
  const lanes: BusyBar[][] = [];
  for (const bar of result) {
    let lane = lanes.findIndex((items) => items.every((other) => other.to < bar.from || other.from > bar.to));
    if (lane < 0) { lane = lanes.length; lanes.push([]); }
    lanes[lane].push(bar);
    bar.lane = lane;
    for (let day = bar.from; day <= bar.to; day++) {
      const count = new Set(row.cells[day].map(businessKey)).size;
      if (count < 2) continue;
      const last = bar.overlaps.at(-1);
      if (last?.to === day - 1) last.to = day;
      else bar.overlaps.push({ from: day, to: day });
    }
  }
  for (const bar of result) bar.total = lanes.length;
  return result;
}

function weekKey(day: string) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

function hoverText(row: Row, segment: Segment) {
  const actual = [...new Map(row.cells.flat().filter((part) => businessKey(part) === businessKey(segment)).map((part) =>
    [part.phase + ':' + part.days[0], part])).values()];
  const duration = (part: Segment) => peopleDateSpan(part.days[0], part.days.at(-1)!);
  if (segment.phase === '请假') return `${row.label} · 不在\n${duration(segment)}${segment.leaveNote ? '\n' + segment.leaveNote : ''}`;
  const label = actual.map((part) => `${part.phase === '测试' && part.pool === '开发' ? '配合测试' : part.phase} ${duration(part)}`).join('，');
  return `${row.label} · ${segment.name}${row.trial ? ' · 试算' : ''}\n${segment.itemType === '专项' || segment.itemType === '穿刺' ? segment.itemType + ' · ' : ''}${label}`;
}

interface Props {
  days: PeopleDay[];
  today?: string;
  seals: string[];
  names: { name: string; pool: string }[];
  conflicts: Conflict[];
  trial: boolean;
  controls: ComponentChildren;
  onConflict: () => void;
  onLeave: (id: string) => void;
}

export function PeopleBoard({ days, today, seals, names, conflicts, trial, controls, onConflict, onLeave }: Props) {
  const [focus, setFocus] = useState('');
  const [selectedDay, setSelectedDay] = useState(-1);
  const n = days.filter(({ pool }) => pool === '开发').length;
  const byPool = peoplePools.map((pool) => days.filter((day) => day.pool === pool));
  const dates = byPool[0].map((day) => day.date);
  const free = (day: PeopleDay) => trial ? day.hypotheticalFree ?? day.free : day.free;
  const verdict = peopleConclusion(days.map((day) => ({ ...day, free: free(day),
    occupations: [...day.occupations, ...(trial ? day.trialOccupations?.map((part) => ({ ...part, name: part.name ?? '未命名试算' })) ?? [] : [])] })), trial, conflicts.length);
  const chartAxis = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState<number[]>([]);
  const dateKey = dates.join(',');
  const sealKey = seals.join(',');
  const labels = dates.flatMap((day, i) => {
    const seal = seals.includes(day);
    const firstOfWeek = i > 0 && weekKey(day) !== weekKey(dates[i - 1]);
    if (i && !seal && !firstOfWeek) return [];
    return [{ i, seal, priority: i === 0 ? 0 : seal ? 1 : 2,
      text: short(day) + (day === today && i === 0 ? ' 今天' : seal ? ' 封版' : '') }];
  });
  useLayoutEffect(() => {
    const chart = chartAxis.current;
    if (!chart) return;
    const measure = () => {
      const candidates = Array.from(chart.querySelectorAll<HTMLElement>('[data-axis-index]'))
        .sort((a, b) => Number(a.dataset.priority) - Number(b.dataset.priority));
      const kept: { left: number; right: number; i: number }[] = [];
      for (const candidate of candidates) {
        const box = candidate.getBoundingClientRect();
        if (kept.some(({ left, right }) => box.left < right + 8 && box.right > left - 8)) continue;
        kept.push({ left: box.left, right: box.right, i: Number(candidate.dataset.axisIndex) });
      }
      const next = kept.map(({ i }) => i);
      setVisible((previous) => previous.join(',') === next.join(',') ? previous : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(chart);
    void document.fonts.ready.then(() => { if (chart.isConnected) measure(); });
    return () => observer.disconnect();
  }, [dateKey, sealKey, today]);
  if (!n) return <section class="card busy-hero"><p>这段日期没有工作日。改日期后可以查看人力安排。</p>{controls}</section>;
  const axis = (measure = false) => <div ref={measure ? chartAxis : undefined} class="busy-cols busy-axis"><span/>
    {dates.map((day, i) => {
      const label = labels.find((entry) => entry.i === i);
      return <span key={day} data-busy-day={i} class={label?.seal ? 'busy-seal' : undefined}>
        {label && <span class="busy-axis-label" data-axis-index={i} data-priority={label.priority}
          style={{ visibility: visible.includes(i) ? 'visible' : 'hidden' }}>{label.text}</span>}
      </span>;
    })}<span/></div>;
  const tooltip = (i: number) => {
    const title = `${peopleDate(dates[i])}（${when.format(new Date(dates[i]))}）`;
    return [title, ...byPool.map((list) => {
      const day = list[i];
      if (!day) return '';
      const count = free(day);
      const available = day.freePersons;
      const holds = [...day.occupations, ...(trial ? day.trialOccupations?.map((part) => ({ ...part, name: part.name ?? '未命名试算' })) ?? [] : [])].filter((part) => part.seats);
      const parallel = trial ? Math.max(0, available.length - count - holds.reduce((sum, row) => sum + (row.seats ?? 0), 0)) : day.parallel;
      const info = holds.length ? holds.map((row) => `${row.name}${row.trialId ? '（试算）' : ''}占 ${row.seats} 人`).join('、') + '，还没定是谁'
        : available.length ? combineNames(available) : '都有活';
      return `${day.pool}${count < 0 ? '少 ' : '空 '}${Math.abs(count)} 人：${info}${parallel ? `，并行占 ${parallel} 人` : ''}${day.inPool.length !== list[0].inPool.length ? `，这天在池 ${day.inPool.length} 人` : ''}`;
    })].join('\n');
  };
  function hoverDate(event: MouseEvent) {
    const hit = (event.target as HTMLElement).closest<HTMLElement>('[data-busy-day]');
    if (hit) { setSelectedDay(Number(hit.dataset.busyDay)); return; }
    const grid = (event.currentTarget as HTMLElement).querySelector('.busy-axis');
    const columns = Array.from(grid?.querySelectorAll<HTMLElement>('[data-busy-day]') ?? []);
    setSelectedDay(columns.findIndex((column) => { const box = column.getBoundingClientRect(); return event.clientX >= box.left && event.clientX <= box.right + 3; }));
  }
  const shadow = <div class="busy-cols busy-shade" aria-hidden="true"><div style={{ gridColumn: selectedDay + 2 }}/></div>;
  return <div class={`busy-board${n > 20 ? ' dense' : ''}`} style={`--busy-days:${n}`}>
    <section class="card busy-hero">
      <div class="busy-top"><div><h2 class="busy-verdict">{verdict.prefix}{verdict.heading}<span class={verdict.tone}>{verdict.result}</span></h2>
        {(verdict.detail || verdict.overloads > 0) && <p class="busy-detail">{verdict.detail.includes('全量测试')
          ? <>{verdict.detail.split('全量测试')[0]}<span class="term" tabIndex={0} data-help={terms.全量测试}>全量测试</span>{verdict.detail.split('全量测试').slice(1).join('全量测试')}</>
          : verdict.detail}{verdict.overloads > 0 && <button class="link negative" onClick={onConflict}>{verdict.overloads} 处超载</button>}</p>}</div>
        {controls}</div>
      <div class="busy-chart" aria-label="每天空几人" onMouseMove={hoverDate} onMouseLeave={() => setSelectedDay(-1)}>
        {selectedDay >= 0 && shadow}{axis(true)}
        {byPool.map((list) => <div class="busy-cols busy-counts" key={list[0]?.pool}>
          <span class="busy-label">{list[0]?.pool} <small>· {list[0]?.inPool.length} 人</small></span>
          {list.map((day, index) => <div key={day.date} data-busy-day={index} data-help={tooltip(index)} tabIndex={0}
            aria-label={`${day.date} ${day.pool} 空闲 ${minus(free(day))} 人`}
            class={`busy-col ${free(day) < 0 ? 'negative' : free(day) === 0 ? 'zero' : ''}`}>
            {n <= 20 && <b>{minus(free(day))}</b>}<i style={`--busy-fill:${100 * Math.max(0, free(day)) / Math.max(1, day.inPool.length)}%`}/></div>)}<span/>
        </div>)}
      </div>
    </section>
    <section class="sec"><h2 class="sec-h">谁在忙</h2><div class={`card busy-timeline${focus ? ' has-focus' : ''}`}
      onMouseMove={hoverDate} onMouseLeave={() => { setFocus(''); setSelectedDay(-1); }}>
      {selectedDay >= 0 && shadow}{axis()}
      {byPool.map((list, index) => {
        const pool: PeoplePool = peoplePools[index];
        const rows = schedule(list, names.filter((person) => person.pool === pool).map((person) => person.name), trial);
        return <div class="busy-pool" key={pool}><div class="busy-group">{pool} · {list[0]?.inPool.length} 人</div>
          {rows.map((row, i) => {
            const work = bars(row);
            const tail = work.filter((bar) => bar.to === n - 1).flatMap((bar) => bar.parts.map((part) => part.days.at(-1)!)).sort().at(-1);
            return <div class={`busy-cols busy-row${row.trial ? ' busy-trial-row' : ''}`} key={row.label + i}>
              <span class="busy-label">{row.label}</span><div class="busy-track">{!work.length && '空着'}</div>
              {row.waits.map((waiting, index) => !waiting || row.waits[index - 1] === waiting ? null : <span class="busy-wait" key={index}
                style={{ gridColumn: index + 2 }} tabIndex={0}
                data-help={(list.slice(index + 1).find((day) => day.occupations.some((part) => part.name === waiting && part.phase === '测试'))?.date
                  ? peopleDate(list.slice(index + 1).find((day) => day.occupations.some((part) => part.name === waiting && part.phase === '测试'))!.date) + '回到'
                  : '等测试安排后回到') + waiting + '（配合测试）'}>等测试</span>)}
              {work.map((bar, j) => {
                const segment = bar.parts[0];
                const key = businessKey(segment);
                const target = segment.itemId ?? segment.sourceId;
                const styles = `grid-column:${bar.from + 2}/${bar.to + 3};--busy-lane:${bar.lane};--busy-lanes:${bar.total}`;
                const content = (segment.phase === '请假' ? '不在' : segment.name) + (row.trial ? ' · 试算' : '') + (bar.overdue ? ' · 到期未验收' : '');
                const className = ['busy-bar', row.pending && 'pending', row.trial && 'trial', bar.overdue && 'overload',
                  focus === key && 'related', bar.to === n - 1 && tail && tail > dates.at(-1)! && 'cut'].filter(Boolean).join(' ');
                const props = { class: className, style: styles, 'data-help': hoverText(row, segment), onMouseEnter: () => setFocus(key),
                  onMouseLeave: () => setFocus(''), onFocus: () => setFocus(key), onBlur: () => setFocus('') };
                const ribbon = <>{bar.overlaps.map((overlap) => <span key={overlap.from} aria-hidden="true" class="busy-overlap"
                  style={{ left: 100 * (overlap.from - bar.from) / (bar.to - bar.from + 1) + '%',
                    width: 100 * (overlap.to - overlap.from + 1) / (bar.to - bar.from + 1) + '%' }}/>)}
                  <span class="busy-bar-label">{content}</span></>;
                return segment.phase === '请假' ? <button key={j} type="button" {...props} onClick={() => onLeave(segment.sourceId)}>{ribbon}</button>
                  : segment.itemType && !target.startsWith('TR-') ? <a key={j} {...props} href={`#items/${encodeURIComponent(target)}`}>{ribbon}</a>
                    : <span key={j} tabIndex={0} {...props}>{ribbon}</span>;
              })}
              {tail && tail > dates.at(-1)! && <span class="busy-tail">→ {short(tail)}</span>}
            </div>;
          })}
        </div>;
      })}
    </div><p class="faint">斜线是还没定人的位置（<span tabIndex={0} class="term" data-help={terms.待定}>待定</span>）{trial && '，虚线框是试算'}。点一根条看那条事务。</p></section>
  </div>;
}

