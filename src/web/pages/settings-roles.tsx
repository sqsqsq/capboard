// 设置 · 角色与申请：审批加入和角色申请，看、改每个角色的等级。
import type { ComponentChildren } from 'preact';
import type { Apply, Id, Level, Role, RoleLevels } from '../../plan/types.ts';
import { q } from '../../plan/query.ts';
import { sp } from '../../plan/say.ts';
import { act, store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import type { Todo } from '../ui/kit.tsx';
import { form, type ValsOf } from './forms.ts';
import { listFirst } from './team-forms.tsx';

const { C } = U;
const { useEffect, useRef } = U.hooks as typeof import('preact/hooks');

/** q.settings() 里这一页用到的 */
interface Data {
  /** who：现在这一级是谁，没有人的写“暂无人员” */
  levels: { level: number; roles: Role[]; can: string; who?: string }[];
  applies: { id: Id; name: string; text: string; reason: string; status: Apply['status']; acts: Todo[] }[];
}

const applyOf = (id: Id): Apply => store.state.applies[id];
/** 审批前要看的：已经给了哪几个、有没有重名、想进哪个组、附言 */
function about(id: Id, text: string): string {
  const a = applyOf(id), group = a.pool && store.state.groups[a.pool];
  return [
    a.pending.length ? text.replace(a.roles.join('、'), a.pending.join('、')) : text,
    a.granted.length > 0 && `已生效：${a.granted.join('、')}`,
    group && `希望加入${group.name}`,
    a.note && `附言：${a.note}`,
  ].filter(Boolean).join('。');
}

export function Roles({ d }: { d: Data }) {
  // 从锁住的按钮、“权限等级说明”跳过来的，直接滚到那张表
  const [see] = U.useQuery('see', '');
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (see === 'levels') box.current?.scrollIntoView({ block: 'center' });
  }, [see]);
  const wait = d.applies.filter((a) => a.status === '待批');
  const past = d.applies.filter((a) => a.status !== '待批').reverse();
  const mine = store.me().level as Level;
  // 调到 0 级的角色也要列出来，不然像是没了
  const idle = Object.entries(store.state.roleLevels as RoleLevels).filter(([, level]) => level === 0).map(([role]) => role as Role);
  const levels: Data['levels'] = [...d.levels].reverse().filter((l) => l.roles.length > 0 || l.level === mine);
  if (idle.length) levels.push({ level: 0, roles: idle, can: '查看各页，不能修改' });
  return (
    <>
      {wait.length > 0 && (
        <section class="panel">
          {wait.map((a, i) => (
            <C.Todo
              key={a.id}
              first={i === 0}
              title={sp(`${a.name}${applyOf(a.id).listed ? '申请角色' : '申请加入'}`)}
              why={(
                <>
                  {about(a.id, a.text)}
                  {applyOf(a.id).nameTyped && <div class="t-warn">姓名是本人填写的，批准前请核实</div>}
                  {applyOf(a.id).sameName && <div class="t-warn">名单中已有同名人员，批准时请核对是否为同一个人</div>}
                </>
              )}
              actions={[...a.acts].reverse().map((x) => {
                const yes = x.type === 'apply.approve';
                return <C.Act key={x.type} act={x} quiet={!yes && x.ok} pri={yes && i === 0 && x.ok}>{yes ? '批准' : '驳回'}</C.Act>;
              })}
            />
          ))}
        </section>
      )}
      <C.Sec
        title="权限等级说明"
        note="高等级包含低等级的全部权限；兼任多个角色时，按最高等级计算"
        extra={act.can('level.set', {}).ok && <C.Act type="level.set" payload={{}} sm>调整角色等级</C.Act>}
      >
        <section class={U.cx('panel team-lv', see === 'levels' && 'see')} ref={box}>
          {levels.map((l) => (
            <div key={l.level} class={l.level === mine ? 'is-me' : ''}>
              <b class="num">{l.level} 级</b>
              <div>
                {l.roles.join('、') || '暂无角色'}
                {l.level === mine && <C.Tag tone="navy">当前身份</C.Tag>}
                {l.who && <div class="cap">{l.who}</div>}
              </div>
              <div class="mut"><C.Terms text={l.can} /></div>
            </div>
          ))}
        </section>
      </C.Sec>
      {past.length > 0 && (
        <C.Sec title="已处理的申请">
          <section class="panel">
            {past.map((a) => {
              const { decidedByName, decidedAt } = applyOf(a.id);
              const by = decidedByName ? `${decidedByName}${decidedAt ? `于 ${U.cn(decidedAt)}` : ''}处理` : '';
              return (
                <div class="team-l" key={a.id}>
                  <div><b>{a.name}</b></div>
                  <div class="mut">{[a.text, by, a.reason && `原因：${a.reason}`].filter(Boolean).join('。')}</div>
                  <C.Status text={a.status === '已批' ? '已批准' : a.status} t={a.status === '已批' ? 'ok' : 'out'} />
                </div>
              );
            })}
          </section>
        </C.Sec>
      )}
    </>
  );
}

/* ───── 批准 ───── */

/** another：和名单里同名的不是同一个人。只有页面自己用，核心的字段表里没有 */
type Approve = ValsOf<'apply.approve'> & { another?: boolean };

const LATER = 'later';
form('apply.approve', {
  submit: (v, { opts }) => (
    v.roles.length < opts.roles.length && v.roles.length > 0 ? sp(`批准 ${v.roles.length} 个角色`) : opts.listed ? '批准角色' : '批准加入'
  ),
  impact: listFirst,
  reasons: ['先从普通角色开始', '该角色已有人担任'],
  body: (f, v: Approve, { opts, set }) => {
    const a = applyOf(v.applyId), table: RoleLevels = store.state.roleLevels;
    const level = Math.max(0, ...[...a.granted, ...v.roles].map((role) => table[role]));
    const can: string = q.settings().levels.find((l) => l.level === level)?.can ?? '';
    const another = !!opts.same && (!!opts.same.empNo || !!v.another);
    return [
      a.nameTyped && <C.Note key="typed" tone="warn">{sp(`“${a.name}”是本人填写的姓名，请先按工号 ${a.empNo} 核实`)}</C.Note>,
      opts.roles.length > 1 && f('roles', {
        label: '批准的角色',
        note: '取消勾选的角色不批准',
        render: () => (
          <div class="team-roles">
            {opts.roles.map((role) => (
              <C.Check
                key={role}
                label={role}
                sub={`${table[role]} 级`}
                checked={v.roles.includes(role)}
                onChange={(on: boolean) => set({ roles: opts.roles.filter((x) => (x === role ? on : v.roles.includes(x))) })}
              />
            ))}
          </div>
        ),
      }),
      <p class="team-lvl" key="lv"><b>{sp(`批准后权限等级为 ${level} 级`)}</b>{can && <>：<C.Terms text={can} /></>}</p>,
      opts.same && f('personId', {
        label: sp(`名单中已有${opts.same.name}`),
        note: opts.same.empNo ? sp(`工号 ${opts.same.empNo}，与申请人的 ${a.empNo} 不同，不是同一个人`) : null,
        hint: another ? null : sp(`工号 ${a.empNo} 将记到名单中的${opts.same.name}，原有任务和记录都保留`),
        render: () => !opts.same!.empNo && (
          <C.Seg
            label="是否为同一个人"
            value={another}
            options={[{ v: false, label: '是同一个人' }, { v: true, label: '不是，另外添加' }]}
            onChange={(x: boolean) => set({ another: x, personId: x ? null : opts.same!.id, name: '' })}
          />
        ),
      }),
      another && f('name', { label: '显示名称', note: '与名单中的同名人员区分', placeholder: sp(`例如：${a.name}（云服务组）`) }),
      !opts.listed && f('groupId', {
        kind: 'select',
        label: '所属组',
        value: v.groupId ?? LATER,
        options: [{ v: LATER, label: '暂不分组，由组长确定' }, ...opts.groups.map((x) => ({ v: x.id, label: x.name }))],
        onChange: (x: string) => set({ groupId: x === LATER ? null : x }),
      }),
    ] satisfies ComponentChildren[];
  },
});
form('apply.reject', { submit: '驳回申请', reasons: ['请先申请普通角色', '不属于本部门'], body: () => null });
form('apply.keep', { submit: '确定不分组', body: () => null });

/* ───── 调整角色等级 ───── */

form('level.set', {
  submit: '保存角色等级',
  reasons: ['职责调整', '试行后调整'],
  // 哪个角色改到几级上面看得到，这里列谁跟着变
  impact: (pv) => [{ title: '等级会变的人员', rows: (pv.moved ?? []).map((p) => ({ name: p.name, from: `${p.from} 级`, to: `${p.to} 级` })) }],
  body: (f, v, { opts, set }) => {
    const was: RoleLevels = store.state.roleLevels;
    const cans: Data['levels'] = q.settings().levels;
    return [
      f('levels', {
        label: '各角色的等级',
        render: () => (
          <div class="set-lv">
            {opts.roles.map(({ role, fixed, max }) => (
              <div key={role} class={v.levels[role] === was[role] ? '' : 'chg'}>
                <b>{role}</b>
                {fixed
                  ? <span class="mut">固定为 5 级</span>
                  : (
                    <C.Seg
                      label={`${role}的等级`}
                      value={v.levels[role]}
                      options={Array.from({ length: max + 1 }, (_, level) => ({ v: level as Level, label: String(level) }))}
                      onChange={(level: Level) => set({ levels: { ...v.levels, [role]: level } })}
                    />
                  )}
                <span class="cap num">{v.levels[role] === was[role] ? '' : `原为 ${was[role]} 级`}</span>
              </div>
            ))}
          </div>
        ),
      }),
      <details class="set-can" key="can">
        <summary>各等级能做什么</summary>
        <dl>
          <dt class="num">0 级</dt>
          <dd>查看各页，不能修改</dd>
          {cans.map((l) => <><dt class="num">{l.level} 级</dt><dd>{l.can}</dd></>)}
        </dl>
      </details>,
    ];
  },
});
