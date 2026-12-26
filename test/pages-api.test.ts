// 网页和真服务端对得上：网页里写的每个地址服务端都有；导入从选文件一路走到重启以后。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { columnsOf, type SheetName } from '../src/io/sheets.ts';
import { startPages } from './support/pages.ts';

/** 网页里写死的地址：call('…')、call(`…`)、api/v2/…、${API}…、import/${way} 这几种写法。变的那一段记成 * */
const WAYS = [
  /\bcall(?:<[^(]*>)?\(\s*(?:\w+ \? )?(['"`])([^'"`]+)\1/g, /(['"`])(?:\/?api\/v2\/|\$\{API\})([^'"`]+)\1/g, /(`)((?:import|source)\/[^`]+)`/g,
];
const addresses = (code: string) => WAYS.flatMap((way) => [...code.matchAll(way)].map(([, , address]) => (
  address.split('?')[0].replace(/\$\{[^}]*\}/g, '*')
)));

test('网页里写的每个接口地址，服务端都有', async () => {
  const web = 'src/web', files = ['client.ts', 'entry.tsx', 'entry-view.ts', 'link.tsx'];
  for (const dir of ['ui', 'pages']) files.push(...(await readdir(join(web, dir))).map((name) => join(dir, name)));
  const table = await readFile('src/server/api.ts', 'utf8');
  const routes = [...table.matchAll(/'(?:GET|POST) ([\w/*]+)':/g)].map(([, route]) => route);
  const served = (address: string) => routes.some((route) => (
    route === address || new RegExp(`^${route.replace('*', '[^/]+')}$`).test(address)
    || (address.includes('*') && new RegExp(`^${address.replace(/\*/g, '[^/]+')}$`).test(route))
  ));
  const used = new Set<string>(), lost: string[] = [];
  for (const file of files) {
    for (const address of addresses(await readFile(join(web, file), 'utf8'))) {
      used.add(address);
      if (!served(address)) lost.push(`${file}：${address}`);
    }
  }
  assert.deepEqual(lost, []);
  // 换了写法、一个都没认出来时，上面那句会白过
  for (const must of ['state', 'session', 'login', 'notices', 'logs', 'audit', 'act/*', 'import/*', 'export', 'template', 'source/blank'])
    assert.ok(used.has(must), `没有认出 ${must}，认出的有：${[...used].join('、')}`);
});

type Rows = Partial<Record<SheetName, Record<string, string | number>[]>>;
async function book(sheets: Rows, name = '数据.xlsx'): Promise<File> {
  const out = new ExcelJS.Workbook();
  for (const [sheet, rows] of Object.entries(sheets)) {
    const heads = columnsOf(sheet as SheetName).map(({ head }) => head), at = out.addWorksheet(sheet);
    at.addRow(heads);
    for (const row of rows) at.addRow(heads.map((head) => row[head] ?? null));
  }
  return new File([await out.xlsx.writeBuffer()], name);
}

test('E-02 E-13 E-14 H-31 空库首次导入：网页自己的几步走到真服务，问题清单打得开，重启以后还在', async (t) => {
  const { files, client, server, go } = await startPages(t, { data: 'empty' });
  const people = (more: Rows[SheetName] = []) => book({
    人员: [{ 姓名: '管理员甲', 角色: '管理员' }, { 姓名: '开发 1', 角色: '开发' }, ...more],
  });
  assert.match(go('#/settings').text, /开始使用：先导入人员/);
  // 有错的先看清单：清单是能打开的 Excel，写着哪一行、为什么
  const wrong = await people([{ 姓名: '开发 2', 角色: '没有的角色' }]), seen = await files.checkFile(wrong);
  assert.ok(seen.errors > 0, JSON.stringify(seen.issues));
  const list = new ExcelJS.Workbook();
  await list.xlsx.load(await (await files.issuesFile(wrong, [])).arrayBuffer());
  assert.match(JSON.stringify(list.worksheets[0].getSheetValues()), /没有的角色|角色/);
  // 对的：看清写入多少，再写进去
  const good = await people(), got = await files.checkFile(good);
  assert.deepEqual([got.canConfirm, files.verdict(got)], [true, { tone: 'ok', text: '将新增 2 条' }]);
  const done = await files.applyFile(good, [], got);
  assert.equal(files.written(done), 2);
  await server.restart();
  await client.start();
  assert.match(go('#/settings/people').text, /共 2 人[^]*管理员甲[^]*开发 1/);
});
