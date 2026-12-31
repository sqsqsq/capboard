// 真页面加真服务端，在 node 里画成文字。只画一遍、不跑副作用，所以量不了大小、点不了按钮；那些在浏览器里看。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { TestContext } from 'node:test';
import { build } from 'esbuild';
import { type Setup, startServer, tempDir } from './server.ts';

const web = resolve('src/web');
type Props = Record<string, unknown>;
interface El { tag: string; props: Props; kids: Node[] }
type Node = El | string;

/* ───── 画 ───── */

// Preact 发布包里的内部名字：__b 开始比对、__r 开始渲染、__c 组件、__v 节点、__ 父节点、__h 渲染以后的回调
interface VNode { type: unknown; props: Props; __c?: object; __?: VNode }
/** 页面上的一个操作：点了就打开它的抽屉 */
export interface Act { type: string; payload: object }
interface Preact { options: Record<string, ((vnode: VNode) => void) | undefined>; Fragment: unknown; h(type: unknown, props: Props): VNode; render(what: unknown, into: object): void }

function draw(preact: Preact, what: unknown, parent?: VNode): Node[] {
  if (what === null || what === undefined || typeof what === 'boolean' || typeof what === 'function') return [];
  if (typeof what === 'string' || typeof what === 'number') return [String(what)];
  if (Array.isArray(what)) return what.flatMap((one) => draw(preact, one, parent));
  const vnode = what as VNode, { type, props } = vnode;
  vnode.__ = parent;
  if (typeof type === 'string') return [{ tag: type, props, kids: draw(preact, props.children, vnode) }];
  if (type === preact.Fragment) return draw(preact, props.children, vnode);
  return draw(preact, run(preact, vnode), vnode);
}
let acts: Act[] = [];
/** 按钮部件都收 {type, payload}、act 或 acts，画的时候顺手记下来 */
function note({ type, payload, act, acts: list }: Props) {
  for (const one of [{ type, payload }, act, ...Array.isArray(list) ? list : []] as Partial<Act>[])
    if (typeof one?.type === 'string' && one.payload && typeof one.payload === 'object') acts.push(one as Act);
}
function run({ options }: Preact, vnode: VNode): unknown {
  note(vnode.props);
  const make = vnode.type as (props: Props) => unknown;
  let again = false;
  vnode.__c = { props: vnode.props, context: {}, state: {}, __v: vnode, __h: [], setState: () => { again = true; } };
  options.__b?.(vnode);
  // 渲染时改了自己的状态，照 Preact 的做法再来一遍
  for (let turn = 0; turn < 25; turn++) {
    again = false;
    options.__r?.(vnode);
    const out = make(vnode.props);
    if (!again) return out;
  }
  throw new Error('一直在重画');
}

/* ───── 看 ───── */

const INLINE = new Set(['b', 'span', 'i', 'em', 'small', 'kbd', 'time']);
const textOf = (node: Node): string => {
  if (typeof node === 'string') return node;
  if (node.tag === 'svg') return '';
  const inner = node.kids.map(textOf).join('');
  return INLINE.has(node.tag) ? inner : `\n${inner}\n`;
};
/** 画出来的一块 */
export class Shown {
  readonly nodes: Node[];
  constructor(nodes: Node[]) { this.nodes = nodes; }
  /** 一段一行 */
  get text(): string {
    return this.nodes.map(textOf).join('\n').replaceAll('\u2060', '').replaceAll('\u00a0', ' ').split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
  }
  get props(): Props { return (this.nodes[0] as El).props; }
  all(tag: string, want: (el: Shown) => unknown = () => true): Shown[] {
    const out: Shown[] = [];
    const walk = (node: Node) => {
      if (typeof node === 'string') return;
      const el = new Shown([node]);
      if (node.tag === tag && want(el)) out.push(el);
      node.kids.forEach(walk);
    };
    this.nodes.forEach(walk);
    return out;
  }
  /** 能按的按钮和链接上的字 */
  get can(): string[] {
    const on = ({ props }: Shown) => props['aria-disabled'] !== 'true' && !props.disabled;
    return [...this.all('button', on), ...this.all('a', on)].map((el) => el.text || String(el.props['aria-label'] ?? ''));
  }
}

/* ───── 起 ───── */

interface Web {
  U: typeof import('../../src/web/ui/base.tsx').U;
  preact: Preact;
  client: typeof import('../../src/web/client.ts');
  act: typeof import('../../src/web/ui/store.ts').act;
  store: typeof import('../../src/web/ui/store.ts').store;
  checks: typeof import('../../src/web/ui/store.ts').checks;
  pull: typeof import('../../src/web/ui/store.ts').pull;
  forms: typeof import('../../src/web/ui/stack.ts').forms;
  list: typeof import('../../src/web/ui/list.tsx');
  SceneBtn: typeof import('../../src/web/entry.tsx').SceneBtn;
  files: typeof import('../../src/web/pages/import-result.ts');
  intake: typeof import('../../src/web/pages/settings-files.tsx');
  replyText(id: string): string;
  listText(id: string): string;
}
let packed: Promise<Web> | undefined;
/** 照 main.tsx 登记的页面打成一份；不带样式，也不真的开始 */
async function pack(dir: string): Promise<Web> {
  const main = await readFile(join(web, 'main.tsx'), 'utf8');
  const contents = `${main.replace(/^import '.*\.css';$/gm, '').replace(/^U\.start\(.*$/m, '')}
export { U };
export * as preact from 'preact';
export * as client from './client.ts';
export { act, checks, pull, store } from './ui/store.ts';
export { forms } from './ui/stack.ts';
export * as list from './ui/list.tsx';
export { SceneBtn } from './entry.tsx';
export * as files from './pages/import-result.ts';
export * as intake from './pages/settings-files.tsx';
export { replyText } from './pages/demand-more.tsx';
export { listText } from './pages/version-more.tsx';`;
  const file = join(dir, 'pages.mjs');
  const made = await build({
    stdin: { contents, resolveDir: web, sourcefile: 'main.tsx', loader: 'tsx' },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    write: false,
    logLevel: 'silent',
    sourcemap: 'inline',
    loader: { '.css': 'empty' },
  });
  await writeFile(file, made.outputFiles[0].text);
  return await import(pathToFileURL(file).href) as Web;
}
/** 页面在 window 上听着的 */
export const heard: Record<string, () => void> = {};
/** 页面在画的时候会看的几样：地址、窗口多宽、是不是减少动态 */
function browser() {
  const place = { hash: '', pathname: '/', search: '', reload() {}, assign() {} };
  const go = (_state: unknown, _title: string, url?: string) => { if (url) place.hash = url; };
  const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  put('location', place);
  put('history', { state: {}, replaceState: go, pushState: go });
  put('addEventListener', (type: string, f: () => void) => { heard[type] = f; });
  put('sessionStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  put('innerWidth', 1366);
  put('innerHeight', 768);
  put('matchMedia', () => ({ matches: false }));
  put('getComputedStyle', () => ({ fontFamily: 'sans-serif' }));
  // 图里要先量字宽，按一个字 13 像素算
  const pen = { font: '', measureText: (text: string) => ({ width: text.length * 13 }) };
  put('document', {
    hidden: false,
    title: '',
    documentElement: { clientWidth: 1366 },
    addEventListener() {},
    querySelector: () => null,
    createElement: () => ({ getContext: () => pen }),
  });
}

export async function startPages(t: TestContext, setup: Setup = {}) {
  const server = await startServer(t, setup);
  const real = globalThis.fetch;
  let who = '';
  // 页面用相对地址；浏览器替它补上来源和 Cookie，这里由测试补
  globalThis.fetch = (url, init) => (
    typeof url === 'string' && url.startsWith('api/')
      ? real(`${server.origin}/${url}`, { ...init, headers: { ...init?.headers as Record<string, string>, ...who ? server.headers(who) : {} } })
      : real(url, init)
  );
  t.after(() => { globalThis.fetch = real; });
  if (!packed) browser();
  const { U, preact, client, ...rest } = await (packed ??= pack(await tempDir(t)));
  const paint = (type: unknown, props: Props = {}) => new Shown(draw(preact, preact.h(type, props)));
  await client.start();
  return {
    ...rest, server, U, client, paint,
    /** 换成这个人看 */
    async as(id: string) {
      who = id;
      U.close();
      U.receipt(null);
      await client.start();
      assert.equal(client.session().me, id, `名单里没有 ${id}`);
    },
    /** 变更记录是打开页面以后才去取的，这里先取来 */
    async logs(kind: string, id: string) {
      await new Promise<void>((got) => {
        const off = client.on(() => { off(); got(); });
        client.wantLogs(kind, id);
      });
    },
    /** 去一页，画出来 */
    go(hash: string): Shown {
      U.close();
      location.hash = hash;
      const { name, params } = U.route(), page = U.pages[name];
      assert.ok(page, `没有这一页：${hash}`);
      return paint(() => page.render(params));
    },
    /** 开着不关的一页：最外面那层交给 Preact 跑，取数、换条件都是真的。每画一遍记一份，shown 按先后给出来 */
    live() {
      const outs: unknown[] = [], into = { childNodes: [], firstChild: null };
      const Outer = () => {
        const { name, params } = U.route(), { type, props } = U.pages[name].render(params) as unknown as VNode;
        outs.push((type as (props: Props) => unknown)(props));
        return null;
      };
      t.after(() => preact.render(null, into));
      return {
        go(hash: string) {
          location.hash = hash;
          preact.render(preact.h(Outer, {}), into);
        },
        shown: (): Shown[] => outs.map((out) => paint(() => out)),
      };
    },
    /** 这一页上有哪些操作，去掉重复的 */
    acts(hash: string): Act[] {
      acts = [];
      this.go(hash);
      return [...new Map(acts.map((act) => [JSON.stringify([act.type, act.payload]), act])).values()];
    },
    /** 打开一个操作的抽屉，画出来 */
    form(type: string, payload: object): Shown {
      U.close();
      U.open(type, payload);
      const [at] = U.drawers();
      assert.ok(at, `${type} 没有打开抽屉`);
      return paint(U.C.Drawer, { type: at.type, payload: at.payload, at });
    },
  };
}
export type Pages = Awaited<ReturnType<typeof startPages>>;
