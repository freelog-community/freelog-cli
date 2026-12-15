# CLI 开发、打包与发布

本页面向仓库维护者，集中说明本地构建、质量检查、版本管理、打包和 npm 发布。安装与使用 CLI 请从 [README](./README.md) 或 [在线使用手册](https://widget-docs.freelog.cn/cli) 开始。

普通开发和文档修改不授权发布。标准发布从固定源码开始；只有明确选择手动简化流程时才使用对应章节，不能把简化打包的结果当作标准验收通过。各包独立管理版本，CLI 的发布 tag 使用 `@freelog/cli@<版本>`。

| 维护任务 | 入口 |
|---|---|
| 安装源码依赖、检查与本地联调 | [离线检查](#安装与离线质量检查)、[本地联调](#本地联调不重复发布) |
| 内部环境及隔离候选安装 | [内部环境与候选手册](./packages/cli/engineering/研发规范/11-内部环境与候选手册.md) |
| 管理版本与 CHANGELOG | [版本管理](#版本与变更日志) |
| npm 测试版与正式版 | [测试与正式发布](#npm-测试版与正式发布) |
| 手动构建、打包并发布 | [简化流程](#手动直接打包并发布简化流程) |
| 固定候选、业务验收与标准发布 | [候选包](#候选包与真实-dev-验收)、[标准发布](#后续版本的标准发布流程) |
| 已有 tarball、认证失败或 Git 收尾 | [单独发布](#单独执行-npm-publish)、[故障处理](#故障处理)、[版本 tag](#发布后创建-github-版本-tag) |

标准流程：

```mermaid
flowchart TD
  A[固定本次版本与源码] --> B[构建候选并验证安装]
  B --> Q[核对候选对应的 dev 文档]
  Q --> P[AI 验证安装、正文和版本]
  B --> C[完成本版验收与独立复核]
  P --> D
  C --> D{发布检查通过且已获授权?}
  D -->|否| E[保留结果并处理阻塞]
  E --> A
  D -->|是| F[按版本选择 npm 标签并发布同一包]
  F --> G{npm 发布结果}
  G -->|结果未知| H[只读核实后再继续]
  H --> G
  G -->|明确失败| E
  G -->|成功| I[保存回执并完成 Git 与文档收尾]
  G -->|成功| J[公开索引可见后核验下载包]
```

GitHub 是 CLI 的发布来源。日常开发分支合入 dev 后固定候选。正式包发布成功后，将 master 更新至实际发布的源码提交，并把 master 与本版正式标签同步到 Gitee。 发布后的纯文档修订可以正常同步到两个仓库的 master。发行包的构建提交以对应的正式 tag 为准。

## 许可与源码公开

本项目当前采用 PolyForm Noncommercial 1.0.0，仅限非商业用途；完整范围见 [LICENSING.md](./LICENSING.md)。根目录、CLI 和 auth-cli 的许可证正文及元数据必须一致。内联 SDK 的原 MIT 版权声明保留在 `packages/tools-lib/LICENSE`，并通过 CLI 包内 `LICENSE.thirdparty` 一同分发；独立模板和第三方依赖继续遵守各自许可。

发布前核对源码权利来源、许可声明与实际 tarball 内容；许可证变更必须用新的包版本分发并在变更说明中明确告知，不能覆盖旧版或改写旧 tag 来撤销已授予的许可。根目录说明更新不表示 npm 旧包已经改变。保持 `LICENSE`、`LICENSE.thirdparty` 和包 README 在 tarball 内，继续排除 docs 目录。

公开仓库供用户搜索和查阅源码，代码变更由 [Freelog 团队内部协作](./CONTRIBUTING.md)处理。对外源码入口见 [README](./README.md#源码仓库)，安全问题按[私密报告说明](./SECURITY.md)处理。

## 安装与离线质量检查

CLI运行、仓库开发与发布统一使用Node.js 22.14+，开发工具为pnpm 10.15.0，支持平台验证覆盖Node22/24两条受支持LTS。使用锁文件安装；普通本地验证不会登录、发行dev资源或发布npm。

**Bash**

```bash
pnpm install --frozen-lockfile
pnpm verify
```

**PowerShell**

```powershell
pnpm install --frozen-lockfile
pnpm verify
```

`verify` 包含 ESLint、Prettier 只读格式检查、文档目标/明显秘密/脚本检查、质量工具负例自测、CLI 单元及架构测试、类型检查、构建和安装包验证。命令表面有批准快照；空测试与错误 filter 失败。没有代码行覆盖率门禁，也不把行覆盖率当功能覆盖率。

日常可分别执行 `pnpm lint`、`pnpm format:check`；需要写入格式时显式执行 `pnpm format`。格式目标只含活跃源码、代码测试、脚本及工具配置，不改手册、讨论稿、archive、模板产物、静态素材、快照或锁文件。首次及后续格式写入都保存原始内容和摘要，并在写前核对语法树、注释内容与 i18n 标记；无法证明仅格式的文件拒绝写入。验证和发布入口不会自动格式化。ESLint 使用推荐规则，类型检查仍由 TypeScript strict 负责；具体工具范围与上游 SDK 例外见[开发规范](./packages/cli/engineering/研发规范/01-开发规范.md)。

## 本地联调，不重复发布

维护者在根目录执行`pnpm build`，再到`packages/cli`执行`npm link --ignore-scripts --offline --no-audit --no-fund --package-lock=false`，即可把全局`freelog-cli`接到本地包。链接的是`dist/bin/index.js`：以后每次修改源码后在根目录重新`pnpm build`，新会话就能直接测试。不要再全局安装npm版覆盖链接；版本字符串相同也不表示产物相同。该方式只用于本地开发，不代替固定候选包验收或npm发布流程。

## 版本与变更日志

工作区使用Changesets管理版本，`packages/`下各包按各自变更独立升版，允许版本不一致并按各自发布边界发包，不要求全部包同号。`fixed`和`linked`均为空。当前固定包发布器的对外发行单元是`@freelog/cli`；auth-cli及tools-lib保持private并合入CLI，7个模板保持独立版本和发行方式。未来新增独立包时明确发布边界和验收后接入，不因新增workspace就自动npm发布。

**Bash**

```bash
# 改动完成后选择受影响的对外包，填写patch/minor/major及变更说明
pnpm changeset
# 只读检查待发布版本计划
pnpm changeset:status
# 确认计划后，更新版本、CHANGELOG及锁文件；不会发布
pnpm version-packages
```

**PowerShell**

```powershell
# 改动完成后选择受影响的对外包，填写patch/minor/major及变更说明
pnpm changeset
# 只读检查待发布版本计划
pnpm changeset:status
# 确认计划后，更新版本、CHANGELOG及锁文件；不会发布
pnpm version-packages
```

产品改动在changeset中选择实际受影响的包，各自声明升版幅度；面向用户的CLI变化仍应明确写入CLI的changeset。auth-cli或tools-lib的变更影响内联后的CLI成品时，也必须显式选择CLI，devDependency不会自动带来CLI升版。运行时依赖超出声明范围时仍需更新消费者版本及依赖范围；独立版本不取消兼容性和同包验收要求。纯工程/文档改动用`pnpm changeset --empty`记录无需升版。用户指定版本时先确认计划会产生该版本，不再手改package.json绕过计划。版本化结果先检查并提交，再准备候选；已发布0.5.9不变，后续CHANGELOG从首次实际升版开始，历史见Git tag。

## 手动直接打包并发布（简化流程）

本节适用于生产开放前单次获准的开发阶段发布。自 `1.0.0` 起，包含生产访问能力的版本统一走[候选验收和发布通道规范](#npm-测试版与正式发布)。

在仓库根目录执行，前提是依赖已安装、版本已按上节更新、npm已登录。本流程按用户选择直接构建当前源码、打包并发布，不执行`release:prepare`、`release:check`或同包业务验收，也不生成或复用`candidate.json`及其验收结论。需要候选证据时使用后文的标准流程。

### 1. 核对包名及远端版本

**Bash**

```bash
node -p "require('./packages/cli/package.json').name"
node -p "require('./packages/cli/package.json').version"
npm whoami --registry=https://registry.npmjs.org/
npm view @freelog/cli versions --json --registry=https://registry.npmjs.org/
```

**PowerShell**

```powershell
node -p "require('./packages/cli/package.json').name"
node -p "require('./packages/cli/package.json').version"
npm whoami --registry=https://registry.npmjs.org/
npm view @freelog/cli versions --json --registry=https://registry.npmjs.org/
```

确认本地包名为`@freelog/cli`，目标版本不在远端已发布版本列表中。若目标版本已经存在，不能覆盖发布，需先按版本流程更新版本；查询报错时先解决查询问题。已完成这一核对可直接执行下一步。

### 2. 构建、打包并发布

以下代码整段执行。版本号从`packages/cli/package.json`读取，无需填写候选目录；当前版本为0.10.1时，产物为`.artifacts/npm/freelog-cli-0.10.1.tgz`。构建或打包失败会停止，避免发布旧产物。

**Bash（Git Bash / Linux / macOS）**

```bash
(
  set -e
  pnpm build
  mkdir -p .artifacts/npm
  version="$(command node -p "require('./packages/cli/package.json').version")"
  npm pack ./packages/cli --ignore-scripts --pack-destination ./.artifacts/npm
  npm publish "./.artifacts/npm/freelog-cli-${version}.tgz" \
    --ignore-scripts \
    --access public \
    --registry=https://registry.npmjs.org/
  npm view "@freelog/cli@${version}" version dist.integrity --registry=https://registry.npmjs.org/
)
```

**PowerShell**

```powershell
& {
  $ErrorActionPreference = 'Stop'
  pnpm build
  if ($LASTEXITCODE -ne 0) { throw '构建失败，停止发布' }
  New-Item -ItemType Directory -Force -Path .artifacts/npm | Out-Null
  $version = node -p "require('./packages/cli/package.json').version"
  if ($LASTEXITCODE -ne 0) { throw '读取版本失败，停止发布' }
  npm pack ./packages/cli --ignore-scripts --pack-destination ./.artifacts/npm
  if ($LASTEXITCODE -ne 0) { throw '打包失败，停止发布' }
  npm publish "./.artifacts/npm/freelog-cli-${version}.tgz" --ignore-scripts --access public --registry=https://registry.npmjs.org/
  if ($LASTEXITCODE -ne 0) { throw '发布未成功，请先核实远端状态' }
  npm view "@freelog/cli@${version}" version dist.integrity --registry=https://registry.npmjs.org/
  if ($LASTEXITCODE -ne 0) { throw '发布后查询失败，请核实远端状态，不要重复发布' }
}
```

`pnpm build`按依赖顺序构建tools-lib、auth-cli及主CLI；`npm pack`只打包主CLI。发布的是本次生成的tgz，`--ignore-scripts`关闭打包/发布生命周期脚本，构建已在前一步明确执行。包内保留根README、LICENSE、package.json和运行时文件，不包含任何docs目录及其子文件；仓库文档仍保留。最后一条命令只读回远端版本及完整性摘要，不执行同包验收。命令参数参见[npm pack](https://docs.npmjs.com/cli/v11/commands/npm-pack/)和[npm publish](https://docs.npmjs.com/cli/v11/commands/npm-publish/)。

Git Bash可能将`node`设为`winpty node.exe`别名；直接用`$(node ...)`捕获输出会报`stdout is not a tty`（非交互环境也可能报`stdin is not a tty`）。上面的`command node`会绕过该别名，无需修改终端配置。

遇到npm浏览器认证或验证码提示时由本人完成；若发布结果未知，先查询远端状态，再决定后续操作。

### 3. 已打包时继续发布

如果`.artifacts/npm/freelog-cli-0.10.1.tgz`已生成，且已核对远端没有该版本，可直接发布这个文件，无需再次构建、打包或执行`release:prepare`。以下为0.10.1的实际路径；发布其他版本时使用对应的tgz文件名。

**Bash**

```bash
command npm publish "./.artifacts/npm/freelog-cli-0.10.1.tgz" \
  --ignore-scripts \
  --access public \
  --registry=https://registry.npmjs.org/
```

**PowerShell**

```powershell
npm publish "./.artifacts/npm/freelog-cli-0.10.1.tgz" --ignore-scripts --access public --registry=https://registry.npmjs.org/
```

## 日常提交、合并与发布检查

日常在 `dev-main-cli` 开发。按迭代记录运行 `pnpm test:focus tests/<文件或目录>` 和适用的静态、类型与构建检查，再提交推送。自动 CI 当前暂停，push 和 PR 不触发工作流。[本地测试入口](./test/README.md#本地检查)

准备发布时，按Changesets和迭代计划固定版本及最终clean源码提交，再准备候选，完成同包业务/跨平台验收与独立复核。不再要求GitHub CI、远端master或PR审批API放行；Changesets比较基准仍是master。Git推送仍遵守真实权限，不修改保护或强推。

安装验证使用npm安装固定的`.tgz`，再核对实际安装的版本、bin、文件清单和在线手册入口；不要求用户通过Git仓库安装，不额外依赖Windows系统tar。GitHub代码仓库私有不改变用户从npm安装CLI的方式。

2026-10-28按用户决定，Windows/macOS/Linux真实矩阵验证暂时忽略并保留待办；这不表示三平台已经通过。现有手动`Quality`工作流保留六格源码检查、一次打包及六格同包安装/TTY检查，未来明确安排时再运行；本轮不触发Actions、不恢复push/PR自动CI。发布器仍按现有catalog核验，不因文档延期自动生成平台PASS或删除发布门禁。

快速检查不是发布批准。当前发布器不查询GitHub工作流唯一性、分支保护、CODEOWNERS或PR审批；真实Git权限仍须遵守。业务验收、固定候选及独立复核等本地条件继续有效，具体未结项见[待解决问题](./packages/cli/engineering/待解决问题.md)。

不运行`changeset publish`；它没有接入本仓库固定候选包的业务验收和发布回执。新增版本工具不替代质量验证，也不授予npm发布权限。详细约定见[Changesets说明](.changeset/README.md)和[研发规范](./packages/cli/engineering/研发规范/README.md#版本管理与发布职责2026-10-26)。

## 候选包与真实 dev 验收

主 CLI 发布包名固定为 `@freelog/cli`，registry 固定为 `https://registry.npmjs.org/`。截至 0.10.0 的历史发版记录仍对应 `@freelog-cli/cli2`。tools-lib 和模板的发布范围由各自流程管理。

普通本地验证可直接准备 development 候选。未来用户明确要求发布指定版本时，按下节先固定最终源码提交并核对实际树与输入，再准备 release 候选。以下命令不自动升版本、不提交或推送：

**Bash**

```bash
pnpm release:prepare
```

**PowerShell**

```powershell
pnpm release:prepare
```

工具运行离线门禁，生成并隔离安装一个 tarball，打印 `.artifacts/release/<id>/candidate.json` 路径。新候选 schemaVersion 为 2，记录自动判定的 `purpose:development|release`、真实 `sourceRevision:{commit,tree,clean}`、源码内容指纹、版本、包 SHA-512 和实际安装 bin；它不表示验收或发布已获批准。

只有所有有效输入均对应固定 Git 提交的树与索引时，purpose 才是 release；Git status 干净本身不够。未提交、未跟踪、被 Git 忽略但参与源码指纹的输入，以及无 Git 提交的目录，只能生成 development 候选。树核对优先比较原始 Git blob；仅对有 text/eol/autocrlf 依据、无 NUL/异常控制字符且可确认 UTF-8 的文本允许标准 CRLF→LF，内容指纹仍绑定 checkout 的实际字节。外部 filter、ident、工作树编码或不确定转换保守地保留为 development，核验过程不执行 clean/smudge filter。既定生成/私有目录排除规则没有扩大，正式设计、测试、锁文件、交接与使用手册源码仍是输入。

POSIX 的有效输入执行位也计入指纹，并与 Git tree/index mode 核对；Windows 只核对 Git 自身的 tree/index mode，不伪造 POSIX 执行位证据。原生 Linux/macOS 行为须由对应平台实际验证。

源码稳定且候选生成后，AI 必须取得对应本次候选的独立代码与架构复核，并整理候选内 `delivery.json` 及两份原始审查记录。它们绑定源码、tarball、已登记设计/用例和时间；不是让用户手写 JSON，也不能从测试 fixture 生成通过结论。字段与归档规则见[质量契约](./packages/cli/engineering/研发规范/README.md#候选级设计追溯与独立审查证据)。如果审查要求修改任何源码/测试/文档，先修复并重新准备候选，再取得对应新候选的复核。

将输出的真实路径替换下面的`实际candidate.json路径`，不要原样执行占位文字：

**Bash**

```bash
pnpm test:dev --candidate "实际candidate.json路径" --scope iteration --plan
pnpm test:dev --candidate "实际candidate.json路径" --scope iteration
```

**PowerShell**

```powershell
pnpm test:dev --candidate "实际candidate.json路径" --scope iteration --plan
pnpm test:dev --candidate "实际candidate.json路径" --scope iteration
```

`--plan` 只读列出候选源码中冻结的必测用例和同轮前置。正式执行使用固定安装包，按对应生产者要求准备真实 dev 的授权账号与隔离材料。池内目标只读；签约按明确选定的策略执行，付款不在此验收内。报告 `acceptance.json` 记录本版所选结果，范围外仍为 `NOT_TESTED`。影响无法限定时显式使用 `--scope full`；development 候选和专项诊断只能提供开发取证。 [测试入口与范围](./test/README.md#固定候选包-dev-验收)

计划选中 `INTEROP.CLI_TO_CONSOLE.RELEASE_SCOPE` 时，在同一次运行中用固定包走完存储文件发行和免费资源签入，再打开请求文件列出的四个 Console 页面。生产者把 `scoped-console-requests.json` 写入当轮证据目录，列出每个页面的 URL、采集时窗及回执路径。按请求采集页面后保存原始浏览器可访问性输出及采集起止时间；回执的 `kind/url/runId/nonce/cliBin/binSha256` 必须来自该请求。发布检查会重新核对存储对象、图片版本、节点展品与作者合集单品，并校验采集时间位于同一 Console 构建的两次观测之间。需要反向写入或双向检查的迭代按对应独立用例验收。

**Bash**

```bash
pnpm release:check --candidate "实际candidate.json路径"
```

**PowerShell**

```powershell
pnpm release:check --candidate "实际candidate.json路径"
```

只读核验 release 候选的提交、有效输入、包、安装树、设计追溯、两份独立复核、24 小时有效期及本版必测结果。按候选源码复算迭代范围和计划摘要，缺失、重复、失败、阻塞或未执行的选中用例均阻断发布。源码字节或提交变化后重新准备和验收。

还须按[迭代规范](./packages/cli/engineering/研发规范/05-迭代计划与跨端验收.md)提供源码内`packages/cli/engineering/工作记录/迭代/发布计划.json`、目标版本CHANGELOG及候选目录`iteration.json`。必需任务未关闭、部署未确认、浏览器原始观察早于匹配部署或回执错绑时阻断。部署与浏览器事实须真实采集；示例/fixture不是批准，当前没有用户指定的新版本不会自动创建可发布计划。

当前发布依据固定源码与候选证据。registry 查询等网络等待后重新核对源码、包、验收、审查和任务。三平台全量实测仍延期，发布结论记录本版实际平台范围。

七项历史覆盖缺口保留在全量矩阵。本版若触及其中尚无证据的能力，先补可执行用例和原始证据校验，或留待该能力验收后再发布。 [测试计划](./test/DEV-全流程测试计划.md)

## 由 AI 协助发布（用户只提供版本号）

用户明确本次发布测试版或正式版，并给出目标版本后，才授权本次 npm 写入与已约定的 Git 收尾。

发布前先输出一次固定结论：目标版本与源码提交、已通过验证、业务缺口、已登记的非业务测试隔离，以及本次能否按标准流程发布。非业务装置可以按[隔离规则](./packages/cli/engineering/研发规范/README.md#非业务测试装置的有限隔离)临时隔离，但不能把未知安装失败或业务覆盖缺失当成装置问题；报告保留NOT_TESTED。未满足标准条件时先列具体阻塞并停止发布阶段，不为追求全绿无限重试，也不提前启动npm认证。用户另行明确批准的开发发布只对指定版本有效，不能推广为后续版本默认规则。

### npm 测试版与正式发布

开发反复修改时，把带独立 `-dev.N` 版本的 `.tgz` 交给测试。改动收敛后，按下方标准流程发布 RC 并核验 npm 安装。RC 通过后，用同一份业务代码准备新的正式包，再对正式包验收并发布。[三阶段规则](./packages/cli/engineering/研发规范/03-版本管理与发布规范.md#从开发交测到正式发布) · [内部安装说明](./packages/cli/engineering/研发规范/11-内部环境与候选手册.md#固定候选包)

每次由用户明确发布通道和版本，例如「发布测试版 1.0.0-rc.1」或「发布正式版 1.0.0」。通道未明确时先确认。两个通道使用下方同一套发布前流程。发布工具按候选版本选择 npm 标签，测试版用 `next`，正式版用 `latest`。[发布规范](./packages/cli/engineering/研发规范/03-版本管理与发布规范.md#npm-测试版与正式版)

正式包只连接生产环境。从 `1.0.0` 开始，正式候选的冻结计划通过 `promotion` 固定同一版本线的 `rcVersion` 和 `rcCommit`。沿用 RC 的业务范围，将 `promotion.json` 保存到正式候选目录，登记 `schemaVersion: 1`、正式候选的 `candidateFile`、`commit`、`tarballSha512` 和原始 `rcCandidateFile`。两份候选各自完成独立复核。

`release:check` 核对 RC 在 npm 的完整性值和发布时间，从原 RC 记录复核当时的业务及 Console 验收。正式包按自己的候选身份检查安装、源码和生产环境边界。两份证据分别绑定，不复制旧报告充当正式包报告。核验过程只使用隔离输入和传输测试生产边界。

可只读查询 registry 当前标签和精确版本的完整性：

```sh
npm dist-tag ls @freelog/cli --registry=https://registry.npmjs.org/
npm view @freelog/cli@1.0.0-rc.1 version dist.integrity --json --registry=https://registry.npmjs.org/
```

### 后续版本的标准发布流程

1. 在 `dev-main-cli` 完成开发后，将已确认的改动合入 `dev` 并切到 `dev`。核对目标版本未发布，用 Changesets 确认版本计划并更新版本、CHANGELOG 和锁文件，从 `dev` 固定最终源码并按授权推送。合并或 rebase 后按最终 SHA 准备候选。
2. 在固定提交上运行 `release:prepare`，完成一次全量本地检查和固定包安装冒烟。RC 用 `--scope iteration` 完成本版必测业务及需要的 Console 验收。正式候选绑定已通过的 RC 并验证自己的生产边界。两者各自保留同候选的独立复核和回执。跨平台和全量专项按本版影响或专项计划执行。
3. AI 核对本次候选对应的 dev 文档及验收回执、待发布包 SHA-512 和 `release:check` 输出的 npm 标签。发布后读回标签指向。[候选安装与文档部署](./packages/cli/engineering/研发规范/11-内部环境与候选手册.md) · [验收回执](./packages/cli/engineering/研发规范/05-迭代计划与跨端验收.md#候选包验收与发布回执)
4. AI 在真实交互终端执行下面的登录命令，主动打开终端本次给出的链接，让用户本人完成浏览器认证。保持原进程，不索取密码、OTP、token，不记录认证链接或 `.npmrc`。确认 npm 身份后重核候选及全部证据，再发布已经验过的同一 tarball。若 npm 再次给验证链接，主动打开当次链接，等待用户完成；不能复用旧链接或绕过 2FA。
5. `npm publish` 退出 0 并确认发布成功时，保存版本、源码提交、上传包摘要和成功回执。公开索引可能仍返回 404 或显示旧的 `latest`。若标准工具的下载检查因此报错，先查 `publication.json`。同一版本、源码及包摘要对应的 `PUBLISHED_UNVERIFIED` 表示 npm 已接收，下载核验待完成；`PUBLISHING` 或 `UNKNOWN` 则仍需先核实写入结果。
6. 收到发布成功回执后，立即创建并推送带说明的 `@freelog/cli@<版本>` tag，读回确认它指向 `candidate.sourceRevision.commit`，并继续同步文档及更新交接。下载包摘要和隔离安装在公开索引可见后补验，单独记账。Git 或文档收尾失败只补对应步骤。待索引同步、下载核验失败和结果未知均不得据此重发 npm 包或自动提高版本。

**Bash**

```bash
npm login --auth-type=web --registry=https://registry.npmjs.org/ --browser=false
npm whoami --registry=https://registry.npmjs.org/
pnpm release --candidate "实际candidate.json路径"
```

**PowerShell**

```powershell
npm login --auth-type=web --registry=https://registry.npmjs.org/ --browser=false
npm whoami --registry=https://registry.npmjs.org/
pnpm release --candidate "实际candidate.json路径"
```

标准工具先验候选再发布固定 tarball，内部禁止 lifecycle 重建。直接从包目录 `npm publish` 会被 hook 拒绝；有发布权限者仍可能故意绕过本地 hook，本仓库不宣称能替代 npm 权限控制。

npm 身份验证由用户完成，机制见 [npm 2FA](https://docs.npmjs.com/accessing-npm-using-2fa/)；固定 tarball 发布见 [npm publish](https://docs.npmjs.com/cli/v11/commands/npm-publish/)。

## 故障处理

| 现象 | 处理 |
|---|---|
| 缺 candidate、delivery 或验收报告 | 从对应阶段补实际证据；不能用旧日志、自动填通过或 fixture 替代。 |
| 源码/包/安装树变化、证据过期 | 重新准备候选及必要验收，不能手改 hash。 |
| development或提交/树变化 | 固定最终clean源码提交后重新prepare；不能手改purpose或复用旧候选。 |
| 后端/平台样本阻塞 | 保留具体失败项和补测条件，不当 PASS；先解决或正式裁决范围。 |
| 非业务测试装置反复失败 | 有独立业务验证及明确证据才按隔离规则缩小到具体用例/平台，登记NOT_TESTED；其余验证继续，不新增通用跳过开关。 |
| 无法确认是否影响业务或安装 | 保留FAIL/BLOCKED和缺失证据，停止该分支；不以隔离方式掩盖未知风险。 |
| npm 版本已存在 | 查询已发布事实；不覆盖、不自动换版本。 |
| Git Bash报`stdout is not a tty`或`stdin is not a tty` | 读取版本时使用`$(command node ...)`绕过winpty别名；若tgz已生成，按“已打包时继续发布”操作。 |
| npm 权限或浏览器认证失败 | 保留原状态，重新进行官方认证；不绕过验证。 |
| npm 已成功但 Git 推送失败 | 核验 registry 后只补 Git，不重复 publish。 |

## 单独执行 npm publish

以下 Bash 命令在仓库根目录执行，用于发布已经准备并验收通过的 `@freelog/cli` 成品包；不要求其他包与CLI版本相同，也不会发布private内部包。命令先读取本地 CLI 版本号并检查对应 tarball 是否存在，发布失败时不会继续执行查询。

```bash
(
  set -euo pipefail

  version="$(command node -p "require('./packages/cli/package.json').version")"
  tarball="./.artifacts/npm/freelog-cli-${version}.tgz"

  if [[ ! -f "$tarball" ]]; then
    printf '未找到待发布文件：%s\n请先准备并验收对应版本的 npm 包。\n' "$tarball" >&2
    exit 1
  fi

  npm publish "$tarball" \
    --ignore-scripts \
    --access public \
    --registry=https://registry.npmjs.org/
  npm view "@freelog/cli@${version}" version dist.integrity --registry=https://registry.npmjs.org/
)
```

Bash 变量名区分大小写，`version` 和 `VERSION` 不是同一个变量。单独复制发布命令时，必须同时执行变量初始化；否则 `${version}` 可能为空，文件名会变成 `freelog-cli-.tgz`。上述括号内的变量和 shell 选项仅在子 shell 中生效。`npm view` 查询的是 registry 中已有的数据，其输出不能单独证明本次 publish 成功。

Windows Git Bash 中，`node` 可能被别名或函数包装为通过 `winpty` 执行。`$(...)` 会捕获标准输出，可能触发 `stdout is not a tty`。示例使用 `command node` 绕过同名 shell 别名和函数；可用 `type -a node` 检查当前命令定义。

如果 `npm publish` 返回 `E403`，并提示 `Two-factor authentication or granular access token with bypass 2fa enabled is required to publish packages`，说明发布被 npm 的认证策略拒绝，本次发布尚未成功。本机手动发布时，先在 npm 网站为具有该包发布权限的账号启用双因素认证（2FA），再通过浏览器登录：

```bash
npm login --auth-type=web --registry=https://registry.npmjs.org/ &&
npm whoami --registry=https://registry.npmjs.org/
```

完成登录并核对账号后，重新执行上面的完整发布命令，按提示完成二次验证。`npm whoami` 只确认登录身份，不证明账号具有发布权限。若通过细粒度访问令牌发布，令牌需要覆盖该包的发布写权限，并启用 Bypass 2FA；如果包设置禁止令牌发布，则必须使用交互式 2FA。项目级 `.npmrc` 中已有的认证配置也可能影响实际使用的凭据。

认证要求参见 [npm 发布 2FA 说明](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification/)和 [npm 浏览器登录说明](https://docs.npmjs.com/accessing-npm-using-2fa/)。

## 发布后创建 GitHub 版本 tag

Git tag统一采用`<包名>@<该包版本>`，CLI示例为`@freelog/cli@0.10.1`。不同包按各自成功发布的版本打tag，无需等待其他包升到相同版本；private内部包不单独打发布tag。

确认 CLI 收到 npm 发布成功回执后，即可在仓库根目录执行以下 Bash 命令。公开索引、`latest` 和下载核验有延迟时登记待验，Git 与文档收尾照常执行。将 `release_commit` 填为已上传包对应的完整源码提交 SHA，标准流程取 `candidate.sourceRevision.commit`。

```bash
release_commit="替换为本次已验包对应的完整源码提交SHA" &&
version="$(git show "${release_commit}:packages/cli/package.json" | command node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).version")" &&
git tag -a "@freelog/cli@${version}" "$release_commit" -m "Release @freelog/cli ${version}" &&
git push origin "refs/tags/@freelog/cli@${version}"
```

命令从指定源码提交读取CLI版本号，为该提交创建带注释的tag（例如`@freelog/cli@0.10.1`），只推送这个tag到`origin`。执行前核对该提交中的包名仍为`@freelog/cli`、版本与已发布包一致。历史tag（包括已有`v0.10.1`）保留，不删除、移动或强制覆盖；tag已存在或推送结果未知时先核实。推送成功后，可在GitHub仓库的Tags页面下载对应版本的源码ZIP / tar.gz压缩包。

