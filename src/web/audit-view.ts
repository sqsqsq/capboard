// 设置 · 改动记录和各对象的“历史”页签（5.29 节，D-178）：拼句子、分组，纯函数。数据取 GET /audit，脱敏在服务端做完了。

import { clock, yearDay } from './calendar-view.ts';
import { shown } from '../core/wording.ts';

type Data = Record<string, any>;

/** 页签：全部、班次、需求、人员和请假、池、试算、导入；统一账号模式下 5 级多一个“加入申请”（选人模式没有加入申请）。 */
export function auditTabs(level: number, unified: boolean): [string, string][] {
  const tabs: [string, string][] = [['', '全部'], ['train', '班次'], ['item', '需求'], ['person', '人员和请假'], ['pool', '组'], ['trial', '保存的结果'], ['import', '导入']];
  return unified && level >= 5 ? [...tabs, ['join', '加入申请']] : tabs;
}

/** 块头（5.29 节）：不到 5 级的写看不到什么；3、4 级去掉请假那半句；选人模式没有加入申请，去掉后半句。 */
export function auditHeader(level: number, unified: boolean): string | undefined {
  const leave = level < 3 ? '请假只写“不在”，请假说明 3 级以上才看得到' : '';
  const join = unified && level < 5 ? '加入申请的记录只有管理员（5 级）看得到，这里不列' : '';
  const parts = [leave, join].filter(Boolean);
  return parts.length ? `你现在 ${level} 级：${parts.join('；')}。` : undefined;
}

export const footLine = '改动记录只记下来，不能在这里改或撤销；要改回，去改那个对象。“带来的”是这次写入当时算出的影响，跟着这一条记下，受影响的需求在自己的历史里也能看到。';

const typeNames: Record<string, string> = {
  train: '班次', 'calendar-year': '班次', item: '需求', assignment: '需求', queue: '需求', person: '人员', leave: '请假', parallel: '需求外的工作',
  pool: '组', trial: '保存的结果', join: '加入申请', 'role-levels': '角色和等级', import: '导入',
};
/** 对象的类型（表里“对象”下面一行小字）。 */
export const kindName = (row: Data) => row.kind === 'trial.save' || row.kind === 'entry.revoke' ? '保存的结果'
  : row.kind?.startsWith('join.') ? '加入申请' : row.kind === 'rolelevel.set' ? '角色和等级' : typeNames[row.target?.type] ?? row.target?.type ?? '';

/** 谁（带等级）：“测试组长甲（3 级）”；系统写的不带。 */
export const whoText = (row: Data) => row.level == null || String(row.by ?? '').startsWith('系统:') ? row.byName : `${row.byName}（${row.level} 级）`;

/** 在哪改的（看详情，5.29 节：网页、CLI、导入）。记录里没有入口，网页上的只在一种写入只有一个入口时推页面路径，推不出写“网页”。 */
export function clientText(row: Data): string {
  if (row.importId != null) return '导入';
  if (row.client === 'cli') return 'CLI';
  const name = row.target?.name ?? '';
  // 批加入申请、申请角色马上生效的也是 person.upsert，原因是固定的“……加入申请……”（join.ts），推不出页面
  if (row.kind === 'person.upsert' && !row.created && !/加入申请/.test(row.reason ?? '')) return `名单 › ${name} › 编辑`;
  if (row.kind === 'pool.upsert') return row.created ? '各组设置 › 建组' : `各组设置 › ${name} › 编辑`;
  if (row.kind === 'train.param') return `日历参数 › ${name} › 调整`;
  return '网页';
}
export const batchText = (row: Data) => row.importId != null ? `第 ${row.importId} 批导入${row.importRow ? ` · ${row.importRow}` : ''}`
  : row.client === 'cli' ? '不是导入，是用 CLI 改的' : '不是导入，是在页面上改的';

/** “带来的：……”（这条写入记下的影响，7.22 节）；没有影响的不写这一行。 */
export const effectLine = (row: Data) => row.effect?.text ? `带来的：${row.effect.text}` : undefined;

/** 一个字段的改动拆成 字段、改前、改后，给页面分开上色；拆不开的整句给 text。 */
export function changeParts(change: Data): { label: string; before?: string; after?: string; text: string } {
  const label = String(change.label ?? '');
  const text = String(change.text ?? '');
  if (!text.startsWith(`${label}：`)) return { label, text };
  const rest = text.slice(label.length + 1);
  const at = rest.indexOf('→');
  return at < 0 ? { label, text: rest } : { label, before: rest.slice(0, at).trim(), after: rest.slice(at + 1).trim(), text: rest };
}

/** 这条写入改了什么，一行一句（新建的前面写“新建：”，删除、确认这类写 summary）。target 是历史页签看的那个对象（班次的确认只列这一班）。 */
export function whatLines(row: Data, target?: string): string[] {
  if (row.recorded && target?.startsWith('train:')) {
    const train = target.slice(6);
    const head = String(row.summary ?? '').split('。')[0];
    return [`${head}。记下 ${train}：${row.recorded[train] ?? '没有这一班'}`];
  }
  if (row.summary) return [row.summary];
  const item = createdItem(row);
  if (item) return [item];
  const texts: string[] = (row.changes ?? []).map((change: Data) => change.text);
  // 新建的一个对象只列了字段值（“名称：大需求 A”），前面写“新建：”；带“改前 → 改后”的照常逐条写
  if (row.created && texts.length && !texts.some((text) => text.includes('→'))) return [`新建：${texts.join('；')}`];
  return row.kind === 'assign.force' ? [`超额安排，原因：${row.reason ?? '空'}`, ...texts] : texts.length ? texts : ['没有字段变化'];
}

/**
 * 新建的需求写一句概括（原型 v11-changes.html 的 batch）：“新建：承诺 27.04；总工作量 48 人天；开发（开发甲组）：3 人 · 100% · 33 人天；……”。
 * 名称在“对象”一栏，状态、类型、提出人、排队这些新建时的默认值不列。
 */
function createdItem(row: Data): string | undefined {
  if (!row.created || row.category !== 'item') return undefined;
  const changes: Data[] = row.changes ?? [];
  const after = (field: string) => changes.find((change) => change.field === field && !change.assignment)?.after;
  const decision = after('decision');
  const total = after('totalPersonDays');
  const lead = [after('committedTrain') ? `承诺 ${after('committedTrain')}` : decision && shown(decision),
    after('withTrain') === false && '不随火车', total != null && `总工作量 ${total} 人天`].filter(Boolean);
  const parts = changes.filter((change) => change.assignment).map((change) => String(change.text).replace('：新加 ', '：'));
  return `新建：${[...lead, ...parts].join('；') || row.target?.name}`;
}

/** 对象下面一行小字：类型；批次逐条看的需求另写编号（“需求 · SW-0001”）。 */
export function objectKind(row: Data, sub = false): string {
  const { type, id } = row.target ?? {};
  const item = type === 'item' ? id : type === 'assignment' ? String(id).slice(0, String(id).lastIndexOf('-')) : undefined;
  return sub && item ? `${kindName(row)} · ${item}` : kindName(row);
}

/** 导入批次一行写这批改了什么（5.29 节）。 */
export function batchSummary(batch: Data): string {
  if (batch.noChange) return '没有改动：表里的人和现在的名单一样。没有改动也记下这一批，免得以为没导进来。';
  const entries: Data[] = batch.entries ?? [];
  const groups: [string, string, (row: Data) => boolean][] = [
    ['需求', '条', (row) => row.category === 'item'], ['人员', '个', (row) => row.target?.type === 'person'], ['组', '个', (row) => row.category === 'pool'],
    ['请假和需求外的工作', '条', (row) => ['leave', 'parallel'].includes(row.target?.type)], ['班次参数', '班', (row) => row.category === 'train'],
  ];
  const touched: string[] = [];
  const quiet: string[] = [];
  for (const [name, unit, match] of groups) {
    const rows = entries.filter(match);
    if (!rows.length) { if (name !== '请假和需求外的工作') quiet.push(name); continue; }
    // 班次参数没有“新建”：导入只是给已有的班填值
    const created = name === '班次参数' ? 0 : rows.filter((row) => row.created).length;
    touched.push(created ? `新建 ${created} ${unit}${name}${rows.length > created ? `，改 ${rows.length - created} ${unit}` : ''}` : `改 ${rows.length} ${unit}${name}`);
  }
  const quietText = quiet.length && touched.length ? `；${quiet.join('、')}没动` : '';
  return touched.length ? `${touched.join('，')}${quietText}` : `${entries.length} 条记录`;
}

/** 按日分组，新的在上（列表已按 seq 倒序）。今天的写“（今天）”，不是今年的写年份。 */
export function dayGroups<T extends { at?: any }>(rows: readonly T[], today?: string): { day: string; rows: T[] }[] {
  const groups: { day: string; rows: T[] }[] = [];
  for (const row of rows) {
    const date = String(row.at).slice(0, 10);
    const name = `${yearDay(date, today)}${date === today ? '（今天）' : ''}`;
    if (groups.at(-1)?.day === name) groups.at(-1)!.rows.push(row); else groups.push({ day: name, rows: [row] });
  }
  return groups;
}

/** 历史页签：这个对象的写入，加上需求的“别处的改动”，合在一起新的在上（同一时刻的按 seq）。 */
export function historyItems(value: Data | undefined): Data[] {
  if (!value) return [];
  const own = (value.rows ?? []).filter((row: Data) => row.kind !== 'upgrade');
  const elsewhere = (value.elsewhere ?? []).map((row: Data) => ({ ...row, elsewhere: true }));
  return [...own, ...elsewhere].sort((a, b) => a.at === b.at ? (b.seq ?? 0) - (a.seq ?? 0) : a.at < b.at ? 1 : -1);
}

/** 历史页签的一条：头一行“3 月 4 日 10:31 · 测试组长甲”，导入的加“第 N 批导入”。 */
export function historyHead(row: Data, today?: string): string {
  return [`${yearDay(row.at.slice(0, 10), today)} ${clock(row.at)}`, row.byName, row.kind === 'import' ? `第 ${row.importId} 批导入`
    : row.importId != null ? `第 ${row.importId} 批导入` : ''].filter(Boolean).join(' · ');
}

/** 看详情的“后来”：这个对象在这条以后的改动，一条一句。 */
export function laterLines(rows: readonly Data[], seq: number, today?: string): string[] {
  return rows.filter((row) => row.kind !== 'upgrade' && row.kind !== 'import' && row.seq > seq).sort((a, b) => a.seq - b.seq)
    .map((row) => `${yearDay(row.at.slice(0, 10), today)} ${clock(row.at)}，${row.byName}：${whatLines(row).join('；')}${row.reason ? `，原因“${row.reason}”` : ''}。`);
}

/** 去处（看详情底部）：改回要去改那个对象。 */
export function destination(row: Data): { href: string; label: string } | undefined {
  const { type, id, name } = row.target ?? {};
  if (type === 'train') return { href: `#settings/calendar?train=${encodeURIComponent(id)}`, label: `去调整 ${id}` };
  if (type === 'item') return { href: `#items/${encodeURIComponent(id)}`, label: `去看${name}` };
  if (type === 'assignment') return { href: `#items/${encodeURIComponent(String(id).slice(0, String(id).lastIndexOf('-')))}`, label: `去看${name}` };
  if (type === 'person' || type === 'leave' || type === 'parallel') return { href: '#people/roster', label: '去名单' };
  if (type === 'pool') return { href: '#settings/pools', label: '去各组设置' };
  if (type === 'calendar-year') return { href: '#settings/calendar', label: '去日历参数' };
  return undefined;
}

/** 确认那一条前面已有“确认”标记：句子去掉开头的“确认 ”，不写成“确认 确认 2027 年度……”（R-21）。 */
export const confirmText = (line: string) => line.replace(/^确认 /, '');
