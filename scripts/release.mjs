// 外网发布打包（说明书 10.3、10.7 节，D-169）：npm run release。
// 只用 Node.js 自带的模块和系统的 git、tar，不加依赖。推送、打 tag、建 GitHub Release 由用户手工做。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const notesPath = 'docs/输出/发布说明.md';

/** 打包前的检查，返回拒绝的原因；空数组就是通过。 */
export function refusals({ version, status, notes }) {
  const reasons = [];
  const valid = /^\d+\.\d+\.\d+$/.test(version);
  if (!valid) reasons.push(`版本号 ${version} 不是三段数字（package.json）`);
  if (status.trim()) {
    const lines = status.split(/\r?\n/).filter(Boolean);
    reasons.push(`工作区不干净，先提交或清掉：\n${lines.slice(0, 5).join('\n')}${lines.length > 5 ? `\n……共 ${lines.length} 行` : ''}`);
  }
  const rows = notes.split(/\r?\n/);
  const start = rows.indexOf(`## ${version}`);
  if (!valid) return reasons;
  if (start < 0) reasons.push(`发布说明里没有“## ${version}”一节（${notesPath}）`);
  else {
    const end = rows.findIndex((row, index) => index > start && row.startsWith('## '));
    if (rows.slice(start, end < 0 ? undefined : end).some((row) => row.includes('发布时填'))) {
      reasons.push(`发布说明“## ${version}”一节还有“发布时填”，先填好（${notesPath}）`);
    }
  }
  return reasons;
}

/** SHA256SUMS 的内容：除它自己以外的每个文件一行，格式同 sha256sum，按路径排序，\n 换行。 */
export function sha256sums(dir) {
  const files = [];
  const walk = (relative) => {
    for (const entry of readdirSync(join(dir, relative), { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path);
      else if (path !== 'SHA256SUMS') files.push(path);
    }
  };
  walk('');
  return files.sort().map((path) => `${createHash('sha256').update(readFileSync(join(dir, path))).digest('hex')}  ${path}\n`).join('');
}

/** docs/ 取当前提交里的内容，不从工作区拷：换行和 core.autocrlf 无关。 */
function exportDocs(root, target) {
  const git = (args, input) => execFileSync('git', args, { cwd: root, input, maxBuffer: 1 << 30 });
  const paths = git(['ls-files', '-z', 'docs']).toString('utf8').split('\0').filter(Boolean);
  const output = git(['cat-file', '--batch'], Buffer.from(paths.map((path) => `HEAD:${path}\n`).join(''), 'utf8'));
  let at = 0;
  for (const path of paths) {
    const end = output.indexOf(0x0a, at);
    const header = output.subarray(at, end).toString('utf8');
    const size = Number(header.match(/^[0-9a-f]+ blob (\d+)$/)?.[1]);
    if (!Number.isInteger(size)) throw new Error(`取不到 ${path}：${header}`);
    const file = join(target, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, output.subarray(end + 1, end + 1 + size));
    at = end + 1 + size + 1;
  }
}

function release() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const git = (...args) => execFileSync('git', args, { cwd: root }).toString('utf8');
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const reasons = refusals({ version, status: git('status', '--porcelain'), notes: readFileSync(join(root, notesPath), 'utf8') });
  if (reasons.length) {
    for (const reason of reasons) console.error(`不能打包：${reason}`);
    process.exit(1);
  }
  const name = `capboard-${version}`;
  const releaseDir = join(root, 'release');
  const target = join(releaseDir, name);
  const archive = join(releaseDir, `${name}.tar.gz`);
  for (const path of [target, archive]) if (existsSync(path)) rmSync(path, { recursive: true, force: true });
  execFileSync(process.execPath, [join(root, 'scripts/build.mjs'), `release/${name}`], { cwd: root, stdio: 'inherit' });
  exportDocs(root, target);
  writeFileSync(join(target, 'SHA256SUMS'), sha256sums(target), 'utf8');
  // 只用相对路径：GNU tar 会把 C: 当成远程主机
  execFileSync('tar', ['-czf', `${name}.tar.gz`, name], { cwd: releaseDir, stdio: 'inherit' });
  console.log(archive);
  console.log(createHash('sha256').update(readFileSync(archive)).digest('hex'));
  console.log(git('rev-parse', 'HEAD').trim());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) release();
