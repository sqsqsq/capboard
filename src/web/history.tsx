// 设置 · 改动记录（5.29 节，D-178）和各对象共用的“历史”页签。数据都取 GET /audit，脱敏在服务端做完了。
// 别的抽屉要“历史”页签的：<History env={env} target="person:{id}"/>；页签名要“历史 · N”的，自己取 historyPath(target)，
// 用 historyCount(返回) 算 N，再把返回交给 <HistoryList/>，免得取两次。

import { useEffect, useState } from 'preact/hooks';
import { unified } from './accounts.ts';
import {
  auditHeader, auditTabs, batchSummary, batchText, changeParts, clientText, confirmText, dayGroups, destination, footLine, historyHead, historyItems, kindName,
  effectLine, laterLines, objectKind, whatLines, whoText,
} from './audit-view.ts';
import { clock, yearDay } from './calendar-view.ts';
import { auditConclusion } from './page-conclusions.ts';
import { errorString, Loading, request, useResource, type Env } from './index.tsx';

type Data = Record<string, any>;

export const historyPath = (target: string) => `/audit?target=${encodeURIComponent(target)}`;
/** “历史 · N”的 N：这个对象自己的写入，加上需求的“别处的改动”。 */
export const historyCount = (value?: Data) => historyItems(value).length;
/** 到改动记录里的这一条（那一天，亮出这一条）。 */
export const recordHref = (row: Data) => `#settings/changes?seq=${row.seq}&from=${row.at.slice(0, 10)}&to=${row.at.slice(0, 10)}`;

function Change({ change }: { change: Data }) {
  const parts = changeParts(change);
  return parts.after === undefined ? <div>{change.text}</div>
    // 箭头两边是真空格（复制出来也是“改前 → 改后”，R-21）
    : <div>{parts.label}：<span class="was">{parts.before}</span><span class="arr"> → </span><b>{parts.after}</b></div>;
}

/** 改了什么：按字段一行（改前灰、改后粗）；新建、删除、确认、试算这类写一句。 */
function What({ row, target }: { row: Data; target?: string }) {
  if (row.kind === 'import') return <div><b>第 {row.importId} 批导入</b>{row.fileName ? ` · ${row.fileName}` : ''}：{batchSummary(row)}</div>;
  if (row.summary || row.recorded || !row.changes?.length || (row.created && !row.changes.some((change: Data) => String(change.text).includes('→')))) {
    return <>{whatLines(row, target).map((line, i) => <div key={i}>{row.kind === 'train.confirm' ? <><span class="cf yes">确认</span> {confirmText(line)}</> : line}
      {row.deleted && <span class="lbl gone">已删除</span>}</div>)}</>;
  }
  return <>{row.changes.map((change: Data, i: number) => <Change key={i} change={change}/>)}</>;
}

/** 历史页签的内容：列“什么时候｜谁｜改了什么｜原因”，只列这个对象的；需求另列“别处的改动”。 */
export function HistoryList({ env, value, target, limit }: { env: Env; value?: Data; target: string; limit?: number }) {
  const rows = historyItems(value).slice(0, limit);
  if (!rows.length) return <p class="muted">还没有改动。</p>;
  return <div class="hist num">{rows.map((row) => <div key={`${row.elsewhere ? 'e' : ''}${row.seq ?? `b${row.importId}`}`} class="hi">
    <div class="m">{historyHead(row, env.today)}{row.elsewhere && <span class="lbl warn">别处的改动</span>}</div>
    {row.elsewhere ? <>{row.kind !== 'import' && <div class="muted">改的是{kindName(row)} {row.target?.name}</div>}<What row={row}/>
      <div class="eff">{row.for}</div></>
      : <><What row={row} target={target}/>{row.reason && <div class="r">原因：{row.reason}</div>}
        {effectLine(row) && <div class="eff">{effectLine(row)}</div>}</>}
    <div class="links">{row.importId != null
      ? <a class="link" href="#settings/changes?type=import">看这一批 →</a>
      : <a class="link" href={recordHref(row)}>{row.elsewhere ? '看那条记录 →' : '看这条记录 →'}</a>}
      {row.elsewhere && row.target?.type === 'train' && <a class="link" href={`#settings/calendar?train=${encodeURIComponent(row.target.id)}&tab=history`}>看 {row.target.id} 的历史 →</a>}</div>
  </div>)}</div>;
}

/** 自己取数的历史页签：props 只要 target（`item:SW-0001`、`train:27.04`、`person:{id}`、`pool:{id}`）。 */
export function History({ env, target }: { env: Env; target: string }) {
  const { value, error } = useResource(historyPath(target), env, true);
  return value ? <HistoryList env={env} value={value} target={target}/> : <Loading error={error}/>;
}

/** 页面上的“历史 · N”一块（需求详情用）：先列最近 3 条，展开看全部。 */
export function HistoryBlock({ env, target }: { env: Env; target: string }) {
  const { value, error } = useResource(historyPath(target), env, true);
  const [all, setAll] = useState(false);
  const count = historyCount(value);
  return <section class="sec"><div class="sec-h"><span>历史{value ? ` · ${count}` : ''}</span>
    {count > 3 && <span class="acts"><button type="button" class="link" onClick={() => setAll(!all)}>{all ? '收起 ▴' : '展开 ▾'}</button></span>}</div>
    {value ? <div class="card hist-card"><HistoryList env={env} value={value} target={target} limit={all ? undefined : 3}/></div> : <Loading error={error}/>}</section>;
}

/** 看详情抽屉：谁改的（带等级）、在哪改的、改了什么、原因、批次、同一次写入、后来、去处（5.29 节）。 */
function AuditDetail({ env, row }: { env: Env; row: Data }) {
  const date = row.at.slice(0, 10);
  const same = useResource(`/audit?${new URLSearchParams({ by: row.by, from: date, to: date })}`, env, true);
  const ref = row.refs?.[0] ?? `${row.target.type}:${row.target.id}`;
  const later = useResource(historyPath(ref), env, true);
  const siblings = (same.value?.rows ?? []).flatMap((one: Data) => one.kind === 'import' ? one.entries ?? [] : [one])
    .filter((one: Data) => one.at === row.at && one.seq !== row.seq);
  const after = laterLines(later.value?.rows ?? [], row.seq, env.today);
  const go = destination(row);
  return <div class="audit-detail"><h2>改动详情</h2>
    <p class="lead">{kindName(row)} · {row.target?.name} · {yearDay(date, env.today)} {clock(row.at)}</p>
    <div class="kvs">
      <div class="kv"><span class="k">谁改的</span><span>{whoText(row)}</span></div>
      <div class="kv"><span class="k">在哪改的</span><span>{clientText(row)}</span></div>
      <div class="kv"><span class="k">改了什么</span><span><What row={row}/>{effectLine(row) && <div class="eff">{effectLine(row)}</div>}</span></div>
      <div class="kv"><span class="k">原因</span><span>{row.reason ?? <span class="faint">没写</span>}</span></div>
      <div class="kv"><span class="k">批次</span><span class={row.importId == null ? 'faint' : undefined}>{batchText(row)}</span></div>
      <div class="kv"><span class="k">同一次写入</span><span>{!same.value ? <Loading error={same.error}/> : siblings.length
        ? siblings.map((one: Data) => <div key={one.seq}>{one.target?.name}：{whatLines(one).join('；')}</div>) : <span class="faint">只有这一条</span>}</span></div>
    </div>
    <div class="pv"><div class="pv-h">后来</div>{!later.value ? <Loading error={later.error}/>
      : after.length ? <ul>{after.map((line) => <li key={line}>{line}</li>)}</ul> : <p class="faint">这条以后没有再改过。</p>}</div>
    <p class="ro-why">改动记录只记下来，不能在这里改或撤销。要改回，去改那个对象：改回也会记一条。</p>
    <div class="toolbar drawer-footer"><button type="button" onClick={() => env.drawer(null)}>关闭</button>
      {go && <a class="button" href={go.href} onClick={() => env.drawer(null)}>{go.label}</a>}</div></div>;
}

function Row({ env, row, sub = false, hl }: { env: Env; row: Data; sub?: boolean; hl?: number }) {
  return <tr class={`${sub ? 'sub' : ''}${row.seq === hl ? ' hl' : ''}`}>
    <td class="when"><b>{clock(row.at)}</b><span class="who">{whoText(row)}</span></td>
    <td class="obj">{row.target?.name}<span class="k">{objectKind(row, sub)}</span></td>
    <td class="what"><What row={row}/>{effectLine(row) && <div class="eff">{effectLine(row)}</div>}</td>
    <td class="why">{row.reason ?? <span class="faint">—</span>}</td>
    <td class="bt">{row.importId != null ? `第 ${row.importId} 批` : <span class="faint">—</span>}</td>
    <td class="op">{!sub && <button type="button" class="link" onClick={() => env.drawer(<AuditDetail env={env} row={row}/>)}
      aria-label={`看详情 ${row.target?.name ?? ''} ${clock(row.at)}`}>看详情</button>}</td></tr>;
}

function Batch({ env, row, hl }: { env: Env; row: Data; hl?: number }) {
  const [open, setOpen] = useState(false);
  return <><tr class="bsum">
    <td class="when"><b>{clock(row.at)}</b><span class="who">{row.byName}</span></td>
    <td class="obj">第 {row.importId} 批<span class="k">导入{row.fileName ? ` · ${row.fileName}` : ''}</span></td>
    <td class="what"><b>{batchSummary(row)}</b>{effectLine(row) && <div class="eff">{effectLine(row)}</div>}</td>
    <td class="why">{row.reason ?? <span class="faint">—</span>}</td>
    <td class="bt">第 {row.importId} 批</td>
    <td class="op">{!!row.entries?.length && <button type="button" class="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起 ▴' : '逐条看 ▾'}</button>}</td></tr>
    {open && [...row.entries].reverse().map((entry: Data) => <Row key={entry.seq} env={env} row={entry} sub hl={hl}/>)}</>;
}

/** 设置 · 改动记录。search 认 type、by、from、to、seq（亮出、打开这一条）。 */
export function AuditPage({ env, search }: { env: Env; search: string }) {
  const query = new URLSearchParams(search);
  const [type, setType] = useState(query.get('type') ?? '');
  const [by, setBy] = useState(query.get('by') ?? '');
  const [from, setFrom] = useState(query.get('from') ?? '');
  const [to, setTo] = useState(query.get('to') ?? '');
  const [more, setMore] = useState<{ rows: Data[]; next: number | null }>();
  const [failure, setFailure] = useState('');
  const hl = Number(query.get('seq')) || undefined;
  const filters = new URLSearchParams(Object.entries({ type, by, from, to }).filter(([, value]) => value));
  const path = `/audit${filters.size ? `?${filters}` : ''}`;
  const data = useResource(path, env, true);
  const people = useResource('/people', env, true);
  useEffect(() => setMore(undefined), [path, env.stamp, env.asOf]);
  const level = env.actor?.level ?? 0;
  const accounts = unified(env.session);
  // 从历史页签点“看这条记录”进来的：亮出这一条，打开看详情
  useEffect(() => {
    const row = hl && data.value?.rows.find((one: Data) => one.seq === hl);
    if (row) env.drawer(<AuditDetail env={env} row={row}/>);
  }, [!!data.value, hl]);
  const rows: Data[] = [...data.value?.rows ?? [], ...more?.rows ?? []];
  const next = more ? more.next : data.value?.nextCursor;
  const loadMore = async () => {
    setFailure('');
    try {
      const page = await request(`/audit?${new URLSearchParams([...filters, ['cursor', String(next)], ...env.asOf ? [['asOf', env.asOf]] : []])}`);
      setMore({ rows: [...more?.rows ?? [], ...page.rows], next: page.nextCursor });
    } catch (error) { setFailure(errorString(error)); }
  };
  const header = auditHeader(level, accounts);
  const conclusion = data.value && auditConclusion(data.value, !!filters.size);
  return <section class="audit-page">
    {conclusion && <p class="verdict">{conclusion.prefix}{conclusion.link && <a href={conclusion.link.href}>{conclusion.link.name}</a>}{conclusion.suffix}</p>}
    <div class="audit-filters">
      <div class="seg" role="group" aria-label="对象类型">{auditTabs(level, accounts).map(([key, name]) =>
        <button key={key} type="button" class={type === key ? 'on' : undefined} aria-pressed={type === key} onClick={() => setType(key)}>{name}</button>)}</div>
      <label class="inline">谁改的<select value={by} onChange={(event) => setBy(event.currentTarget.value)}>
        <option value="">所有人</option>{(people.value?.people ?? []).map((person: Data) => <option key={person.id} value={person.id}>{person.name}</option>)}
        <option value="系统">系统</option></select></label>
      <label class="inline">日子<input type="date" aria-label="从哪天" value={from} max={to || undefined} onChange={(event) => setFrom(event.currentTarget.value)}/>～
        <input type="date" aria-label="到哪天" value={to} min={from || undefined} onChange={(event) => setTo(event.currentTarget.value)}/></label>
      <span class="cnt num">{data.value ? `${data.value.total} 条` : ''}</span>
    </div>
    {header && <div class="perm">{header}</div>}
    {!data.value ? <Loading error={data.error}/> : !rows.length ? <p class="muted">这些条件下没有改动。</p>
      : <div class="card table-wrap"><table class="ch num">
        <thead><tr><th>时间 · 谁</th><th>对象</th><th>改了什么（改前 → 改后）</th><th>原因</th><th>批次</th><th><span class="sr-only">看详情</span></th></tr></thead>
        <tbody>{dayGroups(rows, env.today).map((group) => [<tr key={`d${group.day}`} class="day"><td colSpan={6}>{group.day}</td></tr>,
          ...group.rows.map((row: Data) => row.kind === 'upgrade' ? <tr key={`u${row.at}`} class="upg"><td colSpan={6}>{row.text}</td></tr>
            : row.kind === 'import' ? <Batch key={`b${row.importId}`} env={env} row={row} hl={hl}/> : <Row key={row.seq} env={env} row={row} hl={hl}/>)])}</tbody>
      </table></div>}
    {next != null && <div class="toolbar"><button type="button" onClick={() => void loadMore()}>再往前看</button></div>}
    {failure && <p class="alert error">{failure}</p>}
    <p class="faint foot-note">{footLine}</p>
  </section>;
}
