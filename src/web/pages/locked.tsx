// 等级不够、整页都改不了的时候，在下面写一句：要几级、现在几级、名单里找谁。按钮就不摆了。
import { act as core, levelOf } from '../../plan/act.ts';
import { sp } from '../../plan/say.ts';
import { act, store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';

/** 能找谁：本组组长够得着就写组长，不然写名单里等级够的头两位 */
export function helpers(need: number): string {
  const { people, groups, roleLevels } = store.state, me = store.me();
  const lead = people[(me.groupId && groups[me.groupId].leadId) || ''];
  if (lead?.active && lead.id !== me.id && levelOf(lead, roleLevels) >= need) return `可联系${lead.name}`;
  // 等级刚好够的排前面，不动不动就找管理员
  const able = Object.values(people)
    .filter((person) => person.active && levelOf(person, roleLevels) >= need)
    .sort((a, b) => levelOf(a, roleLevels) - levelOf(b, roleLevels));
  return able.length ? `可联系${able.slice(0, 2).map(({ name }) => name).join('、')}${able.length > 2 ? `等 ${able.length} 人` : ''}` : '';
}

/** 不是等级的事（没进来、在看过去），由外壳统一说，这里不出 */
export function Locked({ type, what }: { type: string; what: string }) {
  if (act.can(type, {}).code !== 'level') return null;
  const { reason, need } = core.can(type, {});
  return <p class="team-foot cap r">{U.icon('lock', 12)}{sp([`${what}${reason}`, helpers(need)].filter(Boolean).join('。'))}</p>;
}
