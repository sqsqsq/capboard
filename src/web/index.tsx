import { writeMetric } from './receipt-metric.ts';
import { calendarCaption, trialCaption } from './receipt-caption.ts';
import type { Impact as ImpactModel } from '../core/impact.ts';
import { previousCivilDay, Workdays, type Train } from '../core/calendar.ts';
import { availableDays, fullTestOverlap } from '../core/availability.ts';
import { mergePoolShortages } from '../core/pool-impact.ts';
import { DrawerLayer, HoverTip, Toast, type Receipt } from './feedback.tsx';
import { PeopleBoard, type PeopleDay } from './people-board.tsx';
import { terms } from './terms.ts';
import { roleLevelRows } from './v2-view.ts';
import { render, type ComponentChildren, type JSX } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { usedSources, type CapacityWindow, type Conflict } from '../core/capacity.ts';

type Data = Record<string, any>;
interface Env {
  asOf: string;
  today?: string;
  version: number;
  actor?: Data;
  stamp: number;
  refresh: (message?: string | Receipt, impact?: Data) => void;
  flash?: Receipt;
  drawer: (value: ComponentChildren) => void;
  choose: () => void;
  runWrite: (roles: readonly string[], action: (env: Env) => void) => void;
  runLevel: (level: number, action: (env: Env) => void) => void;
}

const nav = [['home', '首页'], ['overview', '班次'], ['items', '需求'], ['people', '人力'],
  ['queue', '排序会'], ['settings', '设置']] as const;

const versionManager = ['版本经理'];
const createRoles = ['产品', '版本经理'];

const api = 'api/v1';

async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  try { return await fetch(api + path, init); }
  catch { throw new Error(`连不上服务端（${location.origin}），请确认服务已启动`); }
}

async function request(path: string, init?: RequestInit): Promise<Data> {
  const response = await fetchApi(path, init);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? `请求失败（${response.status}）`);
  return body;
}

const send = (path: string, body: Data, method = 'POST') => request(path, {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const rowRoute = (page: string, id: string) => `${page}/${encodeURIComponent(id)}`;
const trialLink = (item: Data) => `#${rowRoute('items', item.id)}?trial=true`;
const display = (value: unknown) => value == null || value === '' ? '—'
  : Array.isArray(value) ? value.join('、') || '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);
const date = (value?: string) => value ? `${Number(value.slice(5, 7))} 月 ${Number(value.slice(8, 10))} 日` : '—';
const time = (value?: string) => value?.slice(0, 16).replace('T', ' ') ?? '—';
const range = (from?: string, to?: string) => from ? `${date(from)}～${date(to)}` : '—';
const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'UTC' });
const sealDate = (value?: string) => value ? `${date(value)}（${weekday.format(new Date(value))}）` : '—';
const dateSpan = (from: string, to: string) => from === to ? date(from)
  : from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(5, 7))} 月 ${Number(from.slice(8, 10))}～${Number(to.slice(8, 10))} 日` : range(from, to);
const role = (env: Env, ...roles: string[]) => !env.asOf && !!env.actor?.roles.some((item: string) => roles.includes(item));
const record = (form: HTMLFormElement) => new FormData(form);
const str = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const number = (form: FormData, name: string) => Number(str(form, name));
const errorString = (error: unknown) => (error instanceof Error ? error.message : String(error))
  .replace(/，见 [DQRFK]-\d+/g, '').replace(/\b[DQRFK]-\d+\b/g, '');

const canWrite = (env: Env, roles: readonly string[]) => !env.asOf
  && (!env.actor || roles.some((name) => env.actor?.roles.includes(name)));

function Term({ name, children }: { name: keyof typeof terms; children?: ComponentChildren }) {
  return <span class="term" tabIndex={0} data-help={terms[name]}>{children ?? name}</span>;
}

function Choice({ label, name, values, value, onChange }: {
  label: string; name: string; values: string[]; value: string; onChange?: (value: string) => void;
}) {
  return <fieldset class="choice-field"><legend>{label}</legend><div class="choice">{values.map((option) =>
    <label key={option}><input type="radio" name={name} value={option} defaultChecked={option === value}
      onChange={() => onChange?.(option)}/><span>{option}</span></label>)}</div></fieldset>;
}

/** 下拉一律受控：值放在 state 里，从库里的值起步。不用 defaultValue（select 上不生效）。 */
function Select({ initial, onChange, children, ...rest }: Omit<JSX.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> & {
  initial?: string | number | null; onChange?: (value: string) => void; children: ComponentChildren;
}) {
  const [value, setValue] = useState(initial == null ? '' : String(initial));
  return <select {...rest} value={value} onChange={(event) => { setValue(event.currentTarget.value); onChange?.(event.currentTarget.value); }}>{children}</select>;
}

function BoardingVerdict({ item, explain = false }: { item: Data; explain?: boolean }) {
  const forecast = item.forecast ?? {};
  const expected = forecast.train;
  const promise = item.committedTrain;
  if (item.type !== '需求') return <>不上车</>;
  if (promise === '双月版本') return <>双月版本</>;
  if (item.boardedTrain) return <span class="positive">✓ 已上 {item.boardedTrain}</span>;
  const same = !!expected && expected === promise;
  const committed = explain ? <Term name="承诺"/> : '承诺';
  return <><span class={forecast.risk ? 'negative' : same ? 'positive' : ''}>
    {forecast.risk ? (expected ? '要到 ' + expected : '有误车风险') : expected ? (same ? '✓ ' : '') + '能上 ' + expected : '还没排到班次'}
    {forecast.cloudToCheck && <>（云侧另核）</>}</span>
    {same ? <>，和{committed}一致</> : promise && <>，{committed}的是 {promise}</>}</>;
}

function WriteButton({ env, roles, onAction, children, primary, available = true, label }: {
  env: Env; roles: readonly string[]; onAction: (env: Env) => void; children: ComponentChildren;
  primary?: boolean; available?: boolean; label?: string;
}) {
  if (!available || !canWrite(env, roles)) return null;
  return <button type="button" class={primary ? 'primary' : undefined} aria-label={label}
    onClick={() => env.runWrite(roles, onAction)}>{children}</button>;
}

function useResource(path: string | undefined, env: Pick<Env, 'asOf' | 'stamp'>, keepOnRefresh = false) {
  const [value, setValue] = useState<Data>();
  const [error, setError] = useState('');
  const resourceKey = useRef('');
  useEffect(() => {
    let active = true;
    const next = `${env.asOf}/${path}`;
    if (!keepOnRefresh || resourceKey.current !== next) setValue(undefined);
    resourceKey.current = next;
    setError('');
    if (!path) return;
    const query = env.asOf ? `${path.includes('?') ? '&' : '?'}asOf=${env.asOf}` : '';
    request(path + query).then((result) => { if (active) setValue(result); }, (failure) => {
      if (active) { setValue(undefined); setError(errorString(failure)); }
    });
    return () => { active = false; };
  }, [path, env.asOf, env.stamp]);
  return { value, error };
}

function Loading({ error }: { error?: string }) {
  return error ? <p class="alert error" role="alert">{error}</p> : <p class="muted" role="status">正在读取数据…</p>;
}

function Table({ headings, rows, muted, reorder, openRow, empty = '这里还没有记录。有相关数据后会列在这里。' }: {
  headings: string[]; rows: ComponentChildren[][]; muted?: boolean[]; reorder?: (from: number, to: number) => void; empty?: string; openRow?: (index: number) => void;
}) {
  if (!rows.length) return <p class="muted">{empty}</p>;
  const hasValue = (value: ComponentChildren): boolean => Array.isArray(value) ? value.some(hasValue) : value != null && value !== false && value !== true && value !== '' && value !== '—';
  const shown = headings.map((_, index) => rows.some((row) => hasValue(row[index])));
  const compact = headings.map((heading) => /日期|工作日|封版|开工|依赖就绪|预计班次|承诺班次|班次$|时间$|状态|日$|人天|人数|顺序|^总量|^已占|^空余|^变化前|^变化后|^开发段|^测试段|^开发估算|^依次试算|^预计完成$|^预计上车$/.test(heading));
  return <div class="table-wrap"><table><thead><tr>{headings.map((heading, index) => shown[index] && <th key={index} scope="col">{heading}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i} class={muted?.[i] ? 'disabled' : ''} draggable={!!reorder} onClick={openRow ? () => openRow(i) : undefined} data-open={openRow ? '' : undefined}
      onDragStart={(event) => { if (reorder) event.dataTransfer?.setData('application/x-capboard-order', String(i)); }}
      onDragOver={(event) => { if (reorder && event.dataTransfer?.types.includes('application/x-capboard-order')) event.preventDefault(); }}
      onDrop={(event) => {
        const index = event.dataTransfer?.getData('application/x-capboard-order');
        if (!reorder || !index) return;
        event.preventDefault();
        const from = Number(index);
        if (Number.isInteger(from) && from >= 0 && from < rows.length && from !== i) reorder(from, i);
      }}>{row.map((column, j) => shown[j] && <td key={j} class={compact[j] || typeof column === 'number' ? 'nowrap' : undefined}>{openRow && j === shown.indexOf(true) ? <button class="link row-link" onClick={(event) => { event.stopPropagation(); openRow(i); }}>{column}</button> : column === '—' ? null : column}</td>)}</tr>)}</tbody>
  </table></div>;
}

function Panel({ title, children }: { title?: string; children: ComponentChildren }) {
  return <section class="panel">{title && <h2>{title}</h2>}{children}</section>;
}

function Qty({ value }: { value?: number }) {
  return <span class={value != null && value < 0 ? 'negative' : ''}>{value ?? '—'}</span>;
}

const statusColors: Record<string, string> = {
  排队: 'queued', 已接纳: 'accepted', 进行中: 'active', 已完成: 'done', 已取消: 'cancelled', 退回: 'returned',
  误车风险: 'risk', 到期未验收: 'risk', 等测试: 'waiting',
};
function Status({ value }: { value: string }) {
  return <span class={`status ${statusColors[value] ?? ''}`}><i aria-hidden="true"/>{value}</span>;
}

function Impact({ value, env }: { value: Data; env: Env }) {
  const trains = value.trains ?? [];
  const pooled = 'newDelays' in value;
  const needNames = value.itemTrains?.length || value.newRisks?.length;
  const items = useResource(needNames ? pooled ? '/board?types=需求,专项,穿刺' : '/items' : undefined, env, true);
  const names = new Map<string, string>((items.value?.items ?? []).map((item: Data) => [item.id, item.name]));
  const nameFor = (id: string) => names.get(id) ?? (items.error || items.value ? id : '正在读取事务名称…');
  if (!trains.length && !value.itemTrains?.length && !value.newOverloads?.length && !value.newRisks?.length && !value.newDelays?.length) return <p>没有影响</p>;
  return <div>
    {!!trains.length && (pooled ? <Table headings={['班次', 'SE 余量', '开发余量', '测试余量', '池的变化']} rows={trains.map((row: Data) =>
      [row.train, peopleAmount(row.se.remaining), peopleAmount(row.dev.remaining), peopleAmount(row.test.remaining),
        row.pools.filter((pool: Data) => pool.remaining[0] !== pool.remaining[1] || pool.people[0] !== pool.people[1])
          .map((pool: Data) => `${pool.name ?? pool.pool} ${peopleAmount(pool.remaining)}`).join('；')])}/>
      : <Table headings={['班次', '开发空余', '测试空余']} rows={trains.map((train: Data) =>
        [train.train, train.devFree.join(' → '), train.testFree.join(' → ')])}/>)}
    {value.itemTrains?.map((item: Data) => <p key={item.item}>{nameFor(item.item)}：{display(item.from)} → {display(item.to)}</p>)}
    {value.newRisks?.map((item: string) => <p class="negative" key={item}>{nameFor(item)}：新增误车风险</p>)}
    {value.newDelays?.map((item: string) => <p class="negative" key={item}>{nameFor(item)}预计延期</p>)}
    {value.newOverloads?.map((issue: Data, i: number) => <p class="negative" key={i}>{issue.personName ?? issue.person ?? issue.poolName ?? issue.pool} {issue.date ? date(issue.date) : range(issue.from, issue.to)} {issue.shortage ? `超载 ${humanNumber(issue.shortage)} 人` : issue.type}{issue.cause && ` · ${issue.cause}`}</p>)}
  </div>;
}

function Sources({ train, pool, env, ids }: { train: string; pool: string; env: Env; ids?: string[] }) {
  const data = useResource(`/trains/${train}/sources?pool=${encodeURIComponent(pool)}&metric=used`, env);
  if (!data.value) return <Loading error={data.error}/>;
  const value = data.value;
  return <><h2>{train} · {pool}池来源</h2><p>总量 {value.total} 人天，已占 {value.used} 人天，空余 <Qty value={value.free}/> 人天</p>
    <Table headings={['占用', '人员', '人天', '来源']} rows={value.sources.filter(({ occupation }: Data) => !ids || ids.includes(occupation.sourceId)).map(({ occupation: item, personDays }: Data) => [
      item.name, item.person ?? (item.seats ? `待定 ${item.seats} 人` : '并行占用'), personDays,
      item.sourceRef.importId ? `第 ${item.sourceRef.importId} 次导入 · ${item.sourceRef.importRow}`
        : item.sourceRef.seq ? `第 ${item.sourceRef.seq} 条写入` : '内置日历配置',
    ])}/><h3>每天的空闲人数</h3><Table headings={['工作日', '空闲人数']} rows={value.days.map((day: Data) =>
      [date(day.date), <Qty value={day.free}/>])}/></>;
}

function boardingLink(train: string): string {
  return `#items?${new URLSearchParams({ train, boarding: 'true' })}`;
}

function TrainDetails({ env, id, overlay }: { env: Env; id: string; overlay: boolean }) {
  const path = `/trains/${encodeURIComponent(id)}`;
  const details = useResource(path, env);
  const overview = useResource(overlay ? '/overview?overlay=true' : '/overview', env, true);
  const items = useResource(`/items?train=${encodeURIComponent(id)}&boarding=true`, env);
  const [section, setSection] = useState('');
  const report = useResource(section === 'report' ? `${path}/report` : undefined, env);
  const [copied, setCopied] = useState(false);
  if (!details.value) return <Loading error={details.error}/>;
  const { train, window, boarding, boarded, nextTrains } = details.value;
  const trains = overview.value?.trains ?? [];
  const estimate = trains.find((row: Data) => row.train === id);
  const expected = (items.value?.items ?? []) as Data[];
  const list = `${train.train} 上车清单\n${(boarded ?? []).map((item: Data) => `${item.id}\t${item.name}`).join('\n')}`;
  function download() {
    const url = URL.createObjectURL(new Blob([`\ufeff${list}`], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${train.train}-上车清单.txt`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function boardingForm(active: Env, item: Data, boarded: boolean) {
    active.drawer(<><h2>{boarded ? '上车' : '本班未上车'} · {item.name}</h2>
      <EditForm env={active} subject={item} path={`${path}/boarding`} title="确认" fields={(form) => ({ itemId: item.id, boarded,
        ...(boarded ? { merged: form.has('merged') } : { nextTrain: str(form, 'nextTrain') || null, reason: str(form, 'reason') }) })}>
        {boarded ? <label class="inline"><input type="checkbox" name="merged" required/>已按各侧截止合入主干</label> : <>
          <label>原因<input name="reason" required/></label>
          {nextTrains.length ? <label>下一候选班次<select name="nextTrain" required><option value="">请选择</option>
            {nextTrains.map((next: string) => <option key={next}>{next}</option>)}</select></label> : <p>下一候选班次：超出日历范围</p>}
        </>}
      </EditForm></>);
  }
  const fill = report.value?.fill;
  return <><a class="link" href="#overview">← 班次</a>
    <div class="page-heading detail-heading"><div><h1>{train.train} 班</h1><p class="kicker">{sealDate(train.seal)}封版 · {date(train.release)}发布
      {window && <> · 还有 {window.开发.days.length} 个工作日</>}</p></div>
      {window && <label class="inline"><input type="checkbox" checked={overlay}
        onChange={(event) => { location.hash = trainHref(id, event.currentTarget.checked); }}/>显示试算</label>}</div>
    {overlay && <p class="muted">含试算</p>}
    {window && overview.value && <div class="card train-pools">{displayPools.map((pool) =>
      <TrainPool key={pool} env={env} train={train} trains={trains} pool={pool} summary={window[pool]} hypothetical={estimate?.hypothetical?.[pool]}/>)}</div>}
    <section class="sec"><h2 class="sec-h"><Term name="上车"/></h2><div class="list"><div class="row">
      <div><a class="title" href={boardingLink(id)}>预计上车 {expected.length} 条{expected.length ? '：' + expected.map((item) => item.name).join('、') : ''}</a>
        {expected.map((item) => <div class="sub" key={item.id}>{date(item.forecast?.finish)}完成
          {item.forecast?.margin != null && <>，离封版还有 {item.forecast.margin} 个工作日</>} · 承诺 {display(item.committedTrain)}</div>)}
        {!!estimate?.riskCount && <div class="negative">误车风险 {estimate.riskCount} 条</div>}</div>
      {boarding && <div class="toolbar"><button onClick={() => setSection(section === 'list' ? '' : 'list')}>上车清单</button>
        <button onClick={() => setSection(section === 'boarding' ? '' : 'boarding')}>封版检查</button>
        {details.value.asOf.today >= train.release && <button onClick={() => setSection(section === 'report' ? '' : 'report')}>发车报告</button>}</div>}
    </div></div></section>
    {section === 'list' && <Panel title="上车清单"><pre>{list}</pre><div class="toolbar">
      <button onClick={async () => { await navigator.clipboard.writeText(list); setCopied(true); }}>{copied ? '已复制' : '复制'}</button>
      <button onClick={download}>下载</button></div></Panel>}
    {section === 'boarding' && <Panel title="封版检查">
      <Table headings={['需求', '承诺班次', '预计班次', '端侧封版日', '云侧封版日', '验收通过', '上车结论']} rows={boarding.map((item: Data) => [
        <a class="nowrap" href={`#${rowRoute('items', item.id)}`}>{item.name}</a>, display(item.committedTrain), display(item.expectedTrain), date(item.seal),
        item.cloudSeal ? <>{date(item.cloudSeal)}{item.cloudDoneDate && <div>云侧完成 {date(item.cloudDoneDate)}</div>}</> : '—',
        item.acceptance ? `${date(item.acceptance.date)}${item.acceptance.reportNo ? ` · ${item.acceptance.reportNo}` : ''}` : '未登记',
        item.boardedTrain ? `已上 ${item.boardedTrain}` : <>{item.missed && <p>本班未上车 · {item.missed.reason} · 下一候选 {item.missed.nextTrain}</p>}
          <div class="toolbar"><WriteButton env={env} roles={versionManager} onAction={(active) => boardingForm(active, item, true)}>上车</WriteButton>
            <WriteButton env={env} roles={versionManager} onAction={(active) => boardingForm(active, item, false)}>本班未上车</WriteButton></div></>,
      ])}/>
      <button type="button" onClick={() => setSection("list")}>上车清单</button>
    </Panel>}
    {section === 'report' && <Panel title="发车报告">{!report.value ? <Loading error={report.error}/> : <>
      <p>误车 {report.value.misses.length} 条 · 同时进行的需求最多 {report.value.maximumConcurrent} 条。</p>
      {report.value.misses.map((item: Data) => <p key={item.id}>{item.name}：{item.reason}</p>)}
      <Table headings={['需求', '提出日期', '上线日期', '提出到上线工作日']} rows={report.value.leadTimes.map((item: Data) =>
        [item.name, date(item.proposedOn), date(item.release), item.workdays])}/>
      <p>是否按时发车 {fill.onTime == null ? '—' : fill.onTime ? '是' : '否'} · 全量测试实际人天 {display(fill.fullTestPersonDays)} · 发布后缺陷 {display(fill.defects)}</p>
      <WriteButton env={env} roles={versionManager} onAction={(active) => active.drawer(<><h2>补填发车报告</h2>
        <EditForm env={active} path={`${path}/report`} method="PUT" fields={(form) => ({
          onTime: str(form, 'onTime') ? str(form, 'onTime') === 'yes' : undefined,
          fullTestPersonDays: str(form, 'fullTest') ? number(form, 'fullTest') : undefined,
          defects: str(form, 'defects') ? number(form, 'defects') : undefined,
        })}><label>是否按时发车<select name="onTime" value={fill.onTime == null ? '' : fill.onTime ? 'yes' : 'no'}>
          <option value="">请选择</option><option value="yes">是</option><option value="no">否</option></select></label>
          <label>全量测试实际人天<input name="fullTest" type="number" min="0" step="any" value={fill.fullTestPersonDays}/></label>
          <label>发布后缺陷<input name="defects" type="number" min="0" value={fill.defects}/></label>
        </EditForm></>)}>补填</WriteButton>
    </>}</Panel>}
  </>;
}

const displayPools = ['开发', '测试'] as const;
type DisplayPool = typeof displayPools[number];
type PoolDay = CapacityWindow['days'][number] & { waiting?: { name: string; people: string[]; seats?: number }[]; hypotheticalFree?: number };
type Occupation = PoolDay['occupations'][number];

const countColor = (count?: number) => count == null ? '' : count < 0 ? 'negative' : count === 0 ? 'warn' : '';
const shortDate = (day: string) => day.slice(5).split('-').map(Number).join('/');
const shortNames = (rows: Occupation[]) => [...new Set(rows.map((row) => row.name))].join('、');
const fullTestSpan = (days: string[]) => dateSpan(days[0], days.at(-1)!);
const trainHref = (train: string, overlay = false) => `#overview/${encodeURIComponent(train)}${overlay ? '?overlay=true' : ''}`;
const currentTrain = (data?: Data) => data?.trains.find((train: Data) => train.train === data.current) as Data | undefined;

function groupedNames(names: string[]) {
  const match = names[0].match(/^(.*?)(\d+)$/);
  if (match && names.length > 1 && names.every((name, i) => name === match[1] + (Number(match[2]) + i))) {
    return `${names[0]}～${Number(match[2]) + names.length - 1}`;
  }
  return names.join('、');
}

function SeatGrid({ days, env, label, seal, names, showNames, highlight, seals, fullDays }: {
  days: PoolDay[]; env: Env; label: string; seal?: string; names?: string[]; showNames?: boolean; highlight?: string; seals?: string[]; fullDays?: PoolDay[];
}) {
  if (!days.length) return <p class="muted">这个窗口没有工作日。</p>;
  const occupants = names ?? [...new Set(days.flatMap((day) => day.inPool))];
  const pending = new Map<string, Occupation>();
  for (const day of days) for (const occupation of day.occupations) {
    if (!occupation.person) pending.set(occupation.sourceId, occupation);
  }
  const personRows = occupants.map((person) => ({ key: person, name: person, cells: days.map((day) => day.occupations.filter((row) => row.person === person)), absent: days.map((day) => !day.inPool.includes(person)) }));
  const byPattern = new Map<string, typeof personRows>();
  if (highlight) for (const row of personRows) {
    const pattern = row.cells.map((cell, i) => row.absent[i] ? '-' : cell.some((entry) => entry.sourceId === highlight) ? 'n' : Number(!!cell.length)).join('');
    const group = byPattern.get(pattern) ?? [];
    group.push(row);
    byPattern.set(pattern, group);
  }
  const grouped = highlight ? [...byPattern.values()].map((group) => ({ ...group[0], name: groupedNames(group.map((row) => row.name)),
    cells: days.map((_, i) => group.flatMap((row) => row.cells[i])) })) : personRows;
  const rows = [...grouped, ...[...pending].map(([id, occupation]) => ({
    key: id, name: occupation.seats && occupation.phase !== '并行' ? `待定 ${occupation.seats} 人` : occupation.name,
    cells: days.map((day) => day.occupations.filter((row) => !row.person && row.sourceId === id)),
    absent: [] as boolean[], sourceName: occupation.name,
  }))];
  function source(title: string, rows: Occupation[], day?: PoolDay) {
    env.drawer(<><h2>{title}</h2>{day && <p>空闲人员：{display(day.freePersons)}。待定 {day.seats} 人，并行占用 {day.parallel} 人。</p>}
      <Table headings={['事务', '阶段', '起止日期', '来源']} empty="当天没有占用" rows={rows.map((row) =>
        [row.name, row.phase, dateSpan(row.days[0], row.days.at(-1)!), 'seq' in row.sourceRef
          ? row.sourceRef.importRow ? `第 ${row.sourceRef.importId} 次导入 · ${row.sourceRef.importRow}` : `第 ${row.sourceRef.seq} 条写入`
          : '内置日历配置'])}/></>);
  }
  const bands = !!showNames || days.length > 12 && !highlight;
  return <div class="seat-scroll"><table class={`seat-table${bands ? ' banded' : ''}`} aria-label={label}>
    <thead><tr><th scope="col">人员</th>{days.map((day) => <th scope="col" class={day.date === seal || seals?.includes(day.date) ? 'seal' : ''} key={day.date}>{shortDate(day.date)}</th>)}<th scope="col">安排</th></tr></thead>
    <tbody>{rows.map((row) => {
      const signature = (i: number) => JSON.stringify([row.cells[i].map((entry) => [entry.sourceId, 'overdue' in entry && entry.overdue]),
        row.absent[i], days[i].waiting?.filter((entry) => entry.people.includes(row.name) || 'sourceName' in row && row.sourceName === entry.name && entry.seats).map((entry) => entry.name)]);
      const finish = (fullDays ? days : undefined)?.findLast((day) => day.occupations.some((entry) => entry.person === row.name));
      const latest = (finish?.occupations.filter((entry) => entry.person === row.name).map((entry) => entry.days.at(-1)!)
        ?? []).sort().at(-1);
      const lastVisible = days.at(-1)?.date;
      const freeFrom = latest && lastVisible && latest < lastVisible && fullDays?.find((day) => day.date > latest && day.freePersons.includes(row.name));
      const tail = fullDays && occupants.includes(row.name) ? freeFrom ? shortDate(freeFrom.date) + ' 起空'
        : latest ? '到 ' + shortDate(latest) : '空着' : fullDays ? '' : shortNames(row.cells.flat()) || (highlight ? '名下没活' : '');
      return <tr key={row.key}><th scope="row">{fullDays && occupants.includes(row.name) ? <button class="link row-link" onClick={() => {
      const byItem = new Map(fullDays.flatMap((day) => day.occupations.filter((entry) => entry.person === row.name))
        .map((entry) => [entry.sourceId, entry]));
      env.drawer(<><h2>{row.name}的事务</h2>{byItem.size ? <ul>{[...byItem.values()].map((entry) => <li key={entry.sourceId}>
        {entry.sourceId.startsWith('SW-') ? <a href={'#' + rowRoute('items', entry.sourceId)}>{entry.name}</a> : entry.name}
      </li>)}</ul> : <p>分到这个人名下后，会在这里列出事务。</p>}</>);
    }}>{row.name}</button> : row.name}</th>{row.cells.map((cell, i) => {
      const day = days[i];
      const join = bands && cell.length > 0;
      if (join && i > 0 && signature(i - 1) === signature(i)) return null;
      let span = 1;
      if (join) while (i + span < days.length && signature(i + span) === signature(i)) span++;
      const combined = span === 1 ? cell : [...new Map(row.cells.slice(i, i + span).flat().map((entry) =>
        [entry.sourceId + entry.phase, entry])).values()];
      const description = shortNames(combined);
      const pairing = combined.find((entry) => entry.person && entry.pool === '开发' && entry.phase === '测试');
      const risk = showNames && (cell.length > 1 || (cell.length > 0 && 'overdue' in cell[0] && cell[0].overdue));
      const caption = risk && combined.some((entry) => 'overdue' in entry && entry.overdue) ? description + ' · 到期未验收' : pairing && span > 2 ? description + ' · ' + shortDate(pairing.days[0]) + ' 起配合测试' : description;
      const waiting = showNames ? day.waiting?.filter((entry) => entry.people.includes(row.name) || 'sourceName' in row && row.sourceName === entry.name && entry.seats) ?? [] : [];
      const label = row.name + " " + date(day.date) + " " + description;
      const style = 'cell ' + (cell.some((entry) => entry.sourceId === highlight) ? 'n' : cell[0]?.person ? 't' : 'p') + (risk ? ' cell-risk' : '');
      return <td key={day.date} colSpan={span}>{cell.length ? highlight
        ? <span class={style} data-help={description}/>
        : <button type="button" class={style} data-help={description} aria-label={label}
          onClick={() => source(row.name + ' · ' + date(day.date), combined)}>{bands && caption}</button>
        : waiting.length ? <button type="button" class="cell cell-wait" onClick={() => env.drawer(<><h2>等测试</h2>
          {waiting.map((entry) => {
            const next = fullDays?.find((later) => later.date > day.date && later.occupations.some((occupation) =>
              occupation.name === entry.name && occupation.phase === '测试'));
            return <p key={entry.name}>{next ? date(next.date) + '回到' + entry.name + '（配合测试）' : entry.name + '，等测试开始后再排。'}</p>;
          })}</>)}>等测试</button>
        : <span class="cell"
          data-help={row.absent[i] ? '不在池' : waiting.length ? waiting.map((entry) => entry.name).join('、') : '空闲'}>
          {row.absent[i] ? '—' : waiting.length ? '等测试' : ''}</span>}</td>;
    })}<td class="seat-what">{tail}</td></tr>;
    })}
    <tr class="seat-count"><th scope="row">空闲人数</th>{days.map((day) => <td key={day.date}>
      {highlight ? <span class={countColor(day.free)}>{day.free}</span>
        : <button type="button" class={'link ' + countColor(day.free)} onClick={() => source(date(day.date) + ' · ' + label, day.occupations, day)}>
          {day.free}{day.hypotheticalFree !== undefined && day.hypotheticalFree !== day.free && <> → {display(day.hypotheticalFree)}</>}
        </button>}</td>)}<td/></tr></tbody>
  </table></div>;
}

function CapacityBar({ summary, env, train, pool, hypothetical }: {
  summary: CapacityWindow; env: Env; train: string; pool: DisplayPool; hypothetical?: CapacityWindow;
}) {
  const totals = new Map<string, { name: string; personDays: number; ids: string[] }>();
  for (const { occupation, personDays } of usedSources(summary.days)) {
    const part = totals.get(occupation.sourceId) ?? { name: occupation.name, personDays: 0, ids: [occupation.sourceId] };
    part.personDays += personDays;
    totals.set(occupation.sourceId, part);
  }
  const sorted = [...totals.values()].filter((part) => part.personDays).sort((a, b) => b.personDays - a.personDays);
  const parts = sorted.length <= 4 ? sorted : [...sorted.slice(0, 3), {
    name: '其他', ids: sorted.slice(3).flatMap((part) => part.ids), personDays: sorted.slice(3).reduce((sum, part) => sum + part.personDays, 0),
  }];
  const sources = (ids?: string[]) => env.drawer(<Sources train={train} pool={pool} env={env} ids={ids}/>);
  const description = '已占 ' + summary.used + ' / 共 ' + summary.total + ' · 空 ' + summary.free
    + (hypothetical && hypothetical.free !== summary.free ? ' → ' + hypothetical.free : '') + ' 人天';
  return <div><div class="capacity-label"><button type="button" class="link metric-help" onClick={() => sources()}
    data-help={description}>到封版前的人力，被谁占着</button></div>
    <div class="cap" data-help={description} aria-label={description}>{parts.map((part, i) => <button key={i} type="button"
      class={'c' + (i + 1)} data-help={part.name + '：' + part.personDays + ' 人天'}
      aria-label={part.name + '：' + part.personDays + ' 人天'} onClick={() => sources(part.ids)}
      style={{ width: (100 * part.personDays / Math.max(1, summary.total, summary.used)) + '%' }}/>)}
      <button type="button" class="cap-free" data-help={description} aria-label={description} onClick={() => sources()}/></div>
    <div class="legend">{parts.map((part, i) => <button key={i} class="link" data-help={part.name + '：' + part.personDays + ' 人天'}
      onClick={() => sources(part.ids)}><i class={'c' + (i + 1)}/>{part.name}</button>)}
      <button class="link" data-help={description} onClick={() => sources()}><i/>空着</button></div>
  </div>;
}

function changeDescription(days: PoolDay[], minimum: number | undefined): string {
  if (!days.length) return '没有可比较的工作日';
  const first = days[0];
  if (first.free === minimum) {
    const index = days.findIndex((day) => day.free !== first.free);
    if (index < 0) return `到封版前每天都是 ${first.free} 人`;
    const next = days[index];
    const freed = days[index - 1].occupations.filter((row) => row.person && next.freePersons.includes(row.person));
    return `${date(next.date)}起 ${next.free} 人${freed.length ? `：${freed.map((row) => `${row.person} 做完${row.name}`).join('、')}` : ''}`;
  }
  const runs: { dates: string[]; reason: string }[] = [];
  for (const day of days) {
    if (day.free !== minimum) continue;
    const difference = day.occupations.filter((row) => !first.occupations.some((old) => old.sourceId === row.sourceId && old.person === row.person));
    const selected = difference.length ? difference : day.occupations;
    const reason = [...new Set(selected.map((row) => `${row.person ?? (row.seats ? `待定 ${row.seats} 人` : '')} ${day.pool === '测试' ? '在测' : '在做'}${row.name}`.trim()))].join('、');
    const last = runs.at(-1);
    if (last?.reason === reason && days[days.indexOf(day) - 1]?.date === last.dates.at(-1)) last.dates.push(day.date);
    else runs.push({ dates: [day.date], reason });
  }
  return runs.map(({ dates, reason }) => `${fullTestSpan(dates)} ${reason || `还空 ${minimum} 人`}`).join('；');
}

function TrainPool({ env, pool, train, trains, summary, hypothetical }: {
  env: Env; pool: DisplayPool; train: Data; trains: Data[]; summary: CapacityWindow; hypothetical?: CapacityWindow;
}) {
  const { minimum, skipped, days } = availableDays(summary, pool, train as { seal: string }, trains);
  const adjusted = hypothetical ? availableDays(hypothetical, pool, train as { seal: string }, trains).minimum : undefined;
  return <section class="train-pool"><div class="pool-head"><div><div class="muted">{pool}还空</div>
    <div class={`medium-number ${countColor(adjusted ?? minimum)}`}>{minimum ?? '—'}{adjusted !== undefined && minimum !== adjusted ? ` → ${adjusted}` : ''}<small>人</small></div>
    <div class="sub">{changeDescription(days, minimum)}</div></div>
    <CapacityBar env={env} summary={summary} train={train.train} pool={pool} hypothetical={hypothetical}/>
  </div>
    <SeatGrid env={env} days={hypothetical ? summary.days.map((day, i) => ({ ...day, hypotheticalFree: hypothetical.days[i]?.free })) : summary.days} seal={train.seal} label={`${pool}池每日占用`}/>
    <p class="faint grid-note">灰色是有活，白色是空着，斜线是待定席位或池内统一占用；最后一列 {shortDate(train.seal)} 是封版日。</p>
    {skipped && <p class="sub">{fullTestSpan(skipped.days)}是 {skipped.train} 的全量测试，{skipped.all && '测试全员在测，'}还空几人不算这 {skipped.days.length} 天。</p>}
    {pool === '测试' && !!train.fullTestDays?.length && <p class="sub">封版以后 {fullTestSpan(train.fullTestDays)}是 {train.train} 的<Term name="全量测试"/>，占 {train.fullTestSeats} 名测试。</p>}
  </section>;
}

function CurrentTrainCard({ data }: { data: Data }) {
  const train = currentTrain(data);
  if (!train?.capacity) return <p class="muted">暂无可排班次。</p>;
  return <section aria-label="当前班次"><h1 class="kicker">{train.train} 班 · {sealDate(train.seal)}封版 · 还有 {train.capacity.开发.days.length} 个工作日</h1>
    <div class="card pair">{displayPools.map((pool) => {
      const { minimum, skipped } = availableDays(train.capacity[pool], pool, train as { seal: string }, data.trains);
      return <div key={pool}><div class="muted">{pool}{pool === '开发' ? <Term name="还空"/> : '还空'}</div><div class={`big ${countColor(minimum)}`}>{minimum ?? '—'}<small>人</small></div>
        <div class="muted">{minimum === undefined ? '没有可比较的工作日' : minimum > 0
          ? skipped ? `除 ${fullTestSpan(skipped.days)}全量测试，每天都有` : '到封版前每天都有'
          : minimum === 0 ? '有的日子一个都不空' : `有的日子缺 ${-minimum} 人`}</div></div>;
    })}</div>
    <p class="current-link"><a class="link" href={trainHref(train.train)}>看 {train.train} 每个人哪天空 →</a></p>
  </section>;
}

function Overview({ env }: { env: Env }) {
  const [overlay, setOverlay] = useState(() => new URLSearchParams(location.hash.split('?')[1]).get('overlay') === 'true');
  const data = useResource(`/overview${overlay ? '?overlay=true' : ''}`, env, true);
  const saved = useResource(overlay ? '/trials/saved' : undefined, env, true);
  if (!data.value) return <Loading error={data.error}/>;
  const { trains, current } = data.value;
  const today = data.value.asOf.today;
  let departing = 0;
  const shown = (trains as Data[]).filter((train) => train.seal >= today && departing < 4 && (!train.depart || ++departing));
  const testSkips = shown.flatMap((train) => {
    const skipped = train.capacity && fullTestOverlap(train.capacity.测试, train as { seal: string }, trains);
    return skipped ? [skipped] : [];
  });
  const sameTestDays = testSkips.length > 0 && testSkips.every((line) => line.days.length === testSkips[0].days.length);
  const firstUpper = shown.find((train) => train.depart && train.train !== current && !train.expectedBoarding.length)?.train;
  const past = (trains as Data[]).filter((train) => train.depart && train.seal < today).reverse();
  return <>
    <div class="page-heading"><div><h1>接下来四班，各<Term name="还空"/>几人</h1><p class="kicker">人数是到封版前每天都空着的人。点一班看每个人哪天空、上车清单和发车报告。</p></div>
      <label class="inline"><input type="checkbox" checked={overlay} onChange={(event) => setOverlay(event.currentTarget.checked)}/>显示试算</label></div>
    {overlay && <p class="muted">含试算</p>}
    <div class="card grid-rows train-list"><div class="gr gh"><span>班次</span><span>开发</span><span>测试</span><span>预计上车</span><span/></div>
      {shown.map((train) => <a class={`gr ${train.train === current ? 'cur' : !train.depart ? 'muted' : ''}`} key={train.train}
        href={trainHref(train.train, overlay)}>
        <span><strong>{train.train}</strong>{train.train === current && <span class="tag current-tag">当前</span>}
          <span class="sub block">{date(train.seal)}封版{train.train === current ? ` · 还有 ${train.capacity?.开发.days.length ?? 0} 个工作日`
            : !train.depart ? ` · ${date(train.release)}发布` : ''}</span></span>
        {displayPools.map((pool) => {
          const minimum = train.capacity ? availableDays(train.capacity[pool], pool, train as { seal: string }, trains).minimum : undefined;
          const adjusted = train.hypothetical ? availableDays(train.hypothetical[pool], pool, train as { seal: string }, trains).minimum : undefined;
          return <span key={pool} class={countColor(adjusted ?? minimum)}>{minimum == null ? '—' : `${minimum}${adjusted !== undefined && adjusted !== minimum ? ` → ${adjusted}` : ''} 人`}</span>;
        })}
        <span>{!train.depart ? '不发车' : train.expectedBoarding.map((item: Data) => item.name).join('、') || '还没有'}
          {!!train.riskCount && <span class="negative sub block">{train.riskCount} 条误车风险</span>}</span><span aria-hidden="true">›</span></a>)}
    </div>
    <p class="faint">测试人数不算前一班全量测试的{sameTestDays ? ` ${testSkips[0].days.length} 天` : "日子"}{sameTestDays && testSkips.every((line) => line.all) ? "，这几天测试全员在测" : ""}。{firstUpper ? `${firstUpper} 起还没有事务排进来的班次，人数只是上限。` : ""}</p>
    {!!past.length && <details><summary>已封版的班次</summary><ul>{past.map((train) => <li key={train.train}>
      <a href={trainHref(train.train)}>{train.train} · {date(train.seal)}封版</a></li>)}</ul></details>}
    {overlay && !!saved.value?.trials.length && <details><summary>已保存的试算</summary>
      <Table headings={['名称', '保存人', '预计班次', '操作']} rows={saved.value.trials.map((trial: Data) =>
        [trial.name ?? '未命名试算', trial.byName, trial.payload.train, <RevokeTrial env={env} trial={trial}/>])}/></details>}
  </>;
}

function Home({ env, people, error }: { env: Env; people?: Data[]; error?: string }) {
  const overview = useResource(people?.length ? '/overview' : undefined, env);
  if (!people) return <Loading error={error}/>;
  if (!people.length) return <Panel title="先导入人员表"><a class="button primary" href="#settings/transfer">打开导入页</a></Panel>;
  if (!overview.value) return <Loading error={overview.error}/>;
  const data = overview.value;
  return <>
    <CurrentTrainCard data={data}/>
    {env.actor ? <HomeWork env={env} people={people}/> : <Panel>
      <div class="empty-action"><p>选身份后，这里显示要你处理的事</p><button class="primary" onClick={env.choose}>选身份</button></div>
    </Panel>}
  </>;
}

const homeRoleOrder = ['版本经理', '开发经理', '测试经理', '开发组长', '产品', '测试', '开发'];
function HomeWork({ env, people }: { env: Env; people: Data[] }) {
  const actor = env.actor!;
  const roles = homeRoleOrder.filter((role) => actor.roles.includes(role));
  const needsQueue = roles.some((name) => name === '版本经理' || name === '产品');
  const needsPool = roles.some((name) => ['版本经理', '开发经理', '测试经理'].includes(name));
  const items = useResource(roles.length ? '/items' : undefined, env);
  const queue = useResource(needsQueue ? '/queue' : undefined, env);
  const pool = useResource(needsPool ? '/pool' : undefined, env);
  if (!roles.length) return <Panel><p>没有要你处理的</p>{actor.roles.includes('管理员') && <a href="#settings">设置</a>}</Panel>;
  if (!items.value || (needsQueue && !queue.value) || (needsPool && !pool.value)) {
    return <Loading error={items.error || queue.error || pool.error}/>;
  }
  const all = items.value.items as Data[];
  const results = (queue.value?.results ?? []) as Data[];
  const conflicts = (pool.value?.conflicts ?? []) as Data[];
  const roster = new Map(people.map((person) => [person.name, person]));
  const used = new Set<string>();
  const itemLink = (item: Data) => <a href={`#${rowRoute('items', item.id)}`}>{item.name}</a>;
  const pendingSeats = (item: Data, pool: 'dev' | 'test') => (item[`${pool}People`] ?? 0) - (item[`${pool}Names`]?.length ?? 0);
  const owned = all.filter((item) => ownsItem(actor, item) && !['已完成', '已取消'].includes(item.status));
  const queueRank = new Map(results.map(({ item }, index) => [item.id, index]));
  const myItems = owned.filter((item) => item.type === '需求' && ['排队', '已接纳', '进行中'].includes(item.status))
    .sort((a, b) => a.status === '排队' && b.status === '排队' ? (queueRank.get(a.id) ?? -1) - (queueRank.get(b.id) ?? -1)
      : (a.status === '排队' ? '' : a.forecast?.finish ?? '~').localeCompare(b.status === '排队' ? '' : b.forecast?.finish ?? '~'));
  const sideWork = owned.filter((item) => item.type !== '需求' && item.forecast?.finish >= items.value!.today);
  const participating = all.filter((item) => ['已接纳', '进行中'].includes(item.status)
    && (roles.includes('测试') && item.testNames?.includes(actor.name) || roles.includes('开发') && item.devNames?.includes(actor.name)));
  const sections = roles.map((roleName) => {
    const rows: { title: string; detail?: ComponentChildren; action?: ComponentChildren | ((primary: boolean) => ComponentChildren) }[] = [];
    const add = (label: string, data: Data[], details: (item: Data) => ComponentChildren, href: string, action: string) => {
      const distinct = data.filter((item) => {
        const key = JSON.stringify([label, item.id ?? item.person, item.pool, item.from, item.to]);
        if (used.has(key)) return false;
        used.add(key);
        return true;
      });
      if (distinct.length) rows.push({ title: `${distinct.length} ${label}`, detail: distinct.slice(0, 5).map((item, i) =>
        <span key={i}>{i > 0 && '；'}{details(item)}</span>), action: (primary) => <a class={`button${primary ? ' primary' : ''}`} href={href}>{action}</a> });
    };
    const each = (data: Data[], title: (item: Data) => string, detail: (item: Data) => string, action: string, label: string) => {
      for (const item of data) rows.push({ title: title(item), detail: detail(item), action: pageAction(env, item, action, label) });
    };
    const conflictsFor = (data: Data[]) => add('处超载和缺口', data, (item) =>
      `${item.person ?? `${item.pool}池`} ${dateSpan(item.from, item.to)} ${item.shortage ? `−${item.shortage}` : '超载'}`, '#people', '去人力页');
    const active = (item: Data) => ['已接纳', '进行中'].includes(item.status);
    const risks = '#items?attention=true';
    if (roleName === '版本经理') {
      each(all.filter((item) => item.status === '排队' && !item.group && !item.estimated)
        .sort((a, b) => (a.proposedOn ?? '').localeCompare(b.proposedOn ?? '')),
      (item) => `${item.name}：新提，还没分负责组`, (item) => `${item.proposer} ${date(item.proposedOn)}提`, 'arrange', '分负责组');
      if (results.length) rows.push({
        title: results.length === 1 ? `${results[0].item.name}等你接纳` : `${results.length} 条事务等你接纳`,
        detail: results.length === 1 && results[0].result.feasible
          ? `${results[0].item.proposer}提 · 试算能上 ${results[0].result.train}，${date(results[0].result.finish)}完成`
          : results.slice(0, 5).map(({ item, result }) => `${item.name} ${result.train ?? '排不下'}`).join('；'),
        action: (primary) => <a href="#queue" class={`button${primary ? ' primary' : ''}`}>去排序会</a>,
      });
      each(all.filter((item) => item.returnedCardChanged), (item) => `${item.name}：退回后改过`,
        (item) => `${item.proposer}改了需求卡`, 'requeue', '改回排队');
      add('条误车风险', all.filter((item) => item.forecast?.risk), (item) => `${item.name}：要到 ${item.forecast.train}，承诺的是 ${item.committedTrain}`, risks, '去需求页');
      add('条到期未验收', all.filter((item) => item.forecast?.overdue), (item) => `${item.name} ${date(item.forecast.finish)}`, risks, '去需求页');
      each(all.filter((item) => item.type === '需求' && awaitingStart(item, items.value!.today)),
        (item) => `${item.name}：已开工？`, (item) => `${date(item.startDate)}开工`, 'requeue', '改状态');
      conflictsFor(conflicts);
    } else if (roleName === '开发经理' || roleName === '测试经理') {
      const name = roleName === '开发经理' ? '开发' : '测试';
      conflictsFor(conflicts.filter((item) => item.pool === name));
      add('人将在未来 10 个工作日空出来', (pool.value?.freeSoon ?? []).filter((item: Data) => roster.get(item.person)?.pool === name),
        (item) => `${item.person} ${date(item.freeFrom)}起`, '#people', '去人力页');
      add('条本月请假和借调', (pool.value?.leaves ?? []).filter((item: Data) => roster.get(item.person)?.pool === name
        && item.from.slice(0, 7) <= pool.value?.month), (item) => `${item.person} ${dateSpan(item.from, item.to)}`, '#people/roster', '看名单和请假');
      if (roleName === '测试经理') {
        add('条待估测试', all.filter((item) => item.status === '排队' && item.testDaysEach == null), itemLink, '#items?status=排队', '去需求页');
        each(all.filter((item) => active(item) && pendingSeats(item, 'test') > 0), (item) => `还有测试待定席位：${item.name}`,
          (item) => `待定 ${pendingSeats(item, 'test')} 人`, 'test', '换人名');
        add('条到期未验收', all.filter((item) => item.forecast?.overdue && !item.forecast?.occupiedDev?.length), itemLink, risks, '去需求页');
      }
    } else if (roleName === '开发组长') {
      const own = actor.group ? all.filter((item) => item.group === actor.group) : [];
      add('条本组待估算', own.filter((item) => item.status === '排队' && (item.devPeople == null || item.devDaysEach == null)),
        itemLink, `#items?${new URLSearchParams({ group: actor.group, status: '排队' })}`, '去需求页');
      each(own.filter((item) => active(item) && pendingSeats(item, 'dev') > 0), (item) => `本组已接纳、还有开发待定席位：${item.name}`,
        (item) => `待定 ${pendingSeats(item, 'dev')} 人`, 'dev', '换人名');
      add('条到期未验收', own.filter((item) => item.forecast?.overdue), itemLink, risks, '去需求页');
      add('条本组进行中的需求', own.filter((item) => item.status === '进行中' && item.type === '需求'), itemLink, '#items?status=进行中', '去需求页');

    } else if (roleName === '产品') {
      for (const item of owned.filter((item) => item.status === '退回' || item.forecast?.risk || item.forecast?.overdue)) {
        const returned = item.status === '退回';
        rows.push({  title: returned ? item.name + '：被退回' : item.forecast.risk ? item.name + '：要到 ' + (item.forecast.train ?? '后面的班次') + '，承诺的是 ' + item.committedTrain : item.name + '：到期未验收',
          detail: returned ? '改好需求卡后，版本经理可以改回排队。' : item.forecast.finish ? date(item.forecast.finish) + '预计完成' : undefined,
          action: (primary) => <a class={'button' + (primary ? ' primary' : '')} href={`#${rowRoute('items', item.id)}${returned && !env.asOf ? '?action=edit-card' : ''}`}>
            {returned && !env.asOf ? '改需求卡' : '看详情'}</a> });
      }
    } else if (roleName === '测试') {
      for (const item of participating.filter((item) => item.type === '需求' && item.testNames?.includes(actor.name)
        && item.forecast?.finish && item.forecast.finish <= items.value!.today && !item.acceptance)) {
        rows.push({ title: `${item.name}：测完了，等你登记验收`, detail: `预计 ${date(item.forecast.finish)}完成`,
          action: (primary) => <a class={'button' + (primary ? ' primary' : '')}
            href={`#${rowRoute('items', item.id)}${env.asOf ? '' : '?action=acceptance'}`}>{env.asOf ? '看详情' : '登记验收'}</a> });
      }
    }
    return { roleName, rows };
  }).filter(({ rows }) => rows.length);

  const needsAction = sections.some(({ rows }) => rows.length);
  return <>{sections.map(({ roleName, rows }, index) => <section class="sec" key={roleName}>
    <h2 class="sec-h">要你处理的 · {rows.length}{sections.length > 1 && <> · {roleName}</>}</h2>
    <div class="list">{rows.map(({ title, detail, action }, row) => <div class={`row${index === 0 && row === 0 ? ' lead-row' : ''}`} key={title}>
      <div><div class="title">{title}</div>{detail && <div class="sub">{detail}</div>}</div>
      {typeof action === 'function' ? action(index === 0 && row === 0) : action}
    </div>)}</div>
  </section>)}
  {roles.includes('产品') && !sections.some(({ roleName }) => roleName === '产品') && <section class="sec">
    <h2 class="sec-h">要你处理的</h2><p class="faint">没有。你提的事务要误车、到期没验收或被退回时，会出现在这里。</p>
  </section>}
  {!needsAction && !roles.includes('产品') && <p class="muted sec">没有要你处理的。有需要跟进的事务时，会出现在这里。</p>}
  {needsAction && !roles.includes('产品') && <p class="faint">其余没有要处理的。</p>}
  {roles.includes('产品') && <section class="sec"><div class="sec-h actionable"><h2 class="sec-h">我提的 · {myItems.length}</h2>
    <div class="toolbar"><button onClick={() => env.drawer(<Trials env={env}/>)}>先算一下</button>
      <WriteButton env={env} roles={createRoles} primary={!needsAction} onAction={openNewItem}>提事务</WriteButton></div></div>
    <HomeItems env={env} items={myItems} queue={results} empty="还没有你提的需求。提事务后，就能在这里看进度。"/>
    <p class="faint">{sideWork.length > 0 && <>另有{['专项', '穿刺'].flatMap((type) => {
      const set = sideWork.filter((item) => item.type === type);
      return set.length ? [`${type} ${set.length} 条：${set.map((item) => item.name).join('、')}`] : [];
    }).join('；')}，不上车。 </>}<a class="link" href="#items?mine=true">看全部 →</a></p></section>}
  {roles.some((name) => name === '开发' || name === '测试') && <section class="sec"><h2 class="sec-h">我参与的 · {participating.length}</h2>
    <HomeItems env={env} items={participating} queue={[]} actor={actor.name} empty="还没有你参与的事务。分到你名下后会显示在这里。"/></section>}
  </>;
}

function HomeItems({ env, items, queue, actor, empty }: { env: Env; items: Data[]; queue: Data[]; actor?: string; empty: string }) {
  if (!items.length) return <p class="faint">{empty}</p>;
  return <div class="card grid-rows home-items"><div class="gr gh"><span>事务</span><span>现在</span><span><Term name="上车"/></span></div>
    {items.map((item) => {
      const order = queue.findIndex((row) => row.item.id === item.id);
      const queued = item.status === '排队';
      const trial = queued ? queue[order]?.result : undefined;
      const waiting = queued && !item.estimated;
      const names = [...(item.devNames ?? []), ...(item.testNames ?? [])].join(' · ');
      const testing = item.testNames?.includes(actor);
      const workingDays = testing ? item.forecast?.test : item.forecast?.dev;
      const detail = actor ? `${testing ? '测试' : '开发'}${workingDays?.length ? '到 ' + date(workingDays.at(-1)) : ''}`
        : waiting ? '' : queued ? estimateText(item).replace(item.proposer + ' · ', '') : names ||
          (item.devPeople || item.testPeople ? `待定 ${(item.devPeople ?? 0) + (item.testPeople ?? 0)} 人` : '');
      return <a class="gr" key={item.id} href={`#${rowRoute('items',item.id)}`} onClick={trial ? (event) => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) { event.preventDefault(); env.drawer(<Trials env={env} item={item}/>); }
      } : undefined}>
        <span><span class="title">{item.name}</span>{detail && <span class="sub block">{detail}</span>}</span>
        <span>{waiting ? '还没估算' : <Status value={queued && order >= 0 ? `排第 ${order + 1}，等接纳` : item.status}/>}</span>
        <span>{waiting ? '还没估算' : trial ? <>试算{proposedTrainText(trial)}{trial.margin === 0 && <span class="sub warn block">没有余量</span>}</>
          : <BoardingVerdict item={item}/>}</span></a>;
    })}</div>;
}


function TrialSummary({ value, subject, target, env, item }: { value: Data; subject?: string; target?: Data; env: Env; item?: Data }) {
  const overview = useResource(value.ifAccepted ? '/overview' : undefined, env, true);
  const result = value.result;
  const prefix = subject ? `${subject}：` : '';
  if (!result.feasible) return <h3 class="trial-verdict warn">{prefix}赶不上 · {result.reasons.join('；')}</h3>;
  const missed = target && (!result.seal || result.seal > target.seal);
  const conclusion = !result.release ? '完成日期超出日历范围，暂不能确认班次'
    : `${missed ? `赶不上 ${target.train}，上` : '能赶上'} ${result.train}，${date(result.release)}上线`;
  return <>
    <h3 class={result.release && !missed ? 'trial-verdict positive' : 'trial-verdict warn'}>{prefix}{conclusion}{result.cloudToCheck ? '（云侧另核）' : ''}</h3>
    <TrialTimeline result={result} targetSeal={missed ? target.seal : undefined}/>
    <Table headings={['阶段', '时间', '人数', '候选人员']} rows={[
      ['开发', range(result.dev.from, result.dev.to), result.dev.people, display(result.dev.candidates)],
      ['等测试', `${result.testWait} 个工作日`, '—', '—'],
      ['测试', range(result.test.from, result.test.to), result.test.people, display(result.test.candidates)],
    ]}/>
    <p>{date(result.start)}开工，{date(result.finish)}完成。离封版 {display(result.margin)} 个工作日 · 最晚开工日 {date(result.latestStart)}</p>
    <p class="sub">开发占用 {result.occupancy.devPersonDays} 人天 · 测试占用 {result.occupancy.testPersonDays} 人天</p>
    {result.reasons.map((reason: string) => <p key={reason} class="muted">{reason}</p>)}
    <h3>如果调整估算</h3><Table headings={['调整', '开工', '完成', '预计班次']} rows={value.variants.map((row: Data) =>
      [row.label, date(row.start), date(row.finish), row.train ?? display(row.reasons)])}/>
    {value.ifAccepted && <><h3>接纳以后</h3>{!overview.value ? <Loading error={overview.error}/> :
      <CapacityChanges trial={result} affected={previewChanges(overview.value.trains, (summary, pool) =>
        trialOccupation(summary, pool, result, item ?? { id: '', name: subject }, []))}/>}
      {['itemTrains', 'newRisks', 'newOverloads'].some((key) => value.ifAccepted[key]?.length)
        && <Impact env={env} value={{ ...value.ifAccepted, trains: [] }}/>}</>}
  </>;
}

function TrialTimeline({ result, targetSeal }: { result: Data; targetSeal?: string }) {
  const x = (day: string) => Date.parse(day) / 86_400_000;
  const seal = targetSeal ?? result.seal ?? result.release;
  const first = seal && seal < result.start ? x(seal) : x(result.start);
  const span = Math.max(x(result.finish) + 1, seal ? x(seal) + 1 : first + 1) - first;
  const left = (day: string) => `${(x(day) - first) / span * 100}%`;
  function segment(from: string | null, to: string | null, label: string, className: string) {
    return from && to && <span class={className} style={{ left: left(from), width: `${(x(to) - x(from) + 1) / span * 100}%` }}
      data-help={`${label} ${range(from, to)}`}>{label}</span>;
  }
  return <div class="trial-timeline" aria-label="试算时间条">
    <div class="trial-track">{segment(result.dev.from, result.dev.to, '开发', 'trial-dev')}
      {result.testWait > 0 && result.dev.to && result.test.from && segment(
        new Date((x(result.dev.to) + 1) * 86_400_000).toISOString().slice(0, 10),
        new Date((x(result.test.from) - 1) * 86_400_000).toISOString().slice(0, 10), '等测试', 'trial-wait')}
      {segment(result.test.from, result.test.to, '测试', 'trial-test')}
      {seal && <span class="trial-seal" style={{ left: left(seal) }} data-help={`${date(seal)}封版`}/>}</div>
    <small>{date(result.start)}开工{seal && ` · ${date(seal)}封版`}</small>
  </div>;
}

const trialRoles = ['产品', '版本经理', '开发经理', '开发组长', '测试经理'];

function RevokeTrial({ env, trial, onRevoked }: { env: Env; trial: Data; onRevoked?: () => void }) {
  return <WriteButton env={env} roles={!env.actor || env.actor.id === trial.by ? trialRoles : versionManager}
    onAction={(active) => {
      if (!role(active, '版本经理') && active.actor?.id !== trial.by) return;
      active.drawer(<><h2>撤销试算</h2><EditForm env={active} path="/trials/saved" method="DELETE" title="确认撤销"
        afterSave={onRevoked} fields={(form) => ({ trialId: trial.payload.trialId, reason: str(form, 'reason') })}>
        <label>原因<input name="reason" required/></label>
      </EditForm></>);
    }}>撤销</WriteButton>;
}

function Trials({ env, item }: { env: Env; item?: Data }) {
  const [result, setResult] = useState<Data>();
  const [submitted, setSubmitted] = useState<Data>();
  const [saved, setSaved] = useState<Data>();
  const [answer, setAnswer] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dependency, setDependency] = useState(item?.dependency ?? '');
  const [cloud, setCloud] = useState(item?.cloud === '是');
  const formRef = useRef<HTMLFormElement>(null);
  const trains = useResource('/trains', env, true);
  const departing = ((trains.value?.trains ?? []) as Data[]).filter((train) => train.depart && train.seal && !train.problem);
  const target = departing.find((train) => train.train === item?.committedTrain)
    ?? departing.find((train) => train.seal >= trains.value?.asOf.today);
  const savedTrials = useResource(saved ? '/trials/saved' : undefined, env);
  const trial = async (form: FormData) => {
    setBusy(true); setError('');
    const values = {
      itemId: item?.id, name: item?.name ?? str(form, 'name'), dev: { people: number(form, 'devPeople'), daysEach: number(form, 'devDays') },
      test: { people: number(form, 'testPeople'), daysEach: number(form, 'testDays') },
      earliestStart: str(form, 'earliestStart') || null, dependency: str(form, 'dependency') || null,
      dependencyReady: str(form, 'dependencyReady') || null, cloud: form.has('cloud'),
      cloudDoneDate: str(form, 'cloudDoneDate') || null, useBuffer: form.has('buffer'), variants: true,
    };
    try {
      const next = await send(`/trials${env.asOf ? `?asOf=${env.asOf}` : ''}`, values);
      setSubmitted(values); setResult(next); setAnswer(false); setSaved(undefined);
    } catch (error) { setError(errorString(error)); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (item && formRef.current) void trial(record(formRef.current)); }, [item?.id, env.asOf]);
  return <><h2>{item ? `试算 · ${item.name}` : '先算一下'}</h2>{item && <a class="link" href={`#${rowRoute('items', item.id)}`} onClick={() => env.drawer(null)}>看事务详情</a>}<form ref={formRef} onSubmit={(e) => { e.preventDefault(); void trial(record(e.currentTarget)); }}>
    <div class="form-grid">
      {!item && <label>名称<input name="name"/><small>可不填，用来生成答复。</small></label>}
      <label>并行开发人数<input required name="devPeople" type="number" min="1" value={item?.devPeople}/></label>
      <label>每人开发天数<input required name="devDays" type="number" min="0" value={item?.devDaysEach}/></label>
      <label>测试人数<input required name="testPeople" type="number" min="0" value={item ? item.testPeople ?? 0 : undefined}/><small>没有测试时填 0。</small></label>
      <label>每人测试天数<input required name="testDays" type="number" min="0" value={item?.testDaysEach}/><small>没有测试时填 0。</small></label>
      <label>最早可开工日期<input name="earliestStart" type="date" value={item?.earliestStart}/><small>从哪天起可以开工。</small></label>
    </div><details><summary>更多条件</summary><div class="form-grid">
      <label>外部依赖<input name="dependency" value={dependency} onInput={(event) => setDependency(event.currentTarget.value)}/></label>
      {!!dependency.trim() && <label>依赖就绪日期<input name="dependencyReady" type="date" defaultValue={item?.dependencyReady}/><small>还没定可以留空。</small></label>}
      <label class="inline">是否涉及云侧<input type="checkbox" name="cloud" checked={cloud} onChange={(event) => setCloud(event.currentTarget.checked)}/></label>
      {cloud && <label>云侧完成日<input name="cloudDoneDate" type="date" defaultValue={item?.cloudDoneDate}/><small>还没定可以留空。</small></label>}
      <label>允许动用缓冲<input type="checkbox" name="buffer"/><small>把预留的人力也纳入试算。</small></label>
    </div></details><div class="toolbar"><button class="primary" aria-busy={busy}>运行试算</button></div></form>
    {error && <p class="alert error" role="alert">{error}</p>}
    {result && <section class="drawer-section"><TrialSummary env={env} item={item} value={result} target={target} subject={item ? undefined : submitted?.name || '这条事务'}/>
      <div class="toolbar"><WriteButton env={env} available={!!submitted && !saved} roles={trialRoles}
        onAction={async (active) => { try {
          const value = await send('/trials/saved', { ...submitted, baseVersion: active.version });
          const savedTrial = { by: active.actor?.id, payload: { trialId: value.trialId } };
          setSaved(savedTrial);
          active.refresh({ text: trialCaption(value),
            href: item ? '#' + rowRoute('items', item.id) : '#overview?overlay=true', destination: item ? '看事务' : '看班次' });
        } catch (error) { setError(errorString(error)); } }}>保存试算</WriteButton>
        {saved && (!savedTrials.value || savedTrials.value.trials.some((entry: Data) => entry.payload.trialId === saved.payload.trialId)) &&
          <RevokeTrial env={env} trial={saved} onRevoked={() => setSaved(undefined)}/>}
        {item && result.result.feasible && result.result.release && trains.value && <WriteButton env={env} roles={versionManager} onAction={(active) => active.drawer(
          <AcceptForm env={active} item={item} trial={result.result} trains={trains.value!.trains} submitted={{ ...submitted, preconditions: result.reply.split("前提：")[1]?.split("。")[0] }}/>,
        )}>{item.status === '已接纳' ? '重新接纳' : '接纳'}</WriteButton>}
        <button onClick={() => setAnswer(true)}>生成答复</button></div>
      {answer && <><p>{result.reply}</p><button onClick={() => { void navigator.clipboard.writeText(result.reply); }}>复制</button></>}
    </section>}</>;
}

function Imports({ env, hasPeople }: { env: Env; hasPeople: boolean }) {
  const history = useResource('/imports', env);
  const [file, setFile] = useState<File>();
  const [result, setResult] = useState<Data>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const upload = async (selected: File, mode: 'preview' | 'confirm' | 'issues', reason?: string) => {
    setBusy(true); setError('');
    try {
      const body = new FormData();
      body.append('file', selected);
      const suffix = mode === 'confirm' ? '' : `?dryRun=true${mode === 'issues' ? '&as=xlsx' : ''}`;
      if (mode === 'confirm') { body.append('baseVersion', String(result?.dataVersion)); body.append('reason', reason ?? ''); }
      const response = await fetchApi(`/imports${suffix}`, { method: 'POST', body });
      if (mode === 'issues' && response.ok) {
        const fileUrl = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = fileUrl; link.download = 'import-issues.xlsx'; link.click(); URL.revokeObjectURL(fileUrl);
      } else {
        const value = await response.json();
        if (!response.ok) throw new Error(value.error?.message ?? '上传失败');
        setResult(value);
        if (mode === 'confirm') {
          setFile(undefined);
          const counts = Object.values(value.counts ?? {}) as Data[];
          const written = counts.reduce((sum, row) => sum + row.added + row.updated + row.unchanged, 0);
          const skipped = counts.reduce((sum, row) => sum + row.skipped, 0);
          const text = '已导入 ' + written + ' 行' + (skipped ? '，' + skipped + ' 行不采用' : '') + '。';
          env.refresh(await withMetric({ text, href: '#overview', destination: '看班次' }, value.impact), value.impact);
        }
      }
    } catch (error) { setError(errorString(error)); }
    finally { setBusy(false); }
  };
  return <><Panel title="上传 Excel">
    {!hasPeople && <p class="alert">先导入人员表。导入后须有 5 级和 4 级权限，可由同一个人承担。</p>}
    <div class="toolbar"><a class="button" href={`${api}/downloads/template`}>下载模板</a>
      <a class="button" href={`${api}/downloads/export${env.asOf ? `?asOf=${env.asOf}` : ''}`}>导出当前数据</a></div>
    {!env.asOf && <label>选择 .xlsx 文件<input type="file" accept=".xlsx" disabled={busy}
      onChange={(e) => { const chosen = e.currentTarget.files?.[0]; if (chosen) { setFile(chosen); setResult(undefined); void upload(chosen, 'preview'); } }}/></label>}
    {busy && <p class="muted">正在处理文件…</p>}
    {error && <p class="alert error" role="alert">{error}</p>}
  </Panel>
  {result && <><Panel title="预览">
    <Table headings={['工作表', '新增', '更新', '不变', '不采用']} rows={Object.entries(result.counts).map(([name, value]) => {
      const counts = value as Data; return [name, counts.added, counts.updated, counts.unchanged, counts.skipped];
    })}/>
    <p>错误 <Qty value={result.errors}/> 条 · 提醒 {result.warnings} 条</p>
    {file && !env.asOf && <form onSubmit={(e) => {
      e.preventDefault();
      if (busy || !result.canConfirm) return;
      const reason = str(record(e.currentTarget), 'reason');
      if (hasPeople) env.runLevel(4, () => { void upload(file, 'confirm', reason); });
      else void upload(file, 'confirm', reason);
    }}>
      <div class="toolbar">{result.canConfirm && (!hasPeople || canLevel(env, 4)) && <>
        <label>导入原因<input name="reason" required/></label><button class="primary" aria-busy={busy}>确认导入</button>
        </>}
        <button type="button" aria-busy={busy} onClick={() => { if (!busy) void upload(file, 'issues'); }}>下载问题清单</button>
      </div>
    </form>}
  </Panel>{result.converted && <Panel title="转换结果"><p>新增 {result.converted.pools} 个池，转换 {result.converted.assignments} 条承接。</p>
    {!!result.unclaimed?.length && <Table headings={['需求', '待认领承接', '人数']} rows={result.unclaimed.map((row: Data) => [row.item, row.assignment, row.people])}/>}
    {!!result.overdue?.length && <><h3>超期清单</h3><Table headings={['需求', '超期承接', '当天仍占（人）']}
      rows={result.overdue.map((row: Data) => [row.name, row.assignment, humanNumber(row.people)])}/></>}
  </Panel>}<Panel title="问题清单">
    <Table headings={['级别', '表', '行', '列', '问题和改法']} rows={result.issues.map((problem: Data) =>
      [<span class={problem.level === '错误' ? 'negative' : ''}>{problem.level}</span>, problem.sheet, problem.row, problem.field, problem.message])}/>
  </Panel><Panel title="变化明细">
    <Table headings={['表', '行', '对象', '变化']} rows={result.changes.map((change: Data) => [
      change.sheet, change.row, change.id,
      <details><summary>{change.action} · {change.fields.length} 项</summary>
        {change.fields.map((field: Data) => <p key={field.field}>{field.field}：{display(field.from)} → {display(field.to)}</p>)}
      </details>,
    ])}/>
  </Panel></>}
  <Panel title="导入历史">
    {!history.value ? <Loading error={history.error}/> : <Table headings={['批次', '时间', '导入人', '文件', '原因', '摘要', '问题清单']}
      rows={history.value.imports.map((batch: Data) => [
        <button class="link" onClick={() => env.drawer(<ImportHistory id={batch.id} env={env}/>)}>第 {batch.id} 次</button>,
        time(batch.at), batch.byName, batch.fileName, batch.reason,
        batch.firstSeq == null ? '没有变化' : `写入 ${batch.lastSeq - batch.firstSeq + 1} 条`,
        <a href={`${api}/downloads/issues/${batch.id}`}>下载</a>])}/>}
  </Panel></>;
}

function ImportHistory({ id, env }: { id: number; env: Env }) {
  const data = useResource(`/imports/${id}`, env);
  if (!data.value) return <Loading error={data.error}/>;
  const { batch, entries } = data.value;
  return <><h2>第 {id} 次导入 · {batch.fileName}</h2><p>{time(batch.at)} · {batch.byName} · {batch.reason}</p>
    <Table headings={['表', '行', '级别', '问题']} rows={batch.issues.map((issue: Data) =>
      [issue.sheet, display(issue.row), issue.level, issue.message])}/>
    <h3>录入记录</h3><Table headings={['序号', '对象', 'Excel 位置', '字段及变化']} rows={entries.map((entry: Data) =>
      [entry.seq, entry.target.id, entry.importRow, display(entry.payload)])}/></>;
}


function hasImpact(impact?: Data) {
  return !!impact && ['trains', 'itemTrains', 'newOverloads', 'newRisks'].some((key) => impact[key]?.length);
}


async function withMetric(receipt: Receipt, impact: Data | undefined, context: {
  item?: string; train?: string; exclude?: string[]; name?: string;
} = {}): Promise<Receipt> {
  if (!impact) return receipt;
  const names: Record<string, string> = {};
  if (context.item && context.name) names[context.item] = context.name;
  const shifts = impact.itemTrains?.filter((row: Data) => row.from && row.from !== row.to && !context.exclude?.includes(row.item)) ?? [];
  if ((!context.item && shifts.length === 1) || impact.newRisks?.some((id: string) => !names[id])) {
    try {
      for (const item of (await request('/items')).items ?? []) names[item.id] = item.name;
    } catch { /* The write itself has already succeeded. */ }
  }
  const metric = writeMetric(impact, { ...context, names });
  return { ...receipt, text: receipt.text + (metric ? metric + '。' : '') };
}

async function writeReceipt(path: string, method: string, value: Data, body: Data, subject?: Data, actor?: Data): Promise<Receipt> {
  const item = value.item?.id ?? body.itemId ?? (body.target?.type === 'item' ? body.target.id : undefined)
    ?? path.match(/^\/items\/([^/]+)/)?.[1];
  const title = value.item?.name ?? subject?.name ?? body.name ?? '事务';
  const train = value.train?.train ?? path.match(/(?:calendar\/trains|trains)\/([^/]+)/)?.[1];
  const has = (key: string) => Object.hasOwn(body, key);
  const busy = '#people/availability';
  const gap = (value: string) => /[A-Za-z0-9]$/.test(value) ? ' ' : '';
  const period = (from: string, to: string) => dateSpan(from, to);
  let text = '';
  let href = item ? '#items/' + encodeURIComponent(item) : train ? trainHref(train) : undefined;
  let destination = item ? '看事务' : train ? '看 ' + train : undefined;
  let excluded: string[] | undefined;
  let actionTrain = train;
  let showMetric = true;
  let tail = '';
  if (path === '/items') text = '已录入老工作 ' + title + '，承诺双月版本';
  else if (path.endsWith('/status')) {
    if (body.status === '退回') {
      text = '已退回 ' + title + '，' + (value.item?.proposer ?? subject?.proposer ?? '提出人') + '会收到通知';
      showMetric = false;
    } else text = '已把' + title + '改为' + body.status + (body.status === '进行中' && body.startDate ? '，实际开工 ' + date(body.startDate) : '');
  } else if (path.endsWith('/remaining')) text = '已把' + title + gap(title) + '的剩余天数改为开发 ' + body.devDaysEach + ' 天、测试 ' + body.testDaysEach + ' 天';
  else if (path.endsWith('/acceptance')) {
    text = '已登记 ' + title + ' 验收通过（' + date(body.date) + (body.reportNo ? '，报告 ' + body.reportNo : '') + '）';
  } else if (path.endsWith('/boarding')) {
    text = body.boarded ? '已记 ' + title + ' 上 ' + train : '已记 ' + title + ' 本班未上车，下一候选 ' + (body.nextTrain ?? '暂无');
    href = undefined;
  } else if (path.endsWith('/report')) { text = '已补填 ' + train + ' 的发车报告'; href = undefined; showMetric = false; }
  else if (path === '/queue/yield') {
    const [first, second] = value.trials;
    text = '已让 ' + subject?.name + ' 让路：' + subject?.inserted + '承诺 ' + first.train + '，' + subject?.name + '改为 ' + second.train;
    excluded = [body.insertItemId, body.yieldItemId];
    actionTrain = first.train;
    href = trainHref(first.train); destination = '看 ' + first.train;
  } else if (path === '/buffer/use') {
    text = '已动用' + body.pool + '缓冲';
    try {
      const overview = await request('/overview');
      const entry = overview.trains.find((line: Data) => line.capacity?.[body.pool].days.some((day: Data) => day.date >= body.from && day.date <= body.to));
      if (entry) { href = trainHref(entry.train); destination = '看 ' + entry.train; }
    } catch { /* A destination lookup does not affect a completed write. */ }
  } else if (path === '/corrections') {
    const fields = Object.keys(body.fields ?? {}).map((key) => itemFieldLabels.get(key) ?? ({ from: '开始日期', to: '结束日期', personDays: '总人天' } as Data)[key] ?? key);
    text = '已更正 ' + (subject?.name ?? subject?.person ?? title) + ' 的' + fields.join('、'); href = undefined;
  } else if (path === '/trials/saved') { text = '已撤销试算：' + (value.name ?? '未命名试算'); href = undefined; showMetric = false; }
  else if (path.startsWith('/calendar/trains/')) {
    text = calendarCaption(train, body);
  } else if (path.startsWith('/pool/people')) {
    const person = body.name ?? subject?.name ?? '人员';
    if (method === 'POST') text = '已加 ' + person + '（' + body.pool + (body.joinDate ? '，' + date(body.joinDate) + '入池' : '') + '）';
    else if (has('roles')) {
      text = '已把 ' + person + ' 的工具角色改为' + body.roles.join('、') + '。' + person + '刷新页面以后按新角色看';
      showMetric = false;
    } else {
      const changes = [['入池日期', 'joinDate'], ['离池日期', 'leaveDate'], ['工号', 'empNo']].filter(([, key]) => has(key) && subject?.[key] !== (body[key] ?? undefined));
      text = '已把' + person + gap(person) + '的' + changes.map(([label,key]) => label + '改为 ' + (body[key] ? key === 'empNo' ? body[key] : date(body[key]) : '空')).join('、');
      if (!changes.length) text = '已保存 ' + person + ' 的人员信息';
    }
    if (!has('roles') || method === 'POST') { href = busy; destination = '看忙闲'; }
  } else if (path.startsWith('/pool/leaves')) {
    const record = method === 'DELETE' ? subject! : body;
    const when = period(record.from, record.to);
    const kind = String(record.note ?? '').includes('借调') ? '借调' : '请假';
    text = method === 'DELETE' ? '已删除 ' + record.person + ' ' + when + '的' + kind
      : method === 'POST' ? '已登记' + record.person + gap(record.person) + kind + ' ' + when : '已把 ' + record.person + ' 的' + kind + '改为 ' + when;
    href = busy; destination = '看忙闲';
  } else if (path.startsWith('/pool/parallel')) {
    const record = method === 'DELETE' ? subject! : body;
    const when = period(record.from, record.to);
    if (method === 'DELETE') text = '已删除 ' + (record.name || record.pool + '池' + record.type) + '，' + when;
    else {
      let perDay: number | undefined;
      try {
        const roster = await request('/pool?' + new URLSearchParams({ month: record.from.slice(0, 7) }));
        perDay = roster.parallel?.find((row: Data) => row.id === value.id)?.perDay;
      } catch { /* A completed write still gets a receipt. */ }
      text = record.type === '缓冲' ? '已设' + record.pool + '池缓冲：' + when + (perDay == null ? '' : '，每天留 ' + perDay + ' 人')
        : (method === 'POST' ? '已加并行占用：' : '已改并行占用：') + record.pool + '池' + record.type + '，' + when
          + (perDay == null ? '' : '，每天扣 ' + perDay + ' 人');
    }
    href = record.type === '缓冲' ? '#queue' : busy;
    destination = record.type === '缓冲' ? '看排序会' : '看忙闲';
  } else if (has('cloudDoneDate')) text = '已填 ' + title + ' 的云侧完成日 ' + date(body.cloudDoneDate);
  else if (has('plannedTestStart')) text = '已把 ' + title + ' 的计划测试开始日改为 ' + (body.plannedTestStart ? date(body.plannedTestStart) : '自动安排');
  else if (has('devNames') || has('testNames')) {
    const key = has('devNames') ? 'dev' : 'test';
    const pool = key === 'dev' ? '开发' : '测试';
    const previous = subject?.[key + 'Names'] ?? [];
    const pending = Math.max(0, (subject?.[key + 'People'] ?? 0) - previous.length);
    const added = body[key + 'Names'].filter((name: string) => !previous.includes(name));
    text = pending && added.length ? '已把 ' + title + ' 的' + pool + '待定 ' + pending + ' 人'
      + (added.length < pending ? '里的 ' + added.length + ' 人' : '') + '换成 ' + added.join('、')
      : '已把 ' + title + ' 的' + pool + '人员改为 ' + (body[key + 'Names'].join('、') || '待定');
  } else if (has('devPeople') || has('testPeople')) {
    const key = has('devPeople') ? 'dev' : 'test';
    const pool = key === 'dev' ? '开发' : '测试';
    const first = subject?.[key + 'DaysEach'] == null;
    const estimate = body[key + 'People'] + ' 人 × ' + body[key + 'DaysEach'] + ' 天';
    text = (first ? '已填 ' : '已把 ') + title + ' 的' + pool + '估算' + (first ? '：' : '改为 ') + estimate;
    if (first && value.trial && item) {
      try {
        const queue = (await request('/queue')).queue as Data[];
        const rank = queue.findIndex((row) => row.id === item);
        if (rank >= 0) tail = '进排队表，排第 ' + (rank + 1) + '。';
      } catch { /* The estimate is already saved. */ }
    }
  } else if (has('group') || has('committedTrain')) {
    const labels: Data = { group: '负责组', committedTrain: '承诺', startDate: '开工日期', note: '备注' };
    const changes = Object.keys(labels).filter((key) => has(key) && (subject?.[key] ?? null) !== (body[key] ?? null));
    text = '已调整 ' + title + ' 的安排' + (changes.length ? '：' + changes.slice(0, 2).map((key) =>
      labels[key] + '改为' + (key === 'group' ? '' : ' ') + (key === 'startDate' && body[key] ? date(body[key]) : (body[key] ?? '空'))).join('、')
      + (changes.length > 2 ? '等 ' + changes.length + ' 项' : '') : '');
  } else {
    text = '已改 ' + title + ' 的需求卡';
    if ((value.item?.status ?? subject?.status) === '退回' && actor?.roles.includes('产品')) tail = '版本经理会决定要不要改回排队。';
  }
  const output = { text: text + '。', item, href, destination };
  const formatted = showMetric ? await withMetric(output, value.impact, { item, train: actionTrain, exclude: excluded, name: title }) : output;
  return { ...formatted, text: formatted.text + tail };
}

function EditForm({ env, path, method = 'POST', fields, title = '保存', disabled, children, preview = false, afterSave, previewDetails, cancel, receipt, subject, validateAfterFields = false }: {
  env: Env; path: string; method?: string; fields: (form: FormData) => Data; title?: string;
  disabled?: boolean; children: ComponentChildren; preview?: boolean;
  subject?: Data;
  receipt?: (result: Data, body: Data) => Receipt | Promise<Receipt>;
  afterSave?: (result: Data, body: Data) => void;
  previewDetails?: (result: Data, body: Data) => ComponentChildren;
  cancel?: boolean;
  validateAfterFields?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [previewResult, setPreviewResult] = useState<{ value: Data; body: Data }>();
  const submit = async (form: HTMLFormElement, isPreview: boolean) => {
    setBusy(true); setError('');
    try {
      const body = fields(record(form));
      if (validateAfterFields && !form.reportValidity()) return;
      const value = await send(`${path}${isPreview ? '?preview=true' : ''}`, { ...body, baseVersion: env.version }, method);
      if (isPreview) setPreviewResult({ value, body });
      else {
        afterSave?.(value, body);
        env.refresh(receipt ? await receipt(value, body) : await writeReceipt(path, method, value, body, subject, env.actor), value.impact);
      }
    } catch (error) { setError(errorString(error)); }
    finally { setBusy(false); }
  };
  return <form noValidate={validateAfterFields} onSubmit={(event) => {
    event.preventDefault();
    if (disabled || busy) return;
    const isPreview = (event as SubmitEvent).submitter?.getAttribute('value') === 'preview';
    void submit(event.currentTarget, isPreview);
  }}>
    <div class="form-grid">{children}</div>
    {!disabled && <div class={cancel ? "toolbar drawer-footer" : "toolbar"}>{cancel && <button type="button" onClick={() => env.drawer(null)}>取消</button>}{preview && <button value="preview" formNoValidate={!!previewDetails} aria-busy={busy}>预览影响</button>}
      <button class="primary" aria-busy={busy}>{title}</button></div>}
    {error && <p class="alert error" role="alert">{error}</p>}
    {previewResult && <>{previewDetails?.(previewResult.value, previewResult.body)}<Impact env={env} value={previewResult.value.impact}/></>}
  </form>;
}

function trialOccupation(summary: CapacityWindow, pool: DisplayPool, trial: Data, subject: Data, names: string[]) {
  const stage = pool === '开发' ? trial.dev : trial.test;
  const during = (day: string, phase: Data) => phase.from && day >= phase.from && day <= phase.to;
  return summary.days.map((day): PoolDay => {
    const phase = pool === '开发' && during(day.date, trial.dev) ? '开发' : during(day.date, trial.test) ? '测试' : undefined;
    const add: Occupation[] = [];
    const seats = Math.max(0, stage.people - names.length);
    if (phase && stage.people) {
      const added: Occupation = { sourceId: subject.id, name: subject.name, pool, mode: '独占' as const, phase, days: [day.date], sourceRef: { seq: 0 } };
      for (const person of names) add.push({ ...added, person });
      if (seats) add.push({ ...added, seats });
    }
    const rows = day.occupations.filter((row) => row.sourceId !== subject.id);
    const buffer = (trial.bufferUses ?? []).find((row: Data) => row.pool === pool && day.date >= row.from && day.date <= row.to);
    let available = buffer?.people ?? 0;
    const occupations = [...rows.map((row) => {
      if (!row.buffer || !available) return row;
      const reduced = Math.min(available, row.perDay ?? 0);
      available -= reduced;
      return { ...row, perDay: (row.perDay ?? 0) - reduced };
    }).filter((row) => !row.buffer || row.perDay), ...add];
    const freePersons = day.inPool.filter((person) => !occupations.some((row) => row.person === person));
    const pending = occupations.reduce((sum, row) => sum + (row.seats ?? 0), 0);
    const parallel = occupations.reduce((sum, row) => sum + (row.perDay ?? 0), 0);
    return { ...day, occupations, freePersons, seats: pending, parallel, free: freePersons.length - pending - parallel };
  });
}

function previewChanges(windows: Data[], occupancy: (summary: CapacityWindow, pool: DisplayPool) => PoolDay[]) {
  return windows.flatMap((train) => !train.capacity ? [] : displayPools.flatMap((pool) => {
    const summary = train.capacity[pool] as CapacityWindow;
    const after = occupancy(summary, pool);
    const changed = after.filter((day, index) => day.free !== summary.days[index].free);
    if (!changed.length) return [];
    return [{ train, pool, after, changed, summary, before: availableDays(summary, pool, train as { seal: string }, windows).minimum,
      next: availableDays({ ...summary, days: after }, pool, train as { seal: string }, windows).minimum }];
  }));
}

function CapacityChanges({ affected, trial }: { affected: ReturnType<typeof previewChanges>; trial: Data }) {
  return !!affected.length && <div class="change">
      {affected.map(({ train, pool, before, next, changed, after, summary }) => {
        const last = changed.at(-1)!;
        const tail = after.find((day) => day.date > changed[0].date && day.free !== changed[0].free);
        return <div key={`${train.train}:${pool}`}><div class="sub">接纳以后 {train.train} {pool}还空</div>
          <div class={`change-number metric-help ${countColor(next)}`} tabIndex={0} data-help={`空余 ${summary.free} → ${after.reduce((sum, day) => sum + day.free, 0)} 人天`}><small>{before ?? '—'} → </small>{next ?? '—'} 人</div>
          <div class="sub">{tail ? `${date(tail.date)}起 ${tail.free} 人`
            : `${dateSpan(changed[0].date, last.date)}占 ${pool === '开发' ? trial.dev.people : trial.test.people} 人`}</div></div>;
      })}
    </div>;
}

function AcceptForm({ env, item, trial, trains, submitted, later }: {
  env: Env; item: Data; trial: Data; trains: Data[]; submitted?: Data; later?: boolean;
}) {
  const overview = useResource('/overview', env, true);
  const ready = trains.filter((train) => train.depart && !train.problem);
  const earliest = ready.findIndex((train) => train.train === trial.train);
  const previous = ready.findIndex((train) => train.train === item.committedTrain);
  const choices = ready.slice(Math.max(0, earliest + (later ? 1 : 0)));
  const promise = later ? choices[0]?.train : ready[Math.max(earliest, previous)]?.train;
  const initialNames = (pool: 'dev' | 'test') => trial[pool].candidates.filter((name: string) => item[`${pool}Names`]?.includes(name));
  const [dev, setDev] = useState<string[]>(() => initialNames('dev'));
  const [test, setTest] = useState<string[]>(() => initialNames('test'));
  const [personPick, setPersonPick] = useState(false);
  const today = overview.value?.asOf.today;
  const occupancy = (summary: CapacityWindow, pool: DisplayPool) => trialOccupation(summary, pool, trial, item, pool === '开发' ? dev : test);
  const windows = (overview.value?.trains ?? []) as Data[];
  const affected = previewChanges(windows, occupancy);
  const focus = windows.find((train) => train.train === trial.train && train.capacity)
    ?? windows.find((train) => train.train === overview.value?.current);
  return <><h2 class="drawer-title">接纳 {item.name}</h2><p class="sub">{date(trial.start)}开工，{date(trial.finish)}完成，上 {trial.train}</p>
    {!overview.value ? <Loading error={overview.error}/> : <CapacityChanges affected={affected} trial={trial}/>}
    {focus?.capacity && <section class="drawer-section"><h3>会占掉这些</h3>{displayPools.map((pool) => {
      const stage = pool === '开发' ? trial.dev : trial.test;
      return <div class="accept-grid" key={pool}><h4>{pool}</h4>
        <SeatGrid env={env} days={occupancy(focus.capacity[pool], pool)} seal={focus.seal} label={`接纳后${pool}池占用`} highlight={item.id}/>
        <p class="sub">深色是这条要占的。{pool === '开发' && trial.test.people > 0
          ? `开发 ${submitted?.dev.daysEach ?? item.devDaysEach} 天，测试期间留着改问题。` : ''}{stage.people > 0
          && `未选姓名的计入待定，已从空闲人数扣除。`}</p></div>;
    })}</section>}
    <EditForm env={env} path={`/items/${item.id}/accept`} title="确认接纳" cancel
      receipt={(value) => {
        const impact: ImpactModel | undefined = value.impact;
        const line = impact?.trains.find((row) => row.devPeople[0] !== row.devPeople[1] || row.testPeople[0] !== row.testPeople[1]);
        const pool = line?.devPeople[0] !== line?.devPeople[1] && (line?.testPeople[0] === line?.testPeople[1]
          || (line?.devPeople[1] ?? Infinity) <= (line?.testPeople[1] ?? Infinity)) ? '开发' : '测试';
        return withMetric({ text: '已接纳 ' + item.name + '，承诺上 ' + value.committedTrain + '。',
          href: trainHref(value.committedTrain), destination: '看 ' + value.committedTrain, item: item.id,
          accepted: { name: item.name, train: value.committedTrain }, people: line && { train: line.train, pool } },
          value.impact, { item: item.id, train: value.committedTrain, name: item.name });
      }}
      fields={(form) => ({ startDate: trial.start, committedTrain: str(form, 'train'), reason: str(form, 'reason'),
        useBuffer: submitted?.useBuffer, preconditions: str(form, 'preconditions'),
        dev: { people: trial.dev.people, daysEach: submitted?.dev.daysEach, names: dev },
        test: { people: trial.test.people, daysEach: submitted?.test.daysEach, names: test } })}>
      <label>承诺班次<select name="train" required value={promise}>{choices.map((train) =>
        <option key={train.train} value={train.train}>{train.train}{train.train === trial.train ? '（试算结果）' : ''}</option>)}</select></label>
      {([['开发', trial.dev, dev, setDev], ['测试', trial.test, test, setTest]] as const).map(([pool, stage, names, setNames]) =>
        <div key={pool}><div class="sub">{pool}人员</div><strong>{[...names, ...(names.length < stage.people ? [`待定 ${stage.people - names.length} 人`] : [])].join('、') || '不需要'}</strong>
          {!!stage.candidates.length && <div class="sub">可从空着的{stage.candidates.join('、')}里选名字。</div>}
          {personPick && !!stage.people && <label>{pool}候选人员<select multiple size={4}
            onChange={(event) => setNames([...event.currentTarget.selectedOptions].map((option) => option.value).slice(0, stage.people))}>
            {stage.candidates.map((name: string) => <option key={name} selected={names.includes(name)}>{name}</option>)}</select></label>}</div>)}
      <button type="button" class="link" onClick={() => setPersonPick(!personPick)}>{personPick ? '收起人员' : '选人员'}</button>
      <label>前提条件<input name="preconditions" value={submitted?.preconditions ?? `${date(trial.start)}开工，开发 ${trial.dev.people} 人、测试 ${trial.test.people} 人按时到位，估算不变`}/></label>
      <label>原因<input name="reason" required defaultValue={today ? `${date(today)}排序会接纳` : undefined}/></label>
    </EditForm></>;
}

function QueueEarlierTrain({ env, item, result }: { env: Env; item: Data; result: Data }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [earlier, setEarlier] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    setEarlier(undefined);
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      const query = env.asOf ? '?asOf=' + env.asOf : '';
      void request('/trials' + query, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ itemId: item.id, variants: false,
          dev: { people: item.devPeople, daysEach: item.devDaysEach },
          test: { people: item.testPeople ?? 0, daysEach: item.testDaysEach ?? 0 } }),
      }).then(({ result: alone }) => {
        if (!controller.signal.aborted && alone.feasible && alone.train && alone.train < result.train) setEarlier(alone.train);
      }).catch(() => {});
    });
    if (ref.current) observer.observe(ref.current);
    return () => { observer.disconnect(); controller.abort(); };
  }, [env.asOf, env.stamp, item.id, result.train]);
  return <span ref={ref} class="sub block">{earlier && <>排第 1 能上 {earlier}</>}</span>;
}

function Queue({ env }: { env: Env }) {
  const data = useResource('/queue', env, true);
  const overview = useResource('/overview', env, true);
  const tasks = useResource('/items', env, true);
  const poolData = useResource('/pool', env, true);
  const buffers = ((poolData.value?.parallel ?? []) as Data[]).filter((row) => row.type === '缓冲' && row.to >= poolData.value?.asOf.today);
  const bufferHistory = useResource(buffers.length ? '/changes' : undefined, env, true);
  const [error, setError] = useState('');
  const [dragged, setDragged] = useState<number>();
  if (!data.value || !overview.value || !tasks.value) return <Loading error={data.error || overview.error || tasks.error}/>;
  const rows = data.value.results as Data[];
  const all = tasks.value.items as Data[];
  const today = tasks.value.today;
  const trains = overview.value.trains as Data[];
  const train = currentTrain(overview.value);
  const writable = canWrite(env, versionManager);
  const yielding = all.filter((item) => ['已接纳', '进行中'].includes(item.status)
    && item.committedTrain !== '双月版本' && item.forecast?.finish >= today);
  const reorder = async (position: number, next: number, active: Env) => {
    if (next < 0 || next >= rows.length) return;
    const ids = rows.map((row) => row.item.id);
    const [changed] = ids.splice(position, 1);
    ids.splice(next, 0, changed);
    ids.push(...data.value!.unestimated.map((item: Data) => item.id));
    try { await send('/queue/order', { ids, baseVersion: active.version }, 'PUT'); active.refresh({ text: '已把 ' + rows[position].item.name + ' 移到第 ' + (next + 1) + '，依次试算已重排。', item: changed }); }
    catch (error) { setError(errorString(error)); }
  };
  const openYield = (active: Env, inserted: Data, yieldingItem: Data) => active.drawer(<><h2>让路 · {yieldingItem.name}</h2>
    <p>{inserted.name}先排，{yieldingItem.name}重新安排。</p>
    <EditForm env={active} subject={{ name: yieldingItem.name, inserted: inserted.name }} path="/queue/yield" preview title="确认让路"
      previewDetails={(value) => <Table headings={['事务', '开发段', '测试段', '预计班次']} rows={value.trials.map((trial: Data, index: number) =>
        [index ? yieldingItem.name : inserted.name, range(trial.dev.from, trial.dev.to), range(trial.test.from, trial.test.to), trial.train])}/>}
      fields={(form) => ({ insertItemId: inserted.id, yieldItemId: yieldingItem.id, reason: str(form, 'reason') })}>
      <label>原因<input name="reason" required/></label>
    </EditForm></>);
  const yieldCandidates = (active: Env, inserted: Data) => active.drawer(<><h2>让已接纳的事务让路</h2><p>先安排{inserted.name}。</p>
    <div class="list">{yielding.length ? yielding.map((item) => <div class="row" key={item.id}>
      <div><div class="title">{item.name}</div><div class="sub"><Status value={item.status}/>
        {item.committedTrain && <> · 承诺 {item.committedTrain}</>}</div></div>
      {item.status === '进行中' || item.remainingAsOf ? <span class="muted">已开工的事务不能让路</span>
        : <button onClick={() => openYield(active, inserted, item)}>让路</button>}</div>) : <p>没有已接纳或进行中的事务。</p>}</div></>);
  const bufferForm = (active: Env) => active.drawer(<><h2>动用缓冲</h2>
    <EditForm env={active} path="/buffer/use" preview fields={(form) => ({
      pool: str(form, 'pool'), from: str(form, 'from'), to: str(form, 'to'), people: number(form, 'people'), reason: str(form, 'reason'),
    })}>
      <label>人力池<select name="pool"><option>开发</option><option>测试</option></select></label>
      <label>开始日期<input name="from" type="date" required/></label><label>结束日期<input name="to" type="date" required/></label>
      <label>动用人数<input name="people" type="number" required min="1"/></label><label>原因<input name="reason" required/></label>
    </EditForm></>);
  const conclusions = data.value.conclusions as string[];
  const changes = data.value.changes as Data[];
  const showChanges = () => env.drawer(<><h2>最近 7 天的变更</h2><div class="list">
    {changes.map((change) => <div class="row" key={change.item}><div>
      <a class="title" href={`#${rowRoute('items', change.item)}`}>{change.name}</a>
      <div>{change.from !== change.to && <>预计 {change.from} → {change.to ?? '没有预计班次'}</>}
        {change.cloudToCheck && <>{change.from !== change.to && ' · '}{change.cloudToCheck[1] ? '标了云侧另核' : '去掉云侧另核'}</>}</div>
      {change.sources.map((source: Data) => <div class="sub" key={source.importId ? `导入 ${source.importId}` : source.seq}>
        {date(source.date)} · {source.by}{source.importId != null ? ` · 第 ${source.importId} 次导入` : ` · 第 ${source.seq} 条写入`}
        {source.reason && <> · 原因：{source.reason}</>}</div>)}
    </div></div>)}</div></>);
  const work = [
    ['误车风险', all.filter((item) => item.forecast?.risk).length, '#items?risk=true'],
    ['到期未验收', all.filter((item) => item.forecast?.overdue).length, '#items?overdue=true'],
    ['有等测试的', all.filter((item) => item.forecast?.wait?.length).length, '#items?wait=true'],
    ['冲突和缺口', poolData.value?.conflicts?.length ?? 0, '#people'],
  ] as const;
  const usage = ((bufferHistory.value?.entries ?? []) as Data[]).filter((entry) => entry.kind === 'buffer.use').map((entry) => entry.payload);
  const headcount = (kind: DisplayPool) => {
    const count = train?.capacity ? availableDays(train.capacity[kind], kind, train, trains).minimum : undefined;
    const changed = env.flash?.people?.train === train?.train && env.flash?.people?.pool === kind;
    return <span key={count} class={countColor(count) + (changed ? ' flash' : '')}>{kind} {count ?? '—'} 人</span>;
  };
  return <>
    <div class="page-heading"><div><div class="kicker">{train && <> {train.train} 班 · {date(train.seal)}封版</>}</div>
      <h1><Term name="还空"/>：{headcount('开发')}，{headcount('测试')}</h1>
      {buffers.map((row) => {
        const used = usage.filter((entry) => (entry.pool ?? '开发') === row.pool && entry.from <= row.to && entry.to >= row.from && entry.to >= today);
        return <p class="sub" key={row.id}>{row.pool}缓冲 {dateSpan(row.from, row.to)}：每天扣 {row.perDay} 人
          {used.map((entry, i) => <span key={i}> · {dateSpan(entry.from, entry.to)}已动用 {entry.people} 人/天</span>)}</p>;
      })}</div>
      {(writable || !!conclusions.length) && <details class="menu"><summary>更多</summary><div class="menu-content">
        <WriteButton env={env} roles={versionManager} onAction={bufferForm}>动用缓冲</WriteButton>
        {!!conclusions.length && <button onClick={() => { void navigator.clipboard.writeText(conclusions.join('\n')); }}>复制本次结论</button>}
      </div></details>}</div>
    {(changes.length > 0 || work.some(([, count]) => count > 0)) && <section class="sec"><h2 class="sec-h">本周要处理</h2><div class="list">
      {!!changes.length && <div class="row"><button class="link" onClick={showChanges}>变更 {changes.length} 条</button></div>}
      {work.map(([name, count, href]) => count > 0 && <div class="row" key={name}><a href={href}>{name} {count} 条</a></div>)}</div></section>}
    <section class="sec"><h2 class="sec-h"><span>排队 {rows.length} 条 · 从上往下接，每条按前面的都接了来算</span>
      {writable && rows.length > 1 && <span class="faint">拖动调顺序</span>}</h2>
      {error && <p class="alert error" role="alert">{error}</p>}
      {rows.length ? <div class="card">{rows.map(({ item, result }, index) => {
        const accept = (active: Env, later = false) => active.drawer(<AcceptForm env={active} item={item} trial={result} trains={trains} later={later}/>);
        const next = trains.find((entry) => entry.depart && entry.train > result.train);
        return <div class="queue-row" key={item.id} draggable={!!env.actor && writable}
          onDragStart={(event) => { event.dataTransfer?.setData('text/plain', item.id); setDragged(index); }}
          onDragEnd={() => setDragged(undefined)}
          onDragOver={(event) => { if (dragged !== undefined) event.preventDefault(); }}
          onDrop={(event) => { event.preventDefault(); if (dragged !== undefined && index !== dragged) void reorder(dragged, index, env); setDragged(undefined); }}>
          <span class="queue-number">{index + 1}</span>
          <span><a class="title" href={`#${rowRoute('items', item.id)}`}>{item.name}</a>
            <span class="sub block">{estimateText(item)}{item.urgency === '紧急' && ' · 紧急'}{item.dependency && ` · 依赖 ${item.dependency} ${item.dependencyReady ? date(item.dependencyReady) + '就绪' : '日期未定'}`}</span></span>
          <span>{result.feasible ? `上 ${result.train} · ${date(result.finish)}完成` : display(result.reasons)}
            {result.margin === 0 && <span class="sub warn block">{index === 0 ? <Term name="没有余量"/> : "没有余量"}{next && `：晚一天开工就到 ${next.train}`}</span>}
            {index > 0 && result.feasible && rows[0]?.result.train !== result.train && <QueueEarlierTrain env={env} item={item} result={result}/>}</span>
          {writable && <div class="queue-actions"><details class="menu"><summary>更多</summary><div class="menu-content">
            <WriteButton env={env} roles={versionManager} available={index > 0} onAction={(active) => { void reorder(index, index - 1, active); }}>上移</WriteButton>
            <WriteButton env={env} roles={versionManager} available={index < rows.length - 1} onAction={(active) => { void reorder(index, index + 1, active); }}>下移</WriteButton>
            <WriteButton env={env} roles={versionManager} onAction={(active) => active.drawer(<><h2>退回 · {item.name}</h2>
              <EditForm env={active} subject={item} path={`/items/${item.id}/status`} title="确认退回" fields={(form) => ({ status: '退回', reason: str(form, 'reason') })}>
                <label>退回原因<input name="reason" required/></label></EditForm></>)}>退回</WriteButton>
            <WriteButton env={env} roles={versionManager} available={result.feasible && !!next} onAction={(active) => accept(active, true)}>承诺后面的班次</WriteButton>
            <WriteButton env={env} roles={versionManager} onAction={(active) => yieldCandidates(active, item)}>让已接纳的事务让路</WriteButton>
          </div></details>
            <WriteButton env={env} roles={versionManager} primary={index === 0} available={result.feasible && !!result.release}
              onAction={(active) => accept(active)}>接纳</WriteButton></div>}
        </div>;
      })}</div> : <p class="faint">排队表里没有已估算的事务。</p>}
      {!!data.value.unestimated.length && <p class="faint"><a href="#items?status=排队">另有未估算 {data.value.unestimated.length} 条</a></p>}
    </section>
    {env.flash?.accepted && <div class="queue-accepted flash" aria-live="polite">{env.flash.accepted.name} · 已接纳 · 承诺 {env.flash.accepted.train}</div>}
    <section class="sec"><h2 class="sec-h">本次结论</h2>{conclusions.length
      ? <div class="list">{conclusions.map((entry, index) => <div class="row" key={index}>{entry}</div>)}</div>
      : <p class="faint">还没有。接纳或退回以后，这里一条一行，可以复制。</p>}</section>
  </>;
}


const urgencyChoices = ['普通', '紧急', '固定日期', '技术改进'];
const typeChoices = ['需求', '专项', '穿刺'];

function CardInput({ env, item, legacy }: { env: Env; item?: Data; legacy?: boolean }) {
  const [urgency, setUrgency] = useState(item?.urgency ?? '普通');
  const [cloud, setCloud] = useState(item?.cloud === '是');
  const [dependency, setDependency] = useState(!!item?.dependency);
  const [attribution, setAttribution] = useState(!!item);
  const proposer = item?.proposer ?? env.actor?.name;
  const proposedOn = item?.proposedOn ?? env.today;
  return <>
    <label>名称<input name="name" defaultValue={item?.name} required/><small>一句话说清是什么事，不能和别的事务重名。</small></label>
    {!legacy && <Choice name="type" label="类型" values={typeChoices} value={item?.type ?? '需求'}/>}
    <div><Choice name="urgency" label="紧急程度" values={urgencyChoices} value={urgency} onChange={setUrgency}/>
      <small class="field-hint">选“紧急”“固定日期”要填理由。“固定日期”还要填期望上线日期。</small></div>
    {(item || urgency === '紧急' || urgency === '固定日期') && <label>理由<input name="urgencyReason" defaultValue={item?.urgencyReason}
      required={urgency === '紧急' || urgency === '固定日期'}/></label>}
    {(item || urgency === '固定日期') && <label>期望上线日期<input name="expectedRelease" type="date" defaultValue={item?.expectedRelease}
      required={urgency === '固定日期'}/></label>}
    <label class="inline check"><input type="checkbox" name="cloud" value="是" checked={cloud} onChange={(event) => setCloud(event.currentTarget.checked)}/>是否涉及云侧</label>
    {legacy && cloud && <label>云侧完成日<input name="cloudDoneDate" type="date"/></label>}
    {!item && <label class="inline check"><input type="checkbox" checked={dependency}
      onChange={(event) => setDependency(event.currentTarget.checked)}/>有外部依赖</label>}
    {(item || dependency) && <><label>外部依赖<input name="dependency" defaultValue={item?.dependency}/></label>
      <label>依赖就绪日期<input name="dependencyReady" type="date" defaultValue={item?.dependencyReady}/></label></>}
    {!item && <div class="faint">提出人 {proposer} · 提出日期 {date(proposedOn)}（今天）
      <button type="button" class="link attribution-edit" onClick={() => setAttribution(!attribution)}>{attribution ? '收起' : '改'}</button></div>}
    <div class="form-grid attribution" hidden={!attribution}>
      <label>提出人<input name="proposer" defaultValue={proposer} required={!!item}/></label>
      <label>提出日期<input name="proposedOn" type="date" defaultValue={proposedOn}/></label></div>
  </>;
}

const requestCardValues = (form: FormData) => ({
  ...Object.fromEntries(cardFields.map(([key]) => [key, str(form, key) || null])),
  cloud: form.has('cloud') ? '是' : '否',
});

function openNewItem(env: Env) {
  env.drawer(<><h2 class="drawer-title">提事务</h2><p class="sub">提了就进排队表。开发组长、测试经理估算以后，版本经理在<Term name="排序会"/>上决定接不接。</p>
    <EditForm env={env} path="/items" title="提交" cancel
      receipt={async (value) => {
        const item = value.item;
        let position = item.queueOrder;
        try {
          const round = await request('/queue');
          const rows = [...round.queue, ...round.unestimated].sort((a, b) =>
            (a.queueOrder ?? Infinity) - (b.queueOrder ?? Infinity) || a.id.localeCompare(b.id));
          const index = rows.findIndex((row) => row.id === item.id);
          if (index >= 0) position = index + 1;
        } catch { /* The written queue order is still available. */ }
        return { text: '已提交，排在第 ' + position + '。开发组长、测试经理估算以后，排序会上定接不接。',
          href: '#queue', destination: '看排队表', item: item.id };
      }} fields={(form) => requestCardValues(form)}>
      <CardInput env={env}/>
    </EditForm></>);
}

function openLegacyItem(env: Env) {
  env.drawer(<><h2>录老工作</h2><EditForm env={env} path="/items" title="保存老工作" fields={(form) => ({
    name: str(form, 'name'), type: '需求', urgency: str(form, 'urgency'), cloud: form.has('cloud') ? '是' : '否', startDate: str(form, 'startDate'),
    committedTrain: '双月版本', status: str(form, 'status'), devPeople: number(form, 'devPeople'),
    devDaysEach: number(form, 'devDaysEach'), testPeople: number(form, 'testPeople'), testDaysEach: number(form, 'testDaysEach'),
    ...Object.fromEntries(['proposer', 'proposedOn', 'expectedRelease', 'urgencyReason', 'dependency', 'dependencyReady', 'group',
      'note', 'earliestStart', 'plannedTestStart', 'cloudDoneDate', 'remainingAsOf'].filter((key) => str(form, key)).map((key) => [key, str(form, key)])),
    devNames: str(form, 'devNames').split('、').map((name) => name.trim()).filter(Boolean),
    testNames: str(form, 'testNames').split('、').map((name) => name.trim()).filter(Boolean),
  })}>
    <CardInput env={env} legacy/>
    <label>负责组<input name="group"/></label>
    <label>备注<input name="note"/></label>
    <Choice name="status" label="状态" values={['已接纳', '进行中', '已完成', '已取消']} value="已接纳"/>
    <label>开工日期<input name="startDate" type="date" required/><small>已开工时填实际开工日。</small></label>
    <label>并行开发人数<input name="devPeople" type="number" min="1" required/></label>
    <label>每人开发天数<input name="devDaysEach" type="number" min="0" required/><small>更新剩余天数时填剩余的工作日数。</small></label>
    <label>最早可开工日期<input name="earliestStart" type="date"/></label>
    <label>开发人员<input name="devNames"/><small>多个人名用顿号分隔。</small></label>
    <LegacyTestingFields/>
    <label>剩余天数更新日期<input name="remainingAsOf" type="date"/><small>填了剩余工作量时同时填这天。</small></label>
  </EditForm></>);
}

function LegacyTestingFields() {
  const [people, setPeople] = useState(0);
  return <><label>测试人数<input name="testPeople" type="number" min="0" value={people}
    onInput={(event) => setPeople(Number(event.currentTarget.value))}/><small>没有独立测试环节可填 0。</small></label>
    {people > 0 && <><label>每人测试天数<input name="testDaysEach" type="number" min="0" value="0"/>
      <small>更新剩余天数时填剩余的工作日数。</small></label>
      <label>测试人员<input name="testNames"/><small>多个人名用顿号分隔。</small></label>
      <label>计划测试开始日<input name="plannedTestStart" type="date"/><small>留空则接着开发安排测试。</small></label></>}
  </>;
}

const estimateText = (item: Data) => `${item.proposer} · 开发 ${item.devPeople} 人 × ${item.devDaysEach} 天，测试 ${item.testPeople ?? 0} 人 × ${item.testDaysEach ?? 0} 天`;
const proposedTrainText = (result?: Data) => result?.feasible ? `能上 ${result.train ?? '超出日历范围'}` : '排不下';

function Items({ env, search, trial }: { env: Env; search: string; trial: boolean }) {
  const [filters, setFilters] = useState<Record<string, string>>(() => Object.fromEntries(new URLSearchParams(search)));
  const [term, setTerm] = useState('');
  const [extras, setExtras] = useState(false);
  const setFilter = (key: string, value: string) => setFilters((old) => ({ ...old, [key]: value }));
  const query = new URLSearchParams(Object.entries(filters).filter(([key, value]) => !!value && key !== 'attention'));
  const data = useResource(`/items?${query}`, env, true);
  const queue = useResource('/queue', env, true);
  const items = (data.value?.items ?? []) as Data[];
  const plans = (queue.value?.results ?? []) as Data[];
  const today = data.value?.today;
  const atRisk = (item: Data) => item.forecast?.risk || item.forecast?.overdue;
  const issues = items.filter((item) => item.type === '需求' && atRisk(item));
  const selected = items.filter((item) => (!filters.attention || atRisk(item)) && (!term.trim()
    || `${item.name} ${item.id}`.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase())));
  const demands = selected.filter((item) => item.type === '需求' || item.status === '排队');
  const groups = [
    { title: '未估算', rows: demands.filter((item) => !item.estimated && ['排队', '退回'].includes(item.status)), trial: false, pending: true },
    { title: '排队中', rows: demands.filter((item) => item.estimated && item.status === '排队')
      .sort((a, b) => plans.findIndex(({ item }) => item.id === a.id) - plans.findIndex(({ item }) => item.id === b.id)), trial: true },
    { title: '在做', rows: demands.filter((item) => ['已接纳', '进行中'].includes(item.status))
      .sort((a, b) => (a.forecast?.finish ?? '~').localeCompare(b.forecast?.finish ?? '~')), trial: false },
    ...(['退回', '已完成', '已取消'].includes(filters.status) ? [{ title: filters.status, rows: demands.filter((item) =>
      item.status === filters.status && (item.status !== '退回' || item.estimated)), trial: false }] : []),
  ];
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const parallel = selected.filter((item) => item.type !== '需求' && item.forecast?.finish >= today
    && ['已接纳', '进行中'].includes(item.status));
  function openTrial(item?: Data) {
    env.drawer(<Trials env={env} item={item}/>);
  }
  useEffect(() => {
    if (trial) openTrial();
  }, [trial]);
  return <>
    <div class="page-heading"><div><h1>需求</h1><p class="kicker">每条事务现在怎样、能上哪一班。点一行看详情。</p></div><div class="toolbar">
      <button onClick={() => openTrial()}>先算一下</button>
      <WriteButton env={env} roles={createRoles} primary onAction={openNewItem}>提事务</WriteButton>
      {canWrite(env, versionManager) && <details class="menu"><summary>更多</summary><div class="menu-content">
        <WriteButton env={env} roles={versionManager} onAction={openLegacyItem}>录老工作</WriteButton></div></details>}
    </div></div>
    <div class="item-controls"><div class="seg" aria-label="需求分组">
      {[[ '', `全部 ${total}`], ['mine', '我提的'], ['attention', `有风险 ${issues.length}`]].map(([key, title]) =>
        <button class={(!key ? !filters.mine && !filters.attention : filters[key] === 'true') ? 'on' : ''} key={key}
          onClick={() => setFilters((old) => ({ ...old, mine: '', attention: '', ...(key ? { [key]: 'true' } : {}) }))}>{title}</button>)}
    </div><details class="menu"><summary>筛选</summary><div class="menu-content filters">
      <label>状态<select value={filters.status} onChange={(event) => setFilter('status', event.currentTarget.value)}>
        <option value="">所有状态</option>{['排队', '退回', '已接纳', '进行中', '已完成', '已取消'].map((status) => <option key={status}>{status}</option>)}
      </select></label>
      <label>类型<select value={filters.type} onChange={(event) => { setFilter('type', event.currentTarget.value); setExtras(!!event.currentTarget.value); }}>
        <option value="">全部类型</option><option>需求</option><option>专项</option><option>穿刺</option>
      </select></label>
      <label>负责组<input value={filters.group} onChange={(event) => setFilter('group', event.currentTarget.value)}/></label>
      <label>预计班次<input value={filters.train} onChange={(event) => setFilter('train', event.currentTarget.value)}/></label>
      {[['risk', '误车风险'], ['boarding', '仅预计上车'], ['wait', '有等测试的'], ['overdue', '到期未验收']].map(([key, label]) =>
        <label class="inline" key={key}><input type="checkbox" checked={filters[key] === 'true'}
          onChange={(event) => setFilter(key, event.currentTarget.checked ? 'true' : '')}/>{label}</label>)}
    </div></details>
    <input type="search" aria-label="搜索需求" placeholder="搜名称或编号" value={term} onInput={(event) => setTerm(event.currentTarget.value)}/></div>
    {!data.value ? <Loading error={data.error}/> : <>
      {groups.map((group) => group.rows.length > 0 && <section class="sec" key={group.title}>
        <h2 class="sec-h">{group.title} · {group.rows.length}</h2>
        <div class="card grid-rows item-list"><div class="gr gh"><span>事务</span><span>现在</span>
          <span>{group.trial || group.pending ? '试算完成' : group.title === '在做' ? <><Term name="预计"/>完成</> : '预计完成'}</span><span>{group.trial || group.pending ? '试算上车' : '上车'}</span></div>
          {group.rows.map((item) => {
            const order = plans.findIndex((row) => row.item.id === item.id);
            const result = plans[order]?.result;
            const forecast = item.forecast ?? {};
            const names = [...(item.devNames ?? []), ...(item.testNames ?? [])];
            const pending = Math.max(0, (item.devPeople ?? 0) - (item.devNames?.length ?? 0))
              + Math.max(0, (item.testPeople ?? 0) - (item.testNames?.length ?? 0));
            return <a class={env.flash?.item === item.id ? "gr flash" : "gr"} href={group.trial ? trialLink(item) : `#${rowRoute('items', item.id)}`} key={item.id}
              onClick={group.trial ? (event) => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
                event.preventDefault(); openTrial(item);
              } } : undefined}>
              <span><span class="title">{item.name}</span><span class="sub block">
                {group.trial ? estimateText(item) : group.pending ? item.proposer : [...names, ...(pending ? [`待定 ${pending} 人`] : [])].join(' · ')}</span></span>
              <span>{group.trial ? `排第 ${order + 1}，等接纳` : <Status value={item.status}/>}
                {!group.trial && !!forecast.wait?.length && <span class="sub block">等测试 {forecast.wait.length} 个工作日</span>}
                {forecast.overdue && <span class="warn sub block">到期未验收</span>}
                {awaitingStart(item, today) && <span class="sub block">已开工？请把状态改成进行中</span>}</span>
              <span class="nowrap">{group.pending ? '还没估算' : date(group.trial ? result?.finish : forecast.finish)}</span>
              <span>{group.pending ? '还没估算' : group.trial ? <>{proposedTrainText(result)}
                {result?.margin === 0 && <span class="warn sub block">没有余量</span>}</> : <BoardingVerdict item={item}/>}</span></a>;
          })}
        </div></section>)}
      {!total && <p class="muted sec">没有符合条件的需求。可以改筛选，或者提一条新事务。</p>}
      {!filters.attention && <p class="faint sec">{parallel.length > 0 && <>另有{['专项', '穿刺'].filter((type) => parallel.some((row) => row.type === type))
        .map((type) => `${type} ${parallel.filter((row) => row.type === type).length} 条`).join('、')}：{parallel.map((row) =>
        `${row.name}，${row.devNames?.join('、') || row.testNames?.join('、') || '待定人员'} 做到 ${date(row.forecast.finish)}`).join('；')}。 </>}
        <button class="link" onClick={() => setExtras(!extras)}>{extras ? '收起专项和穿刺' : '看专项和穿刺'}</button></p>}
      {extras && <><Panel title="专项和穿刺"><Table headings={['事务', '类型', '状态', '人员', '预计完成']} empty="没有进行中的专项或穿刺"
        rows={parallel.map((row) => [<a href={`#${rowRoute('items', row.id)}`}>{row.name}</a>, row.type, <Status value={row.status}/>,
          [...(row.devNames ?? []), ...(row.testNames ?? [])].join('、'), date(row.forecast.finish)])}/></Panel>
        <Panel title="并行占用"><Table headings={['名称', '所在池', '日期', '总人天', '每天扣几人']} empty="没有并行占用"
          rows={data.value.parallel.map((row: Data) => [display(row.name ?? row.type), row.pool, range(row.from, row.to), row.personDays, row.perDay])}/></Panel></>}
    </>}
  </>;
}

function awaitingStart(item: Data, today: string): boolean {
  return item.status === '已接纳' && !!item.startDate && item.startDate < today && !item.remainingAsOf;
}

function showAcceptance(env: Env, item: Data, today: string) {
  env.drawer(<><h2>登记验收通过</h2><EditForm env={env} subject={item} path={`/items/${encodeURIComponent(item.id)}/acceptance`}
    fields={(form) => ({ date: str(form, 'date'), reportNo: str(form, 'report') })}>
    <label>验收通过日期<input name="date" type="date" required value={today}/></label>
    <label>验收报告编号<input name="report"/></label>
  </EditForm></>);
}

function RemainingButton({ env, item, today }: { env: Env; item: Data; today: string }) {
  const result = item.forecast ?? {};
  const roles = result.occupiedDev?.length ? ['开发组长'] : ['测试经理'];
  return <WriteButton env={env} roles={roles} available={['已接纳', '进行中'].includes(item.status)}
    onAction={(active) => active.drawer(<><h2>改剩余天数</h2><EditForm env={active} subject={item} path={`/items/${encodeURIComponent(item.id)}/remaining`} preview
      fields={(form) => ({ remainingAsOf: str(form, 'date'), devDaysEach: number(form, 'dev'), testDaysEach: number(form, 'test'), reason: str(form, 'reason') })}>
      <label>剩余天数更新日期<input name="date" type="date" required value={today}/></label>
      <label>剩余开发天数<input name="dev" type="number" min="0" required value={result.occupiedDev?.filter((day: string) => day > today).length}/></label>
      <label>剩余测试天数<input name="test" type="number" min="0" required value={result.occupiedTest?.filter((day: string) => day > today).length}/></label>
      <label>原因<input name="reason"/></label></EditForm></>)}>改剩余天数</WriteButton>;
}

function pageAction(env: Env, item: Data, action: string, label: string) {
  return !env.asOf && <a class="button" href={`#${rowRoute('items', item.id)}?action=${action}`}>{label}</a>;
}

const cardFields = [
  ['name', '名称'], ['type', '类型'], ['proposer', '提出人'], ['proposedOn', '提出日期', 'date'],
  ['urgency', '紧急程度'], ['expectedRelease', '期望上线日期', 'date'], ['urgencyReason', '理由'],
  ['cloud', '是否涉及云侧'], ['dependency', '外部依赖'], ['dependencyReady', '依赖就绪日期', 'date'],
] as const;
const itemFieldLabels = new Map<string, string>([...cardFields.map(([key, title]): [string, string] => [key, title]),
  ['id', '编号'], ['group', '负责组'], ['status', '状态'], ['committedTrain', '承诺班次'], ['startDate', '开工日期'],
  ['note', '备注'], ['queueOrder', '排队顺序'], ['devPeople', '并行开发人数'], ['devDaysEach', '每人开发天数'],
  ['earliestStart', '最早可开工日期'], ['testPeople', '测试人数'], ['testDaysEach', '每人测试天数'],
  ['devNames', '开发人员'], ['testNames', '测试人员'], ['cloudDoneDate', '云侧完成日'], ['plannedTestStart', '计划测试开始日'],
  ['remainingAsOf', '剩余天数更新日期'], ['boardedTrain', '实际上车班次'], ['date', '验收通过日期'], ['reportNo', '验收报告编号'],
  ['preconditions', '前提条件'], ['nextTrain', '下一候选班次'], ['todayPhase', '当天占用阶段']]);

function ItemChanges({ entry }: { entry: Data }) {
  const payload = entry.kind === 'correction' ? entry.payload.fields : entry.payload;
  const value = (input: unknown) => input == null || input === '' || (Array.isArray(input) && !input.length) ? '空'
    : typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input) ? date(input) : display(input);
  return <>{Object.entries(payload ?? {}).flatMap(([key, change]) => {
    const title = itemFieldLabels.get(key);
    if (!title || (typeof change === 'object' && change !== null && !Array.isArray(change))) return [];
    const [before, after] = Array.isArray(change) && change.length === 2 ? change : [null, change];
    return <div key={key}>{title}：{value(before)} → {value(after)}</div>;
  })}</>;
}

function ownsItem(actor: Data | undefined, item: Data): boolean {
  return !!actor && [actor.name, actor.id, actor.empNo].includes(item.proposer);
}

function ItemDetail({ env, id, action, trial }: { env: Env; id: string; action: string | null; trial: boolean }) {
  const path = `/items/${encodeURIComponent(id)}`;
  const data = useResource(path, env, true);
  const history = useResource(`${path}/history`, env);
  const roster = useResource('/people', env);
  const trains = useResource('/trains', env);
  const saved = useResource('/trials/saved', env);
  const [opened, setOpened] = useState<string | null>(null);
  const item = data.value;
  const groups = [...new Set<string>([item?.group, ...((roster.value?.people ?? []) as Data[]).map((person) => person.group)].filter(Boolean))];
  const canSetStart = item && !['进行中', '已完成', '已取消'].includes(item.status);
  function editRequestCard(active: Env) {
    if (!item) return;
          if (!role(active, '版本经理') && !ownsItem(active.actor, item)) return;
          active.drawer(<><h2>改需求卡 · {item.name}</h2><EditForm env={active} subject={item} path={path} method="PATCH" preview
            fields={(form) => ({ ...requestCardValues(form), reason: str(form, 'reason') })}>
            <CardInput env={active} item={item}/><label>修改原因<input name="reason"/></label>
          </EditForm></>);

  }
  function arrange(active: Env) {
    if (!item) return;
    active.drawer(<><h2>调整安排 · {item.name}</h2><EditForm env={active} subject={item} path={path} method="PATCH" preview fields={(form) => ({
      group: str(form, 'group') || null, committedTrain: str(form, 'committedTrain') || null,
      ...(canSetStart ? { startDate: str(form, 'startDate') || null } : {}), note: str(form, 'note') || null,
    })}>
      <label>负责组<select name="group" value={item.group ?? ''}><option value="">空</option>{groups.map((group) => <option key={group}>{group}</option>)}</select><small>该组的开发组长会收到分组通知。</small></label>
      <label>承诺班次<select name="committedTrain" value={item.committedTrain ?? ''}><option value="">空</option>
        {item.committedTrain === '双月版本' && <option>双月版本</option>}
        {((trains.value?.trains ?? []) as Data[]).filter((train) => train.depart && !train.problem).map((train) => <option key={train.train}>{train.train}</option>)}</select><small>选择已确认承诺发车的班次。</small></label>
      {canSetStart && <label>开工日期<input type="date" name="startDate" value={item.startDate}/><small>实际开工后，改用剩余天数更新进度。</small></label>}
      <label>备注<input name="note" value={item.note}/><small>补充安排变化和交接事项。</small></label>
    </EditForm></>);
  }
  function statusForm(active: Env, requeue = false) {
    if (!item) return;
    active.drawer(<><h2>改状态</h2><EditForm env={active} subject={item} path={`${path}/status`} preview fields={(form) => ({
      status: str(form, 'status'), startDate: str(form, 'start') || null, reason: str(form, 'reason'),
    })}>
      <label>状态<select name="status" value={requeue ? '排队' : item.status}>{['排队', '退回', '已接纳', '进行中', '已完成', '已取消'].map((status) =>
        <option key={status} disabled={status === '已接纳'}>{status}</option>)}</select></label>
      <label>开工日期<input name="start" type="date" value={item.startDate}/><small>改成进行中时填写实际开工日期。</small></label>
      <label>原因<input name="reason"/></label>
    </EditForm></>);
  }
  function changeNames(active: Env, pool: 'dev' | 'test') {
    if (!item) return;
    const field = `${pool}Names`;
    active.drawer(<><h2>换人名 · {pool === 'dev' ? '开发' : '测试'}</h2><EditForm env={active} subject={item} path={path} method="PATCH" preview
      fields={(form) => ({ [field]: form.getAll('people').map(String) })}>
      <label>{pool === 'dev' ? '开发人员' : '测试人员'}<select name="people" multiple size={8}>{((roster.value?.people ?? []) as Data[])
        .filter((person) => person.pool === (pool === 'dev' ? '开发' : '测试')).map((person) =>
          <option key={person.id} selected={item[field]?.includes(person.name)}>{person.name}</option>)}</select><small>选定实际参加的人，没选满的仍记为待定。</small></label>
    </EditForm></>);
  }
  useEffect(() => {
    if (!action || !item || !roster.value || !trains.value || opened === action) return;
    setOpened(action);
    if (action === 'arrange') env.runWrite(versionManager, arrange);
    if (action === 'status') env.runWrite(versionManager, statusForm);
    if (action === 'acceptance') env.runWrite(['测试', '测试经理'], (active) => showAcceptance(active, item, item.asOf.today));
    if (action === 'edit-card') env.runWrite(env.actor && !ownsItem(env.actor, item) ? versionManager : createRoles, editRequestCard);
    if (action === 'requeue') env.runWrite(versionManager, (active) => statusForm(active, true));
    if (action === 'dev' || action === 'test') env.runWrite([action === 'dev' ? '开发组长' : '测试经理'], (active) => changeNames(active, action));
  }, [action, item, roster.value, trains.value, opened]);
  useEffect(() => {
    if (trial && item && (item.status === '排队' || (item.status === '已接纳' && !item.remainingAsOf))) env.drawer(<Trials env={env} item={item}/>);
  }, [trial, item?.id]);
  if (!item) return <Loading error={data.error}/>;
  const result = item.forecast ?? {};
  const activeItem = item.status === '进行中' || item.status === '已接纳';
  const canTrial = (item.status === '排队' && item.devPeople != null && item.devDaysEach != null && item.testDaysEach != null)
    || (item.status === '已接纳' && !item.remainingAsOf && item.committedTrain !== '双月版本');
  const editCard = <WriteButton env={env} roles={env.actor && !ownsItem(env.actor, item) ? versionManager : createRoles}
        onAction={editRequestCard}>改需求卡</WriteButton>;
  const rename = (['dev', 'test'] as const).map((pool) => <WriteButton key={pool} env={env}
        roles={[pool === 'dev' ? '开发组长' : '测试经理']} available={activeItem && item[`${pool}People`] > 0 && !!roster.value}
        onAction={(active) => changeNames(active, pool)}>换人名</WriteButton>);
  const developmentEstimate = <WriteButton env={env} roles={['开发组长']} onAction={(active) => active.drawer(<><h2>填开发估算</h2>
          <EditForm env={active} subject={item} path={path} method="PATCH" preview fields={(form) => ({
            devPeople: number(form, 'people'), devDaysEach: number(form, 'days'),
            earliestStart: str(form, 'date') || null, reason: str(form, 'reason'),
          })}>
            <label>并行开发人数<input name="people" required type="number" min="1" value={item.devPeople}/><small>每天需要同时投入几名开发。</small></label>
            <label>每人开发天数<input name="days" required type="number" min="0" value={item.devDaysEach}/><small>开发环节每人投入几个工作日。</small></label>
            <label>最早可开工日期<input name="date" type="date" value={item.earliestStart}/><small>还没定可以留空。</small></label>
            <label>修改已有估算的原因<input name="reason"/></label>
          </EditForm></>)}>填开发估算</WriteButton>;
  const testingEstimate = <WriteButton env={env} roles={['测试经理']} onAction={(active) => active.drawer(<><h2>填测试估算</h2>
          <EditForm env={active} subject={item} path={path} method="PATCH" preview fields={(form) => ({
            testPeople: number(form, 'people'), testDaysEach: number(form, 'days'), reason: str(form, 'reason'),
          })}>
            <label>测试人数<input name="people" required type="number" min="0" value={item.testPeople ?? 0}/><small>每天需要同时投入几名测试。</small></label>
            <label>每人测试天数<input name="days" required type="number" min="0" value={item.testDaysEach}/><small>没有测试环节时填 0。</small></label>
            <label>修改已有估算的原因<input name="reason"/></label>
          </EditForm></>)}>填测试估算</WriteButton>;
  const arrangement = <WriteButton env={env} roles={versionManager} available={!!roster.value && !!trains.value}
        onAction={arrange}>调整安排</WriteButton>;
  const cloudButton = <WriteButton env={env} roles={['开发组长']} available={item.cloud === '是'} onAction={(active) => active.drawer(<>
          <h2>填云侧完成日</h2><EditForm env={active} subject={item} path={path} method="PATCH" preview
            fields={(form) => ({ cloudDoneDate: str(form, 'cloudDoneDate') || null })}>
            <label>云侧完成日<input type="date" name="cloudDoneDate" value={item.cloudDoneDate}/></label>
          </EditForm></>)}>填云侧完成日</WriteButton>;
  const testingStart = <WriteButton env={env} roles={versionManager} available={activeItem}
          onAction={(active) => active.drawer(<><h2>改计划测试开始日</h2><EditForm env={active} subject={item} path={path} method="PATCH" preview
            fields={(form) => ({ plannedTestStart: str(form, 'plannedTestStart') || null })}>
            <label>计划测试开始日<input name="plannedTestStart" type="date" value={item.plannedTestStart}/>
              <small>最早填开发完成后的下一个工作日，留空则接着开发安排。</small></label>
          </EditForm></>)}>改计划测试开始日</WriteButton>;
  const acceptanceButton = <WriteButton env={env} roles={env.actor && !item.testNames?.includes(env.actor.name) ? ['测试经理'] : ['测试经理', '测试']}
          available={item.type === '需求' && activeItem && !item.acceptance}
          onAction={(active) => showAcceptance(active, item, item.asOf.today)}>登记验收通过</WriteButton>;
  const changeStatus = <WriteButton env={env} roles={versionManager} onAction={(active) => statusForm(active)}>改状态</WriteButton>;
  const correction = <WriteButton env={env} roles={['管理员']} onAction={(active) => active.drawer(<><h2>更正已发生的数据</h2>
          <EditForm env={active} subject={item} path="/corrections" preview fields={(form) => ({
            target: { type: 'item', id }, date: str(form, 'date'), reason: str(form, 'reason'),
            fields: Object.fromEntries(['startDate', 'remainingAsOf', 'plannedTestStart', 'devDaysEach', 'testDaysEach']
              .filter((key) => str(form, key)).map((key) => [key, key.endsWith('DaysEach') ? number(form, key) : str(form, key)])),
          })}>
            <label>所更正的日期<input name="date" type="date" required/></label>
            <label>开工日期<input name="startDate" type="date"/></label>
            <label>剩余天数更新日期<input name="remainingAsOf" type="date"/></label>
            <label>计划测试开始日<input name="plannedTestStart" type="date"/></label>
            <label>每人开发天数<input name="devDaysEach" type="number" min="0"/></label>
            <label>每人测试天数<input name="testDaysEach" type="number" min="0"/></label>
            <label>原因<input name="reason" required/></label>
          </EditForm></>)}>更正已发生的数据</WriteButton>;

  const planned = (trains.value?.windows ?? []).find((win: Data) => win.train.train === (result.train ?? item.committedTrain));
  const calendarLine = (trains.value?.trains ?? []).find((line: Data) => line.train === (result.train ?? item.committedTrain));
  const drafts = (saved.value?.trials ?? []).filter((entry: Data) => entry.target.type === 'item' && entry.target.id === id);
  const historyRows = (history.value?.entries ?? []) as Data[];
  const initial = historyRows[0];
  const estimateTitle = `开发工作量 ${(item.devPeople ?? 0) * (item.devDaysEach ?? 0)} 人天；开发占用 ${(item.devPeople ?? 0) * ((item.devDaysEach ?? 0) + (item.testDaysEach ?? 0))} 人天，测试占用 ${(item.testPeople ?? 0) * (item.testDaysEach ?? 0)} 人天。`;
  const peopleText = (['dev', 'test'] as const).flatMap((pool) => {
    const names = (item[`${pool}Names`] ?? []) as string[];
    const pending = Math.max(0, (item[`${pool}People`] ?? 0) - names.length);
    return [...names, ...(pending ? [`${pool === 'dev' ? '开发' : '测试'}待定 ${pending} 人`] : [])];
  }).join(' · ');
  const detailRows = [
    ['状态', <><Status value={item.status}/>{item.startDate && <> · {date(item.startDate)}开工</>}
      {awaitingStart(item, item.asOf.today) && <div class="sub">已开工？请把状态改成进行中</div>}</>, changeStatus],
    ['估算', item.devDaysEach == null ? '还没估算，开发组长和测试经理填完后会显示。' :
      <span class="metric-help" tabIndex={0} data-help={estimateTitle}>开发 {item.devPeople} 人，
        {item.remainingAsOf ? <>还剩 {item.devDaysEach} 天（{date(item.remainingAsOf)}更新）</> : <>每人 {item.devDaysEach} 天</>}
        {item.testDaysEach != null && <>；测试 {item.testPeople ?? 0} 人 × {item.testDaysEach} 天</>}</span>, <>
      {canTrial && <button onClick={() => env.drawer(<Trials env={env} item={item}/>)}>试算</button>}{developmentEstimate}{testingEstimate}
      <RemainingButton env={env} item={item} today={item.asOf.today}/></>],
    ['人', peopleText || '接纳或填写人员以后会显示。', rename],
    ['安排', [item.committedTrain && `承诺 ${item.committedTrain}`, item.group || '负责组还没分', item.note].filter(Boolean).join(' · '), arrangement],
    ...(activeItem && item.testPeople > 0 ? [['测试开始', item.plannedTestStart ? date(item.plannedTestStart)
      : result.test?.[0] ? `开发做完接着测：${date(result.test[0])}` : '有测试安排后会显示。', testingStart]] : []),
    ['需求卡', [item.urgency, item.cloud === '是' ? '涉及云侧' : '不涉及云侧', item.dependency || '没有外部依赖',
      item.expectedRelease && `期望 ${date(item.expectedRelease)}上线`, item.urgencyReason].filter(Boolean).join(' · '), editCard],
    ...(item.type === '需求' && (item.acceptance || canWrite(env, item.testNames?.includes(env.actor?.name) ? ['测试经理', '测试'] : ['测试经理'])
      && activeItem) ? [['验收', item.acceptance ? [date(item.acceptance.date), item.acceptance.reportNo].filter(Boolean).join(' · ') : '登记通过后会显示日期和报告编号。', acceptanceButton]] : []),
    ...(item.cloud === '是' ? [['云侧完成日', item.cloudDoneDate ? date(item.cloudDoneDate) : '开发组长填写后会显示。', cloudButton]] : []),
  ];
  return <>
    <a class="link" href="#items">← 需求</a>
    <div class="page-heading detail-heading"><div><h1>{item.name}</h1>
      <p class="kicker">{[item.id, item.type, item.proposer && `${item.proposer} ${item.proposedOn ? Number(item.proposedOn.slice(0, 4)) + ' 年 ' + date(item.proposedOn) + '提' : ''}`].filter(Boolean).join(' · ')}</p></div>
      {canWrite(env, ['管理员']) && <details class="menu"><summary>更多</summary><div class="menu-content">{correction}</div></details>}
    </div>
    <section class="card detail-verdict">
      <div class="detail-part"><div class="trial-verdict"><BoardingVerdict item={item} explain/></div>
        {result.finish ? <div class="muted">{date(result.finish)}完成{result.margin != null && calendarLine?.seal &&
          <>，离 {date(calendarLine.seal)}<Term name="封版"/>还有 {result.margin} 个工作日</>}
          {result.overdue && <> · <Status value="到期未验收"/></>}</div> : <div class="muted">有预计完成日后，这里会显示上车时间。</div>}</div>
      {result.start && <div class="detail-part"><ItemSchedule item={item} days={planned?.开发.days.map((day: PoolDay) => day.date)} seal={calendarLine?.seal}/></div>}
    </section>
    <section class="sec"><h2 class="sec-h">这条事务</h2><div class="card">{detailRows.map(([label, value, button]) =>
      <div class="kv" key={String(label)}><span class="muted">{label}</span><span>{value}</span><div class="toolbar">{button}</div></div>)}</div></section>
    <section class="sec"><h2 class="sec-h">变更记录</h2>{!history.value ? <Loading error={history.error}/> : historyRows.length === 1 && initial?.importId
      ? <p class="faint">{date(initial.at)}第 {initial.importId} 次导入时建的，之后没改过。</p>
      : <Table headings={['时间', '操作人', '字段及变化', '原因', '导入位置']} empty="这条事务有写入后，会在这里留下变更。"
        rows={historyRows.map((entry) => [time(entry.at), entry.byName, <ItemChanges entry={entry}/>, entry.reason,
          entry.importId ? `第 ${entry.importId} 次导入 · ${entry.importRow}` : null])}/>}</section>
    {!!drafts.length && <section class="sec"><h2 class="sec-h">已存的试算</h2><Table headings={['保存人', '时间', '预计班次', '操作']}
      rows={drafts.map((entry: Data) => [entry.byName, time(entry.at), entry.payload.train, <RevokeTrial env={env} trial={entry}/>])}/></section>}
  </>;
}



function ItemSchedule({ item, days, seal }: { item: Data; days?: string[]; seal?: string }) {
  const result = item.forecast;
  const dev = (result.occupiedDev?.length ? result.occupiedDev : result.dev ?? []) as string[];
  const test = (result.occupiedTest?.length ? result.occupiedTest : result.test ?? []) as string[];
  const wait = (result.wait ?? []) as string[];
  const dates: string[] = [...new Set([...(days ?? []), ...dev, ...test, ...wait])].sort();
  if (!dates.length) return <p class="muted">有了人员和预计日期，这里就会显示占用。</p>;
  const rows = (['dev', 'test'] as const).flatMap((pool) => {
    const names = (item[`${pool}Names`] ?? []) as string[];
    const pending = Math.max(0, (item[`${pool}People`] ?? 0) - names.length);
    const tasks = pool === 'dev' ? [...dev, ...test] : test;
    const label = pool === 'dev'
      ? [dev.length ? `开发到 ${shortDate(dev.at(-1)!)}` : '', test.length ? `配合测试到 ${shortDate(test.at(-1)!)}` : ''].filter(Boolean).join('，')
      : test.length ? `测试 ${shortDate(test[0])}～${shortDate(test.at(-1)!)}` : '';
    return [...names.map((name) => ({ name, pending: false })), ...(pending ? [{ name: `${pool === 'dev' ? '开发' : '测试'}待定 ${pending} 人`, pending: true }] : [])]
      .map((person) => ({ ...person, pool, label, tasks }));
  });
  return <><div class="seat-scroll"><table class="seat-table" aria-label="这条事务占用的日期"><thead><tr><th>人员</th>
    {dates.map((day) => <th key={day} scope="col" class={day === seal ? 'seal' : ''}>{shortDate(day)}</th>)}<th>安排</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.pool + row.name}><th scope="row">{row.name}</th>
      {dates.map((day) => <td key={day}><span class={'cell ' + (row.tasks.includes(day) ? row.pending ? 'p' : 't'
        : row.pool === 'dev' && wait.includes(day) ? 'cell-wait' : '')}
        data-help={row.pool === 'dev' && wait.includes(day) ? '等测试，不占人' : row.tasks.includes(day) ? row.label : '空着'}/></td>)}
      <td class="seat-what">{row.label}</td></tr>)}</tbody></table></div>
    <p class="faint grid-note">灰色是这条占的日子。{seal && dates.includes(seal) && <>加粗的 {shortDate(seal)} 是封版日。</>}
      {!!wait.length && <>浅色是<Term name="等测试"/>，不占人。</>}</p></>;
}



function PeopleView({ env, today }: { env: Env; today?: string }) {
  const [window, setWindow] = useState<{ from: string; to: string }>();
  const [group, setGroup] = useState('');
  const [overlay, setOverlay] = useState(false);
  const [error, setError] = useState('');
  const query = new URLSearchParams({ group, ...(window ?? {}) });
  const path = '/people-view?' + query;
  const data = useResource(path, env, true);
  const saved = useResource(overlay ? path + '&overlay=true' : undefined, env, true);
  const displayWithTrials = overlay && !!saved.value;
  const view = (displayWithTrials ? saved.value : data.value);
  if (!view) return <Loading error={data.error}/>;
  const days = view.days as PeopleDay[];
  const dates = days.filter((day) => day.pool === '开发').map((day) => day.date);
  const shown = window ? dates : dates.slice(0, 20);
  const last = shown.at(-1);
  const groups = (view.groups ?? []) as string[];
  const conflicts = (view.conflicts as Conflict[]).filter((entry) =>
    entry.type === '人超载' && last && entry.from <= last && entry.to >= shown[0]);
  const controls = <div class="busy-controls">
    {groups.length > 1 && <label class="inline">所在组<select value={group} onChange={(event) => setGroup(event.currentTarget.value)}>
      <option value="">全部</option>{groups.map((name) => <option key={name}>{name}</option>)}</select></label>}
    {last && <span class="muted">{dateSpan(shown[0], last)}</span>}
    <details class="menu"><summary>改</summary><form class="menu-content filters" onSubmit={async (event) => {
      event.preventDefault();
      const element = event.currentTarget;
      const values = record(element);
      const from = str(values, 'from'), to = str(values, 'to');
      setError('');
      if (from > to) { setError('结束日期不能早于开始日期'); return; }
      try {
        const candidate = await request('/people-view?' + new URLSearchParams({ from, to, ...(env.asOf ? { asOf: env.asOf } : {}) }));
        if (candidate.days.filter((day: PeopleDay) => day.pool === '开发').length > 40) { setError('最多看 40 个工作日'); return; }
        setWindow({ from, to });
        element.closest('details')?.removeAttribute('open');
      } catch (failure) { setError(errorString(failure)); }
    }}>
      <label>开始日期<input type="date" name="from" required defaultValue={window?.from ?? shown[0] ?? today}/></label>
      <label>结束日期<input type="date" name="to" required defaultValue={window?.to ?? last}/></label>
      <button>查看</button>{error && <p class="negative" role="alert">{error}</p>}
    </form></details>
    <label class="inline"><input type="checkbox" checked={overlay} onChange={(event) => setOverlay(event.currentTarget.checked)}/>显示<Term name="试算"/></label>
    {overlay && saved.error && <span class="negative" role="alert">{saved.error}</span>}
  </div>;
  return <PeopleBoard days={days.filter((day) => last && day.date <= last)} today={env.asOf ? undefined : today} seals={view.sealDates ?? []}
    names={view.people} conflicts={conflicts} trial={displayWithTrials} controls={controls}
    onConflict={() => env.drawer(<><h2>人身上的超载</h2><Table headings={['人员', '日期', '事务']}
      rows={conflicts.map((entry) => [entry.person, dateSpan(entry.from, entry.to),entry.sources.map((row) => row.name).join('、')])}/></>)}
    onLeave={(id) => {
      const leave = days.flatMap((day) => day.occupations).find((part) => part.sourceId === id);
      location.hash = '#people/roster?' + new URLSearchParams({ leave: id, month: leave?.days[0]?.slice(0, 7) ?? '' });
    }}/>;
}

function Pool({ env, today, leave, initialMonth }: { env: Env; today?: string; leave?: string | null; initialMonth?: string | null }) {
  const [month, setMonth] = useState(initialMonth ?? '');
  const openedLeave = useRef<string>();
  const [pool, setPool] = useState('');
  const [group, setGroup] = useState('');
  const filters = new URLSearchParams({ pool, group, ...(month ? { month } : {}) });
  const data = useResource(`/pool?${filters}`, env);
  useEffect(() => {
    const row = data.value?.leaves.find((item: Data) => item.id === leave);
    if (row && leave && openedLeave.current !== leave) { openedLeave.current = leave; openLeave(row); }
  }, [data.value, leave]);
  if (!data.value) return <Loading error={data.error}/>;
  const value = data.value;
  const manage = ['开发经理', '测试经理', '管理员'];
  const maintainLeave = ['开发经理', '测试经理'];
  const maintainParallel = [...maintainLeave, '版本经理'];
  const dates = (form: FormData) => ({ from: str(form, 'from'), to: str(form, 'to'), reason: str(form, 'reason') });
  const remove = (path: 'leaves' | 'parallel', row: Data, roles: string[]) =>
    <WriteButton env={env} roles={roles} available={row.from > (today ?? value.asOf.today)}
      onAction={(active) => active.drawer(<><h2>删除 {row.person ?? row.name ?? row.type}</h2>
        <EditForm env={active} subject={row} path={`/pool/${path}/${encodeURIComponent(row.id)}`} title="删除这条记录" method="DELETE"
          fields={(form) => ({ reason: str(form, 'reason') })}>
          <label>删除原因<input name="reason" required/></label>
        </EditForm></>)}>删</WriteButton>;
  const correct = (type: 'leave' | 'parallel', row: Data) => <WriteButton env={env} roles={['管理员']} available={row.from < value.asOf.today}
    onAction={(active) => active.drawer(<><h2>更正 {row.person ?? row.name ?? row.type}</h2><EditForm env={active} path="/corrections" preview
      fields={(form) => ({ date: str(form, 'date'), target: { type, id: row.id }, reason: str(form, 'reason'),
        fields: Object.fromEntries((type === 'leave' ? ['from', 'to'] : ['from', 'to', 'personDays'])
          .filter((key) => str(form, key)).map((key) => [key, key === 'personDays' ? number(form, key) : str(form, key)])),
      })}><label>所更正的日期<input name="date" type="date" required/></label>
      <label>开始日期<input name="from" type="date" value={row.from}/></label><label>结束日期<input name="to" type="date" value={row.to}/></label>
      {type === 'parallel' && <label>总人天<input name="personDays" type="number" step="any" min="0" value={row.personDays}/></label>}
      <label>原因<input name="reason" required/></label>
    </EditForm></>)}>更正</WriteButton>;
  const editLeave = (active: Env, existing?: Data) => active.drawer(<><h2>{existing ? '编辑' : '登记'}请假和借调</h2>
    <EditForm env={active} path={`/pool/leaves${existing ? `/${existing.id}` : ''}`} method={existing ? 'PATCH' : 'POST'} preview
      fields={(form) => ({ ...dates(form), person: str(form, 'person'), note: str(form, 'note') || null })}>
      <label>姓名<select name="person" value={existing?.person}>{value.people.filter((person: Data) => person.pool !== '不占池')
        .map((person: Data) => <option key={person.id}>{person.name}</option>)}</select><small>选请假或借调的人。</small></label>
      <label>开始日期<input name="from" type="date" required value={existing?.from}/><small>第一天不在池里的日期。</small></label>
      <label>结束日期<input name="to" type="date" required value={existing?.to}/><small>最后一天不在池里的日期。</small></label>
      <label>说明<input name="note" value={existing?.note}/><small>填写请假或借调说明，留空也可以。</small></label><label>原因<input name="reason"/></label>
    </EditForm>
  </>);
  const editParallel = (active: Env, existing?: Data) => active.drawer(<><h2>{existing ? '编辑' : '登记'}并行占用</h2>
    <EditForm env={active} path={`/pool/parallel${existing ? `/${existing.id}` : ''}`} method={existing ? 'PATCH' : 'POST'} preview
      fields={(form) => ({ ...dates(form), type: str(form, 'type'), name: str(form, 'name') || null, pool: str(form, 'pool'),
        personDays: number(form, 'personDays'), note: str(form, 'note') || null })}>
      <label>类型<select name="type" value={existing?.type}>{['问题处理', '公共事务', '缓冲', '专项', '穿刺']
        .filter((type) => canWrite(active, type === '缓冲' ? versionManager : maintainLeave))
        .map((type) => <option key={type}>{type}</option>)}</select><small>缓冲由版本经理登记。</small></label>
      <label>名称<input name="name" value={existing?.name}/><small>用短名称说明占用的工作。</small></label>
      <label>所在池<select name="pool" value={existing?.pool}><option>开发</option><option>测试</option></select><small>从这个池扣减人力。</small></label>
      <label>开始日期<input name="from" type="date" required value={existing?.from}/><small>占用从这天开始。</small></label>
      <label>结束日期<input name="to" type="date" required value={existing?.to}/><small>占用包含这天。</small></label>
      <label>总人天<input name="personDays" type="number" step="any" min="0" required value={existing?.personDays}/><small>整个日期范围内的用人总量。</small></label>
      <label>说明<input name="note" value={existing?.note}/><small>补充占用的范围或约定。</small></label><label>原因<input name="reason"/></label>
    </EditForm>
  </>);
  function openLeave(row: Data) {
          env.drawer(<><h2>请假和借调 · {row.person}</h2><p>{dateSpan(row.from, row.to)}{row.note && <> · {row.note}</>}</p>
            <div class="toolbar"><WriteButton env={env} roles={maintainLeave} onAction={(active) => editLeave(active, row)}>改</WriteButton>
              {remove('leaves', row, maintainLeave)}{correct('leave', row)}</div></>);

  }
  function openPerson(person: Data) {
    env.drawer(<><h2>{person.name}</h2><p>{[person.pool, person.group, person.empNo, person.roles.join('、')].filter(Boolean).join(' · ')}</p>
      <p class="sub">{[person.joinDate && '入池 ' + date(person.joinDate), person.leaveDate && '离池 ' + date(person.leaveDate)].filter(Boolean).join(' · ')}</p>
      <div class="toolbar"><WriteButton env={env} roles={[person.pool === '开发' ? '开发经理' : person.pool === '测试' ? '测试经理' : '管理员']}
            onAction={(active) => active.drawer(<><h2>改人员 · {person.name}</h2><EditForm env={active}
            subject={person} path={`/pool/people/${encodeURIComponent(person.id)}`} method="PATCH" preview fields={(form) => ({
              empNo: str(form, 'empNo') || null, joinDate: str(form, 'joinDate') || null, leaveDate: str(form, 'leaveDate') || null,
            })}><label>工号<input name="empNo" value={person.empNo}/><small>可用于选身份时搜索。</small></label>
            <label>入池日期<input name="joinDate" type="date" value={person.joinDate}/><small>从这天起计算产能。</small></label>
            <label>离池日期<input name="leaveDate" type="date" value={person.leaveDate}/><small>到这天为止仍计入产能。</small></label>
          </EditForm></>)}>改</WriteButton>
          <WriteButton env={env} roles={['管理员']} onAction={(active) => active.drawer(<><h2>改工具角色 · {person.name}</h2>
            <EditForm env={active} subject={person} path={`/pool/people/${encodeURIComponent(person.id)}`} method="PATCH"
              fields={(form) => ({ roles: str(form, 'roles').split('、').map((role) => role.trim()).filter(Boolean) })}>
              <label>工具角色<input name="roles" value={person.roles.join('、')}/><small>多个角色用顿号分隔。</small></label>
            </EditForm></>)}>改工具角色</WriteButton></div></>);
  }
  return <>
    <Panel title="人员">
      <div class="toolbar"><label>所在池<select value={pool} onChange={(event) => setPool(event.currentTarget.value)}>
        <option value="">全部</option><option>开发</option><option>测试</option><option>不占池</option>
      </select></label><label>所在组<input value={group} onChange={(event) => setGroup(event.currentTarget.value)}/></label></div>
      <p><WriteButton env={env} roles={manage} primary onAction={(active) => active.drawer(<><h2>增加人员</h2>
        <EditForm env={active} path="/pool/people" preview fields={(form) => ({
          name: str(form, 'name'), empNo: str(form, 'empNo') || null, pool: str(form, 'pool'), group: str(form, 'group') || null,
          joinDate: str(form, 'joinDate') || null,
          ...(str(form, 'roles') ? { roles: str(form, 'roles').split('、') } : {}),
        })}><label>姓名<input name="name" required/><small>按人员名单填写。</small></label>
          <label>工号<input name="empNo"/><small>填写后可以用工号查找。</small></label>
          <label>所在池<select name="pool"><option>开发</option><option>测试</option><option>不占池</option></select><small>选择人员参与产能计算的池。</small></label>
          <label>所在组<input name="group"/><small>用于筛选和分派估算。</small></label>
          <label>入池日期<input name="joinDate" type="date"/><small>从这天起计算此人的产能。</small></label>
          <label>工具角色<input name="roles"/><small>多个角色用顿号分隔。</small></label>
        </EditForm></>)}>加人</WriteButton></p>
      <Table headings={['姓名', '工号', '所在池', '所在组', '入池日期', '离池日期', '工具角色']}
        empty="这个条件下还没有人员。导入人员表或加人后会显示。"
        rows={value.people.map((person: Data) => [person.name, person.empNo, person.pool, person.group,
          person.joinDate && date(person.joinDate), person.leaveDate && date(person.leaveDate), person.roles.join('、')])}
        openRow={(index) => openPerson(value.people[index])}/>
    </Panel>
    <Panel title="请假和借调"><p><WriteButton env={env} roles={maintainLeave} onAction={(active) => editLeave(active)}>加请假借调</WriteButton></p>
      <Table empty="本月没有请假和借调记录。登记后就会出现在这里。" headings={['人员', '开始', '结束', '说明', '提醒']}
        rows={value.leaves.map((row: Data) => [row.person, date(row.from), date(row.to), row.note, row.overloaded ? '超载' : null])}
        openRow={(index) => openLeave(value.leaves[index])}/>
    </Panel>
    <Panel title="并行占用"><p><WriteButton env={env} roles={maintainParallel} onAction={(active) => editParallel(active)}>加并行占用</WriteButton></p>
      <Table empty="本月没有并行占用。登记后会出现在这里。" headings={['名称', '所在池', '类型', '日期', '每天扣几人']}
        rows={value.parallel.map((row: Data) => [row.name || row.type, row.pool, row.type, dateSpan(row.from, row.to), row.perDay])}
        openRow={(index) => {
          const row = value.parallel[index];
          const roles = row.type === '缓冲' ? versionManager : maintainLeave;
          env.drawer(<><h2>{row.name || row.type}</h2><p>{row.pool} · {dateSpan(row.from, row.to)} · 每天扣 {row.perDay} 人</p>
            <p class="sub">{row.workdays} 个工作日 · 共 {row.personDays} 人天{row.note && <> · {row.note}</>}</p>
            <div class="toolbar"><WriteButton env={env} roles={roles} onAction={(active) => editParallel(active, row)}>改</WriteButton>
              {remove('parallel', row, roles)}{correct('parallel', row)}</div></>);
        }}/>
    </Panel>
    <Panel title="超载和空闲">
      <Table headings={['类型', '人员或池', '日期', '缺口']} rows={value.conflicts.map((row: Data) =>
        [row.type, row.person ?? row.pool, range(row.from, row.to), row.shortage ? <Qty value={-row.shortage}/> : '—'])}/>
      <h3>即将空出</h3><Table headings={['人员', '完成的事务', '空闲日期']} rows={value.freeSoon.map((row: Data) =>
        [row.person, row.name, date(row.freeFrom)])}/>
    </Panel>
    <Panel title="月度数字"><div class="toolbar"><label>月份<input type="month" value={month || value.month} onChange={(event) => setMonth(event.currentTarget.value)}/></label></div>
      <div class="card pair month-pair">{displayPools.map((pool) => {
        const totals = value.totals?.[pool];
        return <div key={pool}><strong>{pool}池 · {value.people.filter((person: Data) => person.pool === pool
          && (!person.joinDate || person.joinDate <= value.asOf.today) && (!person.leaveDate || person.leaveDate >= value.asOf.today)).length} 人</strong>
          <div class="sub">{value.workdays} 个工作日{totals && <> · 共 {totals.total} 人天，已占 {totals.used}，空 {totals.free}</>}</div></div>;
      })}</div></Panel>
  </>;
}

function Calendar({ env }: { env: Env }) {
  const data = useResource('/calendar', env);
  const pools = useResource('/pools', env, true);
  if (!data.value) return <Loading error={data.error}/>;
  const value = data.value;
  const defaults = value.config.defaults;
  const calendarDate = (day: string) => `${day.slice(0, 4)} 年 ${date(day)}`;
  const trainEdit = (active: Env, train: Train) => {
    const shareFields = [['fullTestShares', '测试'], ['devFixShares', '开发']] as const;
    const candidates = (category: string): Data[] => {
      const eligible = value.shared?.find((row: Data) => row.train === train.train && row.category === category)?.totals;
      return (pools.value?.pools ?? []).filter((pool: Data) => eligible && Object.hasOwn(eligible, pool.id));
    };
    const initial = {
      releaseDate: 'release' in train ? train.release : undefined,
      crowdDays: train.params.crowdDays,
      cloudAheadDays: train.params.cloudAheadDays,
      fullTestDays: train.params.fullTestDays,
      fullTestPersonDays: train.params.fullTestPersonDays,
      devFixPersonDays: train.params.devFixPersonDays,
      depart: train.depart ? '是' : '否',
      note: train.params.note,
    };
    active.drawer(<><h2>调整 {train.train}</h2>
    <EditForm env={active} path={`/calendar/trains/${train.train}`} method="PUT" preview validateAfterFields previewDetails={(value) => {
      const describe = (row: Data) => [date(row.seal), range(row.fullTestDays?.[0], row.fullTestDays?.at(-1)),
        row.fullTestSeats ?? '—', row.depart ? '发车' : '不发车'];
      return <><Table headings={['方案', '端侧封版', '全量测试', '测试人数', '发车状态']}
        rows={[[ '调整前', ...describe(value.oldTrain)], ['调整后', ...describe(value.train)]]}/>
        {!!value.blockers.length && <p class="alert error">{value.blockers.map((item: Data) => item.name).join('、')}
          承诺的是 {train.train}，请先改承诺。</p>}</>;
    }} fields={(form) => {
      const changes: [string, unknown][] = Object.entries(initial).flatMap(([key, previous]): [string, unknown][] => {
        if (!form.has(key)) return [];
        const input = str(form, key);
        if (input === String(previous ?? '').trim()) return [];
        const next = input === '' ? null : ['releaseDate', 'depart', 'note'].includes(key) ? input : Number(input);
        return next === previous ? [] : [[key, next]];
      });
      for (const [key, category] of shareFields) {
        const current = value.shares?.[train.train]?.[key] ?? {};
        const updated: Record<string, number> = {};
        const available = candidates(category);
        if (!available.length) continue;
        for (const pool of available) {
          const input = str(form, `${key}-${pool.id}`);
          if (input !== '') updated[pool.id] = Number(input);
        }
        const previous = Object.fromEntries(available.flatMap((pool) => current[pool.id] == null ? [] : [[pool.id, current[pool.id] / 100]]));
        if (JSON.stringify(updated) !== JSON.stringify(previous)) changes.push([key, updated]);
      }
      if (!changes.length) throw new Error('没有改动');
      return { ...Object.fromEntries(changes), reason: str(form, 'reason') };
    }}>
      {active.actor?.level >= 4 && <>
        <label>发布日<input name="releaseDate" type="date" defaultValue={initial.releaseDate}/><small>这班计划上线的日期。</small></label>
        <label>众测天数<input name="crowdDays" type="number" min="1" defaultValue={initial.crowdDays}/><small>众测占用的工作日数。</small></label>
        <label>云侧提前天数<input name="cloudAheadDays" type="number" min="1" defaultValue={initial.cloudAheadDays}/><small>云侧相对端侧提前的工作日数。</small></label>
        <label>是否发车<Select name="depart" initial={initial.depart}><option>是</option><option>否</option></Select></label>
        <label>备注<input name="note" defaultValue={initial.note}/><small>补充这班的发布安排。</small></label>
      </>}
      {active.actor?.level >= 3 && <><label>全量测试天数<input name="fullTestDays" type="number" min="1" defaultValue={initial.fullTestDays}/><small>全量测试持续的工作日数。</small></label>
        <label>全量测试总人天<input name="fullTestPersonDays" type="number" step="0.01" min="0" defaultValue={initial.fullTestPersonDays}/><small>本班全量测试用人的总量。</small></label></>}
      {active.actor?.level >= 3 && <label>开发修问题总人天<input name="devFixPersonDays" type="number" step="0.01" min="0" defaultValue={initial.devFixPersonDays}/><small>本班留给开发修问题的总人天。</small></label>}
      {active.actor?.level >= 3 && shareFields.map(([key, category]) => candidates(category).map((pool) => {
        const stored = value.shares?.[train.train]?.[key]?.[pool.id];
        return <label key={`${key}-${pool.id}`}>{pool.name}分摊（人天）<input name={`${key}-${pool.id}`} type="number" min="0" step="0.01"
          placeholder="自动分摊" defaultValue={stored == null ? '' : stored / 100}/></label>;
      }))}
      <label>原因<input name="reason" required/></label>
    </EditForm></>);
  };
  return <><Panel title="全年默认值"><p>每月 {defaults.releaseDay} 日发布 · 众测 {defaults.crowdDays} 天 · 全量测试 {defaults.fullTestDays} 天、{defaults.fullTestPersonDays} 人天 · 云侧提前 {defaults.cloudAheadDays} 天</p>
    <p>起排日 {date(value.config.scheduleFrom)} · 日历范围 {calendarDate(value.config.range.from)}～{calendarDate(value.config.range.to)} · {value.config.source}</p></Panel>
    <Panel title="班次日历"><Table headings={['班次', '云侧封版', '端侧封版', '全量测试', '众测包', '发布', '测试人数', '发车状态']}
      rows={value.trains.map((train: Data) => [train.train, date(train.cloudSeal), date(train.seal), range(train.fullTestDays?.[0], train.fullTestDays?.at(-1)),
        date(train.crowd), date(train.release), train.fullTestSeats, train.depart ? '发车' : '不发车'])}
      openRow={(index) => {
        const train = value.trains[index];
        if (canLevel(env, 3)) env.runLevel(3, (active) => trainEdit(active, train));
        else env.drawer(<><h2>{train.train} 班</h2><p>{date(train.seal)}封版 · {date(train.release)}发布</p><p>{train.depart ? '发车' : '不发车'}</p></>);
      }}
      muted={value.trains.map((train: Data) => !train.depart)}/></Panel>
    {!!value.shared?.length && <Panel title="公共工作分摊"><Table headings={['班次', '类别', '填报总人天', '各池分摊', '实际扣减']} rows={value.shared
      .filter((row: Data) => row.budget || row.charged).map((row: Data) => [row.train, row.category, humanNumber(row.budget / 100),
        Object.entries(row.totals as Record<string, number>).filter(([, amount]) => amount).map(([id, amount]) =>
          `${pools.value?.pools.find((pool: Data) => pool.id === id)?.name ?? id} ${humanNumber(amount / 100)}`).join('、'),
        row.unallocated ? `${humanNumber(row.unallocated / 100)} 人天待分摊` : row.budget === row.charged ? humanNumber(row.charged / 100)
          : `${humanNumber(row.charged / 100)} · 比填的总数${row.charged > row.budget ? '多' : '少'} ${humanNumber(Math.abs(row.charged - row.budget) / 100)} 人天`])}/></Panel>}
  </>;
}

function Identity({ env, people: available, onSelected }: { env: Env; people?: Data[]; onSelected: (person: Data) => void }) {
  const roster = useResource(available ? undefined : '/people', { asOf: '', stamp: env.stamp });
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState(env.actor?.id ?? '');
  const people = (available ?? roster.value?.people) as Data[] | undefined;
  if (!people) return <><h2>选身份</h2><Loading error={roster.error}/></>;
  if (!people.length) return <><h2>选身份</h2><p>先导入人员表。</p><a class="button" href="#settings/transfer" onClick={() => env.drawer(null)}>打开导入页</a></>;
  const query = search.trim().toLowerCase();
  const matches = people.filter((person) => [person.name, person.empNo]
    .some((value) => value?.toLowerCase().includes(query)));
  const selected = matches.find((person) => person.id === chosen) ?? matches[0];
  return <><h2>选身份</h2><p>不设密码。身份用于留痕，请选你自己。</p><form onSubmit={async (event) => {
    event.preventDefault(); setError('');
    if (!selected) return;
    try { const value = await send('/session', { user: selected.id }); onSelected(value.user); }
    catch (error) { setError(errorString(error)); }
  }}><div class="toolbar"><label>搜索姓名或工号<input type="search" value={search} onInput={(event) => setSearch(event.currentTarget.value)}/></label>
    {selected && <><label>人员<select value={selected.id} onChange={(event) => setChosen(event.currentTarget.value)}>{matches.map((person) =>
      <option value={person.id} key={person.id}>{[person.name, person.empNo, person.poolName, person.roles.join('、'), `${person.level} 级`].filter(Boolean).join(' · ')}</option>)}</select></label>
      <button class="primary">确认身份</button></>}
    {!selected && <p>未找到人员</p>}</div></form>{error && <p class="alert error">{error}</p>}</>;
}

function PageTabs({ current, tabs }: { current: string; tabs: [string, string, string][] }) {
  return <div class="page-tabs" aria-label="页面切换">{tabs.map(([id, label, href]) =>
    <a key={id} href={href} aria-current={id === current ? 'page' : undefined}>{label}</a>)}</div>;
}

function RoleLevelsPage({ env }: { env: Env }) {
  const { value, error } = useResource('/role-levels', env);
  const [failure, setFailure] = useState('');
  const [saving, setSaving] = useState(false);
  const [levels, setLevels] = useState<Record<string, number>>({});
  useEffect(() => { if (value) setLevels(value.roleLevels); }, [value?.dataVersion]);
  if (!value) return <Loading error={error}/>;
  const editable = !env.asOf && env.actor?.level === 5;
  const rows = roleLevelRows({ ...value.roleLevels, ...levels });
  return <Panel title="角色和等级"><form key={value.dataVersion} class="role-levels" onSubmit={async (event) => {
    event.preventDefault();
    const data = record(event.currentTarget);
    const roleLevels = Object.fromEntries(rows.map(({ role, level }) => [role, level]));
    setSaving(true);
    setFailure('');
    try {
      await send('/role-levels', { roleLevels, baseVersion: value.dataVersion, reason: str(data, 'reason') }, 'PUT');
      env.refresh('已更新角色和等级');
    } catch (error) { setFailure(errorString(error)); }
    finally { setSaving(false); }
  }}><table><thead><tr><th scope="col">工具角色</th><th scope="col">等级</th></tr></thead><tbody>
    {rows.map(({ role, level, text }) => <tr key={role}><td>{role}</td><td>{editable
      ? <select name={role} aria-label={`${role}的等级`} value={String(level)}
        onChange={(event) => setLevels((current) => ({ ...value.roleLevels, ...current, [role]: Number(event.currentTarget.value) }))}>
        {[0, 1, 2, 3, 4, 5].map((option) => <option key={option} value={option}>{option} 级</option>)}
      </select> : text}</td></tr>)}
  </tbody></table>{editable && <div class="toolbar"><label>原因<input name="reason" required/></label>
    <button class="primary" disabled={saving}>保存</button></div>}
  {failure && <p class="alert error" role="alert">{failure}</p>}</form></Panel>;
}

const humanNumber = (value?: number | null) => value == null ? '—' : new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(value);
const peopleAmount = (values: (number | null)[]) => values.map(humanNumber).join(' → ');
const canLevel = (env: Env, level: number) => !env.asOf && (!env.actor || env.actor.level >= level);
const itemLinkV2 = (id: string) => `#items/${encodeURIComponent(id)}`;

function LevelButton({ env, level, action, children, primary = false }: {
  env: Env; level: number; action: (env: Env) => void; children: ComponentChildren; primary?: boolean;
}) {
  return canLevel(env, level) ? <button type="button" class={primary ? 'primary' : undefined} onClick={() => env.runLevel(level, action)}>{children}</button> : null;
}

function V2Promise({ item }: { item: Data }) {
  if (!item.withTrain || item.committedTrain === '双月版本') return <span>{item.committedTrain ?? '不随火车发布'}</span>;
  const heading = [item.delayed && '预计延期', item.committedTrain && `承诺 ${item.committedTrain}`,
    item.train && `预计${item.incomplete ? '至少' : ''} ${item.train}`].filter(Boolean).join(' · ');
  return <><span class={item.delayed ? 'negative' : ''}>{heading}</span>{item.incomplete &&
    <span class="v2-zero">{heading && ' · '}依据不完整：还有 {item.assigned[1] - item.assigned[0]} 条承接没分配</span>}</>;
}

function V2CardForm({ env, item }: { env: Env; item?: Data }) {
  return <><h2>{item ? '改需求卡' : '提需求'}</h2><EditForm env={env} path={item ? `/items/${item.id}` : '/items'} method={item ? 'PATCH' : 'POST'}
    fields={(form) => ({ name: str(form, 'name'), type: str(form, 'type'), urgency: str(form, 'urgency'),
      totalPersonDays: number(form, 'totalPersonDays'), urgencyReason: str(form, 'urgencyReason'), expectedRelease: str(form, 'expectedRelease'),
      earliestStart: str(form, 'earliestStart'), dependencyReady: str(form, 'dependencyReady'), dependency: str(form, 'dependency'), note: str(form, 'note') })}
    receipt={() => ({ text: item ? '已更新需求卡。' : '已提出需求。', href: '#items', destination: '查看需求看板' })} cancel>
    <label>名称<input name="name" defaultValue={item?.name} required/></label>
    <label>类型<Select name="type" initial={item?.type ?? '需求'}>{['需求', '专项', '穿刺'].map((type) => <option key={type}>{type}</option>)}</Select></label>
    <label>总工作量（人天）<input name="totalPersonDays" type="number" min="0.01" step="0.01" defaultValue={item?.totalPersonDays} required/></label>
    <label>紧急程度<Select name="urgency" initial={item?.urgency ?? '普通'}>{['普通', '紧急', '固定日期', '技术改进'].map((type) => <option key={type}>{type}</option>)}</Select></label>
    <label>紧急或固定日期的理由<input name="urgencyReason" defaultValue={item?.urgencyReason}/></label>
    <label>期望上线日<input name="expectedRelease" type="date" defaultValue={item?.expectedRelease}/></label>
    <label>最早可开工<input name="earliestStart" type="date" defaultValue={item?.earliestStart}/></label>
    <label>依赖就绪日期<input name="dependencyReady" type="date" defaultValue={item?.dependencyReady}/></label>
    <label>依赖<input name="dependency" defaultValue={item?.dependency}/></label><label>备注<input name="note" defaultValue={item?.note}/></label>
  </EditForm></>;
}

function V2Estimate({ env }: { env: Env }) {
  const [estimate, setEstimate] = useState<Data>();
  const [error, setError] = useState('');
  return <><h2>先算一下</h2><form onSubmit={async (event) => {
    event.preventDefault();
    const form = record(event.currentTarget);
    setError(''); setEstimate(undefined);
    try { setEstimate(await send(`/estimate${env.asOf ? `?asOf=${env.asOf}` : ''}`, { totalPersonDays: number(form, 'totalPersonDays'), earliestStart: str(form, 'earliestStart') })); }
    catch (error) { setError(errorString(error)); }
  }}><div class="form-grid"><label>总工作量（人天）<input name="totalPersonDays" type="number" min="0.01" step="0.01" required/></label>
    <label>最早可开工日<input name="earliestStart" type="date" defaultValue={env.today}/></label></div><button type="submit" class="primary">先算一下</button></form>
    {estimate && <div role="status"><p>{estimate.finish ? `按开发池总余量粗算：约 ${date(estimate.finish)}做完，${estimate.train ? `约 ${estimate.train}` : '超出日历范围'}`
      : '按开发池总余量粗算：在日历范围内排不下'}</p><p>{estimate.advice}</p></div>}{error && <p class="alert error">{error}</p>}</>;
}

function V2Recommit({ env, item }: { env: Env; item: Data }) {
  const calendar = useResource('/calendar', env, true);
  const [withTrain, setWithTrain] = useState(!!item.withTrain);
  return <><h2>改承诺</h2><p><V2Promise item={item}/></p><EditForm env={env} path={`/items/${item.id}/recommit`} preview cancel
    fields={(form) => ({ withTrain, committedTrain: withTrain ? str(form, 'train') : null, reason: str(form, 'reason') })}
    receipt={() => ({ text: '已改承诺。', href: itemLinkV2(item.id), destination: '查看需求' })}>
    <label><input type="checkbox" checked={withTrain} onChange={(event) => setWithTrain(event.currentTarget.checked)}/>随火车发布</label>
    {withTrain && <label>承诺班次<Select name="train" initial={item.committedTrain} required><option value="">选择班次</option>
      {calendar.value?.trains.filter((train: Data) => train.depart && !train.problem).map((train: Data) => <option key={train.train}>{train.train}</option>)}
    </Select></label>}<label>原因<input name="reason"/></label>
  </EditForm></>;
}

function V2Disposition({ env, item, action, label }: { env: Env; item: Data; action: string; label: string }) {
  return <><h2>{label}</h2><p>{item.name}</p><EditForm env={env} path={`/items/${item.id}/${action}`} title={label} cancel
    fields={(form) => ({ reason: str(form, 'reason') })} receipt={() => ({ text: `已${label}。`, href: itemLinkV2(item.id), destination: '查看需求' })}>
    {(action === 'reject' || action === 'cancel') && <label>原因<input name="reason" required/></label>}
  </EditForm></>;
}

const rowKey = (row: Data) => row.id ?? row.key;
const phasePool = (phase: string) => phase === '设计' ? 'SE' : phase === '测试' ? '测试' : '开发';

function V2AssignDrawer({ env, item, accept = false, legacy = false }: { env: Env; item: Data; accept?: boolean; legacy?: boolean }) {
  const [rows, setRows] = useState<Data[]>(() => (item.assignments ?? []).map((row: Data) => ({ ...row, pool: row.poolId })));
  const [removed, setRemoved] = useState<string[]>([]);
  const [dirty, setDirty] = useState<string[]>([]);
  const [index, setIndex] = useState(1);
  const [withTrain, setWithTrain] = useState(item.withTrain ?? true);
  const [chosenTrain, setChosenTrain] = useState<string | undefined>(legacy ? '双月版本' : item.committedTrain);
  const [reason, setReason] = useState('');
  const [preconditions, setConditions] = useState(item.preconditions ?? '');
  const [result, setResult] = useState<Data>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const pools = useResource('/pools', env, true);
  const people = useResource('/people', env, true);
  const calendar = useResource('/calendar', env, true);
  const saved = useResource(env.actor ? '/trials/saved' : undefined, env, true);
  const trial = result?.result ?? result?.trial;
  const placement = (row: Data) => trial?.assignments.find((entry: Data) => (entry.key ?? entry.id) === rowKey(row));
  const incomplete = accept && trial ? rows.filter((row) => row.phase !== '配合测试' && row.side !== '不限'
    && (!row.confirmed || !placement(row))).length : trial?.incomplete ?? 0;
  const trainOptions: Data[] = (calendar.value?.trains ?? []).filter((train: Data) => train.depart && !train.problem);
  const suggestedTrain = accept && withTrain && trial?.feasible && !incomplete && !trial.incomplete
    && trainOptions.some((train) => train.train === trial.train) ? trial.train : '';
  const committedTrain = chosenTrain ?? suggestedTrain;
  const projected = result?.ifAccepted?.trains;
  const changedTrain = projected?.find((row: Data) => row.train === trial?.train) ?? projected?.[0];
  const changingPools: Data[] = changedTrain?.pools.filter((pool: Data) => pool.people[0] !== pool.people[1]) ?? [];
  const assignmentName = (row: Data) => {
    const poolName = pools.value?.pools.find((pool: Data) => pool.id === row.pool)?.name;
    return `${row.phase} · ${poolName ?? (row.pool ? row.poolName : undefined) ?? '待定'}`;
  };
  const invalidateTrial = () => {
    revision.current++;
    setResult(undefined);
  };
  const update = (key: string, fields: Data) => {
    setRows((rows) => rows.map((row) => rowKey(row) === key ? { ...row, ...fields } : row));
    setDirty((keys) => keys.includes(key) ? keys : [...keys, key]);
    invalidateTrial();
  };
  const add = (phase: string) => {
    const key = `new-${index}`;
    setRows((rows) => [...rows, { key, phase, pct: 100, confirmed: false, span: '全程' }]);
    setDirty((keys) => [...keys, key]);
    setIndex(index + 1);
    invalidateTrial();
  };
  const remove = (row: Data) => {
    setRows((values) => values.filter((value) => rowKey(value) !== rowKey(row)));
    if (row.id) setRemoved((values) => [...values, row.id]);
    invalidateTrial();
  };
  function payload(mode: string) {
    const submitted = rows.filter((row) => !row.forecast?.finished && (!row.actualStart || !accept) && (accept || legacy || dirty.includes(rowKey(row))));
    const chosen = mode === 'force' ? submitted.map((row) => ({ ...row, confirmed: true })) : submitted;
    return { itemId: item.id, withTrain, committedTrain, preconditions, reason, remove: removed,
      assignments: chosen.map(({ id, key, phase, pool, people, pct, personDays, side, confirmed, named, owner, predecessors,
        follows, span, manualStart, remaining }: Data) => ({ id, key, phase, pool: pool ?? null, people: people ?? null, pct, personDays: personDays ?? null,
        side, confirmed: mode === 'trial' || mode === 'saved' ? !!pool && !!people && (personDays > 0 || phase === '配合测试' && follows?.length > 0) : confirmed,
        named: named ?? [], owner: owner ?? null, predecessors, follows, span, manualStart: manualStart ?? null, remaining })) };
  }
  async function execute(mode: 'trial' | 'saved' | 'write' | 'force' | 'preview', active = env, form?: FormData) {
    setBusy(true); setError('');
    const requested = revision.current;
    try {
      const body = payload(mode);
      if (mode === 'trial' || mode === 'saved') {
        const response = await send(mode === 'trial' ? '/trials' : '/trials/saved', { ...body, baseVersion: active.version, variants: true });
        if (revision.current === requested) setResult(response);
        if (mode === 'saved') active.refresh('已保存试算');
      } else {
        const core = legacy ? '/items' : `/items/${item.id}/${accept ? 'accept' : 'assignments'}`;
        const path = `${core}${mode === 'force' ? '/force' : mode === 'preview' ? '?preview=true' : ''}`;
        const fields = legacy && form ? { legacy: true, name: str(form, 'name'), type: str(form, 'type'), status: str(form, 'status'),
          totalPersonDays: number(form, 'totalPersonDays'), startDate: str(form, 'startDate') } : {};
        const response = await send(path, { ...body, ...fields, baseVersion: active.version });
        if (mode === 'preview') {
          if (revision.current === requested) setResult(response);
        }
        else active.refresh({ text: legacy ? '已录入老工作。' : accept ? '已接纳。' : mode === 'force' ? '已硬派。' : '已更新分配。',
          href: itemLinkV2(response.item.id), destination: '查看需求' }, response.impact);
      }
    } catch (error) { setError(errorString(error)); }
    finally { setBusy(false); }
  }
  const trialRow = (row: Data) => {
    const planned = placement(row);
    const problem = trial?.problems?.find((entry: Data) => (entry.key ?? entry.id) === rowKey(row));
    const waiting = trial?.waitingPool?.find((entry: Data) => entry.key === rowKey(row));
    if (problem) return <p class="negative">{problem.message}</p>;
    if (planned) return <p>试算 {dateSpan(planned.from, planned.to)}{planned.candidates.length > 0 && ` · 候选人：${planned.candidates.join('、')}`}</p>;
    if (waiting) return <p>待选池：{waiting.name}</p>;
  };
  const selected = item.id && !legacy;
  return <><h2>{legacy ? '录老工作' : accept ? '接纳' : '分配'}{selected && ` · ${item.name}`}</h2>
    {selected && <p><V2Promise item={item}/></p>}
    <form onSubmit={(event) => { event.preventDefault(); const data = record(event.currentTarget); env.runLevel(legacy ? 4 : 3, (active) => void execute('write', active, data)); }}>
      {legacy && <div class="form-grid"><label>名称<input name="name" required/></label><input type="hidden" name="type" value="需求"/>
        <label>状态<select name="status"><option>已接纳</option><option>进行中</option><option>已完成</option><option>已取消</option></select></label>
        <label>总工作量（人天）<input type="number" min="0.01" step="0.01" name="totalPersonDays" required/></label>
        <label>开工日期<input type="date" name="startDate" defaultValue={env.today} required/></label><p>承诺班次 双月版本</p></div>}
      <div class="toolbar">{['设计', '开发', '测试', '配合测试'].map((phase) => <button key={phase} type="button" onClick={() => add(phase)}>加{phase}</button>)}</div>
      {rows.map((row) => {
        const key = rowKey(row);
        const locked = row.forecast?.finished || row.actualStart;
        const options = (pools.value?.pools ?? []).filter((pool: Data) => pool.category === phasePool(row.phase));
        const selectedPool = options.find((pool: Data) => pool.id === row.pool);
        const members = (people.value?.people ?? []).filter((person: Data) => person.poolId === row.pool);
        const linked = rows.filter((line) => rowKey(line) !== key && (row.phase === '配合测试' ? line.phase === '测试' : line.phase !== '配合测试'));
        if (row.actualStart && !row.forecast?.finished && !accept) return <fieldset class="v2-assignment-form" key={key}><legend>{assignmentName(row)} · 已开始</legend>
          <div class="form-grid"><label>人数<input type="number" min="1" value={row.people} onInput={(event) => update(key, { people: event.currentTarget.valueAsNumber })}/></label>
            <label>占用比例（%）<input type="number" min="10" max="100" step="10" value={row.pct} onInput={(event) => update(key, { pct: event.currentTarget.valueAsNumber })}/></label>
            <label>剩余天数<input type="number" min="0" step="1" value={row.remaining ?? ''} onInput={(event) => update(key, { remaining: event.currentTarget.valueAsNumber })}/></label>
            <label>负责人<select value={row.owner ?? ''} onChange={(event) => update(key, { owner: event.currentTarget.value || null })}>
              <option value="">池的组长</option>{(row.named?.length ? members.filter((person: Data) => row.named.includes(person.id)) : members)
                .map((person: Data) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label></div>
          {trialRow(row)}
        </fieldset>;
        return <fieldset class="v2-assignment-form" key={key} disabled={locked}><legend>{assignmentName(row)}{locked && ' · 已开始或完成'}</legend>
          <div class="form-grid"><label>所在池<select value={row.pool ?? ''} onChange={(event) => {
            const pool = options.find((entry: Data) => entry.id === event.currentTarget.value);
            update(key, { pool: pool?.id, side: pool?.side, named: [], owner: null });
          }}><option value="">待定</option>{options.map((pool: Data) => <option key={pool.id} value={pool.id}>{pool.name}</option>)}</select></label>
          {selectedPool?.pending && <p>待选池：{selectedPool.name}</p>}
          <label>人数<input type="number" min="1" value={row.people ?? ''} onInput={(event) => update(key, { people: event.currentTarget.valueAsNumber || null })}/></label>
          <label>占用比例<select value={row.pct} onChange={(event) => update(key, { pct: Number(event.currentTarget.value) })}>
            {Array.from({ length: 10 }, (_, i) => (i + 1) * 10).map((pct) => <option key={pct} value={pct}>{pct}%</option>)}
          </select></label>
          {row.phase !== '配合测试' && <label>人天<input type="number" min="0.01" step="0.01" value={row.personDays ?? ''} onInput={(event) => update(key, { personDays: event.currentTarget.valueAsNumber || null })}/></label>}
          {row.phase !== '配合测试' && <label>截止侧<select value={row.side ?? selectedPool?.side ?? '端侧'} onChange={(event) => update(key, { side: event.currentTarget.value })}>
            <option>端侧</option><option>云侧</option><option>不限</option></select></label>}
          {selectedPool?.source === '按成员' && <label>指定的人<select multiple value={row.named ?? []} onChange={(event) => {
            const named = Array.from(event.currentTarget.selectedOptions, ({ value }) => value);
            update(key, { named, owner: named.length && !named.includes(row.owner) ? named[0] : row.owner });
          }}>
            {members.map((person: Data) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}
          <label>负责人<select value={row.owner ?? ''} onChange={(event) => update(key, { owner: event.currentTarget.value || null })}>
            <option value="">池的组长</option>{(row.named?.length ? members.filter((person: Data) => row.named.includes(person.id)) : members)
              .map((person: Data) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
          {row.phase !== '配合测试' && <label>手工计划开始日<input type="date" value={row.manualStart ?? ''} onInput={(event) => update(key, { manualStart: event.currentTarget.value || null })}/></label>}
          <label>{row.phase === '配合测试' ? '跟的测试' : '前置承接'}<select multiple value={(row.phase === '配合测试' ? row.follows : row.predecessors) ?? []}
            onChange={(event) => update(key, { [row.phase === '配合测试' ? 'follows' : 'predecessors']: Array.from(event.currentTarget.selectedOptions, ({ value }) => value) })}>
            {linked.map((line) => <option key={rowKey(line)} value={rowKey(line)}>{assignmentName(line)}</option>)}</select></label>
          {row.phase === '配合测试' && <label>前几个工作日（空着为全程）<input type="number" min="1" value={row.span === '全程' ? '' : row.span} onInput={(event) => update(key, { span: event.currentTarget.valueAsNumber || '全程' })}/></label>}
          {!legacy && <label><input type="checkbox" checked={row.confirmed} onChange={(event) => update(key, { confirmed: event.currentTarget.checked })}/>确认承接</label>}</div>
          {!locked && <button type="button" onClick={() => remove(row)}>删这行</button>}
          {trialRow(row)}</fieldset>;
      })}
      {accept && <div class="form-grid"><label><input type="checkbox" checked={withTrain} onChange={(event) => { setWithTrain(event.currentTarget.checked); invalidateTrial(); }}/>随火车发布</label>
        {withTrain && <label>承诺班次<select value={committedTrain} onChange={(event) => setChosenTrain(event.currentTarget.value)}>
          <option value="">选择班次</option>{legacy && <option>双月版本</option>}
          {trainOptions.map((train) => <option key={train.train}>{train.train}</option>)}
        </select></label>}{accept && <label>前提条件<input value={preconditions} onInput={(event) => setConditions(event.currentTarget.value)}/></label>}</div>}
      <label>原因<input value={reason} onInput={(event) => setReason(event.currentTarget.value)}/></label>
      <div class="toolbar drawer-footer">{!legacy && <button type="button" disabled={busy} onClick={() => void execute('trial')}>试算</button>}
        {!legacy && <LevelButton env={env} level={1} action={(active) => void execute('saved', active)}>保存试算</LevelButton>}
        {!accept && !legacy && item.decision === '已接纳' && <LevelButton env={env} level={3} action={(active) => void execute('preview', active)}>预览分配</LevelButton>}
        {canLevel(env, legacy ? 4 : 3) && <button class="primary" disabled={busy}>{legacy ? '录入' : accept ? '接纳并承诺' : '确认'}</button>}
        {!accept && !legacy && item.decision === '已接纳' && <LevelButton env={env} level={3} action={(active) => void execute('force', active)}>仍然安排（会超载）</LevelButton>}
      </div>
    </form>
    {error && <p class="alert error" role="alert">{error}</p>}
    {trial && <Panel title="试算结果"><p class={trial.feasible ? '' : 'negative'}>{trial.feasible ? trial.finish ? `${date(trial.finish)}完成${trial.train ? ` · 预计${incomplete ? '至少' : ''} ${trial.train}` : ''}` : trial.waitingPool?.length ? '待选池' : '没填承接'
      : (trial.problems ?? []).map((entry: Data) => entry.message).join('；')}{trial.train > committedTrain && committedTrain && ' · 预计延期'}</p>
      {trial.feasible && incomplete > 0 && <p class="v2-zero">依据不完整：还有 {incomplete} 条承接没分配</p>}
      {trial.latestStart && <p>最晚开工 {date(trial.latestStart)} · 离封版 {trial.margin} 个工作日</p>}
      {accept && !incomplete && changingPools.map((pool) => <p key={pool.pool}>接纳以后 {changedTrain.train} {pool.name ?? pool.pool}还剩 {peopleAmount(pool.people)} 人</p>)}
      {!!result?.variants?.length && <Table headings={['如果', '完成', '预计班次']} rows={result.variants.map((row: Data) => [row.label, date(row.finish), display(row.train)])}/>}
      {trial.reasons?.map((line: string) => <p key={line}>{line}</p>)}</Panel>}
    {accept && result?.ifAccepted ? <details><summary>人天和其他影响</summary><Impact env={env} value={result.ifAccepted}/></details>
      : (result?.ifAccepted || result?.impact) && <Impact env={env} value={result.ifAccepted ?? result.impact}/>}
    {saved.value?.trials.filter((trial: Data) => trial.owner === env.actor?.id && trial.input?.itemId === item.id).map((trial: Data) =>
      <LevelButton key={trial.trialId} env={env} level={1} action={async (active) => {
        try { await send(`/trials/saved/${trial.trialId}`, { baseVersion: active.version, reason: reason || '撤销本次试算' }, 'DELETE'); active.refresh('已撤销试算'); }
        catch (error) { setError(errorString(error)); }
      }}>撤销试算 {trial.trialId}</LevelButton>)}
  </>;
}

function V2AssignmentExecution({ env, row, item, action, label }: { env: Env; row: Data; item: Data; action: string; label: string }) {
  const calendar = useResource(action === 'finish' ? '/calendar' : undefined, env, true);
  const [start, setStart] = useState(row.actualStart ?? env.today ?? '');
  const [finish, setFinish] = useState(action === 'correct' ? row.actualFinish ?? '' : env.today ?? '');
  const calculated = calendar.value && start && finish ? row.people * row.pct * new Workdays(calendar.value.config).between(start, finish).length / 100 : undefined;
  const correction = action === 'correct';
  return <><h2>{label}</h2><p>{item.name ?? row.itemName} · {row.phase}</p><EditForm env={env}
    path={correction ? '/corrections' : `/assignments/${row.id}/${action}`} cancel preview title={label} fields={(form) => {
      if (correction) {
        const fields = Object.fromEntries(['actualStart', 'actualFinish'].flatMap((key) => str(form, key) && str(form, key) !== row[key] ? [[key, str(form, key)]] : []));
        return { target: { type: 'assignment', id: row.id }, fields, date: str(form, 'date'), reason: str(form, 'reason') };
      }
      const data: Data = Object.fromEntries(form);
      for (const field of ['actualPersonDays', 'remaining']) if (data[field] !== undefined) {
        if (data[field] === '') delete data[field]; else data[field] = number(form, field);
      }
      return data;
    }} receipt={() => ({ text: `已${label}。`, href: itemLinkV2(row.itemId), destination: '查看需求' })}>
    {(action === 'start' || action === 'finish' && !row.actualStart || correction && row.actualStart) && <label>实际开始日<input name="actualStart" type="date" value={start}
      onInput={(event) => setStart(event.currentTarget.value)} max={env.today} required/></label>}
    {(action === 'finish' || correction && row.actualFinish) && <label>实际完成日<input name="actualFinish" type="date" value={finish}
      onInput={(event) => setFinish(event.currentTarget.value)} max={env.today} required/></label>}
    {(action === 'finish' || action === 'actual') && <label>实际人天<input name="actualPersonDays" type="number" min="0" step="0.01" required={action === 'actual'}
      placeholder={calculated === undefined ? '' : String(calculated)}/>{calculated !== undefined && <small>按实际日期预填 {humanNumber(calculated)} 人天，可改</small>}</label>}
    {action === 'finish' && row.phase === '测试' && <label>验收报告编号<input name="reportNo" required/></label>}
    {action === 'remaining' && <><label>剩余天数<input name="remaining" type="number" min="0" step="1" defaultValue={row.remaining} required/></label>
      <label>更新日期<input name="remainingAsOf" type="date" defaultValue={env.today} max={env.today} required/></label><label>原因<input name="reason"/></label></>}
    {correction && <><label>更正哪一天的冻结记录<input name="date" type="date" defaultValue={row.actualStart} required/></label><label>更正原因<input name="reason" required/></label></>}
  </EditForm></>;
}

function V2AssignmentActions({ env, row, item }: { env: Env; row: Data; item: Data }) {
  if (!row.confirmed || row.cancelledOn || item.status === '已取消') return null;
  const level = env.actor?.id === row.owner || !env.actor ? 2 : 3;
  function open(active: Env, action: string, label: string) {
    active.drawer(<V2AssignmentExecution env={active} row={row} item={item} action={action} label={label}/>);
  }
  const click = (action: string, label: string) => <LevelButton env={env} level={level} action={(active) => open(active, action, label)}>{label}</LevelButton>;
  const correct = (row.actualStart || row.actualFinish) && <LevelButton env={env} level={5} action={(active) => open(active, 'correct', '更正实际日期')}>更正</LevelButton>;
  if (row.forecast?.finished) return <>{row.phase === '配合测试' && row.actualPersonDays == null && click('actual', '补确认实际人天')}{correct}</>;
  return <div class="toolbar">{!row.actualStart && row.phase !== '配合测试' && click('start', '开始')}
    {click('finish', '完成')}{row.actualStart && row.phase !== '配合测试' && click('remaining', '改剩余天数')}{correct}</div>;
}

function V2ItemActions({ env, item }: { env: Env; item: Data }) {
  if (env.asOf) return null;
  const isOwn = env.actor?.name === item.proposer || env.actor?.id === item.proposer || !env.actor;
  const readOnly = ['已完成', '已取消', '已发布', '待发布'].includes(item.status);
  const action = (type: string, text: string, level = 3) => <LevelButton env={env} level={level}
    action={(active) => active.drawer(<V2Disposition env={active} item={item} action={type} label={text}/>)}>{text}</LevelButton>;
  return <div class="toolbar">{!readOnly && <LevelButton env={env} level={isOwn ? 1 : 4} action={(active) => active.drawer(<V2CardForm env={active} item={item}/>)}>改需求卡</LevelButton>}
    {item.decision === '待接纳' && <><button type="button" onClick={() => env.drawer(<V2AssignDrawer env={env} item={item} accept/>)}>接纳</button>
      {action('reject', '退回')}{action('track', '仅跟踪')}</>}
    {item.decision === '退回' && action('resubmit', '重新提', isOwn ? 1 : 4)}
    {item.status === '跟踪中' && action('close', '关闭跟踪')}
    {!readOnly && ['待接纳', '已接纳'].includes(item.decision) && <button type="button" onClick={() => env.drawer(<V2AssignDrawer env={env} item={item}/>)}>分配</button>}
    {!readOnly && item.decision === '已接纳' && item.committedTrain !== '双月版本' && item.assignments.some((row: Data) => row.confirmed && !row.actualStart && !row.forecast?.finished)
      && <button type="button" onClick={() => env.drawer(<V2AssignDrawer env={env} item={item} accept/>)}>重新接纳</button>}
    {item.decision === '已接纳' && !readOnly && <LevelButton env={env} level={3} action={(active) => active.drawer(<V2Recommit env={active} item={item}/>)}>改承诺</LevelButton>}
    {!readOnly && action('cancel', '取消需求')}</div>;
}

function V2Board({ env, initial }: { env: Env; initial: string }) {
  const [types, setTypes] = useState('需求');
  const [pool, setPool] = useState('');
  const [owner, setOwner] = useState('');
  const [train, setTrain] = useState(new URLSearchParams(initial).get('train') ?? '');
  const [marked, setMarked] = useState('');
  const [ended, setEnded] = useState(false);
  const data = useResource(`/board?${new URLSearchParams({ types, pool, owner, train, marked })}`, env);
  const pools = useResource('/pools', env);
  const people = useResource('/people', env);
  function card(item: Data) {
    const assignments: Data[] = item.assignments;
    const intents = assignments.filter((row) => !row.confirmed);
    const following = new Map(intents.filter((row) => row.phase === '配合测试').map((row) => [
      row.id, assignments.find((test) => test.phase === '测试' && row.follows?.includes(test.id))?.id,
    ]));
    const intent = (row: Data) => <span class="v2-intent" key={row.id}>
      {row.phase === '配合测试' && '配合测试 · '}{row.poolName ?? '池未定'} · 意向
    </span>;
    return <article class="v2-card" key={item.id}><a href={itemLinkV2(item.id)}><strong>{item.name}</strong></a>
      <p>{[item.status, ...(item.marks ?? [])].join(' · ')}</p>
      <div class="v2-marks">{assignments.map((row) => {
        if (following.get(row.id)) return null;
        const children = row.phase === '测试' ? intents.filter((child) => following.get(child.id) === row.id) : [];
        if (row.confirmed && !children.length) return null;
        return <div key={row.id}>{row.confirmed ? <small>测试 · {row.poolName ?? '池未定'}</small> : intent(row)}
          {!!children.length && <div class="v2-following">{children.map(intent)}</div>}</div>;
      })}</div>
      {item.overloaded && <small class="negative">超载</small>}
      {item.assignments.some((row: Data) => row.forecast?.overdue) && <small class="negative"> 超期</small>}
      {item.assignments.some((row: Data) => row.forecast?.late) && <small class="v2-zero"> 晚开工</small>}
      {!!item.assigned?.[1] && <small>已分配 {item.assigned.join('/')} 组</small>}<p><V2Promise item={item}/></p>
      {!env.asOf && item.decision === '已接纳' && !['已完成', '已取消', '已发布', '待发布'].includes(item.status)
        && <button type="button" onClick={() => env.drawer(<V2AssignDrawer env={env} item={item}/>)}>分配</button>}
      {!env.asOf && item.decision === '待接纳' && <button type="button" onClick={() => env.drawer(<V2AssignDrawer env={env} item={item} accept/>)}>接纳</button>}</article>;
  }
  return <><h1>需求看板</h1><div class="toolbar"><LevelButton env={env} level={1} primary action={(active) => active.drawer(<V2CardForm env={active}/>)}>提需求</LevelButton>
    <button type="button" onClick={() => env.drawer(<V2Estimate env={env}/>)}>先算一下</button>
    {canLevel(env, 4) && <details><summary>更多</summary><LevelButton env={env} level={4} action={(active) => active.drawer(<V2AssignDrawer env={active} item={{}} legacy/>)}>录老工作</LevelButton></details>}
    <label>类型<select value={types} onChange={(event) => setTypes(event.currentTarget.value)}>
      <option>需求</option><option>专项</option><option>穿刺</option><option value="需求,专项,穿刺">全部</option></select></label>
    <label>所在池<select value={pool} onChange={(event) => setPool(event.currentTarget.value)}><option value="">全部</option>
      {pools.value?.pools.map((row: Data) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
    <label>负责人<select value={owner} onChange={(event) => setOwner(event.currentTarget.value)}><option value="">全部</option>
      {people.value?.people.map((row: Data) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
    <label>班次<input value={train} onInput={(event) => setTrain(event.currentTarget.value)}/></label>
    <label>标记<select value={marked} onChange={(event) => setMarked(event.currentTarget.value)}><option value="">全部</option><option>预计延期</option><option>超期</option><option>待分配</option></select></label>
    <label><input type="checkbox" checked={ended} onChange={(event) => setEnded(event.currentTarget.checked)}/>看已结束的</label></div>
    {!data.value ? <Loading error={data.error}/> : <>
      <div class="v2-board">{data.value.columns.map((col: Data) => <section key={col.name} class="v2-column"><h2>{col.name}</h2>{col.items.map(card)}</section>)}</div>
      {!!data.value.tracking.length && <Panel title="跟踪中"><div class="v2-cards">{data.value.tracking.map(card)}</div></Panel>}
      {ended && <Panel title="已结束"><div class="v2-cards">{data.value.ended.map(card)}</div></Panel>}
    </>}</>;
}

function V2ItemReview({ env, id }: { env: Env; id: string }) {
  const review = useResource(`/items/${id}/review`, env);
  if (!review.value) return <Loading error={review.error}/>;
  const value = review.value.review;
  return <><h2>{value.name} · 交付复盘</h2><Table headings={['口径', '结果']} rows={[
    ['产品期望', date(value.expectedRelease)], ['首次承诺', `${display(value.firstCommit?.train)}${value.fromImport ? '（从导入起算）' : ''}`],
    ['当前承诺', display(value.committedTrain)], ['预计班次', display(value.expectedTrain)],
    ['实际上车和发布', `${display(value.boardedTrain)} · ${date(value.releasedOn)}`],
  ]}/><h3>改承诺记录</h3><Table headings={['班次', '时间', '经手人', '原因']} rows={value.commitmentHistory.map((row: Data) =>
    [display(row.train), time(row.at), row.by, display(row.reason)])}/>
    <h3>承接</h3><Table headings={['阶段', '首次计划', '实际日期', '计划人天', '实际人天', '开工偏差（工作日）']} rows={value.assignments.map((row: Data) =>
      [row.phase, range(row.planned?.from, row.planned?.to), range(row.actualStart, row.actualFinish), humanNumber(row.planPersonDays),
        row.actualPending ? <span class="v2-zero">待确认</span> : humanNumber(row.actualPersonDays), display(row.startVariance)])}/>
    <p>实际 {humanNumber(value.actualPersonDays)} 人天 · 实际人天待确认 {value.actualPending} 条</p>
    <p>提出到发布 {display(value.cycle.proposedToRelease)} 个工作日 · 接纳到发布 {display(value.cycle.acceptedToRelease)} 个工作日</p>
    <p>等分配 {display(value.waits.allocation)} · 等开发 {display(value.waits.development)} · 等测试 {display(value.waits.test)} · 等版本 {display(value.waits.release)}（工作日）</p>
    {!!value.force.length && <><h3>硬派</h3><Table headings={['时间', '经手人', '原因']} rows={value.force.map((row: Data) => [time(row.at), row.byName, row.reason])}/></>}
  </>;
}

function V2Item({ env, id, openTrial }: { env: Env; id: string; openTrial?: boolean }) {
  const data = useResource(`/items/${encodeURIComponent(id)}`, env);
  const [opened, setOpened] = useState(false);
  const item = data.value?.item;
  useEffect(() => {
    if (openTrial && item && !opened && !env.asOf) { env.drawer(<V2AssignDrawer env={env} item={item}/>); setOpened(true); }
  }, [item, openTrial, opened]);
  if (!item) return <Loading error={data.error}/>;
  return <><a href="#items">返回需求看板</a><h1>{item.name}</h1><p>{[item.id, item.status, ...item.marks].join(' · ')}</p><p><V2Promise item={item}/></p>
    <p>提出人 {item.proposer} · 总工作量 {humanNumber(item.totalPersonDays)} 人天{item.firstCommit && ` · 首次承诺 ${item.firstCommit.train}${item.fromImport ? '（从导入起算）' : ''}`}</p>
    {item.dependency && <p>依赖 {item.dependency} {date(item.dependencyReady)}</p>}{item.preconditions && <p>承诺的前提 {item.preconditions}</p>}
    <V2ItemActions env={env} item={item}/><button type="button" onClick={() => env.drawer(<V2ItemReview env={env} id={id}/>)}>复盘</button>
    <Panel title="承接"><Table headings={['阶段', '所在池', '负责人', '安排', '首次计划', '当前预计', '实际', '操作']}
      rows={item.assignments.map((row: Data) => [row.phase, row.poolName ?? '待定', row.ownerName ?? '—',
        row.confirmed ? `${row.people} 人 × ${row.pct}%${row.forced ? ' · 硬派' : ''}` : <span class="v2-intent">意向</span>,
        range(row.planned?.from, row.planned?.to), <>{range(row.forecast?.from, row.forecast?.to)}{row.forecast?.late && <span class="v2-zero"> · 晚开工</span>}
          {row.forecast?.overdue && <span class="negative" title="尚未完成，后续投入待重估"> · 超期</span>}
          {row.forecast?.pendingPredecessors?.length > 0 && <small>前置还是意向，日期没算它</small>}</>,
        <>{range(row.actualStart, row.actualFinish ?? row.forecast?.finishedOn)}{row.actualPersonDays == null ? '' : ` · ${humanNumber(row.actualPersonDays)} 人天`}
          {row.reportNo && ` · ${row.reportNo}`}</>, <V2AssignmentActions env={env} row={row} item={item}/>])}/></Panel>
    <Panel title="历史"><Table headings={['日期', '经手人', '记录', '原因']} rows={data.value?.history.slice().reverse().map((entry: Data) =>
      [time(entry.at), entry.byName, entry.kind === 'item.recommit' ? `改承诺 ${entry.payload.committedTrain?.join(' → ') ?? ''}`
        : ({ 'item.create': '提出或导入', 'item.accept': '接纳', 'assign.save': '分配', 'assign.force': '硬派', 'assign.start': '开始',
          'assign.finish': '完成', 'assign.remaining': '更新剩余天数' } as Data)[entry.kind] ?? entry.kind,
        display(entry.reason)]) ?? []}/></Panel></>;
}

function V2Mine({ env }: { env: Env }) {
  const data = useResource(env.actor ? '/me/assignments' : undefined, env);
  if (!env.actor) return <Panel title="我的承接"><button type="button" onClick={env.choose}>选身份</button></Panel>;
  return <Panel title="我的承接">{!data.value ? <Loading error={data.error}/> : <Table headings={['需求', '承接', '人数 × 比例', '计划起止', '实际起止', '标记', '操作']}
    rows={data.value.assignments.map((row: Data) => [<a href={itemLinkV2(row.itemId)}>{row.itemName}</a>, `${row.phase} · ${row.poolName ?? '待定'}`,
      row.people != null ? `${row.people} × ${row.pct}%` : '', range(row.forecast?.from, row.forecast?.to),
      row.actualStart ? row.actualFinish ? dateSpan(row.actualStart, row.actualFinish) : `${date(row.actualStart)}开始` : '',
      row.forecast?.finished ? row.phase === '配合测试' && row.actualPersonDays == null ? <span class="v2-zero">实际人天待确认</span> : '已完成'
        : row.forecast?.overdue ? <span class="negative">超期</span> : row.forecast?.late ? <span class="v2-zero">晚开工</span> : row.actualStart ? '进行中' : '未开始',
      <V2AssignmentActions env={env} row={row} item={{ name: row.itemName }}/>])}/>}</Panel>;
}

function V2PoolEditor({ env, pool }: { env: Env; pool?: Data }) {
  const people = useResource('/people', env, true);
  const [source, setSource] = useState(pool?.source ?? '按成员');
  return <><h2>{pool ? '改池' : '建池'}</h2><EditForm env={env} path={pool ? `/pools/${pool.id}` : '/pools'} method={pool ? 'PATCH' : 'POST'} preview cancel
    fields={(form) => ({ name: str(form, 'name'), category: str(form, 'category'), side: str(form, 'side'), source,
      leader: str(form, 'leader') || null, reason: str(form, 'reason'), tiers: source === '按人数' ? str(form, 'tiers').split(/[,，]/).map((entry) => {
        const [people, pct] = entry.split(/[×x*]/).map((part) => Number(part.trim().replace('%', '')));
        return { people, pct };
      }) : undefined })} previewDetails={(result) => <p>每天产能 {peopleAmount(result.capacityChange)} 人</p>}
    receipt={() => ({ text: '已保存人力池。', href: '#settings/pools', destination: '查看池管理' })}>
    <label>名称<input name="name" defaultValue={pool?.name} required/></label>
    <label>类别<Select name="category" initial={pool?.category ?? '开发'}><option>SE</option><option>开发</option><option>测试</option></Select></label>
    <label>端侧或云侧<Select name="side" initial={pool?.side ?? '端侧'}><option>端侧</option><option>云侧</option></Select></label>
    <label>组长<Select name="leader" initial={pool?.leader ?? ''}><option value="">未设</option>
      {people.value?.people.map((person: Data) => <option key={person.id} value={person.id}>{person.name}</option>)}</Select></label>
    <label>产能来源<select value={source} onChange={(event) => setSource(event.currentTarget.value)}><option>按成员</option><option>按人数</option></select></label>
    {source === '按人数' && <label>人数档（如 2×50%，1×100%）<input name="tiers" required
      defaultValue={pool?.tiers?.map((tier: Data) => `${tier.people}×${tier.pct}%`).join('，')}/></label>}
    <label>原因<input name="reason"/></label></EditForm></>;
}

function V2PoolSettings({ env }: { env: Env }) {
  const info = useResource('/pools', env);
  if (!info.value) return <Loading error={info.error}/>;
  return <Panel title="池管理"><LevelButton env={env} level={3} primary action={(active) => active.drawer(<V2PoolEditor env={active}/>)}>建池</LevelButton>
    <Table headings={['人力池', '类别', '端侧或云侧', '组长', '产能来源', '每天产能', '在池人数', '操作']}
      rows={info.value.pools.map((pool: Data) => [<a href={`#people/roster?pool=${pool.id}`}>{pool.name}</a>, pool.category, pool.side,
        pool.leaderName ?? '—', pool.pending ? '待确认 · 产能 0' : pool.source,
        pool.source === '按人数' ? `${pool.tiers.map((tier: Data) => `${tier.people} 人 × ${tier.pct}%`).join('、')}，合计 ${humanNumber(pool.capacity)} 人`
          : `${pool.memberCount} 人，合计 ${humanNumber(pool.capacity)} 人`, pool.memberCount,
        <div class="toolbar">{pool.pending && <button type="button" onClick={() => env.drawer(<><h2>待认领承接</h2>{pool.unclaimed.map((row: Data) =>
          <p key={row.id}><a href={itemLinkV2(row.itemId)}>{row.id}</a> · {row.people} 人</p>)}</>)}>{pool.unclaimedCount} 条待认领</button>}
          {!pool.pending && <LevelButton env={env} level={3} action={(active) => active.drawer(<V2PoolEditor env={active} pool={pool}/>)}>改池</LevelButton>}</div>])}/></Panel>;
}

function V2RosterEditor({ env, target, row, pools, people }: { env: Env; target: 'people' | 'leaves' | 'parallel'; row?: Data; pools: Data[]; people: Data[] }) {
  const [personMode, setPersonMode] = useState(!!row?.personId);
  const [deleting, setDeleting] = useState(false);
  const title = target === 'people' ? '人员' : target === 'leaves' ? '请假和借调' : '并行任务';
  const path = `/pool/${target}${row ? `/${encodeURIComponent(row.id)}` : ''}`;
  const editRoles = env.actor?.level === 5;
  const field = (form: FormData) => {
    const reason = str(form, 'reason');
    if (deleting) return { reason };
    if (target === 'people') return { name: str(form, 'name'), empNo: str(form, 'empNo'), poolId: str(form, 'poolId') || null,
      pct: number(form, 'pct'), joinDate: str(form, 'joinDate') || null, leaveDate: str(form, 'leaveDate') || null,
      ...(editRoles && str(form, 'roles') ? { roles: str(form, 'roles').split('、').map((role) => role.trim()).filter(Boolean) } : {}), reason };
    const base = { from: str(form, 'from'), to: str(form, 'to'), note: str(form, 'note'), reason };
    if (target === 'leaves') return { ...base, person: str(form, 'person') };
    return { ...base, type: str(form, 'type'), name: str(form, 'name'), ...(personMode
      ? { personId: str(form, 'personId'), poolId: null, pct: number(form, 'pct') }
      : { poolId: str(form, 'poolId'), personId: null, personDays: number(form, 'personDays') }) };
  };
  return <><h2>{deleting ? '删除' : row ? '修改' : '新增'}{title}</h2>
    {row && target !== 'people' && row.from > (env.today ?? '') && !deleting && <button type="button" onClick={() => setDeleting(true)}>删除</button>}
    <EditForm env={env} path={path} method={deleting ? 'DELETE' : row ? 'PATCH' : 'POST'} preview cancel fields={field}
      receipt={() => ({ text: `已${deleting ? '删除' : '保存'}${title}。`, href: '#people/roster', destination: '查看名单和请假' })}>
      {!deleting && (target === 'people' ? <>
        <label>姓名<input name="name" defaultValue={row?.name} required/></label><label>工号<input name="empNo" defaultValue={row?.empNo}/></label>
        <label>所在池<Select name="poolId" initial={row?.poolId ?? ''}><option value="">不占池</option>{pools.filter((pool) => !pool.pending).map((pool) => <option key={pool.id} value={pool.id}>{pool.name}</option>)}</Select></label>
        <label>可投入比例（%）<input type="number" name="pct" min="10" max="100" step="10" defaultValue={row?.pct ?? 100} required/></label>
        <label>入池日<input name="joinDate" type="date" defaultValue={row?.joinDate}/></label><label>离池日<input name="leaveDate" type="date" defaultValue={row?.leaveDate}/></label>
        {editRoles && <label>工具角色（多项用、隔开）<input name="roles" defaultValue={row?.roles.join('、')}/></label>}
      </> : <>
        {target === 'leaves' ? <label>人员<Select name="person" initial={row?.person} required><option value="">选择人员</option>
          {people.filter((person) => person.poolId).map((person) => <option key={person.id}>{person.name}</option>)}</Select></label> : <>
          <label>类型<Select name="type" initial={row?.type ?? '问题处理'}>{['问题处理', '公共事务', '专项', '穿刺', '缓冲'].filter((type) => type !== '缓冲' || env.actor?.level >= 4).map((type) => <option key={type}>{type}</option>)}</Select></label>
          <label>名称<input name="name" defaultValue={row?.name}/></label><label>挂到<select value={personMode ? 'person' : 'pool'} onChange={(event) => setPersonMode(event.currentTarget.value === 'person')}><option value="pool">池</option><option value="person">人</option></select></label>
          {personMode ? <><label>人员<Select name="personId" initial={row?.personId} required><option value="">选择人员</option>{people.filter((person) => person.poolId).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</Select></label>
            <label>比例（%）<input name="pct" type="number" min="10" max="100" step="10" defaultValue={row?.pct ?? 100}/></label></>
            : <><label>池<Select name="poolId" initial={row?.poolId} required><option value="">选择池</option>{pools.map((pool) => <option key={pool.id} value={pool.id}>{pool.name}</option>)}</Select></label>
              <label>总人天<input name="personDays" type="number" min="0.01" step="0.01" defaultValue={row?.personDays} required/></label></>}
        </>}
        <label>开始<input name="from" type="date" defaultValue={row?.from ?? env.today} required/></label><label>结束<input name="to" type="date" defaultValue={row?.to ?? env.today} required/></label>
        <label>说明<input name="note" defaultValue={row?.note}/></label>
      </>)}<label>原因<input name="reason" required={deleting}/></label>
    </EditForm></>;
}

function V2Roster({ env, initialPool }: { env: Env; initialPool?: string | null }) {
  const [month, setMonth] = useState(env.today?.slice(0, 7) ?? '');
  const data = useResource(`/pool${month ? `?month=${month}` : ''}`, env);
  const pools = useResource('/pools', env);
  const start = month === env.today?.slice(0, 7) ? env.today : `${month}-01`;
  const after = month.endsWith('-12') ? `${Number(month.slice(0, 4)) + 1}-01-01`
    : `${month.slice(0, 4)}-${String(Number(month.slice(5, 7)) + 1).padStart(2, '0')}-01`;
  const days = useResource(month ? `/capacity?from=${start}&to=${previousCivilDay(after)}` : undefined, env);
  if (!data.value || !pools.value) return <Loading error={data.error || pools.error}/>;
  const allPools: Data[] = pools.value.pools;
  const people: Data[] = data.value.people;
  const poolName = (id: string) => allPools.find((pool) => pool.id === id)?.name ?? '';
  const open = (active: Env, target: 'people' | 'leaves' | 'parallel', row?: Data) => active.drawer(
    <V2RosterEditor env={active} target={target} row={row} pools={allPools} people={people}/>);
  const rowLink = (text: string, target: 'people' | 'leaves' | 'parallel', row: Data, level = 3) => canLevel(env, level)
    ? <button class="link" type="button" onClick={() => env.runLevel(level, (active) => open(active, target, row))}>{text}</button> : text;
  const totals = (poolId: string) => (days.value?.days ?? []).reduce((sum: number[], day: Data) => {
    const row = day.pools[poolId];
    return row ? [sum[0] + Math.round(row.capacity * 100), sum[1] + Math.round(row.occupied * 100)] : sum;
  }, [0, 0]);
  return <><Panel title="名单"><LevelButton env={env} level={3} action={(active) => open(active, 'people')}>加人</LevelButton>
    <Table headings={['姓名', '工号', '所在池', '可投入比例', '入池日', '离池日', '工具角色']}
      rows={people.filter((person) => !initialPool || person.poolId === initialPool).map((row) => [rowLink(row.name, 'people', row),
        display(row.empNo), poolName(row.poolId), `${row.pct ?? 100}%`, date(row.joinDate), date(row.leaveDate), row.roles.join('、')])}/></Panel>
    <Panel title="请假和借调"><LevelButton env={env} level={3} action={(active) => open(active, 'leaves')}>加请假借调</LevelButton>
      <Table headings={['人员', '起止', '说明', '标记']} rows={data.value.leaves.map((row: Data) => [rowLink(row.person, 'leaves', row), range(row.from, row.to),
        display(row.note), row.overloaded ? '超载' : ''])}/></Panel>
    <Panel title="并行任务"><LevelButton env={env} level={3} action={(active) => open(active, 'parallel')}>加并行任务</LevelButton>
      <Table headings={['任务', '人或池', '起止', '占用']} rows={data.value.parallel.map((row: Data) => [rowLink(row.name ?? row.type, 'parallel', row, row.type === '缓冲' ? 4 : 3),
        row.personId ? people.find(({ id }) => id === row.personId)?.name : poolName(row.poolId), range(row.from, row.to),
        row.personId ? `${row.pct}%` : `${humanNumber(row.personDays)} 人天 · ${row.workdays} 个工作日`])}/></Panel>
    <Panel title="月度数字"><label>月份<input type="month" value={month} onInput={(event) => setMonth(event.currentTarget.value)}/></label>
      <Table headings={['池', '工作日', '总量（人天）', '已占（人天）', '余量（人天）']} rows={allPools.map((pool) => {
        const [total, occupied] = totals(pool.id);
        return [pool.name, days.value?.days.length ?? 0, humanNumber(total / 100), humanNumber(occupied / 100), humanNumber((total - occupied) / 100)];
      })}/></Panel></>;
}

const amountColor = (n?: number) => n == null ? '' : n < 0 ? 'negative' : n === 0 ? 'v2-zero' : '';

function V2Bottlenecks({ rows = [], workdays = [] }: { rows?: Parameters<typeof mergePoolShortages>[0]; workdays?: string[] }) {
  const spans = mergePoolShortages(rows, workdays);
  return spans.length ? <p class="negative">{spans.map(({ name, from, to, shortage }) =>
    `${name} ${dateSpan(from, to)}超载 ${humanNumber(shortage)} 人`).join('；')}</p> : null;
}

function V2PoolGrid({ env, pool, days, people }: { env: Env; pool: Data; days: Data[]; people: Data[] }) {
  const pinned = people.filter((person) => days.some((day) => day.persons?.[person.id]?.poolId === pool.id
    || day.persons?.[person.id]?.occ.some((source: Data) => source.poolId === pool.id)));
  const unassigned = new Map<string, string>();
  for (const day of days) for (const source of day.sources?.[pool.id] ?? []) {
    if ((source.unassigned ?? source.amount) > 0) unassigned.set(source.id, source.name);
  }
  const openSource = (day: Data) => env.drawer(<><h2>{pool.name} · {date(day.date)}</h2>
    <p>还剩 {humanNumber(day.pools[pool.id]?.remaining)} 人</p><Table headings={['占用来源', '占用（人）']} rows={(day.sources?.[pool.id] ?? []).map((row: Data) => [
      row.itemId ? <a href={itemLinkV2(row.itemId)} onClick={() => env.drawer(null)}>{row.name}</a> : row.name, humanNumber(row.amount / 100)])}/></>);
  const cell = (day: Data, value: ComponentChildren) => value ? <button type="button" class="link" onClick={() => openSource(day)}>{value}</button> : null;
  return <div class="v2-grid"><Table headings={['人员或占用来源', ...days.map((day) => day.date.slice(5))]} rows={[
    ...(pool.source === '按成员' ? pinned.map((person) => [<span>{person.name} · {person.pct ?? 100}%</span>, ...days.map((day) => {
      const line = day.persons?.[person.id];
      const parts = line?.occ.filter((source: Data) => source.poolId === pool.id) ?? [];
      return cell(day, parts.length || line?.unavailable ? <span class={parts.reduce((sum: number, row: Data) => sum + row.pct, 0) > (line?.poolId === pool.id ? line.cap : 0) ? 'negative' : ''}>
        {parts.map((source: Data) => <span key={source.src} class="v2-cell-line" title={day.sources?.[pool.id]?.find((entry: Data) => entry.id === source.src)?.name ?? source.src}>{source.pct}%</span>)}
        {line?.unavailable && <span class="v2-cell-line">不在</span>}</span> : null);
    })]) : []),
    ...[...unassigned].map(([id, name]) => [name, ...days.map((day) => {
      const source = day.sources?.[pool.id]?.find((row: Data) => row.id === id);
      const amount = source?.unassigned ?? source?.amount;
      return cell(day, amount ? humanNumber(amount / 100) : null);
    })]),
    ['每天还剩（人）', ...days.map((day) => cell(day, <span class={amountColor(day.pools[pool.id]?.remaining)}>{humanNumber(day.pools[pool.id]?.remaining)}</span>))],
  ]}/></div>;
}

function V2Capacity({ env, trainId }: { env: Env; trainId?: string }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [pool, setPool] = useState('');
  const [category, setCategory] = useState('');
  const [windowMode, setWindowMode] = useState('');
  const [person, setPerson] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const today = env.today ?? '';
  const monthEnd = today && previousCivilDay(today.slice(5, 7) === '12' ? `${Number(today.slice(0, 4)) + 1}-01-01`
    : `${today.slice(0, 4)}-${String(Number(today.slice(5, 7)) + 1).padStart(2, '0')}-01`);
  const data = useResource(`/capacity?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}),
    ...(windowMode === 'month' && today ? { from: today, to: monthEnd } : {}), ...(windowMode === 'history' ? { window: 'history' } : {}),
    ...(trainId || windowMode.startsWith('train:') ? { train: trainId ?? windowMode.slice(6) } : {}),
    level: person || trainId ? 'person' : pool ? 'pool' : 'team', overlay: String(overlay) })}`, env, true);
  const load = useResource(data.value ? `/capacity/load?from=${data.value.from}&to=${data.value.to}` : undefined, env);
  const base = useResource(overlay ? `/overview?overlay=true` : undefined, env);
  const value = data.value;
  if (!value) return <Loading error={data.error}/>;
  const describePool = (id: string) => value.pools.find((row: Data) => row.id === id)?.name ?? id;
  const name = (id: string) => value.people.find((row: Data) => row.id === id)?.name ?? id;
  const headline = value.windows.find((row: Data) => row.train === trainId) ?? value.windows[0];
  const original = base.value?.trains.find((row: Data) => row.train === headline?.train)?.capacity;
  const selectedPools = value.pools.filter((entry: Data) => (pool ? entry.id === pool : !category || entry.category === category));
  const total = value.days.reduce((sum: number, row: Data) => sum + Math.round(row.remaining * 100), 0) / 100;
  const prev = trainId && value.trains.findLast((row: Data) => row.train < trainId);
  const excluded = prev?.fullTestDays.filter((day: string) => value.days.some((row: Data) => row.date === day)) ?? [];
  return <><div class="toolbar"><label>从<input type="date" value={from || value.from} onInput={(event) => setFrom(event.currentTarget.value)}/></label>
    <label>到<input type="date" value={to || value.to} onInput={(event) => setTo(event.currentTarget.value)}/></label>
    {!trainId && <label>窗口<select value={windowMode} onChange={(event) => { setFrom(''); setTo(''); setWindowMode(event.currentTarget.value); }}>
      <option value="">当前班</option><option value="month">本月</option><option value="history">最近 60 个工作日</option>
      {value.windows.map((row: Data) => <option key={row.train} value={`train:${row.train}`}>{row.train}</option>)}</select></label>}
    <label>人力池<select value={pool} onChange={(event) => { setPool(event.currentTarget.value); setPerson(false); }}><option value="">全团队</option>
      {value.pools.map((entry: Data) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
    {pool && value.pools.some((row: Data) => row.id === pool && row.source === '按成员') &&
      <label><input type="checkbox" checked={person} onChange={(event) => setPerson(event.currentTarget.checked)}/>看人员</label>}
    {!env.asOf && <label><input type="checkbox" checked={overlay} onChange={(event) => setOverlay(event.currentTarget.checked)}/>显示试算</label>}</div>
    <p>{overlay ? '算上试算，' : ''}全团队 {range(value.from, value.to)}还余 {humanNumber(total)} 人天</p>
    <V2Bottlenecks rows={value.overloads} workdays={value.days.map((day: Data) => day.date)}/>
    {!trainId && !pool && <Panel title="全团队"><Table headings={['类别', '产能', '已占', '剩余（人天）', '每天至少还剩（人）']} rows={['SE', '开发', '测试'].map((name) => {
      const row = value.categories[name]; return [<button type="button" class="link" onClick={() => setCategory(category === name ? '' : name)}>{name}</button>,
        humanNumber(row.capacity), humanNumber(row.occupied), humanNumber(row.remaining), humanNumber(row.minimum)];
    })}/></Panel>}
    {headline && <Panel title={`${headline.train} 班次余量`}><p>还剩 {['SE', '开发', '测试'].map((category) => `${category} ${humanNumber(headline.categories[category]?.people)} 人`).join(' · ')}</p>
      <Table headings={['池', '产能来源', '余量（人天）', '还剩几人', '全程能接的人']} rows={selectedPools.map((entry: Data) => [<button type="button" class="link" onClick={() => { setPool(entry.id); setPerson(entry.source === '按成员'); }}>{entry.name}</button>,
        entry.pending ? '待确认' : entry.source === '按人数' ? `按人数 ${entry.tiers?.map((tier: Data) => `${tier.people} 人 × ${tier.pct}%`).join('、')}` : '按成员',
        humanNumber(headline.pools[entry.id]?.remaining), <span class={amountColor(headline.pools[entry.id]?.people)}>{overlay && original?.pools.find((row: Data) => row.id === entry.id)
          ? `${humanNumber(original.pools.find((row: Data) => row.id === entry.id).people)} → ` : ''}{humanNumber(headline.pools[entry.id]?.people)}</span>,
        headline.pools[entry.id]?.alwaysFree?.join('、') || '—'])}/></Panel>}
    {trainId ? selectedPools.map((entry: Data) => {
      const summary = value.poolTotals[entry.id];
      return <Panel key={entry.id} title={entry.name}><p class={amountColor(headline?.pools[entry.id]?.people)}>还剩 {humanNumber(headline?.pools[entry.id]?.people)} 人{overlay && ' · 含试算'}</p>
        <meter min={0} max={Math.max(1, summary.capacity)} value={Math.min(summary.occupied, summary.capacity)} title={`已占 ${humanNumber(summary.occupied)} / 共 ${humanNumber(summary.capacity)} · 剩 ${humanNumber(summary.remaining)} 人天`} aria-label={`${entry.name}容量`}/>
        <V2PoolGrid env={env} pool={entry} days={value.days} people={value.people}/>
        {entry.category === '测试' && excluded.length > 0 && <p>{range(excluded[0], excluded.at(-1))}是 {prev.train} 的全量测试，还剩几人不算这 {excluded.length} 天。</p>}
      </Panel>;
    }) :
    <Panel title={person ? `${describePool(pool)}人员` : pool ? describePool(pool) : '全团队每日人力'}>
      {person && selectedPools[0] ? <V2PoolGrid env={env} pool={selectedPools[0]} days={value.days} people={value.people}/>
        : <Table headings={['日期', '产能', '已占', '剩余']} rows={value.days.map((day: Data) => { const line = pool ? day.pools[pool] : day; return [date(day.date),
          humanNumber(line?.capacity), humanNumber(line?.occupied), <span class={(line?.remaining ?? 0) < 0 ? 'negative' : ''}>{humanNumber(line?.remaining)}
            {!!line?.overdue && ` · 含 ${line.overdue} 条超期未完成，余量可能偏多`}</span>]; })}/>}
    </Panel>}
    <Panel title="超载和负载"><Table headings={['日期', '池和人员', '超载（人）', '成因']} rows={value.overloads.filter((row: Data) => !pool || row.pool === pool).map((row: Data) =>
      [date(row.date), `${describePool(row.pool)}${row.person ? ` · ${name(row.person)}` : ''}`, humanNumber(row.shortage),
        [row.cause, ...row.reasons, ...row.forcedBy].join(' · ')])}/>
      {load.value && <Table headings={['池或人员', '负载率', '未来 10 个工作日']} rows={(person ? load.value.people.filter((row: Data) => row.pool === pool)
        : load.value.pools).map((row: Data) => [row.name,
        row.load === null ? '—' : `${humanNumber(row.load * 100)}%`, row.soon ? '会超载' : '无超载'])}/>}
      {load.value?.longTerm && <><h3>长期超载</h3><p>最近 {load.value.longTerm.windowDays} 个工作日，已有 {load.value.longTerm.observedDays} 天记录，达到 {load.value.longTerm.minDays} 个超载日的人员和池。</p>
        <Table headings={['人员或池', '超载日数']} rows={[...load.value.longTerm.people, ...load.value.longTerm.pools].map((row: Data) => [row.name, row.days])}/></>}
    </Panel></>;
}

const outcomes = [['onTime', '按时'], ['early', '提前'], ['deferred', '顺延（承诺未兑现）'], ['withdrawn', '撤出']] as const;
function V2Commitments({ value }: { value: Data }) {
  return <Table headings={['结论', '需求', '现在的阶段', '原因']} rows={outcomes.flatMap(([key, label]) => (value[key] ?? []).length
    ? value[key].map((row: Data) => [label, <a href={itemLinkV2(row.id)}>{row.name}</a>, display(row.stage), display(row.reason)])
    : [[`${label} 0 条`, '—', '—', '—']])}/>;
}

function V2TrainReview({ env, train, codes }: { env: Env; train: string; codes: string[] }) {
  const [from, setFrom] = useState(train);
  const [to, setTo] = useState(train);
  const data = useResource(`/trains/${train}/review?${new URLSearchParams({ from, to })}`, env);
  const ratio = (n: number | null) => n === null ? '—' : `${humanNumber(n * 100)}%`;
  return <><h2>{train} · 交付复盘</h2><div class="toolbar"><label>从<select value={from} onChange={(event) => setFrom(event.currentTarget.value)}>
    {codes.map((code) => <option key={code}>{code}</option>)}</select></label><label>到<select value={to} onChange={(event) => setTo(event.currentTarget.value)}>
      {codes.map((code) => <option key={code}>{code}</option>)}</select></label></div>
    {!data.value ? <Loading error={data.error}/> : <><V2Commitments value={data.value.outcomes}/>
      <h3>多个班次</h3><p>共 {data.value.count} 条需求 · 准时率 {ratio(data.value.onTimeRate)} · 顺延率 {ratio(data.value.deferredRate)}</p>
      <Table headings={['班次', '实际发布', '按时', '提前', '顺延', '撤出']} rows={data.value.trends.map((row: Data) => [row.train, date(row.releasedOn),
        ...outcomes.map(([key]) => row.outcomes[key]?.length ?? 0)])}/>
      <Table headings={['需求', '首次承诺', '从提出到发布', '从接纳到发布', '等分配', '等开发', '等测试', '等版本']} rows={data.value.items.map((row: Data) =>
        [<a href={itemLinkV2(row.id)}>{row.name}</a>, row.first, display(row.cycle.proposedToRelease), display(row.cycle.acceptedToRelease),
          ...['allocation', 'development', 'test', 'release'].map((key) => display(row.waits[key]))])}/></>}
  </>;
}

function V2Release({ env, train, codes }: { env: Env; train: string; codes: string[] }) {
  const data = useResource(`/trains/${train}`, env);
  const report = useResource(`/trains/${train}/report`, env);
  const [section, setSection] = useState('boarding');
  const [copied, setCopied] = useState(false);
  const value = data.value;
  if (!value) return <Loading error={data.error}/>;
  const manifest = () => (value.boarded ?? []).map((row: Data) => `${row.id}\t${row.name}${row.marks.length ? `\t${row.marks.join(' · ')}` : ''}`).join('\n');
  const open = (active: Env, row: Data, boarded: boolean) => active.drawer(<><h2>{boarded ? '上车' : '本班未上车'} · {row.name}</h2>
    <EditForm env={active} path={`/trains/${train}/boarding`} title={boarded ? '记上车' : '记本班未上车'} cancel
      fields={(form) => ({ itemId: row.id, boarded, merged: form.has('merged'), reason: str(form, 'reason'), nextTrain: str(form, 'nextTrain') })}
      receipt={() => ({ text: boarded ? '已记上车。' : '已记本班未上车。', href: itemLinkV2(row.id), destination: '查看需求' })}>
      {boarded ? <label><input type="checkbox" name="merged" required/>已按各侧截止合入主干</label> : <>
        {value.nextTrains.length ? <label>下一候选班次<select name="nextTrain" required><option value="">选择班次</option>
          {value.nextTrains.map((code: string) => <option key={code}>{code}</option>)}</select></label> : <p>超出日历范围</p>}
        <label>原因<input name="reason" required/></label></>}
    </EditForm></>);
  const fill = (active: Env) => active.drawer(<><h2>{train} 发车报告</h2><EditForm env={active} path={`/trains/${train}/report`} method="PUT" cancel
    fields={(form) => ({ releasedOn: str(form, 'releasedOn') || undefined, onTime: str(form, 'onTime') ? str(form, 'onTime') === '是' : undefined,
      fullTestPersonDays: str(form, 'effort') === '' ? undefined : number(form, 'effort'), defects: str(form, 'defects') === '' ? undefined : number(form, 'defects') })}
    receipt={() => ({ text: '已保存发车报告。', href: `#overview/${train}?release=true`, destination: '查看班次' })}>
    <label>实际发布日<input type="date" name="releasedOn" min={value.train.seal} max={env.today} defaultValue={report.value?.releasedOn}/></label>
    <label>是否按时发车<Select name="onTime" initial={report.value?.fill.onTime == null ? '' : report.value.fill.onTime ? '是' : '否'}><option value="">待确认</option><option>是</option><option>否</option></Select></label>
    <label>全量测试实际人天<input type="number" name="effort" step="0.01" min="0" defaultValue={report.value?.fill.fullTestPersonDays}/></label>
    <label>发布后缺陷<input type="number" name="defects" step="1" min="0" defaultValue={report.value?.fill.defects}/></label>
  </EditForm></>);
  return <Panel title="封版和发车"><div class="toolbar">
    {([['boarding', '封版检查'], ['list', '上车清单'], ['report', '发车报告'], ['review', '复盘']] as const).map(([key, label]) =>
      <button key={key} type="button" aria-pressed={section === key} onClick={() => setSection(key)}>{label}</button>)}
  </div>{value.awaitingRelease && <p class="v2-zero">待确认发车</p>}
    {section === 'boarding' && <Table headings={['需求', '状态', '承接的截止和测试报告', '操作']} rows={(value.boarding ?? []).map((row: Data) => [
      <a href={itemLinkV2(row.id)}>{row.name}</a>, <>{row.status}{row.missed && ` · 本班未上车，下一候选 ${row.missed.nextTrain}`}</>,
      <>{row.assignments.map((line: Data) => <p key={line.id}>{line.phase} · {line.side} {date(line.seal)}{line.reportNo ? ` · ${date(line.actualFinish)} ${line.reportNo}` : ''}</p>)}</>,
      <div class="toolbar">{row.ready && <LevelButton env={env} level={4} action={(active) => open(active, row, true)}>上车</LevelButton>}
        <LevelButton env={env} level={4} action={(active) => open(active, row, false)}>本班未上车</LevelButton></div>,
    ])}/>}
    {section === 'list' && <><pre>{manifest() || '还没有上车记录'}</pre>{env.actor?.level >= 4 && <div class="toolbar">
      <button type="button" onClick={async () => { await navigator.clipboard.writeText(manifest()); setCopied(true); }}>{copied ? '已复制' : '复制上车清单'}</button>
      <button type="button" onClick={() => {
        const url = URL.createObjectURL(new Blob(['\uFEFF', manifest()], { type: 'text/plain;charset=UTF-8' }));
        const link = document.createElement('a'); link.href = url; link.download = `${train}-上车清单.txt`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 0);
      }}>下载上车清单</button></div>}</>}
    {section === 'report' && (report.value ? <><p>实际发布 {date(report.value.releasedOn)} · 最多同时进行 {report.value.maximumConcurrent} 条需求</p>
      <p>按时发车 {report.value.fill.onTime == null ? '待确认' : report.value.fill.onTime ? '是' : '否'} · 全量测试实际 {humanNumber(report.value.fill.fullTestPersonDays)} 人天 · 发布后缺陷 {display(report.value.fill.defects)}</p>
      <V2Commitments value={report.value}/><Table headings={['已发布需求', '提出到发布（工作日）']} rows={report.value.leadTimes.map((row: Data) => [row.name, row.workdays])}/>
      <LevelButton env={env} level={4} action={fill}>补填发车报告</LevelButton></> : <Loading error={report.error}/>)}
    {section === 'review' && <V2TrainReview env={env} train={train} codes={codes}/>}
  </Panel>;
}

function V2Overview({ env, id, showRelease = false }: { env: Env; id?: string; showRelease?: boolean }) {
  const [overlay, setOverlay] = useState(false);
  const data = useResource(overlay ? '/overview?overlay=true' : '/overview', env, true);
  if (!data.value) return <Loading error={data.error}/>;
  const trains: Data[] = data.value.trains;
  const expected = (train: Data) => [...(train.expectedBoarding ?? [])].sort((a, b) => Number(!!a.incomplete) - Number(!!b.incomplete));
  const incomplete = (row: Data) => row.incomplete && <small class="v2-zero">（依据不完整）</small>;
  if (id) {
    const train = trains.find((row) => row.train === id);
    if (!train) return <p class="alert error">没有 {id} 班次</p>;
    return <><a href="#overview">返回班次</a><h1>{id} 班次详情</h1><p>{sealDate(train.seal)}封版 · {date(train.release)}发布
      {train.workdays && ` · 还有 ${train.workdays.length} 个工作日`}{train.awaitingRelease && <span class="v2-zero"> · 待确认发车</span>}</p>
      {showRelease && <V2Release env={env} train={id} codes={trains.filter((row) => row.depart && !row.problem).map((row) => row.train)}/>}
      {!showRelease && <V2Capacity env={env} trainId={id}/>}
      <Panel title="预计上车"><a href={`#items?train=${id}`}>{train.expectedBoarding?.length ?? 0} 条需求</a>
        {expected(train).map((row) => <p key={row.id}><a href={itemLinkV2(row.id)}>{row.name}</a>{incomplete(row)}</p>)}
        {!showRelease ? <a href={`#overview/${id}?release=true`}>封版、发车和复盘</a> : <a href={`#overview/${id}`}>回到人力余量</a>}</Panel></>;
  }
  let boarding = 0;
  const shown = trains.filter((train) => {
    if (train.seal < (env.today ?? '') || boarding >= 4) return false;
    if (train.depart) boarding++;
    return true;
  });
  const current = shown.find((row) => row.depart)?.train;
  return <><h1>班次</h1><label><input type="checkbox" checked={overlay} onChange={(event) => setOverlay(event.currentTarget.checked)}/>显示试算</label>
    <Table headings={['班次', '端侧封版', '发布', 'SE 还剩', '开发还剩', '测试还剩', '预计上车']} muted={shown.map((row) => !row.depart)}
      openRow={(index) => { if (shown[index].depart) location.hash = `#overview/${shown[index].train}`; }} rows={shown.map((train) => {
        const remain = (key: string) => train.depart && train.capacity?.[key] ? <span class={amountColor(train.hypothetical?.[key]?.people ?? train.capacity[key].people)}>
          {humanNumber(train.capacity[key].people)}{train.hypothetical?.[key] && ` → ${humanNumber(train.hypothetical[key].people)}`} 人</span> : '';
        const workdays = train.workdays;
        const boarding = expected(train);
        return [<><a href={`#overview/${train.train}`}>{train.train}</a> {train.train === current && <strong>当前</strong>}</>,
          <>{date(train.seal)}{train.train === current && workdays && <> · 还有 {workdays.length} 个工作日</>}</>, date(train.release), remain('se'), remain('dev'), remain('test'),
          train.depart ? <>{boarding.length ? boarding.map((row, index) => <span key={row.id}>{index > 0 && '、'}{row.name}{incomplete(row)}</span>) : '还没有'}
            {train.awaitingRelease && <span class="v2-zero"> · 待确认发车</span>}
            {!!train.riskCount && <span class="negative"> · {train.riskCount} 条预计延期</span>}{overlay && <small> 含试算</small>}
            <V2Bottlenecks rows={train.bottlenecks} workdays={workdays}/></> : '不发车'];
      })}/><p class="muted">测试人数不算前一班全量测试的日子。远期尚未安排的需求会占用余量。</p></>;
}

function V2Queue({ env }: { env: Env }) {
  const data = useResource('/queue', env);
  const items = useResource('/board?types=需求,专项,穿刺', env);
  const pools = useResource('/pools', env);
  const [failure, setFailure] = useState('');
  if (!data.value || !items.value) return <Loading error={data.error || items.error}/>;
  const { waiting = [], unassigned = [], capacity, candidates = [], bottlenecks, seal, changes = [], conclusions = [] } = data.value;
  const record = (id: string) => items.value?.items.find((row: Data) => row.id === id);
  const open = (id: string, accept = false) => env.drawer(<V2AssignDrawer env={env} item={record(id)} accept={accept}/>);
  async function move(from: number, to: number, active: Env) {
    const ids = waiting.map(({ id }: Data) => id);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    try { await send('/queue/order', { ids, baseVersion: active.version }); active.refresh('已调整排队顺序'); }
    catch (error) { setFailure(errorString(error)); }
  }
  function yieldDrawer(row: Data, active: Env) {
    active.drawer(<><h2>让路 · {row.name}</h2><EditForm env={active} path="/queue/yield" preview cancel
      fields={(form) => ({ insertItemId: row.id, yieldItemId: str(form, 'id'), reason: str(form, 'reason') })}
      previewDetails={(result) => <Table headings={['需求', '承接', '计划日期', '预计班次']} rows={result.trials.flatMap((trial: Data, i: number) =>
        trial.assignments.map((assignment: Data) => [i === 0 ? row.name : '让路需求', assignment.id, range(assignment.from, assignment.to), trial.train]))}/>}
      receipt={() => ({ text: '已更新排序安排。', href: '#queue', destination: '查看排序会' })}>
      <label>让路需求<select name="id" required><option value="">选择需求</option>{candidates.map((item: Data) => <option value={item.id} key={item.id} disabled={!item.canYield}>
        {item.name}{item.canYield ? '' : ' · 承接都已开始，不能让路'}</option>)}</select></label><label>原因<input name="reason"/></label></EditForm></>);
  }
  return <><h1>排序会</h1>{capacity && <p>{capacity.train} 班 · {date(seal)}封版 · 还剩 {['SE', '开发', '测试'].map((key) => `${key} ${humanNumber(capacity.categories[key]?.people == null ? null : capacity.categories[key].people / 100)} 人`).join(' · ')}</p>}
    <V2Bottlenecks rows={bottlenecks} workdays={capacity?.days}/>
    <LevelButton env={env} level={4} action={(active) => active.drawer(<><h2>动用缓冲</h2><EditForm env={active} path="/buffer/use" preview cancel
      fields={(form) => ({ poolId: str(form, 'poolId'), from: str(form, 'from'), to: str(form, 'to'), people: number(form, 'people'), reason: str(form, 'reason') })}
      receipt={() => ({ text: '已动用缓冲。', href: '#queue', destination: '查看排序会' })}>
      <label>人力池<select name="poolId" required><option value="">选择池</option>{pools.value?.pools.filter((pool: Data) => !pool.pending)
        .map((pool: Data) => <option key={pool.id} value={pool.id}>{pool.name}</option>)}</select></label>
      <label>从<input name="from" type="date" min={active.today} defaultValue={active.today} required/></label>
      <label>到<input name="to" type="date" min={active.today} defaultValue={active.today} required/></label>
      <label>每天动用人数<input name="people" type="number" min="0.01" step="0.01" required/></label><label>原因<input name="reason" required/></label>
    </EditForm></>)}>动用缓冲</LevelButton>
    {!!conclusions.length && <button type="button" onClick={() => { void navigator.clipboard.writeText(conclusions.join('\n')); }}>复制本次结论</button>}
    {failure && <p class="alert error" role="alert">{failure}</p>}
    {!!changes.length && <Panel title="本周要处理"><details><summary>预计班次变化 {changes.length} 条</summary>
      {changes.map((row: Data) => <p key={row.item}><a href={itemLinkV2(row.item)}>{row.name}</a> · {row.from} → {display(row.to)}</p>)}</details></Panel>}
    <Panel title="待接纳"><Table headings={['顺序', '需求', '依次试算', '操作']}
      reorder={env.actor?.level >= 4 && !env.asOf ? (from, to) => void move(from, to, env) : undefined} rows={waiting.map((row: Data, index: number) =>
      [index + 1, <a href={itemLinkV2(row.id)}>{row.name}</a>, [row.trial?.feasible ? `${date(row.trial.finish)}完成 · ${row.trial.train ?? '不随火车'}`
        : row.trial ? '排不下' : '', row.waitingPool?.length ? '待选池' : ''].filter(Boolean).join(' · ') || '没填承接', !env.asOf && <div class="toolbar"><button type="button" onClick={() => open(row.id, true)}>接纳</button>
          {index > 0 && <LevelButton env={env} level={4} action={(active) => void move(index, index - 1, active)}>上移</LevelButton>}
          {index < waiting.length - 1 && <LevelButton env={env} level={4} action={(active) => void move(index, index + 1, active)}>下移</LevelButton>}
          <LevelButton env={env} level={4} action={(active) => yieldDrawer(row, active)}>让已接纳的需求让路</LevelButton></div>])}/></Panel>
    <Panel title="待分配"><Table headings={['需求', '待分配的阶段', '操作']} rows={unassigned.map((row: Data) => [<a href={itemLinkV2(row.id)}>{row.name}</a>,
      row.marks.join(' · '), !env.asOf && <button type="button" onClick={() => open(row.id)}>分配</button>])}/></Panel></>;
}

function V2Home({ env, people }: { env: Env; people?: Data[] }) {
  const board = useResource(env.actor ? '/board' : undefined, env);
  const queue = useResource(env.actor?.level >= 4 ? '/queue' : undefined, env);
  const capacity = useResource('/capacity', env);
  const load = useResource(env.actor?.level >= 3 ? '/capacity/load?days=10' : undefined, env);
  if (!people) return <Loading/>;
  if (!people.length) return <Panel title="先导入人员表"><a class="button primary" href="#settings/transfer">打开导入页</a></Panel>;
  const window = capacity.value?.windows[0];
  const inPool = env.actor?.poolId && window?.pools[env.actor.poolId];
  const poolIds = new Set((capacity.value?.pools ?? []).filter((pool: Data) => pool.leader === env.actor?.id || pool.id === env.actor?.poolId).map((pool: Data) => pool.id));
  const groupItems = (board.value?.items ?? []).flatMap((item: Data) => item.assignments.filter((row: Data) => poolIds.has(row.poolId) && (!row.confirmed || row.forecast?.overdue))
    .map((row: Data) => ({ item, row })));
  const seal = window && capacity.value?.trains.find((train: Data) => train.train === window.train)?.seal;
  const titles = (items: Data[]) => items.map((item) => <p key={item.id}><a href={itemLinkV2(item.id)}>{item.name}</a> · <V2Promise item={item}/></p>);
  return <><h1>首页</h1>{window && <Panel title={`${window.train} 班 · ${sealDate(seal)}封版 · 还有 ${window.days.length} 个工作日`}>
    <p>{['SE', '开发', '测试'].map((key) => `${key}还剩 ${humanNumber(window.categories[key]?.people)} 人`).join(' · ')}</p>
    <V2Bottlenecks rows={capacity.value?.overloads} workdays={window.days}/><a href={`#overview/${window.train}`}>看 {window.train} 每个人哪天有空 →</a></Panel>}
    {!env.actor && <Panel title="选身份"><p>选身份后可看自己的承接和需求。</p><button type="button" class="primary" onClick={env.choose}>选身份</button></Panel>}
    {env.actor?.roles.some((name: string) => ['开发', 'SE', '测试', 'SE 组长', '开发组长', '测试组长', '开发经理', '测试经理'].includes(name)) && <V2Mine env={env}/>}
    {(inPool || poolIds.size > 0) && <Panel title="本池">{inPool && <p>{capacity.value?.pools.find((pool: Data) => pool.id === env.actor?.poolId)?.name} · {window.train} 还剩 {humanNumber(inPool.people)} 人</p>}
      {groupItems.map(({ item, row }: Data) => <p key={row.id}><a href={itemLinkV2(item.id)}>{item.name}</a> · {row.poolName} · {row.confirmed ? '超期' : '待分配'}</p>)}
      <V2Bottlenecks rows={(load.value?.overloads ?? []).filter((row: Data) => poolIds.has(row.pool))} workdays={load.value?.days}/><a href="#people">看人力</a></Panel>}
    {env.actor?.roles.includes('产品') && <Panel title="我提的需求">{titles((board.value?.items ?? []).filter((item: Data) => item.proposer === env.actor?.name || item.proposer === env.actor?.id))}
      <LevelButton env={env} level={1} action={(active) => active.drawer(<V2CardForm env={active}/>)}>提需求</LevelButton>
      <button type="button" onClick={() => env.drawer(<V2Estimate env={env}/>)}>先算一下</button></Panel>}
    {env.actor?.level >= 4 && <Panel title="排序会"><a href="#queue">待接纳 {queue.value?.waiting?.length ?? 0} 条 · 待分配 {queue.value?.unassigned?.length ?? 0} 条</a>
      <p>预计延期 {(board.value?.items ?? []).filter((item: Data) => item.delayed).length} 条 · 未来 10 个工作日 {load.value?.pools.filter((row: Data) => row.soon).length ?? 0} 个池会超载</p>
      {load.value?.longTerm && <p>长期超载：{load.value.longTerm.people.length} 人、{load.value.longTerm.pools.length} 个池</p>}
      {queue.value?.waiting.slice(0, 5).map((row: Data) => <p key={row.id}><a href={itemLinkV2(row.id)}>{row.name}</a>
        {row.trial?.train && ` · ${row.trial.train}`}{row.waitingPool?.length > 0 && ' · 待选池'}</p>)}
      {titles((board.value?.items ?? []).filter((item: Data) => item.delayed))}</Panel>}
    {env.actor?.level === 5 && <Panel title="设置"><a href="#settings/levels">角色和等级</a></Panel>}
  </>;
}

function Notices({ env, onRead }: { env: Env; onRead: (close: boolean) => void }) {
  const data = useResource('/notifications', { asOf: '', stamp: env.stamp }, true);
  const [error, setError] = useState('');
  const [marking, setMarking] = useState(false);
  async function read(note: Data) {
    try {
      if (!note.readAt) await send(`/notifications/${note.id}/read`, {});
      onRead(true);
      if (note.link) location.hash = new URL(note.link, location.origin).hash;
    } catch (error) { setError(errorString(error)); }
  }
  async function markAll() {
    setMarking(true);
    setError('');
    try {
      for (const note of data.value?.notifications ?? []) if (!note.readAt) await send(`/notifications/${note.id}/read`, {});
    } catch (error) { setError(errorString(error)); }
    finally { setMarking(false); onRead(false); }
  }
  return <><div class="ph"><strong>通知</strong>
    {!!data.value?.unread && <button class="link" onClick={() => void markAll()} disabled={marking}>全部标为已读</button>}</div>
    {error && <p class="alert error">{error}</p>}
    {!data.value ? <Loading error={data.error}/> : !data.value.notifications.length ? <p class="pop-end">没有通知</p> :
      <><ul class="notice-list">{data.value.notifications.map((note: Data) => {
        const lines = note.body.split('\n').map((line: string) => line.trim()).filter((line: string) => line && line !== note.title)
          .map((line: string) => line.startsWith(`${note.title}：`) ? line.slice(note.title.length + 1) : line);
        let title = note.title;
        if (note.kind === 'item-new') {
          title = title.replace('提出了', '提了');
          lines.unshift('还没分负责组，点开看需求卡');
        } else if (note.kind === 'item-accepted' && title.includes('，承诺 ')) {
          const [subject, promise] = title.split('，承诺 ');
          title = subject;
          lines.unshift('承诺 ' + promise);
        } else if (note.kind === 'train-changed' && title.includes('（') && title.endsWith('）')) {
          const detailStart = title.lastIndexOf('（');
          const context = title.slice(detailStart);
          for (let i = 0; i < lines.length; i++) if (lines[i].endsWith(context)) lines[i] = lines[i].slice(0, -context.length);
          lines.unshift(context.slice(1, -1));
          title = title.slice(0, detailStart).replace(/(\S)预计改上/, '$1 预计改上');
        }
        return <li key={note.id}><button type="button" class={`notice-card${note.readAt ? ' read' : ' unread'}`}
          onClick={() => void read(note)}>
          {!note.readAt && <span class="notice-dot" aria-label="未读"/>}
          <span class="notice-text"><strong>{title}</strong>
            {lines.length > 0 && <small>{lines.join(' · ')}</small>}</span>
          <time dateTime={note.at} data-help={time(note.at)}>{note.at && (note.at.slice(0, 10) === data.value!.asOf.today ? note.at.slice(11, 16) : date(note.at.slice(0, 10)))}</time>
        </button></li>;
      })}</ul><p class="pop-end">更早的没有了</p></>}
  </>;
}

const routeAliases: Record<string, string> = {
  'people-view': 'people', pool: 'people', imports: 'settings', calendar: 'settings', trials: 'items',
};
const currentPage = () => location.hash.slice(1) || 'home';

function App() {
  const [page, setPage] = useState(currentPage);
  const [asOf, setAsOf] = useState('');
  const [stamp, setStamp] = useState(0);
  const [drawer, setDrawer] = useState<ComponentChildren>(null);
  const [feedback, setFeedback] = useState<{ receipt: Receipt; impact: boolean; id: number }>();
  const [flash, setFlash] = useState<Receipt>();
  const flashTimer = useRef<ReturnType<typeof setTimeout>>();
  const [notice, setNotice] = useState<{ text: string; impact?: Data }>();
  const [picked, setPicked] = useState<Data>();
  const [noticeMenu, setNoticeMenu] = useState(false);
  const [identityMenu, setIdentityMenu] = useState(false);
  const version = useResource('/version', { asOf, stamp }, true);
  const current = useResource('/version', { asOf: '', stamp }, true);
  const identity = useResource('/session', { asOf: '', stamp }, true);
  const people = useResource('/people', { asOf: '', stamp }, true);
  const actor = picked ?? identity.value?.user;
  useEffect(() => { if (picked && identity.value?.user?.id === picked.id) setPicked(undefined); }, [picked, identity.value]);
  const notifications = useResource(actor ? `/notifications?viewer=${encodeURIComponent(actor.id)}` : undefined, { asOf: '', stamp });
  const knownVersion = useRef<number>();
  const knownDate = useRef<string>();
  const currentActor = useRef<string>();
  currentActor.current = actor?.id;
  if (typeof current.value?.dataVersion === 'number') knownVersion.current = Math.max(knownVersion.current ?? 0, current.value.dataVersion);
  const availablePeople = people.value?.people ?? [];
  useEffect(() => {
    const update = () => { setPage(currentPage()); setDrawer(null); setNoticeMenu(false); setIdentityMenu(false); setNotice(undefined); setFeedback(undefined); setFlash(undefined); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setDrawer(null); setIdentityMenu(false); setNoticeMenu(false); } };
    window.addEventListener('hashchange', update);
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('hashchange', update); window.removeEventListener('keydown', escape); };
  }, []);
  useEffect(() => {
    const events = new EventSource(`${api}/events`);
    events.onmessage = (event) => {
      const { dataVersion, text, by, today } = JSON.parse(event.data);
      const previous = knownVersion.current;
      const dayChanged = today && knownDate.current && today !== knownDate.current;
      if (today) knownDate.current = today;
      knownVersion.current = Math.max(previous ?? 0, dataVersion);
      if (dayChanged || (previous != null && dataVersion > previous)) {
        setStamp((value) => value + 1);
        if (currentActor.current !== by) setNotice({ text: text ? `数据已更新（${text}）` : '数据已更新' });
      }
    };
    return () => events.close();
  }, []);
  const refresh = (message?: string | Receipt, impact?: Data) => {
    setStamp((value) => value + 1);
    if (currentPage() !== page) return;
    setDrawer(null);
    if (!message) return;
    let receipt = typeof message === 'string' ? { text: message + '。', href: location.hash || '#home', destination: '查看结果' } : message;
    const affected = hasImpact(impact);
    const normalize = (hash: string) => hash.replace(/^#/, '').split('?')[0].replace(/^people\/availability$/, 'people');
    if (receipt.href && normalize(receipt.href) === normalize(location.hash || '#home')) receipt = { ...receipt, href: undefined };
    setNotice(affected ? { text: '本次写入的影响', impact } : undefined);
    setFeedback((previous) => ({ receipt, impact: affected, id: (previous?.id ?? 0) + 1 }));
    setFlash(receipt);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(undefined), 1600);
  };
  function choose(intent?: { roles?: readonly string[]; level?: number; action: (env: Env) => void }) {
    const mode = identity.value?.loginMode;
    if (mode?.kind === 'redirect') { location.assign(mode.url); return; }
    setIdentityMenu(false);
    setNoticeMenu(false);
    setDrawer(<Identity env={env} people={people.value?.people} onSelected={(person) => {
      setPicked(person);
      setNotice(undefined);
      setFeedback(undefined);
      setFlash(undefined);
      refresh();
      const selected = { ...env, actor: person };
      if (!intent) return;
      if (intent.level !== undefined ? canLevel(selected, intent.level) : canWrite(selected, intent.roles ?? [])) intent.action(selected);
      else setNotice({ text: `你选的身份（${person.name}）不能做这件事，需要${intent.level === undefined ? (intent.roles ?? []).join('或') : ` ${intent.level} 级`}` });
    }}/>);
  }
  const liveEnv = useRef<Env>();
  const env: Env = {
    asOf, today: asOf || current.value?.asOf.today, stamp, flash, drawer: setDrawer, refresh, choose: () => choose(),
    runWrite: (roles, action) => {
      const live = liveEnv.current ?? env;
      if (!canWrite(live, roles)) return;
      if (live.actor) action(live);
      else choose({ roles, action });
    },
    runLevel: (level, action) => {
      const live = liveEnv.current ?? env;
      if (!canLevel(live, level)) return;
      if (live.actor) action(live);
      else choose({ level, action });
    },
    actor, version: version.value?.dataVersion ?? 0,
  };
  liveEnv.current = env;
  const [route, search = ''] = page.split('?');
  const [legacyRoute, id] = route.split('/');
  const resource = routeAliases[legacyRoute] ?? legacyRoute;
  const peopleTab = id ?? (legacyRoute === 'pool' ? 'roster' : 'availability');
  const settingsTab = id ?? (legacyRoute === 'calendar' ? 'calendar' : 'transfer');
  const title = nav.find(([key]) => key === resource)?.[1] ?? '首页';
  const info = version.value?.asOf;
  const today = current.value?.asOf.today;
  const pooled = current.value?.schemaVersion === 2;
  const last = [info?.lastWriteAt, info?.lastImportAt].filter(Boolean).sort().at(-1);
  let content: ComponentChildren;
  switch (resource) {
    case 'people': content = <><div class="busy-page-heading"><h1>人力</h1><PageTabs current={peopleTab} tabs={[[ 'availability', pooled ? '人力' : '忙闲', '#people/availability'], ['roster', '名单和请假', '#people/roster']]}/></div>
      {pooled ? peopleTab === 'roster' ? <V2Roster key={search} env={env} initialPool={new URLSearchParams(search).get('pool')}/> : <V2Capacity env={env}/>
        : peopleTab === 'roster' ? <Pool key={search} env={env} today={asOf || today} leave={new URLSearchParams(search).get('leave')} initialMonth={new URLSearchParams(search).get('month')}/>
          : <PeopleView env={env} today={asOf || today}/>}</>; break;
    case 'items': {
      const query = new URLSearchParams(search);
      const trial = legacyRoute === 'trials' || id === 'trial' || query.get('trial') === 'true';
      query.delete('trial');
      content = pooled ? id && id !== 'trial' ? <V2Item key={route} env={env} id={decodeURIComponent(id)} openTrial={trial}/>
        : <V2Board env={env} initial={query.toString()}/>
        : id && id !== 'trial' ? <ItemDetail key={route} env={env} id={decodeURIComponent(id)} action={query.get('action')} trial={trial}/>
        : <Items key={query.toString()} env={env} search={query.toString()} trial={trial}/>;
      break;
    }
    case 'queue': content = pooled ? <V2Queue env={env}/> : <Queue env={env}/>; break;
    case 'settings': content = <><PageTabs current={settingsTab} tabs={[[ 'transfer', '导入和导出', '#settings/transfer'],
      ['calendar', '日历参数', '#settings/calendar'], ['pools', '池管理', '#settings/pools'], ['levels', '角色和等级', '#settings/levels']]}/>
      {settingsTab === 'calendar' ? <Calendar env={env}/> : settingsTab === 'levels' ? <RoleLevelsPage env={env}/>
        : settingsTab === 'pools' ? <V2PoolSettings env={env}/> : <Imports env={env} hasPeople={availablePeople.length > 0}/>}</>; break;
    case 'overview': content = pooled ? <V2Overview key={id} env={env} id={id} showRelease={new URLSearchParams(search).has('release')}/>
      : id ? <TrainDetails key={id} env={env} id={decodeURIComponent(id)} overlay={new URLSearchParams(search).get('overlay') === 'true'}/> : <Overview env={env}/>; break;
    default: content = pooled ? <V2Home env={env} people={people.value?.people}/> : <Home env={env} people={people.value?.people} error={people.error}/>; break;
  }
  return <><header class="top">
    <div class="brand">产能看板 {current.value?.instance === '体验' && <span class="tag">体验实例</span>}</div>
    <div class="top-right">
      <span tabIndex={0} data-help={`最后一次写入 ${time(info?.lastWriteAt)}\n最近一次导入 ${time(info?.lastImportAt)}`}>数据截至 {last ? `${date(last.slice(0, 10))} ${last.slice(11, 16)}` : '—'}</span>
      <label class="top-date">{asOf ? "查看" : "今天"} {sealDate(asOf || today)}<input aria-label="查看日期" type="date" value={asOf || today} max={today}
        onChange={(event) => setAsOf(event.currentTarget.value === today ? '' : event.currentTarget.value)}/></label>
      <button type="button" class="bell text" aria-label="通知" aria-expanded={noticeMenu}
        onClick={() => { setIdentityMenu(false); setNoticeMenu((open) => !open); }}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M9 20a3 3 0 0 0 6 0"/>
        </svg>{!!notifications.value?.unread && <b>{notifications.value.unread}</b>}
      </button>
      {noticeMenu && <div class="pop">{actor ? <Notices env={env} onRead={(close) => { if (close) setNoticeMenu(false); setStamp((v) => v + 1); }}/>
        : <div class="ph">选身份后查看通知。<button class="link" onClick={() => choose()}>选身份</button></div>}</div>}
      <div class="account"><button type="button" class={env.actor ? 'who text' : 'who anonymous'}
        aria-expanded={env.actor ? identityMenu : undefined} onClick={() => {
          setNoticeMenu(false);
          if (env.actor) setIdentityMenu((open) => !open); else choose();
        }}>{env.actor?.name ?? '未选身份'}</button>
        {identityMenu && env.actor && <div class="account-menu"><p>{env.actor.name} · {env.actor.roles.join('、')} · {env.actor.level} 级</p>
          {pooled && <button type="button" onClick={() => { setIdentityMenu(false); env.drawer(<V2Mine env={env}/>); }}>我的承接</button>}
          {current.value?.instance === '体验' && identity.value?.loginMode?.kind === 'pick-person' &&
            <button type="button" onClick={() => choose()}>换身份</button>}
        </div>}
      </div>

    </div>
  </header><div class="shell">
    <nav class="nav" aria-label="功能导航">{nav.map(([key, label]) => <a key={key} class={key === 'settings' ? 'nav-settings' : undefined}
      href={`#${key}`} aria-current={key === resource ? 'page' : undefined}>{label}</a>)}</nav>
    <main class="main">{resource === 'settings' && <><h1>{title}</h1><p class="kicker page-description">导入导出 Excel，看每一班的日子。</p></>}

      {asOf && <p class="alert readonly-banner">正在看 {date(asOf)}的状态，只读 · <button class="link" onClick={() => setAsOf('')}>回到今天</button></p>}
      {notice && <div class={notice.text.startsWith('你选的身份') ? 'alert error' : 'alert good'} role="status"><div class="toolbar">{notice.text}<button class="link" onClick={() => setNotice(undefined)}>收起</button></div>
        {notice.impact && <Impact env={env} value={notice.impact}/>}</div>}
      {content}
    </main>
  </div>
  <DrawerLayer value={drawer} close={() => setDrawer(null)}/>
  <HoverTip/>
  {feedback && <Toast key={feedback.id} receipt={feedback.receipt} hasImpact={feedback.impact}/>}
  </>;
}

render(<App/>, document.getElementById('app')!);
