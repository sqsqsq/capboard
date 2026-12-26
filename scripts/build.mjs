import { build } from 'esbuild';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (!(nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 16))) {
  throw new Error(`构建需要 Node.js 22.16.0 或更新的版本，当前是 ${process.versions.node}`);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const output = process.argv[2] ?? join(root, 'dist');
// 只给演练用的包：`--tests=runtime,sqlite-store` 只内嵌这几份测试。演练要证明的是命令走得通，整套测试在出包前跑一遍就够（release.mjs）
const only = process.argv.find((one) => one.startsWith('--tests='))?.slice(8).split(',').map((name) => `${name}.test.ts`);
const options = {
  absWorkingDir: root,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22.16',
  external: ['node:sqlite'],
  write: false,
};

const cli = await build({ ...options, entryPoints: ['src/cli/index.ts'] });
const cliFile = cli.outputFiles[0];
const browser = await build({
  absWorkingDir: root,
  entryPoints: ['src/web/main.tsx'],
  // 不写盘；给个目录，引进来的样式才会单独出一个文件
  outdir: output,
  bundle: true, platform: 'browser', format: 'iife', target: 'es2022', write: false,
  minify: true,
});
const web = (extension) => Buffer.from(browser.outputFiles.find(({ path }) => path.endsWith(extension)).contents).toString('base64');
// 测的是 1.x 的接口和页面，已经跑不起来；每条都有新测试接上以后连同旧代码一起删。交付时这里要是空的，scaffold 守着。
export const waiting = ''.split(/\s+/).filter(Boolean);
// 只在开发目录跑的：plan-* 只回放规则，和部署的机器无关，光载入就要几十秒；画页面的、查用语的、查交付门槛的、比对仓库里模板的，要整个源码树和编译器；
// 量耗时的，门槛是照开发机定的，部署的机器慢一点就误报，还要多等几分钟。
// 发布包里留真库、真 HTTP 的，每种操作在那里也都办过一遍。
const needsSource = /support\/(pages|plain-words)\.ts'|from '(typescript|esbuild)'|import\.meta\.url/;
const skipped = new Set(waiting.map((name) => `${name}.test.ts`));
const found = (await readdir(join(root, 'test'))).filter((file) => file.endsWith('.test.ts') && !skipped.has(file)).sort();
const texts = await Promise.all(found.map((file) => readFile(join(root, 'test', file), 'utf8')));
const packed = found.filter((file, index) => !file.startsWith('plan-') && !file.includes('-perf.') && !needsSource.test(texts[index]));
const tests = only ? packed.filter((file) => only.includes(file)) : packed;
if (only && tests.length !== only.length) throw new Error(`--tests 里有包里没有的：${only.filter((file) => !tests.includes(file)).join('、')}`);
const each = tests.map((file) => `${JSON.stringify(file)}: () => require(${JSON.stringify(`./test/${file}`)})`);
const testBundle = await build({
  ...options, stdin: {
    resolveDir: root,
    // 一个进程只跑一个文件，是哪个由 test 子命令说（ops/commands.ts 的 testAll）
    contents: `({ ${each.join(',\n')} })[process.env.CAPBOARD_TEST_FILE]();`,
    loader: 'js',
  },
});
const assets = Object.fromEntries(await Promise.all([
  ['template', 'assets/template.xlsx'],
  ['calendar', 'assets/calendar.json'],
  ['demo', 'test/fixtures/d1.xlsx'],
  ['schema', 'src/data/schema.sql'],
  ['gatewayPlugin', 'plugins/gateway-header.cjs'],
  // 模拟公司账号的插件只内嵌给测试用，不写到发布目录（D-166）
  ['mockPlugin', 'test/plugins/mock-account.cjs'],
].map(async ([name, file]) => [name, await readFile(join(root, file), 'base64')])));
assets.webJs = web('.js');
assets.webCss = web('.css');
assets.tests = Buffer.from(testBundle.outputFiles[0].contents).toString('base64');
assets.testFiles = Buffer.from(JSON.stringify({ files: tests, source: found.length - packed.length })).toString('base64');
const server = await build({
  ...options,
  entryPoints: ['src/server/index.ts'],
  define: {
    CAPBOARD_BUILD_TIME: JSON.stringify(new Date().toISOString()),
    CAPBOARD_BUILD_NODE_MAJOR: String(nodeMajor),
    CAPBOARD_CLI_BASE64: JSON.stringify(Buffer.from(cliFile.contents).toString('base64')),
  },
  banner: { js: `const CAPBOARD_EMBEDDED_ASSETS = ${JSON.stringify(assets)};` },
});

await mkdir(output, { recursive: true });
await writeFile(join(output, 'capboard.cjs'), cliFile.contents);
await writeFile(join(output, 'capboard-server.cjs'), server.outputFiles[0].contents);
for (const config of ['local-prod.json', 'local-trial.json', 'local-scenes.json']) {
  await writeFile(join(output, config), await readFile(join(root, config)));
}
await cp(join(root, 'plugins'), join(output, 'plugins'), { recursive: true });
