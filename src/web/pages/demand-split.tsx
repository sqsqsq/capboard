// 研发分工：一条需求涉及哪些部件、分给哪些组、各组如何回复。SE 就在这一页改，改完一次发出去；没保存以前什么都没变。
import { act, store } from '../ui/store.ts';
import { say } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import './demand.tsx';
import type { ComponentType, TargetedInputEvent, TargetedMouseEvent } from 'preact';
import type { Payload, PreviewFor } from '../../plan/ops.ts';
import type { Id, Phase, Task } from '../../plan/types.ts';
import type { Kids } from '../ui/kit.tsx';
import type { PopButton } from '../ui/parts.tsx';
import type { BillProps, HeadMore } from './demand-one.tsx';
import { form, type OptsOf } from './forms.ts';
import type { Act, ContentCard, DemandView, TargetRow, TaskRow } from './types.ts';

const C = U.C, { h, icon, cx } = U;
const { useEffect, useLayoutEffect, useRef, useState } = U.hooks as typeof import('preact/hooks');
const S = () => store.state,
  sp = (t: string) => say.sp(t),
  uniq = <T,>(a: readonly T[]) => [...new Set(a)],
  flip = (l: Id[], x: Id) => (l.includes(x) ? l.filter((y) => y !== x) : [...l, x]);
const KIND: Partial<Record<Phase, string>> = { 设计: 'SE', 开发: '开发', 测试: '测试', 配合测试: '开发' }, PH: Phase[] = ['设计', '开发', '测试', '配合测试', '返修'];
/** 这一类只有一个组，就不用再选 */
const onlyGroup = (groups: Opts['groups'], phase: Phase): Id | null => {
  const l = groups.filter((x) => x.kind === KIND[phase]);
  return l.length === 1 ? l[0].id : null;
};
// 别处点“分工”，进这一页，不开抽屉
form('work.split', { go: (p) => ['demand', { id: p.demandId, tab: 'work', ...(p.taskId ? { task: p.taskId } : {}) }] });

// ───── 没保存的改动 ─────
// 只记改了哪几格，底子每次照现在的数据重新带。换身份、换一天看就作废
const stamp = () => `${store.me().id}|${store.today()}`;
type Opts = OptsOf<'work.split'>;
/** 核心认的一行 */
type Sent = NonNullable<Payload<'work.split'>['rows']>[number];
/** 一行分工。已有的任务有 id；部件带出来的、手工加的没有 */
type Line = Omit<Sent, 'phase'> & {
  contentId: Id | null;
  phase: Phase;
  name: string;
  targetIds: Id[];
  arNos?: string[];
  srNo?: string | null;
  refPd?: number | null;
  /** 同一块特意分给几个组的 */
  cut?: boolean;
  /** 上次没一起发、自己留下来的 */
  stay?: boolean;
  /** 从草稿里拿掉的 */
  gone?: boolean;
  /** 说了不是同一件事，另建一条 */
  other?: boolean;
};
type Keyed = Line & { key: string };
/** 一行里改过的几格 */
type Patch = Partial<Line>;
interface Draft {
  /** 行的 key → 改了哪几格 */
  edit: Record<string, Patch>;
  add: Keyed[];
  /** 交付内容 → 点过的部件 */
  comps: Record<Id, Id[]>;
  reason: string;
  /** 谁、哪天改的，对不上就作废 */
  at?: string;
  saved?: boolean;
}
/** 核心说的、写在这一行旁边的几样。只看的行只有 needs、picks、verNote */
type Facts = Partial<Omit<Opts['rows'][string], 'needs' | 'picks'>> & { needs: TaskRow['needs']; picks: Id[] };
/** 画出来的一行：草稿，加上算出来的 */
type Shown = Keyed & {
  o: Facts;
  /** 已经发给组里了 */
  sent: boolean;
  /** 还没选组，先存着 */
  hold?: boolean;
  save?: boolean;
  changed?: boolean;
  /** 几个组分同一块 */
  split?: boolean;
  /** 像是已有的那条，等人认 */
  ask?: boolean;
  /** 这次会发 */
  on?: boolean;
  /** 下面几样来自需求的任务清单。view：这里不能改，只看 */
  view?: boolean;
  done?: boolean;
  was?: string;
  card?: TaskRow;
  coord?: string;
};
/** 一张表：一项交付内容，和它能选的部件 */
interface Block {
  id: Id | null;
  name: string;
  targets: { id: Id; trainId: Id; name: string; shift?: string }[];
  comps: Opts['contents'][number]['comps'];
}
/** 展开着的行：key → 看信息、编辑、换组 */
type Opens = Record<string, string>;
/** useSplit 交出来的：草稿、照它算出来的行，和改它的几个办法 */
interface Board {
  can: { ok: boolean; reason: string };
  form: Filled;
  opts: Pick<Opts, 'contents' | 'groups'> & { anyGroup?: boolean };
  rows: Shown[];
  /** 这次要保存的 */
  out: Shown[];
  /** 会收到的组 */
  to: Id[];
  pv: Partial<PreviewFor<'work.split'>> & Pick<PreviewFor<'work.split'>, 'errors' | 'warnings'>;
  /** 说不到哪一格的错 */
  loose: string[];
  tried: boolean;
  setTried(on: boolean): void;
  draft: Draft;
  dirty: boolean;
  errOf(r: Keyed): Record<string, string>;
  edit(r: Keyed, part: Patch): void;
  bring(contentId: Id, ids: Id[]): void;
  each(list: Shown[], f: (r: Shown) => Patch): void;
  batch(list: Shown[], part: Patch): void;
  add(list: Line[], from?: Keyed): Keyed[];
  groups(r: Shown, ids: Id[]): void;
  why(reason: string): void;
  reset(): void;
  sending: boolean;
  /** 存好了是 true */
  save(): Promise<true | void>;
}
/** 没给 rows 打开时，核心带出来的每一行都有内容、类型、名称、目标 */
type Filled = { vals: { rows: Line[] }; opts: Opts };
const NONE: Draft = { edit: {}, add: [], comps: {}, reason: '' };
const FIELDS: (keyof Line)[] = [
  'id', 'contentId', 'phase', 'componentId', 'versionId', 'no', 'groupId', 'name', 'scope', 'targetIds', 'needBy', 'pd', 'again', 'drop',
  'same', 'after', 'arNos', 'srNo', 'refPd', 'picks', 'free'
];
// 返修的行只看，不会走到这里
const clean = (r: Line) => Object.fromEntries(FIELDS.filter((k) => r[k] !== undefined).map((k) => [k, r[k]])) as Line & Sent;

// 滚到那里，把光标放进去
const goTo = (box: Element | null, el: HTMLElement | null) => {
  if (!box) return;
  const y = box.getBoundingClientRect();
  if (y.top < 90 || y.bottom > innerHeight - 60) box.scrollIntoView({ block: 'center' });
  if (el) el.focus({ preventScroll: true });
};
const toBad = () => {
  const row = document.querySelector('.demand-w[data-bad]'), box = row || document.querySelector('.demand-bar1');
  goTo(
    box,
    box && (
      box.querySelector<HTMLElement>('[aria-invalid=true]')
      || box.querySelector<HTMLElement>('.fd-e + input, .demand-ed input')
      || box.querySelector<HTMLElement>('.name, input')
    )
  );
};
// 刚加的那一行：先选组，组已经定了的接着看范围
const toNew = (had: string[]) => {
  const row = [...document.querySelectorAll<HTMLElement>('.demand-w[data-key]')].find((x) => !had.includes(x.dataset.key!));
  goTo(
    row || null,
    row ? row.querySelector<HTMLElement>('.grp button, .grp select') || row.querySelector<HTMLElement>('input, button') : null
  );
};
// 标题里说的那一处：点了、回车都直接到那一行要动手的地方
type Need = 'group' | 'like' | 'scope' | 'back' | 'keep';
const toNeed = (k: Need) => {
  const row = document.querySelector(`.demand-w[data-need~=${k}]`);
  goTo(
    row,
    row && row.querySelector<HTMLElement>(
      { group: '.grp button, .grp select', like: '.demand-like button', scope: '.demand-scope', back: '.demand-back .btn', keep: '.ck' }[k]
    )
  );
};
const Jump = ({ to, children }: { to: Need; children?: Kids }) => h(
  'button',
  { type: 'button', class: 't-warn demand-jump', onClick: () => toNeed(to) },
  children
);

function useSplit(d: DemandView): Board {
  const id = d.head.id,
    [kept, keep] = U.useKeep<Draft | null>('split', null),
    [tried, setTried] = useState(false),
    [sending, setSending] = useState(false),
    at = stamp(),
    draft = kept && kept.at === at ? kept : NONE;
  // 点了添加，等新的一行画出来，光标跟过去；别人加的行不抢光标
  const grew = useRef<string[] | null>(null);
  useLayoutEffect(() => {
    if (!grew.current) return;
    toNew(grew.current);
    grew.current = null;
  });
  const can = act.can('work.split', { demandId: id }), put = (part: Partial<Draft>) => keep({ ...draft, ...part, at, saved: false });
  if (!can.ok)
    return {
      can,
      rows: [],
      out: [],
      pv: { errors: [], warnings: [], groups: [] },
      opts: { contents: [], groups: [] },
      draft: NONE,
      to: [],
      errOf: () => ({}),
      dirty: false
    } as Partial<Board> as Board; // 不能分工的只看，改草稿的按钮都不出来，缺的那几个办法用不到
  const form = act.form('work.split', { demandId: id }) as Filled, seen: Record<string, number> = {}, brought: Line[] = [];
  // stay：上次没一起发、自己留下来的行。这期间别人已经给同一处分过了，就不再留；同一块特意分给几个组的（cut）照留
  const stay = draft.add.filter((r) =>
    r.stay
    && !(
      r.componentId
      && !r.cut
      && form.vals.rows.some((x) =>
        x.id
        && x.groupId
        && x.contentId === r.contentId
        && x.phase === r.phase
        && x.componentId === r.componentId
        && x.targetIds.some((t) => (r.targetIds || []).includes(t))
      )
    )
  ),
    have = [...form.vals.rows, ...stay.map((r) => ({ ...r, ...draft.edit[r.key] })).filter((r) => !r.gone)];
  // 点过的部件只记部件，行每次重带，只给带它的那几列。只给一列用的先带，几列共用的后带，点的先后不影响结果
  // 这个部件已经有任务了，带不出新的就不带，不补一行空的；要加走“添加任务”
  form.opts.contents.forEach((k) => {
    const wide = (c: Id) => (k.comps.find((x) => x.componentId === c)?.trainIds || []).length;
    (draft.comps[k.id] || []).slice().sort((a, b) => wide(a) - wide(b)).forEach((componentId) => {
      const own = k.comps.find((x) => x.componentId === componentId)?.trainIds || [],
        at = k.targets.filter((x) => own.includes(x.trainId)),
        all = (at.length ? at : k.targets).map((x) => x.id),
        l = q.splitAdd({ demandId: id, contentId: k.id, componentId, targetIds: all, rows: [...have, ...brought].map(clean) });
      brought.push(
        ...(
          l.length || [...have, ...brought].some((r) => r.contentId === k.id && r.componentId === componentId)
            ? l
            : [
              {
                contentId: k.id,
                phase: '开发' as const,
                componentId,
                versionId: null,
                no: '',
                groupId: null,
                name: `${k.name} ${S().components[componentId].name}`,
                scope: '',
                targetIds: all,
                needBy: null,
                pd: null
              }
            ]
        )
      );
    });
  });
  const base = [...form.vals.rows, ...brought].map((r) => {
    let key = r.id || ['n', r.contentId, r.phase, r.componentId, (r.arNos || []).join(), (r.targetIds || []).join()].join('|');
    if (seen[key]) key += `#${seen[key]++}`;
    else seen[key] = 1;
    return { ...r, key, groupId: r.groupId || (r.id || (r.componentId && !form.opts.anyGroup) ? null : onlyGroup(form.opts.groups, r.phase)) };
  });
  const adds = draft.add.filter((r) => !r.stay || stay.includes(r)),
    all = [...base.filter((r) => !stay.some((x) => x.key === r.key)), ...adds]
      .map((r) => ({ ...r, ...draft.edit[r.key] }))
      .filter((r) => !r.gone);
  const o: Record<string, Partial<Opts['rows'][string]>> = act.form('work.split', { demandId: id, rows: all.map(clean) }).opts.rows || {};
  const twin = (r: Line) =>
    `${r.contentId}|${r.phase}|${r.componentId}|${r.phase === '测试' ? (r.targetIds || []).slice().sort().join() : ''}`,
    count: Record<string, Set<string>> = {};
  all.forEach((r) => {
    if (r.componentId && !r.drop && !r.same && ['开发', '测试'].includes(r.phase))
      (count[twin(r)] = count[twin(r)] || new Set()).add(r.groupId || r.key);
  });
  const rows = all.map((r0, i): Shown => {
    const r = { ...r0, off: r0.off === undefined ? !!(o[i] || {}).keep : r0.off }; // 这一列的测试已经有组长接了一条：新带的默认不勾，要留由 SE 自己勾
    const t = r.id && S().tasks[r.id],
      sent = !!(t && t.groupId),
      has = !!draft.edit[r.key] && Object.keys(draft.edit[r.key]).some((k) => !['off'].includes(k));
    // 几个组分同一块：各写各的范围。平台来的几条 AR 本来就是几块，不算
    const split = (count[twin(r)] || new Set()).size > 1 && (r.cut || !((o[i] || {}).arNos || []).length);
    const like = !!(o[i] || {}).like && !r.same && !r.other,
      hold = !sent && !r.off && !r.drop && !r.same && !r.groupId && !like,
      was = (hold && r.id && form.vals.rows.find((x) => x.id === r.id)) as Line | undefined; // 下面只在 hold、有 id 时用
    return {
      ...r,
      hold,
      save: hold && (
        !r.id || Object.entries(draft.edit[r.key] || {}).some(([k, v]) =>
          ['name', 'pd', 'scope', 'targetIds', 'versionId', 'no', 'needBy', 'drop', 'free'].includes(k)
          && JSON.stringify(v || '') !== JSON.stringify(was![k as keyof Line] || '')
        )
      ),
      refPd: r.refPd || (t && t.refPd) || null,
      o: { needs: [], picks: [], ...(o[i] || {}) },
      sent,
      changed: sent && has,
      split,
      ask: !sent && !r.off && !r.drop && !r.same && !r.other && !!(o[i] || {}).like,
      on: !sent && !r.off && !r.drop && !!(r.same || (r.groupId && (r.other || !(o[i] || {}).like)))
    };
  });
  const out = rows.filter((r) => (r.sent ? r.changed : r.on || r.save || (r.drop && r.id))),
    pv: Board['pv'] = {
      errors: [],
      warnings: [],
      groups: [],
      ...(out.length ? act.preview('work.split', { demandId: id, rows: out.map(clean), reason: draft.reason }) : {})
    };
  const to = uniq(
    out.filter((r) => {
      const t = r.id && S().tasks[r.id];
      return r.groupId
        && !r.same
        && !r.drop
        && (!r.sent || !t || r.groupId !== t.groupId || ((r.scope || '').trim() !== (t.scope || '') && r.again !== false));
    }).map((r) => r.groupId!)
  );
  const errOf: Record<string, Record<string, string>> = {}, loose: string[] = [];
  pv.errors.forEach((e) => {
    const m = /^rows\.(\d+)\.(\w+)/.exec(e.field || '');
    if (m && out[+m[1]]) (errOf[out[+m[1]].key] = errOf[out[+m[1]].key] || {})[m[2]] = e.text;
    else loose.push(e.text);
  });
  return {
    can, form,
    opts: form.opts,
    rows, out, to, pv, loose, tried, setTried, draft,
    dirty: !!(kept && kept.at === at && !kept.saved),
    errOf: (r) => errOf[r.key] || {},
    edit: (r, part) => put({ edit: { ...draft.edit, [r.key]: { ...draft.edit[r.key], ...part } } }),
    bring: (contentId, ids) => {
      grew.current = rows.map((r) => r.key);
      put({
        comps: { ...draft.comps, [contentId]: uniq([...(draft.comps[contentId] || []), ...ids]) },
        edit: Object.fromEntries(Object.entries(draft.edit).filter(([k, v]) => !(v.gone && ids.some((x) => k.includes(`|${x}|`)))))
      });
    },
    each: (list, f) => put({ edit: { ...draft.edit, ...Object.fromEntries(list.map((r) => [r.key, { ...draft.edit[r.key], ...f(r) }])) } }),
    batch: (list, part) => put({
      edit: { ...draft.edit, ...Object.fromEntries(list.map((r) => [r.key, { ...draft.edit[r.key], ...part }])) }
    }),
    add: (list, from) => {
      grew.current = rows.map((r) => r.key);
      const add = list.map((r) => ({ ...r, key: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` }));
      put({
        add: [...draft.add, ...add],
        ...(from ? { edit: { ...draft.edit, [from.key]: { ...draft.edit[from.key], cut: true } } } : {})
      });
      return add;
    },
    // 选了几个组：第一个留在这一行，其余各多一行
    groups: (r, ids) => {
      const [first = null, ...rest] = ids,
        edit = { ...draft.edit, [r.key]: { ...draft.edit[r.key], groupId: first, off: false, ...(rest.length ? { cut: true } : {}) } };
      put({
        edit,
        add: [
          ...draft.add,
          ...rest.map((groupId, i) => ({
            ...clean(r),
            id: undefined,
            arNos: undefined,
            refPd: undefined,
            cut: true,
            groupId,
            scope: '',
            key: `a${Date.now().toString(36)}${i}`
          }))
        ]
      });
    },
    why: (reason) => put({ reason }),
    // 上次没发的行还在，只撤这次改的
    reset: () => {
      keep(stay.length ? { ...NONE, add: stay, at, saved: true } : null);
      setTried(false);
    },
    sending,
    save: async () => {
      if (sending) return;
      // 发不出去，一定要看得见是哪一行、为什么：那一格标红，原因写在“当前状态”，滚过去、光标放进去
      const stop = () => {
        setTried(true);
        setTimeout(toBad, 60);
      };
      if (loose.length || pv.errors.length) return stop();
      setSending(true);
      const r = await act.commit('work.split', { demandId: id, rows: out.map(clean), reason: draft.reason });
      setSending(false);
      if (!r.ok) {
        // 哪一格不对，那一行会标红；撞上别人的改动、连不上，写在上面
        if (r.trouble.code !== 'check') U.receipt({ title: r.trouble.title, changes: [r.trouble.text], tone: 'warn' });
        return stop();
      }
      // 只发了一部分：没发的那几行连着改过的格子一起留下来，接着选。不靠再点一次部件重带：同一个部件发过一条，就带不出剩下的了
      // 有 id 的（平台带来的）本来就在，只留改过的格子
      const wait = rows.filter((x) => !x.sent && !out.includes(x)),
        rest = wait.filter((x) => !x.id).map((x) => ({ ...all.find((r) => r.key === x.key)!, stay: true })),
        keys = [...out, ...rest].map((x) => x.key);
      // 留下的只是没勾、没选好的行，不算没存的改动
      keep(
        wait.length
          ? { ...NONE, add: rest, edit: Object.fromEntries(Object.entries(draft.edit).filter(([k]) => !keys.includes(k))), at, saved: true }
          : null
      );
      setTried(false);
      U.receipt(r.receipt);
      return true;
    },
  };
}

// ───── 第一行 ─────
const paint = (line: string, live: boolean): Kids => line
  .split(/(?<=，)/)
  .map((t) => (
    /晚 \d|预计延期|赶不上|来不及/.test(t) ? h('span', { class: 't-bad' }, t.replace('，', ''))
      : /退回/.test(t) && live ? h(Jump, { to: 'back' }, t.replace('，', ''))
      : /退回|已过|过了/.test(t) ? h('span', { class: 't-warn' }, t.replace('，', ''))
      : t.replace('，', '')
  ))
  .flatMap((x, i) => (i ? ['，', x] : [x]));
const noGoal = (d: DemandView) => !d.head.noTrain && !d.contents.some((c) => c.targets.length);
// 哪几个部件还没选组：一两个写名字，再多写数目
const toPick = (rows: Shown[]) => {
  const l = rows.filter((r) => !r.groupId && !r.same), names = uniq(l.map((r) => S().components[r.componentId ?? '']?.name));
  return l.length && l.every((r) => r.id) ? say.unsplit(l.map((r) => S().tasks[r.id!]))
    : names.length < 3 && names.every(Boolean) ? `${names.join('、')} 待指定负责组`
    : `${l.length} 项任务待指定负责组`;
};
const sayOf = (d: DemandView, w: Board, line: string, unsplit: string): Kids => {
  const idle = w.rows.filter((r) => !r.sent && !r.drop && r.off && !r.same),
    fresh = w.rows.filter((r) => !r.sent && !r.drop && !idle.includes(r)),
    sent = w.rows.some((r) => r.sent) || d.tasks.some((t) => t.groupId),
    need = fresh.filter((r) => !r.groupId && !r.same).length,
    twins = fresh.filter((r) => r.ask).length,
    part = w.rows.filter((r) => (r.on || r.changed) && r.split && !(r.scope || '').trim()).length,
    n = w.to.length;
  const miss = (to: Need, text: string) => h('span', { class: 'demand-nw' }, h(Jump, { to }, sp(text)));
  const lack = twins > 0 ? miss('like', `${twins} 项疑似重复待确认`)
    : need > 0 ? miss('group', toPick(fresh))
    : part > 0 && miss('scope', `${part} 项待填写负责范围`);
  // 没勾的是“先不发”，不算没发，也不算没选组
  const said = (w.rows.every((r) => r.sent) ? line || '' : (line || '').replace(unsplit, '')).split('，').filter(Boolean).join('，'),
    held = idle.filter((r) => r.o.keep).length;
  if (!w.rows.length && !d.tasks.length) return noGoal(d) ? '交付火车待定' : w.can.ok ? '请选择涉及的部件' : '待 SE 分工';
  if (!fresh.length && held) return [said && [paint(said, w.can.ok), '；'], sp(`${held} 项测试任务`), h(Jump, { to: 'keep' }, '待确认是否保留')];
  if (!fresh.length) return idle.length && !sent ? sp(`已生成 ${idle.length} 项任务，尚未勾选`) : paint(said, w.can.ok);
  const joined = fresh.filter((r) => r.same).length;
  if (joined === fresh.length) return [said && [paint(said, w.can.ok), '；'], sp(`${joined} 项合并到已有任务`)];
  if (sent)
    return [
      said && [paint(said, w.can.ok), need === fresh.length && fresh.every((r) => r.id) ? '，' : '；'],
      need === fresh.length ? h(Jump, { to: 'group' }, sp(toPick(fresh))) : [sp(`${fresh.length - joined} 项任务待发送`), lack && ['，', lack]]
    ];
  if (need === fresh.length && fresh.every((r) => r.id)) return lack;
  return [sp(`已生成 ${fresh.length} 项任务，`), lack || sp(`待发送给 ${n} 个组`)];
};

// ───── 一格一格 ─────
// 行尾的 ···：先是这一行的分工，再是它现在能办的事
interface Item { label: string; on: () => void; why?: string; red?: boolean }
const Menu = ({ items, acts }: { items: (Item | false | '' | null | undefined)[]; acts: Act[] }) => h(
  C.Pop,
  {
    width: '220px',
    button: (p: PopButton) => h('button', { type: 'button', class: 'icon-btn sm dots', 'aria-label': '更多', 'data-tip': '更多', ...p },
      icon('more')
    )
  },
  (shut: () => void) => [
    items.flatMap((x) => (x ? [x] : [])).map((x) => h(
      'button',
      {
        type: 'button',
        key: x.label,
        class: cx('mi one', x.red && 'red'),
        'aria-disabled': x.why ? 'true' : null,
        ...U.tip(x.why),
        onClick: (e: TargetedMouseEvent<HTMLElement>) => {
          if (x.why) return U.tipShow(e.currentTarget);
          shut();
          x.on();
        }
      },
      x.label,
      x.why && icon('lock', 14)
    )),
    acts.length > 0 && items.length > 0 && h('div', { class: 'demand-mi-sep' }),
    acts.map((a) => h(
      'button',
      {
        type: 'button',
        key: a.type + a.label,
        class: 'mi one',
        onClick: () => {
          shut();
          U.open(a.type, a.payload);
        }
      },
      a.label
    )),
  ]
);
// DevOps 写的只作参考；没估的等组长估
interface PdProps { r: Shown; live: boolean; bad?: boolean; onChange: (pd: number | null) => void }
const Pd = ({ r, live, bad, onChange }: PdProps) => {
  const v = r.pd || null;
  if (!live)
    return v ? h('span', { class: 'num' }, `${v} 人天`)
      : r.refPd ? h('span', { class: 'num', ...U.tip('DevOps 参考值') }, `${r.refPd} 人天`)
      : r.done ? null
      : h('span', { class: 'tag dash' }, '待预估');
  return h('label', { class: cx('demand-pd', !v && !r.refPd && 'none'), ...U.tip(r.o.refText || '可暂不填写，由组长接单时预估') },
    h('input', {
      type: 'number',
      min: 0,
      step: 0.5,
      class: 'num',
      value: v ?? '',
      placeholder: r.refPd ? String(r.refPd) : '待预估',
      'aria-label': `${r.phase}：${r.name}，预估工作量（人天）`,
      'aria-invalid': bad ? 'true' : null,
      onInput: (e: TargetedInputEvent<HTMLInputElement>) => onChange(e.currentTarget.value === '' ? null : +e.currentTarget.value)
    }),
    (v || r.refPd) && '人天',
    !v && !r.refPd && r.o.refText && h('span', { class: 'cap' }, `DevOps 参考值 ${r.o.refText}`)
  );
};
// 需求名在页头、部件名在左边，任务名里不再写一遍；剩下什么写什么：“同步界面 IOSForA”写“同步界面”，“消息同步 IOSForA”只留“开发”
const nameOf = (r: Shown, d: DemandView, content: Block) => {
  const comp = S().components[r.componentId ?? ''],
    cut = [d.head.name, content.name, comp && comp.name].flatMap((x) => (x ? [x] : [])).sort((a, b) => b.length - a.length);
  // 几列各测各的，名字后面带着火车：“消息同步 CloudE（给 B）”，哪一班同一行就写着
  // 存的是当时的简称，火车改过名的也一样去掉
  const from = ` ${r.phase === '测试' && r.componentId && r.targetIds?.length === 1 ? r.name.replace(/（给 [^（）]+）$/, '') : r.name}`;
  return cut.reduce((t, x) => t.replace(` ${x} `, ' '), `${from} `).trim();
};

interface RowProps {
  w: Board;
  r: Shown;
  d: DemandView;
  content: Block;
  /** 'info' 看信息，'edit' 编辑，'swap' 换组，空串是收着 */
  open: string;
  setOpen: (v: string) => void;
  task?: string | null;
}
function Row({ w, r, d, content, open, setOpen, task }: RowProps) {
  const t = r.card,
    e = w.errOf(r),
    bad = w.tried || r.changed,
    live = w.can.ok && !r.view,
    fresh = live && !r.sent,
    back = t && t.hand && t.hand.code === '退回',
    info = open === 'info',
    edit = live && open === 'edit',
    swap = live && open === 'swap',
    // 有部件的开发、测试只能选关联过的组，一个都没关联就先待定；原来的负责组照旧能看到
    comp = !w.opts.anyGroup && ['开发', '测试'].includes(r.phase) ? S().components[r.componentId ?? ''] : null,
    groups = w.opts.groups.filter((x) => x.kind === KIND[r.phase] && (!comp || comp[r.phase === '测试' ? 'testGroups' : 'devGroups'].includes(x.id) || x.id === r.groupId));
  const many = r.o.picks.length > 1,
    noGroup = fresh && !r.groupId && !r.same && !r.off && !r.drop,
    twin = fresh && r.ask,
    ref = useRef<HTMLDivElement>(null),
    // 升级来的任务常常和需求同名，又不分部件：删到一个字不剩，几行就分不清，留下交付内容名
    short = nameOf(r, d, content) || (r.componentId ? '' : content.name),
    full = r.name.endsWith(r.phase) ? r.name : sp(`${r.name} ${r.phase}`);
  useEffect(() => {
    if (task && task === r.id) return U.toRow(() => ref.current);
  }, [task]);
  const pickSwap = swap || edit || r.changed,
    set = (part: Patch) => w.edit(r, part),
    other = r.changed && Object.keys(w.draft.edit[r.key] || {}).length > 0;
  const wrong = bad && (e.scope && !(r.scope || '').trim() ? '请填写负责范围' : Object.values(e)[0]); // 什么错都写出来，不只挑几种
  const need = [
    noGroup && 'group',
    twin && 'like',
    !r.drop && !r.same && r.split && (fresh || r.changed) && !(r.scope || '').trim() && 'scope',
    back && live && !r.changed && 'back',
    fresh && r.off && !r.drop && r.o.keep && 'keep'
  ]
    .filter(Boolean)
    .join(' ');
  const now0 = wrong ? h(C.Now, { text: wrong, tone: 'warn' })
    : r.drop ? h(C.Now, { text: '将移除，待保存', tone: 'idle' })
    : r.same ? h(C.Now, { text: '合并到已有任务', tone: 'ok', sub: '已有人员和投入不变' })
    : fresh ? (
      r.off ? h(C.Now, { text: '暂不发送', tone: 'idle', sub: r.o.keep ? '如需保留，请勾选' : '' })
        : twin ? h(C.Now, { text: '疑似重复', tone: 'warn', sub: '请确认是否为同一项任务' })
        : noGroup ? h(C.Now, {
          text: r.id ? '待分工' : '待指定负责组',
          tone: 'warn',
          sub: many ? sp(`该部件关联了 ${r.o.picks.length} 个${KIND[r.phase]}组`) : ''
        })
        : h(C.Now, { text: '待发送', tone: 'idle', sub: r.pd || r.refPd ? '' : '工作量待估' })
    )
    : [h(C.Now, { t }), other && h('span', { class: 'cap' }, '已修改，待保存')];
  const now = back && live && !r.drop && !pickSwap
    ? h('div', { class: 'demand-back' }, h('div', null, now0), h(C.Btn, { sm: true, onClick: () => setOpen('swap') }, '更换负责组'))
    : now0;
  const pickGroup = fresh ? !r.same && !r.drop : live && !r.o.moveText && !r.drop && (swap || edit || (back && r.changed));
  const items = !live ? []
    : r.drop ? [{ label: '保留该任务', on: () => set({ drop: false }) }]
    : [
      { label: edit ? '收起' : '编辑任务', on: () => setOpen(edit ? '' : 'edit') },
      ['开发', '测试'].includes(r.phase)
        && r.componentId
        && !r.o.locked
        && {
          label: '增加负责组',
          on: () => w.add([{ ...clean(r), id: undefined, groupId: null, scope: '', arNos: undefined, refPd: undefined, cut: true }], r)
        },
      fresh && !r.id
        ? { label: '移除任务', on: () => set({ gone: true }) }
        : { label: '移除任务', why: r.o.locked ? r.o.lockText : '', red: !r.o.locked, on: () => set({ drop: true }) }
    ];
  const acts = t ? [...(t.acts || []), ...(t.more || [])].filter((a) => a.ok && !['work.split', 'task.cancel'].includes(a.type)) : [];
  return h(
    'div',
    {
      class: cx(
        'demand-w',
        (noGroup || twin || back || (fresh && r.off && !r.drop && r.o.keep)) && 'todo',
        r.drop && 'drop',
        (info || edit) && 'open',
        fresh && r.off && !r.drop && !r.same && 'off'
      ),
      role: 'group',
      'aria-label': `${r.phase}：${r.name}`,
      'data-need': need || null,
      'data-bad': wrong ? '' : null,
      'data-key': r.key,
      ref
    },
    h('div', { class: 'ck1' },
      fresh
        && !r.drop
        && h('input', {
          type: 'checkbox',
          class: 'ck',
          checked: r.on || r.hold,
          disabled: twin || (r.hold && !!r.id),
          'aria-label': twin || (r.hold && r.id) ? `${full}，请先${twin ? '确认是否重复' : '选择负责组'}` : r.hold ? `保存“${full}”，负责组待指定` : `发送“${full}”`,
          onChange: () => set({ off: r.on || r.hold })
        })
    ),
    h('div', { class: 'what' },
      h('div', { class: 'r wrap' },
        h(
          'button',
          {
            type: 'button',
            class: 'name',
            'data-tip': r.name,
            'aria-label': `${r.phase}：${r.name}`,
            'aria-expanded': info || edit,
            onClick: () => setOpen(open ? '' : r.sent || r.view ? 'info' : 'edit')
          },
          h('span', { class: 'tag' }, r.phase),
          short && h('span', { class: 'l2' }, short)
        ),
        (r.o.arNos || r.arNos || []).map((no) => h('span', { key: no, class: 'code' }, no)),
        !r.free
          && (r.targetIds || []).length > 1
          && ['开发', '设计'].includes(r.phase)
          && h('span', { class: 'tag line', tabIndex: 0, 'aria-label': '共用：多个目标共用，工作量只计一次', ...U.tip('多个目标共用，工作量只计一次') }, '共用')
      ),
      fresh
        && r.o.like
        && h('div', { class: 'cap demand-like' },
          h('span', null, r.same ? '已合并到已有任务' : r.other ? '已设为独立任务' : r.o.like.text),
          r.same || r.other
            ? h('button', { type: 'button', class: 'demand-in', onClick: () => set({ same: null, other: false }) }, '更改')
            : h('span', { class: 'r' },
              h(C.Btn, { sm: true, onClick: () => set({ same: r.o.like!.taskId }) }, '合并'),
              h(C.Btn, { sm: true, quiet: true, onClick: () => set({ other: true }) }, '另建任务')
            )
        ),
      r.was && h('div', { class: 'cap' }, r.was),
      fresh && !r.drop && r.o.keep && h('div', { class: 'cap demand-keep' }, r.o.keep.text),
      live && !r.drop && !r.same && r.split && (fresh || r.changed)
        ? h('input', {
          class: cx('in sm demand-scope'),
          value: r.scope || '',
          placeholder: '填写负责范围',
          'aria-label': `${r.name}，负责范围`,
          'aria-invalid': bad && e.scope ? 'true' : null,
          onInput: (x: TargetedInputEvent<HTMLInputElement>) => set({ scope: x.currentTarget.value })
        })
        : r.scope && h('div', { class: 'cap' }, `负责范围：${r.scope}`)
    ),
    h('div', { class: 'grp' },
      pickGroup ? h(C.GroupPick, {
        groups,
        picks: r.split ? [] : r.o.picks,
        value: r.groupId ? [r.groupId] : [],
        bad: bad && !!e.groupId,
        onChange: (ids) => w.groups(r, ids),
        ...(comp ? { more: () => U.open('comp.ask', { componentId: comp.id }) } : {})
      })
        : r.same ? h('span', { class: 'mut' }, '不变')
        : h('span', live && (r.o.moveText || r.o.locked) ? U.tip(r.o.moveText || r.o.lockText) : null,
          S().groups[r.groupId ?? '']?.name || h('span', { class: 'mut' }, '待指定负责组')
        )
    ),
    h('div', { class: 'pd' }, !r.same && h(Pd, { r, live: (fresh || edit) && !r.drop, bad: bad && !!e.pd, onChange: (pd) => set({ pd }) })),
    h('div', { class: 'need' },
      r.free ? h('span', { class: 'mut' }, '不计入预计班次')
        : !(r.targetIds || []).length && fresh && content.targets.length > 0 ? h(
        'button',
        { type: 'button', class: 'demand-in', onClick: () => setOpen('edit') },
        '选择交付目标'
      )
        : r.done && !r.o.needs.length && (r.targetIds || []).some((x) => S().targets[x]) ? h('div', { class: 'wants' },
          r.targetIds.map((x) => S().targets[x]).filter(Boolean).map(
            (x) => h('div', { key: x.id, class: 'want' }, h(C.ShiftTag, { id: x.released?.shiftId || x.plan, trainId: x.trainId }))
          )
        )
        : t && !other ? h(C.Needs, { t, done: !!(t.reply && t.reply.readyOn) })
        : h(C.Needs, { needs: r.o.needs })
    ),
    h('div', { class: 'now' }, now, r.coord && !r.changed && !r.drop && h('span', { class: 'cap demand-coord' }, r.coord)),
    h('div', { class: 'more' }, (items.length > 0 || acts.length > 0) && h(Menu, { items, acts })),
    edit && live && h(Edit, { w, r, e: bad ? e : {}, content, set, fresh, shut: () => setOpen('') }),
    info && h('div', { class: 'demand-w-x' }, h(C.TaskInfo, { id: r.id! }))
  );
}

// ───── 编辑任务：名称、部件版本、交付目标、负责范围 ─────
interface EditProps {
  w: Board;
  r: Shown;
  /** 哪一格错了 → 怎么说 */
  e: Record<string, string>;
  content: Block;
  set: (part: Patch) => void;
  fresh: boolean;
  shut: () => void;
}
function Edit({ w, r, e, content, set, fresh, shut }: EditProps) {
  const tests = w.rows.filter((x) => x.id && x.phase === '测试' && x.contentId === r.contentId),
    hand = fresh && !r.id && !r.componentId,
    F = (label: string, body: Kids, err?: string, note?: string) => h('div', { class: 'demand-ed-f' },
      h('span', { class: 'mut' }, label),
      h('div', null, body, note && h('span', { class: 'cap' }, note), err && h('div', { class: 'fd-e' }, err))
    );
  const pushed = w.draft.edit[r.key] || {};
  return h('div', { class: 'demand-w-x demand-ed' },
    hand && F(
      '任务类型',
      h(C.Seg<Phase>, {
        label: '任务类型',
        value: r.phase,
        options: ['设计', '开发', '测试', ...(tests.length ? ['配合测试' as const] : [])],
        onChange: (phase) => set({ phase, groupId: onlyGroup(w.opts.groups, phase), after: undefined })
      })
    ),
    F('任务名称', h(C.Text, { value: r.name, 'aria-label': '任务名称', onChange: (name) => set({ name }) }), e.name),
    r.componentId && F(
      '部件版本',
      [
        h(C.VersionPick, {
          componentId: r.componentId,
          value: { versionId: r.versionId, no: r.no },
          onChange: (v) => set({ versionId: v.versionId || null, no: v.no || '' })
        }),
        h(C.TwinNote, { componentId: r.componentId, versionId: r.versionId, no: r.no })
      ],
      e.no || e.versionId
    ),
    content.targets.length > 0 && F(
      '交付目标',
      [
        !r.free && h('span', { class: 'r wrap', key: 'to' },
          content.targets.map((x) => h(
            'button',
            {
              type: 'button',
              key: x.id,
              class: 'pick',
              'aria-pressed': r.targetIds.includes(x.id),
              onClick: () => set({ targetIds: r.phase === '测试' ? [x.id] : flip(r.targetIds, x.id) })
            },
            x.shift || x.name
          ))
        ),
        // 只有开发能不挂目标，已经开始的不能再改
        r.phase === '开发' && !r.o.locked && h(C.Check, {
          key: 'free',
          label: '不关联交付目标',
          sub: '例如发布以后才做的配置，不计入预计班次',
          checked: !!r.free,
          onChange: (free) => set({ free })
        })
      ],
      r.free ? '' : e.targetIds,
      r.free ? '' : r.phase === '测试' ? '每项测试任务对应一列火车' : r.targetIds.length > 1 ? '多个目标共用，工作量只计一次' : ''
    ),
    !(r.o.needs || []).some((x) => x.by) && F(
      '最晚就绪日',
      h(C.Date, { value: r.needBy, min: store.today(), 'aria-label': '最晚就绪日', onChange: (needBy) => set({ needBy: needBy || null }) }),
      e.needBy, '目标班次待定，可先指定日期'
    ),
    (!r.split || !fresh)
      && (r.scope || !fresh)
      && !r.o.locked
      && F(
        '负责范围',
        h(C.Text, { value: r.scope || '', placeholder: '可暂不填写', 'aria-label': '负责范围', onChange: (scope) => set({ scope }) }),
        e.scope
      ),
    !fresh
      && pushed.scope !== undefined
      && F('', h(C.Check, { label: '请组长重新回复', sub: '原回复保留在变更记录中', checked: r.again !== false, onChange: (again) => set({ again }) })),
    r.phase === '配合测试' && F(
      '配合的测试',
      h(C.Select, {
        sm: true,
        value: (r.after || [])[0] || '',
        'aria-label': '配合的测试',
        onChange: (x) => set({ after: [x] }),
        options: tests.map((x) => ({ v: x.id!, label: x.name }))
      }),
      e.after
    ),
    !fresh && (r.o.moveText || (r.o.locked && r.o.lockText)) && h('p', { class: 'cap' }, r.o.moveText || r.o.lockText),
    h('div', { class: 'demand-ed-a' }, h(C.Btn, { sm: true, onClick: shut }, '收起'))
  );
}

// ───── 产品期望哪几班 ─────
const Goal = ({ id, targets }: { id: Id; targets: TargetRow[] }) => {
  if (!targets.length) return null;
  // 没排期、也没期望，但部件版本对得上某一班：日子按那一班算，这里也写那一班
  const byVer: Record<Id, string> = Object.fromEntries(
    q.split(id)!
      .contents.flatMap((c) => c.targets)
      .map((t) => [t.id, (/^(.+)（按部件版本(?:看|推算)）/.exec(t.needText || '') || [])[1]])
      .filter((x) => x[1])
  );
  const one = (t: TargetRow) => {
    const at = t.plan || t.expect;
    return at && at.shiftId
      ? { k: at.shiftId, id: at.shiftId, note: `${U.cn(S().shifts[at.shiftId].released?.on ?? at.date)}发布` }
      : { k: t.trainId, trainId: t.trainId, note: at && at.date ? `${U.cn(at.date)}前` : '期望班次待定' };
  };
  const set = (list: TargetRow[]) => {
    const m = new Map(list.map(one).map((x) => [x.k, x]));
    return [...m.values()].map(({ k, ...x }) => h(C.ShiftTag, { key: k, ...x }));
  };
  const planned = targets.filter((t) => t.plan),
    ver = targets.filter((t) => !t.plan && byVer[t.id]),
    rest = targets.filter((t) => !t.plan && !byVer[t.id]);
  return [
    planned.length > 0 && ['计划', set(planned)],
    ver.length > 0 && [
      '按部件版本推算',
      ver.map((t) => h(C.ShiftTag, { key: t.id, trainId: t.trainId, name: `${S().trains[t.trainId].short} · ${byVer[t.id]}` })),
      h('span', { class: 'cap' }, '未排期，且暂无有效的产品期望，截止日暂按该班次计算')
    ],
    rest.length > 0 && ['产品期望', set(rest)],
    rest.length > 0 && h('span', { class: 'cap' },
      !rest.some((t) => t.expect) ? '未排期，且期望班次待定，暂不计算截止日' : planned.length ? '未排期的目标，截止日暂按产品期望的班次计算' : '尚未排期，截止日暂按产品期望的班次计算'
    )
  ];
};

// ───── 一项内容一张表，按部件归在一起 ─────
// rows 是露出来的行，all 连做完收起来的也算：哪些部件分过了，看 all
interface TableProps {
  /** 只看 */
  ro?: boolean;
  w: Board;
  d: DemandView;
  content: Block;
  rows: Shown[];
  all?: Shown[];
  /** 不止一张表 */
  many?: boolean;
  task?: string | null;
  opens: Opens;
  setOpens: (v: Opens) => void;
  searchId?: string;
}
/** 同一个部件、同一个版本的几行 */
interface Pack { k: string; rows: Shown[] }
function Table({ ro, w, d, content, rows, all = rows, many, task, opens, setOpens, searchId }: TableProps) {
  const groups: Pack[] = [],
    by: Record<string, Pack> = {},
    left = content.comps.filter((c) => !all.some((r) => r.componentId === c.componentId)),
    given = content.comps.every((c) => all.some((r) => r.sent && r.componentId === c.componentId)),
    own = content.targets.map((x) => S().trains[x.trainId].short);
  const verOf = (r: Shown) =>
    r.versionId || r.no || rows.find((x) => x.componentId === r.componentId && (x.versionId || x.no))?.versionId || '';
  rows.forEach((r) => {
    const k = r.componentId ? `${r.componentId}|${verOf(r)}` : '';
    if (!by[k]) groups.push(by[k] = { k, rows: [] });
    by[k].rows.push(r);
  });
  // 不分部件的放最后；只给一列用的在前，共用的在后
  const wide = (x: Pack) => (x.k ? Math.max(...x.rows.map((r) => (r.targetIds || []).length)) : 99);
  groups.sort((a, b) => wide(a) - wide(b)).forEach((x) => x.rows.sort((a, b) => PH.indexOf(a.phase) - PH.indexOf(b.phase)));
  const live = w.can.ok && !ro,
    fresh = rows.filter((r) => !r.sent && !r.view && !r.ask && !r.drop && !r.o.keep && (r.groupId || r.same || !r.id)),
    allOn = fresh.length > 0 && fresh.every((r) => r.on || r.hold),
    boxes = rows.filter((r) => !r.sent && !r.view && !r.drop),
    ticked = boxes.filter((r) => r.on || r.hold).length,
    used = content.comps.length - left.length;
  const bring = (...ids: Id[]) => w.bring(content.id!, ids); // 每条需求至少有一项交付内容
  // 多半是来补还没分的那几个目标，默认就勾它们；只有设计的不算分过工
  const byHand = () => {
    const bare = content.targets.filter((x) => !all.some((r) => r.phase !== '设计' && !r.drop && r.targetIds.includes(x.id))),
      [r] = w.add([
        {
          contentId: content.id,
          phase: '开发',
          componentId: null,
          versionId: null,
          no: '',
          groupId: onlyGroup(w.opts.groups, '开发'),
          name: content.name,
          scope: '',
          targetIds: (bare.length ? bare : content.targets).map((x) => x.id),
          needBy: null,
          pd: null
        }
      ]);
    setOpens({ ...opens, [r.key]: 'edit' });
  };
  // 几列共用的部件只带出开发，测试由各列自己的部件一起验。要单独测，一列一行
  const alone = (x: Pack) => {
    const dev = x.rows.find((r) => r.phase === '开发' && !r.done && !r.drop && !r.gone && r.targetIds.length > 1);
    return dev && !all.some((r) => r.phase === '测试' && r.componentId === dev.componentId) ? dev : null;
  };
  const test = (dev: Shown) => w.add(
    q.splitAdd({
      demandId: d.head.id,
      contentId: content.id!,
      componentId: dev.componentId ?? null, // 不分部件的也要带出一行，空数组一行都没有
      targetIds: dev.targetIds,
      test: true
    })
  );
  const first = !many && !all.length; // 一个部件都没选时，“全选 4 个部件”是页头的主按钮
  const tags = left.length > 0 && h('span', { class: 'r wrap demand-tags' },
    left.slice(0, 8).map((c) => h(
      'button',
      { type: 'button', key: c.componentId, class: 'pick', ...U.tip(c.from), onClick: () => bring(c.componentId) },
      icon('plus', 12),
      c.name
    )),
    !first
      && left.length > 1
      && left.length <= 8
      && h('button', { type: 'button', class: 'go', onClick: () => bring(...left.map((c) => c.componentId)) }, sp(`全选 ${left.length} 个部件`))
  );
  return h('section', { class: 'panel demand-split-p' },
    many && h('div', { class: 'demand-goal demand-cap' },
      h('b', null, content.name),
      h(Goal, { id: d.head.id, targets: d.contents.find((c) => c.id === content.id)!.targets.filter((t) => !t.actual && !t.withdrawn) }),
      !rows.length && all.length > 0 && h('span', { class: 'cap' }, sp(`${all.length} 项任务${all.length > 1 ? '均' : ''}已完成，已收起`))
    ),
    rows.length > 0 && h('div', { class: 'demand-gs th' },
      h('div', { class: 'part' }, h(C.Term, { k: '部件版本' })),
      h('div', { class: 'demand-w' },
        h('div', { class: 'ck1' },
          fresh.length > 0 && h(C.Check, {
            hide: true,
            label: '全选',
            checked: ticked === boxes.length,
            some: ticked > 0,
            onChange: () => w.batch(fresh, { off: allOn })
          })
        ),
        h('div', { class: 'what' }, '任务'),
        h('div', { class: 'grp' }, '负责组', h('span', { class: 'demand-thin' }, '、工作量')),
        h('div', { class: 'pd' }, '工作量'),
        h('div', { class: 'need' }, '交付目标、', h(C.Term, { k: '最晚就绪日' })),
        h('div', { class: 'now' }, '当前状态')
      )
    ),
    groups.map((x) => {
      const r = x.rows.find((k) => k.o.verNote) || x.rows.find((k) => k.versionId || k.no) || x.rows[0],
        ask = x.rows.find((k) => k.o.verAsk)?.o.verAsk;
      return h('div', { key: x.k, class: 'demand-gs' },
        h('div', { class: 'part' },
          r.componentId
            ? h(C.Part, { id: r.componentId, versionId: r.versionId, no: r.no || undefined, col: true, note: r.o.verNote })
            : h('span', { class: 'mut' }, '不分部件'),
          ask
            && live
            && h('div', { class: 'demand-ask' },
              h('span', { class: 't-warn' }, ask.text),
              ask.options.map((v) => h(
                'button',
                {
                  type: 'button',
                  key: v.versionId || v.no,
                  class: 'pick',
                  'aria-pressed': (r.versionId || r.no) === (v.versionId || v.no),
                  onClick: () => w.batch(x.rows.filter((k) => !k.view), { versionId: v.versionId || null, no: v.versionId ? '' : v.no })
                },
                v.no
              ))
            )
        ),
        h('div', { class: 'ws' },
          x.rows.map((k) => h(Row, {
            key: k.key,
            w,
            r: k,
            d, content, task,
            open: opens[k.key] || '',
            setOpen: (v: string) => setOpens({ ...opens, [k.key]: v })
          })),
          live
            && alone(x)
            && h('div', { class: 'demand-alone' },
              h('button', { type: 'button', class: 'go', onClick: () => test(alone(x)!) }, '添加接口测试任务'),
              h('span', { class: 'cap' }, '未添加时，由各列火车的部件测试一并验证')
            )
        )
      );
    }),
    live && (
      all.length
        ? h('div', { class: 'panel-f demand-foot' },
          h('button', { type: 'button', class: 'go', onClick: byHand }, icon('plus', 12), '添加任务'),
          h('span', { class: 'sp' }),
          left.length
            ? [h('span', { class: 'cap' }, '其他常用部件'), tags]
            : used > 0 && h('span', { class: 'cap' },
              sp(
                `${own.length ? `${uniq(own).map((x) => `火车 ${x}`.replace(/^火车 (?![A-Z]$)/, '')).join('、')}的 ` : ''}${used} 个常用部件${used > 1 ? '均' : ''}已${given ? '分工' : '添加'}`
              )
            ),
          h('span', { id: searchId, class: 'demand-find' },
            h(C.PartPick, { onPick: (x: Id) => bring(x), except: rows.flatMap((r) => r.componentId || []), placeholder: '搜索其他部件' })
          )
        )
        : h('div', { class: 'demand-none' },
          h('b', null, many ? `“${content.name}”涉及的部件` : left.length ? '常用部件' : '搜索涉及的部件'),
          h('p', { class: 'mut' }, '选择部件后，将自动生成开发和测试任务，并填入关联的组和部件版本。'),
          tags,
          h('div', { class: 'r wrap' },
            h('span', { id: searchId, class: 'demand-find' }, h(C.PartPick, { onPick: (x: Id) => bring(x), placeholder: '搜索其他部件' })),
            h('button', { type: 'button', class: 'go', onClick: byHand }, icon('plus', 12), '添加不分部件的任务')
          )
        )
    )
  );
}

// head({say, sub, actions})：页头由一条需求那一页画，这里只给三样
interface SplitProps {
  d: DemandView;
  id: Id;
  task?: string | null;
  view?: string | null;
  no?: string | null;
  head: (more: HeadMore) => Kids;
  tabs: Kids;
  Bill: ComponentType<BillProps>;
}
export const Split = ({ d, id, task, view, no, head, tabs, Bill }: SplitProps) => {
  const w = useSplit(d),
    sum = q.split(id)!, // 需求在，分工就在
    [opens, setOpens] = U.useKeep<Opens>('opens', {}),
    [past, setPast] = U.useKeep('past', false),
    [, setView] = U.useQuery('view', 'part');
  // 换到别的页再回来，改动还在，不用问；刷新和关网页会丢，才问
  useEffect(() => {
    if (!w.dirty) return;
    const hold = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', hold);
    return () => removeEventListener('beforeunload', hold);
  }, [w.dirty]);
  const cards = Object.fromEntries(d.tasks.map((t) => [t.id, t])),
    mine = new Set(w.rows.map((r) => r.id).filter(Boolean)),
    cid = (t: Task) => (S().contents[(S().targets[(t.serves || [])[0]] || {}).contentId] || d.contents[0] || {}).id || null;
  useEffect(() => {
    if (task && !opens[task] && (S().tasks[task] || {}).groupId) setOpens({ ...opens, [task]: 'info' });
  }, [task]);
  // 做完的、返修的不能在这里改，只摆出来看
  const notes: Record<Id, string> = Object.fromEntries((sum.contents || []).flatMap((c) => c.rows).map((x) => [x.id, x.verNote]));
  // 晚的那一行谁在协调
  const coord: Record<Id, string | undefined> = Object.fromEntries(
    [...(sum.contents || []).flatMap((c) => c.rows), ...(sum.loose || [])].map((x) => [x.id, x.coord?.text])
  );
  const show = d.tasks.filter((t) => !mine.has(t.id)).map((t): Shown => {
    const s = S().tasks[t.id];
    return {
      key: t.id,
      id: t.id,
      view: true,
      sent: true,
      done: t.tone === 'done',
      phase: t.phase,
      name: s.name,
      componentId: s.componentId,
      versionId: s.versionId,
      no: '',
      groupId: s.groupId,
      pd: s.pd,
      refPd: s.refPd,
      scope: s.scope,
      arNos: s.arNos,
      targetIds: s.serves,
      contentId: cid(s),
      o: { needs: t.needs || [], picks: [], verNote: notes[t.id] || '' }
    };
  });
  // 拆成几个人分别填的：原来那条做掉的，写在拆出来的第一条下面
  const was: Record<Id, string> = Object.fromEntries(
    (d.phases || []).flatMap((p) => p.before || []).map(
      (b) => [((S().tasks[b.id].splitTo || []).find((x) => cards[x])), b.text.replace(/，(已做|已完成)/, '$1')]
    )
  );
  const every = [...w.rows, ...show].map((r): Shown => ({
    ...r,
    was: was[r.id ?? ''],
    card: cards[r.id ?? ''],
    coord: coord[r.id ?? ''],
    done: !!cards[r.id ?? '']?.doneOn || r.done
  }));
  // 交付完的内容：没有在途的目标，也没有没做完的任务。收到页尾，展开以后只看；整条需求都交付完了就直接摆出来
  const over = d.head.noTrain
    ? []
    : d.contents.filter(
      (c) => c.targets.length > 0 && c.targets.every((t) => t.actual || t.withdrawn) && !every.some((r) => r.contentId === c.id && !r.done)
    ),
    allOver = over.length > 0 && over.length === d.contents.length,
    isOver = (id: Id | null) => over.some((c) => c.id === id);
  const mainRows = allOver ? every : every.filter((r) => !isOver(r.contentId)),
    done = mainRows.filter((r) => r.done),
    fold = done.length > 0 && done.length < mainRows.length && !past && !done.some((r) => r.id === task),
    rows = fold ? mainRows.filter((r) => !r.done) : mainRows;
  const away = task && !every.some((r) => r.id === task) && h(C.TaskAway, { id: task });
  const plain = (c: ContentCard): Block => ({
    id: c.id,
    name: c.name,
    targets: c.targets.map((t) => ({ id: t.id, trainId: t.trainId, name: t.train })),
    comps: []
  });
  const contents: Block[] = (w.can.ok && !allOver ? w.opts.contents : d.contents.map(plain)).filter((c) => allOver || !isOver(c.id)),
    list: Block[] = contents.length ? contents : [{ id: null, name: d.head.name, targets: [], comps: [] }];
  const overText = (c: ContentCard) => {
    const out = c.targets.filter((t) => t.actual).length,
      gone = c.targets.length - out,
      k = every.filter((r) => r.contentId === c.id).length;
    return sp(`${c.name}：${[out && `${out} 个目标已发布`, gone && `${gone} 个已撤出`, k && `${k} 项任务已完成`].filter(Boolean).join('，')}`);
  };
  const n = w.to.length,
    wait = d.tasks.filter((t) => t.hand && t.hand.code === '等接单' && act.can('work.reply', { taskIds: [t.id] }).ok),
    needGoal = noGoal(d);
  // 保存前先说清楚：谁会收到几条
  const got = w.to.map((x): { g: Partial<Opts['groups'][number]>; n: number } => ({
    g: w.opts.groups.find((k) => k.id === x) || {},
    n: w.out.filter((r) => r.groupId === x && !r.same && !r.drop).length
  })),
    leads = uniq(got.map((x) => x.g.lead).filter(Boolean));
  const same = w.out.filter((r) => r.same).length, join = same > 0 ? `${same} 项合并到已有任务，已有人员和投入不变` : '';
  const hold = w.out.filter((r) => r.save),
    after = !got.length
      ? sp(join ? `保存后：${join}` : '保存后列入待办，不通知组长，也不占用人力')
      : sp(
        `发送后由${leads.length > 1 ? ` ${leads.length} 位组长` : leads[0] || '组长'}回复：${got.map((x) => `${x.g.name} ${x.n} 项`).join('、')}${hold.length ? `；${toPick(hold).replace(/ ?(待指定负责组|待分工)$/, '')}保存为待分工` : ''}。${join || '此时不占用人力，也不改变计划'}`
      );
  const left = w.rows.some((r) => !r.sent && !r.off && !r.drop && !r.same && (!r.groupId || r.ask)); // 还有没选好的，主按钮先让一让，免得漏发
  const label = n > 1 ? sp(`发送分工（${n} 个组）`)
    : n === 1 ? sp(`发送给${S().groups[w.to[0]].name}`)
    : w.out.length && w.out.every((r) => r.same) ? sp(`合并 ${w.out.length} 项任务`)
    : hold.some((r) => !r.id) && !got.length ? '保存待分工'
    : '保存修改',
    focus = () => {
      const e = document.querySelector<HTMLElement>('.demand-find input');
      if (e) {
        e.scrollIntoView({ block: 'center' });
        e.focus();
      }
    };
  // 带出部件的按钮和发送按钮在同一个位置：双击只算一下，焦点也移开，免得没看就发了
  // 错在收起来的那几样（名称、部件版本、交付目标、最晚就绪日）上，把那一行也展开
  const send = async (ev?: MouseEvent) => {
    if (ev && ev.detail > 1) return;
    if (await w.save()) return setOpens({});
    const l = w.out.filter((r) => ['name', 'targetIds', 'after', 'versionId', 'no', 'needBy', 'phase'].some((k) => w.errOf(r)[k]));
    if (l.length) setOpens({ ...opens, ...Object.fromEntries(l.map((r) => [r.key, 'edit'])) });
  };
  const fresh = w.rows.filter((r) => !r.sent && !r.drop && !r.off),
    twins = fresh.filter((r) => r.ask),
    actions = [
      w.can.ok && !needGoal && !allOver && rows.length > 0 && h(C.Btn, { icon: 'plus', onClick: focus }, '添加部件'),
      w.out.length > 0 ? h(C.Btn, { key: 'send', pri: !left || !n, 'aria-busy': w.sending, onClick: send },
        left && n > 0 ? (n > 1 ? sp(`先发送给 ${n} 个组`) : `先${label}`) : label
      )
        : fresh.length > 0 ? h(C.Btn, { pri: true, off: twins.length ? '请先确认疑似重复的任务' : '请先选择负责组' }, '发送分工')
        : w.can.ok
          && !needGoal
          && !allOver
          && !rows.length
          && list.length === 1
          && list[0].comps.length > 0
          && list[0].comps.length <= 8 ? h(
          C.Btn,
          {
            key: 'bring',
            pri: true,
            onClick: () => {
              w.bring(list[0].id!, list[0].comps.map((c) => c.componentId));
              setTimeout(() => {
                const e = document.querySelector<HTMLElement>('.demand-jump, .demand-gs.th .ck');
                if (e) e.focus({ preventScroll: true });
              }, 60);
            }
          },
          list[0].comps.length > 1 ? sp(`全选 ${list[0].comps.length} 个部件`) : sp(`添加 ${list[0].comps[0].name}`)
        )
        : wait.length > 0 && h(C.Act, { type: 'work.reply', payload: { taskIds: wait.map((t) => t.id) }, pri: true },
          wait.length > 1 ? `批量接单（${wait.length} 项）` : '接单'
        )
    ];
  const top = [
    head({
      say: view === 'bill'
        ? undefined
        : sayOf(
          d, w,
          every.length && every.every((r) => r.done) ? sp(`${every.length} 项任务${every.length > 1 ? '均' : ''}已完成`) : sum.line,
          sum.unsplit
        ),
      sub: view !== 'bill' && (n > 0 || w.out.some((r) => r.same || (r.save && !r.id))) && h('span', null, after),
      wait: view !== 'bill' && !w.out.length && sum.waitText,
      actions: view === 'bill' ? undefined : actions
    }),
    tabs,
    h('div', { class: 'demand-goal' },
      list.length === 1
        ? h(Goal, { id: d.head.id, targets: d.contents.flatMap((c) => c.targets).filter((t) => !t.actual && !t.withdrawn) })
        : h('span', { class: 'cap' }, sp(over.length && !allOver ? `${list.length} 项未完成的交付内容，分别列出` : `${list.length} 项交付内容，分别列出`)),
      h('span', { class: 'sp' }),
      twins.length > 1
        && view !== 'bill'
        && h('button', { type: 'button', class: 'demand-in', onClick: () => w.each(twins, (r) => ({ same: r.o.like!.taskId })) },
          sp(`全部合并到已有任务（${twins.length} 项）`)
        ),
      w.dirty && h(
        'button',
        {
          type: 'button',
          class: 'demand-in',
          onClick: () => {
            w.reset();
            setOpens({});
          }
        },
        '放弃修改'
      ),
      d.head.rr && h(C.Seg<string>, {
        label: '显示方式',
        value: view === 'bill' ? 'bill' : 'part',
        onChange: setView,
        options: [{ v: 'part', label: '按部件' }, { v: 'bill', label: '按 DevOps 单据' }]
      })
    ),
  ];
  if (view === 'bill' && d.head.rr) return [top, h(Bill, { d, id, no })];
  if (needGoal)
    return [
      top,
      h('section', { class: 'panel' },
        h(
          C.Empty,
          {
            title: d.head.scopeTBD ? '范围待确认' : '交付火车待定',
            action: d.contents.length
              ? h(C.Act, { type: 'content.edit', payload: { contentId: d.contents[0].id } }, '选择交付火车')
              : h(C.Act, { type: 'content.add', payload: { demandId: id } }, '添加交付内容')
          },
          '确定交付火车后，将在此显示涉及的部件和负责组。'
        )
      )
    ];
  const warns = uniq([...(w.tried ? w.loose || [] : []), ...w.pv.warnings]);
  return [
    top,
    away,
    warns.length > 0 && h('div', { class: 'demand-bar1' }, h(C.Note, { tone: 'warn' }, warns.join('；'))),
    w.pv.needReason && h('div', { class: 'demand-bar1' },
      h(C.Note, { tone: 'warn', title: typeof w.pv.needReason === 'string' ? w.pv.needReason : '该组已分配人员，更换负责组须填写原因' },
        h('input', {
          class: 'in',
          'aria-invalid': w.tried && !(w.draft.reason || '').trim() ? 'true' : null,
          value: w.draft.reason,
          'aria-label': '更换原因',
          placeholder: '填写更换原因，原组长可见',
          onInput: (e: TargetedInputEvent<HTMLInputElement>) => w.why(e.currentTarget.value)
        })
      )
    ),
    !w.can.ok && !rows.length
      ? h('section', { class: 'panel' }, h(C.Empty, { title: '待 SE 分工' }, '分工后，将在此显示各负责组及其预计就绪日。'))
      : list.map((c, i) => {
        const own = rows.filter((r) => (r.contentId || list[0].id) === c.id);
        return (own.length > 0 || (w.can.ok && !allOver)) && h(Table, {
          key: c.id || 0,
          ro: allOver,
          w, d,
          content: c,
          rows: own,
          all: mainRows.filter((r) => (r.contentId || list[0].id) === c.id),
          many: list.length > 1 || (over.length > 0 && !allOver),
          task, opens, setOpens,
          searchId: `demand-find-${i}`
        });
      }),
    done.length > 0
      && done.length < mainRows.length
      && h('button', { type: 'button', class: 'go demand-gap', 'aria-expanded': !fold, onClick: () => setPast(fold) },
        fold ? sp(`显示已完成任务（${done.length} 项）`) : '收起已完成任务',
        icon('down', 12)
      ),
    !allOver && over.map((c) => {
      const k = every.filter((r) => r.contentId === c.id), on = opens[`over-${c.id}`] === 'on' || k.some((r) => r.id === task);
      return h('div', { key: `over-${c.id}`, class: 'demand-gap' },
        h(
          'button',
          { type: 'button', class: 'go', 'aria-expanded': on, onClick: () => setOpens({ ...opens, [`over-${c.id}`]: on ? '' : 'on' }) },
          overText(c),
          icon('down', 12)
        ),
        on
          && k.length > 0
          && h('div', { class: 'demand-gap' }, h(Table, { ro: true, w, d, content: plain(c), rows: k, task, opens, setOpens }))
      );
    }),
  ];
};
