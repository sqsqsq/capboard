// 1.2.0 的旧记录升级以后：每种操作都写得出对谁做了什么、归哪一类，全站的改动记录和需求页的变更记录都一样。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deeds } from '../src/core/audit.ts';
import type { Entry, EntryKind } from '../src/data/store.ts';
import type { LogLine } from '../src/plan/types.ts';
import type { AuditEntry } from '../src/server/audit.ts';
import saved from './fixtures/upgrade-120.json' with { type: 'json' };
import { extraEntry, oldD1 } from './support/d1.ts';
import { startServer } from './support/server.ts';

const { wide } = saved as unknown as { wide: Entry[] };
/** 样本里没有的几种，补在后面。 */
const rest: [EntryKind, string, string, Entry['payload']][] = [
  ['item.status', 'item', 'SW-0026', { status: ['排队', '开发中'] }],
  ['remaining.update', 'item', 'SW-0026', { devDaysEach: [null, 2] }],
  ['acceptance.pass', 'item', 'SW-0001', { date: '2027-04-23' }],
  ['entry.revoke', 'trial', 'TR-0114', { seq: 114 }],
  ['leave.delete', 'leave', wide.find(({ kind }) => kind === 'leave.upsert')!.target.id, {}],
  ['parallel.delete', 'parallel', wide.find(({ kind }) => kind === 'parallel.upsert')!.target.id, {}],
  ['person.upsert', 'person', '姓名:开发 5', { leaveDate: [null, '2027-05-21'] }],
  ['train.boarding', 'item', 'SW-0001', { train: '27.04', nextTrain: null }],
  ['rolelevel.set', 'rolelevel', 'default', { 测试: [2, 3] }],
  ...['J-0001', 'J-0002', 'J-0003'].map((id, i): [EntryKind, string, string, Entry['payload']] => ['join.request', 'join', id,
    { empNo: [null, `V90${i}`], name: [null, `新人${i}`], roles: [null, ['开发经理']], granted: [null, []], pending: [null, ['开发经理']] }]),
  ['join.approve', 'join', 'J-0001', { status: ['待批', '已批'], roles: [null, ['开发经理']] }],
  ['join.reject', 'join', 'J-0002', { status: ['待批', '已驳回'] }],
  ['join.withdraw', 'join', 'J-0003', { status: ['待批', '已撤回'] }],
  ['intake.keep', 'person', '姓名:开发 5', { pool: null }],
];

test('A15 H-50 H-51 1.2.0 的每种操作，升级以后都写得出对谁做了什么、归哪一类，点得开', async (t) => {
  const from = wide.at(-1)!.seq + 1, more = [...wide, ...rest.map(([kind, type, id, payload], i) => ({ ...extraEntry(from + i, kind, { type, id }, payload, '2027-04-26'), ...kind === 'rolelevel.set' ? { client: 'cli' as const } : {} }))];
  const s = await startServer(t, { file: (path) => oldD1(path, 3, undefined, more), today: '2027-04-27' });
  const entries = await s.store.listEntries(), kindOf = new Map(entries.map(({ seq, kind }) => [seq, kind]));
  assert.deepEqual(Object.keys(deeds).filter((kind) => !entries.some((entry) => entry.kind === kind)), [], '每种都有一条');

  const { state } = await s.state(), who = Object.values<{ id: string; roles: string[] }>(state.people).find(({ roles }) => roles.includes('管理员'))!.id;
  const rows: AuditEntry[] = (await s.call('/audit?limit=500', who)).body.rows;
  const seen = rows.filter(({ importId }) => importId === null);
  assert.deepEqual(seen.filter(({ type, title }) => type === '其他' || !/^.+：.+/.test(title) || /undefined|null|待定$/.test(title)), []);
  assert.deepEqual(seen.filter(({ lines, changes }) => !lines.length && !changes.length).map(({ title }) => title), [], '展开有内容');
  assert.deepEqual(seen.filter(({ seq }) => kindOf.get(seq) === 'train.boarding').filter(({ title }) => !/：(确认上车|登记未上车) \d+\.\d+$/.test(title)), []);

  const titles = seen.map(({ title }) => title);
  for (const title of ['27.04：确认发布', '没赶上车：登记未上车 27.03', '开发 5：设置离组日', '多人半天投入 · 开发：更新剩余工作量', '2027 年度：确认发布计划',
    '需求 F：人力超出上限，仍确认分配', '大需求 A · 开发：更正实际完成日', '开发甲组：动用预留人力', '新人0：批准申请', '角色等级：调整角色等级']) assert.ok(titles.includes(title), title);
  const said = (title: string) => seen.find((row) => row.title === title)!.lines;
  assert.deepEqual(said('27.03：确认发布'), ['实际发布日 3 月 26 日，未按时发布，全量测试实际 9.5 人天，发布后缺陷 2 条']);
  assert.deepEqual(said('没赶上车：登记未上车 27.03'), ['未随 27.03 上车，下一候选班次 27.04']);

  assert.deepEqual(rows.filter(({ client }) => client === 'cli').map(({ title }) => title), ['角色等级：调整角色等级'], '在命令行里改的，页面上标“命令行”');

  const missed = seen.find(({ title }) => title === '没赶上车：登记未上车 27.03')!;
  const { logs }: { logs: LogLine[] } = (await s.call(`/logs?kind=demand&id=${missed.target.id}`, who)).body;
  assert.ok(logs.some(({ text }) => text === '登记未上车 27.03：未随 27.03 上车，下一候选班次 27.04'), JSON.stringify(logs));
  // 变更记录按对象归类：排期、上车记在交付目标上（计划），分工记在任务上（任务与人员）
  const kinds: Record<string, string[]> = {};
  for (const id of Object.keys(state.demands)) for (const one of (await s.call(`/logs?kind=demand&id=${id}`, who)).body.logs as LogLine[]) if (one.from === '1.2.0') kinds[one.type] = [...new Set([...kinds[one.type] ?? [], one.kind])];
  assert.deepEqual(['item.accept', 'item.recommit', 'train.boarding', 'assign.save', 'assign.force', 'assign.start', 'item.create', 'item.cancel'].map((type) => [type, ...kinds[type]]), [
    ['item.accept', 'target'], ['item.recommit', 'target'], ['train.boarding', 'target'], ['assign.save', 'task'], ['assign.force', 'task'], ['assign.start', 'task'], ['item.create', 'demand'], ['item.cancel', 'demand'],
  ]);
});
