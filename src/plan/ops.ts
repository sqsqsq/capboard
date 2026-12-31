// 每种写操作的参数、预填、选项和预览长什么样，从各 act-*.ts 的字段表推出来。只有类型，给网页和服务端用。
// 核心里面不引用它：操作自己会用到 act，引用了就成了绕圈推类型。
import type { Done, Fields, In } from './fields.ts';
import type { Op } from './registry.ts';
import type { Can, Form, Preview } from './types.ts';

type Files =
  & typeof import('./act-base.ts')
  & typeof import('./act-demand.ts')
  & typeof import('./act-exec.ts')
  & typeof import('./act-had.ts')
  & typeof import('./act-hand.ts')
  & typeof import('./act-lend.ts')
  & typeof import('./act-import.ts')
  & typeof import('./act-join.ts')
  & typeof import('./act-past.ts')
  & typeof import('./act-team.ts')
  & typeof import('./act-ver.ts')
  & typeof import('./act-version.ts')
  & typeof import('./act-work.ts');
type AnyOp = Op<string, Fields, unknown, unknown, unknown>;
/** 操作的名字 → 那种操作。只认导出来的（export const taskStart = def('task.start', …)） */
export type Ops = { [N in keyof Files as Files[N] extends AnyOp ? Files[N]['type'] : never]: Files[N] extends AnyOp ? Files[N] : never };
export type OpName = keyof Ops;

type Why = { reason?: string | null };
/** 打开、预览时给的参数 */
export type Payload<K extends OpName> = In<Ops[K]['in']> & Why;
/** 保存时要齐的参数 */
export type Ready<K extends OpName> = Done<Ops[K]['in']> & Why;
export type FormFor<K extends OpName> = Omit<Form, 'vals' | 'opts'> & { vals: Payload<K> & Ops[K]['vals']; opts: Ops[K]['opts'] };
/** 预览里每种操作都有的几格 */
type Common = { [K in keyof Preview as string extends K ? never : K]: Preview[K] };
/** 检查没过的时候，各操作自己的结论不一定齐；几处 return 给的格子不一样的，合成一份，每格都可能没有 */
type Merged<E> = { [K in E extends unknown ? keyof E : never]?: E extends unknown ? K extends keyof E ? E[K] : never : never };
export type PreviewFor<K extends OpName> = Common & Merged<Ops[K]['extra']>;

/** 有类型的 act。运行时就是 act.ts 的那个 */
export interface TypedAct {
  name<K extends OpName>(type: K, payload?: Partial<Payload<K>>): string;
  can<K extends OpName>(type: K, payload: Payload<K>): Can;
  form<K extends OpName>(type: K, payload: Payload<K>): FormFor<K>;
  preview<K extends OpName>(type: K, payload: Payload<K>): PreviewFor<K>;
}
