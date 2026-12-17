# 命令参考与公共运行约定

这里是命令、参数和输出的查询入口；完整任务顺序见[任务示例](../常见任务示例/README.md)。每条命令的定义在下方索引对应页面维护，教程不重复参数表。能力起点、安装包与开发稿差异统一见[版本记录](../版本记录.md)。

命令中断或没收到写入结果时，先按原操作查[恢复指南](../参考与排障/操作恢复.md)。

## 帮助与语法

```sh
freelog-cli --cli-version
freelog-cli --help
freelog-cli version --help
freelog-cli version attr add --help
```

`<值>` 必填，`[值]` 可省略，`...` 表示多个值。方括号中的选项仍可能因非交互调用、互斥组合或业务条件变成必填，以该命令参数表为准。位置参数按语法顺序提供；选项建议放在完整命令之后。含空格、`|` 或通配符的值必须加引号。

单值选项通常重复时最后一个值生效，不会累积；参数表注明可重复的列表选项才追加。不同层级重复指定公共选项容易产生歧义，请只在最终命令处给一次。不能用重复选项绕过互斥或业务校验。

只有具体操作命令才能执行；`version`、`policy` 等分组用 `--help` 查子命令。`init`、`collection publish`、`version attr review` 既有子命令，也可独立执行。

## 常用词说明

不熟悉交互终端（TTY）、JSON、工作目录或工作稿时，先查[术语说明](../术语说明.md)。下面直接说明参数和运行规则；英文命令、参数及 JSON 字段保持原样填写。

## 公共参数

| 选项 | 类型、默认值 | 作用和适用范围 |
|---|---|---|
| `--cwd <dir>` | 路径；默认当前工作目录 | 指定本次操作使用的本地文件夹；CLI 在这里查找资源记录，并从这里向上查找登录账号。它不选择线上资源、节点或展品 |
| `--resource <selector>` | 字符串；省略行为按命令及交互模式 | 选择要操作的作者资源或合集。多数普通资源命令使用本地记录；支持线上选择的合集命令可用精确 ID 或完整授权标识 |
| `--yes` | 布尔；默认 false | 跳过允许跳过的确认；不绕过业务校验、登录或防止重复提交的检查。节点创建/删除仍有专用确认 |
| `--json` | 布尔；默认 false | 使用该命令支持的结构化输出；**不保证成功一定是 JSON，也不等于确认写入** |
| `-h, --help` | 布尔；默认 false | 输出帮助、退出0，不执行业务 |
| `-V, --cli-version` | 布尔；默认 false | 根命令输出CLI版本，退出0；不要用它替代业务版本参数 `--version` |

公共值参数出现时必须给值，不能把后续选项当值。`--cwd=--json` 表示名为 `--json` 的目录，不启用JSON；独立 `--` 结束选项解析，之后的内容当作位置参数。

## 环境与配置来源优先级

CLI 1.0.0 只连接生产环境。执行前核对账号、工程和线上目标。签入展品前查阅[版本支持范围](../版本记录.md#版本与能力支持范围)。

| 项目 | 实际优先顺序 | 例外和限制 |
|---|---|---|
| 工作目录 | `--cwd` → 当前进程目录 | 文件的相对路径以这个目录为起点；init 的文件路径以它创建的项目目录为起点 |
| 作者目标 | 明确位置目标（适用命令）或 `--resource` → 命令按本地记录数量和交互模式选择 | `resource show` 的位置目标与 `--resource` 互斥。合集的线上选择见下节。显示标题不能定位 |
| 登录 | cwd向上最近的工作区选择器 → 没有选择器时机器默认账号 | 已找到的选择器损坏、缺凭据或环境不符时停止，不跳过换账号 |
| 发行文件来源 | 本次artifact/storage-object → 所选本地资源记录中的文件来源 | 两个本次来源互斥；无来源报错，不默认取当前目录；见[首版](./create-version.md)及[新版](./update-version.md) |
| 命令专用参数 | 显式选项 → 该命令的本地状态或交互选择 → 该命令内置默认值 | 具体值逐条列在参数表；不存在可覆盖所有选项的通用配置文件 |

`package.json`、本地资源记录及工作稿各自提供对应业务的输入。各命令的参数以命令参考为准。

## 资源选择器

| 形式 | 示例 | 意义 |
|---|---|---|
| `id:<资源ID>` | `--resource id:<资源ID>` | 选择已经记录的稳定资源ID，推荐 |
| `name:<username/name>` | `--resource name:alice/demo` | 完整不可变授权标识，非显示标题 |
| `artifact:<路径>` | `--resource artifact:video.mp4` | 选择已记录该产物的普通资源；不更换文件 |
| `file:N.json` | `--resource file:1.json` | 精确选择工作目录中的资源记录，适合诊断 |

工作目录中只有一份资源记录时，CLI 可以自动选中它。有多份记录时，交互终端会让你选择；使用 `--yes`、要求明确指定资源的 JSON 查询或非交互脚本时，需要填写 `--resource`。传入空字符串不会自动选择资源。

`--artifact video-v2.mp4` 指定本次使用的文件；`--resource artifact:video.mp4` 根据之前记录的文件路径选择资源。这两个参数可以同时使用。

本地发行文件必须位于工作目录或其子文件夹内。路径可以是绝对路径，也可以相对于工作目录；CLI 保存的是相对路径。例如，`--cwd ./my-resource --artifact cover.png` 会读取 `my-resource/cover.png`。不同资源不能共用同一个文件，或使用彼此包含的文件夹；不能把工作目录本身、`.freelog/` 或指向工作目录外的符号链接作为发行文件。`storage upload` 允许上传工作目录外的文件，见该命令说明。

`resource show` 的位置参数直接填写资源 ID 或完整授权标识。`id:` 可用在 `--resource` 的值中。节点、展品、市场、存储及资源合集的 `create`、`bind` 拒绝作者选择器。账号和类型命令按各自参数选择目标。

合集管理命令可用 `id:` 或 `name:` 选择本人的线上合集，通过 `file:` 选择时需要已有本地记录。支持在终端选择合集的命令，省略选择器且本地无唯一合集时可列出本人线上合集。非交互时应给出精确目标。起草和发行对本地表单的要求见各命令页。

## 交互方式与确认

| 调用方式 | 行为 |
|---|---|
| 普通交互终端（TTY） | 命令可询问缺项、选择目标和确认；并非每条命令都有完整问答 |
| 非交互环境（非 TTY）／自动化 | 提供精确目标、必填参数及要求的确认；缺项时失败，不依赖菜单 |
| `--yes` | 只表示同意本命令允许跳过的确认，不补业务参数、不等于预览 |
| `--json` | 许多命令关闭问答，但不是全 CLI 统一保证。例如在交互终端（TTY）更新资料时仍可能询问，提示通过标准错误（stderr）通道输出；脚本应明确给参数和 yes |
| 验证码登录 | 必须由本人在交互终端（TTY）完成，不接受 yes/json/password-stdin；见[login](./login.md) |

查询列表也可能进入写流程：作者/合集 `policy template list` 和展品模板列表在普通交互终端（TTY）可选择并创建策略；JSON或非交互路径只浏览。创建节点须专用confirm-create；删除节点可先dry-run，再通过专用confirm-delete执行，二者互斥。不存在全局dry-run；不要给没有该参数的写命令编造预览。

## 输出与 JSON 适用范围

成功输出按各命令页的“输出与错误”定义。某些命令仍输出文本，例如login、bind、status、version draft pull、collection publish；传json也不会自动转换。storage、node及多数展品命令直接输出JSON，列表、详情与修改返回结果结构各不相同。

实际JSON模式下的普通错误向 **标准输出（stdout）输出一份JSON**，不会在标准错误（stderr）重复该错误；文本提示和交互诊断使用各命令规定的流。解析时不要合并标准输出（stdout）与标准错误（stderr）。帮助和CLI版本查询始终是文本。

普通失败非零退出，返回 `{code,message,category,outcome}`；批次保留自己的成功与失败明细，共同错误可能位于 `error` 内。示例：选项缺少值时退出2，尚未执行业务：

```json
{"code":"CLI_OPTION_VALUE_MISSING","message":"选项缺少必填值，请使用 --help 查看参数说明","category":"input","outcome":"error"}
```

各命令的成功结果没有统一的 `success` 外层结构。准备成功、已保存工作稿、已创建展品分别不能证明已发行、已上架或已获访问授权。结果字段及只读核对入口见各命令。

Agent／脚本按本页的输出约定、退出码及各命令的“输出与错误”解释结果。执行流程和可复制模板见[Agent 使用指南](../agent/agent-quickstart.md)。

## 退出码

| 退出码 | category／含义 | 处理与重试 |
|---|---|---|
| 0 | 正常完成 | 检查业务字段是否达到目标；取消等特定返回结果也按命令结果判断 |
| 1 | other／未分类失败 | 按code/message核对，不据此断定远端未执行 |
| 2 | input／输入错误 | 修正参数或输入再执行 |
| 3 | auth／登录、权限或授权问题 | 处理账号、权限或授权后再决定；写入已发出仍先核对 |
| 4 | not_found／目标不存在 | 核对精确ID、账号与环境，不直接创建替代对象 |
| 5 | rejected／明确拒绝 | 先消除拒绝原因；批次只处理未成功项 |
| 6 | result_unknown／结果未知 | `outcome=unknown`。按命令说明查询原目标。支持本机未决记录的操作可走恢复入口。确认前勿重发。 |
| 7 | processing／处理中或待收尾 | outcome=pending；继续原操作的查询或收尾 |
| 8 | cancelled／用户取消 | outcome=cancelled；停止流程，前序成功不会自动回滚 |

只读查询在网络恢复后可重试。写命令先核对是否已提交或部分成功，再决定下一步。具体回执见对应命令页，结果未知时按[排障与恢复](../参考与排障/故障排查与恢复.md)处理。

## 命令目录

按操作对象查找完整命令。参数与回执以目标章节为准。分组父命令可用 `--help` 浏览。

### 账号与工程

| 命令 | 用途 | 命令参考 |
|---|---|---|
| `login` | 登录 | [login](./login.md#login) |
| `logout` | 登出 | [logout](./logout.md#logout) |
| `init` | 建立首份本地资源状态 | [init](./init.md#init) |
| `init theme` | 主题项目 | [init](./init.md#init-theme) |
| `init widget` | 插件项目 | [init](./init.md#init-widget) |
| `template list` | 列出可用模板 | [template](./template.md#template-list) |
| `status` | 只打印线上和本地现状 | [status](./status.md#status) |

<a id="单资源与版本" name="单资源与版本"></a>

### 普通资源与版本

| 命令 | 用途 | 命令参考 |
|---|---|---|
| `type list` | 列出资源类型的完整层级路径 | [type](./type.md#type-list) |
| `type search` | 搜索资源类型 | [type](./type.md#type-search) |
| `type pick` | 挑选资源类型 | [type](./type.md#type-pick) |
| `type info` | 查看类型详情 | [type](./type.md#type-info) |
| `resource show` | 只读查询本人线上普通资源资料，不要求上架或已有发行版本 | [resource](./resource.md#resource-show) |
| `resource list` | 只读诊断本地资源状态（损坏时也可运行） | [resource](./resource.md#resource-list) |
| `resource sync` | 从平台同步本地资源标题 | [resource](./resource.md#resource-sync) |
| `resource recover` | 核对未完成的版本提交，或用 `--shelf` 查本机上下架待办 | [resource](./resource.md#resource-recover) |
| `bind` | 把已有线上资源的信息保存到本地 | [bind](./bind.md#bind) |
| `create` | 创建资源条目，暂不上传文件或发行版本 | [create](./create.md#create) |
| `version show` | 只读查看 | [version](./version.md#version-show) |
| `version set` | 修改本地记录里的默认文件或存储来源 | [version](./version.md#version-set) |
| `version draft pull` | 从指定或最新已发版本建立本地工作稿 | [version](./version.md#version-draft-pull) |
| `version draft discard` | 丢掉工作稿 | [version](./version.md#version-draft-discard) |
| `version draft import-storage` | 导入选定的存储附加属性或可选配置，不改变文件来源 | [version](./version.md#version-draft-import-storage) |
| `version draft description` | 只改工作稿描述 | [version](./version.md#version-draft-description) |
| `version description` | 改线上已发行版本号描述 | [version](./version.md#version-description) |
| `version attr add` | 加自定义属性 | [version](./version.md#version-attr-add) |
| `version attr set` | 改属性 | [version](./version.md#version-attr-set) |
| `version attr rm` | 删自定义属性 | [version](./version.md#version-attr-rm) |
| `version attr list` | 列稿上的属性 | [version](./version.md#version-attr-list) |
| `version attr review` | 查看或处理文件分析变化后的附加属性 | [version](./version.md#version-attr-review) |
| `version attr review discard` | 确认丢弃一项待复核附加属性 | [version](./version.md#version-attr-review-discard) |
| `version option add` | 加可选配置 | [version](./version.md#version-option-add) |
| `version option set` | 改可选配置 | [version](./version.md#version-option-set) |
| `version option rm` | 删可选配置 | [version](./version.md#version-option-rm) |
| `version option list` | 列可选配置 | [version](./version.md#version-option-list) |
| `create-version` | 提交首版 | [create-version](./create-version.md#create-version) |
| `update-version` | 指定新版本号并发行 | [update-version](./update-version.md#update-version) |
| `update` | 只改标题简介封面标签 | [update](./update.md#update) |
| `policy list` | 查看当前资源的全部授权策略及资源类型层级 | [policy](./policy.md#policy-list) |
| `policy template list` | 浏览并选择授权策略模板；交互终端（TTY）每页 20 条 | [policy](./policy.md#policy-template-list) |
| `policy template info` | 查看一个授权策略模板的完整参数说明 | [policy](./policy.md#policy-template-info) |
| `policy template apply` | 按精确模板 ID 添加授权策略；脚本/AI 请显式传入全部参数 | [policy](./policy.md#policy-template-apply) |
| `policy set` | 启用或停用策略 | [policy](./policy.md#policy-set) |
| `validate` | 只预检 | [validate](./validate.md#validate) |
| `online` | 上架 | [online](./online.md#online) |
| `offline` | 下架 | [offline](./offline.md#offline) |

<a id="作者合集" name="作者合集"></a>

### 资源合集

| 命令 | 用途 | 命令参考 |
|---|---|---|
| `collection create` | 创建合集条目，不添加单品、不发布、不上架 | [collection](./collection.md#collection-create) |
| `collection bind` | 将线上本人合集接入本地资源记录，不关联文件 | [collection](./collection.md#collection-bind) |
| `collection item list` | 列出目录草稿单品 | [collection](./collection.md#collection-item-list) |
| `collection item add` | 将线上本人已上架普通资源加入目录草稿 | [collection](./collection.md#collection-item-add) |
| `collection item rename` | 修改目录草稿中的单品标题 | [collection](./collection.md#collection-item-rename) |
| `collection item remove` | 从目录草稿移除单品，不删除来源资源 | [collection](./collection.md#collection-item-remove) |
| `collection item move` | 移动目录草稿中单品的位置 | [collection](./collection.md#collection-item-move) |
| `collection item sort` | 按字段重新排序目录草稿 | [collection](./collection.md#collection-item-sort) |
| `collection item auth status` | 查询指定目录单品的授权状态，只读 | [collection](./collection.md#collection-item-auth-status) |
| `collection item auth resolve` | 核验及应用已有单品上游合同；新签约/支付去浏览器，不发布目录 | [collection](./collection.md#collection-item-auth-resolve) |
| `collection update` | 修改合集标题、封面、简介、标签；不发布、不上架 | [collection](./collection.md#collection-update) |
| `collection collect-rules get` | 读取当前收录规则，只读 | [collection](./collection.md#collection-collect-rules-get) |
| `collection collect-rules set` | 仅修改显式字段；开启自动收录时必须给出规则 JSON 文件 | [collection](./collection.md#collection-collect-rules-set) |
| `collection form schema` | 只读当前合集类型的系统字段和填写规则，无需本地表单稿 | [collection](./collection.md#collection-form-schema) |
| `collection form pull` | 初始化或拉取合集表单稿并导出 JSON | [collection](./collection.md#collection-form-pull) |
| `collection form edit` | 校验表单 JSON 并保存本地稿 | [collection](./collection.md#collection-form-edit) |
| `collection form show` | 查看当前合集的本地表单稿 | [collection](./collection.md#collection-form-show) |
| `collection publish` | 发布本地合集表单，并按需原子合并服务端目录草稿；不会上架 | [collection](./collection.md#collection-publish) |
| `collection publish resume` | 核验待确认的原发布，按需显式收尾 | [collection](./collection.md#collection-publish-resume) |
| `collection display set` | 修改本地表单中的合集展示设置 | [collection](./collection.md#collection-display-set) |
| `collection policy template list` | 浏览并选择授权策略模板；交互终端（TTY）每页 20 条 | [collection](./collection.md#collection-policy-template-list) |
| `collection policy template info` | 查看一个授权策略模板的完整参数说明 | [collection](./collection.md#collection-policy-template-info) |
| `collection policy template apply` | 按精确模板 ID 添加授权策略；脚本/AI 请显式传入全部参数 | [collection](./collection.md#collection-policy-template-apply) |
| `collection policy list` | 查看当前合集的全部自身授权策略 | [collection](./collection.md#collection-policy-list) |
| `collection policy set` | 启用或停用合集自身策略 | [collection](./collection.md#collection-policy-set) |
| `collection online` | 上架已发布且已有启用合集策略的合集 | [collection](./collection.md#collection-online) |
| `collection offline` | 下架合集；不删除目录、策略、表单或合同 | [collection](./collection.md#collection-offline) |
| `collection log list` | 查询资源合集的更新日志 | [collection](./collection.md#collection-log-list) |
| `collection contract list` | 查询以当前合集作为授权方的合同 | [collection](./collection.md#collection-contract-list) |
| `collection contract show` | 查看当前合集的指定合同 | [collection](./collection.md#collection-contract-show) |

### 存储空间

用下列命令管理本人存储空间和文件。使用已有存储文件发行资源见[存储文件发行](../常见任务示例/存储文件发行.md)。

| 命令 | 用途 | 命令参考 |
|---|---|---|
| `storage usage` | 查询当前账号的存储用量 | [storage](./storage.md#storage-usage) |
| `storage bucket list` | 查询账号下自己创建的存储空间 | [storage](./storage.md#storage-bucket-list) |
| `storage bucket show` | 查看指定存储空间的详情 | [storage](./storage.md#storage-bucket-show) |
| `storage bucket create` | 创建存储空间 | [storage](./storage.md#storage-bucket-create) |
| `storage bucket remove` | 删除指定空存储空间 | [storage](./storage.md#storage-bucket-remove) |
| `storage list` | 分页查询空间内的存储对象 | [storage](./storage.md#storage-list) |
| `storage show` | 按对象 ID 查看文件详情 | [storage](./storage.md#storage-show) |
| `storage upload` | 上传对象或显式替换同名文件 | [storage](./storage.md#storage-upload) |
| `storage remove` | 删除指定存储对象 | [storage](./storage.md#storage-remove) |
| `storage recover` | 核验并按需收尾存储操作 | [storage](./storage.md#storage-recover) |

### 资源市场、节点与展品

| 命令 | 用途 | 命令参考 |
|---|---|---|
| `market search` | 搜索公开上架的普通资源或资源合集 | [market](./market.md#market-search) |
| `market show` | 按准确标识查询市场资源及版本 | [market](./market.md#market-show) |
| `node create` | 创建节点，每人最多 3 个，必须单独确认 | [node](./node.md#node-create) |
| `node recover` | 只读核验节点创建、资料、访问或删除；--apply --yes仅收尾，不重发 | [node](./node.md#node-recover) |
| `node show` | 查询本人节点资料及真实当前主题ID | [node](./node.md#node-show) |
| `node update` | 仅修改明确提供的节点资料；图片不裁剪 | [node](./node.md#node-update) |
| `node access set` | 暂停或恢复节点访问 | [node](./node.md#node-access-set) |
| `node delete` | 不可恢复地删除已暂停且资金安全检查通过的本人节点；--yes不能代替专用确认 | [node](./node.md#node-delete) |
| `node theme list` | 查询节点已有的主题展品 | [node](./node.md#node-theme-list) |
| `node theme current` | 查询节点当前生效的主题 | [node](./node.md#node-theme-current) |
| `node theme use` | 确认节点授权和消费策略后激活已有主题展品 | [node](./node.md#node-theme-use) |
| `node list` | 分页查询本人节点 | [node](./node.md#node-list) |
| `exhibit update` | 修改非主题展品的显式资料；不修改来源，不裁剪封面 | [exhibit](./exhibit.md#exhibit-update) |
| `exhibit properties show` | 查询来源、覆盖和有效值；intent可保存成完整的编辑JSON | [exhibit](./exhibit.md#exhibit-properties-show) |
| `exhibit properties set` | 按完整JSON保存来源可写覆盖与自定义信息；不修改来源定义 | [exhibit](./exhibit.md#exhibit-properties-set) |
| `exhibit version set` | 切换普通资源展品的展示版本 | [exhibit](./exhibit.md#exhibit-version-set) |
| `exhibit version auto` | 开启或关闭普通资源展品的自动更新 | [exhibit](./exhibit.md#exhibit-version-auto) |
| `exhibit list` | 分页查询指定节点的展品 | [exhibit](./exhibit.md#exhibit-list) |
| `exhibit show` | 按展品 ID 查看展品详情 | [exhibit](./exhibit.md#exhibit-show) |
| `exhibit online` | 上架普通展品或激活主题 | [exhibit](./exhibit.md#exhibit-online) |
| `exhibit offline` | 下架普通展品或展品合集 | [exhibit](./exhibit.md#exhibit-offline) |
| `exhibit recover` | 核验已有展品管理和节点自建展品合集的本机待办 | [exhibit](./exhibit.md#exhibit-recover) |
| `exhibit policy list` | 查看展品面向访客的消费策略 | [exhibit](./exhibit.md#exhibit-policy-list) |
| `exhibit policy set` | 启用或停用展品消费策略 | [exhibit](./exhibit.md#exhibit-policy-set) |
| `exhibit policy template list` | 浏览可用于展品的策略模板 | [exhibit](./exhibit.md#exhibit-policy-template-list) |
| `exhibit policy template apply` | 从指定模板创建展品消费策略 | [exhibit](./exhibit.md#exhibit-policy-template-apply) |
| `exhibit add` | 将普通资源或资源合集签入本人节点（1.0.0-rc.2） | [exhibit](./exhibit.md#exhibit-add) |

<a id="节点展品合集" name="节点展品合集"></a>

### 节点自建展品合集

| 命令 | 用途 | 命令参考 |
|---|---|---|
| `exhibit collection type list` | 查询节点自建展品合集可用的类型、编号和所属分类 | [exhibit](./exhibit.md#exhibit-collection-type-list) |
| `exhibit collection create` | 在本人节点创建展品合集，可同时填写封面、简介和标签 | [exhibit](./exhibit.md#exhibit-collection-create) |
| `exhibit collection list` | 查询本人节点自建的展品合集，每页50条 | [exhibit](./exhibit.md#exhibit-collection-list) |
| `exhibit collection show` | 查询自建展品合集；签约展品合集不可使用此入口 | [exhibit](./exhibit.md#exhibit-collection-show) |
| `exhibit collection item list` | 分页查询成员及节点侧授权观察，不显示合同或策略详情 | [exhibit](./exhibit.md#exhibit-collection-item-list) |
| `exhibit collection item add` | 收录 1 至 100 个本节点普通展品，市场资源须先签入节点 | [exhibit](./exhibit.md#exhibit-collection-item-add) |
| `exhibit collection item remove` | 仅按itemId移除成员关系，不删除展品、资源或合同 | [exhibit](./exhibit.md#exhibit-collection-item-remove) |
| `exhibit collection sort move` | 将所选成员作为一块移动到指定位置，块内保留原目录顺序 | [exhibit](./exhibit.md#exhibit-collection-sort-move) |
| `exhibit collection sort quick` | 由平台按添加时间、标题或资源首发时间快捷排序 | [exhibit](./exhibit.md#exhibit-collection-sort-quick) |
| `exhibit collection sort direction` | 只改变目录正/倒序展示，不改成员的实际排序 | [exhibit](./exhibit.md#exhibit-collection-sort-direction) |
| `exhibit collection auto show` | 查询当前自动收录规则，未配置时明确返回 | [exhibit](./exhibit.md#exhibit-collection-auto-show) |
| `exhibit collection auto set` | 从JSON文件保存并开启完整规则 | [exhibit](./exhibit.md#exhibit-collection-auto-set) |
| `exhibit collection auto on` | 开启已配置规则，保留条件和已有成员 | [exhibit](./exhibit.md#exhibit-collection-auto-on) |
| `exhibit collection auto off` | 关闭已配置规则，保留条件和已有成员 | [exhibit](./exhibit.md#exhibit-collection-auto-off) |
