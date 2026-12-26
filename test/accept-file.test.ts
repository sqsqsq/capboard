// 从文件引入：没接来源的正式实例，用真的 .xlsx、.json 走接口。只认服务端自己读到的那一份。
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { test } from 'node:test';
import { unpackPull } from '../src/plan/pull.ts';
import { demand, list, office, openBoard, shiftsOf, train, type Board, type Json } from './support/accept.ts';

const HEAD = ['类型', '编号', '名称', '上级编号', '部件', '版本', '开发人员', '工作量', '单位'];
const ROWS = [
  ['RR', 'RR-501', '消息漫游', '', '', '', '', '', ''],
  ['SR', 'SR-501', '服务端漫游', 'RR-501', '云服务', '5.4', '', '', ''],
  ['AR', 'AR-501', '漫游接口', 'SR-501', '云服务', '5.4', '开发 10', 3, '人天'],
  ['AR', 'AR-502', '漫游存储', 'SR-501', '云服务', '5.4', '', 2, '人天'],
  ['SR', 'SR-502', '客户端漫游', 'RR-501', '安卓客户端', '9.30', '', '', ''],
  ['AR', 'AR-503', '漫游页面', 'SR-502', '安卓客户端', '9.30', '', '', ''],
];
const xlsx = async (rows: unknown[][]) => { const book = new ExcelJS.Workbook(), page = book.addWorksheet('单据'); for (const row of rows) page.addRow(row); return Buffer.from(await book.xlsx.writeBuffer()); };
const good = () => xlsx([HEAD, ...ROWS]);
const json = () => Buffer.from(JSON.stringify({ items: ROWS.map(([type, no, name, parent, part, ver, dev, work, unit]) => ({ type, no, name, ...parent ? { parent } : {}, ...part ? { component: { name: part }, version: { name: ver } } : {}, ...dev ? { developers: [{ name: dev }] } : {}, ...work ? { work: { value: work, unit } } : {} })) }));
const sendTo = (b: Board, path: string, who: string | undefined, bytes: Uint8Array) => b.call(path, who && b.who(who), bytes, { 'Content-Type': 'application/octet-stream' });
const send = (b: Board, who: string | undefined, name: string, bytes: Uint8Array, use = 'import') => sendTo(b, `/source/file?use=${use}&name=${encodeURIComponent(name)}`, who, bytes);
async function read(b: Board, who: string, name: string, bytes: Uint8Array, use = 'import'): Promise<string> {
  const got = await send(b, who, name, bytes, use);
  assert.equal(got.status, 200, JSON.stringify(got.body));
  const one = unpackPull(got.body.pull ?? got.body) as Json;
  b.pulls.set(who, (b.pulls.get(who) ?? new Map()).set(one.id, one));
  return one.id;
}
const count = (b: Board) => Object.fromEntries(['demands', 'srs', 'ars', 'tasks', 'contents', 'components', 'versions'].map((key) => [key, list((b.state as unknown as Json)[key]).length]));

for (const [name, make] of [['单据.xlsx', good], ['单据.json', async () => json()]] as const) test(`从文件引入 ${name}：引入一次，再引入不多一条，核对没有变化，重启以后还在`, async (t) => {
  const b = await office(t), empty = b.version, pullId = await read(b, 'SE 1', name, await make());
  await b.refresh();
  assert.equal(b.version, empty, '只读文件，什么都没存');
  // 空看板，两个部件都是新的：看过、勾上才加
  const done = await b.go('SE 1', 'import.version', { file: true, pullId }, { newComps: ['云服务', '安卓客户端'] });
  const had = count(b);
  assert.deepEqual([had.demands, had.srs, had.ars, had.tasks, had.components], [1, 2, 3, 3, 2], JSON.stringify(done.changes));
  assert.equal(list(b.state.demands)[0].rr, 'RR-501');
  assert.equal(list(b.state.versions).some((one: any) => one.no === '9.30' || one.name === '9.30'), true, '9.30 不能变成 9.3');
  const at = b.version, before = JSON.stringify(b.state);
  // 同一份再来一次
  const again = await b.send('SE 1', 'import.version', b.fill('SE 1', 'import.version', { file: true, pullId: await read(b, 'SE 1', name, await make()) }));
  assert.ok([200, 422].includes(again.status), JSON.stringify(again.body).slice(0, 300));
  await b.refresh();
  assert.deepEqual(count(b), had, `再引入不多一条：${JSON.stringify(again.body).slice(0, 300)}`);
  // 拿它核对
  const checked = await b.go('SE 1', 'source.refresh', { scope: 'file', pullId: await read(b, 'SE 1', name, await make(), 'refresh') });
  assert.match(JSON.stringify([checked.title, checked.changes]), /未发现变化/);
  assert.deepEqual(count(b), had);
  assert.equal(list(b.state.diffs ?? {}).length, 0, '没有变化待处理');
  await b.stop(); await b.start();
  const { state } = (await b.call('/state', b.who('SE 1'))).body;
  assert.deepEqual([Object.keys(state.srs).length, Object.keys(state.ars).length, Object.keys(state.demands).length], [2, 3, 1]);
  assert.ok(at <= b.version && before);
  await b.same();
});

test('文件不对：打不开、空的、缺列、拿错成看板模板，都说清该怎么办；看板模板那边也认得出单据清单；什么都没存', async (t) => {
  const b = await office(t), at = b.version;
  const board = Buffer.from(await (await fetch(`${b.s.origin}/api/v2/template`, { headers: b.headers(b.who('SE 1')) })).arrayBuffer());
  const blank = Buffer.from(await (await fetch(`${b.s.origin}/api/v2/source/blank`, { headers: b.headers(b.who('SE 1')) })).arrayBuffer());
  assert.ok(board.length > 2000 && blank.length > 2000, '两份空白表都下得来');
  const bad: [string, Uint8Array, RegExp][] = [
    ['坏.xlsx', Buffer.from('这不是表格'), /打不开.*\.xlsx/], ['坏.json', Buffer.from('{"items": ['), /打不开.*JSON/], ['空.xlsx', Buffer.alloc(0), /打不开|没有内容/], ['空.json', Buffer.from('{"items":[]}'), /没有内容/],
    ['只有表头.xlsx', await xlsx([HEAD]), /没有内容/], ['空白表.xlsx', blank, /没有内容/], ['缺列.xlsx', await xlsx([['名称', '部件'], ['甲', '乙']]), /类型.*编号/], ['说明.txt', Buffer.from('RR-1'), /只支持 \.xlsx 和 \.json/],
    ['看板数据.xlsx', board, /不是单据清单.*导入导出/],
  ];
  for (const use of ['import', 'refresh']) for (const [name, bytes, word] of bad) {
    const got = await send(b, 'SE 1', name, bytes, use);
    assert.ok(got.status >= 400 && got.status < 500, `${name} ${use} → ${got.status}`);
    assert.match(got.body.error.message, word, `${name} ${use}`);
  }
  const wrong = await sendTo(b, `/import/check?name=${encodeURIComponent('单据.xlsx')}`, '开发经理甲', await good());
  assert.ok(wrong.status >= 400 || wrong.body.canConfirm === false, JSON.stringify(wrong.body).slice(0, 300));
  assert.match(JSON.stringify(wrong.body), /单据清单.*引入与刷新/);
  const forced = await sendTo(b, `/import/apply?${new URLSearchParams({ name: '单据.xlsx', baseVersion: String(at), reason: '试试' })}`, '开发经理甲', await good());
  assert.ok(forced.status >= 400 && forced.status < 500, `${forced.status}`);
  await b.refresh();
  assert.equal(b.version, at);
});

test('没有读过文件就办不成：旧操作没了，编造、借用别人的 pullId、自己塞行，都写不进去', async (t) => {
  const b = await office(t), pullId = await read(b, 'SE 1', '单据.xlsx', await good()), full = b.fill('SE 1', 'import.version', { file: true, pullId }), at = b.version;
  const rows = { rows: ROWS, items: ROWS, srs: [{ no: 'SR-9' }], pull: { id: 'x', sr: [['SR-9', { no: 'SR-9' }]] } };
  const tries: [string, string, Json][] = [
    ['SE 1', 'import.file', { ...full }], ['SE 1', 'import.file', rows], ['SE 1', 'import.version', { file: true }], ['SE 1', 'import.version', { ...full, pullId: null, ...rows }],
    ['SE 1', 'import.version', { ...full, pullId: '编的' }], ['SE 1', 'import.version', { ...full, pullId: '__proto__' }], ['SE 组长甲', 'import.version', full], ['管理员', 'import.version', full], ['开发 1', 'import.version', full],
    ['SE 组长甲', 'source.refresh', { scope: 'file', pullId }], ['SE 1', 'source.refresh', { scope: 'file', pullId }], ['SE 1', 'source.refresh', { scope: 'file', ...rows }], ['产品甲', 'import.version', full],
  ];
  for (const preview of [true, false]) for (const [who, type, payload] of tries) {
    const got = await b.send(who, type, payload, at, preview);
    assert.ok(got.status >= 400 && got.status < 500, `${who} ${type} ${JSON.stringify(payload).slice(0, 80)} → ${got.status} ${JSON.stringify(got.body).slice(0, 200)}`);
  }
  assert.equal((await send(b, undefined, '单据.xlsx', await good())).status, 401);
  assert.equal((await send(b, '产品甲', '单据.xlsx', await good())).status, 403, '要 2 级');
  await b.refresh();
  assert.equal(b.version, at);
  assert.deepEqual([list(b.state.srs).length, list(b.state.demands).length], [0, 0]);
  // 塞进去的行不起作用，存的是服务端读到的
  await b.go('SE 1', 'import.version', { file: true, pullId });
  assert.deepEqual(Object.keys(b.state.srs).sort(), ['SR-501', 'SR-502']);
  // 新部件没勾就不加，单据照样引入，只留部件名称
  const { componentId, versionId, compText } = b.state.ars['AR-501'], had = count(b);
  assert.deepEqual([had.components, had.versions, had.ars, componentId, versionId, compText], [0, 0, 3, null, null, '云服务']);
});

test('网页导入看板数据：校验以后别人改了同一条就拦住、写明是谁；再校验、选了采用才写；别人改的是别的照常', async (t) => {
  const b = await office(t), am = await train(b, '火车 A', '2027-03-19'), one = await demand(b, '甲的', [[am, shiftsOf(b, am)[0].id]]), two = await demand(b, '乙的', [[am, shiftsOf(b, am)[0].id]]);
  const book = async (from: Uint8Array, change: (cell: (name: string, head: string) => ExcelJS.Cell) => void) => {
    const x = new ExcelJS.Workbook(); await x.xlsx.load(from as unknown as ExcelJS.Buffer);
    const page = x.getWorksheet('需求')!, col = (head: string) => Array.from({ length: page.columnCount }, (_, i) => i + 1).find((i) => page.getRow(1).getCell(i).text.replace(/^\*\s*/, '') === head)!;
    change((name, head) => page.getRow(Array.from({ length: page.rowCount }, (_, i) => i + 1).find((i) => page.getRow(i).getCell(col('需求')).text === name)!).getCell(col(head)));
    return Buffer.from(await x.xlsx.writeBuffer());
  };
  const exported = async () => { const got = await fetch(`${b.s.origin}/api/v2/export`, { headers: b.headers(b.who('开发经理甲')) }); assert.match(got.headers.get('content-disposition') ?? '', /filename\*=UTF-8''\S+\.xlsx$/); return Buffer.from(await got.arrayBuffer()); };
  const check = async (file: Uint8Array, take: string[] = []) => (await sendTo(b, `/import/check?${new URLSearchParams({ name: 'a.xlsx', take: JSON.stringify(take) })}`, '开发经理甲', file)).body;
  const apply = (file: Uint8Array, base: number, take: string[] = []) => sendTo(b, `/import/apply?${new URLSearchParams({ name: 'a.xlsx', baseVersion: String(base), reason: '试', take: JSON.stringify(take) })}`, '开发经理甲', file);
  const say = async (who: string, id: string, desc: string) => { const form = b.fill(who, 'demand.edit', { demandId: id }); await b.go(who, 'demand.edit', { demandId: id }, { ...form, desc }); };
  const descOf = async (id: string) => { await b.refresh(); return b.state.demands[id].desc; };

  const file = await book(await exported(), (cell) => { cell('甲的', '说明').value = '文件里的'; }), first = await check(file);
  assert.equal(first.counts.需求.updated, 1, JSON.stringify(first.issues));
  await say('产品甲', two.id, '别的改动');
  await say('开发经理乙', one.id, '乙先改的');
  const at = b.version, hit = await apply(file, first.dataVersion);
  assert.equal(hit.status, 409, JSON.stringify(hit.body).slice(0, 300));
  assert.match(JSON.stringify(hit.body), /开发经理乙/);
  assert.deepEqual([await descOf(one.id), b.version], ['乙先改的', at], '什么都没写');
  // 照新的再校验：默认不采用，选了才写，写了留得住
  const again = await check(file), [issue] = again.issues;
  assert.deepEqual([again.counts.需求.updated, again.counts.需求.skipped], [0, 1]);
  assert.match(issue.message, /开发经理乙/);
  const took = await check(file, [issue.take]), done = await apply(file, took.dataVersion, [issue.take]);
  assert.deepEqual([took.counts.需求.updated, done.status, done.body.changed], [1, 200, true], JSON.stringify(done.body).slice(0, 300));
  assert.equal(await descOf(one.id), '文件里的');
  // 别人改的是另一条，照常写，两边都留着
  const next = await book(await exported(), (cell) => { cell('甲的', '说明').value = '第二次'; }), ready = await check(next);
  await say('产品甲', two.id, '又改了别的');
  const free = await apply(next, ready.dataVersion);
  assert.equal(free.status, 200, JSON.stringify([free.body, ready.issues, ready.counts.需求]).slice(0, 900));
  assert.deepEqual([await descOf(one.id), await descOf(two.id)], ['第二次', '又改了别的']);
  await b.same();
});

test('空库首次导入：不选身份、不填原因就能进；两个人同时导，只成一个；有人以后就要选身份、填原因', async (t) => {
  const b = await openBoard(t, { accounts: false }), x = new ExcelJS.Workbook(), page = x.addWorksheet('人员');
  page.addRow(['姓名', '角色']); page.addRow(['开发经理甲', '开发经理']); page.addRow(['管理员甲', '管理员']);
  const file = Buffer.from(await x.xlsx.writeBuffer()), { body: seen } = await sendTo(b, '/import/check?name=a.xlsx', undefined, file);
  assert.deepEqual([seen.canConfirm, seen.errors], [true, 0], JSON.stringify(seen.issues));
  const send = () => sendTo(b, `/import/apply?${new URLSearchParams({ name: 'a.xlsx', baseVersion: String(seen.dataVersion) })}`, undefined, file);
  const both = await Promise.all([send(), send()]);
  assert.deepEqual(both.map((one) => one.status).sort(), [200, 409], JSON.stringify(both.map((one) => one.body)).slice(0, 600));
  const { state } = (await b.call('/state')).body;
  assert.deepEqual(list<any>(state.people).map((one) => one.name).sort(), ['开发经理甲', '管理员甲'].sort());
  assert.equal((await send()).status, 401, '有人以后要选身份');
});
