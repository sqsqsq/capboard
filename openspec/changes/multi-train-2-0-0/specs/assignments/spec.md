## ADDED Requirements

### Requirement: 任务的状态和日子
任务 SHALL 分设计、开发、测试、配合测试、返修五种，按等分配、等开始、进行中、已完成往前走；计划、首次计划、实际、预计四套日子分开留；预计按剩余人天、每人每天的投入和前面的任务逐日推算（2.0.0 说明书 3.7、4.4 节）。过了计划日没点完成的，MUST NOT 当成做完。

#### Scenario: V-05 实际开始晚于计划
- **WHEN** 计划 3 月 4 日开始，3 月 8 日才点开始
- **THEN** 预计完成日跟着往后，计划日和首次计划不变

#### Scenario: V-06 过期没点
- **WHEN** 计划日过了，没点完成
- **THEN** 标出已超期，任务还在进行中

### Requirement: 更新剩余
负责人 SHALL 能更新还剩几人天，带上从哪天起算；会让某个目标换班次的，MUST 写原因；实际人天选填（2.0.0 说明书 5.7 节）。

#### Scenario: X-01 剩余变多
- **WHEN** 剩余从 2 人天改成 6 人天，预计落到后一班
- **THEN** 要写原因，提出人和管理人收到通知

#### Scenario: A-11 负责人自己更新
- **WHEN** 2 级的负责人更新自己任务的剩余
- **THEN** 能保存；别人的任务要更高的等级

### Requirement: 换人
3 级以上的人 SHALL 能把没做完的任务换给同组的别人；今天起算新的人，今天以前的 MUST NOT 变；换上的、换下的、新旧负责人都收到通知（2.0.0 说明书 5.6 节）。没开始的只换人，日子不动。

#### Scenario: V-24 换人以前的日子
- **WHEN** 3 月 9 日把一条进行中的任务换给别人
- **THEN** 3 月 8 日两个人的占用和换之前逐字相同

#### Scenario: V-25 没开始的换人
- **WHEN** 换掉一条没开始的任务的人
- **THEN** 计划开始和完成日不动

## REMOVED Requirements

### Requirement: 承接和意向
**Reason**: 承接改叫任务；意向改成还没接单、没分配的任务，同样不占人。
**Migration**: 见 `assignments` 的“任务的状态和日子”、`group-commitments` 的“分工到组”。

### Requirement: 工期和默认前置
**Reason**: 改成按剩余人天逐日往下减。
**Migration**: 见 `assignments` 的“任务的状态和日子”。

### Requirement: 截止侧
**Reason**: 端侧、云侧两套封版日换成按部件设提前几天。
**Migration**: 见 `release-trains` 的“部件的提前就绪天数”。

### Requirement: 配合测试
**Reason**: 规则保留，写法换了。
**Migration**: 见 `test-rounds` 的“配合测试跟着测试走”。

### Requirement: 分配
**Reason**: 先接单，再分配。
**Migration**: 见 `group-commitments` 的“分配人”。

### Requirement: 硬派
**Reason**: 改叫“仍然安排”，照样要写原因。
**Migration**: 见 `group-commitments` 的“分配人”。

### Requirement: 点开始和完成
**Reason**: 开发完成就是提测，测试完成要记通过或退回。
**Migration**: 见 `assignments` 的“任务的状态和日子”。

### Requirement: 改承接的剩余天数
**Reason**: 改成记剩余人天。
**Migration**: 见 `assignments` 的“更新剩余”。

### Requirement: 补确认实际人天
**Reason**: 实际人天选填，不再催。
**Migration**: 见 `assignments` 的“更新剩余”。

### Requirement: 首次计划、当前预计、实际
**Reason**: 保留，多一套计划日。
**Migration**: 见 `assignments` 的“任务的状态和日子”。

### Requirement: 晚开工和超期
**Reason**: 保留，写法换了。
**Migration**: 见 `assignments` 的“任务的状态和日子”。

### Requirement: 我的承接
**Reason**: 换成工作台和我的任务。
**Migration**: 见 `role-workbench` 的“按角色给待办”。

### Requirement: 改剩余天数的预填和预览
**Reason**: 改成记剩余人天。
**Migration**: 见 `assignments` 的“更新剩余”。

### Requirement: 意向说清不占人
**Reason**: 接单也不占人，页面写明。
**Migration**: 见 `group-commitments` 的“接单不占人”。

### Requirement: 任务换人
**Reason**: 规则保留，一次操作存一条。
**Migration**: 见 `assignments` 的“换人”。
