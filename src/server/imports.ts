// 看板自己的 Excel：校验、导入、导出、空白模板。怎么读、怎么比在 src/io，这里只管谁能办、怎么存。
import { createHash } from 'node:crypto';
import { readAsset } from '../assets.ts';
import type { AccountRules } from '../core/role-levels.ts';
import { brief, importBook, type Imported } from '../io/import.ts';
import { markOf } from '../io/past.ts';
import { openBook } from '../io/sheets.ts';
import { exportBook, exportIssues } from '../io/write-xlsx.ts';
import type { State } from '../plan/types.ts';
import type { Call } from './api.ts';
import { countValue, readFile, textValue } from './body.ts';
import { ApiError, badRequest, invalid } from './errors.ts';
import { Reply } from './http.ts';
import { actorOf } from './session.ts';
import { fileSource } from './source/file.ts';
import type { World } from './world.ts';
import { tooLow, type Actor, type Loaded, type Writer } from './write.ts';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const NEED = 4;
/** 新装的库还没有人可选：选人模式第一次导入不要身份（1.2.0 D-59）。 */
const first: Actor = { person: null, key: '系统:初始导入', name: '初始导入', level: 5 };
const empty = (state: State) => !Object.keys(state.people).length;

/** 引入用的单据清单常被拿到这里来：认得出来就说清楚该去哪里。 */
async function notList(name: string, bytes: Buffer): Promise<void> {
  if (await fileSource(name, bytes).then(() => true, () => false)) {
    throw new ApiError(
      400, 'WRONG_FILE', '这是单据清单，用来引入或核对 SR、AR，不是看板数据的模板。请到 需求 → 引入与刷新 中使用', { use: 'source' }
    );
  }
}

/** 上传的文件，和校验、导入都要的两个参数。 */
async function upload({ request, url }: Call) {
  const name = textValue(url.searchParams.get('name'), '文件名') ?? badRequest('缺少文件名');
  let take: unknown;
  try { take = JSON.parse(url.searchParams.get('take') || '[]'); }
  catch { return badRequest('take 不是有效的 JSON'); }
  if (!Array.isArray(take) || !take.every((one) => typeof one === 'string')) return badRequest('take 必须是文字的列表');
  const bytes = await readFile(request, 20);
  if (!bytes.length) return badRequest('文件是空的');
  if (!/\.xlsx$/i.test(name)) {
    await notList(name, bytes);
    return badRequest('请选择 .xlsx 文件');
  }
  const book = await openBook(bytes).catch((error: unknown) => {
    // 文件太大这类，说清了原因的原样给
    if (error instanceof ApiError) throw error;
    return invalid('无法打开此文件，请确认是未加密的 .xlsx 文件');
  });
  return { name, bytes, book, take };
}

const answer = ({ after: _after, logs: _logs, notices: _notices, ...rest }: Imported, dataVersion: number) =>
  ({ ...brief(rest), dataVersion });

export function importsOf(writer: Writer, rules?: AccountRules) {
  type Upload = Awaited<ReturnType<typeof upload>>;
  type Who = Pick<Actor, 'person' | 'level'>;
  const read = ({ book, take }: Upload, { version, base, acts }: World, state: State, { person: me, level }: Who, reason?: string) =>
    importBook(book, { state, version, since: base.seq, origin: base.at, acts, me, level, rules, reason, take });

  return {
    /** 只校验，谁都行。拿本人看得到的数据比，差异里就带不出看不到的。 */
    async check(call: Call) {
      const { world, visible, url } = call;
      const result = read(await upload(call), world, visible.state(world.state), call);
      if (url.searchParams.get('as') === 'xlsx') return new Reply(await exportIssues(result.issues), XLSX, '产能看板-导入问题清单.xlsx');
      return answer(result, world.version);
    },
    async apply(call: Call) {
      const { world, url } = call;
      const actor = !rules && empty(world.state) ? first : actorOf(call, rules);
      if (actor.level < NEED) throw tooLow(world.state, `正式导入需 ${NEED} 级权限。可先校验，再交由 ${NEED} 级及以上人员导入`, NEED, actor.level);
      const baseVersion = countValue(url.searchParams.get('baseVersion'), 'baseVersion') ?? badRequest('缺少 baseVersion');
      // 空库还没有可改的，第一次导入不问原因，页面上也没有这一格
      const reason = textValue(url.searchParams.get('reason'), '导入原因')
        ?? (empty(world.state) ? '首次导入' : invalid('请填写导入原因'));
      const file = await upload(call);
      const { result, version, importId } = await writer.load({
        actor, client: call.client, baseVersion, mark: world.base.mark, reason,
        make: (now): Loaded & { imported: Imported } => {
          if (actor === first && !empty(now.state)) {
            throw new ApiError(409, 'VERSION_CONFLICT', '首次导入已完成，请选择身份后重新校验', { conflicts: [] });
          }
          const person = actor.person && now.state.people[actor.person.id];
          const imported = read(file, now, now.state, { person, level: actor.level }, reason);
          if (!imported.canConfirm) return invalid('文件不能导入，请先处理问题清单里的错误', { issues: brief(imported).issues });
          const { after, title, lines, logs, notices, counts, issues, rows: shown } = imported;
          const fileSha256 = createHash('sha256').update(file.bytes).digest('hex');
          const batch = { fileName: file.name, fileSize: file.bytes.length, fileSha256, summary: counts, issues };
          return { after, title, lines, logs, notices, imported, batch, shown };
        },
      });
      return { ...answer(result.imported, version), importId };
    },
    /** 导出本人看得到的。 */
    export: async ({ world, visible }: Call) =>
      new Reply(
        await exportBook(visible.state(world.state), world.version, markOf(world.base.at, world.acts, world.version)),
        XLSX, `产能看板-${world.state.today}.xlsx`
      ),
    template: () => new Reply(readAsset('template'), XLSX, '产能看板-空白模板.xlsx'),
  };
}
