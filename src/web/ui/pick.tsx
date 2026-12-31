// 能搜也能挑的输入框，和用它做的：选版本、选部件、选人选火车；选组。
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { verDesc } from '../../plan/base.ts';
import type { Ability, Comp, Pull, Ver } from '../../plan/pull.ts';
import { say, sp } from '../../plan/say.ts';
import { linked, source, ver } from '../../plan/source.ts';
import type { Id, Shift } from '../../plan/types.ts';
import { verRows } from '../../plan/act-ver.ts';
import { lookTrouble } from '../client.ts';
import { cn, cx, icon, tip, type Kids } from './kit.tsx';
import { low, ShiftTag } from './marks.tsx';
import { Btn, Mark } from './parts.tsx';
import { act, checks, pull as asks, store } from './store.ts';
import { open as openForm } from './stack.ts';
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
  /** 清单不收，也不回到开头：接着往下看 */
  more?: boolean;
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
  /** 写了、没挑就走开。写的只是搜索词，不能当成选了什么 */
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
    // 接着打字是换掉原来的，不是插在中间
    inp.current?.select();
    setAt(Math.max(0, list().filter((r) => r.pick).findIndex((r) => r.now)));
    setOn(true);
  };
  const take = (r: Item) => {
    if (r.more) {
      // 停在原来的位置，新列出来的头一个正好接上
    } else if (r.stay) {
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

// 说清谁取的、什么时候、全不全，下一步做什么：结论和批量登记、关联部件用同一句
const pulled = (p: Pull, what: '部件' | '版本', unlinked = false): Kids => {
  const { text, next } = source.listSay(what, [...p.said.values()][0] ?? p, p.items.length, unlinked);
  return <>{sp(`${store.state.people[p.by]?.name || ''}于 ${cn(p.on)}查询：${text}`)}{next && <span class="cap cmb-n">{sp(next)}</span>}</>;
};
/** 一次先画多少行。都能翻到：到底了再接着列 */
const PAGE = 50;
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
const farRow = ({ busy, wrong }: Far, text: string, pick: () => void, name = '从 DevOps 查询'): Item => (
  busy
    ? { key: 'far', line: '正在查询 DevOps…' }
    : { key: 'far', stay: true, pick, kids: <><span>{name}</span><span class="cap">{wrong || text}</span></> }
);
const able = (k: Ability): boolean => !!source.caps()[k];

/* ───── 选版本：写字只是搜索，点了列表里的才算选。平台还没有的另走“手动填写” ───── */

export interface UsedVersion { versionId: Id; no: string; by: string; /** 移出备选了 */ off: boolean; /** 还在走的班用着的 */ live: Id[]; /** 发布过的班用过的 */ old: Id[] }
/** 一个部件登记过的版本，连同哪些班在用。从新到旧 */
export const versionsOf = (componentId?: Id | null): UsedVersion[] => {
  const by: Record<Id, Shift[]> = {}, { shifts, versions } = store.state;
  for (const k of Object.values(shifts)) for (const m of k.maps) if (m.versionId) (by[m.versionId] ??= []).push(k);
  const used = (id: Id, done: boolean) => (by[id] ?? []).filter((k) => !!k.released === done).map((k) => k.id);
  return Object.values(versions)
    .filter((v) => v.componentId === componentId)
    .map((v) => ({ versionId: v.id, no: v.no, by: v.by, off: !!v.off, live: used(v.id, false), old: used(v.id, true) }))
    .sort((a, b) => verDesc(a.no, b.no));
};
const usedBy = (v: UsedVersion, shiftId?: Id | null): Kids => {
  const others = v.live.filter((k) => k !== shiftId);
  if (others.length) return <><ShiftTag id={others[0]} />{others.length > 1 ? `等 ${others.length} 个班次也使用该版本` : '也使用该版本'}</>;
  return v.live.length ? '本班次当前使用' : v.old.length ? `${say.shift(v.old.at(-1), 'short')}曾使用，已发布` : '暂无班次使用';
};
/** 看板里有的给 versionId；没有的给 no，从 DevOps 选的再带 srcId；空的是先不填 */
export interface PickedVersion {
  versionId?: Id | null; no?: string | null; srcId?: string | null;
  /** 还没有正式号，先建一份规划。只有 plan 的地方会给 */
  draft?: { name?: string | null; guess?: string | null } | null;
}
export interface VersionPickProps {
  componentId?: Id | null;
  value?: PickedVersion;
  onChange: (v: PickedVersion) => void;
  /** 给哪个班次选 */
  shiftId?: Id | null;
  id?: string;
  bad?: boolean;
  label?: string;
  /** 可以先用规划，以后再确定正式版本 */
  plan?: boolean;
  /** 只要正式版本：拿去查 DevOps 的，未定号的规划查不出来 */
  real?: boolean;
}
/** 还没点“使用”就去保存，抽屉拦下来，露出这一句 */
const unsaved = (what: string) => <p class="cap t-warn" role="alert" hidden>{`尚未保存。请先点击“${what}”，或取消填写`}</p>;
/** 没有正式号先规划：名字、预计号都能空着 */
const Draft = ({ comp, onUse, onShut }: { comp: string; onUse: (d: { name: string; guess: string }) => void; onShut: () => void }) => {
  const [name, setName] = useState(''), [guess, setGuess] = useState(''), use = () => onUse({ name: name.trim(), guess: guess.trim() });
  const key = (e: KeyboardEvent) => {
    if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') onShut();
    else use();
  };
  return (<div class="vpk-h" role="group" aria-label="先用规划版本">
      <input
        class="in" type="text" value={name} aria-label={sp(`${comp} 的规划名称`)} placeholder="规划名称，可不填" maxLength={40} autocomplete="off"
        onInput={(e) => setName(e.currentTarget.value)} onKeyDown={key}
      />
      <input
        class="in code" type="text" value={guess} aria-label={sp(`${comp} 的预计版本号`)} placeholder="预计版本号，可不填" maxLength={100} autocomplete="off"
        spellcheck={false} onInput={(e) => setGuess(e.currentTarget.value)} onKeyDown={key}
      />
      <p class="cap">可先排期和安排人员，其他班次也可共用。确定正式版本后一起更新</p>
      {unsaved('使用该规划')}
      <div class="r">
        <Btn sm pri onClick={use}>使用该规划</Btn>
        <Btn sm quiet onClick={onShut}>取消</Btn>
      </div>
    </div>);
};
/** 平台上还没有、或者列不出来的版本：先看清要存什么、拿什么去查，再点使用 */
const Hand = ({ comp, componentId, from, onUse, onShut }: {
  comp: string; componentId?: Id | null; from: string; onUse: (no: string) => void; onShut: () => void
}) => {
  const [no, setNo] = useState(from), inp = useRef<HTMLInputElement>(null), text = no.trim(), like = linked();
  useEffect(() => inp.current?.focus(), []);
  const { hit, like: twin } = text ? ver.find(store.state, { componentId: componentId ?? null, no: text }) : { hit: null, like: null };
  const example = source.versionExample();
  return (<div class="vpk-h" role="group" aria-label="手动填写版本号">
      <input
        ref={inp} class="in code" type="text" value={no} aria-label={sp(`${comp} 的完整版本号`)} placeholder="填写完整版本号" maxLength={200} autocomplete="off"
        spellcheck={false} onInput={(e) => setNo(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') onShut();
          else if (text) onUse(text);
        }}
      />
      {text && (
        <p class="cap">
          {hit ? '看板中已登记该版本，将直接使用：' : like.on ? '将按以下内容保存，并用它查询 DevOps：' : '将按以下内容保存：'}
          {`部件“${comp}”，版本“`}<b class="code">{text}</b>”
        </p>
      )}
      {twin && <p class="cap t-warn">{sp(`看板中已有相近的版本号 ${twin.no}，请确认是否为同一版本`)}</p>}
      {example && <p class="cap">{'DevOps 中的写法示例：'}<span class="code">{example}</span></p>}
      {unsaved('使用该版本号')}
      <div class="r">
        <Btn sm pri why={text ? null : '请填写版本号'} onClick={() => onUse(text)}>使用该版本号</Btn>
        <Btn sm quiet onClick={onShut}>取消</Btn>
      </div>
    </div>);
};
/** 选好的这个版本核实到哪一步 */
const State = ({ id }: { id: Id }) => {
  const s = store.state, v = s.versions[id], said = source.verSay(s, say, v, false);
  return (<div class="cap vpk-l">
    <span {...tip(said.text)}>{said.word}</span>
    {said.open && !said.ask && act.can('ver.check', {}).ok && (checks.now ? '，正在核实' : <>，<button type="button" class="lnk" onClick={() => void checks.add([id])}>从 DevOps 核实</button></>)}
  </div>);
};
export const VersionPick = ({ componentId, value = {}, onChange, shiftId, id, bad, label, plan, real }: VersionPickProps) => {
  const [far, look] = useFar(), { pull } = far, s = store.state, live = linked().on, [cap, setCap] = useState(PAGE);
  // hand 是正在手填的，left 是搜了没选就走开的字
  const [hand, setHand] = useState<string | null>(null), [left, setLeft] = useState(''), [draft, setDraft] = useState(false);
  const part = s.components[componentId ?? ''], comp = part?.name ?? '该部件';
  const cur = value.versionId ? s.versions[value.versionId]?.no : value.draft ? sp(`${value.draft.name || '新规划'}（未定号）`) : value.no;
  const like = !value.versionId && value.no ? ver.find(s, { componentId: componentId ?? null, no: value.no }).like : null;
  const pick = (v: PickedVersion) => {
    setHand(null);
    setDraft(false);
    setLeft('');
    onChange(v);
  };
  const use = (no: string, srcId?: string | null) => {
    const has = versionsOf(componentId).find((v) => v.no === no);
    pick(has ? { versionId: has.versionId } : srcId ? { no, srcId } : { no });
  };
  /** 就地登记，登记好了直接选上；写法有误、和已有的相近，开抽屉去改 */
  const register = async (no: string) => {
    setLeft('');
    const row = { componentId, no }, [said] = verRows(store.state, [row]), r = ['新增', '已登记', '恢复'].includes(said.state) ? await act.commit('ver.add', { rows: [row] }) : null;
    const id = r?.ok && Object.values(store.state.versions).find((v) => v.componentId === componentId && v.no === said.no)?.id;
    if (id) pick({ versionId: id });
    else openForm('ver.add', { rows: [row], componentId }, r?.trouble ?? null);
  };
  const rows = (text: string | null): Row[] => {
    const typed = (text || '').trim(), mine = versionsOf(componentId).filter((v) => !real || !s.versions[v.versionId]?.draft), fits = (no: string) => low(no).includes(low(typed));
    const all = mine.filter((v) => !v.off || v.versionId === value.versionId || v.no === typed), off = mine.length - all.length;
    const vers = (pull?.items ?? []) as Ver[], news = vers.filter((x) => !mine.some((v) => v.no === x.no));
    // 登记过的和 DevOps 的排在一起，从新到旧，各写清是哪来的、谁在用
    const every: { no: string; v?: UsedVersion; x?: Ver }[] = [...all.map((v) => ({ no: v.no, v })), ...news.map((x) => ({ no: x.no, x }))]
      .sort((a, b) => verDesc(a.no, b.no));
    const hit = every.filter((k) => fits(k.no)), some = hit.slice(0, cap), more = hit.length - some.length;
    return [
      pull && { key: 'ph', head: pulled(pull, '版本', !part?.srcId) },
      {
        key: 'h',
        head: sp(!every.length ? `${comp} 暂无已登记的版本`
          : typed ? (hit.length ? `匹配 ${hit.length} 个，共 ${every.length} 个版本` : `${every.length} 个版本中没有匹配“${typed}”的`)
          : pull ? `${comp} 共 ${every.length} 个版本，其中 ${news.length} 个来自 DevOps，尚未登记` : `${comp} 已登记 ${every.length} 个版本`)
      },
      ...some.map(({ no, v, x }): Item => ({
        key: v?.versionId ?? 'p' + (x!.id ?? no),
        wide: no.length > 14,
        now: !!v && v.versionId === value.versionId,
        pick: () => (v ? pick({ versionId: v.versionId }) : use(no, x!.id)),
        kids: <><span class="code"><Found text={no} q={typed} /></span><span class="cap">{v ? (v.off ? '已移出备选' : <>{s.versions[v.versionId]?.draft?.guess ? `预计 ${s.versions[v.versionId].draft!.guess}，` : ''}{usedBy(v, shiftId)}</>) : '来自 DevOps，看板中尚未使用'}</span></>
      })),
      more > 0 && {
        key: 'more', more: true, pick: () => setCap(cap + PAGE),
        kids: <><span>{sp(`再显示 ${Math.min(PAGE, more)} 个`)}</span><span class="cap">{sp(`还有 ${more} 个`)}</span></>
      },
      off > 0 && { key: 'off', line: sp(`另有 ${off} 个已移出备选，可在“设置”的部件清单中恢复`) },
      live && !able('列版本') && { key: 'cant', line: sp(Object.values(source.listSay('版本', { result: '没有这项能力', more: false }, 0)).slice(1).join('。')) },
      live && able('列版本') && pull?.more && pull.result !== '没连上' && farRow(far, '清单还有下一页', () => look((stop) => asks.more(pull.id, stop)), '继续获取'),
      live && able('列版本') && (!pull || pull.result !== '取全了') && farRow(
        far, '点击后查询，结果供选择', () => look((stop) => asks.vers(componentId ? [componentId] : [], stop)), pull ? '重新查询 DevOps' : undefined
      ),
      typed && !hit.some((k) => k.no === typed) && !!componentId && act.can('ver.add', {}).ok && {
        key: 'reg',
        cut: true,
        pick: () => void register(typed),
        kids: <><span class="use">登记并使用“{typed}”</span><span class="cap">{able('核实版本') ? '登记后自动从 DevOps 核实，不必等待结果' : '登记后可在各班次中选用'}</span></>
      },
      {
        key: 'use',
        cut: true,
        pick: () => {
          setLeft('');
          setDraft(false);
          setHand(typed);
        },
        kids: <><span class="use">手动填写</span><span class="cap">{typed ? sp(`以“${typed}”为基础填写完整版本号`) : '列表中没有时，填写完整版本号'}</span></>
      },
      plan && {
        key: 'draft',
        pick: () => {
          setLeft('');
          setHand(null);
          setDraft(true);
        },
        kids: <><span class="use">先用规划版本</span><span class="cap">正式版本号未确定时使用，之后再确定</span></>
      },
      // 正在搜的时候不给这一项：回车会误清空
      !typed && {
        key: 'none',
        pick: () => pick({}),
        kids: <><span>暂不填写</span><span class="cap">可稍后补充，不影响分工和接单</span></>
      },
    ];
  };
  return (<div class="vpk">
      <Combo
        id={id} value={cur || ''} placeholder="版本待定" mono bad={bad} label={label || sp(`${comp} 的版本`)} rows={rows}
        onLeave={(t) => setLeft(t.trim() === (cur ?? '') ? '' : t.trim())}
      />
      {value.versionId && s.versions[value.versionId] && !s.versions[value.versionId].draft && <State id={value.versionId} />}
      {draft && <Draft comp={comp} onUse={(d) => pick({ draft: d })} onShut={() => setDraft(false)} />}
      {left && hand === null && !draft && (
        <div class="cap vpk-l" role="status">
          {`“${left}”仅用于搜索，未保存。请从列表中选择，或`}
          <button type="button" class="lnk" onClick={() => { setHand(left); setLeft(''); }}>手动填写</button>
        </div>
      )}
      {hand !== null && <Hand comp={comp} componentId={componentId} from={hand} onUse={(no) => use(no)} onShut={() => setHand(null)} />}
      {like && (
        <div class="cap vpk-l">
          {`看板中已有相近的版本号 ${like.no}，`}
          <button type="button" class="lnk" onClick={() => pick({ versionId: like.id })}>改用该版本</button>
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
  const [far, look] = useFar(), can = act.can('comp.add', {}), [wrong, setWrong] = useState(''), [cap, setCap] = useState(PAGE);
  const add = (k: NewComp) => addComp(k).then(
    (i) => {
      setWrong('');
      if (i) onPick(i);
    },
    (e: Error) => setWrong(e.message)
  );
  // 看板里已有同名、还没关联的：补上关联，不再建一个
  const link = async (componentId: Id, x: Comp, pullId: string) => {
    const r = await act.commit('comp.link', { componentId, pullId, key: `${x.id ?? ''}|${x.name}|${x.project || ''}` });
    setWrong(r.ok ? '' : r.trouble.text);
    if (r.ok && !except.includes(componentId)) onPick(componentId);
  };
  const rows = (text: string | null): Row[] => {
    const typed = (text || '').trim(),
      fits = (c: { name: string; project?: string }) => low(c.name + (c.project ?? '')).includes(low(typed));
    // DevOps 查的是当时写的那几个字，改写成别的就不算数，能再查一次
    const pull = far.pull && low(typed).includes(low(far.pull.args.text)) ? far.pull : null, all = Object.values(store.state.components);
    const hit = all.filter((c) => !except.includes(c.id) && fits(c)),
      at = Object.fromEntries(hit.map((c) => [c.id, usersOf(c.id, trainId)]));
    const a = hit.filter((c) => at[c.id].length).slice(0, cap), b = hit.filter((c) => !at[c.id].length).slice(0, cap - a.length);
    const more = hit.length - a.length - b.length, had = typed ? all.find((c) => c.name === typed) : undefined;
    const row = (c: { id: Id; name: string }, note: string): Item => ({
      key: c.id,
      wide: c.name.length > 16,
      pick: () => onPick(c.id),
      kids: <><b><Found text={c.name} q={typed} /></b><span class="cap">{note}</span></>
    });
    // 已经关联的，上面看板那一段里就有。同名、还没关联、项目不冲突的，选了就是给它补上关联
    const list = pull && typed ? (pull.items as Comp[]).filter(fits).flatMap((x) => {
      const { linked: done, same } = source.twinOf(store.state, x);
      return done ? [] : [{ x, mine: x.id ? same.filter((c) => !c.srcId && (!c.project || !x.project || c.project === x.project)) : [] }];
    }) : [];
    return [
      a.length > 0 && { key: 'h1', head: '其他火车正在使用' },
      ...a.map((c) => row(c, sp(`${at[c.id].slice(0, 3).join('、')} 正在使用${c.project ? `，${c.project}` : ''}`))),
      b.length > 0 && { key: 'h2', head: a.length ? '其他部件' : '部件清单' },
      ...b.map((c) => row(c, c.project || '所属项目待填写')),
      !hit.length && !had && { key: 'no', line: typed ? `部件清单中未找到“${typed}”` : '清单中的部件均已添加' },
      had && except.includes(had.id) && { key: 'had', line: sp(`${had.name} 已添加`) },
      more > 0 && {
        key: 'm', more: true, pick: () => setCap(cap + PAGE),
        kids: <><span>{sp(`再显示 ${Math.min(PAGE, more)} 个`)}</span><span class="cap">{sp(`还有 ${more} 个，也可输入名称查找`)}</span></>
      },
      pull && typed && { key: 'ph', cut: true, line: pulled(pull, '部件') },
      ...list.slice(0, cap).map(({ x, mine }): Item => {
        const kids = (note: string) => <><b><Found text={x.name} q={typed} /></b><span class="cap">{sp(`${x.project || 'DevOps 未提供所属项目'}，${note}`)}</span></>;
        const key = `p${x.id}|${x.name}|${x.project}`;
        if (mine.length > 1) return { key, line: sp(`${x.name}（${x.project || '项目未知'}）：看板中有 ${mine.length} 个同名部件，请先在“设置”的部件清单中关联`) };
        if (mine.length) return { key, wide: true, pick: () => void link(mine[0].id, x, pull!.id), kids: kids(`与看板中的同名部件关联${mine[0].project || !x.project ? '' : '，并补充所属项目'}`) };
        return { key, wide: true, pick: () => add({ name: x.name, project: x.project, srcId: x.id }), kids: kids('选择后加入看板的部件清单') };
      }),
      list.length > cap && { key: 'pm', line: sp(`另有 ${list.length - cap} 个，请继续输入以缩小范围`) },
      pull?.more && pull.result !== '没连上' && typed && farRow(far, '清单还有下一页', () => look((stop) => asks.more(pull.id, stop)), '继续获取'),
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
      typed && linked().on && !able('搜部件') && { key: 'cant', line: '当前接入方式不提供部件查询，请从部件清单选择或新建部件' },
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
  options: { id: Id; name: string; note?: string; group?: string; /** 说明写在 note，这里写了不显示 */ sub?: never }[];
  placeholder?: string;
  /** 至少留几个，不让再去掉时说为什么 */
  least?: number;
  leastText?: string;
}
/** 下拉里先摆多少个 */
const MORE = 40;
export const TagPick = ({ value = [], onChange, options, placeholder = '添加人员', least, leastText, id, bad }: TagPickProps) => {
  const rows = (text: string | null): Row[] => {
    const l = options.filter((o) => !value.includes(o.id) && low(o.name + (o.note || '')).includes(low(text)));
    if (!l.length) return [{ key: 'no', line: text ? `未找到“${text.trim()}”` : '均已添加' }];
    return [...l.slice(0, MORE).flatMap((o, i) => [
      o.group && o.group !== l[i - 1]?.group && { key: 'g' + o.group, head: o.group },
      {
        key: o.id,
        pick: () => onChange([...value, o.id]),
        kids: <><b><Found text={o.name} q={text || ''} /></b><span class="cap">{o.note}</span></>
      },
    ]), l.length > MORE && { key: 'more', line: sp(`另有 ${l.length - MORE} 个，请继续输入以缩小范围`) }];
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
  /** groups 只给了关联的组时传：要别的组点它 */
  more?: () => void;
}
export const GroupPick = ({ groups, picks = [], value = [], onChange, id, bad, label = '负责组', more }: GroupPickProps) => {
  const by = new Map(groups.map((x) => [x.id, x])), of = (ids: Id[]) => ids.flatMap((i) => by.get(i) ?? []);
  const mine = of(picks), rest = groups.filter((x) => !mine.includes(x)), none = of(value).filter((x) => 'lead' in x && !x.lead);
  const opt = (x: { id: Id; name: string }) => <option key={x.id} value={x.id}>{x.name}</option>;
  const warn = <>
    {none.length > 0 && <span class="cap t-warn">{`${none.map((x) => x.name).join('、')}暂无组长，派发后无人接单`}</span>}
    {!!more && !groups.length && <span class="cap">尚未关联负责组，可先待分工</span>}
    {!!more && <button type="button" class="go" onClick={more}>{groups.length ? '请求关联其他组' : '请求关联负责组'}</button>}
  </>;
  // 一个能选的都没有，不摆空的下拉
  if (more && !groups.length) return <div class="gpk" id={id}>{warn}</div>;
  if (mine.length < 2) return (<div class="gpk">
        <select
          id={id} class="in sm" value={value[0] || ''} aria-label={label} aria-invalid={bad ? 'true' : undefined}
          onChange={(e) => onChange(e.currentTarget.value ? [e.currentTarget.value] : [])}
        >
          {!value[0] && <option value="">选择组</option>}
          {mine.length > 0 && <optgroup label="该部件关联的组">{mine.map(opt)}</optgroup>}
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
