import { writeMetric } from './receipt-metric.ts';
import { calendarCaption, personCaption, receiptAfter, receiptSpot, trialCaption, withheldCaption } from './receipt-caption.ts';
import type { Impact as ImpactModel } from '../core/impact.ts';
import { previousCivilDay, Workdays, type Train } from '../core/calendar.ts';
import { availableDays, fullTestOverlap } from '../core/availability.ts';
import { DrawerLayer, HoverTip, ReceiptBar, ReceiptContext, ReceiptSlot, type Receipt } from './feedback.tsx';
import { beijingClock, changedRoles, heads, historyNote, leavePreview, levelCanRows, rosterHints, levelChange, levelNote, levelRows, noticeBlock, opsLine, overloadSentence, ownOtherRows,
  peopleQuery, personPreview, personReceiptParts, poolActions, recordActions, roleBoxes, roleLevelReceipt, rosterFilter, rosterGroups, shownRoles, type LoadRow, type Permissions } from './roster-view.ts';
import { PeopleBoard, type PeopleDay } from './people-board.tsx';
import { terms } from './terms.ts';
import { boardRange, itemRedBar, foldLines, queueWork, trialHead, cardForm, cardBody, cardErrorField, cardMoreField, boardFilters, boardQuery, boardMatch, type BoardFilters, defaultCell, tabCell, moveCell, type CellAt, peopleCells, homeLayout, mineMenu, productOverload, summaryCard, type SummaryCell, day, daySpan, delayLine, drawerFacts, promiseHint, promiseLine, trialIdle, mineRows, people as amount, productRow, roleLevelRows, sealDay, showsMine, slash, stamp, statusTone, todoRows, trainCard, boardCard, overloadTip, itemDates, itemDetail, boardOrder, identityGroups, queueRow, peopleView, poolSource, readable, slashSpan, shortageSpans, trialBlock, trialCell, type GridRow,
  awaitingLine, currentTrain as currentTrainOf, laterNote, overloadedTrains, peopleBar, releaseReport, rideBar, ridePage, rideSummary, teamLine, trainStage, upcomingWorkdays, windowLine,
  pickTrain, pageNote, endFallbacks, pastWindow, longTermBlock, poolSources, segmentSources, poolMode, cellText, type SegmentPick, type BarPart, sourceWrites, pastPeopleLine, type BarBlock, type Part, type RideCell, type RideRow, unassignedSub } from './v2-view.ts';
import { TrainBar } from './train-bar.tsx';
import { adminsLine, decisionReceipt, doneRow, homeJoin, identityLine, joinAfterLines, joinHints, joinIntro, joinReceipt, joinRoleRows, joinTodo, menuItems, pendingRow,
  rosterFields, rosterRoles, sameChoice, sameNameLine, signInStep, topLabel, unified, withdrawReceipt } from './accounts.ts';
import { CalendarPage, ConfirmDrawer } from './calendar-page.tsx';
import { previewCapacity } from './calendar-view.ts';
import { assignFinder, cardFoot, emptyCard, fiveNames, intakeRows, maintainRows, newcomerBlock,
  poolCreateLines, poolCreateReceipt, readinessView, todoHead, type ReadyAction } from './home-view.ts';
import { IntakeDrawer } from './intake-drawer.tsx';
import { EmptyTrainCard, ReadinessBlock } from './home-page.tsx';
import { ItemIntentHead, NotStartedNote, RowExtras } from './item-intent.tsx';
import { IntentConfirmDrawer } from './intent-confirm.tsx';
import { RemainingDrawer } from './remaining-drawer.tsx';
import { ImportPlacements } from './import-placements.tsx';
import { JoinAfter, JoinPoolPick } from './join-parts.tsx';
import { conclusionIntents, focusConflict, focusHint, focusTitle, focusPreview, focusReceipt, intentCells, intentHint, intentNote, intentReceipt, intentsOf, remainingField, rowFields } from './intent-view.ts';
import { remainingEffort } from './remaining-view.ts';
import { allTasks, homeCards, homeCardTitle, joined, cotestLine, pickSwap, waitingTasks, waitingCard, type Card, type CardAction } from './cards.ts';
import { navigation, navigationFor, myGroups } from './navigation.ts';
import { SwapDrawer } from './swap-drawer.tsx';
import { canSwap } from './swap-view.ts';
import { shown, shownMark, spaced } from '../core/wording.ts';
import { boardConclusion, capacityConclusion, queueConclusion, rosterConclusion, poolsConclusion, importConclusion, myGroupConclusion, myTaskConclusion, roleLevelsConclusion } from './page-conclusions.ts';
import { reach } from './v2-view.ts';
import { defaultRoleLevels } from '../core/role-levels.ts';
import { AuditPage, HistoryBlock } from './history.tsx';
import { Fragment, render, type ComponentChildren, type JSX } from 'preact';
import { useContext, useEffect, useId, useRef, useState } from 'preact/hooks';
import { usedSources, type CapacityWindow, type Conflict } from '../core/capacity.ts';

type Data = Record<string, any>;

function groupLinks(text: string, pools: Data[]) {
  const groups = new Map(pools.filter((pool) => pool.name && !pool.pending).map((pool) => [pool.name, pool.id]));
  const names = [...groups.keys()].sort((a, b) => b.length - a.length);
  if (!names.length) return text;
  const pattern = new RegExp(`(${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  const parts = text.split(pattern);
  return parts.map((part, i) => {
    if (!groups.has(part)) return part;
    const next = parts[i + 1]?.match(/^[^，；。]*超出 [\d.]+ 人的工作量/)?.[0];
    if (next) parts[i + 1] = parts[i + 1].slice(next.length);
    return <a key={i} class={next ? 'negative' : undefined} href={`#people?pool=${encodeURIComponent(groups.get(part))}`}>{part}{next ?? ''}</a>;
  });
}
export interface Env {
  asOf: string;
  today?: string;
  version: number;
  actor?: Data;
  stamp: number;
  refresh: (message?: string | Receipt, impact?: Data, keepDrawer?: boolean) => void;
  flash?: Receipt;
  drawer: (value: ComponentChildren) => void;
  choose: () => void;
  runWrite: (roles: readonly string[], action: (env: Env) => void) => void;
  runLevel: (level: number, action: (env: Env) => void) => void;
  /** 回看：把顶栏日子设成这一天，全站只读（人力页以前的班“回看封版那天的全站”，D-160）。 */
  rewind?: (date: string) => void;
  /** GET /session 的返回；统一账号模式靠它（D-166）。 */
  session?: Data;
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

/** 本页写入带回的数据版本号：推送来的是这些号的，不再提示“数据已更新”（回执已经说了，2.5 节）。 */
const written = new Set<number>();

export async function request(path: string, init?: RequestInit): Promise<Data> {
  const response = await fetchApi(path, init);
  const body = await response.json();
  // 409 的 conflicts 这类 details 跟着错误带回去（5.23 节“没保存上”要写谁改了什么）
  if (!response.ok) throw Object.assign(new Error(body.error?.message ?? `请求失败（${response.status}）`), { status: response.status, details: body.error?.details });
  if (init?.method && init.method !== 'GET' && typeof body.dataVersion === 'number') written.add(body.dataVersion);
  // 写入（不是预览）带回的 notices 留给这次的回执（5.23 节第二行）
  if (init?.method && init.method !== 'GET' && !path.includes('preview=true')) lastNotices = Array.isArray(body.notices) ? body.notices : undefined;
  return body;
}
let lastNotices: Receipt['notices'];

export const send = (path: string, body: Data, method = 'POST') => request(path, {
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
export const errorString = (error: unknown) => (error instanceof Error ? error.message : String(error))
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

export function useResource(path: string | undefined, env: Pick<Env, 'asOf' | 'stamp'>, keepOnRefresh = false) {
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

export function Loading({ error }: { error?: string }) {
  return error ? <p class="alert error" role="alert">{error}</p> : <p class="muted" role="status">正在读取数据…</p>;
}

export function Table({ headings, rows, muted, reorder, openRow, empty = '这里还没有记录。有相关数据后会列在这里。' }: {
  headings: string[]; rows: ComponentChildren[][]; muted?: boolean[]; reorder?: (from: number, to: number) => void; empty?: string; openRow?: (index: number) => void;
}) {
  if (!rows.length) return <p class="muted">{empty}</p>;
  const hasValue = (value: ComponentChildren): boolean => Array.isArray(value) ? value.some(hasValue) : value != null && value !== false && value !== true && value !== '' && value !== '—';
  const shown = headings.map((_, index) => rows.some((row) => hasValue(row[index])));
  const compact = headings.map((heading) => /日期|工作日|封版|开工|依赖就绪|预计班次|承诺班次|班次$|时间$|状态|日$|人天|人数|顺序|^总量|^已占|^空余|^变化前|^变化后|^开发段|^测试段|^开发估算|^依次试算|^预计完成$|^预计上车$|^池$/.test(heading));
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

/** quiet：预览块自己写了“保存以后”的，没有影响时不再补一行“没有影响”（1.1.0 页面对照）。 */
function Impact({ value, env, quiet = false }: { value: Data; env: Env; quiet?: boolean }) {
  const trains = value.trains ?? [];
  const pooled = 'newDelays' in value;
  const needNames = value.itemTrains?.length || value.newRisks?.length;
  const items = useResource(needNames ? pooled ? '/board?types=需求,专项,穿刺' : '/items' : undefined, env, true);
  const names = new Map<string, string>((items.value?.items ?? []).map((item: Data) => [item.id, item.name]));
  const nameFor = (id: string) => names.get(id) ?? (items.error || items.value ? id : '正在读取需求名称…');
  if (!trains.length && !value.itemTrains?.length && !value.newOverloads?.length && !value.newRisks?.length && !value.newDelays?.length) return quiet ? null : <p>没有影响</p>;
  return <div>
    {!!trains.length && (pooled ? <Table headings={['班次', 'SE 可安排', '开发可安排', '测试可安排', '组的变化']} rows={trains.map((row: Data) =>
      [row.train, peopleAmount(row.se.remaining), peopleAmount(row.dev.remaining), peopleAmount(row.test.remaining),
        row.pools.filter((pool: Data) => pool.remaining[0] !== pool.remaining[1] || pool.people[0] !== pool.people[1])
          .map((pool: Data) => `${pool.name ?? pool.pool} ${peopleAmount(pool.remaining)}`).join('；')])}/>
      : <Table headings={['班次', '开发空余', '测试空余']} rows={trains.map((train: Data) =>
        [train.train, train.devFree.join(' → '), train.testFree.join(' → ')])}/>)}
    {value.itemTrains?.map((item: Data) => <p key={item.item}>{nameFor(item.item)}：{display(item.from)} → {display(item.to)}</p>)}
    {value.newRisks?.map((item: string) => <p class="negative" key={item}>{nameFor(item)}：新增误车风险</p>)}
    {value.newDelays?.map((item: string) => <p class="negative" key={item}>{spaced(nameFor(item), '预计赶不上')}</p>)}
    {value.newOverloads?.map((issue: Data, i: number) => <p class="negative" key={i}>{issue.personName ?? issue.person ?? issue.poolName ?? issue.pool} {issue.date ? day(issue.date) : daySpan(issue.from, issue.to)} {issue.shortage ? issue.person ? `超出 ${amount(issue.shortage * 100)}%` : `超出 ${amount(issue.shortage)} 人的工作量` : '安排超出'}{issue.cause && ` · ${shown(issue.cause)}`}</p>)}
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
  return runs.map(({ dates, reason }) => `${fullTestSpan(dates)} ${reason || `还可安排 ${minimum} 人`}`).join('；');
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
      return <div key={pool}><div class="muted">{pool}还空</div><div class={`big ${countColor(minimum)}`}>{minimum ?? '—'}<small>人</small></div>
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
    <div class="page-heading"><div><h1>接下来四班，各还空几人</h1><p class="kicker">人数是到封版前每天都空着的人。点一班看每个人哪天空、上车清单和发车报告。</p></div>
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
          detail: returned ? '改好需求卡后，开发经理可以改回排队。' : item.forecast.finish ? date(item.forecast.finish) + '预计完成' : undefined,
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

function Imports({ env, hasPeople, v2 = false }: { env: Env; hasPeople: boolean; v2?: boolean }) {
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
  const pick = (chosen?: File) => { if (chosen) { setFile(chosen); setResult(undefined); void upload(chosen, 'preview'); } };
  const links = <><a class="link" href={`${api}/downloads/template`}>下载模板</a>
    <a class="link" href={`${api}/downloads/export${env.asOf ? `?asOf=${env.asOf}` : ''}`}>导出当前数据</a></>;
  const status = <>{busy && <p class="muted">正在处理文件…</p>}{error && <p class="alert error" role="alert">{error}</p>}</>;
  return <>{v2 && <><p class="verdict">{importConclusion(history.value?.imports?.[0])}</p><p class="sub">模板里的“池”“承接”“事务”，在看板里叫组、任务、需求。</p></>}{v2 ? <Block title="上传 Excel" right={links}>
    {!hasPeople && <p class="alert">先导入人员表。导入后须有 5 级和 4 级权限，可由同一个人承担。</p>}
    {!env.asOf && <label class={`drop${busy ? ' busy' : ''}`} onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => { event.preventDefault(); pick(event.dataTransfer?.files[0]); }}>
      <span>把 Excel 拖到这里，或 <span class="link">选择文件</span></span>
      <input type="file" accept=".xlsx" disabled={busy} onChange={(e) => pick(e.currentTarget.files?.[0])}/></label>}{status}</Block>
  : <Panel title="上传 Excel">
    {!hasPeople && <p class="alert">先导入人员表。导入后须有 5 级和 4 级权限，可由同一个人承担。</p>}
    <div class="toolbar"><a class="button" href={`${api}/downloads/template`}>下载模板</a>
      <a class="button" href={`${api}/downloads/export${env.asOf ? `?asOf=${env.asOf}` : ''}`}>导出当前数据</a></div>
    {!env.asOf && <label>选择 .xlsx 文件<input type="file" accept=".xlsx" disabled={busy}
      onChange={(e) => pick(e.currentTarget.files?.[0])}/></label>}{status}
  </Panel>}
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
  </Panel>{result.converted && <Panel title="转换结果"><p>新增 {result.converted.pools} 个组，转换 {result.converted.assignments} 个任务。</p>
    <ImportPlacements result={result}/>
    {!!result.unclaimed?.length && <Table headings={['需求', '等分配的任务', '人数']} rows={result.unclaimed.map((row: Data) => [row.item, row.assignment, row.people])}/>}
    {!!result.overdue?.length && <><h3>超期清单</h3><Table headings={['需求', '超期任务', '当天仍占（人）']}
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
  const pooled = 'newDelays' in impact;
  const shifts = impact.itemTrains?.filter((row: Data) => row.from && row.from !== row.to && !context.exclude?.includes(row.item)) ?? [];
  if ((!context.item && shifts.length === 1) || [...impact.newRisks ?? [], ...impact.newDelays ?? []].some((id: string) => !names[id])) {
    try {
      for (const item of (await request(pooled ? '/board?types=需求,专项,穿刺' : '/items')).items ?? []) names[item.id] = item.name;
    } catch { /* The write itself has already succeeded. */ }
  }
  let pools: { id: string; category: string }[] = [];
  if (pooled) try { pools = (await request('/pools')).pools; } catch { /* Order only breaks ties. */ }
  const metric = writeMetric(impact, { ...context, names, pools });
  return { ...receipt, text: receipt.text + (metric ? metric + '。' : '') };
}

/** 第二版写操作的回执（5.12 节）：{做了什么}。{要紧的数}。 去处 → */
async function poolReceipt(text: string, value: Data, { item, name, train, href, destination, metric = true }: {
  item?: string; name?: string; train?: string; href?: string; destination?: string; metric?: boolean;
} = {}): Promise<Receipt> {
  const receipt = { text: text + '。', item, href, destination };
  return metric ? withMetric(receipt, value.impact, { item, train, name }) : receipt;
}

async function writeReceipt(path: string, method: string, value: Data, body: Data, subject?: Data, actor?: Data): Promise<Receipt> {
  const item = value.item?.id ?? body.itemId ?? (body.target?.type === 'item' ? body.target.id : undefined)
    ?? path.match(/^\/items\/([^/]+)/)?.[1];
  const title = value.item?.name ?? subject?.name ?? body.name ?? '需求';
  const train = value.train?.train ?? path.match(/(?:calendar\/trains|trains)\/([^/]+)/)?.[1];
  const has = (key: string) => Object.hasOwn(body, key);
  const busy = '#people/availability';
  const gap = (value: string) => /[A-Za-z0-9]$/.test(value) ? ' ' : '';
  const period = (from: string, to: string) => dateSpan(from, to);
  let text = '';
  let href = item ? '#items/' + encodeURIComponent(item) : train ? trainHref(train) : undefined;
  let destination = item ? '看需求' : train ? '看 ' + train : undefined;
  let excluded: string[] | undefined;
  let actionTrain = train;
  let showMetric = true;
  let tail = '';
  if (path === '/items') text = '已录入老工作 ' + title + '，承诺双月版本';
  else if (path.endsWith('/status')) {
    if (body.status === '退回') {
      text = '已退回产品补充：' + title + '，' + (value.item?.proposer ?? subject?.proposer ?? '提出人') + '会收到通知';
      showMetric = false;
    } else text = '已把' + title + '改为' + body.status + (body.status === '进行中' && body.startDate ? '，实际开工 ' + date(body.startDate) : '');
  } else if (path.endsWith('/remaining')) text = '已把' + title + gap(title) + '的剩余天数改为开发 ' + body.devDaysEach + ' 天、测试 ' + body.testDaysEach + ' 天';
  else if (path.endsWith('/acceptance')) {
    text = '已登记 ' + title + ' 验收通过（' + date(body.date) + (body.reportNo ? '，报告 ' + body.reportNo : '') + '）';
  } else if (path.endsWith('/boarding')) {
    text = body.boarded ? '已记 ' + title + ' 上 ' + train : '已记 ' + title + ' 本班未上车，下一候选 ' + (body.nextTrain ?? '暂无');
    href = undefined;
  } else if (path.endsWith('/report')) { text = '已补填 ' + train + ' 的发布报告'; href = undefined; showMetric = false; }
  else if (path === '/queue/yield') {
    const [first, second] = value.trials;
    text = '已让 ' + subject?.name + ' 让路：' + subject?.inserted + '承诺 ' + first.train + '，' + subject?.name + '改为 ' + second.train;
    excluded = [body.insertItemId, body.yieldItemId];
    actionTrain = first.train;
    href = trainHref(first.train); destination = '看 ' + first.train;
  } else if (path === '/buffer/use') {
    text = '已动用' + body.pool + '预留人手';
    try {
      const overview = await request('/overview');
      const entry = overview.trains.find((line: Data) => line.capacity?.[body.pool].days.some((day: Data) => day.date >= body.from && day.date <= body.to));
      if (entry) { href = trainHref(entry.train); destination = '看 ' + entry.train; }
    } catch { /* A destination lookup does not affect a completed write. */ }
  } else if (path === '/corrections') {
    const fields = Object.keys(body.fields ?? {}).map((key) => itemFieldLabels.get(key) ?? ({ from: '开始日期', to: '结束日期', personDays: '总人天' } as Data)[key] ?? key);
    text = '已更正 ' + (subject?.name ?? subject?.person ?? title) + ' 的' + fields.join('、'); href = undefined;
  } else if (path === '/trials/saved') { text = '已撤销保存的结果：' + (value.name ?? '未命名结果'); href = undefined; showMetric = false; }
  else if (path.startsWith('/calendar/trains/')) {
    text = calendarCaption(train, body);
  } else if (path.startsWith('/pool/people')) {
    const person = body.name ?? subject?.name ?? '人员';
    if (method === 'POST') {
      text = '已加 ' + person + '（' + shown(body.pool) + (body.joinDate ? '，' + date(body.joinDate) + '进组' : '') + '）';
      if (value.withheld?.length) text += '。' + withheldCaption(value.withheld, person);
    }
    else {
      text = personCaption(person, body, subject);
      if (has('roles')) showMetric = false;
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
    if (method === 'DELETE') text = '已删除 ' + (record.name || spaced(record.pool ?? '', shown(record.type))) + '，' + when;
    else {
      let perDay: number | undefined;
      try {
        const roster = await request('/pool?' + new URLSearchParams({ month: record.from.slice(0, 7) }));
        perDay = roster.parallel?.find((row: Data) => row.id === value.id)?.perDay;
      } catch { /* A completed write still gets a receipt. */ }
      text = record.type === '缓冲' ? '已设' + record.pool + '预留人手：' + when + (perDay == null ? '' : '，每天留 ' + perDay + ' 人')
        : (method === 'POST' ? '已加需求外的工作：' : '已改需求外的工作：') + spaced(record.pool ?? '', shown(record.type)) + '，' + when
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
    if ((value.item?.status ?? subject?.status) === '退回' && actor?.roles.includes('产品')) tail = '开发经理会决定要不要改回排队。';
  }
  const output = { text: text + '。', item, href, destination };
  const formatted = showMetric ? await withMetric(output, value.impact, { item, train: actionTrain, exclude: excluded, name: title }) : output;
  return { ...formatted, text: formatted.text + tail };
}

function EditForm({ env, path, method = 'POST', fields, title = '保存', disabled, children, tail, preview = false, afterSave, previewDetails, cancel, receipt, subject, validateAfterFields = false, onError, errorText, quietImpact, ownImpact, ownNotices }: {
  env: Env; path: string; method?: string; fields: (form: FormData) => Data; title?: string;
  disabled?: boolean; children: ComponentChildren; preview?: boolean;
  /** 放在预览下面、底栏上面的格子（改对应表的“原因（必填）”，原型 v11-levels.html）。 */
  tail?: ComponentChildren;
  subject?: Data;
  receipt?: (result: Data, body: Data) => Receipt | Promise<Receipt>;
  afterSave?: (result: Data, body: Data) => void;
  previewDetails?: (result: Data, body: Data) => ComponentChildren;
  cancel?: boolean;
  validateAfterFields?: boolean;
  onError?: (message: string) => void;
  /** 换掉通用的出错一句（如纳入的 409，5.25 节）；返回 undefined 的照旧。 */
  errorText?: (error: unknown) => string | undefined;
  /** 影响为空时不写“没有影响”：预览块自己写了“建好以后”的（建池，5.30 节）。 */
  quietImpact?: boolean;
  /** 预览块自己按人写了人力和通知的（名单的抽屉，W-31），不再接 1.0.0 的余量表。 */
  ownImpact?: boolean;
  /** 预览块自己写了“通知”块的；别的写操作的预览在最后补一块“通知 · N 人，每人一条”或“不发通知”（5.23 节）。 */
  ownNotices?: boolean;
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
    } catch (error) { const text = errorText?.(error) ?? errorString(error); setError(text); onError?.(text); }
    finally { setBusy(false); }
  };
  const previewBlock = previewResult && <>{previewDetails?.(previewResult.value, previewResult.body)}{!ownImpact && <Impact env={env} value={previewResult.value.impact} quiet={!!previewDetails || quietImpact}/>}
    {!ownImpact && !ownNotices && Array.isArray(previewResult.value.notices) && <div class="pv"><NoticeBlock notices={previewResult.value.notices}/></div>}</>;
  return <form noValidate={validateAfterFields} onSubmit={(event) => {
    event.preventDefault();
    if (disabled || busy) return;
    const isPreview = (event as SubmitEvent).submitter?.getAttribute('value') === 'preview';
    void submit(event.currentTarget, isPreview);
  }}>
    <div class="form-grid">{children}</div>
    {/* 抽屉里预览放在底栏上面（原型的 .pv 都在 .foot 前）；不是抽屉的照旧放按钮下面 */}
    {cancel && previewBlock}
    {tail}
    {!disabled && <div class={cancel ? "toolbar drawer-footer" : "toolbar"}>{cancel && <button type="button" onClick={() => env.drawer(null)}>取消</button>}{preview && <button value="preview" formNoValidate={!!previewDetails} aria-busy={busy}>预览影响</button>}
      <button class="primary" aria-busy={busy}>{title}</button></div>}
    {error && <p class="alert error" role="alert">{error}</p>}
    {!cancel && previewBlock}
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
      <h1>还空：{headcount('开发')}，{headcount('测试')}</h1>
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
            {result.margin === 0 && <span class="sub warn block">没有余量{next && `：晚一天开工就到 ${next.train}`}</span>}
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
  env.drawer(<><h2 class="drawer-title">提需求</h2><p class="sub">提了就进排队表。开发组长、测试经理估算以后，开发经理在<Term name="排序会"/>上确认排期。</p>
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
const proposedTrainText = (result?: Data) => result?.feasible ? `预计赶得上 ${result.train ?? '超出日历范围'}` : '排不下';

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
          <span>{group.trial || group.pending ? '试算完成' : '预计完成'}</span><span>{group.trial || group.pending ? '试算上车' : '上车'}</span></div>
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
      {!!wait.length && <>浅色是等测试，不占人。</>}</p></>;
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
    <label class="inline"><input type="checkbox" checked={overlay} onChange={(event) => setOverlay(event.currentTarget.checked)}/>显示试算</label>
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
        .map((type) => <option key={type}>{type}</option>)}</select><small>缓冲由开发经理登记。</small></label>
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

/** 日历参数页下面的“公共工作分摊”（页面本身在 calendar-page.tsx）。 */
export function CalendarShares({ env, value }: { env: Env; value: Data }) {
  const pools = useResource('/pools', env, true);
  return !!value.shared?.length && <Panel title="公共工作分摊"><Table headings={['班次', '类别', '填报总人天', '各组分担', '实际扣减']} rows={value.shared
    .filter((row: Data) => row.budget || row.charged).map((row: Data) => [row.train, row.category, humanNumber(row.budget / 100),
      Object.entries(row.totals as Record<string, number>).filter(([, amount]) => amount).map(([id, amount]) =>
        `${pools.value?.pools.find((pool: Data) => pool.id === id)?.name ?? id} ${humanNumber(amount / 100)}`).join('、'),
      row.unallocated ? `${humanNumber(row.unallocated / 100)} 人天待分摊` : row.budget === row.charged ? humanNumber(row.charged / 100)
        : `${humanNumber(row.charged / 100)} · 比填的总数${row.charged > row.budget ? '多' : '少'} ${humanNumber(Math.abs(row.charged - row.budget) / 100)} 人天`])}/></Panel>;
}

function Identity({ env, people: available, onSelected }: { env: Env; people?: Data[]; onSelected: (person: Data) => void }) {
  const roster = useResource(available ? undefined : '/people', { asOf: '', stamp: env.stamp });
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const people = (available ?? roster.value?.people) as Data[] | undefined;
  if (!people) return <><h2>选身份</h2><Loading error={roster.error}/></>;
  if (!people.length) return <><h2>选身份</h2><p>先导入人员表。</p><a class="button" href="#settings/transfer" onClick={() => env.drawer(null)}>打开导入页</a></>;
  const groups = identityGroups(people, search);
  const pick = async (person: Data) => {
    setError('');
    try { const value = await send('/session', { id: person.id }); onSelected(value.user); }
    catch (error) { setError(errorString(error)); }
  };
  return <><h2>选身份</h2><p class="muted">不设密码。身份用于留痕，请选你自己。</p>
    <input class="identity-search" type="search" aria-label="搜索姓名或工号" placeholder="搜索姓名或工号" value={search} autoFocus onInput={(event) => setSearch(event.currentTarget.value)}/>
    {groups.length ? groups.map((group) => <div key={group.name} class="identity-group"><div class="group-h">{group.name}</div>
      {group.rows.map((person) => <button key={person.id} type="button" class={`identity-row${person.id === env.actor?.id ? ' on' : ''}`} onClick={() => void pick(person)}>
        <span class="title">{person.name}</span><span class="sub">{[person.empNo, person.roles?.join('、'), person.level != null && `${person.level} 级`].filter(Boolean).join(' · ')}</span></button>)}</div>)
      : <p class="sec-note">没有叫“{search.trim()}”的人。换个姓名或工号试试。</p>}
    {error && <p class="alert error">{error}</p>}</>;
}

function PageTabs({ current, tabs }: { current: string; tabs: [string, string, string][] }) {
  return <div class="page-tabs" aria-label="页面切换">{tabs.map(([id, label, href]) =>
    <a key={id} href={href} aria-current={id === current ? 'page' : undefined}>{label}</a>)}</div>;
}

/** 改对应表的抽屉（5 级，5.27 节，W-05）：改了的格子写“原来 N 级”；预览列出等级会变的人和“还会怎样”。 */
function RoleLevelsDrawer({ env, levels, admins }: { env: Env; levels: Record<string, number>; admins: Data[] }) {
  const accounts = unified(env.session);
  const [next, setNext] = useState(levels);
  const rows = roleLevelRows(next).filter(({ role }) => !(accounts && role === '管理员'));
  return <><h2>改角色和等级的对应表</h2><p class="sub">对所有有这个角色的人生效。只改某个人，去名单。</p>
    {/* 原因必填（D-110），放在预览下面；看预览不要求先填（“预览影响”不校验），保存时才要（2026-12-17 架构师补定） */}
    <EditForm env={env} path="/role-levels" method="PUT" preview cancel title="保存对应表" fields={(form) => ({ roleLevels: next, reason: str(form, 'reason') })}
      tail={<div class="field"><label for="levels-reason">原因（必填）</label><input id="levels-reason" name="reason" required placeholder="例：试点期间组长不排序"/></div>}
      previewDetails={(value) => <div class="pv"><div class="pv-h">保存以后，{value.levelChanges.length} 个人的等级会变</div>
        {value.levelChanges.length > 0 && <table class="tbl sm"><thead><tr><th>人</th><th>角色</th><th>现在</th><th>改后</th></tr></thead><tbody>
          {value.levelChanges.map((row: Data) => <tr key={row.id}><td>{row.name}</td><td>{row.roles.join('、')}</td><td>{row.now} 级</td><td class="warn">{row.after} 级</td></tr>)}</tbody></table>}
        {value.consequences.length > 0 && <><div class="pv-h">还会怎样</div><ul>{value.consequences.map((line: string) => <li key={line}>{line}</li>)}</ul></>}
        <NoticeBlock notices={value.notices}/></div>} ownNotices
      receipt={(value) => ({ text: roleLevelReceipt(levels, value.roleLevels ?? next, value.levelChanges), href: '#settings/changes', destination: '看改动记录' })}>
      <table class="tbl sm"><thead><tr><th>角色</th><th>等级</th><th/></tr></thead><tbody>
        {rows.map(({ role, level }) => <tr key={role}><td>{role}</td><td><select aria-label={`${role}的等级`} value={String(level)} class={level !== levels[role] ? 'on' : undefined}
          onChange={(event) => setNext((current) => ({ ...current, [role]: Number(event.currentTarget.value) }))}>
          {(accounts ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4, 5]).map((option) => <option key={option} value={option}>{option} 级</option>)}</select></td>
          <td class="warn">{level !== levels[role] ? `原来 ${levels[role]} 级` : ''}</td></tr>)}
        {accounts && <tr><td>管理员（配置）</td><td>5 级</td><td class="faint">{admins.some((admin) => admin.name) ? adminsLine(admins.filter((admin) => admin.name)) + ' · ' : ''}由服务器配置给，找运维改</td></tr>}
      </tbody></table>
      {accounts && <p class="faint">管理员以外的角色最高 4 级。</p>}</EditForm></>;
}

/** 设置 · 角色和等级（5.22、5.27 节）：对应表、每级能做什么、找运维的事、分自己的和别人的；都从 GET /permissions 取。 */
function RoleLevelsPage({ env, focus }: { env: Env; focus?: string }) {
  const { value, error } = useResource('/role-levels', env);
  const permissions = useResource('/permissions', env);
  if (!value || !permissions.value) return <Loading error={error || permissions.error}/>;
  const table = permissions.value as Permissions;
  const me = env.actor?.level;
  // 统一账号模式：管理员一行写配置给的人；其余只能选 0～4；5 级另有“待批的申请”（5.22 节，D-166）
  const accounts = unified(env.session);
  const head = env.actor ? heads.roleLevels(table, env.actor.level, accounts) : '';
  const edit = () => env.runLevel(5, (active) => active.drawer(<RoleLevelsDrawer key={value.dataVersion} env={active} levels={value.roleLevels} admins={value.admins ?? []}/>));
  return <><p class="verdict">{roleLevelsConclusion(value.roleLevels, me ?? 0)}</p><Section title="角色和等级" receipt="levels" right={canLevel(env, 5) && <button type="button" class="primary" onClick={edit}>改对应表</button>}>
    <p class="sub">这张表对所有人生效；只改某个人，<a class="link" href="#people/roster">去名单</a>。</p>
    {head && <p class="perm">{head}</p>}
    <Table headings={['角色', '等级', '名单里有']} rows={levelRows(table, accounts, value.admins ?? []).map((row) => [row.roles, <span class="lvtag">{row.level} 级</span>, row.people])}/>
    <p class="faint">{levelNote(accounts, env.session?.approveFromLevel)}</p></Section>
  {accounts && env.session?.admin && !env.asOf && <JoinRequests env={env} levels={value.roleLevels} threshold={env.session.approveFromLevel} focus={focus === 'join'}/>}
  <Section title="每级能做什么" right={<span class="faint">高一级包含低一级的全部</span>}>
    <Table headings={['等级', '角色', '能做什么']} rows={levelCanRows(table, accounts, me).map((row) => [
      <span class="nowrap"><span class="lvtag">{row.level} 级</span> {row.name}{row.me && <span class="lbl me">你</span>}</span>, row.roles, <>{row.tag && <b class="what-tag">{row.tag}</b>}{row.can}</>])}/></Section>
  <Section title="找运维的事" right={<span class="faint">不在网页上，不按等级</span>}><p class="perm">{opsLine(accounts)}</p></Section>
  <Section title="分自己的和别人的">
    <Table headings={['事情', '自己的', '别人的', '“自己的”指']} rows={ownOtherRows(table).map((row) => [row.what, row.own, row.other, row.means])}/>
    <p class="faint">没权限的按钮不显示；入口藏起来的地方，块头写一句要几级、哪些角色、你现在几级。</p></Section></>;
}

const humanNumber = (value?: number | null) => value == null ? '—' : new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(value);
const peopleAmount = (values: (number | null)[]) => values.map((value) => amount(value)).join(' → ');
export const canLevel = (env: Env, level: number) => !env.asOf && (!env.actor || env.actor.level >= level);
const itemLinkV2 = (id: string) => `#items/${encodeURIComponent(id)}`;
/** 第二版的空格子留空，不写“—”（5.12 节）。 */
const blank = (value: unknown) => value == null || value === '' ? '' : Array.isArray(value) ? value.join('、') : String(value);

export function LevelButton({ env, level, action, children, primary = false }: {
  env: Env; level: number; action: (env: Env) => void; children: ComponentChildren; primary?: boolean;
}) {
  return canLevel(env, level) ? <button type="button" class={primary ? 'primary' : undefined} onClick={() => env.runLevel(level, action)}>{children}</button> : null;
}

function V2Promise({ item }: { item: Data }) {
  if (!item.withTrain || item.committedTrain === '双月版本') return <span>{item.committedTrain ?? '不随火车发布'}</span>;
  const line = promiseLine(item);
  return <><span class={line.bad ? 'negative' : ''}>{line.heading}</span>{line.gap && <span class="warn">{line.heading && ' · '}{line.gap}</span>}</>;
}

function V2CardForm({ env, item }: { env: Env; item?: Data }) {
  // 提需求、改需求卡同一张表（5.14 节，D-164）：藏起来的项只藏不卸载，值留着；期望上线日只有一个框、一个值，固定日期时挪到理由下面。
  const [urgency, setUrgency] = useState<string>(item?.urgency ?? '普通');
  const [expected, setExpected] = useState<string>(item?.expectedRelease ?? '');
  const [open, setOpen] = useState(() => cardForm(item?.urgency ?? '普通', item).open);
  const shape = cardForm(urgency);
  const expectedField = <label class="card-expected"><span class={shape.fixed ? 'req' : ''}>期望上线日</span>
    <input name="expectedRelease" type="date" value={expected} required={shape.fixed} onInput={(event) => setExpected(event.currentTarget.value)}/></label>;
  const showError = (message: string) => {
    const field = cardErrorField(message);
    if (cardMoreField(field) && !(field === 'expectedRelease' && shape.fixed)) setOpen(true);
    requestAnimationFrame(() => { const input = document.querySelector<HTMLInputElement>(`.card-form [name="${field}"]`); input?.scrollIntoView({ block: 'center' }); input?.focus({ preventScroll: true }); });
  };
  return <div class="card-form"><h2>{item ? '改需求卡' : '提需求'}</h2><EditForm env={env} path={item ? `/items/${item.id}` : '/items'} method={item ? 'PATCH' : 'POST'} onError={showError}
    fields={(form) => cardBody({ name: str(form, 'name'), type: str(form, 'type'), totalPersonDays: number(form, 'totalPersonDays'), urgencyReason: str(form, 'urgencyReason'),
      expectedRelease: str(form, 'expectedRelease'), earliestStart: str(form, 'earliestStart'), dependencyReady: str(form, 'dependencyReady'), dependency: str(form, 'dependency'), note: str(form, 'note') }, str(form, 'urgency'))}
    receipt={async (value) => {
      if (item) return poolReceipt(`已改 ${item.name} 的需求卡${item.decision === '退回' && env.actor?.roles.includes('产品') ? '。开发经理会决定要不要改回排队' : ''}`, value, { item: item.id, name: item.name });
      const queue = await request('/queue').catch(() => undefined);
      const rank = (queue?.waiting ?? []).findIndex((row: Data) => row.id === value.item?.id);
      return { text: `已提交${rank >= 0 ? `，排在第 ${rank + 1}` : ''}。排序会上定接不接。`, href: '#queue', destination: '看排序会' };
    }} cancel title={item ? '保存' : '提交'}>
    <label><span class="req">名称</span><input name="name" defaultValue={item?.name} placeholder="一句话说清楚要什么" required/></label>
    <label><span class="req">总工作量（人天）</span><input name="totalPersonDays" class="num w160" type="number" min="0.01" step="0.01" placeholder="如 20" defaultValue={item?.totalPersonDays} required/>
      <span class="faint field-hint">填预计总人天。哪个组做、投入几个人，确认排期时或之后再定。</span></label>
    <div class="two auto"><Choice label="类型" name="type" values={['需求', '专项', '穿刺']} value={item?.type ?? '需求'}/>
      <Choice label="紧急程度" name="urgency" values={['普通', '紧急', '固定日期', '技术改进']} value={urgency} onChange={setUrgency}/></div>
    <label hidden={!shape.reason}><span class="req">理由</span><input name="urgencyReason" defaultValue={item?.urgencyReason} placeholder={shape.reasonHint} required={shape.reason}/></label>
    {shape.fixed && expectedField}
    <button type="button" class="link fold" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起 ▴' : '更多 ▾'}　{shape.more}</button>
    <div class="card-more" hidden={!open}>
      <div class="two">{!shape.fixed && expectedField}
        <label>最早可开工<input name="earliestStart" type="date" defaultValue={item?.earliestStart}/><span class="faint field-hint">不填就是今天</span></label></div>
      <div class="two"><label>依赖<input name="dependency" defaultValue={item?.dependency} placeholder="依赖哪个团队、哪件事"/></label>
        <label>依赖就绪日期<input name="dependencyReady" type="date" defaultValue={item?.dependencyReady}/></label></div>
      <label>备注<input name="note" defaultValue={item?.note}/></label></div>
  </EditForm></div>;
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
    {estimate && <div role="status"><p>{estimate.finish ? `按各开发组还可安排的人手粗算：约 ${day(estimate.finish)}做完，${estimate.train ? `约 ${estimate.train}` : '超出日历范围'}`
      : '按各开发组还可安排的人手粗算：在日历范围内排不下'}</p><p>{estimate.advice}</p></div>}{error && <p class="alert error">{error}</p>}</>;
}

function V2Recommit({ env, item }: { env: Env; item: Data }) {
  const calendar = useResource('/calendar', env, true);
  const [withTrain, setWithTrain] = useState(!!item.withTrain);
  return <><h2>改承诺</h2><p><V2Promise item={item}/></p><EditForm env={env} path={`/items/${item.id}/recommit`} preview cancel
    fields={(form) => ({ withTrain, committedTrain: withTrain ? str(form, 'train') : null, reason: str(form, 'reason') })}
    receipt={(value, body) => poolReceipt(`已把 ${item.name} 的承诺改为 ${body.withTrain ? body.committedTrain : '不随火车'}`, value, { item: item.id, name: item.name })}>
    <label><input type="checkbox" checked={withTrain} onChange={(event) => setWithTrain(event.currentTarget.checked)}/>随火车发布</label>
    {withTrain && <label>承诺班次<Select name="train" initial={item.committedTrain} required><option value="">选择班次</option>
      {calendar.value?.trains.filter((train: Data) => train.depart && !train.problem).map((train: Data) => <option key={train.train}>{train.train}</option>)}
    </Select></label>}<label>原因<input name="reason"/></label>
  </EditForm></>;
}

function V2Disposition({ env, item, action, label }: { env: Env; item: Data; action: string; label: string }) {
  return <><h2>{label}</h2><p>{item.name}</p><EditForm env={env} path={`/items/${item.id}/${action}`} title={label} cancel
    fields={(form) => ({ reason: str(form, 'reason') })} receipt={(value) => {
      const board = { href: '#items', destination: '看需求看板' };
      if (action === 'reject') return { text: `已退回产品补充：${item.name}，${item.proposer}会收到通知。` };
      if (action === 'track') return { text: `已把 ${item.name} 改为只跟踪，不排期。`, ...board };
      if (action === 'close') return { text: `已不再跟踪 ${item.name}。`, ...board };
      if (action === 'cancel') return poolReceipt(`已取消 ${item.name}`, value, { item: item.id, name: item.name, ...board });
      return poolReceipt(`已${label} ${item.name}`, value, { item: item.id, name: item.name, href: itemLinkV2(item.id), destination: '看需求' });
    }}>
    {(action === 'reject' || action === 'cancel') && <label>原因<input name="reason" required/></label>}
  </EditForm></>;
}

const rowKey = (row: Data) => row.id ?? row.key;
const phasePool = (phase: string) => phase === '设计' ? 'SE' : phase === '测试' ? '测试' : '开发';

export function V2AssignDrawer({ env, item, accept = false, legacy = false, focus }: { env: Env; item: Data; accept?: boolean; legacy?: boolean; focus?: string }) {
  const [rows, setRows] = useState<Data[]>(() => (item.assignments ?? []).map((row: Data) => ({ ...row, pool: row.poolId, ...row.id === focus ? { confirmed: true } : {} })));
  const [removed, setRemoved] = useState<string[]>([]);
  const [dirty, setDirty] = useState<string[]>(focus ? [focus] : []);
  const [remainingDirty, setRemainingDirty] = useState<string[]>([]);
  const [changedConditions, setChangedConditions] = useState<Record<string, string[]>>({});
  const [index, setIndex] = useState(1);
  const [withTrain, setWithTrain] = useState(item.withTrain ?? true);
  const [chosenTrain, setChosenTrain] = useState<string | undefined>(legacy ? '双月版本' : accept ? undefined : item.committedTrain);
  const [reason, setReason] = useState(accept ? `${day(env.today)}排序会确认排期` : '');
  const [reasonError, setReasonError] = useState('');
  const [preconditions, setConditions] = useState(item.preconditions ?? '');
  const [result, setResult] = useState<Data>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string[]>(focus ? [focus] : []);
  const [ifs, setIfs] = useState(false);
  // 改了任何一格、新的试算还没回来时，顶上的结论写“正在重算……”（5.15 节，D-164）。
  const [pending, setPending] = useState(!legacy);
  const revision = useRef(0);
  const reasonBox = useRef<HTMLInputElement>(null);
  const pools = useResource('/pools', env, true);
  const people = useResource('/people', env, true);
  const calendar = useResource('/calendar', env, true);
  // 等谁确认：组长不到 3 级的换成能确认的人（R-14，取人同 5.31 节“看的人不到 3 级”）
  const permissions = useResource(!legacy && !focus ? '/permissions' : undefined, env, true);
  const finder = permissions.value ? assignFinder(permissions.value, people.value?.people ?? []) : undefined;
  const saved = useResource(env.actor && !legacy ? '/trials/saved' : undefined, env, true);
  const history = useResource(accept && item.id ? `/items/${encodeURIComponent(item.id)}` : undefined, env, true);
  const trial = result?.result ?? result?.trial;
  const capacity = useResource(trial?.train ? `/capacity?train=${encodeURIComponent(trial.train)}&level=pool` : intentsOf(rows).length ? '/capacity?level=pool' : undefined, env, true);
  const poolList: Data[] = pools.value?.pools ?? [];
  const trainOptions: Data[] = (calendar.value?.trains ?? []).filter((train: Data) => train.depart && !train.problem && train.seal >= (env.today ?? ''));
  // 预填、提示、顶上的结论用同一个计数（trialIdle）：配合测试、截止侧不限、已取消的不算。
  const idle = trialIdle(rows, poolList);
  const hint = promiseHint(trial, idle.count, trainOptions.map((train) => train.train), accept && withTrain);
  const committedTrain = chosenTrain ?? hint.suggested;
  const calendarDays = calendar.value ? new Workdays(calendar.value.config).days : [];
  const block = trialBlock(result, rows, capacity.value, { verb: focus ? '分配以后' : accept ? '确认排期以后' : '分配以后', committed: withTrain ? committedTrain || item.committedTrain : undefined,
    pools: poolList, withTrain, seal: { request: payload('trial').assignments, saved: item.assignments, removed, pools: poolList, trains: calendar.value?.trains, workdays: calendarDays } });
  const mine = (saved.value?.trials ?? []).filter((entry: Data) => entry.owner === env.actor?.id && entry.input?.itemId === item.id);
  const savedAt = (id: string) => stamp(history.value?.history.find((entry: Data) => entry.kind === 'trial.save' && entry.payload?.trialId === id)?.at);
  const invalidate = () => { revision.current++; setPending(true); };
  const update = (key: string, fields: Data) => {
    setRows((values) => values.map((row) => rowKey(row) === key ? { ...row, ...fields } : row));
    setDirty((keys) => keys.includes(key) ? keys : [...keys, key]);
    if (Object.hasOwn(fields, 'remaining')) setRemainingDirty((keys) => keys.includes(key) ? keys : [...keys, key]);
    const labels: Record<string, string> = { named: '指定的人', owner: '负责人', side: '赶哪个封版', manualStart: '最早开始', predecessors: '要先做完的', follows: '跟的测试', span: '配合多久' };
    const changed = Object.keys(fields).filter((field) => field in labels).map((field) => labels[field]);
    if (changed.length) setChangedConditions((previous) => ({ ...previous, [key]: [...new Set([...previous[key] ?? [], ...changed])] }));
    invalidate();
  };
  // 在“＋ 再加一个池”里选了一项，菜单收起，焦点落到新行的“池”下拉，从新行接着往下填（复检 6 第 1 条）。
  const [focusRow, setFocusRow] = useState<string>();
  useEffect(() => {
    if (!focusRow) return;
    document.querySelector<HTMLElement>(`.drawer [data-row="${focusRow}"] select[aria-label="组"]`)?.focus();
    setFocusRow(undefined);
  }, [focusRow]);
  const add = (phase: string, extra: Data = {}) => {
    const key = `new-${index}`;
    setRows((values) => [...values, { key, phase, pct: 100, confirmed: false, span: '全程', ...extra }]);
    setDirty((keys) => [...keys, key]);
    setIndex((n) => n + 2);
    invalidate();
    return key;
  };
  const remove = (row: Data) => {
    setRows((values) => values.filter((value) => rowKey(value) !== rowKey(row)));
    if (row.id) setRemoved((values) => [...values, row.id]);
    invalidate();
  };
  const phases = ['设计', '开发', '测试'];
  const togglePhase = (phase: string) => {
    const present = rows.filter((row) => row.phase === phase || phase === '测试' && row.phase === '配合测试');
    if (present.length) { present.filter((row) => !row.actualStart && !row.forecast?.finished).forEach(remove); return; }
    const key = add(phase);
    if (phase === '测试') {
      const follow = `new-${index + 1}`;
      setRows((values) => [...values, { key: follow, phase: '配合测试', pct: 100, confirmed: false, span: '全程', follows: [key] }]);
      setDirty((keys) => [...keys, follow]);
    }
  };
  function payload(mode: string) {
    const submitted = rows.filter((row) => !row.forecast?.finished && (!row.actualStart || !accept) && (accept || legacy || dirty.includes(rowKey(row))));
    const chosen = mode === 'force' ? submitted.map((row) => ({ ...row, confirmed: true })) : submitted;
    return { itemId: item.id, withTrain, committedTrain, preconditions, reason, remove: removed,
      assignments: chosen.map(({ id, key, phase, pool, people, pct, personDays, side, confirmed, named, owner, predecessors,
        follows, span, manualStart, remaining }: Data) => ({ id, key, phase, pool: pool ?? null, people: people ?? null, pct, personDays: personDays ?? null,
        side, confirmed: mode === 'trial' || mode === 'saved' ? !!confirmed && !!pool && !!people && (personDays > 0 || phase === '配合测试' && follows?.length > 0) : confirmed,
        named: named ?? [], owner: owner ?? null, predecessors, follows, span, manualStart: manualStart ?? null,
        ...remainingField(remaining, remainingDirty.includes(id ?? key), legacy) })) };
  }
  async function execute(mode: 'trial' | 'saved' | 'write' | 'force', active = env, form?: FormData) {
    const requested = revision.current;
    if ((mode === 'write' && !accept && !legacy && block?.train && item.train && block.train !== item.train || mode === 'force') && !reason.trim()) {
      setReasonError(mode === 'force' ? '仍然安排要写原因' : `预计班次从 ${item.train} 变成 ${block?.train}，要写原因`);
      reasonBox.current?.scrollIntoView({ block: 'center' }); reasonBox.current?.focus(); return;
    }
    setBusy(true); setError(''); setReasonError('');
    try {
      const body = payload(mode);
      if (mode === 'trial' || mode === 'saved') {
        const response = await send(mode === 'trial' ? '/trials' : '/trials/saved', { ...body, baseVersion: active.version, variants: true });
        if (revision.current === requested) { setResult(response); if (mode === 'trial') setPending(false); }
        if (mode === 'saved') {
          const result = response.result ?? response;
          active.refresh({ text: `已保存这次结果：${item.name ?? result.name ?? '未命名结果'}${result.trial?.train ? `，预计赶得上 ${result.trial.train}` : ''}。`,
            href: item.id ? itemLinkV2(item.id) : undefined, destination: '看需求' });
        }
      } else {
        const core = legacy ? '/items' : `/items/${item.id}/${accept ? 'accept' : 'assignments'}`;
        const fields = legacy && form ? { legacy: true, name: str(form, 'name'), type: str(form, 'type'), status: str(form, 'status'),
          totalPersonDays: number(form, 'totalPersonDays'), startDate: str(form, 'startDate') } : {};
        const response = await send(`${core}${mode === 'force' ? '/force' : ''}`, { ...body, ...fields, baseVersion: active.version });
        const name = response.item?.name ?? item.name;
        const id = response.item?.id ?? item.id;
        const changed = body.assignments.filter((row: Data) => row.confirmed);
        const first = changed[0];
        const span = (row: Data) => { const spot = trial?.assignments?.find((entry: Data) => (entry.key ?? entry.id) === rowKey(row)); return spot ? daySpan(spot.from, spot.to) : ''; };
        const poolName = (row: Data) => poolList.find((pool) => pool.id === row.pool)?.name ?? '';
        const text = legacy ? '已录入老工作'
          : accept ? withTrain ? `已确认 ${name} 的排期，承诺 ${body.committedTrain}` : `已确认 ${name} 的排期，不随火车`
          : mode === 'force' ? `已安排 ${name} 的${first?.phase ?? '任务'}：${first ? [poolName(first), span(first)].filter(Boolean).join('，') : ''}，会超出`
          : changed.length && changed.every((row: Data) => row.phase === '配合测试') ? `已确认 ${name} 的配合测试`
          : changed.length === 1 ? `已分配 ${name} 的${first.phase}：${poolName(first)} ${first.people} 人${span(first) ? `，${span(first)}` : ''}`
          : `已分配 ${name} 的 ${body.assignments.length} 个任务`;
        const train = accept && withTrain ? body.committedTrain : undefined;
        const moved = train && (response.impact?.trains ?? []).find((row: Data) => row.train === train);
        const category = moved && (['se', 'dev', 'test'] as const).find((key) => moved[key]?.people?.[0] !== moved[key]?.people?.[1]);
        const flash = accept && train ? { accepted: { name, train }, ...category ? { people: { train, pool: ({ se: 'SE', dev: '开发', test: '测试' } as Record<string, string>)[category] } } : {} } : {};
        // 确认承接（5.31 节）：回执写谁占人、日子、还剩怎么变，不再接试算的数
        const focused = focus && body.assignments.find((row: Data) => row.id === focus);
        if (focused && focused.confirmed) {
          const names = (id: string) => people.value?.people.find((person: Data) => person.id === id)?.name ?? id;
          const spot = trial?.assignments?.find((entry: Data) => (entry.key ?? entry.id) === focus);
          active.refresh({ text: focusReceipt({ item, row: focused, pool: poolName(focused), placed: spot, cells: block?.cells ?? [], names,
            leader: names(poolList.find((pool) => pool.id === focused.pool)?.leader ?? '') || undefined }), href: itemLinkV2(id), destination: '看需求' }, response.impact);
          return;
        }
        // 接纳时留成意向的，回执接一句（W-72）
        const kept = accept ? intentReceipt(body.assignments, poolList, capacity.value, people.value?.people, { train, finder, me: active.actor?.id }) : '';
        // 接纳的回执链“看这条需求 →”，不出“看 27.04 →”；“看谁收到什么 →”照 5.23 节有人收通知时出（2026-12-17 架构师定）
        active.refresh({ ...await poolReceipt(kept ? `${text}。${kept.replace(/。$/, '')}` : text, response, { item: id, name, train,
          ...accept ? { href: itemLinkV2(id), destination: '看这条需求' }
            : legacy ? { href: itemLinkV2(id), destination: '看需求' } : mode === 'force' ? { href: '#people', destination: '看各组人手' }
            : train ? { href: trainHref(train), destination: `看 ${train}` } : { href: itemLinkV2(id), destination: '看需求' } }),
          ...flash }, response.impact);
      }
    } catch (error) {
      // 确认承接撞上别人先改（5.31 节）：换成新值，你切的“确认”留着，再看一遍
      if (focus && mode === 'write' && (error as Data)?.status === 409) {
        const latest = await request(`/items/${encodeURIComponent(item.id)}`).catch(() => undefined);
        const fresh = latest?.item?.assignments?.find((row: Data) => row.id === focus);
        if (fresh) { setRows((values) => values.map((row) => row.id === focus ? { ...fresh, pool: fresh.poolId, confirmed: true } : row)); invalidate(); }
        setError(focusConflict((error as Data).details?.conflicts));
      } else setError(errorString(error));
      if (mode === 'trial' && revision.current === requested) setPending(false);
    }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (legacy) return;
    const timer = setTimeout(() => void execute('trial'), 300);
    return () => clearTimeout(timer);
  }, [rows, withTrain]);
  const selected = item.id && !legacy;
  // 确认承接抽屉（5.31 节）：从首页或需求详情的“确认”打开，只显示那一段
  const focusRow0 = focus ? rows.find((row) => row.id === focus) : undefined;
  const focusPool = focusRow0 && poolList.find((pool) => pool.id === focusRow0.pool);
  const intentLine = !focus && !legacy ? intentHint(rows, poolList, accept ? '确认排期' : '分配', people.value?.people, finder, env.actor?.id) : '';
  // 意向的池的还剩取承诺的那一班，同回执（R-20）；没选承诺的取试算的班
  const cells = block ? [...block.cells, ...focus ? [] : intentCells(rows, poolList, capacity.value, { verb: accept ? '确认排期以后' : '分配以后',
    train: (withTrain && committedTrain) || trial?.train, shown: block.cells.map((cell) => cell.label) })] : [];
  const facts = accept ? [`${item.proposer ?? ''}提`, item.totalPersonDays != null && `估 ${amount(item.totalPersonDays)} 人天${(() => {
    const split = ['设计', '开发', '测试'].map((phase) => [phase, rows.filter((row) => row.phase === phase).reduce((sum, row) => sum + (row.personDays ?? 0), 0)] as const).filter(([, n]) => n > 0);
    return split.length ? `：${split.map(([phase, n]) => `${phase} ${amount(n)}`).join('、')}` : '';
  })()}`, item.earliestStart && `${day(item.earliestStart)}起可开工`, item.withTrain === false ? '不随火车' : '随火车发布'].filter(Boolean).join(' · ')
    : drawerFacts(item);
  const footer = legacy ? <span class="acts">{canLevel(env, 4) && <button class="primary" disabled={busy}>录入</button>}</span> : <>
    <span class="acts">{accept && canLevel(env, 3) && <>
      <button type="button" class="text" onClick={() => env.drawer(<V2Disposition env={env} item={item} action="reject" label="退回产品补充"/>)}>退回产品补充</button>
      <button type="button" class="text" onClick={() => env.drawer(<V2Disposition env={env} item={item} action="track" label="只跟踪"/>)}>只跟踪</button></>}
      {canLevel(env, 1) && mine.map((entry: Data) => <button key={entry.trialId} type="button" class="text" onClick={() => env.runLevel(1, async (active) => {
        const at = savedAt(entry.trialId);
        try { await send(`/trials/saved/${entry.trialId}`, { baseVersion: active.version, reason: '撤销我保存的结果' }, 'DELETE');
          active.refresh({ text: `已撤销保存的结果：${entry.name ?? item.name}${at ? `（${at}）` : ''}。` }); }
        catch (error) { setError(errorString(error)); }
      })}>撤销保存的结果{savedAt(entry.trialId) && `（${savedAt(entry.trialId)}）`}</button>)}</span>
    <span class="acts"><LevelButton env={env} level={1} action={(active) => void execute('saved', active)}>保存这次结果</LevelButton>
      {canLevel(env, 3) && <button class="primary" disabled={busy}>{accept ? '确认排期' : '分配'}</button>}</span></>;
  return <div class="assign-drawer"><form class="drawer-form" onSubmit={(event) => { event.preventDefault(); const data = record(event.currentTarget); env.runLevel(legacy ? 4 : 3, (active) => void execute('write', active, data)); }}>
    <div class="drawer-body">
      <h2 class="drawer-title">{focusRow0 ? focusTitle(item, focusRow0) : <>{legacy ? '录老工作' : accept ? '确认排期' : '分配'}{selected && ` ${item.name}`}</>}</h2>
      {selected && <p class="muted num">{facts}</p>}
      {!legacy && (() => { const head = trialHead(block, pending);
        // 试算结论固定在抽屉顶上，往下滚时不动；依据不完整、预计延期也在这一条里（整个抽屉只这一处写预计延期）。
        return <div class={`verdbar num${head.pending ? ' busy' : ''}`} aria-live="polite"><div class="vb-line"><span class="muted">算出来</span>
          {head.estimate && <b class={head.tone || undefined}>{head.estimate}</b>}<span class={head.pending ? 'faint' : head.bad ? 'bad' : ''}>{head.rest}{head.warn && <>：<span class="warn">{head.warn}</span></>}</span></div>
          {!head.pending && block?.delay && <p class="bad">{block.delay}{!accept && <> <LevelButton env={env} level={3} action={(active) => active.drawer(<V2Recommit env={active} item={item}/>)}>改承诺</LevelButton></>}</p>}
          {!head.pending && block?.incomplete && <p class="warn">{block.incomplete}</p>}</div>; })()}
      {[focusRow0 ? focusHint(item, focusPool?.name) : ''].filter(Boolean).map((line) =>
        <div key="hint" class="intent-hint"><b>{line.slice(0, line.indexOf('。') + 1)}</b>{line.slice(line.indexOf('。') + 1)}</div>)}
      {block && <>{cells.length > 0 && <div class="change num">{cells.map((cell) => <div key={cell.label}><div class="muted">{cell.label}</div>
        <div class="v" data-help={cell.tip}><s>{amount(cell.before)} →</s><span class={cell.tone}>{amount(cell.after)} 人</span></div>{cell.note && <div class="faint">{cell.note}</div>}</div>)}</div>}
        {block.variants.length > 0 && <details open={ifs} onToggle={(event) => setIfs(event.currentTarget.open)}><summary class="link">如果晚开工、少一个人…… {ifs ? '▴' : '▾'}</summary>
          <ul class="variants">{block.variants.map((line) => <li key={line}>{line}</li>)}</ul></details>}</>}
      {legacy && <div class="form-grid"><label>名称<input name="name" required/></label><input type="hidden" name="type" value="需求"/>
        <label>状态<select name="status"><option>已接纳</option><option>进行中</option><option>已完成</option><option>已取消</option></select></label>
        <label>总工作量（人天）<input type="number" min="0.01" step="0.01" name="totalPersonDays" required/></label>
        <label>开工日期<input type="date" name="startDate" defaultValue={env.today} required/></label><p>承诺班次 双月版本</p></div>}
      {accept && <><div class="lab2"><span>要哪几段</span><span class="faint">选了测试，配合测试跟着自动带上</span></div>
        <div class="seg multi">{phases.map((phase) => <button key={phase} type="button" class={rows.some((row) => row.phase === phase) ? 'on' : ''} onClick={() => togglePhase(phase)}>{phase}</button>)}</div></>}
      <div class="lab2"><span>谁来接（改了任何一格就重新算）</span></div>
      <div class="ar h"><span data-help="点阶段名看这一行的更多条件">阶段 ▾</span><span>组</span><span>人数 × 比例</span><span>人天</span><span/><span>日子</span></div>
      {rows.filter((row) => !focus || row.id === focus).map((row) => {
        const key = rowKey(row);
        const done = row.forecast?.finished;
        const started = !!row.actualStart && !done;
        const options = poolList.filter((pool) => pool.category === phasePool(row.phase) && !pool.pending);
        const pool = options.find((entry) => entry.id === row.pool);
        const members = (people.value?.people ?? []).filter((person: Data) => person.poolId === row.pool);
        const cell = trialCell(row, result);
        const expanded = open.includes(key);
        const free: string[] = trial?.assignments?.find((entry: Data) => (entry.key ?? entry.id) === key)?.candidates ?? [];
        const choices = members.filter((person: Data) => !free.length || free.includes(person.name) || row.named?.includes(person.id));
        const linked = rows.filter((line) => rowKey(line) !== key && (row.phase === '配合测试' ? line.phase === '测试' : line.phase !== '配合测试'));
        const name = (line: Data) => `${line.phase} · ${poolList.find((entry) => entry.id === line.pool)?.name ?? '还没定组'}`;
        const toggle = (list: string[] = [], value: string) => list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value];
        const fields = rowFields(row.phase, !!focus, pool?.source, started);
        return <div key={key} data-row={key} class={`ar${done ? ' done' : ''}`}>
          <button type="button" class="link phase" onClick={() => setOpen(expanded ? open.filter((entry) => entry !== key) : [...open, key])}>{row.phase} {expanded ? '▴' : '▾'}<span class="sub">更多条件{!expanded && changedConditions[key]?.length ? ` · 改过：${changedConditions[key].join('、')}` : ''}</span></button>
          {done || started ? <span>{pool?.name ?? row.poolName ?? '还没定组'}</span>
            : <select aria-label="组" value={pool ? row.pool : ''} onChange={(event) => { const next = options.find((entry) => entry.id === event.currentTarget.value);
              update(key, { pool: next?.id, side: row.side ?? next?.side, named: [], owner: null }); }}>
              <option value="">还没定组</option>{options.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select>}
          {done ? <span class="num">{row.people} × {row.pct}%</span> : <span class="xp num"><input aria-label="人数" type="number" min="1" value={row.people ?? ''}
            onInput={(event) => update(key, { people: event.currentTarget.valueAsNumber || null })}/>×<input aria-label="比例" class="p" type="number" min="10" max="100" step="10" value={row.pct}
            onInput={(event) => update(key, { pct: event.currentTarget.valueAsNumber || 100 })}/>%</span>}
          {row.phase === '配合测试' || done ? <span class="num">{row.phase === '配合测试' ? '' : amount(row.personDays)}</span>
            : started ? <div><input aria-label="剩余天数" placeholder="剩余天数" type="number" min="0" step="1" value={row.remaining ?? ''} onInput={(event) => update(key, { remaining: event.currentTarget.valueAsNumber })}/>
              {row.remaining != null && <div class="hint num">{remainingEffort(row.remaining, row.people ?? 1, row.pct ?? 100)}</div>}</div>
            : <input aria-label="人天" type="number" min="0.01" step="0.01" value={row.personDays ?? ''} onInput={(event) => update(key, { personDays: event.currentTarget.valueAsNumber || null })}/>}
          {done ? <span class="muted">已完成</span> : started ? <span class="muted">已开始</span> : legacy ? <span/>
            : <span class="seg"><button type="button" class={row.confirmed ? 'on' : ''} disabled={cell.bad && !row.confirmed} onClick={() => update(key, { confirmed: true })}>分配</button>
              <button type="button" class={row.confirmed ? '' : 'on'} onClick={() => update(key, { confirmed: false })}>等分配</button></span>}
          <span class={`res num${cell.bad ? ' bad' : ''}`}>{cell.text}{cell.bad && !accept && item.decision === '已接纳' && canLevel(env, 3) &&
            <button type="button" class="text bad" onClick={() => env.runLevel(3, (active) => void execute('force', active))}>仍然安排（会超出）</button>}</span>
          {expanded && <div class="more">
            {fields.named && pool?.source === '按成员' && <><span class="k">指定的人</span><span>{choices.map((person: Data) =>
              <button key={person.id} type="button" disabled={done} class={`chip${row.named?.includes(person.id) ? ' on' : ''}`}
                onClick={() => { const named = toggle(row.named, person.id); update(key, { named, owner: named.length && !named.includes(row.owner) ? named[0] : row.owner }); }}>{person.name}</button>)}
              {env.actor?.level >= 3 && !env.asOf && !legacy && row.id && canSwap(item.assignments.find((entry: Data) => entry.id === row.id) ?? row, pool) &&
                <button type="button" class="link" onClick={() => env.drawer(<SwapDrawer env={env} item={item} row={item.assignments.find((entry: Data) => entry.id === row.id)}/>)}>换人</button>}
              <span class="faint">只列这几天空着的；不选就由组长定</span></span></>}
            {fields.owner && <><span class="k">负责人</span><span><select disabled={done} value={row.owner ?? ''} onChange={(event) => update(key, { owner: event.currentTarget.value || null })}>
              <option value="">{pool ? `${people.value?.people.find((person: Data) => person.id === pool.leader)?.name ?? '组长'}（组长）` : '组长'}</option>
              {(row.named?.length ? members.filter((person: Data) => row.named.includes(person.id)) : members).map((person: Data) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></span></>}
            {fields.side && <><span class="k"><Term name="赶哪个封版"/></span><span class="seg">{['端侧', '云侧', '不限'].map((side) =>
              <button key={side} type="button" disabled={done || started} class={(row.side ?? pool?.side ?? '端侧') === side ? 'on' : ''} onClick={() => update(key, { side })}>{shown(side)}</button>)}</span>
              </>}
            {fields.manualStart && !done && <><span class="k">最早开始</span><span><input type="date" value={row.manualStart ?? ''} onInput={(event) => update(key, { manualStart: event.currentTarget.value || null })}/>
              {!row.manualStart && item.earliestStart && <span class="muted num"> {day(item.earliestStart)}（需求卡上写的）</span>}</span></>}
            <span class="k">{row.phase === '配合测试' ? '跟的测试' : '要先做完的'}</span><span>{linked.length ? linked.map((line) => {
              const field = row.phase === '配合测试' ? 'follows' : 'predecessors';
              return <button key={rowKey(line)} type="button" disabled={done || started} class={`chip${row[field]?.includes(rowKey(line)) ? ' on' : ''}`}
                onClick={() => update(key, { [field]: toggle(row[field], rowKey(line)) })}>{name(line)}</button>;
            }) : <span class="faint">没有别的任务</span>}</span>
            {row.phase === '配合测试' && <><span class="k">配合几天</span><span><input type="number" min="1" placeholder="全程" value={row.span === '全程' ? '' : row.span}
              onInput={(event) => update(key, { span: event.currentTarget.valueAsNumber || '全程' })}/></span></>}
            {!done && !started && <><span/><span><button type="button" class="text" onClick={() => remove(row)}>删这一行</button></span></>}
          </div>}
        </div>;
      })}
      {focusRow0?.confirmed && block && <div class="pv num"><div class="pv-h">确认以后</div><ul>{focusPreview({ item, row: focusRow0, cells: block.cells,
        names: (id) => people.value?.people.find((person: Data) => person.id === id)?.name ?? id, leader: focusPool?.leaderName }).map((line) => <li key={line}>{line}</li>)}</ul></div>}
      {intentLine && <div class="intent-hint"><b>{intentLine.slice(0, intentLine.indexOf('。') + 1)}</b>{intentLine.slice(intentLine.indexOf('。') + 1)}</div>}
      {!focus && <div class="add-row"><details class="menu more-menu"><summary>＋ 再加一个任务</summary><div class="menu-content">{['设计', '开发', '测试', '配合测试'].map((phase) =>
        <button key={phase} type="button" onClick={(event) => { setFocusRow(add(phase)); event.currentTarget.closest('details')?.removeAttribute('open'); }}>{phase}</button>)}</div></details></div>}
      {error && <p class="alert error" role="alert">{readable(error)}</p>}
      {accept && <>{(!item.withTrain || item.decision === '待接纳') && <label><input type="checkbox" checked={withTrain} onChange={(event) => { setWithTrain(event.currentTarget.checked); invalidate(); }}/>随火车发布</label>}
        {withTrain && <div class="field"><span class="field-name"><Term name="承诺"/>班次</span><span class="seg">{trainOptions.slice(0, 3).concat(trainOptions.slice(3).filter((train) => train.train === committedTrain)).map((train) =>
          <button key={train.train} type="button" class={committedTrain === train.train ? 'on' : ''} onClick={() => setChosenTrain(train.train)}>{train.train}</button>)}</span>
          {hint.hint && <p class="faint">{hint.hint}</p>}</div>}
        <label>承诺的前提<input value={preconditions} onInput={(event) => setConditions(event.currentTarget.value)}/></label></>}
      <label>原因<input ref={reasonBox} value={reason} onInput={(event) => { setReason(event.currentTarget.value); setReasonError(''); }}/></label>
      {reasonError && <p class="alert error" role="alert">{reasonError}</p>}
    </div>
    <div class="drawer-footer">{footer}</div>
  </form></div>;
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
      for (const field of ['actualPersonDays']) if (data[field] !== undefined) {
        if (data[field] === '') delete data[field]; else data[field] = number(form, field);
      }
      return data;
    }} receipt={(value, body) => {
      const name = item.name ?? row.itemName;
      const what = `${name} 的${row.phase}`;
      const when = daySpan(body.actualStart ?? row.actualStart, body.actualFinish);
      const text = action === 'start' ? `已点开始：${what} · ${daySpan(body.actualStart)}`
        : action === 'finish' ? `已点完成：${what} · ${day(body.actualFinish)}${body.actualPersonDays != null ? ` · 实际 ${amount(body.actualPersonDays)} 人天` : ''}`
          : action === 'actual' ? `已确认 ${what}实际 ${amount(body.actualPersonDays)} 人天`
            : `已更正 ${what}的实际日期 ${when}`;
      const here = location.hash.startsWith(`#items/${encodeURIComponent(row.itemId)}`);
      return poolReceipt(text, value, { item: row.itemId, name, metric: action !== 'actual', ...(here ? {} : { href: itemLinkV2(row.itemId), destination: `看 ${name}` }) });
    }}>
    {(action === 'start' || action === 'finish' && !row.actualStart || correction && row.actualStart) && <label>实际开始日<input name="actualStart" type="date" value={start}
      onInput={(event) => setStart(event.currentTarget.value)} max={env.today} required/></label>}
    {(action === 'finish' || correction && row.actualFinish) && <label>实际完成日<input name="actualFinish" type="date" value={finish}
      onInput={(event) => setFinish(event.currentTarget.value)} max={env.today} required/></label>}
    {(action === 'finish' || action === 'actual') && <label>实际人天<input name="actualPersonDays" type="number" min="0" step="0.01" required={action === 'actual'}
      placeholder={calculated === undefined ? '' : String(calculated)}/>{calculated !== undefined && <small>按实际日期预填 {amount(calculated)} 人天，可改</small>}</label>}
    {action === 'finish' && row.phase === '测试' && <label>验收报告编号<input name="reportNo" required/></label>}
    {correction && <><label>更正哪一天的冻结记录<input name="date" type="date" defaultValue={row.actualStart} required/></label><label>更正原因<input name="reason" required/></label></>}
  </EditForm></>;
}

function V2ItemActions({ env, item }: { env: Env; item: Data }) {
  if (env.asOf) return null;
  const isOwn = env.actor?.name === item.proposer || env.actor?.id === item.proposer || !env.actor;
  const readOnly = ['已完成', '已取消', '已发布', '待发布'].includes(item.status);
  const action = (type: string, text: string, level = 3) => <LevelButton key={type} env={env} level={level}
    action={(active) => active.drawer(<V2Disposition env={active} item={item} action={type} label={text}/>)}>{text}</LevelButton>;
  const items = [!readOnly && <LevelButton key="card" env={env} level={isOwn ? 1 : 4} action={(active) => active.drawer(<V2CardForm env={active} item={item}/>)}>改需求卡</LevelButton>,
    item.decision === '已接纳' && !readOnly && <LevelButton key="recommit" env={env} level={3} action={(active) => active.drawer(<V2Recommit env={active} item={item}/>)}>改承诺</LevelButton>,
    !readOnly && item.decision === '已接纳' && item.committedTrain !== '双月版本' && item.assignments.some((row: Data) => row.confirmed && !row.actualStart && !row.forecast?.finished)
      && <LevelButton key="again" env={env} level={3} action={(active) => active.drawer(<V2AssignDrawer env={active} item={item} accept/>)}>重新确认排期</LevelButton>,
    item.decision === '待接纳' && action('reject', '退回产品补充'), item.decision === '待接纳' && action('track', '只跟踪，不排期'),
    item.decision === '退回' && action('resubmit', '重新提', isOwn ? 1 : 4), item.status === '跟踪中' && action('close', '不再跟踪'),
    !readOnly && action('cancel', '取消需求'),
    <button key="review" type="button" onClick={() => env.drawer(<V2ItemReview env={env} id={item.id}/>)}>复盘</button>].filter(Boolean);
  return <More>{items}</More>;
}

const boardKey = 'capboard.board', returnKey = 'capboard.board-return';
function V2Board({ env, initial }: { env: Env; initial: string }) {
  // 筛选和搜索写进地址（5.14 节“回看板”，D-164）：回来时照地址恢复。
  const [filters, setFilters] = useState<BoardFilters>(() => boardFilters(initial));
  const { pool, owner, train, marked, flagged: onlyMarked, extras, ended, q: search } = filters;
  const set = (patch: Partial<BoardFilters>) => setFilters((old) => ({ ...old, ...patch }));
  const address = `#items${boardQuery(filters) ? `?${boardQuery(filters)}` : ''}`;
  useEffect(() => { if (location.hash !== address) history.replaceState(history.state, '', address); sessionStorage.setItem(boardKey, address); }, [address]);
  const [opened, setOpened] = useState<string[]>([]);
  const [tracking, setTracking] = useState(false);
  const [reachFilter, setReachFilter] = useState('');
  const data = useResource(`/board?${new URLSearchParams({ types: extras ? '需求,专项,穿刺' : '需求', pool, owner, train, marked })}`, env);
  const pools = useResource('/pools', env);
  const people = useResource('/people', env);
  // 超载悬停要看到以后的班：从今天取到看板上承接做完的最后一天（默认的 /capacity 只有当前班的窗口）。
  const capacity = useResource(data.value ? `/capacity?${new URLSearchParams(boardRange(data.value.items, env.today ?? ''))}` : undefined, env, true);
  const overview = useResource('/overview', env, true);
  const poolList: Data[] = pools.value?.pools ?? [];
  const view = (item: Data) => boardCard(item, poolList, overloadTip(item, capacity.value?.overloads, capacity.value?.windows), { trains: overview.value?.trains, today: env.asOf || env.today });
  const shownItem = (item: Data) => boardMatch(item, filters, view(item).marks.length > 0) && (!reachFilter || reachFilter === 'waiting' ? !reachFilter || item.decision === '待接纳' : reach(item, { trains: overview.value?.trains, today: env.asOf || env.today }).kind === reachFilter);
  // 点卡片前记下卡片和滚动位置；从需求详情回来（“← 需求看板”或后退）时滚回去、焦点给那张卡。
  // ponytail: 只按地址认“回来”，从导航进同样筛选的看板也会滚回去；要分清再记来源页。
  const remember = (item: Data) => sessionStorage.setItem(returnKey, JSON.stringify({ id: item.id, y: scrollY, address }));
  useEffect(() => {
    const saved = JSON.parse(sessionStorage.getItem(returnKey) ?? 'null');
    if (!data.value || !saved || saved.address !== address) return;
    sessionStorage.removeItem(returnKey);
    if (data.value.tracking.some((row: Data) => row.id === saved.id)) setTracking(true);
    requestAnimationFrame(() => {
      scrollTo(0, saved.y);
      const card = document.querySelector<HTMLElement>(`[data-card="${saved.id}"]`);
      (card?.matches('a') ? card : card?.querySelector('a'))?.focus({ preventScroll: true });
    });
  }, [data.value]);
  function card(item: Data) {
    const card = view(item);
    const body = <>{card.accept ? <a class="k1" href={itemLinkV2(item.id)} onClick={() => remember(item)}><span class="title">{item.name}</span><span class="id num">{item.id}</span></a>
      : <div class="k1"><span class="title">{item.name}{card.kind && <span class="tg intent"> {card.kind}</span>}</span><span class="id num">{item.id}</span></div>}
      <div class="k2">{card.dot !== undefined && !card.accept ? <Dot text={card.status} tone={card.dot}/> : <span>{card.status}</span>}
        {card.marks.map((mark) => <span key={mark.text} class={`tg ${mark.tone}`} data-help={mark.tip}>{mark.text}</span>)}</div>
      {(card.lines.length > 0 || card.intents.length > 0) && <div class="k3 num">{card.lines.map((line) => <div key={line}>{line}</div>)}
        {card.more > 0 && <div class="faint">还有 {card.more} 条</div>}
        {card.intents.length > 0 && <div class="it">{card.intents.map((text, i) => <span key={i} class="tg intent">{text}</span>)}</div>}</div>}
      <div class="k4"><span class={`num ${card.train.tone}`}>{card.train.text}</span>
        {card.accept ? <LevelButton env={env} level={3} action={(active) => active.drawer(<V2AssignDrawer env={active} item={item} accept/>)}>确认排期</LevelButton>
          : <span class="g num">{card.groups}</span>}</div></>;
    return card.accept ? <div class="kard" key={item.id} data-card={item.id}>{body}</div>
      : <a class="kard" key={item.id} data-card={item.id} href={itemLinkV2(item.id)} onClick={() => remember(item)}>{body}</a>;
  }
  const value = data.value;
  const columns: { name: string; items: Data[] }[] = value ? [
    ...value.columns.filter((col: Data) => col.name !== '已发布').map((col: Data) => ({ name: col.name, items: col.items.filter((item: Data) => item.status !== '退回' && shownItem(item))
      .sort(col.name === '待接纳' ? (a: Data, b: Data) => (a.queueOrder ?? 0) - (b.queueOrder ?? 0)
        : boardOrder) })),
    ...ended ? [{ name: '已结束', items: [...value.columns.flatMap((col: Data) => col.items.filter((item: Data) => item.status === '退回' || col.name === '已发布')), ...value.ended].filter(shownItem) }] : []] : [];
  const trains: string[] = (overview.value?.trains ?? []).filter((row: Data) => row.depart).map((row: Data) => row.train);
  const following = value?.tracking.filter(shownItem) ?? [];
  const conclusion = boardConclusion(value?.items ?? [], { trains: overview.value?.trains, today: env.asOf || env.today });
  return <><h1>需求看板</h1><p class="verdict">共 {conclusion.total} 条需求{conclusion.counts.length ? <>：{conclusion.counts.map((row, i) => <Fragment key={row.key}>{i > 0 && '，'}<button class={`link${reachFilter === row.key ? ' on' : ''}`} onClick={() => setReachFilter(reachFilter === row.key ? '' : row.key)}>{row.n} 条{row.label}</button></Fragment>)}</> : conclusion.allOk ? '，都预计赶得上' : ''}。{conclusion.extras ? `另有专项、穿刺 ${conclusion.extras} 条。` : ''}</p>
    <div class="bar"><div class="acts"><LevelButton env={env} level={1} primary action={(active) => active.drawer(<V2CardForm env={active}/>)}>提需求</LevelButton>
      <button type="button" onClick={() => env.drawer(<V2Estimate env={env}/>)}>先算一下</button></div>
      <div class="acts"><input class="search" type="search" placeholder="搜名称、编号" value={search} onInput={(event) => set({ q: event.currentTarget.value.trim() })}/>
        <details class="menu filter-menu"><summary class="button">筛选</summary><div class="menu-content filters">
          <select class="filter" aria-label="组" value={pool} onChange={(event) => set({ pool: event.currentTarget.value })}><option value="">组：全部</option>
            {poolList.map((row) => <option key={row.id} value={row.id}>组：{row.name}</option>)}</select>
          <select class="filter" aria-label="负责人" value={owner} onChange={(event) => set({ owner: event.currentTarget.value })}><option value="">负责人：全部</option>
            {people.value?.people.map((row: Data) => <option key={row.id} value={row.id}>负责人：{row.name}</option>)}</select>
          <select class="filter" aria-label="承诺班次" value={train} onChange={(event) => set({ train: event.currentTarget.value })}><option value="">承诺班次：全部</option>
            {[...new Set([train, ...trains].filter(Boolean))].map((code) => <option key={code} value={code}>承诺班次：{code}</option>)}</select>
          {marked && <label><input type="checkbox" checked onChange={() => set({ marked: '' })}/>只看{marked}</label>}
          <label><input type="checkbox" checked={onlyMarked} onChange={(event) => set({ flagged: event.currentTarget.checked })}/>只看有标记的</label>
          <label><input type="checkbox" checked={extras} onChange={(event) => set({ extras: event.currentTarget.checked })}/>含专项和穿刺</label>
          <label><input type="checkbox" checked={ended} onChange={(event) => set({ ended: event.currentTarget.checked })}/>看已结束的</label></div></details>
        {canLevel(env, 4) && <More><LevelButton env={env} level={4} action={(active) => active.drawer(<V2AssignDrawer env={active} item={{}} legacy/>)}>录老工作</LevelButton></More>}</div></div>
    {!value ? <Loading error={data.error}/> : <>
      {following.length ? <details class="band" open={tracking} onToggle={(event) => setTracking(event.currentTarget.open)}><summary>只跟踪，不排期 {following.length} 条 ▾</summary>
        <div class="stack band-cards">{following.map(card)}</div></details>
        : <div class="band">只跟踪，不排期 · 没有。</div>}
      <div class="board">{columns.map((col) => {
        const empty = !col.items.length;
        return <div key={col.name} class={`colm${empty && !opened.includes(col.name) ? ' empty' : ''}`}>
          {empty && <button type="button" class="strip" onClick={() => setOpened([...opened, col.name])}><b>{shown(col.name)}</b><span class="num">0</span></button>}
          <div class="colm-h"><span>{shown(col.name)}</span><span class="n num">{col.items.length}</span></div>
          {empty ? <div class="none">没有</div> : <div class="stack">{col.items.map(card)}</div>}</div>;
      })}</div>
      </>}</>;
}

function V2ItemReview({ env, id }: { env: Env; id: string }) {
  const review = useResource(`/items/${id}/review`, env);
  if (!review.value) return <Loading error={review.error}/>;
  const value = review.value.review;
  return <><h2>{value.name} · 交付复盘</h2><Table empty="还没有复盘的数。" headings={['口径', '结果']} rows={[
    ['产品期望', day(value.expectedRelease)], ['首次承诺', `${blank(value.firstCommit?.train)}${value.fromImport ? '（从导入起算）' : ''}`],
    ['当前承诺', blank(value.committedTrain)], ['预计班次', blank(value.expectedTrain)],
    ['实际上车和发布', `${blank(value.boardedTrain)} · ${day(value.releasedOn)}`],
  ]}/><h3>改承诺记录</h3><Table empty="没改过承诺班次。" headings={['班次', '时间', '经手人', '原因']} rows={value.commitmentHistory.map((row: Data) =>
    [blank(row.train), stamp(row.at), row.by, blank(row.reason)])}/>
    <h3>任务</h3><Table empty="还没有任务。分配以后，这里一个一行。" headings={['阶段', '首次计划', '实际日期', '计划人天', '实际人天', '开工偏差（工作日）']} rows={value.assignments.map((row: Data) =>
      [row.phase, daySpan(row.planned?.from, row.planned?.to), daySpan(row.actualStart, row.actualFinish), amount(row.planPersonDays),
        row.actualPending ? <span class="warn">等确认</span> : amount(row.actualPersonDays), blank(row.startVariance)])}/>
    <p>实际 {amount(value.actualPersonDays)} 人天 · 实际人天等确认 {value.actualPending} 条</p>
    <p>提出到发布 {blank(value.cycle.proposedToRelease)} 个工作日 · 确认排期到发布 {blank(value.cycle.acceptedToRelease)} 个工作日</p>
    <p>等分配 {blank(value.waits.allocation)} · 等开发 {blank(value.waits.development)} · 等测试 {blank(value.waits.test)} · 等版本 {blank(value.waits.release)}（工作日）</p>
    {!!value.force.length && <><h3>超额安排</h3><Table empty="没有超额安排过。" headings={['时间', '经手人', '原因']} rows={value.force.map((row: Data) => [stamp(row.at), row.byName, row.reason])}/></>}
  </>;
}

function V2Item({ env, id, openTrial }: { env: Env; id: string; openTrial?: boolean }) {
  const data = useResource(`/items/${encodeURIComponent(id)}`, env);
  const overview = useResource('/overview', env, true);
  const calendar = useResource('/calendar', env, true);
  const pools = useResource('/pools', env, true);
  const [opened, setOpened] = useState(false);
  const [open, setOpen] = useState<string[]>([]);
  const item = data.value?.item;
  // 红条（5.14 节“需求的超载怎么写”）：看板标了超载的才取 /capacity，从今天取到这条需求承接的最后一天。
  const board = useResource(item ? '/board?types=需求,专项,穿刺' : undefined, env, true);
  const overloaded = !!board.value?.items.find((row: Data) => row.id === id)?.overloaded;
  const wide = useResource(item && overloaded ? `/capacity?${new URLSearchParams(boardRange([item], env.today ?? ''))}` : undefined, env, true);
  useEffect(() => {
    if (openTrial && item && !opened && !env.asOf) { env.drawer(<V2AssignDrawer env={env} item={item}/>); setOpened(true); }
  }, [item, openTrial, opened]);
  if (!item || !overview.value) return <Loading error={data.error || overview.error}/>;
  const dates = itemDates(item, overview.value.trains, env.today ?? '');
  const red = overloaded && wide.value ? itemRedBar(item, wide.value.overloads, wide.value.windows, board.value?.items) : undefined;
  const view = itemDetail(item, data.value!.history, dates, { trains: calendar.value?.trains, workdays: calendar.value ? new Workdays(calendar.value.config).days : [], me: env.actor?.id, today: env.asOf || env.today,
    overload: red?.text });
  const redInVerdict = !!red && view.verdict.includes(red.text);
  const ended = ['已完成', '已取消', '已发布', '待发布'].includes(item.status);
  const scheduledGrid = view.grid.filter((_, i) => item.assignments[i]?.confirmed && item.assignments[i]?.forecast?.from);
  const assign = (primary: boolean) => <LevelButton env={env} level={3} primary={primary} action={(active) => active.drawer(<V2AssignDrawer env={active} item={item}/>)}>分配</LevelButton>;
  const seal = overview.value.trains.find((train: Data) => train.seal === dates.at(-1));
  const toggle = (key: string) => setOpen(open.includes(key) ? open.filter((entry) => entry !== key) : [...open, key]);
  const execute = (active: Env, row: Data, action: string, label: string) => active.drawer(<V2AssignmentExecution env={active} row={row} item={item} action={action} label={label}/>);
  return <><a class="link" href={sessionStorage.getItem(boardKey) ?? '#items'}>← 需求看板</a>
    <div class="detail-top"><h1>{item.name}</h1><V2ItemActions env={env} item={item}/></div>
    <p class="kicker num">{view.head}</p>
    <div class={`verdict num${view.tone === 'bad' ? ' negative' : view.tone === 'ok' ? ' positive' : ''}`}>{redInVerdict && red ? <>{view.verdict.split(red.text)[0]}<a href={red.href}>{red.text}</a>{view.verdict.split(red.text)[1]}</> : view.verdict}</div>
    {/* 卡上的“接纳”“分配”改的也是承接，回执放在承接那一块下面 */}
    <div class="card item-card" data-receipt="assignments"><div class="part">
      {view.cells.length > 0 && <div class="item-cells"><SummaryCard cells={view.cells} cols={`repeat(${view.cells.length}, minmax(0, 1fr))`} small/></div>}
      {item.decision === '待接纳' && !env.asOf && <div class="gap"><span>排序会上定接不接。</span>
        <LevelButton env={env} level={3} primary action={(active) => active.drawer(<V2AssignDrawer env={active} item={item} accept/>)}>确认排期</LevelButton></div>}
      {red && !redInVerdict && <div class="gap bad"><span class="bad">{red.text}</span><a class="button" href={red.href}>看各组人手</a></div>}</div>
      {scheduledGrid.length > 0 && dates.length > 0 && <div class="part"><SeatRows label={spaced(item.name, '的任务')} rows={scheduledGrid} dates={dates} labelWidth={80}/>
        <p class="faint grid-note">灰色是排定的日子；最后一列 {slash(dates.at(-1)!)} {seal ? `是 ${seal.train} 封版日` : '是预计做完那天'}。</p></div>}</div>
    {view.delayReason && !view.verdict.includes(view.delayReason) && <p class="sub num">{view.delayReason}。</p>}
    <Block title={`任务 · ${view.lines.length}`} receipt="assignments" right={<><span class="faint num" data-help={view.assigned.sub}>已分配 {view.assigned.value}{view.assigned.unit}</span>{!ended && !env.asOf && item.decision === '已接纳' && assign(false)}</>}>
      <ItemIntentHead env={env} item={item}/>
      <div class="list">{view.lines.map(({ row, title, sub, intent, status, tone, action, tags }) => {
        const label = action === 'start' ? '开始' : action === 'finish' ? '完成' : '';
        const level = env.actor?.id === row.owner || !env.actor ? 2 : 3;
        const more = row.confirmed && !env.asOf ? [
          row.phase === '配合测试' && row.forecast?.finished && row.actualPersonDays == null && <LevelButton key="a" env={env} level={level} action={(active) => execute(active, row, 'actual', '确认实际人天')}>确认实际人天</LevelButton>,
          (row.actualStart || row.actualFinish) && <LevelButton key="c" env={env} level={5} action={(active) => execute(active, row, 'correct', '更正实际日期')}>更正</LevelButton>].filter(Boolean) : [];
        const hasGroup = row.poolId && !pools.value?.pools.find((entry: Data) => entry.id === row.poolId)?.pending;
        return <div key={row.id} class="row-wrap"><Row title={<button type="button" class="link row-title" onClick={() => toggle(row.id)}>{intent && !hasGroup ? row.phase : title}{intent && <span class="tg warn">{hasGroup ? '缺人' : '缺组'}</span>}</button>}
          sub={sub}><Dot text={status} tone={tone}/>{tags?.map((tag) => <span key={tag} class={`tg ${tag === '超期' ? 'bad' : 'warn'}`}>{tag}</span>)}
          {more.length > 0 && <More>{more}</More>}
          <RowExtras env={env} row={row} item={item} ended={ended}/>
          {!env.asOf && !ended && env.actor?.level >= 3 && canSwap(row, pools.value?.pools.find((entry: Data) => entry.id === row.poolId)) &&
            <button type="button" onClick={() => env.drawer(<SwapDrawer env={env} item={item} row={row}/>)}>换人</button>}
          {label && !env.asOf && !ended && <LevelButton env={env} level={level} action={(active) => execute(active, row, action, label)}>{label}</LevelButton>}</Row>
          <NotStartedNote env={env} row={row} rows={item.assignments}/>
          {open.includes(row.id) && <div class="row-more">{[
            ['指定的人', (row.names ?? []).join('、')], ['负责人', row.ownerName], ['工期', row.days && `${row.days} 天`], ['赶哪个封版', shown(row.side ?? '')],
            ['要先做完的', (row.predecessors ?? []).map((id: string) => item.assignments.find((entry: Data) => entry.id === id)?.phase ?? id).join('、')], ['分配状态', row.confirmed ? '已分配' : '等分配'], ['首次计划', row.planned && daySpan(row.planned.from, row.planned.to)],
            ['当前预计', row.forecast?.from && daySpan(row.forecast.from, row.forecast.to)], ['实际', row.actualStart && daySpan(row.actualStart, row.actualFinish)],
            ['实际人天', row.actualPersonDays != null && `${amount(row.actualPersonDays)} 人天`], ['报告编号', row.reportNo],
            ['超额安排', row.forced && `${row.forcedBy ?? ''}${row.forceReason ? `，原因“${row.forceReason}”` : ''}`]]
            .filter(([, value]) => value).map(([key, value]) => <div key={key as string} class="kv"><span class="k">{key}</span><span>{value}</span></div>)}</div>}</div>;
      })}</div></Block>
    <Block title="这条需求"><div class="card"><div class="kv"><span class="k">需求卡</span><span>{view.card}</span></div>
      <div class="kv"><span class="k"><Term name="承诺"/></span><span class="num">{view.commitment}</span></div>
      {item.firstCommit && item.firstCommit.train !== item.committedTrain && <div class="kv"><span class="k">首次承诺</span><span class="num">{item.firstCommit.train}{item.fromImport ? '（从导入起算）' : ''}</span></div>}
      {item.dependency && <div class="kv"><span class="k">依赖</span><span>{item.dependency} {day(item.dependencyReady)}</span></div>}
      {item.preconditions && <div class="kv"><span class="k">承诺的前提</span><span>{item.preconditions}</span></div>}</div></Block>
    <HistoryBlock env={env} target={`item:${id}`}/></>;
}

function V2PoolEditor({ env, pool }: { env: Env; pool?: Data }) {
  const people = useResource('/people', env, true);
  const [source, setSource] = useState(pool?.source ?? '按成员');
  return <><h2>{pool ? '改组' : '建组'}</h2><EditForm env={env} path={pool ? `/pools/${pool.id}` : '/pools'} method={pool ? 'PATCH' : 'POST'} preview cancel quietImpact={!pool} ownNotices
    fields={(form) => ({ name: str(form, 'name'), category: str(form, 'category'), side: str(form, 'side'), source,
      leader: str(form, 'leader') || null, reason: str(form, 'reason'), tiers: source === '按人数' ? str(form, 'tiers').split(/[,，]/).map((entry) => {
        const [people, pct] = entry.split(/[×x*]/).map((part) => Number(part.trim().replace('%', '')));
        return { people, pct };
      }) : undefined })} previewDetails={(result, body) => pool ? <><p>每天可投入 {peopleAmount(result.capacityChange)} 人</p><NoticeBlock notices={result.notices}/></>
        : <div class="pv"><div class="pv-h">建好以后</div><ul>{poolCreateLines(result, body).map((line) => <li key={line}>{line}</li>)}</ul><NoticeBlock notices={result.notices}/></div>}
    receipt={(value, body) => {
      if (!pool) return poolReceipt(poolCreateReceipt(value, body).text, value, { metric: false });
      const labels: Data = { name: '名称', category: '类别', side: '端侧或云侧', leader: '组长', source: '产能来源' };
      const changed = Object.keys(labels).filter((key) => (body[key] ?? null) !== (pool[key] ?? null));
      const shown = (key: string) => key === 'leader' ? people.value?.people.find((person: Data) => person.id === body.leader)?.name ?? '未设' : body[key];
      return poolReceipt(changed.length ? `已把 ${pool.name} 的${changed.map((key) => `${labels[key]}改为 ${shown(key)}`).join('、')}` : `已保存 ${pool.name}`, value);
    }}>
    <label>名称<input name="name" defaultValue={pool?.name} required/></label>
    <label>类别<Select name="category" initial={pool?.category ?? '开发'}><option>SE</option><option>开发</option><option>测试</option></Select></label>
    <label>端侧或云侧<Select name="side" initial={pool?.side ?? '端侧'}><option>端侧</option><option>云侧</option></Select></label>
    <label>组长（可以以后再定）<Select name="leader" initial={pool?.leader ?? ''}><option value="">还没定</option>
      {people.value?.people.map((person: Data) => <option key={person.id} value={person.id}>{person.name}</option>)}</Select></label>
    <label>人手来源<select value={source} onChange={(event) => setSource(event.currentTarget.value)}><option value="按成员">按名单算</option><option value="按人数">按人数算</option></select>
      <small>按名单算：看谁在组里、比例多少。按人数算：填几个人 × 比例。</small></label>
    {source === '按人数' && <label>人数档（如 2×50%，1×100%）<input name="tiers" required
      defaultValue={pool?.tiers?.map((tier: Data) => `${tier.people}×${tier.pct}%`).join('，')}/></label>}
    <label>原因<input name="reason"/></label></EditForm></>;
}

function V2PoolSettings({ env }: { env: Env }) {
  const info = useResource('/pools', env);
  // 行上的按钮（5.23 节入口表）：“编辑”（3 级）、“成员”；待确认池写“不算产能”。入口藏起来的块头写一句（5.27 节）
  const table = useResource(env.actor && env.actor.level < 3 ? '/permissions' : undefined, env, true).value as Permissions | undefined;
  if (!info.value) return <Loading error={info.error}/>;
  const pools: Data[] = [...info.value.pools].sort((a: Data, b: Data) => Number(!!a.pending) - Number(!!b.pending));
  const edit = (pool?: Data) => env.runLevel(3, (active) => active.drawer(<V2PoolEditor env={active} pool={pool}/>));
  const head = env.actor && table ? heads.pools(table, env.actor.level, unified(env.session)) : '';
  // 表头 池｜组长｜产能，表下一句产能怎么算（原型 v11-zero.html 池管理；“合计 N 人”照 5.19 节）
  return <><p class="verdict">{groupLinks(poolsConclusion(pools), pools)}</p><Block title="各组设置" receipt="pools" right={canLevel(env, 3) && <button type="button" class="link" onClick={() => edit()}>建组</button>}>
    {head && <p class="perm">{head}</p>}
    {pools.length ? <><div class="card pm-list"><div class="pm h"><span>组</span><span>组长</span><span class="r">每天可投入</span><span/></div>{pools.filter((pool) => !pool.pending).map((pool) => {
      const { buttons, note } = poolActions(pool, canLevel(env, 3) ? 3 : env.actor?.level ?? 0);
      return pool.pending
        ? <div key={pool.id} class="pm"><div><div class="title">{pool.category}还没定组的任务</div><div class="sub"><a href="#queue">{pool.unclaimedCount ?? 0} 个任务等分配 →</a></div></div>
          <span class="faint">—</span><span class="r faint">{note}</span><span/></div>
        : <div key={pool.id} class={`pm${canLevel(env, 3) ? ' clickable' : ''}`} onClick={canLevel(env, 3) ? (event) => { if (!(event.target as Element).closest('button, a')) edit(pool); } : undefined}>
          <div><div class="title">{pool.name}</div><div class="sub">{[pool.category, shown(pool.side), poolSource(pool, pool.memberCount ?? 0)].join(' · ')}</div></div>
          <span class={pool.leaderName ? undefined : 'faint'}>{pool.leaderName ?? '还没定'}</span>
          <span class="r num">{pool.capacity ? `合计 ${amount(pool.capacity)} 人` : <span class="faint" data-help="还没有人，也没有填人数档。加人或填人数档以后才算。">还没有人手</span>}</span>
          <span class="acts">{buttons.map((label) => label === '编辑'
            ? <button key={label} type="button" class="sm" aria-label={`编辑 ${pool.name}`} onClick={() => edit(pool)}>编辑</button>
            : <a key={label} class="button sm" href={`#people/roster?pool=${encodeURIComponent(pool.id)}`} aria-label={`${pool.name}的成员`}>成员</a>)}</span></div>;
    })}</div><p class="sec-note">每天可投入按今天算。还没定组的任务 {pools.filter((pool) => pool.pending).reduce((sum, pool) => sum + (pool.unclaimedCount ?? 0), 0)} 条，不占人。</p></>
      : <p class="sec-note">还没有组。点右上“建组”建一个。</p>}</Block></>;
}

/** 预览的“通知”块（5.23 节）：“通知 · N 人，每人一条”，按人列；没人收的写“不发通知”。 */
function NoticeBlock({ notices }: { notices?: Data[] }) {
  const notice = noticeBlock(notices);
  return <><div class="pv-h">{notice.head}</div>{notice.lines.length > 0 && <ul>{notice.lines.map((line) => <li key={line}>{line}</li>)}</ul>}</>;
}

/** 抽屉里的预览块（5.23 节）：会变的、承接和个人超载（有超载的另起小标题“{人} 个人超载”，原型 v11-roster.html）、通知。 */
function PreviewBlock({ lines, load = [], loadNote = [], loadHead, notices, levelAt }: { lines: string[]; load?: LoadRow[]; loadNote?: string[]; loadHead?: string; notices?: Data[]; levelAt?: number }) {
  const notice = noticeBlock(notices);
  return <div class="pv"><div class="pv-h">保存以后</div>{lines.length > 0 && <ul>{lines.map((line, index) => <li key={line}>{line}
    {index === levelAt && <a class="link" href="#settings/levels">每级能做什么 →</a>}</li>)}</ul>}
    {load.length > 0 && <>{loadHead && <div class="pv-h" style={{ color: 'var(--warn)' }}>{loadHead}</div>}<table class="tbl sm num"><thead><tr><th>任务</th><th>日子</th><th>超出</th></tr></thead>
      <tbody>{load.map((row) => <tr key={row.what + row.days}><td>{row.what}{row.started && '（已开始）'}</td><td>{row.days}</td><td class="warn">{row.overload}</td></tr>)}</tbody></table>
      {loadNote.map((line) => <p key={line} class="sub">{line}</p>)}</>}
    <div class="pv-h">{notice.head}</div>{notice.lines.length > 0 && <ul>{notice.lines.map((line) => <li key={line}>{line}</li>)}</ul>}</div>;
}

/** 人员的“历史”页签：GET /audit?target=person:{id}（5.29 节）。 */
function PersonHistory({ rows }: { rows: Data[] }) {
  const when = (at: string) => `${date(at.slice(0, 10))} ${at.slice(11, 16)}`;
  return <Table empty="这个人还没有改动记录。" headings={['什么时候', '谁', '改了什么', '原因']} rows={rows.map((row) => row.kind === 'upgrade'
    ? [when(row.at), '', row.text, ''] : [when(row.at), row.byName, row.kind === 'import' ? `第 ${row.importId} 批导入` : row.summary ?? row.changes?.map((change: Data) => change.text).join('；'), blank(row.reason)])}/>;
}

/**
 * 人员抽屉（5.26 节）：“编辑”（3 级）和“看详情”（只读）打开同一个；“资料”“历史”两个页签。
 * 工具角色是复选框，只在改了时提交；工号统一账号模式不到 5 级只读；预览按接口的 roleDiff、move、revert、configAdmin 写；回执每项都写。
 * “纳入”另有纳入抽屉（intake-drawer.tsx）。“看详情”的格子都灰显只读。
 */
function V2PersonDrawer({ env, row, pools, table, readOnly = false }: { env: Env; row?: Data; pools: Data[]; table?: Permissions; readOnly?: boolean }) {
  const accounts = unified(env.session);
  const level = env.actor?.level ?? 0;
  const today = env.today ?? '';
  const [tab, setTab] = useState<'info' | 'history'>('info');
  const history = useResource(row ? `/audit?target=${encodeURIComponent(`person:${row.id}`)}` : undefined, env, true);
  const boxes = roleBoxes(row, accounts, table?.roleLevels ?? {});
  const initial = boxes.boxes.filter((box) => box.checked).map((box) => box.role);
  const [checked, setChecked] = useState(initial);
  const [poolId, setPoolId] = useState(row?.poolId ?? '');
  const [joinDate, setJoinDate] = useState(row?.joinDate ?? '');
  const seen = useRef<{ value: Data; body: Data }>();
  const ro = readOnly ? 'ro' : undefined;
  const editRoles = !readOnly && level >= 5;
  const empNoReadOnly = readOnly || (accounts && !!row && level < 5);
  const poolName = (id?: string | null) => pools.find((pool) => pool.id === id)?.name ?? '不分组';
  const lead = row && [row.empNo || '没填工号', poolName(row.poolId), shownRoles(row, accounts).join('、') || '没有工具角色', `${row.level ?? 0} 级`,
    ...pools.filter((pool) => pool.leader === row.id).map((pool) => `${pool.name}的组长`)].join(' · ');
  const field = (form: FormData) => {
    const roles = editRoles ? changedRoles(initial, checked) : undefined;
    return { name: str(form, 'name'), empNo: str(form, 'empNo'), poolId: poolId || null, pct: number(form, 'pct'), joinDate: joinDate || null,
      leaveDate: str(form, 'leaveDate') || null, ...(roles ? { roles } : {}), reason: str(form, 'reason') };
  };
  const receipt = row && (async (value: Data, body: Data) => {
    // 保存的返回里带 roleDiff、move（和预览同算法）：没点“预览影响”直接保存的，回执也每项都写
    const preview = value.roleDiff || value.move ? value : seen.current && JSON.stringify(seen.current.body) === JSON.stringify(body) ? seen.current.value : undefined;
    const capacity = ['poolId', 'pct', 'joinDate', 'leaveDate'].some((key) => (body[key] ?? null) !== (row[key] ?? (key === 'pct' ? 100 : null)));
    // 先做了什么，再要紧的数，最后“已通知{人}；他刷新页面以后……”（原型 v11-roster.html 的 adminrc）
    const { head, tail } = personReceiptParts({ row, body, pools, today, preview, unified: accounts, notices: value.notices });
    // 改了工具角色的，链接是“看改动记录 →”（2026-12-17 架构师补定）
    const out = await poolReceipt(head.replace(/。$/, ''), value, body.roles ? { href: '#settings/changes?type=person', destination: '看改动记录', metric: capacity }
      : { href: '#people', destination: '看各组人手', metric: capacity });
    return { ...out, text: out.text + overloadSentence(row.name, preview) + tail };
  });
  const roHead = (kind: 'empNo' | 'roles') => table && (env.actor || accounts) ? heads[kind](table, level, accounts) : '';
  const historyRows: Data[] = history.value?.rows ?? [];
  // 格子提示照原型 v11-roster.html：所在池、离池日、比例（不占池时）；“看详情”的只读，不写提示
  const hint = (text: string) => !readOnly && <small>{text}</small>;
  return <><h2>{!row ? '加人' : readOnly ? row.name : `编辑 ${row.name}`}</h2>
    {lead && <p class="sub">{lead}</p>}
    {row && <div class="seg" role="tablist"><button type="button" role="tab" aria-selected={tab === 'info'} class={tab === 'info' ? 'on' : undefined} onClick={() => setTab('info')}>资料</button>
      <button type="button" role="tab" aria-selected={tab === 'history'} class={tab === 'history' ? 'on' : undefined} onClick={() => setTab('history')}>历史{history.value ? ` · ${history.value.total}` : ''}</button></div>}
    {tab === 'history' ? history.value ? <><PersonHistory rows={historyRows}/>
      <p class="faint hist-note">{historyNote(level, accounts)}<a class="link" href="#settings/changes?type=person" onClick={() => env.drawer(null)}>看全部改动记录 →</a></p></>
      : <Loading error={history.error}/> : <>
      <EditForm env={env} path={`/pool/people${row ? `/${encodeURIComponent(row.id)}` : ''}`} method={row ? 'PATCH' : 'POST'} preview cancel fields={field} disabled={readOnly} ownImpact
        receipt={receipt || ((value, body) => writeReceipt('/pool/people', 'POST', value, { ...body, pool: poolName(body.poolId) }))}
        previewDetails={row ? (value, body) => {
          seen.current = { value, body };
          return <PreviewBlock {...personPreview(value, body, row, today, accounts)} notices={value.notices}/>;
        } : (value) => <PreviewBlock lines={previewCapacity(value).map((line) => `${line}。`)} notices={value.notices}/>}>
        <div class="pair">
          <label>姓名<input name="name" defaultValue={row?.name} required readOnly={readOnly} class={ro}/></label>
          <label>工号<input name="empNo" defaultValue={row?.empNo} readOnly={empNoReadOnly} class={empNoReadOnly ? 'ro' : undefined}/></label>
        </div>
        {empNoReadOnly && !readOnly && <small class="ro-why">{roHead('empNo') || '改已有人员的工号要 5 级。'}</small>}
        <label>所在组<select value={poolId} disabled={readOnly} class={ro} onChange={(event) => { setPoolId(event.currentTarget.value); setJoinDate(''); }}>
          <option value="">不分组</option>{pools.filter((pool) => !pool.pending).map((pool) => <option key={pool.id} value={pool.id}>{pool.name}</option>)}</select>
          {row && poolId !== (row.poolId ?? '') ? <small class="warn">原来 {poolName(row.poolId)}</small> : hint(rosterHints.pool)}</label>
        <div class="pair">
          <label>进组日<input name="joinDate" type="date" value={joinDate} readOnly={readOnly} class={ro} onInput={(event) => setJoinDate(event.currentTarget.value)}/>
            {hint(`空着就是今天（${date(today)}）起。${row?.poolId && poolId && poolId !== row.poolId ? `填将来的日子：今天就离开${poolName(row.poolId)}，到那天才算进${poolName(poolId)}。` : ''}`)}</label>
          <label>离组日<input name="leaveDate" type="date" defaultValue={row?.leaveDate} readOnly={readOnly} class={ro}/>{hint(rosterHints.leaveDate)}</label>
        </div>
        <label>可投入比例<input type="number" name="pct" min="10" max="100" step="10" defaultValue={row?.pct ?? 100} required readOnly={readOnly} class={ro}/>{!poolId && hint(rosterHints.pct)}</label>
        <div class="field"><span class="field-h" id={`roles-${row?.id ?? 'new'}`}>工具角色</span>
          {editRoles ? <div class="cbs" role="group" aria-labelledby={`roles-${row?.id ?? 'new'}`}>{boxes.boxes.map((box) => {
            const on = checked.includes(box.role);
            return <label key={box.role} class={`cb${on !== initial.includes(box.role) ? ' on' : ''}`}><input type="checkbox" checked={on}
              onChange={() => setChecked((now) => on ? now.filter((role) => role !== box.role) : [...now, box.role])}/>{box.role} <span class="n">{box.level} 级</span></label>;
          })}</div> : <><input class="ro" readOnly value={row ? `${shownRoles(row, accounts).join('、') || '没有工具角色'} · ${row.level ?? 0} 级` : '按所在组默认'} aria-labelledby={`roles-${row?.id ?? 'new'}`}/>
            {!readOnly && <small class="ro-why">{roHead('roles') || '改工具角色要 5 级。'}</small>}</>}
          {boxes.configAdmin && <div class="cfg"><span class="lbl">管理员（配置）</span><span>由服务器配置给，找运维改</span></div>}
          {boxes.legacy && <small>库里存的是旧的“版本经理”，按开发经理显示和算。</small>}
          {boxes.unknown.map((role) => <div key={role} class="cfg"><span class="lbl dash">{role}</span><span>库里还存着这个值，看板不认识，不算等级。只读标在这里，保存不会删掉。</span></div>)}</div>
        {!readOnly && <label>原因<input name="reason" placeholder="改进组、离组这类日子时必填"/></label>}
      </EditForm></>}</>;
}

/** 请假借调、并行任务的抽屉；“取消”打开的直接是删除（5.23 节）。 */
function V2RosterEditor({ env, target, row, pools, people, deleting: removing = false }: { env: Env; target: 'leaves' | 'parallel'; row?: Data; pools: Data[]; people: Data[]; deleting?: boolean }) {
  const [personMode, setPersonMode] = useState(!!row?.personId);
  const deleting = removing && !!row && row.from > (env.today ?? '');
  const title = target === 'leaves' ? '请假和借调' : '需求外的工作';
  const path = `/pool/${target}${row ? `/${encodeURIComponent(row.id)}` : ''}`;
  const field = (form: FormData) => {
    const reason = str(form, 'reason');
    if (deleting) return { reason };
    const base = { from: str(form, 'from'), to: str(form, 'to'), note: str(form, 'note'), reason };
    if (target === 'leaves') return { ...base, person: str(form, 'person') };
    return { ...base, type: str(form, 'type'), name: str(form, 'name'), ...(personMode
      ? { personId: str(form, 'personId'), poolId: null, pct: number(form, 'pct') }
      : { poolId: str(form, 'poolId'), personId: null, personDays: number(form, 'personDays') }) };
  };
  return <><h2>{deleting ? `取消一条${title}` : row ? `修改${title}` : target === 'leaves' ? '登记请假和借调' : '加需求外的工作'}</h2>
    {target === 'leaves' && !deleting && <p class="sub">看板里请假和借调是一回事：这几天这个人不算进所在组的人手。</p>}
    {deleting && <p class="sub">{[row!.person ?? row!.name ?? row!.type, row!.note, daySpan(row!.from, row!.to), '还没开始'].filter(Boolean).join(' · ')}</p>}
    <EditForm env={env} path={path} method={deleting ? 'DELETE' : row ? 'PATCH' : 'POST'} preview cancel fields={field} title={deleting ? `取消这条${target === 'leaves' ? '请假' : '需求外的工作'}` : '保存'} ownImpact
      previewDetails={target === 'leaves' && !deleting ? (value, body) => <PreviewBlock {...leavePreview(value, body)} notices={value.notices}/>
        : (value) => <PreviewBlock lines={[...deleting ? ['这一条删掉；改动记录里留着原来的日子和说明。'] : [], ...previewCapacity(value).map((line) => `${line}。`)]} notices={value.notices}/>}
      receipt={async (value, body) => {
        const busy = { href: '#people', destination: '看各组人手' };
        const receipt = await writeReceipt(path, deleting ? 'DELETE' : row ? 'PATCH' : 'POST', value,
          target === 'parallel' ? { ...body, pool: pools.find((entry) => entry.id === body.poolId)?.name ?? '' } : body, row);
        const pool = target === 'leaves' && !deleting && pools.find((entry) => entry.id === people.find((person) => person.name === body.person)?.poolId)?.name;
        return { ...receipt, ...(receipt.href === '#people/availability' ? busy : {}), text: pool ? receipt.text.replace('。', `，只从${pool}扣人。`) : receipt.text };
      }}>
      {!deleting && <>
        {target === 'leaves' ? <label>人员<Select name="person" initial={row?.person} required><option value="">选择人员</option>
          {people.filter((person) => person.poolId).map((person) => <option key={person.id}>{person.name}</option>)}</Select></label> : <>
          <label>类型<Select name="type" initial={row?.type ?? '问题处理'}>{['问题处理', '公共事务', '专项', '穿刺', '缓冲'].filter((type) => type !== '缓冲' || env.actor?.level >= 4).map((type) => <option key={type} value={type}>{shown(type)}</option>)}</Select></label>
          <label>名称<input name="name" defaultValue={row?.name}/></label><label>挂到<select value={personMode ? 'person' : 'pool'} onChange={(event) => setPersonMode(event.currentTarget.value === 'person')}><option value="pool">组</option><option value="person">人</option></select></label>
          {personMode ? <><label>人员<Select name="personId" initial={row?.personId} required><option value="">选择人员</option>{people.filter((person) => person.poolId).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</Select></label>
            <label>比例（%）<input name="pct" type="number" min="10" max="100" step="10" defaultValue={row?.pct ?? 100}/></label></>
            : <><label>组<Select name="poolId" initial={row?.poolId} required><option value="">选择组</option>{pools.map((pool) => <option key={pool.id} value={pool.id}>{pool.name}</option>)}</Select></label>
              <label>总人天<input name="personDays" type="number" min="0.01" step="0.01" defaultValue={row?.personDays} required/></label></>}
        </>}
        <label>开始<input name="from" type="date" defaultValue={row?.from ?? env.today} required readOnly={!!row && row.from <= (env.today ?? '')}/></label>
        <label>结束<input name="to" type="date" defaultValue={row?.to ?? env.today} required/></label>
        <label>说明<input name="note" defaultValue={row?.note}/>{target === 'leaves' && <small>只给 3 级以上看；别人只看到“不在”。</small>}</label>
      </>}<label>原因{deleting && '（必填）'}<input name="reason" required={deleting}/></label>
    </EditForm></>;
}

/** 人力 · 名单和请假（5.26 节）：名单按池分组的卡片；请假借调、并行任务的表加一列操作（5.23 节）。 */
function V2Roster({ env, initialPool }: { env: Env; initialPool?: string | null }) {
  const [month, setMonth] = useState(env.today?.slice(0, 7) ?? '');
  const [query, setQuery] = useState('');
  const data = useResource(`/pool${month ? `?month=${month}` : ''}`, env);
  const pools = useResource('/pools', env);
  const permissions = useResource('/permissions', env, true);
  const accounts = unified(env.session);
  const me = env.actor?.level ?? 0;
  const intakes = useResource(accounts && me >= 3 ? '/intake' : undefined, env, true);
  const start = month === env.today?.slice(0, 7) ? env.today : `${month}-01`;
  const after = month.endsWith('-12') ? `${Number(month.slice(0, 4)) + 1}-01-01`
    : `${month.slice(0, 4)}-${String(Number(month.slice(5, 7)) + 1).padStart(2, '0')}-01`;
  const days = useResource(month ? `/capacity?from=${start}&to=${previousCivilDay(after)}` : undefined, env);
  // 从池管理点“成员”进来的，滚到那一组
  useEffect(() => { if (initialPool && data.value && pools.value) document.getElementById(`g-${initialPool}`)?.scrollIntoView({ block: 'start' }); }, [initialPool, !!data.value, !!pools.value]);
  if (!data.value || !pools.value) return <Loading error={data.error || pools.error}/>;
  const allPools: Data[] = pools.value.pools;
  const people: Data[] = data.value.people;
  const table = permissions.value as Permissions | undefined;
  const poolName = (id: string) => allPools.find((pool) => pool.id === id)?.name ?? '';
  const person = (active: Env, row: Data | undefined, extra: { readOnly?: boolean } = {}) => active.drawer(
    <V2PersonDrawer key={`${row?.id}-${!!extra.readOnly}`} env={active} row={row} pools={allPools} table={table} {...extra}/>);
  const intake = (active: Env, row: Data) => {
    const entry = intakes.value?.intakes.find((one: Data) => one.person?.id === row.id);
    active.drawer(entry ? <IntakeDrawer key={`intake-${row.id}`} env={active} row={row} intake={entry} pools={allPools} table={table}/> : null);
  };
  const record = (active: Env, target: 'leaves' | 'parallel', row?: Data, deleting = false) => active.drawer(
    <V2RosterEditor key={`${row?.id}-${deleting}`} env={active} target={target} row={row} pools={allPools} people={people} deleting={deleting}/>);
  const can = (level: number) => canLevel(env, level) ? level : me;
  const all = rosterGroups({ people, pools: allPools, leaves: data.value.leaves, intakes: intakes.value?.intakes, today: env.today ?? '', level: can(3), unified: accounts, me: env.actor?.id });
  const groups = rosterFilter(all, query);
  const click = (action: string, row: Data) => action === 'view' ? person(env, row, { readOnly: true })
    : env.runLevel(3, (active) => action === 'intake' ? intake(active, row) : person(active, row));
  const actions = (row: Data, target: 'leaves' | 'parallel', who: string) => {
    const need = row.type === '缓冲' ? 4 : 3;
    const { buttons, note } = recordActions(row, env.today ?? '', can(need));
    if (!buttons.length) return null;
    return <div class="acts">{buttons.map((label) => <button key={label} type="button" class="sm" aria-label={`${label} ${who} ${daySpan(row.from, row.to)}`}
      onClick={() => env.runLevel(need, (active) => record(active, target, row, label === '取消'))}>{label}</button>)}{note && <div class="why">{note}</div>}</div>;
  };
  const totals = (poolId: string) => (days.value?.days ?? []).reduce((sum: number[], day: Data) => {
    const row = day.pools[poolId];
    return row ? [sum[0] + Math.round(row.capacity * 100), sum[1] + Math.round(row.occupied * 100)] : sum;
  }, [0, 0]);
  const head = env.actor && table ? heads.roster(table, me, accounts) : '';
  // 顶上一条：按姓名或工号找；加人、加请假借调、加并行任务并排（原型 v11-roster.html）。按钮各带自己那一块的 data-receipt，回执照旧放那一块下面
  return <><p class="verdict">{rosterConclusion(people, allPools, intakes.value?.intakes ?? [], data.value.leaves ?? [], env.asOf || env.today || '')}</p><div class="roster-tools"><input type="search" placeholder="按姓名或工号找" aria-label="按姓名或工号找" value={query} onInput={(event) => setQuery(event.currentTarget.value)}/>
    <span class="sp"/>
    <span data-receipt="roster"><LevelButton env={env} level={3} action={(active) => person(active, undefined)}>加人</LevelButton></span>
    <span data-receipt="leaves"><LevelButton env={env} level={3} action={(active) => record(active, 'leaves')}>加请假借调</LevelButton></span>
    <span data-receipt="parallel"><LevelButton env={env} level={3} action={(active) => record(active, 'parallel')}>加需求外的工作</LevelButton></span></div>
    {head && <p class="perm">{head}</p>}
    <section class="sec" data-receipt="roster">
    {groups.length ? groups.map((group) => <section key={group.id} id={`g-${group.id}`} class="roster-group" aria-labelledby={`gh-${group.id}`} data-receipt={`group:${group.id}`}>
      <div class="pool-h"><span class="pn" id={`gh-${group.id}`}>{group.name}</span><span class="faint num">{group.head}</span></div>
      {group.cards.length ? <ul class="cards" aria-label={group.label}>{group.cards.map((card) => <li key={card.id} class="pc">
        <div class="nm">{card.name}<span class="faint num">{card.empNo}</span></div><div class="rl">{card.roles}</div>
        {card.marks.length > 0 && <div class="mk">{card.marks.join(' · ')}</div>}{card.warn && <div class="mk warn">{card.warn}</div>}
        <div class="ft">{card.buttons.map((button) => <button key={button.action} type="button" class={button.action === 'intake' ? 'sm primary' : 'sm'} aria-label={button.aria}
          onClick={() => click(button.action, people.find((row) => row.id === card.id)!)}>{button.label}</button>)}</div></li>)}</ul>
        : <p class="sec-note">这个组还没有人。</p>}<ReceiptSlot anchor={`group:${group.id}`}/></section>)
      : <p class="sec-note">{all.length ? `没有叫“${query.trim()}”的人。换个姓名或工号试试。` : '还没有人。导入人员表或点“加人”以后，会按组列在这里。'}</p>}
      <ReceiptSlot anchor="roster"/></section>
    <Section title="请假和借调" receipt="leaves">
      <Table empty="没有登记请假借调。登记以后，人力和班次的余量会跟着扣。" headings={['人员', '起止', '说明', '标记', '']} rows={data.value.leaves.map((row: Data) => [row.person, daySpan(row.from, row.to),
        blank(row.note), row.overloaded ? '超出' : '', actions(row, 'leaves', row.person)])}/>
      {env.actor && me < 3 && data.value.leaves.length > 0 && <p class="faint">说明只给 3 级以上看，你看到的是“不在”。</p>}</Section>
    <Section title="需求外的工作" receipt="parallel">
      <Table empty="没有登记需求外的工作。" headings={['任务', '人或组', '起止', '占用', '']} rows={data.value.parallel.map((row: Data) => {
        const who = row.personId ? people.find(({ id }) => id === row.personId)?.name : poolName(row.poolId);
        return [row.name ?? row.type, who, daySpan(row.from, row.to),
          row.personId ? `${row.pct}%` : `${amount(row.personDays)} 人天 · ${row.workdays} 个工作日`, actions(row, 'parallel', row.name ?? row.type)];
      })}/></Section>
    <Section title="月度数字"><label>月份<input type="month" value={month} onInput={(event) => setMonth(event.currentTarget.value)}/></label>
      <Table empty="没有组。" headings={['组', '工作日', '总量（人天）', '已占（人天）', '余量（人天）']} rows={allPools.filter((pool) => !pool.pending).map((pool) => {
        const [total, occupied] = totals(pool.id);
        return [pool.name, days.value?.days.length ?? 0, amount(total / 100), amount(occupied / 100), amount((total - occupied) / 100)];
      })}/></Section></>;
}

const amountColor = (n?: number) => n == null ? '' : n < 0 ? 'negative' : n === 0 ? 'warn' : '';

/** 人力页（5.17 节第二版，原型 v2-people.html）。 */
/** 一次取几个接口（班次条要每一班各取一次）；paths 不变就不重取。 */
function useResources(paths: string[] | undefined, env: Pick<Env, 'asOf' | 'stamp'>) {
  const [value, setValue] = useState<Data[]>();
  const [error, setError] = useState('');
  const key = paths?.join('|');
  // 换了取哪几班、回看日期：先清掉上一份数（同 useResource）；换参数后、清掉以前的那一帧也不拿上一组的数顶着。数据更新（stamp）不清
  const resourceKey = useRef('');
  const current = `${env.asOf}/${key}`;
  useEffect(() => {
    let active = true;
    if (resourceKey.current !== current) setValue(undefined);
    resourceKey.current = current;
    setError('');
    if (!paths) return;
    const query = (path: string) => env.asOf ? `${path.includes('?') ? '&' : '?'}asOf=${env.asOf}` : '';
    Promise.all(paths.map((path) => request(path + query(path)))).then((result) => { if (active) setValue(result); },
      (failure) => { if (active) setError(errorString(failure)); });
    return () => { active = false; };
  }, [key, env.asOf, env.stamp]);
  return { value: paths && resourceKey.current === current && value?.length === paths.length ? value : undefined, error };
}

/** 一句话里的几段：红、琥珀、名词解释。 */
function Parts({ parts }: { parts: readonly Part[] }) {
  return <>{parts.map((part, i) => part.term ? <Term key={i} name={part.text as keyof typeof terms}/> : part.tone ? <span key={i} class={part.tone}>{part.text}</span> : part.text)}</>;
}

/** 地址里带的班：不能选的选当前班、条上方写原因，把实际选中的班写回地址（导航的两个入口跟着地址走，D-162）。 */
// 兜底那句按页记在组件外：兜底改地址以后页面会因为取新班的数重新挂上，组件里的状态会丢。
function useTrainPick(blocks: BarBlock[], wanted: string | undefined, current: string | undefined, hash: (train: string) => string, off = false) {
  const pick = off ? {} : pickTrain(blocks, wanted, current);
  const page = hash('').replace(/[?/].*$/, '');
  const next = pageNote(page, wanted, pick);
  useEffect(() => { if (pick.selected && pick.selected !== wanted) location.replace(hash(pick.selected)); }, [pick.selected, wanted]);
  return { selected: pick.selected, note: next.note };
}

/** 换班时改地址里的班，别的参数（池、focus）不动。 */
const peopleHash = (train: string) => { const query = new URLSearchParams(location.hash.split('?')[1] ?? ''); query.set('train', train); return `#${location.hash.startsWith('#my-group') ? 'my-group' : 'people'}?${query}`; };

/** 人力页（5.17 节第二版，D-159、D-160）：总人力、班次条、窗口一行，下面是结论卡、池表、负载，最后长期超载。 */
function V2Capacity({ env, train: wanted, pool, focus, person, date, onlyPools }: { env: Env; train?: string; pool?: string; focus?: string; person?: string; date?: string; onlyPools?: string[] }) {
  const overview = useResource('/overview', env, true);
  const base = useResource('/capacity', env, true);
  const roster = useResource('/people', env, true);
  const calendar = useResource('/calendar', env, true);
  const longTerm = useResource('/capacity/load', env, true);
  const extraTrains = base.value ? overloadedTrains(base.value) : undefined;
  const extra = useResources(extraTrains?.map((train) => `/capacity?train=${encodeURIComponent(train)}`), env);
  if (!overview.value || !base.value || !roster.value || !calendar.value) return <Loading error={overview.error || base.error || roster.error || calendar.error}/>;
  return <V2CapacityPage env={env} wanted={wanted} pool={pool} focus={focus} person={person} date={date} trains={overview.value.trains} base={base.value} roster={roster.value.people}
    calendar={calendar.value} longTerm={longTerm.value?.longTerm} currentLoad={longTerm.value} extra={Object.fromEntries((extraTrains ?? []).map((train, i) => [train, extra.value?.[i]]))} onlyPools={onlyPools}/>;
}

function V2CapacityPage({ env, wanted, pool, focus, person, date, trains, base, roster, calendar, longTerm, extra, onlyPools, currentLoad }: {
  env: Env; wanted?: string; pool?: string; focus?: string; person?: string; date?: string; trains: Data[]; base: Data; roster: Data[]; calendar: Data; longTerm?: Data; extra: Record<string, Data | undefined>; onlyPools?: string[]; currentLoad?: Data;
}) {
  const [mode, setMode] = useState('');
  const [range, setRange] = useState<{ from: string; to: string }>();
  const [overlay, setOverlay] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  const tail = useRef<HTMLElement>(null);
  const today = env.today ?? '';
  // 别处带着班次或池链过来（地址变了），回到按班次看。
  const first = useRef(true);
  useEffect(() => { if (first.current) first.current = false; else setMode(''); }, [wanted, pool]);
  const windows: Data[] = base.windows;
  const current = currentTrainOf(trains, today);
  const blocks = peopleBar(trains, base, extra, today);
  const { selected: picked, note } = useTrainPick(blocks, wanted, current, peopleHash, !!mode);
  const selected = mode ? undefined : picked;
  // 首页“长期超载”的“看人力”带 focus=longterm：正文的数到了再滚到这一块（D-162）。
  const scrolled = useRef(false);
  const loaded = () => { if (focus === 'longterm' && !scrolled.current) { scrolled.current = true; tail.current?.scrollIntoView({ block: 'start' }); } };
  const workdays = new Workdays(calendar.config).days;
  const team = teamLine(roster, base.pools);
  const pick = (key: string) => { if (menu.current) menu.current.open = false; setMode(key); };
  const monthEnd = today && previousCivilDay(today.slice(5, 7) === '12' ? `${Number(today.slice(0, 4)) + 1}-01-01`
    : `${today.slice(0, 4)}-${String(Number(today.slice(5, 7)) + 1).padStart(2, '0')}-01`);
  const span = (from: string, to: string) => workdays.filter((date) => date >= from && date <= to);
  // 窗口：当前班和以后的班按 GET /capacity 的 windows；以前的班整段（D-160）；按日子：本月 1 号到月底、最近 60 个工作日、自定义不限。
  let scope: { params: Record<string, string>; days: string[]; head: string; label: string; seal?: string } | undefined;
  if (selected) {
    const window = windows.find((row) => row.train === selected);
    const seal = trains.find((row) => row.train === selected)?.seal;
    const past = !window && pastWindow(trains, selected, workdays, calendar.config.scheduleFrom);
    scope = window ? { params: { train: selected }, days: window.days, head: windowLine(windows, selected, today), label: `${selected} 班次`, seal }
      : past ? { params: { from: past.from, to: past.to }, days: past.days, head: past.head, label: `${selected} 班次`, seal } : undefined;
  } else if (mode === 'recent') {
    const days = workdays.filter((date) => date < today).slice(-60);
    scope = { params: { from: days[0] ?? today, to: days.at(-1) ?? today }, days, head: `最近 60 天：${daySpan(days[0], days.at(-1))}`, label: '最近 60 天' };
  } else if (mode) {
    const value = mode === 'custom' && range ? range : { from: `${today.slice(0, 8)}01`, to: monthEnd };
    scope = { params: value, days: span(value.from, value.to), head: mode === 'month' ? `本月：${daySpan(value.from, value.to)}` : daySpan(value.from, value.to),
      label: mode === 'month' ? '本月' : daySpan(value.from, value.to) };
  }
  const block = longTermBlock(longTerm);
  return <>{!onlyPools && (!mode && selected === current && currentLoad ? <p class="verdict">{groupLinks(capacityConclusion(base, currentLoad, '接下来 10 个工作日'), base.pools)}</p> : null)}{!onlyPools && <p class="faint num team-line"><span data-help="按名单算的组把每人的可投入比例相加，按人数算的组是人数 × 比例。请假不扣">{team.full}</span>{team.rest}　<a class="link" href="#people/roster">看名单 →</a></p>}
    <TrainBar blocks={blocks} selected={selected} note={mode ? undefined : note}
      onSelect={(train) => { endFallbacks(); setMode(''); location.replace(peopleHash(train)); }}/>
    {scope && <div key={`${selected ?? `${mode}:${range?.from}:${range?.to}`}:${pool ?? ''}:${person ?? ''}`} class="tfade">
      <V2CapacityBody env={env} train={selected} current={current} scope={scope} onLoaded={loaded} mode={mode} range={range ?? scope.params as { from: string; to: string }} setRange={setRange} onlyPools={onlyPools}
        overlay={overlay} setOverlay={setOverlay} pool={pool} person={person} date={mode ? undefined : date} days={<details ref={menu} class="menu days-menu"><summary class="link" data-help="本月（1 号到月底）、最近 60 天、自定义日期">按日子</summary><div class="menu-content">
          {[['month', '本月'], ['recent', '最近 60 天'], ['custom', '自定义']].map(([key, text]) => <button key={key} type="button" class={mode === key ? 'on' : ''} onClick={() => pick(key)}>{text}</button>)}</div></details>}/></div>}
    {block && !onlyPools && <section ref={tail} class="sec" id="longterm"><div class="sec-h"><span>经常排多</span><span class="faint" style={{ fontWeight: 400 }}>{block.range}</span></div>
      <div class="card grid-rows load-rows">{block.rows.length ? <><div class="gr gh"><span>排多不少于 {longTerm!.minDays} 天的</span><span/><span class="r">超出天数</span></div>
        {block.rows.map((row) => <div key={`${row.kind}:${row.name}`} class="gr"><span>{row.name}</span><span class="faint">{row.kind}</span><span class="num bad r">{row.days}</span></div>)}</>
        : <div class="gr one"><span class="faint">{block.empty}</span></div>}</div></section>}</>;
}

function V2CapacityBody({ env, train, current, scope, mode, range, setRange, overlay, setOverlay, pool, person, date, days, onLoaded, onlyPools }: {
  env: Env; onLoaded?: () => void; train?: string; current?: string; scope: { params: Record<string, string>; days: string[]; head: string; label: string; seal?: string }; mode: string;
  range: { from: string; to: string }; setRange: (range: { from: string; to: string }) => void; overlay: boolean; setOverlay: (on: boolean) => void; pool?: string; person?: string; date?: string; days: ComponentChildren; onlyPools?: string[];
}) {
  // 同一时间只展开一个池（'' 是都收起）；选中的格（undefined 是按默认选中，null 是清掉了）；键盘停在哪一格。
  const [open, setOpen] = useState<string[] | undefined>(onlyPools ?? (pool ? [pool] : undefined));
  const [sel, setSel] = useState<CellAt | null>();
  const [cursor, setCursor] = useState<CellAt>();
  const [focusCell, setFocusCell] = useState(!!date);
  const chartRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusCell) return;
    const cell = chartRef.current?.querySelector<HTMLElement>('.col[tabindex="0"]');
    if (cell) { cell.focus(); setFocusCell(false); }
  });
  const today = env.today ?? '';
  const path = (trial: boolean) => `/capacity?${new URLSearchParams({ ...scope.params, level: 'person', ...trial ? { overlay: 'true' } : {} })}`;
  const data = useResource(path(false), env, true);
  const pastScope = !!scope.days.length && scope.days.at(-1)! < today;
  const trial = useResource(overlay && !env.asOf && !pastScope ? path(true) : undefined, env, true);
  const load = useResource(data.value ? `/capacity/load?from=${data.value.from}&to=${data.value.to}` : undefined, env, true);
  const board = useResource('/board?types=需求,专项,穿刺', env, true);
  const value = data.value;
  const ready = !!value && !!board.value && !!load.value;
  useEffect(() => { if (ready) onLoaded?.(); }, [ready]);
  if (!value || !board.value) return <Loading error={data.error || board.error}/>;
  const { label, seal } = scope;
  const items: Data[] = board.value.items;
  const view = peopleView(value, load.value, items, label, today, seal, scope.days);
  const after = trial.value && !view.past ? peopleView(trial.value, undefined, items, label, today, seal, scope.days) : undefined;
  const expanded = open ?? (view.open ? [view.open] : []);
  // 长窗口列宽放不下时图自己横向滚动，整页不滚（5.17 节“大池、长窗口”）。
  const columns = { gridTemplateColumns: `104px repeat(${view.dates.length}, minmax(34px, 1fr)) 120px` };
  const shown = after ?? view;
  const later = train && train !== current && !view.past ? laterNote(train, current) : '';
  const groups = shown.table.flatMap((group) => group.pools).filter((entry) => !onlyPools || onlyPools.includes(entry.id));
  const rows = groups.flatMap((entry) => shown.chartFor(entry.id).filter((row) => row.key === entry.id).map((row) => {
    const totals = (after ? trial.value : value)?.poolTotals?.[entry.id];
    const ratio = totals?.capacity ? amount(totals.occupied / totals.capacity * 100) : undefined;
    const leader = value.pools.find((pool: Data) => pool.id === entry.id)?.leader;
    return { ...row, name: entry.name, leader: value.people.find((person: Data) => person.id === leader)?.name, ratio };
  }));
  const picked = sel === undefined ? defaultCell(rows, expanded[0], { person, date, dates: view.dates }) : sel ?? undefined;
  const stop = tabCell(rows, cursor && rows.some((row) => row.key === cursor.key && row.cells[cursor.i]) ? cursor : picked);
  const why = picked && shown.formula(picked.key, picked.i);
  // 换池：地址带上池（和日子），不触发换页；图里展开、按默认选中（5.17 节“池展开”“默认选中”）。
  const address = (id: string, at?: string) => {
    const query = new URLSearchParams(location.hash.split('?')[1] ?? '');
    query.delete('person'); query.delete('date');
    if (id) query.set('pool', id); else query.delete('pool');
    if (at) query.set('date', at);
    history.replaceState(null, '', `#${onlyPools ? 'my-group' : 'people'}?${query}`);
  };
  const expand = (id: string, at?: CellAt) => { setOpen((prior) => { const current = prior ?? expanded; return current.includes(id) && !at ? current.filter((one) => one !== id) : [...new Set([...current, id])]; }); setSel(at ?? undefined); setCursor(at); address(id, at && view.dates[at.i]); if (at) setFocusCell(true); };
  const clear = () => { setSel(null); };
  const onCellKey = (event: KeyboardEvent, at: CellAt) => {
    if (event.key === 'Escape') { event.preventDefault(); clear(); return; }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSel(at); setCursor(at); return; }
    const next = moveCell(rows, at, event.key);
    if (next === at) return;
    event.preventDefault(); setCursor(next);
    // 直接把焦点挪过去（tabIndex 随后跟着重画），连按几下也不会落在旧格子上。
    chartRef.current?.querySelector<HTMLElement>(`.col[data-k="${next.key}"][data-i="${next.i}"]`)?.focus();
  };
  // 来源跟着页面显示的数走：勾了“显示试算”用叠加后的数据（D-162，复检第 2 条）。
  const poolName = (poolId: string) => view.table.flatMap((group) => group.pools).find((row) => row.id === poolId)?.name ?? poolId;
  const sources = (poolId: string, what: string, pick: SourcePick = {}) => env.drawer(<PoolSources env={env} capacity={after ? trial.value! : value}
    pool={poolName(poolId)} poolId={poolId} what={what} pick={pick}/>);
  const swapFor = (id: string, poolId: string) => {
    if (!id || env.asOf || !(env.actor?.level >= 3)) return undefined;
    const related = allTasks(items).filter((row) => row.poolId === poolId && row.named?.includes(id));
    const shortage = Math.max(0, ...(value.overloads ?? []).filter((issue: Data) => issue.person === id).map((issue: Data) => issue.shortage * 100));
    const row = pickSwap(related, value.pools, id, shortage);
    if (!row) return undefined;
    const item = items.find((entry) => entry.id === row.itemId)!;
    return () => env.drawer(<SwapDrawer env={env} item={item} row={row} person={id}/>);
  };
  // 看当天来源：池的行查这个池；类别的行逐池查，每个池传同一个日子（5.17 节）。
  const daySources = (key: string, at: string) => {
    if (!key.startsWith('cat:')) return sources(key, day(at), { date: at });
    const category = key.slice(4);
    const ids = view.table.find((group) => group.category === category)?.pools.map((row) => row.id) ?? [];
    env.drawer(<><h2>{category} · 来源</h2>{ids.map((id) => <PoolSources key={id} env={env} capacity={after ? trial.value! : value} pool={poolName(id)} poolId={id} what={day(at)} pick={{ date: at }} nested/>)}</>);
  };
  return <><div class="window-line"><span class="kicker num">{scope.head}</span>{days}</div>
    {later && <p class="later-note">{later}</p>}
    {mode === 'custom' && <div class="toolbar"><label>从<input type="date" value={range.from} onChange={(event) => { const from = event.currentTarget.value; setRange({ from, to: range.to < from ? from : range.to }); }}/></label>
      <label>到<input type="date" min={range.from} value={range.to} onChange={(event) => setRange({ from: range.from, to: event.currentTarget.value })}/></label></div>}
    <div class="card hero" style={{ marginTop: 0 }}><div class="hero-top"><div>
      {!onlyPools && shown.earlier && <p class="sub num earlier"><Parts parts={shown.earlier}/></p>}
      {!onlyPools && (mode || train !== current) && <p class="verdict">{groupLinks(capacityConclusion(value, load.value, daySpan(view.dates[0], view.dates.at(-1))), value.pools)}</p>}
      {view.empty && <div class="toolbar"><a class="button sm" href="#settings/pools">建组</a><a class="button sm" href="#settings/transfer">导入人员表</a></div>}</div>
      <div class="hero-tools">{!view.none && <span class="lgd" data-help="柱子画已占：绿色从底往上长，越高越忙；整格琥珀是排满，整格淡红是超出。数字是那天还可安排几人">
          <span><i class="ok"/>已占</span><span><i class="full"/>排满</span><span><i class="over"/>超出</span><span>数字是还可安排几人</span></span>}
        {!env.asOf && !view.past && <label class="check"><input type="checkbox" checked={overlay} onChange={(event) => { setOverlay(event.currentTarget.checked); clear(); }}/>带上保存的结果</label>}</div></div>
      {!view.none && <div class="chart-scroll" onKeyDown={(event) => {
        // 焦点在算式那行（看当天来源、池名）或展开的明细里时，Esc 也清掉选中；焦点回到柱格区当前那格，再 Tab 能离开（V-20 ④）。
        if (event.key !== 'Escape' || (event.target as HTMLElement).dataset.k) return;
        event.preventDefault(); clear();
        if (cursor) chartRef.current?.querySelector<HTMLElement>(`.col[data-k="${cursor.key}"][data-i="${cursor.i}"]`)?.focus();
      }}><div ref={chartRef} class="days chart num" style={columns}><span/>{view.head.map((text, i) => <span key={i} class={`ax${text.endsWith('封版') ? ' seal' : ''}${picked?.i === i ? ' pk' : ''}`}>{text}</span>)}<span/>
        {rows.map((row) => row.gap ? <Fragment key={row.key}><button class="lab text" aria-expanded={expanded.includes(row.key)} onClick={() => expand(row.key)}>{row.name} {expanded.includes(row.key) ? '▴' : '▾'}</button><span class="nocap" style={{ gridColumn: `2 / span ${view.dates.length}` }}>{row.gap}</span><span/>{expanded.includes(row.key) && <PoolDetail view={view} after={after} id={row.key} columns={columns} seal={seal} onSources={(what, pick) => sources(row.key, what, pick)} swapFor={(id) => swapFor(id, row.key)} hideWaiting={!!onlyPools}/>}</Fragment>
          : <Fragment key={row.key}><button type="button" class="lab text group-row-name" aria-expanded={expanded.includes(row.key)} onClick={() => expand(row.key)}><b>{expanded.includes(row.key) ? '▾' : '▸'} {row.name}</b>{row.leader && <span class="sub">组长 {row.leader}</span>}</button>
          {row.cells.map((cell, i) => { if (cell === null) return <span key={i}/>;
            const at = { key: row.key, i }; const me = picked?.key === row.key && picked.i === i;
            return <span key={i} data-k={row.key} data-i={i} role="button" tabIndex={stop?.key === row.key && stop.i === i ? 0 : -1} aria-pressed={me}
              aria-label={`${day(view.dates[i])} ${row.name.replace('其中', '')} ${cell.n < 0 ? `超出 ${amount(-cell.n)} 人的工作量` : `还可安排 ${amount(cell.n)} 人`}`}
              class={`col bar-${cell.state}${view.gone[i] ? ' past' : ''}${picked?.i === i ? ' pk' : ''}${me ? ' sel' : ''}${cell.mark ? ' unconf' : ''}`} data-help={cell.mark ? `${cell.help}（按未确认的全量测试人天算）` : cell.help}
              onClick={() => { setSel(at); setCursor(at); }} onKeyDown={(event) => onCellKey(event, at)} onFocus={() => setCursor(at)}>
              <b>{cellText(cell)}</b><i style={{ '--h': `${cell.h}%` }}/></span>; })}<span class="tail group-row-tail">{row.ratio != null && <b>已排 {row.ratio}%</b>}{row.tail}</span>
          {why && picked?.key === row.key && <div class="why num"><div><div class="eq">{why.lead}<span class={why.result.tone === 'bad' ? 'bad' : ''}>{why.result.text}</span></div>
            {why.pools && <div class="sub2">{why.pools.map((entry, n) => <Fragment key={entry.id}>{n > 0 && ' · '}<button type="button" class="link"
              onClick={() => expand(entry.id, { key: entry.id, i: picked.i })}>{entry.name}</button> <span class={entry.value < 0 ? 'bad' : entry.value === 0 ? 'warn' : ''}>{amount(entry.value)}</span></Fragment>)}</div>}
            {why.next && <div class="sub2">{why.next}</div>}</div>
            <button type="button" class="link" onClick={() => daySources(row.key, view.dates[picked.i])}>看当天来源 →</button></div>}
          {expanded.includes(row.key) && <PoolDetail view={view} after={after} id={row.key} columns={columns} seal={seal} onSources={(what, pick) => sources(row.key, what, pick)} swapFor={(id) => swapFor(id, row.key)} hideWaiting={!!onlyPools}/>}</Fragment>)}</div></div>}
      {!view.none && <p class="cnote num">{view.chartNote}{view.chartNote && ' '}点任一格，看那一天怎么算出来的；Esc 清掉。</p>}
      {!view.none && view.unconfirmed && <p class="cnote num warn">{view.unconfirmed}<a class="link" href="#settings/calendar">去确认 →</a></p>}</div>
    {!onlyPools && <p class="pend-line num">还没定组的任务 {items.flatMap((item) => item.assignments ?? []).filter((row: Data) => row.phase !== '配合测试' && !row.confirmed && !row.cancelledOn && (!row.poolId || value.pools.some((entry: Data) => entry.id === row.poolId && entry.pending))).length} 条 <a class="link" href="#queue">去排序会 →</a></p>}
    {view.past && train && seal && env.rewind && <p class="sec-note num"><button type="button" class="link" data-help="把顶栏的日子设成封版日，全站只读，看那天大家看到的样子"
      onClick={() => env.rewind!(seal)}>回看 {day(seal)}（封版那天）的全站 →</button></p>}</>;
}

/** 来源抽屉（D-162）：一个池在这段日子里由哪些占用组成，每条来自哪一条写入。数取 GET /capacity 每天的 sources，写入取 GET /changes，不加接口。 */
type SourcePick = { only?: string[]; date?: string; segment?: SegmentPick };
function PoolSources({ env, capacity, pool, poolId, what, pick, nested }: { env: Env; capacity: Data; pool: string; poolId: string; what: string; pick: SourcePick; nested?: boolean }) {
  const changes = useResource('/changes', env, true);
  const calendar = useResource('/calendar', env, true);
  const rows = pick.segment ? segmentSources(capacity, poolId, pick.segment) : poolSources(capacity, poolId, pick);
  const total = rows.reduce((n, row) => n + row.personDays, 0);
  return <>{nested ? <h3>{pool}</h3> : <h2>{pool} · 来源</h2>}<p class="muted num">{what}：{rows.length ? `${rows.length} 条占用，共 ${amount(total)} 人天` : '没有占用'}</p>
    {!changes.value || !calendar.value ? <Loading error={changes.error || calendar.error}/> : <Table empty="这几天没有占用。" headings={['占用', '人天', '日子', '来自哪一条写入']} rows={rows.map((row) =>
      [row.trial ? <>{row.name} <span class="it">保存的结果</span></> : row.itemId ? <a href={itemLinkV2(row.itemId)}>{row.name}</a> : row.name, amount(row.personDays), daySpan(row.days[0], row.days.at(-1)), sourceWrites(row, changes.value!.entries, env.today ?? '', calendar.value!.trains) || ''])}/>}</>;
}

/** 试算段的全写：“（试算）”单独一块不缩，省略号只截前后的名称和人数（复检 5 第 2 条）。 */
function TrialText({ parts }: { parts: BarPart[] }) {
  // 标记按数据单独一块（复检 6 第 2 条），需求名里本来带的“（试算）”照原文。
  // 相邻的字并成一块，只出一个省略号，不会每块各剩一截。
  const blocks = parts.reduce<BarPart[]>((list, part) => { const last = list.at(-1);
    if (last && !last.mark && !part.mark) last.text += part.text; else list.push({ ...part }); return list; }, []);
  return <span class="tf">{blocks.map((part, i) => <span key={i} class={part.mark ? 'tm' : 'tx'}>{part.text}</span>)}</span>;
}
/** 点开一个池，画在柱图里“其中{池}”那一行下面（D-164）：变化点、容量条（人天在悬停）、人的时间条、意向。池的每天还剩就是柱图那一行，这里不另画。
 *  容量条、每一段都能点开看来源（D-162）。人多时先露超载的人和前 8 行，其余收进“还有 N 人 ▾”。 */
function PoolDetail({ view, after, id, columns, seal, onSources, swapFor, hideWaiting = false }: { view: ReturnType<typeof peopleView>; after?: ReturnType<typeof peopleView>; id: string; columns: JSX.CSSProperties; seal?: string;
  onSources: (what: string, pick?: SourcePick) => void; swapFor?: (person: string) => (() => void) | undefined; hideWaiting?: boolean }) {
  const detail = (after ?? view).detail(id);
  const base = view.detail(id);
  const tip = after && base.bar.remaining !== detail.bar.remaining ? `${detail.bar.tip.split(' · 空')[0]} · 空 ${amount(base.bar.remaining)} → ${amount(detail.bar.remaining)} 人天 · 含保存的结果` : detail.bar.tip;
  const width = view.dates.length;
  const entry = useRef<HTMLButtonElement>(null);
  const [all, setAll] = useState(false);
  const { shown: shownLines, more } = foldLines(detail.lines as (typeof detail.lines[number] & { count?: number })[], all);
  return <div class="pd in"><div class="pd-head"><div class="num" style={{ fontSize: '14px' }}>{detail.change}</div>
    <div><div class="muted">这段日子的人力，被谁占着 · <button ref={entry} type="button" class="link num" data-help="点开看整根容量条的来源"
      aria-label={`${tip}，点开看来源`} onClick={() => onSources('整根容量条')}>{tip}</button></div>
      {/* 整根的入口是上面那行的文字按钮；条底下垫的一层只是鼠标区域，点“空着”的部分用，不领焦点（复检 3 第 3 条）：
          先把焦点放到文字入口再打开，关上侧栏就回到文字入口。段各是一个按钮，不嵌套。 */}
      <div class="cap cap-keys" style={{ marginTop: '8px' }}><span class="cap-all" data-help={tip} onClick={() => { entry.current?.focus(); onSources('整根容量条'); }}/>
        {detail.bar.parts.map((part, i) => <button key={part.name} type="button" class={`c${i + 1}${part.trial ? ' trial' : ''}`} data-help={part.tip} aria-label={`${part.tip}，点开看来源`}
        style={{ width: `${100 * part.personDays / Math.max(1, detail.bar.total, detail.bar.parts.reduce((n, row) => n + row.personDays, 0))}%` }}
        onClick={() => onSources(part.name, { only: part.ids })}/>)}</div>
      <div class="legend">{detail.bar.parts.map((part, i) => <span key={part.name} data-help={part.tip}><i class={`c${i + 1}${part.trial ? ' trial' : ''}`}/>{part.name}{part.trial && <span class="it">保存的结果</span>}</span>)}<span><i/>空着</span></div></div></div>
    <div class="days tlx num" style={columns}><span/>{view.dates.map((date) => <span key={date} class={`ax${date === seal ? ' seal' : ''}`}>{slash(date)}</span>)}<span/>
      {shownLines.map((line) => <Fragment key={line.name}><span class={`lab${line.over ? ' bad' : ''}`}>{line.name}</span>
        {line.segments.length ? (() => { let at = 0; return line.segments.flatMap((bar, i) => { const gap = bar.from - at; at = bar.from + bar.span;
          // 时间条每一段是一个按钮，点开这一段的人、这几条占用在窗口里的来源（D-162）；请假那段没有占用，只悬停。
          const look = { class: `b${bar.cut ? ' cut' : ''}${bar.over ? ' over' : ''}${bar.trial ? ' trial' : ''}`, style: { gridColumn: `span ${bar.span}` }, 'data-help': bar.tip };
          return [gap > 0 && <span key={`g${i}`} style={{ gridColumn: `span ${gap}` }}/>, bar.pick
            ? <button key={i} type="button" {...look} aria-label={`${bar.tip}，点开看来源`} onClick={() => onSources(bar.tip, { segment: bar.pick })}>
              {/* 试算段放不下全文时只写“试”，再窄就只靠样式认（复检 4 第 2 条，宽度判断在样式表里） */}
              {bar.trial && bar.text ? <><TrialText parts={bar.parts ?? [{ text: bar.text }]}/><span class="ts">试</span></> : bar.text}</button>
            : <span key={i} {...look}>{bar.text}</span>]; }).concat(at < width ? [<span key="end" style={{ gridColumn: `span ${width - at}` }}/>] : []); })()
          : <span class="track" style={{ gridColumn: `span ${width}` }}>空着</span>}<span class="tail person-tail">{line.tail}{[...new Set(line.segments.flatMap((bar) => bar.pick?.persons ?? []))].map((person, index, ids) => {
            const action = swapFor?.(person);
            return action && <button key={person} type="button" class="link" onClick={action}>换人{ids.length > 1 ? ` ${person.replace(/^姓名:/, '')}` : ''}</button>;
          })}</span></Fragment>)}
      {more && <button type="button" class="link more-people" onClick={() => setAll(true)}>{more}</button>}</div>
    {detail.note && <p class="pnote num">{detail.note}</p>}
    {!hideWaiting && detail.intents.map((row) => <p key={row.tag} class="intent num"><span class="it">{row.tag}</span>{row.text}<a class="link" href={row.href}>去分配 →</a></p>)}</div>;
}

const outcomes = [['onTime', '按时'], ['early', '提前'], ['deferred', '顺延（承诺未兑现）'], ['withdrawn', '撤出']] as const;
function V2Commitments({ value }: { value: Data }) {
  return <Table empty="没有。" headings={['结论', '需求', '现在的阶段', '原因']} rows={outcomes.flatMap(([key, label]) => (value[key] ?? []).length
    ? value[key].map((row: Data) => [label, <a href={itemLinkV2(row.id)}>{row.name}</a>, blank(row.stage), blank(row.reason)])
    : [[`${label} 0 条`, '—', '—', '—']])}/>;
}

function V2TrainReview({ env, train, codes }: { env: Env; train: string; codes: string[] }) {
  const [from, setFrom] = useState(train);
  const [to, setTo] = useState(train);
  const data = useResource(`/trains/${train}/review?${new URLSearchParams({ from, to })}`, env);
  const ratio = (n: number | null) => n === null ? '—' : `${amount(n * 100)}%`;
  return <><h2>{train} · 交付复盘</h2><div class="toolbar"><label>从<select value={from} onChange={(event) => setFrom(event.currentTarget.value)}>
    {codes.map((code) => <option key={code}>{code}</option>)}</select></label><label>到<select value={to} onChange={(event) => setTo(event.currentTarget.value)}>
      {codes.map((code) => <option key={code}>{code}</option>)}</select></label></div>
    {!data.value ? <Loading error={data.error}/> : <><V2Commitments value={data.value.outcomes}/>
      <h3>多个班次</h3><p>共 {data.value.count} 条需求 · 准时率 {ratio(data.value.onTimeRate)} · 顺延率 {ratio(data.value.deferredRate)}</p>
      <Table empty="这段班次还没有发车。" headings={['班次', '实际发布', '按时', '提前', '顺延', '撤出']} rows={data.value.trends.map((row: Data) => [row.train, day(row.releasedOn),
        ...outcomes.map(([key]) => row.outcomes[key]?.length ?? 0)])}/>
      <Table empty="这段班次还没有发布的需求。" headings={['需求', '首次承诺', '从提出到发布', '从确认排期到发布', '等分配', '等开发', '等测试', '等版本']} rows={data.value.items.map((row: Data) =>
        [<a href={itemLinkV2(row.id)}>{row.name}</a>, row.first, blank(row.cycle.proposedToRelease), blank(row.cycle.acceptedToRelease),
          ...['allocation', 'development', 'test', 'release'].map((key) => blank(row.waits[key]))])}/></>}
  </>;
}

/** 班次页（5.2 节第二版，D-159）：只讲上车。班次条换班，下面是日子、结论、上车一块、人力小卡、发车报告。 */
function V2Trains({ env, id }: { env: Env; id?: string }) {
  const overview = useResource('/overview', env, true);
  const board = useResource('/board?types=需求,专项,穿刺', env, true);
  const trains: Data[] = overview.value?.trains ?? [];
  const departing = trains.filter((train) => train.depart && !train.problem);   // 日历没配全的班没有日子，不取详情（D-162）
  const details = useResources(overview.value ? departing.map((train) => `/trains/${encodeURIComponent(train.train)}`) : undefined, env);
  const released = details.value ? departing.filter((_, i) => details.value![i].releasedOn).map((train) => train.train as string) : undefined;
  const reports = useResources(released?.map((train) => `/trains/${encodeURIComponent(train)}/report`), env);
  const head = <div class="page-heading"><div><h1>班次</h1><p class="kicker">每一班谁上车、能不能赶上。条可以左右滑，点一班换一班。</p></div></div>;
  if (!overview.value || !board.value || !details.value || !reports.value) return <>{head}<Loading error={overview.error || board.error || details.error || reports.error}/></>;
  const today = env.today ?? '';
  const byTrain = Object.fromEntries(departing.map((train, i) => [train.train, details.value![i]]));
  const reportOf = Object.fromEntries(released!.map((train, i) => [train, reports.value![i]]));
  const items: Data[] = board.value.items;
  return <>{head}<V2TrainsPage env={env} id={id} trains={trains} blocks={rideBar(trains, byTrain, reportOf, items, today)} byTrain={byTrain} reportOf={reportOf} items={items}/></>;
}

function V2TrainsPage({ env, id, trains, blocks, byTrain, reportOf, items }: { env: Env; id?: string; trains: Data[]; blocks: BarBlock[]; byTrain: Record<string, Data>; reportOf: Record<string, Data>; items: Data[] }) {
  const hash = (code: string) => `#overview/${encodeURIComponent(code)}`;
  const { selected, note } = useTrainPick(blocks, id, currentTrainOf(trains, env.today ?? ''), hash);
  const train = trains.find((row) => row.train === selected);
  return <><TrainBar blocks={blocks} selected={selected} note={note} onSelect={(code) => { endFallbacks(); location.replace(hash(code)); }}/>
    {train && <div key={selected} class="tfade"><V2TrainRide env={env} train={train} detail={byTrain[train.train]} report={reportOf[train.train]} items={items} trains={trains}/></div>}</>;
}

function V2TrainRide({ env, train, detail, report, items, trains }: { env: Env; train: Data; detail: Data; report?: Data; items: Data[]; trains: Data[] }) {
  const [check, setCheck] = useState(false);
  const [merged, setMerged] = useState<string[]>([]);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);
  const today = env.today ?? '';
  const id: string = train.train;
  const stage = trainStage(train, detail, today);
  const upcoming = train.seal >= today;
  const capacity = useResource(upcoming ? `/capacity?train=${encodeURIComponent(id)}` : undefined, env, true);
  const changes = useResource(stage === 'open' ? undefined : '/changes', env, true);
  const filled = useResource(stage === 'awaiting' || stage === 'departed' ? `/trains/${encodeURIComponent(id)}/report` : undefined, env, true);
  // 以前的班（过了封版日的）的人力一行，数取那一班日子里每天的快照（D-160）。
  // 离封版按完整的工作日日历数（不是从今天起的格子）。
  const calendar = useResource('/calendar', env, true);
  const calendarDays = calendar.value ? new Workdays(calendar.value.config).days : [];
  const span = calendar.value && !upcoming ? pastWindow(trains, id, calendarDays, calendar.value.config.scheduleFrom) : undefined;
  const pastCapacity = useResource(span ? `/capacity?from=${span.from}&to=${span.to}` : undefined, env, true);
  const pastLoad = useResource(span ? `/capacity/load?from=${span.from}&to=${span.to}` : undefined, env, true);
  if ((upcoming && !capacity.value) || (stage !== 'open' && !changes.value) || !calendar.value) return <Loading error={capacity.error || changes.error || calendar.error}/>;
  const workdays = upcomingWorkdays(trains);
  const view = ridePage({ train, trains, detail, report: report ?? filled.value, items, pools: capacity.value?.pools, today, workdays, calendarDays,
    changes: changes.value?.entries, overloads: capacity.value?.overloads, windows: capacity.value?.windows, check: check && (stage === 'open' || stage === 'sealed' || stage === 'awaiting') });
  const boarded: Data[] = detail.boarded ?? [];
  const manifest = () => boarded.map((row) => `${row.id}\t${row.name}${row.marks?.length ? `\t${row.marks.map(shownMark).join(' · ')}` : ''}`).join('\n');
  const record = (active: Env, row: Data, boarding: boolean) => active.drawer(<><h2>{boarding ? '上车' : '本班未上车'} · {row.name}</h2>
    <EditForm env={active} path={`/trains/${encodeURIComponent(id)}/boarding`} title={boarding ? '记上车' : '记本班未上车'} cancel
      fields={(form) => ({ itemId: row.id, boarded: boarding, merged: form.has('merged'), reason: str(form, 'reason'), nextTrain: str(form, 'nextTrain') })}
      receipt={() => ({ text: boarding ? '已记上车。' : '已记本班未上车。', href: itemLinkV2(row.id), destination: '查看需求' })}>
      {boarding ? <label><input type="checkbox" name="merged" required defaultChecked={merged.includes(row.id)}/>已按各侧截止合入主干</label> : <>
        {detail.nextTrains?.length ? <label>下一候选班次<select name="nextTrain" required><option value="">选择班次</option>
          {detail.nextTrains.map((code: string) => <option key={code}>{code}</option>)}</select></label> : <p>超出日历范围</p>}
        <label>原因<input name="reason" required/></label></>}
    </EditForm></>);
  const fill = (active: Env) => active.drawer(<><h2>{id} 发布报告</h2><EditForm env={active} path={`/trains/${encodeURIComponent(id)}/report`} method="PUT" cancel
    fields={(form) => ({ releasedOn: str(form, 'releasedOn') || undefined, onTime: str(form, 'onTime') ? str(form, 'onTime') === '是' : undefined,
      fullTestPersonDays: str(form, 'effort') === '' ? undefined : number(form, 'effort'), defects: str(form, 'defects') === '' ? undefined : number(form, 'defects') })}
    receipt={() => ({ text: '已保存发布报告。', href: `#overview/${encodeURIComponent(id)}`, destination: '查看班次' })}>
    <label>实际发布日<input type="date" name="releasedOn" min={train.seal} max={env.today} defaultValue={filled.value?.releasedOn}/></label>
    <label>是否按时发布<Select name="onTime" initial={filled.value?.fill?.onTime == null ? '' : filled.value.fill.onTime ? '是' : '否'}><option value="">等确认</option><option>是</option><option>否</option></Select></label>
    <label>全量测试实际人天<input type="number" name="effort" step="0.01" min="0" defaultValue={filled.value?.fill?.fullTestPersonDays}/></label>
    <label>发布后缺陷<input type="number" name="defects" step="1" min="0" defaultValue={filled.value?.fill?.defects}/></label>
  </EditForm></>);
  const download = () => {
    const url = URL.createObjectURL(new Blob(['﻿', manifest()], { type: 'text/plain;charset=UTF-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `${id}-上车清单.txt`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const more = <More label="更多"><LevelButton env={env} level={4} action={async () => { await navigator.clipboard.writeText(manifest()); setCopied(true); }}>{copied ? '已复制' : '复制清单'}</LevelButton>
    <LevelButton env={env} level={4} action={download}>下载清单</LevelButton></More>;
  const right = stage === 'departed' ? more : check ? <button type="button" onClick={() => setCheck(false)}>退出检查</button>
    : <>{more}<LevelButton env={env} level={4} primary={today >= train.seal} action={() => setCheck(true)}>封版检查</LevelButton></>;
  const cell = (value: RideCell, right = false) => <div class={`num${right ? ' r' : ''}`}><span class={value.tone || undefined}>{value.text}</span>
    {value.sub && <div class="sub"><span class={value.subTone || undefined}>{value.sub}</span></div>}</div>;
  const line = (row: RideRow) => {
    const body = <><div><div class="title">{row.name}<span class="id num">{row.id}</span></div>{row.proposer && <div class="sub">{row.proposer}</div>}</div>
      <div><div><span class={`dot ${row.dot}`}/>{row.status}{row.over && <span class="mk bad" data-help={row.over}>超出</span>}</div>{row.now && <div class="sub num">{row.now}</div>}</div>
      {cell(row.done)}</>;
    if (check && row.decide) {
      const source = (detail.boarding ?? []).find((entry: Data) => entry.id === row.id) ?? row;
      return <div key={row.id} class="gr">{body}<div class="r num"><label class="chk"><input type="checkbox" checked={merged.includes(row.id)}
        onChange={(event) => setMerged((list) => event.currentTarget.checked ? [...list, row.id] : list.filter((entry) => entry !== row.id))}/>已按各侧截止合入主干</label>
        <span class="acts"><LevelButton env={env} level={4} action={(active) => record(active, source, false)}>本班未上车</LevelButton>
          {source.ready && <LevelButton env={env} level={4} primary action={(active) => record(active, source, true)}>上车</LevelButton>}</span></div></div>;
    }
    return <a key={row.id} class="gr" href={itemLinkV2(row.id)}>{body}{cell(row.board, true)}</a>;
  };
  const window = capacity.value?.windows?.find((row: Data) => row.train === id);
  return <><p class="verdict num"><Parts parts={view.conclusion}/></p>{view.overview ? <div class="train-overview"><SummaryCard cells={view.overview.slice(0, 2)} cols="repeat(2, minmax(0, 1fr))"/></div>
    : <p class="kicker num train-date"><Parts parts={view.date}/></p>}
    <Block title={view.title} right={right} note={view.count ? view.note : undefined}>
      {view.count ? <div class="card grid-rows ride"><div class="gr gh"><span>需求</span><span>现在</span><span>做完</span><span class="r">上车</span></div>
        {view.groups.map((group) => {
          const open = shown[group.title] ?? !group.folded;
          const all = shown[`${group.title}:all`];
          return <Fragment key={group.title}><div class="grp num"><span>{group.title} · {group.rows.length}</span>
            {group.folded && <button type="button" class="link" onClick={() => setShown((value) => ({ ...value, [group.title]: !open }))}>{open ? '收起 ▴' : '展开 ▾'}</button>}</div>
            {open && (all ? group.rows : group.rows.slice(0, 10)).map(line)}
            {open && !all && group.more > 0 && <button type="button" class="grp" onClick={() => setShown((value) => ({ ...value, [`${group.title}:all`]: true }))}>还有 {group.more} 条 ▾</button>}</Fragment>;
        })}</div> : <div class="card pad"><p class="muted">{view.empty}</p></div>}</Block>
    {window && <Block title="各组人手 · 到封版前每天至少还可安排"
      right={<a class="link" href={`#people?train=${encodeURIComponent(id)}`}>看 {id} 的各组人手 →</a>}>
      <SummaryCard cells={peopleCells(capacity.value!, window)} cols="repeat(3, minmax(0, 1fr))"/></Block>}
    {(stage === 'awaiting' || stage === 'departed') && <Block title="发布报告" right={<LevelButton env={env} level={4} action={fill}>补填</LevelButton>}
      note={stage === 'departed' ? '各类是哪几条，看上面的分组。' : undefined}>
      {stage === 'awaiting' ? <div class="card pad"><p class="muted">{awaitingLine(train)}</p></div>
        : !filled.value ? <Loading error={filled.error}/> : <div class="card grid-rows rep num">{releaseReport(filled.value, changes.value?.entries).map((row) =>
          <div key={row.label} class="gr"><span class="k">{row.label}</span><div>{row.lines ? row.lines.map((text) => <div key={text}>{text}</div>) : <Parts parts={row.parts}/>}
            {row.sub && <div class="sub">{row.sub}</div>}</div></div>)}</div>}</Block>}
    {!upcoming && <Block title="人力">{pastCapacity.value && pastLoad.value && span ? (() => {
      const line = pastPeopleLine(peopleView(pastCapacity.value, pastLoad.value, items, '', today, train.seal, span.days), id);
      return <div class="card pad num past-line"><span><Parts parts={line.parts}/></span>{line.link && <a class="link" href={`#people?train=${encodeURIComponent(id)}`}>{line.link}</a>}</div>;
    })() : <Loading error={calendar.error || pastCapacity.error || pastLoad.error}/>}</Block>}
    {stage === 'departed' && <V2TrainReview env={env} train={id} codes={trains.filter((row) => row.depart && row.seal <= today).map((row) => row.train)}/>}</>;
}

const toneOf = (value?: number | null) => value == null ? '' : value < 0 ? 'negative' : value === 0 ? 'warn' : '';

/** 人 × 天格子：一行一个人或一条承接；fill 是从下往上填的比例，−1 是意向（虚线框）。最后一列是封版日。 */
function SeatRows({ label, rows, dates, counts, onOpen, labelWidth = 96 }: { label: string; rows: GridRow[]; dates: string[]; counts?: number[]; onOpen?: (index: number) => void; labelWidth?: number }) {
  const fill = (n: number) => n >= 100 ? { background: 'var(--taken)', boxShadow: 'none' } : n > 0 ? { background: `linear-gradient(to top, var(--taken) ${n}%, var(--surface) ${n}%)` } : undefined;
  return <div class="seat-scroll"><div class="seats num" role="table" aria-label={label}
    style={{ gridTemplateColumns: `${labelWidth}px repeat(${dates.length}, minmax(24px, 64px)) minmax(120px, 1fr)` }}>
    <span class="lab"/>{dates.map((date, i) => <span key={date} class={`d${i === dates.length - 1 ? ' seal' : ''}`}>{slash(date)}</span>)}<span/>
    {rows.map((row, r) => <Fragment key={r}><span class="lab">{row.name}</span>{row.cells.map((cell, i) => cell.fill > 0 && onOpen
      ? <button key={i} type="button" class="cell" style={fill(cell.fill)} data-help={cell.tip} aria-label={`${row.name} ${day(dates[i])} ${cell.tip}`} onClick={() => onOpen(i)}/>
      : <span key={i} class={`cell${cell.fill < 0 ? ' i' : ''}`} style={fill(cell.fill)} data-help={cell.tip}>{cell.away ? '—' : ''}</span>)}<span class="what">{row.tail}</span></Fragment>)}
    {counts && <><span class="lab faint">还可安排</span>{counts.map((n, i) => <button key={i} type="button" class={`link cnt ${toneOf(n)}`} onClick={() => onOpen?.(i)}>{amount(n)}</button>)}<span/></>}
  </div></div>;
}

function V2Queue({ env }: { env: Env }) {
  const data = useResource('/queue', env);
  const items = useResource('/board?types=需求,专项,穿刺', env);
  const pools = useResource('/pools', env);
  const overview = useResource('/overview', env, true);
  // 顶部的当前班次卡同首页那张：取 GET /capacity（当前班）和本班详情，不用 /queue 的 capacity（5.6 节，D-164）。
  const capacity = useResource('/capacity', env, true);
  const readiness = useResource(env.actor && env.actor.level >= 3 ? '/readiness' : undefined, env, true);
  const [failure, setFailure] = useState('');
  if (!data.value || !items.value) return <Loading error={data.error || items.error}/>;
  const { waiting = [], candidates = [], changes = [], conclusions = [] } = data.value;
  const conclusion = queueConclusion(items.value.items, waiting, pools.value?.pools ?? [], { trains: overview.value?.trains, today: env.asOf || env.today });
  const record = (id: string) => items.value?.items.find((row: Data) => row.id === id);
  const open = (id: string, accept = false) => env.drawer(<V2AssignDrawer env={env} item={record(id)} accept={accept}/>);
  async function move(from: number, to: number, active: Env) {
    const ids = waiting.map(({ id }: Data) => id);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    try { await send('/queue/order', { ids, baseVersion: active.version });
      active.refresh({ text: `已把 ${waiting[from].name} ${to < from ? '上移' : '下移'}到第 ${to + 1} 位。` }); }
    catch (error) { setFailure(errorString(error)); }
  }
  function yieldDrawer(row: Data, active: Env) {
    active.drawer(<><h2>让路 · {row.name}</h2><EditForm env={active} path="/queue/yield" preview cancel
      fields={(form) => ({ insertItemId: row.id, yieldItemId: str(form, 'id'), reason: str(form, 'reason') })}
      previewDetails={(result) => <Table empty="没有要挪的任务。" headings={['需求', '任务', '计划日期', '预计班次']} rows={result.trials.flatMap((trial: Data, i: number) =>
        trial.assignments.map((assignment: Data) => [i === 0 ? row.name : '让路需求', assignment.id, daySpan(assignment.from, assignment.to), trial.train]))}/>}
      receipt={() => ({ text: '已更新排序安排。', href: '#queue', destination: '查看排序会' })}>
      <label>让路需求<select name="id" required><option value="">选择需求</option>{candidates.map((item: Data) => <option value={item.id} key={item.id} disabled={!item.canYield}>
        {item.name}{item.canYield ? '' : ' · 任务都已开始，不能让路'}</option>)}</select></label><label>原因<input name="reason"/></label></EditForm></>);
  }
  const trains: string[] = (overview.value?.trains ?? []).filter((row: Data) => row.depart).map((row: Data) => row.train);
  const work = queueWork({ changes, items: items.value.items, capacity: capacity.value });
  const text = conclusions.join('\n');
  return <><div class="queue-top"><h1>排序会</h1>
      {!env.asOf && <More label="更多"><LevelButton env={env} level={4} action={(active) => active.drawer(<><h2>动用预留人手</h2><EditForm env={active} path="/buffer/use" preview cancel
      fields={(form) => ({ poolId: str(form, 'poolId'), from: str(form, 'from'), to: str(form, 'to'), people: number(form, 'people'), reason: str(form, 'reason') })}
      receipt={() => ({ text: '已动用预留人手。', href: '#queue', destination: '查看排序会' })}>
      <label>组<select name="poolId" required><option value="">选择组</option>{pools.value?.pools.filter((pool: Data) => !pool.pending)
        .map((pool: Data) => <option key={pool.id} value={pool.id}>{pool.name}</option>)}</select></label>
      <label>从<input name="from" type="date" min={active.today} defaultValue={active.today} required/></label>
      <label>到<input name="to" type="date" min={active.today} defaultValue={active.today} required/></label>
      <label>每天动用人数<input name="people" type="number" min="0.01" step="0.01" required/></label><label>原因<input name="reason" required/></label>
    </EditForm></>)}>动用预留人手</LevelButton>
      <button type="button" disabled={!text} onClick={() => void navigator.clipboard.writeText(text)}>复制本次结论</button></More>}</div>
    <p class="verdict">{conclusion.text}</p>
    {capacity.value && <V2TrainCard env={env} capacity={capacity.value} items={items.value.items} summary flash={env.flash?.people?.pool} readiness={readiness.value}/>}
    {failure && <p class="alert error" role="alert">{failure}</p>}
    {work.length > 0 && <Block title="本周要处理"><div class="list">{work.map((row) => <Row key={row.key}
      title={<span class="plain"><span class={row.tone}>{row.kind}</span>　{row.text}</span>}>{row.href && <a class="link" href={row.href}>{row.link}</a>}</Row>)}</div></Block>}
    <Block title={`排队 ${waiting.length} 条`}>{waiting.length || env.flash?.accepted ? <div class="card queue-list">
      {env.flash?.accepted && <div class="q flash"><span class="no num">✓</span><div><div class="title">{env.flash.accepted.name}</div></div>
        <div>已确认排期 · 承诺 {env.flash.accepted.train}</div><span/></div>}
      {waiting.map((row: Data, index: number) => {
        const view = queueRow(row, record(row.id), trains);
        return <div key={row.id} class="q"><span class="no num">{index + 1}</span>
          <div><a class="title" href={itemLinkV2(row.id)}>{row.name}</a><div class="sub num">{view.sub}</div></div>
          <div class="num"><span class={view.trial.tone}>{view.trial.text}</span>{view.trial.sub && <div class={`sub${view.trial.tone === 'bad' ? ' bad' : view.trial.sub.startsWith('没有余量') ? ' warn' : ''}`}>{view.trial.sub}</div>}</div>
          {!env.asOf && <div class="acts">{canLevel(env, 3) && <More>
            {index > 0 && <LevelButton env={env} level={4} action={(active) => void move(index, index - 1, active)}>上移</LevelButton>}
            {index < waiting.length - 1 && <LevelButton env={env} level={4} action={(active) => void move(index, index + 1, active)}>下移</LevelButton>}
            <LevelButton env={env} level={3} action={(active) => active.drawer(<V2Disposition env={active} item={record(row.id)!} action="reject" label="退回产品补充"/>)}>退回产品补充</LevelButton>
            <LevelButton env={env} level={4} action={(active) => yieldDrawer(row, active)}>让路</LevelButton></More>}
            <LevelButton env={env} level={3} primary={index === 0} action={() => open(row.id, true)}>确认排期</LevelButton></div>}</div>;
      })}</div> : <p class="sec-note">没有排队的需求。产品提了需求以后，会排在这里。</p>}</Block>
    <Block title="等分配的任务">{conclusion.tasks.length ? <div class="list">{conclusion.tasks.map((row) => { const card = waitingCard(row); return <Row key={row.id} title={<a href={itemLinkV2(row.itemId)}>{card.title}</a>}
      sub={card.body}>{!env.asOf && <LevelButton env={env} level={3} action={(active) => active.drawer(<V2AssignDrawer env={active} item={record(row.itemId)} focus={row.id}/>)}>分配</LevelButton>}</Row>; })}</div>
      : <p class="sec-note">没有等分配的任务。</p>}</Block>
    <Block title={`本次结论 · ${conclusions.length}`} right={conclusions.length ? <button type="button" class="link" onClick={() => void navigator.clipboard.writeText(text)}>复制</button> : undefined}>
      {conclusions.length ? <div class="list">{conclusions.map((line: string) => <Row key={line} title={<span class="plain">{line}{conclusionIntents(line, items.value!.items) && <span class="lbl dash">{conclusionIntents(line, items.value!.items)}</span>}</span>}/>)}</div>
        : <p class="sec-note">还没有。确认排期或退回产品补充以后，这里一条一行，可以复制。</p>}</Block></>;
}

/** 第二版的块：卡外的块标题，卡里放表或几行字（5.12 节公共写法）。 */
function Section({ title, right, children, receipt }: { title: ComponentChildren; right?: ComponentChildren; children?: ComponentChildren; receipt?: string }) {
  return <Block title={title} right={right} receipt={receipt}><div class="card pad">{children}</div></Block>;
}

/** receipt：在这一块里做的事（含从这一块打开的抽屉），回执放在这一块下面（5.23 节）。 */
function Block({ title, right, children, note, receipt }: { title: ComponentChildren; right?: ComponentChildren; children?: ComponentChildren; note?: ComponentChildren; receipt?: string }) {
  return <section class="sec" data-receipt={receipt}><div class="sec-h"><span>{title}</span>{right && <span class="acts">{right}</span>}</div>
    {children}{note && <div class="sec-note">{note}</div>}{receipt && <ReceiptSlot anchor={receipt}/>}</section>;
}

function Row({ title, sub, aside, children }: { title: ComponentChildren; sub?: ComponentChildren; aside?: ComponentChildren; children?: ComponentChildren }) {
  return <div class="row"><div><div class="title">{title}</div>{sub && <div class="sub">{sub}</div>}</div>{aside}{children && <div class="acts">{children}</div>}</div>;
}

function Dot({ text, tone = statusTone(typeof text === 'string' ? text : undefined) }: { text: ComponentChildren; tone?: string }) {
  return <span class="st"><span class={`dot ${tone}`}/>{text}</span>;
}

function More({ children, label = '更多' }: { children: ComponentChildren; label?: string }) {
  return <details class="menu more-menu"><summary>{label}</summary><div class="menu-content">{children}</div></details>;
}

/** 概况卡（5.12 节，D-164）：一格一件事，标签、主数、补充；可以有浅灰卡脚（左边条数和小胶囊，右边链接）。只管画。 */
function SummaryCard({ cells, cols, foot, small = false, flash }: { cells: SummaryCell[]; cols?: string; small?: boolean; flash?: string;
  foot?: { text: ComponentChildren; chips?: { text: string; tone: string }[]; href?: string; right?: ComponentChildren } }) {
  const left = foot && <>{foot.text}{foot.chips?.map((chip) => <span key={chip.text} class={`chip2 ${chip.tone}`}>{chip.text}</span>)}{foot.href && '→'}</>;
  return <div class={`kc num${small ? ' sm' : ''}`}>
    <div class="kc-row" style={cols ? { '--cols': cols } : undefined}>{cells.map((cell, index) => <div key={index}>
      <div class="lb">{cell.label}</div>
      <div class={`vl ${cell.tone ?? ''}`}><span class={flash && cell.label === flash ? 'flash' : ''}>{cell.value}</span>{cell.unit && <small>{cell.unit}</small>}</div>
      {cell.sub && (cell.href ? <a class={`mt ${cell.subTone ?? ''}`} href={cell.href} data-help={cell.tip}>{cell.sub}</a>
        : <div class={`mt ${cell.subTone ?? ''}`} data-help={cell.tip}>{cell.sub}{cell.bold && <b>{cell.bold}</b>}{cell.after}</div>)}
      {cell.mark && <div class="mt"><span class="cf no">{cell.mark}</span></div>}
    </div>)}</div>
    {foot && <div class="kc-foot">{foot.href ? <a class="l link" href={foot.href}>{left}</a> : <span class="l">{left}</span>}<span class="r">{foot.right}</span></div>}
  </div>;
}

/** 当前班次卡：卡外一行，卡里三栏大数字，卡下两个链接（5.2 节，D-159）。 */
function TrainCard({ kicker, columns, links }: { kicker: ComponentChildren; columns: { label: ComponentChildren; value: ComponentChildren; tone: string; note: ComponentChildren; bad?: boolean; tip?: string; text?: string; mark?: string }[]; links: ComponentChildren }) {
  return <section aria-label="当前班次"><h1 class="kicker">{kicker}</h1>
    <div class={`card pair${columns.length === 3 ? ' three' : ''}`}>{columns.map((column, index) => <div key={index}>
      <div class="muted">{column.label}</div>{column.text ? <div class={`big-text ${column.tone || 'faint'}`}>{column.text}</div>
        : <div class={`big num ${column.tone}`}>{column.value}<small>人</small></div>}
      <div class={column.bad ? 'bad num' : 'muted'} data-help={column.tip}>{column.note}</div>{column.mark && <span class="cf no">{column.mark}</span>}</div>)}</div>
    <p class="card-links num">{links}</p></section>;
}

function V2TrainCard({ env, capacity, items, summary = false, flash, readiness }: { env: Env; capacity?: Data; items?: Data[]; summary?: boolean; flash?: string; readiness?: Data }) {
  const window = capacity?.windows[0];
  const detail = useResource(window ? `/trains/${encodeURIComponent(window.train)}` : undefined, env, true);
  const board = useResource(items ? undefined : '/board?types=需求,专项,穿刺', env, true);
  const calendar = useResource(window ? '/calendar' : undefined, env, true);
  if (!window) return null;
  const train: string = window.train;
  const title = <>当前班次 · 到<Term name="封版"/>前每天至少还可安排</>;
  // 一个池都没有、只有待确认池（5.24、5.30 节）：日子照样写，还剩的位置写“还没有池”；卡脚写起排日、不发车的班、升级来的那句。
  const empty = emptyCard(window, calendar.value, capacity.pools, !!readiness?.items?.length, env.today ?? '', readiness?.upgradedAt);
  if (empty) return <EmptyTrainCard view={empty} title={title}/>;
  const foot = cardFoot(calendar.value, env.today ?? '', train, readiness?.upgradedAt);
  if (summary) {
    // 概况卡版（5.2 节“当前班次卡（概况卡）”）：开发、SE、测试、产品的首页放在主块下面。
    const view = summaryCard(capacity, detail.value, items ?? board.value?.items ?? [], env.today ?? '');
    return <Block title={title} note={foot || undefined}>
      <SummaryCard cells={view.cells} cols="1.35fr 1fr 1fr 1fr" flash={flash} foot={{ text: view.foot.text, chips: detail.value ? view.foot.chips : [], href: view.foot.href,
        right: <a class="link" href={view.link.href}>{view.link.text}</a> }}/></Block>;
  }
  const card = trainCard(window, capacity.pools, capacity.overloads, capacity.trains.find((row: Data) => row.train === train)?.seal);
  const list = items ?? board.value?.items;
  return <><TrainCard kicker={<>{card.kicker.split('封版')[0]}<Term name="封版"/>{card.kicker.split('封版')[1]}</>}
    links={<>{detail.value && list ? <a class="link" href={`#overview/${encodeURIComponent(train)}`}><Parts parts={rideSummary(detail.value, list, { trains: calendar.value?.trains, today: env.today }, train)}/> →</a> : <span/>}
      <a class="link" href={`#people?train=${encodeURIComponent(train)}`}>{card.link}</a></>}
    columns={card.columns.map((column, index) => ({ ...column, value: amount(column.value) || '—', tone: column.tone === 'neg' ? 'negative' : column.tone === 'zero' ? 'warn' : '',
      note: column.pool ? <a class="bad" href={`#people?train=${encodeURIComponent(train)}&pool=${encodeURIComponent(column.pool)}`}>{column.note}</a> : column.note,
      label: index === 0 ? 'SE 还可安排' : column.label }))}/>{foot && <p class="sec-note num">{foot}</p>}</>;
}

/** 我的承接：一条一行，一个按钮（5.18 节）。首页和身份菜单的抽屉共用。 */
function MineList({ env, rows, items, primary, recent = false }: { env: Env; rows: Data[]; items: Data[]; primary: boolean; recent?: boolean }) {
  let first = primary;
  const open = (active: Env, row: Data, action: string, label: string) => active.drawer(<V2AssignmentExecution env={active} row={row} item={{ name: row.itemName }} action={action} label={label}/>);
  const idle = rows.find((row) => row.confirmed && !row.actualStart && !row.forecast?.finished && row.phase !== '配合测试');
  // 没开工的行写离封版几个工作日；刚改完剩余天数的，挪了日子的行写“原来 ……”（回执带来的，原型 v11-remaining）
  const calendar = useResource('/calendar', env, true).value;
  const shown = useContext(ReceiptContext)?.receipt;
  const extra = { trains: calendar?.trains, workdays: calendar ? new Workdays(calendar.config).days : [], moved: shown?.moved, recent };
  return <><div class="list mine-list">{mineRows(rows, items, env.today ?? '', extra).map(({ row, view }) => {
    const level = env.actor?.id === row.owner || !env.actor ? 2 : 3;
    const label = view.action === 'start' ? '开始' : view.action === 'finish' ? '完成' : view.action === 'actual' ? '确认实际人天' : '';
    const isPrimary = !!label && canLevel(env, level) && first;
    if (isPrimary) first = false;
    // 先按等级滤，再看空不空（5.18 节）：一项都没有不出“更多 ▾”。
    const more = mineMenu(row, level, (need) => canLevel(env, need)).map((entry) =>
      <LevelButton key={entry.action} env={env} level={entry.level} action={(active) => open(active, row, entry.action, entry.title ?? entry.label)}>{entry.label}</LevelButton>);
    return <Row key={row.id} title={<a href={itemLinkV2(row.itemId)}>{view.title}</a>} sub={view.sub}
      aside={<div class="key num"><b>{view.key.main}</b>{view.key.sub && <span>{view.key.sub}</span>}</div>}>
      <Dot text={view.status} tone={view.tone}/>{view.tags.map((tag) => <span key={tag.text} class={`tg ${tag.tone}`}>{tag.text}</span>)}
      {more.length > 0 && <More>{more}</More>}
        {view.remaining && <LevelButton env={env} level={level} action={(active) => active.drawer(<RemainingDrawer env={active} row={row} item={items.find((entry) => entry.id === row.itemId) ?? { id: row.itemId, name: row.itemName }}/>)}>更新剩余天数</LevelButton>}
      {label && <LevelButton env={env} level={level} primary={isPrimary} action={(active) => open(active, row, view.action!, label)}>{label}</LevelButton>}</Row>;
  })}</div>{idle && <NotStartedNote env={env} row={idle} rows={items.find((item) => item.id === idle.itemId)?.assignments}/>}</>;
}

function V2Mine({ env }: { env: Env }) {
  const data = useResource(env.actor ? '/me/assignments' : undefined, env);
  const board = useResource(env.actor ? '/board?types=需求,专项,穿刺' : undefined, env, true);
  if (!env.actor) return <Block title="我的任务"><button type="button" class="primary" onClick={env.choose}>选身份</button></Block>;
  if (!data.value || !board.value) return <Loading error={data.error || board.error}/>;
  const rows: Data[] = data.value.assignments;
  const items = board.value?.items ?? [];
  const involved = joined(items, env.actor.id);
  const active = rows.filter((row) => !row.forecast?.finished || row.phase === '配合测试' && row.actualPersonDays == null);
  const finished = rows.filter((row) => !active.includes(row));
  const pending = active.filter((row) => row.forecast?.finished).length;
  const statement = myTaskConclusion(rows, items, env.actor.id, env.asOf || env.today || '');
  return <><h1>我的任务</h1><p class="verdict">{statement}</p>
    <Block title="" receipt="mine">{active.length > 0 ? <MineList env={env} rows={active} items={items} primary/>
      : !involved.length && !pending && <p class="sec-note">组长分配给你以后，会列在这里。</p>}</Block>
    {involved.length > 0 && <Block title="我参与的"><div class="list mine-list">{mineRows(involved, items, env.today ?? '').map(({ row, view }) =>
      <Row key={row.id} title={<a href={itemLinkV2(row.itemId)}>{view.title}</a>} sub={`${row.phase === '配合测试' ? cotestLine(row, items.find((one: Data) => one.id === row.itemId)?.assignments ?? []) : view.sub} · 负责人 ${row.ownerName}`}
        aside={<div class="key num"><b>{view.key.main}</b>{view.key.sub && <span>{view.key.sub}</span>}</div>}><Dot text={view.status} tone={view.tone}/></Row>)}</div></Block>}
    {finished.length > 0 && <details class="sec"><summary class="sec-h">已完成 {finished.length} 条 ▾</summary><MineList env={env} rows={finished} items={items} primary={false} recent/></details>}
    <a class="link" href="#my-group">看全组的安排 →</a></>;
}

function V2MyGroup({ env, search = '' }: { env: Env; search?: string }) {
  const pools = useResource('/pools', env);
  const board = useResource('/board?types=需求,专项,穿刺', env);
  const roster = useResource('/people', env);
  const permissions = useResource('/permissions', env);
  const load = useResource('/capacity/load?days=10', env, true);
  const busy = useResource(load.value?.days?.length ? `/capacity?from=${load.value.days[0]}&to=${load.value.days.at(-1)}` : undefined, env, true);
  if (!env.actor) return <><h1>我的组</h1><button class="primary" onClick={env.choose}>选身份</button></>;
  if (!pools.value || !board.value || !roster.value) return <Loading error={pools.error || board.error || roster.error}/>;
  const actual = roster.value.people.find((person: Data) => person.id === env.actor?.id) ?? env.actor;
  const groups = myGroups(pools.value.pools, actual);
  const owned = new Set(groups.filter((pool) => pool.leader === actual.id).map((pool) => pool.id));
  if (!groups.length) return <><h1>我的组</h1><p class="verdict">你还没分到组，可以找 {assignFinder(permissions.value, roster.value.people)('开发')}。</p><a href="#people" class="link">看各组人手 →</a></>;
  const waiting = waitingTasks(board.value.items, pools.value.pools).filter((row) => owned.has(row.poolId));
  return <><h1>我的组</h1>{busy.value && load.value && <p class="verdict">{groupLinks(myGroupConclusion(groups, busy.value, waiting.length, load.value.days), groups)}</p>}
    {owned.size > 0 && <Block title={`等分配的任务 · ${waiting.length}`}><div class="list">{waiting.map((row) => { const card = waitingCard(row); return <Row key={row.id} title={card.title} sub={card.body}>
      <LevelButton env={env} level={3} action={(active) => active.drawer(<V2AssignDrawer env={active} item={board.value!.items.find((item: Data) => item.id === row.itemId)} focus={row.id}/>)}>分配</LevelButton><a href={card.href} class="link">看需求</a></Row>; })}</div></Block>}
    <V2Capacity env={env} {...peopleQuery(search)} onlyPools={groups.map((pool) => pool.id)}/></>;
}

function ReadinessDrawer({ env }: { env: Env }) {
  const [stamp, setStamp] = useState(env.stamp);
  const [detail, setDetail] = useState<ComponentChildren>(null);
  const current = { ...env, stamp };
  const readiness = useResource('/readiness', current);
  const pools = useResource('/pools', current);
  const roster = useResource('/people', current);
  const table = useResource('/permissions', current);
  const calendar = useResource('/calendar', current);
  const accounts = unified(env.session);
  const intakes = useResource(accounts ? '/intake' : undefined, current);
  if (detail) return <>{detail}</>;
  if (!readiness.value || !pools.value || !roster.value || !calendar.value || !table.value || accounts && !intakes.value) {
    return <><h2>准备清单</h2><Loading error={readiness.error || pools.error || roster.error || calendar.error || table.error || intakes.error}/></>;
  }
  const groups: Data[] = pools.value.pools;
  const people: Data[] = roster.value.people;
  const ready = readinessView(readiness.value, { pools: groups, roster: people, me: env.actor?.id, primary: true,
    builtin: calendar.value.defaults?.from === 'file' ? '日历文件默认' : '内置默认' });
  const nested: Env = { ...current, version: readiness.value.dataVersion ?? env.version, drawer: setDetail,
    refresh: (message, impact) => { env.refresh(message, impact, true); setDetail(null); setStamp((n) => n + 1); } };
  const action = (entry: ReadyAction) => {
    if (entry.open === 'plan' || entry.open === 'test') {
      const year = entry.year ?? readiness.value!.years?.[0]?.year;
      if (year) setDetail(<ConfirmDrawer env={nested} calendar={calendar.value!} year={year} group={entry.open}/>);
      else location.hash = '#settings/calendar';
      return;
    }
    const entries = intakes.value?.intakes?.filter((one: Data) => one.person.id !== env.actor?.id) ?? [];
    const person = entries.length === 1 ? people.find((one) => one.id === entries[0].person.id) : undefined;
    if (person) setDetail(<IntakeDrawer env={nested} row={person} intake={entries[0]} pools={groups} table={table.value as Permissions}/>);
    else location.hash = '#people/roster';
  };
  return <><h2>准备清单</h2>{ready && <ReadinessBlock view={ready} onAction={action}/>}</>;
}

function V2Home({ env, people }: { env: Env; people?: Data[] }) {
  const roles: string[] = env.actor?.roles ?? [];
  const level = env.actor?.level ?? 0;
  const board = useResource('/board?types=需求,专项,穿刺', env);
  const capacity = useResource('/capacity', env);
  const overview = useResource('/overview', env, true);
  const queue = useResource(roles.includes('开发经理') ? '/queue' : undefined, env);
  const mine = useResource(env.actor ? '/me/assignments' : undefined, env);
  const load = useResource(env.actor ? '/capacity/load?days=10' : undefined, env);
  const calendar = useResource('/calendar', env, true);
  const last = load.value?.days?.at(-1);
  const fullTestLast = (capacity.value?.trains ?? []).filter((train: Data) => train.fullTestDays?.some((date: string) => load.value?.days?.includes(date)))
    .flatMap((train: Data) => train.fullTestDays).sort().at(-1);
  const rangeEnd = [last, fullTestLast, board.value && last ? boardRange(board.value.items, last).to : undefined].filter(Boolean).sort().at(-1);
  const personCapacity = useResource(env.actor && rangeEnd ? '/capacity?level=person&from=' + env.today + '&to=' + rangeEnd : undefined, env, true);
  const accounts = unified(env.session);
  const joins = useResource(accounts && env.session?.admin ? '/join' : undefined, env);
  const readiness = useResource(env.actor && level >= 3 ? '/readiness' : undefined, env, true);
  const permissions = useResource(env.actor ? '/permissions' : undefined, env, true);
  const intakes = useResource(accounts && env.actor && level >= 3 ? '/intake' : undefined, env, true);
  if (!people || !board.value || !capacity.value || !overview.value || env.actor && (!mine.value || !load.value || !personCapacity.value)) {
    return <Loading error={board.error || capacity.error || mine.error || load.error || personCapacity.error}/>;
  }
  const items: Data[] = board.value.items;
  const pools: Data[] = capacity.value.pools;
  const cards = homeCards({ actor: env.actor, roles, level, people, items, mine: mine.value?.assignments ?? [], pools, today: env.asOf || env.today || '',
    queue: queue.value, capacity: capacity.value, overview: overview.value, load: load.value, personCapacity: personCapacity.value,
    readiness: readiness.value, permissions: permissions.value, intake: intakes.value ?? { intakes: env.session?.intake ? [env.session.intake] : [] }, joins: joins.value, workdays: calendar.value ? new Workdays(calendar.value.config).days : [] });
  const openIntake = (active: Env, id: string) => {
    const entry = intakes.value?.intakes.find((row: Data) => row.person?.id === id);
    const row = people.find((one) => one.id === id);
    if (!row || !entry) { location.hash = '#people/roster'; return; }
    active.drawer(<IntakeDrawer key={id} env={active} row={row} pools={pools} table={permissions.value as Permissions | undefined} intake={entry}/>);
  };
  const act = (action: CardAction) => {
    const item = items.find((entry) => entry.id === action.item);
    const row = item?.assignments.find((entry: Data) => entry.id === action.row) ?? mine.value?.assignments.find((entry: Data) => entry.id === action.row);
    if (action.kind === 'choose') { env.choose(); return; }
    if (action.kind === 'new') { env.runLevel(1, (active) => active.drawer(<V2CardForm env={active}/>)); return; }
    if (action.kind === 'estimate') { env.drawer(<V2Estimate env={env}/>); return; }
    if (action.kind === 'readiness') { env.drawer(<ReadinessDrawer env={env}/>); return; }
    if (action.kind === 'intake' && action.person) { env.runLevel(3, (active) => openIntake(active, action.person!)); return; }
    if (action.kind === 'join') {
      const request = joins.value?.requests?.find((entry: Data) => entry.id === action.row);
      if (request) env.drawer(<JoinDecision env={env} row={request} levels={permissions.value?.roleLevels ?? {}}/>);
      return;
    }
    if (action.kind === 'edit' && item) { env.runLevel(1, (active) => active.drawer(<V2CardForm env={active} item={item}/>)); return; }
    if ((action.kind === 'assign' || action.kind === 'swap') && item && row) {
      env.runLevel(3, (active) => active.drawer(action.kind === 'swap' ? <SwapDrawer env={active} item={item} row={row} person={action.person}/> : <V2AssignDrawer env={active} item={item} focus={row.id}/>)); return;
    }
    if (row && item && action.kind === 'remaining') { env.runLevel(2, (active) => active.drawer(<RemainingDrawer env={active} row={row} item={item}/>)); return; }
    if (row && item && action.kind && ['start', 'finish', 'actual'].includes(action.kind)) {
      env.runLevel(2, (active) => active.drawer(<V2AssignmentExecution env={active} row={row} item={item} action={action.kind!} label={action.label}/>));
    }
  };
  const actionButton = (action: CardAction, primary = false) => action.href
    ? <a class={primary ? 'button primary' : 'link'} href={action.href}>{action.label}{!primary && ' →'}</a>
    : <button type="button" class={primary ? 'primary' : 'text'} onClick={() => act(action)}>{action.label}</button>;
  const renderCard = (card: Card, actionable: boolean) => <article class="card home-card" key={card.key}>
    <div class="home-card-copy"><h3 data-help={card.title.replaceAll(' ', '').length > 25 ? card.title : undefined}>{homeCardTitle(card.title, items)}</h3>{card.body && <p class="sub">{card.body}</p>}
      {card.rows?.length ? <div class="home-product-rows">{card.rows.map((row) => <a key={row.id} href={itemLinkV2(row.id)} class="home-product-row">
        <b>{row.name}</b><span>{row.status}</span><span>{row.text}</span>{row.expected && <span>{row.expected}</span>}</a>)}</div> : null}
      {card.note && <p class="sub">{card.note}</p>}{card.more ? <a class="link" href={card.href}>还有 {card.more} {card.rows ? '条' : '个'} →</a> : null}
    </div>
    <div class="home-card-actions">{actionable ? <>{card.primary && actionButton(card.primary, true)}{card.secondary && (card.secondary.href ? <a class="button" href={card.secondary.href}>{card.secondary.label}</a> : <button type="button" onClick={() => act(card.secondary!)}>{card.secondary.label}</button>)}</>
      : card.href && <a class="link" href={card.href}>{card.link ?? '看详情'} →</a>}</div>
  </article>;
  return <div class="home v12-home">
    <section class="sec" data-receipt="todo"><h2 class="sec-h">今天要做{cards.today.length ? ' · ' + cards.today.length : ''}</h2>
      {accounts && !env.actor && env.session?.account ? <HomeJoin env={env} people={people}/>
        : !env.actor ? <article class="card home-card"><span>{accounts ? '登录以后，这里显示要你做的事' : '选身份以后，这里显示要你做的事'}</span><button class="primary" onClick={env.choose}>{accounts ? '登录' : '选身份'}</button></article>
        : cards.today.length ? <div class="home-cards">{cards.today.map((card) => renderCard(card, true))}</div> : <p class="home-quiet">{cards.empty}</p>}
      <ReceiptSlot anchor="todo"/>
    </section>
    {!!cards.watch.length && <section class="sec"><h2 class="sec-h">需要关注</h2><div class="home-cards">{cards.watch.map((card) => renderCard(card, false))}</div></section>}
    {!!cards.links.length && <section class="sec"><h2 class="sec-h">常用入口</h2><div class="home-shortcuts">{cards.links.map((action) => actionButton(action))}</div></section>}
  </div>;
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

/** 加入看板框、申请角色框（5.10 节，D-166）。apply 是名单里的人申请角色。 */
function JoinDrawer({ env, session, people, onDone }: { env: Env; session: Data; people: Data[]; onDone: (text: string) => void }) {
  const levels = useResource('/role-levels', { asOf: '', stamp: env.stamp }, true);
  const pools = useResource(session.person ? undefined : '/pools', { asOf: '', stamp: env.stamp }, true);
  const [pool, setPool] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Data>();
  const apply = !!session.person;
  const name: string | undefined = session.person?.name ?? session.account?.name;
  const same = !apply && !!name && people.some((person) => person.name === name);
  // “提交以后”取提交的预览（POST /join?preview=true）：马上生效的、等批的、待纳入通知给谁
  useEffect(() => {
    setPreview(undefined);
    if (!checked.length || same) return;
    let active = true;
    send('/join?preview=true', { roles: checked, ...(!apply && pool ? { pool } : {}), ...(name ? {} : { name: '预览' }), baseVersion: env.version })
      .then((value) => { if (active) setPreview(value); }, () => undefined);
    return () => { active = false; };
  }, [checked.join(','), pool]);
  if (!levels.value) return <Loading error={levels.error}/>;
  const threshold: number = session.approveFromLevel;
  const rows = joinRoleRows(levels.value.roleLevels, threshold, session.person?.roles ?? []);
  const after = joinAfterLines({ roles: checked, levels: levels.value.roleLevels, threshold, apply, same, pool, pools: pools.value?.pools, preview });
  return <><h2>{apply ? '申请角色' : '加入看板'}</h2>
    <p class="muted">{joinIntro(threshold)}</p>
    {same && <p class="alert warn">{sameNameLine(name!)}</p>}
    <form class="join-form" onSubmit={async (event) => {
      event.preventDefault();
      const data = record(event.currentTarget);
      setBusy(true);
      setError('');
      try {
        const result = await send('/join', { roles: checked, reason: str(data, 'note') || undefined,
          ...(name ? {} : { name: str(data, 'name') }), ...(!apply && pool ? { pool } : {}), baseVersion: env.version });
        onDone(joinReceipt(result, levels.value!.roleLevels, apply));
      } catch (failure) { setError(errorString(failure)); }
      finally { setBusy(false); }
    }}>
      <div class="pair">
        <label>工号<input value={session.account?.empNo} readOnly class="ro"/><small>{joinHints.account}</small></label>
        <label>姓名{name ? <><input value={name} readOnly class="ro"/><small>{joinHints.account}</small></> : <input name="name" required/>}</label>
      </div>
      <fieldset class="choice-field"><legend>角色（可以多选）</legend><div class="join-roles">{rows.map((row) =>
        <label key={row.role} class={row.owned ? 'faint' : undefined}><input type="checkbox" checked={row.owned || checked.includes(row.role)} disabled={row.owned}
          onChange={(event) => { const on = event.currentTarget.checked; setChecked((list) => on ? [...list, row.role] : list.filter((role) => role !== row.role)); }}/>
          <span>{row.role}</span><span class="faint">{row.level} 级</span>
          {row.owned ? <span class="faint">已有</span> : row.approval && <span class="tg warn">要管理员批</span>}</label>)}</div></fieldset>
      {!apply && <JoinPoolPick pools={pools.value?.pools} value={pool} onChange={setPool}/>}
      <label>附言（给管理员看）<input name="note" placeholder={joinHints.notePlaceholder}/><small>{joinHints.note}</small></label>
      {after.length > 0 && <div class="pv join-preview"><div class="pv-h">提交以后</div><ul>{after.map((line) => <li key={line}>{line}</li>)}</ul></div>}
      {error && <p class="alert error" role="alert">{error}</p>}
      <div class="toolbar drawer-footer"><button type="button" class="text" onClick={() => env.drawer(null)}>取消</button><button class="primary" disabled={!checked.length || busy}>提交</button></div>
    </form></>;
}

async function withdrawJoin(env: Env, request: Data) {
  try {
    await send(`/join/${encodeURIComponent(request.id)}/withdraw`, { baseVersion: env.version });
    env.refresh({ text: withdrawReceipt(request.pending) });
  } catch (failure) { alert(errorString(failure)); }
}

/** 首页最上面的“加入看板”一块（5.11 节）：登录了、不在名单里的人。 */
function HomeJoin({ env, people }: { env: Env; people: Data[] }) {
  const session = env.session!;
  const block = homeJoin(session, people.some((person) => person.name === session.account?.name));
  return <Block key="join" title="加入看板"><div class="list"><Row title={block.text}
    sub={<>{block.lines.map((line) => <div key={line}>{line}</div>)}{block.amber && <div class="warn">{block.amber}</div>}</>}>
    {block.join ? <button type="button" class="primary" onClick={env.choose}>加入看板</button>
      : <button type="button" onClick={() => void withdrawJoin(env, session.request)}>撤回</button>}</Row></div></Block>;
}

/** 设置 · 角色和等级的“待批的申请”（5.22 节）。 */
function JoinRequests({ env, levels, threshold, focus }: { env: Env; levels: Record<string, number>; threshold: number; focus: boolean }) {
  const pending = useResource('/join', env);
  const [showDone, setShowDone] = useState(false);
  const done = useResource(showDone ? '/join?status=done' : undefined, env);
  // 首页“去批”带 focus=join：列表到了再滚到这一块
  const anchor = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  useEffect(() => { if (focus && pending.value && !scrolled.current) { scrolled.current = true; anchor.current?.scrollIntoView({ block: 'start' }); } }, [focus, !!pending.value]);
  if (!pending.value) return <Loading error={pending.error}/>;
  const rows: Data[] = pending.value.requests;
  const open = (row: Data) => env.drawer(<JoinDecision key={row.id} env={env} row={row} levels={levels}/>);
  return <div ref={anchor}><Block title={rows.length ? `等批的申请 · ${rows.length}` : '等批的申请'} note={<button type="button" class="link" onClick={() => setShowDone((value) => !value)}>看已处理的 {showDone ? '▴' : '▾'}</button>}>
    {rows.length ? <div class="list">{rows.map((row) => {
      const view = pendingRow(row, levels);
      return <div key={row.id} class="row clickable" onClick={() => open(row)}>
        <div><div class="title">{view.title}{view.sameName && <span class="tg warn">重名</span>}</div>
          <div class="sub">{view.sub}</div>{view.granted && <div class="sub">{view.granted}</div>}{view.note && <div class="sub">{view.note}</div>}</div>
        <button type="button" class="sm" aria-label={`审批 ${row.name}`} onClick={(event) => { event.stopPropagation(); open(row); }}>审批</button></div>;
    })}</div> : <p class="sec-note">没有等批的申请。名单外的人加入、或有人申请 {threshold} 级以上的角色时，会列在这里。</p>}
    {showDone && (done.value ? done.value.requests.length ? <div class="list">{done.value.requests.map((row: Data) => {
      const view = doneRow(row);
      return <Row key={row.id} title={view.title} sub={<>{view.sub}{view.note && <div>{view.note}</div>}</>}/>;
    })}</div> : <p class="sec-note">最近 30 天没有处理过的申请。</p> : <Loading error={done.error}/>)}
  </Block></div>;
}

/** 点“待批的申请”一行打开的抽屉：批、驳回；重名的三选一（5.22 节）。 */
function JoinDecision({ env, row, levels }: { env: Env; row: Data; levels: Record<string, number> }) {
  const choice = row.sameAs ? sameChoice(row.sameAs, !!row.nameTyped) : undefined;
  const [mode, setMode] = useState<'approve' | 'same' | 'rename' | 'reject'>(choice ? (choice.disabled ? 'rename' : 'same') : 'approve');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const view = pendingRow(row, levels);
  async function decide(form: FormData) {
    const action = mode === 'reject' ? 'reject' : 'approve';
    const resolution = mode === 'same' ? { personId: row.sameAs.id } : mode === 'rename' ? { name: str(form, 'displayName') } : undefined;
    setBusy(true);
    setError('');
    try {
      const result = await send(`/join/${encodeURIComponent(row.id)}/${action}`, { baseVersion: env.version, reason: str(form, 'reason') || undefined,
        ...(resolution ? { resolution } : {}) });
      env.refresh({ text: decisionReceipt(row, action, result, resolution, row.sameAs?.name) });
    } catch (failure) { setError(errorString(failure)); }
    finally { setBusy(false); }
  }
  return <><h2>{view.title}</h2><p>{view.sub}</p>{view.granted && <p class="sub">{view.granted}</p>}{view.note && <p class="sub">附言：{view.note}</p>}
    <JoinAfter env={env} row={row} preview={!choice}/>
    <form onSubmit={(event) => { event.preventDefault(); void decide(record(event.currentTarget)); }}>
      {choice ? <><p class="warn">{choice.head}</p>{choice.typed && <p class="warn">{choice.typed}</p>}<fieldset class="choice-field"><div class="choice">
        <label class={choice.disabled ? 'faint' : undefined}><input type="radio" name="mode" checked={mode === 'same'} disabled={choice.disabled} onChange={() => setMode('same')}/>
          <span>{choice.label}</span>{choice.hint && <small>{choice.hint}</small>}</label>
        <label><input type="radio" name="mode" checked={mode === 'rename'} onChange={() => setMode('rename')}/><span>用另一个显示名加入</span></label>
        <label><input type="radio" name="mode" checked={mode === 'reject'} onChange={() => setMode('reject')}/><span>驳回</span></label></div></fieldset>
        {mode === 'rename' && <label>显示名<input name="displayName" required/><small>不能和名单里的人重名。</small></label>}
        {mode === 'reject' && <label>原因<input name="reason" required/></label>}
        <div class="toolbar"><button class="primary" disabled={busy}>确定</button></div></>
        : mode === 'reject' ? <><label>原因<input name="reason" required/></label>
          <div class="toolbar"><button class="primary" disabled={busy}>驳回</button><button type="button" onClick={() => setMode('approve')}>取消</button></div></>
          : <div class="toolbar"><button class="primary" disabled={busy}>批</button><button type="button" onClick={() => setMode('reject')}>驳回</button></div>}
    </form>{error && <p class="alert error" role="alert">{error}</p>}</>;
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
  const fresh = picked ?? identity.value?.person;
  useEffect(() => { if (picked && identity.value?.person?.id === picked.id) setPicked(undefined); }, [picked, identity.value]);
  // 权限变了（5.27 节，A-21）：这一页照画它时的等级画，不自动刷新；GET /session 的等级或角色变了，页顶提示刷新
  const drawn = useRef<Data>();
  const lastPush = useRef<{ by?: string; at?: string }>({});
  if (fresh?.id !== drawn.current?.id) drawn.current = fresh;
  const actor = drawn.current;
  const stale = levelChange(drawn.current, fresh, { name: (people.value?.people ?? []).find((person: Data) => person.id === lastPush.current.by)?.name, at: lastPush.current.at });
  // 回执放在做这件事的那一块下面（5.23 节）：记最近一次点的元素和打开抽屉的那一块
  const lastClick = useRef<Element | null>(null);
  const opener = useRef<string>();
  useEffect(() => {
    const keep = (event: Event) => { lastClick.current = event.target instanceof Element ? event.target : null; };
    document.addEventListener('click', keep, true);
    return () => document.removeEventListener('click', keep, true);
  }, []);
  const showDrawer = (value: ComponentChildren) => {
    if (value) { setFeedback((previous) => receiptAfter(previous, { type: 'drawer' })); opener.current = receiptSpot(lastClick.current, opener.current); }
    setDrawer(value);
  };
  // 那一块重取数据时会短暂不在；隔一会儿看一眼，块真没了（如做完待办那一块不出了）才放回页面顶部
  const [orphan, setOrphan] = useState(false);
  const closeReceipt = () => setFeedback((previous) => receiptAfter(previous, { type: 'close' }));
  useEffect(() => {
    setOrphan(false);
    const anchor = feedback?.receipt.anchor;
    if (!anchor) return;
    const timer = setInterval(() => setOrphan(!document.querySelector(`[data-receipt="${CSS.escape(anchor)}"]`)), 1000);
    return () => clearInterval(timer);
  }, [feedback]);
  const accounts = unified(identity.value);
  // 统一账号模式下不在名单里的人也有通知（驳回的 join-result，收件人键“账号:{工号}”）
  const inbox = !!actor || accounts && !!identity.value?.account;
  const notifications = useResource(inbox ? `/notifications${actor ? `?viewer=${encodeURIComponent(actor.id)}` : ''}` : undefined, { asOf: '', stamp });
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
      const advanced = previous != null && dataVersion > previous;
      if (dayChanged || advanced) {
        if (advanced) lastPush.current = { by, at: beijingClock(new Date()) };
        setStamp((value) => value + 1);
        // 加入申请的写入只推版本号，没有写入人：照常刷新，提示“数据已更新”（D-166）
        if (!written.has(dataVersion) && ((by === undefined && advanced) || currentActor.current !== by)) setNotice({ text: text ? `数据已更新（${text}）` : '数据已更新' });
      }
    };
    return () => events.close();
  }, []);
  const refresh = (message?: string | Receipt, impact?: Data, keepDrawer = false) => {
    setStamp((value) => value + 1);
    if (currentPage() !== page) return;
    if (!keepDrawer) setDrawer(null);
    // 做下一件写操作：旧回执收起，换成这一次的（5.23 节）
    if (!message) { setFeedback((previous) => receiptAfter(previous, { type: 'write' })); return; }
    let receipt: Receipt = typeof message === 'string' ? { text: message + '。', href: location.hash || '#home', destination: '查看结果' } : message;
    if (!receipt.notices) receipt = { ...receipt, notices: lastNotices };
    lastNotices = undefined;
    const affected = hasImpact(impact);
    const normalize = (hash: string) => hash.replace(/^#/, '').split('?')[0].replace(/^people\/availability$/, 'people');
    if (receipt.href && normalize(receipt.href) === normalize(location.hash || '#home')) receipt = { ...receipt, href: undefined };
    receipt = { ...receipt, anchor: receiptSpot(lastClick.current, opener.current) };
    setNotice(affected ? { text: '本次写入的影响', impact } : undefined);
    setFeedback((previous) => receiptAfter(previous, { type: 'write', receipt: { receipt, impact: affected, id: (previous?.id ?? 0) + 1 } }));
    setFlash(receipt);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(undefined), 1600);
  };
  type Intent = { roles?: readonly string[]; level?: number; action: (env: Env) => void };
  // 加入看板框、申请角色框；还没加入时点写操作按钮，加入以后回到原来的操作（5.10 节，D-166）
  function openJoin(intent?: Intent) {
    setIdentityMenu(false);
    setNoticeMenu(false);
    showDrawer(<JoinDrawer env={env} session={identity.value!} people={availablePeople} onDone={async (text) => {
      refresh({ text });
      if (!intent) return;
      try {
        const fresh = await request('/session');
        const selected = { ...env, actor: fresh.person ?? undefined, session: fresh };
        if (fresh.person && (intent.level !== undefined ? canLevel(selected, intent.level) : canWrite(selected, intent.roles ?? []))) intent.action(selected);
      } catch { /* 加入已经成功，回不到原来的操作不影响结果 */ }
    }}/>);
  }
  function choose(intent?: Intent) {
    const step = signInStep(identity.value);
    if (step !== 'pick') {
      if (step === 'join') openJoin(intent);
      else location.assign(identity.value!.loginMode.url);
      return;
    }
    setIdentityMenu(false);
    setNoticeMenu(false);
    showDrawer(<Identity env={env} people={people.value?.people} onSelected={(person) => {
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
  const chosenTrain = useRef<string>();
  const env: Env = {
    asOf, today: asOf || current.value?.asOf.today, stamp, flash, drawer: showDrawer, refresh, choose: () => choose(), rewind: (date) => setAsOf(date),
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
    actor, version: version.value?.dataVersion ?? 0, session: identity.value,
  };
  liveEnv.current = env;
  const [route, search = ''] = page.split('?');
  const [legacyRoute, id] = route.split('/');
  const resource = routeAliases[legacyRoute] ?? legacyRoute;
  const peopleTab = id ?? (legacyRoute === 'pool' ? 'roster' : 'availability');
  const settingsTab = id ?? (legacyRoute === 'calendar' ? 'calendar' : 'transfer');
  const title = navigation.find(([key]) => key === resource)?.[1] ?? '首页';
  // 班次、人力两页选同一班：导航的两个入口带上现在选的班（D-159）。
  const routeTrain = resource === 'overview' ? id && decodeURIComponent(id) : resource === 'people' ? new URLSearchParams(search).get('train') : undefined;
  if (routeTrain) chosenTrain.current = routeTrain;
  const navHref = (key: string) => !chosenTrain.current || !pooled ? `#${key}` : key === 'overview' ? `#overview/${encodeURIComponent(chosenTrain.current)}`
    : key === 'people' ? `#people?train=${encodeURIComponent(chosenTrain.current)}` : `#${key}`;
  const info = version.value?.asOf;
  const today = current.value?.asOf.today;
  const pooled = poolMode(current.value?.schemaVersion);
  const menu = pooled ? navigationFor(actor?.roles ?? []) : { direct: nav, more: [] };
  const navLink = ([key, label]: readonly [string, string]) => <a key={key} href={navHref(key)} aria-current={key === resource ? 'page' : undefined}>{label}</a>;
  const last = [info?.lastWriteAt, info?.lastImportAt].filter(Boolean).sort().at(-1);
  let content: ComponentChildren;
  switch (resource) {
    case 'my-tasks': content = <V2Mine env={env}/>; break;
    case 'my-group': content = <V2MyGroup env={env} search={search}/>; break;
    case 'people': content = <><div class="busy-page-heading"><div><h1>{pooled ? '各组人手' : '人力'}</h1></div><PageTabs current={peopleTab} tabs={[[ 'availability', '忙闲', '#people/availability'], ['roster', '名单和请假', '#people/roster']]}/></div>
      {pooled ? peopleTab === 'roster' ? <V2Roster key={search} env={env} initialPool={new URLSearchParams(search).get('pool')}/>
        : <V2Capacity env={env} {...peopleQuery(search)}/>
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
      ['calendar', '日历参数', '#settings/calendar'], ['pools', '各组设置', '#settings/pools'], ['levels', '角色和等级', '#settings/levels'], ['changes', '改动记录', '#settings/changes']]}/>
      {settingsTab === 'calendar' ? <CalendarPage env={env} search={search}/> : settingsTab === 'changes' ? <AuditPage key={search} env={env} search={search}/> : settingsTab === 'levels' ? <RoleLevelsPage env={env} focus={new URLSearchParams(search).get('focus') ?? undefined}/>
        : settingsTab === 'pools' ? <V2PoolSettings env={env}/> : <Imports env={env} hasPeople={availablePeople.length > 0} v2={pooled}/>}</>; break;
    case 'overview': content = pooled ? <V2Trains env={env} id={id && decodeURIComponent(id)}/>
      : id ? <TrainDetails key={id} env={env} id={decodeURIComponent(id)} overlay={new URLSearchParams(search).get('overlay') === 'true'}/> : <Overview env={env}/>; break;
    default: content = pooled ? <V2Home env={env} people={people.value?.people}/> : <Home env={env} people={people.value?.people} error={people.error}/>; break;
  }
  // 版本没回来之前不知道是第一版还是第二版，先不画页面，免得第一版的组件吃到第二版的数据。
  if (!current.value) content = <Loading error={current.error}/>;
  return <><header class="top">
    <div class="brand">产能看板 {current.value?.instance === '体验' && <span class="tag">体验实例</span>}</div>
    <div class="top-right">
      <span tabIndex={0} data-help={`最后一次写入 ${time(info?.lastWriteAt)}\n最近一次导入 ${time(info?.lastImportAt)}`}>数据截至 {last ? `${date(last.slice(0, 10))} ${last.slice(11, 16)}` : info ? '还没有数据' : '—'}</span>
      <label class="top-date">{asOf ? "查看" : "今天"} {sealDate(asOf || today)}<input aria-label="查看日期" type="date" value={asOf || today} max={today}
        onChange={(event) => setAsOf(event.currentTarget.value === today ? '' : event.currentTarget.value)}/></label>
      <button type="button" class="bell text" aria-label="通知" aria-expanded={noticeMenu}
        onClick={() => { setIdentityMenu(false); setNoticeMenu((open) => !open); }}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M9 20a3 3 0 0 0 6 0"/>
        </svg>{!!notifications.value?.unread && <b>{notifications.value.unread}</b>}
      </button>
      {noticeMenu && <div class="pop">{inbox ? <Notices env={env} onRead={(close) => { if (close) setNoticeMenu(false); setStamp((v) => v + 1); }}/>
        : accounts ? <div class="ph">登录后查看通知。<button class="link" onClick={() => choose()}>登录</button></div>
          : <div class="ph">选身份后查看通知。<button class="link" onClick={() => choose()}>选身份</button></div>}</div>}
      <div class="account"><button type="button" class={env.actor || accounts && identity.value?.account ? 'who text' : 'who anonymous'}
        aria-expanded={env.actor || accounts && identity.value?.account ? identityMenu : undefined} onClick={() => {
          setNoticeMenu(false);
          if (env.actor || accounts && identity.value?.account) setIdentityMenu((open) => !open); else choose();
        }}>{accounts ? topLabel(identity.value!) : env.actor ? env.actor.level != null ? `${env.actor.name} · ${env.actor.level} 级` : env.actor.name : '未选身份'}</button>
        {identityMenu && (env.actor || accounts) && <div class="account-menu">{env.actor ? <p>{identityLine(env.actor)}</p>
          : <p>工号 {identity.value?.account?.empNo}</p>}
          {pooled && env.actor && <button type="button" onClick={() => { setIdentityMenu(false); location.hash = '#my-tasks'; }}>我的任务</button>}
          {accounts && (() => {
            // 统一账号模式：申请角色（5 级没有）；有待批的换成待批一行和撤回；还没加入的是加入看板（5.10 节）
            const items = menuItems(identity.value!);
            return <>{items.pending && <p class="sub">{items.pending}</p>}
              {items.withdraw && <button type="button" onClick={() => { setIdentityMenu(false); void withdrawJoin(env, identity.value!.request); }}>撤回</button>}
              {items.apply && <button type="button" onClick={() => openJoin()}>申请角色</button>}
              {items.join && <button type="button" onClick={() => openJoin()}>加入看板</button>}</>;
          })()}
          {current.value?.instance === '体验' && identity.value?.loginMode?.kind === 'pick-person' &&
            <button type="button" onClick={() => choose()}>换身份</button>}
        </div>}
      </div>

    </div>
  </header><div class="shell">
    <nav class="nav" aria-label="功能导航">{menu.direct.map(navLink)}{menu.more.length > 0 && <details key={resource} open={menu.more.some(([key]) => key === resource)} class="nav-more"><summary>更多 ▾</summary><div>{menu.more.map(navLink)}</div></details>}</nav>
    <main class={`main${resource === 'items' && !id ? ' wide' : ''}`}>{stale && <div class="stale" role="alert"><div><div class="t">{stale.title}</div><div class="sub">{stale.sub}</div></div>
      <button type="button" class="primary" onClick={() => location.reload()}>刷新页面</button></div>}
      {resource === 'settings' && <h1>{title}</h1>}

      {asOf && <p class="alert readonly-banner">正在看 {date(asOf)}的状态，只读 · <button class="link" onClick={() => setAsOf('')}>回到今天</button></p>}
      {notice && <div class={notice.text.startsWith('你选的身份') ? 'alert error' : 'alert good'} role="status"><div class="toolbar">{notice.text}<button class="link" onClick={() => setNotice(undefined)}>收起</button></div>
        {notice.impact && <Impact env={env} value={notice.impact}/>}</div>}
      {/* 回执在那一块下面（ReceiptSlot）；没有那一块的放这里 */}
      {feedback && (!feedback.receipt.anchor || orphan) && <ReceiptBar key={feedback.id} receipt={feedback.receipt} hasImpact={feedback.impact} onClose={closeReceipt}/>}
      <ReceiptContext.Provider value={feedback && { ...feedback, close: closeReceipt }}>{content}</ReceiptContext.Provider>
    </main>
  </div>
  <DrawerLayer value={drawer} close={() => setDrawer(null)}/>
  <HoverTip/>
  </>;
}

render(<App/>, document.getElementById('app')!);
