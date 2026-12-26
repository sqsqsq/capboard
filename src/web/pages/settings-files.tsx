// 设置 · 导入导出：看板自己的 Excel 模板。先校验、看清会改什么，再写入。
// SR、AR 单据清单是另一回事，走“需求 → 引入与刷新”。
import type { TargetedDragEvent } from 'preact';
import { rolesFrom } from '../../plan/act.ts';
import { Failed, fresh, pastDay, session } from '../client.ts';
import { store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import { signIn } from '../ui/stack.ts';
import { saveBlob } from './copy.tsx';
import {
  API, applyFile, change, checkFile, type Count, type Issue, issuesFile, issuesIn, issuesNote, lostSheets, noData, type Preview,
  type RowChange, verdict, willWrite, written, wroteWhere
} from './import-result.ts';

const { C } = U;
const { useEffect, useRef, useState } = U.hooks as typeof import('preact/hooks');
const SHOWN = 50; // 一次先列这么多，再多的看问题清单文件或点开

const words = (error: unknown) => (error instanceof Failed ? error.message : '读取文件时出现异常，请重新选择');
const empty = () => !Object.keys(store.state.people).length;
/** 不能写入的原因；空串是能 */
function locked(): string {
  if (pastDay()) return '正在查看过去的日期，回到今日后才能导入';
  if (empty()) return session().loginMode.kind === 'pick-person' ? '' : '请先由管理员登录，再导入';
  if (store.me().level >= 4) return '';
  const who = rolesFrom(4), last = who.pop();
  return `需 4 级权限，请联系${[who.join('、'), last].filter(Boolean).join('或')}导入`;
}

/* ───── 选文件 ───── */

function Pick({ onFile, busy, no }: { onFile: (file: File) => void; busy: boolean; no: string }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const drop = (event: TargetedDragEvent<HTMLElement>) => {
    event.preventDefault();
    setOver(false);
    const file = event.dataTransfer?.files[0];
    if (file && !busy) onFile(file);
  };
  return (
    <section
      class={U.cx('panel set-pick', over && 'over')}
      onDragOver={(event) => { event.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <C.Empty
        title={busy ? '正在校验…' : '选择填写好的 Excel 文件'}
        action={(
          <span class="acts">
            <C.Btn pri disabled={busy} onClick={() => input.current?.click()}>选择文件</C.Btn>
            <a class="btn" href={`${API}template`} download>下载空白模板</a>
          </span>
        )}
      >
        可批量填写或修改人员、组、火车、班次和需求。选择后先校验，确认后才会写入。也可将文件拖到此处。
        {no && <span class="set-no r">{U.icon('lock', 12)}可先校验文件。{no}</span>}
      </C.Empty>
      <input
        ref={input}
        type="file"
        class="vh"
        tabIndex={-1}
        aria-label="选择 Excel 文件"
        accept=".xlsx"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = ''; // 改完同一个文件再选一次，也要有反应
          if (file) onFile(file);
        }}
      />
    </section>
  );
}

/* ───── 校验结果 ───── */

/** 只列有动静的表，没变的合成一句：平时一次只改一两张 */
export function Counts({ got }: { got: Preview }) {
  const all = Object.entries(got.counts).filter(([, count]) => !count.unread).map(([id, count]) => ({ id, ...count }));
  const rows = all.filter((row) => row.added || row.updated || row.skipped);
  // 没读的表不算没有变化；文件里一行数据都没有的，结论里已经说了
  const lost = lostSheets(got), same = noData(got) ? 0 : all.length - rows.length;
  return (
    <>
      {rows.length > 0 && (
        <C.Table
          name="im-counts"
          label="各表的数量"
          rows={rows}
          cols={[
            { key: 'id', label: '表' },
            ...([['added', '新增'], ['updated', '更新'], ['skipped', '未采用'], ['unchanged', '不变']] as const).map(([key, label]) => ({
              key,
              label,
              width: '96px',
              align: 'right' as const,
              num: true,
              render: (row: Count) => (
                <span class={!row[key] || key === 'unchanged' ? 'mut' : key === 'skipped' ? 't-warn' : ''}>{row[key]}</span>
              ),
            })),
          ]}
        />
      )}
      {lost.length > 0 && <p class="cap set-im-same"><span class="t-bad">{lost.join('、')}：缺少列，未导入</span></p>}
      {same > 0 && <p class="cap set-im-same">{rows.length || lost.length ? `其余 ${same} 张表没有变化` : `${same} 张表都没有变化`}</p>}
    </>
  );
}

/** 列表先露前 50 条，点了再全放出来 */
function useSome<T>(rows: T[]): [T[], preact.ComponentChildren] {
  const [all, setAll] = useState(false);
  const rest = rows.length - SHOWN;
  return [
    all ? rows : rows.slice(0, SHOWN),
    rest > 0 && !all && <button type="button" class="team-more" onClick={() => setAll(true)}>展开其余 {rest} 条{U.icon('down', 12)}</button>,
  ];
}

interface IssuesProps { got: Preview; take: string[]; onTake: (take: string[]) => void; onSave: () => void }
export function Issues({ got, take, onTake, onSave }: IssuesProps) {
  const [picked, setOnly] = useState(false), both = got.errors > 0 && got.warnings > 0, only = picked && both;
  const [some, more] = useSome(issuesIn(got, only));
  const note = issuesNote(got), head = `${got.errors} 个错误`;
  return (
    <C.Sec
      title="需要核对的内容"
      note={both ? (
        <>
          <button type="button" class="go" aria-pressed={only} {...U.tip(only ? '查看全部' : '只看错误')} onClick={() => setOnly(!only)}>
            {head}
          </button>
          {note.slice(head.length)}
          {only && '当前只显示错误。'}
        </>
      ) : note}
      extra={<C.Btn sm onClick={onSave}>下载问题清单</C.Btn>}
    >
      <section class="panel">
        <C.Table
          name="im-issues"
          label="需要核对的内容"
          rows={some.map((issue, id) => ({ ...issue, id }))}
          cols={[
            { key: 'level', label: '类型', width: '88px', render: (row: Issue) => (
              <C.Status t={row.level === '错误' ? 'bad' : 'warn'} text={row.level} />
            ) },
            { key: 'sheet', label: '位置', width: '190px', render: (row: Issue) => (
              <>
                {[row.sheet, row.row && `第 ${row.row} 行`].filter(Boolean).join(' ')}
                {row.field && <div class="cap">{row.field}</div>}
              </>
            ) },
            { key: 'message', label: '说明' },
            { key: 'take', label: <span class="vh">处理</span>, width: '152px', render: (row: Issue) => row.take && (
              <C.Check
                label="采用文件内容"
                checked={take.includes(row.take)}
                onChange={(yes: boolean) => onTake(yes ? [...take, row.take!] : take.filter((key) => key !== row.take))}
              />
            ) },
          ]}
        />
        {more}
        <Rest n={only ? got.errors - issuesIn(got, true).length : got.more?.issues}>请下载问题清单查看</Rest>
      </section>
    </C.Sec>
  );
}
/** 服务端只回前面一些，剩下的写清有几条 */
const Rest = ({ n = 0, children }: { n?: number; children?: preact.ComponentChildren }) => (
  n > 0 ? <p class="cap set-im-same">另有 {n} 条未列出{children && <>，{children}</>}</p> : null
);
/** 一格改动。原来是空的不写“空 →”，前面标“填入” */
const Change = ({ kind, one }: { kind: RowChange['kind']; one: RowChange['fields'][number] }) => {
  const said = change(kind, one);
  if (said.fill) return <><span class="mut">填入</span> {said.to}</>;
  return said.from === undefined ? <>{said.to}</> : <C.Diff from={said.from} to={said.to} />;
};

export function Rows({ got }: { got: Preview }) {
  const [some, more] = useSome(got.rows);
  return (
    <C.Sec title="将写入的内容" note={`${written(got)} 条`}>
      <section class="panel">
        <C.Table
          name="im-rows"
          label="将写入的内容"
          rows={some.map((row, id) => ({ ...row, id }))}
          cols={[
            { key: 'kind', label: '变化', width: '88px', render: (row: RowChange) => <C.Tag>{row.kind}</C.Tag> },
            { key: 'name', label: '名称', width: '280px', render: (row: RowChange) => (
              <>
                {row.name}
                <div class="cap">{row.sheet} 第 {row.row} 行</div>
              </>
            ) },
            { key: 'fields', label: '内容', render: (row: RowChange) => (
              <dl class="set-fl">
                {row.fields.map((one) => (
                  <div key={one.field}>
                    <dt>{one.field}</dt>
                    <dd><Change kind={row.kind} one={one} /></dd>
                  </div>
                ))}
              </dl>
            ) },
          ]}
        />
        {more}
        <Rest n={got.more?.rows} />
      </section>
    </C.Sec>
  );
}

/* ───── 整页 ───── */

type Step = { file: File; got: Preview; take: string[] };

export function Files() {
  const [step, setStep] = useState<Step | null>(null);
  const [busy, setBusy] = useState<'' | 'check' | 'save'>('');
  /** list：拿来的是单据清单，另给一条去引入的路 */
  const [wrong, setWrong] = useState<{ text: string; list?: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<Preview | null>(null);
  const top = useRef<HTMLDivElement>(null);
  // 结果出来以后焦点跟过去，不丢在原来的按钮上
  useEffect(() => { if (step || done) top.current?.focus(); }, [step?.file, done]);

  const check = async (file: File, take: string[] = []) => {
    setBusy('check');
    setWrong(null);
    setDone(null);
    try {
      setStep({ file, got: await checkFile(file, take), take });
    } catch (error) {
      setWrong({ text: words(error), list: error instanceof Failed && error.code === 'WRONG_FILE' });
    }
    setBusy('');
  };
  const save = async () => {
    const { file, got, take } = step!;
    setBusy('save');
    setWrong(null);
    try {
      // 写进去了什么以这一次的回答为准，校验时看到的可能已经过时
      const saved = await applyFile(file, take, got, reason.trim());
      setStep(null);
      setReason('');
      setDone(saved);
      await fresh();
    } catch (error) {
      const said = words(error);
      setWrong({ text: said });
      // 校验以后有人改过同一处：重新校验一遍，让人看着新的结果再确认。谁改了什么用服务端那句
      if (error instanceof Failed && error.status === 409) {
        await check(file, take);
        setWrong({ text: `${said.split('。')[0]}。已按最新数据重新校验，请核对后再导入。` });
      }
    }
    setBusy('');
  };
  const saveIssues = async () => {
    const { file, take } = step!;
    try {
      saveBlob(`问题清单-${file.name}`, await issuesFile(file, take));
    } catch {
      setWrong({ text: '问题清单下载失败，请重试' });
    }
  };

  const no = locked(), first = empty();
  const say = step && verdict(step.got);
  const ready = !!step && step.got.canConfirm && step.got.changed;
  return (
    <>
      <div ref={top} tabIndex={-1} class="set-top">
        {wrong && (
          <C.Note
            tone="bad"
            title={step ? '未导入' : wrong.list ? '文件用途不符' : '无法读取此文件'}
            action={wrong.list && <C.Btn sm href="#/import">前往引入与刷新</C.Btn>}
          >
            {wrong.text}
          </C.Note>
        )}
        {done && (
          <C.Note
            tone={done.changed ? 'ok' : verdict(done).tone}
            title={done.changed ? '已导入' : verdict(done).text}
            action={(
              <span class="acts">
                <C.Btn sm quiet={!session().me} href="#/settings/logs">查看改动记录</C.Btn>
                {/* 首次导入完还没有身份，下一步就是选自己 */}
                {!session().me && <C.Btn sm pri onClick={() => signIn()}>选择身份</C.Btn>}
              </span>
            )}
          >
            {wroteWhere(done)}
          </C.Note>
        )}
      </div>
      {!step && <Pick no={no} busy={busy === 'check'} onFile={(file) => void check(file)} />}
      {step && say && (
        <section class="panel set-im">
          <div class="set-im-h">
            <C.Mark t={say.tone} />
            <div>
              <h2>{say.text}</h2>
              <p class="cap">{step.file.name}</p>
            </div>
            <span class="sp" />
            <C.Btn sm disabled={!!busy} onClick={() => { setStep(null); setWrong(null); }}>重新选择文件</C.Btn>
          </div>
          {ready && (
            <form class="set-im-f" onSubmit={(event) => { event.preventDefault(); void save(); }}>
              {no
                ? <p class="mut r">{U.icon('lock', 14)}{no}</p>
                : (
                  <>
                    {first ? <span class="mut">首次导入无需填写原因。导入后，每个人选择本人姓名即可使用。</span> : (
                      <label>
                        <span>导入原因</span>
                        <input
                          class="in"
                          value={reason}
                          maxLength={200}
                          placeholder="例如：录入二季度需求"
                          onInput={(event) => setReason(event.currentTarget.value)}
                        />
                      </label>
                    )}
                    <span class="sp" />
                    <C.Btn pri type="submit" disabled={!!busy} off={!first && !reason.trim() && '请先填写导入原因'}>
                      {busy ? '正在导入…' : `导入，${willWrite(step.got)}`}
                    </C.Btn>
                  </>
                )}
            </form>
          )}
          {Object.keys(step.got.counts).length > 0 && <Counts got={step.got} />}
        </section>
      )}
      {step && step.got.issues.length > 0 && (
        <Issues got={step.got} take={step.take} onSave={() => void saveIssues()} onTake={(take) => void check(step.file, take)} />
      )}
      {step && step.got.rows.length > 0 && <Rows got={step.got} />}
      {!step && (
        <C.Sec title="其他操作">
          <section class="panel">
            <div class="set-way">
              <div>
                <b>导出当前数据</b>
                <p class="cap">
                  格式与模板一致，修改后可再次导入。导入仅接受未封版的内容，如需迁移整个看板，请使用服务端备份。
                  {session().me ? '' : '未选择身份时，请假原因不导出。'}
                </p>
              </div>
              <a class="btn sm" href={`${API}export`} download>导出 Excel</a>
            </div>
            <div class="set-way">
              <div>
                <b>引入 SR、AR 单据清单</b>
                <p class="cap">DevOps 导出的单据清单，请在“需求”中从文件引入。</p>
              </div>
              <C.Go href="#/import">前往引入与刷新</C.Go>
            </div>
          </section>
        </C.Sec>
      )}
    </>
  );
}
