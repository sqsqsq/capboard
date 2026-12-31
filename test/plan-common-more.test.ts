// 查询不互相影响；数据没了说得清；返修清单 C1～C35
import {
  C, CB, D, F, G, J, S, T, act, end, eq, fc, fresh, go, has, list, no, noBadText, ok, once, part, st, t, used
} from './support/plan-check.ts';
import { SCENES, type Todo } from './support/plan-line.ts';
import type { Id, Target } from '../src/plan/types.ts';
import type { Payload } from '../src/plan/ops.ts';

CB.store.reset();
t('全量测试按测试组人手分好，合计对得上；按空闲补的人不超；拆开的合计对得上，不多出假变化', () => {
  SCENES(sc => {
    for (const k of list(st().shifts)) {
      const y = C().shift[k.id];
      if (k.released || st().trains[k.trainId].status === '归档' || k.full.length || !y.testFrom || y.testFrom <= C().today) continue;
      const p = CB.act.form('full.set', { shiftId: k.id }).vals;
      eq(CB.act.preview('full.set', p).full!.gap, 0, `${sc} ${k.id}`);
    }
  });
  fresh();
  for (const name of ['测试三组', '测试四组', '测试五组']) {
    ok(act('adm', 'group.edit', {}, { name, kind: '测试', mode: '人数', headcount: 1, leadId: 'tl' }).ok);
    for (const id of ['am-9.4', 'a8-8.8'])
      eq(CB.act.preview('full.set', CB.act.form('full.set', { shiftId: id }).vals).full!.gap, 0, `${name} ${id}`);
  }
  fresh();
  CB.store.setMe('tl');
  const f = CB.act.form('full.set', { shiftId: 'am-9.4' }), pv = CB.act.preview('full.set', f.vals);
  eq(pv.full!.gap, 0);
  has(pv.full!.text, '（未分配人员）');
  ok(!pv.full!.text.includes('未分到组'), pv.full!.text);
  const v = { ...f.vals, rows: f.vals.rows.map((r, i) => ({ ...r, people: pv.full!.rows[i].fill })) };
  const p2 = CB.act.preview('full.set', v);
  ok(p2.ok && !p2.forceText && p2.full!.rows.every(r => !r.gap), J(p2.full!.rows));
  ok(f.opts.people.gta.every(q => q.bars.length === f.opts.days));
  const less = CB.act.preview('full.set', { ...v, rows: v.rows.map((r, i) => (i ? r : { ...r, pd: r.pd! - 1 })) });
  has(less.full!.text, '尚缺 1 人天（未分到组）');
  CB.store.setMe('dlb');
  const s = CB.act.form('task.split', { taskId: 'K104' }), q = CB.act.preview('task.split', s.vals);
  ok(q.split!.ok && q.split!.before === q.split!.after);
  eq(q.rows!.length, s.vals.rows.length);
  ok(!q.changes.some(l => /没有下游|没有 →|暂无 →|待定 →|无 →/.test(l)), q.changes.join('\n'));
  has(
    CB.act.preview('task.split', { ...s.vals, rows: s.vals.rows.map((r, i) => (i ? r : { ...r, pd: r.pd! + 1 })) }).split!.text, '多 1 人天'
  );
});
t('设置和测试安排各有一句结论：还差几样、几个申请；每一班先办哪件', () => {
  SCENES(sc => {
    const d = CB.q.settings(),
      n = d.checklist.filter(k => !k.ok && k.key !== 'source').length,
      w = list(st().applies).filter(a => a.status === '待批').length;
    eq(d.line === '各项配置已就绪', !n && !w, sc);
    if (n) has(d.line, `${n} 项配置待完善`);
    if (w) has(d.line, `${w} 个申请待审批`);
    for (const k of CB.q.tests().shifts) {
      eq(!!k.nextLine, !!k.next, sc);
      if (k.unassigned.length) has(k.nextLine, '待分配');
      else if (!k.back.length && k.full.gap > 0.05) has(k.nextLine, '全量测试尚缺');
    }
  });
});
t('同一天里先排期、再写期望也算分歧，两边首页都看得见；再排一次就是说好了；期望没变不受影响', () => {
  const gaps = (me: Id) => {
    CB.store.setMe(me);
    const h = CB.q.home();
    return [...h.todo, ...h.watch].filter(i => J(i).includes('晚于期望')).length;
  };
  fresh();
  go('dm', 'plan.set', { items: [{ targetId: 'T6', shiftId: 'im-9.2' }] });
  const n = [gaps('dm'), gaps('pm1')];
  go('pm1', 'target.expect', { targetId: 'T6' }, { shiftId: 'im-9.1' });
  eq(S().gap('T6')!.agreed, false);
  has(S().gap('T6')!.text, '晚于期望 30 天（晚 1 个班次）');
  eq([gaps('dm'), gaps('pm1')], n.map(k => k + 1));
  const old = J(G('T6').plans), keep = { items: [{ targetId: 'T6', shiftId: 'im-9.2' }] }, r = go('dm', 'plan.set', keep, { reason: '' });
  eq([S().gap('T6')!.agreed, G('T6').plan, J(G('T6').plans)], [true, 'im-9.2', old], '班次不变也能说好，不多记一次改期');
  has(r.title, '已确认计划');
  eq(r.notified, ['pm1']);
  eq([gaps('dm'), gaps('pm1')], n);
  no('计划未变化', 'dm', 'plan.set', keep, {});
  go('pm1', 'target.expect', { targetId: 'T6' }, { shiftId: 'im-9.3' });
  no('计划未变化', 'dm', 'plan.set', keep, {});
  go('pm1', 'target.expect', { targetId: 'T6' }, { shiftId: 'im-9.1' });
  go('dm', 'plan.set', { items: [{ targetId: 'T6', shiftId: 'im-9.3' }] }, { reason: '和产品说好了' });
  eq(S().gap('T6')!.agreed, true);
  CB.store.advanceTo(D(3, 5));
  go('pm1', 'target.expect', { targetId: 'T6' }, { shiftId: 'im-9.1' });
  eq(S().gap('T6')!.agreed, true, '期望没变，说好的还算');
});
t('确认返修：默认挑排得下的比例，都排不下说清哪天起行；按填的比例算；新冒出来的返修不写“没有 → ”', () => {
  fresh();
  CB.store.setMe('dev3');
  const f = CB.act.form('fix.confirm', { taskId: 'K803' });
  eq([f.vals.ratio, f.opts.fit.ok], [100, false]);
  has(f.opts.fit.text, '预计 3 月 16 日完成返修');
  ok(!CB.act.form('fix.confirm', { ...f.vals, left: 3 }).opts.fit.text.includes('3 月 16 日完成返修'), '改了要修多少，修完的日子跟着变');
  ok(CB.act.preview('fix.confirm', f.vals).forceText);
  const z = CB.act.preview('fix.confirm', { ...f.vals, ...f.opts.fit.soon });
  ok(!z.impact!.people.some(p => p.id === 'dev3' && p.over[1] > p.over[0]), J(z.changes));
  for (const id of ['K105', 'K501']) go('dla', 'task.swap', { taskId: id, fromId: 'dev3' }, { toId: 'dev2', reason: '让开发 3 修问题' });
  CB.store.setMe('dev3');
  const g = CB.act.form('fix.confirm', { taskId: 'K803' });
  eq([g.vals.ratio, g.opts.fit.ok, g.opts.fit.soon], [30, true, null]);
  go('dev3', 'fix.confirm', { taskId: 'K803' }, { reason: '复测那几天测试 2 也忙' });
  eq(C().overs('person', 'dev3'), []);
  eq([T('K803').ratio, T('K803').segs[0].ratio, used('dev3', D(3, 4))], [30, 30, 90]);
  fresh();
  go('t1', 'test.reject', { taskId: 'K604' }, { reason: '搜不到旧消息', fixIds: ['K601'] });
  const x = list(st().tasks).find(k => k.fixOf === 'K601')!,
    also = (CB.store.setMe(x.ownerId!), CB.act.form('fix.confirm', { taskId: x.id }).opts.others.filter(o => o.ok).map(o => o.targetId)),
    q = go(x.ownerId!, 'fix.confirm', { taskId: x.id }, { alsoTargetIds: also, reason: '一起修' });
  eq(also.length, 1);
  ok(!/没有 →|没定 →|暂无 →|待定 →|无 →/.test(J(q.changes)), J(q.changes));
});
t('拆开的几份先做完一份：写清还要等谁那一份；做完那份不催测试', () => {
  fresh();
  go('dla', 'task.split', { taskId: 'K1001' }, {});
  const k = (id: Id) => list(st().tasks).find(q => q.splitFrom === 'K1001' && q.ownerId === id)!.id;
  CB.store.setMe('dev2');
  const w = '测试须待以下工作完成：开发 8 负责的部分';
  ok(CB.act.form('task.finish', { taskId: k('dev2') }).now.includes(w));
  const r = go('dev2', 'task.finish', { taskId: k('dev2') }, {});
  ok(r.changes.includes(w));
  eq(r.next.map(n => n.personId), ['dev8']);
  CB.store.setMe('dev8');
  ok(!J(CB.act.form('task.finish', { taskId: k('dev8') }).now).includes('须待'));
  ok(!go('dev8', 'task.finish', { taskId: k('dev8') }, {}).changes.some(l => l.includes('须待')));
});
t('小处的说法：前后一样的变化不列；按人数算的组不说没定人；报告编号不填不提醒；每周一班', () => {
  fresh();
  CB.store.setMe('dla');
  const pv = (max: number) => CB.act.preview('person.edit', { ...CB.act.form('person.edit', { personId: 'dev6' }).vals, max }).changes;
  eq(pv(50).filter(l => l.startsWith('开发 6')), []);
  ok(pv(40).some(l => l.includes('每天已排 50%，超出上限 10 个百分点')), J(pv(40)));
  CB.store.setMe('tl');
  const c = CB.act.preview('full.set', CB.act.form('full.set', { shiftId: 'am-9.4' }).vals).changes;
  ok(c.includes('测试二组：全量测试 3 人天') && c.some(l => l.startsWith('测试一组') && l.includes('待分配')), J(c));
  CB.store.setMe('t1');
  eq(CB.act.preview('test.pass', CB.act.form('test.pass', { taskId: 'K604' }).vals).warnings, []);
  eq([1, 2].map(weeks => CB.say.cycle({ cycle: { kind: '每几周', weeks, weekday: 4 } })), ['每周四发布', '每 2 周的周四发布']);
  SCENES(sc => {
    for (const k of list(st().tasks).filter(q => q.phase === '配合测试' && CB.isOpen(q))) eq(CB.q.task(k.id)!.leftText, '随测试进行', sc);
  });
});
t('查询互不影响：换个参数再查一次，前一次的结果不变', () => {
  for (const sc of ['s0', 's8']) {
    CB.store.loadScene(sc);
    const s = st(), day = CB.base.addDays, a = C().today, ids = (o: object, q: string) => Object.keys(o).map((i): [string, Id] => [q, i]);
    const calls: [q: string, p?: object | Id][] = [
      ['timeline', { from: day(a, -10), to: day(a, 60) }],
      ['timeline', { from: day(a, -45), to: a }],
      ['timeline', { from: a, to: day(a, 20), archived: true }],
      ['demands', {}],
      ['matrix', {}],
      ['matrix', { trainId: 'am' }],
      ['trains'],
      ['plan', {}],
      ['plan', { only: 'late' }],
      ['room', {}],
      ['versionTodo', {}],
      ['teams', {}],
      ['teams', { days: 20 }],
      ['teams', { shiftId: 'am-9.3' }],
      ['tests'],
      ['settings'],
      ['mine'],
      ['home'],
      ['analysis', {}],
      ['migration', { trainId: 'a8', toTrainId: 'am', items: [] }],
      ...ids(s.trains, 'train'),
      ...ids(s.shifts, 'shift'),
      ...ids(s.demands, 'demand'),
      ...ids(s.tasks, 'task'),
      ...ids(s.groups, 'group'),
      ...ids(s.people, 'person')
    ];
    // 每种查询的参数不一样，这里按名字挨个叫
    const byName = CB.q as unknown as Record<string, (p?: never) => unknown>,
      run = ([q, p]: typeof calls[number]) => {
        ok(byName[q], q);
        return byName[q](p as never);
      },
      one = calls.map(run),
      was = one.map(J),
      two = calls.slice().reverse().map(run).reverse();
    calls.forEach((k, i) => {
      eq(J(one[i]) === was[i], true, `${sc} ${J(k)} 的结果被后来的查询改了`);
      eq(J(two[i]) === was[i], true, `${sc} ${J(k)} 再查一次不一样`);
    });
  }
});
t('办到一半东西没了：抽屉再问一次表单和预览都不报错，说清找不到了', () => {
  fresh();
  CB.store.keepPast();
  CB.store.setMe('adm');
  const no = {
    taskId: 'K0',
    targetId: 'T0',
    demandId: 'D0',
    shiftId: 'x',
    trainId: 'x',
    contentId: 'C0',
    personId: 'p0',
    groupId: 'g0',
    applyId: 'a0',
    diffId: 'q0',
    otherId: 'o0',
    leaveId: 'l0',
    needId: 'n0',
    srId: 's0',
    fromId: 'p0'
  };
  for (const type of Object.keys(CB.act.types)) {
    const can = CB.act.can(type, no);
    if (can.ok) continue;
    const f = CB.act.form(type, no), p = CB.act.preview(type, no);
    // 没了的只是可以不填的那一格（按 RR 引入时顺手指的需求）：表单照样给，话在 can 里说
    ok(f.title && (f.now.length === 1 || (can.code === 'input' && /已不存在/.test(can.reason))) && f.vals && f.opts, `${type}：${can.reason}`);
    ok(!p.ok && p.errors.length, type);
  }
  CB.store.setMe('dla');
  const f = CB.act.form('task.swap', { taskId: 'K9999' });
  eq(f.now, ['该内容已不存在，请刷新页面后重试']);
});
/* ---------- 返修清单 C1～C35 ---------- */
t('C1 定上车：一个面板定完，不上的当场改计划，首页每个班次一条', () => {
  CB.store.loadScene('s8');
  CB.store.setMe('dm');
  const on1 = () => CB.q.home().todo.filter(i => i.title.includes('Android 主线 · 9.3') || /未随.*9\.3/.test(i.title));
  eq(on1().length, 1);
  has(on1()[0].title, '8 个目标待确认上车');
  const f = CB.act.form('shift.board', { shiftId: 'am-9.3' }), how = (id: Id) => f.vals.items.find(i => i.targetId === id)!.how;
  eq(['上车', '先不定', '不上'].map(h => f.vals.items.filter(i => i.how === h).length), [2, 6, 0], '合入了的默认上车，别的不替人选');
  eq([how('T5'), how('T71'), how('T72')], ['上车', '上车', '先不定']);
  eq(f.opts.bulk!.text, '将这 6 项标为本班不上车');
  no('请填写本班不上车的原因', 'dm', 'shift.board', { shiftId: 'am-9.3' }, v => ({
    items: v.items.map(i => (i.targetId === 'T10' ? { ...i, how: '不上' } : i))
  }));
  const first = G('T10').firstPlan!.shiftId,
    set: Record<Id, [how: '上车' | '不上', next?: Id | null]> = {
      T5: ['上车'],
      T71: ['上车'],
      T62: ['上车'],
      T10: ['不上', 'am-9.4'],
      T16: ['不上', null]
    },
    r = go('dm', 'shift.board', { shiftId: 'am-9.3' }, v => ({
      items: v.items.map(i => (
        set[i.targetId] ? { ...i, how: set[i.targetId][0], nextId: set[i.targetId][1] === undefined ? i.nextId : set[i.targetId][1] } : i
      )),
      reason: '没做完'
    }));
  has(r.title, '上车 3 个，本班不上车 2 个，暂不确定 3 个');
  ok(G('T62').merged && G('T62').board, '没合入的选上车，一起记合入');
  eq([G('T10').plan, G('T10').firstPlan!.shiftId, G('T10').plans.slice(-1)[0].reason, G('T16').plan], ['am-9.4', first, '没做完', 'am-9.3']);
  eq(on1().map(i => i.code).sort(), ['board', 'replan']);
  has(on1().find(i => i.code === 'board')!.title, '3 个目标待确认上车');
  has(on1().find(i => i.code === 'replan')!.title, '后续班次待定');
  const d = CB.q.shift('am-9.3')!.settle;
  eq([d.T5.text, d.T10.text, d.T16.text], ['已上车', '未上车，已调整至 9.4', '未上车，后续班次待定']);
  CB.store.advanceTo(D(3, 25));
  go('dm', 'shift.release', { shiftId: 'am-9.3' });
  ok(CB.q.home().todo.some(i => i.code === 'replan'), '发布以后也不能把没定去处的丢了');
  fresh(null, D(3, 15));
  eq(CB.act.form('shift.board', { shiftId: 'am-9.3' }).opts.rows.find(r => r.id === 'T10')!.can.ok, false, '没有 RR 号的上不了');
  no('RR', 'dm', 'shift.board', { shiftId: 'am-9.3' }, v => ({
    items: v.items.map(i => (i.targetId === 'T10' ? { ...i, how: '上车' } : i))
  }));
  fresh();
  no('封版', 'dm', 'shift.board', { shiftId: 'am-9.3' }, {});
});
// 一件待办办的是哪几个目标、哪几条任务；定上车、记合入写的是班次，换成那一班手上的目标
const onWhat = (i: Todo) => {
  const a = i.act,
    p = (a?.payload || {}) as {
      shiftId?: Id; targetId?: Id; taskId?: Id; targetIds?: Id[]; taskIds?: Id[];
      items?: { targetId?: Id; taskId?: Id }[];
    },
    at = (f: (g: Target) => boolean) => list(st().targets).filter(g => g.plan === p.shiftId && !g.board && f(g)).map(g => g.id);
  return !a
    ? []
    : [
      ...(p.targetIds || []),
      ...(p.taskIds || []),
      ...(p.items || []).map(k => k.targetId || k.taskId),
      p.targetId, p.taskId,
      ...(p.shiftId && a.type === 'target.merge' ? at(g => !g.merged) : p.shiftId && a.type === 'shift.board' ? at(() => true) : [])
    ]
      .filter(Boolean)
      .map(id => `${a.type} ${id}`);
};
t('R1～R8 首页的字：标题、说明不超长，晚几天只说一遍，要留意的里没有绿的；没有两件待办办同一个目标的同一个动作；和期望比，计划和预计不一样时两个都说', () => {
  for (const { id: sc } of CB.store.scenes()) {
    CB.store.loadScene(sc);
    for (const p of CB.store.identities()) {
      CB.store.setMe(p.id);
      const h = CB.q.home(), did = new Map<string, string>();
      // 管火车的那几件，首页另按任务归成一行
      const boss = CB.q.boss(), show = (l: typeof h.todo) => l.filter(i => !boss || !CB.isBoss(i.id));
      for (const i of show([...h.todo, ...h.watch]))
        for (const w of new Set(onWhat(i))) {
          ok(!did.has(w), `${sc} ${p.name}：“${did.get(w)}”和“${i.title}”办的是同一件（${w}）`);
          did.set(w, i.title);
        }
      for (const k of ['todo', 'watch', 'doing'] as const)
        for (const i of show(h[k])) {
          const at = `${sc} ${p.name}：${i.title}｜${i.why}`, late = `${i.title}；${i.why}`.match(/晚 \d+ (?:个工作日|天)/g) || [];
          ok(i.title.length <= 34, `标题 ${i.title.length} 字，${at}`);
          ok(i.why.length <= (({ late: 66, need: 78 } as Record<string, number>)[i.code] ?? 60), `说明 ${i.why.length} 字，${at}`);
          eq(new Set(late).size, late.length, at);
          ok(!/(?<!不受)影响(?![：上使])/.test(at), at);
          if (k === 'watch') ok(i.tone !== 'ok', at);
        }
    }
  }
  fresh();
  const one = (id: Id, m: Id) =>
    [...CB.homeFor(C(), id), ...CB.seeAs(C(), st().people[id], () => CB.q.home(id).watch)].find(i => i.id === `need:${m}`)!;
  for (const m of ['K104', 'K1301']) eq([one('se1', m).title, one('se1', m).why], [one('dlb', m).title, one('dlb', m).why], 'SE 和组长一个说法');
  eq(one('se1', 'K104').why, '联调截止日为 3 月 9 日，按当前进度预计 3 月 12 日可联调。影响：多端同步 · Android 主线');
  eq(one('se1', 'K1301').why, '提测截止日为 3 月 9 日，计划 3 月 18 日完成；按当前进度预计 3 月 8 日完成，可按期');
  CB.store.setMe('dm');
  has(CB.q.home().watch.find(i => i.id === 'risk:T9')!.why, '登录票据接口计划 3 月 18 日完成，晚于截止日（3 月 9 日）9 天；预计 3 月 8 日完成，可按期');
  const src = () => {
    CB.store.setMe('adm');
    return CB.q.home().watch.filter(i => ['source', 'stale'].includes(i.code)).map(i => i.code);
  };
  eq(src(), ['stale']);
  go('dm', 'source.refresh', { scope: 'all' });
  eq(src(), [], '都正常的不进首页');
  go('adm', 'source.toggle', {}, { on: false });
  eq(src(), ['source']);
  fresh();
  eq([S().gap('T3')!.text, S().gap('T3')!.days], ['计划符合期望，预计晚 1 个班次', 0]);
  CB.store.setMe('dm');
  ok(!CB.q.plan({ only: 'dispute' }).rows.flatMap(r => r.targets).some(q => q.id === 'T3'), '“对不上”照旧只看计划');
});
t('同一个目标，需求、排期、版本三处先摆的动作一样：没加任务的先加任务，做完了的先记合入', () => {
  SCENES(sc => {
    for (const g of list(st().targets).filter(q => C().live(q))) {
      const w = C().work(g.id),
        a = CB.q.demand(C().demandOf(g.id).id)!.contents.flatMap(k => k.targets).find(q => q.id === g.id)!.acts.map(k => k.type),
        want = !w.length && !g.merged ? 'work.split' : !g.merged && w.every(k => !CB.isOpen(k)) ? 'target.merge' : 'plan.set';
      eq(a[0], want, `${sc} ${g.id}`);
      if (want === 'plan.set') ok(a.indexOf('target.merge') > a.indexOf('target.expect'), `${sc} ${g.id}`);
    }
  });
});
t('C2 工作台：标题里的数就是摆出来的加折起来的；折起来的一定有筛好的列表；今天封版、发布的不折', () => {
  for (const sc of ['s0', 's6', 's7', 's8', 's9', 's10']) {
    CB.store.loadScene(sc);
    for (const p of CB.store.identities()) {
      CB.store.setMe(p.id);
      const h = CB.q.home(), at = `${sc} ${p.name}`;
      for (const k of ['todo', 'watch', 'doing'] as const) {
        eq(h[k].reduce((n, i) => n + 1 + i.more, 0), h.counts[k], `${at} ${k}`);
        for (const i of h[k])
          if (i.more) {
            ok(i.moreTo && 'page' in i.moreTo, at);
            has(i.moreText, `另有 ${i.more} 项同类事项`);
          }
      }
      if (h.counts.todo) has(h.line, `待处理 ${h.counts.todo} 项`);
      if (h.counts.watch) has(h.line, `需关注 ${h.counts.watch} 项`);
      ok(!h.watch.some(i => ['doing', 'wait', 'joined'].includes(i.code)), at);
    }
  }
  CB.store.loadScene('s8');
  CB.store.advanceTo(D(3, 25));
  CB.store.setMe('dm');
  const c = CB.q.home().todo.filter(i => i.code === 'release');
  ok(c.length >= 2 && c.every(i => !i.more));
  const i = CB.q.home().todo.findIndex(k => k.title.includes('Android 主线 · 9.3 待确认发布') || (k.code === 'release' && k.tone === 'warn'));
  ok(i >= 0 && CB.q.home().todo.slice(0, i).every(k => k.tone === 'bad'), '今天该发布的排在逾期的后面第一个');
});
t('V17 C3 按版本引入：看板上有同名又没有 RR 号的，一定要人认；认了就关联上，原来的都不动', () => {
  fresh();
  const p = { shiftId: 'am-9.3' };
  CB.store.setMe('se1');
  const v = CB.act.form('import.version', { ...p, pullId: CB.pull.versions(p).id });
  eq(v.vals.match['RR-1103'], null);
  // 只勾了没认的这一条，拦下来
  const { srs } = v.opts.lookup!.rrs.find((g: { no: string }) => g.no === 'RR-1103')!, own = srs.flatMap((r: { no: string; ars: { no: string }[] }) => [r.no, ...r.ars.map(a => a.no)]);
  const only = CB.act.preview('import.version', { ...v.vals, manage: v.vals.manage.filter((no: string) => own.includes(no)) });
  eq([only.ok, only.toPick!.text], [false, '还有 1 项待选择']);
  // 和别的一起勾的，别的照常引入，这一条留着，回执上能接着处理
  const some = CB.act.preview('import.version', v.vals);
  eq([some.ok, some.held, some.brief!.find(k => k.name === '待确认，本次不引入')?.text], [true, ['RR-1103'], '1 条需求']);
  const first = go('se1', 'import.version', p, {});
  eq(first.act?.label, '继续处理其余 1 条');
  eq([st().srs[srs[0].no], st().demands.D10.rr, list(st().demands).some(d => d.rr === 'RR-1103')], [undefined, null, false], '没认的一条都不写');
  fresh();
  const old = J([G('T10'), T('K1001').people, T('K1001').left, used('dev2', D(3, 5))]), n = Object.keys(st().demands).length;
  go('se1', 'import.version', { ...p, match: { 'RR-1103': 'D10' } }, {});
  eq(st().demands.D10.rr, 'RR-1103');
  eq(list(st().demands).filter(d => d.name === '离线消息补拉').length, 1);
  eq(Object.keys(st().demands).length, n + 1, '只新建了看板上没有的那条');
  eq(T('K1001').arNos, ['AR-5170']);
  eq(J([G('T10'), T('K1001').people, T('K1001').left, used('dev2', D(3, 5))]), old);
  once();
  fresh();
  no('请确认是否为同一需求', 'pm1', 'import.rr', { rrNo: 'RR-1103' }, {});
  CB.store.setMe('pm1');
  eq(CB.act.preview('import.rr', CB.act.form('import.rr', { pullId: CB.pull.rr('RR-1103').id }).vals).toPick!.n, 1);
  go('pm1', 'import.rr', { rrNo: 'RR-1103', demandId: 'D10' }, {});
  eq([st().demands.D10.rr, list(st().demands).filter(d => d.name === '离线消息补拉').length], ['RR-1103', 1], '按 RR 引入也一样');
  fresh();
  go('pm1', 'import.rr', { rrNo: 'RR-1103' }, { isNew: true });
  eq(list(st().demands).filter(d => d.name === '离线消息补拉').length, 2);
  fresh();
  go('se1', 'import.version', { ...p, match: { 'RR-1103': 'new' } }, {});
  eq(list(st().demands).filter(d => d.name === '离线消息补拉').length, 2);
});
t('C4 平台后来才有的 AR：先对手加过的任务，不另外生成；几条可能的让人选', () => {
  const base = (two: boolean) => {
    fresh();
    go('pm1', 'demand.create', {}, {
      name: '语音转文字',
      contents: [{ name: '语音转文字', targets: [{ trainId: 'am', shiftId: 'am-9.4', date: null }] }]
    });
    const d = F().demand('语音转文字');
    go('pm1', 'demand.bindRR', { demandId: d }, { rrNo: 'RR-1120' });
    const ks = [0, ...(two ? [1] : [])].map(i => part('se1', d, '开发', 3, { name: `转写 ${i + 1}` }));
    go('dla', 'task.assign', { taskId: ks[0] }, { people: ['dev2'], ownerId: 'dev2', ratio: 50 });
    CB.store.setSourceMode('newAr');
    go('pm1', 'source.refresh', { scope: 'rr', id: d });
    return { d, ks, q: list(st().diffs).find(q => q.kind === '新增 SR' && q.demandId === d)!.id };
  };
  const dev = (d: Id) => list(st().tasks).filter(k => k.demandId === d && k.phase === '开发' && k.state !== '已取消').length;
  let b = base(false);
  CB.store.setMe('se1');
  const f = CB.act.form('diff.handle', { diffId: b.q });
  eq(f.opts.ars.map(a => [a.no, a.pick]), [['AR-5180', b.ks[0]]]);
  has(f.opts.ars[0].text, '关联已有任务“转写 1 开发”');
  go('se1', 'diff.handle', { diffId: b.q }, {});
  eq(T(b.ks[0]).arNos, ['AR-5180']);
  eq([dev(b.d), T(b.ks[0]).people], [1, ['dev2']]);
  b = base(false);
  go('se1', 'diff.handle', { diffId: b.q }, { bind: { 'AR-5180': 'new' } });
  eq([T(b.ks[0]).arNos, dev(b.d)], [[], 2], '可以改成另加一条');
  b = base(true);
  no('请选择要关联的任务', 'se1', 'diff.handle', { diffId: b.q }, {});
  go('se1', 'diff.handle', { diffId: b.q }, { bind: { 'AR-5180': b.ks[1] } });
  eq([T(b.ks[1]).arNos, dev(b.d)], [['AR-5180'], 2]);
  once();
});
t('D7 平台上共用的 SR：引入、处理时当场勾给哪几列用，没有的列一起加上', () => {
  const tg = (no: string) => list(st().targets).filter(g => st().srs[no]?.serve.includes(g.id)).map(g => g.trainId).sort();
  fresh();
  CB.store.setMe('se1');
  const f = CB.act.form('import.rr', { pullId: CB.pull.rr('RR-1125').id }), no1 = Object.keys(f.opts.serveOf);
  eq(no1.length, 1);
  const k = no1[0], from = f.opts.serveOf[k].filter(c => c.shiftText).map(c => c.trainId);
  ok(from.length > 1);
  eq(f.vals.serveTrains[k], [], '几列都在用、又看不出给谁的，不替人勾');
  ok(f.opts.serveOf[k].every(c => c.name && c.color && st().trains[c.trainId].status === '运行'));
  go('se1', 'import.rr', { rrNo: 'RR-1125' }, { serveTrains: { [k]: from } });
  eq(tg(k), [...from].sort());
  ok(list(st().targets).filter(g => st().srs[k].serve.includes(g.id)).every(g => !g.plan && g.hint));
  fresh();
  const r = go('se1', 'import.rr', { rrNo: 'RR-1125' }, { serveTrains: { [k]: ['im'] } });
  eq(tg(k), ['im']);
  ok(r.changes.some(l => l === '收藏接口：适用于 iOS 主线'));
  fresh();
  has(go('se1', 'import.rr', { rrNo: 'RR-1125' }, { serveTrains: { [k]: [] } }).changes.join('；'), '收藏接口：适用火车待选择');
  eq(tg(k), []);
});
t('C5 已做只算到昨天，还要从今天起算；没更新过剩余的，加起来就是估的量', () => {
  const num = (k: Id) => {
    const q = CB.q.task(k)!;
    return [+q.spentText.match(/[\d.]+/)![0], q.left];
  };
  fresh();
  eq(num('K1001'), [1, 4]);
  CB.store.advanceTo(D(3, 8));
  eq(num('K1001'), [3, 2]);
  fresh();
  go('dla', 'task.assign', { taskId: 'K109' }, { startOn: null, people: ['dev2'], ownerId: 'dev2', ratio: 30, reason: '先排上' });
  go('dev2', 'task.start', { taskId: 'K109' });
  for (const d of [D(3, 4), D(3, 9), D(3, 12)]) {
    CB.store.advanceTo(d);
    const [a, b] = num('K109');
    ok(Math.abs(a + b - T('K109').pd) < 0.01, `${d}：已做 ${a}，还要 ${b}，估 ${T('K109').pd}`);
  }
  fresh();
  CB.store.setMe('dev3');
  const p = CB.act.form('task.left', { taskId: 'K301' }).opts.split;
  eq([p.yesterday, p.today, p.after], [2.4, 0.3, 2.1]);
  has(p.text, '截至昨日剩余 2.4 人天，今日按 30% 投入，完成 0.3 人天，今日后剩余 2.1 人天');
});
t('C6 拆开以后，拆之前做的照样算进已投入，工作安排里留一行', () => {
  fresh();
  CB.store.advanceTo(D(3, 8));
  const spent = () => CB.q.demand('D10')!.contents[0].targets[0].spent, was = spent();
  eq(+was, 3);
  go('dla', 'task.split', { taskId: 'K1001' }, {});
  eq(spent(), was);
  has(CB.q.demand('D10')!.phases.find(p => p.phase === '开发')!.before[0].text, '拆分前，3 月 3～5 日，已完成 3 人天');
});
t('C7 没连上、没取全的，回执不算“好了”，都记进刷新记录', () => {
  for (const [m, tone, part] of [['normal', 'ok', '全部'], ['missing', 'warn', '部分'], ['noauth', 'warn', '部分'], ['down', 'idle', '没连上']]) {
    fresh();
    CB.store.setSourceMode(m);
    const n = st().refresh.runs.length, last = J(st().refresh.last), r = go('dm', 'source.refresh', { scope: 'all' });
    eq([r.tone, st().refresh.runs.length, st().refresh.runs[0].part], [tone, n + 1, part], m);
    if (m === 'down') eq(J(st().refresh.last), last, '没连上的不算取过');
  }
});
t('C8 撤出以后加回同一列：还是原来那个目标，期望、首次计划、任务都接得上，要重新排', () => {
  for (const by of ['加回来', '勾上同一列']) {
    fresh();
    const old = J([G('T3').firstPlan, G('T3').expect]), n = Object.keys(st().targets).length;
    go('dm', 'target.withdraw', { targetId: 'T3' }, { reason: '先不做' });
    eq(CB.q.task('K102')!.servesText.includes('已撤出'), true);
    eq(CB.q.demand('D1')!.contents.flatMap(k => k.targets).find(q => q.id === 'T3')!.acts.map(a => a.type), ['target.restore']);
    if (by === '加回来') go('dm', 'target.restore', { targetId: 'T3' });
    else go('dm', 'content.edit', { contentId: G('T3').contentId }, { addTrains: [{ trainId: 'am', shiftId: null, date: null }] });
    eq(Object.keys(st().targets).length, n, by);
    eq([J([G('T3').firstPlan, G('T3').expect]), G('T3').plan, G('T3').withdrawn], [old, null, null]);
    eq(T('K102').serves, ['T3']);
    ok(st().logs.some(l => l.text.includes('重新纳入：')) && st().logs.some(l => l.text.includes('撤出交付目标：')));
  }
});
t('C9 新增的 SR 默认放进已有的内容，同名要拦；重复引入不发通知、不写“接下来”', () => {
  fresh();
  go('pm1', 'import.rr', { rrNo: 'RR-1120' }, {});
  const d = list(st().demands).find(q => q.rr === 'RR-1120')!.id,
    n = st().notices.length,
    r = go('pm1', 'import.rr', { rrNo: 'RR-1120' }, {});
  eq([st().notices.length, r.next], [n, []]);
  CB.store.setSourceMode('newAr');
  go('pm1', 'source.refresh', { scope: 'rr', id: d });
  const q = list(st().diffs).find(q => q.kind === '新增 SR' && q.demandId === d)!.id;
  CB.store.setMe('se1');
  eq(CB.act.form('diff.handle', { diffId: q }).vals.contentId, C().contentsOf(d)[0].id);
  no('已存在', 'se1', 'diff.handle', { diffId: q }, { contentId: null, contentName: C().contentsOf(d)[0].name });
  ok(go('se1', 'diff.handle', { diffId: q }, { contentId: null, contentName: '语音设置' }).changes.some(l => l.includes('新增交付内容“语音设置”')));
});
t('C11、C22 没给期望的单算一类；排期默认选产品期望的那班，赶不上才往后并说清；排不了的列出来', () => {
  fresh();
  const p = CB.q.plan({}), all = p.rows.flatMap(r => r.targets), mute = all.filter(q => !q.expect);
  eq(p.counts.noexpect, mute.length);
  eq(CB.q.plan({ only: 'noexpect' }).rows.flatMap(r => r.targets).length, mute.length);
  ok(CB.q.plan({ only: 'dispute' }).rows.flatMap(r => r.targets).every(q => q.expect));
  CB.store.setMe('dm');
  const f = CB.act.form('plan.set', { items: ['T6', 'T111', 'T112', 'T113'].map(targetId => ({ targetId })) });
  eq([f.vals.items.length, f.opts.rest.map(i => i.shiftId)], [0, ['im-9.2', 'am-9.4', 'im-9.2']], '组里还没说日子的不默认勾；勾上先用部件版本对上的那班，没有就用试算的');
  has(f.opts.rest[0].text, '部件版本对应 iOS 主线 · 9.2');
  has(f.opts.rest[1].text, '初步估算最早可排 Android 主线 · 9.4');
  has(f.opts.why.T111, '预计延期');
  eq(f.opts.cannot.map(k => k.targetId), ['T113']);
  has(f.opts.cannot[0].text, '待分工');
  go('pm1', 'target.expect', { targetId: 'T6' }, { shiftId: 'im-9.2' });
  CB.store.setMe('dm');
  eq(CB.act.form('plan.set', { items: [{ targetId: 'T6' }] }).vals.items[0].shiftId, 'im-9.2', '能早也先按期望的排');
});
t('C12 计划和预计：一样只写一个，不一样两个都写，各处一个说法', () => {
  SCENES(sc => {
    for (const g of list(st().targets)) {
      const w = S().plan(g.id), f = fc(g.id);
      if (g.withdrawn) eq(w, '已撤出');
      else if (!C().live(g)) eq(w, S().no((g.released || g.board)!.shiftId));
      else if (!g.plan) eq(w, '未排期');
      else eq(w, f === g.plan ? S().no(g.plan) : CB.sp(`计划 ${S().no(g.plan)}，预计${f ? ` ${S().no(f)}` : '后面的班次还没排'}`), `${sc} ${g.id}`);
    }
  });
  fresh();
  has(CB.q.task('K102')!.servesText, 'Android · 计划 9.3，预计 9.4');
});
t('C13 天数、人天有上下限，名字限长，排不完就说排不完', () => {
  fresh();
  const bad = (pd: number) => ({ rows: [F().row('D11', '开发', 'gcl', pd, { targetIds: ['T111'] })] });
  no('工作量超过 999 人天', 'se1', 'work.split', { demandId: 'D11' }, bad(99999));
  no('工作量须大于 0 人天', 'se1', 'work.split', { demandId: 'D11' }, bad(-3));
  no('0～20 天', 'dm', 'shift.patch', { trainId: 'am' }, { testDays: -3 });
  no('0～999', 'dm', 'shift.patch', { trainId: 'am' }, { testPd: 6000 });
  no('最多 20 个字', 'dm', 'train.add', {}, { name: '车'.repeat(21), firstOn: D(4, 20) });
  no('最多 40 个字', 'pm1', 'demand.create', {}, { name: '需'.repeat(41) });
  const k = part('se1', 'D11', '开发', 200, { targetIds: ['T111'] });
  const r = act('dla', 'task.assign', { taskId: k }, { people: ['dev6'], ownerId: 'dev6', ratio: 20, startOn: null, reason: '先占着' });
  ok(r.ok);
  eq(C().task[k].end, null);
  has(CB.q.task(k)!.datesText, '超出 2027 年日历范围，暂无法排期');
});
t('C14、C15 回执“接下来”写的人，工作台上真有这件事；办完了通知自动算看过', () => {
  fresh();
  go('t1', 'test.reject', { taskId: 'K604' }, { reason: '搜不到旧消息', fixIds: ['K601'] });
  const k = list(st().tasks).find(q => q.fixOf === 'K601')!, n = () => CB.q.notices(k.ownerId).rows.find(r => r.title.includes('测试已退回'))!;
  eq([n().done, n().read], [false, false]);
  go(k.ownerId!, 'fix.confirm', { taskId: k.id }, { reason: '挤一挤' });
  eq([n().done, n().read], [true, true]);
  CB.store.loadScene('s0');
  for (const w of CB.data.walk) {
    const r = CB.data.play(w);
    if (r && r.receipt)
      for (const q of r.receipt.next) ok(CB.homeFor(C(), q.personId!).length > 0, `${w.act}：${q.name}工作台上没有事，却写了“${q.say}”`);
  }
  fresh();
  CB.store.advanceTo(D(3, 25));
  CB.store.setMe('dm');
  const m = () => CB.q.notices('dm').rows.find(r => (
    r.to && 'id' in r.to && r.to.id === 'am-9.3' && r.title.startsWith('Android 主线 · 9.3 计划今日发布')
  ))!;
  eq(m().done, false);
  go('dm', 'shift.release', { shiftId: 'am-9.3' });
  eq(m().done, true);
});
t('C16 先摆哪个动作：没到收尾先摆更新剩余，到日子了先摆收尾的；测试到日子首页两个都有', () => {
  fresh();
  CB.store.setMe('dev3');
  eq(CB.q.task('K301')!.acts[0].type, 'task.left');
  CB.store.setMe('t1');
  eq(CB.q.task('K604')!.acts.map(a => a.type), ['task.left', 'test.pass', 'test.reject']);
  CB.store.advanceTo(end('K604')!);
  eq(CB.q.task('K604')!.acts.map(a => a.type), ['test.pass', 'test.reject', 'task.left']);
  eq(CB.q.home().todo.find(i => i.id === 'task:K604')!.acts.map(a => a.type), ['test.pass', 'test.reject']);
});
t('C18 补丁能修还没发布的班次，要排在它后面', () => {
  fresh();
  CB.store.setMe('dm');
  const f = CB.act.form('shift.patch', { trainId: 'am', repairOf: 'am-9.3' });
  eq(f.vals.no, '9.3.1');
  ok(f.vals.release > C().shift['am-9.3'].release);
  has(f.opts.bases.find(b => b.id === 'am-9.3')!.name, '（计划 3 月 25 日发布）');
  no('须晚于该日期', 'dm', 'shift.patch', { trainId: 'am', repairOf: 'am-9.3' }, { release: D(3, 24) });
  ok(go('dm', 'shift.patch', { trainId: 'am', repairOf: 'am-9.3' }, {}).title);
  const g = CB.act.form('shift.add', { trainId: 'am', after: 'am-9.4' });
  eq(g.vals.no, '', '插一班的版本号让人填');
  ok(g.vals.release > C().shift['am-9.4'].release && g.vals.release < C().shift['am-9.5'].release);
});
t('C19 确认返修：先说赶不赶得上；别人因此超出只提示，不要修的人写原因', () => {
  fresh();
  CB.store.setMe('dev3');
  const f = CB.act.form('fix.confirm', { taskId: 'K803' }), p = CB.act.preview('fix.confirm', { ...f.vals, ...f.opts.fit.soon });
  has(p.lateText, '计划 9.3（3 月 15 日封版），预计 9.4');
  eq([p.needReason, p.forceText], ['', '']);
  ok(p.warnings.some(w => w.includes('测试 2') && w.includes('保存后通知测试组长甲')));
  ok(CB.act.preview('fix.confirm', f.vals).needReason, '自己超出还是要写');
});
t('C20 引入时先不定产品是谁：不派给引入的人，开发经理一条待办；定了就到这个人', () => {
  fresh();
  go('dm', 'import.version', { shiftId: 'am-9.3', match: { 'RR-1103': 'new' } }, {});
  const ds = list(st().demands).filter(d => !d.by);
  eq(ds.length, 2);
  ok(!CB.homeFor(C(), 'dm').some(i => i.code === 'expect'));
  const i = CB.homeFor(C(), 'dm').filter(q => q.code === 'owner');
  eq(i.length, 1);
  has(i[0].title, '2 条需求未指定产品负责人');
  has(CB.q.demand(ds[0].id)!.head.by, '产品负责人待定');
  go('dm', 'demand.owner', i[0].act!.payload as Payload<'demand.owner'>, v => ({ items: v.items.map(k => ({ ...k, byId: 'pm2' })) }));
  ok(ds.every(d => st().demands[d.id].by === 'pm2'));
  ok(CB.homeFor(C(), 'pm2').some(q => q.code === 'expect'));
});
t('C21 加任务一次加几条，先后自动配好，缺什么说一声', () => {
  fresh();
  const r = go('se1', 'work.split', { demandId: 'D11' }, {
    rows: ([['设计', 'gse', 1], ['开发', 'gcl', 3], ['测试', 'gta', 2]] as const).map(
      ([phase, g, pd]) => F().row('D11', '开发', g, pd, { phase, targetIds: ['T113'], name: '8.x 多语言' })
    )
  });
  const k = (ph: string) => list(st().tasks).find(q => q.serves.includes('T113') && q.phase === ph);
  eq([k('开发')!.after, k('测试')!.after], [[k('设计')!.id], [k('开发')!.id]]);
  eq(r.title, '已向 3 个组派发 3 项任务，等待 2 位组长回复');
  fresh();
  ok(
    go('se1', 'work.split', { demandId: 'D11' }, { rows: [F().row('D11', '开发', 'gcl', 3, { targetIds: ['T113'] })] }).changes.some(
      l => l.includes('暂无测试任务')
    )
  );
});
t('C23 全量测试：跨组也能选人，没补齐能先存，待办留到补齐', () => {
  fresh();
  CB.store.setMe('tl');
  const has1 = () => CB.homeFor(C(), 'tl').some(i => i.id === 'full:am-9.3');
  ok(has1());
  const f = CB.act.form('full.set', { shiftId: 'am-9.3' });
  ok(f.opts.people.gta.every((p, i, a) => !i || a[i - 1].free >= p.free));
  const r = go('tl', 'full.set', { shiftId: 'am-9.3' }, v => ({
    rows: v.rows.map(k => ({ ...k, people: f.opts.fill[k.groupId!] || k.people }))
  }));
  has(r.title, '尚缺 1.5 人天');
  eq(r.tone, 'warn');
  eq(r.next.map(n => n.say), ['尚缺 1.5 人天，由测试组长甲、测试组长乙、测试经理甲补充，补齐前持续在工作台提醒']);
  ok(has1(), '没补齐，待办还在');
  ok(CB.homeFor(C(), 'tm').some(i => i.id === 'full:am-9.3'));
  SCENES(sc => {
    for (const k of list(st().shifts).filter(
      k => !k.released && st().trains[k.trainId].status !== '归档' && C().shift[k.id].testFrom! > C().today
    )) {
      const sh = CB.q.shift(k.id)!.full;
      if (!(sh.short > 0.05)) continue;
      CB.store.setMe('tl');
      const owe = CB.act.preview('full.set', { shiftId: k.id, rows: k.full }).full!.owe;
      eq(owe.includes('补齐前持续在工作台提醒'), CB.homeFor(C(), 'tl').some(i => i.id === `full:${k.id}`), `${sc} ${k.id} ${owe}`);
      if (!owe.includes('持续')) ok(/\d 日起在工作台提醒/.test(owe), owe);
    }
  });
  fresh();
  CB.store.setMe('tl');
  const f4 = CB.act.form('full.set', { shiftId: 'am-9.4' }),
    v4 = { ...f4.vals, rows: f4.vals.rows.map(k => ({ ...k, people: f4.opts.fill[k.groupId!] || [] })) };
  eq(CB.act.preview('full.set', v4).full!.owe, '');
  const r4 = go('tl', 'full.set', { shiftId: 'am-9.4' }, v4);
  eq([r4.tone, r4.next], ['ok', []]);
  fresh();
  go('tl', 'full.set', { shiftId: 'am-9.3' }, v => ({ rows: v.rows.map(k => ({ ...k, people: f.opts.fill[k.groupId!] || k.people })) }));
  has(CB.homeFor(C(), 'tl').find(i => i.id === 'full:am-9.3')!.title, '尚缺 1.5 人天');
});
t('C24 停用：默认去都赶得上的那一班，写清为什么；影响和回执从同一个班次写起', () => {
  fresh();
  CB.store.setMe('dm');
  const f = CB.act.form('train.stop', { trainId: 'a8' });
  ok(f.vals.items.filter(i => i.how === '迁移').every(i => CB.tryShift(C(), i.targetId, f.vals.toShiftId!).fits));
  has(f.opts.why, '最早可选 9.4');
  const r = act('dm', 'train.stop', { trainId: 'a8' }, { reason: '并到主线' }).receipt!;
  ok(
    r.changes.some(l => l.includes('计划由 Android 8.x 维护线 · 8.6 改为 Android 主线 · 9.4')) && !r.changes.some(l => /预计 (Android )?8\.x/.test(l)),
    J(r.changes)
  );
  ok(CB.act.preview('train.archive', { trainId: 'a8' }));
});
t('C26、C29～C35 其余几处', () => {
  fresh();
  go('dm', 'target.merge', { targetIds: ['T72'] });
  go('dm', 'shift.add', { trainId: 'am' });
  CB.store.setMe('dm');
  const ch = CB.q.changes();
  ok(ch.length >= 2 && ch[0].title.includes('新增班次') && ch[0].when === '今日' && ch[0].to);
  CB.store.setMe('pm1');
  eq(CB.q.changes(3).length <= 3, true);
  go('dm', 'target.withdraw', { targetId: 'T4a' }, { reason: '不做了' });
  CB.store.advanceTo(D(3, 30));
  const a = CB.q.analysis({});
  ok(a.unconfirmed.length >= 2);
  has(a.unconfirmedText, '已过发布日，尚未确认发布');
  ok(CB.q.trains({}).rows.every(r => r.status !== '运行' || r.acts.some(k => k.type === 'train.remove')));
  has(CB.q.trains({}).rows.find(r => r.id === 'am')!.acts.find(k => k.type === 'train.remove')!.reason, '已有交付记录');
  fresh();
  {
    const r = go('dla', 'person.edit', { personId: 'dev1' }, { active: false });
    has(r.title, '已更新人员信息');
    ok(!r.changes.some(l => l.startsWith('开发 1：')), r.changes.join('；'));
  }
  ok(CB.homeFor(C(), 'dla').some(i => i.code === 'left' && i.title.includes('开发 1')));
  ok(CB.q.settings().checklist.every(k => k.why && !k.why.includes(k.title)));
  fresh();
  CB.store.setSourceMode('version');
  go('dm', 'source.refresh', { scope: 'all' });
  const q = list(st().diffs).find(k => k.kind === '版本' && k.status === '等处理')!;
  CB.store.setMe('dm');
  const f = CB.act.form('diff.handle', { diffId: q.id });
  eq(f.vals.how, '不影响');
  ok(f.vals.reason);
  no('请填写调整计划的原因', 'dm', 'diff.handle', { diffId: q.id }, { how: '改计划', reason: '' });
  {
    fresh();
    go('dm', 'train.add', {}, { name: '赶不及的', cycle: { kind: '每月', day: 10 }, firstNo: '1.0' });
    const s1 = C().shiftsOf(F().train('赶不及的'));
    ok(s1.every(k => C().shift[k.id].seal >= C().today), '封版日已经过了的班次不排');
    go('adm', 'apply.reject', { applyId: 'ap1' }, { reason: '找错人了' });
    eq(st().applies.ap1.status, '已驳回');
  }
  for (const w of ['RR', 'SR', 'AR', '部件版本', '合入', '封版', '上车', '众测', '全量测试']) ok(CB.say.term(w), w);
  const v = CB.q.matrix({}).rows;
  ok(v.every(r => r.verdict.text && r.contents.every(k => k.verdict.text && k.verdict.tone)));
});
t('权限等级：产品 1，开发/SE/测试 2，SE 组长/测试经理/测试组长 3，开发经理/开发组长 4，管理员 5', () => {
  fresh();
  eq(
    ['pm1', 'dev1', 'se1', 't1', 'sel', 'tm', 'tl', 'dm', 'dla', 'adm'].map(i => CB.levelOf(st().people[i])),
    [1, 2, 2, 2, 3, 3, 3, 4, 4, 5]
  );
});
t('十个角色的工作台都有内容，按钮都点得动；参与人不出现只有负责人能办的事', () => {
  for (const sc of ['s0', 's6', 's7', 's8', 's10']) {
    CB.store.loadScene(sc);
    for (const p of CB.store.identities()) {
      CB.store.setMe(p.id);
      const h = CB.q.home();
      ok(h.todo.length + h.watch.length + h.links.length > 0 && h.line, `${sc} ${p.name} 是空的`);
      eq(new Set([...h.todo, ...h.watch].map(i => i.id)).size, h.todo.length + h.watch.length, `${sc} ${p.name} 有重复的`);
      for (const i of h.todo)
        if (i.act) {
          ok(i.act.ok, `${sc} ${p.name}：${i.title} 他办不了`);
          CB.act.form(i.act.type, i.act.payload);
        }
    }
  }
  fresh();
  CB.store.setMe('dev5');
  ok(!CB.q.home().todo.some(i => J(i).includes('K104')));
  ok(CB.q.mine().joined.some(k => k.id === 'K104'));
  eq(CB.q.mine().joined.find(k => k.id === 'K104')!.acts.some(a => a.ok), false);
  eq([...new Set(CB.store.identities().flatMap(p => p.roles))].length, 10);
});
t('推日子和一天天推结果一样，不能往回', () => {
  fresh();
  CB.store.advanceTo(D(3, 12));
  const a = J(st());
  fresh();
  for (let d = D(3, 5); d <= D(3, 12); d = CB.base.addDays(d, 1)) CB.store.advanceTo(d);
  eq(J(st()), a);
  CB.store.advanceTo(D(3, 1));
  eq(J(st()), a);
  const n = st().notices.filter(x => x.text.includes('今日应开始：证书更换 · 换证书开发')).length;
  eq(n, 1, '到日子只提醒一次');
});
t('重置回到起点，数据没被改过', () => {
  CB.store.reset();
  eq(J(st()), J(CB.data.seed()));
  eq(CB.store.me().id, 'dma');
});

noBadText();
