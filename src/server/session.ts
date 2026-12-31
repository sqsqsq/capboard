import type { AccountRules } from '../core/role-levels.ts';
import { groupsOn } from '../plan/crew.ts';
import type { Id, Level, State } from '../plan/types.ts';
import type { Call } from './api.ts';
import {
  accountKey, findByEmpNoOrName, identityCookieName, outsiderMessage, selfDeclared, type Account, type IdentityProvider, type LoginMode
} from './auth.ts';
import { readJson, textValue } from './body.ts';
import { ApiError, missing } from './errors.ts';
import { errorTrace } from './ops/log.ts';
import { isAdmin, ownApply } from './people.ts';
import type { Trial } from './start.ts';
import type { World } from './world.ts';
import type { Actor, Writer } from './write.ts';

export interface SessionOptions {
  accounts?: AccountRules;
  identity?: IdentityProvider;
  instance: '正式' | '体验';
  writer: Writer;
  trial?: Trial;
  source?: { forget(): void };
  log?: (event: string, details: Record<string, unknown>) => void;
}

const activePeople = (state: State) => Object.values(state.people).filter((person) => person.active);

/** 写操作要有身份：选人模式 401“尚未选择身份”；统一账号模式没登录 401“请先登录”，不在名单里 403。只看会话，不看请求内容。 */
export function actorOf(call: Pick<Call, 'person' | 'account' | 'level'>, rules?: AccountRules): Actor {
  if (call.person) return { person: call.person, key: call.person.id, name: call.person.name, level: call.level };
  if (call.account) throw new ApiError(403, 'FORBIDDEN', outsiderMessage);
  throw new ApiError(401, 'UNAUTHORIZED', rules ? '请先登录' : '尚未选择身份');
}

/** 怎么登录。插件答不上来的是 `broken`：不能退回选人，网页写明登录服务坏了。 */
function loginModeOf({ identity, log }: Pick<SessionOptions, 'identity' | 'log'>): LoginMode | { kind: 'broken' } {
  try { return (identity ?? selfDeclared).loginMode(); } catch (error) {
    log?.('identity-error', { message: '服务端插件给不出登录方式', stack: errorTrace(error) });
    return { kind: 'broken' };
  }
}

/** 我是谁、怎么登录、还没加入的走到哪一步。 */
export function session(call: Call, options: SessionOptions) {
  const { accounts: rules, instance, trial } = options;
  const { account, person, level, loginError, world: { state, base } } = call;
  const groups = Object.values(state.groups).map(({ id, name, kind }) => ({ id, name, kind }));
  return {
    account: account ?? null,
    me: person?.id ?? null,
    level,
    admin: isAdmin(account, rules),
    apply: rules ? ownApply(state, account?.empNo) : null,
    approveFromLevel: rules?.approveFromLevel ?? null,
    loginMode: loginModeOf(options),
    ...loginError ? { loginError } : {},
    instance,
    mark: base.mark,
    // 能换的起点，和现在是哪个
    ...trial ? { scenes: trial.scenes, scene: base.scene?.id ?? null } : {},
    // 选人的名单、加入时能选的角色和组：这时候页面手上可能还没有别的数据
    ...rules
      ? {}
      : {
        people: activePeople(state).map(
          (person) => ({ id: person.id, name: person.name, roles: person.roles, group: groupsOn(person, state.today).map((id) => state.groups[id].name).join('、') || null })
        )
      },
    ...rules && !person
      ? {
        join: {
          groups,
          roles: Object.entries(state.roleLevels).filter(([role]) => role !== '管理员').map(
            ([role, needs]) => ({ role, level: needs as Level })
          )
        }
      }
      : {},
  };
}

/** 选人模式：选中自己。网页按人员编号，命令行、脚本按工号或姓名。 */
export async function login(call: Call, { identity }: SessionOptions) {
  if (identity) throw new ApiError(403, 'FORBIDDEN', '请通过统一账号登录');
  const body = await readJson(call.request);
  const people = activePeople(call.world.state);
  const id = textValue(body.id, '人员编号');
  const person = id ? people.find((one) => one.id === id) : findByEmpNoOrName(people, textValue(body.user, '身份'));
  if (!person) return missing('人员名单中没有这个人');
  return remember(call, person.id);
}
function remember({ request, response }: Call, id: Id) {
  response.setHeader('Set-Cookie', `${identityCookieName(request)}=${encodeURIComponent(id)}; Path=/; HttpOnly; SameSite=Lax`);
  return { me: id };
}

/** 体验实例换起点：换完就用起点建议的身份看。 */
export async function scene(call: Call, { trial, writer, source, log }: SessionOptions) {
  if (!trial) return missing('接口不存在');
  const id = textValue((await readJson(call.request)).id, '起点编号');
  if (!id || !trial.scenes.some((one) => one.id === id)) return missing('没有这个起点');
  const me = await writer.swap(call.world.base.mark, () => trial.load(id));
  source?.forget();
  log?.('scene', { id });
  return remember(call, me);
}

/** 加入看板、申请角色、撤回。账号只从会话来：请求里写了别人的工号也没用。 */
export async function join(call: Call, { accounts: rules, writer }: SessionOptions) {
  if (!rules) return missing('接口不存在');
  const { account, person } = call;
  if (!account) throw new ApiError(401, 'UNAUTHORIZED', '请先登录');
  const body = await readJson(call.request);
  const actor: Actor = person
    ? actorOf(call)
    : { person: null, key: accountKey(account.empNo), name: account.name ?? textValue(body.name, '姓名') ?? account.empNo, level: 0 };
  const withdraw = call.path[1] === 'withdraw';
  const { name, roles, groupId, reason } = body;
  return writer.act({
    actor,
    client: call.client,
    preview: call.url.searchParams.get('preview') === 'true',
    baseVersion: call.world.version,
    mark: call.world.base.mark,
    ...withdraw
      ? { type: 'apply.withdraw', payload: { empNo: account.empNo } }
      : {
        type: 'apply.submit',
        payload: {
          empNo: account.empNo,
          name: account.name ?? name,
          nameTyped: !account.name,
          roles, groupId, reason,
          approveFrom: rules.approveFromLevel
        }
      },
  });
}

/** 配置 `admins` 里的人第一次来，自动进名单（2.2 节，D-166）。同时来两个请求的，第二个发现已经有了，什么都不做。 */
export async function enrollAdmin(writer: Writer, world: World, account: Account): Promise<void> {
  await writer.act({
    type: 'apply.enroll',
    payload: { empNo: account.empNo, name: account.name ?? account.empNo },
    baseVersion: world.version,
    mark: world.base.mark,
    actor: { person: null, key: accountKey(account.empNo), name: account.name ?? account.empNo, level: 5 },
    client: 'web',
    preview: false,
  });
}
