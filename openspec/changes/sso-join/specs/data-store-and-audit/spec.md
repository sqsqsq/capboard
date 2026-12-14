## MODIFIED Requirements

### Requirement: 录入记录
每一次写入（网页、CLI 录入，正式导入的每一行） SHALL 在 `entries` 表追加一条录入记录，只追加，不改不删；数据库事务提交以后才返回成功（说明书 6.4 节，2026-12-09 第二版）。

- 字段：seq、at、by 和 byName、roles（写入时的工具角色）、level（写入时的等级，第二版加）、client（web、cli）、kind、target、baseVersion、payload（修改类写成 `{"字段": [原值, 新值]}`）、reason、effect、importId 和 importRow。
- 第二版加的记录类型和哪些要原因见说明书 6.4 节“第二版的记录类型”：`pool.upsert`、`item.reject`、`item.track`、`item.close`、`item.cancel`、`item.resubmit`、`item.recommit`、`assign.save`、`assign.force`、`assign.start`、`assign.finish`、`assign.remaining`、`assign.actual`、`rolelevel.set`；`person.upsert` 加所在池、可投入比例；`item.create` 带总工作量（录老工作、导入新增的带承接；`migrate-v1` 转换的另带 `firstCommit`：`{train, at, by, importId}`，D-146）；`report.fill` 加实际发布日 `releasedOn`（不晚于今天、不早于这一班的端侧封版日，D-143）；`item.accept` 带随火车、承诺班次、承接（确认和意向，含配合测试）、前提条件。第一版的 `item.status`、`remaining.update`、`acceptance.pass` 不再用。原因必填却没填返回 422（D-76）。
- 统一账号模式（2026-12-14，D-166）加四种记录：`join.request`（加入看板或申请角色，本人 0 级，原因不必填，附言写在原因里；payload：`empNo`、`name`、`roles`、`granted`、`pending`、`sameName`）、`join.approve`（5 级；payload 带这次给的 `roles`，重名的另带 `resolution`）、`join.reject`（5 级，原因必填）、`join.withdraw`（本人 0 级）。target 是 `{"type":"join","id":"J-0001"}`。有马上生效的、批了的，同一次写入另记一条 `person.upsert`（加一行或加角色；认成名单里的人时同时补工号）。还不在名单里的人写入时，by 记工号，byName 记公司账号的姓名（没给的记本人填的）。`admins` 里的人第一次登录、名单里还没有他时，记一条 `person.upsert`：写入人是他自己，level 5，原因“按配置 admins 自动加入名单”。
- 确认承接的写入（`item.accept`、`assign.save`、`assign.force`、录老工作），payload 里每条确认的承接带服务端算出的起止 `planned`，作为首次计划（D-119）。
- 配合测试随测试自动结束、需求的状态变化都是算出来的，不写记录。
- 第一版记在 `item.status`、`train.boarding` 里的 `todayPhase`（D-79）第二版不再记（D-47 已取消）。
- `effect` 和接口返回的 `impact` 同一个形状：各班一行，按类别带余量 `remaining`、还剩几人 `people`（`[原值, 新值]`），`pools` 按池列同样两项；取代第一版的 `devFree`、`testFree`、`devPeople`、`testPeople`（8.2 节例 2）。
- 要撤销一条还没发生的录入（如保存的试算），追加一条 `entry.revoke`。
- `GET /changes?since=` 返回某个版本号以来的写入和影响。

（说明书 6.4、7.8、7.14、8.2 节；F-15；D-03、D-47、D-74、D-76、D-79、D-99、D-119、D-143、D-146、D-166）

#### Scenario: 写入以后多一行（A-07）
- **GIVEN** 今天 3 月 4 日
- **WHEN** 任一手工写入以后查 `entries` 表，或调 `GET /changes`
- **THEN** 多一行，含 seq、at、by、level、kind、target、baseVersion、payload、reason、effect；at 的日期是 2027-03-04；import_id、import_row 为空

#### Scenario: 接纳写进库的记录（6.4 节的例）
- **GIVEN** 第二版 D1（写到 seq 73），今天 3 月 4 日
- **WHEN** 开发经理乙按说明书 8.2 节例 2 接纳 15 人天的新事务
- **THEN** 写一条 seq 74、kind `item.accept`、level 5、roles “开发经理、管理员”、baseVersion 73 的记录；payload 带 `withTrain`、`committedTrain` [null, "27.03"] 和三条承接 SW-0006-1～3，池从 P-003、P-004 改成 P-001、P-002，确认从 false 变 true，`planned` 分别是 3 月 4～10 日、3 月 11～15 日、3 月 11～15 日；reason “3 月 4 日排序会接纳”

#### Scenario: 加入看板写两条（H-20 ②）
- **GIVEN** 统一账号模式，库里是 D1；V201 开发丁登录，名单里没有
- **WHEN** 加入看板，只选“开发”
- **THEN** 同一次写入两条：`join.request`（target `{"type":"join","id":"J-0001"}`，by 是 V201，`granted` 是开发，`pending` 空）、`person.upsert`（开发丁，人员 id V201，不占池，可投入比例 100%，工具角色开发）

### Requirement: 重放得到当前数据
服务端 SHALL 按 seq 重放录入记录得到当前数据（人员、事务、请假、并行占用、班次参数、试算、动用缓冲、加入申请等），再和日历配置、今天一起交给计算核心。计算结果不存；每个数据版本只算一次，结果放内存，读请求直接用；回看某天时按需计算，最近用过的几天留在内存。

- 加入申请 JoinRequest（2026-12-14，D-166）不另建表，按 `join.*` 记录重放：id（`J-` 加四位流水号，不复用）、empNo、name、roles、granted、pending、sameName、status（待批／已批／已驳回／已撤回）、submittedAt、decidedBy、decidedAt、reason、resolution。只在统一账号模式有；库结构不改。

（说明书 6.1、6.2、6.4、9.2、9.4 节；F-15；D-166）

#### Scenario: 重启后数字不变
- **GIVEN** 体验实例导入了 D1，今天固定 2027-03-04
- **WHEN** 停掉再启动
- **THEN** 重放以后 27.03 开发空余仍是 27（K-01）

#### Scenario: 重启后待批的申请还在
- **GIVEN** 统一账号模式，V202 测试丙只申请了测试经理，还没批
- **WHEN** 停掉服务再启动，管理员甲调 `GET /join`
- **THEN** 这条申请仍是待批，申请人、角色、提交时间和重启前一样；库里没有加入申请的表
