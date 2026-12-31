// 一行一个班次、一列一个部件的版本表：批量配置版本、批量新增班次共用。单格手填、下拉、从 Excel 或 WPS 贴一块、整列一起填。
import { pasteGrid, type CellSay } from '../../plan/act-ver.ts';
import type { Id } from '../../plan/types.ts';
import { U } from '../ui/base.tsx';
import type { Kids } from '../ui/kit.tsx';
import { store } from '../ui/store.ts';

const C = U.C, { cx, icon } = U;
const { useRef, useState } = U.hooks as typeof import('preact/hooks');

/** 填了的一格。没有这一格就是不动 */
export interface Cell { no?: string | null; versionId?: Id | null; clear?: boolean | null; add?: boolean | null; same?: boolean | null; apart?: boolean | null; was?: string | null }
export interface GridRow {
  id: string; no: string; sub?: Kids;
  /** 现在用的版本；不带这个部件的没有这一项 */
  has: Record<Id, { versionId: Id | ''; no: string }>;
}
export interface GridComp { id: Id; name: string; project?: string; versions: { id: Id; no: string; n: number }[] }
interface GridProps {
  rows: GridRow[];
  comps: GridComp[];
  cells: Record<string, Cell>;
  /** 每一格核心怎么说 */
  said?: Record<string, CellSay | undefined>;
  onChange: (part: Record<string, Cell | null>) => void;
  /** 不带的部件能不能在格子里直接加 */
  add?: boolean;
  empty?: Kids;
}
export const cellKey = (row: string, comp: Id): string => `${row}|${comp}`;

export const VersionGrid = ({ rows, comps, cells, said = {}, onChange, add, empty }: GridProps) => {
  const [sel, setSel] = useState<string[]>([]), [note, setNote] = useState<string[]>([]), [paste, setPaste] = useState<string | null>(null), [at, setAt] = useState<string | null>(null);
  const box = useRef<HTMLTableElement>(null), picked = rows.filter((r) => sel.includes(r.id));
  const open = (r: GridRow, k: GridComp) => add || !!r.has[k.id];
  const take = (text: string, from?: { row: number; col: number }) => {
    const got = pasteGrid(text, rows, comps, from), skip = got.cells.filter((x) => !open(rows.find((r) => r.id === x.shiftId)!, comps.find((k) => k.id === x.componentId)!)).length;
    onChange(Object.fromEntries(got.cells.flatMap((x) => {
      const r = rows.find((q) => q.id === x.shiftId)!;
      return add || r.has[x.componentId] ? [[cellKey(x.shiftId, x.componentId), { no: x.no, was: r.has[x.componentId]?.versionId ?? '' }]] : [];
    })));
    setNote([`已填入 ${got.cells.length - skip} 项，尚未保存`, ...got.odd, ...(skip ? [`${skip} 项所在的班次不包含该部件，未填入`] : [])]);
  };
  /** 一列里的几班填同一个版本；空串是清空 */
  const fillAll = (k: GridComp, list: GridRow[], no: string, clear = false) => {
    onChange(Object.fromEntries(list.filter((r) => open(r, k)).map((r) => [cellKey(r.id, k.id), clear ? { clear: true, was: r.has[k.id]?.versionId ?? '' } : { no, was: r.has[k.id]?.versionId ?? '' }])));
  };
  const move = (e: KeyboardEvent, i: number, j: number) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    box.current?.querySelector<HTMLInputElement>(`input[data-c="${i + (e.shiftKey ? -1 : 1)}:${j}"]`)?.focus();
  };
  if (!rows.length || !comps.length) return <p class="cap">{empty ?? '暂无可配置的班次或部件'}</p>;
  return (<div class="vg">
    <div class="r wrap vg-t">
      <C.Btn sm onClick={() => setPaste(paste === null ? '' : null)}>粘贴一块表格</C.Btn>
      <span class="cap">{picked.length ? `已选 ${picked.length} 个班次，可在部件名旁统一填写` : '勾选班次后，可在部件名旁统一填写。Tab 横移，Enter 向下，空白保持不变'}</span>
    </div>
    {paste !== null && (<div class="vg-p">
      <C.Area value={paste} onChange={setPaste} rows={4} aria-label="从表格粘贴" placeholder={'从 Excel 或 WPS 复制后粘贴。第一行写部件名、第一列写班次号时，按名称对应；否则从第一格依次填入'} />
      <div class="r"><C.Btn sm pri off={paste.trim() ? null : '请先粘贴内容'} onClick={() => { take(paste); setPaste(null); }}>填入</C.Btn><C.Btn sm quiet onClick={() => setPaste(null)}>取消</C.Btn></div>
    </div>)}
    {note.length > 0 && (<div class="vg-n" role="status">{note.map((t, i) => <p key={t} class={cx('cap', i > 0 && 't-warn')}>{t}</p>)}<button type="button" class="lnk" onClick={() => setNote([])}>知道了</button></div>)}
    <div class="vg-s" tabIndex={0} role="group" aria-label="各班次的部件版本">
      <table ref={box}>
        <thead>
          <tr>
            <th class="vg-r">
              <C.Check checked={picked.length === rows.length} some={picked.length > 0} label="班次" onChange={(on) => setSel(on ? rows.map((r) => r.id) : [])} />
            </th>
            {comps.map((k) => (<th key={k.id}>
              <C.Pop
                left width="292px"
                button={(p) => <button type="button" class="vg-h" aria-label={`统一填写：${k.name}`} {...U.tip(k.project)} {...p}><b class="cut">{k.name}</b>{icon('down', 12)}</button>}
              >
                {(shut) => <Column k={k} rows={rows} picked={picked} cells={cells} at={at} fill={(l, no, clear) => { fillAll(k, l, no, clear); shut(); }} />}
              </C.Pop>
            </th>))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (<tr key={r.id} class={sel.includes(r.id) ? 'on' : ''}>
            <th class="vg-r" scope="row">
              <C.Check checked={sel.includes(r.id)} label={<b class="num">{r.no}</b>} sub={r.sub} onChange={(on) => setSel(on ? [...sel, r.id] : sel.filter((x) => x !== r.id))} />
            </th>
            {comps.map((k, j) => {
              const key = cellKey(r.id, k.id), cell = cells[key], was = r.has[k.id], say = cell && said[key], bad = say && (say.state === '有误' || say.state === '待确认');
              if (!open(r, k)) return <td key={k.id} class="vg-x"><span class="cap">不包含</span></td>;
              const put = (x: Cell | null) => onChange({ [key]: x && { was: was?.versionId ?? '', ...x } });
              return (<td key={k.id} class={cx(cell && 'set', bad && 'bad')}>
                <input
                  class="in code" data-c={`${i}:${j}`} list={`vg-${k.id}`} autocomplete="off" spellcheck={false}
                  aria-label={`${r.no} 的 ${k.name}`} aria-invalid={bad ? 'true' : undefined}
                  value={cell ? cell.no ?? '' : ''} placeholder={cell?.clear ? '将清空' : was?.no || (was ? '未设置' : '未包含')} {...U.tip(cell?.no || was?.no || null)}
                  onFocus={() => setAt(r.id)} onKeyDown={(e) => move(e, i, j)}
                  onInput={(e) => put(e.currentTarget.value ? { no: e.currentTarget.value } : null)}
                  onPaste={(e) => {
                    const text = e.clipboardData?.getData('text/plain') ?? '';
                    if (!/[\t\r\n]/.test(text.replace(/[\r\n]+$/, ''))) return;
                    e.preventDefault();
                    take(text, { row: i, col: j });
                  }}
                />
                {cell && (cell.clear
                  ? <span class="cap">将清空 {was?.no} <button type="button" class="lnk" onClick={() => put(null)}>撤销</button></span>
                  : say && say.state !== '未变' && (<span class={cx('cap', bad && 't-bad')}>
                    {bad ? say.text : say.state === '新增' ? '新登记' : '已登记'}{!bad && say.no !== (cell.no ?? '').trim() && `：${say.no}`}{!bad && say.text && `，${say.text}`}
                    {say.like && <> <button type="button" class="lnk" onClick={() => put({ no: say.like!.no })}>使用 {say.like.no}</button> <button type="button" class="lnk" onClick={() => put({ ...cell, apart: true })}>是另一个版本</button></>}
                    {say.add && <> <button type="button" class="lnk" onClick={() => put({ ...cell, add: true })}>加到本班</button></>}
                    {bad && !say.like && !say.add && <> <button type="button" class="lnk" onClick={() => put(null)}>撤销</button></>}
                  </span>))}
              </td>);
            })}
          </tr>))}
        </tbody>
      </table>
    </div>
    {comps.map((k) => <datalist key={k.id} id={`vg-${k.id}`}>{k.versions.slice(0, 300).map((v) => <option key={v.id} value={v.no}>{v.n ? `${v.n} 个班次使用` : ''}</option>)}</datalist>)}
  </div>);
};
/** 部件名旁的菜单：一个版本填到几班 */
const Column = ({ k, rows, picked, cells, at, fill }: { k: GridComp; rows: GridRow[]; picked: GridRow[]; cells: Record<string, Cell>; at: string | null; fill: (rows: GridRow[], no: string, clear?: boolean) => void }) => {
  const nowOf = (r?: GridRow) => (r ? cells[cellKey(r.id, k.id)]?.no || (cells[cellKey(r.id, k.id)]?.clear ? '' : r.has[k.id]?.no) || '' : '');
  const from = Math.max(0, rows.findIndex((r) => r.id === at)), [no, setNo] = useState(nowOf(rows[from])), text = no.trim();
  const none = rows.filter((r) => !nowOf(r)), some = picked.filter((r) => r.has[k.id]?.versionId);
  const item = (label: string, list: GridRow[], clear = false) => (
    <button type="button" class="mi one" disabled={!list.length || (!clear && !text)} onClick={() => fill(list, text, clear)}>{label}</button>
  );
  return (<div>
    <div class="vg-m"><input class="in code" list={`vg-${k.id}`} value={no} placeholder="版本号" aria-label={`${k.name} 统一填写的版本号`} onInput={(e) => setNo(e.currentTarget.value)} /></div>
    {item(`应用到所选的 ${picked.length} 个班次`, picked)}
    {item(`从 ${rows[from].no} 向下填充，共 ${rows.length - from} 个班次`, rows.slice(from))}
    {item(`填充未设置的 ${none.length} 个班次`, none)}
    {item(`清空所选 ${some.length} 个班次的版本`, some, true)}
    <p class="cap vg-m">{store.state.components[k.id]?.project || '未填写项目'}</p>
  </div>);
};
