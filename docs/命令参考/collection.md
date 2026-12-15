# collection — 资源合集

<a id="collection-—-作者合集" name="collection-—-作者合集"></a>

[返回命令索引](./README.md) · [版本与能力限制](../版本记录.md)

本页说明命令的作用、参数和使用示例。环境、工作目录、交互问答和 JSON 输出规则见[公共约定](./README.md)。下表只列本命令的专用参数。当前版本的默认环境和能力范围见[版本记录](../版本记录.md)。

- [collection create](#collection-create)
- [collection bind](#collection-bind)
- [collection item list](#collection-item-list)
- [collection item add](#collection-item-add)
- [collection item rename](#collection-item-rename)
- [collection item remove](#collection-item-remove)
- [collection item move](#collection-item-move)
- [collection item sort](#collection-item-sort)
- [collection item auth status](#collection-item-auth-status)
- [collection item auth resolve](#collection-item-auth-resolve)
- [collection update](#collection-update)
- [collection collect-rules get](#collection-collect-rules-get)
- [collection collect-rules set](#collection-collect-rules-set)
- [collection form schema](#collection-form-schema)
- [collection form pull](#collection-form-pull)
- [collection form edit](#collection-form-edit)
- [collection form show](#collection-form-show)
- [collection publish](#collection-publish)
- [collection publish resume](#collection-publish-resume)
- [collection display set](#collection-display-set)
- [collection policy template list](#collection-policy-template-list)
- [collection policy template info](#collection-policy-template-info)
- [collection policy template apply](#collection-policy-template-apply)
- [collection policy list](#collection-policy-list)
- [collection policy set](#collection-policy-set)
- [collection online](#collection-online)
- [collection offline](#collection-offline)
- [collection log list](#collection-log-list)
- [collection contract list](#collection-contract-list)
- [collection contract show](#collection-contract-show)

## collection create

创建合集条目，不添加单品、不发布、不上架。

### 语法

```text
freelog-cli collection create [--type <type>] [--title <title>] [--name <name>]
```

### 用途与行为

创建资源合集条目及本地资源记录；type为可用的合集类型。不发目录、不发布、不上架。

--yes 时 type/title/name 全部必填，交互 name 可接受按标题生成的建议。create/bind 拒绝 --resource；建壳不发布或上架。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--type <type>` | 字符串；非交互必填 | 交互终端（TTY）可选择 | 填可创建资源合集的类型编号。编号未知时参见[创建合集](../常见任务示例/合集发布.md#1-创建合集)。 |
| `--title <title>` | 字符串；是否必填见本节说明 | 无；交互终端（TTY）按提示填写，非交互必须提供 | 合集标题。 仅传一次。 |
| `--name <name>` | 字符串；是否必填见本节说明 | 无；交互终端（TTY）按提示填写，非交互必须提供 | 合集授权标识短段；标识或策略/对象名称，不能用显示标题代替稳定ID；具体默认与约束见行为。 仅传一次。 |

### 输出与错误

标准输出（stdout）为合集resourceId纯文本；不提供成功JSON。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection create --type "<合集类型编号>" --title "我的合集" --name my-collection --yes
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection bind

将线上本人合集接入本地资源记录，不关联文件。

### 语法

```text
freelog-cli collection bind <target>
```

### 用途与行为

接入本人的线上资源合集；不拉取表单或自动发布。target明确ID或完整标识。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `target` | 字符串；必填 | 无 | 合集 id 或 username/name；一个值 |

### 输出与错误

标准输出（stdout）为本地资源记录文件名，例如 1.json；不提供成功JSON。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection bind "<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection item list

列出目录草稿单品。

### 语法

```text
freelog-cli collection item list [--search <text>]
```

### 用途与行为

查看服务端目录草稿，可按search筛选；JSON返回单品数组。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--search <text>` | 字符串；是否必填见本节说明 | 无；不筛选 | 按单品关键字筛选。 仅传一次。 |

### 输出与错误

`--json` 返回匹配的单品数组，没有结果时返回 `[]`。数组按目录顺序排列。每项包含 `itemId`（目录单品 ID）、`itemTitle`（单品标题）、`sortId`（排序值）和 `resourceId`（来源资源 ID）。平台提供来源名称时，还会返回 `resourceName` 或 `resourceTitle`。

文本模式每行依次显示单品 ID、来源资源 ID、单品标题和来源资源授权标识，以制表符分隔。空目录没有条目可显示。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection item list --resource "id:<合集ID>" --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection item add

将线上本人已上架普通资源加入目录草稿。

### 语法

```text
freelog-cli collection item add [source...] [--sign-policy <mapping>]
```

### 用途与行为

加入本人线上已有发行版本且已上架的普通资源。`source` 可多项，只有未启用 JSON 的普通交互终端可以省略并从线上选择。JSON 或非交互调用须提供来源。`--sign-policy` 可重复，用于按“资源ID=策略ID”匹配必要上游的已有合同。部分失败须核对结果分区。

每批最多 100 个不同资源。可以传裸 ID、完整授权标识，或加 `id:`、`name:` 前缀。普通交互中省略来源时，从本人已上架的普通资源中选择。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `source...` | 字符串列表；可选 | 交互终端（TTY）询问；非交互按行为提供 | 普通资源 id:<id> 或 name:<username/name>；省略时交互终端（TTY）从线上资源库选择；可传多项 |
| `--sign-policy <mapping>` | 字符串；可省略 | [] | 格式为 `资源ID=策略ID`，可重复。只匹配必要上游的已有合同。 |

### 输出与错误

已核验的 JSON 批次返回 `schemaVersion`、`outcome`、`added`、`unchanged`、`failed`。`outcome` 可为 `completed`、`partial` 或 `failed`。`added` 和 `unchanged` 是资源 ID 数组，`failed` 每项含 `resourceId` 和 `reason`。可能返回的 `retainedContractIds` 表示既有合同被保留，是否已授权需另查。明确部分或全部失败时退出 `5`，同时返回 `code`、`message` 和 `error`。整批结果待核验时退出 `6`，按错误提示用原操作 ID 查询，才能判断哪些单品已添加。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection item add "<本人已上架资源ID>" --resource "id:<合集ID>" --yes --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection item rename

修改目录草稿中的单品标题。

### 语法

```text
freelog-cli collection item rename <item-id> --title <text>
```

### 用途与行为

按目录item-id修改草稿单品标题，不改来源资源标题。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `item-id` | 字符串；必填 | 无 | 目录单品 itemId；一个值 |
| `--title <text>` | 字符串；必填 | 无；必须提供 | 新的单品标题。 仅传一次。 |

### 输出与错误

成功不提供结构化返回结果；用item list核对标题。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection item rename "<item-id>" --title "新目录标题" --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection item remove

从目录草稿移除单品，不删除来源资源。

### 语法

```text
freelog-cli collection item remove <item-id...>
```

### 用途与行为

按一个或多个item-id移除目录草稿条目，不删来源资源或合同。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `item-id...` | 字符串列表；必填 | 无 | 目录单品 itemId；可传多项 |

### 输出与错误

成功不提供结构化返回结果；用item list核对成员已移除。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection item remove "<item-id>" --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection item move

移动目录草稿中单品的位置。

### 语法

```text
freelog-cli collection item move <item-id> [--before <item-id>] [--after <item-id>]
```

### 用途与行为

将草稿单品移到另一条之前或之后；before/after二选一。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `item-id` | 字符串；必填 | 无 | 要移动的目录单品 itemId；一个值 |
| `--before <item-id>` | 字符串；是否必填见本节说明 | 无；before/after必须选一个 | 移动到指定单品之前；另一目录item-id，与after二选一。 仅传一次。 |
| `--after <item-id>` | 字符串；是否必填见本节说明 | 无；before/after必须选一个 | 移动到指定单品之后；另一目录item-id，与before二选一。 仅传一次。 |

### 输出与错误

成功后按新顺序输出完整目录草稿。每行依次显示单品 ID、来源资源 ID、单品标题和来源资源授权标识，以制表符分隔。传 `--json` 仍输出文本。需要结构化核对时，另用 [`collection item list --json`](#collection-item-list) 查看顺序。若返回 `COLLECTION_ITEM_RESULT_UNKNOWN`，先读回目录再决定后续操作。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection item move "<item-id>" --before "<另一item-id>" --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection item sort

按字段重新排序目录草稿。

### 语法

```text
freelog-cli collection item sort --by <field> [--asc] [--desc]
```

### 用途与行为

整体排序服务端目录草稿；by 为 added、title、resource-updated，asc/desc 必须且只能一个。需发布目录后对外生效。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--by <field>` | 字符串；必填 | 无；必须提供 | added/title/resource-updated；同时明确asc或desc。 仅传一次。 |
| `--asc` | 布尔开关；是否必填见本节说明 | false；须和desc二选一 | 升序。 仅传一次。 |
| `--desc` | 布尔开关；是否必填见本节说明 | false；须和asc二选一 | 降序。 仅传一次。 |

### 输出与错误

成功后按排序结果输出完整目录草稿，列顺序见 [`collection item move`](#collection-item-move)。传 `--json` 仍输出文本。需要结构化核对时，另用 [`collection item list --json`](#collection-item-list) 查看顺序。若返回 `COLLECTION_ITEM_RESULT_UNKNOWN`，先读回目录再决定后续操作。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection item sort --by title --asc --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection item auth status

查询指定目录单品的授权状态，只读。

### 语法

```text
freelog-cli collection item auth status <item-id...>
```

### 用途与行为

查询指定目录单品的总体授权状态。输出单品 ID、资源 ID 及已授权或未授权的状态，合同明细需在对应页面核对。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `item-id...` | 字符串列表；必填 | 无 | 目录单品 itemId；可传多项 |

### 输出与错误

每个单品一行，依次输出 `itemId`、`resourceId` 和 `已授权` 或 `未授权`，以制表符分隔。传 `--json` 仍输出文本。读到 `未授权` 表示查询成功且该单品未获得授权。单品不在目录草稿中时返回 `COLLECTION_ITEM_NOT_FOUND`。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection item auth status "<item-id>" --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection item auth resolve

核验及应用已有单品上游合同；新签约/支付去浏览器，不发布目录。

### 语法

```text
freelog-cli collection item auth resolve <item-id> [--sign-policy <mapping>]
```

### 用途与行为

核验并应用指定单品必要上游的已有合同，可能修改服务端目录草稿的合同应用映射；sign-policy明确匹配，缺合同引导浏览器。不签新合同、不支付、不发布目录。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `item-id` | 字符串；必填 | 无 | 精确目录单品ID；一个值 |
| `--sign-policy <mapping>` | 字符串；可省略 | [] | 格式为 `资源ID=策略ID`，可重复。只匹配必要上游的已有合同。 |

### 输出与错误

返回 `collectionId`、`itemId` 和 `results`。`results` 中每项包含 `itemId`、`contractId`、`changed`，可能另有 `currentlyAuthorized`。`changed:false` 表示该项没有写入。应用合同后还要核对授权状态。

多个上游合同分别应用，后项失败时前项可能已完成。失败后可用 `collection item auth status` 查看当前状态。平台明确拒绝且回执已保存时返回 `COLLECTION_ITEM_AUTH_REJECTED`。写入结果未确认、读回失败或拒绝记录未能保存时，返回 `COLLECTION_ITEM_AUTH_UNKNOWN`，需要核验原操作。两类提示都带原操作 ID 及恢复命令。也可用 [合集恢复查询](#collection-publish-resume) 找到单品操作 ID。核验前勿重复应用。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection item auth resolve "<item-id>" --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection update

修改合集标题、封面、简介、标签；不发布、不上架。

### 语法

```text
freelog-cli collection update [--title <text>] [--intro <text>] [--cover <path>] [--tag <text>] [--clear-tags] [--edit-tags]
```

### 用途与行为

至少提供一项明确的资料修改。省略的字段保持原值。`--tag` 可重复，传入的是完整新列表，累积至多 20 个不同标签，每个最多 20 字符。`--edit-tags` 单独打开交互编辑。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--title <text>` | 字符串；可省略 | 保留原值 | 合集标题，最多 100 字符。 |
| `--intro <text>` | 字符串；可省略 | 保留原值 | 合集简介，最多 200 字符，空串清空。 |
| `--cover <path>` | 路径；可省略 | 保留原值 | 本地 JPEG、PNG 或静态 GIF，最大 5 MiB，直接上传。 |
| `--tag <text>` | 字符串；可重复 | 省略时保留原标签 | 每次传一个标签，重复传入组成完整替换列表，不按逗号拆分。去除首尾空白及 `#` 前缀后若有重复会拒绝。与 `--clear-tags`、`--edit-tags` 互斥。 |
| `--clear-tags` | 布尔开关；是否必填见本节说明 | false；不清空 | 清空全部标签；不能与 --tag、--edit-tags 同用。 仅传一次。 |
| `--edit-tags` | 布尔开关；是否必填见本节说明 | false；不进入标签编辑 | 在交互终端编辑推荐、活动与自定义标签；不能与 --tag、--clear-tags、--json 同用。 仅传一次。 |

### 输出与错误

`--json` 返回 `{resourceId,changed,updated}`，其中 `updated` 只包含实际修改并核验过的资料。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection update --title "新标题" --resource "id:<合集ID>" --yes --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection collect-rules get

读取当前收录规则，只读。

### 语法

```text
freelog-cli collection collect-rules get
```

### 用途与行为

只读连载状态与自动收录规则。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

| 字段 | 含义 |
|---|---|
| `serializeStatus` | `0` 连载中，`1` 已完结 |
| `status` | `0` 关闭自动收录，`1` 开启自动收录 |
| `conditionType` | `1` 匹配全部条件，`2` 匹配任一条件。仅在开启时用于收录 |
| `filterConditions` | 条件数组，每项有 `key`、`limitOperatorType` 和 `value`。关闭时可能仍有已保存规则，未配置时为空 |

提交规则使用[单独的输入文件格式](../参考与排障/合集表单与收录规则.md)。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection collect-rules get --resource "id:<合集ID>" --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection collect-rules set

规则文件为数组，格式见[合集表单与收录规则](../参考与排障/合集表单与收录规则.md)。

仅修改显式字段；开启自动收录时必须给出规则 JSON 文件。

### 语法

```text
freelog-cli collection collect-rules set [--serialize <state>] [--auto <mode>] [--rules <path>]
```

### 用途与行为

至少提供一项修改。serialize=completed关闭自动收录但保留条件；与auto=all/any互斥。开启auto必须同时给非空rules，并先发布手工目录草稿。恢复serial不自动开启收录。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--serialize <state>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | completed 或 serial；completed/serial；完结关闭自动收录但保留规则。 仅传一次。 |
| `--auto <mode>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | off、all 或 any；off/all/any；开启同时给非空rules。 仅传一次。 |
| `--rules <path>` | 路径；开启自动收录时必填 | 保留对应字段原值 | 工作目录内、`.freelog/` 之外的规则 JSON。开启前须处理并发布手工目录改动。 |

### 输出与错误

返回与 [collect-rules get](#collection-collect-rules-get) 一致的规则摘要。写入直接更新线上规则。结果未知时用 `get` 或 Console 核对。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection collect-rules set --auto off --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection form schema

只读当前合集类型的系统字段和填写规则，无需本地表单稿。

### 语法

```text
freelog-cli collection form schema
```

### 用途与行为

只读当前合集类型的属性、可选配置及表单填写约束。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

返回 JSON。`systemInputs` 提供当前类型系统字段的定义，`supportsOptionalConfig` 表示是否支持可选配置。先核对这些信息，再用 `form pull` 导出的表单作为编辑输入。通用格式见[表单字段参考](../参考与排障/合集表单与收录规则.md#表单定义)。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection form schema --resource "id:<合集ID>" --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection form pull

初始化或拉取合集表单稿并导出 JSON。

### 语法

```text
freelog-cli collection form pull --out <path>
```

### 用途与行为

从发布时保存的内容建立本地操作稿；无已发版本时初始化表单，不读取Console草稿。覆盖已有内部表单稿须确认；out导出文件同名时直接覆盖，无单独确认。先备份编辑或选未占用的文件名，保留旧稿的编辑方式见表单管理。

`--out` 使用工作目录内、`.freelog/` 之外的路径。同名文件会直接覆盖。CLI 先保存内部表单稿，再导出 JSON；导出失败后先用 `collection form show` 核对当前工作稿。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--out <path>` | 字符串；必填 | 无；必须提供 | 写出完整 collection form JSON；导出JSON目标文件路径；同名直接覆盖，先备份。 仅传一次。 |

### 输出与错误

成功时将公开表单 JSON 写到 --out 指定文件，并在标准输出打印保存确认。使用 --json 时，成功提示仍是文本。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection form pull --out collection-form-new.json --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection form edit

校验表单 JSON 并保存本地稿。

### 语法

```text
freelog-cli collection form edit --from <path>
```

### 用途与行为

须先用 `collection form pull` 建立本地稿。读取工作目录内、`.freelog/` 之外的表单 JSON，校验后保存到本地稿。系统附加字段须完整，清空用显式空串。`dependencies` 必须与现稿一致。发行须另行执行。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--from <path>` | 字符串；必填 | 无；必须提供 | 完整 collection form JSON；经编辑的公开表单JSON；须保留未改字段及dependencies；[字段格式](../参考与排障/合集表单与收录规则.md)。 仅传一次。 |

### 输出与错误

始终输出已保存的完整公开表单 JSON。它表示本地稿已经更新。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection form edit --from collection-form-new.json --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection form show

查看当前合集的本地表单稿。

### 语法

```text
freelog-cli collection form show
```

### 用途与行为

只读当前本地表单操作稿。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

始终输出当前本地稿的完整公开表单 JSON。线上已发布状态需单独核对。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection form show --resource "id:<合集ID>" --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection publish

发布本地合集表单，并按需原子合并服务端目录草稿；不会上架。

### 语法

```text
freelog-cli collection publish [--include-items <mode>]
```

### 用途与行为

发布本地表单，并以include-items=auto/yes/no控制合并目录草稿；不自动上架。未决发布阻止重发。

默认 `auto`。有目录变化时合并目录，无目录变化时发布本地表单。`yes` 明确要求发布目录变化。`no` 只发表单，须已有本地表单稿。`auto` 在目录与本地稿均无待提交内容时返回 `COLLECTION_PUBLISH_NOTHING_TO_DO`。合并目录时若无本地表单稿，使用已发布的表单或初始表单。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--include-items <mode>` | 字符串；是否必填见本节说明 | auto | auto、yes 或 no。 仅传一次。 |

### 输出与错误

文本“合集变更已发布；未执行上架。”；没有成功JSON。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection publish --include-items yes --resource "id:<合集ID>" --yes
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection publish resume

核验结果待确认的原发布或单品操作，按需显式收尾。

### 语法

```text
freelog-cli collection publish resume [operation-id] [--apply]
```

### 用途与行为

省略操作 ID 时，命令默认只读核验合集发布记录，并在 `itemOperations` 中列出单品未决操作。只有单品记录时，也能用这一命令找到操作 ID。指定操作 ID 后，只核验该项。

同时传 `--apply --yes` 才会尝试收尾。省略操作 ID 时只收尾合集发布记录。收尾单品操作必须指定 ID。命令会保留后来编辑的稿件。仍无法核实时保留待处理记录，勿重发原请求。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `operation-id` | 字符串；可选 | 核验合集发布记录并列出单品未决摘要 | 使用原错误或 `itemOperations` 中的操作 ID。收尾单品操作时必填。 |
| `--apply` | 布尔开关；是否必填见本节说明 | false；只读核验 | 精确核验成功或明确拒绝后收尾；必须与 --yes 合用，后来变稿保留。 仅传一次。 |

### 输出与错误

不带 ID 时，`verification` 为 `confirmed`、`rejected`、`unconfirmed`、`legacy-unverifiable` 或 `no-publish-intent`。最后一个值表示只有单品未决记录，`applied` 为 `false`。若此时直接传 `--apply --yes`，会返回 `COLLECTION_ITEM_RECOVERY_ID_REQUIRED`。带 ID 时，查看 `confirmed` 和 `closed` 判断该操作是否已核验和已收尾。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。 恢复只核验和收尾，不是重试提交。

### 示例与关联入口

```sh
freelog-cli collection publish resume --resource "id:<合集ID>"
freelog-cli collection publish resume "<操作ID>" --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [操作恢复](../参考与排障/操作恢复.md#资源合集发布与单品操作)

## collection display set

修改本地表单中的合集展示设置。

### 语法

```text
freelog-cli collection display set [--sort <mode>] [--title <mode>] [--number <true|false>] [--image <true|false>] [--description <true|false>] [--view <mode>]
```

### 用途与行为

需要已有本地表单稿。至少提供一项修改，省略字段保持原值。保存本地表单后用 `form show` 核对，待 `collection publish` 提交后才在线上生效。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--sort <mode>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | ascending 或 descending；ascending/descending；仅改展示方向。 仅传一次。 |
| `--title <mode>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | resource-title/serial-number/custom/hidden。 仅传一次。 |
| `--number <true|false>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | 是否展示序号；true/false字符串。 仅传一次。 |
| `--image <true|false>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | 是否展示图片；true/false字符串。 仅传一次。 |
| `--description <true|false>` | 字符串；是否必填见本节说明 | 保留当前展示开关 | 仅字符串true或false；不接受空串。 仅传一次。 |
| `--view <mode>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | list 或 card；list/card。 仅传一次。 |

### 输出与错误

直接输出已保存的display JSON；仅本地稿改变，发布后线上生效。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection display set --view list --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection policy template list

浏览并选择授权策略模板；交互终端（TTY）每页 20 条。

### 语法

```text
freelog-cli collection policy template list
```

### 用途与行为

交互终端（TTY）分页选择、编辑、预览及确认；JSON只读输出全部可用collection模板和参数。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

--json 返回 schemaVersion/subject/templates；模板含 ID、全文、fingerprint，以及修改数值所需的参数编号（`slot`）、类型、默认值和限制。空列表不表示查询失败。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection policy template list --resource "id:<合集ID>" --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection policy template info

查看一个授权策略模板的完整参数说明。

### 语法

```text
freelog-cli collection policy template info <templateId>
```

### 用途与行为

只读一条模板的全文、编号、指纹与参数要求。文本输出还会展示非交互命令骨架。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `templateId` | 字符串；必填 | 无 | 模板编号；一个值 |

### 输出与错误

`--json` 返回 `schemaVersion`、`subject` 和 `templates`。成功时 `templates[0]` 是唯一一项，含 ID、全文、指纹和参数定义。找不到当前合集适用的模板时返回 `POLICY_TEMPLATE_INVALID`。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection policy template info "<模板ID>" --resource "id:<合集ID>" --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection policy template apply

按精确模板 ID 添加授权策略；脚本/AI 请显式传入全部参数。

### 语法

```text
freelog-cli collection policy template apply <templateId> [--name <name>] [--template-fingerprint <fingerprint>] [--param <slot=value>]
```

### 用途与行为

创建模板策略；非交互必须name、template-fingerprint、全部param及yes。收费模板先核结算资格，缺少时引导浏览器，不代开户。

选用合集适用的模板。交互编辑和直接提交的触发条件、策略名称和参数填写方法见 [policy template apply](./policy.md#policy-template-apply)。交互编辑时在菜单里填写名称，需要人工核对并确认时省略 `--yes`。直接提交会按提供的参数创建策略。结果未知时退出 `6`，先查询合集策略列表。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `templateId` | 字符串；必填 | 无 | 模板编号；一个值 |
| `--name <name>` | 字符串；直接提交时必填 | 交互终端（TTY）按提示填写 | 策略名，去掉首尾空白后长度为 2 至 20 个字符，且在当前合集内唯一。 |
| `--template-fingerprint <fingerprint>` | 字符串；是否必填见本节说明 | 交互终端（TTY）读取当前模板；非交互必须提供 | template list --json 返回的模板指纹；template list/info JSON返回的当前模板fingerprint；变化后重新确认，不自行编造。 仅传一次。 |
| `--param <slot=value>` | 字符串；是否必填见本节说明 | [] | 格式为“参数编号=修改数值”；编号来自模板的 slot 字段。按模板要求填写数字（number）、选项值（select）或日期时间（datetime，格式 YYYY-MM-DD HH:mm）。可为不同编号重复传入此选项，每个编号只能出现一次；脚本必须填写全部项目，采用默认值时也要填写。 |

### 输出与错误

--json 返回 {schemaVersion:1,templateId,policyName,status:"enabled"}，不包含策略ID，创建后用policy list核对。结果未知退出6。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection policy template apply "<模板ID>" --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection policy list

查看当前合集的全部自身授权策略。

### 语法

```text
freelog-cli collection policy list
```

### 用途与行为

只读本合集全部策略，不分页。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

每条策略一行，依次显示策略 ID、策略名称和 `on`（启用）或 `off`（停用），以制表符分隔。列表为空时显示「还没有授权策略」。传 `--json` 仍输出文本。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection policy list --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection policy set

启用或停用合集自身策略。

### 语法

```text
freelog-cli collection policy set --id <policyId> [--on] [--off]
```

### 用途与行为

id必填，on/off二选一；已上架不能停用到零条启用策略。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--id <policyId>` | 字符串；必填 | 无；必须提供 | 策略编号。 仅传一次。 |
| `--on` | 布尔开关；是否必填见本节说明 | false；须和off二选一 | 启用。 仅传一次。 |
| `--off` | 布尔开关；是否必填见本节说明 | false；须和on二选一 | 停用。 仅传一次。 |

### 输出与错误

操作完成后显示「已启用授权策略」或「已停用授权策略」，传 `--json` 仍输出文本。确认时拒绝操作会直接返回，退出码为 `0`，标准输出没有完成提示。需要核对最终状态时按 ID 在 [`collection policy list`](#collection-policy-list) 找到该策略。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection policy set --id "<策略ID>" --off --resource "id:<合集ID>"
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection online

上架已发布且已有启用合集策略的合集。

### 语法

```text
freelog-cli collection online [--visibility <scope>]
```

### 用途与行为

合集已发布且满足启用策略等条件后上架；visibility为public（默认，公开）或unlisted（非公开），不自动publish。非公开仍可通过链接查看和签约，不等于下架。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--visibility <scope>` | 字符串；是否必填见本节说明 | public | 公开范围：public 公开、unlisted 非公开；可选：public / unlisted 仅传一次。 |

### 输出与错误

`--json` 返回 `{resourceId, status, changed}`。`status: 1` 表示公开上架，`status: 8` 表示非公开上架。`changed: false` 表示已处于目标状态，未提交写入。文本模式分别提示已上架或已处于目标状态。

JSON 调用在需要写入时须传 `--yes`，缺少确认会返回 `FORM_NEED_YES`。若返回 `COLLECTION_SHELF_VERIFY_FAILED`，先核对线上状态。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection online --resource "id:<合集ID>" --yes --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection offline

下架合集；不删除目录、策略、表单或合同。

### 语法

```text
freelog-cli collection offline
```

### 用途与行为

只下架，不删除合集或来源单品。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

`--json` 返回 `{resourceId, status, changed}`，其中 `status: 4` 表示下架。`changed: false` 表示已经下架，未提交写入。文本模式分别提示已下架或已处于下架状态。

JSON 调用在需要写入时须传 `--yes`，缺少确认会返回 `FORM_NEED_YES`。若返回 `COLLECTION_SHELF_VERIFY_FAILED`，先核对线上状态。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection offline --resource "id:<合集ID>" --yes --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection log list

查询资源合集的更新日志。

### 语法

```text
freelog-cli collection log list [--limit <n>] [--order <order>] [--all]
```

### 用途与行为

只读查询更新日志。默认每页 100 条、按时间倒序。`--all` 最多读取 100 页和 10,000 条，使用 JSON 或非交互环境时需要同时传 `--yes`。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--limit <n>` | 字符串；是否必填见本节说明 | 100 | 每页条数，1 到 100。 仅传一次。 |
| `--order <order>` | 字符串；是否必填见本节说明 | desc | asc 或 desc。 仅传一次。 |
| `--all` | 布尔开关；可省略 | JSON 和非交互默认第一页，普通交互可选择下一页 | 一次读取全部分页结果。 |

### 输出与错误

`--json` 成功时输出一个数组。默认返回第一页，使用 `--all --yes` 返回读完的所有记录，没有记录时返回 `[]`。文本模式会把操作类型显示为中文。

| 字段 | 含义 |
|---|---|
| `resourceId` | 这条日志所属的资源合集 ID。 |
| `createDate` | 日志记录时间，保留平台原值。 |
| `resourceVersionId` | 平台提供时显示关联的资源版本记录 ID。 |
| `logId` | 平台提供时显示日志 ID。 |
| `operations[].operationType` | `CREATE` 为首次发布，`ADD` 为增加单品，`DELETE` 为移除单品。其他类型保留原值。 |
| `operations[].operationItems` | 受该操作影响的单品记录数组。对象字段由平台提供，例如 `itemId`、`itemTitle` 和来源 `resourceId`。 |

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection log list --resource "id:<合集ID>" --json
```

例如，一条增加单品的日志可能是：

```json
[
  {
    "resourceId": "<合集ID>",
    "createDate": "2026-12-01T02:00:00.000Z",
    "resourceVersionId": "<版本记录ID>",
    "operations": [
      {
        "operationType": "ADD",
        "operationItems": [{ "itemId": "<单品ID>", "itemTitle": "封面", "resourceId": "<来源资源ID>" }]
      }
    ]
  }
]
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection contract list

查询以当前合集作为授权方的合同。

### 语法

```text
freelog-cli collection contract list [--status <status>] [--search <text>] [--limit <n>] [--order <order>] [--all]
```

### 用途与行为

查询由本合集作为授权方的合同。可用 `--status`、`--search` 筛选，`--limit` 默认 100，`--order` 默认 `desc`。JSON 或非交互调用默认只读取第一页。明确传 `--all` 时最多查询 100 页、10,000 条，JSON 或非交互调用此时才需要 `--yes`。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--status <status>` | 字符串；是否必填见本节说明 | 无；不筛选 | active/terminated/abnormal；省略不筛选。 仅传一次。 |
| `--search <text>` | 字符串；是否必填见本节说明 | 无；不筛选 | 搜索合同。 仅传一次。 |
| `--limit <n>` | 字符串；是否必填见本节说明 | 100 | 每页条数，1 到 100。 仅传一次。 |
| `--order <order>` | 字符串；是否必填见本节说明 | desc | asc 或 desc。 仅传一次。 |
| `--all` | 布尔开关；可省略 | JSON 和非交互默认第一页，普通交互可选择下一页 | 一次读取全部分页结果。 |

### 输出与错误

`--json` 返回合同记录数组。默认返回第一页，使用 `--all --yes` 返回读完的所有记录。没有匹配时返回 `[]`，文本模式显示「暂无记录」。

| 字段 | 含义 |
|---|---|
| `contractId`、`policyId` | 合同 ID、对应的授权策略 ID。查看单份合同时传 `contractId`。 |
| `licensorId`、`subjectId` | 授权方 ID、合同标的 ID，本命令中均对应所查的合集。 |
| `licenseeId`、`licenseeName` | 被授权方 ID 和平台提供的名称。 |
| `status` | 合同状态。`0` 生效中，`1` 已终止，`2` 异常。 |
| `authStatus` | 授权状态。`1` 正式授权，`2` 测试授权，`3` 正式授权且含测试授权，`128` 未获得授权。合同生效也可能尚未获得授权。 |
| `createDate`、`updateDate` | 创建时间和平台提供的更新时间，保留平台原值。 |

平台未识别的状态保留原值，文本模式标记为「未识别」。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection contract list --resource "id:<合集ID>" --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## collection contract show

查看当前合集的指定合同。

### 语法

```text
freelog-cli collection contract show <contract-id>
```

### 用途与行为

只读本合集作为授权方的指定合同，不新签约、不付款。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `contract-id` | 字符串；必填 | 无 | 合同 contractId；一个值 |

### 输出与错误

`--json` 返回一份合同对象。字段含义见 [`collection contract list`](#collection-contract-list)。文本模式显示合同 ID、被授权方、标的、策略、合同状态及授权状态。合同不属于当前合集的授权合约时返回 `COLLECTION_CONTRACT_NOT_FOUND`。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli collection contract show "<合同ID>" --resource "id:<合集ID>" --json
```

[合集发布任务](../常见任务示例/合集发布.md) · [故障恢复](../参考与排障/故障排查与恢复.md)
