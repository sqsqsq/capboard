## ADDED Requirements

### Requirement: 登记合入和确认上车
管理人 SHALL 登记哪些交付内容的代码已经合入，封版日起确认上车；只有已合入的能上车；MUST NOT 从平台状态推断合没合入（2.0.0 说明书 4.6、5.5 节，D-211）。

#### Scenario: A12 两项不同步
- **WHEN** 一项合入了还在测，一项测完了没合入
- **THEN** 第一项能上车，第二项不能，写明先登记合入

#### Scenario: A01 没有需求号
- **WHEN** 随火车的需求没有补需求号就确认上车
- **THEN** 拒绝，写明先关联需求号

### Requirement: 本班未上车
确认上车时没勾上的 SHALL 每次留一条：哪一班、为什么、建议的下一班、选定的下一班；几次没上车就有几条（2.0.0 说明书 3.2 节）。

#### Scenario: H-13 没按计划发布的
- **WHEN** 一项内容连着两班没上车
- **THEN** 两条都查得到，各有原因

### Requirement: 确认发布
管理人 SHALL 按实际发布日确认发布，留下一份固定的报告：上了哪些、没上哪些、原定哪天、实际哪天；以后的改动 MUST NOT 改这份报告（2.0.0 说明书 5.5 节）。没做完的任务不自动结束。

#### Scenario: A14 发布后追加内容
- **WHEN** 发布以后同一条需求再加内容
- **THEN** 这一班的报告不变

#### Scenario: H-12 没确认上车的
- **WHEN** 发布时有一项没确认上车
- **THEN** 不算已发布，写进没上车的一栏

## REMOVED Requirements

### Requirement: 封版检查清单
**Reason**: 改成先登记合入，封版日起确认上车。
**Migration**: 见 `boarding-and-release` 的“登记合入和确认上车”。

### Requirement: 记上车
**Reason**: 只看代码合没合入，测试没完是风险。
**Migration**: 见 `boarding-and-release` 的“登记合入和确认上车”。

### Requirement: 记本班未上车
**Reason**: 按交付目标记。
**Migration**: 见 `boarding-and-release` 的“本班未上车”。

### Requirement: 上车清单
**Reason**: 并进班次页。
**Migration**: 见 `train-overview` 的“版本页和班次页”。

### Requirement: 发车报告
**Reason**: 按交付目标出报告。
**Migration**: 见 `boarding-and-release` 的“确认发布”。

### Requirement: 发车
**Reason**: 发布报告固定，发布后的补录另记。
**Migration**: 见 `boarding-and-release` 的“确认发布”。

### Requirement: 交付复盘
**Reason**: 按首次计划算，分目标和完整内容两层。
**Migration**: 见 `delivery-targets` 的“兑现”。
