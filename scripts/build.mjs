import { build } from 'esbuild';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (!(nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 16))) {
  throw new Error(`构建需要 Node.js 22.16.0 或更新的版本，当前是 ${process.versions.node}`);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const output = process.argv[2] ?? join(root, 'dist');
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
  entryPoints: ['src/web/index.tsx'],
  bundle: true, platform: 'browser', format: 'iife', target: 'es2022', write: false,
  minify: true,
});
// 源码用语检查需要整个源码树及 TypeScript 编译器，只在开发目录运行。
const tests = (await readdir(join(root, 'test'))).filter((file) => file.endsWith('.test.ts') && file !== 'plain-words.test.ts').sort();
const testBundle = await build({
  ...options, stdin: {
    resolveDir: root,
    contents: tests.map((file) => `import ${JSON.stringify(`./test/${file}`)};`).join('\n'),
    loader: 'js',
  },
});
const assets = Object.fromEntries(await Promise.all([
  ['template', 'assets/template.xlsx'],
  ['calendar', 'assets/calendar.json'],
  ['demo', 'test/fixtures/d1.xlsx'],
  ['formulas', 'test/fixtures/formulas.xlsx'],
  ['schema', 'src/data/schema.sql'],
  ['gatewayPlugin', 'plugins/gateway-header.cjs'],
  // 模拟公司账号的插件只内嵌给测试用，不写到发布目录（D-166）
  ['mockPlugin', 'test/plugins/mock-account.cjs'],
  ['webCss', 'src/web/style.css'],
].map(async ([name, file]) => [name, await readFile(join(root, file), 'base64')])));
assets.webJs = Buffer.from(browser.outputFiles[0].contents).toString('base64');
assets.tests = Buffer.from(testBundle.outputFiles[0].contents).toString('base64');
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
for (const config of ['local-prod.json', 'local-trial.json']) {
  await writeFile(join(output, config), await readFile(join(root, config)));
}
await mkdir(join(output, 'plugins'), { recursive: true });
await writeFile(join(output, 'plugins', 'gateway-header.cjs'), Buffer.from(assets.gatewayPlugin, 'base64'));
