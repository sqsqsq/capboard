// 升级核对单（upgrade-check）。升级以前跑是预演：在另存的一份上真的升一遍，再和 1.x 的算法逐项对照，正式库不动。
// 升级以后跑是复核：旧记录都还在，用升级那天的起点再对一遍。
// 从 2.x 升上来的没有算法要对照，只预演第一次启动时重新核算剩余工作量的结果。
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { SQLiteStore } from '../../data/sqlite-store.ts';
import type { BasePayload } from '../../data/store.ts';
import { calc } from '../../plan/calc.ts';
import { within } from '../../plan/ctx.ts';
import { upgradeState, type Note, type Upgraded } from '../../plan/upgrade.ts';
import { SCHEMA_VERSION } from '../../version.ts';
import { createClock, type Clock } from '../clock.ts';
import type { Config } from '../config.ts';
import { carried } from '../daily.ts';
import { makeBase } from '../start.ts';
import { CARRIED, createWorld, dress } from '../world.ts';
import { compare, UNKNOWN, type Comparison } from './upgrade-compare.ts';

/** 没有 -wal 就是没人开着，直接拷贝：只读打开也会在旁边留下 -wal、-shm。开着的用 SQLite 自己的备份，写到一半的也拷不错。 */
async function copyOf(path: string, to: string): Promise<void> {
  if (!existsSync(`${path}-wal`)) return copyFileSync(path, to);
  const db = new DatabaseSync(path, { readOnly: true });
  try { await backup(db, to); } finally { db.close(); }
}

/** 在另存的一份上做，正式库不动。打开时库结构已经升好。 */
async function onCopy<T>(config: LibConfig, use: (store: SQLiteStore, clock: Clock) => Promise<T>): Promise<T> {
  if (!existsSync(config.db)) throw new Error('尚无正式库');
  const clock = createClock(config.fixedToday), dir = mkdtempSync(join(config.dataDir, '.upgrade-check-'));
  try {
    const file = join(dir, 'capboard.db');
    await copyOf(config.db, file);
    const store = await SQLiteStore.open(file, clock, { base: makeBase(config, clock) });
    try { return await use(store, clock); } finally { store.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
type LibConfig = Pick<Config, 'db' | 'dataDir' | 'calendar' | 'roleLevels' | 'fixedToday'>;

export interface Check { done: boolean; old: number; frozen: number; upgraded: Upgraded; result: Comparison }

/** 库里没有 1.x 的记录就返回 undefined。 */
export const checkUpgrade = (config: LibConfig): Promise<Check | undefined> => onCopy(config, async (store) => {
  const entries = await store.listEntries(), base = entries.findLast(({ kind }) => kind === 'base')!, old = entries.filter(({ seq }) => seq < base.seq);
  if (!old.length) return undefined;
  const day = base.at.slice(0, 10), upgraded = upgradeState(old, config.calendar, day);
  // 对照的是真正存进库里的那一份，不是刚算出来的
  const state = dress((base.payload as unknown as BasePayload).state, config.calendar, day);
  const result = within({ state, me: null }, () => compare({ ...upgraded, state }, calc(state)));
  return { done: !store.upgrade, old: old.length, frozen: (await store.listFrozen('0000-01-01')).filter(({ date }) => date < day).length, upgraded: { ...upgraded, state }, result };
});

/** 2.x 的库第一次用现在的程序打开时会做什么：剩余工作量按在组的日子重新核算，和启动时用的是同一个算法。已经做过的返回 undefined。 */
export const previewFive = (config: LibConfig): Promise<string | undefined> => onCopy(config, async (store, clock) => {
  const from = (await store.schemaHistory()).findLast(({ version }) => version < SCHEMA_VERSION)?.version, worlds = createWorld(store, config.calendar, clock), world = await worlds.now();
  if (!from || world.acts.some(({ type }) => type === CARRIED)) return undefined;
  const lines = (await carried(world, worlds, clock.now())).payload.lines.map((line) => `- ${line}`), unsure = (line: string) => line.includes('待核实');
  const free = Object.values(world.state.people).filter((p) => p.active && p.scope === undefined && p.roles.includes('开发经理')).map(({ name }) => name);
  const part = (title: string, rows: string[]) => ['', `【${title}】`, ...rows.length ? rows : ['- 无']];
  const ask = [...lines.filter(unsure), ...free.length ? [`- ${free.join('、')}尚未指定管理的组：日常权限不变；直接划转、更正历史记录须先由管理员在人员资料中指定`] : []];
  return [
    `升级核对单（预演，未改动正式库，按今天 ${world.state.today} 计算）`,
    `库结构由 ${from} 升到 ${SCHEMA_VERSION}。原有记录 ${world.acts.length} 条，均原样保留。升级后，旧版程序不能再打开该库。`,
    `结论：可以升级。${lines.length ? `首次启动时重新核算 ${lines.length} 项任务的剩余工作量，原来的数值留在变更记录中。` : '剩余工作量均不变。'}${ask.length ? '请逐条核对“需人工确认”中的内容。' : ''}`,
    ...part('剩余工作量重新核算', lines.filter((line) => !unsure(line))), ...part('需人工确认', ask),
  ].join('\n');
});

/** 给人看的核对单，一行一件事。 */
export function sheet({ done, old, frozen, upgraded: { state, notes }, result: { totals, shifts, people, groups, differences, unexplained } }: Check): string {
  const of = (kind: Note['kind']) => notes.filter((one) => one.kind === kind).map(({ id, name, text }) => `- ${id === name ? id : `${id} ${name}`}：${text}`);
  const part = (title: string, lines: string[]) => ['', `【${title}】`, ...lines.length ? lines : ['- 无']];
  const same = (label: string, one: { n: number; same: number }) => `- ${label}：共比对 ${one.n} 个，${one.n === one.same ? '全部一致' : `${one.same} 个一致，${one.n - one.same} 个有差异`}`;
  return [
    done ? `升级核对单（已升级，按升级当日 ${state.today} 复核）` : `升级核对单（预演，未改动正式库，按今天 ${state.today} 计算）`,
    `1.x 的记录 ${old} 条、每日冻结 ${frozen} 天，均原样保留。`,
    unexplained ? `结论：有 ${unexplained} 处差异原因不明，${done ? '请将本核对单发给开发人员' : '请暂缓升级，并将本核对单发给开发人员'}。`
      : `结论：一致。${differences.length ? '有差异的均已说明原因，见“有差异”。' : ''}${of('需人工确认').length ? '请逐条核对“需人工确认”中的内容。' : ''}`,
    ...part('总数（箭头前为 1.x 的计算结果）', totals.map(({ label, before, after, why }) => `- ${label}：${before === after ? before : `${before} → ${after}`}${why && before !== after ? `（${why}）` : ''}`)),
    ...part('日期和占用（从当日到日历最后一天）', [same('班次的发布、众测、全量测试、封版日', shifts), same('每人每天的产能和占用', people), same('每组每天的产能和占用', groups)]),
    ...part('有差异', [...differences].sort((a, b) => +(b.why === UNKNOWN) - +(a.why === UNKNOWN)).map(({ id, name, before, after, why }) => `- ${name.startsWith(id) || id === name ? name : `${id} ${name}`}：${before} → ${after}。${why}`)),
    ...part('无处存放', of('无处存放')), ...part('存放方式有变', of('存放方式有变')), ...part('需人工确认', of('需人工确认')),
  ].join('\n');
}

/** 返回值就是退出码。 */
export async function upgradeCheck(config: Config): Promise<number> {
  const check = await checkUpgrade(config);
  if (check) console.log(sheet(check));
  // 1.x 的这一次就从今天起算，没有要重新核算的
  const next = check && !check.done ? undefined : await previewFive(config);
  if (next) console.log(check ? `\n${next}` : next);
  else if (!check) console.log('该库已升级，无需处理');
  return check?.result.unexplained ? 1 : 0;
}
