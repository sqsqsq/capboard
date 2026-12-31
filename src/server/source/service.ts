// 服务端读来源：带身份、限时间、翻页、分批、限条数、把错误归类，结果存成 pull。
// 来源怎么坏都不往外抛：断了、超时、乱答，都变成 pull 里的结论，看板别的功能碰不到它。
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { act, levelOf } from '../../plan/act.ts';
import { within, type Ctx } from '../../plan/ctx.ts';
import {
  blank, join, packPull, pullSteps, worst, type Ability, type Answer, type Board, type Fault, type Pull, type PullArgs, type PullKind, type PullWire,
  type Question
} from '../../plan/pull.ts';
import { linked, pull as P, rrBoard } from '../../plan/source.ts';
import type { State } from '../../plan/types.ts';
import { ApiError, badRequest, missing } from '../errors.ts';
import { ableOf, keyText, METHODS, queryOf, read, textOf, type SourceCall, type SourceProvider } from './contract.ts';
import { fileSource } from './file.ts';

type Log = (event: string, details: Record<string, unknown>) => void;
/** 谁在查。request 要交给插件：代表本人查，授权在那次请求里，看板手上没有平台凭据。 */
export interface Asker { id: string; name: string; empNo?: string; request: Pick<IncomingMessage, 'headers'> }

/** 整次查询最多多久。网关一般 60 秒断开，留出余量；到点的记成没取到，可以接着取。 */
const TOTAL_MS = 45_000;
const PAGE = 200, PAGES = 50, ROWS = 5000, KEEP = 300;
const NOS: readonly Ability[] = ['按编号看', '取上级', '取人员', '取工作量'];
const between = (value: unknown, low: number, high: number, other: number) => (
  typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, Math.floor(value))) : other
);

export function limitsOf(source?: SourceProvider) {
  const { batch, parallel, timeoutMs } = source?.limits ?? {};
  return { batch: between(batch, 1, 200, 20), parallel: between(parallel, 1, 16, 4), timeoutMs: between(timeoutMs, 50, 40_000, 10_000) };
}

/** 错误只记类别和代号：报错原文里可能有地址、凭据或平台返回的内容（要记什么由插件自己用 ctx.log 记）。 */
export function errorCode(error: unknown): string {
  try {
    const { name, code, status, cause } = Object(error) as { name?: unknown; code?: unknown; status?: unknown; cause?: { code?: unknown } };
    return [name, code, status, cause?.code]
      .filter((part) => ['string', 'number'].includes(typeof part))
      .map((part) => String(part))
      .filter((part) => /^[\w.-]{1,40}$/.test(part))
      .join(' ')
      || '未知';
  } catch {
    return '未知';
  }
}

/** 同时最多几个在问，全站合起来算：平台有没有次数限制还不知道，先按少的来。 */
function gate(size: number) {
  let busy = 0;
  const wait: (() => void)[] = [];
  return async <T>(run: () => Promise<T>): Promise<T> => {
    if (busy >= size) await new Promise<void>((go) => wait.push(go));
    else busy++;
    try {
      return await run();
    } finally {
      const next = wait.shift();
      if (next) next();
      else busy--;
    }
  };
}
type Gate = ReturnType<typeof gate>;

export interface RunOptions {
  source?: SourceProvider;
  asker: Asker;
  log?: Log;
  pass?: Gate;
  totalMs?: number;
  /** 一次最多收几条。平台不能没完没了地翻；文件在本地，几行就是几行，不设。 */
  maxRows?: number;
  /** 自查用：记下不合规的地方和多给的字段。 */ watch?: { notes: string[]; extra: Set<string> }
}
/** 问一句：分批、翻页、限时，结果是看板认的那一种。 */
export function asking({
  source,
  asker,
  log,
  watch,
  pass = gate(limitsOf(source).parallel),
  totalMs = TOTAL_MS,
  maxRows = ROWS
}: RunOptions) {
  const { batch, timeoutMs } = limitsOf(source), until = Date.now() + totalMs;
  let calls = 0, rows = 0, dead = 0, alive = false;

  const once = (what: Ability, p: Question['p'], cursor: string | undefined) => pass(async (): Promise<Answer> => {
    const left = until - Date.now();
    // 到点了、条数到顶了：没问的算没取到，留着接着取
    if (left <= 0 || rows >= maxRows) return blank('取到一部分', true);
    // 一开头就接连不通的，后面不用一句句再等
    if (!alive && dead >= 3) return blank('没连上', true, '出错');
    calls++;
    const stop = new AbortController(), began = Date.now(), wait = Math.min(left, timeoutMs);
    let timer: NodeJS.Timeout | undefined, answer: Answer;
    try {
      const call: SourceCall = {
        request: asker.request,
        user: { name: asker.name, ...(asker.empNo ? { empNo: asker.empNo } : {}) },
        signal: stop.signal,
        limit: PAGE,
        ...(cursor ? { cursor } : {})
      };
      const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(stop), wait); });
      const raw = await Promise.race([
        Promise.resolve().then(
          () => (source![METHODS[what]] as (query: unknown, call: SourceCall) => unknown).call(source, queryOf(what, p), call)
        ),
        late
      ]);
      answer = read(what, raw, ROWS, p.nos ?? (what === '看RR' ? [p.no!] : undefined), watch?.notes, watch?.extra);
    } catch (error) {
      const fault: Fault = error === stop ? '超时' : '出错';
      stop.abort();
      answer = blank('没连上', true, fault);
      log?.('source-error', { what, fault, ms: Date.now() - began, ...(fault === '出错' ? { code: errorCode(error) } : {}) });
    } finally {
      clearTimeout(timer);
    }
    if (answer.fault === '内容不对') log?.('source-error', { what, fault: answer.fault, ms: Date.now() - began });
    if (answer.fault) dead++;
    else alive = true;
    rows += answer.items.length;
    return answer;
  });

  /** 一句话翻完页。 */
  const pages = async (what: Ability, p: Question['p'], from?: string): Promise<Answer> => {
    let answer = await once(what, p, from);
    const seen = new Set([from]);
    for (let page = 1; answer.next && !answer.fault && page < PAGES; page++) {
      if (seen.has(answer.next)) {
        log?.('source-error', { what, fault: '内容不对', code: 'same-cursor' });
        return { ...answer, result: '取到一部分', more: false };
      }
      seen.add(answer.next);
      const now = await once(what, p, answer.next),
        next = now.next ?? (now.more ? answer.next : undefined),
        { next: _, ...both } = join(answer, now, !from);
      answer = next ? { ...both, next } : both;
      if (now.more && !now.next) break;                       // 断了或者到点了：记号留着，接着取从这里开始
    }
    // 条数翻完了才比：总数说的是整张单子，不是一页。从半路接着取的，和前面合起来以后再比（pull.ts 的 join）
    return answer.result === '取全了' && (answer.next || (!from && answer.total !== null && answer.items.length < answer.total))
      ? { ...answer, result: '取到一部分' }
      : answer;
  };

  const answer = async ({ what, p, next }: Question): Promise<Answer> => {
    if (!source || typeof source[METHODS[what]] !== 'function') return blank('没有这项能力');
    if (!NOS.includes(what)) return pages(what, p, next);
    const lots = Array.from({ length: Math.ceil(p.nos!.length / batch) }, (_, index) => p.nos!.slice(index * batch, (index + 1) * batch));
    const got = await Promise.all(
      lots.map(async (nos) => {
        const one = await pages(what, { nos });
        // 这一批整个没拿到的，每个编号都写上原因，别的批照用
        return one.items.length || one.missing.length || !['没连上', '没权限', '取到一部分'].includes(one.result)
          ? one
          : { ...one, missing: nos.map((no) => ({ no, why: one.result === '取到一部分' ? '没取到' as const : one.result as '没连上' | '没权限' })) };
      })
    );
    return got.reduce((had, now) => ({ ...join(had, now), result: worst([had.result, now.result]), more: had.more || now.more }));
  };
  return { answer, calls: () => calls };
}

/* ---------- 网页来的请求 ---------- */
const MANY = 200;
type Body = Record<string, unknown>;
const has = (table: object, id: unknown): id is string => typeof id === 'string' && Object.hasOwn(table, id);
const listOf = (value: unknown, name: string): unknown[] => (
  value == null ? [] : Array.isArray(value) && value.length <= MANY ? value : badRequest(`${name}要写成列表，最多 ${MANY} 项`)
);
const some = (value: unknown, text: string): string => keyText(value) ?? badRequest(text);
interface Asked {
  /** 照哪个操作查权限；没有的 1 级就能查。 */
  type?: string;
  payload: object;
  /** 要问什么。old 是接着哪一份取。 */
  want(): { kind: PullKind; args: PullArgs; old?: Pull };
}
/** 每种查法收哪些内容。编号不存在、类型不对的在这里就拦住。 */
const ROUTES: Record<string, (body: Body, state: State) => Asked> = {
  rr({ no, demandId }, { demands }) {
    const asked = { no: some(no, '请填写 RR 号'), demandId: has(demands, demandId) ? demandId : null };
    return { type: 'import.rr', payload: asked, want: () => P.want.rr(asked) };
  },
  versions({ shiftId, versionIds, refs }, { shifts, versions }) {
    const asked = {
      shiftId: shiftId == null ? null : has(shifts, shiftId) ? shiftId : badRequest('没有这个班次'),
      versionIds: listOf(versionIds, 'versionIds').map((id) => (has(versions, id) ? id : badRequest('没有这个部件版本'))).filter((id) => !versions[id].draft),
      refs: listOf(refs, 'refs').map((ref) => {
        const { componentId, compText, no } = Object(ref) as Body;
        return { componentId: textOf(componentId), compText: textOf(compText) ?? '', no: some(no, '请填写版本号') };
      }),
    };
    return { type: 'import.version', payload: asked, want: () => P.want.versions(asked) };
  },
  refresh({ scope = 'all', id, resume }, { shifts }) {
    if (scope !== 'all' && scope !== 'shift' && scope !== 'rr') return badRequest('scope 只能是 all、shift、rr');
    if (scope === 'shift' && !has(shifts, id)) return badRequest('没有这个班次');
    const asked = { scope, id: scope === 'all' ? null : some(id, '缺少 id') };
    return {
      type: 'source.refresh',
      payload: asked,
      want: () => {
        const old = resume === true ? P.unfinished(asked) : null;
        return old ? { kind: old.kind, args: old.args, old } : P.want.refresh(asked);
      },
    };
  },
  components({ text }) {
    const asked = { text: some(text, '请填写要查的部件') };
    return { payload: asked, want: () => P.want.components(asked) };
  },
  check({ versionIds }, { versions }) {
    const asked = listOf(versionIds, 'versionIds').map((id) => (has(versions, id) ? id : badRequest('没有这个部件版本')));
    if (!asked.length || asked.length > 20) return badRequest('一次核实 1～20 个版本');
    return { type: 'ver.check', payload: {}, want: () => P.want.check(asked) };
  },
  'component-versions'({ components: list }, { components }) {
    const asked = {
      list: listOf(list, 'components').map((one) => {
        if (has(components, one)) return one;
        const { id, name, project } = Object(one) as Body;
        return { id: keyText(id) ?? null, name: some(name, '没有这个部件'), project: textOf(project) ?? '' };
      }),
    };
    return { payload: asked, want: () => P.want.componentVersions(asked) };
  },
};
/** 现在的数据和本人，加上本人的请求。 */
export interface How { ctx: Ctx; asker: Asker }
function allow({ me }: Ctx, type: string | undefined, payload: object): void {
  const can = type ? act.can(type, payload) : { ok: levelOf(me) >= 1, reason: '加入看板以后才能查询', need: 1 };
  // 眼下办不了（没接上、来源没有这项能力）是一回事，等级不够是另一回事
  if (!can.ok && can.code === 'gate') badRequest(can.reason);
  if (!can.ok) throw new ApiError(403, 'FORBIDDEN', can.reason, { need: can.need });
}

// 一个数字都没有的认不出写法，不用
const versionExample = ({ versionExample: at }: SourceProvider) => { const text = keyText(at); return text ? { versionExample: text } : {}; };
/** 只认带 {version} 的写法 */
const versionFormat = ({ versionFormat: at }: SourceProvider) => {
  const good = (one: unknown): one is string => typeof one === 'string' && one.length <= 200 && one.split('{version}').length === 2;
  if (good(at)) return { versionFormat: { '': at } };
  const all = typeof at === 'object' && at ? Object.entries(at).filter(([, one]) => good(one)) : [];
  return all.length ? { versionFormat: Object.fromEntries(all) } : {};
};
const exampleOf = ({ example }: SourceProvider) => (/\d/.test(keyText(example) ?? '') ? keyText(example) : undefined);
export interface SourceInfo { name: string; able: Ability[]; error?: string }

export function createSourceService({ source, info, log, now, today, totalMs }: {
  source?: SourceProvider;
  info?: SourceInfo;
  log?: Log;
  now: () => string;
  today: () => string;
  totalMs?: number;
}) {
  const pass = gate(limitsOf(source).parallel), slow = gate(Math.min(2, limitsOf(source).parallel));
  // ponytail: 只存在内存里，重启就没有了，页面会请人重新查；要跨重启再落库
  let kept = new Map<string, Pull>();

  /** 取一次。old 是接着取的那一份；board 是看板上有哪些 RR 号，没给就不去分清只差写法的。 */
  async function run(
    kind: PullKind, args: PullArgs, asker: Asker, old?: Pull, from: SourceProvider | undefined = source, board?: Board
  ): Promise<Pull> {
    // 查的时候整库换了，查到的照旧数据来，不放进新的那份
    const mine = kept;
    const began = Date.now(), ask = asking({ source: from, asker, log, totalMs, ...(args.file ? { maxRows: Infinity } : { pass: kind === '核实' ? slow : pass }) });
    const steps = pullSteps(kind, args, { id: randomUUID(), by: asker.id, on: today(), at: now(), able: from ? ableOf(from) : [], board }, old);
    let step = steps.next();
    while (!step.done) step = steps.next(await Promise.all(step.value.map(ask.answer)));
    const pull = step.value;
    mine.set(pull.id, pull);
    for (const id of mine.keys()) {
      if (mine.size <= KEEP) break;
      mine.delete(id);
    }
    log?.('source-pull', {
      kind,
      by: asker.empNo ?? asker.id,
      result: pull.result,
      sr: pull.sr.size,
      ar: pull.ar.size,
      calls: ask.calls(),
      ms: Date.now() - began,
      ...(args.file ? { file: true } : {})
    });
    return pull;
  }

  /** 接着取。那一份不在了、不是本人的、已经取完的返回 undefined。 */
  async function more(id: string, asker: Asker, board?: Board): Promise<Pull | undefined> {
    const old = kept.get(id);
    return old && old.by === asker.id && old.more && !old.args.file ? run(old.kind, old.args, asker, old, source, board) : undefined;
  }

  return {
    /** 网页的 `POST /source/{查法}`。查法有 rr、versions、check、refresh、components、component-versions、more。 */
    async query(how: string, body: Body, { ctx, asker }: How): Promise<PullWire> {
      const route = Object.hasOwn(ROUTES, how) ? ROUTES[how] : undefined;
      if (!route && how !== 'more') return missing('没有这种查法');
      const { on, lost, off } = within(ctx, linked);
      if (!on) return missing(lost ? off : `${off}，可从文件引入或在看板中添加`);
      const board = within(ctx, rrBoard);
      if (!route) return packPull(await more(some(body.pullId, '缺少 pullId'), asker, board) ?? missing('上次的查询结果已失效，请重新查询'));
      const { kind, args, old } = within(ctx, () => {
        const { type, payload, want } = route(body, ctx.state);
        allow(ctx, type, payload);
        return want();
      });
      return packPull(await run(kind, args, asker, old, source, board));
    },
    /** 用文件：import 是引入，refresh 是核对看板上已经有的。没接平台也能用。 */
    async file(name: string, bytes: Buffer, use: 'import' | 'refresh', { ctx, asker }: How): Promise<PullWire> {
      const payload = use === 'refresh' ? { scope: 'file', id: name } : { file: true };
      within(ctx, () => allow(ctx, use === 'refresh' ? 'source.refresh' : 'import.version', payload));
      const { source: file, args, rows } = await fileSource(name.slice(0, 200), bytes);
      const want: { kind: PullKind; args: PullArgs } = use === 'refresh'
        ? within(ctx, () => P.want.file(args, rows))
        : { kind: '按版本', args: { shiftId: null, versionIds: [], refs: [], ...args } };
      const pull = await run(want.kind, want.args, asker, undefined, file);
      // 少读几条又不说，人会以为都引入了
      if (pull.more) badRequest('文件内容较多，没有读完。请分成几份再读取');
      return packPull(pull);
    },
    /** 给网页和核心的 platform：接的是什么、有哪几项能力。没接、加载不了的是 undefined。 */
    platform: source ? { key: info?.name ?? source.name ?? '来源', able: ableOf(source), example: exampleOf(source), ...versionExample(source), ...versionFormat(source) } : undefined,
    info, run, more,
    /** 一个人自己取的那些，交给 within 的 ctx.pulls。别人取的看不到：平台准不准给别人看还没有规定，先收紧。 */
    pullsOf: (personId: string | undefined): Map<string, Pull> => new Map([...kept].filter(([, pull]) => pull.by === personId)),
    /** 整库换掉以后，以前查到的都不算数。 */
    forget() { kept = new Map(); },
    wire: (pull: Pull): PullWire => packPull(pull),
  };
}
export type SourceService = ReturnType<typeof createSourceService>;
