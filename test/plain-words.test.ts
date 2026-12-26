import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowed, scanProject, scanSource } from './support/plain-words.ts';

test('F-68 / H-56 / H-57 页面和提示里写死的字没有旧叫法、没有口语写法；要留的逐处写明理由', () => {
  const hits = scanProject();
  const isAllowed = (hit: (typeof hits)[number]) => allowed.some(({ file, text }) => hit.file === file && hit.text === text);
  assert.deepEqual(hits.filter((hit) => !isAllowed(hit)).map(({ file, line, text, words }) => `${file}:${line} ${words.join('、')}｜${text.slice(0, 60)}`), []);
  assert.deepEqual(allowed.filter(({ file, text }) => !hits.some((hit) => hit.file === file && hit.text === text)), [], '已经改掉的说法，从清单里删');
});

test('F-68 / H-57 查得到字符串、模板和标签里的字；注释不算，程序里比较的值不算，画到页面上的算', () => {
  const found = (source: string) => scanSource('example.tsx', source).map(({ line, words }) => [line, ...words]);
  assert.deepEqual(found('const a = "人力池"; // 承接\nconst b = <p>开发 1 手上的任务</p>;\nconst c = `${a} 日子`;'), [[1, '池'], [2, '手上'], [3, '日子']]);
  assert.deepEqual(found("if (kind === '赶不上') go();\nconst d = { state: '没排期' };"), []);
  assert.deepEqual(found("const e = <p>{late ? '赶不上' : ''}</p>;\nconst f = <Tag text=\"没排期\" kind=\"赶不上\" />;"), [[1, '赶不上'], [2, '没排期']]);
});
