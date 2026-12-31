// 任务明细：放在展开的行里、目标明细里。给任务号就行，数都从 q.task 拿。
import { q } from '../../plan/query.ts';
import { say } from '../../plan/say.ts';
import type { Day, Id } from '../../plan/types.ts';
import { as, type RawRound } from './from.ts';
import { Rounds } from './charts.tsx';
import { cn, cx, day, href, md, span, type Kids, type Todo } from './kit.tsx';
import { Needs, TaskPart, type NeedCard } from './marks.tsx';
import { Acts, Name, Note, Status, Tag } from './parts.tsx';
import { act, store } from './store.ts';

const pc = (n: number) => n + '%';
interface Link { id: Id; name: string; owner?: string; end?: Day | null }
/** q.task 给的里面，这里用到的 */
interface Card {
  phase: string;
  planStart?: Day | null;
  planEnd?: Day | null;
  start?: Day | null;
  end?: Day | null;
  startedOn?: Day | null;
  doneOn?: Day | null;
  /** 最晚哪天要好 */
  must?: Day | null;
  /** 日子是按预估算的 */
  guess?: boolean;
  people: unknown[];
  peopleText: string;
  owner?: string;
  ownerId?: Id | null;
  suggest?: { peopleText?: string } | null;
  ratioText?: string;
  leftText?: string;
  spentText?: string;
  arNos: string[];
  srNo?: string | null;
  waits: Link[];
  after?: Link[];
  needs?: NeedCard[];
  /** 正在转交的写一句 */
  moving: string;
  saidText?: string;
  shared?: boolean;
  serves: { id: Id; fullName: string; shiftId?: Id | null }[];
  downs: {
    targetId: Id;
    name: string;
    shiftId?: Id | null;
    byText?: string;
    planBad?: boolean;
    runBad?: boolean;
    stateWord?: string;
    tone?: string
  }[];
  rounds: RawRound[];
  logs: { id: Id; text: string; when: string; by: string; reason?: string }[];
  acts: Todo[];
  more: Todo[];
  /** 是参与的人：note 写要找谁改 */
  participant?: boolean;
  note?: string;
}

/** 计划和预计两根条，同一把尺；竖线是今天和要的日子 */
const Days = ({ t, today }: { t: Card; today: Day }) => {
  const end = t.doneOn || t.end, start = t.startedOn || t.start, must = t.phase === '配合测试' ? null : t.must;
  if (!start || !end) return <p class="mut">日期待定。</p>;
  const all = [t.planStart, t.planEnd, start, end, must, today].flatMap((d) => (d ? day(d) : []));
  const pad = Math.max(1, Math.round((Math.max(...all) - Math.min(...all)) * 0.04)),
    a = Math.min(...all) - pad,
    n = Math.max(...all) + pad - a + 1;
  const x = (d: Day, e = 0) => ((day(d) - a + e) / n) * 100, at = (d: Day) => ({ left: pc(x(d, 0.5)) });
  const late = !!must && day(end) > day(must) && !t.doneOn, near = !!must && Math.abs(x(must, 0.5) - x(today, 0.5)) < 9;
  const row = (label: string, from: Day | null | undefined, to: Day | null | undefined, cls: string, text: Kids) => (<div class="ti-r">
      <span>{label}</span>
      <span class="ti-c">
        {from && to && <i class={'ti-b ' + cls} style={{ left: pc(x(from)), width: pc(x(to, 1) - x(from)) }} />}
        <i class="ti-l now" style={at(today)} />
        {must && <i class={cx('ti-l', late && 'bad')} style={at(must)} />}
      </span>
      <span class="ti-v">{text}</span>
    </div>);
  const over = t.planEnd ? day(end) - day(t.planEnd) : 0;
  return (<div class="ti-d">
      <div class="ti-r ti-h">
        <span />
        <span class="ti-c">
          <b class="now" style={at(today)}>今日</b>
          {must && <b class={cx(late && 'bad', near && 'dn')} style={at(must)}>{`${md(must)} 截止`}</b>}
        </span>
        <span />
      </div>
      {row('计划', t.planStart, t.planEnd, 'plan', t.planStart && t.planEnd ? span(t.planStart, t.planEnd) : '计划待定')}
      {row(
        t.doneOn ? '实际' : '预计', start, end, cx('fc', late && 'bad', t.guess && 'guess', t.doneOn && 'done'),
        <>{span(start, end)}{over > 0 && <em class="t-warn">{say.sp(`比计划晚 ${over} 天`)}</em>}</>
      )}
    </div>);
};
const Box = ({ title, children }: { title: Kids; children: Kids }) => <section class="ti-x"><h4>{title}</h4>{children}</section>;
const join = (l: unknown[]) => l.filter(Boolean).join('，');

/** 从首页、通知、搜索点名要看的任务不在这一页：写明去了哪里、现在归谁，不留一张没有它的清单 */
export const TaskAway = ({ id, mine = false }: { id: Id; mine?: boolean }) => {
  const s = store.state, t = s.tasks[id], to = (t?.splitTo ?? []).filter((k) => s.tasks[k]), who = t?.ownerId ? s.people[t.ownerId]?.name : '';
  if (!t) return <Note tone="warn" title="未找到要查看的任务">可能已删除，或不在当前账号的查看范围内</Note>;
  const why = to.length ? `已拆分为 ${to.length} 项任务`
    : t.state === '已取消' ? `已取消${t.reason ? `，原因：${t.reason}` : ''}`
    : t.state === '已完成' ? say.sp(`已于 ${cn(t.doneOn!)}完成`)
    : !mine ? '已移到其他需求'
    : who ? `现由${who}负责` : '尚未分配负责人';
  const next = to.map((k) => ({ k, name: say.taskFull(k) }));
  return (<Note title={say.sp(`“${say.taskFull(id)}”${mine ? '不在我的任务中' : '不在当前分工中'}：${why}`)}
    action={(mine || !s.demands[t.demandId]) && s.demands[t.demandId] ? <a class="btn sm" href={href('demand', { id: t.demandId, tab: 'work', task: to[0] ?? id })}>在需求中查看</a> : null}>
    {next.length > 0 && next.map(({ k, name }, i) => <span key={k}>{i ? '、' : ''}<Name to={['task', k]}>{name}</Name></span>)}
  </Note>);
};

export interface TaskInfoProps { id: Id; /** 外面已经放了按钮的不再放 */ acts?: boolean; /** 放在很窄的地方时不画日子 */ days?: boolean }
export const TaskInfo = ({ id, acts = true, days = true }: TaskInfoProps) => {
  const t: Card | null = q.task(id);
  if (!t) return <p class="mut">该任务不存在或已删除。</p>;
  const uses: Card['downs'] = t.downs.length ? t.downs : t.serves.map((s) => ({ targetId: s.id, name: s.fullName, shiftId: s.shiftId }));
  const all = [...t.acts, ...t.more], can = all.some((a) => act.can(a.type, a.payload).ok);
  const why = t.participant ? t.note : all.length ? act.can(all[0].type, all[0].payload).reason : '';
  const nos = t.arNos.length ? t.arNos : t.srNo ? [t.srNo] : [];
  const people = t.people.length ? <b>{t.peopleText}</b>
    : t.suggest?.peopleText ? say.sp(`${t.peopleText}（DevOps 负责人：${t.suggest.peopleText}，仅供参考）`)
    : t.peopleText;
  const facts: [string, Kids][] = [
    ['部件', !!store.state.tasks[id]?.componentId && <TaskPart id={id} />],
    ['人员', people],
    ['转交', t.moving],
    ['进度', !!t.ownerId && !t.doneOn && say.sp(`由${t.owner}更新`)],
    ['投入', !t.doneOn && join([t.ratioText, t.leftText])],
    ['已投入', !!t.spentText && !/ 0 人天/.test(t.spentText) && t.spentText.replace(/^(已投入|已做) /, '')],
    ['单据', nos.length > 0 && <span class="code">{nos.join('、')}</span>],
  ];
  return (<div class="ti">
      {days && <Days t={t} today={store.today()} />}
      <div class="ti-g">
        <Box title="负责人">
          <dl>{facts.map(([k, v]) => v && <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </Box>
        {t.waits.length > 0 && (
          <Box title="依赖项">
            <ul>
              {t.waits.map((w) => (
                <li key={w.id}><Name to={['task', w.id]}>{w.name}</Name><span class="cap">{join([w.owner, w.end && say.sp(`预计 ${cn(w.end)}完成`)])}</span></li>
              ))}
            </ul>
          </Box>
        )}
        {!t.doneOn && !!t.after?.length && (
          <Box title="受影响的任务">
            <ul>{t.after.map((w) => <li key={w.id}><Name to={['task', w.id]}>{w.name}</Name><span class="cap">{w.owner || '负责人待定'}</span></li>)}</ul>
          </Box>
        )}
        {!!t.needs?.length && (
          <Box title="交付目标、最晚就绪日">
            <Needs t={t} max={4} />
            {t.saidText && <p class="cap t-warn">{t.saidText}</p>}
          </Box>
        )}
        {!t.needs?.length && uses.length > 0 && (
          <Box title={<>交付目标{t.shared && <Tag tip="该任务由多个交付目标共用，工作量只计一次。">共用</Tag>}</>}>
            <ul>
              {uses.map((d) => (
                <li key={d.targetId}>
                  <Name to={['target', d.targetId]}>{d.name}</Name>
                  <span class="cap">{join([say.plan(d.targetId), d.byText])}</span>
                  {(d.planBad || d.runBad) && <Status text={d.stateWord} tone={d.tone} />}
                </li>
              ))}
            </ul>
          </Box>
        )}
        {t.rounds.length > 0 && <Box title="测试轮次"><Rounds rows={as.rounds(t.rounds)} /></Box>}
        {t.logs.length > 0 && (
          <Box title="近期变更">
            <ul>
              {t.logs.slice(0, 3).map((l) => (
                <li key={l.id}><span>{l.text}</span><span class="cap">{join([l.when, l.by, l.reason && `原因：${l.reason}`])}</span></li>
              ))}
            </ul>
          </Box>
        )}
      </div>
      {acts && (can || why) && (
        <div class="ti-a">{can ? <Acts acts={t.acts} more={t.more} sm pri={false} keep={9} /> : <span class="mut">{why}</span>}</div>
      )}
    </div>);
};
