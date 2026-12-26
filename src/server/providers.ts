import { accessSync, constants, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { AccountRules } from '../core/role-levels.ts';
import { SQLiteStore } from '../data/sqlite-store.ts';
import type { Notice, State } from '../plan/types.ts';
import type { IdentityProvider } from './auth.ts';
import type { Clock } from './clock.ts';
import type { Config } from './config.ts';
import { errorTrace } from './ops/log.ts';
import type { SourceProvider } from './source/contract.ts';
import { loadSource } from './source/load.ts';
import type { SourceInfo } from './source/service.ts';
import { toNotification } from './world.ts';

/** 通知插件收到的（契约第 2 版，1.2.0 起没变）。kind 见 notice-kind.ts，没见过的按普通消息发。 */
export interface Notifier {
  send(
    notice: { to: { id: string; name: string; empNo?: string; roles: string[] }[]; kind: string; title: string; body: string; link: string }
  ): Promise<void>;
}
export type SendNotices = (state: State, notices: readonly Notice[], type: string) => void;

type Log = (event: string, details: Record<string, unknown>) => void;

export interface PluginInfo {
  file: string;
  apiVersion: 2;
  identity: boolean;
  notify: boolean;
  /** 只读来源；没写的没有，写了用不了的带着原因。 */
  source?: SourceInfo;
}

export interface ServerPlugin {
  info: PluginInfo;
  identity?: IdentityProvider;
  notify?: Notifier;
  source?: SourceProvider;
}

export function loadPlugin(plugin: Config['plugin'], log: Log): ServerPlugin | undefined {
  if (!plugin) return undefined;
  const { file, options } = plugin;
  try {
    if (!existsSync(file)) throw new Error('找不到文件');
    if (extname(file) !== '.cjs') throw new Error('请使用 CommonJS 的 .cjs 文件');
    let exported: unknown;
    try {
      exported = createRequire(file)(file);
    } catch (error) {
      throw new Error(`加载报错：${errorMessage(error)}`);
    }
    const pluginExport = asRecord(exported);
    if (pluginExport?.apiVersion !== 2) {
      throw new Error(`apiVersion 是 ${String(pluginExport?.apiVersion)}，这一版要求 2`);
    }
    const ctx = { log };
    const provider = <T>(key: 'identity' | 'notify', label: string, methods: string[]): T | undefined => {
      if (!(key in pluginExport)) return undefined;
      const factory = pluginExport[key];
      if (typeof factory !== 'function') throw new Error(`${key} 不是函数`);
      const value = asRecord(factory.call(exported, options, ctx));
      for (const method of methods) {
        if (typeof value?.[method] !== 'function') throw new Error(`${label}缺 ${method}`);
      }
      return value as T;
    };
    const identity = provider<IdentityProvider>('identity', '身份', ['resolve', 'loginMode']);
    if (identity && 'callback' in identity && typeof identity.callback !== 'function') {
      throw new Error('身份的 callback 不是函数');
    }
    const notify = provider<Notifier>('notify', '通知', ['send']);
    const { source, info: sourceInfo } = loadSource(pluginExport, options, ctx);
    return {
      info: { file, apiVersion: 2, identity: !!identity, notify: !!notify, ...sourceInfo ? { source: sourceInfo } : {} },
      identity, notify, source,
    };
  } catch (error) {
    throw new Error(`服务端插件 ${file} 不能用：${errorMessage(error)}`);
  }
}

/** `admins` 和插件身份要成对：接了统一账号必须配 admins，配了 admins 必须有插件身份（10.2 节，D-166）。 */
export function accountRules(config: Pick<Config, 'admins' | 'approveFromLevel'>, plugin?: ServerPlugin): AccountRules | undefined {
  const admins = config.admins ?? [];
  if (plugin?.identity) {
    if (!admins.length) throw new Error('接了统一账号必须配 admins（管理员的工号）');
    return { admins, approveFromLevel: config.approveFromLevel };
  }
  if (admins.length) {
    throw new Error('配了 admins，却没有服务端插件提供身份。admins 只在接了统一账号时用，选人模式的管理员取人员表的工具角色');
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requireWritableFile(path: string): void {
  if (!existsSync(path)) return;
  try {
    accessSync(path, constants.W_OK);
  } catch {
    throw new Error(`数据库不能写：${path} 只读。请检查数据目录的权限`);
  }
}

/** 自检用：只检查，不建库、不升级（10.4 节，D-182）。库不存在的返回 undefined。 */
export function inspectStore(path: string, clock: Clock) {
  requireWritableFile(path);
  return SQLiteStore.inspect(path, clock);
}

/** 落库以后再告诉插件，不等它；发不出去只记日志，不影响已经保存的。 */
export function noticeSender(plugin: Notifier | undefined, log?: Log): SendNotices | undefined {
  if (!plugin) return undefined;
  return (state, notices, type) =>
    void setImmediate().then(() => Promise.all(
      notices.map(async (notice) => {
        const person = state.people[notice.to];
        if (!person) return;
        const { kind, title, body, link } = toNotification(notice, type, '', state);
        const { id, name, empNo, roles } = person;
        try {
          await plugin.send({ to: [{ id, name, empNo, roles: [...roles] }], kind, title, body, link });
        } catch (error) {
          log?.('notification-error', { message: errorMessage(error), stack: errorTrace(error), kind, link });
        }
      })
    ));
}
