// 临时调整投入、组间借调、旧请假借调核对去向的抽屉，和团队页、人员页上列出它们的那一块。
import type { Day, Id } from '../../plan/types.ts';
import { sp } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import type { Kids } from '../ui/kit.tsx';
import '../ui/shell.tsx';
import { Line } from './team.tsx';
import { Fold } from './fold.tsx';
import { form, wrong, type FormCtx, type OptsOf, type Put, type ValsOf } from './forms.ts';
import { listFirst, peopleFirst } from './team-forms.tsx';

const { C } = U;
const today = (): Day => store.today();
const pcts = (now?: number | null) => [...new Set([10, 20, 30, 40, 50, 60, 70, 80, 100, now ?? 0])].filter(Boolean).sort((a, b) => a - b).map((n) => ({ v: String(n), label: `${n}%` }));
const REASONS = ['双方组长已协调', '短期赶工'];

/** 起止日期。开始日挪过了结束日，结束日跟着走 */
const Days = (f: Put, v: { from?: Day | null; to?: Day | null }, set: FormCtx['set'], started = false) => (<div class="team-f2" key="days">
    {started
      ? f('from', { label: '开始日期', render: () => <p class="mut fixed num">{U.cn(v.from!)}<span class="cap">已开始</span></p> })
      : f('from', { kind: 'date', label: '开始日期', min: today(), onChange: (d: Day) => set({ from: d, ...d && v.to && v.to < d ? { to: d } : {} }) })}
    {f('to', { kind: 'date', label: '结束日期', min: v.from && v.from > today() ? v.from : today() })}
  </div>);

/* ───── 临时调整投入 ───── */

type TempVals = ValsOf<'temp.set'>;
type TempRow = NonNullable<TempVals['rows']>[number];
form('temp.set', {
  wide: true,
  submit: (v) => (v.tempId ? '保存调整' : '保存临时投入'),
  reasons: REASONS,
  wait: '选择人员、支援的组和日期后，将在此显示各组的最终投入。',
  impact: (pv, v) => peopleFirst(() => (v.rows ?? []).map((r) => r.personId))(pv, v),
  body: (f, v, { opts, set, pv }) => {
    const rows = v.rows ?? [], many = rows.length > 1, name = (id: Id | null | undefined) => opts.groups.find((g) => g.id === id)?.name ?? '';
    const put = (id: Id, part: Partial<TempRow>) => set({ rows: rows.map((r) => (r.personId === id ? { ...r, ...part } : r)) });
    return [
      v.personId
        ? f('rows', { label: '人员', render: () => <b>{store.state.people[v.personId!]?.name}</b> })
        : f('rows', {
          label: '人员',
          note: '可多选',
          render: (p) => (<C.TagPick
              id={p.id} bad={p.bad} value={rows.map((r) => r.personId)} placeholder="添加人员"
              options={opts.people.map((k) => ({ id: k.id, name: k.name, note: k.now }))}
              onChange={(ids) => set({ rows: ids.map((id) => rows.find((r) => r.personId === id) ?? { personId: id, ratio: null, outs: [], even: false }) })}
            />),
        }),
      f('groupId', { kind: 'select', label: '支援的组', options: opts.groups.map((g) => ({ v: g.id, label: g.mode === '人数' ? `${g.name}（按人数管理）` : g.name })) }),
      Days(f, v, set),
      <div class="team-f2" key="much">
        {f('way', { kind: 'seg', label: '填写方式', options: [{ v: '目标', label: '调整到' }, { v: '调入', label: '增加' }] })}
        {f('ratio', { kind: 'pct', label: v.way === '调入' ? '每天增加' : sp(`在${name(v.groupId) || '该组'}的每天投入`) })}
      </div>,
      <p class="cap team-took" key="cap">优先使用未分配的投入，不足部分从所选的组调出。期间长期安排有变化的，分段计算</p>,
      rows.length > 0 && <div class="team-tp" key="rows">
        {rows.map((r, i) => {
          const at = opts.people.find((k) => k.id === r.personId), one = pv.people?.find((k) => k.personId === r.personId), from = (at?.groupIds ?? []).filter((g) => g !== v.groupId), outs = r.outs ?? [];
          return (<section class="team-tp-r" key={r.personId}>
              <div class="team-tp-h">
                <b>{at?.name ?? store.state.people[r.personId]?.name}</b>
                <span class="cap">{sp(`目前 ${at?.now ?? ''}`)}</span>
                {many && <C.Select sm value={r.ratio ? String(r.ratio) : ''} hint={`统一 ${v.ratio ?? 0}%`} aria-label={`${at?.name}，每天投入`} options={[{ v: '-', label: `统一 ${v.ratio ?? 0}%` }, ...pcts(r.ratio)]} onChange={(x) => put(r.personId, { ratio: x === '-' ? null : +x })} />}
              </div>
              {from.length > 1 && f(`rows.${i}.outs`, {
                label: '从哪些组调出',
                render: () => (<div class="team-tp-o">
                    {from.map((g) => {
                      const on = outs.find((o) => o.groupId === g);
                      return (<C.Check
                          key={g} label={name(g)} checked={!!on} disabled={!!r.even}
                          onChange={(x) => put(r.personId, { outs: x ? [...outs, { groupId: g, ratio: null }] : outs.filter((o) => o.groupId !== g) })}
                        />);
                    })}
                    <C.Check label="按原比例分摊" checked={!!r.even} onChange={(x) => put(r.personId, { even: x, outs: [] })} />
                  </div>),
              })}
              {one?.error ? <C.Status t="warn" text={one.error} wrap />
                : one && one.segs.length > 0 && (<ul class="team-tp-s" aria-label={`${one.name}，调整后的投入`}>
                    {one.segs.map((g) => <li key={g.days}><span class="num">{g.days}</span><b>{g.now}</b><span class="cap">{sp(`原为 ${g.was}`)}</span></li>)}
                    <li class="cap">{one.then}</li>
                  </ul>)}
            </section>);
        })}
      </div>,
    ];
  },
});
type LastOpts = { least: Day; to: Day; started: boolean };
/** 结束到哪天：没开始的只有取消 */
const Last = (f: Put, o: LastOpts) => (o.started ? f('last', { kind: 'date', label: '支援的最后一天', min: o.least, max: U.iso(U.day(o.to) - 1), hint: '次日起恢复长期安排' }) : <p class="mut">尚未开始，保存后取消这项安排。</p>);
form('temp.end', { submit: (_, { opts }) => (opts.started ? '提前结束' : '取消支援'), impact: listFirst, body: (f, _, { opts }) => Last(f, opts) });

/* ───── 组间借调 ───── */

type NameRow = { personId: Id; ratio?: number | null; from?: Day | null; to?: Day | null };
type Cand = OptsOf<'loan.name'>['cands'][number];
/** 从调出组挑人，逐人填投入和日期；不填就照约定的 */
function Names({ rows, cands, ratio, from, to, wish = [], set }: { rows: NameRow[]; cands: readonly Cand[]; ratio: number; from: Day; to: Day; wish?: readonly Id[]; set(rows: NameRow[]): void }) {
  const put = (id: Id, part: Partial<NameRow>) => set(rows.map((r) => (r.personId === id ? { ...r, ...part } : r)));
  if (!cands.length) return <p class="cap">请先选择调出组和日期。</p>;
  return (<div class="opts team-nm" role="group" aria-label="人员">
      {cands.map((k) => {
        const r = rows.find((x) => x.personId === k.id), off = !r && k.most <= 0;
        return (<div class={U.cx('team-nm-r', off && 'off')} key={k.id}>
            <C.Check
              checked={!!r} disabled={off}
              label={<>{k.name}{wish.includes(k.id) && <C.Tag>对方提名</C.Tag>}{k.on && <C.Tag>已落实</C.Tag>}</>}
              sub={sp(k.most <= 0 ? '无可借出的投入' : `最多可借出 ${k.most}%${k.busy ? `，在本组已有安排 ${k.busy}%` : ''}`)}
              onChange={(on) => set(on ? [...rows, { personId: k.id, ratio: null, from: null, to: null }] : rows.filter((x) => x.personId !== k.id))}
            />
            {r && (<div class="team-nm-f">
                <C.Select sm value={String(r.ratio ?? ratio)} aria-label={`${k.name}，每天投入`} options={pcts(r.ratio ?? ratio)} onChange={(x) => put(k.id, { ratio: +x === ratio ? null : +x })} />
                <C.Date sm plain value={r.from ?? from} min={from} max={to} aria-label={`${k.name}，开始日期`} onChange={(d) => put(k.id, { from: d && d !== from ? d : null })} />
                <span class="mut">至</span>
                <C.Date sm plain value={r.to ?? to} min={r.from ?? from} max={to} aria-label={`${k.name}，结束日期`} onChange={(d) => put(k.id, { to: d && d !== to ? d : null })} />
              </div>)}
          </div>);
      })}
    </div>);
}
/** 人天相同、人数不同时才出来 */
const Even = (f: Put, show: boolean) => show && f('even', { kind: 'check', text: '双方已协调，按现有人员落实', sub: '人天与约定相同，人数不同' });
form('loan.add', {
  wide: true,
  submit: (v) => ((v.rows ?? []).length ? '登记借调并落实人员' : '登记借调'),
  reasons: REASONS,
  wait: '选择两个组、日期和人数后，将在此显示双方的人力变化。',
  impact: listFirst,
  body: (f, v, { opts, set, pv }) => {
    const rows = v.rows ?? [], groups = opts.groups.map((g) => ({ v: g.id, label: sp(`${g.name}${g.mode === '人数' ? '（按人数管理）' : ''}`) })), named = rows.length || wrong(pv, 'rows') || pv.errors.some((e) => e.field?.startsWith('rows.'));
    return [
      <div class="team-f2" key="groups">
        {f('fromId', { kind: 'select', label: '调出组', options: groups.filter((g) => g.v !== v.groupId), onChange: (x: Id) => set({ fromId: x, rows: [] }) })}
        {f('groupId', { kind: 'select', label: '调入组', options: groups.filter((g) => g.v !== v.fromId) })}
      </div>,
      Days(f, v, set),
      <div class="team-f2" key="much">
        {f('count', { kind: 'num', label: '人数', unit: '人', step: 0.5 })}
        {f('ratio', { kind: 'pct', label: '每人每天投入' })}
      </div>,
      (pv.pd ?? 0) > 0 && <p class="team-sum" key="pd" role="status">{sp(`共 ${Math.round(pv.pd! * 10) / 10} 人天。借调只在两组之间调整，部门总人力不变`)}</p>,
      <Fold key="names" label="现在落实人员（选填，可稍后由调出组落实）" open={!!named}>
        {f('rows', { label: '借调人员', render: () => <Names rows={rows} cands={pv.cands ?? []} ratio={v.ratio ?? 100} from={v.from ?? today()} to={v.to ?? v.from ?? today()} set={(rows) => set({ rows })} /> })}
      </Fold>,
      Even(f, !!v.even || wrong(pv, 'even')),
      f('note', { label: '说明', note: '选填', placeholder: '例如：支持接口联调' }),
    ];
  },
});
form('loan.name', {
  wide: true,
  submit: (v) => ((v.rows ?? []).length ? `落实 ${v.rows!.length} 人` : '落实人员'),
  reasons: REASONS,
  wait: '选择人员后，将在此显示双方的人力变化。',
  impact: listFirst,
  body: (f, v, { opts, set, pv }) => [
    f('rows', {
      label: '借调人员',
      note: sp(`约定 ${opts.count} 人，每人每天 ${opts.ratio}%`),
      render: () => <Names rows={v.rows ?? []} cands={opts.cands} ratio={opts.ratio} from={opts.from} to={opts.to} wish={opts.wish} set={(rows) => set({ rows })} />,
    }),
    Even(f, !!v.even || wrong(pv, 'even')),
  ],
});
form('loan.wish', {
  submit: '提名',
  noImpact: true,
  body: (f, v, { opts, set }) => [
    f('people', {
      label: '希望借调的人员',
      render: () => (<div class="opts" role="group">
          {opts.cands.map((k) => (<label class="opt" style={{ gridTemplateColumns: '16px minmax(0,1fr) auto' }} key={k.id}>
              <input type="checkbox" class="ck" checked={(v.people ?? []).includes(k.id)} onChange={() => set({ people: (v.people ?? []).includes(k.id) ? v.people!.filter((i) => i !== k.id) : [...v.people ?? [], k.id] })} />
              <span>{k.name}</span><span class="cap">{sp(`最多可借出 ${k.most}%`)}</span>
            </label>))}
        </div>),
    }),
    f('note', { label: '说明', note: '选填' }),
  ],
});
form('loan.edit', {
  submit: '保存调整',
  reasons: REASONS,
  impact: listFirst,
  body: (f, v, { opts, set }) => [
    Days(f, v, set, opts.started),
    <div class="team-f2" key="much">
      {f('count', { kind: 'num', label: '人数', unit: '人', step: 0.5 })}
      {f('ratio', { kind: 'pct', label: '每人每天投入' })}
    </div>,
    opts.names.length > 0 && f('along', { kind: 'check', text: '延长时，已落实的人员一并延长', sub: opts.names.join('、') }),
    f('note', { label: '说明', note: '选填' }),
  ],
});
form('loan.end', { submit: (_, { opts }) => (opts.started ? '结束借调' : '取消借调'), impact: listFirst, body: (f, _, { opts }) => Last(f, opts) });

/* ───── 旧的请假借调 ───── */
form('leave.turn', {
  submit: '保存',
  wait: '选择去向后，将在此显示影响。',
  impact: listFirst,
  body: (f, v, { opts, set }) => [
    f('how', { kind: 'seg', label: '实际去向', options: [{ v: '支援组', label: '支援看板中的组' }, { v: '看板外工作', label: '看板外工作' }] }),
    v.how === '支援组' && f('groupId', { kind: 'select', label: '支援的组', options: opts.groups.map((g) => ({ v: g.id, label: g.name })) }),
    v.how === '看板外工作' && f('name', { label: '支援的项目', placeholder: '例如：其他部门专项' }),
    v.how && <div class="team-f2" key="days">
      {f('on', { kind: 'date', label: '切换日', min: opts.least, hint: '此日以前保留原记录', onChange: (d: Day) => set({ on: d, ...d && v.to && v.to < d ? { to: d } : {} }) })}
      {f('to', { kind: 'date', label: '结束日期', min: v.on ?? opts.least })}
    </div>,
    v.how && f('ratio', { kind: 'pct', label: '每天投入', max: opts.max }),
  ],
});

/* ───── 列出来 ───── */
type GroupView = NonNullable<ReturnType<typeof q.group>>;
type TempView = GroupView['temps'][number];
export const TempLines = ({ rows, who = true }: { rows: readonly TempView[]; who?: boolean }) => rows.map((t) => (<Line
    key={t.id}
    name={who ? <><C.Name to={['person', t.personId]}>{t.person}</C.Name><span class="cap">{`　${t.name}`}</span></> : t.name}
    text={<>{t.text}<div class="cap">{t.shares}{t.loanId ? '，属于组间借调' : ''}</div>{t.lack && <div><C.Status text={t.lack} tone="warn" wrap /></div>}</>}
    act={<C.Acts acts={t.acts} sm />}
  />));
/** 借调与临时支援：没有就不占地方 */
export const Lend = ({ d }: { d: GroupView }): Kids => (d.loans.length > 0 || d.temps.length > 0 || d.tight.length > 0) && (<C.Sec title="借调与临时支援">
    <section class="panel">
      {d.tight.map((t) => <div class="team-l one" key={t}><C.Status t="warn" text={t} wrap /></div>)}
      {d.loans.map((l) => (<Line
          key={l.id}
          name={<><b>{l.name}</b>{l.note && <div class="cap">{l.note}</div>}</>}
          text={<>{l.text}{l.people.length > 0 && <>　{l.people.map((p, i) => <span key={p.id}>{i ? '、' : ''}<C.Name to={['person', p.id]}>{p.name}</C.Name></span>)}</>}<div><C.Status text={l.state} tone={l.tone} wrap /></div></>}
          act={<C.Acts acts={l.acts} sm />}
        />))}
      <TempLines rows={d.temps} />
    </section>
  </C.Sec>);
