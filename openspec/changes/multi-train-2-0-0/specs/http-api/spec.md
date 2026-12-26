## ADDED Requirements

### Requirement: 2.0.0 的接口
服务端 SHALL 在 `/api/v2/` 下提供接口，写入都走 `POST act/{操作}`；清单在 2.0.0 说明书 7.1 节。`/api/v1` 只留版本、健康、下载命令行工具、登录回调四个。

#### Scenario: O-01 旧命令行
- **WHEN** 1.2.0 的命令行连 2.0.0 的服务端
- **THEN** 写明版本不兼容、去哪下载新的

### Requirement: 参数逐项检查
服务端 SHALL 对每种操作的参数逐项检查：缺字段、类型不对、编号不存在、别人的火车、超长、负数、NaN 都要说清楚地拒绝；MUST NOT 报 500，数据一个字不变（2.0.0 说明书 7.3、12.2 节）。

#### Scenario: A16 夹带别人的火车
- **WHEN** 登记合入时带上一项别人火车的内容
- **THEN** 整批拒绝，写明是哪一项、归谁

### Requirement: 出错说得清
出错 SHALL 返回 `{ error: { code, message, details } }`，`message` 能直接给人看；没权限的写要几级、名单里谁有；冲突的写谁改了什么；要写原因的写明按钮变成什么（2.0.0 说明书 7.3 节）。

#### Scenario: A-02 等级不够
- **WHEN** 2 级的人分配任务
- **THEN** 403，写明要 3 级、名单里谁有

### Requirement: 增量和全量
网页 SHALL 能按版本号取增量；换了天、改了等级、看得到的范围变了，重新取全量（2.0.0 说明书 7.1、7.2 节）。

#### Scenario: H-21 名单变了
- **WHEN** 批准一个人加入，另一个人开着页面
- **THEN** 页面自己更新，正在填的内容不丢

### Requirement: 数据标识
每份数据 SHALL 有一个标识：`/api/v2` 每个回答的响应头 `X-Capboard-Data`，`GET session` 和全量的 `GET state` 正文里的 `mark`。请求头里带了、和现在的对不上，SHALL 回 409 `DATA_CHANGED`，什么都不改；MUST NOT 只靠版本号大小判断（2.0.0 说明书 7.2 节；D-234）。

- 只有 `GET state` 对不上时直接给新的全量，不把两份数据拼在一起。
- 没带的：平常的实例照旧放行，旧脚本不用改；开了 `scenes` 的实例，除了 `login`，`POST` 一律拒绝。
- `version`、`health`、`downloads/cli`、`template`、`source/blank`、`session`、`login` 不看它。
- 网页和命令行工具自动带。

#### Scenario: A34 换以前打开的表单
- **GIVEN** 开了 `scenes` 的体验实例，一个人打开了表单，没提交
- **WHEN** 另一个人切换了演示场景，新的一份又存到同一个版本号，前一个人再提交
- **THEN** 409 `DATA_CHANGED`，请人重新打开；新场景一个字没变

### Requirement: 2.0.0 的性能目标
造出来的大数据量下，打开页面、办一件事 SHALL 在 1 秒左右（2.0.0 说明书 12.3 节）。

#### Scenario: L7 大数据量彩排
- **WHEN** 用造出来的大数据，打开各页、写入几次
- **THEN** 都在目标以内，实测数写进说明书

## REMOVED Requirements

### Requirement: 接口的通用约定
**Reason**: 前缀换成 /api/v2。
**Migration**: 见 `http-api` 的“2.0.0 的接口”。

### Requirement: 错误格式和状态码
**Reason**: 格式保留，多 410。
**Migration**: 见 `http-api` 的“出错说得清”。

### Requirement: 第一版的接口清单
**Reason**: v1 只留四个。
**Migration**: 见 `http-api` 的“2.0.0 的接口”。

### Requirement: 性能
**Reason**: 目标保留，去掉试算。
**Migration**: 见 `http-api` 的“2.0.0 的性能目标”。

### Requirement: 第二版的接口清单
**Reason**: 写入都走 act。
**Migration**: 见 `http-api` 的“2.0.0 的接口”。

### Requirement: 统一账号模式的接口
**Reason**: 加入、撤回保留，审批是操作。
**Migration**: 见 `http-api` 的“2.0.0 的接口”。

### Requirement: 1.1.0 的接口
**Reason**: 同上。
**Migration**: 见 `http-api` 的“2.0.0 的接口”。

### Requirement: 1.2.0 的接口
**Reason**: 同上。
**Migration**: 见 `http-api` 的“2.0.0 的接口”。
