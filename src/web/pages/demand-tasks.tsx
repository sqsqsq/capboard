// 全部任务：跨需求、跨组、跨火车看每一项分工。按火车、班次、负责组、风险筛选，条件可以存下来常用。
import { q } from '../../plan/query.ts';
import { say } from '../../plan/say.ts';
import type { Id } from '../../plan/types.ts';
import { U } from '../ui/base.tsx';
import type { ListCol } from '../ui/list.tsx';
import { store } from '../ui/store.ts';
import { ifCan } from './version.tsx';
import type { TaskLine } from './types.ts';

const C = U.C, sp = (t: string) => say.sp(t);

/** 需求、任务两页共用的页签 */
export const DemandTabs = ({ cur }: { cur: 'list' | 'tasks' }) => (
  <C.Tabs cur={cur} items={[{ id: 'list', href: U.href('demand'), label: '需求' }, { id: 'tasks', href: U.href('demand/tasks'), label: '任务' }]} />
);

/** 各角色默认看哪几列。改过的以本人的为准 */
const SHOW: Record<string, string[]> = {
  开发经理: ['shift', 'version', 'group', 'who', 'end', 'must', 'risk'],
  测试经理: ['shift', 'plan', 'group', 'who', 'left', 'end', 'risk'],
  开发组长: ['shift', 'who', 'left', 'ratio', 'end', 'must', 'risk'],
  测试组长: ['shift', 'waits', 'who', 'left', 'plan', 'risk'],
  'SE 组长': ['rr', 'version', 'group', 'hand', 'must', 'risk'],
  SE: ['rr', 'docs', 'version', 'check', 'shift', 'group', 'waits'],
  产品: ['rr', 'shift', 'state', 'end', 'hand', 'risk'],
  开发: ['group', 'ratio', 'shift', 'must', 'waits', 'state'],
  测试: ['group', 'ratio', 'version', 'shift', 'waits', 'plan'],
  管理员: ['group', 'who', 'state', 'end', 'risk']
};
const NEAR: [string, string][] = [['', '不限日期'], ['7', '近 7 天截止'], ['30', '近 30 天截止'], ['60', '近 60 天截止']];
const PHASES = ['设计', '开发', '返修', '配合测试', '测试'];
const KEYS = ['shift', 'group', 'comp', 'phase', 'state', 'risk', 'near', 'q'];
const list = (v: string) => v.split(',').filter(Boolean);

export function Tasks() {
  const see = U.useTrains('tasks'), [shift, setShift] = U.useQuery('shift'), [group, setGroup] = U.useQuery('group'), [phase, setPhase] = U.useQuery('phase'), [comp, setComp] = U.useQuery('comp'), [pick, setPick] = U.useQuery('pick'),
    [state, setState] = U.useQuery('state'), [risk, setRisk] = U.useQuery('risk'), [near, setNear] = U.useQuery('near'), [text, setText] = U.useQuery('q');
  const s = store.state, trainIds = see.all ? undefined : see.ids;
  const d = q.tasks({ trainIds, shiftIds: list(shift), groupIds: list(group), componentIds: list(comp), phases: list(phase), state: state === 'done' || state === 'all' ? state : '', risk, near: +near || 0, text });
  const favs = U.useFilters('tasks', KEYS, { see, valid: { shift: (i) => !!s.shifts[i], group: (i) => i === 'none' || !!s.groups[i], comp: (i) => i === 'none' || !!s.components[i], risk: (i) => d.risks.includes(i) } });
  const role = U.myRole(Object.keys(SHOW)), off = (key: string) => !(SHOW[role] ?? SHOW.开发经理).includes(key);
  const n = d.rows.length, bad = d.rows.filter((r) => r.risks.some((x) => x !== '人员待落实')).length, loose = d.rows.filter((r) => r.risks.includes('人员待落实')).length;
  // 默认只看未完成的；换成已完成、全部状态的，和全部的比
  const total = favs.on ? q.tasks({ trainIds, state: state ? 'all' : '' }).rows.length : n;
  const day = (r: TaskLine) => (r.doneOn ? sp(`${U.cn(r.doneOn)}完成`) : r.end ? sp(`${r.guess ? '约 ' : ''}${U.cn(r.end)}`) : '待定');
  // 一个人、一个班次不从中间断开
  const each = (t: string) => t.split('、').map((x, i, l) => <span key={x} class="nw">{x}{i < l.length - 1 && '、'}</span>);
  /** 一个班次一行；预计要改期的，计划和预计之间可以折行 */
  const shifts = (t: string) => t.split('、').map((x) => <div key={x}>{x.split('，').map((y, k, m) => <span key={y} class="nw">{y}{k < m.length - 1 && '，'}</span>)}</div>);
  const cols: ListCol<TaskLine>[] = [
    {
      key: 'name', label: '任务', must: true, by: (r) => `${r.demand} ${r.name}`,
      render: (r) => <div><C.Name to={['task', r.id]}>{r.name}</C.Name><div class="cap">{sp(`${r.demand}　${r.phase}`)}</div>{d.moving[r.id] && <div class="cap">{d.moving[r.id]}</div>}</div>
    },
    { key: 'rr', label: 'RR', width: '116px', off: off('rr'), by: (r) => r.rr, render: (r) => <span class="code">{r.rr}</span> },
    { key: 'docs', label: 'SR、AR', width: '132px', off: off('docs'), text: (r) => r.docs.join('、'), render: (r) => <span class="code">{r.docs.join('、')}</span> },
    {
      key: 'shift', label: '班次', width: '148px', off: off('shift'), by: (r) => r.shift,
      head: <span class="term" {...U.tip('按当前计划的班次，已上车、已发布的按实际。预计改期的同时写明预计班次')}>班次</span>, render: (r) => shifts(r.shift)
    },
    { key: 'version', label: '部件版本', width: '152px', off: off('version'), by: (r) => `${r.component} ${r.version}`.trim(), render: (r) => <>{r.component || <span class="mut">不分部件</span>}{r.version && <div class="code cap">{r.version}</div>}</> },
    { key: 'check', label: '核实情况', width: '124px', off: off('check'), by: (r) => r.check, render: (r) => r.check },
    { key: 'group', label: '负责组', width: '116px', off: off('group'), by: (r) => r.group, render: (r) => r.group },
    { key: 'who', label: '执行人', width: '136px', off: off('who'), by: (r) => r.who, render: (r) => each(r.who) },
    { key: 'state', label: '当前进度', width: '112px', off: off('state'), by: (r) => r.state, render: (r) => <C.Status text={r.state} tone={r.tone} /> },
    { key: 'left', label: '剩余工作量', width: '112px', num: true, off: off('left'), by: (r) => r.left, render: (r) => (r.unsized ? '待估' : r.left === null ? '' : <span class="nw">{sp(`${+r.left.toFixed(2)} 人天`)}</span>) },
    { key: 'ratio', label: '每天投入', width: '116px', off: off('ratio'), by: (r) => r.ratio, render: (r) => r.ratio.replace(/^每天投入/, '') },
    { key: 'plan', label: '计划日期', width: '128px', off: off('plan'), by: (r) => r.plan, render: (r) => <span class="nw">{r.plan}</span> },
    { key: 'end', label: '预计完成', width: '116px', off: off('end'), by: (r) => r.doneOn ?? r.end, render: day },
    { key: 'must', label: '最晚就绪日', width: '116px', off: off('must'), by: (r) => r.must, render: (r) => (r.must ? U.cn(r.must) : '') },
    { key: 'waits', label: '前序任务', width: '148px', off: off('waits'), text: (r) => r.waits.join('、'), render: (r) => (r.waits.length ? <C.Clip text={r.waits.join('、')} /> : <span class="mut">无</span>) },
    { key: 'hand', label: '等待谁处理', width: '132px', off: off('hand'), by: (r) => r.handText, render: (r) => r.handText },
    { key: 'risk', label: '风险', width: '148px', off: off('risk'), by: (r) => r.risk, render: (r) => r.risk && <span class={r.risks[0] === '晚于截止日' ? 't-bad' : 't-warn'}>{sp(r.risk)}</span> }
  ];
  const { sel, setSel, note, ask, bulk } = U.useSel({ view: 'tasks', rows: d.rows, every: Object.values(s.tasks).filter((k) => k.state !== '已取消'), name: say.taskFull });
  const todo = sel.filter((i) => s.tasks[i].state === '等分配'), assign = todo.length > 0 && ifCan({ type: 'task.assignMany', payload: { taskIds: todo } }), hand = sel.length > 0 && ifCan({ type: 'hand.add', payload: { taskIds: sel } });
  return [
    <C.Head
      crumb="需求"
      say={!d.total && !favs.on ? '暂无任务' : [`${state === 'done' ? '已完成' : state === 'all' ? '共' : '未完成'} ${n} 项任务`, bad > 0 && [' · ', <span class="t-bad">{sp(`${bad} 项有延期或接手风险`)}</span>]]}
      sub={d.total || favs.on ? sp(`${see.text}${loose > 0 ? `；${loose} 项人员待落实` : ''}`) : undefined}
    />,
    <DemandTabs cur="tasks" />,
    favs.note,
    <div class="bar">
      <C.Scope s={see} />
      <span class="sp" />
      <C.Search value={text} onChange={setText} placeholder="搜索任务、单号、部件、人员" />
    </div>,
    <div class="bar">
      <U.GroupPick label="班次" all="全部班次" menu value={list(shift)} onChange={(l) => setShift(l.join(','))} options={d.shifts.map((k) => ({ v: k.id, label: k.name }))} />
      <U.GroupPick value={list(group)} menu onChange={(l) => setGroup(l.join(','))} options={[...d.groups.map((g) => ({ v: g.id, label: g.name })), { v: 'none', label: '待指定负责组' }]} />
      <U.GroupPick label="部件" all="全部部件" menu value={list(comp)} onChange={(l) => setComp(l.join(','))} options={[...d.comps.map((k) => ({ v: k.id, label: k.name })), { v: 'none', label: '不分部件' }]} />
      <U.GroupPick label="类型" all="全部类型" menu value={list(phase)} onChange={(l) => setPhase(l.join(','))} options={PHASES.map((v) => ({ v, label: v }))} />
      <C.Select sm value={state || '-'} aria-label="任务状态" onChange={(v: string) => setState(v === '-' ? '' : v)} options={[{ v: '-', label: '未完成' }, { v: 'done', label: '已完成' }, { v: 'all', label: '全部状态' }]} />
      <C.Select sm value={risk || '-'} aria-label="风险" onChange={(v: string) => setRisk(v === '-' ? '' : v)} options={[{ v: '-', label: '不限风险' }, ...d.risks.map((v) => ({ v, label: v }))]} />
      <C.Select sm value={near || '-'} aria-label="截止日期" onChange={(v: string) => setNear(v === '-' ? '' : v)} options={NEAR.map(([v, label]) => ({ v: v || '-', label }))} />
    </div>,
    note,
    // 从自己的组点“转交其他组”来的：先挑出要转的
    pick === 'hand' && !sel.length && (<C.Note
      title="请勾选要转交其他组的工作"
      action={<>{n > 0 && <C.Btn sm onClick={() => setSel(d.rows.map((r) => r.id))}>{sp(`选择全部 ${n} 项`)}</C.Btn>}<C.Btn sm quiet onClick={() => setPick('')}>取消</C.Btn></>}
    >可先按部件、班次筛选。选好后在页面底部点击“转交”</C.Note>),
    <section class="panel">
      <U.List<TaskLine>
        view="tasks" rows={d.rows} cols={cols} unit="项" file="任务" label="任务" by={see.code} filter={favs} total={total}
        sel={sel} onSel={(ids: Id[]) => setSel(ids)}
        picks={ask ? null : () => q.tasks({ state: 'all' }).rows.filter((r) => sel.includes(r.id))}
        to={(r) => ['task', r.id]}
        empty={favs.on
          ? <C.Empty title="未找到符合条件的任务">{sp(`查找范围：${see.text}${state ? '' : '，未完成的任务'}`)}</C.Empty>
          : <C.Empty title="暂无未完成的任务" action={!see.all && <C.Btn sm onClick={() => see.load('all')}>查看全部火车的任务</C.Btn>}>{see.all ? 'SE 分工后，任务会显示在这里' : sp(`当前范围：${see.text}`)}</C.Empty>}
      />
    </section>,
    <C.Bulk {...bulk}>
      {assign && <C.Act type="task.assignMany" payload={{ taskIds: todo }} sm pri={pick !== 'hand'} onDone={() => setSel(sel.filter((i) => !todo.includes(i) || store.state.tasks[i]?.state === '等分配'))}>{sp(`批量分配 ${todo.length} 项`)}</C.Act>}
      {hand && <C.Act type="hand.add" payload={{ taskIds: sel }} sm pri={!assign || pick === 'hand'} onDone={(r) => { setSel((r.left ?? []).map((k) => k.id)); setPick(''); }}>{sp(`转交 ${sel.length} 项`)}</C.Act>}
      {!assign && !hand && <span class="cap">可在“导出”中选择仅导出已选项</span>}
    </C.Bulk>
  ];
}
