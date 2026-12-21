import { useEffect, useState } from 'preact/hooks';
import { Workdays } from '../core/calendar.ts';
import { onDays, spaced } from '../core/wording.ts';
import { remainingEffort } from './remaining-view.ts';
import { errorString, Loading, request, send, useResource, type Env } from './index.tsx';
import { canSwap, candidates, previewPlacements, previewSwap, selectedSwapSupports, swapNeedsReason, swapPayload, swapPreviewLines, swapReceipt, swapSupports } from './swap-view.ts';
import { day, daySpan, type Data } from './v2-view.ts';

type Preview = { key: string; value?: Data; force?: boolean; error?: string };

export function SwapDrawer({ env, item: initial, row: initialRow, person }: { env: Env; item: Data; row: Data; person?: string }) {
  const [item, setItem] = useState(initial);
  const [rowId, setRowId] = useState(initialRow.id);
  const [oldPerson, setOld] = useState(person ?? initialRow.named?.[0] ?? '');
  const [chosen, setChosen] = useState<string>();
  const [supportIds, setSupportIds] = useState<string[] | undefined>();
  const [remaining, setRemaining] = useState<string>();
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(env.version);
  const [refresh, setRefresh] = useState(0);
  const today = env.today ?? '';
  const pools = useResource('/pools', env, true);
  const roster = useResource('/people', env, true);
  const calendar = useResource('/calendar', env, true);
  const board = useResource('/board?types=需求,专项,穿刺', env, true);
  const wd = calendar.value && new Workdays(calendar.value.config);
  const capacity = useResource(wd ? `/capacity?level=person&from=${today}&to=${wd.range.to}` : undefined, { ...env, stamp: env.stamp + refresh }, true);
  const rows: Data[] = item.assignments ?? [];
  const row = rows.find((entry) => entry.id === rowId) ?? initialRow;
  const prefill = useResource(row.actualStart && today ? `/assignments/${encodeURIComponent(row.id)}/prefill?date=${today}` : undefined, { ...env, stamp: env.stamp + refresh });
  const pool = pools.value?.pools.find((entry: Data) => entry.id === row.poolId);
  const people: Data[] = roster.value?.people ?? [];
  const old = people.find((entry) => entry.id === oldPerson);
  const allSupports = swapSupports(item, row, oldPerson);
  const planned = new Map<string, string[]>();
  const placements = preview?.value ? previewPlacements(preview.value) : [];
  for (const { row, dates } of placements) planned.set(row.id, dates);
  const editable = new Set([row.id, ...allSupports.map((support) => support.id)]);
  const carried = placements.filter((placement) => !editable.has(placement.row.id));
  if (remaining != null && wd && !preview?.value && remaining !== '') {
    const n = Number(remaining);
    const length = n + (wd.idx(today) >= 0 ? 1 : 0);
    if (Number.isSafeInteger(n) && n >= 0 && wd.atOrAfter(today)) planned.set(row.id, wd.span(wd.atOrAfter(today)!, Math.max(length, 1)) ?? []);
  }
  const list = capacity.value ? candidates(row, oldPerson, people, capacity.value, planned, allSupports, today, supportIds, carried) : [];
  const nextId = chosen ?? list.find((entry) => entry.feasible)?.person.id;
  const next = people.find((entry) => entry.id === nextId);
  const supports = swapSupports(item, row, oldPerson, nextId);
  const included = selectedSwapSupports(allSupports, nextId, supportIds);
  const amount = remaining == null ? undefined : Number(remaining);
  const goodRemaining = remaining == null || remaining !== '' && Number.isSafeInteger(amount) && amount! >= 0;
  const body = nextId && goodRemaining && oldPerson && row.named?.includes(oldPerson) ? swapPayload(row, oldPerson, nextId, included, amount) : undefined;
  const key = JSON.stringify([version, item.id, body, remaining]);
  const fresh = preview?.key === key ? preview : undefined;
  const path = `/items/${encodeURIComponent(item.id)}/assignments`;
  const valid = canSwap(row, pool) && !!old && !!body;
  useEffect(() => {
    if (!valid || !body) return;
    let active = true;
    setError('');
    const show = async () => {
      try {
        const result = await previewSwap(send, path, { ...body, baseVersion: version });
        if (active) setPreview({ key, ...result });
      } catch (failure) {
        if (!active) return;
        if ((failure as Data).status === 409) {
          const latest = await request(`/items/${encodeURIComponent(item.id)}`).catch(() => undefined);
          if (active && latest) { setItem(latest.item); setVersion(latest.dataVersion); setRefresh((n) => n + 1); setError('没保存上：有人改过这条需求。现在的安排已更新，请再看一次预览。'); }
        } else if (active) setPreview({ key, error: errorString(failure) });
      }
    };
    void show();
    return () => { active = false; };
  }, [key, valid]);
  if (!pools.value || !roster.value || !calendar.value || !capacity.value || !wd) return <Loading error={pools.error || roster.error || calendar.error || capacity.error}/>;
  if (!canSwap(row, pool) || !old) return <p class="alert">这个任务现在不能换人，请返回查看最新安排。</p>;
  const result = fresh?.value && next && swapPreviewLines(capacity.value, old, next, item, row, fresh.value, today, wd.days);
  const reasonNeeded = swapNeedsReason(fresh, item.id);
  const initialRemaining = prefill.value?.prefill == null ? '' : String(prefill.value.prefill);
  const shownRemaining = remaining ?? initialRemaining;
  const plannedEnd = planned.get(row.id)?.at(-1) ?? row.forecast?.to;
  const save = async () => {
    if (!body || !fresh?.value || !next || reasonNeeded && !reason.trim()) return;
    setBusy(true); setError('');
    try {
      const saved = await send(`${path}${fresh.force ? '/force' : ''}`, { ...body, baseVersion: version, ...(reasonNeeded ? { reason: reason.trim() } : {}) });
      const receipt = swapReceipt(item, row, old, next, saved, capacity.value!, today, wd.days, fresh.force);
      env.drawer(null);
      env.refresh({ text: receipt.text, notices: saved.notices, href: `#items/${item.id}`, destination: '看需求' }, saved.impact);
    } catch (failure) {
      if ((failure as Data).status === 409) {
        const latest = await request(`/items/${encodeURIComponent(item.id)}`).catch(() => undefined);
        if (latest) { setItem(latest.item); setVersion(latest.dataVersion); setRefresh((n) => n + 1); setPreview(undefined); }
        setError('没保存上：有人改过这条需求。现在的安排已更新，你选的人还在，看一遍预览再保存。');
      } else setError(errorString(failure));
    } finally { setBusy(false); }
  };
  const alternatives = (board.value?.items ?? []).flatMap((entry: Data) => (entry.assignments ?? []).filter((one: Data) => one.named?.includes(oldPerson)
    && canSwap(one, pools.value!.pools.find((group: Data) => group.id === one.poolId))).map((one: Data) => ({ item: entry, row: one })));
  const overloaded = (capacity.value.days ?? []).filter((date: Data) => date.date >= today && row.forecast?.days?.includes(date.date) && date.persons?.[oldPerson]?.occupied > date.persons?.[oldPerson]?.cap);
  const firstOver = overloaded[0];
  let end = 0;
  while (end + 1 < overloaded.length && wd.idx(overloaded[end + 1].date) === wd.idx(overloaded[end].date) + 1
    && !!overloaded[end + 1].persons?.[oldPerson]?.unavailable === !!firstOver?.persons?.[oldPerson]?.unavailable) end++;
  const lastOver = overloaded[end];
  return <div class="cal-drawer swap-drawer"><h2>换人：{item.name} · {row.phase}</h2>
    <p class="sub">{spaced(old.name, row.actualStart ? '在做' : '已安排')}，每天 {row.pct}%，{daySpan(row.actualStart ? today : row.forecast?.from, row.forecast?.to)}。</p>
    {person && firstOver && <p class="sub">{onDays(old.name, daySpan(firstOver.date, lastOver?.date))}{end + 1 < overloaded.length ? '等' : ''}{firstOver.persons[oldPerson].unavailable ? '请假' : `已排 ${Math.max(...overloaded.map((date: Data) => date.persons[oldPerson].occupied))}%`}。</p>}
    {person && alternatives.length > 1 && <label class="field">换哪条任务<select value={row.id} onChange={(event) => { const entry = alternatives.find((one: Data) => one.row.id === event.currentTarget.value); if (entry) { setItem(entry.item); setRowId(entry.row.id); setChosen(undefined); setSupportIds(undefined); setRemaining(undefined); setPreview(undefined); } }}>
      {alternatives.map(({ item, row }: Data) => <option key={row.id} value={row.id}>{item.name} · {row.phase} · {row.pct}% · {daySpan(row.forecast?.from, row.forecast?.to)}</option>)}</select></label>}
    {row.named.length > 1 && <div class="field"><label>换掉谁</label><select value={oldPerson} onChange={(event) => { setOld(event.currentTarget.value); setChosen(undefined); setSupportIds(undefined); setPreview(undefined); }}>
      {row.named.map((id: string) => <option key={id} value={id}>{people.find((entry) => entry.id === id)?.name ?? id}</option>)}</select></div>}
    <h3>换成谁</h3><div class="list">{list.map(({ person, feasible, remaining, available }) => <label key={person.id} class="swap-candidate"><input type="radio" checked={nextId === person.id} name="swap-person"
      onChange={() => { setChosen(person.id); setPreview(undefined); }}/><b>{person.name}</b><span class={feasible ? 'positive' : 'negative'}>{feasible ? `每天还有 ${available}%` : `会超出 ${-remaining}%`}</span></label>)}</div>
    <details class="sec"><summary>别的组的人 ▾</summary>{people.filter((entry) => entry.poolId && entry.poolId !== row.poolId && pools.value!.pools.some((group: Data) => group.id === entry.poolId && group.category === pool.category)).map((entry) => <details key={entry.id}><summary>{entry.name}</summary><p class="sub">{spaced(entry.name, '在')}{pools.value!.pools.find((one: Data) => one.id === entry.poolId)?.name}，不能直接接{pool.name}的任务。可以把这条点完成，再给{pools.value!.pools.find((one: Data) => one.id === entry.poolId)?.name}加一条。</p></details>)}</details>
    {row.actualStart && <div class="field"><label>剩余天数</label><input type="number" min="0" step="1" placeholder="保持原来的剩余天数" value={shownRemaining} onInput={(event) => { const value = event.currentTarget.value; if (value !== shownRemaining) { setRemaining(value === initialRemaining ? undefined : value); setPreview(undefined); } }}/>
      {shownRemaining !== '' && goodRemaining && <p class="sub">{day(today)}以后{remainingEffort(Number(shownRemaining), row.people, row.pct)}，{day(plannedEnd)}做完。</p>}</div>}
    {supports.length > 0 && <div class="field">{supports.map((support) => <label class="inline" key={support.id}><input type="checkbox" checked={included.some((one) => one.id === support.id)} onChange={(event) => {
      setSupportIds(event.currentTarget.checked ? [...included.map((one) => one.id), support.id] : included.filter((one) => one.id !== support.id).map((one) => one.id)); setPreview(undefined);
    }}/>{supports.length === 1 ? `配合测试也换成 ${next?.name ?? '新的人'}？` : `配合测试 ${rows.filter((entry) => support.follows?.includes(entry.id)).flatMap((entry) => entry.named ?? []).map((id) => people.find((entry) => entry.id === id)?.name ?? id).join('、')} ${daySpan(support.forecast?.from, support.forecast?.to)}`}</label>)}</div>}
    {!fresh && body && <p class="sub">正在重算……</p>}
    {result && <div class="pv num"><div class="pv-h">预览</div>{result.lines.map((line, index) => <p key={line}>{line}{index === 1 && fresh?.force && <button type="button" disabled={busy || !reason.trim()} onClick={() => void save()}>仍然安排（会超出）</button>}</p>)}{result.overloads.map((line) => <p key={line} class="negative">{line}</p>)}</div>}
    {reasonNeeded && <label class="field">原因（必填）<input value={reason} onInput={(event) => setReason(event.currentTarget.value)}/></label>}
    {(error || fresh?.error) && <p class="alert error" role="alert">{error || fresh?.error}</p>}
    <div class="actions"><button type="button" onClick={() => env.drawer(null)}>取消</button>
      <button type="button" class="primary" disabled={!fresh?.value || !!fresh.force || busy || reasonNeeded && !reason.trim()} onClick={() => void save()}>换人</button></div>
  </div>;
}
