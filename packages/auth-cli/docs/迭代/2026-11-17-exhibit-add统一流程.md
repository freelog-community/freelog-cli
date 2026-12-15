# exhibit add 统一业务流程

状态：方案 v1，2026-11-17，作者 /root。用户已确认合并 domain/node 与 domain/resource-to-node、删除业务读取控制包装，并明确未提供版本时默认最新已发行版本；最终确认保留。基线 HEAD 1583c6e38791d4eb27a1036219f17207b6c05972，分支 auth-cli-v0.2.0，工作树包含上一片未提交分层改动，全部保留。

## 范围及开工核对

- 现状：commands/node 补节点、标识、版本 → domain/node/create 外层核事实、合同与日志 → node/session 模拟HTTP → resource-to-node/run 再加载同一事实与表单 → send回调重核并创建。恢复反向引用create，读取经多层authorizationRead/deadline/readControls。
- 目标：commands/node仅参数与运行环境/输出；resource-to-node/run 唯一正式命令编排，按选择节点、加载来源及确定版本、标题、授权标识查重、策略及条款、最终确认、提交读回执行。domain/node整个退出；不留session模拟HTTP桥、readControls、authorizationRead或业务级deadline。
- 版本：普通资源省略参数时固定来源详情的latestVersion，必须验证存在于真实已发行列表；资源合集固定1.0.0。显式版本仍验证。确认后不静默换最新版；新发行无关版本可以不影响已确认精确版本，但来源主体、策略、必要上抛、类型配置或所选版本失效仍拒绝。非TTY/JSON也可省略版本；保留原JSON显式node/name要求。
- 职责：load负责事实准备及支持范围；interact负责节点/字段/策略及确认，form负责唯一字段/策略校验及DTO构造；submit负责确认后重核、journal、唯一POST及成功读回；recover独立只读并共用verifyCreated。保留节点所有权、同源已有展品复用/显式新策略拒绝、既有合同/上抛转浏览器规则、原记录schema和稳定结果字段。
- 精简：取消独立表单作为不可信外包组件的DTO逐字段反向校验；最终DTO由同包唯一构造函数生成。名称查重通过具名回调供同一表单使用，不模拟HTTP。prompt端口适配只转换调用，不模拟平台。不增加支付、依赖能力或开关。
- 内部createAuthSession仍是既有表单调试面，复用同目录表单/构造/提交函数，不再嵌套进正式命令。无宿主journal的调试面不冒称完整exhibit add/恢复保证；不为此次精简新增独立认证与持久日志。主CLI唯一真实命令入口始终run。
- 请求控制下沉到http/request：同一FUtil.Request、15秒timeout及AbortSignal、上层截止一起在通用传输实现，迟到结果不能继续流程；业务不包读取回调。按key的api端点显式方法路径不变。真实ApiResponseError保持；不重试POST。domain直接await端点，异常安全投影保留，不输出原认证异常。
- 数据所有权：账号、锁、journal仍宿主；域内确认/重核/写入时序保留在同一原锁范围，最终发请求前assertAccount；prepared/sending/rejected与CAS不变。恢复不写远端、不重发；旧UNKNOWN不动。
- 消费者：auth包根公开导出、主CLI节点签入与恢复、普通资源与资源合集、TTY/JSON、测试SDK注入入口。上一片用FUtil.Request后原主CLI测试用runtime.sdk替身已不再命中，此次测试装置改拦真实Axios adapter并保留原断言，不恢复SDK业务方法调用；不修改主CLI产品实现。
- 高风险：涉及授权交互、共享表单、远端写入及恢复，方案事前独立复核后实施，完成再独立复核；包接口不升级协议。内部版本不变、无部署浏览器任务，无真实平台写入或发布授权。

## 覆盖与验收

独立预期：交互顺序必须node→title→name→policy→confirm→POST；省略版本不提问且提交latestVersion精确值（包含1.9.0/1.10.0及不按数组顺序猜测），显式旧版、无已发行版本、坏latestVersion、合集1.0.0；确认期间新版本不改已选值，策略/节点/所选版本变化不POST；取消/名称冲突重填/非TTY缺参；拒绝与未知不重发、读回失败保留记录、旧恢复只读。原有字段/策略/错误/恢复用例保持独有保证，因明确版本规则和交互顺序变化更新对应预期并记录。控制用例移到传输层测试真实signal及迟到响应；不删除超时保证来匹配代码。

执行auth类型与新旧测试、根pnpm verify及交接静态门禁。若环境仍无pnpm或依赖EPERM，保留BLOCKED并做独立安全的源码/原生Node探针，不改锁或伪造完整PASS。

## 复核与结果

事前独立复核通过后实施。作者 /root，审阅者 /root/architecture_review，方案v1原始字节SHA256 `91794B7E238618C6F15C7B8C13E51A45745F02B51A686F957A3CD0CFCDE697B1`。原文 `architecture-review.md`（本节以下证据文件均在 `.artifacts/auth-unified-20261117/`）。无事前阻断意见，明确要求保留真实取消、固定版本、重复策略拒绝及锁/日志/单次POST保证。

实现：domain/node完整退出，唯一正式编排为resource-to-node/run，按load/interact/submit分责；recover共用结果核验，不反向调用创建。删除模拟HTTP桥、业务读取控制及重复DTO反拆。默认版本、help、类型、正式规格、手册及共享命令契约已同步；参数名称/命令树未变，既有命令快照中version仍为非必填，无需重写结构快照。主CLI仅同步受影响文档、共享契约及测试adapter装置，未改主CLI产品实现。

首次独立实现复核为REQUEST_CHANGES，原文 `implementation-review.md` 保留。R1名称查重超时稳定码已修并由审阅者独立确认；R2发现纯tab标题可提交及边缘tab未trim，新增两例先红（`title-red-results.json`/`title-red.log`），再以唯一validateExhibitTitle同时供表单和交互使用，公开normalize函数不变；R3正式规格中旧version必填句已修。定向复核R1/R2/R3关闭，代码PASS；审阅者另用网络守卫独立核验tab/newline空白、边缘trim及100/101字边界。后续原文保留首次失败，不改称首次即通过。

接续复读发现R4：更新交接的脚本未匹配CRLF分隔符，截断了后半正文。已从HEAD保留的原段落恢复历史/缺口和“下一步”“历史记录”，补回本片阻塞；脚本加入六章及危险现场存在性断言。独立读者确认六章、原后半段落、旧UNKNOWN/支付和新状态完整，R4关闭。静态通过并未发现该语义缺口，不把程序绿代替接续复核。

### 验证事实

- Windows、Node24.22.1、未提交工作树；无固定候选、tarball或部署。本轮最终auth类型、根format、quality及静态21项退出0，原文为 `typecheck.log`、`format.log`、`quality.log`、`static.log`。
- 正式注册命令的21个隔离场景通过，执行的是 `tests/unified-workflow-cases.ts`（同一场景集也由Vitest入口使用），原文 `workflow-results.json`/`workflow-final.log`。覆盖节点/标题/标识/策略/确认顺序，默认最新版及显式旧版、无发行版、坏latestVersion、合集、JSON无版本无提问、确认后新发版本不换选择、策略/节点/所选版变化拒绝、名称重填/取消、重复策略、明确拒绝/未知/读回失败不重发及只读恢复、传输截止和外部取消。真实FUtil Axios adapter合成响应，装有网络守卫；使用Node原生TS转换与现有SDK ESM dist，不是完整Vitest或固定安装包证据。
- 补查命令契约消费者：VM注册装置仍只认旧node/commands.ts，实跑15项中12FAIL/3PASS，原文 `registration-red.log`。经独立限定事前复核，只改精确白名单为commands/register.ts与commands/node.ts，domain/SDK/HTTP仍forbidden，输入/断言/期望/快照未改。随后缺参完整性15/15及参数证据15/15通过（`registration-final.log`、`parameters-final.log`），不是用业务错误替代解析失败，也不替代完整CLI动态回归。
- 根 `pnpm verify` 仍BLOCKED：本环境无pnpm，原文 `root-verify.log`；直接Vitest启动仍被picomatch package.json的EPERM阻断。未改锁或替换依赖规避门禁。完整包/主CLI回归、lint、构建及安装包检查未通过，不把上一片的类型/探针或新21例称为全业务覆盖。主CLI先前缺依赖和旧dist缺导出的类型检查缺口仍未关闭。
- 真实dev、Console及其它平台NOT_TESTED；外仓沿用本轮前片已核对的授权处理器接口路径，未取得新真实响应或浏览器证据。本片未发送真实平台请求、签约、支付或创建，不动历史UNKNOWN和记录。未提交、未发布。

### 放行结论

实现、文档、有限动态检查及独立代码复核完成；开发整体因必需完整回归阻塞暂不放行。可提供代码审阅，但尚不可按完整流程提测；本轮范围验收未完成；不可标准发布。恢复pnpm10.15.0和可读依赖后，由本模块维护者核本片工作树并运行根verify，补包与主CLI所有受影响消费者；出现失败先诊断，不改断言凑绿。无远端写入或发布授权，不能据本页自动开启依赖能力。

原始证据未跟踪，不保证换机可用；缺失时仅保留当时记录的有限事实，不能用本文摘要代替原文批准或新候选验证。最终接续复读另追加原报告，动态阻塞保持。
