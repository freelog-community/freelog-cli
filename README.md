# Freelog CLI

在终端中发行和更新 Freelog 的普通资源与资源合集，开发主题与插件，以及运营节点和展品。也可以让 AI 按同一套手册操作。

## 安装并确认可用

先安装 **Node.js 22.14.0 或更高版本**，使用 Node 22 或 24 LTS。在 PowerShell、Git Bash、macOS 或 Linux 终端中执行：

```sh
npm install --global @freelog/cli
freelog-cli --cli-version
freelog-cli --help
```

能看到 CLI 版本号和帮助列表，即表示安装成功。npm 包名是 `@freelog/cli`，实际运行的命令是 `freelog-cli`。使用 CLI 无需克隆本仓库或安装 pnpm。

## 从哪个教程开始

按本机 CLI 版本选择对应的[在线使用手册](https://widget-docs.freelog.cn/cli/)。仓库下列教程随当前源码维护。

| 你的目标 | 手册中的教程 | 主要步骤 |
|---|---|---|
| 首次发行图片、视频等普通资源 | [快速上手](./docs/快速上手.md) | 登录 → 创建资源 → 发行首版 → 添加策略并上架 |
| 给已有普通资源发行新版本 | [更新资源](./docs/常见任务示例/更新资源.md) | 接入已有资源 → 准备工作稿 → 更新版本 |
| 发布或维护资源合集 | [发布资源合集](./docs/常见任务示例/合集发布.md) · [维护资源合集](./docs/常见任务示例/合集维护.md) | 创建合集 → 收录 → 发布和维护 |
| 开发或发行主题、插件 | [主题与插件](./docs/常见任务示例/主题与插件.md) | 创建或接入项目 → 构建 → 发行版本 |
| 创建节点、签入资源或管理展品 | [节点运营](./docs/常见任务示例/README.md#节点运营) · [节点自建展品合集](./docs/常见任务示例/节点展品合集.md) | 创建或选择节点 → 签入和管理展品 → 按需创建展品合集 |
| 管理线上文件或用已有文件发行 | [存储空间](./docs/常见任务示例/README.md#存储空间) · [从存储文件发行](./docs/常见任务示例/存储文件发行.md) | 按需上传或选择文件 → 作为发行来源 |

具体能力见[版本记录与支持范围](./docs/版本记录.md)。参数和输出见[命令参考](./docs/命令参考/README.md)，也可运行 `freelog-cli <命令> --help`。

## Agent Skill

仓库提供 **[freelog-cli Skill](./skills/freelog-cli/SKILL.md)**，帮助 Agent 核对安装版本、查找对应教程、选择操作流程，并处理确认、失败和恢复。

安装方式见 [Skill 安装示例](./skills/freelog-cli/SKILL.md#skill-安装示例)：支持 `gh skill` 的 GitHub CLI 可安装到 Codex 等 Agent，也可使用 Agent 自身的安装入口。需要有仓库读取权限，并选择与 CLI 版本匹配的 tag 或提交。**安装 Skill 不会自动安装 CLI**，仍需先完成上面的安装步骤。

给 Agent 提供目标、工程目录、文件路径和已有资源或节点 ID，例如：

> 使用 freelog-cli Skill，把这个目录里的图片发行到 Freelog。先核对账号和已有资源；涉及授权策略、覆盖内容或结果不明确时，先向我确认。

## 常见问题与反馈

| 问题 | 处理方式 |
|---|---|
| 安装后找不到 `freelog-cli` | 重新打开终端，检查 npm 全局可执行目录是否在 PATH 中 |
| 已安装旧包，或全局命令冲突 | 用 `npm ls --global --depth=0` 确认来源，卸载实际提供旧命令的包，再安装 `@freelog/cli`；详见[快速上手](./docs/快速上手.md) |
| 想升级到当前发布版 | 重新执行 `npm install --global @freelog/cli`，再用 `--cli-version` 和 `--help` 核对 |
| 登录、取消、超时或发行失败 | 查阅[故障排查与恢复](./docs/参考与排障/故障排查与恢复.md)；结果未知时先核实状态，避免重复提交 |

遇到问题，请联系提供 CLI 的 Freelog 团队联系人。反馈时附上 CLI 版本、Node.js 版本、操作系统及版本、复现步骤和脱敏后的错误信息。密码、验证码、令牌和完整凭据文件属于私密信息。

疑似漏洞请按[安全问题报告说明](./SECURITY.md)私密报告，不在公开 Issue 或 PR 中披露细节。

## 源码仓库

公开仓库用于搜索和查阅 CLI 源码。项目的代码提交和合并由 Freelog 团队内部负责。

- [GitHub 主仓库](https://github.com/freelog-community/freelog-cli)可查阅当前源码。
- [Gitee 发布镜像](https://gitee.com/freelog-community/freelog-cli)可查阅正式版本的源码和标签。

本项目采用 PolyForm Noncommercial 1.0.0 许可。各组成部分的适用条款见[许可证](./LICENSE)和[许可说明](./LICENSING.md)。

## 维护者入口

`AGENTS.md` 是维护本仓库的人和 AI 的工作约定。`packages/cli/engineering/` 收录主 CLI 的研发规范、产品设计、验收和交接资料。使用 CLI 办理 Freelog 业务时，请按已安装版本查阅[使用手册](https://widget-docs.freelog.cn/cli/)和命令帮助，跳过研发目录。

[开发、打包与发布（RELEASE.md）](./RELEASE.md)
