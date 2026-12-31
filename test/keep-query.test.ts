// 各页要显示的数：回看过去、自己选一段日子、经常排多、从提出到上线、即将空出、不发车、看板以外的依赖、按旧编号搜索。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Entry } from '../src/data/store.ts';
import { act, homeFor } from '../src/plan/act.ts';
import { calc } from '../src/plan/calc.ts';
import { within, type Ctx } from '../src/plan/ctx.ts';
import { q } from '../src/plan/query.ts';
import { sayer } from '../src/plan/say.ts';
import type { Day, FrozenDay, FrozenItem, Id, Past, State } from '../src/plan/types.ts';
import { upgradeState } from '../src/plan/upgrade.ts';
import saved from './fixtures/upgrade-120.json' with { type: 'json' };
import { config } from './support/d1.ts';
import { board } from './support/keep.ts';

/** 在这份数据里看一眼 */
const at = <T>(state: State, me: Id, look: () => T, more: Partial<Ctx> = {}): T => within({ state, me: state.people[me], ...more }, look);
const row = (used: number, cap = 100, items: FrozenItem[] = [], leave = '') => ({ used, cap, leave, items });
const day = (people: FrozenDay['people'], groups: FrozenDay['groups'] = {}): FrozenDay => ({ v: 2, people, groups });

test('H-15 H-16 团队页从某一天看起：过去的照当天冻结的，今天起照现在排的；没有记录的那天标出来', async (t) => {
  const b = await board(t),
    s = b.state,
    [task] = Object.values(s.tasks).filter((k) => k.groupId && k.people.length),
    who = task.people[0],
    gid = task.groupId!;
  const past: Past = {
    '2027-03-01': day({ [who]: row(130, 100, [[task.id, 100, gid, 1], ['删掉的', 30]]) }, { [gid]: { used: 160, cap: 300 } }),
    '2027-03-02': day({ [who]: row(0, 0, [], '请假') }, { [gid]: { used: 0, cap: 200 } }),
  };
  const see = (from?: Day) => at(s, 'dm', () => q.person(who, { days: 5, from })!, { past });
  const back = see('2027-03-01'), bars = back.bars;
  assert.deepEqual(bars.map(({ date }) => date), ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05']);
  assert.deepEqual(bars.slice(0, 3).map(({ used, cap, over, leave, none }) => [used, cap, over, leave, !!none]), [
    [130, 100, 30, '', false],
    [0, 0, 0, '请假', false],
    [0, 0, 0, '', true]
  ]);
  assert.deepEqual(bars[0].items.map(({ kind, id, ratio }) => [kind, id, ratio]), [['任务', task.id, 100], ['需求外工作', '删掉的', 30]]);
  // 今天起的两天，和不翻页时看到的一样
  assert.deepEqual(bars.slice(3), see().bars.slice(0, 2));
  // 结论和排多的那几天只说选的这一段；过了的不给按钮
  assert.equal(back.overs[0].text, at(s, 'dm', () => sayer(calc(s)).sp(`${s.people[who].name}在 3 月 1 日已排 130%，超出上限 30 个百分点`)));
  assert.deepEqual(back.overs[0].items.flatMap(({ acts }) => acts), []);
  // 组只记了总数：认得出是谁的分开写，合起来还是当天那个数
  const g = at(s, 'dm', () => q.group(gid, { days: 1, from: '2027-03-01' })!, { past });
  assert.deepEqual([g.days, g.bars[0].used, g.bars[0].cap, g.bars[0].items.map(({ ratio }) => ratio)], [
    ['2027-03-01'],
    160, 300,
    [100, 60]
  ]);
  assert.match(
    at(s, 'dm', () => q.teams({ days: 1, from: '2027-03-01' }), { past }).line,
    new RegExp(`${s.people[who].name} ?在 3 月 1 日已排 130%`)
  );
});

test('H-16 自己选以后的一段：全量测试那几天照实算，结论只说这一段', async (t) => {
  const b = await board(t),
    { c, state: s } = b,
    [shift] = c.shiftsOf('am').filter(({ id }) => c.shift[id].testFrom && c.shift[id].testFrom! > c.today && s.shifts[id].full.length);
  const from = c.shift[shift.id].testFrom!, gid = shift.full[0].groupId, g = b.see('tm', (x) => x.group(gid, { days: 2, from }));
  assert.equal(g.days[0], from);
  assert.deepEqual(g.bars.map(({ used }: { used: number }) => used), g.days.map((d: Day) => c.gday(gid, d).used));
  assert.ok(g.bars[0].items.some(({ kind }: { kind: string }) => kind === '全量测试'));
  for (const o of g.overs) assert.ok(o.from >= g.days[0] && o.to <= g.days[1]);
});

test('H-09 经常排多：最近几个工作日里，按当天冻结的数排多不少于几天的人和组；天数照配置，改了名单也不变', async (t) => {
  const b = await board(t),
    s = structuredClone(b.state),
    days = ['2027-02-24', '2027-02-25', '2027-02-26', '2027-03-01', '2027-03-02', '2027-03-03'];
  const past: Past = Object.fromEntries(
    days.map((d, i) => [
      d,
      day({ dev1: row(i < 4 ? 120 : 100), dev2: row(i < 2 ? 150 : 50), dev3: row(20, 0) }, {
        cli: { used: i ? 700 : 100, cap: 600 },
        不在了的组: { used: 9, cap: 1 }
      },)
    ])
  );
  const often = (windowDays: number, minDays: number) => at(
    s, 'dm',
    () => q.analysis().often,
    { past, limits: { freeSoonWorkdays: 10, overload: { windowDays, minDays } } }
  );
  const cli = Object.keys(s.groups).includes('cli');
  const all = often(60, 3);
  assert.deepEqual([all.window, all.min, all.seen], [60, 3, 6]);
  assert.deepEqual(all.rows.map(({ personId, groupId, days: n }) => [personId ?? groupId, n]), [
    ['dev3', 6],
    ...cli ? [['cli', 5]] : [],
    ['dev1', 4]
  ]);
  // 只看最近 3 个工作日
  assert.deepEqual(often(3, 1).rows.map(({ personId, groupId, days: n }) => [personId ?? groupId, n]), [
    ['dev3', 3],
    ...cli ? [['cli', 3]] : [],
    ['dev1', 1]
  ]);
  assert.deepEqual(at(s, 'dm', () => q.analysis().often), { window: 60, min: 12, seen: 0, rows: [] });
});

test('H-13 从提出到上线：按已发布的目标算自然日，一半在几天以内、最久的在前；没发布的不算', async (t) => {
  const b = await board(t), { lead, current } = b.see('dm', (x) => x.analysis());
  const { state: s, c } = b,
    want = Object.values(s.targets)
      .filter((g) => g.released && g.released.on >= '2027-01-01' && g.released.on <= s.today)
      .map((g) => (Date.parse(g.released!.on) - Date.parse(c.demandOf(g.id).on)) / 864e5)
      .sort((x, y) => y - x);
  assert.ok(want.length > 1);
  assert.deepEqual(lead.rows.map(({ days }: { days: number }) => days), want);
  assert.equal(lead.rows.length, current.d);
  assert.ok(want.filter((n) => n <= lead.mid).length * 2 >= want.length && want.filter((n) => n < lead.mid).length * 2 < want.length);
  assert.deepEqual(b.see('dm', (x) => x.analysis({ from: '2026-01-01', to: '2026-01-02' }).lead), { mid: 0, rows: [] });
});

test('4.8 即将空出：最后一件做完的下一个工作日起没有安排，看几天照配置；后面还有别的、请假的、按人数的组都不列', async (t) => {
  const b = await board(t),
    free = (n = 10, s = b.state) => at(
      s, 'dm',
      () => q.teams().groups.flatMap(({ freeSoon }) => freeSoon),
      { limits: { freeSoonWorkdays: n, overload: { windowDays: 60, minDays: 12 } } }
    );
  const [one] = free();
  assert.ok(one, '演示数据里有人快空出来');
  const { c } = b,
    mine = Object.values(b.state.tasks).filter((k) => k.people.includes(one.personId) && !['已完成', '已取消'].includes(k.state)),
    last = mine.map((k) => c.task[k.id].end!).sort().at(-1)!;
  assert.equal(one.on, c.cal.next(last));
  assert.equal(c.pday(one.personId, one.on).used, 0);
  assert.ok(!free(1).some(({ personId }) => personId === one.personId) || one.on === c.today);
  // 空出来以后又请了假，或者排了别的事
  const away = structuredClone(b.state), busy = structuredClone(b.state);
  away.people[one.personId].leaves.push({ id: 'L-试', from: one.on, to: one.on, why: '年假' } as State['people'][Id]['leaves'][number]);
  busy.others['O-试'] = { id: 'O-试', name: '值班', personId: one.personId, groupId: null, count: 1, ratio: 50, from: one.on, to: one.on };
  for (const s of [away, busy]) assert.ok(!free(10, s).some(({ personId }) => personId === one.personId));
});

test('C-08 H-68 不发车的班：写“不发车”，不算进行中、待确认发布，也不催全量测试；空班过了发布日能确认发布，也能设为不发车', async (t) => {
  const b = await board(t),
    { c, state: s } = b,
    empty = c.shiftsOf('am').find(
      (k) => !k.released && !Object.values(s.targets).some((g) => g.plan === k.id || g.board?.shiftId === k.id) && c.shift[k.id].testFrom
    )!;
  const { release } = c.shift[empty.id];
  await b.to(c.cal.next(release));
  const before = b.see('dm', (x) => x.shift(empty.id));
  assert.equal(before.stateWord, '待确认发布');
  assert.deepEqual(
    before.acts.filter(({ type }: { type: string }) => type === 'shift.release').map(({ ok }: { ok: boolean }) => ok),
    [true]
  );
  assert.ok(b.see('dm', (x) => x.analysis().unconfirmed).some(({ id }: { id: Id }) => id === empty.id));
  await b.go('dm', 'shift.off', { shiftId: empty.id, off: true }, { reason: '本月无交付内容' });
  at(structuredClone(b.state), 'dm', () => {
    const k = q.shift(empty.id)!;
    assert.deepEqual([k.state, k.stateWord, k.tone, k.stateText, k.full.line, k.full.need], ['不发车', '不发车', 'idle', '该班次不发车', '本班次不发车', 0]);
    assert.ok(!q.analysis().unconfirmed.some(({ id }) => id === empty.id));
    assert.ok(!q.timeline().on.includes(empty.id));
    assert.ok(!q.matrix().trains.some(({ shifts }) => shifts.some(({ id }) => id === empty.id)));
    assert.notEqual(q.train('am')!.next?.id, empty.id);
  });
});

test('H-34 空库一步步建组：没有测试组、组里没有人，写清楚，不写成人手够', async (t) => {
  const b = await board(t), s = structuredClone(b.state);
  s.tasks = {};
  s.others = {};
  s.targets = {};
  for (const k of Object.values(s.shifts)) k.full = [];
  const line = () => at(structuredClone(s), 'adm', () => [
    q.tests().line,
    ...q.teams().groups.slice(0, 1).map((g) => `${g.line}·${g.tone}`)
  ]);
  assert.deepEqual(line(), ['测试人力充足', '人力充足·ok']);
  for (const p of Object.values(s.people)) p.groupId = null;
  for (const g of Object.values(s.groups)) if (g.mode === '人数') g.headcount = 0;
  assert.deepEqual(line(), ['测试组暂无可用人力', '暂无可用人力·warn']);
  s.groups = {};
  assert.deepEqual(line(), ['尚未建立测试组']);
});

test('X-09 看板以外的依赖：只写就绪日，没有计划和预计之分；没填日期算需关注，晚了写晚几天', async (t) => {
  const b = await board(t),
    tid =
      Object.values(b.state.targets).find(
        (g) => g.plan && !g.merged && !g.board && b.c.live(g) && b.c.target[g.id].forecast === g.plan
      )!.id;
  const see = (readyOn: Day | null) => {
    const s = structuredClone(b.state);
    s.needs = {
      试: {
        id: '试',
        upKind: 'out',
        upId: '支付网关新接口',
        readyOn,
        scope: '',
        downTargetIds: [tid],
        cond: '设计完成',
        blockTaskIds: [],
        by: 'se1',
        on: s.today,
        past: []
      }
    };
    return at(s, 'dm', () => {
      const S = sayer(calc(s)), l = calc(s).linksOfTarget(tid).find((x) => x.needId === '试')!;
      const card = q.demand(calc(s).demandOf(tid).id)!.needs.find((n) => n.id === '试')!;
      return { say: S.linkSay(l), name: S.linkName(l), risks: S.risks(tid).filter((r) => r.linkId === l.id), l, tone: card.tone };
    });
  };
  const none = see(null);
  assert.equal(none.name, '支付网关新接口');
  assert.match(none.say.text, /^就绪日期待定，截止日为 /);
  assert.deepEqual([none.say.tone, none.risks.map(({ title, act }) => [title, act?.type])], ['warn', [['依赖项就绪日期待定', 'need.refine']]]);
  assert.equal(none.tone, 'warn', '需求页依赖那一行也标黄');
  const soon = see(b.state.today);
  assert.deepEqual([soon.say, soon.risks], [{ text: '已满足', tone: 'done' }, []]);
  const late = see('2027-06-01');
  assert.match(late.say.text, /^6 月 1 日就绪，晚于截止日（.+）\d+ 天$/);
  assert.equal(late.say.tone, 'bad');
  assert.ok(late.risks.length <= 1 && late.risks.every(({ code }) => code === '按进度晚'));
});

test('U-03 需求外工作按总人天填的：写共几人天、约每天几人，不写折出来的比例', async (t) => {
  const b = await board(t), s = structuredClone(b.state), gid = Object.values(s.groups).find((g) => g.mode === '人数')!.id;
  s.others = {
    甲: { id: '甲', name: '机房搬迁', personId: null, groupId: gid, count: 3, ratio: 79.365, from: '2027-03-08', to: '2027-04-05', pd: 50 },
    乙: { id: '乙', name: '值班', personId: null, groupId: gid, count: 2, ratio: 50, from: '2027-03-08', to: '2027-03-09' }
  };
  assert.deepEqual(
    at(s, 'dm', () => q.group(gid)!.others.map(({ text }) => text)),
    ['共 50 人天，约每天 2.4 人，3 月 8 日～4 月 5 日', '2 人，每天 50%，3 月 8～9 日']
  );
});

test('V-13 云侧测试也要赶就绪日：晚了写测试截止日，不写成封版日或代码就绪截止日', async (t) => {
  const b = await board(t), s = structuredClone(b.state), c0 = b.c;
  const task = Object.values(s.tasks).find((k) =>
    k.phase === '测试'
    && k.serves.some((i) => s.targets[i].plan && !s.targets[i].merged && c0.live(s.targets[i]))
    && c0.task[k.id].end
    && !c0.guessy(k)
  )!;
  const tid = task.serves.find((i) => s.targets[i].plan && !s.targets[i].merged)!, plan = s.targets[tid].plan!;
  const map = s.shifts[plan].maps[0];
  task.componentId = map.componentId;
  s.components[map.componentId].testToo = true;
  map.lead = 200; // 就绪日提到很早，一定晚
  const { text, by } = at(s, 'dm', () => {
    const c = calc(s), S = sayer(c);
    return { text: S.causes(tid, plan).map((k) => k.text).join('；'), by: S.date(c.codeBy(plan, task.componentId)) };
  });
  assert.ok(text.includes(`晚于测试截止日（${by}）`), text);
});

test('H-60 产品首页自己提的需求：没交完的里，延期的最先，再是有风险、晚于期望的，然后才按日子', async (t) => {
  const b = await board(t), s = structuredClone(b.state);
  for (const d of Object.values(s.demands)) d.by = 'pm1';
  const l = at(s, 'pm1', () => q.wishes()).filter(({ full }) => !full);
  const rank = l.map(({ rows }) => (rows.some(({ tone }) => tone === 'bad') ? 0 : rows.some(({ tone }) => tone === 'warn') ? 1 : 2));
  assert.deepEqual(new Set(rank).size, 3, '三类都有才算数');
  assert.deepEqual(rank, rank.toSorted());
  // 只按日子排，最先的不会是延期的这一条：确实是提上来的
  const first = ({ rows }: (typeof l)[number]) =>
    rows.filter(({ tone }) => tone !== 'done').map(({ date }) => date ?? '9').sort()[0] ?? '9';
  assert.ok(l.some((x) => first(x) < first(l[0])));
});

test('C-08 不发车的班过了封版日、发布日：需求、排期、版本待办、测试安排、分析、下拉里都不再提它；火车详情里还看得到', async (t) => {
  const b = await board(t), s = structuredClone(b.state), id = 'am-9.4', off = s.shifts[id];
  // 班上不能有目标才设得了不发车：先都改到后一班
  const next = Object.values(s.shifts).find((k) => k.trainId === off.trainId && b.c.shift[k.id].release > b.c.shift[id].release)!.id;
  for (const g of Object.values(s.targets)) if (g.plan === id) Object.assign(g, { plan: next, plans: [], firstPlan: null, misses: [] });
  off.off = { on: s.today, by: 'dm', reason: '没有内容' };
  s.today = '2027-05-10';
  at(s, 'dm', () => {
    const c = calc(s);
    assert.ok(c.shift[id].release < s.today, '发布日已经过了');
    assert.ok(q.matrix().trains.every((k) => k.shifts.every((h) => h.id !== id)), `需求矩阵表头没有 ${off.no}`);
    assert.ok(q.plan().rows.every((d) => d.targets.every((k) => k.study.shiftId !== id)));
    assert.ok(q.versionTodo().every((k) => k.shiftId !== id));
    assert.ok(q.tests().shifts.every((k) => k.shift.id !== id));
    assert.ok(q.analysis().unconfirmed.every((k) => k.id !== id));
    assert.ok(q.analysis().unconfirmed.length > 0, '照常发车、没确认的还在');
    assert.ok(q.options('shifts').every((k) => k.id !== id));
    assert.notEqual(q.coord({ mine: false }).seal?.shiftId, id);
    const shared = q.tests().shifts.flatMap((k) => k.shift.comps.flatMap((v) => v.others));
    assert.ok(shared.length > 0 && shared.every(({ shiftId }) => shiftId !== id), '共用同一个部件版本的班次里也不列它');
    const row = q.train(off.trainId)!.shifts.find((k) => k.id === id)!;
    assert.deepEqual([row.stateText, row.line], ['该班次不发车', '该班次不发车']);
  });
});

test('已取消、已关闭、只跟踪：默认不列、不催；要看已收尾的单独筛出来', async (t) => {
  const b = await board(t), s = structuredClone(b.state), [gone, watch] = ['D3', 'D14'];
  Object.assign(s.demands[gone], { by: 'pm1', rr: null, scopeTBD: true, end: { kind: '取消', on: '2027-03-04', by: 'dm', reason: '不做了' } });
  Object.assign(s.demands[watch], { by: 'pm1', rr: null, track: true });
  for (const g of Object.values(s.targets))
    if ([gone, watch].includes(s.contents[g.contentId].demandId)) g.withdrawn = { on: '2027-03-04', by: 'dm', reason: '不做了' };
  for (const k of Object.values(s.tasks)) if ([gone, watch].includes(k.demandId)) k.state = '已取消';
  at(s, 'pm1', () => {
    const all = q.demands();
    assert.ok(all.rows.every(({ id }) => id !== gone) && q.matrix().rows.every(({ demandId }) => demandId !== gone));
    assert.deepEqual(q.demands({ ended: true }).rows.map(({ id, stateText, progress }) => [id, stateText, progress]), [
      [gone, '已取消', '已取消（3 月 4 日）']
    ]);
    assert.equal(all.rows.find(({ id }) => id === watch)!.progress, '只跟踪，不排期');
    for (const id of [gone, watch]) {
      assert.ok(q.plan().rows.every(({ demandId }) => demandId !== id), '不进待排期');
      assert.ok(q.wishes().every((k) => k.id !== id), '产品首页不等它的日子');
      assert.deepEqual(q.demand(id)!.missing, [], '不再催补 RR、补范围');
    }
  });
});

test('H-09 旧 web-v2:1755、1877、1890 做的人超限、还赶得上的目标：产品首页也写有风险、标黄，和需求页一致', async (t) => {
  const b = await board(t), s = structuredClone(b.state);
  for (const d of Object.values(s.demands)) d.by = 'pm1';
  at(s, 'pm1', () => {
    const S = sayer(calc(s)),
      rows = q.wishes().flatMap((k) => k.rows).filter((k) => k.targetId && /^计划 [^，]+，(?!预计)/.test(k.text) && k.tone !== 'done');
    const risky = rows.filter((k) => S.fit(k.targetId!).code === '有风险');
    assert.ok(risky.some((k) => S.risks(k.targetId!)[0].code === '人排多了'), '里面真有做的人超限的');
    for (const k of risky) assert.deepEqual([k.text.includes('有风险'), k.tone], [true, 'warn'], k.text);
    for (const k of rows) if (!risky.includes(k)) assert.ok(!k.text.includes('有风险'), k.text);
  });
});

test('旧 v2:1005 V-12 发布以后还有任务没做完：需求页写出来，班次页那一行也有个数', async (t) => {
  const b = await board(t), s = structuredClone(b.state);
  const d = Object.values(s.demands).find((k) => b.c.demandProgress(k.id).full)!, g = b.c.targetsOfDemand(d.id).find((k) => k.released)!;
  const task = Object.values(s.tasks).find((k) => k.serves.includes(g.id) && k.state === '已完成')!;
  const before = at(b.state, 'dm', () => q.demand(d.id)!.progress.text);
  Object.assign(task, { state: '进行中', doneOn: null, left: 1, leftFrom: s.today });
  at(s, 'dm', () => {
    assert.equal(q.demand(d.id)!.progress.text, `${before}，尚有 1 项任务未完成`);
    assert.equal(q.shift(g.released!.shiftId)!.groups.find((k) => k.key === 'done')!.items.find((k) => k.id === g.id)!.openTasks, 1);
  });
});

test('旧 v2:1005 V-08 封版以前改走的：原来那一班写改到哪班、原因，随后一班发布以后也还在', async (t) => {
  const b = await board(t), g = b.state.targets.T4, was = g.plan!;
  const next = b.c.shiftsOf(g.trainId).find((k) => k.kind === '常规' && b.c.shift[k.id].release > b.c.shift[was].release)!.id;
  await b.go('dm', 'plan.set', { items: [{ targetId: g.id }] }, ({ items }) => ({
    items: [{ ...items[0], shiftId: next }],
    reason: '赶不上'
  }));
  const see = (s: State) => at(s, 'dm', () => {
    const { groups, settle } = q.shift(was)!;
    return [groups.filter((k) => k.items.some(({ id }) => id === g.id)).map(({ key }) => key), settle[g.id].text];
  });
  const text = `已调整至 ${b.state.shifts[next].no}，原因：赶不上`;
  assert.deepEqual(see(b.state), [['early'], text], '又能提前回来的，归到可提前那一组，照样写改到哪');
  const s = structuredClone(b.state);
  s.targets[g.id].released = { shiftId: next, on: s.today };
  assert.deepEqual(see(s), [['moved'], text]);
});

test('N-10 分析页默认从今年 1 月 1 日算起；结论写清是哪一段，不在今年的写明是哪一年', async (t) => {
  const b = await board(t),
    see = (today: Day, o = {}) => {
      const s = structuredClone(b.state);
      s.today = today;
      const { from, line } = at(s, 'dm', () => q.analysis(o));
      return [from, line.replace(/(计划交付|暂无).*/, '')];
    };
  assert.deepEqual(see('2028-02-10'), ['2028-01-01', '2028 年 1 月～2 月']);
  assert.deepEqual(see('2028-02-10', { from: '2027-11-01' }), ['2027-11-01', '2027 年 11 月～2028 年 2 月']);
  assert.deepEqual(see('2027-04-01'), ['2027-01-01', '2027 年 1 月～4 月']);
  assert.deepEqual(see('2027-04-01', { from: '2027-03-01', to: '2027-03-31' }), ['2027-03-01', '3 月']);
});

test('未关联 RR：计划那一班已经封版的，写按进度能上的下一班的封版日，没有下一班就请尽快关联，不写过去的日子', async (t) => {
  const b = await board(t), { cal } = b.c, seen = new Set<string>();
  const check = (day: Day, stop = false) => {
    const s = { ...structuredClone(b.state), today: day };
    for (const d of Object.values(s.demands)) d.rr = null;
    // 后面的班都不发车，就没有下一班
    if (stop) for (const k of Object.values(s.shifts)) if (b.c.shift[k.id].seal >= day) k.off = { on: day, by: 'dm', reason: '没有内容' };
    at(s, 'dm', () => {
      const c = calc(s), S = sayer(c);
      for (const d of Object.values(s.demands)) {
        const [g, more] = c.targetsOfDemand(d.id).filter((k) => c.live(k) && k.plan);
        const said = q.demand(d.id)!.missing.find(({ code }) => code === '没有 RR')?.text;
        if (!said || !g || more) continue;
        const { seal } = c.shift[g.plan!], next = c.target[g.id].forecast, then = next && c.shift[next].seal;
        const [kind, on] = seal >= day ? ['还没封版', seal] : then && then >= day ? ['换下一班', then] : ['没有下一班', null];
        seen.add(kind!);
        assert.equal(said, S.sp(`未关联 RR，${on ? `须在 ${S.date(on)}封版前关联` : '计划班次已封版，请尽快关联'}`));
      }
    });
  };
  for (const n of [0, 8, 16]) check(cal.next(cal.add(b.state.today, n)));
  check(cal.next(cal.add(b.state.today, 16)), true);
  assert.deepEqual([...seen].toSorted(), ['换下一班', '没有下一班', '还没封版'].toSorted());
});

test('V-14 X-10 任务“更多”里：做完的能补实际工作量；开始了的，5 级能更正日子，不够级的不摆', async (t) => {
  const b = await board(t),
    done = Object.values(b.state.tasks).find((k) => k.state === '已完成' && k.startedOn)!,
    idle = Object.values(b.state.tasks).find((k) => k.state === '等开始')!;
  const more = (me: Id, id: Id) => b.see(me, (x) => x.task(id).more).map(({ type }: { type: string }) => type);
  const admin = Object.values(b.state.people).find((p) => p.roles.includes('管理员'))!.id;
  assert.deepEqual(more(admin, done.id), ['task.actual', 'past.fix']);
  assert.deepEqual(more('dm', done.id), ['task.actual']);
  assert.ok(!more(admin, idle.id).includes('past.fix'));
});

test('任务“更多”里的更换负责人：有别人可选才摆，不够级的不摆', async (t) => {
  const b = await board(t), s = structuredClone(b.state);
  const task = Object.values(s.tasks).find((k) => k.state === '进行中' && k.phase === '开发' && k.people.length === 1)!, [one] = task.people;
  const has = (me: Id) => at(structuredClone(s), me, () => q.task(task.id)!.more.some(({ type, ok }) => type === 'task.owner' && ok));
  assert.equal(has('dm'), false, '只有一个人，没得选');
  task.ownerId = null;
  assert.equal(has('dm'), false, '只有一个人，负责人还没定的也一样：换负责人就是换人');
  task.people = [one, Object.values(s.people).find((p) => p.groupId === task.groupId && p.id !== one)!.id];
  task.ownerId = one;
  assert.equal(has('dm'), true);
  assert.equal(has(Object.values(s.people).find((p) => !task.people.includes(p.id) && p.roles.join() === '开发')!.id), false);
});

test('U-27 升级来的“（待确认）”组：写清从哪来、怎么收拾；配了人数就是普通的组', async (t) => {
  const b = await board(t), s = structuredClone(b.state), gid = 'wait';
  s.groups[gid] = { id: gid, name: '开发（待确认）', kind: '开发', mode: '人数', headcount: 0, leadId: null };
  const line = () => at(structuredClone(s), 'dm', () => q.teams().groups.find(({ id }) => id === gid)!.line), from = '1.2.0 中未写明负责组的任务放在此处';
  assert.equal(line(), from);
  const task = Object.values(s.tasks).find((k) => k.phase === '开发' && k.state === '等分配' && k.groupId)!;
  Object.assign(task, { groupId: gid, reply: null, state: '等分配' });
  assert.equal(line(), `${from}，请改派到实际的组，1 项待接单`);
  Object.assign(s.groups[gid], { headcount: 2 });
  assert.ok(!line().includes(from));
});

test('S-19 班次的“日期单独设置”：只看会动日期的几项，测试人天单独设过的不算', async (t) => {
  const b = await board(t), s = structuredClone(b.state), id = 'am-9.4', k = s.shifts[id], { rule } = s.trains[k.trainId];
  const own = (over: typeof k.over) => {
    k.over = over;
    return at(structuredClone(s), 'dm', () => q.train(k.trainId)!.shifts.find((h) => h.id === id)!.custom);
  };
  const same = { testPd: rule.testPd + 3, testDays: rule.testDays, release: k.base };
  assert.deepEqual([own({}), own({ testPd: rule.testPd + 3 }), own(same)], [false, false, false]);
  assert.deepEqual([own({ testDays: rule.testDays + 1 }), own({ release: '2027-04-26' }), own({ seal: '2027-04-08' })], [true, true, true]);
});

test('§9.5 换了火车以后的期望：写出原来的那一班和当时的发布日，待重新确认；分析页不计入，另写几个', async (t) => {
  const b = await board(t),
    s = structuredClone(b.state),
    g = Object.values(s.targets).find((k) => k.released && k.expect && k.released.on <= s.today)!;
  const k = Object.values(s.shifts).find((x) => x.trainId !== g.trainId)!, before = at(s, 'dm', () => q.analysis().expect);
  g.expects.push({ shiftId: k.id, date: '2027-03-28', on: '2027-01-05', by: 'pm1', moved: '2027-02-01' });
  g.expect = null;
  const now = structuredClone(s);
  at(now, 'dm', () => {
    const old = sayer(calc(now)).oldExpect(g.id)!;
    assert.deepEqual([old.date, old.shiftId], ['2027-03-28', k.id]);
    assert.equal(old.text, `原期望 ${sayer(calc(now)).shift(k.id)}（3 月 28 日发布），待重新确认`);
    const { d, note } = q.analysis().expect;
    assert.deepEqual([d, note], [before.d - 1, '1 个迁移后期望待确认，未计入']);
  });
  // 重新确认了，或者当初写的是日期，就没有这一句
  now.targets[g.id].expect = { shiftId: null, date: '2027-04-01', on: s.today, by: 'pm1' };
  assert.equal(
    at(structuredClone(now), 'dm', () =>
      q.demand(now.contents[g.contentId].demandId)!.compare.find(({ targetId }) => targetId === g.id)?.oldExpect ?? null
    ),
    null
  );
});

test('R-27 换了火车、还没重新确认期望：需求页、排期页写原期望，不写未设置；已经发布的改不了，不列为待确认', async (t) => {
  const b = await board(t), s = structuredClone(b.state);
  const g = Object.values(s.targets).find((k) => b.c.live(k) && k.plan && b.c.targetsOf(k.contentId).length === 1)!;
  const { demandId } = s.contents[g.contentId], other = Object.values(s.shifts).find((k) => k.trainId !== g.trainId)!;
  g.expects.push({ shiftId: other.id, date: '2027-03-28', on: '2027-01-05', by: 'pm1', moved: '2027-02-01' });
  g.expect = null;
  const see = () => at(structuredClone(s), 'dm', () => {
    const d = q.demand(demandId)!, row = d.compare.find(({ targetId }) => targetId === g.id)!, S = sayer(calc(s));
    return { content: S.contentExpect(g.contentId), none: S.noExpect(g.id), row, plan: q.plan().line };
  });
  const old = `原期望 ${sayer(b.c).shift(other.id)}（3 月 28 日发布），待重新确认`, live = see();
  assert.deepEqual([live.content, live.none, live.row.text, live.row.oldExpect?.text], [old, old, old, old]);
  assert.match(live.plan, /1 个原期望待重新确认/);
  g.released = { shiftId: g.plan!, on: s.today };
  s.targets = { ...s.targets };
  const done = structuredClone(s);
  at(done, 'dm', () => {
    assert.equal(q.demand(demandId)!.compare.find(({ targetId }) => targetId === g.id)!.oldExpect, null);
    assert.ok(!/重新确认/.test(sayer(calc(done)).contentExpect(g.contentId)));
    assert.match(q.analysis().expect.note, /1 个迁移后期望待确认，未计入/, '分析页照旧另写');
  });
});

test('R-27 还没排期的：排期抽屉、经理首页也写原期望，不写产品未设置期望', async (t) => {
  const b = await board(t), s = structuredClone(b.state);
  const g = Object.values(s.targets).find((k) => b.c.live(k) && !k.plan && k.expect && b.c.target[k.id].earliest)!;
  const [boss] = s.trains[g.trainId].managers, other = Object.values(s.shifts).find((k) => k.trainId !== g.trainId)!;
  // 没有期望，也没有部件版本能推出班次：说明里才轮到“产品未设置期望”
  g.expect = null;
  for (const { id } of b.c.work(g.id)) s.tasks[id].versionId = null;
  const see = () => {
    const now = structuredClone(s);
    return at(now, boss, () => {
      const { now: lines, opts } = act.form('plan.set', { items: [{ targetId: g.id }] });
      return [lines[0], opts.why[g.id], homeFor(calc(now), boss).find(({ id }) => id === `plan:${g.id}`)?.why ?? ''];
    });
  };
  const old = `原期望 ${sayer(b.c).shift(other.id)}（3 月 28 日发布），待重新确认`, none = see();
  for (const text of none) assert.match(text, /产品未设置期望/);
  g.expects.push({ shiftId: other.id, date: '2027-03-28', on: '2027-01-05', by: 'pm1', moved: '2027-02-01' });
  assert.deepEqual(see(), none.map((text) => text.replace('产品未设置期望', old)));
});

test('接入了 DevOps、还没刷新过：说已接入、尚未刷新，不说没接入；连不上的另说', async (t) => {
  const b = await board(t), s = structuredClone(b.state), platform: Ctx['platform'] = { key: 'mock', able: [] };
  const line = (on: boolean, refresh: Partial<State['refresh']> = {}) => at(
    { ...s, sourceOn: on, refresh: { last: null, at: {}, runs: [], gaps: [], ...refresh } },
    'adm',
    () => q.source().line,
    { platform }
  );
  assert.equal(line(false), '未接入 DevOps，看板可正常使用');
  assert.equal(line(true), '已接入 DevOps，尚未刷新');
  assert.equal(line(true, { fail: { on: '2027-03-04', scope: 'all', text: '' } }), '已接入 DevOps，3 月 4 日无法连接，尚未刷新');
  const one = { on: '2027-03-04', text: '无变化' } as State['refresh']['at'][string];
  assert.equal(line(true, { at: { 'rr:RR-1042': one } }), '已接入 DevOps，尚未全部刷新');
  assert.match(line(true, { last: one }), /^上次全部刷新：3 月 4 日/);
});

test('从 1.2.0 升级来的旧编号照样搜得到：整个写对、只写开头都直接到那一条', () => {
  const { state } = upgradeState((saved as unknown as { common: Entry[] }).common, config, '2027-03-04'),
    me = Object.values(state.people)[0].id;
  const find = (text: string) => at(state, me, () => q.find(text));
  const ids = Object.keys(state.demands).filter((id) => /^SW-\d+$/.test(id));
  assert.ok(ids.length > 3);
  for (const id of ids) {
    const [first] = find(id.toLowerCase());
    assert.deepEqual([first.kind, first.id, first.to], ['需求', id, { kind: 'demand', id }]);
    assert.ok(first.sub.startsWith(`${id}，`));
  }
  const task = Object.keys(state.tasks).find((id) => /^SW-\d+-\d+$/.test(id))!;
  assert.ok(find(task).some((x) => x.kind === '任务' && x.id === task && x.to));
  assert.ok(find('SW-00').length >= ids.filter((id) => id.startsWith('SW-00')).length);
  assert.deepEqual(find('SW-9999'), []);
});
