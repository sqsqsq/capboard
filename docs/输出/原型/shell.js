// 原型用：顶栏、左侧导航、人 × 天格子。数据是演示数据 D1，今天 2027-03-04。
(function () {
  const b = document.body;
  const page = b.dataset.page;
  const who = b.dataset.who || '版本经理甲';
  const bell = b.dataset.bell || '0';
  const asof = b.dataset.asof || '3 月 3 日 18:30';
  const today = b.dataset.today || '3 月 4 日（周四）';
  // 第二版原型（v2- 开头的页）在 body 上写 data-nav="v2"，导航指到第二版的页
  const nav = b.dataset.nav === 'v2' ? [
    ['home', '首页', 'v2-index.html'],
    ['trains', '班次', 'v2-trains.html'],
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
    <div class="brand">产能看板<span class="tag">体验实例</span></div>
    <div class="top-right">
      <span class="num faint" data-tip="最后一次写入、最近一次导入里较晚的那个">数据截至 ${asof}</span>
      <span class="num">今天 ${today}</span>
      <a class="bell" href="index-notice.html" aria-label="通知"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 21a2 2 0 0 0 4 0"/></svg>${bell !== '0' ? `<b>${bell}</b>` : ''}</a>
      <span class="who">${who}</span>
    </div>
  </header>`;
  const side = `<nav class="nav" aria-label="功能导航">${nav.map(([id, label, href]) =>
    `<a href="${href}" class="${id === page ? 'on' : ''}"${id === page ? ' aria-current="page"' : ''}>${label}</a>`).join('')}
    <span class="sp"></span><a href="#">设置</a></nav>`;
  const main = document.querySelector('main');
  const shell = document.createElement('div');
  shell.className = 'shell';
  b.insertAdjacentHTML('afterbegin', top);
  main.parentNode.insertBefore(shell, main);
  shell.insertAdjacentHTML('afterbegin', side);
  shell.appendChild(main);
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
