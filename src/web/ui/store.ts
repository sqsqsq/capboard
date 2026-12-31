// 页面从这里拿当前数据、身份、保存和来源查询。数据都从服务端来，页面不碰地址。
import { useEffect, useState } from 'preact/hooks';
import { act as core, levelOf } from '../../plan/act.ts';
import { groupsFrom } from '../../plan/crew.ts';
import { meNow, now, stateNow } from '../../plan/ctx.ts';
import { pull as asked, type AskComp, type AskRefresh, type AskRR, type AskVersions } from '../../plan/source.ts';
import type { OpName, Payload, TypedAct } from '../../plan/ops.ts';
import type { Form, Id, Preview } from '../../plan/types.ts';
import { ask, call, commit as send, Failed, filling, mark, on, pastDay, readNotices, redraw, version, wantLogs, type Outcome } from '../client.ts';

export const store = {
  get state() { return stateNow(); },
  on,
  read: readNotices,
  person: meNow,
  today: () => stateNow().today,
  logs: () => now().logs ?? [],
  /** 停用过的那几天，人力记录还在后台补：那几天写“正在整理”，不当成没有数据。没有要补的是 null */
  filling,
  /** 没进来的人编号是空串、没有角色、0 级 */
  me: () => {
    const p = meNow()!, { roleLevels, groups, today } = stateNow(), homes = p.id ? groupsFrom(p, today) : [];
    return {
      id: p.id,
      name: p.name,
      roles: [...p.roles],
      level: levelOf(p, roleLevels),
      groupIds: homes,
      group: homes.map((g) => groups[g].name).join('、')
    };
  },
};

/** 现在什么都不能改的原因：正在看过去，或者还没进来。能改是 null */
export const stopped = (): { ok: false; reason: string; need: number; code: 'past' | 'me' } | null =>
  pastDay() ? { ok: false, reason: '正在查看过去的数据，只能查看。返回今天后可操作', need: 0, code: 'past' }
    : meNow()?.id ? null
    : { ok: false, reason: '请先选择身份或登录', need: 0, code: 'me' };

type May = { ok: boolean; reason: string; code?: string };
/** 名字写死、核心填了字段表的操作：参数、预填、预览都按那种操作查 */
interface Known extends Omit<TypedAct, 'can'> {
  can<K extends OpName>(type: K, payload: Payload<K>): May;
  commit<K extends OpName>(type: K, payload: Payload<K>, base?: number): Promise<Outcome>;
}
/** 名字是变量的（按钮、抽屉），和字段表还没填的：按宽的来。填了表的写错参数，不会从这里漏过去 */
type Rest<K> = K & (K extends OpName ? never : K);
interface Loose {
  name<K extends string>(type: Rest<K>, payload?: object): string;
  can<K extends string>(type: Rest<K>, payload?: object): May;
  form<K extends string>(type: Rest<K>, payload?: object): Form;
  preview<K extends string>(type: Rest<K>, payload?: object): Preview;
  commit<K extends string>(type: Rest<K>, payload?: object, base?: number): Promise<Outcome>;
}

/** 保存成了、登记了新版本的，接着在后台核实。不等它，页面照常用 */
const commit = async (type: string, payload: Record<string, unknown> = {}, base?: number): Promise<Outcome> => {
  const r = await send(type, payload, base);
  if (r.ok && r.receipt.toCheck?.length) void checks.add(r.receipt.toCheck);
  return r;
};
/** 核实的队：每批 8 个，查完一批存一批。换了身份、换了一份数据就停 */
let stopCheck: AbortController | null = null, waiting: Id[] = [];
export const checks = {
  /** 正在核实：一共几个、查完几个 */
  now: null as { all: number; done: number } | null,
  /** 上次没查成的 */
  lost: [] as Id[],
  wrong: '',
  stop(): void {
    waiting = [];
    stopCheck?.abort();
  },
  async add(ids: readonly Id[]): Promise<void> {
    const fresh = ids.filter((id) => !waiting.includes(id) && stateNow().versions[id]), run = checks.now;
    if (!fresh.length) return;
    waiting.push(...fresh);
    checks.lost = checks.lost.filter((id) => !fresh.includes(id));
    if (run) {
      run.all += fresh.length;
      return redraw();
    }
    const at = `${meNow()?.id}|${mark()}`, state: { all: number; done: number } = checks.now = { all: fresh.length, done: 0 }, stop = stopCheck = new AbortController();
    checks.wrong = '';
    redraw();
    try {
      while (waiting.length && at === `${meNow()?.id}|${mark()}` && !stopped()) {
        const part = waiting.splice(0, 8), alive = part.filter((id) => stateNow().versions[id]);
        const got = alive.length ? await pull.check(alive, stop.signal) : null;
        if (stop.signal.aborted) break;
        const saved = got && await send('ver.check', { pullId: got.id });
        const lost = alive.filter((id) => ['没连上', '没权限'].includes(stateNow().versions[id]?.miss?.why ?? '') || (saved && !saved.ok));
        checks.lost.push(...lost);
        state.done += part.length;
        // 平台整个连不上，后面的不再一批批去碰
        if (got?.result === '没连上') {
          checks.lost.push(...waiting);
          break;
        }
        redraw();
      }
    } catch (error) {
      if (!stop.signal.aborted) checks.wrong = error instanceof Failed ? error.message : '核实中断，请稍后重试';
      checks.lost.push(...waiting);
    } finally {
      waiting = [];
      checks.now = null;
      redraw();
    }
  }
};

/** 核心的 act，加上保存。commit 是异步的，不抛错，成没成都在返回值里 */
export const act = {
  ...core,
  can: (type: string, payload?: object): { ok: boolean; reason: string; code?: string } => stopped() ?? core.can(type, payload),
  commit,
} as Known & Loose;

type Stop = AbortSignal;
/** 从来源查。都是异步的，慢的要几十秒，stop 用来取消；查过的用 get 当场拿 */
export const pull = {
  get: (id: string) => asked.get(id),
  rr: (no: string, { demandId }: Pick<AskRR, 'demandId'> = {}, stop?: Stop) => ask('rr', { no, demandId }, stop),
  versions: ({ shiftId, versionIds, refs }: AskVersions, stop?: Stop) => ask('versions', { shiftId, versionIds, refs }, stop),
  comps: (text: string, stop?: Stop) => ask('components', { text }, stop),
  vers: (list: readonly AskComp[], stop?: Stop) => ask('component-versions', { components: list }, stop),
  refresh: ({ scope = 'all', id }: AskRefresh = {}, resume = false, stop?: Stop) => ask('refresh', { scope, id, resume }, stop),
  /** 按完整版本号核实登记过的几个 */
  check: (versionIds: readonly Id[], stop?: Stop) => ask('check', { versionIds }, stop),
  more: (id: string, stop?: Stop) => ask('more', { pullId: id }, stop),
  file: (file: File, use: 'import' | 'refresh' = 'import', stop?: Stop) => ask('file', file, stop, use),
  /** 一个操作要先查什么 */
  start: (type: string, p: Pick<AskRR, 'demandId'> & AskVersions & AskRefresh & { rrNo?: string } = {}, stop?: Stop) => (
    type === 'import.version' ? pull.versions(p, stop)
      : type === 'source.refresh' ? pull.refresh(p, false, stop)
      : pull.rr(p.rrNo ?? '', p, stop)
  ),
};

/** 这个对象的变更记录：没有就去取，取到了会重画，照旧问核心的 q */
export const useLogs = (kind: string, id: Id | null | undefined): void => useEffect(() => {
  if (id) wantLogs(kind, id);
});

/**
 * 不在页面数据里、要另外取的。地址和数据版本变了就重取；取的时候旧的先留着，不闪。
 * own：数和标题要对得上的。只认这个人、这个地址取来的，换了就先空着，没取到也不留旧的
 */
export const useAsk = <T,>(path: string, own = false): { page?: T; stale: boolean; wrong: string; retry: () => void } => {
  const key = own ? [mark(), store.me().id, path].join('|') : path;
  const [got, setGot] = useState<{ key: string; page: T } | null>(null), [wrong, setWrong] = useState<{ key: string; text: string } | null>(null), [again, setAgain] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    call<T>(path, undefined, { signal: stop.signal }).then((page) => {
      if (stop.signal.aborted) return;
      setWrong(null);
      setGot({ key, page });
    }, (error) => {
      if (stop.signal.aborted) return;
      setWrong({ key, text: error instanceof Failed ? error.message : '读取失败' });
      if (own) setGot(null);
    });
    return () => stop.abort();
  }, [key, version(), again]);
  const mine = (x: { key: string } | null) => !own || x?.key === key;
  return {
    page: mine(got) ? got?.page : undefined, stale: got?.key !== key, wrong: mine(wrong) ? wrong?.text ?? '' : '',
    retry: () => { if (own) setWrong(null); setAgain(again + 1); }
  };
};
