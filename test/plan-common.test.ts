// 每种写操作都能办成；预览、保存、回执说的一样
import {
  C, CB, D, G, J, S, T, act, eq, fit, fresh, go, has, list, no, noBadText, ok, once, scan, st, t, type Case
} from './support/plan-check.ts';
import { SCENES } from './support/plan-line.ts';
import { EACH } from './support/plan-samples.ts';
import type { FormFor, OpName, Payload } from '../src/plan/ops.ts';
import type { Id } from '../src/plan/types.ts';

CB.store.reset();
t(`每种写操作都能办成，预览不改数据、和保存一致（${Object.keys(CB.act.types).length} 种）`, () => {
  eq(Object.keys(CB.act.types).filter(k => !EACH[k]), []);
  const bad: string[] = [];
  for (const type in EACH) {
    fresh();
    try {
      const [p, set] = EACH[type];
      go('adm', type, typeof p === 'function' ? p() : p, set || {});
      once();
      scan(CB.q.home(), `${type} 之后的工作台`);
    } catch (e) {
      bad.push(`${type}：${(e as Error).message.split('\n')[0]}`);
    }
  }
  eq(bad, []);
});
t('排到请假那几天和排得超出，原因和按钮分开说', () => {
  fresh();
  CB.store.setMe('dla');
  const pv = <K extends OpName>(type: K, p: Payload<K>, set: Partial<Payload<K>>) => {
    const r = CB.act.preview(type, { ...CB.act.form(type, p).vals, ...set });
    return [r.needReason, r.force, r.forceText];
  },
    sw = (to: Id) => pv('task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: to });
  eq(sw('dev8'), ['开发 8 在 3 月 18～19 日请假，请填写原因', true, '仍然安排（请假期间）']);
  eq(sw('dev1'), ['负载将超出上限，请填写原因', true, '仍然安排（超出上限）']);
  eq(sw('dev6'), ['', false, '']);
  eq(
    pv('task.assign', { taskId: 'K109' }, { people: ['dev8'], ownerId: 'dev8', startOn: D(3, 8), pd: 10 }),
    ['开发 8 在 3 月 18～19 日请假，另有人员负载超限，请填写原因', true, '仍然安排（请假期间，超出上限）']
  );
});
t('取消、没填原因、没有权限：什么都不改', () => {
  fresh();
  const s0 = J(st());
  CB.store.setMe('dla');
  const f = CB.act.form('task.swap', { taskId: 'K501', fromId: 'dev3' }).vals;
  CB.act.preview('task.swap', Object.assign({}, f, { toId: 'dev1' }));
  eq(J(st()), s0);
  no('请填写调整原因', 'dm', 'plan.set', { items: [{ targetId: 'T3', shiftId: 'am-9.4' }] }, { reason: '' });
  const calls: [who: Id, ...Case][] = [
    ['dev5', 'task.finish', { taskId: 'K104' }],
    ['pm1', 'plan.set', { items: [{ targetId: 'T3' }] }],
    ['dev3', 'task.swap', { taskId: 'K501' }],
    ['tl', 'shift.board', { shiftId: 'am-9.3' }],
    ['dla', 'source.toggle', {}]
  ];
  for (const [p, type, x] of calls) {
    CB.store.setMe(p);
    const c = CB.act.can(type as string, x);
    eq(c.ok, false, `${p} 不该能办 ${type}`);
    ok(c.reason, '要说清谁能办');
  }
  eq(J(st()), s0);
});
t('选班次时说的“会怎样”，和真排上去以后算出来的一样', () => {
  const TONE: Partial<Record<string, string>> = { 赶不上: 'bad', 有风险: 'warn' }, SHOW: typeof TONE = { 赶不上: '预计延期', 有风险: '有风险' };
  let n = 0;
  SCENES(sc => {
    for (const g of list(st().targets).filter(g => C().live(g) && CB.manages(st(), st().people.dm, g.trainId)))
      for (const k of CB.act.form('plan.set', { items: [{ targetId: g.id }] }).opts.byTarget[g.id]) {
        const at = `${sc} ${g.id} ${k.short}：${k.hint}`;
        n++;
        ok(k.hint && k.tone, at);
        eq(k.now, g.plan === k.id, at);
        if (k.now) {
          has(k.hint, '当前计划');
          ok(k.tone === (TONE[fit(g.id)] || k.tone), at);
          continue;
        }
        const r = CB.simulate('plan.set', { items: [{ targetId: g.id, shiftId: k.id }], reason: '试' }, CB.store.person());
        ok(r.ok, at);
        const f = CB.sayer(r.calc).fit(g.id).code, gap = CB.sayer(r.calc).gap(g.id);
        ok(TONE[f] ? k.hint.includes(SHOW[f]!) : !/预计延期|有风险/.test(k.hint), `${at}，排上去以后是${SHOW[f] || f}`);
        eq(k.tone === 'bad', f === '赶不上', at);
        eq(/^晚 \d+ (?:个班次|天)/.test(k.hint), !!gap && gap.days > 0, at);
        if (gap && gap.days > 0) ok(k.tone !== 'ok' && k.tone !== 'idle', at);
      }
  });
  ok(n > 300, `只试了 ${n} 次`);
  fresh();
  CB.store.setMe('dm');
  const hint = <K extends OpName>(type: K, p: Payload<K>, f: (o: FormFor<K>['opts']) => object[]) => f(CB.act.form(type, p).opts).map(
    k => 'hint' in k && k.hint
  );
  eq(hint('plan.set', { items: [{ targetId: 'T3' }] }, o => o.shifts.am).slice(0, 2), ['期望班次（当前计划），预计延期：等待同步接口', '晚 1 个班次，预计按期']);
  has(hint('target.expect', { targetId: 'T3' }, o => o.shifts)[0], '当前期望');
  has(hint('train.stop', { trainId: 'a8' }, o => o.shifts)[0], '2 个目标中 1 个预计延期');
  eq(
    hint('content.add', { demandId: 'D1' }, o => o.trains[0].shifts).slice(0, 3),
    ['3 月 15 日封版，剩余 7 个工作日；已安排 7 条需求', '4 月 13 日封版，剩余 27 个工作日；已安排 1 条需求', '5 月 13 日封版，剩余 47 个工作日'],
    '按需求数，没有就不写'
  );
  eq(J(st()), J(CB.data.seed()), '试算改到了数据');
  const m = CB.q.migration({ trainId: 'a8', toTrainId: 'am' });
  eq(m.shifts.length, 4);
  ok(m.rows.filter(r => r.can.迁移.ok).every(r => r.shifts.every(k => k.hint)));
  CB.store.loadScene('s8');
  CB.store.setMe('dm');
  const o = CB.act.form('shift.board', { shiftId: 'am-9.3' }).opts;
  ok(o.rows.length > 3 && o.rows.every(r => r.nexts.length === 3 && r.nexts.every(k => k.hint)));
});
t('工作台：到期的在最前，红的在黄的前面，手上有活的不说“没有要办的”', () => {
  const RANK = ['bad', 'warn', 'ok', 'idle', 'done'], NOW = ['overdue', 'od', 'due', 'release', 'board', 'miss', 'seal', 'rr'];
  SCENES(sc => {
    for (const p of list(st().people).filter(p => p.active && p.roles.length)) {
      CB.store.setMe(p.id);
      const h = CB.q.home(), m = CB.q.mine(), at = `${sc} ${p.name}：${h.line}`;
      // 今天新来的接单排在同类最前，不跟着颜色排，但不在红的前面
      for (const a of [h.todo, h.watch]) {
        const rest = a.slice(a.findIndex(i => !NOW.includes(i.code)) < 0 ? a.length : a.findIndex(i => !NOW.includes(i.code)))
          .filter(i => !i.isNew)
          .map(i => RANK.indexOf(i.tone));
        eq(rest, rest.slice().sort(), `${at} ${a.map(i => `[${i.tone}]${i.title}`).join(' / ')}`);
        const bad = a.map(i => i.tone).lastIndexOf('bad');
        ok(!a.slice(0, Math.max(0, bad)).some(i => ['ok', 'idle'].includes(i.tone)), at);
      }
      if (m.doing.length || m.joined.length || m.now.length) for (const l of [h.line, m.line]) ok(!l.includes('暂无待处理事项'), at);
    }
  });
  const line = (p: Id) => {
    CB.store.setMe(p);
    return CB.q.home().line;
  };
  fresh();
  has(line('dev3'), '待处理 1 项 · 进行中 4 项');
  has(line('t1'), '进行中 1 项');
  has(line('dev5'), '参与中 1 项');
  line('dm');
  has(CB.q.home().todo[0].title, '同步接口联调预计晚 3 天');
  line('dlb');
  eq(CB.q.home().todo[0].tone, 'bad');
  line('pm1');
  ok(CB.q.home().todo.some(i => i.title === '消息撤回 · iOS 主线：未设置交付期望'));
});
t('目标的原因短句十个字以内；交付内容有一句期望、一句结论', () => {
  SCENES(sc => {
    for (const g of list(st().targets)) {
      const w = S().why(g.id), f = fit(g.id);
      ok(w.length <= 10, `${sc} ${g.id} ${w}`);
      if (['赶不上', '有风险', '没定人'].includes(f)) ok(w, `${sc} ${g.id} ${f}没有原因`);
      if (['赶得上', '不用看'].includes(f)) eq(w, '');
    }
    for (const r of CB.q.matrix({}).rows)
      for (const k of r.contents) ok(k.line && k.tone && (k.expectText || !C().targetsOf(k.id).some(g => !g.withdrawn)), `${sc} ${k.name}`);
  });
  fresh();
  const k = (n: string) => CB.q.matrix({}).rows.flatMap(r => r.contents).find(q => q.name === n)!,
    all = list(st().targets).map(g => S().why(g.id));
  for (const w of ['等待同步接口', '开发 3 负载超限', '待确认返修', '登录票据接口计划延后', '3 项任务待分配']) ok(all.includes(w), w);
  has(k('多端同步').expectText, '产品期望 3 月');
  has(k('多端同步').line, 'Android 预计晚 1 个班次，等待同步接口');
  eq(k('多端同步').tone, 'bad');
  eq(k('消息撤回').expectText, '研发添加，产品未设置期望');
  has(k('消息撤回').line, 'iOS 未排期，全部发布日期待定');
  eq(k('消息置顶与免打扰').expectText, '两列火车的期望不同');
  eq(CB.q.demand('D1')!.contents.find(q => q.name === '多端同步')!.line, k('多端同步').line);
});
t('组的结论把请假和超出分开；变化先说这次改的，再说谁超出、哪个目标变了，说明放最后', () => {
  fresh();
  const g = () => CB.q.group('gcl')!;
  has(CB.q.teams({}).groups.find(q => q.id === 'gcl')!.line, '开发 3 在 3 月 4～9 日已排 120%，2 项待接单，4 项待分配');
  CB.store.setMe('dla');
  const r = act('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev8', reason: '开发 3 忙不过来' }).receipt!.changes,
    at = (w: string) => r.findIndex(l => l.includes(w));
  eq(at('3 月 4 日起由开发 8 接手'), 0);
  eq(at('不再超出'), 1);
  ok(at('期间请假') === 2 && at('配合测试任务一并转给开发 8') > 2);
  eq(at('3 月 3 日及以前的投入仍计入开发 3'), r.length - 1);
  for (const l of [CB.q.teams({}).groups.find(q => q.id === 'gcl')!.line, CB.q.teams({}).line]) {
    has(l, '开发 8 在 3 月 18～19 日请假，期间仍安排了工作');
    ok(!/负载超限|超出上限/.test(l), l);
  }
  fresh();
  const s = act('dlb', 'task.ratio', { taskId: 'K104' }, { ratio: 100, reason: '赶一赶' });
  ok(s.ok);
  {
    const c = s.receipt!.changes, i = c.findIndex(l => l.includes('预计 9.4 → 9.3'));
    ok(i > 0 && i < c.findIndex(l => l.includes('3 月 3 日及以前的投入按原比例计算')), c.join('\n'));
  }
});
t('发布了的、测试日子已经过去的班次，不再说全量测试还没定人', () => {
  SCENES(sc => {
    for (const k of list(st().shifts)) {
      const f = CB.q.shift(k.id)!.full, y = C().shift[k.id];
      if (!y.testFrom || !(k.released || C().today > y.testTo!)) continue;
      ok(f.past && !/没定|还差|没安排|待分配|待安排|尚缺|仍缺|人力缺|未安排|尚未/.test(J([f.line, f.rows])) && !f.noPeople && !f.gap, `${sc} ${k.id} ${f.line}`);
      ok(!CB.q.tests().noPeople.some(q => q.shiftId === k.id), `${sc} ${k.id}`);
    }
  });
});
t('分配：人选说的日子就是保存以后的日子；默认打开不超出、不用写原因', () => {
  fresh();
  CB.store.setMe('dla');
  const f = CB.act.form('task.assign', { taskId: 'K1102' }), k = f.opts.people.find(q => q.id === f.vals.people[0])!;
  eq([f.vals.people[0], f.vals.startOn, f.opts.by], ['dev8', D(3, 10), '平台带的']);
  eq(k.fitFrom, f.vals.startOn);
  has(k.fitText, '3 月 10 日起可安排');
  for (const w of list(st().tasks).filter(q => q.state === '等分配' && q.phase !== '配合测试')) {
    fresh();
    const lead = st().groups[w.groupId!].leadId!;
    CB.store.setMe(lead);
    const v = CB.act.form('task.assign', { taskId: w.id }).vals;
    if (!v.pd || !(v.people.length || v.count)) continue;
    const pv = CB.act.preview('task.assign', v);
    ok(pv.ok && !pv.forceText && pv.rows![0].ok, `${w.id} ${J(pv.errors)} ${pv.rows![0].text}`);
    act(lead, 'task.assign', { taskId: w.id }, v);
    eq([C().task[w.id].start, C().task[w.id].end], [pv.rows![0].start, pv.rows![0].end], w.id);
  }
  fresh();
  CB.store.setMe('dla');
  for (const q of CB.act.form('task.assign', { taskId: 'K1101' }).opts.people) {
    if (!q.fitFrom) {
      ok(q.fitText);
      continue;
    }
    const pv = CB.act.preview('task.assign', {
      ...CB.act.form('task.assign', { taskId: 'K1101' }).vals,
      people: [q.id],
      ownerId: q.id,
      startOn: q.ok ? null : q.fitFrom
    });
    ok(pv.rows![0].ok, `${q.name} ${q.fitText}，${pv.rows![0].text}`);
  }
});
t('分配几条：后面的看得见前面占上的人；没平台建议的按空闲挑；有一行没填好，别的照样有结论', () => {
  for (const [me, groupId, n, by] of [['dla', 'gcl', 4, '平台带的'], ['tl', 'gta', 5, '按空闲挑的']] as const) {
    fresh();
    CB.store.setMe(me);
    const f = CB.act.form('task.assignMany', { groupId }), pv = CB.act.preview('task.assignMany', f.vals);
    eq(f.opts.rows.length, n);
    ok(f.opts.rows.some(r => r.by === by) && f.opts.rows.every(r => r.on ? r.item.people.length : r.note));
    ok(pv.ok && !pv.forceText && pv.rows!.every(r => r.ok), J(pv.rows!.map(r => r.text)));
    const bad = CB.act.preview('task.assignMany', { items: f.vals.items.map((k, i) => (i ? k : { ...k, people: [] })) });
    ok(!bad.ok);
    eq(bad.rows![0].text, '请选择人员');
    ok(bad.rows!.slice(1).every(r => r.start && r.text));
    ok(act(me, 'task.assignMany', { groupId }, f.vals).ok);
    for (const r of pv.rows!) eq(C().task[r.taskId].end, r.end);
  }
});
t('这几班挤不挤：排上去要的人天跟着涨，人手不够就说差几人天，试排不改数据', () => {
  fresh();
  const was = J(st()),
    a = CB.q.room({}),
    at = (l: typeof a, id: Id) => l.find(k => k.shiftId === id)!,
    b = at(CB.q.room({ items: [{ targetId: 'T111', shiftId: 'am-9.4' }] }), 'am-9.4'),
    a4 = at(a, 'am-9.4'),
    need = (k: typeof a[number]) => k.groups.reduce((n, g) => n + g.need, 0);
  eq(J(st()), was);
  eq(b.count, [1, 2]);
  eq(a4.count, [1, 1]);
  eq(need(b) - need(a4), ['K1101', 'K1103'].reduce((n, i) => n + (T(i).pd || T(i).suggest!.pd), 0));
  ok(!a.some(k => k.seal < C().today || st().shifts[k.shiftId].released));
  eq(at(a, 'am-9.6').text, '暂无交付计划');
  const all = at(
    CB.q.room({ items: list(st().targets).filter(g => C().live(g) && !g.merged).map(g => ({ targetId: g.id, shiftId: 'a8-8.6' })) }),
    'a8-8.6'
  );
  eq(all.tone, 'bad');
  ok(/缺 [\d.]+ 人天/.test(all.text), all.text);
  SCENES(sc => {
    for (const k of CB.q.room({}))
      for (const g of k.groups) ok(g.need > 0 && g.free >= 0 && (g.tone === 'bad') === (g.need > g.free), `${sc} ${k.name} ${g.text}`);
  });
});
t('要先处理的：同一个原因只说一条，到点的在最前，已经封版的不再催赶不赶得上', () => {
  fresh();
  CB.store.setMe('dm');
  const l = CB.q.versionTodo();
  eq(l.filter(q => q.title.includes('开发 3 在 3 月 4～9 日已排 120%')).map(q => q.n), [4]);
  ok(l.every(q => q.title && q.why && q.to));
  SCENES(sc => {
    const r = CB.q.versionTodo(), n = r.map(q => q.id);
    eq(new Set(n).size, n.length, sc);
    const w = r.map(q => q.title + q.why);
    eq(new Set(w).size, w.length, sc);
    const i = r.findIndex(q => !/^(rel|board|miss|seal):/.test(q.id));
    ok(i < 0 || r.slice(i).every(q => !/^(rel|board|miss|seal):/.test(q.id) && C().shift[q.shiftId].seal > C().today), sc);
  });
  CB.store.loadScene('s8');
  CB.store.setMe('dm');
  const h = CB.q.home().todo.map(q => q.title);
  for (const q of CB.q.versionTodo({ trainIds: CB.q.myTrains().ids }).filter(k => /^(board|miss|rel):/.test(k.id)))
    ok(h.includes(q.title), `工作台里没有“${q.title}”`);
});
t('记合入、定上车、确认发布：表单里有逐条的，和办完的结果一样', () => {
  fresh();
  CB.store.setMe('dm');
  const m = CB.act.form('target.merge', { shiftId: 'am-9.3' });
  eq(m.title, '登记合入：Android 主线 · 9.3');
  eq(m.vals.targetIds, ['T72']);
  ok(m.opts.rows.every(r => !G(r.id).merged && (r.open.length > 0) === C().work(r.id).some(CB.isOpen)));
  const some = CB.act.form('target.merge', { targetIds: ['T3', 'T4', 'T6'] });
  eq([some.title, some.vals.targetIds, some.opts!.rows.map(r => r.id), some.now.length], [
    '登记合入：3 个交付目标',
    ['T3', 'T4', 'T6'],
    ['T3', 'T4', 'T6'],
    1
  ]);
  CB.store.loadScene('s8');
  CB.store.setMe('dm');
  const b = CB.act.form('shift.board', { shiftId: 'am-9.3' }), up = b.vals.items.filter(i => i.how === '上车').map(i => i.targetId);
  ok(b.opts.rows.every(r => r.demandId === C().demandOf(r.id).id && Array.isArray(r.open)));
  ok(act('dm', 'shift.board', { shiftId: 'am-9.3' }, b.vals).ok);
  CB.store.advanceTo(D(3, 25));
  const o = CB.act.form('shift.release', { shiftId: 'am-9.3' }).opts;
  eq(o.demands.map(d => d.id).sort(), [...new Set(up.map(i => C().demandOf(i).id))].sort());
  eq(o.on.map(q => q.id).sort(), up.sort());
  ok(o.off.length && o.off.every(q => !G(q.id).board));
  const rc = act('dm', 'shift.release', { shiftId: 'am-9.3' }, {});
  ok(rc.ok);
  for (const d of o.demands) ok(rc.receipt!.changes.includes(`${d.name}${d.text.replace("交付内容：", "交付内容，")}`), `${d.name}${d.text}`);
  ok(o.on.every(q => G(q.id).released) && o.off.every(q => !G(q.id).released) && o.open.every(q => CB.isOpen(T(q.id))));
  ok(o.full.every(q => list(st().targets).filter(g => g.contentId === q.id && !g.withdrawn).every(g => g.released)));
});

noBadText();
