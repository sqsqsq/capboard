// 文件里的一行说的是哪条记录：有编号按编号，没有的按名字这些认。认出几条的报错，不替人挑。
import { list } from '../plan/base.ts';
import { joinsOf, rowsFrom } from '../plan/crew.ts';
import { comp } from '../plan/source.ts';
import type { Id, Person, State, Task } from '../plan/types.ts';
import { bad, read, split, textOf } from './cells.ts';
import { pair } from './find.ts';
import type { Job, Row } from './import.ts';
import { nameKey } from './past.ts';
import { splitId } from './rules-crew.ts';
import { shiftOf } from './rules-base.ts';
import { columnsOf, keyOf, segOf, type Ref, type SheetName } from './sheets.ts';

/** 靠这几列认的：没写编号时不用再比，写了编号的必须对得上。 */
export const KEYS: Partial<Record<SheetName, readonly string[]>> = {
  请假: ['person'], 成员与投入: ['person', 'group', 'kind'], 班次: ['train'], 班次部件: ['train', 'no', 'component'], 交付目标: ['demand', 'content', 'train'],
  SR和AR: ['kind', 'no'], 任务: ['demand', 'phase'],
};

const TABLE: Record<Exclude<SheetName, 'SR和AR' | '班次部件'>, keyof State> = {
  人员: 'people', 组: 'groups', 成员与投入: 'people', 请假: 'people', 需求外工作: 'others', 部件: 'components', 火车: 'trains', 班次: 'shifts',
  需求: 'demands', 交付目标: 'targets', 任务: 'tasks',
};

/** 对上了哪条。`key` 这一批里不能重；`gone` 用来认以前删掉、改过名的。 */
export interface Place { ref: Ref | null; byId: boolean; key: string; gone?: string }

const group = <T>(all: readonly T[], keys: (one: T) => readonly string[]): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const one of all) for (const key of keys(one)) out.get(key)?.push(one) ?? out.set(key, [one]);
  return out;
};
const once = <T>(make: () => T) => { let made: T | undefined; return () => (made ??= make()); };

/** 一张表用一个，里面排好的名单只排一次。ids：编号能不能信，空库、别的看板导出的都不能。 */
export function locator(x: Job, sheet: SheetName, base: State | null, ids: boolean) {
  const { s, at } = x, columns = new Map(columnsOf(sheet).map((column) => [column.key, column]));
  const people = once(() => group(list(s.people), (one) => [one.name]));
  const empNos = once(() => new Map(list(s.people).flatMap((one) => (one.empNo ? [[one.empNo, one] as const] : []))));
  const leaves = once(() => new Map(list(s.people).flatMap((one) => one.leaves.map(({ id }) => [id, one.id] as const))));
  const others = once(() => group(list(s.others), ({ name, personId, groupId, from }) => (
    [nameKey('others', name, personId, personId ? null : groupId, from)]
  )));
  const tasks = once(() => group(list(s.tasks), (one) => [pair(one.demandId, one.phase, one.name)]));

  const oneOf = (row: Row, key: string): string | undefined => {
    const value = row.raw[key] ?? null;
    return value === null ? undefined : String(read(columns.get(key)!, value));
  };
  const need = (row: Row, key: string): string => {
    const { head } = columns.get(key)!;
    return oneOf(row, key) ?? bad(`请填写${head}`, head);
  };

  /** 这个人的这一段还在不在。 */
  const segIn = (one: State, id: Id): Ref | null => {
    const at = splitId(id), person = at && Object.hasOwn(one.people, at.personId) ? one.people[at.personId] : null;
    const has = person && (person.temps?.some((temp) => temp.id === at!.sub) || joinsOf(person).some((join) => segOf(join) === at!.sub));
    return has ? { table: 'people', id: person.id, sub: at!.sub } : null;
  };
  function byId(id: Id): Ref | null {
    if (sheet === 'SR和AR' || sheet === '班次部件') return null;
    if (sheet === '成员与投入') return segIn(s, id);
    if (sheet === '请假') return leaves().has(id) ? { table: 'people', id: leaves().get(id)!, sub: id } : null;
    if (sheet === '交付目标' && Object.hasOwn(s.contents, id)) return { table: 'contents', id };
    const table = TABLE[sheet];
    return Object.hasOwn(s[table] as object, id) ? { table, id } : null;
  }
  function known(name: string, all: readonly Person[]): Person | undefined {
    const active = all.length > 1 ? all.filter((one) => one.active) : all;
    return active.length < 2 ? active[0]
      : bad(`名单中有 ${active.length} 位同名人员“${name}”，请填写工号，或填写编号（见看板导出的文件）`, '姓名');
  }
  function personOf(row: Row): Place {
    const name = need(row, 'name'), empNo = oneOf(row, 'empNo'), same = people().get(name) ?? [];
    // 名单里写着别的工号的，不是同一个人
    const hit = (empNo && empNos().get(empNo)) || known(name, empNo ? same.filter((one) => !one.empNo) : same);
    return hit ? found({ table: 'people', id: hit.id }) : fresh(empNo ?? name, nameKey('people', name));
  }
  /** 同名的任务，填了部件、火车、内容的，也要对得上。按编号比，写法不同不算两条。 */
  function taskOf(row: Row): Place {
    const demandId = at.need('demand', need(row, 'demand'), '需求'), phase = need(row, 'phase'), name = need(row, 'name');
    const part = oneOf(row, 'component'), componentId = part && at.need('component', part, '部件');
    const several = (key: string, idOf: (text: string) => Id | undefined): string | undefined => {
      const value = row.raw[key] ?? null;
      return value === null ? undefined : split(String(value)).map((one) => idOf(one) ?? one).sort().join('、');
    };
    const contents = several('content', (one) => at.has.content.get(pair(demandId, one)));
    const trains = several('trains', (one) => at.find('train', one, '火车'));
    const fits = (one: Task): boolean => {
      const targets = one.serves.map((id) => s.targets[id]), ids = (all: readonly Id[]) => [...new Set(all)].sort().join('、');
      return (!componentId || componentId === one.componentId)
        && (!targets.length || ((contents === undefined || contents === ids(targets.map(({ contentId }) => contentId)))
          && (trains === undefined || trains === ids(targets.map(({ trainId }) => trainId)))));
    };
    const all = (tasks().get(pair(demandId, phase, name)) ?? []).filter(fits), live = all.filter(({ state }) => state !== '已取消');
    if (live.length > 1) bad(`这条需求有 ${live.length} 项相同的${phase}任务“${name}”，请填写编号（见看板导出的文件）`, '任务');
    const hit = live[0] ?? all.at(-1);
    if (hit) return found({ table: 'tasks', id: hit.id });
    const gone = nameKey('tasks', demandId, phase, name, ...componentId ? [componentId] : []);
    return fresh(pair(demandId, phase, name, componentId, contents, trains), gone);
  }
  function targetOf(row: Row): Place {
    const demandId = at.need('demand', need(row, 'demand'), '需求'), name = oneOf(row, 'content') ?? s.demands[demandId].name;
    const contentId = at.has.content.get(pair(demandId, name)), train = oneOf(row, 'train');
    const gone = nameKey('contents', demandId, name);
    if (!train) return contentId ? found({ table: 'contents', id: contentId }) : fresh(pair(demandId, name), gone);
    const trainId = at.need('train', train, '火车'), id = contentId && at.has.target.get(pair(contentId, trainId));
    return id ? found({ table: 'targets', id }) : fresh(pair(demandId, name, trainId), contentId ? undefined : gone);
  }
  function otherOf(row: Row): Place {
    const name = need(row, 'name'), person = oneOf(row, 'person'), team = oneOf(row, 'group'), from = need(row, 'from');
    const personId = person ? at.person(person, '人员') : null, groupId = team && !personId ? at.need('group', team, '组') : null;
    const key = nameKey('others', name, personId, groupId, from), hits = others().get(key) ?? [];
    if (hits.length > 1) bad(`有 ${hits.length} 条相同的“${name}”，请填写编号（见看板导出的文件）`, '工作内容');
    return hits.length ? found({ table: 'others', id: hits[0].id }) : fresh(key, key);
  }
  function byName(row: Row): Place {
    switch (sheet) {
      case '人员': return personOf(row);
      case '请假': {
        const id = at.person(need(row, 'person'), '姓名'), from = need(row, 'from');
        const leave = s.people[id].leaves.find((one) => one.from === from);
        return leave ? found({ table: 'people', id, sub: leave.id }) : fresh(pair(id, from), nameKey('leaves', id, from));
      }
      case '成员与投入': {
        const id = at.person(need(row, 'person'), '姓名'), team = at.need('group', need(row, 'group'), '组'), kind = need(row, 'kind'), from = oneOf(row, 'from');
        const person = s.people[id], temp = kind === '临时支援';
        const all = temp ? (person.temps ?? []).filter((one) => one.to >= s.today && one.groupId === team)
          : rowsFrom(person, s.today).filter((one) => one.groupId === team).map((one) => ({ ...one, id: segOf(one) }));
        // 日子写的是以后的，就是另加一段；没写、写着已经开始的，说的是正在走的这一段
        const hit = all.find((one) => (one.from ?? '') === (from ?? '')) ?? (temp || (from ?? '') > s.today ? undefined : all.find((one) => (one.from ?? '') <= s.today));
        return hit ? found({ table: 'people', id, sub: hit.id }) : fresh(pair(id, team, kind, from));
      }
      case '需求外工作': return otherOf(row);
      case '组': return named(row, 'group');
      case '火车': return named(row, 'train');
      case '需求': return named(row, 'demand');
      case '部件': {
        const name = need(row, 'name'), project = oneOf(row, 'project') ?? '';
        if (!project) return named(row, 'component');
        const hit = comp.find(s, { name, project });
        return hit ? found({ table: 'components', id: hit.id }) : fresh(pair(name, project), nameKey('components', name));
      }
      case '班次': {
        const trainId = at.need('train', need(row, 'train'), '火车'), no = need(row, 'no'), id = at.has.shift.get(pair(trainId, no));
        return id ? found({ table: 'shifts', id }) : fresh(pair(trainId, no), nameKey('shifts', trainId, no));
      }
      case '班次部件': {
        const id = shiftOf(x, at.need('train', need(row, 'train'), '火车'), need(row, 'no'), '班次');
        const sub = at.need('component', need(row, 'component'), '部件');
        const has = s.shifts[id].maps.some(({ componentId }) => componentId === sub);
        return has ? found({ table: 'shifts', id, sub }) : fresh(pair(id, sub), nameKey('maps', id, sub));
      }
      case '交付目标': return targetOf(row);
      case 'SR和AR': {
        const table = need(row, 'kind') === 'SR' ? 'srs' : 'ars', no = need(row, 'no');
        if (no === '__proto__') bad('单号无效，请重新填写', '单号');
        return Object.hasOwn(s[table], no) ? found({ table, id: no }) : fresh(pair(table, no));
      }
      case '任务': return taskOf(row);
    }
  }
  function named(row: Row, what: 'group' | 'train' | 'demand' | 'component'): Place {
    const { head } = columns.get('name')!, name = need(row, 'name'), id = at.find(what, name, head);
    return id ? found({ table: `${what}s`, id }) : fresh(name, nameKey(`${what}s`, name));
  }
  const found = (ref: Ref): Place => ({ ref, byId: false, key: `${keyOf(ref)}/${ref.sub ?? ''}` });
  const fresh = (key: string, gone?: string): Place => ({ ref: null, byId: false, key: `新增/${key}`, ...gone ? { gone } : {} });

  return (row: Row): Place => {
    const id = textOf('code', row.raw.id ?? null);
    if (!id || !ids) return byName(row);
    const ref = byId(id);
    if (!ref) {
      const was = base && (sheet === '成员与投入' ? segIn(base, id)
        : Object.keys(TABLE).includes(sheet) && Object.hasOwn(base[TABLE[sheet as keyof typeof TABLE]] as object, id));
      return bad(was ? '这一条在文件导出后已被删除。如仍需要，请清空编号，按新增处理' : `未找到编号“${id}”。新增的行请不要填写编号`, '编号');
    }
    // 导出时还没选火车的内容，填上火车就是加一个交付目标
    if (ref.table === 'contents' && (row.raw.train ?? null) !== null) return byName(row);
    return { ...found(ref), byId: true };
  };
}
