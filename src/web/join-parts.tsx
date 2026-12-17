// 加入框的“我在哪个组”、审批抽屉的“他选的组”“批了以后”（5.25 节，D-176，原型 v11-join.html）。字在 accounts.ts。
import { useEffect, useState } from 'preact/hooks';
import { approveAfter, approveLead, chosenPool, poolPickHint, poolPicks } from './accounts.ts';
import { send, useResource, type Env } from './index.tsx';

type Data = Record<string, any>;

export function JoinPoolPick({ pools, value, onChange }: { pools?: Data[]; value: string; onChange: (id: string) => void }) {
  return <fieldset class="choice-field"><legend>我在哪个组</legend><div class="choice">{poolPicks(pools).map((pick) =>
    <label key={pick.id || 'none'}><input type="radio" name="pool" checked={value === pick.id} onChange={() => onChange(pick.id)}/><span>{pick.name}</span></label>)}</div>
    <small>{poolPickHint}</small></fieldset>;
}

/** preview：没有重名要选的时候，取批的预览写“批了以后”。 */
export function JoinAfter({ env, row, preview }: { env: Env; row: Data; preview: boolean }) {
  const pools = useResource('/pools', env, true);
  const [result, setResult] = useState<Data>();
  useEffect(() => {
    if (!preview) return;
    let active = true;
    send(`/join/${encodeURIComponent(row.id)}/approve?preview=true`, { baseVersion: env.version }).then((value) => { if (active) setResult(value); }, () => undefined);
    return () => { active = false; };
  }, [row.id, preview]);
  const lines = result ? approveAfter(row, result, pools.value?.pools) : [];
  return <><p class="muted">{approveLead}</p>
    {!row.listed && <p class="sub">他选的组：{chosenPool(row, pools.value?.pools)}</p>}
    {lines.length > 0 && <div class="pv"><div class="pv-h">批了以后</div><ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul></div>}</>;
}
