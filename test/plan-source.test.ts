// 看源码才查得到的几条。发布包里没有源码，那里跳过。
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const skip = !existsSync('src/plan/act.ts');
const files = (dir: string) => readdirSync(dir).filter((name) => /\.tsx?$/.test(name)).map((name) => `${dir}/${name}`);
const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');

test('核心不读时钟、不碰页面、不联网、没有随机', { skip }, () => {
  for (const file of files('src/plan'))
    assert.doesNotMatch(
      code(file),
      /\bDate\.now\b|\bnew Date\(\)|\bMath\.random\b|\blocalStorage\b|\bwindow\.|\bdocument\.|\bfetch\(/,
      file
    );
});
test('核心只引用核心，不引用服务端、网页和演示数据', { skip }, () => {
  // upgrade.ts 要读 1.x 的状态，不在里面
  for (const file of files('src/plan').filter((name) => !name.endsWith('/upgrade.ts'))) {
    for (const [, from] of code(file).matchAll(/\b(?:from|import) '([^']+)'/g)) assert.ok(from!.startsWith('./'), `${file} 引用了 ${from}`);
  }
});
