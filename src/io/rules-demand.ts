// 需求、交付目标、SR 和 AR：表里的一行怎么变成一条记录。
import { V } from '../plan/act.ts';
import { list } from '../plan/base.ts';
import { serveFor } from '../plan/source.ts';
import type { Ar, Content, Demand, Expect, Id, Sr, Target } from '../plan/types.ts';
import { bad, dayText, pass } from './cells.ts';
import { pair } from './find.ts';
import type { Done, Job, Row, Saved } from './import.ts';
import { nameOf, names, numb, shiftOf, some, str, trainLock, versionOf } from './rules-base.ts';

/* ---------- 名字相近 ---------- */

const plain = (name: string) => name.replace(/[\p{P}\s]/gu, '');
/** 一个包着另一个，或者最多差两个字。 */
function near(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 2) return false;
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++) next.push(Math.min(next[j] + 1, last[j + 1] + 1, last[j] + Number(a[i] !== b[j])));
    // 两千条比两千条，差得远的早点停
    if (Math.min(...next) > 2) return false;
    last = next;
  }
  return last[b.length] <= 2;
}
const known = new WeakMap<Job, { name: string; plain: string }[]>();
function nearTo(x: Job, name: string): string | undefined {
  const all = known.get(x) ?? list(x.was.demands).filter(({ end }) => !end).map((one) => ({ name: one.name, plain: plain(one.name) }));
  known.set(x, all);
  const mine = plain(name);
  return all.find((one) => near(one.plain, mine))?.name;
}

/* ---------- 需求 ---------- */

const contentsOf = (x: Job, demandId: Id): Content[] => list(x.s.contents).filter((one) => one.demandId === demandId);

/** 换提出人和网页一样，只能换成名单里的产品：提出人能改期望、能撤出，不能借表格给自己。 */
export function trimDemand(x: Job, row: Row): void {
  const by = str(row, 'by'), was = row.ref && x.s.demands[row.ref.id];
  if (!by || !was) return;
  const next = x.s.people[x.at.person(by, '提出人')];
  if (next.id === was.by || (next.active && next.roles.includes('产品'))) return;
  delete row.give.by;
  x.warn(row, `${next.name}不是名单中的产品，不能作为这条需求的提出人，未采用`, '提出人');
}
export function saveDemand(x: Job, row: Row): Saved {
  const was = row.ref ? x.s.demands[row.ref.id] : null, name = nameOf(row, was?.name, '需求');
  const by = str(row, 'by'), on = str(row, 'on') ?? was?.on ?? x.today;
  if (on > x.today) bad('提出日期不能晚于今日', '提出日期');
  let noTrain = row.give.noTrain === undefined ? was?.noTrain ?? false : row.give.noTrain === '是';
  if (was && noTrain && !was.noTrain) {
    const mine = new Set(contentsOf(x, was.id).map(({ id }) => id));
    if (list(x.s.targets).some((one) => mine.has(one.contentId) && !one.withdrawn)) {
      x.warn(row, '已有交付目标，请先撤出，再改为不随火车。这一格未采用', '不随火车');
      noTrain = false;
    }
  }
  if (!noTrain && row.give.dueOn !== undefined) {
    x.warn(row, '随火车的需求不使用要求完成日期，未采用。请在“交付目标”表的“期望日期”中填写', '要求完成日期');
  }
  const urgent = (str(row, 'urgent') ?? was?.urgent) as Demand['urgent'], urgentWhy = str(row, 'urgentWhy') ?? was?.urgentWhy;
  if ((row.give.urgent ?? row.give.urgentWhy) !== undefined) {
    if ((urgent === '紧急' || urgent === '固定日期') && !urgentWhy) bad(`紧急程度为“${urgent}”时，须填写紧急理由`, '紧急理由');
    if ((urgentWhy?.length ?? 0) > 200) bad('理由最多 200 个字', '紧急理由');
  }
  const like = was ? undefined : nearTo(x, name);
  if (like) x.warn(row, `与已有需求“${like}”名称相近，请确认是否为同一条`, '需求');
  const next: Demand = {
    scopeTBD: false, ...was, id: was?.id ?? x.id('D'), name, desc: str(row, 'desc') ?? was?.desc ?? '',
    kind: (str(row, 'kind') ?? was?.kind ?? '需求') as Demand['kind'], rr: str(row, 'rr') ?? was?.rr ?? null,
    by: by ? x.at.person(by, '提出人') : was?.by ?? null, on, noTrain,
    dueOn: (noTrain ? str(row, 'dueOn') : undefined) ?? was?.dueOn ?? null, ...some('urgent', urgent), ...some('urgentWhy', urgentWhy),
  };
  x.s.demands[next.id] = next;
  if (!was) x.s.order.push(next.id);
  else if (was.name !== name) {
    // 只有一项内容、和需求同名的，跟着改
    const [content, ...more] = contentsOf(x, was.id);
    if (content?.name === was.name && !more.length) x.s.contents[content.id] = { ...content, name };
  }
  return { ref: { table: 'demands', id: next.id }, kind: 'demand', name, demandId: next.id };
}

function newContent(x: Job, demand: Demand, name: string, needTest = demand.kind === '需求'): Content {
  const next: Content = { id: x.id('C'), demandId: demand.id, name, by: demand.by, on: x.today, needTest };
  x.s.contents[next.id] = next;
  x.at.has.content.set(pair(demand.id, name), next.id);
  return next;
}
/** 新需求在“交付目标”表里一行都没有的，照提需求的做法带一项同名的内容。 */
export function addContents(x: Job, demands: readonly Done[]): void {
  const has = new Set(list(x.s.contents).map(({ demandId }) => demandId));
  for (const { saved: { ref: { id } } } of demands) if (!has.has(id)) newContent(x, x.s.demands[id], x.s.demands[id].name);
}
/** 交付目标读完才知道有没有写期望。 */
export function checkUrgent(x: Job, demands: readonly Done[]): void {
  const fixed = demands.filter(({ row, saved }) => row.give.urgent === '固定日期' && !x.s.demands[saved.ref.id].dueOn);
  if (!fixed.length) return;
  const dated = new Set(list(x.s.targets).filter((one) => one.expect && !one.withdrawn).map((one) => x.s.contents[one.contentId].demandId));
  for (const { row, saved } of fixed) {
    if (!dated.has(saved.ref.id)) x.warn(row, '固定日期的需求，请在“交付目标”表中填写期望班次或期望日期', '紧急程度');
  }
}

/* ---------- 交付目标 ---------- */

/** 能排的班次：没发布、没封版、没说不发车。 */
function openShift(x: Job, trainId: Id, no: string, head: string): Id {
  const id = shiftOf(x, trainId, no, head), shift = x.s.shifts[id], name = `${x.s.trains[trainId].name} · ${no}`;
  if (shift.released) bad(`${name} 已发布，请选择后续班次`, head);
  if (shift.off) {
    const { release } = x.dates(id);
    const [next] = list(x.s.shifts)
      .filter((one) => one.trainId === trainId && !one.off && !one.released && x.dates(one.id).release > release)
      .sort((a, b) => (x.dates(a.id).release < x.dates(b.id).release ? -1 : 1));
    bad(`${name} 不发车，${next ? `请填写下一班 ${next.no} 或更晚的班次` : '暂无后续班次，请先在“班次”表中新增'}`, head);
  }
  return id;
}
/** 期望：班次和日期只能写一个。没填的回 undefined。 */
function expectOf(x: Job, row: Row, trainId: Id): Expect | undefined {
  const no = str(row, 'wantShift'), date = str(row, 'wantDate');
  if (no === undefined && date === undefined) return undefined;
  if ((row.raw.wantShift ?? null) !== null && (row.raw.wantDate ?? null) !== null) bad('期望班次和期望日期只能填写一项，请清空另一项', '期望日期');
  return { shiftId: no ? openShift(x, trainId, no, '期望班次') : null, date: date ?? null, on: x.today, by: x.by };
}
function plan(x: Job, row: Row, target: Target): Target {
  const no = str(row, 'plan');
  if (no === undefined) return target;
  const lock = trainLock(x, target.trainId);
  if (lock) {
    x.warn(row, `${lock}，未采用`, '计划班次');
    return target;
  }
  const shiftId = openShift(x, target.trainId, no, '计划班次'), { seal, release } = x.dates(shiftId);
  if (seal < x.today) bad(`${x.s.trains[target.trainId].name} · ${no} 已于 ${dayText(seal, x.today)}封版，请选择后续班次`, '计划班次');
  const { expect } = target, want = expect && (expect.shiftId ? x.dates(expect.shiftId).release : expect.date);
  if (want && release > want) x.warn(row, `计划 ${dayText(release, x.today)}发布，晚于期望的 ${dayText(want, x.today)}。导入后视为已与产品协商一致`, '计划班次');
  const step = { shiftId, release, on: x.today, by: x.by };
  return {
    ...target, plan: shiftId, agreedOn: x.today, firstPlan: target.firstPlan ?? step,
    plans: [...target.plans, { ...step, reason: x.reason }],
  };
}

/** 期望和计划同一把锁：只有这列火车的管理人能改；期望，提出人自己也能改。 */
export function trimTarget(x: Job, row: Row): void {
  const was = row.ref?.table === 'targets' ? x.was.targets[row.ref.id] : null, lock = was && trainLock(x, was.trainId);
  if (!was || !lock) return;
  const by = x.was.demands[x.was.contents[was.contentId].demandId]?.by;
  const asks = (['wantShift', 'wantDate'] as const).filter((key) => row.give[key] !== undefined);
  if (asks.length && by !== x.me?.id) {
    for (const key of asks) delete row.give[key];
    const also = by ? `，提出人${x.was.people[by].name}也可以修改期望` : '';
    x.warn(row, `${lock}${also}。未采用`, asks[0] === 'wantShift' ? '期望班次' : '期望日期');
  }
  if (row.give.plan !== undefined) {
    delete row.give.plan;
    x.warn(row, `${lock}。未采用`, '计划班次');
  }
}
export function saveTarget(x: Job, row: Row): Saved {
  const was = row.ref?.table === 'targets' ? x.s.targets[row.ref.id] : null, given = str(row, 'content');
  const old = was ? x.s.contents[was.contentId] : row.ref ? x.s.contents[row.ref.id] : null;
  const demand = x.s.demands[old?.demandId ?? x.at.need('demand', str(row, 'demand')!, '需求')];
  const needTest = row.give.needTest === undefined ? undefined : row.give.needTest === '是';
  const train = str(row, 'train'), trainId = was?.trainId ?? (train ? x.at.need('train', train, '火车') : null);
  if (!was && demand.end) bad(`“${demand.name}”已${demand.end.kind}，不能新增交付目标`, '需求');
  if (!was && trainId) {
    if (demand.noTrain) bad('不随火车的需求没有交付目标，请清空火车', '火车');
    if (demand.track) bad('只跟踪的需求不设交付目标', '火车');
    if (x.s.trains[trainId].status !== '运行') bad(`${x.s.trains[trainId].name}已${x.s.trains[trainId].status}，不能新增交付目标`, '火车');
  }
  if (!trainId && (row.give.wantShift ?? row.give.wantDate ?? row.give.plan) !== undefined) bad('已填写期望或计划的，须填写火车', '火车');

  // 新建内容要放在最后：半路报错的，一样都不留下
  const expect = trainId ? expectOf(x, row, trainId) : undefined;
  const blank: Omit<Target, 'id' | 'contentId' | 'trainId'> = {
    expect: null, expects: [], plan: null, firstPlan: null, plans: [], agreedOn: null, merged: null, board: null, misses: [],
    released: null, withdrawn: null, hint: null,
  };
  let target: Target | null = trainId ? { ...blank, ...was, id: was?.id ?? '', contentId: old?.id ?? '', trainId } : null;
  // 期望变了，之前说好的不算数，再排一次计划才算
  if (target && expect) {
    const expects = target.expect ? [...target.expects, { ...target.expect, reason: x.reason }] : target.expects;
    target = { ...target, expect, agreedOn: null, expects };
  }
  if (target) target = plan(x, row, target);

  if (given) pass({ content: '交付内容' }, V.text(given, 'content', '请填写交付内容', 40));
  const name = given ?? old?.name ?? demand.name, found = old?.id ?? x.at.has.content.get(pair(demand.id, name));
  const content = found ? x.s.contents[found] : newContent(x, demand, name, needTest);
  if (needTest !== undefined && content.needTest !== needTest) x.s.contents[content.id] = { ...content, needTest };
  const label = content.name === demand.name ? demand.name : `${demand.name} · ${content.name}`;
  if (!target) return { ref: { table: 'contents', id: content.id }, kind: 'content', name: label, demandId: demand.id };
  target.id ||= x.id('T');
  target.contentId = content.id;
  x.s.targets[target.id] = target;
  const full = `${label} · ${x.s.trains[target.trainId].name}`;
  return { ref: { table: 'targets', id: target.id }, kind: 'target', name: full, demandId: demand.id };
}

/* ---------- SR 和 AR ---------- */

/** 部件表里没有的照原文记下：单据是别处写的，不逼着先建部件。 */
function partOf(x: Job, row: Row, was: Sr | Ar | null): Pick<Sr, 'componentId' | 'compText' | 'versionId' | 'verText'> {
  const part = str(row, 'component'), no = str(row, 'version');
  const componentId = part ? x.at.find('component', part, '部件') ?? null : was?.componentId ?? null;
  if (part && !componentId) x.warn(row, `“部件”表中未找到“${part}”，按原文记录`, '部件');
  const kept = was && componentId === was.componentId ? was.versionId : null;
  return {
    componentId, compText: part ?? was?.compText ?? '', versionId: no && componentId ? versionOf(x, row, componentId, no) : kept,
    verText: no ?? was?.verText ?? '',
  };
}
export function saveDoc(x: Job, row: Row): Saved {
  const sr = row.raw.kind === 'SR', no = row.ref?.id ?? str(row, 'no')!;
  const all: Record<Id, Sr | Ar> = sr ? x.s.srs : x.s.ars, was = Object.hasOwn(all, no) ? all[no] : null;
  const up = str(row, 'up');
  // 查过都对了再拼：拼的时候会顺手登记版本
  const doc = () => ({
    hits: [], missing: '', got: { by: x.by, on: x.today, pull: null }, managed: false, ...was,
    no, name: nameOf(row, was?.name, '名称', 200), up: up ? '有' as const : was?.up ?? '没写' as const, ...partOf(x, row, was),
  });
  if (sr) return saveSr(x, row, doc, was as Sr | null, up);
  if ((row.give.demand ?? row.give.content) !== undefined) x.warn(row, 'AR 的所属需求以上级 SR 为准，此处填写的内容未采用', '需求');
  if (!was && !up) bad('AR 须填写上级 SR 单号', '上级单号');
  if (up && !Object.hasOwn(x.s.srs, up)) bad(`未找到 SR“${up}”。请先在本表中填写这个 SR`, '上级单号');
  const old = was as Ar | null, work = numb(row, 'work') ?? old?.work ?? null, parent = x.s.srs[up ?? old?.srNo ?? ''];
  x.s.ars[no] = {
    ...doc(), managed: old?.managed ?? parent?.managed ?? false, srNo: up ?? old?.srNo ?? null,
    dev: names(row, 'dev') ?? old?.dev ?? [], test: names(row, 'test') ?? old?.test ?? [],
    work, unit: str(row, 'unit') ?? (old?.unit || (work === null ? '' : '人天')),
  };
  return { ref: { table: 'ars', id: no }, kind: 'ar', name: no, demandId: parent?.demandId ?? null };
}
type Doc = Omit<Sr, 'rrNo' | 'demandId' | 'contentId' | 'serve'>;
function saveSr(x: Job, row: Row, make: () => Doc, was: Sr | null, up: string | undefined): Saved {
  const named = str(row, 'demand'), rrNo = up ?? was?.rrNo ?? null;
  const byRr = () => list(x.s.demands).find(({ rr }) => rr && rr === rrNo)?.id ?? null;
  const demandId = was?.demandId ?? (named ? x.at.need('demand', named, '需求') : byRr());
  if (!was && !demandId) x.warn(row, '未填写需求，按上级 RR 号也未找到需求，仅登记单据，暂不归入需求', '需求');
  const all = demandId ? contentsOf(x, demandId) : [], content = str(row, 'content');
  const hit = content ? all.find(({ name }) => name === content) : all.length === 1 ? all[0] : undefined;
  if (content && !hit) bad(`需求下未找到交付内容“${content}”。请先在“交付目标”表中填写`, '交付内容');
  const doc = make(), contentId = was?.contentId ?? hit?.id ?? null;
  const live = list(x.s.targets).filter((one) => one.contentId === contentId && !one.withdrawn);
  const trains = contentId ? serveFor(x.s, { ...doc, contentId }).trains : [];
  // 说不清是哪几列的，先算给这项内容的每一列
  const serve = live.filter(({ trainId }) => !trains.length || trains.includes(trainId)).map(({ id }) => id);
  x.s.srs[doc.no] = {
    ...doc, managed: was?.managed || !!contentId, rrNo, demandId, contentId, serve: was?.serve.length ? was.serve : serve,
  };
  // 来源没给、由人补填的上级，不能留着来源查过的记号：RR 号的写法只照来源给的（Q-5）
  if (rrNo !== was?.rrNo) delete x.s.srs[doc.no].upGot;
  return { ref: { table: 'srs', id: doc.no }, kind: 'sr', name: doc.no, demandId };
}
