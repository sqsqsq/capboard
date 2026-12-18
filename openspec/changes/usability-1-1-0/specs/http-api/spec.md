## ADDED Requirements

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

## MODIFIED Requirements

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
