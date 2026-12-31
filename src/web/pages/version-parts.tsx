// 部件版本：登记过的每一个版本，核实、更正、合并都从这里办；一列火车的版本也从这里一次配好。
import { pasteVers, verRows, type CellSay } from '../../plan/act-ver.ts';
import { q as Q } from '../../plan/query.ts';
import { say as S } from '../../plan/say.ts';
import type { Id } from '../../plan/types.ts';
import { U } from '../ui/base.tsx';
import type { Kids } from '../ui/kit.tsx';
import type { ListCol } from '../ui/list.tsx';
import { act, checks, store } from '../ui/store.ts';
import { form, type OptsOf, type ValsOf } from './forms.ts';
import type { PartRow } from './types.ts';
import { cellKey, VersionGrid, type Cell, type GridRow } from './version-grid.tsx';
import { ifCan, isMine } from './version.tsx';

const C = U.C, { cx, icon } = U, sp = S.sp;
const { useEffect } = U.hooks as typeof import('preact/hooks');

/** 火车与班次、部件版本两页共用的页签 */
export const VersionTabs = ({ cur }: { cur: 'trains' | 'parts' }) => {
  const n = Object.values(store.state.versions).filter((v) => !v.into).length;
  return <C.Tabs cur={cur} items={[{ id: 'trains', href: U.href('version'), label: '火车与班次' }, { id: 'parts', href: U.href('version', { tab: 'parts' }), label: '部件版本', n }]} />;
};

/** 正在核实到第几个、上次哪几个没查成 */
export const Checking = () => {
  const { now, lost, wrong } = checks, left = lost.filter((id) => store.state.versions[id]);
  if (now) return (<C.Note title={sp(`正在从 DevOps 核实：${now.done} / ${now.all} 个版本`)} action={<C.Btn sm onClick={() => checks.stop()}>停止核实</C.Btn>}>已登记的版本可继续使用，不必等待</C.Note>);
  if (!left.length) return null;
  return (<C.Note tone="warn" title={sp(`${left.length} 个版本未能核实`)} action={<C.Btn sm onClick={() => { void checks.add([...left]); }}>重新核实</C.Btn>}>{wrong || '暂时无法从 DevOps 取得结果。已登记的版本不受影响'}</C.Note>);
};

const STATES: Record<string, { label: string; test: (r: PartRow) => boolean }> = {
  '': { label: '全部状态', test: () => true },
  ok: { label: '已匹配 DevOps', test: (r) => r.say.word === '已匹配 DevOps' },
  wait: { label: '待核实', test: (r) => r.open && !r.say.ask },
  ask: { label: '待确认', test: (r) => r.say.ask },
  draft: { label: '规划中', test: (r) => r.draft },
  idle: { label: '未使用', test: (r) => r.use === '未使用' }
};
const KEYS = ['comp', 'state', 'off', 'q'] as const;
let looked = '';
export const Parts = () => {
  const d = Q.parts(), [comp, setComp] = U.useQuery('comp'), [state, setState] = U.useQuery('state'), [off, setOff] = U.useQuery('off'), [q, setQ] = U.useQuery('q');
  const favs = U.useFilters('parts', KEYS, { range: ['off'], valid: { comp: (i) => d.comps.some((k) => k.id === i) } }), key = q.trim().toLowerCase(), kept = STATES[state] ? state : '';
  const mine = d.rows.filter((r) => (!comp || r.componentId === comp)), live = mine.filter((r) => !r.off && !r.into);
  const rows = (off || key ? mine : live).filter((r) => STATES[kept].test(r) && (!key || `${r.no} ${r.component} ${r.was.join(' ')}`.toLowerCase().includes(key)));
  const cols: ListCol<PartRow>[] = [
    {
      key: 'name', label: '版本', must: true, by: (r) => `${r.component} ${r.no}`,
      render: (r) => <div><div class="cap">{r.component}{r.project && `（${r.project}）`}</div><b class="code vp-no">{r.no}</b>{(r.off || r.into) && <div class="cap">{r.into ? '已合并' : r.off}</div>}</div>
    },
    { key: 'say', label: 'DevOps 核实', width: '236px', by: (r) => r.say.word, render: (r) => <div><C.Status text={r.say.word} tone={r.say.tone} />{r.say.text && <div class="cap">{r.say.text}</div>}</div> },
    {
      key: 'use', label: '使用范围', width: '208px', by: (r) => r.shifts.length,
      render: (r) => <div>{r.use}{r.shifts.length > 0 && <div class="cap">{S.join(r.shifts.map((k) => k.short), 2)}</div>}</div>
    },
    { key: 'tasks', label: '任务', width: '84px', num: true, off: true, by: (r) => r.tasks, render: (r) => r.tasks || <span class="mut">0</span> },
    { key: 'docs', label: '单据', width: '84px', num: true, off: true, by: (r) => r.docs, render: (r) => r.docs || <span class="mut">0</span> },
    { key: 'by', label: '来源', width: '116px', off: true, by: (r) => r.by },
    {
      key: 'acts', label: '操作', width: '212px', act: true,
      render: (r) => (<span class="acts">
        {r.acts.slice(0, 1).map((a) => <C.Act key={a.type} act={a} sm />)}
        {r.open && !r.say.ask && !checks.now && <C.Btn sm quiet onClick={() => { void checks.add([r.id]); }}>{r.say.word === '已匹配 DevOps' ? '重新核实' : '核实'}</C.Btn>}
        {[...r.acts.slice(1), ...r.more].length > 0 && <C.More sm acts={[...r.acts.slice(1), ...r.more]} label={`更多：${r.no}`} />}
      </span>)
    }
  ];
  const open = rows.filter((r) => r.open), { sel, setSel, note, bulk } = U.useSel({ view: 'parts', rows, every: d.rows.filter((r) => r.open), unit: '个', able: open, name: (id) => { const r = d.rows.find((x) => x.id === id); return r ? sp(`${r.component} ${r.no}`) : id; } }), ask = live.filter((r) => r.say.ask).length, wait = live.filter((r) => !r.draft && r.say.word !== '已匹配 DevOps');
  // 打开页面补查几个还没核实过的，不多查；一次会话只做一回
  const me = store.me().id, never = d.rows.filter((r) => r.open && !r.off && !store.state.versions[r.id].miss && !store.state.versions[r.id].seen).slice(0, 8);
  useEffect(() => {
    if (looked === me || !never.length || !act.can('ver.check', {}).ok) return;
    looked = me;
    void checks.add(never.map((r) => r.id));
  }, [me]);
  const trains = Object.values(store.state.trains).filter((t) => t.status !== '归档' && isMine(t.id)), part = d.comps.find((k) => k.id === comp), gone = mine.filter((r) => r.off && !r.into).length;
  const seen = rows.length && kept === '' && !key;
  return [
    <C.Head
      crumb="版本"
      say={!d.rows.length ? '尚未登记部件版本' : [part ? sp(`${part.name} 已登记 ${live.length} 个版本`) : `已登记 ${live.length} 个部件版本`, ask > 0 && ['，', <span class="t-warn">{sp(`${ask} 个待确认`)}</span>]]}
      sub={!d.linked ? '未接入 DevOps，版本由看板登记' : d.why || (wait.length ? `${wait.length} 个尚未与 DevOps 匹配，不影响班次和分工使用` : '均已与 DevOps 匹配')}
      actions={[
        trains.length > 0 && (trains.length === 1
          ? <C.Act key="g" type="shift.vers" payload={{ trainId: trains[0].id }}>批量配置版本</C.Act>
          : <C.Pop key="g" width="220px" button={(p) => <button type="button" class="btn" {...p}>批量配置版本{icon('down', 12)}</button>}>
            {(shut) => trains.map((t) => <button key={t.id} type="button" class="mi one" onClick={() => { shut(); U.open('shift.vers', { trainId: t.id }); }}><C.Train color={t.color} name={t.name} /></button>)}
          </C.Pop>),
        <C.Act key="a" type="ver.add" payload={comp ? { componentId: comp } : {}} pri icon="plus">登记版本</C.Act>
      ]}
    />,
    <VersionTabs cur="parts" />,
    favs.note,
    <Checking />,
    <div class="bar">
      <C.Select sm value={comp || '-'} aria-label="部件" onChange={(x: string) => setComp(x === '-' ? '' : x)} options={[{ v: '-', label: '全部部件' }, ...d.comps.map((k) => ({ v: k.id, label: `${k.name}${k.project ? `（${k.project}）` : ''} ${k.n}` }))]} />
      <C.Select sm value={kept || '-'} aria-label="核实状态" onChange={(x: string) => setState(x === '-' ? '' : x)} options={Object.entries(STATES).map(([v, x]) => ({ v: v || '-', label: v ? `${x.label} ${mine.filter((r) => (off || !r.off) && !r.into && x.test(r)).length}` : x.label }))} />
      <C.Check label="含已移出" checked={!!off} onChange={(on) => setOff(on ? '1' : '')} />
      <span class="sp" />
      <C.Search value={q} onChange={setQ} placeholder="搜索版本号" />
    </div>,
    note,
    <section class="panel">
      <U.List<PartRow>
        view="parts" unit="个" label="部件版本" rows={rows} cols={cols}
        filter={favs} total={d.rows.filter((r) => (off || key ? true : !r.off && !r.into)).length}
        sel={d.can ? sel : undefined} onSel={setSel} canSel={(r) => !r.open && '该版本当前无需核实'}
        expand={(r) => <More r={r} />}
        empty={<C.Empty
          title={d.rows.length ? '未找到符合条件的版本' : '尚未登记部件版本'}
          action={<C.Act type="ver.add" payload={comp ? { componentId: comp, ...(q.trim() ? { rows: [{ componentId: comp, no: q.trim() }] } : {}) } : {}}>登记版本</C.Act>}
        >{d.rows.length && !key ? '请调整部件或状态' : key ? `没有匹配“${q.trim()}”的已登记版本。可登记这个版本，保存后自动从 DevOps 核实` : '登记后即可用于班次和分工，正式版本号未定时可先规划'}</C.Empty>}
      />
    </section>,
    seen || part ? (<p class="cap vp-r">
      <span>{sp(`${part ? '本部件' : '看板'}已登记 ${mine.filter((r) => !r.into).length} 个版本${gone ? `，含 ${gone} 个已移出备选` : ''}`)}</span>
      {part && d.linked && ifCan({ type: 'dir.refresh', payload: {} }) && <button type="button" class="lnk" onClick={() => U.open('dir.refresh', { compIds: [part.id] })}>查找其他版本</button>}
    </p>) : null,
    <C.Bulk {...bulk}>
      <C.Btn sm pri off={checks.now ? '正在核实，请稍候' : null} onClick={() => { void checks.add(sel.filter((id) => d.rows.some((r) => r.id === id && r.open))); setSel([]); }}>{`核实 ${sel.length} 个`}</C.Btn>
    </C.Bulk>
  ];
};
const More = ({ r }: { r: PartRow }) => (<div class="vp-more">
  {r.shifts.length > 0 && <div><h4>使用该版本的班次</h4><div class="vp-r">{r.shifts.map((k) => <span key={k.id} class="cap"><C.Name to={['shift', k.id]}>{k.name}</C.Name>{sp(` ${k.date}${k.released ? '已发布' : '发布'}`)}{k.was && k.was !== r.no && `，发布时为 ${k.was}`}</span>)}</div></div>}
  <p class="cap">{sp([`${r.by}`, `${r.tasks} 项任务使用`, `${r.docs} 条 SR、AR 使用`].join('，'))}</p>
  {r.was.length > 0 && <div><h4>更正记录</h4>{r.was.map((t) => <p key={t} class="cap">{t}</p>)}</div>}
</div>);

/* ───── 登记：一行一个，或者贴一段 ───── */

type AddVals = ValsOf<'ver.add'> & { paste?: string | null };
type AddRow = NonNullable<AddVals['rows']>[number];
form('ver.add', {
  noImpact: true,
  submit: (v: AddVals) => {
    const n = verRows(store.state, v.rows || []).filter((r) => ['新增', '恢复'].includes(r.state)).length;
    return n ? `登记 ${n} 个版本` : '登记版本';
  },
  body: (f, v: AddVals, { opts, set, pv }) => {
    const rows: AddRow[] = v.rows || [], said = pv.rows ?? verRows(store.state, rows), put = (i: number, part: Partial<AddRow>) => set({ rows: rows.map((r, n) => (n === i ? { ...r, ...part } : r)) }), last = rows.at(-1)?.componentId ?? v.componentId ?? null;
    const into = (text: string, i: number, componentId: Id | null) => {
      const got = pasteVers(store.state, text, componentId);
      if (got.length) set({ rows: [...rows.slice(0, i), ...got, ...rows.slice(i + 1)].filter((r, n, l) => r.no?.trim() || l.length === 1), paste: null });
    };
    const n = (k: string) => said.filter((r) => r.state === k).length;
    return [
      f('rows', {
        label: '部件和完整版本号',
        note: '可从 Excel、WPS 复制多行，粘贴到任一版本号中',
        render: () => (<div class="vp-add">
          {rows.map((r, i) => {
            const it = said[i], bad = it && ['有误', '待确认'].includes(it.state);
            return (<div key={i} class="vp-i">
              {f(`rows.${i}.componentId`, { render: (p) => <C.Select id={p.id} value={r.componentId ?? undefined} hint="选择部件" aria-label={`第 ${i + 1} 行的部件`} onChange={(componentId: string) => put(i, { componentId, same: null, apart: null })} options={opts.components.map((k) => ({ v: k.id, label: k.project ? `${k.name}（${k.project}）` : k.name }))} /> })}
              <input
                class="in code" value={r.no ?? ''} aria-label={`第 ${i + 1} 行的版本号`} aria-invalid={bad && r.no ? 'true' : undefined} spellcheck={false}
                placeholder={r.componentId ? example(r.componentId) : '完整版本号'}
                onInput={(e) => put(i, { no: e.currentTarget.value, same: null, apart: null })}
                onPaste={(e) => {
                  const text = e.clipboardData?.getData('text/plain') ?? '';
                  if (!/[\t\r\n]/.test(text.replace(/[\r\n]+$/, ''))) return;
                  e.preventDefault();
                  into(text, i, r.componentId ?? null);
                }}
              />
              {rows.length > 1 && <button type="button" class="icon-btn sm" aria-label={`删除第 ${i + 1} 行`} onClick={() => set({ rows: rows.filter((_, x) => x !== i) })}>{icon('x', 14)}</button>}
              {it && it.state !== '空' && (<span class={cx('cap', bad && 't-bad')}>
                {it.state === '新增' ? `将登记为 ${it.no}` : it.text || it.state}
                {it.like && <> <button type="button" class="lnk" onClick={() => put(i, { no: it.like!.no })}>使用 {it.like.no}</button> <button type="button" class="lnk" onClick={() => put(i, { apart: true })}>是另一个版本</button></>}
              </span>)}
            </div>);
          })}
          <div class="r"><C.Btn sm quiet icon="plus" onClick={() => set({ rows: [...rows, { componentId: last, no: '' }] })}>添加一行</C.Btn><C.Btn sm quiet onClick={() => set({ paste: v.paste == null ? '' : null })}>粘贴多行</C.Btn></div>
        </div>)
      }),
      v.paste != null && f('paste', {
        label: '粘贴版本清单', note: '每行一个版本号，或“部件、版本号”两列',
        render: (p) => (<div class="vp-add"><C.Area id={p.id} rows={6} value={v.paste ?? ''} onChange={(paste: string) => set({ paste })} />
          <div class="r"><C.Btn sm off={v.paste?.trim() ? null : '请先粘贴内容'} onClick={() => into(v.paste ?? '', rows.length - (rows.at(-1)?.no?.trim() ? 0 : 1), last)}>填入清单</C.Btn></div></div>)
      }),
      rows.length > 1 && <p class="cap">{sp([n('新增') && `新增 ${n('新增')} 个`, n('已登记') && `已登记 ${n('已登记')} 个`, n('恢复') && `恢复 ${n('恢复')} 个`, n('重复') && `重复 ${n('重复')} 个`, n('待确认') + n('有误') && `待改正 ${n('待确认') + n('有误')} 个，不影响其余版本登记`].filter(Boolean).join('，'))}</p>
    ];
  }
});
/** 这个部件最近登记的版本号，给人照着写 */
const example = (componentId: Id): string => {
  const one = Q.parts().rows.find((r) => r.componentId === componentId && !r.draft && !r.into);
  return one ? `例如 ${one.no}` : '完整版本号';
};

/* ───── 确认、解除、更正、合并 ───── */

type Reach = OptsOf<'ver.fix'>['reach'];
/** 改了会牵涉哪些：先写总数，点开看是哪几个 */
const ReachBox = ({ r, title = '牵涉范围' }: { r: Omit<Reach, 'left'> & { left?: number }; title?: string }) => {
  const rows: [string, { key: string; name: Kids; text?: string }[]][] = [
    [`${r.trains.length} 列火车、${r.shifts.length} 个班次`, r.shifts.map((k) => ({ key: k.id, name: k.name, text: k.text }))],
    [`${r.tasks.length} 项任务`, r.tasks.map((k) => ({ key: k.id, name: k.name, text: k.text }))],
    [`${r.docs.length} 条 SR、AR`, r.docs.map((k) => ({ key: k.no, name: `${k.no} ${k.name}`, text: k.text }))]
  ];
  const used = rows.filter(([, l]) => l.length);
  return (<div class="ver-part vp-reach"><h4>{title}</h4>
    {used.map(([head, l]) => <details key={head}><summary class="cap">{sp(head)}</summary><div class="vp-list">{l.map((x) => <label key={x.key}><span class="sp">{x.name}</span><span class="cap">{x.text}</span></label>)}</div></details>)}
    {!used.length && <p class="cap">尚未用于班次、任务和单据</p>}
  </div>);
};
form('ver.match', {
  submit: '确认关联', list: true, wait: '选择对应的 DevOps 版本后，将在此显示变化。',
  body: (f, v, { opts, set }) => [
    f('key', {
      label: 'DevOps 中的版本',
      render: () => <div class="vp-list">{opts.rows.map((r) => <label key={r.key}><input type="radio" name="ver-match" checked={v.key === r.key} onChange={() => set({ key: r.key })} /><b class="code sp">{r.no}</b><span class="cap">{r.same ? '与登记的版本号一致' : '选择后，看板中的名称同步更新'}{r.id && `，标识 ${r.id}`}</span></label>)}</div>
    }),
    <ReachBox r={opts.reach} />
  ]
});
form('ver.unlink', { submit: '解除关联', list: true, reasons: ['匹配到了另一个版本', 'DevOps 中已重建该版本'], body: (_f, _v, { opts }) => <ReachBox r={opts.reach} /> });
form('ver.fix', {
  submit: '更正版本号', list: true, liveOpts: true, wait: '填写正确的版本号后，将在此显示变化。', reasons: ['手工填写有误', '实际交付的版本号有变化', 'DevOps 中的版本号有变化'],
  body: (f, v, { opts, pv }) => [
    f('no', { label: '更正为', note: opts.linked ? '更正后重新从 DevOps 核实' : undefined, render: (p) => <C.Text {...p} value={v.no ?? ''} class="in code" /> }),
    pv.merge && <div class="ver-part r wrap"><C.Btn sm onClick={() => U.open('ver.merge', { versionId: v.versionId, toId: pv.merge!.id })}>{`与 ${pv.merge.no} 合并`}</C.Btn>{pv.merge.like && f('apart', { kind: 'check', text: '确认是另一个版本' })}</div>,
    opts.proofs.length > 0 && f('same', {
      label: '实际交付的内容是否改变', note: '用于判断已登记的合入和测试是否继续有效',
      kind: 'seg', options: [{ v: '只改写法', label: '未改变，仅版本号填错' }, { v: '内容有变', label: '已改变' }, { v: '待核实', label: '待核实' }]
    }),
    opts.proofs.length > 0 && v.same && v.same !== '只改写法' && <div class="ver-part"><h4>须重新核实的交付目标</h4>{opts.proofs.map((t) => <p key={t.id} class="cap">{sp(`${t.name}：${t.text}`)}</p>)}</div>,
    <ReachBox r={opts.reach} />
  ]
});
form('ver.merge', {
  wide: true, submit: '合并版本', list: true, liveOpts: true, wait: '选择保留的版本后，将在此显示变化。', reasons: ['重复登记了同一个版本', '版本号写法不同'],
  body: (f, v: ValsOf<'ver.merge'> & { find?: string }, { opts, set }) => {
    const key = (v.find ?? '').trim().toLowerCase(), rows = opts.rows.filter((r) => r.id === v.toId || !key || r.no.toLowerCase().includes(key));
    return [
      f('toId', {
        label: '保留的版本',
        render: () => (<div class="vp-add">
          {opts.rows.length > 8 && <C.Search value={v.find ?? ''} onChange={(find: string) => set({ find })} placeholder="搜索版本号" />}
          {rows.length ? <div class="vp-list">{rows.slice(0, 100).map((r) => <label key={r.id}><input type="radio" name="ver-merge" checked={v.toId === r.id} onChange={() => set({ toId: r.id })} /><b class="code sp">{r.no}</b><span class="cap">{sp(`${r.text}，${r.use}`)}</span></label>)}</div> : <p class="cap">没有可合并的版本</p>}
          {opts.apart > 0 && <p class="cap">{sp(`该部件另有 ${opts.apart} 个版本，DevOps 标识与此版本不同，不能合并`)}</p>}
        </div>)
      }),
      <div class="vp-two"><ReachBox title={`并入的版本 ${opts.from.no}`} r={opts.from} />{opts.to && <ReachBox title={`保留的版本 ${opts.to.no}`} r={opts.to} />}</div>,
      opts.to && <p class="cap">{sp(`合并后共涉及 ${opts.docs} 条 SR、AR，${opts.demands} 条需求，按编号去重计算。需求、任务和投入不合并`)}</p>
    ];
  }
});

/* ───── 批量配置版本 ───── */

type Cfg = ValsOf<'shift.vers'> & { span?: string; patch?: boolean; stay?: Id[] };
type CfgOpts = OptsOf<'shift.vers'>;
const fromCells = (l: Cfg['cells']): Record<string, Cell> => Object.fromEntries((l || []).map(({ shiftId, componentId, ...c }) => [cellKey(shiftId, componentId), c]));
const toCells = (m: Record<string, Cell>) => Object.entries(m).map(([k, c]) => {
  const [shiftId, componentId] = k.split('|');
  return { shiftId, componentId, ...c };
});
/** 把一格一格的改动并进去；空的是撤销 */
export const mergeCells = (was: Record<string, Cell>, part: Record<string, Cell | null>): Record<string, Cell> => Object.fromEntries(Object.entries({ ...was, ...part }).filter((x): x is [string, Cell] => !!x[1]));
const quarter = (d: string) => `${d.slice(0, 4)} 年第 ${Math.ceil(+d.slice(5, 7) / 3)} 季度`;
form('shift.vers', {
  wide: 'full', liveOpts: false, list: true, heading: '保存前核对',
  submit: (v, { pv }) => (pv.sum?.set || pv.sum?.clear ? `保存 ${pv.sum.set + pv.sum.clear} 项` : '保存'),
  body: (_f, v: Cfg, { opts, set, pv }) => {
    const o: CfgOpts = opts, cells = fromCells(v.cells), spans = [...new Set(o.shifts.map((k) => quarter(k.release)))], span = v.span && spans.includes(v.span) ? v.span : '';
    const inn = o.shifts.filter((k) => (!span || quarter(k.release) === span) && (v.patch || !k.patch || k.off === false && Object.keys(cells).some((c) => c.startsWith(`${k.id}|`))));
    const rows: GridRow[] = inn.map((k) => ({ id: k.id, no: k.no, sub: [k.date, k.patch && '补丁', k.off && '不发车'].filter(Boolean).join('，'), has: k.maps }));
    const said = Object.fromEntries((v.cells || []).map((c, i) => [cellKey(c.shiftId, c.componentId), pv.cells?.[i] as CellSay | undefined])), hidden = (v.cells || []).filter((c) => !inn.some((k) => k.id === c.shiftId)).length;
    const total = rows.reduce((n, r) => n + Object.keys(r.has).length, 0), has = rows.flatMap((r) => Object.values(r.has)), done = has.filter((m) => m.versionId && !store.state.versions[m.versionId]?.draft).length, plan = has.filter((m) => m.versionId && store.state.versions[m.versionId]?.draft).length;
    const { sum } = pv, odd = pv.odd ?? [];
    return [
      <div class="bar">
        <C.Select sm value={span || '-'} aria-label="时间范围" onChange={(x: string) => set({ span: x === '-' ? '' : x })} options={[{ v: '-', label: '全部未发布的班次' }, ...spans.map((x) => ({ v: x, label: x }))]} />
        {o.shifts.some((k) => k.patch) && <C.Check label="含补丁班次" checked={!!v.patch} onChange={(patch) => set({ patch })} />}
        <span class="cap">{sp(`共 ${total} 项，${done} 项已定版本号${plan ? `，${plan} 项规划中` : ''}，${total - done - plan} 项未设置`)}</span>
      </div>,
      <VersionGrid rows={rows} comps={o.comps} cells={cells} said={said} add onChange={(part) => set({ cells: toCells(mergeCells(cells, part)) })} empty="该时间范围内没有未发布的班次，或火车尚未设置常用部件" />,
      hidden > 0 && <p class="cap t-warn">{sp(`另有 ${hidden} 项已填写，但不在当前显示范围内，将一起保存`)}</p>,
      sum && (v.cells || []).length > 0 && <p class="cap" role="status">{sp([sum.set && `将设置 ${sum.set} 项，涉及 ${sum.shifts} 个班次`, sum.add && `新登记 ${sum.add} 个版本`, sum.reuse && `使用已登记的 ${sum.reuse} 个版本`, sum.clear && `清空 ${sum.clear} 项`, sum.left && `${sum.left} 项待改正，其余可先保存`].filter(Boolean).join('；'))}</p>,
      odd.length > 0 && (<div class="ver-part">
        <h4>{sp(`仍使用其他版本的任务，共 ${odd.length} 项`)}<small>默认不改。勾选后改为所在班次的版本，计划、人员和投入不变</small></h4>
        {odd.length > 1 && <C.Btn sm onClick={() => set({ retask: odd.every((t) => v.retask?.includes(t.id)) ? [] : odd.map((t) => t.id) })}>{odd.every((t) => v.retask?.includes(t.id)) ? '取消全选' : '全选'}</C.Btn>}
        {odd.map((t) => <C.Check key={t.id + t.shift} label={t.name} sub={sp(`${t.shift}，${t.text}`)} checked={!!v.retask?.includes(t.id)} onChange={(on: boolean) => set({ retask: on ? [...v.retask || [], t.id] : (v.retask || []).filter((i) => i !== t.id) })} />)}
      </div>)
    ];
  }
});

