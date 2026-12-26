## ADDED Requirements

### Requirement: 版本页和班次页
版本页 SHALL 用时间轴同时看几列火车的班次；一个班次的页面写有几项内容、几项已合入、几项有风险、封版前还差什么，数字和下面的明细对得上（2.0.0 说明书 6.1 节）。

#### Scenario: A03 几班同时在做
- **WHEN** 同一周有两列火车封版
- **THEN** 时间轴上都看得到，各写各的日子

#### Scenario: V-21 第一句和明细
- **WHEN** 打开一个班次
- **THEN** 第一句里的数等于下面列出来的条数

## REMOVED Requirements

### Requirement: 班次页
**Reason**: 几列火车同时看。
**Migration**: 见 `train-overview` 的“版本页和班次页”。

### Requirement: 测试还空几人不算前一班全量测试的日子
**Reason**: 全量测试按实际天数占人。
**Migration**: 见 `test-rounds` 的“每班的全量测试”。

### Requirement: 当前班次卡
**Reason**: 不再只有一个当前班次。
**Migration**: 见 `role-workbench` 的“开发经理按火车看”。

### Requirement: 原班次总览其他块的去处
**Reason**: 历史说明。
**Migration**: 见 `train-overview` 的“版本页和班次页”。

### Requirement: 数字可以点开看来源
**Reason**: 保留。
**Migration**: 见 `train-overview` 的“版本页和班次页”。

### Requirement: 叠加已保存的试算
**Reason**: 不再保存试算。
**Migration**: 见 `trial-and-acceptance` 的“预览里看另几种安排”。

### Requirement: 上车一块
**Reason**: 并进班次页。
**Migration**: 见 `boarding-and-release` 的“登记合入和确认上车”。

### Requirement: 人力小卡
**Reason**: 并进班次页。
**Migration**: 见 `train-overview` 的“版本页和班次页”。

### Requirement: 1.1.0 的当前班次卡
**Reason**: 不再只有一个当前班次。
**Migration**: 见 `role-workbench` 的“开发经理按火车看”。
