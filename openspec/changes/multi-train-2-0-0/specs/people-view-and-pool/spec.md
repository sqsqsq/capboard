## ADDED Requirements

### Requirement: 团队页
团队页 SHALL 按组、按人写每天占了多少、还有多少、哪天超出、哪天有空，点一天看是哪几件工作；每组列出未来几个工作日内空出来的人和日子，天数照配置，只列名单不发通知（2.0.0 说明书 6.1 节，D-220）。

#### Scenario: V-20 点一天
- **WHEN** 点一个人超出的那天
- **THEN** 列出那天的几件工作，加起来等于显示的数

#### Scenario: V-20 快空出来的人
- **WHEN** 一个人手上最后一件工作 3 月 11 日做完，今天 3 月 4 日
- **THEN** 这个组那一行写着这个人 3 月 12 日空出来

### Requirement: 经常排多
分析页 SHALL 列出最近一段日子里经常排多的人和组，各有几天；看几天、几天算多照配置；用当天冻结的数，MUST NOT 用现在的安排倒推（2.0.0 说明书 4.9 节，D-220）。

#### Scenario: H-09 经常排多
- **WHEN** 最近 60 个工作日里，一个人有 12 天排多了
- **THEN** 分析页列出这个人和天数

### Requirement: 名单和组
3 级以上的人 SHALL 能维护组和名单：加人、换组、每天最多投入、请假、离开；改以前预览余量怎么变，过去的日子 MUST NOT 变；组名不能重复；借调仍记成请假，只扣原来的组（2.0.0 说明书 3.6、5.9 节）。

#### Scenario: P-02 请假
- **WHEN** 一个人请假 5 天
- **THEN** 这 5 天产能是 0，手上有任务的提醒换人

#### Scenario: H-42 改每天投入
- **WHEN** 把每天最多投入从 80% 改成 100%
- **THEN** 今天起按 100%，过去照旧

### Requirement: 新人分组
自己加入、还没分组的人 SHALL 出现在能办的人的工作台上：先找选的那个组的组长，没有就找其他能办的人，再没有找管理员；可以记“不分组”（2.0.0 说明书 2.4 节）。

#### Scenario: H-37 两个人同时办
- **WHEN** 一个人先分了组，另一个人再点
- **THEN** 409，写明已经分到哪个组

### Requirement: 没有组、没有人时
没有组、组里没有人、没有产能时，页面 SHALL 写清楚缺什么、找谁；MUST NOT 当成排满，也 MUST NOT 当成人手够（2.0.0 说明书 6.3 节）。

#### Scenario: H-34 只有空的组
- **WHEN** 建了组，还没有人
- **THEN** 写明还没有人，不给日子

## REMOVED Requirements

### Requirement: 人力视图
**Reason**: 各组人手换成团队页。
**Migration**: 见 `people-view-and-pool` 的“团队页”。

### Requirement: 条上的标记
**Reason**: 同上。
**Migration**: 见 `people-view-and-pool` 的“团队页”。

### Requirement: 人力池维护
**Reason**: 池改叫组。
**Migration**: 见 `people-view-and-pool` 的“名单和组”。

### Requirement: 人力池页的内容
**Reason**: 同上。
**Migration**: 见 `people-view-and-pool` 的“名单和组”。

### Requirement: 池管理
**Reason**: 同上。
**Migration**: 见 `people-view-and-pool` 的“名单和组”。

### Requirement: 人力页点一格看那天怎么算
**Reason**: 保留。
**Migration**: 见 `people-view-and-pool` 的“团队页”。

### Requirement: 名单卡片
**Reason**: 同上。
**Migration**: 见 `people-view-and-pool` 的“名单和组”。

### Requirement: 待纳入和办理人
**Reason**: 保留。
**Migration**: 见 `people-view-and-pool` 的“新人分组”。

### Requirement: 纳入和保持不占池
**Reason**: 保留，“不占池”改叫“不分组”。
**Migration**: 见 `people-view-and-pool` 的“新人分组”。

### Requirement: 改工具角色的预览和回执
**Reason**: 保留。
**Migration**: 见 `people-view-and-pool` 的“名单和组”。

### Requirement: 调池、借调、改回的预览
**Reason**: 保留，规则不变。
**Migration**: 见 `people-view-and-pool` 的“名单和组”。

### Requirement: 空和零
**Reason**: 保留。
**Migration**: 见 `people-view-and-pool` 的“没有组、没有人时”。

### Requirement: 池名不许重名
**Reason**: 保留。
**Migration**: 见 `people-view-and-pool` 的“名单和组”。

### Requirement: 人力页窗口一行的写法
**Reason**: 不再有起排日。
**Migration**: 见 `people-view-and-pool` 的“团队页”。

### Requirement: 1.2.0 的各组人手
**Reason**: 换成团队页。
**Migration**: 见 `people-view-and-pool` 的“团队页”。
