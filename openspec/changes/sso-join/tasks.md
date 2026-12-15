这份任务清单写给开发一方。开发一方自己提交，只提交自己改的；不推送（推送只由用户手工做）（2026-12-14 改：不写定由谁开发）。怎么干活：

- 先读：`CLAUDE.md`；说明书 D-166（15.1 节，含末尾的“Codex 第一轮复核补”“Codex 第二轮复核补”）和它改过的 2.2、2.3、2.5、5.8、5.10、5.11、5.12、5.22、6.2、6.4、6.6、6.9、8.1、8.2、10.2、10.4、10.5、11.2、11.4、11.5 节；13.6 节 O-09～O-11，13.9 节 H-18～H-28（开头一段写了这些用例的设定和数据：`admins` 是 `["V900"]`，模拟账号“V900 管理员甲”；H-18 从空库起，导入只把“版本经理甲”改名“开发经理乙”的 `d1.xlsx`；H-19～H-26 用完整的第二版 D1（seq 1～73，人员都没有工号）再让 V900 登录一次；O-09、H-28 在完整 D1 上另给开发经理乙填 V001，服务启动以前写进库；H-26 的重启沿用同一份数据）；本变更的 `proposal.md`、`design.md`、`specs/`；《二次开发说明书》4.3～4.5、7.2 节（内网插件怎么写，示例插件要和它对得上）。
- 按批次顺序做，做完一批再做下一批；同一批里的条目可以一起提交。行号会挪，以函数名为准。
- 选人模式（不配插件、体验实例、外网本机）MUST 一切照旧：现有的测试除了下面点名要改的，都不改断言。
- 计算规则、库结构版本不改，不加表；不加依赖，要加先问用户。不改说明书、`openspec/specs/`、`docs/`；说明书和本变更对不上、或者拿不准的，提出来由架构师定，不自己定。
- 每批做完跑 `npm test`、`npm run typecheck`、`npm run build`，都要过；最后一批再跑 `npm run check:acceptance`。
- 测试名写功能编号和第 13 章的用例编号（如“F-01 / H-20 …”），`npm run check:acceptance` 按测试名里的编号对第 13 章。H-18～H-27 照 O-09 的做法：用正式配置起临时实例（`:memory:` 库），插件由测试写到临时目录再加载；模拟的账号用请求头 `x-mock-emp-no`、`x-mock-name` 带。各条互相独立，各起一个实例。H-26 的重启要沿用同一份数据：用临时文件库，重启时重开同一个文件；或在同一个内存库上重建服务（2026-12-14 Codex 复核补）。

## 1. 第 1 批：插件契约、配置和身份

依据：说明书 2.2、2.3、8.2、10.2、11.2、11.5 节；D-166 ①②③；本变更 identity-and-permissions 的“身份来源”“统一账号模式的三种状态和管理员”“不选身份只能看”，ops-cli-and-deploy 的“配置和两个实例”“自检”“日志”“内网二次开发的对接点”“发布包”，http-api 的“错误格式和状态码”“统一账号模式的接口”（`GET /session` 一行）；`design.md` 第 1、2、8 条。

- [x] 1.1 契约第 2 版的加载
  - 文件：`src/server/providers.ts` 的 `loadPlugin`、`PluginInfo`；`src/server/auth.ts` 的 `IdentityProvider`。
  - 做法：`apiVersion` 要求 2，不是就报“apiVersion 是 {值}，这一版要求 2”；`PluginInfo.apiVersion` 写 2。插件身份的类型改成 `resolve(request): { empNo: string; name?: string } | undefined`（可以是 Promise）、`callback?(request, response)`；选人的 `selfDeclared` 不走插件契约，照旧在名单里按工号或姓名找人，可以另起一个内部类型，不必跟着改。其余检查（找不到文件、`.cjs`、加载报错、不是函数、缺 `resolve`/`loginMode`/`send`、`callback` 不是函数）不变。
  - 验收：O-10 第二种（`apiVersion` 写成 1 的插件）报“apiVersion 是 1，这一版要求 2”；其余三种照旧。
  - 测试：`test/ops.test.ts` 的 O-10 改成写 `apiVersion: 1` 的插件、期望新原因；O-10 的“不是函数”那几条和 O-11 的测试插件改成 `apiVersion: 2`；O-09 的 `health.plugin` 断言改成 `apiVersion: 2`。正式配置里提供身份的几种另配 `admins`（1.4 做完以后不配会拒绝启动）。
  - 功能：F-17。

- [x] 1.2 按工号找人，三种状态
  - 文件：`src/server/http.ts` 调 `identity.resolve` 那一段（约 484～501 行）、`GET /session`（约 214 行）、`requireIdentity` 的调用处；`src/server/auth.ts`；`src/server/permissions.ts`。
  - 做法：插件身份时调 `resolve(request)`，不再传名单。返回 `undefined` 是没登录；返回的不是 `{ empNo: 非空字符串 }`、或 `resolve` 抛错，记 `identity-error`（抛错的带调用栈），按没登录处理；`name` 是空的当没给。拿 `empNo` 在当天的名单里按工号原样比较找人（不按姓名、不按 id）：找到了就是这个人，等级按工具角色；找不到是“登录了，不在名单里”，0 级，不记 `identity-error`（原来的“服务端插件返回的人不在名单里”那条日志删掉）。写接口：没登录 401，message“请先登录”（选人模式照旧“请先选身份”）；不在名单里 403，message“你还没加入看板。请先在首页点“加入看板”。”（`/join` 一组除外，第 2 批；看自己的通知、标已读也除外，见 2.4）。`GET /session` 加字段 `account`（统一账号模式下是 `{ empNo, name? }`，没登录或选人模式 null）、`person`（名单里的人，不在名单里 null）、`level`、`admin`、`request`（第 2 批前先给 null）、`approveFromLevel`；`loginMode` 保留；`GET /session` 的旧字段 `user` 去掉，网页和 CLI 改读 `person`（design Open Questions 第 5 条）。`POST /session`（选人）的返回不改，返回里的 `user` 照旧；网页处理这个返回值的代码（`src/web/index.tsx` 约 2169 行）不动（2026-12-14 Codex 复核补）；请求体网页改带 `id`，见 1.8（2026-12-14 Codex 第二轮复核改；原为“请求和返回不改”）。
  - 验收：H-18 ①（只看 `GET /session` 那一半）、H-20 ①、H-19 的登录一半（第 3 批做完导入以后再整条过）。
  - 测试：新加测试“F-01 / H-20 ①”；没登录、不在名单里、在名单里三种 `GET /session` 各断言一次。`test/ops.test.ts` 的 O-11 一段（约 173～174 行）读 `GET /session` 的 `user` 的，改读 `person`（2026-12-14 Codex 复核补）。
  - 功能：F-01、F-02。

- [x] 1.3 正式配置的 `admins` 和 `join.approveFromLevel`
  - 文件：`src/server/config.ts`（`FileConfig`、`readConfig`）；加载插件以后的启动检查放在 `serve`、`selfcheck`、`verify` 第 2 步共用的地方（`src/server/ops/commands.ts`、`src/server/index.ts` 里现在检查插件的地方）。
  - 做法：读 `admins`（字符串数组）和 `join.approveFromLevel`（默认 3）。检查：插件提供了身份却没配 `admins` 或是空数组，报“接了统一账号必须配 admins（管理员的工号）”；配了 `admins` 却没有插件提供身份（没配 `plugin`，或插件没有 `identity`），报“配了 admins，却没有服务端插件提供身份。admins 只在接了统一账号时用，选人模式的管理员取人员表的工具角色”；`admins` 有空字符串或重复的工号，拒绝，原因写明；`join.approveFromLevel` 不是 1～5 的整数，报“join.approveFromLevel 要是 1～5 的整数”。拒绝的写法同 D-77：`serve` 不监听端口，`selfcheck`、`verify` 不过，退出码非 0，不退回选人。
  - 验收：H-27 ①～⑤。
  - 测试：新加“F-17 / H-27”，照 O-10 跑 `serve` 和 `selfcheck` 两条命令，③ 用 O-11 那个只提供 `notify` 的测试插件。
  - 功能：F-17。

- [x] 1.4 `admins` 给 5 级，名单里没有的自动加一行
  - 文件：`src/server/http.ts` 找人那一段；`src/core/role-levels.ts`、`src/server/permissions.ts` 算等级的地方；`src/server/write.ts`（写 `person.upsert`）。
  - 做法：统一账号模式下，工号在 `admins` 里的人等级是 5，`admin` 是 true；人员表里存着的“管理员”角色不算（算等级时去掉），对应表里管理员以外的角色写了 5 的按 4 算。`admins` 里的人调到任何接口、名单里没有他的工号时，先自动写一条 `person.upsert`：人员 id 按 1.8 取（工号；被占用的加“-2”“-3”），姓名取账号（没给写工号；和名单里已有的人同名的写“{姓名}（{工号}）”），不占池，工具角色空着，可投入比例 100%，写入人是他自己，level 5，原因“按配置 admins 自动加入名单”；之后照常处理这个请求。同时到的两个请求只加一行。“至少一个 5 级和一个 4 级”的检查在统一账号模式下跳过（网页改工具角色、改对应表、填离池日期、导入都不再因它拒绝）。请求鉴权、写入时的复核、名单里显示的等级、通知找收件人（如“4 级的人”），都调同一个“有效等级”函数：`admins` 里的给 5；其余按工具角色和当前对应表取最高，最高 4；统一账号模式下存着的“管理员”不算。不要各处各算（2026-12-14 Codex 复核补）。
  - 验收：H-18 ②（那条 `person.upsert` 的 level 是 5，写入人 V900）、H-26 ③（`admins` 改成 `["V901"]` 重启：V900 是 4 级、`admin` false，5 级的写入如 `PUT /role-levels` 也 403；V901 用姓名“开发 6”第一次登录，自动加的一行姓名是“开发 6（V901）”，5 级）、O-09（开发经理乙已在名单里，不自动加行，数据版本号不变）。
  - 测试：“F-01 / H-18”的 ② 一半（断言 `person.upsert` 的 level 5）、“F-01 / H-26 ③”（含 `PUT /role-levels` 403 和重名的姓名；H-26 ③ 的几处断言 2026-12-14 Codex 复核补）、O-09 改断言：配置加 `admins: ["V001"]`，`account` 是 `{ "empNo": "V001" }`、`person` 是开发经理乙、`level` 5、`admin` true。
  - 功能：F-01、F-02。

- [x] 1.5 自检、`/health`、启动日志
  - 文件：`src/server/ops/commands.ts`（`selfcheck` 打印插件那一行）；`/health` 的返回；启动日志 `startup`。
  - 做法：插件提供了身份的，`selfcheck` 在“服务端插件：…，契约版本 2，身份：有，通知：有”下一行打印“管理员（admins）：N 个”；`/health` 的 `plugin` 旁边写 `admins` 的个数，启动日志同样；都不写工号本身。
  - 验收：H-27 ⑥；O-09 的 `selfcheck`、`/health`。
  - 测试：“F-17 / H-27”的 ⑥ 一半；断言输出里没有“V900”。
  - 功能：F-17。

- [x] 1.6 示例服务端插件升到第 2 版
  - 文件：`plugins/gateway-header.cjs`。
  - 做法：`apiVersion: 2`；`resolve(request)` 按 `options.header` 读工号，返回 `{ empNo }`，没有或空的返回 `undefined`；可选的 `options.nameHeader`（小写，同样 `validateHeaderName`）：有这个请求头就 `decodeURIComponent`，解开了且不空的一起返回 `{ empNo, name }`，解不开的不给 `name`，用 `ctx.log` 记一条（不记请求头原值以外的东西）。`loginMode`、`notify` 不变；不再用 `people`。只用 Node 自带模块。
  - 验收：O-09；H-28 的 `GET /session` 三处（加入那几步在第 2 批）。
  - 测试：“F-17 / H-28”先断言三次 `GET /session` 的 `account`；示例插件是构建时内嵌的那份，测试照 O-09 取。
  - 功能：F-17。

- [x] 1.7 模拟公司账号的插件
  - 文件：新加 `test/plugins/mock-account.cjs`；`src/assets.ts` 的 `sourcePaths` 和 `scripts/build.mjs` 的内嵌资源各加一项（照 `gatewayPlugin`）；`src/server/ops/commands.ts` 的 `runEmbeddedTests` 资源清单（约 205～214 行）也加上它，不加的话 `verify` 第 1 步和 `node dist/capboard-server.cjs test` 取不到（2026-12-14 Codex 复核补）；测试里的取用工具放 `test/support/`。
  - 做法：契约第 2 版，只用 Node 自带模块。身份：先看请求头 `x-mock-emp-no`、`x-mock-name`（姓名 `decodeURIComponent`），没有就看它自己设的 Cookie（名字自定，如 `capboard_mock`，带 `Path=/`、`HttpOnly`、`SameSite=Lax`），都没有返回 `undefined`；不带姓名就不给 `name`。`loginMode` 返回 `{ kind: 'redirect', url: 'api/v1/auth/callback' }`。`callback(request, response)`：不带参数时返回一张小表单（工号、姓名两个输入框，加一个“清掉登录”），带了参数就设 Cookie、302 跳回首页；清掉就把 Cookie 设成过期，同样 302 跳回首页。`Location` 写 `../../../`（从 `/api/v1/auth/callback` 往上三级，网关子路径下也对）或明确的首页地址，不能写 `./`：那会落到 `/api/v1/auth/`（2026-12-14 Codex 复核改；原为“`./` 相对回去”）。`notify` 的 `send` 把收到的通知记进一个数组，测试能读出来（同 O-11 的测试插件）。内嵌的那份只给测试写到临时目录再加载，`scripts/build.mjs` MUST NOT 把它写到发布目录。
  - 验收：本机走查能用浏览器登录、换人、清掉，登录和清掉以后都回到看板首页；发布目录里没有它（ops-cli-and-deploy 的“发布包”新场景）。
  - 测试：`scripts/build.test.mjs` 加一条：构建以后发布目录里没有 `mock-account.cjs`、没有 `test/` 目录；`node dist/capboard-server.cjs test` 能跑到 H-18～H-27。
  - 功能：F-17。

- [x] 1.8 新人员 id 不复用；工号、人员 id、导入去重键分开用（2026-12-14 Codex 复核补；后半 Codex 第二轮复核补）
  - 文件：新建人员 id 的地方都改成调同一个函数：`src/server/routes/pool.ts`（网页加人）、`src/io/diff.ts` 或 `src/io/dedupe.ts`（导入新增）、1.4 的自动加一行、第 2 批的 `/join`。选人模式认人：`src/server/auth.ts` 的 `findPerson`、`selfDeclared`，`src/server/http.ts` 的 `POST /session`（约 203～213 行），`src/web/index.tsx` 的选身份（约 2169 行）；导入同批判重：`src/io/dedupe.ts` 的 `lookup`、`src/io/diff.ts` 判重那段（约 119～127 行）（2026-12-14 Codex 第二轮复核补）。
  - 做法：两种模式都改。先按 D-28 取（有工号取工号，没有取“姓名:”加姓名）；名单里已有这个 id 的（包括改过工号的人留着的旧工号），依次试“-2”“-3”……，取第一个没被占用的。同一次导入里新增的几行，按行序依次占用。已有人员的 id 不改。下面三处把人员 id、当前工号和去重键分开用（2026-12-14 Codex 第二轮复核改；原为“登录、找人、去重只按工号（没工号按姓名），不按 id”）：① 统一账号模式只按当前工号认人（1.2，已是这样）。② 选人模式：网页选中的人和已有的身份 Cookie 按人员 id 认；`X-Capboard-User`（CLI 的 `--as`、`CAPBOARD_USER`）按当前工号或姓名认，不按 id。现在 `findPerson` 按 id、工号、姓名任一个找，id 在前：id 加了后缀以后，`--as V110` 会认成人员 id 是 V110、现工号 V111 的开发 10；一律不按 id 的话，网页选的 V110-2 和 Cookie 又找不到开发 11。`POST /session` 的请求体用已有的 `id` 字段明确传网页选中的人的人员 id，按人员 id 认；`user` 字段留作旧输入，按当前工号或姓名认；返回里的 `user` 照旧，Cookie 照旧记人员 id。网页选身份改成发 `{ id: person.id }`。`src/server/routes/pool.ts` 请假那处的 `findPerson` 不在这条里，行为照旧。③ 导入同批判重：现在批内判重的键，认成已有的人用人员 id，新人用工号，两者会相同（开发 10 的 id V110、新人开发 11 的工号 V110），两行都报“同一批里有重复的行”被跳过；判重又早于分配后缀。改成区分“已匹配的人员”和“还没匹配的新人”，如带类型的键：已匹配的按人员 id，新人按工号（没工号按姓名），两种不混着比。原有的两种报错保留：同一个已有的人被几行认中、同一个新工号（没工号的同一个姓名）在一批里出现几次，照旧“同一批里有重复的行，这几行都不采用”。新人的 id 在判重以后按行序取。
  - 验收：H-25 ④⑤⑦（④ 开发 10 和开发 11 两行同批，两种行序都是新增 1、不变 1，开发 11 是 V110-2；⑤ 开发 12 是 V110-3，开发 10 不变；⑦ 选人模式网页选开发 10、开发 11 都选对，刷新不换人，`--as V110` 是开发 11）；选人模式的现有用例照旧，E-06 照旧（④⑦ 2026-12-14 Codex 第二轮复核补）。
  - 测试：并进“F-07 / H-25”“F-04 / H-25”；另加单元测试：选人模式下改了工号的人，Excel 新人用他的旧工号，新人 id 是“{工号}-2”。④ 断言两种行序的只校验结果；⑦ 的网页一半用 `POST /session` 带 `id`，再带返回的 Cookie 调 `GET /session`，CLI 一半带请求头 `X-Capboard-User: V110` 调 `GET /session`（2026-12-14 Codex 第二轮复核补）。
  - 功能：F-07、F-04、F-01。

## 2. 第 2 批：加入、审批、重名和通知

依据：说明书 2.3 节“统一账号模式的加入、审批和工号”、2.5、5.10、5.22、6.2、6.4、8.2、11.4 节；D-166 ⑥⑦⑧⑨⑪⑮；本变更 identity-and-permissions 的“加入看板和申请角色”“加入申请的审批和重名”，http-api 的“统一账号模式的接口”，data-store-and-audit 的“录入记录”“重放得到当前数据”，change-impact-and-notification 的两条；`design.md` 第 3、4 条。

- [x] 2.1 `join.*` 记录和重放
  - 文件：`src/data/replay.ts`；`src/core/model.ts`（JoinRequest 类型）；`src/data/store.ts` 的记录类型。
  - 做法：加 `join.request`、`join.approve`、`join.reject`、`join.withdraw`，target `{type: 'join', id: 'J-0001'}`（`J-` 加四位流水号，不复用）。重放出 JoinRequest：id、empNo、name、roles、granted、pending、sameName、status（待批／已批／已驳回／已撤回）、submittedAt、decidedBy、decidedAt、reason、resolution。不建表，库结构版本不变。还不在名单里的人写入时，`by` 记“账号:{工号}”（如“账号:V203”），不和人员 id 混用，`byName` 记公司账号的姓名（没给的记本人填的）（2026-12-14 Codex 复核改；原为“`by` 记工号”）。这两个都不随 `/events` 的公共推送发出，见 2.5（2026-12-14 Codex 第二轮复核补）。
  - 验收：data-store-and-audit 的“重启后待批的申请还在”。
  - 测试：重放的单元测试；重启后 `GET /join` 不变。
  - 功能：F-15、F-01。

- [x] 2.2 `POST /join` 和撤回
  - 文件：新加 `src/server/routes/join.ts`，在 `src/server/http.ts` 挂上；`src/server/permissions.ts` 加“本人 0 级”的第四处。
  - 做法：选人模式下 `/join` 这一组都 404。要登录（没登录 401），不在名单里也能调。请求体 `{ baseVersion, roles, name?, reason? }`：`roles` 只能是九个角色（有“管理员”422），去掉已有的；账号没给姓名、本人不在名单里时 `name` 必填，没填 422“公司账号没有给出姓名，请填写姓名”；已有待批的 422“你已有一条待批的申请（{角色}），批完或撤回以后再申请”。按当前对应表和 `join.approveFromLevel` 分 `granted`、`pending`。名单里有同名的人（那人没工号或工号不同；申请人已在名单里的不算）：整条进待批，`sameName` 记那人的 id，什么都不先生效。有 `granted` 的同一次写入另记 `person.upsert`：不在名单里的加一行（人员 id 按 1.8 取，不占池，可投入比例 100%，工具角色是 `granted`），在名单里的加上这些角色。`reason` 写进 `join.request` 的原因，不必填；同一次写入的 `person.upsert` 原因写固定的“加入申请 J-0001 马上生效”（编号换成这一条的），不抄附言（2026-12-14 Codex 复核补）。`POST /join/{id}/withdraw`：只能撤回自己待批的，不填原因，写 `join.withdraw`，不通知。
  - 验收：H-20 ②③、H-22（再提交 422 那一半）、H-23、H-28 ①②。
  - 测试：“F-01 / H-20”“F-01 / H-22”“F-01 / H-23”“F-17 / H-28”。
  - 功能：F-01。

- [x] 2.3 `GET /join`、批和驳回
  - 文件：同 2.2。
  - 做法：都要 5 级。`GET /join?status=pending|done`（默认 pending；done 是最近 30 天已批、已驳回、已撤回的），每条带申请人、工号、申请的角色、`granted`、`pending`、重名的人、提交时间，处理过的另带谁处理、什么时候、原因。`POST /join/{id}/approve` `{ baseVersion, reason?, resolution? }`：不是待批的 422；整条批；批的时候按当时的名单再查一遍（申请人已在名单里的加角色；查出重名的必须带 `resolution`）。`resolution` 是 `{ personId }`（那人已有工号的 422；补上工号，人员 id 不变，再给角色）或 `{ name }`（和名单里重名的 422；另加一行，人员 id 按 1.8 取）。同一次写入记 `join.approve` 和 `person.upsert`；`person.upsert` 的原因写固定的“批了加入申请 J-0001”（编号换成这一条的），不抄附言和批的原因（2026-12-14 Codex 复核补）。`POST /join/{id}/reject`：原因必填（没填 422），写 `join.reject`，名单不变。`GET /session` 的 `request` 给本人待批的申请，或最近一条被驳回的。
  - 验收：H-21 ①②、H-22 批和驳回、H-24、H-26 ③ 的 403。
  - 测试：“F-01 / H-21”“F-01 / H-24”；H-26 ③ 补断言 `GET /join`、`POST /join/{id}/approve` 403。
  - 功能：F-01。

- [x] 2.4 两种新通知
  - 文件：`src/server/providers.ts` 的 `NoticeKind`、`createNotifier`；`src/server/notifications.ts`；`/notifications` 的路由（`http.ts` 约 506 行）。
  - 做法：`NoticeKind` 加 `join-request`、`join-result`。有 `pending` 的提交（含重名整条转来的）给 `admins` 里、已在名单里的人发 `join-request`，标题和内容照说明书 5.10 节“第二版的通知”表里的例子；批、驳回给申请人发 `join-result`（“{角色}已批”“你现在是 N 级”；“{角色}的申请被驳回”，内容是原因）；撤回不发。申请人不在名单里的，站内通知的收件人记“账号:{工号}”，不和人员 id 混用（2026-12-14 Codex 复核改；原为“记工号”）；交给插件 `send` 的 `to` 只放名单里的人，`to` 空了就不调 `send`。`GET /notifications`、`POST /notifications/{id}/read`：统一账号模式下登录了就能调，不在名单里的也能看、能标已读，不受 1.2“不在名单里写入一律 403”的限制；在名单里的按人员 id 取，不在名单里的按“账号:{工号}”取，标已读用同一个键（2026-12-14 Codex 复核改；原为“不在名单里的按工号取”）。
  - 验收：H-21 的通知部分（插件收到 `join-request`，`to` 是管理员甲；驳回开发戊的不交给插件、收件人键“账号:V203”、`GET /notifications` 取得到、能标已读）；H-25 ⑤（“账号:V110”的通知 V110 取得到，人员 id 是 V110 的开发 10 取不到）。
  - 测试：并进“F-13 / H-21”或“F-01 / H-21”的断言，读模拟插件记下的通知。
  - 功能：F-13。

- [x] 2.5 写入记录和实时推送里看不到加入申请的内容（2026-12-14 Codex 复核补；实时推送 Codex 第二轮复核补）
  - 文件：`GET /changes` 的路由（`src/server/http.ts` 或 `src/server/routes/` 里列写入记录的地方）；有别的列写入记录的接口一并查。写入以后的推送：`src/server/http.ts` 的 `createApplication` 里交给 `createWriter` 的回调（约 409～420 行，`broadcast`）。
  - 做法：① `GET /changes`：统一账号模式下，请求的有效等级不到 5 的（含没登录、不在名单里），返回里去掉 `join.request`、`join.approve`、`join.reject`、`join.withdraw` 四种记录；返回的数据版本号照常是当前的。5 级看全部。选人模式没有这几种记录，不用分。② 实时推送（2026-12-14 Codex 第二轮复核补）：现在每次写入以后向所有 `/events` 订阅者（含没登录的）推 `{ dataVersion, text, by }`，`by` 是写入人，`text` 是“{写入人姓名}……”；名单外的申请人写入人记“账号:{工号}”，姓名和工号会随推送发出去。改成：这次写入的记录里有 `join.request`、`join.approve`、`join.reject`、`join.withdraw` 任一种的，只推 `{ dataVersion }`，不带 `text`、`by`。网页不用改：没有 `text` 的推送照现有流程重新取数据，提示“数据已更新”。站内通知（`notifyWrite`）、管理员看的写入记录、其他写入的推送、每天的 `capboard:daily` 推送照旧。
  - 验收：H-21 ③ 和 `/events` 一段；H-23 的 `GET /changes` 一段（2026-12-14 Codex 第二轮复核补）；A-07 和别的写入的“数据已更新（谁做了什么）”照旧。
  - 测试：并进“F-15 / H-21”或“F-01 / H-21”：没登录、登录了不在名单里、3 级、4 级各调一次，断言没有这四种、看不到附言和驳回原因、`person.upsert` 的原因是固定的话，只有 seq 74、77、80，数据版本号 80；5 级调一次，断言本用例实际发生的记录都在：seq 74～80，申请相关的 4 条、3 种（75、78 `join.request`，76 `join.approve`，79 `join.reject`），没有 `join.withdraw`（2026-12-14 Codex 第二轮复核改；原为“5 级调一次，断言都在”）。`/events`：没登录的订阅者在 ① 以前连上，断言推送的版本号依次是 75、77、78、79、80，前四条只有 `dataVersion`，没有申请人的姓名（测试丙、开发戊），也没有“账号:”开头的键；80 那条照旧带 `text`、`by`。撤回：并进“F-01 / H-23”，测试 1 调 `GET /changes?since=73` 只有 seq 74、75、79，没有 `join.withdraw`；管理员甲的有 77 `join.withdraw`（`/events`、撤回两段 2026-12-14 Codex 第二轮复核补）。
  - 功能：F-15、F-13。

## 3. 第 3 批：管理员和工号的保护、导入

依据：说明书 2.3、5.8、5.12、6.2、6.6、8.2 节；D-28、D-166 ③④⑤⑩；本变更 identity-and-permissions 的“角色和等级的对应表”“统一账号模式下工号受保护、管理员不能给”，excel-import-export 的四条，people-view-and-pool 的“人力池维护”；`design.md` 第 2、5 条。

- [x] 3.1 对应表里的管理员
  - 文件：`src/server/routes/role-levels.ts`；`src/core/role-levels.ts`。
  - 做法：统一账号模式下 `PUT /role-levels` 改“管理员”422“管理员由配置 admins 给，固定 5 级”，别的角色填 5 返回 422“管理员以外的角色最高 4 级”；`GET /role-levels` 另返回 `admins`（工号，在名单里的带姓名）。选人模式不变（H-03 照旧）。
  - 验收：H-26 ②。
  - 测试：“F-02 / H-26”。
  - 功能：F-02。

- [x] 3.2 网页给不了管理员，改工号要 5 级
  - 文件：`src/server/routes/pool.ts`（`roleList`、`/pool/people`）。
  - 做法：统一账号模式下工具角色给“管理员”422“管理员只由配置 admins 给”；改已有人员的工号要 5 级，不到返回 403，message 照 2.3 节的写法“改已有人员的工号需要 5 级（管理员），你现在是 3 级（测试组长）”；新加一个带工号的人照旧 3 级，人员 id 按 1.8 取，默认角色见 3.4。选人模式不变。
  - 验收：H-25 ①③、H-26 ①。
  - 测试：“F-07 / H-25”“F-02 / H-26”。
  - 功能：F-07、F-02。

- [x] 3.3 导入：所在池空着、管理员、工号、第一次导入
  - 文件：`src/server/routes/imports.ts`；`src/io/diff.ts`、`src/io/dedupe.ts`、`src/io/validate.ts`。
  - 做法：① 两种模式都改：人员表新加的人所在池空着，按不占池导入，所在组不看，问题清单给这一行提醒“所在池空着，按不占池导入。要占池，在表里填所在池，或导入以后在“人力 · 名单”里调进池”；已有的人空着照旧不改；不占池的新人照旧要填工具角色。原来“新加的人不填所在池是错误”的测试按这条改。② 统一账号模式：确认导入要登录、不低于 4 级，空库也一样（D-59 的空库例外只在选人模式），写入人记导入的人；工具角色里的“管理员”谁导都不采用，进问题清单“管理员只由配置 admins 给”，同一格其余角色照常；改已有人员的工号（含按姓名补工号，D-104）要 5 级，不到的这一行照样认成这个人，工号这一格不采用，进问题清单“改工号要 5 级”，其余格子照常；不查“至少一个 5 级和 4 级”。只校验的预览按当前身份标出这几格不会采用。③ 新增人员的 id 按 1.8 取（2026-12-14 Codex 复核补）。
  - 验收：H-18 ①③④、H-19、H-25 ②④；选人模式的 E-19、E-27、E-28、H-11 照旧。
  - 测试：“F-04 / H-18”“F-04 / H-19”“F-04 / H-25”；H-18 ③ 断言只校验错误 0、提醒 12、人员新增 16，正式导入写 seq 2～39 共 38 条、写入人管理员甲、开发经理乙 4 级。
  - 功能：F-04、F-44。

- [x] 3.4 池的默认角色绕不过门槛（2026-12-14 Codex 复核补）
  - 文件：`src/server/routes/pool.ts`（网页加人）；`src/io/diff.ts`、`src/io/validate.ts`（导入新增人员的工具角色）；网页加人的回执（`src/web/receipt-caption.ts` 或它的纯函数）。
  - 做法：只在统一账号模式。操作人有效等级不到 5 时，新加的人的工具角色先照旧算（网页取所在池的默认；导入照 D-153，填了和默认不同的不采用、取默认）；得到的默认角色（SE、开发、测试）按当前对应表的等级达到 `join.approveFromLevel` 的，不给，工具角色留空；表里填了和默认一样的也一样。人照样加、照样进池。网页回执后面加一句“{角色}现在是 {N} 级，要管理员批，没有给{人名}：请他登录以后申请，或由管理员给。”；导入的问题清单这一行给提醒“{角色}是 {N} 级，要管理员批，没有给：请本人登录以后申请，或由管理员给”，这一行照常导入。5 级不受限；不自动生成加入申请。选人模式、默认对应表下行为不变。
  - 验收：H-25 ⑥；H-25 ①、H-11、H-19 照旧。
  - 测试：并进“F-07 / H-25”“F-04 / H-25”；回执和提醒的字逐字断言。
  - 功能：F-07、F-04。

## 4. 第 4 批：网页

依据：说明书 5.1、5.8、5.10、5.11、5.12、5.22 节；D-166 ②⑥⑦⑧⑨⑪；本变更 web-shell 的三条 ADDED，people-view-and-pool 的“人力池维护”。网页这一层没有原型，照说明书各节的字写，样式复用现有部件（右侧抽屉、琥珀小标签、回执、“要你处理的”一行）。

- [x] 4.1 顶栏和身份菜单
  - 文件：`src/web/index.tsx`（顶栏身份、身份菜单），需要时拆出 `src/web/*.ts` 的纯函数。
  - 做法：按 `GET /session` 的 `loginMode`、`account`、`person`、`level`、`admin`、`request` 写三种状态：“登录”（点了跳 `loginMode.url`）；“{姓名} · 还没加入”（点开是工号和“加入看板”）；名单里的人写姓名，点开是工具角色和等级（`admins` 里的人多一个“管理员”），下面“申请角色”（5 级没有），有待批的换成“待批：{角色} · {日子}提交”和“撤回”。统一账号模式下不出选身份框、没有“换身份”。写操作按钮：没登录的跳登录，不在名单里的打开加入看板框，加入以后回到原来的操作。
  - 验收：web-shell“统一账号模式的顶栏、加入看板和申请角色”的三个场景。
  - 测试：把三种状态的字抽成纯函数测；测试名写“F-01 / H-20”“F-01 / H-23”。
  - 功能：F-01、F-40。

- [x] 4.2 加入看板框、申请角色框和回执
  - 文件：`src/web/index.tsx`；回执的字放 `src/web/receipt-caption.ts` 或新的纯函数。
  - 做法：照 5.10 节“加入看板框”“申请角色框”：工号、姓名只读（没给姓名的是必填输入框）；九个角色复选框，后面写“N 级”，达到门槛的加琥珀“要管理员批”；附言一行；同名时框顶琥珀行；至少勾一个才能提交；申请角色框里已有的勾着、灰显、写“已有”。回执照 5.12 节“第二版写操作的回执”里加入那一行的五种写法和撤回“已撤回申请：{角色}。”。
  - 验收：H-20 ②、H-22、H-23、H-24 ① 的回执字一字不差。
  - 测试：回执纯函数逐种断言。
  - 功能：F-01。

- [x] 4.3 首页
  - 文件：`src/web/index.tsx` 的首页；`src/web/v2-view.ts` 的“要你处理的”。
  - 做法：照 5.11 节“统一账号模式下另有三种”：没登录的提示和“登录”；不在名单里的“加入看板”一块（等批、被驳回的写法）；名单里只有 `admins` 的人时管理员只看到“先导入人员表”和导入入口（取代选人模式“空库”一行）。管理员的“要你处理的”加加入申请一行（1 条、多条两种写法，最多列 5 条，重名的写“{姓名}：重名，等你确认”，去处是“待批的申请”）。
  - 验收：web-shell“统一账号模式的首页”的两个场景；H-19 V199 的首页。
  - 测试：“要你处理的”那一行用纯函数测，测试名写“F-43 / H-21”。
  - 功能：F-43。

- [x] 4.4 设置 · 角色和等级的“待批的申请”
  - 文件：`src/web/index.tsx` 的设置页“角色和等级”页签。
  - 做法：照 5.22 节：只在统一账号模式、只给 5 级；块标题、每行的写法、“重名”标签；点一行开抽屉，“批”“驳回”（原因必填）；重名的三选一（那人有工号的灰显，写“他已有工号 {工号}”；另起显示名要填）；空的那句；“看已处理的 ▾”。块 1 的“管理员”一行写“5 · 由配置 admins 给”，不能改，下一行列 `admins` 里的人；其余角色只能选 0～4。
  - 验收：web-shell“设置页的待批的申请”的两个场景；H-24 ②④ 网页上走一遍。
  - 测试：行的字用纯函数测，测试名写“F-01 / H-24”。
  - 功能：F-01、F-02。

- [x] 4.5 人力 · 名单的抽屉
  - 文件：`src/web/index.tsx`（或 `src/web/people-board.tsx`）的名单抽屉。
  - 做法：统一账号模式下不到 5 级的人工号只读；工具角色里没有“管理员”；`admins` 里的人工具角色一格后面标“管理员（配置）”，改不了，悬停写“由配置 admins 给”。自己加入的人在“不占池”一组。
  - 验收：H-25 ① 的网页一半。
  - 测试：抽屉里可编辑项的纯函数测，测试名写“F-07 / H-25”。
  - 功能：F-07。

## 5. 第 5 批：模板资源、验收脚本和走查

- [x] 5.1 服务端的模板资源
  - 依据：proposal 的 Impact“模板”一行；《模板说明》第 5、12 节。
  - 依赖：`docs/输出/输入模板.xlsx` 已按 `docs/输出/生成输入模板.py` 重新生成（2026-12-14 已做，不在本清单里做）。
  - 做法：把它拷成 `assets/template.xlsx`，两份逐字节相同。表、列、表头、下拉、公式都没变，只有人员表批注和填写说明的文字变了，读模板的代码不用改。
  - 验收：`GET /downloads/template` 下载的文件和 `docs/输出/输入模板.xlsx` 一样；拿它只校验，结果同改之前。
  - 测试：`scripts/build.test.mjs` 照旧过。

- [x] 5.2 验收脚本的用例数
  - 文件：`scripts/check-acceptance.mjs`。
  - 做法：只改两个写死的数：第 13 章的用例总数 160 → 171、有效数 149 → 160（第 21、24 行附近）；取消的 11 条那个集合不变，校验的做法不变。
  - 验收：`npm run check:acceptance` 通过，H-18～H-28、O-09、O-10 都在测试名里找得到。

- [x] 5.3 全量检查和本机走查
  - 做法：跑 `npm test`、`npm run typecheck`、`npm run build`、`npm run check:acceptance`，都要过；`node dist/capboard-server.cjs verify --config local-prod.json --trial-config local-trial.json` 照旧通过（`local-prod.json` 没配插件，是选人）。另起一份外网本机的正式配置（不提交），配模拟账号插件的源码路径和 `admins: ["V900"]`，空库启动，用浏览器走一遍：V900 登录 → 导入 d1.xlsx → 另一个工号登录加入“开发” → 再一个工号申请“开发组长” → V900 在“待批的申请”里批 → 申请人刷新是 4 级。
  - 提交：开发一方自己提交，提交说明写改了哪几批、改了验收脚本的两个数、换了 `assets/template.xlsx`。不推送。

## 6. 开发检视后补（2026-12-15）

依据：说明书 15.1 节 D-166 末尾的“开发检视补（2026-12-15）”，和它改过的 2.3、5.11、5.22、6.2、6.4、6.6、8.2、10.2 节，13.9 节 H-19、H-23、H-24、H-26、H-27；本变更 specs 里标“2026-12-15 架构师检视”的几处。架构师定的八条里，另三条（重名待批时首页的写法、`GET /session` 的 `request`、进了名单以后的通知）现在的实现已经是这样，只改了文档，不在本批。本批只放要改代码或要补测试的五条。做完跑 `npm test`、`npm run typecheck`、`npm run build`、`npm run check:acceptance`（仍是 171、160，验收脚本不改）。

- [x] 6.1 “看已处理的”里马上生效的申请
  - 依据：说明书 5.22、6.2、8.2 节；web-shell 的“设置页的待批的申请”，http-api 的“统一账号模式的接口”（`GET /join` 一行）。
  - 文件：`src/web/accounts.ts` 的 `doneRow`。
  - 做法：接口不改：提交时就全部马上生效的申请照旧记成已批、`decidedBy` 空，列进 `GET /join?status=done`（现在已是这样）。只改显示：`doneRow` 里状态已批、没有 `decidedBy` 的，这一行“谁批的”写“马上生效”，不写“已批”，如“马上生效 · 3 月 4 日”。批、驳回、撤回三种照旧。
  - 验收：H-23 末尾“看已处理的”和 `GET /join?status=done` 一段。
  - 测试：并进“F-01 / H-23”：接口一半断言 `GET /join?status=done` 有两条，产品那条 status 是已批、`decidedBy` 空；`doneRow` 一半断言产品那条写“马上生效”、没有“已批”。
  - 功能：F-01。

- [x] 6.2 本人填的姓名：记下来，抽屉提醒，批时核对
  - 依据：说明书 2.3 节“重名”一条、5.22、6.2、6.4、8.2 节；identity-and-permissions 的“加入申请的审批和重名”，data-store-and-audit 的“录入记录”“重放得到当前数据”，web-shell 的“设置页的待批的申请”。
  - 文件：`src/server/routes/join.ts`（`POST /join` 的 `prepare`；批的 `resolution.personId` 一段）；`src/data/replay.ts` 的 `join.request`；`src/core/model.ts` 的 JoinRequest；`src/web/accounts.ts` 的 `sameChoice`，`src/web/index.tsx` 的 `JoinDecision`。
  - 做法：① `POST /join`：申请人不在名单里、公司账号没给姓名、姓名取的是请求体 `name` 的，`join.request` 的 payload 带 `nameTyped: true`；其余的不带（重放时没有就当 false）。重放进 JoinRequest 的 `nameTyped`，`GET /join` 照旧整条返回。② 批时带 `resolution.personId` 的：在 `prepare(view)` 里按最新数据核对那人，姓名和申请的 `name` 不同，422“只能认成名单里的{申请的姓名}”（先查这一条）；已有工号的照旧 422“他已有工号 {工号}”。③ 网页抽屉：重名的、`nameTyped` 是 true 的，在“名单里已有{姓名}（…）”下面一行写“姓名是本人填的（公司账号没给），请先核实”。
  - 验收：H-24 ⑤；H-24 ①～④、H-28 照旧。
  - 测试：并进“F-01 / H-24”。接口一半：⑤ 的申请 `nameTyped` 是 true；硬调 `{ personId: '姓名:开发 8' }` 422、原文“只能认成名单里的开发 7”，这条仍待批，数据版本号不变。网页一半（纯函数）：带 `nameTyped` 的多一行提示，①～④ 那几条没有。
  - 功能：F-01。

- [x] 6.3 导入比对工具角色，两边都不看“管理员”
  - 依据：说明书 6.6 节“权限”一行；excel-import-export 的“正式导入”和新场景“统一账号模式下导出再导入不改数据”。
  - 文件：`src/io/diff.ts` 人员一段（`adminCell`、`previous`、`rolesChanged` 那几行）。
  - 核对（现状）：统一账号模式下，表里的“管理员”去掉以后，拿去和库里存着的工具角色比，库里那边没去掉“管理员”。开发经理乙这种存着“开发经理、管理员”的人，原样导回来算工具角色有变化：5 级导入写一条去掉“管理员”的 `person.upsert`，4 级导入多报一条“改工具角色要 5 级”。导出再导入不是 0 条更新，要改代码。
  - 做法：只在统一账号模式（有 `rules`）。算“有没有变化”时库里那边也去掉“管理员”再比：只差“管理员”的算没变化，不写入、不报“改工具角色要 5 级”。别的角色有变化、照常写入的（5 级），写入的工具角色把库里存着的“管理员”加回去，不去掉。表里的“管理员”照旧不采用、进提醒“管理员只由配置 admins 给”。导出不改。选人模式不变。
  - 验收：H-19 末尾的导出再导入；H-18 ③、H-11、E-03、E-27 照旧。
  - 测试：并进“F-04 / H-19”：管理员甲导出当前数据，原样只校验、再正式导入，断言各表新增 0、更新 0，开发经理乙一行只有提醒“管理员只由配置 admins 给”、没有“改工具角色要 5 级”，数据版本号不变，开发经理乙存着的仍是“开发经理、管理员”。同一个测试再导入一份把开发经理乙改成“开发经理、开发组长”的，断言写入的工具角色是“开发经理、开发组长、管理员”。
  - 功能：F-04。

- [x] 6.4 5 级的人调 `POST /join` 返回 422
  - 依据：说明书 8.2 节 `POST /join` 一行；identity-and-permissions 的“加入看板和申请角色”，http-api 的“统一账号模式的接口”和新场景“5 级的人不走加入申请”。
  - 文件：`src/server/routes/join.ts` 的 `POST /join`。
  - 核对（现状）：没有拦。`admins` 里的人调 `POST /join` 选“开发”，按门槛马上加上开发（写 `join.request` 和 `person.upsert`）；选门槛以上的进待批、通知管理员自己。要改代码。
  - 做法：请求时的有效等级是 5 的（统一账号模式下就是 `admins` 里的人），写入以前返回 422“你是 5 级，直接在“人力 · 名单”里改工具角色”，不写入。撤回、批、驳回不受影响。网页不用改：5 级的身份菜单本来就没有“申请角色”。
  - 验收：H-26 ①。
  - 测试：并进“F-02 / H-26 ① ②”：管理员甲调 `POST /join` 选“开发”，断言 422 和原文，数据版本号不变。
  - 功能：F-01、F-02。

- [x] 6.5 `admins` 前后带空格拒绝启动；`join.approveFromLevel` 两种模式都查
  - 依据：说明书 10.2 节 `admins`、`join.approveFromLevel` 两行；ops-cli-and-deploy 的“配置和两个实例”。
  - 文件：`src/server/config.ts` 的 `adminList`、`approveFrom`。
  - 核对（现状）：`join.approveFromLevel` 在 `readConfig` 里不分模式检查，选人模式配 0 已经拒绝启动（`serve`、`selfcheck`、`verify` 都走 `readConfig`），只补测试。`admins` 现在只拒绝全是空白的（“admins 里有空的工号”，没说是哪一个）；前后带空格的（如 `" V900"`）照收，登录时按工号原样比，这个管理员永远认不出。要改代码。
  - 做法：`admins` 逐个查，N 从 1 数：空字符串或只有空格的，报“admins 里第 {N} 个工号是空的”；前后带空格的（`trim()` 以后和原值不同），报“admins 里第 {N} 个工号“{工号}”前后带空格”；重复的照旧“admins 里有重复的工号：{工号}”。拒绝的写法同 1.3。
  - 验收：H-27 ⑦⑧；H-27 ①～⑥ 照旧。
  - 测试：“F-17 / H-27”的 `refused` 加两种：⑦ 不配 `plugin`、不配 `admins`，`join: { approveFromLevel: 0 }`，原因“join.approveFromLevel 要是 1～5 的整数”；⑧ 模拟账号插件，`admins: ['V900', ' V901']`，原因“admins 里第 2 个工号“ V901”前后带空格”。`serve`、`selfcheck` 都断言。
  - 功能：F-17。

## 7. 顺带修（2026-12-15）

依据：说明书 15.1 节 D-167，5.7 节、13.4 节 E-14 ②；本变更 excel-import-export 的“导出当前数据”。三条都和统一账号无关、早就有（第 4 批以前或第 4 批就有），开发检视时查出，用户 2026-12-15 定修，并进本变更一起归档。7.1 改了说明书和 specs；7.2、7.3 只改实现，说明书、specs 不改。1～6 批不动。做完跑 `npm test`、`npm run typecheck`、`npm run build`、`npm run check:acceptance`（仍是 171、160，验收脚本不改）。

- [x] 7.1 导出时开发人数是 0 的事务，开发那几列写空
  - 依据：说明书 5.7 节（2026-12-15 一段）、D-167、E-14 ②；excel-import-export 的“导出当前数据”。
  - 文件：`src/io/legacy-projection.ts` 的 `legacyItem`。导入那边（`src/io/validate.ts`、`src/io/diff.ts`）、`src/io/export.ts` 不改。
  - 核对（现状）：有 `decision` 的事务，`legacyItem` 用开发承接算 `devPeople`（人数从 0 加起）、`devDaysEach`（天数从 0 取最大），没有开发承接、或开发承接都没填人数时都是 0，导出写 0。导入时 `validate.ts` 的 `positive` 里有 `devPeople`，0 报“并行开发人数输入有误”，这一行不采用。网页上刚提、还没接纳的需求（承接是空的）、设成仅跟踪的需求（`item.track` 清空承接）、开发承接都是没填人数的意向的，导出再导入都碰上。E-14 现有的测试只用了 D1，D1 每条事务都有开发承接，没测到。
  - 做法：有 `decision` 的事务，开发承接的人数加起来是 0 的，`devPeople`、`devDaysEach`、`devNames`、`remainingAsOf` 都给 `undefined`（导出写空格）；人数大于 0 的照旧。测试那几列（`testPeople`、`testDaysEach`、`testNames`）照旧，没有测试承接的照样写 0（导入接受 0）；`startDate`、`status`、`cloud` 照旧。没有 `decision` 的事务照旧原样输出。`diff.ts` 也拿 `legacyItem` 比已有事务：表里空着的格子不比（D-60），所以原样导回不报错、不多出提醒；有人在这几格里填了数的，照旧提醒“已转成承接的列不采用”，不用另改。
  - 验收：E-14 ②；E-14 ①、E-28、H-19 的导出再导入，E-03、E-04（导入时也拿 `legacyItem` 比）照旧；体验实例冒烟第 6 条照旧。
  - 测试：并进 `test/imports.test.ts` 的“E-14 / E-15 …”那个测试，接在原样导入那几行后面（测试名不改，已带 E-14）：产品甲 `POST /items` 提一条需求（只填名称和总工作量，类型需求、紧急程度普通），断言是 SW-0007、数据版本号 39；开发经理乙 `POST /items/SW-0006/track`，数据版本号 40。再导出，`readXlsx` 读出来事务表 7 行，第 7、8 行（SW-0006、SW-0007）的 `devPeople`、`devDaysEach`、`devNames`、`remainingAsOf` 都是 null，`testPeople`、`testDaysEach` 是 0。拿这份文件只校验、再正式导入，两次都断言 `errors` 是 0，各表 `added`、`updated`、`skipped` 都是 0，事务 `unchanged` 是 7，问题清单里没有第 7、8 行；正式导入以后数据版本号仍是 40。用改之前的 `legacy-projection.ts` 跑，只校验那一步 `errors` 是 2（第 7、8 行“并行开发人数输入有误”），这个测试要失败；改了以后过。
  - 功能：F-05。

- [x] 7.2 “待批的申请”快速换一条，抽屉带着上一条的状态
  - 依据：说明书 5.22 节（点一行开抽屉，批、驳回、重名三选一）；web-shell 的“设置页的待批的申请”。说明书、specs 不改。
  - 文件：`src/web/index.tsx` 设置页“待批的申请”里打开抽屉的那一行（`open`）和 `JoinDecision`。`src/web/feedback.tsx` 的 `DrawerLayer` 不改。
  - 核对（现状）：抽屉关上以后，`DrawerLayer` 把旧内容留 160 毫秒给收起动画（`retained`）。这期间点开另一条申请，新的 `JoinDecision` 和留着的旧的在同一个位置、同一种组件，Preact 复用旧组件，`mode` 等状态带了过来。先开重名的（`mode` 是 'same'），关掉马上开不重名的，点“批”时取 `row.sameAs.id` 报 `TypeError`：页面没反应、不写入，也没有任何提示。反过来先开不重名的、再快速开重名的，`mode` 还是 'approve'，“批”不带 `resolution`，服务端 422，不会写错。第 4 批就有，不是第 6 批改出来的。
  - 做法：写成 `env.drawer(<JoinDecision key={row.id} …/>)`，换一条申请就重新挂一个组件，状态从这条申请算起。也可以用等效的做法，但不改 `DrawerLayer` 的收起动画和别的抽屉。别的抽屉有没有同样的问题不在本条，发现了提出来，由架构师定。
  - 验收：下面的走查。H-24 ①～⑤ 照旧。
  - 测试：仓库里没有网页组件的测试环境，不为这一条加依赖，用走查验。统一账号模式（模拟账号插件，`admins: ["V900"]`），照 H-24 的做法造一条重名的待批申请、一条不重名的；V900 打开“设置 · 角色和等级”。① 点重名的一行，关掉抽屉，160 毫秒内点不重名的一行（手点不稳的，在浏览器控制台里点抽屉的“关闭”，再用 `setTimeout` 隔 50 毫秒点下一行）：抽屉写的是不重名那条，没有三选一；点“批”出回执，这条批了，控制台没有报错。② 反过来，先开不重名的、关掉马上开重名的：三选一默认选中的和隔一会儿再点开时一样，“批”照常。③ 同样的步骤在改之前的代码上做一遍，① 点“批”没反应、控制台报 `TypeError`，用来确认走查真碰到了这 160 毫秒。
  - 功能：F-01、F-02。

- [x] 7.3 所有抽屉：收起动画期间打开下一个，不复用上一个的状态（2026-12-15 加，用户定修）
  - 依据：同 7.2 的根因，说明书、specs 不改。检视会话复查第 7 批时，在选人模式 D1 的排序会上复现：A 是刚提的需求，在 A 的承接抽屉里填了承诺的前提、加了一行开发承接，关掉后 160 毫秒内打开 B，标题是 B、内容是 A 的，点“确认分配”以后前提写进了 B 的接纳记录、那行开发承接成了 B 的承接，回执正常；A 有已存承接的，保存 422“没有承接 …”。读代码看，试算抽屉（`Trials`，第一版页面才打开）会带着上一条的外部依赖、云侧条件和未提交的试算结果。
  - 文件：`src/web/feedback.tsx` 的 `DrawerLayer`。7.2 加的 `key` 留着不用删。
  - 做法：在共用的 `DrawerLayer` 里修一次，不去十几个 `env.drawer(...)` 调用点逐个加 `key`：每次打开抽屉（关着或正处在收起动画里时来了新内容），给内容换一个新的 key（如递增的计数，套一层带 key 的 Fragment），留着做动画的旧内容用它原来的 key，新内容就不会复用旧组件。收起动画、焦点进出、点遮罩关闭都照旧。打开以后同一个抽屉里再调 `env.drawer` 换内容的（先查有没有这种用法），也按换了一个抽屉处理，从新内容算起；如果有地方靠“原地换内容保留状态”，列出来报架构师，不要自己改行为。
  - 验收：下面的走查；原有测试照旧。
  - 测试：没有网页组件测试环境，不加依赖，用走查验，办法同 7.2（控制台点“关闭”，`setTimeout` 隔 50 毫秒点下一个）。① 选人模式 D1，排序会：A 用刚提的需求（先在网页上提一条），在 A 的承接抽屉里填前提、加一行开发承接，不保存，关掉，50 毫秒内打开 B：抽屉里是 B 自己的承接和前提，没有 A 填的；在 B 上点“确认分配”，库里 B 的承接和接纳记录只有 B 的，A 的没写进去。再换成 A 有已存承接的，保存不再 422。② 7.2 的走查重做一遍，照旧通过。③ 有第一版数据可走的，试算抽屉从 A 快速换到 B，外部依赖、云侧条件是 B 的；没有第一版数据的，读代码说明为什么也修好了。④ 在改之前的代码上做一遍 ①，确认能复现写错。
  - 功能：F-11、F-36、F-37。
