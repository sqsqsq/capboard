// 能写也能挑的输入框，和用它做的：选版本、选部件、选人选火车；选组。
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Ability, Comp, Pull, Ver } from '../../plan/pull.ts';
import { say, sp } from '../../plan/say.ts';
import { linked, source, ver } from '../../plan/source.ts';
import type { Id, Shift } from '../../plan/types.ts';
import { lookTrouble } from '../client.ts';
import { cn, cx, icon, tip, type Kids } from './kit.tsx';
import { low, ShiftTag } from './marks.tsx';
import { Mark } from './parts.tsx';
import { act, pull as asks, store } from './store.ts';
import { tipShow } from './tips.ts';

/* ───── 输入框和下面的清单 ───── */

/** 清单里的一行：小标题（head）、一句说明（line），或者能挑的（pick） */
interface Item {
  key: string;
  head?: Kids;
  line?: Kids;
  pick?: () => void;
  kids?: Kids;
  /** 上面隔一条线 */
  cut?: boolean;
  wide?: boolean;
  /** 现在用的就是它 */
  now?: boolean;
  /** 点了清单不收 */
  stay?: boolean;
}
type Row = Item | false | null | undefined | '';
interface ComboProps {
  id?: string;
  value?: string;
  placeholder?: string;
  label: string;
  bad?: boolean;
  mono?: boolean;
  search?: boolean;
  /** 清单最窄多宽 */
  min?: number;
  /** 正在写的字，还没动过是空 */
  rows: (text: string | null) => Row[];
  /** 写了、没挑就走开 */
  onLeave?: (text: string) => void;
}
let seq = 0;
// ↑↓ 走，回车定，Esc 收起，Tab 走开。清单画在最上层，抽屉再矮也截不掉
const Combo = ({ id, value = '', placeholder, label, bad, mono, rows, onLeave, min = 372, search }: ComboProps) => {
  const [on, setOn] = useState(false),
    [typed, setTyped] = useState<string | null>(null),
    [at, setAt] = useState(0),
    [long, setLong] = useState(false);
  const inp = useRef<HTMLInputElement>(null), menu = useRef<HTMLDivElement>(null), uid = useRef(''), name = uid.current ||= 'cmb' + ++seq;
  // 写了一半的字。挑定了就清掉，免得输入框被换掉时又存一遍
  const wip = useRef<string | null>(null);
  const list = () => rows(typed).filter((r): r is Item => !!r);
  const all = on ? list() : [], picks = all.filter((r) => r.pick), i = Math.min(at, picks.length - 1);
  const shut = () => {
    wip.current = null;
    setOn(false);
    setTyped(null);
  };
  const open = () => {
    if (on) return;
    setAt(Math.max(0, list().filter((r) => r.pick).findIndex((r) => r.now)));
    setOn(true);
  };
  const take = (r: Item) => {
    if (r.stay) {
      setAt(0);
      if (menu.current) menu.current.scrollTop = 0;
    } else shut();
    r.pick!();
  };
  const place = () => {
    const m = menu.current, r = inp.current?.getBoundingClientRect();
    if (!m || !r) return;
    const w = Math.max(min, r.width), below = innerHeight - r.bottom - 12, above = r.top - 12, up = below < 240 && above > below;
    m.style.width = w + 'px';
    m.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
    m.style.maxHeight = Math.min(440, up ? above : below) + 'px';
    m.style.top = up ? 'auto' : r.bottom + 4 + 'px';
    m.style.bottom = up ? innerHeight - r.top + 4 + 'px' : 'auto';
  };
  useLayoutEffect(() => {
    if (!on || !menu.current) return;
    if (!menu.current.matches(':popover-open')) menu.current.showPopover();
    place();
  });
  useLayoutEffect(() => {
    const e = inp.current;
    setLong(!!e && !on && e.value.length > 12 && e.scrollWidth > e.clientWidth + 1);
  });
  useEffect(() => {
    if (!on) return;
    const f = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) place();
    };
    addEventListener('scroll', f, true);
    addEventListener('resize', place);
    return () => {
      removeEventListener('scroll', f, true);
      removeEventListener('resize', place);
    };
  }, [on]);
  useEffect(() => { menu.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [i, on]);
  const key = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!on) return open();
      if (picks.length) setAt((i + (e.key === 'ArrowDown' ? 1 : picks.length - 1)) % picks.length);
    } else if (e.key === 'Enter' && on) {
      e.preventDefault();
      if (picks[i]) take(picks[i]);
    } else if (e.key === 'Escape' && on) {
      e.preventDefault();
      e.stopPropagation();
      shut();
    }
  };
  const row = (r: Item) => {
    if (r.head) return <div key={r.key} class="cmb-h">{r.head}</div>;
    if (r.line) return <div key={r.key} class={cx('cmb-t', r.cut && 'cutoff')}>{r.line}</div>;
    const n = picks.indexOf(r);
    return (<div
        key={r.key}
        id={`${name}-${n}`}
        class={cx('cmb-o', r.cut && 'cutoff', r.wide && 'wide')}
        role="option"
        aria-selected={n === i}
        onPointerMove={() => { if (n !== i) setAt(n); }}
        onClick={() => take(r)}
      >
        {r.kids}
      </div>);
  };
  return (<span class={cx('cmb', mono && 'mono', on && 'on')}>
      <input
        ref={inp} id={id} class="in" type="text" value={typed ?? value} placeholder={placeholder} autocomplete="off" spellcheck={false}
        role="combobox" aria-label={label} aria-expanded={on} aria-controls={name} aria-autocomplete="list"
        aria-activedescendant={on && picks.length ? `${name}-${i}` : undefined} aria-invalid={bad ? 'true' : undefined}
        onClick={open}
        onInput={(e) => {
          wip.current = e.currentTarget.value;
          setTyped(e.currentTarget.value);
          setAt(0);
          setOn(true);
        }}
        onKeyDown={key}
        onBlur={() => {
          const t = wip.current;
          shut();
          if (t != null) onLeave?.(t);
        }}
      />
      {icon(search ? 'search' : 'down', search ? 14 : 12)}
      {long && <span class="code cmb-l">{value}</span>}
      {on && (
        <div
          ref={menu} id={name} class={cx('cmb-m', search && 'big')} popover="manual" role="listbox" aria-label={label}
          onPointerDown={(e) => e.preventDefault()}
        >
          {all.map(row)}
        </div>
      )}
    </span>);
};
/** 对上的字标出来 */
const Found = ({ text, q }: { text: string; q: string }) => {
  const n = q.trim().length, i = n ? text.toLowerCase().indexOf(q.trim().toLowerCase()) : -1;
  return i < 0 ? <>{text}</> : <>{text.slice(0, i)}<mark>{text.slice(i, i + n)}</mark>{text.slice(i + n)}</>;
};

/* ───── 到 DevOps 查一次 ───── */

// 说清谁取的、什么时候、全不全。一个都没对上的，只写未找到：多半是写法不对，或者他看不到，不能说 DevOps 里没有
const pulled = (p: Pull, what: string, hit = p.items.length > 0): Kids => {
  const at = `${store.state.people[p.by]?.name || ''}于 ${cn(p.on)}查询，`, n = p.items.length;
  const wrong: Partial<Record<Pull['result'], string>> = {
    没权限: `${at}DevOps 提示无查看权限`,
    没连上: '无法连接 DevOps，请稍后重试',
    没有这项能力: `DevOps 不支持查询${what}列表`
  };
  const got: Partial<Record<Pull['result'], string>> = {
    取全了: `${at}共 ${n} 个`,
    说不准全不全: `${at}已取得 ${n} 个，数据完整性待核实`,
    取到一部分: `${at}仅取得 ${n} 个，数据不完整`
  };
  return sp(wrong[p.result] || (hit ? got[p.result] || `${at}已取得 ${n} 个` : '本次查询未找到匹配项，请调整关键字后重试'));
};
interface Far { busy?: boolean; pull?: Pull; /** 看板自己没连上 */ wrong?: string }
/** 查一次要等：查着的时候那一行写“正在查询”，换了输入框、关了抽屉就不等了 */
const useFar = () => {
  const [far, set] = useState<Far>({}), stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const look = (ask: (stop: AbortSignal) => Promise<Pull>) => {
    stop.current?.abort();
    const { signal } = stop.current = new AbortController();
    set({ busy: true });
    ask(signal).then(
      (pull) => set({ pull }),
      (e) => {
        if (!signal.aborted) set({ wrong: lookTrouble(e).text });
      }
    );
  };
  return [far, look] as const;
};
const farRow = ({ busy, wrong }: Far, text: string, pick: () => void): Item => (
  busy
    ? { key: 'far', line: '正在查询 DevOps…' }
    : { key: 'far', stay: true, pick, kids: <><span>从 DevOps 查询</span><span class="cap">{wrong || text}</span></> }
);
const able = (k: Ability): boolean => !!source.caps()[k];

/* ───── 选版本：直接写就行，下面只列这个部件的 ───── */

export interface UsedVersion { versionId: Id; no: string; by: string; i: number; /** 还在走的班用着的 */ live: Id[]; /** 发布过的班用过的 */ old: Id[] }
/** 一个部件登记过的版本，连同哪些班在用。还在走的班用着的在前，没人用的其次，只有发布过的班用过的最后 */
export const versionsOf = (componentId?: Id | null): UsedVersion[] => {
  const by: Record<Id, Shift[]> = {}, { shifts, versions } = store.state;
  for (const k of Object.values(shifts)) for (const m of k.maps) if (m.versionId) (by[m.versionId] ??= []).push(k);
  const rank = (v: UsedVersion) => (v.live.length ? 0 : v.old.length ? 2 : 1);
  const used = (id: Id, done: boolean) => (by[id] ?? []).filter((k) => !!k.released === done).map((k) => k.id);
  return Object.values(versions)
    .filter((v) => v.componentId === componentId)
    .map((v, i) => ({ versionId: v.id, no: v.no, by: v.by, i, live: used(v.id, false), old: used(v.id, true) }))
    .sort((a, b) => rank(a) - rank(b) || b.i - a.i);
};
const usedBy = (v: UsedVersion, shiftId?: Id | null): Kids => {
  const others = v.live.filter((k) => k !== shiftId);
  if (others.length) return <><ShiftTag id={others[0]} />{others.length > 1 ? `等 ${others.length} 个班次也使用该版本` : '也使用该版本'}</>;
  return v.live.length ? '本班次当前使用' : v.old.length ? `${say.shift(v.old.at(-1), 'short')}曾使用，已发布` : '暂无班次使用';
};
/** 看板里有的给 versionId；没有的给 no，从 DevOps 选的再带 srcId；空的是先不填 */
export interface PickedVersion { versionId?: Id | null; no?: string | null; srcId?: string | null }
export interface VersionPickProps {
  componentId?: Id | null;
  value?: PickedVersion;
  onChange: (v: PickedVersion) => void;
  /** 给哪个班次选 */
  shiftId?: Id | null;
  id?: string;
  bad?: boolean;
  label?: string;
}
export const VersionPick = ({ componentId, value = {}, onChange, shiftId, id, bad, label }: VersionPickProps) => {
  const [far, look] = useFar(), { pull } = far, s = store.state, live = linked().on;
  const comp = s.components[componentId ?? '']?.name ?? '该部件', cur = value.versionId ? s.versions[value.versionId]?.no : value.no;
  const like = !value.versionId && value.no ? ver.find(s, { componentId: componentId ?? null, no: value.no }).like : null;
  const set = (no: string, srcId?: string | null) => {
    const t = no.trim(), has = versionsOf(componentId).find((v) => v.no === t);
    onChange(!t ? {} : has ? { versionId: has.versionId } : srcId ? { no: t, srcId } : { no: t });
  };
  const rows = (text: string | null): Row[] => {
    const all = versionsOf(componentId), typed = (text || '').trim(), fits = (no: string) => low(no).includes(low(typed));
    const hit = typed ? all.filter((v) => fits(v.no)) : all.filter((v) => v.live.length || !v.old.length);
    const some = hit.slice(0, 8), more = (typed ? hit.length : all.length) - some.length, exact = all.some((v) => v.no === typed);
    // DevOps 里的也只列 8 个，没列的说清还有几个
    const vers = (pull?.items ?? []) as Ver[],
      list = vers.filter((x) => !all.some((v) => v.no === x.no) && fits(x.no)),
      left = list.length - 8;
    const know = `${comp} 已登记 ${all.length} 个版本`;
    return [
      !all.length && { key: 'h', head: sp(`${comp} 暂无已登记的版本，可直接输入版本号`) },
      pull && { key: 'ph', head: pulled(pull, '版本', vers.some((x) => fits(x.no))) },
      ...list.slice(0, 8).map((x) => ({
        key: 'p' + x.no,
        wide: x.no.length > 14,
        pick: () => set(x.no, x.id),
        kids: <><span class="code"><Found text={x.no} q={typed} /></span><span class="cap">来自 DevOps，看板中尚未使用</span></>
      })),
      left > 0 && { key: 'pm', line: sp(typed ? `另有 ${left} 个，请继续输入以缩小范围` : `已显示 8 个，另有 ${left} 个，可输入版本号查找`) },
      all.length > 0 && {
        key: 'h',
        head: sp(typed ? `${know}，匹配 ${hit.length} 个` : some.length < all.length ? `${know}，优先显示未发布的版本` : know)
      },
      ...some.map((v) => ({
        key: v.versionId,
        wide: v.no.length > 15,
        now: v.versionId === value.versionId,
        pick: () => onChange({ versionId: v.versionId }),
        kids: <><span class="code"><Found text={v.no} q={typed} /></span><span class="cap">{usedBy(v, shiftId)}</span></>
      })),
      more > 0 && { key: 'm', line: sp(typed ? `另有 ${more} 个，请继续输入以缩小范围` : `另有 ${more} 个，可输入版本号查找`) },
      typed
        && !exact
        && {
          key: 'use',
          cut: true,
          wide: typed.length > 10,
          pick: () => set(typed),
          kids: <><span class="use">{`使用“${typed}”`}</span><span class="cap">{live ? '按输入内容保存，可用于查询 DevOps' : '按输入内容保存'}</span></>
        },
      {
        key: 'none',
        cut: !typed || exact,
        pick: () => onChange({}),
        kids: <><span>暂不填写</span><span class="cap">可稍后补充，不影响分工和接单</span></>
      },
      live && !able('列版本') && { key: 'cant', line: 'DevOps 不支持列出版本。输入版本号后，仍可按该版本查询' },
      live
        && able('列版本')
        && (!pull || pull.result === '没连上')
        && farRow(far, '点击后查询，结果供选择', () => look((stop) => asks.vers(componentId ? [componentId] : [], stop))),
    ];
  };
  return (<div class="vpk">
      <Combo id={id} value={cur || ''} placeholder="版本待定" mono bad={bad} label={label || sp(`${comp} 的版本`)} rows={rows} onLeave={(t) => set(t)} />
      {like && (
        <div class="cap vpk-l">
          {`看板中已有相近的版本号 ${like.no}，`}
          <button type="button" class="lnk" onClick={() => onChange({ versionId: like.id })}>改用该版本</button>
        </div>
      )}
    </div>);
};
/** 别的部件有同一个号时提一句，没有就不画 */
export const TwinNote = ({ componentId, versionId, no }: PickedVersion & { componentId?: Id | null }) => {
  const { versions, components } = store.state, v = versionId ? versions[versionId] : undefined, num = v ? v.no : no;
  const own = componentId || v?.componentId;
  const l = !num
    ? []
    : Object.values(versions).filter((x) => x.no === num && x.componentId !== own).flatMap((x) => components[x.componentId]?.name ?? []);
  if (!l.length) return null;
  return (<span class="cap twin">
      {sp(`${l.slice(0, 2).join('、')}${l.length > 2 ? `等 ${l.length} 个部件` : ''} 也有版本号 `)}
      <span class="code">{num}</span>
      ，属于不同部件，互不影响
    </span>);
};

/* ───── 选部件：搜看板自己的清单 ───── */

/** 哪几列火车在用 */
const usersOf = (cid: Id, not?: Id | null) => {
  const { trains, shifts } = store.state;
  const runs = (id: Id) => Object.values(shifts).some((k) => k.trainId === id && !k.released && k.maps.some((m) => m.componentId === cid));
  return Object.values(trains)
    .filter((t) => t.id !== not && t.status !== '归档' && (t.components.includes(cid) || runs(t.id)))
    .map((t) => t.short || t.name);
};
type NewComp = { name: string; project?: string; srcId?: string | null };
const addComp = async (k: NewComp): Promise<Id | undefined> => {
  const r = await act.commit('comp.add', { project: '', srcId: null, devGroups: [], testGroups: [], ...k });
  if (!r.ok) throw new Error(r.trouble.text);
  return Object.values(store.state.components).find((x) => x.name === k.name.trim() && (!k.project || x.project === k.project))?.id;
};
export interface PartPickProps {
  onPick: (id: Id) => void;
  except?: Id[];
  /** 给哪列火车加：这一列自己不算“正在使用” */
  trainId?: Id | null;
  placeholder?: string;
  id?: string;
  bad?: boolean;
}
export const PartPick = ({ onPick, except = [], trainId, placeholder = '搜索部件，例如 Cloud', id, bad }: PartPickProps) => {
  const [far, look] = useFar(), can = act.can('comp.add', {}), [wrong, setWrong] = useState('');
  const add = (k: NewComp) => addComp(k).then(
    (i) => {
      setWrong('');
      if (i) onPick(i);
    },
    (e: Error) => setWrong(e.message)
  );
  const rows = (text: string | null): Row[] => {
    const typed = (text || '').trim(),
      fits = (c: { name: string; project?: string }) => low(c.name + (c.project ?? '')).includes(low(typed));
    // DevOps 查的是当时写的那几个字，改写成别的就不算数，能再查一次
    const pull = far.pull && low(typed).includes(low(far.pull.args.text)) ? far.pull : null, all = Object.values(store.state.components);
    const hit = all.filter((c) => !except.includes(c.id) && fits(c)),
      at = Object.fromEntries(hit.map((c) => [c.id, usersOf(c.id, trainId)]));
    const a = hit.filter((c) => at[c.id].length).slice(0, 5), b = hit.filter((c) => !at[c.id].length).slice(0, 7 - a.length);
    const more = hit.length - a.length - b.length, had = typed ? all.find((c) => c.name === typed) : undefined;
    const row = (c: { id: Id; name: string }, note: string): Item => ({
      key: c.id,
      wide: c.name.length > 16,
      pick: () => onPick(c.id),
      kids: <><b><Found text={c.name} q={typed} /></b><span class="cap">{note}</span></>
    });
    const known = (x: Comp) => all.some((c) => c.srcId === x.id || (c.name === x.name && c.project === x.project));
    const list = pull && typed ? (pull.items as Comp[]).filter((x) => !known(x) && fits(x)) : [];
    return [
      a.length > 0 && { key: 'h1', head: '其他火车正在使用' },
      ...a.map((c) => row(c, sp(`${at[c.id].slice(0, 3).join('、')} 正在使用${c.project ? `，${c.project}` : ''}`))),
      b.length > 0 && { key: 'h2', head: a.length ? '其他部件' : '部件清单' },
      ...b.map((c) => row(c, c.project || '所属项目待填写')),
      !hit.length && !had && { key: 'no', line: typed ? `部件清单中未找到“${typed}”` : '清单中的部件均已添加' },
      had && except.includes(had.id) && { key: 'had', line: sp(`${had.name} 已添加`) },
      more > 0 && { key: 'm', line: sp(`另有 ${more} 个，${typed ? '请继续输入以缩小范围' : '可输入名称查找'}`) },
      pull && typed && { key: 'ph', cut: true, line: pulled(pull, '部件') },
      ...list.slice(0, 6).map((x) => ({
        key: 'p' + x.id,
        wide: true,
        pick: () => add({ name: x.name, project: x.project, srcId: x.id }),
        kids: <><b><Found text={x.name} q={typed} /></b><span class="cap">{sp(`${x.project}，选择后加入看板的部件清单`)}</span></>
      })),
      list.length > 6 && { key: 'pm', line: sp(`另有 ${list.length - 6} 个，请继续输入以缩小范围`) },
      typed
        && !had
        && can.ok
        && {
          key: 'add',
          cut: true,
          wide: typed.length > 8,
          pick: () => add({ name: typed }),
          kids: <><span class="use">{`新建部件“${typed}”`}</span><span class="cap">加入看板的部件清单，所属项目可稍后填写</span></>
        },
      typed && !had && !can.ok && can.reason && { key: 'add', cut: true, line: sp(`无法新建部件：${can.reason}`) },
      typed && (!pull || pull.result === '没连上') && able('搜部件') && farRow(far, '点击后查询', () => look((stop) => asks.comps(typed, stop))),
    ];
  };
  return (<>
      <Combo id={id} placeholder={placeholder} bad={bad} label="搜索部件" rows={rows} search min={400} />
      {wrong && <div class="fd-e" role="alert"><Mark t="bad" />{`部件未加入：${wrong}`}</div>}
    </>);
};

/* ───── 选了几个就是几个能去掉的标签 ───── */

interface TagsProps { value: Id[]; onChange: (v: Id[]) => void; face: (id: Id) => string | undefined; least?: number; leastText?: string }
const Tags = ({ value, onChange, face, least = 0, leastText = `至少保留 ${least} 个` }: TagsProps) => {
  if (!value.length) return null;
  const full = value.length <= least;
  return (<div class="tgs">
      {value.map((i) => (
        <span key={i} class="tg cut-x">
          {face(i)}
          <button
            type="button" class="tg-x" aria-label={sp(`移除 ${face(i)}`)} aria-disabled={full ? 'true' : undefined} {...tip(full && leastText)}
            onClick={(e) => (full ? tipShow(e.currentTarget) : onChange(value.filter((x) => x !== i)))}
          >
            {icon('x', 10)}
          </button>
        </span>
      ))}
    </div>);
};
export interface PartTagsProps { value?: Id[]; onChange: (v: Id[]) => void; trainId?: Id | null; id?: string; bad?: boolean }
export const PartTags = ({ value = [], onChange, trainId, id, bad }: PartTagsProps) => (<div>
    <Tags value={value} onChange={onChange} face={(i) => store.state.components[i]?.name} />
    <PartPick id={id} bad={bad} except={value} trainId={trainId} onPick={(c) => onChange([...value, c])} />
  </div>);
export interface TagPickProps extends Omit<PartTagsProps, 'trainId'> {
  options: { id: Id; name: string; note?: string; group?: string }[];
  placeholder?: string;
  /** 至少留几个，不让再去掉时说为什么 */
  least?: number;
  leastText?: string;
}
export const TagPick = ({ value = [], onChange, options, placeholder = '添加人员', least, leastText, id, bad }: TagPickProps) => {
  const rows = (text: string | null): Row[] => {
    const l = options.filter((o) => !value.includes(o.id) && low(o.name + (o.note || '')).includes(low(text)));
    if (!l.length) return [{ key: 'no', line: text ? `未找到“${text.trim()}”` : '均已添加' }];
    return l.slice(0, 40).flatMap((o, i) => [
      o.group && o.group !== l[i - 1]?.group && { key: 'g' + o.group, head: o.group },
      {
        key: o.id,
        pick: () => onChange([...value, o.id]),
        kids: <><b><Found text={o.name} q={text || ''} /></b><span class="cap">{o.note}</span></>
      },
    ]);
  };
  return (<div>
      <Tags value={value} onChange={onChange} least={least} leastText={leastText} face={(i) => options.find((o) => o.id === i)?.name ?? i} />
      <Combo id={id} placeholder={placeholder} bad={bad} label={placeholder} rows={rows} search min={320} />
    </div>);
};

/* ───── 选组：默认组只有一个是下拉，有几个就并排摆，一个都不预先选 ───── */

export interface GroupPickProps {
  /** lead 是空的：这个组还没有组长 */
  groups: { id: Id; name: string; lead?: unknown }[];
  /** 这个部件的默认组 */
  picks?: Id[];
  value?: Id[];
  onChange: (v: Id[]) => void;
  id?: string;
  bad?: boolean;
  label?: string;
}
export const GroupPick = ({ groups, picks = [], value = [], onChange, id, bad, label = '负责组' }: GroupPickProps) => {
  const by = new Map(groups.map((x) => [x.id, x])), of = (ids: Id[]) => ids.flatMap((i) => by.get(i) ?? []);
  const mine = of(picks), rest = groups.filter((x) => !mine.includes(x)), none = of(value).filter((x) => 'lead' in x && !x.lead);
  const opt = (x: { id: Id; name: string }) => <option key={x.id} value={x.id}>{x.name}</option>;
  const warn = none.length > 0 && <span class="cap t-warn">{`${none.map((x) => x.name).join('、')}暂无组长，派发后无人接单`}</span>;
  if (mine.length < 2) return (<div class="gpk">
        <select
          id={id} class="in sm" value={value[0] || ''} aria-label={label} aria-invalid={bad ? 'true' : undefined}
          onChange={(e) => onChange(e.currentTarget.value ? [e.currentTarget.value] : [])}
        >
          {!value[0] && <option value="">选择组</option>}
          {mine.length > 0 && <optgroup label="该部件的默认组">{mine.map(opt)}</optgroup>}
          {!mine.length ? rest.map(opt) : rest.length > 0 && <optgroup label="其他组">{rest.map(opt)}</optgroup>}
        </select>
        {warn}
      </div>);
  const left = rest.filter((x) => !value.includes(x.id));
  return (<div class="gpk" role="group" aria-label={label} id={id}>
      <div class={cx('picks', bad && 'bad')}>
        {[...mine, ...of(value).filter((x) => !mine.includes(x))].map((x) => (
          <button
            key={x.id} type="button" class="pick" aria-pressed={value.includes(x.id)}
            onClick={() => onChange(value.includes(x.id) ? value.filter((i) => i !== x.id) : [...value, x.id])}
          >
            {x.name}
          </button>
        ))}
        {left.length > 0 && (
          <select
            class="pick" value="" aria-label="选择其他组"
            onChange={(e) => {
              const v = e.currentTarget.value;
              e.currentTarget.value = '';
              if (v) onChange([...value, v]);
            }}
          >
            <option value="">其他组</option>
            {left.map(opt)}
          </select>
        )}
      </div>
      {warn}
    </div>);
};
