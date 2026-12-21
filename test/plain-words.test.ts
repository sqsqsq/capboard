import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { allowedOldWords, firstVersionAllowlist, scanProject, scanSource } from './support/plain-words.ts';

test('F-68 / H-57 源码里的旧说法须逐处说明', () => {
  // 实施期间的临时清单。完成用语改写后删除，改用正式的逐项白名单。
  const pending = JSON.parse(readFileSync(join(process.cwd(), 'test/support/plain-words-pending.json'), 'utf8')) as string[];
  const known = [...pending, ...allowedOldWords.map(({ location }) => location), ...firstVersionAllowlist.map(({ location }) => location)];
  const actual = scanProject();
  assert.deepEqual(actual.filter((entry) => !known.includes(entry)), [], '新增的旧说法');
  assert.deepEqual(known.filter((entry) => !actual.includes(entry)), [], '已消除的旧说法应从清单删除');
});

test('F-68 / H-57 能抓到字面量，注释不算', () => {
  const actual = scanSource('example.tsx', 'const label = "超载"; // 承接\nconst jsx = <p>上车前超载</p>;');
  assert.deepEqual(actual, ['example.tsx\tjsx\t超载', 'example.tsx\tlabel\t超载']);
  assert.deepEqual(scanSource('example.ts', '// 超载'), []);
});
