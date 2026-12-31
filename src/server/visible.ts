import type { Change } from '../plan/changes.ts';
import { ungrouped } from '../plan/act-join.ts';
import { groupsFrom, ledBy } from '../plan/crew.ts';
import type { Apply, Leave, LogLine, Person, State } from '../plan/types.ts';
import { IMPORTED } from './notice-kind.ts';
import type { Act } from './world.ts';

/** 看的人。没登录的、还不在名单里的是 0 级。 */
export interface Viewer { id: string | null; level: number }

const leaveAct = (type: string) => type.startsWith('leave.');
const applyAct = (type: string) => type.startsWith('apply.');
/** 看不到原因的人看到的（照 1.2.0）。 */
const AWAY = '不在';
/** 动了一个人的这几项，“还没分组”就可能变。 */
/** 动了一个组的这几项，正副组长就可能变。 */
const HEADS = ['leadId', 'deputyIds', 'headTo'];
const SETTLES = ['groupId', 'joins', 'apart', 'active', 'empNo', 'leaveOn'];

/**
 * 谁能看什么：请假原因 3 级以上、本人，和他所在组的正副组长；加入申请 5 级，3、4 级只看得到还没分组的新人当时选了哪个组，
 * 新人自己也看得到自己的这一条，首页好写在等哪个组、谁能办。不到 3 级的正副组长，看得到要进他那个组的和没选组的。
 * `state`、增量、变更记录、改动记录、409 的冲突都只用这一个。
 */
export function visibleTo(viewer: Viewer, at: State) {
  /** 不到 3 级的正副组长带的组。3 级以上本来就都看得到 */
  const led = new Set(viewer.level < 3 ? ledBy(at, viewer.id).map(({ id }) => id) : []);
  const whyOf = (personId: string) => viewer.level >= 3 || viewer.id === personId
    || led.size > 0 && Object.hasOwn(at.people, personId) && groupsFrom(at.people[personId], at.today).some((id) => led.has(id));
  const joins = viewer.level >= 5;
  const leaves = (list: Leave[]) => list.map((leave) => leave.why ? { ...leave, why: AWAY } : leave);
  const person = (value: Person) =>
    whyOf(value.id) || !value.leaves?.some((leave) => leave.why) ? value : { ...value, leaves: leaves(value.leaves) };

  function change(row: Change): Change[] {
    const [kind, id] = row.key.split('/');
    if (kind === 'applies') return joins ? [row] : [];
    if (kind !== 'people' || !id || whyOf(id) || (row.field !== undefined && row.field !== 'leaves')) return [row];
    const mask = (value: unknown) =>
      (value && typeof value === 'object' ? row.field ? leaves(value as Leave[]) : person(value as Person) : value) as Change['after'];
    return [
      {
        ...row,
        ...Object.hasOwn(row, 'before') ? { before: mask(row.before) } : {},
        ...Object.hasOwn(row, 'after') ? { after: mask(row.after) } : {}
      }
    ];
  }
  /**
   * 动了别人的请假，填的原因多半就是请假原因。只看改动，不看是哪种操作；导入一份文件写的是为什么导入，不算。
   * 更正过去的安排和投入只动每日记录，改动里看不出是谁，按变更记录里的人算。
   */
  const away = (act: Act) => act.type !== IMPORTED && (act.changes.some(({ key, field }) => {
    const [kind, id] = key.split('/');
    return kind === 'people' && field === 'leaves' && !whyOf(id);
  }) || act.type.startsWith('past.') && act.logs.some(({ kind, objId }) => kind === 'person' && !whyOf(objId)));
  const log = (row: LogLine): LogLine[] =>
    applyAct(row.type) ? joins ? [row] : [] : [leaveAct(row.type) && !whyOf(row.objId) ? { ...row, reason: '' } : row];

  const waits = (state: State) => ungrouped(state).filter(
    ({ person: { id }, apply: { pool } }) => viewer.level >= 3 || id === viewer.id || led.size > 0 && (!pool || led.has(pool))
  );
  const applies = (state: State): State['applies'] =>
    joins ? state.applies : Object.fromEntries(waits(state).map(
      ({ apply: { note: _note, reason: _reason, sameName: _same, ...apply } }) => [apply.id, { ...apply, pending: [] } satisfies Apply]
    ));

  return {
    /** 这个人的明细看不看得到：请假原因、投入记录。 */
    sees: whyOf,
    /** 能看到哪几条申请要按当时的状态算，增量里给不出来，动到申请和分组就重新取全量。 */
    whole: (rows: readonly Change[], state: State) =>
      !joins
      && rows.some(({ key, field, before, after }) => {
        const [kind, id] = key.split('/'), some = viewer.level >= 3 || led.size > 0;
        // 当上或不当组长了，组里的人原来看不到的要补给他，看得到的要收回
        if (kind === 'groups') return viewer.level < 3 && !!viewer.id && (!field || HEADS.includes(field)) && JSON.stringify([before, after]).includes(JSON.stringify(viewer.id));
        return kind === 'applies' ? some || waits(state).some(({ apply }) => apply.id === id)
          : kind === 'people' && (some || id === viewer.id) && (!field || SETTLES.includes(field) || led.size > 0 && field === 'temps');
      }),
    /** 看到的一样的人，这个一样：全量按它缓存。 */
    key: (state: State) =>
      joins ? '5'
        : viewer.level >= 3 ? '3'
        : led.size ? `=${viewer.id}`
        : viewer.id && (state.people[viewer.id]?.leaves?.some((leave) => leave.why) || waits(state).length) ? `=${viewer.id}`
        : '0',
    state: (state: State): State => ({
      ...state,
      applies: applies(state),
      people: Object.fromEntries(Object.entries(state.people).map(([id, value]) => [id, person(value)]))
    }),
    changes: (rows: readonly Change[]) => rows.flatMap(change),
    logs: (rows: readonly LogLine[]) => rows.flatMap(log),
    /** 一次操作；整条都不给看的是 null。 */
    act: (act: Act): Act | null =>
      applyAct(act.type) && !joins
        ? null
        : { ...act, changes: act.changes.flatMap(change), logs: act.logs.flatMap(log), reason: away(act) ? null : act.reason },
  };
}
export type Visible = ReturnType<typeof visibleTo>;
