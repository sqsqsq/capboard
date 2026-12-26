## ADDED Requirements

### Requirement: 提需求
1 级以上的人 SHALL 能提需求：写名称、类型、要交付哪几项、希望上哪几列；可以先没有需求号；随火车的需求 MUST 在上车以前补上（2.0.0 说明书 3.2、5.2 节）。同一个需求号只能有一条需求。

#### Scenario: A01 先没有需求号
- **WHEN** 不填需求号提一条需求，估算、分配、开工
- **THEN** 都能办，页面提醒补号

#### Scenario: A02 后来补号
- **WHEN** 已经开工，再关联需求号
- **THEN** 还是同一条需求，任务和投入不变、不重复

### Requirement: 不随火车的工作
专项、临时事务和不随火车的需求 SHALL 不要求需求号和班次，照样占人；MUST NOT 进发布统计（2.0.0 说明书 3.2 节）。

#### Scenario: A13 专项占人
- **WHEN** 一个专项占两个人五天
- **THEN** 占用照算，不出现在班次和兑现里

### Requirement: 需求页
需求页 SHALL 能横着看一条需求在几列火车上的进度；一条需求的页面分交付计划、研发分工、依赖、变更记录（2.0.0 说明书 6.1 节）。

#### Scenario: A05 两列火车各一项
- **WHEN** 一条需求在两列火车上各有内容
- **THEN** 一行看得到两列各在哪一班、走到哪

### Requirement: 收尾和退回
系统 SHALL 能取消、关闭、恢复需求，退回补充，只跟踪；取消、恢复、退回要写原因，记录都在；已经有内容上车或发布的，MUST NOT 整条取消（2.0.0 说明书 3.2、5.2 节，D-204）。取消会撤出的每个目标都按“撤出”的权限过一遍，有一个不归本人管，MUST 整条不提交，写明由谁管（D-221）。

#### Scenario: H-13 取消
- **WHEN** 取消一条还没上车的需求
- **THEN** 没上车的目标一次撤出，任务等组长确认取消，能恢复

#### Scenario: A21 夹着别人管的火车
- **WHEN** 一条需求在甲管的火车 A、乙管的火车 B 都排了期，甲取消整条需求
- **THEN** 整条不提交，写明 B 由乙管，提示先撤出自己管的目标

## REMOVED Requirements

### Requirement: 提事务
**Reason**: 可以先没有需求号。
**Migration**: 见 `items` 的“提需求”。

### Requirement: 事务视图
**Reason**: 按需求看几列火车。
**Migration**: 见 `items` 的“需求页”。

### Requirement: 事务详情
**Reason**: 四个页签。
**Migration**: 见 `items` 的“需求页”。

### Requirement: 录老工作（承诺班次“双月版本”）
**Reason**: 双月版本归到不随火车。
**Migration**: 见 `items` 的“不随火车的工作”。

### Requirement: 需求的状态汇总
**Reason**: 按目标、内容、需求三层算。
**Migration**: 见 `delivery-targets` 的“进度和全部发布的日子”。

### Requirement: 退回、仅跟踪、关闭、取消、重新提
**Reason**: 保留成几个操作（D-204）。
**Migration**: 见 `items` 的“收尾和退回”。

### Requirement: 需求的超载怎么写
**Reason**: 写明是哪几件叠在一起。
**Migration**: 见 `shared-work` 的“一个人所有工作一起算”。
