## MODIFIED Requirements

### Requirement: 自检
自检 SHALL 按正式配置检查：`node:sqlite` 能加载；数据库能打开（不存在就建）、库结构版本号和程序一致、`PRAGMA quick_check` 通过、能写（开一个写事务再回滚，不留数据）；录入记录的 seq 连续；数据目录和 `backups/` 能写；北京时间的今天和系统日期一致；Node.js 不低于 22.16.0，大版本和构建时不一样给提醒（原文见“服务端包自带的命令”），不算不过；磁盘剩余空间；日历配置的范围离今天不到 90 天时给警告；配了 `plugin` 的，加载服务端插件并检查（见“内网二次开发的对接点”，D-103），不过就算自检不过；`admins`、`join.approveFromLevel` 按“配置和两个实例”检查，不过就算自检不过（2026-12-14 加，D-166）。不过时说清哪一项、实际值、期望值、怎么改。`GET /health` 返回同样的检查结果，含这条提醒；配了服务端插件的，写上插件文件、契约版本、提供了哪几项（身份、通知），不写 `plugin.options` 的值。插件提供了身份的，`selfcheck` 在插件那一行下面再打印一行“管理员（admins）：N 个”，`/health` 写 `admins` 的个数，都 MUST NOT 写工号本身（2026-12-14 加，D-166）。

（说明书 10.3 节、10.4 节第 2 步、8.2、8.3、11.5 节；F-16、F-17；D-45、D-100、D-103、D-166）

#### Scenario: 数据库只读（O-03）
- **GIVEN** 停掉服务，把本机模拟部署的 `capboard.db` 设成只读
- **WHEN** 运行 `node capboard-server.cjs selfcheck --config local-prod.json`
- **THEN** 输出“数据库不能写：./data/prod/capboard.db 只读。请检查数据目录的权限”，退出码 2

#### Scenario: 统一账号模式的自检（H-27 ⑥）
- **GIVEN** 正式配置用模拟公司账号的插件（提供身份和通知），`admins` 是 `["V900"]`，`join.approveFromLevel` 不配
- **WHEN** 运行 `selfcheck`
- **THEN** 通过，打印“服务端插件：……，契约版本 2，身份：有，通知：有”和“管理员（admins）：1 个”，不打印工号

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
- 模拟公司账号的插件 `test/plugins/mock-account.cjs` MUST NOT 进发布包：它让任何人自报工号，配进内网的正式配置就等于没有认证。为了 `verify` 第 1 步的内嵌测试也能用，构建时照示例服务端插件的做法另内嵌一份，只给测试写到临时目录再加载，不写出到发布目录（2026-12-14，D-166）。
- 只用纯 JavaScript 的依赖；`node:sqlite` 是自带模块，不打进包；esbuild 只在开发电脑上用。
- 构建只要求 Node.js 不低于 22.16.0，建议在和内网服务器同一大版本（现在是 22）上构建；打包目标是 node22.16，打出来的包在 22 和更新的大版本上都能跑；版本信息记构建用的 Node.js 大版本（D-100）。
- 编译器的文件名大小写检查打开；运行时读的文件名统一小写；路径用 `path` 模块拼；换行统一 `\n`；不调用系统命令。

（说明书 8.2、9.3、9.6、10.3、11.5 节、第 12 章兼容性；F-16、F-17；D-01、D-23、D-100、D-103、D-166）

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
- 统一账号模式下服务端插件出故障（认不出人、登录页跳不过去）：停服修插件，或按“回退程序”换回同是契约第 2 版的上一版程序，插件不用换；MUST NOT 去掉 `plugin` 退回选人，去掉了会因为配着 `admins` 拒绝启动（2026-12-14 加，D-166）。
- 接了统一账号以后，回退程序 MUST NOT 回到 D-166 以前（契约第 1 版）的程序：旧版不认 `admins`，库里存着“管理员”的人又成了 5 级，`admins` 里的人反而不是，管理员归属会变。新版有问题就停服修，或换回同是契约第 2 版的上一版程序（2026-12-14 Codex 复核改；原为“换回上一版程序和上一版插件（上一版程序要的契约版本可能不一样）”）。
- 回看迁移以前的日子：第一版没有只读模式。拿留档库的一致性副本（留档库没有进程在用，连同 `-wal`、`-shm` 直接拷贝就一致），放进独立目录，用独立端口、不配服务端插件的配置起第一版的服务端；留档原件不动；这个实例只用来看，在上面写的不会回到任何地方（D-152）。

（说明书 6.11、10.4、10.5 节；F-17、F-45；D-55、D-125、D-151、D-152、D-166）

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
外网交付 SHALL 让内网二次开发做成插拔式：内网写的代码不碰外网的任何文件；外网每发一版，内网只换服务端文件，不用合并、不用在内网构建（D-103）。

- 部署只改配置和运维：监听地址和端口、数据目录、启动命令（`serve --config`）、CLI 地址都来自配置。
- 网页只用相对地址，挂在网关的任何子路径下都能用（见 web-shell 的“页面清单”）；CLI 本来就支持带子路径的地址（`--server https://网关/capboard`）。
- 要写代码的只有统一账号，外加可选的通知渠道，写在一个服务端插件文件里：CommonJS 的 `.cjs` 文件，配置 `plugin.file` 指向它，`plugin.options` 原样交给它，服务端启动时加载；只用 Node.js 自带的能力（`fetch`、`node:crypto` 等）就够写。只有正式实例能配（见“配置和两个实例”）。没有别的选身份、存储、通知实现的配置项，统一由 `plugin` 决定；存储不开放替换（见 data-store-and-audit）。
- 契约第 2 版（2026-12-14 改，D-166；原为第 1 版）：导出 `apiVersion: 2`（必需）、`identity(options, ctx)`、`notify(options, ctx)`（都可选）；`options` 是配置里的 `plugin.options`，`ctx.log(event, detail)` 写进工具日志。身份见 identity-and-permissions，通知见 change-impact-and-notification。契约要改时 `apiVersion` 加 1，发布说明写明。第 2 版只改了身份：`resolve(request)` 只返回公司账号 `{ empNo, name? }`，`callback(request, response)` 去掉 `people`；第 1 版的插件启动时拒绝，报“apiVersion 是 1，这一版要求 2”。以后多给信息（如部门）只加可选字段。
- 校验：`serve` 启动、`selfcheck`、`verify` 第 2 步按正式配置加载服务端插件并检查：文件找得到；加载不报错；`apiVersion` 是 2；有 `identity`、`notify` 的都是函数；调用它们不抛错（插件自己校验 `options` 缺项就在这里报）；返回的对象身份有 `resolve`、`loginMode`，通知有 `send`。任何一项不过：`serve` 拒绝启动，`selfcheck`、`verify` 不过；都打印“服务端插件 <文件> 不能用：<原因>”，退出码非 0。MUST NOT 悄悄退回选人：退回去等于谁都能冒充任何人。提供了身份的，还要配了 `admins`；配了 `admins` 的，要有插件提供身份（见“配置和两个实例”，D-166）。
- 插件只认人（D-166）：只回答“这个请求是谁”（工号、可能有的姓名）；按工号找人、加入、审批、管理员、通知、导入都由外网版本做，内网不写。
- 文件归属：`capboard-server.cjs`、`capboard.cjs`、示例服务端插件和源码仓里的全部文件归外网，升级时整个替换；正式、体验两份配置，`plugins/` 目录里内网写的服务端插件，数据目录归内网，升级时不动。升级按说明书 10.4 节，只换服务端文件。
- 示例服务端插件 `plugins/gateway-header.cjs`：放在仓库根目录的 `plugins/`，发布包附带，不打进服务端文件。按 `options.header`（如 `x-emp-no`）读网关放进请求头的工号，返回 `{ empNo }`，请求头没有或是空的返回 `undefined`；可选的 `options.nameHeader`（如 `x-emp-name`）读网关放进请求头的姓名，按 `decodeURIComponent` 解，一起返回 `{ empNo, name }`，没配、没有这个请求头、解不开的不给 `name`，解不开的记一条日志（2026-12-14 改，D-166；原为“只按工号在名单里找人”）；`loginMode` 返回 `{ kind: 'redirect', url: options.loginUrl }`；没有 `callback`；`send` 只用 `ctx.log` 记一条；`options.header`、`options.loginUrl` 缺了在启动时报错。用网关请求头时，服务端端口只能让网关访问（绑 `127.0.0.1` 或用防火墙限制），否则谁都能伪造请求头。
- 模拟公司账号的插件 `test/plugins/mock-account.cjs`（2026-12-14，D-166）：契约第 2 版，外网自测统一账号模式用。先看请求头 `x-mock-emp-no`、`x-mock-name`（姓名按 `decodeURIComponent` 解），没有就看它自己设的 Cookie，都没有返回 `undefined`；不带姓名就不给 `name`。`loginMode` 返回 `{ kind: 'redirect', url: 'api/v1/auth/callback' }`；`callback` 不带参数时给一张填工号、姓名的小表单，带了参数就设 Cookie、302 跳回首页，表单上能清掉 Cookie，清掉以后同样跳回首页；跳回首页的 `Location` 写 `../../../`（从 `/api/v1/auth/callback` 往上三级，网关子路径下也对），不写 `./`（2026-12-14 Codex 复核补）；`send` 把收到的通知记下来。放测试目录，不进发布包（见“发布包”）。

（说明书 8.1、10.1～10.4、第 11 章；F-17；D-44、D-77、D-103、D-166）

#### Scenario: 换监听地址
- **WHEN** 把体验配置的 `server.host` 改成本机的另一个地址再启动
- **THEN** 服务在新地址上监听，`capboard version --server <新地址>` 能连上，`verify` 通过

#### Scenario: 服务端插件不能用就不启动（O-10）
- **WHEN** 依次：正式配置的 `plugin.file` 指向不存在的文件；指向一个 `apiVersion` 写成 1 的插件；用示例服务端插件，`options` 里不给 `header`；体验配置配了 `plugin`。每种都跑 `serve` 和 `selfcheck`。正式配置的几种都配了 `admins`（2026-12-14 改，D-166；原为“`apiVersion` 写成 2”，不配 `admins`）
- **THEN** 每种都拒绝，打印原因，退出码非 0；`serve` 不监听端口，不退回选人。前三种打印“服务端插件 <文件> 不能用：<原因>”，原因依次是找不到文件、apiVersion 是 1（这一版要求 2）、options.header 没填；第四种打印“体验实例不能配置 plugin”

#### Scenario: 配了示例服务端插件的自检
- **GIVEN** 正式配置配了 O-09 的 `plugin`（示例服务端插件，`options` 有 `header`、`loginUrl`）和 `admins: ["V001"]`
- **WHEN** 运行 `node capboard-server.cjs selfcheck --config <正式配置>`，再调 `GET /health`
- **THEN** 自检通过，先打印一行“服务端插件：<插件文件的绝对路径>，契约版本 2，身份：有，通知：有”，下一行“管理员（admins）：1 个”（2026-12-14 改，D-166；原为契约版本 1，没有管理员一行）；`/health` 带同样的插件文件、契约版本、提供的几项和 `admins` 的个数，不带 `plugin.options` 的值，也不带工号

#### Scenario: 示例插件带姓名请求头（H-28）
- **GIVEN** 正式配置同 O-09，`options` 另加 `"nameHeader": "x-emp-name"`；库里是第二版 D1，开发经理乙的工号填 V001
- **WHEN** ① 带 `x-emp-no: V500`、`x-emp-name: %E5%BC%80%E5%8F%91%E4%B8%81` 调 `GET /session`，再加入选“开发”。② 只带 `x-emp-no: V501` 调 `GET /session`，加入选“开发”不填姓名；再填姓名“开发戊”。③ 带 `x-emp-no: V502`、`x-emp-name: %E5%BC` 调 `GET /session`
- **THEN** ① `account` 是 `{ "empNo": "V500", "name": "开发丁" }`，`person` 是 null；加入成功，名单里加开发丁（人员 id V500）。② `account` 是 `{ "empNo": "V501" }`；不填姓名 422，“公司账号没有给出姓名，请填写姓名”；填了成功，名单里加开发戊。③ 解不开，当没给姓名，`account` 是 `{ "empNo": "V502" }`，日志记一条
