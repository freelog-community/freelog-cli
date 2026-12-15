# storage — 线上存储

[返回命令索引](./README.md) · [版本与能力限制](../版本记录.md)

本页说明命令的作用、参数和使用示例。环境、工作目录、交互问答和 JSON 输出规则见[公共约定](./README.md)。下表只列本命令的专用参数。当前版本的默认环境和能力范围见[版本记录](../版本记录.md)。

本组命令管理当前账号的线上存储空间和文件。已上传的文件还可作为[资源发行的文件来源](../常见任务示例/存储文件发行.md)。

- [storage usage](#storage-usage)
- [storage bucket list](#storage-bucket-list)
- [storage bucket show](#storage-bucket-show)
- [storage bucket create](#storage-bucket-create)
- [storage bucket remove](#storage-bucket-remove)
- [storage list](#storage-list)
- [storage show](#storage-show)
- [storage upload](#storage-upload)
- [storage remove](#storage-remove)
- [storage recover](#storage-recover)

## storage usage

查询当前账号的存储用量。

### 语法

```text
freelog-cli storage usage
```

### 用途与行为

只读账号存储配额及用量，不自动创建空间。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

始终输出JSON：storageLimit、totalFileSize、bucketCount。容量按返回的字节值读取，不把额度当作剩余容量。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli storage usage --json
```

[存储文件发行任务](../常见任务示例/存储文件发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## storage bucket list

查询账号下的存储空间。

### 语法

```text
freelog-cli storage bucket list
```

### 用途与行为

只读本人创建的存储空间列表。该列表不分页。用 `storage list` 分页查看某个空间中的文件。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

始终输出空间对象数组；以 bucketName 和 userId 核对目标。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli storage bucket list --json
```

[存储文件发行任务](../常见任务示例/存储文件发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## storage bucket show

查看指定存储空间的详情。

### 语法

```text
freelog-cli storage bucket show <name>
```

### 用途与行为

只读指定空间的信息。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `name` | 字符串；必填 | 无 | 线上空间名称，例如my-space，不是对象ID；一个值 |

### 输出与错误

始终输出平台空间对象，核对 bucketName/userId/bucketType/createDate；bucketId 可能缺省。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli storage bucket show my-space
```

[存储文件发行任务](../常见任务示例/存储文件发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## storage bucket create

创建存储空间。

### 语法

```text
freelog-cli storage bucket create <name>
```

### 用途与行为

每个账号最多创建 5 个自建空间。空间名为 1 至 63 个小写英文字母、数字或短横线，首尾须为字母或数字。创建后名称固定。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `name` | 字符串；必填 | 无 | 线上空间名称，例如my-space，不是对象ID；一个值 |

### 输出与错误

始终输出创建后的空间对象，核对 bucketName/userId/bucketType/createDate；bucketId 可能缺省。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli storage bucket create my-space --yes
```

[存储文件发行任务](../常见任务示例/存储文件发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## storage bucket remove

删除指定空存储空间。

### 语法

```text
freelog-cli storage bucket remove <name>
```

### 用途与行为

确认后删除空空间，不递归删除其中对象。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `name` | 字符串；必填 | 无 | 线上空间名称，例如my-space，不是对象ID；一个值 |

### 输出与错误

始终输出 {bucketName,removed:true}；不表示删除了其他空间或已发行资源。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli storage bucket remove my-space
```

[存储文件发行任务](../常见任务示例/存储文件发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## storage list

分页查询空间内的存储对象。

### 语法

```text
freelog-cli storage list --bucket <name> [--page <n>] [--search <text>]
```

### 用途与行为

bucket必填；按page/search查询文件，每页50条。交互终端（TTY）可翻页，JSON/非交互用page明确下一页。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--bucket <name>` | 字符串；必填 | 无；必须提供 | 空间名称；线上存储空间名称，必须显式指定，不隐式创建空间。 仅传一次。 |
| `--page <n>` | 字符串；是否必填见本节说明 | 1 | 正整数，默认1，每页50条；格式正确的页码超过末页可返回空列表。 仅传一次。 |
| `--search <text>` | 字符串；是否必填见本节说明 | 无；不筛选 | 搜索文件。 仅传一次。 |

### 输出与错误

每页返回一个 JSON 对象，包含 `page`、`pageSize`、`total`、`hasPrevious`、`hasNext` 和 `data`。`data` 是本页存储文件的数组。空页时结合 `total` 判断空间内是否有匹配文件。

普通终端可翻页，每次翻页会向标准输出写一份新的 JSON。脚本应使用 `--json --page <页码>`，一次读取一页，再根据 `hasNext` 决定是否查询下一页。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli storage list --bucket my-space --page 1 --json
```

[存储文件发行任务](../常见任务示例/存储文件发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## storage show

按对象 ID 查看文件详情。

### 语法

```text
freelog-cli storage show <objectId>
```

### 用途与行为

只读对象信息、解析及元数据，不下载文件。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `objectId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

始终输出存储对象事实，核对 objectId/bucketName/objectName/sha1/userId。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli storage show "<对象ID>"
```

[存储文件发行任务](../常见任务示例/存储文件发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## storage upload

上传对象或显式替换同名文件。

### 语法

```text
freelog-cli storage upload <path> --bucket <name> [--name <name>] [--replace]
```

### 用途与行为

上传一个本地文件，可指定工作目录外的路径。默认使用本地文件名，规范化后包括扩展名为 1 至 60 字符。文件上限 200 MiB。同名替换须显式传 `--replace` 并确认。替换后保留 `objectId`、自定义属性、手录系统属性、依赖和资源类型；解析属性与当前文件的内容有关。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `path` | 字符串；必填 | 无 | 本地单文件路径，相对cwd或绝对路径，允许工作目录外；一个值 |
| `--bucket <name>` | 字符串；必填 | 无；必须提供 | 空间名称；线上存储空间名称，必须显式指定，不隐式创建空间。 仅传一次。 |
| `--name <name>` | 字符串；是否必填见本节说明 | 本地文件basename | 存储对象文件名，默认本地文件名；标识或策略/对象名称，不能用显示标题代替稳定ID；具体默认与约束见行为。 仅传一次。 |
| `--replace` | 布尔开关；是否必填见本节说明 | false；拒绝未确认同名覆盖 | 显式允许同名替换，仍需确认。 仅传一次。 |

### 输出与错误

始终输出存储对象事实，核对 objectId/bucketName/objectName/sha1/userId；返回结果不是资源版本发行成功。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli storage upload cover.png --bucket my-space --name cover.png --yes
```

[存储文件发行任务](../常见任务示例/存储文件发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## storage remove

删除指定存储对象。

### 语法

```text
freelog-cli storage remove <objectId>
```

### 用途与行为

确认后删除指定存储对象，不删除已发行资源；不承诺所有类型及授权状态下的后续访问不受影响。删除前核对使用方；结果未知先按operationId恢复。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `objectId` | 字符串；必填 | 无 | 精确目标ID；类型见用途；一个值 |

### 输出与错误

始终输出 {objectId,removed:true}；结果未知时依操作ID核验。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli storage remove "<对象ID>"
```

[存储文件发行任务](../常见任务示例/存储文件发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## storage recover

核验并按需收尾存储操作。

### 语法

```text
freelog-cli storage recover [operationId] [--apply]
```

### 用途与行为

用于核验存储空间的创建和删除，以及存储对象的上传、覆盖和删除。省略操作 ID 时列出当前账号与环境尚未收尾的记录。指定 ID 时默认只读，确认可收尾后显式加 `--apply --yes`。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `operationId` | 字符串；可选 | 列出当前账号和环境的结果尚未确认的操作摘要 | 原错误返回结果中的操作ID，不是资源ID；一个值 |
| `--apply` | 布尔开关；是否必填见本节说明 | false；只读核验 | 收尾已确认操作，需要 --yes；不重发请求。 仅传一次。 |

### 输出与错误

不带 ID 返回 `operations`，含准备、发送及明确拒绝等待收尾的记录。指定 ID 时先检查 `confirmed`。为 `false` 时保留原记录，即使 `outcome` 看起来像成功。为 `true` 时再结合 `stage` 和 `outcome` 判断核对的是哪一阶段，`closed:true` 表示已应用收尾。

| 返回结果 | 对用户任务的含义 |
|---|---|
| `stage=prepared`、`outcome=not-sent` | 写请求尚未发出。 |
| `stage=rejected`、`confirmed=true` | 已核对平台拒绝后的原状态。例如删除空间被拒后，原空间仍存在，即使 `outcome` 显示 `space-removal-confirmed`。 |
| `outcome=physical-file-exists-object-not-created` | 仅确认了物理文件存在。按原空间和对象名查询，核对 `sha1` 是否与本次文件一致。若是覆盖，还须核对 `objectId` 是否为原对象 ID。同名对象可能仍是旧对象，也可能已重新创建。 |
| `confirmed=false` | 证据不足，保留操作记录，继续按原目标查询。 |

要确认空间或对象确实已创建、替换或删除，用 [storage bucket show](#storage-bucket-show)、[storage show](#storage-show) 或 [storage list](#storage-list) 读回目标。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。 恢复只核验和收尾，不是重试提交。

### 示例与关联入口

```sh
freelog-cli storage recover "<操作ID>"
```

[存储文件发行任务](../常见任务示例/存储文件发行.md) · [操作恢复](../参考与排障/操作恢复.md#存储空间)
