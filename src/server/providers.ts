import { accessSync, constants, existsSync } from 'node:fs';
import { SQLiteStore } from '../data/sqlite-store.ts';
import type { NewEntry, NewImport, StoreProvider } from '../data/store.ts';
import { selfDeclared, type IdentityProvider } from './auth.ts';
import type { Clock } from './clock.ts';
import type { Config } from './config.ts';

type StoreConnection = StoreProvider & {
  close(): void | Promise<void>;
  resetDemo?(entries: NewEntry[], batch: NewImport): Promise<void>;
};
type OpenStore = (path: string, clock: Clock, requireWritable?: boolean) => Promise<StoreConnection>;

export type NoticeKind = 'item-new' | 'assigned' | 'item-accepted' | 'returned' | 'train-changed' | 'miss-risk'
  | 'overload' | 'free-soon' | 'overdue' | 'import-errors' | 'proposal' | 'boarded' | 'not-boarded' | 'card-changed' | 'trial-revoked';

export interface Notifier {
  send(notice: {
    to: string[];
    kind: NoticeKind;
    title: string;
    body: string;
    link: string;
  }): Promise<void>;
}

type Registry = {
  identity: Record<string, IdentityProvider>;
  store: Record<string, OpenStore>;
  notify: Record<string, (store: StoreProvider, clock: Clock) => Notifier>;
};

const builtIn: Registry = {
  identity: { 'self-declared': selfDeclared },
  store: {
    sqlite: async (path, clock, requireWritable) => {
      if (requireWritable && existsSync(path)) {
        try { accessSync(path, constants.W_OK); }
        catch { throw new Error(`数据库不能写：${path} 只读。请检查数据目录的权限`); }
      }
      return SQLiteStore.open(path, clock);
    },
  },
  notify: {
    'in-app': (store, clock) => ({
      send: ({ to, ...notice }) => {
        const at = clock.now();
        return store.appendNotifications([...new Set(to)].map((toId) => ({ ...notice, toId, at })));
      },
    }),
  },
};

export function selectProviders(config: Pick<Config, 'identityProvider' | 'storeProvider' | 'notifyProvider'>, registry = builtIn) {
  function select<T>(group: Record<string, T>, name: string, kind: string): T {
    if (!Object.hasOwn(group, name)) throw new Error(`${kind}.provider 不支持 ${name}`);
    return group[name];
  }
  return {
    identity: select(registry.identity, config.identityProvider, 'identity'),
    openStore: select(registry.store, config.storeProvider, 'store'),
    createNotifier: select(registry.notify, config.notifyProvider, 'notify'),
  };
}
