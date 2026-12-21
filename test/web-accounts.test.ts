import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  adminsLine, approveAfter, decisionReceipt, doneRow, homeJoin, identityLine, joinAfterLines, joinIntro, joinReceipt, joinRoleRows, joinTodo, menuItems,
  pendingRow, rosterFields, rosterRoles, sameChoice, sameNameLine, topLabel, unified, withdrawReceipt,
} from '../src/web/accounts.ts';

const levels = { 产品: 1, 开发: 2, SE: 2, 测试: 2, 'SE 组长': 3, 测试组长: 3, 开发组长: 4, 测试经理: 3, 开发经理: 4, 管理员: 5 };
const redirect = { kind: 'redirect', url: 'api/v1/auth/callback' };

test('F-01 / H-20 顶栏三种状态：没登录、还没加入、在名单里', () => {
  const none = { account: null, person: null, level: 0, request: null, approveFromLevel: 3, loginMode: redirect };
  assert.equal(unified(none), true);
  assert.equal(unified({ approveFromLevel: null }), false);
  assert.equal(topLabel(none), '登录');
  const outside = { ...none, account: { empNo: 'V201', name: '开发丁' } };
  assert.equal(topLabel(outside), '开发丁 · 还没加入');
  assert.equal(topLabel({ ...none, account: { empNo: 'V501' } }), 'V501 · 还没加入');
  assert.deepEqual(menuItems(outside), { pending: undefined, apply: false, withdraw: false, join: true });
  const manager = { name: '开发经理乙', roles: ['开发经理'], level: 4 };
  const listed = { ...outside, person: manager, level: 4 };
  // 原断言只有姓名：顶栏姓名后带等级（5.27 节“显示等级”，原型顶栏“管理员甲 · 5 级”），页面对照 P3 第 16 条改
  assert.equal(topLabel(listed), '开发经理乙 · 4 级');
  assert.equal(identityLine(manager), '开发经理乙 · 开发经理 · 4 级');
  assert.equal(identityLine({ name: '管理员甲', roles: ['管理员'], level: 5 }), '管理员甲 · 管理员 · 5 级');
  assert.equal(identityLine({ name: '开发 13', roles: [], level: 0 }), '开发 13 · 0 级', '没有工具角色的省掉中间一段');
  assert.deepEqual(menuItems(listed), { pending: undefined, apply: true, withdraw: false, join: false });
  assert.equal(menuItems({ ...listed, level: 5 }).apply, false, '5 级没有“申请角色”');
  // 加入看板框
  assert.equal(joinIntro(3), '选你在团队里的角色。3 级以上的要管理员批，其余提交就生效。');
  const rows = joinRoleRows(levels, 3);
  assert.equal(rows.length, 9);
  assert.ok(!rows.some(({ role }) => role === '管理员'));
  assert.deepEqual(rows.find(({ role }) => role === '开发'), { role: '开发', level: 2, approval: false, owned: false });
  assert.deepEqual(rows.find(({ role }) => role === '测试经理'), { role: '测试经理', level: 3, approval: true, owned: false });
  // ② 回执
  assert.equal(joinReceipt({ granted: ['开发'], pending: [], sameName: null }, levels), '已加入看板：开发（2 级）。');
});

test('F-01 / H-21 只申请高等级的回执；首页等批和被驳回', () => {
  assert.equal(joinReceipt({ granted: [], pending: ['测试经理'], sameName: null }, levels), '已提交：测试经理等管理员批，批了会通知你。');
  const waiting = { account: { empNo: 'V202', name: '测试丙' }, person: null, level: 0, approveFromLevel: 3,
    request: { id: 'J-0001', status: '待批', pending: ['测试经理'], submittedAt: '2027-03-04T09:00:00+08:00' } };
  assert.deepEqual(homeJoin(waiting, false), { text: '你申请的测试经理等管理员批（3 月 4 日提交）', join: false, lines: [] });
  assert.deepEqual(menuItems(waiting), { pending: '等批：测试经理 · 3 月 4 日提交', apply: false, withdraw: true, join: false });
  const rejected = { ...waiting, request: { ...waiting.request, status: '已驳回', reason: '开发经理按名单预置' } };
  const block = homeJoin(rejected, false);
  assert.equal(block.text, '你还没加入看板。加入以后才能提需求、点开始和完成；看各页不用加入。');
  assert.deepEqual([block.join, block.lines], [true, ['上次的申请被驳回：开发经理按名单预置']]);
  // R-30 改：原断言“已批 测试丙 的申请”名字两边多了空格（W-75，原型 v11-join.html 写“已批新同事丁的申请”），也缺 5.27 节回执的“他刷新页面以后按 N 级看”
  assert.equal(decisionReceipt({ name: '测试丙', empNo: 'V202', pending: ['测试经理'] }, 'approve', { level: 3 }),
    '已批测试丙的申请：测试经理，测试丙现在是 3 级。他刷新页面以后按 3 级看。');
  assert.equal(decisionReceipt({ name: '开发戊', empNo: 'V203', pending: ['开发经理'] }, 'reject'), '已驳回开发戊的申请，开发戊会收到通知。');
});

test('F-43 / R-30 审批回执：名字不多空格，写按几级看', () => {
  assert.equal(decisionReceipt({ name: '经理丁', empNo: 'V605', pending: ['开发组长'] }, 'approve', { level: 4 }),
    '已批经理丁的申请：开发组长，经理丁现在是 4 级。他刷新页面以后按 4 级看。');
  assert.equal(decisionReceipt({ name: 'Tom', empNo: 'V606', pending: ['开发'] }, 'reject'), '已驳回 Tom 的申请，Tom 会收到通知。', '字母开头结尾的名字两边照样空格');
});

test('F-43 / R-12 首页“审批”只有一条申请时带上这条申请，直接开审批抽屉', () => {
  const one = { id: 'J-0001', name: '经理丁', empNo: 'V605', pending: ['开发组长'], listed: false, sameAs: null };
  assert.equal(joinTodo([one], { 开发组长: 4 })!.request, one);
  assert.equal(joinTodo([one, { ...one, id: 'J-0002', name: '开发己' }])!.request, undefined, '几条的链到设置页那一块');
});

test('F-43 / H-21 管理员首页“要你处理的”加入申请一行', () => {
  assert.equal(joinTodo([]), undefined);
  const one = { name: '开发己', empNo: 'V204', pending: ['开发组长'], listed: false, sameAs: null };
  // 原断言按钮“去批”、没有第二行：5.24 节和原型 v11-init.html 的 S3 写“审批”，第二行“{角色}是 N 级，要你批 · 日子 · 附言”（页面对照 P1 第 1 条改）
  // R-12 改：只有一条时多带 request（首页“审批”直接开审批抽屉）
  assert.deepEqual(joinTodo([one], { 开发组长: 4 }), { key: 'join', label: '审批', href: '#settings/levels?focus=join', title: '开发己申请加入：开发组长', sub: '开发组长是 4 级，要你批', request: one });
  assert.equal(joinTodo([{ ...one, submittedAt: '2026-12-17T09:30:00+08:00', note: '从别的部门调来带组' }], { 开发组长: 4 })!.sub,
    '开发组长是 4 级，要你批 · 12 月 17 日提交 · 附言：从别的部门调来带组');
  assert.equal(joinTodo([{ ...one, granted: ['开发'] }], { 开发组长: 4 })!.sub, '开发已生效；开发组长是 4 级，要你批');
  assert.equal(joinTodo([{ ...one, name: '测试 1', listed: true, pending: ['测试组长'] }])!.title, '测试 1 申请角色：测试组长');
  const many = joinTodo([one, { name: '开发 6', empNo: 'V401', pending: ['开发'], listed: false, sameAs: { id: '姓名:开发 6', name: '开发 6', empNo: null } },
    ...['V205', 'V206', 'V207', 'V208'].map((empNo, i) => ({ name: `测试${'甲乙丙丁'[i]}`, empNo, pending: ['测试经理'], listed: false, sameAs: null }))]);
  assert.equal(many!.title, '6 条加入申请等你批');
  assert.equal(many!.sub, '开发己：开发组长；开发 6：重名，等你确认；测试甲：测试经理；测试乙：测试经理；测试丙：测试经理');
});

test('F-01 / H-22 一高一低的回执', () => {
  assert.equal(joinReceipt({ granted: ['开发'], pending: ['开发组长'], sameName: null }, levels),
    '已加入看板：开发（2 级）。开发组长等管理员批，批了会通知你。');
});

test('F-01 / H-23 申请角色框、回执和撤回', () => {
  const rows = joinRoleRows(levels, 3, ['测试']);
  assert.deepEqual(rows.find(({ role }) => role === '测试'), { role: '测试', level: 2, approval: false, owned: true });
  assert.equal(joinReceipt({ granted: [], pending: ['测试组长'], sameName: null }, levels, true), '已提交：测试组长等管理员批，批了会通知你。');
  assert.equal(withdrawReceipt(['测试组长']), '已撤回申请：测试组长。');
  assert.equal(joinReceipt({ granted: ['产品'], pending: [], sameName: null }, levels, true), '已加上：产品（1 级）。');
  const listed = { account: { empNo: 'V301' }, person: { name: '测试 1', roles: ['测试'], level: 2 }, level: 2, approveFromLevel: 3,
    request: { status: '待批', pending: ['测试组长'], submittedAt: '2027-03-04T10:00:00+08:00' } };
  assert.deepEqual(menuItems(listed), { pending: '等批：测试组长 · 3 月 4 日提交', apply: false, withdraw: true, join: false });
});

test('F-01 / H-24 重名：框顶琥珀行、回执、待批的申请一行和三选一', () => {
  assert.equal(sameNameLine('开发 6'), '名单里已有一位开发 6。提交以后由管理员确认是不是你，确认前什么都不生效。');
  assert.equal(joinReceipt({ granted: [], pending: ['开发'], sameName: '姓名:开发 6' }, levels), '已提交，等管理员确认。');
  const session = { account: { empNo: 'V401', name: '开发 6' }, person: null, approveFromLevel: 3,
    request: { status: '待批', pending: ['开发'], sameName: '姓名:开发 6', submittedAt: '2027-03-04T09:00:00+08:00' } };
  assert.deepEqual(homeJoin(session, true).lines, ['等管理员确认']);
  assert.equal(homeJoin({ ...session, request: null }, true).amber, sameNameLine('开发 6'));
  const row = { name: '开发 6', empNo: 'V401', pending: ['开发'], granted: [], submittedAt: '2027-03-04T09:00:00+08:00',
    sameAs: { id: '姓名:开发 6', name: '开发 6', empNo: null }, note: null };
  assert.deepEqual(pendingRow(row, levels), { title: '开发 6 · V401', sub: '申请 开发（2 级）· 3 月 4 日提交', granted: undefined, note: undefined, sameName: true });
  assert.deepEqual(pendingRow({ ...row, sameAs: null, pending: ['开发组长'], granted: ['开发'], note: '原来在二组带开发' }, levels),
    { title: '开发 6 · V401', sub: '申请 开发组长（4 级）· 3 月 4 日提交', granted: '开发已生效', note: '原来在二组带开发', sameName: false });
  assert.deepEqual(sameChoice(row.sameAs), { label: '认成名单里的开发 6', disabled: false, hint: undefined, head: '名单里已有开发 6（没填工号）' });
  assert.deepEqual(sameChoice({ ...row.sameAs, empNo: 'V401' }), { label: '认成名单里的开发 6', disabled: true, hint: '他已有工号 V401', head: '名单里已有开发 6（工号 V401）' });
  // H-24 ⑤ 姓名是本人填的：多一行提醒（6.2）
  assert.equal(sameChoice(row.sameAs, true).typed, '姓名是本人填的（公司账号没给），请先核实');
  assert.equal(sameChoice(row.sameAs, false).typed, undefined);
  // R-30 改：名字前面不空格（W-75），末尾加“他刷新页面以后按 N 级看”
  assert.equal(decisionReceipt(row, 'approve', { level: 2 }, { personId: '姓名:开发 6' }, '开发 6'),
    '已批开发 6 的申请：开发，开发 6 现在是 2 级。已把工号 V401 补给开发 6。他刷新页面以后按 2 级看。');
  assert.equal(decisionReceipt({ ...row, name: '开发 7', empNo: 'V402' }, 'approve', { level: 2 }, { name: '开发 7（测试二组）' }),
    '已批开发 7 的申请：开发，开发 7（测试二组）现在是 2 级。已用“开发 7（测试二组）”加入。他刷新页面以后按 2 级看。');
  assert.deepEqual(doneRow({ name: '开发 8', empNo: 'V403', roles: ['开发'], granted: [], pending: ['开发'], status: '已驳回',
    decidedByName: '管理员甲', decidedAt: '2027-03-04T11:00:00+08:00', reason: '不是本组的开发 8，请找组长确认' }),
  { title: '开发 8 · V403 · 开发', sub: '已驳回（管理员甲驳回）· 3 月 4 日 · 不是本组的开发 8，请找组长确认', note: undefined });
  // 附言和驳回原因都有的，两样都显示（附言单起一行）
  assert.deepEqual(doneRow({ name: '开发戊', empNo: 'V203', roles: ['开发经理'], granted: [], pending: ['开发经理'], status: '已驳回',
    decidedBy: 'V900', decidedByName: '管理员甲', decidedAt: '2027-03-04T11:00:00+08:00', reason: '开发经理按名单预置', note: '原来在二组带开发' }),
  { title: '开发戊 · V203 · 开发经理', sub: '已驳回（管理员甲驳回）· 3 月 4 日 · 开发经理按名单预置', note: '附言：原来在二组带开发' });
  // 提交就全部生效的：写“马上生效”，不写“已批”（6.1）
  assert.deepEqual(doneRow({ name: '测试 1', empNo: 'V301', roles: ['产品'], granted: ['产品'], pending: [], status: '已批',
    submittedAt: '2027-03-04T10:00:00+08:00', decidedAt: '2027-03-04T10:00:00+08:00' }), { title: '测试 1 · V301 · 产品', sub: '马上生效 · 3 月 4 日', note: undefined });
  assert.equal(adminsLine([{ empNo: 'V901', name: '开发 6' }, { empNo: 'V902', name: null }]), '开发 6（V901）、V902');
});

test('F-07 / H-25 名单抽屉：统一账号模式下不到 5 级工号只读，没有“管理员”，admins 里的人标“管理员（配置）”', () => {
  const session = { approveFromLevel: 3 };
  const five = { name: '开发 5', empNo: 'V105', roles: ['开发'] };
  assert.deepEqual(rosterFields({ session, level: 3, person: five, admins: ['V900'] }),
    { empNoReadOnly: true, rolesEditable: false, roles: '开发', adminTag: undefined });
  assert.equal(rosterFields({ session, level: 3, admins: ['V900'] }).empNoReadOnly, false, '加人时填工号照旧 3 级');
  assert.equal(rosterFields({ session: { approveFromLevel: null }, level: 3, person: five, admins: [] }).empNoReadOnly, false, '选人模式照旧');
  const admin = { name: '管理员甲', empNo: 'V900', roles: ['开发经理', '管理员'] };
  assert.deepEqual(rosterFields({ session, level: 5, person: admin, admins: ['V900'] }),
    { empNoReadOnly: false, rolesEditable: true, roles: '开发经理', adminTag: { text: '管理员（配置）', help: '由配置 admins 给' } });
});

test('F-07 / H-26 ④～⑥ 名单抽屉只在改了时提交工具角色', () => {
  assert.equal(rosterRoles('开发经理', '开发经理'), undefined);
  assert.equal(rosterRoles('开发组长、开发经理', '开发经理、开发组长'), undefined, '不看顺序');
  assert.equal(rosterRoles(' 开发经理、、', '开发经理'), undefined, '去掉空白和空项');
  assert.deepEqual(rosterRoles('开发经理、开发组长', '开发经理'), ['开发经理', '开发组长']);
  assert.deepEqual(rosterRoles('', '开发组长'), [], '清空交空数组');
  assert.equal(rosterRoles('', ''), undefined, '加人没填不带');
});

test('F-01 / H-21 加入看板框“提交以后”（1.1.0 页面对照 P2 第 7 条，原型 v11-join.html）', () => {
  const base = { levels, threshold: 3, apply: false, same: false };
  assert.deepEqual(joinAfterLines({ ...base, roles: [] }), [], '一个角色都没勾，不写');
  const pools = [{ id: 'P-001', name: '开发甲组', leaderName: '开发组长甲' }];
  // 1.1.0 页面复查改：给谁按预览的 intake（找到的那一档，7.21 节）写，不再从通知猜；多于 3 人照原型写“8 个人会收到（… 等）”
  const intake = (tier: number | null, names: string[]) => ({ granted: ['开发'], pending: [], intake: { tier, handlers: names.map((name) => ({ name })) } });
  const second = (preview: object) => joinAfterLines({ ...base, roles: ['开发'], preview })[1];
  assert.deepEqual(joinAfterLines({ ...base, roles: ['开发'], pool: 'P-001', pools, preview: intake(1, ['开发组长甲']) }),
    ['开发（2 级）马上生效。', '你暂时还没分组，不算进组里人手。开发甲组的组长开发组长甲会收到，由他把你分到组里；名单里能办理分组的人也都看得到。']);
  assert.equal(second(intake(2, ['甲', '乙', '丙', '丁'])), '你暂时还没分组，不算进组里人手。管理员以外能办理分组的 4 个人会收到（甲、乙、丙 等），谁先办都行。');
  assert.equal(second(intake(2, ['V301', '乙'])), '你暂时还没分组，不算进组里人手。管理员以外能办理分组的 V301、乙会收到，谁先办都行。', '名字前后空格（W-75）');
  assert.equal(second(intake(3, ['V900'])), '你暂时还没分组，不算进组里人手。现在只有管理员能办理分组：V900 会收到，由他把你分到组里。', '第 3 档：不写“管理员以外”');
  assert.equal(second(intake(null, [])), '你暂时还没分组，不算进组里人手。还没有能办理的人；管理员登录以后会看到。', '一个能办理的人都没有（5.25 节兜底）');
  assert.equal(approveAfter({ pool: null }, intake(3, ['V900']))[0], '他新加入，还没分组。他选了“不知道”：名单里能办理分组的人都看得到；现在只有管理员能办理分组，首页和通知给 V900。',
    '审批抽屉同理：第 3 档不写“管理员以外”');
  assert.deepEqual(joinAfterLines({ ...base, roles: ['开发', '开发组长'] }),
    ['开发（2 级）马上生效。', '开发组长（4 级）等管理员批，批了会通知你；等批期间按已生效的角色算。', '你暂时还没分组，不算进组里人手。'], '预览没到时按门槛先写');
  assert.deepEqual(joinAfterLines({ ...base, roles: ['开发组长'] }), ['开发组长（4 级）等管理员批，批了会通知你。'], '都要批的不写占池');
  assert.deepEqual(joinAfterLines({ ...base, roles: ['测试'], apply: true }), ['测试（2 级）马上生效。'], '申请角色不写占池');
  assert.deepEqual(joinAfterLines({ ...base, roles: ['开发'], same: true }), ['整条等管理员确认是不是你，确认前什么都不生效。']);
});
