import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Identity, Person } from '../core/model.ts';
import type { AccountRules } from '../core/role-levels.ts';
import { ApiError } from './errors.ts';

/** 公司账号（契约第 2 版，11.2 节）。 */
export interface Account {
  empNo: string;
  name?: string;
}

export type LoginMode = { kind: 'pick-person' } | { kind: 'redirect'; url: string };

/** 服务端插件的身份（契约第 2 版）：只回答“这个请求是哪个公司账号”。 */
export interface IdentityProvider {
  resolve(request: IncomingMessage): Promise<Account | undefined> | Account | undefined;
  loginMode(): LoginMode;
  callback?(request: IncomingMessage, response: ServerResponse): Promise<void>;
}

export function findPerson(people: readonly Person[], token: string | undefined): Person | undefined {
  if (!token) return undefined;
  return people.find((person) => person.id === token || person.empNo === token || person.name === token);
}

/** CLI 的 `--as` 和 `POST /session` 的 `user`：按当前工号或姓名认，不按人员 id（D-166）。 */
export function findByEmpNoOrName(people: readonly Person[], token: string | undefined): Person | undefined {
  if (!token) return undefined;
  return people.find((person) => person.empNo === token) ?? people.find((person) => person.name === token);
}

function decode(value: string): string {
  try { return decodeURIComponent(value); }
  catch { return value; }
}

export function identityCookieName(request: IncomingMessage): string {
  return `capboard_user_${request.socket.localPort}`;
}

/** 选人模式：请求头按当前工号或姓名，网页的 Cookie 按人员 id。 */
export const selfDeclared = {
  loginMode: (): LoginMode => ({ kind: 'pick-person' }),
  resolve(request: IncomingMessage, people: readonly Person[]): Person | undefined {
    const header = request.headers['x-capboard-user'];
    if (typeof header === 'string') return findByEmpNoOrName(people, decode(header));
    const prefix = identityCookieName(request) + '=';
    const cookie = request.headers.cookie?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(prefix));
    const id = cookie ? decode(cookie.slice(prefix.length)) : undefined;
    return id ? people.find((person) => person.id === id) : undefined;
  },
};

export interface Caller {
  who?: Identity;
  account?: Account;
  accounts?: AccountRules;
}

export const outsiderMessage = '你还没加入看板。请先在首页点“加入看板”。';

/** 写操作要有身份：选人模式 401“请先选身份”；统一账号模式没登录 401“请先登录”，不在名单里 403。 */
export function requireIdentity(caller: Caller): Identity {
  if (caller.who) return caller.who;
  if (caller.account) throw new ApiError(403, 'FORBIDDEN', outsiderMessage);
  throw new ApiError(401, 'UNAUTHORIZED', caller.accounts ? '请先登录' : '请先选身份');
}

/** 统一账号模式下还不在名单里的人：写入人、通知收件人记“账号:{工号}”（D-166）。 */
export function accountKey(empNo: string): string {
  return `账号:${empNo}`;
}

export function isAccountKey(id: string): boolean {
  return id.startsWith('账号:');
}

/** 自己的通知：名单里的按人员 id，统一账号模式下不在名单里的按“账号:{工号}”（8.2 节，D-166）。 */
export function inboxKey(caller: Caller): string {
  if (!caller.who && caller.account) return accountKey(caller.account.empNo);
  return requireIdentity(caller).id;
}
