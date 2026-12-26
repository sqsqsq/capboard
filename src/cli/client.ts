import { sameMajor, VERSION } from '../version.ts';

/** 服务端回答里命令行要看的几样。 */
export interface VersionInfo { version?: string; instance: string; schemaVersion: number; nodeMajor: number }
export interface Health {
  readable: boolean;
  writable: boolean;
  schemaVersion: number;
  timezone: string;
  nodeVersion: string;
  detail: string;
  nodeWarning?: string;
}
interface Change { key: string; before?: unknown; after?: { name?: string } | null }
interface State { version: number; today: string; state?: { people: object }; changes?: Change[] }
interface Saved { version: number; changes: Change[]; receipt?: { title: string } }
/** 导入预览和导入的回答。 */
export interface Imported {
  counts: Record<string, { added: number; updated: number; skipped: number; unread?: true }>;
  errors: number;
  warnings: number;
  canConfirm: boolean;
  changed: boolean;
  dataVersion: number;
  importId?: number;
}

export class CliError extends Error {
  readonly code: number;
  /** 服务端返回的 HTTP 状态；不是服务端拒绝的没有。 */
  readonly status?: number;
  constructor(code: number, message: string, status?: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function client({ server, user }: { server: string; user?: string }) {
  const root = `${server.replace(/\/+$/, '')}/api`;
  const base = `${root}/v2`;
  /** 服务端说的这是哪一份数据，后面的请求照样带回去：中途整库换过，就不会存进新的那份。 */
  let mark = '';
  const headers = { 'X-Capboard-Client': 'cli', ...(user ? { 'X-Capboard-User': encodeURIComponent(user) } : {}) };
  async function raw(path: string, init?: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(path.startsWith('/v1/') ? root + path : base + path, {
        ...init,
        signal: AbortSignal.timeout(15000),
        headers: { ...headers, ...mark && { 'X-Capboard-Data': mark }, ...init?.headers }
      });
    } catch (error) {
      const cause = error instanceof Error ? (error.cause as Error | undefined)?.message ?? error.message : String(error);
      throw new CliError(3, `连不上 ${server}：${cause}。请确认服务已启动，或检查 --server、CAPBOARD_SERVER、.capboard.json`);
    }
    mark ||= response.headers.get('x-capboard-data') ?? '';
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
      throw new CliError(
        [401, 403].includes(response.status) ? 4 : 2,
        body.error?.message ?? `${path} 返回 HTTP ${response.status}`,
        response.status
      );
    }
    return response;
  }
  async function get<T>(path: string): Promise<T> { return (await raw(path)).json(); }
  async function post(path: string, body: object): Promise<Saved> {
    return (await raw(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  }
  /** 先校验（不给 save），再导入。 */
  async function upload(bytes: Uint8Array, name: string, save?: { baseVersion: number; reason: string }): Promise<Imported> {
    const query = new URLSearchParams({ name, ...save ? { baseVersion: String(save.baseVersion), reason: save.reason } : {} });
    return (await raw(`/import/${save ? 'apply' : 'check'}?${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(bytes)
    })).json();
  }
  async function compatible(): Promise<VersionInfo> {
    // 问旧路径：1.x 的服务也答得上来，才说得清版本不同
    const info = await get<VersionInfo>('/v1/version');
    if (!sameMajor(VERSION, info.version)) {
      throw new CliError(3, `CLI 版本 ${VERSION}，服务端版本 ${info.version ?? '未知'}，第一段不同，不兼容。请从 ${root}/v1/downloads/cli 更新`);
    }
    return info;
  }
  return { get, post, upload, raw, compatible };
}

/** 冒烟：正式实例只读 4 项；体验实例再办一次真的操作，看保存、增量和冲突对不对。 */
export async function smoke(connection: ReturnType<typeof client>, version: VersionInfo): Promise<{ passed: number; instance: string }> {
  let passed = 0;
  function check(path: string, expected: string, predicate: unknown, actual: unknown): void {
    if (!predicate) throw new CliError(2, `${path}：期望${expected}，实际 ${JSON.stringify(actual)}`);
    passed++;
  }
  const health = await connection.get<Health>('/health');
  check(
    '/health', '数据库可读写、库结构版本和时区正确，返回 Node.js 版本',
    health.readable
      && health.writable
      && health.schemaVersion === version.schemaVersion
      && health.timezone === 'Asia/Shanghai'
      && typeof health.nodeVersion === 'string'
      && health.nodeVersion.length > 0,
    health
  );
  const whole = await connection.get<State>('/state');
  check('/state', '返回当天的全部数据', whole.state && /^\d{4}-\d{2}-\d{2}$/.test(whole.today) && whole.version >= 1, Object.keys(whole));
  const audit = await connection.get<{ rows: unknown; total: number }>('/audit');
  check('/audit', '返回改动记录', Array.isArray(audit.rows) && Number.isInteger(audit.total), audit.total);
  const exported = await connection.raw('/export');
  const preview = await connection.upload(new Uint8Array(await exported.arrayBuffer()), 'capboard-export.xlsx');
  // 刚装好的空库还没有人，确认导入必然被“没有管理员”拦着，只看有没有改动
  const importable = preview.canConfirm || !Object.keys(whole.state?.people ?? {}).length;
  check('/export → /import/check', '导出的文件原样导入没有改动', importable && !preview.changed, preview);
  if (version.instance !== '体验') return { passed, instance: version.instance };

  const demand = { name: `冒烟 ${whole.version}`, desc: '发布前验证', noTrain: true, contents: [{ name: `冒烟 ${whole.version}`, targets: [] }] };
  const tried = await connection.post('/act/demand.create?preview=true', { baseVersion: whole.version, payload: demand });
  check(
    '/act/demand.create?preview=true', '能预览，不保存',
    tried.changes.length > 0 && (await connection.get<State>('/state')).version === whole.version,
    tried
  );
  const saved = await connection.post('/act/demand.create', { baseVersion: whole.version, payload: demand });
  check('/act/demand.create', '保存成功，版本加 1', saved.version === whole.version + 1 && !!saved.receipt?.title, saved);
  const more = await connection.get<State>(`/state?since=${whole.version}`);
  const key = saved.changes.find((change) => change.key.startsWith('demands/') && change.after?.name === demand.name)?.key;
  check(
    '/state?since=', '增量里有刚提的需求',
    key && more.version === saved.version && JSON.stringify(more.changes) === JSON.stringify(saved.changes),
    more
  );
  const demandId = key?.slice('demands/'.length);
  await connection.post('/act/demand.edit', { baseVersion: saved.version, payload: { demandId, name: demand.name, desc: '第一次修改' } });
  const late = await connection
    .post('/act/demand.edit', { baseVersion: saved.version, payload: { demandId, name: demand.name, desc: '第二次修改' } })
    .then(() => null, (error: unknown) => error);
  check('/act/demand.edit', '两个人改同一条，后保存的被拦下', late instanceof CliError && late.status === 409, String(late));
  return { passed, instance: version.instance };
}
