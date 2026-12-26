import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { refusals, sha256sums, verifyOutside } from './release.mjs';

test('F-17 打包前的检查：版本号、工作区、发布说明', () => {
  const notes = '# 发布说明\n\n## 1.0.0\n\n| 日期 | 2026-12-20 |\n';
  const ok = { version: '1.0.0', status: '', notes };
  assert.deepEqual(refusals(ok), []);
  const refused = (change, pattern) => {
    const reasons = refusals({ ...ok, ...change });
    assert.equal(reasons.length, 1, JSON.stringify(reasons));
    assert.match(reasons[0], pattern);
  };
  refused({ version: '1.0' }, /版本号 1\.0 不是三段数字/);
  refused({ status: ' M src/version.ts' }, /工作区不干净[\s\S]*src\/version\.ts/);
  refused({ notes: '# 发布说明\n\n## 0.9.0\n' }, /发布说明里没有“## 1\.0\.0”一节/);
  refused({ notes: '# 发布说明\n\n## 1.0.0-rc1\n\n| 日期 | 2026-12-20 |\n' }, /没有“## 1\.0\.0”一节/);
  refused({ notes: '# 发布说明\n\n## 1.0.01\n\n| 日期 | 2026-12-20 |\n' }, /没有“## 1\.0\.0”一节/);
  refused({ notes: '# 发布说明\n\n## 1.0.0\n\n| 日期 | 发布时填 |\n' }, /“## 1\.0\.0”一节还有“发布时填”/);
  const both = ['# 发布说明', '## 1.1.0', '| 日期 | 发布时填 |', '## 1.0.0', '| 日期 | 2026-12-20 |\r\n'].join('\r\n\r\n');
  assert.deepEqual(refusals({ ...ok, notes: both }), [],
    '“发布时填”在别的版本的一节不算；CRLF 也认');
});

test('F-17 SHA256SUMS 的格式和 sha256sum 一样', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-sums-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'docs', '输出'), { recursive: true });
  await mkdir(join(dir, 'plugins'));
  await writeFile(join(dir, 'a.txt'), 'abc');
  await writeFile(join(dir, 'docs', '输出', '中文.md'), '# 中文\n');
  await writeFile(join(dir, 'plugins', 'x.cjs'), 'module.exports = {};\n');
  await writeFile(join(dir, 'SHA256SUMS'), 'old\n');
  const text = await sha256sums(dir);
  assert.ok(!text.includes('\r'));
  assert.ok(text.endsWith('\n'));
  const lines = text.slice(0, -1).split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  a.txt');
  const paths = lines.map((line) => line.match(/^[0-9a-f]{64} {2}(.+)$/)[1]);
  assert.deepEqual(paths, ['a.txt', 'docs/输出/中文.md', 'plugins/x.cjs']);
  assert.deepEqual(paths, [...paths].sort());
});

test('F-17 O-02 出压缩包以前，在仓库外的空目录里跑包自己的 verify；没过就不往下走', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'capboard-package-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'local-trial.json'), '{"instance":"体验","server":{"port":8361}}');
  // 假的包：把在哪里跑、跑的什么、体验配置的端口写出来，再按要的退出码退
  const fake = (code) => writeFile(join(dir, 'capboard-server.cjs'), `
    const { readFileSync, writeFileSync } = require('fs'), { server } = JSON.parse(readFileSync('local-trial.json', 'utf8'));
    writeFileSync(${JSON.stringify(join(dir, 'ran.json'))}, JSON.stringify([process.cwd(), process.argv[2], server.port]));
    process.exit(${code});`);
  await fake(0);
  verifyOutside(dir);
  const [cwd, command, port] = JSON.parse(await readFile(join(dir, 'ran.json'), 'utf8'));
  assert.deepEqual([command, port], ['verify', 0]);
  assert.ok(cwd !== dir && !existsSync(cwd), '另拷一份跑，跑完删掉');
  await fake(1);
  assert.throws(() => verifyOutside(dir), /verify/);
});
