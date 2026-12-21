import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { oldWordMatches } from './plain-language.ts';
export { oldWords, oldWordMatches } from './plain-language.ts';

// 值和页面文案的用语相同，源码扫描时逐处记录允许保留的理由。

export const allowedOldWords = [
  { location: 'src/core/assignment-forecast.ts\tboardingRows\t不限', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\tcounts\t不限', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\tdecision\t接纳', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\tdelayed\t接纳', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\titemSummary\t不限', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\titemSummary\t待分配', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\titemToSeal\t不限', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\tstatus\t待上车', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\tstatus\t待分配', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\tstatus\t待发布', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\tstatus\t接纳', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\tstatus\t跟踪中', reason: '接口枚举值' },
  { location: 'src/core/assignment-forecast.ts\ttrain\t不限', reason: '接口枚举值' },
  { location: 'src/core/assignment-trial.ts\tcandidates\t按成员', reason: '接口枚举值' },
  { location: 'src/core/assignment-trial.ts\tcheck\t按成员', reason: '接口枚举值' },
  { location: 'src/core/assignment-trial.ts\ttrain\t不限', reason: '接口枚举值' },
  { location: 'src/core/assignment-trial.ts\ttrialAssignments\t不限', reason: '接口枚举值' },
  { location: 'src/core/assignment-trial.ts\ttrialAssignments\t缓冲', reason: '接口枚举值' },
  { location: 'src/core/assignment-trial.ts\tunchanged\t不限', reason: '接口枚举值' },
  { location: 'src/core/capacity.ts\t(module)\t池', reason: '接口枚举值' },
  { location: 'src/core/capacity.ts\t(module)\t超载', reason: '接口枚举值' },
  { location: 'src/core/capacity.ts\tcollisions\t池', reason: '接口枚举值' },
  { location: 'src/core/capacity.ts\tcollisions\t超载', reason: '接口枚举值' },
  { location: 'src/core/model.ts\t(module)\t不限', reason: '接口枚举值' },
  { location: 'src/core/model.ts\t(module)\t事务', reason: '接口枚举值' },
  { location: 'src/core/model.ts\t(module)\t占池', reason: '接口枚举值' },
  { location: 'src/core/model.ts\t(module)\t待批', reason: '接口枚举值' },
  { location: 'src/core/model.ts\t(module)\t按人数', reason: '接口枚举值' },
  { location: 'src/core/model.ts\t(module)\t按成员', reason: '接口枚举值' },
  { location: 'src/core/model.ts\t(module)\t接纳', reason: '接口枚举值' },
  { location: 'src/core/model.ts\t(module)\t缓冲', reason: '接口枚举值' },
  { location: 'src/core/model.ts\t(module)\t跟踪中', reason: '接口枚举值' },
  { location: 'src/core/model.ts\t(module)\t退回', reason: '接口枚举值' },
  { location: 'src/core/occupancy.ts\tactive\t接纳', reason: '接口枚举值' },
  { location: 'src/core/occupancy.ts\tbuffer\t缓冲', reason: '接口枚举值' },
  { location: 'src/core/occupancy.ts\tlive\t接纳', reason: '接口枚举值' },
  { location: 'src/core/occupancy.ts\tplanItem\t接纳', reason: '接口枚举值' },
  { location: 'src/core/pool-capacity.ts\tallocation\t接纳', reason: '接口枚举值' },
  { location: 'src/core/pool-capacity.ts\talwaysFree\t按成员', reason: '接口枚举值' },
  { location: 'src/core/pool-capacity.ts\tfreeSoon\t按成员', reason: '接口枚举值' },
  { location: 'src/core/pool-capacity.ts\tused\t缓冲', reason: '接口枚举值' },
  { location: 'src/core/pool-impact.ts\treason\t硬派', reason: '接口枚举值' },
  { location: 'src/core/pools.ts\tpoolCap\t按人数', reason: '接口枚举值' },
  { location: 'src/core/readiness.ts\thandover\t待批', reason: '接口枚举值' },
  { location: 'src/core/v1-conversion.ts\tconfirmed\t接纳', reason: '库里存的值' },
  { location: 'src/core/v1-conversion.ts\tconvertV1\t不限', reason: '库里存的值' },
  { location: 'src/core/v1-conversion.ts\tdecision\t接纳', reason: '库里存的值' },
  { location: 'src/core/v1-conversion.ts\tdecision\t退回', reason: '库里存的值' },
  { location: 'src/core/v1-conversion.ts\tpendingPool\t待确认', reason: '库里存的值' },
  { location: 'src/core/v1-conversion.ts\tpool\t占池', reason: '库里存的值' },
  { location: 'src/core/v1-conversion.ts\tpool\t按成员', reason: '库里存的值' },
  { location: 'src/core/v1-conversion.ts\trow\t不限', reason: '库里存的值' },
  { location: 'src/server/notifications.ts\toverloadCause\t硬派', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\tboarded\t待发布', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\thomeCards\t退回', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\toverloadedCard\t按人数', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\tpending\t待批', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\ttext\t接纳', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\twaiting\t接纳', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\twaitingSeal\t接纳', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\twaitingTasks\t接纳', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tImports\t事务', reason: '模板表名列名' },
  { location: 'src/web/index.tsx\tshownItem\t接纳', reason: '接口枚举值' },
  { location: 'src/web/intent-view.ts\trowFields\t按人数', reason: '接口枚举值' },
  { location: 'src/web/page-conclusions.ts\tactive\t跟踪中', reason: '接口枚举值' },
  { location: 'src/web/page-conclusions.ts\tcounts\t接纳', reason: '接口枚举值' },
  { location: 'src/web/swap-view.ts\tcanSwap\t按成员', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\treach\t待发布', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\treach\t接纳', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\treach\t跟踪中', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\treach\t退回', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tresult\t接纳', reason: '接口枚举值' },
];

const firstVersionPages = new Set(['HomeWork', 'Overview', 'TrainDetails', 'Queue', 'Items', 'ItemDetail', 'PeopleView', 'Pool', 'Trials',
  'AcceptForm', 'BoardingVerdict', 'CapacityChanges', 'CardInput', 'CurrentTrainCard', 'HomeItems', 'ItemSchedule',
  'QueueEarlierTrain', 'RemainingButton', 'RevokeTrial', 'SeatGrid', 'Sources', 'TrainPool', 'TrialSummary', 'TrialTimeline']);
const firstVersionFiles = new Set(['src/web/people-board.tsx', 'src/web/people-conclusion.ts']);

export const firstVersionAllowlist = [
  ...[...firstVersionPages].map((name) => ({ location: `src/web/index.tsx\t${name}\t*`, reason: '网页到不了的第一版页面' })),
  ...[...firstVersionFiles].map((file) => ({ location: `${file}\t(module)\t*`, reason: '网页到不了的第一版页面' })),
];

function location(node: ts.Node): string {
  for (let scope = node.parent; scope; scope = scope.parent) {
    if (ts.isFunctionDeclaration(scope) || ts.isMethodDeclaration(scope) || ts.isVariableDeclaration(scope)) {
      if (scope.name) return scope.name.getText();
    }
  }
  return '(module)';
}

export function scanSource(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const matches: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
      const words = oldWordMatches(node.text);
      let legacy: string | undefined;
      if (firstVersionFiles.has(file)) legacy = '(module)';
      if (file === 'src/web/index.tsx') for (let scope = node.parent; scope; scope = scope.parent) {
        if (ts.isFunctionDeclaration(scope) && scope.name && firstVersionPages.has(scope.name.text)) legacy = scope.name.text;
      }
      if (legacy && words.length) matches.push(`${file}\t${legacy}\t*`);
      else for (const word of words) matches.push(`${file}\t${location(node)}\t${word}`);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return [...new Set(matches)].sort();
}

export function scanProject(root = process.cwd()): string[] {
  function walk(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return walk(path);
      if (!/\.tsx?$/.test(path)) return [];
      return scanSource(relative(root, path).replaceAll('\\', '/'), readFileSync(path, 'utf8'));
    });
  }
  return ['src/web', 'src/server', 'src/core'].flatMap((directory) => walk(join(root, directory))).sort();
}
