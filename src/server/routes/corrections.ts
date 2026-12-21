import { requireIdentity } from '../auth.ts';
import { invalid, missing } from '../errors.ts';
import { dateValue, object, readJson, textValue, type RequestContext } from '../http.ts';
import { requirePermission } from '../permissions.ts';
import { fieldChanges, reasonText, writeBase, type Body } from '../write.ts';

export async function correctionRoute(ctx: RequestContext): Promise<Body | undefined> {
  if (ctx.request.method !== 'POST' || ctx.path[0] !== 'corrections' || ctx.path.length !== 1) return undefined;
  const actor = requireIdentity(ctx);
  requirePermission(actor, 'correction', '更正已发生的数据');
  const body = await readJson(ctx.request);
  const targetBody = object(body.target, '要更正的对象');
  const type = textValue(targetBody.type, '对象类型');
  const id = textValue(targetBody.id, '对象编号');
  const fields = object(body.fields, '更正字段');
  if (!id || (type !== 'assignment' && type !== 'item' && type !== 'leave' && type !== 'parallel')) return invalid('请选择任务、请假和借调或需求外的工作');
  const target = { type, id };
  const date = dateValue(body.date, '所更正的日期');
  if (!date || date >= ctx.view.today || !ctx.view.calendar.workdays.contains(date)) return invalid('请选择日历范围内已经结束的一天');
  const allowed = type === 'assignment' ? ['actualStart', 'actualFinish'] : type === 'item' && !ctx.view.pooled ? ['startDate', 'remainingAsOf', 'devDaysEach', 'testDaysEach', 'plannedTestStart']
    : type === 'leave' ? ['from', 'to'] : ['from', 'to', 'personDays'];
  for (const [field, value] of Object.entries(fields)) {
    if (!allowed.includes(field)) invalid(`不能更正 ${field}`);
    if (field.endsWith('Date') || ['from', 'to', 'remainingAsOf', 'plannedTestStart', 'actualStart', 'actualFinish'].includes(field)) {
      const date = dateValue(value, field);
      if (date && date > ctx.view.today) invalid('实际日期不能晚于今天');
    }
    else if (typeof value !== 'number' || value < 0 || !Number.isFinite(value)) invalid(`${field} 数值无效`);
  }
  const reason = reasonText(body, true);
  const result = await ctx.writer({
    actor, client: ctx.client, baseVersion: writeBase(body), targets: [target], preview: ctx.preview,
    prepare(view) {
      const old = type === 'assignment' ? view.state.items.get(id.slice(0, id.lastIndexOf('-')))?.value.assignments?.find((row) => row.id === id)
        : (type === 'item' ? view.state.items.get(id) : type === 'leave' ? view.state.leaves.get(id) : view.state.parallel.get(id))?.value;
      if (!old) return missing('要更正的对象不存在');
      if (type === 'assignment' && 'confirmed' in old) {
        const corrected = { ...old, ...fields };
        if (corrected.actualStart && corrected.actualFinish && corrected.actualFinish < corrected.actualStart) invalid('实际完成日不能早于实际开始日');
      }
      const changed = fieldChanges({ ...old }, fields);
      if (!Object.keys(changed).length) return invalid('请填写不同的值');
      return { drafts: [{ kind: 'correction', target, payload: { date, fields: changed }, reason }], result: { date, target } };
    },
  });
  return { ...result.result, dataVersion: result.version, notices: result.notices, impact: result.impact };
}
