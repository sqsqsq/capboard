import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { oldWordMatches } from './plain-language.ts';
export { oldWords, oldWordMatches } from './plain-language.ts';

// 值和页面文案的用语相同，源码扫描时逐处记录允许保留的理由。

export const allowedOldWords = [
  { location: 'src/web/index.tsx\tImports\t承接', reason: '模板的表名列名' },
  { location: 'src/web/index.tsx\tImports\t池', reason: '模板的表名列名' },
  { location: 'src/web/index.tsx\titems\t接纳', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\titems\t退回', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\twriteReceipt\t退回', reason: '接口枚举值' },
  { location: 'src/web/receipt-metric.ts\treceiptMetric\t超载', reason: '接口枚举值' },
  { location: 'src/web/receipt-metric.ts\tshortage\t池', reason: '接口枚举值' },
  { location: 'src/web/roster-view.ts\trecordActions\t缓冲', reason: '接口枚举值' },
  { location: 'src/web/roster-view.ts\tsource\t按人数', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tboards\t不限', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tbyCount\t按人数', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tfull\t按人数', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tgap\t接纳', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tintents\t接纳', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tlineBars\t按人数', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tnote\t按人数', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tnow\t接纳', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tpoolSource\t按人数', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tproductRow\t接纳', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\tstatus\t待分配', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\ttable\t按人数', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\ttodoRows\t接纳', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\ttodoRows\t退回', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\ttodoRows\t预计延期', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\twaiting\t接纳', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\twho\t按人数', reason: '接口枚举值' },
  { location: 'src/web/v2-view.ts\twords\t接纳', reason: '接口枚举值' },
  { location: 'src/core/v1-conversion.ts\tconvertV1\t缓冲', reason: '接口枚举值' },
  { location: 'src/server/http.ts\tactor\t占池', reason: '接口枚举值' },
  { location: 'src/server/http.ts\tdispatch\t接纳', reason: '接口枚举值' },
  { location: 'src/server/http.ts\tdraft\t接纳', reason: '接口枚举值' },
  { location: 'src/server/http.ts\texpectedBoarding\t接纳', reason: '接口枚举值' },
  { location: 'src/server/http.ts\tid\t试算', reason: '接口枚举值' },
  { location: 'src/server/http.ts\tmatches\t退回', reason: '接口枚举值' },
  { location: 'src/server/notifications.ts\tcommitted\t接纳', reason: '接口枚举值' },
  { location: 'src/server/notifications.ts\tjoinNotices\t占池', reason: '接口枚举值' },
  { location: 'src/server/notifications.ts\tplanNotices\t待上车', reason: '接口枚举值' },
  { location: 'src/server/notifications.ts\tplanNotices\t接纳', reason: '接口枚举值' },
  { location: 'src/server/notifications.ts\tplanNotices\t退回', reason: '接口枚举值' },
  { location: 'src/server/ops/demo.ts\tdemoData\t不限', reason: '库里存的值' },
  { location: 'src/server/ops/demo.ts\tdemoData\t按人数', reason: '库里存的值' },
  { location: 'src/server/ops/demo.ts\titem\t接纳', reason: '库里存的值' },
  { location: 'src/server/ops/demo.ts\t{ id, ...fields }\t按成员', reason: '库里存的值' },
  { location: 'src/server/ops/migrate-v1.ts\tmigrateV1\t意向', reason: 'CLI 和日志' },
  { location: 'src/server/ops/migrate-v1.ts\tmigrateV1\t承接', reason: 'CLI 和日志' },
  { location: 'src/server/ops/migrate-v1.ts\tmigrateV1\t接纳', reason: 'CLI 和日志' },
  { location: 'src/server/routes/assignments.ts\tautoSupport\t不限', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tnext\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tnextItem\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tparsed\t不限', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tparsed\t按人数', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tplanQueued\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tpooledWorkflow\t待分配', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tpooledWorkflow\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tprepare\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tprepare\t跟踪中', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tprepare\t退回', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tqueueOrder\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\treadyQueue\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tresult\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\trow\t不限', reason: '接口枚举值' },
  { location: 'src/server/routes/assignments.ts\tstatus\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/boarding.ts\tchecklist\t待上车', reason: '接口枚举值' },
  { location: 'src/server/routes/boarding.ts\tonChecklist\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/boarding.ts\tprepare\t待上车', reason: '接口枚举值' },
  { location: 'src/server/routes/calendar.ts\tblockers\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/calendar.ts\tcommitted\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/delivery-review.ts\taccept\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/imports.ts\tinitialActor\t占池', reason: '接口枚举值' },
  { location: 'src/server/routes/items.ts\tcheckTestStart\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/items.ts\treason\t退回', reason: '接口枚举值' },
  { location: 'src/server/routes/items.ts\tsetStatus\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/items.ts\tstatuses\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/items.ts\tstatuses\t退回', reason: '接口枚举值' },
  { location: 'src/server/routes/items.ts\tupdateRemaining\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/items.ts\tvalidateItem\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/join.ts\tapplicant\t占池', reason: '接口枚举值' },
  { location: 'src/server/routes/join.ts\tcreated\t占池', reason: '接口枚举值' },
  { location: 'src/server/routes/join.ts\tdrafts\t待批', reason: '接口枚举值' },
  { location: 'src/server/routes/join.ts\topen\t待批', reason: '接口枚举值' },
  { location: 'src/server/routes/join.ts\townRequest\t待批', reason: '接口枚举值' },
  { location: 'src/server/routes/join.ts\tpayload\t占池', reason: '接口枚举值' },
  { location: 'src/server/routes/join.ts\tprepare\t待批', reason: '接口枚举值' },
  { location: 'src/server/routes/join.ts\trows\t待批', reason: '接口枚举值' },
  { location: 'src/server/routes/join.ts\tsame\t待批', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\tcolumn\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\tcolumn\t退回', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\tcolumns\t待上车', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\tcolumns\t待分配', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\tcolumns\t待发布', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\tcolumns\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\titems\t预计延期', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\tpersonLoads\t按成员', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\tpoolViewsRoute\t跟踪中', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\trows\t不限', reason: '接口枚举值' },
  { location: 'src/server/routes/pool-views.ts\tsavedOverlay\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/pool.ts\tleaveDraft\t占池', reason: '接口枚举值' },
  { location: 'src/server/routes/pool.ts\tparallelDraft\t事务', reason: '接口枚举值' },
  { location: 'src/server/routes/pool.ts\tparallelDraft\t缓冲', reason: '接口枚举值' },
  { location: 'src/server/routes/pool.ts\tpool\t占池', reason: '接口枚举值' },
  { location: 'src/server/routes/pool.ts\tpoolRoute\t超载', reason: '接口枚举值' },
  { location: 'src/server/routes/pool.ts\tpoolValue\t占池', reason: '接口枚举值' },
  { location: 'src/server/routes/pool.ts\troles\t占池', reason: '接口枚举值' },
  { location: 'src/server/routes/queue-summary.ts\tconclusions\t退回', reason: '接口枚举值' },
  { location: 'src/server/routes/queue-summary.ts\tlabel\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/queue.ts\tcurrent\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/queue.ts\tnames\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/queue.ts\tprepare\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/queue.ts\trequireReplanning\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/queue.ts\tvalue\t接纳', reason: '接口枚举值' },
  { location: 'src/server/routes/work-pools.ts\tpreparePool\t按人数', reason: '接口枚举值' },
  { location: 'src/server/routes/work-pools.ts\tpreparePool\t按成员', reason: '接口枚举值' },
  { location: 'src/server/saved-trials.ts\tvalue\t接纳', reason: '接口枚举值' },
  { location: 'src/server/saved-trials.ts\twithSavedTrials\t接纳', reason: '接口枚举值' },
  { location: 'src/web/accounts.ts\thomeJoin\t待批', reason: '接口枚举值' },
  { location: 'src/web/accounts.ts\topen\t待批', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tV2AssignDrawer\t不限', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tV2AssignDrawer\t按成员', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tV2AssignDrawer\t接纳', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tV2CardForm\t退回', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tV2Item\t接纳', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tV2PoolEditor\t按人数', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tV2PoolEditor\t按成员', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tV2RosterEditor\t事务', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tV2RosterEditor\t缓冲', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\t[source, setSource]\t按成员', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tawaitingStart\t接纳', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tcolumns\t接纳', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tcolumns\t退回', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tended\t待发布', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\titems\t跟踪中', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tneed\t缓冲', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\topenLegacyItem\t接纳', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\treadOnly\t待发布', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\twriteReceipt\t缓冲', reason: '接口枚举值' },
  { location: 'src/web/intent-confirm.tsx\tIntentConfirmDrawer\t按成员', reason: '接口枚举值' },
  { location: 'src/web/intent-view.ts\tintentRows\t接纳', reason: '接口枚举值' },
  { location: 'src/web/intent-view.ts\tn\t接纳', reason: '接口枚举值' },
  { location: 'src/web/item-intent.tsx\tlive\t接纳', reason: '接口枚举值' },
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
  { location: 'src/web/cards.ts\tstages\t待上车', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\tstages\t待分配', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\tstages\t待发布', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\tstages\t待开发', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\tstages\t待测试', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\tstages\t待设计', reason: '接口枚举值' },
  { location: 'src/web/cards.ts\tstages\t接纳', reason: '接口枚举值' },
  { location: 'src/web/index.tsx\tImports\t事务', reason: '模板的表名列名' },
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
