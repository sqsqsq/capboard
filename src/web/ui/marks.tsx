// 带着业务数据的小件：班次标签、部件加版本、现在怎样、给谁用、归谁管、看哪几列。
import { useState } from 'preact/hooks';
import { verName } from '../../plan/base.ts';
import { say, sp } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import type { Id, Task, Train } from '../../plan/types.ts';
import { cn, cx, href, icon, markOf, refresh, tip, toHref, type Kids } from './kit.tsx';
import { Btn, Do, Pop, Search, Seg, Status, type BtnProps } from './parts.tsx';
import { act, store } from './store.ts';

/** 比字的时候不管大小写和空格 */
export const low = (t: unknown): string => String(t || '').toLowerCase().replace(/\s+/g, '');
export const Sw = ({ c }: { c?: number }) => <i class="sw" data-t={c || 0} />;

export interface ShiftTagProps {
  id?: Id | null;
  trainId?: Id | null;
  name?: string | null;
  color?: number;
  note?: Kids;
  /** 点了去那一页 */ to?: boolean
}
export const ShiftTag = ({ id, trainId, name, color, note, to }: ShiftTagProps) => {
  const { shifts, trains } = store.state, k = id ? shifts[id] : undefined, t = trains[k ? k.trainId : trainId ?? ''];
  const kids = (<>
      <Sw c={color ?? t?.color} />
      {name || (k ? say.shift(k.id, 'short') : t ? t.short || t.name : '班次待定')}
      {note && <span class="mut">{note}</span>}
    </>);
  return to && t ? <a class="tg" href={k ? toHref('shift', k.id) : toHref('train', t.id)}>{kids}</a> : <span class="tg">{kids}</span>;
};
export interface PartProps {
  /** 部件；给了 versionId 就不用给 */
  id?: Id | null;
  versionId?: Id | null;
  /** 看板里没有这个部件或版本时，直接写 */
  no?: string | null;
  name?: string;
  note?: Kids;
  /** 上下摆 */
  col?: boolean;
}
/** 部件名和版本号永远一起出现。放不下截部件名，不截版本号：区别常在最后一段 */
export const Part = ({ id, versionId, no, name, note, col }: PartProps) => {
  const { versions, components } = store.state, v = versionId ? versions[versionId] : undefined, c = components[id || v?.componentId || ''];
  const title = c ? c.name : name, ver = v ? v.no : no;
  return (<span class={cx('pv', col && 'col', !ver && 'none')}>
      {!(ver && title && verName(title, ver) === ver) && <b class="cut" data-tip={title} data-cut>{title}</b>}
      <span class="code">{ver || '版本待定'}</span>
      {note && <span class="cap">{note}</span>}
    </span>);
};
/** 一条任务用哪个部件的哪个版本：任务上写了就用它，没写看它给的那几班选的是哪个；几班选的不一样就只写部件名 */
export const TaskPart = ({ id, col }: { id: Id; col?: boolean }) => {
  const s = store.state, t: Task | undefined = s.tasks[id];
  if (!t?.componentId) return null;
  if (t.versionId) return <Part versionId={t.versionId} col={col} />;
  const used = t.serves.flatMap((i) => {
    const x = s.targets[i], k = x && s.shifts[(x.released ? x.released.shiftId : x.plan) ?? ''];
    const m = k?.maps?.find((m) => (m.componentId || s.versions[m.versionId ?? '']?.componentId) === t.componentId);
    return m?.versionId ? [m.versionId] : [];
  });
  return new Set(used).size > 1
    ? <span class="pv"><b class="cut">{s.components[t.componentId]?.name}</b></span>
    : <Part id={t.componentId} versionId={used[0]} col={col} />;
};

/** 任务现在怎样：字由底座给 */
export interface NowText { text: string; sub?: Kids; tone?: string | null; mark?: string }
/** 没有交付目标、只有截止日的，写日子是哪来的 */
export const alone = (basis?: string | null) => (basis === '写的' ? 'SE 指定' : '不随火车发布');
export interface NeedCard {
  targetId?: Id | null;
  shift?: string | null;
  trainId?: Id | null;
  color?: number;
  /** 最晚哪天要好 */
  by?: string | null;
  dayText?: string | null;
  /** 这个日子怎么来的 */
  basis?: string | null;
  why?: string | null;
  /** 回复过的：能不能按期 */
  ok?: boolean | null;
  unsure?: boolean | string;
  late?: number;
}
/** q 给的任务卡里这里用到的 */
export interface TaskCard {
  now?: NowText | null;
  hand?: { code: string; word: string; tone?: string | null } | null;
  stateText?: string;
  tone?: string | null;
  needs?: NeedCard[];
}
/** 这里只配记号 */
export const Now = ({ t, text = '', sub, tone }: { t?: TaskCard | null; text?: string; sub?: Kids; tone?: string | null }) => {
  const hand = t?.hand, code = hand?.code;
  const n: NowText = !t
    ? { text, sub, tone }
    : t.now || (code ? { text: hand!.word, tone: code === '退回' ? 'back' : hand!.tone } : { text: t.stateText ?? '', tone: t.tone });
  // 定了人以后照旧按字配记号
  const asSaid = (!t || code) && !/(中|已完成)$/.test(n.text);
  const mark = n.mark || (asSaid ? (n.tone === 'idle' ? 'open' : n.tone || 'open') : markOf(n.text, n.tone));
  return <div class="nw-s"><Status text={n.text} t={mark} wrap />{n.sub && <span class={cx('cap', n.tone === 'bad' && 't-bad')}>{n.sub}</span>}</div>;
};
const BASIS: Record<string, string> = { 期望: '尚未排期，按产品期望的班次计算', 版本: '尚未排期，按部件版本对应的班次计算' };
export interface NeedsProps { t?: TaskCard | null; needs?: NeedCard[]; /** 组长回复过了 */ done?: boolean; max?: number }
/** 交付目标、最晚就绪日：一个目标一行。回复过的写能不能按期，没回复的写截止日 */
export const Needs = ({ t, needs = t?.needs ?? [], done = !!t && !/^(等分工|等接单|退回)$/.test(t.hand?.code ?? ''), max }: NeedsProps) => {
  const [all, setAll] = useState(false), { trains, targets } = store.state, some = all || !max ? needs : needs.slice(0, max);
  const color = (n: NeedCard) => n.color ?? trains[targets[n.targetId ?? '']?.trainId]?.color ?? 0;
  if (!needs.length) return <span class="cap">交付目标待定</span>;
  const when = (n: NeedCard) => {
    if (!n.by) return <span class="mut">{n.dayText || '截止日待定'}</span>;
    if (!done || n.ok == null)
      return <span {...tip([BASIS[n.basis ?? ''], n.why].filter(Boolean).join('。'))}>{n.dayText || `截止日 ${cn(n.by)}`}</span>;
    return (<>
        <span>{`截止 ${cn(n.by)}`}</span>
        {n.ok ? <span class={n.unsure ? undefined : 't-ok'}>{n.unsure ? '暂可按期就绪' : '可按期就绪'}</span> : <b class="t-bad">{`晚 ${n.late} 天`}</b>}
      </>);
  };
  return (<div class="wants">
      {some.map((n) => (
        <div class="want" key={n.targetId || n.shift}>
          {n.shift || !n.by
            ? <ShiftTag name={n.shift} trainId={n.trainId} color={color(n)} />
            : <span class="cap">{alone(n.basis)}</span>}
          {when(n)}
        </div>
      ))}
      {some.length < needs.length && <button type="button" class="go" onClick={() => setAll(true)}>{`另有 ${needs.length - some.length} 项`}{icon('down', 12)}</button>}
    </div>);
};

/** 一条待回复的：可按期就“按期接单”，一下就接；赶不上、没估人天的，去团队页那一条里填 */
export const Reply = ({ taskIds, groupId, ...rest }: Omit<BtnProps, 'type'> & { taskIds: Id[]; groupId?: Id | null }) => {
  const can = act.can('work.reply', { taskIds });
  if (!can.ok) return <Btn {...rest} why={can.reason}>按期接单</Btn>;
  const url = href('team', { group: groupId || store.state.tasks[taskIds[0]]?.groupId, reply: taskIds.join(',') });
  if (taskIds.length > 1) return <Btn {...rest} href={url}>{`批量接单（${taskIds.length} 项）`}</Btn>;
  const vals = act.form('work.reply', { taskIds }).vals, pv = act.preview('work.reply', { ...vals, onlyReply: true });
  const row = pv.rows?.[0];
  if (!row || row.ok === false || !((vals.items?.[0].pd ?? 0) > 0) || pv.errors.length) return <Btn {...rest} href={url}>前往接单</Btn>;
  return (<span class="acts">
      <Do sm={false} {...rest} type="work.reply" payload={{ taskIds }} vals={{ onlyReply: true }}>
        {row.needs.some((n) => n.by) && !('unsure' in row && row.unsure) ? '按期接单' : '接单'}
      </Do>
      <a class="lnk" href={url}>调整或退回</a>
    </span>);
};

/* ───── 归谁管 ───── */

const own = (t?: Train) => (t?.managers ?? []).filter((i) => store.state.people[i]?.active);
export const ByWhom = ({ id }: { id: Id }) => {
  const { trains, people } = store.state, me = store.me(), all = own(trains[id]), mine = all.includes(me.id);
  const rest = all.filter((i) => i !== me.id).map((i) => people[i].name).join('、');
  const text = mine ? (rest ? `我与${rest}共同管理` : '我管理') : all.length ? `${rest}管理${me.level >= 5 ? '' : ' · 仅查看'}` : '暂无管理人，请管理员指定';
  return <span class="cap">{sp(text)}</span>;
};

/* ───── 看哪几列：只管显示。每个人、每一页各记各的，换身份不串 ───── */

export const wholeNote = '筛选火车不影响此处，成员负载始终按全部投入计算';
interface Seen { mode: 'all' | 'mine'; add: Id[]; off: Id[] }
const seen: Record<string, Seen> = {};
const without = (l: Id[], i: Id) => l.filter((k) => k !== i), minus = (l: Id[], some: Id[]) => l.filter((k) => !some.includes(k));
export const useTrains = (page: string) => {
  const { trains } = store.state, me = store.me().id, key = `${me}|${page}`;
  const on = Object.values(trains).filter((t) => t.status !== '归档'), ids = on.map((t) => t.id);
  const my: { all: boolean; ids: Id[] } | null = q.myTrains();
  const base = (my ? (my.all ? [] : my.ids) : on.filter((t) => own(t).includes(me)).map((t) => t.id)).filter((i) => ids.includes(i));
  const every = !base.length || base.length === ids.length, st: Seen = seen[key] || { mode: every ? 'all' : 'mine', add: [], off: [] };
  const only = st.mode === 'mine' && !every, root = only ? base : ids;
  const off = st.off.filter((i) => root.includes(i)), add = st.add.filter((i) => ids.includes(i) && !root.includes(i));
  const show = ids.filter((i) => (root.includes(i) && !off.includes(i)) || add.includes(i));
  const put = (x: Partial<Seen>) => {
    seen[key] = { ...st, ...x };
    refresh();
  };
  // 同一个范围只有一种写法：和默认一样的是空，全部是 all，其余按火车的次序列出。不在了的去掉
  const norm = (v: string) => {
    const l = v === 'all' ? ids : ids.filter((i) => v.split(',').includes(i)), home = every ? ids : base;
    return !l.length || (l.length === home.length && l.every((i) => home.includes(i))) ? '' : l.length === ids.length ? 'all' : l.join(',');
  };
  const name = (i: Id) => trains[i].short || trains[i].name, mine = base.length > 0 && base.every((i) => own(trains[i]).includes(me));
  const names = (l: Id[]) => (l.length > 3 ? `${l.slice(0, 3).map(name).join('、')}等 ${l.length} 列火车` : l.map(name).join('、'));
  const text = off.length ? `已筛选 ${show.length} / ${ids.length} 列火车：${show.slice(0, 3).map(name).join('、')}${show.length > 3 ? ' 等' : ''}`
    : !only ? `全部 ${ids.length} 列火车`
    : `${mine ? '我管理的' : '与我相关的'} ${base.length} 列火车${add.length ? `，另加 ${names(add)}` : ''}`;
  return {
    ids: show,
    all: show.length === ids.length,
    /** 我管的；一列都不管的，和我有关的 */
    base,
    total: ids.length,
    mode: only ? 'mine' as const : 'all' as const,
    mine, add, off,
    kept: root.filter((i) => !off.includes(i)),
    name,
    has: (i: Id) => show.includes(i),
    text: sp(text) as string,
    set: (x: Partial<Seen>) => put({ add: [], off: [], ...x }),
    /** 默认看哪几列，写成字 */
    home: (every ? `全部 ${ids.length} 列火车` : `${mine ? '我管理的' : '与我相关的'} ${base.length} 列火车`) as string,
    known: (i: Id) => ids.includes(i),
    norm,
    /** 存成常用筛选用：和默认一样的是空 */
    code: norm(show.join(',')),
    load: (v: string) => {
      const c = norm(v), l = c === 'all' ? ids : c.split(',').filter(Boolean), some = l.length > 0 && !every;
      if (c === norm(show.join(','))) return;
      // 默认的几列都在的，另外几列是“加上的”；都在默认里的，少的几列是“隐藏的”
      put(!l.length ? { mode: every ? 'all' : 'mine', add: [], off: [] }
        : some && c !== 'all' && base.every((i) => l.includes(i)) ? { mode: 'mine', add: minus(l, base), off: [] }
        : some && l.every((i) => base.includes(i)) ? { mode: 'mine', add: [], off: minus(base, l) }
        : { mode: 'all', add: [], off: minus(ids, l) });
    },
    /** 只看这一列 */
    only: (i: Id) => put(root.includes(i) ? { add: [], off: without(root, i) } : { mode: 'all', add: [], off: without(ids, i) }),
    flip: (i: Id) => put(
      root.includes(i) ? { off: off.includes(i) ? without(off, i) : [...off, i] } : { add: add.includes(i) ? without(add, i) : [...add, i] }
    ),
  };
};
const Drop = ({ children, label, onClick }: { children: Kids; label: string; onClick: () => void }) => (
  <span class="tg cut-x">{children}<button type="button" class="tg-x" aria-label={label} data-tip={label} onClick={onClick}>{icon('x', 10)}</button></span>
);
export const Scope = ({ s, all = '全部火车' }: { s: ReturnType<typeof useTrains>; all?: string }) => {
  const [text, setText] = useState(''), { trains } = store.state;
  const rows = Object.values(trains).filter((t) => t.status !== '归档' && low(t.name).includes(low(text)));
  const mine = rows.filter((t) => s.base.includes(t.id)), rest = rows.filter((t) => !s.base.includes(t.id));
  const two = s.base.length > 0 && s.base.length < s.total, my = s.mine ? '我管理的' : '与我相关';
  const row = (t: Train) => (<label key={t.id} class="scp-r">
      <input type="checkbox" class="ck" checked={s.has(t.id)} disabled={s.has(t.id) && s.ids.length === 1} onChange={() => s.flip(t.id)} />
      <Sw c={t.color} /><span class="cut">{t.name}</span><ByWhom id={t.id} />
    </label>);
  if (!s.total) return null;
  return (<span class="scp">
      {two
        ? (
          <Seg
            label="筛选火车"
            value={s.off.length ? undefined : s.mode}
            onChange={(mode) => s.set({ mode })}
            options={[{ v: 'mine', label: my, n: s.base.length }, { v: 'all', label: all, n: s.total }]}
          />
        )
        : <span class="mut nw">{`全部 ${s.total} 列火车`}</span>}
      {s.off.length > 0 && (
        <Drop label="显示已隐藏的火车" onClick={() => s.set({ mode: s.mode, add: s.add })}>
          {s.kept.length <= 3
            ? <><span class="mut">已筛选</span>{s.kept.map((i) => <><Sw c={trains[i].color} />{s.name(i)}</>)}</>
            : `已隐藏 ${s.off.length} 列火车`}
        </Drop>
      )}
      {s.add.map((i) => (
        <Drop key={i} label={sp(`移除 ${s.name(i)}`)} onClick={() => s.flip(i)}>
          <Sw c={trains[i].color} />{s.name(i)}{!own(trains[i]).includes(store.me().id) && <span class="mut">仅查看</span>}
        </Drop>
      ))}
      <Pop
        left
        width="400px"
        button={(p) => <button type="button" class="scp-b" {...p}>{icon('eye', 15)}{s.mode === 'mine' && two ? '查看其他火车' : '筛选火车'}</button>}
      >
        {() => (
          <>
            {s.total > 6 && <div class="scp-q"><Search value={text} onChange={setText} placeholder="搜索火车" /></div>}
            {mine.length > 0 && two && <div class="pop-h">{my}</div>}
            {two && mine.map(row)}
            {rest.length > 0 && two && <div class="pop-h">其他火车（仅查看）</div>}
            {(two ? rest : rows).map(row)}
            {!rows.length && <p class="find-0">{`未找到名称包含“${text}”的火车`}</p>}
          </>
        )}
      </Pop>
    </span>);
};
export interface TrainTagsProps {
  /** id 是空：还没定班次 */
  trains: { id: Id | null; name: string; color?: number; n?: number | null }[];
  /** 火车 id，'' 是全部，'none' 是还没定班次 */
  value?: string;
  onChange: (v: string) => void;
}
/** 一张清单里只看一列 */
export const TrainTags = ({ trains, value = '', onChange }: TrainTagsProps) => {
  if (trains.length < 2) return null;
  const all: TrainTagsProps['trains'] = [{ id: '', name: '全部火车' }, ...trains.map((t) => ({ ...t, id: t.id || 'none' }))];
  return (<div class="tts" role="group" aria-label="筛选火车">
      <span class="mut">筛选火车</span>
      {all.map(({ id, name, color, n }) => (
        <button key={id} type="button" class="tg" aria-pressed={value === id} onClick={() => onChange(value === id ? '' : id!)}>
          {id !== '' && <Sw c={color} />}
          {store.state.trains[id!]?.short || name}
          {n != null && <em>{n}</em>}
        </button>
      ))}
    </div>);
};
