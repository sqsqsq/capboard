import type { Level, RoleLevels } from '../../core/model.ts';
import { effectiveLevel, effectiveRoleLevels, effectiveRoles, toolRoles, updateRoleLevels, type AccountRules } from '../../core/role-levels.ts';
import { requireIdentity } from '../auth.ts';
import { badRequest, invalid } from '../errors.ts';
import { readJson, type RequestContext } from '../http.ts';
import { ensureRequiredLevels, holders, isConfigAdmin, onRoster, requirePermission } from '../permissions.ts';
import type { View } from '../views.ts';
import { fieldChanges, reasonText, writeBase } from '../write.ts';

const levelExamples = ['', '提需求', '操作自己负责的任务', '确认排期、分配、换人、维护各组和名单、改测试人天', '排队、改发布日、正式导入', '改工具角色和对应表'];

/** 改对应表的预览：等级会变的人和“还会怎样”（5.27 节，W-05）。 */
function levelPreview(view: View, next: RoleLevels, rules?: AccountRules) {
  const levelChanges = onRoster(view).map((person) => ({ id: person.id, name: person.name, roles: effectiveRoles(person, rules),
    now: effectiveLevel(person, view.state.roleLevels, rules), after: effectiveLevel(person, next, rules) }))
    .filter(({ now, after }) => now !== after);
  const consequences: string[] = [];
  const crossed = new Set(levelChanges.flatMap(({ now, after }) =>
    Array.from({ length: Math.abs(after - now) }, (_, i) => Math.min(now, after) + i + 1)));
  const later = { ...view, state: { ...view.state, roleLevels: next } };
  for (const level of [...crossed].sort((a, b) => b - a)) {
    consequences.push(`${level} 级的事（${levelExamples[level]}）以后能做的：${holders(later, level as Level, rules).text}${rules ? '，另有配置给的管理员' : ''}。`);
  }
  // 组长降到 3 级以下：待办上写“确认承接要 3 级，可以找 {人}”（5.26 节“首页的组长待办”）。{人}按办理人顺序从第 2 档起：
  // 先列这一类池的经理（测试池是测试经理，开发池、SE 池是开发经理），没有的列第 2 档，第 2 档没人的写配置管理员
  const second = holders(later, 3, rules).people;
  const listed = (names: string[]) => names.length > 5 ? `${names.slice(0, 2).join('、')} 等 ${names.length} 人` : names.join('、');
  for (const change of levelChanges.filter(({ now, after }) => now >= 3 && after < 3)) {
    const pools = [...view.state.pools.values()].map(({ value }) => value).filter((pool) => pool.leader === change.id);
    if (!pools.length) continue;
    const roles = new Set<string>(pools.map((pool) => pool.category === '测试' ? '测试经理' : '开发经理'));
    const others = second.filter((holder) => holder.id !== change.id);
    const managers = others.filter((holder) => effectiveRoles(view.state.people.get(holder.id)!.value, rules).some((role) => roles.has(role)));
    const admins = onRoster(later).filter((person) => isConfigAdmin(person, rules)).map((person) => person.name);
    const who = listed((managers.length ? managers : others).map(({ name }) => name)) || listed(admins) || '配置管理员';
    // 照原型 v11-levels.html：先写他不能再做哪些 3 级的事，再写组长照旧、待办办不了（R-23）
    consequences.push(`${change.name}不能再${levelExamples[3]}；${pools.map((pool) => pool.name).join('、')}的组长照旧是他。`
      + `他首页还看得到需要关注的任务；卡上会写“分配要 3 级，可以找 ${who}”。`);
  }
  if (rules) {
    const before = effectiveRoleLevels(view.state.roleLevels, rules);
    const after = effectiveRoleLevels(next, rules);
    const gate = rules.approveFromLevel;
    for (const role of toolRoles.filter((role) => role !== '管理员')) {
      if (before[role] >= gate && after[role] < gate) consequences.push(`${role}低于加入的审批门槛（${gate} 级）：以后有人申请${role}，提交就生效，不用批。`);
      if (before[role] < gate && after[role] >= gate) consequences.push(`${role}达到加入的审批门槛（${gate} 级）：以后有人申请${role}，要管理员批。`);
    }
  }
  if (levelChanges.length) consequences.push(`这 ${levelChanges.length} 个人打开着的页面会提示刷新；已经做完的事、已经排好的需求都不变。`);
  return { levelChanges, consequences };
}

export async function roleLevelsRoute(ctx: RequestContext) {
  if (ctx.path.length !== 1 || ctx.path[0] !== 'role-levels') return undefined;
  const rules = ctx.accounts;
  if (ctx.request.method === 'GET') {
    if (!rules) return { roleLevels: ctx.view.state.roleLevels };
    // 统一账号模式：管理员固定 5，其余最高 4；另列 admins（在册的带姓名，同 5.27 节列人规则“只列在册的人”）（2.3 节，D-166）
    const people = onRoster(ctx.view);
    return {
      roleLevels: effectiveRoleLevels(ctx.view.state.roleLevels, rules),
      admins: rules.admins.map((empNo) => ({ empNo, name: people.find((person) => person.empNo === empNo)?.name ?? null })),
    };
  }
  if (ctx.request.method !== 'PUT') return undefined;
  const actor = requireIdentity(ctx);
  const body = await readJson(ctx.request);
  const target = { type: 'rolelevel', id: 'default' };
  const saved = await ctx.writer({
    actor, client: ctx.client, baseVersion: writeBase(body), targets: [target], preview: ctx.preview,
    prepare(view) {
      const { state } = view;
      requirePermission(actor, 'roles', '改角色和等级');
      // 原因必填（D-110），但看预览不要求先填，保存时才要（2026-12-17 架构师补定）
      const reason = reasonText(body, !ctx.preview);
      let roleLevels;
      try { roleLevels = updateRoleLevels(body.roleLevels, state.roleLevels); }
      catch (error) { return badRequest((error as Error).message); }
      if (rules) {
        const asked = body.roleLevels as Record<string, number>;
        if (Object.hasOwn(asked, '管理员') && asked.管理员 !== 5) invalid('管理员由配置 admins 给，固定 5 级');
        if (Object.entries(asked).some(([role, level]) => role !== '管理员' && level === 5)) invalid('管理员以外的角色最高 4 级');
      }
      ensureRequiredLevels([...state.people.values()].map(({ value }) => value), roleLevels, rules);
      const payload = fieldChanges(state.roleLevels, roleLevels);
      const drafts = Object.keys(payload).length ? [{ kind: 'rolelevel.set' as const, target, payload, reason }] : [];
      return { drafts, result: { roleLevels: rules ? effectiveRoleLevels(roleLevels, rules) : roleLevels, ...levelPreview(view, roleLevels, rules) } };
    },
  });
  return { ...saved.result, dataVersion: saved.version, notices: saved.notices, impact: saved.impact };
}
