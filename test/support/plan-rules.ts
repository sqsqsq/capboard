// plan-rules-* 几份共用：照抽屉预填改几样，看预览；预览里说的话连成一串
import type { OpName, Payload, PreviewFor } from '../../src/plan/ops.ts';
import type { Id, Preview } from '../../src/plan/types.ts';
import { CB, type Change } from './plan-check.ts';

export const preview = <K extends OpName>(as: Id, type: K, p: Payload<K>, set: Change<K> = {}): PreviewFor<K> => {
  CB.store.setMe(as);
  const { vals } = CB.act.form(type, p);
  return CB.act.preview(type, { ...vals, ...typeof set === 'function' ? set(vals) : set });
};
export const said = (pv: Pick<Preview, 'warnings' | 'changes'>): string => [...pv.warnings, ...pv.changes].join('｜');
