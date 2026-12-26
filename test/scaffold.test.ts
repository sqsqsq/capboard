// 交付门槛：类型检查没有被关掉、放宽、拿 any 顶替，也没有还没接上的旧测试。要读源码和 TypeScript 编译器，只在开发目录跑。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const sources = (dir: string) => readdirSync(new URL(dir, root), { recursive: true, encoding: 'utf8' })
  .map((file) => `${dir}${file.replaceAll('\\', '/')}`)
  .filter((file) => /\.tsx?$/.test(file));

/** `src` 里留着的 any、`as unknown as`：文件 → [any 几处, 双重断言几处]，后面写为什么。多一处、少一处都要来改这里。 */
const kept: Record<string, [any: number, twice: number]> = {
  // 1.2.0 原样留着，只用来读 1.x 的记录
  'src/core/audit.ts': [0, 5],
  'src/data/replay.ts': [0, 2],
  // 落库的起点没有今天、没有日历文件里的那部分，读出来马上由 dress 填上
  'src/server/world.ts': [0, 1],
  // 起点那条的内容在库里是一般的 JSON，这里要按起点的样子读
  'src/server/ops/upgrade.ts': [0, 1],
  // 按名字打开一张抽屉时，预填、选项、各操作自己的结论样子都不一样；知道是哪种操作的用 ops.ts 的 FormFor、PreviewFor，那里都有准的类型
  'src/plan/types.ts': [3, 0],
  // 各张表的记录样子不一样，按表名、列名去取，只能先当成一般的对象
  'src/io/past.ts': [0, 2],
  // ExcelJS 自己声明的 Buffer 和 Node 的对不上，是同一样东西
  'src/io/read-xlsx.ts': [0, 1],
  // ExcelJS 的类型里没写 dataValidations，实际有；导出要靠它把一列的下拉并成一段
  'src/io/write-xlsx.ts': [0, 1],
  // 各张表单填的东西不一样，登记在同一张表里要先忘掉各自的类型
  'src/web/ui/drawer.tsx': [0, 1],
  'src/web/ui/stack.ts': [0, 1],
};

/** 数一个文件里的 any 类型和 `as unknown as`。注释、字符串里的不算。 */
function loose(file: string): [number, number] {
  const source = ts.createSourceFile(
    file,
    read(file),
    ts.ScriptTarget.Latest, true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  let any = 0;
  let twice = 0;
  const walk = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) any++;
    if (ts.isAsExpression(node) && ts.isAsExpression(node.expression) && node.expression.type.kind === ts.SyntaxKind.UnknownKeyword)
      twice++;
    ts.forEachChild(node, walk);
  };
  walk(source);
  return [any, twice];
}

test('没有关掉类型检查的标记', () => {
  // 拆开写，免得查到自己
  const mark = new RegExp(`@ts-${'(nocheck|ignore|expect-error)'}`);
  assert.deepEqual([...sources('src/'), ...sources('test/')].filter((file) => mark.test(read(file))), []);
});

test('tsconfig.json 和 1.2.0 一样，没有放宽', () => {
  assert.deepEqual(JSON.parse(read('tsconfig.json')), {
    compilerOptions: {
      target: 'ES2023',
      module: 'NodeNext',
      strict: true,
      noEmit: true,
      allowImportingTsExtensions: true,
      erasableSyntaxOnly: true,
      verbatimModuleSyntax: true,
      forceConsistentCasingInFileNames: true,
      jsx: 'react-jsx',
      jsxImportSource: 'preact',
    },
    include: ['src/**/*.ts', 'src/**/*.tsx', 'test/**/*.ts'],
  });
});

test('src 里的 any 和 as unknown as 只在登记过的几处', () => {
  const found = Object.fromEntries(sources('src/').map((file) => [file, loose(file)] as const).filter(([, [any, twice]]) => any || twice));
  assert.deepEqual(found, kept);
});

test('打包时没有跳过还没接上的旧测试', () => {
  assert.match(read('scripts/build.mjs'), /export const waiting = ''\.split/);
});

test('E-15 仓库里的两份 Excel 模板是同一份', () => {
  const [asset, copy] = ['../assets/template.xlsx', '../docs/输出/输入模板.xlsx'].map((path) => readFileSync(new URL(path, import.meta.url)));
  assert.ok(asset!.equals(copy!), '两份不一样，请用 docs/输出/生成输入模板.py 重新生成');
});

test('正式代码不引用演示代码，只有体验实例的起点动态载入', () => {
  const uses = sources('src/').filter((file) => !file.startsWith('src/demo/')).flatMap((file) =>
    (read(file).match(/(from |import\()'[^']*\/demo\/[^']*'/g) ?? []).map((use) => `${file}：${use}`)
  );
  assert.deepEqual(uses, ["src/server/start.ts：import('../demo/store.ts'"]);
});
