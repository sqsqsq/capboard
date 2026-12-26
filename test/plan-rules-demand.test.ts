// 需求的收尾：取消、关闭、恢复、只跟踪、退回、紧急程度、粗算。名字开头是它守的 1.2.0 用例编号
import { C, CB, S, D, act, eq, fresh, go, has, list, no, noBadText, ok, st, t, type Change } from './support/plan-check.ts';
import { preview, said } from './support/plan-rules.ts';
import type { Payload } from '../src/plan/ops.ts';
import type { Id } from '../src/plan/types.ts';

const d = (id: Id) => st().demands[id], last = () => list(st().demands).at(-1)!;
const create = (as: Id, set: Change<'demand.create'>) => {
  go(as, 'demand.create', {}, set);
  return last().id;
},
  one = (trainId: Id, more: object = {}) => [{ name: '', targets: [{ trainId, ...more }] }];

t('A-15 取消：没排期的提出人自己能办，排了期的要那几列的管理人；写原因', () => {
  fresh();
  no('请填写取消原因', 'pm1', 'demand.end', { demandId: 'D11', kind: '取消' });
  eq(act('pm2', 'demand.end', { demandId: 'D11', kind: '取消' }, { reason: '不做了' }).ok, false);
  no('管理人', 'pm1', 'demand.end', { demandId: 'D3', kind: '取消' }, { reason: '不做了' });
  const n = st().notices.length;
  go('pm1', 'demand.end', { demandId: 'D11', kind: '取消' }, { reason: '不做了' });
  eq([d('D11').end!.kind, d('D11').end!.reason, C().targetsOfDemand('D11').every(x => x.withdrawn)], ['取消', '不做了', true]);
  const m = st().notices.slice(n).find(x => x.to === 'dla')!;
  has(m.text, '确认是否取消任务');
  ok(list(st().tasks).filter(k => k.demandId === 'D11').every(k => k.state === '等分配'), '任务由组长定，不自动取消');
  no('该需求已取消', 'dm', 'demand.end', { demandId: 'D11', kind: '取消' }, { reason: '甲' });
});
t('取消：已有上车、发布的不能整条取消；排了期的一次撤出，通知管理人', () => {
  fresh();
  no('已有 2 个交付目标上车或发布', 'dm', 'demand.end', { demandId: 'D1', kind: '取消' }, { reason: '甲' });
  const n = st().notices.length;
  const r = go('dm', 'demand.end', { demandId: 'D3', kind: '取消' }, { reason: '不做了' });
  has(r.changes.join(), '已撤出 2 个交付目标');
  ok(st().notices.slice(n).some(x => x.to === 'pm1'));
  no('该需求已取消，请先恢复', 'pm1', 'demand.edit', { demandId: 'D3' }, { name: '甲' });
  no('请先恢复', 'pm1', 'content.add', { demandId: 'D3' }, { name: '甲' });
  no('请先恢复', 'pm1', 'target.restore', { targetId: 'T31' });
});
t('关闭和恢复：有没做完的任务、没发布的目标不能关；恢复不带回撤出的目标', () => {
  fresh();
  no('项任务未完成，不能关闭', 'dma', 'demand.end', { demandId: 'D15', kind: '关闭' });
  go('dev7', 'task.finish', { taskId: 'K1501' });
  no('需 4 级权限', 'tl', 'demand.end', { demandId: 'D15', kind: '关闭' });
  go('dma', 'demand.end', { demandId: 'D15', kind: '关闭' });
  eq(d('D15').end!.kind, '关闭');
  no('请填写恢复原因', 'dma', 'demand.reopen', { demandId: 'D15' });
  go('dma', 'demand.reopen', { demandId: 'D15' }, { reason: '还有后续' });
  ok(!('end' in d('D15')));
  no('无需恢复', 'dma', 'demand.reopen', { demandId: 'D15' }, { reason: '甲' });
  go('pm1', 'demand.end', { demandId: 'D11', kind: '取消' }, { reason: '甲' });
  has(go('dma', 'demand.reopen', { demandId: 'D11' }, { reason: '甲' }).changes.join(), '已撤出的 3 个交付目标未恢复');
  go('pm1', 'target.restore', { targetId: 'T111' });
});
t('只跟踪：不设交付目标；改成要排期通知分工', () => {
  fresh();
  no('不设交付目标', 'pm1', 'demand.create', {}, { name: '外部依赖跟进', track: true, contents: one('am') });
  const id = create('pm1', { name: '外部依赖跟进', track: true });
  eq(d(id).track, true);
  eq(C().targetsOfDemand(id), []);
  no('只跟踪、不排期', 'pm1', 'content.add', { demandId: id }, { name: '甲', targets: [{ trainId: 'am' }] });
  no('已有交付目标', 'pm1', 'demand.edit', { demandId: 'D11' }, { track: true });
  go('pm1', 'demand.edit', { demandId: id }, { track: false });
  ok(!('track' in d(id)));
  go('pm1', 'demand.edit', { demandId: id }, { track: true });
  go('dma', 'demand.end', { demandId: id, kind: '关闭' });
});
t('退回补充：写原因、通知提出人；提出人改完重新提交就清掉', () => {
  fresh();
  const id = create('pm1', { name: '新需求' });
  no('需 3 级权限', 'dev1', 'demand.back', { demandId: id }, { reason: '甲' });
  no('请填写需要补充的内容', 'sel', 'demand.back', { demandId: id });
  no('已分工，不能退回', 'sel', 'demand.back', { demandId: 'D11' }, { reason: '甲' });
  const r = go('sel', 'demand.back', { demandId: id }, { reason: '缺少验收标准' });
  eq([d(id).back!.reason, d(id).scopeTBD], ['缺少验收标准', true]);
  has(r.next.map(x => x.say).join(), '补充“新需求”并重新提交');
  go('dma', 'demand.edit', { demandId: id }, { desc: '改个错字' });
  ok(d(id).back, '别人顺手改字，不算重新提交');
  CB.store.setMe('pm1');
  const f = CB.act.form('demand.edit', { demandId: id });
  has(f.title, '补充并重新提交');
  has(f.now.join(), '缺少验收标准');
  const n = st().notices.length;
  has(go('pm1', 'demand.edit', { demandId: id }, { desc: '补好了' }).title, '已重新提交');
  eq(['back' in d(id), d(id).scopeTBD], [false, false]);
  ok(st().notices.slice(n).some(x => x.to === 'sel'));
});
t('V-22 紧急程度：紧急、固定日期要写理由，固定日期还要有日期；不参与计算', () => {
  fresh();
  no('请填写紧急的理由', 'pm1', 'demand.create', {}, { name: '甲', urgent: '紧急' });
  no('须设置期望班次或日期', 'pm1', 'demand.create', {}, { name: '甲', urgent: '固定日期', urgentWhy: '合同约定' });
  const id = create('pm1', { name: '甲', urgent: '固定日期', urgentWhy: '合同约定', contents: one('am', { shiftId: 'am-9.4' }) });
  eq([d(id).urgent, d(id).urgentWhy], ['固定日期', '合同约定']);
  const was = CB.calc(st()).task;
  go('pm1', 'demand.edit', { demandId: 'D11' }, { urgent: '紧急', urgentWhy: '客户催办' });
  eq(C().task, was);
  go('pm1', 'demand.edit', { demandId: 'D11' }, { urgent: null });
  ok(!('urgent' in d('D11')) && !('urgentWhy' in d('D11')));
  no('选项无效，请重新选择', 'pm1', 'demand.edit' as string, { demandId: 'D11' }, { urgent: '加急' });
});
t('H-10 粗算：提需求时填大概工作量，写一句最早可能赶上哪一班；不存', () => {
  fresh();
  const v = { name: '甲', contents: one('am'), rough: { dev: 5, test: 2 } };
  has(preview('pm1', 'demand.create', {}, v).rough, '按现有安排，最早可能赶上 9.');
  has(preview('pm1', 'demand.create', {}, v).rough, '封版），仅供参考');
  eq(preview('pm1', 'demand.create', {}, { ...v, rough: null }).rough, '');
  const id = create('pm1', v);
  ok(!('rough' in d(id)));
  no('工作量须为', 'pm1', 'demand.create', {}, { ...v, name: '乙', rough: { dev: -1 } });
});
t('整体预估人天：选填，能改能清；只核对，不占人', () => {
  fresh();
  eq(d(create('pm1', { name: '带预估的', pd: 20 })).pd, 20);
  no('整体预估须为', 'pm1', 'demand.create', {}, { name: '甲', pd: 0 });
  const was = CB.calc(st()).task;
  go('pm1', 'demand.edit', { demandId: 'D11' }, { pd: 12.5 });
  eq([d('D11').pd, C().task], [12.5, was]);
  no('整体预估须为', 'pm1', 'demand.edit', { demandId: 'D11' }, { pd: -1 });
  go('pm1', 'demand.edit', { demandId: 'D11' }, { pd: null });
  ok(!('pd' in d('D11')));
});
t('改需求名称不能和别的重名', () => {
  fresh();
  no('已有同名需求', 'pm1', 'demand.edit', { demandId: 'D11' }, { name: '消息搜索' });
});
t('A-15 指定产品负责人：没人认领的 2 级能指定；已有负责人的只有本人和 4 级能换；只能选名单里的产品', () => {
  fresh();
  const set = (byId: Id) => ({ items: [{ demandId: 'D11', byId }] }), p = { demandIds: ['D11'] };
  eq(d('D11').by, 'pm1');
  no('仅本人或', 'dev1', 'demand.owner', p, set('pm2'));
  CB.store.setMe('dev1');
  eq(CB.act.can('demand.owner', p).ok, false);
  // demandIds 里放一条没人认领的、items 里夹别人的，也不行
  st().demands.D18.by = null;
  no('仅本人或', 'dev1', 'demand.owner', { demandIds: ['D18'] }, {
    items: [{ demandId: 'D18', byId: 'pm2' }, { demandId: 'D11', byId: 'pm2' }]
  });
  no('须为名单中的产品', 'dm', 'demand.owner', p, set('dev1'));
  no('须为名单中的产品', 'pm1', 'demand.edit', { demandId: 'D11' }, { byId: 'dev1' });
  go('dev1', 'demand.owner', { demandIds: ['D18'] }, { items: [{ demandId: 'D18', byId: 'pm2' }] });
  eq(d('D18').by, 'pm2');
  go('pm1', 'demand.owner', p, set('pm2'));
  eq(d('D11').by, 'pm2');
  go('dm', 'demand.owner', p, set('pm1'));
  eq(d('D11').by, 'pm1');
});
t('A-15 交付内容关联 SR：别的需求的、不存在的都不能夹进来', () => {
  fresh();
  const r = list(st().srs).find(k => k.contentId && k.demandId !== st().contents.C2.demandId)!, was = JSON.stringify(st().srs);
  no('不属于该需求', 'se1', 'content.edit', { contentId: 'C2' }, v => ({ srNos: [...v.srNos, r.no] }));
  no('不属于该需求', 'se1', 'content.add', { demandId: 'D1' }, { name: '新内容', srNos: [r.no] });
  no('所选内容已不存在', 'se1', 'content.edit', { contentId: 'C2' }, { srNos: ['SR-0'] });
  eq(JSON.stringify(st().srs), was);
});
t('A-15 换产品负责人：换下来的和新的都通知，记录写清从谁换成谁；1 级夹带没人负责的需求也拦住', () => {
  fresh();
  st().demands.D18.by = null;
  const items = [{ demandId: 'D11', byId: 'pm2' }], n = st().notices.length;
  no('需 2 级权限', 'pm1', 'demand.owner', { demandIds: ['D11'] }, { items: [...items, { demandId: 'D18', byId: 'pm1' }] });
  eq([d('D11').by, d('D18').by], ['pm1', null]);
  go('dm', 'demand.owner', { demandIds: ['D11'] }, { items });
  const sent = st().notices.slice(n), log = st().logs.at(-1)!;
  has(sent.find(x => x.to === 'pm1')!.text, '产品负责人已更换');
  has(sent.find(x => x.to === 'pm2')!.text, '你已成为');
  eq(log.text, '更换产品负责人：产品甲 → 产品乙');
});
t('A-15 依赖：只能写同一条需求里在做的目标，挡住的只能是这几个目标的任务；细化不能换到别的 RR 去', () => {
  fresh();
  const p = { downTargetIds: ['T12'] },
    v: Payload<'need.add'> = { upKind: 'sr', upId: 'SR-2240', downTargetIds: ['T12'] },
    was = JSON.stringify(st().needs);
  no('只能选择该需求中', 'pm1', 'need.add', p, { ...v, downTargetIds: ['T12', 'T221'] });
  no('所选内容已不存在', 'pm1', 'need.add', p, { ...v, downTargetIds: ['T000'] });
  no('只能选择该需求中', 'pm1', 'need.add', { demandId: 'D1' }, v);
  no('须属于所选交付目标', 'pm1', 'need.add', p, { ...v, blockTaskIds: ['K2202'] });
  no('范围内的 SR', 'se1', 'need.refine', { needId: 'N4' }, { upKind: 'sr', upId: 'SR-2101' });
  no('选项无效，请重新选择', 'se1', 'need.refine' as string, { needId: 'N1' }, { cond: '随便' });
  eq(JSON.stringify(st().needs), was);
});
noBadText();

/* ---------- 取消整条需求不越权；迁移以后旧班次的期望失效 ---------- */
type Migrate = Payload<'target.migrate'>;
const g = (id: Id) => st().targets[id],
  move = (from: Id, to: Id, items: Migrate['items'], more: Partial<Migrate> = {}): [
    type: 'target.migrate',
    p: Migrate,
    set: Partial<Migrate>
  ] => [
    'target.migrate',
    { trainId: from },
    { toTrainId: to, toShiftId: null, items, reason: '并过去', ...more }
  ],
  one1 = (targetId: Id): Migrate['items'] => [{ targetId, how: '迁移' }];
t('A21 取消整条需求不能越权：有一列不归本人管就整条不办，写清哪一列、谁管；先撤出自己的照常；没排期的提出人自己能取消', () => {
  // 甲（dm）管 Android 主线、iOS；火车 C 是丙（dmc）的。三列都排了期
  const set = () => {
    fresh();
    Object.assign(g('T113'), { trainId: 'tc', plan: 'tc-4' });
    g('T111').plan = 'am-9.4';
    g('T112').plan = 'im-9.2';
  },
    p: Payload<'demand.end'> = { demandId: 'D11', kind: '取消' };
  set();
  const was = JSON.stringify(st()), said = act('dm', 'demand.end', p, { reason: '不做了' });
  eq(said.ok, false);
  has(JSON.stringify(said), '火车 C');
  has(JSON.stringify(said), '开发经理丙');
  eq(JSON.stringify(st()), was, '没有撤掉一半');
  eq(act('dmc', 'demand.end', p, { reason: '不做了' }).ok, false);
  eq(act('pm1', 'demand.end', p, { reason: '不做了' }).ok, false);
  go('dm', 'target.withdraw', { targetId: 'T111' }, { reason: '不做了' });
  go('dm', 'target.withdraw', { targetId: 'T112' }, { reason: '不做了' });
  go('dmc', 'demand.end', p, { reason: '不做了' });
  eq(d('D11').end!.kind, '取消');
  set();
  go('adm', 'demand.end', p, { reason: '不做了' });
  set();
  for (const i of ['T111', 'T112', 'T113']) g(i).plan = null;
  eq(act('dm', 'demand.end', p, { reason: '不做了' }).ok, false, '没排期的也要管理人或提出人');
  go('pm1', 'demand.end', p, { reason: '不做了' });
  // 提出人自己又管着排了期的那几列：没排期的按提出人、排了期的按管理人，都过得去
  set();
  g('T113').plan = null;
  d('D11').by = 'dm';
  go('dm', 'demand.end', p, { reason: '不做了' });
  // 没有目标的 4 级能取消；关闭不撤目标，不受影响
  fresh();
  const id = create('pm1', { name: '先记一条', scopeTBD: true, contents: [] });
  no('当前身份为 3 级', 'tl', 'demand.end', { demandId: id, kind: '取消' }, { reason: '甲' });
  go('dmc', 'demand.end', { demandId: id, kind: '取消' }, { reason: '甲' });
});
t('A22 迁移：只指定旧班次的期望不再有效，连同那天看到的发布日期进历史，截止日不再按旧火车算；写日期的留着', () => {
  fresh();
  const rel = C().shift['am-9.3'].release, n = st().notices.length, r = go('dm', ...move('am', 'ta', one1('T111')));
  for (const k of C().work('T111')) eq(C().needsOf(k).filter(w => w.targetId === 'T111' && w.by).map(w => w.shiftId), [], '组长那边不再按 9.3 催');
  const e = g('T111').expects.at(-1)!;
  eq([g('T111').expect, g('T111').agreedOn, e.shiftId, e.date, e.moved], [null, null, 'am-9.3', rel, st().today]);
  eq(C().wantShift('T111').shiftId, null);
  has(r.changes.join(), '1 个目标的原期望');
  const m = st().notices.slice(n).find(x => x.to === 'pm1')!;
  has((m.lines || [m.text]).join(), '重新确认');
  has(r.next.map(x => x.say || x.text).join(), '的交付期望');
  // 旧班次改了发布日，记下的那天不变；旧班次、旧火车还被历史引用，不能删
  st().shifts['am-9.3'].over.release = D(3, 31);
  eq(g('T111').expects.at(-1)!.date, rel);
  fresh();
  g('T111').expect = { shiftId: 'am-9.6', date: null, on: D(3, 1), by: 'pm1' };
  go('dm', ...move('am', 'ta', one1('T111')));
  no('不能删除', 'dm', 'shift.remove', { shiftId: 'am-9.6' });
  // 写的是日期：不动，也不请人重新确认；选了新班次的，旧期望一样失效
  fresh();
  g('T111').expect = { shiftId: null, date: D(3, 20), on: D(3, 1), by: 'pm1' };
  const r2 = go('dm', ...move('am', 'ta', one1('T111')));
  eq([g('T111').expect!.date, g('T111').expects.length, r2.changes.join().includes('原期望')], [D(3, 20), 0, false]);
  fresh();
  go('dm', ...move('am', 'im', one1('T3'), { toTrainId: 'a8', toShiftId: 'a8-8.7' }));
  eq([g('T3').plan, g('T3').expect, g('T3').agreedOn, g('T3').expects.at(-1)!.shiftId], ['a8-8.7', null, null, 'am-9.3']);
  // 停用火车时一起迁走的，一样
  fresh();
  go('dm', 'train.stop', { trainId: 'a8' }, {
    toTrainId: 'am',
    toShiftId: 'am-9.4',
    items: [
      ...list(st().targets).filter(k => k.trainId === 'a8' && !k.released && !k.withdrawn && !k.board).map(k => ({
        targetId: k.id,
        how: C().targetsOf(k.contentId).some(q => q.trainId === 'am' && !q.withdrawn) ? '保留' as const : '迁移' as const
      }))
    ],
    reason: '停'
  });
  const moved = list(st().targets).filter(k => (k.moves || []).some(q => q.from === 'a8'));
  ok(moved.length);
  ok(moved.every(k => !k.expect || !k.expect.shiftId || st().shifts[k.expect.shiftId].trainId === k.trainId));
});
t('X-09 看板以外的依赖：填名字、就绪日和影响哪一步；就绪日当天起能开工，改日期只动预计，告诉组长和管理人', () => {
  fresh();
  const s = () => st(),
    k = list(s().tasks).find(q =>
      q.phase === '开发'
      && q.state === '等开始'
      && q.serves.length === 1
      && C().live(s().targets[q.serves[0]])
      && q.groupId
      && C().task[q.id].start
    )!,
    tid = k.serves[0],
    T = s().targets[tid],
    p = { downTargetIds: [tid], demandId: k.demandId };
  const day1 = C().cal.add(C().task[k.id].start!, 6),
    day2 = C().cal.add(day1, 3),
    v: Payload<'need.add'> = { upKind: 'out', upId: '支付中心新接口', cond: '设计完成', readyOn: day1, downTargetIds: [tid] },
    plan = JSON.stringify([T.plan, k.plan]);
  no('请填写依赖的工作名称', 'pm1', 'need.add', p, { ...v, upId: ' ' });
  no('最多 40 个字', 'pm1', 'need.add', p, { ...v, upId: '长'.repeat(41) });
  no('影响开发还是影响测试', 'pm1', 'need.add', p, { ...v, cond: '正式发布' });
  no('工作日历到', 'pm1', 'need.add', p, { ...v, readyOn: '2028-03-01' });
  no('日期无效', 'pm1', 'need.add', p, { ...v, readyOn: '随便' });
  const n = s().notices.length;
  go('pm1', 'need.add', p, v);
  const id = list(s().needs).at(-1)!.id;
  ok(s().needs[id].blockTaskIds.includes(k.id));
  eq([C().task[k.id].start, s().needs[id].readyOn, JSON.stringify([s().targets[tid].plan, s().tasks[k.id].plan])], [day1, day1, plan]);
  const to = s().notices.slice(n).filter(x => /支付中心新接口/.test(x.lines!.join())).map(x => x.to);
  ok(to.includes(s().groups[k.groupId!].leadId!), '组长要知道');
  ok(s().trains[T.trainId].managers.some(m => to.includes(m)), '管理人要知道');
  no('该依赖已存在', 'pm1', 'need.add', p, v);
  no('内容未变化', 'se1', 'need.refine', { needId: id });
  no('不能互相更改', 'se1', 'need.refine', { needId: id }, { upKind: 'sr', upId: 'SR-2101' });
  no('不能互相更改', 'se1', 'need.refine', { needId: 'N4' }, { upKind: 'out', upId: '甲' });
  const label = (needId: Id) => CB.act.name('need.refine', { needId });
  eq([label(id), label('N4')], ['修改就绪日期', '明确依赖项']);
  has(JSON.stringify(go('se1', 'need.refine', { needId: id }, { readyOn: day2 })), `就绪日期 ${S().date(day1)} → ${S().date(day2)}`);
  eq([C().task[k.id].start, JSON.stringify([s().targets[tid].plan, s().tasks[k.id].plan])], [day2, plan]);
  go('se1', 'need.refine', { needId: id }, { readyOn: null });
  eq([s().needs[id].readyOn, label(id)], [null, '填写就绪日期']);
  go('se1', 'need.refine', { needId: id }, { cond: '接口可联调', upId: '支付接口' });
  ok(!s().needs[id].blockTaskIds.includes(k.id));
  eq(s().needs[id].upId, '支付接口');
  go('se1', 'need.remove', { needId: id }, { reason: '不用了' });
  ok(!s().needs[id]);
});
t('U-07 U-08 产品补上交付火车：SE 收到待分工，管理人知道，这一列不再催期望；研发补的还要问产品；换了火车、选不指定，也不再催', () => {
  fresh();
  const bare = list(st().contents).find(k => k.name === '消息翻译')!,
    one = [{ trainId: 'im', shiftId: null, date: null }],
    n = st().notices.length;
  const got = (text: string) => st().notices.slice(n).filter(x => (x.lines || [x.text]).join().includes(text)).map(x => x.to);
  go('pm1', 'content.edit', { contentId: bare.id }, { addTrains: one });
  const made = list(st().targets).at(-1)!;
  ok(got('交付内容待分工：消息翻译').includes('se1'));
  ok(got('已确定交付火车：消息翻译').some(i => st().trains.im.managers.includes(i!)));
  eq([made.contentId, made.noWish], [bare.id, true]);
  fresh();
  go('se1', 'content.edit', { contentId: bare.id }, { addTrains: one });
  eq(list(st().targets).at(-1)!.noWish, undefined);
  // 换了火车、原期望不再有效的，选“暂不设置”也算答过
  fresh();
  go('dm', ...move('am', 'ta', one1('T111')));
  ok(S().oldExpect('T111'));
  go('pm1', 'target.expect', { targetId: 'T111' }, { shiftId: null, date: null });
  eq([S().oldExpect('T111'), st().targets.T111.noWish], [null, true]);
  no('暂不设置', 'pm1', 'target.expect', { targetId: 'T111' }, { shiftId: null, date: null });
  go('pm1', 'target.expect', { targetId: 'T111' }, { shiftId: null, date: D(3, 28) });
  eq('noWish' in st().targets.T111, false);
});
t('N-05 取消需求：没定过人的任务不说占用人力，定了人的才说，两样都有就分开写', () => {
  fresh();
  CB.store.setMe('dm');
  const open = (id: Id) => list(st().tasks).filter(k => k.demandId === id && CB.isOpen(k)),
    said = (id: Id) => CB.act.form('demand.end', { demandId: id, kind: '取消' }).now.join();
  const seen = new Set<string>();
  for (const { id, end } of list(st().demands)) {
    const ks = open(id), held = ks.filter(k => k.state !== '等分配').length;
    if (end || !ks.length) continue;
    const want = !held ? `${ks.length} 项任务未取消，由组长`
      : held === ks.length ? `${held} 项未完成的任务仍占用人力，由组长`
      : `${ks.length} 项任务未取消，其中 ${held} 项仍占用人力，由组长`;
    if (CB.act.can('demand.end', { demandId: id, kind: '取消' }).ok) ok(said(id).includes(want), said(id));
    seen.add(want.replace(/\d+/g, 'N'));
  }
  eq(seen.size, 3);
});
