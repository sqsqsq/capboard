## ADDED Requirements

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
| POST、PATCH | `/pool/people` | 改已有人员的工号 5 级，不到返回 403；工具角色给“管理员”返回 422“管理员只由配置 admins 给” | 同第二版，另加这两条 |
| POST | `/imports`、`/imports?dryRun=true` | 正式导入不分空库，一律 4 级；改已有人员的工号 5 级，不到的这一格不采用、进问题清单；工具角色里的“管理员”谁导都不采用、进问题清单；不查“至少一个 5 级和 4 级”。只校验的预览也标出不会采用的工号和“管理员” | 只校验 0 级；正式导入 4 级 |
| GET、POST | `/notifications`、`/notifications/{id}/read` | 登录了就能看自己的、标已读，不在名单里的也能；在名单里的按人员 id 取，不在名单里的按“账号:{工号}”取（2026-12-14 Codex 复核改；原为“不在名单里的按工号取”） | 本人（已登录） |
| GET | `/changes?since=` | 有效等级不到 5 的人看不到 `join.request`、`join.approve`、`join.reject`、`join.withdraw` 四种记录，返回的数据版本号照常；5 级看全部（2026-12-14 Codex 复核补） | 0 级 |
| GET | `/events` | 同一次写入里有 `join.request`、`join.approve`、`join.reject`、`join.withdraw` 任一种的，推送只带 `{ dataVersion }`，不带 `text`、`by`；网页照常刷新；其他写入的推送照旧（2026-12-14 Codex 第二轮复核补） | 0 级 |

- 写入没登录返回 401，登录了还不在名单里返回 403，加入看板、撤回自己的申请、把自己的通知标已读除外（标已读一条 2026-12-14 Codex 复核补）；查询接口没登录也能调，范围同 0 级。
- `/join` 一组的写入同其他写入：带 `baseVersion`，版本冲突 409，原因必填却没填 422。

（说明书 8.1、8.2 节；D-166 ②⑥⑨⑩⑪）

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

## MODIFIED Requirements

### Requirement: 错误格式和状态码
接口出错时 SHALL 返回 HTTP 状态码加 `{ "error": { "code": "...", "message": "...", "details": {...} } }`，message 用中文说清原因和怎么办；403 写清需要几级、你现在几级、哪些角色有这一级，`details` 带 `required`、`have`、`roles`（说明书 8.1 节，8.2 节例 3，2026-12-09 第二版：原为写需要哪个角色）。

| 状态码 | 用在 |
|---|---|
| 400 | 只用于请求格式不对（例：JSON 解析不了、日期不是 `YYYY-MM-DD`、天数不是数字、人天超过两位小数） |
| 401 | 没选身份；统一账号模式下没登录（2026-12-14 加，D-166） |
| 403 | 没有权限，message 写清需要几级、你现在几级、哪些角色有这一级。统一账号模式下登录了还不在名单里的人做写操作，也是 403，message 写“你还没加入看板。请先在首页点“加入看板”。”（2026-12-14 加，D-166） |
| 404 | 对象不存在 |
| 409 | 版本冲突（别人刚改过同一个对象） |
| 422 | 违反业务规则或校验不过（例：改已发生的数据、调参数后两班日期交叉、人力不够的正常分配）；原因必填却没填也是 422 |
| 500 | 服务端错误，带请求编号，日志里能按编号查到 |

（说明书 2.3、8.1、10.6 节；D-20、D-76、D-166）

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

#### Scenario: 还没加入看板就写（H-20 ①）
- **GIVEN** 统一账号模式，库里是 D1；V201 开发丁登录，名单里没有
- **WHEN** 以产品的身份提一条事务（`POST /items`）
- **THEN** 403，message 是“你还没加入看板。请先在首页点“加入看板”。”；数据版本号不变
