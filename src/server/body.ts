import type { IncomingMessage } from 'node:http';
import { validDate } from '../core/calendar.ts';
import { ApiError, badRequest, invalid } from './errors.ts';

export type Body = Record<string, unknown>;

export async function readBody(request: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      request.resume();
      throw new ApiError(413, 'TOO_LARGE', '内容过大，未保存');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** 上传的一份文件，正文就是它原来的字节。别的网站的表单发不了这种类型，浏览器要先问过才放。 */
export function readFile(request: IncomingMessage, megabytes: number): Promise<Buffer> {
  if (!/^application\/octet-stream\b/i.test(request.headers['content-type'] ?? '')) return badRequest('请用 application/octet-stream 上传文件');
  return readBody(request, megabytes * 1024 * 1024);
}

const MAX_DEPTH = 12, MAX_NODES = 20_000, MAX_TEXT = 20_000;
/** 核心把编号当表的键去查：这些名字每个对象上都有，查得到却不是记录，会绕过“编号不存在”的检查。 */
const builtin = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype']);

/** 从外面来的内容先过这一道：太深、太大、带着对象自带的名字，都不往里走。 */
export function clean(value: unknown): void {
  let nodes = 0;
  const walk = (one: unknown, depth: number): void => {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) badRequest('内容太多或层数太深');
    if (typeof one === 'string') {
      if (one.length > MAX_TEXT) badRequest(`一项内容最多 ${MAX_TEXT} 个字`);
      if (builtin.has(one)) badRequest('内容里有不能用的名字');
    } else if (one && typeof one === 'object') {
      for (const [key, item] of Object.entries(one)) {
        if (builtin.has(key)) badRequest('内容里有不能用的名字');
        walk(item, depth + 1);
      }
    }
  };
  walk(value, 0);
}

export async function readJson(request: IncomingMessage): Promise<Body> {
  // 别的网站用表单、纯文本、空内容能直接发过来，JSON 不行：要浏览器先问过才放
  if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) return badRequest('请用 application/json 提交');
  const raw = await readBody(request, 1024 * 1024);
  if (!raw.length) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    return badRequest('请求体不是有效的 JSON');
  }
  clean(parsed);
  return object(parsed, '请求体');
}

export function object(value: unknown, name: string): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return badRequest(`${name}必须是对象`);
  return value as Body;
}

export function textValue(value: unknown, name: string): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string') return badRequest(`${name}必须是文字`);
  return value.trim() || undefined;
}

export function dateValue(value: unknown, name: string): string | undefined {
  const date = textValue(value, name);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return badRequest(`${name}请写成 YYYY-MM-DD`);
  if (date && !validDate(date)) return invalid(`${name}不是有效日期`);
  return date;
}

/** 版本号一类的非负整数；没给是 undefined。 */
export function countValue(value: unknown, name: string): number | undefined {
  if (value == null) return undefined;
  const count = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return badRequest(`${name} 必须是非负整数`);
  return count;
}
