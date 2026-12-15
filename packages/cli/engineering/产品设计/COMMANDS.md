# 命令速查

本表已移除主 CLI 的依赖声明、支付和已有展品资源授权命令。授权包当前自注册 `exhibit add`，接口及能力见[auth-cli README](../../../auth-cli/README.md)。

节点自建展品合集使用独立的`exhibit collection`：从`type list`发现类型，`create/list/show`管理主体，`item`管理成员，`sort`编排，`auto`设置收录；完整参数、确认、部分失败与恢复见[正式设计](./节点与展品/节点自建展品合集.md)。作者根collection命令保持原职责，本组为未发布开发能力。

二进制 `freelog-cli`。写操作共用 `--yes`、`--cwd`、`--json`。正式包只连接生产环境。环境规则见 [07](./ARCHITECTURE/07-环境.md)。产物路径与多资源选择规则见 [08](./ARCHITECTURE/08-多资源本地状态、选择与产物路径.md)。
顶层 `freelog-cli --help` 提供[在线使用手册](https://widget-docs.freelog.cn/cli/)。机器输出帮助链接同一站点的[退出码章节](https://widget-docs.freelog.cn/cli/%E5%91%BD%E4%BB%A4%E5%8F%82%E8%80%83/index.html#%E9%80%80%E5%87%BA%E7%A0%81)。上线时按来源锁核对手册与安装版本。[手册源码](../../../../docs/README.md)由仓库维护，npm 包包含 CLI 产物、首页和许可证。
独立单资源（普通文件、主题和插件）与合集已有各自的命令主链。合集可创建/接入、维护单品目录、表单、策略、发布和上下架；各分支的 dev 证据与剩余门禁见 [合集设计](./PHASE/合集/README.md)及其功能拓扑。archive 合集备份只作历史对照。
当前面向人的内置帮助标题和默认帮助说明使用中文，不提供多语言切换；命令名、选项、错误码和JSON字段保持稳定英文。`--artifact`接受工程内绝对或相对路径输入，确认合法后缓存为相对工程路径；不接受工程外产物。

### 共享参数、帮助与解析错误

共享值选项 --cwd、--resource 显式出现时必须有值；后面是另一个选项或独立 -- 时按缺值拒绝，不把该选项吞为值。需要以短横线开头的字面值时使用等号，例如 --cwd=--json；带空格路径仍作为一个参数传递，负数和 -- 后的位置参数沿用框架规则。缺值在解析阶段停止，不进入认证、本地恢复或业务。

命令帮助按适用范围展示共享参数。执行契约明确拒绝作者资源选择器的节点、展品等命令，不展示 --resource（包括继承全局选项的帮助）；根帮助及适用的作者/合集命令仍展示。显式误传仍明确拒绝，不静默忽略。

实际 `--json` 模式下，参数缺值、未知选项等解析错误与业务错误均输出一份JSON到stdout，不重复写stderr；保留`code/message`并提供`category/outcome`，分类退出码见[机器错误与退出码](./ARCHITECTURE/14-机器错误与退出码.md)。help 和 cli-version 保持文本及退出0。选项值内或`--`之后的`--json`不是机器旗标；成功DTO仍按下表，不虚构统一成功信封。

### 已明确的成功 JSON 输出

以下命令的 `--json` 成功输出是一份可直接解析的 JSON，stdout 不混入表格、进度或成功文案；空列表为 `[]`。失败继续走既有受控错误协议。JSON 查询不打开分页/选择菜单；它不增加写权限，`--yes`、本人身份、工作稿及恢复门禁仍按各命令执行。其它命令的成功输出仍以对应设计为准，不能凭共用参数注册推断全部命令已支持。

| 命令 | JSON 成功结果 |
|---|---|
| `type list/search` | 全部匹配叶子数组，每项 `{code,name,nameChain}`；nameChain 为包含所有祖先的完整路径。普通终端保持每页50条。 |
| `type info/pick --type` | `{code,name,nameChain,isTerminate,status,supportsOptionalConfig}`；JSON pick 必须给出 --type，不进入选择菜单。 |
| `template list` | 全部脚手架模板数组，每项 `{id,npmName,version,name,targets}`；与授权策略模板是两回事。 |
| `create` | `{resourceId,name,typeCode}`，表示资源壳已创建，不表示版本发行或上架。 |
| `resource show [resourceIdOrName]` | 本人单资源资料白名单对象，含resourceId/resourceName/resourceTitle/resourceTypeCode/subjectType/userId/intro/tags/coverImages/status/latestVersion。位置参数精确查询线上ID或完整授权名，与--resource互斥；无位置用本地选择器。壳/下架/冻结可只读，不同步缓存或稿。 |
| `create-version`、`update-version` | `{resourceId,outcome,version,draftRetained}`；outcome 为 prepared/published/cancelled。仅 published 的 version 是已提交版本号，其余为 null；prepared/cancelled 保留稿，提交成功但稿随后变化时 published 且 draftRetained=true，不能重复提交。 |
| `version attr list` | `{customAttributes,systemAttributes,analysisAvailable}`。customAttributes 是当前稿的自定义属性描述符；systemAttributes 为当前分析的附加字段数组，每项含 key/name/value/format/editable/contentRule，未填写 value=null。无分析时两个状态分别表达，不伪造系统字段。 |
| `version option add/set/rm` | `{key,saved,published,draftFile,draftCreated}`；成功 saved=true、published=false，只代表本地工作稿已写入。JSON 写入须 --yes，参数不足受控拒绝，不进入终端问答。 |
| `version option list` | 当前稿的可选配置描述符数组。 |
| `collection item list` | 查询得到的目录草稿单品数组，保留 itemId/resourceId/itemTitle/resourceName 等现有返回字段；不等同已发布目录。 |

普通文本模式的可选配置写入与依赖删除，在成功落稿后明确提示“已保存/已删除、尚未发行”；取消、拒绝或写盘失败不能打印成功。版本提交文本保留现有备稿、取消及变稿保留说明，不从中文字符串反推 JSON outcome。机器结果来自用例实际完成分支，不额外读远端猜结果。

本表涉及的作者身份查询及版本/配置入口，JSON遇到多份本地身份时必须显式指定 `--resource`，不进入菜单。`create-version/update-version --json --reset` 必须同时 `--yes`，否则在恢复/选择/上传前以既有 `DRAFT_DESTRUCTIVE_NEED_YES` 拒绝；普通模式原有默认否的确认保持。取消结果用于明确表达用例的取消分支，不能将没有确认误写成成功。

本文只指路。交互、门禁、字段真源在右边的文档，不要只按本文实现。  
人要干什么见 [场景/真实场景](./场景/真实场景/README.md)；同一编号怎么敲见 [场景/场景实现](./场景/场景实现/README.md)。

---

## 0. 怎么记

两条产品路径：

```
普通文件 login → init . → create → create-version --prepare → create-version --yes
主题/插件 login → init theme|widget . --template <id> → create → 构建 → create-version --yes
发新号 version draft pull → 改工作稿 → update-version --version|--bump --yes
接入   bind <id|username/name> [--artifact <path>]
```

版本相关四层，不要搅（[05](./ARCHITECTURE/05-版本工作稿与独立命令.md)）：

| 层 | 命令 | POST 版本？ |
|----|------|-------------|
| 看 | `version show` / `version show --local` | 否 |
| 管缓存 | `version draft pull` / `version draft discard` | 否 |
| 改稿 | `version attr` / `option` / `draft description` | 编辑属性、配置和说明，保留已有依赖字段 |
| 提交 | `create-version` / `update-version` | 是 |

本地两份文件：[02](./ARCHITECTURE/02-本地状态.md)

| 文件 | 记什么 |
|------|--------|
| `.freelog/N.json` | 不可变身份 + 对应文件。`version set --artifact` 只改这里 |
| `.freelog/N.version.json` | 未提交的下一版。成功 POST 后删除 |

`create-version` 与 `update-version` 不是同一条 CLI，不要自动改口。上架只用 `online`。

资源路由是强制契约，完整规则见 [08 §3.1](./ARCHITECTURE/08-多资源本地状态、选择与产物路径.md#31-命令路由矩阵)：`status`、版本、listing、策略、上下架等是“单资源操作”，省略选择器仅在唯一状态时静默选择；多份时 TTY 选择或非交互失败。`create`、`bind` 是新增/接续状态的专属路由，不能因为工程已有多份状态就被强制选中旧资源；`resource sync` 是唯一省略选择器即批量处理当前环境资源的命令。除非某行另有说明，所有涉及资源的命令均接受 `--resource <selector>`。

`--resource` 的公开显式形式统一为 `id:<资源ID>`、`name:<username/name>`、`artifact:<相对工程的文件或构建目录>`、`file:N.json`。`file:` 是必须保留的 AI/脚本/恢复精确状态选择器；人工主路径优先 `id:`、`name:`、`artifact:`。标题仅是可过期、可重复的展示缓存，不能选择资源。`--resource artifact:video.mp4` 只选择已关联该文件的资源，发行时上传新文件仍传独立 `--artifact video-v2.mp4`。

---

## 1. 账号 · 工程

| 命令 | 做什么 | 真源 |
|------|--------|------|
| `login` [`--method password\|code`] [`--open-captcha`] [`--global`] [`--login-name`] [`--password-stdin --yes`] | 默认密码；code仅真人TTY图形码+手机/邮箱验证码，默认PNG路径，open-captcha显式打开浏览器且仅限code；不与yes/json/password-stdin合用；秘密写系统库、选择器非秘密 | [01-账号](./ARCHITECTURE/01-账号.md) |
| `logout` [`--global`] | 只清选择器和明确孤立的系统凭据，不调平台注销，不删 manifest | 同上 |
| `init` [`<dir>`] [`--type <leaf-code>`] | 普通单资源只建身份草稿；TTY 统一支持层级、搜索、直接输入 code 三种最终叶子选择 | [03-init](./ARCHITECTURE/03-init.md) |
| `init theme` / `init widget` [`<dir>`] [`--template <id>`] | 从固定版本的线上模板创建工程；TTY 可选择模板；写死 `RT001` / `RT002` 与 `filePath=dist` | 同上 · [06](./ARCHITECTURE/06-发行物与压缩.md) |
| `template list` | 列本期可用的主题/插件模板 | [03-init](./ARCHITECTURE/03-init.md) |
| `type list` / `type search` | 查询可选最终叶子类型；每一行固定显示 `code + 根 / … / 叶子` 完整路径，固定每页 50 条，TTY 可上一页/下一页，非 TTY 只输出首页和继续提示；不代替 `init` / `create` 内统一的最终叶子选择器 | [Step1 §1](./PHASE/单资源/创建/01-Step1-创建授权条目.md) |
| `type info <code>` | 复验一个最终叶子的编号、从类型树取得的完整名称链与“可选配置：支持/不支持”。可选配置能力取详情接口，名称链不可相信详情的单个 `nameChain` 字段；要做可选配置验收时，仍须为选定类型提供匹配的真实本地产物。 | [可选配置](./PHASE/单资源/版本表单/02-可选配置.md) |
| `type pick` [`--type <leaf-code>`] | 单独选择并核验启用的最终叶子类型；TTY 支持层级、搜索、直接输入；非 TTY 必须给明确 code。只查询，不创建资源或工作稿。 | [创建时类型选择](./PHASE/单资源/创建/01-Step1-创建授权条目.md) |
| `bind <id\|username/name>` [`--resource <selector>`] [`--artifact <path>`] [`--force --yes`] | 仅接入单资源到选定或新建的 `N.json`，不是 `pull`；合集使用已实现的 `collection bind` | [04-bind](./ARCHITECTURE/04-bind.md)、[合集 Step1](./PHASE/合集/创建/01-Step1-创建合集.md) |
| `status` [`--resource <selector>`] | 三段文本：本地身份、稿有无、已核验线上ID/latest；空版本显示“无”，坏详情非零失败，不用本地ID补远端。不改文件、不接续 | [02 §1.1](./ARCHITECTURE/02-本地状态.md#11-status只读事实不补造线上数据) |
| `resource list` | 只读诊断 `.freelog` 中每份身份、工作稿和未决记录；损坏时也可运行 | [08 §4](./ARCHITECTURE/08-多资源本地状态、选择与产物路径.md#4-已有本地状态冲突与恢复) |
| `resource sync` [`--resource <selector>`] [`--json`] | 按资源ID同步当前环境已绑定单资源的本地标题；无选择器处理全部。JSON逐项报告，部分或全请求失败仍输出完整批次，按子项分类退出并附error；前置/事务错误另走标准错误 | [08 §4.2](./ARCHITECTURE/08-多资源本地状态、选择与产物路径.md#42-标题同步的机器结果) |
| `resource recover` / `resource recover --apply --yes` | prepared只清记录留稿；sending须精确证明远端资源ID/版本/SHA成功才清本次marker，v3稿摘要也相同才删稿；已变化或旧v1/v2无摘要则留稿提示 | [02 §2.1.1](./ARCHITECTURE/02-本地状态.md#211-远端结果未知只核验不重发) |
| `resource recover --shelf [资源ID]` | 仅开关时列本机待办，指定 ID 时核验线上状态。`--apply --yes` 清理满足核验条件的记录。`--clear --yes` 不查线上并清空本机上下架待办。 | [单资源上下架待办](./PHASE/单资源/管理/05-上下架.md#本地上下架待办) |
| `version set` [`--resource <selector>`] `--artifact <path>` | 只改记录的本地路径（文件改名、或主题改 `build`）；不打 zip、不发版 | [02](./ARCHITECTURE/02-本地状态.md)、[06](./ARCHITECTURE/06-发行物与压缩.md) |

---

## 2. 建壳

| 命令 | 做什么 | 真源 |
|------|--------|------|
| `create` [`--resource <selector>`] [`--title` `--type` `--name`] [`--artifact <path>`] | 只建新壳。仅一份未绑定状态时接续；无未绑定状态时新增 `N.json`。`--artifact` 只记录默认路径，不上传、不加策略、不上架。本地/线上已有壳：失败，去 `create-version` 或 `bind` | [Step1](./PHASE/单资源/创建/01-Step1-创建授权条目.md) |
| `collection create --type <leaf> --title <title> --name <short-name>` | 创建 `subjectType=4` 合集壳；不关联文件、不添加单品、不发布或上架 | [合集创建](./PHASE/合集/创建/01-Step1-创建合集.md) |
| `collection bind <id\|username/name>` | 接入线上当前账号合集，写入无 `filePath` 的本地身份 | [合集](./PHASE/合集/README.md) |
| `collection form schema` | 只读当前本人合集类型的系统字段、有效填写约束和可选配置能力；无需本地稿，不pull/bind或写锁。`--json`不打开选择菜单 | [合集表单](./PHASE/合集/表单/01-属性-可选配置与展示.md#11-先知道哪些字段能填怎样填) |
| `collection item list\|add\|rename\|remove\|move\|sort\|auth status` | 维护或读取**服务端目录草稿**；只在手工目录、非 RSS、非冻结时允许写入，不发布合集 | [合集单品](./PHASE/合集/单品/01-添加单品.md) |
| `collection item add [source...]` | 省略来源仅TTY进入线上本人资源库：50条翻页、搜索/类型筛选、跨页多选；JSON/非TTY必须明确来源，`--yes`不代替选择 | 同上 |
| `collection policy list\|template list\|template info\|template apply\|set` | 合集自身策略；参数化添加复用单资源公共领域能力，TTY 模板列表可直接选择并完成，精确 `apply <id>` 支持 AI / 脚本 | [合集策略](./PHASE/合集/策略与上架/01-策略与上下架.md) · [参数化策略模板](./ARCHITECTURE/09-参数化策略模板.md) |
| `collection online` [`--visibility <scope>`] | 默认public公开上架（1）；unlisted非公开上架（8）。资格、确认后复验及精确读回；JSON使用非交互端口并需yes，结果`{resourceId,status,changed}` | [公开范围](./ARCHITECTURE/13-资源公开范围.md) |
| `collection offline` | 仅下架为4，保留目录、策略和合同；JSON结果同上，不支持visibility参数 | 同上 |

`--yes` 在工程没有已验证 `typeCode` 时必须带 `--type`；无论来源如何，提交前都要复验类型仍是启用最终叶子。`--artifact` 本步只记默认路径。

合集`collection create`与`collection bind <target>`是`--resource`的明确例外：两者传入该参数（包括根继承值或空串）均报`COLLECTION_RESOURCE_NOT_SUPPORTED`，不静默忽略，在平台请求和本地事务前滚之前拒绝。单资源`create/bind`及其它合集操作的选择器规则不变。

---

## 3. 版本

节点展品的`exhibit version set/auto`不属于作者发行入口：只修改展示版本或自动开关。成功保留`exhibitId/version/autoUpdateStatus/reused`，追加`authorization`（checked+result或unknown+安全说明）和`warnings`；后续授权查询失败不翻转已经核实的版本设置，不重发。完整语义见[展品换版后的使用结果](./节点与展品/发行后编辑与主题管理.md#换版后的使用结果)。

### 3.1 看（不写盘）

| 命令 | 做什么 | 真源 |
|------|--------|------|
| `version show` [`--version <已发号>`] | 只读线上。有本地稿时打一行提示，**不要**盖缓存 | [版本信息](./PHASE/单资源/管理/01-版本信息.md) |
| `version show --local` | 只读工作稿。不与 `--version` 一起用。没有稿：失败 | 同上 |

### 3.2 管缓存（不 POST 版本）

| 命令 | 做什么 | 真源 |
|------|--------|------|
| `version draft pull` | 拉 **latest** 写入 `N.version.json` | [05 §2](./ARCHITECTURE/05-版本工作稿与独立命令.md) |
| `version draft pull --version <已发号>` | 拉指定已发号。没有这个号：失败，不写盘 | 同上 |
| `version draft pull --yes` | 有稿也整份覆盖。盖之前先打将丢掉的摘要；TTY 未给 `--yes` 时默认不盖并确认，非 TTY 有稿须 `--yes` | 同上 |
| `version draft discard` [`--yes`] | 丢掉工作稿。有稿时 TTY 打摘要、默认不删并确认，非 TTY 须 `--yes`；没有稿：打一句退出 0 | 同上 |

无 `latestVersion`：`draft pull` 失败，去 `create-version`。首版不要 pull。  
没有 `update-version --prepare`。

### 3.3 改稿（不提交版本）

问法真源：[版本表单](./PHASE/单资源/版本表单/README.md)。校验同一套；落盘前打格式化预览，确认才写（`--yes` 仍打印、跳过确认）。**键不能改**（Console 能改，CLI 不跟随）。

| 命令 | 做什么 | 真源 |
|------|--------|------|
| `version attr add` [`一行式`] | 加自定义。TTY 未传一行式时逐项问 | [属性](./PHASE/单资源/版本表单/01-属性.md) |
| `version attr set` | 自定义改名称/说明/值（键只定位）；系统附加只接受键和值，按稿内 `fileSha1` 解析并校验后写入 | 同上 |
| `version attr rm` / `list` | 删自定义 / 只读列自定义与当前 SHA 的全部附加字段、未填值和规则 | 同上 |
| `version attr review` / `review discard <key>` | 查看文件分析后待复核的系统附加值 / 经确认逐项丢弃 | 同上 |
| `version option add` [`一行式`] | 加可选配置。类型不允许则失败 | [可选配置](./PHASE/单资源/版本表单/02-可选配置.md) |
| `version option set` / `rm` / `list` | 改（键不改，类型不允许则失败）/ 删（可清遗留项）/ 列 | 同上 |
| `version draft description` | 只改**工作稿**描述。仅 `draftKind=update`；首版稿失败 | [05 §3](./ARCHITECTURE/05-版本工作稿与独立命令.md) |

无稿且已有 `latestVersion`：改稿命令失败，「请先 version draft pull」。  
无稿且无版本：可建空首版稿再改自定义/依赖；改附加须先 `create-version --prepare`。

一行式例子：

```
version attr add "名称=作者 键=author 说明=作品作者 值=张三"
version option add "名称=主题 键=theme 方式=文本 默认=dark"
version option add "名称=语言 键=lang 方式=下拉 选项=中文|English|日本語"
```

### 3.4 提交（只有这两条 POST 版本）

| 命令 | 做什么 | 真源 |
|------|--------|------|
| `create-version` | 必须**无** `latestVersion`。号写死 `1.0.0`。确认本地路径后再上传；`RT001`/`RT002` + 目录才打 zip | [发行版本](./PHASE/单资源/创建/02-Step2-发行版本.md)、[06](./ARCHITECTURE/06-发行物与压缩.md) |
| `create-version --prepare` | 从当前产物上传、分析并保存首版工作稿；不 POST 版本 | 同上 |
| `create-version --yes` | 从当前产物重新上传、分析后提交工作稿。不以授权完成度或 `isAuth` 拦截。有 latest：**失败** | 同上 |
| `create-version --reset` | 先通过首版门禁与产物校验；有稿时确认丢掉，空表重来 | 同上 |
| `update-version` | 必须**有** `latestVersion`。无稿时按回显源拉；仍须 `--version` 或 `--bump` 和 `--yes` 才提交 | [更新版本](./PHASE/单资源/更新版本/01-更新版本.md) |
| `update-version --reuse-version <已发号>` | 这次提交认的底（默认 latest）。稿的 `fromVersion` 必须对得上 | 同上 |
| `update-version --version <semver>` / `--bump patch\|minor\|major` | 新号。二者不能一起用。`--bump` 必须带方向 | 同上 |
| `update-version --yes` | 须带 `--version` 或带方向 `--bump`。不以授权完成度或 `isAuth` 拦截。稿对不上：**失败**（不重拉）。新号 ≤ 当时 latest：**失败** | 同上 |
| `update-version --reset` | 先通过更新门禁、新号与产物校验；有稿时确认丢掉，再按回显源拉并继续。分步用 `draft discard` + `pull` | 同上 |
| `create-version` / `update-version --artifact <path>` | `--artifact` 是本次上传的文件或构建目录，成功后回写默认路径。未传时使用已记录路径 | 同上 |

`create-version` 禁止 `--version` / `--bump` / `--reuse-version`。  
POST成功只清理本次发送且字节未变的稿，后来变稿保留并提示；失败留稿，结果未知保留稿及marker先核验。

### 3.5 只改线上已发号描述

| 命令 | 做什么 | 真源 |
|------|--------|------|
| `version description --version <已发号>` [`--description`] | **线上唯一的 PUT**。不写工作稿、不发新号 | [版本信息](./PHASE/单资源/管理/01-版本信息.md) |

---

## 4. listing · 策略 · 上下架

创建和维护是同一组命令，不接续。

| 命令 | 做什么 | 真源 |
|------|--------|------|
| `update` [`--title` `--intro` `--cover` `--tags`] | 只改listing，**不上架**。标识只读。未传字段不改；无flag的TTY逐项问，回车保留；`--yes`无flag失败。`--intro ""` / `--tags ""`清空；全量校验、确认后才上传封面/PUT，整份读回后同步标题。`--json`见管理02的公开结果投影 | [资源信息](./PHASE/单资源/管理/02-资源信息.md) · [Step4](./PHASE/单资源/创建/04-Step4-完善资源信息.md) |
| `policy list` | 看当前资源的全部已有策略；页头展示当前最终叶子及其全部上级的类型链，不分页、不提供页码参数 | [策略](./PHASE/单资源/管理/03-授权策略.md) |
| `policy template list` [`--json`] | 当前请求完整模板快照后保留 `compileType=normal`；TTY 内存每页 20 条，可选择后继续编辑、预览、追加和读回，也可上一页/下一页/退出；普通非 TTY 只输出首页；`--json` 输出全部可读模板与参数描述符（不含 DSL），无页码参数。未来类型筛选须待正式契约确认 | [参数化策略模板](./ARCHITECTURE/09-参数化策略模板.md) |
| `policy template info <templateId>` [`--json`] | 只读展示一个模板的完整说明、参数编号、默认值 / option value、指纹与可复制的非交互命令骨架；`--json` 输出与全量目录中同形的单项规范化描述符，用于刷新 / 复核 | [参数化策略模板](./ARCHITECTURE/09-参数化策略模板.md) |
| `policy template apply <templateId>` [`--name` `--template-fingerprint` `--param <n=value>`…] | 精确模板 ID 直达入口，主要给 AI / 脚本，也支持人从列表复制 ID 使用；TTY 整体展示并可反复编辑编号参数；非交互必须给 id、指纹、名称、全部编号参数和 `--yes`，编译/翻译预览后才追加并读回 | 同上 |
| `policy set --id <policyId> --on\|--off` | 启用 / 停用。已上架时不能关到 0 条启用 | 同上 |
| `validate --for online` | 只预检：先严格确认资源 ID、本人和未冻结，再检查有版本 + 至少一条启用策略 | [上下架](./PHASE/单资源/管理/05-上下架.md) |
| `online` [`--visibility <scope>`] | 默认public公开上架，unlisted非公开上架（status8）；两者都检查版本和启用策略，确认后至多写一次并精确读回，目标状态合法幂等。`--json`为`{resourceId,status,changed}` | 同上 · [公开范围](./ARCHITECTURE/13-资源公开范围.md) |
| `offline` | 下架。确认后只写status4并读回；原status0/4不写。`--json`同online，保留实际status | 同上 |

合集以 `collection policy list`、`collection policy template list/info/apply`、`collection policy set --id <policyId> --on|--off` 对称管理**合集自身**策略；模板当前保留 `compileType=collection`，与单资源共用模板交互和编译核心。合集策略与单品上游授权、直接依赖是不同事实，见 [合集策略与上架](./PHASE/合集/策略与上架/01-策略与上下架.md)。模板策略不读本地 JSON；手写 DSL 仍是未实现的[未来设计](../讨论提案/策略语言接入/README.md)。09 文档第 8 节列有实现尚未满足的目标规则，不能把命令存在视为全部验收通过。

合集发布恢复：`collection publish resume`默认只读；`collection publish resume --apply --yes`仅在线上完整表单/授权映射及本次要求合并的目录精确匹配时收尾，后来修改的稿保留；明确拒绝且完整旧基线未变时只清已拒绝记录，始终留稿。已有intent时普通publish不覆盖、不重发。见[发布与恢复](./PHASE/合集/发布/01-发布合集变更与恢复.md)。

collection item add/auth resolve只使用当前合集已有生效上游合同，sign-policy只匹配指定策略已有合同，不新签；缺合同去浏览器，不能猜造空映射。目录添加和应用独立，不支付或发布。collection publish resume有ID只核该阶段，无ID列发布和单品旧未决；没有作者发布记录时仍可列单品摘要，收尾单品必须指定ID。apply只收尾、不自动继续。见[单品授权](./PHASE/合集/单品/03-编辑移除排序与授权状态.md)。

---

合集资料：`collection update`只改显式字段的真实差异，不发布/上架；同值返回`changed=false`，不上传或PUT，目标标题缓存仍可单独校正。标签三入口互斥：可重复`--tag <text>`完整替换、`--clear-tags`清空、`--edit-tags`在TTY中从当前标签编辑推荐/活动/自定义；非TTY或`--json`不能用编辑入口，`--yes`不代替选择。无修改参数仍报错。见[合集资料](./PHASE/合集/信息/01-完善合集信息.md#24-标签)。

## 5. 推荐用法

主题 / 插件（人自己 `pnpm build`，CLI 打 zip）：

```
login → init theme <dir> --template <id> → create → （人构建出 dist）→ create-version --yes
```

目录产物不需要用户先打 zip；已有 zip 或其它文件可直接作为 `--artifact`。产物在 `build`：`version set --artifact build`。见 [06](./ARCHITECTURE/06-发行物与压缩.md)。

首版一次做完（视频等单文件）：

```
login → init . → create → create-version --yes → policy template apply → online
```

首版分多次改缓存：

```
create-version --prepare
version attr add "名称=作者 键=author 值=张三"
create-version --yes
```

发新号（推荐：缓存先管好）：

```
version draft pull                          # 或 --version 1.0.0
version draft pull --yes                    # 有稿要盖
version attr add / version option add
version show --local
update-version --yes --bump patch
```

发新号（无稿时会先拉 latest，但仍要明确新号和确认）：

```
update-version --yes --bump patch
```

脚本续用旧底：必须 `--reuse-version <稿的 fromVersion>`，否则 `--yes` 按 latest，对不上会失败。

---

## 6. 禁止

| 不要 | 用这个 |
|------|--------|
| 单资源 `publish` / 顶层 `release` | 单资源发行 `create-version` / `update-version`；上架 `online`。合集的 `collection publish` 是另一条有效命令 |
| `update --status` | `online` / `offline` |
| `update-version --prepare` | `version draft pull` |
| `version set --reuse-version` | `update-version --reuse-version`；拉缓存 `draft pull --version` |
| `pull` 当接入 | `bind` |
| 顶层 `attr` / `option` | `version attr` / `option` |
| 用 `version draft pull` 发首版 | `create-version`（可 `--prepare`） |
| 独立命令里 `--bump` / `--version`（除 `draft pull --version`） | 新号只在 `update-version` |
| F1 / `import-dir` / RSS | 本期不做；合集仅实现命令速查中列出的子集 |

分层见 [05](./ARCHITECTURE/05-版本工作稿与独立命令.md)。已敲定见 [README](./README.md)。

## 7. 节点与展品



独立 `market`、`node`、`exhibit` 命令及精确参数、分页、JSON、策略映射和恢复见[节点与展品§3.1](./节点与展品/README.md#31-公开参数与交互衔接)。产品实现、命令快照与使用手册须在交付前同步。前文新号、发行物和资源选择器规则适用于作者发行，节点展品的来源版本选择按本节执行。

已有单资源展品（含主题）的来源版本管理见[展品扩展设计](./节点与展品/发行后编辑与主题管理.md)：`exhibit version set <exhibitId> [--version <version>]`切换精确已发版本，TTY可省略后选择；非交互/JSON必须显式给版本。`exhibit version auto <exhibitId> --on|--off`独立控制自动更新，两个开关互斥必选。两者均不发行资源、不自动签约/付款/清配置，拒绝作者resource选择器；写入未知沿用exhibit recover的只读核验与显式收尾。

节点创建及恢复见[节点创建](./节点与展品/节点创建.md)：`node create --title <title> --name <name> --domain <prefix>`，交互必须专门确认，非交互加`--confirm-create <name>`；通用yes不代替专用确认。`node recover [operationId]`默认只读，`--apply --yes`只收尾核实结果，不重发创建。

展品资料及配置编辑见[发行后管理](./节点与展品/发行后编辑与主题管理.md)：`exhibit update <exhibitId> [--title <text>] [--intro <text>] [--tag <text>…|--clear-tags] [--cover <path>]`只写显式非主题资料；`exhibit properties show <exhibitId>`只读完整来源/覆盖及资料上下文；`exhibit properties set <exhibitId> --file <path>`接受options/custom两组完整意图。均拒绝作者resource选择器，不改作者版本或其他实例；info/rewrite未决由exhibit recover按原动作投影核验收尾，不重发。字段约束及readonly/select空值规则以正文和字段表为准。

节点资料和主题见[发行后管理](./节点与展品/发行后编辑与主题管理.md)：`node show <nodeId>`读完整设置；`node update <nodeId> [--title <title>] [--intro <intro>] [--logo <path>] [--cover <path>] [--filter-tag <text>…|--clear-filter-tags]`只改显式资料/筛选字段。标题1至100字符、简介1000字符，Logo/横幅均JPEG/PNG≤5MiB；筛选标签20项、每项20字符。不修改标识或域名。`node theme list/current --node <id>`只读，`node theme use <exhibitId>`精确激活/切换；`exhibit online <主题ID>`进入相同业务，主题不能用offline停用。

节点访问与删除见[独立设计](./节点与展品/节点访问与删除.md)：`node access set <nodeId> --mode public|private|paused [--message <text>]`；`node delete <nodeId> --dry-run`只读检查，正常删除`node delete <nodeId> --confirm-delete <nodeName> --yes`须暂停、余额安全检查和精确专用确认。删除不自动暂停/提现/解约，只有精确本人墓碑才确认；未知保留、不重发。`node recover [operationId]`按创建/资料/访问/删除各自规则只读核验，`--apply --yes`才收尾。创建和删除未决交叉保护名额依据，不把删除当自动返还名额。

存储命令及原生来源参数见[存储空间](./存储空间.md)：`storage usage`、`storage bucket list/show/create/remove`、`storage list/show/upload/remove/recover`独立管理本人空间/文件，拒绝作者resource选择器；列表每页50。作者init/create/bind/version set/create-version/update-version新增与artifact互斥的`--storage-object <id>`；`version draft import-storage <objectId> --groups <groups>`按组确认导入属性/配置，不顺带换文件、不自动签约或发行。
