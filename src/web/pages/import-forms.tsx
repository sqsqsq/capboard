// 引入这一组的抽屉：关联 RR、按 RR 引入、按部件版本引入、从文件引入，刷新和核对，归入需求，纳入管理。哪一页都能开。
// 从文件引入和按部件版本引入是同一个操作、同一套面板，只有“数据从哪来”那一格不同。
import type { ComponentChildren } from 'preact';
import type { ArRow, Candidate, Caps, LookupRR, LookupVersions, Near, RrGroup, SrRow, Typed } from '../../plan/source.ts';
import type { Id, Preview, Receipt } from '../../plan/types.ts';
import type { Pull, Result } from '../../plan/pull.ts';
import type { Paper } from '../../plan/act-import.ts';
import { gotText, narrow, nearAsk, nearText, plural, rrExample, rrNo, tally, ver } from '../../plan/source.ts';
import { say, sp } from '../../plan/say.ts';
import { q as query } from '../../plan/query.ts';
import { lookTrouble, type Failed } from '../client.ts';
import { act, pull, store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import '../css/import.css';
import type { FormCtx as Ctx, Put, Slip } from '../ui/stack.ts';

const { C, cx, icon } = U;
const { useEffect, useRef, useState } = U.hooks as typeof import('preact/hooks');
const db = () => store.state;
const uniq = <T,>(list: T[]) => [...new Set(list)];
const flip = (list: Id[], id: Id) => (list.includes(id) ? list.filter((one) => one !== id) : [...list, id]);

/* ───── 抽屉里填的，和核心给的 ───── */

type To = Id | 'new' | null;
interface Named { id: Id; name: string }
/** 勾了哪几条、每条对上谁、放进哪项内容、给哪几列用。前三样按单号记 */
interface Vals {
  pullId: Id | null;
  manage: string[];
  bind: Record<string, To>;
  content?: Record<string, Id>;
  serveTrains?: Record<string, Id[]>;
  name?: string;
  byId?: Id | null;
}
interface RrVals extends Vals { rrNo: string; demandId?: Id | null; isNew?: boolean }
/** 几种查法各要什么：RR 号、班次和版本、刷新的范围 */
type AskAny = NonNullable<Parameters<typeof pull.start>[1]>;
interface VerVals extends Vals {
  file: boolean;
  shiftId?: Id | null;
  versionIds: Id[];
  refs: Typed[];
  match: Record<string, To>;
  newComps?: string[];
  /** 不计入这一班的 SR。只有按班次查过的才有 */
  outs?: string[] | null;
  keepPlan?: boolean;
  /** 单据的筛选。只有页面自己用。keep 是不在筛选结果里、说过仍要引入的 */
  find?: Find;
}
interface Find { text?: string; part?: string; kind?: Kind | 'on' | ''; keep?: string[] }
/** 看板上还没有 RR 号的需求里，同名的几条要人认 */
interface Alike { need: boolean; same: (Named & { text: string })[]; others: Named[] }
interface ArAsk { no: string; pick: To; candidates: Candidate[] }
interface ServeRow { trainId: Id; name: string; shiftText: string }
interface Opts {
  caps: Caps;
  ars: ArAsk[];
  serveOf: Record<string, ServeRow[]>;
  people?: Named[];
}
interface RrOpts extends Opts { lookup: LookupRR | null; near: Near[]; nearWhy: string; contents: Named[]; maybe?: Alike | null; plans?: Named[] }
interface VerOpts extends Opts { lookup: LookupVersions | null; match: Record<string, Alike>; file: Paper | null; /** 能替这一班定哪些不计入、是不是原计划 */ mine: boolean; /** 这一班不能再排入的原因 */ plan: string }
/** 存好以后的回执：核心给的那一份，去处写在 link 上 */
type Done = Slip & Partial<Pick<Receipt, 'link' | 'type'>>;
interface Main { label?: string; off?: string | null; onClick?: () => void }
type Group = Pick<RrGroup, 'srs' | 'demand'>;

const again = (type: string, payload: object) => act.form(type, payload).vals as Vals; // 换了一份数据，按新的重新配一遍默认值
const lines = (list: string[]) => [{ title: '', rows: list.map((name) => ({ name })) }];

/* ───── 保存以后去哪 ───── */

/** 新建的那条在哪，保存以后就到哪，回执跟着过去 */
export const goNew = (receipt?: Done) => {
  const link = receipt?.link;
  if (!link || !('kind' in link) || link.kind !== 'demand' || U.route().params.id === link.id) return;
  U.go('demand', { id: link.id });
  U.receipt(receipt);
};
let took: string[] = []; // 这次引入动到哪几条需求：填的时候记下 RR 号
/**
 * 引入、关联以后，下一步就是分工。只带出一条需求的，直接去那一条：能分工的到研发分工，不能的到交付计划；
 * 几条的留在原页，回执上给个去处。
 */
const goSplit = (receipt?: Done) => {
  if (!receipt) return;
  const { demands, tasks } = db();
  // 从一班引入的回到这一班：后面还要接着处理没定的、看分工，都在回执上
  if (receipt.type === 'import.version' && receipt.link && 'kind' in receipt.link && receipt.link.kind === 'shift') {
    const { id } = receipt.link;
    if (U.route().params.id !== id) U.to('shift', id);
    return U.receipt(receipt);
  }
  const open = (id: Id) => Object.values(tasks).some((task) => task.demandId === id && !task.groupId && task.state !== '已取消');
  const all = Object.values(demands).filter(({ rr }) => rr && took.includes(rr));
  // 只有一条就去那条；几条的只算还要分工的
  const list = all.length === 1 && receipt.type !== 'demand.bindRR' ? all : all.filter(({ id }) => open(id));
  if (!list.length) return goNew(receipt);
  // 回执上的“分工”由核心给，带到第一条
  if (list.length > 1) return U.receipt(receipt);
  const [{ id }] = list, can = act.can('work.split', { demandId: id }).ok, to = { id, ...(can ? { tab: 'work' } : {}) };
  if (location.hash !== U.href('demand', to)) U.go('demand', to);
  // 已经在分工页了，回执上不用再放“分工”
  U.receipt(can ? { ...receipt, act: null } : receipt);
};

/* ───── 先查一次，看过再引入 ───── */

/** 查完按这一份重新配默认勾选，人改过的留着。resume 是接着取，只问上次没拿到的。取消了、没查成，填的不动 */
async function look<V extends Vals & AskAny>(type: string, v: V, { set, payload, query: ask }: Ctx<unknown>, resume = false) {
  const old = { ...payload, ...v, serveTrains: undefined };
  // 重新查过的，是不是同一需求要重新认
  const p = { ...old, ...('isNew' in v ? { isNew: false, ...(type === 'import.rr' ? { demandId: null } : {}) } : {}) };
  const was = v.pullId && pull.get(v.pullId) ? again(type, old) : null;
  const got = await ask((stop) => (resume && v.pullId ? pull.more(v.pullId, stop) : pull.start(type, p, stop)));
  if (!got) return;
  const next = again(type, { ...p, pullId: got.id });
  if (was) {
    const kept = <T,>(now: Record<string, T> = {}, old: Record<string, T> = {}, mine: Record<string, T> = {}) => ({
      ...now,
      ...Object.fromEntries(Object.entries(mine).filter(([no, one]) => JSON.stringify(one) !== JSON.stringify(old[no]))),
    });
    next.bind = kept(next.bind, was.bind, v.bind);
    next.content = kept(next.content, was.content, v.content);
    next.serveTrains = kept(next.serveTrains, was.serveTrains, v.serveTrains);
    next.manage = [
      ...next.manage.filter((no) => !was.manage.includes(no) || v.manage.includes(no)),
      ...v.manage.filter((no) => !was.manage.includes(no) && !next.manage.includes(no)),
    ];
  }
  set({ ...next, ...(v.name ? { name: v.name } : {}), pullId: got.id });
}

const WORD: Record<Result, string> = {
  取全了: '已取得全部数据',
  取到一部分: '仅取得部分数据',
  说不准全不全: '数据完整性待核实',
  确实没有: 'DevOps 确认无记录',
  没权限: '当前账号无权查看',
  没连上: '连接失败',
  没有这项能力: 'DevOps 不支持此查询',
};
/** 谁、哪天查的，要不要再查。同一句话一屏只写一处：下面写了全不全、为什么没查到，这一行就不写 */
function Got<V extends Vals>({ type, v, ctx, told }: { type: string; v: V; ctx: Ctx<unknown>; told?: boolean }) {
  const got = v.pullId && pull.get(v.pullId);
  if (!got) return v.pullId ? <C.Note tone="warn">查询结果已失效，请重新查询</C.Note> : null;
  return (
    <p class="cap r">
      {sp(`${say.person(got.by)}于 ${U.cn(got.on)}查询${told && got.result !== '取全了' ? '' : `，${WORD[got.result]}`}${gotText(got) && `。${gotText(got)}`}`)}
      <C.Btn sm quiet icon="refresh" onClick={() => look(type, v, ctx, got.more)}>
        {got.result === '没连上' ? '重试' : got.more ? '继续获取' : '重新查询'}
      </C.Btn>
    </p>
  );
}

/** 查到了什么，一句话 */
const Look = ({ L }: { L: LookupRR | LookupVersions | null }) => (
  !L ? null
    : L.ok ? <p class="mut demand-look">{icon('check', 14, 2)}<span>{L.line}</span></p>
    : <div class="demand-look"><C.Note tone="warn">{L.reason}</C.Note></div>
);

/* ───── 选一份单据清单 ───── */

const ROWS_SHOWN = 5;
type Wrong = { text: string; board: boolean };

/** 文件读到了什么：几条、看板上有几条、哪几行用不了 */
function InFile({ paper, use }: { paper: Paper; use: 'import' | 'refresh' }) {
  const [all, setAll] = useState(false);
  const { read, known, fresh, rest, skipped, alone } = paper;
  const count = (['RR', 'SR', 'AR'] as const).filter((kind) => read[kind]).map((kind) => `${read[kind]} 个 ${kind}`).join('、');
  const shown = all ? skipped : skipped.slice(0, ROWS_SHOWN), left = skipped.length - shown.length;
  const board = use === 'import'
    ? fresh ? `看板已有其中 ${known} 个 SR、AR，${fresh} 个尚未引入` : '其中的 SR、AR 看板均已有'
    : [
      `可核对看板已有的 ${known} 个 SR、AR`,
      fresh && `${fresh} 个是已有需求下新增的`,
      rest && `${rest} 个尚未引入看板，本次不处理，可使用“从文件引入”`,
    ]
      .filter(Boolean)
      .join('；');
  return (<>
      <p>{sp(`读到 ${count}。${board}`)}</p>
      {use === 'import' && alone.length > 0 && (
        <p class="cap">
          {sp(`${alone.slice(0, 3).join('、')}${alone.length > 3 ? ` 等 ${alone.length} 个 RR` : ''} 在文件中没有下级 SR，不会引入。如需登记，可在提需求时填写 RR 号`)}
        </p>
      )}
      {skipped.length > 0 && (
        <C.Note tone="warn" title={sp(`${skipped.length} 行无法使用，其他行照常导入`)}>
          <ul>{shown.map((text) => <li key={text}>{sp(text)}</li>)}</ul>
          {left > 0 && <button type="button" class="go" onClick={() => setAll(true)}>{sp(`显示其余 ${left} 行`)}</button>}
        </C.Note>
      )}
    </>);
}

/** 点按钮选，或者拖进来。读的时候能取消；读不了的，原因写在这一格里 */
function FileIn({ use, paper, onRead }: { use: 'import' | 'refresh'; paper: Paper | null; onRead: (got: Pull | null) => void }) {
  const [reading, setReading] = useState('');
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const [over, setOver] = useState(false);
  const now = useRef<AbortController | null>(null);
  useEffect(() => {
    // 没拖准、掉在框外面的，浏览器会离开这一页去打开那个文件，填的就没了
    const hold = (event: Event) => event.preventDefault();
    addEventListener('dragover', hold);
    addEventListener('drop', hold);
    return () => {
      now.current?.abort();
      removeEventListener('dragover', hold);
      removeEventListener('drop', hold);
    };
  }, []);
  const read = async (file?: File) => {
    if (!file) return;
    now.current?.abort();
    const stop = now.current = new AbortController();
    setReading(file.name);
    setWrong(null);
    if (paper) onRead(null);
    try {
      const got = await pull.file(file, use, stop.signal);
      if (!stop.signal.aborted) onRead(got);
    } catch (error) {
      if (!stop.signal.aborted) setWrong({ text: lookTrouble(error).text, board: (error as Failed).details?.use === 'board' });
    }
    // 又选了一份的，由后面那一次收尾
    if (now.current === stop) setReading('');
  };
  return (
    <div
      class={cx('imp-pick', over && 'over')}
      onDragOver={() => setOver(true)}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        void read(event.dataTransfer?.files[0]);
      }}
    >
      <div class="r wrap">
        <span class="sp" aria-live="polite">
          {reading ? `正在读取 ${reading}…` : paper ? <b>{paper.name}</b> : '选择单据清单，或将文件拖到此处'}
        </span>
        {!reading && !paper && <BlankFile sm />}
        {reading
          ? <C.Btn sm onClick={() => now.current?.abort()}>取消读取</C.Btn>
          : (
            <label class={cx('btn sm', !paper && 'pri')}>
              <input
                type="file"
                class="vh"
                accept=".xlsx,.json"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = ''; // 改完同一个文件再选一次，也要有反应
                  void read(file);
                }}
              />
              {paper ? '重新选择' : '选择文件'}
            </label>
          )}
      </div>
      {wrong && (
        <C.Note tone="bad" title="无法读取此文件。" action={wrong.board && <C.Go href="#/settings/files">前往导入导出</C.Go>}>
          {sp(wrong.text)}
        </C.Note>
      )}
      {paper && !reading && <InFile paper={paper} use={use} />}
      {!paper && !reading && <p class="cap">每行一个 RR、SR 或 AR，“类型”和“编号”必填</p>}
    </div>
  );
}
/** 文件里写了、部件清单里没有的：一个个勾，旁边写名称相近的，写错字的看得出来 */
const NewComps = (f: Put, on: string[] = [], set: Ctx<unknown>['set'], comps: Paper['comps'] = []) => comps.length > 0 && f('newComps', {
  label: '部件清单中没有的部件',
  note: '勾选的加入部件清单。未勾选的，单据照常处理，仅保留部件名称',
  render: () => (
    <Part list={comps} rest="未勾选，不加入部件清单">
      {({ name, n, like }) => (
        <C.Check
          key={name}
          checked={on.includes(name)}
          onChange={() => set({ newComps: flip(on, name) })}
          label={name}
          sub={sp(`${n} 条单据使用${like.length ? `，名称相近的已有部件：${like.join('、')}` : ''}`)}
        />
      )}
    </Part>
  ),
});
/** 空白的单据清单。响应头里写不了中文文件名，由这里给 */
export const BlankFile = ({ sm }: { sm?: boolean }) => (
  <a class={cx('btn quiet', sm && 'sm')} href="api/v2/source/blank" download="单据清单.xlsx">下载空白清单</a>
);

/* ───── 勾要管的 SR、AR：每条写怎么查到的、看板上有没有、对上哪条任务 ───── */

interface PickCtx<V> { f: Put; v: V; set: Ctx<unknown>['set'] }

/** 一条 AR 对看板里的哪条任务。只有一条像的默认对上；几条都像的让人选；没有就另加一条 */
function ArTo<V extends Pick<Vals, 'bind'>>({ f, v, set, row, no }: PickCtx<V> & { row?: ArAsk; no: string }) {
  const list = row?.candidates ?? [];
  // 看板里没有像它的，不用说
  if (!row || !list.length) return null;
  // 都是同一条需求的，需求名不用每条再写一遍：“消息同步 · AndroidForB 开发”写“AndroidForB 开发”
  const { tasks, demands } = db(), owners = uniq(list.map(({ id }) => tasks[id].demandId));
  const prefix = owners.length === 1 && owners[0] ? demands[owners[0]].name : '';
  const short = ({ name }: Candidate) => (
    (prefix && name.startsWith(prefix) && name.slice(prefix.length).replace(/^\s*·\s*/, '').trim()) || name
  );
  const bind = v.bind ?? {}, cur = bind[no] || row.pick || '';
  // 几张 AR 是同一项工作的，可以都挂到一条任务上：不藏起来，写清已经选给了哪张
  const usedBy = (id: Id) => Object.keys(bind).filter((key) => key !== no && bind[key] === id);
  const twin = (one: Candidate) => list.filter(({ name }) => name === one.name).length > 1;
  return f(`bind.${no}`, {
    render: () => (
      <label>
        <span class="cap">{cur === 'new' ? '新建任务' : cur ? '关联已有任务' : sp(`${list.filter(({ also }) => !also).length} 项任务可能与其对应`)}</span>
        <C.Select
          sm
          aria-label={`${no} 对应的任务`}
          value={cur}
          hint="请选择"
          onChange={(to: To) => set({ bind: { ...bind, [no]: to } })}
          options={[
            ...list.map((one) => {
              const more = [twin(one) && (tasks[one.id].scope || one.text), one.also, usedBy(one.id).length && `本次已选给 ${usedBy(one.id).join('、')}`];
              return { v: one.id, label: `${short(one)}${more.some(Boolean) ? `（${more.filter(Boolean).join('，')}）` : ''}` };
            }),
            { v: 'new', label: '新建任务' },
          ]}
        />
      </label>
    ),
  });
}

/** DevOps 上共用的 SR，当场勾给哪几列用。rows 是能勾的列，还没有交付目标的保存时一起建 */
function Serve({ no, v, set, rows }: { no: string; v: Pick<Vals, 'serveTrains'>; set: PickCtx<unknown>['set']; rows: ServeRow[] }) {
  const [more, setMore] = useState(false);
  const cur = v.serveTrains?.[no] ?? [];
  // 先摆用着这个版本的几列
  const near = rows.filter(({ trainId, shiftText }) => shiftText || cur.includes(trainId)), list = more || !near.length ? rows : near;
  return (
    <div class="demand-to">
      <span class="mut">适用火车</span>
      <span class="r wrap">
        {!cur.length && <span class="t-warn">待选择</span>}
        {list.map(({ trainId, name, shiftText }) => (
          <button
            type="button"
            key={trainId}
            class="pick"
            aria-pressed={cur.includes(trainId)}
            onClick={() => set({ serveTrains: { ...v.serveTrains, [no]: flip(cur, trainId) } })}
          >
            {name}{shiftText && ` · ${shiftText}`}
          </button>
        ))}
        {list.length < rows.length && <button type="button" class="go" onClick={() => setMore(true)}>其他火车</button>}
      </span>
    </div>
  );
}

/** from：按部件版本查的，写是直接查到的还是补出来的；从文件来的不分 */
interface PickOpts<V> extends PickCtx<V>, Pick<Opts, 'ars' | 'serveOf'> { srs: SrRow[]; contents: Named[]; from?: '版本' | '文件'; /** 没筛过的那一份：去掉一个 SR，没显示出来的下级也一起去掉 */ every?: SrRow[] }
function PickSrs<V extends Vals>({ f, srs, v, set, contents, from, serveOf, ars, every = srs }: PickOpts<V>) {
  const on = v.manage;
  const tick = (nos: string[], yes: boolean) => set({ manage: yes ? uniq([...on, ...nos]) : on.filter((no) => !nos.includes(no)) });
  const arLine = (sr: SrRow, ar: ArRow) => {
    const yes = on.includes(ar.no);
    return (
      <div key={ar.no} class={cx('demand-ar1', !yes && 'off')}>
        <C.Check
          hide
          label={`将 ${ar.no} ${ar.name} 纳入管理`}
          checked={yes}
          disabled={ar.managed}
          onChange={(to: boolean) => tick(to ? [ar.no, sr.no] : [ar.no], to)}
        />
        <div class="sp">
          <div class="r wrap demand-g1">
            <C.Kind k="AR" />
            <span class="code">{ar.no}</span>
            <span>{ar.name}</span>
            {from && ar.versionText !== sr.versionText && <span class="cap">{ar.versionText}</span>}
          </div>
          <div class="cap">
            {`${ar.peopleText}　${ar.workText === '没写' ? '工作量未填写' : ar.workText}`}
            <span class="nw">（来自{from === '文件' ? '文件' : ' DevOps'}，仅供参考）</span>
          </div>
        </div>
        {yes && (
          ar.task ? <span class="demand-b"><span class="cap">已对应</span>{ar.task.name}</span>
            : ar.known && ar.managed ? <span class="demand-b cap">已纳入管理</span>
            : <div class="demand-b">{ArTo({ f, v, set, row: ars.find(({ no }) => no === ar.no), no: ar.no })}</div>
        )}
      </div>
    );
  };
  return (
    <div class="demand-pk">
      {srs.map((sr) => {
        const kids = sr.ars.map(({ no }) => no), content = v.content?.[sr.no];
        const some = on.includes(sr.no) || kids.some((no) => on.includes(no));
        const all = on.includes(sr.no) && kids.every((no) => on.includes(no));
        return (
          <div key={sr.no} class={cx('demand-sr', !some && 'off')}>
            <div class="demand-l">
              <C.Check
                hide
                label={`将 ${sr.no} ${sr.name} 纳入管理`}
                checked={all}
                some={some}
                disabled={sr.managed && sr.ars.every(({ managed }) => managed)}
                onChange={(to: boolean) => tick([sr.no, ...to ? kids : every.find(({ no }) => no === sr.no)!.ars.map(({ no }) => no)], to)}
              />
              <div class="sp">
                <div class="r wrap demand-g1">
                  <C.Kind k="SR" />
                  <span class="code">{sr.no}</span>
                  <b>{sr.name}</b>
                  {from === '版本' && <C.Hit hit={sr.basis === '直接命中' ? 'direct' : 'parent'} by={sr.versionText} />}
                  {sr.known && <C.Tag tone="line">看板已有</C.Tag>}
                  {sr.out && !some && <C.Tag tone="line">不计入本班次</C.Tag>}
                  {sr.newComp && <C.Tag tone="line" tip={from === '文件' ? '在上方勾选后加入部件清单' : '引入时自动添加到部件清单'}>新部件</C.Tag>}
                </div>
                <div class="cap">{`${sr.versionText}　${sr.shifts.length ? sr.shiftText : '未关联班次'}`}</div>
                {sr.stays && <div class="demand-to cmb-l">{`仍归“${sr.stays.name}”，交付内容和适用火车不变`}</div>}
                {sr.outWas && <div class="demand-to"><span class="t-warn">{sr.outWas}</span></div>}
                {sr.mismatch && <div class="cap">{sr.mismatch}</div>}
                {sr.arNote && <div class="cap demand-arn">{sr.arNote}</div>}
                {some && contents.length > 1 && !sr.content && !sr.stays && (
                  <label class="demand-to">
                    <span class="mut">所属交付内容</span>
                    <C.Select
                      sm
                      aria-label={`${sr.no} 的所属交付内容`}
                      value={content || ''}
                      onChange={(to: Id) => set({ content: { ...v.content, [sr.no]: to } })}
                      options={[
                        ...contents.map(({ id, name }) => ({ v: id, label: name })),
                        ...(content && !contents.some(({ id }) => id === content) ? [{ v: content, label: `新增内容“${content}”` }] : []),
                      ]}
                    />
                  </label>
                )}
                {some && serveOf[sr.no] && <Serve no={sr.no} v={v} set={set} rows={serveOf[sr.no]} />}
              </div>
            </div>
            {sr.ars.map((ar) => arLine(sr, ar))}
          </div>
        );
      })}
    </div>
  );
}

/** RR-9001 不从短横那里断行。用样式管，不往字里加看不见的字符，免得跟着号一起被复制走 */
const whole = (text: string) => sp(text).split(/([A-Za-z]+-\d+)/).map((part, at) => (at % 2 ? <span class="nw">{part}</span> : part));

/** 看板上有同名、还没有 RR 号的，或者 RR 号只差写法、分不清的：必须认一下，不替人选。都没有的默认新建，也能对到别的 */
const Same = ({ f, name, ask, near = [], why, other, no = '', field, value, onChange }: {
  f: Put;
  name: string;
  ask: Alike;
  near?: Near[];
  /** 为什么分不清 */
  why?: string;
  /** 查到的那条叫什么，没取得名称的不给 */
  other?: string;
  no?: string;
  field: string;
  value: To | undefined;
  onChange: (to: Id | 'new') => void;
}) => f(field, {
  quiet: !value,
  render: () => {
    const { need, same, others } = ask;
    if (!need && !near.length) return others.length > 0 && (
      <label class="demand-to">
        <span class="mut">关联需求</span>
        <C.Select
          sm
          aria-label={`“${name}”关联的需求`}
          value={value || 'new'}
          onChange={onChange}
          options={[{ v: 'new', label: '新建需求' }, ...others.map((one) => ({ v: one.id, label: `关联到“${one.name}”` }))]}
        />
      </label>
    );
    const ways = [
      ...near.map((one) => ({ v: one.id, label: `是，补充到“${one.name}”`, sub: one.to === one.rr ? `RR 号保持 ${one.rr}，待 DevOps 核实` : `RR 号改为 ${one.to}，已有计划和投入不变。合并后不能自动拆开` })),
      ...same.map((one) => ({ v: one.id, label: near.length ? `否，关联到同名需求“${one.name}”` : same.length > 1 ? `是，关联到“${one.name}”` : '是，关联到该需求', sub: one.text })),
      { v: 'new', label: '否，新建需求', sub: near.length && other ? `“${other}”与${near.map((one) => `“${one.name}”`).join('、')}分别管理` : '两条需求分别管理' },
    ];
    return (
      <div class="demand-same">
        <b>{whole(near.length ? nearAsk(no, near) : `看板中已有同名需求“${name}”，尚未关联 RR，请确认是否为同一需求`)}</b>
        {why && <p class="cap">{whole(why)}</p>}
        <div class="opts" role="radiogroup" aria-label="是否为同一需求">
          {ways.map((way) => (
            <label key={way.v} class="opt demand-o">
              <input type="radio" class="ck" name={field} checked={value === way.v} onChange={() => onChange(way.v)} />
              <span>{way.label}<span class="cap demand-sm">{way.sub}</span></span>
            </label>
          ))}
        </div>
      </div>
    );
  },
});

/** 需求的产品是谁。先不定也行，首页会有人来补 */
export const Owner = (f: Put, v: { byId?: Id | null }, set: Ctx<unknown>['set'], people?: Named[]) => (
  !!people?.length && f('byId', {
    kind: 'select',
    label: '产品负责人',
    note: '可暂不指定',
    value: v.byId || 'none',
    onChange: (to: Id) => set({ byId: to === 'none' ? null : to }),
    options: [{ v: 'none', label: '暂不指定' }, ...people.map(({ id, name }) => ({ v: id, label: name }))],
  })
);

/** 这几条，看板上是不是都有了 */
const allIn = ({ demand, srs }: Group) => !!demand && srs.every((sr) => sr.managed && sr.ars.every(({ managed }) => managed));
/** 早就在管的也勾着，不算这次引入的 */
const isNew = ({ manage }: Vals, { no, managed }: SrRow | ArRow) => manage.includes(no) && !managed;
const picked = (v: Vals, { srs }: Group) => srs.some((sr) => isNew(v, sr) || sr.ars.some((ar) => isNew(v, ar)));
const lackOf = (L: LookupVersions) => L.rrs.filter((group) => !allIn(group));
const anyNew = (v: Vals, L: LookupVersions) => lackOf(L).some((group) => picked(v, group));
const lone = (L: LookupVersions) => L.orphans.filter(({ known }) => !known);

/** 右边写清楚：新建几条、对上几条、带出谁 */
const pickImpact = (pv: Preview) => {
  const { impact, brief } = pv;
  return [
    ...(brief ? [{ title: '本次将引入什么', rows: brief.map(({ name, text }) => ({ name, note: text })) }] : []),
    ...lines(pv.changes), ...U.impactGroups(impact && { ...impact, targets: impact.targets.filter(({ isNew }) => !isNew) }),
  ];
};
const guide = '仅勾选的条目进入待办和排期。SE 指定负责组，组长核对工作量并分配人员。';

/* ───── 按 RR 引入、关联 RR ───── */

/** 大小写、空格、横线写得不一样的，由核心改成例子的写法。改了号，原来查的就不算了 */
const RrNo = (f: Put, v: RrVals, { set, pv, opts }: Ctx<RrOpts>, more = {}, reset: Partial<RrVals> = {}) => {
  // 还没查过，不标红
  const { lookup, caps } = opts, quiet = lookup ? !lookup.ok : !v.pullId && caps['看RR'];
  const wrong = !quiet && pv.errors.find(({ field }) => field === 'rrNo');
  f('rrNo', { render: () => null });
  return [
    f('rr', {
      label: 'RR 号',
      placeholder: rrExample(),
      ...more,
      value: v.rrNo,
      onChange: (rrNo: string) => set({ rrNo, pullId: null, manage: [], bind: {}, isNew: false, ...reset }),
    }),
    wrong && <div class="fd-e">{wrong.text}</div>,
  ];
};
const rrDone = (L: LookupRR | null) => !!L?.ok && L.srs.length > 0 && allIn({ demand: L.demand ?? null, srs: L.srs });
const rrImpact = (pv: Preview, _: RrVals, { opts }: Ctx<RrOpts>) => (
  // 没有可引入的，保存以后什么都不变：直接说清楚，不写“只改这一处”
  rrDone(opts.lookup)
    ? lines(['该 RR 的内容均已在看板中，本次无新增项'])
    : pickImpact(pv)
);
const askSame = (v: RrVals, { maybe, near }: RrOpts) => (!!maybe?.need || near.length > 0) && !v.demandId && !v.isNew;
/** 说不准、认了是同一条的 */
const sure = ({ demandId }: RrVals, { near }: RrOpts) => near.find(({ id }) => id === demandId);
/** 登记的是哪个号：查过的照查的那个 */
const noOf = ({ pullId, rrNo: typed }: RrVals) => (pullId && pull.get(pullId)?.args.no) || rrNo(typed).no;
/** 没查到内容，又不是对到看板上已有的：只登记一个编号 */
const only = (demandId: Id | null | undefined, { lookup: L, caps }: RrOpts) => !demandId && !L?.demand && (L ? !L.ok : !caps['看RR']);
// 没填号，主按钮灰着；平台连不上，主按钮是再试一次
const rrMain = (type: 'demand.bindRR' | 'import.rr') => (v: RrVals, ctx: Ctx<RrOpts>): Main | null => {
  const { opts } = ctx,
    L = opts.lookup,
    onClick = () => void look(type, v, ctx),
    bring = type === 'import.rr',
    named = !!(v.name ?? '').trim();
  if (askSame(v, opts)) return { label: '还有 1 项待选择', off: '请先确认是否为同一需求' };
  if (!(v.rrNo ?? '').trim()) return { label: opts.caps['看RR'] ? '查询' : '登记', off: `请先填写 RR 号，例如 ${rrExample()}` };
  if (!L && opts.caps['看RR']) return { label: '查询', onClick };
  if (!bring && opts.near.length && !v.isNew) return { off: '请先确认不是同一需求' };
  // 认了是同一条的，查没查到都改号
  if (bring && sure(v, opts)) return null;
  if (bring && L && !L.ok && L.result === '没连上' && !v.name) return { label: '重试', onClick };
  if (bring && only(v.demandId, opts) && !named) return { label: '仅登记 RR 号', off: '请先填写需求名称' };
  return rrDone(L) ? { label: '无新增项', off: '该 RR 的内容均已在看板中' } : null;
};
const wideRr = (_: RrVals, { opts: { lookup } }: Ctx<RrOpts>) => !!lookup?.ok && lookup.srs.length > 0;
const rrRows = (f: Put, v: RrVals, { opts, set }: Ctx<RrOpts>, label: string) => {
  const { lookup: L, ars, contents, serveOf } = opts;
  return !!L?.ok
    && L.srs.length > 0
    && f('manage', {
      label,
      note: guide,
      render: () => PickSrs({ f, v, set, srs: L.srs, ars, contents, serveOf }),
    });
};
const left = ({ toPick }: Preview): string => (toPick?.n ? toPick.text : '');

U.form('demand.bindRR', {
  wide: wideRr,
  liveOpts: true,
  main: rrMain('demand.bindRR'),
  after: goSplit,
  submit: (v: RrVals, { pv, opts }: Ctx<RrOpts>) => {
    took = [noOf(v)];
    return left(pv) || sp(`${only(null, opts) ? '登记并' : ''}关联 ${took[0]}`);
  },
  wait: '填写 RR 号并完成选择后，将在此显示关联和新增的任务。',
  impact: rrImpact,
  body: (f: Put, v: RrVals, ctx: Ctx<RrOpts>) => [
    RrNo(f, v, ctx),
    <Got type="demand.bindRR" v={v} ctx={ctx} told={!!ctx.opts.lookup} />,
    <Look L={ctx.opts.lookup} />,
    ctx.opts.near.length > 0 && f('isNew', { kind: 'check', quiet: !v.isNew, text: whole(`确认 ${noOf(v)} 与${nearText(ctx.opts.near)} 不是同一需求`), sub: whole(`${ctx.opts.nearWhy ? `${ctx.opts.nearWhy}。` : ''}两个 RR 号只差写法。如为同一需求，无需关联`) }),
    rrRows(f, v, ctx, '与看板任务对应'),
  ],
});

U.form('import.rr', {
  // 带着 RR 号进来的，打开就查，不用再点一次
  first: (v: RrVals, ctx: Ctx<RrOpts>) => (v.rrNo ?? '').trim() && !v.pullId && look('import.rr', v, ctx),
  wide: wideRr,
  liveOpts: true,
  wait: '填写 RR 号并完成选择后，将在此显示新增的需求、任务和相关人员。',
  impact: rrImpact,
  after: goSplit,
  main: rrMain('import.rr'),
  submit: (v: RrVals, { opts, pv }: Ctx<RrOpts>) => {
    took = [noOf(v)];
    const same = sure(v, opts);
    return left(pv) ? left(pv)
      : askSame(v, opts) ? '还有 1 项待选择'
      : only(v.demandId, opts) ? '仅登记 RR 号'
      : same && !opts.lookup?.ok ? (same.to === same.rr ? '确认为同一需求' : '更新 RR 号')
      : opts.lookup?.demand ? '补充引入'
      : v.demandId ? (only(null, opts) ? '登记并关联' : '引入并关联')
      : '引入';
  },
  body: (f: Put, v: RrVals, ctx: Ctx<RrOpts>) => {
    const { opts, set } = ctx, { lookup: L, near, maybe, plans = [] } = opts, known = L?.demand;
    const link = (to: Id | 'new') => {
      const demandId = to === 'new' ? null : to;
      set({
        ...again('import.rr', { rrNo: v.rrNo, pullId: v.pullId, demandId }),
        demandId,
        isNew: !demandId,
        name: v.name,
        byId: v.byId,
      });
    };
    return [
      RrNo(f, v, ctx, { note: '将获取该 RR 下的 SR 和 AR' }, { demandId: null }),   // 关联 RR 的 demandId 是要关联的那条，不能清
      <Got type="import.rr" v={v} ctx={ctx} told={!!L} />,
      <Look L={L} />,
      known && <p class="demand-look mut">看板中已有“{known.name}”，仅补充缺少的内容，不会重复创建。</p>,
      (L || near.length > 0)
        && !known
        && (near.length > 0 || maybe || plans.length > 0)
        && Same({
          f,
          name: L?.rr?.name ?? v.rrNo,
          near,
          why: opts.nearWhy,
          other: L?.rr && L.rr.name !== L.rr.no ? L.rr.name : undefined,
          no: noOf(v),
          field: 'demandId',
          ask: maybe ?? { need: false, same: [], others: plans },
          value: v.demandId || (v.isNew ? 'new' : null),
          onChange: link,
        }),
      only(v.demandId, opts) && (v.isNew || !near.length) && f('name', { label: '需求名称', note: '未取得内容时，可先登记 RR 号' }),
      L && !known && !v.demandId && Owner(f, v, set, opts.people),
      rrRows(f, v, ctx, '纳入管理的条目'),
    ];
  },
});

/* ───── 按部件版本引入、从文件引入 ───── */

const verImpact = (pv: Preview, v: VerVals, { opts: { lookup: L } }: Ctx<VerOpts>) => (
  !L?.ok || anyNew(v, L) || lone(L).length
    ? pickImpact(pv)
    : lines([lackOf(L).length ? '勾选要引入的条目后，将在此显示新增的需求、任务和相关人员' : `${v.file ? '文件中' : '本次查询'}没有待引入的条目`])
);
/** 结论只说看到的。平台说取全了，才说都有了 */
const endOf = (v: VerVals, L: LookupVersions, n: number, fresh?: number) => {
  if (!L.rrs.length) return L.line;
  const lack = lackOf(L).filter(({ here }) => here).length, up = lone(L).length, rest = up ? `；另有 ${up} 条上级待核实` : '';
  if (v.file) {
    const some = fresh ? `文件中有 ${lack} 条需求未引入或未完整引入` : `没有新增的单据，${lack} 条需求下有单据未纳入管理`;
    return `${lack ? some : '文件中的单据均已在看板中'}${rest}`;
  }
  const from = `${v.shiftId ? '该班次使用的' : '所选'} ${n} 个部件版本`;
  if (lack) return `${from}中，有 ${lack} 条需求未引入或未完整引入${rest}`;
  return `${from}${L.result === '取全了' ? '的 DevOps 单据均' : '，本次查得的单据均'}已在看板中${rest}`;
};

/** 认出多少条 RR：登记过的、能新增的、要人认的。登记过的，下级不一定都有 */
const seenOf = (groups: RrGroup[], ask: (group: RrGroup) => boolean) => {
  const old = groups.filter(({ demand }) => demand), hold = groups.filter((group) => !group.demand && ask(group)).length, some = old.filter((group) => !allIn(group)).length;
  const fresh = groups.length - old.length - hold;
  return `已识别 ${groups.length} 条 RR：${[old.length && `${old.length} 条已登记`, fresh && `${fresh} 条可新增`, hold && `${hold} 条待确认`].filter(Boolean).join('，')}${
    some ? `。已登记的需求中，${some} 条仍有未引入的下级单据` : ''}`;
};

/** 查哪几个部件版本：一行一个，能去掉。要加别的，先搜部件，再写版本；看板没有的版本号照样能查 */
function Vers({ ids, refs, onChange }: { ids: Id[]; refs: Typed[]; onChange: (to: { versionIds: Id[]; refs: Typed[] }) => void }) {
  const [part, setPart] = useState<Id | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // 选了部件，接着写版本
  useEffect(() => {
    if (part) box.current?.querySelector<HTMLInputElement>('.vpk input')?.focus();
  }, [part]);
  const { components, versions } = db();
  const remove = (label: string, onClick: () => void) => <C.IconBtn icon="x" label={label} sm onClick={onClick} />;
  const add = ({ versionId, no }: { versionId?: Id | null; no?: string | null }) => {
    if (!part) return;
    if (versionId) onChange({ versionIds: uniq([...ids, versionId]), refs });
    else if (!no) return;
    else onChange({ versionIds: ids, refs: [...refs, { componentId: part, compText: components[part].name, no }] });
    setPart(null);
  };
  return (
    <div class="demand-vl" ref={box}>
      {ids.map((id) => (
        <div key={id}>
          <C.Part versionId={id} />
          <C.TwinNote versionId={id} />
          <span class="sp" />
          {remove(`移除 ${versions[id].no}`, () => onChange({ versionIds: ids.filter((one) => one !== id), refs }))}
        </div>
      ))}
      {refs.map((ref) => {
        const name = ref.compText || (ref.componentId && components[ref.componentId]?.name) || '';
        return (
          <div key={`${name}${ref.no}`}>
            <C.Part id={ref.componentId} name={name} no={ref.no} />
            <span class="cap">按输入的版本号查询</span>
            <span class="sp" />
            {remove(`移除 ${name} ${ref.no}`, () => onChange({ versionIds: ids, refs: refs.filter((one) => one !== ref) }))}
          </div>
        );
      })}
      <div class="add">
        {part
          ? (
            <>
              <b class="cut">{components[part].name}</b>
              <C.VersionPick real componentId={part} value={{}} onChange={add} />
              {remove('更换部件', () => setPart(null))}
            </>
          )
          : <C.PartPick onPick={setPart} placeholder={ids.length + refs.length ? '添加其他部件' : '搜索部件名称，例如 Cloud'} />}
      </div>
    </div>
  );
}

const STEP = 20;
/** 一份文件能有上百条需求，一次全画会卡：先画前面的，还要人选的总是画出来。rest 说没画出来的会怎样 */
function Part<T>({ list, must, rest, children }: {
  list: T[];
  must?: (one: T) => boolean;
  rest: string;
  children: (one: T) => ComponentChildren;
}) {
  const [n, setN] = useState(STEP);
  const shown = list.filter((one, index) => index < n || must?.(one)), left = list.length - shown.length;
  return (<>
      {shown.map(children)}
      {left > 0 && (
        <p class="r wrap">
          <C.Btn sm onClick={() => setN(n + STEP)}>{sp(`再显示 ${Math.min(left, STEP)} 条`)}</C.Btn>
          <span class="cap">{sp(`其余 ${left} 条未显示，${rest}`)}</span>
        </p>
      )}
    </>);
}

/** 按部件版本查到的几类，先后就是显示的顺序。bulk：全选时算不算它 */
type Kind = 'fresh' | 'share' | 'odd' | 'away' | 'out' | 'had';
const KINDS: { k: Kind; name: string; note: string; bulk?: boolean }[] = [
  { k: 'fresh', name: '待引入', note: '仅用于该班次所在火车', bulk: true },
  { k: 'share', name: '多列火车共用', note: '部件版本同时用于其他火车，请核对适用火车', bulk: true },
  { k: 'odd', name: '待核实', note: '归属或版本与看板不一致，或有同名需求', bulk: true },
  { k: 'away', name: '不属于该班次', note: '默认不引入，如需引入请勾选' },
  { k: 'out', name: '不计入本班次', note: '勾选后可重新引入，也可恢复为待定' },
  { k: 'had', name: '看板已有', note: '不需要处理' },
];
const kindOf = (group: RrGroup, outs: readonly string[], need: boolean): Kind => {
  const { srs, here } = group;
  if (allIn(group)) return 'had';
  if (!here) return 'away';
  if (srs.every(({ no, managed }) => managed || outs.includes(no)) && srs.some(({ no }) => outs.includes(no))) return 'out';
  if (need || srs.some(({ stays, mismatch, outWas }) => stays || mismatch || outWas)) return 'odd';
  const trains = ({ shifts }: SrRow) => uniq(shifts.flatMap(({ id }) => db().shifts[id]?.trainId ?? []));
  return srs.some((sr) => trains(sr).length > 1) ? 'share' : 'fresh';
};
interface Group1 { group: RrGroup; k: Kind; rows: SrRow[]; rest: SrRow[] }
const docsOf = (srs: readonly SrRow[]) => srs.flatMap((sr) => [sr, ...sr.ars]);
const freeOf = (srs: readonly SrRow[]) => docsOf(srs).filter(({ managed }) => !managed).map(({ no }) => no);
/** 筛出了哪几条、每条里哪几张单据；勾了的有哪些不在里面、说没说过仍要引入。筛选条、主按钮和提交用同一份 */
const poolOf = (v: VerVals, groups: RrGroup[], asks: Record<string, Alike>) => {
  const { text = '', part = '', kind = '', keep = [] } = v.find ?? {}, on = new Set(v.manage);
  const all = groups.map((group): Group1 => ({ group, k: kindOf(group, v.outs ?? [], !!asks[group.no]?.need), ...narrow(group, { text, part }) }));
  const hit = all.filter(({ group, k, rows }) => rows.length > 0 && (!kind || k === kind || (kind === 'on' && picked(v, group)))), inside = new Set(hit.flatMap(({ rows }) => docsOf(rows)).map(({ no }) => no));
  const mine = freeOf(groups.flatMap(({ srs }) => srs)).filter((no) => on.has(no)), out = mine.filter((no) => !inside.has(no));
  return { all, hit, mine, out, on: !!(text.trim() || part || kind), ask: out.filter((no) => !keep.includes(no)).length };
};
/** 同一条 RR 里没筛进来的几张：平时收着，写清是谁的、勾了几张。要的另外勾，或者整条都要 */
const Others = ({ rest, v, part, onAll, children }: { rest: SrRow[]; v: VerVals; part?: string; onAll: () => void; children: ComponentChildren }) => {
  const [open, setOpen] = useState(false), docs = docsOf(rest), free = freeOf(rest), some = free.filter((no) => v.manage.includes(no)).length, names = uniq(docs.map(({ component }) => component)).filter((one) => one && one !== part);
  return (<div class="demand-rest">
    <p class="r wrap">
      <span class="cap">{sp(`本需求另有 ${rest.length} 个 SR 下的单据不在筛选结果中${names.length ? `，部件：${say.join(names, 3)}` : ''}。${!free.length ? '均已在看板中' : some ? `其中已选 ${some} 个` : '未选择，不会引入'}`)}</span>
      <button type="button" class="go" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '查看'}{icon('down', 12)}</button>
      {some < free.length && <button type="button" class="go" onClick={onAll}>选择整条需求的全部单据</button>}
    </p>
    {open && children}
  </div>);
};
/** 先筛再选：搜单号或名称、按部件、按状态。勾的、筛的都存在表单里；“本页”只动显示出来的，“全部匹配”连没显示的一起。
 * 按部件筛的，只勾那个部件的单据，同一条 RR 里别的部件的收在旁边 */
function Pool({ groups, v, set, asks, must, mine, card }: {
  groups: RrGroup[];
  v: VerVals;
  set: Ctx<unknown>['set'];
  asks: Record<string, Alike>;
  must: (group: RrGroup) => boolean;
  mine: boolean;
  card: (one: Group1) => ComponentChildren;
}) {
  const [had, setHad] = useState(false), find = v.find ?? {}, { text = '', part = '', kind = '' } = find, outs = v.outs ?? [], word = text.trim();
  const { all, hit, out, ask, on: narrowed, mine: chosen } = poolOf(v, groups, asks), put = (to: Find) => set({ find: { ...find, ...to } });
  const parts = uniq(docsOf(groups.flatMap(({ srs }) => srs)).map(({ component }) => component)).filter(Boolean).sort();
  // 看板已有的平时收着，筛到它才摊开
  const open = KINDS.flatMap(({ k }) => (k === 'had' && !had && kind !== 'had' && !word ? [] : hit.filter((one) => one.k === k)));
  // 要先定的排在前头，不会藏在后面几页
  const { rows: shown, pager } = U.usePages('import.pool', [...open.filter((one) => must(one.group)), ...open.filter((one) => !must(one.group))], '条需求', { by: JSON.stringify([word, part, kind, groups.length]) });
  // 不带筛选全选时，不属于该班次的、不计入的不跟着勾；筛到那一类再选就算
  const nosOf = (list: Group1[]) => list.filter(({ k }) => k !== 'had' && (kind === k || KINDS.some((one) => one.k === k && one.bulk))).flatMap(({ rows }) => freeOf(rows));
  const page = nosOf(shown), whole = nosOf(hit), on = new Set(v.manage);
  const tick = (nos: string[], yes: boolean) => set({
    manage: yes ? uniq([...v.manage, ...nos]) : v.manage.filter((no) => !nos.includes(no)),
    ...(yes && v.outs ? { outs: v.outs.filter((no) => !nos.includes(no)) } : {}),
  });
  /** 筛进来的 SR，照没筛过的样子 */
  const full = ({ group, rows }: Group1) => group.srs.filter(({ no }) => rows.some((one) => one.no === no));
  // 一个都没勾的 SR 才能说不计入；同一条需求里勾了的不动
  const rest = hit.filter(({ k }) => k !== 'had' && k !== 'away').flatMap((one) => (
    full(one).filter((sr) => !sr.managed && !on.has(sr.no) && !sr.ars.some(({ no }) => on.has(no)) && !outs.includes(sr.no)).map(({ no }) => no)
  ));
  const many = groups.length > 5;
  const Bulk = ({ label, nos }: { label: string; nos: string[] }) => {
    const some = nos.filter((no) => on.has(no)).length;
    return nos.length > 0 && <C.Check label={label} checked={some === nos.length} some={some > 0} onChange={(yes) => tick(nos, yes)} />;
  };
  return (
    <div>
      {(many || parts.length > 1) && (
        <div class="r wrap demand-gap">
          {many && (
            <input
              class="in sm" type="search" style={{ width: '190px' }} aria-label="搜索单据" placeholder="RR、SR、AR 号或名称"
              value={text} onInput={(event) => put({ text: event.currentTarget.value })}
            />
          )}
          {parts.length > 1 && (
            <span style={{ width: '136px' }}>
              <C.Select sm aria-label="按部件筛选" value={part || 'all'} onChange={(to: string) => put({ part: to === 'all' ? '' : to })}
                options={[{ v: 'all', label: '全部部件' }, ...parts.map((one) => ({ v: one, label: one }))]} />
            </span>
          )}
          {many && (
            <span style={{ width: '136px' }}>
              <C.Select sm aria-label="按状态筛选" value={kind || 'all'} onChange={(to: string) => put({ kind: to === 'all' ? '' : to as Kind })}
                options={[{ v: 'all', label: `全部状态（${groups.length}）` }, ...KINDS.flatMap(({ k, name }) => {
                  const m = all.filter((one) => one.k === k).length;
                  return m ? [{ v: k, label: `${name}（${m}）` }] : [];
                }), ...chosen.length ? [{ v: 'on', label: `已选（${tally(groups, chosen)[0]}）` }] : []]} />
            </span>
          )}
          {narrowed && <C.Btn sm quiet onClick={() => put({ text: '', part: '', kind: '' })}>清除筛选</C.Btn>}
        </div>
      )}
      {(chosen.length > 0 || whole.length > 0) && (
        <p class="cap demand-gap" role="status">{chosen.length ? sp(`已选 ${plural(...tally(groups, chosen))}${out.length && narrowed && !ask ? `，含筛选以外的 ${out.length} 个单据` : ''}`) : '尚未选择单据'}
          {out.length > 0 && narrowed && !ask && <> <button type="button" class="go" onClick={() => tick(out, false)}>只保留当前匹配</button></>}</p>
      )}
      {ask > 0 && (
        <C.Note tone="warn"
          title={sp(`已选的 ${chosen.length} 个单据中，有 ${out.length} 个不在当前筛选结果中`)}
          action={<><C.Btn sm onClick={() => tick(out, false)}>只保留当前匹配</C.Btn><C.Btn sm quiet onClick={() => put({ keep: uniq([...find.keep ?? [], ...out]) })}>保留全部已选</C.Btn></>}
        >{sp(`${say.join(out, 4)}。请选择是否一并引入`)}</C.Note>
      )}
      {(whole.length > 0 || rest.length > 0) && (many || mine || narrowed) && (
        <div class="r wrap demand-gap">
          {many && whole.length > page.length && <Bulk label="选择本页" nos={page} />}
          {(many || narrowed) && <Bulk label={sp(`${narrowed ? '选择全部匹配的' : '选择全部'} ${plural(...tally(groups, whole))}`)} nos={whole} />}
          <span class="sp" />
          {mine && v.outs && rest.length > 0 && (
            <C.Btn sm onClick={() => set({ outs: uniq([...outs, ...rest]) })}>{sp(`未勾选的 ${rest.length} 个 SR 不计入本班次`)}</C.Btn>
          )}
        </div>
      )}
      {!hit.length && <p class="mut">没有符合条件的单据</p>}
      {KINDS.map(({ k, name, note }) => {
        const list = shown.filter((one) => one.k === k);
        return list.length > 0 && (
          <section key={k} class="demand-away">
            <h4><span>{sp(`${name} ${hit.filter((one) => one.k === k).length} 条`)}</span><span class="cap">{note}</span></h4>
            {list.map((one) => (
              <div key={one.group.no}>
                {card(one)}
                {mine && v.outs && k === 'out' && (
                  <C.Btn sm onClick={() => set({ outs: outs.filter((no) => !one.rows.some((sr) => sr.no === no)) })}>恢复为待定</C.Btn>
                )}
              </div>
            ))}
          </section>
        );
      })}
      {pager && <div class="pool-p">{pager}</div>}
      {!kind && !word && hit.some(({ k }) => k === 'had') && (
        <button type="button" class="go demand-gap" aria-expanded={had} onClick={() => setHad(!had)}>
          {had ? '收起看板已有需求' : sp(`看板已有需求 ${hit.filter(({ k }) => k === 'had').length} 条`)}
          {icon('down', 12)}
        </button>
      )}
    </div>
  );
}

U.form('import.version', {
  first: (v: VerVals, ctx: Ctx<VerOpts>) => ctx.payload.now && look('import.version', v, ctx),
  wide: true,
  liveOpts: true,
  after: goSplit,
  submit: (v: VerVals, { pv, opts: { lookup: L } }: Ctx<VerOpts>) => {
    took = L?.ok ? L.rrs.filter((group) => picked(v, group)).map(({ no }) => no) : [];
    return left(pv) || (
      L?.ok && !anyNew(v, L) && !pv.changes.some((text) => /带出|新增/.test(text)) ? (v.file ? '记录上级待核实的单据' : '记录查询结果')
        : L?.ok && anyNew(v, L) ? `引入 ${plural(...tally(L.rrs.filter(({ no }) => !pv.held?.includes(no)), v.manage))}` : '引入所选项'
    );
  },
  main: (v: VerVals, ctx: Ctx<VerOpts>): Main | null => {
    const L = ctx.opts.lookup, label = '引入所选项';
    if (!L?.ok) {
      if (v.file) return { label, off: L ? L.reason : '请先选择文件' };
      const some = v.shiftId || v.versionIds.length || v.refs.length;
      return { label: L ? '重新查询' : '查询', off: some ? null : '请先选择班次或部件版本', onClick: () => void look('import.version', v, ctx) };
    }
    const pool = poolOf(v, L.rrs, ctx.opts.match);
    if (pool.ask) return { label, off: `请先确认是否引入筛选以外的 ${pool.out.length} 个单据` };
    if (pool.on && !pool.hit.length && pool.mine.length) return { label, off: '当前筛选没有匹配的单据，请先清除筛选' };
    if (anyNew(v, L) || lone(L).length) return null;
    if (lackOf(L).length) return { label, off: '请至少勾选一条未引入的条目' };
    const none = v.file ? L.line : '本次未查到这些版本的单据';
    return { label: '无新增项', off: L.rrs.length ? `${v.file ? '文件中的' : '本次查得的'}单据均已在看板中` : none };
  },
  wait: '完成查询或选择文件后，将在此显示新增的需求、任务和相关人员。',
  impact: verImpact,
  body: (f: Put, v: VerVals, ctx: Ctx<VerOpts>) => {
    const { opts } = ctx, { lookup: L, match: asks, file } = opts, match = v.match;
    // 说过保留的，只对一直勾着的算数：在哪取消的都一样，再勾回来、又不在筛选结果里的，要重新确认
    const set: typeof ctx.set = (to) => {
      const on = to.manage && new Set(to.manage as string[]), find = ('find' in to ? to.find : v.find) as Find | undefined;
      ctx.set(on && find?.keep ? { ...to, find: { ...find, keep: find.keep.filter((no) => on.has(no)) } } : to);
    };
    const groups = L?.ok ? L.rrs : [], todo = groups.filter((group) => !allIn(group) && group.here);
    const linked = ({ no, demand }: RrGroup) => (demand ? demand.id : match[no] && match[no] !== 'new' ? match[no] : null);
    const askFirst = ({ no }: RrGroup) => !!asks[no]?.need && !match[no];
    // 还有要人选的：是不是同一条需求，或者对哪条任务
    const open = new Set(opts.ars.filter(({ no, pick }) => !pick && !v.bind[no]).map(({ no }) => no));
    const unsure = (group: RrGroup) => askFirst(group) || group.srs.some(({ ars }) => ars.some(({ no }) => open.has(no)));
    // 认了是哪一条，任务对应跟着重算；勾过的留着
    const same = (no: string, to: To) => {
      const next = { ...match, [no]: to }, { file: fromFile, shiftId, versionIds, refs, pullId } = v;
      const { bind, content, serveTrains } = again('import.version', { file: fromFile, shiftId, versionIds, refs, pullId, match: next });
      set({ match: next, bind, content, serveTrains });
    };
    const card = ({ group, rows, rest }: Group1) => {
      const { no, name, demand, here, srs } = group, id = linked(group), ask = asks[no];
      // 勾回来的，就不再是不计入。在“没筛进来的”那边勾的，是明确要的，不再问
      const pick = (some: SrRow[], outside = false) => PickSrs({
        f, v, srs: some, every: srs,
        set: (to) => {
          const on = to.manage as string[] | undefined;
          set({
            ...to,
            ...(on && v.outs ? { outs: v.outs.filter((one) => !on.includes(one)) } : {}),
            ...(on && outside ? { find: { ...v.find, keep: uniq([...v.find?.keep ?? [], ...on.filter((one) => !v.manage.includes(one))]) } } : {}),
          });
        },
        ars: opts.ars,
        contents: id ? query.options('contents', id) : [],
        from: v.file ? '文件' : '版本',
        serveOf: opts.serveOf,
      });
      const whole = () => {
        const nos = freeOf(srs);
        set({ manage: uniq([...v.manage, ...nos]), find: { ...v.find, keep: uniq([...v.find?.keep ?? [], ...nos]) }, ...(v.outs ? { outs: v.outs.filter((one) => !nos.includes(one)) } : {}) });
      };
      return (
        <section key={no} class="demand-rrg">
          <h4>
            <C.Kind k="RR" />
            <span class="code">{no}</span>
            <span>{name}</span>
            <span class="cap">
              {demand ? sp(`看板已有${demand.where ? `，${demand.where}` : ''}${here ? '' : '，不属于该班次'}`)
                : id ? `关联到“${db().demands[id].name}”，已有计划和投入保留`
                : askFirst(group) ? ''
                : '将新建需求'}
            </span>
          </h4>
          {ask && Same({ f, name, ask, field: `match.${no}`, value: match[no], onChange: (to) => same(no, to) })}
          {unsure(group) && picked(v, group) && <p class="cap">确认前不会引入，不影响其他需求</p>}
          {!askFirst(group) && pick(rows)}
          {!askFirst(group) && rest.length > 0 && <Others rest={rest} v={v} part={v.find?.part} onAll={whole}>{pick(rest, true)}</Others>}
        </section>
      );
    };
    return [
      v.file
        ? f('pullId', {
          label: '单据清单',
          note: '.xlsx 或 .json，一次最多 5000 行',
          render: () => (
            <FileIn
              use="import"
              paper={file}
              onRead={(got) => {
                const pullId = got?.id ?? null;
                set({ ...again('import.version', { file: true, pullId, byId: v.byId }), pullId, find: undefined });
              }}
            />
          ),
        })
        : byVersion(f, v, ctx),
      v.file && NewComps(f, v.newComps, set, file?.comps),
      L && !L.ok && <Look L={L} />,
      L?.ok && (
        <div class={cx('demand-end', (todo.length || !groups.length) && 'some')}>
          {icon(todo.length ? 'plus' : groups.length ? 'check' : 'search', 16, 2)}
          <div>
            <b>{sp(endOf(v, L, partsOf(v).length + v.refs.length, ctx.opts.file?.fresh))}</b>
            {groups.length > 0 && <p>{sp(seenOf(groups, askFirst))}</p>}
            {!v.file && groups.length > 0 && <p class="cap">{lone(L).length ? L.line.replace(/，\s*\d+\s*条上级待核实/, '') : L.line}</p>}
            {!v.file && <p class="cap">未填写版本的 SR 无法按版本查询，请按 RR 引入</p>}
          </div>
        </div>
      ),
      !groups.length && void f('manage', { render: () => null }), // 没查到的，右边不写“请至少勾选一条”
      groups.length > 0 && f('manage', {
        label: todo.length ? '可引入的需求' : null,
        note: todo.length ? guide : null,
        render: () => (
          <div>
            <Pool
              groups={groups} v={v} set={set} mine={opts.mine} must={unsure} asks={asks}
              card={(one) => <div key={one.group.no}>{!one.group.here && one.group.hereText && <p class="cap">{one.group.hereText}</p>}{card(one)}</div>}
            />
            {todo.some((group) => !linked(group)) && Owner(f, v, set, opts.people)}
          </div>
        ),
      }),
      todo.length > 0 && opts.mine && !opts.plan && f('keepPlan', {
        kind: 'check',
        text: '确认这批内容属于本班次的原计划',
        sub: v.keepPlan ? '引入后直接排入本班次' : '不勾选时，新增内容待评估，计划另行确认',
      }),
      !!L?.ok && L.orphans.length > 0 && (
        <section class="demand-rrg demand-lost">
          <h4><span>上级待核实的单据</span><span class="cap">保存后保留记录，之后可关联到需求</span></h4>
          <Part list={L.orphans} rest="保存后同样保留记录">
            {(one) => (
              <div key={one.no} class="demand-ar1 off">
                <span style={{ width: '16px' }} />
                <div class="sp">
                  <div class="r"><C.Kind k={one.kind} /><span class="code">{one.no}</span>{one.name}</div>
                  <div class="cap">{one.text}</div>
                  {one.kind === 'SR' && one.arNote && <div class="cap">{one.arNote}</div>}
                </div>
              </div>
            )}
          </Part>
        </section>
      ),
    ];
  },
});
const partsOf = ({ versionIds, shiftId }: VerVals): Id[] => (versionIds.length ? versionIds : shiftId ? ver.of(db().shifts[shiftId]) : []);
/** 按哪几个部件版本查：选一班，或者自己加 */
const byVersion = (f: Put, v: VerVals, ctx: Ctx<VerOpts>) => {
  const parts = partsOf(v), shifts: Named[] = query.options('shifts').filter(({ id }: Named) => ver.of(db().shifts[id]).length);
  const use = (to: Partial<VerVals>) => (ctx.set({
    shiftId: null,
    versionIds: [],
    refs: v.refs,
    ...to,
    pullId: null,
    manage: [],
    bind: {},
    match: {},
    find: undefined
  }));
  f('versionIds', { render: () => null }); // 还没查过，不标红
  return [
    f('shiftId', {
      kind: 'select',
      label: '按班次查询',
      note: '使用该班次关联的部件版本',
      value: v.shiftId || 'none',
      onChange: (to: Id) => use(to === 'none' ? {} : { shiftId: to }),
      options: [{ v: 'none', label: '不按班次，手动选择部件版本' }, ...shifts.map(({ id, name }) => ({ v: id, label: name }))],
    }),
    f('vers', {
      label: '部件版本',
      note: v.shiftId ? '已填入该班次使用的版本' : '',
      render: () => (
        <Vers
          ids={parts}
          refs={v.refs}
          onChange={(to) => use({ shiftId: to.versionIds.join() === parts.join() ? v.shiftId : null, ...to })}
        />
      ),
    }),
    <Got type="import.version" v={v} ctx={ctx} told={!!ctx.opts.lookup} />,
  ];
};

/* ───── 刷新、用文件核对 ───── */

interface FreshVals { scope: string; id: string | null; pullId: Id | null; newComps?: string[] }
interface FreshOpts {
  pull: { result: Result; seen: number } | null;
  last: { more?: boolean; on: string } | null;
  file?: Paper | null;
}
U.form('source.refresh', {
  list: true,
  liveOpts: true,
  wait: '取得数据后，将在此显示变化。',
  impact: (pv: Preview, v: FreshVals, { opts }: Ctx<FreshOpts>) => (
    v.scope === 'file' ? lines([pv.title, ...pv.changes])
      : opts.pull?.result === '没连上' ? lines(['将记录本次连接失败，看板数据不变'])
      : lines(pv.changes.length ? pv.changes : [pv.title])
  ),
  main: ({ scope, id }: FreshVals, ctx: Ctx<FreshOpts>): Main | null => {
    const { pull: got, last, file } = ctx.opts;
    if (scope === 'file') return file ? null : { label: '更新看板', off: '请先选择文件' };
    if (got) return null;
    const resume = !!last?.more && last.on === store.today();
    return {
      label: query.source().fail ? '重试' : resume ? '继续获取' : '从 DevOps 获取',
      onClick: async () => {
        const now = await ctx.query((stop) => pull.refresh({ scope, id: id ?? undefined }, resume, stop));
        if (now) ctx.set({ pullId: now.id });
      },
    };
  },
  submit: (_: FreshVals, { opts }: Ctx<FreshOpts>) => (opts.pull?.result === '没连上' ? '记录连接失败' : '更新看板'),
  body: (f: Put, v: FreshVals, ctx: Ctx<FreshOpts>) => {
    const { pull: got, file } = ctx.opts;
    if (v.scope === 'file')
      return [
        f('pullId', {
          label: '单据清单',
          note: '.xlsx 或 .json，一次最多 5000 行',
          render: () => <FileIn use="refresh" paper={file ?? null} onRead={(now) => ctx.set({ pullId: now?.id ?? null, newComps: [] })} />,
        }),
        NewComps(f, v.newComps, ctx.set, file?.comps),
      ];
    return f('pullId', {
      label: 'DevOps 数据',
      render: () => {
        if (!got) return <p class="mut">尚未获取</p>;
        return (
          <div>
            <Got type="source.refresh" v={{ ...v, manage: [], bind: {} }} ctx={ctx} />
            {got.result !== '没连上' && <p class="mut">{sp(`${got.result === '取全了' ? '共' : '已取得'} ${got.seen} 条记录`)}</p>}
          </div>
        );
      },
    });
  },
});

/* ───── 归入需求、核对变化、纳入管理 ───── */

const paperOf = (no: string) => db().srs[no] || db().ars[no];
U.form('up.bind', {
  list: true,
  submit: '归入需求',
  body: (f: Put, v: { nos: string[]; demandId?: Id }, { opts }: Ctx<{ demands: (Named & { rrText: string })[] }>) => [
    <p class="mut">{v.nos.map((no) => sp(`${no} ${paperOf(no).name}`)).join('、')}</p>,
    f('demandId', {
      kind: 'select',
      label: '所属需求',
      value: v.demandId || '',
      options: opts.demands.map(({ id, name, rrText }) => ({ v: id, label: sp(`${name}（${rrText}）`) })),
    }),
  ],
});

interface DiffMove { diffId: Id; shiftId: Id | null; whole: boolean }
/** shiftId 在有 moves 时只是“统一设为”的那一班，各条以 moves 为准 */
interface DiffVals extends Pick<Vals, 'bind' | 'serveTrains'> { how: string | null; also: Id[]; shiftId?: Id | null; moves?: DiffMove[] | null; contentId?: Id | null; contentName?: string }
/** 同一张单据另外几列的变化。who 写了的归别人处理；hows 是能一起用的处理方式 */
interface Also extends Named { text: string; who: string; hows: string[]; on: boolean }
interface DiffOpts {
  hows: { id: string; label: string }[];
  also: Also[];
  shifts: { id: Id; text: string }[];
  batch: { id: Id; no: string; name: string; to: string; shiftId: Id | null; targets: string; plan: string; mix: string }[];
  contents: Named[];
  ars: (ArAsk & { name: string; workText: string })[];
  serveOf: Record<string, ServeRow[]>;
}
const HOW: Record<string, string> = { 稍后: '稍后处理', 改计划: '调整计划', 放进内容: '归入交付内容' };
const blank = (text: string) => (text === '没写' ? '未填写' : text); // “没写”是存下来的内部值
// 同一列火车、同一部件的版本变化：勾上几条一起办，先统一选班次，再逐条改
const Moves = ({ v, set, rows, shifts }: { v: DiffVals; set: Ctx<DiffOpts>['set']; rows: DiffOpts['batch']; shifts: DiffOpts['shifts'] }) => {
  const by = new Map((v.moves ?? []).map((one) => [one.diffId, one]));
  const put = (id: Id, more: Partial<DiffMove>) => set({ moves: (v.moves ?? []).map((one) => (one.diffId === id ? { ...one, ...more } : one)) });
  return (
    <C.Batch
      label="统一改至"
      value={{
        all: v.shiftId,
        off: rows.filter(({ id }) => !by.has(id)).map(({ id }) => id),
        by: Object.fromEntries([...by.values()].flatMap(({ diffId, shiftId }) => (shiftId && shiftId !== v.shiftId ? [[diffId, shiftId]] : []))),
      }}
      onChange={({ all, by: own = {}, off = [] }) => {
        // 新勾上的先去它的新版本对应的那一班；统一改了班次的，都跟着统一的
        const moves = rows.filter(({ id }) => !off.includes(id)).map(({ id, shiftId }): DiffMove => ({
          diffId: id,
          shiftId: all !== v.shiftId ? all ?? null : own[id] ?? (by.has(id) ? all ?? null : shiftId ?? all ?? null),
          whole: !!by.get(id)?.whole,
        }));
        // 勾成几条一起办的，别的火车不再默认带上：那里只处理打开的这一张
        set({ shiftId: all, moves, ...(moves.length > 1 && by.size < 2 ? { also: [] } : {}) });
      }}
      options={shifts.map(({ id, text }) => ({ v: id, label: text }))}
      rows={rows.map(({ id, no, name, to, targets, plan, mix }) => ({
        id,
        name: <>{no} {name}</>,
        sub: (
          <>
            <span>{sp(`新版本 ${blank(to)}，当前计划 ${plan}，${targets}`)}</span>
            {mix && by.has(id) && (
              <>
                <span style={{ display: 'block' }}>{by.get(id)!.whole ? '同一目标中的全部单据一并改班' : mix}</span>
                <C.Check label="整体迁移" checked={by.get(id)!.whole} onChange={(whole) => put(id, { whole })} />
              </>
            )}
          </>
        ),
      }))}
    />
  );
};
U.form('diff.handle', {
  list: true,
  liveOpts: true,
  submit: ({ how }: DiffVals, { pv }: Ctx<DiffOpts>) => left(pv) || HOW[how ?? ''] || '确认处理',
  reasons: ['DevOps 版本已调整', '已与产品协商一致'],
  body: (f: Put, v: DiffVals, { opts, payload, set }: Ctx<DiffOpts>) => {
    const { contents, ars, serveOf, hows, also, batch, shifts } = opts, put = v.how === '放进内容';
    // 换一种处理方式，一起办的几列照新的方式重新默认勾上
    const pick = (how: string) => set({ how, also: also.filter((one) => one.on && one.hows.includes(how)).map(({ id }) => id) });
    const { from, to, no } = query.diffs({}).find(({ id }: { id: Id }) => id === payload.diffId) ?? {};
    return [
      from && to && !payload.moves && (
        <div class="demand-from">
          <span class="cap">DevOps</span>
          <C.Diff from={blank(from)} to={blank(to)} />
        </div>
      ),
      f('how', {
        label: '处理方式',
        render: () => (
          <div class="opts" role="radiogroup">
            {hows.map(({ id, label }) => (
              <label key={id} class="opt demand-o">
                <input type="radio" class="ck" name="how" checked={v.how === id} onChange={() => pick(id)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        ),
      }),
      v.how === '改计划' && batch.length > 0 && f('moves', {
        label: '目标班次',
        note: batch.length > 1 ? '同一火车、同一部件的变化可一并处理；先统一设置，再单独调整' : null,
        render: () => <Moves v={v} set={set} rows={batch} shifts={shifts} />,
      }),
      v.how !== '改计划' && batch.length > 1 && f('moves', {
        label: '一并处理的变化',
        render: () => (
          <div class="opts">
            {batch.map(({ id, no: one, name, to: ver, shiftId }) => (
              <label key={id} class="opt demand-o">
                <input
                  type="checkbox"
                  class="ck"
                  checked={!!v.moves?.some((k) => k.diffId === id)}
                  onChange={() => set({
                    moves: v.moves?.some((k) => k.diffId === id) ? v.moves.filter((k) => k.diffId !== id) : [...(v.moves ?? []), { diffId: id, shiftId, whole: false }],
                  })}
                />
                <span>{one} {name}<span class="cap">{sp(`新版本 ${blank(ver)}`)}</span></span>
              </label>
            ))}
          </div>
        ),
      }),
      also.length > 0 && f('also', {
        label: '该单据涉及的其他火车',
        note: also.some(({ who }) => !who) ? '本人管理的可一并处理' : null,
        render: () => (
          <div class="opts">
            {also.map(({ id, name, text, who, hows: can }) => {
              const off = who || (v.how && can.includes(v.how) ? '' : '不适用此处理方式，需单独处理');
              return (
                <label key={id} class={cx('opt demand-o', off && 'off')}>
                  <input
                    type="checkbox"
                    class="ck"
                    disabled={!!off}
                    checked={v.also.includes(id)}
                    onChange={() => set({ also: flip(v.also, id) })}
                  />
                  <span>{name}<span class="cap">{off || sp(text)}</span></span>
                </label>
              );
            })}
          </div>
        ),
      }),
      put
        && contents.length > 0
        && f('contentId', {
          kind: 'select',
          label: '所属交付内容',
          value: v.contentId || 'new',
          onChange: (id: Id) => set({ contentId: id === 'new' ? null : id, bind: {} }),
          options: [...contents.map(({ id, name }) => ({ v: id, label: name })), { v: 'new', label: '新增交付内容' }],
        }),
      put && !v.contentId && f('contentName', { label: '新增内容的名称' }),
      put && ars.length > 0 && (
        <div class="fd">
          <div class="fd-l">下级 AR</div>
          <div class="demand-pk">
            {ars.map((ar) => (
              <div key={ar.no} class="demand-ar1">
                <div class="sp">
                  <div class="r wrap demand-g1"><C.Kind k="AR" /><span class="code">{ar.no}</span>{ar.name}</div>
                  <div class="cap">{ar.workText}</div>
                </div>
                <div class="demand-b">{ArTo({ f, v, set, row: ar, no: ar.no })}</div>
              </div>
            ))}
          </div>
        </div>
      ),
      put && no && serveOf[no] && <div class="fd"><Serve no={no} v={v} set={set} rows={serveOf[no]} /></div>,
    ];
  },
});

U.form('scope.set', {
  list: true,
  body: (_: Put, v: { nos: string[]; managed: boolean }) => (
    <div class="fd">
      <div class="fd-l">{v.managed ? '纳入管理的条目' : '移出管理的条目'}</div>
      <div class="opts">
        {v.nos.map((no) => (
          <div key={no} class="demand-fr">
            <C.Kind k={db().srs[no] ? 'SR' : 'AR'} />
            <span class="code">{no}</span>
            <span class="sp">{paperOf(no).name}</span>
          </div>
        ))}
      </div>
    </div>
  ),
});
