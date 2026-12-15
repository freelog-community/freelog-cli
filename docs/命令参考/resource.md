# resource — 资源查询与本地维护

[返回命令索引](./README.md) · [版本与能力限制](../版本记录.md)

本页说明命令的作用、参数和使用示例。环境、工作目录、交互问答和 JSON 输出规则见[公共约定](./README.md)。下表只列本命令的专用参数。当前版本的默认环境和能力范围见[版本记录](../版本记录.md)。

- [resource show](#resource-show)
- [resource list](#resource-list)
- [resource sync](#resource-sync)
- [resource recover](#resource-recover)

## resource show

只读查询本人线上普通资源资料，不要求上架或已有发行版本。

### 语法

```text
freelog-cli resource show [resourceIdOrName]
```

### 用途与行为

查看本人线上资源资料，资源未发行、已下架或被冻结时也可查。提供线上位置目标时可直接查询，无需先绑定。省略该目标时按本地已绑定记录选择。位置目标和 `--resource` 任选其一。查询不会修改本地记录。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `resourceIdOrName` | 字符串；可选 | 按本地已绑定记录选择 | 原始 24 位十六进制资源 ID，或完整授权标识 `username/name`。位置 ID 不带 `id:`。 |

### 输出与错误

--json 返回 resourceId/resourceName/resourceTitle/resourceTypeCode/subjectType/userId/intro/tags/coverImages/status/latestVersion。status为0未上线、1公开、2冻结、4下架、8非公开；latestVersion空串表示尚无版本。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli resource show "<资源ID>" --json
```

[首次发行任务](../常见任务示例/首次发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## resource list

只读诊断本地资源状态（损坏时也可运行）。

### 语法

```text
freelog-cli resource list
```

### 用途与行为

只读诊断当前工作目录中的资源记录、普通资源工作稿及结果尚未确认的操作记录；不是“我的线上资源”列表，不自动修复。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

标准输出为文本诊断，列出可读的资源记录、工作稿和未决操作。没有 `.freelog` 时输出 `没有 .freelog 本地状态`。发现损坏或冲突时，报告以「本地状态存在问题」开头，并列出文件名和错误码。这时也可能退出 `0`。加 `--json` 时仍返回文本，检查报告后按[排障与恢复](../参考与排障/故障排查与恢复.md)处理。

### 示例与关联入口

```sh
freelog-cli resource list
```

[首次发行任务](../常见任务示例/首次发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## resource sync

从平台同步本地资源标题。

### 语法

```text
freelog-cli resource sync
```

### 用途与行为

更新本地资源记录中的标题；无选择器同步当前环境全部已绑定普通资源，否则只同步所选一份。部分失败返回批次结果且退出非零。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

`--json` 返回 `schemaVersion`、`env`、`summary` 和 `results`。`summary` 包含 `total`、`succeeded` 和 `failed`。按 `stateFile` 或 `resourceId` 定位每项。`status=synced` 时可核对 `title`，`status=failed` 时看逐项 `error: {code,message}`。有失败项时，另含汇总错误 `error: {code,message,category,outcome}`，退出码取其分类。已同步的标题保留。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli resource sync --resource "id:<资源ID>" --json
```

[首次发行任务](../常见任务示例/首次发行.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## resource recover

从本地找回未完成的版本提交或普通资源上下架，核对后可清理记录。

### 语法

```text
freelog-cli resource recover [--cwd <dir>] [--shelf [resourceId]] [--apply | --clear] [--yes] [--json]
```

### 用途与行为

默认只读核验版本提交，保留本地操作记录与工作稿。使用原提交的工作目录，CLI 从其中的未决记录确定资源和版本，传 `--resource` 不会改变恢复目标。收尾前先核对输出中的资源 ID 和版本。显示“未确认”或“冲突”时，保留现场继续核对。仅准备、尚未发送的记录也可以收尾。具体使用步骤见[普通资源版本提交恢复](../参考与排障/操作恢复.md#普通资源版本提交)。

带 `--shelf` 时，从当前登录账号和环境的本机记录查询。仅传 `--shelf` 时显示记录，无需访问网络。指定资源 ID 时只查该资源的当前状态，并和每条待办的目标比对。`--apply --yes` 仅清理满足核验条件的记录。`--clear --yes` 一次清理本机上下架待办，无需查线上，正在执行的操作会被跳过。再次上下架时，CLI 从线上查询目标的实际状态，待办仅供参考。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--cwd <dir>` | 路径；可省略 | 当前终端所在目录 | 使用本次要核验的版本提交所在目录。 |
| `--apply` | 布尔开关；收尾时必填 | false，仅读取 | 与 `--yes` 同用。未发送时只清记录，保留稿件。远端确认后清记录，只有能证明稿件未变化才一并清理。 |
| `--shelf [资源ID]` | 可选值 | 省略整项时核验版本提交。仅传开关时列出上下架待办。 | 核验须填写准确资源 ID。按核验结果清理时，须同时指定 ID、`--apply` 和 `--yes`。 |
| `--clear` | 布尔开关 | 默认保留记录 | 与 `--shelf --yes` 同用。无需资源 ID，不能与 `--apply` 同用。只清当前账号和环境的本机上下架待办。 |

### 输出与错误

版本提交核验结果为文本，即使使用 `--json` 也一样。上下架列表和指定资源的核验均返回 `operations`。记录内的 `targetStatus` 为公开上架 `1`、下架 `4` 或非公开上架 `8`。指定资源核验时返回 `resourceId`，查到实际状态时也返回 `actualStatus`，每条核验记录含 `status` 和 `cleared`。

| `status` | 单笔核验结果 |
|---|---|
| `prepared` | 请求尚未发送，可以清理记录。 |
| `rejected` | 平台明确拒绝，可以清理记录。 |
| `confirmed` | 资源的当前状态达到目标，可以清理记录。 |
| `unconfirmed` | 当前状态还不足以确认，记录已保留。 |

退出 `0` 代表查询或清理命令已执行。核验时查看每条记录的 `status` 和 `cleared`。一键清空时查看 `clearedCount` 及 `retained`。如果 `retained` 有内容，相关资源仍有记录需要处理。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。 恢复只核验和收尾，不是重试提交。

### 示例与关联入口

```sh
freelog-cli resource recover --cwd "<原工作目录>"
```

[首次发行任务](../常见任务示例/首次发行.md) · [操作恢复](../参考与排障/操作恢复.md)
