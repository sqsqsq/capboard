## MODIFIED Requirements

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

### Requirement: 自检
自检 SHALL 按正式配置检查：`node:sqlite` 能加载；数据库能打开（不存在就建）、库结构版本号和程序一致、`PRAGMA quick_check` 通过、能写（开一个写事务再回滚，不留数据）；录入记录的 seq 连续；数据目录和 `backups/` 能写；北京时间的今天和系统日期一致；Node.js 不低于 22.16.0，大版本和构建时不一样给提醒（原文见“服务端包自带的命令”），不算不过；磁盘剩余空间；日历配置的范围离今天不到 90 天时给警告；配了 `plugin` 的，加载服务端插件并检查（见“内网二次开发的对接点”，D-103），不过就算自检不过；`admins`、`join.approveFromLevel` 按“配置和两个实例”检查，不过就算自检不过（2026-12-14 加，D-166）。不过时说清哪一项、实际值、期望值、怎么改。`GET /health` 返回同样的检查结果，含这条提醒；配了服务端插件的，写上插件文件、契约版本、提供了哪几项（身份、通知），不写 `plugin.options` 的值。插件提供了身份的，`selfcheck` 在插件那一行下面再打印一行“管理员（admins）：N 个”，`/health` 写 `admins` 的个数，都 MUST NOT 写工号本身（2026-12-14 加，D-166）。

- 服务端 `selfcheck` 的第一行 MUST 是程序版本：`capboard <版本>，构建于 <构建时间>`，版本号同 `/version` 的 `version`，构建时间原样取 `/version` 的 `builtAt`；没有构建时间的（源码直接跑）只打 `capboard <版本>`。这一行在加载服务端插件、打开数据库以前打印，插件不能用、库打不开时也先打出来。`verify` 第 2 步用同一个自检，同样先打这一行（2026-12-16 加，D-169）。

（说明书 10.3 节、10.4 节第 2 步、8.2、8.3、10.5、10.7、11.5 节；F-16、F-17；D-45、D-100、D-103、D-166、D-169）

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
`verify` SHALL 依次做四步，任何一步不过就停下、打印原因、退出码非 0：① 在这台机器的 Node.js 上跑文件里内嵌的全部自动化测试（第 13 章的计算、导入、权限、接口用例）；② 按正式配置自检（第一行打印程序版本，见“自检”；Node.js 大版本和构建时不一样的提醒照样打出来，不影响通过；配了服务端插件的照样加载并检查，不过就停，D-103）；③ 用体验配置的端口和固定的今天（2027-03-04）启动一个临时实例，数据库用 `:memory:`，灌入演示数据 D1，等 `/health` 正常（体验配置自己的数据目录不动，所以能反复跑）；④ 对临时实例跑冒烟清单（含写），跑完停掉。通过以后打印“可以更新正式实例”，并自动备份正式实例的数据库。换了 Node.js 大版本能不能用，就由第 1 步和第 3、4 步判断，不看版本号（D-100）。

（说明书 10.4 节；F-17；D-44、D-55、D-100、D-103、D-169）

#### Scenario: 测试失败就停（O-05）
- **WHEN** 故意放一个会失败的测试，跑 `verify`
- **THEN** 停在第 1 步，不启动体验实例，列出失败的用例名、期望值、实际值

#### Scenario: 更新和回退（O-06）
- **WHEN** 正常跑 `verify`，再按 10.4 节更新正式实例，然后按 10.5 节回退。② 更新以后对新的服务端文件跑 `selfcheck`、调 `GET /version`、跑 `capboard version`；回退以前对 `capboard-server.prev.cjs` 跑 `selfcheck`
- **THEN** 四步通过；`backups/` 下有 `capboard-<时间>.db`；更新后只读冒烟通过；回退后只读冒烟通过。② `selfcheck` 第一行是“capboard <版本>，构建于 <构建时间>”，版本号和构建时间同 `/version` 的 `version`、`builtAt`，`capboard version` 打印的服务端版本也是它；`verify` 第 2 步也先打这一行；`.prev` 的第一行版本号第一段和新版相同，可以回退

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
系统 SHALL 用 `node:sqlite` 的 `backup()` 做在线备份，放到 `<数据目录>/backups/capboard-<时间>.db`：每次 verify 通过后自动一份；升级库结构前自动一份；`backup` 命令手动一份。恢复数据和回退程序按说明书 10.5 节的步骤；回退时保留上一版 `capboard-server.prev.cjs`。第二版回退到第一版 MUST 按这个顺序（D-125、D-151，2026-12-09 第二版）：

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

（说明书 6.11、10.4、10.5、10.7 节；F-17、F-45；D-55、D-125、D-151、D-152、D-166、D-169）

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

## ADDED Requirements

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
