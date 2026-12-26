## ADDED Requirements

### Requirement: 一份共用的核心
推算 SHALL 只有一份纯函数，服务端和网页共用：同样的数据、同样的今天，结果一样；MUST NOT 读系统时间、文件、网络（2.0.0 说明书第 4 章，D-213）。

#### Scenario: V-26 网页和服务端
- **WHEN** 网页上看预览，服务端保存
- **THEN** 日子和占用一样

### Requirement: 每天的上限和占用
人的上限 SHALL 按每天最多投入、请假、加入和离开算；组按名单相加或按人数；占用是任务、全量测试和修复、需求外工作三样相加，分配以后的任务才算；完成当天仍算占用（2.0.0 说明书 4.3 节）。挂在组上的需求外工作能只填总人天，每天几个人由它和起止日算出来；改了起止日，总数 MUST NOT 变（D-222）。

#### Scenario: P-01 加一个人
- **WHEN** 4 月 1 日加入一个人
- **THEN** 4 月 1 日起组的产能多 1 人，以前不变

#### Scenario: U-03 一段时间几人天
- **WHEN** 填一共 46 人天的需求外工作，23 个工作日
- **THEN** 每天占 2 个人，写“共 46 人天”；改短以后每天的人变多，总数还是 46

## REMOVED Requirements

### Requirement: 计算核心是纯函数
**Reason**: 网页也用它。
**Migration**: 见 `pool-and-occupancy` 的“一份共用的核心”。

### Requirement: 其他来源的占用
**Reason**: 保留。
**Migration**: 见 `pool-and-occupancy` 的“每天的上限和占用”。

### Requirement: 谁在池里
**Reason**: 保留加入日、离开日。
**Migration**: 见 `pool-and-occupancy` 的“每天的上限和占用”。

### Requirement: 已发生的占用
**Reason**: 保留。
**Migration**: 见 `data-store-and-audit` 的“过去冻结和更正”。

### Requirement: 改成已完成、已取消的当天
**Reason**: 保留。
**Migration**: 见 `pool-and-occupancy` 的“每天的上限和占用”。

### Requirement: 空闲、空闲人数和班次空余
**Reason**: 保留。
**Migration**: 见 `pool-and-occupancy` 的“每天的上限和占用”。

### Requirement: 几个人空着
**Reason**: 不再按端侧、云侧分类。
**Migration**: 见 `pool-and-occupancy` 的“每天的上限和占用”。

### Requirement: 即将空出的人
**Reason**: 保留，每组一行，不发通知。
**Migration**: 见 `people-view-and-pool` 的“团队页”。

### Requirement: 超载和缺口
**Reason**: 写明是哪几件叠在一起。
**Migration**: 见 `shared-work` 的“一个人所有工作一起算”。

### Requirement: 月度数字
**Reason**: 不再按自然月，按天看（D-223）。
**Migration**: 见 `people-view-and-pool` 的“团队页”。

### Requirement: 承接的占用
**Reason**: 分配以后才占。
**Migration**: 见 `pool-and-occupancy` 的“每天的上限和占用”。

### Requirement: 比例、整数和最大余数法
**Reason**: 人天可以有小数，不再每天取整。
**Migration**: 见 `pool-and-occupancy` 的“每天的上限和占用”。

### Requirement: 全量测试、开发修问题的分摊
**Reason**: 按组填，不再按权重自动分。
**Migration**: 见 `test-rounds` 的“每班的全量测试”。

### Requirement: 负载和长期超载
**Reason**: 负载在团队页，长期超出挪到分析页。
**Migration**: 见 `people-view-and-pool` 的“经常排多”。
