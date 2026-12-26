// 设置 · 工作日历：一次看三个月，点一天调整成工作日或休息日。节假日来自日历文件，页面上改的单独列出来。
import type { Calendar as Source, Day } from '../../plan/types.ts';
import { q } from '../../plan/query.ts';
import { act, store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import { form } from './forms.ts';
import { Locked } from './locked.tsx';
import { peopleFirst } from './team-forms.tsx';

const { C } = U;

/** q.settings().calendar 里这一页用到的 */
interface Data {
  calendar: {
    holidays: { from: Day; to: Day; name: string; text: string }[];
    edits: { date: Day; work: boolean; name: string; text: string }[];
    isWork(day: Day): boolean;
  };
}

const SPAN = 3;
const monthNo = (day: Day) => +day.slice(0, 4) * 12 + +day.slice(5, 7) - 1;
const monthDay = (no: number): Day => `${Math.floor(no / 12)}-${String(no % 12 + 1).padStart(2, '0')}-01`;
const fullDate = (day: Day) => `${day.slice(0, 4)} 年 ${U.cn(day)}`;

function Month({ no, c, can }: { no: number; c: Data['calendar']; can: boolean }) {
  const today: Day = store.today(), first = monthDay(no);
  const blanks = (U.dow(first) + 6) % 7, count = U.day(monthDay(no + 1)) - U.day(first);
  return (
    <div class="team-cal">
      <h3>{no % 12 + 1} 月</h3>
      <div class="team-cal-g">
        {[...'一二三四五六日'].map((w) => <span class="cap" key={w}>{w}</span>)}
        {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: count }, (_, i) => {
          const day: Day = U.iso(U.day(first) + i);
          const work = c.isWork(day), weekend = U.dow(day) % 6 === 0;
          const edit = c.edits.find((e) => e.date === day);
          const name = edit?.name || c.holidays.find((x) => day >= x.from && day <= x.to)?.name || '';
          const label = `${U.cn(day)}（${U.wk(day)}），${work ? '工作日' : '休息日'}${name ? `，${name}` : ''}${edit ? '，手动调整' : ''}`;
          const small = name && !work ? name.slice(0, 3) : work && weekend ? '补班' : edit ? '调整' : '';
          const cls = U.cx(!work && 'off', !work && !weekend && 'hol', work && weekend && 'swap', edit && 'edit', day === today && 'now');
          const text = <>{i + 1}{small && <small>{small}</small>}</>;
          return can && day > today
            ? (
              <button
                type="button"
                key={day}
                class={cls}
                aria-label={`${label}，点击可调整`}
                data-tip={label}
                onClick={() => U.open('calendar.set', { date: day })}
              >
                {text}
              </button>
            )
            : <span key={day} class={cls} data-tip={label}>{text}</span>;
        })}
      </div>
    </div>
  );
}

export function Calendar({ d }: { d: Data }) {
  const c = d.calendar, today: Day = store.today(), { source, range }: Source = store.state.calendar;
  const can = act.can('calendar.set', {});
  const first = monthNo(range.from), last = Math.max(first, monthNo(range.to) - SPAN + 1);
  const [from, setFrom] = U.useQuery('from', today.slice(0, 7));
  const at = Math.min(Math.max(monthNo(`${from}-01`) || first, first), last);
  const move = (n: number) => setFrom(monthDay(Math.min(Math.max(at + n, first), last)).slice(0, 7));
  const left = U.day(range.to) - U.day(today);
  const end = at + SPAN - 1, year = (no: number) => Math.floor(no / 12);
  return (
    <>
      <div class="bar">
        <C.IconBtn icon="left" label={`前 ${SPAN} 个月`} disabled={at === first} onClick={() => move(-SPAN)} />
        <b class="num">{year(at)} 年 {at % 12 + 1}{year(at) === year(end) ? '～' : ` 月～${year(end)} 年 `}{end % 12 + 1} 月</b>
        <C.IconBtn icon="right" label={`后 ${SPAN} 个月`} disabled={at === last} onClick={() => move(SPAN)} />
        <span class="sp" />
        <div class="legend">
          <span><i class="team-k off" />休息</span>
          <span><i class="team-k hol" />节假日</span>
          <span><i class="team-k swap" />周末补班</span>
        </div>
      </div>
      <section class="panel team-cals">
        {Array.from({ length: SPAN }, (_, i) => <Month key={at + i} no={at + i} c={c} can={can.ok} />)}
      </section>
      <p class="team-foot cap">
        {can.ok ? <C.Terms text="点击日期可调整为工作日或休息日，未封版的班次和任务将重新计算。" /> : can.code !== 'level' && can.reason}
      </p>
      <Locked type="calendar.set" what="调整工作日" />
      <p class="cap">
        节假日取自“{source}”，范围为 {fullDate(range.from)}至 {fullDate(range.to)}，{left > 0 ? `还剩 ${left} 天` : '已经用完'}。超出范围的日期无法排期，更新日历文件后才能继续往后排。
      </p>
      {c.edits.length > 0 && (
        <C.Sec title="手动调整记录" note={`共 ${c.edits.length} 天`}>
          <section class="panel">
            {c.edits.map((e) => (
              <div class="team-l" key={e.date}>
                <div>{e.text}</div>
                <div class="mut">{e.name}</div>
                {e.date > today && <C.Act type="calendar.unset" payload={{ date: e.date }} sm>取消调整</C.Act>}
              </div>
            ))}
          </section>
        </C.Sec>
      )}
    </>
  );
}

form('calendar.unset', { impact: peopleFirst(() => []), submit: '取消调整' });

form('calendar.set', {
  impact: peopleFirst(() => []),
  submit: (v) => `调整为${v.work ? '工作日' : '休息日'}`,
  body: (f, v, { set }) => {
    const isWork = (day: Day): boolean => q.settings().calendar.isWork(day);
    return [
      f('date', {
        kind: 'date',
        label: '日期',
        min: store.today(),
        max: store.state.calendar.range.to,
        onChange: (day: Day) => set({ date: day, ...day ? { work: !isWork(day) } : {} }),
        note: (day: Day) => `当前为${isWork(day) ? '工作日' : '休息日'}`,
      }),
      f('work', { kind: 'seg', label: '调整为', options: [{ v: true, label: '工作日' }, { v: false, label: '休息日' }] }),
      f('name', { label: '名称', note: '选填', placeholder: '例如：公司活动日', value: v.name }),
    ];
  },
});
