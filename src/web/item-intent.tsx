// 需求详情承接行上的零件（5.31、5.32 节）：不到 3 级的块头、行上的“确认”“改剩余天数”、没开工的说明。
import { unified } from './accounts.ts';
import { LevelButton, useResource, type Env } from './index.tsx';
import { IntentConfirmDrawer } from './intent-confirm.tsx';
import { intentHead, intentsOf } from './intent-view.ts';
import { RemainingDrawer } from './remaining-drawer.tsx';
import { notStartedNote } from './remaining-view.ts';
import { gateLine, type Permissions } from './roster-view.ts';
import { followLine } from './v2-view.ts';

type Data = Record<string, any>;

const live = (item: Data) => item.decision === '已接纳' && !['已完成', '已取消', '已发布'].includes(item.status);

/** 不到 3 级、这条需求有意向时的块头：“确认承接要 3 级：……下面 N 段意向一个人都没指定，算池的组长的。你现在 2 级。” */
export function ItemIntentHead({ env, item }: { env: Env; item: Data }) {
  const table = useResource('/permissions', env, true).value as Permissions | undefined;
  const me = env.actor?.level;
  if (!table || me === undefined || me >= 3 || !live(item) || !intentsOf(item.assignments ?? []).length) return null;
  return <p class="perm">{intentHead(gateLine(table, [{ what: '确认承接', level: 3 }], me, unified(env.session)), item.assignments)}</p>;
}

/** 行上的按钮：意向的“确认”（3 级）；已开工没做完的“改剩余天数”（本人 2 级，代改 3 级，D-170）。 */
export function RowExtras({ env, row, item, ended }: { env: Env; row: Data; item: Data; ended: boolean }) {
  if (env.asOf || ended) return null;
  if (!row.confirmed) return live(item) && intentsOf([row]).length
    ? <LevelButton env={env} level={3} action={(active) => active.drawer(<IntentConfirmDrawer env={active} item={item} focus={row.id}/>)}>确认</LevelButton> : null;
  if (!row.actualStart || row.forecast?.finished || row.phase === '配合测试') return null;
  return <LevelButton env={env} level={env.actor?.id === row.owner || !env.actor ? 2 : 3}
    action={(active) => active.drawer(<RemainingDrawer env={active} row={row} item={item}/>)}>改剩余天数</LevelButton>;
}

/** 没开工的承接（5.32 节，H-44）：自己名下的行下面写为什么没有“改剩余天数”。 */
export function NotStartedNote({ env, row, rows = [] }: { env: Env; row: Data; rows?: Data[] }) {
  const pools = useResource('/pools', env, true);
  const me = env.actor;
  if (!me || env.asOf || !row.confirmed || row.actualStart || row.cancelledOn || row.forecast?.finished || row.phase === '配合测试') return null;
  if (row.owner !== me.id && !(row.named ?? []).includes(me.id)) return null;
  const leader = pools.value?.pools?.find((pool: Data) => pool.id === row.poolId)?.leaderName;
  const [head, ...rest] = notStartedNote(me.level, leader, followLine(row, rows));
  return <div class="why-box num"><b>{head}</b><ul>{rest.map((line) => <li key={line}>{line}</li>)}</ul></div>;
}
