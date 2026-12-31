// 演示用的当前数据：身份、推日子、场景起点、模拟来源的情况。都在内存里。
// 测试、reset-demo 和还没接服务端的网页用。先 start()，再用 store 和 act。
import { act as core, levelOf, simulate } from '../plan/act.ts';
import * as B from '../plan/base.ts';
import { calc } from '../plan/calc.ts';
import { groupsFrom } from '../plan/crew.ts';
import { use, within, type Able, type Ask, type Ctx, type PullStore } from '../plan/ctx.ts';
import { dayOf } from '../plan/report.ts';
import { sayer } from '../plan/say.ts';
import { tick } from '../plan/tick.ts';
import type { Act, Day, FieldError, Id, LogLine, Notice, Past, Person, Receipt, State } from '../plan/types.ts';
import { data } from './data.ts';
import './calendar.ts';
import './seed.ts';
import './source.ts';
import './walk.ts';

const ABLE: Able[] = ['搜部件', '列版本', '看RR', '列SR', '列AR', '按编号看', '按版本查', '核实版本'];
const IDS: [Id, string][] = [
  ['dma', '管理火车 A、火车 B'],
  ['dmb', '共同管理火车 B'],
  ['dmc', '管理火车 C'],
  ['pm1', '提出需求，查看预计交付时间'],
  ['se1', '分工、关联 SR、明确依赖'],
  ['dev3', '同时承担三列火车的任务'],
  ['t1', '执行测试，退回修改'],
  ['dla', '客户端组：接单、分配人员'],
  ['dlb', '兼任 SE，管理云服务组'],
  ['dlc', '管理接入组'],
  ['sel', '分配设计任务'],
  ['tl', '测试一组：接单、分配人员'],
  ['tlb', '管理测试二组'],
  ['dm', '管理原有的三列火车'],
  ['tm', '查看各班次的测试安排'],
  ['dev5', '参与同步接口任务，非负责人'],
  ['adm', '管理人员、权限和接入']
];

let state: State,
  logs: LogLine[] = [],
  notices: Notice[] = [],
  past: Past | undefined,
  pulls: PullStore = new Map(),
  meId = 'dma',
  scene = 's0',
  mode = 'normal',
  modes: string[] = [],
  hush = 0;
const subs = new Set<() => void>();
const done = () => {
  if (!hush) for (const f of [...subs]) f();
};
const ctx: Ctx = {
  get state() { return state; },
  get me() { return store.person(); },
  get logs() { return logs; },
  get notices() { return notices; },
  get past() { return past; },
  get pulls() { return pulls; },
  get platform() {
    const lack = data.sourceModes.find((k) => k.id === mode)?.no || [];
    return { key: mode, able: ABLE.filter((k) => !lack.includes(k)), ask: (what: Able, p: Ask) => data.platform(what, p, mode, modes) };
  },
};
// 场景要把前面的每一步重走一遍，走过的留一份。模拟来源换了就不能用原来的
interface Kept { json: string; pulls: PullStore; mode: string; modes: string[] }
const kept = new WeakMap<object, Map<string, Kept>>();
const seed = () => {
  ({ state, logs, notices } = data.seed());
  past = undefined;
  pulls = new Map();
  mode = 'normal';
  modes = [];
};

export const store = {
  get state() { return state; },
  get mode() { return mode; },
  get modes() { return modes; },
  logs: () => logs,
  notices: () => notices,
  on: (f: () => void) => {
    subs.add(f);
    return () => { subs.delete(f); };
  },
  today: (): Day => state.today,
  person: (): Person => state.people[meId] || state.people.dm,
  me: () => {
    const p = store.person(), homes = groupsFrom(p, state.today);
    return {
      id: p.id,
      name: p.name,
      roles: p.roles.slice(),
      level: levelOf(p, state.roleLevels),
      groupIds: homes,
      group: homes.map((g) => state.groups[g].name).join('、')
    };
  },
  identities: () => IDS.filter(([i]) => state.people[i] && state.people[i].active).map(([id, note]) => ({
    id,
    name: state.people[id].name,
    roles: state.people[id].roles.slice(),
    level: levelOf(state.people[id], state.roleLevels),
    note
  })),
  /** 换成谁，不通知页面 */
  _as: (id: Id) => { meId = id; },
  setMe: (id: Id) => {
    if (!state.people[id] || id === meId) return;
    meId = id;
    done();
  },
  /** 标为已读；不给编号就是我的全部 */
  read: (ids?: Id[]) => {
    const me = store.person().id;
    notices = notices.map((n) => (n.to === me && !n.read && (!ids || ids.includes(n.id)) ? { ...n, read: true } : n));
    done();
  },
  keyDates: (n = 6) => {
    const c = calc(state),
      S = sayer(c),
      m: Record<Day, string[]> = {},
      put = (d: Day | null, t: string) => {
        if (d && d > state.today) (m[d] = m[d] || []).push(t);
      };
    for (const k of B.list(state.shifts).filter((k) => !k.released && state.trains[k.trainId].status !== '归档')) {
      const x = c.shift[k.id], nm = S.shift(k.id, 'short');
      put(x.seal, `${nm} 封版`);
      put(x.testFrom, `${nm} 全量测试`);
      put(x.release, `${nm} 发布`);
    }
    return Object.keys(m).sort().slice(0, n).map((date) => ({ date, label: `${S.date(date)}：${m[date].join('、')}`, labels: m[date] }));
  },
  advanceTo: (to: Day) => {
    if (!B.isDate(to) || to <= state.today) return { days: 0, events: [] as string[] };
    const from = state.today, events: string[] = [];
    let s = state, n = 0;
    while (s.today < to && n++ < 400) {
      const r = tick({ ...s, today: B.addDays(s.today, 1) });
      s = r.state;
      notices = [...notices, ...r.notices];
      events.push(...r.events);
    }
    state = s;
    done();
    return { days: B.daysBetween(from, to), events };
  },
  /** 照任务的起止日期补出今天以前的人力记录，更正历史时才有东西可改 */
  keepPast: () => {
    const c = calc(state);
    past = Object.fromEntries(c.cal.range(state.calendar.range.from, B.addDays(state.today, -1)).map((date) => [date, dayOf(c, state, date)]));
  },
  scenes: () => data.scenes.map(({ id, name, note, group }) => ({ id, name, note, group })),
  scene: () => scene,
  loadScene: (id: string) => {
    const k = data.scenes.find((q) => q.id === id);
    if (!k) return;
    if (!kept.has(data.platform)) kept.set(data.platform, new Map());
    const all = kept.get(data.platform)!, had = all.get(id);
    if (had) {
      ({ state, logs, notices } = JSON.parse(had.json));
      pulls = new Map(had.pulls);
      ({ mode, modes } = had);
    } else {
      hush++;
      seed();
      try {
        for (const w of (k.walk || data.walk).slice(0, k.upto)) data.play(w);
      } finally {
        hush--;
      }
      all.set(id, { json: JSON.stringify({ state, logs, notices }), pulls: new Map(pulls), mode, modes });
    }
    meId = k.me;
    scene = id;
    done();
  },
  reset: () => {
    seed();
    meId = 'dma';
    scene = 's0';
    done();
  },
  sourceModes: () => data.sourceModes.map((k) => ({ ...k })),
  sourceMode: () => mode,
  setSourceMode: (id: string) => {
    if (!data.sourceModes.some((k) => k.id === id) || id === mode) return;
    // 来源上变过的一直是变过的，再切到别的也不退回去。State 换一个，按 State 缓存的才会重算
    modes = B.uniq([...modes, mode].filter((m) => ['newAr', 'version', 'people', 'parent'].includes(m)));
    mode = id;
    state = { ...state };
    done();
  },
};

/** 核心的 act，加上保存 */
export const act: Act & { commit(type: string, payload?: object): { ok: boolean; errors: FieldError[]; receipt: Receipt | null } } = {
  ...core,
  commit: (type, payload) => {
    const r = simulate(type, payload, store.person(), true);
    if (!r.ok || r.errors.length) return { ok: false, errors: r.errors, receipt: null };
    state = r.state;
    logs = [...logs, ...r.logs];
    notices = [...notices, ...r.notices];
    if (r.edits) past = { ...past, ...Object.fromEntries(Object.entries(r.edits).map(([date, fix]) => [date, fix.data])) };
    done();
    return { ok: true, errors: [], receipt: r.receipt };
  },
};

/** 从起点开始，把它设成当前数据 */
export function start(): void {
  store.reset();
  use(ctx);
}

/** 某个场景的数据，给 reset-demo 用：不动当前数据 */
export function sceneData(id: string): { state: State; logs: LogLine[]; notices: Notice[]; me: Id } {
  return within(ctx, () => {
    store.loadScene(id);
    if (scene !== id) throw new Error(`没有这个场景：${id}`);
    return { state, logs, notices, me: meId };
  });
}
