// 起点数据：2027-03-04（周四）。全部虚构。
// 每种记录有哪些字段，见 plan/types.ts。
import { data as DATA } from './data.ts';
import { LEVEL } from '../plan/act.ts';
import type {
  Content, Day, Demand, Got, Group, Hit, Id, LogLine, Need, NeedCond, Notice, Phase, PlanStep, RefreshAt, Role, Round, Shift,
  ShiftFull, ShiftMap, Span, State, Suggest, Target, Task, Train, TrainRule, UpKind
} from '../plan/types.ts';
import type { SrRow } from './source.ts';

/** 写任务时的几格：plan 写成两个日子；pausedOn 停下来等修复的那天；wait 组长还没接 */
type TaskSeed = Omit<Partial<Task>, 'plan'> & { plan?: [start: Day, end: Day]; pausedOn?: Day; wait?: boolean };

const TODAY = '2027-03-04', Y = '2027-03-03';

// 部件：[编号, 平台标识, 默认开发组, 默认测试组]，名字和项目照平台目录
const COMPS: [id: Id, srcId: string, devGroups: Id[], testGroups: Id[]][] = [
  ['c-and', 'PC-101', ['gcl'], ['gta']],
  ['c-ios', 'PC-102', ['gcl'], ['gta']],
  ['c-desk', 'PC-103', ['gcl'], ['gta']],
  ['c-msg', 'PC-201', ['gsv'], ['gta']],
  ['c-acc', 'PC-202', ['gsv'], ['gta']],
  ['c-push', 'PC-203', ['gsv'], ['gta']],
  ['c-ifa', 'PC-901', ['gcl'], ['gta']],
  ['c-afb', 'PC-902', ['gcl'], ['gta']],
  ['c-afc', 'PC-903', ['gcl'], ['gtb']],
  ['c-cle', 'PC-904', ['gsv', 'gin'], ['gta', 'gtb']],
  ['c-wfd', 'PC-905', ['gcl'], ['gtb']],
  ['c-clf', 'PC-906', ['gsv'], ['gtb']],
];

DATA.seed = () => {
  const s: State = {
    v: 2,
    today: TODAY,
    seq: 9000,
    roleLevels: { ...LEVEL },
    calendar: JSON.parse(JSON.stringify(DATA.calendar)),
    sourceOn: true,
    people: {},
    groups: {},
    trains: {},
    shifts: {},
    components: {},
    versions: {},
    demands: {},
    order: [],
    contents: {},
    targets: {},
    srs: {},
    ars: {},
    tasks: {},
    needs: {},
    rounds: {},
    others: {},
    loans: {},
    hands: {},
    diffs: {},
    applies: {},
    refresh: { last: null, at: {}, runs: [], gaps: [] },
  };

  const logs: LogLine[] = [], notices: Notice[] = [];

  /* ---------- 人和组 ---------- */
  const G = (id: Id, name: string, kind: Group['kind'], mode: Group['mode'], leadId: Id, headcount = 0) => {
    s.groups[id] = { id, name, kind, mode, leadId, headcount };
  };
  G('gse', 'SE 组', 'SE', '名单', 'sel');
  G('gcl', '客户端组', '开发', '名单', 'dla');
  G('gsv', '云服务组', '开发', '名单', 'dlb');
  G('gin', '接入组', '开发', '人数', 'dlc', 3);
  G('gta', '测试一组', '测试', '名单', 'tl');
  G('gtb', '测试二组', '测试', '人数', 'tlb', 2);
  const P = (id: Id, name: string, roles: Role[], groupId: Id | null, max = 100) => {
    s.people[id] = { id, name, roles, groupId, max, leaves: [], active: true };
  };
  P('pm1', '产品甲', ['产品'], null, 0);
  P('pm2', '产品乙', ['产品'], null, 0);
  P('se1', 'SE 1', ['SE'], 'gse');
  P('se2', 'SE 2', ['SE'], 'gse');
  P('dev1', '开发 1', ['开发'], 'gcl');
  P('dev2', '开发 2', ['开发'], 'gcl');
  P('dev3', '开发 3', ['开发'], 'gcl');
  P('dev4', '开发 4', ['开发'], 'gsv');
  P('dev5', '开发 5', ['开发'], 'gsv');
  P('dev6', '开发 6', ['开发'], 'gcl');
  P('dev7', '开发 7', ['开发'], 'gsv');
  P('dev8', '开发 8', ['开发'], 'gcl');
  P('t1', '测试 1', ['测试'], 'gta');
  P('t2', '测试 2', ['测试'], 'gta');
  P('t3', '测试 3', ['测试'], 'gta');
  P('t4', '测试 4', ['测试'], 'gta');
  P('dla', '开发组长甲', ['开发组长'], 'gcl', 50);
  P('dlb', '开发组长乙', ['开发组长', 'SE'], 'gsv', 50);
  P('sel', 'SE 组长甲', ['SE 组长'], 'gse', 50);
  P('tl', '测试组长甲', ['测试组长'], 'gta', 50);
  P('dlc', '开发组长丙', ['开发组长'], 'gin', 0);
  P('tlb', '测试组长乙', ['测试组长'], 'gtb', 0);
  P('dm', '开发经理丁', ['开发经理'], null, 0);
  P('tm', '测试经理甲', ['测试经理'], null, 0);
  P('adm', '管理员甲', ['管理员'], null, 0);
  P('dma', '开发经理甲', ['开发经理'], null, 0);
  P('dmb', '开发经理乙', ['开发经理'], null, 0);
  P('dmc', '开发经理丙', ['开发经理'], null, 0);
  // 管哪些组由管理员定：定了的才能直接划转、更正历史。别的几位没定
  s.people.dmc.scope = '全部';
  // 两个同名的，在两个组
  P('dev12', '开发 12', ['开发'], 'gcl');
  P('dev13', '开发 12', ['开发'], 'gsv');
  // 手上空着，主线里做同步接口
  P('dev10', '开发 10', ['开发'], 'gsv');
  P('dev11', '开发 11', ['开发'], 'gsv');
  s.people.dev8.leaves.push({ id: 'lv1', from: '2027-03-18', to: '2027-03-19', why: '年假' });
  s.applies.ap1 = {
    id: 'ap1',
    name: '开发 9',
    empNo: 'demo09',
    roles: ['开发', '开发组长'],
    granted: [],
    pending: ['开发', '开发组长'],
    listed: false,
    status: '待批',
    submittedAt: `${Y}T09:00:00+08:00`
  };

  /* ---------- 火车、部件版本、班次 ---------- */
  const TR = (id: Id, name: string, short: string, color: number, rule: TrainRule, managers: Id[], components: Id[]) => {
    s.trains[id] = { id, name, short, color, status: '运行', managers, components, rule, on: '2027-01-04', by: managers[0] };
  };
  TR(
    'am', 'Android 主线', 'Android', 1,
    { cycle: { kind: '每月', day: 25 }, crowd: true, crowdDays: 3, fixDays: 1, testDays: 3, testPd: 9, lead: 0 },
    ['dm'],
    ['c-and', 'c-msg']
  );
  TR(
    'im', 'iOS 主线', 'iOS', 2,
    { cycle: { kind: '月底' }, crowd: true, crowdDays: 3, fixDays: 1, testDays: 3, testPd: 9, lead: 0 },
    ['dm'],
    ['c-ios', 'c-msg']
  );
  TR(
    'a8', 'Android 8.x 维护线', '8.x 线', 3,
    { cycle: { kind: '每几周', weeks: 2, weekday: 2 }, crowd: false, crowdDays: 0, fixDays: 1, testDays: 2, testPd: 4, lead: 0 },
    ['dm'],
    ['c-and', 'c-msg']
  );
  TR(
    'ta', '火车 A', 'A', 4,
    { cycle: { kind: '每月', day: 25 }, crowd: true, crowdDays: 3, fixDays: 1, testDays: 3, testPd: 0, lead: 0 },
    ['dma'],
    ['c-ifa', 'c-afb', 'c-cle']
  );
  TR(
    'tb', '火车 B', 'B', 5,
    { cycle: { kind: '月底' }, crowd: true, crowdDays: 3, fixDays: 1, testDays: 3, testPd: 0, lead: 0 },
    ['dma', 'dmb'],
    ['c-afc', 'c-cle']
  );
  TR(
    'tc', '火车 C', 'C', 6,
    { cycle: { kind: '每月', day: 28 }, crowd: false, crowdDays: 0, fixDays: 1, testDays: 2, testPd: 0, lead: 0 },
    ['dmc'],
    ['c-wfd', 'c-clf']
  );
  const dir = DATA.sourceDir();
  for (const [id, srcId, devGroups, testGroups] of COMPS) {
    const k = dir.comps.find(c => c.id === srcId)!;
    s.components[id] = { id, name: k.name, project: k.project, srcId, by: '平台', devGroups, testGroups };
  }
  // 版本：看板的编号用好认的短号，标识照平台目录
  const ver = (c: Id, no: string): Id => {
    const id = `v-${c.slice(2)}-${no.replace(/^V/, '')}`;
    if (!s.versions[id]) {
      const k = dir.vers.find(v => v.comp === s.components[c].srcId && v.no === no);
      s.versions[id] = { id, componentId: c, no, srcId: k?.id || null, by: '平台' };
    }
    return id;
  };
  const map = (c: Id, no: string, lead: number | null = null): ShiftMap => ({ componentId: c, versionId: ver(c, no), lead });
  const SH = (trainId: Id, no: string, base: Day, maps: ShiftMap[] = [], x: Partial<Shift> = {}) => {
    const id = x.id || `${trainId}-${no}`;
    if (!maps.length)
      maps = s.trains[trainId].components.map(
        i => ({ componentId: i, versionId: null, lead: ['c-msg', 'c-cle', 'c-clf'].includes(i) ? 4 : null })
      );
    s.shifts[id] = Object.assign({ id, trainId, no, kind: '常规', base, over: {}, maps, repairOf: null, full: [], released: null }, x);
  };
  const rel = (on: Day) => ({ released: { on, by: 'dm', reason: '' } });
  const full = (a: number, b = 0, fix = 0): { full: ShiftFull[] } => ({
    full: ([['gta', '全量测试', a], ['gtb', '全量测试', b], ['gcl', '开发修复', fix]] as const)
      .filter(([, , pd]) => pd)
      .map(([groupId, kind, pd]) => ({ groupId, kind, pd, people: [] }))
  });
  SH('am', '9.2', '2027-02-25', [map('c-and', 'V9.2'), map('c-msg', 'V3.1', 4)], Object.assign(rel('2027-02-25'), full(6, 3, 4)));
  SH('am', '9.3', '2027-03-25', [map('c-and', 'V9.3'), map('c-msg', 'V3.2', 4), map('c-acc', 'V5.1', 4)], full(6, 3, 4));
  SH('am', '9.4', '2027-04-23', [map('c-and', 'V9.4'), map('c-msg', 'V3.3', 4)]);
  SH('am', '9.5', '2027-05-25', [map('c-and', 'V9.5')]);
  SH('am', '9.6', '2027-06-25');
  SH('im', '9.0', '2027-02-26', [map('c-ios', 'V9.0'), map('c-msg', 'V3.1', 4)], Object.assign(rel('2027-02-26'), full(6, 3, 4)));
  SH(
    'im', '9.0.1', '2027-03-03',
    [map('c-ios', 'V9.0')],
    { ...rel('2027-03-03'), kind: '补丁', repairOf: 'im-9.0', over: { crowd: false, fixDays: 0, testDays: 1, testPd: 1 }, ...full(1) }
  );
  SH('im', '9.1', '2027-03-31', [map('c-ios', 'V9.1'), map('c-msg', 'V3.2', 4)], full(6, 3, 4));
  SH('im', '9.2', '2027-04-30', [map('c-ios', 'V9.2'), map('c-msg', 'V3.3', 4)]);
  SH('im', '9.3', '2027-05-31');
  SH('im', '9.4', '2027-06-30');
  SH('a8', '8.2', '2027-01-19', [], rel('2027-01-19'));
  SH('a8', '8.3', '2027-02-02', [], rel('2027-02-02'));
  SH('a8', '8.4', '2027-02-16', [], rel('2027-02-16'));
  SH('a8', '8.5', '2027-03-02', [map('c-and', 'V8.5'), map('c-msg', 'V3.1', 4)], Object.assign(rel('2027-03-02'), full(0, 4)));
  SH(
    'a8', '8.5.1', '2027-03-05',
    [map('c-and', 'V8.5')],
    { kind: '补丁', repairOf: 'a8-8.5', over: { fixDays: 0, testDays: 1, testPd: 1 }, ...full(0, 1) }
  );
  SH('a8', '8.6', '2027-03-16', [map('c-and', 'V8.6')], full(0, 4));
  SH('a8', '8.7', '2027-03-30', [map('c-and', 'V8.7'), map('c-msg', 'V3.2', 4)], full(0, 4));
  SH('a8', '8.8', '2027-04-13', [map('c-and', 'V8.8')]);
  SH('a8', '8.9', '2027-04-27');
  SH('a8', '8.10', '2027-05-11');
  // 火车 A、B、C：2 月班发了；3 月班在做；4～6 月的建好了，部件带出来了，版本还没选
  const relBy = (on: Day, by: Id) => ({ released: { on, by, reason: '' } });
  SH('ta', '2 月班', '2027-02-25', [map('c-ifa', '1.0.9.200'), map('c-afb', '2.0.29.100'), map('c-cle', '1.0.198.120', 4)], {
    id: 'ta-2',
    ...relBy('2027-02-25', 'dma')
  });
  SH('ta', '3 月班', '2027-03-25', [map('c-ifa', '1.0.10.300'), map('c-afb', '2.0.30.300'), map('c-cle', '1.0.199.399', 4)], { id: 'ta-3' });
  SH('ta', '4 月班', '2027-04-23', [], { id: 'ta-4' });
  SH('ta', '5 月班', '2027-05-25', [], { id: 'ta-5' });
  SH('ta', '6 月班', '2027-06-25', [], { id: 'ta-6' });
  SH('tb', '2 月班', '2027-02-26', [map('c-afc', '2.0.29.100'), map('c-cle', '1.0.198.120', 4)], {
    id: 'tb-2',
    ...relBy('2027-02-26', 'dmb')
  });
  SH('tb', '3 月班', '2027-03-31', [map('c-afc', '2.0.30.300'), map('c-cle', '1.0.199.399', 4)], { id: 'tb-3' });
  SH('tb', '4 月班', '2027-04-30', [], { id: 'tb-4' });
  SH('tb', '5 月班', '2027-05-31', [], { id: 'tb-5' });
  SH('tb', '6 月班', '2027-06-30', [], { id: 'tb-6' });
  SH('tc', '2 月班', '2027-02-26', [map('c-wfd', '3.0.29.100'), map('c-clf', '2.3.4.4', 4)], { id: 'tc-2', ...relBy('2027-02-26', 'dmc') });
  SH('tc', '3 月班', '2027-03-26', [map('c-wfd', '3.0.30.300'), map('c-clf', '2.3.4.5', 4)], { id: 'tc-3' });
  SH('tc', '4 月班', '2027-04-28', [], { id: 'tc-4' });
  SH('tc', '5 月班', '2027-05-28', [], { id: 'tc-5' });
  SH('tc', '6 月班', '2027-06-28', [], { id: 'tc-6' });
  // 原来几个部件的版本，以前刷新时都取过
  for (const c of ['c-and', 'c-ios', 'c-desk', 'c-msg', 'c-acc', 'c-push'])
    for (const v of dir.vers) if (v.comp === s.components[c].srcId) ver(c, v.no);

  /* ---------- 需求、交付内容、交付目标 ---------- */
  const relOf = (id: Id) => s.shifts[id].base;
  const D = (id: Id, name: string, rr: string | null, by: Id, on: Day, x: Partial<Demand> = {}) => {
    s.demands[id] = Object.assign({ id, name, desc: '', kind: '需求', rr, by, on, noTrain: false, dueOn: null, scopeTBD: false }, x);
    s.order.push(id);
  };
  const C = (id: Id, demandId: Id, name: string, by = 'pm1', on: Day | null = null, x: Partial<Content> = {}) => {
    s.contents[id] = Object.assign({ id, demandId, name, by, on: on || s.demands[demandId].on, needTest: true }, x);
  };
  // exp 期望班次；plans [[班次, 哪天排的, 原因], …]，第一条就是首次计划
  type Planned = [shiftId: Id, on: Day, reason?: string][];
  const T = (id: Id, contentId: Id, trainId: Id, exp: Id | null, plans: Planned = [], x: Partial<Target> = {}) => {
    const d = s.demands[s.contents[contentId].demandId],
      ps = plans.map(
        ([shiftId, on, reason]) => ({ shiftId, release: relOf(shiftId), on, by: s.trains[trainId].managers[0], reason: reason || '' })
      );
    const last = ps[ps.length - 1];
    s.targets[id] = Object.assign(
      {
        id, contentId, trainId,
        expect: exp ? { shiftId: exp, date: null, on: d.on, by: d.by } : null,
        expects: [],
        plan: last ? last.shiftId : null,
        firstPlan: ps[0] ? { shiftId: ps[0].shiftId, release: ps[0].release, on: ps[0].on, by: ps[0].by } : null,
        plans: ps,
        agreedOn: last ? last.on : null,
        merged: null,
        board: null,
        misses: [],
        released: null,
        withdrawn: null
      },
      x
    );
  };
  const boss = (shiftId: Id) => s.trains[s.shifts[shiftId].trainId].managers[0],
    out = (shiftId: Id, mergedOn: Day, boardOn: Day): Partial<Target> => {
      const { released } = s.shifts[shiftId];
      return {
        merged: { on: mergedOn, by: boss(shiftId) },
        board: { shiftId, on: boardOn, by: boss(shiftId) },
        released: released && { shiftId, on: released.on }
      };
    };

  D('D1', '统一消息能力', 'RR-1042', 'pm1', '2027-01-11', { desc: '手机、平板上看到的消息一样，发出去的能撤回。' });
  C('C1', 'D1', '基础收发');
  C('C2', 'D1', '多端同步');
  C('C3', 'D1', '消息撤回', 'se1', '2027-02-22');
  T('T1', 'C1', 'am', 'am-9.2', [['am-9.2', '2027-01-15']], out('am-9.2', '2027-02-12', '2027-02-15'));
  T('T2', 'C1', 'im', 'im-9.0', [['im-9.0', '2027-01-15']], out('im-9.0', '2027-02-15', '2027-02-16'));
  T('T3', 'C2', 'am', 'am-9.3', [['am-9.3', '2027-02-18']]);
  T('T4', 'C2', 'im', 'im-9.1', [['im-9.2', '2027-02-18']]);
  T('T5', 'C3', 'am', null, [['am-9.3', '2027-02-23']], { merged: { on: Y, by: 'dm' } });
  T('T6', 'C3', 'im', null);

  D('D9', '登录安全升级', 'RR-1071', 'pm2', '2027-02-17');
  C('C9', 'D9', '登录安全升级');
  T('T9', 'C9', 'am', 'am-9.3', [['am-9.3', '2027-02-19']]);
  D('D3', '消息置顶与免打扰', 'RR-1056', 'pm1', '2027-02-01');
  C('C31', 'D3', '消息置顶与免打扰');
  T('T31', 'C31', 'im', 'im-9.1', [['im-9.1', '2027-02-18']]);
  T('T32', 'C31', 'am', 'am-9.4', [['am-9.4', '2027-02-18']]);
  D('D6', '消息搜索', 'RR-1038', 'pm2', '2027-01-13');
  C('C6', 'D6', '消息搜索');
  T('T61', 'C6', 'a8', 'a8-8.5', [['a8-8.5', '2027-01-20']], out('a8-8.5', '2027-02-22', '2027-02-24'));
  T('T62', 'C6', 'am', 'am-9.3', [['am-9.3', '2027-01-20']]);
  T('T63', 'C6', 'im', 'im-9.1', [['im-9.1', '2027-01-20']]);
  D('D7', '消息卡片', 'RR-1063', 'pm1', '2027-02-02');
  C('C71', 'D7', '卡片布局');
  C('C72', 'D7', '卡片按钮');
  T('T71', 'C71', 'am', 'am-9.3', [['am-9.3', '2027-02-18']], { merged: { on: '2027-03-02', by: 'dm' } });
  T('T72', 'C72', 'am', 'am-9.3', [['am-9.3', '2027-02-18']]);
  D('D8', '图片发送压缩', 'RR-1047', 'pm2', '2027-02-01');
  C('C8', 'D8', '图片发送压缩');
  T('T8', 'C8', 'am', 'am-9.3', [['am-9.3', '2027-02-18']]);
  D('D5', '弱网重连优化', 'RR-1049', 'pm2', '2027-02-17');
  C('C5', 'D5', '弱网重连优化');
  T('T5a', 'C5', 'a8', 'a8-8.6', [['a8-8.6', '2027-02-22']]);
  D('D4', '老机型消息同步', 'RR-1060', 'pm2', '2027-02-17');
  C('C4', 'D4', '老机型消息同步');
  T('T4a', 'C4', 'a8', 'a8-8.7', [['a8-8.7', '2027-02-22']]);
  D('D10', '离线消息补拉', null, 'pm1', '2027-02-24', { desc: '断网回来能补上没收到的消息。' });
  C('C10', 'D10', '离线消息补拉');
  T('T10', 'C10', 'am', 'am-9.3', [['am-9.3', '2027-02-26']]);
  D('D16', '证书更换', null, 'dla', '2027-03-01', { kind: '临时事务', desc: '旧证书 4 月到期，换新的。' });
  C('C16', 'D16', '证书更换', 'dla', null, { needTest: false });
  T('T16', 'C16', 'am', null, [['am-9.3', '2027-03-02']]);
  D('D12', '通讯录改版', 'RR-1082', 'pm2', '2027-02-23');
  C('C12', 'D12', '通讯录改版');
  T('T12', 'C12', 'im', 'im-9.2', [['im-9.2', '2027-02-26']]);
  D('D11', '多语言适配', 'RR-1090', 'pm1', '2027-03-01');
  C('C11', 'D11', '多语言适配');
  T('T111', 'C11', 'am', 'am-9.3');
  T('T112', 'C11', 'im', 'im-9.2');
  T('T113', 'C11', 'a8', null);
  D('D13', '账号中心升级', 'RR-1095', 'pm2', '2027-02-17', { noTrain: true, dueOn: '2027-03-31' });
  C('C13', 'D13', '账号中心升级');
  D('D14', '消息归档', 'RR-1088', 'pm2', '2027-02-24', { noTrain: true, dueOn: '2027-03-26', desc: '云侧工作，只管哪天做完。' });
  C('C14', 'D14', '消息归档');
  D('D15', '启动耗时专项', null, 'dlb', '2027-02-17', { kind: '专项', noTrain: true, dueOn: '2027-03-31' });
  C('C15', 'D15', '启动耗时专项', 'dlb', null, { needTest: false });
  D('D18', '消息翻译', null, 'pm1', Y, { scopeTBD: true, desc: '聊天里直接翻译外文消息，先做哪些语言还没定。' });
  C('C18', 'D18', '消息翻译');
  D('D17', '深色模式', 'RR-0975', 'pm2', '2026-12-08', { legacy: true, desc: '由 1.2.0 迁入，原计划和调整记录均保留。' });
  C('C17', 'D17', '深色模式');
  T(
    'T17', 'C17', 'a8', 'a8-8.2',
    [['a8-8.2', '2026-12-15'], ['a8-8.5', '2027-01-15', '适配机型比预想的多'], ['a8-8.5.1', '2027-02-24', '8.5 封版前未合入，改为补丁发布']],
    out('a8-8.5.1', '2027-03-03', '2027-03-03')
  );
  D('D2', '群聊基础能力', 'RR-1018', 'pm1', '2027-01-05');
  C('C21', 'D2', '群公告');
  C('C22', 'D2', '群文件');
  T('T21', 'C21', 'am', 'am-9.2', [['am-9.2', '2027-01-08']], out('am-9.2', '2027-02-04', '2027-02-15'));
  T('T22', 'C21', 'im', 'im-9.0', [['im-9.0', '2027-01-08']], out('im-9.0', '2027-02-04', '2027-02-16'));
  T('T23', 'C22', 'am', 'am-9.2', [['am-9.2', '2027-01-08']], out('am-9.2', '2027-02-15', '2027-02-15'));
  T(
    'T24', 'C22', 'im', 'im-9.0',
    [['im-9.0', '2027-01-08'], ['im-9.0.1', '2027-02-16', '封版前大文件上传未完成测试']],
    out('im-9.0.1', '2027-03-01', '2027-03-01')
  );

  // 火车 A、B、C 上的
  D('D20', '登录提醒', 'RR-8990', 'pm1', '2027-01-20', { desc: '换设备登录时提醒一声。' });
  C('C20', 'D20', '登录提醒');
  T('T201', 'C20', 'ta', 'ta-2', [['ta-2', '2027-01-25']], out('ta-2', '2027-02-10', '2027-02-11'));
  T('T202', 'C20', 'tb', 'tb-2', [['tb-2', '2027-01-25']], out('tb-2', '2027-02-10', '2027-02-15'));
  D('D21', '通知设置', 'RR-9002', 'pm1', '2027-02-26', { desc: '哪些通知要响、哪些不响，自己能选。' });
  C('C210', 'D21', '通知设置');
  T('T211', 'C210', 'ta', 'ta-3', [['ta-3', '2027-03-01']]);
  D('D22', '表盘消息', 'RR-9003', 'pm2', '2027-02-22', { desc: '手表上能看消息、能回一句。' });
  C('C220', 'D22', '表盘消息');
  T('T221', 'C220', 'tc', 'tc-3', [['tc-3', '2027-02-25']]);

  /* ---------- 任务 ---------- */
  const K = (id: Id, demandId: Id, phase: Phase, name: string, people: Id | Id[] | null, seed: TaskSeed) => {
    const { plan, pausedOn, wait, ...x } = seed, who = people ? [people].flat() : [], p = s.people[who[0]];
    const t: Task = s.tasks[id] = {
      id, demandId, phase, name,
      groupId: p ? p.groupId : null,
      people: who,
      count: who.length,
      ratio: 100,
      ownerId: who[0] || null,
      pd: 0,
      left: 0,
      leftFrom: null,
      startOn: null,
      startedOn: null,
      doneOn: null,
      state: '等分配',
      after: [],
      serves: [],
      componentId: null,
      srNo: null,
      arNos: [],
      plan: plan ? { start: plan[0], end: plan[1] } : null,
      firstPlan: plan ? { start: plan[0], end: plan[1] } : null,
      plans: [],
      segs: [],
      suggest: null,
      fixOf: null,
      reason: '',
      by: 'dla',
      on: s.demands[demandId].on,
      versionId: null,
      scope: '',
      needBy: null,
      refPd: null,
      reply: null,
      replies: [],
      asks: [],
      ...x
    };
    // 大部分组长已经接了，写了 wait 的还等着接
    if (t.state === '等分配' && ['开发', '测试'].includes(phase) && !wait)
      t.reply = { how: '接', readyOn: null, reason: '', on: Y, by: t.groupId && s.groups[t.groupId].leadId };
    if (t.startedOn)
      t.segs = [
        { from: t.startedOn, to: t.doneOn || pausedOn || null, people: t.people, count: t.count, ratio: t.ratio, groupId: t.groupId }
      ];
  };
  const done = (id: Id, d: Id, phase: Phase, name: string, people: Id | Id[], from: Day, to: Day, serves: Id[], x: TaskSeed) => K(
    id, d, phase, name, people,
    { state: '已完成', startedOn: from, startOn: from, doneOn: to, plan: [from, to], serves, ...x }
  );
  const run = (from: Day, left: number, x: TaskSeed): TaskSeed => (
    { state: '进行中', startedOn: from, startOn: from, left, leftFrom: TODAY, ...x }
  );

  done('K101', 'D1', '设计', '多端同步方案', 'se1', '2027-02-18', '2027-02-24', ['T3', 'T4'], { pd: 5 });
  K(
    'K102', 'D1', '开发', 'Android 多端同步', 'dev1',
    run('2027-03-01', 5, {
      pd: 8,
      plan: ['2027-03-01', '2027-03-10'],
      after: ['K101'],
      serves: ['T3'],
      componentId: 'c-and',
      srNo: 'SR-2204',
      arNos: ['AR-5119']
    })
  );
  K(
    'K104', 'D1', '开发', '同步接口',
    ['dev4', 'dev5'],
    run('2027-02-25', 7, {
      ratio: 50,
      pd: 8,
      plan: ['2027-02-25', '2027-03-08'],
      after: ['K101'],
      serves: ['T3', 'T4'],
      componentId: 'c-msg',
      srNo: 'SR-2203',
      arNos: ['AR-5117'],
      by: 'dlb'
    })
  );
  K('K103', 'D1', '测试', 'Android 多端同步', 't1', {
    state: '等开始',
    pd: 3,
    startOn: '2027-03-11',
    plan: ['2027-03-11', '2027-03-15'],
    after: ['K102', 'K104'],
    serves: ['T3'],
    by: 'tl'
  });
  K(
    'K105', 'D1', '开发', 'iOS 多端同步', 'dev3',
    run(Y, 3, {
      ratio: 20,
      pd: 3,
      plan: [Y, '2027-03-24'],
      after: ['K101'],
      serves: ['T4'],
      componentId: 'c-ios',
      srNo: 'SR-2205',
      arNos: ['AR-5120']
    })
  );
  K('K106', 'D1', '测试', 'iOS 多端同步', 't3', {
    state: '等开始',
    pd: 3,
    startOn: '2027-03-25',
    plan: ['2027-03-25', '2027-03-29'],
    after: ['K105', 'K104'],
    serves: ['T4'],
    by: 'tl'
  });
  K('K112', 'D1', '配合测试', 'iOS 多端同步', 'dev3', {
    state: '等开始',
    ratio: 50,
    plan: ['2027-03-25', '2027-03-29'],
    after: ['K106'],
    serves: ['T4'],
    componentId: 'c-ios',
    supportFor: 'K105'
  });
  done('K107', 'D1', '开发', 'Android 消息撤回', 'dev2', '2027-02-24', '2027-03-02', ['T5'], {
    pd: 5,
    componentId: 'c-and',
    srNo: 'SR-2206',
    arNos: ['AR-5121']
  });
  done('K108', 'D1', '测试', 'Android 消息撤回', 't3', Y, Y, ['T5'], { pd: 1, after: ['K107'], by: 'tl' });
  const sug = (dev: string, pd: number, ar: string, work: string): Suggest => ({ names: [dev], ratio: 100, pd, ar, work });
  K('K109', 'D1', '开发', 'iOS 消息撤回', null, {
    groupId: 'gcl',
    pd: 3,
    serves: ['T6'],
    componentId: 'c-ios',
    srNo: 'SR-2207',
    arNos: ['AR-5122'],
    suggest: sug('开发 8', 3, 'AR-5122', '3 人天')
  });
  K('K110', 'D1', '测试', 'iOS 消息撤回', null, { groupId: 'gta', pd: 2, after: ['K109'], serves: ['T6'] });
  done('K121', 'D1', '开发', '收发接口', 'dev4', '2027-01-18', '2027-01-29', ['T1', 'T2'], {
    pd: 10,
    componentId: 'c-msg',
    srNo: 'SR-2200',
    arNos: ['AR-5100'],
    by: 'dlb'
  });
  done('K122', 'D1', '开发', 'Android 基础收发', 'dev1', '2027-01-20', '2027-02-04', ['T1'], {
    pd: 13,
    componentId: 'c-and',
    srNo: 'SR-2201',
    arNos: ['AR-5101']
  });
  done('K123', 'D1', '开发', 'iOS 基础收发', 'dev8', '2027-01-20', '2027-02-04', ['T2'], {
    pd: 13,
    componentId: 'c-ios',
    srNo: 'SR-2202',
    arNos: ['AR-5102']
  });
  done('K124', 'D1', '测试', '基础收发', 't1', '2027-02-14', '2027-02-15', ['T1', 'T2'], { pd: 2, after: ['K122', 'K123'], by: 'tl' });

  done('K201', 'D2', '开发', '群公告', ['dev2', 'dev3'], '2027-01-13', '2027-01-26', ['T21', 'T22'], { pd: 20, componentId: 'c-and' });
  done('K202', 'D2', '测试', '群公告', 't2', '2027-01-27', '2027-01-29', ['T21', 'T22'], { pd: 3, after: ['K201'], by: 'tl' });
  done('K203', 'D2', '开发', '群文件', ['dev6'], '2027-01-18', '2027-02-03', ['T23', 'T24'], { pd: 14, componentId: 'c-and' });
  done('K204', 'D2', '测试', 'Android 群文件', 't2', '2027-02-14', '2027-02-15', ['T23'], { pd: 2, after: ['K203'], by: 'tl' });
  done('K205', 'D2', '测试', 'iOS 群文件', 't3', '2027-02-24', '2027-02-26', ['T24'], { pd: 3, after: ['K203'], by: 'tl' });

  K(
    'K301', 'D3', '开发', 'iOS 置顶与免打扰', 'dev3',
    run('2027-03-01', 2.4, {
      ratio: 30,
      pd: 3.3,
      plan: ['2027-03-01', '2027-03-15'],
      serves: ['T31'],
      componentId: 'c-ios',
      srNo: 'SR-2211',
      arNos: ['AR-5141']
    })
  );
  K('K302', 'D3', '测试', 'iOS 置顶与免打扰', 't2', {
    state: '等开始',
    pd: 2,
    startOn: '2027-03-16',
    plan: ['2027-03-16', '2027-03-17'],
    after: ['K301'],
    serves: ['T31'],
    by: 'tl'
  });
  K('K303', 'D3', '设计', 'Android 置顶方案', null, { groupId: 'gse', pd: 2, serves: ['T32'] });
  K('K304', 'D3', '开发', 'Android 置顶与免打扰', null, {
    groupId: 'gcl',
    pd: 4,
    after: ['K303'],
    serves: ['T32'],
    componentId: 'c-and',
    srNo: 'SR-2212',
    arNos: ['AR-5142'],
    suggest: sug('开发 6', 4, 'AR-5142', '4 人天')
  });
  K('K305', 'D3', '测试', 'Android 置顶与免打扰', null, { groupId: 'gta', pd: 2, after: ['K304'], serves: ['T32'] });

  K(
    'K401', 'D4', '开发', '老机型消息同步', 'dev3',
    run('2027-03-01', 3, {
      ratio: 30,
      pd: 3.9,
      plan: ['2027-03-01', '2027-03-17'],
      serves: ['T4a'],
      componentId: 'c-and',
      srNo: 'SR-2213',
      arNos: ['AR-5143']
    })
  );
  K('K402', 'D4', '测试', '老机型消息同步', 't2', {
    state: '等开始',
    pd: 3,
    startOn: '2027-03-18',
    plan: ['2027-03-18', '2027-03-22'],
    after: ['K401'],
    serves: ['T4a'],
    by: 'tl'
  });

  K(
    'K501', 'D5', '开发', '弱网重连', 'dev3',
    run('2027-03-01', 1.6, {
      ratio: 40,
      pd: 2.8,
      plan: ['2027-03-01', '2027-03-09'],
      serves: ['T5a'],
      componentId: 'c-and',
      srNo: 'SR-2214',
      arNos: ['AR-5144']
    })
  );
  K('K502', 'D5', '测试', '弱网重连', 't3', {
    state: '等开始',
    pd: 1,
    startOn: '2027-03-10',
    plan: ['2027-03-10', '2027-03-10'],
    after: ['K501'],
    serves: ['T5a'],
    by: 'tl'
  });

  done('K601', 'D6', '开发', '搜索接口', 'dev7', '2027-01-25', '2027-02-18', ['T61', 'T62', 'T63'], {
    pd: 12,
    componentId: 'c-msg',
    srNo: 'SR-2215',
    arNos: ['AR-5145'],
    by: 'dlb'
  });
  done('K602', 'D6', '开发', 'Android 搜索', 'dev8', '2027-02-22', '2027-03-02', ['T62'], {
    pd: 7,
    componentId: 'c-and',
    srNo: 'SR-2216',
    arNos: ['AR-5146']
  });
  done('K603', 'D6', '开发', 'iOS 搜索', 'dev6', '2027-02-17', '2027-02-25', ['T63'], {
    pd: 7,
    componentId: 'c-ios',
    srNo: 'SR-2217',
    arNos: ['AR-5147']
  });
  K(
    'K604', 'D6', '测试', 'Android 搜索', 't1',
    run(Y, 2, { pd: 3, plan: [Y, '2027-03-05'], after: ['K601', 'K602'], serves: ['T62'], by: 'tl' })
  );
  done('K605', 'D6', '测试', 'iOS 搜索', 't3', '2027-03-01', '2027-03-02', ['T63'], { pd: 2, after: ['K601', 'K603'], by: 'tl' });
  done('K606', 'D6', '开发', '8.x 搜索', 'dev1', '2027-02-14', '2027-02-19', ['T61'], {
    pd: 6,
    componentId: 'c-and',
    srNo: 'SR-2218',
    arNos: ['AR-5148']
  });
  done('K607', 'D6', '测试', '8.x 搜索', 't4', '2027-02-22', '2027-02-23', ['T61'], { pd: 2, after: ['K601', 'K606'], by: 'tl' });

  done('K701', 'D7', '开发', '卡片布局', 'dev2', '2027-02-17', '2027-02-23', ['T71'], {
    pd: 5,
    componentId: 'c-and',
    srNo: 'SR-2219',
    arNos: ['AR-5149']
  });
  K('K702', 'D7', '测试', '卡片布局', 't4', run(Y, 9, { pd: 10, plan: [Y, '2027-03-16'], after: ['K701'], serves: ['T71'], by: 'tl' }));
  done('K703', 'D7', '开发', '卡片按钮', 'dev6', '2027-02-26', '2027-03-02', ['T72'], {
    pd: 3,
    componentId: 'c-and',
    srNo: 'SR-2219',
    arNos: ['AR-5150']
  });
  done('K704', 'D7', '测试', '卡片按钮', 't2', Y, Y, ['T72'], { pd: 1, after: ['K703'], by: 'tl' });

  done('K801', 'D8', '开发', '图片压缩', 'dev3', '2027-02-22', '2027-02-26', ['T8'], {
    pd: 5,
    componentId: 'c-and',
    srNo: 'SR-2220',
    arNos: ['AR-5151']
  });
  K('K802', 'D8', '测试', '图片压缩', 't2', {
    state: '等修复',
    pd: 3,
    left: 2,
    startOn: '2027-03-01',
    startedOn: '2027-03-01',
    pausedOn: '2027-03-02',
    plan: ['2027-03-01', '2027-03-03'],
    after: ['K801', 'K803'],
    serves: ['T8'],
    reason: '弱网下图片一直转圈，发不出去',
    by: 'tl'
  });
  K('K803', 'D8', '返修', '图片压缩', 'dev3', {
    state: '等确认返修',
    pd: 1,
    left: 1,
    fixOf: 'K801',
    serves: ['T8'],
    componentId: 'c-and',
    srNo: 'SR-2220',
    arNos: ['AR-5151'],
    reason: '弱网下图片一直转圈，发不出去',
    by: 't2',
    on: '2027-03-02'
  });

  K('K902', 'D9', '开发', '登录安全', 'dev6', {
    state: '等开始',
    ratio: 50,
    pd: 2,
    startOn: TODAY,
    plan: [TODAY, '2027-03-09'],
    serves: ['T9'],
    componentId: 'c-and',
    srNo: 'SR-2221',
    arNos: ['AR-5152']
  });
  K('K903', 'D9', '测试', '登录安全', 't2', {
    state: '等开始',
    pd: 2,
    startOn: '2027-03-10',
    plan: ['2027-03-10', '2027-03-11'],
    after: ['K902'],
    serves: ['T9'],
    by: 'tl'
  });

  K(
    'K1001', 'D10', '开发', '离线补拉',
    ['dev2', 'dev8'],
    run(Y, 4, { ratio: 50, pd: 5, plan: [Y, '2027-03-09'], serves: ['T10'], componentId: 'c-and' })
  );
  K('K1002', 'D10', '测试', '离线补拉', null, { groupId: 'gta', pd: 2, after: ['K1001'], serves: ['T10'] });

  K('K1101', 'D11', '开发', 'Android 多语言', null, {
    groupId: 'gcl',
    pd: 8,
    serves: ['T111'],
    componentId: 'c-and',
    srNo: 'SR-2222',
    arNos: ['AR-5153'],
    suggest: sug('开发 6', 8, 'AR-5153', '40（单位未注明）')
  });
  K('K1102', 'D11', '开发', 'iOS 多语言', null, {
    groupId: 'gcl',
    pd: 5,
    serves: ['T112'],
    componentId: 'c-ios',
    srNo: 'SR-2223',
    arNos: ['AR-5154'],
    suggest: sug('开发 8', 5, 'AR-5154', '5 人天')
  });
  K('K1103', 'D11', '测试', 'Android 多语言', null, { groupId: 'gta', pd: 3, after: ['K1101'], serves: ['T111'] });
  K('K1104', 'D11', '测试', 'iOS 多语言', null, { groupId: 'gta', pd: 2, after: ['K1102'], serves: ['T112'] });

  K(
    'K1201', 'D12', '设计', '通讯录方案', 'se1',
    run('2027-03-01', 2, { ratio: 50, pd: 3.5, plan: ['2027-03-01', '2027-03-09'], serves: ['T12'], by: 'sel' })
  );
  K('K1202', 'D12', '开发', 'iOS 通讯录', null, {
    wait: true,
    groupId: 'gcl',
    pd: 6,
    after: ['K1201'],
    serves: ['T12'],
    componentId: 'c-ios',
    srNo: 'SR-2224',
    arNos: ['AR-5155'],
    suggest: sug('外部 A', 6, 'AR-5155', '6 人天')
  });
  K('K1203', 'D12', '测试', 'iOS 通讯录', null, { wait: true, groupId: 'gta', pd: 3, after: ['K1202'], serves: ['T12'] });

  K(
    'K1301', 'D13', '开发', '登录票据接口', 'dev7',
    run('2027-03-01', 1.8, {
      ratio: 60,
      pd: 8,
      plan: ['2027-03-01', '2027-03-18'],
      componentId: 'c-acc',
      srNo: 'SR-2240',
      arNos: ['AR-5160'],
      by: 'dlb'
    })
  );
  K('K1302', 'D13', '开发', '隐私授权接口', null, {
    groupId: 'gsv',
    pd: 5,
    componentId: 'c-acc',
    srNo: 'SR-2241',
    arNos: ['AR-5161'],
    suggest: sug('开发 5', 5, 'AR-5161', '5 人天'),
    by: 'dlb'
  });
  K(
    'K1401', 'D14', '开发', '归档任务', null,
    run('2027-03-01', 13, {
      groupId: 'gin',
      count: 2,
      ratio: 50,
      ownerId: 'dlc',
      pd: 16,
      plan: ['2027-03-01', '2027-03-22'],
      componentId: 'c-msg',
      srNo: 'SR-2225',
      arNos: ['AR-5156'],
      by: 'dlb'
    })
  );
  K('K1501', 'D15', '开发', '启动耗时', 'dev7', run('2027-02-22', 6, { ratio: 30, pd: 8.4, plan: ['2027-02-22', '2027-03-31'], by: 'dlb' }));
  K('K1601', 'D16', '开发', '换证书', 'dev8', {
    state: '等开始',
    ratio: 20,
    pd: 0.4,
    startOn: '2027-03-08',
    plan: ['2027-03-08', '2027-03-09'],
    serves: ['T16'],
    componentId: 'c-and'
  });
  done('K1701', 'D17', '开发', '深色模式', 'dev1', '2027-02-22', '2027-02-26', ['T17'], {
    pd: 15,
    componentId: 'c-and',
    srNo: 'SR-2090',
    arNos: ['AR-4990']
  });
  done('K1702', 'D17', '测试', '深色模式', 't4', '2027-03-01', '2027-03-02', ['T17'], { pd: 2, after: ['K1701'], by: 'tl' });
  done('K2001', 'D20', '开发', '登录提醒接口', 'dev10', '2027-01-27', '2027-02-02', ['T201', 'T202'], { pd: 5, componentId: 'c-cle', by: 'se1' });
  done('K2002', 'D20', '开发', '登录提醒 AndroidForB', 'dev12', '2027-01-27', '2027-02-02', ['T201'], { pd: 5, componentId: 'c-afb', by: 'se1' });
  done('K2003', 'D20', '开发', '登录提醒 AndroidForC', 'dev12', '2027-02-03', '2027-02-05', ['T202'], { pd: 3, componentId: 'c-afc', by: 'se1' });
  done('K2004', 'D20', '测试', '登录提醒', 't4', '2027-02-09', '2027-02-10', ['T201', 'T202'], {
    pd: 2,
    after: ['K2001', 'K2002', 'K2003'],
    by: 'se1'
  });
  K(
    'K2101', 'D21', '开发', '通知设置接口', 'dev4',
    run(TODAY, 2, {
      ratio: 50,
      pd: 2,
      plan: [TODAY, '2027-03-09'],
      serves: ['T211'],
      componentId: 'c-cle',
      srNo: 'SR-9005',
      arNos: ['AR-9005'],
      by: 'se1',
      reply: { how: '接', readyOn: '2027-03-09', reason: '', on: '2027-03-02', by: 'dlb' }
    })
  );
  K('K2102', 'D21', '开发', '通知设置 AndroidForB', null, {
    wait: true,
    sentOn: '2027-03-01',
    groupId: 'gcl',
    serves: ['T211'],
    componentId: 'c-afb',
    srNo: 'SR-9006',
    arNos: ['AR-9006'],
    by: 'se1'
  });
  K('K2103', 'D21', '测试', '通知设置', null, {
    wait: true,
    sentOn: '2027-03-01',
    groupId: 'gta',
    after: ['K2101', 'K2102'],
    serves: ['T211'],
    by: 'se1'
  });
  K(
    'K2201', 'D22', '开发', '表盘界面', 'dev12',
    run('2027-03-01', 5, {
      pd: 8,
      plan: ['2027-03-01', '2027-03-10'],
      serves: ['T221'],
      componentId: 'c-wfd',
      srNo: 'SR-9007',
      arNos: ['AR-9007'],
      by: 'se1'
    })
  );
  K('K2202', 'D22', '开发', '表盘接口', 'dev13', {
    state: '等开始',
    pd: 3,
    startOn: '2027-03-09',
    plan: ['2027-03-09', '2027-03-11'],
    serves: ['T221'],
    componentId: 'c-clf',
    srNo: 'SR-9008',
    arNos: ['AR-9008'],
    by: 'dlb'
  });
  K('K2203', 'D22', '测试', '表盘消息', null, {
    groupId: 'gtb',
    state: '等开始',
    count: 1,
    ownerId: 'tlb',
    pd: 3,
    startOn: '2027-03-12',
    plan: ['2027-03-12', '2027-03-16'],
    after: ['K2201', 'K2202'],
    serves: ['T221'],
    by: 'tl'
  });
  s.others.O1 = { id: 'O1', name: '线上问题值班', personId: 't4', groupId: 'gta', count: 1, ratio: 20, from: '2027-03-22', to: '2027-03-31' };

  /* ---------- 依赖 ---------- */
  const N = (id: Id, upKind: UpKind, upId: string, scope: string, down: Id[], cond: NeedCond, block: Id[], x: Partial<Need> = {}) => {
    s.needs[id] = Object.assign(
      { id, upKind, upId, scope, downTargetIds: down, cond, blockTaskIds: block, by: 'se1', on: '2027-02-24', past: [] },
      x
    );
  };
  N('N1', 'task', 'K104', '', ['T31'], '接口可联调', ['K302']);
  N('N2', 'sr', 'SR-2203', '', ['T4a'], '接口可联调', ['K402']);
  N('N3', 'sr', 'SR-2240', '', ['T9'], '接口可联调', ['K903']);
  N('N4', 'rr', 'RR-1095', '读通讯录前要先弹隐私授权', ['T12'], '接口可联调', ['K1203'], { by: 'pm2', on: '2027-03-01' });

  /* ---------- 测试轮次 ---------- */
  const R = (id: Id, testId: Id, no: number, result: Round['result'], on: Day, by: Id, x: Partial<Round>) => {
    s.rounds[id] = Object.assign(
      { id, testId, no, result, on, by, targetIds: s.tasks[testId].serves, report: '', reason: '', scope: '全部', fixIds: [] },
      x
    );
  };
  R('R1', 'K802', 1, '退回', '2027-03-02', 't2', { reason: '弱网下图片一直转圈，发不出去', report: 'BG-301', fixIds: ['K803'] });
  R('R2', 'K605', 1, '通过', '2027-03-02', 't3', { report: 'BG-298' });
  R('R3', 'K607', 1, '通过', '2027-02-23', 't4', { report: 'BG-271' });
  R('R4', 'K704', 1, '通过', Y, 't2', { report: 'BG-305' });
  R('R5', 'K108', 1, '通过', Y, 't3', { report: 'BG-304' });
  R('R6', 'K124', 1, '通过', '2027-02-15', 't1', { report: 'BG-260' });
  R('R7', 'K1702', 1, '通过', '2027-03-02', 't4', { report: 'BG-299' });

  /* ---------- 正式单据：只登记已经在看板上的，来源里更多 ---------- */
  const src = DATA.sourceRows,
    put: Record<string, [contentId: Id, serve: Id[]]> = {
      'SR-2200': ['C1', ['T1', 'T2']],
      'SR-2201': ['C1', ['T1']],
      'SR-2202': ['C1', ['T2']],
      'SR-2203': ['C2', ['T3', 'T4']],
      'SR-2204': ['C2', ['T3']],
      'SR-2205': ['C2', ['T4']],
      'SR-2206': ['C3', ['T5']],
      'SR-2207': ['C3', ['T6']],
      'SR-2101': ['C21', ['T21', 'T23']],
      'SR-2102': ['C21', ['T22', 'T24']],
      'SR-2211': ['C31', ['T31']],
      'SR-2212': ['C31', ['T32']],
      'SR-2213': ['C4', ['T4a']],
      'SR-2214': ['C5', ['T5a']],
      'SR-2215': ['C6', ['T61', 'T62', 'T63']],
      'SR-2216': ['C6', ['T62']],
      'SR-2217': ['C6', ['T63']],
      'SR-2218': ['C6', ['T61']],
      'SR-2219': ['C71', ['T71', 'T72']],
      'SR-2220': ['C8', ['T8']],
      'SR-2221': ['C9', ['T9']],
      'SR-2222': ['C11', ['T111']],
      'SR-2223': ['C11', ['T112']],
      'SR-2224': ['C12', ['T12']],
      'SR-2240': ['C13', []],
      'SR-2241': ['C13', []],
      'SR-2225': ['C14', []],
      'SR-2090': ['C17', ['T17']],
      'SR-9005': ['C210', ['T211']],
      'SR-9006': ['C210', ['T211']],
      'SR-9007': ['C220', ['T221']],
      'SR-9008': ['C220', ['T221']],
    };
  // 平台的一行登记成看板里的一条
  const got: Got = { by: 'se1', on: '2027-03-01', pull: null };
  const at = (r: SrRow) => {
    const componentId = COMPS.find(c => c[1] === r.compId)![0], up = r.up || '';
    return {
      name: r.name,
      compText: r.comp,
      verText: r.ver,
      componentId,
      hits: [{ how: 'RR', no: s.srs[up]?.rrNo || up }] satisfies Hit[],
      missing: '',
      got,
      versionId: r.ver ? ver(componentId, r.ver) : null
    };
  };
  for (const r of src().sr)
    if (put[r.no]) {
      const [contentId, serve] = put[r.no];
      const { demandId } = s.contents[contentId];
      s.srs[r.no] = { no: r.no, rrNo: r.up, up: '有', upGot: got, ...at(r), demandId, contentId, serve, managed: true };
    }
  // 看过了、只供查漏的，刷新不再当新的
  for (const [no, demandId] of [['SR-2232', 'D1'], ['SR-9017', 'D21'], ['SR-9018', 'D22']]) {
    const r = src().sr.find(k => k.no === no)!;
    s.srs[no] = { no, rrNo: r.up, up: '有', upGot: got, ...at(r), demandId, contentId: null, serve: [], managed: false };
  }
  for (const r of src().ar)
    if (r.up && s.srs[r.up])
      s.ars[r.no] = {
        no: r.no,
        srNo: r.up,
        up: '有',
        ...at(r),
        dev: r.dev,
        test: r.test,
        work: r.work,
        unit: r.unit,
        managed: s.srs[r.up].managed
      };
  for (const t of Object.values(s.tasks)) if (t.srNo) t.versionId = (s.srs[t.srNo] || {}).versionId || null;
  const last: RefreshAt = {
    run: null,
    pull: null,
    by: 'se1',
    on: '2027-03-01',
    scope: '全部',
    result: '取全了',
    part: '全部',
    more: false,
    text: `已取得全部数据，已核对 ${Object.keys(s.srs).length + Object.keys(s.ars).length} 条记录，未发现变化`
  };
  s.refresh.last = last;
  s.refresh.runs = [{ id: 'Q0', n: 0, ...last }];
  s.refresh.at = Object.fromEntries([
    ['all', last],
    ...Object.values(s.demands).filter(d => d.rr).map(
      d => [`rr:${d.rr}`, { ...last, none: !src().sr.some(r => r.up === d.rr) }]
    )
  ]);

  /* ---------- 改动记录 ---------- */
  const L = (on: Day, by: Id, demandId: Id, kind: string, id: Id, text: string, reason = '') => logs.push({
    id: `L${logs.length + 1}`,
    on, by,
    type: 'seed',
    kind,
    objId: id,
    demandId, text, reason,
    from: '看板'
  });
  L('2026-12-15', 'dm', 'D17', 'target', 'T17', '排期：深色模式 · Android 8.x 维护线，8.2');
  L('2027-01-11', 'pm1', 'D1', 'demand', 'D1', '提出需求，未关联 RR');
  L('2027-01-15', 'dm', 'D17', 'target', 'T17', '调整计划：深色模式 · Android 8.x 维护线，8.2 → 8.5', '适配机型比预想的多');
  L('2027-01-15', 'dm', 'D1', 'content', 'C1', '排期：基础收发，Android 主线 · 9.2、iOS 主线 · 9.0');
  L('2027-01-18', 'dev4', 'D1', 'task', 'K121', '开始：收发接口开发');
  L('2027-01-22', 'pm1', 'D1', 'demand', 'D1', '关联 RR-1042，已有计划和投入均保留');
  L('2027-02-16', 'dm', 'D2', 'target', 'T24', '调整计划：群文件 · iOS 主线，9.0 → 9.0.1', '封版前大文件上传未完成测试');
  L('2027-02-18', 'dm', 'D1', 'content', 'C2', '排期：多端同步，Android 主线 · 9.3、iOS 主线 · 9.2。iOS 主线晚于期望 1 个班次，产品甲已同意');
  L('2027-02-22', 'se1', 'D1', 'content', 'C3', '添加交付内容“消息撤回”');
  L('2027-02-24', 'dm', 'D17', 'target', 'T17', '调整计划：深色模式 · Android 8.x 维护线，8.5 → 8.5.1', '8.5 封版前未合入，改为补丁发布');
  L('2027-02-25', 'dm', 'D1', 'shift', 'am-9.2', '确认发布：Android 主线 · 9.2，基础收发已交付');
  L('2027-02-26', 'dm', 'D1', 'shift', 'im-9.0', '确认发布：iOS 主线 · 9.0，基础收发已交付');
  L('2027-03-02', 'dm', 'D6', 'shift', 'a8-8.5', '确认发布：Android 8.x 维护线 · 8.5，消息搜索已交付');
  L('2027-03-02', 't2', 'D8', 'task', 'K802', '第 1 轮测试已退回', '弱网下图片一直转圈，发不出去');
  L(Y, 'dm', 'D2', 'shift', 'im-9.0.1', '确认发布：iOS 主线 · 9.0.1，群文件已交付');
  L(Y, 'dm', 'D1', 'target', 'T5', '登记代码已合入：消息撤回 · Android 主线');
  L(Y, 'dm', 'D17', 'target', 'T17', '确认上车：深色模式 · Android 8.x 维护线，8.5.1');
  notices.push({
    id: 'M1',
    to: 'dev3',
    on: '2027-03-02',
    by: 't2',
    text: '测试已退回：图片压缩开发，请确认返修安排',
    link: { kind: 'task', id: 'K803' },
    read: false
  });
  notices.push({
    id: 'M2',
    to: 'adm',
    on: Y,
    by: null,
    text: '新申请待审批：开发 9，申请角色包含开发组长',
    link: { page: 'settings', params: { tab: 'roles' } },
    read: false
  });
  return { state: s, logs, notices };
};
