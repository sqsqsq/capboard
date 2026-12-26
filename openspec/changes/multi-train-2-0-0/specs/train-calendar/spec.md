## ADDED Requirements

### Requirement: 工作日
工作日 SHALL 来自日历文件的节假日和调休，4 级能单独改今天以后的某一天；超出日历范围的写“暂无法排期”，MUST NOT 外推（2.0.0 说明书 4.1 节）。

#### Scenario: C-01 节假日和调休
- **WHEN** 按内置的 2027 年日历算每月工作日
- **THEN** 和日历文件一致

#### Scenario: S-09 做到年底以后
- **WHEN** 任务算到日历最后一天还没完
- **THEN** 不给班次，写明超出日历范围

### Requirement: 日历快到头
离日历最后一天不到 90 天，系统 SHALL 提醒一次，写明怎么换新一年的日历文件；同一个最后一天 MUST NOT 重复提醒（2.0.0 说明书 4.1、11.2 节）。

#### Scenario: C-25 剩 89 天
- **WHEN** 日历剩 89 天
- **THEN** 4 级、5 级各收一次，第二天不再发

## REMOVED Requirements

### Requirement: 工作日表和日期约定
**Reason**: 多了单独改某一天。
**Migration**: 见 `train-calendar` 的“工作日”。

### Requirement: 班次日期推算
**Reason**: 从发布日往回推，规则按火车设。
**Migration**: 见 `release-trains` 的“每班的日子”。

### Requirement: 是否发车
**Reason**: 保留。
**Migration**: 见 `release-trains` 的“不发车的班次”。

### Requirement: 起排日
**Reason**: 不再有起排日，从今天起算。
**Migration**: 见 `train-calendar` 的“工作日”。

### Requirement: 调整某一班的参数
**Reason**: 逐班改，改哪个记哪个。
**Migration**: 见 `release-trains` 的“每班的日子”。

### Requirement: 日历参数页
**Reason**: 放到火车和班次页。
**Migration**: 见 `release-trains` 的“每班的日子”。

### Requirement: 日历每一格的来源
**Reason**: 不逐格写；单独改过的班次标“单独设置”（D-223）。
**Migration**: 见 `release-trains` 的“每班的日子”。

### Requirement: 按年度分两组确认
**Reason**: 改成按火车和年（D-202）。
**Migration**: 见 `release-trains` 的“每年两组确认”。

### Requirement: 未确认的全量测试人天的标记
**Reason**: 只在年度确认和准备清单里标，不逐天标（D-223）。
**Migration**: 见 `release-trains` 的“每年两组确认”。

### Requirement: 从 1.0.0 升级来的日历
**Reason**: 历史要求。
**Migration**: 见 `upgrade-to-2-0-0` 的“旧数据变成什么”。

### Requirement: 日历快到头和换年
**Reason**: 保留，换年仍换日历文件。
**Migration**: 见 `train-calendar` 的“日历快到头”。
