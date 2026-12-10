# http-api Specification

## Purpose
HTTP 接口的通用约定、错误和状态码、接口清单和性能目标。依据是 docs/输出/工具详细设计说明书.md；由 add-capboard-v1 和 rework-pools-and-assignments 合并而来（2026-12-10 归档）。
## Requirements
### Requirement: 接口的通用约定
服务端 SHALL 用 Node.js 自带的 `http` 模块提供 HTTP 接口，前缀 `/api/v1`，网页和接口同一个地址（外网默认 `http://127.0.0.1:8360`）（说明书 8.1 节，2026-12-09 第二版加数的写法）。

- 请求和返回都是 JSON、UTF-8；日期 `YYYY-MM-DD`，时刻带 `+08:00`；上传 Excel 用 multipart，下载返回 .xlsx。
- 字段名用英文，取值（状态、类型等）沿用模板里的中文（D-02）。
- 数（第二版）：比例写整数百分数（`"pct": 60`）；人力、人天写数，最多两位小数（`"personDays": 2.5`），服务端换成整数存（7.13 节）；超过两位小数的返回 400。
- 身份：网页用 Cookie `capboard_user_<端口>`（D-101）；CLI 用请求头 `X-Capboard-User`。这是默认的选人；正式实例由服务端插件提供身份以后，怎么认人由插件定（D-103）。查询接口不要求身份，写接口才要。
- 每个返回都带 `dataVersion`（当前 seq）和 `asOf`：`{ today, lastWriteAt, lastImportAt }`，没有时为 null（D-56）。所有查询接口接受 `asOf=YYYY-MM-DD`（回看）。
- 写接口的请求体带 `baseVersion` 和 `reason`，返回里带 `impact`；加 `?preview=true` 只算影响、不写入。
- `impact.trains` 每行按类别带 `dev`、`test`（及 SE）的余量 `remaining` 和还剩几人 `people`（`[原值, 新值]`，测试按 D-95），`pools` 按池列同样两项；另有 `itemTrains`、`newDelays`、`newOverloads`。第一版的 `devFree`、`testFree`、`devPeople`、`testPeople` 由它们取代（8.2 节例 2）。
- `GET /api/v1/version` 返回服务端版本、兼容的 CLI 版本范围和实例类型（D-71）。

（说明书 7.8、7.13、8.1、8.2 节；D-02、D-20、D-56、D-71、D-99、D-103）

#### Scenario: 试算的返回（8.2 节例 1，第二版）
- **GIVEN** 第二版 D1，今天 3 月 4 日
- **WHEN** 产品甲 `POST /api/v1/trials` 试算新事务：开发 · P-001 · 3 × 100% · 15 人天；测试 · P-002 · 1 × 100% · 3 人天，前置开发；配合测试 · P-001 · 3 × 100%，跟测试全程
- **THEN** 返回 `dataVersion: 73`；`result.finish` 是 `2027-03-15`、`result.train` 是 `27.03`、`margin` 是 0、`latestStart` 是 `2027-03-04`；开发 3 月 4～10 日（候选开发 6、7、8），测试 3 月 11～15 日（候选测试 1、2、3），配合测试 3 月 11～15 日；`variants` 四行同 K-03、K-04、K-06、K-05

#### Scenario: 接纳的返回（8.2 节例 2，第二版）
- **WHEN** 开发经理乙带 `baseVersion: 73` 接纳 SW-0006（请求体同说明书 8.2 节例 2）
- **THEN** 返回 `dataVersion: 74`，`impact.trains` 里 27.03 的 `dev.remaining` 是 `[66, 42]`、`dev.people` 是 `[7.4, 4.4]`，`test.remaining` 是 `[37, 34]`、`test.people` 是 `[4, 4]`；`pools` 里开发甲组 `remaining` `[27, 3]`、`people` `[3, 0]`，测试 `remaining` `[21, 18]`、`people` `[2, 2]`；`newOverloads` 空

#### Scenario: 人天超过两位小数
- **WHEN** 试算一条承接，`personDays` 传 2.555
- **THEN** 400

### Requirement: 错误格式和状态码
接口出错时 SHALL 返回 HTTP 状态码加 `{ "error": { "code": "...", "message": "...", "details": {...} } }`，message 用中文说清原因和怎么办；403 写清需要几级、你现在几级、哪些角色有这一级，`details` 带 `required`、`have`、`roles`（说明书 8.1 节，8.2 节例 3，2026-12-09 第二版：原为写需要哪个角色）。

| 状态码 | 用在 |
|---|---|
| 400 | 只用于请求格式不对（例：JSON 解析不了、日期不是 `YYYY-MM-DD`、天数不是数字、人天超过两位小数） |
| 401 | 没选身份 |
| 403 | 没有权限，message 写清需要几级、你现在几级、哪些角色有这一级 |
| 404 | 对象不存在 |
| 409 | 版本冲突（别人刚改过同一个对象） |
| 422 | 违反业务规则或校验不过（例：改已发生的数据、调参数后两班日期交叉、人力不够的正常分配）；原因必填却没填也是 422 |
| 500 | 服务端错误，带请求编号，日志里能按编号查到 |

（说明书 2.3、8.1、10.6 节；D-20、D-76）

#### Scenario: 没有权限（A-02，第二版）
- **WHEN** 产品甲调 `POST /items/SW-0006/accept`
- **THEN** 403，`code` 是 `FORBIDDEN`，message 是“接纳需要 3 级（SE 组长、测试经理、测试组长、开发经理、开发组长、管理员），你现在是 1 级（产品）。可以在接纳框里试算、保存试算，请 3 级以上的人在排序会上接纳。”，`details` 是 `{ "required": 3, "have": 1, "roles": ["产品"] }`

#### Scenario: 版本冲突（A-06）
- **WHEN** 两个浏览器基于同一个数据版本修改需求 B，后提交的那个
- **THEN** 409，`code` 是 `VERSION_CONFLICT`

#### Scenario: 对象不存在
- **WHEN** `GET /items/SW-9999`
- **THEN** 404，message 说明没有这条需求

#### Scenario: 原因必填却没填（X-04）
- **WHEN** 做 X-04（需求 B 的预计班次会变，没填原因）
- **THEN** 422，不是 400；数据版本号不变

#### Scenario: 人力不够的正常分配（V-07）
- **WHEN** 按 V-07 给小王填手工计划开始日 3 月 4 日，点“确认”
- **THEN** 422，“人力不够：3 月 4 日小王只剩 40%，要 50%”

### Requirement: 第一版的接口清单
服务端 SHALL 继续提供说明书 8.2 节第一版的接口，第二版有这些改动（2026-12-09，D-138）：

| 接口 | 第二版 |
|---|---|
| `GET /people-view` | 取消，由 `/capacity`、`/capacity/load` 取代 |
| `GET /items` | 取消，由 `/board` 取代 |
| `POST /items/{id}/remaining` | 取消，由 `/assignments/{id}/remaining` 取代 |
| `POST /items/{id}/acceptance` | 取消，由 `/assignments/{id}/finish` 带报告编号取代 |
| `POST /items/{id}/status` | 取消；状态按承接汇总，退回、仅跟踪、关闭、取消用各自的接口 |
| `PATCH /items/{id}` | 只改需求卡的字段（`item.update`）；本人 1 级，别人的 4 级 |
| `POST /items` | 提需求 1 级；录老工作 4 级 |
| `GET /items/{id}`、`/items/{id}/history` | 照旧，返回里加承接和状态汇总 |
| `POST /items/{id}/accept` | 请求体带随火车、承诺班次、承接（8.2 节例 2）；3 级 |
| `POST /trials` | 按承接试算（8.2 节例 1）；带 `itemId` 时，这条需求已有、请求里没列的承接照原样当已占，列了已有承接编号的按改后的值算，和分配抽屉一样（5.16 节）；0 级在接纳框、分配抽屉里试算走这个接口（D-144）；前置互相等待返回 422，指出哪几行（D-149）；0 级 |
| `/trials/saved` | 本人 1 级；撤销别人的 4 级；第一版保存的试算用不了，不迁移（D-144） |
| `/queue/order`、`/queue/yield`、`/buffer/use` | 4 级 |
| `/pool/people`、`/pool/leaves`、`/pool/parallel` | 3 级；工具角色 5 级；人员加所在池（池 id）、可投入比例；并行任务分挂人、挂池 |
| `PUT /calendar/trains/{train}` | 按字段：全量测试天数、全量测试总人天、开发修问题总人天和各池分摊 3 级；其余 4 级（D-109） |
| `POST /imports` | 只校验 0 级，预览按当前身份的等级标出不会采用的工具角色；正式导入 4 级，库里已有人员以后人员表里工具角色有变化的行要 5 级，不到 5 级的这几行的工具角色不采用、进问题清单，其余列照常导入（D-153） |
| `POST /trains/{train}/boarding`、`PUT /trains/{train}/report` | 4 级；上车的条件和结果见 boarding-and-release（第二批）。`PUT /report` 加 `releasedOn`（实际发布日，不晚于今天、不早于这一班的端侧封版日，否则 422）；`GET /trains/{train}/report` 返回 `releasedOn`、`awaitingRelease`（过了计划发布日还没填）和承诺过本班的需求按时、提前、顺延、撤出四类（D-143、D-145） |
| `POST /corrections` | 5 级 |

- 其余照旧：`/version`、`/health`、`/people`、`/session`、`/auth/callback`、`/overview`（`overlay=true` 叠加已保存的试算）、`/trains`、`/trains/{train}`、`/trains/{train}/sources`、`/queue`、`/pool`、`/calendar`、`/imports/{id}`、`/downloads/template`、`/downloads/export`、`/downloads/issues/{id}`、`/downloads/cli`、`/changes`、`/notifications`、`/notifications/{id}/read`、`/events`。
- 查询接口 0 级；`GET /downloads/cli` 所有人都能下载（D-23）；`GET /auth/callback` 插件没提供 `callback` 时返回 404（D-103）。

（说明书 2.3、7.8、8.2 节；F-01～F-16；D-23、D-74、D-99、D-103、D-109、D-138、D-143、D-144、D-145、D-149、D-153）

#### Scenario: 取消的接口
- **WHEN** 调 `GET /people-view`、`GET /items`、`POST /items/SW-0003/remaining`
- **THEN** 都是 404；需求 B 的剩余天数要用 `POST /assignments/{id}/remaining` 改

#### Scenario: 写入返回的还剩几人（P-02、P-04、P-05）
- **GIVEN** 体验实例，第二版 D1，今天 3 月 4 日，没有接纳 K-02；下面三次各自从 `reset-demo` 开始
- **WHEN** 开发组长甲分别：录开发 6 请假 3 月 22～26 日（P-02）；把开发 8 的离池日期填 3 月 31 日（P-04）；加挂池的并行任务，问题处理，开发甲组，3 月 1～31 日，46 人天（P-05）
- **THEN** 返回的 `impact.trains.pools` 里开发甲组：P-02 27.04 `remaining` `[86, 81]`、`people` `[4, 3]`；P-04 27.04 `remaining` `[86, 78]`、`people` `[4, 3]`；P-05 27.03 `remaining` `[27, 11]`、`people` `[3, 1]`；写进录入记录的 `effect` 和返回的 `impact` 一样

#### Scenario: 保存试算带名称（D-99）
- **GIVEN** 体验实例，第二版 D1，今天 3 月 4 日，选了身份“产品甲”
- **WHEN** `POST /trials/saved` 保存一条不关联需求的试算，带 `name`“大促需求”；再保存一条不带 `name` 的；然后 `GET /trials/saved`
- **THEN** 两条都保存成功；第一条的 `trial.save` payload 里 `name` 是“大促需求”，`GET` 返回的 `name` 也是；第二条的 `name` 为空；数据版本号各加 1，各班余量不变

#### Scenario: 下载 CLI
- **WHEN** 不带身份调 `GET /downloads/cli`
- **THEN** 返回服务端文件里带着的 `capboard.cjs`；用它跑 `capboard version` 显示兼容

#### Scenario: 冒烟清单的只读接口
- **GIVEN** 体验实例，第二版 D1，今天固定 3 月 4 日
- **WHEN** 依次调 `GET /version`、`GET /health`、`GET /overview`、`POST /trials`（K-02）、`POST /trials`（K-03）
- **THEN** 版本兼容，实例类型是“体验”；自检各项通过；27.03 开发甲组余量 27，还剩 3 人，全程能接的人开发 6、7、8；K-02 上 27.03、完成 3 月 15 日；K-03 上 27.04、完成 3 月 23 日

### Requirement: 性能
服务端 MUST 达到这些目标：一次全部重算 1 秒以内；一次试算（含“如果”四行）1 秒以内；页面打开 2 秒以内。计算核心不做 IO，读取用每个数据版本的缓存。

（说明书 9.4 节、第 12 章；D-34）

#### Scenario: 十倍数据的压力测试
- **GIVEN** 第 13 章的数据集乘以 10 倍（人员、事务各 10 倍）
- **WHEN** 做一次写入后的全部重算，和一次带“如果”四行的试算
- **THEN** 各在 1 秒以内完成

### Requirement: 第二版的接口清单
服务端 SHALL 提供说明书 8.2 节第二版新加的接口，“谁能调”按等级检查（说明书 2.3、8.2 节）：

| 方法 | 地址 | 用途 | 谁能调 |
|---|---|---|---|
| GET | `/pools`、`/pools/{id}` | 池列表、池详情：产能来源、人数档、在池的人、待认领的承接 | 0 级 |
| POST、PATCH | `/pools`、`/pools/{id}` | 建池、改池（`pool.upsert`）；改产能来源、人数档原因必填 | 3 级 |
| GET | `/board?pool=&owner=&train=&marked=&types=` | 需求看板各列的卡片；不带 `types` 只列需求 | 0 级 |
| GET | `/capacity?from=&to=&train=&level=&overlay=` | 人力页：`overlay=true` 时叠加已保存的试算；团队、池、人三层的产能、已占、剩余、每天还剩几人、超载；`level` 取 `team`、`pool`、`person` | 0 级 |
| GET | `/capacity/load?days=` | 负载：超载日、负载率、未来 10 个工作日会超载；长期超载【第二批】 | 0 级 |
| POST | `/items/{id}/reject`、`/track`、`/close`、`/cancel` | 退回（原因必填）、仅跟踪、关闭跟踪事务、取消（原因必填） | 3 级 |
| POST | `/items/{id}/resubmit` | 退回的需求改回待接纳 | 本人 1 级；别人的 4 级 |
| POST | `/items/{id}/recommit` | 改承诺（`item.recommit`），也用来改随火车发布（payload 带 `withTrain`，D-132）；改晚、改随火车发布原因必填 | 3 级 |
| POST | `/items/{id}/assignments` | 分配（`assign.save`）；`preview=true` 只返回试算和影响；有一天不够返回 422；前置互相等待返回 422，指出哪几行（D-149） | 3 级 |
| POST | `/items/{id}/assignments/force` | 硬派（`assign.force`）；原因必填 | 3 级 |
| POST | `/assignments/{id}/start`、`/assignments/{id}/finish` | 点开始、点完成（带日期、实际人天、测试承接的报告编号）；日期不能晚于今天 | 本人 2 级；代点 3 级 |
| POST | `/assignments/{id}/remaining` | 改剩余天数（`assign.remaining`），只对已开始的承接 | 本人 2 级；代改 3 级 |
| POST | `/assignments/{id}/actual` | 补确认实际人天（`assign.actual`） | 本人 2 级；代确认 3 级 |
| GET | `/me/assignments` | 我的承接 | 本人（要选身份） |
| GET、PUT | `/role-levels` | 角色和等级的对应表；PUT 写 `rolelevel.set`，原因必填 | 查询 0 级；改 5 级 |
| GET | `/items/{id}/review`、`/trains/{train}/review` | 交付复盘【第二批】 | 0 级 |
| POST | `/estimate` | 产品的粗算【第二批】，不保存 | 0 级 |

- “本人”是承接的负责人；整池承接是池的组长。
- 请求体里的承接字段见说明书 8.2 节例 1、例 2：`key` 是请求里给每条承接起的临时名字，前置、配合测试用它互相指。

（说明书 2.3、5.14～5.21、6.4、8.2 节；F-34～F-50；D-109、D-110、D-138）

#### Scenario: 分配的预览不写入
- **GIVEN** 第二版 D1，今天 3 月 4 日
- **WHEN** 开发经理乙调 `POST /items/SW-0007/assignments?preview=true`，把需求 C 的云组意向改成确认
- **THEN** 返回试算和影响，数据版本号不变

#### Scenario: 我的承接要选身份
- **WHEN** 不选身份调 `GET /me/assignments`
- **THEN** 401，“请先选身份”
