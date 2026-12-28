// 需求的收尾和少用的几样：退回、取消、关闭、恢复，紧急程度、只跟踪、粗算，复制答复。
import type { Demand, Id, Preview, Task } from '../../plan/types.ts';
import { isOpen } from '../../plan/calc.ts';
import { say, sp } from '../../plan/say.ts';
import { q } from '../../plan/query.ts';
import { store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import '../ui/shell.tsx';
import { Copy } from './copy.tsx';
import { Fold } from './fold.tsx';
import { form, wrong, type FormCtx, type Put } from './forms.ts';
import { actsOf } from './team-people.tsx';

const { C } = U;
const demandOf = (id: Id): Demand | undefined => store.state.demands[id];

/* ───── 紧急程度、只跟踪、粗算 ───── */

type Urgent = NonNullable<Demand['urgent']>;
const PLAIN: Urgent = '普通';
const TONE: Partial<Record<Urgent, string>> = { 紧急: 'bad', 固定日期: 'warn', 技术改进: 'line' };
/** 名字旁边的小标。普通的不标 */
export function UrgentTag({ id }: { id: Id }) {
  const d = demandOf(id);
  if (!d) return null;
  return (
    <>
      {d.urgent && TONE[d.urgent] && <C.Tag tone={TONE[d.urgent]} tip={d.urgentWhy}>{d.urgent}</C.Tag>}
      {d.track && <C.Tag tone="line">不排期</C.Tag>}
      {d.end && <C.Tag>已{d.end.kind}</C.Tag>}
      {d.back && !d.end && <C.Tag tone="warn">已退回</C.Tag>}
    </>
  );
}

/** 矩阵里一行只有一小条字，不放小标，写在单号前面 */
export const urgentWord = (id: Id) => {
  const { urgent } = demandOf(id) ?? {};
  return urgent && TONE[urgent] ? urgent : '';
};
/** 排期清单里名字那一列也窄，小标放不下会另占一行，同样写在单号前面 */
export function UrgentText({ id }: { id: Id }) {
  const word = urgentWord(id), back = !!demandOf(id)?.back;
  return (
    <>
      {word && <span {...U.tip(demandOf(id)?.urgentWhy)} class={word === '紧急' ? 't-bad' : ''}>{word}　</span>}
      {back && <span class="t-warn">已退回　</span>}
    </>
  );
}

interface Rough { dev?: number | null; test?: number | null }
interface Extra {
  demandId?: Id;
  kind: string;
  noTrain: boolean;
  track: boolean;
  urgent: Urgent | null;
  urgentWhy: string;
  rough?: Rough | null;
  pd: number | null;
}
const TIED: Urgent[] = ['紧急', '固定日期'];
/** 提需求、编辑需求里收起的几格 */
export function Extras(f: Put, v: Extra, { opts, set, pv }: Pick<FormCtx<{ urgents: readonly Urgent[] }>, 'opts' | 'set' | 'pv'>) {
  const urgent = v.urgent ?? PLAIN, making = !v.demandId, rough = v.rough ?? {};
  const filled = urgent !== PLAIN || v.track || !!v.pd || !!rough.dev || !!rough.test;
  const guess = making && !v.noTrain && !v.track;
  return (
    <Fold
      key="extras"
      label={`紧急程度、${guess ? '工作量估算' : '整体预估'}、只跟踪（选填）`}
      open={filled || wrong(pv, 'urgent', 'urgentWhy', 'track', 'pd', 'rough')}
    >
      {f('urgent', {
        kind: 'seg',
        label: '紧急程度',
        options: opts.urgents,
        value: urgent,
        onChange: (x: Urgent) => set({ urgent: x === PLAIN ? null : x, ...TIED.includes(x) ? {} : { urgentWhy: '' } }),
      })}
      {TIED.includes(urgent) && f('urgentWhy', {
        label: '理由',
        placeholder: urgent === '紧急' ? '例如：影响线上用户，须尽快修复' : '例如：配合 4 月 20 日的发布会',
      })}
      {guess && f('rough', {
        label: '大概工作量',
        note: '填写后估算最早可赶上的班次，不保存',
        hint: pv.rough || undefined,
        render: () => (
          <div class="r">
            {([['dev', '开发'], ['test', '测试']] as const).map(([key, name]) => (
              <span class="unit" key={key}>
                {name}
                <C.Num
                  value={rough[key]}
                  step={0.5}
                  max={200}
                  aria-label={`${name}工作量`}
                  onChange={(n: number | null) => set({ rough: { ...rough, [key]: n } })}
                />
                人天
              </span>
            ))}
          </div>
        ),
      })}
      {!making && f('pd', { kind: 'num', label: '整体预估工作量', unit: '人天', step: 0.5, note: '用于核对分工合计，不占用人力' })}
      {!v.noTrain && f('track', { kind: 'check', text: '只跟踪，不排期', sub: '登记备查，不设交付火车，不进入待排期' })}
    </Fold>
  );
}

/* ───── 退回、取消、关闭、恢复 ───── */

const changes = (pv: Preview) => [{ title: '变更内容', rows: pv.changes.map((name) => ({ name })) }];
form('demand.back', {
  submit: '退回补充',
  reasons: ['目标和范围不清楚', '缺少交付火车或期望时间', '与已有需求重复'],
  impact: changes,
  wait: '填写需要补充的内容后，将通知提出人。',
});
form('demand.end', {
  submit: (v: { kind: string }) => `${v.kind}需求`,
  reasons: ['业务调整，不再需要', '已由其他需求覆盖', '方案不可行'],
  // 取消不会顺手取消别人的任务，写在变化里，别等保存以后才发现
  impact: changes,
});
form('demand.reopen', { submit: '恢复需求', reasons: ['业务重新提出', '取消有误'], impact: changes });

/** 需求页“更多”里跟在后面的几样，核心给了的不重复 */
export function endActs(id: Id, had: { type: string }[]) {
  const p = { demandId: id }, me = store.me();
  // 平时归本人办的、这一条办不了：也留着，锁上，悬停写原因和找谁
  const mine = (a: { type: string; label: string }) => (
    // 只有 SE 组长、开发经理能指定，别人不摆
    a.type !== 'demand.se' && me.level >= (a.type === 'demand.back' ? 3 : 4) || (a.label === '取消需求' && demandOf(id)!.by === me.id)
  );
  return actsOf(demandOf(id)!.end
    ? [['demand.reopen', p, '恢复需求']]
    : [
      ['demand.se', p, demandOf(id)!.seId ? '改派 SE' : '指定 SE'],
      ['demand.back', p, '退回补充'],
      ['demand.end', { ...p, kind: '关闭' }, '关闭需求'],
      ['demand.end', { ...p, kind: '取消' }, '取消需求'],
    ]).filter((a) => (a.ok || mine(a)) && !had.some((b) => b.type === a.type));
}
/** 已经收尾、退回的：标题写这件事，下面写谁、为什么。别的情况是 null */
export function overOf(id: Id) {
  const d = demandOf(id)!, me = store.me().id;
  if (d.end) {
    // 取消了需求，做到一半的任务还占着人，由组长定
    const left = Object.values(store.state.tasks as Record<Id, Task>).filter((t) => t.demandId === id && isOpen(t)).length;
    const { kind, by, on, reason } = d.end;
    return {
      say: `需求已${kind}${left ? sp(`，仍有 ${left} 项任务待组长确认是否取消`) : ''}`,
      sub: sp(`${say.person(by)}于 ${say.date(on)}${kind}${reason ? `，原因：${reason}` : ''}`),
      act: null,
    };
  }
  if (!d.back) return null;
  const mine = d.by === me;
  return {
    say: mine ? '需求已退回，请补充后重新提交' : sp(`已退回，待${say.person(d.by)}补充`),
    sub: sp(`${say.person(d.back.by)}于 ${say.date(d.back.on)}退回，原因：${d.back.reason}`),
    act: mine ? actsOf([['demand.edit', { demandId: id }, '补充并重新提交']])[0] : null,
  };
}

/* ───── 复制答复 ───── */

/** 发给提出人的一段话：页面上写什么，这里就是什么 */
export function replyText(id: Id) {
  const d = q.demand(id)!;
  const lines = d.contents.flatMap((c) => c.targets.map((t) => (
    `${d.contents.length > 1 ? `${c.name}，` : ''}${t.train}：${t.plan ? `计划 ${t.plan.short}（${say.date(t.plan.date)}发布），${t.fit.word}` : t.earliest ? `未排期，最早可排 ${t.earliest.short}` : '未排期'}`
  )));
  const text = [`${d.head.name}${d.head.rr ? `（${d.head.rr}）` : ''}`, d.progress.text, ...lines];
  return [...text.filter(Boolean).map(sp), `以上为 ${say.date(store.today())}的安排，如有调整另行告知。`].join('\n');
}
export const CopyReply = ({ id }: { id: Id }) => <Copy quiet text={() => replyText(id)}>复制答复</Copy>;
