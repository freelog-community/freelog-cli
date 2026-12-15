# 节点与展品

本页定义市场、节点及展品的主体和主流程，与作者资源发行分开。节点字段与专用确认见[节点创建](./节点创建.md)，后续信息编辑和主题管理的设计边界见[发行后编辑与主题管理](./发行后编辑与主题管理.md)。

用户2026-11-10后续将完整节点设置和删除纳入0.8.0，撤销旧不支持决定，规则见[访问状态与删除](./节点访问与删除.md)。创建每人最多3个，仍须名额提醒与专门确认，不能自动删除重建规避限制。

已发布命令、未实现扩展及实际验证范围统一查[节点展品手册](../../../../../docs/常见任务示例/节点与展品.md)和[活动交接](../../工作记录/交接文档.md)，不以设计文件存在推断交付。2026-11-11起新展品签约接内联auth-cli；包当前不支持的必要上抛转浏览器，已有合同由后端处理，已有展品补签及所有支付也转浏览器。[初期迭代](https://github.com/freelogfe/freelog-runtime-cli/blob/4745de8121935405d58510623701fefad3f31ee7/packages/cli/docs/%E5%B7%A5%E4%BD%9C%E8%AE%B0%E5%BD%95/%E8%BF%AD%E4%BB%A3/2026-10-28-%E4%BE%9D%E8%B5%96%E7%AD%BE%E7%BA%A6%E4%B8%8E%E8%8A%82%E7%82%B9%E5%B1%95%E5%93%81.md)仅记历史事实。

## 1. 先区分两层策略

```mermaid
flowchart TD
  A[搜索市场单资源或作者合集] --> B[确定来源及本人节点]
  B --> C{查询同源展品}
  C -->|已有一件| X[返回原展品或引导补签]
  C -->|查询失败或结果有冲突| Y[说明原因 停止创建]
  C -->|确认暂无| D{必要上抛}
  D -->|有| W[浏览器办理]
  D -->|无| E[核对版本 收集名称和策略 确认后提交一次]
  E -->|成功| F[返回展品ID]
  E -->|明确拒绝| Z[展示安全的平台原因]
  E -->|未知| R[提示按节点和来源查展品及合同]
  F --> G[添加或启用展品面向消费者的策略]
  G --> H[上架并读回]
  H --> I[以后独立上架或下架]
```

作者的资源策略用于**节点向作者签约**；展品策略用于**消费者向节点签约**。两者的目标ID、合同主体和策略保存位置不同，不用同一个 `--policy` 参数混装。

创建展品、签约完成、上架成功、取得实际访问授权分别报告。跳过支付不是跳过签约，也不保证待履约合同已经能访问内容。

## 2. 命令与目标

本轮命令方案：`market search` 负责市场搜索，`node list` 选择本人节点；`exhibit add/list/show/policy/online/offline/recover` 独立管理展品。准确参数及注册契约在实现前同步[命令表](../COMMANDS.md)，不能提前把以下示例当作当前可执行命令。

- `market search [keywords]`：默认查询上架资源，覆盖单资源与作者合集；不隐含 `isSelf=1` 或网页首页推荐条件。分页显式输出页信息，交互支持继续选择；JSON只输出当前查询页，不为了“一次拿全”无限请求。
- `node list/show/update`：查询本人节点和完整设置，只改明确的标题、简介、Logo、横幅、展品筛选标签。访问与暂停公告走独立`node access set`，删除走带专用确认的`node delete`。节点ID是身份，标题只展示；标识/域名只读，不使用测试节点特例。
- `node theme list/current/use`：查询节点主题、读取真实nodeThemeId或激活指定主题；与`exhibit online`主题分流共用核验和恢复，主题不能通过普通offline停用。详细请求、字段及未知结果处理见[发行后编辑与主题管理](./发行后编辑与主题管理.md)。
- `exhibit add <source>`：通过节点 ID 和来源精确 ID 或完整资源名定位。新建时需要授权标识和来源签约策略，交互可补缺项。version 可省略，默认最新已发行版本。必要上抛转浏览器，最终创建条件由后端判断。纯查询所需参数和目前 JSON 模式的限制见第 4 节。
- `exhibit list/show`：按nodeId查询/定位展品；写操作使用准确exhibitId并核对所属节点。支持直接操作网页创建的展品，不要求本地bind。
- `exhibit policy`：列策略、选择模板填写参数并保存、显式启用或停用；模板查询上下文与保存DTO由展品域拥有。参数化模板交互和编译复用共同能力。
- `exhibit online/offline`：只改变展品上下架，不调用资源发行的online/offline。TTY无启用策略可引导添加或启用；非交互提供具体下一步，不任意选第一条。
- `exhibit recover`：省略操作 ID 列出本地展品管理待办，指定 ID 默认只读核对。显式确认后收尾可结清的记录，详见第 6 节。

新命令从账号/环境及显式节点、展品参数取得上下文，任意cwd可使用。不读取 `.freelog/N.json` 作为展品身份，不把展品写成作者资源，不接受发行物参数。沿用登录与Node tools-lib，无第二套HTTP封装。

## 3. 市场与本人节点

市场请求 `Resource.list`：`GET /v2/resources`，基本条件为 `status=1`、keywords及分页。单资源/作者合集来自真实subjectType；不在客户端把同名标题当同一资源。搜索结果只提供选择，创建前重读来源详情、状态和所选已发布版本。

节点请求 `Node.nodes` 和 `Node.details`；写前核对 `ownerUserId`、实际nodeId、删除与冻结状态。当前Console门禁是 `status=-1` 已删除、`status&4` 冻结，不能套旧注释里的枚举。等待选择、编译及确认后再次核验身份和节点可管理性。

### 3.1 公开参数与交互衔接

以下为本轮拟实施契约，不能作为0.5.9使用说明。均支持现有env/cwd/yes/json，共享resource选择器显式拒绝，artifact不接受。ID必须精确，输入source接受 `id:<id>`、`name:<username/name>` 或对应裸值，不按标题查写目标。

| 命令 | 参数与结果 |
|---|---|
| `market search [keywords]` | `--subject all|resource|collection` 默认all；`--page <n>` 默认1，每页50条，不暴露skip/limit。TTY支持前后页；选择后展示来源及授权命令指引，搜索本身不调用签约。用户或Agent独立执行auth-cli注册的exhibit add |
| `market show <source>` | 显示精确ID、类型、已发行版本及启用策略，供人/AI准备后续输入 |
| `node list` | `--page <n>` 默认1，每页50；只返回本人节点，不自动新建。交互节点菜单同样支持换页 |
| `exhibit add <source>` | node/name/title/version及可重复sign-policy；本期策略仅针对主来源。TTY补缺项，非TTY明确node/name；version省略时固定来源最新已发行版本，显式提供时核已发行；title默认来源标题，必须明确策略与确认，不提交latest字符串；上抛转浏览器 |
| `exhibit list` | `--node <id>`、`--page <n>`、`--status all|online|offline` 默认all；请求显式onlineStatus=2/1/0，不省略all（后端省略时默认只查上架）；非TTY必须node，TTY可先选本人节点 |
| `exhibit show <exhibitId>` | 读回nodeId、来源、版本、上下架和策略/合同摘要 |
| `exhibit policy list <exhibitId>` | 全部展品策略一次返回，不分页 |
| `exhibit policy template list <exhibitId>` | 50条本地显示页，TTY支持切页→选模板→填参数→确认保存；JSON返回该上下文完整模板目录，平台一次全量返回，不伪造服务端分页 |
| `exhibit policy template apply <exhibitId> <templateId>` | 必须携带目录返回的 `--fingerprint <fingerprint>`、`--name <policyName>`，可重复 `--param <slot=value>`；所有参数显式填写。指纹不匹配时拒绝编译和提交，须重新查看目录；交互list选中模板后由内部传递同一指纹。显示/编译后明确确认，不隐含上架 |
| `exhibit policy set <exhibitId>` | `--policy-id <id>`，`--on`或`--off`二选一；核对所属展品，上架状态至少保留一条启用策略 |
| `exhibit online/offline <exhibitId>` | 准确ID定位所属节点，TTY可引导处理缺策略；非TTY缺启用策略拒绝并给下一步命令，不隐含套用策略模板 |
| `exhibit recover [operationId]` | 省略列本账号/环境的未决展品操作；给ID默认只读核验，`--apply --yes`只关闭已精确确认完成的记录，不追加策略/创建/上架，不改任何作者稿 |

page必须正整数，重复/未知签约映射、错误格式、非本次主来源ID在写前拒绝；同一来源可显式选择多个不同策略，重复映射拒绝。本期不执行上抛签约或已有合同复用，遇到这些情况在创建前提示浏览器，不新签重复合同。

作者合集与单资源版本不同：当前Console `pages/resource/collectionDetails/$id/index.tsx:104` 实际传 `licensorResourceVersion='1.0.0'`；本轮来源合集据此提交固定兼容值，不伪造合集版本选择/semver历史。非TTY来源合集可省略version，若显式提供只接受该值；后端契约变化时先更新此规则和测试。

所有新命令的 JSON 只输出安全字段；只读分页含 page/pageSize/total 或 hasNext 及当前 data。JSON 模式即使运行在 TTY 也直接依据参数执行，无交互选页和引导。签入按第 4 节区分查询所需的节点、来源和仅用于新建的参数。当前版本与目标顺序的差异也在第 4 节登记。策略目录 JSON 含完整模板指纹，供 apply 防止槽位在查阅后发生变化。展品策略读写保留原始正文和原有 URL 转义。

成功或沿用已有展品退出 0。错误与取消按[公共退出码](../ARCHITECTURE/14-机器错误与退出码.md)分类。JSON 模式的 stdout 只返回一个结果或错误，预览与进度走 stderr。

同一节点已有同源展品时返回其准确ID及管理入口，不重复创建、不另签约；同源判断与节点内授权标识查重是两件事。标题可重复，授权标识按平台规则规范化并校验节点内唯一；“查重无结果”不能吞掉网络或平台错误。

展品授权标识按授权微前端及auth-cli规则，将非法字符段替换为下划线，并将连续下划线折叠为一个，保留中文；不截断输入。此规则仅用于新展品，与作者资源名称的规范化分开。节点内长度和唯一性检查保留，不重命名已有展品或历史恢复记录。

## 4. 节点签约与展品创建

### 尽早核对是否已经签入

在节点与来源身份确定后，auth-cli 立即查询**同一节点、同一来源资源或作者合集**的线上展品。查询发生在收集新展品的名称、标题、选择策略及确认之前。若调用已带新建参数，仍先判断本次属于沿用还是新建。

| 线上查询结果 | 处理 |
|---|---|
| 唯一同源展品，本次没有要求签新策略 | 返回已有展品 ID 和 `reused: true`，给出管理入口。用户要改资料或切换版本时按已有展品的独立流程办理，全程零创建请求。 |
| 唯一同源展品，本次要求签新策略 | 提示已有展品并引导到现有补签入口，保留明确的处理结果，零创建请求。 |
| 可信结果确认没有同源展品 | 才进入新建分支，核对可签条件与来源版本，收集所需字段、查重授权标识、选择策略并确认。 |
| 查询失败、响应不可信或多条同源候选 | 立即提示核对原因，结束本次创建流程。 |

交互、`--yes` 和 `--json` 的查重顺序一致。只读沿用仅需要明确节点和来源。非交互的新建分支仍要求明确新建名称、必要策略和提交确认。授权标识的节点内唯一性按已选名称单独核对。提交后收到后端明确的冲突或权限拒绝，应显示安全的平台原因。查询与提交之间可能有 Console 或另一终端同时写入，防止并发重复创建要由后端写入时裁决。确认新的并发保障范围前，CLI 只能承诺早发现查询时已经存在的展品。

当前 auth-cli 在交互流程中已于新建表单前查询同源展品。JSON 入口仍先要求 `--name`，查询出现多条同源候选时当前取第一条。这两项及明确 HTTP 拒绝的处理由 auth-cli 联调。 [实现差异与验收](../../../../auth-cli/docs/迭代/2026-12-02-exhibit-add沿用已有展品.md)

### 创建提交与职责

创建签约通过[授权服务](../../../../auth-cli/docs/产品设计/授权服务.md)定义的内联auth-cli包；包负责来源与版本、名称、选择确认及单次创建，节点权限和最终创建条件由后端判断。不保存此创建动作的操作日志或恢复。仍只安装主CLI，不调用独立授权命令或额外登录，不将依赖批签套用为展品创建。

按精确来源查询`GET /v2/contracts/list`，乙方nodeId、身份2；区分已签与已授权。本期包不支持已有合同复用或必要上抛，遇到这两类情况在写入前转浏览器，不重复签、不遗漏上游。支持范围内由包明确选择来源启用策略；本人资源也不跳过合同核验或猜免费。

包自行注册`exhibit add`并拥有节点/来源查询、版本/策略选择、确认、DTO及创建请求；主CLI提供统一账号、SDK与终端，不调用节点签约服务。节点权限和最终创建条件由后端校验。包通过按路径归类的请求函数复用共享SDK的`FUtil.Request`，仅一次`POST /v2/presentables`，包含nodeId、resourceId、version、presentableName/title、类型配置autoUpdateStatus及主来源batchSignContracts。不写创建日志、不提供此创建动作的恢复。subjectType取真实来源，合集不能硬编码为单资源。

首次签入独立提交。auth-cli 校验节点参数，提交前调用宿主公开的 `runtime.assertAccount()`，并负责取消和创建回执。主 CLI 提供通用请求包装和错误出口。同节点的管理未决记录只约束主 CLI 的管理写入和恢复，包括创建节点自建展品合集。[开发线变更与移交](../../工作记录/迭代/2026-12-03-FLCLI88类型编号错误分类.md#撤除新增展品的宿主专用规则)

默认不编辑合同适用范围，`authExcludedItems=[]`，不批量修改其它展品。必要上抛、已有合同复用或平台要求先调整复杂范围时，停止并引导网页，不删除上抛后继续。

autoUpdateStatus按当前资源类型配置 `presentableConfig.versionShowMode` 生成，不把“最新版本”字符串代替精确版本。节点自行创建的展品合集不是市场来源资源，由独立的[节点自建展品合集](./节点自建展品合集.md)管理，不能走签入来源资源流程；主题作为展品可以管理，但不自动激活主题、切换节点当前主题或加载插件。

## 5. 展品策略和上下架

模板请求 `Policy.policyTemplates({resourceTypeCodes4Presentable:[来源类型码]})`，与发行资源的resourceTypeCodes4Resource区分。按展品真实subjectType筛选响应：单资源展品1只提供normal模板，来源合集4及已有节点合集展品5只提供collection模板；保留所选模板自身compileType编译，不改写类型。JSON展示compileType；错误上下文模板ID在编译、提交前拒绝。2026-10-28真实dev已确认接口会混返两类模板，图片使用collection模板被拒，normal成功；来源合集使用collection成功，因此不能只依赖后台按资源类型过滤。查询、展示、参数、编译、确认和保存需形成交互及非交互闭环。

展品列表的all/online/offline除精确nodeId和去重外，也检查online/offline结果状态与筛选一致；all包含两种状态。依据Console `nodeManagerPage/themeEffects.ts`显式onlineStatus=2及`exhibitEffects.ts`的选择值提交，已用dev读回确认省略参数会漏掉下架展品。

保存策略 `PUT /v2/presentables/:id`，仅提交 `addPolicies:[{policyName,policyText,status:1}]`；启停使用updatePolicies，不整体回写详情。节点交易类策略涉及结算资格时按Console的nodeId/accountType=2校验；缺资格明确说明到网页完善，不跳过编译或伪造通过。

上架前读取展品及策略：没有策略时引导添加；全停用时选择已有策略启用；再执行 `PUT /v2/presentables/:id/onlineStatus {onlineStatus:1}`。下架同接口status为0。已在目标状态则读回后按幂等结果报告，不重复改其他字段。

正式节点的普通展品上架必须已有启用的消费策略，且平台节点+资源侧授权链通过。使用内部整体授权核验的Exhibit.batchAuth（所属nodeId、authType=3、精确展品ID），不能用单份合同状态、个人授权或是否付过款替代。先检查再确认，确认后在原账号/环境及展品快照复核通过后、创建上架未决记录前再次检查；结果false、失败或不可信均零上架请求且不生成本次未决。后端仍作最终裁决，预检不消除跨端竞态。主题激活/切换复用同一授权读取规则，保留其节点主题指向核验。

已在线时再次online仍核当前前提，但不会因未授权而自动下架；offline不以当前授权通过为前置，也不调用授权查询来阻止下架。已有写入的recover继续只核已发生结果，不因后续授权变化阻止安全收尾。测试节点的特殊例外不在CLI范围。不自动付款、撤约、下架来源资源或修改其他展品。

## 6. 部分成功、未知结果与恢复

创建、策略添加、上架是独立阶段。创建成功后后续步骤失败，输出准确的展品 ID 和对应入口，保留已经成功的阶段。

`exhibit recover` 用来找回**主 CLI 发起的、仍待处理的展品管理操作**，例如策略添加、上下架和节点自建展品合集的创建。省略操作 ID 时只列当前账号、环境的本地待办。指定 ID 再按原记录核对具体线上目标。管理写入的操作意图与作者版本稿分开记录，按账号、环境和目标隔离，换工作目录仍可发现同节点管理记录。

首次签入由 auth-cli 处理。当前 `exhibit add` 不产生本地待办；提交结果未知时，按节点、来源、最终授权标识和版本查询目标展品及合同。查不到或出现冲突时先继续核对。主 CLI 的管理待办是否应拦截后续独立签入，由 FLCLI-77 另行确认。

策略添加的正文与Console保持编译原文，不trim再提交。新建`exhibit-policy`且`policyAction:add`的本地意图在prepared/发送前写入`policyTextComparison:"exact"`，此标记只允许该动作；未知模式/其它动作带标记均拒绝。即时回读及exact模式恢复仍核对原始正文/摘要、新策略ID（不在previousIds）、同名、启用、唯一候选及原账号/环境/节点，失败保留记录，不能回退成宽松比较。

本机已存在的旧无标记sending/add意图曾保存trim后正文摘要，仅为恢复这些真实现场允许兼容：先尝试原始摘要；不匹配时，候选正文trim后摘要必须等于旧policyTextSha256，并以该trim正文重建原请求`{presentableId,addPolicies:[{policyName,policyText,status:1}]}`，要求请求摘要也等于原requestSha256。其余身份/唯一性条件同上；不得改正文内部空白或解码URL。该兼容不用于新exact记录、set、rejected或其它状态摘要。默认recover仍只读，只有全部匹配后显式`--apply --yes`才清该操作记录，不重发策略、不上架、不改作者稿，不自动迁移或删除旧意图。

## 7. 实际源码依据

- Console `src/models/discoverPage.ts:245`：市场status、keywords与运营筛选。
- 授权微前端 `src/components/helper/sign-to-node-drawer.ts:43,98,170`：本人节点、重复、标识查重和最终创建。
- `src/domain/sign-to-node/sign-to-node-drawer-contracts.ts:69`、`sign-to-node-drawer-ui.ts:27`、`sign-to-node-submit-plan.ts:20,190`：主资源/上抛、合同复用和完整创建计划。
- Console `src/models/nodeManagerPage/pageEffects.ts:48`：节点owner及状态。
- Console `src/components/fPolicyBuilder3/FPolicyBuilderDrawer3/PolicyTemplates/index.tsx:233`、`src/models/shared/exhibitHelpers.ts:160`：展品模板上下文及保存策略。
- Console `src/utils/nodeTools.tsx:20`、`src/models/nodeManagerPage/exhibitEffects.ts:98`：上架引导及上下架请求。部分详情入口直接上下架，不能声称网页所有入口有相同前置检查。

源码核对不等于真实部署或API验收；本轮必须补主体、上抛、重复、未知结果、策略及上下架的精确读回与浏览器验证。
