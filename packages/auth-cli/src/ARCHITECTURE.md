# auth-cli 源码架构

状态：2026-11-25，宿主协议 v5。依赖声明、授权与支付归本包，旧依赖宿主接口已移除；当前只注册 exhibit add。本页约束源码职责，业务规则以[授权服务](../docs/产品设计/授权服务.md)为准，公开包接口以[包 README](../README.md)为准。

## 三层与场景目录

源码按**注册入口 → 命令层 → 业务实现层**组织。注册函数负责把命令挂入主CLI；命令层接收参数、取得运行上下文并输出结果；业务实现层拥有完整场景流程。命令层不得复制一套业务流程，业务层不得反向依赖命令层。

| 层或支撑目录 | 入口与职责 | 依赖边界 |
|---|---|---|
| 注册入口 | `index.ts` 导出，`module/register.ts` 校验协议并装配；`commands/register.ts` 定义命令树及绑定处理函数 | 注册不读取 runtime、认证、请求或写盘 |
| 命令层 | `commands/node.ts` 参数转换、取得运行上下文、调用用例及输出 | 调用 domain，不直接请求平台或操作日志 |
| 业务实现层 | `domain/resource-to-node/` 唯一签入流程、节点选择、查询、表单及提交；`domain/registry.ts` 内部表单场景分派 | 不依赖命令层，不接触主CLI私有文件；平台请求只经 api |
| 请求封装 | `api/nodes.ts`、`resources.ts`、`presentables.ts` | 每个请求函数显式写方法和完整路径，按 `/v数字/key` 的 key 归文件；资源类型也归 resources |
| 传输与端口 | `http/request.ts` 平台逐请求截止与取消；其余 `http/` 为内部调试传输、环境及对象检查；`module/` 宿主契约；`ui/` 内部调试交互 | 认证及账号由宿主提供；exhibit add 不调用 journal |

正常集成链为 `registerAuthCommands → registerNodeSigningCommand → executeNodeSigningCommand → runResourceToNode → load/interact/submit → api`。创建恢复导出已经移除。

**`domain/` 下每个业务场景建立以场景命名的子目录**，例如资源签到节点是 `resource-to-node/`。一个命令与一个场景不必同名；先确定业务动作与责任边界，再命名目录。不要按平台接口的 key、单个数据实体或命令注册名切业务目录，也不要把同一 `exhibit add` 的流程拆到 `domain/node/` 与 `domain/resource-to-node/` 两处。场景内部可按加载、交互、提交等真实职责拆文件，不为每项前置校验单设大文件，也不引入未被场景使用的抽象。

## 请求与传输

`api/` 中**每一个使用的请求**都由本包函数封装，函数写明 HTTP 方法及完整请求路径；即使 tools-lib2 已有现成业务接口也不能直接在场景里调用。请求函数按路径 `/v${num}/${key}` 中的 `key` 分文件，例如 `/v2/resources/...` 归 `api/resources.ts`；不同 key 不集中塞进单个接口文件。

`api` 通过 `http/request.ts` 复用同一 Node tools-lib 的 `FUtil.Request` 通用传输，保留 SDK 环境、认证、信封和真实错误类型，不调用 `FServiceAPI` 已封装业务接口。`runtime.sdk` 保留协议兼容字段；当前宿主固定使用与 FUtil 相同的模块单实例，不支持通过替换此字段注入另一套传输。请求期限与真实取消属于传输层，业务目录不另建读取控制、超时包装或模拟 HTTP 桥。测试通过既有用例 API 端口或 Axios adapter 注入合成请求。

保留内部 `createAuthSession` 调试入口及 HttpClient；其端点函数也按 key 放入 api。内部 `formSession.ts` 复用表单/构造函数；它只供既有独立表单调试，不是正式命令或恢复保证。正式命令直接传业务上下文及名称查询函数，不模拟HTTP，不嵌套调用表单调试会话。

新增请求在对应 key 文件定义函数并补端点契约测试。新增业务先补正式规格及用例，再按三层与场景目录接入；依赖声明及支付新命令未实现，不继续采用旧 query/preflight 提供者接口。静态边界守卫见 `tests/architecture.test.ts`，请求契约见 `tests/api-contracts.test.ts`。

## resource-to-node 场景的当前约束

策略选择使用复选框，空格切换勾选、回车确认；一次可选多条，空选择不提交。

命令行可重复传入 --sign-policy <来源资源ID=策略ID> 指定多条不同的启用策略；每条均属于当前来源，创建请求一次提交全部策略 ID，重复 ID 在提交前拒绝。已明确指定时不打开策略选择菜单。

- `exhibit add` 只由这一场景实现，顺序是选择节点 → 填展品标题 → 填授权标识并查重 → 选择策略 → 查看所选条款并确认 → 创建。策略选择列表只显示名称和 ID，不显示策略正文；最终确认摘要展示所选策略的完整条款。交互调用未传 `--sign-policy` 时必须让用户选择至少一条启用策略；已明确给出的字段不重复提问。`--yes` 和非交互调用不代选策略，缺少明确策略时报错。
- `--version` 可省略。普通资源默认使用来源的 `latestVersion`，并核实它属于已发行版本。显式版本也须已发行。资源合集的兼容版本固定为 `1.0.0`。确认摘要展示来源类型和本次固定版本，之后新发版本不改本次请求。
- 查询只取得创建所需信息，并核实节点与资源可读取。节点归属、token权限、合同复用及最终创建条件交给后端裁决；CLI不为这些条件单设重型前置事实校验。
- 确认后只发一次创建POST。成功使用响应中的展品ID；传输失败或响应不确定如实报错，不自动重试。本场景不写 `prepared/sending` 等操作记录，不保留 `journal.ts` 或 `recover.ts`，也不提供创建恢复。
- 旧版 `exhibit-create` 记录不自动删除，但不再恢复或阻拦节点写入。这条取舍仅适用于此创建场景；其它节点、展品、依赖及支付操作有各自的状态与恢复规则。
