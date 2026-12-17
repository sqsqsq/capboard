// 改剩余天数抽屉（5.32 节，W-52、W-53）：现在、更新日期、预填、新的做完日、原因、预览、409、回执。字都在 remaining-view.ts。
import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Workdays } from '../core/calendar.ts';
import { spaced } from '../core/wording.ts';
import { noticeBlock, previewCapacity } from './calendar-view.ts';
import { errorString, Loading, request, send, useResource, type Env } from './index.tsx';
import { day, daySpan } from './v2-view.ts';
import { downstreamShifts, finishLine, prefillHint, reasonLabel, remainingBy, remainingConflict, remainingNow, remainingReceipt, remainingTable } from './remaining-view.ts';

type Data = Record<string, any>;

export function RemainingDrawer({ env, row: opened, item }: { env: Env; row: Data; item: Data }) {
  const calendar = useResource('/calendar', env, true);
  // “现在记的”要写是谁记的：取这条需求的历史（原型“3 月 3 日，开发 1 记”）
  const detail = useResource(`/items/${encodeURIComponent(item.id ?? opened.itemId)}`, env, true);
  const [row, setRow] = useState(opened);
  const [date, setDate] = useState(env.today ?? '');
  const [prefill, setPrefill] = useState<Data>();
  const [value, setValue] = useState('');
  const [touched, setTouched] = useState(false);
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ key: string; value: Data }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [stamp, setStamp] = useState(0);
  // 改了更新日期，预填跟着重算（7.19 节）；没改过剩余天数的，填的数也跟着换
  useEffect(() => {
    let active = true;
    request(`/assignments/${encodeURIComponent(row.id)}/prefill?date=${date}`).then((result) => {
      if (!active) return;
      setPrefill(result);
      if (!touched) setValue(String(result.prefill));
    }, (failure) => { if (active) setError(errorString(failure)); });
    return () => { active = false; };
  }, [date, stamp]);
  if (!calendar.value || !prefill) return <Loading error={error || calendar.error}/>;
  const workdays = new Workdays(calendar.value.config);
  // 首页打开时 item 只带 id、name：人名从需求详情里取
  const sibling = detail.value?.item ?? item;
  const n = Number(value);
  const body = { remaining: n, remainingAsOf: date, reason: reason.trim() || undefined };
  // 原因也进 key：通知标题里带原因，改了原因要重看一遍预览
  const key = JSON.stringify([n, date, reason.trim()]);
  const fresh = preview?.key === key ? preview.value : undefined;
  const needReason = !!fresh && fresh.forecast?.now !== fresh.forecast?.after;
  const seal = calendar.value.trains?.find((train: Data) => train.train === item.committedTrain)?.seal;
  const run = async (save: boolean) => {
    if (value.trim() === '' || !Number.isSafeInteger(n) || n < 0) { setError('剩余天数要填 0 或正整数'); return; }
    if (save && needReason && !reason.trim()) { setError('预计班次会变，原因必填'); return; }
    setBusy(true); setError('');
    try {
      // 服务端预计班次要变时没原因就 422，预览也一样；预览不写，没填原因的先带一句占位拿到表（通知标题里照写这句），保存时再要真原因（上面已拦）
      const result = await send(`/assignments/${encodeURIComponent(row.id)}/remaining${save ? '' : '?preview=true'}`,
        { ...body, ...save ? {} : { reason: body.reason ?? '保存时填的那句' }, baseVersion: env.version });
      if (!save) { setPreview({ key, value: result }); return; }
      const receipt = remainingReceipt(sibling, row, n, fresh, (fresh?.impact?.newOverloads ?? []).length ? previewCapacity({ impact: { newOverloads: fresh!.impact.newOverloads } }) : [], workdays);
      // 挪了日子的后面几段：“我的承接”那一行写“原来 ……”
      const moved = Object.fromEntries((fresh?.downstream ?? []).filter((next: Data) => next.from.now !== next.from.after || next.to.now !== next.to.after)
        .map((next: Data) => [next.id, daySpan(next.from.now, next.to.now)]));
      env.drawer(null);
      env.refresh({ text: receipt.text, actual: receipt.actual, href: `#items/${encodeURIComponent(item.id ?? row.itemId)}`, destination: `看${spaced(item.name, '的历史')}`, moved });
    } catch (failure) {
      const details = (failure as Data).details;
      if ((failure as Data).status === 409) {
        // 别人刚改过：“现在”换成新值，你填的留着，重看预览
        const latest = await request(`/items/${encodeURIComponent(item.id ?? row.itemId)}`).catch(() => undefined);
        const next = latest?.item?.assignments?.find((one: Data) => one.id === row.id);
        if (next) setRow(next);
        setTouched(true); setPreview(undefined); setStamp((s) => s + 1);
        setError(remainingConflict(details?.conflicts));
      } else setError(errorString(failure));
    } finally { setBusy(false); }
  };
  const notices = fresh && noticeBlock(fresh.notices);
  const capacity = fresh ? previewCapacity(fresh) : [];
  const later = fresh ? downstreamShifts(fresh, sibling, workdays) : [];
  return <div class="cal-drawer">
    <h2>改剩余天数 · {item.name} · {row.phase}</h2>
    <p class="lead num">{[row.poolName, row.names?.length ? row.names.join('、') : row.people && `${row.people} 人`, row.actualStart && `${day(row.actualStart)}开始`].filter(Boolean).join(' · ')}。剩余天数是工作日，不算周末、节假日；做完那天算在里面。</p>
    {error && <div class="err-box num" role="alert">{error}</div>}
    <div class="now num"><div class="m">{prefill.last ? '现在记的' : '现在'}</div><div>{remainingNow(row, prefill, remainingBy(detail.value?.history, row.id))}</div></div>
    <div class="two">
      <div class="field"><label for="rem-date">更新日期</label>
        <input id="rem-date" type="date" value={date} min={row.actualStart} max={env.today} onInput={(event) => { if (event.currentTarget.value) setDate(event.currentTarget.value); }}/>
        <div class="hint">记的是哪天收工时还剩几天。不能晚于今天。</div></div>
      <div class="field"><label for="rem-n">剩余天数</label>
        <input id="rem-n" type="number" min="0" step="1" class={value !== String(prefill.prefill) ? 'on' : undefined} value={value}
          onInput={(event) => { setValue(event.currentTarget.value); setTouched(true); }}/>
        <div class="hint num">{prefillHint(prefill, workdays, value)}</div>
        <div class="hint num">{finishLine(n, date, workdays)}</div></div>
    </div>
    <div class="field"><label for="rem-reason">{reasonLabel(fresh ?? preview?.value)}</label><input id="rem-reason" value={reason} onInput={(event) => setReason(event.currentTarget.value)}/></div>
    {fresh && <div class="pv num"><div class="pv-h">保存以后</div>
      <table class="tbl sm"><thead><tr><th></th><th>现在</th><th>改后</th></tr></thead>
        <tbody>{remainingTable(fresh, row, sibling, seal).map((line) => <tr key={line.name} class={line.tone || undefined}><td>{line.name}</td><td>{line.now}</td><td>{line.after}</td></tr>)}</tbody></table>
      {later.map((shift) => <Fragment key={shift.head}><div class="pv-h">{shift.head}</div><ul><li>{shift.lead} <b>{shift.amount}</b>{shift.rest}</li></ul></Fragment>)}
      {capacity.length > 0 && <><div class="pv-h">人力</div><ul>{capacity.map((line) => <li key={line}>{line}</li>)}</ul></>}
      <div class="pv-h">{notices!.head}</div>{notices!.lines.length > 0 && <ul>{notices!.lines.map((line) => <li key={line}>{line}</li>)}</ul>}
    </div>}
    <div class="toolbar drawer-footer"><button type="button" onClick={() => env.drawer(null)}>取消</button>
      {fresh ? <button type="button" class="primary" disabled={busy} aria-busy={busy} onClick={() => void run(true)}>保存</button>
        : <button type="button" class="primary" disabled={busy} aria-busy={busy} onClick={() => void run(false)}>预览</button>}</div>
  </div>;
}
