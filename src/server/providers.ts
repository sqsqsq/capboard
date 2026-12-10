import { accessSync, constants, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { Person } from '../core/model.ts';
import { SQLiteStore } from '../data/sqlite-store.ts';
import type { StoreProvider } from '../data/store.ts';
import type { IdentityProvider } from './auth.ts';
import type { Clock } from './clock.ts';
import type { Config } from './config.ts';
import { errorTrace } from './ops/log.ts';

export type NoticeKind = 'item-new' | 'assigned' | 'item-accepted' | 'returned' | 'train-changed' | 'miss-risk'
  | 'overload' | 'free-soon' | 'overdue' | 'import-errors' | 'proposal' | 'boarded' | 'not-boarded' | 'card-changed' | 'trial-revoked'
  | 'assign-changed' | 'forced' | 'late-start' | 'delay' | 'cotest-actual' | 'to-board';

export interface Notifier {
  send(notice: {
    to: Person[];
    kind: NoticeKind;
    title: string;
    body: string;
    link: string;
  }): Promise<void>;
}

type Log = (event: string, details: Record<string, unknown>) => void;

export interface PluginInfo {
  file: string;
  apiVersion: 1;
  identity: boolean;
  notify: boolean;
}

interface ServerPlugin {
  info: PluginInfo;
  identity?: IdentityProvider;
  notify?: Notifier;
}

export function loadPlugin(plugin: Config['plugin'], log: Log): ServerPlugin | undefined {
  if (!plugin) return undefined;
  const { file, options } = plugin;
  try {
    if (!existsSync(file)) throw new Error('找不到文件');
    if (extname(file) !== '.cjs') throw new Error('请使用 CommonJS 的 .cjs 文件');
    let exported: unknown;
    try { exported = createRequire(file)(file); }
    catch (error) { throw new Error(`加载报错：${errorMessage(error)}`); }
    const pluginExport = asRecord(exported);
    if (pluginExport?.apiVersion !== 1) {
      throw new Error(`apiVersion 是 ${String(pluginExport?.apiVersion)}，这一版要求 1`);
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
    return {
      info: { file, apiVersion: 1, identity: !!identity, notify: !!notify },
      identity,
      notify,
    };
  } catch (error) {
    throw new Error(`服务端插件 ${file} 不能用：${errorMessage(error)}`);
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function openStore(path: string, clock: Clock, requireWritable = false,
  roleLevels?: Parameters<typeof SQLiteStore.open>[2],
) {
  if (requireWritable && existsSync(path)) {
    try { accessSync(path, constants.W_OK); }
    catch { throw new Error(`数据库不能写：${path} 只读。请检查数据目录的权限`); }
  }
  return SQLiteStore.open(path, clock, roleLevels);
}

export function createNotifier(store: StoreProvider, clock: Clock, plugin?: Notifier, log?: Log): Notifier {
  return {
    async send({ to, ...notice }) {
      const people = [...new Map(to.map((person) => [person.id, person])).values()];
      const at = clock.now();
      await store.appendNotifications(people.map((person) => ({ ...notice, toId: person.id, at })));
      if (plugin) {
        void setImmediate()
          .then(() => plugin.send({ ...notice, to: structuredClone(people) }))
          .catch((error: unknown) => {
            log?.('notification-error', { message: errorMessage(error), stack: errorTrace(error), kind: notice.kind, link: notice.link });
          });
      }
    },
  };
}
