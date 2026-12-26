// 分工、接单、协调（接 plan-work）
import { C, CB, D, S, T, act, eq, fresh, go, has, list, noBadText, ok, st, t } from './support/plan-check.ts';
import { m, sync, testOf } from './support/plan-line.ts';
import type { Day, Id } from '../src/plan/types.ts';

CB.store.reset();
fresh();
go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
/* 同步接口 7 人天、一个人，3/4、5、8、9、10、11、12 → 3/12。
   A 要 3/9：12－9＝晚 3 天。B 要 3/15：来得及。答 3/8：两边都来得及。
   别的组都答好：客户端 A 的两条 3/9，AndroidForC 3/15；A 的测试 3 人天，答 3/15；B 的测试 3 人天，答 3/18。
   A 的测试等同步接口：3/12 好 → 3/15、16、17，比封版晚 2 天，是被拖晚的，不另起一行。
   A 4 月班：封版 4/13，CloudE 往回 12、9、8、7 → 4/7，3/12 早得多 → 候选 4 月班。
   B 3 月班：AndroidForC 3/15 好，测试 16、17、18 → 3/18，封版 3/19 → 候选 3 月班。 */
t('加 31 测试还没估，开发不给绿的、不写“都来得及”，照样算现在就能接；测试估了照旧；哪天能好都带一句理由', () => {
  m('m3');
  const i = sync('c-ifa'),
    take = (w: Id, taskId: Id, pd: number) => go(w, 'work.reply', { items: [{ taskId, pd }] }, v => ({
      onlyReply: true,
      items: v.items.map(k => ({ ...k, assign: null }))
    })),
    look = (pd: number | null) => {
      const f = CB.act.form('work.reply', { items: [{ taskId: i, pd }] });
      return [CB.act.preview('work.reply', { ...f.vals, onlyReply: true }).rows![0], f.opts.rows[0].why] as const;
    };
  CB.store.setMe('dla');
  const [a, why] = look(3);
  eq(
    [a.text, a.tone, a.ok, 'unsure' in a && a.unsure, a.needs[0].unsure, why],
    ['3 月 12 日可提测，暂可满足 3 月 15 日封版，测试工作量待估', 'idle', true, '测试工作量待估', '测试', '组内最早 3 月 10 日有可用人力']
  );
  has(CB.saySaid(S(), C(), T(sync('c-cle')), D(3, 9)).text, '暂可满足 A · 3 月班、B · 3 月班封版，测试工作量待估');
  take('dla', i, 3);
  eq(CB.q.task(i)!.now, { text: '已接单，3 月 12 日可提测', sub: '测试工作量待估', tone: 'idle', mark: 'dash' });
  m('m3');
  take('tl', testOf('c-ifa'), 1);
  CB.store.setMe('dla');
  eq([look(3)[0].text, look(3)[0].tone], ['3 月 12 日可提测，可按期就绪', 'ok']);
  m('m4');
  CB.store.setMe('tlb');
  eq(
    CB.act.form('work.reply', { items: [{ taskId: testOf('c-afc'), pd: 2 }] }).opts.rows[0].why,
    '前序任务“消息同步 · CloudE 开发”预计 3 月 12 日完成；组内最早 3 月 17 日有可用人力'
  );
  for (const k of CB.store.scenes()) {
    CB.store.loadScene(k.id);
    for (const g of list(st().groups).filter(g => g.leadId)) {
      CB.store.setMe(g.leadId!);
      for (const w of CB.q.replies({ groupId: g.id })!.piles[0].rows)
        if (w.auto) {
          ok(w.auto.why, `${k.id} ${w.name} 没写理由`);
          ok(!w.auto.unsure || w.auto.tone !== 'ok', w.auto.text);
        }
    }
  }
});
t('加 32 几个人都能办的，回执合成一句“谁先办都行”“一人办了就行”，不重复；各做各的那份不合', () => {
  m('m1');
  const r = go('pm1', 'demand.create', {}, {
    name: '表盘提醒',
    contents: [{ name: '提醒', targets: [{ trainId: 'tc', shiftId: null, date: null }] }]
  });
  eq(r.next.map(n => [n.say, n.personIds]), [['SE 需为“表盘提醒”分工（SE 组长甲、SE 1、SE 2、开发组长乙中任一人处理即可）', ['sel', 'se1', 'se2', 'dlb']]]);
  m('m4');
  const q = go('tlb', 'work.reply', { items: [{ taskId: testOf('c-afc'), pd: 2 }] }, v => ({
    onlyReply: true,
    items: v.items.map(k => ({ ...k, assign: null }))
  }));
  eq(q.next.map(n => n.say), ['你需为“消息同步 · AndroidForC 测试”安排人数', '开发经理甲或乙需为“消息同步 · 火车 B”排期，由一人处理即可']);
  CB.store.reset();
  for (const w of CB.data.main) {
    const r = CB.data.play(w), l = r && r.receipt ? r.receipt.next.map(n => n.say) : [];
    eq(l.length, new Set(l).size);
    // 写给几个人的，要说清一个人办就行还是各办各的；只写给一个人的不这么说
    for (const n of r?.receipt?.next || []) eq((n.personIds || [n.personId]).length > 1, /一人处理即可|分别/.test(n.say), n.say);
  }
});
t('加 33 不是组长的人调了组里的人，组长收到一条，原来“晚 1 天”的算看过；定了人的被请提前，工作台给“早不了，回一句”', () => {
  m('m3');
  const i = sync('c-ifa'),
    take = (w: Id, taskId: Id, pd: number) => go(w, 'work.reply', { items: [{ taskId, pd }] }, v => ({
      onlyReply: true,
      items: v.items.map(k => ({ ...k, assign: null }))
    })),
    bell = () => {
      CB.store.setMe('dla');
      return CB.q.notices().rows;
    };
  take('dla', i, 3);
  take('tl', testOf('c-ifa'), 2);
  const late = bell()[0];
  has(late.title, '晚 1 天');
  eq(late.done, false);
  CB.store.setMe('dma');
  const row = CB.q.coord({ mine: true }).rows.find(k => k.taskId === i), a = row!.staff!.act;
  go('dma', a.type, a.payload, { reason: '赶一下' });
  const now = bell();
  eq([now[0].title, now[0].done], ['开发经理甲调整任务：消息同步 · IOSForA 开发，分配给开发 2、开发 6，已可按期就绪', false]);
  eq(now.find(k => k.id === late.id)!.done, true);
  go('dma', 'task.ratio', { taskId: i }, { ratio: 50, reason: '还有别的事' });
  has(bell()[0].title, '开发经理甲调整任务：消息同步 · IOSForA 开发，每天投入改为 50%，');
  const n = st().notices.length;
  go('dla', 'task.ratio', { taskId: i }, { ratio: 100 });
  ok(!st().notices.slice(n).some(k => k.to === 'dla'), '组长自己改的不告诉自己');
  go('dma', 'work.ask', { taskId: i }, { wantBy: D(3, 8) });
  CB.store.setMe('dla');
  const it = CB.q.home().todo.find(k => k.code === 'ask');
  eq(it!.acts.map(k => k.label), ['调整人员', '说明无法提前']);
  const f = CB.act.form('work.reply', it!.acts[1].payload);
  eq([f.vals.items[0].taskId, f.opts.rows[0].fixed], [i, true]);
  go('dla', 'work.reply', it!.acts[1].payload, v => ({ items: v.items.map(k => ({ ...k, reason: '两个人已经排满' })) }));
  eq(CB.q.home().todo.filter(k => k.code === 'ask'), []);
});
t('加 34 开始点一下就办，补记别的日子在“…”里；提测和更新剩余都摆出来，剩 0 或者到了那天提测在前；只说提测、测完', () => {
  m('m5');
  const i = sync('c-cle');
  CB.store.setMe('dev10');
  const it = () => {
    const h = CB.q.home();
    return [...h.todo, ...h.doing].find(k => k.id === `task:${i}`);
  };
  eq(it()!.acts.map(k => [k.label, k.once]), [['开始', true]]);
  eq(it()!.why, '用于 A · 3 月班、B · 3 月班，预计 3 月 9 日完成，当日即联调截止日');
  const back = CB.q.task(i)!.more.find(k => k.label === '补记开始日期');
  ok(back && !back.once);
  has(CB.act.form(back.type, back.payload).title, '补记开始日期');
  ok(CB.act.commit('task.start', { taskId: i }).ok, '不带日子也能直接存');
  eq(T(i).startedOn, D(3, 4));
  eq(it()!.acts.map(k => k.label), ['更新剩余工作量', '标记可联调'], '两列共用的和组长答的同一个词，不叫提测');
  go('dev10', 'task.left', { taskId: i }, { left: 0 });
  eq(it()!.acts.map(k => k.label), ['标记可联调', '更新剩余工作量']);
  eq(it()!.acts[0].type, 'task.finish');
  m('m5');
  go('dev10', 'task.start', { taskId: i });
  CB.store.advanceTo(D(3, 9));
  CB.store.setMe('dev10');
  eq([it()!.title, it()!.acts[0].label], ['消息同步 · CloudE 开发：今日应可联调', '标记可联调']);
  CB.store.advanceTo(D(3, 10));
  eq([it()!.title, it()!.why], ['消息同步 · CloudE 开发：已到期', '请标记可联调；尚未完成的，请更新剩余工作量']);
  m('m5');
  CB.store.setMe('t1');
  const k = CB.q.home().doing[0];
  eq([k.why, k.acts.map(a => a.label)], ['剩余 2 人天，预计 3 月 5 日完成，测试截止日 3 月 15 日（封版日）', ['更新剩余工作量', '测试通过', '退回修改']]);
});
t('加 35 协调的件数、对不上的处数、最早封版的是哪班一处给；等回复三个组起才写数；晚的那段带名字和天数；没选齐叫选、选齐叫改；测试的名字写给哪一列', () => {
  m('m4');
  CB.store.setMe('dma');
  const q = CB.q.coord({ mine: true });
  eq([q.n, q.nDate, q.line, q.seal!.text], [2, 1, '2 项待协调，其中 1 项为就绪日延期，1 条需求待各组回复', '火车 A · 3 月班将于 3 月 15 日封版']);
  eq(q.nDate, q.rows.filter(r => r.miss.length).length);
  eq(CB.q.shift('ta-3')!.take.gaps.map(g => [g.name, g.late]), [['消息同步 · CloudE 开发', 3]]);
  eq(CB.q.shift('tb-3')!.take.text, '待测试二组回复');
  m('m3');
  eq(CB.q.shift('tb-3')!.take.text, '待 3 个组回复');
  const maps = st().shifts['ta-3'].maps, nm = () => CB.act.name('version.map', { shiftId: 'ta-3' });
  ok(maps.every(k => k.versionId));
  eq(nm(), '调整部件版本');
  maps[0].versionId = null;
  eq(nm(), '选择部件版本');
  eq(CB.act.form('version.map', { shiftId: 'ta-3' }).now, []);
});
t('加 36 试算认前面组长答的日子：点之前看到哪天能测完，提交以后就是那天；斜纹也落在那几天', () => {
  m('m3');
  const one = (w: Id, taskId: Id, readyOn: Day | null, pd: number) => go(w, 'work.reply', { items: [{ taskId, pd }] }, v => ({
    onlyReply: true,
    items: v.items.map(k => ({ ...k, ...(readyOn ? { readyOn } : {}), assign: null }))
  })),
    dev = sync('c-afc'),
    k = testOf('c-afc');
  one('dlb', sync('c-cle'), D(3, 12), 7);
  one('dla', dev, D(3, 18), 3);
  eq(CB.ests(C()).find(q => q.taskId === dev)!.days, [D(3, 16), D(3, 17), D(3, 18)]);
  CB.store.setMe('tlb');
  const f = CB.act.form('work.reply', { items: [{ taskId: k, pd: 3 }] }),
    v = { onlyReply: true, items: f.vals.items.map(q => ({ ...q, assign: null })) },
    pv = CB.act.preview('work.reply', v).rows![0];
  eq([f.opts.rows[0].autoOn, pv.text, pv.tone], [D(3, 23), '3 月 23 日可完成测试，测试晚 4 天（B · 3 月班）', 'bad']);
  has(f.opts.rows[0].why, '前序开发预计 3 月 18 日完成');
  go('tlb', 'work.reply', v);
  eq([T(k).reply!.readyOn, C().task[k].end], [D(3, 23), D(3, 23)]);
  // 测试一组同一毛病：开发答 3 月 17 日，原因说的是它，不是更早好的那条
  m('m3');
  one('dlb', sync('c-cle'), D(3, 12), 7);
  one('dla', sync('c-ifa'), D(3, 17), 3);
  CB.store.setMe('tl');
  const q = CB.act.form('work.reply', { items: [{ taskId: testOf('c-ifa'), pd: 2 }] }).opts.rows[0];
  has(q.why, '前序开发预计 3 月 17 日完成');
  ok(q.autoOn! >= D(3, 19));
});
t('加 37 通用：每条等回复的任务，试算的日子等于照它提交以后的日子', () => {
  let n = 0, free = 0;
  const bad: unknown[] = [];
  for (const id of ['m3', 'm4', 'm5', 's0', 's4', 's6']) {
    m(id);
    for (const k of list(st().tasks).filter(k => k.state === '等分配' && k.groupId && S().hand(k).code !== '退回')) {
      const pd = k.pd || 3;   // 不随火车的、只有 SE 写了日子的也算
      m(id);
      const w = st().groups[k.groupId!].leadId!, q = CB.trial(C(), [k.id], [{ taskId: k.id, pd }])[0];
      if (!q.end || q.fixed) continue;
      if (!C().needsOf(k).some(y => y.shiftId)) free++;
      go(w, 'work.reply', { items: [{ taskId: k.id, pd }] }, v => ({ onlyReply: true, items: v.items.map(i => ({ ...i, assign: null })) }));
      n++;
      if (C().task[k.id].end !== q.end) bad.push([id, k.id, k.name, k.phase, q.end, C().task[k.id].end, q.as]);
    }
  }
  eq(bad, []);
  ok(n > 20, `只试了 ${n} 条`);
  ok(free > 0, '没试到不随火车的');
  m('m3');
  const text = (pd: number) => {
    CB.store.setMe('dlb');
    const f = CB.act.form('work.reply', { items: [{ taskId: 'K1302', pd }] });
    return CB.act.preview('work.reply', { ...f.vals, onlyReply: true }).rows![0];
  };
  ok(/^3 月 \d+ 日可.+，可按期就绪，截止日为 3 月 31 日$/.test(text(2).text), text(2).text);
  eq(text(2).needs[0].shiftId, null);
  const w = CB.saySaid(S(), C(), T('K1302'), D(4, 2));
  ok(/，晚于截止日（3 月 31 日）2 天$/.test(w.text), w.text);
});
t('加 38 已经定了人的测试，不挂到还没估人天的开发后面；开发接单估了人天再挂上，日子往后挪就告诉测试组长', () => {
  fresh('newAr');
  const was = { ...C().task.K103 };
  go('se1', 'source.refresh', { scope: 'all' });
  const k = list(st().tasks).find(q => q.phase === '开发' && q.arNos.includes('AR-5131'))!.id;
  eq([T('K103').after.includes(k), C().task.K103.end], [false, was.end]);
  go('se1', 'work.split', { demandId: 'D1' }, v => ({ rows: v.rows.filter(r => r.id === k).map(r => ({ ...r, groupId: 'gcl' })) }));
  eq(T('K103').after.includes(k), false, '分到组、还没估，也不挂');
  const by = () => C().needsOf(T(k)).map(w => w.by);
  eq([by(), C().task.K103.end], [[D(3, 10)], was.end], '没挂也按挂上以后算哪天要；测试自己的日子不受影响');
  go('dla', 'work.reply', { items: [{ taskId: k, pd: 8 }] }, v => ({
    onlyReply: true,
    items: v.items.map(q => ({ ...q, assign: null, readyOn: D(3, 16) }))
  }));
  ok(T('K103').after.includes(k));
  ok(C().task.K103.end! > was.end!);
  CB.store.setMe('tl');
  eq(CB.q.notices().rows[0].title, '前序任务工作量已确定：多端已读同步开发，客户端组回复 3 月 16 日可提测。受此影响，“Android 多端同步测试”由 3 月 15～17 日调整为 3 月 17～19 日');
  fresh('newAr');
  go('se1', 'source.refresh', { scope: 'all' });
  const i2 = list(st().tasks).find(q => q.phase === '开发' && q.arNos.includes('AR-5131'))!.id;
  go('se1', 'work.split', { demandId: 'D1' }, v => ({ rows: v.rows.filter(r => r.id === i2).map(r => ({ ...r, groupId: 'gcl' })) }));
  eq(T('K103').soon, [i2], '没挂上的先另记着');
  CB.store.setMe('dla');
  const f = CB.act.form('work.reply', { items: [{ taskId: i2, pd: 2 }] }),
    one = CB.act.preview('work.reply', { ...f.vals, onlyReply: true }).rows![0].text;
  go('dla', 'work.reply', { items: [{ taskId: i2, pd: 2 }] }, v => ({
    onlyReply: true,
    items: v.items.map(q => ({ ...q, assign: null }))
  }));
  eq(
    [one, CB.saySaid(S(), C(), T(i2), C().endOf(T(i2))).text, C().needsOf(T(i2))[0].by],
    ['3 月 11 日可提测，提测晚 1 天（Android · 9.3）', one, D(3, 10)],
    '点之前写的和点完的一样'
  );
  eq([T('K103').after.includes(i2), T('K103').soon], [true, undefined], '挂上了就不再另记');
});

noBadText();
