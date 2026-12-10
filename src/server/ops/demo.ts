import { createHash } from 'node:crypto';
import { readAsset } from '../../assets.ts';
import type { CalendarConfig } from '../../core/calendar.ts';
import type { Assignment, Item, Role, WorkPool } from '../../core/model.ts';
import { convertV1 } from '../../core/v1-conversion.ts';
import { defaultRoleLevels, roleLevel } from '../../core/role-levels.ts';
import { replay } from '../../data/replay.ts';
import type { NewEntry, NewImport } from '../../data/store.ts';
import { previewImport } from '../../io/diff.ts';
import { readXlsx } from '../../io/read-xlsx.ts';
import { buildView } from '../views.ts';
import { fieldChanges, type Draft } from '../write.ts';

export async function demoData(calendar: CalendarConfig, levels = defaultRoleLevels) {
  const bytes = readAsset('demo');
  const view = buildView(replay([]), calendar, '2027-03-03');
  view.state.roleLevels = levels;
  const preview = previewImport(await readXlsx(bytes), view, calendar);
  const errors = preview.issues.filter((issue) => issue.level === '错误');
  if (errors.length) throw new Error(`D1 导入失败：${errors.map((issue) => issue.message).join('；')}`);
  const by = { at: '2027-03-03T18:30:00+08:00', by: '系统:初始导入', byName: '初始导入',
    client: 'web' as const, baseVersion: 0, reason: '导入演示数据 D1' };
  const legacy = preview.drafts.map((draft, index) => ({ ...by, ...draft, roles: [], seq: index + 1, importId: 1 }));
  const snapshot = replay(legacy);
  const oldManager = [...snapshot.people.values()].find(({ value }) => value.name === '版本经理甲');
  if (oldManager) {
    snapshot.people.delete(oldManager.value.id);
    const id = oldManager.value.empNo ?? '姓名:开发经理乙';
    snapshot.people.set(id, { ...oldManager, value: { ...oldManager.value, id, name: '开发经理乙' } });
  }
  const converted = convertV1(snapshot, calendar, view.today);
  const entries: NewEntry[] = converted.drafts.map((draft) => ({ ...by, ...draft, roles: [], level: 0 }));
  const supplement: NewEntry[] = [];
  const managementRoles: Role[] = ['开发经理', '管理员'];
  const manager = '开发经理乙';
  function write(kind: Draft['kind'], type: string, id: string, payload: Draft['payload'],
    actor = manager, roles = managementRoles, reason = '补充 D1 演示数据',
  ) {
    const baseVersion = entries.length + supplement.length;
    const minute = String(Math.floor(supplement.length * 30 / 34)).padStart(2, '0');
    const by = [...converted.people.values()].find((person) => person.name === actor)?.id ?? `姓名:${actor}`;
    supplement.push({ kind, target: { type, id }, payload, by, byName: actor, roles, level: roleLevel(roles, levels),
      at: `2027-03-04T09:${minute}:00+08:00`, client: 'web', baseVersion, reason });
  }
  for (const pool of [
    { id: 'P-005', name: 'SE 组', category: 'SE' }, { id: 'P-006', name: '云组', category: '开发', side: '云侧' },
    { id: 'P-007', name: '接入组', category: '开发', source: '按人数', tiers: [{ people: 2, pct: 50 }] },
    { id: 'P-008', name: '测试二组', category: '测试' },
  ]) {
    const { id, ...fields } = { source: '按成员', side: '端侧', ...pool } as WorkPool;
    write('pool.upsert', 'pool', id, fieldChanges({}, fields));
  }
  const members: [string, Role, string?, number?][] = [
    ['测试组长甲', '测试组长'], ['SE 1', 'SE', 'P-005'], ['SE 2', 'SE', 'P-005'], ['SE 组长甲', 'SE 组长', 'P-005', 50],
    ['小王', '开发', 'P-006'], ['云开发 2', '开发', 'P-006'], ['云开发 3', '开发', 'P-006'], ['云开发 4', '开发', 'P-006'],
    ['组长乙', '开发组长', 'P-006', 50], ['接入组长甲', '开发组长', 'P-007'], ['测试 4', '测试', 'P-008'], ['测试 5', '测试', 'P-008'],
  ];
  for (const [name, role, poolId, pct = 100] of members) {
    write('person.upsert', 'person', `姓名:${name}`, fieldChanges({}, { name, poolId, pct, roles: [role] }));
  }
  for (const [pool, leader] of Object.entries({ 'P-001': '开发组长甲', 'P-002': '测试组长甲', 'P-005': 'SE 组长甲',
    'P-006': '组长乙', 'P-007': '接入组长甲', 'P-008': '测试组长甲' })) {
    write('pool.upsert', 'pool', pool, { leader: [null, `姓名:${leader}`] });
  }
  write('assign.start', 'assignment', 'SW-0002-1', { actualStart: [null, '2027-01-04'] });
  for (const [id, amount] of [['SW-0004-1', 1600], ['SW-0005-1', 800]] as const) {
    write('assign.finish', 'assignment', id, fieldChanges({}, {
      finished: true, actualStart: '2027-02-22', actualFinish: '2027-03-03', actualPersonDays: amount,
    }));
  }
  const date = '2027-03-04';
  function create(id: string, name: string, totalPersonDays: number) {
    const item: Partial<Item> = { name, type: '需求', urgency: '普通', proposer: '产品甲', proposedOn: date,
      totalPersonDays, decision: '待接纳', withTrain: true, earliestStart: date, queueOrder: 2 };
    write('item.create', 'item', id, fieldChanges({}, item), '产品甲', ['产品']);
  }
  function assignment(id: string, fields: Partial<Assignment>): Assignment {
    return { id, itemId: id.slice(0, id.lastIndexOf('-')), phase: '开发', side: '端侧', pct: 100, confirmed: false, ...fields };
  }
  create('SW-0007', '需求 C', 2000);
  write('item.accept', 'item', 'SW-0007', { committedTrain: [null, '27.04'], assignments: [
    assignment('SW-0007-1', { phase: '设计', poolId: 'P-005', owner: '姓名:SE 1', named: ['姓名:SE 1'], people: 1, personDays: 300,
      confirmed: true, trialStart: date, planned: { from: date, to: '2027-03-08' } }),
    assignment('SW-0007-2', { poolId: 'P-001', people: 2, personDays: 1000 }),
    assignment('SW-0007-3', { poolId: 'P-006', side: '云侧' }), assignment('SW-0007-4', { phase: '测试' }),
  ] });
  write('assign.start', 'assignment', 'SW-0007-1', { actualStart: [null, date] }, 'SE 1', ['SE']);
  create('SW-0008', '配置 E', 300);
  write('item.accept', 'item', 'SW-0008', { withTrain: [true, false], assignments: [assignment('SW-0008-1', {
    poolId: 'P-007', side: '不限', confirmed: true, people: 1, pct: 60, personDays: 300, owner: '姓名:接入组长甲', trialStart: date,
    planned: { from: date, to: '2027-03-10' },
  })] });
  write('assign.start', 'assignment', 'SW-0008-1', { actualStart: [null, date] }, '接入组长甲', ['开发组长']);
  create('SW-0009', '需求 F', 200);
  const access = assignment('SW-0009-1', { poolId: 'P-007', people: 1, pct: 50, personDays: 200, owner: '姓名:接入组长甲' });
  write('item.accept', 'item', 'SW-0009', { committedTrain: [null, '27.03'], assignments: [access] }, '接入组长甲', ['开发组长']);
  write('assign.force', 'item', 'SW-0009', { assignments: [{ ...access, confirmed: true, forced: true, trialStart: date,
    forceReason: '赶 27.03 封版', planned: { from: date, to: '2027-03-09' } }] }, '接入组长甲', ['开发组长'], '赶 27.03 封版');
  write('assign.start', 'assignment', 'SW-0009-1', { actualStart: [null, date] }, '接入组长甲', ['开发组长']);
  return { entries, supplement,
    batch: { ...by, fileName: 'd1.xlsx', fileSize: bytes.length, fileSha256: createHash('sha256').update(bytes).digest('hex'),
      summary: preview.counts, issues: preview.issues } satisfies NewImport,
  };
}
