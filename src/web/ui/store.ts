// 页面从这里拿当前数据、身份、保存和来源查询。数据都从服务端来，页面不碰地址。
import { useEffect } from 'preact/hooks';
import { act as core, levelOf } from '../../plan/act.ts';
import { meNow, now, stateNow } from '../../plan/ctx.ts';
import { pull as asked, type AskComp, type AskRefresh, type AskRR, type AskVersions } from '../../plan/source.ts';
import type { OpName, Payload, TypedAct } from '../../plan/ops.ts';
import type { Form, Id, Preview } from '../../plan/types.ts';
import { ask, commit, filling, on, pastDay, readNotices, wantLogs, type Outcome } from '../client.ts';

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
    const p = meNow()!, { roleLevels, groups } = stateNow();
    return {
      id: p.id,
      name: p.name,
      roles: [...p.roles],
      level: levelOf(p, roleLevels),
      groupId: p.groupId,
      group: p.groupId ? groups[p.groupId].name : ''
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
