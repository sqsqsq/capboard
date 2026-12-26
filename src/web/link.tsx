// 连接和日子：打开时的等待和打不开、顶上的提示条、看过去某一天、别人刚做了什么、没保存先问。
import type { VNode } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Day } from '../plan/types.ts';
import { filling, goDay, linkNow, news, newsRead, on, pastDay, pull, session, start, today, troubleOf } from './client.ts';
import { linkText, newsText, pastText } from './entry-view.ts';
import { goLogin } from './entry.tsx';
import { cn, day as dayNo, icon, iso, Logo, wk } from './ui/kit.tsx';
import { Btn, Empty, IconBtn, Mark, Pop } from './ui/parts.tsx';
import { answer, leave, leaving, unsaved } from './ui/stack.ts';

/* ───── 没保存先问 ───── */

export function LeaveAsk() {
  const box = useRef<HTMLDialogElement>(null), asking = !!leaving();
  useEffect(() => {
    if (asking) box.current?.showModal();
  }, [asking]);
  if (!asking) return null;
  const say = (yes: boolean) => () => {
    box.current?.close();
    answer(yes);
  };
  return (<dialog
      ref={box} class="ask" aria-labelledby="ask-t"
      onCancel={(e) => {
        e.preventDefault();
        say(false)();
      }}
    >
      <h2 id="ask-t">填写的内容尚未保存</h2>
      <p class="mut">离开后，本页未保存的内容将丢失。</p>
      <div class="ask-f"><Btn quiet onClick={say(true)}>放弃并离开</Btn><Btn pri autoFocus onClick={say(false)}>继续填写</Btn></div>
    </dialog>);
}
addEventListener('beforeunload', (e) => {
  if (unsaved()) e.preventDefault();
});

/* ───── 顶上的提示条 ───── */

const clock = () => new Date().toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' });
/** 最后一次和服务端对上的时间，断线时告诉人看到的是几点的数据 */
let at = clock();
on(() => {
  if (!linkNow().down) at = clock();
});

export function LinkBar() {
  const t = linkText(linkNow(), session(), at), [busy, setBusy] = useState(false);
  if (!t) return null;
  const go = async () => {
    if (t.act === '刷新页面') return location.reload();
    if (t.act !== '重试') return goLogin();
    setBusy(true);
    await pull();
    setBusy(false);
  };
  return (<div class="lk" role="status">
      <Mark t="warn" /><span class="sp"><b>{t.title}</b>{' ' + t.text}</span><Btn sm onClick={go}>{busy ? '正在重试…' : t.act}</Btn>
    </div>);
}
export function PastBar() {
  const past = pastDay(), gap = filling();
  if (!past) return null;
  const wait = gap && past.day >= gap.from && past.day <= gap.to ? '这一天的人力记录正在整理，稍后显示。' : '';
  return (<div class="lk past" role="status">
      {icon('cal', 14)}<span class="sp">{pastText(past.day, past.old) + wait}</span>
      <Btn sm pri onClick={() => leave(() => { goDay(null); })}>返回今天</Btn>
    </div>);
}

/* ───── 选日子 ───── */

const before = (day: Day, n: number) => iso(dayNo(day) - n);
const NEAR = [['昨天', 1], ['一周前', 7], ['四周前', 28]] as const;
export function DayPick() {
  const now = today(), past = pastDay(), [wrong, setWrong] = useState(''), [busy, setBusy] = useState(false), day = past?.day ?? now;
  const see = (to: Day, shut: () => void) => leave(async () => {
    setBusy(true);
    setWrong('');
    try {
      await goDay(to);
      shut();
    } catch (error) {
      const { code, title, text } = troubleOf(error);
      setWrong(code === 'down' ? '无法连接看板服务，请稍后重试。' : code === 'check' ? text : `${title}。${text}`);
    } finally {
      setBusy(false);
    }
  });
  const menu = (shut: () => void) => (<div class="day-p">
      <p class="cap">查看过去某一天结束时的数据，只能查看，不能修改</p>
      <div class="picks">
        {NEAR.map(([name, n]) => <button type="button" key={name} class="pick" onClick={() => see(before(now, n), shut)}>{name}</button>)}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const d = String(new FormData(e.currentTarget).get('day'));
          if (!d) setWrong('请选择日期');
          else if (d > now) setWrong('不能选择今天以后的日期');
          else see(d, shut);
        }}
      >
        <input class="in num" type="date" name="day" aria-label="日期" max={now} defaultValue={past?.day ?? before(now, 1)} />
        <Btn type="submit" pri>{busy ? '正在打开…' : '查看'}</Btn>
      </form>
      {wrong && <p class="fd-e" role="alert"><Mark t="bad" />{wrong}</p>}
      {past && (
        <button
          type="button" class="mi one"
          onClick={() => leave(() => {
            shut();
            goDay(null);
          })}
        >
          {icon('left', 14)}<span>返回今天</span>
        </button>
      )}
    </div>);
  return (<Pop
      width="272px"
      button={(p) => (
        <button type="button" class={past ? 'top-day num on' : 'top-day num'} aria-label={`${past ? '正在查看' : '今天'} ${cn(day)}，查看其他日期的数据`} {...p}>
          {past && <span>查看</span>}<b>{cn(day)}</b>{wk(day)}{icon('down', 12)}
        </button>
      )}
    >
      {menu}
    </Pop>);
}

/* ───── 别人刚做了什么 ───── */

export function News() {
  const n = newsText(news()), first = news()[0]?.seq;
  useEffect(() => {
    if (first == null) return;
    const t = setTimeout(newsRead, 10_000);
    return () => clearTimeout(t);
  }, [first]);
  return (<div class="news-w" aria-live="polite">
      {n && (
        <div class="news" key={first}>
          <Mark t="p2" /><span class="sp"><b>{n.text}</b><span class="cap">{[n.at, n.more].filter(Boolean).join('，')}</span></span>
          <IconBtn icon="x" sm label="收起" onClick={newsRead} />
        </div>
      )}
    </div>);
}

/* ───── 打开 ───── */

/** 第一次取数：慢了写“正在打开”，打不开写原因和重试，好了画里面的 */
export function Boot({ children, ready }: { children: () => VNode; ready: () => void }) {
  const [state, set] = useState<'wait' | 'ok' | { title: string; text: string }>('wait'), [, draw] = useState(0);
  const go = () => {
    set('wait');
    start().then(
      () => {
        ready();
        set('ok');
      },
      (error) => {
        const { code } = troubleOf(error), why = error instanceof Error ? error.message : String(error);
        set({
          title: '看板暂时无法打开',
          text: code === 'down' ? '无法连接看板服务。请检查网络后重试；仍无法解决时，请联系看板管理员。' : `${why}。请稍后重试。`
        });
      }
    );
  };
  useEffect(() => {
    go();
    return on(() => draw((n) => n + 1));
  }, []);
  if (state === 'ok') return children();
  const button = <Btn pri icon="refresh" onClick={go}>重试</Btn>;
  return (<main class="boot">
      <div class="brand"><Logo />产能看板</div>
      {state === 'wait' ? <p class="mut" role="status">正在打开看板…</p> : <Empty title={state.title} action={button}>{state.text}</Empty>}
    </main>);
}
