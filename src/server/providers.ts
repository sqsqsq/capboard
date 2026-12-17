import { accessSync, constants, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { Person } from '../core/model.ts';
import type { AccountRules } from '../core/role-levels.ts';
import { SQLiteStore } from '../data/sqlite-store.ts';
import type { StoreProvider } from '../data/store.ts';
import { isAccountKey, type IdentityProvider } from './auth.ts';
import type { Clock } from './clock.ts';
import type { Config } from './config.ts';
import { errorTrace } from './ops/log.ts';

export type NoticeKind = 'item-new' | 'assigned' | 'item-accepted' | 'returned' | 'train-changed' | 'miss-risk'
  | 'overload' | 'free-soon' | 'overdue' | 'import-errors' | 'proposal' | 'boarded' | 'not-boarded' | 'card-changed' | 'trial-revoked'
  | 'assign-changed' | 'forced' | 'late-start' | 'delay' | 'cotest-actual' | 'to-board'
  | 'join-request' | 'join-result'
  // 1.1.0（11.4 节）：插件契约不变，没见过的 kind 插件按普通消息发
  | 'intake' | 'intake-done' | 'role-added' | 'train-dates' | 'calendar-ending';

export interface Notifier {
  send(notice: {
    to: Person[];
    kind: NoticeKind;
    title: string;
    body: string;
    link: string;
    /** 由哪条写入引起（通知表的 seq 列，W-20 按它标已读）；不交给插件。 */
    seq?: number | null;
  }): Promise<void>;
}

/** 一次写入要发给一个人的那一条（D-177）：`kinds` 是合进这一条的种类，第一个是标题那一种，发出去的 `kind` 就是它。 */
export interface Notice {
  to: Person;
  kinds: NoticeKind[];
  title: string;
  body: string;
  link: string;
  /** 由哪条写入引起；接口返回的 `notices` 不带。 */
  seq?: number | null;
}

type Log = (event: string, details: Record<string, unknown>) => void;

export interface PluginInfo {
  file: string;
  apiVersion: 2;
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
    return {
      info: { file, apiVersion: 2, identity: !!identity, notify: !!notify },
      identity,
      notify,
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
  try { accessSync(path, constants.W_OK); }
  catch { throw new Error(`数据库不能写：${path} 只读。请检查数据目录的权限`); }
}

/** 打开库：没有就建，比程序旧就先备份再升级（6.9 节）。 */
export async function openStore(path: string, clock: Clock, requireWritable = false,
  roleLevels?: Parameters<typeof SQLiteStore.open>[2],
) {
  if (requireWritable) requireWritableFile(path);
  return SQLiteStore.open(path, clock, roleLevels);
}

/** 自检用：只检查，不建库、不升级（10.4 节，D-182）。库不存在的返回 undefined。 */
export function inspectStore(path: string, clock: Clock) {
  requireWritableFile(path);
  return SQLiteStore.inspect(path, clock);
}

export function createNotifier(store: StoreProvider, clock: Clock, plugin?: Notifier, log?: Log): Notifier {
  return {
    async send({ to, seq, ...notice }) {
      const people = [...new Map(to.map((person) => [person.id, person])).values()];
      const at = clock.now();
      await store.appendNotifications(people.map((person) => ({ ...notice, seq, toId: person.id, at })));
      // 插件的 to 只放名单里的人；还不在名单里的申请人（“账号:{工号}”）只有站内通知（11.4 节，D-166）
      const listed = people.filter((person) => !isAccountKey(person.id));
      if (plugin && listed.length) {
        void setImmediate()
          .then(() => plugin.send({ ...notice, to: structuredClone(listed) }))
          .catch((error: unknown) => {
            log?.('notification-error', { message: errorMessage(error), stack: errorTrace(error), kind: notice.kind, link: notice.link });
          });
      }
    },
  };
}
