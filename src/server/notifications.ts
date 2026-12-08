import type { Impact } from '../core/impact.ts';
import { freeSoon } from '../core/capacity.ts';
import type { Item, Person, Role } from '../core/model.ts';
import { requestFields } from '../core/request-fields.ts';
import type { Entry, NewImport } from '../data/store.ts';
import { isProposer } from './permissions.ts';
import { estimated } from './routes/items.ts';
import type { NoticeKind, Notifier } from './providers.ts';
import type { View } from './views.ts';

const itemLink = (id: string) => `/#items/${encodeURIComponent(id)}`;

export function recipients(view: View) {
  const people = [...view.state.people.values()].map(({ value }) => value)
    .filter((person) => !person.leaveDate || person.leaveDate >= view.today);
  const withRole = (role: Role) => people.filter((person) => person.roles.includes(role));
  return { people, withRole, versions: withRole('版本经理'), testers: withRole('测试经理'),
    lead: (group?: string) => group ? withRole('开发组长').filter((person) => person.group === group) : [],
    proposer: (item: Item) => people.filter((person) => isProposer(person, item)) };
}

export async function notifyWrite(notifier: Notifier, before: View, after: View, entries: Entry[], impact: Impact,
  actor: Person, batch?: NewImport, freeSoonWorkdays?: number) {
  const to = recipients(after);
  type Note = { kind: NoticeKind; title: string; link: string };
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
  const operation = entries.some((entry) => entry.kind === 'remaining.update') ? '更新剩余天数' : '更新了数据';
  const context = reason ? `（${actor.name} ${day}${operation}，原因：${reason}）` : '';
  for (const entry of entries) {
    const old = before.state.items.get(entry.target.id)?.value;
    const item = after.state.items.get(entry.target.id)?.value;
    const link = item ? itemLink(item.id) : '/#items';
    if (entry.kind === 'entry.revoke' && actor.roles.includes('版本经理')) {
      const saved = before.state.savedTrials.get(entry.target.id);
      if (saved && saved.by !== actor.id) add(to.people.filter((person) => person.id === saved.by), 'trial-revoked',
        `${actor.name}撤销了你保存的试算${context}`, '/#items/trial');
    }
    if (!item || entry.importId !== null) continue;
    const proposer = to.proposer(item);
    if (entry.kind === 'item.create' && item.status === '排队') add(to.versions, 'item-new', `${actor.name}提出了${item.name}`, link);
    if (entry.kind === 'item.status' && item.status === '退回' && old?.status !== '退回') {
      add(proposer, 'returned', `${item.name}已退回${context}`, link);
    }
    if (entry.kind === 'item.accept') add(proposer, 'item-accepted', `${item.name}已接纳，承诺 ${item.committedTrain ?? '空'}`, link);
    if (entry.kind === 'item.update' && old) {
      if (item.group && item.group !== old.group) add([...to.lead(item.group), ...to.testers], 'assigned',
        `${item.name}已分到${item.group}`, link);
      if (item.committedTrain !== old.committedTrain) add(proposer, 'train-changed',
        `${item.name}承诺班次改为 ${item.committedTrain ?? '空'}${context}`, link);
      if (old.status === '退回' && actor.roles.includes('产品') && isProposer(actor, old)
        && requestFields.some((key) => Object.hasOwn(entry.payload, key))) add(to.versions, 'card-changed',
        `${actor.name}改了退回的${item.name}，请决定是否改回排队`, link);
    }
    if (entry.kind === 'train.boarding') {
      if (entry.payload.boardedTrain) add(proposer, 'boarded', `${item.name}已上 ${entry.payload.boardedTrain}`, link);
      else add(proposer, 'not-boarded', `${item.name}没赶上 ${entry.payload.train}，下一候选 ${entry.payload.nextTrain ?? '超出日历范围'}`, link);
    }
  }
  for (const change of impact.itemTrains) {
    const item = after.state.items.get(change.item)?.value;
    if (item && change.from !== change.to) add([...to.proposer(item), ...to.versions], 'train-changed',
      `${item.name}预计改上 ${change.to ?? '超出日历范围'}${context}`, itemLink(item.id));
  }
  for (const id of impact.newRisks) {
    const item = after.state.items.get(id)?.value;
    if (item) add([...to.proposer(item), ...to.versions], 'miss-risk', `${item.name}新增误车风险${context}`, itemLink(id));
  }
  for (const issue of impact.newOverloads) add([...to.versions, ...to.withRole(issue.pool === '开发' ? '开发经理' : '测试经理')],
    'overload', `${issue.person ?? `${issue.pool}池`} ${issue.from}～${issue.to} ${issue.type}${context}`, '/#people/availability');
  if (entries.length && entries.some((entry) => entry.kind !== 'queue.reorder' && entry.kind !== 'trial.save' && entry.kind !== 'entry.revoke')
    && [...after.state.items.values()].some(({ value }) => value.status === '排队' && estimated(value))) {
    const earlier = new Set(freeSoon(before.capacity.occupations, before.calendar.workdays, before.today, freeSoonWorkdays)
      .map(({ person, freeFrom }) => `${person}/${freeFrom}`));
    for (const { person, freeFrom } of freeSoon(after.capacity.occupations, after.calendar.workdays, after.today, freeSoonWorkdays)) {
      if (!earlier.has(`${person}/${freeFrom}`)) add(to.versions, 'free-soon', `${person} 从 ${freeFrom} 起空出`, '/#queue');
    }
  }
  if (batch?.issues.some((issue) => typeof issue === 'object' && issue !== null && (
    ('level' in issue && issue.level === '错误')
    || ('message' in issue && typeof issue.message === 'string' && issue.message.includes('不采用'))
  ))) {
    add([...to.versions, ...to.people.filter((person) => person.id === actor.id)], 'import-errors',
      '导入有不采用的行或字段，请查看问题清单', '/#settings/transfer');
  }
  const results = await Promise.allSettled([...notes.values()].map(({ person, notes: [first, ...rest] }) => Promise.resolve().then(() => notifier.send({
    to: [person], ...first, body: [first, ...rest].map((note) => note.title).join('\n'),
  }))));
  const failures = results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
  if (failures.length) throw new AggregateError(failures, failures.map(String).join('；'));
}
