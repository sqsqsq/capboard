// 示例：只读来源（source）。数据是旁边 example-source.json 里的脱敏样例，不连任何平台。
// 用途：看看一个来源插件长什么样，演示各种取不全的情况，练一遍接入。内网接入时照着它写自己的文件，把 load() 换成真的查询。
//
// options.scene 选一种情况：
//   normal      都取得到
//   unsure      只给查到的，不说全不全（真平台最可能是这样）
//   denied      有几条单据没有权限看，包括几条的上级
//   partial     翻页翻到一半断了，接着取就能取全
//   offline     平台连不上
//   slow        平台一直不回话，等到超时
//   noVersions  列不出部件和版本，只能手填以后查
//   rrOnly      列不出 RR、SR 的下级
// options.pageSize 每页几条，默认 3，用来看翻页。
const SCENES = ['normal', 'unsure', 'denied', 'partial', 'offline', 'slow', 'noVersions', 'rrOnly'];
const HIDDEN = ['SR-9012', 'RR-9009'];

// 平台上的单据还有很多字段。看板只要契约里的那几个，多给的会丢掉，写在这里就是给你看它不会出现在看板里
const load = () => {
  const { items, versions } = require('./example-source.json');
  return { versions, items: items.map((item) => ({ ...item, status: '开发进行中', planDate: '2027-03-20', review: '通过' })) };
};

exports.apiVersion = 2;
exports.source = function source(options, ctx) {
  const scene = options?.scene ?? 'normal', pageSize = options?.pageSize ?? 3;
  if (!SCENES.includes(scene)) throw new Error(`options.scene 要写 ${SCENES.join('、')} 之一`);
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error('options.pageSize 要写正整数');
  const { items, versions } = load(), broken = new Set();
  const hidden = (no) => scene === 'denied' && HIDDEN.includes(no);
  // 有标识比标识，没有才比名字。只比版本号会串：AndroidForB 和 AndroidForC 都有 2.0.30.300
  const same = (one, asked) => (one && (one.id && asked.id ? one.id === asked.id : one.name === asked.name));

  /** 每次查询先走这里：模拟平台不通。真的插件在这里带上授权去请求，记得传 call.signal。 */
  const reach = async (call) => {
    if (scene === 'offline') throw Object.assign(new Error('连不上模拟平台'), { code: 'ECONNREFUSED' });
    if (scene === 'slow')
      await new Promise((_, stop) => call.signal.addEventListener('abort', () => stop(new Error('不等了')), { once: true }));
  };
  /** 一张单子：分页给，最后一页才说全不全。cursor 是我们自己定的记号，看板原样带回来。 */
  const page = (name, all, call) => {
    const seen = all.filter((item) => !hidden(item.no)),
      from = Number(call.cursor ?? 0),
      part = seen.slice(from, from + pageSize),
      end = from + part.length;
    if (scene === 'partial' && from && !broken.has(name)) {
      broken.add(name);
      throw Object.assign(new Error('翻到第二页断了'), { code: 'ECONNRESET' });
    }
    if (scene === 'unsure') return { status: 'unknown', items: part, ...(end < seen.length ? { next: String(end) } : {}) };
    if (end < seen.length) return { status: 'partial', items: part, total: all.length, next: String(end) };
    if (seen.length < all.length) return { status: 'unknown', items: part };        // 平台不说少了哪条，就不能说取全了
    return all.length ? { status: 'complete', items: part, total: all.length } : { status: 'none' };
  };
  /** 按条件找：没找到不等于没有，可能是写法不一样，也可能是看不到。 */
  const found = (name, all, call) => (all.length ? page(name, all, call) : { status: 'unknown' });

  const provider = {
    name: '模拟来源',
    example: 'RR-9001',
    limits: { batch: 20, parallel: 4, timeoutMs: options?.timeoutMs ?? 10000 },
    async findComponents({ text }, call) {
      await reach(call);
      const all = versions
        .map((v) => ({ ...v.component, project: v.project }))
        .filter((c, i, list) => list.findIndex((k) => k.id === c.id) === i);
      return found(`c:${text}`, all.filter((c) => c.name.toLowerCase().includes(text.toLowerCase())), call);
    },
    async listVersions({ component }, call) {
      await reach(call);
      // basis 写 registry：清单出自平台的版本库，在里面的就算核实过。是从 SR、AR 里归出来的，写 reference 或不写
      return { ...found(`v:${component.name}`, versions.filter((v) => same(v.component, component)).map((v) => v.version), call), basis: 'registry' };
    },
    // 可以不写。写了，看板按完整版本号核实登记过的版本；只比完整的名称，不替人找相近的
    async checkVersion({ component, version }, call) {
      await reach(call);
      const hit = versions.filter((v) => same(v.component, component) && same(v.version, version)).map((v) => v.version);
      // 部件都对不上的，分不清是没有这个版本，还是部件没关联好，不能答 none
      const known = versions.some((v) => same(v.component, component));
      return hit.length ? { status: 'complete', items: hit } : { status: scene === 'unsure' || !known ? 'unknown' : 'none' };
    },
    async getRR({ no }, call) {
      await reach(call);
      if (hidden(no)) return { status: 'denied', missing: [{ no, why: 'denied' }] };
      const rr = items.find((item) => item.type === 'RR' && item.no === no);
      return rr ? { status: scene === 'unsure' ? 'unknown' : 'complete', items: [rr] } : { status: 'unknown' };
    },
    async listSR({ rr }, call) {
      await reach(call);
      if (!items.some((item) => item.no === rr)) return { status: 'unknown' };
      return page(rr, items.filter((item) => item.type === 'SR' && item.parent === rr).map(({ no }) => ({ no })), call);
    },
    async listAR({ sr }, call) {
      await reach(call);
      if (!items.some((item) => item.no === sr)) return { status: 'unknown' };
      return page(sr, items.filter((item) => item.type === 'AR' && item.parent === sr).map(({ no }) => ({ no })), call);
    },
    async getItems({ nos }, call) {
      await reach(call);
      const got = items.filter((item) => item.type !== 'RR' && nos.includes(item.no) && !hidden(item.no)),
        lost = nos.filter((no) => !got.some((item) => item.no === no));
      if (scene === 'unsure') return { status: 'unknown', items: got };
      return {
        status: lost.length ? 'partial' : 'complete',
        items: got,
        missing: lost.map((no) => ({ no, why: hidden(no) ? 'denied' : 'notFound' }))
      };
    },
    async findByVersion({ component, version }, call) {
      await reach(call);
      return found(
        `${component.name} ${version.name}`,
        items.filter((item) => item.type !== 'RR' && same(item.component, component) && same(item.version, version)),
        call
      );
    },
    // 单据上已经带了上级、人员、工作量，所以不写 getParents、getPeople、getWork。
    // 要另外查一个接口才拿得到的，才写它们，看板只拿缺的编号来问。
  };
  if (scene === 'noVersions') {
    delete provider.findComponents;
    delete provider.listVersions;
    delete provider.checkVersion;
  }
  if (scene === 'rrOnly') {
    delete provider.listSR;
    delete provider.listAR;
  }
  ctx.log('example-source', { scene });
  return provider;
};
