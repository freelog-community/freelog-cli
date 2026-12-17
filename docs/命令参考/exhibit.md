# exhibit — 节点展品

[返回命令索引](./README.md) · [版本与能力限制](../版本记录.md)

本页说明命令的作用、参数和使用示例。环境、工作目录、交互问答和 JSON 输出规则见[公共约定](./README.md)。下表只列本命令的专用参数。当前版本的默认环境和能力范围见[版本记录](../版本记录.md)。

- [exhibit collection type list](#exhibit-collection-type-list)
- [exhibit collection create](#exhibit-collection-create)
- [exhibit collection list](#exhibit-collection-list)
- [exhibit collection show](#exhibit-collection-show)
- [exhibit collection item list](#exhibit-collection-item-list)
- [exhibit collection item add](#exhibit-collection-item-add)
- [exhibit collection item remove](#exhibit-collection-item-remove)
- [exhibit collection sort move](#exhibit-collection-sort-move)
- [exhibit collection sort quick](#exhibit-collection-sort-quick)
- [exhibit collection sort direction](#exhibit-collection-sort-direction)
- [exhibit collection auto show](#exhibit-collection-auto-show)
- [exhibit collection auto set](#exhibit-collection-auto-set)
- [exhibit collection auto on](#exhibit-collection-auto-on)
- [exhibit collection auto off](#exhibit-collection-auto-off)
- [exhibit update](#exhibit-update)
- [exhibit properties show](#exhibit-properties-show)
- [exhibit properties set](#exhibit-properties-set)
- [exhibit version set](#exhibit-version-set)
- [exhibit version auto](#exhibit-version-auto)
- [exhibit list](#exhibit-list)
- [exhibit show](#exhibit-show)
- [exhibit online](#exhibit-online)
- [exhibit offline](#exhibit-offline)
- [exhibit recover](#exhibit-recover)
- [exhibit policy list](#exhibit-policy-list)
- [exhibit policy set](#exhibit-policy-set)
- [exhibit policy template list](#exhibit-policy-template-list)
- [exhibit policy template apply](#exhibit-policy-template-apply)
- [exhibit add](#exhibit-add)

## exhibit collection type list

查询节点自建展品合集可以使用的类型，包含类型编号和所属分类。创建合集时选择具体类型，不选择上一级分类。

### 语法

```text
freelog-cli exhibit collection type list
```

### 用途与行为

查询节点自建展品合集可以使用的类型。结果为 `{data:[...]}`，各项包含 `code`、`name`、`path` 和 `children`。创建合集时从树中选择可用的末级类型，使用它的 `code`。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

本命令通过标准输出（stdout）返回 JSON。列表、详情和修改结果的字段各不相同，没有统一的 success 外层结构；请核对目标 ID、状态和每一项结果。--json 还会关闭本命令的交互问答。错误格式见公共约定。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection type list --json
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection create

在本人节点创建展品合集，不签资源、不发行版本。

### 语法

```text
freelog-cli exhibit collection create [--node <id>] [--title <text>] [--name <text>] [--type <code>] [--cover <path>] [--intro <text>] [--tag <text>]
```

### 用途与行为

创建本节点可独立授权的自建展品合集。可在创建时填写封面、简介和标签。CLI 确认创建成功后，再保存并读回资料。添加成员、配置合集自身的消费策略和上架分别操作。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--node <id>` | 字符串；是否必填见本节说明 | 交互终端（TTY）选择本人节点；非交互须提供 | 本人节点ID。 仅传一次。 |
| `--title <text>` | 字符串；是否必填见本节说明 | 无；交互终端（TTY）按提示填写，非交互必须提供 | 合集标题，1至100字符。 仅传一次。 |
| `--name <text>` | 字符串；是否必填见本节说明 | 无；交互终端（TTY）按提示填写，非交互必须提供 | 节点内唯一授权标识，规范化后1至60字符；标识或策略/对象名称，不能用显示标题代替稳定ID；具体默认与约束见行为。 仅传一次。 |
| `--type <code>` | 字符串；是否必填见本节说明 | 无固定值；交互终端（TTY）选择，脚本明确提供 | 填写展品合集类型编号。先用 `exhibit collection type list` 查询，再选择可用的具体类型；不能填写名称或上一级分类编号。 仅传一次。 |
| `--cover <path>` | 路径；可省略 | 不设置封面 | 本地 JPEG、PNG 或 GIF 图片，最大 5 MiB。 |
| `--intro <text>` | 字符串；可省略 | 不设置简介 | 最多 200 字符。 |
| `--tag <text>` | 字符串；可重复 | 不设置标签 | 最多添加 20 个互不重复的标签，每项非空且最多 20 字符。 |

### 输出与错误

返回数据中的 `exhibit.presentableId` 是已创建的展品合集 ID。`details.status=saved` 表示资料已保存并读回。`details.status=failed` 时命令以非零状态退出，仍返回创建成功的 ID。先读 `details.message`。若其中提示操作 ID，先用 `exhibit recover <操作ID>` 核验资料写入。随后用原展品 ID 查询、补齐仍缺的资料。

如果创建本身结果未知，按原操作 ID 核验。创建请求可能已发送时，即使暂时查不到展品也要保留记录，继续核对。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection create --node "<节点ID>" --title "展品合集" --name my-list --type "<展品合集类型编号>" --cover cover.png --intro "精选内容" --tag 精选 --tag 新作 --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection list

查询本人节点自建的展品合集，每页50条。

### 语法

```text
freelog-cli exhibit collection list [--node <id>] [--page <n>]
```

### 用途与行为

查询本人节点的自建展品合集，按page分页；不是资源合集列表。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--node <id>` | 字符串；是否必填见本节说明 | 交互终端（TTY）选择本人节点；非交互须提供 | 本人节点ID。 仅传一次。 |
| `--page <n>` | 字符串；是否必填见本节说明 | 1 | 从 1 开始的整数，每页 50 条。页码格式错误或超出可查询范围时会报错。重复指定时采用最后一个值；建议只传一次。 |

### 输出与错误

始终输出分页JSON：page/pageSize/total/hasPrevious/hasNext/data；data每项包含exhibit/resourceTypeCode/sortDirection，合集ID取exhibit.presentableId。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection list --node "<节点ID>" --json
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection show

查询自建展品合集；签约展品合集不可使用此入口。

### 语法

```text
freelog-cli exhibit collection show <collectionId>
```

### 用途与行为

只读指定自建展品合集详情，含已保存的封面、简介和标签。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

始终输出 exhibit/resourceTypeCode/sortDirection，另含presentableIntro/tags/coverImages，缺省可能为null；合集ID取exhibit.presentableId。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection show "<合集ID>"
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection item list

分页查询成员及节点侧授权观察，不显示合同或策略详情。

### 语法

```text
freelog-cli exhibit collection item list <collectionId> [--page <n>] [--keywords <text>]
```

### 用途与行为

查看成员，可按keywords筛选、page分页，并观察授权；不展开签约策略。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--page <n>` | 字符串；是否必填见本节说明 | 1 | 从 1 开始的整数，每页 50 条。页码格式错误或超出可查询范围时会报错。重复指定时采用最后一个值；建议只传一次。 |
| `--keywords <text>` | 字符串；是否必填见本节说明 | 无；不筛选 | 按标题或授权标识搜索。 仅传一次。 |

### 输出与错误

始终输出分页JSON，另含collectionId/nodeId/sortDirection；data每项含itemId/exhibitId/sortId及authorization，后续移动或删除使用itemId。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection item list "<合集ID>" --page 1 --json
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection item add

收录 1 至 100 个本节点普通展品。如需从市场新增展品，先用 [exhibit add](#exhibit-add) 签入节点，再选择要收录的展品。

### 语法

```text
freelog-cli exhibit collection item add <collectionId> --exhibit <id>
```

### 用途与行为

每批可收录 1 至 100 个不同的展品 ID。成员须是本节点未冻结的普通展品，主题和各类合集不符合条件。任一候选不合格时，CLI 在写入前拒绝整批。已收录的合格成员会跳过，合集最多 3000 个成员。收录成功仅表示加入目录，成员能否访问仍取决于其授权。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--exhibit <id>` | 字符串；必填 | 无；必须提供 | 要收录的展品ID，可重复传入；本节点普通展品ID，可重复，单次1至100项。 可重复累积。 |

### 输出与错误

输出 `{state,failedIds,changed,status}`。其中 `state.exhibitIds` 是查询时完整的现有成员，`failedIds` 仅记录本次新增失败的成员。`status` 为 `complete`、`partial` 或 `failed`。以 `status` 和 `failedIds` 判断完成情况，失败项非空时退出 `1`，已经添加的成员保留。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection item add "<合集ID>" --exhibit "<本节点普通展品ID>" --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection item remove

仅按itemId移除成员关系，不删除展品、资源或合同。

### 语法

```text
freelog-cli exhibit collection item remove <collectionId> --item <id>
```

### 用途与行为

每次可移除 1 至 100 个互不重复的成员。对每个成员传一次 `--item`，使用本合集成员的 `itemId`。操作只解除收录关系。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--item <id>` | 字符串；必填 | 无；必须提供 | 本合集itemId，可重复传入；当前展品合集成员itemId，可重复，不能传资源ID。 可重复累积。 |

### 输出与错误

始终输出 {state,failedIds,changed}；state含collectionId/nodeId/items，每项为itemId/exhibitId。核对failedIds与剩余成员。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection item remove "<合集ID>" --item "<成员itemID>" --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection sort move

将所选成员作为一块移动到指定位置，块内保留原目录顺序。

### 语法

```text
freelog-cli exhibit collection sort move <collectionId> --item <id> --position <n>
```

### 用途与行为

用 `--item` 选择 1 至 100 个互不重复的成员 `itemId`，一起移动至 `--position` 指定的位置。位置从 1 到当前成员总数，所选成员保留原目录中的相对顺序。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--item <id>` | 字符串；必填 | 无；必须提供 | 本合集itemId，可重复传入；当前展品合集成员itemId，可重复，不能传资源ID。 可重复累积。 |
| `--position <n>` | 字符串；必填 | 无；必须提供 | 目标位置，1至当前成员总数；1至当前成员总数，移动块保留内部原顺序。 仅传一次。 |

### 输出与错误

始终输出 {state,failedIds,changed}；state含collectionId/nodeId/itemIds，核对移动的成员块。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection sort move "<合集ID>" --item "<成员itemID>" --position 1 --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection sort quick

由平台按添加时间、标题或资源首发时间快捷排序。

### 语法

```text
freelog-cli exhibit collection sort quick <collectionId> --by <field> [--descending]
```

### 用途与行为

by为added/title/released；descending倒序，省略时标题升序、时间降序。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--by <field>` | 字符串；必填 | 无；必须提供 | added/title/released；默认标题升序、时间降序。 仅传一次。 |
| `--descending` | 布尔开关；是否必填见本节说明 | false；默认方向见行为 | 倒序；省略时标题升序，时间降序。 仅传一次。 |

### 输出与错误

输出 `state`、`failedIds`、`changed` 和 `order`。用 `order` 核对成员 `itemId` 的实际顺序。`state.exhibitIds` 用于核对成员展品的归属，排序以 `order` 为准。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection sort quick "<合集ID>" --by title --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection sort direction

只改变目录正/倒序展示，不改成员的实际排序。

### 语法

```text
freelog-cli exhibit collection sort direction <collectionId> (--ascending | --descending)
```

### 用途与行为

只改变目录展示方向，保留成员的实际排序。必须明确选择一个方向。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--ascending` | 与 `--descending` 二选一 | 无默认方向 | 按正序展示。 |
| `--descending` | 与 `--ascending` 二选一 | 无默认方向 | 按倒序展示。 |

### 输出与错误

成功返回 `{state,failedIds,changed}`，其中 `state` 包含 `collectionId`、`nodeId` 和 `direction`。同时传两个方向时返回 `CLI_OPTION_CONFLICT`，退出 2。两个方向都省略时返回 `EXHIBIT_COLLECTION_DIRECTION_REQUIRED`，退出 1。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection sort direction "<合集ID>" --ascending --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection auto show

查询当前自动收录规则，未配置时明确返回。

### 语法

```text
freelog-cli exhibit collection auto show <collectionId>
```

### 用途与行为

只读当前自动收录条件及启停状态。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

始终输出 {collectionId,nodeId,rule,configured}；未配置时rule=null。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection auto show "<合集ID>"
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection auto set

从JSON文件保存并开启完整规则。

### 语法

```text
freelog-cli exhibit collection auto set <collectionId> --file <path>
```

### 用途与行为

file为conditionType/filterConditions完整JSON；保存并开启规则，只收录未来新签入的匹配普通展品，不回扫或移除旧成员。

file须为包含conditionType/filterConditions的完整JSON。保存并开启规则，只收录未来新签入的匹配普通展品，不回扫或移除原成员。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--file <path>` | 字符串；必填 | 无；必须提供 | UTF-8规则JSON：conditionType、filterConditions；本地公开编辑JSON文件；结构见[展品配置与收录规则](../参考与排障/展品配置与收录规则.md)，不能传内部凭据或状态文件。 仅传一次。 |

### 输出与错误

始终输出 {state,failedIds,changed}；state含collectionId/nodeId/rule。保存规则不证明已收录任何新成员。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection auto set "<合集ID>" --file auto-rules.json --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection auto on

开启已配置规则，保留条件和已有成员。

### 语法

```text
freelog-cli exhibit collection auto on <collectionId>
```

### 用途与行为

开启已配置规则，保留条件和当前成员；不是立即批量补收录。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

始终输出 {state,failedIds,changed}；state含collectionId/nodeId/rule，按rule核对开关。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection auto on "<合集ID>" --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit collection auto off

关闭已配置规则，保留条件和已有成员。

### 语法

```text
freelog-cli exhibit collection auto off <collectionId>
```

### 用途与行为

关闭规则，保留条件及已有成员。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `collectionId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

始终输出 {state,failedIds,changed}；state含collectionId/nodeId/rule，不表示旧成员已删除。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit collection auto off "<合集ID>" --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit update

修改非主题展品的显式资料；不修改来源，不裁剪封面。

### 语法

```text
freelog-cli exhibit update <exhibitId> [--title <text>] [--intro <text>] [--tag <text>] [--clear-tags] [--cover <path>]
```

### 用途与行为

修改非主题展品明确资料；tag可重复且表示完整列表，与clear-tags互斥。cover 指定的本地图片最多5MiB且不裁剪。不改来源资源。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--title <text>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | 标题，非空且最多100字符。 仅传一次。 |
| `--intro <text>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | 简介，最多200字符；空串清空。 仅传一次。 |
| `--tag <text>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | 一个标签，可重复为完整新列表；仅与clear-tags互斥，不提供edit-tags。 可重复累积。 |
| `--clear-tags` | 布尔开关；是否必填见本节说明 | 保留对应字段原值；不补问 | 明确清空标签，与 --tag 互斥。 仅传一次。 |
| `--cover <path>` | 字符串；是否必填见本节说明 | 保留对应字段原值；不补问 | 明确的本地JPEG/PNG/GIF封面，最多5MiB；不裁剪。 仅传一次。 |

### 输出与错误

始终输出 {exhibitId,nodeId,changed,fields,exhibit}；exhibit是读回资料，含presentableTitle/presentableIntro/tags/coverImages等。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit update "<展品ID>" --title "新标题" --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit properties show

查询来源、覆盖和有效值；intent可保存成完整的编辑JSON。

### 语法

```text
freelog-cli exhibit properties show <exhibitId>
```

### 用途与行为

查看来源只读字段、配置定义/覆盖/有效值及自定义信息；返回可用于编辑的intent。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

成功时向标准输出（stdout）返回一个 JSON 对象。用 `exhibitId`、`nodeId` 和 `subjectType` 确认正在查看的展品。

| 字段 | 含义 |
|---|---|
| `source` | 来源资源 ID、资源类型编号和当前版本。节点自建展品合集的 `source.version` 为 `null`。 |
| `info` | 当前展品的标题、简介、标签和封面。 |
| `readOnly`、`readOnlyOverrides` | 来源的只读系统字段、自定义属性定义，以及展品已存在的只读覆盖。 |
| `options` | 可写配置的定义和覆盖。`override` 为 `null` 时使用 `defaultValue`。用 `effectiveValue` 和 `valueSource` 核对实际生效值及其来源。 |
| `custom` | 当前展品的自定义信息。 |
| `intent` | 可保存成编辑文件的 `options` 和 `custom` 两组。把该字段的值保存为 JSON 后再编辑。 |

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit properties show "<展品ID>"
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit properties set

按完整JSON保存来源可写覆盖与自定义信息；不修改来源定义。

### 语法

```text
freelog-cli exhibit properties set <exhibitId> --file <path>
```

### 用途与行为

从 [`exhibit properties show`](#exhibit-properties-show) 取出 `intent` 保存成 JSON，再编辑并提交。文件顶层仅接受 `options` 和 `custom`，整份查询结果会被判为格式无效。两组均必填，空数组表示清空该组。保留已存在的只读覆盖和作者资源定义。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--file <path>` | 字符串；必填 | 无；必须提供 | UTF-8 JSON文件，options/custom两组均必填；空数组显式清空可写组；本地公开编辑JSON文件；结构见[展品配置与收录规则](../参考与排障/展品配置与收录规则.md)，不能传内部凭据或状态文件。 仅传一次。 |

### 输出与错误

成功时返回与 [`exhibit properties show`](#exhibit-properties-show) 相同的 JSON 字段，另加 `changed`。`changed: true` 表示核验后的配置与修改前不同，`changed: false` 表示未发生变更。用 `options[].effectiveValue` 和 `custom` 核对保存结果。若返回 `EXHIBIT_WRITE_UNKNOWN`，根据提示中的操作 ID 执行 [`exhibit recover`](#exhibit-recover)。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit properties set "<展品ID>" --file exhibit-properties.json --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit version set

切换普通资源展品的展示版本。

### 语法

```text
freelog-cli exhibit version set <exhibitId> [--version <version>]
```

### 用途与行为

切换同一普通资源展品的已发版本。交互终端可选择版本，JSON 或非交互调用要传精确的 `--version`。切换会保留自动更新开关。需要将展品固定在某个版本时，先按 [exhibit version auto](#exhibit-version-auto) 关闭自动更新，再切换并核对版本。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--version <version>` | 字符串；是否必填见本节说明 | 交互终端（TTY）选择；非交互必须给精确已发版本，不接受latest | 精确已发行版本；交互终端（TTY）可省略后选择；完整版本号，例如1.0.0；具体是已发行版本号还是新版本号见行为。 仅传一次。 |

### 输出与错误

输出 JSON 包含 `exhibitId`、`version`、`autoUpdateStatus`、`reused`、`authorization` 和 `warnings`。`authorization.status=checked` 时看 `result.isAuth`。`authorization.status=unknown` 表示换版已经读回确认，随后授权查询未确认。请在原环境的 Console 核对展品授权。若换版本身未确认并返回操作 ID，先执行 `exhibit recover <操作ID>`。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit version set "<展品ID>" --version 1.0.0 --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit version auto

开启或关闭普通资源展品的自动更新。

### 语法

```text
freelog-cli exhibit version auto <exhibitId> [--on] [--off]
```

### 用途与行为

on/off二选一设置自动更新；设置成功与后续授权查询分开，授权结果unknown时单独重查，不重发设置。

on/off二选一。开关保存成功与当前授权查询是不同结果；授权unknown时重查，不重发开关。后台自动升级时机见版本记录。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--on` | 布尔开关；是否必填见本节说明 | false；须和off二选一 | 开启自动更新。 仅传一次。 |
| `--off` | 布尔开关；是否必填见本节说明 | false；须和on二选一 | 关闭自动更新。 仅传一次。 |

### 输出与错误

输出字段与[切换版本](#exhibit-version-set)相同。`autoUpdateStatus` 表示开关设置，实际生效的版本应另行查询。`authorization.status=unknown` 时可在原环境的 Console 核对授权，无需重发开关设置。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit version auto "<展品ID>" --on --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit list

分页查询指定节点的展品。

### 语法

```text
freelog-cli exhibit list [--node <id>] [--page <n>] [--status <status>]
```

### 用途与行为

查看本人节点展品，每页50；status为all/online/offline，page默认1。未给node时交互终端（TTY）可选择，非交互/JSON须node。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--node <id>` | 节点 ID；JSON 或非交互调用必填 | 交互终端可选择本人节点 | 从 `node list` 获取 `data[].nodeId`。 |
| `--page <n>` | 字符串；是否必填见本节说明 | 1 | 从 1 开始的整数，每页 50 条。页码格式错误或超出可查询范围时会报错。重复指定时采用最后一个值；建议只传一次。 |
| `--status <status>` | 字符串；是否必填见本节说明 | all | all/online/offline。 仅传一次。 |

### 输出与错误

输出分页 JSON，包括 `page`、`pageSize`、`total`、`hasPrevious`、`hasNext`、`data`。展品 ID 为 `data[].presentableId`。交互终端翻页时，每页分别向标准输出写一份结果。脚本加 `--json` 后按 `hasNext` 决定是否查询下一页。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit list --node "<节点ID>" --page 1 --json
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit show

按展品 ID 查看展品详情。

### 语法

```text
freelog-cli exhibit show <exhibitId>
```

### 用途与行为

只读展品资料、来源及当前展示版本。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

返回展品的 `presentableId`、`nodeId`、`presentableName`、`presentableTitle`、`version`、`onlineStatus`、`resourceId`、`resourceTypeCode`、`subjectType` 和 `policies`，`autoUpdateStatus` 等字段可能缺省。节点自建合集等没有来源资源的展品，`resourceId`、`resourceTypeCode` 可能为空。是否为节点当前生效主题，用 `node theme current` 核对。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit show "<展品ID>"
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit online

上架普通展品或激活主题。

### 语法

```text
freelog-cli exhibit online <exhibitId>
```

### 用途与行为

上架要求通过目标展品的整体授权检查，并至少启用一条消费策略。普通交互终端可以引导添加或启用策略，即使提供 `--yes` 也可能进入引导。引导中已保存的策略会保留，因此上架失败时分别核对策略与展品状态。JSON 和非交互调用没有引导，先准备好策略，再确认上架。节点自建展品合集也使用此入口。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

普通展品返回 `exhibitId`、`onlineStatus` 和 `reused`。主题展品的结果按[主题切换](./node.md#node-theme-use)读取。交互中若添加了策略，还可能输出策略结果。调用方需要单个结果时，先准备消费策略，再用 `--yes --json` 上架。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit online "<展品ID>" --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit offline

下架普通展品或展品合集。

### 语法

```text
freelog-cli exhibit offline <exhibitId>
```

### 用途与行为

将指定普通展品或展品合集下架，已有资源和合同保留。主题展品返回 `EXHIBIT_THEME_OFFLINE_UNSUPPORTED`。需要停用当前主题时，使用 [node theme use](./node.md#node-theme-use) 切换。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

始终输出 {exhibitId,onlineStatus,reused}；不从下架返回结果推导合同解除或退款。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit offline "<展品ID>"
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit recover

核验并按需收尾已有展品管理和节点自建展品合集的本机待办。

### 语法

```text
freelog-cli exhibit recover [operationId] [--apply]
```

### 用途与行为

不带操作 ID 时列出展品管理的待核验记录，包括节点自建展品合集的创建记录。带操作 ID 时默认只读。确认可收尾后，显式传入 `--apply --yes`。CLI 目前不保存首次签入（`exhibit add`）的本机未决记录，结果未知时请按[展品签入排障](../参考与排障/故障排查与恢复.md#展品签入)查询。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `operationId` | 字符串；可选 | 列出当前账号和环境的结果尚未确认的操作摘要 | 原错误返回结果中的操作ID，不是资源ID；一个值 |
| `--apply` | 布尔开关；是否必填见本节说明 | false；只读核验 | 仅清理精确确认的操作记录。 仅传一次。 |

### 输出与错误

标准输出（stdout）返回 JSON。省略操作 ID 时返回 `{operations: [...]}`，用记录中的 `operationId`、`kind`、`state`、`targetId` 和 `sourceId` 找到原操作。指定操作 ID 后，查看 `confirmed`、`closed` 和可能返回的 `exhibitId`。

| 记录或结果 | 如何判断 |
|---|---|
| `state: prepared` | 记录停在发送前。返回 `confirmed: true` 时可以收尾该记录，原业务操作未发送。 |
| `state: rejected` | 平台已拒绝。返回 `confirmed: true` 表示已核对到拒绝应有的线上状态，可以收尾该记录。 |
| `state: sending` | 操作已进入发送阶段，按操作种类核验实际效果。已确认的批量添加也可能含失败项，需继续看业务结果。 |
| `confirmed: false` | 核验未通过，操作记录保留。先查当前展品或目录状态。 |
| `closed: true` | 本次 `--apply --yes` 已清理核验通过的本地记录。业务结果仍按原操作记录及线上核验判断。 |

合集成员添加还要看 `businessResult.status` 和 `failedIds`。状态可为 `complete`、`partial`、`failed` 或 `unknown`。部分失败或全部失败退出 `1`。没有可信回执且无法完整读回时，可能返回 `unknown`、`failedIds: null` 并退出 `0`，此时仍需核验。快捷排序缺少可信回执时，即使成员集合相同也可能保持未确认。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。 恢复只核验和收尾，不是重试提交。

### 示例与关联入口

```sh
freelog-cli exhibit recover "<操作ID>"
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [操作恢复](../参考与排障/操作恢复.md#节点与展品)

## exhibit policy list

查看展品面向访客的消费策略。

### 语法

```text
freelog-cli exhibit policy list <exhibitId>
```

### 用途与行为

只读展品面向消费者的全部策略，不是来源合同列表。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

始终输出 {exhibitId,policies}；每条含policyId/policyName/status，policyText可能缺省。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit policy list "<展品ID>"
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit policy set

启用或停用展品消费策略。

### 语法

```text
freelog-cli exhibit policy set <exhibitId> --policy-id <id> [--on] [--off]
```

### 用途与行为

policy-id必填，on/off二选一；校验上下架约束后启用/停用消费策略。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--policy-id <id>` | 字符串；必填 | 无 | 从 `exhibit policy list` 取得的消费策略 ID。 |
| `--on` | 与 `--off` 二选一 | 不默认选择 | 启用策略。 |
| `--off` | 与 `--on` 二选一 | 不默认选择 | 停用策略。上架中的展品必须保留至少一条启用策略。 |

### 输出与错误

返回 `exhibitId`、`policyId`、`status`、`reused`。状态 `1` 为启用，`0` 为停用。`reused:true` 表示原状态已符合要求。停用已上架展品的最后一条启用策略会报 `EXHIBIT_LAST_POLICY`。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit policy set "<展品ID>" --policy-id "<策略ID>" --off --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit policy template list

浏览可用于展品的策略模板。

### 语法

```text
freelog-cli exhibit policy template list <exhibitId>
```

### 用途与行为

查看消费策略模板；交互终端（TTY）每页50可选模板、编辑参数、预览确认，JSON只读。与作者模板20条分页不同。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

`--json` 只读返回 `exhibitId` 与 `templates`。使用 `templates[].id` 和 `fingerprint` 提交。需要填写的参数取 `parameters[].slot`，下拉的选项值取 `parameters[].options[].value`。普通交互可继续创建，无 `--json` 的非交互调用只返回简要列表。机器调用需要完整参数时请传 `--json`。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit policy template list "<展品ID>" --json
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit policy template apply

从指定模板创建展品消费策略。

### 语法

```text
freelog-cli exhibit policy template apply <exhibitId> <templateId> --name <name> --fingerprint <fingerprint> [--param <slot=value>]
```

### 用途与行为

提供精确的展品和模板 ID、策略名、`--fingerprint` 和各项参数。沿用默认值时也要显式传入。模板变化后先重新查询和确认。收费策略会检查节点的结算资格，缺少结算方式时按提示到同一环境的 Console 设置。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `exhibitId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `templateId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |
| `--name <name>` | 字符串；必填 | 无 | 2 至 20 个字符，无首尾空白，同一展品内名称不能重复。 |
| `--fingerprint <fingerprint>` | 字符串；必填 | 无；必须提供 | 目录返回的模板参数指纹；展品模板返回的fingerprint；与作者命令的参数名不同。 仅传一次。 |
| `--param <slot=value>` | 字符串；是否必填见本节说明 | [] | 格式为“参数编号=修改数值”；编号来自模板的 slot 字段。按模板要求填写数字（number）、选项值（select）或日期时间（datetime，格式 YYYY-MM-DD HH:mm）。可为不同编号重复传入此选项，每个编号只能出现一次；必须填写全部项目，采用默认值时也要填写。 |

### 输出与错误

始终输出 {exhibitId,policyId,policyName,status}；策略已创建不表示来源授权或付款已完成。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli exhibit policy template apply "<展品ID>" "<模板ID>" --name "消费策略" --fingerprint "<指纹>" --param "1=<实际值>" --yes
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## exhibit add

将普通资源或资源合集首次签入本人节点。普通资源默认采用最新已发行版本，传入 `--version` 时须指定已发行的版本。资源合集固定使用 `1.0.0`。完成后，从结果取展品 ID，用 [exhibit list](#exhibit-list) 和 [exhibit show](#exhibit-show) 核对。

普通资源签入后成为展品，资源合集签入后成为签约展品合集。授权、应用合同和支付见[办理入口](../常见任务示例/README.md#办理授权与支付)。

### 语法

```text
freelog-cli exhibit add <source> [--node <id>] [--name <name>] [--title <title>] [--version <version>] [--sign-policy <resourceId=policyId>] [--yes] [--json]
```

`<source>` 使用资源 ID 或完整授权标识。交互终端可按提示补充节点、展品标识和策略。用 JSON 提交时，先核对节点和授权条款，再显式提供 `--node`、`--name`、至少一条 `--sign-policy` 和 `--yes`。签入同一来源的多条策略时，重复传入 `--sign-policy`。

```sh
freelog-cli exhibit add "<资源ID>" --node "<节点ID>" --name "<展品标识>" --sign-policy "<资源ID>=<策略ID>" --yes --json
```

需要补签、应用已有合同或办理必要的上游授权时，按提示在 Console 处理。

[节点与展品任务](../常见任务示例/节点与展品.md) · [展品签入排障](../参考与排障/故障排查与恢复.md#展品签入)
