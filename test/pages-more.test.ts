// 2.0.0 检视以后补的：该写清的写清，该给的入口给到。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Group } from '../src/web/ui/stack.ts';
import { shellOf } from './support/keep.ts';
import { startPages, type Pages, type Shown } from './support/pages.ts';
import { reads } from './support/reads.ts';

type Vals = { vals: object };
/** 照抽屉的预填，改几样，走页面自己的保存 */
async function save({ client, act }: Pages, type: string, payload: object, set: object = {}) {
  const { vals } = (act.form as (type: string, payload: object) => Vals)(type, payload);
  const done = await client.commit(type, { ...vals, ...payload, ...set });
  assert.ok(done.ok, `${type}：${JSON.stringify([done.trouble, done.errors])}`);
}
const press = (shown: Shown, text: string) => {
  const [button] = shown.all('button', (b) => b.text === text);
  assert.ok(button, `没有“${text}”：\n${shown.text}`);
  (button.props.onClick as () => void)();
};
/** 开着的那几个可多选的按钮 */
const chosen = (shown: Shown) => shown.all('button', (b) => b.props['aria-pressed'] === true).map((b) => b.text);

test('U-01 只有设计任务不算分过工；补分工时默认“开发”，只勾还没分的目标，没填工作量的写出来', async (t) => {
  const pages = await startPages(t), work = '#/demand/D11/work';
  await pages.as('se1');
  press(pages.go(work), '添加任务');
  const shown = pages.go(work);
  // 另外两列早就分过了，只勾没分的那一列；V9.4 是上面那一块选中的部件版本
  assert.deepEqual(chosen(shown), ['V9.4', 'Android 8.x 维护线']);
  assert.equal(shown.all('input', (x) => x.props['aria-label'] === '开发：多语言适配，预估工作量（人天）').length, 1);
  // 选了组、没填工作量：能发，旁边写明
  const [groups] = shown.all('select', (x) => x.props['aria-label'] === '负责组' && !x.props.value);
  (groups.props.onChange as (e: object) => void)({ currentTarget: { value: 'gcl' } });
  reads(pages.go(work), '待发送', '工作量待估');
});

test('U-19 这一类只有一个组时，负责组先选上', async (t) => {
  // 只留一个开发组：别的开发组改成 SE 组，人和任务都不用动
  const pages = await startPages(t, {
    prepare: (s) => {
      for (const id of ['gsv', 'gin']) s.groups[id].kind = 'SE';
    }
  });
  await pages.as('se1');
  press(pages.go('#/demand/D11/work'), '添加任务');
  reads(pages.go('#/demand/D11/work'), '不分部件', '待发送', '工作量待估');
});

test('U-03 有没有组长按组长那一格算，标题写几个组没有', async (t) => {
  const pages = await startPages(t, { prepare: (s) => { s.groups.gsv.leadId = null; } });
  await pages.as('adm');
  reads(pages.go('#/settings/groups'), '共 6 个组，1 个组未设置组长', '云服务组', '未设置正组长');
});

test('U-04 A-15 取消不了的需求，提出人和开发经理也看得到这一项，写明为什么、找谁', async (t) => {
  const pages = await startPages(t);
  const end = (hash: string) => pages.acts(hash).filter((a) => a.type === 'demand.end' && 'kind' in a.payload && a.payload.kind === '取消');
  await pages.as('pm1');
  const [a] = end('#/demand/D3');
  assert.match((pages.act.can as (type: string, payload: object) => { reason: string })(a.type, a.payload).reason, /须由该火车的管理人（开发经理丁）撤出/);
  await pages.as('dev1');
  assert.deepEqual(end('#/demand/D3'), [], '和这条需求无关的人不摆');
  // 关闭、退回也一样：归本人办、这一条办不了的，留着说原因
  await pages.as('adm');
  const why = (type: string, kind?: string) => pages
    .acts('#/demand/D3')
    .filter((x) => x.type === type && (!kind || ('kind' in x.payload && x.payload.kind === kind)))
    .map((x) => (pages.act.can as (type: string, payload: object) => { reason: string })(x.type, x.payload).reason);
  assert.match(why('demand.end', '关闭').join(), /不能关闭/);
  assert.match(why('demand.back').join(), /已分工，不能退回/);
});

test('N-05 A-15 取消以后又恢复：目标都撤出了，先请人重新纳入，不催着分人', async (t) => {
  const pages = await startPages(t);
  await pages.as('adm');
  await save(pages, 'demand.end', { demandId: 'D11', kind: '取消' }, { reason: '业务调整' });
  await save(pages, 'demand.reopen', { demandId: 'D11' }, { reason: '取消有误' });
  reads(pages.go('#/demand/D11'), '多语言适配', '3 个交付目标均已撤出', '重新纳入交付目标');
  // 加回来一个，就回到平常的说法
  await save(pages, 'target.restore', { targetId: 'T111' });
  assert.doesNotMatch(pages.go('#/demand/D11').text, /均已撤出/);
});

test('N-06 清单上只说一个目标的分工情况时，写明是哪一列', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  reads(pages.go('#/demand?view=list&mine=0'), '统一消息能力', 'iOS 主线：已派发的 2 个组均已回复');
});

test('N-04 N-08 H-50 从 1.2.0 带过来的：不写成 DevOps 来的，不发车不写成待分配办的', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      s.shifts['a8-8.10'].off = { on: '2027-03-04', by: '系统:升级', reason: '1.2.0 里定的不发车' };
    }
  });
  await pages.as('dm');
  const page = pages.go('#/version/shift/a8-8.10');
  reads(page, '本班次不发车', '升级时按 1.2.0 的设置记为不发车');
  assert.doesNotMatch(page.text, /待分配于/);
});

test('N-04 变更记录分类：1.2.0 的旧记录只看改的是什么，不按正文里的“排期”归到计划', async (t) => {
  const old = { on: '2027-02-01', by: 'dm', type: 'x', demandId: 'D14', reason: '', from: '1.2.0' };
  const mine = [
    { ...old, id: 'v1', kind: 'demand', objId: 'D14', text: '取消需求：状态：待排期 → 已取消' },
    { ...old, id: 'v2', kind: 'target', objId: 'T1', text: '改计划班次：27.04 → 27.05' },
    { ...old, id: 'v3', kind: 'task', objId: 'K1', text: '开始任务' }
  ];
  const pages = await startPages(t);
  await pages.as('dm');
  const plain = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url).includes('/logs?') ? Response.json({ logs: mine }) : plain(url, init));
  t.after(() => { globalThis.fetch = plain; });
  await pages.logs('demand', 'D14');
  const at = (kind: string) => pages.go(`#/demand/D14/log?kind=${kind}`).text;
  assert.match(at('scope'), /状态：待排期 → 已取消/);
  assert.match(at('plan'), /改计划班次/);
  assert.doesNotMatch(at('plan'), /已取消|开始任务/);
  assert.match(at('work'), /开始任务/);
});

test('不分部件的共用开发任务，也能添加接口测试任务', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      for (const x of Object.values(s.tasks)) if (x.demandId === 'D1' && x.phase === '测试') x.componentId = 'c-and';
      Object.assign(s.tasks.K104, { componentId: null, versionId: null });
    }
  });
  await pages.as('dm');
  const page = '#/demand/D1/work',
    rows = () => pages.go(page).all('div', (x) => x.props.role === 'group' && String(x.props['aria-label']).startsWith('测试：')).length,
    was = rows();
  press(pages.go(page), '添加接口测试任务');
  assert.ok(rows() > was, '点了要多出测试那几行');
});

test('办完以后，回执给一个去看那一条的按钮；已经在那一页的不给', async (t) => {
  const pages = await startPages(t), shell = shellOf(pages);
  await pages.as('dm');
  const edit = async (name: string) => {
    const { vals } = (pages.act.form as (type: string, payload: object) => Vals)('demand.edit', { demandId: 'D14' });
    const done = await pages.client.commit('demand.edit', { ...vals, demandId: 'D14', name });
    assert.ok(done.ok, JSON.stringify(done.errors));
    pages.U.receipt(done.receipt);
    return shell().all('div', (x) => x.props.class === 'rc-lane')[0].can;
  };
  pages.go('#/demand');
  assert.ok((await edit('消息归档甲')).includes('查看需求'));
  pages.go('#/demand/D14');
  assert.ok(!(await edit('消息归档乙')).includes('查看需求'));
});

test('U-10 一次登记几个目标的合入，也逐个勾，写明各自还差什么', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  reads(pages.form('target.merge', { targetIds: ['T3', 'T9'] }), '代码已全部合入的交付目标', '未完成');
});

test('U-18 新建火车：填好日期就看得到班次，差什么写什么，不等名称和管理人', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  reads(pages.form('train.add', {}), '将生成 4 个班次', '3 月 25 日发布');
  reads(pages.form('train.add', { managers: [] }), '将生成 4 个班次');
  reads(pages.form('train.add', { firstNo: '' }), '班次预览', '请填写首个班次号', '填好后，将在此显示班次日期');
});

test('U-25 名字和已有需求一样时，给一个去那条需求的入口', async (t) => {
  const pages = await startPages(t);
  await pages.as('pm2');
  const shown = pages.form('demand.create', { name: '消息搜索' });
  reads(shown, '需求名称', '查看“消息搜索”');
  assert.equal(shown.all('a', (a) => a.text === '查看“消息搜索”')[0].props.target, '_blank', '另开一页，填的还在');
});

test('H-59 不随火车的需求不说排期、不说封版', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      const only = Object.values(s.demands).filter((d) => d.noTrain).map((d) => d.id);
      for (const id of Object.keys(s.demands))
        if (!only.includes(id) && id !== 'D1') s.demands[id].end = { kind: '关闭', on: '2027-03-01', by: 'dm', reason: '' };
      s.demands.D14.rr = null;
    }
  });
  await pages.as('pm2');
  const one = pages.go('#/demand/D14');
  reads(one, '消息归档', '未关联 RR');
  assert.doesNotMatch(one.text, /封版前关联/);
});

test('H-68 过了发布日、一个目标都没有的班次：“设为不发车”和“确认发布”并排摆', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      for (const x of Object.values(s.targets)) if (x.plan === 'am-9.3') x.plan = null;
    },
    today: '2027-03-26'
  });
  await pages.as('dm');
  reads(pages.go('#/version/shift/am-9.3'), '设为不发车', '确认发布');
});

test('V-12 发布以后才做的配置：分工时勾“不关联交付目标”，写明不计入预计班次', async (t) => {
  const pages = await startPages(t);
  await pages.as('se1');
  press(pages.go('#/demand/D11/work'), '添加任务');
  reads(pages.go('#/demand/D11/work'), '不关联交付目标', '不计入预计班次');
});

test('V-14 H-61 完成任务时可以填实际工作量，不填写明按什么算；完成以后还能补填', async (t) => {
  const pages = await startPages(t);
  await pages.as('se1');
  reads(pages.form('task.finish', { taskId: 'K1201' }), '实际工作量', '不填写则按每天投入计算');
  await save(pages, 'task.finish', { taskId: 'K1201' }, { actualPd: 3 });
  reads(pages.form('task.actual', { taskId: 'K1201' }), '实际工作量', '人天');
});

/** 抽屉里“保存后的变化”那几组：填好这几样以后，页面会列哪几行 */
function listed({ act, U }: Pages, type: string, payload: object): string[] {
  const show = U.forms[type].impact as unknown as (pv: object, vals: object) => Group[];
  const pv = (act.preview as (type: string, payload: object) => object)(type, payload);
  return show(pv, payload).flatMap(({ title, rows }) => rows.map((r) => `${title}：${[r.name, r.from, r.to].join(' ')}`));
}

test('H-43 更新剩余工作量时，跟着变的后面几段逐条列出来', async (t) => {
  const pages = await startPages(t);
  await pages.as('dev3');
  const rows = listed(pages, 'task.left', { taskId: 'K105', left: 9 }).filter((x) => x.startsWith('任务：'));
  for (const name of ['iOS 多端同步开发', 'iOS 多端同步测试', 'iOS 多端同步配合测试'])
    assert.ok(rows.some((x) => x.includes(`${name} 3 月`) && / 5 月 \d+ 日$/.test(x)), `${name}：${rows.join('\n')}`);
});

test('H-04 改角色等级：逐个列出谁从几级到几级', async (t) => {
  const pages = await startPages(t), now = (await pages.server.state()).state.roleLevels;
  await pages.as('adm');
  assert.deepEqual(listed(pages, 'level.set', { levels: { ...now, 测试经理: 4 } }), ['等级会变的人员：测试经理甲 3 级 4 级']);
});

test('H-30 手机上的名单：一人一块；“组、每天最多投入、请假”前面补名目，跟着列走，换了次序也对得上', async (t) => {
  const pages = await startPages(t);
  await pages.as('adm');
  const [list] = pages.go('#/settings/people').all('section', (x) => /\bset-people\b/.test(String(x.props.class)));
  assert.deepEqual(list.all('th').map((x) => x.text.replace('↕', '').trim()), ['姓名', '角色', '组', '每天最多投入', '组内职责', '下次变动', '等待接手', '请假', '修改']);
  const css = async (name: string) => (await readFile(`src/web/css/${name}.css`, 'utf8')).split('@media (max-width: 600px)')[1] ?? '';
  const own = await css('settings');
  for (const [key, word] of [['g', '组'], ['m', '每天最多投入'], ['l', '请假'], ['d', '组内职责'], ['x', '下次变动'], ['o', '等待接手']] as const)
    assert.match(own, new RegExp(`data-k=${key}\\][^{]*::before \\{ content: '${word}`));
  // 只有这两页一列排开，别的页在正文里横着滚
  assert.match(await css('base'), /\.main \{[^}]*overflow-x: auto[^]*\.main:has\(\.en, \.set-people\) \{ overflow: visible/);
});

test('S-5 不分部件、又和需求同名的任务，分工里照样写得出名字', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      const work = Object.values(s.tasks).find((x) => x.demandId === 'D14' && x.phase === '开发')!;
      Object.assign(work, { name: s.demands.D14.name, componentId: null, versionId: null });
    }
  });
  await pages.as('dm');
  const [button] = pages.go('#/demand/D14/work').all('button', (b) => b.props['data-tip'] === '消息归档');
  assert.match(button.text, /^开发\s*消息归档$/);
});

test('S-20 排期清单里“已退回”写在单号前面，不另占一行', async (t) => {
  const pages = await startPages(t, { prepare: (s) => { s.demands.D11.back = { on: '2027-03-03', by: 'dm', reason: '范围不清' }; } });
  await pages.as('dm');
  const [line] = pages.go('#/plan?only=all').all('div', (d) => d.props.class === 'cap' && d.text.includes('RR-1090'));
  assert.match(line.text, /^已退回\s*RR-1090/);
});

test('S-23 W-12 年度确认：每班一样的合成一句，不把字段名和值连着写', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      for (const k of Object.values(s.shifts)) if (k.trainId === 'a8') for (const m of k.maps) m.lead = 4;
    }
  });
  await pages.as('dm');
  const { text } = pages.form('train.confirm', { trainId: 'a8', year: '2027', part: 'dates' });
  assert.match(text, /各班次相同：均发车，众测 0 天，封版前 \d+ 个工作日就绪/);
  assert.doesNotMatch(text, /是否发车/);
  reads(pages.form('train.confirm', { trainId: 'am', year: '2027', part: 'tests' }), '各班次相同：全量测试 3 天，全量测试工作量 9 人天');
});

test('班次页：可能加入的、改走的照核心的叫法；已发布的页头和页签的数对得上', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      Object.assign(s.targets.T22, {
        plan: 'im-9.0',
        released: null,
        board: null,
        misses: [{ shiftId: 'im-9.0', on: '2027-02-16', by: 'dm', reason: '' }]
      });
    }
  });
  await pages.as('dm');
  reads(pages.go('#/version/shift/im-9.2'), '期望或可能加入本班次，尚未排期', '1 个按部件版本可能加入');
  const shown = pages.go('#/version/shift/im-9.0');
  reads(shown, '已交付 1 个目标，2 月 26 日发布，1 个目标未随本班次发布，1 个目标已改至其他班次', '交付内容2', '原计划本班次，已改至其他班次');
  // 没给期望、按部件版本可能加入哪一班，排期页也说得出
  reads(pages.go('#/plan?only=noexpect'), '按部件版本可能加入 9.2');
});

test('导出旁边写明，搬整个看板要用备份', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  reads(pages.go('#/settings/files'), '导出当前数据', '如需迁移整个看板，请使用服务端备份');
});

test('准备清单：没选身份的先请选身份，等级不够的写明找谁，都不留空白', async (t) => {
  const pages = await startPages(t);
  reads(pages.go('#/settings'), '选择身份后查看准备清单', '选择身份');
  await pages.as('dev1');
  reads(pages.go('#/settings'), '暂无需要处理的配置', '可联系开发组长甲');
});

test('L-1 L-2 班次号、火车名字很长：经理首页三处都带全名，日期和剩余天数照写；版本页的班次号换到火车名字下面', async (t) => {
  const NO = '车机多端国际版 5.10.300', NAME = '车机手机多端消息通知平台长期维护火车甲';
  const pages = await startPages(t, {
    prepare: ({ shifts, trains }) => {
      const l = Object.values(shifts).filter((one) => one.trainId === 'ta' && !one.released);
      for (const [i, one] of l.entries()) one.no = NO.replace('300', String(300 + i));
      Object.assign(trains.ta, { name: NAME, short: NAME });
    }
  });
  await pages.as('dma');
  const home = pages.go('#/home'),
    tip = (l: Shown[], text: string) => l.some((x) => x.all('b').concat(x.all('span')).some((b) => b.props['data-tip'] === text && b.text === text)),
    cells = home.all('button', ({ props }) => String(props['data-k']).startsWith('shift:ta-'));
  assert.ok(cells.length > 1 && cells.every((x, i) => tip([x], NO.replace('300', String(300 + i)))), '每一格的班次号');
  assert.ok(cells.every((x) => /封版/.test(x.text) && /发布/.test(x.text)), '日期照写');
  assert.ok(tip(home.all('button', ({ props }) => props['data-k'] === 'train:ta'), NAME), '左边的列名');
  assert.ok(home.all('div', ({ props }) => props.class === 'bs-r3' && String(props['data-tip']).includes(`${NAME} · ${NO.replace('300', '301')}`)).length, '单子里的班次');
  const rows = pages.go('#/version').all('div', ({ props }) => String(props.class).startsWith('tl-g'));
  assert.deepEqual(
    rows.filter(({ props }) => /drop/.test(String(props.class))).map((g) => g.text.includes(NAME) && g.text.includes(NO)),
    [true],
    '只有这一列换行'
  );
});

test('S-38 班次号有五个字：四班没选部件版本的那一行只写头两班，别的写“等 4 班”，动作不被挤出去', async (t) => {
  const pages = await startPages(t, {
    prepare: ({ shifts }) => {
      const l = Object.values(shifts).filter((one) => one.trainId === 'ta' && !one.released);
      for (const [i, one] of l.entries()) one.no = `27.${10 + i}`;
    }
  });
  await pages.as('dma');
  // 今天没有要跟进的，直接就在“稍后我办”
  const row = pages.go('#/home').all('li', ({ props }) => String(props.class).startsWith('bs-r')).find((r) => /4 个班次未选择部件版本/.test(r.text))!;
  const chips = row.all('div', ({ props }) => props.class === 'bs-r3')[0]!.all('span', ({ props }) => props.class === 'cut');
  assert.ok(chips.length === 2 && /等 4 班/.test(row.text) && row.can.includes('看安排'), row.text);
});

test('A35 点列名就地看这一列全部事项；版本详情另有入口；没摆出来的班次点得开，提醒不比摆出来的少写', async (t) => {
  const pages = await startPages(t, {
    prepare: ({ shifts }) => {
      // 9.4 前面再插四班，后面的就摆不下了
      const from = shifts['am-9.4']!;
      for (const [i, day] of ['2027-03-16', '2027-03-17', '2027-03-18', '2027-03-19'].entries()) shifts[`am-x${i}`] = { ...structuredClone(from), id: `am-x${i}`, no: `9.3.${i + 1}`, base: '2027-03-25', over: { seal: day, release: '2027-03-25' }, maps: from.maps.map((one) => ({ ...one, versionId: null })) };
    }
  });
  await pages.as('dm');
  const at = (k: string) => pages.go('#/home').all('button', ({ props }) => props['data-k'] === k)[0]!, click = (k: string) => (at(k).props.onClick as () => void)();
  const low = () => pages.go('#/home').all('div', ({ props }) => props.class === 'bs-low')[0]!;
  const count = (text: string) => [...text.matchAll(/(\d+) 条/g)].map((one) => +one[1]);
  assert.match(pages.go('#/home').all('li', ({ props }) => props.class === 'bs-t')[0]!.text, /另有 \d+ 个班次/);
  assert.ok(pages.go('#/home').all('a', ({ props }) => props['aria-label'] === 'Android 主线：版本详情').length === 1);
  const entry = at('off:am').text, off = Number(/另有 (\d+) 个/.exec(entry)![1]);
  click('off:am');
  assert.deepEqual([low().all('h3').length, count(entry)[0] ?? 0], [off, count(low().all('h2')[0]!.text)[0] ?? 0]);
  // 整列：摆出来的和没摆出来的都在，一条不少
  click('train:am');
  const cells = pages.go('#/home').all('li', ({ props }) => props.class === 'bs-t')[0]!.all('button', ({ props }) => String(props['data-k']).startsWith('shift:'));
  const sum = cells.reduce((n, cell) => n + (count(cell.all('span', ({ props }) => props.class === 'bs-cn')[0]?.text ?? '')[0] ?? 0), 0) + (count(entry)[0] ?? 0);
  assert.deepEqual([low().all('h3').length, low().all('li', ({ props }) => String(props.class).startsWith('bs-r')).length], [cells.length + off, sum]);
  assert.ok(low().can.includes('版本详情') && low().can.includes('返回清单'));
  press(low(), '返回清单');
  assert.equal(low().all('button', ({ props }) => props.role === 'tab').length, 3);
});

test('S-39 测试安排：连着几天超额，只有最高那天的百分数一直写着，别的几天格子窄时收起来，读屏照样读', async (t) => {
  const pages = await startPages(t);
  await pages.as('dma');
  await save(pages, 'other.add', { groupId: 'gtb', kind: '预留' }, {
    name: '线上问题',
    count: 9,
    ratio: 100,
    from: '2027-03-08',
    to: '2027-03-12',
    reason: '试'
  });
  const over = pages.go('#/team?view=tests').all('em', ({ text }) => /%/.test(text)).map((e) => [e.text, e.props.class]);
  assert.deepEqual(over, [
    ['111%', null],
    ['450%', 'near'],
    ['450%', 'near'],
    ['450%', 'near'],
    ['550%', 'near'],
    ['600%', null]
  ]);
});

test('名单组还没有人，先登记了预留：团队页照样画得出来，写全组合计', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  await save(pages, 'group.edit', {}, { name: '车机组', kind: '开发', mode: '名单', leadId: 'dla' });
  const { groups } = (await pages.server.state()).state as { groups: Record<string, { id: string; name: string }> };
  const { id: groupId } = Object.values(groups).find((one) => one.name === '车机组')!;
  await save(pages, 'other.add', { groupId, kind: '预留' }, {
    name: '线上问题',
    count: 1,
    ratio: 100,
    from: '2027-03-08',
    to: '2027-03-12',
    reason: '先占着，人随后加'
  });
  reads(pages.go(`#/team?group=${groupId}`), '车机组', '全组合计');
});

test('看板以外的依赖晚于封版、受影响的任务还没分配，指不到哪一条任务：首页、版本页、测试安排照样打开', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  await save(pages, 'need.add', { demandId: 'D3', upKind: 'out' }, {
    upId: '账号平台的新接口',
    readyOn: '2027-06-30',
    cond: '接口可联调',
    downTargetIds: ['T32']
  });
  reads(pages.go('#/version'), '9.4', '1 项预计晚 79 天');
  reads(pages.go('#/version/shift/am-9.4'), '账号平台的新接口，6 月 30 日就绪，晚于截止日 79 天');
  for (const id of ['tl', 'tm']) {
    await pages.as(id);
    pages.go('#/home');
    pages.go('#/team?view=tests');
  }
});

test('全量测试安排给的组后来改了类别：抽屉照样打得开，写明请移除；不是测试组的存不进去', async (t) => {
  const pages = await startPages(t, { prepare: ({ groups }) => { groups.gta!.kind = 'SE'; } });
  await pages.as('tl');
  const shiftId = 'am-9.3', { rows } = pages.act.form('full.set', { shiftId }).vals;
  assert.ok(rows!.some((r) => r.groupId === 'gta'));
  reads(pages.form('full.set', { shiftId }), '测试一组不是测试组，请移除');
  assert.equal(pages.act.preview('full.set', { shiftId, rows: rows! }).ok, false);
  assert.equal(pages.act.preview('full.set', { shiftId, rows: rows!.filter((r) => r.groupId !== 'gta') }).ok, true);
});
