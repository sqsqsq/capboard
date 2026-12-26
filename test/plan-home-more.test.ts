// 首页的旧用例：等分组、等级不够换人办、退回补充、设计谁在等、可以提前开始、空班次待发布、请假撞上配合测试。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { within, type Ctx } from '../src/plan/ctx.ts';
import type { Home, Item, Shown } from '../src/plan/home.ts';
import type { Id, State } from '../src/plan/types.ts';
import { board, type Board } from './support/keep.ts';
import { startPages } from './support/pages.ts';
import { CB, D, eq, fresh, go, has, J, list, ok, st, S, t, T } from './support/plan-check.ts';
import type { As } from './support/server.ts';

/** 某人的首页；管火车的人上半页是另一块，下面接着摆的是这里的 rest */
const home = (who: Id, raw?: 'rest') => {
  CB.store.setMe(who);
  return CB.q.home(undefined, raw);
};
const act = (i: Pick<Shown | Item, 'acts'>) => i.acts.map((a) => [a.label, a.type, a.payload]);
/** 组长、测试组长降到 2 级 */
const lower = () => {
  fresh();
  go('adm', 'level.set', {}, (v) => ({ levels: { ...v.levels, 开发组长: 2, 测试组长: 2 }, reason: '试行' }));
};

/* ---------- 等分组的新人 ---------- */
const joinable = (prepare?: (s: State) => void) => ({
  accounts: { admins: ['adm'] },
  prepare: (s: State) => {
    for (const p of list(s.people)) p.empNo = p.id;
    prepare?.(s);
  }
});
/** 某人登录以后看到的首页：数据是服务端给这个人的那一份 */
async function sees(b: Board, as: As, who: Id): Promise<Home> {
  const { state } = await b.s.state(as);
  const seen = { state, me: state.people[who], logs: [], rules: { admins: ['adm', 'V900'], approveFromLevel: 3 } };
  return within(seen as unknown as Ctx, () => CB.q.home()); // 首页用不到的几样没给
}
test('H-35 H-37 新人选了组加入：组长首页有“等待分组”，点开就选好那个组；本人首页写等哪个组、谁能办；定了不分组就都不再出现', async (x) => {
  const b = await board(x, joinable()), as: As = ['V600', '新人甲'];
  assert.equal((await b.s.call('/join', as, { roles: ['开发'], groupId: 'gcl' })).status, 200);
  await b.refresh();
  const { id } = list(b.state.people).find((p) => p.name === '新人甲')!, own = async () => (await sees(b, as, id)).empty!.text;
  const card = async (who: Id) => (await sees(b, who, who)).todo.find((i) => i.title.startsWith('新人甲'));
  const it = (await card('dla'))!;
  assert.deepEqual([it.title, it.why, it.acts[0].type, it.acts[0].payload], [
    '新人甲等待分组', '角色：开发，希望加入客户端组', 'person.edit',
    { personId: id, groupId: 'gcl' }
  ]);
  assert.equal(await card('dlb'), undefined, '组长办得了，不惊动别人');
  assert.equal(await own(), '等待加入客户端组，由开发组长甲办理，加入后才能分配任务');
  const [apply] = list((await b.s.state('dla')).state.applies as State['applies']);
  await b.s.done('apply.keep', { applyId: apply.id }, 'dla');
  assert.equal(await card('dla'), undefined);
  assert.match(await own(), /^暂无待处理事项/);
  assert.ok(!J(await sees(b, 'adm', 'adm')).includes('新人甲'), '管理员的准备清单也不再催');
});
test('H-35 H-38 选的组组长不够 3 级：换成真能办的人，本人看到的也是这几位；一个能办的都没有，写管理员登录后会看到', async (x) => {
  const as: As = ['V600', '新人甲'],
    find = async (b: Board) => {
      await b.refresh();
      return list(b.state.people).find((p) => p.name === '新人甲')!.id;
    };
  const b = await board(
    x,
    joinable(({ people }) => {
      people.dla.roles = ['开发'];
      for (const p of list(people)) if (!['dla', 'dma', 'dlb', 'adm'].includes(p.id)) p.empNo = '';
    })
  );
  await b.s.call('/join', as, { roles: ['开发'], groupId: 'gcl' });
  const id = await find(b), has = [];
  for (const who of ['dla', 'dma', 'dlb']) has.push((await sees(b, who, who)).todo.some((i) => i.title === '新人甲等待分组'));
  assert.deepEqual(has, [false, true, true]);
  assert.equal((await sees(b, as, id)).empty!.text, '等待加入客户端组，由开发组长乙、开发经理甲办理，加入后才能分配任务');
  const bare = await board(x, { data: 'empty', accounts: { admins: ['V900'] } });
  await bare.s.call('/join', as, { roles: ['开发'], groupId: null });
  assert.equal((await sees(bare, as, await find(bare))).empty!.text, '等待分组，暂无可办理的人员，管理员登录后会看到');
});

/* ---------- 等级不够，换成能办的人 ---------- */
t('H-39 R-14 组长不到 3 级：待分配的换到能分配的人首页，按钮能办；组长首页写几项、找谁办；接单还是组长自己', () => {
  lower();
  const free = list(st().tasks).filter((k) => ['等定人', '过期'].includes(S().hand(k).code) && ['gcl', 'gta'].includes(k.groupId!));
  ok(free.length > 5, '真的有待分配的');
  for (const who of ['dla', 'tl'] as const) {
    const h = home(who),
      mine = free.filter((k) => st().groups[k.groupId!].leadId === who).length,
      it = h.watch.find((i) => i.code === 'staff')!;
    eq(it.title, `${who === 'dla' ? '客户端组' : '测试一组'}：${mine} 项任务待分配`);
    has(it.why, who === 'dla' ? '需要 3 级权限，可联系开发经理' : '需要 3 级权限，可联系测试经理甲');
    ok(!h.todo.some((i) => i.code === 'assign'), '自己办不了的不催');
    ok(h.todo.some((i) => i.code === 'reply'), '接单不看等级');
  }
  const seen = (who: Id) => new Set(
    CB.q.home(who, 'all').todo.filter((i) => i.code === 'assign').flatMap((i) => {
      ok(i.act!.ok);
      const p = i.act!.payload as { taskId?: Id; taskIds?: Id[] };
      return p.taskIds ?? [p.taskId!];
    })
  );
  const dev = seen('dma'), qa = seen('tm');
  for (const k of free.filter((k) => !S().noDate(k))) ok((k.phase === '测试' ? qa : dev).has(k.id), `${k.id} 没有人看得到`);
  ok(home('dma', 'rest').todo.some((i) => i.code === 'assign'), '管火车的人，接在下半页');
});

/* ---------- 产品、SE、开发自己的 ---------- */
t('H-60 需求退回补充：提出人首页写已退回和原因，点开就是编辑，不另催交付内容；重新提交后没有了', () => {
  fresh();
  go('pm1', 'demand.create', {}, { name: '夜间模式', scopeTBD: true });
  const { id } = list(st().demands).find((d) => d.name === '夜间模式')!, own = () => home('pm1').todo.filter((i) => i.id === `scope:${id}`);
  eq(own().map((i) => i.title), ['夜间模式 · 交付内容待明确']);
  go('sel', 'demand.back', { demandId: id }, { reason: '缺少验收标准' });
  eq(own().map((i) => [i.title, i.why, i.acts[0].type, i.acts[0].payload]), [
    ['夜间模式 · 已退回，待补充', '退回原因：缺少验收标准', 'demand.edit', { demandId: id }]
  ]);
  go('pm1', 'demand.edit', { demandId: id }, { desc: '补上验收标准' });
  eq(own(), []);
});
t('H-62 设计还没做完：SE 本人和 SE 组长的首页都写谁在等', () => {
  fresh();
  const own = home('se1'), it = own.doing.find((i) => i.id === 'task:K1201')!;
  has(it.why, '。后续任务：iOS 通讯录开发');
  eq(own.notes.K1201, '后续任务：iOS 通讯录开发');
  has(home('sel').watch.find((i) => i.id === 'block:K1201')!.why, '后续任务：iOS 通讯录开发');
});
t('H-63 前面都做完、没到计划日的：写哪天开始、可提前开始，给“开始”；还在等前面的不给', () => {
  fresh();
  const h = home('dev8'), it = h.doing.find((i) => i.id === 'task:K1601')!;
  eq([it.title, it.why, act(it)], ['证书更换 · 换证书开发：未开始', '计划 3 月 8 日开始，可提前开始', [['开始', 'task.start', { taskId: 'K1601' }]]]);
  eq(h.notes, { K1601: it.why });
  const wait = home('t2');
  eq([wait.doing.find((i) => i.id === 'task:K903')!.acts, wait.notes.K903], [[], undefined]);
  go('dev8', 'task.start', { taskId: 'K1601' });
  eq([T('K1601').state, home('dev8').notes], ['进行中', {}]);
});

t('A22 换了火车，原来按班次定的期望不再有效：产品负责人首页请他重新确认，定了以后没有了', () => {
  fresh();
  const own = () => home('pm1').todo.filter((i) => i.id === 'expect:T111');
  eq(own(), []);
  go('dm', 'target.migrate', { trainId: 'am' }, {
    toTrainId: 'ta',
    toShiftId: null,
    items: [{ targetId: 'T111', how: '迁移' }],
    reason: '并过去'
  });
  const [it] = own();
  has(it.title, '：已更换火车');
  eq([it.why, act(it)], [S().oldExpect('T111')!.text, [['重新确认期望', 'target.expect', { targetId: 'T111' }]]]);
  eq(home('pm2').todo.filter((i) => i.id === 'expect:T111'), []);
  go('pm1', 'target.expect', { targetId: 'T111' }, { shiftId: null, date: D(3, 28) });
  eq(own(), []);
});

/* ---------- 班次和超出 ---------- */
t('H-68 过了发布日没确认的：有目标的催，格子写短；一个目标都没有的不进首页，只在班次页标着', () => {
  fresh(null, D(4, 1));
  ok(!list(st().targets).some((g) => g.plan === 'tb-3' || g.board?.shiftId === 'tb-3'));
  const boss = (who: Id) => {
    CB.store.setMe(who);
    return CB.q.boss()!;
  };
  for (const who of ['dma', 'dmb'])
    for (const w of ['tb-3', S().shift('tb-3')]) ok(!J([boss(who), home(who, 'rest')]).includes(w), `${who} 首页提到了${w}`);
  CB.store.setMe('dmb');
  eq(CB.q.shift('tb-3')!.stateWord, '待确认发布');
  // 有目标的照样催：封版那天上了车，过了发布日还没确认
  fresh();
  const id = list(st().targets).find((g) => g.plan === 'am-9.3' && g.merged)!.id;
  CB.store.advanceTo(CB.calc(st()).shift['am-9.3'].seal);
  go('dm', 'shift.board', { shiftId: 'am-9.3' }, ({ items }) => ({
    reason: '没赶上',
    items: (items as { targetId: Id }[]).map((i) => ({ ...i, how: i.targetId === id ? '上车' : '不上', nextId: null }))
  }));
  CB.store.advanceTo(CB.calc(st()).cal.next(CB.calc(st()).shift['am-9.3'].release));
  const b = boss('dm'), row = b.rows.today.find((r) => r.from.includes('rel:am-9.3'))!;
  eq([row.title, row.act?.type], ['确认 Android · 9.3 发布', 'shift.release']);
  eq(b.trains.flatMap((k) => k.shifts).filter((k) => k.shiftId === 'am-9.3').map((k) => [k.lines.some((q) => q.text === '待确认发布'), k.sealText]), [[true, '已封版']]);
  go('dm', 'shift.release', { shiftId: 'am-9.3' });
  ok(!boss('dm').rows.today.some((r) => r.from.includes('rel:am-9.3')));
});
t('N-09 没选部件版本的班次：写明只数近 60 个工作日；开发经理兼管理员只有一条，数的是全部火车', () => {
  fresh();
  const n = CB.noMaps(CB.calc(st())),
    own = n.filter((k) => ['ta', 'tb'].includes(k.trainId)),
    text = (l: unknown[]) => `${l.length} 个班次未选择部件版本：只数近 60 个工作日内封版的。选择后才能计算就绪日期`;
  ok(own.length > 1 && own.length < n.length);
  const seen = () => {
    CB.store.setMe('dma');
    return [...CB.q.boss()!.rows.later, ...home('dma', 'rest').todo].map((i) => `${i.title}：${i.why}`).filter((k) => k.includes('未选择部件版本'));
  };
  eq(seen(), [text(own)]);
  go('adm', 'person.edit', { personId: 'dma' }, { roles: ['开发经理', '管理员'] });
  eq(seen(), [text(n)]);
});
t('N-01 不发车的班次：没到日子的，火车那一格写“不发车”，不当成下一次封版；过了日子，首页一个字都不提', () => {
  fresh();
  const { seal, release } = CB.calc(st()).shift['tb-3'],
    all = (who: Id) => {
      CB.store.setMe(who);
      return J([CB.q.boss(), CB.q.home(undefined, 'rest')]);
    };
  go('dma', 'shift.off', { shiftId: 'tb-3' }, { off: true, reason: '本月没有内容' });
  CB.store.setMe('dma');
  const line = CB.q.boss()!.trains.find((k) => k.id === 'tb')!;
  eq(line.idle, ['3 月班']);
  ok(![...line.shifts, ...line.off].some((k) => k.shiftId === 'tb-3'));
  for (const day of [CB.calc(st()).cal.next(seal), release, D(4, 1)]) {
    CB.store.advanceTo(day);
    for (const who of ['dma', 'dmb', 'adm'])
      for (const w of ['tb-3', S().shift('tb-3')]) ok(!all(who).includes(w), `${day} ${who} 首页提到了${w}`);
  }
});
t('U-23 U-24 测试还没到收尾：首页这一行也给“测试通过”“退回修改”；本人排多了，写“本人”，不写自己的名字', () => {
  fresh();
  const k = list(st().tasks)
    .filter((q) => q.phase === '测试' && q.state === '进行中')
    .map((q) => ({ q, it: home(q.ownerId!).doing.find((i) => i.id === `task:${q.id}`) }))
    .find(({ it }) => it)!;
  eq(k.it!.acts.map((a) => a.type), ['task.left', 'test.pass', 'test.reject']);
  const it = home('dev3').watch.find((i) => i.id === 'person:dev3')!;
  has(it.title, '本人在');
  ok(!it.title.includes('开发 3'));
});
t('V-23 H-78 请假撞上配合测试：组长那条写哪项任务，按钮是“调整人员”；改了负责人就没有了', () => {
  fresh();
  go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
  CB.store.advanceTo(D(3, 24));
  go('dev6', 'task.start', { taskId: 'K902' });
  for (const taskId of ['K902', 'K105']) go('dev6', 'task.finish', { taskId });
  go('dla', 'leave.add', { personId: 'dev6' }, { from: D(3, 25), to: D(3, 26) });
  const over = () => home('dla').todo.filter((i) => i.id === 'person:dev6');
  eq(over().map((i) => [i.title, i.why, act(i)]), [
    ['开发 6 在 3 月 25～26 日请假，期间仍安排了 1 项工作', '统一消息能力 · iOS 多端同步配合测试需调整参与人员', [['调整人员', 'task.assign', { taskId: 'K112' }]]]
  ]);
  go('dla', 'task.assign', { taskId: 'K112' }, { people: ['dev1'], ownerId: 'dev1', reason: '开发 6 请假' });
  eq(over(), []);
});
t('H-78 只有需求外工作超出：说明不写换人，没有“登记请假”，点标题去看这个人的安排', () => {
  fresh();
  for (const name of ['值班', '培训'])
    go('tl', 'other.add', { personId: 't4' }, { name, from: D(3, 29), to: D(3, 31), ratio: 60, reason: name });
  const it = home('tl').todo.find((i) => i.id === 'person:t4')!;
  eq([it.title, it.why, it.acts, it.to], [
    '测试 4 在 3 月 29～31 日已排 140%', '超出上限 40 个百分点，均为需求外工作，请调整安排',
    [],
    { kind: 'person', id: 't4' }
  ]);
});
t('走查 要关联 RR 的那一班已经封版：写赶得上的下一班，不写过去的日子', () => {
  fresh();
  const why = () => home('pm1').todo.find((i) => i.id === 'rr:D10')!.why;
  eq(why(), '须在 3 月 15 日封版前关联');
  CB.store.advanceTo(D(3, 16));
  eq(why(), '须在 4 月 13 日封版前关联');
  // 经理去提醒，回执和通知也是这一句
  const { changes } = go('dma', 'demand.askRR', { demandId: 'D10' });
  ok(changes.some((line) => line.endsWith('待关联 RR，须在 4 月 13 日封版前关联')), JSON.stringify(changes));
  CB.store.setMe('pm1');
  ok(CB.q.notices().rows[0]!.title.endsWith('，须在 4 月 13 日封版前关联'), CB.q.notices().rows[0]!.title);
});
t('走查 取消的、只跟踪的需求不再催产品补内容，也不催经理指定产品负责人', () => {
  fresh();
  const all = (who: Id) => home(who).todo.map((i) => i.id), new1 = (name: string) => list(st().demands).find((d) => d.name === name)!.id;
  go('pm1', 'demand.create', {}, { name: '外部依赖跟进', track: true });
  ok(!all('pm1').includes(`scope:${new1('外部依赖跟进')}`), '只跟踪');
  ok(all('pm1').includes('scope:D18'));
  go('dma', 'demand.end', { demandId: 'D18', kind: '取消' }, { reason: '不做了' });
  ok(!all('pm1').includes('scope:D18'), '取消');
  go('se1', 'import.rr', { rrNo: 'RR-1099' }, { name: '补登的需求' });
  const it = list(st().demands).find((d) => !d.by)!;
  ok(all('dma').includes('owner'));
  go('dma', 'demand.end', { demandId: it.id, kind: '取消' }, { reason: '不做了' });
  ok(!all('dma').includes('owner'), '没有产品负责人');
});

/* ---------- 页面上看得到 ---------- */
test('H-62 H-63 首页“我的任务”写出谁在等这份设计；可提前开始的有“开始”按钮', async (x) => {
  const pages = await startPages(x);
  await pages.as('se1');
  assert.match(pages.go('#/home').text, /后续任务：iOS 通讯录开发/);
  await pages.as('dev8');
  const { text, can } = pages.go('#/home');
  assert.match(text, /计划 3 月 8 日开始，可提前开始/);
  assert.ok(can.includes('开始'), can.join('、'));
});
test('S-35 一班三十多个目标：格子还是三行字，点开写各种进展各有几个，加起来是目标数', async (x) => {
  const pages = await startPages(x, {
    prepare: (s: State) => {
      const { T8 } = s.targets;
      for (let i = 0; i < 30; i++) {
        s.contents[`CX${i}`] = { ...s.contents[T8.contentId], id: `CX${i}` };
        s.targets[`TX${i}`] = { ...T8, id: `TX${i}`, contentId: `CX${i}` };
      }
    }
  });
  await pages.as('dm');
  const open = () => pages.go('#/home').all('button', ({ props }) => props['data-k'] === 'shift:am-9.3')[0]!;
  assert.equal(open().text.split('\n').length, 1);
  (open().props.onClick as () => void)();
  const [, n, rest] = /(\d+) 个目标：(.*)/.exec(pages.go('#/home').text)!;
  assert.ok(+n > 30 && [...rest.matchAll(/(\d+) 个/g)].reduce((sum, one) => sum + +one[1], 0) === +n, rest);
  (open().props.onClick as () => void)();
});
