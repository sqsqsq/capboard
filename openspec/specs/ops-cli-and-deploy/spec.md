# ops-cli-and-deploy Specification

## Purpose
运维 CLI、配置、发布包、自检和冒烟、备份回退、日志，以及内网二次开发的对接点。依据是 docs/输出/工具详细设计说明书.md；由 add-capboard-v1 和 rework-pools-and-assignments 合并而来（2026-12-10 归档）。
## Requirements
### Requirement: CLI 的通用规则
CLI SHALL 是一个只依赖 Node.js 的单文件 `capboard.cjs`，只调 HTTP 接口，不解析 Excel（导入时把本地文件原样传给服务端）。

- 服务端地址按顺序取：`--server`；环境变量 `CAPBOARD_SERVER`；用户目录下 `.capboard.json` 的 `server`；都没有就是 `http://127.0.0.1:8360`（D-57）。
- 身份按顺序取：`--as`；环境变量 `CAPBOARD_USER`；`.capboard.json` 的 `user`。
- 每次启动先调 `/version`：CLI 和服务端的版本号第一段相同就兼容；不同就提示“CLI 版本 {x}，服务端版本 {y}，第一段不同，不兼容。请从 <地址>/downloads/cli 更新”，退出码 3（见“版本号和兼容”）。2026-12-16 改（D-169）；原为“不在兼容范围内就提示“CLI 版本 x，服务端要求 y～z，请从 <地址>/downloads/cli 更新””。
- 默认输出一两行中文结论；`--json` 输出和 HTTP 接口相同的 JSON。
- 退出码：0 成功；1 用法错；2 业务上不通过（如只校验有错误、冒烟不通过）；3 连不上或版本不匹配；4 没有权限（D-32）。
- 出错说清原因和怎么办，例：“连不上 http://127.0.0.1:8360：连接被拒绝。请确认服务已启动，或检查 --server、CAPBOARD_SERVER、.capboard.json”。

（说明书 8.3、10.7 节；F-16；D-20、D-32、D-57、D-169）

#### Scenario: 版本不兼容（O-01 ①）
- **WHEN** 用版本号第一段不同的 CLI 连服务端，如 CLI 1.0.0 连 2.0.0 的服务端
- **THEN** 提示“CLI 版本 1.0.0，服务端版本 2.0.0，第一段不同，不兼容。请从 <地址>/downloads/cli 更新”，退出码 3；从这个地址下载的 `capboard.cjs` 和服务端兼容

#### Scenario: 第一段相同就兼容（O-01 ②）
- **WHEN** CLI 1.0.0 连 1.2.3 的服务端，跑 `capboard version`
- **THEN** 打印“CLI 1.0.0，服务端 1.2.3（<地址>，<实例类型>），兼容”，退出码 0

#### Scenario: 服务端地址的优先级（O-07）
- **GIVEN** 本机起了正式 8360、体验 8361
- **WHEN** 依次：不带参数跑 `capboard version`；设环境变量 `CAPBOARD_SERVER=http://127.0.0.1:8361` 再跑；同时加 `--server http://127.0.0.1:8360` 再跑
- **THEN** 依次连到 8360、8361、8360；浏览器打开两个地址都能用

### Requirement: 第一版的运维命令
CLI SHALL 提供五条运维命令：`capboard version`（CLI 和服务端版本、连的地址、是否兼容）；`capboard import --file <本地.xlsx> --dry-run`（只校验）；`capboard import --file <本地.xlsx> --reason "…" [--yes]`（先只校验、输出预览，终端里问一次“确认导入？”，加 `--yes` 不问；原因必填）；`capboard selfcheck`（调 `/health`）；`capboard smoke`（调一组接口并核对返回）。

（说明书 8.3 节；F-16）

#### Scenario: 只校验输出 JSON（O-02）
- **WHEN** `capboard import --file d1.xlsx --dry-run --json`
- **THEN** 文件传给服务端；输出 JSON（预览和问题清单，同 8.2 节例 5）；有错误时退出码 2，没有时 0；不写数据

#### Scenario: 只校验的默认输出
- **WHEN** 对空库 `capboard import --file d1.xlsx --dry-run`
- **THEN** 输出“只校验：事务新增 6，人员新增 16，班次参数新增 12；更新 0，不采用 0；错误 0，提醒 11”

### Requirement: 冒烟清单
`capboard smoke` 和 `verify` 的冒烟 SHALL 按说明书 13.6 节的清单核对：体验实例跑 8 条（`GET /version`、`GET /health`、`GET /overview`、`POST /trials` K-02、`POST /trials` K-03、导出再只校验、`POST /items/SW-0006/accept`、`GET /items/SW-0006`），其中第 7 条写数据；对正式实例只跑只读的 4 条：第 1、2、6 条和第 3 条的“返回正常、有 12 个班次（含不发车的）”，不写数据。通过时体验输出“冒烟通过 8/8”，正式输出“只读冒烟通过 4/4”；不通过时说清哪条接口、期望、实际，退出码 2（2026-12-09 第二版：第 7、8 条按第二版核对）。

- 第 7 条：请求体同说明书 8.2 节例 2，核对开发甲组余量 27 → 3。
- 第 8 条：核对状态“待开发”，承诺 27.03，三条承接都已确认。
- `capboard smoke` 先调 `GET /version`，按返回的实例类型选清单（D-71）。
- 第 7 条会接纳 SW-0006，所以体验实例每次跑冒烟前都按 10.1 节第 7 步：停服务 → `reset-demo` → 启动 → `smoke`。`verify` 用的是 `:memory:` 临时实例，不用先重置。
- 第 2 条 `GET /health`：Node.js 大版本和构建时不一样的提醒不算不过（D-100）。

（说明书 8.3、10.1、10.4、13.6 节；F-16、F-17；D-44、D-71、D-100）

#### Scenario: 重置后对体验实例冒烟（O-04）
- **WHEN** 体验实例服务开着时跑 `node capboard-server.cjs reset-demo --config local-trial.json`；停掉服务再跑一次，再启动，然后对它跑 `capboard smoke`；再对正式实例跑 `reset-demo`
- **THEN** 服务开着时：拒绝，“请先停掉体验实例的服务”，库不动。停掉以后：reset-demo 先备份，再重新导入 D1；冒烟按 `/version` 的实例类型“体验”选 8 条，“冒烟通过 8/8”。对正式实例：拒绝，“reset-demo 只能用于配置了 demo 的体验实例”，正式库不动

#### Scenario: 冒烟第 7、8 条（第二版）
- **GIVEN** 体验实例重置后，第二版 D1
- **WHEN** 冒烟调 `POST /items/SW-0006/accept`（请求体同 8.2 节例 2），再调 `GET /items/SW-0006`
- **THEN** 开发甲组余量 27 → 3；SW-0006 状态“待开发”，承诺 27.03，三条承接都已确认

#### Scenario: 体验实例冒烟能反复跑
- **GIVEN** 体验实例刚冒烟通过一次（SW-0006 已接纳）
- **WHEN** 停服务 → `reset-demo` → 启动 → 再跑一次 `capboard smoke --server http://127.0.0.1:8361 --as 开发经理乙`
- **THEN** 又是“冒烟通过 8/8”

#### Scenario: 对正式实例冒烟只读
- **WHEN** `capboard smoke --server http://127.0.0.1:8360`
- **THEN** `GET /version` 返回实例类型“正式”；只跑只读的 4 条，输出“只读冒烟通过 4/4”；不写数据，数据版本号不变

### Requirement: 服务端包自带的命令
服务端单文件 SHALL 自带七条命令，在部署的机器上直接运行、不经过 HTTP：`serve --config <文件>`（启动服务；数据库不存在就建库；库结构比程序旧就先备份再升级，第一版的库除外；1.1.0 起升级前的备份单独命名 `capboard-<时间>-升级前-库结构<N>.db`，日志和标准输出各打一行“已升级库结构 2 → 3，升级前的备份：<路径>”，升级只跑增量步骤，不重跑建库、不重新初始化角色和等级，见 data-store-and-audit 的“SQLite 存储”，D-182；配了服务端插件的先加载并检查，不能用就拒绝启动，D-103）；`selfcheck --config <文件>`；`test`；`verify --config <正式配置> --trial-config <体验配置>`；`backup --config <文件>`；`reset-demo --config <文件>`；第二版加 `migrate-v1 --config <文件>`（把第一版的库转成第二版的新库，见 v1-migration）。服务收到普通的结束信号时关库再退出（2026-12-09 第二版）。

- 带 `--config` 的命令不写它时读服务端文件所在目录的 `capboard.config.json`。
- `serve` 遇到第一版的库（`schema_version` 是 1）拒绝启动，提示“这是第一版的库，请先跑 migrate-v1”（D-125）。`verify` 第 2 步自检遇到第一版的库 MUST 报同一句提示，退出码非 0，不报成别的错（D-151）。
- `migrate-v1` 先在正式库的副本上演练：用第一版的 `backup` 取一致性备份，拷到另一个目录改名 `capboard.db`，配置指向那个目录再跑；演练不碰正式实例的库（说明书 6.11 节，D-151）。
- `reset-demo` 只能用在配置了 `demo` 的实例上：先备份，再清空库，以“初始导入”身份重新导入内置的 D1，并写 D1 的补充记录（13.2 节）；正式实例运行它就拒绝，“reset-demo 只能用于配置了 demo 的体验实例”，不动数据。要先停体验实例的服务再跑；服务开着时运行就拒绝，提示“请先停掉体验实例的服务”（D-71）。
- 同一个数据目录只能起一个服务：服务开着时，数据目录里有锁文件 `capboard.pid`，写着进程号，正常退出时删掉。同一个数据目录再起一个服务 MUST 拒绝，提示按配置的 `instance`（没写的按正式）：“请先停掉正式实例的服务”“请先停掉体验实例的服务”（2026-12-08 补）。
- 锁文件里的进程号已经不在，或者正好就是自己的进程号，SHALL 当成上次没删掉的锁：删掉，照常启动（2026-12-08 补）。
- 每条命令启动时先查 Node.js 版本（D-100）：低于 22.16.0 就拒绝，打印“需要 Node.js 22.16.0 或更新的版本，当前是 {版本}”，退出码非 0；不设上限；大版本和构建时不一样照常运行，给一条提醒，不算不过：“提醒：当前 Node.js {当前版本}，发布包是用 Node.js {构建大版本} 构建的。换了大版本，先在这台机器上跑一遍 verify，通过了再用。”`serve` 在“已启动”那行之前打印这条提醒，并写进启动日志。
- 版本检查是纯函数：输入当前版本和构建大版本，输出拒绝（带原因）、通过、通过带提醒三种之一。
- 建库只在 `serve`、`migrate-v1` 里做；`verify`、`selfcheck` 都不建库、不升级库（2026-12-17，D-182）。

（说明书 6.8、6.9、6.11、6.12、8.3、9.4、10.1、10.3、10.4、10.8、11.1、11.5 节；F-17、F-45、F-62；D-42、D-71、D-100、D-103、D-125、D-151、D-182）

#### Scenario: 重置体验实例（第二版）
- **GIVEN** 体验实例上已接纳 SW-0006，服务已停
- **WHEN** 运行 `node capboard-server.cjs reset-demo --config local-trial.json`，再启动
- **THEN** `./data/trial/backups/` 下多一个备份；库里回到第二版 D1，数据版本号 73，27.03 开发甲组余量 27（同 K-01）

#### Scenario: 正式实例不能重置
- **WHEN** 运行 `node capboard-server.cjs reset-demo --config local-prod.json`
- **THEN** 拒绝，“reset-demo 只能用于配置了 demo 的体验实例”；正式库不动

#### Scenario: 第一次启动
- **GIVEN** 本机模拟部署目录里有 `capboard-server.cjs`、`local-prod.json`
- **WHEN** 运行 `node capboard-server.cjs serve --config local-prod.json`
- **THEN** 打印“已启动：正式 http://127.0.0.1:8360”，自动建库（`schema_version` 3；2026-12-17 改，原为 2）

#### Scenario: 第一版的库要先迁移
- **GIVEN** 正式实例的数据目录里是第一版的 `capboard.db`
- **WHEN** 用第二版的服务端文件运行 `serve`
- **THEN** 拒绝启动，提示“这是第一版的库，请先跑 migrate-v1”；库不动

#### Scenario: 先在副本上演练（H-14 ①②）
- **GIVEN** 本机模拟部署上一套在用的第一版（第一版的服务端和 CLI，正式实例开着，库里有第一版的数据），不是空的第二版
- **WHEN** ① 用第一版的 `backup` 取备份，拷到演练目录、改名 `capboard.db`；对演练配置先跑第二版的 `verify`，再跑 `migrate-v1`，再跑 `verify`。② 停写、最终备份、换上第二版的服务端和 CLI、对正式配置跑 `migrate-v1`、起服务、只读冒烟
- **THEN** ① 第一次 `verify` 第 2 步报“这是第一版的库，请先跑 migrate-v1”，退出码非 0，不报成别的错；`migrate-v1` 以后演练目录里有 `capboard.db`（库结构版本 3；2026-12-17 改，原为 2）和 `capboard-v1-<时间>.db`，打印两条核对口径和待认领清单；第二次 `verify` 通过；正式实例的库没变。② 打印的核对结果、待认领清单和演练的一样；只读冒烟通过

#### Scenario: 版本低于 22.16.0 拒绝
- **GIVEN** 这台机器的 Node.js 是 22.15.0，发布包用 Node.js 22 构建
- **WHEN** 运行服务端的任何一条命令，如 `node capboard-server.cjs serve --config local-prod.json`
- **THEN** 拒绝，打印“需要 Node.js 22.16.0 或更新的版本，当前是 22.15.0”，退出码非 0；不打开数据库，不监听端口

#### Scenario: 大版本和构建时不一样照常启动并提醒
- **GIVEN** 发布包用 Node.js 22 构建，这台机器的 Node.js 是 24.11.0
- **WHEN** 运行 `node capboard-server.cjs serve --config local-prod.json`，再运行 `node capboard-server.cjs selfcheck --config local-prod.json`
- **THEN** 服务照常启动，“已启动”那行之前打印“提醒：当前 Node.js 24.11.0，发布包是用 Node.js 22 构建的。换了大版本，先在这台机器上跑一遍 verify，通过了再用。”，启动日志里有同一条；`GET /health` 的结果里带这条提醒；`selfcheck` 的 Node.js 一项给这条提醒，自检仍算通过

#### Scenario: 版本检查的五个例子（O-08）
- **WHEN** 用版本检查的纯函数依次算：`22.15.0`、构建 22；`22.16.0`、构建 22；`22.23.2`、构建 22；`24.11.0`、构建 22；`22.23.2`、构建 24
- **THEN** 依次是：拒绝，原因“需要 Node.js 22.16.0 或更新的版本，当前是 22.15.0”；通过，无提醒；通过，无提醒；通过，带提醒“提醒：当前 Node.js 24.11.0，发布包是用 Node.js 22 构建的。换了大版本，先在这台机器上跑一遍 verify，通过了再用。”；通过，带提醒“提醒：当前 Node.js 22.23.2，发布包是用 Node.js 24 构建的。换了大版本，先在这台机器上跑一遍 verify，通过了再用。”

### Requirement: 自检
自检 SHALL 按正式配置检查：`node:sqlite` 能加载；数据库能打开、库结构版本号和程序一致、`PRAGMA quick_check` 通过、能写（开一个写事务再回滚，不留数据）；已改（2026-12-17，1.1.0，D-182）：自检 MUST NOT 建库、MUST NOT 升级库：没有库写“正式库还没有，第一次启动时建”，库结构比程序旧一级（库结构 2）写“库结构版本 2，启动时会升到 3，升级前自动备份”，两种都算通过，跑完数据目录和库结构都不变；第一版的库、比程序新的库照旧不过（原为：数据库能打开（不存在就建）、库结构版本号和程序一致）；录入记录的 seq 连续；数据目录和 `backups/` 能写；北京时间的今天和系统日期一致；Node.js 不低于 22.16.0，大版本和构建时不一样给提醒（原文见“服务端包自带的命令”），不算不过；磁盘剩余空间；日历配置的范围离今天不到 90 天时给警告；配了 `plugin` 的，加载服务端插件并检查（见“内网二次开发的对接点”，D-103），不过就算自检不过；`admins`、`join.approveFromLevel` 按“配置和两个实例”检查，不过就算自检不过（2026-12-14 加，D-166）。不过时说清哪一项、实际值、期望值、怎么改。`GET /health` 返回同样的检查结果，含这条提醒；配了服务端插件的，写上插件文件、契约版本、提供了哪几项（身份、通知），不写 `plugin.options` 的值。插件提供了身份的，`selfcheck` 在插件那一行下面再打印一行“管理员（admins）：N 个”，`/health` 写 `admins` 的个数，都 MUST NOT 写工号本身（2026-12-14 加，D-166）。

- 服务端 `selfcheck` 的第一行 MUST 是程序版本：`capboard <版本>，构建于 <构建时间>`，版本号同 `/version` 的 `version`，构建时间原样取 `/version` 的 `builtAt`；没有构建时间的（源码直接跑）只打 `capboard <版本>`。这一行在加载服务端插件、打开数据库以前打印，插件不能用、库打不开时也先打出来。`verify` 第 2 步用同一个自检，同样先打这一行（2026-12-16 加，D-169）。

（说明书 10.3 节、10.4 节第 2 步、6.9、8.2、8.3、10.5、10.7、10.8、11.5 节；F-16、F-17、F-62；D-45、D-100、D-103、D-166、D-169、D-182）

#### Scenario: 没有库、库结构 2、库结构 4（O-14）
- **GIVEN** ① 数据目录里没有库；② 库结构 2 的库；③ 伪造库结构 4 的库
- **WHEN** ① 跑 `verify`、`selfcheck`；② 跑 `verify`；③ 跑 `verify`
- **THEN** ① 第 2 步写“正式库还没有，第一次启动时建”，通过；跑完数据目录里仍没有 `capboard.db`；② 写“库结构版本 2，启动时会升到 3，升级前自动备份”，通过；跑完库结构还是 2；③ 不过：“数据库是新版本建的，请用新版本，或用升级前的备份恢复”

#### Scenario: 数据库只读（O-03）
- **GIVEN** 停掉服务，把本机模拟部署的 `capboard.db` 设成只读
- **WHEN** 运行 `node capboard-server.cjs selfcheck --config local-prod.json`
- **THEN** 输出“数据库不能写：./data/prod/capboard.db 只读。请检查数据目录的权限”，退出码 2

#### Scenario: 统一账号模式的自检（H-27 ⑥）
- **GIVEN** 正式配置用模拟公司账号的插件（提供身份和通知），`admins` 是 `["V900"]`，`join.approveFromLevel` 不配
- **WHEN** 运行 `selfcheck`
- **THEN** 通过，打印“服务端插件：……，契约版本 2，身份：有，通知：有”和“管理员（admins）：1 个”，不打印工号

#### Scenario: 自检第一行是版本（O-06 ②）
- **GIVEN** 构建好的服务端文件
- **WHEN** 运行 `node capboard-server.cjs selfcheck --config local-prod.json`；再让正式配置的 `plugin.file` 指向不存在的文件，再跑一次
- **THEN** 两次的第一行都是“capboard <版本>，构建于 <构建时间>”，版本号和构建时间同 `/version` 的 `version`、`builtAt`；第二次接着报“服务端插件 <文件> 不能用：……”，退出码非 0

### Requirement: 发布验证四步
`verify` SHALL 依次做四步，任何一步不过就停下、打印原因、退出码非 0：① 在这台机器的 Node.js 上跑文件里内嵌的全部自动化测试（第 13 章的计算、导入、权限、接口用例），超过 10 分钟没结束就停下，报“自动化测试超过 10 分钟没结束，发布验证停止”；测试跑完以后进程 10 秒内没自己退出的，打印还没关的句柄，按结果主动退出（2026-12-18 加）；② 按正式配置自检（第一行打印程序版本，见“自检”；Node.js 大版本和构建时不一样的提醒照样打出来，不影响通过；配了服务端插件的照样加载并检查，不过就停，D-103）；③ 用体验配置的端口和固定的今天（2027-03-04）启动一个临时实例，数据库用 `:memory:`，灌入演示数据 D1，等 `/health` 正常（体验配置自己的数据目录不动，所以能反复跑）；④ 对临时实例跑冒烟清单（含写），跑完停掉。通过以后打印“可以更新正式实例”，并自动备份正式实例的数据库；已改（2026-12-17，1.1.0，D-182）：正式库还没有的不备份（原为：通过以后一律备份）。`verify` 只检查，不建库、不改正式库的库结构（第 2 步见“自检”）。换了 Node.js 大版本能不能用，就由第 1 步和第 3、4 步判断，不看版本号（D-100）。

（说明书 10.4、10.5、10.8 节；F-17、F-62；D-44、D-55、D-100、D-103、D-169、D-182）

#### Scenario: 测试失败就停（O-05）
- **WHEN** 故意放一个会失败的测试，跑 `verify`
- **THEN** 停在第 1 步，不启动体验实例，列出失败的用例名、期望值、实际值

#### Scenario: 更新和回退（O-06）
- **WHEN** 正常跑 `verify`，再按 10.4 节更新正式实例，然后按 10.5 节回退。② 更新以后对新的服务端文件跑 `selfcheck`、调 `GET /version`、跑 `capboard version`；回退以前对 `capboard-server.prev.cjs` 跑 `selfcheck`
- **THEN** 四步通过；`backups/` 下有 `capboard-<时间>.db`；更新后只读冒烟通过；回退后只读冒烟通过。② `selfcheck` 第一行是“capboard <版本>，构建于 <构建时间>”，版本号和构建时间同 `/version` 的 `version`、`builtAt`，`capboard version` 打印的服务端版本也是它；`verify` 第 2 步也先打这一行；`.prev` 的第一行版本号第一段和新版相同，可以回退

### Requirement: 配置和两个实例
服务端 SHALL 读一份配置文件：默认读服务端文件所在目录的 `capboard.config.json`；用 `--config` 时以传入的为准；配置里的相对路径按配置文件所在目录算。配置项见说明书 10.2 节：`instance`、`server.host`、`server.port`、`data.dir`、`calendar.file`、`clock.fixedToday`、`demo`、`plugin.file`、`plugin.options`、`alerts.freeSoonWorkdays`、`log.retentionDays`，第二版加 `roleLevels`、`overload.windowDays`、`overload.minDays`；2026-12-14 加 `admins`、`join.approveFromLevel`（D-166）。同一个 `capboard-server.cjs` 加不同配置跑正式、体验两个实例（2026-12-09 第二版）。

- `roleLevels`：角色对应的默认等级（2.3 节的表）；库里有 `rolelevel.set` 记录的，以记录为准；配置只给新库用（D-110）。
- `overload.windowDays`、`overload.minDays`：【第二批】长期超载看最近几个工作日、其中超载日不少于几天，默认 60、12（D-133）。
- 本机模拟部署：正式 `127.0.0.1:8360`、`./data/prod`、空库；体验 `127.0.0.1:8361`、`./data/trial`、`demo: true`、今天固定 2027-03-04（D-58）。
- `clock.fixedToday` 和 `demo` 只允许体验实例用：正式实例配了它们，拒绝启动，打印原因（D-77）；固定今天以后，写入时间取这一天加当时的时刻（D-24）。
- `demo: true` 且库是空的：启动时以“初始导入”身份导入内置的 D1，导入时间记成 2027-03-03 18:30；第二版接着写 D1 的补充记录，时间记成 2027-03-04 09:00～09:30（13.2 节）。
- `plugin` 只允许正式实例配（D-103）。时区不做配置：固定按北京时间取今天。
- `admins`（2026-12-14，D-166）：统一账号模式的管理员，工号数组，可以写多个；这里的人登录就是 5 级，5 级只从这里来；改了重启生效。启动时 MUST 检查，`serve` 拒绝启动，`selfcheck`、`verify` 第 2 步不过，打印原因（写法同 D-77），不退回选人：服务端插件提供了身份，却没配 `admins` 或是空数组，报“接了统一账号必须配 admins（管理员的工号）”；配了 `admins`，却没有服务端插件提供身份（没配 `plugin`，或插件没提供 `identity`），报“配了 admins，却没有服务端插件提供身份。admins 只在接了统一账号时用，选人模式的管理员取人员表的工具角色”；有空字符串、前后带空格或重复的工号，拒绝，原因写明是哪一个：“admins 里第 {N} 个工号是空的”“admins 里第 {N} 个工号“{工号}”前后带空格”“admins 里有重复的工号：{工号}”（前后带空格、写明哪一个 2026-12-15 架构师检视补）。
- `join.approveFromLevel`（2026-12-14，D-166）：统一账号模式的加入门槛，默认 3；MUST 是 1～5 的整数，不是就拒绝启动，报“join.approveFromLevel 要是 1～5 的整数”。两种模式都 MUST 检查，选人模式配错了也拒绝启动；选人模式下照旧用不到这个值（2026-12-15 架构师检视定；原为“选人模式下不用”，没写配错拒不拒）。
- `roleLevels` 在统一账号模式下：管理员以外的角色写了 5 的按 4 算（D-166）。
- 发布包附两份配置样例 `local-prod.json`、`local-trial.json`。

- 体验实例把 `clock.fixedToday` 改成以后的日子再启动，启动时补算中间每天的快照（6.7 节、D-93），之前的班就成了以前的班，人力页能看它们的快照；13.9 节 H-15 就这样做（2026-12-10，D-160）。

（说明书 2.3、5.17、6.7、7.7、10.1、10.2、13.2、13.9 节；F-17；D-24、D-42、D-58、D-77、D-93、D-103、D-110、D-133、D-159、D-160、D-166）

#### Scenario: 体验实例自动带演示数据（10.1 节第 5 步，第二版）
- **GIVEN** 按 10.1 节起了体验实例，`./data/trial` 是空的
- **WHEN** 浏览器打开 `http://127.0.0.1:8361`，选身份“开发经理乙”
- **THEN** 首页的当前班次卡显示 27.03 还剩 SE 1.5 人、开发 7.4 人、测试 4 人，下一行“接入组 3 月 4～9 日超载 0.1 人”；点卡下的“看 27.03 的人力 →”到人力页，展开开发甲组，容量条悬停看到“已占 37 / 共 64 · 空 27 人天”（同 K-01；2026-12-10 改，D-159，原为点进班次详情）

#### Scenario: 正式实例不能固定今天
- **WHEN** 正式实例的配置里写了 `clock.fixedToday` 或 `demo: true`
- **THEN** 拒绝启动，打印原因：这两项只允许体验实例用

#### Scenario: 不写 --config
- **GIVEN** 服务端文件所在目录里有 `capboard.config.json`，另有一份 `local-trial.json`
- **WHEN** 运行 `node capboard-server.cjs serve`；再运行 `node capboard-server.cjs serve --config local-trial.json`
- **THEN** 第一次读 `capboard.config.json`；第二次只读 `local-trial.json`

#### Scenario: 配置的默认等级只给新库用
- **GIVEN** 配置的 `roleLevels` 把测试组长写成 4；库里已有一条 `rolelevel.set` 把测试组长定成 3
- **WHEN** 启动服务，看设置页的“角色和等级”
- **THEN** 测试组长是 3 级（以库里的记录为准）

#### Scenario: admins 和门槛配错就不启动（H-27 ①～⑤、⑦、⑧）
- **GIVEN** 正式配置依次这样配：① 用模拟账号插件，不配 `admins`。② 配 `admins: ["V900"]`，不配 `plugin`。③ 配 `admins: ["V900"]`，`plugin` 用 O-11 那个只提供 `notify` 的测试插件。④ 用模拟账号插件，`admins: ["V900", "V900"]`。⑤ 用模拟账号插件，`admins: ["V900"]`，`join.approveFromLevel` 填 6。⑦ 选人模式：不配 `plugin`、不配 `admins`，`join.approveFromLevel` 填 0。⑧ 用模拟账号插件，`admins: ["V900", " V901"]`（⑦⑧ 2026-12-15 架构师检视补）
- **WHEN** 每种都跑 `serve` 和 `selfcheck`
- **THEN** 都拒绝，打印原因，退出码非 0，`serve` 不监听端口，不退回选人：① “接了统一账号必须配 admins（管理员的工号）”；②③ “配了 admins，却没有服务端插件提供身份……”；④ admins 里有重复的工号；⑤ join.approveFromLevel 要是 1～5 的整数；⑦ 同 ⑤，选人模式也拒绝；⑧ “admins 里第 2 个工号“ V901”前后带空格”

### Requirement: 发布包
构建 SHALL 只产出两个发布件：`capboard-server.cjs`（一个文件，内含网页、计算核心、自动化测试、输入模板、默认日历配置、演示数据 D1、建表语句、配套的 CLI 文件 `capboard.cjs`、版本信息：构建时间、构建用的 Node.js 大版本、库结构版本号）和 `capboard.cjs`（CLI；服务端带着同一份，`GET /downloads/cli` 下载）。部署的机器上只需要 Node.js 22.16.0 或更新的版本，不联网装依赖。

- 发布包另附两份配置样例 `local-prod.json`、`local-trial.json` 和示例服务端插件 `plugins/gateway-header.cjs`（原样发布），这三个不打进服务端文件（D-103）。
- 发给内网的是压缩包 `capboard-<版本>.tar.gz`，里面是上面的发布包、`docs/` 和 `SHA256SUMS`（见“发布压缩包和打包命令”，2026-12-16 加，D-169）。
- 模拟公司账号的插件 `test/plugins/mock-account.cjs` MUST NOT 进发布包：它让任何人自报工号，配进内网的正式配置就等于没有认证。为了 `verify` 第 1 步的内嵌测试也能用，构建时照示例服务端插件的做法另内嵌一份，只给测试写到临时目录再加载，不写出到发布目录（2026-12-14，D-166）。
- 只用纯 JavaScript 的依赖；`node:sqlite` 是自带模块，不打进包；esbuild 只在开发电脑上用。
- 构建只要求 Node.js 不低于 22.16.0，建议在和内网服务器同一大版本（现在是 22）上构建；打包目标是 node22.16，打出来的包在 22 和更新的大版本上都能跑；版本信息记构建用的 Node.js 大版本（D-100）。
- 编译器的文件名大小写检查打开；运行时读的文件名统一小写；路径用 `path` 模块拼；换行统一 `\n`；不调用系统命令。这几条管发布包；外网的打包命令 `npm run release` 只在开发电脑上跑，调系统的 `git`、`tar`（2026-12-16 加，D-169）。

（说明书 8.2、9.3、9.6、10.3、11.5 节、第 12 章兼容性；F-16、F-17；D-01、D-23、D-100、D-103、D-166、D-169）

#### Scenario: 只放两个文件就能跑
- **GIVEN** 一台只装了 Node.js（不低于 22.16.0）的电脑，一个新目录里放 `capboard-server.cjs`、`capboard.cjs`、`local-prod.json`、`local-trial.json`
- **WHEN** 运行 `node capboard-server.cjs verify --config local-prod.json --trial-config local-trial.json`
- **THEN** 四步通过，打印“可以更新正式实例”，过程中不联网装任何东西

#### Scenario: 模拟账号插件不在发布包里
- **WHEN** 运行 `npm run build`，看发布目录
- **THEN** 有 `capboard-server.cjs`、`capboard.cjs`、两份配置样例、`plugins/gateway-header.cjs`；没有 `mock-account.cjs`，也没有 `test/` 目录；`node capboard-server.cjs test` 照样跑 H-18～H-27

### Requirement: 备份和回退
系统 SHALL 用 `node:sqlite` 的 `backup()` 做在线备份，放到 `<数据目录>/backups/capboard-<时间>.db`：每次 verify 通过后自动一份（正式库还没有的不备份，2026-12-17 加）；升级库结构前自动一份，1.1.0 起这一份单独命名 `capboard-<时间>-升级前-库结构<N>.db`，N 是升级前的库结构版本，回退时用的就是它（2026-12-17，D-182）；`backup` 命令手动一份。恢复数据和回退程序按说明书 10.5 节的步骤；回退时保留上一版 `capboard-server.prev.cjs`。第二版回退到第一版 MUST 按这个顺序（D-125、D-151，2026-12-09 第二版）：

| 步 | 做什么 |
|---|---|
| ① | 停第二版的实例 |
| ② | 把在用的第二版库改名保全，如 `capboard-v2-<时间>.db` |
| ③ | 把留档的 `capboard-v1-<时间>.db` 改回 `capboard.db` |
| ④ | 换回第一版的服务端文件和 CLI |
| ⑤ | 启动，只读冒烟 |

- 改名时 `-wal`、`-shm` 文件跟着库文件一起改（正常停下的实例没有这两个文件）。Windows 上改名不能覆盖同名文件，每次改名前先确认目标名不存在：第 ③ 步的 `capboard.db` 已在第 ② 步改走。
- 第二版上线以后的写入不会带回第一版，回退以后要在第一版里补录；保全的第二版库留着对账。
- 回退程序只回到版本号第一段相同的上一个版本（2026-12-16 加，D-169）：同一第一段就是同一契约、同样的配置，插件和配置不用动。换回以前停实例，对 `capboard-server.prev.cjs` 跑 `selfcheck`，看第一行的版本号；第一段和新版不同的 MUST NOT 换回，停服修，或等外网的修复版本。外网不维护旧版本。
- 统一账号模式下服务端插件出故障（认不出人、登录页跳不过去）：停服修插件，或按“回退程序”换回版本号第一段相同的上一版程序，插件不用换；MUST NOT 去掉 `plugin` 退回选人，去掉了会因为配着 `admins` 拒绝启动（2026-12-14 加，D-166；2026-12-16 改，D-169，原为“同是契约第 2 版的上一版程序”）。
- 接了统一账号以后，回退程序 MUST NOT 回到 D-166 以前（契约第 1 版）的程序：旧版不认 `admins`，库里存着“管理员”的人又成了 5 级，`admins` 里的人反而不是，管理员归属会变。1.0.0 起这一条由上面“只回到第一段相同的上一个版本”管：契约第 1 版的程序都是 0.x，内网没有部署过（2026-12-14 Codex 复核改；2026-12-16 补，D-169）。
- 回看迁移以前的日子：第一版没有只读模式。拿留档库的一致性副本（留档库没有进程在用，连同 `-wal`、`-shm` 直接拷贝就一致），放进独立目录，用独立端口、不配服务端插件的配置起第一版的服务端；留档原件不动；这个实例只用来看，在上面写的不会回到任何地方（D-152）。
- 1.1.0 回退到 1.0.0（2026-12-17 加，D-182）MUST 按这个顺序：

  | 步 | 做什么 | 看到什么算对 |
  |---|---|---|
  | 1 | 停新版的实例 | — |
  | 2 | 新库改名保全：`capboard.db` 改成 `capboard-<时间>-回退前-库结构3.db`，`-wal`、`-shm` 一起改；改名前先确认目标名不存在 | 数据目录里没有 `capboard.db` |
  | 3 | 用升级前的那份恢复：`backups/capboard-<时间>-升级前-库结构2.db` 拷成 `capboard.db`，属主改成运行服务的账号。MUST NOT 用升级以后的普通备份（库结构 3，旧版打不开） | — |
  | 4 | 换回旧程序（`.prev` 换回），换以前看 `.prev` 的版本号，第一段要相同 | — |
  | 5 | 启动，只读冒烟 | 只读冒烟通过；数据是升级前那一刻的 |
  | 6 | 补录：升级以后的写入不会带回旧版。用新版程序、独立目录和端口、不配插件打开保全的新库的副本，在改动记录里看“升级到 1.1.0”那一行以后的写入，在旧版里补录 | 补录完对得上 |

- 没有升级过库结构的回退（以后只升第三段的版本），照“回退程序”，不用恢复数据。
- 按 `capboard-*.db` 清理旧备份的定时任务会连升级前的备份一起删，升级以后要留到确认不回退为止（10.5 节）。

（说明书 6.11、10.4、10.5、10.7、10.8 节；F-17、F-45、F-62；D-55、D-125、D-151、D-152、D-166、D-169、D-182）

#### Scenario: 1.1.0 回退到 1.0.0 的演练（O-15）
- **GIVEN** 用 1.0.0 的 D1 库建的演练目录（独立端口、不配插件），库结构 2
- **WHEN** 照说明书 10.8 节的演练做一遍：新版 `verify`；新版 `serve`；停了再启动；新写一条（确认 2027 年度的发布计划）；停新版，用 1.0.0 打开演练库；照回退第 2～5 步恢复，1.0.0 启动
- **THEN** 每一步都和 10.8 节“看到什么算对”一致：1.0.0 打开升级后的库拒绝启动，“数据库是新版本建的，请用新版本，或用升级前的备份恢复”；用升级前的备份恢复以后 1.0.0 启动、只读冒烟通过；原来的记录、等级都在，最大 seq 和升级前一样；升级以后的那条写入不在

#### Scenario: 手动备份
- **GIVEN** 正式实例正在运行
- **WHEN** 运行 `node capboard-server.cjs backup --config local-prod.json`
- **THEN** `./data/prod/backups/` 下多一个完整的 .db 文件，服务不停

#### Scenario: 从第二版回退到第一版
- **GIVEN** 正式实例已用 `migrate-v1` 迁移，数据目录里有留档的 `capboard-v1-<时间>.db`
- **WHEN** 在 Windows 上，先不保全第二版的库，直接把 `capboard-v1-<时间>.db` 改名成 `capboard.db`；再按①～⑤的顺序做（H-14 ③）
- **THEN** 直接改名报目标已存在，什么都没改；按顺序做：第二版的库改名 `capboard-v2-<时间>.db`，留档库改回 `capboard.db`，换回第一版的服务端和 CLI，启动，只读冒烟通过，数据版本号和迁移前一样；第二版上线以后的写入不在库里，`capboard-v2-<时间>.db` 留着对账

#### Scenario: 回看迁移以前的日子（H-14 ④）
- **GIVEN** 正式实例已用 `migrate-v1` 迁移
- **WHEN** 把留档的 `capboard-v1-<时间>.db` 连同 `-wal`、`-shm` 拷到独立目录，用独立端口、不配服务端插件的配置起第一版的服务端
- **THEN** 第一版在独立目录、独立端口起来，能看迁移以前的日子；留档原件的 SHA-256 不变；正式实例照常运行

#### Scenario: 插件出故障不能退回选人
- **GIVEN** 统一账号模式的正式实例，配着 `plugin` 和 `admins`
- **WHEN** 停实例，只去掉 `plugin`，再 `serve`
- **THEN** 拒绝启动，打印“配了 admins，却没有服务端插件提供身份……”；不退回选人

### Requirement: 日志
服务端 SHALL 写日志到 `<数据目录>/logs/capboard-YYYYMMDD.log`，每天一个，JSON Lines，保留 `log.retentionDays`（默认 90）天。记启动信息（版本、配置摘要、Node.js 版本、时区、库结构版本号，并写明 `node:sqlite` 实验特性警告是预期的；Node.js 大版本和构建时不一样时的那条提醒；配了服务端插件的，插件文件、契约版本、提供了哪几项；提供了身份的，另写 `admins` 有几个工号，不写工号本身（2026-12-14 加，D-166））、服务端插件用 `ctx.log` 写的记录、每个请求（请求编号、方法、路径、身份、状态码、耗时）、每次写入（seq、kind、对象）、每次导入（摘要）、错误（原文和调用栈，含服务端插件 `resolve`、`callback`、`send` 抛的错）；不记请求体全文、请假说明和 `plugin.options` 的值。页面和 CLI 的错误信息带请求编号。

- 服务端插件的 `callback` 抛错：`error` 记录 MUST 带插件抛的原文和调用栈，不只是服务端包的那一层；`resolve`、`send` 抛错，`identity-error`、`notification-error` 记录也 MUST 带调用栈（2026-12-08 补）。

（说明书 10.6、11.5 节；F-17；D-33、D-100、D-103、D-166；R-14）

#### Scenario: 按请求编号查错
- **WHEN** 一个请求在服务端出错
- **THEN** 返回 500，信息里带请求编号；日志里能按这个编号查到错误原文和调用栈

### Requirement: 内网二次开发的对接点
外网交付 SHALL 让内网二次开发做成插拔式：内网写的代码不碰外网的任何文件；外网每发一版，内网只换服务端文件，不用合并、不用在内网构建（D-103）。外网版本化发布，内网插件与部署工程：内网只用发布件（见“发布压缩包和打包命令”），不拿外网源码改，只写服务端插件和部署工程（2026-12-16 加，D-169）。

- 对内网的接口只有这几样（2026-12-16，D-169）：服务端插件契约（`apiVersion`）；配置文件各项（说明书 10.2 节）；命令行，服务端 `capboard-server.cjs` 和 CLI `capboard.cjs` 的命令、选项、退出码（8.3 节）；`/api/v1` 接口（8.1、8.2 节）；输入模板；数据目录只通过服务端的命令（如 `backup`）和 10.5 节的恢复步骤碰。其余都不算，包括源码、内部模块、库表结构。版本号按对它们的影响升（见“版本号和兼容”）。
- 内网自己的工程只放：服务端插件和它自己的测试；正式、体验配置的样例（密钥不进仓库）；systemd、网关配置；备份、升级脚本；一个写明现在用的版本号和压缩包 SHA-256 的文件。不放 capboard 源码，不放发布包里的文件（要留档的，只按版本号放压缩包本身，不解开改）（2026-12-16，D-169）。
- 内网要新能力的，提给外网（经用户），外网发新版本；插件契约做不到的，作为契约新加的一项（第二段升级）。内网找到外网的毛病，报给外网，急的先按“备份和回退”回到第一段相同的上一个版本，不在内网改发布件（2026-12-16，D-169）。
- 部署只改配置和运维：监听地址和端口、数据目录、启动命令（`serve --config`）、CLI 地址都来自配置。
- 网页只用相对地址，挂在网关的任何子路径下都能用（见 web-shell 的“页面清单”）；CLI 本来就支持带子路径的地址（`--server https://网关/capboard`）。
- 要写代码的只有统一账号，外加可选的通知渠道，写在一个服务端插件文件里：CommonJS 的 `.cjs` 文件，配置 `plugin.file` 指向它，`plugin.options` 原样交给它，服务端启动时加载；只用 Node.js 自带的能力（`fetch`、`node:crypto` 等）就够写。只有正式实例能配（见“配置和两个实例”）。没有别的选身份、存储、通知实现的配置项，统一由 `plugin` 决定；存储不开放替换（见 data-store-and-audit）。
- 契约第 2 版（2026-12-14 改，D-166；原为第 1 版）：导出 `apiVersion: 2`（必需）、`identity(options, ctx)`、`notify(options, ctx)`（都可选）；`options` 是配置里的 `plugin.options`，`ctx.log(event, detail)` 写进工具日志。身份见 identity-and-permissions，通知见 change-impact-and-notification。契约要改时 `apiVersion` 加 1，版本号第一段跟着加 1（2026-12-16 加，D-169），发布说明写明。第 2 版只改了身份：`resolve(request)` 只返回公司账号 `{ empNo, name? }`，`callback(request, response)` 去掉 `people`；第 1 版的插件启动时拒绝，报“apiVersion 是 1，这一版要求 2”。以后多给信息（如部门）只加可选字段。契约第 2 版从 1.0.0 起算稳定接口（D-169）。
- 校验：`serve` 启动、`selfcheck`、`verify` 第 2 步按正式配置加载服务端插件并检查：文件找得到；加载不报错；`apiVersion` 是 2；有 `identity`、`notify` 的都是函数；调用它们不抛错（插件自己校验 `options` 缺项就在这里报）；返回的对象身份有 `resolve`、`loginMode`，通知有 `send`。任何一项不过：`serve` 拒绝启动，`selfcheck`、`verify` 不过；都打印“服务端插件 <文件> 不能用：<原因>”，退出码非 0。MUST NOT 悄悄退回选人：退回去等于谁都能冒充任何人。提供了身份的，还要配了 `admins`；配了 `admins` 的，要有插件提供身份（见“配置和两个实例”，D-166）。
- 插件只认人（D-166）：只回答“这个请求是谁”（工号、可能有的姓名）；按工号找人、加入、审批、管理员、通知、导入都由外网版本做，内网不写。
- 文件归属：`capboard-server.cjs`、`capboard.cjs`、示例服务端插件、压缩包里的其余文件和外网的源码归外网，升级时整个替换；正式、体验两份配置，`plugins/` 目录里内网写的服务端插件，数据目录归内网，升级时不动。升级按说明书 10.4 节，只换服务端文件（2026-12-16 改，D-169；原为“示例服务端插件和源码仓里的全部文件归外网”）。
- 示例服务端插件 `plugins/gateway-header.cjs`：放在仓库根目录的 `plugins/`，发布包附带，不打进服务端文件。按 `options.header`（如 `x-emp-no`）读网关放进请求头的工号，返回 `{ empNo }`，请求头没有或是空的返回 `undefined`；可选的 `options.nameHeader`（如 `x-emp-name`）读网关放进请求头的姓名，按 `decodeURIComponent` 解，一起返回 `{ empNo, name }`，没配、没有这个请求头、解不开的不给 `name`，解不开的记一条日志（2026-12-14 改，D-166；原为“只按工号在名单里找人”）；`loginMode` 返回 `{ kind: 'redirect', url: options.loginUrl }`；没有 `callback`；`send` 只用 `ctx.log` 记一条；`options.header`、`options.loginUrl` 缺了在启动时报错。用网关请求头时，服务端端口只能让网关访问（绑 `127.0.0.1` 或用防火墙限制），否则谁都能伪造请求头。
- 模拟公司账号的插件 `test/plugins/mock-account.cjs`（2026-12-14，D-166）：契约第 2 版，外网自测统一账号模式用。先看请求头 `x-mock-emp-no`、`x-mock-name`（姓名按 `decodeURIComponent` 解），没有就看它自己设的 Cookie，都没有返回 `undefined`；不带姓名就不给 `name`。`loginMode` 返回 `{ kind: 'redirect', url: 'api/v1/auth/callback' }`；`callback` 不带参数时给一张填工号、姓名的小表单，带了参数就设 Cookie、302 跳回首页，表单上能清掉 Cookie，清掉以后同样跳回首页；跳回首页的 `Location` 写 `../../../`（从 `/api/v1/auth/callback` 往上三级，网关子路径下也对），不写 `./`（2026-12-14 Codex 复核补）；`send` 把收到的通知记下来。放测试目录，不进发布包（见“发布包”）。

（说明书 8.1、10.1～10.4、10.7 节、第 11 章；F-17；D-44、D-77、D-103、D-166、D-169）

#### Scenario: 换监听地址
- **WHEN** 把体验配置的 `server.host` 改成本机的另一个地址再启动
- **THEN** 服务在新地址上监听，`capboard version --server <新地址>` 能连上，`verify` 通过

#### Scenario: 服务端插件不能用就不启动（O-10）
- **WHEN** 依次：正式配置的 `plugin.file` 指向不存在的文件；指向一个 `apiVersion` 写成 1 的插件；用示例服务端插件，`options` 里不给 `header`；体验配置配了 `plugin`。每种都跑 `serve` 和 `selfcheck`。正式配置的几种都配了 `admins`（2026-12-14 改，D-166；原为“`apiVersion` 写成 2”，不配 `admins`）
- **THEN** 每种都拒绝，打印原因，退出码非 0；`serve` 不监听端口，不退回选人。前三种打印“服务端插件 <文件> 不能用：<原因>”，原因依次是找不到文件、apiVersion 是 1（这一版要求 2）、options.header 没填；第四种打印“体验实例不能配置 plugin”

#### Scenario: 配了示例服务端插件的自检
- **GIVEN** 正式配置配了 O-09 的 `plugin`（示例服务端插件，`options` 有 `header`、`loginUrl`）和 `admins: ["V001"]`
- **WHEN** 运行 `node capboard-server.cjs selfcheck --config <正式配置>`，再调 `GET /health`
- **THEN** 自检通过，第一行是版本（见“自检”），下一行“服务端插件：<插件文件的绝对路径>，契约版本 2，身份：有，通知：有”，再下一行“管理员（admins）：1 个”（2026-12-14 改，D-166；原为契约版本 1，没有管理员一行。2026-12-16 改，D-169；原为“先打印一行服务端插件”）；`/health` 带同样的插件文件、契约版本、提供的几项和 `admins` 的个数，不带 `plugin.options` 的值，也不带工号

#### Scenario: 示例插件带姓名请求头（H-28）
- **GIVEN** 正式配置同 O-09，`options` 另加 `"nameHeader": "x-emp-name"`；库里是第二版 D1，开发经理乙的工号填 V001
- **WHEN** ① 带 `x-emp-no: V500`、`x-emp-name: %E5%BC%80%E5%8F%91%E4%B8%81` 调 `GET /session`，再加入选“开发”。② 只带 `x-emp-no: V501` 调 `GET /session`，加入选“开发”不填姓名；再填姓名“开发戊”。③ 带 `x-emp-no: V502`、`x-emp-name: %E5%BC` 调 `GET /session`
- **THEN** ① `account` 是 `{ "empNo": "V500", "name": "开发丁" }`，`person` 是 null；加入成功，名单里加开发丁（人员 id V500）。② `account` 是 `{ "empNo": "V501" }`；不填姓名 422，“公司账号没有给出姓名，请填写姓名”；填了成功，名单里加开发戊。③ 解不开，当没给姓名，`account` 是 `{ "empNo": "V502" }`，日志记一条

### Requirement: 版本号和兼容
程序版本号 SHALL 是三段 `主.次.修`，取 `package.json`，按对内网的接口（见“内网二次开发的对接点”）有没有影响来升：只修毛病、接口不变升第三段；加功能、契约和配置只加不改、库结构自动升级的升第二段；对内网的接口有不兼容的改动（契约 `apiVersion` 加 1、配置有新的必填项或改了含义、接口去掉或改了、要手工跑迁移）升第一段。升高一段，后面的段归 0。首个正式发布是 1.0.0，契约第 2 版从这一版起算稳定接口；以前的 0.x 不算发布。

- 版本号在三处看得到：`GET /api/v1/version` 的 `version`；服务端 `selfcheck` 的第一行（见“自检”）；CLI `capboard version`。构建时间照旧，在 `/version` 的 `builtAt`。
- CLI 和服务端的版本号第一段相同就兼容，CLI MUST 按 `/version` 的 `version` 判断，服务端不再另给 CLI 的版本范围（`/version` 去掉 `cliVersion`，见 http-api）。两边任何一个不是三段数字（如 `1.0`、`1.0.0-rc1`、空的、没有这个字段）都算不兼容。
- 比较是一个纯函数：输入 CLI 和服务端的版本号，输出兼容或不兼容。
- 外网不维护旧版本，修复都放进新版本；回退见“备份和回退”。每发一版，在《发布说明》（`docs/输出/发布说明.md`）加一节：日期、版本号、契约版本、库结构版本、内网要做什么、改了什么、已知问题。

（说明书 8.1、8.3、10.7 节、第 11 章开头、第 12 章兼容性；F-16、F-17；D-169）

#### Scenario: 版本比较的单元测试（O-01）
- **WHEN** 用比较的纯函数依次算（CLI，服务端）：（1.0.0，1.0.0）；（1.0.0，1.2.3）；（1.9.9，1.0.0）；（1.0.0，2.0.0）；（2.0.0，1.9.9）；（1.0.0，1.0）；（1.0.0，1.0.0-rc1）；（1.0.0，空）
- **THEN** 依次是：兼容；兼容；兼容；不兼容；不兼容；不兼容；不兼容；不兼容

#### Scenario: 三处的版本号一样（O-06 ②）
- **GIVEN** 构建好的服务端文件和 CLI，`package.json` 的版本号是 1.0.0
- **WHEN** 跑服务端 `selfcheck`，起服务调 `GET /version`，跑 `capboard version`
- **THEN** `selfcheck` 第一行“capboard 1.0.0，构建于 <构建时间>”；`/version` 的 `version` 是 1.0.0，`builtAt` 和第一行的构建时间一样，没有 `cliVersion`；`capboard version` 打印“CLI 1.0.0，服务端 1.0.0（<地址>，<实例类型>），兼容”

### Requirement: 发布压缩包和打包命令
外网每次发布 SHALL 用 `npm run release`（`scripts/release.mjs`）在开发电脑上打一个压缩包 `release/capboard-<版本>.tar.gz`，版本号取 `package.json`。解开是一个目录 `capboard-<版本>/`：发布包（`capboard-server.cjs`、`capboard.cjs`、`plugins/gateway-header.cjs`、`local-prod.json`、`local-trial.json`）；`docs/`，是 `git ls-files docs` 列出的文件，目录结构不变，内容取当前提交里的（不从工作区拷，和 `core.autocrlf` 无关）；`SHA256SUMS`。

- `SHA256SUMS`：压缩包里除它自己以外的每个文件一行：SHA-256（小写十六进制）、两个空格、相对 `capboard-<版本>/` 的路径（用 `/` 分隔），按路径排序，`\n` 换行，UTF-8。Linux 上在解开的目录里 `sha256sum -c SHA256SUMS` 每行都是 OK。
- 打包命令依次：① 版本号不是三段数字的拒绝；② 工作区不干净（`git status --porcelain` 有输出：没提交的改动、没加进库的文件）拒绝；③ 《发布说明》里没有标题是 `## <版本>` 的一节，或这一节里还有“发布时填”，拒绝；④ 删掉 `release/` 里这个版本的旧目录和旧压缩包；⑤ 构建到 `release/capboard-<版本>/`；⑥ 拷 `docs/`；⑦ 写 `SHA256SUMS`；⑧ 在 `release/` 里用相对路径调系统的 `tar -czf` 打包；⑨ 打印压缩包的路径、它的 SHA-256 和当前提交号。拒绝时 MUST 说清原因、退出码非 0，不写任何文件。
- 只用 Node.js 自带的模块和系统的 `git`、`tar`，不加依赖。`release/` 加进 `.gitignore`。
- 推送、打 tag `v<版本>`、在 GitHub 上建 Release 挂压缩包、贴 SHA-256，都由用户手工做。

（说明书 9.3、10.3、10.7 节；F-17；D-169）

#### Scenario: 工作区不干净就拒绝
- **GIVEN** 工作区有一个没提交的改动
- **WHEN** 跑 `npm run release`
- **THEN** 拒绝，说清工作区不干净，退出码非 0；`release/` 里没有新文件

#### Scenario: 发布说明没写这一版就拒绝
- **GIVEN** 工作区干净；《发布说明》里没有这个版本的一节，或这一节的日期还写着“发布时填”
- **WHEN** 跑 `npm run release`
- **THEN** 拒绝，说清缺的是哪一版的一节或哪一节还没填，退出码非 0；`release/` 里没有新文件

#### Scenario: 打出来的包能核对、能跑
- **GIVEN** 工作区干净，《发布说明》有这一版的一节且已填好
- **WHEN** 跑 `npm run release`，把压缩包解到一个新目录，在 `capboard-<版本>/` 里核对 `SHA256SUMS`，再跑 `node capboard-server.cjs verify --config local-prod.json --trial-config local-trial.json`
- **THEN** 打印的 SHA-256 和压缩包的一样；`docs/` 的文件清单和 `git ls-files docs` 一样，中文文件名正常；`SHA256SUMS` 每一行都对；`verify` 四步通过；`release/` 不出现在 `git status` 里

### Requirement: 存量实例升级到 1.1.0
从 1.0.0 升级到 1.1.0 SHALL 只升版本号第二段：插件契约不变（还是第 2 版）、配置只加不改且没有新的必填项、`/api/v1` 只加不改、库结构启动时自动升级、第一段相同的 CLI 照样能用；升级照 10.4 节（`verify` → 停实例 → 换文件 → 启动 → 只读冒烟）（说明书 10.8 节，D-182）。

存量实例升级以后：

- 日历全部“未确认”，数不变，升级前后算出的还剩、超载一样（D-173）。
- 老记录照样能看：改动记录按重放写改前改后；日历的老记录写“没指定 → {值}”，不倒推当时的默认值（D-178）。
- 待纳入按加入记录认出来，只补待办，MUST NOT 补发通知（D-176）。
- 库里存着的看板不认识的角色值只读标出，不删（D-172）。
- MUST NOT 补发任何老通知；通知表的条数不变。
- 准备清单的副标题加一句“这个看板是从 1.0.0 升级来的：日历都标成未确认，数和升级前一样。”（D-175）。

（说明书 5.24、5.26、7.21、7.22、10.8 节；F-62；D-172、D-173、D-175、D-176、D-178、D-182）

#### Scenario: 存量数据升级以后（O-16）
- **GIVEN** 1.0.0 的库：有日历覆盖值、一个自己加入还不占池的人、一个存着“排期员”角色的人、几条已读和未读的通知
- **WHEN** 升级到 1.1.0
- **THEN** 日历两组都“未确认”，数不变；改动记录里老记录能看，有一行“{日子} 升级到 1.1.0”；补出一条待纳入，不发通知；“排期员”只读标出；通知表的条数不变

