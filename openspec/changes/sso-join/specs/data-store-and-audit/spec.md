## ADDED Requirements

### Requirement: 人员 id 不复用
新加人员的 id SHALL 先按 D-28 取：有工号取工号，没有取“姓名:”加姓名；这个 id 已被占用的（改过工号的人留着旧工号做 id），MUST 依次加“-2”“-3”……，取第一个没被占用的。已有人员的 id MUST NOT 改、MUST NOT 复用（说明书 6.2 节，D-28 改，2026-12-14 Codex 复核补）。

- 网页加人、Excel 导入、自己加入、批加入、`admins` 自动加的一行都这样取；选人模式、统一账号模式都一样。同一次导入里新增的几行按行序依次占用。
- 人员 id、当前工号、导入去重键分开用（2026-12-14 Codex 第二轮复核改；原为“登录、找人、导入去重只按工号（没工号按姓名），不按 id”）：统一账号模式登录只按当前工号；选人模式网页选中的人和身份 Cookie 按人员 id，`X-Capboard-User`（CLI 的 `--as`）按当前工号或姓名，不按 id（见 identity-and-permissions 的“身份来源”）；导入同一批判重 MUST 区分认成已有人员的行（按人员 id）和新人（按工号，没工号按姓名），两种不放在一起比，新人的 id 在判重以后按行序取（见 excel-import-export 的“每一行怎么处理”）。
- 统一账号模式下还不在名单里的人，写入人和站内通知的收件人记“账号:{工号}”，不和人员 id 混用；加进名单以后用人员 id。
- 顺带修掉选人模式原有的毛病：Excel 新人的工号正好是某人改工号以前的旧工号时，原来会用上那人的 id。

（说明书 6.2、6.4、6.6、6.9、11.4 节；F-04、F-07、F-15；D-28、D-166）

#### Scenario: 旧工号被占着的时候加人（H-25 ④⑤）
- **GIVEN** 统一账号模式，库里是 D1 加 V900；测试组长甲在网页加了开发 10（工号 V110，人员 id V110），管理员甲又把开发 10 的工号改成 V111
- **WHEN** 管理员甲导入一份人员表，两行：开发 10（照库里填，工号 V111）、新加的开发 11（工号 V110，所在池空着，工具角色开发）；这份和两行换过顺序的一份各只校验一次，再正式导入这份（两行同批 2026-12-14 Codex 第二轮复核改）；再把开发 11 的工号改成 V112；V110 用姓名“开发 12”登录，只申请开发组长，管理员甲驳回；V110 再加入，只选“开发”
- **THEN** 两种行序的只校验都是人员新增 1（开发 11，人员 id V110-2）、更新 0、不变 1（开发 10）、错误 0，只有一条“所在池空着……”提醒，没有“同一批里有重复的行”；正式导入以后开发 11 的人员 id 是 V110-2；驳回的 join-result 收件人键是“账号:V110”，V110 取得到，V111（开发 10）取不到；开发 12 的人员 id 是 V110-3，工号 V110，2 级；开发 10、开发 11 的工号、工具角色、所在池、通知都不变，V111 登录是开发 10，V112 登录是开发 11

## MODIFIED Requirements

### Requirement: 录入记录
每一次写入（网页、CLI 录入，正式导入的每一行） SHALL 在 `entries` 表追加一条录入记录，只追加，不改不删；数据库事务提交以后才返回成功（说明书 6.4 节，2026-12-09 第二版）。

- 字段：seq、at、by 和 byName、roles（写入时的工具角色）、level（写入时的等级，第二版加）、client（web、cli）、kind、target、baseVersion、payload（修改类写成 `{"字段": [原值, 新值]}`）、reason、effect、importId 和 importRow。
- 第二版加的记录类型和哪些要原因见说明书 6.4 节“第二版的记录类型”：`pool.upsert`、`item.reject`、`item.track`、`item.close`、`item.cancel`、`item.resubmit`、`item.recommit`、`assign.save`、`assign.force`、`assign.start`、`assign.finish`、`assign.remaining`、`assign.actual`、`rolelevel.set`；`person.upsert` 加所在池、可投入比例；`item.create` 带总工作量（录老工作、导入新增的带承接；`migrate-v1` 转换的另带 `firstCommit`：`{train, at, by, importId}`，D-146）；`report.fill` 加实际发布日 `releasedOn`（不晚于今天、不早于这一班的端侧封版日，D-143）；`item.accept` 带随火车、承诺班次、承接（确认和意向，含配合测试）、前提条件。第一版的 `item.status`、`remaining.update`、`acceptance.pass` 不再用。原因必填却没填返回 422（D-76）。
- 统一账号模式（2026-12-14，D-166）加四种记录：`join.request`（加入看板或申请角色，本人 0 级，原因不必填，附言写在原因里，只有 5 级看得到；payload：`empNo`、`name`、`nameTyped`（姓名是本人填的为 true，2026-12-15 架构师检视加）、`roles`、`granted`、`pending`、`sameName`）、`join.approve`（5 级；payload 带这次给的 `roles`，重名的另带 `resolution`）、`join.reject`（5 级，原因必填）、`join.withdraw`（本人 0 级）。target 是 `{"type":"join","id":"J-0001"}`。有马上生效的、批了的，同一次写入另记一条 `person.upsert`（加一行或加角色；认成名单里的人时同时补工号），原因写固定的话：马上生效的“加入申请 J-0001 马上生效”，批了的“批了加入申请 J-0001”，MUST NOT 抄附言（2026-12-14 Codex 复核补）。驳回的原因只在 `join.reject` 和给申请人的通知里。还不在名单里的人写入时，by 记“账号:{工号}”，byName 记公司账号的姓名（没给的记本人填的）（2026-12-14 Codex 复核改；原为“by 记工号”）。`admins` 里的人第一次登录、名单里还没有他时，记一条 `person.upsert`：写入人是他自己，level 5，原因“按配置 admins 自动加入名单”。
- 确认承接的写入（`item.accept`、`assign.save`、`assign.force`、录老工作），payload 里每条确认的承接带服务端算出的起止 `planned`，作为首次计划（D-119）。
- 配合测试随测试自动结束、需求的状态变化都是算出来的，不写记录。
- 第一版记在 `item.status`、`train.boarding` 里的 `todayPhase`（D-79）第二版不再记（D-47 已取消）。
- `effect` 和接口返回的 `impact` 同一个形状：各班一行，按类别带余量 `remaining`、还剩几人 `people`（`[原值, 新值]`），`pools` 按池列同样两项；取代第一版的 `devFree`、`testFree`、`devPeople`、`testPeople`（8.2 节例 2）。
- 要撤销一条还没发生的录入（如保存的试算），追加一条 `entry.revoke`。
- `GET /changes?since=` 返回某个版本号以来的写入和影响。统一账号模式下，有效等级不到 5 的人（含没登录、登录了不在名单里）MUST NOT 看到 `join.request`、`join.approve`、`join.reject`、`join.withdraw` 四种记录，返回的数据版本号照常；5 级看全部。申请人看自己的进展走 `GET /session` 的 `request` 和站内通知（2026-12-14 Codex 复核补）。

（说明书 2.5、6.4、7.8、7.14、8.2 节；F-15；D-03、D-47、D-74、D-76、D-79、D-99、D-119、D-143、D-146、D-166）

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
- **THEN** 同一次写入两条：`join.request`（target `{"type":"join","id":"J-0001"}`，by 是“账号:V201”，`granted` 是开发，`pending` 空）、`person.upsert`（开发丁，人员 id V201，不占池，可投入比例 100%，工具角色开发，原因“加入申请 J-0001 马上生效”）

#### Scenario: 加入申请的内容只给 5 级看（H-21 ③）
- **GIVEN** 统一账号模式，库里是 D1 加 V900（seq 74）；测试丙（V202）的申请 J-0001 已批；开发戊（V203）只申请开发经理，附言“原来在二组带开发”，管理员甲填原因“开发经理按名单预置”驳回；管理员甲给开发经理乙填了工号 V320
- **WHEN** 没登录的人、V299（登录了，不在名单里）、测试丙（3 级）、开发经理乙（4 级）各调 `GET /changes?since=73`；管理员甲也调
- **THEN** 前四个的返回里只有 seq 74（管理员甲自动加入）、77（测试丙入册，原因“批了加入申请 J-0001”）、80（给开发经理乙补工号）三条，没有 `join.*` 四种记录，看不到附言和驳回原因；数据版本号都是 80，和管理员甲看到的一样。管理员甲的返回里有 74～80 共 7 条，其中申请相关的 4 条、3 种（75、78 `join.request`，76 `join.approve`，79 `join.reject`），没有 `join.withdraw`；附言在 78 的原因里，驳回原因在 79 的原因里（seq 2026-12-14 Codex 第二轮复核写准）

### Requirement: 重放得到当前数据
服务端 SHALL 按 seq 重放录入记录得到当前数据（人员、事务、请假、并行占用、班次参数、试算、动用缓冲、加入申请等），再和日历配置、今天一起交给计算核心。计算结果不存；每个数据版本只算一次，结果放内存，读请求直接用；回看某天时按需计算，最近用过的几天留在内存。

- 加入申请 JoinRequest（2026-12-14，D-166）不另建表，按 `join.*` 记录重放：id（`J-` 加四位流水号，不复用）、empNo、name、nameTyped（姓名是不是本人填的：公司账号没给姓名、本人填的为 true，2026-12-15 架构师检视加）、roles、granted、pending、sameName、status（待批／已批／已驳回／已撤回）、submittedAt、decidedBy、decidedAt、reason、resolution。提交时就全部马上生效的，status 是已批，decidedBy 空（2026-12-15 架构师检视定）。只在统一账号模式有；库结构不改。

（说明书 6.1、6.2、6.4、9.2、9.4 节；F-15；D-166）

#### Scenario: 重启后数字不变
- **GIVEN** 体验实例导入了 D1，今天固定 2027-03-04
- **WHEN** 停掉再启动
- **THEN** 重放以后 27.03 开发空余仍是 27（K-01）

#### Scenario: 重启后待批的申请还在
- **GIVEN** 统一账号模式，V202 测试丙只申请了测试经理，还没批
- **WHEN** 停掉服务再启动，管理员甲调 `GET /join`
- **THEN** 这条申请仍是待批，申请人、角色、提交时间和重启前一样；库里没有加入申请的表
