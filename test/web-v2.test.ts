import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { roleLevelRows } from '../src/web/v2-view.ts';
import { writeMetric } from '../src/web/receipt-metric.ts';

// 发布包里也跑这些测试，那里没有源码，源码检查跳过。
const web = join(process.cwd(), 'src', 'web');
const source = { skip: !existsSync(web) && '没有源码' };

/** 从 `<tag` 起，按花括号深度找到开始标签的结尾。 */
function openingTags(source: string, tag: string): string[] {
  const tags: string[] = [];
  for (let start = source.indexOf(`<${tag}`); start >= 0; start = source.indexOf(`<${tag}`, start + 1)) {
    let depth = 0;
    let end = start;
    for (; end < source.length; end++) {
      if (source[end] === '{') depth++;
      else if (source[end] === '}') depth--;
      else if (source[end] === '>' && depth === 0) break;
    }
    tags.push(source.slice(start, end + 1));
  }
  return tags;
}

test('F-02 角色和等级页每行显示接口给的等级', () => {
  const levels = { 产品: 1, 开发: 2, SE: 2, 测试: 2, 'SE 组长': 3, 测试经理: 3, 测试组长: 3, 开发经理: 4, 开发组长: 4, 管理员: 5 };
  assert.deepEqual(roleLevelRows(levels).map(({ role, text }) => `${role} ${text}`), [
    '产品 1 级', '开发 2 级', 'SE 2 级', '测试 2 级', 'SE 组长 3 级', '测试经理 3 级', '测试组长 3 级', '开发经理 4 级', '开发组长 4 级', '管理员 5 级',
  ]);
});

test('F-02 网页源码：下拉不用 defaultValue', source, () => {
  for (const file of readdirSync(web).filter((name) => name.endsWith('.tsx'))) {
    const text = readFileSync(join(web, file), 'utf8');
    const bad = openingTags(text, 'select').filter((tag) => tag.includes('defaultValue'));
    assert.deepEqual(bad, [], `${file} 的 <select> 用了 defaultValue`);
  }
});

test('F-13 第二版的影响不进第一版回执的取数，不抛错', () => {
  const impact = { trains: [{ train: '27.03', se: {}, dev: {}, test: {}, pools: [] }], itemTrains: [], newDelays: [], newOverloads: [] };
  assert.doesNotThrow(() => writeMetric(impact));
});
