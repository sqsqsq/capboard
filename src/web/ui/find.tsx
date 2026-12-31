// 顶栏搜索：按 / 就能用，上下键选，回车直接去。需求、单号、人、班次、能做的事一起搜。
import { useEffect, useRef, useState } from 'preact/hooks';
import { q as ask } from '../../plan/query.ts';
import { say } from '../../plan/say.ts';
import type { Id } from '../../plan/types.ts';
import { cx, hrefOf, icon, visit, type Where } from './kit.tsx';
import { drawer, open, type Vals } from './stack.ts';
import { act, store } from './store.ts';

interface Row {
  kind: string;
  id: string;
  name: string;
  sub?: string;
  /** 去哪一页 */ href?: string;
  /** 或者办一件事；off 是现在办不了 */ run?: () => void;
  off?: boolean
}
/** 能搜到的动作：[动作, 别的叫法, 要不要按火车分, 带上什么]。办不了的灰着，写谁能办 */
const DO: [type: string, also: string, byTrain?: boolean, payload?: Vals][] = [
  ['demand.create', '提需求 新需求 加需求'],
  ['import.rr', '按 RR 引入'],
  ['import.version', '按版本引入 按部件版本引入'],
  ['import.version', '从文件引入 从文件导入 excel json', false, { file: true }],
  ['shift.patch', '新增补丁班次 加补丁 补丁班', true],
  ['shift.add', '新增班次 加班次 加一班 插一班', true],
  ['shift.many', '批量新增班次 批量建班 一次排几班', true],
  ['train.add', '新建火车 加火车'],
  ['plan.order', '调整顺序 排序 排顺序 优先级'],
  ['leave.add', '登记请假 记请假 休假'],
  ['other.add', '登记需求外工作 加需求外工作 值班'],
  ['person.add', '添加人员 加人 加成员'],
  ['calendar.set', '调整工作日 改工作日 放假 调休 日历'],
  ['source.refresh', '刷新 DevOps 刷新平台 取平台'],
  ['source.refresh', '用文件核对 核对文件', false, { scope: 'file' }],
];
const doing = (k: string): Row[] => {
  const live = Object.values(store.state.trains).filter((t) => t.status !== '停用' && t.status !== '归档');
  const each: [Vals, string][] = live.map((t) => [{ trainId: t.id }, t.name]);
  return DO.filter(([t, also, , p]) => act.name(t, p).toLowerCase().includes(k) || also.toLowerCase().includes(k))
    .flatMap(([type, , byTrain, given = {}]) => (byTrain ? each : [[given, ''] as [Vals, string]]).map(([payload, sub]) => {
      const c = act.can(type, payload);
      return {
        kind: '操作',
        id: type + Object.values(payload).join(),
        name: act.name(type, given),
        sub: c.ok ? sub : c.reason,
        off: !c.ok,
        run: () => open(type, payload)
      };
    }))
    // 办不了的，几列火车只写一条
    .filter((r, i, l) => !r.off || l.findIndex((x) => x.name === r.name) === i);
};
/** 排前后：名字以它开头的、名字里有的、靠别名和单号找到的。SR、AR 名字前面的单号不算名字，但也认 */
const near = (name: string, k: string) => {
  const n = name.toLowerCase();
  return n.startsWith(k) || n.replace(/^[a-z]{2}-\S+ /, '').startsWith(k) ? 0 : n.includes(k) ? 1 : 2;
};
const look = (text: string): Row[] => {
  const k = text.trim().toLowerCase();
  if (!k) return [];
  const found: { kind: string; id: Id; name: string; sub?: string; to: Where | null }[] = ask.find(text);
  const rows = [...doing(k), ...found.map(({ to, ...r }) => ({ ...r, href: hrefOf(to) })).filter((r) => r.href)];
  return rows.sort((a, b) => near(a.name, k) - near(b.name, k));
};

/** 先列多少条，没列出来的写明还有几条 */
const MOST = 14;
const LABEL = '搜索需求、单号、人员、班次、操作';
export function Find() {
  const [text, setText] = useState(''), [i, setI] = useState(0), [on, setOn] = useState(false);
  const box = useRef<HTMLDivElement>(null), inp = useRef<HTMLInputElement>(null);
  const all = on ? look(text) : [], rows = all.slice(0, MOST), at = Math.min(i, rows.length - 1);
  const type = (t: string) => {
    setText(t);
    setI(0);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || drawer()) return;
      if ((e.target as Element).closest('input,textarea,select,[contenteditable]')) return;
      e.preventDefault();
      inp.current!.focus();
      inp.current!.select();
    };
    const out = (e: PointerEvent) => {
      if (!box.current!.contains(e.target as Node)) setOn(false);
    };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', out);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', out);
    };
  }, []);
  useEffect(() => { box.current!.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const shut = () => {
    type('');
    setOn(false);
    // 放到正文上：接着打开的抽屉收起时，焦点回得来
    document.querySelector<HTMLElement>('.page')?.focus({ preventScroll: true });
  };
  const pick = (r: Row) => {
    if (r.off) return;
    shut();
    if (r.run) r.run();
    else visit(r.href!);
  };
  const move = (e: KeyboardEvent) => {
    if (e.isComposing) return; // 输入法还在选字
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length) setI((at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
    } else if (e.key === 'Enter' && rows[at]) {
      e.preventDefault();
      pick(rows[at]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (text) type('');
      else shut();
    } else if (e.key === 'Tab') setOn(false);
  };
  const row = (r: Row, k: number) => {
    const props = {
      id: 'find-' + k,
      class: cx('find-r', r.off && 'off'),
      role: 'option' as const,
      'aria-disabled': r.off ? 'true' as const : undefined,
      'aria-selected': k === at,
      tabIndex: -1,
      onPointerMove: () => {
        if (k !== at) setI(k);
      },
      onClick: (e: MouseEvent) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        pick(r);
      }
    };
    const kids = (<>
        <span class="find-k">{r.kind === rows[k - 1]?.kind ? '' : r.kind === '人' ? '人员' : r.kind}</span>
        <span class={r.off ? '' : 'cut'}>{r.off && icon('lock', 12)}<b>{r.name}</b><span class="cap">{r.sub}</span></span>
      </>);
    return r.run
      ? <button key={r.kind + r.id} type="button" {...props}>{kids}</button>
      : <a key={r.kind + r.id} href={r.href} {...props}>{kids}</a>;
  };
  return (<div class="find" ref={box} role="search">
      {icon('search', 15)}
      <input
        ref={inp} class="in" type="text" value={text} placeholder={LABEL} aria-label={LABEL} autocomplete="off" spellcheck={false}
        role="combobox" aria-expanded={on && !!text.trim()} aria-controls="find-l" aria-autocomplete="list"
        aria-activedescendant={rows.length ? 'find-' + at : undefined}
        onFocus={() => setOn(true)}
        onInput={(e) => {
          type(e.currentTarget.value);
          setOn(true);
        }}
        onKeyDown={move}
      />
      {!text && <kbd aria-hidden="true">/</kbd>}
      {on && text.trim() && (
        <div class="find-l" id="find-l" role="listbox" aria-label="搜索结果">
          {rows.length ? [...rows.map(row), all.length > MOST && <p key="more" class="find-0">{say.sp(`显示前 ${MOST} 项，另有 ${all.length - MOST} 项。请输入更完整的名称或单号`)}</p>] : (
            <p class="find-0">
              {`未找到与“${text.trim()}”匹配的内容。可搜索需求名称、RR、SR、AR、人员、班次、部件、版本，也可搜索“补丁”“请假”等操作。`}
            </p>
          )}
        </div>
      )}
    </div>);
}
