// 班次和火车上不常办的几件：不发车、补填发布结果、上车清单、每年按火车确认两组安排。
import type { Day, Id, Shift, Target } from '../../plan/types.ts';
import { confirmOf, confirmYears, type Confirmed, type Part } from '../../plan/act-base.ts';
import * as B from '../../plan/base.ts';
import { calc } from '../../plan/calc.ts';
import { say, sayer, sp } from '../../plan/say.ts';
import { store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import './version.tsx';
import { Copy, saveText } from './copy.tsx';
import { Fold } from './fold.tsx';
import { form, type Put } from './forms.ts';
import { actsOf } from './team-people.tsx';
import { shiftImpact } from './version-forms.tsx';

const { C, icon } = U;
const shiftOf = (id: Id): Shift => store.state.shifts[id];

/* ───── 不发车 ───── */

form('shift.off', {
  submit: (v) => (v.off ? '设为不发车' : '恢复发车'),
  reasons: ['节假日期间不发布', '本月无交付内容', '与相邻班次合并'],
  // 和班次的抽屉互相引用，用的时候再取
  impact: (pv, v) => shiftImpact(pv, v),
});
/** 班次页“更多”里跟在后面的几样 */
export function shiftActs(id: Id) {
  const k = shiftOf(id), p = { shiftId: id };
  if (k.released) return actsOf([['shift.report', p, '补填发布结果']]);
  const off = actsOf([['shift.off', { ...p, off: !k.off }, k.off ? '恢复发车' : '设为不发车']]);
  // 日期单独改过的，能一步回到火车的规则
  return Object.keys(k.over).length ? [...actsOf([['shift.edit', { ...p, reset: true }, '恢复按规则计算']]), ...off] : off;
}
export const offText = (id: Id) => {
  const { off } = shiftOf(id);
  if (!off) return off;
  // 升级带过来的，经手的不是人
  const who = off.by && store.state.people[off.by] ? `${say.person(off.by)}于 ${say.date(off.on)}设为不发车` : '升级时按 1.2.0 的设置记为不发车';
  return sp(`${who}${off.reason && !off.reason.startsWith('1.2.0') ? `，原因：${off.reason}` : ''}`);
};

/* ───── 发布结果 ───── */

// 发布以后才知道的两个数。都不催，填了进分析页
export const Result = (f: Put) => (
  <div class="team-f2" key="result">
    {f('defects', { kind: 'num', label: '发布后缺陷', unit: '个', hint: '选填' })}
    {f('testPd', { kind: 'num', label: '全量测试实际工作量', unit: '人天', step: 0.5, hint: '选填' })}
  </div>
);
form('shift.report', {
  submit: '保存',
  local: true,
  wait: '填写后，将在此显示变化。',
  reasons: ['发布日期登记有误'],
  body: (f: Put, v: { on: Day }) => [
    Result(f),
    <Fold key="on" label={`实际发布日期：${say.date(v.on)}`} open={false}>
      {f('on', { kind: 'date', label: '实际发布日期', max: store.today() })}
    </Fold>,
  ],
});
export const releaseResult = (id: Id) => {
  const r = shiftOf(id).released;
  return r && [r.defects !== undefined && `发布后缺陷 ${r.defects} 个`, r.testPd !== undefined && `全量测试实际 ${B.num(r.testPd)} 人天`]
    .filter(Boolean).join('，');
};

/** 已发布、但不是首次计划那一班的：原来计划哪一班，提前了还是延后了 */
export const shiftedText = (targetId: Id): string => {
  const { targets, shifts } = store.state, { firstPlan: first, released } = targets[targetId];
  if (!first || !released || first.shiftId === released.shiftId) return '';
  return `首次计划 ${shifts[first.shiftId]?.no ?? say.date(first.release)}，${released.on < first.release ? '提前' : '延后'}发布`;
};

/* ───── 上车清单 ───── */

/** 发给集成的人：哪几个部件用哪个版本，带哪几条需求 */
export function listText(id: Id) {
  const { shifts, targets, contents, demands, components, versions } = store.state;
  const k: Shift = shifts[id], x = calc(store.state).shift[id]!;
  const on = B.list<Target>(targets).filter((t) => (t.released ?? t.board)?.shiftId === id);
  const parts = k.maps.map((m) => `${components[m.componentId].name}\t${m.versionId ? versions[m.versionId].no : '版本待选择'}`);
  const rows = on.map((t) => {
    const content = contents[t.contentId], d = demands[content.demandId];
    return [d.rr ?? (d.kind === '需求' ? '未关联 RR' : d.kind), d.name === content.name ? d.name : `${d.name} · ${content.name}`].join('\t');
  });
  return [
    `${say.shift(id)} 上车清单`,
    `${say.date(x.seal)}封版，${say.date(k.released?.on ?? x.release)}发布`,
    '', `部件版本（${parts.length}）`, ...parts,
    '', `交付内容（${rows.length}）`, ...rows,
  ].join('\n');
}
export const ShipList = ({ id }: { id: Id }) => (
  <span class="acts">
    <Copy text={() => listText(id)}>复制上车清单</Copy>
    <C.Btn sm onClick={() => saveText(`${say.shift(id).replace(/\s*·\s*/g, '-')}-上车清单.txt`, listText(id))}>下载</C.Btn>
  </span>
);

/* ───── 年度确认 ───── */

const WHO: Record<Part, string> = { dates: '火车管理人', tests: '组长及以上人员' };
/** 火车设置页上的一节：哪几年的哪一组还没确认，确认以后改过几处 */
export function Confirms({ id }: { id: Id }) {
  const c = calc(store.state), S = sayer(c), [open, setOpen] = U.useKeep('confirms', '');
  const list = confirmYears(c, id).flatMap((year) => (['dates', 'tests'] as const).map((part) => confirmOf(c, S, id, year, part)));
  if (!list.length || store.state.trains[id].status !== '运行') return null;
  return (
    <C.Sec title="年度确认" note="核对全年安排后确认。只作记录，不影响后续调整">
      <section class="panel">
        {list.map((k: Confirmed) => {
          const key = k.year + k.part, payload = { trainId: id, year: k.year, part: k.part };
          const can = U.can('train.confirm', payload);
          return (
            <div class="ver-cf" key={key}>
              <div class="ver-cf-r">
                <b class="num">{k.year} 年{k.name}</b>
                <C.Status
                  t={!k.done || k.changed.length ? 'open' : 'ok'}
                  text={k.done ? sp(`${say.person(k.by)}于 ${say.date(k.on)}确认`) : `待${WHO[k.part]}确认`}
                />
                <span>
                  {k.changed.length > 0 && (
                    <button type="button" class="go" aria-expanded={open === key} onClick={() => setOpen(open === key ? '' : key)}>
                      确认后改过 {k.changed.length} 处{icon('down', 12)}
                    </button>
                  )}
                </span>
                {can.ok && (!k.done || k.changed.length > 0) && (
                  <C.Act type="train.confirm" payload={payload} sm>{k.done ? '重新确认' : '核对并确认'}</C.Act>
                )}
              </div>
              {open === key && k.changed.length > 0 && <ul class="ver-ul">{k.changed.map((t) => <li key={t}>{t}</li>)}</ul>}
            </div>
          );
        })}
      </section>
    </C.Sec>
  );
}

/** “众测天数”“3 天”两格合成一句“众测 3 天” */
const inWords = (key: string, label: string, value: string) => (
  key === 'off' ? `均${value}`
    : key === 'lead' ? (parseInt(value) ? `封版前 ${parseInt(value)} 个工作日就绪` : '封版当天就绪')
    : `${label.replace('天数', '')} ${value}`
);
form('train.confirm', {
  wide: true,
  noImpact: true,
  submit: (v) => `确认${v.part === 'tests' ? '测试安排' : '发布安排'}`,
  body: (f, _, { opts }) => {
    // 每一班都一样的不占一列，合成一句
    const keys = Object.keys(opts.cells), same = keys.filter((key) => new Set(opts.rows.map((r) => r.cells[key])).size === 1);
    const cols = keys.filter((key) => !same.includes(key));
    return [
      opts.changed.length > 0 && (
        <C.Note tone="warn" key="changed">
          上次确认后改过 {opts.changed.length} 处：{opts.changed.slice(0, 6).join('；')}{opts.changed.length > 6 && '等'}
        </C.Note>
      ),
      <h3 key="title">{opts.rows.length} 个班次</h3>,
      same.length > 0 && (
        <p class="mut" key="same">各班次相同：{same.map((key) => inWords(key, opts.cells[key]!, opts.rows[0]!.cells[key]!)).join('，')}</p>
      ),
      cols.length > 0 && (
        <div class="ver-ct" key="table">
          <table>
            <thead><tr><th>班次</th>{cols.map((key) => <th key={key}>{opts.cells[key]}</th>)}</tr></thead>
            <tbody>
              {opts.rows.map((r) => (
                <tr key={r.shiftId}><th scope="row">{r.no}</th>{cols.map((key) => <td key={key} class="num">{r.cells[key]}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ),
      f('seen', { render: () => null }),
    ];
  },
});
