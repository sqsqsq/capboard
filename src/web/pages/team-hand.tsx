// 跨组转交：发起、答复、预先安排接手人员的抽屉，组页上的那一栏，和一次转交的整页。
import type { Day, Id } from '../../plan/types.ts';
import { sp } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import type { Kids } from '../ui/kit.tsx';
import '../ui/shell.tsx';
import { Line } from './team.tsx';
import { Fold } from './fold.tsx';
import { form, wrong } from './forms.ts';
import { peopleFirst } from './team-forms.tsx';
import type { GroupView, HandView, PersonView } from './types.ts';

const { C } = U;
const today = () => store.today();
const pct = (now?: number | null) => [...new Set([10, 20, 30, 40, 50, 60, 70, 80, 100, now ?? 0])].filter(Boolean).sort((a, b) => a - b).map((n) => ({ v: String(n), label: `${n}%` }));

/* ───── 影响：先看班次，再看接收组装不装得下 ───── */
const Shifts = ({ rows }: { rows: { id: Id; name: string; text: string; tone: string }[] }) => rows.length > 0 && (<ul class="team-hd-s" aria-label="涉及的班次">
    {rows.map((k) => <li key={k.id}><b>{k.name}</b><C.Status t={k.tone === 'bad' ? 'bad' : 'idle'} text={k.text} wrap /></li>)}
  </ul>);
const Room = ({ name, text, short }: { name: string; text: string; short: boolean }) => <p class={U.cx('team-sum', short && 'warn')}><span><b>{name}</b>　{text}</span></p>;
/** 占满抽屉的表单没有右边那一栏，要留意的写在表单里 */
const Warns = ({ rows }: { rows: string[] }) => rows.length > 0 && (<div class="im team-hd-n" role="status">
    {rows.map((t) => <div key={t} class="im-w"><C.Mark t="warn" /><span>{sp(t)}</span></div>)}
  </div>);
/** 一项工作的头两行：名字，和现在是什么情况 */
const Work = ({ r }: { r: { id: Id; name: string; phase: string; state: string; who: string; left: number; repair: boolean } }) => (<div>
    <C.Name to={['task', r.id]}>{r.name}</C.Name>
    <div class="cap">{sp(r.repair ? '已完成，转交后续返修' : [r.phase, r.state, r.who, r.left > 0 && `剩余 ${+r.left.toFixed(2)} 人天`].filter(Boolean).join('，'))}</div>
  </div>);

/* ───── 发起 ───── */
form('hand.add', {
  wide: true,
  submit: (v, { pv }) => `${v.direct ? '直接划转' : '发起转交'}${pv.n ? ` ${pv.n} 项` : ''}`,
  // 清单可能很长，这次办几条、几条不办写在按钮旁边
  tally: (v, { pv }) => {
    const rows = pv.rows ?? [], bad = rows.filter((r) => !r.skip && r.why).length, off = rows.filter((r) => r.skip).length;
    return pv.n ? sp([`本次转交 ${pv.n} 项`, bad && `${bad} 项不能转交`, off && `${off} 项未选`].filter(Boolean).join('，')) : null;
  },
  reasons: ['调整分工', '该组不再负责此模块', '平衡各组工作量'],
  noImpact: true,
  body: (f, v, { opts, set, pv }) => {
    const rows = pv.rows ?? [], skip = v.skip ?? [], on = rows.filter((r) => !r.skip && !r.why).map((r) => r.id), groups = opts.groups.map((g) => ({ v: g.id, label: g.name }));
    const own = (id: Id, g: string) => { const tos = { ...v.tos }; if (g === '-') delete tos[id]; else tos[id] = g; set({ tos }); };
    return [
      f('toId', { kind: 'select', label: '接收组', options: opts.groups.map((g) => ({ v: g.id, label: sp((v.taskIds ?? []).length > 1 ? `${g.name}（可接收 ${g.n} 项）` : g.name) })) }),
      opts.canDirect && f('direct', { kind: 'check', text: '直接划转，无需接收组确认', sub: '双方组长会收到通知，须填写原因' }),
      <div class="team-f2" key="days">
        {f('day', { kind: 'date', label: '生效日期', note: '选填', min: today(), hint: v.direct ? '不填则立即生效' : '不填则接收当日生效' })}
        {!v.direct && f('replyBy', { kind: 'date', label: '希望答复日期', min: today() })}
      </div>,
      !!pv.doneN && f('done', { kind: 'check', text: sp(`同时转交已完成工作的后续返修（${pv.doneN} 项）`), sub: '同一需求中由原组完成、尚未发布的开发任务。任务记录不变' }),
      pv.sum && <p class="team-hint" key="sum" role="status">{pv.sum}</p>,
      <Shifts key="shifts" rows={pv.shifts ?? []} />,
      (pv.rooms ?? []).map((k) => <Room key={k.id} {...k} />),
      <Warns key="warns" rows={pv.warnings} />,
      !v.direct && f('note', { label: '说明', note: '选填', placeholder: '例如：该模块后续由贵组维护' }),
      rows.length > 0 && f('skip', {
        label: '转交的工作', note: '取消勾选的不转交',
        render: () => (<div class="team-hd-t team-hd-w"><C.Table<(typeof rows)[number]>
            name="handadd" label="转交的工作" rows={rows} sel={on} onSel={(ids) => set({ skip: [...skip.filter((i) => !rows.some((r) => r.id === i)), ...rows.filter((r) => !r.why && !ids.includes(r.id)).map((r) => r.id)] })} canSel={(r) => r.why || (r.withId && skip.includes(r.withId) ? '随所属任务转交' : false)}
            cols={[
              { key: 'name', label: '工作', render: (r) => <><Work r={r} />{r.extra && !r.repair && <div class="cap">随所属任务一并转交</div>}</> },
              ...rows.length > 1 && groups.length > 1 ? [{ key: 'to', label: '接收组', width: '148px', render: (r: (typeof rows)[number]) => !r.withId && <C.Select sm value={r.own ?? '-'} aria-label={`${r.name}，接收组`} onChange={(x) => own(r.id, x)} options={[{ v: '-', label: '同上' }, ...groups]} /> }] : [],
              { key: 'see', label: '转交后', width: '260px', render: (r) => (r.why ? <C.Status t="idle" text={r.why} wrap /> : r.skip ? <span class="mut">不转交</span> : r.see && <C.Status tone={r.see.tone} text={r.see.text} wrap />) }
            ]}
          /></div>)
      })
    ];
  }
});

/* ───── 答复 ───── */
type Item = { taskId: Id; how: '接收' | '退回' | null; why?: string | null; people?: Id[] | null; ratio?: number | null };
form('hand.reply', {
  wide: true,
  submit: (v) => {
    const yes = (v.items ?? []).filter((i) => i.how === '接收').length, no = (v.items ?? []).filter((i) => i.how === '退回').length;
    return [yes && `接收 ${yes} 项`, no && `退回 ${no} 项`].filter(Boolean).join('，') || '答复';
  },
  noImpact: true,
  body: (f, v, { opts, set, pv }) => {
    const items = (v.items ?? []) as Item[], put = (id: Id, part: Partial<Item>) => set({ items: items.map((i) => (i.taskId === id ? { ...i, ...part } : i)) as typeof v.items }), at = (id: Id) => items.find((i) => i.taskId === id);
    const wide = items.length > 1 && items.every((i) => i.how === items[0].how);
    return [
      <Shifts key="shifts" rows={opts.shifts} />,
      <Room key="room" name={opts.group} {...opts.room} />,
      items.length > 1 && <div class="team-hd-a" key="all">
        <C.Seg label="全部设为" value={wide ? items[0].how ?? '' : ''} options={[{ v: '接收', label: '全部接收' }, { v: '退回', label: '全部退回' }]} onChange={(x) => set({ items: items.map((i) => ({ ...i, how: x as Item['how'] })) as typeof v.items })} />
      </div>,
      f('items', {
        label: '逐项答复',
        render: () => (<div class="team-tp team-hd-w">{opts.rows.map((r) => {
          const i = at(r.id);
          if (!i) return null;
          return (<section class="team-tp-r" key={r.id}>
              <div class="team-tp-h"><Work r={r} /><span class="sp" /><C.Seg label={r.name} value={i.how ?? ''} options={[{ v: '接收', label: '接收' }, { v: '退回', label: '退回' }, { v: '', label: '暂不答复' }]} onChange={(x) => put(r.id, { how: (x || null) as Item['how'] })} /></div>
              {i.how === '接收' && <div class="team-hd-r"><C.Status tone={r.see.tone} text={r.see.text} wrap /></div>}
              {i.how === '接收' && opts.members.length > 0 && !r.repair && r.phase !== '配合测试' && f(`items.${r.id}.people`, {
                label: '接手人员', note: '选填，可稍后安排',
                render: (p) => <C.TagPick id={p.id} bad={p.bad} value={i.people ?? []} placeholder="添加人员" options={opts.members} onChange={(ids) => put(r.id, { people: ids })} />
              })}
              {i.how === '退回' && f(`items.${r.id}.why`, { label: '退回原因', render: (p) => <C.Text id={p.id} bad={p.bad} value={i.why ?? ''} placeholder="例如：本期无可用人力" onChange={(x) => put(r.id, { why: x })} /> })}
            </section>);
        })}</div>)
      }),
      <Warns key="warns" rows={pv.warnings} />
    ];
  }
});
form('hand.seat', {
  submit: '保存安排',
  wait: '选择人员后，将在此显示生效后的预计完成日。',
  impact: peopleFirst(),
  body: (f, v, { opts, set, pv }) => [
    opts.mode === '人数'
      ? f('count', { kind: 'num', label: '人数', unit: '人', step: 0.5 })
      : f('people', {
        label: '接手人员', note: '可选多人',
        render: () => (<div class="opts" role="group">{opts.cands.map((k) => {
          const on = (v.people ?? []).includes(k.id);
          return (<label class="opt" style={{ gridTemplateColumns: '16px minmax(0,1fr) auto' }} key={k.id}>
              <input type="checkbox" class="ck" checked={on} onChange={() => { const people = on ? v.people!.filter((i) => i !== k.id) : [...v.people ?? [], k.id]; set({ people, ownerId: people.includes(v.ownerId!) ? v.ownerId : people[0] ?? null }); }} />
              <span>{k.name}</span><span class={k.ok ? 'cap' : 'cap t-warn'}>{sp(k.text)}</span>
            </label>);
        })}</div>)
      }),
    opts.mode !== '人数' && opts.held > 1 && f('count', { kind: 'num', label: '计划人数', unit: '人', step: 1, hint: '尚未确定人选的，按人数继续预留' }),
    (v.people ?? []).length > 1 && f('ownerId', { kind: 'seg', label: '进度更新人', options: v.people!.map((i) => ({ v: i, label: store.state.people[i]?.name ?? '' })) }),
    <Fold key="more" label="调整每天投入" open={wrong(pv, 'ratio')}>{f('ratio', { kind: 'select', label: '每人每天投入', options: pct(v.ratio), onChange: (x: string) => set({ ratio: +x }) })}</Fold>
  ]
});
form('hand.edit', {
  submit: '保存调整',
  noImpact: true,
  body: (f, _, { opts }) => [
    <div class="team-f2" key="days">
      {f('day', { kind: 'date', label: '生效日期', min: opts.today, hint: opts.set ? undefined : '不填则接收当日生效' })}
      {opts.wait > 0 && f('replyBy', { kind: 'date', label: '希望答复日期', min: opts.today })}
    </div>,
    f('note', { label: '说明', note: '选填' })
  ]
});
form('hand.cancel', {
  submit: (v) => `确认取消 ${(v.taskIds ?? []).length} 项`,
  reasons: ['计划有变', '双方已另行协商'],
  noImpact: true,
  body: (f, v, { opts, set }) => f('taskIds', {
    label: '取消的工作',
    render: () => (<div class="opts" role="group">{opts.rows.map((r) => {
      const ids = v.taskIds ?? [], on = ids.includes(r.id);
      return (<label class="opt" style={{ gridTemplateColumns: '16px minmax(0,1fr) auto' }} key={r.id}>
          <input type="checkbox" class="ck" checked={on} onChange={() => set({ taskIds: on ? ids.filter((i) => i !== r.id) : [...ids, r.id] })} />
          <span>{r.name}{r.repair && '（后续返修）'}</span><span class="cap">{r.state}</span>
        </label>);
    })}</div>)
  })
});

/* ───── 组内交接：一个人要离开，他手上的活逐项交给谁 ───── */
type Give = { taskId: Id; how: '换人' | '待定' | '收尾' | '暂不处理'; toId?: Id | null };
form('hand.crew', {
  wide: true,
  submit: (v) => ((v.rows ?? []).some((r) => r.how !== '暂不处理') ? '保存交接安排' : '取消原安排'),
  noImpact: true,
  body: (f, v, { opts, set, pv }) => {
    const rows = (v.rows ?? []) as Give[], at = (id: Id) => rows.find((r) => r.taskId === id), val = (r: Give) => (r.how === '换人' ? r.toId ?? '' : r.how);
    const put = (ids: Id[], x: string) => set({ rows: rows.map((r) => (ids.includes(r.taskId) ? { taskId: r.taskId, ...x === '待定' || x === '收尾' || x === '暂不处理' ? { how: x, toId: null } : { how: '换人' as const, toId: x } } : r)) });
    const more = (fine: boolean) => [{ v: '待定', label: '人员待定' }, ...opts.stay ? [{ v: '收尾', label: sp(`${opts.name} 继续收尾`) }] : [], { v: '暂不处理', label: fine ? '无需交接' : '暂不处理' }];
    const busy = opts.rows.filter((r) => !r.fine && !r.why).map((r) => r.id), later = rows.filter((r) => r.how === '暂不处理' && busy.includes(r.taskId)).map((r) => r.taskId);
    return [
      f('day', { kind: 'date', label: '交接日期', min: opts.today, hint: '当日起由接手人员负责', onChange: (d: Day) => set({ day: d }) }),
      f('rows', {
        label: '逐项安排',
        render: () => (<div class="team-hd-w">
          {busy.length > 1 && <div class="team-hd-a flush">
            <span class="cap">{sp(`${busy.length} 项需要交接的统一设为`)}</span>
            <C.Select sm value={(l => (l.length === 1 ? l[0] : '-'))([...new Set(rows.filter((r) => busy.includes(r.taskId)).map(val))])} aria-label="需要交接的工作统一设为" onChange={(x) => x !== '-' && put(busy, x)} options={[{ v: '-', label: '逐项设置' }, ...opts.members.map((m) => ({ v: m.id, label: m.name })), ...more(false)]} />
          </div>}
          <div class="team-hd-t"><C.Table<(typeof opts.rows)[number]>
            name="handcrew" label="需要交接的工作" rows={opts.rows}
            cols={[
              { key: 'name', label: '工作', render: (r) => <Work r={r} /> },
              { key: 'by', label: '目前进度', width: '190px', render: (r) => <C.Status t={r.fine ? 'ok' : 'idle'} text={r.by} wrap /> },
              { key: 'to', label: '交接安排', width: '230px', render: (r) => {
                const g = at(r.id);
                if (r.why || !g) return <span class="mut">{r.why}</span>;
                const k = g.how === '换人' ? r.can.find((x) => x.id === g.toId) : null;
                return f(`rows.${r.id}`, { label: '', render: (p) => <>
                  <C.Select id={p.id} bad={p.bad} sm value={val(g)} aria-label={`${r.name}，交接安排`} onChange={(x) => put([r.id], x)} options={[...r.can.map((x) => ({ v: x.id, label: x.name })), ...more(r.fine)]} />
                  {k?.text && <div class={U.cx('cap', !k.ok && 't-warn')}>{sp(k.text)}</div>}
                </> });
              } }
            ]}
          /></div>
        </div>)
      }),
      rows.some((r) => r.how === '收尾') && <div class="team-f2" key="stay">
        {f('until', { kind: 'date', label: '收尾结束日', min: opts.last && opts.last > opts.today ? opts.last : opts.today, hint: '到期未完成的再次提醒' })}
        {f('ratio', { kind: 'select', label: `每天投入${opts.group}`, options: pct(v.ratio), onChange: (x: string) => set({ ratio: +x }) })}
      </div>,
      <Warns key="warns" rows={pv.warnings} />,
      opts.out && later.length > 0 && (<p class="team-hint" key="out">
          {sp(`${later.length} 项暂不处理。本组不再负责的，可转交其他组。`)}
          <C.Btn sm onClick={() => U.open('hand.add', { taskIds: later })}>转交其他组</C.Btn>
        </p>),
      opts.duties.length > 0 && <Fold key="duties" label={sp(`另有 ${opts.duties.length} 项职责需要交接`)} open={false}>
        <ul class="team-hd-s">{opts.duties.map((k) => <li key={k.text}><C.Name to={k.to}>{k.text}</C.Name><span class="cap">{k.note}</span></li>)}</ul>
      </Fold>
    ];
  }
});

/* ───── 人员页上的一栏：要离开，或者已经离开 ───── */
export const Leaving = ({ d }: { d: NonNullable<PersonView['leaving']> }): Kids => (<C.Sec title="工作交接">
    <section class="panel">
      {d.parts.map((k) => <Line key={k.id} name={store.state.groups[k.id]?.name} text={<C.Status tone={k.bad ? 'warn' : 'idle'} text={k.text} wrap />} act={<C.Acts acts={k.acts} sm />} />)}
      {d.duties.map((k) => <Line key={k.text} name={<C.Name to={k.to}>{k.text}</C.Name>} text={k.note} act={<C.Acts acts={[k.act]} sm />} />)}
      {d.todo.length > 0 && <div class="pad"><Fold label={sp(`本人工作台还有 ${d.todo.length} 项待办`)} open={false}>
        <ul class="team-hd-s">{d.todo.map((k) => <li key={k.id}>{k.to ? <C.Name to={k.to}>{k.text}</C.Name> : <span>{k.text}</span>}</li>)}</ul>
      </Fold></div>}
    </section>
  </C.Sec>);

/* ───── 组页上的一栏 ───── */
export const Hands = ({ d }: { d: GroupView }): Kids => d.hands.length > 0 && (<C.Sec title="转交和交接">
    <section class="panel">
      {d.hands.map((k) => (<Line
          key={k.id}
          name={<><C.Name to={['hand', k.id]}>{k.name}</C.Name><div class="cap">{sp(`${U.cn(k.on)}发起`)}</div></>}
          text={<>{k.text}<div><C.Status text={k.state} tone={k.tone} wrap /></div></>}
          act={<C.Acts acts={k.acts.filter((a) => a.ok)} sm />}
        />))}
    </section>
  </C.Sec>);

/* ───── 一次转交 ───── */
const STEP: Record<string, string> = { 待接收: 'warn', 待生效: 'idle', 已生效: 'ok', 已退回: 'bad' };
type Row = HandView['rows'][number];
function Hand({ id }: { id: Id }) {
  U.useLogs('hand', id);
  const d = q.hand(id);
  if (!d) return <C.Empty title="未找到该转交" action={<C.Btn href="#/team">返回团队</C.Btn>} />;
  return [
    <C.Head
      back={{ label: '团队', to: ['team', { group: d.to.id }] }}
      obj={d.name}
      crumb={sp(`${d.by} ${U.cn(d.on)}${d.direct ? '直接划转' : '发起'}`)}
      say={<C.Status text={d.state} tone={d.tone} wrap />}
      sub={sp([d.when, d.replyBy && !d.direct && d.rows.some((r) => r.step === '待接收') && `希望 ${U.cn(d.replyBy)}前答复`, d.left, d.reason && `说明：${d.reason}`].filter(Boolean).join('。'))}
      actions={[<C.Acts key="a" acts={d.acts.filter((a) => a.ok)} />]}
    />,
    d.open && (d.shifts.length > 0 || d.room) && <C.Sec title="交付影响">
      <section class="panel pad">
        <Shifts rows={d.shifts.map((k) => ({ id: k.id, name: k.name, tone: k.late ? 'bad' : 'idle', text: sp(k.late ? `${k.n} 项工作，其中 ${k.late} 项预计晚于截止日` : `${k.n} 项工作`) }))} />
        {d.room && <Room name={d.to.name} {...d.room} />}
      </section>
    </C.Sec>,
    <C.Sec title={d.own ? '交接的工作' : '转交的工作'} note={`${d.rows.length} 项`}>
      <section class="panel">
        <C.Table<Row>
          name="hand" label="转交的工作" rows={d.rows}
          cols={[
            { key: 'name', label: '工作', render: (r) => <><Work r={r} />{r.why && <div class="cap">{r.why}</div>}</> },
            { key: 'step', label: d.own ? '交接进度' : '转交进度', width: '120px', render: (r) => <C.Status text={r.step} tone={STEP[r.step] ?? 'idle'} /> },
            { key: 'group', label: '当前负责', width: '116px', render: (r) => r.group },
            { key: 'at', label: '交接时剩余', width: '116px', num: true, render: (r) => (r.at === null || r.repair ? '' : sp(`${pendingWord(r.step)}${+r.at.toFixed(2)} 人天`)) },
            { key: 'seat', label: '接手人员', width: '136px', render: (r) => (r.seat === '待安排' ? <span class="t-warn">待安排</span> : r.seat) },
            { key: 'risk', label: '交付风险', width: '168px', render: (r) => (r.risk || r.grew) && <span class="t-warn">{[r.risk, r.grew].filter(Boolean).join('；')}</span> },
            { key: 'acts', label: '操作', width: '132px', render: (r) => <C.Acts acts={r.acts} sm /> }
          ]}
        />
      </section>
    </C.Sec>
  ];
}
const pendingWord = (step: string) => (step === '已生效' ? '' : '约 ');
U.page('team/hand', { title: '跨组转交', render: (p) => <Hand id={p.id!} key={p.id!} /> });
