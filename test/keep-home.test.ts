// 1.2.0 首页、我的组、每页第一句和分配抽屉的用例（H-60～H-77），换成 2.0.0 的演示数据再守一遍。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Apply, Id, Person } from '../src/plan/types.ts';
import { board, type Board } from './support/keep.ts';
import { startPages } from './support/pages.ts';

type Row = Record<string, any>;
const home = (b: Board, who: Id): Row => b.see(who, (q) => q.home());
const titles = (rows: Row[]): string[] => rows.map(({ title }) => title);
const full = (b: Board, who: Id) => home(b, who).todo.filter(({ code }: Row) => code === 'full').map(({ title }: Row) => title);
const person = (id: Id, name: string, more: Partial<Person> = {}): Person => ({ id, name, roles: ['开发'], groupId: null, max: 100, active: true, leaves: [], ...more });

test('H-64 H-66 H-67 每个角色首页该办的、要留意的是哪几件，按先后', async (t) => {
  const b = await board(t);
  const want: Record<Id, { todo: string[]; watch: string[] }> = {
    pm1: {
      todo: ['消息翻译 · 交付内容待明确', '离线消息补拉 · 未关联 RR', '消息撤回 · iOS 主线：未设置交付期望', '多语言适配 · Android 8.x 维护线：未设置交付期望'],
      watch: ['多端同步 · Android 主线：预计延期', '多语言适配 · Android 主线：未排期', '多语言适配 · iOS 主线：未排期'],
    },
    se1: { todo: ['通讯录改版 · iOS 主线：依赖项待明确', '多语言适配 · 待分工'], watch: ['同步接口联调预计晚 3 天（开发 4 负责）', '登录票据接口提测计划晚 9 天（开发 7 负责）'] },
    dev3: { todo: ['图片发送压缩 · 图片压缩返修：待确认'], watch: ['本人在 3 月 4～9 日已排 120%'] },
    t1: { todo: [], watch: [] },
    sel: { todo: ['消息置顶与免打扰 · Android 置顶方案设计：待分配', '多语言适配 · 待分工'], watch: ['通讯录改版 · 通讯录方案设计：尚未完成，后续任务等待中'] },
    dla: {
      todo: ['开发 3 在 3 月 4～9 日已排 120%', '多语言适配 · 2 项任务待分配', '通知设置 · AndroidForB 开发：待接单', '消息置顶与免打扰 · Android 置顶与免打扰开发：待分配', '通讯录改版 · iOS 通讯录开发：待接单', '统一消息能力 · iOS 消息撤回开发：待分配'],
      watch: ['图片发送压缩 · 图片压缩返修：待确认'],
    },
    tl: {
      todo: ['通知设置测试：待接单', '离线消息补拉 · 离线补拉测试：待分配', '多语言适配 · 2 项任务待分配', 'Android 主线 · 9.3 全量测试尚缺 6 人天', '通讯录改版 · iOS 通讯录测试：待接单'],
      watch: ['多端同步 · Android 主线：预计延期', '测试一组 3 月 16 日人力不足，约缺 0.5 人', '图片发送压缩 · 图片压缩测试：已退回，待返修'],
    },
    tm: {
      todo: ['Android 主线 · 9.3 全量测试尚缺 6 人天'],
      watch: ['多端同步 · Android 主线：预计延期', '测试一组 3 月 16 日人力不足，约缺 0.5 人', '测试二组 3 月 12 日人力不足，约缺 1 人', '图片发送压缩 · 图片压缩测试：已退回，待返修', '7 项测试任务待分配'],
    },
  };
  for (const [who, cards] of Object.entries(want)) {
    const { todo, watch } = home(b, who);
    assert.deepEqual({ todo: titles(todo), watch: titles(watch) }, cards, who);
  }
  const year = ['2027 年发布安排未确认：Android 主线等 6 列火车', '2027 年测试安排未确认：Android 主线等 6 列火车'];
  assert.deepEqual(titles(home(b, 'adm').todo), ['近 60 个工作日内有 9 个班次未选择部件版本', '开发经理丁、开发经理甲、开发经理乙尚未指定管理的组', 'Android 8.x 维护线后续班次不足', ...year]);
  // 开发经理管着火车，首页上面是另一块
  const { today, later, wait } = b.see('dm', (q) => q.boss()).rows;
  assert.deepEqual([titles(today), titles(later), titles(wait)], [
    ['协调同步接口'],
    ['2 个目标合入待确认，涉及两班', '多语言适配待排期', '2 个目标待排期', '3 个班次未选择部件版本'],
    ['开发 3 已排 120%', '弱网重连优化：时间无余量', '测试二组 3 月 12 日缺 1 人', '卡片布局测试晚 1 天', '图片压缩返修待开发 3 确认', 'Android · 9.3 全量测试尚缺 6 人天', '测试一组 3 月 16 日缺 0.5 人', '通讯录改版 9 天未回复', '离线消息补拉未关联 RR', '离线补拉测试待分配', 'Android 置顶方案设计待分配', '多语言适配 · Android 8.x 维护线待分工'],
  ]);
});

test('H-64 按人数的组缺人：组长首页写哪几天缺几人，不给“换人”；组长自己的任务也在', async (t) => {
  const b = await board(t);
  await b.go('dlc', 'other.add', { groupId: 'gin' }, { name: '值班', count: 5, ratio: 100, from: '2027-03-08', to: '2027-03-12', reason: '轮值' });
  const { todo, watch, doing } = home(b, 'dlc');
  assert.deepEqual([todo, watch.map(({ title, acts }: Row) => [title, acts])], [[], [['接入组 3 月 8～12 日人力不足，每天约缺 3 人', []]]]);
  assert.deepEqual(titles(doing), ['消息归档 · 归档任务开发：进行中']);
});

test('H-66 H-67 全量测试排满以后不再提醒；排上的人请了假，测试组长和测试经理又都看到缺几人天', async (t) => {
  const b = await board(t), shiftId = 'am-9.3', both = () => ['tl', 'tm'].map((who) => full(b, who));
  await b.go('tl', 'full.set', { shiftId }, ({ rows }) => ({
    reason: '排满', rows: rows.map((row: Row) => row.groupId === 'gta' ? { ...row, people: ['t1', 't3'].map((id) => ({ id, ratio: 100 })) } : row),
  }));
  assert.deepEqual(both(), [[], []]);
  await b.go('tl', 'leave.add', { personId: 't3' }, { from: '2027-03-16', to: '2027-03-18' });
  const short = ['Android 主线 · 9.3 全量测试尚缺 3 人天'];
  assert.deepEqual(both(), [short, short]);
});

test('H-69 管理员首页先摆申请、再摆准备清单；开发经理兼管理员，同一件事不出两次', async (t) => {
  const apply = (id: Id, name: string): Apply => ({ id, name, empNo: id, roles: ['开发'], granted: [], pending: ['开发'], listed: false, submittedAt: '2027-03-04T01:00:00.000Z', status: '待批' });
  const pages = await startPages(t, {
    prepare: (state) => {
      Object.assign(state.applies, { ap8: apply('ap8', '新人甲'), ap9: apply('ap9', '新人乙') });
      state.people.dma.roles = ['开发经理', '管理员'];
    },
  });
  const cards = ['新人甲申请加入', '新人乙申请加入', '近 60 个工作日内有 9 个班次未选择部件版本', 'Android 8.x 维护线后续班次不足'];
  // 开发经理自己的那份里，标题短些
  const seen = () => pages.go('#/home').text.split('\n').flatMap((line) => cards.filter((card) => line.includes(card.replace(/^近 .*有 /, ''))));
  const shown = async (who: Id) => { await pages.as(who); return seen(); };
  assert.deepEqual(await shown('adm'), cards);
  // 选部件版本是他自己稍后要办的，在那个页签里；别的在下面
  const first = await shown('dma'), tab = (word: string) => (pages.go('#/home').all('button', (b) => b.props.role === 'tab' && b.text.startsWith(word))[0]!.props.onClick as () => void)();
  tab('稍后我办');
  const second = seen();
  tab('今天跟进');
  assert.ok([first, second].every((l) => new Set(l).size === l.length), String([first, second]));
  assert.deepEqual([...new Set([...first, ...second])].toSorted(), cards.toSorted());
});

test('H-70 没有任务、没分组、没有角色的人，首页各说各的下一步；管理员看得到谁还没分组', async (t) => {
  const b = await board(t, {
    prepare: ({ people }) => Object.assign(people, { n1: person('n1', '新人甲', { groupId: 'gcl' }), n2: person('n2', '新人乙'), n3: person('n3', '新人丙', { roles: [] }) }),
  });
  for (const [who, word] of [['n1', /^暂无待处理事项/], ['n2', /^尚未加入任何组，请联系组长/], ['n3', /^暂无角色，请联系管理员/]] as const) {
    const { todo, watch, doing, empty } = home(b, who);
    assert.deepEqual([todo, watch, doing], [[], [], []], who);
    assert.match(empty.text, word);
  }
  assert.ok(titles(home(b, 'adm').todo).includes('新人乙未分组，无法安排工作'));
});

test('H-77 参与的人看得到在跟的开发和配合测试：写谁更新进度、哪天到哪天，没有要点的按钮', async (t) => {
  const b = await board(t);
  await b.go('dla', 'task.assign', { taskId: 'K112' }, { people: ['dev3', 'dev1'], count: 2, ownerId: 'dev3', reason: '一起跟' });
  const row = (who: Id, id: Id) => { const { title, why, acts } = home(b, who).doing.find((one: Row) => one.id === `task:${id}`); return [title, why, acts]; };
  assert.deepEqual(row('dev5', 'K104'), ['统一消息能力 · 同步接口开发：参与中', '进度由开发 4 更新，2 月 25 日～3 月 12 日', []]);
  assert.deepEqual(row('dev1', 'K112'), ['统一消息能力 · iOS 多端同步配合测试：参与中', '进度由开发 3 更新，3 月 25～29 日', []]);
  assert.match(home(b, 'dev5').line, /^参与中 1 项$/);
  const [joined] = b.see('dev5', (q) => q.mine()).joined;
  assert.deepEqual([joined.id, joined.acts.filter(({ ok }: Row) => ok)], ['K104', []]);
});

test('H-73 团队页打开的是自己当组长的组，不当组长的是所在组；不在任何组的看全部组', async (t) => {
  const pages = await startPages(t, { prepare: ({ groups }) => { groups.gtb.leadId = 'tl'; } });
  for (const [who, name] of [['dla', '客户端组'], ['tl', '测试一组'], ['dev5', '云服务组'], ['pm1', '共 6 个组']] as const) {
    await pages.as(who);
    assert.ok(pages.go('#/team').text.split('\n').slice(0, 4).join().includes(name), `${who} 应该看到${name}`);
  }
});

test('H-60 产品首页列自己提的需求：没交完的先摆六条，刚交完的也在，其余去“查看全部”；有常用入口', async (t) => {
  const pages = await startPages(t);
  await pages.as('pm1');
  const { text } = pages.go('#/home'), own = text.slice(text.indexOf('我提出的需求'), text.indexOf('常用入口'));
  const names = ['群聊基础能力', '通知设置', '离线消息补拉', '消息卡片', '统一消息能力', '消息置顶与免打扰', '消息翻译', '多语言适配'];
  assert.deepEqual(names.filter((name) => own.includes(name)), names.slice(0, 7));
  assert.match(own, /查看全部 8 条/);
  assert.match(text, /常用入口\n我的需求[\s\S]*交付矩阵/);
});

test('H-74 需求页、排期页、我的任务的第一句数得对，办完一件跟着变', async (t) => {
  const b = await board(t);
  const line = (page: 'demands' | 'plan') => b.see('dm', (q) => q[page]({})).line, mine = () => b.see('dev3', (q) => q.mine()).line;
  assert.equal(Object.keys(b.state.demands).length, 21);
  assert.equal(line('demands'), '21 条需求，6 条有风险，2 条含未排期目标，2 条已全部交付');
  assert.equal(line('plan'), '4 个交付目标未排期，其中 1 个待分工，1 个与产品期望不符，4 个未设置期望，1 个预计延期');
  assert.equal(mine(), '待处理 1 项 · 进行中 4 项；3 月 4～9 日已排 120%，可联系组长调整');
  await b.go('pm1', 'demand.create', {}, { name: '新提一条' });
  assert.match(line('demands'), /^22 条需求，/);
  await b.go('dm', 'plan.set', { items: [{ targetId: 'T111' }] }, ({ items }) => ({ items: items.map((item: Row) => ({ ...item, shiftId: 'am-9.4' })), reason: '先排上' }));
  assert.match(line('plan'), /^3 个交付目标未排期/);
  await b.go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
  assert.equal(mine(), '待处理 1 项 · 进行中 3 项');
});

test('H-75 分配抽屉：按人数的组只问几个人，按名单的组才选人', async (t) => {
  const pages = await startPages(t);
  await pages.as('tlb');
  const count = pages.form('task.assign', { taskId: 'K2203' }).text;
  assert.match(count, /安排人数/);
  assert.doesNotMatch(count, /^负责人/m);
  await pages.as('dla');
  const named = pages.form('task.assign', { taskId: 'K902' }).text;
  assert.match(named, /^负责人/m);
  assert.doesNotMatch(named, /安排人数/);
});

test('H-75 配合测试的分配抽屉：能填配合几天，不问用不上的工作量和开始日', async (t) => {
  const pages = await startPages(t);
  await pages.as('dla');
  const { text } = pages.form('task.assign', { taskId: 'K112' });
  assert.match(text, /配合天数/);
  assert.doesNotMatch(text, /预估工作量|开始日期/);
});

test('H-75 需求页、班次页上，说晚几天、超多少、缺多少的同一句话不出现两遍', async (t) => {
  const pages = await startPages(t), { state } = await pages.server.state();
  await pages.as('dm');
  const all = [...Object.keys(state.demands).map((id) => `#/demand/${id}`), ...Object.keys(state.shifts).map((id) => `#/version/shift/${id}`)]
    .map((page) => ({ page, said: pages.go(page).text.split('\n').filter((line) => /晚.*\d+ 天|已排 \d+%|尚缺/.test(line)) }));
  assert.ok(all.filter(({ said }) => said.length).length > 5, '真的有原因可查');
  assert.deepEqual(all.filter(({ said }) => new Set(said).size < said.length), []);
});

test('H-60 需求被退回补充：提出人首页写退回了、原因是什么，点了直接补；补完就没有了', async (t) => {
  const b = await board(t);
  await b.go('pm1', 'demand.create', {}, { name: '夜间模式', kind: '需求' });
  const { id: demandId } = Object.values(b.state.demands).find(({ name }) => name === '夜间模式')!;
  await b.go('sel', 'demand.back', { demandId }, { reason: '缺少验收标准' });
  const cards = () => home(b, 'pm1').todo.filter(({ title }: Row) => title.startsWith('夜间模式'));
  const [{ title, why, act }] = cards();
  assert.deepEqual([title, why, act.type, act.ok], ['夜间模式 · 已退回，待补充', '退回原因：缺少验收标准', 'demand.edit', true]);
  await b.go('pm1', act.type, act.payload, { desc: '夜里看得清' });
  assert.deepEqual(cards(), []);
});

test('H-62 SE 首页：在做的设计写明哪些任务在等它；SE 组长那边也有一条', async (t) => {
  const b = await board(t);
  assert.match(home(b, 'se1').doing.find(({ id }: Row) => id === 'task:K1201').why, /预计 3 月 9 日完成.*后续任务：iOS 通讯录开发/);
  assert.match(home(b, 'sel').watch.find(({ title }: Row) => title.includes('通讯录方案设计')).why, /后续任务：iOS 通讯录开发/);
});

test('H-63 首页接下来的任务：前面没做完的写等哪条、预计哪天，多的折起来；没有要等的写可提前开始，到了开始那天出“可开始”，点了就是进行中', async (t) => {
  const b = await board(t), of = (who: Id, taskId: Id): Row => { const { todo, doing } = home(b, who), all = [...todo, ...doing]; return { row: all.find(({ id }: Row) => id === `task:${taskId}`), all }; };
  const wait = of('t2', 'K903'), last = wait.all.at(-1);
  assert.deepEqual([wait.row.title, wait.row.why, wait.row.act], ['登录安全升级 · 登录安全测试：未开始', '等待登录安全开发，预计 3 月 9 日完成，由开发 6 负责', null]);
  assert.equal(b.see('t2', (q) => q.mine().waiting.length), wait.all.length + last.more, '没列出来的几项写在“另有”里');
  assert.deepEqual([last.moreText, last.moreTo.page], [`另有 ${last.more} 项同类事项`, 'mine']);
  // 前面的晚了，等的那天跟着变
  await b.go(b.state.tasks.K902.ownerId!, 'task.start', { taskId: 'K902' });
  await b.go(b.state.tasks.K902.ownerId!, 'task.left', { taskId: 'K902' }, { left: 6, reason: '接口没好' });
  const { end } = b.c.task.K902;
  assert.ok(end! > '2027-03-09');
  assert.equal(of('t2', 'K903').row.why, `等待登录安全开发，预计 3 月 ${+end!.slice(8)} 日完成，由开发 6 负责`);

  // 前面没有要等的，没到计划日也能先开始
  const early = of('dev8', 'K1601').row;
  assert.deepEqual([early.title, early.why, early.act.type, early.act.ok], ['证书更换 · 换证书开发：未开始', '计划 3 月 8 日开始，可提前开始', 'task.start', true]);
  await b.to('2027-03-08');
  const today = of('dev8', 'K1601').row;
  assert.deepEqual([today.title, today.act.type], ['证书更换 · 换证书开发：可开始', 'task.start']);
  assert.ok(home(b, 'dev8').todo.some(({ id }: Row) => id === today.id));
  await b.go('dev8', today.act.type, today.act.payload);
  assert.equal(of('dev8', 'K1601').row.title, '证书更换 · 换证书开发：进行中');
});

test('G10 H-71 准备清单：首页的卡点开就能办，办完少一张、清单里标已就绪；1、2 级的首页没有这些卡', async (t) => {
  const b = await board(t), setup = (who: Id) => home(b, who).todo.filter(({ code }: Row) => code === 'setup');
  const undone = () => b.see('adm', (q) => q.settings().checklist.filter(({ ok, key }: Row) => !ok && key !== 'source').length); // DevOps 是可选的
  const short = setup('adm').find(({ id }: Row) => id === 'setup:shifts')!, before = undone();
  assert.deepEqual([setup('adm').length, short.title, before], [5, 'Android 8.x 维护线后续班次不足', 5]);
  for (let n = 0; n < 6 && setup('adm').some(({ id }: Row) => id === short.id); n++) await b.go('adm', short.act.type, short.act.payload, (vals) => ({ ...vals, reason: '后面排不了' }));
  assert.deepEqual([setup('adm').map(({ id }: Row) => id), undone()], [['setup:maps', 'setup:reach', 'setup:dates', 'setup:tests'], before - 1]);
  // 开发经理的管理范围：没设过的列出来，逐个设完就没了；只有管理员看得到
  const reach = () => b.see('adm', (q) => q.settings().checklist.find(({ key }: Row) => key === 'reach')) as Row;
  assert.equal(reach().text, '开发经理丁、开发经理甲、开发经理乙尚未指定管理的组');
  for (let n = 0; n < 4 && !reach().ok; n++) await b.go('adm', reach().act.type, reach().act.payload, (vals) => ({ ...vals, scope: n ? ['gcl'] : '全部' }));
  assert.deepEqual([reach().ok, reach().text, b.state.people.dma.scope !== undefined], [true, '各开发经理均已指定管理的组', true]);
  assert.ok(!setup('adm').some(({ id }: Row) => id === 'setup:reach'));
  assert.ok(!b.see('dm', (q) => q.settings().checklist.some(({ key }: Row) => key === 'reach')));
  assert.deepEqual(['dev5', 't1', 'pm1'].map((who) => setup(who).length), [0, 0, 0]);
});

test('H-78 请假撞上配合测试：组长那条写哪条配合测试要改人，点开就是分配、改完就没了，本人也看得到；只有需求外工作超出的，写调整安排，不给换人、登记请假', async (t) => {
  const b = await board(t), over = (who: Id, name: string) => { const { todo, watch } = home(b, who); return [...todo, ...watch].filter(({ title }: Row) => title.startsWith(`${name}在`)); };
  await b.go('dla', 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6', withIds: ['K112'], reason: '开发 3 去支援' });
  const { start } = b.c.task.K112;
  await b.go('dla', 'leave.add', { personId: 'dev6' }, { from: start!, to: start!, reason: '有事' });
  const [{ title, why, act }] = over('dla', '开发 6 ');
  assert.match(title, /请假，当日仍安排了 1 项工作/);
  assert.match(why, /iOS 多端同步配合测试需调整参与人员/);
  assert.deepEqual([act.type, act.payload, act.ok], ['task.assign', { taskId: 'K112' }, true]);
  assert.equal(over('dev6', '本人').length, 1);
  await b.go('dla', act.type, act.payload, (vals) => ({ ...vals, ownerId: 'dev1', people: ['dev1'] }));
  assert.deepEqual([over('dla', '开发 6 '), over('dev6', '本人')], [[], []]);

  for (const name of ['值守', '培训']) await b.go('tl', 'other.add', { personId: 't4' }, { name, ratio: 60, from: '2027-04-19', to: '2027-04-23', reason: '临时安排' });
  const [extra] = over('tl', '测试 4 ');
  assert.match(extra.title, /已排 120%/);
  assert.match(extra.why, /均为需求外工作，请调整安排/);
  assert.equal(extra.act ?? null, null);
});
