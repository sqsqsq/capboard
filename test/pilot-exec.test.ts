// 2.1.0 执行环节：几个班次共用一份工作时的答复、返修和再次合入，几张 AR 的部分完成，补丁和漏登记上车的说法。
import {
  C, CB, D, G, S, T, act, eq, fit, fresh, go, has, list, newest, no, noBadText, ok, part, st, t
} from './support/plan-check.ts';
import { toChoose } from '../src/plan/act-exec.ts';
import { wantsOf } from '../src/plan/act-work.ts';
import type { Id } from '../src/plan/types.ts';

const told = (from: number, to: Id) => st().notices.slice(from).filter(n => n.to === to).map(n => n.text).join('\n');
const board = (id: Id) => { CB.store.setMe('dm'); return CB.act.form('shift.board', { shiftId: id }).vals.items; };
/** 搜索接口（K601）给 T62（Android 9.3）和 T63（iOS 9.1）共用；Android 测试退回，返回返修的编号 */
const reject = () => {
  go('adm', 'test.reject', { taskId: 'K604' }, { reason: '搜不到旧消息', fixIds: ['K601'] });
  return newest('tasks', k => k.fixOf === 'K601').id;
};

t('P30 两位经理先后请同一个组：都能请，两个日子都看得见；一次答复全部关掉，只对要得早的说晚几天', () => {
  fresh();
  st().trains.im.managers = ['dma'];
  const k = part('se1', 'D1', '开发', 2, { targetIds: ['T3', 'T4'] }),
    say = (on: string) => go('dla', 'work.reply', { taskIds: [k] }, v => ({ items: v.items.map(i => ({ ...i, readyOn: on, assign: null })) }));
  say(D(3, 17));
  go('dm', 'work.ask', { taskId: k }, { wantBy: D(3, 8), text: '请 3 月 8 日前就绪' });
  go('dma', 'work.ask', { taskId: k }, { wantBy: D(3, 10), text: '请 3 月 10 日前就绪' });
  no('今日已发送请求', 'dma', 'work.ask', { taskId: k });
  eq(CB.askOf(C(), T(k))!.wantBy, D(3, 8));
  CB.store.setMe('dla');
  eq(CB.act.form('work.reply', { taskIds: [k] }).opts.rows[0].asks.map(a => a.wantBy), [D(3, 8), D(3, 10)]);
  const n = st().notices.length, r = say(D(3, 9));
  eq(r.changes.filter(l => l.includes('要求的')), [CB.sp('比开发经理丁要求的 3 月 8 日晚 1 天')]);
  has(told(n, 'dm'), '晚 1 天');
  ok(!told(n, 'dma').includes('晚') && told(n, 'dma').includes('可按期就绪'));
  ok(T(k).asks.every(a => a.done));
  // 只要还有一个日子没答到，请求就还在：先要 8 日、后要 10 日、现在 9 日
  for (const a of T(k).asks) a.done = null;
  eq(CB.askOf(C(), T(k))!.wantBy, D(3, 8));
});

t('P31 依赖它的班次只写了期望、还没排期：照样倒推出截止日，接单首页写得出来', () => {
  fresh();
  const by = () => wantsOf(C(), T('K1202')).find(w => w.targetId === 'T111')?.by, old = C().wantBy(T('K1202'))!;
  eq(by(), undefined);
  go('se1', 'need.add', { downTargetIds: ['T111'] }, { upKind: 'task', upId: 'K1202', downTargetIds: ['T111'] });
  eq([G('T111').plan, by()! <= C().shift['am-9.3'].seal, by()! < old], [null, true, true]);
  const { todo } = CB.home('dla', 'all'), it = todo.find(i => i.id.startsWith('reply:') && i.to && 'id' in i.to && i.to.id === 'K1202')!;
  has(it.why, S().date(by()!));
  // 组长的单子按这个日子排，投入仍只有这一条任务自己的
  CB.store.setMe('dla');
  eq(CB.q.replies()!.piles.find(p => p.key === 'wait')!.rows[0].id, 'K1202');
});

t('P32 几张 AR 对到同一条手工任务：AR 号合并，不重复建任务', () => {
  fresh();
  const mine = part('se1', 'D11', '开发', 3, { targetIds: ['T111'], componentId: 'c-afb' }), n = () => list(st().tasks).filter(k => k.state !== '已取消').length, n0 = n();
  for (const no of ['AR-X1', 'AR-X2']) {
    const id = `K-${no}`;
    st().tasks[id] = { ...structuredClone(T(mine)), id, arNos: [no], groupId: null, reply: null, asks: [], suggest: { names: [], ratio: 100, pd: 0, work: '没写', ar: no } as never };
    // 第一张对上以后，第二张仍然推荐同一条
    CB.store.setMe('se1');
    const { opts } = CB.act.form('work.split', { demandId: 'D11' });
    eq(Object.values(opts.rows).find(r => r.arNos.includes(no))!.like?.taskId, mine);
    go('se1', 'work.split', { demandId: 'D11' }, v => ({ rows: v.rows.map(r => (r.id === id ? { ...r, same: mine } : r)) }));
  }
  eq(T(mine).arNos, ['AR-X1', 'AR-X2']);
  eq(n(), n0);
});

t('P33 共用的代码在一列退回：SE 在首页逐班选；沿用只留记录，带修复另排复测，已选的不再出现', () => {
  fresh();
  const f = reject(), todo = () => CB.home('se1', 'all').todo.filter(i => i.code === 'choose');
  eq(todo().map(i => i.acts[0].type), ['fix.choose']);
  has(todo()[0].why, 'iOS 主线 · 9.1');
  no('', 'dev7', 'fix.choose', { taskId: f });
  no('请至少为一个班次选择', 'se1', 'fix.choose', { taskId: f });
  const was = JSON.stringify([T('K605'), G('T63')]);
  go('se1', 'fix.choose', { taskId: f }, { items: [{ targetId: 'T63', how: '沿用' }] });
  eq([todo().length, T(f).choices!.T63.how, T(f).choices!.T63.by, T(f).serves], [0, '沿用', 'se1', ['T62']]);
  eq(JSON.stringify([T('K605'), G('T63')]), was);
  // 开发确认返修时不能替 SE 改回来；SE 自己能改
  no('SE 已选择沿用原代码', 'dev7', 'fix.confirm', { taskId: f }, { alsoTargetIds: ['T63'] });
  go('se1', 'fix.choose', { taskId: f }, { items: [{ targetId: 'T63', how: '带修复' }] });
  const re = newest('tasks', k => k.retestOf === 'K605');
  eq([T(f).serves, re.state, re.serves, re.after.includes(f), T('K605').state], [['T62', 'T63'], '等修复', ['T63'], true, '已完成']);
});

t('P34 一列有几条相关测试的，带修复时逐条处理；开发顺带勾的也留同样的记录；已上车的通知那一班的管理人', () => {
  fresh();
  // iOS 再加一条正在做的测试，和已通过的那条测的是同一份代码
  st().tasks['K-run'] = { ...structuredClone(T('K604')), id: 'K-run', serves: ['T63'] };
  G('T61').released = null;
  const n = st().notices.length, f = reject();
  has(told(n, 'dm'), '该目标已上车');
  go('dev7', 'fix.confirm', { taskId: f }, { alsoTargetIds: ['T63'], reason: '先修' });
  eq([T('K-run').state, newest('tasks', k => k.retestOf === 'K605').state, T(f).choices!.T63.how], ['等修复', '等修复', '带修复']);
  eq(toChoose(C(), T(f), S()), []);
});

t('P35 合入以后又有返修：不算已合入，不预选上车；修完要再登记一次，登记过才算', () => {
  fresh();
  go('dm', 'target.merge', { targetIds: ['T62', 'T63'] });
  eq(G('T62').merged!.fixIds, []);
  no('已登记合入', 'dm', 'target.merge', { targetIds: ['T62'] });
  const f = reject();
  eq([S().added('T62'), S().added('T63'), fit('T62') === '赶得上'], ['已合入，返修未完成', '', false]);
  no('返修未完成', 'dm', 'target.merge', { targetIds: ['T62'] });
  go('dev7', 'fix.confirm', { taskId: f }, { left: 1, reason: '先修' });
  // 返修做完当天才选“带修复”：这一列也变成修复待合入，复测不用再等
  go('dev7', 'task.finish', { taskId: f });
  go('se1', 'fix.choose', { taskId: f }, { items: [{ targetId: 'T63', how: '带修复' }] });
  eq([S().added('T62'), S().added('T63'), newest('tasks', k => k.retestOf === 'K605').state], ['修复待合入', '修复待合入', '等开始']);
  go('dm', 'target.merge', { targetIds: ['T62', 'T63'] });
  eq([S().added('T62'), S().added('T63'), G('T62').merged!.fixIds, G('T63').merged!.fixIds], ['', '', [f], [f]]);
});

t('P36 封版日：修复待合入的不预选上车，选了上车等于一起合入；2.0.0 没记返修的合入按日期认', () => {
  fresh();
  go('dm', 'target.merge', { targetIds: ['T62'] });
  const f = reject();
  go('dev7', 'fix.confirm', { taskId: f }, { left: 1, reason: '先修' });
  go('dev7', 'task.finish', { taskId: f });
  CB.store.advanceTo(C().shift['am-9.3'].seal);
  const how = () => board('am-9.3').find((i: { targetId: Id }) => i.targetId === 'T62')!.how;
  eq([how(), S().fit('T62').code, S().mergeWord('T62')], ['先不定', '有风险', '修复待合入']);
  // 旧数据：合入登记在返修做完之后的当作已含，之前的不算
  const m = G('T62').merged!;
  delete m.fixIds;
  eq(C().codeIn({ ...G('T62'), merged: { ...m, on: T(f).doneOn! } }), true);
  eq(C().codeIn({ ...G('T62'), merged: { ...m, on: D(3, 1) } }), false);
  m.fixIds = [];
  go('dm', 'shift.board', { shiftId: 'am-9.3' }, v => ({ items: v.items.map(i => ({ ...i, how: i.targetId === 'T62' ? '上车' as const : '先不定' as const })) }));
  eq([G('T62').merged!.fixIds, G('T62').board?.shiftId], [[f], 'am-9.3']);
});

t('P37 补丁：写明是哪种情况，日期写研发拟安排，原班已发布的默认发布后追加；不建目标和任务', () => {
  fresh();
  CB.store.setMe('dm');
  const kind = (repairOf: Id) => CB.act.form('shift.patch', { trainId: 'am', repairOf }).vals.patchFor;
  eq([kind('am-9.2'), kind('am-9.3')], ['发布后追加', '原班不上车']);
  const n = [list(st().targets).length, list(st().tasks).length],
    r = go('dm', 'shift.patch', { trainId: 'am', repairOf: 'am-9.3' }, { patchFor: '原班带缺陷' }), text = r.changes.join('\n');
  for (const w of ['研发拟安排', '原班带缺陷', '已有返修由原开发继续。新增工作先添加交付内容并排入本班，分工后由组长安排']) has(text, w);
  ok(r.act && 'payload' in r.act.to && act('dm', r.act.to.type, r.act.to.payload).errors.every(e => !e.text.includes('权限')));
  eq([newest('shifts', k => k.kind === '补丁').patchFor, list(st().targets).length, list(st().tasks).length], ['原班带缺陷', ...n]);
});

t('P38 一条任务三张 AR 先做完两张：逐张显示，整条完成要确认；返修、拆分出来的不带旧记录', () => {
  fresh();
  const sr = Object.keys(st().srs).find(i => list(st().ars).some(a => a.srNo === i && st().srs[i].demandId === T('K104').demandId))!;
  const nos = ['AR-Y1', 'AR-Y2', 'AR-Y3'], one = list(st().ars).find(a => a.srNo === sr)!, who = T('K104').ownerId!;
  for (const x of nos) st().ars[x] = { ...structuredClone(one), no: x };
  T('K104').arNos = nos.slice();
  go(who, 'task.left', { taskId: 'K104' }, { left: 2, arDone: nos.slice(0, 2) });
  const row = () => CB.q.demand(T('K104').demandId)!.tree.srs.find(r => r.no === sr)!.ars.filter(a => nos.includes(a.no)).map(a => a.tasks[0].stateText);
  eq([row(), T('K104').state], [['已完成', '已完成', '开发中'], '进行中']);
  no('还有 1 张 AR 未标为完成', who, 'task.finish', { taskId: 'K104' });
  go('dlb', 'task.split', { taskId: 'K104' }, v => ({ rows: v.rows, reason: '分给两人' }));
  ok(list(st().tasks).filter(k => k.splitFrom === 'K104').every(k => k.arNos.length === 3 && !k.arDone));
  fresh();
  T('K104').arNos = nos.slice();
  go(who, 'task.finish', { taskId: 'K104' }, { allDone: true });
  eq(T('K104').state, '已完成');
});

t('P39 已合入、封版后没登记上车：待确认上车；那一班已经发布的：待重新安排，各处一个说法', () => {
  fresh();
  const seal = C().shift['am-9.3'].seal;
  CB.store.advanceTo(seal);
  has(S().fit('T5').text, '预计按期');
  CB.store.advanceTo(C().cal.next(seal));
  eq([S().fit('T5').word, S().why('T5'), S().step('T5').word], ['待确认上车', '待确认上车', '待确认上车']);
  CB.store.advanceTo(C().shift['am-9.3'].release);
  go('dm', 'shift.release', { shiftId: 'am-9.3' });
  const left = '计划班次已发布，待重新安排';
  eq(S().step('T5').word, left);
  eq([S().fit('T5').word, S().why('T5')], ['预计延期', CB.sp('未随 9.3 上车')]);
  const { groups } = CB.q.shift('am-9.3')!;
  ok(groups.find(g => g.key === 'missed')!.items.some(i => i.id === 'T5') && !groups.some(g => g.key === 'merged'));
  ok(CB.sealTodo(C()).some(q => q.id === 'replan:am-9.3'));
});
noBadText();
