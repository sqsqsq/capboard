// 确认承接抽屉（5.31 节，原型 v11-intent.html 的“确认（预览）”）：只针对这一段——池、人数 × 比例、人天、最早开始、指定的人、负责人、记成，
// 下面“确认以后”。首页“要你处理的”和需求详情承接行上的“确认”都打开它。字在 intent-view.ts。
import { useEffect, useRef, useState } from 'preact/hooks';
import { predecessors } from '../core/assignment-forecast.ts';
import { spaced } from '../core/wording.ts';
import { canLevel, errorString, request, send, useResource, type Env } from './index.tsx';
import { focusConflict, focusHint, focusPreview, focusReceipt, focusTitle, ownerHint, ownerIn, seatHint, startHint } from './intent-view.ts';
import { noticeBlock } from './roster-view.ts';
import { people as amount, readable, trialBlock } from './v2-view.ts';

type Data = Record<string, any>;

const category = (phase: string) => phase === '设计' ? 'SE' : phase === '测试' ? '测试' : '开发';
const toggle = (list: string[] = [], value: string) => list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value];

export function IntentConfirmDrawer({ env, item, focus }: { env: Env; item: Data; focus: string }) {
  const opened = (item.assignments ?? []).find((row: Data) => row.id === focus) ?? {};
  const [row, setRow] = useState<Data>(() => ({ ...opened, pool: opened.poolId, owner: ownerIn(opened), confirmed: true }));
  const [result, setResult] = useState<Data>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const revision = useRef(0);
  const pools = useResource('/pools', env, true);
  const people = useResource('/people', env, true);
  const trial = result?.result ?? result?.trial;
  const capacity = useResource(trial?.train ? `/capacity?train=${encodeURIComponent(trial.train)}&level=pool` : '/capacity?level=pool', env, true);
  const poolList: Data[] = pools.value?.pools ?? [];
  const options = poolList.filter((pool) => pool.category === category(row.phase) && !pool.pending);
  const pool = options.find((entry) => entry.id === row.pool);
  const names = (id: string) => people.value?.people.find((person: Data) => person.id === id)?.name ?? id;
  const leader = pool?.leader ? names(pool.leader) : undefined;
  const followed = row.phase === '配合测试';
  // 试算和保存只交这一段（同分配抽屉只交改了的行）；别的段照接口里的算
  const rows = (item.assignments ?? []).map((one: Data) => one.id === focus ? row : { ...one, pool: one.poolId });
  const body = (confirmed: boolean) => ({ itemId: item.id, withTrain: item.withTrain ?? true, committedTrain: item.committedTrain, preconditions: item.preconditions ?? '',
    reason: '', remove: [], assignments: [{ id: row.id, phase: row.phase, pool: row.pool ?? null, people: row.people ?? null, pct: row.pct ?? 100,
      personDays: row.personDays ?? null, side: row.side, confirmed, named: row.named ?? [], owner: row.owner ?? null, predecessors: row.predecessors,
      follows: row.follows, span: row.span, manualStart: row.manualStart ?? null }] });
  const ready = !!row.pool && !!row.people && (followed ? !!row.follows?.length : row.personDays > 0);
  // 写入的预览（不落库）：拿各班类别合计和通知（R-06、R-28：“开发合计 a → b 人”“通知 · N 人，每人一条”）。预览不校验原因
  const [preview, setPreview] = useState<Data>();
  useEffect(() => {
    const asked = ++revision.current;
    const timer = setTimeout(() => {
      send('/trials', { ...body(!!row.confirmed && ready), baseVersion: env.version })
        .then((value) => { if (revision.current === asked) setResult(value); }, (failure) => { if (revision.current === asked) setError(errorString(failure)); });
      if (row.confirmed && ready) send(`/items/${encodeURIComponent(item.id)}/assignments?preview=true`, { ...body(true), baseVersion: env.version })
        .then((value) => { if (revision.current === asked) setPreview(value); }, () => { if (revision.current === asked) setPreview(undefined); });
      else setPreview(undefined);
    }, 300);
    return () => clearTimeout(timer);
  }, [JSON.stringify(row)]);
  const notice = noticeBlock(preview?.notices);
  const update = (fields: Data) => { setError(''); setRow((current) => ({ ...current, ...fields })); };
  const block = trialBlock(result, rows, capacity.value, { verb: '确认以后', committed: item.withTrain ? item.committedTrain : undefined, pools: poolList });
  const spot = trial?.assignments?.find((entry: Data) => (entry.key ?? entry.id) === focus);
  const free: string[] = spot?.candidates ?? [];
  const members = (people.value?.people ?? []).filter((person: Data) => person.poolId === row.pool);
  const choices = members.filter((person: Data) => !free.length || free.includes(person.name) || row.named?.includes(person.id));
  const problem = trial?.problems?.find((entry: Data) => (entry.key ?? entry.id) === focus);
  // 预计班次会变的要写原因（7.14 节，同分配抽屉）；不变的不出这一格
  const moving = !!block?.train && !!item.train && block.train !== item.train;
  const save = async (active: Env) => {
    if (moving && !reason.trim()) { setError(`预计班次从 ${item.train} 变成 ${block!.train}，要写原因`); return; }
    setBusy(true); setError('');
    try {
      await send(`/items/${encodeURIComponent(item.id)}/assignments`, { ...body(!!row.confirmed), reason: reason.trim(), baseVersion: active.version });
      const train = block?.train && /^\d/.test(block.train) ? block.train : undefined;
      // 回执只写这一段（5.31 节），不接页面顶部的影响表；链接到这个池的人力（原型“看开发甲组的人力 →”）
      const text = row.confirmed
        ? focusReceipt({ item, row, pool: pool?.name, placed: spot, cells: block?.cells ?? [], names, leader })
        : `已改${spaced(item.name, '的')}${row.phase}：${[pool?.name ?? '还没定组', row.people && `${row.people} 人`, !followed && row.personDays && `${amount(row.personDays)} 人天`].filter(Boolean).join(' · ')}，还没分配，不占人。`;
      active.refresh(pool ? { text, href: `#people?${new URLSearchParams({ ...train ? { train } : {}, pool: pool.id })}`, destination: `看${spaced(pool.name, '的人手')}` }
        : { text, href: `#items/${encodeURIComponent(item.id)}`, destination: '看需求' });
    } catch (failure) {
      // 撞上别人先改（5.31 节）：换成新值，你切的“确认”留着，再看一遍
      if ((failure as Data)?.status === 409) {
        const latest = await request(`/items/${encodeURIComponent(item.id)}`).catch(() => undefined);
        const fresh = latest?.item?.assignments?.find((one: Data) => one.id === focus);
        if (fresh) setRow((current) => ({ ...fresh, pool: fresh.poolId, owner: ownerIn(fresh), confirmed: current.confirmed }));
        setError(focusConflict((failure as Data).details?.conflicts));
      } else setError(errorString(failure));
    } finally { setBusy(false); }
  };
  return <div class="cal-drawer intent-drawer">
    <h2>{focusTitle(item, row)}</h2>
    <p class="lead num">{pool?.name ?? '还没定组'} · 等分配</p>
    {error && <div class="err-box" role="alert">{readable(error)}</div>}
    {(() => { const line = focusHint(item, pool?.name); return <div class="intent-hint"><b>{line.slice(0, line.indexOf('。') + 1)}</b>{line.slice(line.indexOf('。') + 1)}</div>; })()}
    <div class="field"><label for="ic-pool">组</label>
      <select id="ic-pool" value={pool ? row.pool : ''} onChange={(event) => { const next = options.find((entry) => entry.id === event.currentTarget.value);
        update({ pool: next?.id, side: next?.side ?? row.side, named: [], owner: null }); }}>
        {!pool && <option value="">先选组</option>}{options.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select>
      {!pool && <div class="hint">还没定组：先选组，再填人数{followed ? '' : '和人天'}。</div>}</div>
    <div class="two">
      <div class="field"><label for="ic-people">人数 × 比例</label>
        <span class="xp num"><input id="ic-people" aria-label="人数" type="number" min="1" value={row.people ?? ''} onInput={(event) => update({ people: event.currentTarget.valueAsNumber || null })}/>
          ×<input aria-label="比例" type="number" min="10" max="100" step="10" value={row.pct ?? 100} onInput={(event) => update({ pct: event.currentTarget.valueAsNumber || 100 })}/>%</span></div>
      {followed ? <div class="field"><label>人天</label><div class="hint">配合测试跟测试的日子走，不填人天。</div></div>
        : <div class="field"><label for="ic-days">人天</label><input id="ic-days" type="number" min="0.01" step="0.01" value={row.personDays ?? ''}
          onInput={(event) => update({ personDays: event.currentTarget.valueAsNumber || null })}/></div>}
    </div>
    {!followed && <div class="field"><label for="ic-start">最早开始</label>
      <input id="ic-start" type="date" value={row.manualStart ?? spot?.from ?? ''} onInput={(event) => update({ manualStart: event.currentTarget.value || null })}/>
      <div class="hint num">{startHint(row, item.assignments ?? [], predecessors(row as never, (item.assignments ?? []) as never), spot?.from, item.earliestStart)}</div></div>}
    {/* 配合测试不出“指定的人”“负责人”，沿用开发指定的人（D-177） */}
    {!followed && pool?.source === '按成员' && <div class="field"><label id="ic-who">指定的人</label>
      <div role="group" aria-labelledby="ic-who">{choices.map((person: Data) => <button key={person.id} type="button" class={`chip${row.named?.includes(person.id) ? ' on' : ''}`}
        aria-pressed={!!row.named?.includes(person.id)}
        onClick={() => setRow((current) => { const named = toggle(current.named, person.id); return { ...current, named, owner: named.includes(current.owner) ? current.owner : named[0] ?? null }; })}>{person.name}</button>)}</div>
      <div class="hint">{seatHint(row.people)}</div></div>}
    {!followed && <div class="field"><label for="ic-owner">负责人</label>
      <select id="ic-owner" value={row.owner ?? ''} onChange={(event) => update({ owner: event.currentTarget.value || null })}>
        <option value="">{row.named?.length ? `不填（${names(row.named[0])}）` : `不填（${leader ? `${leader}，` : ''}组长）`}</option>
        {(row.named ?? []).map((id: string) => <option key={id} value={id}>{names(id)}</option>)}</select>
      <div class="hint">{ownerHint}</div></div>}
    <div class="field"><label>记成</label>
      <span class="seg"><button type="button" class={row.confirmed ? 'on' : ''} aria-pressed={!!row.confirmed} onClick={() => update({ confirmed: true })}>分配</button>
        <button type="button" class={row.confirmed ? '' : 'on'} aria-pressed={!row.confirmed} onClick={() => update({ confirmed: false })}>等分配</button></span>
      <div class="hint">选“等分配”就照旧不占人，只改上面的数。</div></div>
    {moving && <div class="field"><label for="ic-reason">原因（必填：预计班次会变）</label><input id="ic-reason" value={reason} onInput={(event) => setReason(event.currentTarget.value)}/></div>}
    {problem && <p class="bad num">{readable(problem.message)}</p>}
    {row.confirmed && <div class="pv num"><div class="pv-h">分配以后</div>
      <ul>{focusPreview({ item, row, cells: block?.cells ?? [], names, leader, pool: pool?.name, placed: spot, impact: preview?.impact, capacity: capacity.value,
        viewer: env.actor?.id, waitingOn: opened.owner ?? options.find((entry) => entry.id === opened.poolId)?.leader }).map((line) => <li key={line}>{line}</li>)}</ul>
      {preview && <><div class="pv-h">{notice.head}</div>{notice.lines.length > 0 && <ul>{notice.lines.map((line) => <li key={line}>{line}</li>)}</ul>}</>}</div>}
    <div class="toolbar drawer-footer"><button type="button" onClick={() => env.drawer(null)}>取消</button>
      {canLevel(env, 3) && <button type="button" class="primary" disabled={busy} aria-busy={busy} onClick={() => env.runLevel(3, (active) => void save(active))}>{row.confirmed ? '分配' : '保存任务'}</button>}</div>
  </div>;
}
