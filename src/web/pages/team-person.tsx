// 一个人：哪几天排多了、手上有什么、请假和需求外的工作。
import { store } from '../ui/store.ts';
import * as B from '../../plan/base.ts';
import { say, sp } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Id } from '../../plan/types.ts';
import { assigners } from '../../plan/act.ts';
import { Line, Tasks, askWho, leaveText, loadPanel, runs, toneSay, useSpan } from './team.tsx';
import { Ended, leaveActs, otherActs, personNote } from './team-people.tsx';
import { TempLines } from './team-lend.tsx';
import './past-forms.tsx';
import { Leaving } from './team-hand.tsx';

const C = U.C, { h } = U;

// 角色、所属组、投入上限和请假改过什么：平时收着，要查再展开
function Logs({ id }: { id: Id }) {
  U.useLogs('person', id);
  const rows = q.logs({ kind: 'person', limit: 500 }).rows.filter((r) => r.to && 'id' in r.to && r.to.id === id),
    [open, setOpen] = U.useKeep('logs', false);
  return rows.length > 0 && h(
    C.Sec,
    {
      title: '变更记录',
      note: `${rows.length} 条`,
      extra: h(C.Btn, { sm: true, 'aria-expanded': open, onClick: () => setOpen(!open) }, open ? '收起' : '展开')
    },
    open && h('section', { class: 'panel pad' }, h(C.Log, { rows: U.as.log(rows) }))
  );
}

function Person({ id }: { id: Id }) {
  const span = useSpan(), p = q.person(id, { days: 10, from: span.from }), me = store.me();
  if (!p) return h(C.Empty, { title: '人员名单中未找到该成员', action: h(C.Btn, { href: '#/team' }, '返回团队') });
  const self = me.id === id,
    grp = store.state.groups[p.groupIds[0] ?? ''],
    lead = B.uniq(p.groupIds.flatMap((g) => assigners(store.state, g).slice(0, 1))).map(say.person).join('、') || '管理员';
  // 排多了：最小的一笔换走就够的话，先递这一笔
  const o = p.overs[0],
    can = o ? o.items.filter((i) => i.acts.some((a) => a.type === 'task.swap' && a.ok)).sort((a, b) => a.ratio - b.ratio) : [],
    pick = can.find((i) => i.ratio >= o.over) || can[can.length - 1];
  const main = !runs() ? (self ? h(C.Btn, { pri: true, href: '#/mine' }, '查看我的任务') : null)
    : pick ? h(C.Act, { type: 'task.swap', payload: { taskId: pick.id, fromId: id }, pri: true }, '换人')
    : null;
  const fix = p.tasks.filter((t) => t.state === '等确认返修'), days = fix.reduce((n, t) => n + (t.pd || 0), 0); // 还没确认的返修没算进负载，先说一声
  const rows = p.shifts.flatMap((s) => s.tasks.map((t) => ({ ...t, _s: s })));
  return [
    h(C.Head, {
      back: { label: '团队', to: ['team'] },
      obj: p.name,
      crumb: [p.group, p.roles.join('、')].filter(Boolean).join(' · '),
      say: toneSay(p.line, o && 'bad'),
      sub: [
        p.max ? `每天最多投入 ${p.max}%` : '不参与任务安排',
        p.joins && sp(p.joins),
        personNote(store.state.people[id]),
        main && pick && runs() && sp(`建议先转交：${pick.name}（每天 ${pick.ratio}%）`),
        fix.length > 0 && sp(`另有 ${fix.length} 项返修待${self ? '本人' : p.name}确认${days ? `，约 ${B.num(days)} 人天` : ''}`)
      ]
        .filter(Boolean)
        .join(' · '),
      actions: [runs() ? h(C.More, { acts: p.acts, label: '更多' }) : p.max > 0 && askWho(lead, self ? '请假、换人' : undefined), main],
    }),
    runs() && p.leaving && h(Leaving, { d: p.leaving, key: 'leaving' }),
    p.max > 0 && h(C.Sec, { title: `负载 · ${span.title}`, note: span.note, extra: span.pick },
      h('section', { class: 'panel team-ld' }, h(C.Load, { name: 'p', first: id, ...loadPanel(p, { solo: true, foot: leaveText }) }))
    ),
    rows.length > 0 && h(C.Sec, { title: self ? '我的任务' : '负责的任务', note: `${rows.length} 项，按发布日期排列` },
      h(Tasks<(typeof rows)[number]>, {
        rows,
        view: 'person.tasks',
        who: false,
        shift: (t) => (
          t._s.shiftId
            ? h(C.Name, { to: ['shift', t._s.shiftId] }, h(C.Train, { color: t._s.color, name: say.shift(t._s.shiftId) }))
            : h('span', { class: 'mut' }, t._s.name)
        )
      })
    ),
    !rows.length
      && p.max > 0
      && h(C.Sec, { title: self ? '我的任务' : '负责的任务' },
        h('section', { class: 'panel' },
          h(C.Empty, { title: '暂无未完成的任务', action: grp && h(C.Btn, { sm: true, to: ['group', grp.id] }, sp(`查看${grp.name}`)) })
        )
      ),
    (runs() || p.leaves.length > 0 || p.others.length > 0 || p.ended.length > 0)
      && p.max > 0
      && h(C.Sec, { title: '临时投入', extra: runs() && h(C.Act, { type: 'temp.set', payload: { personId: id }, sm: true }, '临时调整投入') },
        h('section', { class: 'panel' }, p.temps.length ? h(TempLines, { rows: p.temps, who: false }) : h('p', { class: 'team-none top' }, '暂无临时支援。'))
      ),
    (runs() || p.leaves.length > 0 || p.others.length > 0 || p.ended.length > 0)
      && p.max > 0
      && h('div', { class: 'grid2 team-two' },
        h(C.Panel, { title: '请假', extra: runs() && h(C.Act, { type: 'leave.add', payload: { personId: id }, sm: true }, '登记请假') },
          p.leaves.length
            ? p.leaves.map((l) => h(Line, {
              key: l.id,
              name: l.why,
              text: say.range(l.from, l.to),
              act: h(C.Acts, { acts: leaveActs(id, l), sm: true })
            }))
            : h('p', { class: 'team-none' }, '暂无请假安排。'),
          p.turns.map((l) => h('p', { class: 'team-hint', key: l.id }, '此记录实为借调，目前按请假计算，请核对去向', h(C.Acts, { acts: l.acts, sm: true }))),
          h(Ended, {
            rows: p.ended.filter((x) => x.kind === 'leave').map((x) => ({ ...x, name: x.why, text: say.range(x.from, x.to) })),
            line: Line
          })
        ),
        h(
          C.Panel,
          { title: '需求外工作', extra: runs() && h(C.Act, { type: 'other.add', payload: { personId: id }, sm: true }, '登记工作占用') },
          p.others.length
            ? p.others.map((x) => h(Line, { key: x.id, name: x.name, text: x.text, act: h(C.Acts, { acts: otherActs(x.id), sm: true }) }))
            : h('p', { class: 'team-none' }, '暂无需求外工作。'),
          h(Ended, { rows: p.ended.filter((x) => x.kind === 'other'), line: Line })
        )
      ),
    h(Logs, { id }),
  ];
}
U.page('team/person', {
  title: (p) => store.state.people[p.id ?? '']?.name || '团队',
  render: (p) => h(Person, { id: p.id!, key: p.id! })
});
