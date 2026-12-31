// 通知、我的操作的完整清单。右上角铃铛里只摆最近几条。
import type { AuditEntry } from '../../server/audit.ts';
import { q } from '../../plan/query.ts';
import { sp } from '../../plan/say.ts';
import { call, Failed, version } from '../client.ts';
import { store } from '../ui/store.ts';
import { U } from '../ui/base.tsx';
import { hrefOf, visit } from '../ui/kit.tsx';
import '../ui/shell.tsx';

const { C } = U;
const { useEffect, useState } = U.hooks as typeof import('preact/hooks');

const Told = () => {
  const [only, setOnly] = U.useQuery('only', ''), n = q.notices(), rows = n.rows.filter((r) => !only || !(r.read || r.done));
  const { rows: page, pager } = U.usePages('notices', rows, '条');
  return (<>
    <div class="bar">
      <C.Seg<string> label="显示范围" value={only} onChange={setOnly} options={[{ v: '', label: '全部', n: n.rows.length }, { v: 'new', label: '未读', n: n.unread }]} />
      <span class="sp" />
      {n.unread > 0 && <C.Btn sm onClick={() => store.read()}>全部标为已读</C.Btn>}
    </div>
    <section class="panel">
      {!rows.length && <C.Empty title={only ? '没有未读通知' : '暂无通知'}>与当前身份相关的变化将显示在此处。</C.Empty>}
      {page.map((r) => {
        const url = hrefOf(r.to);
        return (<div key={r.id} class={r.read || r.done ? 'ntc read' : 'ntc'}>
          <div class="sp">
            <b>{url ? <button type="button" class="nm-b" onClick={() => { store.read([r.id]); visit(url); }}>{r.title}</button> : r.title}</b>
            {r.text && <div class="mut">{r.text}</div>}
          </div>
          <span class="cap">{[r.done && '已处理', r.when].filter(Boolean).join('，')}</span>
          {!r.read && !r.done && <C.Btn sm quiet onClick={() => store.read([r.id])}>标为已读</C.Btn>}
        </div>);
      })}
      {pager}
    </section>
  </>);
};
const Done = () => {
  const [total, setTotal] = U.useKeep('total', 0), list = U.usePager('acts', total, '条'), me = store.me().id;
  const [got, setGot] = useState<{ rows: AuditEntry[] } | string>('');
  useEffect(() => {
    const stop = new AbortController();
    call<{ total: number; rows: AuditEntry[] }>(`audit?by=${encodeURIComponent(me)}&limit=${list.size}&cursor=${list.from}`, undefined, { signal: stop.signal }).then(
      (page) => { setGot(page); setTotal(page.total); },
      (error) => { if (!stop.signal.aborted) setGot(error instanceof Failed ? error.message : '读取失败'); }
    );
    return () => stop.abort();
  }, [me, list.size, list.from, version()]);
  return (<section class="panel">
    {typeof got === 'string' ? <C.Empty title={got ? '暂时无法取得操作记录' : '正在取得操作记录…'}>{got}</C.Empty>
      : !got.rows.length ? <C.Empty title="暂无操作记录">保存修改后，将在此显示修改内容和时间。</C.Empty>
      : got.rows.map((r) => <div key={`${r.seq}${r.importId}`} class="ntc read"><div class="sp"><b>{r.title}</b></div><span class="cap num">{sp(`${U.cn(r.at.slice(0, 10))} ${r.at.slice(11, 16)}`)}</span></div>)}
    {list.pager}
  </section>);
};
const Notices = ({ tab }: { tab: string }) => (<>
  <C.Head crumb="通知" say={tab === 'mine' ? '我的操作' : q.notices().unread ? `${q.notices().unread} 条未读` : '通知均已读'} />
  <C.Tabs cur={tab} items={[{ id: '', href: '#/notices', label: '通知' }, { id: 'mine', href: '#/notices/mine', label: '我的操作' }]} />
  {tab === 'mine' ? <Done /> : <Told />}
</>);
U.page('notices', { title: '通知', render: (p) => <Notices tab={p.id === 'mine' ? 'mine' : ''} /> });
