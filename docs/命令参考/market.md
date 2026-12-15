# market — 资源市场

[返回命令索引](./README.md) · [版本与能力限制](../版本记录.md)

本页说明命令的作用、参数和使用示例。环境、工作目录、交互问答和 JSON 输出规则见[公共约定](./README.md)。下表只列本命令的专用参数。当前版本的默认环境和能力范围见[版本记录](../版本记录.md)。

- [market search](#market-search)
- [market show](#market-show)

## market search

搜索公开上架的普通资源或资源合集。

### 语法

```text
freelog-cli market search [keywords] [--subject <subject>] [--page <n>]
```

### 用途与行为

按关键词搜索公开上架的普通资源或资源合集。默认第 1 页，每页 50 条，`--subject` 支持 `all`、`resource` 或 `collection`。普通交互可翻页或选择一项查看摘要，JSON 和非交互调用返回指定页。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `keywords` | 字符串；可选 | "" | 关键词；一个值 |
| `--subject <subject>` | 字符串；是否必填见本节说明 | all | all/resource/collection。 仅传一次。 |
| `--page <n>` | 字符串；是否必填见本节说明 | 1 | 从 1 开始的整数，每页 50 条。页码格式错误或超出可查询范围时会报错。重复指定时采用最后一个值；建议只传一次。 |

### 输出与错误

分页结果包含 `page`、`pageSize`、`total`、`hasPrevious`、`hasNext` 和 `data`。从 `data[].resourceId` 取得资源的精确 ID，再用 `market show` 查详细信息。`--json` 或非交互调用只输出一个分页对象。交互终端中翻页或选择条目后可能输出多条结果。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli market search 图片 --subject resource --page 1 --json
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## market show

按准确标识查询市场资源及版本。

### 语法

```text
freelog-cli market show <source>
```

### 用途与行为

按精确 ID 或 `username/name` 查询公开或非公开上架的普通资源、资源合集。可用 `id:` 或 `name:` 前缀。返回资料、版本及启用的来源策略。资源合集返回兼容版本 `["1.0.0"]`。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `source` | 字符串；必填 | 无 | 精确资源 ID 或完整 `username/name`，可带 `id:` 或 `name:` 前缀 |

### 输出与错误

标准输出始终返回一个 JSON 对象。`resourceId` 和 `resourceName` 用于确认来源，`versions` 是版本号字符串数组，`policies` 只包含启用的来源策略。此查询无交互问答。错误格式及退出码见[公共约定](./README.md#退出码)。

### 示例与关联入口

```sh
freelog-cli market show "<资源ID>"
```

[节点与展品任务](../常见任务示例/节点与展品.md) · [故障恢复](../参考与排障/故障排查与恢复.md)
