import { createHash } from 'node:crypto';
import { trainParamDefaults, type CalendarConfig } from '../../core/calendar.ts';
import type { Person } from '../../core/model.ts';
import { replay } from '../../data/replay.ts';
import { previewImport, type Preview } from '../../io/diff.ts';
import { exportData, exportIssues } from '../../io/export.ts';
import { readXlsx } from '../../io/read-xlsx.ts';
import { requireIdentity } from '../auth.ts';
import { ApiError, badRequest, invalid, missing } from '../errors.ts';
import { readBody, type Download, type RequestContext } from '../http.ts';
import { requirePermission, visibleEntry } from '../permissions.ts';
import { buildView } from '../views.ts';
import { reasonText, type Body } from '../write.ts';

const sheetType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const initialActor: Person = { id: '系统:初始导入', name: '初始导入', pool: '不占池', roles: [] };

function summary(preview: Preview, level = 0) {
  return {
    counts: preview.counts, changes: level >= 3 ? preview.changes : preview.changes.map((change) => change.sheet !== '请假和借调' ? change
      : { ...change, fields: change.fields.map((field) => field.field === '说明' ? { ...field, from: '不在', to: '不在' } : field) }),
    issues: preview.issues, canConfirm: preview.missingLevels.length === 0,
    converted: preview.converted, unclaimed: preview.unclaimed, overdue: preview.overdue,
    // 1.1.0（W-61、E-29）：人员表里列了的人落到哪个池；有人员表时页面写“文件里没列出的人，档案不会被删除或覆盖”
    hasPeopleSheet: preview.hasPeopleSheet, placements: preview.placements,
    errors: preview.issues.filter((issue) => issue.level === '错误').length,
    warnings: preview.issues.filter((issue) => issue.level === '提醒').length,
  };
}

async function readUpload(ctx: RequestContext) {
  const contentType = ctx.request.headers['content-type'];
  if (!contentType?.startsWith('multipart/form-data;')) return badRequest('请用 multipart 上传 Excel 文件');
  const data = await readBody(ctx.request, 20 * 1024 * 1024);
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(data), { headers: { 'Content-Type': contentType } }).formData();
  } catch {
    return badRequest('上传格式无效');
  }
  const file = form.get('file');
  if (!(file instanceof File) || !/\.xlsx$/i.test(file.name) || !file.size) return badRequest('请选择 .xlsx 文件');
  return { form, file, bytes: Buffer.from(await file.arrayBuffer()) };
}

export async function importsRoute(ctx: RequestContext, config: CalendarConfig): Promise<Body | Download | undefined> {
  const [page, id, issueId] = ctx.path;
  const method = ctx.request.method;
  if (method === 'GET' && page === 'downloads' && id === 'export') {
    const data = await exportData(ctx.view.state, ctx.who, ctx.view.calendar.trains.map((train) => train.train));
    return { data, type: sheetType, fileName: 'capboard-export.xlsx' };
  }
  if (method === 'GET' && page === 'downloads' && id === 'issues' && issueId) {
    const batch = await ctx.store.getImport(Number(issueId));
    if (!batch) return missing('导入批次不存在');
    return { data: await exportIssues(batch.issues as Preview['issues']), type: sheetType, fileName: 'import-issues.xlsx' };
  }
  if (page !== 'imports') return undefined;
  if (method === 'GET') {
    if (!id) return { imports: await ctx.store.listImports({ untilTime: `${ctx.view.today}T23:59:59+08:00` }) };
    const batch = await ctx.store.getImport(Number(id));
    if (!batch || batch.at > `${ctx.view.today}T23:59:59+08:00`) return missing('导入批次不存在');
    const entries = batch.firstSeq == null ? [] : (await ctx.store.listEntries({ afterSeq: batch.firstSeq - 1 }))
      .filter((entry) => entry.importId === batch.id);
    return { batch, entries: entries.map((entry) => visibleEntry(entry, ctx.who)) };
  }
  if (method !== 'POST' || id) return undefined;
  const dryRun = ctx.url.searchParams.get('dryRun') === 'true';
  let actor = initialActor;
  // 库里还没有人员时第一次导入不要身份（D-59），只在选人模式；统一账号模式一律登录、4 级（D-166）
  if (!dryRun && (ctx.view.state.people.size || ctx.accounts)) {
    actor = requireIdentity(ctx);
    requirePermission(actor, 'import', '正式导入');
  }
  const { form, file, bytes } = await readUpload(ctx);
  let sheets;
  try { sheets = await readXlsx(bytes); }
  catch { return invalid('无法读取 Excel 文件。请先用 Excel 或 WPS 打开并另存为 .xlsx'); }
  if (dryRun) {
    const preview = previewImport(sheets, ctx.view, config, ctx.who?.level, true, ctx.accounts);
    if (ctx.url.searchParams.get('as') === 'xlsx') {
      return { data: await exportIssues(preview.issues), type: sheetType, fileName: 'import-issues.xlsx' };
    }
    return summary(preview, ctx.who?.level);
  }
  const revision = form.get('baseVersion');
  if (typeof revision !== 'string' || !/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision))) {
    return badRequest('baseVersion 必须是非负整数');
  }
  const baseVersion = Number(revision);
  const reason = reasonText({ reason: form.get('reason') }, true)!;
  const result = await ctx.writer({
    actor, client: ctx.client, baseVersion, preview: false,
    async prepare(view) {
      if (view.state.people.size && actor.id === initialActor.id) {
        throw new ApiError(409, 'VERSION_CONFLICT', '库已完成首次导入，请先选身份再重新预览');
      }
      const preview = previewImport(sheets, view, config, ctx.who?.level, true, ctx.accounts);
      if (baseVersion !== view.state.version) {
        const entries = await ctx.store.listEntries();
        const oldView = buildView(replay(entries.filter((entry) => entry.seq <= baseVersion)), config, view.today);
        const previous = previewImport(sheets, oldView, config, ctx.who?.level, true, ctx.accounts);
        const affected = [...previous.drafts, ...preview.drafts];
        const conflict = entries.findLast((entry) => entry.seq > baseVersion && affected.some(({ target }) =>
          entry.target.type === target.type && entry.target.id === target.id
          || target.type === 'item' && entry.target.type === 'assignment' && entry.target.id.startsWith(`${target.id}-`)));
        if (conflict) {
          const target = view.state.items.get(conflict.target.id)?.value.name ?? conflict.target.id;
          throw new ApiError(409, 'VERSION_CONFLICT', `${target}在你预览以后被${conflict.byName}改过，请重新预览`,
            { yourBase: baseVersion, changedAt: conflict.seq });
        }
      }
      if (preview.missingLevels.length || (!view.state.people.size && !preview.hasPeopleSheet)) {
        return invalid('导入后的人员表须保留 5 级和 4 级权限，请处理问题清单', { issues: preview.issues });
      }
      const publicResult = summary(preview, ctx.who?.level);
      return {
        // 班次参数记下写入时的默认值（6.12 节）；正式导入转成第二版，人天按百分之一存
        drafts: preview.drafts.map((draft) => ({ ...draft, reason, ...draft.kind === 'train.param' ? { payload: { ...draft.payload,
          defaults: trainParamDefaults(config, draft.target.id, Object.keys(draft.payload), 100) } } : {} })),
        batch: {
          at: initialActor.id === actor.id ? ctx.view.today + 'T00:00:00+08:00' : '',
          by: actor.id, byName: actor.name, client: ctx.client, reason, fileName: file.name,
          fileSize: file.size, fileSha256: createHash('sha256').update(bytes).digest('hex'),
          baseVersion, summary: { ...publicResult.counts, unclaimedCount: preview.unclaimed?.length ?? 0 }, issues: preview.issues,
        },
        result: publicResult,
      };
    },
  });
  return { ...result.result, dataVersion: result.version, notices: result.notices, importId: result.importId, impact: result.impact };
}
