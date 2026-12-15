# 发行版本（创建流程 Step2）

文件来源支持本地产物和[原生存储对象](../../../存储空间.md#原生存储导入第二切片)：`--storage-object <id>`与`--artifact`互斥；远端来源使用固定SHA1，不要求本地文件、不上传，仍按目标类型字段定义校验。本页首版/表单/提交门禁对两种来源一致；下文本地路径、哈希和上传步骤仅用于artifact来源。

**只有还没有 `latestVersion` 才走本文。** 没有上一版，不回显、不 inherit。

已有版本要发新号：走 [更新版本](../更新版本/01-更新版本.md) 的 `update-version`，不要读本文、不要把 `create-version` 改口成更新版本。  
只改某一已发号的描述：`version description`，见 [版本信息](../管理/01-版本信息.md)。

```
freelog-cli create-version
freelog-cli create-version --prepare  # 只建首版稿：定文件 + SHA1 + 字段定义校验，不进会话、不 POST
freelog-cli create-version --reset    # 通过预检后确认丢稿，空表重来；脚本加 --yes
```

属性 / 可选配置 / 依赖的每一问见 [版本表单](../版本表单/README.md)。  
首版没有上一号可拉：**不要**跑 `version draft pull`。分多次改：先 `--prepare`，再 `version attr` / `option`，再 `create-version --yes`。

须已 `login`，已有 `resourceId`。本人、未冻结。版本号写死 `1.0.0`，`description=''`。  
文件 sha1、属性、可选配置、依赖写入 `N.version.json`，不写入 `N.json`。`N.json` 仅按[本地状态](../../../ARCHITECTURE/02-本地状态.md)和[来源规则](../../../存储空间.md#原生存储导入第二切片)更新已确认的来源锚点：本地来源回写 `filePath`，存储来源保存 `storageSource`，两者互斥；不增设版本历史或表单缓存。不做平台草稿，不用 `publish`。本地上传和原生存储导入分别按本页开头的来源规则执行。

`--prepare`：走 0 → 0.1 → 1 → 2 → 3，然后结束。工作稿留下。不进菜单、不 POST。没有可用 sha1 仍失败。有 latest → 本命令整条失败（§0），不要改口。  
`--yes`：不进会话；有 `draftKind=initial` 的首版工作稿就带上，没有则以空表起步。缺文件、字段定义读取失败或有待确认旧属性仍失败。身份按 [08](../../../ARCHITECTURE/08-多资源本地状态、选择与产物路径.md) 以 `--resource` 或选择器确定；换这次上传的本地路径用 `--artifact`。
`--reset`：先通过本页门禁与产物路径校验；有稿时按 [05 §0](../../../ARCHITECTURE/05-版本工作稿与独立命令.md#0-统一的有损工作稿操作契约) 确认丢弃，再空表重来。校验失败、取消或非 TTY 缺 `--yes` 时旧稿保留。
本文禁止 `--version` / `--bump` / `--reuse-version`（那是 `update-version`）。

看缓存：`version show --local`。看线上：`version show`（不写工作稿）。

| # | 功能 | 怎么进 |
|---|------|--------|
| 0 | 门禁：必须还没有版本 | 有 `latestVersion` → 失败，去 `update-version` |
| 0.1 | 工作稿提醒 | 有 `draftKind=initial` 的首版稿：TTY 默认继续；放弃则清空 |
| 1 | 选身份与定文件 | `--resource` 先落到哪一份；`--artifact` 定本次上传并回写的路径；只有**首版稿**的 sha1 可续 |
| 2 | SHA1，没有才上传 | 成功立刻写入工作稿 `fileSha1` / `filename` |
| 3 | 校验附加字段 | filesInfo按类型读取，不等待文件SSE；raw不写盘 |
| 4 | 会话菜单 1–6 | 进版本表单。**没有**描述项。`--prepare` 跳过 |
| 5 | 提交 `1.0.0` | `createVersion`，`description=''`。成功清理本次字节未变稿；后来变稿保留并提示。`--prepare`不走本步 |

```
0 门禁（无 latestVersion）
  → 0.1 有首版工作稿？提醒（默认继续 / 放弃重来）
  → 1 确定文件
  → 2 SHA1，没有才上传 → 写进 N.version.json
  → 3 解析系统属性
  → `--prepare`：到此结束，稿留下
  → 4 会话菜单 1–6（每项写盘）
  → 5 POST createVersion（1.0.0）→ 成功清本次未变稿，后来变稿留存提示
```

没有可用 sha1（稿里没有、本地也没有文件）→ 不进会话、不发行。没有 sha1 时不能靠本命令改属性；人手改 `N.version.json` 之后再跑，仍须先过上传/字段校验。视频可以一次都不选菜单直接提交。
成功后不自动加策略；下一步是人自己跑 Step3。

---

## 0. 进入

`Resource.info`（`GET /v2/resources/{id}`，`isLoadLatestVersionInfo=1`）。

| 检查 | 失败 |
|------|------|
| 未登录 / 无 `N.json` / 无 `resourceId` | 先 login / create / bind |
| 已有 `latestVersion` | 失败：「已有发行版本，请使用 update-version」。去 [更新版本](../更新版本/01-更新版本.md) |
| `--version` / `--bump` / `--reuse-version` | 失败。本文没有上一版 |
| `subjectType===4` | 失败：合集不使用单资源 `create-version`；转合集独立流程 |
| 多份状态但非交互未传 `--resource` | 失败并列出可用选择器 |
| `--resource` 对不上或有歧义 | 失败，不把产物路径猜成身份 |
| `fileCommitMode` 不含 `2^0` | 失败：「本期只支持本地上传」 |
| 非本人、冻结 | 失败 |

`Resource.getResourceTypeInfoByCode`（`GET /v2/resources/types/getInfoByCode`）：

| 配置 | 用法 |
|------|------|
| `fileCommitMode` 含 `2^0` | 本地上传。不含：上面已失败，不要往下走 |
| `fileMaxSize` + `fileMaxSizeUnit` | 上限 = `fileMaxSize * 1024 * (1024 ** fileMaxSizeUnit)` |
| `supportOptionalConfig === 2` | 菜单才有「可选配置」 |
| 类型名含「视频」 | **不传** `videoCover`，也不问版本封面 |

### 0.1 工作稿提醒

只看本地 `N.version.json` + 线上有没有 `latestVersion`。不看平台草稿。总表见 [本地状态 §2.2](../../../ARCHITECTURE/02-本地状态.md)。

`--reset`：先完成本命令门禁与产物路径预检；有 `N.version.json` 时显示摘要并按统一有损操作契约确认后才删除，当作没有。坏文件仍失败；取消、预检失败或非 TTY 缺 `--yes` 时旧稿保留。

| 盘上 | 行为 |
|------|------|
| 没有 | 继续。还不必建文件 |
| 有，且 `draftKind=initial` | **首版续改稿**。TTY 提醒，**默认继续**。`--yes` 续用，不问 |
| 有，且 `draftKind=update` | 更新版本的稿。**不读、不拿来发 1.0.0**。打印「这是更新版本的稿，发行版本不用」。本命令一旦写盘，整份按首版模型重写 |

TTY 有首版稿时打：

```
发现本地版本工作稿  .freelog/N.version.json
  来源：首版
  文件：{filename}  sha1={前8位}…    # 还没有文件则打「尚未上传」
  自定义 n / 可选配置 n / 依赖 n

继续使用这份？ [Y]  放弃，重新开始 [n]
```

选放弃：删掉这份，空表。看内容：先结束，跑 `version show --local`。新建首版稿必须立即写入 `schemaVersion=1`、`draftKind=initial`、同编号 `resourceId` / `resourceTypeCode`、空数组、`fileSha1=null`、`filename=null`、`analyzedSha1=null` 和 `description=''`；不得依靠缺字段表示空稿。

---

## 1. 确定文件

`--resource` **先落到哪一份**（和 [08](../../../ARCHITECTURE/08-多资源本地状态、选择与产物路径.md) 一样），不是一律换文件。`--artifact` 是本次上传并在确认后回写的路径。

| 参数 | 哪一份 / 路径 |
|------|----------------|
| `--resource` 精确命中一份身份 | 选中那一份。不改 `filePath` |
| 未传 `--resource`，仅一份 | 静默选中唯一一份 |
| 未传 `--resource`，多份 | TTY 选择；非交互在 §0 失败 |
| `--resource` 不存在或有歧义 | 失败；不得把产物路径猜成身份 |
| 已传 `--artifact` | 用作这次上传路径，确认后回写选中 `N.json.filePath`；不维护路径索引 |
| 未传 `--artifact` | 使用选中身份已记录的 `filePath` |

不保留 `--file` 兼容写法。路径只能由 `--artifact` 指定；它必须在工作区内，`./dist` 规范为 `dist`，绝对路径、空路径和 `..` 越界路径一律失败。

路径怎么确认、打不打 zip：见 [06 §3](../../../ARCHITECTURE/06-发行物与压缩.md)。**不要**在本地文件不在时续用稿里的 sha1。

| 进入 | |
|------|--|
| 已传 `--artifact` | 用这个（并回写 `filePath` 若变了） |
| 未传 `--artifact`，记录的路径本地存在 | TTY 问是否采用，默认是。`--yes` 采用 |
| 未传 `--artifact`，没有记录或本地不在 | TTY 问路径。`--yes`：失败，「请 --artifact」 |

确认后：主题/插件（`RT001`/`RT002`）且是目录 → 打 zip；主题/插件若是文件（包括 zip）直接上传；其余类型若是目录 → 失败「不支持文件夹」。打印「将使用：{相对路径}」。

---

### 文件入口的类型能力与占用门禁（2026-11-02校准）

首发与更新共用文件规则，真实上传/导入时读取当前类型详情的resourceConfig：fileCommitMode包含1才允许本地文件（含主题/插件目录压缩所得文件），包含2才允许存储来源。CLI不将其他入口值按位拆分或当作文件入口，也不以只认识1/2/4/8为由拒绝整个有效数值数组；真实dev主题/插件返回[3,1,2,16]，RT006003（当前名称短视频）返回[3,1,2]。仅识别精确1/2，其他正安全整数保留为平台能力，不推测其语义。缺失/坏配置不能放行。init/bind只保存来源锚点，不表示文件已通过发行校验。

文件上限按Console实际计算：fileMaxSize × 1024 × 1024^fileMaxSizeUnit；单位1为MiB、2为GiB。大小必须为有效非负字节数，配置缺失/非法拒绝，不拿存储上传的200MiB规则作为资源类型默认值。本地文件及临时ZIP在哈希/上传前检查实际字节；存储来源读取对象systemProperty.fileSize（bytes），准备及写稿前检查。等于上限允许，超过拒绝，秒传不绕过。失败保留原身份/稿，不上传、不POST版本。

哈希得到后以Resource.getResourceBySha1({fileSha1})查资源占用，严格校验成功响应及主体。已被其他作者发行则拒绝；当前资源自身复用不重复确认，其他本人资源占用须明确确认（--yes可表示该确认）。存储来源与本地产物共用这一规则，不能将fileIsExist等同于可发行。最终提交前只读复验占用，发现他人使用则阻止POST，不能重发未知提交或静默清稿。确认期间身份、账号或稿变化仍按既有快照门禁拒绝。

每次正式提交都重新走上传/分析链，由成功链返回本次内存preparation证明，绑定资源、类型、账号、环境、SHA、来源、字节和本次已确认的本人其他资源ID集合；不写身份、工作稿、恢复记录、请求体或stdout。两个发行编排显式传给submit；缺失或不匹配时拒绝，不能直接跳过准备。

submit独立读取本次最新类型配置，按证明的来源及字节重验；不重复压缩ZIP或哈希。当前本人其他占用ID必须为本次已确认集合的子集，新增占用时拒绝并要求重新准备，不临时追加交互。存储来源仍重新核固定对象。异步复验在既有末次账号/身份/稿校验之前，末次同步校验至武装及POST之间不加await。CLI读后仍存在其他端竞态，最终原子占用裁决由后端负责，不能宣称客户端已完全消除。

不持久缓存类型定义，不给N.json增设版本管理数据。参数及不支持来源/超限/无效响应错误不得降级为跳过校验。该方案已通过本轮独立前置架构核对，实施与验收仍须另核。

确认reset只表示允许在准备成功后替换稿，不允许提前删除。首发空稿、更新底稿均可先在内存准备；所有来源在上传/字段校验及门禁成功后才由同一事务写入候选稿。原稿、原身份及“原先无稿”的状态在此前失败时保持，不能先删/先写再靠回滚覆盖后来用户稿。过程开始即固定原账号/环境及身份/稿快照，上传入口不能把中途换号重新捕获为合法账号。独立draft pull仍是显式落稿操作；发行编排复用其字段投影，不隐式调用它先写盘。

类型详情的SDK只新增可选timeout/signal传输控制，沿用原GET路径和code参数；不允许调用者借控制参数覆盖URL、HTTP方法、业务查询或请求体。与SHA占用读取一样，调用等待和真实HTTP连接都须有界。

## 2. SHA1，没有才上传

没有「续用稿 sha1、本地可以不在」这一支。路径必须已按 §1 / [06 §3](../../../ARCHITECTURE/06-发行物与压缩.md) 确认且本地存在。

主题/插件 + 目录：先打临时 zip，后面的「文件」就是这份 zip；主题/插件 + 文件（包括用户给出的 zip）：不压缩，后面的「文件」就是原文件。见 [06 §2](../../../ARCHITECTURE/06-发行物与压缩.md)、[06 §4.1](../../../ARCHITECTURE/06-发行物与压缩.md)。

1. 本地算 SHA1（`Tool.getSHA1Hash` / 与平台同一套，小写 hex，不要自造）。对象是 zip 或原文件。
2. `Storage.fileIsExist`。
3. 已有：跳过上传，记下 `fileSha1`、`filename`。
4. 没有：`Storage.uploadFile`（`POST /v2/storages/files/upload`，带文件 + `resourceType`）。进度；取消 = 失败；中断整文件再传。
5. 失败：平台 `msg`，不进会话。

文件与类型字段校验通过、快照复核未变化后，同一事务写入fileSha1/filename、字段对账及已确认来源锚点。新SHA清空旧analyzedSha1，不伪写解析完成；备稿前失败保留原身份和稿。
临时 zip：无论上传、字段读取、写稿或后续步骤成功或失败，都在 `finally` 清理；不得遗留临时包。

---

## 3. 读取附加字段定义，不等待只读属性解析

上传multipart只传带真实文件名和MIME的file，不传resourceType。只读文件属性由平台解析并在版本信息中提供；CLI首版备稿、提交及更新版本不请求或等待解析SSE，不因仅返回状态1或断流阻止发行，也不伪写解析完成标记。

通过`Storage.filesInfo({resourceTypeCode})`（GET /v2/storages/files/info，无SHA）读取系统附加字段元数据，insertMode2的key再通过`Resource.getAttrsInfoByKey`读取格式及规则。自定义冲突命名空间还须合并当前资源类型attrs保留键。元数据或格式加载失败仍保留原稿并拒绝，不把未知字段解释为空表。

按[本地状态 §2.2.1](../../../ARCHITECTURE/02-本地状态.md#221-工作稿不变量与文件分析)对账已有inputAttrs：合法值保留，字段消失/只读/格式不兼容时保留到待复核队列，不能静默丢弃。raw不进工作稿或发行POST。首版没有上一版，禁止inherit，不对接lookDraft。

---

## 4. 会话菜单

每次先打快照：文件名、sha1 前 8 位、raw、附加、自定义 `n/30`、可选配置 `n/30`、依赖（范围 / 是否已签）。再问「下一步？」

| 号 | 选项 | 进哪 | 何时出现 |
|----|------|------|----------|
| 1 | 添加属性 | [属性 §3](../版本表单/01-属性.md) | 自定义 <30 |
| 2 | 删除或修改属性 | [属性 §4](../版本表单/01-属性.md) | 有自定义或可改附加 |
| 3 | 添加可选配置 | [可选配置 §2](../版本表单/02-可选配置.md) | 类型允许且 <30 |
| 4 | 删除或修改可选配置 | [可选配置 §3](../版本表单/02-可选配置.md) | 类型允许且已有 |
| — | 提交 | §5 | 已有文件（稿里有 sha1 或本进程刚传） |
| — | 取消 | 不 POST；工作稿已写的保留 | 一直有 |

不要出现「编辑版本描述」。首版描述固定空串。  
选 1–6：做完立刻写盘，回到本菜单。`--yes` 跳过本菜单。`orphanedInputAttrs` 非空时不得提交：TTY 必须先处理字段定义变化，`--yes` 失败。
类型不允许可选配置：菜单 **3、4 不出现**；工作稿若仍带可选配置，§5 失败。  

---

## 5. 提交

再拦：身份快照不匹配、`draftKind` 非 initial、无 sha1、`orphanedInputAttrs` 非空、不该有的可选配置、自定义/可选 >30。
提交前再 `Resource.info`（`isLoadLatestVersionInfo=1`）：已经有 `latestVersion` → 失败。工作稿留下。这项检查必须落在类型、字段定义、文件占用和存储来源等异步预检完成后的末次详情读取；之后不再等待其它异步校验，才创建本次未决记录及POST。编排较早的检查不能替代此最终检查。

失败必须**点名字段**，`--yes` 同样。不要只回「校验失败」或只回平台 `msg`：

| 拦 | 文案要点 |
|----|----------|
| 无 sha1 | 文件：工作稿没有 fileSha1，请 --artifact |
| 字段定义无效 / 有待复核旧值 | 保留当前稿，重查平台定义或处理附加值；只读文件解析未完成不阻断 |
| 类型不允许可选配置 | 可选配置 {key}：当前类型不允许 |
| 条数超 | 自定义属性：已满 30 条 / 可选配置：已满 30 条 |
| 已经有 latest | 版本号：已有发行版本 {latest}，请使用 update-version |

TTY 摘要（`1.0.0`、文件、条数）。确认。「否」回菜单。

`Resource.createVersion`（`POST /v2/resources/{resourceId}/versions`）：

| 字段 | 值 |
|------|----|
| `version` | `1.0.0` |
| `fileSha1` / `filename` | 工作稿，没有则用 §2 |
| `description` | `''` |
| `inputAttrs` | 已按当前类型定义校验的系统附加值 |
| `customPropertyDescriptors` | 自定义 `readonlyText` + 可选配置，见版本表单 |
| `dependencies` | 保留工作稿中的已有依赖声明；本入口不编辑依赖 |
| `videoCover` | **不传** |

失败保留稿。成功打印`1.0.0`，只清理本次字节未变的`N.version.json`；后来变稿完整保留并提示，不串policy/online。快照与异步漂移门禁见[本地状态§2.1.1](../../../ARCHITECTURE/02-本地状态.md#211-远端结果未知只核验不重发)。


---

## tools-lib

| 何时 | 函数 | HTTP |
|------|------|------|
| 门禁 | `Resource.info` | `GET /v2/resources/{id}` |
| 类型配置 | `Resource.getResourceTypeInfoByCode` | `GET /v2/resources/types/getInfoByCode` |
| 本地 SHA1 | `Tool.getSHA1Hash` | 与平台同一套，小写 hex |
| 是否已有文件 | `Storage.fileIsExist` | `GET /v2/storages/files/fileIsExist` |
| 上传 | `Storage.uploadFile` | `POST /v2/storages/files/upload` |
| 附加字段定义 | `Storage.filesInfo` | `GET /v2/storages/files/info`，仅resourceTypeCode，不传SHA |
| 附加格式 | `Resource.getAttrsInfoByKey` | `GET /v2/resources/attrs/getInfoByKey` |
| 发行 | `Resource.createVersion` | `POST .../versions`（不包含签约字段） |

不用 `Resource.resourceVersionInfo1`（没有上一版）。不用 `updateResourceVersionInfo`。不用 `publish`。

---

## 禁止

已有 `latestVersion` 还走本文。用 `version draft pull` 发首版。`--reuse-version` / `--version` / `--bump`。从已发版带字段。把带 `fromVersion` 的更新稿拿来发 1.0.0。用更新稿的 sha1 当首版续用。没文件就提交。`--prepare` 却 POST。成功后仍保留已证明未变的本次旧稿（后来变稿按ARCH02保留，不属此禁例）。有首版稿不提醒、默默续或默默丢。多份状态未选中身份却按磁盘重算 sha1。续用 sha1 不先 `fileIsExist`。解析轮询不加 120s 超时。问了版本封面。`fileCommitMode` 不含本地上传还继续。存储空间 / Markdown / 漫画。`lookDraft` / `saveVersionsDraft`。属性写进 `N.json`。`publish`。支付或引导支付。一次必须加完才能退出。主题/插件要求人先打 zip；发行时替人跑构建；把工程根打进 zip。
