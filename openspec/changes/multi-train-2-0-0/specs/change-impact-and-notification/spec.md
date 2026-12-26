## ADDED Requirements

### Requirement: 保存前预览和回执
每个写操作 SHALL 在保存前给预览，写会变什么、谁会超出、通知谁；保存后给回执，以服务端返回的为准；预览 MUST NOT 落库（2.0.0 说明书 5.1、6.5 节）。请假原因不写进别人看得到的预览和通知。

#### Scenario: V-26 预览和保存一样
- **WHEN** 换人时一起改剩余，看预览再保存
- **THEN** 保存后的日子和预览一样

### Requirement: 两个人同时改
服务端 SHALL 一次处理一个写入；请求带的版本以后，要改的那几条被别人动过的返回 409，写明谁、什么时候、改前改后；没碰到同一条的照常保存（2.0.0 说明书 8.6 节）。填的数照别的记录预填的，那条记录在打开以后被别人改过：没动这些数的 SHALL 照常保存、跟着新的规则走，MUST NOT 存成单独设置；动了的 SHALL 返回 409。系统自己记的标记和编号计数 MUST NOT 算冲突。

#### Scenario: A-06 改同一条
- **WHEN** 两个人从同一版改同一条任务
- **THEN** 后存的 409，填的内容还在

#### Scenario: A24 规则改了、备注照存
- **WHEN** 两个人共管一列火车，乙打开“编辑班次”以后，甲把火车的全量测试从 3 天改成 4 天；乙只改了备注，再保存
- **THEN** 存得进，这一班跟着新规则走，是 4 天；乙要是也改了天数，就是 409，写明甲改了什么

### Requirement: 通知谁由操作决定
通知 SHALL 只发给要做事的和受影响的人，不发给办的那个人；同一次操作同一个人合成一条；写名字、不写编号，点了到具体的地方（2.0.0 说明书 5.1 节）。

#### Scenario: A19 只通知受影响的那一列
- **WHEN** 一项共用工作晚了，只有火车 A 来不及
- **THEN** A 的管理人和提出人收到，B 的收不到

#### Scenario: H-47 一个人兼几种身份
- **WHEN** 提出人又是负责人
- **THEN** 同一次操作只收一条

### Requirement: 每天到点的事
系统 SHALL 每天按新的日子算一遍，提醒该开始、该完成、过期没更新、封版前没登记合入、日历快到头的；停机几天也只按现在的情况提醒一次，同一件事同一天 MUST NOT 重复提醒（2.0.0 说明书 5.10 节）。

#### Scenario: L5 停机三天再启动
- **WHEN** 停机期间有任务到期
- **THEN** 补上中间几天的冻结，到期的提醒一次

## MODIFIED Requirements

### Requirement: 通知渠道：站内照发，服务端插件另加
发通知 SHALL 总是写站内通知；正式实例配的服务端插件提供了 `notify` 的，同一条通知再交给插件的 `send` 一起发，是另加的，MUST NOT 顶掉站内通知（D-103）。不配服务端插件，或插件没提供 `notify` 的，只有站内通知。

- `send({ to, kind, title, body, link })`（《二次开发说明书》5.1 节）：`to` 是收件人的人员对象，带工号 `empNo`，只放名单里的人；`link` 是以 `/#` 开头的地址（如 `/#/demand/D26`），插件在前面拼上对外地址。
- 发给谁由看板定，每种操作通知谁见 2.0.0 说明书第 5 章各表，不在服务端插件里定（D-73）。
- 统一账号模式（2026-12-14，D-166）：`join-request` 照常交给插件；还不在名单里的申请人（如被驳回的）的 `join-result` MUST NOT 交给插件，也没有站内通知：登录以后在首页看结果和原因。
- 写入 MUST NOT 等插件的 `send` 发完：站内通知写完，写入就返回；`send` 在后台发。
- `send` 抛错：记日志；写入照常成功，站内通知照常。
- `kind` 取《二次开发说明书》5.1 节那张表里的词，和操作的对照在代码 `src/server/notice-kind.ts`。1.2.0 有的词照旧用；2.0.0 新加 `item-closed`、`released`、`work-reply`、`ready`、`rework`、`source-changed`、`train-day`、`notice`；`forced`（超上限统一是 `overload`）、`cotest-actual`、`trial-revoked` 不再发。
- 插件契约不变（`apiVersion` 还是 2）：插件按 `kind` 分渠道时，没见过的 `kind` 按普通消息发，MUST NOT 报错；新的种类列在《发布说明》里（2026-12-17，D-179、D-182）。
- `send` 抛错或返回被拒的 Promise：服务端记 `notification-error`（带调用栈），业务写入和站内通知照常、不回滚（2026-12-17 写明，同上一条“`send` 抛错”）。

（2.0.0 说明书第 5 章、《二次开发说明书》5.1 节；F-13、F-59；D-44、D-73、D-92、D-103、D-166、D-179、D-182）

#### Scenario: 插件遇到新种类（H-48）
- **GIVEN** 演示数据，正式配置配一个契约第 2 版的测试插件（同 O-11），它只认 1.0.0 已有的 `kind`，没见过的按普通消息记下
- **WHEN** 触发 `train-dates`、`intake`、`calendar-ending`；再让 `send` 抛错，触发一次
- **THEN** 插件收到新种类，按普通消息记下，不报错；抛错时日志记 `notification-error`，业务写入成功、站内通知照常写进去、不回滚

#### Scenario: 外部通知和站内通知一起发（O-11）
- **GIVEN** 正式配置配一个测试用的服务端插件，只提供 `notify`，它的 `send` 把收到的内容记下来（身份照旧是选人）；库里是演示数据，SE 1 的工号填 V001
- **WHEN** 产品甲提一条需求（`POST act/demand.create`）
- **THEN** 提需求成功；SE 1 的站内通知照常写进去；插件收到 `send`，`kind` 是 `item-new`，`to` 是人员对象、带工号（SE 1，`empNo` 是 V001），`link` 以 `/#/` 开头

#### Scenario: 发通知失败
- **GIVEN** 同上一个场景，但插件的 `send` 抛错
- **WHEN** 产品甲再提一条需求
- **THEN** 提需求照常成功、返回回执；SE 1 的站内通知照常写进去；日志里记一条发送失败（O-11）

#### Scenario: 通知的种类
- **WHEN** 配了提供 `notify` 的服务端插件，把会发通知的操作各办一遍
- **THEN** 插件收到的 `kind` 都是《二次开发说明书》5.1 节表里的词，不是操作的名字（O-11）

#### Scenario: 加入申请交给插件、驳回名单外的人不交（H-21）
- **GIVEN** 统一账号模式，模拟公司账号的插件提供 `notify`，库里是演示数据；管理员甲（V900）在名单里
- **WHEN** ① V202 测试丙只申请测试经理，管理员甲批。② V203 开发戊只申请开发经理，管理员甲填原因驳回
- **THEN** ① 插件的 `send` 收到 `join-request`，`to` 是管理员甲（`empNo` V900）；批了以后插件也收到给测试丙的 `join-result`。② 开发戊登录后在首页看到驳回和原因（`GET session` 的 `apply`）；没有站内通知，插件也没收到 `join-result`

## REMOVED Requirements

### Requirement: 统一的写入流程和影响
**Reason**: 一次操作一条，存改动和带来的变化。
**Migration**: 见 `data-store-and-audit` 的“一次操作存一条”。

### Requirement: 保存前预览
**Reason**: 预览在网页本机用同一份核心算。
**Migration**: 见 `change-impact-and-notification` 的“保存前预览和回执”。

### Requirement: 并发写入
**Reason**: 冲突按改动清单逐条比。
**Migration**: 见 `change-impact-and-notification` 的“两个人同时改”。

### Requirement: 站内通知
**Reason**: 对象和说法都换了。
**Migration**: 见 `change-impact-and-notification` 的“通知谁由操作决定”。

### Requirement: 定时任务和到期未验收提醒
**Reason**: 多了几种提醒，去掉到期未验收。
**Migration**: 见 `change-impact-and-notification` 的“每天到点的事”。

### Requirement: 页面自动刷新
**Reason**: 不再用服务器推送，改成定时取增量。
**Migration**: 见 `http-api` 的“增量和全量”。

### Requirement: 班次的日子变了
**Reason**: 按交付目标算影响谁。
**Migration**: 见 `change-impact-and-notification` 的“通知谁由操作决定”。

### Requirement: 通知的标题和链接
**Reason**: 保留：写名字、链到具体的地方。
**Migration**: 见 `change-impact-and-notification` 的“通知谁由操作决定”。

### Requirement: 预览列出要发的通知
**Reason**: 保留，不带请假原因。
**Migration**: 见 `change-impact-and-notification` 的“保存前预览和回执”。

### Requirement: 409 带改了什么
**Reason**: 保留。
**Migration**: 见 `change-impact-and-notification` 的“两个人同时改”。

### Requirement: 1.2.0 的通知用语
**Reason**: 换成 2.0.0 的说法。
**Migration**: 见 `role-workbench` 的“用语”。

### Requirement: 分配和换人的通知
**Reason**: 保留：换上的、换下的、新旧负责人都收到。
**Migration**: 见 `assignments` 的“换人”。
