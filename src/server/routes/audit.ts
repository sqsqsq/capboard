import { auditPage, buildAudit } from '../../core/audit.ts';
import type { StoreProvider } from '../../data/store.ts';
import { badRequest } from '../errors.ts';
import { dateValue, textValue, type RequestContext } from '../http.ts';
import { recordVisibility } from '../permissions.ts';
import { isJoinEntry } from './join.ts';

/** 算过的留内存，不存库（7.22 节）：每个库按“数据版本号、最新批次、今天、看不看得到请假说明”留最近几份。 */
type Audit = ReturnType<typeof buildAudit>;
const cache = new WeakMap<StoreProvider, Map<string, Audit>>();

const types = ['train', 'item', 'person', 'pool', 'trial', 'import', 'join'];

/** GET /audit（5.29、7.22、8.2 节，D-178）：脱敏在这里做，改前改后、带来的、别处的改动都从同一份算。 */
export async function auditRoute(ctx: RequestContext): Promise<Record<string, unknown> | undefined> {
  const [resource, id] = ctx.path;
  if (ctx.request.method !== 'GET' || resource !== 'audit' || id) return undefined;
  const query = ctx.url.searchParams;
  const type = textValue(query.get('type'), 'type');
  if (type && !types.includes(type)) return badRequest(`type 只能是 ${types.join('、')}`);
  const cursor = query.get('cursor');
  if (cursor != null && !/^\d+$/.test(cursor)) return badRequest('cursor 必须是非负整数');
  // 请假说明和原因 3 级以上看；加入申请的四种记录统一账号模式下只给 5 级看（2.5 节，D-166）
  const { leaveNotes: notes, joins } = recordVisibility(ctx.who, ctx.accounts);
  const hideJoins = !joins;
  const { view, store } = ctx;
  const until = `${view.today}T23:59:59+08:00`;
  // 重复导入只加批次、不加 seq：键里带最新的批次编号（Codex 验收第 4 项）
  const imports = await store.listImports({ untilTime: until });
  const key = `${view.state.version}:${imports.at(-1)?.id ?? 0}:${view.today}:${notes}`;
  const byStore = cache.get(store) ?? new Map<string, Audit>();
  cache.set(store, byStore);
  let audit = byStore.get(key);
  if (!audit) {
    const entries = await store.listEntries({ untilTime: until });
    audit = buildAudit(entries, imports, { leaveNotes: notes });
    if (byStore.size >= 4) byStore.delete(byStore.keys().next().value!);
    byStore.set(key, audit);
  }
  const visible = hideJoins ? { ...audit, rows: audit.rows.filter((row) => !isJoinEntry(row.kind)) } : audit;
  const upgradedAt = await store.upgradedAt();
  return {
    upgradedAt,
    ...auditPage(visible, {
      type, by: textValue(query.get('by'), 'by'), target: textValue(query.get('target'), 'target'),
      from: dateValue(query.get('from'), '开始日期'), to: dateValue(query.get('to'), '结束日期'),
      cursor: cursor == null ? undefined : Number(cursor), upgradedAt,
    }),
  };
}
