// 拿着旧表单的人保存：照别的记录预填的数，那条记录在打开以后被人改过（N-03）。真库、真 HTTP。
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { board, type Board } from './support/keep.ts';
import { startPages } from './support/pages.ts';

type Json = Record<string, any>;
const EDIT = { shiftId: 'a8-8.10' }, OLD_SEAL = '2027-05-06', NEW_SEAL = '2027-04-30';

/** 两个开发经理共管 a8。 */
const both = (t: TestContext) => board(t, { prepare: (state) => { state.trains.a8.managers = ['dm', 'dma']; } });
/** 照最新的表单填好再存。 */
const go = async (b: Board, who: string, type: string, payload: Json, set: Json) => {
  await b.s.done(type, b.fill(who, type, payload, set), who);
  await b.refresh();
};
const seal = (b: Board) => b.c.shift[EDIT.shiftId].seal;
/** 全量测试 2 → 3 天，这一班的封版日从 5 月 6 日提前到 4 月 30 日。 */
async function longer(b: Board, who = 'dm') {
  assert.equal(seal(b), OLD_SEAL);
  await go(b, who, 'train.edit', { trainId: 'a8' }, { testDays: 3 });
  assert.equal(seal(b), NEW_SEAL);
}
/** 预览和保存说的一样：都拦下来，说得出是谁、把什么从几改成几，什么都没写。 */
async function blocked(b: Board, who: string, type: string, payload: Json, base: number, by: string, line: Json) {
  const version = await b.s.store.currentVersion();
  for (const preview of [true, false]) {
    const { status, body } = await b.s.act(type, payload, who, base, preview);
    assert.equal(status, 409, `${type}：${JSON.stringify(body)}`);
    assert.match(body.error.message, new RegExp(`^${by}在 3 月 4 日 \\d\\d:\\d\\d 改过.*请核对最新内容后再保存$`));
    const lines: Json[] = body.error.details.conflicts.flatMap((one: Json) => (one.byName === by ? one.lines : []));
    assert.ok(lines.some((one) => Object.entries(line).every(([key, value]) => one[key] === value)), JSON.stringify(lines));
  }
  assert.equal(await b.s.store.currentVersion(), version);
}
const TEST_DAYS = { label: '全量测试天数', before: '2 天', after: '3 天' };

for (const [first, second, by] of [['dm', 'dma', '开发经理丁'], ['dma', 'dm', '开发经理甲']] as const) {
  test(`A24 N-03 X-01 编辑班次开着时规则改了，${by}先存：另一个人只写备注存得进，封版日跟着新规则；整份旧数、填了天数或日期的拦下来`, async (t) => {
    const b = await both(t), base = await b.s.store.currentVersion(), old = b.fill(second, 'shift.edit', EDIT, { note: '只加一句备注' });
    await longer(b, first);
    // 不带网页，把打开时的整份发回来
    await blocked(b, second, 'shift.edit', old, base, by, TEST_DAYS);
    // 填过的那一格，照的是旧规则
    await blocked(b, second, 'shift.edit', { ...EDIT, testDays: 5 }, base, by, TEST_DAYS);
    await blocked(b, second, 'shift.edit', { ...EDIT, release: '2027-05-13' }, base, by, TEST_DAYS);
    await blocked(b, second, 'shift.edit', { ...EDIT, seal: '2027-05-05' }, base, by, TEST_DAYS);
    // 只写备注：预览里没有日期，存完还是跟着规则走
    const note = { ...EDIT, note: '只加一句备注' };
    const { body: pv } = await b.s.act('shift.edit', note, second, base, true);
    assert.deepEqual(pv.receipt.changes, ['备注：只加一句备注']);
    await b.s.done('shift.edit', note, second, base);
    await b.refresh();
    assert.deepEqual([b.state.shifts[EDIT.shiftId].over, b.state.shifts[EDIT.shiftId].note, seal(b)], [{}, '只加一句备注', NEW_SEAL]);
    // 照最新的再填，存得进；没动的几格不算单独设的
    await go(b, second, 'shift.edit', EDIT, { testDays: 5 });
    assert.deepEqual(b.state.shifts[EDIT.shiftId].over, { testDays: 5 });
  });
}

test('A24 N-03 编辑班次：没带的保留，带空的改回照规则；规则改的不是填的那一样，不拦', async (t) => {
  const b = await both(t), over = () => b.state.shifts[EDIT.shiftId].over;
  const edit = async (payload: Json, base?: number) => {
    await b.s.done('shift.edit', { ...EDIT, ...payload }, 'dma', base);
    await b.refresh();
  };
  await edit({ testDays: 4, seal: '2027-04-28', release: '2027-05-12' });
  assert.deepEqual(over(), { testDays: 4, seal: '2027-04-28', release: '2027-05-12' });
  await edit({ no: '8.10a' });
  assert.deepEqual(over(), { testDays: 4, seal: '2027-04-28', release: '2027-05-12' });
  await edit({ testDays: null, seal: null });
  assert.deepEqual(over(), { release: '2027-05-12' });
  // 改回照规则算，看到的是旧规则的日子，要拦；填的那一样规则没改，不拦
  const at = await b.s.store.currentVersion();
  await go(b, 'dm', 'train.edit', { trainId: 'a8' }, { testDays: 3 });
  await blocked(b, 'dma', 'shift.edit', { ...EDIT, reset: true }, at, '开发经理丁', TEST_DAYS);
  await edit({ lead: 2 }, at);
  assert.deepEqual(over(), { release: '2027-05-12', lead: 2 });
  await edit({ reset: true });
  assert.deepEqual([over(), seal(b)], [{}, NEW_SEAL]);
});

test('A24 N-03 新增班次、补丁、部件的提前天数、安排全量测试、年度确认：照旧规则填的都拦下来，没填的照新规则', async (t) => {
  const b = await both(t), base = await b.s.store.currentVersion();
  const add = b.fill('dma', 'shift.add', { trainId: 'a8' }, {}), patch = b.fill('dma', 'shift.patch', { trainId: 'a8' }, {});
  const full = b.fill('tm', 'full.set', EDIT, {}), rows = b.state.shifts[EDIT.shiftId].maps.map((map) => ({ ...map, lead: 4 }));
  const { seen, ...sure } = b.fill('dma', 'train.confirm', { trainId: 'a8', part: 'dates' }, {});
  assert.ok(seen);
  await go(b, 'dm', 'train.edit', { trainId: 'a8' }, { testDays: 3, lead: 2 });
  await go(b, 'dm', 'shift.edit', EDIT, { release: '2027-05-13' });
  const LEAD = { label: '封版前就绪天数', before: '0 个工作日', after: '2 个工作日' };
  await blocked(b, 'dma', 'shift.add', add, base, '开发经理丁', TEST_DAYS);
  // 发布日是照最后一班往后推的，最后一班挪了
  const { trainId, no, release } = add;
  await blocked(b, 'dma', 'shift.add', { trainId, no, release }, base, '开发经理丁', { label: '发布日' });
  await blocked(b, 'dma', 'shift.patch', patch, base, '开发经理丁', LEAD);
  if (rows.length) await blocked(b, 'dma', 'version.map', { ...EDIT, rows }, base, '开发经理丁', LEAD);
  await blocked(b, 'tm', 'full.set', full, base, '开发经理丁', TEST_DAYS);
  // 不带 seen 的确认，等于没看过就确认
  await blocked(b, 'dma', 'train.confirm', sure, base, '开发经理丁', { label: '发布日' });
  // 补丁没带提前天数：照新规则，也不记成自己的
  const { lead, ...less } = patch;
  assert.equal(lead, 0);
  const saved = await b.s.done('shift.patch', less, 'dma', base);
  await b.refresh();
  assert.equal(b.state.shifts[saved.receipt.link.id].over.lead, undefined);
  assert.equal(b.c.shift[saved.receipt.link.id].lead, 2);
});

test('A24 N-03 网页的抽屉：照规则预填、没动过的几格不发；规则已经改了，照样存得进，日期跟着新规则', async (t) => {
  const pages = await startPages(t, { prepare: (state) => { state.trains.a8.managers = ['dm', 'dma']; } }), { server } = pages;
  const kept: Json[] = [], real = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    if (String(url).startsWith('api/v2/act/')) kept.push({ url, ...JSON.parse(String(init?.body)) });
    return real(url, init);
  };
  t.after(() => { globalThis.fetch = real; });
  await pages.as('dma');
  type Paper = ReturnType<typeof pages.form>;
  /** 按抽屉里的保存，看真正发出去的是什么。 */
  const press = async (paper: Paper): Promise<Json> => {
    const count = kept.length, submit = paper.all('form')[0].props.onSubmit as (e: object) => Promise<void>;
    await submit({ preventDefault() {} });
    assert.equal(kept.length, count + 1, '没有发出去');
    return kept.at(-1)!;
  };
  // 开着的时候，甲改了规则
  const paper = pages.form('shift.edit', EDIT);
  await server.done('train.edit', { ...pages.act.form('train.edit', { trainId: 'a8' }).vals, testDays: 3 }, 'dm');
  const { payload, baseVersion } = await press(paper);
  assert.deepEqual(payload, { ...EDIT, no: '8.10', note: '', reason: '' });
  await server.done('shift.edit', { ...payload, note: '只加一句备注' }, 'dma', baseVersion);
  assert.deepEqual((await server.state()).state.shifts[EDIT.shiftId].over, {});
  const sent = async (type: string, on: object): Promise<Json> => {
    await pages.client.start();
    return (await press(pages.form(type, on))).payload;
  };
  const add = await sent('shift.add', { trainId: 'a8' });
  assert.deepEqual(Object.keys(add).sort(), ['no', 'release', 'seal', 'trainId']);
  assert.ok(!('lead' in await sent('shift.patch', { trainId: 'a8' })));
  const full = await sent('full.set', EDIT);
  assert.deepEqual([full.testDays, full.testPd, full.rows.length > 0], [undefined, undefined, true]);
});

test('N-11 停用火车：打开以后又加了一个目标，照旧清单存会拦下来，补上再存才成；没带清单的不拦，写明还剩几个；批量迁移可以只选一部分', async (t) => {
  const b = await board(t), of = { trainId: 'a8' }, base = await b.s.store.currentVersion();
  const old = b.fill('dm', 'train.stop', of, { reason: '并到主线' }), some = b.fill('dm', 'target.migrate', of, { reason: '并到主线' });
  const { id: contentId, name } = Object.values(b.state.contents).find(
    ({ id }) => !b.c.targetsOf(id).some((x) => x.trainId === 'a8') && b.c.targetsOf(id).some((x) => b.c.live(x))
  )!;
  await go(b, 'adm', 'content.edit', { contentId }, { addTrains: [{ trainId: 'a8' }] });
  const added = b.c.targetsOf(contentId).find((x) => x.trainId === 'a8')!.id;
  for (const preview of [true, false]) {
    const { status, body } = await b.s.act('train.stop', old, 'dm', base, preview), said = JSON.stringify(body);
    assert.equal(status, 422, said);
    assert.ok(said.includes(`“${name}”尚未处理，可能是打开本页后新增的，请选择迁移、保留或撤出`) && said.includes(`items.${added}`), said);
  }
  assert.equal(b.state.trains.a8.status, '运行');
  // 命令行、接口不带清单：照旧一个都不动，说清还剩几个
  const n = old.items.length + 1, { body: bare } = await b.s.act('train.stop', { ...of, reason: '不再维护' }, 'dm', undefined, true);
  assert.ok(bare.receipt.changes.includes(`仍有 ${n} 个未发布目标保留在当前火车`), JSON.stringify(bare));
  // 批量迁移本来就能只选几个
  assert.equal((await b.s.act('target.migrate', some, 'dm', base, true)).status, 200);
  // 补上新的一行就存得进
  await b.s.done('train.stop', { ...old, items: [...old.items, { targetId: added, how: '保留' }] }, 'dm', base);
  await b.refresh();
  assert.deepEqual([b.state.trains.a8.status, b.state.targets[added].trainId], ['停用', 'a8']);
});

test('R-28 停用、批量迁移：清单里带了已撤出的目标都不收，原来的撤出原因还在', async (t) => {
  const b = await board(t), of = { trainId: 'ta' }, to = { toTrainId: 'tb', toShiftId: 'tb-4', reason: '合并' }, targetId = 'T211';
  await go(b, 'dma', 'target.withdraw', { targetId }, { reason: '不做了' });
  const was = b.state.targets[targetId];
  assert.equal(was.withdrawn?.reason, '不做了');
  // 批量迁移要火车上另有没发布的才办得了
  const { id: contentId } = Object.values(b.state.contents).find(
    ({ id }) => !b.c.targetsOf(id).some((x) => x.trainId === 'ta') && b.c.targetsOf(id).some((x) => b.c.live(x))
  )!;
  await go(b, 'adm', 'content.edit', { contentId }, { addTrains: [{ trainId: 'ta' }] });
  const rest = Object.values(b.state.targets).filter((x) => x.trainId === 'ta' && b.c.live(x)).map((x) => ({ targetId: x.id, how: '撤出' }));
  assert.ok(rest.length);
  for (const type of ['train.stop', 'target.migrate'])
    for (const how of ['迁移', '撤出', '保留']) {
      const { status, body } = await b.s.act(type, { ...of, ...to, items: [...rest, { targetId, how }] }, 'dma');
      assert.equal(status, 422, `${type} ${how}：${JSON.stringify(body)}`);
      assert.deepEqual(body.error.details.errors.map((one: Json) => one.field), [`items.${targetId}`]);
      assert.match(body.error.message, /已撤出，不能再迁移、保留或撤出/);
    }
  await b.refresh();
  assert.deepEqual([b.state.targets[targetId], b.state.trains.ta.status], [was, '运行']);
});
