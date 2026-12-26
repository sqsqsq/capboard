## ADDED Requirements

### Requirement: 库结构 4
系统 SHALL 用 Node.js 自带的 `node:sqlite` 存一个库，库结构版本 4；和版本 3 比，表不变，只给通知加一列（2.0.0 说明书 8.1 节）。

#### Scenario: O-12 空目录启动
- **WHEN** 数据目录是空的，启动 2.0.0
- **THEN** 按配置建库，写一条空的起点

### Requirement: 一次操作存一条
每次写入 SHALL 追加一条记录：哪种操作、谁、什么时候、几级、原因、改了哪些的改前改后；记录的行号就是数据版本号；存改动，MUST NOT 只存命令（2.0.0 说明书 8.2 节，D-212）。“没有这个字段”和“值是空”要分得清。

#### Scenario: A-07 每次都有记录
- **WHEN** 分配一条任务，动了任务、日子和通知
- **THEN** 只有一条记录，改前改后都在里面

### Requirement: 重放只套改动
当前数据 SHALL 从最后一个起点开始按顺序套改动得到，MUST NOT 重跑规则；内存里的、重放的、网页增量套出来的、重新取的四份逐字相同（2.0.0 说明书 8.3 节）。

#### Scenario: A07 重启以后
- **WHEN** 办了几十次操作，重启服务
- **THEN** 数据和重启以前逐字相同

### Requirement: 看过去某一天
系统 SHALL 能看过去任意一天结束时的样子，整页只读；升级以前的日子也能看（2.0.0 说明书 6.6、8.4 节，D-216）。

#### Scenario: A-04 选过去的一天
- **WHEN** 看 3 月 4 日，那时还没分配
- **THEN** 显示当时的样子，写操作都不可用

### Requirement: 过去冻结和更正
过去每一天的占用 SHALL 冻结，以后改数据不改写它；更正已经发生的事要 5 级和原因，只重算选定的那天（2.0.0 说明书 5.9、8.5 节）。

#### Scenario: H-07 离开的人
- **WHEN** 一个人 3 月 10 日离开名单
- **THEN** 3 月 10 日以前的占用不变

#### Scenario: A-05 更正一天
- **WHEN** 5 级更正 3 月 8 日的实际开始日
- **THEN** 只有这一天重算

### Requirement: 编号只增不减
每种对象的编号 SHALL 由计数器给，删掉也 MUST NOT 复用；升级来的沿用原来的编号（2.0.0 说明书 3.9 节）。

#### Scenario: A15 旧编号
- **WHEN** 升级以后按 1.2.0 的需求编号搜索
- **THEN** 找得到同一条

### Requirement: 改动记录
系统 SHALL 有全站改动记录，能按操作、人、对象、日期筛；1.x 的旧记录也查得到，内容按等级过滤（2.0.0 说明书 2.5、7.1 节）。

#### Scenario: H-50 筛一个人
- **WHEN** 按人和日期筛
- **THEN** 每条写清改前改后和原因

## REMOVED Requirements

### Requirement: SQLite 存储
**Reason**: 通知多一列，记录种类换了。
**Migration**: 见 `data-store-and-audit` 的“库结构 4”。

### Requirement: 录入记录
**Reason**: 1.x 按字段记，2.0.0 按操作记；旧记录原样留着。
**Migration**: 见 `data-store-and-audit` 的“一次操作存一条”。

### Requirement: 数据版本号
**Reason**: 记录的行号就是版本号，返回里叫 version。
**Migration**: 见 `data-store-and-audit` 的“一次操作存一条”。

### Requirement: 重放得到当前数据
**Reason**: 不再重跑规则。
**Migration**: 见 `data-store-and-audit` 的“重放只套改动”。

### Requirement: 回看任意一天
**Reason**: 升级以前的日子也能看。
**Migration**: 见 `data-store-and-audit` 的“看过去某一天”。

### Requirement: 已发生的数据锁定和更正
**Reason**: 保留。
**Migration**: 见 `data-store-and-audit` 的“过去冻结和更正”。

### Requirement: 存储接口
**Reason**: 接口跟着新的记录换。
**Migration**: 见 `data-store-and-audit` 的“库结构 4”。

### Requirement: 人员 id 不复用
**Reason**: 所有对象都用计数器编号。
**Migration**: 见 `data-store-and-audit` 的“编号只增不减”。

### Requirement: 1.1.0 的记录种类和字段
**Reason**: 只读，不再写。
**Migration**: 见 `upgrade-to-2-0-0` 的“旧记录原样留着”。

### Requirement: 改动记录的改前改后
**Reason**: 改前改后直接存在记录里。
**Migration**: 见 `data-store-and-audit` 的“改动记录”。

### Requirement: 改动记录的脱敏
**Reason**: 过滤只有一个函数。
**Migration**: 见 `identity-and-permissions` 的“谁看得到什么”。
