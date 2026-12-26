## ADDED Requirements

### Requirement: 第一版的库分两步升
2.0.0 打开第一版的库 SHALL 停下，写明先用 1.2.0 的 `migrate-v1` 迁一次再升；MUST NOT 直接改这个库（2.0.0 说明书 9.1 节，D-206）。

#### Scenario: O-17 两步升级
- **WHEN** 第一版的库先用 1.2.0 迁移，再用 2.0.0 启动
- **THEN** 升级成功，核对单没有说不出原因的差异

## REMOVED Requirements

### Requirement: 第一版数据的转换规则
**Reason**: 先用 1.2.0 迁（D-206）。
**Migration**: 见 `v1-migration` 的“第一版的库分两步升”。

### Requirement: 转换后的两条核对口径
**Reason**: 逐项对照，每处写原因。
**Migration**: 见 `upgrade-to-2-0-0` 的“预演和复核”。

### Requirement: migrate-v1 迁移正式实例
**Reason**: 2.0.0 不带这个命令。
**Migration**: 见 `v1-migration` 的“第一版的库分两步升”。
