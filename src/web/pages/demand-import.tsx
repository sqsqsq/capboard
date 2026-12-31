// 引入与刷新：几条并排的引入办法、等人看的变化、刷新记录。平台没接、连不上、没权限、没取全都在这里写清楚。
import type { ComponentChildren } from 'preact';
import type { Id } from '../../plan/types.ts';
import { say, sp } from '../../plan/say.ts';
import { rrExample, source, ver } from '../../plan/source.ts';
import { diffHow } from '../../plan/act-import.ts';
import { q as query } from '../../plan/query.ts';
import { act, store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import './demand.tsx';
import { BlankFile } from './import-forms.tsx';
import type { DiffCard, OrphanRow, RunRow } from './types.ts';

const { C, icon } = U;
const { useState } = U.hooks as typeof import('preact/hooks');

/* ───── 几条引入的办法 ───── */

type Can = { ok: boolean; reason: string; code?: string };
/** 平台没有这项能力的，只写原因和换哪条路，不摆点了没用的按钮。差等级的照旧摆着，写要谁来办 */
const barred = ({ ok, code, reason }: Can) => (!ok && code === 'gate' ? reason : '');
const why = ({ ok, reason }: Can) => (ok ? null : reason);

const Way = ({ title, note, onGo, children }: {
  title: ComponentChildren;
  note: ComponentChildren;
  onGo?: () => void;
  children?: ComponentChildren
}) => (
  <form class="panel pad demand-way" onSubmit={(event) => { event.preventDefault(); onGo?.(); }}>
    <div><h2>{title}</h2><p class="mut">{note}</p></div>
    {children && <div class="r wrap">{children}</div>}
  </form>
);
function ByRR({ pri }: { pri: boolean }) {
  const [no, setNo] = useState('');
  const can: Can = act.can('import.rr', {}), stop = barred(can), rrNo = no.trim();
  return (
    <Way
      title="按 RR 引入"
      note={stop || <C.Terms text="查询该 RR 的下级 SR 和 AR。看板已有的任务可直接关联，不重复创建。" />}
      onGo={() => can.ok && U.open('import.rr', rrNo ? { rrNo } : {})}
    >
      {!stop && (
        <>
          <input class="in" value={no} aria-label="RR 号" placeholder={rrExample()} onInput={(event) => setNo(event.currentTarget.value)} />
          <C.Btn type="submit" pri={pri && can.ok} why={why(can)}>查询</C.Btn>
        </>
      )}
    </Way>
  );
}
function ByVersion() {
  const [id, setId] = useState<Id>('');
  const can: Can = act.can('import.version', {}), stop = barred(can);
  const shifts: { id: Id; name: string }[] = query
    .options('shifts')
    .filter((shift: { id: Id }) => ver.of(store.state.shifts[shift.id]).length);
  const note = source.caps()['列版本'] ? '查询该版本的 SR 和 AR，再根据上级确定所属 RR。适合按班次核对遗漏。' : '当前接入方式不提供版本列表，可手动填写版本号查询。';
  return (
    <Way
      title={<>按<C.Term k="部件版本" />引入</>}
      note={stop || note}
      onGo={() => can.ok && U.open('import.version', id ? { shiftId: id, now: true } : {})}
    >
      {!stop && (
        <>
          <C.Select
            aria-label="选择班次，按其部件版本查询"
            value={id || 'none'}
            onChange={(to: Id) => setId(to === 'none' ? '' : to)}
            options={[{ v: 'none', label: '不按班次，选择部件版本' }, ...shifts.map((shift) => ({ v: shift.id, label: shift.name }))]}
          />
          <C.Btn type="submit" why={why(can)}>{id ? '查询' : '选择部件版本'}</C.Btn>
        </>
      )}
    </Way>
  );
}
/** 不靠平台，接没接都能用 */
const ByFile = ({ pri }: { pri: boolean }) => (
  <Way
    title="从文件引入"
    note="读取 SR、AR 清单（.xlsx 或 .json），不连接 DevOps。也可用来核对看板已有的单据。"
  >
    <C.Act type="import.version" payload={{ file: true }} pri={pri && act.can('import.version', { file: true }).ok}>选择文件</C.Act>
    <C.Act type="source.refresh" payload={{ scope: 'file' }} >用文件核对</C.Act>
    <BlankFile />
  </Way>
);

/* ───── 变化 ───── */

const val = (text: string) => (text === '没写' ? '未填写' : text); // “没写”是存下来的内部值
const waits = (who: string) => {
  const names = (who || '').split('、').filter(Boolean);
  return !names.length ? '组长' : names.length > 2 ? `${names[0]}等 ${names.length} 人` : names.join('、');
};
const Was = ({ from, to, kind }: DiffCard) => (
  from && to ? <C.Diff from={val(from)} to={val(to)} />
    : kind === '等引入' ? <span class="mut">未引入看板</span>
    : to && kind !== '没取到' ? <span class="mut">DevOps 中新增</span>
    : <span class="cap">看板记录保留</span>
);
const On = ({ targets, tasks, demand, demandId, kind }: DiffCard) => {
  const list = targets.length ? targets.map((one) => ['target', one] as const) : tasks.slice(0, 2).map((one) => ['task', one] as const);
  if (list.length)
    return <>{list.map(([page, { id, name }]) => <div key={id}><C.Name to={[page, id]} class="demand-n">{name}</C.Name></div>)}</>;
  if (demand) return <C.Name to={['demand', demandId]} class="demand-n">{demand}</C.Name>;
  return kind === '等引入' ? null : <span class="cap">未引入看板</span>;
};
const Do = (one: DiffCard) => {
  const { act: todo, kind, no, title, status, who } = one;
  if (!todo) return null;
  if (kind === '等引入') {
    return (
      <span class="r demand-ar">
        {act.can('import.rr', {}).ok && <C.Act type="import.rr" payload={{ rrNo: no }} sm>引入</C.Act>}
        <C.More sm label="" acts={[{ ...todo, label: '不属于该班次' }]} />
      </span>
    );
  }
  if (!act.can(todo.type, todo.payload).ok) return <span class="mut">{sp(`待${waits(who)}处理`)}</span>;
  return (
    <span class="r demand-ar">
      {/未关联班次/.test(title) && <C.Btn sm href="#/version">关联班次</C.Btn>}
      <C.Act act={todo} sm>{status === '稍后' ? '继续核对' : '核对变化'}</C.Act>
    </span>
  );
};
// 同一列火车、同一部件有几条版本变化的，给一个一起办的入口，进去再逐条改
const Together = ({ rows }: { rows: DiffCard[] }) => {
  const own = rows.filter((one) => one.batch && one.act && act.can(one.act.type, one.act.payload).ok);
  const many = [...new Set(own.map(({ batch }) => batch))].map((name) => [name, own.filter(({ batch }) => batch === name)] as const).filter(([, list]) => list.length > 1);
  return many.length > 0 && (
    <div class="r wrap demand-bar1">
      {many.map(([name, list]) => (
        <C.Act key={name} type="diff.handle" payload={{ diffId: list[0].id, moves: list.map(({ id }) => ({ diffId: id })) }} sm>
          {sp(`批量处理：${name}，${list.length} 项`)}
        </C.Act>
      ))}
    </div>
  );
};
const Changes = ({ rows, done }: { rows: DiffCard[]; done?: boolean }) => (
  <U.List<DiffCard & { name: string }>
    view={done ? 'import.done' : 'import.diffs'}
    unit="项"
    file={done ? '已处理的变化' : '待核对的变化'}
    label={done ? '已处理的变化' : '待核对的变化'}
    rows={rows.map((one) => ({ ...one, name: one.title }))}
    cols={[
      { key: 'what', label: '变化内容', must: true, by: (one) => one.title, text: (one) => `${one.title}。${one.text}`, render: ({ title, text }: DiffCard) => <><b>{title}</b><div class="cap demand-why">{text}</div></> },
      { key: 'was', label: '变更前后', width: '140px', text: (one) => [one.from, one.to].filter(Boolean).join(' → '), render: Was },
      { key: 'on', label: '影响范围', width: '150px', by: (one) => one.demand, render: On },
      done
        ? {
          key: 'act', label: '处理结果', width: '190px', text: (one) => (one.how ? diffHow(one.how) : ''), render: ({ how, by }: DiffCard) => (
            <span class="mut">{how ? `${diffHow(how)}${by ? `，${by}` : ''}` : '已记录，无需处理'}</span>
          ),
        }
        : { key: 'act', label: '处理', act: true, width: '188px', align: 'right', render: Do },
    ]}
  />
);

/* ───── 整页 ───── */

const Orphans = ({ rows }: { rows: OrphanRow[] }) => (
  <C.Sec title="上级待核实" note="所属需求未确定，暂不进入待办和排期">
    <section class="panel">
      <U.List<OrphanRow & { id: string }>
        view="import.orphans"
        file="上级待核实"
        label="上级待核实"
        rows={rows.map((one) => ({ ...one, id: one.no }))}
        cols={[
          { key: 'what', label: '单据', must: true, by: (one) => one.name, render: ({ name, text }: OrphanRow) => <><b>{name}</b><div class="cap">{text}</div></> },
          { key: 'ver', label: '部件版本', width: '220px', by: (one) => one.versionText, render: ({ versionText }: OrphanRow) => versionText },
          { key: 'ars', label: '下级 AR', width: '220px', text: (one) => one.ars.map(({ no }) => no).join('、'), render: ({ ars }: OrphanRow) => ars.map(({ no }) => no).join('、') },
          { key: 'act', label: '处理', act: true, width: '150px', align: 'right', render: ({ act: todo }: OrphanRow) => todo && <C.Act act={todo} sm /> },
        ]}
      />
    </section>
  </C.Sec>
);
const Runs = ({ rows }: { rows: RunRow[] }) => (
  <C.Sec title="刷新和核对记录">
    <section class="panel">
      {rows.length
        ? (
          <U.List<RunRow & { id: Id; name: string }>
            view="import.runs"
            unit="条"
            file="刷新和核对记录"
            label="刷新和核对记录"
            rows={rows.map((run) => ({ ...run, name: run.scope }))}
            cols={[
              {
                key: 'text',
                label: '结果',
                must: true,
                by: (one) => one.text,
                render: ({ text, part }: RunRow) => <C.Status text={text} t={part === '全部' ? 'ok' : 'warn'} wrap />,
              },
              { key: 'scope', label: '范围', width: '220px', by: (one) => one.scope, render: ({ scope }: RunRow) => scope },
              { key: 'on', label: '日期', width: '110px', num: true, by: (one) => one.on, render: ({ on }: RunRow) => U.cn(on) },
              { key: 'by', label: '操作人', width: '130px', by: (one) => (one.by ? say.person(one.by) : ''), render: ({ by }: RunRow) => (by ? say.person(by) : '') },
            ]}
          />
        )
        : <C.Empty title="暂无记录" />}
    </section>
  </C.Sec>
);

function Import() {
  const { on, lost, line, fail, last, gaps, runs } = query.source();
  const open: DiffCard[] = query.diffs({ state: 'open' }), ids = new Set(open.map(({ id }) => id));
  const done: DiffCard[] = query.diffs({}).filter(({ id }: DiffCard) => !ids.has(id));
  const lone: OrphanRow[] = query.orphans();
  const [more, setMore] = U.useKeep('done', false);
  const whole: Can = act.can('source.refresh', { scope: 'all' });
  const refresh = () => U.open('source.refresh', { scope: 'all' });
  const at = last ? U.cn(last.on) : '', part = on && !fail && last && last.part !== '全部';
  const denied = part && gaps.length > 0 && gaps.every(({ why: reason }: { why: string }) => reason === '没权限');
  // 连不上、没取全，下面的黄条会说，标题不重一遍
  const vague = last?.result === '说不准全不全' ? '，数据完整性待核实' : '';
  const head = open.length ? sp(`${open.length} 项 DevOps 变化待核对`)
    : !on && !lost ? line
    : lost || fail || part ? '暂无待核对的变化'
    : !last ? '尚未刷新'
    : last.on === store.today() ? `今日已刷新，暂无待核对的变化${vague}`
    : sp(`上次刷新：${at}，${/(没有|无|未发现)变化/.test(last.text) ? '未发现变化' : '变化均已核对'}${vague}`);
  const missing = `${gaps.slice(0, 4).map(({ text }: { text: string }) => text).join('；')}${gaps.length > 4 ? `等 ${gaps.length} 条` : ''}`;
  return (<>
      <C.Head
        back={{ label: '需求', to: ['demand'] }}
        obj="引入与刷新"
        say={head}
        sub="DevOps 数据仅供参考，计划、分配和进度在看板中维护。"
        actions={on && !fail && !barred(whole) && (
          <C.Act type="source.refresh" payload={{ scope: 'all' }} icon="refresh" pri={!open.length && whole.ok}>刷新全部</C.Act>
        )}
      />
      {lost && <div class="demand-bar1"><C.Note tone="warn" title={`${line}。`}>来源恢复以前，可从文件引入或核对。看板可正常使用。</C.Note></div>}
      {on && fail && <div class="demand-bar1"><C.SourceBar mode="down" at={at} onRetry={barred(whole) ? undefined : refresh} /></div>}
      {part && (
        <div class="demand-bar1">
          <C.SourceBar
            mode="part"
            onRetry={last.more ? refresh : undefined}
            missing={`${missing}${denied ? '。如需完整数据，请由具备 DevOps 查看权限的人员刷新' : ''}`}
          />
        </div>
      )}
      <div class="imp-ways">
        {on && <ByRR pri={!whole.ok} />}
        {on && <ByVersion />}
        <ByFile pri={!on} />
        {!on && (
          <Way title="在看板中添加" note="没有单据清单时，可直接提需求。RR 号可稍后补充。">
            <C.Act type="demand.create">提需求</C.Act>
          </Way>
        )}
      </div>
      {lone.length > 0 && <Orphans rows={lone} />}
      {(open.length > 0 || done.length > 0) && (
        <C.Sec title={open.length ? '待核对的变化' : '已处理的变化'} note={open.length ? '处理前，看板中的计划和分配保持不变' : ''}>
          <Together rows={open} />
          {open.length > 0 && <section class="panel"><Changes rows={open} /></section>}
          {done.length > 0 && (
            <button type="button" class="go demand-gap" aria-expanded={more} onClick={() => setMore(!more)}>
              {more ? '收起' : `查看已处理和仅记录的变化（${done.length} 处）`}
              {icon('down', 12)}
            </button>
          )}
          {more && done.length > 0 && <section class="panel demand-gap"><Changes rows={done} done /></section>}
        </C.Sec>
      )}
      {(on || runs.length > 0) && <Runs rows={runs} />}
    </>);
}
U.page('import', { title: '引入与刷新', render: () => <Import /> });
