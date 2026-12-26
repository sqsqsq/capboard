import type { AccountRules } from '../core/role-levels.ts';
import { levelOf } from '../plan/act.ts';
import { within } from '../plan/ctx.ts';
import type { Apply, Level, Person, State } from '../plan/types.ts';
import type { Account } from './auth.ts';

/** 等级只有核心一种算法；停用的是 0 级。 */
export const levelIn = (state: State, person: Person | null | undefined): Level =>
  person ? within({ state, me: null }, () => levelOf(person)) as Level : 0;

/** 名单里够这一级的人，正好够的排前面：没权限时告诉人找谁。 */
export function holders(state: State, need: number): { id: string; name: string; level: Level }[] {
  return Object.values(state.people)
    .filter(({ leaveOn }) => !leaveOn || leaveOn >= state.today)
    .map((person) => ({ id: person.id, name: person.name, level: levelIn(state, person) }))
    .filter(({ level }) => level >= need)
    .sort((a, b) => a.level - b.level);
}

/** 本人等批的申请，或最近一条被驳回的；批了、撤回了就没有。 */
export function ownApply(state: State, empNo: string | undefined): Apply | null {
  const last = empNo ? Object.values(state.applies).filter((apply) => apply.empNo === empNo).at(-1) : undefined;
  return last && (last.status === '待批' || last.status === '已驳回') ? last : null;
}

export const isAdmin = (account: Account | undefined, rules: AccountRules | undefined) =>
  !!account && !!rules?.admins.includes(account.empNo);
