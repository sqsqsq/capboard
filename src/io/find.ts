// 按表里写的名字找到是哪一条。一张表开始之前重新排一次，几万行也只查表。
import { list } from '../plan/base.ts';
import type { Id, Person, State } from '../plan/types.ts';
import { bad } from './cells.ts';

type Named = 'group' | 'component' | 'train' | 'demand';
type Inner = 'content' | 'target' | 'shift' | 'version';
export interface Finder {
  person(text: string, head: string): Id;
  /** 几个人；写错了分隔符也说得清。 */
  people(names: readonly string[], head: string): Id[];
  /** 没有就是 undefined。两条同名的报错，不替人挑一条。 */
  find(what: Named, text: string, head: string): Id | undefined;
  /** 没有也报错。 */
  need(what: Named, text: string, head: string): Id;
  /** 键用 `pair` 拼：content 需求|名字，target 内容|火车，shift 火车|班次号，version 部件|版本号。 */
  has: Record<Inner, Map<string, Id>>;
}

export const pair = (...parts: (string | null | undefined)[]): string => parts.map((part) => part ?? '').join('\n');
const SHEET: Record<Named, string> = { group: '组', component: '部件', train: '火车', demand: '需求' };
type One = { id: Id; name: string; project?: string };

/** `was` 是导入以前的：同一份文件里改了组名，别的表还写着旧名字的，也找得到。 */
export function finder(s: State, was: State): Finder {
  const people = new Map<string, Person[]>();
  const add = (text: string | undefined, one: Person) => {
    if (text) people.get(text)?.push(one) ?? people.set(text, [one]);
  };
  const known = (one: Person) => {
    add(one.name, one);
    add(`${one.name}（${one.id}）`, one);
    if (one.empNo) add(`${one.name}（${one.empNo}）`, one);
  };
  for (const one of list(s.people)) known(one);
  for (const { id, name } of list(was.people)) {
    if (s.people[id].name !== name && !people.has(name)) known({ ...s.people[id], name });
  }

  const named = (now: readonly One[], old: readonly One[]): Map<string, Set<Id>> => {
    const out = new Map<string, Set<Id>>();
    const put = (text: string, { id }: One) => out.get(text)?.add(id) ?? out.set(text, new Set([id]));
    // 几种写法一样重：名字撞了别人的“名字（编号）”也算两条
    for (const one of now) for (const text of [one.name, `${one.name}（${one.id}）`]) put(text, one);
    for (const one of now) if (one.project) put(`${one.name}（${one.project}）`, one);
    const fresh = new Set(out.keys());
    for (const one of now === old ? [] : old) if (!fresh.has(one.name)) put(one.name, one);
    return out;
  };
  const once = <T>(make: () => T) => { let made: T | undefined; return () => (made ??= make()); };
  const at: Record<Named, () => Map<string, Set<Id>>> = {
    group: once(() => named(list(s.groups), list(was.groups))),
    component: once(() => named(list(s.components), list(was.components))),
    train: once(() => named(list(s.trains), list(was.trains))),
    demand: once(() => named(list(s.demands), list(was.demands))),
  };
  const inner = <T extends { id: Id }>(now: readonly T[], old: readonly T[], key: (one: T) => string): Map<string, Id> => {
    const out = new Map<string, Id>();
    for (const one of [...now, ...old]) if (!out.has(key(one))) out.set(key(one), one.id);
    return out;
  };

  const person = (text: string, head: string): Id => {
    const all = people.get(text) ?? [], now = all.length > 1 ? all.filter(({ active }) => active) : all;
    if (now.length === 1) return now[0].id;
    if (now.length > 1) return bad(`有 ${now.length} 位同名人员“${text}”，请写成“${text}（${now[0].empNo ?? now[0].id}）”，注明工号或编号`, head);
    const several = /[,，;；]/.test(text) || [...people.keys()].some((name) => name !== text && text.includes(name));
    return bad(`未找到人员“${text}”${several ? '；多个人请用“、”隔开' : ''}`, head);
  };
  const find: Finder['find'] = (what, text, head) => {
    const ids = [...at[what]().get(text) ?? []];
    if (ids.length < 2) return ids[0];
    return bad(`有 ${ids.length} 个同名的${SHEET[what]}“${text}”，请写成“${text}（${ids[0]}）”，注明编号`, head);
  };
  return {
    person, find,
    people: (names, head) => [...new Set(names.map((name) => person(name, head)))],
    need: (what, text, head) => find(what, text, head)
      ?? bad(`未找到${SHEET[what]}“${text}”。请先在“${SHEET[what]}”表中填写，或改为已有的${SHEET[what]}`, head),
    has: {
      content: inner(list(s.contents), list(was.contents), (one) => pair(one.demandId, one.name)),
      target: inner(list(s.targets), [], (one) => pair(one.contentId, one.trainId)),
      shift: inner(list(s.shifts), list(was.shifts), (one) => pair(one.trainId, one.no)),
      version: inner(list(s.versions), [], (one) => pair(one.componentId, one.no)),
    },
  };
}
