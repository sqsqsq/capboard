## ADDED Requirements

### Requirement: 服务端程序的命令
服务端程序 SHALL 自带启动、自检、自动化测试、备份、重置演示数据、发布验证、来源自查、升级预演这几个命令（2.0.0 说明书 11.1 节）；`migrate-v1` MUST 提示先用 1.2.0。

#### Scenario: O-14 自检不改库
- **WHEN** 对旧库跑自检
- **THEN** 写明启动时会升到几，库一个字没动

### Requirement: 冒烟
发布验证 SHALL 在临时体验实例上用新接口走一遍：看版本和健康、取数据、办一件事、重启后还在；对正式实例只读不写（2.0.0 说明书 11.1、12.1 节）。

#### Scenario: O-05 有测试没过
- **WHEN** 自动化测试有一条失败
- **THEN** 停在第一步，列出是哪一条

### Requirement: 切换演示场景
配置里开了 `scenes` 的体验实例 SHALL 能在页面上把整份数据换成另一个演示场景；没开的实例 MUST NOT 有按钮，`POST scene` 回 404（2.0.0 说明书 6.7、11.2、11.3 节；D-234）。

- 换以前写明会替换整份演示数据、所有打开这个实例的人都会一起切换，确认以后先备份到数据目录的 `backups/`；备份没成功 MUST NOT 替换，写明原因。每份就是一份整库，不自动清理，可以手工删旧的。
- 换以后用场景建议的身份打开工作台，回到今天的清单和页面顶部；今天跟着场景走，重启以后还在这个场景、这一天。
- 库里记着场景日子的，体验实例重启 SHALL 都用那一天，不管 `scenes` 还开不开，也不看 `clock.fixedToday`；启动时多打一行，写明是哪个场景、今天按哪天算。`reset-demo` 以后回到配置里的今天。
- 换以前打开的页面和表单 MUST NOT 写进新场景（见 http-api 的“数据标识”）。
- 切换和保存排同一个队；两个人同时换，只成一次。

#### Scenario: A34 开了才有
- **WHEN** 正式实例、没写 `scenes` 的体验实例、写了 `scenes: true` 的体验实例各起一个，都调 `POST scene`
- **THEN** 前两个 404，页面上没有按钮；第三个换得成，数据、今天、身份都对，重启以后还在

#### Scenario: A34 去掉 `scenes` 再启动
- **WHEN** 换到 3 月 15 日的场景，停服务，去掉配置里的 `scenes` 再启动；然后 `reset-demo`，再启动
- **THEN** 第一次启动今天还是 3 月 15 日，多打一行说明，页面上没有按钮，`POST scene` 回 404；`reset-demo` 以后今天是配置里的那天，没有那一行

#### Scenario: A34 备份没成功
- **WHEN** 数据目录写不进备份，切换演示场景
- **THEN** 422 `BACKUP_FAILED`，写明原因；数据和今天都不动

### Requirement: 只读来源坏了照常启动
只读来源加载失败 SHALL 当成没接，服务照常启动，自检写原因、退出码不是 0；统一账号插件加载失败仍 MUST 拒绝启动（2.0.0 说明书 10.7 节）。

#### Scenario: B08 来源插件有错
- **WHEN** 插件的来源部分加载时报错
- **THEN** 看板能启动、能写入，自检报出来

#### Scenario: O-10 登录插件有错
- **WHEN** 登录插件加载不了
- **THEN** 拒绝启动，不退回选人

## MODIFIED Requirements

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
- 回退程序（2026-12-24 改）：换回哪一版的程序，MUST 一起换回那一版能打开的库。库结构没变的，库不用动；变了的，换回升级前自动备份的那份，升级以后写的会丢。版本号第一段相同的，契约和配置都一样，插件和配置不用动；2.0.0 换回 1.2.0 的步骤见 `upgrade-to-2-0-0` 的“回退”。换回以前停实例，对 `capboard-server.prev.cjs` 跑 `selfcheck`，看第一行的版本号。外网不维护旧版本。
- 统一账号模式下服务端插件出故障（认不出人、登录页跳不过去）：停服修插件，或按“回退程序”换回上一版程序和它能打开的库，插件不用换；MUST NOT 去掉 `plugin` 退回选人，去掉了会因为配着 `admins` 拒绝启动（2026-12-14 加，D-166；2026-12-16 改，D-169，原为“同是契约第 2 版的上一版程序”）。
- 接了统一账号以后，回退程序 MUST NOT 回到 D-166 以前（契约第 1 版）的程序：旧版不认 `admins`，库里存着“管理员”的人又成了 5 级，`admins` 里的人反而不是，管理员归属会变。契约第 1 版的程序都是 0.x，内网没有部署过（2026-12-14 Codex 复核改；2026-12-16 补，D-169）。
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

### Requirement: 自检
自检 SHALL 按正式配置检查：`node:sqlite` 能加载；数据库能打开、库结构版本号和程序一致、`PRAGMA quick_check` 通过、能写（开一个写事务再回滚，不留数据）；已改（2026-12-17，1.1.0，D-182）：自检 MUST NOT 建库、MUST NOT 升级库：没有库写“尚无正式库，首次启动时创建”，库结构比程序旧的（库结构 2、3）写“库结构版本 N，启动时会升到 4，升级前自动备份”，两种都算通过，跑完数据目录和库结构都不变；第一版的库、比程序新的库照旧不过（原为：数据库能打开（不存在就建）、库结构版本号和程序一致）；录入记录的 seq 连续；数据目录和 `backups/` 能写；北京时间的今天和系统日期一致；Node.js 不低于 22.16.0，大版本和构建时不一样给提醒，不算不过；磁盘剩余空间；日历配置的范围离今天不到 90 天时给警告；配了 `plugin` 的，加载服务端插件并检查（见“内网二次开发的对接点”，D-103），不过就算自检不过；`admins`、`join.approveFromLevel` 按“配置和两个实例”检查，不过就算自检不过（2026-12-14 加，D-166）。不过时说清哪一项、实际值、期望值、怎么改。`GET /health` 返回同样的检查结果，含这条提醒；配了服务端插件的，写上插件的文件名（不写放在哪个目录）、契约版本、提供了哪几项（身份、通知），不写 `plugin.options` 的值。插件提供了身份的，`selfcheck` 在插件那一行下面再打印一行“管理员（admins）：N 个”，`/health` 写 `admins` 的个数，都 MUST NOT 写工号本身（2026-12-14 加，D-166）。

- 服务端 `selfcheck` 的第一行 MUST 是程序版本：`capboard <版本>，构建于 <构建时间>`，版本号同 `/version` 的 `version`，构建时间和 `/version` 的 `builtAt` 是同一个时刻，这一行写成北京时间（如 `2027-03-04 09:30`），`builtAt` 是 UTC；没有构建时间的（源码直接跑）只打 `capboard <版本>`。这一行在加载服务端插件、打开数据库以前打印，插件不能用、库打不开时也先打出来。`verify` 第 2 步用同一个自检，同样先打这一行（2026-12-16 加，D-169）。
- 插件提供了只读来源的，再打一行“只读来源：<名字>，N 项能力”；来源加载不了的写“只读来源不可用：<原因>”，自检算不过，`serve` 照常启动（见“只读来源坏了照常启动”）。

（2.0.0 说明书 11.1 节、《二次开发说明书》第 3 章；F-16、F-17、F-62；D-45、D-100、D-103、D-166、D-169、D-182）

#### Scenario: 没有库、旧库、比程序新的库（O-14）
- **GIVEN** ① 数据目录里没有库；② 库结构 3 的库；③ 伪造库结构 5 的库
- **WHEN** ① 跑 `verify`、`selfcheck`；② 跑 `verify`；③ 跑 `verify`
- **THEN** ① 第 2 步写“尚无正式库，首次启动时创建”，通过；跑完数据目录里仍没有 `capboard.db`；② 写“库结构版本 3，启动时会升到 4，升级前自动备份”，通过；跑完库结构还是 3；③ 不过：“数据库是新版本建的，请用新版本，或用升级前的备份恢复”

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
- **THEN** 两次的第一行都是“capboard <版本>，构建于 <构建时间>”，版本号同 `/version` 的 `version`，构建时间是 `builtAt` 那一刻的北京时间；第二次接着报“服务端插件 <文件> 不能用：……”，退出码非 0

### Requirement: 发布验证四步
`verify` SHALL 依次做四步，任何一步不过就停下、打印原因、退出码非 0：① 在这台机器的 Node.js 上跑文件里内嵌的全部自动化测试（第 13 章的计算、导入、权限、接口用例），超过 10 分钟没结束就停下，报“自动化测试超过 10 分钟没结束，发布验证停止”；测试跑完以后进程 10 秒内没自己退出的，打印还没关的句柄，按结果主动退出（2026-12-18 加）；② 按正式配置自检（第一行打印程序版本，见“自检”；Node.js 大版本和构建时不一样的提醒照样打出来，不影响通过；配了服务端插件的照样加载并检查，不过就停，D-103）；③ 用体验配置的端口和固定的今天（2027-03-04）启动一个临时实例，数据库用 `:memory:`，灌入演示数据，等 `/health` 正常（体验配置自己的数据目录不动，所以能反复跑）；④ 对临时实例跑冒烟清单（含写），跑完停掉。通过以后打印“可以更新正式实例”，并自动备份正式实例的数据库；已改（2026-12-17，1.1.0，D-182）：正式库还没有的不备份（原为：通过以后一律备份）。`verify` 只检查，不建库、不改正式库的库结构（第 2 步见“自检”）。换了 Node.js 大版本能不能用，就由第 1 步和第 3、4 步判断，不看版本号（D-100）。

（2.0.0 说明书 11.1 节、《二次开发说明书》第 3 章；F-17、F-62；D-44、D-55、D-100、D-103、D-169、D-182）

#### Scenario: 测试失败就停（O-05）
- **WHEN** 故意放一个会失败的测试，跑 `verify`
- **THEN** 停在第 1 步，不启动体验实例，列出失败的用例名、期望值、实际值

#### Scenario: 更新和回退（O-06）
- **WHEN** 正常跑 `verify`，再按《二次开发说明书》第 7 章更新正式实例，然后按同一章回退。② 更新以后对新的服务端文件跑 `selfcheck`、调 `GET /version`、跑 `capboard version`；回退以前对 `capboard-server.prev.cjs` 跑 `selfcheck`
- **THEN** 四步通过；`backups/` 下有 `capboard-<时间>.db`；更新后只读冒烟通过；回退后只读冒烟通过。② `selfcheck` 第一行是“capboard <版本>，构建于 <构建时间>”，版本号同 `/version` 的 `version`，构建时间是 `builtAt` 那一刻的北京时间，`capboard version` 打印的服务端版本也是它；`verify` 第 2 步也先打这一行；`.prev` 的第一行是要换回的那一版

### Requirement: 配置和两个实例
服务端 SHALL 读一份配置文件：默认读服务端文件所在目录的 `capboard.config.json`；用 `--config` 时以传入的为准；配置里的相对路径按配置文件所在目录算。配置项见《二次开发说明书》附录 A：`instance`、`server.host`、`server.port`、`data.dir`、`calendar.file`、`clock.fixedToday`、`demo`、`plugin.file`、`plugin.options`、`alerts.freeSoonWorkdays`、`log.retentionDays`，第二版加 `roleLevels`、`overload.windowDays`、`overload.minDays`；2026-12-14 加 `admins`、`join.approveFromLevel`（D-166）；2.0.0 加 `scenes`（D-234），别的不变，旧配置不用改。同一个 `capboard-server.cjs` 加不同配置跑正式、体验两个实例（2026-12-09 第二版）。

- `roleLevels`：角色对应的默认等级（2.0.0 说明书 2.1 节的表）；只在建库时用，以后以库里的为准，用 `level.set` 改（D-110）。
- `overload.windowDays`、`overload.minDays`：分析页“经常排多”看最近几个工作日、其中排多的日子不少于几天，默认 60、12（D-133）。
- 本机模拟部署：正式 `127.0.0.1:8360`、`./data/prod`、空库；体验 `127.0.0.1:8361`、`./data/trial`、`demo: true`、今天固定 2027-03-04（D-58）。
- `clock.fixedToday` 和 `demo` 只允许体验实例用：正式实例配了它们，拒绝启动，打印原因（D-77）；固定今天以后，写入时间取这一天加当时的时刻（D-24）。
- `demo: true` 且库是空的：启动时写入内置的演示数据，是一条起点，不是一串导入和录入。
- `plugin` 只允许正式实例配（D-103）。时区不做配置：固定按北京时间取今天。
- `admins`（2026-12-14，D-166）：统一账号模式的管理员，工号数组，可以写多个；这里的人登录就是 5 级，5 级只从这里来；改了重启生效。启动时 MUST 检查，`serve` 拒绝启动，`selfcheck`、`verify` 第 2 步不过，打印原因（写法同 D-77），不退回选人：服务端插件提供了身份，却没配 `admins` 或是空数组，报“接了统一账号必须配 admins（管理员的工号）”；配了 `admins`，却没有服务端插件提供身份（没配 `plugin`，或插件没提供 `identity`），报“配了 admins，却没有服务端插件提供身份。admins 只在接了统一账号时用，选人模式的管理员取人员表的工具角色”；有空字符串、前后带空格或重复的工号，拒绝，原因写明是哪一个：“admins 里第 {N} 个工号是空的”“admins 里第 {N} 个工号“{工号}”前后带空格”“admins 里有重复的工号：{工号}”（前后带空格、写明哪一个 2026-12-15 架构师检视补）。
- `join.approveFromLevel`（2026-12-14，D-166）：统一账号模式的加入门槛，默认 3；MUST 是 1～5 的整数，不是就拒绝启动，报“join.approveFromLevel 须为 1～5 的整数”。两种模式都 MUST 检查，选人模式配错了也拒绝启动；选人模式下照旧用不到这个值（2026-12-15 架构师检视定；原为“选人模式下不用”，没写配错拒不拒）。
- `roleLevels` 在统一账号模式下：管理员以外的角色写了 5 的按 4 算（D-166）。
- `scenes`（2026-12-26，D-234）：能不能在页面上切换演示场景，默认不开。只允许体验实例用，而且 `demo` 要是 `true`；别的组合拒绝启动，报“scenes（切换演示场景）会替换整份数据，只能用在 instance 为体验、demo 为 true 的实例”；不是 `true`、`false` 的，报“scenes 请填 true 或 false”。
- 发布包附三份配置样例 `local-prod.json`、`local-trial.json`、`local-scenes.json`。前两份不开 `scenes`；第三份开，端口 8363，数据目录 `./data/scenes`，和前两个实例互不影响。
- 体验实例把 `clock.fixedToday` 改成以后的日子再启动，启动时补上中间每天的冻结（2.0.0 说明书 8.5 节、D-93），之前的班就成了以前的班，团队页能看那几天当时的数（D-160）。

（2.0.0 说明书 2.1、8.5、11.2、11.3 节、《二次开发说明书》附录 A；F-17；D-24、D-42、D-58、D-77、D-93、D-103、D-110、D-133、D-159、D-160、D-166、D-234）

#### Scenario: 体验实例自动带演示数据
- **GIVEN** 按《二次开发说明书》起了体验实例，`./data/trial` 是空的
- **WHEN** 浏览器打开 `http://127.0.0.1:8361`，选身份“开发经理乙”
- **THEN** 顶栏旁标着“体验实例”，今天是 2027 年 3 月 4 日，需求、排期、团队、火车各页都是演示数据；身份菜单里有“切换身份”

#### Scenario: 正式实例不能固定今天
- **WHEN** 正式实例的配置里写了 `clock.fixedToday` 或 `demo: true`
- **THEN** 拒绝启动，打印“正式实例不能配置 clock.fixedToday 或启用 demo”

#### Scenario: 不写 --config
- **GIVEN** 服务端文件所在目录里有 `capboard.config.json`，另有一份 `local-trial.json`
- **WHEN** 运行 `node capboard-server.cjs serve`；再运行 `node capboard-server.cjs serve --config local-trial.json`
- **THEN** 第一次读 `capboard.config.json`；第二次只读 `local-trial.json`

#### Scenario: 配置的默认等级只给新库用
- **GIVEN** 配置的 `roleLevels` 把测试组长写成 4；库已经建好，里面测试组长是 3
- **WHEN** 启动服务，看 设置 → 角色与申请
- **THEN** 测试组长是 3 级（以库里的为准）

#### Scenario: admins 和门槛配错就不启动（H-27 ①～⑤、⑦、⑧）
- **GIVEN** 正式配置依次这样配：① 用模拟账号插件，不配 `admins`。② 配 `admins: ["V900"]`，不配 `plugin`。③ 配 `admins: ["V900"]`，`plugin` 用 O-11 那个只提供 `notify` 的测试插件。④ 用模拟账号插件，`admins: ["V900", "V900"]`。⑤ 用模拟账号插件，`admins: ["V900"]`，`join.approveFromLevel` 填 6。⑦ 选人模式：不配 `plugin`、不配 `admins`，`join.approveFromLevel` 填 0。⑧ 用模拟账号插件，`admins: ["V900", " V901"]`（⑦⑧ 2026-12-15 架构师检视补）
- **WHEN** 每种都跑 `serve` 和 `selfcheck`
- **THEN** 都拒绝，打印原因，退出码非 0，`serve` 不监听端口，不退回选人：① “接了统一账号必须配 admins（管理员的工号）”；②③ “配了 admins，却没有服务端插件提供身份……”；④ admins 里有重复的工号；⑤ join.approveFromLevel 须为 1～5 的整数；⑦ 同 ⑤，选人模式也拒绝；⑧ “admins 里第 2 个工号“ V901”前后带空格”

### Requirement: 发布包
构建 SHALL 只产出两个发布件：`capboard-server.cjs`（一个文件，内含网页、计算核心、自动化测试、输入模板、默认日历配置、演示数据、建表语句、配套的 CLI 文件 `capboard.cjs`、版本信息：构建时间、构建用的 Node.js 大版本、库结构版本号）和 `capboard.cjs`（CLI；服务端带着同一份，`GET /downloads/cli` 下载）。部署的机器上只需要 Node.js 22.16.0 或更新的版本，不联网装依赖。

- 发布包另附三份配置样例 `local-prod.json`、`local-trial.json`、`local-scenes.json` 和 `plugins/` 整个目录（原样发布），都不打进服务端文件（D-103）。`plugins/` 里是登录示例 `gateway-header.cjs`、只读来源示例 `example-source.cjs` 和它的数据 `example-source.json`、两样合在一起的 `example-combined.cjs` 和配置示例 `example-config.json`。
- 发给内网的是压缩包 `capboard-<版本>.tar.gz`，里面是上面的发布包、`docs/` 和 `SHA256SUMS`（见“发布压缩包和打包命令”，2026-12-16 加，D-169）。
- 模拟公司账号的插件 `test/plugins/mock-account.cjs` MUST NOT 进发布包：它让任何人自报工号，配进内网的正式配置就等于没有认证。为了 `verify` 第 1 步的内嵌测试也能用，构建时照示例服务端插件的做法另内嵌一份，只给测试写到临时目录再加载，不写出到发布目录（2026-12-14，D-166）。
- 只用纯 JavaScript 的依赖；`node:sqlite` 是自带模块，不打进包；esbuild 只在开发电脑上用。
- 构建只要求 Node.js 不低于 22.16.0，建议在和内网服务器同一大版本（现在是 22）上构建；打包目标是 node22.16，打出来的包在 22 和更新的大版本上都能跑；版本信息记构建用的 Node.js 大版本（D-100）。
- 编译器的文件名大小写检查打开；运行时读的文件名统一小写；路径用 `path` 模块拼；换行统一 `\n`；不调用系统命令。这几条管发布包；外网的打包命令 `npm run release` 只在开发电脑上跑，调系统的 `git`、`tar`（2026-12-16 加，D-169）。

（2.0.0 说明书 11.1、11.5 节；F-16、F-17；D-01、D-23、D-100、D-103、D-166、D-169）

#### Scenario: 只放两个文件就能跑
- **GIVEN** 一台只装了 Node.js（不低于 22.16.0）的电脑，一个新目录里放 `capboard-server.cjs`、`capboard.cjs`、`local-prod.json`、`local-trial.json`
- **WHEN** 运行 `node capboard-server.cjs verify --config local-prod.json --trial-config local-trial.json`
- **THEN** 四步通过，打印“可以更新正式实例”，过程中不联网装任何东西

#### Scenario: 模拟账号插件不在发布包里
- **WHEN** 运行 `npm run build`，看发布目录
- **THEN** 有 `capboard-server.cjs`、`capboard.cjs`、三份配置样例、`plugins/` 里的五个示例文件；没有 `mock-account.cjs`，也没有 `test/` 目录；`node capboard-server.cjs test` 照样跑 H-18～H-27

### Requirement: 内网二次开发的对接点
外网交付 SHALL 让内网二次开发做成插拔式：内网写的代码不碰外网的任何文件；外网每发一版，内网只换服务端文件，不用合并、不用在内网构建（D-103）。外网版本化发布，内网插件与部署工程：内网只用发布件（见“发布压缩包和打包命令”），不拿外网源码改，只写服务端插件和部署工程（2026-12-16 加，D-169）。

- 对内网的接口只有这几样（2026-12-16，D-169）：服务端插件契约（`apiVersion`）；配置文件各项（《二次开发说明书》附录 A）；命令行，服务端 `capboard-server.cjs` 和 CLI `capboard.cjs` 的命令、选项、退出码（8.3 节）；`/api/v2` 接口（2.0.0 说明书第 7 章；`/api/v1` 只留版本、健康、下载命令行工具、登录回跳四个地址）；输入模板；数据目录只通过服务端的命令（如 `backup`）和《二次开发说明书》3.6 节的恢复步骤碰。其余都不算，包括源码、内部模块、库表结构。版本号按对它们的影响升（见“版本号和兼容”）。
- 内网自己的工程只放：服务端插件和它自己的测试；正式、体验配置的样例（密钥不进仓库）；systemd、网关配置；备份、升级脚本；一个写明现在用的版本号和压缩包 SHA-256 的文件。不放 capboard 源码，不放发布包里的文件（要留档的，只按版本号放压缩包本身，不解开改）（2026-12-16，D-169）。
- 内网要新能力的，提给外网（经用户），外网发新版本；插件契约做不到的，作为契约新加的一项（第二段升级）。内网找到外网的毛病，报给外网，急的先按“备份和回退”换回上一个版本和它能打开的库，不在内网改发布件（2026-12-16，D-169）。
- 部署只改配置和运维：监听地址和端口、数据目录、启动命令（`serve --config`）、CLI 地址都来自配置。
- 网页只用相对地址，挂在网关的任何子路径下都能用（见 web-shell 的“页面和导航”）；CLI 本来就支持带子路径的地址（`--server https://网关/capboard`）。
- 要写代码的只有统一账号，外加可选的通知渠道和只读来源（见 read-only-sources），写在一个服务端插件文件里：CommonJS 的 `.cjs` 文件，配置 `plugin.file` 指向它，`plugin.options` 原样交给它，服务端启动时加载；只用 Node.js 自带的能力（`fetch`、`node:crypto` 等）就够写。只有正式实例能配（见“配置和两个实例”）。没有别的选身份、存储、通知实现的配置项，统一由 `plugin` 决定；存储不开放替换（见 data-store-and-audit）。
- 契约第 2 版（2026-12-14 改，D-166；原为第 1 版）：导出 `apiVersion: 2`（必需）、`identity(options, ctx)`、`notify(options, ctx)`、`source(options, ctx)`（都可选，`source` 是 2.0.0 加的，`apiVersion` 不变）；`options` 是配置里的 `plugin.options`，`ctx.log(event, detail)` 写进工具日志。身份见 identity-and-permissions，通知见 change-impact-and-notification，来源见 read-only-sources。契约要改时 `apiVersion` 加 1，版本号第一段跟着加 1（2026-12-16 加，D-169），发布说明写明。第 2 版只改了身份：`resolve(request)` 只返回公司账号 `{ empNo, name? }`，`callback(request, response)` 去掉 `people`；第 1 版的插件启动时拒绝，报“apiVersion 是 1，这一版要求 2”。以后多给信息（如部门）只加可选字段。契约第 2 版从 1.0.0 起算稳定接口（D-169）。
- 校验：`serve` 启动、`selfcheck`、`verify` 第 2 步按正式配置加载服务端插件并检查：文件找得到；加载不报错；`apiVersion` 是 2；有 `identity`、`notify` 的都是函数；调用它们不抛错（插件自己校验 `options` 缺项就在这里报）；返回的对象身份有 `resolve`、`loginMode`，通知有 `send`。任何一项不过：`serve` 拒绝启动，`selfcheck`、`verify` 不过；都打印“服务端插件 <文件> 不能用：<原因>”，退出码非 0。只读来源例外：加载不了的，`serve` 照常启动（见“只读来源坏了照常启动”）。登录 MUST NOT 悄悄退回选人：退回去等于谁都能冒充任何人。提供了身份的，还要配了 `admins`；配了 `admins` 的，要有插件提供身份（见“配置和两个实例”，D-166）。
- 登录这一项只认人（D-166）：只回答“这个请求是谁”（工号、可能有的姓名）；按工号找人、加入、审批、管理员、通知、导入都由外网版本做，内网不写。
- 文件归属：`capboard-server.cjs`、`capboard.cjs`、示例服务端插件、压缩包里的其余文件和外网的源码归外网，升级时整个替换；正式、体验两份配置，`plugins/` 目录里内网写的服务端插件，数据目录归内网，升级时不动。升级按《二次开发说明书》第 7 章，只换服务端文件（2026-12-16 改，D-169；原为“示例服务端插件和源码仓里的全部文件归外网”）。
- 示例服务端插件 `plugins/gateway-header.cjs`：放在仓库根目录的 `plugins/`，发布包附带，不打进服务端文件。按 `options.header`（如 `x-emp-no`）读网关放进请求头的工号，返回 `{ empNo }`，请求头没有或是空的返回 `undefined`；可选的 `options.nameHeader`（如 `x-emp-name`）读网关放进请求头的姓名，按 `decodeURIComponent` 解，一起返回 `{ empNo, name }`，没配、没有这个请求头、解不开的不给 `name`，解不开的记一条日志（2026-12-14 改，D-166；原为“只按工号在名单里找人”）；`loginMode` 返回 `{ kind: 'redirect', url: options.loginUrl }`；没有 `callback`；`send` 只用 `ctx.log` 记一条；`options.header`、`options.loginUrl` 缺了在启动时报错。用网关请求头时，服务端端口只能让网关访问（绑 `127.0.0.1` 或用防火墙限制），否则谁都能伪造请求头。
- 模拟公司账号的插件 `test/plugins/mock-account.cjs`（2026-12-14，D-166）：契约第 2 版，外网自测统一账号模式用。先看请求头 `x-mock-emp-no`、`x-mock-name`（姓名按 `decodeURIComponent` 解），没有就看它自己设的 Cookie，都没有返回 `undefined`；不带姓名就不给 `name`。`loginMode` 返回 `{ kind: 'redirect', url: 'api/v1/auth/callback' }`；`callback` 不带参数时给一张填工号、姓名的小表单，带了参数就设 Cookie、302 跳回首页，表单上能清掉 Cookie，清掉以后同样跳回首页；跳回首页的 `Location` 写 `../../../`（从 `/api/v1/auth/callback` 往上三级，网关子路径下也对），不写 `./`（2026-12-14 Codex 复核补）；`send` 把收到的通知记下来。放测试目录，不进发布包（见“发布包”）。

（2.0.0 说明书第 7 章、10.1、11.2、11.5 节、《二次开发说明书》；F-17；D-44、D-77、D-103、D-166、D-169）

#### Scenario: 换监听地址
- **WHEN** 把体验配置的 `server.host` 改成本机的另一个地址再启动
- **THEN** 服务在新地址上监听，`capboard version --server <新地址>` 能连上，`verify` 通过

#### Scenario: 服务端插件不能用就不启动（O-10）
- **WHEN** 依次：正式配置的 `plugin.file` 指向不存在的文件；指向一个 `apiVersion` 写成 1 的插件；用示例服务端插件，`options` 里不给 `header`；体验配置配了 `plugin`。每种都跑 `serve` 和 `selfcheck`。正式配置的几种都配了 `admins`（2026-12-14 改，D-166；原为“`apiVersion` 写成 2”，不配 `admins`）
- **THEN** 每种都拒绝，打印原因，退出码非 0；`serve` 不监听端口，不退回选人。前三种打印“服务端插件 <文件> 不能用：<原因>”，原因依次是找不到文件、apiVersion 是 1（这一版要求 2）、options.header 没填；第四种打印“体验实例不能配置 plugin”

#### Scenario: 配了示例服务端插件的自检
- **GIVEN** 正式配置配了 O-09 的 `plugin`（示例服务端插件，`options` 有 `header`、`loginUrl`）和 `admins: ["V001"]`
- **WHEN** 运行 `node capboard-server.cjs selfcheck --config <正式配置>`，再调 `GET /health`
- **THEN** 自检通过，第一行是版本（见“自检”），下一行“服务端插件：<插件文件的绝对路径>，契约版本 2，身份：有，通知：有”，再下一行“管理员（admins）：1 个”（2026-12-14 改，D-166；原为契约版本 1，没有管理员一行。2026-12-16 改，D-169；原为“先打印一行服务端插件”）；`/health` 带插件的文件名（不写目录）、契约版本、提供的几项和 `admins` 的个数，不带 `plugin.options` 的值，也不带工号

#### Scenario: 示例插件带姓名请求头（H-28）
- **GIVEN** 正式配置同 O-09，`options` 另加 `"nameHeader": "x-emp-name"`；库里是演示数据，开发经理乙的工号填 V001
- **WHEN** ① 带 `x-emp-no: V500`、`x-emp-name: %E5%BC%80%E5%8F%91%E4%B8%81` 调 `GET session`，再加入选“开发”。② 只带 `x-emp-no: V501` 调 `GET session`，加入选“开发”不填姓名；再填姓名“开发戊”。③ 带 `x-emp-no: V502`、`x-emp-name: %E5%BC` 调 `GET session`
- **THEN** ① `account` 是 `{ "empNo": "V500", "name": "开发丁" }`，`me` 是 null；加入成功，名单里加开发丁（工号 V500）。② `account` 是 `{ "empNo": "V501" }`；不填姓名 422，“公司账号没有提供姓名，请填写姓名”；填了成功，名单里加开发戊。③ 解不开，当没给姓名，`account` 是 `{ "empNo": "V502" }`，日志记一条

### Requirement: 版本号和兼容
程序版本号 SHALL 是三段 `主.次.修`，取 `package.json`，按对内网的接口（见“内网二次开发的对接点”）有没有影响来升：只修毛病、接口不变升第三段；加功能、契约和配置只加不改、库结构自动升级的升第二段；对内网的接口有不兼容的改动（契约 `apiVersion` 加 1、配置有新的必填项或改了含义、接口去掉或改了、要手工跑迁移）升第一段。升高一段，后面的段归 0。首个正式发布是 1.0.0，契约第 2 版从这一版起算稳定接口；以前的 0.x 不算发布。

- 版本号在三处看得到：`GET /api/v1/version` 的 `version`；服务端 `selfcheck` 的第一行（见“自检”）；CLI `capboard version`。构建时间照旧，在 `/version` 的 `builtAt`。
- CLI 和服务端的版本号第一段相同就兼容，CLI MUST 按 `/version` 的 `version` 判断，服务端不再另给 CLI 的版本范围（`/version` 去掉 `cliVersion`，见 http-api）。两边任何一个不是三段数字（如 `1.0`、`1.0.0-rc1`、空的、没有这个字段）都算不兼容。
- 比较是一个纯函数：输入 CLI 和服务端的版本号，输出兼容或不兼容。
- 外网不维护旧版本，修复都放进新版本；回退见“备份和回退”。每发一版，在《发布说明》（`docs/输出/发布说明.md`）加一节：日期、版本号、契约版本、库结构版本、内网要做什么、改了什么、已知问题。

（2.0.0 说明书 7.1、11.1、11.5 节；F-16、F-17；D-169）

#### Scenario: 版本比较的单元测试（O-01）
- **WHEN** 用比较的纯函数依次算（CLI，服务端）：（1.0.0，1.0.0）；（1.0.0，1.2.3）；（1.9.9，1.0.0）；（1.0.0，2.0.0）；（2.0.0，1.9.9）；（1.0.0，1.0）；（1.0.0，1.0.0-rc1）；（1.0.0，空）
- **THEN** 依次是：兼容；兼容；兼容；不兼容；不兼容；不兼容；不兼容；不兼容

#### Scenario: 三处的版本号一样（O-06 ②）
- **GIVEN** 构建好的服务端文件和 CLI，`package.json` 的版本号是 1.0.0
- **WHEN** 跑服务端 `selfcheck`，起服务调 `GET /version`，跑 `capboard version`
- **THEN** `selfcheck` 第一行“capboard 1.0.0，构建于 <构建时间>”；`/version` 的 `version` 是 1.0.0，`builtAt` 和第一行的构建时间是同一个时刻（第一行写北京时间，`builtAt` 是 UTC），没有 `cliVersion`；`capboard version` 打印“CLI 1.0.0，服务端 1.0.0（<地址>，<实例类型>），兼容”

### Requirement: 发布压缩包和打包命令
外网每次发布 SHALL 用 `npm run release`（`scripts/release.mjs`）在开发电脑上打一个压缩包 `release/capboard-<版本>.tar.gz`，版本号取 `package.json`。解开是一个目录 `capboard-<版本>/`：发布包（`capboard-server.cjs`、`capboard.cjs`、`plugins/` 整个目录、`local-prod.json`、`local-trial.json`、`local-scenes.json`）；`docs/`，是 `git ls-files docs` 列出的文件，目录结构不变，内容取当前提交里的（不从工作区拷，和 `core.autocrlf` 无关）；`SHA256SUMS`。

- `SHA256SUMS`：压缩包里除它自己以外的每个文件一行：SHA-256（小写十六进制）、两个空格、相对 `capboard-<版本>/` 的路径（用 `/` 分隔），按路径排序，`\n` 换行，UTF-8。Linux 上在解开的目录里 `sha256sum -c SHA256SUMS` 每行都是 OK。
- 打包命令依次：① 版本号不是三段数字的拒绝；② 工作区不干净（`git status --porcelain` 有输出：没提交的改动、没加进库的文件）拒绝；③ 《发布说明》里没有标题是 `## <版本>` 的一节，或这一节里还有“发布时填”，拒绝；④ 删掉 `release/` 里这个版本的旧目录和旧压缩包；⑤ 构建到 `release/capboard-<版本>/`；⑥ 把发布包拷到仓库外的空目录，跑一遍它自己的 `verify`，没过就停，不出压缩包（2.0.0 加）；⑦ 拷 `docs/`；⑧ 写 `SHA256SUMS`；⑨ 在 `release/` 里用相对路径调系统的 `tar -czf` 打包；⑩ 打印压缩包的路径、它的 SHA-256 和当前提交号。拒绝时 MUST 说清原因、退出码非 0，不写任何文件。
- 只用 Node.js 自带的模块和系统的 `git`、`tar`，不加依赖。`release/` 加进 `.gitignore`。
- 推送、打 tag `v<版本>`、在 GitHub 上建 Release 挂压缩包、贴 SHA-256，都由用户手工做。

（2.0.0 说明书 11.5 节；F-17；D-169）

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

## REMOVED Requirements

### Requirement: 第一版的运维命令
**Reason**: 旧命令行连不上新接口，要换新的。
**Migration**: 见 `ops-cli-and-deploy` 的“服务端程序的命令”。

### Requirement: 冒烟清单
**Reason**: 换成新接口。
**Migration**: 见 `ops-cli-and-deploy` 的“冒烟”。

### Requirement: 服务端包自带的命令
**Reason**: 加来源自查、升级预演，去掉 migrate-v1。
**Migration**: 见 `ops-cli-and-deploy` 的“服务端程序的命令”。

### Requirement: 存量实例升级到 1.1.0
**Reason**: 历史要求，已完成。
**Migration**: 见 `upgrade-to-2-0-0` 的“直接升级”。

### Requirement: 存量实例升级到 1.2.0
**Reason**: 历史要求，已完成。
**Migration**: 见 `upgrade-to-2-0-0` 的“直接升级”。
