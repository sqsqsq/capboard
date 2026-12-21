import type { Impact } from '../core/impact.ts';
import { fullTestMark } from '../core/calendar-confirm.ts';
import type { PoolImpact } from '../core/pool-impact.ts';
import { effectiveLevel, effectiveRoleLevels, roleLevel, toolRole, type AccountRules } from '../core/role-levels.ts';
import { freeSoon } from '../core/capacity.ts';
import { dayText } from '../core/audit.ts';
import type { Train } from '../core/calendar.ts';
import { intakeHandlers, intakeStarts, pendingIntakes } from '../core/intake.ts';
import type { Identity, Item, Person, Role } from '../core/model.ts';
import { onDays, spaced } from '../core/wording.ts';
import { requestFields } from '../core/request-fields.ts';
import type { Entry, NewImport } from '../data/store.ts';
import { isProposer } from './permissions.ts';
import { estimated } from './routes/items.ts';
import type { Notice, NoticeKind, Notifier } from './providers.ts';
import type { View } from './views.ts';
import { ownerOf } from './routes/assignments.ts';
import { isJoinEntry } from './routes/join.ts';
import { accountKey } from './auth.ts';

const itemLink = (id: string) => `/#items/${encodeURIComponent(id)}`;

export function recipients(view: View, rules?: AccountRules) {
  const people = [...view.state.people.values()].map(({ value }) => value)
    .filter((person) => !person.leaveDate || person.leaveDate >= view.today);
  // 按有效角色找（D-172，R-18）：存着旧的“版本经理”的人按开发经理算；第一版找“版本经理”的照旧
  const withRole = (role: Role) => people.filter((person) => person.roles.some((own) => own === role || toolRole(own) === role));
  return { people, withRole, versions: view.pooled ? people.filter((person) => effectiveLevel(person, view.state.roleLevels, rules) >= 4) : withRole('版本经理'), testers: withRole('测试经理'),
    lead: (group?: string) => group ? withRole('开发组长').filter((person) => person.group === group) : [],
    proposer: (item: Item) => people.filter((person) => isProposer(person, item)) };
}

export type Note = {
  kind: NoticeKind; title: string; link: string;
  /** 正文里这一行；不写就是标题。 */
  line?: string;
  /** 改承诺那条 `train-changed`（“{需求}承诺班次改为 …”）；预计换班的不带。 */
  commit?: boolean;
};

/** 合成一条时标题取最要紧的一种（5.10 节，D-179 补定 ⑤）：新的预计延期 → 超载 → 承诺班次改了 → 班次的日子变了 → 其余照现有顺序。 */
function rank(note: Note): number {
  if (note.kind === 'delay' || note.kind === 'miss-risk') return 0;
  if (note.kind === 'overload') return 1;
  if (note.kind === 'train-changed' && note.commit) return 2;
  return note.kind === 'train-dates' ? 3 : 4;
}

/** 合成一条时取哪一条做标题（`kind`、`link` 跟着它）；一样要紧的取先加进去的。正文不另排。 */
export function headline(notes: readonly Note[]): Note {
  return notes.reduce((best, note) => rank(note) < rank(best) ? note : best);
}

/** 班次的哪几个日子变了（D-179）：是否发车、封版、云侧封版、全量测试、众测、发布日；备注、人天不看。 */
function trainDateChanges(before: Train, after: Train): string[] {
  const changes: string[] = [];
  if (before.depart !== after.depart) changes.push(after.depart ? '恢复发车' : '停发');
  const [old, next] = [before, after].map((train) => 'seal' in train ? train : undefined);
  const moved = (label: string, from?: string, to?: string) => {
    if (from === to) return;
    changes.push(!to ? `${label}没有了` : !from ? `${label}定在 ${dayText(to)}` : `${label}${to < from ? '提前' : '推后'}到 ${dayText(to)}`);
  };
  moved('封版', old?.seal, next?.seal);
  moved('云侧封版', old?.cloudSeal, next?.cloudSeal);
  const span = (days?: readonly string[]) => days?.length ? `${dayText(days[0])}～${dayText(days.at(-1)!)}` : '';
  if (span(old?.fullTestDays) !== span(next?.fullTestDays)) changes.push(next?.fullTestDays.length ? `全量测试改为 ${span(next.fullTestDays)}` : '全量测试没有了');
  moved('众测', old?.crowd, next?.crowd);
  moved('发布日', old?.release, next?.release);
  return changes;
}

/** 超载那天在哪一班（链接带班次和日子，W-19）：那天以后最早封版的发车班次。 */
function overloadLink(view: View, date: string): string {
  const train = view.calendar.trains.find((row) => row.depart && 'seal' in row && row.seal >= date)?.train;
  return `/#people?${new URLSearchParams({ ...train ? { train } : {}, day: date })}`;
}

/**
 * 这次写入要发的通知，按人一条（5.23、8.2 节，D-177）：预览只返回，保存时照这个列表发（`sendNotices`），
 * 返回里带同一个列表。同一个人的几种合成一条（D-92），正文逐行列全部；加入申请、待纳入那几种另成一条。
 * `prior` 是这次写入以前的全部记录（待纳入要从头算）。
 */
export function planNotices(before: View, after: View, entries: Entry[], impact: Impact | PoolImpact,
  actor: Person, batch?: NewImport, freeSoonWorkdays?: number, rules?: AccountRules, prior: readonly Entry[] = []): Notice[] {
  const to = recipients(after, rules);
  const notes = new Map<string, { person: Person; notes: Note[] }>();
  // 知会类（告诉你别人替你做了什么）收件人就是改的人自己时不发，预览、回执也不列他（5.10 节，2026-12-17 架构师定）
  const self = (person: Person, kind: NoticeKind) => person.id === actor.id && informational.has(kind);
  function add(people: Person[], kind: NoticeKind, title: string, link: string, extra: Pick<Note, 'line' | 'commit'> = {}) {
    for (const person of people) {
      if (self(person, kind)) continue;
      const direct = notes.get(person.id) ?? { person, notes: [] };
      if (!direct.notes.some((note) => note.title === title && note.link === link)) direct.notes.push({ kind, title, link, ...extra });
      notes.set(person.id, direct);
    }
  }
  const reason = entries.find((entry) => entry.reason)?.reason ?? batch?.reason;
  const day = `${Number(after.today.slice(5, 7))} 月 ${Number(after.today.slice(8, 10))} 日`;
  const operation = entries.some((entry) => entry.kind === 'remaining.update' || entry.kind === 'assign.remaining') ? '更新剩余天数' : '更新了数据';
  // 请假、借调的写入：原因、请假说明都不进通知，对所有收件人一样（5.29 节，2026-12-17 Codex 验收后架构师定）
  const leave = entries.some((entry) => entry.target.type === 'leave');
  const context = !reason ? '' : leave ? `（${onDays(actor.name, day)}登记了请假或借调）` : `（${onDays(actor.name, day)}${operation}，原因：${reason}）`;
  for (const entry of entries) {
    const old = before.state.items.get(entry.target.id)?.value;
    const item = after.state.items.get(entry.target.id)?.value;
    const link = item ? itemLink(item.id) : '/#items';
    if (entry.kind === 'entry.revoke' && roleLevel(actor.roles, (actor as Partial<Identity>).roleLevels ?? after.state.roleLevels) >= 4) {
      const saved = before.state.savedTrials.get(entry.target.id);
      if (saved && saved.by !== actor.id) add(to.people.filter((person) => person.id === saved.by), 'trial-revoked',
        `${spaced(actor.name, '撤销了你保存的结果')}${context}`, '/#items/trial');
    }
    if (!item || entry.importId !== null) continue;
    const proposer = to.proposer(item);
    if (entry.kind === 'item.create' && (item.decision ?? item.status) !== '已接纳') add(to.versions, 'item-new', `${spaced(actor.name, '提出了')}${item.name}`, link);
    if (entry.kind === 'item.reject' || entry.kind === 'item.status' && item.status === '退回' && old?.status !== '退回') {
      add(proposer, 'returned', `${spaced(item.name, '已退回产品补充')}${context}`, link);
    }
    if (entry.kind === 'item.accept') add(proposer, 'item-accepted', `${spaced(item.name, '已确认排期')}，承诺 ${item.committedTrain ?? '空'}`, link);
    if (entry.kind === 'item.track') add(proposer, 'item-accepted', spaced(item.name, '只跟踪，不排期'), link);
    if (entry.kind === 'item.accept' || entry.kind === 'assign.save' || entry.kind === 'assign.force') {
      const changed = new Set(Array.isArray(entry.payload.assignments) ? entry.payload.assignments.map((row) => row.id) : []);
      const clauses = new Map<string, { person: Person; kind: NoticeKind; suffix: string; phases: Set<string> }>();
      const kind = entry.kind === 'assign.force' ? 'forced' : 'assign-changed';
      const personName = (id: string | undefined) => id ? after.state.people.get(id)?.value.name ?? id : '组长';
      for (const row of item.assignments ?? []) if (row.confirmed && changed.has(row.id) && !row.cancelledOn) {
        const prior = old?.assignments?.find((one) => one.id === row.id && one.confirmed && !one.cancelledOn);
        const previousOwner = prior && ownerOf(before, prior);
        const nextOwner = ownerOf(after, row);
        const previous = new Set([...(prior?.named ?? []), previousOwner].filter((id): id is string => !!id));
        const current = new Set([...(row.named ?? []), nextOwner].filter((id): id is string => !!id));
        const added = [...current].filter((id) => !previous.has(id));
        const nextNames = added.map(personName).join('、');
        const ownerName = personName(nextOwner);
        const group = row.poolId && after.state.pools.get(row.poolId)?.value.name;
        const phase = (item.assignments ?? []).filter((other) => other.phase === row.phase && !other.cancelledOn).length > 1
          ? `${row.phase}（${group ?? '还没定组'}）` : row.phase;
        // 顺序为未换的负责人、换上的人、换下的人，供预览和回执共同使用。
        const recipients = new Set([nextOwner === previousOwner ? nextOwner : undefined, ...current, ...previous]);
        for (const id of recipients) {
          const person = to.people.find((one) => one.id === id);
          if (!person || !id) continue;
          let suffix: string;
          let noticeKind: NoticeKind = kind;
          if (current.has(id) && !previous.has(id)) suffix = `安排给你了${kind === 'forced' ? '（超额安排）' : ''}`;
          else if (id === nextOwner && id !== previousOwner) suffix = '改由你负责，开始、完成由你点';
          else if (id === previousOwner && id !== nextOwner && current.has(id)) {
            suffix = `改由${spaced(ownerName, '负责')}，你接着做，开始、完成由${spaced(ownerName, '点')}`;
            noticeKind = 'assign-changed';
          } else if (!current.has(id)) {
            suffix = nextNames ? `换给${spaced(nextNames, '了')}，你不用再做` : '不用你做了';
            noticeKind = 'assign-changed';
          } else if (id === nextOwner) suffix = '改了安排';
          else continue;
          const key = JSON.stringify([id, noticeKind, suffix]);
          const clause = clauses.get(key) ?? { person, kind: noticeKind, suffix, phases: new Set<string>() };
          clause.phases.add(phase);
          clauses.set(key, clause);
        }
      }
      for (const { person, kind: noticeKind, suffix, phases } of clauses.values()) {
        add([person], noticeKind, `${spaced(item.name, '的')}${[...phases].join('、')}${suffix}${context}`, link);
      }
    }
    if ((entry.kind === 'item.update' || entry.kind === 'item.recommit') && old) {
      if (item.group && item.group !== old.group) add([...to.lead(item.group), ...to.testers], 'assigned',
        `${spaced(item.name, '已分到')}${item.group}`, link);
      if (item.committedTrain !== old.committedTrain) add(proposer, 'train-changed',
        `${spaced(item.name, '承诺班次改为')} ${item.committedTrain ?? '空'}${context}`, link, { commit: true });
      if (old.status === '退回' && actor.roles.includes('产品') && isProposer(actor, old)
        && requestFields.some((key) => Object.hasOwn(entry.payload, key))) add(to.versions, 'card-changed',
        `${spaced(actor.name, '改了退回产品补充的')}${item.name}，请决定是否改回排队`, link);
    }
    if (entry.kind === 'train.boarding') {
      const listeners = after.pooled ? [...proposer, ...to.versions] : proposer;
      if (entry.payload.boardedTrain) add(listeners, 'boarded', `${spaced(item.name, '已上')} ${entry.payload.boardedTrain}`, link);
      else add(listeners, 'not-boarded', `${spaced(item.name, '没赶上')} ${entry.payload.train}，下一候选 ${entry.payload.nextTrain ?? '超出日历范围'}`, link);
    }
  }
  const moved = (item: Item) => impact.itemTrains.find((change) => change.item === item.id && change.from !== change.to);
  const movedTitle = (item: Item, to: string | null) => item.committedTrain && (to == null || to > item.committedTrain)
    ? `${spaced(item.name, '预计赶不上')}：承诺 ${item.committedTrain}，预计 ${to ?? '超出日历范围'}${context}`
    : `${spaced(item.name, '预计改到')} ${to ?? '超出日历范围'}${context}`;
  // 新的预计延期先加：它在合成时排第一（D-179 ⑤）；换了预计班次的，标题写“{需求} 预计改上 {班}”，不写种类名“预计延期”（5.10 节的例），
  // 下面同一句的预计换班按标题去重，不再重复一行
  for (const id of 'newRisks' in impact ? impact.newRisks : impact.newDelays) {
    const item = after.state.items.get(id)?.value;
    const change = item && 'newDelays' in impact ? moved(item) : undefined;
    if (item) add([...to.proposer(item), ...to.versions], 'newDelays' in impact ? 'delay' : 'miss-risk',
      change ? movedTitle(item, change.to) : `${spaced(item.name, 'newDelays' in impact ? '预计赶不上' : '新增误车风险')}${context}`, itemLink(id));
  }
  for (const change of impact.itemTrains) {
    const item = after.state.items.get(change.item)?.value;
    if (item && change.from !== change.to) add([...to.proposer(item), ...to.versions], 'train-changed', movedTitle(item, change.to), itemLink(item.id));
  }
  // 用到未确认的全量测试人天的新超载，标题末尾加一句（7.20 节，D-174）
  const unconfirmed = after.pooled && fullTestMark(after.pooled.daily, after.state.confirmations);
  for (const issue of impact.newOverloads) {
    const marked = unconfirmed && 'date' in issue && !issue.person && unconfirmed(issue.date, issue.pool) ? '（按未确认的全量测试人天算）' : '';
    const pool = after.state.pools.get(issue.pool)?.value;
    const owner = pool?.leader && after.state.people.get(pool.leader)?.value;
    const recipients = pool ? owner && to.people.some(({ id }) => id === owner.id) ? [owner] : to.versions
      : [...to.versions, ...to.withRole(issue.pool === '开发' ? '开发经理' : '测试经理')];
    // 写池名不写池编号；“已有安排”写明是什么（W-18）；链到那一班那一天（W-19）
    const who = 'date' in issue ? issue.person ? issue.personName ?? issue.person : pool?.name ?? issue.pool : issue.person ?? `${issue.pool}组`;
    // 第二版日子写全（5.23 节，R-17）：“测试 4 月 13 日超载：前一段延期推进来的”；第一版的缺口照旧
    const personDay = 'date' in issue && issue.person ? after.pooled?.daily.get(issue.date)?.persons[issue.person] : undefined;
    const occupied = personDay?.occ.reduce((sum, one) => sum + one.pct, 0);
    const title = 'date' in issue ? issue.person && issue.cause === '请假和已有安排冲突'
      ? `${onDays(who, dayText(issue.date))}请假，还排着任务`
      : `${onDays(who, dayText(issue.date))}${issue.person ? `已排 ${occupied ?? issue.shortage * 100}%，超出 ${issue.shortage * 100}%` : `超出 ${issue.shortage} 人的工作量`}：${overloadCause(after, issue)}`
      : `${spaced(who, '超出')} ${issue.from}～${issue.to} ${issue.type}`;
    add(recipients, 'overload', `${title}${context}${marked}`, overloadLink(after, 'date' in issue ? issue.date : issue.from));
  }
  // 班次的日子变了（D-179）：比写入前后各班的日子，不看记录种类（网页、CLI、导入都发）；改的人不收这一种
  for (const next of after.calendar.trains) {
    const old = before.calendar.trains.find(({ train }) => train === next.train);
    const changes = old ? trainDateChanges(old, next) : [];
    if (!changes.length) continue;
    // 去重按“这次写入 × 收件人 × 需求”：身兼几职的，这条需求只列一次
    const related = new Map<string, { person: Person; items: Map<string, string> }>();
    const relate = (people: Person[], item?: Item) => {
      for (const person of people) {
        if (person.id === actor.id) continue;
        const row = related.get(person.id) ?? { person, items: new Map() };
        if (item) row.items.set(item.id, item.name);
        related.set(person.id, row);
      }
    };
    // 承诺这一班、已接纳和进行中的需求（第二版看接纳结论，做完了的不算）
    const committed = [...after.state.items.values()].map(({ value }) => value).filter((item) => item.committedTrain === next.train
      && (after.pooled ? item.decision === '已接纳' && !item.closed : item.status === '已接纳' || item.status === '进行中'));
    for (const item of committed) {
      relate(to.proposer(item), item);
      const owners = new Set((item.assignments ?? []).filter((row) => row.confirmed).map((row) => ownerOf(after, row)));
      relate(to.people.filter(({ id }) => owners.has(id)), item);
    }
    // 开发经理：这一班的需求都和他相关；没有需求的（如停发 27.05）也收
    const managers = to.withRole('开发经理');
    relate(managers);
    for (const item of committed) relate(managers, item);
    const title = `${next.train} 的日子变了：${changes[0]}`;
    // 链到人力页那一班、封版那天（D-179 ④，R-07），写法同超载；停发的取原来的封版日
    const seal = 'seal' in next ? next.seal : old && 'seal' in old ? old.seal : undefined;
    const link = `/#people?${new URLSearchParams({ train: next.train, ...seal ? { day: seal } : {} })}`;
    for (const { person, items } of related.values()) add([person], 'train-dates', title, link,
      { line: `${next.train} 的日子变了：${changes.join('，')}${items.size ? `。相关的需求：${[...items.values()].join('、')}` : ''}` });
  }
  if (after.pooled) for (const { value: item } of after.state.items.values()) {
    if (after.pooled.items.get(item.id)?.status === '待上车' && before.pooled?.items.get(item.id)?.status !== '待上车') {
      add([...to.proposer(item), ...to.versions], 'to-board', spaced(item.name, '等封版'), itemLink(item.id));
    }
    for (const row of item.assignments ?? []) {
      if (row.phase !== '配合测试' || !row.confirmed || row.actualPersonDays != null || row.finished) continue;
      if (after.pooled.forecasts.get(item.id)?.get(row.id)?.finished && !before.pooled?.forecasts.get(item.id)?.get(row.id)?.finished) {
        add(to.people.filter(({ id }) => id === ownerOf(after, row)), 'cotest-actual', spaced(item.name, '的配合测试已结束，实际人天等确认'), itemLink(item.id));
      }
    }
  }
  if (entries.length && entries.some((entry) => entry.kind !== 'queue.reorder' && entry.kind !== 'trial.save' && entry.kind !== 'entry.revoke')
    && [...after.state.items.values()].some(({ value }) => value.status === '排队' && estimated(value))) {
    const earlier = new Set(freeSoon(before.capacity.occupations, before.calendar.workdays, before.today, freeSoonWorkdays)
      .map(({ person, freeFrom }) => `${person}/${freeFrom}`));
    for (const { person, freeFrom } of freeSoon(after.capacity.occupations, after.calendar.workdays, after.today, freeSoonWorkdays)) {
      if (!earlier.has(`${person}/${freeFrom}`)) add(to.versions, 'free-soon', `${person} 从 ${freeFrom} 起空出`, '/#queue');
    }
  }
  if (Number(batch?.summary.unclaimedCount ?? 0) > 0 || batch?.issues.some((issue) => typeof issue === 'object' && issue !== null && (
    ('level' in issue && issue.level === '错误')
    || ('message' in issue && typeof issue.message === 'string' && /不采用|要 5 级|待认领/.test(issue.message))
  ))) {
    add([...(after.pooled ? [] : to.versions), ...to.people.filter((person) => person.id === actor.id)], 'import-errors',
      Number(batch?.summary.unclaimedCount ?? 0) > 0 ? '导入有等认领的任务，请查看转换结果' : '导入有不采用的行或字段，请查看问题清单', '/#settings/transfer');
  }
  const seq = entries[0]?.seq ?? null;
  const merged = [...notes.values()].map(({ person, notes: list }): Notice => {
    const first = headline(list);
    return { to: person, kinds: [...new Set([first.kind, ...list.map((note) => note.kind)])], title: first.title,
      body: list.map((note) => note.line ?? note.title).join('\n'), link: first.link, seq };
  });
  const joins = rules ? [...joinNotices(before, after, entries.filter((entry) => isJoinEntry(entry.kind)), rules),
    ...intakeNotices(before, after, prior, entries, rules)] : [];
  return [...merged, ...joins.flatMap(({ to, kind, ...notice }) => to.filter((person) => !self(person, kind))
    .map((person) => ({ to: person, kinds: [kind], seq, ...notice })))];
}

/** 知会类：承接安排给你（含硬派）、你的需求被接纳或退回（含仅跟踪）、你被纳入、你的角色变了（加入申请批了、驳回）。 */
const informational = new Set<NoticeKind>(['assign-changed', 'forced', 'item-accepted', 'returned', 'intake-done', 'join-result']);

/** 超载的原因：“已有安排”写明是什么（W-18）——已分配的承接、并行任务，或分摊来的全量测试、开发修问题。 */
function overloadCause(view: View, issue: PoolImpact['newOverloads'][number]): string {
  if (issue.cause === '硬派') return '超额安排';
  if (issue.cause !== '已有安排' && issue.cause !== '请假和已有安排冲突') return issue.cause;
  const assignments = new Set([...view.state.items.values()].flatMap(({ value }) => (value.assignments ?? []).map(({ id }) => id)));
  const sources = issue.person ? issue.assignments.map((id) => ({ id, name: id }))
    : view.pooled?.daily.get(issue.date)?.sources?.[issue.pool] ?? [];
  const what = [...new Set(sources.map(({ id, name }) => assignments.has(id) ? '已分配的任务' : view.state.parallel.has(id) ? '需求外的工作' : name))].join('、');
  if (!what) return issue.cause;
  return issue.cause === '已有安排' ? what : `请假和${what}冲突`;
}

/** 写完以后算已读的（W-20）：待纳入结束了，所有收件人那条 `intake`；加入申请批了、驳回、撤回，所有收件人那条 `join-request`。按引起它的 seq 找。 */
export function readMarks(before: View, after: View, prior: readonly Entry[], entries: readonly Entry[], rules?: AccountRules) {
  if (!rules) return [];
  const still = new Set(pendingIntakes(after, [...prior, ...entries], rules).map(({ person }) => person.id));
  const decided = new Set(entries.filter(({ kind }) => kind === 'join.approve' || kind === 'join.reject' || kind === 'join.withdraw')
    .map(({ target }) => target.id));
  return [
    { kind: 'intake', seqs: pendingIntakes(before, prior, rules).filter(({ person }) => !still.has(person.id)).map(({ seq }) => seq) },
    { kind: 'join-request', seqs: prior.filter(({ kind, target }) => kind === 'join.request' && decided.has(target.id)).map(({ seq }) => seq) },
  ].filter(({ seqs }) => seqs.length);
}

type Separate = { to: Person[]; kind: NoticeKind; title: string; body: string; link: string; seq?: number };

/**
 * 待纳入的三种通知（5.25、7.21 节，D-176）：这次写入产生的待纳入给找到的那一档发 `intake`；纳入以后给本人发 `intake-done`；
 * 已在名单里的人自己加上低于门槛的角色，按办理人的顺序发 `role-added`（池取他现在的池，不占池的从第 2 档）。
 * 只看这次写入：重算办理人、存量实例补出的待纳入都不发；保持不占池不通知本人。
 */
function intakeNotices(before: View, after: View, prior: readonly Entry[], entries: readonly Entry[], rules: AccountRules): Separate[] {
  const people = (holders: readonly { id: string }[]) => holders.flatMap(({ id }) => {
    const person = after.state.people.get(id)?.value;
    return person ? [person] : [];
  });
  const notices: Separate[] = [];
  const now = pendingIntakes(after, [...prior, ...entries], rules);
  const fresh = new Set(intakeStarts(entries).map(({ personId }) => personId));
  for (const intake of now) {
    if (!fresh.has(intake.person.id)) continue;
    const pool = intake.pool?.name;
    const leader = intake.pool && after.state.pools.get(intake.pool.id)?.value.leader;
    notices.push({ to: people(intake.handlers), kind: 'intake', seq: intake.seq, link: '/#people/roster',
      title: `${spaced(intake.person.name, '新加入，等分到组')}${pool ? `（${pool}）` : ''}`,
      body: `他 ${intake.since.slice(11, 16)} 自己加入，${pool ? `选了${pool}` : '没选组'}。确认之前他不算进组里人手。`
        + (leader && intake.tier !== 1 ? `${pool}的组长现在不能办理分组，这一条给能办理的 ${intake.handlers.length} 个人。` : '') });
  }
  const still = new Set(now.map(({ person }) => person.id));
  for (const { person: { id } } of pendingIntakes(before, prior, rules)) {
    const person = after.state.people.get(id)?.value;
    const pool = person?.poolId ? after.state.pools.get(person.poolId)?.value : undefined;
    // 纳入 = 这次写入改了他的所在池（保持不占池、不在册了都不发）
    if (still.has(id) || !person || !pool || !entries.some(({ kind, target }) => kind === 'person.upsert' && target.id === id)) continue;
    notices.push({ to: [person], kind: 'intake-done', title: `你已分到${pool.name}`, link: '/#',
      body: `${dayText(person.joinDate ?? after.today)}起，可投入比例 ${person.pct ?? 100}%。` });
  }
  const levels = effectiveRoleLevels(after.state.roleLevels, rules);
  for (const entry of entries) {
    const request = entry.kind === 'join.request' ? after.state.joins.get(entry.target.id) : undefined;
    if (!request?.listed || !request.granted.length) continue;
    const person = [...after.state.people.values()].map(({ value }) => value).find(({ empNo }) => empNo === request.empNo);
    if (!person) continue;
    const pool = person.poolId ? after.state.pools.get(person.poolId)?.value : undefined;
    notices.push({ to: people(intakeHandlers(after, pool?.id, person.id, rules).handlers), kind: 'role-added', link: '/#people/roster',
      title: `${spaced(person.name, '自己加上了')}${request.granted.join('、')}角色`,
      body: `${request.granted.map((role) => spaced(role, `是 ${levels[role]} 级`)).join('，')}，提交就生效。`
        + `${pool ? `他还在${/^[A-Za-z0-9]/.test(pool.name) ? ' ' : ''}${pool.name}，所在组、比例都没变` : '他还没分到组'}，不用你办理。要调组，去名单编辑他。` });
  }
  return notices.filter(({ to }) => to.length);
}

/** 照 `planNotices` 的列表逐条发；有发失败的，全发完以后一起抛（调用方记 notification-error，不回滚写入）。 */
export async function sendNotices(notifier: Notifier, notices: readonly Notice[]) {
  const results = await Promise.allSettled(notices.map(({ to, kinds: [kind], ...notice }) =>
    Promise.resolve().then(() => notifier.send({ to: [to], kind, ...notice }))));
  const failures = results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
  if (failures.length) throw new AggregateError(failures, failures.map(String).join('；'));
}

/** 加入申请的通知（5.10 节，D-166）：有待批的给 admins 里已在名单里的人；批了、驳回给申请人，不在名单里的记“账号:{工号}”。 */
function joinNotices(before: View, after: View, entries: Entry[], rules: AccountRules) {
  const list = (roles: readonly string[]) => roles.join('、');
  const people = recipients(after, rules).people;
  const notices: Separate[] = [];
  for (const entry of entries) {
    const request = after.state.joins.get(entry.target.id);
    if (!request) continue;
    const applicant = [...after.state.people.values()].map(({ value }) => value).find((person) => person.empNo === request.empNo);
    if (entry.kind === 'join.request' && request.pending.length) {
      const listed = [...before.state.people.values()].some(({ value }) => value.empNo === request.empNo);
      const same = request.sameName ? after.state.people.get(request.sameName)?.value : undefined;
      notices.push({
        to: people.filter((person) => person.empNo && rules.admins.includes(person.empNo)), kind: 'join-request', seq: entry.seq,
        title: `${spaced(request.name, '申请')}${listed ? '角色' : '加入'}：${list(request.pending)}`,
        body: same ? `名单里已有同名的${same.name}（${same.empNo ? `工号 ${same.empNo}` : '没填工号'}），请确认是不是同一个人`
          : `${request.granted.length ? `${spaced(list(request.granted), '已生效')}；` : ''}${spaced(list(request.pending), '等你批')}。工号 ${request.empNo}`,
        link: '/#settings/levels',
      });
    }
    if (entry.kind === 'join.approve' && applicant) {
      notices.push({ to: [applicant], kind: 'join-result', title: spaced(list(request.pending), '已批'),
        body: `你现在是 ${effectiveLevel(applicant, after.state.roleLevels, rules)} 级`, link: '/#' });
    }
    if (entry.kind === 'join.reject') {
      notices.push({ to: [applicant ?? { id: accountKey(request.empNo), name: request.name, empNo: request.empNo, pool: '不占池', roles: [] }],
        kind: 'join-result', title: spaced(list(request.pending), '的申请被驳回'), body: request.reason ?? '', link: '/#' });
    }
  }
  return notices.filter((notice) => notice.to.length);
}
