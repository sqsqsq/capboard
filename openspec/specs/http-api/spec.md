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
- `GET /api/v1/version` 返回服务端版本 `version`（三段的版本号）、构建时间 `builtAt`、构建用的 Node.js 大版本 `nodeMajor`、库结构版本 `schemaVersion` 和实例类型 `instance`（D-71）。CLI 按 `version` 的第一段判断兼容，这个字段以后不改、不去掉。MUST NOT 再返回兼容的 CLI 版本范围 `cliVersion`（2026-12-16 改，D-169；原为“返回服务端版本、兼容的 CLI 版本范围和实例类型”）。

（说明书 7.8、7.13、8.1、8.2、10.7 节；D-02、D-20、D-56、D-71、D-99、D-103、D-169）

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

#### Scenario: 版本接口不给 CLI 版本范围（O-06 ②）
- **WHEN** 调 `GET /api/v1/version`
- **THEN** 返回 `version`、`builtAt`、`nodeMajor`、`schemaVersion`、`instance`；没有 `cliVersion`

### Requirement: 错误格式和状态码
接口出错时 SHALL 返回 HTTP 状态码加 `{ "error": { "code": "...", "message": "...", "details": {...} } }`，message 用中文说清原因和怎么办；403 写清需要几级、你现在几级、哪些角色有这一级，`details` 带 `required`、`have`、`roles`（说明书 8.1 节，8.2 节例 3，2026-12-09 第二版：原为写需要哪个角色）。1.1.0 起（2026-12-17，D-171、D-177、D-183）：403 的 message 末尾加“名单里有 {人}”，`details` 加 `holders`（有这一级的在册的人，列人规则同说明书 5.27 节块头）；409 的 `details` 加 `conflicts`（打开以后改过这个对象的写入，每条 `{ seq, at, by, byName, field, before, after }`）；已有的字段不变。

| 状态码 | 用在 |
|---|---|
| 400 | 只用于请求格式不对（例：JSON 解析不了、日期不是 `YYYY-MM-DD`、天数不是数字、人天超过两位小数） |
| 401 | 没选身份；统一账号模式下没登录（2026-12-14 加，D-166） |
| 403 | 没有权限，message 写清需要几级、你现在几级、哪些角色有这一级，1.1.0 起末尾加“名单里有 {人}”。统一账号模式下登录了还不在名单里的人做写操作，也是 403，message 写“你还没加入看板。请先在首页点“加入看板”。”（2026-12-14 加，D-166） |
| 404 | 对象不存在；1.1.0 起池模式和空库时，需求上的旧接口（登记验收、老需求改剩余天数）也是 404（2.3 节，没有入口） |
| 409 | 版本冲突（别人刚改过同一个对象） |
| 422 | 违反业务规则或校验不过（例：改已发生的数据、调参数后两班日期交叉、人力不够的正常分配）；原因必填却没填也是 422 |
| 500 | 服务端错误，带请求编号，日志里能按编号查到 |

（说明书 2.3、8.1、8.2、10.6 节；F-55、F-57；D-20、D-76、D-166、D-171、D-177、D-183）

#### Scenario: 没有权限（A-02，第二版）
- **WHEN** 产品甲调 `POST /items/SW-0006/accept`
- **THEN** 403，`code` 是 `FORBIDDEN`，message 是“接纳需要 3 级（SE 组长、测试经理、测试组长、开发经理、开发组长、管理员），你现在是 1 级（产品）。可以在接纳框里试算、保存试算，请 3 级以上的人在排序会上接纳。”，1.1.0 起末尾再加“名单里有 ……”；`details` 有 `{ "required": 3, "have": 1, "roles": ["产品"] }`，1.1.0 起另有 `holders`（2026-12-17 改；原为 message 到“接纳。”为止，`details` 只有这三项）

#### Scenario: 2 级改发布日（A-23）
- **GIVEN** D1，今天 3 月 4 日
- **WHEN** 2 级的人调 `PUT /calendar/trains/27.04` 改发布日
- **THEN** 403；message 写需要 4 级、你现在 2 级、哪些角色，末尾“名单里有 ……”；返回带 `holders`

#### Scenario: 版本冲突（A-06）
- **WHEN** 两个浏览器基于同一个数据版本修改需求 B，后提交的那个
- **THEN** 409，`code` 是 `VERSION_CONFLICT`；1.1.0 起 `details` 带 `conflicts`，写先提交的那次改了什么

#### Scenario: 对象不存在
- **WHEN** `GET /items/SW-9999`
- **THEN** 404，message 说明没有这条需求

#### Scenario: 原因必填却没填（X-04）
- **WHEN** 做 X-04（需求 B 的预计班次会变，没填原因）
- **THEN** 422，不是 400；数据版本号不变

#### Scenario: 人力不够的正常分配（V-07）
- **WHEN** 按 V-07 给小王填手工计划开始日 3 月 4 日，点“确认”
- **THEN** 422，“人力不够：3 月 4 日小王只剩 40%，要 50%”

#### Scenario: 还没加入看板就写（H-20 ①）
- **GIVEN** 统一账号模式，库里是 D1；V201 开发丁登录，名单里没有
- **WHEN** 以产品的身份提一条事务（`POST /items`）
- **THEN** 403，message 是“你还没加入看板。请先在首页点“加入看板”。”；数据版本号不变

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

### Requirement: 统一账号模式的接口
统一账号模式下，接口 SHALL 加 `/join` 一组，`GET /session` 加字段，`/role-levels`、`/pool/people`、`/imports`、`/notifications` 按说明书 8.2 节的统一账号模式那几句检查（2026-12-14，D-166）。选人模式下 `/join` 这一组 MUST 都返回 404，其余接口照旧。

| 方法 | 路径 | 做什么 | 谁能调 |
|---|---|---|---|
| GET | `/session` | `GET /session` 去掉旧字段 `user`，认出的人看 `person`（2026-12-14 架构师检视定）；`POST /session`（选人）的返回照旧，返回里的 `user` 不变（2026-12-14 Codex 复核补）；请求体带 `id` 的按人员 id 认（网页选身份带它），不带的取 `user`（旧写法），按当前工号或姓名认、不按 id（2026-12-14 Codex 第二轮复核改；原为“请求和返回照旧”）；加字段：`account`（公司账号 `{ empNo, name }`，没登录或选人模式为 null）、`person`（名单里的人，不在名单里为 null）、`level`、`admin`（是不是 `admins` 里的人）、`request`（本人最近一条申请，是待批或已驳回的才给，否则为 null：撤回的、已批的、提交时就全部马上生效的都给 null；2026-12-15 架构师检视改，原为“本人待批的申请，或最近一条被驳回的，没有为 null”）、`approveFromLevel`（门槛）。`admins` 里的人第一次调到这里（或任何接口）、名单里还没有他时，自动加一行 | 不需要身份 |
| POST | `/join` | 加入看板或申请角色（`join.request`）。请求体 `{ baseVersion, roles, name?, reason? }`：`roles` 不能有管理员，已有的不算；`name` 只在账号没给姓名、本人还不在名单里时必填，没填 422“公司账号没有给出姓名，请填写姓名”；`reason` 是附言。已有一条待批的 422“你已有一条待批的申请（{角色}），批完或撤回以后再申请”。5 级的人（`admins` 里的人）调，422“你是 5 级，直接在“人力 · 名单”里改工具角色”，不写入（2026-12-15 架构师检视定） | 本人 0 级（已登录） |
| POST | `/join/{id}/withdraw` | 撤回自己待批的申请（`join.withdraw`） | 本人 0 级 |
| GET | `/join?status=` | `pending`（待批的，默认）或 `done`（最近 30 天已批、已驳回、已撤回的）；每条带申请人、工号、姓名是不是本人填的（`nameTyped`）、申请的角色、马上生效的、待批的、重名的人、提交时间，处理过的另带谁处理的、什么时候、原因；字段另有 `listed`（提交时申请人已在名单里）、`sameAs`（重名的那个人）、`note`（附言）、`decidedByName`（处理人的姓名）（2026-12-15 架构师检视补）。提交时就全部马上生效的申请也列进 `done`：状态已批，没有谁批的（`decidedBy` 空），网页“谁批的”一栏写“马上生效”（2026-12-15 架构师检视定）。申请人看自己的那条走 `GET /session` 的 `request` | 5 级 |
| POST | `/join/{id}/approve` | 批（`join.approve` 加 `person.upsert`）。请求体 `{ baseVersion, reason?, resolution? }`；重名的必须带 `resolution`：`{ "personId": … }`（服务端核对那人：姓名和申请的姓名不同的 422“只能认成名单里的{姓名}”，2026-12-15 架构师检视补；那人已有工号的 422）或 `{ "name": … }`（和名单里重名的 422）。不是待批的 422 | 5 级 |
| POST | `/join/{id}/reject` | 驳回（`join.reject`），原因必填 | 5 级 |
| GET、PUT | `/role-levels` | “管理员”一行固定 5，改它 422“管理员由配置 admins 给，固定 5 级”；别的角色填 5 返回 422“管理员以外的角色最高 4 级”；GET 另返回 `admins`（工号，在名单里的带姓名） | 查询 0 级；改 5 级 |
| POST、PATCH | `/pool/people` | 改已有人员的工号 5 级，不到返回 403；工具角色给“管理员”返回 422“管理员只由配置 admins 给”。`PATCH` 改已有人员时，请求里不带 `roles` 的工具角色不改，带空数组的清空；带了的，和库里的比较两边都不看“管理员”、不看顺序，只差“管理员”的算没改：不写这一项，也不按改工具角色查 5 级，别的项都没变的返回 200、不写入；别的角色真改了的照写，库里存着的“管理员”接在最后加回去（2026-12-15 加，D-168；原为按请求里的值整格写，会删掉存着的“管理员”） | 同第二版，另加这几条 |
| POST | `/imports`、`/imports?dryRun=true` | 正式导入不分空库，一律 4 级；改已有人员的工号 5 级，不到的这一格不采用、进问题清单；工具角色里的“管理员”谁导都不采用、进问题清单；不查“至少一个 5 级和 4 级”。只校验的预览也标出不会采用的工号和“管理员” | 只校验 0 级；正式导入 4 级 |
| GET、POST | `/notifications`、`/notifications/{id}/read` | 登录了就能看自己的、标已读，不在名单里的也能；在名单里的按人员 id 取，不在名单里的按“账号:{工号}”取（2026-12-14 Codex 复核改；原为“不在名单里的按工号取”） | 本人（已登录） |
| GET | `/changes?since=` | 有效等级不到 5 的人看不到 `join.request`、`join.approve`、`join.reject`、`join.withdraw` 四种记录，返回的数据版本号照常；5 级看全部（2026-12-14 Codex 复核补） | 0 级 |
| GET | `/events` | 同一次写入里有 `join.request`、`join.approve`、`join.reject`、`join.withdraw` 任一种的，推送只带 `{ dataVersion }`，不带 `text`、`by`；网页照常刷新；其他写入的推送照旧（2026-12-14 Codex 第二轮复核补） | 0 级 |

- 写入没登录返回 401，登录了还不在名单里返回 403，加入看板、撤回自己的申请、把自己的通知标已读除外（标已读一条 2026-12-14 Codex 复核补）；查询接口没登录也能调，范围同 0 级。
- `/join` 一组的写入同其他写入：带 `baseVersion`，版本冲突 409，原因必填却没填 422。

（说明书 8.1、8.2 节；D-166 ②⑥⑨⑩⑪、D-168）

#### Scenario: 没登录的 session（H-18 ①）
- **GIVEN** 统一账号模式，模拟公司账号的插件，`admins` 是 `["V900"]`，空库
- **WHEN** 不带账号调 `GET /session`
- **THEN** `account`、`person`、`request` 都是 null，`level` 0，`loginMode` 是 `{ "kind": "redirect", "url": "api/v1/auth/callback" }`

#### Scenario: 被驳回、不在名单里的人取通知（H-21 ②）
- **GIVEN** 统一账号模式，库里是 D1；V203 开发戊只申请开发经理，管理员甲填原因“开发经理按名单预置”驳回
- **WHEN** 开发戊调 `GET /notifications`，再调 `GET /session`
- **THEN** 取得到 `join-result`（标题“开发经理的申请被驳回”，内容是原因），收件人键是“账号:V203”，能标已读；`request` 是这条被驳回的申请

#### Scenario: 不是 5 级不能看待批的申请（H-26 ③）
- **GIVEN** 统一账号模式，库里是 D1；`admins` 从 `["V900"]` 改成 `["V901"]` 并重启，V900 管理员甲只剩开发经理（4 级）
- **WHEN** V900 调 `GET /join`、`POST /join/{id}/approve`，再调 `PUT /role-levels` 把测试组长改成 4
- **THEN** 都返回 403（`PUT /role-levels` 一条 2026-12-14 Codex 复核补）

#### Scenario: 5 级的人不走加入申请（H-26 ①）
- **GIVEN** 统一账号模式，库里是 D1；V900 管理员甲已登录（5 级）
- **WHEN** 管理员甲调 `POST /join`，选“开发”
- **THEN** 422，“你是 5 级，直接在“人力 · 名单”里改工具角色”；不写入，数据版本号不变（2026-12-15 架构师检视补）

#### Scenario: 选人模式没有 /join
- **GIVEN** 体验实例（选人模式），D1
- **WHEN** 调 `POST /join`、`GET /join`
- **THEN** 都返回 404；`GET /session` 的 `account` 是 null

#### Scenario: 改工具角色只差“管理员”的不写（H-26 ④，2026-12-15 加，D-168）
- **GIVEN** 统一账号模式，库里是完整 D1，V900 管理员甲已登录一次；开发经理乙存着“开发经理、开发组长、管理员”，数据版本号 76
- **WHEN** 管理员甲调 `PATCH /pool/people/姓名:开发经理乙`，`roles` 写 `["开发经理", "开发组长"]`；再调一次，写 `["开发组长", "开发经理"]`
- **THEN** 都返回 200，不写入，数据版本号仍是 76，存着的不变

### Requirement: 1.1.0 的接口
`/api/v1` SHALL 只加不改：1.1.0 加七个接口，给已有接口加字段；已有的路径、参数、字段、错误码的意思都不变，老的调用方不改也照样能用（说明书 8.2 节“1.1.0 的接口”，D-182）。

新的接口：

| 方法 | 路径 | 用途 | 谁能调 |
|---|---|---|---|
| GET | `/permissions` | 权限表、对应表、每级能做什么、每级在册的人、每个操作的 `reachable`（见 identity-and-permissions 的“权限表下发”） | 0 级 |
| GET | `/readiness` | 准备清单（见 web-shell 的“准备清单”） | 0 级（不到 3 级返回空清单） |
| POST | `/calendar/confirm` | 确认某一年度的一组，`{ baseVersion, year, group }`，支持 `preview=true`，409 带 `conflicts`（见 train-calendar 的“按年度分两组确认”） | `plan` 4 级；`test` 3 级（权限表里用已有的 `train`、`trainTesting`，不加新的操作） |
| GET | `/intake` | 待纳入（见 people-view-and-pool 的“待纳入和办理人”） | 3 级 |
| POST | `/intake/{personId}/keep` | 保持不占池，`{ baseVersion, reason? }`；已经不是待纳入的 409，带 `conflicts` | 3 级 |
| GET | `/audit?type=&by=&from=&to=&target=&cursor=` | 改动记录，按 2.5 节脱敏（见 web-shell 的“改动记录页和历史页签”、data-store-and-audit 的“改动记录的脱敏”） | 0 级 |
| GET | `/assignments/{id}/prefill?date=` | 改剩余天数的预填，`{ date, prefill, plannedEnd, last: { date, remaining } }`；没开工的 422（见 assignments 的“改剩余天数的预填和预览”） | 0 级 |

已有接口新加的字段：

| 接口 | 加什么 |
|---|---|
| `GET /calendar` | 每格 `source` 加 `kind`、`by`、`byName`、`at`，清空的加 `cleared`，确认以后又改的加 `afterConfirm`；顶层加 `calendarSource`、`defaults`、`confirmations`、`lastImport`、`endsInDays` |
| `PUT /calendar/trains/{train}` 的预览 | `dates`、`unchanged`、`items`、`confirmation` |
| `GET /capacity`、`GET /overview`、`GET /capacity/load` | `unconfirmedFullTest: true`（见 train-calendar 的“未确认的全量测试人天的标记”）：带在每个池每一天的数上（`GET /capacity` 的 `days[].pools.{池}`），以及由这些天得出的池、类、班次的还剩和超载上（`GET /capacity` 的 `windows[].pools.{池}`、`windows[].categories.测试`、`categories.测试`、`poolTotals.{池}`、`overloads[]`；`GET /overview` 的 `trains[].capacity`（和 `hypothetical`）里的 `test`、`pools[]`；`GET /capacity/load` 的 `pools[]`、`overloads[]`）；没有就不带，不写 `false` |
| 所有支持 `preview=true` 的写接口 | `notices`（按人一条 `{ to: { id, name }, kinds, title, body, link }`）；保存时返回同一个字段 |
| 不支持 `preview=true` 的写接口 | 收到 `preview=true` 返回 400，不写库、不发通知；`POST /imports` 的只校验用 `dryRun=true`（2026-12-17 Codex 验收后架构师定） |
| `PATCH /pool/people/{id}` 的预览 | `roleDiff`、`move`、`configAdmin`（`becomes`、`stays`、`stops`、`no`） |
| `PUT /role-levels` 的预览 | `levelChanges`、`consequences` |
| `POST /pool/leaves`、`PATCH /pool/leaves/{id}` 的预览 | `deductFrom`、`assignments` |
| `POST /assignments/{id}/remaining` 的预览 | `finish`、`toFreeze`、`forecast`、`downstream` |
| 409 | `conflicts`：每条 `{ seq, at, by, byName, field, before, after }`；`code`、`message` 照旧 |
| 403 | `holders`；`message` 末尾加“名单里有 {人}” |
| `POST /join` | 可选的 `pool`；不是现有的池（或是待确认池）返回 422 |
| `GET /session` | `level`、`roles`、`intake`、`readinessNeeded` |
| `GET /pool` 的名单 | 每人加 `level`、`configAdmin`、`unknownRoles` |
| `GET /notifications` | 链接带班次和日子，标题写池名；字段不变 |
| `GET /version` | `schemaVersion` 是 3 |

- 冲突检查（409）照 7.8 节：`train.confirm` 看这一年度这一组的格子；`intake.keep` 和纳入看这个人。
- 字段的意思和写法以说明书 8.2 节为准。

（说明书 8.1、8.2 节；F-51～F-62；D-170～D-182）

#### Scenario: 权限表接口（A-14）
- **GIVEN** 空库 12-17
- **WHEN** 调 `GET /permissions`
- **THEN** 每个操作的 `minimum`、`own`、`other` 和服务端权限表逐项相同；`acceptance`、`remainingDevelopment`、`remainingTesting` 的 `reachable` 是 `false`，其余是 `true`

#### Scenario: 准备清单接口（H-31）
- **GIVEN** 空库 12-17，H-31 的 S3（有 2 人自己加入，勾的是开发，还没导入）
- **WHEN** 管理员调 `GET /readiness`；自己加入的一个开发（2 级）调一次
- **THEN** 管理员拿到全部 6 项，必要 3 项都是 `todo`，涉及的年度只有 2027；2 级拿到空清单

#### Scenario: 确认接口（C-17）
- **GIVEN** D1
- **WHEN** 开发经理乙调 `POST /calendar/confirm`，`group` 是 `plan`，先 `preview=true`，再正式调；测试经理甲（3 级）调同样的
- **THEN** 预览返回要记下的每一格，不写入；正式调写一条 `train.confirm`；测试经理甲 403，`details` 带 `holders`

#### Scenario: 待纳入接口（H-35）
- **GIVEN** H-35 之后
- **WHEN** 开发组长甲、开发经理乙各调 `GET /intake`
- **THEN** 都看得到 V601、V612、V611 三条；V601 那条写找到的是第 1 档（开发组长甲），开发组长甲的 `mine` 是 `true`、开发经理乙的是 `false`

#### Scenario: 预填接口（H-43）
- **GIVEN** D1，今天 3 月 4 日
- **WHEN** 调 `GET /assignments/{大需求 A 开发承接}/prefill`
- **THEN** 返回 `prefill` 10、`plannedEnd` 3 月 18 日、`last` 是 3 月 3 日、11 天

#### Scenario: 改动记录接口（H-50）
- **GIVEN** D1，做过 H-50 的几次写入
- **WHEN** 调 `GET /audit`，再按 `type`、`by`、`from`、`to` 筛一次
- **THEN** 每条有 `changes`（改前改后）、原因、带来的；筛选以后计数对；数据版本号照常返回

#### Scenario: 版本号接口（O-12）
- **GIVEN** 1.1.0 新建的库
- **WHEN** 调 `GET /version`
- **THEN** `schemaVersion` 是 3

