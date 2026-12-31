// 1.2.0 有、原型没有的那些能力：抽屉里有哪几格、写什么字；保存以后页面上看得到。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Payload } from '../src/plan/ops.ts';
import type { State } from '../src/plan/types.ts';
import { startPages, type Pages, type Shown } from './support/pages.ts';
import { reads } from './support/reads.ts';

/** 照抽屉的预填，改几样，走页面自己的保存 */
async function save({ client, act }: Pages, type: string, payload: object, set: object = {}) {
  const done = await client.commit(type, { ...act.form(type, payload).vals, ...payload, ...set });
  assert.ok(done.ok, `${type}：${JSON.stringify([done.trouble, done.errors])}`);
}

test('E-25 E-28 H-22 H-26 人员：工号、到岗日、最后在职日、不分组，名单按工号能搜到', async (t) => {
  const pages = await startPages(t), { go, form } = pages;
  await pages.as('dm');
  reads(form('person.add', {}), '姓名', '所属组', '不分组（不参与任务安排）', '角色', '工号', '不能重复', '到岗日', '最后在职日');
  await save(pages, 'person.add', {}, { name: '开发 99', empNo: 'T990', roles: ['开发'], groupId: 'gcl', joinOn: '2027-03-15' });
  reads(go('#/settings/people?q=t990'), '开发 99', 'T990', '3 月 15 日到岗', '客户端组');
  assert.equal(go('#/settings/people?q=t990').all('tr').length, 2, '只剩表头和这一个人');
  const { people } = (await pages.server.state()).state as { people: Record<string, { id: string; name: string }> };
  const { id } = Object.values(people).find((p) => p.name === '开发 99')!;
  await pages.logs('person', id);
  reads(go(`#/team/person/${id}`), '开发 99', '3 月 15 日到岗', '变更记录');
  await save(pages, 'person.edit', { personId: id }, { groupId: null, apart: true });
  reads(go('#/settings/people?q=t990'), '开发 99', '不分组');
});

test('U-03 U-05 P-05 请假、需求外工作能改，机动人力挂在组上', async (t) => {
  const pages = await startPages(t), { go, form } = pages;
  await pages.as('dm');
  reads(form('leave.edit', { personId: 'dev8', leaveId: 'lv1' }), '调整请假：开发 8', '开始日期', '结束日期');
  await save(pages, 'leave.edit', { personId: 'dev8', leaveId: 'lv1' }, { to: '2027-03-22' });
  reads(go('#/team/person/dev8'), '3 月 18～22 日');
  reads(form('other.edit', { otherId: 'O1' }), '工作内容', '每天投入', '开始日期', '结束日期');
  reads(form('other.add', { groupId: 'gcl', kind: '预留' }), '预留用途', '所属组', '预留人数', '每人每天预留');
  const keep = () => pages.acts('#/team?group=gcl').some(({ type, payload }) => type === 'other.add' && 'kind' in payload);
  assert.equal(keep(), true);
  await save(pages, 'other.add', { groupId: 'gcl', kind: '预留' }, {
    name: '线上问题处理',
    count: 1,
    ratio: 50,
    from: '2027-03-08',
    to: '2027-03-12'
  });
  reads(go('#/team?group=gcl'), '请假与需求外工作', '线上问题处理');
  // 机动人力由本组组长安排
  await pages.as('tl');
  assert.deepEqual(pages.acts('#/team?group=gta').filter((x) => x.type === 'other.add').map((x) => x.payload as { kind?: string }).sort((a, b) => Number(!!a.kind) - Number(!!b.kind)), [{ groupId: 'gta' }, { groupId: 'gta', kind: '预留' }]);
  assert.deepEqual(pages.acts('#/team?group=gcl').filter((x) => x.type === 'other.add' && (x as { ok?: boolean }).ok), [], '别的组的点不动');
});

test('G10 X-03 X-10 更正已经发生的记录：管理员和指定过范围的开发经理能办，写清会重算', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => { s.people.dev8.leaves[0] = { ...s.people.dev8.leaves[0], from: '2027-03-01', to: '2027-03-02' }; }
  });
  const fix = { kind: 'leave', personId: 'dev8', id: 'lv1' }, can = () => pages.go('#/team/person/dev8').can.includes('更正');
  await pages.as('dm');
  assert.equal(can(), false);
  await pages.as('adm');
  assert.equal(can(), true);
  reads(pages.go('#/team/person/dev8'), '近期已结束 1 项', '3 月 1～2 日', '更正');
  reads(pages.form('past.fix', fix), '更正记录：开发 8 的请假', '更正涉及的每个工作日都会重新计算人力', '开始日期', '3 月 1 日');
});

test('K-10 E-25 E-26 分配预览：晚 1 天、多 1 人；做到一半的老工作补填实际开始日', async (t) => {
  const pages = await startPages(t);
  await pages.as('dla');
  const shown = pages.form('task.assign', { taskId: 'K902' });
  reads(shown, '其他排法的完成日期', '晚 1 天开始', '多 1 人', '工作已经开始，补填实际开始日', '实际开始日', '今日起剩余工作量');
  await save(pages, 'task.assign', { taskId: 'K1202' }, {
    people: ['dev6'],
    count: 1,
    ownerId: 'dev6',
    pd: 5,
    startOn: null,
    startedOn: '2027-03-01',
    left: 3,
    reason: '补登记'
  });
  reads(pages.go('#/team/person/dev6'), '负责的任务', 'iOS 通讯录开发', '开发中', '3 月 1～8 日');
});

test('C-13 V-14 H-46 班次：不发车写原因，发布结果可以补填', async (t) => {
  const pages = await startPages(t), { go, form } = pages;
  await pages.as('dm');
  await save(pages, 'shift.off', { shiftId: 'a8-8.10' }, { reason: '节前不发版' });
  reads(go('#/version/shift/a8-8.10'), '本班次不发车', '节前不发版');
  reads(go('#/version/train/a8'), '8.10', '不发车');
  reads(form('shift.edit', { shiftId: 'am-9.4' }), '备注');
  reads(form('shift.report', { shiftId: 'im-9.0' }), '发布结果');
  await save(pages, 'shift.report', { shiftId: 'im-9.0' }, { defects: 2, testPd: 6 });
  reads(go('#/version/shift/im-9.0'), '发布后缺陷 2 个', '6 人天');
});

test('C-14 C-17 C-20 每年按火车确认发布计划和测试安排', async (t) => {
  const pages = await startPages(t), part = { trainId: 'am', year: '2027', part: 'dates' };
  await pages.as('dm');
  reads(pages.go('#/version/train/am'), '年度确认', '2027 年', '待火车管理人确认', '待组长及以上人员确认');
  await save(pages, 'train.confirm', part);
  reads(pages.go('#/version/train/am'), '年度确认', '开发经理丁于 3 月 4 日确认');
});

test('A-15 需求取消、恢复、退回、重新提交：标题先说这件事，列表默认不含已收尾的', async (t) => {
  const pages = await startPages(t), { go, form } = pages;
  await pages.as('dm');
  reads(form('demand.end', { demandId: 'D14' }), '消息归档');
  await save(pages, 'demand.end', { demandId: 'D14' }, { kind: '取消', reason: '方向调整' });
  reads(go('#/demand/D14'), '消息归档', '已取消', '需求已取消，仍有 1 项任务待组长确认是否取消', '方向调整');
  assert.doesNotMatch(go('#/demand?view=list').text, /消息归档/);
  reads(go('#/demand?view=list&only=ended'), '已取消、已关闭的需求：1 条', '消息归档');
  await save(pages, 'demand.reopen', { demandId: 'D14' }, { reason: '恢复跟进' });
  reads(go('#/demand?view=list'), '消息归档');
  await save(pages, 'demand.back', { demandId: 'D18' }, { reason: '请补充支持哪些语言' });
  reads(go('#/demand/D18'), '待产品甲补充', '请补充支持哪些语言');
  await pages.as('pm1');
  reads(go('#/demand/D18'), '请补充支持哪些语言', '重新提交');
});

test('V-22 H-10 提需求：紧急程度、大概工作量、只跟踪收在选填里', async (t) => {
  const pages = await startPages(t);
  await pages.as('pm1');
  reads(pages.form('demand.create', {}), '紧急程度', '普通', '紧急', '固定日期', '技术改进', '大概工作量', '只跟踪，不排期');
  await save(pages, 'demand.create', {}, { name: '证书到期更换', urgent: '紧急', urgentWhy: '三月底到期' });
  reads(pages.go('#/demand?view=list'), '证书到期更换', '紧急');
});

test('K-02 复制答复、上车清单：给别人看的字和页面上的一致', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  const reply = pages.replyText('D1').split('\n');
  assert.match(reply[0], /^统一消息能力（RR-\d+）$/);
  assert.match(reply.at(-1)!, /^以上为 3 月 4 日的安排/);
  assert.ok(reply.some((line) => /：(计划 .+（.+发布），.+|未排期.*)$/.test(line)), reply.join('\n'));
  assert.ok(pages.go('#/demand/D1').can.includes('复制答复'));
  const list = pages.listText('im-9.0');
  assert.ok(list.split('\n').length > 1, list);
  assert.ok(pages.go('#/version/shift/im-9.0').can.includes('复制上车清单'));
});

test('H-35 N-12 加入以后还没分组的排在名单最上面，在这一行就能定不分组；标题数的和列表里写的是同一批人', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      s.people.n1 = { id: 'n1', name: '新人甲', empNo: 'T801', roles: ['开发'], groupId: null, max: 100, active: true, leaves: [] };
      s.applies.ap9 = { ...s.applies.ap1, id: 'ap9', name: '新人甲', empNo: 'T801', status: '已批', pending: [], granted: ['开发'], pool: 'gsv' };
      s.people.n2 = { ...s.people.n1, id: 'n2', name: '新人乙', empNo: 'T802', roles: ['产品'] };
      s.applies.ap10 = { ...s.applies.ap9, id: 'ap10', name: '新人乙', empNo: 'T802', granted: ['产品'], pool: undefined };
    },
  });
  await pages.as('dm');
  const roster = pages.go('#/settings/people'), [, first] = roster.all('tr');
  assert.equal(Number(/(\d+) 人未分组/.exec(roster.text)?.[1]), roster.all('tr').filter((x) => x.text.includes('未分组')).length, roster.text.slice(0, 200));
  reads(roster, '新人乙');
  reads(first, '新人甲', 'T801', '未分组', '希望加入云服务组');
  assert.ok(
    first.can.includes('不分组') || first.all('button').some((x) => String(x.props['aria-label']).startsWith('更多操作')),
    first.can.join('、')
  );
  await save(pages, 'apply.keep', { applyId: 'ap9' });
  await save(pages, 'apply.keep', { applyId: 'ap10' });
  assert.doesNotMatch(pages.go('#/settings/people').text, /未分组/);
  reads(pages.go('#/settings/people?q=t801'), '新人甲', '不分组');
});

test('H-04 角色等级能改：先看谁的等级会变', async (t) => {
  const pages = await startPages(t);
  await pages.as('adm');
  const { act } = pages, { vals } = act.form('level.set', {});
  const { impact } = act.preview('level.set', { ...vals, levels: { ...vals.levels, 测试: 3 }, reason: '试行' });
  assert.ok(impact, '有影响');
  reads(pages.form('level.set', {}), '角色', '测试');
});

test('H-75 V-14 配合测试只问每天投入和配合几天；分配开发时能顺带定下测试期间谁配合', async (t) => {
  const pages = await startPages(t), { act } = pages;
  await pages.as('dla');
  const { text } = pages.form('task.assign', { taskId: 'K112' });
  reads(pages.form('task.assign', { taskId: 'K112' }), '负责人', '每人每天投入', '配合天数', '不填则测试期间全程配合');
  assert.doesNotMatch(text, /预估工作量|开始日期|实际开始日/);
  // 开发已经配了测试任务的不再问
  reads(pages.form('task.assign', { taskId: 'K109' }), '测试期间继续配合', 'iOS 消息撤回测试');
  const { vals } = act.form('task.assign', { taskId: 'K109' });
  const { tasks: before } = (await pages.server.state()).state;
  await save(pages, 'task.assign', { ...vals, people: ['dev8'], count: 1, ownerId: 'dev8', support: { ratio: 50, span: 2 } });
  const { tasks } = (await pages.server.state()).state, [id] = Object.keys(tasks).filter((x) => !before[x]);
  assert.deepEqual([tasks[id].phase, tasks[id].people, tasks[id].ratio, tasks[id].span, tasks[id].after], [
    '配合测试',
    ['dev8'],
    50, 2,
    ['K110']
  ]);
});

test('H-17 已发布的班次分得清：按首次计划发布的不写，提前、延后的写原来计划哪一班', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      s.targets.T1.firstPlan = { ...s.targets.T1.firstPlan!, shiftId: 'am-9.3', release: '2027-03-25' };
      s.targets.T21.firstPlan = { ...s.targets.T21.firstPlan!, shiftId: 'am-9.0', release: '2027-01-25' };
    }
  });
  await pages.as('dm');
  const { text } = pages.go('#/version/shift/am-9.2');
  assert.equal(text.match(/首次计划/g)?.length, 2, text);
  assert.match(text, /首次计划 9\.3，提前发布/);
  assert.match(text, /首次计划 .*，延后发布/);
});

test('H-24 姓名是本人填的，审批的那一行和抽屉里都提醒先核实', async (t) => {
  const pages = await startPages(t, { prepare: (s) => { s.applies.ap1.nameTyped = true; } });
  await pages.as('adm');
  reads(pages.go('#/settings/roles'), '开发 9', '姓名是本人填写的，批准前请核实');
  reads(pages.form('apply.approve', { applyId: 'ap1' }), '是本人填写的姓名，请先按工号', '核实');
});

test('X-09 依赖能记看板以外的工作：填名字、就绪日期、影响哪一步；日期可以先空着，以后再填', async (t) => {
  const pages = await startPages(t), { go, form } = pages;
  await pages.as('se1');
  reads(form('need.add', { demandId: 'D1' }), '依赖的是', '看板里的需求', '看板以外的工作', '依赖的需求');
  const out = { demandId: 'D1', upKind: 'out' };
  reads(form('need.add', out), '工作名称', '就绪日期', '选填', '影响开发', '影响测试', '受影响的交付目标');
  const targets = pages.act.form('need.add', { demandId: 'D1' }).opts.targets as { id: string }[];
  await save(pages, 'need.add', out, { upId: '账号平台的新接口', readyOn: null, cond: '接口可联调', downTargetIds: [targets[0]!.id] });
  reads(go('#/demand/D1/need'), '账号平台的新接口', '看板以外的工作', '影响测试', '就绪日期待定', '填写就绪日期');
  const { needs } = (await pages.server.state()).state as { needs: Record<string, { id: string; upKind: string }> };
  const { id } = Object.values(needs).find((n) => n.upKind === 'out')!;
  await save(pages, 'need.refine', { needId: id }, { readyOn: '2027-03-12' });
  reads(go('#/demand/D1/need'), '账号平台的新接口', '3 月 12 日');
  assert.equal(go('#/demand/D1/need').can.includes('填写就绪日期'), false, '填过日期就不再催');
});

test('U-03 需求外工作可以只填一共几人天，挂在人身上的只问每天投入', async (t) => {
  const pages = await startPages(t), { form } = pages;
  await pages.as('dm');
  const add = { groupId: 'gcl' };
  reads(form('other.add', add), '工作量填写方式', '按人数', '按总人天', '安排人数', '每天投入');
  reads(form('other.add', { ...add, pd: 12 }), '总工作量', '人天');
  assert.doesNotMatch(form('other.add', { ...add, pd: 12 }).text, /安排人数|每天投入/);
  assert.doesNotMatch(form('other.add', { personId: 'dev8' }).text, /按总人天|安排人数/);
  const set = { name: '年度审计配合', pd: 12, from: '2027-03-08', to: '2027-03-12', reason: '可以承担' };
  reads(form('other.add', { ...add, ...set }), '保存后的变化', '共 12 人天，约每天 2.4 人');
  await save(pages, 'other.add', add, set);
  reads(pages.go('#/team?group=gcl'), '年度审计配合', '共 12 人天，约每天 2.4 人');
});

test('V-13 部件可以要求测试也在就绪日前完成，清单上看得到', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  const id = Object.keys((await pages.server.state()).state.components)[0]!;
  reads(pages.form('comp.edit', { componentId: id }), '测试也须在就绪日前完成', '例如云侧先于客户端封版');
  await save(pages, 'comp.edit', { componentId: id }, { testToo: true });
  reads(pages.go('#/settings/comps'), '测试也须在就绪日前完成');
});

test('C-22 单独改过日期的班次能一步恢复按规则计算，没改过的不给这个按钮', async (t) => {
  const pages = await startPages(t), { go, form } = pages, at = { shiftId: 'am-9.5' };
  await pages.as('dm');
  const has = () => pages.acts('#/version/shift/am-9.5').some(({ type, payload }) => type === 'shift.edit' && 'reset' in payload);
  assert.equal(has(), false);
  const { release } = pages.act.form('shift.edit', at).vals as { release: string };
  const later = new Date(Date.parse(release) + 864e5).toISOString().slice(0, 10);
  await save(pages, 'shift.edit', at, { release: later, reason: '避开节假日' });
  assert.equal(has(), true);
  reads(form('shift.edit', at), '本班次的日期单独调整过', '恢复按规则计算');
  await save(pages, 'shift.edit', { ...at, reset: true }, { reason: '不用避开了' });
  assert.equal((pages.act.form('shift.edit', at).vals as { release: string }).release, release);
  assert.equal(has(), false);
  reads(go('#/version/shift/am-9.5'), '9.5');
});

test('A15 迁移、停用的预览写清几个目标的期望要重新确认；迁走以后需求页列出原期望，设置时给两个现成的选项', async (t) => {
  const pages = await startPages(t), { form, go } = pages;
  await pages.as('dm');
  for (const [type, trainId] of [['target.migrate', 'am'], ['train.stop', 'im']]) {
    const { vals } = pages.act.form(type!, { trainId });
    assert.match(form(type!, { trainId, ...vals, reason: '合并' }).text, /迁移 \d+ 个[\s\S]*\d+ 个目标的原期望为旧火车的班次，迁移后不再有效/);
  }
  const { vals } = pages.act.form('train.stop', { trainId: 'im' }), items = vals.items as { targetId: string; how: string }[];
  const { targetId } = items.find((x) => x.how === '迁移')!;
  await save(pages, 'train.stop', { trainId: 'im' }, { reason: '合并到主线' });
  const { state } = await pages.server.state(), page = `#/demand/${state.contents[state.targets[targetId].contentId].demandId}`;
  reads(go(page), '交付期望待重新确认', '原期望 iOS 主线', '待重新确认', '重新确认期望');
  reads(form('target.expect', { targetId }), '原期望', '重新确认为', '仍按', '按当前计划');
  // 选了一个现成的，就不再催
  const [keep] = pages.act.form('target.expect', { targetId }).opts.again as { shiftId: null; date: string }[];
  await save(pages, 'target.expect', { targetId }, { shiftId: keep!.shiftId, date: keep!.date });
  assert.doesNotMatch(go(page).text, /交付期望待重新确认/);
});

test('H-15 H-16 团队页前后翻：往后看今后两周；往前看的是当天记下的数，后来补登记的请假不改以前', async (t) => {
  const pages = await startPages(t), { go } = pages;
  await pages.as('dla');
  reads(go('#/team?group=gcl&from=2027-03-18'), '成员负载 · 3 月 18～31 日', '3/18', '3/31');
  reads(go('#/team/person/dev1?from=2027-03-18'), '3 月 18～31 日', '3/18');
  // 3 月 4 日一过就记下来；第二天才补登记那天的请假，4 日还是当时的样子
  pages.server.setDay('2027-03-05');
  await pages.as('dla');
  // 开发 1 那一行右边的结论
  const row = () => go('#/team?group=gcl&from=2027-03-04').text.split('\n开发 1\n')[1]!.split('\n开发 2\n')[0];
  reads(go('#/team?group=gcl&from=2027-03-04'), '成员负载 · 3 月 4～17 日', '今日以前为当天的记录，不随后来的调整变化');
  assert.match(row(), /^3 月 4～10 日已排满/);
  await save(pages, 'leave.add', {}, { personId: 'dev1', from: '2027-03-04', to: '2027-03-04', why: '年假', reason: '补登记' });
  assert.match(row(), /^3 月 4～11 日已排满/, '4 日仍是满的，少做的一天往后顺延');
});

test('H-09 H-13 分析页：从提出到发布用了多久；没有历史记录时写明会自动积累', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  reads(pages.go('#/analysis'), '从提出到发布', '一半的目标在', '天内发布', '用时最长的 5 个', '经常负载超限的人员和组', '暂无历史负载记录');
});

test('即将空出的人写在组页上，点名字看这个人的安排', async (t) => {
  const pages = await startPages(t);
  await pages.as('dla');
  const shown = pages.go('#/team?group=gcl');
  assert.match(shown.text, /即将空出[\s\S]*开发 \d+[\s\S]*3 月 \d+ 日起/);
});

test('U-02 更正有入口：进行中的任务，已结束和已开始的请假、需求外工作，都只给 5 级', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      s.people.dev8.leaves.push({ id: 'old', from: '2027-03-01', to: '2027-03-02', why: '年假' }, {
        id: 'on',
        from: '2027-03-03',
        to: '2027-03-09',
        why: '病假'
      });
      const [one] = Object.values(s.others);
      s.others.past = { ...one, id: 'past', name: '上周值班', personId: null, groupId: 'gcl', from: '2027-02-22', to: '2027-02-26' };
      s.others.long = { ...one, id: 'long', name: '去年的事', personId: null, groupId: 'gcl', from: '2027-01-04', to: '2027-01-05' };
    }
  });
  const fixes = (hash: string) => pages
    .acts(hash)
    .filter((a) => a.type === 'past.fix' && pages.act.can('past.fix', a.payload as Payload<'past.fix'>).ok)
    .map((a) => (a.payload as { id: string }).id);
  await pages.as('adm');
  assert.deepEqual(fixes('#/team/person/dev8').filter((id) => !id.startsWith('K')), ['on', 'old']);
  assert.deepEqual(fixes('#/team?group=gcl').filter((id) => !id.startsWith('K')), ['on', 'old', 'past'], '很久以前的不列');
  assert.ok(fixes('#/team/person/dev8').includes('K1001'), '进行中的在“更多”里');
  await pages.as('dla');
  assert.deepEqual([fixes('#/team/person/dev8'), fixes('#/team?group=gcl')], [[], []]);
});

test('U-07 U-08 产品：没选火车的那一项补全就行，不另加；期望选了不指定就不再催，以后还能设', async (t) => {
  const pages = await startPages(t), home = () => pages.go('#/home').text;
  await pages.as('pm1');
  const state = async () => (await pages.server.state()).state as unknown as State;
  const was = await state(), { id } = Object.values(was.contents).find((c) => c.name === '消息翻译')!;
  assert.deepEqual(pages.acts('#/home').filter((a) => a.type.startsWith('content.')).map((a) => [a.type, a.payload]), [
    ['content.edit', { contentId: id }]
  ]);
  reads(pages.form('content.edit', { contentId: id }), '补全交付内容：消息翻译', '交付火车');
  await save(pages, 'content.edit', { contentId: id }, { addTrains: [{ trainId: 'im', shiftId: null, date: null }] });
  const s = await state(), made = Object.values(s.targets).find((k) => k.contentId === id)!;
  assert.equal(Object.keys(s.contents).length, Object.keys(was.contents).length);
  assert.doesNotMatch(home(), /消息翻译 ·/, '两条都不再催');
  // 研发加的那一项没问过产品，照样催；选了“暂不设置”就去掉
  const title = '消息撤回 · iOS 主线：未设置交付期望';
  assert.ok(home().includes(title));
  // 不是提出人自己加的，写出是谁加的、找这列火车的管理人（U-32）
  reads(pages.form('target.expect', { targetId: 'T6' }), '该内容由 SE 1 添加。如不需要，请联系开发经理丁撤出。');
  await save(pages, 'target.expect', { targetId: 'T6' }, { shiftId: null, date: null });
  assert.ok(!home().includes(title));
  assert.equal(pages.act.preview('target.expect', { targetId: 'T6', shiftId: null, date: null }).ok, false);
  await save(pages, 'target.expect', { targetId: made.id }, { shiftId: 'im-9.2' });
  const now = (await state()).targets;
  assert.deepEqual([now[made.id].expect!.shiftId, 'noWish' in now[made.id], now.T6.noWish], ['im-9.2', false, true]);
});

test('U-09 U-20 没估过的任务：格子空着、先提示估算，人选照样列出来；填了工作量，配合测试那一行跟着走', async (t) => {
  const pages = await startPages(t, { prepare: (s) => { s.tasks.K2103.pd = 2; } });
  await pages.as('dla');
  const shown = pages.form('task.assign', { taskId: 'K2102' });
  reads(shown, '预估工作量', '请先估算工作量', '负责人', '开发 6');
  assert.equal(shown.all('input', (el) => el.props.type === 'number')[0].props.value, '');
  const { vals, opts } = pages.act.form('task.assign', { taskId: 'K2102' });
  assert.match(opts.support!.tests[0].dates, /须先估算/);
  assert.match(pages.act.preview('task.assign', { ...vals, pd: 3, reason: '甲' }).tests![0].dates, /^3 月 \d+～\d+ 日$/);
});

test('U-12 U-14 U-29 编辑组：任命谁不看等级，不在组里的说清同时进组、投入多少；返修推荐写会不会延期；剩余工作量的格子读得出是哪一件', async (t) => {
  const pages = await startPages(t, {
    prepare: (s) => {
      s.groups.gsv.leadId = null;
      for (const p of Object.values(s.people)) if (p.groupId === 'gsv') p.roles = ['开发'];
    }
  });
  await pages.as('adm');
  reads(pages.form('group.edit', { groupId: 'gsv' }), '正组长', '开发 4', '开发 1（客户端组）', '副组长');
  assert.doesNotMatch(pages.form('group.edit', { groupId: 'gsv' }).text, /3 级/);
  await pages.as('dev3');
  reads(pages.form('fix.confirm', { taskId: 'K803' }), '3 月 10 日起可每天投入 20%', '采用后会延期：计划 9.3（3 月 15 日封版），预计 9.4', '采用此安排');
  const state = (await pages.server.state()).state as unknown as State,
    mine = Object.values(state.tasks).find((k) => k.state === '进行中' && k.phase === '开发' && k.ownerId)!;
  await pages.as(mine.ownerId!);
  assert.match(String(pages.form('task.left', { taskId: mine.id }).all('input')[0].props['aria-label']), /.+，今日后剩余工作量$/);
});

test('S-3 S-4 S-15 没填总工作量不打绿勾；给产品登记请假看得到是谁；拆给多人时超出多少只说一处', async (t) => {
  const pages = await startPages(t);
  await pages.as('adm');
  const full = pages.form('full.set', { shiftId: 'ta-3' });
  reads(full, '总工作量待填写');
  assert.doesNotMatch(full.text, /人力已满足/);
  reads(pages.form('leave.add', { personId: 'pm1' }), '请假人员', '产品甲');
  reads(pages.form('leave.add', {}), '请假人员', '请选择');
  await pages.as('dla');
  const split = pages.form('task.split', { taskId: 'K102' });
  reads(split, '共需 5 人天，已分配 5 人天');
  assert.equal(split.text.match(/超出上限 \d+ 个百分点/g)?.length, 1, split.text);
});

test('B13 改了 RR 号要重新认是不是同一需求；关联 RR 的那条需求本身不能清掉，没勾确认的主按钮灰着', async (t) => {
  const { U } = await startPages(t), near = [{ id: 'D2', name: '消息同步', rr: 'RR-9001' }];
  type Ask = { quiet?: boolean; onChange(no: string): void };
  type Draw = { body(f: unknown, v: object, ctx: object): unknown; main(v: object, ctx: object): { off?: string } | null };
  const typed = (type: string, v: object) => {
    const form = U.forms[type] as unknown as Draw, fields = new Map<string, Ask>(), got: object[] = [];
    const ctx = { opts: { lookup: null, caps: { 看RR: false }, near, people: [], ars: [], contents: [] }, pv: { errors: [] }, set: (one: object) => got.push(one) };
    form.body((name: string, one: Ask) => { fields.set(name, one); return null; }, v, ctx);
    fields.get('rr')!.onChange('RR9002');
    asked = fields.get('demandId')?.quiet;
    return { ...v, ...got[0], off: !!form.main(v, ctx)?.off };
  };
  let asked: boolean | undefined;
  const clean = { rrNo: 'RR9002', pullId: null, manage: [], bind: {}, isNew: false }, vals = { rrNo: 'RR9001', demandId: 'D1', isNew: false };
  assert.deepEqual(typed('demand.bindRR', vals), { ...clean, demandId: 'D1', off: true });
  assert.equal(typed('demand.bindRR', { ...vals, isNew: true }).off, false);
  // 认了是同一条，没查到也能存
  assert.deepEqual(typed('import.rr', { ...vals, demandId: 'D2' }), { ...clean, demandId: null, off: false });
  assert.equal(asked, false);
  // 还没选的，不标红，按钮灰着
  assert.equal(typed('import.rr', { ...vals, demandId: null }).off, true);
  assert.equal(asked, true);
});

test('B13 标题和勾选框里的 RR 号不断行，也不夹看不见的字符：拼起来和原句一样，复制去查得到', async (t) => {
  const { U, paint } = await startPages(t), near = [{ id: 'D2', name: '消息同步', rr: 'RR9001', to: 'RR9001' }], ctx = {
    opts: { lookup: null, caps: { 看RR: true }, near, nearWhy: '当前账号无权查看 RR-9001', people: [], ars: [], contents: [] }, pv: { errors: [] }, set() {}
  };
  type Item = Shown['nodes'][number];
  const raw = (node: Item): string => (typeof node === 'string' ? node : node.kids.map(raw).join('')), rawOf = ({ nodes }: Shown) => nodes.map(raw).join('');
  /** 只画这一格，别的格不看 */
  const cell = (type: string, name: string) => paint(() => (U.forms[type] as unknown as { body(f: unknown, v: object, ctx: object): unknown }).body(
    (field: string, { render, text, sub }: { render?(): unknown; text?: unknown; sub?: unknown }) => field === name && (render ? render() : [text, '\n', sub]),
    { rrNo: 'RR-9001', demandId: type === 'demand.bindRR' ? 'D1' : null, isNew: false }, ctx
  ));
  const same = cell('import.rr', 'demandId'), bind = cell('demand.bindRR', 'isNew'), why = '当前账号无权查看 RR-9001';
  assert.deepEqual([...same.all('b').slice(0, 1), ...same.all('p')].map(rawOf), ['看板中“消息同步”的 RR 号为 RR9001，与 RR-9001 只差写法，请确认是否为同一需求', why]);
  const words = `确认 RR-9001 与“消息同步”的 RR9001 不是同一需求\n${why}。两个 RR 号只差写法。如为同一需求，无需关联`;
  assert.ok(rawOf(bind).includes(words), rawOf(bind));
  assert.ok(!/[\u200b-\u200d\u2060\ufeff]/.test(rawOf(same) + rawOf(bind)));
  for (const shown of [same, bind]) assert.deepEqual(shown.all('span', ({ props }) => props.class === 'nw').map(rawOf), ['RR-9001', 'RR-9001']);
});

test('B13 有分不清的、又有同名的：第二项也以“否”开头，和标题对得上；号保持不变的写明；黄条没有缺的内容不写空句子', async (t) => {
  const { U, paint } = await startPages(t), named = { need: true, same: [{ id: 'D3', name: '离线缓存', text: '还没有 RR 号' }], others: [] };
  const draw = (to: string, near = [{ id: 'D2', name: '消息同步', rr: 'RR-9001', to }]) => {
    const ctx = { opts: { lookup: null, caps: { 看RR: true }, near, maybe: named, people: [], ars: [], contents: [] }, pv: { errors: [] }, set() {} };
    return paint(() => (U.forms['import.rr'] as unknown as { body(f: unknown, v: object, ctx: object): unknown }).body(
      (field: string, { render }: { render?(): unknown }) => field === 'demandId' && render?.(), { rrNo: 'RR-9009', demandId: null, isNew: false }, ctx
    ));
  };
  reads(draw('RR-9009'), '是，补充到“消息同步”', 'RR 号改为 RR-9009', '否，关联到同名需求“离线缓存”', '否，新建需求');
  reads(draw('RR-9001'), '是，补充到“消息同步”', 'RR 号保持 RR-9001，待 DevOps 核实');
  const bar = (missing: string) => paint(U.C.SourceBar, { mode: 'part', missing }).text;
  assert.ok(!bar('').includes('。。') && bar('').includes('未取得的内容不会视为删除'), bar(''));
  assert.ok(bar('RR-9001 无权查看').includes('RR-9001 无权查看。未取得的内容'), bar('RR-9001 无权查看'));
});
