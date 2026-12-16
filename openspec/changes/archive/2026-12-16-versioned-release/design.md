## Context

依据：说明书 D-169（15.1 节），10.3、10.5、10.7 节，第 11 章开头，8.1、8.3 节，13.6 节 O-01、O-06；《二次开发说明书》1.5、2.1 节和第 7 章；《发布说明》。

现状（2026-12-16 核对）：

| 地方 | 现在 |
|---|---|
| 版本号 | `package.json` 第 3 行 `"version": "0.2.0"`，`package-lock.json` 第 3、9 行同；`src/version.ts` 从 `package.json` 取 `VERSION`，`SCHEMA_VERSION = 2`。别处没有写死的程序版本号（测试里的 `app_version` 取值是测试数据，不算） |
| `/version` | `src/server/build-info.ts` 的 `buildInfo`：`version`、`cliVersion: { min: VERSION, max: VERSION }`、`builtAt`（构建时注入，源码直接跑是 null）、`nodeMajor`、`schemaVersion`；`src/server/http.ts` 的 `GET /version` 返回它加 `instance` |
| CLI 兼容 | `src/cli/client.ts` 的 `compatible()` 取 `cliVersion.min/max`，`compare()` 三段都比；所以只有三段完全一样才兼容。`src/cli/index.ts` 每条命令先调它；`version` 命令打印“CLI x，服务端 y（地址，实例），兼容” |
| 服务端 `selfcheck` | `src/server/ops/commands.ts` 的 `checkedStore` 先加载插件，打印插件一行、管理员一行，最后“自检通过：……”，不打印程序版本。`selfcheck` 和 `verify` 第 2 步都用它。`serve` 的启动日志有 `version` |
| 构建 | `scripts/build.mjs` 写到 `process.argv[2]`（默认 `dist/`）：`capboard.cjs`、`capboard-server.cjs`、两份配置样例、`plugins/gateway-header.cjs`。没有打包命令；`.gitignore` 没有 `/release/` |
| 文档 | `docs/` 下的文件名、目录名有中文，有二进制文件；库里是 `\n` 换行。本机 `core.autocrlf=true`、没有 `.gitattributes`，现在工作区也是 `\n`（`git ls-files --eol` 是 `i/lf w/lf`），但新检出的文件会变成 `\r\n` |

## Goals / Non-Goals

| 目标 | 不做 |
|---|---|
| 看版本号就知道要不要改插件、改配置 | 不维护旧版本 |
| 版本号在 `/version`、服务端 `selfcheck` 第一行、CLI `version` 三处看得到 | 网页不显示版本号 |
| 发布件能核对、能对上提交、带文档 | 不签名，不做自动升级 |
| 只用 Node.js 自带的模块和系统的 `git`、`tar` | 不加依赖，不用 zip |

## Decisions

| 决定 | 理由 | 依据 |
|---|---|---|
| CLI 按 `/version` 的 `version` 第一段判断兼容，去掉 `cliVersion` | 规则就是“第一段相同就兼容”，不用服务端另给范围；两处规则一处写。1.0.0 以前不算发布，去掉字段不算不兼容的改动。以后 `version` 字段不改、不去掉 | D-169 ②，8.1、8.3、10.7 节 |
| 比较版本号写成一个纯函数，导出给测试 | 规则要单测（O-01 ②）；不是三段数字的（如 `1.0`、`1.0.0-rc1`、空）一律不兼容，不猜 | 13.6 节 O-01 |
| 服务端 `selfcheck` 第一行打版本，在加载插件以前 | 回退前要对停着的 `.prev` 看版本号；插件不能用、库打不开时也要先看到是哪一版。`verify` 第 2 步用同一个函数，跟着打 | D-169 ②，10.5 节 |
| 构建时间为 null（源码直接跑）只打 `capboard <版本>` | 发布件一定有构建时间；源码跑的测试不能因此失败 | 8.3 节 |
| 压缩包用 tar.gz，系统 `tar` 打 | 内网服务器是 Linux，`tar` 一定有，`unzip` 不一定；Windows 10 以上自带 `tar`；Node.js 没有内置 zip | D-169 ③，10.3 节 |
| `tar` 在 `release/` 里用相对路径打 | GNU tar 会把 `C:` 这样的盘符当成远程主机；相对路径两边都行 | 10.3 节 |
| `docs/` 只放 `git ls-files docs` 列出的，内容取当前提交里的（`git cat-file --batch`），不从工作区拷 | 被忽略的文件（Office 临时文件 `~$*`）不进包；工作区的换行跟着 `core.autocrlf` 和检出的时机变，取提交里的，哪台机器打都一样 | 10.3 节 |
| 工作区不干净、发布说明没有这一节或还写着“发布时填”就拒绝，什么都不写 | 包要能对上一个提交；发布说明必须先写好 | D-169 ③④ |
| 版本号只取 `package.json`，打包命令不改它 | 改版本号是开发的一次提交，打包前就提交好 | D-169 ④ |

## Risks / Trade-offs

| 风险 | 怎么办 |
|---|---|
| Windows 自带的 `tar`（bsdtar）存中文文件名，Linux 的 GNU tar 解出来可能乱码 | tasks 3.3 手工验收用另一个 `tar`（Git Bash 或 WSL 的 GNU tar）解一次，核对中文文件名和 `sha256sum -c`。乱码就停下，报架构师定（如改在 Git Bash 里打包），不要自己换做法 |
| 同一版本再打一次，构建时间不同，SHA-256 也不同 | 打包命令先删掉这个版本的旧目录和压缩包；以最后一次打印的为准，贴到 Release 上的就是它 |
| `docs/` 有九兆多，压缩包变大 | 可以接受；内网要的就是这一版对应的文档 |
| 旧 CLI（0.2.0）连新服务端，找不到 `cliVersion`，报不兼容 | 预期的：0.x 不算发布，内网没有部署过；CLI 和服务端照旧一起换 |

## Open Questions

无。拿不准的提给架构师。
