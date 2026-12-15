import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarCaption, personCaption, trialCaption, withheldCaption } from '../src/web/receipt-caption.ts';

test('D-99 日历参数回执区分天和人天', () => {
  assert.equal(calendarCaption('27.03', { fullTestDays: 4, fullTestPersonDays: 30, devFixPersonDays: 30 }),
    '已把 27.03 的全量测试天数改为 4 天、全量测试总人天改为 30 人天、开发修问题总人天改为 30 人天');
});

test('D-99 排不下的试算回执显示带年份的试算截止日', () => {
  assert.equal(trialCaption({ name: '跨年试算', trial: { feasible: false, reasons: ['到 2027-12-31 还排不下'] } }),
    '已保存试算：跨年试算，试算到 2027 年 12 月 31 日还排不下。');
});

test('D-99 试算因人数不足时，回执显示不可行的原始原因', () => {
  assert.equal(trialCaption({ name: '人力试算', trial: { feasible: false, reasons: ['开发池里只有 8 人'] } }),
    '已保存试算：人力试算，试算不可行：开发池里只有 8 人。');
});

test('F-07 / H-25 ⑥ 加人的回执说明没给的默认角色', () => {
  const text = '已加 开发 13（开发）';
  const caption = withheldCaption([{ role: '开发', level: 3 }], '开发 13');
  assert.equal(text + '。' + caption + '。', '已加 开发 13（开发）。开发现在是 3 级，要管理员批，没有给开发 13：请他登录以后申请，或由管理员给。');
  assert.equal(withheldCaption(undefined, '开发 13'), '');
});

test('F-07 / H-26 ④～⑥ 人员回执按真改了的写', () => {
  const manager = { name: '开发经理乙', roles: ['开发经理', '管理员'] };
  const form = { name: '开发经理乙', empNo: 'V320', poolId: null, pct: 100, joinDate: null, leaveDate: null, reason: '' };
  assert.equal(personCaption('开发经理乙', form, manager), '已把开发经理乙的工号改为 V320');
  assert.equal(personCaption('开发经理乙', { ...form, roles: ['开发经理', '开发组长'] }, { ...manager, empNo: 'V320' }),
    '已把 开发经理乙 的工具角色改为开发经理、开发组长。开发经理乙刷新页面以后按新角色看');
  const lead = { name: '开发组长甲', roles: ['开发组长'] };
  assert.equal(personCaption('开发组长甲', { ...form, name: '开发组长甲', empNo: 'V330', roles: [] }, { ...lead, empNo: 'V330' }),
    '已清空 开发组长甲 的工具角色。开发组长甲刷新页面以后按新角色看');
  assert.equal(personCaption('开发组长甲', { ...form, name: '开发组长甲', empNo: 'V330', roles: ['开发组长', '测试'] }, lead),
    '已把 开发组长甲 的工具角色改为开发组长、测试，工号改为 V330。开发组长甲刷新页面以后按新角色看');
  assert.equal(personCaption('产品甲', { ...form, name: '产品甲', empNo: '' }, { name: '产品甲', roles: ['产品'] }), '已保存 产品甲 的人员信息', '工号空着和没有一样');
});
