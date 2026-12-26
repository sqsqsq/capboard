import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Person } from '../plan/types.ts';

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

/** CLI 的 `--as` 和登录的 `user`：按当前工号或姓名认，不按人员编号（D-166）。 */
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

/** 选人模式：请求头按当前工号或姓名，网页的 Cookie 按人员编号。停用了的要重新选。 */
export const selfDeclared = {
  loginMode: (): LoginMode => ({ kind: 'pick-person' }),
  resolve(request: IncomingMessage, all: readonly Person[]): Person | undefined {
    const people = all.filter((person) => person.active);
    const header = request.headers['x-capboard-user'];
    if (typeof header === 'string') return findByEmpNoOrName(people, decode(header));
    const prefix = identityCookieName(request) + '=';
    const cookie = request.headers.cookie?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(prefix));
    const id = cookie ? decode(cookie.slice(prefix.length)) : undefined;
    return id ? people.find((person) => person.id === id) : undefined;
  },
};

/** 插件 `resolve` 的返回要是 `{ empNo: 非空字符串, name? }`；姓名空的当没给（11.2 节）。 */
export function accountOf(value: unknown): Account | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { empNo, name } = value as Record<string, unknown>;
  if (typeof empNo !== 'string' || !empNo.trim()) return undefined;
  return typeof name === 'string' && name.trim() ? { empNo, name: name.trim() } : { empNo };
}

export const outsiderMessage = '尚未加入看板，请先在工作台选择“加入看板”';

/** 统一账号模式下还不在名单里的人：写入人记“账号:{工号}”（D-166）。 */
export const accountKey = (empNo: string): string => `账号:${empNo}`;
