import type { Impact } from '../core/impact.ts';
import { fullTestMark } from '../core/calendar-confirm.ts';
import type { PoolImpact } from '../core/pool-impact.ts';
import { effectiveLevel, roleLevel, type AccountRules } from '../core/role-levels.ts';
import { freeSoon } from '../core/capacity.ts';
import type { Identity, Item, Person, Role } from '../core/model.ts';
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
  const withRole = (role: Role) => people.filter((person) => person.roles.includes(role));
  return { people, withRole, versions: view.pooled ? people.filter((person) => effectiveLevel(person, view.state.roleLevels, rules) >= 4) : withRole('版本经理'), testers: withRole('测试经理'),
    lead: (group?: string) => group ? withRole('开发组长').filter((person) => person.group === group) : [],
    proposer: (item: Item) => people.filter((person) => isProposer(person, item)) };
}

type Note = { kind: NoticeKind; title: string; link: string };

/** 合成一条时标题取哪一条（D-92）；第 7 组按 D-179 补定 ⑤ 的先后改这里。 */
function headline(notes: Note[]): Note {
  return notes[0];
}

/**
 * 这次写入要发的通知，按人一条（5.23、8.2 节，D-177）：预览只返回，保存时照这个列表发（`sendNotices`），
 * 返回里带同一个列表。同一个人的几种合成一条（D-92），正文逐行列全部；加入申请那几种另成一条。
 */
export function planNotices(before: View, after: View, entries: Entry[], impact: Impact | PoolImpact,
  actor: Person, batch?: NewImport, freeSoonWorkdays?: number, rules?: AccountRules): Notice[] {
  const to = recipients(after, rules);
  const notes = new Map<string, { person: Person; notes: Note[] }>();
  function add(people: Person[], kind: NoticeKind, title: string, link: string) {
    for (const person of people) {
      const direct = notes.get(person.id) ?? { person, notes: [] };
      if (!direct.notes.some((note) => note.title === title && note.link === link)) direct.notes.push({ kind, title, link });
      notes.set(person.id, direct);
    }
  }
  const reason = entries.find((entry) => entry.reason)?.reason ?? batch?.reason;
  const day = `${Number(after.today.slice(5, 7))} 月 ${Number(after.today.slice(8, 10))} 日`;
  const operation = entries.some((entry) => entry.kind === 'remaining.update' || entry.kind === 'assign.remaining') ? '更新剩余天数' : '更新了数据';
  const context = reason ? `（${actor.name} ${day}${operation}，原因：${reason}）` : '';
  for (const entry of entries) {
    const old = before.state.items.get(entry.target.id)?.value;
    const item = after.state.items.get(entry.target.id)?.value;
    const link = item ? itemLink(item.id) : '/#items';
    if (entry.kind === 'entry.revoke' && roleLevel(actor.roles, (actor as Partial<Identity>).roleLevels ?? after.state.roleLevels) >= 4) {
      const saved = before.state.savedTrials.get(entry.target.id);
      if (saved && saved.by !== actor.id) add(to.people.filter((person) => person.id === saved.by), 'trial-revoked',
        `${actor.name}撤销了你保存的试算${context}`, '/#items/trial');
    }
    if (!item || entry.importId !== null) continue;
    const proposer = to.proposer(item);
    if (entry.kind === 'item.create' && (item.decision ?? item.status) !== '已接纳') add(to.versions, 'item-new', `${actor.name}提出了${item.name}`, link);
    if (entry.kind === 'item.reject' || entry.kind === 'item.status' && item.status === '退回' && old?.status !== '退回') {
      add(proposer, 'returned', `${item.name}已退回${context}`, link);
    }
    if (entry.kind === 'item.accept') add(proposer, 'item-accepted', `${item.name}已接纳，承诺 ${item.committedTrain ?? '空'}`, link);
    if (entry.kind === 'item.track') add(proposer, 'item-accepted', `${item.name}仅跟踪`, link);
    if (entry.kind === 'item.accept' || entry.kind === 'assign.save' || entry.kind === 'assign.force') {
      const changed = new Set(Array.isArray(entry.payload.assignments) ? entry.payload.assignments.map((row) => row.id) : []);
      for (const row of item.assignments ?? []) if (row.confirmed && changed.has(row.id)) {
        const owners = to.people.filter(({ id }) => id === ownerOf(after, row));
        const forced = entry.kind === 'assign.force';
        add(owners, forced ? 'forced' : 'assign-changed', `${item.name}的${row.phase}承接${forced ? '已硬派' : '已安排'}${context}`, link);
      }
    }
    if ((entry.kind === 'item.update' || entry.kind === 'item.recommit') && old) {
      if (item.group && item.group !== old.group) add([...to.lead(item.group), ...to.testers], 'assigned',
        `${item.name}已分到${item.group}`, link);
      if (item.committedTrain !== old.committedTrain) add(proposer, 'train-changed',
        `${item.name}承诺班次改为 ${item.committedTrain ?? '空'}${context}`, link);
      if (old.status === '退回' && actor.roles.includes('产品') && isProposer(actor, old)
        && requestFields.some((key) => Object.hasOwn(entry.payload, key))) add(to.versions, 'card-changed',
        `${actor.name}改了退回的${item.name}，请决定是否改回排队`, link);
    }
    if (entry.kind === 'train.boarding') {
      const listeners = after.pooled ? [...proposer, ...to.versions] : proposer;
      if (entry.payload.boardedTrain) add(listeners, 'boarded', `${item.name}已上 ${entry.payload.boardedTrain}`, link);
      else add(listeners, 'not-boarded', `${item.name}没赶上 ${entry.payload.train}，下一候选 ${entry.payload.nextTrain ?? '超出日历范围'}`, link);
    }
  }
  for (const change of impact.itemTrains) {
    const item = after.state.items.get(change.item)?.value;
    if (item && change.from !== change.to) add([...to.proposer(item), ...to.versions], 'train-changed',
      `${item.name}预计改上 ${change.to ?? '超出日历范围'}${context}`, itemLink(item.id));
  }
  for (const id of 'newRisks' in impact ? impact.newRisks : impact.newDelays) {
    const item = after.state.items.get(id)?.value;
    if (item) add([...to.proposer(item), ...to.versions], 'newDelays' in impact ? 'delay' : 'miss-risk',
      `${item.name}${'newDelays' in impact ? '预计延期' : '新增误车风险'}${context}`, itemLink(id));
  }
  // 用到未确认的全量测试人天的新超载，标题末尾加一句（7.20 节，D-174）
  const unconfirmed = after.pooled && fullTestMark(after.pooled.daily, after.state.confirmations);
  for (const issue of impact.newOverloads) {
    const marked = unconfirmed && 'date' in issue && !issue.person && unconfirmed(issue.date, issue.pool) ? '（按未确认的全量测试人天算）' : '';
    const pool = after.state.pools.get(issue.pool)?.value;
    const owner = pool?.leader && after.state.people.get(pool.leader)?.value;
    const recipients = pool ? owner && to.people.some(({ id }) => id === owner.id) ? [owner] : to.versions
      : [...to.versions, ...to.withRole(issue.pool === '开发' ? '开发经理' : '测试经理')];
    const when = 'date' in issue ? `${issue.date} ${issue.cause}` : `${issue.from}～${issue.to} ${issue.type}`;
    add(recipients, 'overload', `${'personName' in issue ? issue.personName ?? issue.person ?? pool?.name ?? issue.pool : issue.person ?? `${issue.pool}池`} ${when}${context}${marked}`, '/#people/availability');
  }
  if (after.pooled) for (const { value: item } of after.state.items.values()) {
    if (after.pooled.items.get(item.id)?.status === '待上车' && before.pooled?.items.get(item.id)?.status !== '待上车') {
      add([...to.proposer(item), ...to.versions], 'to-board', `${item.name}待上车`, itemLink(item.id));
    }
    for (const row of item.assignments ?? []) {
      if (row.phase !== '配合测试' || !row.confirmed || row.actualPersonDays != null || row.finished) continue;
      if (after.pooled.forecasts.get(item.id)?.get(row.id)?.finished && !before.pooled?.forecasts.get(item.id)?.get(row.id)?.finished) {
        add(to.people.filter(({ id }) => id === ownerOf(after, row)), 'cotest-actual', `${item.name}的配合测试已结束，实际人天待确认`, itemLink(item.id));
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
      Number(batch?.summary.unclaimedCount ?? 0) > 0 ? '导入有待认领的承接，请查看转换结果' : '导入有不采用的行或字段，请查看问题清单', '/#settings/transfer');
  }
  const merged = [...notes.values()].map(({ person, notes: list }): Notice => {
    const first = headline(list);
    return { to: person, kinds: [...new Set([first.kind, ...list.map((note) => note.kind)])], title: first.title,
      body: list.map((note) => note.title).join('\n'), link: first.link };
  });
  const joins = rules ? joinNotices(before, after, entries.filter((entry) => isJoinEntry(entry.kind)), rules) : [];
  return [...merged, ...joins.flatMap(({ to, kind, ...notice }) => to.map((person) => ({ to: person, kinds: [kind], ...notice })))];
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
  const notices: Array<{ to: Person[]; kind: NoticeKind; title: string; body: string; link: string }> = [];
  for (const entry of entries) {
    const request = after.state.joins.get(entry.target.id);
    if (!request) continue;
    const applicant = [...after.state.people.values()].map(({ value }) => value).find((person) => person.empNo === request.empNo);
    if (entry.kind === 'join.request' && request.pending.length) {
      const listed = [...before.state.people.values()].some(({ value }) => value.empNo === request.empNo);
      const same = request.sameName ? after.state.people.get(request.sameName)?.value : undefined;
      notices.push({
        to: people.filter((person) => person.empNo && rules.admins.includes(person.empNo)), kind: 'join-request',
        title: `${request.name}申请${listed ? '角色' : '加入'}：${list(request.pending)}`,
        body: same ? `名单里已有同名的${same.name}（${same.empNo ? `工号 ${same.empNo}` : '没填工号'}），请确认是不是同一个人`
          : `${request.granted.length ? `${list(request.granted)}已生效；` : ''}${list(request.pending)}等你批。工号 ${request.empNo}`,
        link: '/#settings/levels',
      });
    }
    if (entry.kind === 'join.approve' && applicant) {
      notices.push({ to: [applicant], kind: 'join-result', title: `${list(request.pending)}已批`,
        body: `你现在是 ${effectiveLevel(applicant, after.state.roleLevels, rules)} 级`, link: '/#' });
    }
    if (entry.kind === 'join.reject') {
      notices.push({ to: [applicant ?? { id: accountKey(request.empNo), name: request.name, empNo: request.empNo, pool: '不占池', roles: [] }],
        kind: 'join-result', title: `${list(request.pending)}的申请被驳回`, body: request.reason ?? '', link: '/#' });
    }
  }
  return notices.filter((notice) => notice.to.length);
}
