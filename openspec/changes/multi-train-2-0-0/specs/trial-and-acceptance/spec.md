## ADDED Requirements

### Requirement: 预览里看另几种安排
系统 SHALL 不再单做试算页：分配的预览里写晚 1 天开始、多 1 人、少 1 人各是哪天好；提需求时能按大概工作量估一句，写明是粗估、不占人；排期的回执能复制成一段话（2.0.0 说明书 5.6 节，D-207）。预览和粗估 MUST NOT 保存、MUST NOT 占人。

#### Scenario: K-10 多一个人
- **WHEN** 两人四天的任务看“多 1 人”
- **THEN** 写出提前到哪天，不改填好的内容

#### Scenario: H-10 粗估一句
- **WHEN** 产品提需求时填大概 15 人天
- **THEN** 写最早可能哪一班、按什么估的；占用不变

## REMOVED Requirements

### Requirement: 试算
**Reason**: 不再单做一页（D-207）。
**Migration**: 见 `trial-and-acceptance` 的“预览里看另几种安排”。

### Requirement: 试算的入口、输入和版式
**Reason**: 同上。
**Migration**: 见 `trial-and-acceptance` 的“预览里看另几种安排”。

### Requirement: 试算的检查和边界
**Reason**: 同上。
**Migration**: 见 `trial-and-acceptance` 的“预览里看另几种安排”。

### Requirement: 赶不上的原因、离封版和最晚开工日
**Reason**: 按目标各自算。
**Migration**: 见 `delivery-targets` 的“预计由看板算”。

### Requirement: 如果……
**Reason**: 留“晚 1 天、多 1 人、少 1 人”。
**Migration**: 见 `trial-and-acceptance` 的“预览里看另几种安排”。

### Requirement: 预计班次、误车风险和离封版
**Reason**: 按目标各自算。
**Migration**: 见 `delivery-targets` 的“预计由看板算”。

### Requirement: 生成答复
**Reason**: 换成回执上的“复制”。
**Migration**: 见 `trial-and-acceptance` 的“预览里看另几种安排”。

### Requirement: 保存和撤销试算
**Reason**: 要先占人的用预留。
**Migration**: 见 `group-commitments` 的“预留人力”。

### Requirement: 排序会和依次试算
**Reason**: 换成排期页。
**Migration**: 见 `delivery-targets` 的“排期”。

### Requirement: 接纳
**Reason**: 组长接单、经理排期分开。
**Migration**: 见 `delivery-targets` 的“排期”、`group-commitments` 的“接单不占人”。

### Requirement: 重新接纳
**Reason**: 换成重新提交、恢复。
**Migration**: 见 `items` 的“收尾和退回”。

### Requirement: 插队和让路
**Reason**: 调整顺序，要写原因。
**Migration**: 见 `delivery-targets` 的“排期”。

### Requirement: 动用缓冲
**Reason**: 缓冲改叫预留。
**Migration**: 见 `group-commitments` 的“预留人力”。

### Requirement: 随火车发布
**Reason**: 保留。
**Migration**: 见 `items` 的“不随火车的工作”。

### Requirement: 改承诺
**Reason**: 首次计划不变。
**Migration**: 见 `delivery-targets` 的“改计划”。

### Requirement: 产品的粗算
**Reason**: 提需求时只估一句。
**Migration**: 见 `trial-and-acceptance` 的“预览里看另几种安排”。

### Requirement: 依据不完整的写法
**Reason**: 没分工、没估的不给日子。
**Migration**: 见 `delivery-targets` 的“预计由看板算”。
