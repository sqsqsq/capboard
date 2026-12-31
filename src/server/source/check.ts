// 自查命令：把插件的只读来源逐项调一遍，报告哪项行、哪项没有、字段合不合规。不起服务、不碰数据库，只读。
import type { Ability, Answer, Params, Pull, PullArgs, PullKind, Row, Ver } from '../../plan/pull.ts';
import { ABILITIES } from '../../plan/pull.ts';
import { ableOf, METHODS, type SourceProvider } from './contract.ts';
import { asking, createSourceService, type Asker, type SourceInfo } from './service.ts';

export interface CheckInput { rr?: string; component?: string; version?: string; headers?: Record<string, string>; user?: string }
/** 每项能力没有时，看板怎么办。 */
const LACK: Record<Ability, string> = {
  搜部件: '部件从看板自己的清单里选',
  列版本: '版本号手填，一样能查',
  看RR: '只登记 RR 号',
  列SR: '只按 RR 规划，或改为按部件版本查',
  列AR: 'SR 先进来，任务在看板里加',
  按编号看: '列下级、按版本查时要把内容一起带上',
  按版本查: '按 RR 引入，或从文件引入',
  取上级: '单据上带了 parent 就不用写',
  取人员: '单据上带了 developers、testers 就不用写',
  取工作量: '单据上带了 work 就不用写',
  核实版本: '版本登记后显示“待核实”，不影响排班和分工。listVersions 说明清单出自版本库（basis: registry）的，也能用来核实',
};
const NOWHERE = '不存在的编号-0';

/** 返回 0 是都合规，1 是有要改的，2 是没有来源可查。 */
export async function checkSource(
  source: SourceProvider | undefined,
  info: SourceInfo | undefined,
  input: CheckInput,
  print: (line: string) => void = console.log
): Promise<number> {
  if (!source) {
    print(info?.error ? `只读来源不可用：${info.error}` : '只读来源：插件没有提供 source');
    return 2;
  }
  const able = ableOf(source),
    asker: Asker = {
      id: '自查',
      name: '自查',
      empNo: input.user,
      request: { headers: Object.fromEntries(Object.entries(input.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value])) }
    };
  let bad = 0, alive = false;
  const down = new Set<Ability>(), extra = new Set<string>(), rows = new Map<string, Row>(), errors: string[] = [];
  const log = (event: string, { fault, code }: Record<string, unknown>) => {
    if (event === 'source-error') errors.push([fault, code].filter(Boolean).join('，'));
  };
  const line = (what: Ability, state: string, text: string) => print(`  ${state}  ${METHODS[what].padEnd(15)}${what}：${text}`);
  const wrong = (text: string) => {
    bad++;
    print(`      要改：${text}`);
  };
  const hint = (text: string) => print(`      提醒：${text}`);
  /** 问一句，报告结论和不合规的地方。 */
  const go = async (what: Ability, p: Params | undefined, need: string): Promise<Answer | undefined> => {
    if (!able.includes(what)) {
      line(what, '没有', LACK[what]);
      return undefined;
    }
    if (!p) {
      line(what, '没查', need);
      return undefined;
    }
    const watch = { notes: [] as string[], extra },
      began = Date.now(),
      at = errors.length,
      answer = await asking({ source, asker, log, watch }).answer({ what, p });
    const fault = answer.fault && `（${errors.slice(at).join('；') || answer.fault}）`;
    const total = answer.total === null ? '' : `，来源说共 ${answer.total} 条`;
    const failed = !!answer.fault || ['没连上', '没权限'].includes(answer.result);
    line(
      what,
      failed ? '不行' : ' 行 ',
      `${answer.result}${fault ?? ''}，取到 ${answer.items.length} 条${total}，${Date.now() - began} 毫秒`
    );
    if (answer.reason) hint(`页面会写“${answer.reason}”${answer.asOf ? `，清单时间 ${answer.asOf}` : ''}`);
    if (failed) {
      bad++;
      down.add(what);
    } else alive = true;
    [...new Set(watch.notes)].slice(0, 5).forEach(wrong);
    if (['看RR', '按编号看', '按版本查'].includes(what)) for (const row of answer.items as Row[]) rows.set(row.no, { ...rows.get(row.no), ...row });
    return answer;
  };
  const nos = (answer?: Answer) => (answer?.items as Row[] | undefined ?? []).map((row) => row.no);

  print(`只读来源：${info?.name ?? source.name ?? 'DevOps'}，写了 ${able.length} 项能力（共 ${ABILITIES.length} 项，都是可选的）`);
  if (source.versionExample) print(`手动填写版本号时的示例：${source.versionExample}`);
  await go('看RR', input.rr ? { no: input.rr } : undefined, '加 --rr <RR 号>');
  const srs = await go('列SR', input.rr ? { no: input.rr } : undefined, '加 --rr <RR 号>');
  let comp = input.component ? { id: null as string | null, name: input.component } : undefined,
    ver = input.version ? { id: null, no: input.version } : undefined;
  const hits = await go('按版本查', comp && ver ? { comp, ver } : undefined, '加 --component <部件> --component-version <版本号>');
  const sr = nos(srs)[0]
    ?? [...rows.values()].find((row) => row.kind === 'SR')?.no
    ?? [...rows.values()].find((row) => row.kind === 'AR')?.up
    ?? undefined;
  const ars = await go('列AR', sr ? { no: sr } : undefined, '前面没有查到 SR');
  const some = [...new Set([...nos(srs), ...nos(ars), ...nos(hits)])].slice(0, 20);
  await go('按编号看', some.length ? { nos: some } : undefined, '前面没有查到编号');
  const first = [...rows.values()].find((row) => row.kind !== 'RR' && row.comp);
  comp ??= first ? { id: first.compId ?? null, name: first.comp! } : undefined;
  await go('搜部件', comp ? { text: comp.name } : undefined, '加 --component <部件>');
  const listed = await go('列版本', comp ? { comp } : undefined, '加 --component <部件>');
  const found = await go('核实版本', comp && ver ? { comp, ver } : undefined, '加 --component <部件> --component-version <版本号>');
  for (const what of ['取上级', '取人员', '取工作量'] as const) await go(what, some.length ? { nos: some } : undefined, '前面没有查到编号');

  if (alive) print('回答的口径：');
  // 查不到最容易答错：答成没有，页面就会写“没有”；抛错，页面就会写“连不上”
  for (const what of (['看RR', '按编号看', '列SR'] as const).filter((one) => alive && able.includes(one) && !down.has(one))) {
    const answer = await asking({ source, asker }).answer({ what, p: what === '按编号看' ? { nos: [NOWHERE] } : { no: NOWHERE } });
    if (answer.fault) wrong(`${METHODS[what]} 查一个不存在的编号时报错了。请返回 { status: 'unknown' }，报错会显示成连不上`);
    else if (answer.result === '确实没有') hint(`${METHODS[what]} 查一个不存在的编号时答 none。只有平台明确说没有、并且不是因为没权限，才能这么答，分不清请答 unknown`);
    else if (answer.result === '取全了') wrong(`${METHODS[what]} 查一个不存在的编号时答 complete，请答 unknown`);
    else print(`  查不到时：${METHODS[what]} 答“${answer.result}”，可以`);
  }
  // 同一个版本，核实时和查单据时给的标识要是同一套，不然看板会当成两个版本
  const mine = (answer?: Answer) => (answer?.items as Ver[] | undefined ?? []).filter((one) => one.no === ver?.no && one.id).map((one) => one.id!);
  const inDocs = [...rows.values()].filter((row) => row.kind !== 'RR' && row.ver === ver?.no && row.comp === comp?.name && row.verId).map((row) => row.verId!);
  const ids = { 核实: mine(found), 列版本: mine(listed), 单据: inDocs };
  const seen = new Set(Object.values(ids).flat());
  if (seen.size > 1) wrong(`${comp?.name} ${ver?.no} 在几处的标识不一致：${Object.entries(ids).filter(([, l]) => l.length).map(([what, l]) => `${what} ${[...new Set(l)].join('、')}`).join('；')}`);
  else if (seen.size) print('  版本标识：各处一致，可以');
  if (listed && listed.items.length && !listed.sure) hint('listVersions 没有写 basis: registry，清单只当作候选，不能证明版本已在平台创建');
  if (found?.items.length && (found.result !== '取全了' || found.items.length > 1))
    hint(`checkVersion 核实 ${ver?.no} 时${found.items.length > 1 ? `给了 ${found.items.length} 条` : '没有答 complete'}，看板不会自动匹配。确认查到的，请答 complete 并只给一条`);
  if (comp && able.includes('核实版本') && !down.has('核实版本')) {
    const answer = await asking({ source, asker }).answer({ what: '核实版本', p: { comp, ver: { id: null, no: NOWHERE } } });
    if (answer.items.length) wrong('checkVersion 查一个不存在的版本号，却返回了版本');
    else if (answer.result === '取全了' || answer.fault) wrong('checkVersion 查一个不存在的版本号时，请答 none（确认没有）或 unknown（分不清）');
    else print(`  查不到时：checkVersion 答“${answer.result}”，可以。只有查的是版本库、确认没有，才能答 none；只查得到版本计划的请答 unknown`);
  }
  const docs = [...rows.values()].filter((row) => row.kind !== 'RR'), count = (test: (row: Row) => boolean) => docs.filter(test).length;
  if (docs.length) {
    print(`取到的 ${docs.length} 条 SR、AR：`);
    const lack = (n: number, text: string, must = false) => {
      if (n) (must ? wrong : hint)(`${n} 条${text}`);
    };
    lack(count((row) => row.name === undefined), '没有名称 name', true);
    if (!able.includes('取上级')) lack(count((row) => row.up === undefined), '没有给上级 parent。平台上没写的给 null，拿不到的写 getParents，否则归不到需求', true);
    lack(count((row) => row.up === null), '平台上没写上级，会放进“上级待核实”');
    lack(count((row) => row.comp === undefined), '没有给部件 component，对不上班次');
    lack(count((row) => row.ver === undefined), '没有给版本 version。平台上没排版本的给 null');
    if (!able.includes('取人员')) lack(count((row) => row.kind === 'AR' && !row.dev && !row.test), '没有给人员，建议安排里不会有人');
    lack(count((row) => !!row.dev?.length && row.dev.some((one) => !one.empNo)), '开发人员没有工号 empNo，只能按姓名认，同名的要人选');
    lack(count((row) => typeof row.work === 'number' && !row.unit), '工作量没有单位，只作参考，不折算');
    const under = nos(srs).map((no) => rows.get(no)).filter((row) => row && row.up !== undefined && row.up !== input.rr);
    if (under.length) wrong(`listSR 说 ${under.map((row) => row!.no).join('、')} 在 ${input.rr} 下面，它自己的上级写的却不是`);
  }
  if (extra.size) print(`多给的字段，看板不要，已丢掉：${[...extra].slice(0, 20).join('、')}`);

  print('按看板的走法连起来查一次：');
  const service = createSourceService({
    source, info,
    now: () => new Date().toISOString(),
    today: () => new Date().toISOString().slice(0, 10)
  });
  const whole = async (kind: PullKind, name: string, args: PullArgs) => {
    const q: Pull = await service.run(kind, args, asker);
    const lost = Object.keys(q.why);
    print([
      `  ${name}：${q.result}`,
      `${q.rr.size} 个 RR、${q.sr.size} 个 SR、${q.ar.size} 个 AR`,
      ...(lost.length ? [`没拿到的 ${lost.slice(0, 5).join('、')}`] : []),
      ...(q.more ? ['还能接着取'] : [])
    ].join('，'));
  };
  if (input.rr) await whole('RR', `按 ${input.rr}`, { no: input.rr });
  if (input.component && input.version && comp && ver)
    await whole('按版本', `按 ${input.component} ${input.version}`, { vers: [{ comp, ver, text: `${input.component} ${input.version}` }] });
  if (!input.rr && !(comp && ver)) print('  没有给编号，没有查');
  print(bad ? `有 ${bad} 处没通过` : '没有发现要改的地方。这只说明回答的样子合规，数据对不对请和平台页面比一比');
  return bad ? 1 : 0;
}
