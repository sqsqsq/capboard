// 2.0.0 的用语检查：看源码里写死的字。核心拼出来的句子由 plan-* 在每次办事时查（见 plan-check.ts 的 BAD、TALK），
// 这里补它们走不到的：页面、服务端的提示，和很少走到的报错。
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

/** 1.x 的计算术语和旧叫法，2.0.0 的界面不再出现；后面几个是项目约定不用的词。 */
const TERMS = /池|承接|意向|硬派|满额|接纳|超载|缓冲|待上车|仅跟踪|跟踪中|截止侧|依据不完整|并行占用|并行任务|前置|上游|下游|(?:提|新|条|个)事务|开发进行中|已转测|DOR1|有条件通过|内容块|拆工作|拆出工作|版本经理|开发 SL|管道|关键人力|开发代表|排序决策人|他们?(?=[的在把是])|她/;
/** 口语写法，照文案规范第 2、3 节换掉了。 */
const SPOKEN = /哪天(?:能好|要|能给|前|好)|说个日子|说日子|日子|看怎么办|排多了|排不开|排得下|来得及|来不及|赶得上|赶不上|没定|等定人|去分人|定人数|答齐|说好|你管的|归你管|要办|要留意|人手|没排期|还没排|没分工|没合入|定上车|对不上|没给期望|占人|手上|等(?:分工|接单|分人|合入|封版|复测)|不用管|看看|说不准|一共|几人天|先不定|没上车/;
const words = new RegExp(`${TERMS.source}|${SPOKEN.source}`, 'g');

/** 只在程序里比较、存进库里的值，写成词是为了好认；页面上另有说法。直接画到页面上的照样报。 */
const VALUES = new Set(['赶得上', '赶不上', '没定人', '没定产品', '没排期', '这里没排期', '没分工', '没给期望', '已说好', '等分工', '等接单', '等定人', '定人', '定人数',
  '人排多了', '排不开', '日子', '按进度来得及', '说不准全不全', '先不定', '待接纳', '跟踪中', '缓冲']);

/** 逐处说明为什么能留。说法改掉了就把这一行删掉。 */
export const allowed: { file: string; text: string; reason: string }[] = [
  { file: 'src/plan/changes.ts', text: '改动清单对不上：没有', reason: '程序写错了才会报，给开发看' },
  ...['赶得上', '仍赶得上'].map((text) => ({ file: 'src/plan/say.ts', text, reason: '后面接“联调截止日”，是规范里的说法' })),
  { file: 'src/server/source/check.ts', text: '没有给部件 component，对不上班次', reason: '给写插件的人看，说的就是两边对照' },
];

/** 直接画出来的：往上只隔着条件、括号，就到了页面标签里。 */
function rendered(node: ts.Node): boolean {
  let at = node, up = node.parent;
  while (ts.isParenthesizedExpression(up) || ts.isConditionalExpression(up) && up.condition !== at || ts.isBinaryExpression(up) && up.right === at && ['||', '??', '&&'].includes(up.operatorToken.getText())) { at = up; up = up.parent; }
  if (ts.isJsxExpression(up)) up = up.parent;
  return ts.isJsxElement(up) || ts.isJsxFragment(up) || ts.isJsxAttribute(up) && /^(title|label|text|placeholder|hint|aria-label)$/.test(up.name.getText());
}

export function scanSource(file: string, source: string): { file: string; line: number; text: string; words: string[] }[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const hits: ReturnType<typeof scanSource> = [];
  (function visit(node: ts.Node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
      const text = node.text.trim(), found = [...new Set([...text.matchAll(words)].map(([word]) => word))];
      if (found.length && !(VALUES.has(text) && ts.isStringLiteralLike(node) && !rendered(node))) hits.push({ file, line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1, text, words: found });
    }
    ts.forEachChild(node, visit);
  })(tree);
  return hits;
}

const walk = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? walk(join(directory, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(directory, entry.name)] : []);

export const scanProject = (skip: (file: string) => boolean = () => false) => ['src/plan', 'src/web', 'src/server'].flatMap(walk)
  .map((path) => relative(process.cwd(), path).replaceAll('\\', '/')).filter((file) => !skip(file)).flatMap((file) => scanSource(file, readFileSync(file, 'utf8')));
