// 原型用：顶栏、左侧导航、人 × 天格子。数据是演示数据 D1，今天 2027-03-04。
//
// ── 1.1.0 原型（v11-*.html）怎么用这个底座 ──────────────────────────────────────
// 第一版、第二版的页（没写 data-nav="v11"、data-states、data-levels）行为不变。
//
// 1 导航：body 写 data-nav="v11"。导航是 首页、班次、需求、人力、排序会，设置在最下面；
//   还没有 v11 页的项指到第二版的页。data-page 选中哪一项：home、trains、items、people、queue、settings。
//   data-instance="正式" 时顶栏不显示“体验实例”标签。
// 2 原型状态条：body 写 data-states="s1:S1 空库|s2:S2 只有管理员|…"（编号:名字，用 | 分开，第一个是默认）。
//   顶栏下面出一条紫色虚线框：最左“← 原型目录”，再列出每个状态的链接（?s=编号），当前的高亮。它不是产品的一部分。
//   页面里的元素写 data-s="s1 s2"：只在这些状态显示；写 data-s="!s1 !s2"：除了这些都显示；不写的总显示。
// 3 等级：body 写 data-levels="5:5 级|3:3 级|2:2 级"，状态条后面多一组“等级”链接（?level=5，第一个是默认）。
//   人名只写在顶栏（data-who-level，见第 4 条），状态条不写人名，免得某个状态换了人以后两处对不上。
//   元素写 data-level="2 3"，写法同 data-s。两个属性可以写在同一个元素上，都满足才显示。
//   有的状态只在某个等级下有意义：data-level-s="pv:5|me:4"（地址没写 ?level 时用它；点这个状态的链接会去掉 ?level）。
// 4 顶栏按状态、等级换字：data-who-s="dm:开发经理乙 · 4 级"、data-who-level="2:开发 1 · 2 级"。
//   who、page、bell、asof、today 五项都能这样写；先看状态，再看等级，最后用 data-who 这类本来的值。
// 5 页面脚本放在 shell.js 后面，读 window.proto.s、window.proto.level（没有状态条的页是 null）。
// 6 设置的页签：<div data-settings="levels"></div>，shell.js 填成 导入和导出 · 日历参数 · 池管理 · 角色和等级 · 改动记录，
//   值依次是 io、calendar、pools、levels、changes。
// 7 抽屉：照旧写 <div class="dim"> 和 <aside class="drawer">，用 data-s 控制哪个状态打开。有状态条时，
//   抽屉和遮罩从状态条下沿开始，状态条一直点得到。加 class="drawer fix" 用固定底栏：.body 滚动，.foot 放按钮。
// 8 回执：写一个 .rcpt，里面放 .x（关闭）；点了就收起。回执留在原处，不自己消失（D-170）。
// 共用样式在 style.css 末尾“/* 1.1.0 */”一段，类名：
//   .proto-note 原型注（页面里给看原型的人的话） · .src / .src.set 来源小字（默认 / 改过的）
//   .cf.no / .cf.yes 确认状态 · .lbl.warn / .lbl.bad / .lbl.dash / .lbl.me 小标签 · .perm 权限说明一行
//   .ro / .ro-why 只读的格子和原因 · .rcpt 回执 · .err-box 出错 · .stale 权限变了、要刷新
//   .ready 准备清单（.rh 头、.grp 组、.it 项、.it.done 做完、.it.na 暂不适用、.ck 勾、.r 右栏、.lv 要几级）
//   .btn.sm 按业务起名的行内按钮 · .drawer.fix 固定底栏的抽屉（.dh 标题行） · .pv 抽屉里的预览块（.pv-h 小标题）
//   .tbl 表格（.tbl.sm 放在抽屉、预览块里的紧凑表；tr.me 是“你”那一行）
// ─────────────────────────────────────────────────────────────────────────────
(function () {
  const b = document.body;
  // 1.1.0：状态和等级先算出来，顶栏的字要按它们换
  const q = new URLSearchParams(location.search);
  const list = (v) => (v || '').split('|').map((x) => x.trim()).filter(Boolean).map((x) => {
    const i = x.indexOf(':');
    return i < 0 ? [x, x] : [x.slice(0, i).trim(), x.slice(i + 1).trim()];
  });
  const map = (v) => Object.fromEntries(list(v));
  const states = list(b.dataset.states), levels = list(b.dataset.levels);
  const proto = !!(states.length || levels.length);
  const forced = map(b.dataset.levelS);
  const s = proto ? q.get('s') || (states[0] || [])[0] || null : null;
  const level = proto ? q.get('level') || forced[s] || (levels[0] || [])[0] || null : null;
  window.proto = { s, level };
  const pick = (k) => (proto ? map(b.dataset[k + 'S'])[s] ?? map(b.dataset[k + 'Level'])[level] : undefined) ?? b.dataset[k];
  const page = pick('page');
  const who = pick('who') || '版本经理甲';
  const bell = pick('bell') || '0';
  const asof = pick('asof') || '3 月 3 日 18:30';
  const today = pick('today') || '3 月 4 日（周四）';
  const v11 = b.dataset.nav === 'v11';
  // 第二版原型（v2- 开头的页）在 body 上写 data-nav="v2"，导航指到第二版的页；1.1.0 的写 data-nav="v11"
  const nav = v11 ? [
    ['home', '首页', 'v11-init.html'],
    ['trains', '班次', 'v2-train.html'],
    ['items', '需求', 'v2-board.html'],
    ['people', '人力', 'v2-people.html'],
    ['queue', '排序会', 'v2-accept.html#closed'],
  ] : b.dataset.nav === 'v2' ? [
    ['home', '首页', 'v2-index.html'],
    ['trains', '班次', 'v2-train.html'],
    ['items', '需求', 'v2-board.html'],
    ['people', '人力', 'v2-people.html'],
    ['queue', '排序会', 'v2-accept.html'],
  ] : [
    ['home', '首页', 'index.html'],
    ['trains', '班次', 'trains.html'],
    ['items', '需求', 'items.html'],
    ['people', '人力', 'people.html'],
    ['queue', '排序会', 'queue.html'],
  ];
  const top = `<header class="top">
    <div class="brand">产能看板${b.dataset.instance === '正式' ? '' : '<span class="tag">体验实例</span>'}</div>
    <div class="top-right">
      <span class="num faint" data-tip="最后一次写入、最近一次导入里较晚的那个">数据截至 ${asof}</span>
      <span class="num">今天 ${today}</span>
      <a class="bell" href="index-notice.html" aria-label="通知"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 21a2 2 0 0 0 4 0"/></svg>${bell !== '0' ? `<b>${bell}</b>` : ''}</a>
      <span class="who">${who}</span>
    </div>
  </header>`;
  const side = `<nav class="nav" aria-label="功能导航">${nav.map(([id, label, href]) =>
    `<a href="${href}" class="${id === page ? 'on' : ''}"${id === page ? ' aria-current="page"' : ''}>${label}</a>`).join('')}
    <span class="sp"></span>${v11 ? `<a href="v11-levels.html" class="${page === 'settings' ? 'on' : ''}"${page === 'settings' ? ' aria-current="page"' : ''}>设置</a>` : '<a href="#">设置</a>'}</nav>`;
  const main = document.querySelector('main');
  const shell = document.createElement('div');
  shell.className = 'shell';
  b.insertAdjacentHTML('afterbegin', top);
  main.parentNode.insertBefore(shell, main);
  shell.insertAdjacentHTML('afterbegin', side);
  shell.appendChild(main);
  if (!proto) return;

  // 1.1.0 原型状态条：顶栏下面一条紫色虚线框。点状态保留 ?level（这个状态固定了等级的除外），点等级保留 ?s
  const href = (k, v) => {
    const u = new URLSearchParams(q);
    u.set(k, v);
    if (k === 's' && forced[v]) u.delete('level');
    return '?' + u;
  };
  const group = (title, items, k, cur) => items.length ? `<span class="g"><b>${title}</b>${items.map(([id, label]) =>
    `<a href="${href(k, id)}"${id === cur ? ' class="on" aria-current="true"' : ''}>${label}</a>`).join('')}</span>` : '';
  const bar = document.createElement('div');
  bar.className = 'proto-bar';
  bar.setAttribute('role', 'note');
  bar.setAttribute('aria-label', '原型状态（不是产品的一部分）');
  bar.innerHTML = '<a class="map" href="v11-map.html">← 原型目录</a>' + group('原型状态', states, 's', s) + group('等级', levels, 'level', level);
  document.querySelector('header.top').after(bar);
  b.classList.add('proto');
  const edge = () => b.style.setProperty('--proto-top', bar.offsetTop + bar.offsetHeight + 'px');
  edge();
  addEventListener('resize', edge);

  // data-s、data-level：不在当前状态、等级的藏起来；两个都写了的，都满足才显示
  const ok = (want, v) => {
    const t = want.split(/\s+/).filter(Boolean);
    const yes = t.filter((x) => x[0] !== '!'), no = t.filter((x) => x[0] === '!').map((x) => x.slice(1));
    return (!yes.length || yes.includes(v)) && !no.includes(v);
  };
  document.querySelectorAll('[data-s], [data-level]').forEach((el) => {
    const off = (el.dataset.s != null && s != null && !ok(el.dataset.s, s)) || (el.dataset.level != null && level != null && !ok(el.dataset.level, level));
    el.classList.toggle('proto-off', off);
  });
})();

// 1.1.0：设置的页签（<div data-settings="levels">）和回执的“关闭”
(function () {
  const tabs = [['io', '导入和导出', '#'], ['calendar', '日历参数', 'v11-calendar.html'], ['pools', '池管理', 'v11-zero.html?s=pools'],
    ['levels', '角色和等级', 'v11-levels.html'], ['changes', '改动记录', 'v11-changes.html']];
  document.querySelectorAll('[data-settings]').forEach((el) => {
    el.classList.add('seg');
    el.innerHTML = tabs.map(([id, label, href]) => `<a href="${href}"${id === el.dataset.settings ? ' class="on" aria-current="page"' : ''}${href === '#' ? ' data-tip="原型没画这一页"' : ''}>${label}</a>`).join('');
  });
  document.addEventListener('click', (e) => {
    const x = e.target.closest('.rcpt .x');
    if (!x) return;
    e.preventDefault();
    x.closest('.rcpt').remove();
  });
})();

// 人 × 天格子：rows = [[名字, 'tttttfff'（t 占、f 空、n 本次新占、p 待定席位；别的字母照写成 class，页面自己配样式）, 在做什么], ...]
// opts：counts 最下面一行的数，countLabel 那一行叫什么（默认“空闲”），labelWidth 名字一列多宽（默认 72）
function seats(el, days, rows, opts = {}) {
  const cols = days.length;
  const g = document.getElementById(el);
  g.style.gridTemplateColumns = `${opts.labelWidth || 72}px repeat(${cols}, minmax(24px, 64px)) minmax(120px, 1fr)`;
  let h = '<span></span>' + days.map((d, i) => `<span class="d${i === cols - 1 ? ' seal' : ''}">${d}</span>`).join('') + '<span></span>';
  for (const [name, cells, what] of rows) {
    h += `<span class="lab">${name}</span>`;
    h += [...cells].map((c) => `<span class="cell${c === 'f' ? '' : ' ' + c}"></span>`).join('');
    h += `<span class="what">${what || ''}</span>`;
  }
  if (opts.counts) {
    h += `<span class="lab faint" style="font-size:12px">${opts.countLabel || '空闲'}</span>` +
      opts.counts.map((n) => `<span class="cnt num${n < 0 ? ' neg' : n === 0 ? ' zero' : ''}">${n < 0 ? '−' + -n : n}</span>`).join('') + '<span></span>';
  }
  g.innerHTML = h;
}

// 名词解释：页面上 <span class="term">封版</span> 悬停显示一句话。每页最多标 3 个，只标第一次出现的地方。
const TERMS = {
  '班次': '按日历固定发布的一班版本，如 27.03 是 2027 年 3 月那一班。',
  '封版': '这一天以后不再合入新功能；封版前做完测完，才赶得上这一班。',
  '上车': '事务在封版前做完测完，跟这一班一起发布。',
  '发车': '这一班照常发布。不发车的班次不能承诺。',
  '全量测试': '封版后对整个版本的测试，那几天测试全员都在测。',
  '还空': '到封版前每天都至少空着这么多人（当前这一班从今天算）。接一条新事务，最多能用这么多人。',
  '人天': '人数 × 工作日数，一个人干一天是 1 人天。',
  '试算': '按现在的人先算一下能上哪一班。不占人，也不算答应。',
  '接纳': '开发经理在排序会上定下来：开始占人，并承诺上某一班。',
  '预计': '按现在的人和进度算出来能上的班次。进度变了，它跟着变。',
  '承诺': '接纳时答应产品的班次，不会自己变。预计晚于承诺就是有风险。',
  '没有余量': '做完那天就是封版日，晚一天开工就赶不上这一班。',
  '待定': '接纳时还没定是谁，先占着这几个人的位置，以后换成人名。',
  '等测试': '开发做完了，测试还没空出人，中间空着的日子。',
  '云侧另核': '涉及云侧的事务，云侧封版比端侧早 4 个工作日，要单独核对。',
  '让路': '让一条已接纳、还没开工的事务往后挪，给插队的那条腾人。',
  '缓冲': '每天先扣下几个人不排活，留给急事。',
  '排序会': '每周一次，开发经理按排队顺序决定接哪几条。',
  // 第二版新词
  '还剩': '到封版前每天都至少还剩这么多人（当前这一班从今天算）。几个池加起来的数，别的池的人不能顶一个池的缺。',
  '人力池': '按组分的一群人。每个池自己算还剩几人；一个池不够，别的池的人不能顶。',
  '承接': '一个池接下一条需求里的一段：设计、开发、测试或配合测试。',
  '意向': '只写了大概哪个池、几个人，还没排日子，不占人。组长分配以后变成确认。',
  '依据不完整': '还有承接没分配、日子没排定。预计班次只按排定的算，所以写“至少”。',
  '硬派': '池里人不够，组长仍然安排了，写了原因。那几天这个池会超载。',
  '超载': '那天池里要干的活比人多，还剩的人是负数。',
  '配合测试': '测试期间开发留人改问题。跟着测试的日子走，测试结束它就结束，不用单独点完成。',
  '待确认池': '还没定哪个组接的承接先放在这里，产能是 0。接纳或分配时选定池。',
  '晚开工': '计划开始那天过了，还没点开始。',
  '超期': '计划完成那天过了，还没点完成。',
};

// 悬停提示：名词和 data-tip 共用一个浮层。停 150 毫秒才出现，划过去不闪
const tip = document.createElement('div');
tip.className = 'tip';
document.body.appendChild(tip);
function showTip(el, text) {
  tip.textContent = text;
  const r = el.getBoundingClientRect();
  tip.classList.add('on');
  const w = tip.offsetWidth;
  tip.style.left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8) + 'px';
  tip.style.top = (r.bottom + tip.offsetHeight + 12 > innerHeight ? r.top - tip.offsetHeight - 8 : r.bottom + 8) + 'px';
}
function hideTip() { tip.classList.remove('on'); }
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest('[data-tip], .term');
  if (!t) return;
  const text = t.dataset.tip || TERMS[t.dataset.term || t.textContent.trim()];
  if (text) showTip(t, text);
});
document.addEventListener('mouseout', (e) => {
  const t = e.target.closest('[data-tip], .term');
  if (t && !t.contains(e.relatedTarget)) hideTip();
});

// 写入以后的回执：底部一条，说结果和变了的数，5 秒后自己收起
function toast(html) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = html;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('out'), 5000);
  setTimeout(() => t.remove(), 5200);
}

// 班次条（第二版 8.8）：日历里所有班排成一整条，像选日期的滚轮。选中的班永远在正中间、最大；两边按离中线的远近
// 连续变小、变淡，往中间靠，看上去间距一样。滚动时每一帧按位置算 transform 和 opacity，不动布局；拖、滑、点、箭头都一样顺。
// 滑停以后停在中线上的那块就是选中的班；停在点不了的班上，自己滑回最近一个能选的。只用 scroll-snap、平滑滚动，不引入轮播库。
// 页面写 <nav class="tbar" data-sel="选中的班" data-cur="当前班"> 和一排 .tb 块；地址里的 ?train= 定选中哪班（人力页也认 #27.04）。
// 点不了的块（不发车、日历没配全）加 class="off" 和 data-why（原因），读屏读“27.01 不发车”；选中的块带 aria-current。
// 到头的箭头 disabled；“回到当前”不显示时不渲染（hidden），都不在 Tab 顺序里（D-162）。
(function () {
  const nav = document.querySelector('.tbar');
  if (!nav) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const how = still ? 'auto' : 'smooth';
  const W = 200;   // 中间那块的宽（同 style.css）
  const P = 198;   // 版面上的步长：拖 198px 换一班，和中间到隔壁看上去的距离一样
  const G = 12;    // 缩小以后块之间看上去的间距
  const SCALE = [1, 0.86, 0.74, 0.66];   // 隔 0、1、2、3 块及更远
  const ALPHA = [1, 0.9, 0.7, 0.5];
  const at = (arr, a) => {   // 按离中线几块（可以带小数）在两档之间插值，最远一档不再变
    const i = Math.floor(a);
    return i >= arr.length - 1 ? arr[arr.length - 1] : arr[i] + (arr[i + 1] - arr[i]) * (a - i);
  };
  const X = (a) => {   // 离中线 a 块的那块，中心看上去离中线多远：一路把块宽（缩过的）和间距加过去
    let x = 0, k = 0;
    for (; k + 1 <= a; k++) x += W * (at(SCALE, k) + at(SCALE, k + 1)) / 2 + G;
    const f = a - k;
    return x + (W * (at(SCALE, k) + at(SCALE, k + f)) / 2 + G) * f;
  };

  const blocks = [...nav.querySelectorAll('.tb')];
  const why = (b) => b.dataset.why || b.querySelector('.s').textContent.trim();
  blocks.forEach((b) => {   // 班次号旁边的状态圆点，颜色跟着状态字
    const s = b.querySelector('.s'), n = b.querySelector('.n');
    if (b.classList.contains('off')) { b.setAttribute('aria-disabled', 'true'); b.setAttribute('aria-label', `${b.dataset.t} ${why(b)}`); }
    const dot = document.createElement('i');
    dot.className = 'tdot' + (b.classList.contains('off') ? '' : s.querySelector('.bad') ? ' bad' : s.querySelector('.warn') ? ' warn' : '');
    n.insertBefore(dot, n.firstChild.nextSibling);
  });
  const sc = document.createElement('div');
  sc.className = 'tbar-sc';
  sc.tabIndex = 0;
  sc.setAttribute('aria-label', '班次条：← → 换班');
  // 每块套一层不缩放的格子，吸附按格子算：块自己在缩放、平移，拿它当吸附点会跟着滚动来回变
  sc.append(...blocks.map((b) => { const g = document.createElement('div'); g.className = 'tslot'; g.append(b); return g; }));
  const button = (cls, text, label) => {
    const a = document.createElement('button');
    a.type = 'button';
    a.className = 'tbar-arr ' + cls;
    a.textContent = text;
    a.setAttribute('aria-label', label);
    return a;
  };
  const L = button('l', '‹', '前一班'), R = button('r', '›', '后一班');
  const cur = blocks.find((b) => b.dataset.t === nav.dataset.cur);
  const back = document.createElement('a');
  back.className = 'tbar-back link';
  back.href = '#';
  back.textContent = `回到当前 ${nav.dataset.cur}`;
  back.hidden = true;
  nav.replaceChildren(back, sc, L, R);

  const ok = (b) => b && !b.classList.contains('off');
  const idx = (b) => blocks.indexOf(b);
  const q = new URLSearchParams(location.search).get('train');
  const qh = (location.hash.match(/^#(\d\d\.\d\d)$/) || [])[1];
  // 地址里的班选不了（没有这一班、不发车、日历没配全）：显示当前班，条上面左边一句原因；地址和左侧链接写实际选中的班（D-162）
  const want = q || qh;
  if (want && !blocks.some((b) => b.dataset.t === want && ok(b))) {
    const b = blocks.find((x) => x.dataset.t === want);
    const n = document.createElement('div');
    n.className = 'tbar-note';
    n.textContent = (!b ? `没有 ${want} 这一班` : why(b) === '日历没配全' ? `${want} 的日历没配全` : `${want} ${why(b)}`) + `，显示当前班 ${nav.dataset.cur}。`;
    nav.prepend(n);
  }
  let sel = blocks.find((b) => b.dataset.t === want && ok(b)) || blocks.find((b) => b.dataset.t === nav.dataset.sel) || cur;
  if (want && want !== sel.dataset.t) {
    const u = new URL(location.href);
    u.searchParams.set('train', sel.dataset.t);
    if (qh) u.hash = '';
    history.replaceState(null, '', u);
  }

  // 每一帧：按离中线的远近定大小、透明度、往中间靠多少，中线上的那块描深色边、浮起来
  function draw() {
    const m = sc.scrollLeft / P;   // 中线上是第几块（带小数）
    blocks.forEach((b, i) => {
      const d = i - m, a = Math.abs(d), s = at(SCALE, a);
      b.style.transform = `translateX(${(Math.sign(d) * X(a) - d * P).toFixed(1)}px) scale(${s.toFixed(3)})`;
      b.style.opacity = (at(ALPHA, a) * (ok(b) ? 1 : 0.55)).toFixed(3);
      b.style.zIndex = 20 - Math.round(a);
      // 缩到 0.86 → 0.78 之间：前一半日子和状态字淡出，后一半班次号挪到块的竖直中间，两样不叠在一起
      const k = Math.min(1, Math.max(0, (s - 0.78) / 0.08));
      b.style.setProperty('--kd', Math.max(0, 2 * k - 1).toFixed(3));
      b.style.setProperty('--kn', Math.min(1, 2 * k).toFixed(3));
      b.style.setProperty('--c', Math.max(0, 1 - a * 1.6).toFixed(3));
    });
    const far = !!cur && Math.abs(idx(cur) - m) > 2.5;
    if (far !== back.classList.contains('on')) { back.classList.toggle('on', far); back.hidden = !far; }
  }
  let raf = 0;
  const paint = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };

  function links(t) {   // 两页记同一班：左侧“班次”“人力”带上 ?train=
    document.querySelectorAll('nav.nav a[href^="v2-train.html"], nav.nav a[href^="v2-people.html"]').forEach((a) => {
      a.setAttribute('href', a.getAttribute('href').replace(/[?#].*$/, '') + '?train=' + t);
    });
  }
  function mark(b) {
    blocks.forEach((x) => { x.classList.toggle('sel', x === b); if (x === b) x.setAttribute('aria-current', 'true'); else x.removeAttribute('aria-current'); });
    nav.dataset.sel = b.dataset.t;
    links(b.dataset.t);
    const on = blocks.filter(ok);
    L.disabled = on.indexOf(b) <= 0;
    R.disabled = on.indexOf(b) >= on.length - 1;
    L.classList.toggle('no', L.disabled);
    R.classList.toggle('no', R.disabled);
  }
  function commit(b) {   // 定下选中的班：地址、链接、下面的内容淡入，再发一个 tbar 事件给页面
    if (!ok(b) || b === sel) return;
    sel = b;
    mark(b);
    const u = new URL(location.href);
    u.searchParams.set('train', b.dataset.t);
    if (/^#\d\d\.\d\d$/.test(u.hash)) u.hash = '';
    history.replaceState(null, '', u);
    for (let n = nav.nextElementSibling; n; n = n.nextElementSibling) {
      n.classList.remove('tfade');
      void n.offsetWidth;
      n.classList.add('tfade');
    }
    document.dispatchEvent(new CustomEvent('tbar', { detail: b.dataset.t }));
  }
  const go = (b) => { if (ok(b)) { sc.scrollTo({ left: idx(b) * P, behavior: how }); commit(b); } };
  const nearest = (i) => blocks.filter(ok).sort((x, y) => Math.abs(idx(x) - i) - Math.abs(idx(y) - i))[0];
  function settle() {   // 滑停了：中线上的那块就是选中的班；点不了的，滑回最近一个能选的
    if (down) return;
    const i = Math.round(sc.scrollLeft / P);
    if (ok(blocks[i])) commit(blocks[i]);
    else go(nearest(i));
  }

  // 打开时：选中那班直接在正中间，不播动画。两页选的是同一班，条的位置自然一样
  mark(sel);
  sc.scrollLeft = idx(sel) * P;
  draw();
  let quiet = 0;
  sc.addEventListener('scroll', () => { paint(); clearTimeout(quiet); quiet = setTimeout(settle, 160); }, { passive: true });
  sc.addEventListener('scrollend', () => { clearTimeout(quiet); settle(); });
  addEventListener('resize', () => { if (!down) sc.scrollLeft = idx(sel) * P; draw(); });

  const step = (k) => { const on = blocks.filter(ok); go(on[on.indexOf(sel) + k]); };
  L.onclick = () => step(-1);
  R.onclick = () => step(1);
  back.onclick = (e) => { e.preventDefault(); go(cur); };
  sc.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    step(e.key === 'ArrowRight' ? 1 : -1);
  });

  // 鼠标按住拖，大小跟着手实时变；松手吸附到最近一班。触控板、触屏用浏览器自己的滚动和 scroll-snap
  let x0 = 0, s0 = 0, down = false, moved = false;
  sc.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    down = true; moved = false; x0 = e.clientX; s0 = sc.scrollLeft;
  });
  addEventListener('pointermove', (e) => {
    if (!down || (!moved && Math.abs(e.clientX - x0) < 5)) return;
    moved = true;
    sc.classList.add('drag');
    sc.scrollLeft = s0 - (e.clientX - x0);
  });
  addEventListener('pointerup', () => {
    if (!down) return;
    down = false;
    if (!moved) return;
    const i = Math.min(blocks.length - 1, Math.max(0, Math.round(sc.scrollLeft / P)));
    sc.scrollTo({ left: i * P, behavior: how });
    const done = () => sc.classList.remove('drag');
    sc.addEventListener('scrollend', done, { once: true });
    setTimeout(done, 600);
  });
  sc.addEventListener('click', (e) => {
    if (moved) { moved = false; return; }   // 拖完松手不算点
    go(e.target.closest('.tb'));
  });
})();
