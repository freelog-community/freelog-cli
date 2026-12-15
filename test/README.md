# CLI 测试入口

先读[研发交付规范](../packages/cli/engineering/研发规范/README.md)和[DEV 覆盖计划](./DEV-全流程测试计划.md)。测试分为“本地自动化”“真实 dev”“跨端/跨平台”“候选包发布验收”，不能互相替代。

写测试先按[覆盖与有效性规则](../packages/cli/engineering/研发规范/02-交付流程与测试规范.md#先审覆盖再写测试)在原迭代记录规则、差异场景、独立预期、样本及证据缺口；用例要说明能发现哪种错误。重复组合可有依据地合并，删并须保留独有保证；数量和行覆盖率不证明业务全覆盖，根检查通过也不代表真实用户旅程通过。

文件职责：`packages/cli/tests`按architecture/commands/core/domain/local/platform/scenes分类；`test/quality`验证工程装置，`test/acceptance`放协议与受控模型，`test`根保留场景生产入口及驱动。原remaining综合测试已按资源身份、工作稿、产物传输、字段、依赖、版本发行、上下架、策略和说明等功能拆分，共享临时工程fixture显式注册。一次性全仓改写工具已删除；编码错误按守卫定位逐项修复，不自动清洗整个仓库。

七项必需验收的有限差集和生产者边界见[覆盖差集](./验收覆盖差集-2026-10-19.md)。先按差集补有业务差异的分支，不反复重跑成功正常链宣称全覆盖。

## 本地检查

在仓库根目录运行定向回归。路径以 `packages/cli` 为起点，必须明确选择 `tests/` 下的文件或目录。

```powershell
pnpm test:focus tests/core/shared-option-values.test.ts
pnpm test:focus tests/platform/
pnpm test:focus --workers 2 tests/platform/
```

定向回归复用已构建的 SDK 和授权依赖。其输入变更后，先构建相应依赖再跑测试。Vitest 会输出文件数、用例数与耗时。默认为单 worker。确认文件间的临时目录、端口和产物隔离后，可用 `--workers 2` 或 `--workers 4`。准备固定候选时直接使用 `release:prepare`，它会运行完整源码检查和固定包安装。

测试提供的外部清单先读[2026-11-12逐项评审](https://github.com/freelogfe/freelog-runtime-cli/blob/4745de8121935405d58510623701fefad3f31ee7/packages/cli/docs/%E5%B7%A5%E4%BD%9C%E8%AE%B0%E5%BD%95/%E8%BF%AD%E4%BB%A3/2026-11-12-%E5%A4%96%E9%83%A8%E6%B5%8B%E8%AF%95%E7%94%A8%E4%BE%8B%E8%AF%84%E5%AE%A1%E4%B8%8E%E5%8F%91%E5%B8%83%E6%8E%A5%E5%85%A5.md)：235条全量/26条T0对应1.0目标，其中有步骤修订、规则待决和新增交付目标，尚未执行。按[外部用例接入规范](../packages/cli/engineering/研发规范/02-交付流程与测试规范.md#测试人员提供的用例如何进入发布验收)核对、冻结到本版后再执行；T0不能替代本版其余必测，也不替代原七项gap。此入口不是自动导入表格的执行器。

```powershell
pnpm verify
```

包含独立 ESLint、Prettier 格式检查、质量工具自测、CLI 单元/场景/架构和批准命令快照、类型、构建、安装包文件清单与在线手册入口检查。打包产物保留根README，排除docs目录及其全部子文件。不会用真实账号或发布 npm；依赖安装可能访问 npm。没有统一行覆盖率门禁，不虚报覆盖率。

质量批次只把仓库内精确的`release-candidate.test.mjs`隔离为慢lane，与其余仍串行的文件重叠；两条lane共用720秒预算，任何启动、信号、非零或超时均失败。日志按lane/stream归因，不能把两份TAP编号当成单一序列。包检查保留主阶段和清理错误；仅清理本次自建目录，有限原生重试，清理成功后才输出PASS。详细边界见[装置修复记录](https://github.com/freelogfe/freelog-runtime-cli/blob/4745de8121935405d58510623701fefad3f31ee7/packages/cli/docs/%E5%B7%A5%E4%BD%9C%E8%AE%B0%E5%BD%95/%E8%BF%AD%E4%BB%A3/2026-11-05-%E6%B5%8B%E8%AF%95%E8%A3%85%E7%BD%AE%E5%8F%AF%E9%9D%A0%E6%80%A7%E4%BF%AE%E5%A4%8D.md)。

`tty-driver.mjs`只对准确的Primary DA查询`ESC[c`/`ESC[0c`回复最小`ESC[?1;0c`，包括跨分块查询；保留原始输出，不将协议应答当用户输入步骤或退出证明。其它未知查询不编造应答；该支持不表示完整终端模拟。

CLI Vitest 统一 setup 为每项用例安装独立内存凭据库，并在原生 keyring 入口拒绝宿主访问。仅修改临时 cwd/home 不足以隔离系统凭据库；不得用真实凭据验证单元故障，也不得在测试中解除该原生守卫。该机制不覆盖另起的 CLI 子进程；真实账号测试必须走下面的独立 dev 流程。

同一setup在加载测试模块前安装[传输守卫](../packages/cli/tests/helpers/unit-network-guard.mjs)，遵守[网络传输边界](../packages/cli/engineering/研发规范/02-交付流程与测试规范.md#本地测试的网络传输边界)。漏注入的真实传输尝试即使被业务catch吞掉，也由生命周期检查判失败；正常custom Axios adapter仍验证实际SDK参数。确需本机HTTP的测试仅登记本次server实际绑定的精确数值loopback地址与端口，并完整finally注销，不开放所有localhost。许可只支持Node HTTP及其TCP连接；原生fetch、HTTPS/TLS、UDP/HTTP2仍拒绝，fetch替身可继续无网运行。模块重置/mock恢复不能静默撤掉保护，跨文件结束须收尾。质量自测`test/quality/unit-network-isolation.test.mjs`以实际内层Vitest结果验证失败，不能把外层退出0当业务覆盖。DNS、独立子进程/worker、原生扩展及预先缓存的私有引用不在此守卫承诺内，也不代表真实dev或整个系统沙箱已验。

## 安装包登录的隔离验证

类型与已有产物立项的局部安装包验证：`pnpm test:dev --candidate <development候选路径> --scope type-init`。固定24场景包含类型完整祖先路径、50条本地分页、树/搜索/编号选择、失败响应和已有文件/主题目录init；其中5项使用真实node-pty菜单。仅用合成账号、隔离home和本机只读接口，不读取私有测试输入，不请求真实dev或原生凭据库。模板下载、Ctrl+C、全部参数搭配及完整S03不在本片覆盖内；其它必需项仍NOT_TESTED，专项报告不能批准发布。

准备候选后，将 `FREELOG_TEST_CLI_BIN` 设为其精确安装入口、`FREELOG_TEST_RUN_ID` 设为本次唯一标签、`FREELOG_TEST_SUITE_REPORT` 设为已存在证据目录下的全新绝对 JSON 路径，执行 `node test/verify-account-login.mjs --skip-build`。所有平台均执行十个固定场景，包括 Windows 密码取消。使用真实 node-pty、隔离 home，以及封锁网络后的合成认证和凭据替身。取消用例必须自然退出并核对零写入。成功才清本次临时目录，失败保留现场。真实平台登录与三平台同包验证另有验收项。[FLCLI-75 的恢复证据](https://github.com/freelogfe/freelog-runtime-cli/blob/4745de8121935405d58510623701fefad3f31ee7/packages/cli/docs/%E5%B7%A5%E4%BD%9C%E8%AE%B0%E5%BD%95/%E8%BF%AD%E4%BB%A3/2026-11-24-FLCLI75%E8%87%B377%E5%8F%96%E6%B6%88%E4%B8%8E%E5%86%99%E5%85%A5%E9%97%A8%E7%A6%81.md)

`node test/verify-native-credentials.mjs --report <全新绝对路径.jsonl>`使用相同安装入口另测当机原生后端：实际写入随机UUID服务名下的公开合成值，然后核读回、覆盖、删除与最终消失。它会操作系统凭据库，**只允许独占本次新命名空间**，不会读取或删除正式账号；不随根测试或完整验收自动执行。JSONL每阶段追加并fsync，原生操作前持久化自身服务标识，只有带finishedAt的完整尾条才是最终结果；清理失败为FAIL，保留精确服务标识，不枚举清库。它是能力诊断，不注册产品PASS，不能代替CLI生产适配器或真实账号验收。

## 固定候选包 dev 验收

```powershell
pnpm release:prepare
pnpm test:dev --candidate <上一步输出的candidate.json路径> --scope iteration --plan
pnpm test:dev --candidate <同一路径> --scope iteration
pnpm release:check --candidate <同一路径>
```

准备阶段不改版本、不发布；它先执行本地检查，再生成并隔离安装固定 tarball。验收只执行候选 bin，禁止退回 workspace dist、重建或换包。具体副作用：新建dev资源、上传、发行首版/更新、策略及上下架；按已选明确策略进行资源/合集或节点签约，遵守每个脚本的自有资源收尾规则。不修改池内资源本身、不支付、不碰prod。

`iteration` 从固定提交内的发布计划读取必测用例，并在同一个 run 调度需要的前置。`--plan` 不运行用例，也不探测私有输入。报告列出完整目录，范围外保留 `NOT_TESTED`。安装包在本机模型和在真实 dev 执行分别记证据。完整专项使用 `--scope full`，保留七项覆盖缺口；旧脚本退出 0 只证明自身正常结束。Release 候选的 `--scope` 必须与源码计划的 `acceptanceScope` 相同。

测试日志记录各生产者耗时。迭代验收中，Console 写入类验证排在使用同一资源夹具的业务之后。首次失败或阻塞即暂停后续生产者，先核对现场再按影响安排重验。

参数生产者`verify-command-parameters.mjs`覆盖源码固定的参数等价类、共享旗标及旧入口解析拒绝。解析错误核stdout空和精确stderr，业务错误核JSON，完整工程/home与零网络分别核验；实际清单和数量以当前catalog及`--plan`为准。旧[33例切片](./验收覆盖差集-2026-10-19.md#622-s01解析拒绝的固定安装包切片)只是历史子集。参数拒绝通过不等于所有命令正向组合已覆盖，定向装置也不能替代当前候选的安装执行。

只执行单资源完整字段链用`--scope version-lifecycle`：主题、插件、PNG、JPEG各自首发/更新，并在独立新工程bind后拉取指定旧号，再发布新版本，精确核旧版未变。使用真实primary账号和新隔离资源；不会顺带重发合集链。每个叶子单独记录，前置失败不伪造后续成功。

只执行本机恢复用`--scope resource-recovery`，管理入口用`--scope resource-management`。分别为43个恢复、56个管理场景，使用合成账号和本机模型，拒绝实际平台/凭据访问，不探测真实私有输入。管理矩阵包含12个本地诊断/路径设置差异，新项要求零SDK和零凭据读取，原44项保持。核完整命令、读写请求、stdout/退出和工程/home字节；不是实际dev、OSS或真实TTY证据，未选义务仍NOT_TESTED。

当前自动CI暂停；保留的手动诊断工作流可执行一次pack、六格Windows/macOS/Linux×Node22/24安装同一tarball，最低版本统一22.14。每格核包及档内bin摘要、实际Node/完整argv、安装文件清单排除docs、在线手册入口和真实TTY取消，再由summary核唯一完整六格。该流程不复制本机candidate、不发布npm，也不以单机或synthetic报告替代六格实际运行；原始结果随同一次GitHub run保存。

安装验证直接用npm安装固定tgz后核对实际bin，不再用系统tar预读；损坏包、入口错绑及安装失败仍拒绝。本机通过不能代替其它系统实际验证。

macOS CI在安装依赖后显式核验并恢复固定`node-pty@1.1.0`官方`spawn-helper`缺少的执行位，限定真实GitHub macOS且物理checkout内的已知摘要文件，记录权限与摘要。该准备不在开发者环境自动改依赖、不执行下载的helper、不放宽后续真实TTY及取消断言；实际CI成功前不能据本地装置宣称macOS通过。

查看不执行账号请求的清单：

```powershell
node test/run-final-acceptance.mjs --plan
```

## 私有输入

合集发布真实终端预览专项：`pnpm test:dev --candidate <development候选路径> --scope collection-publish-preview`。安装包原生探针＋9个固定场景，核完整预览、实际按键/取消及stdout/stderr通道；只用合成身份/本机模型，不读真实私有输入。缺node-pty保持BLOCKED，不将装置fixture或C08的非TTY结果当真实TTY通过。

合集发布写前专项：`pnpm test:dev --candidate <development候选路径> --scope collection-publish-preflight`。固定48个非TTY模式/复核场景，本机合成状态和隔离传输，不探测私有输入。会核实际intent持久化、完整PUT与前后字节；不是C07终端预览/取消、真实并发或完整发布验收。

收录规则专项为`pnpm test:dev --candidate <development候选路径> --scope collection-rules`：原34项加T17共51个固定安装包场景，含5个真实TTY明确否；使用合成账号/本机传输，不探测真实私有输入。覆盖边界见正式测试§8.16；不是实际自动匹配、任意终端中断、发布模式或完整C05验收，执行事实看交接，未选项保留NOT_TESTED。

当前本机专项：`--scope command-parameters`为622个参数场景（含594个固定缺值/必需位置输入；原33例有5例与之复用）；两类`dep refresh [resourceId]`新增6项共享参数缺值检查，位置参数可选，不制造缺失位置参数用例。`--scope collection-listing`为62个资料场景；`--scope collection-dependencies`为35个依赖声明场景，包含无合同/不同合同输入下的零合同及依赖授权请求、版本范围与并发变化；历史sign-*刺激标签不代表签约覆盖，签约/支付保持NOT_TESTED；`--scope collection-readonly`为89个日志/合同场景；`--scope collection-form`为117个完整表单/系统格式/可选配置/展示与pull-export-show场景。它们都运行同一隔离安装包，经真实SDK进入关闭外网的本机模型；TTY场景需要本机终端能力。装置已编写不等于该候选已执行，也不证明真实dev、网页或另外两种系统。

身份与交互选择集成为`pnpm test:dev --candidate <development候选路径> --scope collection-selection`：固定运行C01身份33场景与C03选择12场景，各生产者自带隔离env的原生node-pty探针；无需私有dev输入，缺PTY保持BLOCKED。它不是实际平台写入或其它平台/完整合集验收，报告按scope/run独立保存。仅在生产者和场景就绪后准备候选，不为交接回填循环打包。

目录编辑集成为`pnpm test:dev --candidate <development候选路径> --scope collection-edit`：固定运行C02的30场景及C03的12个真实终端场景，在同一安装包/run检查目录写入精确结果、确认竞态及共享选择入口。仅合成身份/本机传输，不读取真实dev输入；非完整发布证据，未执行项仍NOT_TESTED。

本机安装包诊断可运行`pnpm test:dev --candidate <development候选路径> --scope collection-items`（C03，33场景）或`--scope collection-recovery`（C09恢复）。两者都使用合成凭据和本机传输，不要求/读取真实私有输入、不做平台写入；不是完整dev验收。报告另存scope/run，未执行义务继续NOT_TESTED且不能发布，规则见[合集测试门禁](../packages/cli/engineering/产品设计/PHASE/合集/测试/00-功能拓扑与证据驱动测试门禁.md)。

- `test/.freelog-test-credentials.local.json`：已有 `primary`，仅该账号可发行管理；密码经 stdin，不能打印。secondary 不参与写入。
- `test/.freelog-test-optional-config.local.json`：明确后台支持可选配置的叶子 typeCode 与真实匹配 artifact。用 `discover-optional-config.mjs` 和 `type info` 核对能力，不根据资源名字猜测。
- 凭据/可选 fixture 受忽略保护。CLI 认证由当前账号实现管理；不要按历史 AES 文件说明手改或复制认证。

## 结果与证据

`test/acceptance/catalog.mjs` 定义预期目录，`protocol.mjs` 校验结果，`cli-bin.mjs` 统一被测入口。目录目前明确包含旧脚本进程项、少量结构化业务项以及尚未完成的必需专项；它不是已经穷举完成的全部参数清单。

候选目录 `acceptance.json` 记录 case ID、PASS/FAIL/BLOCKED/NOT_TESTED、源码/包/bin/manifest、时间与本轮证据目录。产品 PASS 要有实际断言值与证据文件绑定；缺失、重复、错误、过期和未接入专项均不能通过发布。日志文本不决定责任归属。

| 退出码 | 含义 |
|---|---|
| 0 | 当前执行目标通过；是否可发布还必须由 release:check 独立验证。 |
| 1 | 已执行用例失败或装置/报告错误；查看原始证据。 |
| 3 | 证据不完整、平台/素材阻塞或必需用例未测；不是 PASS。 |

旧报告保留当时事实，但只证明对应源码与当时脚本；不能移作新候选的验收。日志可能含资源标识，只保存在忽略/临时目录；不得粘贴 cookie、token、密码、认证链接。

资料与表单专项（L/F）的固定工程含“其它合集未决记录”哨兵，用于验证命令完整保留无关状态。即使业务断言通过，这两类工程及其 controls 仍有意保留，日志明确说明原因；不能删除哨兵来满足清理器，也不能关闭共享清理器的未决保护。其它场景继续按各自既定策略清理。原生终端生产者仅在独立命令入口完成证据和收尾后，排空输出再以原结果码退出；导入调用不退出宿主。

## 定向排查

资源池相关测试已移除。`version-lifecycle`、`collection-lifecycle`、`exhibit-lifecycle` 和 `release-journey` 因缺少同轮生命周期前置而暂不可执行，入口会明确拒绝；关联 iteration 任务同样拒绝调度。独立的本机诊断仍可运行。

合集发布恢复另有固定本机故障专项：

```powershell
node test/run-final-acceptance.mjs --scope collection-recovery --plan
pnpm test:dev --candidate <development候选路径> --scope collection-recovery
```

只运行`verify-collection-recovery.mjs`，通过实际安装包及内置SDK验证21类场景，每类固定发布、重复发布、只读检查、显式收尾四步。固定合成账号、替换凭据库和受控本机HTTP服务，使用模拟账号和本机传输，不需要TTY。完整表单、非空授权排除和两单品目录须精确核对；未知结果零重发，当前变稿/坏稿/新稿不得误删。报告另存`acceptance.collection-recovery.<runId>.json`，其它目录义务保留NOT_TESTED，专项通过也不能批准发布。失败或仍有未决记录的自建现场保留；不据此声称真实平台中断、Console或跨平台通过。脚本已登记不等于当前候选已执行，最新事实见活动交接。

依赖声明、依赖发布和资源池策略专项已移除；保留的纯协议、证据校验及通用测试不能替代这些真实验收。版本生命周期的 8 项与策略模板真实终端的 1 项继续作为未覆盖义务保留，不能标记为通过。

各生产者的汇总 JSON 是供汇总器读入的机器记录，使用紧凑格式，保留所有原始字段及分项证据引用。汇总文件仍需通过原有路径、大小和结构校验。人工可读的分项证据继续格式化保存。

### Console 双向已发布版本切片

`verify-console-roundtrip.mjs` 由候选聚合器在生命周期生产者之后执行，同run复用其新建主题/PNG的1.0.0、1.1.0与保留产物。它不是可对任意资源执行的修复脚本，缺前置就BLOCKED，不能拿旧候选/池内资源补位。尚不覆盖真正Console新建、网页草稿、新版本编辑器、插件或其它类型，两个INTEROP总gap保留。

执行时AI需同时操作真实浏览器。聚合器首先输出本轮 `Run evidence directory`。由于子进程stdout会被捕获，`BROWSER_REQUEST`只能在结束后的日志看见，不将其当实时通知：AI需在该目录查找 `console-roundtrip-*.request.json` 中尚无同名 `.capture.json`、未过期且run绑定正确的请求。请求指定唯一响应路径、资源/版本/阶段与截止时间；AI在实际Console完成指定查看或保存，从页面和控件取得原始观察后一次性写入对应响应。先看两个已发布版本，再改1.1.0描述、文本配置默认值及说明；SDK独立前后读回全部业务字段，任一不符停止该类型的后继写入。反向在新临时工程bind/pull网页已保存的1.1.0，保留全表单并用CLI发布1.2.0。不会调用网页草稿接口。

响应使用schema2，绑定本次`runId/nonce/cliBin/binSha256/resourceId/resourceKind/version/stage`。操作人不填写`visible/readings/observedAt/axSnapshot`，只用源码固定的只读recorder取得完整AX原返回及实际弹窗控件，自动记录每帧时钟，完整输出JSON后原样归档；evaluator再从原始帧推导字段和来源。旧schema1拒绝而非迁移，工具输出不完整就BLOCKED，不人工补快照或复制上一阶段来源。空默认值实际读输入框，依赖只读UI标题/作者/范围，不用SDK隐藏ID或fixture补页面值；认证信息、私有store和登录链接不进响应。具体profile、空值和有限推导见DEV§7.2；受控正控、实际工具正控和完整候选验收分别报告，不互相替代。

实际浏览器采集由AI完成，不让用户编写证据JSON：

1. producer在本run证据目录生成`console-browser-recorder.js`和具体request。将文件中的自含函数原文声明到`cua_repl`；函数源码摘要必须与仓库导出函数一致，不用eval或字符串代码生成。把完整request作为参数，复用已绑定tab：`let recorder = createConsoleBrowserRecorder(request, tab)`。
2. 按下面的表揭示真实UI，每次操作后确认当前AX内容已加载，再调用`await recorder.frame(kind)`。它只读，不负责点击、填写或保存；显示提示层、取消或本阶段明确授权的保存仍使用浏览器工具。每种frame一次，完成本阶段再`recorder.finish()`，不得把旧帧/旧nonce接到新请求。

| frame | 采集时的可见页面 |
|---|---|
| `main` | 指定已发布版本，配置/描述编辑器和属性提示层均关闭。 |
| `author` | 点击可见“验收作者”标签，确认提示层完整显示名称、键和说明；不点提示层的编辑。 |
| `text-option` | 文本配置编辑弹窗，禁用名称/键、说明和默认值已加载；采完取消。 |
| `select-option` | 下拉配置弹窗，全部候选及默认首项提示已加载；采完取消。 |
| `system-target` / `system-tool` | 仅主题：分别显示目标版本/打包工具属性提示层，不修改属性。 |
| `empty-description` | 仅首版空描述：打开添加描述，读取空DIV编辑器，再取消，不能保存空描述。 |

3. 完整响应可以直接输出JSON；较大时用Node内置`node:zlib`的gzip和`node:crypto`的SHA-256做纯数据传输，不能借此换浏览器驱动或读私有store。将`JSON.stringify(recorder.finish())`的UTF-8字节无损压缩，输出原始字节数、原始SHA-256及base64分段；不要输出各字段后再重建capture。接收端核对全部分段及解压后的字节数/摘要，才以`wx`一次写入request指定的capture路径。总原始响应≤5MB。截断、复制差异或过期时不继续网页写入，也不修改原始字段“修证据”；已有完整工具结果只允许重新无损传输同一字节。摘要只能证明复制完整，不能认证操作者。
4. parser在完整AX原返回上检查工具首尾元信息、唯一有序区块、属性/配置/依赖的完整成员及提示层锚点；不识别的UI拒绝。生产者先验raw，再读SDK核对完成前缀，任何一步失败均不发出后继浏览器请求。两种资源都有实际工具正控后，仍需固定新候选/新run完整执行所有阶段；只读探针不批准跨端保存或发布。

整轮20分钟、每次网页最多5分钟、SDK最多30秒、CLI最多60秒，并受剩余预算约束；超时/登录/权限/观察不可用时保留BLOCKED，不能重试未知写入或编造capture续跑。协议会重读生命周期sidecar、保留产物和所有request/capture原文件，核对bin字节后重算断言。具体字段/操作与缺口见[DEV计划§7.2](./DEV-全流程测试计划.md#72-console双向已发布版本切片)。

正常完成后才写本run/producer完成信封，退出码仍按业务结果为0/1/3。一类型失败不覆盖另一类型的真实结果；只有完整报告、合法信封和正常实际退出一致才保留独立case，过程异常或缺/错信封仍全部拒绝。每个PASS的原始业务重核没有因此放宽。

### 主题/图片资料与上下架切片

生命周期之后、Console之前，聚合器分别运行`verify-theme-resource-management.mjs`与`verify-image-resource-management.mjs`。二者复用同run新建资源及保留产物，在新临时工程用安装包login/bind；独立SDK先核对owner、两已发布版本及启用策略，再执行输入拒绝、整份/单字段/清空/封面资料编辑、validate、两次上下架及最终只读status三行文本核验。不是对任意资源执行的修复工具，不允许通过参数换目标或用旧成功前置续跑。

每步保存完整stdout/stderr、精确JSON/错误码、全工程摘要及公开管理/策略和两版本业务字段；协议按源码重算并重读本轮原始文件、产物和bin。真网快照不等于HTTP抓包，不能证明零PUT/零上传次数；这些由故障回归另证。每类型15分钟共享截止，失败停止后继并保留现场，成功先写证据再logout自建选择器/清理自建目录，线上资源保留下架。两条独立生产者不改变旧进程及Console完成信封规则。细节见[DEV计划§7.4](./DEV-全流程测试计划.md#74-已发布主题图片的资料与上下架候选验收)。

这只覆盖单目标、显式旗标、主题目录/PNG的指定链；完整选择/bind/status其它等价类/show/list、策略、恢复、插件、TTY/跨端/跨平台仍待补齐。七项总gap没有消除。

## 存储与展品真实 dev 专项

这两个入口执行真实平台业务，不是本机合成模型。先准备固定候选，再按顺序运行；不同时开启两个 scope，也不要另外重跑上游来拼接前置。

```powershell
pnpm test:dev --candidate "<development候选candidate.json的绝对路径>" --scope storage-lifecycle
pnpm test:dev --candidate "<同一个candidate.json的绝对路径>" --scope exhibit-lifecycle
```

| scope | 固定调度及业务叶子 |
|---|---|
| `storage-lifecycle` | 只运行 `verify-storage-lifecycle.mjs`：`STORAGE.LIFECYCLE.MANAGEMENT_PAGING`、`NATIVE_ORDINARY`、`NATIVE_THEME`、`NATIVE_PNG`。后三者均带 `STORAGE.LIFECYCLE.` 前缀。独立空间51个对象验证50+1分页、搜索、覆盖及自有对象清理；三类原生来源首发/更新，另含主题bind/本地与原生来源切换、PNG固定源变化拒绝与属性组选导入。 |
| `exhibit-lifecycle` | 顺序运行 `verify-theme-image-full-lifecycle.mjs` → `verify-collection-lifecycle.mjs` → `verify-exhibit-lifecycle.mjs`，各一次。展品自身叶子为 `EXHIBIT.LIFECYCLE.IMAGE`、`EXHIBIT.LIFECYCLE.COLLECTION`：明确免费策略签约、消费者策略启停/上下架、图片切版/auto和合集对应拒绝。 |

展品前置必须来自该 scope 同一run、同一候选的原始报告及sidecar：图片首发/更新、独立bind发行1.2.0和合集完整生命周期均须已通过，且保留产物可核验；不能拿“线上存在1.2.0”或旧run报告代替。已有节点只读选择本人正常节点，配额满时可验证创建拒绝，绝不实际创建节点或切换主题。源策略依据已持久化编译正文确认无条件免费，不按模板/策略标题含“免费”推断；不付款、不改池内资源或旧展品。

PNG的存储元数据导入只证明**空 attributes 组清空与非选组/来源保留**；不表示非空 options/dependencies 的存储元数据导入已经全部覆盖。两项新producer均用隔离home/工程，SDK登录后只读前置和精确回读；业务写入由安装包完成。已有suite/progress拒绝覆盖，未知写入不重发，失败保留现场。成功只删除本轮记录且身份/内容再次核对的存储对象和自建空间；资源版本、展品及合同保留，展品下架、来源恢复原状态。

新两个producer各有20分钟总预算，单CLI不超过120秒；聚合器仍对每个producer保留30分钟硬上限，不提高预算迁就等待。`exhibit-lifecycle`包含三个串行producer，不能把20分钟理解为整个scope的总时长。实际耗时记录在本轮报告，不预先承诺。scope另存报告；其它义务仍NOT_TESTED、七父gap保留，聚合器退出3不等于这6叶全部失败，也不能据局部PASS批准发布。详细前置及边界见[DEV计划专项](./DEV-全流程测试计划.md#2026-10-30追加正式存储与展品真实dev生产者)。

## 当前历史与收尾

- [系统属性真实验收](./DEV-系统属性真实验收-2026-10-15.md)记录本轮修复的主题/PNG/JPEG 链与原始边界；其中旧聚合器结果不是新发布认证。
- [无合约依赖试验](./DEV-无合约依赖试验-2026-10-13.md)只证明声明与合同分离，不证明消费授权。
- 素材在 `fixtures/`；真实 JPEG 为文本 fixture。主题预构建素材不等于模板项目自身构建/运行时验收。
- 删除了固定个人 Windows 全局 0.5.3 包路径的过时验收脚本；Git 可追溯。不再将个人机器旧包当当前候选。

临时目录只清理脚本自己创建且路径核验通过的目标；失败保留现场并记录资源/进程状态。不要为了绿色结果删除工作稿、重试未知 POST 或把坏模板换成另一个成功模板。
