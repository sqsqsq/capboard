// 写操作抽屉：填 → 看影响 → 保存 → 回执留在原处。所有写操作都走这一个流程，页面只写“填什么”。
import type { FunctionComponent } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import { say } from '../../plan/say.ts';
import { linked } from '../../plan/source.ts';
import type { Day, FieldError, Id, Preview } from '../../plan/types.ts';
import { checking, lookTrouble, version, type Outcome } from '../client.ts';
import { cn, cx, icon, refresh, span } from './kit.tsx';
import {
  Area, Batch, Btn, Check, Date as DateBox, Field, IconBtn, Impact, Mark, Note, Num, Pct, PersonPick, Select, Seg, ShiftPick, Text, Trouble,
  type CheckProps, type PersonPickProps
} from './parts.tsx';
import {
  doer, drawer, drop, forms, merge, receipt, same, toSend, useUnsaved, type FormCtx, type Group, type GroupRow, type Groups, type Look,
  type Opened, type Put, type Vals
} from './stack.ts';
import { store } from './store.ts';

const CheckBox = ({ value, text, ...rest }: Omit<CheckProps, 'checked' | 'label'> & { value?: boolean; text: CheckProps['label'] }) => (
  <Check checked={value} label={text} {...rest} />
);
const People = (p: PersonPickProps) => <PersonPick {...p} multi />;
// 每种控件要的东西不一样，由写表单的人照着给（见 Spec），这里只管转交
const KINDS = {
  text: Text,
  area: Area,
  num: Num,
  pct: Pct,
  date: DateBox,
  select: Select,
  seg: Seg,
  shift: ShiftPick,
  person: PersonPick,
  people: People,
  batch: Batch,
  check: CheckBox
} as unknown as Record<string, FunctionComponent<Vals>>;
const REDDEN = ['text', 'area', 'num', 'pct', 'date', 'select'];

/* ───── 核心算出来的影响 → 分组列出来。页面想自己排，就写 def.impact ───── */

type Was<T> = [was: T | null, now: T | null];
interface ImTarget { name: string; plan: Was<Id>; forecast: Was<Id>; fit?: Was<string>; fitText: Was<string>; text?: string }
interface ImLoad { name: string; from?: Day; to: Day; load: Was<number>; over?: [number, number] | null; n?: number; text: string }
interface ImShared { name: string; from: Day; to: Day; lack: [number, number]; n: number }
interface ImTask { name: string; end: Was<Day>; guess?: boolean }
interface ImNeed { name: string; due?: string; must: Was<Day>; status?: string | null; note?: string; text?: string }

// 名字里已经写了哪列火车，班次就只写号；换了火车才写全
const lane = (id: Id | null) => store.state.shifts[id ?? '']?.trainId;
const pct = (n: number | null) => (n == null ? null : n + '%');
const on = (d: Day | null) => d && cn(d);
// 超出上限的写明共几个工作日
const when = (p: ImLoad) => p.from && `${span(p.from, p.to)}${p.over?.[1] && (p.n ?? 0) > 1 ? say.sp(`，共 ${p.n} 个工作日`) : ''}`;
const targetRow = (t: ImTarget): GroupRow => {
  const planned = t.plan[0] !== t.plan[1], [a, b] = planned ? t.plan : t.forecast, moved = lane(a) && lane(b) && lane(a) !== lane(b);
  const fit = !!t.fit && t.fit[0] !== t.fit[1],
    write = (id: Id | null): string => (id == null ? '未排期' : moved || !lane(id) ? say.shift(id) : say.no(id));
  if (fit && t.fit![1] === '不用看') return { name: t.name, status: t.fitText[1] };
  const from = a === b ? null : write(a);
  return {
    name: t.name,
    sub: planned ? '计划' : '预计',
    from,
    to: write(b),
    status: fit ? t.fitText[1] : null,
    note: t.text || (fit && t.fitText[0] && t.fitText[0] !== from ? `原为：${t.fitText[0]}` : null)
  };
};
const personRow = (p: ImLoad): GroupRow => ({
  name: p.name,
  sub: when(p),
  from: pct(p.load[0]),
  to: pct(p.load[1]),
  status: p.over && p.over[1] > 0 ? `超出上限 ${p.over[1]} 个百分点` : p.over && p.over[0] > 0 ? '不再超限' : null
});
export const impactGroups = (im: Preview['impact']): Group[] => {
  if (!im) return [];
  const { targets, people, groups, shared, tasks, needs }: {
    targets?: ImTarget[];
    people?: ImLoad[];
    groups?: ImLoad[];
    shared?: ImShared[];
    tasks?: ImTask[];
    needs?: ImNeed[];
  } = im;
  return [
    { title: '交付', rows: (targets ?? []).map(targetRow) },
    { title: '人', rows: (people ?? []).map(personRow) },
    {
      title: '组',
      rows: (groups ?? []).map((p) => ({ name: p.name, sub: when(p), from: pct(p.load[0]), to: pct(p.load[1]), note: p.text }))
    },
    {
      title: '共用人员',
      rows: (shared ?? []).map((p) => ({
        name: p.name, sub: span(p.from, p.to), status: p.lack[1] > 0 ? say.sp(`${p.n > 1 ? '每天' : ''}合计缺 ${Math.round(p.lack[1] / 10) / 10} 人，需要协调`) : '不再冲突'
      }))
    },
    {
      title: '任务',
      rows: (tasks ?? []).filter((t) => !t.guess && t.end[0] !== t.end[1]).map(
        (t) => ({ name: t.name, sub: '预计完成日', from: on(t.end[0]), to: on(t.end[1]) })
      )
    },
    {
      title: '依赖',
      rows: (needs ?? []).map((n) => ({
        name: n.name,
        sub: n.due || '最晚就绪日',
        from: on(n.must[0]),
        to: on(n.must[1]),
        status: n.status,
        note: n.note ?? n.text
      }))
    },
  ];
};

/* ───── 抽屉 ───── */

const lookOf = (x: Opened) => forms[x.type]?.look;
const canOf = (x: Opened): boolean => {
  const look = lookOf(x);
  return look ? !!look(x.payload) : doer(x.type).can(x.type, x.payload).ok;
};
const nameOf = (x: Opened) => {
  const look = lookOf(x);
  return look ? look(x.payload)?.title : doer(x.type).name(x.type, x.payload);
};
/** 还没算、算不出来时的样子 */
const nothing = (ok: boolean, errors: FieldError[] = []): Preview => ({
  ok, errors,
  warnings: [],
  needReason: '',
  force: false,
  forceText: '',
  impact: null,
  changes: [],
  notify: [],
  title: ''
});
const said = (l: string[]): Group[] => [{ title: '会改', rows: l.map((t) => ({ name: t })) }];
/** 填的时候别处改了数据。own：是自己在上面叠着的抽屉里刚办的 */
interface Stale { was: string[]; now: string[]; opts: Vals; own: boolean }

export const Drawer = ({ at }: { at: Opened }) => {
  const { type, payload } = at, act = doer(type), def = forms[type] ?? {}, look = def.look;
  const [tick, bump] = useReducer((n: number, _: void) => n + 1, 0);
  // 开着的时候数据变了要重新问：东西可能没了，也可能已经办过了
  const kept = useRef<Look | null>(null);
  if (look) kept.current = look(payload) || kept.current;
  const see = look ? kept.current : null;
  const may = () => (look ? { ok: !!see, reason: '此事项已处理' } : act.can(type, payload));
  const can = useMemo(may, [tick]), could = useMemo(() => can.ok, []);
  const first = useMemo(
    () => ({
      title: look ? '查看方案' : act.name(type, payload),
      note: undefined,
      now: [],
      vals: { ...payload },
      opts: {},
      ...(can.ok && !look ? act.form(type, payload) : {})
    }),
    []
  );
  const [v, setV] = useState<Vals>(first.vals);
  /** 动过的那几格 */
  const [seen, setSeen] = useState<Record<string, boolean>>({});
  const [all, setAll] = useState(false), [leave, setLeave] = useState(false), [stale, setStale] = useState<Stale | null>(null);
  /** 服务端退回来的 */
  const [back, setBack] = useState<FieldError[]>([]);
  const [out, setOut] = useState(false), [sending, setSending] = useState(false), [trouble, setTrouble] = useState(at.trouble);
  const dlg = useRef<HTMLDialogElement>(null), oops = useRef<HTMLDivElement>(null), saving = useRef(false), base = useRef<Vals>(first.vals);
  const top = drawer() === at, dirty = !same(v, base.current), clean = useUnsaved(dirty && can.ok && !out);

  useLayoutEffect(() => {
    const d = dlg.current!, root = document.documentElement;
    if (!root.classList.contains('still'))
      root.style.setProperty('--bar', Math.max(innerWidth - root.clientWidth, innerWidth - document.body.offsetWidth) + 'px');
    root.classList.add('still');
    d.showModal();
    const el = d.querySelector<HTMLElement>(
      '.dw-b input:not([type=hidden]):checked, .dw-b input:not([disabled]), .dw-b select, .dw-b textarea'
    );
    (el ?? d.querySelector<HTMLElement>('.dw-f .btn.pri') ?? d.querySelector('h2'))?.focus();
    return () => {
      if (!drawer()) root.classList.remove('still');
      if (d.open) d.close();
    };
  }, []);
  // 上面那个收了，点过的按钮可能已经没了：焦点落到“刚办好”那一条上
  useEffect(() => {
    const d = dlg.current!;
    if (top && !d.contains(document.activeElement))
      (d.querySelector<HTMLElement>('.dw-did') ?? d.querySelector('h2'))?.focus({ preventScroll: true });
  }, [top]);
  // 填的时候别处改了数据：填过的留着，没动过的跟着新的走，影响按新的重算，“现在”那几句写出原来和现在。要不要拦，保存时由服务端说
  const sync = () => {
    if (look) return bump();
    // 上面叠着一个的时候变的，是他自己刚办的，不算别人改了
    const f = may().ok ? act.form(type, payload) : null, own = drawer() !== at;
    if (f) {
      const was = base.current;
      base.current = f.vals;
      setV((o) => merge(was, f.vals, o));
    }
    setStale((s) => ({ was: first.now, now: f?.now ?? [], opts: f?.opts ?? {}, own: own && (!s || s.own) }));
    bump();
  };
  // 存上以后到收起以前也不重算：不然自己刚加的，会被当成“已有同名”
  useEffect(
    () => store.on(() => {
      if (!saving.current && !at.out) sync();
    }),
    []
  );

  const other = !!stale && !stale.own && !same(stale.now, first.now), now: string[] = (stale ?? first).now;
  const live = useMemo(() => (def.liveOpts && can.ok ? act.form(type, { ...payload, ...v }).opts : null), [v, tick]);
  const opts: Vals = live ?? (stale ?? first).opts;
  const pv = useMemo((): Preview => {
    if (!can.ok || look) return nothing(can.ok);
    try {
      const r = act.preview(type, toSend(v, base.current, def.lent));
      // “不会修改 DevOps”底部已经写了
      return { ...nothing(true), ...r, changes: (r.changes ?? []).filter((t) => t !== say.local) };
    } catch (e) {
      console.error(e);
      return nothing(false, [{ text: '按当前填写内容无法计算结果，请检查后重新填写。' }]);
    }
  }, [v, tick]);

  const names = new Set<string>();
  const set = (part: Vals) => {
    setV((o) => ({ ...o, ...part }));
    setSeen((s) => ({ ...s, ...Object.fromEntries(Object.keys(part).map((k) => [k, true])) }));
    setBack([]);
    setLeave(false);
    setTrouble((t) => (t?.code === 'clash' ? t : null));
  };
  const errs = [...pv.errors, ...back.filter((b) => !pv.errors.some((e) => e.field === b.field && e.text === b.text))];
  const errOf = (n: string) => (all || seen[n] || back.some((b) => b.field === n) ? errs.find((e) => e.field === n)?.text : null);
  const put: Put = (name, { kind = 'text', label, note, hint, quiet, onChange, render, ...rest }) => {
    names.add(name);
    const bad = quiet ? back.find((b) => b.field === name)?.text : errOf(name), red = bad || (quiet && all && errOf(name)), id = `f-${type}-${name}`.replace(/\./g, '-'), Kind = KINDS[kind];
    const p = { id, value: v[name], onChange: onChange ?? ((x: unknown) => set({ [name]: x })), ...rest };
    return (<div key={name} class="fd-box" data-bad={red ? '1' : undefined}>
        {/* 报错就是这一句的，不说两遍 */}
        <Field label={label} note={note === bad ? null : note} hint={hint} error={bad} id={id}>
          {render ? render({ ...p, bad: !!bad }) : <Kind {...p} {...(REDDEN.includes(kind) ? { bad: !!bad } : kind === 'seg' ? { label } : {})} />}
        </Field>
      </div>);
  };

  // 从来源查，要等：按钮换成“取消查询”，关抽屉也算取消。没查成的写在上面
  const [asking, setAsking] = useState<AbortController | null>(null);
  useEffect(() => () => asking?.abort(), [asking]);
  const query: FormCtx['query'] = async (fn) => {
    const stop = new AbortController(), was = document.activeElement;
    setAsking(stop);
    setTrouble(null);
    try {
      return await fn(stop.signal);
    } catch (e) {
      if (!stop.signal.aborted) setTrouble(lookTrouble(e));
      return undefined;
    } finally {
      setAsking(null);
      // 查的时候填写区锁着，焦点掉了：回到原来那一格，没有了就到主按钮
      setTimeout(() => {
        const d = dlg.current;
        if (!d?.open || d.contains(document.activeElement)) return;
        (was instanceof HTMLElement && d.contains(was) ? was : d.querySelector<HTMLElement>('.dw-f .btn.pri'))?.focus();
      }, 30);
    }
  };
  const shut = () => {
    at.out = true;
    setOut(true);
    clean();
    if (at.slip) {
      if (at.from) at.from.slip ||= at.slip;
      else receipt(at.slip);
    }
    setTimeout(() => {
      if (dlg.current?.open) dlg.current.close();
      drop(at);
    }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 140);
  };
  const ctx: FormCtx = {
    query,
    asking: !!asking,
    shut, opts, set, pv, payload, now, see,
    done: (r) => {
      at.slip = r;
      if (!look?.(payload)) return shut();
      dlg.current!.querySelector('h2')!.focus({ preventScroll: true });
      refresh();
    }
  };
  // 打开就要先查一次来源的（填了 RR 号点“查询”进来）
  useEffect(() => {
    if (can.ok) def.first?.(v, ctx);
  }, []);

  const body = can.ok && def.body ? def.body(put, v, ctx) : null;
  const askWhy = can.ok && (pv.needReason || errs.some((e) => e.field === 'reason') || def.reason) && !names.has('reason');
  const reason = askWhy
    ? put('reason', { kind: 'area', label: '原因', note: pv.needReason, picks: def.reasons, placeholder: '请填写原因，将记入变更记录' })
    : null;
  const onPage = (e: FieldError) => !!e.field && names.has(e.field);
  const loose = errs.filter((e) => !onPage(e)), missing = errs.filter((e) => onPage(e) && e.field !== 'reason'), bad = errs.length > 0;
  // 还没动过、也没点过保存：缺什么用灰字写，不标红
  const fresh = !all && !back.length && !Object.keys(seen).length, calm = fresh || !all && loose.every((e) => e.soft);

  // 点了保存没过的，页面上得看得见是哪句。有的那一格没画出来、有的表单不列影响：看不见的写到底部“需修改”下面
  const [lost, setLost] = useState<string[]>([]);
  useLayoutEffect(() => {
    const shown = dlg.current?.querySelector('.dw-b')?.textContent ?? '',
      l = all ? errs.map((e) => e.text).filter((t) => !shown.includes(t)) : [];
    if (!same(l, lost)) setLost(l);
  });

  const ask = (e?: Event) => {
    e?.preventDefault();
    if ((dirty || sending) && can.ok && !leave) return setLeave(true);
    def.left?.();
    shut();
  };
  at.ask = ask;
  const main = can.ok && def.main ? def.main(v, ctx) : null;
  const wide = typeof def.wide === 'function' ? can.ok && def.wide(v, ctx) : def.wide;
  const done = (r: Outcome & { ok: true }) => {
    at.onDone?.(r.receipt);
    // 从别的抽屉里来的：回到那一个，不跳页，办好了什么写在它上面。那件事已经不用办了，就一起收掉
    while (at.from && !canOf(at.from)) {
      drop(at.from, true);
      at.from = at.from.from;
    }
    if (at.from) {
      at.from.slip = r.receipt;
      return shut();
    }
    shut();
    receipt(r.receipt);
    def.after?.(r.receipt);
  };
  const fail = () => {
    setAll(true);
    setTimeout(() => dlg.current?.querySelector<HTMLElement>('[data-bad] input, [data-bad] select, [data-bad] textarea')?.focus(), 30);
  };
  const save = async (e: Event) => {
    e.preventDefault();
    if (sending || (main && main.off)) return;
    if (main && main.onClick) return main.onClick();
    // 正在填的版本还没点“使用”：不替人确认，也不能一声不响丢掉
    const half = dlg.current?.querySelector<HTMLElement>('.vpk-h');
    if (half) {
      half.querySelector<HTMLElement>('[role=alert]')!.hidden = false;
      half.scrollIntoView({ block: 'nearest' });
      return half.querySelector('input')!.focus();
    }
    if (bad) return fail();
    if (saving.current) return;
    saving.current = true;
    setSending(true);
    setTrouble(null);
    const r = await act.commit(type, toSend(v, base.current, def.lent), at.base);
    saving.current = false;
    // 等的时候抽屉关了：办成没有，写在页面上
    if (at.out) {
      receipt(r.ok ? r.receipt : { title: r.trouble.title, changes: [r.trouble.text], tone: 'warn' });
      return;
    }
    setSending(false);
    if (r.ok) return done(r);
    // 撞上的已经摆给人看了，再点保存就是照最新的办
    at.base = version();
    sync();
    if (r.errors.some(onPage)) {
      setBack(r.errors);
      return fail();
    }
    setTrouble(r.trouble);
    setTimeout(() => oops.current?.scrollIntoView({ block: 'nearest' }), 30);
  };

  const word = !can.ok || look ? ''
    : pv.force ? def.force?.(v, ctx) || pv.forceText || '仍然安排（超出上限）'
    : typeof def.submit === 'function' ? def.submit(v, ctx)
    : def.submit || act.name(type, { ...payload, ...v }) || '保存';
  // 影响里一行都没有、底座却有话说的，照样列出来；两样都空，才写“只改这一处”。上面写过的不再说；
  // “不再占这一份”和“80% → 50%”是一件事，有别的话时，没超出的忙闲变化不列
  const loads: ImLoad[] = pv.impact?.people ?? [], teams: ImLoad[] = pv.impact?.groups ?? [];
  const busy = [...loads, ...teams].filter((x) => !x.over?.some((n) => n > 0)).map((x) => x.text);
  const some = (given: Groups) => {
    const g = given.filter((x) => typeof x === 'object' && x !== null);
    if (g.some((x) => x.rows.length)) return g;
    const l = pv.changes.filter((t) => !now.includes(t) && !pv.warnings.includes(t)), key = l.filter((t) => !busy.includes(t));
    return said(key.length ? key : l);
  };
  // 办完以后自己还要接着办的，摆在最前面（H-45）
  const own: Group[] = pv.own?.length ? [{ title: '接下来', rows: pv.own.map((name) => ({ name })) }] : [];
  const groups = !can.ok || def.noImpact || missing.length || loose.length
    ? []
    : [...own, ...some(def.impact ? def.impact(pv, v, ctx) : [...(def.list ? said(pv.changes) : []), ...impactGroups(pv.impact)])];
  // 谁超出了，下面“人”里那一行写全了，黄条就不再说一遍（人多时只摆前三行，收起来的照旧用黄条说）
  const seat = groups.filter((x) => x.title === '人').flatMap((x) => (x.rows.length > 4 ? x.rows.slice(0, 3) : x.rows));
  const twice = loads.filter((p) => seat.some((r) => r.name === p.name && r.to === pct(p.load[1]) && r.sub === when(p))).map((p) => p.text);
  const told = pv.notify.map((x) => x.name).join('、'), tally = can.ok && !look ? def.tally?.(v, ctx) : null;

  const head = see ?? first;
  const no = !can.ok && (<div class="dw-no">
      {icon('lock', 20)}
      <b>{could ? '数据已更新，当前无法执行此操作' : '当前身份无法执行此操作'}</b>
      <p>{can.reason}</p>
    </div>);
  const nowBox = now.length > 0 && (<div class="dw-now">
      {now.map((t, i) => {
        const was = other && stale.was[i];
        return <p key={i}>{was && was !== t ? <><del>{was}</del><ins class="flash">{t}</ins></> : t}</p>;
      })}
    </div>);
  const impact = can.ok && !def.noImpact && !look && (<section class="dw-im" aria-live="polite">
      <h3>{def.heading || '保存后的变化'}</h3>
      <Impact
        errors={calm ? [] : loose.map((e) => e.text)}
        warnings={missing.length ? [] : pv.warnings.filter((t) => !twice.includes(t))}
        wait={missing.length ? def.wait || '完成以上内容后，将在此显示影响。' : calm && loose.length ? loose.map((e) => e.text).join('；') : null}
        groups={groups}
      />
    </section>);
  const foot = () => {
    if (look && see) return null;
    if (leave) return (<footer class="dw-f ask" role="alert">
          <b class="sp">
            {sending ? '还没有收到保存结果。关闭后结果显示在页面上，未保存成功的内容将丢失。' : '填写的内容尚未保存，确定关闭吗？'}
          </b>
          <Btn quiet onClick={shut}>放弃并关闭</Btn>
          <Btn pri onClick={() => setLeave(false)} autoFocus>继续填写</Btn>
        </footer>);
    if (!can.ok) return <footer class="dw-f"><span class="sp" /><Btn pri onClick={shut}>知道了</Btn></footer>;
    const again = (other || trouble?.code === 'clash') && !bad;
    return (<footer class="dw-f">
        <span class="sp">
          {sending && checking() ? '连接中断。恢复后自动核对这次是否已保存，不会重复保存。'
            : asking ? '正在查询 DevOps，可能需要几十秒…'
            : all && bad ? <><span class="st t-bad"><Mark t="bad" />{`有 ${errs.length} 项需修改`}</span>{lost.map((t) => <div key={t} class="dw-lost">{t}</div>)}</>
            : <>{tally && <b>{tally}</b>}{told && !bad && <div>{`${def.told || '保存后通知'}：${told}`}</div>}</>}
          {def.local && linked().on && <div class="cap">{say.local}</div>}
        </span>
        <Btn quiet onClick={ask}>取消</Btn>
        {asking ? <Btn onClick={() => asking.abort()}>取消查询</Btn>
          : main ? <Btn pri type="submit" off={main.off}>{main.label || word}</Btn>
          : (
            <Btn pri type="submit" aria-busy={sending}>
              {sending ? (checking() ? '正在核对…' : '正在保存…') : again ? `按最新数据${word}` : word}
            </Btn>
          )}
      </footer>);
  };
  return (<dialog
      ref={dlg}
      class={cx('dw', wide && 'wide', wide === 'full' && 'full', out && 'out', look && 'look')}
      aria-labelledby={'dw-t' + at.key}
      onCancel={ask}
      onClick={(e) => { if (e.target === dlg.current) ask(); }}
    >
      <form onSubmit={save} noValidate>
        <header class="dw-h">
          <div class="sp">
            {at.from && <p class="dw-from">{icon('left', 14)}{`完成后返回“${nameOf(at.from)}”`}</p>}
            <h2 id={'dw-t' + at.key} tabIndex={-1}>{head.title}</h2>
            {head.note && <p class="mut">{head.note}</p>}
            {at.slip && can.ok && <p class="dw-did" key={at.slip.title} role="status" tabIndex={-1}><Mark t="ok" />{at.slip.title}</p>}
          </div>
          <IconBtn icon="x" label="关闭" onClick={ask} />
        </header>
        {/* 查的时候也锁住：不然改了单号，回来的结果会配到新号上 */}
        <div class="dw-b" inert={sending || !!asking}>
          {no}
          {trouble && can.ok && <div ref={oops} class="dw-oops"><Trouble t={trouble} /></div>}
          {!trouble && other && can.ok && (
            <Note tone="warn" title="填写期间，相关数据已更新。">已填写的内容仍保留，影响已按最新数据重新计算。</Note>
          )}
          {nowBox}
          <div class="dw-form">{body}{reason}</div>
          {impact}
        </div>
        {foot()}
      </form>
    </dialog>);
};
