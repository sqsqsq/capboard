这份任务清单写给开发一方。开发一方自己提交，只提交自己改的；不推送，不打 tag，不建 GitHub Release（这三样只由用户手工做）。怎么干活：

- 先读：`CLAUDE.md`；说明书 D-169（15.1 节）和它改过的 8.1、8.3、10.3、10.5、10.7 节、第 11 章开头；13.6 节 O-01、O-06 和冒烟清单第 1 条；《二次开发说明书》2.1 节；《发布说明》；本变更的 `proposal.md`、`design.md`、`specs/`。
- 按批次顺序做，做完一批再做下一批。行号会挪，以函数名为准。
- 计算规则、库结构、配置项、权限、网页不改；不加依赖。不改说明书、`openspec/specs/`、`docs/`；说明书和本变更对不上、或者拿不准的，提出来由架构师定。
- 每批做完跑 `npm test`、`npm run typecheck`、`npm run build`，都要过；最后一批再跑 `npm run check:acceptance`（用例编号不加，仍是 171 个、有效 160 条，脚本不改）。
- 测试名写功能编号和用例编号（如“F-16 / O-01 ② …”）。每条新测试都先用改之前的代码跑一次，确认它失败（下面写了失败在哪），再改代码。

## 1. 第 1 批：版本号和兼容

依据：说明书 8.1、8.3、10.7 节，第 12 章“兼容性：客户端版本”；D-169 ②；13.6 节 O-01、O-06 ②；本变更 ops-cli-and-deploy 的“CLI 的通用规则”“自检”“版本号和兼容”，http-api 的“接口的通用约定”。

- [ ] 1.1 版本号改成 1.0.0
  - 文件：`package.json`；`package-lock.json`。
  - 核对（现状）：`package.json` 第 3 行 `"version": "0.2.0"`；`package-lock.json` 第 3 行和第 9 行（`packages[""]`）也是 `"0.2.0"`。`src/version.ts` 的 `VERSION` 取 `package.json`，别处不写死。测试里的 `'3.0.0'`、`'0.1.0'` 之类是库里 `app_version` 的测试数据，不是程序版本号，不动。
  - 做法：三处都改成 `1.0.0`，手改，不跑 `npm install`、`npm version`。
  - 验收：`npm run build` 以后 `node dist/capboard-server.cjs selfcheck --config <临时配置>` 第一行是 `capboard 1.0.0，构建于 …`（1.3 做完以后）；`GET /version` 的 `version` 是 `1.0.0`。
  - 测试：不单写（版本号每次发布都改，不在测试里写死）；1.2、1.3 的测试从 `package.json` 取版本号。
  - 功能：F-17。

- [ ] 1.2 CLI 按版本号第一段判断兼容；`/version` 去掉 `cliVersion`
  - 文件：`src/version.ts`；`src/cli/client.ts` 的 `compatible()`、`compare()`；`src/server/build-info.ts` 的 `buildInfo`。
  - 核对（现状）：`build-info.ts` 第 9 行 `cliVersion: { min: VERSION, max: VERSION }`；`http.ts` 的 `GET /version` 返回 `{ ...buildInfo, instance }`。`client.ts` 第 40～48 行 `compatible()` 取 `info.cliVersion.min/max`，不是字符串或 `compare()` 出了范围就抛 `CliError(3, "CLI 版本 x，服务端要求 y～z，请从 <base>/downloads/cli 更新")`；第 52～56 行 `compare()` 三段都比。所以现在只有三段完全一样才兼容。`src/cli/index.ts` 第 41 行每条命令先调 `compatible()`；`version` 命令（第 44 行）打印“CLI x，服务端 y（地址，实例），兼容”，`--json` 原样输出 `/version` 的返回。`verify` 第 4 步（`src/server/ops/commands.ts` 的 `verify`）也调 `compatible()`。
  - 做法：
    - `src/version.ts` 加一个纯函数，如 `sameMajor(cli: string, server: unknown): boolean`：两边都是三段数字（`/^\d+\.\d+\.\d+$/`）且第一段相同才是 `true`；`server` 不是字符串、是 `1.0`、`1.0.0-rc1`、空的都是 `false`。
    - `compatible()` 改用它，比 `VERSION` 和 `info.version`；不兼容抛 `CliError(3, \`CLI 版本 ${VERSION}，服务端版本 ${info.version ?? '未知'}，第一段不同，不兼容。请从 ${base}/downloads/cli 更新\`)`。删掉 `compare()`。
    - `buildInfo` 去掉 `cliVersion`，其余字段不动。
  - 验收：O-01 ①②（说明书 13.6 节）；本变更 ops-cli-and-deploy 的“版本比较的单元测试”。
  - 测试：
    - 新文件 `test/version.test.ts`：“F-16 / O-01 版本号第一段相同才兼容”，按 spec 场景“版本比较的单元测试”的八组断言。改之前没有这个函数，导入就失败。这个文件会被 `build.mjs` 内嵌进服务端，`verify` 第 1 步也跑它，所以只用纯函数，不起服务。
    - 改 `scripts/ops.test.mjs` 的“O-01 CLI 版本不兼容时退出 3，提示更新地址”（第 18～33 行）：版本号从 `package.json` 取，记第一段 `major`。假服务端改成不带 `cliVersion`、带 `instance: '正式'`。① 返回 `version: \`${major + 1}.0.0\``：退出码 3，stderr 匹配 `/第一段不同，不兼容。请从 .*\/api\/v1\/downloads\/cli 更新/`。② 返回 `version: \`${major}.99.0\``：退出码 0，stdout 是 `CLI <版本>，服务端 ${major}.99.0（<地址>，正式），兼容`。测试名改成“F-16 / O-01 ①② CLI 和服务端版本号第一段不同退出 3，第一段相同兼容”。改之前：② 因为没有 `cliVersion` 退出 3，断言失败。
  - 功能：F-16。

- [ ] 1.3 服务端 `selfcheck` 第一行打印版本
  - 文件：`src/server/ops/commands.ts` 的 `checkedStore`。
  - 核对（现状）：`checkedStore`（第 71～101 行）第 73 行先加载插件，第 77～79 行打印插件一行（和管理员一行），第 94 行打印“自检通过：……”，不打印程序版本。`selfcheck`（第 103 行）和 `verify` 第 2 步（第 229～230 行，先打 `2/4 正式配置自检`）都用它。`serve` 不用它，启动日志里已有 `version`（第 197 行）。配置读错（如“体验实例不能配置 plugin”）在 `src/server/index.ts` 第 29 行 `readConfig` 就报了，走不到 `checkedStore`，不用管。
  - 做法：`checkedStore` 的第一句、加载插件以前，打印 `buildInfo.builtAt ? \`capboard ${buildInfo.version}，构建于 ${buildInfo.builtAt}\` : \`capboard ${buildInfo.version}\``。构建时间原样打（ISO 字符串，和 `/version` 的 `builtAt` 一字不差）。
  - 验收：O-06 ②（说明书 13.6 节）；本变更 ops-cli-and-deploy 的“自检第一行是版本”“三处的版本号一样”。O-03、O-10、H-27 照旧通过（`test/accounts.test.ts` 第 145 行、`test/ops.test.ts` 第 124～131 行的断言不锚定第一行，不受影响；跑一遍确认）。
  - 测试：
    - 改 `test/ops.test.ts` 的“O-10 插件不能用时 serve 和 selfcheck 都拒绝”：前三种（正式实例）跑 `selfcheck` 时，加断言 `error.stdout` 第一行是 `capboard <package.json 的版本号>`（源码跑没有构建时间；从内嵌测试跑的有，所以用 `/^capboard <版本>(，构建于 \S+)?$/` 匹配第一行）。改之前第一行是“服务端插件 …”或空，失败。
    - 改 `scripts/ops.test.mjs` 的“O-02 / O-03 / O-04 / O-06 / O-07 …”（第 35～117 行），测试名加“O-06 ②”：起正式实例以后，调 `GET ${prod.address}/api/v1/version`，断言 `version` 等于 `package.json` 的版本号、`builtAt` 是字符串、没有 `cliVersion`；第 108 行停正式实例以后（不和服务同时跑）跑 `node server selfcheck --config formalConfig`：第一行等于 `capboard ${version}，构建于 ${builtAt}`；`verify` 的 stdout（第 64 行）也含这一行；`capboard version --server ${prod.address}` 的 stdout 含 `服务端 ${version}`；第 110 行拷出 `capboard-server.prev.cjs` 以后、启动以前，跑 `node capboard-server.prev.cjs selfcheck --config formalConfig`，第一行版本号的第一段和 `version` 的相同。改之前 `cliVersion` 还在、`selfcheck` 第一行是插件，失败。
    - `scripts/rehearsal.test.mjs` 里旧 CLI 只连旧服务端（第 140 行），新 CLI 只连新服务端，不受影响；跑一遍确认。
  - 功能：F-17。

## 2. 第 2 批：打包命令

依据：说明书 9.3、10.3、10.7 节，第 12 章“兼容性：系统”；D-169 ③④；本变更 ops-cli-and-deploy 的“发布压缩包和打包命令”“发布包”；`design.md` 的决定和风险。

- [ ] 2.1 `npm run release`
  - 文件：新文件 `scripts/release.mjs`；`package.json` 的 `scripts` 加 `"release": "node scripts/release.mjs"`；`.gitignore` 加一行 `/release/`。
  - 核对（现状）：没有打包命令；`.gitignore` 有 `/dist/`，没有 `/release/`。`scripts/build.mjs` 第 12 行输出目录取 `process.argv[2]`，默认 `dist/`；写出 `capboard.cjs`、`capboard-server.cjs`、`local-prod.json`、`local-trial.json`、`plugins/gateway-header.cjs`（第 63～70 行）。`docs/` 下有中文的目录名、文件名，有二进制文件（.xlsx、.png、.jpg）。本机 `core.autocrlf=true`，没有 `.gitattributes`。
  - 做法：只用 Node.js 自带的模块和系统的 `git`、`tar`（`node:child_process` 的 `execFileSync`，不经过 shell），不加依赖。依次：
    1. 版本号取 `package.json`，不是 `/^\d+\.\d+\.\d+$/` 的拒绝。
    2. `git status --porcelain` 有输出的拒绝（列出前几行）。
    3. 读 `docs/输出/发布说明.md`：没有一行正好是 `## <版本>` 的拒绝；这一节（从这一行到下一个以 `## ` 开头的行或文件末尾）里有“发布时填”的拒绝。
    4. 拒绝时打印原因、退出码 1，不建 `release/`、不写任何文件。1～3 写成导出的纯函数，如 `refusals({ version, status, notes })` 返回原因的数组，空数组就是通过。
    5. 删掉 `release/capboard-<版本>/` 和 `release/capboard-<版本>.tar.gz`（有就删）。
    6. 跑 `node scripts/build.mjs release/capboard-<版本>`（用 `process.execPath`，`cwd` 是仓库根目录）。
    7. `docs/`：`git ls-files -z docs` 列出的文件，内容取当前提交里的（`git cat-file --batch`，输入每行 `HEAD:<路径>`，按“`<oid> blob <大小>`、内容、换行”读出来），写到 `release/capboard-<版本>/` 下同样的路径。不从工作区拷：工作区的换行跟着 `core.autocrlf` 和检出的时机变，取提交里的，哪台机器打都一样。
    8. 写 `SHA256SUMS`：目录里除它自己以外的每个文件一行，`<小写十六进制>  <相对路径>`（两个空格，路径用 `/`），按路径字符串排序，`\n` 换行，UTF-8。写成导出的函数，如 `sha256sums(dir)` 返回文件内容。
    9. 在 `release/` 里跑 `tar -czf capboard-<版本>.tar.gz capboard-<版本>`（`cwd: release/`，只用相对路径：GNU tar 会把 `C:` 当成远程主机）。
    10. 打印三行：压缩包路径、它的 SHA-256、`git rev-parse HEAD` 的提交号。
    - 只在直接运行时执行上面的流程（`import.meta.url === pathToFileURL(process.argv[1]).href`），被测试导入时不执行。
  - 验收：本变更“发布压缩包和打包命令”的三个场景（3.3 手工做）；`git status` 不显示 `release/`。
  - 测试：见 2.2。
  - 功能：F-17。

- [ ] 2.2 打包命令的测试
  - 文件：新文件 `scripts/release.test.mjs`（`npm test` 的 `scripts/*.test.mjs` 自动带上；不内嵌进服务端）。
  - 做法和断言：
    - “F-17 打包前的检查：版本号、工作区、发布说明”：调 `refusals`。通过：`{ version: '1.0.0', status: '', notes: '…\n## 1.0.0\n\n| 日期 | 2026-12-20 |\n' }` 返回空数组。拒绝：版本号 `1.0`；`status` 是 ` M src/version.ts`；`notes` 没有 `## 1.0.0`；`notes` 只有 `## 1.0.0-rc1` 或 `## 1.0.01`（要整行相等）；`## 1.0.0` 这一节有“发布时填”。不拒绝：“发布时填”只在别的版本的一节（如 `## 1.1.0` 在上面，`## 1.0.0` 已填）。每种拒绝的原因里写明是哪一项。
    - “F-17 SHA256SUMS 的格式和 sha256sum 一样”：临时目录放 `a.txt`（内容 `abc`）、`docs/输出/中文.md`、`plugins/x.cjs`，再放一个旧的 `SHA256SUMS`；调 `sha256sums`：三行，不含 `SHA256SUMS` 自己；`a.txt` 一行是 `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  a.txt`；路径用 `/`、按字符串排序；每行 `\n` 结尾，没有 `\r`。
    - 改之前没有 `scripts/release.mjs`，导入失败。
    - 打包本身（构建、`tar`、要干净的工作区）不进自动化测试，3.3 手工验收。
  - 功能：F-17。

## 3. 第 3 批：收尾和手工验收

- [ ] 3.1 全量检查
  - 跑 `npm test`、`npm run typecheck`、`npm run build`、`npm run check:acceptance`，都要过；`check:acceptance` 仍是 171 个、有效 160 条。
  - 在仓库里跑一次 `npm run release`：工作区有没提交的改动时，拒绝、说清工作区不干净，退出码非 0，没有 `release/` 目录。

- [ ] 3.2 提交
  - 提交 1.1～2.2 的改动。提交以后在仓库里再跑一次 `npm run release`：《发布说明》1.0.0 一节的日期还是“发布时填”，拒绝、说清这一节还没填，没有 `release/` 目录。

- [ ] 3.3 打包的手工验收（在临时克隆里演练）
  - 为什么在克隆里：打包要干净的工作区和填好的发布说明；日期由架构师在真发布时填，开发不改 `docs/`。演练只在临时克隆里改、在克隆里提交，不推送、不回到仓库，做完整个删掉。
  - 步骤（PowerShell，路径换成自己的临时目录）：
    1. `git clone -c core.autocrlf=false <仓库目录> <临时目录>\capboard`；把仓库的 `node_modules` 整个拷进克隆（`Copy-Item -Recurse`，不用联接或符号链接：git 可能把它当成没加进库的文件）。
    2. 克隆里把 `docs/输出/发布说明.md` 1.0.0 一节的“发布时填”改成一个日期，`git commit -am "演练"`。
    3. `npm run release`：打印压缩包路径、SHA-256、提交号；`git status --porcelain` 没有输出。
    4. `(Get-FileHash -Algorithm SHA256 <压缩包>).Hash.ToLower()` 和打印的 SHA-256 一样。
    5. 新建两个空目录，一个用 Windows 自带的 `tar -xzf` 解，一个在 Git Bash（或 WSL）里用它的 `tar -xzf` 解。两边都得到 `capboard-1.0.0/`，中文文件名正常；文件清单是五个发布包文件、`SHA256SUMS`，加上和 `git ls-files docs` 一样的 `docs/`。Git Bash 解出来的中文文件名乱码的，停下报架构师，不要自己换打包的做法。
    6. Git Bash（或 WSL）里进 `capboard-1.0.0/` 跑 `sha256sum -c SHA256SUMS`：每行 OK。
    7. 解开的目录里跑 `node capboard-server.cjs verify --config local-prod.json --trial-config local-trial.json`（8361 端口先空出来）：四步通过，第 2 步第一行 `capboard 1.0.0，构建于 <时间>`。再跑 `node capboard-server.cjs selfcheck --config local-prod.json`：第一行同上。`serve --config local-prod.json` 起来以后，`node capboard.cjs version`：`CLI 1.0.0，服务端 1.0.0（http://127.0.0.1:8360，正式），兼容`；`GET /api/v1/version` 没有 `cliVersion`，`builtAt` 和第一行的时间一样。
    8. 停服务，删掉临时克隆和两个解开的目录。
  - 结果（打印的三行、各步通过与否、用的是哪个 `tar`）写进提交说明或交给架构师；不提交压缩包。
