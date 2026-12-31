// 一条需求：交付计划、工作安排、研发分解、依赖、改动记录。点交付目标，右边开它的明细。
import { act as cbAct, store } from '../ui/store.ts';
import { say } from '../../plan/say.ts';
import { calc } from '../../plan/calc.ts';
import { exec } from '../../plan/act-exec.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Id, Role } from '../../plan/types.ts';
import type { DocNode } from '../ui/from.ts';
import type { Kids, Todo } from '../ui/kit.tsx';
import { noPlan } from './demand.tsx';
import { CopyReply, endActs, overOf, UrgentTag } from './demand-more.tsx';
import { Split } from './demand-split.tsx';
import type { DemandView, LogRow, NeedCard, SharedCard, TargetRow, TaskRow } from './types.ts';

const C = U.C, { h, icon } = U;
const { useEffect, useRef } = U.hooks as typeof import('preact/hooks');
/** 一个动作：核心给的按钮，或者这里自己拼的 */
type Do = Omit<Todo, 'label'> & { label?: string };
/** 标题说的那件事。前三种一定带着是哪个目标 */
type Focus = { kind: '赶不上' | '有风险' | '没排期' | '都撤出'; t: TargetRow } | { kind: '没目标' | ''; t?: TargetRow };
type Risk = TargetRow['risks'][number];
type Compare = DemandView['compare'][number];
/** 页头由这一页画，研发分工那一页只给这几样 */
export interface HeadMore { say?: Kids; sub?: Kids; wait?: Kids; actions?: Kids }
/** 关系树的一行：RR 只有单号和名字，后面几样 SR、AR 才有 */
interface Doc {
  no: string;
  name: string;
  versionText?: string;
  managed?: boolean;
  missing?: string;
  content?: string;
  tasks?: DemandView['tree']['srs'][number]['ars'][number]['tasks'];
}
export interface BillProps { d: DemandView; id: Id; no?: string | null }
// 这一步该谁办。自己办不了的，不放锁住的按钮，写“待谁做什么”
const role = (x: Role) => Object.values(store.state.people).filter((k) => (k.roles || []).includes(x)).map((k) => k.name),
  few = (l: string[], x: string) => (l.length === 1 ? l[0] : x);
// 负责人自己办的，和 act-exec.js 里用 OWN 的一样；别的任务动作等组长
const OWNER = ['task.start', 'task.left', 'task.finish', 'test.pass', 'test.reject', 'fix.confirm'];
// 按人数管理的组是安排人数，不分到人；两种都有就只写“处理”
const toAssign = (d?: DemandView) => (d ? d.tasks : []).filter((t) => t.state === '等分配' && (!t.hand || t.hand.code === '等定人'));
const assignWord = (d?: DemandView) => {
  const m = uniq(toAssign(d).map((t) => ((store.state.groups[(store.state.tasks[t.id] || {}).groupId ?? ''] || {}).mode === '人数')));
  return m.length > 1 ? '处理' : m[0] ? '安排人数' : '分配人员';
};
// 分工等谁：指定的 SE，没指定的是 SE 组长
const seText = (id: Id) => say.join(say.seOf(id).map(say.person), 2) || 'SE ';
export const waitFor = (a: Do, d?: DemandView) => {
  const st = store.state,
    k = st.tasks[a.payload.taskId as Id],
    lead = (g: Id | null) => (g ? say.leadNames(g) : ''),
    by = d && d.head.byId ? d.head.by : '产品',
    se = d ? seText(d.head.id) : 'SE ';
  const [who, what] = ({
    'plan.set': [few(role('开发经理'), '开发经理'), '排期'],
    'task.assign': [d ? uniq(toAssign(d).map((t) => lead((st.tasks[t.id] || {}).groupId)).filter(Boolean)).join('、') : '', assignWord(d)],
    'work.split': [se, '分工'],
    'target.expect': [by, '设置交付期望'],
    'need.refine': [se, '明确依赖项'],
    'demand.owner': ['开发经理', '指定产品负责人'],
    'content.add': [by, '添加交付内容'],
    'demand.edit': [by, '确认范围']
  } as Record<string, string[]>)[a.type]
    || (
      k
        ? [OWNER.includes(a.type) ? (st.people[exec.boss(st, k) ?? ''] || {}).name : lead(k.groupId), cbAct.name(a.type, a.payload)]
        : ['', '']
    );
  return what ? sp(`待${who || '组长'}${what}`) : (cbAct.can(a.type, a.payload).reason || '');
};
// 还差的一步：能办的放按钮，办不了的写等谁。没分工、退回、等回复、没分人，各等各的人
const LABEL: Record<string, string> = { 没加任务: '分工', 没分工: '分工', 退回: '调整分工' },
  WAIT: Record<string, string> = { 没加任务: '分工', 没分工: '分工', 退回: '调整分工' };
const Step = ({ a, d, code = '', who }: { a: Do; d: DemandView; code?: string; who?: string }) => (
  cbAct.can(a.type, a.payload).ok
    ? h(C.Act, {
      act: { ...a, label: LABEL[code] || (a.type === 'work.reply' ? '接单' : a.label) || cbAct.name(a.type, a.payload) },
      sm: true
    })
    : h('span', { class: 'mut' }, code === '等回复' ? sp(`待${who || '组长'}回复`) : WAIT[code] ? sp(`待${seText(d.head.id)}${WAIT[code]}`) : waitFor(a, d))
);
const sp = (t: string) => say.sp(t);
const uniq = <T,>(a: T[]) => [...new Set(a)];

const targetsOf = (d: DemandView) => d.contents.flatMap((c) => c.targets);
// 标题说的是哪个交付目标、哪件事。标题和主按钮都从这里来，不会各说各的
const focusOf = (d: DemandView): Focus => {
  const ts = targetsOf(d), hit = (code: string) => ts.find((t) => t.fit.code === code), un = ts.find(noPlan);
  if (d.head.noTrain || d.progress.counts.full) return { kind: '' };
  const out = ts.length > 0 && ts.every((t) => t.withdrawn);
  const kind = hit('赶不上') ? '赶不上' : hit('有风险') ? '有风险' : !ts.length ? '没目标' : out ? '都撤出' : un ? '没排期' : '';
  return { kind, t: out ? ts[0] : hit(kind) || un } as Focus;
};
const mainOf = (d: DemandView, f: Focus) => {
  const ok = (a: Todo | null) => a && cbAct.can(a.type, a.payload).ok && a,
    id = d.head.id,
    set = (label: string) => f.t && ok({ type: 'plan.set', payload: { items: [{ targetId: f.t.id }] }, label });
  if (f.kind === '赶不上')
    return set('调整计划') || ok({ type: 'target.expect', payload: { targetId: f.t.id }, label: f.t.expect ? '调整交付期望' : '设置交付期望' });
  if (f.kind === '有风险') return ((f.t.risks.find((r) => r.act && ok(r.act)) || {} as Partial<Risk>).act) || set('调整计划');
  if (f.kind === '都撤出') return ok({ type: 'target.restore', payload: { targetId: f.t.id }, label: '重新纳入交付目标' });
  if (f.kind === '没目标')
    return d.contents.length
      ? ok({ type: 'content.edit', payload: { contentId: d.contents[0].id }, label: '选择交付火车' })
      : ok({ type: 'content.add', payload: { demandId: id }, label: '添加交付内容' });
  if (
    f.kind === '没排期'
    && d.missing.some((m) => m.code === '没分工')
    && cbAct.can('work.split', { demandId: id }).ok
    && !cbAct.can('plan.set', { items: [{ targetId: f.t.id }] }).ok
  ) return { type: 'work.split', payload: { demandId: id }, label: '分工' };
  if (f.kind === '没排期') return calc(store.state).split(f.t.id) ? set('排期') : ok({ type: 'work.split', payload: { demandId: id }, label: '分工' });
  return null;
};
// 第一行：交付到哪了，卡在哪
const sayOf = (d: DemandView, f: Focus): Kids => {
  const { counts: n } = d.progress, ts = targetsOf(d), many = d.contents.length > 1, un = ts.filter(noPlan).length;
  const who = many && f.t ? `“${f.t.content}”` : '', at = f.t && f.t.plan ? say.shift(f.t.plan.shiftId) : '';
  if (d.head.noTrain)
    return [
      h('span', { class: d.head.fit.tone === 'warn' ? 't-warn' : '' }, d.tasks.length ? d.head.fit.text : '待分工'),
      d.head.dueOn && d.head.fit.tone !== 'warn' && `，要求 ${U.cn(d.head.dueOn)}前完成`
    ];
  if (n.full) return d.progress.text;
  const lead = many ? (n.contentsFull ? `${d.contents.length} 项内容中 ${n.contentsFull} 项已完整交付，` : '')
    : n.released ? `${n.total} 个交付目标中 ${n.released} 个已发布，`
    : '';
  if (f.kind === '赶不上') return [lead, who, h('span', { class: 't-bad' }, '预计延期'), sp(`，计划班次为${at}`)];
  if (f.kind === '有风险') return [lead, who, at && sp(`${who ? '随 ' : ''}${at} 发布`), h('span', { class: 't-warn' }, '有风险')];
  if (f.kind === '都撤出') return ts.length > 1 ? sp(`${ts.length} 个交付目标均已撤出`) : '交付目标已撤出';
  if (f.kind === '没目标') return d.head.scopeTBD ? '范围待确认，确认后再排期' : '交付火车待定';
  if (un) return [lead, un === ts.length ? (un > 1 ? `${un} 个交付目标均未排期` : '未排期') : `${un} 个交付目标未排期`];
  if (/没排完|没定人/.test(d.head.fit.code)) return [lead, d.head.fit.text];
  if (d.head.fit.code === '没有 RR') return [lead, d.progress.allOn, d.progress.allOn && '，', '未关联 RR']; // 日子没事，只差一个单号，不叫有风险；等谁关联写在副标题
  return [lead, d.head.fit.code === '不用看' ? d.head.fit.text : d.progress.allOn];
};

const RRNo = ({ d, act }: { d: DemandView; act: Do | null }) => {
  const no = d.missing.find((m) => m.code === '没有 RR');
  if (d.head.rr) return h('span', { class: 'code' }, h(C.Term, { k: 'RR' }, d.head.rr));
  if (!no) return h('span', null, d.head.kind);
  const on = (no.text.match(/\d+ 月 \d+ 日/) || [''])[0];
  return h('span', { class: 'r' },
    h(C.Status, { t: 'open', text: '未关联 RR' }),
    // 不随火车、已经发布的没有封版日，只写未关联
    on && h('span', { class: 'demand-wide' },
      sp(d.head.byId && d.head.byId !== store.me().id ? `请${d.head.by}在 ${on}封版前关联 RR` : `须在 ${on}封版前关联`)
    ),
    !(act && act.type === 'demand.bindRR')
      && cbAct.can('demand.bindRR', { demandId: d.head.id }).ok
      && h('button', { type: 'button', class: 'demand-in', onClick: () => U.open('demand.bindRR', { demandId: d.head.id }) }, '关联')
  );
};

interface OneProps {
  id: Id;
  tab?: string | null;
  target?: string | null;
  task?: string | null;
  view?: string | null;
  no?: string | null;
}
export const One = (p: OneProps) => {
  U.useLogs('demand', p.id);
  const d = q.demand(p.id), me = store.person()!;
  if (!d)
    return h('div', { class: 'panel' },
      h(C.Empty, { title: '未找到该需求', action: h(C.Btn, { href: '#/demand' }, '查看全部需求') }, '链接可能有误，或该需求已被移除。')
    );
  const id = p.id,
    noTrain = d.head.noTrain,
    // 页签名认不得的（旧收藏、手输的），照没写的办，不留一块空白
    tab = p.tab && ['work', 'need', 'log'].includes(p.tab) ? p.tab : p.tab === 'tree' || noTrain ? 'work' : '',
    level = cbAct.can('plan.set', { items: [] }).ok ? 4 : 0;
  // 主按钮：先办标题说的那件；自己办不了，再看还缺什么；都没有时，提出人加内容
  // RR 号封版前补就行，不挡别人开工
  const mine = d.head.byId === me.id,
    f = focusOf(d),
    can = d.missing.filter((m) => m.act && m.act.ok),
    todo = (!mine && can.find((m) => m.code !== '没有 RR')) || can[0];
  // 标题说的事自己办不了，就不拿别的按钮顶上
  const act = mainOf(d, f) || (todo && !['赶不上', '有风险', '都撤出'].includes(f.kind) ? todo.act : null),
    add = !noTrain && !(act && act.type === 'content.add') && cbAct.can('content.add', { demandId: id }).ok,
    first = !act && !f.kind && (mine || !level);
  const rest: Todo[] = d.acts.filter(
    (a) => a.ok && !['content.add', 'work.split', 'task.add'].includes(a.type) && !(act && a.type === act.type)
  ).map((a) => (a.type === 'source.refresh' ? { ...a, label: '刷新 RR 数据', payload: { scope: 'rr', id } } : a));
  if (d.head.rr && !rest.some((a) => a.type === 'source.refresh') && cbAct.can('source.refresh', { scope: 'rr', id }).ok)
    rest.push({ type: 'source.refresh', label: '刷新 RR 数据', payload: { scope: 'rr', id } });
  rest.push(...endActs(id, d.acts));
  const n = d.progress.counts, over = overOf(id), state = store.state.demands[id];
  const TABS: (false | [id: string, label: string, n?: number | null])[] = [
    !noTrain && ['', '交付计划'],
    ['work', '研发分工', d.tasks.length || null],
    ['need', '依赖', d.needs.length + d.waited.length || null],
    ['log', '变更记录']
  ];
  const own = h('div', { class: 'demand-meta' },
    h(RRNo, { d, act: tab === 'work' ? null : act }),
    n.total > 1 && h(C.Progress, { done: n.released, total: n.total, unit: '个目标已发布' }),
    d.head.byId
      ? h('span', null, sp(`${d.head.by}提出`))
      : h('span', { class: 'r' },
        '产品负责人待定',
        cbAct.can('demand.owner', { demandIds: [id] }).ok && h(
          'button',
          { type: 'button', class: 'demand-in', onClick: () => U.open('demand.owner', { demandIds: [id] }) },
          '指定'
        )
      ),
    state.seId && !state.end && !state.track && h('span', null, sp(`由${say.person(state.seId)}分工`)),
    tab !== 'work' && ['赶不上', '有风险'].includes(f.kind) && !n.unplanned && h('span', null, d.progress.allOn),
    tab !== 'work' && d.head.desc && h('span', { class: 'demand-desc', ...U.tip(d.head.desc) }, h('span', null, d.head.desc))
  );
  const usual = over
    ? [over.act && h(C.Act, { act: over.act, pri: true })]
    : [
      add && h(C.Act, { type: 'content.add', payload: { demandId: id }, pri: first, icon: 'plus' }, '添加交付内容'),
      act && h(C.Act, { act, pri: true }),
      !act && !f.kind && !first && level === 4 && !noTrain && !state.track && !n.full && h(C.Btn, { pri: true, href: '#/plan' }, '排期')
    ];
  const head = (more: HeadMore = {}) => {
    // 已经收尾、退回的：研发分工那一页也只说这件事
    const { say = over ? over.say : sayOf(d, f), sub = over && over.sub, wait, actions = usual } = over ? {} as HeadMore : more;
    return h(C.Head, {
      back: { label: '需求', to: ['demand'] },
      obj: [d.head.name, ' ', h(UrgentTag, { id })],
      say: h('span', { class: 'demand-title' }, say),
      sub: wait ? h('div', { class: 'demand-meta wrap' }, h('span', null, wait), h(RRNo, { d, act: tab === 'work' ? null : act }))
        : sub ? h('div', { class: 'demand-meta wrap' }, d.head.rr && h(RRNo, { d, act: tab === 'work' ? null : act }), sub)
        : own,
      actions: [!noTrain && !state.track && h(CopyReply, { id }), rest.length > 0 && h(C.More, { acts: rest }), actions]
    });
  };
  const tabs = h(C.Tabs, {
    cur: tab,
    items: TABS.filter((x) => x !== false).map(
      ([k, label, num]) => ({ id: k, label, n: num, href: U.href('demand', { id, tab: k || null }) })
    )
  });
  if (tab === 'work') return h(Split, { d, id, task: p.task, view: p.no ? 'bill' : p.view, no: p.no, head, tabs, Bill });
  return [
    head(),
    tabs,
    tab === '' && h(Plan, { d, id, target: p.target }),
    tab === 'need' && h(Need, { d, id }),
    tab === 'log' && h(Log, { d }),
  ];
};

// ───── 交付计划 ─────
function Plan({ d, id, target }: { d: DemandView; id: Id; target?: string | null }) {
  const [, setTarget] = U.useQuery('target', '');
  const all = d.contents.flatMap((c) => c.targets),
    cur = all.find((t) => t.id === target),
    kid = Object.fromEntries(d.contents.map((c) => [c.id, c]));
  // 对不上的，和还没写的，是两件事
  const goals = d.compare.filter((c) => c.code === '日期分歧' && c.tone === 'warn'),
    // 换了火车、原来定的那班不再算数的，单独请产品重新确认，不和从没定过的混在一起
    again = d.compare.filter((c) => c.oldExpect),
    blank = d.compare.filter((c) => /研发新增|没给期望/.test(c.code) && !c.oldExpect);
  const live = all.filter((t) => ['赶不上', '有风险'].includes(t.fit.code));
  // 卡在哪：上游没给到的画图，别的一条一行
  const ups = uniq([
    ...d.shared.filter((s) => s.planBad || s.runBad).map((s) => s.id),
    ...d.needs.filter((n) => ['bad', 'warn'].includes(n.tone) && !n.coarse).flatMap((n) => n.taskIds)
  ])
    .map((k) => q.shared(k)!)
    .filter((s) => s.downs.some((x) => x.planBad || x.runBad));
  const seen: Record<string, Risk & { on: TargetRow[] }> = {};
  live.forEach(
    (t) => t.risks.filter(
      (r) => r.tone !== 'idle' && !/没有 RR|没排完|没定人/.test(r.code) && !(ups.length && /赶不上|未对齐|延期|对方计划|按进度/.test(r.code))
    ).forEach((r) => { (seen[r.text] = seen[r.text] || { ...r, on: [] }).on.push(t); })
  );
  const stuck = Object.values(seen), steps = d.missing.filter((m) => !['没有 RR', '没定产品'].includes(m.code)); // 这两样页头已经写了
  if (!all.length)
    return h('section', { class: 'panel' },
      h(
        C.Empty,
        {
          title: d.head.scopeTBD ? '范围待确认' : '交付火车待定',
          action: d.contents.length
            ? h(C.Act, { type: 'content.edit', payload: { contentId: d.contents[0].id } }, '选择交付火车')
            : h(C.Act, { type: 'content.add', payload: { demandId: id } }, '添加交付内容')
        },
        '确定交付火车后，将在此按班次显示各火车的交付时间。'
      )
    );

  const m = U.as.matrix(q.matrix({}), { demandId: id, shifts: uniq(all.map((t) => t.trainId)).length > 2 ? 2 : 3 });
  const rows = m.rows.map((r) => {
    const c = kid[r.id];
    return {
      ...r,
      sub: h('span', { class: 'demand-sub' },
        h('span', null, c.expectText),
        cbAct.can('content.edit', { contentId: r.id }).ok && h(
          'button',
          { type: 'button', class: 'demand-in', 'aria-label': `编辑“${c.name}”`, onClick: () => U.open('content.edit', { contentId: r.id }) },
          '编辑'
        )
      )
    };
  });
  return [
    h(
      C.SideBox,
      {
        side: cur && Target({
          t: cur,
          tasks: d.tasks.filter((k) => k.serves.some((s) => s.id === cur.id)),
          onClose: () => setTarget('')
        })
      },
      h('section', { class: 'panel' },
        h(C.Matrix, { ...m, rows, cur: target, name: id, sumLabel: '按期情况', onCell: (x) => setTarget(x.id === target ? '' : x.id) })
      ),
      steps.length > 0
        && !d.progress.counts.full
        && h(C.Sec, { title: '待完成事项' },
          h('section', { class: 'panel' },
            steps.map((s) => h(C.Todo, {
              key: s.text,
              title: s.text,
              tone: s.tone || (/有变化/.test(s.code) ? 'warn' : 'open'),
              actions: s.act ? h(Step, { a: s.act, d, code: s.code, who: s.who })
                : s.wait ? h('span', { class: 'mut' }, s.wait)
                : s.to && h(C.Go, { to: s.to }, '查看')
            }))
          )
        ),
      goals.length > 0 && h(C.Sec, { title: '与产品期望不符的目标', note: '可调整计划，也可调整交付期望' },
        h('section', { class: 'panel' }, h(Goals, { rows: goals, all }))
      ),
      again.length > 0 && h(C.Sec, { title: '交付期望待重新确认', note: '交付目标换了火车，原期望的班次不再适用' },
        h('section', { class: 'panel' },
          again.map((c) => h(C.Todo, {
            key: c.targetId,
            tone: 'warn',
            title: c.name,
            why: c.oldExpect!.text,
            actions: h(Step, { a: { type: 'target.expect', payload: { targetId: c.targetId }, label: '重新确认期望' }, d })
          }))
        )
      ),
      blank.length > 0 && h(C.Sec, { title: '产品未设置期望的目标', note: '不影响排期' },
        h('section', { class: 'panel' },
          blank.map((c) => {
            const t = all.find((x) => x.id === c.targetId)!;
            return h(C.Todo, {
              key: t.id,
              title: t.name,
              why: t.plan ? `计划 ${t.plan.short}，${U.cn(t.plan.date)}发布` : t.earliest ? `未排期，最早可排 ${t.earliest.short}` : '未排期',
              actions: h(Step, { a: { type: 'target.expect', payload: { targetId: t.id } }, d })
            });
          })
        )
      ),
      (ups.length > 0 || stuck.length > 0) && h(C.Sec, { title: '延期与风险原因' },
        ups.map((s) => h('section', { class: 'panel demand-up', key: s.id }, h(End, endOf(s, d, live)), h(C.Need, U.as.need(s)))),
        stuck.length > 0 && h('section', { class: 'panel' },
          stuck.map((r) => h(C.Todo, {
            key: r.text,
            tone: r.tone,
            title: r.title,
            why: `${r.text}。影响：${uniq(r.on.map((t) => t.name)).join('、')}`,
            actions: r.act && h(Step, { a: r.act, d })
          }))
        )
      )
    ),
  ];
}
// 图上面第一行：一句结论。都是 core 给的话，这里只挑哪一句
const endOf = (s: SharedCard, d: DemandView, live: TargetRow[] = []) => {
  const n = d.needs.find((x) => x.taskIds.includes(s.id) && ['bad', 'warn'].includes(x.tone)),
    k = live.flatMap((t) => t.risks).find((x) => x.to && 'id' in x.to && x.to.id === s.id && ['bad', 'warn'].includes(x.tone));
  return n ? { text: n.text, tone: n.tone } : k ? { text: k.text, tone: k.tone } : { text: s.line, tone: s.tone };
};
const End = ({ text, tone }: { text: string; tone: string }) => h('p', { class: 'demand-say' }, h(C.Mark, { t: tone }), h('b', null, text));

const Goals = ({ rows, all }: { rows: Compare[]; all: TargetRow[] }) => h(C.Table<Compare & { id: Id; t: TargetRow }>, {
  name: 'goals',
  label: '与产品期望不符的目标',
  rows: rows.map((r) => ({ ...r, id: r.targetId, t: all.find((t) => t.id === r.targetId)! })),
  cols: [
    {
      key: 'name',
      label: '交付目标',
      render: (r) => [h('b', null, r.t.content), h('div', { class: 'cap' }, h(C.Train, { color: r.t.color, name: r.t.train }))]
    },
    { key: 'expect', label: '产品期望', width: '132px', render: (r) => Shift(r.expect, '未设置') },
    { key: 'plan', label: '当前计划', width: '132px', render: (r) => Shift(r.plan, '未排期') },
    { key: 'study', label: '最早可达', width: '132px', render: (r) => Shift(r.study || r.t.forecast, '暂无法估算') },
    { key: 'text', label: '差异说明', width: '236px', render: (r) => h('span', { class: 'mut' }, r.code === '研发新增' ? '研发添加，产品未设置期望' : r.text) },
    {
      key: 'act',
      label: h('span', { class: 'vh' }, '操作'),
      width: '178px',
      align: 'right',
      render: (r) => {
        const e = { type: 'target.expect', payload: { targetId: r.id } },
          pl = { type: 'plan.set', payload: { items: [{ targetId: r.id }] } };
        return h('span', { class: 'r demand-ar' },
          r.code !== '研发新增' && cbAct.can(pl.type, pl.payload).ok && h(C.Act, { ...pl, sm: true }, r.plan ? '调整计划' : '排期'),
          h(C.Act, { ...e, sm: true }, r.expect ? '调整期望' : '设置期望')
        );
      }
    },
  ]
});
const Shift = (x: Compare['expect'], none: string) => (
  x
    ? [h('b', { class: 'num' }, x.shiftId ? x.short : U.cn(x.date)), x.shiftId && h('div', { class: 'cap num' }, U.cn(x.date))]
    : h('span', { class: 'cap' }, none)
);

// ───── 一个交付目标的明细：盖在右边，矩阵不动 ─────
// 先摆哪个动作听 core 的（acts 第一个）；自己办不了的收进 ···，那里写着谁能办
function Target({ t, tasks, onClose }: { t: TargetRow; tasks: TaskRow[]; onClose: () => void }) {
  const ok = (a: Do) => cbAct.can(a.type, a.payload).ok,
    main = t.acts.filter((a) => ['plan.set', 'target.expect', 'target.restore'].includes(a.type)),
    acts = main.filter(ok),
    more = [...t.acts.filter((a) => !main.includes(a)), ...main.filter((a) => !ok(a))];
  const open = tasks.filter((k) => k.tone !== 'done'), gone = t.withdrawn;
  return h(
    C.Side,
    {
      key: t.id,
      title: t.content,
      onClose,
      label: sp(`${t.name}明细`),
      sub: [h(C.Train, { color: t.color, name: t.train }), h('span', { class: 'num' }, t.planText)],
      acts, more
    },
    h(C.SideSec, null,
      h(C.SideFacts, {
        items: [
          !gone && [
            '按期情况',
            [
              h(C.Live, { v: t.fit.word }, h(C.Status, { text: t.fit.word, tone: t.fit.tone, wrap: true })),
              t.why && h('span', { class: 'cap' }, t.fit.code === '赶不上' ? t.fit.text.replace(/^.*?：/, '') : t.why)
            ]
          ],
          [
            '当前进度',
            [
              h(C.Status, { text: t.step.word, wrap: true }),
              t.missed && h('span', { class: 'cap' }, t.missed.text),
              gone && h('span', { class: 'cap' }, `原因：${gone.reason}`)
            ]
          ],
          !gone && [
            '期望对比',
            t.gap
              ? h(C.Status, { text: t.gap.text, tone: t.gap.tone, wrap: true })
              : h('span', { class: 'mut' }, t.expect ? '未排期，暂无法比较' : t.oldExpect ? t.oldExpect.text : '产品未设置期望')
          ],
        ]
      })
    ),
    h(C.SideSec, null,
      h(C.DayLine, { points: U.as.days(gone ? { ...t, plan: null, forecast: null } : t) }),
      t.early && h('p', { class: 'cap demand-top' }, t.early.text)
    ),
    (t.plans.length > 1 || t.outs.length > 0) && h(C.SideSec, { title: '计划变更' },
      h('ul', { class: 'demand-hist' }, [...t.outs, ...t.plans.slice(1).reverse().map((x) => x.text)].map((x) => h('li', { key: x }, x)))
    ),
    tasks.length > 0 && h(
      C.SideSec,
      { title: `任务 ${tasks.length} 项${open.length && open.length < tasks.length ? `，未完成 ${open.length} 项` : ''}` },
      h('ul', { class: 'demand-work' },
        tasks.map((k) => h('li', { key: k.id },
          h(C.Name, { to: ['task', k.id], class: 'cut' }, k.name),
          h('span', { class: 'cap cut' }, k.peopleText),
          h(C.Status, { text: k.stateText, tone: k.tone })
        ))
      )
    )
  );
}

// ───── 按 DevOps 单据看：RR、SR、AR 一棵树，核对哪条 AR 是看板里的哪条任务 ─────
function Bill({ d, id, no }: BillProps) {
  const [more, setMore] = U.useKeep('others', false),
    src = q.source(),
    rr = d.head.rr,
    miss = (d.tree.last || {}).miss,
    ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!no) return;
    const { srs, ars } = store.state, sr = srs[ars[no]?.srNo ?? no];
    if (sr && !sr.managed) setMore(true); // 没纳入管理的平时收着，点名看它就展开
    return U.toRow(() => [...ref.current?.querySelectorAll('.code') ?? []].find((x) => x.textContent === no)?.closest('.tree-r'));
  }, [no]);
  if (!rr)
    return h('section', { class: 'panel' },
      h(C.Empty, { title: '未关联 RR', action: h(C.Act, { type: 'demand.bindRR', payload: { demandId: id } }, '关联 RR') },
        d.tasks.length ? `当前 ${d.tasks.length} 项任务在看板中创建。关联后可与 AR 对应，已有计划和投入保留。` : '关联 RR 后，将在此显示其 SR 和 AR。'
      )
    );
  // 上面已经挡掉没关联 RR 的，第一行一定是 RR，下面一定带着 SR
  const nodes = U.as.tree<Doc>(d.tree),
    root = nodes[0] as DocNode<Doc> & { children: DocNode<Doc>[] },
    own = { ...root, children: root.children.filter((s) => s.managed) },
    others = root.children.filter((s) => !s.managed);
  const cols: { label: Kids; render: (n: DocNode<Doc>) => Kids }[] = [
    { label: h(C.Term, { k: '部件版本' }), render: (n) => (n.kind === 'RR' ? null : h('span', { class: 'cut', ...U.tip(n.ver) }, n.ver)) },
    {
      label: '对应的内容（SR）或任务（AR）',
      render: (n) => (
        n.kind === 'RR' ? null
          : n.kind === 'SR' ? (n.content ? h('span', { class: 'cut mut' }, n.content) : h('span', { class: 'cap' }, '内容待指定'))
          : n.missing ? h(C.Tag, { tone: 'warn', tip: '看板中的人员安排和进度保留不变' }, n.missing)
          : n.tasks!.length ? h('span', { class: 'r demand-tk' },
            h(C.Name, { to: ['task', n.tasks![0].id], class: 'cut demand-n' }, n.tasks![0].name),
            h(C.Status, { text: n.tasks![0].stateText, tone: n.tasks![0].tone })
          )
          : h('span', { class: 'cap' }, n.managed ? '待分工' : '')
      )
    },
    {
      label: h('span', { class: 'vh' }, '操作'),
      render: (n) => (
        n.kind === 'RR' ? null
          : n.kind === 'SR' && n.missing ? h(C.Tag, { tone: 'warn', tip: '看板中的人员安排和进度保留不变' }, n.missing)
          : h('span', { class: 'demand-ar sp r' },
            n.managed
              ? h(C.More, {
                sm: true,
                label: `更多操作：${n.no}`,
                acts: [{ type: 'scope.set', payload: { nos: [n.no], managed: false }, label: '移出管理' }]
              })
              : h(C.Act, { type: 'scope.set', payload: { nos: [n.no], managed: true }, sm: true, quiet: true }, '纳入管理')
          )
      )
    },
  ],
    W = 'var(--demand-tree)';
  return h('div', { ref, class: 'demand-tree' },
    src.on
      && src.fail
      && h('div', { class: 'demand-bar1' },
        h(C.SourceBar, {
          mode: 'down',
          at: d.tree.last && !miss ? U.cn(d.tree.last.on) : '',
          onRetry: () => U.open('source.refresh', { scope: 'rr', id })
        })
      ),
    !src.fail
      && d.tree.gaps.length > 0
      && h('div', { class: 'demand-bar1' }, h(C.SourceBar, { mode: 'part', missing: d.tree.gaps.map((x) => x.text).join('、') })),
    (src.on || root.children.length > 0) && h('div', { class: 'bar' },
      h('span', { class: 'mut' },
        sp(
          [
            root.children.length
              && `当前管理 ${d.tree.managed} 个 SR、${own.children.reduce((k, x) => k + x.children!.filter((a) => a.managed).length, 0)} 个 AR`,
            d.tree.last
              ? `最近于 ${U.cn(d.tree.last.on)}${miss ? `查询，${miss}` : `从 DevOps 获取${d.tree.last.result === '说不准全不全' ? '，数据完整性待核实' : ''}`}`
              : '尚未从 DevOps 获取'
          ]
            .filter(Boolean)
            .join('，')
        )
      ),
      h('span', { class: 'sp' }),
      src.on && h(C.Act, { type: 'source.refresh', payload: { scope: 'rr', id }, sm: true, icon: 'refresh' }, '刷新')
    ),
    !root.children.length
      ? h('section', { class: 'panel' },
        src.on
          ? h(C.Empty, { title: miss ? sp(`${miss.replace(' RR 本身', '')} ${rr}`) : d.tree.line },
            miss ? `${miss.startsWith('未查到') ? '单号可能有误，或当前账号无权查看。' : ''}可先按该 RR 规划，之后再刷新查询。` : 'DevOps 中新增 SR、AR 后，刷新即可获取。'
          )
          : h(C.Empty, { title: '未接入 DevOps' }, '请在看板中添加任务。')
      )
      : h('section', { class: 'panel' },
        h(C.Tree<DocNode<Doc>>, { nodes: own.children.length ? [own] : [{ ...root, children: [] }], cols, widths: W }),
        others.length > 0 && h('button', { type: 'button', class: 'demand-more', 'aria-expanded': more, onClick: () => setMore(!more) },
          icon('right', 14),
          `另有 ${others.length} 个 SR 未纳入管理，仅供查阅`
        ),
        more && h('div', { class: 'demand-ro' }, h(C.Tree<DocNode<Doc>>, { nodes: others, cols, widths: W }))
      )
  );
}

// ───── 依赖 ─────
// n.state 是内部码，这里换成给人看的字
const STATE: Record<string, string> = {
  对方没安排: '待分配人员',
  这里没排期: '当前目标未排期',
  计划和进度都晚: '预计延期',
  对方计划晚: '计划晚于截止日',
  按进度晚: '按当前进度将延期',
  对得上: '可按期就绪',
  就绪日期待定: '就绪日期待定'
};
/** 依赖的是看板以外的工作：没有负责人和单号，只有名字和就绪日期 */
const outside = (n: NeedCard) => n.up.kind === 'out';
function Need({ d, id }: { d: DemandView; id: Id }) {
  const live = d.contents.flatMap((c) => c.targets).filter((t) => !t.actual && !['已撤出', '已上车', '已发布'].includes(t.cell)).map((t) => t.id);
  const add = h(C.Act, { type: 'need.add', payload: { demandId: id }, sm: true, icon: 'plus' }, '添加依赖'),
    graph = d.shared.filter((s) => s.downs.length && s.tone !== 'idle' && !s.downs.every((x) => x.tone === 'done')),
    vague = d.waited.filter((n) => n.coarse),
    given = d.waited.filter((n) => !n.coarse && !graph.some((s) => n.taskIds.includes(s.id)));
  return [
    h('div', { class: 'demand-sec1' },
      h('div', { class: 'sec-h' },
        h('h2', null, '依赖项'),
        d.needs.length > 0 && h('span', { class: 'cap num' }, `${d.needs.length} 项`),
        h('span', { class: 'sp' }),
        live.length > 0 && add
      ),
      h('section', { class: 'panel demand-needs' },
        !d.needs.length
          ? h(C.Empty, { title: '暂无依赖项' }, live.length ? '本需求须等待其他需求完成时，可在此添加依赖。添加后通知相关负责人和组长，无需审批。' : '确定交付目标后，可在此添加依赖。')
          : h(C.Table<NeedCard & { name: string }>, {
            name: 'needs',
            label: '依赖项',
            rows: d.needs.map((n) => ({ ...n, name: n.up.name })),
            cols: [
              {
                key: 'up',
                label: '依赖内容',
                render: (n) => [
                  h(C.Name, { to: n.taskIds.length ? ['task', n.taskIds[0]] : n.up.demandId ? ['demand', n.up.demandId] : null },
                    n.coarse ? n.up.demand || n.up.name : n.up.name
                  ),
                  h('div', { class: 'cap' },
                    [
                      outside(n) ? '看板以外的工作' : n.coarse ? n.up.id : n.up.demand,
                      n.owner && (/^(负责人待定|还没)/.test(n.owner) ? n.owner : `负责人：${n.owner}`)
                    ]
                      .filter(Boolean)
                      .map(sp)
                      .join('，')
                  ),
                  n.scope && h('div', { class: 'cap' }, `所需内容：${n.scope}`)
                ]
              },
              { key: 'cond', label: '所需阶段', width: '112px', render: (n) => (outside(n) ? (n.cond === '设计完成' ? '影响开发' : '影响测试') : n.cond) },
              {
                key: 'downs',
                label: '受影响的目标',
                width: '160px',
                render: (n) => n.downs.map(
                  (x) => h('div', { key: x.targetId }, h(C.Name, { to: ['target', x.targetId], class: 'demand-n' }, x.name))
                )
              },
              {
                key: 'st',
                label: '就绪情况',
                width: '330px',
                render: (n) => (
                  n.coarse
                    ? [h(C.Status, { t: 'open', text: '依赖项待明确' }), h('div', { class: 'cap' }, '明确具体的 SR 或 AR 后，才能计算日期')]
                    : [
                      h(C.Status, { text: STATE[n.state] || n.state, t: U.markOf(n.state, n.tone) }),
                      n.text !== n.state && h('div', { class: 'cap demand-why' }, n.text)
                    ]
                )
              },
              {
                key: 'act',
                label: h('span', { class: 'vh' }, '操作'),
                width: '150px',
                align: 'right',
                render: (n) => {
                  // 看板以外的只有名字和日子可改；日子还没填的，跟“依赖项待明确”一样露在外面
                  const late = outside(n) && !store.state.needs[n.id]?.readyOn,
                    acts = n.acts.map((x) => (
                      x.type !== 'need.refine'
                        ? x
                        : { ...x, label: !outside(n) ? n.coarse ? '明确依赖项' : x.label : late ? '填写就绪日期' : '修改就绪日期' }
                    )),
                    first = (x: (typeof acts)[number]) => x.type === 'need.refine' && (n.coarse || late);
                  return h(C.Acts, {
                    acts: acts.filter(first),
                    more: acts.filter((x) => !first(x)),
                    sm: true
                  });
                }
              },
            ]
          })
      )
    ),
    h(C.Sec, { title: '受影响的交付目标', note: d.waited.length ? `${d.waited.length} 项依赖` : '' },
      !graph.length && !vague.length && !given.length
        ? h('section', { class: 'panel' }, h(C.Empty, { title: '暂无受影响的交付目标' }, '任务供多个目标共用，或其他需求依赖本需求时，将在此显示各自的最晚就绪日。'))
        : [
          vague.length > 0 && h('section', { class: 'panel demand-up' },
            vague.map((n) => h(C.Todo, {
              key: n.id,
              tone: 'open',
              title: `${n.downs.map((x) => x.name).join('、')}依赖 ${n.up.id}，依赖项待明确`,
              why: n.scope ? `所需内容：${n.scope}。明确具体的 SR 或 AR 后，才能计算日期` : '明确具体的 SR 或 AR 后，才能计算日期',
              actions: h(C.Act, { type: 'need.refine', payload: { needId: n.id }, sm: true }, '明确依赖项')
            }))
          ),
          graph.map((s) => h('section', { class: 'panel demand-up', key: s.id },
            h(End, { text: s.line, tone: s.tone }),
            h(C.Need, U.as.need(s)),
            h('div', { class: 'panel-f r' },
              h('span', { class: 'sp' }, s.once),
              s.acts.some((a) => a.ok) && h(C.Acts, { acts: s.acts.filter((a) => a.ok), sm: true })
            )
          )),
          given.length > 0 && h('section', { class: 'panel demand-up' },
            given.map((n) => h(C.Todo, {
              key: n.id,
              tone: n.tone,
              title: sp(`${n.downs.map((x) => x.name).join('、')}依赖“${n.up.name}”`),
              why: n.tone === 'done' ? '已就绪' : n.text
            }))
          )
        ]
    ),
  ];
}

// ───── 变更记录 ─────
const KIND = [['all', '全部类型'], ['plan', '计划'], ['scope', '范围'], ['work', '任务与人员'], ['src', 'DevOps 同步']];
// 升级带来的旧记录对象给得准，只看对象：正文里带着“待排期 → 已取消”，按字认会归错
const kindOf = (l: LogRow) => (
  l.from?.startsWith('DevOps') ? 'src'
    : ['task', 'person', 'group'].includes(l.kind) ? 'work'
    : l.kind === 'target' || l.kind === 'shift' ? 'plan'
    : !/^\d/.test(l.from ?? '') && /排到|排期|计划|改到|(版本|上级|工作量)已变更|期望|上车|发布/.test(l.text) ? 'plan'
    : 'scope'
);
function Log({ d }: { d: DemandView }) {
  const [k, setK] = U.useQuery('kind', 'all'),
    n = (x: string) => (x === 'all' ? d.logs.length : d.logs.filter((l) => kindOf(l) === x).length),
    rows = d.logs.filter((l) => k === 'all' || kindOf(l) === k);
  return [
    h('div', { class: 'bar' },
      h(C.Seg<string>, { label: '变更类型', value: k, onChange: setK, options: KIND.map(([v, label]) => ({ v, label, n: n(v) })) })
    ),
    h('section', { class: 'panel pad' }, rows.length ? h(C.Log, { rows: U.as.log(rows) }) : h(C.Empty, { title: '暂无此类变更' }, '请选择其他类型查看。'))
  ];
}
