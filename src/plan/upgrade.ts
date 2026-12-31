// 1.2.0 的录入记录 → 2.0.0 的起点。纯函数：同样的记录、日历、今天，算出来总是一样。
// 只有一条原则：升级不能制造历史。1.x 里没有的事不补（没登记合入的不写成已合入，没有云侧火车就不建），
// 没地方放的不悄悄丢，写进 notes，由核对单列出来。旧记录本身一条不动，这里只读。
import { missedCandidate, predecessors, type AssignmentForecast } from '../core/assignment-forecast.ts';
import { buildAudit } from '../core/audit.ts';
import { calculateCalendar, OUTSIDE_CALENDAR, previousCivilDay, trainParamDefaults, type CalendarConfig, type CalendarResult } from '../core/calendar.ts';
import type { Assignment, Item, Person as OldPerson, TrainParam } from '../core/model.ts';
import { poolCapacity, type FrozenCapacity, type PoolCapacity } from '../core/pool-capacity.ts';
import { splitDays, toHundredths } from '../core/quantities.ts';
import { roleLevel, toolRole, toolRoles } from '../core/role-levels.ts';
import { changes, replay, type Snapshot } from '../data/replay.ts';
import type { Entry } from '../data/store.ts';
import { evenly } from './act-base.ts';
import type { Confirm, Content, Day, Demand, FrozenDay, Group, Id, Json, LogLine, Need, Other, Person, PlanStep, Round, Seg, Shift, ShiftFull, State, Target, Task, Train } from './types.ts';

/** 升级时要告诉人的一件事：id 是哪个对象，name 是它的名字。 */
export interface Note { kind: '无处存放' | '存放方式有变' | '需人工确认'; id: string; name: string; text: string }
export interface Upgraded { old: Snapshot; calendar: CalendarResult; capacity: PoolCapacity; commits: ReadonlyMap<string, readonly { train: string | null }[]>; state: State; logs: LogLine[]; notes: Note[] }

type Mark = { on: Day; by: Id; reason: string };

const BIMONTHLY = '双月版本';
/** 看板以外的依赖，名字最多几个字；更长的，全文留在说明里 */
const NAME = 40;
const round2 = (n: number) => Math.round(n * 100) / 100;
const dayOf = (entry: Entry): Day => entry.at.slice(0, 10);
const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];
const latest = (...dates: (Day | undefined)[]): Day | null => dates.reduce<Day | null>((max, date) => date && (!max || date > max) ? date : max, null);
const itemOf = (assignmentId: string) => assignmentId.slice(0, assignmentId.lastIndexOf('-'));
const seatOf = (row: Assignment) => ({ people: row.named ?? [], count: Math.max(row.people ?? 0, row.named?.length ?? 0), ratio: row.pct, groupId: row.poolId ?? null });
type Seat = ReturnType<typeof seatOf>;

/** 旧状态里只有最后的样子。改过几次承诺、哪天换的人、谁在哪天取消的，要边重放边记下来。 */
function follow(entries: readonly Entry[], config: CalendarConfig) {
  const revoked = new Set(entries.filter(({ kind }) => kind === 'entry.revoke').map(({ payload }) => payload.seq));
  const commits = new Map<string, (PlanStep & { train: string | null })[]>();
  const misses = new Map<string, Map<string, { entry: Entry; next: string | null; candidate: string | null }>>();
  const seats = new Map<string, { on: Day; seat: Seat }[]>();
  const born = new Map<string, Entry>();
  const cancelled = new Map<string, Entry>();
  const latestOf = new Map<string, Entry>();
  let calendar: CalendarResult | undefined;
  const at = (state: Snapshot) => calendar ??= calculateCalendar(config, state.trainParams, 100);
  const commit = (id: string, train: string | null, entry: Entry, state: Snapshot) => {
    const list = commits.get(id) ?? [];
    if ((last(list)?.train ?? null) === train) return;
    const dated = at(state).trains.find((one) => one.train === train);
    list.push({ train, shiftId: train, release: dated && 'release' in dated ? dated.release : null, on: dayOf(entry), by: entry.by, reason: entry.reason ?? '' });
    commits.set(id, list);
  };
  const old = replay(entries, (entry, state, run) => {
    run();
    if (revoked.has(entry.seq)) return;
    const { kind, payload, target: { type, id } } = entry;
    if (kind === 'train.param') calendar = undefined;
    latestOf.set(`${kind}:${id}`, entry);
    if (type !== 'item' && type !== 'assignment') return;
    const item = state.items.get(type === 'item' ? id : itemOf(id))?.value;
    if (!item) return;
    if (!born.has(item.id)) born.set(item.id, entry);
    commit(item.id, item.committedTrain ?? null, entry, state);
    if (kind === 'train.boarding') {
      const train = String(payload.train), list = misses.get(id) ?? new Map();
      if (payload.boardedTrain) list.delete(train);
      else {
        const candidate = missedCandidate(at(state), entry);
        list.set(train, { entry, next: typeof payload.nextTrain === 'string' ? payload.nextTrain : null, candidate: candidate && candidate !== OUTSIDE_CALENDAR ? candidate : null });
      }
      misses.set(id, list);
    }
    for (const row of item.assignments ?? []) {
      if (!born.has(row.id)) born.set(row.id, entry);
      if (row.cancelledOn && !cancelled.has(row.id)) cancelled.set(row.id, entry);
      if (!row.actualStart) continue;
      const list = seats.get(row.id) ?? [], seat = seatOf(row);
      if (JSON.stringify(last(list)?.seat) !== JSON.stringify(seat)) list.push({ on: dayOf(entry), seat });
      seats.set(row.id, list);
    }
  });
  return { old, commits, misses, seats, born, cancelled, latestOf };
}

export function upgradeState(entries: readonly Entry[], config: CalendarConfig, today: Day): Upgraded {
  const { old, commits, misses, seats, born, cancelled, latestOf } = follow(entries, config);
  if (!old.pooled && old.items.size) throw new Error('这是第一版的库：请先用 1.2.0 的程序运行 migrate-v1，再升级到 2.0.0');
  const scale = old.pooled ? 100 : 1; // 只有第一版的记录里人天不是百分之一
  const items = [...old.items.values()].map(({ value }) => value);
  const notes: Note[] = [], logs: LogLine[] = [];
  let seq = 0;
  const newId = (prefix: string) => `${prefix}${++seq}`;
  const note = (kind: Note['kind'], id: string, name: string, text: string) => { notes.push({ kind, id, name, text }); };

  /* ---------- 日历：承诺过、上过车、发布过的班次都要有，哪怕不在日历的年份里 ---------- */
  const used = new Set([...commits.values()].flat().map(({ train }) => train)
    .concat(items.map((item) => item.boardedTrain ?? null), [...misses.values()].flatMap((list) => [...list].flatMap(([train, { next }]) => [train, next])),
      [...old.firstCommits.values()].map(({ train }) => train), [...old.reports.keys()]).filter((train): train is string => !!train && train !== BIMONTHLY));
  const params = new Map(old.trainParams);
  for (const train of used) if (!params.has(train)) params.set(train, { value: { train } as TrainParam, sourceRef: { seq: 0 }, fieldSources: {} });
  const calendar = calculateCalendar(config, params, scale);
  const capacity = poolCapacity(old, calendar, today);

  /* ---------- 人和组 ---------- */
  const oldPeople = [...old.people.values()].map(({ value }) => value);
  const findPerson = (ref: string | null | undefined): OldPerson | undefined => ref == null ? undefined
    : old.people.get(ref)?.value ?? oldPeople.find(({ empNo }) => empNo === ref) ?? oldPeople.find(({ name }) => name === ref);
  const who = (id: string | null | undefined): Id | null => findPerson(id)?.id ?? null;
  const people: State['people'] = {}, groups: State['groups'] = {};
  for (const person of oldPeople) {
    const roles = [...new Set(person.roles.map(toolRole))], gone = roles.filter((role) => !toolRoles.includes(role));
    if (gone.length) note('无处存放', person.id, person.name, `角色“${gone.join('、')}”已取消，在 1.2.0 中也没有权限，未保留`);
    people[person.id] = {
      id: person.id, name: person.name, ...person.empNo ? { empNo: person.empNo } : {}, roles: roles.filter((role) => toolRoles.includes(role)),
      groupId: person.poolId ?? null, max: person.poolId ? person.pct ?? 100 : 0, leaves: [], active: !(person.leaveDate && person.leaveDate < today),
      ...person.joinDate ? { joinOn: person.joinDate } : {}, ...person.leaveDate ? { leaveOn: person.leaveDate } : {},
      ...!person.poolId && latestOf.has(`intake.keep:${person.id}`) ? { apart: true as const } : {},
    } satisfies Person;
  }
  for (const { value: leave } of old.leaves.values()) {
    const person = findPerson(leave.person);
    if (person) people[person.id].leaves.push({ id: leave.id, from: leave.from, to: leave.to, why: leave.note ?? '' });
    else note('无处存放', leave.id, leave.person, `名单中没有此人，${leave.from}～${leave.to} 的请假或借调未保留`);
  }
  for (const { value: pool } of old.pools.values()) {
    const counted = pool.source === '按人数' ? (pool.tiers ?? []).reduce((sum, { people: n, pct }) => sum + n * pct, 0) / 100 : 0;
    // 1.2.0 的待确认组不算产能。2.0.0 没有“待确认”，先按 0 人的人数组放着，人还挂在组里，确认以后改成名单
    groups[pool.id] = { id: pool.id, name: pool.name, kind: pool.category, mode: pool.pending || pool.source === '按人数' ? '人数' : '名单',
      headcount: pool.pending ? 0 : counted, leadId: who(pool.leader) } satisfies Group;
    if (pool.pending) note('需人工确认', pool.id, pool.name, '该组尚未确认，1.2.0 不计其产能，升级后暂记为 0 人。确认后请改为按名单计算，或填写人数');
    if ((pool.tiers?.length ?? 0) > 1 || pool.tiers?.some(({ pct }) => pct !== 100)) {
      const text = `原人数分档：${pool.tiers!.map(({ people: n, pct }) => `${n} 人 ${pct}%`).join('、')}，已折算为 ${counted} 人`;
      facts(null, 'group', pool.id, text);
      note('存放方式有变', pool.id, pool.name, text);
    }
  }

  /* ---------- 一列火车，逐班保留 ---------- */
  const { defaults } = config;
  const active = oldPeople.filter(({ id }) => people[id].active);
  const bosses = active.filter(({ id }) => people[id].roles.includes('开发经理'));
  const managers = (bosses.length ? bosses : active.filter(({ roles }) => roleLevel(roles, old.roleLevels) >= 4)).map(({ id }) => id);
  const trainId = newId('T'), firstDay = entries[0] ? dayOf(entries[0]) : today;
  const cloudPools = [...old.pools.values()].filter(({ value }) => value.side === '云侧').map(({ value }) => value.id);
  const cloud = cloudPools.length || items.some((item) => item.assignments?.some(({ side }) => side === '云侧')) ? newId('c') : null;
  const train: Train = {
    id: trainId, name: '版本火车', short: '版本', color: 1, status: '运行', managers, components: cloud ? [cloud] : [],
    // 1.2.0 的众测天数里含修问题的那几天，所以修复预留是 0，发布日往前推出来的日子才一样
    rule: { cycle: { kind: '每月', day: defaults.releaseDay }, crowd: true, crowdDays: defaults.crowdDays, fixDays: 0, testDays: defaults.fullTestDays, testPd: defaults.fullTestPersonDays, lead: 0 },
    on: firstDay, by: managers[0] ?? '系统:升级',
  };
  if (calendar.trains.length) note('需人工确认', trainId, train.name, `原发布安排已转为一列火车“${train.name}”，管理人${managers.length ? '暂定为全部开发经理' : '暂缺，因为名单中没有开发经理'}。请核对火车名和管理人`);
  if (cloud) note('存放方式有变', cloud, '云侧', `云侧提前封版已改为部件“云侧”的提前就绪天数，逐班保留；未另建云侧火车。以后新增的班次需自行填写云侧提前天数（1.2.0 默认 ${defaults.cloudAheadDays} 天）`);
  const shifts: State['shifts'] = {};
  for (const one of calendar.trains) {
    const param = old.trainParams.get(one.train)?.value, stop = last(entries.filter(({ kind, target, payload }) => kind === 'train.param' && target.id === one.train && (payload.depart as string[] | undefined)?.[1] === '否'));
    const base = (trainParamDefaults(config, one.train, ['releaseDate']) as Record<string, { value: unknown } | null>).releaseDate?.value as Day | undefined;
    const release = 'release' in one ? one.release : param?.releaseDate ?? base;
    if (!release) { note('无处存放', one.train, one.train, `班次${'problem' in one ? `“${one.problem}”` : ''}，无法算出发布日，未建立班次`); continue; }
    if ('problem' in one) note('需人工确认', one.train, one.train, `该班次在 1.2.0 中已有问题：${one.problem}。已按发布日 ${release} 建立，请核对`);
    const { crowdDays, fullTestDays: testDays, fullTestPersonDays: testPd, cloudAheadDays } = one.params;
    const report = old.reports.get(one.train), releasedOn = report?.payload.releasedOn as Day | undefined;
    const full = capacity.shared.filter((share) => share.train === one.train).flatMap(({ category, totals }): ShiftFull[] => Object.entries(totals)
      .filter(([, pd]) => pd > 0).map(([groupId, pd]) => ({ groupId, kind: category === '测试' ? '全量测试' : '开发修复', pd: pd / scale, people: [] })));
    shifts[one.train] = {
      id: one.train, trainId, no: one.train, kind: '常规', base: base ?? release,
      over: { ...base && release !== base ? { release } : {}, ...crowdDays !== defaults.crowdDays ? { crowdDays } : {},
        ...testDays !== defaults.fullTestDays ? { testDays } : {}, ...testPd !== defaults.fullTestPersonDays ? { testPd } : {} },
      maps: cloud ? [{ componentId: cloud, versionId: null, lead: cloudAheadDays }] : [], repairOf: null, full: one.depart ? full : [],
      released: releasedOn ? { on: releasedOn, by: report!.by, reason: report!.reason ?? '', planned: release, ...reported(report!, scale) } : null,
      ...one.params.note ? { note: one.params.note } : {},
      ...one.depart ? {} : { off: { on: stop ? dayOf(stop) : firstDay, by: stop?.by ?? '系统:升级', reason: stop?.reason || '1.2.0 中已设为不发车' } },
    } satisfies Shift;
    if (typeof report?.payload.onTime === 'boolean') facts(null, 'shift', one.train, `发布报告中填写为“${report.payload.onTime ? '按时' : '未按时'}发车”`);
    const lost = capacity.shared.filter((share) => share.train === one.train && share.unallocated);
    for (const { category, unallocated } of lost) note('需人工确认', one.train, one.train, `${category === '测试' ? '全量测试' : '开发修复'} ${unallocated / scale} 人天没有可分配的组，1.2.0 中也未分配`);
  }
  if (Object.values(shifts).some(({ full }) => full.length)) note('存放方式有变', trainId, train.name, '各班次全量测试、开发修复分到各组的人天，已按升级时 1.2.0 的计算结果固定。以后组员变动时不再自动重新分配，需调整时在班次中修改');
  const shiftAt = (id: string | null | undefined): Id | null => id && shifts[id] ? id : null;

  /** 起点以前的一句变更记录。没有别的字段能放的旧内容也放这里。 */
  function facts(demandId: Id | null, kind: string, objId: Id, text: string) {
    logs.push({ id: newId('u'), on: today, by: null, type: 'upgrade', kind, objId, demandId, text: `从 1.2.0 升级：${text}`, reason: '', from: '看板' });
  }

  /* ---------- 需求、交付内容、交付目标、任务 ---------- */
  const demands: State['demands'] = {}, contents: State['contents'] = {}, targets: State['targets'] = {}, tasks: State['tasks'] = {}, needs: State['needs'] = {}, rounds: State['rounds'] = {};
  const waiting = (item: Item) => (item.decision ?? '待接纳') === '待接纳' || item.decision === '退回';
  // 已排期的按班次先后，等排期的按原来排的队
  const rank = (item: Item): [number, string | number, string] => waiting(item) ? [1, item.queueOrder ?? Number.MAX_SAFE_INTEGER, item.id] : [0, item.committedTrain ?? '~', item.id];
  items.sort((a, b) => { const x = rank(a), y = rank(b), i = x.findIndex((value, index) => value !== y[index]); return i < 0 ? 0 : x[i] < y[i] ? -1 : 1; });

  for (const item of items) {
    const { id } = item, decision = item.decision ?? '待接纳', rows = item.assignments ?? [], forecasts = capacity.forecasts.get(id)!;
    const steps = commits.get(id) ?? [], first = old.firstCommits.get(id), board = old.boarding.get(id), missed = [...misses.get(id) ?? []];
    const by = who(item.proposer), on = item.proposedOn ?? (born.has(id) ? dayOf(born.get(id)!) : today);
    const mark = (kind: string, fallback: string): Mark => { const entry = latestOf.get(`${kind}:${id}`); return { on: entry ? dayOf(entry) : item.cancelledOn ?? today, by: entry?.by ?? '系统:升级', reason: entry?.reason ?? fallback }; };
    // 排过班次的历史不能丢，所以现在不随火车了也留着交付目标，记成已撤出
    const history = steps.some(({ train: one }) => shiftAt(one)) || !!shiftAt(item.boardedTrain) || !!shiftAt(first?.train) || missed.length > 0;
    const bimonthly = item.committedTrain === BIMONTHLY, rides = (item.withTrain ?? item.type === '需求') && !bimonthly;
    // 改成不随火车、改成双月版本的那一次，就是最后一次改承诺
    const turn = last(steps), off = turn && !shiftAt(turn.train) ? turn : mark('item.accept', '');
    const gone: Mark | null = decision === '已取消' ? mark('item.cancel', '1.2.0 里已取消')
      : !rides ? { on: off.on, by: off.by!, reason: bimonthly ? '随双月版本发布，不随火车' : `改为不随火车发布${off.reason ? `：${off.reason}` : ''}` }
        : decision === '跟踪中' ? { ...mark('item.track', ''), reason: '改为只跟踪' }
          : item.closed && !item.boardedTrain ? mark('item.close', '1.2.0 里已关闭，没有上车') : null;
    const targetId = history || rides && decision !== '跟踪中' ? `G-${id}` : null;
    const onTrain = !!targetId && (!gone || decision === '已取消' && rides);

    for (const row of rows) tasks[row.id] = taskOf(row);
    // 还有没开始的任务要等外部依赖，才记成依赖；用不上了的、没有交付目标可挂的，写进说明。
    // 指定了开始日的，1.2.0 按那天算，不等就绪日
    const waits = rows.filter(({ id: key, phase, manualStart }) => phase !== '配合测试' && !manualStart && tasks[key].serves.length && ['等分配', '等开始'].includes(tasks[key].state));
    const needId = item.dependency && onTrain && !gone && !item.closed && !item.boardedTrain && (!rows.length || waits.length) ? newId('N') : null;
    if (needId) {
      for (const row of waits) tasks[row.id].startOn = beginOf(row);
      needs[needId] = { id: needId, upKind: 'out', upId: item.dependency!.slice(0, NAME), readyOn: item.dependencyReady ?? null, scope: '', downTargetIds: [targetId!],
        cond: rows.length && waits.every(({ phase }) => phase === '测试') ? '接口可联调' : '设计完成', blockTaskIds: waits.map((row) => row.id), by, on, past: [] } satisfies Need;
    }

    const lines = [item.note, item.preconditions && `前提条件：${item.preconditions}`, item.dependency && !(needId && item.dependency.length <= NAME) && `外部依赖：${item.dependency}${item.dependencyReady ? `（${item.dependencyReady} 就绪）` : ''}`,
      !by && item.proposer && `提出人：${item.proposer}`].filter(Boolean);
    if (!by && item.proposer) note('需人工确认', id, item.name, `提出人“${item.proposer}”不在名单中，已写入需求说明`);
    demands[id] = {
      id, name: item.name, desc: lines.join('\n'), kind: item.type === '需求' ? '需求' : '专项', rr: null, by, on, noTrain: !onTrain,
      dueOn: onTrain ? null : item.expectedRelease ?? null, scopeTBD: decision === '退回', legacy: true,
      ...item.urgency ? { urgent: item.urgency } : {}, ...item.urgencyReason ? { urgentWhy: item.urgencyReason } : {},
      ...item.totalPersonDays === undefined ? {} : { pd: item.totalPersonDays / scale },
      ...decision === '跟踪中' ? { track: true as const } : {}, ...decision === '退回' ? { back: mark('item.reject', '') } : {},
      ...decision === '已取消' ? { end: { kind: '取消' as const, ...gone! } } : item.closed ? { end: { kind: '关闭' as const, ...mark('item.close', '1.2.0 里已关闭') } } : {},
    } satisfies Demand;
    if (item.type === '穿刺') { facts(id, 'demand', id, '原类型为“穿刺”，已归入专项'); note('存放方式有变', id, item.name, '原类型为“穿刺”，已归入专项，并写入变更记录'); }
    if (bimonthly) { facts(id, 'demand', id, '原随双月版本发布，已改为不随火车'); note('存放方式有变', id, item.name, '原随双月版本发布，已改为不随火车的需求'); }
    if (item.cloud) facts(id, 'demand', id, `涉及云侧：${item.cloud}`);
    if (item.acceptance && !rows.some(({ reportNo }) => reportNo)) facts(id, 'demand', id, `${item.acceptance.date} 验收通过${item.acceptance.reportNo ? `，报告 ${item.acceptance.reportNo}` : ''}`);
    const contentId = `C-${id}`;
    if (targetId) {
      contents[contentId] = { id: contentId, demandId: id, name: item.name, by, on, needTest: !rows.length || rows.some(({ phase, cancelledOn }) => phase === '测试' && !cancelledOn) } satisfies Content;
      targets[targetId] = targetOf(targetId, contentId);
    }

    function targetOf(own: Id, content: Id): Target {
      const plans = steps.map(({ train: one, release, on: when, by: whose, reason }): PlanStep => ({ shiftId: shiftAt(one), release: shiftAt(one) ? release : null, on: when, by: whose, reason }));
      // 导入带来的首次承诺，可能比记录里第一次写的班次更早
      const start = shiftAt(first?.train), at = plans.find(({ shiftId }) => shiftId === start);
      if (start && plans[0]?.shiftId !== start) plans.unshift({ shiftId: start, release: at?.release ?? dateOf(start), on: first!.at.slice(0, 10), by: first!.by, reason: '首次承诺' });
      while (plans[0] && !plans[0].shiftId) plans.shift();
      const head = plans[0], now = last(plans), rode = shiftAt(item.boardedTrain), boarded = rode && board?.payload.boardedTrain === item.boardedTrain ? board : undefined;
      if (item.boardedTrain && !rode) note('无处存放', id, item.name, `上车班次 ${item.boardedTrain} 未建立`);
      const sign = boarded ? { on: dayOf(boarded), by: boarded.by } : { on: born.has(id) ? dayOf(born.get(id)!) : on, by: '系统:升级' };
      if (rode && !boarded) note('需人工确认', id, item.name, `已登记上车 ${rode}，1.2.0 中没有登记日期和登记人，暂按录入日期 ${sign.on} 记录`);
      return {
        id: own, contentId: content, trainId, expect: item.expectedRelease ? { shiftId: null, date: item.expectedRelease, on, by } : null, expects: [],
        plan: now?.shiftId ?? null, firstPlan: head ? { shiftId: head.shiftId!, release: head.release ?? dateOf(head.shiftId!), on: head.on, by: head.by } : null, plans,
        agreedOn: now?.shiftId ? now.on : null, merged: boarded?.payload.merged === true ? sign : null, board: rode ? { shiftId: rode, ...sign } : null,
        misses: missed.flatMap(([one, { entry, next, candidate }]) => shiftAt(one) ? [{ shiftId: one, on: dayOf(entry), by: entry.by, reason: entry.reason ?? '', nextId: shiftAt(next), candId: shiftAt(candidate) }] : []),
        released: rode && shifts[rode].released ? { shiftId: rode, on: shifts[rode].released!.on } : null,
        withdrawn: rode ? null : gone,
      };
    }

    /** 没指定开始日的，最早哪天。前面的正好在排好的开始日那天做完，1.2.0 从下一个工作日起；2.0.0 会当成就定在那天，所以在这里往后写 */
    function beginOf(row: Assignment) {
      const ends = row.phase === '配合测试' ? [] : predecessors(row, rows).map((key) => forecasts.get(key)).flatMap((one) => one?.finished && one.finishedOn ? [calendar.workdays.next(one.finishedOn)] : []);
      return latest(row.trialStart, item.earliestStart, ...ends);
    }

    function taskOf(row: Assignment): Task {
      const f: AssignmentForecast | undefined = forecasts.get(row.id), seat = seatOf(row), support = row.phase === '配合测试';
      const stop = row.cancelledOn ?? (f?.finished || row.finished ? undefined : item.cancelledOn), done = !stop && (f?.finished || !!row.finished);
      const follows = support && (row.follows ?? []).some((key) => rows.some((one) => one.id === key && one.actualStart));
      // 配合测试跟着测试走：测试有实际开始日，它才有
      const startedOn = row.actualStart ?? (support && row.confirmed && follows ? f?.from ?? null : null), going = !done && !stop && row.confirmed && !!startedOn;
      const doneOn = stop ?? (done ? row.actualFinish ?? f?.finishedOn ?? null : null), pd = (row.personDays ?? 0) / scale;
      if (done && !doneOn) note('需人工确认', row.id, `${item.name} · ${row.phase}`, '1.2.0 中为已完成，但没有完成日期');
      let left = done || stop || support ? 0 : pd, leftFrom: Day | null = null;
      if (going && !support) {
        leftFrom = f?.from ?? startedOn;
        if (row.remainingAsOf && row.remaining != null) {
          // 旧的“剩余天数”是几个工作日，换成人天：天数 × 人数 × 每人每天投入
          left = round2(row.remaining * seat.count * seat.ratio / 100);
          if (!leftFrom || row.remainingAsOf >= leftFrom) leftFrom = calendar.workdays.next(row.remainingAsOf) ?? row.remainingAsOf;
        }
      }
      const past = support ? [{ on: startedOn ?? on, seat }] : seats.get(row.id) ?? [{ on: startedOn ?? on, seat }];
      const segs = !startedOn ? [] : past.flatMap(({ seat: one, on: when }, index): Seg[] => {
        const from = index && when > startedOn ? when : startedOn, next = past[index + 1]?.on, to = next ? previousCivilDay(next) : doneOn;
        return to && to < from ? [] : [{ from, to, ...one }];
      });
      const plan = row.planned ? { start: row.planned.from, end: row.planned.to } : null, made = born.get(row.id);
      if (row.phase === '测试' && done && row.actualFinish) {
        const roundId = newId('R');
        rounds[roundId] = { id: roundId, testId: row.id, no: 1, result: '通过', on: row.actualFinish, by: latestOf.get(`assign.finish:${row.id}`)?.by ?? '系统:升级', targetIds: targetId ? [targetId] : [],
          report: row.reportNo ?? '', reason: '', scope: '全部', fixIds: [] } satisfies Round;
      }
      return {
        id: row.id, demandId: id, phase: row.phase, name: item.name, groupId: row.poolId ?? null, people: seat.people, count: seat.count, ratio: row.pct,
        ownerId: row.owner ?? (row.confirmed && row.poolId ? groups[row.poolId]?.leadId ?? null : null), pd, left, leftFrom,
        startOn: row.manualStart ?? latest(beginOf(row) ?? undefined, item.dependencyReady), startedOn, doneOn,
        state: stop ? '已取消' : done ? '已完成' : !row.confirmed ? '等分配' : going ? '进行中' : '等开始',
        after: (support ? row.follows ?? [] : predecessors(row, rows)).filter((key) => rows.some((one) => one.id === key)),
        // “不限”的是配置类的工作，不赶封版：不挂交付目标，免得没做完时把目标算成赶不上
        serves: targetId && (support || row.side !== '不限') ? [targetId] : [], componentId: row.side === '云侧' ? cloud : null, versionId: null, srNo: null, arNos: [],
        plan, firstPlan: plan, plans: [], segs, suggest: null, fixOf: null, reason: stop ? cancelled.get(row.id)?.reason ?? gone?.reason ?? '' : '', by: who(made?.by), on: made ? dayOf(made) : on,
        scope: '', needBy: null, refPd: null, reply: null, asks: [], ...row.supportFor ? { supportFor: row.supportFor } : {},
        ...typeof row.span === 'number' ? { span: row.span } : {}, ...row.actualPersonDays === undefined ? {} : { actualPd: row.actualPersonDays / scale },
      } satisfies Task;
    }
  }
  function dateOf(shiftId: Id): Day { return shifts[shiftId].over.release ?? shifts[shiftId].base; }

  /* ---------- 需求外的工作、预留人手 ---------- */
  const others: State['others'] = {}, reserve = new Map<string, number>();
  for (const { value: use } of old.bufferUses) for (const date of calendar.workdays.between(use.from, use.to)) {
    const key = `${use.poolId}:${date}`;
    reserve.set(key, (reserve.get(key) ?? 0) + (toHundredths(use.people) ?? 0));
  }
  for (const { value: work } of old.parallel.values()) {
    const kind = work.type === '缓冲' ? '预留' : work.type, name = work.name ?? (kind === '预留' ? '机动人力' : kind);
    const put = (id: Id, from: Day, to: Day, seat: Pick<Other, 'count' | 'ratio' | 'pd'>) => {
      others[id] = { id, name, personId: work.personId ?? null, groupId: work.personId ? people[work.personId]?.groupId ?? null : work.poolId ?? null, from, to, ...seat, ...kind === '预留' ? { kind } : {} } satisfies Other;
    };
    if (kind !== '预留' && name !== kind) facts(null, 'other', work.id, `原类别为“${kind}”`);
    if (work.note) facts(null, 'other', work.id, `说明：${work.note}`);
    if (work.personId) { put(work.id, work.from, work.to, { count: 1, ratio: work.pct ?? 0 }); continue; }
    const dates = calendar.workdays.between(work.from, work.to);
    if (!work.poolId || !dates.length) { note('无处存放', work.id, name, `${work.from}～${work.to}，${work.personDays / scale} 人天：${work.poolId ? '该时段没有工作日' : '未填写所属的组'}，1.2.0 中也未计入占用`); continue; }
    // 一共几人天，按天均摊。预留已经动用的那几天先扣掉，前后各成一段，各带各的总数
    const portions = splitDays(work.personDays, dates.length), spent = dates.map((date, index) => {
      const key = `${work.poolId}:${date}`, taken = kind === '预留' ? Math.min(portions[index], reserve.get(key) ?? 0) : 0;
      if (taken) reserve.set(key, reserve.get(key)! - taken);
      return taken;
    });
    let part = 0;
    for (let i = 0; i < dates.length;) {
      let end = i;
      while (end + 1 < dates.length && spent[end + 1] === spent[i]) end++;
      const each = work.personDays / dates.length - spent[i], days = end - i + 1, pd = round2(each * days / scale);
      if (pd > 0) put(part++ ? `${work.id}-${part}` : work.id, i ? dates[i] : work.from, end === dates.length - 1 ? work.to : dates[end], { ...evenly(pd, days), pd });
      i = end + 1;
    }
    if (spent.some(Boolean)) note('存放方式有变', work.id, name, `${work.from}～${work.to} 合计 ${work.personDays / scale} 人天，已动用的日期已从预留中扣除，拆分为 ${part} 段`);
  }

  /* ---------- 没有对应的，写进核对单 ---------- */
  for (const entry of old.savedTrials.values()) {
    const result = (entry.payload.result ?? entry.payload) as { train?: string }, item = old.items.get(entry.target.id)?.value;
    const what = `${entry.byName}于 ${dayOf(entry)} 保存过试算，当时预计 ${result.train ?? '未定'}`;
    if (item) facts(item.id, 'demand', item.id, what);
    note('无处存放', entry.target.id, item?.name ?? entry.target.id, `${what}。2.0.0 不保存试算，未转为任务${item ? '，已写入变更记录' : ''}`);
  }

  /* ---------- 每年两组确认：把当时的数也带过来，才说得出“确认后改过几处” ---------- */
  for (const [key, { payload, by, at }] of old.confirmations) {
    const [year, group] = key.split(':'), values = Object.entries(payload.values as Record<string, Record<string, { value: unknown } | null>>);
    const was: Confirm['was'] = Object.fromEntries(values.filter(([id]) => shifts[id]).map(([id, cells]): [Id, Confirm['was'][Id]] => {
      const at = (field: string) => (cells[field]?.value ?? null) as Json, pd = (field: string) => Number(at(field) ?? 0) / scale;
      return [id, group === 'plan' ? { release: at('releaseDate'), crowdDays: at('crowdDays'), lead: at('cloudAheadDays'), off: at('depart') === '否' }
        : { testDays: at('fullTestDays'), testPd: pd('fullTestPersonDays'), fixPd: pd('devFixPersonDays') }];
    }));
    ((train.confirms ??= {})[year] ??= {})[group === 'plan' ? 'dates' : 'tests'] = { on: at.slice(0, 10), by, was };
  }

  /* ---------- 旧的改动，按需求、任务、班次能看到 ---------- */
  const history = buildAudit(entries).rows.flatMap((row): LogLine[] => {
    const { type, id, name } = row.target, demandId = type === 'item' ? id : type === 'assignment' ? itemOf(id) : null;
    let kind = { item: 'demand', assignment: 'task', train: 'shift', report: 'shift' }[type], objId = id;
    if (!kind) return [];
    // 1.2.0 的排期、分工都记在需求上。2.0.0 分别记在交付目标、任务上，变更记录按它归到“计划”“任务与人员”
    if (kind === 'demand' && ['item.accept', 'item.recommit', 'train.boarding'].includes(row.kind)) { kind = 'target'; objId = targets[`G-${id}`] ? `G-${id}` : id; }
    if (kind === 'demand' && row.type === '任务') {
      const mine = row.refs.flatMap((ref) => ref.startsWith('assignment:') ? [ref.slice('assignment:'.length)] : []);
      kind = 'task'; objId = mine.length === 1 && tasks[mine[0]] ? mine[0] : id;
    }
    const did = row.title.slice(name.length + 1), more = row.summary ?? row.changes.map((change) => change.text).join('；');
    const text = row.created && type === 'item' ? `${did}：${name}` : more ? `${did}：${more}` : did;
    return [{ id: `v${row.seq}`, on: row.at.slice(0, 10), by: who(row.by), type: row.kind, kind, objId, demandId, text, reason: row.reason ?? '', from: '1.2.0' }];
  });

  const { source, range, holidays, workWeekends } = config;
  const state: State = {
    v: 2, today, seq, sourceOn: false, roleLevels: { ...old.roleLevels }, calendar: { source, range, holidays, workWeekends, edits: {} }, people, groups,
    components: cloud ? { [cloud]: { id: cloud, name: '云侧', project: '', srcId: null, by: '手填', testToo: true, devGroups: cloudPools.filter((id) => groups[id].kind === '开发'), testGroups: cloudPools.filter((id) => groups[id].kind === '测试') } } : {},
    versions: {}, trains: calendar.trains.length ? { [trainId]: train } : {}, shifts, demands, order: items.map(({ id }) => id), contents, targets, srs: {}, ars: {}, tasks, needs, rounds, others, loans: {}, hands: {}, diffs: {},
    applies: Object.fromEntries([...old.joins].map(([id, join]) => [id, { ...join }])), refresh: { last: null, at: {}, runs: [], gaps: [] },
  };
  // 落库、冲突检查都不许有 undefined，这里去掉，和存一圈再读出来的一样。NaN 存一圈会悄悄变成 null，所以当场报错，库退回原样
  const whole = (key: string, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`升级算出了不对的数（${key}），没有升级`);
    return value;
  };
  return { old, calendar, capacity, commits, state: JSON.parse(JSON.stringify(state, whole)) as State, logs: [...history, ...logs], notes };
}

/** 1.x 冻结表里一行的 data，换成 2.0.0 的写法。只换写法，数照旧，不重算；认不出来的返回 null。 */
export function pastOf(data: unknown): FrozenDay | null {
  const { persons, pools } = (data ?? {}) as Partial<FrozenCapacity>;
  return !persons || !pools ? null : {
    v: 2,
    people: Object.fromEntries(Object.entries(persons).map(([id, { cap, unavailable, occ }]) =>
      [id, { used: occ.reduce((sum, { pct }) => sum + pct, 0), cap, leave: unavailable ? '请假' : '', items: occ.map(({ src, pct }): [string, number] => [src, pct]) }])),
    groups: Object.fromEntries(Object.entries(pools).map(([id, { occ, cap }]) => [id, { used: occ, cap }])),
  };
}

/** 发布以后补填的几个数。 */
function reported({ payload }: Entry, scale: number): { defects?: number; testPd?: number } {
  const { defects, fullTestPersonDays: spent } = payload;
  return { ...typeof defects === 'number' ? { defects } : {}, ...typeof spent === 'number' ? { testPd: spent / scale } : {} };
}
