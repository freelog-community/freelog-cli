# version — 版本与工作稿

[返回命令索引](./README.md) · [版本与能力限制](../版本记录.md)

本页说明命令的作用、参数和使用示例。环境、工作目录、交互问答和 JSON 输出规则见[公共约定](./README.md)。下表只列本命令的专用参数。当前版本的默认环境和能力范围见[版本记录](../版本记录.md)。

- [version show](#version-show)
- [version set](#version-set)
- [version draft pull](#version-draft-pull)
- [version draft discard](#version-draft-discard)
- [version draft import-storage](#version-draft-import-storage)
- [version draft description](#version-draft-description)
- [version description](#version-description)
- [version attr add](#version-attr-add)
- [version attr set](#version-attr-set)
- [version attr rm](#version-attr-rm)
- [version attr list](#version-attr-list)
- [version attr review](#version-attr-review)
- [version attr review discard](#version-attr-review-discard)
- [version option add](#version-option-add)
- [version option set](#version-option-set)
- [version option rm](#version-option-rm)
- [version option list](#version-option-list)

## version show

只读查看。

### 语法

```text
freelog-cli version show [--version <ver> | --local]
```

### 用途与行为

查询线上已发行版本须是本人已接入、仍可查询版本的普通资源。被冻结时，对应版本查询会被拦截。用 `--version` 指定版本号。省略时，在普通交互终端可选择，非交互或加 `--yes` 时读取最新版本。使用 `--local` 只读本地工作稿，没有稿时返回 `DRAFT_MISSING`。同时传两者会返回 `SHOW_LOCAL_CONFLICT`。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--version <ver>` | 字符串；是否必填见本节说明 | 交互终端（TTY）选择；非交互latest或明确提供（见行为） | 已发行的完整版本号，例如 1.0.0。仅传一次。 |
| `--local` | 布尔开关；是否必填见本节说明 | false；查线上版本 | 只看本地工作稿。 仅传一次。 |

### 输出与错误

`--json` 返回所选线上版本详情或完整本地工作稿。普通交互终端省略线上版本时，即使传 `--json`，版本菜单仍可能出现，菜单写到标准错误。脚本核验发行时应传精确版本号。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version show --local --resource "id:<资源ID>" --json
```

查询已发行版本时，改用：

```sh
freelog-cli version show --version 1.0.0 --resource "id:<资源ID>" --json
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version set

修改本地记录里的默认文件或存储来源。

### 语法

```text
freelog-cli version set [--artifact <path>] [--storage-object <id>]
```

### 用途与行为

用 `--artifact` 记录工作目录内的文件或构建目录，或用 `--storage-object` 记录本人的存储文件，两种来源选一项。`version set` 更新本地资源记录中的默认来源。既有工作稿的文件和摘要会在后续备稿或发行时按实际使用的来源更新。选存储文件时若本人另一资源已使用相同内容，需要确认复用。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--artifact <path>` | 字符串；是否必填见本节说明 | 无；两者必须选一 | 记录要上传的文件或构建结果文件夹，不上传。路径可以是绝对路径，也可以相对于工作目录；文件必须在工作目录内（--cwd 指定的文件夹，默认是当前终端所在目录）。不能和 --storage-object 同时使用。普通资源只能指定单个文件；主题或插件可以指定构建结果文件夹，发行时会压缩成 ZIP。仅传一次。 |
| `--storage-object <id>` | 字符串；是否必填见本节说明 | 无；两者必须选一 | 填写自己账号下的存储文件 ID，使用指定时的文件内容；后续覆盖该存储文件不会自动更换这里的来源。不能和 --artifact 同时使用；不会下载或重新上传文件。仅传一次。 |

### 输出与错误

`--artifact` 返回已记录的相对路径文本，`--storage-object` 返回更新后的本地资源记录 JSON，均不受 `--json` 影响。用 `status` 核对默认来源，用 `version show --local` 核对现有稿中的文件。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version set --artifact video-v2.mp4 --resource "id:<资源ID>"
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version draft pull

拉已发行版本号写入工作稿。

### 语法

```text
freelog-cli version draft pull [--version <ver>]
```

### 用途与行为

拉取latest或指定已发版本为更新稿；覆盖已有稿须确认，脚本用yes明确同意丢弃原稿。

指定版本优先，省略时取最新已发版本。覆盖前可先用 `version show --local` 核对旧稿。取消覆盖会保留旧稿，应结束本次提交流程。该命令从已发版本拉取。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--version <ver>` | 字符串；是否必填见本节说明 | latest | 已发行的完整版本号，例如 1.0.0。仅传一次。 |

### 输出与错误

成功和交互取消均输出文本。`已取消` 也可能以 `0` 退出。传 `--json` 仍可能出现交互确认，覆盖提示可能写到标准输出。脚本须避开交互式拉稿，并在得到明确覆盖授权后才使用 `--yes`。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version draft pull --resource "id:<资源ID>"
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version draft discard

丢掉工作稿。

### 语法

```text
freelog-cli version draft discard
```

### 用途与行为

明确放弃并删除选中的版本稿；交互默认不删，脚本须yes。不删除线上版本。

只删除所选本地稿，不删除线上版本。交互默认取消，脚本须yes；损坏稿可能先被前置校验拦截，不能保证discard修复任意损坏。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

标准输出为以下三种文本，加 `--json` 也一样。三种结果均可退出 `0`。

| 输出 | 本地结果 |
|---|---|
| `已丢掉工作稿` | 已删除所选资源的工作稿。 |
| `没有工作稿` | 无稿可删除。 |
| `已取消` | 已保留工作稿。 |

非交互调用发现工作稿而缺少 `--yes` 时，返回 `DRAFT_DESTRUCTIVE_NEED_YES`。

### 示例与关联入口

```sh
freelog-cli version draft discard --resource "id:<资源ID>"
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version draft import-storage

从存储对象导入属性或可选配置。

### 语法

```text
freelog-cli version draft import-storage <objectId> --groups <groups>
```

### 用途与行为

从存储对象向已有工作稿导入字段。选择 `attributes` 时，工作稿须已准备好文件并有 `fileSha1`。导入会替换该稿的手录系统属性、自定义属性和待复核值，当前文件的只读解析值优先。选择 `options` 会替换可选配置。导入后仍有可选配置时，资源类型须支持该功能。用显式空配置清除旧配置时，可以留下空配置组。

所选组按当前类型规则适配后替换。先按[存储文件发行教程](../常见任务示例/存储文件发行.md#3-按需准备并导入元数据)核对来源对象、属性和配置。所需字段缺失会拒绝导入，明确为空时将清除所选组的可替换值。未选组与已有依赖保留。交互时先核对一次完整差异，再决定是否确认，默认取消。JSON 或非交互调用须传 `--yes`。发行及更换文件来源另行操作。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `objectId` | 字符串；必填 | 无 | 存储对象ID；一个值 |
| `--groups <groups>` | 字符串；必填 | 无；必须提供 | attributes/options逗号组合；attributes、options或attributes,options；不接受dependencies。 仅传一次。 |

### 输出与错误

使用 `--yes --json` 完成导入时返回 `{imported:true,groups}`。在交互终端拒绝确认时，输出文本 `已取消`，原稿保留。用 [version show --local](#version-show) 核对已替换的字段组及保留内容。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version draft import-storage "<对象ID>" --groups "attributes,options" --resource "id:<资源ID>" --yes
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version draft description

只改工作稿描述。

### 语法

```text
freelog-cli version draft description --description <text>
```

### 用途与行为

对已有更新工作稿修改版说明。所有模式都须提供 `--description`，显式空串表示清空。首版说明固定为空。这条命令只保存工作稿。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--description <text>` | 字符串；必填 | 无 | 更新稿版本说明，显式空串表示清空。 |

### 输出与错误

保存完成时，标准输出为刚保存的说明文本。清空说明时输出一个空行，加 `--json` 时也一样。用 [version show --local --json](#version-show) 核对本地稿的 `description`。在首版稿上执行会返回 `DRAFT_DESCRIPTION_FIRST`，原稿保持原样。

### 示例与关联入口

```sh
freelog-cli version draft description --description "更新说明" --resource "id:<资源ID>"
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version description

改线上已发行版本号描述。

### 语法

```text
freelog-cli version description [--version <ver>] [--description <text>]
```

### 用途与行为

修改已发行版本的说明；省略版本时非交互用latest，交互终端（TTY）可选择。description空串清空，不创建新版本，不修改工作稿。

同文本不提交；交互终端（TTY）回车保留，显式空串才清空。非交互必须description；默认版本交互终端（TTY）选择、脚本latest。成功只修改已发行版本说明，不创建新版本。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `--version <ver>` | 字符串；是否必填见本节说明 | 交互终端（TTY）选择；非交互latest或明确提供（见行为） | 已发行的完整版本号，例如 1.0.0。仅传一次。 |
| `--description <text>` | 字符串；非交互必填 | 交互终端询问 | 已发行版本的说明，显式空串表示清空。 |

### 输出与错误

`--json` 返回 `version`、`description` 和 `changed`。`changed:true` 仅在提交且读回成功后出现。交互终端若仍需询问，提示写入标准错误。可用 `--description=` 明确清空。

说明修改结果待核验时，用 `version show --version "<版本号>"` 核对精确版本的 `description` 后再决定。`resource recover` 用于版本发行，不收尾说明修改。退出码见[公共约定](./README.md#退出码)。

### 示例与关联入口

```sh
freelog-cli version description --version 1.0.0 --description "补充说明" --resource "id:<资源ID>" --yes --json
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version attr add

加自定义属性。

### 语法

```text
freelog-cli version attr add [line]
```

### 用途与行为

先用 [version attr list](#version-attr-list) 查看已有自定义属性和可填写的系统附加属性。如果 `definitionsAvailable=false`，先准备带文件的工作稿再查。已有的可写系统附加属性用 [version attr set](#version-attr-set) 修改。

用 [version option list](#version-option-list) 查看已有可选配置。CLI 新增自定义属性时也会检查只读系统属性。收到 `ATTR_DUPLICATE`、`ATTR_NAME_DUPLICATE` 或 `ATTR_SYSTEM_CONFLICT` 时，给自定义属性换用未被占用的名称或键。完整输入时可加 `--yes` 跳过确认。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `line` | 字符串；必填 | 无 | 完整一行式字符串，含空格时加引号；格式见[一行式字段语法](#一行式字段语法)；一个值 |

### 输出与错误

使用 `--yes --json` 时返回保存结果，包括 `key`、`saved`、`published`、`draftFile` 和 `draftCreated`。`saved=true`、`published=false` 表示只保存了本地工作稿。交互确认中选择 No 时，命令返回 `FORM_CANCELLED`，停止后续发行。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version attr list --resource "id:<资源ID>" --json
freelog-cli version attr add "名称=编校备注 键=editorNote 值=已校对" --resource "id:<资源ID>" --yes --json
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version attr set

改属性。

### 语法

```text
freelog-cli version attr set [line]
```

### 用途与行为

修改已有属性。可写系统附加字段按当前类型规则填值。例如文章的 `author` 在 `attr list` 中显示为可编辑的系统附加属性时，用下面的写法修改。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `line` | 字符串；必填 | 无 | 完整一行式字符串，含空格时加引号；格式见[一行式字段语法](#一行式字段语法)；一个值 |

### 输出与错误

使用 `--yes --json` 时返回保存结果，包括 `key`、`saved`、`published`、`draftFile` 和 `draftCreated`。`saved=true`、`published=false` 表示只保存了本地工作稿。交互确认中选择 No 时，命令返回 `FORM_CANCELLED`，停止后续发行。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version attr set "键=author 值=李四" --resource "id:<资源ID>" --yes --json
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version attr rm

删自定义属性。

### 语法

```text
freelog-cli version attr rm <key>
```

### 用途与行为

只移除本地稿中的自定义属性，不修改已发行版本。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `key` | 字符串；必填 | 无 | 键；一个值 |

### 输出与错误

使用 `--yes --json` 时返回保存结果，包括 `key`、`saved`、`published`、`draftFile` 和 `draftCreated`。`saved=true`、`published=false` 表示只保存了本地工作稿。交互确认中选择 No 时，命令返回 `FORM_CANCELLED`，停止后续发行。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version attr rm author --resource "id:<资源ID>"
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version attr list

列稿上的属性。

### 语法

```text
freelog-cli version attr list
```

### 用途与行为

查看自定义及系统附加属性、字段定义可用情况；缺值不编造为已填写。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

`--json` 返回 `customAttributes`、`systemAttributes` 和 `definitionsAvailable`。未准备好带文件摘要的工作稿时，`definitionsAvailable:false` 且系统属性列表为空。定义读取失败会报错。未填附加值为 `null`，显式清空为 `""`。定义可用时仍应按文件和版本的实际状态判断解析结果。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version attr list --resource "id:<资源ID>" --json
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version attr review

查看或处理文件分析变化后的附加属性。

### 语法

```text
freelog-cli version attr review
```

### 用途与行为

只读查看类型字段定义变化后的待复核系统附加属性；未处理的待复核项阻止提交。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

标准输出为文本。无待复核项时显示 `没有待复核的附加属性`，有待复核项时逐行列出键和值，供核对后处理。加 `--json` 时仍输出文本。没有工作稿时返回 `DRAFT_MISSING`。

### 示例与关联入口

```sh
freelog-cli version attr review --resource "id:<资源ID>"
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version attr review discard

确认丢弃一项待复核附加属性。

### 语法

```text
freelog-cli version attr review discard <key>
```

### 用途与行为

确认丢弃一项待复核系统附加属性；不把它当作已通过校验。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `key` | 字符串；必填 | 无 | 附加属性键；一个值 |

### 输出与错误

使用 `--yes --json` 完成丢弃时，回执包含 `key`、`saved`、`published`、`draftFile` 和 `draftCreated`。`saved:true`、`published:false` 表示只保存本地工作稿。在交互终端拒绝时，输出文本 `已取消` 且保留原稿，停止后续发行操作。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version attr review discard "<已核对的字段key>" --resource "id:<资源ID>"
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version option add

加可选配置。

### 语法

```text
freelog-cli version option add [line]
```

### 用途与行为

资源类型支持时新增可选配置。示例“名称=主题 键=theme 方式=文本 默认=dark”；最终键按配置规则保存。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `line` | 字符串；必填 | 无 | 完整一行式字符串，含空格时加引号；格式见[一行式字段语法](#一行式字段语法)；一个值 |

### 输出与错误

使用 `--yes --json` 时返回保存结果，包括 `key`、`saved`、`published`、`draftFile` 和 `draftCreated`。`saved=true`、`published=false` 表示只保存了本地工作稿。交互确认中选择 No 时，命令返回 `FORM_CANCELLED`，停止后续发行。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version option add "名称=主题 键=theme 方式=文本 默认=dark" --resource "id:<资源ID>" --yes --json
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version option set

改可选配置。

### 语法

```text
freelog-cli version option set [line]
```

### 用途与行为

修改已有配置；类型能力、键、默认值及选项均校验，不修改线上版本。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `line` | 字符串；必填 | 无 | 完整一行式字符串，含空格时加引号；格式见[一行式字段语法](#一行式字段语法)；一个值 |

### 输出与错误

使用 `--yes --json` 时返回保存结果，包括 `key`、`saved`、`published`、`draftFile` 和 `draftCreated`。`saved=true`、`published=false` 表示只保存了本地工作稿。交互确认中选择 No 时，命令返回 `FORM_CANCELLED`，停止后续发行。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version option set "键=options_theme 默认=light" --resource "id:<资源ID>" --yes --json
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version option rm

删可选配置。

### 语法

```text
freelog-cli version option rm <key>
```

### 用途与行为

删除稿中配置，也可清理已不支持配置类型的遗留项。

### 参数

| 参数 | 类型与必填 | 默认值／省略行为 | 格式、效果与组合规则 |
|---|---|---|---|
| `key` | 字符串；必填 | 无 | 键；一个值 |

### 输出与错误

使用 `--yes --json` 时返回保存结果，包括 `key`、`saved`、`published`、`draftFile` 和 `draftCreated`。`saved=true`、`published=false` 表示只保存了本地工作稿。交互确认中选择 No 时，命令返回 `FORM_CANCELLED`，停止后续发行。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version option rm options_theme --resource "id:<资源ID>"
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## version option list

列可选配置。

### 语法

```text
freelog-cli version option list
```

### 用途与行为

只读配置描述符列表；JSON空结果为[]。

### 参数

无位置参数或专用选项；适用的公共参数见[公共约定](./README.md#公共参数)。

### 输出与错误

--json 返回当前稿配置描述符数组；没有配置时为 []。

退出码说明见[公共约定](./README.md#退出码)。退出码为 0 时，仍需查看返回结果是否完成了你的目标；参数错误应先修正。提交结果尚未确认或操作仍在处理中时，先查询进度，不要重复提交。

### 示例与关联入口

```sh
freelog-cli version option list --resource "id:<资源ID>" --json
```

[更新资源任务](../常见任务示例/更新资源.md) · [故障恢复](../参考与排障/故障排查与恢复.md) · [工作稿字段](../参考与排障/版本工作稿.md)

## 一行式字段语法

attr/option 的 add、set 都必须提供一个完整 line；交互终端（TTY）只确认保存，不补问缺少的字段。字段以空格分隔，接受下表别名；每个字段只能出现一次，含空格的字段值用双引号。整体再按终端引号规则作为一个位置参数传入；跨shell保真见[自动化发行](../常见任务示例/自动化发行.md)。

| 字段 | 别名 | 含义 |
|---|---|---|
| 名称 | name | 新增字段的显示名称 |
| 键 | key | 稳定键；set不能改名为另一键 |
| 值 | value | 属性值；系统字段必须符合当前类型定义 |
| 说明 | remark | 自定义属性或可选配置的说明。新增时省略表示留空，修改时省略表示保留原值。显式 `说明=` 表示清空。 |
| 方式 | mode | 配置输入方式：文本或下拉 |
| 默认 | default | 文本配置默认值；下拉默认取选项首项 |
| 选项 | options | 下拉候选，用竖线分隔，例如 light\|dark；首项为默认 |

自定义属性新增需名称和键，值省略为空；修改用键或现有名称定位，未传字段保持原值，修改系统属性前须先准备文件。仅传系统键和明确的值，例如 `键=系统字段 值=内容`。清空时显式传 `值=`，是否允许空值以字段定义为准。可选配置新增需名称、键和方式，文本默认值省略为空（也接受值字段作为默认值），下拉需选项；键按规范保存为 options_ 前缀，修改使用 list 返回的精确键。当前类型不支持可选配置时不能新增或修改，但可以删除遗留项。
