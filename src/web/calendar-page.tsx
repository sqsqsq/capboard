// 设置 · 日历参数（5.28 节，D-173、D-174、D-180）：日历来源、两张确认卡、班次表、调整班次抽屉、确认抽屉。句子都在 calendar-view.ts。

import { useEffect, useRef, useState } from 'preact/hooks';
import { calendarConclusion } from './page-conclusions.ts';
import { ReceiptSlot } from './feedback.tsx';
import { HistoryList, historyCount, historyPath } from './history.tsx';
import {
  adjustHint, adjustLead, adjustReceipt, cellValue, confirmAfterLines, confirmCard, confirmConflictText, confirmDrawerText, confirmReceipt, confirmWaiting, day, daysText, defaultYearLine,
  deriveLine, endingBlock, explainLine, fieldLabel, fullDay, groupHead, groupSummary, lookbackLine, noticeBlock, offTrainLine, prepareLine,
  adjustCapacity, previewConfirm, previewDates, previewItems, saveConflictText, shareCell, sourceLines, sourceSet, sourceText, threshold, trainValues,
  trainYear, weekDay, whoCan, workDay, type Group,
} from './calendar-view.ts';
import { heads, type Permissions } from './roster-view.ts';
import { unified } from './accounts.ts';
import { CalendarShares, errorString, Loading, request, send, useResource, type Env } from './index.tsx';

type Data = Record<string, any>;

const Src = ({ text, set }: { text: string; set?: boolean }) => <span class={set ? 'src set' : 'src'}>{text}</span>;
const Cell = ({ value, source, set }: { value: string; source: string; set?: boolean }) => <td><div class="v">{value}</div><Src text={source} set={set}/></td>;

function cellOf(calendar: Data, train: Data, field: string) {
  const value = trainValues(train)[field];
  const source = train.source?.[field];
  return { value: cellValue(field, value, field === 'releaseDate'), source: sourceText(field, source, calendar, train.train, value), set: sourceSet(source) };
}

/** 设置 · 日历参数。search 认 train（打开这一班的调整抽屉）、tab=history。 */
export function CalendarPage({ env, search }: { env: Env; search: string }) {
  const data = useResource('/calendar', env);
  const permissions = useResource('/permissions', env, true);
  const pools = useResource('/pools', env, true);
  const query = new URLSearchParams(search);
  const [year, setYear] = useState<number>();
  const [howto, setHowto] = useState(false);
  const opened = useRef('');
  const calendar = data.value;
  // 没身份、没登录的给 undefined：按钮照样显示，点了先选身份或跳登录（D-85）
  const level: number | undefined = env.actor?.level;
  const today = env.today ?? '';
  const lookback = !!env.asOf;
  const openAdjust = (train: Data, tab: 'adjust' | 'history' = 'adjust') => {
    if (tab === 'history' || lookback) { env.drawer(<AdjustDrawer env={env} calendar={calendar!} train={train} permissions={permissions.value} pools={pools.value} tab="history"/>); return; }
    env.runLevel(Math.min(threshold(permissions.value, 'plan'), threshold(permissions.value, 'test')), (active) =>
      active.drawer(<AdjustDrawer env={active} calendar={calendar!} train={train} permissions={permissions.value} pools={pools.value} tab="adjust"/>));
  };
  // 从改动记录、通知点进来的（#settings/calendar?train=27.04&tab=history）：打开这一班
  useEffect(() => {
    const id = query.get('train');
    const train = id && calendar?.trains.find((row: Data) => row.train === id);
    if (!train || opened.current === search || !permissions.value || !pools.value) return;
    opened.current = search;
    openAdjust(train, query.get('tab') === 'history' ? 'history' : 'adjust');
  }, [!!calendar, !!permissions.value, !!pools.value, search]);
  if (!calendar) return <Loading error={data.error}/>;
  const years = [...new Set<number>(calendar.trains.map((train: Data) => trainYear(train.train)).filter(Boolean))];
  const past = (train: Data) => !!train.seal && train.seal < today;
  const current = calendar.trains.find((train: Data) => train.depart && !past(train))?.train;
  const shown = year ?? trainYear(current ?? '') ?? years[0];
  const trains = calendar.trains.filter((train: Data) => trainYear(train.train) === shown);
  const lines = sourceLines(calendar, today);
  const ending = lookback ? undefined : endingBlock(calendar);
  const need = permissions.value && level !== undefined ? heads.calendar(permissions.value as Permissions, level, unified(env.session)) : '';
  const canAdjust = !lookback && (level === undefined || level >= Math.min(threshold(permissions.value, 'plan'), threshold(permissions.value, 'test')));
  const status = (y: number) => (['plan', 'test'] as Group[]).every((group) => calendar.confirmations?.find((row: Data) => row.year === y && row.group === group)?.status === '已确认');
  const to = calendar.calendarSource?.range?.to;
  const lastTrain = calendar.trains.at(-1)?.train;
  return <div class="cal-page">
    {lookback && <div class="lookback"><div><b>{lookbackLine(env.asOf).split('。')[0]}。</b>{lookbackLine(env.asOf).split('。').slice(1).join('。')}</div>
      {env.rewind && <button type="button" class="sm" onClick={() => env.rewind!('')}>回到今天</button>}</div>}
    {ending && <Ending calendar={calendar} ending={ending} permissions={permissions.value}/>}
    <p class="verdict">{calendarConclusion(shown, calendar.confirmations ?? [])}</p>
    <div class="card calinfo">
      <div class="kv"><span class="k">日历</span><span>{lines.head}</span><span></span></div>
      <div class="kv"><span class="k">默认值</span><span>{lines.defaults}</span>
        <span class="faint small">默认值在日历文件里，找运维改</span></div>
      <div class="kv"><span class="k">最近一次正式导入</span><span class="num">{lines.imported}</span>
        {lines.importId != null && !lookback ? <a class="link" href="#settings/changes?type=import">看这一批 →</a> : <span></span>}</div>
    </div>
    {/* 调整班次的回执放页顶、日历来源卡下面（原型 v11-calendar.html，R-09），不放在整张班次表下面 */}
    <ReceiptSlot anchor="trains"/>
    <div class="yr"><div class="t num">{shown} 年度{trains.length ? ` · ${trains[0].train}～${trains.at(-1).train}` : ''}</div>
      {years.length > 1 && <div class="seg num" role="group" aria-label="年度">{years.map((y) => <button key={y} type="button" class={y === shown ? 'on' : undefined}
        aria-pressed={y === shown} onClick={() => setYear(y)}>{y} 年度<span class={status(y) ? 'cf yes' : 'cf no'}>{status(y) ? '已确认' : '未确认'}</span></button>)}</div>}</div>
    {need && !lookback && <div class="perm need">{need}</div>}
    {/* 一页一个主按钮（原型）：发布计划那张给了主按钮，测试那张就用次按钮 */}
    <div class="grp2" data-receipt="confirm">{(['plan', 'test'] as Group[]).map((group) => <ConfirmGroup key={group} env={env} calendar={calendar} year={shown} group={group}
      level={level} lookback={lookback} permissions={permissions.value}
      secondary={group === 'test' && !!confirmCard(calendar, shown, 'plan', { level, lookback, permissions: permissions.value }).button?.primary}/>)}</div>
    <ReceiptSlot anchor="confirm"/>
    <div class="card tw" data-receipt="trains"><table class="tbl ct num">
      <thead><tr class="g"><th colSpan={2}></th><th class="gp" colSpan={3}>发布计划 · {threshold(permissions.value, 'plan')} 级</th>
        <th class="gp" colSpan={3}>测试和修问题的人天 · {threshold(permissions.value, 'test')} 级</th><th></th></tr>
        <tr><th>班次</th><th>日子（推出来的）</th><th>发布日</th><th>众测 · 云侧提前</th><th>是否发车</th><th>全量测试天数</th><th>全量测试人天</th><th>开发修问题人天</th><th></th></tr></thead>
      <tbody>{trains.map((train: Data) => {
        const off = !train.depart;
        const gone = past(train);
        const crowd = cellOf(calendar, train, 'crowdDays');
        const ahead = cellOf(calendar, train, 'cloudAheadDays');
        const amount = cellOf(calendar, train, 'fullTestPersonDays');
        return <tr key={train.train} class={gone || off ? 'past' : undefined}>
          <td class="tn">{train.train}{off ? <span class="lbl">不发车</span> : train.train === current ? <span class="lbl me">当前</span> : gone ? <span class="lbl">已过</span> : null}</td>
          <td class="dd"><div class="v">封版 {weekDay(train.seal)}</div><div class="sm2">云侧封版 {workDay(train.cloudSeal)}</div>
            {off ? <div class="sm2">不发车：没有全量测试和众测</div> : <><div class="sm2">全量测试 {daysText(train.fullTestDays ?? [])}</div><div class="sm2">众测 {workDay(train.crowd)}起</div></>}</td>
          <Cell {...cellOf(calendar, train, 'releaseDate')}/>
          <Cell value={`${crowd.value} · ${ahead.value}`} source={crowd.source === ahead.source ? crowd.source : `${crowd.source} · ${ahead.source}`} set={crowd.set || ahead.set}/>
          <Cell {...cellOf(calendar, train, 'depart')}/>
          <Cell {...cellOf(calendar, train, 'fullTestDays')}/>
          <Cell value={amount.value} source={off ? `${amount.source} · 不发车不扣` : amount.source} set={amount.set}/>
          <Cell {...cellOf(calendar, train, 'devFixPersonDays')}/>
          <td class="op">{canAdjust && !gone ? <button type="button" class="sm" onClick={() => openAdjust(train)}>调整班次</button>
            : <button type="button" class="link" onClick={() => openAdjust(train, 'history')}>历史</button>}</td></tr>;
      })}</tbody></table></div>
    <p class="faint cal-note">{deriveLine(calendar.defaults)}</p>
    <CalendarShares env={env} value={calendar}/>
    {!ending && !lookback && to && <section class="sec"><div class="sec-h"><span>准备明年</span></div>
      <div class="list"><div class="row"><div><div class="title">日历到 {fullDay(to)}，最后一班 {lastTrain}</div><div class="sub">{prepareLine}</div></div>
        <button type="button" class="link" aria-expanded={howto} onClick={() => setHowto(!howto)}>怎么分工 →</button></div></div>
      {howto && <Ending calendar={calendar} permissions={permissions.value}/>}</section>}
  </div>;
}

/** 日历快到头（10.8 节）：两种人各做什么。没快到头时由“准备明年”的“怎么分工 →”展开，不带页顶那条和提醒那句。 */
function Ending({ calendar, ending, permissions }: { calendar: Data; ending?: NonNullable<ReturnType<typeof endingBlock>>; permissions?: Data }) {
  const to: string = calendar.calendarSource.range.to;
  const next = Number(to.slice(0, 4)) + 1;
  const plan = threshold(permissions, 'plan');
  const admins = permissions?.levels?.find((row: Data) => row.level === 5)?.holders?.text;
  return <section class="sec ending"><div class="card">
    {ending && <div class="warnbar"><b>{ending.title}</b><span class="faint num">{calendar.trains.at(-1)?.train} 是最后一班 · {next} 年的班次还没有</span></div>}
    <div class="who2">
      <div><div class="t">能维护发布计划的人（{plan} 级）</div><div class="s">{whoCan(permissions, plan)}</div>
        <ol><li>定 {next} 年哪几班不发车、各班大概哪天发布。</li><li>连同 {next} 年的放假通知，交给运维。</li>
          <li>运维换好、重启以后，{next} 年的班次会出现在这页：调整各班，再确认 {next} 年度的发布计划。</li></ol></div>
      <div><div class="t">运维（在服务器上做，看板里没有入口）</div>{admins && <div class="s">管理员找运维：{admins}</div>}
        <ol><li>替换服务器上的日历文件：节假日和调休加上 {next} 年，日历范围到 {next} 年 12 月 31 日，班次年度加上 {next}，写上不发车的班次。</li>
          <li>新文件里 {to.slice(0, 4)} 年的部分照抄现在的，{to.slice(0, 4)} 年的日子和人天就不变。</li><li>重启看板。</li></ol></div>
    </div>
    <div class="kc-foot"><span class="l">{next} 年的班次出来以后，{threshold(permissions, 'test')} 级的人确认 {next} 年度的测试和修问题的人天。</span><span class="r faint">现在看板里加不了新一年的班次。</span></div>
  </div>{ending && <p class="faint num cal-note">{ending.sent}</p>}</section>;
}

function ConfirmGroup({ env, calendar, year, group, level, lookback, permissions, secondary }: {
  env: Env; calendar: Data; year: number; group: Group; level?: number; lookback: boolean; permissions?: Data; secondary?: boolean;
}) {
  const card = confirmCard(calendar, year, group, { level, lookback, permissions });
  const yearLine = group === 'test' ? defaultYearLine(calendar, year) : undefined;
  const open = () => env.runLevel(threshold(permissions, group), (active) =>
    active.drawer(<ConfirmDrawer env={active} calendar={calendar} year={year} group={group}/>));
  return <div class="gc">
    <div class="gt"><b>{card.title}</b><span class="lv">{card.need}</span></div>
    <div class="st num"><span class={card.status === '已确认' ? 'cf yes' : 'cf no'}>{card.status}</span>{card.by && ` ${card.by}`}
      {card.changed && <> · <a class="warn" href="#settings/changes?type=train">{card.changed}</a></>}</div>
    {/* 先写这一组管哪几格，再写来源概况，“没确认时照样按这些数算”放最后（原型 v11-calendar.html，R-25） */}
    <div class="ds">{card.notes[0]}</div>
    <div class="ds faint num">{groupSummary(calendar, year, group)}</div>
    {card.defaultsChanged.map((line) => <div key={line} class="ds faint num">{line}</div>)}
    {card.notes.slice(1).map((note) => <div key={note} class="ds faint num">{note}</div>)}
    {yearLine && <div class="ds num"><span class="warn">{yearLine.split('：')[0]}</span>：{yearLine.split('：').slice(1).join('：')}</div>}
    {card.button ? <div class="ac"><button type="button" class={card.button.primary && !secondary ? 'primary sm' : 'sm'} onClick={open}>{card.button.label}</button></div>
      : card.status === '已确认' && <div class="ac"><a class="link" href="#settings/changes?type=train">看改动记录 →</a></div>}
    {card.perm && <div class="perm">{card.perm}</div>}
  </div>;
}

/** 确认抽屉：逐格列要记下的值和来源；409 时换成新值、标出改过的格子。 */
export function ConfirmDrawer({ env, calendar: initial, year, group }: { env: Env; calendar: Data; year: number; group: Group }) {
  const [calendar, setCalendar] = useState(initial);
  const [error, setError] = useState('');
  const [changed, setChanged] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const pools = useResource(group === 'test' ? '/pools' : undefined, env, true);
  const poolName = (id: string): string => pools.value?.pools.find((pool: Data) => pool.id === id)?.name ?? id;
  const text = confirmDrawerText(calendar, year, group);
  const today = env.today ?? '';
  const trains = calendar.trains.filter((train: Data) => trainYear(train.train) === year);
  const gone = trains.filter((train: Data) => train.seal && train.seal < today).map((train: Data) => train.train);
  const fields = group === 'plan' ? ['releaseDate', 'crowdDays', 'cloudAheadDays', 'depart'] : ['fullTestDays', 'fullTestPersonDays', 'devFixPersonDays'];
  const confirm = async () => {
    setBusy(true); setError('');
    try {
      const result = await send('/calendar/confirm', { year, group, baseVersion: calendar.dataVersion });
      env.drawer(null);
      env.refresh({ text: confirmReceipt(year, group, result.trains ?? trains.map((train: Data) => train.train)), href: '#settings/calendar', destination: '看日历参数' });
    } catch (failure) {
      const details = (failure as Data).details;
      if ((failure as Data).status === 409 && details?.conflicts) {
        setCalendar(await request('/calendar'));
        setChanged(details.conflicts.map((row: Data) => `${row.train}:${row.field}`));
        setError(confirmConflictText(details.conflicts, poolName));
      } else setError(errorString(failure));
    } finally { setBusy(false); }
  };
  return <div class="cal-drawer">
    <h2>{text.title}</h2>
    <p class="lead">{text.lead}</p>
    {error && <div class="err-box num" role="alert">{error}</div>}
    <div class="table-wrap"><table class="tbl sm tc num"><thead><tr><th>班次</th>{fields.map((field) => <th key={field}>{fieldLabel[field]}</th>)}</tr></thead>
      <tbody>{trains.map((train: Data) => {
        const old = gone.includes(train.train);
        if (group === 'test' && !train.depart) return <tr key={train.train} class="off"><td>{train.train}</td><td colSpan={3}>{offTrainLine(calendar, train)}</td></tr>;
        return <tr key={train.train} class={old ? 'past' : undefined}><td>{train.train}{old && <div class="src">已过</div>}</td>
          {fields.map((field) => {
            const cell = cellOf(calendar, train, field);
            // 测试那组的两种人天下面各加一行分摊；409 时变了的分摊也标出来（5.28 节）
            const share = /PersonDays$/.test(field) ? shareCell(calendar, train, field, poolName) : undefined;
            const on = changed.includes(`${train.train}:${field}`) || !!share && changed.includes(`${train.train}:${share.key}`);
            return <td key={field} class={on ? 'on' : undefined}><div class="v">{share?.total != null ? cellValue(field, share.total) : cell.value}</div><Src text={cell.source} set={cell.set}/>
              {share?.lines.map((line) => <div key={line} class={share.set ? 'src set' : 'src'}>{line}</div>)}</td>;
          })}</tr>;
      })}</tbody></table></div>
    <div class="pv"><div class="pv-h">确认以后</div>
      <ul>{confirmAfterLines(group, env.actor?.name ?? '你', today, gone, year,
        trains.find((train: Data) => train.depart && !gone.includes(train.train))?.train, confirmWaiting(calendar, group, today, year)).map((line) => <li key={line}>{line}</li>)}</ul></div>
    <div class="toolbar drawer-footer"><button type="button" onClick={() => env.drawer(null)}>取消</button>
      <button type="button" class="primary" disabled={busy} aria-busy={busy} onClick={() => void confirm()}>{text.button}</button></div>
  </div>;
}

const planFields = ['releaseDate', 'depart', 'crowdDays', 'cloudAheadDays'];
const testFields = ['fullTestDays', 'fullTestPersonDays', 'devFixPersonDays'];
const shareFields = [['fullTestShares', '测试'], ['devFixShares', '开发']] as const;
const inputOf = (field: string, value: unknown) => value == null ? '' : field === 'depart' ? (value === true || value === '是' ? '是' : '否') : String(value);

/** 调整班次：两组格子（够不着的那组只读、写原因）、原因、预览、保存；“历史”页签。 */
function AdjustDrawer({ env, calendar: opened, train: openedTrain, permissions, pools, tab: initialTab }: {
  env: Env; calendar: Data; train: Data; permissions?: Data; pools?: Data; tab: 'adjust' | 'history';
}) {
  const id: string = openedTrain.train;
  const [tab, setTab] = useState(initialTab);
  const [calendar, setCalendar] = useState(opened);
  const train = calendar.trains.find((row: Data) => row.train === id) ?? openedTrain;
  const start = () => Object.fromEntries([...planFields, 'note', ...testFields].map((field) => [field, inputOf(field, trainValues(train)[field])]));
  const [base, setBase] = useState<Record<string, string>>(start);
  const [values, setValues] = useState<Record<string, string>>(start);
  const [shares, setShares] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ key: string; value: Data }>();
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // 抽屉里换过新数据（409）以后历史也跟着重取
  const history = useResource(historyPath(`train:${id}`), { asOf: env.asOf, stamp: env.stamp * 100_000 + (calendar.dataVersion ?? 0) }, true);
  const level: number = env.actor?.level ?? 0;
  const canPlan = !env.asOf && level >= threshold(permissions, 'plan');
  const canTest = !env.asOf && level >= threshold(permissions, 'test');
  const candidates = (category: string): Data[] => {
    const eligible = calendar.shared?.find((row: Data) => row.train === id && row.category === category)?.totals;
    return (pools?.pools ?? []).filter((pool: Data) => eligible && Object.hasOwn(eligible, pool.id));
  };
  const body = (): Data => {
    const changes: Data = {};
    for (const [field, input] of Object.entries(values)) {
      if (input.trim() === base[field].trim()) continue;
      const value = input.trim();
      changes[field] = value === '' ? null : ['releaseDate', 'depart', 'note'].includes(field) ? value : Number(value);
    }
    for (const [key, category] of shareFields) {
      const current = calendar.shares?.[id]?.[key] ?? {};
      const available = candidates(category);
      if (!available.length || !available.some((pool) => `${key}-${pool.id}` in shares)) continue;
      const next: Record<string, number> = {};
      for (const pool of available) {
        const input = shares[`${key}-${pool.id}`] ?? (current[pool.id] == null ? '' : String(current[pool.id] / 100));
        if (input.trim() !== '') next[pool.id] = Number(input);
      }
      const previous = Object.fromEntries(available.flatMap((pool) => current[pool.id] == null ? [] : [[pool.id, current[pool.id] / 100]]));
      if (JSON.stringify(next) !== JSON.stringify(previous)) changes[key] = next;
    }
    return changes;
  };
  const changes = body();
  // 原因不进 key：先预览、后填原因，预览和“保存”照样在（N-01，5.23 节看预览不要求原因）
  const key = JSON.stringify(changes);
  const fresh = preview?.key === key ? preview.value : undefined;
  const onConflict = async (failure: Data) => {
    const conflicts: Data[] = failure.details?.conflicts ?? [];
    const latest = await request('/calendar');
    const row = latest.trains.find((one: Data) => one.train === id);
    const next = Object.fromEntries([...planFields, 'note', ...testFields].map((field) => [field, inputOf(field, trainValues(row)[field])]));
    const taken = new Set(conflicts.map((one) => one.field));
    const mine = Object.keys(changes).filter((field) => field in values).map((field) => ({ field, value: values[field] === '' ? '用默认值' : cellValue(field, changes[field]) }));
    setError(saveConflictText(conflicts, id, mine, trainValues(train)));
    setConflict(Object.fromEntries(conflicts.filter((one) => one.field).map((one) => [one.field,
      `${one.byName} ${day(one.at)} ${one.at.slice(11, 16)} 改${changes[one.field] !== undefined ? ` · 你填的是 ${values[one.field] === '' ? '空（用默认值）' : cellValue(one.field, changes[one.field])}` : ''}`])));
    setCalendar(latest);
    setBase(next);
    // 别人没动的格子留着你改的值；别人改过的换成新值
    setValues(Object.fromEntries(Object.entries(next).map(([field, value]) => [field, field in changes && !taken.has(field) ? values[field] : value])));
    setPreview(undefined);
  };
  const run = async (save: boolean) => {
    if (!Object.keys(changes).length) { setError('没有改动'); return; }
    // 看预览不要求先填原因，保存时照旧必填（5.23 节，2026-12-17 架构师定）
    if (save && !reason.trim()) { setError('原因必填，请补充原因'); return; }
    setBusy(true); setError('');
    const payload = { ...changes, reason: reason.trim(), baseVersion: calendar.dataVersion };
    try {
      const value = await send(`/calendar/trains/${encodeURIComponent(id)}${save ? '' : '?preview=true'}`, payload, 'PUT');
      if (!save) { setPreview({ key, value }); return; }
      const receipt = adjustReceipt(id, payload, value, calendar.defaults);
      env.drawer(null);
      env.refresh({ text: receipt.line, actual: receipt.actual, href: '#settings/changes?type=train', destination: '看改动记录',
        links: [{ href: `#overview/${encodeURIComponent(id)}`, label: `看 ${id}` }] });
    } catch (failure) {
      if ((failure as Data).status === 409) await onConflict(failure as Data);
      else setError(errorString(failure));
    } finally { setBusy(false); }
  };
  const field = (name: string, editable: boolean) => {
    const source = train.source?.[name];
    const now = trainValues(train)[name];
    const changedHere = (values[name] ?? '') !== (base[name] ?? '');
    const category = name === 'fullTestPersonDays' ? '测试' : name === 'devFixPersonDays' ? '开发' : '';
    // 备注没有默认值，没人写过的不写来源（R-25）
    const was = name === 'note' && !sourceSet(source) ? '' : `（${sourceText(name, source, calendar, id, now)}）`;
    const hint = conflict[name] ? <span class="warn">{conflict[name]}</span>
      : changedHere ? (values[name] === '' ? <><span class="warn">清空了</span> · 原来 {cellValue(name, now)}{was}</>
        : <>原来 {cellValue(name, now)}{was}</>)
        : adjustHint(name, calendar, train, { shared: calendar.shared?.find((row: Data) => row.train === id && row.category === category),
          poolName: (pool) => (pools?.pools ?? []).find((entry: Data) => entry.id === pool)?.name ?? pool });
    const cls = [!editable && 'ro', (changedHere || conflict[name]) && 'on'].filter(Boolean).join(' ') || undefined;
    const set = (value: string) => setValues({ ...values, [name]: value });
    const control = name === 'depart'
      ? <select id={`cal-${name}`} class={cls} disabled={!editable} value={values[name]} onChange={(event) => set(event.currentTarget.value)}><option value="是">发车</option><option value="否">不发车</option></select>
      : <input id={`cal-${name}`} class={cls} readOnly={!editable} type={name === 'releaseDate' ? 'date' : name === 'note' ? 'text' : 'number'}
        min={name === 'releaseDate' || name === 'note' ? undefined : name.endsWith('PersonDays') ? 0 : 1} step={name.endsWith('PersonDays') ? '0.01' : undefined}
        placeholder={name === 'devFixPersonDays' ? '没指定' : name === 'releaseDate' && values[name] === '' ? '用默认值' : undefined}
        value={values[name]} onInput={(event) => set(event.currentTarget.value)}/>;
    return <div class="field" key={name}><label for={`cal-${name}`}>{fieldLabel[name]}</label>{control}<div class="hint num">{hint}</div></div>;
  };
  const head = (group: Group) => {
    const g = groupHead(calendar, id, group, permissions);
    return <div class="grp-h"><span>{g.title}<span class={g.confirmed ? 'cf yes' : 'cf no'}>{g.confirmed ? '已确认' : '未确认'}</span></span><span class="lv">{g.right}</span></div>;
  };
  const count = historyCount(history.value);
  return <div class="cal-drawer">
    <h2>调整班次 · {id}</h2>
    <div class="seg tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === 'adjust'} class={tab === 'adjust' ? 'on' : undefined} disabled={!!env.asOf} onClick={() => setTab('adjust')}>调整</button>
      <button type="button" role="tab" aria-selected={tab === 'history'} class={tab === 'history' ? 'on' : undefined} onClick={() => setTab('history')}>历史{history.value ? ` · ${count}` : ''}</button></div>
    {tab === 'history' ? <>
      <p class="lead num">{id} 这一班的参数和确认，新的在上。确认记在年度上，这里列出确认时记下的 {id} 那几格。</p>
      {history.value ? <HistoryList env={env} value={history.value} target={`train:${id}`}/> : <Loading error={history.error}/>}
      <div class="toolbar drawer-footer"><a class="link" href="#settings/changes?type=train" onClick={() => env.drawer(null)}>在改动记录里看 →</a>
        <button type="button" onClick={() => env.drawer(null)}>关闭</button></div>
    </> : <>
      <p class="lead num">{adjustLead(train)}</p>
      {error && <div class="err-box num" role="alert">{error}</div>}
      {head('plan')}
      {!canPlan && permissions && <div class="ro-why">{heads.releasePlan(permissions as Permissions, level, unified(env.session))}</div>}
      <div class="two">{planFields.map((name) => field(name, canPlan))}</div>
      {field('note', canPlan)}
      {head('test')}
      {!canTest && permissions && <div class="ro-why">{heads.testDays(permissions as Permissions, level, unified(env.session))}</div>}
      <div class="two">{testFields.map((name) => field(name, canTest))}</div>
      {canTest && shareFields.some(([, category]) => candidates(category).length > 0) && <details class="shares"><summary>改分摊</summary>
        {shareFields.map(([key, category]) => candidates(category).map((pool) => {
          const stored = calendar.shares?.[id]?.[key]?.[pool.id];
          const name = `${key}-${pool.id}`;
          return <div class="field" key={name}><label for={`cal-${name}`}>{pool.name}分摊（{fieldLabel[key.replace('Shares', 'PersonDays')]}）</label>
            <input id={`cal-${name}`} type="number" min="0" step="0.01" placeholder="自动分摊" value={shares[name] ?? (stored == null ? '' : String(stored / 100))}
              onInput={(event) => setShares({ ...shares, [name]: event.currentTarget.value })}/></div>;
        }))}</details>}
      <div class="field"><label for="cal-reason">原因（必填）</label><input id="cal-reason" required value={reason} onInput={(event) => setReason(event.currentTarget.value)}/></div>
      {fresh && <AdjustPreview env={env} train={id} row={train} body={changes} preview={fresh}/>}
      <div class="toolbar drawer-footer"><button type="button" onClick={() => env.drawer(null)}>取消</button>
        {fresh ? <button type="button" class="primary" disabled={busy} aria-busy={busy} onClick={() => void run(true)}>保存</button>
          : <button type="button" class="primary" disabled={busy} aria-busy={busy} onClick={() => void run(false)}>预览</button>}</div>
    </>}
  </div>;
}

function AdjustPreview({ env, train, row, body, preview }: { env: Env; train: string; row: Data; body: Data; preview: Data }) {
  const dates = previewDates(preview);
  const explain = explainLine(body, preview);
  const items = previewItems(preview, train);
  const capacity = adjustCapacity(preview);
  const confirm = previewConfirm(preview, env.actor?.name ?? '你', env.today ?? '', body, row);
  const notices = noticeBlock(preview.notices);
  return <div class="pv num">
    <div class="pv-h">会变的日子</div>
    {dates.rows.length ? <table class="tbl sm"><thead><tr><th>日子</th><th>现在</th><th>改后</th></tr></thead>
      <tbody>{dates.rows.map((row) => <tr key={row.name} class="chg"><td>{row.name}</td><td>{row.now}</td><td>{row.after}</td></tr>)}</tbody></table>
      : <p class="nt">日子都不变。</p>}
    {dates.unchanged && <p class="nt">{dates.unchanged}</p>}
    {explain && <p class="say">{explain}</p>}
    {!!preview.blockers?.length && <p class="nt bad">{preview.blockers.map((item: Data) => item.name).join('、')}承诺的是 {train}，请先改承诺。</p>}
    <div class="pv-h">承诺 {train} 的需求</div>
    {items.rows.length > 0 && <table class="tbl sm"><thead><tr><th>需求</th><th>做完</th><th>离 {train} 封版</th><th>预计</th></tr></thead>
      <tbody>{items.rows.map((row) => <tr key={row.name}><td>{row.name}</td><td>{row.finish}{row.finishBy && <div class="src">{row.finishBy}</div>}</td><td>{row.toSeal}</td><td class={row.moved ? 'bad' : undefined}>{row.forecast}</td></tr>)}</tbody></table>}
    <p class="nt">{items.notes.map((note, i) => i === 0 && note === '没有需求换班或延期。' ? <b key={note}>{note}</b> : note)}</p>
    <div class="pv-h">人力</div><ul>{capacity.map((line) => <li key={line}>{line}</li>)}</ul>
    {confirm.length > 0 && <><div class="pv-h">确认和记录</div><ul>{confirm.map((line) => <li key={line}>{line}</li>)}</ul></>}
    <div class="pv-h">{notices.head}</div>
    {notices.lines.length > 0 && <ul>{notices.lines.map((line) => <li key={line}>{line}</li>)}</ul>}
  </div>;
}
