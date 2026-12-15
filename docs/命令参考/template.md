# template — 项目模板

[返回命令索引](./README.md) · [版本与能力限制](../版本记录.md)

本页说明命令的作用、参数和使用示例。环境、工作目录、交互问答和 JSON 输出规则见[公共约定](./README.md)。下表只列本命令的专用参数。当前版本的默认环境和能力范围见[版本记录](../版本记录.md)。

- [template list](#template-list)

## template list

列出可用模板。

### 语法

```text
freelog-cli template list
```

### 用途与行为

查看 CLI 提供的主题和插件项目模板。选择模板后用 `init theme` 或 `init widget` 创建项目。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

文本列出模板 ID、版本和名称。`--json` 返回含 `id`、`npmName`、`version`、`name` 和 `targets` 的数组，`targets` 表示可用的项目类型。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli template list --json
```

[主题与插件任务](../常见任务示例/主题与插件.md) · [故障恢复](../参考与排障/故障排查与恢复.md)
