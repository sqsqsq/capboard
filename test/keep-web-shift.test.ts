// 版本时间线和班次页：日子怎么写、目标怎么分组、班次走完以后写什么。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { board } from './support/keep.ts';
import { CB, fresh, go } from './support/plan-check.ts';
import { startPages } from './support/pages.ts';

type Row = Record<string, any>;
const ORDER = ['late', 'dev', 'open', 'merged', 'board', 'done', 'missed', 'moved', 'carry', 'early', 'wish'];
/** 一开始、做到一半、快做完、全做完：每一班时间线上那一块，和班次页 */
function* everyShift(): Generator<[string, Row, Row]> {
  for (const id of ['s0', 's8', 's9', 'end']) {
    CB.store.loadScene(id);
    for (const { shifts } of CB.q.timeline().trains) for (const row of shifts) yield [`${id} ${row.id}`, row, CB.q.shift(row.id)!];
  }
}

test('H-12 发布日当天写今日待确认发布，过了才写原定哪天、待确认；时间线和班次页一样', async (t) => {
  const b = await board(t), said = async (day: string) => {
    await b.to(day);
    const [row, page] = b.see('dm', (q) => [q.timeline().trains[0].shifts.find(({ id }: Row) => id === 'am-9.3'), q.shift('am-9.3')]);
    assert.deepEqual([page.stateText, page.tone], [row.stateText, row.tone]);
    return [row.stateText, row.tone];
  };
  assert.deepEqual(await said('2027-03-04'), ['3 月 15 日封版，剩余 7 个工作日', 'ok']);
  assert.deepEqual(await said('2027-03-15'), ['今日封版', 'warn']);
  assert.deepEqual(await said('2027-03-25'), ['今日待确认发布', 'warn']);
  assert.deepEqual(await said('2027-03-26'), ['原定 3 月 25 日发布，待确认实际发布日期', 'bad']);
});

test('V-21 从开始到做完，每一班：封版、发布日两页一样；目标按固定的先后分组，空的组不出', () => {
  const odd: string[] = [];
  const seen = new Set<string>();
  for (const [at, row, page] of everyShift()) {
    if (row.datesText !== page.datesText || row.stateText !== page.stateText) odd.push(`${at}：${row.stateText} ≠ ${page.stateText}`);
    const keys = page.groups.map(({ key }: Row) => key);
    keys.forEach((key: string) => seen.add(key));
    if (keys.join() !== ORDER.filter((key) => keys.includes(key)).join()) odd.push(`${at}：${keys}`);
    if (page.groups.some(({ items }: Row) => !items.length)) odd.push(`${at}：有空组`);
  }
  assert.deepEqual(odd, []);
  assert.deepEqual(ORDER.filter((key) => !seen.has(key)), ['missed'], '别的几组都碰到过');
});

test('V-21 能提前的写在更早那一班；预计赶不上的，在后一班写从更早班次延期过来', () => {
  fresh(undefined, undefined);
  const group = (shift: string, key: string) => CB.q.shift(shift)!.groups.find((one: Row) => one.key === key)!;
  go('dm', 'plan.set', { items: [{ targetId: 'T3', shiftId: 'am-9.4' }] }, { reason: '晚一班' });
  go('dlb', 'task.ratio', { taskId: 'K104' }, { ratio: 100, reason: '赶接口' });
  const early = group('am-9.3', 'early');
  assert.deepEqual([early.title, early.items.map(({ id }: Row) => id)], ['可提前至本班次', ['T3']]);
  go('dev3', 'task.left', { taskId: 'K301' }, { left: 9, reason: '适配比预计多' });
  const carry = group('im-9.2', 'carry');
  assert.deepEqual([carry.title, carry.items.map(({ id }: Row) => id)], ['预计由更早班次延期至本班次', ['T31']]);
});

test('K-02 首页的格子：哪个组哪天缺几人，那天用到这个组的每一班都写', async (t) => {
  const b = await board(t), said: string[] = [];
  for (const { shiftId, lines } of b.see('dm', (q) => q.boss()).trains.flatMap((k: Row) => [...k.shifts, ...k.off]))
    for (const { text } of lines) if (/^缺 [\d.]+ 人/.test(text)) said.push(`${shiftId} ${text}`);
  assert.deepEqual(said.toSorted(), ['a8-8.6 缺 1 人：测试二组，3 月 12 日', 'am-9.3 缺 0.5 人：测试一组，3 月 16 日', 'im-9.1 缺 0.5 人：测试一组，3 月 16 日']);
});

test('班次页：地址是哪一班就是哪一班；换一班，上一班勾的不带过来，再回来还在', async (t) => {
  const { as, go } = await startPages(t), page = (no: string) => go(`#/version/shift/am-${no}`);
  await as('dm');
  const ticks = (no: string) => page(no).all('input', ({ props }) => /^选择：/.test(String(props['aria-label']))), on = (no: string) => ticks(no).filter(({ props }) => props.checked).length;
  for (const n of [0, 1]) (ticks('9.3')[n]!.props.onChange as (e: object) => void)({ target: { checked: true }, currentTarget: { checked: true } });
  assert.deepEqual([on('9.3'), on('9.4'), on('9.3')], [2, 0, 2]);
  for (const [no, seal] of [['9.4', '4 月 13 日'], ['9.5', '5 月 13 日'], ['9.3', '3 月 15 日']] as const) {
    const { text } = page(no);
    assert.match(text, new RegExp(`Android 主线 · ${no.replace('.', '\\.')}我管理`));
    assert.ok(text.includes(`封版${seal}`), text.slice(0, 400));
  }
});

test('同一个原因，一页上只写一次', async (t) => {
  const { as, go, server } = await startPages(t), { state } = await server.state(), odd: string[] = [];
  await as('dm');
  const pages = [...Object.keys(state.shifts).map((id) => `#/version/shift/${id}`), ...Object.keys(state.demands).map((id) => `#/demand/${id}`)];
  let whys = 0;
  for (const hash of pages) {
    const lines = go(hash).text.split('\n').filter((line) => /晚于|预计晚|计划晚|超限|已排 \d+%|退回原因|尚未/.test(line));
    whys += lines.length;
    odd.push(...lines.filter((line, n) => lines.indexOf(line) !== n).map((line) => `${hash}：${line}`));
  }
  assert.deepEqual(odd, []);
  assert.ok(whys > 10, `只看到 ${whys} 句原因`);
});

test('打不开的班次写清楚、给出去处；不发车的写谁定的、为什么', async (t) => {
  const { as, go, client, act } = await startPages(t);
  await as('dm');
  const none = go('#/version/shift/没有这一班');
  assert.match(none.text, /班次不存在/);
  assert.ok(none.can.includes('查看全部班次'));
  const off = await client.commit('shift.off', { ...act.form('shift.off', { shiftId: 'a8-8.10' }).vals, shiftId: 'a8-8.10', reason: '节前不发版' });
  assert.ok(off.ok);
  assert.match(go('#/version/shift/a8-8.10').text, /本班次不发车[^]*原因：节前不发版/);
});

test('所有班次都发布完了：首页、版本、排期照样打得开，写暂无后续班次；准备清单提醒新增', async (t) => {
  const { as, go } = await startPages(t, {
    today: '2027-07-01',
    prepare: (state) => {
      for (const shift of Object.values(state.shifts)) shift.released ??= { on: shift.over.release ?? shift.base, by: 'dm', reason: '' };
      for (const target of Object.values(state.targets)) if (!target.released) Object.assign(target, { plan: null, board: null });
    },
  });
  await as('dm');
  assert.match(go('#/home').text, /暂无后续班次/);
  assert.match(go('#/version').text, /暂无班次进行中/);
  assert.match(go('#/version/train/am').text, /暂无后续班次/);
  assert.match(go('#/plan').text, /个交付目标未排期/);
  assert.match(go('#/settings').text, /后续班次不足/);
});

test('后面没有班次可排时，排期页写的是没有班次，不写成任务待分配', async (t) => {
  const { as, go } = await startPages(t, {
    prepare: (state) => {
      for (const shift of Object.values(state.shifts)) if (shift.trainId === 'a8' && !shift.released) shift.off = { on: '2027-03-01', by: 'dm', reason: '先停发' };
      for (const target of Object.values(state.targets)) if (target.trainId === 'a8' && !target.released) Object.assign(target, { plan: null, board: null });
    },
  });
  await as('dm');
  // 弱网重连优化的开发、测试都分配好了
  const { text } = go('#/plan'), at = text.indexOf('弱网重连优化');
  assert.ok(at > 0);
  assert.doesNotMatch(text.slice(at, at + 60), /任务待分配/);
});

test('H-55 换一班：停在新选的这一班，上一班勾选的目标不带过来，回去还在', async (t) => {
  const pages = await startPages(t);
  await pages.as('dm');
  const ticked = (hash: string) => pages.go(hash).all('input').filter(({ props }) => props.type === 'checkbox');
  const [one] = ticked('#/version/shift/im-9.1');
  (one.props.onChange as (e: object) => void)({ target: { checked: true }, currentTarget: { checked: true } });
  const on = (hash: string) => ticked(hash).filter(({ props }) => props.checked).length;
  assert.deepEqual([on('#/version/shift/im-9.1'), on('#/version/shift/im-9.2'), on('#/version/shift/im-9.1')], [1, 0, 1]);
  assert.ok(ticked('#/version/shift/im-9.2').length > 0);
});

test('C-13 单独改过日期的班次标出来，没改过的不标；谁哪天改的在变更记录里', async (t) => {
  const { as, go, client, act, logs } = await startPages(t);
  await as('dm');
  const marked = () => ['am-9.4', 'am-9.5'].map((id) => /日期单独设置/.test(go(`#/version/shift/${id}`).text));
  assert.deepEqual(marked(), [false, false]);
  const payload = { shiftId: 'am-9.5' }, saved = await client.commit('shift.edit', { ...act.form('shift.edit', payload).vals, ...payload, release: '2027-05-26', reason: '避开节假日' });
  assert.ok(saved.ok, JSON.stringify(saved));
  assert.deepEqual(marked(), [false, true]);
  assert.match(go('#/version/train/am').text, /9\.5[^]{0,40}单独设置/);
  await logs('shift', 'am-9.5');
  assert.match(go('#/version/shift/am-9.5/log').text, /3 月 4 日[^]*避开节假日/);
});
