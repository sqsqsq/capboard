## ADDED Requirements

### Requirement: 接口的通用约定
服务端 SHALL 用 Node.js 自带的 `http` 模块提供 HTTP 接口，前缀 `/api/v1`，网页和接口同一个地址（外网默认 `http://127.0.0.1:8360`）。

- 请求和返回都是 JSON、UTF-8；日期 `YYYY-MM-DD`，时刻带 `+08:00`；上传 Excel 用 multipart，下载返回 .xlsx。
- 字段名用英文，取值（状态、类型等）沿用模板里的中文（D-02）。
- 身份：网页用 Cookie `capboard_user_<端口>`，名字带上实例的端口，如 `capboard_user_8360`（D-101）；CLI 用请求头 `X-Capboard-User`。这是默认的选人；正式实例由服务端插件提供身份以后，怎么认人由插件定，不再直接信 `X-Capboard-User`（D-103）。查询接口不要求身份，写接口才要（见 identity-and-permissions）。
- 每个返回都带 `dataVersion`（当前 seq）和 `asOf`：`{ today, lastWriteAt, lastImportAt }`，没有时为 null（D-56）。
- 写接口的请求体带 `baseVersion` 和 `reason`，返回里带 `impact`；加 `?preview=true` 只算影响、不写入。
- `GET /api/v1/version` 返回服务端版本、兼容的 CLI 版本范围和实例类型（正式／体验，取配置的 `instance`），`capboard smoke` 按它选冒烟清单（D-71）。

（说明书 8.1、8.2 节；D-02、D-20、D-56、D-71、D-103）

#### Scenario: 试算的返回（8.2 节例 1）
- **GIVEN** D1，今天 3 月 4 日，产品甲已保存 K-02 的试算（数据版本号 35）
- **WHEN** 产品甲 `POST /api/v1/trials` 试算 K-02
- **THEN** 返回 `dataVersion: 35`，`asOf` 是 `{ "today": "2027-03-04", "lastWriteAt": "2027-03-04T09:50:12+08:00", "lastImportAt": "2027-03-03T18:30:00+08:00" }`，`result.train` 是 `27.03`、`result.finish` 是 `2027-03-15`

#### Scenario: 接纳的返回（8.2 节例 2）
- **WHEN** 版本经理甲带 `baseVersion: 35` 接纳 SW-0006
- **THEN** 返回 `dataVersion: 36`，`impact.trains` 里 27.03 的 `devFree` 是 `[27, 3]`、`testFree` 是 `[21, 18]`、`devPeople` 是 `[3, 0]`、`testPeople` 是 `[2, 2]`（D-99）

### Requirement: 错误格式和状态码
接口出错时 SHALL 返回 HTTP 状态码加 `{ "error": { "code": "...", "message": "...", "details": {...} } }`，message 用中文说清原因和怎么办。

| 状态码 | 用在 |
|---|---|
| 400 | 只用于请求格式不对（例：JSON 解析不了、日期不是 `YYYY-MM-DD`、天数不是数字） |
| 401 | 没选身份 |
| 403 | 没有权限，message 写清需要哪个角色 |
| 404 | 对象不存在 |
| 409 | 版本冲突（别人刚改过同一个对象） |
| 422 | 违反业务规则或校验不过（例：改已发生的数据、调参数后两班日期交叉、每人开发天数是负数）；原因必填却没填也是 422，和其他校验一样 |
| 500 | 服务端错误，带请求编号，日志里能按编号查到 |

（说明书 8.1、10.6 节；D-20、D-76）

#### Scenario: 没有权限（A-02）
- **WHEN** 产品甲调接纳接口
- **THEN** 403，`code` 是 `FORBIDDEN`，`details` 是 `{ "required": ["版本经理"], "have": ["产品"] }`

#### Scenario: 版本冲突（A-06）
- **WHEN** 两个浏览器基于同一个数据版本修改需求 B，后提交的那个
- **THEN** 409，`code` 是 `VERSION_CONFLICT`，`details` 是 `{ "yourBase": 36, "changedAt": 37 }`

#### Scenario: 对象不存在
- **WHEN** `GET /items/SW-9999`
- **THEN** 404，message 说明没有这条事务

#### Scenario: 原因必填却没填（X-04）
- **WHEN** 做 X-04（需求 B 的预计班次会变，没填原因）
- **THEN** 422，不是 400；数据版本号不变

#### Scenario: 请求格式不对和校验不过
- **WHEN** 调 `POST /trials` 时最早可开工日期传“3月4日”（不是 `YYYY-MM-DD`）；再传每人开发天数 −1
- **THEN** 第一次 400；第二次 422

### Requirement: 第一版的接口清单
服务端 SHALL 提供说明书 8.2 节列出的第一版接口（不含第二版的 `/proposals`）：`/version`、`/health`、`/people`、`/session`、`/auth/callback`；`/overview`、`/trains`、`/trains/{train}`、`/trains/{train}/sources`、`/people-view`、`/items`、`/items/{id}`、`/items/{id}/history`、`/items/{id}/remaining`、`/items/{id}/acceptance`、`/items/{id}/accept`、`/items/{id}/status`、`/trials`、`/trials/saved`、`/queue`、`/queue/order`、`/queue/yield`、`/buffer/use`、`/pool`、`/pool/people`、`/pool/leaves`、`/pool/parallel`、`/calendar`、`/calendar/trains/{train}`、`/imports`、`/imports/{id}`、`/downloads/template`、`/downloads/export`、`/downloads/issues/{id}`、`/downloads/cli`、`/trains/{train}/boarding`、`/trains/{train}/report`、`/changes`、`/notifications`、`/notifications/{id}/read`、`/events`、`/corrections`。各接口的写权限按说明书 2.3 节；查询接口、`POST /session` 和 `GET /auth/callback` 不需要身份，`/notifications` 要选身份、只看自己的。

- `GET /downloads/cli` 下载服务端包里带着的 `capboard.cjs`，所有人都能下载（D-23）。
- `GET /auth/callback`（D-103）：服务端插件的身份回调，给应用自己对接单点登录用；插件在里面换票、设登录态 Cookie、重定向回首页；插件没提供 `callback` 时返回 404（见 identity-and-permissions）。
- `GET /health`：配了服务端插件的，另带插件文件、契约版本、提供了哪几项（身份、通知），不带 `plugin.options` 的值（D-103，见 ops-cli-and-deploy 的“自检”）。
- `DELETE /pool/leaves/{id}`、`/pool/parallel/{id}` 删一条还没开始的请假和借调、并行占用（D-74）。
- `GET /people-view?from=&to=&pool=&group=&overlay=`（2026-12-06 只加字段，计算规则不改，D-98）：每段占用带开始日 `start`（这段占用实际开始的日子：同一个人（或同一条事务的待定席位）在同一条事务上连着的几天算一段，就是“谁在忙”里的一根条，开发段接着配合测试不算新的一段；不按 `from` 截，早于今天的照实给）和事务类型 `itemType`（需求、专项、穿刺；请假、并行占用、全量测试没有）。`overlay=true` 时把已保存的试算按“假如接纳”叠加，每天每池另返回叠加以后的空闲人数 `hypotheticalFree` 和试算的占用 `trialOccupations`（形状同占用，另带试算编号 `trialId` 和名称 `name`：关联事务的是事务名，“先算一下”的是保存时填的名称，没填为空，网页显示“未命名试算”，D-99）；不带 `overlay` 时没有这两项。人力 · 忙闲的网页只用这个接口，不另拼 `/trials/saved`。
- `GET /overview?overlay=true` 每班另带的 `hypothetical`（叠加试算以后的窗口）：里面试算的占用如果带名称，取法同 `trialOccupations`（D-99）。
- `/trials/saved`（2026-12-06 只加字段，D-99）：`POST` 的请求体可带 `name`（“先算一下”里填的名称，可空），写进 `trial.save` 的 payload；`GET` 每条返回 `name`，取法同 `trialOccupations`。
- 写入返回的 `impact.trains`（2026-12-06 只加字段，计算不改，D-99）：每行除 `devFree`、`testFree`（这一班开发、测试的空余人天 `[原值, 新值]`）外，另带 `devPeople`、`testPeople`：这一班开发、测试的还空几人 `[原值, 新值]`（每天至少几人空闲；测试按 D-95 跳过前一班全量测试的日子，和网页的大数字同一个取法）。空余人天或还空几人有一个变了的班次就列。网页回执取“要紧的数”用它（见 web-shell 的“写入以后的回执”）。
- `POST /trains/{train}/boarding`：记上车时同一次写入把需求状态改成已完成（D-70），当天已投入的占用保留到当天结束，次日起释放（D-79）。本班未上车：原因必填；日历里本班之后有发车班次的，下一候选班次必填，必须是之后的发车班次，否则 422；本班之后到日历末尾都没有发车班次的，下一候选班次不填（显示“超出日历范围”），填了返回 422（D-80）。详见 boarding-and-release。

（说明书 7.8、8.2 节；F-01～F-16；D-20、D-23、D-70、D-74、D-79、D-80、D-98、D-99、D-103）

#### Scenario: 人力视图的开始日和试算的占用
- **GIVEN** 体验实例，D1，今天 3 月 4 日，产品甲保存了 K-02 的试算（15 人天的新事务，3 月 4 日开工），还没接纳
- **WHEN** 调 `GET /people-view?from=2027-03-04&to=2027-03-31`；再调同一个地址加 `&overlay=true`
- **THEN** 第一次：测试池 3 月 16 日的占用里 27.03 全量测试的 `start` 是 2027-03-16，没有 `itemType`；开发池 3 月 4 日大需求 A、年度专项、需求 B 的 `start` 都早于 2027-03-04，`itemType` 分别是需求、专项、需求；没有 `trialOccupations`、`hypotheticalFree`。第二次：每天每池的 `free` 和第一次一样；开发池 3 月 4 日 `hypotheticalFree` 是 0，`trialOccupations` 有一项“15 人天的新事务”，3 个待定席位，带试算编号，`name` 是“15 人天的新事务”（关联事务的试算，D-99），`start` 是 2027-03-04；测试池 3 月 11 日 `hypotheticalFree` 是 2，`trialOccupations` 有一项“15 人天的新事务”，1 个待定席位

#### Scenario: 写入返回的还空几人（P-02、P-04、P-05）
- **GIVEN** 体验实例，D1，今天 3 月 4 日，没有接纳 K-02；下面三次各自从 `reset-demo` 开始
- **WHEN** 开发经理甲分别：录开发 6 请假 3 月 22～26 日（P-02）；把开发 8 的离池日期填 3 月 31 日（P-04）；加并行占用，问题处理，开发池，3 月 1～31 日，46 人天（P-05）
- **THEN** P-02 返回的 `impact.trains` 里 27.04 的 `devFree` 是 `[86, 81]`、`devPeople` 是 `[4, 3]`；P-04 里 27.04 的 `devFree` 是 `[86, 78]`、`devPeople` 是 `[4, 3]`，27.05 也列出；P-05 里 27.03 的 `devFree` 是 `[27, 11]`、`devPeople` 是 `[3, 1]`，27.04 也列出；写进录入记录的 `effect` 和返回的 `impact` 一样

#### Scenario: 保存试算带名称（D-99）
- **GIVEN** 体验实例，D1，今天 3 月 4 日，选了身份“产品甲”
- **WHEN** `POST /trials/saved` 保存一条“先算一下”的试算（不关联事务），带 `name`“大促需求”；再保存一条不带 `name` 的；然后 `GET /trials/saved`
- **THEN** 两条都保存成功；第一条的 `trial.save` payload 里 `name` 是“大促需求”，`GET` 返回的 `name` 也是；第二条的 `name` 为空；数据版本号各加 1，计算出的各班空余不变

#### Scenario: 下载 CLI
- **WHEN** 不带身份调 `GET /downloads/cli`
- **THEN** 返回服务端文件里带着的 `capboard.cjs`；用它跑 `capboard version` 显示兼容

#### Scenario: 冒烟清单的只读接口
- **GIVEN** 体验实例，D1，今天固定 3 月 4 日
- **WHEN** 依次调 `GET /version`、`GET /health`、`GET /overview`、`POST /trials`（K-02）、`POST /trials`（K-03）
- **THEN** 版本兼容，实例类型是“体验”；自检各项通过；27.03 开发空余 27，每天至少 3 人空闲，全程空闲的人 3 个（开发 6、7、8）；K-02 上 27.03、完成 3 月 15 日；K-03 上 27.04、完成 3 月 23 日

### Requirement: 性能
服务端 MUST 达到这些目标：一次全部重算 1 秒以内；一次试算（含“如果”四行）1 秒以内；页面打开 2 秒以内。计算核心不做 IO，读取用每个数据版本的缓存。

（说明书 9.4 节、第 12 章；D-34）

#### Scenario: 十倍数据的压力测试
- **GIVEN** 第 13 章的数据集乘以 10 倍（人员、事务各 10 倍）
- **WHEN** 做一次写入后的全部重算，和一次带“如果”四行的试算
- **THEN** 各在 1 秒以内完成
