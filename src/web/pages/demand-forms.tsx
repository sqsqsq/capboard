// 需求这一组的抽屉：提需求、编辑需求、交付内容、交付期望、依赖。哪一页都能开。引入、刷新和核对在 import-forms.tsx。
import { mgrs } from '../../plan/act.ts';
import { say } from '../../plan/say.ts';
import { rrExample } from '../../plan/source.ts';
import type { Day, Demand, Id } from '../../plan/types.ts';
import { U } from '../ui/base.tsx';
import type { Kids } from '../ui/kit.tsx';
import { act, store } from '../ui/store.ts';
import '../ui/shell.tsx';
import './demand.tsx';
import { Extras } from './demand-more.tsx';
import { form, type OptsOf, type Put, type ValsOf } from './forms.ts';
import { goNew, Owner } from './import-forms.tsx';

const C = U.C, { h, icon, cx } = U;
const { useState } = U.hooks as typeof import('preact/hooks');
let seq = 0;
const useId = () => useState(() => `demand-${++seq}`)[0];
const S = () => store.state, uniq = <T,>(a: T[]) => [...new Set(a)];
const level4 = () => act.can('plan.set', { items: [] }).ok; // 能排期的（开发经理）
const flip = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
interface CheckRow { id: Id; name: string; sub?: Kids; on?: boolean; off?: boolean }
interface ChecksProps { value: Id[]; onChange: (value: Id[]) => void; rows: CheckRow[]; empty?: string }
const Checks = ({ value, onChange, rows, empty }: ChecksProps) => (
  rows.length
    ? h('div', { class: 'demand-cks' },
      rows.map((r) => h(C.Check, {
        key: r.id,
        label: r.name,
        sub: r.sub,
        checked: r.on || value.includes(r.id),
        disabled: r.off,
        onChange: () => onChange(flip(value, r.id))
      }))
    )
    : h('p', { class: 'mut' }, empty)
);

// ───── 期望班次：提需求、添加交付内容、设置交付期望都用这一个 ─────
// 点一班，或者“指定日期”；选中的那一班排不排得上写在下面，那一行一直留着位置
interface Wish { shiftId?: Id | null; date?: Day | null }
/** 期望里能选的一班。hint、tone、fitWord 是排不排得上，没算的没有 */
interface WishShift { id: Id; short: string; release: Day; tone?: string; hint?: string; fitWord?: string }
interface WantProps {
  id?: string;
  shifts: WishShift[];
  value: Wish;
  onChange: (wish: { shiftId: Id | null; date: Day | null }) => void;
  none?: string;
  label: string;
  min?: Day;
}
const Want = ({ id, shifts, value, onChange, none = '不指定', label, min }: WantProps) => {
  const nm = useId(),
    date = !value.shiftId && value.date,
    s = shifts.find((x) => x.id === value.shiftId),
    at = value.shiftId || (date ? 'date' : 'none');
  // 赶不赶得上直接写在每一班上；提需求时还没有任务，算不出，只写这一班排了多少
  const one = (k: string, main: string, sub?: string, tone = '', tip?: string, fit?: string) => h(
    'label',
    { key: k, class: 'demand-want-o', ...U.tip(tip) },
    h('input', {
      type: 'radio',
      name: nm,
      id: k === at ? id : undefined,
      checked: k === at,
      onChange: () => onChange(
        k === 'none' ? { shiftId: null, date: null }
          : k === 'date' ? { shiftId: null, date: (s || shifts[0])?.release || store.today() }
          : { shiftId: k, date: null }
      )
    }),
    h('span', null,
      h('b', { class: 'num' }, main, ['warn', 'bad', 'ok'].includes(tone) && h(C.Mark, { t: tone, size: 12 })),
      sub && h('small', { class: 'num' }, sub),
      fit && h('small', { class: fit === '预计延期' ? 't-bad' : '' }, fit)
    )
  );
  return h('div', { class: 'demand-want' },
    h('div', { class: 'demand-want-r', role: 'radiogroup', 'aria-label': label },
      one('none', none),
      shifts.map((x) => one(x.id, x.short, U.cn(x.release), x.tone, x.hint, x.fitWord)),
      one('date', '指定日期')
    ),
    date
      ? h('div', { class: 'demand-want-h' },
        h(C.Date, {
          value: value.date,
          min: min || store.today(),
          'aria-label': '最晚交付日期',
          onChange: (d: Day | null) => onChange({ shiftId: null, date: d })
        })
      )
      : h('p', { class: cx('demand-want-h', s && (s.tone === 'warn' || s.tone === 'bad') && 't-warn') },
        s ? s.hint || `${U.cn(s.release)}发布` : at === 'none' && none !== '不指定' ? '未设置期望时，不比较交付时间' : ''
      )
  );
};

// ───── 哪几列火车 ─────
interface Wanted extends Wish { trainId?: Id | null }
interface WantTrain { id: Id; name: string; color: number; shifts: WishShift[]; back?: boolean; note?: string }
interface TrainPickProps { trains: WantTrain[]; value: Wanted[]; onChange: (value: Wanted[]) => void; expect?: boolean }
const TrainPick = ({ trains, value, onChange, expect = true }: TrainPickProps) => h('div', { class: 'opts demand-tp' },
  trains.map((t) => {
    const on = value.find((x) => x.trainId === t.id);
    return h('div', { key: t.id, class: cx('demand-tr', on && 'on') },
      h('label', { class: 'ckl' },
        h('input', {
          type: 'checkbox',
          class: 'ck',
          checked: !!on,
          onChange: () => onChange(on ? value.filter((x) => x !== on) : [...value, { trainId: t.id, shiftId: null, date: null }])
        }),
        h(C.Train, { color: t.color, name: t.name }),
        t.back && h('span', { class: 'cap' }, t.note || '曾撤出，勾选后重新纳入')
      ),
      on
        && expect
        && h(Want, {
          shifts: t.shifts,
          value: on,
          label: say.sp(`${t.name}的期望班次`),
          onChange: (w) => onChange(value.map((x) => (x === on ? { ...x, ...w } : x)))
        })
    );
  })
);

// ───── 提需求 ─────
type DemandKind = Demand['kind'];
const KINDS: Record<DemandKind, string> = { 需求: '随班次发布，封版前须关联 RR', 专项: '集中开展的专项工作，可由开发经理安排随班次发布', 临时事务: '临时安排的工作，可由开发经理安排随班次发布' };
interface KindsProps { id?: string; kinds: readonly DemandKind[]; value: DemandKind; onChange: (kind: DemandKind) => void }
const Kinds = ({ id, kinds, value, onChange }: KindsProps) => {
  const nm = useId();
  return [
    h('div', { class: 'demand-kinds', role: 'radiogroup', 'aria-label': '类型' },
      kinds.map((k) => h('label', { key: k, class: cx(k === value && 'on') },
        h('input', {
          type: 'radio',
          class: 'ck',
          id: k === value ? id : undefined,
          name: nm,
          checked: k === value,
          onChange: () => onChange(k)
        }),
        h('b', null, k)
      ))
    ),
    h('p', { class: 'cap' }, KINDS[value])
  ];
};
/** 提需求时的一项交付内容 */
interface Item { name: string; targets: Wanted[] }
form('demand.create', {
  list: true,
  submit: '提需求',
  wait: '填写需求名称后，将在此显示提交后的变化。',
  impact: (pv, v) => [{ title: '', rows: (v.noTrain ? ['不占用班次，参与人员的投入仍计入负载'] : pv.changes).map((t) => ({ name: t })) }],
  after: goNew,
  body: (f, v, { opts, set, pv }) => {
    const cs: Item[] = v.contents, many = cs.length > 1, name = v.name.trim(),
      twin = name && Object.values(store.state.demands).find((d) => d.name === name);
    const put = (i: number, part: Partial<Item>) => set({ contents: cs.map((c, k) => (k === i ? { ...c, ...part } : c)) });
    return [
      f('name', { label: '需求名称', placeholder: '例如：语音转文字' }),
      twin && h('div', { class: 'demand-twin' },
        h('a', { class: 'demand-in', href: U.href('demand', { id: twin.id }), target: '_blank' }, say.sp(`查看“${twin.name}”`))
      ),
      f('desc', { kind: 'area', label: '需求说明', note: '选填', placeholder: '简要说明目标和预期效果' }),
      f('kind', {
        label: '类型',
        render: (p) => h(Kinds, { id: p.id, value: v.kind, onChange: p.onChange, kinds: opts.kinds }),
        onChange: (kind: DemandKind) => set({ kind, noTrain: kind !== '需求', rr: kind === '需求' ? v.rr : '' })
      }),
      v.kind !== '需求' && f('noTrain', { kind: 'seg', label: '发布方式', options: [{ v: true, label: '仅安排人力' }, { v: false, label: '随火车发布' }] }),
      v.track ? null
        : v.noTrain ? f('dueOn', { kind: 'date', label: '要求完成日期', note: '选填', min: store.today() })
        : [
          cs.map((c, i) => f(`contents.${i}`, {
            label: many ? null : v.kind !== '需求' && !level4() ? '希望随班次发布' : '交付火车',
            note: '期望班次可不指定，由研发排期',
            render: () => h('div', { class: many ? 'demand-item' : '' },
              many && h('div', { class: 'r' },
                h(C.Text, {
                  value: c.name,
                  'aria-label': `第 ${i + 1} 项内容`,
                  placeholder: `第 ${i + 1} 项内容的名称`,
                  onChange: (name: string) => put(i, { name })
                }),
                h(C.IconBtn, {
                  icon: 'x',
                  label: `移除第 ${i + 1} 项`,
                  sm: true,
                  onClick: () => set({ contents: cs.filter((_, k) => k !== i) })
                })
              ),
              h(TrainPick, { trains: opts.trains, value: c.targets, onChange: (targets) => put(i, { targets }) })
            )
          })),
          h('div', { class: 'demand-add' },
            h(
              'button',
              {
                type: 'button',
                class: 'go',
                onClick: () => set({ contents: [...(many ? cs : [{ ...cs[0], name: cs[0].name || v.name }]), { name: '', targets: [] }] })
              },
              icon('plus', 12),
              '添加交付内容'
            ),
            !many && h('span', { class: 'cap' }, '需求分多次交付时使用')
          ),
          many && f('contents', { render: () => null })
        ],
      v.kind === '需求' && f('rr', {
        label: 'RR 号',
        note: '可暂不填写，封版前须关联',
        placeholder: rrExample(),
        onChange: (x: string) => set({ rr: x })
      }),
      !v.track && f('seId', {
        kind: 'select',
        label: '研发分工',
        value: v.seId || 'none',
        onChange: (x: Id) => set({ seId: x === 'none' ? null : x }),
        options: [{ v: 'none', label: '不指定，由 SE 组长安排或 SE 接手' }, ...opts.ses.map((x) => ({ v: x.id, label: x.name }))]
      }),
      !v.noTrain && !v.track && f('scopeTBD', { kind: 'check', text: '范围待确认', sub: '提交后标记为“范围待确认”，确认后可编辑' }),
      // 改成只跟踪，选过的交付火车一起去掉
      Extras(f, v, {
        opts, pv,
        set: (part) => set(part.track ? { ...part, contents: cs.map((c) => ({ ...c, targets: [] })), scopeTBD: false } : part)
      }),
    ];
  },
});

form('demand.edit', {
  list: true,
  submit: (v) => (S().demands[v.demandId].back ? '重新提交' : '保存'),
  body: (f, v, { opts, set, pv }) => [
    f('name', { label: '需求名称' }),
    f('desc', { kind: 'area', label: '需求说明' }),
    f('kind', { label: '类型', render: (p) => h(Kinds, { id: p.id, value: v.kind, onChange: p.onChange, kinds: opts.kinds }) }),
    f('noTrain', { kind: 'seg', label: '发布方式', options: [{ v: false, label: '随火车发布' }, { v: true, label: '仅安排人力' }] }),
    v.noTrain && f('dueOn', { kind: 'date', label: '要求完成日期', note: '选填' }),
    f('scopeTBD', { kind: 'check', text: '范围待确认', sub: '取消勾选表示范围已确认' }),
    Owner(f, v, set, opts.people),
    Extras(f, v, { opts, pv, set }),
  ],
});

// ───── 交付内容、期望、撤出 ─────
const srRows = (list: OptsOf<'content.add'>['srs']): CheckRow[] => list.map((r) => ({ id: r.id, name: r.name }));
form('content.add', {
  list: true,
  submit: '添加',
  wait: '填写内容名称后，将在此显示添加后的变化。',
  impact: (pv) => [{ title: '', rows: pv.changes.map((t) => ({ name: t })) }],
  body: (f, v, { opts }) => [
    f('name', { label: '内容名称', placeholder: '例如：语言切换入口' }),
    f('targets', {
      label: '交付火车',
      note: opts.isProduct ? '期望班次可不指定，由研发排期' : '产品期望由产品负责人设置',
      render: (p) => h(TrainPick, { trains: opts.trains, value: v.targets, onChange: p.onChange, expect: opts.isProduct })
    }),
    opts.srs.length > 0 && f('srNos', {
      label: '对应的 SR',
      note: '选填',
      render: (p) => h(Checks, { rows: srRows(opts.srs), value: v.srNos, onChange: p.onChange })
    }),
  ],
});
form('content.edit', {
  submit: '保存',
  list: true,
  impact: (pv) => [{ title: '变更内容', rows: pv.changes.map((t) => ({ name: t })) }],
  body: (f, v, { opts }) => [
    f('name', { label: '内容名称' }),
    opts.trains.length > 0
      ? f('addTrains', {
        label: opts.bare ? '交付火车' : '新增交付火车',
        note: opts.isProduct ? '期望班次可不指定' : '',
        render: (p) => h(TrainPick, { trains: opts.trains, value: v.addTrains, onChange: p.onChange, expect: opts.isProduct })
      })
      : h('p', { class: 'mut demand-gap' }, '所有火车均已纳入交付范围。'),
    opts.srs.length > 0 && f('srNos', {
      label: '对应的 SR',
      render: (p) => h(Checks, {
        rows: opts.srs.map((r) => ({ id: r.id, name: r.name, off: r.on, on: r.on })),
        value: v.srNos,
        onChange: p.onChange
      })
    }),
    f('needTest', { kind: 'check', text: '需要测试', sub: '无需测试时，请取消勾选' }),
  ],
});
const sameExpect = (v: Wish, id: Id) => {
  const e: Wish = S().targets[id].expect || {};
  return (v.shiftId || null) === (e.shiftId || null) && (v.shiftId || (v.date || null) === (e.date || null));
};
form('target.expect', {
  submit: (v, { payload }) => (
    v.shiftId || v.date || S().targets[payload.targetId as Id].expect ? act.name('target.expect', payload) : '暂不设置'
  ),
  impact: (pv, v, { payload }) => (
    S().targets[payload.targetId as Id].expect && sameExpect(v, payload.targetId as Id)
      ? [{ title: '', rows: [{ name: '与当前期望相同，无变化' }] }]
      : [{ title: '', rows: pv.changes.map((t) => ({ name: t })) }]
  ),
  wait: '选择班次或指定日期后，将在此显示影响。',
  reasons: ['市场计划调整', '已与研发协商一致', '优先级调整'],
  body: (f, v, { opts, set, payload }) => {
    const t = S().targets[payload.targetId as Id],
      c = S().contents[t.contentId],
      d = S().demands[c.demandId],
      dm = say.people(mgrs(S(), [t.trainId])) || '开发经理';
    // 换了火车、原来那班不再算数的：常用的两种点一下就填好，填了哪样看下面选中的那一格
    const same = (x: Wish) => (v.shiftId || null) === x.shiftId && (v.date || null) === x.date;
    const again = (opts.again || []).flatMap((x) => (x ? [x] : []));
    return [
      again.length > 0 && h('div', { class: 'demand-again', key: 'again', role: 'group', 'aria-label': '重新确认期望' },
        h('span', { class: 'mut' }, '重新确认为'),
        again.map((x) => h(
          C.Btn,
          {
            key: x.text,
            sm: true,
            'aria-pressed': same(x),
            onClick: () => set({ shiftId: x.shiftId, date: x.date })
          },
          x.text
        ))
      ),
      f('shiftId', {
        label: `期望班次（${S().trains[t.trainId].name}）`,
        render: (p) => h(Want, {
          id: p.id,
          shifts: opts.shifts,
          value: v,
          none: t.expect ? '取消期望' : '暂不设置',
          label: '期望班次',
          onChange: set
        })
      }),
      f('date', { render: () => null }) && null,
      f('reason', { kind: 'area', label: '原因', note: '选填', picks: ['市场计划调整', '已与研发协商一致', '优先级调整'] }),
      c.by !== d.by && !t.expect && h('p', { class: 'cap demand-gap' }, say.sp(`该内容由${c.by ? say.person(c.by) : '研发'}添加。如不需要，请联系${dm}撤出。`)),
    ];
  },
});
form('target.restore', { list: true });
form('demand.owner', {
  list: true,
  submit: '指定',
  wait: '选择产品负责人后，将在此显示影响。',
  body: (f, v, { opts, set }) => [
    opts.rows.map((d) => {
      const i = v.items.find((x) => x.demandId === d.id)!;
      return f(`items.${d.id}`, {
        kind: 'select',
        label: `“${d.name}”的产品负责人`,
        note: d.rrText,
        value: i.byId || 'none',
        onChange: (x: Id) => set({ items: v.items.map((y) => (y === i ? { ...y, byId: x === 'none' ? null : x } : y)) }),
        options: [{ v: 'none', label: '暂不指定' }, ...opts.people.map((x) => ({ v: x.id, label: x.name }))]
      });
    }),
    void f('items', { render: () => null })
  ],
});
form('demand.se', {
  list: true,
  submit: (v, { payload }) => act.name('demand.se', payload),
  wait: '选择 SE 后，将在此显示影响。',
  body: (f, v, { opts, set }) => f('seId', {
    kind: 'select',
    label: '由哪位 SE 分工',
    value: v.seId || 'none',
    onChange: (x: Id) => set({ seId: x === 'none' ? null : x }),
    options: [{ v: 'none', label: '请选择' }, ...opts.people.map((x) => ({ v: x.id, label: x.name }))]
  }),
});
form('target.withdraw', { reasons: ['该火车不再交付', '已并入其他需求', '用户不再需要'], submit: '撤出' });

// ───── 依赖 ─────
type UpRow = OptsOf<'need.add'>['upstream'][number];
const KN = { rr: '整条 RR', sr: 'SR', ar: 'AR', task: '具体任务' };
const upOptions = (list: UpRow[]) => (['sr', 'ar', 'task', 'rr'] as const)
  .map((k) => ({
    group: k === 'rr' ? '依赖项待明确' : KN[k],
    items: list.filter((u) => u.kind === k).map(
      (u) => ({ v: `${k}|${u.id}`, label: k === 'rr' ? `暂关联到 ${u.id}` : k === 'task' ? u.name.split(' · ').pop() : u.name })
    )
  }))
  .filter((x) => x.items.length);
// ── 看板以外的工作：别的部门的接口什么时候好，只有名字和日子 ──
interface OutNeed { upId?: string | null; readyOn?: Day | null; cond?: string | null }
const Outside = (f: Put, v: OutNeed, steps: OptsOf<'need.add'>['outConds']) => [
  f('upId', { label: '工作名称', placeholder: '例如：账号平台提供新接口', maxLength: 40 }),
  f('readyOn', {
    kind: 'date',
    label: '就绪日期',
    note: '选填',
    hint: v.readyOn ? '' : '暂不填写时，显示“就绪日期待定”，日期不参与计算'
  }),
  f('cond', {
    kind: 'seg',
    label: '影响哪一步',
    options: steps.map((x) => ({ v: x.id, label: x.name }))
  }),
];
form('need.add', {
  submit: '添加依赖',
  wait: '填写依赖项和受影响的目标后，将在此显示能否按期就绪。',
  impact: (pv) => [
    { title: '', rows: pv.changes.map((t) => ({ name: t })) },
    ...(pv.impact ? U.impactGroups({ ...pv.impact, needs: [] }) : [])
  ],
  // upDemand 只在这张抽屉里用：先选需求，再选其中哪一项
  body: (f, v: ValsOf<'need.add'> & { upDemand?: Id }, { opts, set }) => {
    const out = v.upKind === 'out';
    const cur = opts.upstream.find((u) => u.kind === v.upKind && u.id === v.upId),
      did = v.upDemand || (cur && cur.demandId) || '',
      ids = uniq(opts.upstream.flatMap((u) => (u.demandId && S().demands[u.demandId] ? [u.demandId] : []))),
      list = opts.upstream.filter((u) => u.demandId === did);
    const first = (d: Id) => {
      const l = opts.upstream.filter((u) => u.demandId === d), s = l.filter((u) => u.kind === 'sr'), x = s.length === 1 ? s[0] : null;
      return x ? { upKind: x.kind, upId: x.id } : { upKind: 'rr', upId: '' };
    };
    const downs = f('downTargetIds', {
      label: '受影响的交付目标',
      render: () => h(Checks, {
        rows: opts.targets,
        value: v.downTargetIds || [],
        onChange: (x) => set({ downTargetIds: x, blockTaskIds: undefined }),
        empty: '暂无可选的交付目标。'
      })
    });
    const where = f('upKind', {
      kind: 'seg',
      label: '依赖的是',
      value: out,
      options: [{ v: false, label: '看板里的需求' }, { v: true, label: '看板以外的工作' }],
      // 换一种就从头填，前一种选过的不带过去
      onChange: (x: boolean) => set({
        upKind: x ? 'out' : 'rr',
        upId: '',
        upDemand: undefined,
        readyOn: null,
        scope: '',
        cond: '接口可联调',
        blockTaskIds: undefined
      })
    });
    if (out) return [where, Outside(f, v, opts.outConds), downs];
    return [
      where,
      f('upDemand', {
        kind: 'select',
        label: '依赖的需求',
        value: did,
        onChange: (x: Id) => set({ upDemand: x, ...first(x) }),
        hint: null,
        options: ids.map((x) => ({ v: x, label: S().demands[x].name + (S().demands[x].rr ? `（${S().demands[x].rr}）` : '') }))
      }),
      !did && void f('upId', { render: () => null }), // 还没选需求，先不报“请选择依赖项”
      did && f('upId', {
        kind: 'select',
        label: '依赖项',
        note: '精确到 SR、AR 或任务，日期计算更准确',
        value: v.upId ? `${v.upKind}|${v.upId}` : '',
        onChange: (x: string) => {
          const u = list.find((k) => `${k.kind}|${k.id}` === x)!;
          set({ upKind: u.kind, upId: u.id });
        },
        options: upOptions(list)
      }),
      did && v.upKind === 'rr' && v.upId && f('scope', { label: '所需内容', note: '便于明确依赖项', placeholder: '例如：启动时先显示隐私授权' }),
      f('cond', { kind: 'seg', label: '所需阶段', options: opts.conds, onChange: (x: string) => set({ cond: x, blockTaskIds: undefined }) }),
      downs,
    ];
  },
});
form('need.refine', {
  submit: (v) => (v.upKind === 'out' ? '保存' : '明确依赖项'),
  wait: '修改以上内容后，将在此显示能否按期就绪。',
  impact: (pv) => [{ title: '', rows: pv.changes.map((t) => ({ name: t })) }],
  body: (f, v: OutNeed & { upKind: string; upId: string }, { opts, set }) =>
    v.upKind === 'out'
      ? Outside(f, v, opts.outConds)
      : [
        f('upId', {
          label: '具体依赖项',
          render: () => {
            const rows = opts.upstream.filter((u) => u.kind !== 'task' || !opts.upstream.some((x) => x.kind === 'ar'));
            return h('div', { class: 'opts', role: 'radiogroup' },
              rows.map((u) => h('label', { key: u.kind + u.id, class: 'opt demand-up1' },
                h('input', {
                  type: 'radio',
                  class: 'ck',
                  name: 'up',
                  checked: v.upKind === u.kind && v.upId === u.id,
                  onChange: () => set({ upKind: u.kind, upId: u.id })
                }),
                h(C.Kind, { k: u.kind === 'task' ? '任务' : u.kind.toUpperCase() }),
                h('span', { class: 'cut' }, u.name)
              ))
            );
          }
        }),
        f('cond', { kind: 'seg', label: '所需阶段', options: opts.conds }),
      ],
});
form('need.remove', { reasons: ['改为自行完成', '依赖项已完成', '依赖登记有误'], submit: '移除依赖' });
