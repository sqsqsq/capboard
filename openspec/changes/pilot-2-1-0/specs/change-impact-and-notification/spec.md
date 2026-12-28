## ADDED Requirements

### Requirement: 一次办很多条的合成几句
一次办很多条时，变更、通知和“接下来” SHALL 按问题合成几句，MUST NOT 逐条刷；每条的记录照旧留着（2.1.0 设计说明 5.1 节，D-260）。

#### Scenario: P47 一次引入 200 条
- **WHEN** 一次引入 200 条并排到本班
- **THEN** 回执和通知各只有几句，数目对得上
