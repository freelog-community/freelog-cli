# Freelog CLI

用 `freelog-cli` 发行普通资源与资源合集、开发主题和插件，以及运营节点与展品。支持 Node.js 22 和 24，最低要求为 22.14.0。

## 安装

```sh
npm install --global @freelog/cli
freelog-cli --cli-version
freelog-cli --help
```

运行 `freelog-cli --help` 获取[在线使用手册](https://widget-docs.freelog.cn/cli/)入口。命令找不到时可重新打开终端，并按[快速上手](https://widget-docs.freelog.cn/cli/快速上手.html)核对 npm 的全局安装路径和命令来源。

## 开始使用

使用 CLI 创建节点、管理存储空间、发行或更新资源。按[任务总览](https://widget-docs.freelog.cn/cli/常见任务示例/)选择流程，能力边界见[版本记录](https://widget-docs.freelog.cn/cli/版本记录.html)。

- **1.0.0-rc.2** 支持使用 `exhibit add` 将普通资源或资源合集签入本人节点。
- CLI 1.0.0 只连接生产环境。首次将资源签入生产节点时，在 Console 办理，之后可用 CLI 管理展品。

让 AI 代办时，提供工作目录、要操作的对象和本机 CLI 版本。结果未知时先按[操作恢复](https://widget-docs.freelog.cn/cli/参考与排障/操作恢复.html)核对。

## 反馈与许可

源码可通过[公开仓库入口](https://github.com/freelog-community/freelog-cli#源码仓库)查阅。

使用中遇到问题，请联系提供 CLI 的 Freelog 团队联系人。反馈时附上 CLI、Node.js 和操作系统版本、复现步骤和脱敏后的错误信息。密码、令牌、验证码和完整凭据文件属于私密信息。

许可证见 [PolyForm Noncommercial 1.0.0](./LICENSE)和[随包第三方许可声明](./LICENSE.thirdparty)。

疑似漏洞请按[安全问题报告说明](https://github.com/freelog-community/freelog-cli/blob/master/SECURITY.md)私密报告。
