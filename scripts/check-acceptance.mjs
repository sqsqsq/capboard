import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const document = readFileSync(new URL('../docs/输出/工具详细设计说明书.md', import.meta.url), 'utf8');
const chapter = document.split(/^## (?:13|14)\. /m)[1];
const idPattern = /\b(?:[CSUKXEPTAOVH]-\d{2}|L[1-7])\b/g;
const exactId = /^(?:[CSUKXEPTAOVH]-\d{2}|L[1-7])$/;
const cancelled = new Set(['X-05', 'X-06', 'X-07', 'X-08', 'E-23', 'T-01', 'T-02', 'T-03', 'T-04', 'T-05', 'A-03']);
const cases = new Map();
let expectationColumn = -1;
for (const line of chapter.split(/\r?\n/)) {
  if (!line.startsWith('|')) continue;
  const cells = line.trim().slice(1, -1).split('|').map((cell) => cell.trim());
  if (cells[0] === '编号') expectationColumn = cells.indexOf('预期');
  if (!exactId.test(cells[0])) continue;
  if (cases.has(cells[0])) throw new Error(`说明书重复列出 ${cells[0]}`);
  cases.set(cells[0], cells[expectationColumn] || cells.at(-2) || '—');
}
const expectedCount = 152;
if (cases.size !== expectedCount) throw new Error(`第 13 章应有 ${expectedCount} 条用例，实际解析到 ${cases.size} 条`);
const effective = [...cases].filter(([id]) => !cancelled.has(id));
if (effective.length !== 141) throw new Error(`第 13 章第二版有效用例应有 141 条，实际 ${effective.length} 条`);

const run = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-reporter=tap',
  'test/*.test.ts', 'scripts/*.test.mjs'], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
if (run.error) throw run.error;
if (run.status !== 0) {
  const failures = run.stdout.match(/^\s*not ok \d+ - .+$/gm) ?? [];
  console.error(failures.join('\n') || run.stderr);
}
const results = new Map();
for (const match of run.stdout.matchAll(/^\s*(ok|not ok) \d+ - (.+)$/gm)) {
  const [, state, name] = match;
  if (/ # (SKIP|TODO)\b/i.test(name)) continue;
  for (const id of new Set(name.match(idPattern) ?? [])) {
    const values = results.get(id) ?? [];
    values.push({ name, passed: state === 'ok' });
    results.set(id, values);
  }
}

let missing = 0;
for (const [id, expected] of effective) {
  const tests = results.get(id) ?? [];
  if (!tests.length) missing++;
  const evidence = tests.length ? `${tests.filter(({ passed }) => passed).length}/${tests.length} 个关联测试通过` : '缺自动化测试';
  console.log(`${id}  ${evidence}\n  说明书预期 ${expected}\n  测试 ${tests.map(({ name }) => name).join(' ｜ ') || '—'}`);
}
console.log(`第二版有效用例 ${effective.length} 条，缺自动化关联 ${missing} 条，按说明书保留的取消用例 ${cancelled.size} 条。`);
console.log('自动化关联使用测试名称中的用例编号。E-26 的原文仍列第一版当天阶段，验算采用第二版 6.4、7.3 节及修订后的 E-02。');
console.log(`自动化测试整体${run.status === 0 ? '通过' : '失败'}，通过 ${run.stdout.match(/^# pass (\d+)$/m)?.[1] ?? '未知'} 个测试。`);
if (run.status !== 0 || missing) process.exitCode = 1;
