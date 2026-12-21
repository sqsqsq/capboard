import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shown, shownMark, onDays } from '../src/core/wording.ts';

test('F-63 / H-58 对照函数', () => {
  const mappings = {
    待接纳: '等确认排期', 已接纳: '已确认排期', 待分配: '等分配', 待设计: '等设计', 待开发: '等开发', 待测试: '等测试',
    待上车: '等封版', 待发布: '已上车，等发布', 跟踪中: '只跟踪，不排期', 退回: '退回产品补充',
    按人数: '按人数算', 按成员: '按名单算', 不限: '不赶封版', 待批: '等批', 待确认: '等确认',
  };
  for (const [value, expected] of Object.entries(mappings)) assert.equal(shown(value), expected);
  assert.equal(shown('开发中'), '开发中');
  assert.equal(shownMark('开发待分配 2 组'), '开发还有 2 个等分配');
  assert.equal(shownMark('1/4 组完成'), '1/4 个任务做完');
  assert.equal(shownMark('配置未完成'), '配置没做完');
  assert.equal(shownMark('开发已完成'), '开发已完成');
  assert.equal(shownMark('测试已开始'), '测试已开始');
});

test('F-63 名字接日子', () => {
  assert.equal(onDays('开发 1', '3 月 8～12 日'), '开发 1 在 3 月 8～12 日');
  assert.equal(onDays('接入组', '3 月 4～9 日'), '接入组 3 月 4～9 日');
});
