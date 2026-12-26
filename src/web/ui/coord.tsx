// 需要你协调的：一条一块，点开几种办法。工作台、版本页、排期页同一个。
import { useState } from 'preact/hooks';
import { say, sp } from '../../plan/say.ts';
import type { Want } from '../../plan/calc.ts';
import type { Id } from '../../plan/types.ts';
import { cn, cx, useKeep, whole, type Kids, type Todo } from './kit.tsx';
import { alone, Sw } from './marks.tsx';
import { Act, Btn, Do, Mark, Status, type ActProps } from './parts.tsx';
import { open as openForm } from './stack.ts';
import { store } from './store.ts';

/** 提醒什么都不用填，一下就发；请……提前开抽屉 */
export const Ask = ({ act: a, children = a.label, ...rest }: Omit<ActProps, 'type' | 'payload'> & { act: Todo }) => (
  a.type === 'work.ask' && a.label.startsWith('提醒') && Array.isArray(a.payload.taskIds) && a.payload.taskIds.length
    ? <Do sm={false} {...rest} type={a.type} payload={a.payload}>{children}</Do>
    : <Act act={a} {...rest}>{children}</Act>
);

/** 一个交付目标的截止日对上任务做完的日子 */
export interface Miss {
  /** 截止日是怎么来的 */
  basis: Want['basis'];
  targetId: Id | null;
  trainId: Id | null;
  shiftId?: Id | null;
  /** 截止日、做完的日子 */
  by?: string | null;
  readyOn?: string | null;
  ok?: boolean | null;
  late?: number;
  /** 后一步还没估：是或否，或者写着哪一步 */
  unsure?: boolean | string;
  /** 日子还比不出来的那几行，每格写什么由给数据的地方定 */
  say?: { by: string; on: string; hit: string; bad?: boolean };
}
interface Way { act?: Todo; text: string; note?: string }
/** q 给的一条要协调的 */
export interface CoordItem {
  id: string;
  kind?: string;
  tone?: string;
  title: Kids;
  why: string;
  /** 赶不上的、赶得上的目标 */
  miss?: Miss[];
  fine?: Miss[];
  taskId?: Id | null;
  /** 哪个组、组长怎么称呼 */
  group?: string;
  leadText?: string;
  way?: string | null;
  /** 请别人改；请过了的是 asked，answer 是组长答的原话 */
  ask?: Way | null;
  asked?: { text: string; answer?: string | null } | null;
  /** 自己调人、自己改截止日、自己换班次 */
  staff?: Way | null;
  later?: Way | null;
  plan?: Way | null;
  /** 被它拖晚的（“测试一组的测试跟着晚 2 天”），挂在下面不另起一条 */
  tail?: string;
  /** why 的前半：表里写了的，展开以后不再说一遍 */
  facts?: string;
  said?: string;
}
interface WayRow {
  k: 'ask' | 'later' | 'plan';
  name: string;
  text: string;
  note?: string;
  acts: { act: Todo; label: string; soft?: boolean }[]
}
/** 一条要协调的有哪几种办法。协调卡和工作台的“查看方案”共用 */
export const coordWays = (r: CoordItem): WayRow[] => {
  const late = Math.max(0, ...(r.miss ?? []).map((m) => m.late || 0)), who = r.group || '负责组';
  const task = r.taskId ? store.state.tasks[r.taskId] : undefined, due: string = task ? say.dueName(task) : '最晚就绪日';
  const on = (way: Way | null | undefined, label?: string, soft?: boolean) => (
    way?.act ? [{ act: way.act, label: label ?? way.act.label, soft }] : []
  );
  const out: WayRow[] = [], { ask, asked, staff, later, plan } = r;
  if (ask || asked || staff) {
    const name = r.kind === '过期' ? `请${who}重新确认`
      : r.way && r.way !== 'swap' ? '增派人员'
      : staff ? staff.act?.label || '调整人员'
      : late ? `提前 ${late} 天`
      : `请${who}提前`;
    out.push({
      k: 'ask',
      name: sp(name),
      text: (asked ?? ask ?? staff)!.text,
      note: asked?.answer ?? undefined,
      acts: [...(asked ? [] : on(ask)), ...on(staff, `直接${staff?.act?.label || '调整人员'}`, true)]
    });
  }
  if (later) out.push({ k: 'later', name: `推后${due}`, text: later.text, note: later.note, acts: on(later, `调整${due}`) });
  if (plan) {
    const label = r.kind === '期望' ? '调整计划' : '调整目标班次', items = plan.act?.payload.items as { shiftId?: Id | null }[] | undefined;
    const ids = [...new Set((items ?? []).flatMap((k) => k.shiftId ?? []))];
    out.push({
      k: 'plan',
      ...(
        ids.length === 1
          ? { name: sp(`改排${say.shift(ids[0])}`), text: plan.text.replace(/^(安排|调整)至[^（；，]*（([^）]*)）/, '$2') }
          : { name: label, text: plan.text }
      ),
      acts: on(plan, label)
    });
  }
  return out.filter((w) => w.acts.length);
};

const dated = (m: Miss) => !!m.by && !!m.readyOn;
/** note：表下面那句“怎么来的”；plans：多一列现在排在哪 */
export interface CoordTableProps { taskId?: Id | null; rows?: Miss[]; plans?: Record<Id, Kids>; note?: boolean }
/** 每个交付目标的截止日、负责组回复（或系统预计）的日期、晚不晚。协调卡展开后和“请……提前”抽屉共用 */
export const CoordTable = ({ taskId, rows, plans, note = true }: CoordTableProps) => {
  const { tasks, trains } = store.state, t = tasks[taskId ?? ''], l = (rows ?? []).filter((m) => m.say || dated(m));
  if (!t || !l.length) return null;
  const twin = (m: Miss) => l.filter((x) => x.shiftId === m.shiftId).length > 1;
  const basis = note && say.basisNote(l), can: string = say.can(t).slice(1);
  const heads = ['交付目标', plans && '排期', say.dueName(t), say.byLead(t) || l[0].say ? `${say.group(t.groupId)}回复` : '当前预计', '影响'];
  const hit = (m: Miss) => (
    m.say ? <span class={m.say.bad ? 't-bad' : 'mut'}>{m.say.hit}</span>
      : m.ok === false ? <b class="t-bad">{`晚 ${m.late} 天`}</b>
      : <span class={m.unsure ? undefined : 't-ok'}>{`${m.unsure ? '暂' : ''}可按期${can}`}</span>
  );
  return (<div class="cot-w">
      <table class="tbl cot" aria-label="各交付目标的截止日对照">
        <thead><tr>{heads.map((x) => x && <th key={x} scope="col">{x}</th>)}</tr></thead>
        <tbody>
          {l.map((m) => (
            <tr key={m.targetId ?? m.basis}>
              <td>
                <span class="cot-n">
                  {m.shiftId && <Sw c={trains[m.trainId ?? '']?.color} />}
                  {m.shiftId && !twin(m) ? say.shift(m.shiftId) : m.targetId ? say.target(m.targetId) : alone(m.basis)}
                </span>
              </td>
              {plans && <td>{plans[m.targetId ?? '']}</td>}
              <td class="num">{m.say ? m.say.by : cn(m.by!)}</td>
              <td class="num">{m.say ? m.say.on : cn(m.readyOn!)}</td>
              <td>{hit(m)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {basis && <p class="cap">{say.dot(basis)}</p>}
    </div>);
};

export interface CoordRowProps {
  r: CoordItem;
  open?: boolean;
  onToggle?: () => void;
  first?: boolean;
  /** 放在工作台的待办里，按钮和别的待办一样大 */
  lg?: boolean;
  /** 这一屏的主按钮在别处，这一条里都用次要样子 */
  quiet?: boolean;
  /** 折起来的同类还有几件，点了去看全部 */
  more?: Kids;
}
export const CoordRow = ({ r, open, onToggle, first, lg, quiet, more }: CoordRowProps) => {
  const ways = coordWays(r), rows = [...(r.miss ?? []), ...(r.fine ?? [])], shown = open && r.taskId;
  // 表里写了的，展开以后不再说一遍
  const full = shown && r.facts && r.why.startsWith(r.facts) && rows.some(dated);
  const why = full ? [r.said, r.why.slice(r.facts!.length).replace(/^。/, '')].filter(Boolean).join('。') : r.why;
  // 只有一种办法的（没回复），按钮直接露出来
  const only = ways.length === 1 && ways[0].k === 'ask' && !r.staff, ask = r.ask?.act;
  const button = !only
    ? ways.length > 0 && (
      <Btn sm={!lg} pri={first && !quiet && !open} aria-expanded={!!open} onClick={onToggle}>{open ? '收起' : '查看协调方案'}</Btn>
    )
    : r.asked || !ask ? <span class="mut nw">待回复</span>
    : <span><Ask act={ask} sm={!lg} pri={first && !quiet}>{ask.label === '提醒' ? `提醒${r.leadText || ''}` : ask.label}</Ask></span>;
  return (<div class={cx('co', first && 'first')}>
      <Mark t={r.tone === 'bad' || r.tone === 'warn' ? r.tone : 'open'} />
      <div>
        <div class="co-t">{r.title}</div>
        {why && <div class="co-w">{whole(say.dot(why))}</div>}
        {r.tail && <div class="co-w">{say.dot(r.tail)}</div>}
        {!open && r.asked && !r.asked.answer && <div class="cap">{say.dot(r.asked.text)}</div>}
        {more && <div class="co-w">{more}</div>}
      </div>
      {button}
      {shown && <CoordTable taskId={r.taskId} rows={rows} />}
      {open && !only && ways.length > 0 && (
        <div class="ways">
          {ways.map((w) => (
            <div key={w.k} class="way">
              <b>{w.name}</b>
              <span class="mut">{whole(say.dot(w.text))}{w.note && whole(say.dot(w.note))}</span>
              <span class="way-a">
                {w.acts.map((a) => (
                  a.soft
                    ? <button key={a.label} type="button" class="lnk" onClick={() => openForm(a.act.type, a.act.payload)}>{a.label}</button>
                    : <Act key={a.label} act={a.act} sm pri={w.k === 'ask' && !quiet}>{a.label}</Act>
                ))}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>);
};

export interface CoordProps {
  rows?: CoordItem[];
  /** 等别人办的 */
  waiting?: { demandId: Id; targetId?: Id | null; name: string; text: string; note?: string; act?: Todo | null }[];
  name?: string;
  max?: number;
  /** 页头已经有主按钮时传。不传的，只有最上面点开的那一条用主按钮 */
  quiet?: boolean;
  /** 一条都没有时写什么 */
  none?: string;
}
export const Coord = ({ rows = [], waiting = [], name = 'co', max = 5, quiet, none = '暂无待协调事项' }: CoordProps) => {
  const [open, setOpen] = useKeep<Record<string, boolean>>('coord:' + name, () => (rows[0] ? { [rows[0].id]: true } : {}));
  const [all, setAll] = useState(false),
    some = all || rows.length <= max + 1 ? rows : rows.slice(0, max),
    main = some.find((r) => open[r.id]);
  if (!rows.length && !waiting.length) return <section class="panel pad mut"><Status text={none} t="ok" /></section>;
  return (<section class="panel">
      {some.map((r) => (
        <CoordRow
          key={r.id} r={r} quiet={quiet || r !== main} open={!!open[r.id]} onToggle={() => setOpen({ ...open, [r.id]: !open[r.id] })}
        />
      ))}
      {some.length < rows.length && (
        <button type="button" class="opts-more" onClick={() => setAll(true)}>{`显示其余 ${rows.length - some.length} 项`}</button>
      )}
      {waiting.map((w) => (
        <div key={w.demandId + (w.targetId || '')} class="co">
          <Mark t="open" />
          <div>
            <div class="co-t soft">{`${w.name} · ${w.text}`}</div>
            {w.note && <div class="co-w">{say.dot(w.note)}</div>}
          </div>
          {w.act && w.act.ok !== false && <Ask act={w.act} sm />}
        </div>
      ))}
    </section>);
};
