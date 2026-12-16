## MODIFIED Requirements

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
