// 模拟的平台，只读。DATA.platform 是它怎么回答一句问话：七项能力，各问各的，照实说结论（core/source.js 的 ask 是唯一的入口）。
// DATA.sourceRows(mode, modes) 是“平台上的样子”，带着本版不用的日期、状态、评审字段（raw），出了 ask 就没有了。
// modes 是以前切到过的情况：平台上变过的就一直是变过的，再切到别的也不会退回去。
import type { Answer } from '../plan/ctx.ts';
import type { PullResult } from '../plan/types.ts';
import { data as DATA } from './data.ts';

/** 来源上的一行。raw 里是看板不取的 */
export interface RrRow { no: string; name: string; raw: Record<string, string> }
export interface SrRow extends RrRow {
  kind: 'SR' | 'AR';
  id: string;
  up: string | null;
  compId: string;
  comp: string;
  project: string;
  verId: string | null;
  ver: string;
}
export interface ArRow extends SrRow { dev: string[]; test: string[]; work: number | null; unit: string }
export interface VerRow { id: string | null; comp: string; no: string }

const A = 'PC-101', I = 'PC-102', K = 'PC-103', M = 'PC-201', U = 'PC-202', H = 'PC-203';
// 平台目录。部件：[平台标识, 名称, 项目]
const COMP: [id: string, name: string, project: string][] = [
  [A, 'Android 客户端', '客户端项目'],
  [I, 'iOS 客户端', '客户端项目'],
  [K, '桌面客户端', '客户端项目'],
  [M, '消息服务', '服务端项目'],
  [U, '账号服务', '服务端项目'],
  [H, '推送服务', '服务端项目'],
  ['PC-901', 'IOSForA', '项目甲'],
  ['PC-902', 'AndroidForB', '项目甲'],
  ['PC-903', 'AndroidForC', '项目甲'],
  ['PC-904', 'CloudE', '项目甲'],
  ['PC-905', 'WearForD', '项目甲'],
  ['PC-906', 'CloudF', '项目甲'],
  ['PC-907', 'TvForG', '项目甲'],
  ['PC-908', 'CloudH', '项目甲'],          // 和看板没关系的
];
// 部件版本：[平台标识（可空）, 部件, 版本名]
type VerLine = [id: string | null, comp: string, no: string];
const VER: VerLine[] = [
  ...[
    [A, 'V8.5 V8.6 V8.7 V8.8 V9.2 V9.3 V9.4 V9.5 V9.8'],
    [I, 'V9.0 V9.1 V9.2'],
    [K, 'V1.0'],
    [M, 'V3.1 V3.2 V3.3 V3.4 V3.5'],
    [U, 'V5.1 V5.2'],
    [H, 'V3.2']
  ].flatMap(([c, l]) => l.split(' ').map((v, i): VerLine => [`PV-${c.slice(3)}${i}`, c, v])),
  ['PV-9011', 'PC-901', '1.0.10.300'],
  ['PV-9012', 'PC-901', '1.0.9.200'],
  ['PV-9021', 'PC-902', '2.0.30.300'],
  ['PV-9022', 'PC-902', '2.0.29.100'],
  [null, 'PC-902', '2.0.31.100'],     // 和 PV-9031、PV-9071 同号；最后一个只有显示名，没有标识
  ['PV-9031', 'PC-903', '2.0.30.300'],
  ['PV-9032', 'PC-903', '2.0.29.100'],
  ['PV-9041', 'PC-904', '1.0.199.399'],
  ['PV-9042', 'PC-904', '1.0.198.120'],
  ['PV-9043', 'PC-904', '1.0.1999.30399-hotfix.20270312'],   // 第一个 A、B 两列都用
  ['PV-9051', 'PC-905', '3.0.30.300'],
  ['PV-9052', 'PC-905', '3.0.31.100'],
  ['PV-9053', 'PC-905', '3.0.29.100'],
  ['PV-9061', 'PC-906', '2.3.4.5'],
  ['PV-9062', 'PC-906', '2.3.4.4'],
  ['PV-9071', 'PC-907', '2.0.30.300'],
];
// CloudH 有六十多个版本，新的在前，看候选特别多的时候好不好选。中间夹三个长的；1.0.199.399 和 CloudE 的同号
const HOT: Record<number, string> = {
  201: '1.0.2019.30120-hotfix.20270219',
  188: '1.0.1889.30240-hotfix.20261120',
  167: '1.0.1679.30180-hotfix.20260626'
};
for (let n = 203; n > 141; n--) {
  if (HOT[n]) VER.push([`PV-908${n}9`, 'PC-908', HOT[n]]);
  VER.push(n === 199 ? ['PV-9081', 'PC-908', '1.0.199.399'] : [`PV-908${n}`, 'PC-908', `1.0.${n}.${100 + (n % 5) * 60}`]);
}
// 另外四十个和看板没关系的部件，各三到六个版本。有几个版本号和上面的一样，光看版本号分不出是谁的，要搜
const TWIN: Record<number, string> = { 3: '2.3.4.5', 9: '3.0.30.300', 16: '1.0.10.300', 27: '1.0.199.399' };
['Android', 'IOS', 'Tv', 'Wear', 'Car', 'Cloud', 'Web', 'Pad']
  .flatMap(k => ['J', 'K', 'L', 'M', 'N'].map(x => (k === 'Cloud' ? k + x : `${k}For${x}`)))
  .forEach((name, i) => {
    COMP.push([`PC-${920 + i}`, name, `项目${'乙丙丁戊'[i % 4]}`]);
    for (let n = 0; n < 3 + (i % 4); n++)
      VER.push([
        `PV-${920 + i}${n}`,
        `PC-${920 + i}`,
        n === 1 && TWIN[i] ? TWIN[i] : `${1 + (i % 4)}.${i % 3}.${10 + i + n}.${100 * (n + 1)}`
      ]);
  });
const RR: [no: string, name: string][] = [
  ['RR-1042', '统一消息能力'],
  ['RR-1018', '群聊基础能力'],
  ['RR-1056', '消息置顶与免打扰'],
  ['RR-1060', '老机型消息同步'],
  ['RR-1049', '弱网重连优化'],
  ['RR-1038', '消息搜索'],
  ['RR-1063', '消息卡片'],
  ['RR-1047', '图片发送压缩'],
  ['RR-1071', '登录安全升级'],
  ['RR-1095', '账号中心升级'],
  ['RR-1090', '多语言适配'],
  ['RR-1082', '通讯录改版'],
  ['RR-1088', '消息归档'],
  ['RR-0975', '深色模式'],
  // 下面这些看板上还没有
  ['RR-1103', '离线消息补拉'],
  ['RR-1120', '语音转文字'],
  ['RR-1125', '消息收藏'],
  ['RR-1126', '推送通道整理'],
  ['RR-1130', '桌面端消息接入'],
  // 火车 A、B、C 的
  ['RR-9001', '消息同步'],
  ['RR-9002', '通知设置'],
  ['RR-9003', '表盘消息'],
  ['RR-9004', '旧版同步'],
  ['RR-9005', '电视端首页'],
  ['RR-9006', '消息翻译'],
  ['RR-9007', '同步加速'],
  ['RR-9008', '断网续传'],
  ['RR-9009', '接口限流'],
  ['RR-8990', '登录提醒'],
];
// [号, RR, 名称, 部件, 版本]
const SR: [no: string, up: string | null, name: string, comp: string, ver: string][] = [
  ['SR-2200', 'RR-1042', '收发接口', M, 'V3.1'],
  ['SR-2201', 'RR-1042', '基础收发（Android）', A, 'V9.2'],
  ['SR-2202', 'RR-1042', '基础收发（iOS）', I, 'V9.0'],
  ['SR-2203', 'RR-1042', '多端同步接口', M, 'V3.2'],
  ['SR-2204', 'RR-1042', '多端同步（Android）', A, 'V9.3'],
  ['SR-2205', 'RR-1042', '多端同步（iOS）', I, 'V9.2'],
  ['SR-2206', 'RR-1042', '消息撤回（Android）', A, 'V9.3'],
  ['SR-2207', 'RR-1042', '消息撤回（iOS）', I, 'V9.2'],
  ['SR-2232', 'RR-1042', '多端草稿', A, 'V9.5'],
  ['SR-2101', 'RR-1018', '群公告和群文件（Android）', A, 'V9.2'],
  ['SR-2102', 'RR-1018', '群公告和群文件（iOS）', I, 'V9.0'],
  ['SR-2211', 'RR-1056', '置顶与免打扰（iOS）', I, 'V9.1'],
  ['SR-2212', 'RR-1056', '置顶与免打扰（Android）', A, 'V9.4'],
  ['SR-2213', 'RR-1060', '老机型消息同步', A, 'V8.7'],
  ['SR-2214', 'RR-1049', '弱网重连', A, 'V8.6'],
  ['SR-2215', 'RR-1038', '搜索接口', M, 'V3.1'],
  ['SR-2216', 'RR-1038', '搜索（Android）', A, 'V9.3'],
  ['SR-2217', 'RR-1038', '搜索（iOS）', I, 'V9.1'],
  ['SR-2218', 'RR-1038', '搜索（8.x）', A, 'V8.5'],
  ['SR-2219', 'RR-1063', '消息卡片', A, 'V9.3'],
  ['SR-2220', 'RR-1047', '图片压缩', A, 'V9.3'],
  ['SR-2221', 'RR-1071', '登录安全', A, 'V9.3'],
  ['SR-2240', 'RR-1095', '登录票据接口', U, 'V5.1'],
  ['SR-2241', 'RR-1095', '隐私授权接口', U, 'V5.2'],
  ['SR-2222', 'RR-1090', '多语言（Android）', A, 'V9.4'],
  ['SR-2223', 'RR-1090', '多语言（iOS）', I, 'V9.2'],
  ['SR-2224', 'RR-1082', '通讯录（iOS）', I, 'V9.2'],
  ['SR-2225', 'RR-1088', '归档任务', M, 'V3.3'],
  ['SR-2090', 'RR-0975', '深色模式', A, 'V8.5'],
  ['SR-2250', 'RR-1103', '离线补拉（Android）', A, 'V9.3'],
  ['SR-2261', 'RR-1125', '收藏接口', M, 'V3.3'],
  ['SR-2270', 'RR-1126', '推送通道', H, 'V3.2'],
  ['SR-2301', 'RR-1130', '桌面端收发', K, 'V1.0'],
  ['SR-2302', 'RR-1130', '桌面端接入接口', M, 'V3.5'],
  ['SR-9001', 'RR-9001', '同步接口', 'PC-904', '1.0.199.399'],              // A、B 共用，只接一次
  ['SR-9002', 'RR-9001', '消息同步 IOSForA', 'PC-901', '1.0.10.300'],
  ['SR-9003', 'RR-9001', '消息同步 AndroidForB', 'PC-902', '2.0.30.300'],
  ['SR-9004', 'RR-9001', '消息同步 AndroidForC', 'PC-903', '2.0.30.300'],
  ['SR-9005', 'RR-9002', '通知设置接口', 'PC-904', '1.0.199.399'],          // 同一个 CloudE 版本，只服务 A
  ['SR-9006', 'RR-9002', '通知设置 AndroidForB', 'PC-902', '2.0.30.300'],
  ['SR-9007', 'RR-9003', '表盘消息', 'PC-905', '3.0.30.300'],
  ['SR-9008', 'RR-9003', '表盘接口', 'PC-906', '2.3.4.5'],
  ['SR-9009', 'RR-9004', '旧版同步接口', 'PC-904', '1.0.198.120'],
  ['SR-9010', 'RR-9005', '电视端首页', 'PC-907', '2.0.30.300'],
  ['SR-9011', 'RR-9007', '同步加速', 'PC-904', ''],                         // 没排版本，按版本查不到
  ['SR-9012', 'RR-9008', '断网续传接口', 'PC-906', '2.3.4.5'],
  ['SR-9013', 'RR-9009', '接口限流', 'PC-906', '2.3.4.5'],
  ['SR-9014', null, '日志清理', 'PC-906', '2.3.4.5'],                       // 没写上级
  ['SR-9016', 'RR-9004', '旧版同步热修', 'PC-904', '1.0.1999.30399-hotfix.20270312'],
  ['SR-9017', 'RR-9002', '通知分组', 'PC-902', '2.0.31.100'],               // 版本没有标识
  ['SR-9018', 'RR-9003', '表盘快捷回复', 'PC-905', '3.0.31.100'],           // 手填这个版本查得到它
];
// [号, SR, 名称, 部件, 版本, 开发, 测试, 工作量, 单位]。开发、测试可以有几个人，给出去的都是一组
type Names = string | string[];
type ArCells = [no: string, up: string, name: string, comp: string, ver: string, dev: Names, test: Names, work: number | null, unit: string];
const AR: ArCells[] = [
  ['AR-5100', 'SR-2200', '收发接口', M, 'V3.1', '开发 4', '测试 1', 10, '人天'],
  ['AR-5101', 'SR-2201', '收发界面', A, 'V9.2', '开发 1', '测试 1', 13, '人天'],
  ['AR-5102', 'SR-2202', '收发界面', I, 'V9.0', '开发 8', '测试 1', 13, '人天'],
  ['AR-5117', 'SR-2203', '同步接口', M, 'V3.2', '开发 4', '测试 1', 8, '人天'],
  ['AR-5119', 'SR-2204', '多端同步界面', A, 'V9.3', '开发 1', '测试 1', 8, '人天'],
  ['AR-5120', 'SR-2205', '多端同步界面', I, 'V9.2', '开发 3', '测试 3', 3, '人天'],
  ['AR-5121', 'SR-2206', '撤回', A, 'V9.3', '开发 2', '测试 3', 5, '人天'],
  ['AR-5122', 'SR-2207', '撤回', I, 'V9.2', '开发 8', '测试 3', 3, '人天'],
  ['AR-5133', 'SR-2232', '草稿同步', A, 'V9.5', '开发 1', '测试 1', 6, '人天'],
  ['AR-5011', 'SR-2101', '群公告和群文件', A, 'V9.2', '开发 2', '测试 2', 34, '人天'],
  ['AR-5012', 'SR-2102', '群公告和群文件', I, 'V9.0', '开发 3', '测试 2', 34, '人天'],
  ['AR-5141', 'SR-2211', '置顶与免打扰', I, 'V9.1', '开发 3', '测试 2', 3, '人天'],
  ['AR-5142', 'SR-2212', '置顶与免打扰', A, 'V9.4', '开发 6', '测试 2', 4, '人天'],
  ['AR-5143', 'SR-2213', '老机型同步', A, 'V8.7', '开发 3', '测试 2', 4, '人天'],
  ['AR-5144', 'SR-2214', '弱网重连', A, 'V8.6', '开发 3', '测试 3', 3, '人天'],
  ['AR-5145', 'SR-2215', '搜索接口', M, 'V3.2', '开发 7', '测试 1', 12, '人天'],
  ['AR-5146', 'SR-2216', '搜索', A, 'V9.3', '开发 8', '测试 1', 7, '人天'],
  ['AR-5147', 'SR-2217', '搜索', I, 'V9.1', '开发 6', '测试 3', 7, '人天'],
  ['AR-5148', 'SR-2218', '搜索', A, 'V8.5', '开发 1', '测试 4', 6, '人天'],
  ['AR-5149', 'SR-2219', '卡片布局', A, 'V9.3', '开发 2', '测试 4', 5, '人天'],
  ['AR-5150', 'SR-2219', '卡片按钮', A, 'V9.3', '开发 6', '测试 2', 3, '人天'],
  ['AR-5151', 'SR-2220', '图片压缩', A, 'V9.3', '开发 3', '测试 2', 5, '人天'],
  ['AR-5152', 'SR-2221', '登录安全', A, 'V9.3', '开发 6', '测试 2', 2, '人天'],
  ['AR-5160', 'SR-2240', '登录票据接口', U, 'V5.1', '开发 7', '测试 1', 8, '人天'],
  ['AR-5161', 'SR-2241', '隐私授权接口', U, 'V5.2', '开发 5', '测试 1', 5, '人天'],
  ['AR-5153', 'SR-2222', '多语言', A, 'V9.4', '开发 6', '测试 4', 40, ''],
  ['AR-5154', 'SR-2223', '多语言', I, 'V9.2', '开发 8', '测试 4', 5, '人天'],
  ['AR-5155', 'SR-2224', '通讯录', I, 'V9.2', '外部 A', '测试 3', 6, '人天'],
  ['AR-5156', 'SR-2225', '归档任务', M, 'V3.3', '开发 7', '', 16, '人天'],
  ['AR-4990', 'SR-2090', '深色模式', A, 'V8.5', '开发 1', '测试 4', 15, '人天'],
  ['AR-5170', 'SR-2250', '补拉逻辑', A, 'V9.3', '开发 2', '测试 4', 5, '人天'],
  ['AR-5171', 'SR-2250', '补拉开关', A, 'V9.3', '开发 8', '测试 4', 1, '人天'],
  ['AR-5181', 'SR-2261', '收藏接口', M, 'V3.2', '开发 5', '测试 1', 4, '人天'],
  ['AR-5182', 'SR-2270', '推送通道', H, 'V3.2', '开发 7', '', 6, '人天'],
  ['AR-5190', 'SR-2299', '历史消息清理', M, 'V3.2', '开发 4', '', 2, '人天'],   // 父项取不到
  ['AR-5301', 'SR-2301', '桌面端收发界面', K, 'V1.0', '开发 8', '测试 4', 6, '人天'],
  ['AR-5302', 'SR-2301', '桌面端通知', K, 'V1.0', '开发 2', '测试 4', 3, '人天'],
  ['AR-5303', 'SR-2302', '桌面端接入接口', M, 'V3.4', '开发 5', '测试 4', 4, '人天'],
  ['AR-9001', 'SR-9001', '同步接口', 'PC-904', '1.0.199.399', '开发 10', '测试 1', 7, '人天'],
  ['AR-9002', 'SR-9002', '同步界面', 'PC-901', '1.0.10.300', '开发 2', '', 2, '人·天'],
  ['AR-9003', 'SR-9003', '同步界面', 'PC-902', '2.0.30.300', '开发 12', '', 2, '人·天'],      // 名单里有两个开发 12
  ['AR-9004', 'SR-9004', '同步界面', 'PC-903', '2.0.30.300', '外部 B', '', 3, '人·天'],       // 名单里没有
  ['AR-9005', 'SR-9005', '通知设置接口', 'PC-904', '1.0.199.399', '开发 4', '', 12, ''],      // 没写单位
  ['AR-9006', 'SR-9006', '通知设置界面', 'PC-902', '2.0.30.300', '', '', null, ''],           // 人和工作量都没有
  ['AR-9007', 'SR-9007', '表盘界面', 'PC-905', '3.0.30.300', '开发 8', '', 4, '人·天'],
  ['AR-9008', 'SR-9008', '表盘接口', 'PC-906', '2.3.4.5', '开发 5', '', 3, '人·天'],
  ['AR-9009', 'SR-9009', '旧版同步接口', 'PC-904', '1.0.198.120', '开发 4', '测试 1', 10, '人·天'],
  ['AR-9010', 'SR-9010', '电视端首页', 'PC-907', '2.0.30.300', '开发 1', '', 9, '人·天'],
  ['AR-9012', 'SR-9012', '断网续传接口', 'PC-906', '2.3.4.5', ['开发 5', '开发 7'], '', 4, '人·天'],
  ['AR-9013', 'SR-9013', '接口限流', 'PC-906', '2.3.4.5', '开发 7', '', 2, '人·天'],
  ['AR-9014', 'SR-9014', '日志清理', 'PC-906', '2.3.4.5', '开发 7', '', 1, '人·天'],
  ['AR-9015', 'SR-9008', '表盘接口联调', 'PC-905', '3.0.30.300', '开发 8', '', 1, '人·天'],    // 部件和上级 SR 不同
  ['AR-9016', 'SR-9016', '旧版同步热修', 'PC-904', '1.0.1999.30399-hotfix.20270312', '开发 4', '', 1, '人·天'],
  ['AR-9017', 'SR-9017', '通知分组', 'PC-902', '2.0.31.100', '开发 6', '', 3, '人·天'],
  ['AR-9018', 'SR-9018', '表盘快捷回复', 'PC-905', '3.0.31.100', '开发 8', '', 3, '人·天'],
];
const team = (v: Names): string[] => (v ? [v].flat() : []);
const comps = COMP.map(([id, name, project]) => ({ id, name, project })), vers = VER.map(([id, comp, no]) => ({ id, comp, no }));
// 一行上写的部件和版本：显示名原文，标识有才带
const place = (id: string, ver: string) => {
  const c = comps.find(k => k.id === id)!, v = vers.find(k => k.comp === id && k.no === ver);
  return { compId: id, comp: c.name, project: c.project, verId: v ? v.id : null, ver };
};
DATA.sourceDir = () => ({ comps, vers });
// 平台上还有这些字段，看板不取：业务日期、流程状态、评审
const raw = (i: number) => ({
  流程状态: ['评审中', '开发进行中', '已转测'][i % 3],
  计划完成: '2027-03-2' + (i % 9),
  评审结论: ['通过', '有条件通过'][i % 2],
  DOR1: '2027-02-1' + (i % 9)
});

// no：这种情况下平台没有哪几项能力
DATA.sourceModes = [
  { id: 'normal', name: '全部能力可用', note: '可搜索部件、列出版本、查询上下级' },
  { id: 'nover', name: '不提供版本列表', note: '部件和版本号需手动填写，仍可查询', no: ['搜部件', '列版本', '核实版本'] },
  { id: 'rronly', name: '仅可查看 RR 本身', note: '不提供 RR 的下级 SR、AR，仍可按部件版本查询', no: ['列SR', '列AR'] },
  { id: 'noauth', name: '部分上级无权查看', note: '部分单据无权查看，可查到下级，无法查看上级' },
  { id: 'missing', name: '仅取得部分数据', note: '部分记录未返回或连接中断，可继续获取' },
  { id: 'unsure', name: '未说明数据是否齐全', note: '仅返回查到的记录，不提供总数，也不说明缺少哪些。实际 DevOps 最可能是这种情况' },
  { id: 'down', name: '无法连接', note: 'DevOps 暂时不可用' },
  { id: 'newAr', name: '新增 SR、AR', note: '“统一消息能力”新增 1 个 SR、2 个 AR；“语音转文字”已拆分出 SR、AR' },
  { id: 'version', name: '部件版本变更', note: '多端同步（Android）由 V9.3 改为 V9.4；1 个 AR 改为未关联班次的版本' },
  { id: 'people', name: '人员和工作量变更', note: 'AR-5119 的开发人员已更换，工作量增加' },
  { id: 'parent', name: '归属变更', note: '消息撤回（iOS）改属“消息收藏”；通知设置界面的上级 SR 已更换' },
];

DATA.sourceRows = (mode = 'normal', modes = []) => {
  const on = (m: string) => mode === m || modes.includes(m);
  const rr = RR.map(([no, name], i) => ({ no, name, raw: raw(i) }));
  const srRow = (no: string, up: string | null, name: string, comp: string, ver: string, n: number): SrRow => (
    { kind: 'SR', id: `PW-${no}`, no, up, name, ...place(comp, ver), raw: raw(n) }
  );
  const sr = SR.map(([no, up, name, comp, ver], i) => srRow(no, up, name, comp, ver, i + 1));
  const ar = AR.map(([no, up, name, comp, ver, dev, test, work, unit], i): ArRow => ({
    kind: 'AR',
    id: `PW-${no}`,
    no, up, name,
    ...place(comp, ver),
    dev: team(dev),
    test: team(test),
    work, unit,
    raw: raw(i + 2)
  }));
  const S = (no: string) => sr.find(x => x.no === no)!, R = (no: string) => ar.find(x => x.no === no)!;
  const addS = (no: string, r: string, name: string, comp: string, ver: string) => sr.push(srRow(no, r, name, comp, ver, 1));
  const addA = (no: string, s: string, name: string, comp: string, ver: string, dev: string, test: string, work: number) => ar.push({
    kind: 'AR',
    id: `PW-${no}`,
    no,
    up: s,
    name,
    ...place(comp, ver),
    dev: team(dev),
    test: team(test),
    work,
    unit: '人天',
    raw: raw(2)
  });
  if (on('newAr')) {
    addA('AR-5131', 'SR-2204', '多端已读同步', A, 'V9.3', '开发 6', '测试 1', 2);
    addS('SR-2230', 'RR-1042', '消息漫游接口', M, 'V3.3');
    addA('AR-5132', 'SR-2230', '消息漫游接口', M, 'V3.3', '开发 4', '测试 1', 6);
    addS('SR-2260', 'RR-1120', '语音转文字（Android）', A, 'V9.4');
    addA('AR-5180', 'SR-2260', '语音转文字', A, 'V9.4', '开发 2', '测试 3', 6);
    R('AR-5120').name = '多端同步界面（含平板）';
  }
  if (on('version'))
    for (const [r, v] of [[S('SR-2204'), 'V9.4'], [R('AR-5119'), 'V9.4'], [R('AR-5142'), 'V9.8']] as const) Object.assign(r, place(A, v));
  if (on('people')) {
    R('AR-5119').dev = ['开发 2'];
    R('AR-5119').work = 12;
    R('AR-5153').dev = ['开发 8'];
  }
  if (on('parent')) {
    S('SR-2207').up = 'RR-1125';
    R('AR-9006').up = 'SR-9003';
  }
  return { rr, sr, ar };
};

const HIDE = ['SR-2203', 'AR-5117', 'SR-9012', 'RR-9009'], SHORT = ['AR-5121', 'SR-9004'], CUT = ['RR-9003'];
// p.from：上次答复里给的记号，接着取的时候带回来
DATA.platform = (what, p, mode, modes) => {
  const say = (result: PullResult, items: Answer['items'] = [], o?: Partial<Answer>): Answer => (
      { result, items, missing: [], total: null, more: null, ...o }
    ),
    off = say('没连上', [], { more: '从头' });
  if (mode === 'down') return off;
  const d = DATA.sourceRows(mode, modes),
    all = [...d.sr, ...d.ar],
    hid = (no: string) => mode === 'noauth' && HIDE.includes(no),
    part = (l: string[]) => (no: string) => mode === 'missing' && !p.from && l.includes(no),
    short = part(SHORT),
    cut = part(CUT);
  // 查空了：只有上级明明在、平台说它下面 0 个，才答“确实没有”。号、版本、名字对不上的，分不开是没有、看不到，还是写法不一样
  const blank = () => say('说不准全不全'), vague = mode === 'unsure', mute = (no: string) => vague && no === 'RR-9009';   // vague：什么都不说清，看不到的也不提
  // 一张单子：看不到的平台不提，所以说不准全不全；没翻完的说得出一共几条
  const list = (rows: { no: string }[]) => {
    const a = rows.filter(r => !hid(r.no) && !short(r.no));
    return mode === 'noauth' || vague ? say('说不准全不全', a)
      : a.length < rows.length ? say('取到一部分', a, { total: rows.length, more: '下一页' })
      : a.length ? say('取全了', a, { total: a.length })
      : say('确实没有', [], { total: 0 });
  };
  const full = (a: Answer['items']) => (a.length && !vague ? say('取全了', a, { total: a.length }) : say('说不准全不全', a)),
    nos = (rows: SrRow[]) => rows.map(r => ({ no: r.no })),
    isComp = (id: string, name: string) => (p.comp?.id ? p.comp.id === id : p.comp?.name === name),
    no = p.no || '';
  if (what === '看RR') {
    const r = d.rr.find(k => k.no === no);
    return !r || mute(no) ? blank()
      : hid(no) ? say('没权限', [], { missing: [{ no, why: '没权限' }] })
      : cut(no) ? off
      : say('取全了', [r]);
  }
  if (what === '列SR') return cut(no) ? off : d.rr.some(r => r.no === no) ? list(nos(d.sr.filter(r => r.up === no))) : blank();
  if (what === '列AR') return d.sr.some(r => r.no === no) ? list(nos(d.ar.filter(r => r.up === no))) : blank();
  if (what === '按编号看') {
    const asked = p.nos || [],
      got = asked.flatMap(no => all.find(r => r.no === no) || []).filter(r => !hid(r.no) && !(short(r.no) && r.kind === 'AR')),
      miss = asked.filter(no => !got.some(r => r.no === no)).map(no => ({ no, why: hid(no) ? '没权限' as const : '没取到' as const }));
    if (vague) return say('说不准全不全', got);
    return say(!miss.length ? '取全了' : '取到一部分', got, { missing: miss, more: miss.some(k => short(k.no)) ? '下一批' : null });
  }
  if (what === '按版本查') {
    const a = all.filter(r => isComp(r.compId, r.comp) && (p.ver?.id ? r.verId === p.ver.id : !!r.ver && r.ver === p.ver?.no));
    return a.length ? list(a) : blank();
  }
  if (what === '列版本')
    return full(vers.filter(v => comps.some(c => c.id === v.comp && isComp(c.id, c.name))).map(v => ({ id: v.id, no: v.no })));
  if (what === '核实版本') {
    const a = vers.filter(v => comps.some(c => c.id === v.comp && isComp(c.id, c.name)) && (p.ver?.id ? v.id === p.ver.id : v.no === p.ver?.no));
    return a.length ? full(a.map(v => ({ id: v.id, no: v.no }))) : vague ? blank() : say('确实没有', [], { total: 0 });
  }
  // 搜部件：名字、项目里有这几个字。按版本号横着搜所有部件，平台没有这项能力
  const w = (p.text || '').toLowerCase();
  return full(
    comps.filter(c => `${c.name} ${c.project}`.toLowerCase().includes(w)).map(c => ({ id: c.id, name: c.name, project: c.project }))
  );
};
