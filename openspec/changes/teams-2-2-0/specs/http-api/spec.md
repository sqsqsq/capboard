## ADDED Requirements

### Requirement: 2.2.0 加的接口
服务端 SHALL 在 `/api/v2/` 下加这几个接口：读写本人的列表设置（`prefs`）、按日期取更早的每日记录（`past`）、人力投入和它的导出（`report`、`report/export`）、核实版本（`source/check`）。原有接口 MUST 不改含义。没有身份的 MUST NOT 能写 `prefs`；`past` MUST 有 4 级以上；日期范围过长、参数不对的 MUST 说清楚地拒绝，MUST NOT 报 500（2.2.0 设计说明第 11 章）。

#### Scenario: 存列表设置
- **WHEN** 没选身份写 `prefs`；键名不合法；存一份很大的内容
- **THEN** 分别 403、400、400，已存的不变

#### Scenario: 取更早的记录
- **WHEN** 2 级的人调 `past`；4 级的人取一段超过上限的日期
- **THEN** 前者 403；后者拒绝，写明分段办理
