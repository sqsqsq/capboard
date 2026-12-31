import type { CalendarConfig } from '../core/calendar.ts';
import type { SQLiteStore } from '../data/sqlite-store.ts';
import type { BasePayload, MakeBase, Scene, Start } from '../data/store.ts';
import type { Id, RoleLevels, State } from '../plan/types.ts';
import { calc } from '../plan/calc.ts';
import { within } from '../plan/ctx.ts';
import { dayOf } from '../plan/report.ts';
import { upgradeState } from '../plan/upgrade.ts';
import type { Clock, FixedClock } from './clock.ts';
import { ApiError } from './errors.ts';
import { addDays, startWith } from './world.ts';

export interface StartConfig { calendar: CalendarConfig; roleLevels: RoleLevels }

export function emptyState({ calendar, roleLevels }: StartConfig, today: string): State {
  const { source, range, holidays, workWeekends } = calendar;
  return {
    v: 2,
    today,
    seq: 0,
    sourceOn: false,
    roleLevels: { ...roleLevels },
    calendar: { source, range, holidays, workWeekends, edits: {} },
    people: {},
    groups: {},
    components: {},
    versions: {},
    trains: {},
    shifts: {},
    demands: {},
    order: [],
    contents: {},
    targets: {},
    srs: {},
    ars: {},
    tasks: {},
    needs: {},
    rounds: {},
    others: {},
    loans: {},
    hands: {},
    diffs: {},
    applies: {},
    refresh: { last: null, at: {}, runs: [], gaps: [] },
  };
}

/** 库里没有起点时怎么算：新库是空的；1.x 的库从旧记录算出来，旧记录一条不动。 */
export const makeBase = (config: StartConfig, clock: Clock): MakeBase => ({ entries }) => {
  if (!entries.length) return startWith(emptyState(config, clock.today()), clock.now(), '建库');
  const { state, logs } = upgradeState(entries, config.calendar, clock.today());
  return startWith(state, clock.now(), '从 1.x 升级', { logs });
};

const demoData = () => import('../demo/store.ts');
/** 演示数据里做过的工作都有起止日期，照着补出起点以前的人力记录，人力投入和团队的历史才有内容可看。 */
const pastOf = (state: State, frozenAt: string): Start['frozen'] => within({ state, me: null }, () => {
  const c = calc(state);
  return c.cal.range(state.calendar.range.from, addDays(state.today, -1)).map((date) => [date, { data: dayOf(c, state, date), dataVersion: 1, frozenAt }] as const);
});
/** 体验实例的起点：演示数据，连同它带着的变更记录和通知。 */
export async function demoStart(clock: Clock): Promise<Start> {
  const { sceneData, store } = await demoData();
  const { state, logs, notices } = sceneData('s0'), { id, name } = store.scenes().find((one) => one.id === 's0')!;
  return { ...startWith(state, clock.now(), '演示数据', { logs, notices, scene: { id, name } }), frozen: pastOf(state, clock.now()) };
}

/** 库里是切换过来的演示场景：今天用它的那一天，还回这个场景；不是的什么都不做。和配置里还开不开着 scenes 无关。 */
export async function keepDay(store: SQLiteStore, clock: FixedClock): Promise<Scene | undefined> {
  const scene = ((await store.listEntries()).findLast(({ kind }) => kind === 'base')?.payload as BasePayload | undefined)?.scene;
  if (!scene?.today) return undefined;
  clock.fix(scene.today);
  return scene;
}

/** 在页面上换起点，配置里开了 scenes 的体验实例才有。 */
export interface Trial {
  scenes: { id: Id; name: string; note: string; group: string }[];
  /** 先备份，再整库换成这个起点，今天也换成它的那一天。备份没成就不换。还回建议用哪个身份看。 */
  load(id: Id): Promise<Id>;
}
export async function trialOf(store: SQLiteStore, clock: FixedClock, backups: string): Promise<Trial> {
  const { sceneData, store: demo } = await demoData(), scenes = demo.scenes();
  return {
    scenes,
    async load(id) {
      const { state, logs, notices, me } = sceneData(id), { today } = state, { name } = scenes.find((one) => one.id === id)!;
      await store.backup(backups).catch((error: unknown) => {
        const why = error instanceof Error ? error.message : String(error);
        throw new ApiError(422, 'BACKUP_FAILED', `没有切换，数据保持原样：切换前的备份没有成功（${why}）`);
      });
      const was = clock.fix(today);
      try {
        await store.reset({ ...startWith(state, clock.now(), `体验起点：${name}`, { logs, notices, scene: { id, name, today } }), frozen: pastOf(state, clock.now()) });
      } catch (error) {
        clock.fix(was);
        throw error;
      }
      return me;
    },
  };
}
