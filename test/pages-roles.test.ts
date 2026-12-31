// 按身份看：打开首页、我的任务、团队、设置，先看到什么，能直接办什么；办不了的写找谁。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startPages } from './support/pages.ts';
import { reads } from './support/reads.ts';

test('H-60 H-62 H-64 H-65 H-66 H-67 H-68 首页：标题先说几件，第一张卡写清是什么事、按钮直接办', async (t) => {
  const pages = await startPages(t);
  const cards: [who: string, title: string, first: string, why: string, button: string][] = [
    ['pm1', '待处理 4 项 · 需关注 3 项', '消息翻译 · 交付内容待明确', '才能安排分工和排期', '选择交付火车'],
    ['se1', '待处理 2 项 · 进行中 1 项 · 需关注 2 项', '通讯录改版 · iOS 主线：依赖项待明确', '尚未明确具体的 SR 或 AR', '明确依赖项'],
    ['sel', '待处理 2 项 · 需关注 1 项', '待分配', '设计截止日 4 月 2 日', '分配人员'],
    ['dla', '待处理 6 项 · 需关注 1 项', '开发 3 在 3 月 4～9 日已排 120%', '超出上限 20 个百分点', '换人'],
    ['dlb', '待处理 5 项', '同步接口联调预计晚 3 天', '联调截止日为 3 月 9 日', '调整投入'],
    ['tl', '待处理 7 项 · 需关注 3 项', '通知设置测试：待接单', '测试截止日为 3 月 15 日', '前往接单'],
    ['tm', '待处理 1 项 · 需关注 5 项', '全量测试尚缺 6 人天', '尚缺 6 人天（未分配人员）', '安排全量测试'],
    ['dm', '我负责的 3 列火车', '今天跟进 1 件', '3 月 9 日要联调，按现在的安排 12 日才完成', '看安排'],
  ];
  for (const [who, title, first, why, button] of cards) {
    await pages.as(who);
    const shown = pages.go('#/home');
    reads(shown, title, first, why, button);
    assert.ok(shown.can.includes(button), `${who} 的“${button}”点得了：${shown.can.join('、')}`);
  }
});

test('H-61 H-63 H-77 开发、测试的首页和“我的任务”：手上这件先写，等前面的另列', async (t) => {
  const pages = await startPages(t);
  await pages.as('dev1');
  reads(pages.go('#/home'), '进行中 1 项', 'Android 多端同步开发', '剩余 5 人天，预计 3 月 10 日完成，当日即提测截止日', '更新剩余工作量', '提测');
  reads(pages.go('#/mine'), '进行中 1 项', '3 月 4～10 日已排满', '当前任务', '开发中', '更新剩余工作量', '近期完成 2 项');
  await pages.as('t1');
  reads(pages.go('#/home'), '进行中 1 项', '另有 1 项等待前序任务');
  reads(pages.go('#/mine'), '当前任务', 'Android 搜索测试', '后续任务', '等待 Android 多端同步开发，预计 3 月 10 日完成', '晚于测试截止日（3 月 15 日）2 天');
  // 没有任务的人不写“正常”，写接下来会怎样
  await pages.as('pm1');
  reads(pages.go('#/mine'), '暂无分配给我的任务', '组长分配后会发送通知');
});

test('A-24 H-73 H-76 V-23 换人：组长从首页、组页、个人页都能点开，2 级的人看不到按钮，写明找谁', async (t) => {
  const pages = await startPages(t), places = ['#/home', '#/team?group=gcl', '#/team/person/dev3'];
  await pages.as('dla');
  for (const hash of places) assert.ok(pages.go(hash).can.includes('换人'), hash);
  reads(pages.go('#/team/person/dev3'), '3 月 4～9 日安排了 4 项工作，共 120%', '建议先转交：iOS 多端同步开发');
  await pages.as('dev6');
  for (const hash of places) assert.ok(!pages.go(hash).can.includes('换人'), hash);
  reads(pages.go('#/team?group=gcl'), '分配人员、换人请联系开发组长甲');
  reads(pages.go('#/team/person/dev6'), '请假、换人请联系开发组长甲', '查看我的任务');
});

test('A-14 A-22 权限说明照当前的等级表写；2 级能看设置各页，不能改的不给按钮', async (t) => {
  const pages = await startPages(t);
  await pages.as('dev6');
  reads(pages.go('#/settings/roles'), '5 级', '管理员', '4 级', '开发组长、开发经理', '3 级', '2 级', '开发、SE、测试', '当前身份', '1 级', '产品');
  for (const [page, button] of [['people', '添加人员'], ['groups', '新建组'], ['roles', '调整角色等级'], ['calendar', '调整工作日']])
    assert.ok(!pages.go(`#/settings/${page}`).can.includes(button!), page);
  await pages.as('adm');
  const { vals } = pages.act.form('level.set', {});
  const done = await pages.client.commit('level.set', { ...vals, levels: { ...vals.levels, 开发组长: 3 }, reason: '试行' });
  assert.ok(done.ok, JSON.stringify(done.trouble));
  reads(pages.go('#/settings/roles'), '4 级', '开发经理', '3 级', '开发组长');
  assert.doesNotMatch(pages.go('#/settings/roles').text, /开发组长、开发经理/);
});

test('H-74 每页第一句是结论：几条、几列、几个，最要紧的写在后面', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  const says = {
    demand: '我管理的 3 列火车 · 待处理 8 条 · 预计延期 1 条',
    version: '我管理的 3 列火车：2 项待协调，其中 1 项晚 3 天',
    'version/shift/am-9.4': '1 个目标待分配，4 月 13 日封版，剩余 27 个工作日',
    plan: '4 个交付目标未排期，其中 1 个待分工',
    team: '开发 3 在 3 月 4～9 日已排 120%，15 项任务尚未分配人员',
    analysis: '今年以来：8 个目标中 6 个按首次计划发布（75%），2 个未按期',
    settings: '4 项配置待完善',
  };
  for (const [page, say] of Object.entries(says)) assert.equal(pages.go(`#/${page}`).all('h1')[0]?.text.replaceAll('\n', ''), say, page);
});

test('A-22 C-25 改不了的地方写明要几级、现在几级、找谁；日历写还剩几天', async (t) => {
  const pages = await startPages(t);
  await pages.as('dev6');
  reads(pages.go('#/settings/people'), '添加、编辑人员需 3 级权限（', '当前身份为 2 级（开发）。可联系开发组长甲');
  reads(pages.go('#/settings/groups'), '新建、编辑组需 3 级权限（', '当前身份为 2 级（开发）。可联系开发组长甲');
  reads(pages.go('#/settings/calendar'), '调整工作日需 4 级权限（', '可联系开发组长甲', '2027 年 12 月 31 日，还剩 302 天');
  await pages.as('dm');
  for (const page of ['people', 'groups', 'calendar']) assert.doesNotMatch(pages.go(`#/settings/${page}`).text, /当前身份为/, page);
});

test('H-30 名单每一行的按钮带人名，读屏听得出是谁的', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  const labels = pages.go('#/settings/people').all('tr', (row) => /main-tr/.test(String(row.props.class))).flatMap((row) => row.all('button')).map(({ props }) => String(props['aria-label'] ?? ''));
  assert.ok(labels.includes('编辑人员：开发 5'), labels.slice(0, 6).join('、'));
  assert.ok(labels.every((label) => /：.+/.test(label)), labels.filter((label) => !/：.+/.test(label)).join('、'));
});

test('F-56 R-08 没选身份的人也看得到要办的按钮，点得了；火车、班次、名单都一样', async (t) => {
  const pages = await startPages(t, { options: { instance: '体验' } });
  const wants = {
    'version/train/am': ['新增班次', '编辑', '核对并确认'],
    'version/shift/am-9.3': ['更多', '登记合入'],
    'settings/people': ['添加人员'],
    'settings/calendar': ['调整工作日'],
  };
  for (const [page, buttons] of Object.entries(wants)) {
    const { can } = pages.go(`#/${page}`);
    for (const button of buttons) assert.ok(can.includes(button), `${page} 没有“${button}”：${can.join('、')}`);
  }
});
