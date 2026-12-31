// 人员、请假、需求外工作和机动人力、更正记录的抽屉。权限、影响、原因、回执都由抽屉管，这里只写“填什么”。
import type { Payload } from '../../plan/ops.ts';
import type { Day, Id, Other, Person, Preview } from '../../plan/types.ts';
import { sp } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { act, store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import type { Kids } from '../ui/kit.tsx';
import '../ui/shell.tsx';
import './team.tsx';
import { Fold } from './fold.tsx';
import { form, wrong, type CtxOf, type FormCtx, type Put } from './forms.ts';
import { byGroups, listFirst, peopleFirst } from './team-forms.tsx';
import type { PersonView, TaskRow } from './types.ts';

const { C, icon } = U;
const today = (): Day => store.today();

/** 按钮清单：能不能办、为什么不能，都问核心 */
export const actsOf = (list: [type: string, payload: Record<string, unknown>, label: string][]) => list.map(
  ([type, payload, label]) => ({ ...act.can(type, payload), type, payload, label })
);

/* ───── 人员 ───── */

/** 新加的没有编号 */
type PersonForm = Payload<'person.add'> & { personId?: Id };
type PersonCtx = Pick<CtxOf<'person.add'>, 'opts' | 'set'>;

const Roles = (f: Put, v: PersonForm, { opts, set }: PersonCtx, has = v.roles || []) => f(
  'roles',
  store.me().level >= 5
    ? {
      label: '角色',
      note: '可兼任多个角色，权限按最高等级计算',
      render: () => (<div class="team-roles">
        {opts.roles.map((r) => (
          <C.Check
            key={r.id}
            label={r.name}
            sub={r.fixed ? '由服务配置指定' : `${r.level} 级`}
            disabled={r.fixed}
            checked={has.includes(r.id)}
            onChange={(on: boolean) => set({ roles: on ? [...has, r.id] : has.filter((x) => x !== r.id) })}
          />
        ))}
      </div>),
    }
    : {
      label: '角色',
      render: () => (<p class="mut r">{has.join('、') || '无角色'}<span class="cap r">{icon('lock', 12)}调整角色请联系管理员</span></p>),
    }
);

// 暂未分组的还要组长处理；明确不分组的（经理、产品）以后不再提醒
const APART = 'apart';
type JoinRow = NonNullable<PersonForm['joins']>[number];
type TeamForm = PersonForm & { /** 只在抽屉里用：点开了逐段填 */ many?: boolean };
/** 分了几段的，要一段一段填 */
const split = (l: readonly JoinRow[]) => l.length > 1 || l.some((j) => !!j.to || (j.from || '') > today());
/** 一段一行：哪个组、多少、哪天到哪天 */
function Joins({ rows, groups, max, set }: { rows: JoinRow[]; groups: { id: Id; name: string }[]; max: number; set: (rows: JoinRow[]) => void }) {
  const put = (i: number, part: Partial<JoinRow>) => set(rows.map((r, k) => (k === i ? { ...r, ...part } : r)));
  const now = rows.filter((r) => (r.from || '') <= today() && (!r.to || r.to >= today())), sum = now.reduce((n, r) => n + (r.ratio || 0), 0);
  return (<div class="team-sp">
      <div class="team-sp-r team-jn th"><span>组</span><span>每天投入</span><span>开始日期</span><span>结束日期</span><span /></div>
      {rows.map((r, i) => {
        const at = `第 ${i + 1} 段，`;
        return (<div class="team-sp-r team-jn" key={i}>
            <C.Select value={r.groupId ?? ''} aria-label={`${at}组`} onChange={(x) => put(i, { groupId: x })} options={groups.map((g) => ({ v: g.id, label: g.name }))} />
            <C.Num value={r.ratio ?? null} unit="%" max={100} step={10} aria-label={`${at}每天投入`} onChange={(x) => put(i, { ratio: x })} />
            {r.from && r.from < today()
              ? <span class="mut fixed num">{U.md(r.from)} 起</span>
              : <C.Date plain value={r.from || undefined} min={today()} aria-label={`${at}开始日期，不填即今日起`} onChange={(d) => put(i, { from: d || null })} />}
            <C.Date plain value={r.to || undefined} min={r.from && r.from > today() ? r.from : today()} aria-label={`${at}结束日期，不填即长期`} onChange={(d) => put(i, { to: d || null })} />
            <C.IconBtn icon="x" sm label={`删除第 ${i + 1} 段`} onClick={() => set(rows.filter((_, k) => k !== i))} />
          </div>);
      })}
      <div class="team-sp-f">
        <C.Btn sm icon="plus" onClick={() => set([...rows, { groupId: groups.find((g) => !rows.some((r) => r.groupId === g.id))?.id ?? null, ratio: Math.max(0, max - sum), from: null, to: null }])}>添加一段</C.Btn>
        <span class={sum > max ? 't-bad' : 'cap'}>{sp(`今日合计 ${sum}%，每天最多投入 ${max}%`)}</span>
      </div>
    </div>);
}
const Team = (f: Put, v: TeamForm, { opts, set }: PersonCtx) => {
  const rows = v.joins ?? [], many = v.many ?? split(rows), max = v.max ?? 100;
  return [
    many
      ? f('joins', {
        label: '所属组和投入',
        note: '不填开始日期即今日起，不填结束日期即长期。今日以前的记录不变',
        render: () => <Joins rows={rows} groups={opts.groups} max={max} set={(joins) => set({ joins, ...joins.length ? { apart: false } : {} })} />,
      })
      : f('groupId', {
        kind: 'select',
        label: '所属组',
        options: [
          ...opts.groups.map((g) => ({ v: g.id, label: g.name })),
          { v: '', label: '暂未分组（待组长确定）' },
          { v: APART, label: '不分组（不参与任务安排）' },
        ],
        value: v.groupId ?? (v.apart ? APART : ''),
        onChange: (x: string) => {
          const groupId = x && x !== APART ? x : null;
          set({ groupId, joins: null, apart: x === APART, ...groupId && !v.max ? { max: 100 } : {} });
        },
      }),
    (many || v.groupId) && f('max', { kind: 'pct', label: '每天最多投入', note: many ? '各组投入合计不能超过此数' : '有管理或会议等固定事务的，可适当调低' }),
    !many && v.groupId && (<p class="team-hint" key="many">
        同时参加几个组，或者先后在不同的组？
        <C.Btn sm onClick={() => set({ many: true, joins: [{ groupId: v.groupId, ratio: max, from: rows[0]?.from ?? null, to: null }] })}>分段填写</C.Btn>
      </p>),
  ];
};

/** 开发经理管哪些组。只有管理员能定 */
const Scope = (f: Put, v: PersonForm, { opts, set }: PersonCtx) => {
  if (!v.roles?.includes('开发经理')) return null;
  const some = Array.isArray(v.scope), text = v.scope === '全部' ? '全部组' : Array.isArray(v.scope) ? v.scope.map((i) => opts.groups.find((g) => g.id === i)?.name).join('、') || '无' : '未指定';
  return f('scope', {
    label: '管理的组',
    note: '指定以后，可以直接划转工作和更正这些组的历史；未指定的只办日常事务',
    render: (p) => (store.me().level < 5
      ? <p class="mut r">{text}<span class="cap r">{icon('lock', 12)}由管理员指定</span></p>
      : <>
          <C.Seg<string>
            label="管理的组"
            value={some ? '几个' : v.scope === '全部' ? '全部' : ''}
            onChange={(x) => set({ scope: x === '全部' ? '全部' : x ? [] : null })}
            options={[{ v: '', label: '未指定' }, { v: '全部', label: '全部组' }, { v: '几个', label: '指定的组' }]}
          />
          {some && <C.TagPick id={p.id} value={v.scope as Id[]} placeholder="添加组" options={opts.groups} onChange={(scope) => set({ scope })} />}
        </>),
  });
};

const EmpNo = (f: Put, v: PersonForm) => {
  // 统一账号登录的，工号就是账号，只有管理员能改
  const can = !v.personId || act.can('person.edit', { personId: v.personId, empNo: `${v.empNo}-` }).ok;
  return can
    ? f('empNo', { label: '工号', note: '选填，不能重复' })
    : f('empNo', {
      label: '工号',
      render: () => <p class="mut r">{v.empNo || '未填写'}<span class="cap r">{icon('lock', 12)}调整工号请联系管理员</span></p>,
    });
};
const Dates = (f: Put, set: PersonCtx['set']) => (<div class="team-f2" key="dates">
    {f('joinOn', { kind: 'date', label: '到岗日', hint: '不填即今日起计入', onChange: (d: Day) => set({ joinOn: d || null }) })}
    {f('leaveOn', { kind: 'date', label: '最后在职日', hint: '计入至当日', onChange: (d: Day) => set({ leaveOn: d || null }) })}
  </div>);

form('person.add', {
  submit: '添加人员',
  list: true,
  body: (f, v, ctx) => [
    f('name', { label: '姓名' }),
    Team(f, v, ctx),
    Roles(f, v, ctx),
    Scope(f, v, ctx),
    <Fold key="more" label="工号、到岗日和最后在职日（选填）" open={!!(v.empNo || v.joinOn || v.leaveOn)}>
      {EmpNo(f, v)}
      {Dates(f, ctx.set)}
    </Fold>,
  ],
});

type Line = Pick<TaskRow, 'fullName' | 'datesText'>;
const openTasks = (id: Id): Line[] => q.person(id, { days: 1 })?.tasks ?? [];
// 离开的人不写“超出 120%”，写哪几条要换人
const leaving = (pv: Pick<Preview, 'changes'>, v: { personId: Id }) => {
  const list = openTasks(v.personId);
  return [
    { title: `需要换人的任务（${list.length} 项）`, rows: list.map((t) => ({ name: t.fullName, sub: t.datesText })) },
    { title: '变更内容', rows: pv.changes.map((name) => ({ name })) },
  ];
};
form('person.edit', {
  submit: (v) => (v.active === false ? '移出名单' : '保存'),
  impact: (pv, v) => (v.active === false ? leaving(pv, v) : listFirst(pv, v)),
  body: (f, v, ctx) => {
    const q0 = store.state.people[v.personId];
    return [
      Team(f, v, ctx),
      ctx.opts.past.length > 0 && <p class="cap" key="past">{sp(`以前：${ctx.opts.past.join('；')}`)}</p>,
      Roles(f, v, ctx),
      Scope(f, v, ctx),
      <Fold
        key="more"
        label={['姓名', v.empNo ? `工号 ${v.empNo}` : '工号', '到岗日和最后在职日'].join('、')}
        open={v.name !== q0?.name || !!(v.joinOn || v.leaveOn) || wrong(ctx.pv, 'name', 'empNo', 'joinOn', 'leaveOn')}
      >
        {f('name', { label: '姓名' })}
        {EmpNo(f, v)}
        {Dates(f, ctx.set)}
      </Fold>,
      f('active', { kind: 'check', text: '在人员名单中', sub: '取消勾选后将移出名单，历史记录保留。' }),
      v.active === false && openTasks(v.personId).length > 0 && (<p class="team-hint" key="go">
          可先将任务转交他人，再移出名单。
          <C.Btn sm onClick={() => { U.close(); U.to('person', v.personId); }}>查看任务并换人</C.Btn>
        </p>),
    ];
  },
});

/* ───── 请假 ───── */

interface LeaveForm { personId?: Id | null; from?: Day | null; to?: Day | null; why?: string | null }
type LeaveCtx = { opts: { whys: string[] }; set: FormCtx['set'] };
interface Range { from: Day; to: Day }

/** 起止日期。已经开始的只能改结束日；开始日挪过了结束日，结束日跟着走 */
const Days = (f: Put, v: Pick<LeaveForm, 'from' | 'to'>, set: FormCtx['set'], started = false) => (<div class="team-f2" key="days">
    {started
      ? f('from', { label: '开始日期', render: () => <p class="mut fixed num">{U.cn(v.from!)}<span class="cap">已开始</span></p> })
      : f('from', { kind: 'date', label: '开始日期', onChange: (d: Day) => set({ from: d, ...d && (v.to || '') < d ? { to: d } : {} }) })}
    {f('to', { kind: 'date', label: '结束日期', min: started ? U.iso(U.day(today()) - 1) : v.from || undefined })}
  </div>);
const LENT = '借调';
const Why = (f: Put, v: LeaveForm, { opts, set }: LeaveCtx) => {
  const why = v.why || '', lent = why.startsWith(LENT), kind = lent ? LENT : why;
  return [
    f('why', {
      kind: 'seg',
      label: '类型',
      value: kind,
      // 导入的、1.x 带来的说法不在这几样里，照原样列出来，不替人改
      options: opts.whys.includes(kind) || !kind ? opts.whys : [...opts.whys, kind],
    }),
    lent && f('to-where', {
      label: '借调去向',
      note: '选填',
      placeholder: '例如：支持接入组',
      value: why.slice(LENT.length).replace(/^：/, ''),
      onChange: (text: string) => set({ why: text ? `${LENT}：${text}` : LENT }),
    }),
  ];
};
// 请假的人自己不列“负载变化”：那几天本来就是空的，要看的是被影响的任务和班次
const leaveImpact = (pv: Pick<Preview, 'impact'>, v: LeaveForm) => peopleFirst(() => [v.personId])(
  { ...pv, impact: pv.impact && { ...pv.impact, people: [] } },
  v
);

form('leave.add', {
  submit: '登记请假',
  impact: leaveImpact,
  body: (f, v, ctx) => [
    // 从谁那里进来的就是谁：只读
    ctx.payload.personId
      ? f('personId', { label: '请假人员', render: () => <b>{store.state.people[ctx.payload.personId!].name}</b> })
      : f('personId', { kind: 'select', label: '请假人员', options: byGroups(ctx.opts.people) }),
    Days(f, v, ctx.set),
    Why(f, v, ctx),
  ],
});
form('leave.edit', {
  submit: '保存',
  wait: '调整日期或类型后，将在此显示影响。',
  impact: leaveImpact,
  body: (f, v, ctx) => [Days(f, v, ctx.set, ctx.opts.started), Why(f, v, ctx)],
});
const freed = () => [{ title: '变更内容', rows: [{ name: '请假期间恢复为可安排任务' }] }];
const begun = (x: Range | undefined) => !!x && x.from < today();
const leaveOf = (p: { personId: Id; leaveId: Id }) => store.state.people[p.personId]?.leaves.find((l) => l.id === p.leaveId);
form('leave.remove', {
  submit: (v) => (begun(leaveOf(v)) ? '提前结束' : '撤销请假'),
  impact: freed,
});
export const leaveActs = (personId: Id, l: Range & { id: Id }) => {
  const p = { personId, leaveId: l.id };
  const fix = actsOf([['past.fix', { kind: 'leave', id: l.id, personId }, '更正']]);
  return l.to < today() ? fix : [...actsOf([['leave.edit', p, '调整'], ['leave.remove', p, begun(l) ? '提前结束' : '撤销']]), ...begunFix(l, fix)];
};
/** 已经开始、还没结束的：以前的日子要管理员或管这个组的开发经理更正，别人不摆这个按钮 */
const begunFix = (x: Range, fix: ReturnType<typeof actsOf>) => (begun(x) ? fix.filter((a) => a.ok) : []);

/* ───── 需求外工作，和机动人力 ───── */

interface OtherForm {
  name?: string | null;
  /** 只知道一共几人天的：人数和每天投入由核心算。按人数填的是空的 */
  pd?: number | null;
  /** 只在抽屉里用：选了按总人天，数还没填 */
  total?: boolean;
}
const others = (): Record<Id, Other> => store.state.others;
const WHO = 'g:';
/** 占多少。人的只问每天投入；组的可以按人数，也可以只填一共几人天 */
function Much(f: Put, v: OtherForm, set: FormCtx['set'], one: boolean, words: [count: string, ratio: string]): Kids {
  const total = !one && (v.total ?? v.pd != null);
  return [
    !one && f('total', {
      kind: 'seg',
      label: '工作量填写方式',
      value: total,
      options: [{ v: false, label: '按人数' }, { v: true, label: '按总人天' }],
      onChange: (x: boolean) => set({ total: x, pd: x ? 0 : null }),
    }),
    total
      ? f('pd', {
        label: '总工作量',
        hint: '平均分到起止日期内的每个工作日',
        render: (p) => (<C.Num id={p.id} bad={p.bad} value={v.pd || null} unit="人天" onChange={(x) => p.onChange(x ?? 0)} />)
      })
      : (<div class="team-f2" key="much">
          {!one && f('count', { kind: 'num', label: words[0], unit: '人', step: 0.5 })}
          {f('ratio', { kind: 'pct', label: words[1] })}
        </div>),
  ];
}
form('other.add', {
  submit: (v) => (v.kind ? '机动人力' : '登记需求外工作'),
  // 按总人天填的，约每天几人写在“变更内容”里
  impact: (pv, v) => (v.pd ? listFirst(pv, v) : peopleFirst(() => [v.personId])(pv, v)),
  reasons: ['补登记', '短期超出，可以承担'],
  body: (f, v, { opts, set }) => [
    f('name', { label: v.kind ? '预留用途' : '工作内容', placeholder: v.kind ? '例如：线上问题处理' : '例如：值班、培训、支持其他部门' }),
    v.kind
      ? f('groupId', { kind: 'select', label: '所属组', options: opts.groups.map((g) => ({ v: g.id, label: g.name })) })
      : f('personId', {
        kind: 'select',
        label: '负责组或人员',
        options: opts.groups.map((g) => ({
          group: g.name,
          items: [
            { v: WHO + g.id, label: `${g.name}（暂不指定人员）` },
            ...opts.people.filter((p) => p.groupIds.includes(g.id)).map((p) => ({ v: `${p.id}@${p.groupIds.length > 1 && v.personId === p.id && !v.groupId ? '' : g.id}`, label: p.name })),
          ],
        })),
        value: v.personId ? `${v.personId}@${v.groupId ?? ''}` : v.groupId ? WHO + v.groupId : null,
        onChange: (x: string) => set(
          x.startsWith(WHO)
            ? { personId: null, groupId: x.slice(WHO.length) }
            : { personId: x.split('@')[0], groupId: x.split('@')[1] || null, count: 1, pd: null }
        ),
      }),
    Much(f, v, set, !!v.personId, v.kind ? ['预留人数', '每人每天预留'] : ['安排人数', '每天投入']),
    Days(f, v, set),
  ],
});
form('other.edit', {
  submit: '保存',
  impact: (pv, v) => (v.pd ? listFirst(pv, v) : peopleFirst(() => [others()[v.otherId]?.personId])(pv, v)),
  body: (f, v, ctx) => [
    f('name', { label: others()[v.otherId]?.kind ? '预留用途' : '工作内容' }),
    Much(f, v, ctx.set, !!ctx.opts.byPerson, ['人数', '每天投入']),
    Days(f, v, ctx.set, ctx.opts.started),
  ],
});
form('other.remove', {
  submit: (v) => (begun(others()[v.otherId]) ? '提前结束' : '删除'),
  impact: peopleFirst((v) => [others()[v.otherId]?.personId]),
});
export const otherActs = (id: Id) => {
  const o = others()[id];
  if (!o) return [];
  const fix = actsOf([['past.fix', { kind: 'other', id }, '更正']]);
  return o.to < today()
    ? fix
    : [
      ...actsOf([['other.edit', { otherId: id }, o.kind ? '调整或动用' : '调整'], ['other.remove', { otherId: id }, begun(o) ? '提前结束' : '删除']]),
      ...begunFix(o, fix),
    ];
};
/** 近四周已经结束的，收着。列出来是为了登记错了能更正 */
export const Ended = ({ rows, line: Row }: { rows: PersonView['ended']; line: (p: { name: Kids; text: Kids; act: Kids }) => Kids }) => (
  rows.length > 0 && (<div class="team-end">
      <Fold label={`近期已结束 ${rows.length} 项`} open={false}>
        {rows.map((x) => (
          <Row
            key={x.id}
            name={x.name}
            text={x.text}
            act={<C.Acts sm acts={x.kind === 'leave' ? leaveActs(x.personId, x) : otherActs(x.id)} />}
          />
        ))}
      </Fold>
    </div>)
);

/* ───── 更正已经发生的记录 ───── */

form('past.fix', {
  submit: '更正',
  wait: '更正日期或数值后，将在此显示变化。',
  list: true,
  reasons: ['登记有误', '漏登记，事后补录'],
  body: (f, v, { opts, set }) => [
    <div class="team-f2 fix" key="fields">
      {opts.fields.map(({ key, name }) => f(`fields.${key}`, {
        kind: key === 'ratio' ? 'pct' : key === 'count' ? 'num' : 'date',
        label: name,
        ...key === 'count' ? { unit: '人', step: 0.5 } : key === 'ratio' ? {} : { max: today() },
        value: v.fields?.[key],
        onChange: (x: Day | number) => set({ fields: { ...v.fields, [key]: x } }),
      }))}
    </div>,
    f('fields', { render: () => null }),
  ],
});
export const personNote = (p: Person) => sp(
  [
    p.joinOn && p.joinOn > today() && `${U.cn(p.joinOn)}到岗`,
    p.leaveOn && `最后在职日 ${U.cn(p.leaveOn)}`,
  ]
    .filter(Boolean)
    .join('，')
);
