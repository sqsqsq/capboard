// 1.2.0 各页面写的数、字和按钮，换成 2.0.0 的内容再守一遍。时间线和班次页在 keep-web-shift.test.ts。
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { num } from '../src/plan/base.ts';
import { say } from '../src/plan/say.ts';
import type { Id } from '../src/plan/types.ts';
import { board, type Board } from './support/keep.ts';
import { startPages, type Pages, type Shown } from './support/pages.ts';

type Row = Record<string, any>;
const labels = (row: Row) => row.acts.map(({ label }: Row) => label);
const mine = (b: Board, who: Id): Row => b.see(who, (q) => q.mine());
/** 照抽屉的预填，改几样，走页面自己的保存 */
async function save({ client, act }: Pages, type: string, payload: object, set: object) {
  const done = await client.commit(type, { ...act.form(type, payload).vals, ...payload, ...set });
  assert.ok(done.ok, `${type}：${JSON.stringify([done.trouble, done.errors])}`);
}
const classes = ({ props }: Shown) => String(props.class ?? '').split(' ');
/** 负载图里能展开的几行 */
const people = (page: Shown) => page.all('button', (el) => classes(el).includes('ld-r'));

test('改了一个角色的等级，设置页那张表里角色换到新的一级', async (t) => {
  const b = await board(t), rows = () => b.see('adm', (q) => q.settings().levels.map(({ level, roles }: Row) => `${level} ${roles.join('、')}`));
  assert.deepEqual(rows(), ['1 产品', '2 开发、SE、测试', '3 SE 组长、测试组长、测试经理', '4 开发组长、开发经理', '5 管理员']);
  await b.go('adm', 'level.set', {}, ({ levels }) => ({ levels: { ...levels, 测试: 3 }, reason: '试行' }));
  assert.deepEqual(rows().slice(1, 3), ['2 开发、SE', '3 测试、SE 组长、测试组长、测试经理']);
});

test('产品首页：不随火车的需求写几项任务进行中，日子是最晚那项的完成日', async (t) => {
  const b = await board(t), row = () => { const [{ date, text }] = b.see('pm2', (q) => q.wishes()).find(({ id }: Row) => id === 'D13').rows; return [date, text]; };
  assert.deepEqual(row(), [null, '2 项任务进行中'], '还有没分配的，先不写日子');
  await b.go('dlb', 'task.assign', { taskId: 'K1302' }, { startOn: '2027-03-15' });
  assert.deepEqual(row(), ['2027-03-19', '2 项任务进行中']);
});

test('配合测试跟着测试走：负责人没有开始、完成按钮；测试做完，它也做完', async (t) => {
  const b = await board(t), row = () => { const m = mine(b, 'dev3'); return [...m.now, ...m.doing, ...m.waiting].find(({ id }) => id === 'K112'); };
  const none = () => assert.deepEqual(labels(row()).filter((label: string) => /开始|完成|剩余/.test(label)), []);
  none();
  for (const [who, taskId] of [['dev3', 'K105'], ['dev4', 'K104']]) await b.go(who, 'task.finish', { taskId });
  await b.go('t3', 'task.start', { taskId: 'K106' });
  none();
  await b.go('t3', 'test.pass', { taskId: 'K106' });
  assert.equal(b.state.tasks.K112.state, '已完成');
});

test('H-61 R-22 测试开始以后，配合测试的人看到的是配合测试中、到哪天，没有要点的按钮；测试通过就结束，首页不再提', async (t) => {
  const b = await board(t);
  for (const [who, taskId] of [['dev3', 'K105'], ['dev4', 'K104']]) await b.go(who, 'task.finish', { taskId });
  await b.go('t3', 'task.start', { taskId: 'K106' });
  const { doing, waiting } = mine(b, 'dev3'), row = doing.find(({ id }: Row) => id === 'K112');
  assert.ok(!waiting.some(({ id }: Row) => id === 'K112'));
  assert.deepEqual([row.stateText, row.dates, labels(row)], ['配合测试中', '3 月 4～8 日', []]);
  assert.doesNotMatch(row.dueText, /提测/);
  await b.to('2027-03-08');
  await b.go('t3', 'test.pass', { taskId: 'K106' });
  assert.equal(mine(b, 'dev3').done.find(({ id }: Row) => id === 'K112').stateText, '已完成');
  assert.doesNotMatch(JSON.stringify(b.see('dev3', (q) => q.home())), /配合测试/);
});

test('V-19 还不能开始的任务写在等哪几项、各自哪天完成；做完的写实际做完那天', async (t) => {
  const b = await board(t), wait = mine(b, 't1').waiting.find(({ id }: Row) => id === 'K103');
  assert.deepEqual(wait.waits.map(({ text }: Row) => text), ['等待 Android 多端同步开发，预计 3 月 10 日完成，由开发 1 负责', '等待同步接口开发，预计 3 月 12 日完成，由开发 4 负责']);
  await b.to('2027-03-08');
  await b.go('dev4', 'task.finish', { taskId: 'K104' });
  assert.deepEqual(mine(b, 't1').waiting.find(({ id }: Row) => id === 'K103').waits.map(({ id }: Row) => id), ['K102']);
  assert.deepEqual(mine(b, 'dev4').done.map(({ id, doneOn }: Row) => [id, doneOn])[0], ['K104', '2027-03-08']);
});

test('我的任务：做完的从新到旧，只列最近 10 个工作日', async (t) => {
  const b = await board(t), done = () => mine(b, 'dev3').done.map(({ id }: Row) => id);
  for (const [day, taskId] of [['2027-03-05', 'K501'], ['2027-03-08', 'K301']]) {
    await b.to(day);
    await b.go('dev3', 'task.finish', { taskId });
  }
  const at = (id: Id) => done().indexOf(id);
  assert.ok(at('K301') >= 0 && at('K301') < at('K501'), done().join());
  await b.to('2027-03-22');
  assert.deepEqual([at('K301') >= 0, at('K501')], [true, -1]);
});

test('V-20 打开团队页，第一个超限的人已经展开；筛“负载超限”只剩超限的人；没人超限时谁也不展开', async (t) => {
  const pages = await startPages(t), { go } = pages, open = (page: Shown) => people(page).filter(({ props }) => props['aria-expanded']).map(({ text }) => text.slice(0, 4));
  await pages.as('dla');
  assert.deepEqual([open(go('#/team')), open(go('#/team?group=gcl'))], [['开发 3'], ['开发 3']]);
  assert.equal(people(go('#/team?group=gcl&show=over')).length, 1);
  assert.ok(people(go('#/team?group=gcl')).length > 5);
  await save(pages, 'task.swap', { taskId: 'K105', fromId: 'dev3' }, { toId: 'dev6' });
  assert.match(go('#/team?group=gcl&show=over').text, /暂无负载超限的成员/);
  assert.doesNotMatch(go('#/team').text, /负载超限人员/);
});

test('团队页每天一柱：超出写百分比并标红，请假的写请假，移上去写哪天、哪几项各占多少', async (t) => {
  const pages = await startPages(t, { today: '2027-03-09' });
  await pages.as('dla');
  const rows = people(pages.go('#/team?group=gcl')), days = (name: string) => rows.find(({ text }) => text.startsWith(name))!.all('span', (el) => classes(el).includes('ld-d'));
  const [today, next] = days('开发 3');
  assert.deepEqual([today.text, classes(today).includes('over'), next.text, classes(next).includes('over')], ['120%', true, '', false]);
  assert.match(String(today.props['data-tip']), /^3 月 9 日 共 120%\n(.+ \d+%\n?){4}$/);
  assert.deepEqual(days('开发 8').filter(({ text }) => text).map(({ text, props }) => [text, props['data-tip']]), [['请假', '3 月 18 日 请假'], ['请假', '3 月 19 日 请假']]);
});

test('团队：一个组每天能投入多少、已排多少；按人数安排的组不列人；没有超的写人力充足', async (t) => {
  const b = await board(t), group = (id: Id): Row => b.see('dm', (q) => q.group(id, { days: 3 }));
  assert.deepEqual(group('gcl').bars.map(({ date, cap, used }: Row) => [date, cap, used]), [['2027-03-04', 650, 470], ['2027-03-05', 650, 470], ['2027-03-08', 650, 490]]);
  const { line, bars, people: list, tasks } = group('gin');
  assert.deepEqual([line, bars[0].cap, bars[0].used, list, tasks[0].peopleText], ['人力充足', 300, 100, [], '接入组 2 人']);
});

/** 需求清单：每行的名字，和下面那几格 */
const listed = (page: Shown) => page.all('tr').slice(1).map(({ text }) => text.split('\n')[0]);

test('V-01 需求清单的先后：预计延期、有风险、未排期、按期的往下排，已交付的在最后', async (t) => {
  const { as, go } = await startPages(t);
  await as('dm');
  const rows = go('#/demand?view=list').all('tr').slice(1).map(({ text }) => text.split('\n'));
  const words = ['预计延期', '有风险', '未排期', '待接单', '预计按期', '进行中', '已上车', '已全部交付'];
  const at = rows.map((row) => words.findIndex((word) => row.includes(word))).filter((n) => n >= 0);
  assert.deepEqual([rows[0]![0], rows.at(-1)![0]], ['统一消息能力', '群聊基础能力']);
  assert.deepEqual(at, at.toSorted((a, b) => a - b));
  assert.deepEqual([...new Set(at)], words.map((_, n) => n));
});

test('V-22 需求列表的筛选：仅紧急、搜索写在地址里，火车一直记着；进一条需求再返回，还是那几条', async (t) => {
  const pages = await startPages(t), { go, U } = pages;
  await pages.as('adm');
  for (const demandId of ['D3', 'D14', 'D4', 'D9']) await save(pages, 'demand.edit', { demandId }, { urgent: '紧急', urgentWhy: '审计要求' });
  const only = '#/demand?view=list&only=紧急', both = `${only}&q=消息`;
  assert.deepEqual([listed(go(only)), listed(go(both))], [['登录安全升级', '消息置顶与免打扰', '老机型消息同步', '消息归档'], ['消息置顶与免打扰', '老机型消息同步', '消息归档']]);
  U.useTrains('demand').only('im');
  // 不随火车的筛火车时照样在，免得漏看
  assert.deepEqual(listed(go(both)), ['消息置顶与免打扰', '消息归档']);
  go('#/demand/D3');
  assert.deepEqual(listed(go(both)), ['消息置顶与免打扰', '消息归档']);
});

test('V-22 紧急程度：平时收着，填过的打开就看得到理由；改回普通，理由和标签都没了', async (t) => {
  const pages = await startPages(t), { go } = pages;
  await pages.as('dm');
  const fold = () => { const [one] = pages.form('demand.edit', { demandId: 'D14' }).all('details'); return [!!one!.props.open, /理由/.test(one!.text)]; };
  assert.deepEqual(fold(), [false, false]);
  await save(pages, 'demand.edit', { demandId: 'D14' }, { urgent: '紧急', urgentWhy: '审计要求' });
  assert.deepEqual([fold(), /紧急/.test(go('#/demand/D14').text)], [[true, true], true]);
  // 页面选回普通时理由跟着清空；就算带着旧理由提交，也不留
  await save(pages, 'demand.edit', { demandId: 'D14' }, { urgent: null, urgentWhy: '审计要求' });
  assert.deepEqual([fold(), /紧急|审计要求/.test(go('#/demand/D14').text)], [[false, false], false]);
});

test('V-19 首页每种角色主按钮最多一个，有要办的就在第一件上', async (t) => {
  const { as, go } = await startPages(t), odd: string[] = [];
  for (const who of ['pm1', 'pm2', 'se1', 'sel', 'dla', 'dlb', 'dlc', 'tl', 'dev1', 'dev3', 'dev5', 't1', 'tm', 'dm', 'adm']) {
    await as(who);
    const page = go('#/home'), main = [...page.all('button'), ...page.all('a')].filter((el) => classes(el).includes('pri')).map(({ text }) => text);
    const lines = page.text.split('\n'), todo = lines.some((line) => /^待处理 \d+ 项/.test(line));
    if (main.length > 1 || (todo && main.length !== 1) || (todo && lines.indexOf(main[0]!) > 6)) odd.push(`${who}：${main.join('、')}`);
  }
  assert.deepEqual(odd, []);
});

test('V-19 不管火车的人，首页写近期关键节点：自己任务的完成日，和有关班次的封版、发布日，按日子排', async (t) => {
  const { as, go } = await startPages(t);
  await as('t1');
  const [panel] = go('#/home').all('section', ({ props }) => props['aria-label'] === '近期关键节点');
  assert.deepEqual(panel!.text.split('\n').slice(1), [
    '3 月 5 日', 'Android 搜索测试', '预计完成', '3 月 15 日', 'Android 主线 · 9.3', '封版', '3 月 25 日', 'Android 主线 · 9.3', '发布',
    '4 月 13 日', 'Android 主线 · 9.4', '封版', '4 月 23 日', 'Android 主线 · 9.4', '发布',
  ]);
});

const skip = !existsSync('src/web/main.tsx');
const source = () => ['src/web/ui', 'src/web/pages'].flatMap((dir) => readdirSync(dir).filter((name) => /\.tsx?$/.test(name)).map((name) => readFileSync(`${dir}/${name}`, 'utf8'))).join('\n');

test('名词解释：页面上标了名词的，个个查得到，解释里没有已经并掉的角色', { skip }, () => {
  const used = new Set([...source().matchAll(/\bTerm\b[^>}]{0,12}?\bk(?:=|: )['"]([^'"]+)['"]/g)].map(([, word]) => word!));
  assert.ok(used.size >= 7, [...used].join('、'));
  for (const word of [...used, '合入', '上车', '交付内容', '交付目标', '期望', '计划', '预计', '联调截止日', '提测截止日']) {
    assert.ok(say.term(word).length > 6, `${word} 没有解释`);
    assert.doesNotMatch(say.term(word), /版本经理|SL|开发代表/);
  }
});

test('下拉框一律跟着数据走，换了数据以后显示的还是现在选中的', { skip }, () => assert.doesNotMatch(source(), /<select[^>]*defaultValue|'select', \{[^}]*defaultValue|Select[^>}]*defaultValue/));

test('日期段、负数全站一个写法：同月、跨月、只有一天；差一点点的写 0，不写负 0', () => {
  assert.deepEqual([say.range('2027-03-04', '2027-03-08'), say.range('2027-03-30', '2027-04-02'), say.range('2027-03-04', '2027-03-04')], ['3 月 4～8 日', '3 月 30 日～4 月 2 日', '3 月 4 日']);
  assert.deepEqual([num(-0), num(-0.04), num(-0.5)], ['0', '0', '-0.5']);
});

test('抽屉开着时 Tab 只在里面走，折起来的几格停不到：抽屉是模态对话框，折叠用 details', { skip }, async (t) => {
  const pages = await startPages(t);
  await pages.as('pm1');
  const drawer = pages.form('demand.create', {}), [fold] = drawer.all('details');
  assert.deepEqual([drawer.all('dialog').length, /紧急程度/.test(fold!.text), !!fold!.props.open], [1, true, false]);
  assert.match(source(), /\.showModal\(\)/);
});

test('说明一律用看板自己的浮层，键盘和触屏也看得到：网页标签上不用浏览器自带的 title', { skip }, () => {
  assert.deepEqual([...source().matchAll(/h\('[a-z][a-z0-9]*', \{[^{}]*\btitle:[^{}]*|<[a-z][a-z0-9]*\s(?:[^<>]*\s)?title=/g)].map(([text]) => text), []);
});

test('V-18 只差一组没定人、没给日子的需求：产品首页、矩阵、需求页都写还差哪组，不写成按期；分配以后换成按期情况', async (t) => {
  const pages = await startPages(t), on = async (who: Id, hash: string) => { await pages.as(who); return pages.go(hash).text; };
  const own = (text: string) => text.split('\n').find((line) => line.startsWith('离线消息补拉Android'))!;
  assert.match(own(await on('pm1', '#/home')), /计划 9\.3，测试一组的就绪日待定$/);
  for (const hash of ['#/demand', '#/demand/D10']) assert.match(await on('pm1', hash), /离线消息补拉[^]*?待分配开发中\nAndroid 待分配1 项任务待分配/, hash);
  assert.match(await on('pm1', '#/demand/D10'), /待测试组长甲分配人员/);
  await pages.as('tl');
  await save(pages, 'task.assign', { taskId: 'K1002' }, { people: ['t2'], count: 1, ownerId: 't2', reason: '先补测' });
  const after = await on('pm1', '#/demand/D10');
  assert.doesNotMatch(after, /待分配/);
  assert.match(after, /预计按期|有风险|预计延期/);
  assert.doesNotMatch(own(await on('pm1', '#/home')), /待定/);
});

test('H-59 不随火车、还没分工的需求：清单和需求页都不写“暂无延期风险”，也不写封版', async (t) => {
  const pages = await startPages(t, { prepare: (state) => {
    const { D16 } = state.demands;
    Object.assign(state, { demands: { D16: { ...D16, kind: '需求', by: 'pm1', noTrain: true, dueOn: '2027-03-31', done: null } }, contents: {}, targets: {}, tasks: {} });
  } });
  await pages.as('pm1');
  for (const [hash, word] of [['#/demand', '暂无进行中的任务'], ['#/demand/D16', '待 SE 分工']]) {
    const { text } = pages.go(hash);
    assert.ok(text.includes(word), text);
    assert.doesNotMatch(text, /暂无延期风险|封版/);
  }
});

test('V-19 H-09 有人排多了、日子还赶得上：产品在需求清单和需求页看得到有风险，写谁、哪几天、超多少、等谁处理', async (t) => {
  const pages = await startPages(t);
  await pages.as('pm1');
  assert.match(pages.go('#/demand').text, /消息置顶与免打扰[\s\S]*?iOS 有风险\s*开发 3 负载超限/);
  const { text } = pages.go('#/demand/D3');
  for (const word of ['iOS 主线 · 9.1 发布有风险', '开发 3 在 3 月 4～9 日已排 120%，超出上限 20 个百分点。影响：消息置顶与免打扰 · iOS 主线', '待开发组长甲换人']) assert.ok(text.includes(word), `没有“${word}”：\n${text}`);
});
