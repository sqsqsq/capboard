// 首页 1.1.0 的几块（5.24、5.25、5.30 节）：准备清单、交给你维护的、新人那一块、没有池时的当前班次卡。句子都在 home-view.ts。

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { emptyCard, maintainRows, newcomerBlock, readinessView, ReadyAction, ReadyItem } from './home-view.ts';

type Ready = NonNullable<ReturnType<typeof readinessView>>;

function Action({ action, item, onAction }: { action: ReadyAction; item: ReadyItem; onAction: (action: ReadyAction, item: ReadyItem) => void }) {
  if (action.link) return <a class="link" href={action.href}>{action.label}</a>;
  const cls = `sm${action.primary ? ' primary' : ''}`;
  return action.href ? <a class={`button ${cls}`} href={action.href}>{action.label}</a>
    : <button type="button" class={cls} onClick={() => onAction(action, item)}>{action.label}</button>;
}

function Item({ item, onAction }: { item: ReadyItem; onAction: (action: ReadyAction, item: ReadyItem) => void }) {
  return <div class={`it${item.status === 'done' ? ' done' : item.status === 'na' ? ' na' : ''}`}>
    <span class="ck" aria-label={item.status === 'done' ? '已做完' : '没做完'}/>
    <div><div class="title">{item.title}{item.cf && <> <span class={item.cf === '已确认' ? 'cf yes' : 'cf no'}>{item.cf}</span></>}</div>
      {item.lead && <div class="sub">{item.lead}</div>}<div class="sub">{item.text}</div>{item.note && <div class="sub faint small">{item.note}</div>}</div>
    <div class="r">{item.actions.length > 0 && <div class="acts">{item.actions.map((action) => <Action key={action.label} action={action} item={item} onAction={onAction}/>)}</div>}
      <div class="lv">{item.who}</div></div>
  </div>;
}

/** 准备清单（放在“要你处理的”里，原有的待办行后面）。收起的写一行，点“展开 ▾”看全部。 */
export function ReadinessBlock({ view, onAction }: { view: Ready; onAction: (action: ReadyAction, item: ReadyItem) => void }) {
  const [open, setOpen] = useState(false);
  if (view.collapsed && !open) return <div class="ready"><div class="it done">
    <span class="ck"/><div><div class="title">{view.line}</div><div class="sub">{view.next}</div></div>
    <div class="r"><div class="acts"><button type="button" class="link" aria-expanded={false} onClick={() => setOpen(true)}>展开 ▾</button></div></div></div></div>;
  return <><div class="ready">
    {!view.collapsed && <div class="rh"><div><div class="title">{view.title}</div>{view.sub.map((line) => <div key={line} class="sub">{line}</div>)}</div>
      <span class="muted num count">{view.count}</span></div>}
    {view.groups.map((group) => <div key={group.name} role="group" aria-label={group.name}><div class="grp">{group.name}</div>
      {group.items.map((item) => <Item key={item.key} item={item} onAction={onAction}/>)}</div>)}
  </div>
    {!view.collapsed && view.perm.map((line) => <div key={line} class="perm ready-note">{line}</div>)}
    {!view.collapsed && <div class="faint ready-note">{view.roleLine}<a class="link" href="#settings/levels">看一下角色和等级 →</a></div>}</>;
}

/** 交给你维护的（3 级、4 级，清单没收起时）。 */
export function MaintainBlock({ view }: { view: NonNullable<ReturnType<typeof maintainRows>> }) {
  return <section class="sec"><div class="sec-h"><span>交给你维护的</span><a class="link" href="#settings/levels">每级能做什么 →</a></div>
    <div class="list">{view.rows.map((row) => <div key={row.title} class="row"><div><div class="title">{row.title}</div><div class="sub">{row.sub}</div></div>
      <div class="acts"><a class="button sm" href={row.href}>{row.label}</a></div></div>)}</div>
    {view.note && <div class="sec-note">{view.note}</div>}</section>;
}

/** 新人首页最上面那一块（等着纳入的时候）。 */
export function NewcomerBlock({ view }: { view: NonNullable<ReturnType<typeof newcomerBlock>> }) {
  return <section class="sec"><div class="card me-blk"><div class="title">{view.title}</div><div class="sub">{view.sub}</div></div></section>;
}

/** 一个池都没有、只有待确认池时的当前班次卡：日子照样写，标来源和确认状态，还剩的位置写“还没有池”。 */
export function EmptyTrainCard({ view, title }: { view: NonNullable<ReturnType<typeof emptyCard>>; title: ComponentChildren }) {
  // 卡头右边“看日历参数 →”、卡脚右边“看人力 →”，没登录的也有（原型 v11-init.html 的 S1～S3）
  return <section class="sec"><div class="sec-h"><span>{title}</span><a class="link" href="#settings/calendar">看日历参数 →</a></div>
    <div class="kc num"><div class="kc-row" style={{ '--cols': '1.35fr 3fr' }}>
      <div><div class="lb">班次</div><div class="vl">{view.train}</div>{view.dates && <div class="mt">{view.dates}</div>}
        <div class="mt"><span class="src">{view.source}</span> <span class={view.confirmed ? 'cf yes' : 'cf no'}>{view.confirmed ? '已确认' : '未确认'}</span></div></div>
      <div><div class="lb">SE、开发、测试还剩</div><div class="vl faint">{view.value}</div>{view.lines.map((line) => <div key={line} class="mt">{line}</div>)}
        {view.buttons && <div class="toolbar"><a class="button sm" href="#settings/pools">建池</a><a class="button sm" href="#settings/transfer">导入人员表</a></div>}</div>
    </div>
    <div class="kc-foot"><span class="l">{view.foot}</span><span class="r"><a class="link" href="#people">看人力 →</a></span></div></div></section>;
}
