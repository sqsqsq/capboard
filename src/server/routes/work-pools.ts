import { dayText } from '../../core/audit.ts';
import type { WorkPool } from '../../core/model.ts';
import type { Entry } from '../../data/store.ts';
import { categories, enrolled, nextPoolId, poolCap } from '../../core/pools.ts';
import { requireIdentity } from '../auth.ts';
import { badRequest, invalid, missing } from '../errors.ts';
import { object, percentValue, readJson, textValue, type RequestContext } from '../http.ts';
import { requirePermission } from '../permissions.ts';
import type { View } from '../views.ts';
import { fieldChanges, reasonText, writeBase, type Body } from '../write.ts';

function describePool(view: View, pool: WorkPool) {
  const people = [...view.state.people.values()].map(({ value }) => value)
    .filter((person) => person.poolId === pool.id && enrolled(person, view.today));
  const leaves = [...view.state.leaves.values()].map(({ value }) => value);
  const unclaimed = pool.pending ? [...view.state.items.values()].flatMap(({ value }) => value.assignments ?? [])
    .filter((row) => row.poolId === pool.id && !row.cancelledOn && !row.finished) : [];
  return { ...pool, capacity: poolCap(pool, view.today, people, leaves) / 100,
    members: people, memberCount: people.length, unclaimed, unclaimedCount: unclaimed.length,
    leaderName: pool.leader && view.state.people.get(pool.leader)?.value.name };
}

function preparePool(view: View, body: Body, entries: readonly Entry[], id?: string) {
  const old = id ? view.state.pools.get(id)?.value : undefined;
  if (id && !old) return missing('组不存在');
  for (const key of Object.keys(body)) {
    if (!['baseVersion', 'reason', 'name', 'category', 'side', 'source', 'leader', 'tiers'].includes(key)) badRequest(`不能改 ${key}`);
  }
  const input = { ...old, ...body };
  const name = textValue(input.name, '组名称');
  const category = input.category as WorkPool['category'];
  if (!name || !categories.includes(category)) invalid('组名称、类别必填');
  if (input.side !== '端侧' && input.side !== '云侧') return invalid('端云侧请填端侧或云侧');
  if (input.source !== '按成员' && input.source !== '按人数') return invalid('可投入人手的计算方式请选按名单算或按人数算');
  const leader = textValue(input.leader, '组长');
  if (leader && !view.state.people.has(leader)) invalid('人员表里没有这个组长');
  // 池名不许重名（7.18 节，D-175）：新建、改名都查，去掉首尾空格比，待确认池也算；存的池名已经去掉了首尾空格（textValue）
  const same = [...view.state.pools.values()].find(({ value }) => value.id !== id && value.name.trim() === name);
  if (same) {
    const made = entries.find((entry) => entry.kind === 'pool.upsert' && entry.target.id === same.value.id);
    const when = made && (made.at.slice(0, 10) === view.today ? made.at.slice(11, 16) : `${dayText(made.at.slice(0, 10))} ${made.at.slice(11, 16)}`);
    invalid(`没建上：已经有一个组叫“${same.value.name.trim()}”（${made ? `${made.byName} ${when} 建的` : '已经建了'}）。换个名字，或者去编辑那个组。你填的都还在。`,
      { pool: { id: same.value.id, name: same.value.name }, by: made?.by, byName: made?.byName, at: made?.at });
  }
  if (old && old.category !== category && [...view.state.items.values()].some(({ value }) =>
    value.decision !== '已取消' && value.assignments?.some((row) => row.poolId === id && !row.finished && !row.cancelledOn))) {
    invalid('这个组还有没完成的任务，不能改类别');
  }
  let tiers: WorkPool['tiers'];
  if (input.source === '按人数') {
    if (!Array.isArray(input.tiers) || !input.tiers.length) return invalid('按人数算的组至少填一档人数和比例');
    tiers = input.tiers.map((raw) => {
      const tier = object(raw, '人数档');
      if (typeof tier.people !== 'number' || !Number.isSafeInteger(tier.people) || tier.people < 1
        || tier.people > Math.floor(Number.MAX_SAFE_INTEGER / 100)) return badRequest('人数须为正整数');
      return { people: tier.people, pct: percentValue(tier.pct) };
    });
    if (!Number.isSafeInteger(tiers.reduce((sum, tier) => sum + tier.people * tier.pct, 0))) invalid('人数档的总产能超出可计算范围');
  }
  const data: WorkPool = { id: id ?? nextPoolId(view.state.pools), name: name!, category,
    side: input.side, source: input.source, leader, tiers, pending: old?.pending };
  const { id: poolId, ...fields } = data;
  const payload = fieldChanges({ ...old }, fields);
  const reason = reasonText(body, !!old && (Object.hasOwn(payload, 'source') || Object.hasOwn(payload, 'tiers')));
  return { data, draft: { kind: 'pool.upsert' as const, target: { type: 'pool', id: poolId }, payload, reason } };
}

export async function workPoolsRoute(ctx: RequestContext): Promise<Body | undefined> {
  const [resource, id, action] = ctx.path;
  if (resource !== 'pools' || action) return undefined;
  if (ctx.request.method === 'GET') {
    if (!id) return { pools: [...ctx.view.state.pools.values()].map(({ value }) => describePool(ctx.view, value)) };
    const pool = ctx.view.state.pools.get(id)?.value;
    return pool ? { pool: describePool(ctx.view, pool) } : missing('组不存在');
  }
  if (ctx.request.method !== (id ? 'PATCH' : 'POST')) return undefined;
  const actor = requireIdentity(ctx);
  const body = await readJson(ctx.request);
  const saved = await ctx.writer({
    actor, client: ctx.client, baseVersion: writeBase(body), preview: ctx.preview,
    targets: id ? [{ type: 'pool', id }] : undefined,
    async prepare(view) {
      requirePermission(actor, 'person', id ? '改组' : '建组');
      const { data, draft } = preparePool(view, body, await ctx.store.listEntries(), id);
      const pool = describePool(view, data);
      const previous = id && view.state.pools.get(id)?.value;
      return { drafts: Object.keys(draft.payload).length ? [draft] : [],
        result: { pool, capacityChange: [previous ? describePool(view, previous).capacity : 0, pool.capacity] } };
    },
  });
  return { ...saved.result, dataVersion: saved.version, notices: saved.notices, impact: saved.impact };
}
