---
name: freelog-cli
description: 使用已安装的 Freelog CLI（@freelog/cli）验收并发行小说、音视频、图片等作品，管理普通资源、合集、存储、市场、节点与展品，或核验失败结果。先核对 CLI 版本及匹配手册。
---

# Freelog CLI Agent 操作指南

## 从用户的话确定交付终点

- **创作、修改、预览。** 先交付实际可检查的本地作品。小说、音频、视频、图片和普通文件按[内容制作与验收](references/content-delivery.md)验证。用户要求发布时接着走 CLI 流程。
- **发行、更新或上架内容。** 用通过检查的成品，按目标确认版本、可见范围、策略及资源状态。仅备稿时在读回稿件后交付。要求让读者在节点使用时，再核对相应展品和实际访问。
- **开发、更新或上线主题插件。** 按随运行时提供的 freelog-theme-plugin Skill 验证真实节点中的应用。若该 Skill 尚未安装，先看[真实节点调试](https://widget-docs.freelog.cn/runtime/development.html)及[发布后验收](https://widget-docs.freelog.cn/runtime/release.html)，在获准的节点执行浏览器测试，确认真实滚动、导航、插件挂载及关键用户交互。候选测试失败或未完成时暂停正常节点推广。发行并采用后使用正常入口复验。

## 环境检查与 CLI 安装

包名为 `@freelog/cli`，可执行命令为 `freelog-cli`。最低 Node.js 要求为 22.14.0，使用受支持的 Node 22 或 24 LTS。

```sh
freelog-cli --cli-version
freelog-cli --help
```

先核对安装来源和本次所需能力。已安装的正式版满足要求时，可直接使用。需要安装或升级时，选用 npm 正式版本，将实际版本号代入 `npm install --global @freelog/cli@<版本号>`。

已有有效登录时直接复用。需要认证时按文档使用受支持的安全入口；密码、Token、Cookie、验证码及临时验证链接不进入命令参数、脚本、Git、日志或结果报告。不读取未知宿主凭据。

## 文档入口

1. 先运行 `freelog-cli --cli-version` 和 `freelog-cli --help`，记下实际版本和帮助显示的在线使用手册地址。执行前用对应子命令的 `--help` 核对参数。
2. 查阅在线手册前，先读取站点根目录的 `source-lock.json`。确认 HTTP 请求成功、媒体类型是 `application/json`、正文能解析，并核对 `cliPackageVersion`。npm 正式包须匹配 `channel=published`、`dirty=false`、`releaseTag=@freelog/cli@<安装版本>` 和非空的 `releaseCommit`，已知发布提交时再核对该值。[正式文档来源](https://widget-docs.freelog.cn/source-lock.json)
3. 来源相符后，从站点手册首页进入本次任务的教程及故障恢复说明，也可从 `llms.txt` 找到对应 Markdown 页面。仅使用正文为预期索引的纯文本响应。若索引返回 `text/html`，改用已核对版本的手册首页。[生产手册入口](https://widget-docs.freelog.cn/cli/index.html)
4. 在线手册无法核对来源或版本时，从对应发布 tag 的仓库 `docs/` 读取手册。仍无法确认所需能力时，暂停相关写操作并说明缺少的资料。

在已匹配来源的手册中读取 `docs/agent/agent-quickstart.md`（Agent 使用指南与完整任务模板）、`docs/agent/publish-agent-example.md`（完整发行示例）和 `docs/命令参考/README.md`（公共参数、输出约定和退出码），再查阅本次任务对应的命令页。不要假定安装 Skill 后这些仓库文档也在本地；按上面的手册查找流程定位。

## 执行与结果判断

1. 核对账号、工程绝对路径、最终文件、精确资源及已有稿件／未决操作。CLI 1.0.0 只连接生产环境，写入前要确认用户授权的目标。已有资源直接准备版本；没有资源时创建后保存 ID，并查询保存完整授权标识。
2. 读取后台元数据规则再填值；类型详情不是完整字段规则。缺少必填信息或输入无效时，停止相关写入并请用户补充；认证或权限问题由用户通过官方入口处理。不要编造登录状态命令或以目标所有者替代当前账号证明。
3. 只在用户明确授权的目标和影响范围内写入；已有授权不重复询问。覆盖旧稿、改变对象、删除、上架、收费或签约未获授权时，先说明具体影响并确认。准备稿件可能上传文件；`--yes` 只传递已有确认，`--json` 不是确认。
4. 按匹配版本的命令参考解释真实命令输出。成功结果的格式与字段依命令而异，不能假定所有命令使用统一信封；也不能只因传了 `--json` 就认定成功输出是 JSON 或不会交互。
5. 只备稿的任务，读回本地稿后结束并报告稿件状态。正式发行须 `outcome=published` 和预期 resourceId／version，再按精确版本查询核对。`prepared`、`saved=true`、退出 0 或中文“成功”都不能代替发行核验。当前创建缺公共成功状态，需核对命令定义的字段及退出码，再只读核验资源与完整授权标识。
6. 遇到 pending／unknown、退出 6／7、超时、无效 JSON、缺必需字段或未知形态时，保留现场，使用该命令文档指定的查询／恢复入口。确认前不得重发；不存在通用恢复命令，不能自行添加 auth-cli 的 recover 步骤。
7. 只有确认失败且符合该命令安全重试条件时才重试；部分成功只处理失败项。无法结构化确认时停止写入并请用户核验，不解析人类文字猜状态，也不删除未决记录解除保护。
8. 报告资源 ID、完整授权标识、版本号及读回证据，区分创建、保存稿件、发行、上架和授权可访问。明确未完成项及验证限制，不输出敏感信息。

## Skill 安装示例

安装 Skill 与安装 CLI 是两件事。支持 `gh skill` 的 GitHub CLI 可按以下示例安装到 Codex 用户范围；其他 Agent 使用其自身的 Skill 安装入口。

在仓库根目录安装当前本地稿：

```sh
gh skill install . freelog-cli --from-local --agent codex --scope user
```

远端安装前，确认目标 tag 或提交已包含 `skills/freelog-cli/SKILL.md`，并且当前账号可读取仓库。将占位符替换为实际存在、与目标 CLI 匹配的 tag 或提交 SHA：

```sh
gh skill install freelog-community/freelog-cli freelog-cli --pin "<tag-or-commit>" --agent codex --scope user
```

`--pin` 将 Skill 固定在指定的 Git tag 或提交，常规更新会跳过它。升级到另一个固定版本时，重新安装并指定新的 tag 或提交。

仅本地写入文件或创建 tag 不代表远端已经可安装。安装语法见 [GitHub CLI 官方说明](https://cli.github.com/manual/gh_skill_install)，文件格式见 [Agent Skills 规范](https://agentskills.io/specification)。
