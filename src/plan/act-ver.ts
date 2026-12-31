// 部件版本自己的事：登记、核实、确认身份、更正、合并、解除、删除，和一列火车整年的版本一次配好。
// 版本是全看板共用的，更正、合并、确认身份要 4 级；登记和核实归 SE 或 3 级以上。
import * as B from './base.ts';
import { fill, flag, id, list, must, obj, text, word, type In } from './fields.ts';
import { def } from './registry.ts';
import type { Calc } from './calc.ts';
import type { Say } from './say.ts';
import { DRAFT_END, pull as P, readNo, source as X, ver, type Read, type VerSaid } from './source.ts';
import { act, mgrs } from './act.ts';
import { SEER, verUse } from './act-import.ts';
import { fillVer, oddTasks, putNo, settleDiffs, settleTasks, verPicks } from './act-version.ts';
import type { Day, FieldError, Id, Link, Run, Shift, State, Target, Version } from './types.ts';

type Err = FieldError | null;
const partsPage = (componentId?: Id | null, q = ''): Link => ({ page: 'version', params: { tab: 'parts', ...(componentId ? { comp: componentId } : {}), ...(q ? { q } : {}) } });
const compName = (s: State, i: Id | null | undefined): string => B.pick(s.components, i)?.name ?? '部件';
const V1 = { versionId: must(id('versions')) };

/* ---------- 登记 ---------- */
const ROW = {
  componentId: id('components'),
  /** 贴进来的部件名，认不出是哪个部件时照它提示 */
  comp: text(200),
  no: text(300),
  /** 和已登记的只差写法：就是它，或者是另一个 */
  same: flag, apart: flag
};
export type VerRow = In<typeof ROW>;
/** 新登记、已登记过、恢复备选、要人确认、和前面重复、填错了、空行 */
export type RowState = '新增' | '已登记' | '恢复' | '待确认' | '重复' | '有误' | '空';
export interface RowSay { state: RowState; no: string; text: string; versionId: Id | null; like: { id: Id; no: string } | null; componentId: Id | null }

/** 贴的部件名是哪个部件。同名的要人选 */
const compBy = (s: State, name: string): { id: Id | null; why: string } => {
  const key = name.trim(), all = B.list(s.components).filter(k => k.name === key || (k.project && `${k.name}（${k.project}）` === key));
  return all.length === 1 ? { id: all[0].id, why: '' }
    : { id: null, why: all.length ? `有 ${all.length} 个名为“${key}”的部件，请选择` : key ? `部件清单中没有“${key}”，请选择部件` : '请选择部件' };
};
/** 把贴进来的一段变成一行一个版本：“部件 制表符 版本号”两列的，或者每行一个版本号。开头写着部件名的，认出是哪个部件 */
export const pasteVers = (s: State, pasted: string, componentId: Id | null = null): VerRow[] => pasted.split(/\r\n|\r|\n/).flatMap((line): VerRow[] => {
  const cells = line.split('\t').map(t => t.trim());
  if (!cells.some(Boolean) || /^(部件|部件名称?)$/.test(cells[0]) && /版本/.test(cells[1] ?? '')) return [];
  if (cells.length > 1 && cells[0] && cells[1]) return [{ componentId: compBy(s, cells[0]).id, comp: cells[0], no: cells[1] }];
  const no = cells.find(Boolean)!;
  if (componentId) return [{ componentId, no }];
  const own = B.list(s.components).filter(k => no.length > k.name.length && no.toLowerCase().startsWith(k.name.toLowerCase()) && /^[\s:：_-]/.test(no.slice(k.name.length))).sort(B.by(k => k.name.length, true));
  return [{ componentId: own.length && own.filter(k => k.name === own[0].name).length === 1 ? own[0].id : null, no }];
});
export const verRows = (s: State, rows: readonly VerRow[]): RowSay[] => {
  const seen = new Map<string, number>();
  return rows.map((r, i): RowSay => {
    const at = r.componentId || compBy(s, r.comp || '').id, say = (state: RowState, no: string, words: string, more: Partial<RowSay> = {}): RowSay => (
      { state, no, text: words, versionId: null, like: null, componentId: at, ...more });
    if (!(r.no || '').trim()) return say('空', '', '');
    if (!at) return say('有误', r.no!.trim(), compBy(s, r.comp || '').why);
    const got = readNo(s, at, r);
    if (got.no.endsWith(DRAFT_END) && !got.to) return say('有误', got.no, '请填写正式版本号。未定号的规划在选择班次版本时新建');
    const key = `${at}|${got.to?.id ?? got.no}`, first = seen.get(key);
    if (!got.bad || got.like) {
      if (first !== undefined) return say('重复', got.no, `与第 ${first + 1} 行重复，只登记一次`);
      seen.set(key, i);
    }
    if (got.like) return say('待确认', got.no, got.bad, { like: { id: got.like.id, no: got.like.no } });
    if (got.bad) return say('有误', got.no, got.bad);
    if (got.to) return say(got.to.off ? '恢复' : '已登记', got.no, got.to.off ? '曾移出备选，登记后恢复' : got.note || '已登记，不重复新增', { versionId: got.to.id });
    return say('新增', got.no, '');
  });
};
const doable = (r: RowSay) => ['新增', '已登记', '恢复'].includes(r.state);
export const verAdd = def('ver.add', {
  ...SEER,
  in: { rows: fill(list(obj(ROW), 500), '请填写版本号'), /** 从哪个部件点进来的 */ componentId: id('components') },
  name: '登记版本',
  form: (c, p) => ({
    title: '登记版本',
    now: ['登记后即可用于班次和分工。DevOps 核实在保存后进行，不影响使用'],
    vals: { rows: p.rows?.length ? p.rows : [{ componentId: p.componentId || null, no: '' }] },
    opts: { components: B.list(c.s.components).map(k => ({ id: k.id, name: k.name, project: k.project })) }
  }),
  check: (c, p) => {
    const rows = verRows(c.s, p.rows || []), used = rows.filter(r => r.state !== '空');
    return {
      errors: used.some(doable) ? [] : used.length
        ? rows.flatMap((r, i): Err[] => (['有误', '待确认'].includes(r.state) ? [{ field: `rows.${i}.no`, text: `第 ${i + 1} 行：${r.text}` }] : [])).slice(0, 20)
        : [{ field: 'rows', text: '请填写版本号' }]
    };
  },
  extra: (c, p) => ({ rows: verRows(c.s, p.rows || []) }),
  run: x => {
    const rows = verRows(x.s, x.p.rows), made: Id[] = [], back: Id[] = [], by = new Map<Id, string[]>();
    for (const r of rows.filter(doable)) {
      const at = r.versionId ?? ver.put(x, { componentId: r.componentId!, no: r.no }, '手填');
      if (r.state === '恢复') {
        delete x.s.versions[at].off;
        back.push(at);
      }
      if (r.state === '新增') made.push(at);
      if (r.state !== '已登记') B.ensure(by, r.componentId!, () => []).push(x.s.versions[at].no);
    }
    const had = rows.filter(r => r.state === '已登记' || r.state === '重复').length, bad = x.p.rows.filter((_, i) => ['有误', '待确认'].includes(rows[i].state));
    x.toCheck = B.uniq([...made, ...rows.flatMap(r => (r.versionId && doable(r) ? r.versionId : []))]);
    x.newId = x.toCheck[0];
    x.title = made.length || back.length ? `已登记 ${made.length + back.length} 个版本` : '版本均已登记，无需新增';
    for (const [componentId, nos] of by) {
      x.line(`${compName(x.s, componentId)}：${nos.slice(0, 6).join('、')}${nos.length > 6 ? ` 等 ${nos.length} 个` : ''}`);
      x.log('comp', componentId, `登记版本：${nos.join('、')}`);
    }
    if (back.length) x.line(`其中 ${back.length} 个曾移出备选，已恢复`, 3);
    if (had) x.line(`${had} 个版本已登记过，未重复新增`, 4);
    if (bad.length) {
      x.tone = 'warn';
      x.line(`${bad.length} 个版本未登记，待改正`, 2);
      x.act = { label: `继续改正 ${bad.length} 个`, to: { type: 'ver.add', payload: { rows: bad } } };
    }
    x.link = partsPage(by.size === 1 ? [...by.keys()][0] : null);
  }
});

/* ---------- 核实、确认身份 ---------- */
/** 这次核实有没有带来新的结论。没有就不留记录 */
const news = (one: Version, said: VerSaid, today: Day): boolean => (
  'hit' in said ? one.seen?.on !== today || one.seen.no !== said.hit.no || !!one.miss || (!!said.hit.id && !one.srcId)
    : one.miss?.why !== said.why || one.miss.on !== today || JSON.stringify(one.miss.list ?? []) !== JSON.stringify(said.list ?? [])
);
const saidOf = (s: State, pullId: string | null | undefined) => {
  const q = P.get(pullId);
  return q?.kind === '核实' ? (q.args.versionIds ?? []).flatMap(i => {
    const said = X.verSaid(s, q, i);
    return said ? [{ one: s.versions[i], said }] : [];
  }) : null;
};
export const verCheck = def('ver.check', {
  ...SEER,
  in: { pullId: text(200) },
  name: '核实版本',
  quiet: true,
  gate: () => X.barred('ver.check'),
  check: (c, p) => {
    const l = saidOf(c.s, p.pullId);
    return { errors: [!l ? { field: 'pullId', text: '请先从 DevOps 核实' } : !l.length ? { field: 'pullId', text: '本次未取得核实结果，请稍后重试' } : null] };
  },
  run: x => {
    const l = saidOf(x.s, x.p.pullId)!, hit = l.filter(r => 'hit' in r.said), ask = l.filter(r => 'why' in r.said && r.said.list), lost = l.filter(r => 'why' in r.said && ['没连上', '没权限'].includes(r.said.why));
    for (const { one, said } of l) {
      if (!news(one, said, x.today)) continue;
      if ('hit' in said) {
        one.seen = { no: said.hit.no, on: x.today, by: x.by };
        delete one.miss;
        if (said.hit.id) one.srcId ||= said.hit.id;
      } else one.miss = { why: said.why, on: x.today, by: x.by, ...(said.list ? { list: said.list } : {}) };
    }
    const rest = l.length - hit.length - ask.length - lost.length;
    x.title = l.length === 1 ? x.S.sp(`${x.S.version(l[0].one.id)}：${X.verSay(x.s, x.S, l[0].one, false).word}`) : `已核实 ${l.length} 个版本，${hit.length} 个与 DevOps 匹配`;
    x.tone = hit.length === l.length ? 'ok' : ask.length ? 'warn' : 'idle';
    if (l.length === 1) x.line(X.verSay(x.s, x.S, l[0].one, false).text);
    else {
      if (ask.length) x.line(`${ask.length} 个待确认：${ask.slice(0, 3).map(r => x.S.version(r.one.id)).join('、')}`, 1);
      if (rest) x.line(`${rest} 个暂未匹配，已登记的版本仍可使用`, 2);
      if (lost.length) x.line(`${lost.length} 个未能查询，可稍后重试`, 3);
    }
    x.link = partsPage(l.length === 1 ? l[0].one.componentId : null);
  }
});
/** 一个版本牵涉哪些：更正、合并、确认身份之前先列出来 */
export const verReach = (c: Calc, S: Say, versionId: Id) => {
  const s = c.s, shifts = ver.shifts(s, versionId).sort(B.by(k => c.shift[k.id].release)), docs = [...B.list(s.srs), ...B.list(s.ars)].filter(r => r.versionId === versionId),
    tasks = B.list(s.tasks).filter(t => t.versionId === versionId && t.state !== '已取消'), trains = B.uniq(shifts.map(k => k.trainId)),
    left = B.list(s.shifts).flatMap(k => Object.values(k.outs || {}).filter(o => s.versions[versionId].no === o.verText)).length;
  return {
    shifts, tasks, docs, trains, left,
    say: {
      shifts: shifts.map(k => ({ id: k.id, name: S.shift(k.id), text: S.sp(`${S.date(c.shift[k.id].release)}发布${k.released ? '，已发布，保留发布时的版本号' : ''}`) })),
      tasks: tasks.map(t => ({ id: t.id, name: S.taskFull(t.id), text: S.sp(`${S.who(t)}，${S.taskState(t).word}`) })),
      docs: docs.map(r => ({ no: r.no, name: r.name, text: r.verText })),
      trains: trains.map(i => s.trains[i].name),
      left
    }
  };
};
/** 改的是共用的记录：告诉别的火车的管理人 */
const tellOthers = (x: Run, trains: readonly Id[], what: string, link: Link) => {
  // 管理员哪列火车都办得了，可他改了，火车自己的管理人一样要知道
  const on = trains.filter(i => !mgrs(x.s, [i]).includes(x.me!.id));
  if (!on.length) return;
  const to = mgrs(x.s, on);
  x.tell(to, `${what}，涉及${on.map(i => x.s.trains[i].name).join('、')}`, link);
  if (to.length) x.line(`已通知${x.S.people(to)}`, 5);
};
/** 改之前的写法记下来，以后旧表格还能认；发布过的班次留住发布时的原文 */
const remember = (x: Run, one: Version) => {
  (one.was ||= []).push({ no: one.no, on: x.today, by: x.by, ...(x.reason ? { reason: x.reason } : {}), ...(one.srcId ? { srcId: one.srcId } : {}) });
  for (const k of ver.shifts(x.s, one.id)) if (k.released) (k.released.nos ||= {})[one.componentId] ??= one.no;
};
const list1 = (one: Version) => one.miss?.list ?? [];
const pickKey = (r: { id: string | null; no: string }) => `${r.id ?? ''}|${r.no}`;
export const verMatch = def('ver.match', {
  in: { ...V1, /** 选的是哪一个：平台标识|名称 */ key: text(500) },
  name: '确认 DevOps 版本',
  need: 4,
  gate: (c, p) => {
    const { miss } = c.s.versions[p.versionId];
    return miss?.why === '重复' ? '看板中已有对应同一 DevOps 版本的记录，请合并' : list1(c.s.versions[p.versionId]).length ? null : '暂无待确认的 DevOps 版本，请先核实';
  },
  form: (c, p, S) => {
    const one = c.s.versions[p.versionId], l = list1(one);
    return {
      title: `确认 DevOps 版本：${S.version(one.id)}`,
      now: [X.verSay(c.s, S, one, false).text, one.seen ? `上次于 ${S.date(one.seen.on)}匹配到 ${one.seen.no}` : null],
      vals: { versionId: one.id, key: p.key ?? (l.length === 1 ? pickKey(l[0]) : null) },
      opts: { rows: l.map(r => ({ key: pickKey(r), no: r.no, id: r.id ?? '', same: r.no === one.no })), reach: verReach(c, S, one.id).say }
    };
  },
  check: (c, p) => {
    const one = c.s.versions[p.versionId], to = list1(one).find(r => pickKey(r) === p.key), twin = to && to.no !== one.no ? ver.find(c.s, { componentId: one.componentId, no: to.no }).hit : null,
      own = to?.id ? B.list(c.s.versions).find(v => v.id !== one.id && v.componentId === one.componentId && !v.into && v.srcId === to.id) : null;
    return { errors: [!to ? { field: 'key', text: '请选择对应的 DevOps 版本' } : own ? { field: 'key', text: `看板中的 ${own.no} 已关联该版本，请合并两个版本` } : twin && twin.id !== one.id ? { field: 'key', text: `看板中已登记 ${twin.no}，请合并两个版本` } : null] };
  },
  run: x => {
    const one = x.s.versions[x.p.versionId], to = list1(one).find(r => pickKey(r) === x.p.key)!, was = one.no, { trains, shifts } = verReach(x.c, x.S, one.id);
    if (to.no !== one.no || (one.srcId && one.srcId !== to.id)) remember(x, one);
    one.no = to.no;
    if (to.id) one.srcId = to.id;
    // 人重新确认过，以前的解除就不再挡着它
    one.cut = one.cut?.filter(i => to.id && i !== to.id);
    one.cutNos = one.cutNos?.filter(i => i !== to.no);
    if (!one.cut?.length) delete one.cut;
    if (!one.cutNos?.length) delete one.cutNos;
    one.seen = { no: to.no, on: x.today, by: x.by };
    delete one.miss;
    x.title = was === to.no ? `已关联 DevOps 版本：${x.S.sp(B.verName(compName(x.s, one.componentId), to.no))}` : `已同步版本名称：${was} → ${to.no}`;
    x.line('班次、任务、人员和合入登记均不变');
    if (was !== to.no && shifts.length) x.line(`${shifts.length} 个班次显示新名称，已发布的班次保留发布时的版本号`, 3);
    x.link = partsPage(one.componentId, to.no);
    x.log('comp', one.componentId, was === to.no ? `关联 DevOps 版本：${to.no}` : `版本名称由 ${was} 同步为 ${to.no}`);
    if (was !== to.no) tellOthers(x, trains, `部件版本 ${B.verName(compName(x.s, one.componentId), was)} 已按 DevOps 更名为 ${to.no}`, x.link);
  }
});
export const verUnlink = def('ver.unlink', {
  in: V1,
  name: '解除 DevOps 关联',
  need: 4,
  gate: (c, p) => (c.s.versions[p.versionId].srcId || c.s.versions[p.versionId].seen ? null : '该版本尚未关联 DevOps'),
  form: (c, p, S) => ({
    title: `解除 DevOps 关联：${S.version(p.versionId)}`,
    now: ['版本、班次、单据、任务和合入登记均保留。解除后不再自动关联到原来的 DevOps 版本，可重新核实后人工确认'],
    vals: { versionId: p.versionId, reason: '' },
    opts: { reach: verReach(c, S, p.versionId).say }
  }),
  check: () => ({ needReason: '请填写解除原因' }),
  run: x => {
    const one = x.s.versions[x.p.versionId], { trains } = verReach(x.c, x.S, one.id);
    (one.was ||= []).push({ no: one.no, on: x.today, by: x.by, reason: x.reason, ...(one.srcId ? { srcId: one.srcId } : {}) });
    if (one.srcId) one.cut = B.uniq([...one.cut ?? [], one.srcId]);
    else one.cutNos = B.uniq([...one.cutNos ?? [], one.no]);
    one.srcId = null;
    delete one.seen;
    one.miss = { why: '已解除', on: x.today, by: x.by };
    x.title = `已解除 DevOps 关联：${x.S.version(one.id)}`;
    x.line('已有班次、单据和任务不变');
    x.link = partsPage(one.componentId, one.no);
    x.log('comp', one.componentId, `解除 DevOps 关联：${one.no}`);
    tellOthers(x, trains, `部件版本 ${x.S.version(one.id)}已解除 DevOps 关联`, x.link);
  }
});

/* ---------- 更正、合并、删除 ---------- */
/** 用着这个版本、还没上车的目标里，登记过合入或者开始测过的：交付内容变了，这些要重新核实 */
const proofs = (c: Calc, versionId: Id): Target[] => B.uniq(verTasks(c, versionId).flatMap(t => t.serves)).flatMap(i => {
  const t = c.s.targets[i];
  return t && c.live(t) && (t.merged || verTasks(c, versionId).some(k => k.serves.includes(i) && k.phase === '测试' && k.startedOn)) ? [t] : [];
});
const verTasks = (c: Calc, versionId: Id) => B.list(c.s.tasks).filter(t => t.versionId === versionId && t.state !== '已取消');
const SAME = word('只改写法', '内容有变', '待核实');
export const verFix = def('ver.fix', {
  in: { ...V1, no: text(300), /** 实际交付的内容变没变 */ same: SAME, apart: flag },
  name: '更正版本号',
  need: 4,
  gate: (c, p) => {
    const one = c.s.versions[p.versionId];
    return one.into ? '该版本已合并，请在保留的版本中更正' : one.draft ? '该版本尚未定号，请确定正式版本' : null;
  },
  form: (c, p, S) => {
    const one = c.s.versions[p.versionId], on = proofs(c, one.id);
    return {
      title: `更正版本号：${S.version(one.id)}`,
      now: ['更正的是全看板共用的版本。只有某一班选错时，请在该班次中更换'],
      vals: { versionId: one.id, no: p.no ?? one.no, same: p.same ?? (on.length ? null : '只改写法' as const), apart: !!p.apart, reason: '' },
      opts: { was: one.no, linked: !!one.srcId || !!one.seen, reach: verReach(c, S, one.id).say, proofs: on.map(t => ({ id: t.id, name: S.target(t.id), text: S.mergeWord(t.id) })) }
    };
  },
  check: (c, p) => {
    const one = c.s.versions[p.versionId], got = readNo(c.s, one.componentId, { no: p.no, apart: p.apart }), twin = got.to && got.to.id !== one.id ? got.to : got.like && got.like.id !== one.id ? got.like : null;
    return {
      errors: [
        !got.no ? { field: 'no', text: '请填写正确的版本号' }
          : got.no === one.no ? { field: 'no', text: '与当前版本号相同，无需更正' }
          : got.no.endsWith(DRAFT_END) ? { field: 'no', text: '请填写正式版本号' }
          : twin ? { field: 'no', text: got.to ? `看板中已登记 ${twin.no}，请将两个版本合并` : `看板中已有相近版本 ${twin.no}。如为同一版本请合并，否则请确认是另一个版本` }
          : got.bad && !got.like ? { field: 'no', text: got.bad }
          : null,
        !p.same && proofs(c, one.id).length ? { field: 'same', text: '请选择实际交付的内容是否改变' } : null
      ],
      needReason: '请填写更正原因',
      warnings: [one.srcId || one.seen ? '更正后需重新核实 DevOps 版本' : null]
    };
  },
  extra: (c, p) => {
    const one = c.s.versions[p.versionId], got = readNo(c.s, one.componentId, { no: p.no, apart: p.apart }), twin = got.to ?? got.like;
    return { merge: twin && twin.id !== one.id ? { id: twin.id, no: twin.no, like: !got.to } : null, full: got.no };
  },
  run: x => {
    const one = x.s.versions[x.p.versionId], was = one.no, { no } = readNo(x.s, one.componentId, { no: x.p.no, apart: x.p.apart }), { trains, shifts, tasks, docs } = verReach(x.c, x.S, one.id);
    const on = x.p.same && x.p.same !== '只改写法' ? proofs(x.c, one.id).map(t => x.s.targets[t.id]) : [];
    remember(x, one);
    one.no = no;
    // 原来匹配的是旧号，新的要重新核实
    if (one.srcId) one.cut = B.uniq([...one.cut ?? [], one.srcId]);
    one.srcId = null;
    delete one.seen;
    delete one.miss;
    for (const t of on) {
      if (t.plan) t.recheck = { from: t.plan, on: x.today, by: x.by, ver: was };
      if (t.merged) x.log('target', t.id, `部件版本由 ${was} 更正为 ${no}，${x.p.same === '待核实' ? '是否为同一份代码待核实' : '交付内容已改变'}，合入须重新登记`, { demandId: x.c.demandOf(t.id).id });
      t.merged = null;
    }
    x.toCheck = [one.id];
    x.title = `已更正版本号：${was} → ${no}`;
    const used = [shifts.length && `${shifts.length} 个班次`, tasks.length && `${tasks.length} 项任务`].filter(Boolean).join('、');
    x.line(used ? `${used}随之更新` : docs.length ? '' : '目前没有班次、任务和单据使用');
    if (docs.length) x.line(`${docs.length} 条单据仍关联此版本`, 8);
    if (on.length) x.line(`${on.length} 个交付目标须重新登记合入并核实测试：${x.S.join(on.map(t => x.S.target(t.id)), 3)}`, 1);
    else if (shifts.length) x.line('合入登记和测试记录继续有效', 3);
    if (shifts.some(k => k.released)) x.line('已发布的班次保留发布时的版本号', 4);
    if (docs.some(r => r.verText !== no)) x.line('单据上的版本号以 DevOps 为准，未改写', 9);
    x.link = partsPage(one.componentId, no);
    x.log('comp', one.componentId, `版本号由 ${was} 更正为 ${no}`);
    tellOthers(x, trains, `部件版本 ${B.verName(compName(x.s, one.componentId), was)} 已更正为 ${no}，原因：${x.reason}`, x.link);
  }
});
/** 两个能不能合成一个 */
const mergeWhy = (from: Version, to: Version | undefined): string => (
  !to ? '请选择保留的版本'
    : to.id === from.id ? '请选择另一个版本'
    : to.componentId !== from.componentId ? '只能合并同一部件的版本'
    : to.into ? '所选版本已合并到其他版本，请重新选择'
    : to.draft ? '请选择已定号的版本'
    : from.srcId && to.srcId && from.srcId !== to.srcId ? `${from.no} 与 ${to.no} 对应 DevOps 中的两个版本，不能合并`
    : ''
);
export const verMerge = def('ver.merge', {
  in: { ...V1, toId: fill(id('versions'), '请选择保留的版本') },
  name: '合并重复版本',
  need: 4,
  gate: (c, p) => {
    const one = c.s.versions[p.versionId];
    return one.into ? '该版本已合并' : one.draft ? '该版本尚未定号，请确定正式版本' : null;
  },
  form: (c, p, S) => {
    const one = c.s.versions[p.versionId], alike = ver.find(c.s, { componentId: one.componentId, no: one.no }).like,
      twin = one.miss?.why === '重复' ? one.miss.list![0].no : null,
      l = B.list(c.s.versions).filter(v => !mergeWhy(one, v)), toId = p.toId ?? l.find(v => v.no === twin)?.id ?? (alike && alike.id !== one.id ? alike.id : null),
      a = verReach(c, S, one.id), b = toId ? verReach(c, S, toId) : null, both = b ? B.uniq([...a.docs, ...b.docs].map(r => r.no)).length : 0;
    return {
      title: `合并重复版本：${S.version(one.id)}`,
      now: ['仅合并同一部件的同一个实际版本。合并后，原记录移出备选并保留去向；同名的需求和任务不会合并'],
      vals: { versionId: one.id, toId, reason: '' },
      opts: {
        rows: l.sort((x, y) => B.verDesc(x.no, y.no)).map(v => ({ id: v.id, no: v.no, text: X.verSay(c.s, S, v, false).word, use: verUse(c, v.id).text || '未使用' })),
        from: { no: one.no, linked: !!one.srcId, ...a.say }, to: b && { no: c.s.versions[toId!].no, linked: !!c.s.versions[toId!].srcId, ...b.say },
        /** 同一部件里标识不同、不能合并的有几个：说清为什么不在上面 */
        apart: one.srcId ? B.list(c.s.versions).filter(v => v.id !== one.id && v.componentId === one.componentId && !v.into && !v.draft && v.srcId && v.srcId !== one.srcId).length : 0,
        /** 合起来：需求按编号只算一次 */
        docs: both,
        demands: b ? B.uniq([...a.docs, ...b.docs].flatMap(r => B.pick(c.s.srs, 'srNo' in r ? r.srNo : r.no)?.demandId || [])).length : 0
      }
    };
  },
  check: (c, p) => {
    const why = mergeWhy(c.s.versions[p.versionId], B.pick(c.s.versions, p.toId));
    return { errors: [why ? { field: 'toId', text: why } : null], needReason: '请填写合并原因' };
  },
  run: x => {
    const { s } = x, one = s.versions[x.p.versionId], to = s.versions[x.p.toId], { trains, shifts, tasks, docs } = verReach(x.c, x.S, one.id);
    remember(x, one);
    for (const k of shifts) for (const m of s.shifts[k.id].maps) if (m.versionId === one.id) m.versionId = to.id;
    for (const t of B.list(s.tasks)) if (t.versionId === one.id) t.versionId = to.id;
    for (const r of [...B.list(s.srs), ...B.list(s.ars)]) {
      if (r.versionId === one.id) r.versionId = to.id;
      for (const h of r.hits) if (h.how === '版本' && h.versionId === one.id) h.versionId = to.id;
    }
    for (const d of B.list(s.diffs)) if (d.versionId === one.id) d.versionId = to.id;
    // 可靠的匹配留在保留的那一条上
    to.srcId ||= one.srcId;
    if (!to.seen && one.seen?.no === to.no) to.seen = one.seen;
    if (to.miss?.why === '重复') delete to.miss;
    delete to.off;
    Object.assign(one, { into: to.id, off: { by: x.by, on: x.today } });
    delete one.miss;
    x.toCheck = [to.id];
    x.title = `已合并版本：${one.no} → ${to.no}`;
    x.line([shifts.length && `${shifts.length} 个班次`, tasks.length && `${tasks.length} 项任务`, docs.length && `${docs.length} 条单据`].filter(Boolean).join('、') ? `${[shifts.length && `${shifts.length} 个班次`, tasks.length && `${tasks.length} 项任务`, docs.length && `${docs.length} 条单据`].filter(Boolean).join('、')}改为使用 ${to.no}` : '原记录没有班次、任务和单据使用');
    x.line('需求、任务、投入和合入登记均不变', 3);
    if (shifts.some(k => k.released)) x.line('已发布的班次保留发布时的版本号', 4);
    x.link = partsPage(to.componentId, to.no);
    x.log('comp', to.componentId, `合并版本：${one.no} 并入 ${to.no}`);
    tellOthers(x, trains, `部件版本 ${B.verName(compName(s, one.componentId), one.no)} 已合并到 ${to.no}，原因：${x.reason}`, x.link);
    x.after((_c, S) => {
      for (const k of shifts) if (!k.released) settleDiffs(x, s.shifts[k.id], S);
    });
  }
});
/** 从没用过的才能删 */
const everUsed = (c: Calc, one: Version): string => {
  const { s } = c, use = verUse(c, one.id).text;
  if (use) return `该版本用于${use}，不能删除，可移出备选`;
  const past = B.list(s.tasks).some(t => t.versionId === one.id) || B.list(s.diffs).some(d => d.versionId === one.id) || B.list(s.versions).some(v => v.into === one.id)
    || [...B.list(s.srs), ...B.list(s.ars)].some(r => r.hits.some(h => h.how === '版本' && h.versionId === one.id));
  return past || one.used || one.into || one.was?.length ? '该版本有历史记录，不能删除，可移出备选' : '';
};
export const verRemove = def('ver.remove', {
  ...SEER,
  in: V1,
  name: '删除登记',
  gate: (c, p) => everUsed(c, c.s.versions[p.versionId]),
  form: (c, p, S) => ({ title: `删除登记：${S.version(p.versionId)}`, now: ['仅删除从未使用的错误登记，删除后不可恢复'], vals: { versionId: p.versionId } }),
  run: x => {
    const one = x.s.versions[x.p.versionId];
    delete x.s.versions[one.id];
    x.title = `已删除登记：${B.verName(compName(x.s, one.componentId), one.no)}`;
    x.link = partsPage(one.componentId);
    x.log('comp', one.componentId, `删除版本登记：${one.no}`);
  }
});

/* ---------- 一列火车的班次，一次配好版本 ---------- */
const CELL = {
  shiftId: must(id('shifts')), componentId: must(id('components')),
  no: text(300), versionId: id('versions'),
  /** 填的时候这一格原来是哪个版本；提交时已经不是它，就是同事改过了 */
  was: text(200),
  clear: flag,
  /** 这一班原来不带这个部件，加上 */
  add: flag,
  same: flag, apart: flag
};
type Cell = In<typeof CELL>;
/** 从 Excel、WPS 或多行文本贴进来的一块，落到哪几格。first 行有部件名就按名字对列，第一列都是班次号就按号对行；没有就从 at 那一格往右往下填。空白的不动 */
export const pasteGrid = (
  pasted: string, rows: readonly { id: Id; no: string }[], comps: readonly { id: Id; name: string; project?: string }[], at = { row: 0, col: 0 }
): { cells: { shiftId: Id; componentId: Id; no: string }[]; odd: string[] } => {
  const lines = pasted.replace(/(\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).map(l => l.split('\t').map(t => t.trim())), odd: string[] = [], cells = new Map<string, { shiftId: Id; componentId: Id; no: string }>();
  const named = (t: string) => comps.filter(k => k.name === t || (k.project && `${k.name}（${k.project}）` === t)), head = lines[0]?.some(t => named(t).length) ? lines[0] : null;
  const body = head ? lines.slice(1) : lines, byNo = (t: string) => rows.filter(r => r.no === t);
  // 第一列是班次号：有表头时除了表头都是行名，没有表头时要整列都认得出、而且不止一列
  const keyed = head ? !named(head[0]).length : body.length > 0 && body.every(l => l.length > 1 && byNo(l[0]).length === 1);
  const cols = (head ?? body.reduce<string[]>((w, l) => (l.length > w.length ? l : w), [])).map((t, i): Id | null => {
    if (keyed && !i) return null;
    if (!head) return comps[at.col + i - (keyed ? 1 : 0)]?.id ?? null;
    const l = named(t);
    if (t && l.length !== 1) odd.push(l.length ? `第 ${i + 1} 列有 ${l.length} 个名为“${t}”的部件，请写明所属项目` : /发布|日期|班次/.test(t) ? '' : `第 ${i + 1} 列的“${t}”不在本次配置的部件中，未填入`);
    return l.length === 1 ? l[0].id : null;
  });
  if (!head) {
    const over = body.reduce((n, l) => Math.max(n, l.length), 0) - (keyed ? 1 : 0) - (comps.length - at.col);
    if (over > 0) odd.push(`粘贴的内容多出 ${over} 列，未填入`);
  }
  let lost = 0;
  body.forEach((l, i) => {
    if (!l.some(Boolean)) return;
    const hit = keyed ? byNo(l[0]) : [rows[at.row + i]].filter(Boolean);
    if (keyed && hit.length !== 1) return void odd.push(hit.length ? `有 ${hit.length} 个班次号为 ${l[0]}，请逐格填写` : `第 ${i + (head ? 2 : 1)} 行的班次“${l[0]}”不在本次范围内，未填入`);
    if (!hit.length) return void lost++;
    l.forEach((no, j) => {
      const componentId = cols[j];
      if (!no || !componentId) return;
      const key = `${hit[0].id}|${componentId}`, was = cells.get(key);
      if (was && was.no !== no) odd.push(`${hit[0].no} 的“${comps.find(k => k.id === componentId)!.name}”粘贴了两个不同的版本，以后一个为准`);
      cells.set(key, { shiftId: hit[0].id, componentId, no });
    });
  });
  if (lost) odd.push(`粘贴的内容多出 ${lost} 行，未填入`);
  return { cells: [...cells.values()], odd: B.uniq(odd.filter(Boolean)) };
};
export type CellState = '新增' | '复用' | '清空' | '未变' | '待确认' | '有误';
export interface CellSay { state: CellState; no: string; from: string; text: string; like: { id: Id; no: string } | null; /** 要先答应把部件加到本班 */ add: boolean }
const cellRead = (c: Calc, trainId: Id, cell: Cell): { say: CellSay; read: Read | null } => {
  const { s } = c, k = s.shifts[cell.shiftId], m = k.maps.find(r => r.componentId === cell.componentId), cur = m?.versionId ?? null, from = cur ? s.versions[cur].no : '';
  const out = (state: CellState, no: string, words = '', more: Partial<CellSay> = {}, read: Read | null = null) => ({ say: { state, no, from, text: words, like: null, add: false, ...more }, read });
  if (k.trainId !== trainId) return out('有误', '', '该班次不属于这列火车');
  if (k.released) return out('有误', from, '班次已发布，不能调整部件版本');
  if (cell.was !== undefined && cell.was !== null && cell.was !== (cur ?? '')) return out('待确认', cell.no?.trim() || '', `本格已由他人改为 ${from || '空'}，请核对后重新填写`);
  if (cell.clear) return cur ? out('清空', '') : out('未变', '');
  const read = readNo(s, cell.componentId, cell);
  if (!read.no && !read.bad) return out('未变', from);
  if (read.bad) return out(read.like ? '待确认' : '有误', read.no, read.bad, read.like ? { like: { id: read.like.id, no: read.like.no } } : {});
  if (read.to && read.to.id === cur) return out('未变', read.no);
  if (!m && !cell.add) return out('待确认', read.no, `本班未带${compName(s, cell.componentId)}，请确认是否加到本班`, { add: true });
  const gone = read.to?.miss?.why === '已删除' ? 'DevOps 已删除该版本，仍可用于看板规划' : read.note;
  return out(read.to ? '复用' : '新增', read.no, gone, {}, read);
};
const cellsOf = (c: Calc, p: { trainId: Id; cells?: Cell[] | null }) => (p.cells || []).map(cell => ({ cell, ...cellRead(c, p.trainId, cell) }));
const ready = (r: { say: CellSay }) => ['新增', '复用', '清空'].includes(r.say.state);
/** 照填好的几格，把一班的部件清单改成什么样 */
const mapsWith = (k: Shift, l: { cell: Cell; to: Id | null }[], lead: (componentId: Id) => number | null) => {
  const maps = k.maps.map(m => ({ ...m }));
  for (const { cell, to } of l) {
    const m = maps.find(r => r.componentId === cell.componentId);
    if (m) m.versionId = to;
    else maps.push({ componentId: cell.componentId, versionId: to, lead: lead(cell.componentId) });
  }
  return maps;
};
export const shiftVers = def('shift.vers', {
  in: { trainId: must(id('trains')), cells: fill(list(obj(CELL), 3000), '请填写版本'), /** 还写着旧版本的任务里，要一起改的 */ retask: list(id('tasks'), 3000) },
  name: '批量配置版本',
  need: 4,
  train: (_c, p) => [p.trainId],
  gate: (c, p) => (c.shiftsOf(p.trainId).some(k => !k.released) ? null : '暂无未发布的班次，请先新增班次'),
  form: (c, p, S) => {
    const t = c.s.trains[p.trainId], ks = c.shiftsOf(t.id).filter(k => !k.released), comps = B.uniq([...t.components, ...ks.flatMap(k => k.maps.map(m => m.componentId))]).filter(i => c.s.components[i]);
    return {
      title: `批量配置版本：${t.name}`,
      vals: { trainId: t.id, cells: p.cells || [], retask: p.retask || [] },
      opts: {
        shifts: ks.map(k => ({
          id: k.id, no: k.no, date: S.date(c.shift[k.id].release), release: c.shift[k.id].release, patch: k.kind === '补丁', off: !!k.off,
          maps: Object.fromEntries(k.maps.map(m => [m.componentId, { versionId: m.versionId ?? '', no: m.versionId ? c.s.versions[m.versionId].no : '' }]))
        })),
        comps: comps.map(i => ({ id: i, name: c.s.components[i].name, project: c.s.components[i].project, versions: verPicks(c, i) }))
      },
      note: '只保存已填写的格子。空白表示保持不变，清空需单独选择'
    };
  },
  check: (c, p) => {
    const l = cellsOf(c, p), bad = l.flatMap(({ say }, i): Err[] => (['有误', '待确认'].includes(say.state) ? [{ field: `cells.${i}`, text: say.text }] : []));
    return {
      errors: l.some(ready) ? [] : bad.length ? bad.slice(0, 20) : [{ field: 'cells', text: '尚未填写新的版本' }],
      warnings: l.flatMap(({ say, read }) => (read?.to?.miss?.why === '已删除' ? [`${say.no}：DevOps 已删除该版本，仍可用于看板规划`] : []))
    };
  },
  extra: (c, p, S, r) => {
    const l = cellsOf(c, p), n = (state: CellState) => l.filter(({ say }) => say.state === state), news = new Set(n('新增').map(({ cell, say }) => `${cell.componentId}|${say.no}`));
    const ids = B.uniq(l.filter(ready).map(({ cell }) => cell.shiftId));
    return {
      cells: l.map(({ say }) => say),
      sum: { add: news.size, reuse: new Set(n('复用').map(({ read }) => read!.to!.id)).size, set: n('新增').length + n('复用').length, clear: n('清空').length, left: n('待确认').length + n('有误').length, shifts: ids.length },
      odd: r ? B.uniq(ids).flatMap(i => oddTasks(c, S, i, r.x.s.shifts[i].maps).map(t => ({ ...t, shift: S.shift(i, 'short') }))) : []
    };
  },
  run: x => {
    const l = cellsOf(x.c, x.p).filter(ready), left = cellsOf(x.c, x.p).filter(({ say }) => ['有误', '待确认'].includes(say.state)).map(({ cell }) => cell), before = new Set(Object.keys(x.s.versions)), t = x.s.trains[x.p.trainId];
    const by = new Map<Id, { cell: Cell; to: Id | null }[]>();
    for (const { cell, say, read } of l) B.ensure(by, cell.shiftId, () => []).push({ cell, to: say.state === '清空' ? null : putNo(x, cell.componentId, read!) });
    let moved = 0;
    const retask = new Set(x.p.retask || []);
    for (const [shiftId, cells] of by) {
      const k = x.s.shifts[shiftId];
      k.maps = mapsWith(k, cells, i => t.parts?.[i]?.lead ?? null);
      fillVer(x, k);
      moved += settleTasks(x, oddTasks(x.c, x.S, k.id, k.maps).filter(q => retask.has(q.id)));
      x.log('shift', k.id, `批量配置部件版本：${cells.map(({ cell, to }) => `${compName(x.s, cell.componentId)} ${to ? x.s.versions[to].no : '清空'}`).join('、')}`);
    }
    x.after((_c, S) => {
      for (const i of by.keys()) settleDiffs(x, x.s.shifts[i], S);
    });
    const fresh = Object.keys(x.s.versions).filter(i => !before.has(i) && !x.s.versions[i].draft), clear = l.filter(({ say }) => say.state === '清空').length;
    x.toCheck = B.uniq([...by.values()].flat().flatMap(r => (r.to && !x.s.versions[r.to].draft ? r.to : [])));
    x.title = `已配置 ${by.size} 个班次的部件版本：${t.name}`;
    // 预览和回执是同一句，不写“已”
    x.line([l.length > clear && `设置 ${l.length - clear} 项${fresh.length ? `，其中新登记 ${fresh.length} 个版本` : ''}`, clear && `清空 ${clear} 项`].filter(Boolean).join('；'));
    if (moved) x.line(`${moved} 项任务的部件版本随之调整，计划和投入不变`, 3);
    x.after((_c, S) => {
      for (const i of B.uniq([...by.values()].flat().flatMap(r => r.to ?? []))) {
        const all = ver.shifts(x.s, i).filter(k => !k.released);
        if (all.length > 1) x.line(S.sp(`${S.version(i)}由 ${all.length} 个班次共用：${S.join(all.map(k => S.shift(k.id, 'short')), 3)}`), 6);
      }
    });
    x.link = { kind: 'train', id: t.id };
    const first = [...by.keys()].find(i => ver.of(x.s.shifts[i], x.s).length);
    if (first && act.can('import.version', { shiftId: first }).ok) x.act = { label: x.S.sp(`按 ${x.S.no(first)}的版本查需求`), to: { type: 'import.version', payload: { shiftId: first, now: true } } };
    // 没存上的留着原来填的，只补交这几项
    if (left.length) {
      x.tone = 'warn';
      x.line(`${left.length} 项未保存，待改正`, 1);
      if (x.act) x.act2 = x.act;
      x.act = { label: `继续改正 ${left.length} 项`, to: { type: 'shift.vers', payload: { trainId: t.id, cells: left } } };
    }
  }
});
