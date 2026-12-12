## MODIFIED Requirements

### Requirement: 配置和两个实例
服务端 SHALL 读一份配置文件：默认读服务端文件所在目录的 `capboard.config.json`；用 `--config` 时以传入的为准；配置里的相对路径按配置文件所在目录算。配置项见说明书 10.2 节：`instance`、`server.host`、`server.port`、`data.dir`、`calendar.file`、`clock.fixedToday`、`demo`、`plugin.file`、`plugin.options`、`alerts.freeSoonWorkdays`、`log.retentionDays`，第二版加 `roleLevels`、`overload.windowDays`、`overload.minDays`。同一个 `capboard-server.cjs` 加不同配置跑正式、体验两个实例（2026-12-09 第二版）。

- `roleLevels`：角色对应的默认等级（2.3 节的表）；库里有 `rolelevel.set` 记录的，以记录为准；配置只给新库用（D-110）。
- `overload.windowDays`、`overload.minDays`：【第二批】长期超载看最近几个工作日、其中超载日不少于几天，默认 60、12（D-133）。
- 本机模拟部署：正式 `127.0.0.1:8360`、`./data/prod`、空库；体验 `127.0.0.1:8361`、`./data/trial`、`demo: true`、今天固定 2027-03-04（D-58）。
- `clock.fixedToday` 和 `demo` 只允许体验实例用：正式实例配了它们，拒绝启动，打印原因（D-77）；固定今天以后，写入时间取这一天加当时的时刻（D-24）。
- `demo: true` 且库是空的：启动时以“初始导入”身份导入内置的 D1，导入时间记成 2027-03-03 18:30；第二版接着写 D1 的补充记录，时间记成 2027-03-04 09:00～09:30（13.2 节）。
- `plugin` 只允许正式实例配（D-103）。时区不做配置：固定按北京时间取今天。
- 发布包附两份配置样例 `local-prod.json`、`local-trial.json`。

- 体验实例把 `clock.fixedToday` 改成以后的日子再启动，启动时补算中间每天的快照（6.7 节、D-93），之前的班就成了以前的班，人力页能看它们的快照；13.9 节 H-15 就这样做（2026-12-10，D-160）。

（说明书 2.3、5.17、6.7、7.7、10.1、10.2、13.2、13.9 节；F-17；D-24、D-42、D-58、D-77、D-93、D-103、D-110、D-133、D-159、D-160）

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
