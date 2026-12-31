// 开发经理的工作台：上面每列火车几个班次，下面要跟进的事。数全从 q.boss 拿；点开一件事，安排从 q.bossPlan 拿，都在原地换。
import { act, store } from '../ui/store.ts';
import { say } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Id, Link } from '../../plan/types.ts';
import type { Kids } from '../ui/kit.tsx';
import type { Act as Button, BossCard, BossPlan, BossRow, BossTrain, BossView } from './types.ts';

const C = U.C, { h, cx } = U, { useState, useRef, useEffect, useLayoutEffect } = U.hooks as typeof import('preact/hooks');
const MOST = 8; // 一张单子先露几行，再多的就地展开
type Tab = keyof BossView['rows'];
const TABS: [Tab, string, none: string][] = [
  ['today', '今天跟进', '今天没有要跟进的事'],
  ['later', '稍后我办', '暂无稍后处理的事项'],
  ['wait', '等其他人', '暂无等待他人的事项']
];
const COUNTS = [['bad', '有目标预计延期'], ['warn', '有风险'], ['open', '待安排或核实'], ['ok', '按计划'], ['none', '未排内容']] as const;
/** 下半部点开的是什么：一件事、一个班次、一列火车、一列里没摆出来的那几班。空的就是清单 */
interface At { k: 'row' | 'shift' | 'train' | 'off'; id: string; key?: string }
interface Kept { tab?: Tab; /** 从别处点过来要看的那一行 */ aim?: string; path: At[]; all: Record<string, boolean> }

const Sw = ({ c }: { c?: number | null }) => h('i', { class: 'sw', 'data-t': c || 0 });
const Sign = ({ m, size = 12 }: { m: BossCard['mark']; size?: number }) => (
  m === 'none' ? h('i', { class: 'bs-dash', 'aria-hidden': 'true' }) : h(C.Mark, { t: m, size })
);
const shiftsIn = (l: Id[]) => l.map((id) => say.shift(id, 'short'));
const count = (n: number) => (n === 2 ? '两' : n);
/** 只是去看的按钮，不加框 */
const justLook = (w: string) => /^看(?!安排)/.test(w);
/** 一件事卡住几班的，写清只办一次 */
const share = (r?: BossRow) => (r?.task && r.shifts.length > 1 ? say.sp(`${r.title.replace(/^协调/, '')}涉及${count(r.shifts.length)}班，只需协调一次`) : '');

/* ---------- 看板 ---------- */
const Cell = ({ k, on, tone, pick }: { k: BossCard; on: boolean; tone: string | null; pick: (at: At) => void }) => h(
  'button',
  {
    type: 'button',
    class: cx('bs-c', `m-${k.mark}`, tone),
    'data-k': `shift:${k.shiftId}`,
    'aria-pressed': on,
    'aria-label': say.sp([k.name, k.sealText, k.releaseText, k.n > 0 && `${k.n} 条提醒`, k.now.length > 0 && `今日第 ${k.now.join('、')} 件`, k.text].filter(Boolean).join('，')),
    onClick: () => pick({ k: 'shift', id: k.shiftId })
  },
  h('span', { class: 'bs-c1' },
    h(C.Clip, { n: 1, tag: 'b', text: k.no }),
    k.patch && h('small', null, '补丁'),
    k.n > 0 && h('span', { class: 'bs-cn' }, `${k.n} 条`),
    k.now.length > 0 && h('span', { class: 'bs-now' }, h('span', { class: 'bs-nw' }, '今日'), k.now.slice(0, 2).map((n) => h('i', { key: n, class: 'bs-no' }, `#${n}`)), k.now.length > 2 && '…')
  ),
  h('span', { class: 'bs-cd' }, h('span', { class: k.today ? 't-warn' : null }, k.sealText), h('span', null, k.releaseText)),
  h('span', { class: 'bs-ct' }, h(Sign, { m: k.mark }), k.head ? h('span', { class: 'bs-cw' }, h('span', { class: 'cut' }, k.text.slice(0, k.head)), h('span', null, k.text.slice(k.head))) : h(C.Clip, { text: k.text }))
);
/** 还没排内容、也没有提醒的班次 */
const idle = (k: BossCard) => k.mark === 'none' && k.sealText !== '已封版';
const worst = (l: BossCard[]) => (['bad', 'warn', 'open'] as const).find((m) => l.some((k) => k.mark === m));
const Train = ({ t, at, tone, pick }: { t: BossTrain; at?: At; tone: (id: Id) => string | null; pick: (at: At) => void }) => {
  const sum = (l: BossCard[]) => l.reduce((n, k) => n + k.n, 0), off = t.off, mark = worst(off), now = off.some((k) => k.now.length);
  return h('li', { class: 'bs-t', 'data-t': t.color },
    h('div', { class: 'bs-n' },
      h('div', { class: 'bs-n1' },
        h(
          'button',
          { type: 'button', class: 'name', 'data-k': `train:${t.id}`, 'aria-pressed': at?.k === 'train' && at.id === t.id, onClick: () => pick({ k: 'train', id: t.id }) },
          h(C.Clip, { text: t.name })
        ),
        h('a', { class: 'bs-to', href: U.toHref('train', t.id), 'aria-label': `${t.name}：版本详情`, 'data-tip': '版本详情' }, U.icon('right', 12))
      ),
      h('span', { class: 'mut' }, `${t.shifts.length} 个班次${sum(t.shifts) ? ` · ${sum(t.shifts)} 条提醒` : ''}`),
      off.length > 0 && (off.every(idle) ? h('span', { class: 'mut' }, `后面 ${off.length} 班未排`) : h(
        'button',
        { type: 'button', class: 'bs-off', 'aria-label': say.sp([`${t.name}，另有 ${off.length} 个班次`, mark && `${sum(off)} 条提醒`, now && '有今天的事'].filter(Boolean).join('，')), 'data-k': `off:${t.id}`, 'aria-pressed': at?.k === 'off' && at.id === t.id, onClick: () => pick({ k: 'off', id: t.id }) },
        `另有 ${off.length} 个班次`,
        mark && [h(Sign, { m: mark }), `${sum(off)} 条`],
        now && h('span', { class: 't-warn' }, '有今天的事')
      )),
      (t.state || t.idle.length > 0) && h('span', { class: 'mut' }, t.state || `${t.idle.join('、')}不发车`)
    ),
    t.shifts.length
      ? h('div', { class: 'bs-cs', style: { '--n': t.shifts.length } },
        t.shifts.map((k) => h(Cell, { key: k.shiftId, k, pick, on: at?.k === 'shift' && at.id === k.shiftId, tone: tone(k.shiftId) }))
      )
      : h('p', { class: 'mut bs-0' }, '暂无后续班次', ' ', !t.state && act.can('shift.many', { trainId: t.id }).ok && h(C.Act, { type: 'shift.many', payload: { trainId: t.id }, sm: true }, '批量新增班次'))
  );
};

/* ---------- 今天的名字条：放不下的收成“另有几件” ---------- */
const Today = ({ l, at, point, pick, more }: { l: BossRow[]; at?: At; point: (id: string) => void; pick: (at: At) => void; more: () => void }) => {
  const box = useRef<HTMLSpanElement>(null), [fit, setFit] = useState(l.length);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const see = () => {
      const ys = [...el.children] as HTMLElement[];
      setFit(ys.filter((x) => x.offsetTop === ys[0].offsetTop).length);
    };
    see();
    const o = new ResizeObserver(see);
    o.observe(el);
    return () => o.disconnect();
  }, [l]);
  if (!l.length) return h('p', { class: 'panel bs-td none' }, h(C.Mark, { t: 'ok' }), TABS[0][2]);
  return h('section', { class: 'panel bs-td', 'aria-label': '今天跟进' },
    h('b', { class: 'nw' }, `今天跟进 ${l.length} 件`),
    h('span', { class: 'bs-tl', ref: box },
      l.map((r, i) => h(
        'button',
        {
          key: r.id,
          type: 'button',
          class: 'bs-ti',
          'data-k': `name:${r.id}`,
          'aria-pressed': at?.k === 'row' && at.id === r.id,
          style: i >= fit ? { visibility: 'hidden' } : null,
          onClick: () => pick({ k: 'row', id: r.id, key: `name:${r.id}` }),
          onMouseEnter: () => point(r.id),
          onMouseLeave: () => point(''),
          onFocus: () => point(r.id),
          onBlur: () => point('')
        },
        h('i', { class: 'bs-no' }, `#${r.no}`),
        h('span', { class: 'cut' }, r.title),
        r.state && h('small', null, r.state)
      ))
    ),
    fit < l.length && h('button', { type: 'button', class: 'lnk nw', onClick: more }, `另有 ${l.length - fit} 件`)
  );
};

/* ---------- 一行一件事 ---------- */
interface RowProps {
  r: BossRow;
  /** 在哪一班的单子里：写这件事在这一班上是什么 */
  shift?: Id;
  n?: number;
  pri?: boolean;
  point: (id: string) => void;
  pick: (at: At) => void;
}
const Row = ({ r, shift, n, pri, point, pick }: RowProps) => {
  const hit = r.hits.find((x) => x.shiftId === shift), mark = hit?.mark || r.mark, title = hit?.name || hit?.text || r.title,
    named = (w: string) => ({ class: cx('btn sm', justLook(w) ? 'quiet' : pri && 'pri'), 'aria-label': `${w}：${title}` }),
    open = () => pick({ k: 'row', id: r.id, key: `row:${shift || ''}:${r.id}` }),
    look = r.plan || !!r.items,
    way = r.items ? '逐项看' : r.segs ? '看明细' : '看安排',
    link = !look && !r.act && r.to && 'kind' in r.to ? r.to : null,
    ids = r.shifts.filter((id) => id !== shift),
    some = shiftsIn(ids);
  return h(
    'li',
    {
      class: cx('bs-r', look && 'tap'),
      'data-row': r.id,
      tabIndex: -1,
      onMouseEnter: () => point(r.id),
      onMouseLeave: () => point(''),
      onFocusIn: () => point(r.id),
      onFocusOut: () => point(''),
      onClick: (e: MouseEvent) => look && !(e.target as Element).closest('a, button') && !String(getSelection()) && open()
    },
    h('span', { class: 'bs-rn' }, !shift && r.no > 0 ? h('i', { class: 'bs-no' }, `#${r.no}`) : [h(Sign, { m: mark, size: 14 }), n && h('span', { class: 'num' }, n)]),
    h('div', { class: 'bs-r1' }, h('b', null, title), h(C.Clip, { class: 'mut', text: r.who })),
    h('div', { class: 'bs-r2' },
      h(C.Clip, { tag: 'p', text: say.dot(r.why) }),
      r.state && h('span', { class: 'bs-st' }, r.state)
    ),
    h('div', { class: 'bs-r3', 'data-tip': some.length > 2 || some.some((w) => w.length > 16) ? some.join('\n') : null },
      shift && some.length > 0 && h('span', null, '还涉及'),
      some.slice(0, 2).map((w, i) => h('span', { key: w, class: 'cut' }, r.cand[ids[i]] ? `候选 ${w}` : w)),
      some.length > 2 && h('span', null, `等 ${some.length} 班`),
      !shift && !some.length && h('span', null, '班次待定')
    ),
    h('div', { class: 'bs-r4' },
      look ? h('button', { type: 'button', ...named(way), 'data-k': `row:${shift || ''}:${r.id}`, onClick: open }, way)
        : r.act ? [h(C.Ask, { act: r.act, ...named(r.act.label), sm: true, ...justLook(r.act.label) ? { quiet: true } : { pri } }), r.also && h(C.Ask, { act: r.also, class: 'lnk', sm: true, quiet: true })]
        : link && h('a', { class: 'btn sm quiet', 'aria-label': `${r.toText}：${title}`, href: U.toHref(link.kind, link.id) }, r.toText)
    )
  );
};

interface PaneProps extends Pick<RowProps, 'point' | 'pick'> { kept: Kept; set: (v: Partial<Kept>) => void }
/** 一张单子：先露 8 行，多的就地展开 */
const Rows = ({ id, l, shift, pri, kept, set, ...rest }: PaneProps & { id: string; l: BossRow[]; shift?: Id; pri?: (r: BossRow) => boolean }) => {
  const box = useRef<HTMLUListElement>(null), open = kept.all[id] || l.length <= MOST + 1, pages = U.usePages<BossRow>(`boss.${shift ? 'shift' : id}`, l, '项', { at: open && kept.aim ? l.findIndex((r) => r.id === kept.aim) : -1, by: shift ?? id }), some = open ? pages.rows : l.slice(0, MOST);
  return [
    h('ul', { key: 'l', ref: box }, some.map((r, i) => h(Row, { key: r.id, r, shift, n: shift ? i + 1 + (open ? pages.from : 0) : undefined, pri: pri?.(r), ...rest }))),
    open ? pages.pager : h(
      'button',
      {
        key: 'm',
        type: 'button',
        class: 'bs-more-r',
        onClick: () => {
          set({ all: { ...kept.all, [id]: true } });
          setTimeout(() => box.current?.children[MOST]?.querySelector<HTMLElement>('button, a')?.focus(), 60);
        }
      },
      `另有 ${l.length - some.length} 行`
    )
  ];
};
const Shift = ({ k, ...rest }: PaneProps & { k: BossCard }) => {
  const l = k.lines.map((x) => x.row);
  return [
    k.total > 0 && h('p', { key: 'c', class: 'bs-p mut' }, k.cellsText),
    l.length ? h(Rows, { key: 'r', id: k.shiftId, l, shift: k.shiftId, ...rest }) : h('p', { key: 'n', class: 'bs-p' }, h(Sign, { m: k.mark }), k.text),
    k.notes.length > 0 && h('ul', { key: 'o', class: 'bs-p bs-o mut' }, k.notes.map((x) => h('li', { key: x }, x)))
  ];
};
/** 几个班次一段一段接着写 */
const Shifts = ({ l, ...rest }: PaneProps & { l: BossCard[] }) => l.map((k) => h('section', { key: k.shiftId, class: 'bs-g', 'aria-label': k.name },
  h('h3', null,
    h(Sign, { m: k.mark, size: 14 }), k.no, k.patch && h('small', null, '补丁'),
    h('small', null, `${k.sealText}，${k.releaseText}`),
    h('span', { class: 'sp' }),
    h(C.Go, { href: U.toHref('shift', k.shiftId) }, '班次详情')
  ),
  h(Shift, { k, ...rest })
));

/* ---------- 一件事的安排 ---------- */
type Table = NonNullable<BossPlan['table']>;
const Do = ({ a, pri, label }: { a: Button; pri?: boolean; label?: string }) => (
  a.type === 'work.ask' && /^提醒/.test(a.label)
    ? h(C.Do, { sm: false, pri, type: a.type, payload: a.payload }, label || a.label)
    : h(C.Act, { act: a, pri }, label || a.label)
);
const Way = ({ name, text, side }: { name: Kids; text?: Kids; side?: Kids }) => h('div', { class: 'pl-w' },
  h('div', null, h('b', null, name), text && h('p', null, text)),
  side
);
// 一件延期的几种办法：办法、哪天能联调（提测）、代价、按钮。推荐的一行浅蓝底
const Ways = ({ t }: { t: Table }) => h('table', { class: 'tbl pl-t' },
  h('thead', null,
    h('tr', null,
      ['办法', t.day, '代价'].map((x) => h('th', { key: x, scope: 'col' }, x)),
      h('th', { scope: 'col' }, h('span', { class: 'vh' }, '操作'))
    )
  ),
  h('tbody', null,
    t.rows.map((w) => h('tr', { key: w.k, class: w.best ? 'best' : null },
      h('td', null,
        h('b', null, w.name),
        w.best && h(C.Tag, { tone: 'line' }, '推荐'),
        [w.sub, w.said].filter(Boolean).map((x) => h('p', { key: x }, x))
      ),
      h('td', { class: w.good ? 't-ok' : null }, w.day),
      h('td', null, w.cost, w.note && h('p', null, w.note)),
      h('td', { class: 'pl-a' },
        w.acts.map((a) => (
          a.to ? h('a', { key: a.label, class: 'lnk', href: U.hrefOf(a.to) }, a.label)
            : a.soft ? h('button', { key: a.label, type: 'button', class: 'lnk', onClick: () => U.open(a.act!.type, a.act!.payload) },
              a.label
            )
            : h(Do, { key: a.label, a: a.act!, label: a.label, pri: w.best})
        ))
      )
    ))
  )
);
// 还有人超着的办法，旁边能去看他的负载
type Choice = { to: Link; act?: undefined; label: string } | { act: Button; to?: undefined; label: string };
const actsOf = (w: NonNullable<BossPlan['ways']>[number]) => ({
  ...w,
  acts: [...w.see ? [{ to: w.see, label: '看负载' }] : [], ...w.act ? [{ act: w.act, label: w.act.label }] : []] as Choice[]
});
const Line = ({ name, children }: { name: string; children?: Kids }) => h('div', { class: 'pl-r' }, h('h3', null, name), h('div', null, children));
const Plan = ({ p, pick }: { p: BossPlan; pick: (at: At) => void }) => {
  const dot = say.dot, r = p.row, co = p.co, ways = (p.ways || []).map(actsOf), lead = ways.find((w) => w.acts.length), text = (x?: Kids) => x && h('p', null, x),
    tabled = !!co && !!p.cols?.length,
    // 表里已经有的班次不再说一遍
    rest = r.near.map((x) => x.shiftId).filter((id) => !tabled || !p.all?.some((w) => w.shiftId === id)),
    near = r.near.length > 0 && h('p', { class: 'mut' }, dot(say.sp(`${rest.length ? `${shiftsIn(rest).join('、')} 也用到，不受影响。` : ''}看板上用虚线标出不受影响的班次`)));
  return h('div', { class: 'pl' },
    r.segs ? h(Line, { name: '缺人日期' },
      r.segs.map((x) => h(Way, { key: x.text, name: x.text, text: dot(x.use) })),
      r.to && 'kind' in r.to && h('p', null, h(C.Go, { href: U.toHref(r.to.kind, r.to.id) }, '看负载'))
    ) : (r.why || r.state) && h(Line, { name: r.no ? '为什么今天跟进' : '现在的情况' }, text(dot(r.why || r.state)), r.facts.map((x) => h('p', { key: x, class: 'mut' }, dot(x)))),
    p.table && p.table.rows.length > 0 && h(Line, { name: '可以怎么办' }, h(Ways, { t: p.table })),
    ways.length > 0 && h(Line, { name: '可以怎么办' },
      ways.map((w) => h(Way, {
        key: w.k,
        name: w.name,
        text: [dot(w.text), w.note && dot(w.note)],
        side: h('span', { class: 'pl-a' },
          w.acts.map((a) => (a.to ? h('a', { class: 'lnk', href: U.hrefOf(a.to) }, a.label) : h(Do, { key: a.label, a: a.act, label: a.label, pri: w === lead })))
        )
      }))
    ),
    p.maps && h(Line, { name: p.note || '逐个办理' },
      p.maps.map((m, i) => h(Way, { key: m.shiftId, name: [h(Sw, { c: m.color }), m.name], text: m.text, side: h(C.Act, { act: m.act, sm: true, ...justLook(m.act.label) ? { quiet: true } : { pri: !i } }) }))
    ),
    !tabled && r.shifts.length > 0 && h(Line, { name: '涉及班次' }, text(dot(r.shifts.map((i) => `${r.cand[i] ? '候选 ' : ''}${say.shift(i, 'short')}`).join('、'))), near),
    tabled && h(Line, { name: '各班的影响' },
      h(C.CoordTable, { taskId: co!.taskId, rows: p.all, plans: Object.fromEntries(p.cols!.map((x) => [x.targetId, x.plan])), note: false }),
      p.tail && h('p', { class: 'mut' }, dot(p.tail)),
      near
    ),
    p.tasks && h(Line, { name: '没完成的任务' },
      h('ul', { class: 'pl-l' },
        p.tasks.map((t) => h('li', { key: t.id },
          h(C.Mark, { t: t.tone === 'bad' || t.tone === 'warn' ? t.tone : 'open' }),
          h(C.Name, { to: ['task', t.id] }, t.name),
          h('span', { class: 'mut' }, t.who),
          h('span', { class: t.tone === 'warn' ? 't-warn' : 'mut' }, t.text)
        ))
      )
    ),
    p.waits && p.waits.length > 0 && h(Line, { name: '还没回复' },
      h('div', { class: 'pl-w' }, h('div', null, text(dot(p.waitText || '')), h('p', { class: 'mut' }, dot(p.waitNote || ''))), p.remind ? h(Do, { a: p.remind }) : h('span', { class: 'mut nw' }, '已提醒，待回复'))
    ),
    p.least && h(Line, { name: '工作量' }, text(dot(p.least.text)), p.least.note && h('p', { class: 'mut' }, dot(p.least.note)), p.now && h('p', { class: 'mut' }, dot(`目前由${p.now.text.join('。')}`))),
    !co && p.now && h(Line, { name: '工作量' }, text(p.now.end && dot(p.now.end)), h('p', { class: 'mut' }, dot(`${p.now.task}：${[p.now.left, ...p.now.text].join('。')}`))),
    p.mates && p.mates.length > 0 && h(Line, { name: `${p.group}今天还有` },
      p.mates.map((m) => h(Way, { key: m.id, name: m.title, text: dot(m.text), side: h(C.Btn, { sm: true, onClick: () => pick({ k: 'row', id: m.id }) }, '看安排') }))
    )
  );
};

/* ---------- 整页 ---------- */
export const Boss = ({ b, more = 0 }: { b: BossView; more?: number }) => {
  const [kept, keep] = U.useKeep<Kept>('boss', { path: [], all: {} }), set = (v: Partial<Kept>) => keep((was) => ({ ...was, ...v }));
  const [hint, setHint] = useState(''), low = useRef<HTMLDivElement>(null), then = useRef<(() => void) | null>(null), rows = Object.values(b.rows).flat();
  const cards = b.trains.flatMap((t) => [...t.shifts, ...t.off]),
    every = [...rows, ...cards.flatMap((k) => k.lines.map((x) => x.row))],
    rowOf = (id: string) => every.flatMap((r) => [r, ...(r.items || [])]).find((r) => r.id === id),
    // 办完、换了日子以后，原来点开的可能没有了
    live = (x: At) => (
      x.k === 'row' ? (rowOf(x.id)?.plan ? !!q.bossPlan(x.id) : !!rowOf(x.id)?.items)
        : x.k === 'shift' ? cards.some((k) => k.shiftId === x.id)
        : b.trains.some((t) => t.id === x.id && (x.k === 'train' || t.off.length))
    );
  const path = kept.path.filter(live), at = path.at(-1),
    tab = kept.tab || TABS.find(([k]) => b.rows[k].length)?.[0] || 'today',
    // 画面换好就移焦点，不另等一拍：按得快的，后面的键才不会落空
    focus = (to: string) => {
      then.current = () => {
        const el = [...document.querySelectorAll<HTMLElement>('.bs [data-k]')].find((x) => x.dataset.k === to) || low.current?.querySelector<HTMLElement>('[role=tab][aria-selected=true], h2');
        el?.focus({ preventScroll: true });
        el?.scrollIntoView({ block: 'nearest' });
      };
    };
  const pick = (x: At) => {
    setHint('');
    // 今天的事里没有安排可看的：切到它在的页签，那一行露出来、突出两秒，焦点落在它的按钮上
    if (x.k === 'row' && !live(x)) {
      const [id] = TABS.find(([k]) => b.rows[k].some((r) => r.id === x.id)) || TABS[0];
      then.current = () => {
        const li = [...low.current?.querySelectorAll<HTMLElement>('.bs-r') || []].find((e) => e.dataset.row === x.id);
        if (!li) return;
        (li.querySelector<HTMLElement>('.bs-r4 :is(button, a)') || li).focus({ preventScroll: true });
        li.scrollIntoView({ block: 'center' });
        li.classList.remove('hot');
        void li.offsetWidth;
        li.classList.add('hot');
      };
      return set({ path: [], tab: id, aim: x.id, ...b.rows[id].findIndex((r) => r.id === x.id) >= MOST && { all: { ...kept.all, [id]: true } } });
    }
    // 再点一下同一个班次、同一列就收回去；从看板、名字条点的从头来，从单子里点的接着往下
    if (at && at.k === x.k && at.id === x.id && x.k !== 'row') return back();
    then.current = () => {
      const el = low.current;
      el?.querySelector('h2')?.focus({ preventScroll: true });
      if (!el) return;
      // 看板不动；第一个办法看不全的，标题挪到顶栏下面。没有办法要看的，下面露得太少才往上挪一点
      const way = el.querySelector('.pl-a .btn, .pl-w .btn');
      if (way && way.getBoundingClientRect().bottom > innerHeight - 8) el.scrollIntoView({ block: 'start' });
      else if (el.getBoundingClientRect().top > innerHeight - 180) el.scrollIntoView({ block: 'center' });
    };
    set({ path: x.k === 'row' && !x.key?.startsWith('name:') ? [...path, x] : [x] });
  },
    back = () => {
      if (at) focus(at.key || `${at.k}:${at.id}`);
      set({ path: path.slice(0, -1) });
    };
  useLayoutEffect(() => {
    then.current?.();
    then.current = null;
  });
  // 保存以后点开的那件没有了：回清单，焦点没有别的去处就放到当前页签
  const gone = kept.path.length > path.length;
  useEffect(() => {
    if (!gone) return;
    set({ path });
    if (!U.drawers().length && document.activeElement === document.body) focus('');
  }, [gone]);
  const ref = useRef(back);
  ref.current = back;
  useEffect(() => {
    if (!at) return;
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !U.drawers().length && !document.querySelector('dialog[open], :popover-open') && !(e.target as Element).closest('input, select, textarea')) ref.current();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [!at]);

  // 直接影响的实线，用到同一份工作、没受影响的虚线
  const lit = rowOf(hint || (at?.k === 'row' ? at.id : '')), soft = !!hint && !(at?.k === 'row' && at.id === hint),
    tone = (id: Id) => (
      lit ? (lit.shifts.includes(id) ? cx('lit', soft && 'soft') : lit.near.some((x) => x.shiftId === id) ? cx('near', soft && 'soft') : null)
        : at?.k === 'shift' && at.id === id ? 'lit' : null
    );
  const pane = { kept, set, point: setHint, pick };
  const r = at?.k === 'row' ? rowOf(at.id)! : undefined, p = r?.plan ? q.bossPlan(r.id) : null,
    k = at?.k === 'shift' ? cards.find((x) => x.shiftId === at.id)! : undefined,
    t = at && !r && !k ? b.trains.find((x) => x.id === at.id)! : undefined,
    segs = t && (at!.k === 'off' ? t.off : [...t.shifts, ...t.off].sort((x, y) => (x.seal < y.seal ? -1 : 1))),
    red = k ? k.lines.filter((x) => x.mark === 'bad').length : 0,
    sum = segs ? segs.reduce((n, x) => n + x.n, 0) : 0;
  const title = r ? r.title
    : k ? say.sp([k.name, k.n > 0 && `${k.n} 条提醒`, red > 0 && `${red} 条涉及预计延期`].filter(Boolean).join(' · '))
    : t ? `${t.name} · ${at!.k === 'off' ? '另有 ' : ''}${segs!.length} 个班次${sum ? ` · ${sum} 条提醒` : ''}`
    : '';
  const up = path.at(-2);
  return h('div', { class: 'bs' },
    h('header', { class: 'head bs-h' },
      h('div', { class: 'head-t' },
        h('h1', { class: 'say' }, `我负责的 ${b.n.trains} 列火车`, h('small', null, `${b.n.shifts} 个班次`)),
        more > 0 && h(
          'button',
          {
            type: 'button',
            class: 'lnk',
            onClick: () => {
              const el = document.getElementById('others')!;
              el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
              el.focus({ preventScroll: true });
            }
          },
          `另有 ${more} 项其他待办`
        )
      ),
      h('ul', { class: 'bs-lg', 'aria-label': '班次按状态计数' },
        COUNTS.map(([m, w]) => h('li', { key: m, class: cx(`k-${m}`, !b.n[m] && 'zero') }, h(Sign, { m }), `${b.n[m]} 班${w}`))
      )
    ),
    h(Today, { l: b.rows.today, at, point: setHint, pick, more: () => { focus(''); set({ path: [], tab: 'today', all: { ...kept.all, today: true } }); } }),
    h('section', { class: 'panel bs-b', 'aria-label': '各列火车的班次' },
      h('ul', null, b.trains.map((x) => h(Train, { key: x.id, t: x, at, tone, pick })))
    ),
    h('div', { class: 'bs-low', ref: low },
      at
        ? h('div', { class: 'bs-lh at' },
          h('div', { class: 'bs-lt' },
            h('h2', { tabIndex: -1 }, title),
            r?.state && h('span', { class: 'bs-st' }, r.state),
            h('span', { class: 'mut' }, r ? [r.who, r.only && `只看 ${say.shift(r.only, 'short')}`, share(r)].filter(Boolean).join('。') : k ? `${k.sealText}，${k.releaseText}` : ''),
            k && h(C.Go, { href: U.toHref('shift', k.shiftId) }, '班次详情'),
            t && h(C.Go, { href: U.toHref('train', t.id) }, '版本详情')
          ),
          h(C.Btn, { sm: true, quiet: true, icon: 'left', onClick: back }, up ? '返回上一层' : '返回清单')
        )
        : h('div', { class: 'bs-lh' },
          h('div', { class: 'bs-tabs', role: 'tablist', 'aria-label': '要跟进的事' },
            TABS.map(([id, w], i) => h('button', {
              key: id,
              type: 'button',
              role: 'tab',
              id: `bs-tab-${id}`,
              'aria-selected': tab === id,
              'aria-controls': 'bs-pane',
              tabIndex: tab === id ? 0 : -1,
              onClick: () => set({ tab: id }),
              onKeyDown: (e: KeyboardEvent) => {
                const to = { ArrowRight: i + 1, ArrowLeft: i + 2, Home: 0, End: 2 }[e.key];
                if (to === undefined) return;
                e.preventDefault();
                set({ tab: TABS[to % 3][0] });
                ((e.currentTarget as HTMLElement).parentElement!.children[to % 3] as HTMLElement).focus();
              }
            }, w, h('b', { class: 'num' }, b.rows[id].length)))
          ),
          h('span', { class: 'sp' }),
          h('span', { class: 'mut' }, share(rowOf(hint) || (tab === 'today' ? b.rows.today.find((x) => share(x)) : undefined)))
        ),
      h('section', { class: 'panel bs-l', ...(at ? { 'aria-label': title } : { role: 'tabpanel', id: 'bs-pane', 'aria-labelledby': `bs-tab-${tab}` }) },
        r ? (p ? h(Plan, { key: r.id, p, pick }) : h(Rows, { key: r.id, id: r.id, l: r.items!, shift: r.only, ...pane }))
          : k ? h(Shift, { key: k.shiftId, k, ...pane })
          : segs ? h(Shifts, { key: `${at!.k}${t!.id}`, l: segs, ...pane })
          : b.rows[tab].length ? h(Rows, { key: tab, id: tab, l: b.rows[tab], pri: (x: BossRow) => !!x.main, ...pane })
          : h('p', { class: 'bs-p mut' }, TABS.find(([id]) => id === tab)![2])
      )
    )
  );
};
