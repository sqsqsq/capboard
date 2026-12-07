import { VERSION } from '../version.ts';

type Json = Record<string, any>;

export class CliError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export function client({ server, user }: { server: string; user?: string }) {
  const base = `${server.replace(/\/+$/, '')}/api/v1`;
  const headers = { 'X-Capboard-Client': 'cli', ...(user ? { 'X-Capboard-User': encodeURIComponent(user) } : {}) };
  async function raw(path: string, init?: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(base + path, { ...init, signal: AbortSignal.timeout(15000), headers: { ...headers, ...init?.headers } });
    } catch (error) {
      const cause = error instanceof Error ? (error.cause as Error | undefined)?.message ?? error.message : String(error);
      throw new CliError(3, `连不上 ${server}：${cause}。请确认服务已启动，或检查 --server、CAPBOARD_SERVER、.capboard.json`);
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as Json;
      throw new CliError([401, 403].includes(response.status) ? 4 : 2, body.error?.message ?? `${path} 返回 HTTP ${response.status}`);
    }
    return response;
  }
  async function get(path: string): Promise<Json> { return (await raw(path)).json(); }
  async function post(path: string, body: Json): Promise<Json> {
    return (await raw(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  }
  async function upload(bytes: Uint8Array, name: string, force?: { baseVersion: number; reason: string }): Promise<Json> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)]), name);
    if (force) { form.append('baseVersion', String(force.baseVersion)); form.append('reason', force.reason); }
    return (await raw(`/imports${force ? '' : '?dryRun=true'}`, { method: 'POST', body: form })).json();
  }
  async function compatible(): Promise<Json> {
    const info = await get('/version');
    const min = info.cliVersion?.min;
    const max = info.cliVersion?.max;
    if (typeof min !== 'string' || typeof max !== 'string' || compare(VERSION, min) < 0 || compare(VERSION, max) > 0) {
      throw new CliError(3, `CLI 版本 ${VERSION}，服务端要求 ${min ?? '未知'}～${max ?? '未知'}，请从 ${base}/downloads/cli 更新`);
    }
    return info;
  }
  return { get, post, upload, raw, compatible };
}

function compare(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

export async function smoke(connection: ReturnType<typeof client>, version: Json): Promise<{ passed: number; instance: string }> {
  function check(path: string, expected: string, predicate: unknown, actual: unknown): void {
    if (!predicate) throw new CliError(2, `${path}：期望${expected}，实际 ${JSON.stringify(actual)}`);
  }
  const isDemo = version.instance === '体验';
  const health = await connection.get('/health');
  check('/health', '数据库可读写、库结构版本和时区正确，返回 Node.js 版本', health.readable && health.writable
    && health.schemaVersion === version.schemaVersion && health.timezone === 'Asia/Shanghai'
    && typeof health.nodeVersion === 'string' && health.nodeVersion.length > 0, health);
  const overview = await connection.get('/overview');
  check('/overview', '返回 12 个班次（含不发车）', overview.trains?.length === 12, overview.trains?.length);
  if (isDemo) {
    const march = overview.trains.find((train: Json) => train.train === '27.03')?.capacity?.开发;
    check('/overview', '27.03 开发空余 27，每天至少 3 人，全程空闲开发 6、7、8',
      march?.free === 27 && march?.minimum === 3 && JSON.stringify(march?.alwaysFree) === JSON.stringify(['开发 6', '开发 7', '开发 8']),
      march && [march.free, march.minimum, march.alwaysFree]);
    for (const [start, finish, train] of [['2027-03-04', '2027-03-15', '27.03'], ['2027-03-05', '2027-03-23', '27.04']]) {
      const trial = await connection.post('/trials', {
        dev: { people: 3, daysEach: 5 }, test: { people: 1, daysEach: 3 }, earliestStart: start, variants: false,
      });
      check('/trials', `${finish} 完成，上 ${train}`, trial.result?.finish === finish && trial.result?.train === train, trial.result);
    }
  }
  const exported = await connection.raw('/downloads/export');
  const preview = await connection.upload(new Uint8Array(await exported.arrayBuffer()), 'capboard-export.xlsx');
  check('/downloads/export → /imports?dryRun=true', '各表新增 0、更新 0',
    preview.counts && Object.values(preview.counts).every((value: any) => value.added === 0 && value.updated === 0)
    && (!isDemo || preview.errors === 0), preview.counts);
  if (isDemo) {
    const accepted = await connection.post('/items/SW-0006/accept', {
      baseVersion: version.dataVersion, startDate: '2027-03-04', committedTrain: '27.03', reason: '体验实例冒烟',
    });
    const result = accepted.impact?.trains?.find((train: Json) => train.train === '27.03');
    check('/items/SW-0006/accept', '开发空余 27 → 3', result?.devFree?.[0] === 27 && result?.devFree?.[1] === 3, result);
    const item = await connection.get('/items/SW-0006');
    check('/items/SW-0006', '已接纳、承诺 27.03', item.status === '已接纳' && item.committedTrain === '27.03', [item.status, item.committedTrain]);
  }
  return { passed: isDemo ? 8 : 4, instance: version.instance };
}
