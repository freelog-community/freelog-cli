# CLI 代码边界

产品规则见[正式设计](../engineering/产品设计/README.md)，交付流程见[研发规范](../engineering/研发规范/README.md)。此文件解释目录，不另定产品。

首次人工维护从[人工接管与源码导读](../engineering/研发规范/09-人工接管与源码导读.md)进入，按具体故障定位用例和恢复入口；当前未决现场仍只查活动交接，不能根据源码注释重放旧操作。

| 目录 | 职责 | 需要避免 |
|---|---|---|
| `bin/` | 装配 Commander、环境/资源路由、顶层错误出口 | 在注册树中实现发行规则；导入 index 触发真正 CLI 来做只读检查 |
| `commands/` | 解析输入、交互菜单、装配显式交互端口、调用用例及展示结果 | 自行发平台请求或复制业务校验 |
| `domain/` | 账号/初始化/单资源/合集等场景编排和规则；在原事务位置请求用户决定 | 直接读TTY、console或依赖终端适配器；越过恢复、身份和环境门禁 |
| `local/` | 身份、工作稿、锁、事务与未决记录 | 把标题当 ID；把工作稿变版本库；异常时丢数据 |
| `ports/` | 决定、通知及凭据存储等能力契约 | 具体TTY、SDK请求或全局可变实现 |
| `adapters/` | 按端口装配终端及凭据后端 | 资源业务规则、绕过用例前置校验 |
| `platform/` | tools-lib 适配、环境和凭据装配 | 再造一套 HTTP API；把读写 DTO 视为同一结构 |
| `core/` | 参数、交互、错误等小型公共能力 | 为单一例子增加通用框架；让公共工具反向依赖具体场景 |

```mermaid
flowchart TD
  A[bin/program 统一执行规则] --> B[commands 命令声明 参数和展示]
  B --> C[domain/resource 单资源发行与版本]
  B --> D[domain/collection 合集]
  B --> E[domain/node 与 exhibit 节点与展品]
  C --> F[policy authorization artifacts resourceProperties 共用业务能力]
  D --> F
  E --> F
  C --> G[local 身份 工作稿 锁和未决记录]
  D --> G
  E --> G
  F --> H[platform 严格响应与 tools-lib]
```

命令的作用域、查询模式、选择器和未决保护由所属factory通过`commands/shared/execution.ts`声明；`bin/program.ts`只按声明执行，不按命令路径猜业务。声明中敏感的参数预检仍先于恢复和写盘。声明描述执行边界，不代替用例自身的身份、环境与业务校验。

内置授权包通过 `registerAuthCommands` 自注册命令。`commands/shared/moduleRegistration.ts` 校验挂载和执行约束，`adapters/authModuleHost.ts` 接终端，`domain/authorization/runtime.ts` 提供账号、SDK 和通用日志。节点签入流程由授权包实现。

领域层可以按流程拆模块，共享模块需有真实复用点。单资源和合集共享能力发生变化时，两边分别验证，不用“一边调用成功”代替另一边。

| 业务入口 | 内部职责与导航 |
|---|---|
| `domain/resource/` | 单资源的create、bind、listing、online、validate；`version/`拥有首版、更新稿、提交、属性/配置/依赖编辑及恢复。公开命令仍按commands原分组，不跟着改名。 |
| `domain/collection/form/` | `model.ts`是纯模型/校验/请求投影，`store.ts`持有本地稿及CAS，`service.ts`编排读取线上、pull和编辑。发行及目录仍在各自模块，不合进通用表单框架。 |
| `domain/artifacts/`与`resourceProperties/` | 前者拥有文件SSE解析，后者解释系统属性及共用键规则；两者不能反向引用单资源或合集用例。版本特有的inputAttrs继承/对账留在`resource/version/inputAttrs.ts`。 |
| `domain/policy/` | `templateCatalog.ts`处理纯模板目录与分页；`commands/shared/policyTemplateParameters.ts`复用参数输入。两侧菜单、通道、默认值和提交仍由命令/主体用例拥有。 |

`domain/node/`拥有节点资料与创建/恢复，`domain/exhibit/`拥有主题、展品与来源合同应用；两者通过唯一节点未决守卫协调跨展品副作用。节点资料和主题激活分别使用独立写前/成功投影，不把普通展品的上下架结果推测为主题已切换。`domain/shared/imageInput.ts`只提供有界本地图片快照和静态GIF检查，路径范围、格式与业务错误由调用者决定。

节点范围的未决分类与互斥在`domain/node/pending.ts`，展品恢复只使用它定义的展品操作子集。`local/statePaths.ts`只定位状态目录；identity、lock和transaction共同依赖它，避免以身份读写模块承担路径工具造成值导入循环。`local/remoteOperationTypes.ts`用判别联合约束新写意图，磁盘记录仍由`remoteOperations.ts`的运行期schema校验，不能凭TS类型信任旧记录。

`local/remoteOperations.ts`负责账号/环境日志、锁及精确文件CAS；`remoteOperationPlans.ts`负责补签/应用/目录阶段的严格事实形状。业务领域决定如何核验远端，恢复不会重放日志中的请求或自动继续下一步。合同ID收到后先持久化，后续应用或目录失败不得诱导重签；合集单品与展品使用各自的排除规则。

auth-cli 的 `domain/resource-to-node/` 负责读取节点和来源、选版本和策略、确认及提交一次创建。节点归属和创建权限由后端按登录态校验。首次签入独立于主 CLI 的恢复记录及其锁。节点和已有展品的管理写入继续使用各自的记录及恢复入口。

依赖声明、签约授权和支付由 auth-cli 负责。主 CLI 仅通过 `adapters/authModuleHost.ts` 提供协议 v5 的账号、请求、交互和通用日志上下文。版本/合集仍保留既有依赖字段；`local/authorizationDataSchema.ts` 与 `legacyOperationBindings.ts` 仅校验数据和历史记录，不运行依赖授权工作流。

主 CLI 不再提供依赖声明、授权配置消费或支付实现，已有依赖数据仍随版本和合集表单保留。

`ports/interaction.ts`定义决定及通知契约；`adapters/terminalInteraction.ts`接入已有TTY封装并按调用时机判断终端，命令显式注入。没有端口的用例仅使用`core/headlessInteraction.ts`中的纯脚本规则，不探测宿主TTY。锁内的校验→确认→再次核验→写入顺序由用例持有，不能把确认提前到写入入口外。候选ID/code和编辑结果仍由领域校验；不把可变稿交给交互回调。

通用目录解析在`local/context.ts`，认证读取与环境核验在`domain/account/requireAuth.ts`；`login.ts`只负责登录。单资源类型服务在`domain/resourceTypes/service.ts`，菜单在`commands/shared/resourceTypePicker.ts`；合集类型服务在`domain/collection/resourceTypes.ts`。共享键规则在`domain/resourceProperties/`，不反向依赖单资源版本表单。`domain/policy/resourcePolicy.ts`负责单资源主体的策略用例，模板模型与共同写入仍分别在`template.ts`和`mutation.ts`。

`platform/response.ts`与`writeResponse.ts`只核验既有响应信封，不推断业务写入成功；`platform/pagination.ts`检查平台分页，`core/pagination.ts`解析用户页码。业务成功、拒绝及未知的核验仍由用例持有，不以通用解包代替精确读回。

平台错误统一沿`platform/api`的SDK有限投影和`core/platformError.ts`的消息选择器：明确失败显示后端msg，断网/超时或无有效原因才用CLI说明。domain只补对象、阶段与原恢复指引，不再拼接原始msg/field或以固定catch掩盖已知原因。读响应必须先验证状态再用data；部分写接口合法0码ACK可没有data，仍按用例精确读回。HTTP携带msg不等于写入拒绝证明，不能据提示清未决记录。规则见[平台错误设计](../engineering/产品设计/ARCHITECTURE/12-平台错误与写入状态.md)。

操作系统适配的唯一目录为 `platform/os/`，CLI、仓库脚本和测试装置共用。它只依赖Node或选定的底层库，不反向依赖业务、发布批准或验收裁决；tools-lib服务适配仍在上层 `platform/`。取舍、模块形式和迁移约束见[开发规范§9](../engineering/研发规范/01-开发规范.md#操作系统差异集中维护)。该目录按实际迁移创建，不为规范预建空框架。

只读注册树检查调用 `program.ts` 的 `createProgram()`，不执行 parse；`bin/index.ts` 会装配环境并执行命令，不是检查 API。

注释说明业务依据、不可见副作用、失败保留和为何采用该方案；不写“这里处理数据”一类复述。产品约束的变化先改设计；技术重构先列保留行为和回归，不因处于开发期降低验证标准。

## 仓库级质量工具

节点自建展品合集集中在`domain/exhibit/collection/`：access/types只读核主体5及类型，create只建节点合集，items管理成员关系，sort和autoCollect分别编排与规则。专用mutation处理批量部分成功及绑定ACK，recover只读核验；命令注册在`commands/exhibit/collection.ts`。它不导入作者`domain/collection`，不建立版本稿、不签约付款。`local/exhibitCollectionOperationPlans.ts`限定新日志计划及回执，通用node/pending保持同节点互斥；普通展品的旧写入和恢复语义保持原样。

- `scripts/quality/`：离线文档/脚本/明显秘密检查；其负例在 `test/quality/`。
- `scripts/release/`：固定候选、内容指纹、安装验证与发布边界，不承担业务规则。
- `test/acceptance/`：预期清单、结果协议、候选 bin 解析；旧脚本结果不冒充完整业务覆盖。
- `test/*.mjs`：候选场景生产者及少量驱动入口；真实dev与本机合成场景各自声明。观测器可经tools-lib只读核对，被测CLI必须是报告绑定的安装包；一次性修改仓库的维护工具不属于测试。

工具结果、未实现覆盖、平台阻塞和产品失败分别记录；规范工具本身通过不代表 CLI 所有功能通过。

`packages/cli/tests/`按被测职责分类：`commands/`测命令交互和装配，`domain/<业务>/`测用例及业务规则，`local/`、`platform/`和`core/`各测对应边界，跨业务旅程在`scenes/`。同级`helpers/`只放测试装置。`architecture/`检查层次/归属、值循环和网络入口，并保留负控；命令执行基线覆盖所有旧命令的路由差异，不能从新实现重算预期来消除回归。
