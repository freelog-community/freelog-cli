# policy — 作者授权策略

[返回命令索引](./README.md) · [版本与能力限制](../版本记录.md)

本页说明命令的作用、参数和使用示例。环境、工作目录、交互问答和 JSON 输出规则见[公共约定](./README.md)。下表只列本命令的专用参数。当前版本的默认环境和能力范围见[版本记录](../版本记录.md)。

- [policy list](#policy-list)
- [policy template list](#policy-template-list)
- [policy template info](#policy-template-info)
- [policy template apply](#policy-template-apply)
- [policy set](#policy-set)

## policy list

查看当前资源的全部授权策略及资源类型层级。

### 语法

```text
freelog-cli policy list
```

### 用途与行为

列出该资源全部授权策略；不分页。类型路径是资源背景信息，不是策略层级。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

成功时输出文本，包括资源类型路径、策略数量及已有策略。无策略时显示“共 0 条授权策略”。传入 `--json` 也不会改变成功输出。`policy template list --json` 查询的是可用模板。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli policy list --resource "id:<资源ID>"
```

[授权策略任务](../常见任务示例/授权策略.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## policy template list

浏览并选择授权策略模板；交互终端（TTY）每页 20 条。

### 语法

```text
freelog-cli policy template list
```

### 用途与行为

交互终端每页 20 条，可翻页、选模板和编辑参数。确认前并列展示已填写的模板说明及平台编译译文，默认选择否。两处含义不一致时选择否并重新核对。非交互文本显示首页。JSON 只读返回适用于普通资源的全部模板。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

`--json` 返回 `schemaVersion`、`subject`、`templates`。每项包含模板 `id`、说明文本 `report`、`fingerprint` 和 `parameters`。用 `parameters[].slot` 获取参数编号，有有效默认值时才返回 `defaultValue`。`templates:[]` 表示没有适用模板。模板响应不可信时返回 `POLICY_TEMPLATE_RESPONSE_INVALID`。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli policy template list --resource "id:<资源ID>" --json
```

[授权策略任务](../常见任务示例/授权策略.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## policy template info

查看一个授权策略模板的完整参数说明。

### 语法

```text
freelog-cli policy template info <templateId>
```

### 用途与行为

只读一条模板的全文、参数编号、默认值、选项和指纹。文本输出还会展示非交互命令骨架。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `templateId` | 字符串；必填 | 无 | 模板编号；一个值 |

### 输出与错误

`--json` 返回 `schemaVersion`、`subject` 和 `templates`。成功时 `templates[0]` 是唯一一项，含 ID、全文、指纹和参数定义。找不到当前目标适用的模板时返回 `POLICY_TEMPLATE_INVALID`。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli policy template info "<模板ID>" --resource "id:<资源ID>" --json
```

[授权策略任务](../常见任务示例/授权策略.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## policy template apply

按精确模板 ID 添加授权策略；脚本/AI 请显式传入全部参数。

### 语法

```text
freelog-cli policy template apply <templateId> [--name <name>] [--template-fingerprint <fingerprint>] [--param <slot=value>]
```

### 用途与行为

- **交互编辑**时，在交互终端（TTY）省略 `--json`、`--template-fingerprint` 和 `--param`。在菜单中选择「修改策略名称」设置名称，此路径会忽略 `--name`。需要人工核对译文并做最后确认时，省略 `--yes`。
- 使用 `--json`、在非交互环境运行，或显式提供模板指纹或参数时，进入**直接提交**。必须提供 `--name`、`--template-fingerprint`、`--yes` 和每项所需的 `--param`。使用默认值的项目也要明确填写，无参数模板省略 `--param`。命令会直接编译、翻译并创建策略。

收费策略创建前会检查当前作者的结算资格。收到 `POLICY_SETTLEMENT_REQUIRED` 时，按提示在同一环境的 Console 完成结算设置，再返回 CLI。确认收费条件请看模板内容和编译译文。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `templateId` | 字符串；必填 | 无 | 模板编号；一个值 |
| `--name <name>` | 字符串；直接提交时必填 | 交互终端（TTY）按提示填写 | 策略名，去掉首尾空白后长度为 2 至 20 个字符，且在当前资源内唯一。 |
| `--template-fingerprint <fingerprint>` | 字符串；是否必填见本节说明 | 交互终端（TTY）读取当前模板；非交互必须提供 | template list --json 返回的模板指纹；template list/info JSON返回的当前模板fingerprint；变化后重新确认，不自行编造。 仅传一次。 |
| `--param <slot=value>` | 字符串；是否必填见本节说明 | [] | 格式为“参数编号=修改数值”；编号来自模板的 slot 字段。按模板要求填写数字（number）、选项值（select）或日期时间（datetime，格式 YYYY-MM-DD HH:mm）。可为不同编号重复传入此选项，每个编号只能出现一次；脚本必须填写全部项目，采用默认值时也要填写。 |

### 输出与错误

直接提交带 `--json` 时返回 `{schemaVersion:1, templateId, policyName, status:"enabled"}`，其中 `policyName` 是实际创建的名称。可用 [policy list](#policy-list) 核对策略 ID 和启用状态。文本模式创建成功时显示「已添加并启用授权策略」。交互菜单中选「取消」时结束编辑，退出码为 `0`，无创建成功提示。结果未知时退出 `6`，先查策略列表再决定后续操作。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli policy template apply "<模板ID>" --resource "id:<资源ID>"
```

[授权策略任务](../常见任务示例/授权策略.md) · [故障恢复](../参考与排障/故障排查与恢复.md)

## policy set

启用或停用策略。

### 语法

```text
freelog-cli policy set --id <policyId> [--on] [--off]
```

### 用途与行为

id必填；on/off二选一。只切换策略启用状态，已上架资源不能关闭到零条启用策略。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--id <policyId>` | 字符串；必填 | 无；必须提供 | 策略编号。 仅传一次。 |
| `--on` | 布尔开关；是否必填见本节说明 | false；须和off二选一 | 启用。 仅传一次。 |
| `--off` | 布尔开关；是否必填见本节说明 | false；须和on二选一 | 停用。 仅传一次。 |

### 输出与错误

未带 `--yes` 时会要求确认，交互确认默认选择「是」。加 `--json` 仍可能提问。确认执行后标准输出为 `已启用授权策略` 或 `已停用授权策略`，已经符合目标状态时也是同样的文本。选择「否」会结束，退出码为 `0`，无成功回执。脚本取得明确确认后带 `--yes`，再用 [policy list](#policy-list) 核对策略状态。

### 示例与关联入口

```sh
freelog-cli policy set --id "<策略ID>" --off --resource "id:<资源ID>"
```

[授权策略任务](../常见任务示例/授权策略.md) · [故障恢复](../参考与排障/故障排查与恢复.md)
