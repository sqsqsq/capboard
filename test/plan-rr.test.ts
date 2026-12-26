// U-06 RR 号的写法：提需求、关联 RR、按 RR 引入用同一个判断。认得出的改好，认不出的提醒、不拦
import { CB, act, eq, fresh, go, list, no, noBadText, ok, st, t } from './support/plan-check.ts';
import { now, use, type Ctx } from '../src/plan/ctx.ts';
import { rrExample, rrNo } from '../src/plan/source.ts';
import { noDocs } from './support/source.ts';

const odd = (text: string, like = 'RR-1103') => `“${text}”与 RR 号的写法（例如 ${like}）不同，是否仍要登记？`;
/** 换一个来源给的例子、换一批以前取到的，看认成什么 */
const as = (change: Partial<Ctx>, texts: string[]) => {
  const was = now();
  use({ ...was, ...change });
  try {
    return texts.map(text => rrNo(text).odd ? '提醒' : rrNo(text).no);
  } finally { use(was); }
};

t('U-06 大小写、空格、横线、全角写得不一样的认得出；别的原样留着', () => {
  fresh();
  const same = ['rr 1104', 'RR1104', ' Rr_1104 ', 'RR－1104', 'ｒｒ—１１０４', 'RR-1104'];
  eq(same.map(text => rrNo(text)), same.map(() => ({ no: 'RR-1104', odd: '' })));
  eq(rrNo('abc'), { no: 'abc', odd: odd('abc') });
  eq(['1104', 'SR-1104', 'RR-11x4', 'RR-'].map(text => rrNo(text).odd), ['1104', 'SR-1104', 'RR-11x4', 'RR-'].map(text => odd(text)));
  eq([rrNo(''), rrNo(null)], [{ no: '', odd: '' }, { no: '', odd: '' }], '没填不提醒');
});

t('U-06 单号的写法不写死：来源给了例子照例子，没给照以前取到过的', () => {
  fresh();
  // 刚接上，还没有取到过单据
  const none = structuredClone(st());
  noDocs(none);
  const platform = (example: string) => ({ platform: { key: '内网', able: [], example }, state: none });
  eq(as(platform('RR20270001'), ['RR20270304', 'rr-20270304', 'abc']), ['RR20270304', 'RR20270304', '提醒']);
  eq(as(platform('20270001'), ['20270304', ' 2027 0304', 'RR-1104']), ['20270304', '20270304', '提醒']);
  eq(as(platform('REQ-2027-001'), ['REQ-2027-002', 'RR-1104']), ['REQ-2027-002', '提醒']);
  const [one] = list(st().srs);
  const got = (rr: string) => ({ platform: undefined, state: { ...none, srs: { [one.no]: { ...one, rrNo: rr } } } });
  eq(as(got('RR20270001'), ['rr 20270304']), ['RR20270304']);
  eq(as({ platform: undefined, state: none }, ['rr1104']), ['rr1104'], '什么都没取到过');
  eq(rrExample(), 'RR-1103');
  const mine = { ...none, srs: { [one.no]: { ...one, rrNo: 'RR-1', bound: { by: 'se1', on: st().today } } } };
  eq(as({ platform: undefined, state: mine }, ['RR9001']), ['RR9001'], '人工归入的，上级是人填的号，不算取到过');
});

t('R-31 平台不止一种写法：合哪一种都照原样；都不合的改成主要的那一种', () => {
  fresh();
  const [one] = list(st().srs), none = structuredClone(st());
  noDocs(none);
  const srs = Object.fromEntries(['RR9001', 'RR-9002', 'RR-9003', 'ABC-7'].map((rr, i) => [`S${i}`, { ...one, no: `S${i}`, rrNo: rr }]));
  const texts = ['RR9105', 'RR-9105', 'rr 9105', 'abc8', 'XY-1'], had = { platform: undefined, state: { ...none, srs } };
  eq(as(had, texts), ['RR9105', 'RR-9105', 'RR-9105', 'ABC-8', '提醒']);
  eq(as({ ...had, platform: { key: '内网', able: [], example: 'RR1' } }, texts), ['RR9105', 'RR-9105', 'RR9105', 'ABC-8', '提醒']);
});

t('Q-5 不知道平台怎么写：填什么存什么，不改写、不提醒；一个数字都没有的才提醒，仍能登记', () => {
  fresh();
  noDocs(st());
  CB.store.setMe('pm1');
  const add = (rr: string) => ({ ...CB.act.form('demand.create', {}).vals, name: `需求 ${rr}`, rr });
  for (const [typed, rr] of [['RR9001', 'RR9001'], ['20270304', '20270304'], ['REQ-2027-002', 'REQ-2027-002'], [' rr1104 ', 'rr1104']]) {
    const { warnings, changes } = CB.act.preview('demand.create', add(typed));
    eq([warnings, changes.filter(text => text.includes('RR 号按'))], [[], []], typed);
    go('pm1', 'demand.create', {}, { name: `需求 ${rr}`, rr: typed });
    eq(list(st().demands).at(-1)!.rr, rr);
  }
  eq(CB.act.preview('demand.create', add('abc')).warnings, [odd('abc')]);
  go('pm1', 'demand.create', {}, { name: '需求 abc', rr: 'abc' });
  eq(list(st().demands).at(-1)!.rr, 'abc');
});

t('Q-5 两段数字之间的横线要看：AB1-11 和 AB11-1 是两条；只差写法的才是同一个号', () => {
  fresh();
  noDocs(st());
  const add = (rr: string) => go('pm1', 'demand.create', {}, { name: `需求 ${rr}`, rr });
  add('AB1-11');
  add('AB11-1');
  add('2027-001');
  add('2027001');
  eq(list(st().demands).slice(-4).map(({ rr }) => rr), ['AB1-11', 'AB11-1', '2027-001', '2027001']);
  no('ab-1-11 已关联“需求 AB1-11”', 'pm1', 'demand.create', {}, { name: '乙', rr: 'ab-1-11' });
  no('ＡＢ １１-1 已关联“需求 AB11-1”', 'pm1', 'demand.create', {}, { name: '乙', rr: 'ＡＢ １１-1' });
});

t('U-06 提需求、关联 RR、按 RR 引入：存的都是改好的，保存以前写出来；认不出的提醒一句，仍能登记', () => {
  fresh();
  CB.store.setMe('pm1');
  const add = (name: string, rr: string) => ({ ...CB.act.form('demand.create', {}).vals, name, rr });
  const made = CB.act.preview('demand.create', add('甲', 'rr 7001'));
  ok(made.changes.includes('RR 号按 RR-7001 登记'), made.changes.join('｜'));
  eq(made.warnings, []);
  go('pm1', 'demand.create', {}, { name: '甲', rr: 'rr 7001' });
  eq(list(st().demands).at(-1)!.rr, 'RR-7001');
  no('RR-7001 已关联“甲”', 'pm1', 'demand.create', {}, { name: '乙', rr: 'RR7001' });

  eq(CB.act.preview('demand.create', add('丙', 'abc')).warnings, [odd('abc')]);
  ok(act('pm1', 'demand.create', {}, { name: '丙', rr: 'abc' }).ok);
  eq(list(st().demands).at(-1)!.rr, 'abc');

  // 关联：查的、存的是同一个号
  const found = CB.pull.rr('rr1103');
  eq([found.args.no, CB.act.form('demand.bindRR', { demandId: 'D10', pullId: found.id }).vals.rrNo], ['RR-1103', 'RR-1103']);
  const bind = CB.act.preview('demand.bindRR', { demandId: 'D10', rrNo: 'rr 7002' });
  ok(bind.changes.includes('RR 号按 RR-7002 登记'), bind.changes.join('｜'));
  ok(CB.act.preview('demand.bindRR', { demandId: 'D10', rrNo: 'xyz' }).warnings.includes(odd('xyz')));
  go('pm1', 'demand.bindRR', { demandId: 'D10', rrNo: 'rr 7002' });
  eq(st().demands.D10.rr, 'RR-7002');

  // 引入：只登记编号的一样
  eq(CB.act.preview('import.rr', { rrNo: 'xyz', name: '丁' }).warnings, [odd('xyz')]);
  go('pm1', 'import.rr', { rrNo: 'RR 7003' }, { name: '丁' });
  eq(list(st().demands).at(-1)!.rr, 'RR-7003');
});

noBadText();
