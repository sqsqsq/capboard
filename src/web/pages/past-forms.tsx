// 更正历史安排、更正实际投入的抽屉。只换所选日子的人力记录，更正前后和对汇总的影响由核心算好。
import { useEffect } from 'preact/hooks';
import { needOf, sharesThen, waitFor } from '../../plan/act-past.ts';
import { calc } from '../../plan/calc.ts';
import { sp } from '../../plan/say.ts';
import type { Day, Id } from '../../plan/types.ts';
import { wantPast } from '../client.ts';
import { U } from '../ui/base.tsx';
import type { Kids } from '../ui/kit.tsx';
import { store } from '../ui/store.ts';
import '../ui/shell.tsx';
import { form, type CtxOf, type Put, type ValsOf } from './forms.ts';

const { C } = U;
const REASONS = ['登记有误', '漏登记，事后补录'];
type Seen = { diffs?: { who: string; what?: string; days: string; was: string; now: string }[]; sums?: { name: string; was: number; now: number }[]; spans?: string[] };
const MOST = 30;
const impact = ({ diffs = [], sums = [], spans = [] }: Seen) => [
  { title: '更正前后', rows: [...diffs.slice(0, MOST).map((d) => ({ name: [d.who, d.what].filter(Boolean).join('，'), sub: d.days, from: d.was, to: d.now })), ...diffs.length > MOST ? [{ name: sp(`另有 ${diffs.length - MOST} 项变化`) }] : []] },
  { title: '期间合计', rows: sums.map((t) => ({ name: t.name, from: sp(`${t.was} 人天`), to: sp(`${t.now} 人天`) })) },
  { title: '对汇总的影响', rows: spans.map((name) => ({ name })) }
];
type Opts = { people: { id: Id; name: string; sub: string }[]; groups: { id: Id; name: string; counted: boolean }[]; first: Day; last: Day };
type Range = { personIds?: Id[] | null; from?: Day | null; to?: Day | null };
/** 选人、选日子，两个抽屉一样 */
const People = (f: Put, v: Range, { people }: Opts, set: (part: Range) => void) => f('personIds', {
  label: '人员', note: '可多选',
  render: (p) => <C.TagPick id={p.id} bad={p.bad} value={v.personIds ?? []} placeholder="添加人员" options={people.map((k) => ({ id: k.id, name: k.name, note: k.sub }))} onChange={(personIds) => set({ personIds })} />
});
const Days = (f: Put, v: Range, { first, last }: Opts, set: (part: Range) => void) => (<div class="team-f2" key="days">
    {f('from', { kind: 'date', label: '开始日期', min: first, max: last, onChange: (from: Day) => set({ from, ...from && v.to && v.to < from ? { to: from } : {} }) })}
    {f('to', { kind: 'date', label: '结束日期', min: v.from || first, max: last, onChange: (to: Day) => set({ to }) })}
  </div>);

/** 早先的记录取到了：各组投入还没填过的，照那时的填上 */
const Fill = ({ on, run }: { on: boolean; run: () => void }) => {
  useEffect(() => { if (on) run(); }, [on]);
  return null;
};

/* ───── 历史安排 ───── */

type Plan = ValsOf<'past.plan'>;
type What = NonNullable<Plan['what']>;
const WHATS: { v: What; label: string }[] = [{ v: '投入', label: '各组投入' }, { v: '请假', label: '补录请假' }, { v: '在岗', label: '恢复在岗' }, { v: '离岗', label: '不在职' }, { v: '人数', label: '组的人数' }];
const HINT: Record<What, string> = {
  投入: '更正当时约定的各组每天投入。已记录的工作仍算在原来的组，需要改归属的请使用“更正实际投入”',
  请假: '所选日期按请假计算，不再计入产能',
  在岗: '撤销误登记的请假，或补登记当时已经在岗',
  离岗: '当时尚未到岗或已经离开，不计入在职人数和产能',
  人数: '更正按人数管理的组当时填写的总人数，不含借入的人员'
};
const Shares = (f: Put, v: Plan, { groups }: Opts, set: CtxOf<'past.plan'>['set']) => {
  const rows = v.shares ?? [], rest = groups.filter((g) => !rows.some((r) => r.groupId === g.id)), sum = rows.reduce((n, r) => n + (r.ratio ?? 0), 0);
  const put = (i: number, part: Partial<(typeof rows)[number]>) => set({ shares: rows.map((r, n) => (n === i ? { ...r, ...part } : r)) });
  return f('shares', {
    label: '当时在各组的每天投入',
    render: () => (<div class="team-tp past-sh">
        {rows.map((r, i) => (<div class="past-r" key={r.groupId}>
            <C.Select value={r.groupId} aria-label="组" options={groups.filter((g) => g.id === r.groupId || rest.includes(g)).map((g) => ({ v: g.id, label: g.name }))} onChange={(groupId) => put(i, { groupId })} />
            <C.Num value={r.ratio} unit="%" max={100} step={10} aria-label={`在${groups.find((g) => g.id === r.groupId)?.name}的每天投入`} onChange={(ratio) => put(i, { ratio: ratio ?? 0 })} />
            <C.Btn sm quiet icon="x" aria-label="移除这一组" onClick={() => set({ shares: rows.filter((_, n) => n !== i) })} />
          </div>))}
        <div class="past-r">
          {rest.length > 0 && <C.Btn sm quiet icon="plus" onClick={() => set({ shares: [...rows, { groupId: rest[0].id, ratio: Math.max(0, 100 - sum) }] })}>添加组</C.Btn>}
          {rows.length > 0 && <span class="cap num">{sp(`合计 ${sum}%`)}</span>}
        </div>
      </div>)
  });
};
form('past.plan', {
  wide: true,
  submit: '保存更正',
  reasons: REASONS,
  heading: '更正前后',
  wait: '选择人员、日期并填写更正内容后，将在此显示更正前后的差异。',
  impact: (pv) => impact(pv),
  body: (f, v, { opts, set, pv }) => {
    const what = v.what ?? '投入', pool = what === '人数';
    /** 换了人、换了日子，还没动过各组投入的，照那时的记录填 */
    const move = (part: Range) => {
      const at = calc(store.state), was = JSON.stringify(sharesThen(at, v)), kept = !v.shares?.length || JSON.stringify(v.shares) === was, next = { ...v, ...part };
      set({ ...part, ...kept ? { shares: waitFor(next) ? null : sharesThen(at, next) } : {} });
    };
    wantPast(needOf(v));
    const kids: Kids[] = [
      <Fill key="fill" on={v.shares === null && !waitFor(v)} run={() => move({})} />,
      f('what', { kind: 'seg', label: '更正内容', options: WHATS.filter((x) => x.v !== '人数' || opts.groups.some((g) => g.counted)) }),
      <p class="cap past-n" key="hint">{HINT[what]}</p>,
      pool
        ? (<div class="team-f2" key="pool">
            {f('groupId', { kind: 'select', label: '按人数管理的组', options: opts.groups.filter((g) => g.counted).map((g) => ({ v: g.id, label: g.name })) })}
            {f('count', { kind: 'num', label: '当时的人数', unit: '人', step: 1 })}
          </div>)
        : People(f, v, opts, move),
      Days(f, v, opts, move),
      (what === '投入' || what === '在岗') && Shares(f, v, opts, set),
      what === '在岗' && f('max', { kind: 'pct', label: '每天最多投入', note: '不填则按邻近日期的记录' })
    ];
    return kids;
  }
});

/* ───── 实际投入 ───── */

type Real = ValsOf<'past.real'>;
type Row = NonNullable<Real['rows']>[number];
form('past.real', {
  wide: true,
  submit: '保存更正',
  reasons: REASONS,
  heading: '更正前后',
  wait: '选择人员和日期后，修改下列工作的归属或投入，将在此显示更正前后的差异。',
  impact: (pv) => impact(pv),
  body: (f, v, { opts, set, pv }) => {
    const rows = v.rows ?? [], works = pv.works ?? [], more = pv.more ?? [], names = new Map(more.map((k) => [k.id, k]));
    const put = (i: number, part: Partial<Row>) => set({ rows: i < 0 ? [...rows, part as Row] : rows.map((r, n) => (n === i ? { ...r, ...part } : r)) });
    const drop = (i: number) => set({ rows: rows.filter((_, n) => n !== i) });
    const group = opts.groups.map((g) => ({ v: g.id, label: g.name }));
    wantPast(needOf(v));
    /** 记录里有的工作：没动过的不在 rows 里，动了第一下才加进去，格子不能跟着换，不然正在打字的那格会丢焦点 */
    const Now = (i: number, r: Partial<Row>, key: string) => (<div class="past-r">
        <label class="past-f"><span>计入的组</span><C.Select value={r.groupId ?? '-'} options={[{ v: '-', label: '不变' }, ...group]} onChange={(x) => put(i, { key, groupId: x === '-' ? null : x })} /></label>
        <label class="past-f"><span>每天投入</span><C.Num value={r.ratio ?? null} unit="%" max={100} step={10} placeholder="不变" onChange={(ratio) => put(i, { key, ratio })} /></label>
      </div>);
    const Fresh = (i: number, r: Row) => (<div class="past-r">
        {f(`rows.${i}.groupId`, { label: '计入的组', render: (p) => <C.Select id={p.id} bad={p.bad} value={r.groupId ?? ''} options={group} onChange={(groupId) => put(i, { groupId })} /> })}
        {f(`rows.${i}.ratio`, { label: '每天投入', render: (p) => <C.Num id={p.id} bad={p.bad} value={r.ratio ?? null} unit="%" max={100} step={10} onChange={(ratio) => put(i, { ratio })} /> })}
      </div>);
    return [
      People(f, v, opts, set),
      Days(f, v, opts, set),
      f('rows', {
        label: '期间的工作',
        note: '留空表示不变，每天投入填 0 表示当时没有做这项工作',
        render: () => (<div class="team-tp past-w">
            {!works.length && !rows.some((r) => !r.key || names.has(r.key)) && <p class="cap">{!(v.personIds ?? []).length ? '请先选择人员' : waitFor(v) ?? '所选期间没有记录工作'}</p>}
            {works.map((k) => {
              const i = rows.findIndex((r) => r.key === k.key), r = rows[i] ?? {};
              return (<section class="team-tp-r" key={k.key}>
                  <div class="team-tp-h"><b>{k.name}</b></div>
                  <p class="cap">{sp(`${k.groups}，每天 ${k.ratio}，${k.people > 1 ? `${k.people} 人，` : ''}共 ${k.days} 天，${k.state}`)}</p>
                  {Now(i, r, k.key)}
                  {i >= 0 && r.ratio != null && r.ratio > 0 && <C.Check label="期间每个工作日都计入，不只是已有记录的日期" checked={!!r.all} onChange={(all) => put(i, { all })} />}
                </section>);
            })}
            {rows.map((r, i) => (r.key && !names.has(r.key) ? null : (<section class="team-tp-r" key={`${r.key ?? 'new'}${i}`}>
                <div class="team-tp-h">
                  <b>{r.key ? names.get(r.key)!.name : '看板外的工作'}</b><span class="sp" />
                  <C.Btn sm quiet icon="x" aria-label="移除这项工作" onClick={() => drop(i)} />
                </div>
                {!r.key && f(`rows.${i}.name`, { label: '工作内容', value: r.name ?? '', placeholder: '例如：支持其他部门', onChange: (name: string) => put(i, { name }) })}
                {Fresh(i, r)}
                {f(`rows.${i}`, { render: () => null })}
              </section>)))}
            {(v.personIds ?? []).length > 0 && (<div class="past-add">
                <C.TagPick value={[]} placeholder="补充漏记的工作" options={more.map((k) => ({ id: k.id, name: k.name, note: k.sub }))} onChange={(ids) => { const k = names.get(ids[0]); if (k) put(-1, { key: k.id, groupId: k.groupId, ratio: 100, all: true }); }} />
                <C.Btn sm quiet icon="plus" onClick={() => put(-1, { name: '', groupId: works.find((k) => k.groupId)?.groupId ?? null, ratio: 20, all: true })}>补登记看板外的工作</C.Btn>
              </div>)}
          </div>)
      })
    ];
  }
});
