// 版本和排期的写操作抽屉。流程在 drawer.js，这里只写填什么。
import { shiftDates } from '../../plan/act-version.ts';
import { q } from '../../plan/query.ts';
import { say } from '../../plan/say.ts';
import type { CellSay } from '../../plan/act-ver.ts';
import { readNo, source } from '../../plan/source.ts';
import type { Day, Id, Preview as Pv } from '../../plan/types.ts';
import { lookTrouble, type Done } from '../client.ts';
import { U } from '../ui/base.tsx';
import type { Kids } from '../ui/kit.tsx';
import type { BatchValue } from '../ui/parts.tsx';
import type { FormDef, GroupRow } from '../ui/stack.ts';
import { act, pull as ask, store } from '../ui/store.ts';
import '../ui/shell.tsx';
import { Fold } from './fold.tsx';
import { form, type FormCtx, type OptsOf, type Put, type ValsOf } from './forms.ts';
import type { PlanTarget } from './types.ts';
import { cellKey, VersionGrid, type Cell } from './version-grid.tsx';
import { Result } from './version-more.tsx';
import { NotFound, freshShifts, showRow, trainOrder } from './version.tsx';

const C = U.C, { h, icon, cx } = U;
const { useMemo, useRef, useState, useLayoutEffect } = U.hooks as typeof import('preact/hooks');
const sp = say.sp, day = (d?: Day | null) => say.date(d);
const row = (...kids: Kids[]) => h('div', { class: 'ver-row' }, kids);
type SetVals = FormCtx['set'];

// ───── 规则：测几天、众测几天、留几天，火车、班次、补丁共用一套 ─────
type RuleKey = 'testDays' | 'testPd' | 'crowdDays' | 'fixDays' | 'lead';
type Rules = { [k in RuleKey]?: number | null } & { crowd?: boolean | null };
const small = (v: Rules, set: SetVals, name: RuleKey, label: string, unit: string) => h('label', { class: 'ver-q' },
  h('span', null, label),
  h(C.Num, { value: v[name], onChange: (x) => set({ [name]: x }), unit, 'aria-label': label })
);
const rules = (f: Put, v: Rules, set: SetVals, lead = true) => [
  f('testDays', {
    label: '封版后的测试安排',
    render: () => h('div', { class: 'ver-rules' },
      small(v, set, 'testDays', '全量测试', '天'),
      small(v, set, 'testPd', '测试工作量', '人天'),
      h('div', { class: 'ver-q' },
        h('span', null,
          h(C.Check, {
            checked: !!v.crowd,
            label: '众测',
            onChange: (on) => set({ crowd: on, crowdDays: on ? v.crowdDays || 3 : v.crowdDays })
          })
        ),
        v.crowd
          ? h(C.Num, { value: v.crowdDays, onChange: (x) => set({ crowdDays: x }), unit: '天', 'aria-label': '众测天数' })
          : h('span', { class: 'cap' }, '不安排')
      ),
      small(v, set, 'fixDays', '问题修复', '天')
    )
  }),
  ...['crowdDays', 'fixDays'].map((k) => f(k, { render: () => null })),
  lead && f('lead', { label: '封版前就绪天数', note: '填 0 表示封版当天就绪', render: (p) => h(C.Num, { ...p, value: v.lead, unit: '个工作日' }) }),
];
type Pace = ValsOf<'train.add'>['cycle'];
interface PaceOpts { cycles: { id: string; name: string }[]; trains: { id: Id; name: string }[] }
const cycle = (f: Put, c: NonNullable<Pace>, set: SetVals, opts: PaceOpts) => f('cycle', {
  label: '发布周期',
  render: (p) => {
    const to = (x: typeof c) => set({ cycle: x }),
      start: Record<string, typeof c> = {
        每月: { kind: '每月', day: 25 },
        月底: { kind: '月底' },
        每几周: { kind: '每几周', weeks: 2, weekday: 2 },
        跟随: { kind: '跟随', trainId: opts.trains[0]?.id, offset: 0 },
        手工: { kind: '手工' }
      };
    return h('div', { class: 'ver-cy' },
      h(C.Select, {
        id: p.id,
        value: c.kind ?? undefined,
        onChange: (k) => to(start[k]),
        options: opts.cycles.map((o) => ({ v: o.id, label: o.name }))
      }),
      c.kind === '每月' && h('span', { class: 'unit' },
        '每月',
        h(C.Num, { value: c.day, max: 31, 'aria-label': '每月发布日', onChange: (x) => to({ ...c, day: x }) }),
        '日，遇非工作日提前'
      ),
      c.kind === '每几周' && h('span', { class: 'unit' },
        '每',
        h(C.Num, { value: c.weeks, max: 12, 'aria-label': '间隔周数', onChange: (x) => to({ ...c, weeks: x }) }),
        '周，',
        h('span', { style: { width: '92px' } },
          h(C.Select, {
            value: String(c.weekday),
            'aria-label': '发布日',
            onChange: (x) => to({ ...c, weekday: +x }),
            options: [1, 2, 3, 4, 5].map((n) => ({ v: String(n), label: '周' + '一二三四五'[n - 1] }))
          })
        ),
        '发布'
      ),
      c.kind === '跟随' && h('span', { class: 'unit' },
        h('span', { style: { width: '180px' } },
          h(C.Select, {
            value: c.trainId ?? undefined,
            'aria-label': '跟随的火车',
            onChange: (x) => to({ ...c, trainId: x }),
            options: opts.trains.map((t) => ({ v: t.id, label: t.name }))
          })
        ),
        h('span', { style: { width: '80px' } },
          h(C.Select, {
            value: (c.offset || 0) < 0 ? '早' : '晚',
            'aria-label': '提前或延后',
            onChange: (x) => to({ ...c, offset: (x === '早' ? -1 : 1) * Math.abs(c.offset || 0) }),
            options: ['早', '晚'].map((x) => ({ v: x, label: x === '早' ? '提前' : '延后' }))
          })
        ),
        h(C.Num, {
          value: Math.abs(c.offset || 0),
          'aria-label': '相差工作日数',
          onChange: (x) => to({ ...c, offset: ((c.offset || 0) < 0 ? -1 : 1) * (x || 0) })
        }),
        '个工作日'
      )
    );
  }
});

const first = (c: NonNullable<Pace>) => (
  c.kind === '每月' ? `首个班次的发布日为该日期起的第一个 ${c.day || ''} 日`
    : c.kind === '月底' ? '首个班次的发布日为该日期起的第一个月末工作日'
    : c.kind === '每几周' ? `首个班次的发布日为该日期起的第一个周${'一二三四五'[(c.weekday || 1) - 1]}`
    : c.kind === '跟随' ? '首个班次对应所跟随火车在该日期后的首个班次'
    : '首个班次的发布日即为该日期'
);

// 会排出哪几班：边填边变
type Coming = NonNullable<OptsOf<'train.add'>['preview']>;
const Preview = ({ list, lack }: { list: Coming; lack?: string }) => h('div', { class: 'ver-pv', 'aria-live': 'polite' },
  h('h3', null, list.length ? `将生成 ${list.length} 个班次` : '班次预览'),
  list.length
    ? [
      h('ol', null,
        list.map((k) => h('li', { key: k.no + k.release },
          h('b', { class: 'num' }, k.no),
          h('div', null,
            h('div', { class: 'ver-pb', 'aria-hidden': 'true' }, h('i', { class: 'frz' }), h('span', null), h('i', { class: 'rel' })),
            h('div', { class: 'ver-pd num' }, h('span', null, `${day(k.seal)}封版`), h('span', null, `${day(k.release)}发布`))
          )
        ))
      ),
      h('p', { class: 'cap' }, '创建后，可单独调整各班次的日期。')
    ]
    : h('p', { class: 'mut' }, lack ? `${lack}。填好后，将在此显示班次日期。` : '没有可安排的班次，请调整起始日期。')
);

/** 班次日期还差哪一格。名称、管理人不影响日期 */
const lackOf = (pv: Pv) =>
  pv.errors.find((e) => !['name', 'reason', 'managers'].includes(e.field ?? ''))?.text;

// 管理人和常用部件：新建时都有默认，不填也能建
interface Bosses { trainId?: Id | null; managers: Id[] }
const who = (f: Put, v: Bosses, set: SetVals, opts: { people: OptsOf<'train.edit'>['people'] }) => f('managers', {
  label: '管理人',
  hint: v.trainId && !v.managers.includes(store.me().id) && store.me().level < 5 ? '管理人中不含当前用户，保存后仅可查看该火车'
    : v.managers.length > 1 ? '各管理人权限相同，任一人处理即可'
    : '',
  render: (p) => h(C.TagPick, {
    ...p,
    value: v.managers,
    onChange: (x) => set({ managers: x }),
    options: opts.people,
    placeholder: '添加管理人',
    least: 1,
    leastText: '请至少保留一名管理人'
  })
});
// 常用部件逐个设：以后新建的班次要不要自动带上、提前几天就绪。空着的照班次
type Parts = ValsOf<'train.scope'>['parts'];
const partSet = (f: Put, ids: Id[], parts: Parts, set: (p: NonNullable<Parts>) => void) => ids.length > 0 && f('parts', {
  label: '逐个部件的默认设置',
  note: '仅影响以后新建的班次',
  render: () => h('div', { class: 'ver-ps2' }, ids.map((id) => {
    const o = parts?.[id] || {}, name = store.state.components[id]?.name, put = (x: typeof o) => set({ ...parts, [id]: { ...o, ...x } });
    return h('div', { key: id },
      h('b', { class: 'cut', ...U.tip(name) }, name),
      h(C.Check, { checked: !o.skip, label: '自动带入新班次', onChange: (on) => put({ skip: !on }) }),
      h('span', { class: 'unit' },
        '封版前',
        h(C.Num, { value: o.lead, max: 20, placeholder: '同班次', 'aria-label': `${name}封版前就绪天数`, onChange: (x) => put({ lead: x }) }),
        '个工作日就绪'
      )
    );
  }))
});
form('train.add', {
  wide: true,
  noImpact: true,
  liveOpts: true,
  submit: (v, { opts }) => (opts.preview?.length ? `新建火车和 ${opts.preview.length} 个班次` : '新建火车'),
  body: (f, v, { opts, set, pv }) => h('div', { class: 'ver-add' },
    h('div', null,
      f('name', { label: '火车名称', placeholder: '例如“桌面端主线”' }),
      h('div', { class: 'ver-2' },
        who(f, { ...v, managers: v.managers || [] }, set, opts),
        f('components', {
          label: '常用部件',
          note: '新建班次时自动带出',
          hint: v.components?.length ? '' : '可暂不选择，后续按班次设置',
          render: (p) => h(C.PartTags, { ...p, value: v.components || [], onChange: (x) => set({ components: x }) })
        })
      ),
      partSet(f, v.components || [], v.parts, (x) => set({ parts: x })),
      cycle(f, v.cycle!, set, opts),
      f('later', { kind: 'check', text: '暂不创建班次', sub: '只建火车，班次以后再批量或逐个新增' }),
      !v.later && row(
        f('firstNo', { label: '首个班次号' }),
        f('firstOn', { kind: 'date', label: '起始日期', min: store.today(), hint: opts.skipText || first(v.cycle!) }),
        v.cycle!.kind !== '手工' && f('count', { kind: 'num', label: '班次数量', unit: '个', max: 24 })
      ),
      rules(f, v, set)
    ),
    v.later
      ? h('div', { class: 'ver-pv' }, h('h3', null, '班次预览'), h('p', { class: 'mut' }, '本次不创建班次。火车建好后，可在火车页面批量新增班次。'))
      : h(Preview, { list: lackOf(pv) ? [] : opts.preview || [], lack: lackOf(pv) })
  ),
  after: (r: Done) => {
    const link = r?.link;
    if (link && 'id' in link)
      setTimeout(() => {
        U.to(link.kind, link.id);
        U.receipt(r);
      }, 160);
  },
});
form('train.edit', {
  wide: true,
  list: true,
  submit: '保存',
  body: (f, v, { opts, set }) => [f('name', { label: '火车名称' }), who(f, v, set, opts), cycle(f, v.cycle, set, opts), rules(f, v, set)]
});
// 改常用部件：默认只影响以后建的班。勾了才动已经建好的，逐班能去掉
form('train.scope', {
  wide: true,
  liveOpts: true,
  wait: '调整常用部件后，将在此显示影响。',
  submit: (v) => (v.shiftIds.length ? `保存并同步 ${v.shiftIds.length} 个班次` : '保存'),
  body: (f, v, { opts, set, payload }) => {
    const t = store.state.trains[payload.trainId as Id],
      l = opts.shifts || [],
      all = l.length > 0 && l.every((k) => v.shiftIds.includes(k.id));
    return [
      f('components', {
        label: sp(`${t.name}的常用部件`),
        note: '后续新建班次时自动带出',
        render: (p) => h(C.PartTags, {
          ...p,
          value: v.components,
          onChange: (x) => set({ components: x, shiftIds: v.shiftIds }),
          trainId: t.id
        })
      }),
      partSet(f, v.components, v.parts, (x) => set({ parts: x })),
      l.length > 0 && f('shiftIds', {
        render: () => h('div', { class: 'ver-sc' },
          h(C.Check, {
            checked: all,
            some: v.shiftIds.length > 0 && !all,
            label: `同步调整 ${l.length} 个尚未发布的班次`,
            onChange: (on) => set({ shiftIds: on ? l.map((k) => k.id) : [] })
          }),
          v.shiftIds.length > 0 && h('div', { class: 'opts' },
            l.map((k) => h('div', { key: k.id, class: 'ver-pk' },
              h('label', null,
                h('input', {
                  type: 'checkbox',
                  class: 'ck',
                  checked: v.shiftIds.includes(k.id),
                  onChange: (e) => set({ shiftIds: e.currentTarget.checked ? [...v.shiftIds, k.id] : v.shiftIds.filter((x) => x !== k.id) })
                }),
                h('span', null,
                  h('b', null, k.name),
                  h('small', null,
                    [k.add.length && `添加 ${k.add.join('、')}`, k.drop.length && `移除 ${k.drop.map((x) => x.component).join('、')}`]
                      .filter(Boolean)
                      .join('，')
                  )
                )
              )
            ))
          )
        )
      }),
    ];
  },
  impact: (pv, v, { opts }) => {
    const name = (id: Id) => store.state.components[id]?.name, auto = v.components.filter((id) => !v.parts?.[id]?.skip);
    return [
      { title: '后续新建的班次', rows: [{ name: auto.length ? `自动带出 ${auto.map(name).join('、')}` : '不自动带出部件，新建班次后再选择' }] },
      {
        title: '同步调整的班次',
        rows: (opts.shifts || []).filter((k) => v.shiftIds.includes(k.id)).map(
          (k) => ({ name: h('div', null, h('b', null, k.name), h('div', { class: 'cap' }, k.text)) })
        )
      },
      { title: '不受影响', rows: pv.keep && pv.keep.length ? [{ name: pv.keep.join('、') }] : [] },
    ];
  },
});
for (const [k, submit] of [['train.resume', '恢复'], ['train.archive', '归档'], ['train.remove', '删除'], ['shift.remove', '删除班次']] as const)
  form(k, {
    submit,
    list: true,
    after: (r: Done) => {
      const at = r.link && 'id' in r.link ? r.link.id : null;
      if (k === 'train.remove')
        setTimeout(() => {
          U.go('version/train');
          U.receipt(r);
        }, 160);
      if (k === 'shift.remove')
        setTimeout(() => {
          if (at) U.to('train', at);
          U.receipt(r);
        }, 160);
    }
  });

// ───── 班次 ─────
interface ShiftVals extends Rules { no?: string | null; release?: Day | null; seal?: Day | null; note?: string | null }
const Line = ({ trainId, v }: { trainId: Id; v: ShiftVals }) => {
  const x = shiftDates(trainId, v), color = store.state.trains[trainId].color;
  return x ? h(C.Stages, { mini: true, color, k: { ...x, start: store.today() } }) : h('p', { class: 'cap' }, '选择发布日后，将在此显示封版和测试日期。');
};
type Body<V, O> = (f: Put, v: V, ctx: FormCtx<O>) => Kids;
const shiftBody = <V extends ShiftVals, O>(trainId: (v: V) => Id, extra?: Body<V, O>): Body<V, O> => (f, v, ctx) => {
  const own = !!v.seal, { set } = ctx;
  return [
    extra && extra(f, v, ctx),
    row(
      f('no', { label: '班次号', placeholder: '例如 9.3.5' }),
      // 补丁哪天发还要走线下的流程，这里只是研发自己的安排
      f('release', { kind: 'date', label: '发布日', note: 'patchFor' in v ? '研发拟安排' : undefined, min: store.today() })
    ),
    h('div', { class: 'ver-mini' }, h(Line, { trainId: trainId(v), v })),
    f('seal', {
      label: '封版日',
      render: (p) => h('div', { class: 'col' },
        h(C.Check, {
          checked: own,
          label: '单独设置封版日',
          sub: own ? null : '不勾选时，按下方天数自动计算',
          onChange: (on) => {
            const x = shiftDates(trainId(v), { ...v, seal: null });
            set({ seal: on && x ? x.seal : null });
          }
        }),
        own && h(C.Date, { ...p, value: v.seal, max: v.release ?? undefined })
      )
    }),
    rules(f, v, set, v.lead !== undefined),
    v.note !== undefined && f('note', { label: '备注', note: '选填', placeholder: '例如：本班次仅包含安全修复' }),
  ];
};
// 新班次还没存进去，ui 按编号查不到名字，这里补上；“预计”只在下面写一次
export const shiftImpact = (pv: Pv, v: { shiftId?: Id; no?: string | null }) => [
  { title: '变更内容', rows: (pv.changes || []).filter((t) => !t.includes('：预计 ')).map((t) => ({ name: t })) },
  ...U.impactGroups(pv.impact).map(
    (x) => ({ ...x, rows: x.rows.map((r) => (/没排期|未排期|还没定班次|班次待定/.test(String(r.to)) && v.no ? { ...r, to: v.no } : r)) })
  )
];
const added = (r: Done) => {
  if (!r || !r.link || !('id' in r.link) || r.link.kind !== 'shift') return;
  freshShifts.add(r.link.id);
  // 后续班次还不够的，回执上已经是“继续新增班次”
  if (!r.act) U.receipt(showRow(r));
};
// 照火车规则预填的几格
const RULED = ['crowd', 'crowdDays', 'fixDays', 'testDays', 'testPd', 'lead'] as const;
form('shift.add', {
  submit: '新增班次',
  lent: RULED,
  impact: shiftImpact,
  after: added,
  body: shiftBody<ValsOf<'shift.add'>, OptsOf<'shift.add'>>(
    (v) => v.trainId,
    (f, v, { set }) => {
      const later = q.train(v.trainId)!.shifts.filter((k) => !k.releasedOn && !k.patch);
      return later.length > 1 && f('after', {
        label: '添加位置',
        render: (p) => h(C.Select, {
          id: p.id,
          value: v.after || '-',
          options: [
            { v: '-', label: '最后一个班次之后' },
            ...later.slice(0, -1).map((k) => ({ v: k.id, label: `${k.no}（${day(k.release)}发布）之后` }))
          ],
          onChange: (x) => {
            const n = act.form('shift.add', { trainId: v.trainId, ...(x === '-' ? {} : { after: x }) }).vals;
            set({ after: undefined, ...n });
          }
        })
      });
    }
  )
});
/** 建班时顺手填的版本，认成什么 */
const versSay = (c: { componentId?: Id | null; no?: string | null; same?: boolean | null; apart?: boolean | null }): CellSay => {
  const r = readNo(store.state, c.componentId!, c), like = r.bad && r.like ? { id: r.like.id, no: r.like.no } : null;
  return { state: r.bad ? (like ? '待确认' : '有误') : r.to ? '复用' : '新增', no: r.no, from: '', text: r.bad || r.note, like, add: false };
};
// 一次排几班：上面三格改了就重排，下面逐班可以跳过、改编号和日期，点开再改部件和测试
form('shift.many', {
  wide: true,
  liveOpts: true,
  noImpact: true,
  submit: (v) => `新增 ${(v.rows || []).filter((r) => !r.skip).length} 个班次`,
  body: (f, v, { opts, set, pv, payload }) => {
    const rows = v.rows || [], gen = { trainId: v.trainId, firstNo: v.firstNo, firstOn: v.firstOn, count: v.count },
      again = (x: Partial<typeof gen>) => set({ ...x, rows: act.form('shift.many', { ...gen, ...x }).vals.rows }),
      cycle = store.state.trains[v.trainId].rule.cycle.kind;
    return [
      row(
        f('firstNo', { label: '首个班次号', onChange: (x) => again({ firstNo: x as string }) }),
        f('firstOn', { kind: 'date', label: '起始日期', min: store.today(), onChange: (x) => again({ firstOn: x as Day }) }),
        f('count', { kind: 'num', label: '班次数量', unit: '个', max: 24, onChange: (x) => again({ count: x as number }) })
      ),
      h('p', { class: 'cap ver-many' }, `${cycle === '手工' ? '该火车手工安排班次，先按每 20 个工作日一班排列' : '按火车的发布周期排列，遇休息日提前到工作日'}。修改以上任一项，将重新生成下方清单`),
      f('rows', {
        label: `班次清单，共 ${rows.length} 个`,
        note: '不需要的取消勾选。逐班调整只影响该班次',
        render: () => h('div', { class: 'ver-bt' }, rows.map((r, i) => {
          const put = (x: Partial<typeof r>) => set({ rows: rows.map((q, n) => (n === i ? { ...q, ...x } : q)) }),
            d = opts.dates[i], bad = pv.errors.filter((e) => e.field?.startsWith(`rows.${i}.`)),
            deep = bad.some((e) => !/\.(no|release)$/.test(e.field!));
          return h('div', { key: i, class: cx('ver-br', r.skip && 'off') },
            h('div', { class: 'ver-bh' },
              h(C.Check, { hide: true, label: `创建 ${r.no}`, checked: !r.skip, onChange: (on) => put({ skip: !on }) }),
              f(`rows.${i}.no`, { render: (p) => h('input', { id: p.id, class: 'in', value: r.no ?? '', disabled: !!r.skip, 'aria-label': '班次号', onInput: (e: { currentTarget: HTMLInputElement }) => put({ no: e.currentTarget.value }) }) }),
              f(`rows.${i}.release`, { render: (p) => h(C.Date, { ...p, value: r.release, min: store.today(), 'aria-label': '发布日', onChange: (x: Day | null) => put({ release: x ?? undefined }) }) }),
              h('span', { class: 'cap num' }, r.skip ? '不创建' : d ? `${day(d.seal)}封版${d.testFrom ? `，${say.range(d.testFrom, d.testTo!)}全量测试` : ''}` : '')
            ),
            !r.skip && h(Fold, { label: '部件、测试和修复预留', open: deep, children: [
              opts.components.length > 0 && h('div', { class: 'ver-bc' }, opts.components.map((k) => h(C.Check, {
                key: k.id,
                checked: !!r.components?.includes(k.id),
                label: k.name,
                onChange: (on) => put({ components: on ? [...(r.components || []), k.id] : r.components?.filter((x) => x !== k.id) })
              }))),
              h('div', { class: 'ver-rules' },
                small(r, put, 'testDays', '全量测试', '天'),
                small(r, put, 'testPd', '测试工作量', '人天'),
                h('div', { class: 'ver-q' },
                  h('span', null, h(C.Check, { checked: !!r.crowd, label: '众测', onChange: (on) => put({ crowd: on, crowdDays: on ? r.crowdDays || 3 : r.crowdDays }) })),
                  r.crowd ? h(C.Num, { value: r.crowdDays, onChange: (x) => put({ crowdDays: x }), unit: '天', 'aria-label': '众测天数' }) : h('span', { class: 'cap' }, '不安排')
                ),
                small(r, put, 'fixDays', '问题修复', '天'),
                small(r, put, 'lead', '封版前就绪', '天')
              ),
              bad.filter((e) => !/\.(no|release)$/.test(e.field!)).map((e) => h('p', { key: e.field, class: 'fd-e', role: 'alert' }, e.text))
            ] })
          );
        }))
      }),
      opts.components.length > 0 && rows.some((r) => !r.skip) && h('div', { class: 'ver-part' }, h(Fold, {
        label: '同时配置部件版本',
        open: rows.some((r) => r.vers?.length) || !!payload.vers,
        children: h(VersionGrid, {
          rows: rows.flatMap((r, i) => (r.skip ? [] : [{ id: String(i), no: r.no ?? '', sub: r.release ? day(r.release) : '', has: Object.fromEntries((r.components || []).map((id) => [id, { versionId: '' as const, no: '' }])) }])),
          comps: opts.components.map((k) => ({ ...k, project: store.state.components[k.id]?.project })),
          cells: Object.fromEntries(rows.flatMap((r, i) => (r.vers || []).map((c) => [cellKey(String(i), c.componentId!), c as Cell]))),
          said: Object.fromEntries(rows.flatMap((r, i) => (r.vers || []).map((c) => [cellKey(String(i), c.componentId!), versSay(c)]))),
          onChange: (part) => set({ rows: rows.map((r, i) => {
            const mine = Object.entries(part).flatMap(([k, c]) => (k.startsWith(`${i}|`) ? [[k.slice(k.indexOf('|') + 1), c] as const] : []));
            return mine.length ? { ...r, vers: [...(r.vers || []).filter((c) => !mine.some(([id]) => id === c.componentId)), ...mine.flatMap(([componentId, c]) => (c?.no ? [{ componentId, no: c.no, same: c.same, apart: c.apart }] : []))] } : r;
          }) })
        })
      })),
      pv.warnings.length > 0 && h('div', { class: 'im', role: 'status' }, pv.warnings.map((t) => h('div', { key: t, class: 'im-w' }, h(C.Mark, { t: 'warn' }), h('span', null, t))))
    ];
  }
});
form('shift.edit', {
  submit: '保存',
  lent: [...RULED, 'release', 'seal'],
  impact: shiftImpact,
  reasons: ['测试时间不足', '避开节假日', '等待云侧发布', '业务要求提前'],
  body: shiftBody<ValsOf<'shift.edit'>, OptsOf<'shift.edit'>>(
    (v) => store.state.shifts[v.shiftId].trainId,
    (_, v, { opts }) =>
      !v.reset
      && opts.own.length > 0
      && h('p', { class: 'team-hint', key: 'own' },
        '本班次的日期单独调整过。',
        h(C.Btn, { sm: true, onClick: () => U.open('shift.edit', { shiftId: v.shiftId, reset: true }) }, '恢复按规则计算')
      )

  )
});
form('shift.patch', {
  submit: '新增补丁班次',
  lent: ['lead'],
  impact: shiftImpact,
  after: added,
  body: shiftBody<ValsOf<'shift.patch'>, OptsOf<'shift.patch'>>(
    (v) => v.trainId,
    (f, v, { opts, set }) => [f('repairOf', {
      label: '修复班次',
      hint: (opts.bases.find((b) => b.id === v.repairOf) || { released: true }).released ? '' : '该班次尚未发布，补丁班次须排在其后',
      render: (p) => h(C.Select, {
        id: p.id,
        value: v.repairOf || '-',
        options: [...opts.bases.map((b) => ({ v: b.id, label: b.name })), { v: '-', label: '不关联班次，临时发布' }],
        onChange: (x) => {
          const id = x === '-' ? null : x;
          const n = id && act.form('shift.patch', { trainId: v.trainId, repairOf: id }).vals;
          set(n ? { repairOf: id, no: n.no, release: n.release, patchFor: n.patchFor } : { repairOf: null });
        }
      })
    }), v.repairOf && f('patchFor', {
      label: '补丁类型',
      hint: '已有返修由原开发继续，新增工作先添加交付内容并排入本班',
      render: () => h(C.Seg<string>, {
        label: '补丁类型',
        value: v.patchFor || '',
        options: ['原班不上车', '原班带缺陷', '发布后追加'].map((k) => ({ v: k, label: k })),
        onChange: (patchFor) => set({ patchFor: patchFor as typeof v.patchFor })
      })
    })]
  )
});

// ───── 部件版本 ─────
// 一个部件一行，不带的去掉勾。版本直接写，没定的空着；空着也能填提前几天
type MapRow = NonNullable<ValsOf<'version.map'>['rows']>[number];
/** off 只在抽屉里用：去掉勾的部件，填过的先留着，再勾上还在 */
type MapVals = ValsOf<'version.map'> & { off?: Record<Id, MapRow | undefined> };
form('version.map', {
  wide: true,
  wait: '修正左侧有误的部件版本后，将在此显示影响。',
  submit: (v) => {
    const rows: MapRow[] = v.rows || [];
    const n = rows.filter((r) => r.versionId || r.no || r.draft).length, was = (store.state.shifts[v.shiftId] || { maps: [] }).maps;
    if (
      n
      && rows.length === was.length
      && rows.every((r) => !r.no && !r.draft && was.some((m) => m.componentId === r.componentId && m.versionId === r.versionId))
    ) return '保存';
    return n ? `保存 ${n} 个部件版本` : '保存部件清单';
  },
  body: (f, v: MapVals, { opts, set, pv }) => {
    const rows: MapRow[] = v.rows || [],
      k = store.state.shifts[v.shiftId],
      t = store.state.trains[k.trainId],
      odd = pv.odd || [],
      usual = (opts.comps || []).map((x) => x.componentId),
      off = v.off || {};
    const ids = [...new Set([...usual, ...rows.flatMap((r) => r.componentId || []), ...Object.keys(off)])],
      extra = ids.filter((id) => !usual.includes(id)),
      info = (id: Id) => store.state.components[id];
    const put = (id: Id, part: Partial<MapRow>) => set({ rows: rows.map((r) => (r.componentId === id ? { ...r, ...part } : r)) }),
      ready = (id: Id) => pv.parts?.ready.find((x) => x.componentId === id)?.on;
    const flip = (id: Id, on: boolean) => {
      const { [id]: was, ...left } = off;
      set(
        on
          ? { rows: [...rows, was || { componentId: id, versionId: null, lead: null }], off: left }
          : { rows: rows.filter((r) => r.componentId !== id), off: { ...off, [id]: rows.find((r) => r.componentId === id) } }
      );
    };
    const days = (n: number) => [...new Set([0, 1, 2, 3, 4, 5, 7, 10, 15, n])].sort((a, b) => a - b);
    const line = (id: Id) => {
      const i = rows.findIndex((r) => r.componentId === id),
        r: MapRow | undefined = rows[i],
        base = opts.partLead?.[id] ?? opts.defaultLead ?? 0,
        lead = r ? r.lead ?? opts.defaultLead ?? 0 : 0;
      return h('div', { key: id, class: cx('ver-vr', !r && 'off', v.componentId === id && 'at') },
        h(C.Check, { hide: true, label: `包含：${info(id)?.name}`, checked: !!r, onChange: (on) => flip(id, on) }),
        h('div', { class: 'ver-vn' },
          h('b', { class: 'cut', ...U.tip(info(id)?.name) }, info(id)?.name),
          h('span', { class: 'cap cut' }, info(id)?.project)
        ),
        r
          ? f(`rows.${i}.no`, {
            render: (p) => h(C.VersionPick, {
              id: p.id,
              componentId: id,
              shiftId: v.shiftId,
              plan: true,
              value: { versionId: r.versionId, no: r.no, draft: r.draft },
              onChange: (x) => put(id, { versionId: null, no: undefined, srcId: undefined, draft: undefined, ...x })
            })
          })
          : h('span', { class: 'cap' }, '本班次不包含'),
        r
          ? h('div', null,
            h(C.Select, {
              value: String(lead),
              'aria-label': `封版前就绪天数：${info(id)?.name}`,
              onChange: (y) => put(id, { lead: +y === opts.defaultLead ? null : +y }),
              options: [...new Set([...days(lead), base])].sort((a, b) => a - b)
                .map((n) => ({ v: String(n), label: `${n ? `封版前 ${n} 个工作日` : '封版当天'}${n === base ? '（默认）' : ''}` }))
            }),
            ready(id) && h('div', { class: 'cap num' }, h(C.Live, { v: ready(id) }, day(ready(id))))
          )
          : h('span', null),
        r && h('div', { class: 'ver-v2' }, h(C.TwinNote, { componentId: id, versionId: r.versionId, no: r.no }))
      );
    };
    return [
      h('div', { class: 'ver-part' },
        h('h4', null,
          usual.length ? sp(`${t.name}的常用部件，共 ${usual.length} 个`) : '本班次的部件',
          h('small', null, usual.length ? '取消勾选即从本班次移除' : '该火车未设置常用部件，请在下方添加')
        ),
        ids.length > 0 && h('div', { class: 'ver-vt' },
          h('div', { class: 'ver-vr hd' }, h('span', null), h('span', null, '部件'), h('span', null, '版本'), h('span', null, '代码就绪截止日')),
          ids.map(line)
        )
      ),
      h('div', { class: 'ver-part' },
        h('h4', null, '添加其他部件'),
        h(C.PartPick, { onPick: (id) => flip(id, true), except: ids, trainId: t.id, placeholder: '搜索部件名称' }),
        extra.some((id) => rows.some((r) => r.componentId === id) && !(t.components || []).includes(id)) && h('p', { class: 'cap ver-ex' },
          sp(`仅添加到本班次。如后续班次均需使用，请在${t.name}页面加入常用部件。`)
        )
      ),
      pv.fill && pv.fill.length > 0 && h('div', { class: 'ver-part' },
        h('h4', null, sp(`保存后自动填写版本的任务，共 ${pv.fill.length} 项`), h('small', null, '这些任务的部件版本为空，且只用于使用该版本的班次')),
        pv.fill.slice(0, 20).map((t) => h('div', { key: t.id, class: 'cap' }, sp(`${t.name}：${t.text}`))),
        pv.fill.length > 20 && h('div', { class: 'cap' }, sp(`另有 ${pv.fill.length - 20} 项`))
      ),
      odd.length > 0 && h('div', { class: 'ver-part' }, f('retask', {
        label: sp(`仍使用其他版本的任务，共 ${odd.length} 项`),
        note: '可能是有意保留的，默认不改。勾选后，部件版本改为本班版本，计划、人员和投入不变',
        render: () => h('div', null,
          odd.length > 1 && h(C.Btn, {
            sm: true,
            onClick: () => set({ retask: odd.every((t) => v.retask?.includes(t.id)) ? [] : odd.map((t) => t.id) })
          }, odd.every((t) => v.retask?.includes(t.id)) ? '取消全选' : '全选'),
          odd.map((t) => h(C.Check, {
            key: t.id,
            label: t.name,
            sub: t.text,
            checked: !!v.retask?.includes(t.id),
            onChange: (on: boolean) => set({ retask: on ? [...v.retask || [], t.id] : (v.retask || []).filter((i) => i !== t.id) })
          }))
        )
      })),
    ];
  },
  impact: (pv, v) => {
    const was = Object.fromEntries(q.shift(v.shiftId)!.comps.map((c) => [c.componentId, c.codeBy])),
      x: Partial<NonNullable<typeof pv.parts>> = pv.parts || {},
      P = (r: { componentId: Id; versionId?: Id | null; no?: string | null }) => h(C.Part, {
        id: r.componentId,
        versionId: r.versionId,
        no: r.no
      });
    return [
      {
        title: '代码就绪截止日',
        rows: (x.ready || []).map((r) => ({
          name: h('div', null,
            P(r),
            h('div', null,
              h(C.Diff, { from: was[r.componentId] && was[r.componentId] !== r.on ? day(was[r.componentId]) : undefined, to: day(r.on) })
            )
          )
        }))
      },
      { title: '与其他班次共用', rows: (x.shared || []).map((r) => ({ name: h('div', null, P(r), h('div', { class: 'cap' }, r.text)) })) },
      { title: '不受影响', rows: x.keep && x.keep.length ? [{ name: x.keep.join('、') }] : [] },
      { title: '后续事项', rows: x.next && NotFound() === '' ? [{ name: '可在“部件版本”页按已选版本查询 DevOps，核对是否有遗漏的需求。确认后才会引入' }] : [] },
    ];
  },
  // 同一列后面还有没选版本的班次，接着选
});

/** 几个号下面各有哪些单据，放在一起比。只查看，不登记也不引入 */
const Compare = ({ componentId, nos }: { componentId: Id; nos: string[] }) => {
  const [got, set] = useState<{ busy?: boolean; wrong?: string; key?: string; rows?: { no: string; ids: string[]; text: string }[] }>({}), key = nos.join('\n');
  const look = async () => {
    set({ busy: true });
    try {
      const pull = await ask.versions({ refs: nos.map((no) => ({ componentId, compText: store.state.components[componentId].name, no })) });
      const all = [...pull.sr.values(), ...pull.ar.values()];
      set({
        key,
        rows: nos.map((no) => {
          const hit = all.filter((x) => x.ver === no);
          return { no, ids: hit.map((x) => x.no), text: hit.length ? `${hit.length} 条单据：${say.join(hit.map((x) => `${x.no} ${x.name}`), 4)}` : '未查到单据' };
        })
      });
    } catch (e) {
      set({ wrong: lookTrouble(e as Error).text });
    }
  };
  if (!nos.length || !source.linked().on || !source.caps().按版本查) return null;
  return h('div', { class: 'ver-part' },
    h('div', { class: 'r wrap' },
      h(C.Btn, { sm: true, busy: got.busy, onClick: look }, `核对 ${nos.join('、')} 的单据`),
      h('span', { class: 'cap' }, got.wrong || '从 DevOps 查询，仅供核对，不会引入')
    ),
    got.key === key && got.rows?.map((x) => h('p', { key: x.no, class: 'cap' }, h('b', { class: 'code' }, x.no), sp(`　${x.text}`)))
  );
};
form('ver.settle', {
  wide: true,
  liveOpts: true,
  wait: '选择版本后，将在此显示影响。',
  submit: (v, { opts }) => (v.none ? '解除关联' : opts.draft ? '确定正式版本' : '更正版本'),
  reasons: ['DevOps 中的版本号有变化', '原先选择有误', '计划调整'],
  body: (f, v, { opts, set }) => {
    const chosen = v.versionId ? store.state.versions[v.versionId]?.no : v.no, n = opts.shared.length;
    return [
      !v.none && f('versionId', {
        label: opts.draft ? '正式版本号' : '更正为',
        note: opts.guess ? sp(`规划时预计 ${opts.guess}，请以 DevOps 中的单据为准`) : undefined,
        render: (p) => h(C.VersionPick, {
          id: p.id, bad: p.bad, real: true, componentId: v.componentId, shiftId: v.shiftId, value: { versionId: v.versionId, no: v.no },
          onChange: (x) => set({ versionId: null, no: null, srcId: null, ...x })
        })
      }),
      !v.none && h(Compare, { componentId: v.componentId, nos: [...new Set([opts.guess, chosen].flatMap((x) => x || []))] }),
      n > 1 && f('all', {
        label: '调整范围',
        render: () => h(C.Seg, {
          'aria-label': '调整范围',
          value: v.all ? 'all' : 'one',
          onChange: (x) => set({ all: x === 'all' }),
          options: [
            { v: 'all', label: sp(opts.draft && !v.none ? `原规划，共用的 ${n} 个班次一起更新` : `共用的 ${n} 个班次`) },
            { v: 'one', label: '仅本班次' }
          ]
        })
      }),
      h('div', { class: 'ver-part' },
        h('h4', null, sp(n > 1 ? `共用该版本的班次，共 ${n} 个` : '使用该版本的班次')),
        opts.shared.map((k) => h('div', { key: k.id, class: 'cap' }, sp(`${k.name}：${k.text}${v.all || k.mine ? '' : '，保持不变'}`)))
      ),
      opts.tasks.length > 0 && h('div', { class: 'ver-part' },
        h('h4', null, sp(`同步更新部件版本的任务，共 ${opts.tasks.length} 项`), h('small', null, '计划、人员和投入不变')),
        opts.tasks.slice(0, 20).map((t) => h('div', { key: t.id, class: 'cap' }, sp(`${t.name}：${t.text}`))),
        opts.tasks.length > 20 && h('div', { class: 'cap' }, sp(`另有 ${opts.tasks.length - 20} 项`))
      ),
      opts.stay.length > 0 && h('div', { class: 'ver-part' },
        h('h4', null, sp(`部件版本不变的任务，共 ${opts.stay.length} 项`)),
        opts.stay.map((t) => h('div', { key: t.id, class: 'cap' }, sp(`${t.name}：${t.text}`)))
      ),
      h('div', { class: 'ver-part' }, h(C.Check, {
        checked: !!v.none,
        label: '解除关联，版本恢复为待选择',
        onChange: (on: boolean) => set({ none: on, versionId: null, no: null, srcId: null })
      }))
    ];
  }
});

// ───── 排期、改计划 ─────
type PlanVals = ValsOf<'plan.set'>;
type PlanOpts = OptsOf<'plan.set'>;
type Moves = PlanVals['items'];
/** 能选的一班，和选了它会怎样 */
type Choice = PlanOpts['byTarget'][string][number];
const opt = (s: { id: Id; short: string; release: Day }) => ({ v: s.id, label: `${s.short}（${day(s.release)}发布）` });
// 每班选了会怎样由 core 逐班重算给出（hint）
interface ShiftsProps { id: string; at: Id | null; t: PlanTarget; shifts: Choice[]; set: SetVals }
const Shifts = ({ id, at, t, shifts, set }: ShiftsProps) => {
  return h('div', null,
    h(C.ShiftPick, {
      id,
      value: at ?? undefined,
      onChange: (x) => set({ items: [{ targetId: t.id, shiftId: x }] }),
      groups: U.as.shifts({ [t.trainId]: shifts }, (s) => ({ text: s.brief || s.hint }))
    }),
    t.plan && h(
      'button',
      {
        type: 'button',
        class: 'go ver-back',
        'aria-pressed': at === null,
        onClick: () => set({ items: [{ targetId: t.id, shiftId: null }] })
      },
      at === null ? '保存后恢复为“未排期”' : '取消排期'
    )
  );
};
// 几个一起排：每行说清排到哪一班、为什么是它、还差什么；现在排不了的列在下面
interface ManyProps { f: Put; v: PlanVals; opts: PlanOpts; set: SetVals; given: Asked[]; ids: Id[]; T: (id: Id) => PlanTarget | undefined }
/** 打开抽屉时带来的几个，班次可以没定 */
type Asked = { targetId: Id; shiftId?: Id | null };
const Many = ({ f, v, opts, set, given, ids, T }: ManyProps) => {
  const init: Moves = useMemo(() => act.form('plan.set', { items: given }).vals.items, []),
    cur = (id: Id) => v.items.find((i) => i.targetId === id),
    rest = (id: Id) => (opts.rest || []).find((x) => x.targetId === id),
    was = (id: Id) => (init.find((i) => i.targetId === id) || rest(id))?.shiftId;
  const put = (id: Id, shiftId?: Id | null) => set({ items: ids.flatMap((x) => (x === id ? { targetId: id, shiftId } : cur(x) || [])) }),
    no = opts.cannot || [];
  return h('div', null,
    h('div', { class: 'ver-ps' },
      ids.map((id) => {
        const t = T(id), i = cur(id);
        if (!t) return null;
        const hit = i && opts.byTarget[id].find((x) => x.id === i.shiftId),
          why = rest(id) ? rest(id)!.text
            : i && i.shiftId === was(id) ? opts.why[id]
            : t.expect ? `产品期望 ${t.expect.short || day(t.expect.date)}`
            : t.oldExpect?.text ?? '产品未设置期望';
        return f('items.' + id, {
          render: () => h('div', { class: cx('ver-p', !i && 'off') },
            h(C.Check, {
              hide: true,
              label: `选择：${t.name}`,
              checked: !!i,
              onChange: (on) => (on ? put(id, was(id)) : set({ items: v.items.filter((x) => x.targetId !== id) }))
            }),
            h('div', null,
              h('div', { class: 'r' }, h('i', { class: 'sw', 'data-t': t.color }), h('b', { class: 'cut', ...U.tip(t.name) }, t.shortName)),
              h('div', { class: 'cap' }, why)
            ),
            i
              ? h('div', null,
                h(C.Select, {
                  sm: true,
                  value: i.shiftId ?? undefined,
                  hint: '请选择班次',
                  'aria-label': `目标班次：${t.name}`,
                  onChange: (x) => put(id, x),
                  options: opts.byTarget[id].map(opt)
                }),
                hit && h('div', { class: cx('cap', hit.tone === 'bad' ? 't-bad' : hit.tone === 'warn' && 't-warn') }, hit.hint)
              )
              : h('span', { class: 'cap' }, t.plan ? '不调整' : '本次不排期')
          )
        });
      })
    ),
    no.length > 0 && h('div', { class: 'ver-part' },
      h('h4', null, '暂不能排期', h('span', { class: 'cap num' }, no.length)),
      h('ul', { class: 'ver-no2' }, no.map((x) => h('li', { key: x.targetId }, h('b', null, x.name), h('span', { class: 'mut' }, x.text))))
    )
  );
};
const planned = (v: PlanVals): GroupRow[] => {
  const all = q.plan({}).rows.flatMap((r) => r.targets);
  return v.items.flatMap((i) => {
    const t = i.shiftId && all.find((x) => x.id === i.targetId);
    return t ? [{ name: t.shortName, to: `计划 ${store.state.shifts[i.shiftId!].no}`, note: t.lack }] : [];
  });
};
const room = (v: PlanVals) => {
  const a = q.room({ items: v.items });
  return a.filter((k) => k.count[0] !== k.count[1] || v.items.some((i) => i.shiftId === k.shiftId));
};
const ROUGH = '组长尚未确定日期，按初步估算预填'; // 从首页带着班次进来的
form('plan.set', {
  wide: true,
  reasons: ['等待云侧接口', '人力不足', '未在封版前完成', '已与产品协商延后'],
  wait: '调整目标班次后，将在此显示影响。',
  submit: (v, { pv }) => (
    !v.items.length ? '排期'
      : pv.errors.some((e) => e.field === 'items') ? '调整计划'
      : v.items.length > 1 ? `排期 ${v.items.length} 个目标`
      : v.items.length === 1 && v.items[0].shiftId === null ? '取消排期'
      : v.items.length === 1 && v.items[0].shiftId && store.state.targets[v.items[0].targetId]?.plan === v.items[0].shiftId
        ? `确认仍为 ${store.state.shifts[v.items[0].shiftId].no}`
      : v.items.length === 1 && v.items[0].shiftId
        ? `${store.state.targets[v.items[0].targetId]?.plan ? '调整为' : '排期至'} ${store.state.shifts[v.items[0].shiftId].no}`
      : '排期'
  ),
  impact: (pv, v) => [
    {
      title: '相关班次的人力情况',
      rows: room(v).map((k) => ({
        name: k.name,
        sub: k.count[0] === k.count[1] ? `${k.count[1]} 个目标` : `${k.count[0]} → ${k.count[1]} 个目标`,
        to: h(C.Status, { text: k.text, tone: k.tone, wrap: true }),
        note: k.groups.filter((x) => x.tone === 'bad' || x.tone === 'warn').map((x) => x.text).join('；')
      }))
    },
    ...(
      v.items.length > 1
        ? [
          { title: '排期结果', rows: planned(v) },
          ...U.impactGroups(
            pv.impact && {
              ...pv.impact,
              targets: pv.impact.targets.filter((t) => !v.items.some((i) => i.targetId === t.id))
            }
          )
        ]
        : U.impactGroups(pv.impact)
    )
  ],
  body: (f, v, { opts, set, payload }) => {
    const no = (opts.cannot || []).map((x) => x.targetId),
      given = payload.items as Asked[],
      ids = given.map((i) => i.targetId).filter((id) => !no.includes(id)),
      d = q.plan({}),
      all = d.rows.flatMap((r) => r.targets),
      T = (id: Id) => all.find((t) => t.id === id);
    const rest = (opts.rest || []).length;
    // 刚请过组里提前、还没回的，先说这个：回了可能就不用往后排
    const top = (opts.asked || []).map(
      (a) => h(C.Note, { key: a.taskId, action: h(C.Btn, { sm: true, onClick: U.close }, '暂不排期') }, a.text)
    );
    // 几个里只剩一个归我排、又没先勾好的，照样走下面那种，让人自己勾
    if (ids.length === 1 && !rest) {
      const t = T(ids[0]);
      if (!t) return null;
      const why = opts.why[t.id] || (opts.rough ? ROUGH : ''), shifts = opts.byTarget[t.id], same = shifts[0]?.same;
      return [
        top,
        f('items', {
          label: '目标班次',
          note: [(why === ROUGH || /^部件版本/.test(why)) && why, same && !(/^部件版本/.test(why) && why.includes(same)) && same]
            .filter(Boolean)
            .join('；')
            || '按当前人力估算各班次的按期情况',
          render: (p) => h(Shifts, { id: p.id, at: v.items[0].shiftId, t, set, shifts })
        })
      ];
    }
    // items 在这里登记：一条没勾时右边是灰字，不一开就标红
    return [
      top,
      f('items', {
        label: '目标班次',
        note: rest >= ids.length ? '以下目标的日期尚未确定，请按需勾选'
          : rest ? '已默认勾选日期明确的目标，其他目标可按需勾选'
          : opts.rough ? `${ROUGH}。不需要排期的可取消勾选`
          : '已填入建议班次，不需要排期的可取消勾选',
        render: () => h(Many, { f, v, opts, set, given, ids, T })
      })
    ];
  },
});

// 排序：拖，或者选中以后按上下键
function Order({ value, onChange }: { value: Id[]; onChange: (order: Id[]) => void }) {
  const { by, ids } = trainOrder(),
    list = value.filter((id) => ids.includes(id)),
    box = useRef<HTMLOListElement>(null),
    /** 挪完以后焦点回到哪一条的哪个按钮 */
    hold = useRef<[id: Id, sel: string] | null>(null),
    [drag, setDrag] = useState<{ id: Id; at: number | null } | null>(null),
    [said, say] = useState('');
  const start = useRef(list), was = start.current, touched = useRef<Id[]>([]);
  const put = (next: Id[], id: Id) => {
    const q = next.slice();
    touched.current = [...touched.current.filter((x) => x !== id), id];
    onChange(value.map((x) => (list.includes(x) ? q.shift()! : x)));
    say(`${by[id].name}，第 ${next.indexOf(id) + 1} 位`);
  };
  const move = (id: Id, to: number, sel: string) => {
    const next = list.filter((x) => x !== id);
    next.splice(Math.max(0, Math.min(list.length - 1, to)), 0, id);
    hold.current = [id, sel];
    put(next, id);
  };
  useLayoutEffect(() => {
    if (!hold.current) return;
    const [id, sel] = hold.current;
    hold.current = null;
    const el = box.current!.querySelector<HTMLElement>(`[data-id="${id}"] ${sel}`);
    if (el) {
      el.focus();
      el.closest('li')!.scrollIntoView({ block: 'nearest' });
    }
  });
  const over = (e: DragEvent) => {
    if (!drag) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'move';
    const li = (e.target as Element).closest('li');
    if (!li) return;
    const r = li.getBoundingClientRect(), i = list.filter((x) => x !== drag.id).indexOf(li.dataset.id!);
    if (li.dataset.id !== drag.id) {
      const at = i + (e.clientY > r.top + r.height / 2 ? 1 : 0);
      if (at !== drag.at) setDrag({ ...drag, at });
    }
  };
  const shown = drag && drag.at != null
    ? (() => {
      const n = list.filter((x) => x !== drag.id);
      n.splice(drag.at!, 0, drag.id);
      return n;
    })()
    : list;
  return h('div', null,
    h(
      'ol',
      {
        class: cx('ver-o', drag && 'on'),
        ref: box,
        onDragEnter: (e: DragEvent) => drag && e.preventDefault(),
        onDragOver: over,
        onDrop: (e: DragEvent) => {
          e.preventDefault();
          if (drag && drag.at != null) {
            const n = shown;
            setDrag(null);
            put(n, drag.id);
          }
        }
      },
      shown.map((id, i) => {
        const r = by[id], w = was.indexOf(id), moved = !drag && touched.current.includes(id) && w !== i;
        return h(
          'li',
          {
            key: id,
            'data-id': id,
            draggable: true,
            class: cx(drag && drag.id === id && 'drag', moved && 'moved'),
            onDragStart: (e: DragEvent) => {
              e.dataTransfer!.effectAllowed = 'move';
              e.dataTransfer!.setData('text/plain', id);
              setDrag({ id, at: null });
            },
            onDragEnd: () => setDrag(null)
          },
          h(
            'button',
            {
              type: 'button',
              class: 'ver-grip',
              'aria-label': `${r.name}，第 ${i + 1} 位，按上下键移动`,
              onKeyDown: (e: KeyboardEvent) => {
                const to: Record<string, number> = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: list.length - 1 }, d = to[e.key];
                if (d === undefined) return;
                e.preventDefault();
                if (d >= 0 && d < list.length) move(id, d, '.ver-grip');
              }
            },
            h('i', null)
          ),
          h('b', { class: 'num' }, i + 1),
          h('div', { class: 'ver-on' },
            h('span', { class: 'cut' }, r.name),
            h('span', { class: 'cap' }, r.rrText, moved && `，原第 ${w + 1} 位`)
          ),
          h(C.Status, { text: r.fit.word, tone: r.fit.tone }),
          h('span', { class: 'ver-ud' },
            h(
              'button',
              {
                type: 'button',
                class: 'icon-btn sm to1',
                'aria-label': `移至最前：${r.name}`,
                'data-tip': '移至最前',
                disabled: !i,
                onClick: () => move(id, 0, '.to1')
              },
              icon('arrow')
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'icon-btn sm up',
                'aria-label': `上移：${r.name}`,
                'data-tip': '上移',
                disabled: !i,
                onClick: () => move(id, i - 1, '.up')
              },
              icon('down', 14)
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'icon-btn sm dn',
                'aria-label': `下移：${r.name}`,
                'data-tip': '下移',
                disabled: i === list.length - 1,
                onClick: () => move(id, i + 1, '.dn')
              },
              icon('down', 14)
            )
          )
        );
      })
    ),
    h('span', { class: 'vh', role: 'status' }, said)
  );
}
form('plan.order', {
  wide: true,
  list: true,
  submit: '保存顺序',
  body: (f, v) => f('order', {
    label: '优先顺序',
    note: '排在前面的需求优先安排人力。可拖动调整，或选中左侧手柄后按上下键',
    render: (p) => h(Order, { value: v.order, onChange: p.onChange })
  })
});

// ───── 记合入 ─────
interface PickProps { on: boolean; onChange: (on: boolean) => void; name: string; sub?: string }
const Pick = ({ on, onChange, name, sub }: PickProps) => h('div', { class: 'ver-pk' },
  h('label', null,
    h('input', { type: 'checkbox', class: 'ck', checked: on, onChange: (e) => onChange(e.currentTarget.checked) }),
    h('span', null, h('b', null, name), sub && h('small', null, sub))
  )
);
const left = (r: { step: { word: string }; open: string[] }) =>
  `${r.step.word}${r.open.length ? `；未完成：${r.open.slice(0, 2).join('、')}${r.open.length > 2 ? `等 ${r.open.length} 项任务` : ''}` : ''}`;
const toggle = (list: Id[], id: Id, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
form('target.merge', {
  list: true,
  local: true,
  wait: '选择交付目标后，将在此显示影响。',
  submit: (v) => (v.undo ? '撤销合入登记' : `登记合入（${v.targetIds.length} 个）`),
  // 一次给了几个目标的，也逐个勾，写明各自还差什么；只有一个的不用选
  body: (f, v, { opts, set, payload }) =>
    opts.rows && f('targetIds', {
      label: '代码已全部合入的交付目标',
      note: payload.shiftId ? '任务均已完成的目标已默认勾选' : '仅登记其中几个时，请取消其余勾选',
      render: () => h('div', { class: 'opts' },
        opts.rows.map((t) => h(Pick, {
          key: t.id,
          on: v.targetIds.includes(t.id),
          onChange: (on) => set({ targetIds: toggle(v.targetIds, t.id, on) }),
          name: t.name,
          sub: [left(t), t.note].filter(Boolean).join('；')
        }))
      )
    }),
});

// ───── 定上车：这一班带哪些，不带的去哪一班，一次定完 ─────
type BoardOpts = OptsOf<'shift.board'>;
type BoardVals = ValsOf<'shift.board'>;
type Deck = BoardVals['items'][number];
type DeckRow = BoardOpts['rows'][number];
type PutDeck = (r: DeckRow, part: Partial<Deck>) => void;
const HOW: [how: NonNullable<Deck['how']>, label: string][] = [['上车', '上车'], ['不上', '本班不上车'], ['先不定', '暂不确定']];
const Pick3 = ({ r, i, put }: { r: DeckRow; i: Deck; put: PutDeck }) => {
  const nm = 'sl-' + r.id;
  return h('div', { class: 'ver-3', role: 'radiogroup', 'aria-label': `上车安排：${r.content}` },
    HOW.map(([v, label]) => {
      const no = v === '上车' && !r.can.ok;
      return h('label', { key: v, class: cx('k' + HOW.findIndex((x) => x[0] === v), no && 'off'), ...(no ? U.tip(r.can.reason) : {}) },
        h('input', { type: 'radio', name: nm, checked: i.how === v, disabled: no, onChange: () => put(r, { how: v }) }),
        h('span', null, label)
      );
    })
  );
};
// 没上的，计划默认不动：下一候选只是建议，要改得自己点“计划改到”。整句是底座给的，下拉里写过的前半句不再说
// after：本来就排在后面的班，不上也不用改
const plan = (r: DeckRow) => store.state.shifts[store.state.targets[r.id].plan ?? ''];
const after = (r: DeckRow) => r.nexts.some((s) => s.id === plan(r)?.id);
const tail = (r: DeckRow) => (after(r) ? `当前计划已为 ${plan(r).no}，无需调整` : r.stay.replace(/^暂不调整计划，/, ''));
const Seal = ({ v, set, opts }: { v: BoardVals; set: SetVals; opts: BoardOpts }) => {
  const all = [...opts.rows, ...opts.more],
    at = (id: Id) => v.items.find((i) => i.targetId === id),
    put: PutDeck = (r, part) => set({ items: v.items.map((i) => (i.targetId === r.id ? { ...i, ...part } : i)) });
  const on = all.filter((r) => at(r.id)), plus = opts.more.filter((r) => !at(r.id)), extra = (r: DeckRow) => !opts.rows.includes(r);
  const Row = (r: DeckRow) => {
    const i = at(r.id)!, hit = i.how === '不上' && r.nexts.find((s) => s.id === i.nextId);
    return h('div', { key: r.id, class: cx('ver-sl', { 上车: 'on', 不上: 'no', 先不定: '' }[i.how || '先不定']) },
      h('div', { class: 'ver-sn' },
        h('b', null, r.content),
        extra(r) && h(C.IconBtn, { icon: 'x', sm: true, label: '移除', onClick: () => set({ items: v.items.filter((x) => x !== i) }) }),
        h('small', null, [r.extra && '原计划不在本班', left(r)].filter(Boolean).join('，'))
      ),
      h(Pick3, { r, i, put }),
      !r.can.ok
        ? h('div', { class: 'ver-s2' }, h('span', { class: 't-warn' }, r.can.reason), r.act && h(C.Act, { act: r.act, sm: true }))
        : i.how === '上车' && r.note && h('div', { class: 'ver-s2' }, h('span', { class: 't-warn' }, r.note)),
      i.how === '不上' && h('div', { class: 'ver-s2' },
        h('span', { class: cx('cap', hit && (hit.tone === 'bad' ? 't-bad' : hit.tone === 'warn' && 't-warn')) }, hit ? hit.hint : tail(r)),
        h(C.Select, {
          sm: true,
          value: i.nextId || '-',
          'aria-label': `计划：${r.content}`,
          onChange: (x) => put(r, { nextId: x === '-' ? null : x }),
          options: [
            { v: '-', label: '暂不调整计划' },
            ...r.nexts.filter((s) => s.id !== plan(r)?.id).map((s) => ({ v: s.id, label: `调整至 ${s.short}（${day(s.release)}发布）` }))
          ]
        })
      )
    );
  };
  const box = (title: Kids, list: DeckRow[], side?: Kids) =>
    list.length > 0 && h('div', { class: 'ver-part', key: typeof title === 'string' ? title : 'a' },
      h('h4', null, title, h('span', { class: 'cap num' }, list.length), h('span', { class: 'sp' }), side),
      h('div', { class: 'opts' }, list.map(Row))
    );
  const k = opts.bulk,
    done = k && k.items.every((x) => {
      const i = at(x.targetId);
      return !i || (i.how === x.how && i.nextId === x.nextId);
    });
  return h('div', null,
    box(h(C.Terms, { text: '代码已合入' }), on.filter((r) => r.merged)),
    ...([['合入待确认', true], ['开发未完成', false]] as const)
      .map(([w, done0]) => ({ w, l: on.filter((r) => !r.merged && r.done === done0) }))
      .filter((x) => x.l.length)
      .map(({ w, l }, n) => box(
        w, l,
        n === 0
          && k
          && h(
            'button',
            {
              type: 'button',
              class: 'pick',
              'aria-pressed': !!done,
              onClick: () => set({ items: v.items.map((i) => k.items.find((x) => x.targetId === i.targetId) || i) })
            },
            k.text
          )
      )),
    plus.length > 0 && h('div', { class: 'ver-plus' },
      h(C.Select, {
        sm: true,
        value: '',
        hint: '添加后续班次中代码已合入的目标',
        'aria-label': '添加交付目标',
        options: plus.map((r) => ({ v: r.id, label: r.name })),
        onChange: (id) => {
          const r = plus.find((x) => x.id === id)!;
          set({ items: [...v.items, { targetId: id, how: r.can.ok ? '上车' : '先不定', nextId: null }] });
        }
      })
    )
  );
};
form('shift.board', {
  wide: true,
  local: true,
  reasons: ['代码未合入', '等待云侧接口', '本班暂不纳入'],
  wait: '选择各交付目标的上车安排后，将在此显示影响。',
  submit: (v) => {
    const n = v.items.filter((i) => i.how !== '先不定').length;
    return !n ? '确认上车' : n === v.items.length ? `确认 ${n} 个目标的安排` : `先确认 ${n} 个目标的安排`;
  },
  body: (f, v, { opts, set }) => f('items', { render: () => h(Seal, { v, set, opts }) }),
  impact: (pv, v, { opts }) => {
    const all = [...opts.rows, ...opts.more],
      R = (id: Id) => all.find((r) => r.id === id)!,
      of = (fn: (i: Deck) => boolean) => v.items.filter(fn).map((i) => R(i.targetId)),
      names = (l: DeckRow[]) => l.map((r) => r.content).join('、');
    const on = of((i) => i.how === '上车'),
      off = v.items.filter((i) => i.how === '不上'),
      later = of((i) => i.how === '先不定'),
      fresh = on.filter((r) => !r.merged);
    const key = (i: Deck) => i.nextId || tail(R(i.targetId)),
      to = [...new Set(off.map(key))].map((x) => {
        const l = off.filter((i) => key(i) === x), id = l[0].nextId;
        return {
          name: id ? `本班不上车，计划调整为 ${store.state.shifts[id].no}` : '本班不上车，暂不调整计划',
          to: `${l.length} 个`,
          note: names(l.map((i) => R(i.targetId))) + (id ? '' : `。${x}`)
        };
      });
    const why = off.length > 0
      && !(v.reason || '').trim()
      && {
        name: '原因待填写',
        to: h(
          'button',
          {
            type: 'button',
            class: 'pick',
            onClick: () => {
              const el = document.querySelector<HTMLElement>('dialog [id$="-reason"]')!;
              el.scrollIntoView({ block: 'center' });
              el.focus({ preventScroll: true });
            }
          },
          '填写原因'
        )
      };
    return [
      {
        title: '本班安排',
        rows: [
          why,
          on.length > 0 && {
            name: '上车',
            to: `${on.length} 个`,
            note: names(on) + (!fresh.length ? '' : fresh.length < on.length ? `。其中 ${fresh.length} 个将同时登记代码已合入` : `。将同时登记代码已合入`)
          },
          ...to,
          later.length > 0 && { name: '暂不确定', to: `${later.length} 个`, note: `${names(later)}。保留在工作台待办中，可稍后确认` }
        ].flatMap((x) => (x ? [x] : []))
      },
      ...U.impactGroups(pv.impact).filter((x) => !/^交付/.test(x.title))
    ];
  },
});
form('shift.release', {
  submit: '确认发布',
  local: true,
  impact: (pv, v, { opts }) => [
    {
      title: '需求交付情况',
      rows: opts.demands
        ? opts.demands.map((d) => ({ name: d.name, to: d.text }))
        : (pv.changes || []).filter((t) => !/^(已交付|未上车的|未完成的)/.test(t) && t.includes('：')).map(
          (t) => ({ name: t.split('：')[0], to: t.split('：').slice(1).join('：') })
        )
    }
  ],
  reasons: ['灰度延后', '应用商店审核延迟', '修复严重问题', '提前具备发布条件'],
  body: (f, v, { opts }) => {
    const o = opts,
      short = (t: { name: string }) => t.name.replace(/ · [^·]*$/, ''),
      box = <T extends { id: Id }>(title: string, list: T[], tone: string, text: (t: T) => Kids, empty?: string) =>
        (list.length || empty) && h('div', { class: 'ver-rl' },
          h('div', { class: 'r' }, h(C.Mark, { t: tone }), h('b', null, title), h('span', { class: 'cap num' }, list.length || '')),
          list.length ? h('ul', null, list.map((t) => h('li', { key: t.id }, text(t)))) : h('p', { class: 'mut' }, empty)
        );
    return [
      f('on', { kind: 'date', label: '实际发布日期', max: store.today() }),
      !(o.on.length === 1 && !o.off.length && !o.open.length) && h('div', { class: 'ver-rls' },
        box('本次交付', o.on, 'done', short, '暂无确认上车的交付目标，本次发布不含交付内容。'),
        box('发布后，在全部火车完成交付', o.full, 'ok', (t) => (t.name === t.demand ? t.name : `${t.demand} · ${t.name}`)),
        box('未上车，不计入本次发布', o.off, 'late', short),
        box('未完成任务，发布后继续占用人力', o.open, 'open', (t) => [t.name, h('span', { class: 'cap' }, `　${t.owner || ''}`)])
      ),
      h(Fold, {
        key: 'result',
        label: '发布结果（选填，发布后也可补填）',
        open: v.defects != null || v.testPd != null,
        children: Result(f)
      })
    ];
  },
});

// ───── 停用、批量迁移：先统一选去哪一班，再逐条改 ─────
type MoveKind = 'train.stop' | 'target.migrate';
type MoveItem = ValsOf<MoveKind>['items'][number];
const move = (stop: boolean): FormDef<ValsOf<MoveKind>, OptsOf<MoveKind>> => ({
  wide: true,
  liveOpts: true,
  reasons: stop ? ['用户量减少，合并到主线', '产品停止演进', '与其他火车合并'] : ['合并到主线发布', '当前火车人力不足'],
  wait: '完成左侧设置后，将在此显示影响。',
  // 每个目标换到哪一班，下面“交付”里一条一行；这里只留合起来的几句：几个要重新确认期望、哪些代码要重新合入
  impact: (pv) => [
    { title: '变更内容', rows: pv.changes.filter((t) => !/：计划由 |→/.test(t)).map((name) => ({ name })) },
    ...U.impactGroups(pv.impact)
  ],
  submit: (v) => {
    const n = v.items.filter((i) => i.how === '迁移').length,
      w = v.items.filter((i) => i.how === '撤出').length,
      t = [n && `迁移 ${n} 个`, w && `撤出 ${w} 个`].filter(Boolean).join('、');
    return stop ? (t ? `停用并${t}` : '停用') : t || '批量迁移';
  },
  body: (f, v, { opts, set }) => {
    const d = q.migration({ trainId: v.trainId, toTrainId: v.toTrainId, toShiftId: v.toShiftId, items: v.items }),
      can = d.rows.filter((r) => r.can.迁移.ok),
      no = d.rows.filter((r) => !r.can.迁移.ok);
    const it = (id: Id) => v.items.find((i) => i.targetId === id);
    const value = {
      all: v.toShiftId || '-',
      off: can.filter((r) => r.how === '保留').map((r) => r.targetId),
      by: Object.fromEntries(
        can.filter((r) => r.how === '撤出' || (r.how === '迁移' && r.own)).map(
          (r) => [r.targetId, r.how === '撤出' ? '撤出' : it(r.targetId)?.shiftId || '-']
        )
      )
    };
    const change = (b: BatchValue) => {
      const all = !b.all || b.all === '-' || b.all === '撤出' ? null : b.all;
      set({
        toShiftId: all,
        items: v.items.map((i): MoveItem => {
          if (!can.some((r) => r.targetId === i.targetId)) return i;
          if (b.off?.includes(i.targetId)) return { targetId: i.targetId, how: '保留' };
          const x = (b.by || {})[i.targetId];
          return x === '撤出' ? { targetId: i.targetId, how: '撤出' }
            : x == null ? { targetId: i.targetId, how: '迁移' }
            : { targetId: i.targetId, how: '迁移', shiftId: x === '-' ? null : x };
        })
      });
    };
    const sub = (r: (typeof d.rows)[number]) => [r.target.plan ? r.target.plan.short : '未排期', r.target.step.word, r.spentText].join('，');
    return [
      !d.rows.length && h('p', { class: 'mut' }, '暂无未发布目标，停用后可直接归档。'),
      can.length > 0 && f('toTrainId', {
        label: '目标火车',
        render: (p) => h('span', { style: { width: '260px', display: 'block' } },
          h(C.Select, {
            id: p.id,
            value: v.toTrainId ?? undefined,
            options: opts.trains.map(
              (t) => ({ v: t.id, label: t.mine === false ? `${t.name}（${t.managersText ? `管理人：${t.managersText}` : '暂无管理人'}）` : t.name })
            ),
            onChange: (x) => {
              const n = act.form(stop ? 'train.stop' : 'target.migrate', { trainId: v.trainId, toTrainId: x }).vals;
              set({ toTrainId: x, toShiftId: n.toShiftId, items: n.items });
            }
          })
        )
      }),
      can.length > 0 && f('toShiftId', {
        label: '目标班次',
        note: '可统一设置，也可单独调整；取消勾选的目标保留在当前火车',
        hint: opts.hand || opts.why,
        render: () => h(C.Batch, {
          label: '统一设为',
          unit: '个目标',
          value,
          onChange: change,
          options: [
            { group: '迁移', items: [...d.shifts.map(opt), { v: '-', label: '迁移，班次待定' }] },
            { group: '不迁移', items: [{ v: '撤出', label: '撤出' }] }
          ],
          rows: can.map((r) => ({
            id: r.targetId,
            name: r.target.content,
            sub: h('span', null, sub(r), r.warn && h('span', { class: 't-warn' }, '；DevOps 中的部件版本也须调整')),
            offText: '保留在当前火车'
          }))
        })
      }),
      no.length > 0 && f('items', {
        label: '不可迁移',
        render: () => h('div', { class: 'opts' },
          no.map((r) => h('div', { class: 'ver-pk', key: r.targetId },
            h('div', null, h('b', null, r.target.content), h('small', null, `${sub(r)}；${r.can.迁移.reason}`)),
            h('span', { style: { width: '190px' } },
              r.can.撤出.ok
                ? h(C.Select, {
                  sm: true,
                  'aria-label': `处理方式：${r.target.content}`,
                  value: r.how,
                  onChange: (x) => set({ items: v.items.map((i) => (i.targetId === r.targetId ? { targetId: i.targetId, how: x } : i)) }),
                  options: [{ v: '保留', label: '保留，继续完成' }, { v: '撤出', label: '撤出' }]
                })
                : h('span', { class: 'cap' }, '保留，待发布')
            )
          ))
        )
      }),
    ];
  },
});
form('train.stop', move(true));
form('target.migrate', move(false));
