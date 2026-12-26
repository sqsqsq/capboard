// 设置 · 改动记录：全站谁在什么时候改了什么。记录由服务端写成文字（GET /audit），这里只排版。
import { Fragment } from 'preact';
import type { AuditEntry, AuditLine, AuditType } from '../../server/audit.ts';
import type { Id, Person } from '../../plan/types.ts';
import { sp } from '../../plan/say.ts';
import { call, Failed, pastDay, version } from '../client.ts';
import { store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';

const { C } = U;
const { useEffect, useState } = U.hooks as typeof import('preact/hooks');

interface Page {
  types: AuditType[];
  total: number;
  rows: AuditEntry[];
  nextCursor: number | null;
  /** 从 1.x 升上来的那一天；新库是 null */
  upgradedOn: string | null;
}

/** 1.x 的记录里对象叫别的名字 */
const NOW: Record<string, string> = { item: 'demand', pool: 'group', train: 'shift' };
const TABLES: Record<string, 'demands' | 'contents' | 'targets' | 'tasks' | 'shifts' | 'trains' | 'people' | 'groups'> = {
  demand: 'demands', content: 'contents', target: 'targets', task: 'tasks',
  shift: 'shifts', train: 'trains', person: 'people', group: 'groups',
};
/** 对象还在就能点过去 */
function linkOf({ target, old }: AuditEntry): [string, Id] | null {
  const kind = (old && NOW[target.type]) || target.type;
  return TABLES[kind] && store.state[TABLES[kind]][target.id] ? [kind, target.id] : null;
}

const dayOf = (row: AuditEntry) => row.at.slice(0, 10);
function byDay(rows: AuditEntry[]): [string, AuditEntry[]][] {
  const days = new Map<string, AuditEntry[]>();
  for (const row of rows) days.set(dayOf(row), [...days.get(dayOf(row)) ?? [], row]);
  return [...days];
}

/** 改前改后，同一个对象的放在一起 */
function Changes({ lines }: { lines: AuditLine[] }) {
  const names = [...new Set(lines.map((line) => line.name))];
  return (
    <dl class="set-df">
      {names.map((name) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            {lines.filter((line) => line.name === name).map((line, i) => (
              <div key={i}>
                <span class="mut">{line.label}</span>
                <C.Diff from={line.before} to={line.after} />
              </div>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Row({ row }: { row: AuditEntry }) {
  const [open, setOpen] = U.useKeep(`log:${row.seq}`, false);
  const link = linkOf(row);
  // 有改前改后的就不再说一遍
  const diffs = row.changes.filter((line) => line.before || line.after);
  const says = diffs.length ? [] : row.lines;
  const more = says.length > 0 || diffs.length > 0 || row.effect.length > 0;
  return (
    <li class={U.cx('set-log', open && 'open')}>
      <time class="num">{row.at.slice(11, 16)}</time>
      <span class="set-who">
        <b>{row.byName}</b>
        {row.level != null && <span class="cap">{row.level} 级</span>}
      </span>
      <div class="set-what">
        <div>{row.title}</div>
        {row.reason && <div class="cap">原因：{row.reason}</div>}
        {open && (
          <div class="set-more">
            {says.length > 0 && <ul>{says.map((line) => <li key={line}>{line}</li>)}</ul>}
            {diffs.length > 0 && <Changes lines={diffs} />}
            {row.effect.length > 0 && (
              <>
                <h4>带来的变化</h4>
                <ul>{row.effect.map((line) => <li key={line}>{line}</li>)}</ul>
              </>
            )}
            {link && <C.Go to={link}>{sp(`查看${row.target.name || '详情'}`)}</C.Go>}
          </div>
        )}
      </div>
      <span class="set-tag">
        {row.old && <C.Tag tip="升级到 2.0.0 以前的记录">1.x</C.Tag>}
        {row.importId != null && <C.Tag>第 {row.importId} 批导入</C.Tag>}
        {row.client === 'cli' && <C.Tag tip="通过命令行修改，不是在网页上">命令行</C.Tag>}
        <span class="cap">{row.type}</span>
      </span>
      {more
        ? (
          <button
            type="button"
            class="exp"
            aria-expanded={open}
            aria-label={`${open ? '收起' : '展开'}：${row.title}`}
            onClick={() => setOpen(!open)}
          >
            {U.icon('right', 14)}
          </button>
        )
        : <span />}
    </li>
  );
}

/** 条件和版本变了从头取；“更早的记录”接着往后加 */
function useRows(query: string) {
  const [got, setGot] = useState<{ query: string; page: Page } | null>(null);
  const [wrong, setWrong] = useState('');
  const [again, setAgain] = useState(0);
  const load = async (cursor: number | null, signal?: AbortSignal) => {
    try {
      const page: Page = await call(`audit?${query}${cursor === null ? '' : `&cursor=${cursor}`}`, undefined, { signal });
      setWrong('');
      setGot((was) => ({ query, page: cursor === null || !was ? page : { ...page, rows: [...was.page.rows, ...page.rows] } }));
    } catch (error) {
      if (!signal?.aborted) setWrong(error instanceof Failed ? error.message : '读取失败');
    }
  };
  useEffect(() => {
    const stop = new AbortController();
    void load(null, stop.signal);
    return () => stop.abort();
  }, [query, version(), again]);
  return { page: got?.page, stale: got?.query !== query, wrong, load, retry: () => setAgain(again + 1) };
}

const QUICK: [string, number][] = [['今天', 0], ['近 7 天', 6], ['近 30 天', 29]];

export function Logs() {
  const today: string = store.today();
  const [type, setType] = U.useQuery('type', '');
  const [by, setBy] = U.useQuery('by', '');
  const [from, setFrom] = U.useQuery('from', '');
  const [to, setTo] = U.useQuery('to', '');
  const [busy, setBusy] = useState(false);
  const asked = { type, by, from, to, asOf: pastDay()?.day ?? '', limit: '50' };
  const query = new URLSearchParams(Object.entries(asked).filter(([, v]) => v)).toString();
  const { page, stale, wrong, load, retry } = useRows(query);
  const people: Person[] = Object.values(store.state.people);
  const clear = () => { setType(''); setBy(''); setFrom(''); setTo(''); };
  const names = (active: boolean) => people.filter((p) => p.active === active)
    .map((p) => ({ v: p.id, label: p.name }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh'));
  const who = [
    { v: '', label: '所有人' },
    { v: '系统', label: '系统' },
    { group: '在名单中', items: names(true) },
    ...names(false).length ? [{ group: '已离开', items: names(false) }] : [],
  ];
  const filtered = !!(type || by || from || to);
  const next = page?.nextCursor ?? null;
  return (
    <>
      <div class="bar">
        <C.Seg
          label="改动类型"
          value={type}
          onChange={setType}
          options={[{ v: '', label: '全部' }, ...(page?.types ?? []).map((v) => ({ v, label: v }))]}
        />
      </div>
      <div class="bar">
        <C.Select sm class="in sm set-by" aria-label="由谁修改" value={by} hint="所有人" options={who} onChange={setBy} />
        <span class="r">
          <C.Date sm plain aria-label="从哪天开始" value={from} max={to || today} onChange={setFrom} />
          <span class="mut">至</span>
          <C.Date sm plain aria-label="到哪天为止" value={to} min={from || undefined} max={today} onChange={setTo} />
        </span>
        {QUICK.map(([label, days]) => {
          const start = U.iso(U.day(today) - days);
          const on = from === start && !to;
          const pick = () => { setTo(''); setFrom(on ? '' : start); };
          return <button key={label} type="button" class="pick" aria-pressed={on} onClick={pick}>{label}</button>;
        })}
        <span class="sp" />
        {page && <span class="cap num" role="status">{stale ? '正在查询…' : `共 ${page.total} 条`}</span>}
        {filtered && <C.Btn quiet sm onClick={clear}>清除筛选</C.Btn>}
      </div>
      {wrong && <C.Note tone="warn" title="未能读取改动记录" action={<C.Btn sm icon="refresh" onClick={retry}>重新读取</C.Btn>}>{wrong}</C.Note>}
      {!page && !wrong && <section class="panel"><p class="set-wait mut" role="status">正在读取改动记录…</p></section>}
      {page && page.rows.length === 0 && (
        <section class="panel">
          {filtered
            ? <C.Empty title="没有符合条件的改动" action={<C.Btn sm onClick={clear}>清除筛选</C.Btn>}>可以放宽日期，或查看所有人的改动。</C.Empty>
            : <C.Empty title="暂无改动记录">从第一次保存开始，每次修改都会记录在这里。</C.Empty>}
        </section>
      )}
      {page && byDay(page.rows).map(([day, rows], i, all) => (
        <Fragment key={`${day}${rows[0].old}`}>
          {page.upgradedOn && rows[0].old && !all[i - 1]?.[1].some((row) => row.old) && (
            <p class="set-up"><span>{U.cn(page.upgradedOn)}升级到 2.0.0，以下为升级以前的记录</span></p>
          )}
          <C.Sec
            title={`${day === today ? '今天，' : ''}${day.slice(0, 4) === today.slice(0, 4) ? '' : `${day.slice(0, 4)} 年 `}${U.cn(day)}`}
            note={U.wk(day)}
          >
            <section class="panel">
              <ol class="set-logs">{rows.map((row) => <Row key={`${row.old}${row.seq}${row.importId}`} row={row} />)}</ol>
            </section>
          </C.Sec>
        </Fragment>
      ))}
      {next !== null && !stale && (
        <p class="set-next">
          <C.Btn onClick={async () => { setBusy(true); await load(next); setBusy(false); }}>{busy ? '正在读取…' : '查看更早的记录'}</C.Btn>
        </p>
      )}
    </>
  );
}
