import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Person } from '../core/model.ts';
import { ApiError } from './errors.ts';

export interface IdentityProvider {
  resolve(request: IncomingMessage, people: Person[]): Promise<Person | undefined>;
  loginMode(): { kind: 'pick-person' } | { kind: 'redirect'; url: string };
  callback?(request: IncomingMessage, response: ServerResponse, people: Person[]): Promise<void>;
}

export function findPerson(people: readonly Person[], token: string | undefined): Person | undefined {
  if (!token) return undefined;
  return people.find((person) => person.id === token || person.empNo === token || person.name === token);
}

function decode(value: string): string {
  try { return decodeURIComponent(value); }
  catch { return value; }
}

export function identityCookieName(request: IncomingMessage): string {
  return `capboard_user_${request.socket.localPort}`;
}

export const selfDeclared: IdentityProvider = {
  loginMode: () => ({ kind: 'pick-person' }),
  async resolve(request, people) {
    const header = request.headers['x-capboard-user'];
    if (typeof header === 'string') return findPerson(people, decode(header));
    const prefix = identityCookieName(request) + '=';
    const cookie = request.headers.cookie?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(prefix));
    return findPerson(people, cookie ? decode(cookie.slice(prefix.length)) : undefined);
  },
};

export function requireIdentity<T extends Person>(person: T | undefined): T {
  if (!person) throw new ApiError(401, 'UNAUTHORIZED', '请先选身份');
  return person;
}
