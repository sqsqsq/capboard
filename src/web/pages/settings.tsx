// 设置：准备清单、名单、组、部件、角色和申请、工作日历、接入平台。
import { act, pull, store } from '../ui/store.ts';
import { say, sp } from '../../plan/say.ts';
import { q as cbQ } from '../../plan/query.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Ability, Result } from '../../plan/pull.ts';
import type { Group, Id } from '../../plan/types.ts';
import type { Kids, Todo, Where } from '../ui/kit.tsx';
import type { Col } from '../ui/parts.tsx';
import { signIn, type FormDef } from '../ui/stack.ts';
import { ungrouped } from '../../plan/act-join.ts';
import { form, type OptsOf, type ValsOf } from './forms.ts';
import { actsOf, personNote } from './team-people.tsx';
import { Calendar } from './settings-calendar.tsx';
import { Files } from './settings-files.tsx';
import { helpers, Locked } from './locked.tsx';
import { Logs } from './settings-logs.tsx';
import { Roles } from './settings-roles.tsx';
import type { SettingsView } from './types.ts';

const C = U.C, { h, icon } = U;
interface Part { d: SettingsView }
type Person = SettingsView['people'][number];
const READY = '各项配置已就绪';
const need = (d: SettingsView) => d.checklist.filter((k) => !k.ok && k.key !== 'source'),
  waits = (d: SettingsView) => d.applies.filter((a) => a.status === '待批');

// ───── 准备清单 ─────
function Check({ d }: Part) {
  const todo = need(d), rest = d.checklist.filter((k) => !todo.includes(k)), later = d.later || [];
  // 名单还是空的：别的都做不了，和首页一样只说这一件
  if (!d.people.length)
    return h('section', { class: 'panel' },
      h(C.Empty, { title: '下载模板，填写后导入', action: h(C.Btn, { pri: true, href: '#/settings/files' }, '导入人员') },
        '导入人员不需要选择身份；组、火车和班次也可以一起填写。'
      )
    );
  // 还不知道是谁，就说不出哪些归谁办
  if (!store.me().id)
    return h('section', { class: 'panel' },
      h(C.Empty, { title: '选择身份后查看准备清单', action: h(C.Btn, { pri: true, onClick: () => signIn() }, '选择身份') },
        '清单按权限等级列出待处理的配置。'
      )
    );
  // 等级不够、一项都不归本人管的：说清找谁，不留一片空白
  if (!d.checklist.length && !later.length && !waits(d).length)
    return h('section', { class: 'panel' },
      h(C.Empty, { title: '暂无需要处理的配置' }, d.line === READY ? '看板已配置完成，可直接使用。' : sp(`其余配置由等级更高的人员处理。${helpers(4)}`))
    );
  return [
    todo.length + waits(d).length > 0 && h('section', { class: 'panel' },
      todo.map((k, i) => h(C.Todo, {
        key: k.key,
        first: i === 0,
        tone: 'warn',
        title: h(C.Terms, { text: k.text }),
        why: k.why || k.title,
        actions: [k.to && h(C.Go, { to: k.to }, k.toText || '查看详情'), k.act && h(C.Act, { act: k.act, pri: i === 0 && k.act.ok })]
      })),
      waits(d).map((a) => h(C.Todo, {
        key: a.id,
        tone: 'open',
        title: sp(`${a.name}申请加入`),
        why: a.text,
        actions: h(C.Btn, { href: '#/settings/roles' }, '处理申请')
      }))
    ),
    // 前面没办、眼下还谈不上的：不催，只说等什么
    later.length > 0 && h(C.Sec, { title: '后续步骤' },
      h('section', { class: 'panel' },
        later.map((k) => h('div', { class: 'team-ok', key: k.key },
          h(C.Mark, { t: 'open' }),
          h('b', null, k.title),
          h('span', { class: 'mut cut' }, k.text)
        ))
      )
    ),
    rest.length > 0 && h(C.Sec, { title: '已完成' },
      h('section', { class: 'panel' },
        rest.map((k) => h('div', { class: 'team-ok', key: k.key },
          h(C.Mark, { t: k.ok ? 'ok' : 'open' }),
          h('b', null, k.title),
          h('span', { class: 'mut cut' }, k.text),
          h(C.Go, { to: k.to }, '查看')
        ))
      )
    ),
  ];
}

// ───── 名单 ─────
function People({ d }: Part) {
  const [q, setQ] = U.useQuery('q', ''), [grp, setGrp] = U.useQuery('group', 'all'), [gone, setGone] = U.useQuery('gone', ''),
    favs = U.useFilters('set.people', ['q', 'group', 'gone'], { range: ['gone'], valid: { group: (i) => ['all', 'none', 'apart', 'solo', 'free'].includes(i) || !!store.state.groups[i] } });
  const admin = store.me().roles.includes('管理员'), on = d.people.filter((p) => p.active),
    raw = (p: Person) => store.state.people[p.id],
    // 批了申请、还没定进哪个组的：排最上面，在这一行定完
    fresh = new Map(ungrouped(store.state).map((x) => [x.person.id, x.apply])),
    word = q.trim().toLowerCase(),
    // 2.2.0 早先存的“不分组”含后两样
    grps = grp.split(',').flatMap((x) => (x === 'apart' ? ['solo', 'free'] : x && x !== 'all' ? [x] : [])),
    // 不在任何组里的分三种：该进组还没进的；明确不分组的；经理、管理员这类不需要分组的
    lone = (p: Person) => (p.groupIds.length ? '' : raw(p).apart ? 'solo' : p.level === 2 || fresh.has(p.id) ? 'none' : 'free'),
    LONE: Record<string, string> = { none: '未分组', solo: '不分组', free: '无需分组' },
    list = (gone ? d.people : on)
      .filter((p) => !grps.length || grps.some((g) => lone(p) === g || p.groupIds.includes(g)))
      .filter((p) => !word || `${p.name} ${p.rolesText} ${raw(p).empNo || ''}`.toLowerCase().includes(word))
      .sort((a, b) => +fresh.has(b.id) - +fresh.has(a.id)),
    groupOf = (p: Person) =>
      p.groupIds.length ? (p.joins ? sp(p.joins) : p.group)
        : lone(p) === 'none' ? h(C.Status, { text: LONE.none })
        : h('span', { class: 'mut' }, LONE[lone(p)]),
    wish = (p: Person) => fresh.has(p.id) && (store.state.groups[fresh.get(p.id)!.pool!] || {}).name;
  if (!d.people.length)
    return h('section', { class: 'panel' },
      h(C.Empty, { title: '先添加人员', action: h(C.Act, { type: 'person.add', payload: {}, pri: true, icon: 'plus' }, '添加人员') },
        '添加人员并指定角色后，即可选择身份开始使用。'
      )
    );
  const pool = gone ? d.people : on;
  return [
    favs.note,
    h('div', { class: 'bar' },
      h(U.GroupPick, {
        value: grps,
        onChange: (l) => setGrp(l.join(',') || 'all'),
        options: [
          ...d.groups.map((x) => ({ v: x.id, label: x.name, n: pool.filter((p) => p.groupIds.includes(x.id)).length })),
          ...Object.entries(LONE).map(([v, label]) => ({ v, label, n: pool.filter((p) => lone(p) === v).length }))
        ].filter((x) => x.n || grps.includes(x.v))
      }),
      d.people.length > on.length && h(C.Check, { label: '含已离开', checked: !!gone, onChange: (v) => setGone(v ? '1' : '') }),
      h('span', { class: 'sp' }),
      h(C.Search, { value: q, onChange: setQ, placeholder: '搜索姓名、工号、角色' })
    ),
    h('section', { class: 'panel set-people' },
      h(U.List<Person>, {
        view: 'set.people',
        unit: '人',
        file: '人员',
        label: '人员',
        rows: list,
        filter: favs,
        total: pool.length,
        empty: h(C.Empty, { title: '未找到符合条件的人员' }, gone ? '' : '查找范围为在职人员。已离开的人员，请勾选“含已离开”'),
        cols: [
          {
            key: 'n',
            label: '姓名',
            width: '140px',
            must: true,
            by: (p) => p.name,
            render: (p) => [
              h(C.Name, { to: ['person', p.id] }, p.name),
              h('div', { class: 'cap' }, [!p.active && '已离开', raw(p).empNo, personNote(raw(p))].filter(Boolean).join(' · '))
            ]
          },
          { key: 'e', label: '工号', width: '110px', off: true, by: (p) => raw(p).empNo, render: (p) => raw(p).empNo || '' },
          { key: 'r', label: '角色', by: (p) => p.rolesText, render: (p) => [h('span', { class: 'whole' }, p.rolesText), h('span', { class: 'cap' }, ` ${p.level} 级`), p.scope && h('div', { class: 'cap' }, sp(`管理的组：${p.scope}`))] },
          {
            key: 'g',
            label: '组',
            width: '168px',
            by: (p) => (p.groupIds.length ? p.joins || p.group : ''),
            text: (p) => (p.groupIds.length ? p.joins || p.group : LONE[lone(p)]),
            render: (p) => [groupOf(p), wish(p) && h('div', { class: 'cap' }, sp(`希望加入${wish(p)}`))]
          },
          {
            key: 'm',
            label: '每天最多投入',
            width: '128px',
            num: true,
            by: (p) => p.max,
            render: (p) => (p.max ? p.max + '%' : h('span', { class: 'mut' }, '不参与排期'))
          },
          { key: 'd', label: '组内职责', width: '148px', off: !admin, by: (p) => p.duty, render: (p) => p.duty },
          { key: 'x', label: '下次变动', width: '168px', off: !admin, by: (p) => p.next?.on, text: (p) => p.next?.text, render: (p) => p.next?.text ?? '' },
          { key: 'o', label: '等待接手', width: '96px', num: true, off: !admin, by: (p) => p.orphan, render: (p) => (p.orphan ? h(C.Go, { to: ['person', p.id] }, `${p.orphan} 项`) : '') },
          { key: 'l', label: '请假', width: '160px', text: (p) => p.leaves.map((l) => l.text).join('，'), render: (p) => h('span', { class: 'mut num' }, p.leaves.map((l) => l.text).join('，')) },
          act.can('person.add', {}).code !== 'level' && {
            key: 'a',
            label: '修改',
            act: true,
            width: '128px',
            align: 'right',
            // 一屏几十个“编辑”，读屏要听得出是谁的
            render: (p) => {
              const [first, ...rest] = [
                ...p.acts,
                ...(fresh.has(p.id) ? actsOf([['apply.keep', { applyId: fresh.get(p.id)!.id }, '不分组']]) : [])
              ];
              return h('span', { class: 'acts' },
                first && h(C.Act, { act: first, sm: true, label: sp(`${first.label}：${p.name}`) }),
                rest.length > 0 && h(C.More, { acts: rest, sm: true, label: sp(`更多操作：${p.name}`) })
              );
            }
          },
        ],
      })
    ),
    h(Locked, { type: 'person.add', what: '添加、编辑人员' }),
  ];
}

// ───── 组 ─────
// 没指定，或者指定的那位已经不在组里、不在职
const leaderless = (x: { lead: string }) => !x.lead;
const Groups = ({ d }: Part) => [
  h('section', { class: 'panel' },
    h(U.List<SettingsView['groups'][number]>, {
      view: 'set.groups',
      unit: '个组',
      file: '组',
      label: '组',
      rows: d.groups,
      empty: h(C.Empty, { title: '先建组，再分配成员', action: h(C.Act, { type: 'group.edit', payload: {}, pri: true, icon: 'plus' }, '新建组') },
        '开发、SE、测试分别建组，每组指定一位正组长，可以再指定几位副组长。建组后才能接单、分配人员和统计产能。'
      ),
      cols: [
        { key: 'n', label: '组', must: true, by: (x) => x.name, render: (x) => h(C.Name, { to: ['group', x.id] }, x.name) },
        { key: 'k', label: '类型', width: '120px', by: (x) => x.kind, render: (x) => x.kind },
        { key: 'l', label: '组长', width: '220px', by: (x) => x.lead, text: (x) => [x.lead && `正：${x.lead}`, x.deputies.length && `副：${x.deputies.join('、')}`].filter(Boolean).join('；'), render: (x) => [leaderless(x) ? h(C.Status, { text: '未设置正组长' }) : x.lead, x.deputies.length > 0 && h('div', { class: 'cap' }, sp(`副组长：${x.deputies.join('、')}`))] },
        { key: 'm', label: '人数统计方式', width: '220px', by: (x) => x.text, render: (x) => x.text },
        d.groups.some((x) => x.acts.some((a) => a.ok)) && {
          key: 'a',
          label: '修改',
          act: true,
          width: '140px',
          align: 'right',
          render: (x) => h('span', { class: 'acts' },
            h(C.Act, { act: x.acts[0], sm: true, label: sp(`编辑${x.name}`) }, '编辑组'),
            h(C.More, { acts: x.acts.slice(1), sm: true, label: sp(`更多操作：${x.name}`) })
          )
        },
      ]
    })
  ),
  h(Locked, { type: 'group.edit', what: '新建、编辑组' })
];

// ───── 部件：默认归哪个组开发、测试，哪几列在用 ─────
const gname = (l: { name: string }[]) => l.map((g) => g.name).join('、');
const compRows = (d: SettingsView) => d.comps.map((k) => ({ ...k, dev: gname(k.devGroups), test: gname(k.testGroups) }));
// 到 DevOps 查这几个部件有哪些版本能选。列不出来的时候锁住，说清楚照什么办
const Vers = ({ ids, sm, quiet, label = '更新可选版本' }: { ids: Id[]; sm?: boolean; quiet?: boolean; label?: string }) => {
  const c = act.can('dir.refresh', {});
  return h(
    C.Btn,
    {
      sm, quiet,
      icon: 'refresh',
      why: c.ok ? null : c.reason,
      onClick: () => U.open('dir.refresh', { compIds: ids })
    },
    label
  );
};
type Comp = ReturnType<typeof compRows>[number];
function Comps({ d }: Part) {
  const [q, setQ] = U.useQuery('q', ''), [tr, setTr] = U.useQuery('train', ''), all = compRows(d), low = q.trim().toLowerCase(),
    favs = U.useFilters('set.comps', ['q', 'train'], { valid: { train: (i) => !!store.state.trains[i] } });
  if (!all.length)
    return h('section', { class: 'panel' },
      h(C.Empty, { title: '添加第一个部件', action: h(C.Act, { type: 'comp.add', payload: {}, pri: true, icon: 'plus' }, '添加部件') },
        '部件是分工和发布版本的最小单位。关联开发组、测试组后，分工时自动带出。'
      )
    );
  const on = (k: Comp, id: Id) => k.trains.some((t) => t.id === id),
    T = store.state.trains,
    trains = Object.values(T).filter((t) => all.some((k) => on(k, t.id))).map(
      (t) => ({ id: t.id, name: t.short || t.name, color: t.color, n: all.filter((k) => on(k, t.id)).length })
    );
  const list = all.filter(
    (k) => (!tr || on(k, tr)) && (!low || `${k.name} ${k.project} ${k.dev} ${k.test}`.toLowerCase().includes(low))
  ).sort((a, b) => (a.project || '').localeCompare(b.project || '', 'zh') || a.name.localeCompare(b.name, 'zh'));
  return [
    favs.note,
    h('div', { class: 'bar' },
      h(C.TrainTags, { trains, value: tr, onChange: setTr }),
      h('span', { class: 'sp' }),
      h(C.Search, { value: q, onChange: setQ, placeholder: '搜索部件、项目、组' })
    ),
    h('section', { class: 'panel' },
      h(U.List<Comp>, {
        view: 'set.comps',
        unit: '个部件',
        file: '部件',
        rows: list,
        label: '部件',
        filter: favs,
        total: all.length,
        tools: list.length > 0 && h(Vers, { ids: list.map((k) => k.id), sm: true, quiet: true, label: list.length < all.length ? sp(`更新这 ${list.length} 个部件的可选版本`) : '更新全部部件的可选版本' }),
        empty: h(C.Empty, { title: '未找到匹配的部件' }, '如清单中没有该部件，可点击右上角的“添加部件”。'),
        cols: [
          {
            key: 'n',
            label: '部件',
            must: true,
            by: (k) => k.name,
            render: (k) => [
              h('b', null, k.name),
              h('div', { class: 'cap' },
                [
                  k.project || '未填写项目',
                  k.by !== '平台' && '手动添加',
                  d.source.on && !k.srcId && '未关联 DevOps',
                  store.state.components[k.id]?.testToo && '测试也须在就绪日前完成'
                ]
                  .filter(Boolean)
                  .join('，')
              ),
              h('a', { class: 'lnk', href: U.href('version', { tab: 'parts', comp: k.id }) },
                sp(k.versions + k.off ? `${k.versions} 个可选版本${k.off ? `，${k.off} 个已移出` : ''}` : '尚未登记版本')
              )
            ]
          },
          { key: 'p', label: '项目', width: '150px', off: true, by: (k) => k.project, render: (k) => k.project || '' },
          { key: 'd', label: '开发组', width: '19%', by: (k) => k.dev, render: (k) => k.dev || h('span', { class: 'mut' }, '未设置，分工时选择') },
          { key: 't', label: '测试组', width: '19%', by: (k) => k.test, render: (k) => k.test || h('span', { class: 'mut' }, '未设置，分工时选择') },
          {
            key: 'u',
            label: '使用该部件的火车',
            width: '27%',
            text: (k) => k.trains.map((t) => t.name).join('、'),
            render: (k) => (
              k.trains.length
                ? h('div', { class: 'team-tr' },
                  k.trains.map((t) => h(C.Name, { key: t.id, to: ['train', t.id] }, h(C.Train, { color: t.color, name: t.name })))
                )
                : h('span', { class: 'mut' }, '暂无火车使用')
            )
          },
          {
            key: 'a',
            label: '修改',
            act: true,
            width: '176px',
            align: 'right',
            render: (k) => k.acts[0].ok && h('span', { class: 'r' },
              !k.srcId && k.acts[1].ok && h(C.Act, { act: k.acts[1], sm: true }, '关联 DevOps'),
              h(C.Act, { act: k.acts[0], sm: true }, '编辑')
            )
          },
        ],
      })
    ),
    h('p', { class: 'team-foot cap' }, '关联的组由各火车共用，SE 分工时从中选择。各列火车包含的部件，在“版本”页中设置。'),
  ];
}
// 添加和编辑用同一张表，编辑的多一个编号
type CompVals = ValsOf<'comp.add'> & { componentId?: Id | null };
const compForm: FormDef<CompVals, OptsOf<'comp.add'>> = {
  submit: (v) => (v.componentId ? '保存' : sp(`添加${(v.name || '').trim() || '部件'}`)),
  noImpact: true,
  body: (f, v, { opts, set }) => {
    const n = opts.groups.filter((x) => x.may).length, may = n && (n < opts.groups.length ? 'some' : 'all');
    const pick = (k: 'devGroups' | 'testGroups', kind: Group['kind']) => f(k, {
      label: `关联的${kind}组`,
      note: may ? '可关联多个组，也可暂不设置。各火车共用' : '由开发经理和各组组长维护',
      hint: may === 'some' ? `可调整：${opts.groups.filter((x) => x.may).map((x) => x.name).join('、')}` : '',
      render: (p) => (may
        ? h(C.TagPick, {
          id: p.id,
          bad: p.bad,
          value: v[k] || [],
          onChange: (l) => set({ [k]: l }),
          options: opts.groups.filter((x) => x.kind === kind),
          placeholder: `添加${kind}组`
        })
        : h('span', { class: 'r' },
          h('span', null, (v[k] || []).map((i) => opts.groups.find((x) => x.id === i)?.name).join('、') || h('span', { class: 'mut' }, '未设置')),
          v.componentId && h(C.Btn, { sm: true, quiet: true, onClick: () => U.open('comp.ask', { componentId: v.componentId }) }, `请求关联${kind}组`)
        ))
    });
    return [
      opts.whole && f('name', { label: '部件名称', note: '须与 DevOps 中的名称一致，否则无法按部件版本查询' }),
      opts.whole && f('project', { label: '所属项目', note: '选填' }),
      pick('devGroups', '开发'),
      pick('testGroups', '测试'),
      opts.whole && f('testToo', { kind: 'check', text: '测试也须在就绪日前完成', sub: '例如云侧先于客户端封版。不勾选时，测试在封版日前完成' })
    ];
  },
};
form('comp.add', compForm);
// 改了测试的截止日，正在做的测试跟着变，要先看到是哪几条
form('comp.edit', { ...compForm, noImpact: false, list: true });
form('comp.ask', {
  submit: '发送请求',
  noImpact: true,
  reasons: ['该组参与本次开发', '负责组有调整', '新增测试范围'],
  body: (f, v, { opts, set }) => f('groupId', {
    label: '需要关联的组',
    note: '由管理该部件所在火车的开发经理处理。关联后即可在分工时选择',
    render: (p) => h(C.Select, {
      id: p.id,
      value: v.groupId ?? undefined,
      hint: '选择组',
      onChange: (x) => set({ groupId: x }),
      options: opts.groups.map((g) => ({ v: g.id, label: sp(`${g.name}（${g.kind}）`) }))
    })
  })
});

// ───── 关联 DevOps 部件：按名称查，选是哪一个，只补标识和空着的项目 ─────
type LinkVals = ValsOf<'comp.link'> & { text?: string };
form('comp.link', {
  list: true,
  liveOpts: true,
  submit: '关联',
  wait: '查询并选择 DevOps 部件后，将在此显示补充的内容。',
  main: (v: LinkVals, { set, query, opts }) => (
    v.pullId && opts.rows.length
      ? null
      : {
        label: v.pullId ? '重新查询' : '查询 DevOps',
        off: (v.text ?? store.state.components[v.componentId!]?.name ?? '').trim() ? null : '请填写部件名称',
        onClick: async () => {
          const got = await query((stop) => pull.comps((v.text ?? store.state.components[v.componentId!].name).trim(), stop));
          if (got) set({ pullId: got.id, key: null });
        }
      }
  ),
  body: (f, v: LinkVals, { opts, set }) => [
    f('text', {
      label: '在 DevOps 中查询的名称',
      render: (p) => h(C.Text, {
        id: p.id,
        value: v.text ?? store.state.components[v.componentId!]?.name ?? '',
        onChange: (text: string) => set({ text, pullId: null, key: null })
      })
    }),
    v.pullId && f('key', {
      label: '对应的 DevOps 部件',
      render: () => h('div', null,
        opts.say && h('p', { class: 'cap' }, sp([opts.say.text, opts.say.next].filter(Boolean).join('。'))),
        opts.rows.map((r) => h('label', { key: r.key, class: 'opt team-same' },
          h('input', { type: 'radio', name: 'comp-link', checked: v.key === r.key, disabled: !!r.why, onChange: () => set({ key: r.key }) }),
          h('span', null, h('b', null, r.name), h('span', { class: 'cap' }, [r.project || '未提供所属项目', r.why, ...r.diff].filter(Boolean).join('；')))
        ))
      )
    })
  ]
});

// ───── 更新可选版本：选部件，从 DevOps 获取，勾要登记的；很像的由人说是不是同一个 ─────
type Ver = OptsOf<'dir.refresh'>['rows'][number];
const canAdd = (r: Ver) => ['新的', '像', '补标识'].includes(r.state);
const STATE: Record<string, string> = { 新的: '新增', 补标识: '看板已手动填写，勾选后与 DevOps 对应', 已有: '已登记', 解除过: '已人工解除关联。如需重新关联，请在部件版本中核实后确认' };
// 选了哪几个部件、搜什么只有页面自己用，核心的字段表里没有
type VerVals = ValsOf<'dir.refresh'> & { compIds?: Id[]; q?: string; n?: number };
const ROWS = 100;
/** 从哪里点开就带着哪几个部件；改过的照改的。核心的字段里没有这一样，表单的初值带不过来 */
const partsOf = (v: VerVals, payload: { compIds?: Id[] }): Id[] => v.compIds ?? payload.compIds ?? [];
form('dir.refresh', {
  list: true,
  liveOpts: true,
  wide: true,
  wait: '勾选要登记的版本后，将在此显示变化。',
  main: (v: VerVals, { set, query, payload }) => (
    v.pullId
      ? null
      : {
        label: '从 DevOps 获取',
        off: partsOf(v, payload).length ? null : '请先选择部件',
        onClick: async () => {
          const q = await query((stop) => pull.vers(partsOf(v, payload), stop));
          if (q) set({ pullId: q.id, picks: [], same: {} });
        }
      }
  ),
  submit: (v) => (v.picks.length ? `登记所选 ${v.picks.length} 个版本` : '登记所选版本'),
  body: (f, v: VerVals, { opts, set, query, payload }) => {
    const q = v.pullId ? pull.get(v.pullId) : undefined, rows = opts.rows, key = (v.q ?? '').trim().toLowerCase(),
      on = new Set(v.picks), hit = rows.filter((r) => !key || `${r.component} ${r.no}`.toLowerCase().includes(key)),
      free = hit.filter(canAdd), full = free.length > 0 && free.every((r) => on.has(r.key)), shown = hit.slice(0, v.n ?? ROWS);
    const flip = (keys: string[], yes: boolean) => {
      for (const k of keys) if (yes) on.add(k); else on.delete(k);
      set({ picks: [...on] });
    };
    return [
      f('compIds', {
        label: '部件',
        note: partsOf(v, payload).length > 1 ? sp(`将查询以下 ${partsOf(v, payload).length} 个部件，可移除不需要的`) : '',
        render: (p) => h(C.TagPick, {
          id: p.id,
          value: partsOf(v, payload),
          onChange: (l) => set({ compIds: l, pullId: null, picks: [], same: {} }),
          options: cbQ.settings().comps.map((k) => ({ id: k.id, name: k.name, note: k.project })),
          placeholder: '添加部件'
        })
      }),
      q && f('pullId', {
        label: 'DevOps 查询结果',
        render: () => h('div', null,
          h('p', { class: 'cap' }, sp(
            `${say.person(q.by)}于 ${say.date(q.on)}查询。${opts.sure ? '查到' : '从需求单据发现'} ${rows.length} 个版本，其中 ${[
              [rows.filter((r) => !['新的', '像'].includes(r.state)).length, '已登记'], [rows.filter((r) => r.state === '新的').length, '可新增'], [rows.filter((r) => r.state === '像').length, '相近待确认'],
            ].filter(([n]) => n).map(([n, word]) => `${n} 个${word}`).join('，')}${opts.sure ? '' : '。登记后即可使用，平台版本仍需核实'}`
          )),
          opts.comps.map((k) => [
            k.say && (k.say.t === 'warn' || opts.comps.length > 1) && h(C.Note, { key: k.name, tone: k.say.t === 'warn' ? 'warn' : undefined },
              sp(`${k.name}：${[k.say.text, k.say.next].filter(Boolean).join('。')}`)),
            k.unseen.length > 0 && h('p', { class: 'cap', key: `${k.name}-` },
              sp(`${k.name}：看板已登记的 ${say.join(k.unseen, 3)} 本次未查到，不代表已下线，看板中保留`))
          ]),
          opts.more && h(C.Btn, {
            sm: true,
            onClick: async () => {
              const next = await query((stop) => pull.more(q.id, stop));
              if (next) set({ pullId: next.id });
            }
          }, '继续获取')
        )
      }),
      q && rows.length > 0 && f('picks', {
        label: '要登记的版本',
        note: '默认不勾选。未勾选的不登记，以后可再次获取',
        render: () => h('div', null,
          h('div', { class: 'bar' },
            h(C.Search, { value: v.q ?? '', onChange: (text: string) => set({ q: text, n: ROWS }), placeholder: '搜索部件、版本号' }),
            free.length > 0 && h(C.Btn, { sm: true, onClick: () => flip(free.map((r) => r.key), !full) },
              full ? '取消全选' : sp(`${key ? '全选匹配的' : '全选可新增的'} ${free.length} 个`)),
            h('span', { class: 'cap' }, sp(`已选 ${v.picks.length} 个${((n) => (n ? `，其中 ${n} 个不在当前搜索结果中，将一并登记` : ''))(v.picks.filter((k) => !hit.some((r) => r.key === k)).length)}`))
          ),
          h('div', { class: 'team-ver' },
            shown.map((r) => h('div', { key: r.key },
              h('label', { class: 'team-same' },
                h('input', {
                  type: 'checkbox',
                  class: 'ck',
                  'aria-label': `登记 ${r.component} ${r.no}`,
                  checked: on.has(r.key),
                  disabled: !canAdd(r),
                  onChange: () => flip([r.key], !on.has(r.key))
                }),
                h('span', null, h('b', { class: 'code' }, r.no), h('span', { class: 'cap' }, r.component))
              ),
              r.state === '像'
                ? h('label', { class: 'team-same' },
                  h('input', {
                    type: 'checkbox',
                    class: 'ck',
                    checked: !!v.same[r.key],
                    onChange: () => set({ same: { ...v.same, [r.key]: !v.same[r.key] }, ...(on.has(r.key) ? {} : { picks: [...on, r.key] }) })
                  }),
                  h('span', null, sp(`与看板中的 ${r.like!.no} 为同一版本`))
                )
                : h('span', { class: 'mut' }, r.state === '改名' ? sp(`看板中登记为 ${r.like!.no}，不自动改名`) : `${STATE[r.state]}${r.off ? '，已移出备选' : ''}`)
            ))
          ),
          hit.length > shown.length && h(C.Btn, { sm: true, onClick: () => set({ n: (v.n ?? ROWS) + ROWS }) }, sp(`再显示 ${Math.min(ROWS, hit.length - shown.length)} 个，共 ${hit.length} 个`)),
          !hit.length && h('p', { class: 'cap' }, '没有匹配的版本')
        )
      }),
    ];
  },
});

// ───── DevOps 接入 ─────
// 每样能力：名称、用途；不提供的时候用什么替代
const CAPS: [k: Ability, name: string, use: string, no: string][] = [
  ['搜部件', '搜索部件', '为火车选择部件时搜索', '从看板的部件清单中选择，或手动添加部件'],
  ['列版本', '部件的版本列表', '为班次选择部件版本', '手动填写版本号，仍可按该版本查询'],
  ['看RR', 'RR 名称', '按 RR 引入需求', '仅登记 RR 号，手动填写需求名称'],
  ['列SR', 'RR 的下级 SR', '按 RR 引入时一并查询', '先按 RR 规划；已知部件版本时，可按部件版本查询'],
  ['列AR', 'SR 的下级 AR', '引入后生成对应部件的任务', '先引入 SR，任务在看板中添加'],
  ['按编号看', '按编号查询 SR、AR', '刷新已引入的单据，查询所属需求', '用文件核对，工作量和人员由组长填写'],
  ['按版本查', '按部件版本查询 SR、AR', '封版前核对遗漏项', '按 RR 引入，或从文件引入'],
];
// 上次取的是哪个范围
const where = (k: string): { name: string; sub?: string; to?: Where; rank: number } => {
  const [kind, id] = k.split(':'), t = store.state;
  if (kind === 'shift') return { name: t.shifts[id] ? say.shift(id) : '班次已删除', to: t.shifts[id] && ['shift', id], rank: 1 };
  if (kind !== 'rr') return { name: '全部', rank: 0 };
  const x = Object.values(t.demands).find((y) => y.rr === id);
  return { name: id, sub: x && x.name, to: x && ['demand', x.id], rank: 2 };
};
function Source({ d }: Part) {
  const s = d.source,
    bad = s.fail || s.gaps.length,
    caps = s.caps || {},
    lack = CAPS.filter(([k]) => !caps[k]),
    [all, setAll] = U.hooks.useState(false);
  // 跟着“全部”一起取的不再单列，只列后来单独取过的
  const whole = (s.at || {}).all,
    seen = Object.entries(s.at || {})
      .filter(([k, r]) => k === 'all' || !whole || r.on !== whole.on || r.by !== whole.by || r.text !== whole.text)
      .map(([k, r]) => ({ k, r, ...where(k) }))
      .sort((a, b) => +(b.k === 'all') - +(a.k === 'all') || (b.r.on || '').localeCompare(a.r.on || '') || a.rank - b.rank),
    show = all ? seen : seen.slice(0, 6);
  return [
    h('section', { class: 'panel pad' },
      h('div', { class: 'r gap4' },
        h('div', { class: 'sp' },
          h(C.Status, { t: s.on ? (bad ? 'warn' : seen.length ? 'ok' : 'open') : s.lost ? 'warn' : 'open', text: s.line, wrap: true }),
          s.on && s.fail && h('p', { class: 'mut' }, sp(`${say.date(s.fail.on)}无法连接 DevOps，看板内容未变更`)),
          !s.on && h('p', { class: 'mut' },
            s.lost ? '看板可正常使用。来源恢复以前，可从文件引入或核对。'
              : s.ready ? '接入前，可在看板中添加需求和任务，或从文件引入。'
              : '服务端没有配置 DevOps 来源。如需接入，请先在配置文件的 plugin 中填写来源插件，重启服务并用 selfcheck 确认，再回到此处接入。'
          )
        ),
        h(C.Btn, { href: '#/import' }, '引入与刷新'),
        // 没有加载好的来源时不出“接入”，点了也接不上；开着的随时可以断开
        (s.on || s.lost || s.ready) && h(C.Act, { act: d.acts.source, quiet: s.on || s.lost })
      )
    ),
    s.gaps.length > 0 && h(C.Sec, { title: '未取得的数据' },
      h('section', { class: 'panel' }, s.gaps.map((x, i) => h('div', { class: 'team-l', key: i }, h('div', null, x.text))))
    ),
    s.on && h(
      C.Sec,
      {
        title: 'DevOps 接入能力',
        note: lack.length ? `${CAPS.length - lack.length} 项可用，${lack.length} 项不提供，可使用所列替代方式` : s.fail ? '恢复连接后，全部能力可用' : '全部能力可用'
      },
      h('section', { class: 'panel' },
        CAPS.slice().sort((a, b) => +!!caps[a[0]] - +!!caps[b[0]]).map(([k, name, use, no]) => h('div', { class: 'team-cap', key: k },
          h(C.Mark, { t: caps[k] ? 'ok' : 'warn' }),
          h('b', null, name),
          h('span', { class: caps[k] ? 'mut' : '' }, caps[k] ? use : ['当前接入方式不提供。替代方式：', no]),
          k === '列版本' && caps[k] && h(Vers, { ids: d.comps.map((x) => x.id), sm: true })
        ))
      )
    ),
    seen.length > 0 && h(C.Sec, { title: '最近刷新记录', note: seen.length > 1 ? '各账号的查看权限不同，刷新结果以刷新人的权限为准' : '单独刷新的需求和班次将另行列出' },
      h('section', { class: 'panel' },
        show.map((x) => h('div', { class: 'team-at', key: x.k },
          h('div', { class: 'cut' },
            x.to ? h(C.Name, { to: x.to }, x.name) : h('b', null, x.name),
            x.sub && h('span', { class: 'cap' }, '　' + x.sub)
          ),
          h('div', null, sp(`${say.date(x.r.on)}，${x.r.by ? say.person(x.r.by) : '系统'}`)),
          h('div', { class: 'mut' }, x.r.text)
        )),
        seen.length > 6 && h('button', { type: 'button', class: 'team-more', 'aria-expanded': all, onClick: () => setAll(!all) },
          all ? '收起' : `查看其余 ${seen.length - 6} 个范围`,
          icon('down', 12)
        )
      )
    ),
    h(C.Sec, { title: '数据读取范围' },
      h('section', { class: 'panel' },
        ([
          ['ok', '读取', ['单据的编号、名称、上下级、', h(C.Term, { k: '部件版本' }), '、人员和工作量']],
          ['out', '不读取', '日期、状态和评审信息，以看板为准'],
          ['out', '不写回', '看板中的修改不会同步到 DevOps']
        ] satisfies [t: string, a: string, b: Kids][]).map(
          ([t, a, b]) => (h('div', { class: 'team-ok', key: a }, h(C.Mark, { t }), h('b', null, a), h('span', { class: 'mut' }, b)))
        )
      )
    ),
  ];
}

const SECS: [id: string, label: string, body: (p: Part) => Kids][] = [
  ['', '准备清单', Check],
  ['people', '名单', People],
  ['groups', '组', Groups],
  ['comps', '部件', Comps],
  ['roles', '角色与申请', Roles],
  ['calendar', '工作日历', Calendar],
  ['source', 'DevOps 接入', Source],
  ['files', '导入导出', Files],
  ['logs', '改动记录', Logs],
];
const compLine = (d: SettingsView) => {
  const l = compRows(d);
  if (!l.length) return '部件清单为空';
  const no = l.filter((k) => !k.dev || !k.test).length;
  return `共 ${l.length} 个部件，${no ? `${no} 个未关联开发组或测试组` : '均已关联开发组和测试组'}`;
};
// 每一节的结论
const line = (k: string, d: SettingsView) => {
  const on = d.people.filter((p) => p.active), n = need(d).length, w = waits(d),
    // 和名单里写“未分组”的是同一批人
    fresh = new Set(ungrouped(store.state).map((x) => x.person.id)),
    loose = on.filter((p) => !p.groupIds.length && !store.state.people[p.id].apart && (p.level === 2 || fresh.has(p.id))),
    bare = d.groups.filter(leaderless).length;
  const next = d.calendar.holidays.find((x) => x.to >= store.today());
  return ({
    '': !d.people.length ? '开始使用：先导入人员' : store.me().id ? d.line : '看板配置',
    people: !on.length ? '人员名单为空' : loose.length ? `共 ${on.length} 人，${loose.length} 人未分组` : `共 ${on.length} 人，需分组的均已分组`,
    groups: !d.groups.length ? '尚未建组' : `共 ${d.groups.length} 个组，${bare ? `${bare} 个组未设置组长` : '均已设置组长'}`,
    comps: compLine(d),
    roles: w.length ? `${w.length} 个加入申请待审批` : '暂无待审批的申请',
    calendar: next ? `下一个假期：${next.name}，${next.text}` : '本年度暂无后续假期',
    files: '用 Excel 批量填写和修改，或导出当前数据',
    logs: '全站改动记录，最近的在前',
    source: d.source.lost ? d.source.line
      : !d.source.on ? '未接入 DevOps，看板功能不受影响'
      : d.source.fail ? sp(`已接入，${say.date(d.source.fail.on)}无法连接`)
      : '已接入，仅读取数据',
  } as Record<string, string>)[k];
};
function Settings({ sec }: { sec: string }) {
  const d = cbQ.settings(), cur = SECS.find((x) => x[0] === sec) || SECS[0], [k, name, Body] = cur;
  const acts = ({
    people: d.acts.person,
    groups: d.acts.group,
    calendar: d.calendar.act,
    comps: { ...act.can('comp.add', {}), type: 'comp.add', payload: {}, label: '添加部件' }
  } as Record<string, Todo | undefined>)[k];
  // 一条都没有时，添加按钮在正中间那一块里，页头不重复放
  const none = ({ people: d.people, groups: d.groups, comps: d.comps } as Record<string, unknown[] | undefined>)[k]?.length === 0;
  return [
    h(C.Head, {
      crumb: k ? `设置 · ${name}` : '设置',
      say: line(k, d),
      // 没进来的人也摆着，点了先选身份
      actions: acts && !none && U.can(acts.type, acts.payload).ok && h(C.Act, { act: acts, pri: true })
    }),
    h(C.Tabs, {
      cur: k,
      items: SECS.map(([id, label]) => ({
        id, label,
        href: U.href('settings', { tab: id }),
        n: id === '' ? need(d).length || null : id === 'roles' ? waits(d).length || null : null
      }))
    }),
    h(Body, { key: k, d }),
  ];
}
U.page('settings', { title: '设置', render: (p) => h(Settings, { sec: p.id || '' }) });
