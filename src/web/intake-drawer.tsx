// 纳入抽屉（5.25 节，D-176，原型 v11-join.html 的 pv、err、nopool）：首页和名单的“纳入”“保持不占池”打开这同一个。
// 改了池、比例、入池日就自己算一次“纳入以后”；别人已办（409）的，提示放顶上，按钮换成“关闭”“去名单”。字在 home-view.ts。
import { useEffect, useState } from 'preact/hooks';
import { ownIntakeText } from '../core/wording.ts';
import { intakeConflict, intakeHints, intakeLead, intakePoolHint, intakePreview, intakeReceipt, keepLines, keepReceipt } from './home-view.ts';
import { errorString, send, type Env } from './index.tsx';
import { changedRoles, heads, roleBoxes, type Permissions } from './roster-view.ts';

type Data = Record<string, any>;

export function IntakeDrawer({ env, row, intake, pools, table }: { env: Env; row: Data; intake: Data; pools: Data[]; table?: Permissions }) {
  const today = env.today ?? '';
  const level = env.actor?.level ?? 0;
  const real = pools.filter((pool) => !pool.pending);
  const editRoles = level >= 5;
  const boxes = roleBoxes(row, true, table?.roleLevels ?? {});
  const initial = boxes.boxes.filter((box) => box.checked).map((box) => box.role);
  const [checked, setChecked] = useState(initial);
  const [poolId, setPoolId] = useState(real.some((pool) => pool.id === intake.pool?.id) ? intake.pool.id as string : '');
  const [pct, setPct] = useState(100);
  const [joinDate, setJoinDate] = useState(today);
  const [preview, setPreview] = useState<Data>();
  const [error, setError] = useState('');
  const [taken, setTaken] = useState('');
  const [busy, setBusy] = useState(false);
  // 申请人打开自己那一条：纳入、保持不占池都不给办，写找谁（7.21 节，2026-12-17 Codex 验收后架构师定）
  const own = row.id === env.actor?.id;
  const pool = real.find((entry) => entry.id === poolId);
  const roles = editRoles ? changedRoles(initial, checked) : undefined;
  const body = { poolId: poolId || null, pct, joinDate: joinDate > today ? joinDate : null, ...roles ? { roles } : {} };
  const key = JSON.stringify(body);
  const fail = (failure: unknown) => {
    const text = intakeConflict(failure as Data, row.name, pools, row.pct);
    if (text) setTaken(text); else setError(errorString(failure));
  };
  // 改了就算一次“纳入以后”（原型没有“预览影响”按钮）
  useEffect(() => {
    setPreview(undefined);
    if (own || !pool || taken || !(pct >= 10 && pct <= 100)) return;
    let active = true;
    send(`/pool/people/${encodeURIComponent(row.id)}?preview=true`, { ...body, baseVersion: env.version }, 'PATCH')
      .then((value) => { if (active) setPreview(value); }, (failure) => { if (active) fail(failure); });
    return () => { active = false; };
  }, [key, taken]);
  const write = async (action: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await action(); } catch (failure) { fail(failure); } finally { setBusy(false); }
  };
  // 回执不接“影响见页面顶部”：要紧的数已经在回执里（页面对照 P2）
  const join = () => write(async () => {
    const value = await send(`/pool/people/${encodeURIComponent(row.id)}`, { ...body, baseVersion: env.version }, 'PATCH');
    env.refresh({ text: intakeReceipt(value, body, row, pool!, today), href: '#people/roster', destination: '看名单' });
  });
  const keep = () => write(async () => {
    await send(`/intake/${encodeURIComponent(row.id)}/keep`, { baseVersion: env.version });
    env.refresh({ text: keepReceipt(row.name), href: '#people/roster', destination: '看名单' });
  });
  const locked = !!taken || !real.length;
  const roHead = table ? heads.roles(table, level, true) : '';
  return <div class="intake-drawer"><h2>纳入 {row.name}</h2>
    <p class="sub num">{intakeLead(row, intake)}</p>
    {taken && <div class="err-box" role="alert">{taken}要改他的池、比例或入池日，去名单编辑他。</div>}
    {!real.length && <div class="nopool"><span>还没有池，现在纳入不了。先建池，再回来纳入。</span><a class="button sm" href="#settings/pools" onClick={() => env.drawer(null)}>去建池</a></div>}
    <div class="form-grid">
      <label><span>所在池{intake.pool && <span class="src set"> 他加入时选的</span>}</span>
        {real.length ? <select value={poolId} disabled={!!taken} class={taken ? 'ro' : undefined} onChange={(event) => setPoolId(event.currentTarget.value)}>
          {!pool && <option value="">选一个池</option>}{real.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select>
          : <select class="ro" disabled><option>还没有池</option></select>}
        <small>{real.length && intake.pool ? intakeHints.pool : intakePoolHint(intake)}</small></label>
      <div class="pair">
        <label><span>可投入比例<span class="src"> 系统默认</span></span><input type="number" min="10" max="100" step="10" value={pct} readOnly={locked} class={locked ? 'ro' : undefined}
          onInput={(event) => setPct(Number(event.currentTarget.value))}/><small>{intakeHints.pct}</small></label>
        <label><span>入池日<span class="src"> 系统默认：今天</span></span><input type="date" value={joinDate} min={today} readOnly={locked} class={locked ? 'ro' : undefined}
          onInput={(event) => setJoinDate(event.currentTarget.value || today)}/><small>{intakeHints.joinDate}</small></label>
      </div>
      <div class="field"><span class="field-h" id={`intake-roles-${row.id}`}>工具角色</span>
        {editRoles && !taken ? <div class="cbs" role="group" aria-labelledby={`intake-roles-${row.id}`}>{boxes.boxes.map((box) => {
          const on = checked.includes(box.role);
          return <label key={box.role} class={`cb${on !== initial.includes(box.role) ? ' on' : ''}`}><input type="checkbox" checked={on}
            onChange={() => setChecked((now) => on ? now.filter((role) => role !== box.role) : [...now, box.role])}/>{box.role} <span class="n">{box.level} 级</span></label>;
        })}</div> : <><input class="ro" readOnly value={initial.join('、') || '没有工具角色'} aria-labelledby={`intake-roles-${row.id}`}/>
          <small class="ro-why">{roHead || '改工具角色要 5 级。'}{initial.length ? `他加入时自己选的${initial.join('、')}已经生效。` : ''}</small></>}</div>
    </div>
    {!taken && pool && preview && <div class="pv"><div class="pv-h">纳入以后</div><ul>{intakePreview(preview, body, row, pool, today).map((line) => <li key={line}>{line}</li>)}</ul></div>}
    {!real.length && <div class="pv"><div class="pv-h">保持不占池</div><ul>{keepLines(row).map((line) => <li key={line}>{line}</li>)}</ul></div>}
    {error && <p class="alert error" role="alert">{error}</p>}
    <div class="toolbar drawer-footer">{taken ? <><button type="button" onClick={() => env.drawer(null)}>关闭</button>
      <a class="button primary" href="#people/roster" onClick={() => env.drawer(null)}>去名单</a></>
      : own ? <><span class="why">{ownIntakeText(intake.handlers ?? [])}</span><button type="button" onClick={() => env.drawer(null)}>关闭</button></>
      : <><button type="button" onClick={() => env.drawer(null)}>取消</button>
        <button type="button" aria-busy={busy} disabled={busy} onClick={() => void keep()}>保持不占池</button>
        <button type="button" class="primary" aria-busy={busy} disabled={busy || !pool} onClick={() => void join()}>{pool ? `纳入${pool.name}` : '纳入'}</button></>}</div>
  </div>;
}
