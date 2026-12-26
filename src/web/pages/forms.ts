// 抽屉表单里页面这一侧用到的类型和小帮手。抽屉本身在 ui/drawer.tsx。
import type { FormFor, OpName, PreviewFor } from '../../plan/ops.ts';
import type { Preview } from '../../plan/types.ts';
import { form as put, type FormCtx, type FormDef } from '../ui/stack.ts';

export type { FormCtx, Put, Spec } from '../ui/stack.ts';
/** 一种操作的抽屉里填的、能选的，都从核心的 def 推出来 */
export type ValsOf<K extends OpName> = FormFor<K>['vals'];
export type OptsOf<K extends OpName> = FormFor<K>['opts'];
export type CtxOf<K extends OpName> = FormCtx<OptsOf<K>, PreviewFor<K>>;
/** 登记一种操作的抽屉：名字写错、用了核心没给的字段，编译就过不去 */
export const form = <K extends OpName>(type: K, def: FormDef<ValsOf<K>, OptsOf<K>, PreviewFor<K>>): void => put(type, def);
/** 这几格里有没有填错的：收着的那一块要自己展开 */
export const wrong = (pv: Preview, ...names: string[]) => pv.errors.some((e) => names.includes(e.field ?? ''));
