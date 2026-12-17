# auth-cli 模块对接

本包是随主 CLI 内联的授权模块，`private: true`。用户只安装并登录 `freelog-cli`。本页是双方公开接口的唯一正文；产品规则看[授权服务](./docs/产品设计/授权服务.md)。本地实现不代表已经发布。首次接手请读[协作参考](./docs/协作参考/README.md)：按四个情境说明已有接线、待开发项、联调及文档职责；无需等待主CLI候选文档。

依赖声明（添加、删除、范围等）、签约授权、合同及支付均由本包负责。主 CLI 仅提供通用宿主能力，不再维护依赖授权缓存、通知、发行预检提供者或支付命令。

## 先看职责

```mermaid
sequenceDiagram
  participant User as 用户或Agent
  participant Main as 主CLI
  participant Auth as auth-cli
  participant API as 平台
  Main->>Auth: registerAuthCommands(host)，仅装配
  Auth->>Main: 注册展品创建命令
  User->>Auth: freelog-cli exhibit add 来源及明确参数
  Auth->>Main: 执行时取得同一账号、SDK及终端
  Auth->>API: 查询节点、来源、版本及类型配置
  Auth->>User: 选策略、展示条款、确认
  Auth->>API: 仅一次创建
  Auth->>User: 返回创建响应中的展品ID
```

包完整拥有签入业务；主CLI不调用节点签约服务、不构造创建DTO、不拦截业务URL。主CLI保留独立的市场搜索、节点和展品运营管理；市场结果给出来源信息，用户或Agent独立执行签入命令。

## 已实现的接口

类型与函数从包根导出，源码分层及请求归属见[源码架构](./src/ARCHITECTURE.md)。准确签名看[contract.ts](./src/module/contract.ts)。

| 接口 | 责任 |
|---|---|
| `AUTH_MODULE_PROTOCOL = 5` | 宿主和模块协议版本；不匹配时拒绝注册；v5 移除旧的依赖宿主服务和提供者注册 |
| `registerAuthCommands(host)` | 纯装配，不读凭据、请求平台或写盘；当前注册 `exhibit add` |
| `host.register(parent, command, {query?})` | 包创建Commander节点，指定父路径；宿主拒绝名称/别名冲突、重复共享旗标及不存在父节点，统一添加账号域执行声明 |
| `host.options(command)` | 获取统一yes/json；其他共享旗标由宿主处理，不在包内另解cwd或环境 |
| `host.runtime(command)` | 仅命令执行时获取上下文；JSON/非TTY不打开交互菜单 |
| `host.output(value)` | 最终结果的单一JSON输出，过程及提问走stderr |

共享参数由宿主加入，包不得重定义`--env/--yes/--cwd/--json/--resource`。线上授权命令不接受作者资源选择器。包可以向已有组注册叶子，也可以注册自己的组，不要求主CLI逐个预留命令。新增命令仍同步包负责的设计、测试与手册，并经过联合验收，注册能力不是产品批准。

### 运行上下文

- `account` 提供当前环境（`prod`、`dev` 或 `test`）和用户 ID。`assertAccount()` 在异步等待后的写入和收尾前重核同一环境与账号。生产环境支持用 `exhibit add` 签入资源，须在网页办理的步骤使用该环境的 Console。凭据由宿主的共享请求实例管理。
- `sdk`：保留宿主已配置的完整tools-lib SDK协议字段。包的请求统一在 `src/api/` 按 `/v数字/key` 分文件，用函数显式封装方法和完整路径，通过同一SDK的 `FUtil.Request` 通用传输发送，不直接调用SDK已封装业务接口。增加普通授权请求不需要主CLI增补URL开关。当前宿主固定同一模块单实例，保留真实错误类型和认证配置；不支持通过替换sdk字段注入另一套传输。
- `prompts/reporter/yes`：统一交互与通道。yes只代表明确确认，不代选策略或跳业务校验；纯JSON缺参受控报错。
- `journal`：保留协议v3字段，供其它宿主能力使用；`exhibit add`不调用。

日志仍只接受宿主现有kind。新增持久操作类型、发行字段或新宿主能力需要双方升级协议/schema；不能承诺新增所有业务都无需联动。包不接触N文件、目录、稿修订或锁路径。工作稿和统一日志是两种不同的数据。

### 创建请求

不再产生`exhibit-create`记录；旧记录保留原始文件，但不参与节点写入拦截，也不再提供创建结果恢复。每次平台请求15秒，传输层处理超时和取消；人工输入不计网络期限。

确认后只发一次 POST。平台明确拒绝时报告可展示的业务原因。创建请求超时、传输中断或回执缺少展品 ID 时返回 `EXHIBIT_CREATE_UNKNOWN` 并提示查询节点展品。CLI 不自动重试，此创建动作不生成本地恢复记录。

新签入结果保留exhibitId/nodeId/reused等字段。创建、合同成立、付款、实际授权及上架分别报告。默认未支付，不假称已经能访问内容。`AuthCommandError(message, code, {category})`只携带安全message、稳定code和封闭类别，主CLI统一转换为错误输出，不展开原始HTTP异常。

### 共用错误类别与退出码

公开类型`AuthFailureCategory`为input、auth、not_found、rejected、result_unknown、processing、cancelled、other。包必须按本次实际业务阶段选择类别，不按code子串或中文消息猜测；不能传入自定义退出码/outcome或原始响应。用包内现有相对路径引用AuthCommandError，模块外从包根导入。

```ts
throw new AuthCommandError('请明确提供 --node <id>', 'NODE_REQUIRED', { category: 'input' });
```

主CLI对已登记code保留原语义；新code采用受控错误的合法类别，由宿主唯一推导outcome/退出码。非法类别、原型属性名和普通Error伪造属性不成为可信协议；原UNKNOWN不得被标为普通失败后重发。类别与数值的唯一定义见[机器错误与退出码](../cli/engineering/产品设计/ARCHITECTURE/14-机器错误与退出码.md)，使用流程见[共享能力与错误出口](./docs/协作参考/04-共享能力与错误出口.md#4-错误和退出码当前怎样协作)。包不调用主CLI私有formatter，不自行process.exit，不复制退出码映射。

## 当前能力和限制

- `exhibit add` 接受普通资源或资源合集的精确 ID 或完整授权标识。普通资源签入后成为展品，资源合集签入后成为签约展品合集。节点自建展品合集由节点运营功能创建，见[平台对象与术语](../../docs/术语说明.md#平台对象怎么对应)。
- 普通资源省略 `--version` 时采用来源的最新已发行版本，显式版本须已发行。资源合集的兼容版本固定为 `1.0.0`。默认自动更新状态来自类型配置。
- 同节点同源已有展品、未显式选新策略时返回已有；显式策略不静默忽略。
- 明确策略、完整条款、一次确认，POST只一次；节点权限和最终创建条件由后端校验。
- 已有展品补签尚未注册；依赖声明和支付归本包负责，本轮移除主 CLI 旧实现，不代表这些能力已经新增或发布。


## 保留的表单库

`createAuthSession`、HttpClient及AuthPrompts仍供包内部已有表单和调试面使用，不是主CLI的签约入口。其返回的presentableId/nodeId本身不证明完整业务成功；正式命令必须经过上面的完整用例。默认fetch只用于内部调试，主CLI集成使用统一SDK，不另登录或保存token。

## 开发验证

### 共用中文提示

本包直接使用共享 SDK 提供的 FI18n。查词、中文兜底及共享词表来源见[协作参考](./docs/协作参考/04-共享能力与错误出口.md)。

```ts
import { FI18n } from '@freelog-cli/tools-lib2/node';
// i18n: console.ui.sms_send_fail_msg（示例；授权业务请选择实际对应key）
const text = FI18n.i18nNext.t('console.ui.sms_send_fail_msg', { defaultValue: '验证码发送失败' });
```

这是共享SDK的Node FI18n入口，当前使用随包中文；首次t同步可用，不联网、不读取缓存语言，ready/retry也不发OSS请求。可用exists区分实际词与原文，缺词用defaultValue兜底；参数可插值，HTML仍需按终端语境安全处理。业务处注释实际key，无key如实标注，不发明后端errCode映射。不新增语言旗标、不自行切英文；未来国际化设置另行设计。

### 包内检查

最低Node22.14。包内执行`pnpm --fail-if-no-match --filter @freelog-cli/auth-cli verify`。主CLI回归通过真实注册命令验证JSON、节点未决、确认后变化、超时取消、SDK错误及旧恢复；测试替身不等于真实dev、浏览器或三平台验收。外仓只读，后续能力由本包独立实现和交接，不覆盖主CLI私有目录。
