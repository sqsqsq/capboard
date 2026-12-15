import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarCaption, trialCaption, withheldCaption } from '../src/web/receipt-caption.ts';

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