// 各页的内容长什么样：都从核心的查询（q）推出来，核心改了字段，这里跟着变
import type { q } from '../../plan/query.ts';
import type { Id } from '../../plan/types.ts';

type Got<K extends keyof typeof q> = NonNullable<ReturnType<(typeof q)[K]>>;

export type MineView = Got<'mine'>;
export type TaskRow = MineView['now'][number];
export type TaskLine = Got<'tasks'>['rows'][number];
export type TaskFull = Got<'task'>;
export type LoadBar = MineView['load'][number];
export type OverRow = MineView['overs'][number];
export type Act = TaskRow['more'][number];
/** 按钮带的参数里的那几个编号。核心的 Btn 只说 payload 是个对象 */
export const given = (a: { payload: object }) => a.payload as { taskIds?: Id[]; taskId?: Id; items?: { targetId: Id }[] };

export type HomeView = Got<'home'>;
export type HomeTodo = HomeView['todo'][number];
export type HomeDoing = NonNullable<HomeView['doing']>[number];
export type WishCard = Got<'wishes'>[number];
export type WishRow = WishCard['rows'][number];
export type CoordView = Got<'coord'>;
export type CoordItem = CoordView['rows'][number];
export type BossView = Got<'boss'>;
export type BossRow = BossView['rows']['today'][number];
export type BossTrain = BossView['trains'][number];
export type BossCard = BossTrain['shifts'][number];
export type BossPlan = Got<'bossPlan'>;

export type DemandsView = Got<'demands'>;
export type DemandCard = DemandsView['rows'][number];
export type DemandView = Got<'demand'>;
export type ContentCard = DemandView['contents'][number];
export type TargetRow = ContentCard['targets'][number];
export type NeedCard = DemandView['needs'][number];
export type SharedCard = Got<'shared'>;
export type MatrixView = Got<'matrix'>;
export type SplitView = Got<'split'>;
export type SplitContent = SplitView['contents'][number];
export type SplitRow = SplitContent['rows'][number];
export type LogRow = Got<'logs'>['rows'][number];

export type PlanView = Got<'plan'>;
export type PlanRow = PlanView['rows'][number];
export type PlanTarget = PlanRow['targets'][number];
export type RoomCard = Got<'room'>[number];
export type AnalysisView = Got<'analysis'>;

export type TeamsView = Got<'teams'>;
export type GroupCard = TeamsView['groups'][number];
export type PersonCard = GroupCard['people'][number];
export type GroupView = Got<'group'>;
export type HandView = Got<'hand'>;
export type PersonView = Got<'person'>;
export type TestsView = Got<'tests'>;
export type TestsShift = TestsView['shifts'][number];
export type RepliesView = Got<'replies'>;
export type Pile = RepliesView['piles'][number];
export type PileRow = Pile['rows'][number];

export type PartRow = Got<'parts'>['rows'][number];
export type TimelineView = Got<'timeline'>;
export type TrainLine = TimelineView['trains'][number];
export type ShiftCard = TrainLine['shifts'][number];
export type ShiftPage = Got<'shift'>;
export type TrainsView = Got<'trains'>;
export type TrainCard = TrainsView['rows'][number];
export type TrainPage = Got<'train'>;
export type MigrationView = Got<'migration'>;
export type SettingsView = Got<'settings'>;
export type SourceView = Got<'source'>;
export type RunRow = SourceView['runs'][number];
export type DiffCard = Got<'diffs'>[number];
export type OrphanRow = Got<'orphans'>[number];
