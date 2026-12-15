# 仓库协作约定

本文件供维护本仓库的人和 AI 使用。仅使用 CLI 办理 Freelog 业务时，以已安装版本对应的[使用手册](https://widget-docs.freelog.cn/cli/)和本机命令帮助为准。使用仓库内手册时，从[根 docs](./docs/README.md)开始，跳过主 CLI 的 `packages/cli/engineering/` 与其他模块的研发资料。

维护仓库时，按任务进入对应模块。主 CLI 与 auth-cli 各自维护研发流程、产品资料和活动交接。跨模块接入以授权包公开接口和协作参考为准。

| 任务 | 工作入口 |
|---|---|
| 主 CLI 命令、发行、节点展品、宿主接入 | [主 CLI AGENTS](./packages/cli/AGENTS.md)及[研发规范](./packages/cli/engineering/研发规范/README.md) |
| auth-cli 依赖声明、签约、授权、合同、支付和包接口 | [auth-cli AGENTS](./packages/auth-cli/AGENTS.md)及其内部资料 |
| 主 CLI 与 auth-cli 联动 | [授权包接口](./packages/auth-cli/README.md)及[协作参考](./packages/auth-cli/docs/协作参考/README.md) |
| 对外使用手册 | [根 docs](./docs/README.md)。主 CLI 组织总导航和完整旅程，auth-cli 维护已接入授权命令的使用说明 |
| 根工具与 CLI 成品交付 | [开发、打包与发布](./RELEASE.md)。涉及另一模块接口或公共工具时，说明受影响的消费者并协调 |

- 保留用户的工作树和本地文件。凭据、验证码和原始认证请求不得进入仓库、日志或报告。
- 外部仓库默认只读，Console 禁止修改。远端写入结果未知时先核实，不重复提交。普通开发任务不授权发布。
