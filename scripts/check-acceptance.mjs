import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// 说明书第 13 章“怎么验”写“自动”的用例，每条都要有通过的测试；测试靠名字里的用例编号对上。
const root = fileURLToPath(new URL('../', import.meta.url));
const document = readFileSync(new URL('../docs/输出/2.0.0详细设计说明书.md', import.meta.url), 'utf8');
const chapter = document.split(/^## (?:13|14)\. /m)[1];
// 带横线的和 L1～L7 是 1.2.0 就有的编号，A01、B01、N01 这种是 2.0.0 加的：A-01 和 A01 是两条
const ids = /\b(?:[A-Z]-\d{2}|L[1-7]|[ABN]\d{2})\b/g;
const ways = ['自动', '人工', '未做', '取代'];
const cases = new Map();
for (const line of chapter.split(/\r?\n/)) {
  const [id, scene, way] = line.replace(/^\|/, '').split('|').map((cell) => cell.trim());
  if (id.match(ids)?.[0] !== id) continue;
  if (cases.has(id)) throw new Error(`说明书重复列出 ${id}`);
  if (!ways.includes(way)) throw new Error(`${id} 的“怎么验”写的是“${way}”，只能是${ways.join('、')}`);
  cases.set(id, { scene, way });
}
const count = (way) => [...cases.values()].filter((item) => item.way === way).length;
const total = `共 ${cases.size} 条：${ways.map((way) => `${way} ${count(way)}`).join('、')}。`;
if (!chapter.includes(total)) throw new Error(`说明书第 13 章开头的条数和表对不上，表里${total}`);

const run = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-reporter=tap',
  'test/*.test.ts', 'scripts/*.test.mjs'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (run.error) throw run.error;
if (run.status !== 0) {
  const failures = run.stdout.match(/^\s*not ok \d+ - .+$/gm) ?? [];
  console.error(failures.join('\n') || run.stderr);
}
const results = new Map();
for (const [, state, name] of run.stdout.matchAll(/^\s*(ok|not ok) \d+ - (.+)$/gm)) {
  if (/ # (SKIP|TODO)\b/i.test(name)) continue;
  for (const id of new Set(name.match(ids) ?? [])) {
    results.set(id, [...results.get(id) ?? [], { name, passed: state === 'ok' }]);
  }
}

const missing = [];
for (const [id, { scene, way }] of cases) {
  if (way !== '自动') {
    console.log(`${id}  ${way}：${scene}`);
    continue;
  }
  const tests = results.get(id) ?? [];
  if (!tests.length) missing.push(id);
  const passed = tests.filter((item) => item.passed).length;
  const evidence = tests.length ? `${passed}/${tests.length} 个测试通过` : '缺自动化测试';
  console.log(`${id}  ${evidence}：${scene}\n  测试 ${tests.map(({ name }) => name).join(' ｜ ') || '—'}`);
}
const passes = run.stdout.match(/^# pass (\d+)$/m)?.[1] ?? '未知';
console.log(`${total}写“自动”的缺 ${missing.length} 条${missing.length ? `：${missing.join('、')}` : ''}。`);
console.log(`自动化测试整体${run.status === 0 ? '通过' : '失败'}，通过 ${passes} 个。`);
if (run.status !== 0 || missing.length) process.exitCode = 1;
