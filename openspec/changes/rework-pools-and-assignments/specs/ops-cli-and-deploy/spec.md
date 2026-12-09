## MODIFIED Requirements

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
服务端单文件 SHALL 自带七条命令，在部署的机器上直接运行、不经过 HTTP：`serve --config <文件>`（启动服务；数据库不存在就建库；库结构比程序旧就先备份再升级，第一版的库除外；配了服务端插件的先加载并检查，不能用就拒绝启动，D-103）；`selfcheck --config <文件>`；`test`；`verify --config <正式配置> --trial-config <体验配置>`；`backup --config <文件>`；`reset-demo --config <文件>`；第二版加 `migrate-v1 --config <文件>`（把第一版的库转成第二版的新库，见 v1-migration）。服务收到普通的结束信号时关库再退出（2026-12-09 第二版）。

- 带 `--config` 的命令不写它时读服务端文件所在目录的 `capboard.config.json`。
- `serve` 遇到第一版的库（`schema_version` 是 1）拒绝启动，提示“这是第一版的库，请先跑 migrate-v1”（D-125）。`verify` 第 2 步自检遇到第一版的库 MUST 报同一句提示，退出码非 0，不报成别的错（D-151）。
- `migrate-v1` 先在正式库的副本上演练：用第一版的 `backup` 取一致性备份，拷到另一个目录改名 `capboard.db`，配置指向那个目录再跑；演练不碰正式实例的库（说明书 6.11 节，D-151）。
- `reset-demo` 只能用在配置了 `demo` 的实例上：先备份，再清空库，以“初始导入”身份重新导入内置的 D1，并写 D1 的补充记录（13.2 节）；正式实例运行它就拒绝，“reset-demo 只能用于配置了 demo 的体验实例”，不动数据。要先停体验实例的服务再跑；服务开着时运行就拒绝，提示“请先停掉体验实例的服务”（D-71）。
- 同一个数据目录只能起一个服务：服务开着时，数据目录里有锁文件 `capboard.pid`，写着进程号，正常退出时删掉。同一个数据目录再起一个服务 MUST 拒绝，提示按配置的 `instance`（没写的按正式）：“请先停掉正式实例的服务”“请先停掉体验实例的服务”（2026-12-08 补）。
- 锁文件里的进程号已经不在，或者正好就是自己的进程号，SHALL 当成上次没删掉的锁：删掉，照常启动（2026-12-08 补）。
- 每条命令启动时先查 Node.js 版本（D-100）：低于 22.16.0 就拒绝，打印“需要 Node.js 22.16.0 或更新的版本，当前是 {版本}”，退出码非 0；不设上限；大版本和构建时不一样照常运行，给一条提醒，不算不过：“提醒：当前 Node.js {当前版本}，发布包是用 Node.js {构建大版本} 构建的。换了大版本，先在这台机器上跑一遍 verify，通过了再用。”`serve` 在“已启动”那行之前打印这条提醒，并写进启动日志。
- 版本检查是纯函数：输入当前版本和构建大版本，输出拒绝（带原因）、通过、通过带提醒三种之一。

（说明书 6.8、6.11、8.3、9.4、10.1、10.3、10.4、11.1、11.5 节；F-17、F-45；D-42、D-71、D-100、D-103、D-125、D-151）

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
- **THEN** 打印“已启动：正式 http://127.0.0.1:8360”，自动建库（`schema_version` 2）

#### Scenario: 第一版的库要先迁移
- **GIVEN** 正式实例的数据目录里是第一版的 `capboard.db`
- **WHEN** 用第二版的服务端文件运行 `serve`
- **THEN** 拒绝启动，提示“这是第一版的库，请先跑 migrate-v1”；库不动

#### Scenario: 先在副本上演练（H-14 ①②）
- **GIVEN** 本机模拟部署上一套在用的第一版（第一版的服务端和 CLI，正式实例开着，库里有第一版的数据），不是空的第二版
- **WHEN** ① 用第一版的 `backup` 取备份，拷到演练目录、改名 `capboard.db`；对演练配置先跑第二版的 `verify`，再跑 `migrate-v1`，再跑 `verify`。② 停写、最终备份、换上第二版的服务端和 CLI、对正式配置跑 `migrate-v1`、起服务、只读冒烟
- **THEN** ① 第一次 `verify` 第 2 步报“这是第一版的库，请先跑 migrate-v1”，退出码非 0，不报成别的错；`migrate-v1` 以后演练目录里有 `capboard.db`（库结构版本 2）和 `capboard-v1-<时间>.db`，打印两条核对口径和待认领清单；第二次 `verify` 通过；正式实例的库没变。② 打印的核对结果、待认领清单和演练的一样；只读冒烟通过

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

### Requirement: 配置和两个实例
服务端 SHALL 读一份配置文件：默认读服务端文件所在目录的 `capboard.config.json`；用 `--config` 时以传入的为准；配置里的相对路径按配置文件所在目录算。配置项见说明书 10.2 节：`instance`、`server.host`、`server.port`、`data.dir`、`calendar.file`、`clock.fixedToday`、`demo`、`plugin.file`、`plugin.options`、`alerts.freeSoonWorkdays`、`log.retentionDays`，第二版加 `roleLevels`、`overload.windowDays`、`overload.minDays`。同一个 `capboard-server.cjs` 加不同配置跑正式、体验两个实例（2026-12-09 第二版）。

- `roleLevels`：角色对应的默认等级（2.3 节的表）；库里有 `rolelevel.set` 记录的，以记录为准；配置只给新库用（D-110）。
- `overload.windowDays`、`overload.minDays`：【第二批】长期超载看最近几个工作日、其中超载日不少于几天，默认 60、12（D-133）。
- 本机模拟部署：正式 `127.0.0.1:8360`、`./data/prod`、空库；体验 `127.0.0.1:8361`、`./data/trial`、`demo: true`、今天固定 2027-03-04（D-58）。
- `clock.fixedToday` 和 `demo` 只允许体验实例用：正式实例配了它们，拒绝启动，打印原因（D-77）；固定今天以后，写入时间取这一天加当时的时刻（D-24）。
- `demo: true` 且库是空的：启动时以“初始导入”身份导入内置的 D1，导入时间记成 2027-03-03 18:30；第二版接着写 D1 的补充记录，时间记成 2027-03-04 09:00～09:30（13.2 节）。
- `plugin` 只允许正式实例配（D-103）。时区不做配置：固定按北京时间取今天。
- 发布包附两份配置样例 `local-prod.json`、`local-trial.json`。

（说明书 2.3、7.7、10.1、10.2、13.2 节；F-17；D-24、D-42、D-58、D-77、D-103、D-110、D-133）

#### Scenario: 体验实例自动带演示数据（10.1 节第 5 步，第二版）
- **GIVEN** 按 10.1 节起了体验实例，`./data/trial` 是空的
- **WHEN** 浏览器打开 `http://127.0.0.1:8361`，选身份“开发经理乙”
- **THEN** 首页的当前班次卡显示 27.03 还剩 SE 1.5 人、开发 7.4 人、测试 4 人，下一行“接入组 3 月 4～9 日超载 0.1 人”；点进班次详情，开发甲组容量条悬停看到“已占 37 / 共 64 · 剩 27 人天”（同 K-01）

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
- 回看迁移以前的日子：第一版没有只读模式。拿留档库的一致性副本（留档库没有进程在用，连同 `-wal`、`-shm` 直接拷贝就一致），放进独立目录，用独立端口、不配服务端插件的配置起第一版的服务端；留档原件不动；这个实例只用来看，在上面写的不会回到任何地方（D-152）。

（说明书 6.11、10.4、10.5 节；F-17、F-45；D-55、D-125、D-151、D-152）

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
