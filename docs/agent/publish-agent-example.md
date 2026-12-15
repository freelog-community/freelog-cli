# Agent 完整发行示例

示例目标：将一个普通图片文件创建为普通资源，写入用户自定义元数据并发行首个版本，最后查询核验。已有资源走下文的替代分支。本例只发行，不包含上架、收费或签约。

> 示例中的 ID、账号和结果均为占位值。CLI 默认连接生产环境，实际发行前须确认账号、目标与写入授权。详情见[版本记录](../版本记录.md)。

## 用户可以直接复制的请求

```text
请使用我的 Freelog 生产环境账号，把 /work/freelog-image/cover.png 首次发行。
工作目录为 /work/freelog-image，目标账号为 <我的账号>。
尚未创建资源，短名称 cover-demo，标题“封面示例”，版本 1.0.0，
首版说明保持默认空值。自定义元数据：名称“编校备注”，键 editorNote，值“已校对”。
我允许为此目标创建资源、上传这张图片、保存工作稿并发行。
不包含上架、收费、签约或覆盖已有稿件。类型及后台必填信息不明确时先问我。
先核对版本、账号和目标环境；已有同一目标时不要重复创建。
结果未知先查询，不直接重发。最终给出资源 ID、完整授权标识、
版本号及文件和元数据核验结果。
```

将路径和账号替换为自己的值；Windows 可使用 `C:/work/freelog-image`。下面的命令分步执行，不是可整段无条件运行的脚本。每一步的继续条件都必须满足。

## 1. 理解任务并收集必要信息

Agent 将请求整理为：创建普通图片资源、版本 `1.0.0`、自定义属性 `editorNote=已校对`，用户已授权创建／上传／保存／发行。上架及商业条件不在本次范围内。

先运行：

```sh
node --version
freelog-cli --cli-version
freelog-cli --help
freelog-cli create --help
freelog-cli create-version --help
```

未安装时按[Agent 使用指南](./agent-quickstart.md#安装并核对版本)安装。核对实际版本、配套手册、账号和任务环境后，再按下文发行。`create-version --prepare` 也可能上传文件，执行前确认用户授权使用的文件和环境。

确认本次登录的生产环境账号。需要登录时，由用户执行官方登录流程，Agent 使用对应任务的只读查询核对权限。

核对文件存在、可读、位于工作目录内，并记录本次文件摘要用于最终比对；若文件后来改变，重新核对用户授权的要上传的文件。先查看本地状态，发现工作稿或结果尚未确认的操作就停下来按其所属流程处理：

```sh
freelog-cli resource list --cwd "/work/freelog-image"
freelog-cli type list --json --cwd "/work/freelog-image"
```

`resource list` 当前是文本诊断入口，不用于自动推断发布成功。根据类型查询结果选择正确资源类型；不能仅按扩展名猜类型代码。用户未给出明确类型或存在多个合理选项时，展示名称及含义请其选择。然后核对选定类型：

```sh
freelog-cli type info "<资源类型编号>" --json --cwd "/work/freelog-image"
```

继续前确认版本、环境、账号、目录、文件、类型、新建信息及上传和发行授权，并处理原有未决操作。系统元数据规则在第 3 步按实际工作稿查询。

## 2. 定位或创建资源并保存授权标识

本例用户说明尚未创建，并给出了登录账号和短名称。已知完整授权标识时，可在创建前先查询线上目标。下面以 `alice/cover-demo` 为例：

```sh
freelog-cli resource show "alice/cover-demo" --json --cwd "/work/freelog-image"
```

查到本人同一资源时，走下方已有资源的分支。返回 `RESOURCE_NOT_FOUND` 时，可在确认输入后进入创建。遇到网络错误、权限失败或普通 HTTP 404 时，先核对原因。暂时没有可查的完整标识时，沿用创建命令自身的查重流程。

```sh
freelog-cli create --artifact cover.png --type "<资源类型编号>" --name cover-demo --title "封面示例" --yes --json --cwd "/work/freelog-image"
```

当前创建成功返回结果形状如下，值仅为示意：

```json
{"resourceId":"<新资源ID>","name":"cover-demo","typeCode":"<资源类型编号>"}
```

它尚无统一成功状态字段。Agent 要求退出 `0`、字段符合本命令定义，并立即只读核对目标；不能只凭“创建成功”的中文提示判断。保存资源 ID，并查询完整授权标识：

```sh
freelog-cli resource show "<新资源ID>" --json --cwd "/work/freelog-image"
```

核对 `resourceId`、`resourceName`、`resourceTitle`、`resourceTypeCode`、`userId` 和 `latestVersion`。保存完整 `resourceName`，例如 `alice/cover-demo`；创建返回结果的短名称 `cover-demo` 不能替代它。`userId` 是目标所有者，不单独证明当前登录账号。

**已有资源的替代分支：** 不执行 `create`。先 `resource show <已有资源ID或完整授权标识> --json` 核对目标，必要时用 [bind](../命令参考/bind.md)接入本地。如果尚无发行版本，从第 3 步开始；已有版本则按[更新资源](../常见任务示例/更新资源.md)保留或拉取工作稿、准备新文件，使用 `update-version`，不套用首版命令或覆盖旧稿。

创建结果未知时，先按本次确切完整授权标识只读核验；如果无法确定标识或查询仍不明确，请用户到 Console 核验。不得再次创建同名对象“试一下”。

## 3. 准备文件并读取后台元数据规则

以下将已核验 ID 代入 `<资源ID>`。准备步骤可能上传文件并保存本地稿件，本例已有上传授权：

```sh
freelog-cli create-version --artifact cover.png --prepare --resource "id:<资源ID>" --yes --json --cwd "/work/freelog-image"
freelog-cli version attr list --resource "id:<资源ID>" --json --cwd "/work/freelog-image"
```

准备返回结果应为 `outcome=prepared`、`version=null`、`draftRetained=true`，**不是已经发行**。属性查询应为 `definitionsAvailable=true`；逐项读取 `systemAttributes` 的 `key`、`format`、`editable`、`contentRule`、`value`，同时检查已有 `customAttributes`。

若 `definitionsAvailable=false`，先核对工作稿是否有文件及准备是否完成，不能跳过规则校验。对于缺失或无效的必需值，向用户列出字段、允许格式和限制；用户补充后，仅对允许编辑的系统属性执行：

```sh
freelog-cli version attr set "键=<后台字段键> 值=<用户提供的有效值>" --resource "id:<资源ID>" --yes --json --cwd "/work/freelog-image"
```

这一步按后台实际字段执行，不照抄占位符；不可编辑字段由文件识别或后台生成，不能硬改。

## 4. 写入自定义元数据并核对工作稿

根据上一步 `version attr list` 核对已有自定义属性和可填写的系统附加属性，再写入用户要求的编校备注。只读系统属性和可选配置也可能占用名称或键。如果返回冲突，先告诉用户并确认要改用的字段。

```sh
freelog-cli version attr add "名称=编校备注 键=editorNote 值=已校对" --resource "id:<资源ID>" --yes --json --cwd "/work/freelog-image"
freelog-cli version show --local --resource "id:<资源ID>" --json --cwd "/work/freelog-image"
```

写入返回结果的 `saved=true`、`published=false` 仅表示稿件已保存。核对工作稿的文件摘要／来源、版本说明、系统属性与自定义属性键值。工作稿字段含义见[版本工作稿](../参考与排障/版本工作稿.md)。

继续条件：本次文件及元数据与用户要求相符，后台校验通过，未发生需要额外授权的覆盖或范围变化。否则先解释具体问题，收集补充信息。

## 5. 正式发行一次

用户已明确授权本次首版发行，无需重复索取同一授权；目标或内容变化时再确认变化。使用已核对的稿件提交：

```sh
freelog-cli create-version --resource "id:<资源ID>" --yes --json --cwd "/work/freelog-image"
```

首版固定为 `1.0.0`、说明为空，`create-version` 不接受 `--version` 或 `--description`。当前明确发行成功的返回结果形状：

```json
{"resourceId":"<资源ID>","outcome":"published","version":"1.0.0","draftRetained":false}
```

要求退出 `0`，`outcome` 为 `published`，资源 ID 与版本号完全匹配。`prepared`、`cancelled`、缺字段或进程中断均不能据此报告发行完成。退出 `6`／`7` 或其他未明确状态，转入下文异常处理。

## 6. 读取结果并报告

```sh
freelog-cli version show --version 1.0.0 --resource "id:<资源ID>" --json --cwd "/work/freelog-image"
freelog-cli resource show "<资源ID>" --json --cwd "/work/freelog-image"
```

核对精确版本的 `version`、`fileSha1` 及资源 ID 和完整授权标识。在 `customPropertyDescriptors` 中按 `key=editorNote` 找到 `name` 和 `defaultValue`，并与 `customProperty.editorNote` 交叉核对。系统手录值在本地稿中为 `inputAttrs`，线上核对 `systemPropertyDescriptors` 中 `insertMode=2` 的相应 `valueDisplay`。缺少所需字段时记录尚未核验。

若发布返回结果明确成功但读回暂时不可用，报告“CLI 返回已发行，读回核验尚未完成”，保留信息继续只读查询，不再次发布。示例报告：

> 资源为 `<资源ID>`，完整授权标识为 `alice/cover-demo`，版本为 `1.0.0`。CLI 返回 `published`，已查回该版本。文件摘要与本次产物一致，编校备注 `editorNote=已校对` 已读回。

## 异常分支

| 发生位置 | Agent 的处理 |
|---|---|
| 信息收集或校验 | 缺项／无效时停止对应写入，向用户说明需补齐的内容 |
| 认证／权限 | 让用户处理登录或授权；不接收敏感凭据 |
| 创建超时、没有资源 ID | 按确切授权标识查询并人工核验，不能重复创建 |
| 发行返回 pending／unknown、退出 6／7 或连接中断 | 保留现有文件和操作记录。先用 `freelog-cli resource recover --cwd "/work/freelog-image"` 核对原提交。需要收尾时也沿用该目录。勿重发。见[普通资源版本提交恢复](../参考与排障/故障排查与恢复.md#普通资源版本提交)。 |
| 恢复已确认 | 可报告原提交已确认，即使缺少原始回执。再按原资源和精确版本读取详情，单独说明哪些内容已读回 |
| 恢复未确认、冲突或无法判断 | 保留原记录和工作稿，停止后续写入并交由人工核对。退出 `0` 或精确版本存在不足以推断本次流水成功 |
| 明确失败且允许重试 | 先确认没有部分成功或结果尚未确认的操作，修正原因后仅重试失败范围 |

版本提交恢复默认只读。需要本地收尾时另行确认 `--apply --yes`，已确认且未变化的本次工作稿可能随记录清理。具体条件见[普通资源版本提交恢复](../参考与排障/故障排查与恢复.md#普通资源版本提交)。
